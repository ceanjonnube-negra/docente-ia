// app/api/evaluacion-nivel0/route.ts
//
// TEMPORAL — evaluación etiquetada de Nivel 0 (Sonnet 4.6 vs Haiku 5.5).
// Se elimina al terminar la evaluación. Solo en el Preview de la rama
// feat/chat-optimizacion-costos contra Supabase E2E; en cualquier otro
// entorno responde 404. El acceso al Preview ya exige la protección de
// Vercel; además debe estar activa EVAL_NIVEL0_PREVIEW=1 (solo esta rama).
//
// Corridas, modelos, topes y casos los define el servidor (casos.json con
// una sesión ficticia: sin datos reales). Solo llama al clasificador de
// Nivel 0: sin herramientas operativas ni escrituras académicas. Cada
// corrida se reserva una sola vez en uso_ia_chat (clave única) y cada
// llamada se registra con la telemetría existente (ruta evaluacion_nivel0).
// Antes de cada llamada (incluidos reintentos) se comprueba que el peor
// caso no supere el tope de la corrida.

import { createClient } from '@supabase/supabase-js'
import Anthropic from '@anthropic-ai/sdk'
import { clasificarNivel0 } from '@/lib/clasificadorNivel0'
import { costoEstimadoUsd, enviarTelemetria, medirCliente, TelemetriaTurno } from '@/lib/asistente/telemetriaUso'
import conjunto from '@/scripts/evaluacion-nivel0/casos.json'
import { calificarCaso, type CasoNivel0 } from '@/scripts/evaluacion-nivel0/calificar'

export const runtime = 'nodejs'
export const maxDuration = 300

const RAMA = 'feat/chat-optimizacion-costos'
const REF_E2E = 'wxmnnielzngutntdpect'
const DOCENTE_EVALUACION = '00000000-0000-0000-0000-000000000000'
const CORRIDAS: Record<string, { modelo: string; tope: number }> = {
  // 'n0-20261218-haiku' quedó reservada por la primera corrida (detenida por
  // un error de contabilidad ya corregido): no se reutiliza.
  'n0-20261218-haiku-b': { modelo: 'claude-haiku-5-5', tope: 0.05 },
  'n0-20261218-sonnet': { modelo: 'claude-sonnet-4-6', tope: 0.45 },
}

class TopeAlcanzado extends Error {}

export async function POST(request: Request): Promise<Response> {
  if (process.env.VERCEL_ENV !== 'preview' || process.env.VERCEL_GIT_COMMIT_REF !== RAMA || process.env.EVAL_NIVEL0_PREVIEW !== '1'
    || !process.env.NEXT_PUBLIC_SUPABASE_URL?.includes(REF_E2E)) return new Response('No disponible.', { status: 404 })
  const id = new URL(request.url).searchParams.get('corrida') ?? ''
  const corrida = CORRIDAS[id]
  if (!corrida) return Response.json({ error: 'corrida desconocida' }, { status: 400 })

  const sb = createClient(process.env.NEXT_PUBLIC_SUPABASE_URL!, process.env.SUPABASE_SERVICE_ROLE_KEY!, { auth: { persistSession: false } })
  // Reserva única de la corrida: una segunda invocación choca con la clave.
  const reserva = await sb.from('uso_ia_chat').insert({ request_id: `eval-${id}`, ejecucion: 'reserva', secuencia: 0, docente_id: DOCENTE_EVALUACION, canal: 'texto', ruta: 'evaluacion_nivel0', tipo: 'turno', estado: 'ok' })
  if (reserva.error) return Response.json({ error: reserva.error.code === '23505' ? 'corrida ya ejecutada' : 'no se pudo reservar la corrida' }, { status: 409 })

  const { modelo, tope } = corrida
  const factor = modelo === 'claude-sonnet-4-6' ? 1 : 1.3
  const peorCaso = (maxTokens: number) => costoEstimadoUsd(modelo, { entrada: 2000 * factor, salida: maxTokens, cacheEscritura: 16000 * factor, cacheEscritura1h: 0, cacheLectura: 0, busquedas: 0 })
  const base = new Anthropic({ apiKey: process.env.ANTHROPIC_API_KEY })
  let gasto = 0
  let detenido: string | null = null
  const resultados: Record<string, unknown>[] = []

  for (const c of conjunto.casos as unknown as CasoNivel0[]) {
    const tel = new TelemetriaTurno({ requestId: `eval-${id}-${c.id}`, ejecucion: 'e1', turnoId: null, docenteId: DOCENTE_EVALUACION, canal: 'texto' })
    tel.fijarRuta('evaluacion_nivel0')
    // Mismo clasificador y prompt de producción; solo cambia el modelo, ANTES
    // de medir (la telemetría registra y cotiza el modelo que realmente se llamó).
    const conTope = {
      messages: {
        create: (p: Anthropic.MessageCreateParamsNonStreaming, o?: Anthropic.RequestOptions) => {
          if (gasto + peorCaso(p.max_tokens) > tope) throw new TopeAlcanzado('tope')
          return base.messages.create(p, o)
        },
      },
    }
    const medido = medirCliente(conTope as never, tel, 'clasificacion')
    const conModelo = { messages: { create: (p: Anthropic.MessageCreateParamsNonStreaming, o?: Anthropic.RequestOptions) => medido.messages.create({ ...p, model: modelo }, o) } }
    const t0 = Date.now()
    const r = await clasificarNivel0(c.mensaje, conjunto.sesion as never, c.historial ?? [], conModelo as never, undefined, c.documento_activo) as unknown as Record<string, unknown>
    const ms = Date.now() - t0
    tel.terminar()
    const filas = tel.filas()
    const llamadas = filas.slice(1)
    gasto += Number(filas[0].costo_estimado_usd)
    await enviarTelemetria(sb, tel)
    const sinLlamada = !llamadas.some((l) => l.estado === 'ok')
    if (sinLlamada && gasto + peorCaso(1500) > tope) { detenido = c.id; break }
    const { calificacion, prohibido, detalle } = calificarCaso(c, r)
    resultados.push({
      id: c.id, categoria: c.categoria, critico: c.critico, calificacion, prohibido, detalle,
      intencion: r.intencion_principal, confianza: r.nivel_confianza, requiere_confirmacion: r.requiere_confirmacion,
      fallo: (r.fallo_tecnico as { motivo?: string } | undefined)?.motivo ?? null, ms,
      llamadas: llamadas.length, entrada: llamadas.reduce((n, l) => n + Number(l.tokens_entrada), 0), salida: llamadas.reduce((n, l) => n + Number(l.tokens_salida), 0),
      cache_escritura: llamadas.reduce((n, l) => n + Number(l.tokens_cache_escritura), 0), cache_lectura: llamadas.reduce((n, l) => n + Number(l.tokens_cache_lectura), 0),
      costo: filas[0].costo_estimado_usd,
    })
  }
  return Response.json({ corrida: id, modelo, tope, gasto: Math.round(gasto * 1e6) / 1e6, detenido, resultados }, { headers: { 'Cache-Control': 'no-store' } })
}
