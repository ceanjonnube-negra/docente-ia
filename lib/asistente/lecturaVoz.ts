// lib/asistente/lecturaVoz.ts
//
// Utilidad pura para preparar el texto de una respuesta del Chat IA
// antes de pedirle a OpenAI Realtime que lo lea en voz alta (ver
// MotorOpenAIRealtime.reproducirRespuestaEnVoz — "Rediseñar el modo
// voz como conversación continua"). Nunca decide CUÁNDO leer ni
// gestiona el ciclo de vida de la sesión — solo transforma texto.

import { ocultarResumenParaGuardar } from '../planeacion/extraerBorrador'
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

// Respuestas largas (documento, archivo o texto extenso) no se leen
// completas: el contenido sigue íntegro en pantalla y en el historial; la
// voz dice solo una frase breve, decidida sin otra llamada de IA. Umbral
// elegido con respuestas reales del Chat: ≈90 % de las conversacionales
// mide menos de 450 caracteres (mediana ≈95).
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

export function textoParaLeerEnVoz(texto: string, archivos: { tipoDocumento?: string }[] = []): string {
  const largo = limpiarTextoParaVoz(texto).length
  if (esDocumentoFormal(texto)) return FRASES_LECTURA_BREVE[tipoDeTitulo(texto) ?? 'contenido']
  if (archivos.length > 0) {
    // Con tarjeta, el texto suele ser ya un aviso breve («Listo. Generé…»):
    // se lee tal cual si es corto; si no, la frase del documento.
    if (largo <= UMBRAL_LECTURA_COMPLETA) return texto
    return archivos.every((a) => a.tipoDocumento === 'planeacion') ? FRASES_LECTURA_BREVE.planeacion : FRASES_LECTURA_BREVE.documento
  }
  return largo > UMBRAL_LECTURA_COMPLETA ? FRASES_LECTURA_BREVE.contenido : texto
}
