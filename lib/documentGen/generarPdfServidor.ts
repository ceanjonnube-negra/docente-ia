// lib/documentGen/generarPdfServidor.ts
//
// Genera un PDF real en el servidor con pdf-lib. Reemplaza el motor
// anterior (pdfkit): pdfkit carga sus métricas de fuente por defecto
// leyendo un archivo .afm del disco en tiempo de ejecución
// (node_modules/pdfkit/js/data/Helvetica.afm) con una ruta que el
// empaquetador de Vercel/Next no detecta como dependencia estática —
// el archivo nunca llegaba al bundle desplegado y la conversión fallaba
// con ENOENT en cada solicitud real, aunque funcionaba perfecto en
// local. pdf-lib no lee nada del disco: las métricas de las 14 fuentes
// estándar (incluida Helvetica) vienen embebidas como datos JS dentro
// del propio paquete, así que este problema de empaquetado no puede
// repetirse.
//
// Paginación manual: a diferencia de pdfkit, pdf-lib no ofrece un flujo
// de texto con salto de página automático — se lleva la posición Y a
// mano y se agrega una página nueva cuando el contenido no cabe.

import { PDFDocument, PDFFont, PDFPage, PDFString, StandardFonts, rgb } from 'pdf-lib'
import { esTituloClaveDocente } from '../verificacion/reactivos'
import { analizarContenido, etiquetaDelDocumento, type LineaDocumento } from './parseContenido'
import { unidadesPorRenglon } from './unidadesDocumento'
import { camposDelAlumno, esMaterialDelAlumno } from './datosAlumno'
import { NOTA_COINCIDENCIA, ROTULO_AVISOS, ROTULO_FUENTES, TITULO_ANEXO_DOCENTE, conDatoLocalizado, type AnexoDocente } from './anexoDocente'
import { anchoTextoPdf, dibujarTextoPdf, quitarEmoji, type FuentesTexto } from './textoPdf'
import { esPlaneacionDidactica } from './maquetaDocumento'
import { generarPdfPlaneacion } from './pdfPlaneacion'
import { agregarFirmaAutomatica, lineasDelEncabezado, prepararEncabezado, quitarDuplicadosInstitucionales } from './encabezadoDocumento'

// "EQUIPO 1", "EQUIPO 2"... — nunca se dibuja con caracteres Unicode de
// caja (━), que las fuentes estándar de pdf-lib no pueden codificar; en
// vez de eso cada uno abre con una línea real dibujada (drawLine) y sus
// integrantes se cuentan aparte para el resumen final (ver más abajo) —
// nunca a partir de un total que la IA haya escrito por su cuenta.
const EQUIPO_REGEX = /^EQUIPO\s+(\d+)/i

const ANCHO_PAGINA = 612 // carta, en puntos (72pt = 1 in) — mismo tamaño que usaba pdfkit
const ALTO_PAGINA = 792
const MARGEN = 50
const ANCHO_CONTENIDO = ANCHO_PAGINA - MARGEN * 2

// Paleta discreta — nunca fondos de color ni acentos brillantes, solo
// texto en tonos gris/oscuro institucional, igual en Word y PDF.
const COLOR_TITULO = rgb(0.122, 0.161, 0.216) // #1F2937
const COLOR_TEXTO = rgb(0.216, 0.255, 0.318) // #374151
const COLOR_TEXTO_SUAVE = rgb(0.42, 0.447, 0.502) // #6B7280
const COLOR_BORDE = rgb(0.82, 0.835, 0.859) // #D1D5DB
const COLOR_ACENTO = rgb(0x16 / 255, 0x65 / 255, 0x34 / 255) // acento institucional (estiloDocumento.ts), igual que Word
const COLOR_ENLACE = rgb(0.114, 0.306, 0.847) // #1D4ED8
const TAM_COMPACTO = 8
// Interlineado de los renglones de una unidad (enunciado y opciones de un
// reactivo): tipográfico (1.3), sin reducir la letra.
const INTERLINEADO_UNIDAD = 1.3
const ALTO_COMPACTO = 22 // encabezado compacto de las páginas 2 en adelante

