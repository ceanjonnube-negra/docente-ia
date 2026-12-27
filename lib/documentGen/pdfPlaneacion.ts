// lib/documentGen/pdfPlaneacion.ts
//
// PDF de una planeación didáctica con la maqueta compartida
// (maquetaDocumento.ts), la paginación por bloques (paginacion.ts) y la
// identidad visual compartida (estiloDocumento.ts). Solo dibuja: el
// contenido es exactamente el canónico. Datos institucionales, versión y
// firma: únicamente los disponibles (nunca se inventan).

import { construirMaqueta, versionDeMaqueta, type BloqueMaqueta } from './maquetaDocumento'
import { envolver, paginarCompacto, type Caja, type Fragmento, type Token } from './paginacion'
import { COLORES, ESPACIOS, NIVELES_COMPACTACION, TIPOGRAFIA, type NivelCompactacion } from './estiloDocumento'
import { ALTO, ANCHO, ANCHO_UTIL, MARGEN_X, color, crearLienzoPdf, type Panel } from './pdfBase'
import type { EncabezadoDocumento } from './encabezadoDocumento'
import { bloquesDeAnexo, type AnexoDocente } from './anexoDocente'

const SANGRIA_SESION = 14

type Meta = {
  tipo: BloqueMaqueta['tipo'] | 'firma'
  tamano: number
  sangria: number
  centrado?: boolean
  marcador?: 'punto' | 'cuadro' | { numero: string }
  barra?: boolean
  fondo?: boolean
  reglaInferior?: boolean
  panel?: Panel
  sesion?: string // número de la sesión a la que pertenece el bloque
  inicioSesion?: boolean
}

export type ResultadoPdfPlaneacion = { bytes: Uint8Array; paginas: Fragmento<Meta>[][]; nivel: NivelCompactacion }

