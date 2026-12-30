// lib/chat/resolucionDocumental.ts
//
// Resolución documental UNIFICADA (servidor): una sola autoridad para el
// documento al que se refiere el docente cuando no es el activo. Nivel0
// describe la mención (regla 30: tipo, nombre, orden); un detector solo
// aporta parámetros. Aquí se identifican los candidatos, en este orden de
// fuentes, todas leídas con el cliente del docente (RLS):
//   1. los documentos de ESTA conversación (historial canónico paginado:
//      raíces documentales y sus versiones), sin limitarlos al grupo activo;
//   2. las planeaciones aprobadas del grupo activo que coinciden por nombre;
// y se unen por IDENTIDAD canónica (borrador_clave «msg:<conversación>:<id>»),
// nunca por título. Una fuente que no se pudo leer deja la resolución
// INCOMPLETA: nunca se responde «no encontré» ni se elige en su lugar.

import type { SupabaseClient } from '@supabase/supabase-js'
import type { MensajeConversacion } from '@/lib/asistente/tipos'
import { listarPlaneaciones } from '@/lib/planeacion/persistencia'
import { coincidenciasPorNombre } from '@/lib/planeacion/consultaPlaneaciones'
import type { CambioSolicitado } from '@/lib/chat/edicionParcial'
import { huellaDe } from '@/lib/chat/parches'
import { resolverDocumentoVigente } from '@/lib/asistente/persistencia'
import { cargarHistorialCanonico, candidatosNombrados, resolverNombrado, type MencionDocumento, type OpcionDocumento, type PlaneacionCandidata, type ResolucionNombrada } from '@/lib/asistente/versiones'

// Operación PENDIENTE de una aclaración (el mismo contrato aclaracionDocumento,
// ampliado): la instrucción original completa, el documento exacto (mensaje
// canónico y huella del snapshot), el cambio con su alcance y restricciones
// (sin objetivo: lo resuelve la elección) y el formato pedido. La respuesta del
// docente solo elige el objetivo; nunca sustituye la instrucción.
export const OPERACIONES_PENDIENTES = ['sustituir', 'reformular', 'ampliar', 'resumir', 'corregir', 'eliminar', 'mover', 'agregar', 'actualizar'] as const
export const FORMATOS_PENDIENTES = ['word', 'pdf', 'powerpoint', 'excel'] as const
export type CambioPendiente = Omit<CambioSolicitado, 'objetivo' | 'referencia'>
export type OperacionPendiente = { tipo: 'edicion'; documento: { id: string; huella: string }; cambio: CambioPendiente; formato?: (typeof FORMATOS_PENDIENTES)[number] }
export type AclaracionDocumentoTurno = { instruccion: string; opciones: OpcionDocumento[]; operacion?: OperacionPendiente }

// ¿La mención puede ser una planeación aprobada? (planeación nombrada, o un
// nombre sin tipo). Con un orden («la segunda») es de la conversación.
export function buscaPlaneacionesGuardadas(mencion: MencionDocumento): boolean {
  return !!mencion.nombre && !mencion.ordinal && (mencion.tipo === 'planeacion' || mencion.tipo === null)
}

async function planeacionesCandidatas(sb: SupabaseClient, grupoId: string, nombre: string): Promise<PlaneacionCandidata[] | null> {
  try {
    const r = await listarPlaneaciones({ supabase: sb }, { grupo_id: grupoId })
    if (!r.ok) return null
    const coinciden = coincidenciasPorNombre(r.datos, nombre)
    if (!coinciden.length) return []
    const ids = coinciden.map((p) => p.id)
    const [propias, versiones] = await Promise.all([
      sb.from('planeaciones').select('id, borrador_clave').in('id', ids),
      sb.from('planeacion_versiones').select('planeacion_id, borrador_clave').in('planeacion_id', ids),
    ])
    if (propias.error || versiones.error) return null
    const claves = new Map<string, string[]>(ids.map((id) => [id, []]))
    for (const f of (propias.data ?? []) as { id: string; borrador_clave: string | null }[]) if (f.borrador_clave) claves.get(f.id)?.push(f.borrador_clave)
    for (const f of (versiones.data ?? []) as { planeacion_id: string; borrador_clave: string | null }[]) if (f.borrador_clave) claves.get(f.planeacion_id)?.push(f.borrador_clave)
    return coinciden.map((p) => ({ id: p.id, nombre: p.nombre ?? '', claves: claves.get(p.id) ?? [] }))
  } catch {
    return null
  }
}

export type ResultadoResolucion = { completo: false } | { completo: true; resultado: ResolucionNombrada; buscoGuardadas: boolean }

