// lib/asistente/telemetriaAcustica.ts
//
// Telemetría acústica de los segmentos de voz (fase 1: SOLO medir). Lee
// las estadísticas que WebRTC ya calcula para el micrófono local
// (RTCAudioSourceStats, type 'media-source') y describe cada segmento:
// duración, energía, nivel y ruido de fondo. Nada de aquí decide si un
// turno se acepta o se descarta; solo produce texto para ?voiceDebug=1.
// Si el navegador no entrega un campo, se dice «no_disponible» — nunca
// se inventa ni se estima con otra cosa.
//
// Definiciones (W3C webrtc-stats, RTCAudioSourceStats):
//   audioLevel            nivel actual, 0..1 (lineal)
//   totalAudioEnergy      Σ (audioLevel² × duración de cada muestra)
//   totalSamplesDuration  segundos de audio acumulados
// Por eso, entre dos lecturas: √(ΔtotalAudioEnergy / ΔtotalSamplesDuration)
// es el nivel RMS medio (misma escala 0..1 que audioLevel) del intervalo.

export type MuestraMicrofono = {
  ms: number
  // false: no hubo media-source de audio (o no hubo conexión / getStats falló).
  disponible: boolean
  audioLevel: number | null
  totalAudioEnergy: number | null
  totalSamplesDuration: number | null
  // Diagnóstico de qué entregó el navegador cuando falta algo.
  tiposStats?: string[]
  error?: string
}

type StatsIterable = { forEach: (cb: (s: Record<string, unknown>) => void) => void }

const num = (v: unknown): number | null => (typeof v === 'number' && Number.isFinite(v) ? v : null)

export function muestraNoDisponible(ms: number, error?: string): MuestraMicrofono {
  return { ms, disponible: false, audioLevel: null, totalAudioEnergy: null, totalSamplesDuration: null, ...(error ? { error } : {}) }
}

// Primera media-source de audio del reporte (la pista del micrófono).
export function leerMuestraMicrofono(stats: StatsIterable, ms: number): MuestraMicrofono {
  let fuente: Record<string, unknown> | null = null
  const tipos = new Set<string>()
  stats.forEach((s) => {
    if (typeof s.type === 'string') tipos.add(s.type)
    if (!fuente && s.type === 'media-source' && s.kind === 'audio') fuente = s
  })
  if (!fuente) return { ...muestraNoDisponible(ms), tiposStats: [...tipos].sort() }
  const f = fuente as Record<string, unknown>
  return {
    ms,
    disponible: true,
    audioLevel: num(f.audioLevel),
    totalAudioEnergy: num(f.totalAudioEnergy),
    totalSamplesDuration: num(f.totalSamplesDuration),
  }
}

// --- Ruido de fondo ---------------------------------------------------
// Solo con intervalos de silencio («Te escucho» sin voz del docente)
// entre dos lecturas CONSECUTIVAS. Sumas con olvido exponencial
// (τ = FONDO_TAU_S): pesa más lo reciente sin guardar historial.
export const FONDO_TAU_S = 5

export type FondoRuido = {
  energia: number      // Σ ΔtotalAudioEnergy (con olvido)
  duracion: number     // Σ ΔtotalSamplesDuration (con olvido)
  nivelSuma: number    // Σ audioLevel (con olvido), para el promedio simple
  nivelCuenta: number
}

export const fondoVacio = (): FondoRuido => ({ energia: 0, duracion: 0, nivelSuma: 0, nivelCuenta: 0 })

export function acumularFondo(fondo: FondoRuido, previa: MuestraMicrofono | null, actual: MuestraMicrofono): FondoRuido {
  const r = { ...fondo }
  if (previa && previa.totalAudioEnergy !== null && previa.totalSamplesDuration !== null &&
      actual.totalAudioEnergy !== null && actual.totalSamplesDuration !== null) {
    const dE = actual.totalAudioEnergy - previa.totalAudioEnergy
    const dT = actual.totalSamplesDuration - previa.totalSamplesDuration
    // Contador reiniciado o sin avance: el intervalo no cuenta.
    if (dT > 0 && dE >= 0) {
      const olvido = Math.exp(-dT / FONDO_TAU_S)
      r.energia = r.energia * olvido + dE
      r.duracion = r.duracion * olvido + dT
    }
  }
  if (actual.audioLevel !== null) {
    const olvido = Math.exp(-((actual.ms - (previa?.ms ?? actual.ms)) / 1000) / FONDO_TAU_S)
    r.nivelSuma = r.nivelSuma * olvido + actual.audioLevel
    r.nivelCuenta = r.nivelCuenta * olvido + 1
  }
  return r
}

export type ResumenFondo = { rms: number | null; nivel: number | null; segundos: number }

export function resumirFondo(f: FondoRuido): ResumenFondo {
  return {
    rms: f.duracion > 0 ? Math.sqrt(f.energia / f.duracion) : null,
    nivel: f.nivelCuenta > 0 ? f.nivelSuma / f.nivelCuenta : null,
    segundos: f.duracion,
  }
}

