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
// texto-oficial-3: instrumento y naturaleza (ver «Estructura jurídica»),
// reforma: ordenamiento cuyo texto modificado contiene la unidad; paginaFin:
// última página de una unidad que continúa en otra; parte: fragmento de una
// unidad larga (interno, no se muestra).
export type Unidad = { id: string; indice: number; pagina: number | null; encabezado: string | null; texto: string; documento?: string | null; inicio?: boolean; ruta?: string | null; paginaFin?: number | null; parte?: number; instrumento?: Instrumento | null; naturaleza?: Naturaleza; reforma?: string | null }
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

const ORDINAL_SIMPLE = 'PRIMERO|SEGUNDO|TERCERO|CUARTO|QUINTO|SEXTO|S[ÉE]PTIMO|OCTAVO|NOVENO'
const ORDINALES = `(?:D[ÉE]CIMO|VIG[ÉE]SIMO|TRIG[ÉE]SIMO)(?:\\s+(?:${ORDINAL_SIMPLE}))?|${ORDINAL_SIMPLE}|[ÚU]NICO`
const ENCABEZADO = new RegExp(
  `^(ART[ÍI]CULO\\s+[\\p{L}\\p{N}º°.]+|Art[íi]culo\\s+\\d+[\\p{L}\\p{N}º°]*|T\\s?R\\s?A\\s?N\\s?S\\s?I\\s?T\\s?O\\s?R\\s?I\\s?O\\s?S?\\b|(${ORDINALES})\\s*\\.?\\s*[-–.]|CONSIDERANDOS?\\b)`,
  'iu',
)
// Encabezado de una unidad: empieza con mayúscula y, si es un artículo, su
// número va seguido de punto, guion o dos puntos («ARTÍCULO 47.-»,
// «Artículo 1.»). «artículo 42;» dentro de una enumeración («…el primer
// párrafo del\nartículo 42; el inciso…») es continuación, nunca encabezado.
function encabezadoDe(linea: string): string | null {
  const t = linea.trimStart()
  if (!/^\p{Lu}/u.test(t)) return null
  const m = t.match(ENCABEZADO)
  if (!m) return null
  if (/^art/i.test(m[1]) && !/^(ART[ÍI]CULO|Art[íi]culo)\s+[\p{L}\p{N}º°]+(?:\s+(?:Bis|BIS|Ter|TER))?\s*(?:\.|-|–|:)/u.test(t)) return null
  if (/^T\s?R\s?A\s?N\s?S/i.test(m[1]) && t.trim().length > 30) return null
  if (/^CONSIDERANDO/i.test(m[1]) && t.trim().length > 20) return null
  return m[1].replace(/\s+/g, ' ').replace(/[-–.]+$/, '').trim()
}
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

// ===================== Estructura jurídica (texto-oficial-3) =====================
// Una publicación puede contener varios instrumentos (un dictamen y el decreto
// aprobado; un acuerdo con el programa y los lineamientos que aprueba). Cada
// unidad conserva su instrumento (tipo, título, estado) y su naturaleza
// dentro de él. estado: 'definitivo' (acto publicado o decreto promulgado),
// 'propuesta' (dictamen, iniciativa, proyecto) o 'indeterminado' (no se pudo
// determinar con certeza: la incertidumbre se conserva, no se adivina).
export type EstadoInstrumento = 'definitivo' | 'propuesta' | 'indeterminado'
export type Instrumento = { n: number; tipo: string; titulo: string; estado: EstadoInstrumento; pagina: number | null; objeto?: string | null }
// preambulo: encabezado y fórmula del instrumento; disposicion: parte
// dispositiva; transitorio: transitorios propios; reformado: texto de OTRO
// ordenamiento tal como queda modificado («para quedar como sigue»), incluidos
// sus transitorios; motivacion: considerandos, antecedentes, exposición de
// motivos; anexo; firma.
export type Naturaleza = 'preambulo' | 'disposicion' | 'transitorio' | 'reformado' | 'motivacion' | 'anexo' | 'firma'

