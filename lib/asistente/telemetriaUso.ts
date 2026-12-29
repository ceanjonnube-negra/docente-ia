// lib/asistente/telemetriaUso.ts
//
// Telemetría de uso de IA del Chat (E0), central y sin contenido: por cada
// turno, una fila por llamada al modelo (clasificación, respuesta,
// continuación o herramienta) y una fila del turno con sus tiempos por
// etapa. Nunca guarda prompts, respuestas, nombres, imágenes ni datos de
// alumnos: solo ruta, canal, modelo, tokens, caché, búsquedas, costo
// estimado, duración y estado.
//
// Se mide en un solo punto: medirCliente envuelve el cliente de Anthropic
// (con o sin streaming) y registra el uso de cada llamada que pasa por él;
// los reintentos quedan como llamadas distintas (intento) y la escritura es
// idempotente (request_id, ejecucion, secuencia). El envío ocurre DESPUÉS de
// la respuesta (after) y un fallo nunca afecta al docente.

import type { SupabaseClient } from '@supabase/supabase-js'
import type { ClasificacionNivel0 } from '@/lib/clasificadorNivel0'

export type TipoLlamada = 'clasificacion' | 'respuesta' | 'continuacion' | 'herramienta'
type EstadoLlamada = 'ok' | 'error' | 'cancelada'
type UsoApi = {
  input_tokens?: number | null; output_tokens?: number | null
  cache_creation_input_tokens?: number | null; cache_read_input_tokens?: number | null
  cache_creation?: { ephemeral_5m_input_tokens?: number | null; ephemeral_1h_input_tokens?: number | null } | null
  server_tool_use?: { web_search_requests?: number | null } | null
}

// Tarifas públicas por millón de tokens, verificadas el 2026-12-28 en
// platform.claude.com/docs/en/about-claude/pricing (Claude API, global):
//   Sonnet 4.6: $3/$15, lectura de caché 0.1×;
//   Sonnet 5.5 y 5.6: $2/$10, lectura de caché 0.05× ($0.10);
//   Haiku 5.5: $0.10/$0.50 con prompt ≤ 100K tokens y $0.50/$2.50 si el
//   prompt (entrada + caché escrita + caché leída) pasa de 100K; lectura 0.1×.
// Escritura de caché: 1.25× (5 min) o 2× (1 h). Búsqueda web: $10 por 1,000.
// Es una ESTIMACIÓN (precio de lista), no la factura.
type Tarifa = { entrada: number; salida: number; lectura: number }
const PRECIOS: Record<string, { base: Tarifa; largo?: { desde: number; tarifa: Tarifa } }> = {
  'claude-sonnet-4-6': { base: { entrada: 3, salida: 15, lectura: 0.1 } },
  'claude-sonnet-5-5': { base: { entrada: 2, salida: 10, lectura: 0.05 } },
  'claude-sonnet-5-6': { base: { entrada: 2, salida: 10, lectura: 0.05 } },
  'claude-haiku-5-5': { base: { entrada: 0.1, salida: 0.5, lectura: 0.1 }, largo: { desde: 100_000, tarifa: { entrada: 0.5, salida: 2.5, lectura: 0.1 } } },
}
export const modeloConTarifa = (modelo: string | null) => !!modelo && modelo in PRECIOS
const USD_POR_BUSQUEDA = 0.01

export type UsoLlamada = { entrada: number; salida: number; cacheEscritura: number; cacheEscritura1h: number; cacheLectura: number; busquedas: number }
const usoVacio = (): UsoLlamada => ({ entrada: 0, salida: 0, cacheEscritura: 0, cacheEscritura1h: 0, cacheLectura: 0, busquedas: 0 })

export function costoEstimadoUsd(modelo: string | null, u: UsoLlamada): number {
  const precio = modelo ? PRECIOS[modelo] : undefined
  const busquedas = u.busquedas * USD_POR_BUSQUEDA
  if (!precio) return Math.round(busquedas * 1e6) / 1e6
  const prompt = u.entrada + u.cacheEscritura + u.cacheLectura
  const p = precio.largo && prompt > precio.largo.desde ? precio.largo.tarifa : precio.base
  const escritura5m = Math.max(0, u.cacheEscritura - u.cacheEscritura1h)
  const usd = (u.entrada * p.entrada + escritura5m * p.entrada * 1.25 + u.cacheEscritura1h * p.entrada * 2 + u.cacheLectura * p.entrada * p.lectura + u.salida * p.salida) / 1_000_000 + busquedas
  return Math.round(usd * 1e6) / 1e6
}

