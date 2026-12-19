// lib/chat/perfilDocenteChat.ts
//
// Protección de las modificaciones del perfil docente desde el Chat IA.
//
// 1. Actualizar el PERFIL (el grado y grupo que imparte el docente, base de
//    sus documentos) NO es cambiar el GRUPO ACTIVO (la Lista con la que
//    trabaja). Cambiar de grupo activo aún no está disponible desde el Chat:
//    se informa la limitación sin modificar datos.
// 2. Ninguna modificación del perfil se guarda sin confirmación explícita:
//    la propuesta (conversaciones_chat.accion_pendiente, con id único e
//    inmutable, huella del texto mostrado y vencimiento) solo la escriben
//    las RPC transaccionales de abajo. Solo un «sí» explícito que responde
//    INMEDIATAMENTE a esa propuesta la aplica, una sola vez; un «no» la
//    cancela; cualquier otro turno la deja sin efecto.

import { createHash } from 'node:crypto'
import type { SupabaseClient } from '@supabase/supabase-js'
import { normalizarConsulta } from './consultaCanonica'

export const VIGENCIA_PROPUESTA_PERFIL_MS = 10 * 60 * 1000

export type PerfilSolicitado = { grado: string | null; grupo: string | null }
export type AccionPendientePerfil = { tipo: 'actualizar_perfil'; id: string; grado: string | null; grupo: string | null; huella: string; expira_en: string }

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

// ---------- Acción pendiente: RPC transaccionales (migración 20261220000000) ----------
// Proponer, confirmar y cancelar se ejecutan con la sesión del docente
// (auth.uid() en la base). Confirmar bloquea la conversación, valida id,
// huella, propiedad y vencimiento, actualiza el perfil y consume la
// propuesta en una sola transacción (si la escritura falla, se revierte todo).
// La lectura (para conocer el id vigente) usa el cliente del servidor.
export type ResultadoConfirmacion = 'aplicada' | 'vencida' | 'no_vigente' | 'error'
export type ResultadoCancelacion = 'cancelada' | 'no_vigente' | 'error'
export const TEXTO_PROPUESTA_NO_VIGENTE = 'Esa propuesta ya no está vigente (ya se atendió o fue reemplazada por otra), así que no modifiqué tu perfil.'

export async function proponerCambioPerfil(sbDocente: SupabaseClient, conversacionId: string, p: PerfilSolicitado, texto: string): Promise<string | null> {
  const { data, error } = await sbDocente.rpc('perfil_proponer_cambio', { p_conversacion: conversacionId, p_grado: p.grado, p_grupo: p.grupo, p_huella: huellaPropuesta(texto), p_vigencia_segundos: VIGENCIA_PROPUESTA_PERFIL_MS / 1000 })
  return !error && typeof data === 'string' ? data : null
}

export async function leerPropuestaPerfil(sb: SupabaseClient, conversacionId: string, docenteId: string): Promise<AccionPendientePerfil | null> {
  const { data, error } = await sb.from('conversaciones_chat').select('accion_pendiente').eq('id', conversacionId).eq('docente_id', docenteId).is('eliminada_en', null).maybeSingle()
  const a = !error ? (data as { accion_pendiente?: AccionPendientePerfil | null } | null)?.accion_pendiente : null
  return a && a.tipo === 'actualizar_perfil' && typeof a.id === 'string' ? a : null
}

export async function confirmarCambioPerfil(sbDocente: SupabaseClient, conversacionId: string, a: AccionPendientePerfil): Promise<ResultadoConfirmacion> {
  const { data, error } = await sbDocente.rpc('perfil_confirmar_cambio', { p_conversacion: conversacionId, p_id: a.id, p_huella: a.huella })
  return !error && (data === 'aplicada' || data === 'vencida' || data === 'no_vigente') ? data : 'error'
}

export async function cancelarCambioPerfil(sbDocente: SupabaseClient, conversacionId: string, a: AccionPendientePerfil): Promise<ResultadoCancelacion> {
  const { data, error } = await sbDocente.rpc('perfil_cancelar_cambio', { p_conversacion: conversacionId, p_id: a.id, p_huella: a.huella })
  return !error && (data === 'cancelada' || data === 'no_vigente') ? data : 'error'
}

// La respuesta del docente se refiere a ESTA propuesta solo si la última
// respuesta del asistente es su texto (huella). El vencimiento y el consumo
// único los decide la base, con su reloj y su bloqueo.
export function respondeALaPropuesta(a: AccionPendientePerfil | null, ultimoMensajeAsistente: string | null): boolean {
  return !!a && !!ultimoMensajeAsistente && a.huella === huellaPropuesta(ultimoMensajeAsistente)
}
