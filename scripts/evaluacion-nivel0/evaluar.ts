// Evaluación etiquetada de Nivel 0 (E2: Sonnet 4.6 vs Haiku 5.5).
//
//   npx tsx scripts/evaluacion-nivel0/evaluar.ts
//     Por omisión NO llama a la IA: valida el conjunto y estima el costo.
//   EVAL_NIVEL0_AUTORIZADO=1 npx tsx scripts/evaluacion-nivel0/evaluar.ts --ejecutar --modelo=claude-haiku-5-5 --tope=0.50
//     Corrida pagada (solo con autorización explícita): mismo clasificador y
//     mismo prompt de producción; solo cambia el modelo de la solicitud.
//     Se detiene al alcanzar el tope estimado.
//
// Métricas: acierto por campo decisivo y por categoría, errores críticos,
// errores con confianza alta (≥ 0.8: el respaldo por baja confianza no los
// detectaría), intenciones prohibidas, JSON inválidos y latencia.

export {}

import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import type Anthropic from '@anthropic-ai/sdk'
import { costoEstimadoUsd } from '../../lib/asistente/telemetriaUso'

type Caso = {
  id: string; categoria: string; mensaje: string
  historial?: { role: 'user' | 'assistant'; content: string }[]
  documento_activo?: { titulo: string; cierre: string }
  esperado: Record<string, unknown>; alternativas?: string[]; esperado_lista?: Record<string, string>
  prohibido?: Record<string, string[]>; critico: boolean; revisar?: boolean
}

const conjunto = JSON.parse(readFileSync(join(__dirname, 'casos.json'), 'utf-8')) as { sesion: Record<string, unknown>; casos: Caso[] }
const args = new Map(process.argv.slice(2).map((a) => { const [k, v] = a.replace(/^--/, '').split('='); return [k, v ?? '1'] as const }))
const ejecutar = args.has('ejecutar')
const modelo = args.get('modelo') ?? 'claude-haiku-5-5'
const tope = Number(args.get('tope') ?? '0.50')

const valor = (o: Record<string, unknown>, ruta: string): unknown => ruta.split('.').reduce<unknown>((x, k) => (x && typeof x === 'object' ? (x as Record<string, unknown>)[k] : undefined), o)

// ---------- Validación del conjunto ----------
const ids = new Set<string>()
for (const c of conjunto.casos) {
  if (ids.has(c.id)) throw new Error(`id repetido: ${c.id}`)
  ids.add(c.id)
  if (!c.mensaje?.trim() || !Object.keys(c.esperado).length) throw new Error(`caso incompleto: ${c.id}`)
}
const porCategoria = conjunto.casos.reduce<Record<string, number>>((m, c) => ({ ...m, [c.categoria]: (m[c.categoria] ?? 0) + 1 }), {})
console.log(`Casos: ${conjunto.casos.length} — ${Object.entries(porCategoria).map(([k, v]) => `${k} ${v}`).join(', ')}`)
console.log(`Críticos: ${conjunto.casos.filter((c) => c.critico).length}. Etiquetas por confirmar: ${conjunto.casos.filter((c) => c.revisar).map((c) => c.id).join(', ') || 'ninguna'}`)

// ---------- Estimación de costo (sin IA) ----------
// Tokens medidos en E2E (uso_ia_chat): instrucciones cacheadas 14 708;
// contexto + mensaje ≈ 450 sin caché; salida ≈ 90. Sonnet 5.x / Haiku 5.5
// usan un tokenizador nuevo: ≈ +30 % de tokens para el mismo texto.
function estimar(m: string): number {
  const f = m === 'claude-sonnet-4-6' ? 1 : 1.3
  const n = conjunto.casos.length
  const escritura = costoEstimadoUsd(m, { entrada: 0, salida: 0, cacheEscritura: 14708 * f, cacheEscritura1h: 0, cacheLectura: 0, busquedas: 0 })
  const porCaso = costoEstimadoUsd(m, { entrada: 450 * f, salida: 90 * f, cacheEscritura: 0, cacheEscritura1h: 0, cacheLectura: 14708 * f, busquedas: 0 })
  return escritura + porCaso * n
}
for (const m of ['claude-sonnet-4-6', 'claude-haiku-5-5']) console.log(`Costo estimado ${m}: US$${estimar(m).toFixed(3)} (una escritura de caché + ${conjunto.casos.length} lecturas)`)

if (!ejecutar) {
  console.log('\nSin --ejecutar: no se llamó a la IA.')
  process.exit(0)
}
if (process.env.EVAL_NIVEL0_AUTORIZADO !== '1') {
  console.error('Corrida pagada sin EVAL_NIVEL0_AUTORIZADO=1: detenida.')
  process.exit(1)
}

