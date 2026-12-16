// lib/vigilancia/procesadorIA.ts
//
// Proceso central de inteligencia (etapa 3A), una vez por publicación y
// versión para todos los docentes:
//   triaje agrupado (Haiku) → prioridad decidida en el servidor → texto
//   oficial y adjuntos (descarga segura, extracción y selección
//   determinista) → conteo real de tokens → análisis (Sonnet) → citas
//   literales → verificación semántica (Haiku) → criticidad → guardado.
// Lease propio («ia-central»): un solo proceso a la vez; cada escritura lo
// exige. Antes de CADA llamada se reserva en la base su costo máximo
// (tokens contados × tarifa, con la salida máxima) contra el presupuesto
// mensual; los análisis cuentan además contra el límite diario. Lo que no
// cabe queda pendiente con su prioridad. Cada llamada registra su costo real.

import { construirTextoCanonico } from './textoCanonico'
import { createHash, randomUUID } from 'node:crypto'
import type { ResultadoDescarga } from './descargaSegura'
import { FUENTES_OFICIALES, type FuenteOficial, type TipoFuente } from './fuentes'
import { ErrorClaude, type ContarTokens, type LlamadaClaude, type PeticionClaude } from './claude'
import { costoUsd, MODELOS_VIGILANCIA, type ModeloVigilancia, type UsoTokens } from './modelos'
import {
  citasValidas, ESQUEMA_ANALISIS, ESQUEMA_TRIAJE, ESQUEMA_VERIFICACION, interpretarTriaje, SISTEMA_ANALISIS, SISTEMA_TRIAJE, SISTEMA_VERIFICACION,
  elegibilidadAnalisis, solicitudAnalisis, solicitudTriaje, solicitudVerificacion, validarAnalisis, type ItemTriaje, type SalidaAnalisis, type Triaje, type Veredicto,
} from './inteligencia'
import { extraerPaginas, segmentar, seleccionar, type AdjuntoCobertura, type Unidad } from './textoOficial'

export const PROCESO_IA = 'ia-central'
// Antigüedad de una reserva sin consumo registrado para considerarla huérfana
// (tres veces el lease: ninguna corrida viva puede tenerla abierta).
const RESERVA_HUERFANA_SEGUNDOS = 900

export const CONFIG_IA = {
  // Presupuesto monetario mensual (zona de México), controlado en la base.
  presupuestoMensualUsd: 10,
  analisisDiarios: 15,
  // Límite por ejecución (pruebas controladas); el diario lo aplica la base.
  maxAnalisisPorEjecucion: Number.POSITIVE_INFINITY,
  // Solo analizar novedades de estas fuentes (vacío = todas).
  fuentesAnalisis: [] as string[],
  // Límite de entrada del análisis, contado con la API de conteo sobre el
  // contexto completo (instrucciones, esquema y texto).
  tokensEntradaAnalisis: 30_000,
  // Primera aproximación de la selección; el conteo real la ajusta.
  caracteresPorToken: 2.5,
  maxAjustesSeleccion: 4,
  // Adjuntos PDF del cuerpo principal que se intentan analizar.
  maxAdjuntos: 3,
  loteTriaje: 50,
  maxLotesTriaje: 20,
  maxTokensTriaje: 16_000,
  maxTokensAnalisis: 16_000,
  maxTokensVerificacion: 8_000,
  // No se empieza un análisis nuevo pasado este tiempo (la función tiene un
  // límite de duración); lo pendiente sigue en la cola.
  tiempoMaxMs: 240_000,
  leaseSegundos: 300,
  // Identificador de la corrida (pruebas controladas).
  corrida: '',
}
export type ConfigIA = typeof CONFIG_IA

type Rpc = (nombre: string, args: Record<string, unknown>) => Promise<{ data: unknown; error: { message: string } | null }>
export type DependenciasIA = {
  rpc: Rpc
  llamar: LlamadaClaude
  // Conteo real de tokens del contexto completo (sin generar).
  contarTokens: ContarTokens
  descargar: (url: string, f: FuenteOficial) => Promise<ResultadoDescarga>
  subirEvidencia: (ruta: string, contenido: Buffer, tipo: string) => Promise<void>
  hoy: () => string
  ahora?: () => number
  propietario?: string
  config?: Partial<ConfigIA>
}

