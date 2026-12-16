// app/api/vigilancia/ejecutar/route.ts
//
// Vigilancia oficial (etapa 2, sin IA): ejecuta las fuentes activas con el
// lease, la evidencia y las marcas de agua de lib/vigilancia/ejecutor.ts.
// INACTIVA por diseño: exige VIGILANCIA_ACTIVA=1 en el entorno (sin eso
// responde 404). En Preview, la protege además la autenticación de Vercel del
// despliegue (la variable se asigna solo a la rama de pruebas, contra E2E);
// en cualquier otro entorno exige Authorization: Bearer <CRON_SECRET>.
// Todavía no hay cron que la invoque (vercel.json). ?fuente=<clave> limita la
// ejecución a una fuente activa (corridas controladas).
//
// ?etapa=inteligencia (etapa 3A) ejecuta el proceso central de IA. Exige
// además VIGILANCIA_IA_ACTIVA=1 y su propia clave VIGILANCIA_ANTHROPIC_API_KEY
// (de Development, solo para la rama de pruebas). Nunca usa ANTHROPIC_API_KEY,
// que comparte Production.

import { timingSafeEqual } from 'node:crypto'
import { extraerBearerToken } from '@/lib/server/authApi'
import { clienteServidorArchivos } from '@/lib/documentGen/registroArchivos'
import { CONFIG_VIGILANCIA, FUENTES_OFICIALES } from '@/lib/vigilancia/fuentes'
import { descargaReal, ejecutarFuente, hoyEnMexico, ordenarPorAntiguedad, type ResultadoEjecucion } from '@/lib/vigilancia/ejecutor'
import { crearContadorTokens, crearLlamadaClaude } from '@/lib/vigilancia/claude'
import { CONFIG_IA, procesarInteligencia, type ConfigIA } from '@/lib/vigilancia/procesadorIA'
import { rellenarCanonicos } from '@/lib/vigilancia/canonicoServidor'

// Pruebas controladas en Preview: los parámetros solo REDUCEN los límites.
function limitesDePrueba(p: URLSearchParams): Partial<ConfigIA> {
  const entero = (v: string | null, max: number) => { const n = Number(v); return v !== null && Number.isInteger(n) && n >= 0 ? Math.min(n, max) : undefined }
  const lotes = entero(p.get('lotes_triaje'), CONFIG_IA.maxLotesTriaje)
  const analisis = entero(p.get('max_analisis'), CONFIG_IA.analisisDiarios)
  const fuentes = (p.get('fuentes_analisis') ?? '').split(',').filter((c) => FUENTES_OFICIALES.some((f) => f.clave === c))
  const corrida = /^[a-z0-9-]{3,40}$/.test(p.get('corrida') ?? '') ? p.get('corrida')! : ''
  return {
    ...(corrida ? { corrida } : {}), ...(lotes !== undefined ? { maxLotesTriaje: lotes } : {}), ...(analisis !== undefined ? { maxAnalisisPorEjecucion: analisis } : {}), ...(fuentes.length ? { fuentesAnalisis: fuentes } : {}) }
}

// Recopilación: no se inician lotes nuevos pasado este tiempo (cada fuente
// tiene además su propio límite, CONFIG_VIGILANCIA.tiempoMaxMs); con la
// duración máxima de la función (300 s) queda margen para terminar.
const TIEMPO_RECOPILACION_MS = 120_000
const LIMITES_AUTOMATICOS: Partial<ConfigIA> = { maxLotesTriaje: 5, maxAnalisisPorEjecucion: 5 }

export const runtime = 'nodejs'
export const maxDuration = 300

const json = (cuerpo: unknown, status = 200) => Response.json(cuerpo, { status, headers: { 'Cache-Control': 'no-store' } })

function secretoValido(recibido: string | null): boolean {
  const esperado = process.env.CRON_SECRET
  if (!esperado || esperado.length < 16 || !recibido) return false
  const a = Buffer.from(recibido)
  const b = Buffer.from(esperado)
  return a.length === b.length && timingSafeEqual(a, b)
}

