// lib/documentGen/maquetaAcademica.ts
//
// Hito 4b — maqueta semántica (pura y determinista) de los documentos
// académicos a partir del expediente v1: ficha descriptiva, reporte
// individual de evaluación y reporte grupal. Decide QUÉ va en el documento
// y en qué orden; los renderizadores PDF/Word solo dibujan.
// Reglas:
//   - solo datos confirmados del expediente; lo que falta se dice;
//   - «sin registros» nunca se presenta como 0 ni como desempeño favorable;
//   - los cuatro campos formativos siempre aparecen; un indicador solo se
//     ubica en un campo si su proyecto tiene ese único campo registrado;
//     los proyectos con varios campos van aparte, sin atribución;
//   - los avisos administrativos (avisosDocente) nunca entran al documento;
//   - las secciones narrativas (síntesis, fortalezas, áreas, recomendaciones,
//     observaciones por campo) vienen de la ValoracionPedagogicaV1 (4c); sin
//     ella quedan como espacios «pendiente», nunca como texto inventado;
//   - nada depende del nivel educativo (preescolar, primaria, secundaria).

import { CAMPOS_FORMATIVOS } from '../seguimiento/tipos'
import { ETIQUETA_NIVEL_CANONICO, type NivelTextoCanonico } from '../seguimiento/conversionCalificacion'
import { distribucionDe } from '../seguimiento/historialGrupo'
import type { ResultadoProyectoContrato } from '../seguimiento/contratoHistorial'
import type { ConteoAsistenciaExpediente, ExpedienteAlumnoV1, ExpedienteGrupoV1 } from '../seguimiento/expedienteAlumno'
import type { ElementoRedactado, TipoValoracion, ValoracionPedagogicaV1 } from '../seguimiento/valoracionPedagogica'

export type Celda = { texto: string; nivel?: NivelTextoCanonico; negrita?: boolean; tenue?: boolean }
export type ColumnaTabla = { titulo: string; ancho: number; centrada?: boolean }

export type BloqueAcademico =
  | { tipo: 'titulo'; texto: string; subtitulo: string | null }
  | { tipo: 'panel'; datos: { etiqueta: string; valor: string }[] }
  | { tipo: 'seccion'; texto: string }
  | { tipo: 'subseccion'; texto: string; detalle: string | null }
  | { tipo: 'distribucion'; distribucion: Record<NivelTextoCanonico, number> }
  | { tipo: 'tabla'; columnas: ColumnaTabla[]; filas: Celda[][] }
  | { tipo: 'cifras'; items: { valor: string; etiqueta: string }[] }
  | { tipo: 'parrafo'; texto: string }
  // Proyecto: nombre y datos (periodo, campos, confirmación); va con su tabla.
  | { tipo: 'proyecto'; nombre: string; detalle: string }
  | { tipo: 'nota'; texto: string }
  | { tipo: 'lista'; items: string[] }
  | { tipo: 'pendiente'; texto: string }
  | { tipo: 'firma' }

export type TipoDocumentoAcademico = 'ficha_descriptiva' | 'reporte_individual' | 'reporte_grupal'
export type DocumentoAcademico = { tipo: TipoDocumentoAcademico; etiqueta: string; bloques: BloqueAcademico[] }

// Alcance temporal del documento: el ciclo, un periodo, o los proyectos
// «sin periodo asignado» (cuando los periodos aún no tienen fechas).
export type AlcancePeriodo = { tipo: 'ciclo' } | { tipo: 'periodo'; id: string } | { tipo: 'sin_periodo' }

const NIVEL_LEGIBLE: Record<string, string> = { preescolar: 'Preescolar', primaria: 'Primaria', secundaria: 'Secundaria' }
const nivelLegible = (n: string | null) => (n ? NIVEL_LEGIBLE[n.toLowerCase()] ?? n : null)
const gradoGrupo = (grado: string | null, grupo: string | null) => [grado ? `${grado}${String(grado).includes('°') ? '' : '°'}` : null, grupo].filter(Boolean).join(' ') || null
const plural = (n: number, uno: string, varios: string) => `${n} ${n === 1 ? uno : varios}`
// Cifra con su etiqueta en singular o plural según el valor.
const cifra = (n: number, uno: string, varios: string) => ({ valor: String(n), etiqueta: n === 1 ? uno : varios })

