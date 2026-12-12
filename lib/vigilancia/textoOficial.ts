// lib/vigilancia/textoOficial.ts
//
// Texto oficial completo para el análisis (etapa 3A), sin IA:
// 1. extraer: HTML (nota del DOF u otra página oficial) o PDF por página;
// 2. segmentar en unidades con referencia (página, artículo, transitorio);
// 3. seleccionar de forma determinista lo pertinente dentro del presupuesto.
// Nunca se trunca en silencio: la cobertura (qué unidades y páginas entraron
// y cuáles no) se registra con el análisis.

import { decodificarEntidades } from './analizadores'
import { sinAcentos, TEMAS_DIRECTOS, TEMAS_LABORALES } from './prefiltro'

export type PaginaTexto = { num: number | null; texto: string }
// documento: null = documento principal; si no, el adjunto de origen.
// inicio: primera unidad de un documento (siempre se selecciona).
export type Unidad = { id: string; indice: number; pagina: number | null; encabezado: string | null; texto: string; documento?: string | null; inicio?: boolean }
export type Adjunto = { url: string; nombre: string; formato: 'pdf' | 'otro'; omitir?: string }
export type AdjuntoCobertura = { url: string; nombre: string; estado: 'analizado' | 'no_analizado'; motivo?: string; ruta?: string; paginas?: number }
export type Cobertura = {
  completa: boolean
  unidades_totales: number
  unidades_incluidas: number
  paginas_totales: number | null
  paginas_incluidas: number[]
  caracteres_totales: number
  caracteres_incluidos: number
  obligatorias_omitidas: string[]
  criterio: string
  adjuntos?: AdjuntoCobertura[]
  tokens_contados?: number
}

const BLOQUES = /<\/?(p|div|br|tr|li|h[1-6]|table|section|article|blockquote)\b[^>]*>/gi

export function htmlATexto(html: string): string {
  return decodificarEntidades(
    html.replace(/<(script|style|noscript)\b[\s\S]*?<\/\1>/gi, ' ').replace(/<!--[\s\S]*?-->/g, ' ').replace(BLOQUES, '\n').replace(/<[^>]+>/g, ' '),
  ).split('\n').map((l) => l.replace(/[ \t ]+/g, ' ').trim()).filter(Boolean).join('\n')
}

// Cuerpo principal de una página oficial: <main>, si no <article> (sin
// navegación, barras laterales ni formularios; conserva el encabezado del
// propio artículo, que trae su título); si no, el <body> sin además el
// encabezado ni el pie del sitio.
export function cuerpoPrincipal(html: string): string {
  const limpio = html.replace(/<(script|style|noscript|template)\b[\s\S]*?<\/\1>/gi, ' ').replace(/<!--[\s\S]*?-->/g, ' ')
  const contenido = limpio.match(/<main\b[\s\S]*?<\/main>/i)?.[0] ?? limpio.match(/<article\b[\s\S]*?<\/article>/i)?.[0]
  if (contenido) return contenido.replace(/<(nav|aside|form)\b[\s\S]*?<\/\1>/gi, ' ')
  return (limpio.match(/<body\b[\s\S]*<\/body>/i)?.[0] ?? limpio).replace(/<(nav|header|footer|aside|form)\b[\s\S]*?<\/\1>/gi, ' ')
}

// Adjuntos enlazados DESDE el cuerpo principal (no desde menús). Los
// listados nominales (personas, resultados) contienen datos personales y no
// aportan contenido normativo: se registran como no analizados.
const NOMINAL = /(^|[^a-z])(lista|listado|listados|resultados|relacion-de|padron|seleccionad|aceptad|ganador)/i
const NORMATIVO = /(convocatoria|lineamiento|acuerdo|reglamento|decreto|bases|criterios|calendario|reglas|manual|gu[ií]a|circular|oficio)/i
export function adjuntosDelCuerpo(cuerpoHtml: string, urlPagina: string): Adjunto[] {
  const vistos = new Map<string, Adjunto>()
  for (const m of cuerpoHtml.matchAll(/<a\b[^>]*href=["']([^"'#]+)["']/gi)) {
    let u: URL
    try { u = new URL(decodificarEntidades(m[1]), urlPagina) } catch { continue }
    if (!/\.(pdf|docx?|xlsx?|pptx?)$/i.test(u.pathname)) continue
    if (u.protocol === 'http:') u.protocol = 'https:'
    const url = u.toString()
    if (vistos.has(url)) continue
    const nombre = decodeURIComponent(u.pathname.split('/').pop() ?? url)
    const formato = /\.pdf$/i.test(u.pathname) ? 'pdf' : 'otro'
    const omitir = formato === 'otro' ? 'formato no soportado (solo PDF)' : NOMINAL.test(nombre) && !NORMATIVO.test(nombre) ? 'listado nominal con datos personales; no aporta contenido normativo' : undefined
    vistos.set(url, { url, nombre, formato, ...(omitir ? { omitir } : {}) })
  }
  // Primero los de nombre normativo.
  return [...vistos.values()].sort((a, b) => Number(NORMATIVO.test(b.nombre)) - Number(NORMATIVO.test(a.nombre)))
}

