// lib/chat/contratoAclaracion.ts
//
// CONTRATO PERSISTIBLE de una aclaración del servidor
// (mensajes_chat.contenido.aclaracionDocumento, validado por
// completar_turno_chat — migraciones 20261231000002 y 20261231000004): sobre
// cuál documento, o sobre cuál parte editar (operación pendiente). Un solo
// lugar construye, valida y serializa el contrato: toda rama que crea, repite
// o conserva una aclaración usa contratoAclaracion; los metadatos internos de
// lectura o ejecución (mensaje, turno) NUNCA forman parte del contrato.

import type { CambioSolicitado } from './edicionParcial'
import type { OpcionDocumento } from '../asistente/versiones'

// Operación PENDIENTE de una aclaración (el mismo contrato aclaracionDocumento,
// ampliado): la instrucción original completa, el documento exacto (mensaje
// canónico y huella del snapshot), el cambio con su alcance y restricciones
// (sin objetivo: lo resuelve la elección) y el formato pedido. La respuesta del
// docente solo elige el objetivo; nunca sustituye la instrucción.
export const OPERACIONES_PENDIENTES = ['sustituir', 'reformular', 'ampliar', 'resumir', 'corregir', 'eliminar', 'mover', 'agregar', 'actualizar'] as const
export const FORMATOS_PENDIENTES = ['word', 'pdf', 'powerpoint', 'excel'] as const
export type CambioPendiente = Omit<CambioSolicitado, 'objetivo' | 'referencia'>
// formatos (migración 20270101000001): TODOS los pedidos del mismo resultado,
// 2 a 4 sin repetir, con «formato» como el primero; sin ella, uno solo.
export type FormatoPendiente = (typeof FORMATOS_PENDIENTES)[number]
export type OperacionPendiente = { tipo: 'edicion'; documento: { id: string; huella: string }; cambio: CambioPendiente; formato?: FormatoPendiente; formatos?: FormatoPendiente[] }
export type AclaracionDocumentoTurno = { instruccion: string; opciones: OpcionDocumento[]; operacion?: OperacionPendiente }

