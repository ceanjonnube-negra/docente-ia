// lib/documentGen/construirDocumentoWord.ts
//
// Construcción del documento Word (objeto `Document` de la librería
// `docx`) — compartida entre el generador de cliente (utils/generarWord.ts,
// que lo empaqueta a Blob y lo descarga con file-saver) y el generador de
// servidor (lib/documentGen/generarWordServidor.ts, que lo empaqueta a
// Buffer y lo sube a Storage). La construcción del documento es idéntica
// en ambos lados — la única diferencia es cómo se empaqueta y entrega el
// resultado, que SÍ es específico de cada entorno (navegador vs Node).

import { Document, Paragraph, TextRun, AlignmentType, ShadingType, BorderStyle, Table, TableRow, TableCell, WidthType, ExternalHyperlink, HeightRule, TableLayoutType } from 'docx'
import { agregarFirmaAutomatica, prepararEncabezado } from './encabezadoDocumento'
import { ANCHO_UTIL, FUENTE, documentoWord } from './wordBase'
import { quitarEmoji } from './textoPdf'
import { unidadesPorRenglon } from './unidadesDocumento'
import { camposDelAlumno, esMaterialDelAlumno } from './datosAlumno'
import { NOTA_COINCIDENCIA, ROTULO_AVISOS, ROTULO_FUENTES, TITULO_ANEXO_DOCENTE, conDatoLocalizado, type AnexoDocente } from './anexoDocente'
import { etiquetaDelDocumento, tablasDelTexto, type TablaDocumento } from './parseContenido'
import { esPlaneacionDidactica } from './maquetaDocumento'
import { construirWordPlaneacion } from './wordPlaneacion'
import { esTituloClaveDocente } from '../verificacion/reactivos'

