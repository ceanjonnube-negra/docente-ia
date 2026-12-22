// lib/asistente/lecturaVoz.ts
//
// Utilidad pura para preparar el texto de una respuesta del Chat IA
// antes de pedirle a OpenAI Realtime que lo lea en voz alta (ver
// MotorOpenAIRealtime.reproducirRespuestaEnVoz — "Rediseñar el modo
// voz como conversación continua"). Nunca decide CUÁNDO leer ni
// gestiona el ciclo de vida de la sesión — solo transforma texto.

import { esBorradorPlaneacion, ocultarResumenParaGuardar } from '../planeacion/extraerBorrador'
import { esConfirmacionDeArchivo } from './confirmacionOperacion'
import { esDocumentoFormal } from './documentos'
import type { TipoArtefactoLectura } from './deteccionFinTurno'

// Limpia el texto de una respuesta para que no se lea en voz alta
// símbolos de formato — conserva números, nombres, acentos y la
// puntuación real del contenido, solo quita la sintaxis de marcado
// (Markdown, emoji decorativos, marcadores técnicos) que no aporta
// nada hablado.
export function limpiarTextoParaVoz(texto: string): string {
  // El resumen interno de una planeación no se lee (misma regla que el
  // Chat y Copiar); el texto guardado no cambia.
  return ocultarResumenParaGuardar(texto)
    // Marcadores técnicos que a veces sobreviven en el texto mostrado
    // (defensivo — normalmente ya vienen quitados antes de llegar
    // aquí, ver motorTextoClaude.ts).
    .replace(/\[\[[A-Z_]+:?[^\]]*\]\]/g, '')
    // Encabezados Markdown ("## Título" -> "Título").
    .replace(/^#{1,6}\s+/gm, '')
    // Negritas/cursivas (**texto**, __texto__, *texto*, _texto_) -> texto.
    .replace(/\*\*(.+?)\*\*/g, '$1')
    .replace(/__(.+?)__/g, '$1')
    .replace(/\*(.+?)\*/g, '$1')
    .replace(/_(.+?)_/g, '$1')
    // Código en línea o en bloque.
    .replace(/```[\s\S]*?```/g, '')
    .replace(/`([^`]+)`/g, '$1')
    // Enlaces [texto](url) -> texto.
    .replace(/\[([^\]]+)\]\([^)]+\)/g, '$1')
    // Viñetas al inicio de línea (-, *, •) -> se quita el símbolo, el
    // contenido de la línea se conserva.
    .replace(/^[ \t]*[-*•]\s+/gm, '')
    // Emoji comunes usados como viñetas/decoración en las respuestas
    // (✅❌🟡⚪📋📊 etc.) — no son contenido, y varios motores TTS los
    // deletrean o los leen de forma inconsistente.
    .replace(/[\u{1F300}-\u{1FAFF}\u{2600}-\u{27BF}]/gu, '')
    .replace(/[ \t]+/g, ' ')
    .replace(/\n{3,}/g, '\n\n')
    .trim()
}

// Solo para respuestas con archivo o tarjeta: un aviso de hasta 450
// caracteres («Listo. Generé…») se dice tal cual; más largo, frase breve. La
// conversación ya no se decide por longitud (ver modoLecturaVoz).
export const UMBRAL_LECTURA_COMPLETA = 450

type TipoLecturaBreve = 'actividad' | 'examen' | 'cuestionario' | 'planeacion' | 'documento' | null

const FRASES_LECTURA_BREVE: Record<NonNullable<TipoLecturaBreve> | 'contenido', string> = {
  actividad: 'Listo, te dejé la actividad completa en pantalla.',
  examen: 'Listo, te dejé el examen completo en pantalla.',
  cuestionario: 'Listo, te dejé el cuestionario completo en pantalla.',
  planeacion: 'Listo, te dejé la planeación completa en pantalla.',
  documento: 'Listo, te dejé el documento completo en pantalla.',
  contenido: 'Listo, te dejé el contenido completo en pantalla.',
}

// Tipo solo cuando el título del documento formal lo dice sin ambigüedad
// («EXAMEN / ACTIVIDAD» es ambiguo → genérico).
function tipoDeTitulo(texto: string): TipoLecturaBreve {
  const titulo = texto.trim().split('\n')[0].replace(/^\S+\s*/, '').trim().toUpperCase()
  if (titulo.startsWith('PLANEACIÓN')) return 'planeacion'
  if (titulo === 'EXAMEN') return 'examen'
  if (titulo === 'ACTIVIDAD') return 'actividad'
  if (titulo === 'CUESTIONARIO') return 'cuestionario'
  return null
}

// Contrato de lectura (sin IA): qué se dice en voz depende del TIPO de
// respuesta, no de su longitud.
//   breve    → artefacto pensado para verse, usarse o imprimirse (documento
//              formal, borrador de planeación, archivos o tarjetas con texto
//              largo, material estructurado): queda completo en pantalla y se
//              dice una frase breve. Un futuro «Léemelo» leerá este contenido
//              a pedido.
//   completa → conversación (consulta, orientación, recomendación, prioridad,
//              seguimiento): se dice tal cual, con un tope de seguridad que
//              lee hasta la última oración completa y avisa del resto.
export type ModoLecturaVoz = 'completa' | 'breve'

// Watchdog de experiencia (≈ 90 s de voz), no el criterio de tipo.
export const TOPE_LECTURA_CONVERSACION = 1400
const CIERRE_TRUNCADO = 'El resto te lo dejé en pantalla.'

// Material estructurado sin título formal (p. ej. «dame 10 problemas»):
// muchas líneas de lista o una tabla. Conservador: una explicación con
// unas cuantas viñetas sigue siendo conversación.
const MIN_LINEAS_DE_LISTA = 8
const MIN_FILAS_DE_TABLA = 4
export function esMaterialEstructurado(texto: string): boolean {
  const lineas = texto.split('\n')
  const deLista = lineas.filter((l) => /^\s*(\d{1,3}[.)]|[-*•])\s+\S/.test(l)).length
  const deTabla = lineas.filter((l) => /^\s*\|.*\|\s*$/.test(l)).length
  return deLista >= MIN_LINEAS_DE_LISTA || deTabla >= MIN_FILAS_DE_TABLA
}

export function modoLecturaVoz(texto: string, archivos: { tipoDocumento?: string }[] = []): ModoLecturaVoz {
  if (esDocumentoFormal(texto) || esBorradorPlaneacion(texto)) return 'breve'
  // Con archivo o tarjeta, un aviso corto («Listo. Generé…») se dice tal cual.
  if (archivos.length > 0) return limpiarTextoParaVoz(texto).length <= UMBRAL_LECTURA_COMPLETA ? 'completa' : 'breve'
  return esMaterialEstructurado(texto) ? 'breve' : 'completa'
}

// Conversación demasiado larga: desde el inicio hasta la última oración
// completa dentro del tope, y un cierre que avisa del resto.
function lecturaConTope(texto: string): string {
  const limpio = limpiarTextoParaVoz(texto)
  if (limpio.length <= TOPE_LECTURA_CONVERSACION) return texto
  const tramo = limpio.slice(0, TOPE_LECTURA_CONVERSACION)
  const corte = Math.max(...['. ', '? ', '! ', '.\n', '?\n', '!\n'].map((f) => tramo.lastIndexOf(f)))
  const leido = corte > 0 ? tramo.slice(0, corte + 1) : tramo.slice(0, tramo.lastIndexOf(' ') > 0 ? tramo.lastIndexOf(' ') : tramo.length)
  return `${leido.trim()} ${CIERRE_TRUNCADO}`
}

// Solo decide QUÉ se reproduce; el texto visible y guardado no cambia.
export function textoParaLeerEnVoz(texto: string, archivos: { tipoDocumento?: string }[] = []): string {
  // Confirmación contextual de un archivo generado (confirmacionOperacion.ts):
  // breve y basada en el resultado real; se lee tal cual. El documento no.
  if (archivos.length > 0 && esConfirmacionDeArchivo(texto) && texto.trim() !== 'Documento generado correctamente.') return texto.trim()
  if (modoLecturaVoz(texto, archivos) === 'completa') return lecturaConTope(texto)
  if (esDocumentoFormal(texto)) return FRASES_LECTURA_BREVE[tipoDeTitulo(texto) ?? 'contenido']
  if (esBorradorPlaneacion(texto)) return FRASES_LECTURA_BREVE.planeacion
  if (archivos.length > 0) return archivos.every((a) => a.tipoDocumento === 'planeacion') ? FRASES_LECTURA_BREVE.planeacion : FRASES_LECTURA_BREVE.documento
  return FRASES_LECTURA_BREVE.contenido
}

// ---------------------------------------------------------------------
// «Léemelo» (V1): lectura completa, a pedido, del último artefacto. No
// cambia la limpieza ni la política de arriba (respuestas normales): solo
// prepara el texto de un artefacto para leerlo entero y lo parte en
// segmentos que MotorOpenAIRealtime lee uno tras otro.

export const AVISO_CLAVE_EN_PANTALLA = 'La clave de respuestas está en pantalla.'
export const AVISO_SOLO_ARCHIVO = 'Ese documento está solo como archivo; no tengo su texto para leerlo.'
const AVISO_SIN_ARTEFACTO: Record<TipoArtefactoLectura | 'contenido', string> = {
  examen: 'No tengo un examen en pantalla para leer.',
  actividad: 'No tengo una actividad en pantalla para leer.',
  planeacion: 'No tengo una planeación en pantalla para leer.',
  documento: 'No tengo un documento en pantalla para leer.',
  contenido: 'No tengo un contenido en pantalla para leer.',
}
export function avisoSinArtefacto(tipo: TipoArtefactoLectura | null): string {
  return AVISO_SIN_ARTEFACTO[tipo ?? 'contenido']
}

export function tipoArtefactoLectura(texto: string, archivos: { tipoDocumento?: string }[] = []): TipoArtefactoLectura | null {
  // El cuestionario se lee como documento (la voz no lo pide por su tipo).
  const delTitulo = tipoDeTitulo(texto)
  if (delTitulo) return delTitulo === 'cuestionario' ? 'documento' : delTitulo
  if (esBorradorPlaneacion(texto) || (archivos.length > 0 && archivos.every((a) => a.tipoDocumento === 'planeacion'))) return 'planeacion'
  if (esDocumentoFormal(texto) || archivos.length > 0) return 'documento'
  return null
}

// Ruido visual: emoji (y su selector invisible), casillas y figuras.
const SIMBOLOS_VISUALES = /[\u{1F000}-\u{1FAFF}\u{2600}-\u{27BF}\u{2B00}-\u{2BFF}\u{25A0}-\u{25FF}\u{FE0F}\u{200D}\u{20E3}]/gu
const LINEA_DECORATIVA = /^[\s\-–—_=*~•·.:|+#─━═│┃]*$/
const CASILLAS = /\(\s*[xX✓]?\s*\)|\[\s*[xX✓]?\s*\]/g
const ESPACIO_DE_RESPUESTA = /_{2,}|\.{4,}|…{2,}/g
// Campos que en el formato se dejan para llenar a mano.
const CAMPOS_PARA_LLENAR = new Set(['fecha', 'nombre', 'nombre del alumno', 'alumno', 'alumna', 'grupo', 'grado', 'grado y grupo', 'calificacion', 'firma', 'aciertos', 'puntaje obtenido', 'puntos obtenidos'])
// Clave/soluciones: no se leen por defecto (puede estar el grupo enfrente).
const INICIO_CLAVE = /^(clave(?: de respuestas)?|respuestas(?: correctas| esperadas)?|hoja de respuestas|solucion(?:es|ario)?)\s*(?::|\(|$)/
const RESPUESTA_EN_LINEA = /^respuestas?(?: correctas?| esperadas?)?\s*:/

const sinAcentos = (s: string) => s.normalize('NFD').replace(/[̀-ͯ]/g, '')
const normalLinea = (s: string) => sinAcentos(s.replace(SIMBOLOS_VISUALES, '')).replace(/[*_#>`]/g, '').trim().toLowerCase()
function esEncabezado(original: string): boolean {
  const l = original.trim()
  if (/^#{1,6}\s/.test(l) || /^\p{Extended_Pictographic}/u.test(l)) return true
  const letras = l.replace(SIMBOLOS_VISUALES, '').replace(/[^A-Za-zÁÉÍÓÚÑÜáéíóúñü]/g, '')
  return letras.length >= 3 && l.length <= 60 && letras === letras.toUpperCase()
}

// Versión para voz de un artefacto completo: conserva lo educativo (título,
// tema, propósito, instrucciones, reactivos con su número, opciones,
// materiales, cierre, puntaje) y quita lo que solo es visual. El texto
// visible y guardado no cambia.
export function textoParaLecturaCompleta(texto: string): string {
  const lineas = ocultarResumenParaGuardar(texto).replace(/\[\[[A-Z_]+:?[^\]]*\]\]/g, '').split('\n')
  const salida: string[] = []
  let enClave = false
  let claveOmitida = false
  let encabezadosTabla: string[] | null = null
  for (const original of lineas) {
    const normal = normalLinea(original)
    if (INICIO_CLAVE.test(normal)) { enClave = true; claveOmitida = true; continue }
    if (enClave) {
      if (!normal || !esEncabezado(original)) continue
      enClave = false
    }
    if (RESPUESTA_EN_LINEA.test(normal)) { claveOmitida = true; continue }
    let linea = original.replace(SIMBOLOS_VISUALES, '')
    // Tablas: el separador no se lee; la fila de encabezados da nombre a
    // cada celda de las filas siguientes («Reactivo: 1, Puntos: 5.»).
    if (/^\s*\|.*\|\s*$/.test(linea)) {
      if (/^[\s|:\-–—]+$/.test(linea)) continue
      const celdas = linea.trim().slice(1, -1).split('|').map((c) => c.trim())
      if (!encabezadosTabla) { encabezadosTabla = celdas; continue }
      const nombres = encabezadosTabla
      linea = celdas.map((c, i) => (c ? (nombres.length === celdas.length && nombres[i] ? `${nombres[i]}: ${c}` : c) : '')).filter(Boolean).join(', ')
    } else {
      encabezadosTabla = null
    }
    if (!linea.trim()) { salida.push(''); continue }
    if (LINEA_DECORATIVA.test(linea)) continue
    const campo = /^\s*([A-Za-zÁÉÍÓÚÑÜáéíóúñü ]{2,40}):\s*(.*)$/.exec(linea.replace(/[*_]{2}/g, ''))
    if (campo) {
      const valor = campo[2].trim()
      const enBlanco = /^[_.…\s-]*$/.test(valor)
      if (enBlanco && (valor !== '' || CAMPOS_PARA_LLENAR.has(sinAcentos(campo[1].trim().toLowerCase())))) continue
    }
    linea = linea.replace(CASILLAS, ' ').replace(ESPACIO_DE_RESPUESTA, ' ')
    let limpia = limpiarTextoParaVoz(linea)
    if (!limpia || LINEA_DECORATIVA.test(limpia)) continue
    if (esEncabezado(original)) limpia = limpia.charAt(0).toUpperCase() + limpia.slice(1).toLowerCase()
    if (!/[.?!:;…,)]$/.test(limpia)) limpia += '.'
    salida.push(limpia)
  }
  const resultado = salida.join('\n').replace(/\n{3,}/g, '\n\n').trim()
  return claveOmitida ? `${resultado}\n\n${AVISO_CLAVE_EN_PANTALLA}`.trim() : resultado
}