// Aclaración sobre cuál documento (o cuál parte editar) que el servidor guardó
// con su ÚLTIMO mensaje. Claves CERRADAS y coherencia completa (misma forma que
// valida la base, migración 20261231000004).
const ID = /^[A-Za-z0-9:_-]{1,200}$/
const UNIDAD = /^\d{1,2}\.\d{1,2}(?:\.\d{1,2})?$/
const HUELLA = /^[0-9a-z]{1,10}-[0-9a-z]{1,8}-[0-9a-z]{1,8}$/
const ASPECTOS = ['enunciado', 'opciones', 'clave', 'explicacion']
const soloClaves = (o: object, permitidas: string[]) => Object.keys(o).every((k) => permitidas.includes(k))
const textoAcotado = (v: unknown, max: number) => typeof v === 'string' && v.trim().length > 0 && v.length <= max
function cambioPendienteValido(v: unknown): v is CambioPendiente {
  if (!v || typeof v !== 'object' || Array.isArray(v)) return false
  const c = v as Record<string, unknown>
  if (!soloClaves(c, ['operacion', 'aspecto', 'aspectos', 'opciones_protegidas', 'opcion', 'valor_anterior', 'valor_nuevo', 'destino', 'cantidad', 'total'])) return false
  if (!(OPERACIONES_PENDIENTES as readonly unknown[]).includes(c.operacion)) return false
  if (c.aspecto != null && !ASPECTOS.includes(c.aspecto as string)) return false
  if (c.aspectos != null && (!Array.isArray(c.aspectos) || c.aspectos.length > 4 || c.aspectos.some((a) => !ASPECTOS.includes(a as string)))) return false
  if (c.opciones_protegidas != null && (!Array.isArray(c.opciones_protegidas) || c.opciones_protegidas.length > 8 || c.opciones_protegidas.some((l) => typeof l !== 'string' || !/^[a-h]$/.test(l)))) return false
  if (c.opcion != null && (typeof c.opcion !== 'string' || !/^[a-h]$/.test(c.opcion))) return false
  if ((c.valor_anterior != null && !textoAcotado(c.valor_anterior, 300)) || (c.valor_nuevo != null && !textoAcotado(c.valor_nuevo, 300))) return false
  if (c.destino != null) return false
  if (c.cantidad != null && (!Number.isInteger(c.cantidad) || (c.cantidad as number) < 1 || (c.cantidad as number) > 20)) return false
  if (c.total != null && (typeof c.total !== 'number' || !Number.isFinite(c.total) || c.total <= 0 || c.total > 1000)) return false
  return true
}
function operacionValida(v: unknown): v is OperacionPendiente {
  if (!v || typeof v !== 'object' || Array.isArray(v)) return false
  const o = v as Record<string, unknown>
  if (!soloClaves(o, ['tipo', 'documento', 'cambio', 'formato', 'formatos']) || o.tipo !== 'edicion') return false
  const d = o.documento as Record<string, unknown> | null
  if (!d || typeof d !== 'object' || !soloClaves(d, ['id', 'huella']) || typeof d.id !== 'string' || !ID.test(d.id) || typeof d.huella !== 'string' || !HUELLA.test(d.huella)) return false
  if (o.formato !== undefined && !(FORMATOS_PENDIENTES as readonly unknown[]).includes(o.formato)) return false
  if (o.formatos !== undefined && (o.formato === undefined || !Array.isArray(o.formatos) || o.formatos.length < 2 || o.formatos.length > 4
    || o.formatos.some((f) => !(FORMATOS_PENDIENTES as readonly unknown[]).includes(f)) || new Set(o.formatos).size !== o.formatos.length || o.formatos[0] !== o.formato)) return false
  return cambioPendienteValido(o.cambio)
}
export function aclaracionDocumentoValida(v: unknown): AclaracionDocumentoTurno | null {
  if (!v || typeof v !== 'object' || Array.isArray(v)) return null
  const a = v as Record<string, unknown>
  if (!soloClaves(a, ['instruccion', 'opciones', 'operacion'])) return null
  if (typeof a.instruccion !== 'string' || !a.instruccion.trim() || a.instruccion.length > 2000 || !Array.isArray(a.opciones) || a.opciones.length < 2 || a.opciones.length > 100) return null
  const opciones = a.opciones.filter((o): o is OpcionDocumento => !!o && typeof o === 'object' && soloClaves(o, ['fuente', 'id', 'titulo', 'unidad']) && ((o as OpcionDocumento).fuente === 'conversacion' || (o as OpcionDocumento).fuente === 'planeacion') && typeof (o as OpcionDocumento).id === 'string' && ID.test((o as OpcionDocumento).id) && typeof (o as OpcionDocumento).titulo === 'string' && (o as OpcionDocumento).titulo.length <= 300 && ((o as OpcionDocumento).unidad === undefined || (typeof (o as OpcionDocumento).unidad === 'string' && UNIDAD.test((o as OpcionDocumento).unidad!))))
  if (opciones.length !== a.opciones.length) return null
  // Coherencia: con unidades, todas las opciones son elementos DISTINTOS del
  // mismo documento de la conversación, que es el de la operación pendiente.
  const conUnidad = opciones.filter((o) => o.unidad !== undefined)
  if (conUnidad.length && (conUnidad.length !== opciones.length || opciones.some((o) => o.fuente !== 'conversacion' || o.id !== opciones[0].id) || new Set(opciones.map((o) => o.unidad)).size !== opciones.length)) return null
  if (a.operacion !== undefined && (!operacionValida(a.operacion) || !conUnidad.length || a.operacion.documento.id !== opciones[0].id)) return null
  if (conUnidad.length && a.operacion === undefined) return null
  return { instruccion: a.instruccion, opciones, ...(a.operacion !== undefined ? { operacion: a.operacion as OperacionPendiente } : {}) }
}
// Construcción del contrato persistible: SOLO los campos autorizados, copiados
// uno por uno (nunca por propagación de un objeto con metadatos) y validados
// con las mismas restricciones que la base. null si no cumple el contrato.
export function contratoAclaracion(entrada: { instruccion: string; opciones: readonly OpcionDocumento[]; operacion?: OperacionPendiente | null }): AclaracionDocumentoTurno | null {
  const op = entrada.operacion
  const cambio = op ? Object.fromEntries((['operacion', 'aspecto', 'aspectos', 'opciones_protegidas', 'opcion', 'valor_anterior', 'valor_nuevo', 'cantidad', 'total'] as const)
    .map((k) => [k, (op.cambio as Record<string, unknown>)[k]] as const).filter(([, v]) => v !== null && v !== undefined && !(Array.isArray(v) && !v.length))) as CambioPendiente : null
  const contrato = {
    instruccion: entrada.instruccion,
    opciones: entrada.opciones.map((o) => ({ fuente: o.fuente, id: o.id, titulo: o.titulo, ...(o.unidad !== undefined ? { unidad: o.unidad } : {}) })),
    ...(op && cambio ? { operacion: { tipo: op.tipo, documento: { id: op.documento.id, huella: op.documento.huella }, cambio, ...(op.formato ? { formato: op.formato } : {}), ...(op.formato && op.formatos && op.formatos.length > 1 ? { formatos: [...op.formatos] } : {}) } } : {}),
  }
  return aclaracionDocumentoValida(contrato)
}
// JSON con claves ordenadas (jsonb no conserva el orden de las claves).
export const canonico = (v: unknown): string => Array.isArray(v) ? `[${v.map(canonico).join(',')}]` : v && typeof v === 'object' ? `{${Object.keys(v).sort().map((k) => `${JSON.stringify(k)}:${canonico((v as Record<string, unknown>)[k])}`).join(',')}}` : JSON.stringify(v)
// Contrato que el servidor escribió en el texto crudo de su turno (marcador).
const PATRON_ACLARACION = /\[\[ACLARACION_DOCUMENTO:([A-Za-z0-9+/=]+)\]\]/
export function contratoDelTextoCrudo(crudo: string): AclaracionDocumentoTurno | null {
  const m = PATRON_ACLARACION.exec(crudo)
  if (!m) return null
  try { return aclaracionDocumentoValida(JSON.parse(Buffer.from(m[1], 'base64').toString('utf-8'))) } catch { return null }
}
