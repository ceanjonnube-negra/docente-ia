import { encabezadoDeMaterial, lineaVisibleDeEncabezado } from '../asistente/encabezadoMaterial'

// lib/documentGen/parseContenido.ts
//
// Interpreta el texto plano estructurado que ya produce el system prompt
// de MODO DOCUMENTO (títulos en MAYÚSCULAS con emoji, viñetas con "- ",
// párrafos normales) — compartido por los generadores de PDF, PowerPoint
// y Excel (Word tiene su propio parseo más rico en
// construirDocumentoWord.ts, con detección de tablas de alumnos/CURP).

// n: renglón del texto original (texto.split('\n')) del que sale la línea,
// para ubicarla en su unidad estructural (ver unidadesDocumento.ts).
export type LineaDocumento =
  | { tipo: 'titulo'; texto: string; n?: number }
  | { tipo: 'seccion'; texto: string; n?: number }
  | { tipo: 'bullet'; texto: string; n?: number }
  | { tipo: 'parrafo'; texto: string; n?: number }
  // Solo con opciones.tablas (Word y PDF): tabla real (tablasDelTexto).
  | { tipo: 'tabla'; texto: string; n?: number; filas: string[][] }

export function analizarContenido(texto: string, opciones: { tablas?: boolean } = {}): LineaDocumento[] {
  const tablas = opciones.tablas ? tablasDelTexto(texto) : []
  const tablaEn = (n: number) => tablas.find((t) => t.desde <= n && n <= t.hasta)
  const conIndice = texto
    .split('\n')
    .map((l, n) => ({ l: l.trim(), n }))
    .filter(({ l, n }) => (tablaEn(n) ? tablaEn(n)!.desde === n : l.length > 0 && !l.startsWith('|') && !/^[-|:\s]+$/.test(l) && l !== '---' && !/^-{2,}$/.test(l)))
    .map(({ l, n }) => ({
      l: l
        .replace(/\*\*(.*?)\*\*/g, '$1')
        .replace(/\*(.*?)\*/g, '$1')
        .replace(/^#{1,6}\s+/, '')
        .replace(/^>\s+/, '')
        .trim(),
      n,
    }))
    .filter(({ l }) => l.length > 0)
  const lineas = conIndice.map(({ l }) => l)

  // Algunos encabezados del formato real (ver MODO DOCUMENTO en
  // app/api/chat/route.ts) no son 100% mayúsculas porque incluyen un
  // título variable: "DÍA 1 — [título del día]", "RESUMEN — [nombre de
  // la ley]", "CRITERIO 1: [nombre]". Se reconocen por patrón además de
  // por mayúsculas puras. "DIAPOSITIVA 2: [título]" es solo un respaldo
  // para presentaciones que no sigan el formato de secciones.
  const PATRON_SECCION_MIXTA = /^(📅\s*)?D[IÍ]A\s+\d+\b|^CRITERIO\s+\d+\b|^(📄\s*)?RESUMEN\s*—|^(\p{Extended_Pictographic}️?\s*)?DIAPOSITIVA\s+\d+\b/iu

  const resultado: LineaDocumento[] = []
  let tituloUsado = false
  let esPrimeraLinea = true
  for (const [k, linea] of lineas.entries()) {
    const n = conIndice[k].n
    const tabla = tablaEn(n)
    if (tabla) { resultado.push({ tipo: 'tabla', texto: tabla.filas.map((f) => f.join(' | ')).join('\n'), n, filas: tabla.filas }); esPrimeraLinea = false; continue }
    // La primera línea del documento siempre es su encabezado principal
    // (📋/📊/📝/📨/📄/📖 + título) aunque el título en sí —como el de un
    // cuento o fábula generado por el modelo— no venga en mayúsculas.
    // Un título tiene letras: «( ___ )» (espacio de respuesta) no lo es.
    const esTitulo = esPrimeraLinea || (linea === linea.toUpperCase() && linea.length > 3 && /\p{L}/u.test(linea)) || PATRON_SECCION_MIXTA.test(linea)
    const esBullet = /^-\s+/.test(linea)
    // Encabezado de material con título propio («📝 EXAMEN · …»): se presenta
    // el título (el tipo lo identifica la tarjeta); sin él, la línea de siempre.
    const presentada = esPrimeraLinea ? lineaVisibleDeEncabezado(linea) : linea
    esPrimeraLinea = false
    if (esTitulo) {
      resultado.push({ tipo: tituloUsado ? 'seccion' : 'titulo', texto: presentada, n })
      tituloUsado = true
    } else if (esBullet) {
      resultado.push({ tipo: 'bullet', texto: linea.replace(/^-\s+/, ''), n })
    } else {
      resultado.push({ tipo: 'parrafo', texto: linea, n })
    }
  }
  return resultado
}

export type Diapositiva = { titulo: string; contenido: string[] }

// Agrupa las líneas en diapositivas: cada título/sección principal abre
// una diapositiva nueva; lo que sigue (viñetas, párrafos) es su
// contenido — así una PLANEACIÓN con "DÍA 1", "DÍA 2"... o una RÚBRICA
// con "CRITERIO 1", "CRITERIO 2"... se convierte en una presentación con
// una diapositiva por sección, sin que el maestro tenga que pedirlo así.
export function agruparEnDiapositivas(lineas: LineaDocumento[]): Diapositiva[] {
  const diapositivas: Diapositiva[] = []
  let actual: Diapositiva | null = null
  for (const l of lineas) {
    if (l.tipo === 'titulo' || l.tipo === 'seccion') {
      actual = { titulo: l.texto, contenido: [] }
      diapositivas.push(actual)
    } else if (actual) {
      actual.contenido.push(l.texto)
    } else {
      actual = { titulo: 'Contenido', contenido: [l.texto] }
      diapositivas.push(actual)
    }
  }
  return diapositivas
}

// Para Excel: si el contenido trae líneas separadas por "|" (el formato
// tabular real que ya usa el system prompt para listas de alumnos,
// calificaciones, horarios — ver EXCEPCION A LA REGLA 3 en
// app/api/chat/route.ts), se extraen como filas/columnas reales.
export function extraerFilasTabulares(texto: string): string[][] | null {
  const lineas = texto
    .split('\n')
    .map(l => l.trim())
    .filter(l => l.includes('|') && !/^[\s|:-]+$/.test(l))
  if (lineas.length < 2) return null
  return lineas.map(l => l.split('|').map(c => c.trim()).filter(c => c.length > 0))
}

export function extraerTitulo(texto: string): string {
  const primera = texto.split('\n').map(l => l.trim()).find(Boolean) || 'Documento'
  return lineaVisibleDeEncabezado(primera).replace(/^(📋|📊|📝|📨|📄|📖)\s*/, '')
}
// Etiqueta de la vista previa: el TIPO cuando el material tiene título propio
// («Vista previa · EXAMEN»); si no, el título de siempre.
export function etiquetaDeVistaPrevia(texto: string): string {
  const e = encabezadoDeMaterial(texto)
  return e?.titulo ? e.tipo : extraerTitulo(texto)
}

// Etiqueta breve del documento para su encabezado compacto y su pie
// («Examen», «Rúbrica de evaluación»…): el título visible, sin emoji y, si
// está todo en mayúsculas, con mayúscula inicial.
export function etiquetaDelDocumento(texto: string): string {
  const t = extraerTitulo(texto).replace(/\p{Extended_Pictographic}️?/gu, '').replace(/\s+/g, ' ').trim() || 'Documento'
  const e = t === t.toUpperCase() ? t.charAt(0) + t.slice(1).toLocaleLowerCase('es') : t
  return e.length > 60 ? `${e.slice(0, 57).trimEnd()}…` : e
}

// --- Tablas ---
// Tabla válida: dos o más renglones CONSECUTIVOS separados por «|», con el
// mismo número de columnas (dos o más), con o sin separador Markdown
// («|---|---|») y con celdas vacías permitidas (espacio para responder). Un
// renglón aislado con barras no es tabla. Con bordes Markdown («| a | b |»)
// las barras extremas son el borde; sin ellos, una barra final deja una
// celda vacía («Sólido | | » = 3 celdas). El primer renglón es el encabezado.
export type TablaDocumento = { desde: number; hasta: number; filas: string[][] }
const SEPARADOR_TABLA = /^\s*\|?\s*:?-{2,}:?\s*(?:\|\s*:?-{2,}:?\s*)+\|?\s*$/
export function tablasDelTexto(texto: string): TablaDocumento[] {
  const renglones = texto.split('\n')
  const tablas: TablaDocumento[] = []
  let i = 0
  while (i < renglones.length) {
    if (!renglones[i].includes('|') || SEPARADOR_TABLA.test(renglones[i])) { i++; continue }
    let j = i
    while (j < renglones.length && renglones[j].includes('|') && renglones[j].trim()) j++
    const bloque = renglones.slice(i, j)
    const datos = bloque.filter((l) => !SEPARADOR_TABLA.test(l))
    const conBorde = datos.every((l) => l.trim().startsWith('|'))
    const filas = datos.map((l) => {
      let t = l.trim().replace(/\*\*(.*?)\*\*/g, '$1')
      if (conBorde) t = t.replace(/^\|/, '').replace(/\|$/, '')
      return t.split('|').map((c) => c.trim())
    })
    const columnas = filas[0]?.length ?? 0
    if (filas.length >= 2 && columnas >= 2 && filas.every((f) => f.length === columnas) && filas[0].some(Boolean)) tablas.push({ desde: i, hasta: j - 1, filas })
    i = Math.max(j, i + 1)
  }
  return tablas
}