const TIPO_ACTO = /^(SUMARIO|DECRETO|ACUERDO|AVISO|DISPOSICIONES|LINEAMIENTOS|REGLAS|PROGRAMA|CONVOCATORIA|RESOLUCI[ÓO]N|CIRCULAR|NORMA|REGLAMENTO|LEY|C[ÓO]DIGO|DICTAMEN|INICIATIVA|PROYECTO DE (?:DECRETO|LEY|ACUERDO|REGLAMENTO)|MINUTA|LISTA|LISTADO|ESTATUTO|CALENDARIO|MANUAL|NOTA ACLARATORIA|FE DE ERRATAS|EXTRACTO|CONVENIO|ESTRATEGIA|BASES)\b/i
const TIPO_PROPUESTA = /^(dictamen|iniciativa|proyecto|minuta)/i
// Fórmula de aprobación o promulgación de un decreto.
const PROMULGACION = /\b(decreta\s*:|promulg|se ha servido dirigirme|tengo a bien|he tenido a bien|expide el siguiente)/i
const SELLO = /^Al margen un (?:sello|logotipo)/i
const MOTIVACION = /^(?:[IVXLC]+\.\s*|\d+\.\s*)?(CONSIDERANDOS?|RESULTANDOS?|EXPOSICI[ÓO]N DE MOTIVOS|ANTECEDENTES|CONSIDERACIONES|S[ÍI]NTESIS EJECUTIVA)\s*:?$/
const PARA_QUEDAR = /para quedar (?:como sigue|en los siguientes t[ée]rminos)/i
const MODIFICA = /^(?:(?:ART[ÍI]CULO|Art[íi]culo)\s+)?[\p{L} ]{3,25}[.\-–\s]+(?:Se\s+(?:reforma|adiciona|deroga|abroga|expide|modifica)|Reformar|Adicionar|Derogar|Abrogar|Expedir)/iu
const CABECERA_GACETA = /^(?:\d{1,4}\s+)?Peri[oó]dico Oficial\s+\p{L}+,?\s+\d{1,2} de \p{L}+ de \d{4}$|^\p{L}+,?\s+\d{1,2} de \p{L}+ de \d{4}\s+Peri[oó]dico Oficial(?:\s+\d{1,4})?$/iu
const LISTA = /^\s*(?:[a-zñ]\)|[ivxlc]+\)|[IVXLC]+\.\s|\d{1,2}[.)]\s|[-•▪●]\s)/
const mayoritariamenteMayusculas = (t: string) => { const l = t.replace(/[^\p{L}]/gu, ''); return l.length >= 4 && (l.match(/\p{Lu}/gu) ?? []).length / l.length >= 0.8 }
const clave40 = (t: string) => t.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim().slice(0, 40)
// Título legible a partir de una línea en mayúsculas: conserva siglas.
const MENORES = new Set('de del la las los el y e en para por con que sus su al a o u un una lo ley año dia dias mes general generales nacional'.split(' '))
function tituloLegible(t: string): string {
  const x = t.replace(/\s+/g, ' ').trim().slice(0, 140)
  if (!mayoritariamenteMayusculas(x)) return x
  return x.split(' ').map((w, i) => {
    const b = w.normalize('NFD').replace(/[̀-ͯ]/g, '')
    const sigla = /^[A-Z]{2,}$/.test(b) && !MENORES.has(b.toLowerCase()) && (b.length <= 4 || (/[BCDFGHJKLMNPQRSTVWXZ]{3}/.test(b) && (b.match(/[AEIOU]/g) ?? []).length / b.length <= 0.34))
    if (sigla) return w
    const l = w.toLowerCase()
    return i === 0 ? l.charAt(0).toUpperCase() + l.slice(1) : l
  }).join(' ')
}
// Encabezados de página que se repiten (gacetas en PDF): no son contenido.
function encabezadosRepetidos(paginas: PaginaTexto[]): Set<string> {
  const conteo = new Map<string, number>()
  const forma = (l: string) => l.replace(/\d+/g, '#').replace(/\s+/g, ' ').trim().toLowerCase()
  for (const p of paginas) {
    const primera = p.texto.split('\n').find((l) => l.trim())
    if (primera && primera.length <= 120) conteo.set(forma(primera), (conteo.get(forma(primera)) ?? 0) + 1)
  }
  const minimo = Math.max(3, Math.ceil(paginas.length * 0.3))
  return new Set([...conteo].filter(([, n]) => n >= minimo && paginas.length >= 3).map(([f]) => f))
}

