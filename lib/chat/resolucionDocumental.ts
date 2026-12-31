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

export { aclaracionDocumentoValida, contratoAclaracion, FORMATOS_PENDIENTES, OPERACIONES_PENDIENTES, type AclaracionDocumentoTurno, type CambioPendiente, type OperacionPendiente } from './contratoAclaracion'
import { aclaracionDocumentoValida, canonico, contratoDelTextoCrudo, type AclaracionDocumentoTurno } from './contratoAclaracion'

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
  // La versión GUARDADA pedida expresamente: solo las planeaciones aprobadas;
  // el BORRADOR pedido expresamente: solo los documentos de la conversación.
  const conversacion = entrada.mencion.origen === 'guardada' ? [] : candidatosNombrados(entrada.historial.mensajes, entrada.mencion)
  const buscoGuardadas = entrada.mencion.origen !== 'borrador' && buscaPlaneacionesGuardadas(entrada.mencion)
  let planeaciones: PlaneacionCandidata[] = []
  if (buscoGuardadas) {
    if (!entrada.grupoId) return { completo: false }
    const leidas = await planeacionesCandidatas(sb, entrada.grupoId, entrada.mencion.nombre!)
    if (leidas === null) return { completo: false }
    planeaciones = leidas
  }
  return { completo: true, buscoGuardadas, resultado: resolverNombrado(entrada.historial.mensajes, entrada.conversacionId, conversacion, planeaciones) }
}

// ESTADO de la aclaración del servidor (autoridad: turnos_chat, de solo lectura
// para el cliente), sin contar mensajes del docente:
//   - pendiente: es el ÚLTIMO mensaje del asistente de la conversación, lo
//     escribió un turno COMPLETADO del servidor cuyo texto crudo contiene
//     exactamente ese contrato, y ningún turno posterior se completó. Un turno
//     posterior FALLIDO o interrumpido no la consume ni la cancela;
//   - ninguna: después hay otro mensaje del asistente (se ejecutó, se canceló,
//     se repitió como una aclaración nueva o la sustituyó otra solicitud), o el
//     último mensaje no es una aclaración del servidor;
//   - incierta: una lectura falló, la copia del turno no coincide o un turno
//     posterior se completó sin mensaje: no se ejecuta nada ni se reconstruye
//     por inferencia.
// metadatos (mensaje y turno) separados del contrato persistible.
export type AclaracionPendiente = { contrato: AclaracionDocumentoTurno; mensajeId: string; turnoId: string }
export type EstadoAclaracion = ({ estado: 'pendiente' } & AclaracionPendiente) | { estado: 'ninguna' } | { estado: 'incierta'; motivo: string }
export async function estadoAclaracionPendiente(sb: SupabaseClient, conversacionId: string): Promise<EstadoAclaracion> {
  const incierta = (motivo: string): EstadoAclaracion => ({ estado: 'incierta', motivo })
  try {
    const u = await sb.from('mensajes_chat').select('id, contenido').eq('conversacion_id', conversacionId).eq('rol', 'asistente').order('creado_en', { ascending: false }).limit(1)
    if (u.error || !Array.isArray(u.data)) return incierta('lectura_mensajes')
    const ultimo = (u.data as { id: string; contenido: Record<string, unknown> | null }[])[0]
    if (!ultimo?.contenido?.aclaracionDocumento) return { estado: 'ninguna' }
    const guardada = aclaracionDocumentoValida(ultimo.contenido.aclaracionDocumento)
    const prefijo = `${conversacionId}:turno-`
    // Aclaraciones históricas escritas por el cliente: no se continúan.
    if (!guardada || !ultimo.id.startsWith(prefijo)) return { estado: 'ninguna' }
    const turnoId = ultimo.id.slice(prefijo.length)
    const t = await sb.from('turnos_chat').select('texto_crudo, estado, creado_en').eq('id', turnoId).eq('conversacion_id', conversacionId).maybeSingle()
    if (t.error) return incierta('lectura_turno')
    const turno = t.data as { texto_crudo?: string | null; estado?: string; creado_en?: string } | null
    if (!turno || turno.estado !== 'completed' || typeof turno.texto_crudo !== 'string' || !turno.creado_en) return incierta('turno_de_la_aclaracion')
    const delTurno = contratoDelTextoCrudo(turno.texto_crudo)
    if (!delTurno || canonico(delTurno) !== canonico(guardada)) return incierta('copia_distinta')
    const posteriores = await sb.from('turnos_chat').select('id, estado').eq('conversacion_id', conversacionId).gt('creado_en', turno.creado_en)
    if (posteriores.error || !Array.isArray(posteriores.data)) return incierta('lectura_turnos_posteriores')
    if ((posteriores.data as { estado: string }[]).some((x) => x.estado === 'completed')) return incierta('turno_completado_sin_mensaje')
    return { estado: 'pendiente', contrato: delTurno, mensajeId: ultimo.id.slice(conversacionId.length + 1), turnoId }
  } catch {
    return incierta('excepcion')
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
