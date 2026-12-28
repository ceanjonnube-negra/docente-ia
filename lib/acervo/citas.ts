// lib/acervo/citas.ts
//
// Citas del acervo en la respuesta del modelo (F2), sin IA:
//   - FiltroCitasAcervo retira las claves ([E1], [C2], [E1, E3]) del stream
//     (nunca se ven ni se guardan) y registra cada una con la UNIDAD que
//     respalda: el texto desde el inicio del renglón (párrafo, reactivo) o
//     desde la clave anterior hasta la clave; una clave al inicio de un
//     renglón respalda la unidad anterior. quitarCitasAcervo hace lo mismo con un texto completo
//     (documentos).
//   - validarCitas: una fuente se presenta solo si el modelo la citó Y la cita
//     pasa comprobaciones deterministas: la clave existe en el paquete del
//     turno; cada fecha, año o cifra de CADA oración de la unidad citada
//     aparece en UNA MISMA ORACIÓN del fragmento (o en su antecedente temporal
//     inequívoco: «ese año» con un solo año en la oración anterior) que
//     comparte con esa oración al menos dos palabras de contenido (un dato de
//     otro hecho del mismo fragmento no cuenta: «1820» de otra oración no
//     respalda «Plan de Iguala, 1820»); y cada oración tiene en el fragmento
//     una oración PERTINENTE que comparte al menos dos palabras de contenido y
//     el 30 % de las suyas (nunca palabras dispersas por todo el fragmento).
//     Con los datos respaldados pero sin oración pertinente, la cita vale solo
//     para los datos (alcance «datos»). Cada cita vale por sí misma. Estas
//     comprobaciones son NECESARIAS, no suficientes: la correspondencia de
//     sentido la juzga el modelo al citar; el sistema nunca rotula una
//     afirmación como «comprobada».
//   - fuentesDeCitas: una fuente por documento y página, con enlace directo.

import type { FuenteAcervo } from '@/lib/asistente/fuentesConfirmadas'
import { rotuloEdicion, type PiezaEvidencia } from './evidencia'