function etiquetaAlcance(a: AlcancePeriodo, periodos: { id: string; nombre: string }[]): string {
  if (a.tipo === 'ciclo') return 'Ciclo escolar completo'
  if (a.tipo === 'sin_periodo') return 'Sin periodo asignado'
  return periodos.find((p) => p.id === a.id)?.nombre ?? 'Periodo'
}

function enAlcance(r: ResultadoProyectoContrato, a: AlcancePeriodo): boolean {
  if (a.tipo === 'ciclo') return true
  if (a.tipo === 'sin_periodo') return r.proyecto.periodo === null
  return r.proyecto.periodo?.id === a.id
}

function sumarConteos(cs: ConteoAsistenciaExpediente[]): ConteoAsistenciaExpediente {
  const t = cs.reduce((s, c) => ({ registros: s.registros + c.registros, presentes: s.presentes + c.presentes, retardos: s.retardos + c.retardos, faltas: s.faltas + c.faltas, justificadas: s.justificadas + c.justificadas, otros: s.otros + c.otros }), { registros: 0, presentes: 0, retardos: 0, faltas: 0, justificadas: 0, otros: 0 })
  return { ...t, porcentajeAsistencia: t.registros ? Math.round(((t.presentes + t.retardos) / t.registros) * 100) : null }
}

// Asistencia del alcance: por periodo delimitado, o todo el ciclo cuando
// los periodos no tienen fechas (se aclara en una nota).
function asistenciaDelAlcance(
  total: ConteoAsistenciaExpediente,
  porPeriodo: { periodo: { id: string } | null; conteo: ConteoAsistenciaExpediente }[],
  a: AlcancePeriodo,
  hayPeriodosDelimitados: boolean
): { conteo: ConteoAsistenciaExpediente | null; nota: string | null } {
  if (a.tipo === 'periodo') {
    if (!hayPeriodosDelimitados) return { conteo: null, nota: 'Los periodos de evaluación no tienen fechas registradas, por lo que la asistencia no puede delimitarse por periodo.' }
    return { conteo: porPeriodo.find((p) => p.periodo?.id === a.id)?.conteo ?? null, nota: null }
  }
  return { conteo: total, nota: !hayPeriodosDelimitados && a.tipo === 'sin_periodo' ? 'Los periodos de evaluación no tienen fechas registradas; la asistencia corresponde a todo el ciclo escolar.' : null }
}

// fechasGrupo: en el reporte grupal, fechas únicas con registro (los
// registros alumno-fecha no son días efectivos; el porcentaje sí se calcula
// sobre registros).
function bloquesAsistencia(conteo: ConteoAsistenciaExpediente | null, nota: string | null, fechasGrupo?: number): BloqueAcademico[] {
  const b: BloqueAcademico[] = [{ tipo: 'seccion', texto: 'Asistencia' }]
  if (!conteo || conteo.registros === 0) b.push({ tipo: 'nota', texto: 'Sin registros de asistencia en este periodo; no es posible valorar la asistencia.' })
  else if (fechasGrupo !== undefined) {
    b.push({ tipo: 'cifras', items: [
      cifra(fechasGrupo, 'Día con registro', 'Días con registro'),
      cifra(conteo.registros, 'Registro alumno-día', 'Registros alumno-día'),
      cifra(conteo.presentes, 'Presente', 'Presentes'),
      cifra(conteo.retardos, 'Retardo', 'Retardos'),
      cifra(conteo.faltas, 'Falta', 'Faltas'),
      ...(conteo.justificadas ? [cifra(conteo.justificadas, 'Justificada', 'Justificadas')] : []),
      { valor: `${conteo.porcentajeAsistencia}%`, etiqueta: 'Asistencia' },
    ] })
    if (fechasGrupo < 5) b.push({ tipo: 'nota', texto: `Solo hay ${plural(fechasGrupo, 'día con registro', 'días con registro')} de asistencia; la información es limitada. El porcentaje se calcula sobre los registros por alumno y día.` })
  } else {
    b.push({ tipo: 'cifras', items: [
      cifra(conteo.registros, 'Día registrado', 'Días registrados'),
      cifra(conteo.presentes, 'Presente', 'Presentes'),
      cifra(conteo.retardos, 'Retardo', 'Retardos'),
      cifra(conteo.faltas, 'Falta', 'Faltas'),
      ...(conteo.justificadas ? [cifra(conteo.justificadas, 'Justificada', 'Justificadas')] : []),
      { valor: `${conteo.porcentajeAsistencia}%`, etiqueta: 'Asistencia' },
    ] })
    if (conteo.registros < 5) b.push({ tipo: 'nota', texto: `Solo hay ${plural(conteo.registros, 'día registrado', 'días registrados')}; la información de asistencia es limitada.` })
  }
  if (conteo && conteo.retardos > 0) b.push({ tipo: 'nota', texto: 'El porcentaje de asistencia considera presentes y retardos.' })
  if (nota) b.push({ tipo: 'nota', texto: nota })
  return b
}

