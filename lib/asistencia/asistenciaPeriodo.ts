// lib/asistencia/asistenciaPeriodo.ts
//
// Asistencia de un periodo, solo con datos canónicos y con la sesión del
// docente (RLS): inscripciones activas del grupo activo (y su ciclo) y sus
// registros en asistencia_registro. Una sola lectura del periodo para todo
// el grupo; lo individual se deriva de ella. Nunca se infiere asistencia de
// un registro que no existe:
//   sin_registros — ningún registro del grupo en el periodo;
//   parcial       — hay registros, pero faltan alumnos en algunos de los días
//                   registrados o (con calendario oficial cargado) hay días
//                   hábiles sin ningún registro;
//   completa      — todos los alumnos tienen registro en cada día registrado
//                   (y, con calendario, en cada día hábil).

import type { SupabaseClient } from '@supabase/supabase-js'
import { clasificarEstadoAsistencia, inscripcionesActivasConNombre } from '@/lib/motorContexto'
import { leerTodasLasFilas } from '@/lib/lecturaCompleta'
import type { PeriodoAsistencia } from './periodoAsistencia'
import { sumarDias } from './periodoAsistencia'

export type AlumnoPeriodo = { alumnoId: string; inscripcionId: string; nombre: string; presentes: number; faltas: number; retardos: number; justificadas: number; dias: number }
export type CoberturaAsistencia = 'sin_registros' | 'parcial' | 'completa'
export type AsistenciaPeriodo = {
  periodo: PeriodoAsistencia
  alumnos: AlumnoPeriodo[]
  fechasConRegistro: string[]
  cobertura: CoberturaAsistencia
  // Alumnos sin registro en alguno de los días registrados del grupo.
  alumnosIncompletos: number
  // Días hábiles del periodo según el calendario oficial cargado (lunes a
  // viernes sin festivos, vacaciones, suspensiones ni CTE); null si el
  // docente no tiene calendario oficial cargado o el periodo es el ciclo.
  diasHabiles: number | null
  // Último registro del grupo hasta el fin del periodo (para «sin registros»).
  ultimoRegistro: string | null
  // Estado de cada alumno en un periodo de un solo día (para nombres).
  porDia: { presentes: string[]; faltas: string[]; retardos: string[]; justificadas: string[]; sinRegistro: string[] } | null
}

const SIN_CLASES = /festiv|vacacion|suspensi|cte|consejo/i

async function diasHabilesDelPeriodo(sb: SupabaseClient, desde: string, hasta: string): Promise<number | null> {
  // Solo con calendario oficial cargado: sin él no se afirma cuántos días hubo clases.
  const { data, error } = await sb.from('calendario_eventos').select('fecha, tipo').eq('es_sep', true).gte('fecha', desde).lte('fecha', hasta)
  if (error) return null
  const { count } = await sb.from('calendario_eventos').select('id', { count: 'exact', head: true }).eq('es_sep', true)
  if (!count) return null
  const sinClases = new Set((data || []).filter((e: { tipo: string | null }) => SIN_CLASES.test(e.tipo ?? '')).map((e: { fecha: string }) => e.fecha))
  let n = 0
  for (let f = desde; f <= hasta; f = sumarDias(f, 1)) {
    const d = new Date(`${f}T00:00:00Z`).getUTCDay()
    if (d !== 0 && d !== 6 && !sinClases.has(f)) n++
  }
  return n
}

