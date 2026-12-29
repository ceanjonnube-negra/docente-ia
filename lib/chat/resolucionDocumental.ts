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
import { candidatosNombrados, resolverNombrado, type MencionDocumento, type OpcionDocumento, type PlaneacionCandidata, type ResolucionNombrada } from '@/lib/asistente/versiones'

export type AclaracionDocumentoTurno = { instruccion: string; opciones: OpcionDocumento[] }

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

// Aclaración sobre cuál documento que el servidor guardó con el ÚLTIMO
// mensaje del asistente (con sus opciones cerradas, validadas por
// completar_turno_chat). Solo la respuesta inmediata la continúa: después de
// ella no hay otro mensaje del docente que el de este turno.
const ID = /^[A-Za-z0-9:_-]{1,200}$/
export function aclaracionDocumentoValida(v: unknown): AclaracionDocumentoTurno | null {
  if (!v || typeof v !== 'object') return null
  const a = v as Record<string, unknown>
  if (typeof a.instruccion !== 'string' || !a.instruccion.trim() || a.instruccion.length > 2000 || !Array.isArray(a.opciones) || a.opciones.length < 2 || a.opciones.length > 100) return null
  const opciones = a.opciones.filter((o): o is OpcionDocumento => !!o && typeof o === 'object' && ((o as OpcionDocumento).fuente === 'conversacion' || (o as OpcionDocumento).fuente === 'planeacion') && typeof (o as OpcionDocumento).id === 'string' && ID.test((o as OpcionDocumento).id) && typeof (o as OpcionDocumento).titulo === 'string')
  return opciones.length === a.opciones.length ? { instruccion: a.instruccion, opciones } : null
}
export async function aclaracionDocumentoPendiente(sb: SupabaseClient, conversacionId: string): Promise<AclaracionDocumentoTurno | null> {
  try {
    const { data, error } = await sb.from('mensajes_chat').select('rol, contenido').eq('conversacion_id', conversacionId).order('creado_en', { ascending: false }).limit(3)
    if (error || !Array.isArray(data)) return null
    const filas = data as { rol: string; contenido: Record<string, unknown> | null }[]
    const i = filas.findIndex((f) => f.rol === 'asistente')
    if (i === -1 || filas.slice(0, i).filter((f) => f.rol === 'usuario').length > 1) return null
    return aclaracionDocumentoValida(filas[i].contenido?.aclaracionDocumento)
  } catch {
    return null
  }
}
