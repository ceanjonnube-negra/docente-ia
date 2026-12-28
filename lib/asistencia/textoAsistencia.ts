// lib/asistencia/textoAsistencia.ts
//
// Respuestas deterministas de asistencia por periodo. Siempre dicen el
// periodo consultado y distinguen sin registros, registros parciales y cero
// faltas registradas; nunca afirman nada de días u alumnos sin registro.

import type { AlumnoPeriodo, AsistenciaPeriodo } from './asistenciaPeriodo'
import { fechaLegible, type PeriodoAsistencia } from './periodoAsistencia'

export type ConsultaAsistenciaGrupo = { categoria: 'faltas' | 'retardos' | 'presentes' | 'total' | null; nivel: 'cantidad' | 'nombres' | 'resumen' | 'completo' | null; ranking: boolean }

const mayuscula = (t: string) => t.charAt(0).toUpperCase() + t.slice(1)
export function cuando(p: PeriodoAsistencia): string {
  if (p.tipo === 'dia' || p.tipo === 'rango') return p.etiqueta
  if (p.tipo === 'trimestre') return `en el ${p.etiqueta}`
  return `en ${p.etiqueta}`
}
const plural = (n: number, uno: string, varios: string) => `${n} ${n === 1 ? uno : varios}`
const dias = (n: number) => plural(n, 'día con registro', 'días con registro')

function textoSinRegistros(d: AsistenciaPeriodo, sujeto = 'del grupo'): string {
  const anio = (f: string) => f.slice(0, 4) !== d.periodo.hasta.slice(0, 4)
  return `No hay registros de asistencia ${sujeto} ${cuando(d.periodo)}.${d.ultimoRegistro ? ` El último registro es del ${fechaLegible(d.ultimoRegistro, anio(d.ultimoRegistro))}.` : ' Todavía no hay ningún registro de asistencia de este grupo en el ciclo.'}`
}

export function notaCobertura(d: AsistenciaPeriodo): string {
  if (d.cobertura !== 'parcial') return ''
  const partes: string[] = []
  if (d.alumnosIncompletos > 0) partes.push(`${plural(d.alumnosIncompletos, 'alumno no tiene', 'alumnos no tienen')} registro en todos los días registrados`)
  if (d.diasHabiles !== null && d.fechasConRegistro.length < d.diasHabiles) partes.push(`solo ${d.fechasConRegistro.length} de ${d.diasHabiles} días hábiles tienen registro`)
  return ` Los registros de ese periodo están incompletos (${partes.join(' y ')}): las cifras solo cubren lo registrado.`
}

const lista = (nombres: string[]) => nombres.join(', ')
const conConteo = (as: AlumnoPeriodo[], campo: 'faltas' | 'retardos') => as.filter((a) => a[campo] > 0).sort((a, b) => b[campo] - a[campo] || a.nombre.localeCompare(b.nombre))

