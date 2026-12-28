// lib/presentacion/academicas.ts
//
// Representaciones académicas del MPI (MPI-1C), construidas en el servidor
// con EXACTAMENTE los datos que ya produjo la herramienta del módulo
// (lib/asistente/herramientasModulo.ts): sin consultas nuevas, sin IA y sin
// métricas nuevas. Solo conteos directos y el porcentaje oficial de
// asistencia que ya muestra el texto (calcularPorcentajeAsistencia).
//
// Cada función decide si el visual aporta valor; si la consulta pide una
// cifra o una respuesta breve, o no hay datos que mostrar, devuelve null y
// queda solo el texto.
//
// Semántica: «sin registro» nunca es cero (valores/conteos null), «Sin
// evaluar» es un conteo propio (casilla sin marca, no un nivel), y la
// cobertura, el periodo y el denominador quedan dichos cuando importan.

import { calcularPorcentajeAsistencia } from '@/lib/motorContexto'
import { ETIQUETA_NIVEL_CANONICO, ORDEN_NIVELES_CANONICOS, type NivelTextoCanonico } from '@/lib/seguimiento/conversionCalificacion'
import { alumnosDelConcentrado, cumpleFiltro, textoAlumnosDelConcentrado, type ConcentradoGrupo, type FiltroHistorial, type InscripcionEnHistorialAlumno } from '@/lib/seguimiento/historialGrupo'
import { nombreConVigencia, vigenciaRegistrada, type AsistenciaPeriodo } from '@/lib/asistencia/asistenciaPeriodo'
import { cuando, notaCobertura, notaHistorica, type ConsultaAsistenciaGrupo } from '@/lib/asistencia/textoAsistencia'
import { LIMITES_PRESENTACION as L, type CategoriaBarras, type ConteoNiveles, type FilaDistribucion, type Indicador, type SerieBarras } from './contrato'
import type { NuevaPresentacion } from './emision'

const corto = (t: string, max: number = L.etiqueta) => (t.length > max ? `${t.slice(0, max - 1)}…` : t)
const plural = (n: number, uno: string, varios: string) => `${n} ${n === 1 ? uno : varios}`
const mayuscula = (t: string) => t.charAt(0).toUpperCase() + t.slice(1)
const textoNiveles = (d: ConteoNiveles) => ORDEN_NIVELES_CANONICOS.filter((n) => d[n] > 0).map((n) => `${d[n]} ${ETIQUETA_NIVEL_CANONICO[n]}`).join(', ')
const totalNiveles = (d: ConteoNiveles) => ORDEN_NIVELES_CANONICOS.reduce((s, n) => s + d[n], 0)
function sumaNiveles(conteos: ConteoNiveles[]): ConteoNiveles {
  return Object.fromEntries(ORDEN_NIVELES_CANONICOS.map((n) => [n, conteos.reduce((s, c) => s + c[n], 0)])) as Record<NivelTextoCanonico, number>
}
// Si hay más filas de las que caben, se dice cuántas se muestran.
function recorte<T>(filas: T[], max: number): { filas: T[]; nota: string | null } {
  return filas.length > max ? { filas: filas.slice(0, max), nota: `Se muestran ${max} de ${filas.length}; el texto de la respuesta incluye el resto.` } : { filas, nota: null }
}

// ------------------------------------------------------------------
// Asistencia del grupo
// ------------------------------------------------------------------
type NivelDetalle = 'cantidad' | 'nombres' | 'resumen' | 'completo' | null
export type ResumenAsistenciaHoy = { presentes: string[]; faltas: string[]; retardos: string[]; sinRegistrarHoy: string[] }

const SERIES_DIA: SerieBarras[] = [
  { clave: 'presentes', etiqueta: 'Presentes', tono: 'presente' },
  { clave: 'retardos', etiqueta: 'Retardos', tono: 'retardo' },
  { clave: 'faltas', etiqueta: 'Faltas', tono: 'falta' },
  { clave: 'justificadas', etiqueta: 'Justificadas', tono: 'justificada' },
  { clave: 'sin-registro', etiqueta: 'Sin registro', tono: 'sin_registro' },
]

