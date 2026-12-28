// lib/asistencia/periodoAsistencia.ts
//
// Periodo de una consulta de asistencia, leído del texto del docente con
// reglas fijas (sin IA) y resuelto contra SU fecha local (sesion.fecha_actual,
// ya calculada con su zona horaria) y los periodos de evaluación del ciclo.
// Nunca se inventa un periodo: lo que no se puede resolver con certeza se
// aclara o se deja al flujo existente.

import { periodoEnTexto } from '@/lib/seguimiento/consultaHistorial'

export type TipoPeriodoAsistencia = 'dia' | 'semana' | 'mes' | 'trimestre' | 'ciclo' | 'rango'
// desde null: desde el primer registro del ciclo (solo «ciclo»).
export type PeriodoAsistencia = { tipo: TipoPeriodoAsistencia; desde: string | null; hasta: string; etiqueta: string }
export type PeriodoEvaluacionCiclo = { id: string; nombre: string; numero_periodo: number; fecha_inicio: string | null; fecha_fin: string | null }
export type ResolucionPeriodo =
  | { tipo: 'ninguno' }
  | { tipo: 'periodo'; periodo: PeriodoAsistencia; frase: string }
  | { tipo: 'aclaracion'; mensaje: string }

const MESES = ['enero', 'febrero', 'marzo', 'abril', 'mayo', 'junio', 'julio', 'agosto', 'septiembre', 'octubre', 'noviembre', 'diciembre']
const DIAS = ['domingo', 'lunes', 'martes', 'miércoles', 'jueves', 'viernes', 'sábado']
const MES = `(${MESES.join('|')}|setiembre)`
const numMes = (m: string) => (m === 'setiembre' ? 9 : MESES.indexOf(m) + 1)

export const normalizarPeriodo = (t: string) => t.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/[¿?¡!.,;:]/g, ' ').replace(/\s+/g, ' ').trim()

// ---------- Fechas ISO (sin zona: ya son la fecha local del docente) ----------
const aFecha = (iso: string) => { const [a, m, d] = iso.split('-').map(Number); return new Date(Date.UTC(a, m - 1, d)) }
const aIso = (f: Date) => f.toISOString().slice(0, 10)
export const sumarDias = (iso: string, n: number) => { const f = aFecha(iso); f.setUTCDate(f.getUTCDate() + n); return aIso(f) }
const diaSemana = (iso: string) => aFecha(iso).getUTCDay()
const ultimoDiaMes = (a: number, m: number) => new Date(Date.UTC(a, m, 0)).getUTCDate()
const iso = (a: number, m: number, d: number) => `${a}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`
const valida = (a: number, m: number, d: number) => m >= 1 && m <= 12 && d >= 1 && d <= ultimoDiaMes(a, m)

export function fechaLegible(f: string, conAnio = false): string {
  const [a, m, d] = f.split('-').map(Number)
  return `${d} de ${MESES[m - 1]}${conAnio ? ` de ${a}` : ''}`
}
const fechaConDia = (f: string) => `${DIAS[diaSemana(f)]} ${fechaLegible(f)}`
export function rangoLegible(desde: string, hasta: string): string {
  if (desde === hasta) return fechaConDia(desde)
  const [a1, m1] = desde.split('-').map(Number)
  const [a2, m2] = hasta.split('-').map(Number)
  if (a1 === a2 && m1 === m2) return `del ${Number(desde.slice(8))} al ${fechaLegible(hasta)}`
  return `del ${fechaLegible(desde, a1 !== a2)} al ${fechaLegible(hasta, a1 !== a2)}`
}

// Año de un día/mes sin año: la ocurrencia más reciente que no sea futura.
function anioReciente(m: number, d: number, hoy: string): number {
  const a = Number(hoy.slice(0, 4))
  return iso(a, m, d) <= hoy ? a : a - 1
}

function periodoDe(tipo: TipoPeriodoAsistencia, desde: string | null, hasta: string, etiqueta: string, hoy: string): ResolucionPeriodo | PeriodoAsistencia {
  if (desde && desde > hoy) return { tipo: 'aclaracion', mensaje: `${etiqueta} todavía no llega, así que no hay asistencia registrada.` }
  if (desde && hasta < desde) return { tipo: 'aclaracion', mensaje: 'El rango de fechas está invertido; dime la fecha inicial y la final.' }
  return { tipo, desde, hasta: hasta > hoy ? hoy : hasta, etiqueta }
}

type Candidato = { frase: string; resolver: () => ResolucionPeriodo | PeriodoAsistencia }