export function segmentar(paginas: PaginaTexto[]): Unidad[] {
  const unidades: Unidad[] = []
  let transitorios = false
  // Jerarquía vigente: un anexo reinicia todo; un título reinicia capítulo y
  // sección; un capítulo, la sección; los transitorios salen de la jerarquía.
  const nivel: { anexo: string | null; titulo: string | null; capitulo: string | null; seccion: string | null } = { anexo: null, titulo: null, capitulo: null, seccion: null }
  const ruta = () => [nivel.anexo, nivel.titulo, nivel.capitulo, nivel.seccion].filter(Boolean).join(' · ') || null
  const reiniciarNivel = () => { nivel.anexo = nivel.titulo = nivel.capitulo = nivel.seccion = null }
  // Instrumento vigente: el superior (inicio de la publicación o sello) y,
  // dentro de él, el instrumento cuyo título aparece (programa, lineamientos,
  // proyecto de decreto).
  let n = 0
  const nuevoInstrumento = (pagina: number | null, superior: Instrumento | null): Instrumento => ({ n: ++n, tipo: 'documento', titulo: '', estado: superior?.estado === 'propuesta' ? 'propuesta' : 'indeterminado', pagina, objeto: null })
  let superior: Instrumento = nuevoInstrumento(paginas[0]?.num ?? null, null)
  let instrumento = superior
  let lineasEnInstrumento = 0
  let paginaInicio = paginas[0]?.num ?? null
  let naturaleza: Naturaleza = 'preambulo'
  // Texto modificado de otro ordenamiento: objeto y si incluye sus transitorios.
  let reformado: { objeto: string | null; transitorios: boolean; vistos: boolean } | null = null
  let tras: 'decreta' | null = null
  let divisionPrevia = false
  // Frase partida entre dos líneas («…para\nquedar como sigue:»).
  let lineaAnterior = ''
  let lineaPrevia = ''
  const asignarTipo = (inst: Instrumento, linea: string, superiorDe: Instrumento | null) => {
    const m = linea.trim().match(TIPO_ACTO)!
    inst.tipo = m[1].toLowerCase()
    inst.titulo = tituloLegible(linea)
    inst.estado = superiorDe && superiorDe !== inst && superiorDe.estado === 'propuesta' ? 'propuesta'
      : TIPO_PROPUESTA.test(inst.tipo) ? 'propuesta'
        : inst.tipo === 'sumario' ? 'indeterminado'
          : inst.tipo === 'decreto' ? (inst.estado === 'definitivo' || superiorDe?.estado === 'definitivo' ? 'definitivo' : 'indeterminado')
            : 'definitivo'
  }
  type Linea = { texto: string; pagina: number | null }
  let actual: { encabezado: string | null; ruta: string | null; naturaleza: Naturaleza; instrumento: Instrumento; reforma: string | null; lineas: Linea[] } | null = null
  const cerrar = () => {
    if (!actual) return
    const a: NonNullable<typeof actual> = actual
    actual = null
    const lineas = a.lineas.filter((l, i, t) => l.texto.trim() || (i > 0 && i < t.length - 1))
    if (!lineas.some((l) => l.texto.trim())) return
    // Partes de hasta MAX_UNIDAD caracteres, cortadas en un salto de línea
    // que no esté dentro de una enumeración (una lista no pierde elementos
    // ni su introducción); una línea enorme se corta por oraciones.
    const partes: Linea[][] = [[]]
    let largo = 0
    for (const l of lineas.flatMap((l) => l.texto.length <= MAX_UNIDAD ? [l] : (l.texto.match(new RegExp(`[\\s\\S]{1,${MAX_UNIDAD}}(?:[.;](?=\\s)|$)|[\\s\\S]{1,${MAX_UNIDAD}}`, 'g')) ?? [l.texto]).map((t) => ({ texto: t.trim(), pagina: l.pagina })))) {
      const enLista = LISTA.test(l.texto)
      if (largo && largo + l.texto.length > MAX_UNIDAD && (!enLista || largo + l.texto.length > MAX_UNIDAD * 1.5)) { partes.push([]); largo = 0 }
      partes.at(-1)!.push(l)
      largo += l.texto.length + 1
    }
    partes.forEach((p, i) => {
      const texto = p.map((l) => l.texto).join('\n').trim()
      if (!texto) return
      const paginaFin = p.at(-1)!.pagina
      unidades.push({
        id: `U${unidades.length + 1}`, indice: unidades.length, pagina: p[0].pagina, encabezado: a.encabezado, texto, ruta: a.ruta,
        ...(paginaFin !== p[0].pagina ? { paginaFin } : {}), ...(partes.length > 1 ? { parte: i + 1 } : {}),
        instrumento: a.instrumento, naturaleza: a.naturaleza, ...(a.reforma ? { reforma: a.reforma } : {}),
      })
    })
  }
  const abrir = (encabezado: string | null) => {
    cerrar()
    actual = { encabezado, ruta: ruta(), naturaleza, instrumento, reforma: naturaleza === 'reformado' ? reformado?.objeto ?? null : null, lineas: [] }
  }
  const repetidos = encabezadosRepetidos(paginas)
  for (const p of paginas) {
    // El sumario de una gaceta ocupa su propia página.
    if (instrumento.tipo === 'sumario' && p.num !== paginaInicio) {
      superior = instrumento = nuevoInstrumento(p.num, null)
      lineasEnInstrumento = 0; paginaInicio = p.num; naturaleza = 'preambulo'; transitorios = false; reiniciarNivel()
      abrir(null)
    }
    let primera = true
    for (const linea of p.texto.split('\n')) {
      const t = linea.trim()
      if (primera && t) {
        primera = false
        if (repetidos.has(t.replace(/\d+/g, '#').replace(/\s+/g, ' ').toLowerCase()) || CABECERA_GACETA.test(t)) continue
      }
      lineasEnInstrumento++
      const d = division(t)
      // El nombre de una división va en la línea que la sigue («CAPÍTULO
      // PRIMERO» / «DISPOSICIONES GENERALES»): no es otro instrumento.
      const trasDivision = divisionPrevia
      if (t) divisionPrevia = !!d
      const e = d ? null : encabezadoDe(linea)
      const tipoActo = !d && !e && t.length >= 4 && t.length <= 300 && /^\p{Lu}/u.test(t) && TIPO_ACTO.test(t) && !/[;,]$/.test(t)
      if (!d && !e && SELLO.test(t) && (lineasEnInstrumento > 6 || p.num !== paginaInicio) && !reformado) {
        // Sello: inicia un instrumento nuevo de la publicación.
        superior = instrumento = nuevoInstrumento(p.num, null)
        lineasEnInstrumento = 1; paginaInicio = p.num
        naturaleza = 'preambulo'; transitorios = false; reiniciarNivel()
        abrir(null)
      } else if (!d && !e && CIERRE.test(t)) {
        reiniciarNivel(); transitorios = false; reformado = null
        naturaleza = 'firma'
        abrir('Firma')
      } else if (tipoActo && !reformado && (!instrumento.titulo || instrumento.tipo === 'documento')) {
        // Primer título del instrumento: su tipo y su estado.
        asignarTipo(instrumento, t, instrumento === superior ? null : superior)
      } else if (tipoActo && !reformado && mayoritariamenteMayusculas(t) && t.split(/\s+/).length >= 4 && !trasDivision && instrumento.tipo !== 'sumario' && (superior.estado !== 'propuesta' || TIPO_PROPUESTA.test(t))) {
        if (clave40(t) === clave40(instrumento.titulo) || clave40(instrumento.titulo).startsWith(clave40(t)) || clave40(t).startsWith(clave40(instrumento.titulo))) {
          // Repetición del título vigente: termina la motivación que lo precede.
          if (naturaleza === 'motivacion') { naturaleza = 'disposicion'; abrir(instrumento.titulo) }
        } else {
          // Instrumento contenido (programa, lineamientos, proyecto de decreto).
          instrumento = nuevoInstrumento(p.num, superior)
          asignarTipo(instrumento, t, superior)
          lineasEnInstrumento = 1; paginaInicio = p.num
          naturaleza = 'preambulo'; transitorios = false; reiniciarNivel()
          abrir(instrumento.titulo)
        }
      } else if (!d && !e && MOTIVACION.test(t) && !reformado) {
        naturaleza = 'motivacion'
        abrir(tituloLegible(t.replace(/:$/, '')))
      } else if (d) {
        if (d.tipo === 'Anexo') { nivel.anexo = d.etiqueta; nivel.titulo = nivel.capitulo = nivel.seccion = null; transitorios = false; reformado = null; naturaleza = 'anexo' }
        else if (d.tipo === 'Título') { nivel.titulo = d.etiqueta; nivel.capitulo = nivel.seccion = null }
        else if (d.tipo === 'Capítulo') { nivel.capitulo = d.etiqueta; nivel.seccion = null }
        else nivel.seccion = d.etiqueta
        if (naturaleza === 'motivacion' || naturaleza === 'preambulo' || naturaleza === 'firma') naturaleza = 'disposicion'
        // La unidad de la división lleva su ruta completa como encabezado.
        abrir(ruta())
      } else if (e) {
        if (/^T ?R ?A ?N ?S/i.test(e)) {
          transitorios = true; nivel.titulo = nivel.capitulo = nivel.seccion = null
          if (reformado && reformado.transitorios && !reformado.vistos) reformado.vistos = true
          else reformado = null
          naturaleza = reformado ? 'reformado' : 'transitorio'
        } else if (/^CONSIDERANDO/i.test(e)) {
          naturaleza = 'motivacion'
        } else {
          if (/^ART/i.test(e) && !reformado) transitorios = false
          // Un artículo del instrumento que modifica otro ordenamiento termina
          // el texto modificado anterior.
          if (reformado && MODIFICA.test(t)) { reformado = null; transitorios = false; reiniciarNivel() }
          if (!reformado) naturaleza = transitorios ? 'transitorio' : naturaleza === 'motivacion' && /^\S+\s*[.\-–]+\s*Que\b/.test(t) ? 'motivacion' : naturaleza === 'anexo' ? 'anexo' : 'disposicion'
        }
        const propio = transitorios && new RegExp(`^(${ORDINALES})`, 'i').test(e) ? `Transitorio ${e}` : e
        // Dentro de un anexo, la referencia siempre lo nombra.
        abrir(nivel.anexo && !transitorios ? `${nivel.anexo} · ${propio}` : propio)
      } else if (naturaleza === 'firma' && t && !/^(Dip\.|Dr\.|Dra\.|Lic\.|Mtr[oa]\.|C\.|R[ÚU]BRICA|NOMBRE|A FAVOR|Vocal|Presidente|Presidenta|Secretari[oa]|Vicepresident)/i.test(t) && t.length > 160) {
        // Texto largo después de la firma sin encabezado: deja de ser firma.
        naturaleza = 'disposicion'
        abrir(null)
      }
      if (!actual) abrir(null)
      const a = actual as unknown as { lineas: Linea[] }
      a.lineas.push({ texto: linea, pagina: p.num })
      // Fórmula de promulgación: el decreto es definitivo.
      if (PROMULGACION.test(t) && instrumento.estado === 'indeterminado' && !TIPO_PROPUESTA.test(instrumento.tipo) && instrumento.tipo !== 'sumario') {
        instrumento.estado = 'definitivo'
        if (instrumento.tipo === 'documento') instrumento.tipo = 'decreto'
      }
      if (/decreta\s*:\s*$|acuerda\s*:\s*$/i.test(t)) tras = 'decreta'
      else if (tras && t) { if (!instrumento.objeto) instrumento.objeto = t.slice(0, 240); tras = null }
      // «para quedar como sigue»: lo que sigue es el texto del ordenamiento
      // modificado (no disposiciones propias del instrumento).
      const conAnterior = `${lineaAnterior} ${t}`
      lineaPrevia = lineaAnterior
      if (t) lineaAnterior = t
      if (PARA_QUEDAR.test(conAnterior) && !PARA_QUEDAR.test(lineaPrevia) && !reformado && naturaleza !== 'motivacion') {
        const operativo = (actual as unknown as { lineas: Linea[] }).lineas.map((l) => l.texto).join(' ').replace(/\s+/g, ' ')
        const objetos = [...operativo.matchAll(/(?:de la|del)\s+((?:Ley|Decreto|Reglamento|C[óo]digo|Constituci[óo]n|Acuerdo|Lineamientos|Reglas|Estatuto|Norma)\b.*?)(?=,\s*(?:publicad|para quedar)|\s+para quedar|,\s*todos?\b|$)/gi)].map((m) => m[1])
        reformado = { objeto: objetos.at(-1)?.slice(0, 240) ?? null, transitorios: /\btransitori/i.test(operativo), vistos: false }
        naturaleza = 'reformado'
        reiniciarNivel()
        // La unidad del texto modificado empieza en la línea siguiente.
        abrir(null)
      }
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

// Referencia visible: documento, instrumento (si es propuesta o la unidad no
// tiene encabezado propio en un instrumento contenido), página(s), la
// división más específica que la contiene (si el encabezado no la nombra ya),
// el encabezado y, si es texto modificado de otro ordenamiento, esa marca.
export const tituloDeInstrumento = (i: Instrumento) => i.titulo ? (i.titulo.length > 90 ? `${i.titulo.slice(0, 90).replace(/\s+\S*$/, '')}…` : i.titulo) : i.tipo.charAt(0).toUpperCase() + i.tipo.slice(1)
export const referenciaUnidad = (u: Unidad) => {
  const division = u.ruta?.split(' · ').at(-1) ?? null
  const i = u.instrumento
  const instrumento = !i ? null
    : i.estado === 'propuesta' ? `${(i.tipo.charAt(0).toUpperCase() + i.tipo.slice(1)).replace(/^Proyecto de (\w)/, (_, l) => `Proyecto de ${l}`)} (propuesta)`
      : !u.encabezado && i.n > 1 ? tituloDeInstrumento(i) : null
  const paginas = u.pagina !== null ? (u.paginaFin && u.paginaFin !== u.pagina ? `págs. ${u.pagina}–${u.paginaFin}` : `pág. ${u.pagina}`) : null
  const encabezado = u.encabezado && u.naturaleza === 'reformado' ? `${u.encabezado} (texto reformado)` : u.encabezado ?? (u.naturaleza === 'reformado' ? 'texto reformado' : null)
  return [u.documento ? `adjunto ${u.documento}` : null, instrumento, paginas, division && !(u.encabezado ?? '').includes(division) ? division : null, encabezado].filter(Boolean).join(' · ') || 'texto'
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