// datosPropios: valores del propio ejercicio (los de un problema inventado), que
// ninguna fuente tiene por qué contener: no se exigen en el fragmento.
export type Cita = { clave: string; oracion: string; datosPropios?: readonly string[] }
const MARCA = /\s*\[((?:[EC]\d{1,2})(?:\s*[,;]\s*[EC]\d{1,2})*)\]/g
// Final que podría ser el inicio de una clave (o espacios que la precedan).
const INICIO_POSIBLE = /(?:\s*\[(?:[EC](?:\d{1,2}(?:\s*[,;]\s*(?:[EC]\d{0,2})?)*)?)?|\s+)$/

function clavesDe(grupo: string): string[] { return grupo.split(/\s*[,;]\s*/).filter(Boolean) }

export class FiltroCitasAcervo {
  private pendiente = ''
  private unidad = ''
  private anterior = ''
  readonly citas: Cita[] = []

  private registrar(visible: string) {
    for (const ch of visible) {
      if (ch === '\n') { if (this.unidad.trim()) this.anterior = this.unidad; this.unidad = ''; continue }
      this.unidad += ch
    }
  }
  private citar(claves: string[]) {
    // Unidad en curso (renglón desde la clave anterior); vacía → la anterior.
    const unidad = this.unidad.trim().length > 3 ? this.unidad : this.anterior
    for (const clave of claves) this.citas.push({ clave, oracion: unidad.trim() })
    if (this.unidad.trim().length > 3) { this.anterior = this.unidad; this.unidad = '' }
  }

  agregar(fragmento: string): string {
    const texto = this.pendiente + fragmento
    this.pendiente = ''
    let salida = ''
    let ultimo = 0
    for (const m of texto.matchAll(MARCA)) {
      const previo = texto.slice(ultimo, m.index)
      this.registrar(previo)
      salida += previo
      this.citar(clavesDe(m[1]))
      ultimo = m.index! + m[0].length
    }
    let resto = texto.slice(ultimo)
    // Retiene un posible inicio de clave (o espacio previo) partido entre fragmentos.
    const p = resto.match(INICIO_POSIBLE)
    if (p && p[0].length) { this.pendiente = p[0]; resto = resto.slice(0, resto.length - p[0].length) }
    this.registrar(resto)
    return salida + resto
  }

  cerrar(): string {
    const resto = this.pendiente
    this.pendiente = ''
    this.registrar(resto)
    return resto
  }
}

export function quitarCitasAcervo(texto: string): { texto: string; citas: Cita[] } {
  const f = new FiltroCitasAcervo()
  const limpio = f.agregar(texto) + f.cerrar()
  return { texto: limpio, citas: f.citas }
}

// Marcas de cita web SIMULADAS («[4-6] [5-4]»): referencias numéricas que el
// modelo escribe como texto en lugar de la cita nativa de la búsqueda web. No
// se pueden resolver (los resultados de la búsqueda llegan cifrados): nunca se
// asocian a una fuente, página o pasaje; solo se retiran. Se retira una marca
// únicamente si es inequívoca:
//   - el turno tuvo resultados de búsqueda web (resultados > 0) y el primer
//     número es un índice posible de esos resultados (1..resultados);
//   - forma exacta «[n-m]» (uno o dos dígitos), en un grupo AL FINAL del renglón
//     y justo después de un signo de cierre de oración (. ! ? …, con comilla o
//     paréntesis de cierre opcional); las claves del acervo ([E1], [C2])
//     intercaladas en el grupo se conservan para su propio filtro;
//   - fuera de un bloque de código (``` o ~~~).
// Un intervalo, rango, puntaje o expresión matemática («[3-5]», «x ∈ [1-4]»,
// «Puntaje [1-4]», «[2-3] = −1») no cumple estas condiciones y se conserva.
const MARCA_WEB = /\[(\d{1,2})-(\d{1,2})\]/g
const CLAVE_ACERVO = String.raw`\[[EC]\d{1,2}(?:\s*[,;]\s*[EC]\d{1,2})*\]`
const GRUPO_FINAL = new RegExp(String.raw`([.!?…][»”"')]?)((?:[ \t]*(?:\[\d{1,2}-\d{1,2}\]|${CLAVE_ACERVO}))+)[ \t]*$`)
// Final de un renglón incompleto que podría terminar en un grupo de marcas.
const GRUPO_POSIBLE = /[.!?…][»”"')]?(?:[ \t]*\[(?:\d{0,2}(?:-\d{0,2})?\]?|[EC][\d\s,;EC]*\]?))*[ \t]*$/
const VALLA = /^\s*(?:```|~~~)/

export type MarcasCitaWeb = { detectadas: number; retiradas: number }

// Retira el grupo final de marcas de la parte aún no transmitida del renglón
// (el grupo empieza en el signo de cierre, que siempre queda retenido).
function limpiarFinal(noEmitido: string, resultados: number, c: MarcasCitaWeb): string {
  const m = noEmitido.match(GRUPO_FINAL)
  if (!m || resultados <= 0) return noEmitido
  const marcas = [...m[2].matchAll(MARCA_WEB)]
  if (!marcas.length || marcas.some((x) => Number(x[1]) < 1 || Number(x[1]) > resultados)) return noEmitido
  const claves = m[2].match(new RegExp(CLAVE_ACERVO, 'g')) ?? []
  c.retiradas += marcas.length
  return noEmitido.slice(0, m.index) + m[1] + (claves.length ? ' ' + claves.join(' ') : '')
}

// Filtro de stream: transmite cada renglón en cuanto se puede y retiene solo
// su final cuando podría ser un grupo de marcas (o su inicio, mientras podría
// ser una valla de código), hasta saber cómo termina el renglón.
export class FiltroMarcasCitaWeb {
  private pendiente = ''
  private emitido = ''
  private enCodigo = false
  readonly cuenta: MarcasCitaWeb = { detectadas: 0, retiradas: 0 }
  constructor(private readonly resultados: () => number) {}

  private finalizar(noEmitido: string): string {
    const renglon = this.emitido + noEmitido
    this.emitido = ''
    if (VALLA.test(renglon)) { this.enCodigo = !this.enCodigo; return noEmitido }
    if (this.enCodigo) return noEmitido
    this.cuenta.detectadas += (renglon.match(MARCA_WEB) ?? []).length
    return limpiarFinal(noEmitido, this.resultados(), this.cuenta)
  }

  agregar(fragmento: string): string {
    const partes = (this.pendiente + fragmento).split('\n')
    this.pendiente = ''
    const ultimo = partes.pop()!
    let salida = partes.map((r) => this.finalizar(r) + '\n').join('')
    if (this.enCodigo) { this.emitido += ultimo; return salida + ultimo }
    if (/^\s*[`~]{0,2}$/.test(this.emitido + ultimo)) { this.pendiente = ultimo; return salida }
    const p = ultimo.match(GRUPO_POSIBLE)
    const corte = p ? p.index! : ultimo.length
    this.pendiente = ultimo.slice(corte)
    this.emitido += ultimo.slice(0, corte)
    return salida + ultimo.slice(0, corte)
  }

  cerrar(): string {
    const resto = this.pendiente
    this.pendiente = ''
    if (!resto && !this.emitido) return ''
    return this.finalizar(resto)
  }
}