const COLUMNAS_INDICADORES: ColumnaTabla[] = [{ titulo: '#', ancho: 0.06, centrada: true }, { titulo: 'Indicador', ancho: 0.7 }, { titulo: 'Nivel de desempeño', ancho: 0.24, centrada: true }]
const tablaIndicadores = (r: Extract<ResultadoProyectoContrato, { estado: 'con_resultados' }>): BloqueAcademico => ({
  tipo: 'tabla',
  columnas: COLUMNAS_INDICADORES,
  filas: r.indicadores.map((i) => [{ texto: String(i.numero), tenue: true }, { texto: i.texto }, { texto: ETIQUETA_NIVEL_CANONICO[i.nivel], nivel: i.nivel }]),
})
const MESES = ['enero', 'febrero', 'marzo', 'abril', 'mayo', 'junio', 'julio', 'agosto', 'septiembre', 'octubre', 'noviembre', 'diciembre']
export const fechaLegible = (iso: string) => { const [a, m, d] = iso.slice(0, 10).split('-').map(Number); return `${d} de ${MESES[m - 1]} de ${a}` }
const detalleProyecto = (r: ResultadoProyectoContrato, campos = false) => [campos ? r.proyecto.camposFormativos.join(', ') : null, r.proyecto.periodo?.nombre ?? 'Sin periodo asignado', r.proyecto.confirmadoEn ? `Confirmado el ${fechaLegible(r.proyecto.confirmadoEn)}` : null].filter(Boolean).join(' · ')

// Valoración pedagógica (4c): la misma para PDF y Word. Solo se acepta la del
// tipo de documento que se compone.
function valoracionDel(tipo: TipoValoracion, v: ValoracionPedagogicaV1 | undefined): ValoracionPedagogicaV1 | undefined {
  if (v && v.identidad.tipo !== tipo) throw new Error(`La valoración es de tipo ${v.identidad.tipo}, no de ${tipo}.`)
  return v
}
// Opciones de composición. fechaCorte: con alcance de ciclo completo, el
// documento aclara que comprende las evidencias registradas hasta esa fecha.
export type OpcionesComposicion = { fechaCorte?: string }
const notaCorte = (a: AlcancePeriodo, o: OpcionesComposicion): BloqueAcademico[] =>
  a.tipo === 'ciclo' && o.fechaCorte ? [{ tipo: 'nota', texto: `Comprende las evidencias registradas hasta el ${fechaLegible(o.fechaCorte)}.` }] : []

