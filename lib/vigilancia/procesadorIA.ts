// lib/vigilancia/procesadorIA.ts
//
// Proceso central de inteligencia (etapa 3A), una vez por publicación y
// versión para todos los docentes:
//   triaje agrupado (Haiku) → texto oficial (descarga segura, extracción y
//   selección determinista) → análisis (Sonnet) → citas literales →
//   verificación semántica (Haiku) → validación → guardado.
// Lease propio («ia-central»): un solo proceso a la vez; cada escritura lo
// exige. Presupuesto diario de análisis reservado en la base antes de cada
// llamada; lo que no cabe queda pendiente con su prioridad. Cada llamada
// registra su costo real (entrada, salida, caché).

import { createHash, randomUUID } from 'node:crypto'
import type { ResultadoDescarga } from './descargaSegura'
import { FUENTES_OFICIALES, type FuenteOficial, type TipoFuente } from './fuentes'
import { ErrorClaude, type LlamadaClaude } from './claude'
import { costoUsd, MODELOS_VIGILANCIA, type ModeloVigilancia, type UsoTokens } from './modelos'
import {
  citasValidas, ESQUEMA_ANALISIS, ESQUEMA_TRIAJE, ESQUEMA_VERIFICACION, interpretarTriaje, SISTEMA_ANALISIS, SISTEMA_TRIAJE, SISTEMA_VERIFICACION,
  solicitudAnalisis, solicitudTriaje, solicitudVerificacion, validarAnalisis, type ItemTriaje, type SalidaAnalisis, type Veredicto,
} from './inteligencia'
import { extraerPaginas, segmentar, seleccionar } from './textoOficial'

export const PROCESO_IA = 'ia-central'

export const CONFIG_IA = {
  analisisDiarios: 15,
  // Límite por ejecución (pruebas controladas); el diario lo aplica la base.
  maxAnalisisPorEjecucion: Number.POSITIVE_INFINITY,
  // Solo analizar novedades de estas fuentes (vacío = todas).
  fuentesAnalisis: [] as string[],
  tokensEntradaAnalisis: 30_000,
  // Reserva para instrucciones, metadatos y marcas de unidad dentro del
  // presupuesto de entrada; el resto es texto oficial.
  tokensReservaPrompt: 3_000,
  // Estimación conservadora para español (≈3 caracteres por token).
  caracteresPorToken: 3,
  loteTriaje: 50,
  maxLotesTriaje: 20,
  maxTokensTriaje: 16_000,
  maxTokensAnalisis: 16_000,
  maxTokensVerificacion: 8_000,
  // No se empieza un análisis nuevo pasado este tiempo (la función tiene un
  // límite de duración); lo pendiente sigue en la cola.
  tiempoMaxMs: 240_000,
  leaseSegundos: 300,
  // Identificador de la corrida (pruebas controladas): queda en los
  // contadores del proceso para rechazar una petición repetida.
  corrida: '',
}
export type ConfigIA = typeof CONFIG_IA

type Rpc = (nombre: string, args: Record<string, unknown>) => Promise<{ data: unknown; error: { message: string } | null }>
export type DependenciasIA = {
  rpc: Rpc
  llamar: LlamadaClaude
  descargar: (url: string, f: FuenteOficial) => Promise<ResultadoDescarga>
  subirEvidencia: (ruta: string, contenido: Buffer, tipo: string) => Promise<void>
  hoy: () => string
  ahora?: () => number
  propietario?: string
  config?: Partial<ConfigIA>
}

export type ResultadoIA = {
  resultado: 'completada' | 'ocupada' | 'ya_ejecutada' | 'lease_perdido' | 'fallida'
  triadas: number; a_analisis: number; descartadas: number
  analizadas: number; publicables: number; en_revision: number; fallidas: number
  presupuesto_agotado: boolean; tiempo_agotado: boolean
  costo_usd: number
  errores: string[]
  corrida?: string
}

type Pendiente = {
  novedad_id: string; documento_id: string; identidad: string; fuente: string; url: string; titulo: string; dependencia: string | null
  entidad_fuente: string | null; fecha_publicacion: string | null; prefiltro: string; intentos_proceso: number; triaje: unknown
}

class LeasePerdido extends Error {}

const tipoDeFuente = (clave: string): TipoFuente => FUENTES_OFICIALES.find((f) => f.clave === clave)?.tipo ?? 'portal'
// Descarga del texto oficial: mismos límites y lista blanca que la vigilancia.
const FUENTE_TEXTO = { tiposPermitidos: /^(text\/html|application\/(pdf|xhtml\+xml))/i } as FuenteOficial