export async function resolverDocumentoNombrado(sb: SupabaseClient, entrada: { conversacionId: string; grupoId: string | null; mencion: MencionDocumento; historial: { mensajes: MensajeConversacion[]; completo: boolean } }): Promise<ResultadoResolucion> {
  if (!entrada.historial.completo) return { completo: false }
  const conversacion = candidatosNombrados(entrada.historial.mensajes, entrada.mencion)
  const buscoGuardadas = buscaPlaneacionesGuardadas(entrada.mencion)
  let planeaciones: PlaneacionCandidata[] = []
  if (buscoGuardadas) {
    if (!entrada.grupoId) return { completo: false }
    const leidas = await planeacionesCandidatas(sb, entrada.grupoId, entrada.mencion.nombre!)
    if (leidas === null) return { completo: false }
    planeaciones = leidas
  }
  return { completo: true, buscoGuardadas, resultado: resolverNombrado(entrada.historial.mensajes, entrada.conversacionId, conversacion, planeaciones) }
}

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
  if (!soloClaves(o, ['tipo', 'documento', 'cambio', 'formato']) || o.tipo !== 'edicion') return false
  const d = o.documento as Record<string, unknown> | null
  if (!d || typeof d !== 'object' || !soloClaves(d, ['id', 'huella']) || typeof d.id !== 'string' || !ID.test(d.id) || typeof d.huella !== 'string' || !HUELLA.test(d.huella)) return false
  if (o.formato !== undefined && !(FORMATOS_PENDIENTES as readonly unknown[]).includes(o.formato)) return false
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
// Aclaración pendiente: la del ÚLTIMO mensaje del asistente, seguida a lo sumo
// por el mensaje del docente de este turno. La AUTORIDAD es la copia del turno
// del servidor (turnos_chat, de solo lectura para el cliente): el mensaje debe
// ser el de ese turno completado de ESTA conversación y su aclaración debe ser
// idéntica a la que el servidor escribió en su texto crudo. Un contenido
// alterado desde el cliente no se continúa.
const PATRON_ACLARACION = /\[\[ACLARACION_DOCUMENTO:([A-Za-z0-9+/=]+)\]\]/
export type AclaracionPendiente = AclaracionDocumentoTurno & { mensajeId: string }
// JSON con claves ordenadas (jsonb no conserva el orden de las claves).
const canonico = (v: unknown): string => Array.isArray(v) ? `[${v.map(canonico).join(',')}]` : v && typeof v === 'object' ? `{${Object.keys(v).sort().map((k) => `${JSON.stringify(k)}:${canonico((v as Record<string, unknown>)[k])}`).join(',')}}` : JSON.stringify(v)
export async function aclaracionDocumentoPendiente(sb: SupabaseClient, conversacionId: string): Promise<AclaracionPendiente | null> {
  try {
    const { data, error } = await sb.from('mensajes_chat').select('id, rol, contenido').eq('conversacion_id', conversacionId).order('creado_en', { ascending: false }).limit(3)
    if (error || !Array.isArray(data)) return null
    const filas = data as { id: string; rol: string; contenido: Record<string, unknown> | null }[]
    const i = filas.findIndex((f) => f.rol === 'asistente')
    if (i === -1 || filas.slice(0, i).filter((f) => f.rol === 'usuario').length > 1) return null
    const guardada = aclaracionDocumentoValida(filas[i].contenido?.aclaracionDocumento)
    const turnoId = filas[i].id.startsWith(`${conversacionId}:turno-`) ? filas[i].id.slice(`${conversacionId}:turno-`.length) : null
    if (!guardada || !turnoId) return null
    const t = await sb.from('turnos_chat').select('texto_crudo, estado').eq('id', turnoId).eq('conversacion_id', conversacionId).maybeSingle()
    const crudo = (t.data as { texto_crudo?: string | null; estado?: string } | null)
    if (t.error || crudo?.estado !== 'completed' || typeof crudo.texto_crudo !== 'string') return null
    const m = PATRON_ACLARACION.exec(crudo.texto_crudo)
    const delTurno = m ? aclaracionDocumentoValida(JSON.parse(Buffer.from(m[1], 'base64').toString('utf-8'))) : null
    if (!delTurno || canonico(delTurno) !== canonico(guardada)) return null
    return { ...delTurno, mensajeId: filas[i].id.slice(conversacionId.length + 1) }
  } catch {
    return null
  }
}

// ¿El documento de una operación pendiente sigue siendo el VIGENTE de la
// conversación (regla canónica sobre el historial completo, con RLS) y con la
// MISMA huella? Un historial incompleto no lo demuestra: false.
export async function documentoVigenteEs(sb: SupabaseClient, conversacionId: string, documento: { id: string; huella: string }): Promise<boolean> {
  try {
    const h = await cargarHistorialCanonico(sb, conversacionId)
    if (!h.completo) return false
    const v = resolverDocumentoVigente(h.mensajes)
    return !!v && !v.documento.noRecuperado && v.documento.id === documento.id && huellaDe(v.documento.texto) === documento.huella
  } catch {
    return false
  }
}
