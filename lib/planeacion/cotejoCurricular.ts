// lib/planeacion/cotejoCurricular.ts
//
// Cotejo documental de los contenidos y PDA de una planeación (puro, 0 I/O).
// Distinto de la validación administrativa del catálogo (estado de su versión
// curricular) y de la vigencia normativa del documento: comprueba, elemento por
// elemento, que el TEXTO de cada contenido y PDA ya resuelto por su
// identificador de catálogo aparece íntegro en el texto oficial del programa
// de su nivel y fase, y que cada PDA está en el apartado de SU contenido
// (el título de catálogo inmediato anterior a su aparición es el suyo).
// Nunca por palabras clave: igualdad de la secuencia completa de palabras
// (normalizarParaPasajes: sin acentos, mayúsculas ni puntuación).
// El grado no se deduce del documento (los programas son por fase): lo
// determina el catálogo.
//
// El resultado se presenta en la sección curricular del servidor y, con anclas
// en los renglones de los elementos cotejados, como fuente de referencia
// curricular (contrato FuenteAcervo, autoridad 'curricular'): no depende de que
// el modelo emita una cita y no respalda las demás afirmaciones de la planeación.

import { normalizarParaPasajes } from '../asistente/fuentesExternas'
import { normalizarRenglon, renglonesDe } from '../acervo/anclas'
import type { FuenteAcervo } from '../asistente/fuentesConfirmadas'
import type { CandidatoCurricularPlaneacion } from './resolverCurricularPlaneacion'

// Elemento curricular resuelto por el catálogo: su identificador y su texto
// oficial (el título del contenido, nunca el contextualizado por el docente).
export type ElementoCurricular = { tipo: 'contenido' | 'pda'; id: string; contenidoId: string; texto: string }
// titulo_incompleto: el texto del contenido aparece, pero no como título
// completo del documento (un título del catálogo mal segmentado al cargarlo).
export type EstadoElemento = 'cotejado' | 'no_hallado' | 'en_otro_contenido' | 'titulo_incompleto'
export type ElementoCotejado = ElementoCurricular & { estado: EstadoElemento; pagina: number | null }
export type DocumentoCotejo = { identidad: string; documentoId: string; versionId: string; titulo: string; url: string; huella: string; vigencia: string; vigenciaTexto: string }
export type MotivoCotejoNoDisponible = 'sin_elementos' | 'sin_referencia' | 'documento_inaccesible' | 'texto_insuficiente'
export type CotejoCurricular = {
  // completo: todos; parcial: algunos; sin_coincidencia: documento disponible y
  // ninguno; no_disponible: sin documento o sin texto suficiente.
  estado: 'completo' | 'parcial' | 'sin_coincidencia' | 'no_disponible'
  motivo: MotivoCotejoNoDisponible | null
  documento: DocumentoCotejo | null
  elementos: ElementoCotejado[]
}

// Elementos de los candidatos ya aceptados (con los PDA que se muestran o se
// eligieron). Los contenidos locales del Programa Analítico no tienen texto
// oficial que cotejar.
export function elementosDeCandidatos(candidatos: CandidatoCurricularPlaneacion[]): ElementoCurricular[] {
  return candidatos.flatMap((c) => {
    if (c.decision === 'local' || !c.curriculoContenidoId || !c.tituloContenido) return []
    return [
      { tipo: 'contenido' as const, id: c.curriculoContenidoId, contenidoId: c.curriculoContenidoId, texto: c.tituloContenido },
      ...c.pda.map((p) => ({ tipo: 'pda' as const, id: p.curriculoPdaId, contenidoId: c.curriculoContenidoId!, texto: p.texto })),
    ]
  })
}

