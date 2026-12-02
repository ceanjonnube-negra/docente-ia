// lib/documentGen/pdfAcademico.ts
//
// Hito 4b — PDF de fichas descriptivas y reportes de evaluación con el MISMO
// motor editorial de las planeaciones: base compartida (pdfBase.ts:
// encabezado, pie, panel, tipografía), paginación por bloques con
// compactación (paginacion.ts) y estilo compartido (estiloDocumento.ts).
// Solo dibuja la maqueta (maquetaAcademica.ts): nunca agrega contenido.

import { rgb, type PDFPage } from 'pdf-lib'
import { envolver, paginarCompacto, type Caja, type Fragmento, type Token } from './paginacion'
import { COLORES, ESPACIOS, NIVELES_COMPACTACION, NIVEL_DOCUMENTO, TIPOGRAFIA, type NivelCompactacion } from './estiloDocumento'
import { ALTO, ANCHO, ANCHO_UTIL, MARGEN_X, color, crearLienzoPdf, paraPdf, type Panel } from './pdfBase'
import { ETIQUETA_NIVEL_CANONICO, ORDEN_NIVELES_CANONICOS, type NivelTextoCanonico } from '../seguimiento/conversionCalificacion'
import type { BloqueAcademico, Celda, ColumnaTabla, DocumentoAcademico } from './maquetaAcademica'
import type { EncabezadoDocumento } from './encabezadoDocumento'

const hexRgb = (h: string) => rgb(parseInt(h.slice(0, 2), 16) / 255, parseInt(h.slice(2, 4), 16) / 255, parseInt(h.slice(4, 6), 16) / 255)
const RELLENO_CELDA = 4
const TAM_TABLA = 9
const TAM_ENCABEZADO_TABLA = 7.5
// Un proyecto con su tabla baja completo a la página siguiente, salvo que
// eso deje libre al menos esta fracción de la página: entonces la tabla
// continúa (filas enteras, encabezado repetido, ≥2 filas por lado).
const HUECO_MAXIMO = 0.3

type CeldaDibujo = { lineas: Token[][]; celda: Celda }
type ContextoTabla = { nombre: Token[][]; detalle: Token[][]; alto: number; lineaNombre: number; lineaDetalle: number }
const TAM_CIFRA_ETIQUETA = 6.5
type Meta =
  | { tipo: 'texto'; tamano: number; sangria: number; centrado?: boolean; vineta?: boolean; reglaInferior?: boolean; pendiente?: boolean }
  | { tipo: 'panel'; panel: Panel }
  | { tipo: 'distribucion'; distribucion: Record<NivelTextoCanonico, number>; leyenda: { nivel: NivelTextoCanonico; texto: string; x: number; linea: number }[]; altoBarra: number }
  | { tipo: 'cifras'; items: { valor: string; etiqueta: string }[]; etiquetas: Token[][][]; alto: number }
  | { tipo: 'encabezado_tabla'; columnas: ColumnaTabla[] }
  // contexto: título del proyecto que se repite con el encabezado de la tabla
  // cuando continúa en otra página (mismo dibujo que en la primera).
  | { tipo: 'fila'; columnas: ColumnaTabla[]; celdas: CeldaDibujo[]; lineaAlto: number; zebra: boolean; contexto?: ContextoTabla }
  | { tipo: 'firma' }

export type ResultadoPdfAcademico = { bytes: Uint8Array; paginas: Fragmento<Meta>[][]; nivel: NivelCompactacion }