// Hechos (secciones anteriores: registros confirmados) frente a interpretación.
const NOTA_VALORACION = 'Interpretación y recomendaciones basadas en los resultados confirmados de este documento.'
const listaValoracion = (titulo: string, items: ElementoRedactado[]): BloqueAcademico[] => [
  { tipo: 'subseccion', texto: titulo, detalle: null },
  items.length ? { tipo: 'lista', items: items.map((x) => x.texto) } : { tipo: 'nota', texto: 'Sin elementos con evidencia suficiente en este periodo.' },
]
function bloquesValoracion(v: ValoracionPedagogicaV1 | undefined, secciones: [string, keyof ValoracionPedagogicaV1['interpretaciones'] | 'generales' | 'estrategiasReforzamiento'][], pendiente: string, conSintesis: boolean): BloqueAcademico[] {
  if (!v) return secciones.flatMap(([t]) => [{ tipo: 'subseccion' as const, texto: t, detalle: null }, { tipo: 'pendiente' as const, texto: pendiente }])
  if (v.estado === 'evidencia_insuficiente') return [{ tipo: 'nota', texto: v.explicacion ?? 'Sin evidencia suficiente para una valoración pedagógica.' }]
  return [
    { tipo: 'nota', texto: NOTA_VALORACION },
    ...(conSintesis && v.interpretaciones.sintesis ? [{ tipo: 'parrafo' as const, texto: v.interpretaciones.sintesis.texto }] : []),
    ...secciones.flatMap(([t, k]) => listaValoracion(t, k === 'generales' || k === 'estrategiasReforzamiento' ? v.recomendaciones[k] : (v.interpretaciones[k] as ElementoRedactado[]))),
  ]
}

// Resultados por los cuatro campos formativos (+ proyectos con varios campos).
function bloquesCampos(resultados: ResultadoProyectoContrato[], conPendientePorCampo: boolean, v?: ValoracionPedagogicaV1): BloqueAcademico[] {
  const b: BloqueAcademico[] = []
  // Proyectos en orden cronológico (confirmación), como se trabajaron.
  const con = resultados.filter((r): r is Extract<ResultadoProyectoContrato, { estado: 'con_resultados' }> => r.estado === 'con_resultados')
    .sort((x, y) => (x.proyecto.confirmadoEn ?? '').localeCompare(y.proyecto.confirmadoEn ?? '') || x.proyecto.proyectoId.localeCompare(y.proyecto.proyectoId))
  for (const campo of CAMPOS_FORMATIVOS) {
    b.push({ tipo: 'subseccion', texto: campo, detalle: null })
    const propios = con.filter((r) => r.proyecto.campoFormativoAtribuido === campo)
    if (!propios.length) { b.push({ tipo: 'nota', texto: 'Sin evidencias confirmadas para este campo formativo.' }); continue }
    for (const r of propios) {
      b.push({ tipo: 'proyecto', nombre: r.proyecto.nombre ?? 'Proyecto', detalle: detalleProyecto(r) })
      b.push(tablaIndicadores(r))
    }
    if (conPendientePorCampo && !v) b.push({ tipo: 'pendiente', texto: `Observaciones y recomendaciones de ${campo}: se redactarán a partir de estas evidencias.` })
    const obs = v?.interpretaciones.porCampo.find((x) => x.campo === campo)
    const rec = v?.recomendaciones.porCampo.find((x) => x.campo === campo)
    if (conPendientePorCampo && obs) b.push({ tipo: 'parrafo', texto: obs.texto })
    if (conPendientePorCampo && rec) b.push({ tipo: 'parrafo', texto: `Recomendación: ${rec.texto}` })
  }
  const varios = con.filter((r) => r.proyecto.camposFormativos.length > 1)
  if (varios.length) {
    b.push({ tipo: 'subseccion', texto: 'Proyectos que integran varios campos formativos', detalle: null })
    b.push({ tipo: 'nota', texto: 'Los indicadores de estos proyectos no tienen un campo formativo registrado; se presentan sin atribuirlos a ninguno.' })
    for (const r of varios) {
      b.push({ tipo: 'proyecto', nombre: r.proyecto.nombre ?? 'Proyecto', detalle: detalleProyecto(r, true) })
      b.push(tablaIndicadores(r))
    }
  }
  const sinRegistro = resultados.filter((r) => r.estado === 'sin_registro')
  if (sinRegistro.length) b.push({ tipo: 'nota', texto: `Sin registro (sin resultados del alumno) en: ${sinRegistro.map((r) => r.proyecto.nombre ?? 'Proyecto').join(', ')}.` })
  return b
}

