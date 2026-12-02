// lib/documentGen/wordAcademico.ts
//
// Hito 4b — Word EDITABLE de fichas descriptivas y reportes de evaluación,
// con la misma identidad que el PDF y que las planeaciones: base compartida
// (wordBase.ts: encabezado completo/compacto, pie numerado, panel de
// datos), estilo compartido (estiloDocumento.ts) y reglas nativas de
// paginación de Word (keepNext, keepLines, filas que no se parten,
// encabezado de tabla repetido). Solo dibuja la maqueta: nunca agrega
// contenido.

import { AlignmentType, BorderStyle, Paragraph, ShadingType, Table, TableCell, TableLayoutType, TableRow, TextRun, VerticalAlign, WidthType, type Document } from 'docx'
import { ESPACIOS, HEX, NIVELES_COMPACTACION, NIVEL_DOCUMENTO, TIPOGRAFIA } from './estiloDocumento'
import { ANCHO_UTIL, FUENTE, VINETAS, documentoWord, panelWord, real, run, sinBorde, tam, tw, type Run } from './wordBase'
import { ETIQUETA_NIVEL_CANONICO, ORDEN_NIVELES_CANONICOS } from '../seguimiento/conversionCalificacion'
import type { BloqueAcademico, DocumentoAcademico } from './maquetaAcademica'
import type { EncabezadoDocumento } from './encabezadoDocumento'

const NIVEL = NIVELES_COMPACTACION[1]
const INTERLINEADO = Math.round((NIVEL.interlineado / 1.15) * 240)
const esp = (e: { antes: number; despues: number }) => ({ before: tw(e.antes * NIVEL.espacios), after: tw(e.despues * NIVEL.espacios), line: INTERLINEADO })
const bordeFino = { style: BorderStyle.SINGLE, size: 4, color: HEX.borde }

const parrafo = (runs: Run[], o: { espacio: { antes: number; despues: number }; unir?: boolean; sinPartir?: boolean; centrado?: boolean; vineta?: boolean; bordeInferior?: boolean }) => new Paragraph({
  children: runs.map(run),
  spacing: esp(o.espacio),
  alignment: o.centrado ? AlignmentType.CENTER : AlignmentType.LEFT,
  keepNext: o.unir,
  keepLines: o.sinPartir,
  widowControl: true,
  numbering: o.vineta ? { reference: VINETAS, level: 0 } : undefined,
  border: o.bordeInferior ? { bottom: { style: BorderStyle.SINGLE, size: 6, color: HEX.acentoClaro, space: 3 } } : undefined,
})

// proyecto: su título (nombre y datos) es la primera fila de encabezado de
// la tabla; Word la repite en cada página a la que continúa la tabla. En la
// primera página se ve igual que los párrafos de título del PDF.
function tabla(b: Extract<BloqueAcademico, { tipo: 'tabla' }>, proyecto?: Extract<BloqueAcademico, { tipo: 'proyecto' }>): Table {
  const anchos = b.columnas.map((c) => Math.round(c.ancho * ANCHO_UTIL))
  const celda = (contenido: Paragraph, k: number, opciones: { fondo?: string; cabecera?: boolean } = {}) => new TableCell({
    width: { size: anchos[k], type: WidthType.DXA },
    verticalAlign: VerticalAlign.CENTER,
    margins: { top: tw(3), bottom: tw(3), left: tw(4), right: tw(4) },
    shading: opciones.fondo ? { type: ShadingType.CLEAR, color: 'auto', fill: opciones.fondo } : undefined,
    borders: { top: sinBorde, left: sinBorde, right: sinBorde, bottom: bordeFino },
    children: [contenido],
  })
  const encabezado = new TableRow({
    tableHeader: true,
    cantSplit: true,
    children: b.columnas.map((c, k) => celda(new Paragraph({ alignment: c.centrada ? AlignmentType.CENTER : AlignmentType.LEFT, keepNext: true, children: [run({ texto: c.titulo.toUpperCase(), negrita: true, color: HEX.suave, tamano: 7.5 })] }), k, { fondo: HEX.fondoEvaluacion })),
  })
  const sinBordes = { top: sinBorde, left: sinBorde, right: sinBorde, bottom: sinBorde }
  const contexto = proyecto ? [new TableRow({
    tableHeader: true,
    cantSplit: true,
    children: [new TableCell({
      columnSpan: b.columnas.length,
      width: { size: ANCHO_UTIL, type: WidthType.DXA },
      margins: { top: 0, bottom: tw(3), left: 0, right: 0 },
      borders: sinBordes,
      children: [
        new Paragraph({ keepNext: true, spacing: { before: tw(2), after: 0, line: INTERLINEADO }, children: [run({ texto: proyecto.nombre, negrita: true, color: HEX.titulo, tamano: TIPOGRAFIA.cuerpo })] }),
        new Paragraph({ keepNext: true, spacing: { before: 0, after: 0, line: INTERLINEADO }, children: [run({ texto: proyecto.detalle, color: HEX.tenue, tamano: TIPOGRAFIA.nota })] }),
      ],
    })],
  })] : []
  const filas = b.filas.map((fila, r) => new TableRow({
    cantSplit: true,
    children: fila.map((c, k) => {
      if (c.nivel) {
        // Nivel como «chip»: fondo claro y texto oscuro (legible en B/N).
        const n = NIVEL_DOCUMENTO[c.nivel]
        return celda(new Paragraph({ alignment: AlignmentType.CENTER, children: [new TextRun({ text: ` ${c.texto} `, bold: true, color: n.texto, size: tam(8.5), font: FUENTE, shading: { type: ShadingType.CLEAR, color: 'auto', fill: n.fondo } })] }), k, { fondo: r % 2 ? HEX.fondoPanel : undefined })
      }
      return celda(new Paragraph({ alignment: b.columnas[k].centrada ? AlignmentType.CENTER : AlignmentType.LEFT, children: [run({ texto: c.texto, negrita: c.negrita, color: c.tenue ? HEX.tenue : HEX.titulo, tamano: 9 })] }), k, { fondo: r % 2 ? HEX.fondoPanel : undefined })
    }),
  }))
  return new Table({ layout: TableLayoutType.FIXED, width: { size: ANCHO_UTIL, type: WidthType.DXA }, columnWidths: anchos, borders: { top: proyecto ? sinBorde : bordeFino, bottom: bordeFino, left: sinBorde, right: sinBorde, insideHorizontal: bordeFino, insideVertical: sinBorde }, rows: [...contexto, encabezado, ...filas] })
}

