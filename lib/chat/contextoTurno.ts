// lib/chat/contextoTurno.ts
//
// Contexto del turno duradero que /api/chat está ejecutando (solo
// servidor). Lo que deba quedar ligado ATÓMICAMENTE al resultado del turno
// se difiere aquí y lo escribe completar_turno_chat en la misma transacción
// que el turno (y, con protocolo >= 1, que el mensaje del asistente). Hoy:
// los metadatos del borrador de ajuste (registrarAjuste), sin los cuales no
// se puede aprobar. Fuera de un turno (imágenes, archivos, voz, o sin la
// infraestructura de turnos) todo se escribe como siempre.

import { identidadAcademicaValida, type IdentidadAcademica } from '../planeacion/destinoAcademico'
import { leerPlaneacionVersionMensaje, type PlaneacionVersionMensaje } from '../planeacion/identidadDocumentoPlaneacion'
import type { CalidadEntrega } from '@/lib/verificacion/avisosCalidad'
import { AsyncLocalStorage } from 'node:async_hooks'
import type { FuenteConfirmada } from '@/lib/asistente/fuentesConfirmadas'
import type { Presentacion } from '@/lib/presentacion/contrato'
import type { Residual } from '@/lib/verificacion/advertencia'

export type AjusteDelTurno = { planeacionId: string; versionBase: number; grupoId: string; huella: string; formatoSolicitado?: 'word' | 'pdf' | null }
// Vínculo documental del mensaje del asistente con el documento activo ya
// validado (como mucho uno): versión nueva o archivo derivado. La raíz la
// calcula completar_turno_chat desde la identidad persistida del referente.
// restauraVersion: restauración de una versión o documento anterior decidida
// por el servidor (P2c); solo existe si queda persistida con el mensaje.
export type VinculoDocumental = { versionDe: string } | { documentoOrigenId: string } | { restauraVersion: string }
// Aclaración sobre versiones (P2c) que el servidor guarda con el mensaje.
export type AclaracionVersionTurno = { accion: 'consultar' | 'restaurar'; objetivo: 'anterior' | 'primera'; origenId: string; version?: string; otroDocumento?: string; previa?: string; varios?: boolean }
// identidad: requestId del cliente, id del turno y de su ejecución (para
// correlacionar la telemetría de uso; nunca contenido).
export type IdentidadTurno = { requestId: string; turnoId: string; ejecucionId: string }
// presentaciones: las que el servidor creó y emitió en este turno (MPI); son
// las únicas que se guardan, nunca las que aparezcan escritas en el texto.
// fuentes: procedencia que la ruta ya validó y presentó en ESTE turno; se
// guarda con el mensaje en completar_turno_chat (nunca la del cliente ni la
// que aparezca escrita en el texto generado).
// residuales: defectos objetivos del material DEFINITIVO (después de todas las
// reparaciones), calculados por la ruta; se guardan con el mensaje.
export type ContextoTurno = { conversacionId: string; ajuste: AjusteDelTurno | null; vinculo?: VinculoDocumental | null; presentaciones?: Presentacion[] | null; fuentes?: FuenteConfirmada[] | null; residuales?: Residual[] | null; calidad?: CalidadEntrega | null; comentario?: string | null; aclaracionVersion?: AclaracionVersionTurno | null; aclaracionDocumento?: AclaracionDocumentoTurno | null; precondicion?: (() => Promise<boolean>) | null; destinoAcademico?: IdentidadAcademica | null; planeacionVersion?: PlaneacionVersionMensaje | null; identidad?: IdentidadTurno }

const almacen = new AsyncLocalStorage<ContextoTurno>()

export function ejecutarEnTurno<T>(contexto: ContextoTurno, fn: () => T): T {
  return almacen.run(contexto, fn)
}

// true: el ajuste queda para completar_turno_chat (misma conversación del
// turno); false: no hay turno y el llamador lo escribe como siempre.
export function diferirAjusteAlTurno(conversacionId: string | null, ajuste: AjusteDelTurno): boolean {
  const contexto = almacen.getStore()
  if (!contexto || !conversacionId || contexto.conversacionId !== conversacionId) return false
  contexto.ajuste = ajuste
  return true
}

// true: el vínculo queda para completar_turno_chat (misma conversación del
// turno), en la misma transacción que el mensaje; false: no hay turno y el
// cliente lo reconcilia como siempre.
export function diferirVinculoAlTurno(conversacionId: string | null, vinculo: VinculoDocumental): boolean {
  const contexto = almacen.getStore()
  if (!contexto || !conversacionId || contexto.conversacionId !== conversacionId) return false
  contexto.vinculo = vinculo
  return true
}

