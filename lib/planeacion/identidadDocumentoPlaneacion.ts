// lib/planeacion/identidadDocumentoPlaneacion.ts
//
// Identidad de planeación del documento activo del Chat: a qué versión
// CANÓNICA (planeacion_versiones) corresponde el documento que el docente
// tiene delante. Sin IA y sin leer el formato del texto visible.
//
// - Vínculo estructurado (migración 20261231000007): el mensaje del asistente
//   que entregó la versión (aprobación o publicación de un ajuste) guarda
//   contenido.planeacionVersion. Solo lo escribe el servidor (la base lo
//   valida y lo protege del cliente); aquí se REVALIDA al leer con la sesión
//   del docente (RLS), sobre la fila canónica que validarReferente ya leyó: la
//   versión existe, es de ese docente, su planeación es suya, el contenido es
//   idéntico al documento canónico del mensaje y el grupo es el activo. Un vínculo que no pasa es «inválido»: nunca se degrada en silencio
//   a una edición genérica.
// - Mensajes históricos (sin vínculo): igualdad EXACTA del documento con una
//   ÚNICA versión del grupo activo del docente, MÁS evidencia de su origen en
//   esta conversación: la versión se aprobó desde ella (borrador_clave de esta
//   conversación) o es la versión consultada que la conversación registró
//   (planeacion_activa). Igual contenido sin esa evidencia (o con varias
//   versiones iguales) es «incierta»: no se vincula.
// - planeacion_activa solo aporta contexto (evidencia de consulta); nunca
//   sustituye la identidad del referente.

import type { SupabaseClient } from '@supabase/supabase-js'
import { esReferenciaPlaneacion } from './consultaPlaneaciones'

export type OperacionVinculo = 'aprobacion' | 'publicacion'
export type PlaneacionVersionMensaje = { planeacionId: string; versionId: string; numero: number; operacion: OperacionVinculo }

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/
export function leerPlaneacionVersionMensaje(v: unknown): PlaneacionVersionMensaje | null {
  const p = v as Partial<PlaneacionVersionMensaje> | null
  if (!p || typeof p !== 'object' || Object.keys(p).some((k) => !['planeacionId', 'versionId', 'numero', 'operacion'].includes(k))) return null
  if (typeof p.planeacionId !== 'string' || !UUID.test(p.planeacionId) || typeof p.versionId !== 'string' || !UUID.test(p.versionId)) return null
  if (!Number.isInteger(p.numero) || (p.numero as number) < 1 || (p.numero as number) > 999_999 || (p.operacion !== 'aprobacion' && p.operacion !== 'publicacion')) return null
  return { planeacionId: p.planeacionId, versionId: p.versionId, numero: p.numero as number, operacion: p.operacion }
}

export type IdentidadPlaneacionReferente =
  | { estado: 'vinculada' | 'historica'; planeacionId: string; versionId: string; numero: number; vigente: boolean; versionVigente: number; nombre: string; contenido: string }
  // El documento es de una planeación, pero de otro grupo (no se modifica desde aquí).
  | { estado: 'otro_grupo'; planeacionId: string; numero: number; nombre: string }
  // Vínculo presente que no se pudo comprobar: falla cerrada para modificar.
  | { estado: 'invalida'; motivo: string }
  // Contenido igual a una versión, sin evidencia suficiente de origen.
  | { estado: 'incierta' }
  // No se pudo leer lo necesario para decidir (red, RLS): falla cerrada al modificar.
  | { estado: 'no_verificable' }
  // No es una planeación guardada (documento genérico o borrador).
  | { estado: 'sin_identidad' }

type FilaVersion = { id: string; planeacion_id: string; numero: number; contenido: string | null; borrador_clave: string | null; grupo_id: string }
type FilaPlaneacion = { id: string; grupo_id: string; version: number; nombre: string | null; docente_id: string }

// Vínculo de un mensaje que va a ENTREGAR una versión ya publicada (servidor):
// solo si el contenido que se guarda con el mensaje es idéntico al de la versión.
export async function vinculoDeVersionPublicada(sb: SupabaseClient, docenteId: string, planeacionId: string, numero: number, contenidoDocumento: string, operacion: OperacionVinculo): Promise<PlaneacionVersionMensaje | null> {
  const { data } = await sb.from('planeacion_versiones').select('id, contenido').eq('planeacion_id', planeacionId).eq('docente_id', docenteId).eq('numero', numero).maybeSingle()
  const v = data as { id: string; contenido: string | null } | null
  return v && v.contenido === contenidoDocumento ? { planeacionId, versionId: v.id, numero, operacion } : null
}

// Resolución sobre la fila CANÓNICA del referente ya leída y validada
// (validarReferente: su documento y su vínculo, en una sola lectura).
// La versión recién PUBLICADA por un ajuste (servidor), por su identificador:
// su vínculo y su contenido canónico, que el mensaje de la publicación lleva
// como documento (el mismo contrato que la primera aprobación).
export async function vinculoDeVersionPorId(sb: SupabaseClient, docenteId: string, versionId: string, operacion: OperacionVinculo): Promise<{ vinculo: PlaneacionVersionMensaje; contenido: string } | null> {
  const { data } = await sb.from('planeacion_versiones').select('id, planeacion_id, numero, contenido').eq('id', versionId).eq('docente_id', docenteId).maybeSingle()
  const v = data as { id: string; planeacion_id: string; numero: number; contenido: string | null } | null
  if (!v?.contenido) return null
  const vinculo = leerPlaneacionVersionMensaje({ planeacionId: v.planeacion_id, versionId: v.id, numero: v.numero, operacion })
  return vinculo ? { vinculo, contenido: v.contenido } : null
}

