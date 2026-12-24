// lib/acervo/riesgo.ts
//
// Detector determinista de riesgo factual (A3), en MODO OBSERVACIÓN: no
// modifica la respuesta ni llama a ninguna IA. Base reutilizable para una
// futura verificación selectiva; no contiene reglas por materia.
//
//   1. Afirmaciones: oraciones declarativas del texto visible. No cuentan los
//      elementos estructurales (encabezados, numeración sola, puntajes,
//      espacios de respuesta, instrucciones, opciones de un reactivo) ni las
//      preguntas: no son afirmaciones factuales.
//   2. Señales de riesgo (generales): cuantificadores absolutos y
//      generalizaciones («todos», «nunca», «siempre», «solo»…), afirmaciones
//      condicionales («si…, entonces…»), cifras y fechas, detalles técnicos
//      (unidades, porcentajes, fórmulas).
//   3. Respaldo: con cita aceptada, con cita rechazada o sin respaldo. Una
//      cita aceptada NO garantiza la exactitud semántica: el riesgo se cuenta
//      igual, solo se clasifica aparte.
// Solo métricas agregadas (conteos): nunca texto del docente ni de alumnos.

import type { Cita } from './citas'
import { datosVerificables } from './citas'

export type Respaldo = 'cita_aceptada' | 'cita_rechazada' | 'sin_respaldo'
export type SenalRiesgo = 'absoluto' | 'condicional' | 'cifra' | 'tecnico'
export type AfirmacionAnalizada = { oracion: string; respaldo: Respaldo; senales: SenalRiesgo[] }
export type MetricasPrecision = {
  afirmaciones: number
  conRiesgo: number
  senales: Record<SenalRiesgo, number>
  porRespaldo: Record<Respaldo, { afirmaciones: number; conRiesgo: number }>
}

const normal = (t: string) => t.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase()