// Barra de distribución editable: una fila de celdas con ancho proporcional.
function distribucion(b: Extract<BloqueAcademico, { tipo: 'distribucion' }>): (Table | Paragraph)[] {
  const presentes = ORDEN_NIVELES_CANONICOS.filter((n) => b.distribucion[n] > 0)
  const total = presentes.reduce((s, n) => s + b.distribucion[n], 0)
  const anchos = presentes.map((n) => Math.max(1, Math.round((b.distribucion[n] / total) * ANCHO_UTIL)))
  const barra = new Table({
    layout: TableLayoutType.FIXED,
    width: { size: ANCHO_UTIL, type: WidthType.DXA },
    columnWidths: anchos,
    borders: { top: sinBorde, bottom: sinBorde, left: sinBorde, right: sinBorde, insideHorizontal: sinBorde, insideVertical: sinBorde },
    rows: [new TableRow({ cantSplit: true, height: { value: tw(8), rule: 'exact' }, children: presentes.map((n, k) => new TableCell({ width: { size: anchos[k], type: WidthType.DXA }, shading: { type: ShadingType.CLEAR, color: 'auto', fill: NIVEL_DOCUMENTO[n].barra }, children: [new Paragraph({ children: [], keepNext: true, spacing: { before: 0, after: 0, line: 160 } })] })) })],
  })
  const leyenda = new Paragraph({
    spacing: esp({ antes: 3, despues: 6 }),
    children: presentes.flatMap((n, k) => [
      new TextRun({ text: '■ ', color: NIVEL_DOCUMENTO[n].barra, size: tam(9), font: FUENTE }),
      run({ texto: `${b.distribucion[n]} ${ETIQUETA_NIVEL_CANONICO[n]}${k < presentes.length - 1 ? '     ' : ''}`, color: HEX.suave, tamano: 8.5 }),
    ]),
  })
  return [barra, leyenda]
}

function cifras(b: Extract<BloqueAcademico, { tipo: 'cifras' }>): Table {
  const ancho = Math.round(ANCHO_UTIL / b.items.length)
  return new Table({
    layout: TableLayoutType.FIXED,
    width: { size: ANCHO_UTIL, type: WidthType.DXA },
    columnWidths: b.items.map(() => ancho),
    borders: { top: bordeFino, bottom: bordeFino, left: bordeFino, right: bordeFino, insideHorizontal: bordeFino, insideVertical: bordeFino },
    rows: [new TableRow({ cantSplit: true, children: b.items.map((it) => new TableCell({
      width: { size: ancho, type: WidthType.DXA },
      shading: { type: ShadingType.CLEAR, color: 'auto', fill: HEX.fondoPanel },
      margins: { top: tw(4), bottom: tw(4), left: tw(2), right: tw(2) },
      children: [
        new Paragraph({ alignment: AlignmentType.CENTER, spacing: { after: 0 }, keepNext: true, children: [run({ texto: it.valor, negrita: true, color: HEX.titulo, tamano: 14 })] }),
        new Paragraph({ alignment: AlignmentType.CENTER, spacing: { after: 0 }, children: [run({ texto: it.etiqueta.toUpperCase(), negrita: true, color: HEX.tenue, tamano: 6.5 })] }),
      ],
    })) })],
  })
}