export async function resolverPlaneacionDelReferente(sb: SupabaseClient, e: { docenteId: string; grupoActivoId: string | null; conversacionId: string | null; documento: string | null; vinculo: { presente: boolean; valor: unknown } | null }): Promise<IdentidadPlaneacionReferente> {
  if (!e.conversacionId || !e.documento?.trim() || !e.vinculo) return { estado: 'sin_identidad' }
  const texto = e.documento
  const planeacionDe = async (id: string) => {
    const { data, error } = await sb.from('planeaciones').select('id, grupo_id, version, nombre, docente_id').eq('id', id).maybeSingle()
    return error ? undefined : (data as FilaPlaneacion | null)
  }
  const identidad = (estado: 'vinculada' | 'historica', v: FilaVersion, p: FilaPlaneacion): IdentidadPlaneacionReferente =>
    p.grupo_id !== e.grupoActivoId
      ? { estado: 'otro_grupo', planeacionId: p.id, numero: v.numero, nombre: p.nombre ?? '' }
      : { estado, planeacionId: p.id, versionId: v.id, numero: v.numero, vigente: p.version === v.numero, versionVigente: p.version, nombre: p.nombre ?? '', contenido: v.contenido! }

  if (e.vinculo.presente) {
    const vinculo = leerPlaneacionVersionMensaje(e.vinculo.valor)
    if (!vinculo) return { estado: 'invalida', motivo: 'forma' }
    const { data, error } = await sb.from('planeacion_versiones').select('id, planeacion_id, numero, contenido, borrador_clave, grupo_id').eq('id', vinculo.versionId).eq('docente_id', e.docenteId).maybeSingle()
    if (error) return { estado: 'no_verificable' }
    const v = data as FilaVersion | null
    if (!v || v.planeacion_id !== vinculo.planeacionId || v.numero !== vinculo.numero) return { estado: 'invalida', motivo: 'version' }
    // El documento canónico del mensaje es la versión exacta.
    if (v.contenido === null || v.contenido !== texto) return { estado: 'invalida', motivo: 'contenido' }
    const p = await planeacionDe(v.planeacion_id)
    if (p === undefined) return { estado: 'no_verificable' }
    if (!p || p.docente_id !== e.docenteId || p.version < v.numero) return { estado: 'invalida', motivo: 'planeacion' }
    return identidad('vinculada', v, p)
  }

  // Histórico: igualdad exacta y única en el grupo activo + evidencia de origen.
  if (!e.grupoActivoId) return { estado: 'sin_identidad' }
  const { data: filas, error: errorVersiones } = await sb.from('planeacion_versiones').select('id, planeacion_id, numero, contenido, borrador_clave, grupo_id').eq('docente_id', e.docenteId).eq('grupo_id', e.grupoActivoId)
  if (errorVersiones) return { estado: 'no_verificable' }
  const iguales = ((filas ?? []) as FilaVersion[]).filter((v) => v.contenido !== null && v.contenido === texto)
  if (!iguales.length) return { estado: 'sin_identidad' }
  if (iguales.length > 1) return { estado: 'incierta' }
  const v = iguales[0]
  const aprobadaAqui = !!v.borrador_clave?.startsWith(`msg:${e.conversacionId}:`)
  let consultadaAqui = false
  if (!aprobadaAqui) {
    const { data, error } = await sb.from('conversaciones_chat').select('planeacion_activa').eq('id', e.conversacionId).maybeSingle()
    if (error) return { estado: 'no_verificable' }
    const ref = (data as { planeacion_activa?: unknown } | null)?.planeacion_activa
    consultadaAqui = esReferenciaPlaneacion(ref) && ref.planeacionId === v.planeacion_id && ref.numero === v.numero
  }
  if (!aprobadaAqui && !consultadaAqui) return { estado: 'incierta' }
  const p = await planeacionDe(v.planeacion_id)
  if (p === undefined) return { estado: 'no_verificable' }
  if (!p || p.docente_id !== e.docenteId || p.version < v.numero) return { estado: 'incierta' }
  return identidad('historica', v, p)
}

export const resueltaComoPlaneacion = (i: IdentidadPlaneacionReferente | null): i is Extract<IdentidadPlaneacionReferente, { estado: 'vinculada' | 'historica' }> => !!i && (i.estado === 'vinculada' || i.estado === 'historica')

// Mensajes para el docente cuando un documento de planeación no se puede
// modificar desde aquí (sin degradarlo a una edición genérica).
export function mensajeIdentidadNoModificable(i: IdentidadPlaneacionReferente): string | null {
  if (i.estado === 'otro_grupo') return `Este documento es la versión ${i.numero} de «${i.nombre}», que pertenece a otro grupo. Cambia a ese grupo para ajustarla.`
  if (i.estado === 'invalida') return 'No pude verificar a qué planeación guardada corresponde este documento, así que no lo modifico. Pídeme el cambio indicando el nombre de la planeación como aparece en Planeación.'
  if (i.estado === 'no_verificable') return 'No pude verificar este documento en este momento, así que no lo modifico. Intenta de nuevo en unos segundos.'
  if (i.estado === 'incierta') return 'Este documento coincide con una planeación guardada, pero no puedo confirmar cuál. Dime el nombre de la planeación como aparece en Planeación y aplico ahí el cambio.'
  return null
}
export function mensajeVersionNoVigente(i: Extract<IdentidadPlaneacionReferente, { estado: 'vinculada' | 'historica' }>): string {
  return `Este documento es la versión ${i.numero} de «${i.nombre}»; la versión vigente es la ${i.versionVigente}. No ajusto una versión anterior sobre la vigente: pídeme el cambio sobre la versión ${i.versionVigente}.`
}