const ABSOLUTO = /\b(todos?|todas?|ningun[oa]?|nadie|nada|nunca|jamas|siempre|solo|solamente|unicamente|cualquier[a]?|completamente|totalmente|absolutamente|imposible|necesariamente|sin excepcion|en ningun caso|ningun tipo)\b/
const CONDICIONAL = /(^|[\s,;:(])si\s[^,.;:?!]{2,80},|\bsi\s.{2,80}\bentonces\b|\bsiempre que\b|\bcada vez que\b|\bbasta con\b/
const TECNICO = /\d\s?(?:%|°|º|km|m|cm|mm|kg|g|mg|l|ml|s|h|w|kw|v|hz|nm|µm|atm|pa|kpa|j|cal|kcal)\b|\b[A-Z][a-z]?\d+(?:[A-Z][a-z]?\d*)*\b|\b\d+(?:[.,]\d+)?\s?(?:veces|por ciento|grados|millones|mil millones|metros|litros|kilos|kilogramos|gramos|segundos|horas|años luz)\b/

// Renglones estructurales de un material (no son afirmaciones factuales).
export function esEstructural(linea: string): boolean {
  const t = linea.trim()
  if (!t) return true
  const n = normal(t).replace(/[*_#>`|]/g, '').trim()
  if (/_{3,}|\.{4,}|…{2,}/.test(t)) return true // espacios de respuesta
  if (/^[\p{Extended_Pictographic}\p{Emoji_Presentation}]/u.test(t)) return true // encabezados con emoji
  if (/^#{1,6}\s/.test(t) || (/:\s*$/.test(t) && t.length < 80)) return true // títulos y rótulos
  if (/^(?:\(?\d+\s*(?:pts?|puntos?)\)?|puntaje|valor|total|fecha|nombre|grupo|grado|fase|campo formativo|tema|instrucciones?|proposito|respuesta|aciertos?)\b[^.]{0,80}\.?$/.test(n)) return true
  if (/^(?:\d{1,2}|[ivx]{1,4})[.)-]?\s*$/.test(n)) return true // numeración sola
  if (/^[a-e][).]\s/.test(n)) return true // opciones de un reactivo
  if (/^(?:lee|responde|subraya|encierra|relaciona|completa|escribe|marca|une|explica|contesta|observa|anota|dibuja)\b/.test(n)) return true // instrucciones al alumno
  if (t === t.toUpperCase() && /[A-ZÁÉÍÓÚÑ]/.test(t) && t.length < 80) return true // títulos en mayúsculas
  return false
}

// Afirmaciones declarativas del texto visible (sin preguntas ni estructura).
export function afirmacionesDe(texto: string): string[] {
  const salida: string[] = []
  for (const linea of texto.split('\n')) {
    if (esEstructural(linea)) continue
    const limpia = linea.replace(/^\s*(?:[-•*]|\d{1,2}[.)])\s+/, '').replace(/[*_`]/g, '').trim()
    for (const o of limpia.split(/(?<=[.!?…;])\s+/)) {
      const t = o.trim()
      if (t.length < 15 || /[?¿]/.test(t) || esEstructural(t)) continue
      salida.push(t)
    }
  }
  return salida
}

export function senalesDe(oracion: string): SenalRiesgo[] {
  const n = normal(oracion)
  const s: SenalRiesgo[] = []
  if (ABSOLUTO.test(n)) s.push('absoluto')
  if (CONDICIONAL.test(n)) s.push('condicional')
  if (datosVerificables(oracion).length) s.push('cifra')
  if (TECNICO.test(oracion)) s.push('tecnico')
  return s
}

const clave = (t: string) => normal(t).replace(/[^a-z0-9ñ]+/g, ' ').trim()

// Respaldo de cada afirmación según las unidades citadas (aceptadas o no).
export function analizarRiesgo(texto: string, citas: Cita[], aceptadas: ReadonlySet<string>): AfirmacionAnalizada[] {
  const unidades = citas.map((c) => ({ texto: clave(c.oracion), aceptada: aceptadas.has(c.clave) }))
  return afirmacionesDe(texto).map((oracion) => {
    const k = clave(oracion)
    const cubre = unidades.filter((u) => k.length > 10 && (u.texto.includes(k) || k.includes(u.texto) && u.texto.length > 10))
    const respaldo: Respaldo = cubre.some((u) => u.aceptada) ? 'cita_aceptada' : cubre.length ? 'cita_rechazada' : 'sin_respaldo'
    return { oracion, respaldo, senales: senalesDe(oracion) }
  })
}

export function metricasPrecision(analisis: AfirmacionAnalizada[]): MetricasPrecision {
  const base = () => ({ afirmaciones: 0, conRiesgo: 0 })
  const m: MetricasPrecision = { afirmaciones: analisis.length, conRiesgo: 0, senales: { absoluto: 0, condicional: 0, cifra: 0, tecnico: 0 }, porRespaldo: { cita_aceptada: base(), cita_rechazada: base(), sin_respaldo: base() } }
  for (const a of analisis) {
    const r = m.porRespaldo[a.respaldo]
    r.afirmaciones++
    if (a.senales.length) { m.conRiesgo++; r.conRiesgo++ }
    for (const s of a.senales) m.senales[s]++
  }
  return m
}

// Línea compacta de registro (solo conteos).
export function lineaPrecision(m: MetricasPrecision, contexto: { ruta: string; evidencia: number }): string {
  const r = m.porRespaldo
  return `[PRECISION] ruta=${contexto.ruta} evidencia=${contexto.evidencia} afirmaciones=${m.afirmaciones} con_riesgo=${m.conRiesgo} absolutos=${m.senales.absoluto} condicionales=${m.senales.condicional} cifras=${m.senales.cifra} tecnicos=${m.senales.tecnico} cita_aceptada=${r.cita_aceptada.afirmaciones}/${r.cita_aceptada.conRiesgo} cita_rechazada=${r.cita_rechazada.afirmaciones}/${r.cita_rechazada.conRiesgo} sin_respaldo=${r.sin_respaldo.afirmaciones}/${r.sin_respaldo.conRiesgo}`
}

// ---------------------------------------------------------------------
// Señales de REVISIÓN semántica (V4): orientan al verificador hacia
// oraciones con generalizaciones, relaciones causales, condiciones
// necesarias, afirmaciones absolutas, definiciones o equivalencias entre
// términos y comparaciones. Son marcadores del idioma, transversales a
// niveles y asignaturas (ninguna palabra de un tema). NO son errores: la
// mayoría de las oraciones marcadas son correctas.
export type SenalRevision = 'absoluto' | 'causal' | 'condicion_necesaria' | 'equivalencia_o_definicion' | 'generalizacion_de_clase' | 'comparacion'
const PATRONES_REVISION: [SenalRevision, RegExp][] = [
  ['absoluto', /\b(todos?|todas?|ningun[oa]?|nadie|nunca|jamas|siempre|solo|solamente|unicamente|exclusiv\w*|cualquier[a]?|completamente|totalmente|indefinidamente|imposible|necesariamente)\b/],
  ['causal', /\b(porque|debido a|se debe a|por eso|por lo que|por lo tanto|ya que|gracias a|provoca|causa|origina|hace que|lo que (?:le )?(?:da|permite|hace|explica)|esto explica|explica por que)\b/],
  ['condicion_necesaria', /\b(necesita|necesitan|requiere|requieren|es necesario|hace falta|solo si|unicamente si|siempre que|basta con|al aumentar|al disminuir|cuando\b[^.]{0,60}\blo suficiente)\b/],
  ['equivalencia_o_definicion', /\b(tambien (?:se )?(?:conoce|llama|denomina)|conocid[oa]s? (?:tambien )?como|es decir|es lo mismo que|equivale a|sinonimo|se le llama|es el mismo (?:principio|proceso|fenomeno))\b|^(?:el|la|los|las) [^,.]{3,40} (?:es|son) (?:una? |el |la )?[a-z]+cion\b|\b(?:es|son) (?:el|la|los|las|un|una) (?:proceso|fenomeno|cambio|paso|conjunto|tipo|forma|estado|periodo|movimiento|acontecimiento)s?\b[^.]{0,40}\b(?:por el cual|por la cual|en el que|en la que|mediante el cual|provocad[oa]s? por|causad[oa]s? por|producid[oa]s? por|debid[oa]s? a)\b/],
  ['generalizacion_de_clase', /^(?:los|las) \w+(?: \w+)? (?:son|tienen|se \w+|pueden|no tienen|siempre)\b/],
  ['comparacion', /\b(?:mas|menos|mayor|menor) [^.]{0,40}\bque\b|\bel (?:mas|menos)\b|\blos (?:mas|menos)\b/],
]
const normalRevision = (t: string) => t.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase()
export function senalesDeRevision(oracion: string): SenalRevision[] {
  const n = normalRevision(oracion)
  return PATRONES_REVISION.filter(([, r]) => r.test(n)).map(([k]) => k)
}
// Lista breve para el verificador: oraciones marcadas por zona de reactivo
// (bloque + su explicación en la clave), con tope por reactivo y total.
export function senalesParaRevision(zonas: { numero: number; texto: string }[], o: { porReactivo?: number; total?: number } = {}): string {
  const lineas: string[] = []
  for (const z of zonas) {
    const marcadas = afirmacionesDe(z.texto).filter((x) => x.length > 25).map((x) => ({ x, s: senalesDeRevision(x) })).filter((y) => y.s.length).slice(0, o.porReactivo ?? 4)
    for (const y of marcadas) lineas.push(`R${z.numero} [${y.s.join(', ')}] «${y.x.slice(0, 150)}»`)
  }
  return lineas.slice(0, o.total ?? 60).join('\n')
}