export function construirWordAcademico(doc: DocumentoAcademico, enc: EncabezadoDocumento): Document {
  const docente = real(enc.docente, 'Docente')
  const cuerpo: (Paragraph | Table)[] = []
  const espacioTras = () => cuerpo.push(new Paragraph({ children: [], spacing: { before: 0, after: 0, line: 120 } }))
  doc.bloques.forEach((b, i) => {
    const sig = doc.bloques[i + 1]
    switch (b.tipo) {
      case 'titulo':
        cuerpo.push(parrafo([{ texto: b.texto, negrita: true, color: HEX.titulo, tamano: TIPOGRAFIA.titulo }], { espacio: { antes: 4, despues: b.subtitulo ? 1 : 8 }, centrado: true, unir: true }))
        if (b.subtitulo) cuerpo.push(parrafo([{ texto: b.subtitulo, color: HEX.suave, tamano: 10.5 }], { espacio: { antes: 0, despues: 8 }, centrado: true, unir: true }))
        break
      case 'panel': cuerpo.push(panelWord(b.datos)); espacioTras(); break
      case 'seccion': cuerpo.push(parrafo([{ texto: b.texto.toUpperCase(), negrita: true, color: HEX.acento, tamano: TIPOGRAFIA.seccion }], { espacio: ESPACIOS.seccion, unir: true, bordeInferior: true })); break
      case 'subseccion': cuerpo.push(parrafo([{ texto: b.texto, negrita: true, color: HEX.titulo, tamano: 11 }, ...(b.detalle ? [{ texto: ` · ${b.detalle}`, color: HEX.tenue, tamano: 9 }] : [])], { espacio: { antes: 10, despues: 3 }, unir: true })); break
      case 'proyecto':
        // Con su tabla, el título va dentro de ella (encabezado repetido).
        if (sig?.tipo === 'tabla') break
        cuerpo.push(parrafo([{ texto: b.nombre, negrita: true, color: HEX.titulo, tamano: TIPOGRAFIA.cuerpo }], { espacio: { antes: 2, despues: 0 }, unir: true }))
        cuerpo.push(parrafo([{ texto: b.detalle, color: HEX.tenue, tamano: TIPOGRAFIA.nota }], { espacio: { antes: 0, despues: 3 }, unir: true }))
        break
      case 'parrafo': cuerpo.push(parrafo([{ texto: b.texto, color: HEX.titulo, tamano: TIPOGRAFIA.cuerpo }], { espacio: ESPACIOS.parrafo, unir: sig?.tipo === 'tabla' })); break
      case 'nota': cuerpo.push(parrafo([{ texto: b.texto, cursiva: true, color: HEX.suave, tamano: TIPOGRAFIA.nota }], { espacio: ESPACIOS.nota, unir: sig?.tipo === 'proyecto' })); break
      case 'lista': for (const it of b.items) cuerpo.push(parrafo([{ texto: it, tamano: TIPOGRAFIA.cuerpo }], { espacio: ESPACIOS.item, vineta: true, sinPartir: true })); break
      case 'pendiente':
        cuerpo.push(new Paragraph({
          spacing: esp(ESPACIOS.evaluacion), keepLines: true, widowControl: true,
          border: { top: { style: BorderStyle.DASHED, size: 4, color: HEX.borde, space: 4 }, bottom: { style: BorderStyle.DASHED, size: 4, color: HEX.borde, space: 4 }, left: { style: BorderStyle.DASHED, size: 4, color: HEX.borde, space: 6 }, right: { style: BorderStyle.DASHED, size: 4, color: HEX.borde, space: 6 } },
          children: [run({ texto: b.texto, cursiva: true, color: HEX.tenue, tamano: TIPOGRAFIA.nota })],
        }))
        break
      case 'cifras': cuerpo.push(cifras(b)); espacioTras(); break
      case 'distribucion': cuerpo.push(...distribucion(b)); break
      case 'tabla': cuerpo.push(tabla(b, doc.bloques[i - 1]?.tipo === 'proyecto' ? (doc.bloques[i - 1] as Extract<BloqueAcademico, { tipo: 'proyecto' }>) : undefined)); espacioTras(); break
      case 'firma':
        cuerpo.push(
          new Paragraph({ alignment: AlignmentType.CENTER, spacing: { before: tw(ESPACIOS.firma.antes), after: 0 }, keepNext: true, keepLines: true, children: [run({ texto: '______________________________', color: HEX.tenue, tamano: 10 })] }),
          ...(docente ? [new Paragraph({ alignment: AlignmentType.CENTER, spacing: { before: tw(2), after: 0 }, keepNext: true, children: [run({ texto: docente, negrita: true, tamano: 10 })] })] : []),
          new Paragraph({ alignment: AlignmentType.CENTER, spacing: { after: 0 }, children: [run({ texto: 'Docente de grupo', color: HEX.suave, tamano: 10 })] }),
        )
        break
    }
  })
  return documentoWord(enc, { etiquetaCompacta: doc.etiqueta, etiquetaPie: doc.etiqueta, cuerpo })
}