// n: renglón del texto original, para ubicar la línea en su unidad estructural.
// tabla: tabla real que empieza en ese renglón (tablasDelTexto); sus demás
// renglones no se repiten como párrafos.
const preprocesarTexto = (texto: string): { l: string; n: number; tabla?: TablaDocumento }[] => {
  const tablas = tablasDelTexto(texto)
  const tablaEn = (n: number) => tablas.find((t) => t.desde <= n && n <= t.hasta)
  return texto
    .split('\n')
    .map((linea, n) => ({ linea, n, tabla: tablaEn(n) }))
    .filter(({ linea, n, tabla }) => {
      if (tabla) return tabla.desde === n
      const l = linea.trim()
      if (!l) return false
      if (l.startsWith('|')) return false
      if (/^[-|:\s]+$/.test(l)) return false
      if (l === '---') return false
      if (/^-{2,}$/.test(l)) return false
      return true
    })
    .map(({ linea, n, tabla }) => ({
      ...(tabla ? { tabla } : {}),
      l: linea
        .replace(/\*\*(.*?)\*\*/g, '$1')
        .replace(/\*(.*?)\*/g, '$1')
        .replace(/^#{1,6}\s+/, '')
        .replace(/^>\s+/, '')
        .trim(),
      n,
    }))
    .filter(({ l }) => l.length > 0)
}

const esTitulo = (linea: string): boolean => {
  // Un título tiene letras: «( ___ )» (espacio de respuesta) no lo es.
  return linea === linea.toUpperCase() && linea.length > 3 && /\p{L}/u.test(linea)
}

const esBullet = (linea: string): boolean => {
  return /^-\s+/.test(linea.trim())
}

// "EQUIPO 1", "EQUIPO 2"... — un tipo de sección aparte del título
// genérico: cada uno abre con una línea divisoria real (no caracteres
// Unicode de caja, que ni pdf-lib ni todas las fuentes de Word
// soportan) y sus integrantes se cuentan aparte para el resumen final
// automático — nunca se le pide a la IA que reporte cuántos hay, se
// cuenta de verdad a partir de las viñetas reales debajo de cada uno.
const EQUIPO_REGEX = /^EQUIPO\s+(\d+)/i
const esEquipo = (linea: string): RegExpMatchArray | null => linea.match(EQUIPO_REGEX)

// Paleta discreta — nunca fondos de color ni acentos brillantes, solo
// texto en tonos gris/verde oscuro institucional, igual en título,
// secciones y equipos.
const COLOR_TITULO = '1F2937' // gris oscuro, casi negro — nunca verde brillante
const COLOR_TEXTO = '374151'
const COLOR_TEXTO_SUAVE = '6B7280'
const COLOR_BORDE = 'D1D5DB' // gris claro, discreto
const COLOR_ENLACE = '1D4ED8'

const CURP_REGEX = /[A-Z]{4}\d{6}[A-Z]{6}[A-Z0-9]\d/i
const esListaConCurp = (lineas: string[]): boolean => {
  const conCurp = lineas.filter(l => CURP_REGEX.test(l))
  return conCurp.length >= 2
}

const generarTablaAlumnos = (lineas: string[]): Table => {
  const filas: TableRow[] = []

  filas.push(new TableRow({
    children: [
      new TableCell({ width: { size: 70, type: WidthType.PERCENTAGE }, children: [new Paragraph({ children: [new TextRun({ font: FUENTE, text: 'Nombre', bold: true, size: 20, color: COLOR_TITULO })] })], shading: { type: ShadingType.CLEAR, color: 'auto', fill: 'F3F4F6' } }),
      new TableCell({ width: { size: 30, type: WidthType.PERCENTAGE }, children: [new Paragraph({ children: [new TextRun({ font: FUENTE, text: 'CURP', bold: true, size: 20, color: COLOR_TITULO })] })], shading: { type: ShadingType.CLEAR, color: 'auto', fill: 'F3F4F6' } }),
    ]
  }))

  for (const linea of lineas) {
    const l = linea.trim()
    const curpMatch = l.match(CURP_REGEX)
    if (!curpMatch) continue
    const curp = curpMatch[0]
    let resto = l.replace(curp, '')
    resto = resto.replace(/^\d+\s*/, '').replace(/[|—:-]/g, ' ').replace(/\s+/g, ' ').trim()
    filas.push(new TableRow({
      children: [
        new TableCell({ children: [new Paragraph({ children: [new TextRun({ font: FUENTE, text: resto, size: 20, color: COLOR_TEXTO })] })] }),
        new TableCell({ children: [new Paragraph({ children: [new TextRun({ font: FUENTE, text: curp, size: 20, color: COLOR_TEXTO })] })] }),
      ]
    }))
  }

  return new Table({ rows: filas, width: { size: 100, type: WidthType.PERCENTAGE } })
}

// anexo: fuentes y avisos del material (anexoDocente.ts), al final del documento.
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export function construirDocumentoWord(texto: string, perfil?: any, zonaHoraria?: string | null, opciones: { anexo?: AnexoDocente | null } = {}): Document {
  const enc = prepararEncabezado(perfil, zonaHoraria)
  // Planeación didáctica: misma maqueta e identidad visual que el PDF.
  // Los demás documentos siguen exactamente igual.
  if (esPlaneacionDidactica(texto)) return construirWordPlaneacion(texto, enc, agregarFirmaAutomatica(texto, enc), opciones.anexo ?? null)

  const renglones = preprocesarTexto(texto)
  const lineas = renglones.map(({ l }) => l)
  // Unidades estructurales (reactivos y entradas de la clave): se mantienen
  // juntas en una página (keepNext/keepLines de Word); una unidad más larga
  // que una página la divide Word donde haga falta.
  const unidades = unidadesPorRenglon(texto)
  const unidadDe = (k: number) => (renglones[k] ? unidades[renglones[k].n] ?? null : null)
  // Datos del encabezado del material: renglones «Clave: valor» antes de su primera sección.
  const primeraSeccion = renglones.findIndex(({ l }, k) => k > 0 && esTitulo(l))
  const esMetadato = (k: number) => !!renglones[k] && k > 0 && (primeraSeccion < 0 || k < primeraSeccion) && unidadDe(k) === null && /^[^:]{2,40}:\s*\S/.test(renglones[k].l)
  const camposAlumno = camposDelAlumno(texto, enc)
  const juntas = (k: number) => {
    const u = unidadDe(k)
    return u === null ? {} : { keepLines: true, ...(unidadDe(k + 1) === u ? { keepNext: true } : {}) }
  }
  const elementos: (Paragraph | Table)[] = []
  let tituloPrincipalUsado = false

  // Conteo real de integrantes por equipo — nunca reportado por la IA,
  // siempre contado aquí a partir de las viñetas reales bajo cada
  // "EQUIPO N" (ver RESUMEN FINAL más abajo).
  const integrantesPorEquipo: { numero: string; total: number }[] = []
  let equipoActual: { numero: string; total: number } | null = null
  let primerEquipo = true

  if (esListaConCurp(lineas)) {
    elementos.push(generarTablaAlumnos(lineas))
  } else {
    for (const [k, linea] of lineas.entries()) {
      const tabla = renglones[k].tabla
      if (tabla) {
        const conSiguiente = unidadDe(k) !== null && unidadDe(k + 1) === unidadDe(k)
        elementos.push(tablaWord(tabla, conSiguiente), new Paragraph({ spacing: { after: 0, line: 160 }, keepNext: conSiguiente, children: [] }))
        continue
      }
      const matchEquipo = esEquipo(linea)
      if (matchEquipo) {
        equipoActual = { numero: matchEquipo[1], total: 0 }
        integrantesPorEquipo.push(equipoActual)
        elementos.push(new Paragraph({
          children: [new TextRun({ font: FUENTE, text: linea, bold: true, size: 24, color: COLOR_TITULO })],
          spacing: { before: primerEquipo ? 320 : 400, after: 160 },
          border: { top: { color: COLOR_BORDE, space: 8, style: BorderStyle.SINGLE, size: 6 } }
        }))
        primerEquipo = false
      } else if (esTitulo(linea)) {
        if (!tituloPrincipalUsado) {
          elementos.push(new Paragraph({
            alignment: AlignmentType.CENTER,
            children: [new TextRun({ font: FUENTE, text: quitarEmoji(linea) || linea, bold: true, size: 32, color: COLOR_TITULO })],
            spacing: { before: 120, after: 200 },
            border: { bottom: { color: COLOR_BORDE, space: 6, style: BorderStyle.SINGLE, size: 8 } }
          }))
          tituloPrincipalUsado = true
          // Material que responde el alumno: espacio para sus datos (datosAlumno.ts).
          camposAlumno.forEach((c, i) => elementos.push(new Paragraph({
            children: [new TextRun({ font: FUENTE, text: c, size: 22, color: COLOR_TEXTO })],
            spacing: { after: i === camposAlumno.length - 1 ? 200 : 80 },
          })))
        } else {
          // La clave del docente empieza en una página propia (el examen del alumno se imprime sin ella).
          elementos.push(new Paragraph({
            children: [new TextRun({ font: FUENTE, text: quitarEmoji(linea) || linea, bold: true, size: 24, color: COLOR_TITULO })],
            spacing: { before: 240, after: 100 },
            // El título nunca queda solo al pie: va con lo que le sigue.
            keepNext: true,
            ...(esTituloClaveDocente(linea) ? { pageBreakBefore: true } : {})
          }))
        }
      } else if (esBullet(linea)) {
        if (equipoActual) equipoActual.total += 1
        elementos.push(new Paragraph({
          children: [new TextRun({ font: FUENTE, text: linea.trim().replace(/^-\s+/, ''), size: 22, color: COLOR_TEXTO })],
          bullet: { level: 0 },
          spacing: { after: 80 },
          ...juntas(k)
        }))
      } else {
        elementos.push(new Paragraph({
          alignment: AlignmentType.JUSTIFIED,
          children: [new TextRun({ font: FUENTE, text: linea, size: 22, color: COLOR_TEXTO })],
          // Interlineado compacto dentro de una unidad y en los datos del encabezado del material.
          spacing: { after: (unidadDe(k) !== null && unidadDe(k + 1) === unidadDe(k)) || (esMetadato(k) && esMetadato(k + 1)) ? 40 : 120 },
          ...juntas(k)
        }))
      }
    }
  }

  // RESUMEN FINAL — solo cuando de verdad hay equipos detectados; se
  // calcula de los datos reales contados arriba, nunca de un texto que
  // la IA haya escrito por su cuenta.
  if (integrantesPorEquipo.length > 0) {
    elementos.push(new Paragraph({
      children: [new TextRun({ font: FUENTE, text: 'RESUMEN', bold: true, size: 24, color: COLOR_TITULO })],
      spacing: { before: 400, after: 160 },
      border: { top: { color: COLOR_BORDE, space: 8, style: BorderStyle.SINGLE, size: 6 } }
    }))
    elementos.push(new Paragraph({
      children: [new TextRun({ font: FUENTE, text: `Total de equipos: ${integrantesPorEquipo.length}`, size: 22, color: COLOR_TEXTO })],
      spacing: { after: 80 }
    }))
    for (const eq of integrantesPorEquipo) {
      elementos.push(new Paragraph({
        children: [new TextRun({ font: FUENTE, text: `Equipo ${eq.numero}: ${eq.total} integrante(s)`, size: 22, color: COLOR_TEXTO })],
        spacing: { after: 60 }
      }))
    }
  }

  if (opciones.anexo) elementos.push(...anexoWord(opciones.anexo))

  // Firma automática solo si el texto no termina ya con una firma propia
  // (ver agregarFirmaAutomatica en encabezadoDocumento.ts).
  const piePagina = !agregarFirmaAutomatica(texto, enc) ? [] : [
    new Paragraph({ children: [new TextRun('')], spacing: { before: 480 } }),
    new Paragraph({ alignment: AlignmentType.CENTER, children: [new TextRun({ font: FUENTE, text: '______________________________', size: 20, color: COLOR_TEXTO_SUAVE })] }),
    new Paragraph({ alignment: AlignmentType.CENTER, children: [new TextRun({ font: FUENTE, text: enc.docente, bold: true, size: 20, color: COLOR_TEXTO })], spacing: { before: 80 } }),
    new Paragraph({ alignment: AlignmentType.CENTER, children: [new TextRun({ font: FUENTE, text: 'Docente de grupo', size: 18, color: COLOR_TEXTO_SUAVE })] }),
  ]

  // Encabezado institucional — UNO solo, nunca lo escribe la IA en el cuerpo
  // (ver regla 9 de MODO DOCUMENTO en app/api/chat/route.ts): el mismo
  // criterio que el PDF y las planeaciones (wordBase.ts), completo en la
  // primera página, compacto en las demás, con pie numerado.
  const etiqueta = etiquetaDelDocumento(texto)
  // Material que responde el alumno: su fecha es la que él completa; la de
  // generación queda en los metadatos del archivo (no se imprime).
  return documentoWord(esMaterialDelAlumno(texto) ? { ...enc, fecha: '' } : enc, { etiquetaCompacta: etiqueta, etiquetaPie: etiqueta, cuerpo: [...elementos, ...piePagina] })
}

// Tabla nativa editable: columnas proporcionales a su contenido (con un
// mínimo para escribir), bordes discretos, encabezado sombreado que se repite
// en cada página, renglones que no se parten y altura suficiente para
// responder en los renglones con celdas vacías. conSiguiente: la tabla va con
// lo que le sigue en su unidad (keepNext también en su último renglón).
function tablaWord(t: TablaDocumento, conSiguiente: boolean): Table {
  const columnas = t.filas[0].length
  const natural = Array.from({ length: columnas }, (_, c) => Math.min(Math.max(...t.filas.map((f) => (f[c] ?? '').length), 12), 60))
  const total = natural.reduce((a, b) => a + b, 0)
  const anchos = natural.map((w) => Math.round((w * ANCHO_UTIL) / total))
  const borde = { style: BorderStyle.SINGLE, size: 4, color: '9CA3AF' }
  return new Table({
    width: { size: ANCHO_UTIL, type: WidthType.DXA },
    // Anchos fijos (Word, Pages y Google Docs respetan las proporciones).
    layout: TableLayoutType.FIXED,
    columnWidths: anchos,
    rows: t.filas.map((f, i) => new TableRow({
      tableHeader: i === 0,
      cantSplit: true,
      ...(i > 0 && f.some((c) => !c) ? { height: { value: 520, rule: HeightRule.ATLEAST } } : {}),
      children: f.map((c, ci) => new TableCell({
        width: { size: anchos[ci], type: WidthType.DXA },
        margins: { top: 60, bottom: 60, left: 100, right: 100 },
        borders: { top: borde, bottom: borde, left: borde, right: borde },
        ...(i === 0 ? { shading: { type: ShadingType.CLEAR, color: 'auto', fill: 'F3F4F6' } } : {}),
        children: [new Paragraph({ keepNext: i < t.filas.length - 1 || conSiguiente, keepLines: true, spacing: { after: 0 }, children: [new TextRun({ font: FUENTE, text: c, bold: i === 0, size: 20, color: i === 0 ? COLOR_TITULO : COLOR_TEXTO })] })],
      })),
    })),
  })
}

// Anexo del docente: fuentes (título, edición y ciclo, página con enlace
// directo y el reactivo cuyo dato aparece en ella) y avisos pendientes.
function anexoWord(a: AnexoDocente): Paragraph[] {
  const p: Paragraph[] = [new Paragraph({ children: [new TextRun({ font: FUENTE, text: quitarEmoji(TITULO_ANEXO_DOCENTE), bold: true, size: 24, color: COLOR_TITULO })], spacing: { before: 400, after: 160 }, keepNext: true })]
  if (a.fuentes.length) {
    p.push(new Paragraph({ children: [new TextRun({ font: FUENTE, text: ROTULO_FUENTES, bold: true, size: 22, color: COLOR_TITULO })], spacing: { before: 120, after: 80 }, keepNext: true }))
    for (const f of a.fuentes) {
      p.push(new Paragraph({ children: [new TextRun({ font: FUENTE, text: f.titulo, bold: true, size: 21, color: COLOR_TEXTO })], spacing: { before: 120, after: 20 }, keepNext: true, keepLines: true }))
      if (f.edicion) p.push(new Paragraph({ children: [new TextRun({ font: FUENTE, text: f.edicion, size: 18, color: COLOR_TEXTO_SUAVE })], spacing: { after: 20 }, keepNext: true }))
      f.enlaces.forEach((e, i) => p.push(new Paragraph({
        children: [
          new ExternalHyperlink({ link: e.url, children: [new TextRun({ font: FUENTE, text: e.etiqueta, size: 20, color: COLOR_ENLACE, underline: {} })] }),
          ...(e.detalle ? [new TextRun({ font: FUENTE, text: ` — ${e.detalle}`, size: 20, color: COLOR_TEXTO })] : []),
        ],
        spacing: { after: 40 },
        keepNext: i < f.enlaces.length - 1,
      })))
    }
    if (conDatoLocalizado(a)) p.push(new Paragraph({ children: [new TextRun({ font: FUENTE, text: NOTA_COINCIDENCIA, italics: true, size: 18, color: COLOR_TEXTO_SUAVE })], spacing: { before: 80, after: 120 } }))
  }
  if (a.avisos.length) {
    p.push(new Paragraph({ children: [new TextRun({ font: FUENTE, text: ROTULO_AVISOS, bold: true, size: 22, color: COLOR_TITULO })], spacing: { before: 160, after: 80 }, keepNext: true }))
    for (const aviso of a.avisos) p.push(new Paragraph({ children: [new TextRun({ font: FUENTE, text: aviso, size: 20, color: COLOR_TEXTO })], spacing: { after: 60 } }))
  }
  return p
}

// Nombre de archivo consistente entre cliente y servidor.
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export function nombreArchivoWord(perfil?: any): string {
  return `Planeacion_${perfil?.nombre?.split(' ')[0] || 'Docente'}_${perfil?.grado || ''}${perfil?.grupo || ''}_${Date.now()}.docx`
}