// Un día: proporción de presentes, retardos, faltas (y sin registro) del
// grupo. Solo para el reporte completo o el resumen (nunca para una cifra o
// una lista de nombres) y solo si hay registros.
function presentacionDia(conteos: { presentes: number; retardos: number; faltas: number; justificadas: number; sinRegistro: number }, titulo: string, conPorcentaje: boolean): NuevaPresentacion | null {
  const total = conteos.presentes + conteos.retardos + conteos.faltas + conteos.justificadas + conteos.sinRegistro
  if (total === 0 || conteos.sinRegistro === total) return null
  const valores = [conteos.presentes, conteos.retardos, conteos.faltas, conteos.justificadas, conteos.sinRegistro]
  const series = SERIES_DIA.filter((_, i) => i < 3 || valores[i] > 0)
  const usados = valores.filter((v, i) => i < 3 || v > 0)
  const indicadores: Indicador[] = [{ clave: 'alumnos', etiqueta: 'Alumnos', valor: total, formato: 'entero' }]
  if (conPorcentaje) {
    // El mismo porcentaje oficial que da el texto: (presentes + retardos) ÷ total.
    const porcentaje = Math.round(calcularPorcentajeAsistencia({ presentes: conteos.presentes, retardos: conteos.retardos, faltas: conteos.faltas, sinRegistrar: conteos.sinRegistro, total }) * 10) / 10
    indicadores.unshift({ clave: 'asistencia', etiqueta: 'Asistencia', valor: porcentaje, formato: 'porcentaje', detalle: `(presentes + retardos) ÷ ${total} alumnos${conteos.sinRegistro ? `, incluidos ${conteos.sinRegistro} sin registro` : ''}` })
  }
  const partes = [plural(conteos.presentes, 'presente', 'presentes'), plural(conteos.retardos, 'retardo', 'retardos'), plural(conteos.faltas, 'falta', 'faltas'), ...(conteos.justificadas ? [plural(conteos.justificadas, 'justificada', 'justificadas')] : []), ...(conteos.sinRegistro ? [`${conteos.sinRegistro} sin registro`] : [])]
  return {
    tipo: 'barras',
    contenido: { titulo, descripcion: `${mayuscula(partes.join(', '))}, de ${plural(total, 'alumno', 'alumnos')}.` },
    datos: {
      unidad: 'alumnos',
      series,
      categorias: [{ clave: 'grupo', etiqueta: 'Grupo', valores: usados }],
      indicadores,
      ...(conteos.sinRegistro ? { notas: ['«Sin registro» son alumnos sin asistencia capturada ese día: no cuentan como faltas.'] } : {}),
    },
    vista: { apiladas: true },
  }
}

export function presentacionAsistenciaHoy(r: ResumenAsistenciaHoy, nivel: NivelDetalle, categoria: string | null): NuevaPresentacion | null {
  const n = nivel ?? 'completo'
  if (n === 'cantidad' || n === 'nombres' || categoria === 'total') return null
  return presentacionDia({ presentes: r.presentes.length, retardos: r.retardos.length, faltas: r.faltas.length, justificadas: 0, sinRegistro: r.sinRegistrarHoy.length }, 'Asistencia de hoy', true)
}

