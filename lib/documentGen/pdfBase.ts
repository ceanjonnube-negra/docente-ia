// lib/documentGen/pdfBase.ts
//
// Base compartida del motor editorial PDF (planeaciones, fichas y
// reportes): página, fuentes estándar, dibujo de texto, panel de datos,
// encabezado institucional (completo en la primera página, compacto en las
// demás) y pie con numeración. Datos institucionales: solo los reales.
// Extraída sin cambios de pdfPlaneacion.ts (Hito 4b) para que todos los
// documentos compartan exactamente la misma identidad visual.

import { PDFDocument, PDFFont, PDFPage, PDFString, StandardFonts, rgb } from 'pdf-lib'
import { envolver, type Fuente, type Medidor, type Token } from './paginacion'
import { COLORES, TIPOGRAFIA, type ColorRGB } from './estiloDocumento'
import { anchoTextoPdf, dibujarTextoPdf, type FuentesTexto } from './textoPdf'
import { lineasDelEncabezado, type EncabezadoDocumento } from './encabezadoDocumento'

export const ANCHO = 612
export const ALTO = 792
export const MARGEN_X = 56
export const MARGEN_SUP = 50
export const MARGEN_INF = 58
export const ANCHO_UTIL = ANCHO - MARGEN_X * 2
export const PANEL_RELLENO = 10
export const PANEL_COLUMNAS = 20
export const PANEL_FILAS = 6

export type Panel = { filas: { etiqueta: string; valor: Token[][]; ancho: number }[][]; altos: number[]; alturaValor: number; alturaEtiqueta: number; alto: number }

// Las flechas se escriben con ASCII (p. ej. «causa -> efecto»), formato ya
// aprobado. El resto del texto (subíndices, superíndices, símbolos) lo dibuja
// dibujarTextoPdf con fidelidad (ver textoPdf.ts).
export const paraPdf = (t: string) => t.replace(/[→⇒]/g, '->').replace(/[←⇐]/g, '<-').replace(/[↔⇔]/g, '<->')
export const color = (c: ColorRGB) => rgb(c[0], c[1], c[2])
export const TONOS: Record<string, ColorRGB> = { acento: COLORES.acento, suave: COLORES.suave, tenue: COLORES.tenue, titulo: COLORES.titulo, enlace: [0.114, 0.306, 0.847] }

// Datos del encabezado que existen de verdad (prepararEncabezado usa
// "Escuela" y "Docente" cuando el perfil no los tiene: aquí se omiten).
export function real(valor: string | null | undefined, marcador?: string): string | null {
  const v = (valor ?? '').trim()
  return v && v !== marcador ? v : null
}

