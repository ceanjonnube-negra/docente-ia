// lib/documentGen/wordBase.ts
//
// Base compartida del motor editorial Word (planeaciones, fichas y
// reportes): unidades, texto, encabezado institucional (completo en la
// primera página, compacto en las demás), pie con numeración automática y
// el documento con la misma página y tipografía. Extraída sin cambios de
// wordPlaneacion.ts (Hito 4b). Datos institucionales: solo los reales.

import { AlignmentType, BorderStyle, Document, Footer, Header, LevelFormat, PageNumber, Paragraph, ShadingType, Table, TableCell, TableRow, TabStopType, TextRun, WidthType } from 'docx'
import { HEX, TIPOGRAFIA } from './estiloDocumento'
import type { EncabezadoDocumento } from './encabezadoDocumento'

export const FUENTE = 'Arial'
export const tam = (pt: number) => Math.round(pt * 2) // medios puntos
export const tw = (pt: number) => Math.round(pt * 20) // twips
export const MARGEN_X = tw(50)
export const ANCHO_UTIL = 12240 - MARGEN_X * 2
export const VINETAS = 'vinetas-planeacion'

export type Run = { texto: string; negrita?: boolean; cursiva?: boolean; color?: string; tamano: number; versalitas?: boolean }
export const run = (r: Run) => new TextRun({ text: r.texto, bold: r.negrita, italics: r.cursiva, color: r.color ?? HEX.texto, size: tam(r.tamano), font: FUENTE, smallCaps: r.versalitas })

export function real(valor: string | null | undefined, marcador?: string): string | null {
  const v = (valor ?? '').trim()
  return v && v !== marcador ? v : null
}

export const bordeAcento = { style: BorderStyle.SINGLE, size: 18, color: HEX.acento, space: 8 }
export const sinBorde = { style: BorderStyle.NONE, size: 0, color: 'FFFFFF' }

// Documento con encabezado completo/compacto y pie numerado.
export function documentoWord(enc: EncabezadoDocumento, opciones: { etiquetaCompacta: string; etiquetaPie: string; cuerpo: (Paragraph | Table)[] }): Document {
  const escuela = real(enc.escuela, 'Escuela')
  const docente = real(enc.docente, 'Docente')
  const grado = real(enc.grado)
  const grupo = real(enc.grupo)
  const lineasEscuela = [
    docente ? `Docente: ${docente}` : '',
    [grado ? `Grado: ${grado}` : null, grupo ? `Grupo: ${grupo}` : null, real(enc.cicloEscolar) ? `Ciclo escolar: ${enc.cicloEscolar}` : null].filter(Boolean).join('   ·   '),
    [real(enc.lugar), real(enc.fecha) ? `Fecha: ${enc.fecha}` : null].filter(Boolean).join('   ·   '),
  ].filter(Boolean)
  const encabezadoCompleto = new Header({
    children: [
      ...(escuela ? [new Paragraph({ alignment: AlignmentType.CENTER, spacing: { after: 0 }, children: [run({ texto: escuela, negrita: true, color: HEX.titulo, tamano: TIPOGRAFIA.escuela })] })] : []),
      ...lineasEscuela.map((l, k) => new Paragraph({
        alignment: AlignmentType.CENTER,
        spacing: { after: 0 },
        border: k === lineasEscuela.length - 1 ? { bottom: { style: BorderStyle.SINGLE, size: 10, color: HEX.acento, space: 6 } } : undefined,
        children: [run({ texto: l, color: HEX.suave, tamano: TIPOGRAFIA.datosEscuela })],
      })),
    ],
  })
  const izquierda = [escuela, [grado, grupo].filter(Boolean).join(' ')].filter(Boolean).join('  ·  ')
  const encabezadoCompacto = new Header({
    children: [new Paragraph({
      tabStops: [{ type: TabStopType.RIGHT, position: ANCHO_UTIL }],
      border: { bottom: { style: BorderStyle.SINGLE, size: 4, color: HEX.borde, space: 4 } },
      children: [run({ texto: izquierda, color: HEX.tenue, tamano: TIPOGRAFIA.encabezadoCompacto }), new TextRun({ text: '\t' }), run({ texto: opciones.etiquetaCompacta, color: HEX.tenue, tamano: TIPOGRAFIA.encabezadoCompacto })],
    })],
  })
  // Pie: etiqueta del documento y numeración automática de Word.
  const pie = () => new Footer({
    children: [new Paragraph({
      tabStops: [{ type: TabStopType.RIGHT, position: ANCHO_UTIL }],
      border: { top: { style: BorderStyle.SINGLE, size: 4, color: HEX.borde, space: 4 } },
      children: [
        run({ texto: opciones.etiquetaPie, color: HEX.tenue, tamano: TIPOGRAFIA.pie }),
        new TextRun({ text: '\t' }),
        new TextRun({ children: ['Página ', PageNumber.CURRENT, ' de ', PageNumber.TOTAL_PAGES], color: HEX.tenue, size: tam(TIPOGRAFIA.pie), font: FUENTE }),
      ],
    })],
  })

  return new Document({
    styles: { default: { document: { run: { font: FUENTE, size: tam(TIPOGRAFIA.cuerpo), color: HEX.texto } } } },
    numbering: {
      config: [{
        reference: VINETAS,
        levels: [{ level: 0, format: LevelFormat.BULLET, text: '•', alignment: AlignmentType.LEFT, style: { run: { color: HEX.acento }, paragraph: { indent: { left: tw(14), hanging: tw(10) } } } }],
      }],
    },
    sections: [{
      properties: {
        titlePage: true,
        page: { size: { width: 12240, height: 15840 }, margin: { top: tw(50), bottom: tw(50), left: MARGEN_X, right: MARGEN_X, header: tw(22), footer: tw(22) } },
      },
      headers: { first: encabezadoCompleto, default: encabezadoCompacto },
      footers: { first: pie(), default: pie() },
      children: opciones.cuerpo,
    }],
  })
}