export function quitarMarcasCitaWeb(texto: string, resultados: number): { texto: string } & MarcasCitaWeb {
  const f = new FiltroMarcasCitaWeb(() => resultados)
  const limpio = f.agregar(texto) + f.cerrar()
  return { texto: limpio, ...f.cuenta }
}

const normal = (t: string) => t.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase()
const MESES = 'enero|febrero|marzo|abril|mayo|junio|julio|agosto|septiembre|setiembre|octubre|noviembre|diciembre'
// Datos verificables de una oración: «24 de febrero», años y cifras.
export function datosVerificables(oracion: string): string[] {
  const n = normal(oracion)
  const fechas = [...n.matchAll(new RegExp(`\\b(\\d{1,2}) de (${MESES})\\b`, 'g'))].map((m) => `${Number(m[1])} de ${m[2]}`)
  const sinFechas = n.replace(new RegExp(`\\b\\d{1,2} de (${MESES})\\b`, 'g'), ' ')
  const cifras = (sinFechas.match(/\b\d+(?:[.,]\d+)?\b/g) ?? []).filter((c) => !/^[0-9]$/.test(c))
  return [...new Set([...fechas, ...cifras])]
}
// Citas textuales de una oración: lo que va entre comillas («…», "…", “…”)
// con seis palabras o más (una cita oficial: un PDA, un artículo…).
export function citasTextuales(oracion: string): string[] {
  return [...oracion.matchAll(/[«"“]([^«»"“”]{12,}?)[»"”]/g)].map((m) => m[1].trim()).filter((c) => (c.match(/\p{L}+/gu) ?? []).length >= 6)
}
// ¿La cita aparece literalmente en el texto de la fuente? (misma
// normalización: sin acentos, mayúsculas ni puntuación).
const literal = (t: string) => normal(t).replace(/[^a-z0-9ñ]+/g, ' ').trim()
export const citaEnFuente = (cita: string, fuente: string) => literal(fuente).includes(literal(cita))
const VACIAS = new Set('el la los las un una unos unas de del al y o u e a en con por para que se su sus es son fue fueron como mas pero sin sobre entre este esta estos estas ese esa eso lo le les ya muy tambien cuando donde porque hay ser estar tiene tienen'.split(' '))
// Palabras de contenido y su raíz (5 letras): reutilizadas por el verificador.
export const palabras = (t: string) => new Set(normal(t).match(/[a-zñ]{4,}/g)?.filter((w) => !VACIAS.has(w)) ?? [])
export const raiz = (w: string) => w.slice(0, 5)

export type ResultadoCitas = { fuentes: FuenteAcervo[]; validas: string[]; descartadas: { clave: string; motivo: string }[] }

// Referencia temporal acotada en una oración del fragmento («ese año», «dicho
// año», «ese mismo año», «aquel año»): se resuelve SOLO con el único año de la
// oración inmediatamente anterior del mismo fragmento; sin año o con varios, es
// ambigua y no aporta ningún año.
const REFERENCIA_ANIO = /\b(?:ese|dicho|aquel)(?: mismo)? ano\b/
const anios = (t: string) => [...new Set(t.match(/\b(?:1\d{3}|20\d{2})\b/g) ?? [])]
// Proporción de las palabras de contenido de la oración citada que debe tener
// la oración PERTINENTE del fragmento (al menos dos). Coincidencia léxica:
// necesaria, nunca prueba de sentido.
const PROPORCION_PERTINENTE = 0.3
const umbralPertinente = (n: number) => Math.max(Math.min(2, n), Math.ceil(n * PROPORCION_PERTINENTE))
// alcance: «proposicion» (cada oración tiene en el fragmento su oración
// pertinente), «parcial» (unas oraciones respaldadas como proposición y otras
// solo en sus datos) o «datos» (solo las fechas, años o cifras están
// respaldados; lo demás de esas oraciones no se da por respaldado). Una
// referencia temporal resuelta («ese año») localiza el DATO, nunca eleva la
// pertinencia de la proposición.
export type AlcanceCita = 'proposicion' | 'parcial' | 'datos'
export type ValidezCita = { clave: string; valida: boolean; alcance: AlcanceCita | null; motivo: string | null }
export function validarCitas(citas: Cita[], piezas: PiezaEvidencia[]): { validas: Map<string, PiezaEvidencia>; descartadas: { clave: string; motivo: string }[]; porCita: ValidezCita[] } {
  const porClave = new Map(piezas.map((p) => [p.clave, p]))
  const validas = new Map<string, PiezaEvidencia>()
  const descartadas: { clave: string; motivo: string }[] = []
  const porCita: ValidezCita[] = []
  const rechazar = (c: Cita, motivo: string) => { descartadas.push({ clave: c.clave, motivo }); porCita.push({ clave: c.clave, valida: false, alcance: null, motivo }) }
  for (const c of citas) {
    const pieza = porClave.get(c.clave)
    if (!pieza) { rechazar(c, 'clave inexistente'); continue }
    const fuente = normal(`${pieza.fragmento.encabezado} ${pieza.fragmento.texto}`).replace(/\s+/g, ' ')
    const oraciones = fuente.split(/(?<=[.!?;])\s+/).map((texto) => ({ texto, raices: new Set([...palabras(texto)].map(raiz)) }))
    // Contexto de cada oración del fragmento: ella misma o, si tiene una
    // referencia temporal resuelta, ella con su antecedente (y el año que aporta).
    const contextos = oraciones.map((o, i) => {
      const previa = oraciones[i - 1]
      const resuelto = REFERENCIA_ANIO.test(o.texto) && !anios(o.texto).length && previa && anios(previa.texto).length === 1 ? anios(previa.texto)[0] : null
      return { texto: o.texto, propias: o.raices, raices: resuelto ? new Set([...o.raices, ...previa.raices]) : o.raices, anio: resuelto }
    })
    let motivo: string | null = null
    let alcance: AlcanceCita = 'proposicion'
    const unidad = c.oracion.split(/(?<=[.!?;…])\s+/).map((oracion) => {
      const propias = [...new Set([...palabras(oracion)].map(raiz))]
      const comparte = (r: Set<string>) => propias.filter((w) => r.has(w)).length
      // Pertinencia contra la oración PROPIA del fragmento (sin su antecedente).
      return { propias, comparte, datos: datosVerificables(oracion).filter((d) => !c.datosPropios?.includes(d)), pertinente: !propias.length || contextos.some((x) => comparte(x.propias) >= umbralPertinente(propias.length)) }
    })
    // Primero los datos de TODAS las oraciones: cada dato, en UNA oración del
    // fragmento (o con su antecedente temporal resuelto) que comparte al menos
    // dos palabras de contenido con la oración que lo afirma.
    for (const o of unidad) {
      const ausente = o.datos.find((d) => !contextos.some((x) => (x.texto.includes(d) || x.anio === d) && o.comparte(x.raices) >= Math.min(2, o.propias.length)))
      if (ausente) { motivo = `dato sin respaldo en una misma oración del fragmento: ${ausente}`; break }
    }
    // Después, la oración pertinente: sin datos, es indispensable; con datos
    // respaldados pero sin oración pertinente, la cita vale solo para los datos.
    if (!motivo) {
      const conContenido = unidad.filter((o) => o.propias.length)
      const soloDatos = conContenido.filter((o) => !o.pertinente && o.datos.length)
      if (conContenido.some((o) => !o.pertinente && !o.datos.length)) motivo = 'oración sin relación con el fragmento'
      else if (soloDatos.length) alcance = soloDatos.length === conContenido.length ? 'datos' : 'parcial'
    }
    if (motivo) { rechazar(c, motivo); continue }
    // Cada relación afirmación-evidencia vale por sí misma: una cita fallida de
    // la misma clave no anula esta (y esta no respalda a aquella).
    validas.set(c.clave, pieza)
    porCita.push({ clave: c.clave, valida: true, alcance, motivo: null })
  }
  return { validas, descartadas, porCita }
}

// Datos LOCALIZADOS (lib/acervo/anclas.ts, datosLocalizados): anclas cuyo
// renglón tiene el dato y sus reactivos.
export type DatosLocalizados = { anclas: string[]; reactivos: number[] }
// Campos de respaldo de una fuente a partir de sus datos localizados (vacío: sin respaldo).
export function respaldoDeDatos(d: DatosLocalizados | undefined, anclas: string[]): { respaldo?: 'datos'; anclasConDato?: string[]; datosEn?: number[] } {
  const propias = (d?.anclas ?? []).filter((a) => anclas.includes(a))
  if (!propias.length) return {}
  return { respaldo: 'datos', anclasConDato: propias, ...(d!.reactivos.length ? { datosEn: [...d!.reactivos].sort((a, b) => a - b) } : {}) }
}

// anclasPorClave (lib/acervo/anclas.ts): con él, cada fuente lleva las anclas
// de TODAS sus claves aceptadas (lista vacía si ninguna pudo anclarse).
export function fuentesDeCitas(validas: Map<string, PiezaEvidencia>, cicloVigente: string, consultadoEn: string, anclasPorClave?: Map<string, string[]>, datosPorClave?: ReadonlyMap<string, DatosLocalizados>): FuenteAcervo[] {
  const vistas = new Map<string, FuenteAcervo>()
  for (const { clave, fragmento: f, complementaria } of [...validas.values()].sort((a, b) => a.clave.localeCompare(b.clave))) {
    const k = `${f.identidad}|${f.pagina ?? ''}`
    // Una pieza complementaria (otro grado o fase) es referencia, nunca respaldo
    // específico: se presenta sin anclas (no respalda un renglón ni se hereda).
    const propias = complementaria ? [] : anclasPorClave?.get(clave) ?? []
    const vista = vistas.get(k)
    // Respaldo SOLO de las anclas cuyo renglón tiene el dato (no de toda la fuente).
    const datos = complementaria ? {} : respaldoDeDatos(datosPorClave?.get(clave), propias)
    if (vista) {
      if (vista.anclas) for (const a of propias) if (!vista.anclas.includes(a)) vista.anclas.push(a)
      if (datos.respaldo) { vista.respaldo = 'datos'; vista.anclasConDato = [...new Set([...(vista.anclasConDato ?? []), ...datos.anclasConDato!])]; const rs = [...new Set([...(vista.datosEn ?? []), ...(datos.datosEn ?? [])])].sort((a, b) => a - b); if (rs.length) vista.datosEn = rs }
      continue
    }
    const institucion = f.institucion.replace(/\s*\(.*\)$/, '')
    vistas.set(k, {
      tipo: 'acervo', identidad: f.identidad, autoridad: f.autoridad, titulo: `${f.titulo} — ${institucion}`.slice(0, 400), url: f.url,
      pagina: f.pagina, ciclo: f.ciclo, edicionAnterior: !!f.ciclo && f.ciclo < cicloVigente, nota: [f.pagina ? `p. ${f.pagina}` : '', rotuloEdicion(f.ciclo, cicloVigente), complementaria ? 'referencia complementaria de otro grado (no respalda afirmaciones concretas)' : ''].filter(Boolean).join(' · ') || null,
      consultadoEn,
      ...(anclasPorClave ? { anclas: [...propias] } : {}),
      ...datos,
    })
  }
  return [...vistas.values()].slice(0, 6)
}