function panelAlumno(e: ExpedienteAlumnoV1): BloqueAcademico {
  return { tipo: 'panel', datos: [
    { etiqueta: 'Alumno(a)', valor: e.alumno.nombre },
    ...(gradoGrupo(e.alcance.grado, e.alcance.grupo) ? [{ etiqueta: 'Grado y grupo', valor: gradoGrupo(e.alcance.grado, e.alcance.grupo)! }] : []),
    ...(nivelLegible(e.alcance.nivelEducativo) ? [{ etiqueta: 'Nivel educativo', valor: nivelLegible(e.alcance.nivelEducativo)! }] : []),
    ...(e.alcance.cicloNombre ? [{ etiqueta: 'Ciclo escolar', valor: e.alcance.cicloNombre }] : []),
  ] }
}

function bloquesIncidencias(e: ExpedienteAlumnoV1, a: AlcancePeriodo): BloqueAcademico[] {
  const items = a.tipo === 'periodo' ? e.incidencias.items.filter((i) => i.periodoId === a.id) : e.incidencias.items
  return [
    { tipo: 'seccion', texto: 'Incidencias' },
    items.length ? { tipo: 'lista', items: items.map((i) => `${fechaLegible(i.fecha)} · ${i.tipo ?? 'Incidencia'}${i.descripcion ? `: ${i.descripcion}` : ''}`) } : { tipo: 'nota', texto: 'Sin incidencias registradas en el periodo.' },
  ]
}

function bloquesObservaciones(e: ExpedienteAlumnoV1): BloqueAcademico[] {
  const nombreProyecto = new Map(e.historial.periodos.flatMap((g) => g.proyectos).map((r) => [r.proyecto.proyectoId, r.proyecto.nombre ?? 'Proyecto']))
  const etiqueta = (o: ExpedienteAlumnoV1['observaciones'][number]) => (o.origen === 'nota' ? `${fechaLegible(o.fecha)} · ${o.texto}` : o.origen === 'inscripcion' ? `Inscripción · ${o.texto}` : `${nombreProyecto.get(o.proyectoId) ?? 'Proyecto'}, indicador ${o.indicador} · ${o.texto}`)
  return [
    { tipo: 'seccion', texto: 'Observaciones registradas' },
    e.observaciones.length ? { tipo: 'lista', items: e.observaciones.map(etiqueta) } : { tipo: 'nota', texto: 'No hay observaciones registradas.' },
  ]
}

export function componerFichaDescriptiva(e: ExpedienteAlumnoV1, a: AlcancePeriodo = { tipo: 'ciclo' }, valoracion?: ValoracionPedagogicaV1, opciones: OpcionesComposicion = {}): DocumentoAcademico {
  const v = valoracionDel('ficha_descriptiva', valoracion)
  const alcance = etiquetaAlcance(a, e.periodos)
  const delimitados = e.periodos.some((p) => p.delimitado)
  const resultados = e.historial.periodos.flatMap((g) => g.proyectos).filter((r) => enAlcance(r, a))
  const indicadores = resultados.flatMap((r) => (r.estado === 'con_resultados' ? r.indicadores : []))
  const asis = asistenciaDelAlcance(e.asistencia.total, e.asistencia.porPeriodo, a, delimitados)
  return {
    tipo: 'ficha_descriptiva',
    etiqueta: 'Ficha descriptiva',
    bloques: [
      { tipo: 'titulo', texto: 'FICHA DESCRIPTIVA', subtitulo: alcance },
      panelAlumno(e),
      ...notaCorte(a, opciones),
      ...bloquesAsistencia(asis.conteo, asis.nota),
      { tipo: 'seccion', texto: 'Desempeño por campo formativo' },
      ...(indicadores.length ? [{ tipo: 'distribucion' as const, distribucion: distribucionDe(indicadores) }] : [{ tipo: 'nota' as const, texto: 'Sin resultados confirmados en este periodo.' }]),
      ...bloquesCampos(resultados, false),
      ...bloquesObservaciones(e),
      ...bloquesIncidencias(e, a),
      { tipo: 'seccion', texto: 'Valoración pedagógica' },
      ...bloquesValoracion(v, [['Fortalezas', 'fortalezas'], ['Áreas de oportunidad', 'areasOportunidad'], ['Recomendaciones', 'generales']], 'Se redactarán a partir de las evidencias confirmadas.', true),
      { tipo: 'firma' },
    ],
  }
}