// Panel de datos generales: tabla editable, dos datos breves por fila.
export function panelWord(datos: { etiqueta: string; valor: string }[]): Table {
  const breve = (d: { valor: string }) => d.valor.length <= 42
  const filas: { etiqueta: string; valor: string }[][] = []
  for (let i = 0; i < datos.length; i++) {
    if (breve(datos[i]) && datos[i + 1] && breve(datos[i + 1])) { filas.push([datos[i], datos[i + 1]]); i++ }
    else filas.push([datos[i]])
  }
  const celda = (d: { etiqueta: string; valor: string } | null, span: number, ultimaFila: boolean) => new TableCell({
    columnSpan: span,
    width: { size: span === 2 ? ANCHO_UTIL : ANCHO_UTIL / 2, type: WidthType.DXA },
    shading: { type: ShadingType.CLEAR, color: 'auto', fill: HEX.fondoPanel },
    margins: { top: tw(2), bottom: tw(2), left: tw(8), right: tw(8) },
    borders: { top: sinBorde, bottom: sinBorde, left: sinBorde, right: sinBorde },
    children: d ? [
      new Paragraph({ children: [run({ texto: d.etiqueta.toUpperCase(), negrita: true, color: HEX.acento, tamano: TIPOGRAFIA.datoEtiqueta })], spacing: { after: 0 }, keepNext: true }),
      new Paragraph({ children: [run({ texto: d.valor, color: HEX.titulo, tamano: TIPOGRAFIA.datoValor })], spacing: { after: 0 }, keepNext: !ultimaFila }),
    ] : [new Paragraph({ children: [] })],
  })
  return new Table({
    width: { size: ANCHO_UTIL, type: WidthType.DXA },
    columnWidths: [ANCHO_UTIL / 2, ANCHO_UTIL / 2],
    borders: {
      top: { style: BorderStyle.SINGLE, size: 4, color: HEX.borde }, bottom: { style: BorderStyle.SINGLE, size: 4, color: HEX.borde },
      left: { style: BorderStyle.SINGLE, size: 18, color: HEX.acento }, right: { style: BorderStyle.SINGLE, size: 4, color: HEX.borde },
      insideHorizontal: sinBorde, insideVertical: sinBorde,
    },
    rows: filas.map((f, k) => new TableRow({
      cantSplit: true,
      children: f.length === 2 ? [celda(f[0], 1, k === filas.length - 1), celda(f[1], 1, k === filas.length - 1)] : [celda(f[0], 2, k === filas.length - 1)],
    })),
  })
}