// true: las presentaciones emitidas quedan para completar_turno_chat, en la
// misma transacción que el mensaje; false: no hay turno duradero.
export function diferirPresentacionesAlTurno(presentaciones: Presentacion[]): boolean {
  const contexto = almacen.getStore()
  if (!contexto) return false
  contexto.presentaciones = presentaciones
  return true
}

// true: las fuentes verificadas del turno quedan para completar_turno_chat
// (la última presentación gana, como el marcador); false: no hay turno.
export function diferirFuentesAlTurno(fuentes: FuenteConfirmada[]): boolean {
  const contexto = almacen.getStore()
  if (!contexto) return false
  contexto.fuentes = fuentes
  return true
}

// true: los residuales del material definitivo quedan para
// completar_turno_chat (el último cálculo gana); false: no hay turno.
export function diferirResidualesAlTurno(residuales: Residual[]): boolean {
  const contexto = almacen.getStore()
  if (!contexto) return false
  contexto.residuales = residuales
  return true
}

// true: el estado de calidad de la entrega (no un defecto) queda para
// completar_turno_chat (el último cálculo gana); false: no hay turno.
export function diferirCalidadAlTurno(calidad: CalidadEntrega | null): boolean {
  const contexto = almacen.getStore()
  if (!contexto) return false
  contexto.calidad = calidad
  return true
}

// true: el comentario de una respuesta compuesta (separado del documento por
// la ruta, lib/chat/comentarioDocumento.ts) queda para completar_turno_chat,
// en el mismo mensaje y fuera de su texto; false: no hay turno.
export function diferirComentarioAlTurno(comentario: string | null): boolean {
  const contexto = almacen.getStore()
  if (!contexto) return false
  contexto.comentario = comentario
  return true
}

// Aclaración sobre cuál documento (resolución documental del servidor).
// Forma única del contrato (resolucionDocumental): aclaración de documento o de
// la parte a editar (operación pendiente).
export type { AclaracionDocumentoTurno } from './contratoAclaracion'
import { contratoAclaracion, type AclaracionDocumentoTurno } from './contratoAclaracion'
// Límite de persistencia: solo el contrato construido y validado por
// contratoAclaracion (nunca metadatos de lectura); uno inválido no se guarda.
export function diferirAclaracionDocumentoAlTurno(aclaracion: AclaracionDocumentoTurno): boolean {
  const contexto = almacen.getStore()
  if (!contexto) return false
  const contrato = contratoAclaracion(aclaracion)
  if (!contrato) return false
  contexto.aclaracionDocumento = contrato
  return true
}

// Identidad académica CANÓNICA del documento que produce el turno (la resuelve
// el servidor; nunca la del cliente ni la del encabezado): se guarda con el
// mensaje del documento y en la copia de su turno. Una inválida no se guarda.
// true si quedó registrada (hay turno duradero).
export function diferirDestinoAlTurno(identidad: IdentidadAcademica): boolean {
  const contexto = almacen.getStore()
  if (!contexto) return false
  const valida = identidadAcademicaValida(identidad)
  if (!valida) return false
  contexto.destinoAcademico = valida
  return true
}

// Identidad de planeación del documento que ENTREGA el turno (la versión
// canónica que el servidor acaba de aprobar o publicar): se guarda con el
// mensaje, en la misma inserción; la base la valida contra la versión
// (20261231000007). true si quedó registrada (hay turno duradero).
export function diferirPlaneacionVersionAlTurno(vinculo: PlaneacionVersionMensaje): boolean {
  const contexto = almacen.getStore()
  const valido = leerPlaneacionVersionMensaje(vinculo)
  if (!contexto || !valido) return false
  contexto.planeacionVersion = valido
  return true
}

// Precondición que se evalúa INMEDIATAMENTE antes de persistir el resultado del
// turno (completar_turno_chat): si ya no se cumple (p. ej. la operación pendiente
// dejó de estar vigente o el documento cambió), el turno falla sin guardar nada.
// true si quedó registrada (hay turno duradero).
export function diferirPrecondicionAlTurno(precondicion: () => Promise<boolean>): boolean {
  const contexto = almacen.getStore()
  if (!contexto) return false
  contexto.precondicion = precondicion
  return true
}

// true: la aclaración sobre versiones queda para completar_turno_chat (con el
// mensaje); false: no hay turno duradero.
export function diferirAclaracionVersionAlTurno(aclaracion: AclaracionVersionTurno): boolean {
  const contexto = almacen.getStore()
  if (!contexto) return false
  contexto.aclaracionVersion = aclaracion
  return true
}

// true dentro de un turno duradero: su generación no depende del
// dispositivo, así que una desconexión no la cancela (ver
// lib/chat/cancelacionChat.ts).
export function enTurnoDuradero(): boolean {
  return almacen.getStore() !== undefined
}

// Identidad del turno duradero en curso (null fuera de un turno).
export function identidadDelTurno(): IdentidadTurno | null {
  return almacen.getStore()?.identidad ?? null
}
