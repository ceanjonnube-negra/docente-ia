// lib/presentacion/recuperacion.ts
//
// Recuperación del contenido estructurado EXACTO de una presentación por su
// identidad, para una petición contextual («cambia la gráfica de antes…»).
// Se lee de mensajes_chat (persistencia canónica del mensaje, MPI-1C) con el
// cliente de Supabase de la SESIÓN DEL DOCENTE: RLS garantiza que solo ve sus
// propias conversaciones, y además se exige la conversación del turno. Nunca
// con el cliente de servicio. Se revalida antes de devolverla.

import type { SupabaseClient } from '@supabase/supabase-js'
import { PATRON_ID_PRESENTACION, type Presentacion } from './contrato'
import { leerPresentaciones } from './validar'

type ContenidoMensaje = { presentaciones?: unknown; fuentesConfirmadas?: unknown } | null

// Fuentes del mensaje leído (solo su clase importa para validar la procedencia).
function fuentesDe(v: unknown): { tipo: string }[] {
  return Array.isArray(v) ? v.map((f) => ({ tipo: typeof (f as { tipo?: unknown })?.tipo === 'string' ? (f as { tipo: string }).tipo : '' })) : []
}

// Pura: busca la presentación en los contenidos de mensajes ya leídos.
// Exactamente una coincidencia; cualquier ambigüedad devuelve null.
export function buscarPresentacion(contenidos: ContenidoMensaje[], id: string): Presentacion | null {
  if (!PATRON_ID_PRESENTACION.test(id)) return null
  const encontradas = contenidos.flatMap((c) => {
    return leerPresentaciones(c?.presentaciones, { fuentes: fuentesDe(c?.fuentesConfirmadas) }).validas.filter((p) => p.id === id)
  })
  return encontradas.length === 1 ? encontradas[0] : null
}

export async function recuperarPresentacion(sbDocente: SupabaseClient, conversacionId: string, id: string): Promise<Presentacion | null> {
  if (!PATRON_ID_PRESENTACION.test(id)) return null
  const { data, error } = await sbDocente
    .from('mensajes_chat')
    .select('contenido')
    .eq('conversacion_id', conversacionId)
    .eq('rol', 'asistente')
    .contains('contenido', { presentaciones: [{ id }] })
    .limit(2)
  if (error || !data) return null
  return buscarPresentacion((data as { contenido: ContenidoMensaje }[]).map((f) => f.contenido), id)
}