type Llamada = { secuencia: number; tipo: TipoLlamada; intento: number; modelo: string | null; estado: EstadoLlamada; uso: UsoLlamada; ms: number; msPrimerToken: number | null }
// Intención clasificada del turno: catálogo CERRADO, idéntico a las
// intenciones de Nivel 0 (la comprobación de tipos de abajo falla si falta
// o sobra alguna) y a la restricción de la tabla (migración
// 20261218000000). Origen: el modelo, un detector determinista de la
// cadena previa o el respaldo ante un fallo técnico del clasificador.
type Intencion = ClasificacionNivel0['intencion_principal']
export const INTENCIONES_TELEMETRIA = [
  'consultar_asistencia', 'registrar_asistencia', 'marcar_asistencia_individual', 'consultar_asistencia_grupo',
  'consultar_apoyo', 'consultar_documentos', 'consultar_calendario', 'ficha_descriptiva',
  'reporte_evaluacion_alumno', 'reporte_evaluacion_grupo', 'ajustar_documento_academico',
  'planeacion_generar', 'planeacion_consultar', 'consultar_alumno_lista', 'navegar_alumno_lista',
  'consultar_incidencias_alumno', 'navegar_lista_filtrada', 'actualizar_perfil_docente', 'registrar_incidencia',
  'consultar_resultados_alumno', 'consultar_resultados_grupo', 'conversacion_general',
  'editar_documento_activo', 'entregar_documento_activo', 'intencion_no_reconocida',
] as const satisfies readonly Intencion[]
const catalogoCompleto: [Exclude<Intencion, (typeof INTENCIONES_TELEMETRIA)[number]>] extends [never] ? true : false = true
void catalogoCompleto
export type OrigenClasificacion = 'modelo' | 'determinista' | 'fallback'

export type MetaTurno = { requestId: string; ejecucion: string; turnoId: string | null; docenteId: string; canal: 'texto' | 'voz' }