// Nota del DOF: el cuerpo va de la marca «DOF: dd/mm/aaaa» al pie de página.
export function extraerNotaDof(html: string): string {
  const inicio = html.search(/>\s*DOF:\s*\d{2}\/\d{2}\/\d{4}/)
  const fin = html.indexOf('id="pie"', Math.max(inicio, 0))
  if (inicio < 0) throw new Error('nota DOF sin marca de inicio')
  return htmlATexto(html.slice(inicio + 1, fin > inicio ? fin : undefined))
}

export async function extraerPaginas(cuerpo: Buffer, tipoContenido: string, url: string): Promise<{ formato: 'html' | 'pdf'; paginas: PaginaTexto[]; adjuntos: Adjunto[] }> {
  if (/pdf/i.test(tipoContenido) || cuerpo.subarray(0, 5).toString('latin1') === '%PDF-') {
    // pdf-parse/worker instala DOMMatrix, ImageData y Path2D (de
    // @napi-rs/canvas), que pdf.js exige en Node sin navegador (Vercel).
    const { CanvasFactory } = await import('pdf-parse/worker')
    const { PDFParse } = await import('pdf-parse')
    const parser = new PDFParse({ data: new Uint8Array(cuerpo), CanvasFactory })
    try {
      const r = await parser.getText()
      return { formato: 'pdf', paginas: r.pages.map((p) => ({ num: p.num, texto: p.text.replace(/-\n(?=\p{Ll})/gu, '').trim() })), adjuntos: [] }
    } finally {
      await parser.destroy()
    }
  }
  const html = cuerpo.toString('utf-8')
  if (/dof\.gob\.mx\/nota_detalle\.php/.test(url)) return { formato: 'html', paginas: [{ num: null, texto: extraerNotaDof(html) }], adjuntos: [] }
  const principal = cuerpoPrincipal(html)
  return { formato: 'html', paginas: [{ num: null, texto: htmlATexto(principal) }], adjuntos: adjuntosDelCuerpo(principal, url) }
}

const ORDINALES = 'PRIMERO|SEGUNDO|TERCERO|CUARTO|QUINTO|SEXTO|S[ÉE]PTIMO|OCTAVO|NOVENO|D[ÉE]CIMO|[ÚU]NICO'
const ENCABEZADO = new RegExp(
  `^(ART[ÍI]CULO\\s+[\\wºo°.]+|Art[íi]culo\\s+\\d+[\\wº°]*|T\\s?R\\s?A\\s?N\\s?S\\s?I\\s?T\\s?O\\s?R\\s?I\\s?O\\s?S?\\b|(${ORDINALES})\\s*\\.?\\s*[-–.]|CONSIDERANDOS?\\b|CAP[ÍI]TULO\\s+[\\wIVXL]+)`,
  'iu',
)
const MAX_UNIDAD = 6000

export function segmentar(paginas: PaginaTexto[]): Unidad[] {
  const unidades: Unidad[] = []
  let transitorios = false
  let actual: { pagina: number | null; encabezado: string | null; lineas: string[] } | null = null
  const cerrar = () => {
    if (!actual) return
    const texto = actual.lineas.join('\n').trim()
    if (texto) {
      for (let i = 0; i < texto.length; i += MAX_UNIDAD) {
        const parte = texto.length > MAX_UNIDAD ? ` (parte ${i / MAX_UNIDAD + 1})` : ''
        unidades.push({ id: `U${unidades.length + 1}`, indice: unidades.length, pagina: actual.pagina, encabezado: actual.encabezado ? actual.encabezado + parte : parte.trim() || null, texto: texto.slice(i, i + MAX_UNIDAD) })
      }
    }
    actual = null
  }
  for (const p of paginas) {
    cerrar()
    for (const linea of p.texto.split('\n')) {
      const m = linea.match(ENCABEZADO)
      if (m) {
        const etiqueta = m[1].replace(/\s+/g, ' ').replace(/[-–.]+$/, '').trim()
        if (/^T ?R ?A ?N ?S/i.test(etiqueta)) transitorios = true
        else if (/^ART/i.test(etiqueta)) transitorios = false
        cerrar()
        actual = { pagina: p.num, encabezado: transitorios && new RegExp(`^(${ORDINALES})`, 'i').test(etiqueta) ? `Transitorio ${etiqueta}` : etiqueta, lineas: [] }
      }
      if (!actual) actual = { pagina: p.num, encabezado: null, lineas: [] }
      actual.lineas.push(linea)
    }
  }
  cerrar()
  return unidades
}