export function componerReporteIndividual(e: ExpedienteAlumnoV1, a: AlcancePeriodo, valoracion?: ValoracionPedagogicaV1, opciones: OpcionesComposicion = {}): DocumentoAcademico {
  const v = valoracionDel('reporte_individual', valoracion)
  const alcance = etiquetaAlcance(a, e.periodos)
  const delimitados = e.periodos.some((p) => p.delimitado)
  const resultados = e.historial.periodos.flatMap((g) => g.proyectos).filter((r) => enAlcance(r, a))
  const indicadores = resultados.flatMap((r) => (r.estado === 'con_resultados' ? r.indicadores : []))
  const asis = asistenciaDelAlcance(e.asistencia.total, e.asistencia.porPeriodo, a, delimitados)
  return {
    tipo: 'reporte_individual',
    etiqueta: `Reporte de evaluación · ${alcance}`,
    bloques: [
      { tipo: 'titulo', texto: 'REPORTE DE EVALUACIÓN', subtitulo: alcance },
      panelAlumno(e),
      ...notaCorte(a, opciones),
      { tipo: 'seccion', texto: 'Resumen del periodo' },
      ...(indicadores.length
        ? [{ tipo: 'distribucion' as const, distribucion: distribucionDe(indicadores) }, { tipo: 'parrafo' as const, texto: `${plural(resultados.filter((r) => r.estado === 'con_resultados').length, 'proyecto', 'proyectos')} con resultados confirmados · ${plural(indicadores.length, 'indicador', 'indicadores')}.` }]
        : [{ tipo: 'nota' as const, texto: 'Sin resultados confirmados en este periodo.' }]),
      ...bloquesAsistencia(asis.conteo, asis.nota),
      { tipo: 'seccion', texto: 'Campos formativos' },
      ...bloquesCampos(resultados, true, v?.estado === 'completa' ? v : undefined),
      ...bloquesIncidencias(e, a),
      ...(v ? [{ tipo: 'seccion' as const, texto: 'Valoración del periodo' }, ...bloquesValoracion(v, [['Fortalezas', 'fortalezas'], ['Áreas de oportunidad', 'areasOportunidad'], ['Recomendaciones', 'generales']], '', true)] : []),
      { tipo: 'firma' },
    ],
  }
}