export async function asistenciaDelPeriodo(sb: SupabaseClient, p: { grupoId: string; cicloEscolarId: string | null; periodo: PeriodoAsistencia }): Promise<AsistenciaPeriodo> {
  const { periodo } = p
  const roster = await inscripcionesActivasConNombre(sb, p.grupoId, p.cicloEscolarId)
  const ids = Array.from(roster.porInscripcion.keys())
  const vacio: AsistenciaPeriodo = { periodo, alumnos: [], fechasConRegistro: [], cobertura: 'sin_registros', alumnosIncompletos: 0, diasHabiles: null, ultimoRegistro: null, porDia: null }
  if (!ids.length) return vacio

  const registros = await leerTodasLasFilas<{ id: string; inscripcion_id: string; estatus: string; fecha: string }>((conConteo) => {
    let q = sb.from('asistencia_registro').select('id, inscripcion_id, estatus, fecha', conConteo ? { count: 'exact' } : undefined).in('inscripcion_id', ids).lte('fecha', periodo.hasta)
    if (periodo.desde) q = q.gte('fecha', periodo.desde)
    return q
  })

  const alumnos = new Map<string, AlumnoPeriodo>(Array.from(roster.porInscripcion, ([inscripcionId, a]) => [inscripcionId, { alumnoId: a.alumnoId, inscripcionId, nombre: a.nombre, presentes: 0, faltas: 0, retardos: 0, justificadas: 0, dias: 0 }]))
  const fechas = new Set<string>()
  const diasPorInscripcion = new Map<string, Set<string>>()
  for (const r of registros) {
    const a = alumnos.get(r.inscripcion_id)
    if (!a) continue
    fechas.add(r.fecha)
    const dias = diasPorInscripcion.get(r.inscripcion_id) ?? new Set<string>()
    if (dias.has(r.fecha)) continue // un registro por alumno y día
    dias.add(r.fecha)
    diasPorInscripcion.set(r.inscripcion_id, dias)
    a.dias++
    const estado = clasificarEstadoAsistencia(r.estatus)
    if (estado === 'presente') a.presentes++
    else if (estado === 'falta') a.faltas++
    else if (estado === 'retardo') a.retardos++
    else if (r.estatus === 'justificada') a.justificadas++
  }
  const fechasConRegistro = [...fechas].sort()
  const lista = [...alumnos.values()]
  const alumnosIncompletos = lista.filter((a) => a.dias < fechasConRegistro.length).length

  let ultimoRegistro: string | null = fechasConRegistro[fechasConRegistro.length - 1] ?? null
  if (!ultimoRegistro) {
    const { data } = await sb.from('asistencia_registro').select('fecha').in('inscripcion_id', ids).lte('fecha', periodo.hasta).order('fecha', { ascending: false }).limit(1)
    ultimoRegistro = (data?.[0] as { fecha?: string } | undefined)?.fecha ?? null
  }
  const diasHabiles = periodo.desde && fechasConRegistro.length ? await diasHabilesDelPeriodo(sb, periodo.desde, periodo.hasta) : null
  const cobertura: CoberturaAsistencia = !fechasConRegistro.length ? 'sin_registros'
    : alumnosIncompletos > 0 || (diasHabiles !== null && fechasConRegistro.length < diasHabiles) ? 'parcial' : 'completa'

  let porDia: AsistenciaPeriodo['porDia'] = null
  if (periodo.desde && periodo.desde === periodo.hasta) {
    porDia = { presentes: [], faltas: [], retardos: [], justificadas: [], sinRegistro: [] }
    const estadoDelDia = new Map(registros.filter((r) => r.fecha === periodo.desde).map((r) => [r.inscripcion_id, r.estatus]))
    for (const a of lista) {
      const e = estadoDelDia.get(a.inscripcionId)
      const oficial = clasificarEstadoAsistencia(e)
      if (oficial === 'presente') porDia.presentes.push(a.nombre)
      else if (oficial === 'falta') porDia.faltas.push(a.nombre)
      else if (oficial === 'retardo') porDia.retardos.push(a.nombre)
      else if (e === 'justificada') porDia.justificadas.push(a.nombre)
      else porDia.sinRegistro.push(a.nombre)
    }
  }
  return { periodo, alumnos: lista, fechasConRegistro, cobertura, alumnosIncompletos, diasHabiles, ultimoRegistro, porDia }
}
