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
//     aparece en UNA MISMA ORACIÓN del fragmento que comparte con esa oración
//     al menos dos palabras de contenido (citar un párrafo nunca respalda un
//     dato del párrafo que el fragmento no contiene) (un dato de otro hecho del mismo fragmento no
//     cuenta: «1820» de otra oración no respalda «Plan de Iguala, 1820»); y
//     la oración comparte con el fragmento al menos dos palabras de
//     contenido. Estas comprobaciones son NECESARIAS, no suficientes: la
//     correspondencia de sentido la juzga el modelo al citar; el sistema
//     nunca rotula una afirmación como «comprobada».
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

export function validarCitas(citas: Cita[], piezas: PiezaEvidencia[]): { validas: Map<string, PiezaEvidencia>; descartadas: { clave: string; motivo: string }[] } {
  const porClave = new Map(piezas.map((p) => [p.clave, p]))
  const validas = new Map<string, PiezaEvidencia>()
  const descartadas: { clave: string; motivo: string }[] = []
  const fallidas = new Set<string>()
  for (const c of citas) {
    const pieza = porClave.get(c.clave)
    if (!pieza) { descartadas.push({ clave: c.clave, motivo: 'clave inexistente' }); continue }
    const fuente = normal(`${pieza.fragmento.encabezado} ${pieza.fragmento.texto}`).replace(/\s+/g, ' ')
    const oracionesFuente = fuente.split(/(?<=[.!?;])\s+/).map((o) => ({ texto: o, raices: new Set([...palabras(o)].map(raiz)) }))
    // Cada oración de la unidad con datos: respaldo en una misma oración del fragmento.
    let ausente: string | undefined
    for (const oracion of c.oracion.split(/(?<=[.!?;…])\s+/)) {
      const propias = [...palabras(oracion)].map(raiz)
      ausente = datosVerificables(oracion).filter((d) => !c.datosPropios?.includes(d)).find((d) => !oracionesFuente.some((o) => o.texto.includes(d) && propias.filter((w) => o.raices.has(w)).length >= Math.min(2, propias.length)))
      if (ausente) break
    }
    if (ausente) { fallidas.add(c.clave); descartadas.push({ clave: c.clave, motivo: `dato sin respaldo en una misma oración del fragmento: ${ausente}` }); continue }
    const enFuente = new Set([...palabras(fuente)].map(raiz))
    const comunes = [...palabras(c.oracion)].filter((w) => enFuente.has(raiz(w)))
    if (comunes.length < 2) { fallidas.add(c.clave); descartadas.push({ clave: c.clave, motivo: 'oración sin relación con el fragmento' }); continue }
    validas.set(c.clave, pieza)
  }
  // Una clave con alguna cita fallida no se presenta (no se respalda a medias).
  for (const k of fallidas) validas.delete(k)
  return { validas, descartadas }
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
