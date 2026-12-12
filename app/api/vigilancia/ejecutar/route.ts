// app/api/vigilancia/ejecutar/route.ts
//
// Vigilancia oficial (etapa 2, sin IA): ejecuta las fuentes activas con el
// lease, la evidencia y las marcas de agua de lib/vigilancia/ejecutor.ts.
// INACTIVA por diseño: además de Authorization: Bearer <CRON_SECRET>, exige
// VIGILANCIA_ACTIVA=1 en el entorno (no está configurada en ningún entorno);
// sin eso responde 404. Todavía no hay cron que la invoque (vercel.json).

import { timingSafeEqual } from 'node:crypto'
import { extraerBearerToken } from '@/lib/server/authApi'
import { clienteServidorArchivos } from '@/lib/documentGen/registroArchivos'
import { CONFIG_VIGILANCIA, FUENTES_OFICIALES } from '@/lib/vigilancia/fuentes'
import { descargaReal, ejecutarFuente, hoyEnMexico, type ResultadoEjecucion } from '@/lib/vigilancia/ejecutor'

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
  if (!secretoValido(extraerBearerToken(request))) return json({ error: 'No autorizado.' }, 401)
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
  const activas = FUENTES_OFICIALES.filter((f) => f.activa)
  const resultados: ResultadoEjecucion[] = []
  for (let i = 0; i < activas.length; i += CONFIG_VIGILANCIA.fuentesEnParalelo) {
    const lote = await Promise.all(activas.slice(i, i + CONFIG_VIGILANCIA.fuentesEnParalelo).map(async (f) => {
      try { return await ejecutarFuente(f, deps) } catch (e) {
        return { fuente: f.clave, resultado: 'fallida' as const, contadores: { publicaciones: 0, nuevos: 0, versiones: 0, sin_cambios: 0, novedades: 0, pendientes: 0, descargas: 0 }, error: e instanceof Error ? e.message : String(e) }
      }
    }))
    resultados.push(...lote)
  }
  for (const r of resultados) console.log(`[VIGILANCIA] ${r.fuente} ${r.resultado} ${JSON.stringify(r.contadores)}${r.error ? ` error=${r.error.slice(0, 200)}` : ''}`)
  return json({ resultados })
}
