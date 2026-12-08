// lib/asistente/lecturaVoz.ts
//
// Utilidad pura para preparar el texto de una respuesta del Chat IA
// antes de pedirle a OpenAI Realtime que lo lea en voz alta (ver
// MotorOpenAIRealtime.reproducirRespuestaEnVoz — "Rediseñar el modo
// voz como conversación continua"). Nunca decide CUÁNDO leer ni
// gestiona el ciclo de vida de la sesión — solo transforma texto.

import { esBorradorPlaneacion, ocultarResumenParaGuardar } from '../planeacion/extraerBorrador'
import { esDocumentoFormal } from './documentos'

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

type TipoLecturaBreve = 'actividad' | 'examen' | 'planeacion' | 'documento' | null

const FRASES_LECTURA_BREVE: Record<NonNullable<TipoLecturaBreve> | 'contenido', string> = {
  actividad: 'Listo, te dejé la actividad completa en pantalla.',
  examen: 'Listo, te dejé el examen completo en pantalla.',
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
  if (modoLecturaVoz(texto, archivos) === 'completa') return lecturaConTope(texto)
  if (esDocumentoFormal(texto)) return FRASES_LECTURA_BREVE[tipoDeTitulo(texto) ?? 'contenido']
  if (esBorradorPlaneacion(texto)) return FRASES_LECTURA_BREVE.planeacion
  if (archivos.length > 0) return archivos.every((a) => a.tipoDocumento === 'planeacion') ? FRASES_LECTURA_BREVE.planeacion : FRASES_LECTURA_BREVE.documento
  return FRASES_LECTURA_BREVE.contenido
}
