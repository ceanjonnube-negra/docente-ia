// lib/asistencia/asistenciaPeriodo.ts
//
// Asistencia de un periodo, solo con datos canónicos y con la sesión del
// docente (RLS): la composición HISTÓRICA del grupo en su ciclo
// (inscripcionesDelGrupo: activas, bajas y traslados) y sus registros en
// asistencia_registro. Una sola lectura del periodo para todo el grupo; lo
// individual, el texto y la gráfica se derivan de ella. Nunca se infiere
// asistencia de un registro que no existe:
//   sin_registros — ningún registro del grupo en el periodo;
//   parcial       — hay registros, pero faltan alumnos en algunos de los días
//                   registrados o (con calendario oficial cargado) hay días
//                   hábiles sin ningún registro;
//   completa      — todos los alumnos tienen registro en cada día registrado
//                   (y, con calendario, en cada día hábil).

import type { SupabaseClient } from '@supabase/supabase-js'
import { clasificarEstadoAsistencia, inscripcionesActivasConNombre } from '@/lib/motorContexto'
import { inscripcionesDelGrupo } from '@/lib/seguimiento/historialAcademico'
import { fechaISOHoy } from '@/lib/tiempo/TimeService'
import { leerTodasLasFilas } from '@/lib/lecturaCompleta'
import type { PeriodoAsistencia } from './periodoAsistencia'
import { fechaLegible, sumarDias } from './periodoAsistencia'

