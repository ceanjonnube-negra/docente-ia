// lib/asistente/aceptacionVoz.ts
//
// Aceptación de intervenciones de voz (sin red, sin IA): decide si una
// transcripción BREVE es voz real del docente o una transcripción fantasma
// (ruido, respiración, eco de la propia lectura), con la evidencia acústica
// que ya mide la sesión (lib/asistente/telemetriaAcustica.ts).
//
// Criterios relativos, nunca un volumen absoluto: la energía del segmento se
// compara con el ruido de fondo de ESA sesión y con la voz habitual de ESE
// docente (sus intervenciones aceptadas). Un docente que habla bajo tiene
// una referencia baja y su voz sigue muy por encima de su propio fondo.
// Solo se evalúan intervenciones breves: una frase de tres o más palabras
// siempre se acepta. Sin evidencia suficiente, se acepta (nunca se descarta
// a ciegas).

import type { ContextoSegmento, MetricasSegmento, ResumenFondo } from './telemetriaAcustica'

const normal = (t: string) => t.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/[¿?¡!.,;:«»"()。、！？；：]/g, ' ').replace(/\s+/g, ' ').trim()
export const palabrasDe = (texto: string) => (normal(texto) ? normal(texto).split(' ').length : 0)

// Corrección intencional explícita: siempre puede sustituir lo que está en
// curso, aunque sea corta («No, mejor del grupo»).
const CORRECCION = /^(?:no[, ]+(?:mejor|espera|perdon|era|quise|digo|de|del|la|el|los|las|a|en|para)\b|perdon\b|disculpa\b|me equivoque\b|quise decir\b|mejor\b|en realidad\b|corrijo\b|olvidalo\b|cambia(?:lo)?\b|otra cosa\b)/
export function esCorreccionExplicita(texto: string): boolean {
  return CORRECCION.test(normal(texto))
}

// Breve: una o dos palabras sin corrección explícita («No.», «Sí», «Ajá»).
export function esIntervencionBreve(texto: string): boolean {
  const n = palabrasDe(texto)
  return n > 0 && n <= 2 && !esCorreccionExplicita(texto)
}

// «Contéstame la pregunta» y equivalentes naturales, por estructura (sin IA
// ni lista de frases): la cláusula COMPLETA y corta es un verbo de petición de
// respuesta (contestar, responder, decir, dar, repetir, con sus pronombres
// pegados: contesta, contéstame, contésteme, respóndeme, dímelo, repítelo…)
// seguido SOLO de una referencia a la pregunta o respuesta anterior («la
// pregunta», «lo que te pregunté», «eso», «de antes»), con muletillas y
// cortesía ignoradas; o una queja directa («¿y mi respuesta?», «no me
// contestaste»). Cualquier contenido nuevo («contesta cuántos alumnos
// faltaron», «dime la asistencia») la convierte en una consulta normal.
const MULETILLAS = new Set(['no', 'oye', 'oiga', 'bueno', 'ya', 'pues', 'entonces', 'solo', 'solamente', 'nada', 'mas', 'unicamente', 'por', 'favor', 'porfa', 'porfis', 'ahora', 'y', 'a', 'ver', 'otra', 'vez', 'de', 'nuevo', 'mejor', 'si'])
const REFERENCIA = new Set(['la', 'mi', 'esa', 'tu', 'eso', 'lo', 'que', 'te', 'le', 'de', 'antes', 'anterior', 'ultima', 'pregunta', 'pregunte', 'preguntaba', 'pedi', 'dije', 'respuesta', 'hice', 'hace', 'rato', 'un'])
const ANCLAS = new Set(['pregunta', 'pregunte', 'preguntaba', 'pedi', 'dije', 'respuesta', 'eso', 'antes', 'anterior'])
const RAIZ_VERBO: [RegExp, 'contestar' | 'decir' | 'repetir'][] = [
  [/^(?:contest|respond)[aeió]?(?:me|nos|le)?(?:lo|la)?$/, 'contestar'],
  [/^(?:di|dime|digame|dimelo|dame|deme|damelo)$/, 'decir'],
  [/^(?:repit|repet)[ae]?(?:me|nos)?(?:lo|la)?$/, 'repetir'],
]
const QUEJA = /^(?:y )?(?:mi|la) (?:respuesta|pregunta)(?: anterior| de antes)?$|^(?:oye )?no me (?:contestaste|respondiste|has contestado|has respondido)(?: (?:la|mi) pregunta| lo que te pregunte)?$/
export function esRecuperacionDePregunta(texto: string): boolean {
  const n = normal(texto)
  if (!n || n.split(' ').length > 10) return false
  if (QUEJA.test(n)) return true
  const palabras = n.split(' ')
  let i = 0
  while (i < palabras.length && MULETILLAS.has(palabras[i])) i++
  const verbo = RAIZ_VERBO.find(([re]) => re.test(palabras[i] ?? ''))?.[1]
  if (!verbo) return false
  const resto = palabras.slice(i + 1).filter((p) => !MULETILLAS.has(p))
  if (!resto.every((p) => REFERENCIA.has(p))) return false
  // Sin referencia explícita: el pronombre pegado («dímelo», «repítelo») ya
  // remite a lo anterior; «contesta/respóndeme» sueltos también. «Dime» o
  // «dame» solos son demasiado generales.
  const conPronombre = /(?:lo|la)$/.test(palabras[i]) && palabras[i] !== 'di'
  return resto.some((p) => ANCLAS.has(p)) || (resto.every((p) => p === 'lo' || p === 'la') && (verbo !== 'decir' || conPronombre))
}

export type EvidenciaSegmento = { metricas: MetricasSegmento; contexto: ContextoSegmento; fondo: ResumenFondo }
export type MotivoDescarte = 'eco' | 'energia_baja'
export type DecisionIntervencion =
  | { aceptar: true; motivo: 'frase' | 'sin_evidencia' | 'evidencia_suficiente' }
  | { aceptar: false; motivo: MotivoDescarte }
export type ResumenAcustico = { senalFondoDb: number | null; relativaVoz: number | null; eco: boolean; duracionMs: number | null }

// Margen mínimo de una intervención breve sobre el ruido de fondo, como
// razón de amplitudes (2 ≈ 6 dB: el doble que el fondo). Con una pregunta o
// confirmación pendiente basta 1.4 (≈ 3 dB): un «sí» legítimo pasa con facilidad.
const MARGEN_FONDO = 2
const MARGEN_FONDO_CON_PREGUNTA = 1.4
// Fracción de la voz habitual del docente: por debajo, la intervención es
// mucho más débil que su forma normal de hablar.
const FRACCION_VOZ = 0.5
const FRACCION_VOZ_SOBRE_LECTURA = 0.6
// Tras terminar una lectura, el eco puede persistir unos instantes.
const VENTANA_ECO_MS = 700
// Segundos mínimos de fondo medido para usarlo como referencia.
const FONDO_MINIMO_S = 1

export function resumirEvidencia(segmentos: EvidenciaSegmento[], referenciaVoz: number | null): ResumenAcustico {
  const conRms = segmentos.filter((s) => s.metricas.rms !== null)
  const rms = conRms.length ? Math.max(...conRms.map((s) => s.metricas.rms!)) : null
  const fondo = segmentos.map((s) => s.fondo).find((f) => f.rms !== null && f.segundos >= FONDO_MINIMO_S) ?? null
  const senal = rms !== null && fondo?.rms ? rms / fondo.rms : null
  const eco = segmentos.some((s) => s.contexto.estado === 'hablando' || s.contexto.estado === 'hablando-lectura' || (s.contexto.msDesdeFinLectura !== null && s.contexto.msDesdeFinLectura < VENTANA_ECO_MS))
  const duraciones = segmentos.map((s) => s.metricas.duracionVadMs).filter((d): d is number => d !== null)
  return {
    senalFondoDb: senal !== null && senal > 0 ? Math.round(20 * Math.log10(senal) * 10) / 10 : null,
    relativaVoz: rms !== null && referenciaVoz ? Math.round((rms / referenciaVoz) * 100) / 100 : null,
    eco,
    duracionMs: duraciones.length ? duraciones.reduce((a, b) => a + b, 0) : null,
  }
}

export function decidirAceptacion(d: { texto: string; segmentos: EvidenciaSegmento[]; referenciaVoz: number | null; preguntaPendiente: boolean }): DecisionIntervencion {
  if (!esIntervencionBreve(d.texto)) return { aceptar: true, motivo: 'frase' }
  const r = resumirEvidencia(d.segmentos, d.referenciaVoz)
  const senal = r.senalFondoDb === null ? null : Math.pow(10, r.senalFondoDb / 20)
  if (senal === null && r.relativaVoz === null) return { aceptar: true, motivo: 'sin_evidencia' }
  const debilFrenteASuVoz = (fraccion: number) => r.relativaVoz === null || r.relativaVoz < fraccion
  // Eco: sonaba (o acababa de sonar) la lectura y la intervención es más
  // débil que la voz habitual del docente.
  if (r.eco && debilFrenteASuVoz(FRACCION_VOZ_SOBRE_LECTURA) && (senal === null || senal < MARGEN_FONDO * 2)) return { aceptar: false, motivo: 'eco' }
  // Apenas por encima del fondo y muy por debajo de su voz habitual.
  const margen = d.preguntaPendiente ? MARGEN_FONDO_CON_PREGUNTA : MARGEN_FONDO
  if (senal !== null && senal < margen && debilFrenteASuVoz(FRACCION_VOZ)) return { aceptar: false, motivo: 'energia_baja' }
  return { aceptar: true, motivo: 'evidencia_suficiente' }
}

// Voz habitual del docente en la sesión: mediana de las últimas
// intervenciones aceptadas que son frases (no breves).
export function actualizarReferenciaVoz(historial: number[], rms: number | null, maximo = 5): number[] {
  if (rms === null || !(rms > 0)) return historial
  return [...historial, rms].slice(-maximo)
}
export function referenciaVoz(historial: number[]): number | null {
  if (!historial.length) return null
  const o = [...historial].sort((a, b) => a - b)
  const m = Math.floor(o.length / 2)
  return o.length % 2 ? o[m] : (o[m - 1] + o[m]) / 2
}

// Observación compacta de una intervención (viaja con la solicitud de voz
// siguiente; nunca audio ni texto descartado).
export type ObservacionVoz = {
  breve: boolean
  aceptacion: DecisionIntervencion['motivo']
  sustituye?: boolean
  // Salió de la cola del coordinador (esperó a que terminara la anterior).
  diferida?: boolean
  recuperacion?: 'reenviada'
  descartadas?: { motivo: MotivoDescarte; palabras: number; senalFondoDb: number | null; eco: boolean }[]
}

// Línea de log de una observación recibida por el servidor: solo valores
// conocidos (enums, booleanos y números acotados); cualquier otra cosa se omite.
const MOTIVOS_ACEPTACION = ['frase', 'sin_evidencia', 'evidencia_suficiente'] as const
const MOTIVOS_DESCARTE = ['eco', 'energia_baja'] as const
export function textoObservacionVoz(valor: unknown, turnId: unknown): string {
  const o = (typeof valor === 'object' && valor !== null ? valor : {}) as Record<string, unknown>
  const turno = typeof turnId === 'string' && /^[a-z0-9]{1,24}$/i.test(turnId) ? turnId : 'n/d'
  const enumerado = <T extends string>(v: unknown, opciones: readonly T[]) => (typeof v === 'string' && (opciones as readonly string[]).includes(v) ? v : 'n/d')
  const descartadas = Array.isArray(o.descartadas) ? o.descartadas.slice(0, 5).map((d) => {
    const x = (typeof d === 'object' && d !== null ? d : {}) as Record<string, unknown>
    const db = typeof x.senalFondoDb === 'number' && Number.isFinite(x.senalFondoDb) ? Math.max(-60, Math.min(60, x.senalFondoDb)).toFixed(1) : 'n/d'
    const palabras = Number.isInteger(x.palabras) && (x.palabras as number) >= 0 && (x.palabras as number) <= 9 ? x.palabras : 'n/d'
    return `${enumerado(x.motivo, MOTIVOS_DESCARTE)}:${palabras}p:${db}dB${x.eco === true ? ':eco' : ''}`
  }) : []
  return [
    `turno=${turno}`,
    `breve=${o.breve === true}`,
    `aceptacion=${enumerado(o.aceptacion, MOTIVOS_ACEPTACION)}`,
    `sustituye=${o.sustituye === true}`,
    `diferida=${o.diferida === true}`,
    `recuperacion=${o.recuperacion === 'reenviada' ? 'reenviada' : 'no'}`,
    `descartadas_previas=${descartadas.length ? descartadas.join(',') : '0'}`,
  ].join(' ')
}

// --- Contexto conversacional (puro, sobre los mensajes del Chat) ---
type MensajeMinimo = { rol: string; texto: string; creadoEn: number; errorTecnico?: true; solicitudCancelada?: string; datosPropuestaLista?: { estado?: string } }

// El asistente dejó una pregunta o una confirmación pendiente: un «sí» o un
// «no» breve es entonces una respuesta esperada.
export function hayPreguntaPendiente(mensajes: readonly MensajeMinimo[], generando: boolean): boolean {
  const ultimo = [...mensajes].reverse().find((m) => !m.errorTecnico)
  if (!ultimo || ultimo.rol !== 'asistente' || generando) return false
  return ultimo.datosPropuestaLista?.estado === 'pendiente' || /[?¿]\s*$/.test(ultimo.texto.trim())
}

// Referente inequívoco de «contéstame la pregunta»: la última solicitud del
// docente (sin contar intervenciones breves ni otras recuperaciones), de los
// últimos 10 minutos. Respondida: su respuesta directa. Cancelada o
// sustituida sin respuesta: su texto, para volver a enviarla.
export const VIGENCIA_RECUPERACION_MS = 10 * 60_000
export function solicitudParaRecuperar<M extends MensajeMinimo>(mensajes: readonly M[], ahora: number): { tipo: 'respondida'; respuesta: M } | { tipo: 'sin_respuesta'; texto: string } | null {
  for (let i = mensajes.length - 1; i >= 0; i--) {
    const m = mensajes[i]
    if (m.rol !== 'usuario' || m.errorTecnico) continue
    if (esRecuperacionDePregunta(m.texto) || esIntervencionBreve(m.texto)) continue
    if (ahora - m.creadoEn > VIGENCIA_RECUPERACION_MS) return null
    if (m.solicitudCancelada) return m.texto.trim() ? { tipo: 'sin_respuesta', texto: m.texto } : null
    const siguiente = mensajes.slice(i + 1).find((x) => !x.errorTecnico)
    return siguiente?.rol === 'asistente' && siguiente.texto.trim() ? { tipo: 'respondida', respuesta: siguiente } : null
  }
  return null
}