// --- Métricas del segmento --------------------------------------------
export type MetricasSegmento = {
  duracionVadMs: number | null       // audio_end_ms − audio_start_ms
  duracionMuestrasS: number | null   // ΔtotalSamplesDuration
  energia: number | null             // ΔtotalAudioEnergy
  rms: number | null                 // √(energia / duracionMuestrasS)
  nivelInicio: number | null
  nivelFin: number | null
  senalFondo: number | null          // rms / fondo.rms (razón de amplitudes)
  senalFondoDb: number | null        // 20·log10(senalFondo)
  notas: string[]
}

export function calcularMetricasSegmento(
  inicio: MuestraMicrofono | null,
  fin: MuestraMicrofono | null,
  audioStartMs: number | null,
  audioEndMs: number | null,
  fondo: ResumenFondo,
): MetricasSegmento {
  const notas: string[] = []
  const duracionVadMs = audioStartMs !== null && audioEndMs !== null && audioEndMs >= audioStartMs ? audioEndMs - audioStartMs : null
  let duracionMuestrasS: number | null = null
  let energia: number | null = null
  if (inicio?.totalSamplesDuration != null && fin?.totalSamplesDuration != null) {
    const d = fin.totalSamplesDuration - inicio.totalSamplesDuration
    if (d >= 0) duracionMuestrasS = d
    else notas.push('totalSamplesDuration reiniciado')
  }
  if (inicio?.totalAudioEnergy != null && fin?.totalAudioEnergy != null) {
    const d = fin.totalAudioEnergy - inicio.totalAudioEnergy
    if (d >= 0) energia = d
    else notas.push('totalAudioEnergy reiniciado')
  }
  const rms = energia !== null && duracionMuestrasS !== null && duracionMuestrasS > 0 ? Math.sqrt(energia / duracionMuestrasS) : null
  const senalFondo = rms !== null && fondo.rms !== null && fondo.rms > 0 ? rms / fondo.rms : null
  const senalFondoDb = senalFondo !== null && senalFondo > 0 ? 20 * Math.log10(senalFondo) : null
  return {
    duracionVadMs,
    duracionMuestrasS,
    energia,
    rms,
    nivelInicio: inicio?.audioLevel ?? null,
    nivelFin: fin?.audioLevel ?? null,
    senalFondo,
    senalFondoDb,
    notas,
  }
}

export type EstadoSegmento = 'escuchando' | 'pensando' | 'hablando' | 'hablando-lectura'
export type ContextoSegmento = {
  estado: EstadoSegmento
  msDesdeFinLectura: number | null
  msDesdeAlto: number | null
}

const ND = 'no_disponible'
const fx = (v: number | null, d = 4) => (v === null ? ND : v.toFixed(d))
const ESTADOS: Record<EstadoSegmento, string> = {
  escuchando: 'Te escucho',
  pensando: 'Pensando',
  hablando: 'Hablando',
  'hablando-lectura': 'Hablando (Léemelo)',
}

function camposDisponibles(m: MuestraMicrofono | null): string {
  if (!m) return ND
  if (!m.disponible) {
    if (m.error) return `${ND} (${m.error})`
    return `media-source ${ND}${m.tiposStats ? ` (tipos: ${m.tiposStats.join(',') || 'ninguno'})` : ''}`
  }
  const c = (v: number | null, n: string) => `${n}=${v === null ? 'no' : 'sí'}`
  return [c(m.audioLevel, 'audioLevel'), c(m.totalAudioEnergy, 'totalAudioEnergy'), c(m.totalSamplesDuration, 'totalSamplesDuration')].join(' ')
}

export function formatearEvidenciaAcustica(d: {
  turnoId: string | null
  itemId: string | null
  texto: string
  contexto: ContextoSegmento
  origenFin: 'speech_stopped' | 'transcripcion'
  inicio: MuestraMicrofono | null
  fin: MuestraMicrofono | null
  metricas: MetricasSegmento
  fondo: ResumenFondo
}): string {
  const m = d.metricas
  const c = d.contexto
  return [
    `turno=${d.turnoId ?? ND} · item=${d.itemId ?? ND}`,
    `texto=${d.texto}`,
    `contexto: ${ESTADOS[c.estado]} · fin de lectura hace ${c.msDesdeFinLectura === null ? ND : `${c.msDesdeFinLectura}ms`} · Alto hace ${c.msDesdeAlto === null ? ND : `${c.msDesdeAlto}ms`}`,
    `duración VAD=${m.duracionVadMs === null ? ND : `${m.duracionVadMs}ms`} · duración muestras=${m.duracionMuestrasS === null ? ND : `${m.duracionMuestrasS.toFixed(3)}s`} (speech_started→${d.origenFin})`,
    `energía=${fx(m.energia, 6)} · rms=${fx(m.rms)} · audioLevel inicio=${fx(m.nivelInicio)} fin=${fx(m.nivelFin)}`,
    `fondo rms=${fx(d.fondo.rms)} (${d.fondo.segundos.toFixed(1)}s) · fondo audioLevel=${fx(d.fondo.nivel)} · señal/fondo=${m.senalFondo === null ? ND : `${m.senalFondo.toFixed(2)}× (${m.senalFondoDb === null ? `-∞` : m.senalFondoDb.toFixed(1)} dB)`}`,
    `campos inicio: ${camposDisponibles(d.inicio)} · fin: ${camposDisponibles(d.fin)}${m.notas.length ? ` · ${m.notas.join(', ')}` : ''}`,
  ].join('\n')
}