// ciclo: nombre del ciclo escolar de la sesión («2026-2027»), para nombrarlo
// en las aclaraciones; los periodos son siempre los de ESE ciclo.
export function periodoAsistenciaEnTexto(texto: string, hoy: string, periodos: PeriodoEvaluacionCiclo[] = [], ciclo: string | null = null): ResolucionPeriodo {
  const t = normalizarPeriodo(texto)
  const [aHoy, mHoy] = hoy.split('-').map(Number)
  const candidatos: Candidato[] = []
  const agregar = (re: RegExp, resolver: (m: RegExpMatchArray) => ResolucionPeriodo | PeriodoAsistencia) => {
    for (const m of t.matchAll(new RegExp(re.source, 'g'))) candidatos.push({ frase: m[0], resolver: () => resolver(m) })
  }
  // Rangos explícitos (antes que las fechas sueltas que contienen).
  agregar(new RegExp(`\\b(?:del|desde el) (\\d{1,2})(?: de ${MES})? (?:al|hasta el) (\\d{1,2}) de ${MES}(?: de (\\d{4}))?`), (m) => {
    const m2 = numMes(m[4]), m1 = m[2] ? numMes(m[2]) : m2
    const a2 = m[5] ? Number(m[5]) : anioReciente(m2, Number(m[3]), hoy)
    const a1 = m1 > m2 ? a2 - 1 : a2
    if (!valida(a1, m1, Number(m[1])) || !valida(a2, m2, Number(m[3]))) return { tipo: 'aclaracion', mensaje: 'Una de las fechas del rango no existe; revísala.' }
    const desde = iso(a1, m1, Number(m[1])), hasta = iso(a2, m2, Number(m[3]))
    return periodoDe('rango', desde, hasta, rangoLegible(desde, hasta), hoy)
  })
  agregar(new RegExp(`\\bentre el (\\d{1,2})(?: de ${MES})? y el (\\d{1,2}) de ${MES}(?: de (\\d{4}))?`), (m) => {
    const m2 = numMes(m[4]), m1 = m[2] ? numMes(m[2]) : m2
    const a2 = m[5] ? Number(m[5]) : anioReciente(m2, Number(m[3]), hoy)
    const a1 = m1 > m2 ? a2 - 1 : a2
    if (!valida(a1, m1, Number(m[1])) || !valida(a2, m2, Number(m[3]))) return { tipo: 'aclaracion', mensaje: 'Una de las fechas del rango no existe; revísala.' }
    const desde = iso(a1, m1, Number(m[1])), hasta = iso(a2, m2, Number(m[3]))
    return periodoDe('rango', desde, hasta, rangoLegible(desde, hasta), hoy)
  })
  agregar(new RegExp(`\\bdesde el (\\d{1,2}) de ${MES}(?: de (\\d{4}))?(?: hasta hoy)?(?! (?:al|hasta el))`), (m) => {
    const mes = numMes(m[2]), d = Number(m[1]), a = m[3] ? Number(m[3]) : anioReciente(mes, d, hoy)
    if (!valida(a, mes, d)) return { tipo: 'aclaracion', mensaje: 'Esa fecha no existe; revísala.' }
    const desde = iso(a, mes, d)
    return periodoDe('rango', desde, hoy, rangoLegible(desde, hoy), hoy)
  })
  // Un día.
  agregar(/\bhoy\b/, () => periodoDe('dia', hoy, hoy, `hoy (${fechaConDia(hoy)})`, hoy))
  agregar(/\b(?:anteayer|antier)\b/, () => { const f = sumarDias(hoy, -2); return periodoDe('dia', f, f, `antier (${fechaConDia(f)})`, hoy) })
  agregar(/\bayer\b/, () => { const f = sumarDias(hoy, -1); return periodoDe('dia', f, f, `ayer (${fechaConDia(f)})`, hoy) })
  agregar(new RegExp(`\\b(?:el )?(\\d{1,2}) de ${MES}(?: de (\\d{4}))?`), (m) => {
    const mes = numMes(m[2]), d = Number(m[1]), a = m[3] ? Number(m[3]) : anioReciente(mes, d, hoy)
    if (!valida(a, mes, d)) return { tipo: 'aclaracion', mensaje: 'Esa fecha no existe; revísala.' }
    const f = iso(a, mes, d)
    return periodoDe('dia', f, f, `el ${fechaConDia(f)}${a !== aHoy ? ` de ${a}` : ''}`, hoy)
  })
  // Semana (lunes a domingo).
  agregar(/\b(?:esta|en esta|en la) semana(?! pasada| anterior)\b/, () => {
    const lunes = sumarDias(hoy, -((diaSemana(hoy) + 6) % 7))
    return periodoDe('semana', lunes, hoy, `esta semana (${rangoLegible(lunes, hoy)})`, hoy)
  })
  agregar(/\b(?:la )?semana (?:pasada|anterior)\b/, () => {
    const lunes = sumarDias(hoy, -((diaSemana(hoy) + 6) % 7) - 7), domingo = sumarDias(lunes, 6)
    return periodoDe('semana', lunes, domingo, `la semana pasada (${rangoLegible(lunes, domingo)})`, hoy)
  })
  // Mes.
  agregar(/\b(?:este|en este|en el) mes(?! pasado| anterior)\b/, () => {
    const desde = iso(aHoy, mHoy, 1)
    return periodoDe('mes', desde, hoy, `este mes (${MESES[mHoy - 1]}, ${rangoLegible(desde, hoy)})`, hoy)
  })
  agregar(/\b(?:el )?mes (?:pasado|anterior)\b/, () => {
    const a = mHoy === 1 ? aHoy - 1 : aHoy, m = mHoy === 1 ? 12 : mHoy - 1
    return periodoDe('mes', iso(a, m, 1), iso(a, m, ultimoDiaMes(a, m)), `el mes pasado (${MESES[m - 1]} de ${a})`, hoy)
  })
  agregar(new RegExp(`\\b(?:en|de|durante|todo) (?:el mes de |todo )?${MES}(?: de (\\d{4}))?(?! (?:al|y el))`), (m) => {
    const mes = numMes(m[1])
    const a = m[2] ? Number(m[2]) : (mes <= mHoy ? aHoy : aHoy - 1)
    return periodoDe('mes', iso(a, mes, 1), iso(a, mes, ultimoDiaMes(a, mes)), `${MESES[mes - 1]} de ${a}`, hoy)
  })
  // Ciclo escolar.
  agregar(/\b(?:en lo que va del ciclo|en (?:todo )?el ciclo(?: escolar)?|este ciclo(?: escolar)?|del ciclo(?: escolar)?|en el ciclo)\b/, () => periodoDe('ciclo', null, hoy, 'lo que va del ciclo escolar', hoy))
  // Trimestre o periodo de evaluación del ciclo (mismas reglas que resultados).
  if (/\b(trimestre|periodo|bimestre)\b/.test(t)) {
    const p = periodoEnTexto(t, periodos, hoy)
    const frase = (t.match(/\b(?:\S+ )?(?:trimestre|periodo|bimestre)(?: \S+)?/) ?? [''])[0]
    const delCiclo = ciclo ? `del ciclo escolar ${ciclo}` : 'del ciclo'
    if (p.tipo === 'no_existe') return { tipo: 'aclaracion', mensaje: periodos.length ? `No encontré «${p.texto}» entre los periodos de evaluación ${delCiclo} (${periodos.map((x) => x.nombre).join(', ')}).` : `${ciclo ? `El ciclo escolar ${ciclo} todavía no tiene` : 'Todavía no hay'} periodos de evaluación registrados${ciclo ? '' : ' en este ciclo'}, así que no puedo calcular un trimestre. Dime las fechas (por ejemplo, «del 1 de septiembre al 30 de noviembre»).` }
    if (p.tipo === 'encontrado') {
      const pe = periodos.find((x) => x.id === p.periodo.id)
      if (!pe?.fecha_inicio || !pe.fecha_fin) return { tipo: 'aclaracion', mensaje: `El periodo «${p.periodo.nombre}» ${delCiclo} está registrado, pero no tiene fechas; dime las fechas que quieres consultar.` }
      const r = periodoDe('trimestre', pe.fecha_inicio, pe.fecha_fin, `${pe.nombre} (${rangoLegible(pe.fecha_inicio, pe.fecha_fin)})`, hoy)
      candidatos.push({ frase, resolver: () => r })
    }
  }

  // Fragmentos contenidos en otro más largo no cuentan aparte («el 1 de
  // diciembre» dentro de «del 1 al 15 de diciembre»).
  const efectivos = candidatos.filter((c) => !candidatos.some((o) => o !== c && o.frase.length > c.frase.length && o.frase.includes(c.frase.trim())))
  const frases = [...new Set(efectivos.map((c) => c.frase.trim()))]
  if (!frases.length) return { tipo: 'ninguno' }
  if (frases.length > 1) return { tipo: 'aclaracion', mensaje: `Mencionaste más de un periodo (${frases.map((f) => `«${f}»`).join(' y ')}). ¿Cuál quieres consultar?` }
  // Un segundo periodo abreviado («este mes y el pasado»): son dos consultas.
  const resto = t.slice(t.indexOf(frases[0]) + frases[0].length)
  if (new RegExp(`^ (?:y|o|contra|vs) (?:el |la |los |las )?(?:pasad[oa]s?|anterior(?:es)?|mes|semana|trimestre|hoy|ayer|${MES})\\b`).test(resto)) {
    return { tipo: 'aclaracion', mensaje: 'Mencionaste más de un periodo. ¿Cuál quieres consultar primero?' }
  }
  const r = efectivos.find((c) => c.frase.trim() === frases[0])!.resolver()
  return 'tipo' in r && (r.tipo === 'aclaracion' || r.tipo === 'ninguno' || r.tipo === 'periodo') ? r as ResolucionPeriodo : { tipo: 'periodo', periodo: r as PeriodoAsistencia, frase: frases[0] }
}