export type ResultadoIA = {
  resultado: 'completada' | 'ocupada' | 'ya_ejecutada' | 'lease_perdido' | 'fallida'
  triadas: number; a_analisis: number; sin_analisis: number; descartadas: number
  // Pendientes de análisis que el criterio vigente ya no justifica (pasan a sin_analisis, con su motivo).
  reevaluadas: number
  // Reservas de corridas cortadas abruptamente, cerradas al empezar.
  reservas_recuperadas: number
  analizadas: number; publicables: number; en_revision: number; fallidas: number
  presupuesto_agotado: boolean; tiempo_agotado: boolean
  costo_usd: number
  errores: string[]
  corrida?: string
}

type Pendiente = {
  novedad_id: string; documento_id: string; identidad: string; fuente: string; url: string; titulo: string; dependencia: string | null
  entidad_fuente: string | null; fecha_publicacion: string | null; prefiltro: string; intentos_proceso: number; triaje: unknown; dentro_ventana: boolean
}

class LeasePerdido extends Error {}
class PresupuestoAgotado extends Error {}

const tipoDeFuente = (clave: string): TipoFuente => FUENTES_OFICIALES.find((f) => f.clave === clave)?.tipo ?? 'portal'
// Descarga del texto oficial: mismos límites y lista blanca que la vigilancia.
const FUENTE_TEXTO = { tiposPermitidos: /^(text\/html|application\/(pdf|xhtml\+xml))/i } as FuenteOficial
const rutaDe = (b: Buffer) => { const h = createHash('sha256').update(b).digest('hex'); return `sha256/${h.slice(0, 2)}/${h}` }

