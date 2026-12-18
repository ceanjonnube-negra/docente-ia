// lib/chat/perfilDocenteChat.ts
//
// Protección de las modificaciones del perfil docente desde el Chat IA.
//
// 1. Actualizar el PERFIL (el grado y grupo que imparte el docente, base de
//    sus documentos) NO es cambiar el GRUPO ACTIVO (la Lista con la que
//    trabaja). Cambiar de grupo activo aún no está disponible desde el Chat:
//    se informa la limitación sin modificar datos.
// 2. Ninguna modificación del perfil se guarda sin confirmación explícita:
//    el servidor guarda la acción pendiente (conversaciones_chat.
//    accion_pendiente, que solo escribe el servidor), atada a la propuesta
//    que se mostró (huella), a la conversación del docente y a un plazo. Solo
//    un «sí» explícito que responde INMEDIATAMENTE a esa propuesta la aplica;
//    un «no» la cancela; cualquier otro turno la deja sin efecto.

import { createHash } from 'node:crypto'
import type { SupabaseClient } from '@supabase/supabase-js'
import { normalizarConsulta } from './consultaCanonica'

export const VIGENCIA_PROPUESTA_PERFIL_MS = 10 * 60 * 1000

export type PerfilSolicitado = { grado: string | null; grupo: string | null }
export type AccionPendientePerfil = { tipo: 'actualizar_perfil'; grado: string | null; grupo: string | null; huella: string; expira_en: string }

const etiqueta = (p: PerfilSolicitado) => [p.grado, p.grupo].filter(Boolean).join(' ')

export function textoPropuestaPerfil(p: PerfilSolicitado): string {
  return `¿Confirmas que actualice tu perfil docente a ${etiqueta(p)}? Esto cambia el grado y grupo con los que se generan tus documentos; no cambia el grupo activo de tu Lista ni sus alumnos. Responde «sí» para confirmar o «no» para cancelar.`
}
export const textoPerfilActualizado = (p: PerfilSolicitado) => `Listo: actualicé tu perfil docente a ${etiqueta(p)}. El grupo activo de tu Lista no cambió.`
export const TEXTO_PERFIL_CANCELADO = 'De acuerdo, no modifiqué tu perfil.'
export const TEXTO_PROPUESTA_VENCIDA = 'Esa confirmación ya venció, así que no modifiqué tu perfil. Si todavía quieres el cambio, pídemelo de nuevo.'
export const TEXTO_PERFIL_SIN_CONVERSACION = 'Para cambiar tu perfil necesito confirmarlo contigo dentro de una conversación guardada. No modifiqué ningún dato.'
export const TEXTO_PERFIL_ERROR = 'No fue posible preparar el cambio de tu perfil en este momento. No modifiqué ningún dato; intenta de nuevo en unos segundos.'

export function textoLimitacionGrupoActivo(grupoActivo: string | null): string {
  return `Todavía no puedo cambiar el grupo activo desde el Chat${grupoActivo ? `: sigo trabajando con tu grupo ${grupoActivo}` : ''}. No modifiqué ningún dato. Si lo que cambió es el grado o grupo que impartes, dímelo (por ejemplo, «ahora doy 4° B») y te pediré confirmación antes de actualizar tu perfil.`
}

export const huellaPropuesta = (texto: string) => createHash('sha256').update(texto.replace(/\s+/g, ' ').trim()).digest('hex')

// Respuesta explícita a la propuesta. Solo frases completas: «sí, pero…» o
// cualquier otra cosa no confirma.
const CONFIRMAR = /^(?:si|si confirmo|si actualizalo|si actualiza mi perfil|si cambialo|si por favor|si adelante|confirmo|confirmado|adelante|de acuerdo)$/
const CANCELAR = /^(?:no|no gracias|no lo cambies|cancela|cancelar|cancelalo|mejor no|olvidalo|dejalo asi)$/
export function respuestaAPropuesta(mensaje: string): 'confirmar' | 'cancelar' | null {
  const q = normalizarConsulta(mensaje).replace(/^[¿¡]+/, '').replace(/[.!?¡¿,]/g, ' ').replace(/\s+/g, ' ').trim()
  return CONFIRMAR.test(q) ? 'confirmar' : CANCELAR.test(q) ? 'cancelar' : null
}

