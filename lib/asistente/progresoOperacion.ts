// lib/asistente/progresoOperacion.ts
//
// Progreso de operaciones complejas del Chat (compartido cliente/servidor):
// extensión compatible del stream de texto de /api/chat. Cuando el servidor
// ya decidió (Nivel0) que la solicitud es una operación larga, abre la
// respuesta de inmediato (lib/chat/operacionChat.ts) y la acompaña con
// marcadores que el cliente quita siempre y nunca muestra, lee en voz ni
// guarda:
// - [[OPERACION:base64(json)]]: PROGRESO real — empezó una etapa (o un
//   reintento de ella), con el límite que el servidor aplica a esa etapa
//   (null: la acota solo el límite global de la operación).
// - [[LATIDO]]: ACTIVIDAD del transporte — la conexión sigue viva. No es
//   progreso: nunca extiende el límite de una etapa.
// - [[ERROR_OPERACION:base64(texto)]]: la operación terminó sin resultado;
//   el texto es el aviso para el docente (un estado de la interfaz, nunca
//   un mensaje del asistente).
// Sin porcentajes: solo etapas reales.

import type { TipoDocumentoOperacion } from './confirmacionOperacion'

export type EtapaOperacion = 'redaccion' | 'archivo'
export type IntencionOperacion = 'editar' | 'entregar' | 'crear'
export type FormatoOperacion = 'word' | 'pdf' | 'powerpoint' | 'excel'
// intencion/formato/referenteId: lo que el servidor ya decidió (Nivel0 y el
// referente validado). Opcionales: un evento sin ellos sigue siendo válido.
export type EventoOperacion = {
  operacion: 'documento'
  etapa: EtapaOperacion
  limiteMs: number | null
  intencion?: IntencionOperacion
  formato?: FormatoOperacion
  referenteId?: string
  // Tipo del documento referente según su título (ver confirmacionOperacion.ts).
  documento?: TipoDocumentoOperacion
}
const DOCUMENTOS: readonly string[] = ['actividad', 'examen', 'planeacion', 'rubrica', 'citatorio', 'documento']
const INTENCIONES: readonly string[] = ['editar', 'entregar', 'crear']
const FORMATOS: readonly string[] = ['word', 'pdf', 'powerpoint', 'excel']
const ID_REFERENTE = /^[A-Za-z0-9:_-]{1,200}$/

const PATRON_OPERACION = /\[\[OPERACION:([A-Za-z0-9+/=]*)\]\]/g
const PATRON_LATIDO = /\[\[LATIDO\]\]/g
const PATRON_ERROR_OPERACION = /\[\[ERROR_OPERACION:([A-Za-z0-9+/=]*)\]\]/
export const INICIOS_MARCADOR_OPERACION = ['[[OPERACION:', '[[LATIDO]]', '[[ERROR_OPERACION:']

function aBase64(texto: string): string {
  let binario = ''
  for (const b of new TextEncoder().encode(texto)) binario += String.fromCharCode(b)
  return btoa(binario)
}
function deBase64(b64: string): string | null {
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(Uint8Array.from(atob(b64), (c) => c.charCodeAt(0)))
  } catch {
    return null
  }
}

export function marcadorOperacion(evento: EventoOperacion): string {
  return `[[OPERACION:${aBase64(JSON.stringify(evento))}]]`
}
export function marcadorLatido(): string {
  return '[[LATIDO]]'
}
export function marcadorErrorOperacion(aviso: string): string {
  return `[[ERROR_OPERACION:${aBase64(aviso)}]]`
}

function leerEvento(b64: string): EventoOperacion | null {
  const json = deBase64(b64)
  if (!json) return null
  try {
    const e = JSON.parse(json) as Partial<EventoOperacion>
    if (e.operacion !== 'documento' || (e.etapa !== 'redaccion' && e.etapa !== 'archivo')) return null
    const limiteMs = typeof e.limiteMs === 'number' && Number.isFinite(e.limiteMs) && e.limiteMs > 0 ? e.limiteMs : null
    return {
      operacion: 'documento',
      etapa: e.etapa,
      limiteMs,
      ...(typeof e.intencion === 'string' && INTENCIONES.includes(e.intencion) ? { intencion: e.intencion } : {}),
      ...(typeof e.formato === 'string' && FORMATOS.includes(e.formato) ? { formato: e.formato } : {}),
      ...(typeof e.referenteId === 'string' && ID_REFERENTE.test(e.referenteId) ? { referenteId: e.referenteId } : {}),
      ...(typeof e.documento === 'string' && DOCUMENTOS.includes(e.documento) ? { documento: e.documento } : {}),
    }
  } catch {
    return null
  }
}

// Texto sin los marcadores de progreso y actividad (completos), con el
// último evento de progreso y la cantidad de eventos (cada uno es una etapa
// o un reintento nuevo), y el aviso de error si la operación falló (cadena,
// vacía si no trae texto; null si no falló).
export function leerProgresoOperacion(texto: string): { texto: string; ultimo: EventoOperacion | null; eventos: number; error: string | null } {
  let ultimo: EventoOperacion | null = null
  let eventos = 0
  const sinProgreso = texto.replace(PATRON_OPERACION, (_m, b64: string) => {
    const e = leerEvento(b64)
    if (e) { ultimo = e; eventos++ }
    return ''
  }).replace(PATRON_LATIDO, '')
  const error = sinProgreso.match(PATRON_ERROR_OPERACION)
  return {
    texto: error ? sinProgreso.replace(error[0], '') : sinProgreso,
    ultimo,
    eventos,
    error: error ? (deBase64(error[1]) ?? '').trim() : null,
  }
}

export function sinMarcadoresDeOperacion(texto: string): string {
  return leerProgresoOperacion(texto).texto
}

// Texto parcial (llegado por fragmentos): además, un marcador de progreso o
// de error cortado al final con parte de su contenido («[[OPERACION:eyJ»)
// nunca se ve. Los inicios cortados («[[OPER», «[[LATI») los quita
// sinTextoFinalParcial.
export function sinProgresoParcial(texto: string): string {
  return leerProgresoOperacion(texto).texto.replace(/\[\[(?:OPERACION|ERROR_OPERACION):[A-Za-z0-9+/=]*\]?$/, '')
}

export function tieneErrorDeOperacion(texto: string): boolean {
  return PATRON_ERROR_OPERACION.test(texto)
}