// anexo: fuentes y avisos del documento (anexoDocente.ts), al final.
export async function generarPdfPlaneacion(texto: string, enc: EncabezadoDocumento, conFirma: boolean, anexo: AnexoDocente | null = null): Promise<ResultadoPdfPlaneacion> {
  const { pdf, medir, componerPanel, altoUtil, dibujarTokens, anchoTokens, dibujarEncabezado, dibujarPanel, dibujarPie, docente } = await crearLienzoPdf(enc)
  const contenido = construirMaqueta(texto)
  const version = versionDeMaqueta(contenido)
  const bloques = [...contenido, ...bloquesDeAnexo(anexo)]

  // --- Cajas (para un nivel de compactación) -------------------------
  const construirCajas = (nivel: NivelCompactacion): Caja<Meta>[] => {
  const linea = (tam: number) => tam * nivel.interlineado
  const e = (x: { antes: number; despues: number }) => ({ antes: x.antes * nivel.espacios, despues: x.despues * nivel.espacios })
  const cajas: Caja<Meta>[] = []
  // Grupo "indicadores": título de sección seguido de indicadores
  // numerados, con su nota y (si es lo último) la firma.
  let ultimoGrupo = 0
  let grupoActivo: number | undefined
  let sesionActual: string | undefined
  const agregar = (tokens: Token[], metaBase: Meta, opciones: { antes: number; despues: number; unir?: boolean; indivisible?: boolean; ancho?: number }) => {
    const meta: Meta = { ...metaBase, ...(sesionActual ? { sesion: sesionActual } : {}) }
    const ancho = opciones.ancho ?? ANCHO_UTIL - meta.sangria
    cajas.push({ lineas: envolver(tokens, ancho, medir, meta.tamano), interlineado: linea(meta.tamano), antes: opciones.antes, despues: opciones.despues, unirConSiguiente: !!opciones.unir, indivisible: !!opciones.indivisible, grupo: grupoActivo, meta })
  }
  bloques.forEach((b, i) => {
    // Datos generales consecutivos: un solo panel en dos columnas.
    if (b.tipo === 'dato' && bloques[i - 1]?.tipo !== 'dato') {
      const datos: { etiqueta: string; valor: string }[] = []
      for (let j = i; bloques[j]?.tipo === 'dato'; j++) {
        const d = bloques[j] as Extract<BloqueMaqueta, { tipo: 'dato' }>
        datos.push({ etiqueta: d.etiqueta, valor: d.valor })
      }
      const panel = componerPanel(datos, nivel.interlineado)
      cajas.push({ lineas: [[]], interlineado: panel.alto, antes: e(ESPACIOS.panel).antes, despues: e(ESPACIOS.panel).despues, unirConSiguiente: false, indivisible: true, meta: { tipo: 'dato', tamano: 0, sangria: 0, panel } })
    }
    if (b.tipo === 'sesion') sesionActual = b.numero
    else if (b.tipo === 'seccion') sesionActual = undefined
    if (b.tipo === 'seccion') grupoActivo = bloques[i + 1]?.tipo === 'numerado' ? ++ultimoGrupo : undefined
    else if (b.tipo !== 'numerado' && b.tipo !== 'nota') grupoActivo = undefined
    agregarBloque(b)
  })
  function agregarBloque(b: BloqueMaqueta) {
    switch (b.tipo) {
      case 'titulo':
        agregar([{ texto: b.texto, fuente: 'negrita', tono: 'titulo' }], { tipo: 'titulo', tamano: TIPOGRAFIA.titulo, sangria: 0, centrado: true }, { ...e(ESPACIOS.titulo), unir: true })
        break
      case 'dato':
        break // se agrupan en el panel de datos generales
      case 'seccion':
        agregar([{ texto: b.texto.toUpperCase(), fuente: 'negrita', tono: 'acento' }], { tipo: 'seccion', tamano: TIPOGRAFIA.seccion, sangria: 0, reglaInferior: true }, { ...e(ESPACIOS.seccion), unir: true })
        break
      case 'sesion':
        agregar([{ texto: `DÍA ${b.numero}`, fuente: 'negrita', tono: 'acento' }], { tipo: 'sesion', tamano: TIPOGRAFIA.sesionEtiqueta, sangria: 10, barra: true, inicioSesion: true }, { antes: e(ESPACIOS.sesion).antes, despues: 0, unir: true })
        if (b.titulo) agregar([{ texto: b.titulo, fuente: 'negrita', tono: 'titulo' }], { tipo: 'sesion', tamano: TIPOGRAFIA.sesionTitulo, sangria: 10, barra: true }, { antes: 0, despues: b.fecha ? 0 : e(ESPACIOS.sesion).despues, unir: true })
        if (b.fecha) agregar([{ texto: 'Fecha estimada:', fuente: 'negrita', tono: 'suave' }, { texto: b.fecha, fuente: 'regular', tono: 'suave' }], { tipo: 'sesion', tamano: TIPOGRAFIA.sesionDatos, sangria: 10, barra: true }, { antes: 0, despues: e(ESPACIOS.sesion).despues, unir: true })
        break
      case 'momento':
        agregar([{ texto: b.nombre, fuente: 'negrita', tono: 'titulo' }, ...(b.minutos !== null ? [{ texto: `· ${b.minutos} min`, fuente: 'regular' as const, tono: 'tenue' }] : [])], { tipo: 'momento', tamano: TIPOGRAFIA.momento, sangria: SANGRIA_SESION, marcador: 'cuadro' }, { ...e(ESPACIOS.momento), unir: true })
        break
      case 'parrafo': {
        const tokens: Token[] = b.etiqueta && b.valor ? [{ texto: `${b.etiqueta}:`, fuente: 'negrita' }, { texto: b.valor, fuente: 'regular' }] : [{ texto: b.texto, fuente: 'regular' }]
        agregar(tokens, { tipo: 'parrafo', tamano: TIPOGRAFIA.cuerpo, sangria: b.enSesion ? SANGRIA_SESION : 0 }, e(ESPACIOS.parrafo))
        break
      }
      case 'item':
        agregar([{ texto: b.texto, fuente: 'regular' }], { tipo: 'item', tamano: TIPOGRAFIA.cuerpo, sangria: (b.enSesion ? SANGRIA_SESION : 0) + 12, marcador: 'punto' }, { ...e(ESPACIOS.item), indivisible: true })
        break
      case 'numerado':
        agregar([{ texto: b.texto, fuente: 'regular' }], { tipo: 'numerado', tamano: TIPOGRAFIA.cuerpo, sangria: 18, marcador: { numero: b.numero } }, { ...e(ESPACIOS.numerado), indivisible: true })
        break
      case 'evaluacion':
        agregar([{ texto: 'Evaluación:', fuente: 'negrita', tono: 'acento' }, { texto: b.texto, fuente: 'regular' }], { tipo: 'evaluacion', tamano: TIPOGRAFIA.evaluacion, sangria: SANGRIA_SESION + 8, fondo: true }, { ...e(ESPACIOS.evaluacion), indivisible: true, ancho: ANCHO_UTIL - SANGRIA_SESION - 16 })
        break
      case 'nota':
        agregar([{ texto: b.texto, fuente: 'cursiva', tono: 'suave' }], { tipo: 'nota', tamano: TIPOGRAFIA.nota, sangria: 0 }, e(ESPACIOS.nota))
        break
      case 'enlace':
        agregar([{ texto: b.etiqueta, fuente: 'regular', url: b.url }, ...(b.detalle ? [{ texto: `— ${b.detalle}`, fuente: 'regular' as const }] : [])], { tipo: 'enlace', tamano: TIPOGRAFIA.cuerpo, sangria: 0 }, { ...e(ESPACIOS.item), indivisible: true })
        break
    }
  }
  // Firma: solo con datos reales; siempre comparte página con el final.
  if (conFirma) {
    if (cajas.length) cajas[cajas.length - 1].unirConSiguiente = true
    const lineasFirma: Token[][] = [[{ texto: '______________________________', fuente: 'regular', tono: 'tenue' }]]
    if (docente) lineasFirma.push([{ texto: docente, fuente: 'negrita' }])
    lineasFirma.push([{ texto: 'Docente de grupo', fuente: 'regular', tono: 'suave' }])
    cajas.push({ lineas: lineasFirma, interlineado: linea(10), antes: e(ESPACIOS.firma).antes, despues: 0, unirConSiguiente: false, indivisible: true, grupo: cajas[cajas.length - 1]?.grupo, meta: { tipo: 'firma', tamano: 10, sangria: 0, centrado: true } })
  }
  return cajas
  }

  const { paginas, nivel } = paginarCompacto(NIVELES_COMPACTACION, construirCajas, altoUtil)

  const total = paginas.length
  paginas.forEach((fragmentos, p) => {
    const pg = pdf.addPage([ANCHO, ALTO])
    // Sesión que viene de la página anterior: referencia discreta en el
    // encabezado (no ocupa espacio ni altera la paginación).
    const primero = fragmentos[0]?.caja.meta
    const tope = dibujarEncabezado(pg, p, primero?.sesion && !primero.inicioSesion ? `Día ${primero.sesion} · Continuación` : 'Planeación didáctica')

    for (const f of fragmentos) {
      const m = f.caja.meta
      const yArriba = tope - f.y
      const x = MARGEN_X + m.sangria
      if (m.fondo) {
        pg.drawRectangle({ x: x - 8, y: yArriba - f.alto - 3, width: ANCHO - MARGEN_X - (x - 8), height: f.alto + 6, color: color(COLORES.fondoEvaluacion) })
        pg.drawRectangle({ x: x - 8, y: yArriba - f.alto - 3, width: 2, height: f.alto + 6, color: color(COLORES.acento) })
      }
      if (m.panel) {
        dibujarPanel(pg, m.panel, yArriba)
        continue
      }
      if (m.barra) pg.drawRectangle({ x: MARGEN_X, y: yArriba - f.alto - (f.ultimo ? 2 : 0), width: 3, height: f.alto + (f.ultimo ? 2 : 0), color: color(COLORES.acento) })
      for (let i = f.desde; i < f.hasta; i++) {
        const tokens = f.caja.lineas[i]
        const yBase = yArriba - (i - f.desde) * f.caja.interlineado - m.tamano
        if (i === 0 && m.marcador === 'punto') pg.drawCircle({ x: x - 7, y: yBase + m.tamano * 0.32, size: 1.7, color: color(COLORES.acento) })
        if (i === 0 && m.marcador === 'cuadro') pg.drawRectangle({ x: MARGEN_X + 4, y: yBase + 1, width: 5, height: 5, color: color(COLORES.acento) })
        if (i === 0 && m.marcador && typeof m.marcador === 'object') dibujarTokens(pg, [{ texto: `${m.marcador.numero}.`, fuente: 'negrita', tono: 'acento' }], MARGEN_X + 2, yBase, m.tamano)
        const xi = m.centrado ? (ANCHO - anchoTokens(tokens, m.tamano)) / 2 : x
        dibujarTokens(pg, tokens, xi, yBase, m.tamano)
      }
      if (m.reglaInferior && f.ultimo) {
        const yR = yArriba - f.alto - 2
        pg.drawLine({ start: { x: MARGEN_X, y: yR }, end: { x: ANCHO - MARGEN_X, y: yR }, thickness: 0.6, color: color(COLORES.acentoClaro) })
      }
    }

    // Pie: versión real (si la hay) y numeración.
    dibujarPie(pg, p, total, version ? `Planeación didáctica  ·  Versión ${version}` : 'Planeación didáctica')
  })

  return { bytes: await pdf.save(), paginas, nivel }
}