export async function procesarInteligencia(deps: DependenciasIA): Promise<ResultadoIA> {
  const cfg = { ...CONFIG_IA, ...deps.config }
  const ahora = deps.ahora ?? Date.now
  const inicio = ahora()
  const r: ResultadoIA = { ...(cfg.corrida ? { corrida: cfg.corrida } : {}), resultado: 'completada', triadas: 0, a_analisis: 0, sin_analisis: 0, descartadas: 0, reevaluadas: 0, reservas_recuperadas: 0, analizadas: 0, publicables: 0, en_revision: 0, fallidas: 0, presupuesto_agotado: false, tiempo_agotado: false, costo_usd: 0, errores: [] }

  const llamarRpc = async (nombre: string, args: Record<string, unknown>) => {
    const x = await deps.rpc(nombre, args)
    if (x.error) {
      if (/lease_perdido/.test(x.error.message)) throw new LeasePerdido(x.error.message)
      throw new Error(`${nombre}: ${x.error.message}`)
    }
    return x.data
  }
  const propietario = deps.propietario ?? randomUUID()
  // Con corrida: registro y lease en una sola transacción (una vez por corrida).
  const lease = (cfg.corrida
    ? await llamarRpc('vigilancia_iniciar_corrida', { p_fuente: PROCESO_IA, p_corrida: cfg.corrida, p_propietario: propietario, p_segundos: cfg.leaseSegundos })
    : await llamarRpc('vigilancia_adquirir_lease', { p_fuente: PROCESO_IA, p_propietario: propietario, p_segundos: cfg.leaseSegundos })) as { resultado: string; generacion?: number }
  if (lease.resultado === 'ya_ejecutada') return { ...r, resultado: 'ya_ejecutada' }
  if (lease.resultado !== 'adquirida') return { ...r, resultado: 'ocupada' }
  const g = lease.generacion
  const conLease = (args: Record<string, unknown>) => ({ p_fuente: PROCESO_IA, p_generacion: g, ...args })
  let renovado = ahora()
  const renovar = async () => {
    if (ahora() - renovado < (cfg.leaseSegundos * 1000) / 3) return
    await llamarRpc('vigilancia_renovar_lease', conLease({ p_segundos: cfg.leaseSegundos }))
    renovado = ahora()
  }
  // Costo máximo de una llamada: entrada contada sin caché y salida máxima.
  const costoMaximo = (p: PeticionClaude, tokens: number) => costoUsd(p.modelo, { input_tokens: tokens, output_tokens: p.maxTokens })
  // Consumo real de cada llamada (cierra su reserva; también en error).
  const consumo = async (id: number, proceso: 'triaje' | 'analisis' | 'verificacion', modelo: ModeloVigilancia, novedades: string[], uso: UsoTokens | null, solicitudId: string | null, error: string | null) => {
    const costo = uso ? costoUsd(modelo, uso) : 0
    r.costo_usd = Math.round((r.costo_usd + costo) * 1e6) / 1e6
    await llamarRpc('vigilancia_ia_registrar_consumo', conLease({
      p_consumo: {
        id, proceso, estado: error ? 'error' : 'ok', modelo, novedades, solicitud_id: solicitudId,
        tokens_entrada: uso?.input_tokens ?? 0, tokens_salida: uso?.output_tokens ?? 0,
        tokens_cache_escritura: uso?.cache_creation_input_tokens ?? 0, tokens_cache_lectura: uso?.cache_read_input_tokens ?? 0,
        costo_usd: costo, detalle: error,
      },
    }))
  }
  // Reserva y llamada (triaje o verificación) con su registro de consumo.
  const llamarConReserva = async (proceso: 'triaje' | 'verificacion', p: PeticionClaude, novedades: string[]) => {
    const tokens = await deps.contarTokens(p)
    const reserva = (await llamarRpc('vigilancia_ia_reservar_gasto', conLease({ p_proceso: proceso, p_novedades: novedades, p_estimado_usd: costoMaximo(p, tokens), p_limite_mensual_usd: cfg.presupuestoMensualUsd }))) as { resultado: string; consumo_id?: number }
    if (reserva.resultado !== 'reservada') throw new PresupuestoAgotado(`presupuesto mensual (${proceso})`)
    try {
      const resp = await deps.llamar(p)
      await consumo(reserva.consumo_id!, proceso, p.modelo, novedades, resp.uso, resp.solicitudId, null)
      return resp
    } catch (e) {
      if (e instanceof LeasePerdido) throw e
      const ec = e instanceof ErrorClaude ? e : null
      await consumo(reserva.consumo_id!, proceso, p.modelo, novedades, ec?.uso ?? null, ec?.solicitudId ?? null, (e as Error).message)
      throw e
    }
  }
  const fallar = async (novedad: string, error: string) => {
    r.errores.push(error.slice(0, 200))
    await llamarRpc('vigilancia_ia_fallar_novedad', conLease({ p_novedad: novedad, p_error: error }))
  }

  try {
    // ============================ 0. Recuperación ============================
    // Reservas de corridas anteriores cortadas por la plataforma (sin
    // manejadores): se cierran con su costo máximo; lo abandonado dos veces
    // pasa a revisión. Solo reservas más antiguas que el lease.
    const recuperadas = (await llamarRpc('vigilancia_ia_recuperar_reservas', conLease({ p_antiguedad_segundos: RESERVA_HUERFANA_SEGUNDOS }))) as { cerradas?: number } | null
    r.reservas_recuperadas = recuperadas?.cerradas ?? 0

    // ============================ 1. Triaje ============================
    for (let lote = 0; lote < cfg.maxLotesTriaje; lote++) {
      if (ahora() - inicio > cfg.tiempoMaxMs) { r.tiempo_agotado = true; break }
      await renovar()
      const pendientes = (await llamarRpc('vigilancia_ia_pendientes', conLease({ p_etapa: 'triaje', p_limite: cfg.loteTriaje }))) as Pendiente[]
      if (!pendientes.length) break
      const items: ItemTriaje[] = pendientes.map((p) => ({ novedad_id: p.novedad_id, titulo: p.titulo, dependencia: p.dependencia, fuente: p.fuente, tipo_fuente: tipoDeFuente(p.fuente), entidad_fuente: p.entidad_fuente, fecha_publicacion: p.fecha_publicacion, prefiltro: p.prefiltro }))
      const ids = items.map((x) => x.novedad_id)
      let triajes: ReturnType<typeof interpretarTriaje>
      try {
        const resp = await llamarConReserva('triaje', { modelo: MODELOS_VIGILANCIA.triaje, sistema: SISTEMA_TRIAJE, contenido: solicitudTriaje(items), esquema: ESQUEMA_TRIAJE, maxTokens: cfg.maxTokensTriaje, effort: 'low' }, ids)
        triajes = interpretarTriaje(items, resp.datos)
      } catch (e) {
        if (e instanceof LeasePerdido) throw e
        if (e instanceof PresupuestoAgotado) { r.presupuesto_agotado = true; break }
        for (const id of ids) await fallar(id, `triaje: ${(e as Error).message}`)
        break
      }
      for (const p of pendientes) {
        const t = triajes.get(p.novedad_id)
        if (!t) { await fallar(p.novedad_id, 'triaje: sin resultado para la publicación'); continue }
        // La prioridad la decide el servidor, no el modelo.
        // La prioridad la decide el servidor, con su motivo y la versión del criterio.
        const e = elegibilidadAnalisis(t, p, p.dentro_ventana)
        const estado = (await llamarRpc('vigilancia_ia_guardar_triaje', conLease({ p_novedad: p.novedad_id, p_triaje: { ...t, modelo: MODELOS_VIGILANCIA.triaje, analizar: e.analizar, elegibilidad: { criterio: e.criterio, motivo: e.motivo } } }))) as string
        if (estado === 'sin_cambios') continue
        r.triadas++
        if (estado === 'pendiente_analisis') r.a_analisis++
        else if (estado === 'sin_analisis') r.sin_analisis++
        else r.descartadas++
      }
    }

    // ============================ 2. Análisis ============================
    await renovar()
    const pendientesAnalisis = (await llamarRpc('vigilancia_ia_pendientes', conLease({ p_etapa: 'analisis', p_limite: 200 }))) as Pendiente[]
    // Reevaluación determinista (sin IA) con el criterio vigente: lo que ya no
    // justifica el análisis pasa a sin_analisis; el triaje original se
    // conserva y la transición queda registrada con su motivo.
    const cola: Pendiente[] = []
    for (const p of pendientesAnalisis) {
      const t = p.triaje as Triaje | null
      const e = t?.relevancia ? elegibilidadAnalisis(t, p, p.dentro_ventana) : null
      if (e && !e.analizar) {
        const estado = await llamarRpc('vigilancia_ia_reevaluar_elegibilidad', conLease({ p_novedad: p.novedad_id, p_criterio: e.criterio, p_motivo: e.motivo }))
        if (estado === 'sin_analisis') r.reevaluadas++
        continue
      }
      if (!cfg.fuentesAnalisis.length || cfg.fuentesAnalisis.includes(p.fuente)) cola.push(p)
    }
    let reservadas = 0
    for (const p of cola) {
      if (r.presupuesto_agotado) break
      if (ahora() - inicio > cfg.tiempoMaxMs) { r.tiempo_agotado = true; break }
      if (reservadas >= cfg.maxAnalisisPorEjecucion) break
      await renovar()
      const tipoFuente = tipoDeFuente(p.fuente)
      // a) Texto oficial y adjuntos (sin IA, antes de reservar presupuesto).
      let original: ResultadoDescarga
      let unidades: Unidad[]
      let totalPaginas: number | null
      const evidencias: { ruta: string; cuerpo: Buffer; tipo: string; nombre: string; url: string }[] = []
      const adjuntosCobertura: AdjuntoCobertura[] = []
      try {
        original = await deps.descargar(p.url, FUENTE_TEXTO)
        const principal = await extraerPaginas(original.cuerpo, original.tipoContenido, p.url)
        totalPaginas = principal.formato === 'pdf' ? principal.paginas.length : null
        let analizables = 0
        for (const adj of principal.adjuntos) {
          if (adj.omitir) { adjuntosCobertura.push({ url: adj.url, nombre: adj.nombre, estado: 'no_analizado', motivo: adj.omitir }); continue }
          if (analizables >= cfg.maxAdjuntos) { adjuntosCobertura.push({ url: adj.url, nombre: adj.nombre, estado: 'no_analizado', motivo: `fuera del máximo de ${cfg.maxAdjuntos} adjuntos por publicación` }); continue }
          analizables++
          try {
            const d = await deps.descargar(adj.url, FUENTE_TEXTO)
            const x = await extraerPaginas(d.cuerpo, d.tipoContenido, adj.url)
            const us = segmentar(x.paginas)
            if (x.formato !== 'pdf' || us.reduce((n, u) => n + u.texto.length, 0) < 200) {
              adjuntosCobertura.push({ url: adj.url, nombre: adj.nombre, estado: 'no_analizado', motivo: x.formato !== 'pdf' ? 'no es un PDF' : 'sin texto extraíble' })
              continue
            }
            const ruta = rutaDe(d.cuerpo)
            evidencias.push({ ruta, cuerpo: d.cuerpo, tipo: d.tipoContenido, nombre: adj.nombre, url: adj.url })
            adjuntosCobertura.push({ url: adj.url, nombre: adj.nombre, estado: 'analizado', ruta, paginas: x.paginas.length })
          } catch (e) {
            adjuntosCobertura.push({ url: adj.url, nombre: adj.nombre, estado: 'no_analizado', motivo: `no se pudo obtener: ${(e as Error).message.slice(0, 120)}` })
          }
        }
        // Unidades del TEXTO CANÓNICO (lib/vigilancia/textoCanonico.ts): las
        // mismas que verán la consulta normativa y cualquier reutilización.
        const canonico = await construirTextoCanonico({ identidad: p.identidad, documentoId: p.documento_id, versionId: '', novedadId: p.novedad_id },
          [{ documento: null, url: p.url, ruta: rutaDe(original.cuerpo), cuerpo: original.cuerpo, tipoDeclarado: original.tipoContenido }, ...evidencias.map((ev) => ({ documento: ev.nombre, url: ev.url, ruta: ev.ruta, cuerpo: ev.cuerpo, tipoDeclarado: ev.tipo }))])
        unidades = canonico.unidades
      } catch (e) {
        await fallar(p.novedad_id, `texto oficial: ${(e as Error).message}`); r.fallidas++; continue
      }
      const caracteres = unidades.reduce((n, u) => n + u.texto.length, 0)
      const ruta = rutaDe(original.cuerpo)
      if (caracteres < 200) {
        // Sin texto extraíble: no se gasta en IA; evidencia y revisión.
        await deps.subirEvidencia(ruta, original.cuerpo, original.tipoContenido)
        await llamarRpc('vigilancia_ia_guardar_analisis', conLease({ p_novedad: p.novedad_id, p_estado: 'pendiente_revision', p_texto_ruta: ruta, p_documento: {}, p_analisis: { observaciones: ['sin texto extraíble del documento original; requiere revisión'], cobertura: { completa: false, caracteres_totales: caracteres, paginas_totales: totalPaginas, adjuntos: adjuntosCobertura } } }))
        r.en_revision++; continue
      }

      // b) Selección ajustada al conteo REAL de tokens del contexto completo.
      const metadatos = { titulo: p.titulo, dependencia: p.dependencia, fuente: p.fuente, tipo_fuente: tipoFuente, entidad_fuente: p.entidad_fuente, fecha_publicacion: p.fecha_publicacion, url: p.url }
      let maxCaracteres = Math.floor(cfg.tokensEntradaAnalisis * cfg.caracteresPorToken)
      let sel = seleccionar(unidades, maxCaracteres, p.titulo, totalPaginas)
      let peticion: PeticionClaude = { modelo: MODELOS_VIGILANCIA.analisis, sistema: SISTEMA_ANALISIS, contenido: '', esquema: ESQUEMA_ANALISIS, maxTokens: cfg.maxTokensAnalisis, effort: 'medium' }
      let tokens = Number.POSITIVE_INFINITY
      for (let ajuste = 0; ajuste < cfg.maxAjustesSeleccion; ajuste++) {
        sel.cobertura.adjuntos = adjuntosCobertura
        peticion = { ...peticion, contenido: solicitudAnalisis(metadatos, sel.incluidas, sel.cobertura) }
        tokens = await deps.contarTokens(peticion)
        if (tokens <= cfg.tokensEntradaAnalisis) break
        maxCaracteres = Math.floor(sel.cobertura.caracteres_incluidos * (cfg.tokensEntradaAnalisis / tokens) * 0.95)
        sel = seleccionar(unidades, maxCaracteres, p.titulo, totalPaginas)
      }
      if (tokens > cfg.tokensEntradaAnalisis || !sel.incluidas.length) {
        await fallar(p.novedad_id, `texto oficial: no cabe en ${cfg.tokensEntradaAnalisis} tokens de entrada (${tokens})`); r.fallidas++; continue
      }
      const { incluidas, cobertura } = sel
      cobertura.tokens_contados = tokens

      // c) Presupuesto: límite diario de análisis y gasto mensual (análisis +
      // su verificación), en la base y bajo el lease.
      const estimado = costoMaximo(peticion, tokens) + costoUsd(MODELOS_VIGILANCIA.verificacion, { input_tokens: 12_000, output_tokens: cfg.maxTokensVerificacion })
      const reserva = (await llamarRpc('vigilancia_ia_reservar_analisis', conLease({ p_novedad: p.novedad_id, p_limite_diario: cfg.analisisDiarios, p_estimado_usd: estimado, p_limite_mensual_usd: cfg.presupuestoMensualUsd }))) as { resultado: string; consumo_id?: number }
      if (reserva.resultado === 'presupuesto_agotado') { r.presupuesto_agotado = true; break }
      if (reserva.resultado !== 'reservada') continue
      reservadas++

      try {
        // d) Evidencias (texto y adjuntos analizados) antes de cualquier guardado.
        await deps.subirEvidencia(ruta, original.cuerpo, original.tipoContenido)
        for (const ev of evidencias) await deps.subirEvidencia(ev.ruta, ev.cuerpo, ev.tipo)
        const mapa = new Map(incluidas.map((u) => [u.id, u]))
        let salida: SalidaAnalisis
        try {
          const resp = await deps.llamar(peticion)
          await consumo(reserva.consumo_id!, 'analisis', MODELOS_VIGILANCIA.analisis, [p.novedad_id], resp.uso, resp.solicitudId, null)
          salida = resp.datos as SalidaAnalisis
        } catch (e) {
          if (e instanceof LeasePerdido) throw e
          const ec = e instanceof ErrorClaude ? e : null
          await consumo(reserva.consumo_id!, 'analisis', MODELOS_VIGILANCIA.analisis, [p.novedad_id], ec?.uso ?? null, ec?.solicitudId ?? null, (e as Error).message)
          throw e
        }
        // e) Citas literales y verificación semántica de las que pasan.
        const { validas, rechazadas } = citasValidas(salida, mapa)
        let veredictos: Veredicto[] = []
        if (validas.length) {
          try {
            const resp = await llamarConReserva('verificacion', { modelo: MODELOS_VIGILANCIA.verificacion, sistema: SISTEMA_VERIFICACION, contenido: solicitudVerificacion(validas, mapa), esquema: ESQUEMA_VERIFICACION, maxTokens: cfg.maxTokensVerificacion, effort: 'medium' }, [p.novedad_id])
            veredictos = ((resp.datos as { resultados?: Veredicto[] })?.resultados ?? []).filter((v) => validas.some((a) => a.id === v.id))
          } catch (e) {
            if (e instanceof LeasePerdido) throw e
            // Sin verificación no se publica: se reintenta en otra ejecución.
            throw new Error(`verificación: ${(e as Error).message}`)
          }
        }
        // f) Validación determinista (criticidad en el servidor) y guardado.
        const v = validarAnalisis({ salida, unidades: mapa, cobertura, tipoFuente, fechaPublicacion: p.fecha_publicacion, hoy: deps.hoy(), veredictos, rechazadasPrevias: rechazadas })
        await llamarRpc('vigilancia_ia_guardar_analisis', conLease({
          p_novedad: p.novedad_id, p_estado: v.estado, p_texto_ruta: ruta, p_documento: v.documento,
          p_analisis: { ...v.analisis, modelos: { analisis: MODELOS_VIGILANCIA.analisis, verificacion: MODELOS_VIGILANCIA.verificacion }, documento_original: p.url },
        }))
        r.analizadas++
        if (v.estado === 'publicable') r.publicables++
        else r.en_revision++
      } catch (e) {
        if (e instanceof LeasePerdido) throw e
        await fallar(p.novedad_id, `análisis: ${(e as Error).message}`)
        r.fallidas++
      }
    }
  } catch (e) {
    if (e instanceof LeasePerdido) return { ...r, resultado: 'lease_perdido', errores: [...r.errores, e.message] }
    const mensaje = e instanceof Error ? e.message : String(e)
    try { await llamarRpc('vigilancia_fallar', conLease({ p_error: mensaje, p_contadores: r })) } catch { /* el lease ya no es nuestro */ }
    return { ...r, resultado: 'fallida', errores: [...r.errores, mensaje] }
  }
  try {
    await llamarRpc('vigilancia_completar', conLease({ p_marca_agua: null, p_contadores: r }))
  } catch (e) {
    if (e instanceof LeasePerdido) return { ...r, resultado: 'lease_perdido' }
    throw e
  }
  return r
}
