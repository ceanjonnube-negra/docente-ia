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
// ruta: jerarquía documental de la unidad (anexo, título, capítulo,
// sección), p. ej. «Anexo 1» o «Título Segundo · Capítulo I».
export type Unidad = { id: string; indice: number; pagina: number | null; encabezado: string | null; texto: string; documento?: string | null; inicio?: boolean; ruta?: string | null }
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

// Tablas de datos (sin tablas anidadas, con varias filas y columnas): cada
// fila se conserva como una línea «celda | celda», repitiendo en sus filas
// el valor de una celda que abarca varias (rowspan). Las tablas de
// maquetación (una columna o celdas muy largas) quedan como estaban.
const atributoNumerico = (atributos: string, nombre: string) => Math.max(1, Math.min(50, Number(atributos.match(new RegExp(`${nombre}\\s*=\\s*["']?(\\d+)`, 'i'))?.[1] ?? 1)))
const textoDeCelda = (html: string) => html.replace(/<[^>]+>/g, ' ').replace(/[ \t\n\r ]+/g, ' ').trim()
export function tablasATexto(html: string): string {
  return html.replace(/<table\b[^>]*>((?:(?!<table\b)[\s\S])*?)<\/table>/gi, (completa, interior: string) => {
    const filas = [...interior.matchAll(/<tr\b[^>]*>([\s\S]*?)<\/tr>/gi)].map((f) => [...f[1].matchAll(/<t([dh])\b([^>]*)>([\s\S]*?)<\/t[dh]>/gi)].map((c) => ({ texto: textoDeCelda(c[3]), filas: atributoNumerico(c[2], 'rowspan'), columnas: atributoNumerico(c[2], 'colspan') })))
    const celdas = filas.flat()
    const datos = filas.length >= 2 && (filas.some((f) => f.length >= 2) || celdas.some((c) => c.filas > 1)) && celdas.every((c) => c.texto.length <= 1500)
    if (!datos) return completa
    const arrastre = new Map<number, { texto: string; restantes: number }>()
    const lineas: string[] = []
    for (const fila of filas) {
      const salida: string[] = []
      let columna = 0
      let i = 0
      while (i < fila.length || (arrastre.get(columna)?.restantes ?? 0) > 0) {
        const previa = arrastre.get(columna)
        if (previa && previa.restantes > 0) { salida.push(previa.texto); previa.restantes--; columna++; continue }
        const c = fila[i++]
        for (let k = 0; k < c.columnas; k++) {
          if (k === 0) salida.push(c.texto)
          if (c.filas > 1) arrastre.set(columna, { texto: c.texto, restantes: c.filas - 1 })
          columna++
        }
      }
      const linea = salida.filter(Boolean).join(' | ')
      if (linea) lineas.push(`<p>${linea}</p>`)
    }
    return lineas.join('')
  })
}