// ¿El título aparece en el texto oficial como UNIDAD completa? Alguna aparición
// (con sus mayúsculas) abre una unidad (mayúscula tras un límite) y la cierra
// (punto o nueva unidad); y ninguna lo muestra como parte de un texto mayor:
// continuado en minúscula o con paréntesis, o precedido en la misma línea por
// otra palabra. Así una coincidencia literal no certifica un título truncado.
const escapar = (x: string) => x.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
export function tituloCompletoEnDocumento(crudo: string, titulo: string): boolean {
  const palabras = titulo.normalize('NFC').split(/[^\p{L}\p{N}]+/u).filter(Boolean)
  if (!palabras.length) return false
  const ctx = [...crudo.matchAll(new RegExp(palabras.map(escapar).join('[^\\p{L}\\p{N}]+'), 'gu'))].map((m) => ({ inicio: m[0], antes: crudo.slice(Math.max(0, m.index! - 40), m.index!), despues: crudo.slice(m.index! + m[0].length, m.index! + m[0].length + 40) }))
  const unidad = ctx.some((c) => /^[\p{Lu}\d¿]/u.test(c.inicio) && (/^\s*$/.test(c.antes) || /[.:;!?)»”"]\s*$/.test(c.antes) || /\n\s*$/.test(c.antes)) && /^[.]?\s*($|[\p{Lu}\d•])/u.test(c.despues))
  const parteDeOtro = ctx.some((c) => /^[ \t]*\n?[ \t]*[\p{Ll}(]/u.test(c.despues) || /\p{L}[ \t,]*$/u.test(c.antes))
  return unidad && !parteDeOtro
}

const ocurrencias = (doc: string, s: string) => { const r: number[] = []; if (s.trim()) for (let i = doc.indexOf(s); i >= 0; i = doc.indexOf(s, i + 1)) r.push(i); return r }

// Cotejo contra las páginas del texto oficial. titulosCatalogo: los títulos de
// TODOS los contenidos del catálogo del contexto (delimitan los apartados).
export function cotejarTexto(paginas: { num: number | null; texto: string }[], elementos: ElementoCurricular[], titulosCatalogo: string[]): ElementoCotejado[] {
  let doc = ''
  const inicios: { desde: number; num: number | null }[] = []
  for (const p of paginas) { inicios.push({ desde: doc.length, num: p.num }); doc += normalizarParaPasajes(p.texto) }
  const paginaDe = (i: number) => [...inicios].reverse().find((x) => x.desde <= i)?.num ?? null
  const crudo = paginas.map((p) => p.texto).join('\n').normalize('NFC')
  // Apartados: apariciones de títulos del catálogo; una aparición contenida en
  // la de un título más largo no abre apartado.
  const titulos = [...new Set([...titulosCatalogo, ...elementos.filter((e) => e.tipo === 'contenido').map((e) => e.texto)].map(normalizarParaPasajes))]
  const todas = titulos.flatMap((t) => ocurrencias(doc, t).map((i) => ({ t, i, fin: i + t.length })))
  const apartados = todas.filter((a) => !todas.some((b) => b !== a && b.i <= a.i && b.fin >= a.fin && b.fin - b.i > a.fin - a.i)).sort((a, b) => a.i - b.i)
  const tituloDe = new Map(elementos.filter((e) => e.tipo === 'contenido').map((e) => [e.contenidoId, normalizarParaPasajes(e.texto)]))
  return elementos.map((e) => {
    const k = normalizarParaPasajes(e.texto)
    const enDoc = ocurrencias(doc, k)
    if (!enDoc.length) return { ...e, estado: 'no_hallado' as const, pagina: null }
    if (e.tipo === 'contenido') {
      // La aparición que abre su apartado (tabla), si la hay; si no, la última.
      const propia = apartados.filter((a) => a.t === k).at(-1)
      if (!tituloCompletoEnDocumento(crudo, e.texto)) return { ...e, estado: 'titulo_incompleto' as const, pagina: null }
      return { ...e, estado: 'cotejado' as const, pagina: paginaDe(propia?.i ?? enDoc.at(-1)!) }
    }
    const suyo = tituloDe.get(e.contenidoId)
    // El apartado abierto antes del PDA (los textos normalizados comparten el
    // espacio de unión: se compara el inicio del título).
    const enSuApartado = enDoc.find((i) => apartados.filter((a) => a.i < i).at(-1)?.t === suyo)
    return enSuApartado === undefined ? { ...e, estado: 'en_otro_contenido' as const, pagina: null } : { ...e, estado: 'cotejado' as const, pagina: paginaDe(enSuApartado) }
  })
}

export function resultadoDeCotejo(documento: DocumentoCotejo, elementos: ElementoCotejado[]): CotejoCurricular {
  const n = elementos.filter((e) => e.estado === 'cotejado').length
  const estado = !elementos.length ? 'no_disponible' : n === elementos.length ? 'completo' : n > 0 ? 'parcial' : 'sin_coincidencia'
  return { estado, motivo: elementos.length ? null : 'sin_elementos', documento, elementos }
}
export const cotejoNoDisponible = (motivo: MotivoCotejoNoDisponible, documento: DocumentoCotejo | null = null): CotejoCurricular => ({ estado: 'no_disponible', motivo, documento, elementos: [] })

// ¿El cotejo describe exactamente estos textos? (p. ej. al reconstruir una
// identidad persistida: solo se presenta un cotejo hecho sobre los mismos elementos.)
export function cotejoCorresponde(cotejo: CotejoCurricular | null | undefined, textos: string[]): boolean {
  if (!cotejo || cotejo.estado === 'no_disponible') return false
  const a = [...new Set(cotejo.elementos.map((e) => normalizarParaPasajes(e.texto)))].sort()
  const b = [...new Set(textos.map(normalizarParaPasajes))].sort()
  return a.length === b.length && a.every((x, i) => x === b[i])
}

const paginas = (els: ElementoCotejado[]) => {
  const ps = [...new Set(els.filter((e) => e.estado === 'cotejado' && e.pagina !== null).map((e) => e.pagina!))].sort((a, b) => a - b)
  return ps.length === 0 ? '' : ps.length === 1 ? `, p. ${ps[0]}` : `, pp. ${ps.join(', ')}`
}
const MOTIVO_VISIBLE: Record<MotivoCotejoNoDisponible, string> = {
  sin_elementos: 'no hay contenidos ni PDA del catálogo que cotejar',
  sin_referencia: 'no hay un programa oficial registrado para este nivel y fase',
  documento_inaccesible: 'no fue posible leer el texto oficial del programa',
  texto_insuficiente: 'el texto oficial registrado del programa no es legible o está incompleto',
}

const noCotejados = (els: ElementoCotejado[]) => {
  const grupo = (etiqueta: string, es: ElementoCotejado[]) => (es.length ? [etiqueta, ...es.map((e) => `- ${e.texto}`)] : [])
  return [...grupo('Sin texto idéntico en ese documento:', els.filter((e) => e.estado === 'no_hallado' || e.estado === 'en_otro_contenido')), ...grupo('Título incompleto respecto del documento oficial:', els.filter((e) => e.estado === 'titulo_incompleto'))]
}

// Renglones de la sección curricular (sin líneas vacías: la sección termina en
// la primera). El estado administrativo del catálogo va en «Fuente:».
export function renglonesDeCotejo(c: CotejoCurricular): string[] {
  const d = c.documento
  if (c.estado === 'no_disponible' || !d) return [`Cotejo documental: no disponible — ${MOTIVO_VISIBLE[c.motivo ?? 'documento_inaccesible']}.`]
  const n = c.elementos.filter((e) => e.estado === 'cotejado').length
  const lineas = c.estado === 'completo'
    ? [`Cotejo documental: completo — los ${n} contenidos y PDA tienen texto idéntico en «${d.titulo}»${paginas(c.elementos)}.`]
    : c.estado === 'parcial'
      ? [`Cotejo documental: parcial — ${n} de ${c.elementos.length} contenidos y PDA tienen texto idéntico en «${d.titulo}»${paginas(c.elementos)}.`, ...noCotejados(c.elementos)]
      : [`Cotejo documental: sin coincidencia — ningún contenido o PDA tiene texto idéntico en «${d.titulo}».`]
  return [...lineas, `Vigencia normativa del documento: ${d.vigencia === 'vigente' ? 'vigente' : `no acreditada (${d.vigenciaTexto})`}.`, 'El cotejo comprueba solo el texto de estos contenidos y PDA; no respalda las demás afirmaciones de la planeación.']
}

// Fuente de referencia curricular del cotejo: anclas SOLO en los renglones de
// los elementos cotejados («- texto», únicos en el texto final). Sin anclas, no
// hay fuente que presentar.
const NOTA_MAX = 160
export function fuenteDeCotejo(c: CotejoCurricular, textoFinal: string, consultadoEn: string): FuenteAcervo | null {
  const d = c.documento
  if (!d || (c.estado !== 'completo' && c.estado !== 'parcial')) return null
  const renglones = renglonesDe(textoFinal)
  const anclas = [...new Set(c.elementos.filter((e) => e.estado === 'cotejado').flatMap((e) => {
    const visible = normalizarRenglon(`- ${e.texto}`)
    const iguales = renglones.filter((r) => r.visible === visible)
    return iguales.length === 1 && iguales[0].huella ? [iguales[0].huella] : []
  }))].slice(0, 12)
  if (!anclas.length) return null
  const n = c.elementos.filter((e) => e.estado === 'cotejado').length
  const pagina = Math.min(...c.elementos.filter((e) => e.estado === 'cotejado' && e.pagina !== null).map((e) => e.pagina!))
  const nota = `Cotejo documental ${c.estado}: ${n} de ${c.elementos.length} contenidos y PDA con texto idéntico · vigencia ${d.vigencia === 'vigente' ? 'vigente' : 'no acreditada'}`.slice(0, NOTA_MAX)
  return { tipo: 'acervo', identidad: d.identidad, autoridad: 'curricular', titulo: d.titulo, url: d.url, pagina: Number.isFinite(pagina) ? pagina : null, ciclo: null, edicionAnterior: false, nota, consultadoEn, anclas }
}

// Registro (trazabilidad de la aprobación): qué se cotejó, contra qué versión
// y huella. Es constancia, no prueba: al presentar se vuelve a cotejar.
export function registroDeCotejo(c: CotejoCurricular) {
  return {
    estado: c.estado, motivo: c.motivo,
    documento: c.documento ? { identidad: c.documento.identidad, documentoId: c.documento.documentoId, versionId: c.documento.versionId, url: c.documento.url, huella: c.documento.huella } : null,
    elementos: c.elementos.map((e) => ({ tipo: e.tipo, id: e.id, estado: e.estado, pagina: e.pagina })),
  }
}