export function presentacionAsistenciaPeriodo(d: AsistenciaPeriodo, c: ConsultaAsistenciaGrupo): NuevaPresentacion | null {
  if ((c.categoria === 'total' && !c.ranking) || d.cobertura === 'sin_registros' || c.nivel === 'cantidad' || (c.nivel === 'nombres' && !c.ranking)) return null
  if (d.porDia && !c.ranking) {
    const p = d.porDia
    return presentacionDia({ presentes: p.presentes.length, retardos: p.retardos.length, faltas: p.faltas.length, justificadas: p.justificadas.length, sinRegistro: p.sinRegistro.length }, corto(`Asistencia · ${d.periodo.etiqueta}`, L.titulo), false)
  }
  if (d.alumnos.length < 2) return null
  const principal: 'faltas' | 'retardos' = c.categoria === 'retardos' ? 'retardos' : 'faltas'
  const conJustificadas = d.alumnos.some((a) => a.justificadas > 0)
  const series: SerieBarras[] = [
    { clave: 'faltas', etiqueta: 'Faltas', tono: 'falta' },
    { clave: 'retardos', etiqueta: 'Retardos', tono: 'retardo' },
    ...(conJustificadas ? [{ clave: 'justificadas', etiqueta: 'Justificadas', tono: 'justificada' as const }] : []),
  ]
  const dias = d.fechasConRegistro.length
  const ordenados = [...d.alumnos].sort((a, b) => (a.dias === 0 ? 1 : 0) - (b.dias === 0 ? 1 : 0) || b[principal] - a[principal] || a.nombre.localeCompare(b.nombre, 'es', { sensitivity: 'base' }))
  const { filas, nota } = recorte(ordenados, L.barras.categorias)
  const categorias: CategoriaBarras[] = filas.map((a, i) => ({
    clave: `a${i + 1}`,
    etiqueta: corto(a.nombre),
    // Sin ningún día registrado: sin registro, nunca cero faltas.
    valores: a.dias === 0 ? series.map(() => null) : [a.faltas, a.retardos, ...(conJustificadas ? [a.justificadas] : [])],
    // Cobertura según SU pertenencia al grupo (días en que se esperaba su
    // registro) y, si ya no está en la lista actual, su vigencia registrada.
    ...((): { nota?: string } => {
      const partes = [vigenciaRegistrada(a), a.dias === 0 ? 'Sin registros en el periodo' : a.esperados !== null && a.dias < a.esperados ? `Registro en ${a.dias} de ${a.esperados} días` : null].filter((x): x is string => !!x)
      return partes.length ? { nota: corto(partes.join(' · '), L.nota) } : {}
    })(),
  }))
  const total = (k: 'faltas' | 'retardos') => d.alumnos.reduce((s, a) => s + a[k], 0)
  const indicadores: Indicador[] = [
    { clave: 'dias', etiqueta: 'Días con registro', valor: dias, formato: 'entero', ...(d.diasHabiles !== null ? { detalle: `de ${d.diasHabiles} días hábiles del periodo` } : {}) },
    { clave: 'faltas', etiqueta: 'Faltas registradas', valor: total('faltas'), formato: 'entero' },
    { clave: 'retardos', etiqueta: 'Retardos registrados', valor: total('retardos'), formato: 'entero' },
    ...(d.alumnosIncompletos > 0 ? [{ clave: 'incompletos', etiqueta: 'Con registro incompleto', valor: d.alumnosIncompletos, formato: 'entero' as const, detalle: 'alumnos sin registro en algún día registrado' }] : []),
  ]
  const conCampo = ordenados.filter((a) => a.dias > 0 && a[principal] > 0).slice(0, 3)
  const notas = [
    'Cada barra cuenta solo los días con registro de ese alumno; «Sin registro» no equivale a cero faltas.',
    ...(notaCobertura(d).trim() ? [corto(notaCobertura(d).trim(), L.nota)] : []),
    ...(notaHistorica(d).trim() ? [corto(notaHistorica(d).trim(), L.nota)] : []),
    ...(nota ? [nota] : []),
  ].slice(0, L.notas)
  return {
    tipo: 'barras',
    contenido: {
      titulo: corto(`${principal === 'faltas' ? 'Faltas' : 'Retardos'} por alumno · ${d.periodo.etiqueta}`, L.titulo),
      descripcion: corto(`${mayuscula(cuando(d.periodo))}, ${plural(dias, 'día con registro', 'días con registro')} del grupo. ${conCampo.length ? `Más ${principal}: ${conCampo.map((a) => `${nombreConVigencia(a)} (${a[principal]})`).join(', ')}.` : `No hay ${principal} registrad${principal === 'faltas' ? 'as' : 'os'}.`}`, L.descripcion),
    },
    datos: { unidad: principal, series, categorias, indicadores, notas },
    vista: { apiladas: true, visibles: Math.min(10, categorias.length) },
  }
}

// ------------------------------------------------------------------
// Resultados de evaluación (niveles confirmados)
// ------------------------------------------------------------------
const NOTA_SIN_EVALUAR = '«Sin evaluar» es una casilla sin marca en la hoja, no un nivel. Solo se cuentan resultados confirmados.'

