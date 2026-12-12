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
export type Unidad = { id: string; indice: number; pagina: number | null; encabezado: string | null; texto: string }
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
}

const BLOQUES = /<\/?(p|div|br|tr|li|h[1-6]|table|section|article|blockquote)\b[^>]*>/gi

export function htmlATexto(html: string): string {
  return decodificarEntidades(
    html.replace(/<(script|style|noscript)\b[\s\S]*?<\/\1>/gi, ' ').replace(/<!--[\s\S]*?-->/g, ' ').replace(BLOQUES, '\n').replace(/<[^>]+>/g, ' '),
  ).split('\n').map((l) => l.replace(/[ \t ]+/g, ' ').trim()).filter(Boolean).join('\n')
}

// Nota del DOF: el cuerpo va de la marca «DOF: dd/mm/aaaa» al pie de página.
export function extraerNotaDof(html: string): string {
  const inicio = html.search(/>\s*DOF:\s*\d{2}\/\d{2}\/\d{4}/)
  const fin = html.indexOf('id="pie"', Math.max(inicio, 0))
  if (inicio < 0) throw new Error('nota DOF sin marca de inicio')
  return htmlATexto(html.slice(inicio + 1, fin > inicio ? fin : undefined))
}

export async function extraerPaginas(cuerpo: Buffer, tipoContenido: string, url: string): Promise<{ formato: 'html' | 'pdf'; paginas: PaginaTexto[] }> {
  if (/pdf/i.test(tipoContenido) || cuerpo.subarray(0, 5).toString('latin1') === '%PDF-') {
    // pdf-parse/worker instala DOMMatrix, ImageData y Path2D (de
    // @napi-rs/canvas), que pdf.js exige en Node sin navegador (Vercel).
    const { CanvasFactory } = await import('pdf-parse/worker')
    const { PDFParse } = await import('pdf-parse')
    const parser = new PDFParse({ data: new Uint8Array(cuerpo), CanvasFactory })
    try {
      const r = await parser.getText()
      return { formato: 'pdf', paginas: r.pages.map((p) => ({ num: p.num, texto: p.text.replace(/-\n(?=\p{Ll})/gu, '').trim() })) }
    } finally {
      await parser.destroy()
    }
  }
  const html = cuerpo.toString('utf-8')
  const texto = /dof\.gob\.mx\/nota_detalle\.php/.test(url) ? extraerNotaDof(html) : htmlATexto(html)
  return { formato: 'html', paginas: [{ num: null, texto }] }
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

const VIGENCIA = /vigor|vigencia|surtir[áa] efectos|transitori|derog|abrog|publ[íi]quese/i

export function seleccionar(unidades: Unidad[], maxCaracteres: number, titulo: string, totalPaginas: number | null): { incluidas: Unidad[]; cobertura: Cobertura } {
  const terminos = [...TEMAS_DIRECTOS, ...TEMAS_LABORALES, ...sinAcentos(titulo).split(/\W+/).filter((w) => w.length > 5)]
  const obligatoria = (u: Unidad) => u.indice === 0 || /^Transitorio/i.test(u.encabezado ?? '') || VIGENCIA.test(u.texto)
  const puntaje = (u: Unidad) => { const t = sinAcentos(u.texto); return terminos.reduce((n, x) => n + (t.includes(x) ? 1 : 0), 0) }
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
      criterio: 'encabezado, disposiciones de vigencia y transitorios, y unidades con más términos educativos o laborales',
    },
  }
}

export const referenciaUnidad = (u: Unidad) => [u.pagina !== null ? `pág. ${u.pagina}` : null, u.encabezado].filter(Boolean).join(' · ') || 'texto'

// Comparación de citas tolerante a la presentación (espacios, comillas,
// guiones, cortes de línea), no al contenido.
export const normalizarCita = (s: string) =>
  s.normalize('NFC').replace(/[“”«»„]/g, '"').replace(/[‘’]/g, "'").replace(/[–—]/g, '-').replace(/­/g, '').replace(/\s+/g, ' ').trim().toLowerCase()