// vigencia: estado ACTUAL del alumno en el grupo (activo, dado de baja o
// trasladado a otro grupo del ciclo). bajaRegistrada: fecha local en que el
// sistema REGISTRÓ la baja o el traslado (captura, no fecha administrativa
// efectiva); null si sigue activo o si la baja no tiene fecha.
// esperados: días registrados del grupo dentro de su pertenencia temporal
// (desde su inscripción o su primer registro real, hasta su baja o su último
// registro real); null si no puede determinarse (baja sin fecha).
export type VigenciaAlumno = 'activo' | 'baja' | 'traslado'
export type AlumnoPeriodo = { alumnoId: string; inscripcionId: string; nombre: string; presentes: number; faltas: number; retardos: number; justificadas: number; dias: number; vigencia: VigenciaAlumno; bajaRegistrada: string | null; esperados: number | null }
export type CoberturaAsistencia = 'sin_registros' | 'parcial' | 'completa'
export type AsistenciaPeriodo = {
  periodo: PeriodoAsistencia
  alumnos: AlumnoPeriodo[]
  fechasConRegistro: string[]
  cobertura: CoberturaAsistencia
  // Alumnos sin registro en alguno de los días registrados del grupo en que
  // pertenecían a él (solo los de pertenencia determinable).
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

// Identificación DISCRETA de quien ya no está en la lista actual (la misma
// para el texto y la gráfica): «(baja)» o «(trasladado)» junto al nombre, y su
// vigencia con la fecha en que se REGISTRÓ (captura del sistema).
export const nombreConVigencia = (a: Pick<AlumnoPeriodo, 'nombre' | 'vigencia'>) => (a.vigencia === 'activo' ? a.nombre : `${a.nombre} (${a.vigencia === 'traslado' ? 'trasladado' : 'baja'})`)
export const vigenciaRegistrada = (a: Pick<AlumnoPeriodo, 'vigencia' | 'bajaRegistrada'>): string | null =>
  a.vigencia === 'activo' ? null : `${a.vigencia === 'traslado' ? 'Traslado' : 'Baja'} ${a.bajaRegistrada ? `registrado en el sistema el ${fechaLegible(a.bajaRegistrada)}` : 'sin fecha registrada'}`.replace(/^Baja registrado/, 'Baja registrada')

// Composición actual del grupo dentro del resultado (la lista vigente; los
// dados de baja o trasladados solo aportan sus registros reales del periodo).
export const alumnosActuales = (d: AsistenciaPeriodo) => d.alumnos.filter((a) => a.vigencia === 'activo').length

type Pertenencia = { alumnoId: string; nombre: string; inscripciones: string[]; vigencia: VigenciaAlumno; inicio: string | null; baja: string | null; bajaSinFecha: boolean }

// Composición del grupo para el periodo. Con ciclo: todas sus inscripciones
// del ciclo (inscripcionesDelGrupo), por alumno; sin ciclo, la lista activa
// (no se pueden separar ciclos, así que no se leen bajas).
async function composicionDelPeriodo(sb: SupabaseClient, grupoId: string, cicloEscolarId: string | null, zonaHoraria: string | null): Promise<Pertenencia[]> {
  if (!cicloEscolarId) {
    const roster = await inscripcionesActivasConNombre(sb, grupoId, null)
    return Array.from(roster.porInscripcion, ([id, a]) => ({ alumnoId: a.alumnoId, nombre: a.nombre, inscripciones: [id], vigencia: 'activo' as const, inicio: null, baja: null, bajaSinFecha: false }))
  }
  const local = (instante: string | null | undefined) => (instante ? fechaISOHoy(zonaHoraria, new Date(instante)) : null)
  const inscripciones = (await inscripcionesDelGrupo(sb, grupoId, cicloEscolarId)).filter((i) => !i.sinAlumno)
  const porAlumno = new Map<string, Pertenencia>()
  for (const i of inscripciones) {
    const activa = i.estatus === 'activo'
    const inicio = local(i.fechaInscripcion)
    const previa = porAlumno.get(i.alumnoId)
    const p: Pertenencia = previa ?? { alumnoId: i.alumnoId, nombre: i.nombre, inscripciones: [], vigencia: 'baja', inicio, baja: null, bajaSinFecha: false }
    p.inscripciones.push(i.inscripcionId)
    if (inicio && (!p.inicio || inicio < p.inicio)) p.inicio = inicio
    if (activa) { p.vigencia = 'activo'; p.baja = null; p.bajaSinFecha = false }
    else if (p.vigencia !== 'activo') {
      const baja = local(i.fechaBaja)
      if (!baja) p.bajaSinFecha = true
      else if (!p.baja || baja > p.baja) p.baja = baja
    }
    porAlumno.set(i.alumnoId, p)
  }
  const lista = [...porAlumno.values()]
  // Traslado: el alumno tiene otra inscripción ACTIVA en el mismo ciclo, en
  // otro grupo (trasladar_inscripcion deja la de origen como baja). Solo si
  // hay alumnos que ya no están en la lista.
  const fuera = lista.filter((p) => p.vigencia !== 'activo')
  if (fuera.length) {
    const { data, error } = await sb.from('inscripciones').select('alumno_id').eq('ciclo_escolar_id', cicloEscolarId).eq('estatus', 'activo').neq('grupo_id', grupoId).in('alumno_id', fuera.map((p) => p.alumnoId))
    if (error) throw error
    const trasladados = new Set(((data ?? []) as { alumno_id: string }[]).map((x) => x.alumno_id))
    for (const p of fuera) if (trasladados.has(p.alumnoId)) p.vigencia = 'traslado'
  }
  return lista
}

export async function asistenciaDelPeriodo(sb: SupabaseClient, p: { grupoId: string; cicloEscolarId: string | null; periodo: PeriodoAsistencia; zonaHoraria?: string | null }): Promise<AsistenciaPeriodo> {
  const { periodo } = p
  const composicion = await composicionDelPeriodo(sb, p.grupoId, p.cicloEscolarId, p.zonaHoraria ?? null)
  const ids = composicion.flatMap((a) => a.inscripciones)
  const vacio: AsistenciaPeriodo = { periodo, alumnos: [], fechasConRegistro: [], cobertura: 'sin_registros', alumnosIncompletos: 0, diasHabiles: null, ultimoRegistro: null, porDia: null }
  if (!ids.length) return vacio

  // TODOS los registros reales de las inscripciones del grupo en el periodo,
  // sea cual sea el estado actual de la inscripción.
  const registros = await leerTodasLasFilas<{ id: string; inscripcion_id: string; estatus: string; fecha: string }>((conConteo) => {
    let q = sb.from('asistencia_registro').select('id, inscripcion_id, estatus, fecha', conConteo ? { count: 'exact' } : undefined).in('inscripcion_id', ids).lte('fecha', periodo.hasta)
    if (periodo.desde) q = q.gte('fecha', periodo.desde)
    return q
  })
  const alumnoDe = new Map(composicion.flatMap((a) => a.inscripciones.map((i) => [i, a] as const)))
  const fechasDe = new Map<Pertenencia, Set<string>>()
  const conteos = new Map<Pertenencia, AlumnoPeriodo>()
  const nuevo = (a: Pertenencia): AlumnoPeriodo => ({ alumnoId: a.alumnoId, inscripcionId: a.inscripciones[0], nombre: a.nombre, presentes: 0, faltas: 0, retardos: 0, justificadas: 0, dias: 0, vigencia: a.vigencia, bajaRegistrada: a.vigencia === 'activo' ? null : a.baja, esperados: null })
  const fechas = new Set<string>()
  for (const r of registros) {
    const a = alumnoDe.get(r.inscripcion_id)
    if (!a) continue
    fechas.add(r.fecha)
    const dias = fechasDe.get(a) ?? new Set<string>()
    if (dias.has(r.fecha)) continue // un registro por alumno y día
    dias.add(r.fecha)
    fechasDe.set(a, dias)
    const c = conteos.get(a) ?? nuevo(a)
    conteos.set(a, c)
    c.dias++
    const estado = clasificarEstadoAsistencia(r.estatus)
    if (estado === 'presente') c.presentes++
    else if (estado === 'falta') c.faltas++
    else if (estado === 'retardo') c.retardos++
    else if (r.estatus === 'justificada') c.justificadas++
  }
  const fechasConRegistro = [...fechas].sort()
  // Primer y último registro REAL de cada inscripción, también fuera del
  // periodo, solo para quien tiene un alta o una baja registrada dentro o
  // después del inicio del periodo (una captura retroactiva o un registro
  // posterior a la baja amplían su pertenencia; nunca se supone). Solo se
  // leen los registros FUERA del periodo: los de dentro ya los trajo la
  // consulta principal (fechasDe) y se combinan con estos.
  const delimitados = composicion.filter((a) => (a.inicio && (!periodo.desde || a.inicio > periodo.desde)) || (a.vigencia !== 'activo' && a.baja && a.baja < periodo.hasta))
  const extremos = new Map<Pertenencia, { primero: string; ultimo: string }>()
  if (delimitados.length) {
    const ids = delimitados.flatMap((a) => a.inscripciones)
    const todas = await leerTodasLasFilas<{ id: string; inscripcion_id: string; fecha: string }>((conConteo) => {
      const q = sb.from('asistencia_registro').select('id, inscripcion_id, fecha', conConteo ? { count: 'exact' } : undefined).in('inscripcion_id', ids)
      return periodo.desde ? q.or(`fecha.lt.${periodo.desde},fecha.gt.${periodo.hasta}`) : q.gt('fecha', periodo.hasta)
    })
    for (const r of todas) {
      const a = alumnoDe.get(r.inscripcion_id)
      if (!a) continue
      const e = extremos.get(a)
      extremos.set(a, { primero: !e || r.fecha < e.primero ? r.fecha : e.primero, ultimo: !e || r.fecha > e.ultimo ? r.fecha : e.ultimo })
    }
  }
  // Pertenencia temporal (la ausencia de registro nunca es una falta): desde
  // su inscripción o su primer registro real (lo anterior), hasta su baja o
  // su último registro real (lo posterior); activo: sin fin. Sin fecha de
  // baja no se determina (sus registros cuentan, su cobertura no).
  const ventana = (a: Pertenencia): { desde: string | null; hasta: string | null } | null => {
    const propias = [...(fechasDe.get(a) ?? [])].sort()
    const e = extremos.get(a)
    const desde = [a.inicio, propias[0], e?.primero].filter((x): x is string => !!x).sort()[0] ?? null
    if (a.vigencia === 'activo') return { desde, hasta: null }
    if (a.bajaSinFecha && !a.baja) return null
    return { desde, hasta: [a.baja, propias[propias.length - 1], e?.ultimo].filter((x): x is string => !!x).sort().pop() ?? null }
  }
  const dentro = (v: { desde: string | null; hasta: string | null }, f: string) => (!v.desde || v.desde <= f) && (!v.hasta || f <= v.hasta)
  // Universo del periodo: quien tiene registros reales en él o pertenecía al
  // grupo durante él (inscripción no posterior y baja no anterior). Sin
  // pertenencia ni registros, no se incluye (no se reincorpora a nadie).
  const lista: AlumnoPeriodo[] = []
  const ventanas = new Map<AlumnoPeriodo, { desde: string | null; hasta: string | null } | null>()
  for (const a of composicion) {
    const v = ventana(a)
    const conRegistros = conteos.has(a)
    const pertenecia = !!v && (!v.desde || v.desde <= periodo.hasta) && (!v.hasta || !periodo.desde || v.hasta >= periodo.desde)
    if (!conRegistros && !pertenecia) continue
    const c = conteos.get(a) ?? nuevo(a)
    c.esperados = v ? fechasConRegistro.filter((f) => dentro(v, f)).length : null
    ventanas.set(c, v)
    lista.push(c)
  }
  const alumnosIncompletos = lista.filter((a) => a.esperados !== null && a.dias < a.esperados).length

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
    const dia = periodo.desde
    const estadoDelDia = new Map(registros.filter((r) => r.fecha === dia).map((r) => [alumnoDe.get(r.inscripcion_id), r.estatus]))
    for (const a of lista) {
      const e = estadoDelDia.get(alumnoDe.get(a.inscripcionId))
      const oficial = clasificarEstadoAsistencia(e)
      const nombre = nombreConVigencia(a)
      if (oficial === 'presente') porDia.presentes.push(nombre)
      else if (oficial === 'falta') porDia.faltas.push(nombre)
      else if (oficial === 'retardo') porDia.retardos.push(nombre)
      else if (e === 'justificada') porDia.justificadas.push(nombre)
      // Sin registro solo si ese día pertenecía al grupo (determinable).
      else { const v = ventanas.get(a); if (v && dentro(v, dia)) porDia.sinRegistro.push(nombre) }
    }
  }
  return { periodo, alumnos: lista, fechasConRegistro, cobertura, alumnosIncompletos, diasHabiles, ultimoRegistro, porDia }
}