export function presentacionResultadosGrupo(c: ConcentradoGrupo, grupo: string | null, filtroTexto: string): NuevaPresentacion | null {
  if (!c.proyectos.length) return null
  const porProyecto = c.proyectos.length > 1
  const todas: FilaDistribucion[] = porProyecto
    ? c.proyectos.map((p, i) => ({
        clave: `p${i + 1}`,
        etiqueta: corto(p.proyecto.nombre ?? 'Proyecto'),
        detalle: corto(`${p.proyecto.periodo?.nombre ?? 'Sin periodo asignado'}${p.sinRegistro ? ` · ${plural(p.sinRegistro, 'alumno sin registro', 'alumnos sin registro')}` : ''}`, L.detalle),
        conteos: p.alumnosConResultados ? p.distribucion : null,
      }))
    : c.alumnos.map((a, i) => {
        const celda = a.proyectos[0]
        const historico = a.inscripcion.estatus !== 'activo' ? (a.inscripcion.estatus === 'baja' ? 'Baja · resultados históricos' : 'No activo · resultados históricos') : null
        return { clave: `a${i + 1}`, etiqueta: corto(a.inscripcion.nombre), ...(celda?.estado === 'con_resultados' ? (historico ? { detalle: historico } : {}) : { detalle: 'Sin registro en el proyecto' }), conteos: celda?.estado === 'con_resultados' ? celda.distribucion : null }
      })
  const { filas, nota } = recorte(todas, L.distribucion.filas)
  const alumnos = alumnosDelConcentrado(c)
  const alumnosConResultados = c.alumnos.filter((a) => a.proyectos.some((x) => x.estado === 'con_resultados')).length
  const sinRegistro = c.alumnos.filter((a) => a.sinRegistro > 0).length
  const indicadores: Indicador[] = [
    { clave: 'proyectos', etiqueta: 'Proyectos', valor: c.proyectos.length, formato: 'entero' },
    { clave: 'alumnos', etiqueta: 'Alumnos en los resultados', valor: alumnos.total, formato: 'entero', detalle: alumnos.historicos ? `${alumnos.activos} activos · ${alumnos.historicos} ${alumnos.historicosConBaja ? 'con baja' : 'no activos'}` : `${alumnos.activos} activos` },
    { clave: 'apoyo', etiqueta: 'En Requiere apoyo', valor: c.indicadoresRequierenApoyo, formato: 'entero', detalle: `indicadores de ${plural(c.alumnosConIndicadoresEnApoyo, 'alumno', 'alumnos')}` },
    { clave: 'sin-evaluar', etiqueta: 'Sin evaluar', valor: c.distribucion.no_evaluado, formato: 'entero', detalle: 'indicadores sin marca en la hoja' },
  ]
  const notas = [NOTA_SIN_EVALUAR, ...(sinRegistro ? [`${plural(sinRegistro, 'alumno activo no tiene', 'alumnos activos no tienen')} registro en al menos un proyecto.`] : []), ...(nota ? [nota] : [])].slice(0, L.notas)
  const unProyecto = porProyecto ? '' : ` del proyecto «${c.proyectos[0].proyecto.nombre ?? 'Proyecto'}»`
  return {
    tipo: 'distribucion',
    contenido: {
      titulo: corto(`Resultados confirmados${grupo ? ` · ${grupo}` : ''}`, L.titulo),
      descripcion: corto(`${plural(totalNiveles(c.distribucion), 'indicador confirmado', 'indicadores confirmados')}${filtroTexto}${unProyecto}, ${porProyecto ? `en ${plural(c.proyectos.length, 'proyecto', 'proyectos')}` : `de ${plural(alumnosConResultados, 'alumno', 'alumnos')}`} (${textoAlumnosDelConcentrado(alumnos)}): ${textoNiveles(c.distribucion) || 'sin indicadores'}.`, L.descripcion),
    },
    datos: { dimension: porProyecto ? 'Proyecto' : 'Alumno', unidad: 'indicadores', filas, total: c.distribucion, indicadores, notas },
    vista: { visibles: Math.min(10, filas.length) },
  }
}

export function presentacionResultadosAlumno(nombre: string, ins: InscripcionEnHistorialAlumno | null, filtro: FiltroHistorial, filtroTexto: string): NuevaPresentacion | null {
  const items = (ins?.periodos ?? []).flatMap((g) => g.proyectos).filter((x) => cumpleFiltro(x.proyecto, filtro))
  const con = items.flatMap((x) => (x.estado === 'con_resultados' ? [x] : []))
  if (!con.length) return null
  const { filas, nota } = recorte(items.map((x, i): FilaDistribucion => ({
    clave: `p${i + 1}`,
    etiqueta: corto(x.proyecto.nombre ?? 'Proyecto'),
    detalle: corto(x.estado === 'con_resultados' ? x.proyecto.periodo?.nombre ?? 'Sin periodo asignado' : 'Sin registro suyo en este proyecto', L.detalle),
    conteos: x.estado === 'con_resultados' ? x.distribucion : null,
  })), L.distribucion.filas)
  const total = sumaNiveles(con.map((x) => x.distribucion))
  const sinRegistro = items.length - con.length
  const indicadores: Indicador[] = [
    { clave: 'proyectos', etiqueta: 'Proyectos con resultados', valor: con.length, formato: 'entero', ...(sinRegistro ? { detalle: `${sinRegistro} sin registro` } : {}) },
    { clave: 'apoyo', etiqueta: 'En Requiere apoyo', valor: total.requiere_apoyo, formato: 'entero', detalle: 'indicadores confirmados' },
    { clave: 'sin-evaluar', etiqueta: 'Sin evaluar', valor: total.no_evaluado, formato: 'entero', detalle: 'indicadores sin marca en la hoja' },
  ]
  return {
    tipo: 'distribucion',
    contenido: {
      titulo: corto(`Resultados confirmados · ${nombre}`, L.titulo),
      descripcion: corto(`${nombre}: ${plural(totalNiveles(total), 'indicador confirmado', 'indicadores confirmados')}${filtroTexto} en ${plural(con.length, 'proyecto', 'proyectos')}: ${textoNiveles(total) || 'sin indicadores'}.`, L.descripcion),
    },
    datos: { dimension: 'Proyecto', unidad: 'indicadores', filas, total, indicadores, notas: [NOTA_SIN_EVALUAR, ...(nota ? [nota] : [])] },
    vista: { visibles: Math.min(10, filas.length) },
  }
}
