// lib/calendario/calendarioServidor.ts
//
// SERVER: lectura del calendario escolar para la interpretación canónica
// (calendarioCanonico.ts). Con el cliente del docente (RLS: sus eventos y los
// oficiales compartidos). Una falla de lectura nunca inventa un calendario:
// sin eventos no hay cobertura y las fechas quedan pendientes.

import type { SupabaseClient } from '@supabase/supabase-js'
import { crearCalendarioCanonico, entornoActual, type AmbitoCalendario, type CalendarioCanonico, type EventoCalendarioFila } from './calendarioCanonico'

export const COLUMNAS_CALENDARIO = 'id, titulo, fecha, fecha_fin, tipo, descripcion, audiencia, nivel_educativo, entidad, ciclo, procedencia, es_sep, user_id'

// Nivel educativo del grupo y entidad de su institución (datos existentes).
export async function ambitoDelGrupo(sb: SupabaseClient, grupoId: string | null): Promise<AmbitoCalendario> {
  const entorno = entornoActual()
  if (!grupoId) return { nivel: null, entidad: null, entorno }
  const { data: grupo } = await sb.from('grupos').select('nivel_educativo, institucion_id').eq('id', grupoId).maybeSingle()
  const g = grupo as { nivel_educativo: string | null; institucion_id: string | null } | null
  let entidad: string | null = null
  if (g?.institucion_id) {
    const { data: inst } = await sb.from('instituciones').select('estado').eq('id', g.institucion_id).maybeSingle()
    entidad = (inst as { estado: string | null } | null)?.estado?.trim() || null
  }
  return { nivel: g?.nivel_educativo?.trim().toLowerCase() || null, entidad, entorno }
}

// Eventos que TOCAN el intervalo (un rango que empezó antes también cuenta).
export async function eventosCalendarioDelIntervalo(sb: SupabaseClient, desde: string, hasta: string): Promise<EventoCalendarioFila[]> {
  const { data, error } = await sb
    .from('calendario_eventos')
    .select(COLUMNAS_CALENDARIO)
    .lte('fecha', hasta)
    .or(`fecha.gte.${desde},fecha_fin.gte.${desde}`)
    .order('fecha', { ascending: true })
  if (error) {
    console.error('[CALENDARIO] no se pudo leer el calendario escolar:', error.message)
    return []
  }
  return (data ?? []) as EventoCalendarioFila[]
}

export async function cargarCalendarioCanonico(
  sb: SupabaseClient,
  opciones: { grupoId: string | null; desde: string; hasta: string }
): Promise<{ calendario: CalendarioCanonico; eventos: EventoCalendarioFila[]; ambito: AmbitoCalendario }> {
  const [ambito, eventos] = await Promise.all([
    ambitoDelGrupo(sb, opciones.grupoId),
    eventosCalendarioDelIntervalo(sb, opciones.desde, opciones.hasta),
  ])
  return { calendario: crearCalendarioCanonico(eventos, ambito), eventos, ambito }
}