export function htmlATexto(html: string): string {
  return decodificarEntidades(
    tablasATexto(html).replace(/<(script|style|noscript)\b[\s\S]*?<\/\1>/gi, ' ').replace(/<!--[\s\S]*?-->/g, ' ').replace(BLOQUES, '\n').replace(/<[^>]+>/g, ' '),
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

// Periferia de los portales oficiales que puede quedar dentro del cuerpo
// extraído (avisos del portal, menús, indicadores económicos, encuestas): no
// pertenece al documento y nunca es evidencia. Se corta en la primera línea
// de periferia, solo si antes queda contenido.
const PERIFERIA = [
  /^En el documento que usted est[aá] visualizando puede haber texto/i,
  /^El contenido, forma y alcance de los documentos publicados,? son estricta responsabilidad/i,
  /^Tipo de Cambio y Tasas al\b/i,
  /^CONSULTA POR FECHA$/,
  /^AVISO LEGAL\b/,
  /^(INDICADORES|ENCUESTAS|Enlaces Relevantes|Quejas y Sugerencias)$/,
]
export function recortarPeriferia(texto: string): string {
  const lineas = texto.split('\n')
  const i = lineas.findIndex((l) => PERIFERIA.some((r) => r.test(l.trim())))
  return i > 0 && lineas.slice(0, i).join('\n').trim().length >= 200 ? lineas.slice(0, i).join('\n').trimEnd() : texto
}

// Nota del DOF: el cuerpo va de la marca «DOF: dd/mm/aaaa» al pie de página.
export function extraerNotaDof(html: string): string {
  const inicio = html.search(/>\s*DOF:\s*\d{2}\/\d{2}\/\d{4}/)
  const fin = html.indexOf('id="pie"', Math.max(inicio, 0))
  if (inicio < 0) throw new Error('nota DOF sin marca de inicio')
  return recortarPeriferia(htmlATexto(html.slice(inicio + 1, fin > inicio ? fin : undefined)))
}

// Formato REAL del contenido (no basta el Content-Type declarado): un PDF
// se reconoce por su firma «%PDF-», aunque el servidor lo envíe precedido de
// una cabecera HTML (Periódico Oficial de Nayarit); inicio: dónde empieza.
export type FormatoReal = { formato: 'pdf' | 'html' | 'texto'; inicio: number; coincideConDeclarado: boolean }
export function formatoReal(cuerpo: Buffer, tipoDeclarado: string | null): FormatoReal {
  const cabecera = cuerpo.subarray(0, 16_384).toString('latin1')
  const firma = cabecera.indexOf('%PDF-')
  const declaradoPdf = /pdf/i.test(tipoDeclarado ?? '')
  if (firma >= 0 && (firma === 0 || /^\s*</.test(cabecera))) return { formato: 'pdf', inicio: firma, coincideConDeclarado: declaradoPdf && firma === 0 }
  const html = /^[\s\uFEFF]*</.test(cabecera)
  return { formato: html ? 'html' : 'texto', inicio: 0, coincideConDeclarado: html ? /html/i.test(tipoDeclarado ?? '') : /text\/plain/i.test(tipoDeclarado ?? '') }
}

export async function extraerPaginas(cuerpo: Buffer, tipoContenido: string, url: string): Promise<{ formato: 'html' | 'pdf'; paginas: PaginaTexto[]; adjuntos: Adjunto[] }> {
  const real = formatoReal(cuerpo, tipoContenido)
  if (real.formato === 'pdf') {
    if (real.inicio > 0) cuerpo = cuerpo.subarray(real.inicio)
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
  return { formato: 'html', paginas: [{ num: null, texto: recortarPeriferia(htmlATexto(principal)) }], adjuntos: adjuntosDelCuerpo(principal, url) }
}

const ORDINALES = 'PRIMERO|SEGUNDO|TERCERO|CUARTO|QUINTO|SEXTO|S[ÉE]PTIMO|OCTAVO|NOVENO|D[ÉE]CIMO|[ÚU]NICO'
const ENCABEZADO = new RegExp(
  `^(ART[ÍI]CULO\\s+[\\wºo°.]+|Art[íi]culo\\s+\\d+[\\wº°]*|T\\s?R\\s?A\\s?N\\s?S\\s?I\\s?T\\s?O\\s?R\\s?I\\s?O\\s?S?\\b|(${ORDINALES})\\s*\\.?\\s*[-–.]|CONSIDERANDOS?\\b)`,
  'iu',
)
// Divisiones de la jerarquía documental (anexo, título, capítulo, sección):
// una línea que es SOLO la división (con su número y, si acaso, su nombre en
// mayúsculas o tras un separador). «…conforme al ANEXO 1 del presente…» no
// lo es.
const DIVISION = /^(ANEXO|Anexo|T[ÍI]TULO|CAP[ÍI]TULO|Cap[íi]tulo|SECCI[ÓO]N|Secci[óo]n)(?:\s+(\d+|[IVXLC]+|[A-Z]|[ÚU]NICO|[ÚU]nico|[A-ZÁÉÍÓÚ]+O|[A-ZÁÉÍÓÚ][a-záéíóú]+o))?(?=$|[\s.:–-])(.*)$/u
const TIPO_DIVISION: Record<string, 'Anexo' | 'Título' | 'Capítulo' | 'Sección'> = { anexo: 'Anexo', titulo: 'Título', capitulo: 'Capítulo', seccion: 'Sección' }
function division(linea: string): { tipo: 'Anexo' | 'Título' | 'Capítulo' | 'Sección'; etiqueta: string } | null {
  if (linea.length > 160) return null
  const m = linea.match(DIVISION)
  if (!m) return null
  const tipo = TIPO_DIVISION[m[1].normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase()]
  const resto = m[3].trim()
  const mayusculas = m[1] === m[1].toUpperCase()
  // Sin número solo vale «ANEXO» en mayúsculas; el resto de la línea debe ser
  // un nombre (separador o mayúsculas), nunca prosa.
  if (!m[2] && !(tipo === 'Anexo' && mayusculas)) return null
  if (tipo === 'Título' && !mayusculas) return null
  if (resto && !/^[.:–-]/.test(resto) && resto !== resto.toUpperCase()) return null
  const id = m[2] ? (/^[IVXLC]+$|^\d+$|^[A-Z]$/.test(m[2]) ? m[2] : m[2][0].toUpperCase() + m[2].slice(1).toLowerCase()) : null
  return { tipo, etiqueta: id ? `${tipo} ${id}` : tipo }
}
// Cierre del documento (fórmula de firma): no pertenece al anexo, capítulo
// ni transitorio anterior.
const CIERRE = /^(A\s?t\s?e\s?n\s?t\s?a\s?m\s?e\s?n\s?t\s?e\b|Dado en (?:la|el) )/i
const MAX_UNIDAD = 6000

export function segmentar(paginas: PaginaTexto[]): Unidad[] {
  const unidades: Unidad[] = []
  let transitorios = false
  // Jerarquía vigente: un anexo reinicia todo; un título reinicia capítulo y
  // sección; un capítulo, la sección; los transitorios salen de la jerarquía.
  const nivel: { anexo: string | null; titulo: string | null; capitulo: string | null; seccion: string | null } = { anexo: null, titulo: null, capitulo: null, seccion: null }
  const ruta = () => [nivel.anexo, nivel.titulo, nivel.capitulo, nivel.seccion].filter(Boolean).join(' · ') || null
  let actual: { pagina: number | null; encabezado: string | null; ruta: string | null; lineas: string[] } | null = null
  const cerrar = () => {
    if (!actual) return
    const texto = actual.lineas.join('\n').trim()
    if (texto) {
      for (let i = 0; i < texto.length; i += MAX_UNIDAD) {
        const parte = texto.length > MAX_UNIDAD ? ` (parte ${i / MAX_UNIDAD + 1})` : ''
        unidades.push({ id: `U${unidades.length + 1}`, indice: unidades.length, pagina: actual.pagina, encabezado: actual.encabezado ? actual.encabezado + parte : parte.trim() || null, texto: texto.slice(i, i + MAX_UNIDAD), ruta: actual.ruta })
      }
    }
    actual = null
  }
  for (const p of paginas) {
    cerrar()
    for (const linea of p.texto.split('\n')) {
      const d = division(linea.trim())
      const m = d ? null : linea.match(ENCABEZADO)
      if (!d && !m && CIERRE.test(linea.trim())) {
        nivel.anexo = nivel.titulo = nivel.capitulo = nivel.seccion = null
        transitorios = false
        cerrar()
        actual = { pagina: p.num, encabezado: 'Firma', ruta: null, lineas: [] }
      } else if (d) {
        if (d.tipo === 'Anexo') { nivel.anexo = d.etiqueta; nivel.titulo = nivel.capitulo = nivel.seccion = null; transitorios = false }
        else if (d.tipo === 'Título') { nivel.titulo = d.etiqueta; nivel.capitulo = nivel.seccion = null }
        else if (d.tipo === 'Capítulo') { nivel.capitulo = d.etiqueta; nivel.seccion = null }
        else nivel.seccion = d.etiqueta
        cerrar()
        // La unidad de la división lleva su ruta completa como encabezado.
        actual = { pagina: p.num, encabezado: ruta(), ruta: ruta(), lineas: [] }
      } else if (m) {
        const etiqueta = m[1].replace(/\s+/g, ' ').replace(/[-–.]+$/, '').trim()
        if (/^T ?R ?A ?N ?S/i.test(etiqueta)) { transitorios = true; nivel.titulo = nivel.capitulo = nivel.seccion = null }
        else if (/^ART/i.test(etiqueta)) transitorios = false
        cerrar()
        const propio = transitorios && new RegExp(`^(${ORDINALES})`, 'i').test(etiqueta) ? `Transitorio ${etiqueta}` : etiqueta
        // Dentro de un anexo, la referencia siempre lo nombra.
        actual = { pagina: p.num, encabezado: nivel.anexo && !transitorios ? `${nivel.anexo} · ${propio}` : propio, ruta: ruta(), lineas: [] }
      }
      if (!actual) actual = { pagina: p.num, encabezado: null, ruta: ruta(), lineas: [] }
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

// Referencia visible: documento, página, la división más específica que la
// contiene (si el encabezado no la nombra ya) y el encabezado.
export const referenciaUnidad = (u: Unidad) => {
  const division = u.ruta?.split(' · ').at(-1) ?? null
  return [u.documento ? `adjunto ${u.documento}` : null, u.pagina !== null ? `pág. ${u.pagina}` : null, division && !(u.encabezado ?? '').includes(division) ? division : null, u.encabezado].filter(Boolean).join(' · ') || 'texto'
}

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