// sinKerning: medir glifo por glifo (como dibuja drawText). widthOfTextAtSize
// aplica kerning y drawText no: con kerning, palabras con pares ajustados
// (p. ej. «PROYECTOS») quedan encimadas al espacio siguiente. Las
// planeaciones conservan su medida original (formato aprobado).
export async function crearLienzoPdf(enc: EncabezadoDocumento, opciones: { sinKerning?: boolean } = {}) {
  const pdf = await PDFDocument.create()
  const fuentes: Record<Fuente, PDFFont> = {
    regular: await pdf.embedFont(StandardFonts.Helvetica),
    negrita: await pdf.embedFont(StandardFonts.HelveticaBold),
    cursiva: await pdf.embedFont(StandardFonts.HelveticaOblique),
  }
  const textoFuentes: FuentesTexto = { simbolo: await pdf.embedFont(StandardFonts.Symbol) }
  const medir: Medidor = (t, f, tam) => anchoTextoPdf(paraPdf(t), fuentes[f], textoFuentes, tam, opciones)
  // Texto con la misma medida que medir (subíndices y símbolos incluidos).
  const dibujarTexto = (pg: PDFPage, texto: string, o: { x: number; y: number; size: number; fuente: Fuente; color: ReturnType<typeof rgb> }) =>
    dibujarTextoPdf(pg, paraPdf(texto), { x: o.x, y: o.y, size: o.size, font: fuentes[o.fuente], color: o.color, fuentes: textoFuentes, sinKerning: opciones.sinKerning })
  const linea = (tam: number) => tam * TIPOGRAFIA.interlineado // encabezado y pie (fijos)
  const escuela = real(enc.escuela, 'Escuela')
  const docente = real(enc.docente, 'Docente')
  const grado = real(enc.grado)
  const grupo = real(enc.grupo)

  // Panel de datos generales: etiqueta pequeña en versalitas sobre su
  // valor; dos datos breves comparten fila, uno largo ocupa el ancho.
  const componerPanel = (datos: { etiqueta: string; valor: string }[], interlineado: number): Panel => {
    const anchoInterior = ANCHO_UTIL - PANEL_RELLENO * 2
    const anchoMitad = (anchoInterior - PANEL_COLUMNAS) / 2
    const lv = TIPOGRAFIA.datoValor * interlineado
    const le = TIPOGRAFIA.datoEtiqueta * 1.5
    const celda = (d: { etiqueta: string; valor: string }, ancho: number) => ({ etiqueta: d.etiqueta.toUpperCase(), valor: envolver([{ texto: d.valor, fuente: 'regular' }], ancho, medir, TIPOGRAFIA.datoValor), ancho })
    const breve = (d: { etiqueta: string; valor: string }) => envolver([{ texto: d.valor, fuente: 'regular' }], anchoMitad, medir, TIPOGRAFIA.datoValor).length === 1
    const filas: Panel['filas'] = []
    for (let i = 0; i < datos.length; i++) {
      if (breve(datos[i]) && datos[i + 1] && breve(datos[i + 1])) { filas.push([celda(datos[i], anchoMitad), celda(datos[i + 1], anchoMitad)]); i++ }
      else filas.push([celda(datos[i], anchoInterior)])
    }
    const altos = filas.map((f) => le + Math.max(...f.map((c) => c.valor.length)) * lv)
    return { filas, altos, alturaValor: lv, alturaEtiqueta: le, alto: PANEL_RELLENO * 2 + altos.reduce((a, x) => a + x, 0) + PANEL_FILAS * (filas.length - 1) }
  }

  const lineasEscuela = lineasDelEncabezado(enc).datos
  // Datos largos (p. ej. el nombre oficial de la escuela) se reparten en
  // varias líneas centradas en lugar de salirse de la página; con datos
  // normales es una sola línea, como siempre.
  const partir = (texto: string, fuente: Fuente, tam: number) => (medir(texto, fuente, tam) <= ANCHO_UTIL ? [texto] : envolver([{ texto, fuente }], ANCHO_UTIL, medir, tam).map((ln) => ln.map((t) => t.texto).join(' ')))
  const lineasNombreEscuela = escuela ? partir(escuela, 'negrita', TIPOGRAFIA.escuela) : []
  const lineasDatosEscuela = lineasEscuela.flatMap((l) => partir(l, 'regular', TIPOGRAFIA.datosEscuela))
  const altoEncabezadoCompleto = lineasNombreEscuela.length * linea(TIPOGRAFIA.escuela) + lineasDatosEscuela.length * linea(TIPOGRAFIA.datosEscuela) + 16
  const altoEncabezadoCompacto = linea(TIPOGRAFIA.encabezadoCompacto) + 14
  const altoContenido = ALTO - MARGEN_SUP - MARGEN_INF
  const altoUtil = (p: number) => altoContenido - (p === 0 ? altoEncabezadoCompleto : altoEncabezadoCompacto)

  const dibujarTokens = (pg: PDFPage, tokens: Token[], x: number, yBase: number, tam: number) => {
    let cx = x
    tokens.forEach((t, i) => {
      if (i > 0) cx += medir(' ', t.fuente, tam)
      const tono = t.url ? 'enlace' : t.tono
      dibujarTexto(pg, t.texto, { x: cx, y: yBase, size: tam, fuente: t.fuente, color: color(tono ? TONOS[tono] ?? COLORES.texto : COLORES.texto) })
      const w = medir(t.texto, t.fuente, tam)
      // Enlace clicable: subrayado y anotación URI sobre el token.
      if (t.url) {
        pg.drawLine({ start: { x: cx, y: yBase - 1.5 }, end: { x: cx + w, y: yBase - 1.5 }, thickness: 0.5, color: color(TONOS.enlace) })
        pg.node.addAnnot(pdf.context.register(pdf.context.obj({ Type: 'Annot', Subtype: 'Link', Rect: [cx, yBase - 3, cx + w, yBase + tam], Border: [0, 0, 0], A: { Type: 'Action', S: 'URI', URI: PDFString.of(t.url) } })))
      }
      cx += w
    })
  }
  const anchoTokens = (tokens: Token[], tam: number) => tokens.reduce((w, t, i) => w + (i ? medir(' ', t.fuente, tam) : 0) + medir(t.texto, t.fuente, tam), 0)
  const centrado = (pg: PDFPage, texto: string, fuente: Fuente, tam: number, y: number, c: ColorRGB) => {
    dibujarTexto(pg, texto, { x: (ANCHO - medir(texto, fuente, tam)) / 2, y, size: tam, fuente, color: color(c) })
  }

  // Encabezado de la página p; devuelve el tope desde el que se dibuja el contenido.
  const dibujarEncabezado = (pg: PDFPage, p: number, derecha: string): number => {
    let tope = ALTO - MARGEN_SUP
    if (p === 0) {
      for (const l of lineasNombreEscuela) { centrado(pg, l, 'negrita', TIPOGRAFIA.escuela, tope - TIPOGRAFIA.escuela, COLORES.titulo); tope -= linea(TIPOGRAFIA.escuela) }
      for (const l of lineasDatosEscuela) { centrado(pg, l, 'regular', TIPOGRAFIA.datosEscuela, tope - TIPOGRAFIA.datosEscuela, COLORES.suave); tope -= linea(TIPOGRAFIA.datosEscuela) }
      tope -= 6
      pg.drawLine({ start: { x: MARGEN_X, y: tope }, end: { x: ANCHO - MARGEN_X, y: tope }, thickness: 1.2, color: color(COLORES.acento) })
      tope -= 10
    } else {
      // Encabezado compacto: si el texto izquierdo no cabe junto a la etiqueta
      // derecha, se recorta con «…» (nunca se encima).
      const disponible = ANCHO_UTIL - medir(derecha, 'regular', TIPOGRAFIA.encabezadoCompacto) - 16
      let izquierda = [escuela, [grado, grupo].filter(Boolean).join(' ')].filter(Boolean).join('  ·  ')
      if (medir(izquierda, 'regular', TIPOGRAFIA.encabezadoCompacto) > disponible) {
        const sufijo = [grado, grupo].filter(Boolean).join(' ')
        const fin = sufijo ? `…  ·  ${sufijo}` : '…'
        let base = escuela ?? ''
        while (base && medir(`${base}${fin}`, 'regular', TIPOGRAFIA.encabezadoCompacto) > disponible) base = base.slice(0, -1).trimEnd()
        izquierda = `${base}${fin}`
      }
      if (izquierda) dibujarTokens(pg, [{ texto: izquierda, fuente: 'regular', tono: 'tenue' }], MARGEN_X, tope - TIPOGRAFIA.encabezadoCompacto, TIPOGRAFIA.encabezadoCompacto)
      dibujarTokens(pg, [{ texto: derecha, fuente: 'regular', tono: 'tenue' }], ANCHO - MARGEN_X - medir(derecha, 'regular', TIPOGRAFIA.encabezadoCompacto), tope - TIPOGRAFIA.encabezadoCompacto, TIPOGRAFIA.encabezadoCompacto)
      tope -= linea(TIPOGRAFIA.encabezadoCompacto) + 4
      pg.drawLine({ start: { x: MARGEN_X, y: tope }, end: { x: ANCHO - MARGEN_X, y: tope }, thickness: 0.5, color: color(COLORES.borde) })
      tope -= 10
    }
    return tope
  }

  const dibujarPanel = (pg: PDFPage, pn: Panel, yArriba: number) => {
    pg.drawRectangle({ x: MARGEN_X, y: yArriba - pn.alto, width: ANCHO_UTIL, height: pn.alto, color: color(COLORES.fondoPanel), borderColor: color(COLORES.borde), borderWidth: 0.6 })
    pg.drawRectangle({ x: MARGEN_X, y: yArriba - pn.alto, width: 2.5, height: pn.alto, color: color(COLORES.acento) })
    let yf = yArriba - PANEL_RELLENO
    pn.filas.forEach((fila, k) => {
      let xc = MARGEN_X + PANEL_RELLENO
      for (const c of fila) {
        dibujarTokens(pg, [{ texto: c.etiqueta, fuente: 'negrita', tono: 'acento' }], xc, yf - TIPOGRAFIA.datoEtiqueta, TIPOGRAFIA.datoEtiqueta)
        c.valor.forEach((ln, j) => dibujarTokens(pg, ln.map((t) => ({ ...t, tono: 'titulo' })), xc, yf - pn.alturaEtiqueta - j * pn.alturaValor - TIPOGRAFIA.datoValor, TIPOGRAFIA.datoValor))
        xc += c.ancho + PANEL_COLUMNAS
      }
      yf -= pn.altos[k] + PANEL_FILAS
    })
  }

  // Pie: etiqueta del documento y «Página X de Y».
  const dibujarPie = (pg: PDFPage, p: number, total: number, izquierda: string) => {
    const yPie = MARGEN_INF - 30
    pg.drawLine({ start: { x: MARGEN_X, y: yPie + 12 }, end: { x: ANCHO - MARGEN_X, y: yPie + 12 }, thickness: 0.5, color: color(COLORES.borde) })
    dibujarTokens(pg, [{ texto: izquierda, fuente: 'regular', tono: 'tenue' }], MARGEN_X, yPie, TIPOGRAFIA.pie)
    const numero = `Página ${p + 1} de ${total}`
    dibujarTokens(pg, [{ texto: numero, fuente: 'regular', tono: 'tenue' }], ANCHO - MARGEN_X - medir(numero, 'regular', TIPOGRAFIA.pie), yPie, TIPOGRAFIA.pie)
  }

  return { pdf, fuentes, medir, dibujarTexto, linea, escuela, docente, grado, grupo, componerPanel, altoUtil, dibujarTokens, anchoTokens, dibujarEncabezado, dibujarPanel, dibujarPie }
}