type Fuentes = { regular: PDFFont; negrita: PDFFont } & FuentesTexto

// Envuelve una línea larga en varias que quepan dentro de anchoMax,
// midiendo con el ancho real de la fuente (no una heurística de
// caracteres por línea) — necesario para que la paginación por altura
// (asegurarEspacio) sea exacta.
function envolverTexto(texto: string, font: PDFFont, fuentes: FuentesTexto, tamano: number, anchoMax: number): string[] {
  const palabras = texto.split(' ')
  const lineas: string[] = []
  let actual = ''
  for (const palabra of palabras) {
    const prueba = actual ? `${actual} ${palabra}` : palabra
    if (anchoTextoPdf(prueba, font, fuentes, tamano) > anchoMax && actual) {
      lineas.push(actual)
      actual = palabra
    } else {
      actual = prueba
    }
  }
  if (actual) lineas.push(actual)
  return lineas
}

// anexo: fuentes y avisos del material (anexoDocente.ts), al final del documento.
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export async function generarPdfBuffer(texto: string, perfil: any, zonaHoraria: string | null, opciones: { anexo?: AnexoDocente | null } = {}): Promise<Buffer> {
  const enc = prepararEncabezado(perfil, zonaHoraria)
  // El encabezado institucional lo agrega el documento: se quitan sus
  // duplicados inequívocos del texto (ver encabezadoDocumento.ts).
  texto = quitarDuplicadosInstitucionales(texto, enc)
  // Planeación didáctica: composición editorial compartida (maqueta y
  // paginación por bloques). Los demás documentos siguen igual que siempre.
  if (esPlaneacionDidactica(texto)) return Buffer.from((await generarPdfPlaneacion(texto, enc, agregarFirmaAutomatica(texto, enc), opciones.anexo ?? null)).bytes)
  const pdfDoc = await PDFDocument.create()
  const fuentes: Fuentes = {
    regular: await pdfDoc.embedFont(StandardFonts.Helvetica),
    negrita: await pdfDoc.embedFont(StandardFonts.HelveticaBold),
    simbolo: await pdfDoc.embedFont(StandardFonts.Symbol),
  }

  // Material que responde el alumno: su fecha es la que él completa; la de
  // generación queda como metadato del archivo (no se imprime).
  const lineasEnc = lineasDelEncabezado(esMaterialDelAlumno(texto) ? { ...enc, fecha: '' } : enc)
  const etiqueta = etiquetaDelDocumento(texto)
  let pagina: PDFPage = pdfDoc.addPage([ANCHO_PAGINA, ALTO_PAGINA])
  let y = ALTO_PAGINA - MARGEN
  // Tope del contenido de la página actual (bajo su encabezado).
  let topePagina = y

  // Páginas 2 en adelante: encabezado compacto (escuela · grado y grupo, y la
  // etiqueta del documento), el mismo criterio que Word y las planeaciones.
  function nuevaPagina() {
    pagina = pdfDoc.addPage([ANCHO_PAGINA, ALTO_PAGINA])
    y = ALTO_PAGINA - MARGEN + 16
    const yTexto = y - TAM_COMPACTO
    if (lineasEnc.compacto) dibujarTextoPdf(pagina, lineasEnc.compacto, { x: MARGEN, y: yTexto, size: TAM_COMPACTO, font: fuentes.regular, color: COLOR_TEXTO_SUAVE, fuentes })
    dibujarTextoPdf(pagina, etiqueta, { x: ANCHO_PAGINA - MARGEN - anchoTextoPdf(etiqueta, fuentes.regular, fuentes, TAM_COMPACTO), y: yTexto, size: TAM_COMPACTO, font: fuentes.regular, color: COLOR_TEXTO_SUAVE, fuentes })
    y -= TAM_COMPACTO + 6
    pagina.drawLine({ start: { x: MARGEN, y }, end: { x: ANCHO_PAGINA - MARGEN, y }, thickness: 0.5, color: COLOR_BORDE })
    y -= ALTO_COMPACTO - TAM_COMPACTO - 6
    topePagina = y
  }
  const altoUtil = () => ALTO_PAGINA - MARGEN + 16 - ALTO_COMPACTO - MARGEN

  // Contenido paginado correctamente: antes de dibujar cualquier bloque
  // se comprueba que quepa en lo que resta de la página actual — si no,
  // se abre una página nueva ANTES de dibujar, nunca a mitad de línea.
  function asegurarEspacio(alturaNecesaria: number) {
    if (y - alturaNecesaria < MARGEN) nuevaPagina()
  }

  function dibujarLineaCentrada(texto: string, font: PDFFont, tamano: number, color = COLOR_TEXTO) {
    asegurarEspacio(tamano * 1.4)
    const ancho = anchoTextoPdf(texto, font, fuentes, tamano)
    dibujarTextoPdf(pagina, texto, { x: (ANCHO_PAGINA - ancho) / 2, y: y - tamano, size: tamano, font, color, fuentes })
    y -= tamano * 1.4
  }

  function dibujarParrafo(texto: string, font: PDFFont, tamano: number, color: ReturnType<typeof rgb>, x = MARGEN, anchoMax = ANCHO_CONTENIDO, factor = 1.4) {
    const interlineado = tamano * factor
    for (const linea of envolverTexto(texto, font, fuentes, tamano, anchoMax)) {
      asegurarEspacio(interlineado)
      dibujarTextoPdf(pagina, linea, { x, y: y - tamano, size: tamano, font, color, fuentes })
      y -= interlineado
    }
  }

  function dibujarBullet(texto: string, tamano = 11) {
    const interlineado = tamano * 1.4
    const xTexto = MARGEN + 14
    const lineas = envolverTexto(texto, fuentes.regular, fuentes, tamano, ANCHO_CONTENIDO - 14)
    lineas.forEach((linea, i) => {
      asegurarEspacio(interlineado)
      if (i === 0) {
        pagina.drawCircle({ x: MARGEN + 3, y: y - tamano + 3, size: 1.6, color: COLOR_TEXTO })
      }
      dibujarTextoPdf(pagina, linea, { x: xTexto, y: y - tamano, size: tamano, font: fuentes.regular, color: COLOR_TEXTO, fuentes })
      y -= interlineado
    })
  }

  // Línea divisoria real (nunca caracteres Unicode) — separa cada
  // "EQUIPO N" del anterior con aire visible arriba y abajo.
  // --- Tablas reales (tablasDelTexto) ---
  // Columnas proporcionales a su contenido (con un mínimo para escribir),
  // bordes discretos, encabezado sombreado y renglones de datos con altura
  // suficiente para responder; si no cabe, sigue en la página siguiente con
  // su encabezado repetido (nunca parte un renglón).
  const TAM_TABLA = 10, RELLENO = 5, ALTO_RESPUESTA = 26
  const BORDE_TABLA = rgb(0.6, 0.62, 0.65)
  function medirTabla(filas: string[][]) {
    const columnas = filas[0].length
    const natural = Array.from({ length: columnas }, (_, c) => Math.max(...filas.map((f, i) => anchoTextoPdf(f[c] ?? '', i === 0 ? fuentes.negrita : fuentes.regular, fuentes, TAM_TABLA))) + RELLENO * 2)
    const base = natural.map((w) => Math.min(Math.max(w, 80), ANCHO_CONTENIDO * 0.6))
    const total = base.reduce((a, b) => a + b, 0)
    const anchos = base.map((w) => (w * ANCHO_CONTENIDO) / total)
    const altos = filas.map((f, i) => {
      const lineasMax = Math.max(1, ...f.map((celda, c) => (celda ? envolverTexto(celda, i === 0 ? fuentes.negrita : fuentes.regular, fuentes, TAM_TABLA, anchos[c] - RELLENO * 2).length : 1)))
      const alto = lineasMax * TAM_TABLA * 1.3 + RELLENO * 2
      return i > 0 && f.some((celda) => !celda) ? Math.max(alto, ALTO_RESPUESTA) : alto
    })
    return { anchos, altos, alto: altos.reduce((a, b) => a + b, 0) }
  }
  function dibujarTabla(filas: string[][]) {
    const { anchos, altos } = medirTabla(filas)
    const dibujarFila = (f: string[], i: number) => {
      const alto = altos[i]
      if (i === 0) pagina.drawRectangle({ x: MARGEN, y: y - alto, width: ANCHO_CONTENIDO, height: alto, color: rgb(0.95, 0.955, 0.96) })
      let x = MARGEN
      f.forEach((celda, c) => {
        pagina.drawRectangle({ x, y: y - alto, width: anchos[c], height: alto, borderColor: BORDE_TABLA, borderWidth: 0.6 })
        envolverTexto(celda, i === 0 ? fuentes.negrita : fuentes.regular, fuentes, TAM_TABLA, anchos[c] - RELLENO * 2).forEach((linea, j) => {
          if (celda) dibujarTextoPdf(pagina, linea, { x: x + RELLENO, y: y - RELLENO - TAM_TABLA - j * TAM_TABLA * 1.3, size: TAM_TABLA, font: i === 0 ? fuentes.negrita : fuentes.regular, color: i === 0 ? COLOR_TITULO : COLOR_TEXTO, fuentes })
        })
        x += anchos[c]
      })
      y -= alto
    }
    filas.forEach((f, i) => {
      if (y - altos[i] < MARGEN) { nuevaPagina(); if (i > 0) dibujarFila(filas[0], 0) }
      dibujarFila(f, i)
    })
  }

  function dibujarDivisoria() {
    asegurarEspacio(20)
    y -= 10
    pagina.drawLine({ start: { x: MARGEN, y }, end: { x: ANCHO_PAGINA - MARGEN, y }, thickness: 0.75, color: COLOR_BORDE })
    y -= 14
  }

  // Encabezado institucional — UNO solo, siempre igual, nunca lo
  // escribe la IA en el cuerpo (ver regla 9 de MODO DOCUMENTO en
  // app/api/chat/route.ts). Cada dato en su propia línea, centrado.
  // Composición única (lineasDelEncabezado): solo datos reales, agrupados.
  if (lineasEnc.escuela) dibujarLineaCentrada(lineasEnc.escuela, fuentes.negrita, 13, COLOR_TITULO)
  for (const l of lineasEnc.datos) dibujarLineaCentrada(l, fuentes.regular, 9.5, COLOR_TEXTO_SUAVE)
  y -= 4
  pagina.drawLine({ start: { x: MARGEN, y }, end: { x: ANCHO_PAGINA - MARGEN, y }, thickness: 1, color: COLOR_ACENTO })
  y -= 18

  const lineas = analizarContenido(texto, { tablas: true })
  let primerTitulo = true
  // Unidades estructurales (reactivos y entradas de la clave, ver
  // unidadesDocumento.ts): si una unidad no cabe en lo que resta de la página
  // pero sí en una página nueva, empieza en la siguiente; si por sí sola
  // supera una página, se divide línea a línea como cualquier párrafo.
  const unidades = unidadesPorRenglon(texto)
  const unidadDe = (l: LineaDocumento | undefined) => (l?.n === undefined ? null : unidades[l.n] ?? null)
  const alturaDe = (l: LineaDocumento) => {
    const c = quitarEmoji(l.texto)
    if (!c) return 0
    if (l.tipo === 'tabla') return medirTabla(l.filas).alto + 8
    if (l.tipo === 'bullet') return envolverTexto(c, fuentes.regular, fuentes, 11, ANCHO_CONTENIDO - 14).length * 11 * 1.4
    if (l.tipo === 'seccion') return envolverTexto(c, fuentes.negrita, fuentes, 13, ANCHO_CONTENIDO).length * 13 * 1.4 + 10
    return envolverTexto(c, fuentes.regular, fuentes, 11, ANCHO_CONTENIDO).length * 11 * (unidadDe(l) === null ? 1.4 : INTERLINEADO_UNIDAD) + 6
  }
  // Altura de la unidad que empieza en la línea k, con el interlineado
  // compacto que se usa al dibujarla.
  const altoUnidad = (k: number) => {
    const u = unidadDe(lineas[k])
    let alto = 0
    for (let j = k; j < lineas.length && unidadDe(lineas[j]) === u; j++) alto += alturaDe(lineas[j]) - (lineas[j].tipo === 'parrafo' && unidadDe(lineas[j + 1]) === u ? 4.5 : 0)
    return alto
  }
  let unidadActual: number | null = null
  // Datos del encabezado del material: renglones «Clave: valor» antes de su
  // primera sección.
  const primeraSeccion = lineas.findIndex((x) => x.tipo === 'seccion')
  const esMetadato = (x: LineaDocumento) => x.tipo === 'parrafo' && unidadDe(x) === null && (primeraSeccion < 0 || lineas.indexOf(x) < primeraSeccion) && /^[^:]{2,40}:\s*\S/.test(x.texto)
  const camposAlumno = camposDelAlumno(texto, enc)

  // Conteo real de integrantes por equipo — nunca reportado por la IA.
  const integrantesPorEquipo: { numero: string; total: number }[] = []
  let equipoActual: { numero: string; total: number } | null = null

  for (const [k, l] of lineas.entries()) {
    const contenido = quitarEmoji(l.texto)
    if (!contenido) continue
    const u = unidadDe(l)
    if (u !== null && u !== unidadActual) {
      const alto = altoUnidad(k)
      if (y - alto < MARGEN && alto <= altoUtil() && y < topePagina) nuevaPagina()
    }
    unidadActual = u

    const matchEquipo = (l.tipo === 'titulo' || l.tipo === 'seccion') ? contenido.match(EQUIPO_REGEX) : null

    if (matchEquipo) {
      equipoActual = { numero: matchEquipo[1], total: 0 }
      integrantesPorEquipo.push(equipoActual)
      dibujarDivisoria()
      dibujarParrafo(contenido, fuentes.negrita, 14, COLOR_TITULO)
      y -= 6
    } else if (l.tipo === 'titulo') {
      const tamano = primerTitulo ? 18 : 14
      const esPrincipal = primerTitulo
      if (primerTitulo) {
        dibujarLineaCentrada(contenido, fuentes.negrita, tamano, COLOR_TITULO)
      } else {
        asegurarEspacio(tamano * 1.6)
        dibujarParrafo(contenido, fuentes.negrita, tamano, COLOR_TITULO)
      }
      y -= 8
      primerTitulo = false
      // Material que responde el alumno: espacio para sus datos (datosAlumno.ts).
      if (esPrincipal && camposAlumno.length) {
        for (const c of camposAlumno) { dibujarParrafo(c, fuentes.regular, 11, COLOR_TEXTO); y -= 3 }
        y -= 6
      }
    } else if (l.tipo === 'seccion') {
      // La clave del docente empieza en una página propia.
      if (esTituloClaveDocente(l.texto) && y < topePagina) nuevaPagina()
      // El título nunca queda solo al pie: va con su primera unidad (si cabe
      // en una página) o con su primer renglón.
      const siguiente = lineas[k + 1]
      const uSig = unidadDe(siguiente)
      let conSiguiente = siguiente ? alturaDe(siguiente) : 0
      if (uSig !== null && altoUnidad(k + 1) <= altoUtil() - 40) conSiguiente = altoUnidad(k + 1)
      if (y < topePagina && y - (alturaDe(l) + conSiguiente) < MARGEN) nuevaPagina()
      y -= 6
      dibujarParrafo(contenido, fuentes.negrita, 13, COLOR_TITULO)
      y -= 4
    } else if (l.tipo === 'tabla') {
      dibujarTabla(l.filas)
      y -= unidadDe(lineas[k + 1]) === u && u !== null ? 4 : 8
    } else if (l.tipo === 'bullet') {
      if (equipoActual) equipoActual.total += 1
      dibujarBullet(contenido)
    } else {
      dibujarParrafo(contenido, fuentes.regular, 11, COLOR_TEXTO, MARGEN, ANCHO_CONTENIDO, u === null ? 1.4 : INTERLINEADO_UNIDAD)
      // Interlineado compacto dentro de una unidad (opciones de un reactivo) y
      // en los datos del encabezado del material («Fase:», «Tema:»…).
      const metadatoSiguiente = esMetadato(l) && !!lineas[k + 1] && esMetadato(lineas[k + 1])
      y -= (u !== null && unidadDe(lineas[k + 1]) === u) || metadatoSiguiente ? 1.5 : 6
    }
  }

  // RESUMEN FINAL — solo cuando de verdad hay equipos detectados; se
  // calcula de los datos reales contados arriba, nunca de un texto que
  // la IA haya escrito por su cuenta.
  if (integrantesPorEquipo.length > 0) {
    dibujarDivisoria()
    dibujarParrafo('RESUMEN', fuentes.negrita, 14, COLOR_TITULO)
    y -= 6
    dibujarParrafo(`Total de equipos: ${integrantesPorEquipo.length}`, fuentes.regular, 11, COLOR_TEXTO)
    for (const eq of integrantesPorEquipo) {
      dibujarParrafo(`Equipo ${eq.numero}: ${eq.total} integrante(s)`, fuentes.regular, 11, COLOR_TEXTO)
    }
  }

  // Anexo del docente: fuentes (título, edición y ciclo, página con enlace
  // directo clicable y el reactivo cuyo dato aparece en ella) y avisos.
  if (opciones.anexo) {
    const a = opciones.anexo
    asegurarEspacio(60)
    y -= 12
    dibujarParrafo(quitarEmoji(TITULO_ANEXO_DOCENTE), fuentes.negrita, 13, COLOR_TITULO)
    y -= 4
    if (a.fuentes.length) {
      asegurarEspacio(40)
      dibujarParrafo(ROTULO_FUENTES, fuentes.negrita, 11, COLOR_TITULO)
      y -= 2
      for (const f of a.fuentes) {
        asegurarEspacio(48)
        y -= 4
        dibujarParrafo(f.titulo, fuentes.negrita, 10.5, COLOR_TEXTO)
        if (f.edicion) dibujarParrafo(f.edicion, fuentes.regular, 9, COLOR_TEXTO_SUAVE)
        for (const e of f.enlaces) dibujarEnlace(e.etiqueta, e.url, e.detalle)
      }
      if (conDatoLocalizado(a)) { y -= 4; dibujarParrafo(NOTA_COINCIDENCIA, fuentes.regular, 9, COLOR_TEXTO_SUAVE) }
    }
    if (a.avisos.length) {
      asegurarEspacio(40)
      y -= 8
      dibujarParrafo(ROTULO_AVISOS, fuentes.negrita, 11, COLOR_TITULO)
      y -= 2
      for (const aviso of a.avisos) { dibujarParrafo(aviso, fuentes.regular, 10, COLOR_TEXTO); y -= 3 }
    }
  }

  // Enlace clicable (anotación URI del PDF) seguido de su detalle.
  function dibujarEnlace(etiquetaEnlace: string, url: string, detalle: string | null) {
    const tam = 10, interlineado = tam * 1.4
    asegurarEspacio(interlineado)
    const ancho = anchoTextoPdf(etiquetaEnlace, fuentes.regular, fuentes, tam)
    const yBase = y - tam
    dibujarTextoPdf(pagina, etiquetaEnlace, { x: MARGEN, y: yBase, size: tam, font: fuentes.regular, color: COLOR_ENLACE, fuentes })
    pagina.drawLine({ start: { x: MARGEN, y: yBase - 1.5 }, end: { x: MARGEN + ancho, y: yBase - 1.5 }, thickness: 0.5, color: COLOR_ENLACE })
    const anotacion = pdfDoc.context.register(pdfDoc.context.obj({
      Type: 'Annot', Subtype: 'Link', Rect: [MARGEN, yBase - 3, MARGEN + ancho, yBase + tam], Border: [0, 0, 0],
      A: { Type: 'Action', S: 'URI', URI: PDFString.of(url) },
    }))
    pagina.node.addAnnot(anotacion)
    if (detalle) {
      const resto = envolverTexto(`— ${detalle}`, fuentes.regular, fuentes, tam, ANCHO_CONTENIDO - ancho - 4)
      dibujarTextoPdf(pagina, resto[0], { x: MARGEN + ancho + 4, y: yBase, size: tam, font: fuentes.regular, color: COLOR_TEXTO, fuentes })
      y -= interlineado
      if (resto.length > 1) dibujarParrafo(resto.slice(1).join(' '), fuentes.regular, tam, COLOR_TEXTO, MARGEN + ancho + 4, ANCHO_CONTENIDO - ancho - 4)
    } else y -= interlineado
  }

  // Firma automática solo si el texto no termina ya con una firma propia
  // (ver agregarFirmaAutomatica en encabezadoDocumento.ts).
  // La firma es una unidad indivisible: línea, nombre y cargo en la misma página.
  if (agregarFirmaAutomatica(texto, enc)) {
    asegurarEspacio(24 + 3 * 10 * 1.4)
    y -= 24
    dibujarLineaCentrada('______________________________', fuentes.regular, 10, COLOR_TEXTO_SUAVE)
    dibujarLineaCentrada(enc.docente, fuentes.negrita, 10, COLOR_TEXTO)
    dibujarLineaCentrada('Docente de grupo', fuentes.regular, 10, COLOR_TEXTO_SUAVE)
  }

  // Pie de todas las páginas: etiqueta del documento y «Página X de Y».
  const paginas = pdfDoc.getPages()
  paginas.forEach((pg, i) => {
    const yPie = MARGEN - 30
    pg.drawLine({ start: { x: MARGEN, y: yPie + 11 }, end: { x: ANCHO_PAGINA - MARGEN, y: yPie + 11 }, thickness: 0.5, color: COLOR_BORDE })
    dibujarTextoPdf(pg, etiqueta, { x: MARGEN, y: yPie, size: TAM_COMPACTO, font: fuentes.regular, color: COLOR_TEXTO_SUAVE, fuentes })
    const numero = `Página ${i + 1} de ${paginas.length}`
    dibujarTextoPdf(pg, numero, { x: ANCHO_PAGINA - MARGEN - anchoTextoPdf(numero, fuentes.regular, fuentes, TAM_COMPACTO), y: yPie, size: TAM_COMPACTO, font: fuentes.regular, color: COLOR_TEXTO_SUAVE, fuentes })
  })

  const bytes = await pdfDoc.save()
  return Buffer.from(bytes)
}

export function nombreArchivoPdf(titulo: string): string {
  const slug = titulo
    .normalize('NFD').replace(/[̀-ͯ]/g, '')
    .replace(/[^a-zA-Z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '')
    .slice(0, 60) || 'Documento'
  return `${slug}.pdf`
}