export function textoAsistenciaGrupo(d: AsistenciaPeriodo, c: ConsultaAsistenciaGrupo, totalAlumnos: number): string {
  if (c.categoria === 'total' && !c.ranking) return `El grupo tiene ${plural(totalAlumnos, 'alumno', 'alumnos')} en total.`
  if (d.cobertura === 'sin_registros') return textoSinRegistros(d)
  const C = mayuscula(cuando(d.periodo))
  const nota = notaCobertura(d)
  if (d.porDia && !c.ranking) {
    const pd = d.porDia
    const sinRegistro = pd.sinRegistro.length ? ` ${plural(pd.sinRegistro.length, 'alumno no tiene', 'alumnos no tienen')} registro ese día.` : ''
    if (c.categoria === 'faltas') return `${C}: ${pd.faltas.length ? (c.nivel === 'cantidad' ? plural(pd.faltas.length, 'falta registrada', 'faltas registradas') : `faltaron ${lista(pd.faltas)}`) : 'no hay faltas registradas'}.${sinRegistro}`
    if (c.categoria === 'retardos') return `${C}: ${pd.retardos.length ? (c.nivel === 'cantidad' ? plural(pd.retardos.length, 'retardo registrado', 'retardos registrados') : `llegaron tarde ${lista(pd.retardos)}`) : 'no hay retardos registrados'}.${sinRegistro}`
    if (c.categoria === 'presentes') return `${C}: ${pd.presentes.length ? (c.nivel === 'cantidad' ? plural(pd.presentes.length, 'presente', 'presentes') : `estuvieron presentes ${lista(pd.presentes)}`) : 'nadie aparece como presente'}.${sinRegistro}`
    const resumen = [plural(pd.presentes.length, 'presente', 'presentes'), plural(pd.faltas.length, 'falta', 'faltas'), plural(pd.retardos.length, 'retardo', 'retardos'), ...(pd.justificadas.length ? [plural(pd.justificadas.length, 'justificada', 'justificadas')] : []), ...(pd.sinRegistro.length ? [`${pd.sinRegistro.length} sin registro`] : [])]
    const nombres = [...(pd.faltas.length ? [`Faltaron: ${lista(pd.faltas)}.`] : []), ...(pd.retardos.length ? [`Con retardo: ${lista(pd.retardos)}.`] : [])]
    return `${C}: ${resumen.join(', ')}.${nombres.length ? ` ${nombres.join(' ')}` : ''}`
  }
  const encabezado = `${C}, con ${dias(d.fechasConRegistro.length)}`
  const campo = c.categoria === 'retardos' ? 'retardos' : 'faltas'
  const conCampo = conConteo(d.alumnos, campo)
  const palabra = campo === 'faltas' ? ['falta', 'faltas'] as const : ['retardo', 'retardos'] as const
  if (c.ranking || c.nivel === 'nombres' || (c.categoria === 'faltas' || c.categoria === 'retardos') && c.nivel !== 'cantidad' && c.nivel !== 'resumen' && c.nivel !== 'completo') {
    if (!conCampo.length) return `${encabezado}: no hay ${palabra[1]} registrad${campo === 'faltas' ? 'as' : 'os'}.${nota}`
    const [primero, ...resto] = conCampo
    const empatados = conCampo.filter((a) => a[campo] === primero[campo])
    const cabeza = empatados.length > 1
      ? `con más ${palabra[1]} están ${lista(empatados.map((a) => a.nombre))} (${plural(primero[campo], palabra[0], palabra[1])} cada uno)`
      : `${campo === 'faltas' ? 'quien más faltó' : 'quien más retardos tiene'} es ${primero.nombre} (${plural(primero[campo], palabra[0], palabra[1])})`
    const siguen = resto.filter((a) => a[campo] < primero[campo]).slice(0, 9)
    return `${encabezado}: ${cabeza}.${siguen.length ? ` Le siguen: ${siguen.map((a) => `${a.nombre} (${a[campo]})`).join(', ')}.` : ''}${nota}`
  }
  const total = (k: 'faltas' | 'retardos' | 'presentes' | 'justificadas') => d.alumnos.reduce((n, a) => n + a[k], 0)
  if (c.nivel === 'cantidad' && (c.categoria === 'faltas' || c.categoria === 'retardos')) {
    const t = total(campo)
    return `${encabezado}: ${t ? `se registraron ${plural(t, palabra[0], palabra[1])} de ${plural(conCampo.length, 'alumno', 'alumnos')}` : `no hay ${palabra[1]} registrad${campo === 'faltas' ? 'as' : 'os'}`}.${nota}`
  }
  const top = conConteo(d.alumnos, 'faltas').slice(0, 3)
  const j = total('justificadas')
  return `${encabezado}: ${total('presentes')} asistencias, ${total('faltas')} faltas, ${total('retardos')} retardos${j ? ` y ${j} justificadas` : ''}.${top.length ? ` Más faltas: ${top.map((a) => `${a.nombre} (${a.faltas})`).join(', ')}.` : ''}${nota}`
}

export function textoAsistenciaAlumno(d: AsistenciaPeriodo, alumnoId: string, nombreDetectado: string | null): string {
  const a = d.alumnos.find((x) => x.alumnoId === alumnoId)
  if (!a) return `${nombreDetectado ?? 'Ese alumno'} no está inscrito en el grupo activo, así que no consulté su asistencia.`
  if (d.cobertura === 'sin_registros') return textoSinRegistros(d)
  if (!a.dias) return `${a.nombre} no tiene registros de asistencia ${cuando(d.periodo)}, aunque el grupo tiene ${dias(d.fechasConRegistro.length)}.`
  const faltantes = d.fechasConRegistro.length - a.dias
  const habiles = d.diasHabiles !== null && d.fechasConRegistro.length < d.diasHabiles ? ` Solo ${d.fechasConRegistro.length} de ${d.diasHabiles} días hábiles tienen registro en el grupo.` : ''
  return `${mayuscula(cuando(d.periodo))}, ${a.nombre} tiene ${plural(a.faltas, 'falta', 'faltas')}, ${plural(a.retardos, 'retardo', 'retardos')}${a.justificadas ? ` y ${plural(a.justificadas, 'justificada', 'justificadas')}` : ''} en ${dias(a.dias)}.${faltantes > 0 ? ` No tiene registro en ${faltantes} de los ${d.fechasConRegistro.length} días registrados del grupo.` : ''}${habiles}`
}