const VIGENCIA = /vigor|vigencia|surtir[áa] efectos|transitori|derog|abrog|sin efectos|publ[íi]quese/i
// Contenido jurídicamente operativo: requisitos, obligaciones, plazos, fechas.
const OPERATIVO = /requisit|deber[áa]n?\b|obligaci|plazo|a m[áa]s tardar|d[íi]as (h[áa]biles|naturales)|fecha l[íi]mite|\d{1,2}(°|º)? de (enero|febrero|marzo|abril|mayo|junio|julio|agosto|septiembre|octubre|noviembre|diciembre)/i

export function seleccionar(unidades: Unidad[], maxCaracteres: number, titulo: string, totalPaginas: number | null): { incluidas: Unidad[]; cobertura: Cobertura } {
  const terminos = [...TEMAS_DIRECTOS, ...TEMAS_LABORALES, ...sinAcentos(titulo).split(/\W+/).filter((w) => w.length > 5)]
  const obligatoria = (u: Unidad) => u.indice === 0 || !!u.inicio || /^Transitorio/i.test(u.encabezado ?? '') || VIGENCIA.test(u.texto)
  const puntaje = (u: Unidad) => { const t = sinAcentos(u.texto); return (OPERATIVO.test(u.texto) ? 5 : 0) + (/^Art[íi]culo/i.test(u.encabezado ?? '') ? 2 : 0) + terminos.reduce((n, x) => n + (t.includes(x) ? 1 : 0), 0) }
  const orden = [
    ...unidades.filter(obligatoria),
    ...unidades.filter((u) => !obligatoria(u)).map((u) => ({ u, p: puntaje(u) })).sort((a, b) => b.p - a.p || a.u.indice - b.u.indice).map((x) => x.u),
  ]
  const elegidas = new Set<Unidad>()
  const omitidas: string[] = []
  let usados = 0
  for (const u of orden) {
    if (usados + u.texto.length <= maxCaracteres) { elegidas.add(u); usados += u.texto.length }
    else if (obligatoria(u)) omitidas.push(u.id)
  }
  const incluidas = unidades.filter((u) => elegidas.has(u))
  const total = unidades.reduce((n, u) => n + u.texto.length, 0)
  return {
    incluidas,
    cobertura: {
      completa: incluidas.length === unidades.length,
      unidades_totales: unidades.length,
      unidades_incluidas: incluidas.length,
      paginas_totales: totalPaginas,
      paginas_incluidas: [...new Set(incluidas.map((u) => u.pagina).filter((p): p is number => p !== null))].sort((a, b) => a - b),
      caracteres_totales: total,
      caracteres_incluidos: usados,
      obligatorias_omitidas: omitidas,
      criterio: 'inicio de cada documento, vigencia y transitorios; después requisitos, obligaciones, plazos y fechas, artículos y términos educativos o laborales; unidades completas',
    },
  }
}

export const referenciaUnidad = (u: Unidad) => [u.documento ? `adjunto ${u.documento}` : null, u.pagina !== null ? `pág. ${u.pagina}` : null, u.encabezado].filter(Boolean).join(' · ') || 'texto'

// Une las unidades del documento principal y de sus adjuntos con
// identificadores únicos (U1…Un) y la referencia a su documento de origen.
export function unirDocumentos(documentos: { documento: string | null; unidades: Unidad[] }[]): Unidad[] {
  const r: Unidad[] = []
  for (const d of documentos) d.unidades.forEach((u, i) => r.push({ ...u, id: `U${r.length + 1}`, indice: r.length, documento: d.documento, inicio: i === 0 }))
  return r
}

// Comparación de citas tolerante a la presentación (espacios, comillas,
// guiones, cortes de línea), no al contenido.
export const normalizarCita = (s: string) =>
  s.normalize('NFC').replace(/[“”«»„]/g, '"').replace(/[‘’]/g, "'").replace(/[–—]/g, '-').replace(/­/g, '').replace(/\s+/g, ' ').trim().toLowerCase()