export class TelemetriaTurno {
  private llamadas: Llamada[] = []
  private intentos = new Map<TipoLlamada, number>()
  private marcas = new Map<string, number>()
  private ruta = 'general'
  private clasificacion: { intencion: Intencion; origen: OrigenClasificacion } | null = null
  private fin: number | null = null
  constructor(readonly meta: MetaTurno, private readonly inicio = Date.now(), private readonly ahora: () => number = Date.now) {}
  // Reloj de la telemetría (las duraciones de las llamadas usan el mismo).
  reloj(): number { return this.ahora() }
  fijarRuta(ruta: string) { if (/^[a-z0-9_]{1,40}$/.test(ruta)) this.ruta = ruta }
  fijarClasificacion(intencion: string, origen: OrigenClasificacion) {
    if ((INTENCIONES_TELEMETRIA as readonly string[]).includes(intencion)) this.clasificacion = { intencion: intencion as Intencion, origen }
  }
  // Etapas del turno (primera vez que ocurre cada una).
  marcar(etapa: string) { if (!this.marcas.has(etapa)) this.marcas.set(etapa, this.ahora() - this.inicio) }
  terminar() { if (this.fin === null) this.fin = this.ahora() - this.inicio }
  iniciarLlamada(tipo: TipoLlamada, modelo: string | null): Llamada {
    const intento = (this.intentos.get(tipo) ?? 0) + 1
    this.intentos.set(tipo, intento)
    // Solo identificadores de modelo válidos (nunca texto libre).
    const l: Llamada = { secuencia: this.llamadas.length + 1, tipo, intento, modelo: modelo && /^claude-[a-z0-9-]+$/.test(modelo) ? modelo : null, estado: 'ok', uso: usoVacio(), ms: 0, msPrimerToken: null }
    this.llamadas.push(l)
    return l
  }
  // Filas a guardar: la del turno (secuencia 0) y una por llamada.
  filas(): Record<string, unknown>[] {
    const base = { request_id: this.meta.requestId, ejecucion: this.meta.ejecucion, turno_id: this.meta.turnoId, docente_id: this.meta.docenteId, canal: this.meta.canal, ruta: this.ruta }
    const total = this.llamadas.reduce((t, l) => ({ entrada: t.entrada + l.uso.entrada, salida: t.salida + l.uso.salida, cacheEscritura: t.cacheEscritura + l.uso.cacheEscritura, cacheEscritura1h: t.cacheEscritura1h + l.uso.cacheEscritura1h, cacheLectura: t.cacheLectura + l.uso.cacheLectura, busquedas: t.busquedas + l.uso.busquedas }), usoVacio())
    const etapas = Object.fromEntries([...this.marcas.entries()].map(([k, v]) => [k.replace(/[^a-z0-9_:]/gi, '_').slice(0, 40), v]))
    const fila = (l: Pick<Llamada, 'secuencia' | 'tipo' | 'intento' | 'modelo' | 'estado' | 'uso' | 'ms' | 'msPrimerToken'>, costo: number, extra: Record<string, unknown> = {}) => ({
      ...base, secuencia: l.secuencia, tipo: l.tipo, intento: l.intento, modelo: l.modelo, estado: l.estado,
      tokens_entrada: l.uso.entrada, tokens_salida: l.uso.salida, tokens_cache_escritura: l.uso.cacheEscritura, tokens_cache_lectura: l.uso.cacheLectura, busquedas: l.uso.busquedas,
      costo_estimado_usd: costo, ms: Math.round(l.ms), ms_primer_token: l.msPrimerToken === null ? null : Math.round(l.msPrimerToken), ...extra,
    })
    const costoTotal = Math.round(this.llamadas.reduce((n, l) => n + costoEstimadoUsd(l.modelo, l.uso), 0) * 1e6) / 1e6
    // Llamadas fallidas o canceladas sin uso reportado: su facturación es
    // desconocida (la columna de costo no admite nulos; el 0 de esas filas NO
    // significa gratuito y el turno lo declara en «etapas»).
    const costoDesconocido = this.llamadas.filter((l) => l.estado !== 'ok' && !l.uso.entrada && !l.uso.salida && !l.uso.cacheEscritura && !l.uso.cacheLectura).length
    const estadoTurno: EstadoLlamada = this.llamadas.some((l) => l.estado === 'cancelada') ? 'cancelada' : this.llamadas.some((l) => l.estado === 'error') && !this.llamadas.some((l) => l.tipo === 'respuesta' && l.estado === 'ok') ? 'error' : 'ok'
    return [
      fila({ secuencia: 0, tipo: 'turno' as TipoLlamada, intento: 1, modelo: null, estado: estadoTurno, uso: total, ms: this.fin ?? this.ahora() - this.inicio, msPrimerToken: this.marcas.get('claude:first_text_received') ?? null }, costoTotal, { etapas: { ...etapas, llamadas: this.llamadas.length, ...(costoDesconocido ? { llamadas_costo_desconocido: costoDesconocido } : {}) }, intencion: this.clasificacion?.intencion ?? null, origen_clasificacion: this.clasificacion?.origen ?? null }),
      ...this.llamadas.map((l) => fila(l, costoEstimadoUsd(l.modelo, l.uso))),
    ]
  }
}

function sumarUso(l: Llamada, u: UsoApi | null | undefined, inicial: boolean) {
  if (!u) return
  if (inicial) {
    l.uso.entrada += u.input_tokens ?? 0
    l.uso.cacheEscritura += u.cache_creation_input_tokens ?? 0
    l.uso.cacheEscritura1h += u.cache_creation?.ephemeral_1h_input_tokens ?? 0
    l.uso.cacheLectura += u.cache_read_input_tokens ?? 0
  }
  // message_delta trae la salida ACUMULADA de la llamada y las búsquedas.
  if (u.output_tokens !== undefined && u.output_tokens !== null) l.uso.salida = u.output_tokens
  if (u.server_tool_use?.web_search_requests) l.uso.busquedas = u.server_tool_use.web_search_requests
}
const esCancelacion = (e: unknown) => e instanceof Error && (e.name === 'AbortError' || /abort|cancel/i.test(e.name) || /aborted|cancelad/i.test(e.message))