// Petición de cambiar, abrir, ver o trabajar con OTRO grupo (no un cambio
// del grado que imparte el docente). Requiere el verbo de cambio/vista al
// inicio y una referencia a un grado o grupo; las declaraciones sobre el
// propio grado («ya somos…», «ahora doy…», «me cambiaron a…») no cuentan.
const VERBO_GRUPO = /^(?:cambiame|cambia(?:me)? (?:al|el|de) grupo|cambiate|pasame|pasate|muestrame|abre(?:me)?|entra|ve|vamos|trabajemos|trabaja|quiero (?:ver|cambiar(?:me)?|pasar(?:me)?|trabajar con))\b/
const ORDINAL = '(?:primero|segundo|tercero|cuarto|quinto|sexto)'
const REFERENCIA_GRUPO = new RegExp(
  '(?:\\b[1-6](?: ?[°º]|er|ro|do|to|o\\b)(?: ?grado)?(?: ?[a-e](?![a-z]))?' + // 4°, 4° B, 3ro, 4o grado A
  '|\\b[1-6] ?[a-e](?![a-z])' + // 4B, 4 B
  `|\\b(?:a|al|de|con) ${ORDINAL}\\b|\\b${ORDINAL} (?:grado|[a-e](?![a-z]))` + // a cuarto, quinto A
  '|\\bgrupo [a-e](?![a-z]))'
)
const DECLARACION_PROPIA = /\b(?:ya somos|ahora somos|ahora doy|ya doy|me cambiaron|me asignaron|mi perfil|mi grado|mi grupo es)\b/
export function pideCambiarGrupoActivo(mensaje: string): boolean {
  const q = normalizarConsulta(mensaje).replace(/^[¿¡]+/, '')
  return VERBO_GRUPO.test(q) && REFERENCIA_GRUPO.test(q) && !DECLARACION_PROPIA.test(q)
}

// ---------- Acción pendiente (solo servidor: cliente con service_role) ----------
export async function guardarPropuestaPerfil(sb: SupabaseClient, conversacionId: string, docenteId: string, p: PerfilSolicitado, texto: string, ahora = Date.now()): Promise<boolean> {
  const accion: AccionPendientePerfil = { tipo: 'actualizar_perfil', grado: p.grado, grupo: p.grupo, huella: huellaPropuesta(texto), expira_en: new Date(ahora + VIGENCIA_PROPUESTA_PERFIL_MS).toISOString() }
  const { data, error } = await sb.from('conversaciones_chat').update({ accion_pendiente: accion }).eq('id', conversacionId).eq('docente_id', docenteId).is('eliminada_en', null).select('id')
  return !error && Array.isArray(data) && data.length === 1
}

export async function leerPropuestaPerfil(sb: SupabaseClient, conversacionId: string, docenteId: string): Promise<AccionPendientePerfil | null> {
  const { data, error } = await sb.from('conversaciones_chat').select('accion_pendiente').eq('id', conversacionId).eq('docente_id', docenteId).is('eliminada_en', null).maybeSingle()
  const a = !error ? (data as { accion_pendiente?: AccionPendientePerfil | null } | null)?.accion_pendiente : null
  return a && a.tipo === 'actualizar_perfil' ? a : null
}

export async function limpiarPropuestaPerfil(sb: SupabaseClient, conversacionId: string, docenteId: string): Promise<void> {
  await sb.from('conversaciones_chat').update({ accion_pendiente: null }).eq('id', conversacionId).eq('docente_id', docenteId)
}

// Validación server-side de la confirmación: la propuesta pendiente debe ser
// la que el asistente acaba de mostrar (huella del último mensaje) y estar
// vigente.
export function validarConfirmacion(a: AccionPendientePerfil | null, ultimoMensajeAsistente: string | null, ahora = Date.now()): 'valida' | 'vencida' | 'sin_propuesta' {
  if (!a || !ultimoMensajeAsistente || a.huella !== huellaPropuesta(ultimoMensajeAsistente)) return 'sin_propuesta'
  return Date.parse(a.expira_en) > ahora ? 'valida' : 'vencida'
}