;(async () => {
  const { clasificarNivel0 } = await import('../../lib/clasificadorNivel0')
  const { default: Anthropic } = await import('@anthropic-ai/sdk')
  const base = new Anthropic({ apiKey: process.env.ANTHROPIC_API_KEY })
  let gasto = 0
  const cuenta = { llamadas: 0, escrituras: 0, lecturas: 0, tokensEscritura: 0, tokensLectura: 0, tokensEntrada: 0, tokensSalida: 0 }
  // Peor caso de UNA llamada, comprobado ANTES de hacerla (incluye cada
  // reintento del clasificador): todo el prefijo como escritura en frío,
  // contexto sin caché y la salida máxima permitida. Prompt < 100K tokens:
  // Haiku 5.5 cobra más por encima (se detiene si se acercara).
  const factor = modelo === 'claude-sonnet-4-6' ? 1 : 1.3
  const peorCaso = (maxTokens: number) => costoEstimadoUsd(modelo, { entrada: 2000 * factor, salida: maxTokens, cacheEscritura: 16000 * factor, cacheEscritura1h: 0, cacheLectura: 0, busquedas: 0 })
  class TopeAlcanzado extends Error {}
  // Mismo clasificador y prompt; solo cambia el modelo. Acumula el costo real.
  const cliente = {
    messages: {
      create: async (p: Anthropic.MessageCreateParamsNonStreaming, o?: Anthropic.RequestOptions) => {
        if (gasto + peorCaso(p.max_tokens) > tope) throw new TopeAlcanzado(`la siguiente llamada podría superar el tope (gastado US$${gasto.toFixed(4)})`)
        const r = await base.messages.create({ ...p, model: modelo }, o)
        const u = r.usage as Anthropic.Usage & { cache_creation?: { ephemeral_1h_input_tokens?: number } | null }
        const escritura = u.cache_creation_input_tokens ?? 0, lectura = u.cache_read_input_tokens ?? 0
        if (u.input_tokens + escritura + lectura > 100_000) throw new TopeAlcanzado('prompt mayor de 100K tokens (tarifa de contexto largo de Haiku 5.5)')
        cuenta.llamadas++; if (escritura) cuenta.escrituras++; if (lectura) cuenta.lecturas++
        cuenta.tokensEscritura += escritura; cuenta.tokensLectura += lectura; cuenta.tokensEntrada += u.input_tokens; cuenta.tokensSalida += u.output_tokens
        gasto += costoEstimadoUsd(modelo, { entrada: u.input_tokens, salida: u.output_tokens, cacheEscritura: escritura - (u.cache_creation?.ephemeral_1h_input_tokens ?? 0), cacheEscritura1h: u.cache_creation?.ephemeral_1h_input_tokens ?? 0, cacheLectura: lectura, busquedas: 0 })
        return r
      },
    },
  }
  const filas: { id: string; categoria: string; ok: boolean; critico: boolean; confianza: number; fallo: string | null; ms: number; diferencias: string[] }[] = []
  for (const c of conjunto.casos) {
    const t0 = Date.now()
    let r: Record<string, unknown>
    try {
      r = await clasificarNivel0(c.mensaje, conjunto.sesion as never, c.historial ?? [], cliente as never, undefined, c.documento_activo) as unknown as Record<string, unknown>
    } catch (e) {
      if (e instanceof TopeAlcanzado) { console.log(`Detenido en ${c.id}: ${e.message}.`); break }
      throw e
    }
    // El clasificador convierte un error de llamada en fallo técnico: si fue
    // el tope, se detiene sin contarlo como error de clasificación.
    if (gasto + peorCaso(1500) > tope && (r.fallo_tecnico as { motivo?: string } | undefined)?.motivo === 'error_llamada') { console.log(`Detenido en ${c.id}: tope.`); break }
    const diferencias: string[] = []
    for (const [campo, esperado] of Object.entries(c.esperado)) {
      const obtenido = valor(r, campo)
      const valido = obtenido === esperado || (campo === 'intencion_principal' && c.alternativas?.includes(String(obtenido)))
      if (!valido) diferencias.push(`${campo}: esperado ${JSON.stringify(esperado)}, obtuvo ${JSON.stringify(obtenido)}`)
    }
    for (const [campo, elemento] of Object.entries(c.esperado_lista ?? {})) if (!(valor(r, campo) as unknown[] | undefined)?.includes(elemento)) diferencias.push(`${campo}: falta ${elemento}`)
    for (const [campo, prohibidos] of Object.entries(c.prohibido ?? {})) if (prohibidos.includes(String(valor(r, campo)))) diferencias.push(`${campo}: PROHIBIDO ${valor(r, campo)}`)
    const fallo = (r.fallo_tecnico as { motivo?: string } | undefined)?.motivo ?? null
    filas.push({ id: c.id, categoria: c.categoria, ok: !diferencias.length && !fallo, critico: c.critico, confianza: Number(r.nivel_confianza ?? 0), fallo, ms: Date.now() - t0, diferencias })
    console.log(`${diferencias.length || fallo ? '✗' : '✓'} ${c.id} ${Date.now() - t0}ms conf=${r.nivel_confianza}${fallo ? ` fallo=${fallo}` : ''}${diferencias.length ? ` — ${diferencias.join('; ')}` : ''}`)
  }
  const errores = filas.filter((f) => !f.ok)
  const ms = filas.map((f) => f.ms).sort((a, b) => a - b)
  console.log(`\nModelo ${modelo}: ${filas.length - errores.length}/${filas.length} correctos; críticos con error: ${errores.filter((f) => f.critico).length}; con confianza ≥ 0.8: ${errores.filter((f) => f.confianza >= 0.8).length}; fallos técnicos: ${filas.filter((f) => f.fallo).length}`)
  console.log(`Llamadas ${cuenta.llamadas} (reintentos ${cuenta.llamadas - filas.length}); escrituras de caché ${cuenta.escrituras} (${cuenta.tokensEscritura} tokens), lecturas ${cuenta.lecturas} (${cuenta.tokensLectura} tokens); entrada sin caché ${cuenta.tokensEntrada}; salida ${cuenta.tokensSalida}.`)
  console.log(`Latencia mediana ${ms[Math.floor(ms.length / 2)] ?? 0} ms, p90 ${ms[Math.floor(ms.length * 0.9)] ?? 0} ms. Gasto estimado US$${gasto.toFixed(4)}.`)
})().catch((e) => { console.error(e); process.exit(1) })