// Segmentos de ~250–450 caracteres (tope duro 600), cortados solo en
// límites naturales: sección/párrafo, reactivo completo (con sus opciones),
// oración, punto y coma y, como último recurso, coma o espacio. Nunca
// dentro de un número o fracción, ni entre la letra de una opción y su
// contenido. Unir los segmentos (espacios normalizados) devuelve el texto.
export const SEGMENTO_OBJETIVO = 450
export const SEGMENTO_MINIMO_SECCION = 250
export const SEGMENTO_MAXIMO = 600
const OPCION = /^[a-eA-E][).]\s/

function empacar(piezas: string[], union: string, limite: number): string[] {
  const res: string[] = []
  let actual = ''
  for (const p of piezas) {
    if (actual && actual.length + union.length + p.length > limite) { res.push(actual); actual = '' }
    actual = actual ? `${actual}${union}${p}` : p
  }
  if (actual) res.push(actual)
  return res
}

function partirLargo(texto: string, niveles: RegExp[] = [/(?<=[.?!…])\s+/, /(?<=;)\s+/, /(?<=,)\s+/, /\s+/]): string[] {
  if (texto.length <= SEGMENTO_MAXIMO || niveles.length === 0) return [texto]
  let piezas = texto.split(niveles[0]).filter(Boolean)
  // Una letra de opción («a)») nunca queda separada de su contenido.
  piezas = piezas.reduce<string[]>((acc, p) => {
    if (acc.length && /^[a-eA-E][).]$/.test(acc[acc.length - 1])) acc[acc.length - 1] += ` ${p}`
    else acc.push(p)
    return acc
  }, [])
  return empacar(piezas, ' ', SEGMENTO_OBJETIVO).flatMap((p) => partirLargo(p, niveles.slice(1)))
}

export function segmentarParaLectura(texto: string): string[] {
  const unidades: { texto: string; seccionNueva: boolean }[] = []
  let seccionNueva = false
  for (const bruta of texto.split('\n')) {
    const linea = bruta.trim()
    if (!linea) { seccionNueva = true; continue }
    const previa = unidades[unidades.length - 1]
    if (previa && !seccionNueva && OPCION.test(linea)) previa.texto += `\n${linea}`
    else unidades.push({ texto: linea, seccionNueva })
    seccionNueva = false
  }
  const segmentos: string[] = []
  let actual = ''
  const cerrar = () => { if (actual) segmentos.push(actual); actual = '' }
  for (const u of unidades) {
    partirLargo(u.texto).forEach((pieza, i) => {
      if (actual && i === 0 && u.seccionNueva && actual.length >= SEGMENTO_MINIMO_SECCION) cerrar()
      if (actual && actual.length + 1 + pieza.length > SEGMENTO_OBJETIVO) cerrar()
      actual = actual ? `${actual}\n${pieza}` : pieza
    })
  }
  cerrar()
  return segmentos
}