export async function procesarInteligencia(deps: DependenciasIA): Promise<ResultadoIA> {
  const cfg = { ...CONFIG_IA, ...deps.config }
  const ahora = deps.ahora ?? Date.now
  const inicio = ahora()
  const r: ResultadoIA = { ...(cfg.corrida ? { corrida: cfg.corrida } : {}), resultado: 'completada', triadas: 0, a_analisis: 0, descartadas: 0, analizadas: 0, publicables: 0, en_revision: 0, fallidas: 0, presupuesto_agotado: false, tiempo_agotado: false, costo_usd: 0, errores: [] }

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
  // Consumo real de cada llamada (también en error, si hubo uso).
  const consumo = async (proceso: 'triaje' | 'analisis' | 'verificacion', modelo: ModeloVigilancia, novedades: string[], uso: UsoTokens | null, solicitudId: string | null, error: string | null, id?: number) => {
    const costo = uso ? costoUsd(modelo, uso) : 0
    r.costo_usd = Math.round((r.costo_usd + costo) * 1e6) / 1e6
    await llamarRpc('vigilancia_ia_registrar_consumo', conLease({
      p_consumo: {
        id: id ?? null, proceso, estado: error ? 'error' : 'ok', modelo, novedades, solicitud_id: solicitudId,
        tokens_entrada: uso?.input_tokens ?? 0, tokens_salida: uso?.output_tokens ?? 0,
        tokens_cache_escritura: uso?.cache_creation_input_tokens ?? 0, tokens_cache_lectura: uso?.cache_read_input_tokens ?? 0,
        costo_usd: costo, detalle: error,
      },
    }))
  }
  const fallar = async (novedad: string, error: string) => {
    r.errores.push(error.slice(0, 200))
    await llamarRpc('vigilancia_ia_fallar_novedad', conLease({ p_novedad: novedad, p_error: error }))
  }

  try {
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
        const resp = await deps.llamar({ modelo: MODELOS_VIGILANCIA.triaje, sistema: SISTEMA_TRIAJE, contenido: solicitudTriaje(items), esquema: ESQUEMA_TRIAJE, maxTokens: cfg.maxTokensTriaje, effort: 'low' })
        await consumo('triaje', MODELOS_VIGILANCIA.triaje, ids, resp.uso, resp.solicitudId, null)
        triajes = interpretarTriaje(items, resp.datos)
      } catch (e) {
        if (e instanceof LeasePerdido) throw e
        const ec = e instanceof ErrorClaude ? e : null
        await consumo('triaje', MODELOS_VIGILANCIA.triaje, ids, ec?.uso ?? null, ec?.solicitudId ?? null, (e as Error).message)
        for (const id of ids) await fallar(id, `triaje: ${(e as Error).message}`)
        break
      }
      for (const item of items) {
        const t = triajes.get(item.novedad_id)
        if (!t) { await fallar(item.novedad_id, 'triaje: sin resultado para la publicación'); continue }
        const estado = (await llamarRpc('vigilancia_ia_guardar_triaje', conLease({ p_novedad: item.novedad_id, p_triaje: { ...t, modelo: MODELOS_VIGILANCIA.triaje } }))) as string
        if (estado === 'sin_cambios') continue
        r.triadas++
        if (estado === 'pendiente_analisis') r.a_analisis++
        else r.descartadas++
      }
    }

    // ============================ 2. Análisis ============================
    await renovar()
    const cola = ((await llamarRpc('vigilancia_ia_pendientes', conLease({ p_etapa: 'analisis', p_limite: 200 }))) as Pendiente[])
      .filter((p) => !cfg.fuentesAnalisis.length || cfg.fuentesAnalisis.includes(p.fuente))
    let reservadas = 0
    for (const p of cola) {
      if (ahora() - inicio > cfg.tiempoMaxMs) { r.tiempo_agotado = true; break }
      if (reservadas >= cfg.maxAnalisisPorEjecucion) break
      await renovar()
      const tipoFuente = tipoDeFuente(p.fuente)
      // a) Texto oficial completo (sin IA, antes de reservar presupuesto).
      let original: ResultadoDescarga
      let unidades: ReturnType<typeof segmentar>
      let totalPaginas: number | null
      try {
        original = await deps.descargar(p.url, FUENTE_TEXTO)
        const { formato, paginas } = await extraerPaginas(original.cuerpo, original.tipoContenido, p.url)
        unidades = segmentar(paginas)
        totalPaginas = formato === 'pdf' ? paginas.length : null
      } catch (e) {
        await fallar(p.novedad_id, `texto oficial: ${(e as Error).message}`); r.fallidas++; continue
      }
      const caracteres = unidades.reduce((n, u) => n + u.texto.length, 0)
      const huella = createHash('sha256').update(original.cuerpo).digest('hex')
      const ruta = `sha256/${huella.slice(0, 2)}/${huella}`
      if (caracteres < 200) {
        // Sin texto extraíble (p. ej. PDF escaneado): no se gasta en IA; se
        // guarda la evidencia y queda para revisión.
        await deps.subirEvidencia(ruta, original.cuerpo, original.tipoContenido)
        await llamarRpc('vigilancia_ia_guardar_analisis', conLease({ p_novedad: p.novedad_id, p_estado: 'pendiente_revision', p_texto_ruta: ruta, p_documento: {}, p_analisis: { observaciones: ['sin texto extraíble del documento original; requiere revisión'], cobertura: { completa: false, caracteres_totales: caracteres, paginas_totales: totalPaginas } } }))
        r.en_revision++; continue
      }
      const maxCaracteres = (cfg.tokensEntradaAnalisis - cfg.tokensReservaPrompt) * cfg.caracteresPorToken
      const { incluidas, cobertura } = seleccionar(unidades, maxCaracteres, p.titulo, totalPaginas)

      // b) Presupuesto diario (en la base, bajo el lease).
      const reserva = (await llamarRpc('vigilancia_ia_reservar_analisis', conLease({ p_novedad: p.novedad_id, p_limite_diario: cfg.analisisDiarios }))) as { resultado: string; consumo_id?: number }
      if (reserva.resultado === 'presupuesto_agotado') { r.presupuesto_agotado = true; break }
      if (reserva.resultado !== 'reservada') continue
      reservadas++

      try {
        // c) Evidencia del texto analizado antes de cualquier guardado.
        await deps.subirEvidencia(ruta, original.cuerpo, original.tipoContenido)
        const mapa = new Map(incluidas.map((u) => [u.id, u]))
        let salida: SalidaAnalisis
        try {
          const resp = await deps.llamar({ modelo: MODELOS_VIGILANCIA.analisis, sistema: SISTEMA_ANALISIS, contenido: solicitudAnalisis({ titulo: p.titulo, dependencia: p.dependencia, fuente: p.fuente, tipo_fuente: tipoFuente, entidad_fuente: p.entidad_fuente, fecha_publicacion: p.fecha_publicacion, url: p.url }, incluidas, cobertura), esquema: ESQUEMA_ANALISIS, maxTokens: cfg.maxTokensAnalisis, effort: 'medium' })
          await consumo('analisis', MODELOS_VIGILANCIA.analisis, [p.novedad_id], resp.uso, resp.solicitudId, null, reserva.consumo_id)
          salida = resp.datos as SalidaAnalisis
        } catch (e) {
          if (e instanceof LeasePerdido) throw e
          const ec = e instanceof ErrorClaude ? e : null
          await consumo('analisis', MODELOS_VIGILANCIA.analisis, [p.novedad_id], ec?.uso ?? null, ec?.solicitudId ?? null, (e as Error).message, reserva.consumo_id)
          throw e
        }
        // d) Citas literales y verificación semántica de las que pasan.
        const { validas, rechazadas } = citasValidas(salida, mapa)
        let veredictos: Veredicto[] = []
        if (validas.length) {
          try {
            const resp = await deps.llamar({ modelo: MODELOS_VIGILANCIA.verificacion, sistema: SISTEMA_VERIFICACION, contenido: solicitudVerificacion(validas, mapa), esquema: ESQUEMA_VERIFICACION, maxTokens: cfg.maxTokensVerificacion, effort: 'medium' })
            await consumo('verificacion', MODELOS_VIGILANCIA.verificacion, [p.novedad_id], resp.uso, resp.solicitudId, null)
            veredictos = ((resp.datos as { resultados?: Veredicto[] })?.resultados ?? []).filter((v) => validas.some((a) => a.id === v.id))
          } catch (e) {
            if (e instanceof LeasePerdido) throw e
            const ec = e instanceof ErrorClaude ? e : null
            await consumo('verificacion', MODELOS_VIGILANCIA.verificacion, [p.novedad_id], ec?.uso ?? null, ec?.solicitudId ?? null, (e as Error).message)
            // Sin verificación no se publica: se reintenta en otra ejecución.
            throw new Error(`verificación: ${(e as Error).message}`)
          }
        }
        // e) Validación determinista y guardado.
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