export async function generarPdfAcademico(doc: DocumentoAcademico, enc: EncabezadoDocumento): Promise<ResultadoPdfAcademico> {
  const { pdf, fuentes, medir, componerPanel, altoUtil, dibujarTokens, anchoTokens, dibujarEncabezado, dibujarPanel, dibujarPie, docente } = await crearLienzoPdf(enc, { sinKerning: true })

  const construirCajas = (nivel: NivelCompactacion): Caja<Meta>[] => {
    const linea = (tam: number) => tam * nivel.interlineado
    const e = (x: { antes: number; despues: number }) => ({ antes: x.antes * nivel.espacios, despues: x.despues * nivel.espacios })
    const cajas: Caja<Meta>[] = []
    let grupo = 0
    let grupoActivo: number | undefined
    const texto = (tokens: Token[], meta: Extract<Meta, { tipo: 'texto' }>, o: { antes: number; despues: number; unir?: boolean; indivisible?: boolean; ancho?: number }) => {
      cajas.push({ lineas: envolver(tokens, o.ancho ?? ANCHO_UTIL - meta.sangria, medir, meta.tamano), interlineado: linea(meta.tamano), antes: o.antes, despues: o.despues, unirConSiguiente: !!o.unir, indivisible: !!o.indivisible, grupo: grupoActivo, meta })
    }
    const fija = (alto: number, meta: Meta, o: { antes: number; despues: number; unir?: boolean }) => cajas.push({ lineas: [[]], interlineado: alto, antes: o.antes, despues: o.despues, unirConSiguiente: !!o.unir, indivisible: true, grupo: grupoActivo, meta })

    const tabla = (b: Extract<BloqueAcademico, { tipo: 'tabla' }>, proyecto?: Extract<BloqueAcademico, { tipo: 'proyecto' }>) => {
      const anchos = b.columnas.map((c) => c.ancho * ANCHO_UTIL)
      const altoEnc = Math.max(...b.columnas.map((c, k) => envolver([{ texto: c.titulo.toUpperCase(), fuente: 'negrita' }], anchos[k] - RELLENO_CELDA * 2, medir, TAM_ENCABEZADO_TABLA).length)) * TAM_ENCABEZADO_TABLA * 1.35 + RELLENO_CELDA * 2
      // Proyecto de la tabla: se repite sobre el encabezado si continúa.
      const contexto: ContextoTabla | undefined = proyecto ? (() => {
        const nombre = envolver([{ texto: proyecto.nombre, fuente: 'negrita', tono: 'titulo' }], ANCHO_UTIL, medir, TIPOGRAFIA.cuerpo)
        const detalle = envolver([{ texto: proyecto.detalle, fuente: 'regular', tono: 'tenue' }], ANCHO_UTIL, medir, TIPOGRAFIA.nota)
        return { nombre, detalle, lineaNombre: linea(TIPOGRAFIA.cuerpo), lineaDetalle: linea(TIPOGRAFIA.nota), alto: nombre.length * linea(TIPOGRAFIA.cuerpo) + detalle.length * linea(TIPOGRAFIA.nota) + 6 }
      })() : undefined
      fija(altoEnc, { tipo: 'encabezado_tabla', columnas: b.columnas }, { antes: 4, despues: 0, unir: true })
      const lineaAlto = linea(TAM_TABLA)
      const n = b.filas.length
      b.filas.forEach((fila, r) => {
        const celdas = fila.map((c, k) => ({ celda: c, lineas: envolver([{ texto: c.texto, fuente: c.negrita ? 'negrita' : 'regular' }], anchos[k] - RELLENO_CELDA * 2 - (c.nivel ? 8 : 0), medir, TAM_TABLA) }))
        const alto = Math.max(...celdas.map((c) => c.lineas.length)) * lineaAlto + RELLENO_CELDA * 2
        // Si la tabla llega a continuar en otra página: nunca una fila sola
        // (la primera va con la segunda; la penúltima con la última).
        const unir = n > 1 && (r === 0 || r === n - 2)
        cajas.push({ lineas: [[]], interlineado: alto, antes: 0, despues: 0, unirConSiguiente: unir, indivisible: true, grupo: grupoActivo, encabezadoRepetido: altoEnc + (contexto?.alto ?? 0), meta: { tipo: 'fila', columnas: b.columnas, celdas, lineaAlto, zebra: r % 2 === 1, ...(contexto ? { contexto } : {}) } })
      })
      const ultima = cajas[cajas.length - 1]
      ultima.despues = 6 * nivel.espacios
    }

    // Un proyecto (párrafo + su tabla) se mantiene junto si cabe en una
    // página, junto con los títulos (sección, campo) que lo preceden
    // inmediatamente: así ningún título queda solo al pie.
    const grupoDe = new Map<number, number>()
    doc.bloques.forEach((b, k) => {
      if (b.tipo !== 'proyecto' || doc.bloques[k + 1]?.tipo !== 'tabla') return
      const id = ++grupo
      let j = k
      const titulo = (x: number) => doc.bloques[x]?.tipo === 'seccion' || doc.bloques[x]?.tipo === 'subseccion'
      // La nota aclaratoria justo antes del proyecto (p. ej. «Proyectos que
      // integran varios campos») y los títulos que la preceden van con él.
      if (doc.bloques[k - 1]?.tipo === 'nota' && titulo(k - 2)) j--
      while (j > 0 && titulo(j - 1)) j--
      for (let x = j; x <= k + 1; x++) grupoDe.set(x, id)
    })
    doc.bloques.forEach((b, i) => {
      const sig = doc.bloques[i + 1]
      grupoActivo = grupoDe.get(i)
      switch (b.tipo) {
        case 'titulo':
          texto([{ texto: b.texto, fuente: 'negrita', tono: 'titulo' }], { tipo: 'texto', tamano: TIPOGRAFIA.titulo, sangria: 0, centrado: true }, { antes: 4, despues: b.subtitulo ? 1 : 8, unir: true })
          if (b.subtitulo) texto([{ texto: b.subtitulo, fuente: 'regular', tono: 'suave' }], { tipo: 'texto', tamano: 10.5, sangria: 0, centrado: true }, { antes: 0, despues: 8, unir: true })
          break
        case 'panel': {
          const panel = componerPanel(b.datos, nivel.interlineado)
          fija(panel.alto, { tipo: 'panel', panel }, e(ESPACIOS.panel))
          break
        }
        case 'seccion':
          texto([{ texto: b.texto.toUpperCase(), fuente: 'negrita', tono: 'acento' }], { tipo: 'texto', tamano: TIPOGRAFIA.seccion, sangria: 0, reglaInferior: true }, { ...e(ESPACIOS.seccion), unir: true })
          break
        case 'subseccion':
          texto([{ texto: b.texto, fuente: 'negrita', tono: 'titulo' }, ...(b.detalle ? [{ texto: `· ${b.detalle}`, fuente: 'regular' as const, tono: 'tenue' }] : [])], { tipo: 'texto', tamano: 11, sangria: 0 }, { antes: 10 * nivel.espacios, despues: 3 * nivel.espacios, unir: true })
          break
        case 'parrafo':
          texto([{ texto: b.texto, fuente: 'regular', tono: 'titulo' }], { tipo: 'texto', tamano: TIPOGRAFIA.cuerpo, sangria: 0 }, { ...e(ESPACIOS.parrafo), unir: sig?.tipo === 'tabla' })
          break
        case 'proyecto':
          texto([{ texto: b.nombre, fuente: 'negrita', tono: 'titulo' }], { tipo: 'texto', tamano: TIPOGRAFIA.cuerpo, sangria: 0 }, { antes: 2, despues: 0, unir: true })
          texto([{ texto: b.detalle, fuente: 'regular', tono: 'tenue' }], { tipo: 'texto', tamano: TIPOGRAFIA.nota, sangria: 0 }, { antes: 0, despues: 2, unir: true })
          break
        case 'nota':
          texto([{ texto: b.texto, fuente: 'cursiva', tono: 'suave' }], { tipo: 'texto', tamano: TIPOGRAFIA.nota, sangria: 0 }, { ...e(ESPACIOS.nota), unir: sig?.tipo === 'proyecto' })
          break
        case 'lista':
          for (const it of b.items) texto([{ texto: it, fuente: 'regular' }], { tipo: 'texto', tamano: TIPOGRAFIA.cuerpo, sangria: 12, vineta: true }, { ...e(ESPACIOS.item), indivisible: true })
          break
        case 'pendiente':
          texto([{ texto: b.texto, fuente: 'cursiva', tono: 'tenue' }], { tipo: 'texto', tamano: TIPOGRAFIA.nota, sangria: 10, pendiente: true }, { ...e(ESPACIOS.evaluacion), indivisible: true, ancho: ANCHO_UTIL - 20 })
          break
        case 'cifras': {
          // Etiquetas que no caben en su recuadro pasan a dos líneas (mismo tamaño).
          const w = (ANCHO_UTIL - 6 * (b.items.length - 1)) / b.items.length
          const etiquetas = b.items.map((it) => envolver([{ texto: it.etiqueta.toUpperCase(), fuente: 'negrita', tono: 'tenue' }], w - 8, medir, TAM_CIFRA_ETIQUETA))
          const alto = 40 + (Math.max(...etiquetas.map((l) => l.length)) - 1) * 8
          fija(alto, { tipo: 'cifras', items: b.items, etiquetas, alto }, { antes: 4, despues: 6 })
          break
        }
        case 'distribucion': {
          const leyenda: { nivel: NivelTextoCanonico; texto: string; x: number; linea: number }[] = []
          let x = 0
          let fila = 0
          for (const n of ORDEN_NIVELES_CANONICOS.filter((k) => b.distribucion[k] > 0)) {
            const t = `${b.distribucion[n]} ${ETIQUETA_NIVEL_CANONICO[n]}`
            const w = 9 + medir(t, 'regular', 8.5) + 14
            if (x + w > ANCHO_UTIL && x > 0) { fila++; x = 0 }
            leyenda.push({ nivel: n, texto: t, x, linea: fila })
            x += w
          }
          fija(8 + 8 + (fila + 1) * 12, { tipo: 'distribucion', distribucion: b.distribucion, leyenda, altoBarra: 8 }, { antes: 4, despues: 8 })
          break
        }
        case 'tabla':
          tabla(b, doc.bloques[i - 1]?.tipo === 'proyecto' ? (doc.bloques[i - 1] as Extract<BloqueAcademico, { tipo: 'proyecto' }>) : undefined)
          break
        case 'firma':
          if (cajas.length) cajas[cajas.length - 1].unirConSiguiente = true
          cajas.push({ lineas: [[{ texto: '______________________________', fuente: 'regular', tono: 'tenue' }], ...(docente ? [[{ texto: docente, fuente: 'negrita' as const }]] : []), [{ texto: 'Docente de grupo', fuente: 'regular', tono: 'suave' }]], interlineado: linea(10), antes: e(ESPACIOS.firma).antes, despues: 0, unirConSiguiente: false, indivisible: true, meta: { tipo: 'firma' } })
          break
      }
    })
    // El espacio posterior de un bloque unido pasa a ser el espacio previo
    // del siguiente: así la reserva del paginador es exacta y ningún título
    // queda solo al pie por unos puntos (al inicio de página se omite).
    for (let k = 0; k < cajas.length - 1; k++) {
      if (cajas[k].unirConSiguiente && cajas[k].despues > 0) { cajas[k + 1].antes += cajas[k].despues; cajas[k].despues = 0 }
    }
    for (const c of cajas) if (c.grupo !== undefined) c.grupoHuecoMaximo = HUECO_MAXIMO
    return cajas
  }

  const { paginas, nivel } = paginarCompacto(NIVELES_COMPACTACION, construirCajas, altoUtil)

  const encabezadoTabla = (pg: PDFPage, columnas: ColumnaTabla[], yArriba: number, alto: number) => {
    pg.drawRectangle({ x: MARGEN_X, y: yArriba - alto, width: ANCHO_UTIL, height: alto, color: color(COLORES.fondoEvaluacion) })
    let x = MARGEN_X
    for (const c of columnas) {
      const w = c.ancho * ANCHO_UTIL
      const lineas = envolver([{ texto: c.titulo.toUpperCase(), fuente: 'negrita', tono: 'suave' }], w - RELLENO_CELDA * 2, medir, TAM_ENCABEZADO_TABLA)
      lineas.forEach((ln, j) => {
        const xt = c.centrada ? x + (w - anchoTokens(ln, TAM_ENCABEZADO_TABLA)) / 2 : x + RELLENO_CELDA
        dibujarTokens(pg, ln, xt, yArriba - RELLENO_CELDA - TAM_ENCABEZADO_TABLA - j * TAM_ENCABEZADO_TABLA * 1.35, TAM_ENCABEZADO_TABLA)
      })
      x += w
    }
    pg.drawLine({ start: { x: MARGEN_X, y: yArriba - alto }, end: { x: ANCHO - MARGEN_X, y: yArriba - alto }, thickness: 0.6, color: color(COLORES.borde) })
  }

  const total = paginas.length
  paginas.forEach((fragmentos, p) => {
    const pg = pdf.addPage([ANCHO, ALTO])
    const tope = dibujarEncabezado(pg, p, doc.etiqueta)
    for (const f of fragmentos) {
      const m = f.caja.meta
      const yArriba = tope - f.y
      if (f.conEncabezado && m.tipo === 'fila') {
        // Continuación: el proyecto (si lo hay) y el encabezado de la tabla.
        let y = tope
        if (m.contexto) {
          m.contexto.nombre.forEach((ln) => { dibujarTokens(pg, ln, MARGEN_X, y - TIPOGRAFIA.cuerpo, TIPOGRAFIA.cuerpo); y -= m.contexto!.lineaNombre })
          m.contexto.detalle.forEach((ln) => { dibujarTokens(pg, ln, MARGEN_X, y - TIPOGRAFIA.nota, TIPOGRAFIA.nota); y -= m.contexto!.lineaDetalle })
          y -= 6
        }
        encabezadoTabla(pg, m.columnas, y, f.caja.encabezadoRepetido! - (m.contexto?.alto ?? 0))
      }
      switch (m.tipo) {
        case 'panel': dibujarPanel(pg, m.panel, yArriba); break
        case 'encabezado_tabla': encabezadoTabla(pg, m.columnas, yArriba, f.alto); break
        case 'fila': {
          if (m.zebra) pg.drawRectangle({ x: MARGEN_X, y: yArriba - f.alto, width: ANCHO_UTIL, height: f.alto, color: color(COLORES.fondoPanel) })
          let x = MARGEN_X
          m.celdas.forEach((c, k) => {
            const w = m.columnas[k].ancho * ANCHO_UTIL
            if (c.celda.nivel) {
              // Chip del nivel: fondo claro y texto oscuro (legible en B/N).
              const n = NIVEL_DOCUMENTO[c.celda.nivel]
              const lineas = c.lineas.map((ln) => ln.map((t) => ({ ...t, fuente: 'negrita' as const })))
              const tw = Math.max(...lineas.map((ln) => anchoTokens(ln, TAM_TABLA))) + 10
              const th = lineas.length * m.lineaAlto + 2
              pg.drawRectangle({ x: x + (w - tw) / 2, y: yArriba - RELLENO_CELDA - th + 1, width: tw, height: th, color: hexRgb(n.fondo) })
              lineas.forEach((ln, j) => {
                let cx = x + (w - anchoTokens(ln, TAM_TABLA)) / 2
                ln.forEach((t, q) => {
                  if (q) cx += medir(' ', 'negrita', TAM_TABLA)
                  const txt = paraPdf(t.texto)
                  pg.drawText(txt, { x: cx, y: yArriba - RELLENO_CELDA - TAM_TABLA - j * m.lineaAlto, size: TAM_TABLA, font: fuentes.negrita, color: hexRgb(n.texto) })
                  cx += medir(txt, 'negrita', TAM_TABLA)
                })
              })
            } else {
              c.lineas.forEach((ln, j) => {
                const tokens = ln.map((t) => ({ ...t, tono: c.celda.tenue ? 'tenue' : 'titulo' }))
                const xt = m.columnas[k].centrada ? x + (w - anchoTokens(tokens, TAM_TABLA)) / 2 : x + RELLENO_CELDA
                dibujarTokens(pg, tokens, xt, yArriba - RELLENO_CELDA - TAM_TABLA - j * m.lineaAlto, TAM_TABLA)
              })
            }
            x += w
          })
          pg.drawLine({ start: { x: MARGEN_X, y: yArriba - f.alto }, end: { x: ANCHO - MARGEN_X, y: yArriba - f.alto }, thickness: 0.4, color: color(COLORES.borde) })
          break
        }
        case 'cifras': {
          const n = m.items.length
          const gap = 6
          const w = (ANCHO_UTIL - gap * (n - 1)) / n
          m.items.forEach((it, k) => {
            const x = MARGEN_X + k * (w + gap)
            pg.drawRectangle({ x, y: yArriba - m.alto, width: w, height: m.alto, color: color(COLORES.fondoPanel), borderColor: color(COLORES.borde), borderWidth: 0.6 })
            const v = [{ texto: it.valor, fuente: 'negrita' as const, tono: 'titulo' }]
            dibujarTokens(pg, v, x + (w - anchoTokens(v, 14)) / 2, yArriba - 20, 14)
            m.etiquetas[k].forEach((ln, j) => dibujarTokens(pg, ln, x + (w - anchoTokens(ln, TAM_CIFRA_ETIQUETA)) / 2, yArriba - 33 - j * 8, TAM_CIFRA_ETIQUETA))
          })
          break
        }
        case 'distribucion': {
          const totalN = ORDEN_NIVELES_CANONICOS.reduce((s, n) => s + m.distribucion[n], 0)
          let x = MARGEN_X
          pg.drawRectangle({ x: MARGEN_X, y: yArriba - m.altoBarra, width: ANCHO_UTIL, height: m.altoBarra, color: color(COLORES.fondoEvaluacion) })
          for (const n of ORDEN_NIVELES_CANONICOS) {
            if (!m.distribucion[n]) continue
            const w = (m.distribucion[n] / totalN) * ANCHO_UTIL
            pg.drawRectangle({ x, y: yArriba - m.altoBarra, width: w, height: m.altoBarra, color: hexRgb(NIVEL_DOCUMENTO[n].barra) })
            x += w
          }
          for (const l of m.leyenda) {
            const yl = yArriba - m.altoBarra - 8 - l.linea * 12
            pg.drawRectangle({ x: MARGEN_X + l.x, y: yl - 7, width: 7, height: 7, color: hexRgb(NIVEL_DOCUMENTO[l.nivel].barra) })
            dibujarTokens(pg, [{ texto: l.texto, fuente: 'regular', tono: 'suave' }], MARGEN_X + l.x + 10, yl - 7, 8.5)
          }
          break
        }
        case 'firma':
        case 'texto': {
          const tm = m.tipo === 'texto' ? m : { tipo: 'texto' as const, tamano: 10, sangria: 0, centrado: true }
          const x = MARGEN_X + tm.sangria
          if (m.tipo === 'texto' && m.pendiente) {
            const h = f.alto + 10
            const dash = { dashArray: [3, 2], thickness: 0.7, color: color(COLORES.borde) }
            pg.drawLine({ start: { x: MARGEN_X, y: yArriba + 5 }, end: { x: ANCHO - MARGEN_X, y: yArriba + 5 }, ...dash })
            pg.drawLine({ start: { x: MARGEN_X, y: yArriba + 5 - h }, end: { x: ANCHO - MARGEN_X, y: yArriba + 5 - h }, ...dash })
            pg.drawLine({ start: { x: MARGEN_X, y: yArriba + 5 }, end: { x: MARGEN_X, y: yArriba + 5 - h }, ...dash })
            pg.drawLine({ start: { x: ANCHO - MARGEN_X, y: yArriba + 5 }, end: { x: ANCHO - MARGEN_X, y: yArriba + 5 - h }, ...dash })
          }
          for (let i = f.desde; i < f.hasta; i++) {
            const tokens = f.caja.lineas[i]
            const yBase = yArriba - (i - f.desde) * f.caja.interlineado - tm.tamano
            if (i === 0 && m.tipo === 'texto' && m.vineta) pg.drawCircle({ x: x - 7, y: yBase + tm.tamano * 0.32, size: 1.7, color: color(COLORES.acento) })
            const xi = tm.centrado ? (ANCHO - anchoTokens(tokens, tm.tamano)) / 2 : x
            dibujarTokens(pg, tokens, xi, yBase, tm.tamano)
          }
          if (m.tipo === 'texto' && m.reglaInferior && f.ultimo) {
            const yR = yArriba - f.alto - 2
            pg.drawLine({ start: { x: MARGEN_X, y: yR }, end: { x: ANCHO - MARGEN_X, y: yR }, thickness: 0.6, color: color(COLORES.acentoClaro) })
          }
          break
        }
      }
    }
    dibujarPie(pg, p, total, doc.etiqueta)
  })

  return { bytes: await pdf.save(), paginas, nivel }
}