export function componerReporteGrupal(e: ExpedienteGrupoV1, a: AlcancePeriodo, grupo: { nombre: string | null; nivelEducativo: string | null; cicloNombre: string | null }, valoracion?: ValoracionPedagogicaV1, opciones: OpcionesComposicion = {}): DocumentoAcademico {
  const v = valoracionDel('reporte_grupal', valoracion)
  const alcance = etiquetaAlcance(a, e.periodos)
  const delimitados = e.periodos.some((p) => p.delimitado)
  const enPeriodo = (r: ResultadoProyectoContrato) => enAlcance(r, a)
  const proyectos = e.historial.proyectos.filter((p) => enPeriodo({ estado: 'sin_registro', proyecto: p.proyecto }))
    .sort((x, y) => (x.proyecto.confirmadoEn ?? '').localeCompare(y.proyecto.confirmadoEn ?? '') || x.proyecto.proyectoId.localeCompare(y.proyecto.proyectoId))
  const ids = new Set(proyectos.map((p) => p.proyecto.proyectoId))
  const alumnos = e.historial.alumnos.map((al) => {
    const rs = al.proyectos.filter((r) => ids.has(r.proyecto.proyectoId))
    const ind = rs.flatMap((r) => (r.estado === 'con_resultados' ? r.indicadores : []))
    const exp = e.alumnos.find((x) => x.inscripcionId === al.inscripcionId)
    const asis = exp ? asistenciaDelAlcance(exp.asistencia.total, exp.asistencia.porPeriodo, a, delimitados).conteo : null
    return { al, ind, rs, asis }
  })
  const todos = alumnos.flatMap((x) => x.ind)
  // Asistencia del grupo: en un periodo delimitado, la suma de la de cada
  // inscripción en ese periodo; si no, la del ciclo.
  const delPeriodo = a.tipo === 'periodo' ? sumarConteos(e.alumnos.map((x) => x.asistencia.porPeriodo.find((p) => p.periodo?.id === a.id)?.conteo).filter((c): c is ConteoAsistenciaExpediente => !!c)) : null
  const fechasDelAlcance = a.tipo === 'periodo' ? (e.fechasConRegistro.porPeriodo.find((p) => p.periodo?.id === a.id)?.fechas ?? 0) : e.fechasConRegistro.total
  const totalAsis = asistenciaDelAlcance(e.asistencia, a.tipo === 'periodo' && delPeriodo ? [{ periodo: { id: a.id }, conteo: delPeriodo }] : [], a, delimitados)
  // Requiere apoyo agrupado por indicador: el texto del indicador una sola
  // vez y los alumnos que lo tienen confirmado en ese nivel (escala con
  // grupos grandes y muchos proyectos, sin repetir información).
  // Agrupado por proyecto (en orden cronológico): el nombre del proyecto va
  // una vez, sobre su tabla (y se repite si la tabla continúa en otra página).
  const porIndicador = new Map<string, { proyecto: string; numero: number; indicador: string; alumnos: string[] }>()
  for (const x of alumnos) for (const r of x.rs) {
    if (r.estado !== 'con_resultados') continue
    for (const i of r.indicadores.filter((i) => i.nivel === 'requiere_apoyo')) {
      const clave = `${r.proyecto.proyectoId}:${i.numero}`
      if (!porIndicador.has(clave)) porIndicador.set(clave, { proyecto: r.proyecto.proyectoId, numero: i.numero, indicador: i.texto, alumnos: [] })
      porIndicador.get(clave)!.alumnos.push(x.al.nombre)
    }
  }
  const apoyo: BloqueAcademico[] = proyectos.flatMap((p) => {
    const filas = [...porIndicador.values()].filter((x) => x.proyecto === p.proyecto.proyectoId).sort((a, b) => a.numero - b.numero)
    if (!filas.length) return []
    return [
      { tipo: 'proyecto' as const, nombre: p.proyecto.nombre ?? 'Proyecto', detalle: [p.proyecto.camposFormativos.join(', ') || null, plural(filas.length, 'indicador en Requiere apoyo', 'indicadores en Requiere apoyo')].filter(Boolean).join(' · ') },
      { tipo: 'tabla' as const, columnas: [{ titulo: '#', ancho: 0.06, centrada: true }, { titulo: 'Indicador', ancho: 0.5 }, { titulo: 'Alumnos', ancho: 0.36 }, { titulo: 'Total', ancho: 0.08, centrada: true }],
        filas: filas.map((a) => [{ texto: String(a.numero), tenue: true }, { texto: a.indicador }, { texto: a.alumnos.join(', ') }, { texto: String(a.alumnos.length), negrita: true }]) },
    ]
  })
  return {
    tipo: 'reporte_grupal',
    etiqueta: `Reporte del grupo · ${alcance}`,
    bloques: [
      { tipo: 'titulo', texto: 'REPORTE DE EVALUACIÓN DEL GRUPO', subtitulo: alcance },
      { tipo: 'panel', datos: [
        ...(grupo.nombre ? [{ etiqueta: 'Grupo', valor: grupo.nombre }] : []),
        ...(nivelLegible(grupo.nivelEducativo) ? [{ etiqueta: 'Nivel educativo', valor: nivelLegible(grupo.nivelEducativo)! }] : []),
        ...(grupo.cicloNombre ? [{ etiqueta: 'Ciclo escolar', valor: grupo.cicloNombre }] : []),
        { etiqueta: 'Alumnos', valor: String(e.historial.alumnos.length) },
        { etiqueta: 'Proyectos confirmados', valor: String(proyectos.length) },
      ] },
      ...notaCorte(a, opciones),
      { tipo: 'seccion', texto: 'Distribución de niveles del grupo' },
      ...(todos.length ? [{ tipo: 'distribucion' as const, distribucion: distribucionDe(todos) }] : [{ tipo: 'nota' as const, texto: 'Sin resultados confirmados en este periodo.' }]),
      ...(proyectos.length ? [
        { tipo: 'seccion' as const, texto: 'Proyectos del periodo' },
        { tipo: 'tabla' as const, columnas: [{ titulo: 'Proyecto', ancho: 0.4 }, { titulo: 'Campo(s) formativo(s)', ancho: 0.3 }, { titulo: 'Con resultados', ancho: 0.1, centrada: true }, { titulo: 'Sin registro', ancho: 0.1, centrada: true }, { titulo: 'Req. apoyo', ancho: 0.1, centrada: true }],
          filas: proyectos.map((p) => [{ texto: p.proyecto.nombre ?? 'Proyecto' }, { texto: p.proyecto.camposFormativos.join(', ') || '—', tenue: true }, { texto: String(p.alumnosConResultados) }, { texto: String(p.sinRegistro) }, { texto: String(p.indicadoresRequierenApoyo), negrita: p.indicadoresRequierenApoyo > 0 }]) },
      ] : []),
      { tipo: 'seccion', texto: 'Resultados por alumno' },
      { tipo: 'tabla', columnas: [{ titulo: 'Alumno(a)', ancho: 0.4 }, { titulo: 'Asistencia', ancho: 0.13, centrada: true }, { titulo: 'Indicadores', ancho: 0.12, centrada: true }, { titulo: 'Req. apoyo', ancho: 0.12, centrada: true }, { titulo: 'Sin evaluar', ancho: 0.12, centrada: true }, { titulo: 'Sin registro', ancho: 0.11, centrada: true }],
        filas: alumnos.map(({ al, ind, rs, asis }) => [
          { texto: al.nombre },
          { texto: asis && asis.registros ? `${asis.porcentajeAsistencia}%` : 'Sin registros', tenue: !asis || !asis.registros },
          { texto: String(ind.length) },
          { texto: String(ind.filter((i) => i.nivel === 'requiere_apoyo').length), negrita: ind.some((i) => i.nivel === 'requiere_apoyo') },
          { texto: String(ind.filter((i) => i.nivel === 'no_evaluado').length) },
          { texto: String(rs.filter((r) => r.estado === 'sin_registro').length) },
        ]) },
      { tipo: 'seccion', texto: 'Indicadores confirmados en Requiere apoyo' },
      ...(apoyo.length ? apoyo : [{ tipo: 'nota' as const, texto: 'Ningún indicador confirmado en Requiere apoyo en este periodo.' }]),
      ...bloquesAsistencia(totalAsis.conteo, totalAsis.nota, fechasDelAlcance).map((b) => (b.tipo === 'seccion' ? { ...b, texto: 'Asistencia del grupo' } : b)),
      { tipo: 'seccion', texto: 'Síntesis y recomendaciones' },
      ...(v ? bloquesValoracion(v, [['Fortalezas del grupo', 'fortalezas'], ['Áreas de oportunidad', 'areasOportunidad'], ['Recomendaciones', 'generales'], ['Estrategias de reforzamiento', 'estrategiasReforzamiento']], '', true) : [{ tipo: 'pendiente' as const, texto: 'Se redactarán a partir de los resultados confirmados del grupo.' }]),
      { tipo: 'firma' },
    ],
  }
}

// Texto plano del documento (pruebas e integridad): todo lo que se dibuja.
export function textoDocumentoAcademico(d: DocumentoAcademico): string[] {
  return d.bloques.flatMap((b) => {
    switch (b.tipo) {
      case 'titulo': return [b.texto, ...(b.subtitulo ? [b.subtitulo] : [])]
      case 'panel': return b.datos.map((x) => `${x.etiqueta}: ${x.valor}`)
      case 'seccion': case 'parrafo': case 'nota': case 'pendiente': return [b.texto]
      case 'proyecto': return [b.nombre, b.detalle]
      case 'subseccion': return [b.texto, ...(b.detalle ? [b.detalle] : [])]
      case 'distribucion': return [Object.entries(b.distribucion).filter(([, n]) => n > 0).map(([k, n]) => `${n} ${ETIQUETA_NIVEL_CANONICO[k as NivelTextoCanonico]}`).join(' · ')]
      case 'tabla': return [b.columnas.map((c) => c.titulo).join(' | '), ...b.filas.map((f) => f.map((c) => c.texto).join(' | '))]
      case 'cifras': return [b.items.map((i) => `${i.valor} ${i.etiqueta}`).join(' · ')]
      case 'lista': return b.items
      case 'firma': return []
    }
  })
}