type Creador = { messages: { create: (...args: never[]) => unknown } }
// Cliente medido: mismo cliente, misma interfaz; cada messages.create queda
// registrado como una llamada del tipo indicado (con o sin streaming).
export function medirCliente<T extends Creador>(cliente: T, telemetria: TelemetriaTurno | null, tipo: TipoLlamada): T {
  if (!telemetria) return cliente
  const create = (...args: unknown[]) => {
    const params = (args[0] ?? {}) as { model?: string; stream?: boolean }
    const l = telemetria.iniciarLlamada(tipo, typeof params.model === 'string' ? params.model : null)
    const inicio = telemetria.reloj()
    let resultado: unknown
    try {
      resultado = Reflect.apply(cliente.messages.create as (...a: unknown[]) => unknown, cliente.messages, args)
    } catch (e) {
      l.estado = esCancelacion(e) ? 'cancelada' : 'error'; l.ms = telemetria.reloj() - inicio
      throw e
    }
    const terminar = (estado: EstadoLlamada) => { l.estado = estado; l.ms = telemetria.reloj() - inicio }
    // Modelo EFECTIVO: el que la API informa en la respuesta. Si no lo informa
    // queda el solicitado; si informa uno sin tarifa conocida, también queda
    // el solicitado (el costo no se pierde) y se registra la diferencia.
    const efectivo = (m: unknown) => {
      if (typeof m !== 'string' || !/^claude-[a-z0-9-]+$/.test(m) || m === l.modelo) return
      if (modeloConTarifa(m)) l.modelo = m
      else console.warn(`[USO_IA] modelo efectivo sin tarifa: ${m} (solicitado ${l.modelo ?? '-'})`)
    }
    return Promise.resolve(resultado).then((r) => {
      if (!params.stream) {
        efectivo((r as { model?: unknown })?.model)
        sumarUso(l, (r as { usage?: UsoApi })?.usage, true)
        terminar('ok')
        return r
      }
      // Streaming: se observa cada evento sin alterar el flujo.
      const original = r as AsyncIterable<{ type: string; message?: { usage?: UsoApi; model?: unknown }; usage?: UsoApi; delta?: { type?: string } }>
      return new Proxy(original as object, {
        get(objetivo, prop, receptor) {
          if (prop !== Symbol.asyncIterator) { const v = Reflect.get(objetivo, prop, receptor); return typeof v === 'function' ? v.bind(objetivo) : v }
          return () => {
            const it = original[Symbol.asyncIterator]()
            let completo = false
            return {
              async next() {
                try {
                  const n = await it.next()
                  if (n.done) { terminar(completo ? 'ok' : l.estado === 'ok' ? 'ok' : l.estado); return n }
                  const ev = n.value
                  if (ev.type === 'message_start') { efectivo(ev.message?.model); sumarUso(l, ev.message?.usage, true) }
                  if (ev.type === 'message_delta') sumarUso(l, ev.usage, false)
                  if (ev.type === 'content_block_delta' && ev.delta?.type === 'text_delta' && l.msPrimerToken === null) l.msPrimerToken = telemetria.reloj() - inicio
                  if (ev.type === 'message_stop') completo = true
                  return n
                } catch (e) { terminar(esCancelacion(e) ? 'cancelada' : 'error'); throw e }
              },
              async return(v?: unknown) { terminar(completo ? 'ok' : 'cancelada'); return it.return ? it.return(v) : { done: true as const, value: v } },
            }
          }
        },
      })
    }, (e: unknown) => { terminar(esCancelacion(e) ? 'cancelada' : 'error'); throw e })
  }
  const mensajes = new Proxy(cliente.messages, { get: (o, p, r) => (p === 'create' ? create : Reflect.get(o, p, r)) })
  return new Proxy(cliente, { get: (o, p, r) => (p === 'messages' ? mensajes : Reflect.get(o, p, r)) }) as T
}

// Envío idempotente (sin bloquear al docente: se llama desde after). La
// retención (90 días) se aplica de forma ocasional y acotada.
export const RETENCION_DIAS = 90
export async function enviarTelemetria(sb: SupabaseClient, telemetria: TelemetriaTurno, azar: () => number = Math.random): Promise<void> {
  try {
    telemetria.terminar()
    const filas = telemetria.filas()
    // Sin llamadas de IA solo se guarda un turno ya clasificado (p. ej. una
    // consulta determinista); los descartes tempranos no se registran.
    if (filas.length <= 1 && !(filas[0]?.etapas as { llamadas?: number } | undefined)?.llamadas && !filas[0]?.intencion) return
    const { error } = await sb.from('uso_ia_chat').upsert(filas, { onConflict: 'request_id,ejecucion,secuencia', ignoreDuplicates: true })
    if (error) { console.error(`[USO_IA] no se guardó la telemetría: ${error.message.slice(0, 160)}`); return }
    if (azar() < 0.01) await sb.rpc('uso_ia_chat_purgar', { p_dias: RETENCION_DIAS })
  } catch (e) {
    console.error(`[USO_IA] telemetría omitida: ${e instanceof Error ? e.message.slice(0, 160) : 'error'}`)
  }
}