export async function GET(request: Request): Promise<Response> {
  if (process.env.VIGILANCIA_ACTIVA !== '1') return json({ error: 'No disponible.' }, 404)
  if (process.env.VERCEL_ENV !== 'preview' && !secretoValido(extraerBearerToken(request))) return json({ error: 'No autorizado.' }, 401)
  const parametros = new URL(request.url).searchParams
  const soloFuente = parametros.get('fuente')
  const sb = clienteServidorArchivos()
  const deps = {
    rpc: async (nombre: string, args: Record<string, unknown>) => { const r = await sb.rpc(nombre, args); return { data: r.data, error: r.error ? { message: r.error.message } : null } },
    subirEvidencia: async (ruta: string, contenido: Buffer, tipo: string) => {
      const r = await sb.storage.from('vigilancia-evidencias').upload(ruta, contenido, { contentType: tipo, upsert: false })
      // Ruta direccionada por contenido: si ya existe, es la misma evidencia.
      if (r.error && !/exist|duplicate/i.test(r.error.message)) throw new Error(`evidencia: ${r.error.message}`)
    },
    descargar: (url: string, f: Parameters<typeof descargaReal>[1], extra?: Parameters<typeof descargaReal>[2]) => descargaReal(url, f, extra),
    hoy: () => hoyEnMexico(),
  }
  if (parametros.get('etapa') === 'inteligencia') {
    const clave = process.env.VIGILANCIA_ANTHROPIC_API_KEY
    if (process.env.VIGILANCIA_IA_ACTIVA !== '1' || !clave) return json({ error: 'Inteligencia no disponible en este entorno.' }, 404)
    // automatica=1 (ruta fija ./inteligencia, cron): por corrida, hasta
    // LIMITES_AUTOMATICOS (lotes de triaje y análisis), además del límite
    // diario y el presupuesto mensual de la base. Solo reduce el trabajo.
    const automatica = parametros.get('automatica') === '1'
    const limites: Partial<ConfigIA> = { ...(process.env.VERCEL_ENV === 'preview' ? limitesDePrueba(parametros) : {}), ...(automatica ? LIMITES_AUTOMATICOS : {}) }
    // Una corrida controlada exige su identificador: la base la registra al
    // tomar el lease y nunca la ejecuta dos veces (el navegador puede repetir
    // la petición cuando la respuesta tarda).
    if (process.env.VERCEL_ENV === 'preview' && !limites.corrida) return json({ error: 'Falta el parámetro corrida.' }, 400)
    const r = await procesarInteligencia({ ...deps, llamar: crearLlamadaClaude(clave), contarTokens: crearContadorTokens(clave), descargar: (url, f) => descargaReal(url, f), config: limites })
    console.log(`[VIGILANCIA_IA] ${r.resultado} limites=${JSON.stringify(limites)} ${JSON.stringify({ ...r, errores: r.errores.slice(0, 5) })}`)
    // Texto canónico de lo recién analizado (sin IA; idempotente). Un fallo
    // aquí no afecta el análisis: la primera consulta lo crea igual.
    const canonico = await rellenarCanonicos(sb, 10).catch((e) => ({ error: (e as Error).message.slice(0, 200) }))
    console.log(`[CANONICO] tras inteligencia ${JSON.stringify('error' in canonico ? canonico : { creadas: canonico.creadas, existentes: canonico.existentes, conflictos: canonico.conflictos })}`)
    return json({ limites, ...r })
  }
  // Todas las fuentes activas (cron ./recopilacion): primero las de corrida
  // más antigua (ninguna queda sin turno) y sin iniciar lotes nuevos pasado
  // TIEMPO_RECOPILACION_MS; lo que no alcanzó se retoma en la siguiente
  // corrida desde su marca de agua (sin pérdida ni duplicados).
  const inicio = Date.now()
  const ultimas = soloFuente ? new Map<string, string>() : new Map(((await sb.from('vigilancia_ejecuciones').select('fuente, ultima_inicio')).data ?? []).map((x: { fuente: string; ultima_inicio: string | null }) => [x.fuente, x.ultima_inicio ?? '']))
  const activas = ordenarPorAntiguedad(FUENTES_OFICIALES.filter((f) => f.activa && (!soloFuente || f.clave === soloFuente)), ultimas)
  if (!activas.length) return json({ error: 'Fuente no activa o inexistente.' }, 400)
  const resultados: ResultadoEjecucion[] = []
  const pospuestas: string[] = []
  for (let i = 0; i < activas.length; i += CONFIG_VIGILANCIA.fuentesEnParalelo) {
    if (Date.now() - inicio > TIEMPO_RECOPILACION_MS) { pospuestas.push(...activas.slice(i).map((f) => f.clave)); break }
    const lote = await Promise.all(activas.slice(i, i + CONFIG_VIGILANCIA.fuentesEnParalelo).map(async (f) => {
      try { return await ejecutarFuente(f, deps) } catch (e) {
        return { fuente: f.clave, resultado: 'fallida' as const, contadores: { publicaciones: 0, nuevos: 0, versiones: 0, sin_cambios: 0, otra_fuente: 0, novedades: 0, pendientes: 0, descargas: 0 }, error: e instanceof Error ? e.message : String(e) }
      }
    }))
    resultados.push(...lote)
  }
  for (const r of resultados) console.log(`[VIGILANCIA] ${r.fuente} ${r.resultado} recuperacion=${r.recuperacion ?? '-'} marca=${r.marcaAgua ?? '-'} ${JSON.stringify(r.contadores)}${r.error ? ` error=${r.error.slice(0, 200)}` : ''}`)
  if (pospuestas.length) console.log(`[VIGILANCIA] pospuestas=${pospuestas.join(',')} (se retoman en la siguiente corrida)`)
  return json({ resultados, pospuestas })
}
