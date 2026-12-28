// lib/asistente/herramientasModulo.ts
//
// Separación estricta entre conversación libre y consultas de módulos
// internos (ver "Corrección de arquitectura — separación estricta
// entre conversación libre y consultas de módulos internos"). Para
// CUALQUIER intención que el Clasificador de Nivel 0 reconozca como
// una consulta a un módulo (Asistencias, Incidencias, Apoyo,
// Documentos, y cualquier futura), la respuesta SIEMPRE sale de una
// Herramienta ejecutada con éxito, formateada de forma determinista —
// nunca del modelo grande componiendo texto libre. Si la herramienta
// falla o los datos indispensables no están, se responde con un error
// controlado o una aclaración, pero JAMÁS se deja que el LLM complete
// la respuesta con una inferencia.
//
// Qué NO vive aquí a propósito: ficha_descriptiva, planeacion_nueva y
// consultar_calendario. Esos tres son generación/razonamiento real
// sobre datos reales inyectados (un documento redactado, una
// respuesta sobre un rango de fechas en lenguaje natural) — la
// composición del texto ES el producto, no un bug a eliminar. La
// garantía que sí aplica ahí (y ya aplica) es "nunca redactar sin
// datos reales de por medio", no "cero composición" — ver el bloque
// Nivel 4 en app/api/chat/route.ts. Tratar de forzarlos a un molde de
// "cero LLM" produciría una ficha llena de espacios en blanco en vez
// de un perfil redactado, que es exactamente lo que se pidió construir.
//
// Tampoco viven aquí las escrituras (marcar_asistencia_individual,
// registrar_asistencia) ni la navegación (consultar_alumno_lista,
// navegar_alumno_lista, navegar_lista_filtrada) — ya son 100%
// deterministas desde antes (nunca pasan por el modelo grande), solo
// que con una forma de resultado distinta (confirmación de escritura,
// marcador de navegación) a la de "formatearRespuesta(datos): string"
// que usa este registro.

import type { SupabaseClient } from '@supabase/supabase-js'
import type { ClasificacionNivel0 } from '../clasificadorNivel0'
import type { SesionContexto } from '../sesionContexto'
import {
  asistenciaGrupoResumen,
  calcularPorcentajeAsistencia,
  consultarAsistenciaAlumno,
  documentosDelDocente,
  incidenciasAlumno,
  necesidadesApoyoGrupo,
  periodosEvaluacionDelCiclo,
  nombreDelCiclo,
  periodosEvaluacionDeCiclos,
  type ConteoAsistencia,
  type PeriodoEvaluacion,
} from '../motorContexto'
import { formatearFecha } from '../tiempo/TimeService'
import { normalizarPeriodo, periodoAsistenciaEnTexto, type PeriodoAsistencia, type ResolucionPeriodo } from '../asistencia/periodoAsistencia'
import { alumnosActuales, asistenciaDelPeriodo, type AsistenciaPeriodo } from '../asistencia/asistenciaPeriodo'
import { textoAsistenciaAlumno, textoAsistenciaGrupo, type ConsultaAsistenciaGrupo } from '../asistencia/textoAsistencia'
import { datosConcentradoGrupo, historialAlumnoCompleto } from '../seguimiento/historialAcademico'
import { construirConcentradoGrupo, cumpleFiltro, type ConcentradoGrupo, type FiltroHistorial, type InscripcionEnHistorialAlumno } from '../seguimiento/historialGrupo'
import { campoEnTexto, contextoOrientacionGrupo, inscripcionActiva, lineasEvidenciaPorAlumno, periodoEnTexto, proyectoEnTexto, textoFiltro, textoResultadosAlumno, textoResultadosGrupo } from '../seguimiento/consultaHistorial'
import type { AccionNavegacion } from './tipos'
import type { FuenteConfirmada, FuenteDeModulo, RefProyecto } from './fuentesConfirmadas'
import type { HerramientaDatosInternos, Presentacion } from '../presentacion/contrato'
import { crearPresentacionDeDatosInternos, type NuevaPresentacion } from '../presentacion/emision'
import { presentacionAsistenciaHoy, presentacionAsistenciaPeriodo, presentacionResultadosAlumno, presentacionResultadosGrupo } from '../presentacion/academicas'
import { listarPlaneaciones } from '../planeacion/persistencia'
import {
  MAXIMO_OPCIONES,
  coincidenciasPorNombre,
  elegirVersion,
  firmarOriginalPropio,
  guardarReferenciaPlaneacion,
  leerReferenciaPlaneacion,
  preguntaCambio,
  rangoDeFechasEnTexto,
  rangoLegible,
  textoOpciones,
  textoPlaneacion,
  trabajadasEnRango,
  versionesDePlaneacion,
  type RangoFechas,
  type VersionSolicitada,
} from '../planeacion/consultaPlaneaciones'
import type { EstadoPlaneacion, Planeacion } from '../planeacion/tipos'

export type ResultadoHerramientaModulo<T> = { exito: true; datos: T } | { exito: false; error: string }

export type ContextoEjecucionHerramienta = {
  sb: SupabaseClient
  sesion: SesionContexto
  userId: string | null
  zonaHoraria: string | null | undefined
  // Solo para ajustar la brevedad de la respuesta en el canal de voz
  // (ver planeacion_consultar, C-005 Paso 3A) — 'voice' cuando el
  // turno vino de conversación hablada (channel==="voice" en
  // app/api/chat/route.ts), 'text'/undefined en cualquier otro caso.
  // Las herramientas existentes no lo usan — campo opcional, aditivo.
  canal?: 'voice' | 'text'
  // Conversación propia validada (RLS) — referencia contextual de la
  // consulta de planeaciones (conversaciones_chat.planeacion_activa).
  conversacionId?: string | null
  // Hito 3d: texto del turno (periodo, campo o proyecto pedidos, leídos
  // con reglas fijas) y el alumno abierto en pantalla («este alumno»),
  // ya validado contra el grupo activo por quien llama.
  mensaje?: string
  alumnoEnPantalla?: { alumno_id: string; nombre: string } | null
  // Periodo de la respuesta de asistencia anterior, para una continuación
  // sin periodo propio («¿y quién tiene más?»); validado por la ruta.
  periodoReferido?: PeriodoAsistencia | null
}

type DisponibilidadHerramienta = { listo: true } | { listo: false; mensaje: string }

export type DefinicionHerramientaModulo<TDatos> = {
  intent: string
  // Se corre ANTES de ejecutar: ¿hay lo indispensable (alumno
  // resuelto, grupo activo con ciclo escolar, etc.)? Si no, regresa el
  // mensaje de aclaración determinista — nunca se ejecuta a medias ni
  // se cae al modelo grande a "improvisar" por falta de un dato.
  puedeEjecutar: (clasificacion: ClasificacionNivel0, ctx: ContextoEjecucionHerramienta) => DisponibilidadHerramienta
  ejecutar: (clasificacion: ClasificacionNivel0, ctx: ContextoEjecucionHerramienta) => Promise<ResultadoHerramientaModulo<TDatos>>
  formatearRespuesta: (datos: TDatos, clasificacion: ClasificacionNivel0, ctx: ContextoEjecucionHerramienta) => string
  // Procedencia (lib/asistente/fuentesConfirmadas.ts): referencias exactas a
  // los registros usados, solo en fuentes con identidad suficiente.
  fuente?: (datos: TDatos, clasificacion: ClasificacionNivel0, ctx: ContextoEjecucionHerramienta) => FuenteConfirmada | null
  // Representación para ORIENTAR (contexto del cerebro, nunca la respuesta
  // visible): si existe, sustituye a formatearRespuesta en modo contexto.
  formatearContexto?: (datos: TDatos, clasificacion: ClasificacionNivel0, ctx: ContextoEjecucionHerramienta) => string
  // Presentación visual (MPI, lib/presentacion/academicas.ts) de los MISMOS
  // datos de la respuesta determinista; null si no aporta (una cifra, una
  // lista breve o sin datos). Su procedencia la fija el despachador.
  presentacion?: (datos: TDatos, clasificacion: ClasificacionNivel0, ctx: ContextoEjecucionHerramienta) => NuevaPresentacion | null
}

function definir<T>(def: DefinicionHerramientaModulo<T>): DefinicionHerramientaModulo<unknown> {
  return def as DefinicionHerramientaModulo<unknown>
}

// --- Periodo de una consulta de asistencia (lib/asistencia) ---
// El periodo se lee del texto del docente con reglas fijas y su fecha local;
// en una continuación («¿y quién tiene más?») se hereda el de la respuesta
// anterior (ctx.periodoReferido, validado por la ruta).
const RANKING_ASISTENCIA = /\b(?:mas|mayor numero de) (?:faltas|retardos|inasistencias)\b|\b(?:falto|faltado|faltaron) mas\b|\bquien(?:es)? (?:tiene|tienen|lleva|llevan) mas\b/
async function periodoDeConsultaAsistencia(ctx: ContextoEjecucionHerramienta): Promise<ResolucionPeriodo> {
  const texto = ctx.mensaje ?? ''
  // Periodos (y el nombre del ciclo para nombrarlo en la aclaración) solo si
  // el docente menciona un trimestre o periodo: siempre los del ciclo de la sesión.
  const cicloId = /\b(trimestre|periodo|bimestre)\b/.test(normalizarPeriodo(texto)) ? ctx.sesion.ciclo_escolar_id : null
  const [periodos, ciclo] = cicloId ? await Promise.all([periodosEvaluacionDelCiclo(ctx.sb, cicloId), nombreDelCiclo(ctx.sb, cicloId)]) : [[], null]
  const r = periodoAsistenciaEnTexto(texto, ctx.sesion.fecha_actual, periodos, ciclo)
  if (r.tipo === 'ninguno' && ctx.periodoReferido) return { tipo: 'periodo', periodo: ctx.periodoReferido, frase: '' }
  return r
}
const periodoDeHoy = (hoy: string): PeriodoAsistencia => (periodoAsistenciaEnTexto('hoy', hoy) as { periodo: PeriodoAsistencia }).periodo

// --- Asistencia de un alumno (ciclo completo, o el periodo pedido) ---
type DatosAsistenciaAlumno = { aclaracion: string } | { periodo: AsistenciaPeriodo } | { ciclo: { faltas: number; retardos: number; justificadas: number; dias_registrados: number } }
const herramientaConsultarAsistencia = definir({
  intent: 'consultar_asistencia',
  puedeEjecutar: (clasificacion, ctx) => {
    if (!clasificacion.entidades_resueltas.alumno_id) return { listo: false, mensaje: '¿De qué alumno quieres consultar la asistencia?' }
    if (!ctx.sesion.ciclo_escolar_id) return { listo: false, mensaje: 'No tengo un grupo activo con ciclo escolar configurado para consultar la asistencia.' }
    return { listo: true }
  },
  ejecutar: async (clasificacion, ctx) => {
    try {
      const r = await periodoDeConsultaAsistencia(ctx)
      if (r.tipo === 'aclaracion') return { exito: true, datos: { aclaracion: r.mensaje } as DatosAsistenciaAlumno }
      if (r.tipo === 'periodo' && ctx.sesion.grupo_activo_id) {
        const periodo = await asistenciaDelPeriodo(ctx.sb, { grupoId: ctx.sesion.grupo_activo_id, cicloEscolarId: ctx.sesion.ciclo_escolar_id, periodo: r.periodo, zonaHoraria: ctx.sesion.zona_horaria })
        return { exito: true, datos: { periodo } as DatosAsistenciaAlumno }
      }
      const datos = await consultarAsistenciaAlumno(ctx.sb, clasificacion.entidades_resueltas.alumno_id!, ctx.sesion.ciclo_escolar_id!)
      return { exito: true, datos: { ciclo: datos } as DatosAsistenciaAlumno }
    } catch (e) {
      console.error('[HERRAMIENTA] consultar_asistencia — fallo consultando:', e)
      return { exito: false, error: 'No fue posible consultar la asistencia registrada' }
    }
  },
  formatearRespuesta: (datos: DatosAsistenciaAlumno, clasificacion) => {
    const nombre = clasificacion.entidades_resueltas.alumno_nombre_detectado || 'ese alumno'
    if ('aclaracion' in datos) return datos.aclaracion
    if ('periodo' in datos) return textoAsistenciaAlumno(datos.periodo, clasificacion.entidades_resueltas.alumno_id!, clasificacion.entidades_resueltas.alumno_nombre_detectado)
    const d = datos.ciclo
    if (!d.dias_registrados) return `${nombre} no tiene registros de asistencia en el ciclo escolar.`
    return `${nombre} lleva ${d.faltas} falta(s), ${d.retardos} retardo(s) y ${d.justificadas} justificada(s) de ${d.dias_registrados} días registrados en el ciclo escolar.`
  },
  fuente: (datos: DatosAsistenciaAlumno, clasificacion, ctx) => 'periodo' in datos && ctx.sesion.grupo_activo_id && clasificacion.entidades_resueltas.alumno_id
    ? { tipo: 'asistencia', grupoId: ctx.sesion.grupo_activo_id, alumnoId: clasificacion.entidades_resueltas.alumno_id, nombre: clasificacion.entidades_resueltas.alumno_nombre_detectado, periodo: datos.periodo.periodo, consulta: { categoria: null, nivel: null, ranking: false }, consultadoEn: new Date().toISOString() }
    : null,
})

// --- Asistencia del grupo: hoy (reporte de siempre) o el periodo pedido ---
type ResumenHoy = { fecha: string; presentes: string[]; faltas: string[]; retardos: string[]; sinRegistrarHoy: string[]; ultimaFechaRegistrada: string | null }
type DatosAsistenciaGrupo = { aclaracion: string } | { hoy: ResumenHoy } | { periodo: AsistenciaPeriodo; consulta: ConsultaAsistenciaGrupo }
const consultaDeClasificacion = (clasificacion: ClasificacionNivel0, ctx: ContextoEjecucionHerramienta): ConsultaAsistenciaGrupo => ({
  categoria: clasificacion.categoria_asistencia_grupo ?? null,
  nivel: clasificacion.nivel_detalle_asistencia_grupo ?? null,
  ranking: RANKING_ASISTENCIA.test(normalizarPeriodo(ctx.mensaje ?? '')),
})
const herramientaConsultarAsistenciaGrupo = definir({
  intent: 'consultar_asistencia_grupo',
  puedeEjecutar: (_clasificacion, ctx) => {
    if (!ctx.sesion.grupo_activo_id) return { listo: false, mensaje: 'No tengo un grupo activo configurado para consultar la asistencia.' }
    return { listo: true }
  },
  ejecutar: async (clasificacion, ctx) => {
    try {
      const consulta = consultaDeClasificacion(clasificacion, ctx)
      const r = await periodoDeConsultaAsistencia(ctx)
      if (r.tipo === 'aclaracion') return { exito: true, datos: { aclaracion: r.mensaje } as DatosAsistenciaGrupo }
      const hoy = ctx.sesion.fecha_actual
      // Sin periodo o «hoy» sin ranking: el reporte de siempre del día. Un
      // ranking sin periodo cubre lo que va del ciclo (y lo dice).
      const esHoy = r.tipo === 'ninguno' || (r.periodo.tipo === 'dia' && r.periodo.desde === hoy)
      if (esHoy && !consulta.ranking) {
        const resumen = await asistenciaGrupoResumen(ctx.sb, ctx.sesion.grupo_activo_id!, hoy, ctx.sesion.ciclo_escolar_id)
        return { exito: true, datos: { hoy: resumen } as DatosAsistenciaGrupo }
      }
      const periodo = r.tipo === 'periodo' ? r.periodo : (periodoAsistenciaEnTexto('en lo que va del ciclo', hoy) as { periodo: PeriodoAsistencia }).periodo
      const d = await asistenciaDelPeriodo(ctx.sb, { grupoId: ctx.sesion.grupo_activo_id!, cicloEscolarId: ctx.sesion.ciclo_escolar_id, periodo, zonaHoraria: ctx.sesion.zona_horaria })
      return { exito: true, datos: { periodo: d, consulta } as DatosAsistenciaGrupo }
    } catch (e) {
      console.error('[HERRAMIENTA] consultar_asistencia_grupo — fallo consultando:', e)
      return { exito: false, error: 'No fue posible consultar la asistencia del grupo' }
    }
  },
  formatearRespuesta: (datosConsulta: DatosAsistenciaGrupo, clasificacion, ctx) => {
    if ('aclaracion' in datosConsulta) return datosConsulta.aclaracion
    if ('periodo' in datosConsulta) return textoAsistenciaGrupo(datosConsulta.periodo, datosConsulta.consulta, alumnosActuales(datosConsulta.periodo))
    const datos = datosConsulta.hoy
    // Total = los 4 estados oficiales (ver clasificarEstadoAsistencia
    // en lib/motorContexto.ts) — "sin registrar" cuenta para el total
    // de alumnos, nunca para el % de asistencia. calcularPorcentajeAsistencia
    // (lib/motorContexto.ts) es la ÚNICA función de todo el proyecto
    // que calcula este %: un retardo SÍ cuenta como asistencia, nunca
    // solo los presentes (ver "Corregir el cálculo de asistencia
    // utilizado por el Chat IA").
    const conteo: ConteoAsistencia = {
      presentes: datos.presentes.length,
      faltas: datos.faltas.length,
      retardos: datos.retardos.length,
      sinRegistrar: datos.sinRegistrarHoy.length,
      total: datos.presentes.length + datos.faltas.length + datos.retardos.length + datos.sinRegistrarHoy.length,
    }
    const total = conteo.total

    // Ver "Corregir respuestas excesivas del modo voz": la respuesta
    // debe ajustarse a lo que realmente se preguntó — nunca el reporte
    // completo por default. nivel_detalle_asistencia_grupo/
    // categoria_asistencia_grupo vienen del Clasificador de Nivel 0
    // (regla 5.1). null/desconocido cae en "completo" (comportamiento
    // de siempre) para nunca perder información ante un caso no
    // cubierto por las reglas.
    const nivel = clasificacion.nivel_detalle_asistencia_grupo ?? 'completo'
    const categoria = clasificacion.categoria_asistencia_grupo
    if (nivel === 'cantidad' && categoria === 'total') return `El grupo tiene ${total} alumnos en total.`

    // Sin ningún registro hoy no se afirma nada de faltas ni presentes:
    // «sin registros» no es «cero faltas».
    if (total > 0 && conteo.sinRegistrar === total) {
      const ultima = datos.ultimaFechaRegistrada
      return `Hoy todavía no hay registros de asistencia del grupo.${ultima ? ` El último registro es del ${formatearFecha(ultima, ctx.zonaHoraria, { day: 'numeric', month: 'long' })}.` : ''}`
    }
    const pendientes = conteo.sinRegistrar ? ` (${conteo.sinRegistrar} alumno(s) sin registro hoy)` : ''

    if (nivel === 'cantidad') {
      switch (categoria) {
        case 'faltas':
          return `${datos.faltas.length === 0 ? 'No hay faltas registradas hoy' : datos.faltas.length === 1 ? 'Faltó 1 alumno' : `Faltaron ${datos.faltas.length} alumnos`}${pendientes}.`
        case 'presentes':
          return `Hay ${datos.presentes.length} presentes hoy${pendientes}.`
        case 'retardos':
          return `${datos.retardos.length === 0 ? 'No hay retardos registrados hoy' : datos.retardos.length === 1 ? 'Hubo 1 retardo' : `Hubo ${datos.retardos.length} retardos`}${pendientes}.`
      }
    }

    if (nivel === 'nombres') {
      switch (categoria) {
        case 'faltas':
          return `${datos.faltas.length === 0 ? 'No hay faltas registradas hoy' : datos.faltas.join(', ')}${pendientes}.`
        case 'presentes':
          return `${datos.presentes.length === 0 ? 'Nadie ha sido registrado como presente hoy' : datos.presentes.join(', ')}${pendientes}.`
        case 'retardos':
          return `${datos.retardos.length === 0 ? 'No hay retardos registrados hoy' : datos.retardos.join(', ')}${pendientes}.`
      }
    }

    if (nivel === 'resumen') {
      const porcentajeAsistencia = calcularPorcentajeAsistencia(conteo).toFixed(1)
      return `Total: ${total}. Presentes: ${datos.presentes.length}, ausentes: ${datos.faltas.length}, retardos: ${datos.retardos.length}${conteo.sinRegistrar ? `, sin registro: ${conteo.sinRegistrar}` : ''}. Asistencia: ${porcentajeAsistencia}%.`
    }

    // "completo" (o cualquier combinación nivel/categoria no cubierta
    // arriba, ej. nivel="nombres" categoria="total") — el reporte de
    // siempre, sin cambios.
    const fechaLegible = formatearFecha(datos.fecha, ctx.zonaHoraria, { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' })
    const porcentajeAsistencia = calcularPorcentajeAsistencia(conteo).toFixed(1)
    const lineas = [
      `Hoy, ${fechaLegible}.`,
      '',
      `Total de alumnos: ${total}`,
      '',
      `✅ Presentes: ${datos.presentes.length}`,
      `❌ Ausentes: ${datos.faltas.length}`,
      `🟡 Retardos: ${datos.retardos.length}`,
    ]
    if (datos.sinRegistrarHoy.length > 0) lineas.push(`⚪ Sin registrar: ${datos.sinRegistrarHoy.length}`)
    lineas.push('', `Asistencia: ${porcentajeAsistencia}%`)
    if (datos.faltas.length > 0) {
      lineas.push('', 'Alumnos ausentes:')
      datos.faltas.forEach((n) => lineas.push(`• ${n}`))
    }
    if (datos.retardos.length > 0) {
      lineas.push('', 'Alumnos con retardo:')
      datos.retardos.forEach((n) => lineas.push(`• ${n}`))
    }
    return lineas.join('\n')
  },
  presentacion: (datos: DatosAsistenciaGrupo, clasificacion) => {
    if ('aclaracion' in datos) return null
    if ('periodo' in datos) return presentacionAsistenciaPeriodo(datos.periodo, datos.consulta)
    return presentacionAsistenciaHoy(datos.hoy, clasificacion.nivel_detalle_asistencia_grupo ?? null, clasificacion.categoria_asistencia_grupo ?? null)
  },
  fuente: (datos: DatosAsistenciaGrupo, clasificacion, ctx) => {
    if ('aclaracion' in datos || !ctx.sesion.grupo_activo_id) return null
    const periodo = 'periodo' in datos ? datos.periodo.periodo : periodoDeHoy(ctx.sesion.fecha_actual)
    const consulta = 'periodo' in datos ? datos.consulta : consultaDeClasificacion(clasificacion, ctx)
    return { tipo: 'asistencia', grupoId: ctx.sesion.grupo_activo_id, alumnoId: null, nombre: null, periodo, consulta, consultadoEn: new Date().toISOString() }
  },
})

// --- Incidencias de un alumno ---
const herramientaConsultarIncidencias = definir({
  intent: 'consultar_incidencias_alumno',
  puedeEjecutar: (clasificacion) => {
    if (!clasificacion.entidades_resueltas.alumno_id) return { listo: false, mensaje: '¿De qué alumno quieres consultar las incidencias?' }
    return { listo: true }
  },
  ejecutar: async (clasificacion, ctx) => {
    try {
      const datos = await incidenciasAlumno(ctx.sb, clasificacion.entidades_resueltas.alumno_id!)
      return { exito: true, datos }
    } catch (e) {
      console.error('[HERRAMIENTA] consultar_incidencias_alumno — fallo consultando:', e)
      return { exito: false, error: 'No fue posible consultar las incidencias registradas' }
    }
  },
  formatearRespuesta: (datos: DatosIncidencias, clasificacion) => textoIncidencias(clasificacion.entidades_resueltas.alumno_nombre_detectado || 'ese alumno', datos),
  fuente: (datos: DatosIncidencias, clasificacion, ctx) => {
    const alumnoId = clasificacion.entidades_resueltas.alumno_id
    const ids = datos.incidencias.map((i) => i.id)
    if (!alumnoId || !ctx.sesion.grupo_activo_id || ids.some((id) => !id)) return null
    return { tipo: 'incidencias_alumno', grupoId: ctx.sesion.grupo_activo_id, alumnoId, nombre: clasificacion.entidades_resueltas.alumno_nombre_detectado || 'ese alumno', incidencias: ids as string[], consultadoEn: new Date().toISOString() }
  },
})

type DatosIncidencias = { total: number; incidencias: { id?: string; fecha: string; tipo: string; descripcion: string }[] }
function textoIncidencias(nombre: string, datos: DatosIncidencias): string {
  if (datos.total === 0) return `${nombre} no tiene incidencias registradas.`
  return `${nombre} tiene ${datos.total} incidencia(s) registrada(s)${datos.incidencias[0] ? `; la más reciente es del ${datos.incidencias[0].fecha} (${datos.incidencias[0].tipo}).` : '.'}`
}

// --- Necesidades de apoyo del grupo ---
const herramientaConsultarApoyo = definir({
  intent: 'consultar_apoyo',
  puedeEjecutar: (_clasificacion, ctx) => {
    if (!ctx.sesion.grupo_activo_id) return { listo: false, mensaje: 'No tengo un grupo activo configurado para consultar necesidades de apoyo.' }
    return { listo: true }
  },
  ejecutar: async (_clasificacion, ctx) => {
    try {
      // Hito 3d: además, los indicadores CONFIRMADOS en Requiere apoyo de
      // las hojas de evaluación (otro hecho, presentado por separado). Si
      // esa lectura falla, se responde con lo registrado y se avisa.
      const [necesidades, academico] = await Promise.all([
        necesidadesApoyoGrupo(ctx.sb, ctx.sesion.grupo_activo_id!),
        ctx.sesion.ciclo_escolar_id
          ? datosConcentradoGrupo(ctx.sb, ctx.sesion.grupo_activo_id!, ctx.sesion.ciclo_escolar_id).then((d) => construirConcentradoGrupo(d.historial, d.inscripciones)).catch((e) => { console.error('[HERRAMIENTA] consultar_apoyo — fallo leyendo resultados confirmados:', e); return 'error' as const })
          : Promise.resolve(null),
      ])
      return { exito: true, datos: { necesidades, academico } }
    } catch (e) {
      console.error('[HERRAMIENTA] consultar_apoyo — fallo consultando:', e)
      return { exito: false, error: 'No fue posible consultar las necesidades de apoyo registradas' }
    }
  },
  fuente: (datos: DatosApoyo, _clasificacion, ctx) => {
    if (!ctx.sesion.grupo_activo_id || datos.academico === 'error' || datos.necesidades.some((n) => !n.id)) return null
    return { tipo: 'apoyo', grupoId: ctx.sesion.grupo_activo_id, cicloId: ctx.sesion.ciclo_escolar_id, necesidades: datos.necesidades.map((n) => n.id!), proyectos: refsDeConcentrado(datos.academico), consultadoEn: new Date().toISOString() }
  },
  formatearRespuesta: (datos: DatosApoyo) => textoApoyo(datos),
  formatearContexto: (datos: DatosApoyo) => contextoApoyo(datos),
})
// Apoyo para ORIENTAR: necesidades registradas tal cual y, de evaluación, la
// evidencia estructurada por alumno (consultaHistorial.lineasEvidenciaPorAlumno).
function contextoApoyo(datos: DatosApoyo): string {
  const c = datos.academico
  const hayIndicadoresEnApoyo = !!c && c !== 'error' && c.indicadoresRequierenApoyo > 0
  const lineas: string[] = datos.necesidades.length
    ? [`Alumnos con necesidad de apoyo registrada (${datos.necesidades.length}):`, ...datos.necesidades.map((a) => `• ${a.nombre}${a.tipo ? ` — ${a.tipo}` : ''}`)]
    : [hayIndicadoresEnApoyo ? 'No hay necesidades de apoyo registradas en los expedientes de los alumnos (esto es aparte de los resultados de evaluación).' : 'No hay alumnos con necesidad de apoyo registrada todavía.']
  if (c === 'error') lineas.push('No pude consultar los resultados confirmados de las hojas de evaluación en este momento.')
  else if (c && c.proyectos.length) lineas.push('Resultados de evaluación confirmados:', ...lineasEvidenciaPorAlumno(c))
  return lineas.join('\n')
}
type DatosApoyo = { necesidades: { id?: string; nombre: string; tipo: string | null; descripcion: string | null }[]; academico: ConcentradoGrupo | 'error' | null }
function textoApoyo(datos: DatosApoyo): string {
    const lineas: string[] = []
    const c = datos.academico
    const hayIndicadoresEnApoyo = !!c && c !== 'error' && c.indicadoresRequierenApoyo > 0
    // Dos fuentes distintas: necesidades de apoyo del expediente e
    // indicadores de evaluación; sin necesidades, se dice de cuál se habla.
    if (datos.necesidades.length === 0) lineas.push(hayIndicadoresEnApoyo ? 'No hay necesidades de apoyo registradas en los expedientes de los alumnos (esto es aparte de los resultados de evaluación).' : 'No hay alumnos con necesidad de apoyo registrada todavía.')
    else {
      lineas.push(`Alumnos con necesidad de apoyo registrada (${datos.necesidades.length}):`)
      datos.necesidades.forEach((a) => lineas.push(`• ${a.nombre}${a.tipo ? ` — ${a.tipo}` : ''}`))
    }
    if (c === 'error') lineas.push('No pude consultar los resultados confirmados de las hojas de evaluación en este momento.')
    else if (c && c.proyectos.length) {
      if (c.indicadoresRequierenApoyo === 0) lineas.push('En las hojas de evaluación confirmadas, ningún indicador está en Requiere apoyo.')
      else {
        lineas.push(`Indicadores confirmados en Requiere apoyo en las hojas de evaluación (${c.indicadoresRequierenApoyo}):`)
        c.alumnos.filter((a) => a.apoyo.length).forEach((a) => lineas.push(`• ${a.inscripcion.nombre}: ${a.apoyo.map((x) => `${x.indicadorNumero}. ${x.indicadorEspecifico}`).join('; ')}`))
      }
    }
    return lineas.join('\n')
}
const refsDeConcentrado = (c: ConcentradoGrupo | null): RefProyecto[] =>
  (c?.proyectos ?? []).filter((p) => p.proyecto.confirmadoEn).map((p) => ({ id: p.proyecto.proyectoId, confirmadoEn: p.proyecto.confirmadoEn! }))

// --- Documentos ya generados por el docente ---
const herramientaConsultarDocumentos = definir({
  intent: 'consultar_documentos',
  puedeEjecutar: (_clasificacion, ctx) => {
    if (!ctx.userId) return { listo: false, mensaje: 'No pude identificar tu sesión para consultar tus documentos.' }
    return { listo: true }
  },
  ejecutar: async (_clasificacion, ctx) => {
    try {
      const datos = await documentosDelDocente(ctx.sb, ctx.userId!)
      return { exito: true, datos }
    } catch (e) {
      console.error('[HERRAMIENTA] consultar_documentos — fallo consultando:', e)
      return { exito: false, error: 'No fue posible consultar tus documentos generados' }
    }
  },
  formatearRespuesta: (datos: { total: number; recientes: { titulo: string; tipo: string; fecha: string }[] }, _clasificacion, ctx) => {
    if (datos.total === 0) return 'No has generado ningún documento todavía.'
    const lineas = [`Tienes ${datos.total} documento(s) generado(s). Los más recientes:`]
    datos.recientes.slice(0, 8).forEach((d) => {
      const fecha = formatearFecha(d.fecha, ctx.zonaHoraria, { day: 'numeric', month: 'short', year: 'numeric' })
      lineas.push(`• ${d.titulo} (${d.tipo}) — ${fecha}`)
    })
    return lineas.join('\n')
  },
})

// --- Planeaciones ya guardadas (C-005 Paso 3A; Hito 2, etapa 2) ---
//
// Solo lectura de las planeaciones: listarPlaneaciones (docente y grupo
// activo, solo confirmadas) y planeacion_versiones (RLS) vía
// lib/planeacion/consultaPlaneaciones.ts. La única escritura es la
// referencia contextual de la conversación (planeacion_activa).

// Quita diacríticos (acentos) tras normalizar a NFD, usando puntos de
// código explícitos (U+0300-U+036F) para no depender de caracteres
// combinantes literales en el código fuente.
const RANGO_DIACRITICOS = new RegExp('[̀-ͯ]', 'g')

function normalizarTexto(s: string): string {
  return s.toLowerCase().normalize('NFD').replace(RANGO_DIACRITICOS, '').trim()
}

const ORDINALES_PERIODO: Record<string, number> = {
  primer: 1, primero: 1, '1': 1, '1er': 1, '1ro': 1, '1°': 1,
  segundo: 2, '2': 2, '2do': 2, '2°': 2,
  tercer: 3, tercero: 3, '3': 3, '3er': 3, '3ro': 3, '3°': 3,
  cuarto: 4, '4': 4, '4to': 4, '4°': 4,
}

export function resolverPeriodoPorTexto(periodos: PeriodoEvaluacion[], texto: string): PeriodoEvaluacion | null {
  const normalizado = normalizarTexto(texto)
  for (const [palabra, numero] of Object.entries(ORDINALES_PERIODO)) {
    if (normalizado.includes(palabra)) {
      const encontrado = periodos.find((p) => p.numero_periodo === numero)
      if (encontrado) return encontrado
    }
  }
  return periodos.find((p) => normalizado.includes(normalizarTexto(p.nombre))) || null
}

// Hito 2, etapa 2 — la respuesta sale de planeacion_versiones (texto
// canónico y archivos originales de la versión), nunca de la proyección.
// Varias coincidencias → lista numerada y pregunta breve (las opciones
// quedan en la referencia de la conversación para responder "la 2").
type ResultadoConsultaPlaneaciones =
  // Sin ninguna planeación guardada en el grupo (sin filtro de por medio).
  | { tipo: 'vacio' }
  // Con filtro aplicado, pero cero coincidencias — el grupo SÍ tiene
  // planeaciones, solo que ninguna cumple el filtro.
  | { tipo: 'sin_coincidencias'; mensaje?: string }
  | { tipo: 'texto'; texto: string }

const ETIQUETA_ESTADO_PLANEACION: Record<EstadoPlaneacion, string> = {
  borrador: 'en borrador',
  publicada: 'publicadas',
  archivada: 'archivadas',
}

const MENSAJE_SIN_PLANEACIONES = 'Todavía no tienes planeaciones guardadas para este grupo.'
const MENSAJE_SIN_COINCIDENCIAS = 'No encontré planeaciones que coincidan con esa búsqueda.'
const MENSAJE_SIN_CONTEXTO = '¿De qué planeación? Dime su nombre o el periodo en que la trabajaste.'

function describirVersion(v: VersionSolicitada): string {
  if (v === 'anterior') return 'una versión anterior'
  if (v === 'original') return 'la versión original'
  if (v === 'vigente') return 'la versión vigente'
  return `la versión ${v}`
}

async function mostrarPlaneacion(p: Planeacion, pedida: VersionSolicitada | null, mostrada: number | null, ctx: ContextoEjecucionHerramienta): Promise<ResultadoConsultaPlaneaciones> {
  const versiones = await versionesDePlaneacion(ctx.sb, p.id)
  const version = elegirVersion(versiones, p.version, pedida, mostrada)
  if (!version) {
    if (versiones.length === 0) return { tipo: 'texto', texto: `«${p.nombre}» (${rangoLegible(p)}) no tiene una versión guardada que pueda mostrarte.` }
    const tiene = versiones.length === 1 ? 'solo tiene la versión 1' : `tiene las versiones 1 a ${versiones.length}`
    return { tipo: 'texto', texto: `«${p.nombre}» ${tiene}; no encontré ${describirVersion(pedida ?? 'vigente')}.` }
  }
  const texto = await textoPlaneacion(p, version, versiones.length, firmarOriginalPropio(ctx.userId), ctx.canal === 'voice', ctx.zonaHoraria)
  await guardarReferenciaPlaneacion(ctx.sb, ctx.conversacionId ?? null, { planeacionId: p.id, numero: version.numero, opciones: [] })
  return { tipo: 'texto', texto }
}

async function elegirEntre(encabezado: string, planeaciones: Planeacion[], pedida: VersionSolicitada | null, ctx: ContextoEjecucionHerramienta): Promise<ResultadoConsultaPlaneaciones> {
  if (planeaciones.length === 1) return mostrarPlaneacion(planeaciones[0], pedida, null, ctx)
  await guardarReferenciaPlaneacion(ctx.sb, ctx.conversacionId ?? null, { planeacionId: null, numero: null, opciones: planeaciones.slice(0, MAXIMO_OPCIONES).map((p) => p.id) })
  return { tipo: 'texto', texto: textoOpciones(encabezado, planeaciones, ctx.canal === 'voice', undefined, ctx.zonaHoraria) }
}

function porFechas(planeaciones: Planeacion[], rango: RangoFechas, ctx: ContextoEjecucionHerramienta): Promise<ResultadoConsultaPlaneaciones> | ResultadoConsultaPlaneaciones {
  const enRango = trabajadasEnRango(planeaciones, rango)
  if (enRango.length === 0) return { tipo: 'sin_coincidencias', mensaje: `No encontré planeaciones trabajadas ${rango.etiqueta}.` }
  return elegirEntre(`Trabajaste ${enRango.length} planeaciones ${rango.etiqueta}:`, enRango, null, ctx)
}

const herramientaConsultarPlaneaciones = definir({
  intent: 'planeacion_consultar',
  puedeEjecutar: (_clasificacion, ctx) => {
    if (!ctx.sesion.grupo_activo_id) return { listo: false, mensaje: 'No tengo un grupo activo configurado para consultar tus planeaciones.' }
    return { listo: true }
  },
  ejecutar: async (clasificacion, ctx): Promise<ResultadoHerramientaModulo<ResultadoConsultaPlaneaciones>> => {
    try {
      const grupoId = ctx.sesion.grupo_activo_id!
      const tipo = clasificacion.tipo_consulta_planeacion ?? 'listado_general'
      const pedida = clasificacion.version_planeacion_consulta ?? null
      const ok = (datos: ResultadoConsultaPlaneaciones) => ({ exito: true as const, datos })

      // Solo planeaciones confirmadas del docente y del grupo activo.
      const r = await listarPlaneaciones({ supabase: ctx.sb }, { grupo_id: grupoId })
      if (!r.ok) return { exito: false, error: r.error.mensaje }
      // Orden estable: inicio más reciente y, a igual inicio, creación más
      // reciente — la numeración mostrada y las opciones guardadas coinciden.
      const todas = [...r.datos].sort((x, y) => (y.fecha_inicio ?? '').localeCompare(x.fecha_inicio ?? '') || (y.creado_en ?? '').localeCompare(x.creado_en ?? ''))
      const delGrupo = (id: string | null) => todas.find((p) => p.id === id) ?? null

      // Seguimiento de la conversación: elegir de la lista o pedir otra versión.
      if (tipo === 'seleccion' || tipo === 'version') {
        const ref = await leerReferenciaPlaneacion(ctx.sb, ctx.conversacionId ?? null)
        if (tipo === 'seleccion') {
          const i = clasificacion.seleccion_planeacion_consulta ?? 0
          const opciones = ref?.opciones ?? []
          const id = i === -1 ? opciones[opciones.length - 1] : opciones[i - 1]
          const elegida = delGrupo(id ?? null)
          if (!elegida) return ok({ tipo: 'texto', texto: opciones.length > 0 ? `Elige un número del 1 al ${opciones.length}.` : MENSAJE_SIN_CONTEXTO })
          if (ref?.intencion === 'modificar') {
            // Elegida la planeación a modificar sin un cambio pendiente: se pregunta cuál.
            await guardarReferenciaPlaneacion(ctx.sb, ctx.conversacionId ?? null, { planeacionId: elegida.id, numero: elegida.version, opciones: [], intencion: 'modificar' })
            return ok({ tipo: 'texto', texto: preguntaCambio(elegida.nombre) })
          }
          return ok(await mostrarPlaneacion(elegida, null, null, ctx))
        }
        const actual = delGrupo(ref?.planeacionId ?? null)
        if (!actual) return ok({ tipo: 'texto', texto: MENSAJE_SIN_CONTEXTO })
        return ok(await mostrarPlaneacion(actual, pedida, ref?.numero ?? null, ctx))
      }

      if (todas.length === 0) return ok({ tipo: 'vacio' })

      if (tipo === 'por_fechas' && clasificacion.rango_planeacion_consulta) return ok(await porFechas(todas, clasificacion.rango_planeacion_consulta, ctx))

      if (tipo === 'por_periodo' && clasificacion.periodo_planeacion_consulta) {
        // Trimestre/periodo de evaluación; si no lo es, un periodo de fechas ("en noviembre").
        const periodos = ctx.sesion.ciclo_escolar_id ? await periodosEvaluacionDelCiclo(ctx.sb, ctx.sesion.ciclo_escolar_id) : []
        const periodo = resolverPeriodoPorTexto(periodos, clasificacion.periodo_planeacion_consulta)
        if (periodo) {
          const enPeriodo = todas.filter((p) => p.periodo_evaluacion_id === periodo.id)
          if (enPeriodo.length === 0) return ok({ tipo: 'sin_coincidencias' })
          return ok(await elegirEntre(`Tienes ${enPeriodo.length} planeaciones en ${periodo.nombre}:`, enPeriodo, null, ctx))
        }
        const rango = rangoDeFechasEnTexto(clasificacion.periodo_planeacion_consulta, ctx.sesion.fecha_actual)
        if (rango) return ok(await porFechas(todas, rango, ctx))
        return ok({ tipo: 'sin_coincidencias' })
      }

      if (tipo === 'por_estado' && clasificacion.estado_planeacion_consulta) {
        const enEstado = todas.filter((p) => p.estado === clasificacion.estado_planeacion_consulta)
        if (enEstado.length === 0) return ok({ tipo: 'sin_coincidencias' })
        return ok(await elegirEntre(`Tienes ${enEstado.length} planeaciones ${ETIQUETA_ESTADO_PLANEACION[clasificacion.estado_planeacion_consulta]}:`, enEstado, null, ctx))
      }

      if (tipo === 'por_nombre' && clasificacion.nombre_planeacion_consulta) {
        const coincidencias = coincidenciasPorNombre(todas, clasificacion.nombre_planeacion_consulta)
        if (coincidencias.length === 0) return ok({ tipo: 'sin_coincidencias' })
        return ok(await elegirEntre(`Encontré ${coincidencias.length} planeaciones que coinciden:`, coincidencias, pedida, ctx))
      }

      if (tipo === 'actual') {
        const hoy = ctx.sesion.fecha_actual
        const vigente = todas.filter((p) => p.estado !== 'archivada' && p.fecha_inicio && p.fecha_fin && p.fecha_inicio <= hoy && hoy <= p.fecha_fin)
        if (vigente.length === 0) return ok({ tipo: 'sin_coincidencias', mensaje: 'No tienes una planeación en curso para hoy.' })
        return ok(await elegirEntre(`Tienes ${vigente.length} planeaciones en curso:`, vigente, null, ctx))
      }

      if (tipo === 'ultima') return ok(await mostrarPlaneacion(todas[0], null, null, ctx))

      // listado_general (por omisión)
      return ok(await elegirEntre(`Tienes ${todas.length} planeaciones guardadas en este grupo:`, todas, null, ctx))
    } catch (e) {
      console.error('[HERRAMIENTA] planeacion_consultar — fallo consultando:', e)
      return { exito: false, error: 'No fue posible consultar tus planeaciones' }
    }
  },
  formatearRespuesta: (datos: ResultadoConsultaPlaneaciones) => {
    if (datos.tipo === 'vacio') return MENSAJE_SIN_PLANEACIONES
    if (datos.tipo === 'sin_coincidencias') return datos.mensaje ?? MENSAJE_SIN_COINCIDENCIAS
    return datos.texto
  },
})

// --- Hito 3d: historial académico (resultados confirmados) ---
type FiltroPedido = { filtro: FiltroHistorial; texto: string } | { aclaracion: string }

// Periodo, campo y proyecto pedidos en el mensaje, contra datos reales.
function filtroDelMensaje(
  mensaje: string,
  periodos: { id: string; nombre: string; numero_periodo: number; fecha_inicio: string | null; fecha_fin: string | null }[],
  proyectos: Parameters<typeof proyectoEnTexto>[1],
  hoy: string
): FiltroPedido {
  const filtro: FiltroHistorial = {}
  const etiquetas: { periodo?: string; campo?: string; proyecto?: string } = {}
  const periodo = periodoEnTexto(mensaje, periodos, hoy)
  if (periodo.tipo === 'no_existe') {
    return { aclaracion: periodos.length
      ? `No encontré «${periodo.texto}» entre los periodos de evaluación del ciclo (${periodos.map((p) => p.nombre).join(', ')}).`
      : 'Todavía no hay periodos de evaluación registrados en este ciclo, así que no puedo filtrar por trimestre. Puedo mostrarte todos los resultados confirmados.' }
  }
  if (periodo.tipo === 'encontrado') { filtro.periodoId = periodo.periodo.id; etiquetas.periodo = periodo.periodo.nombre }
  if (periodo.tipo === 'sin_periodo') filtro.periodoId = 'sin_periodo'
  const campo = campoEnTexto(mensaje)
  if (campo) { filtro.campoFormativo = campo; etiquetas.campo = campo }
  const proyecto = proyectoEnTexto(mensaje, proyectos)
  if (proyecto.tipo === 'ambiguo') return { aclaracion: `¿De cuál proyecto? ${proyecto.opciones.map((p) => `«${p.nombre}»`).join(' o ')}.` }
  if (proyecto.tipo === 'encontrado') { filtro.proyectoId = proyecto.proyecto.proyectoId; etiquetas.proyecto = proyecto.proyecto.nombre ?? undefined }
  let texto = textoFiltro(filtro, etiquetas)
  if (campo) texto += ' (proyectos que trabajan ese campo; los indicadores no se atribuyen a un campo en particular)'
  return { filtro, texto }
}

const nombreGrupo = (ctx: ContextoEjecucionHerramienta) => {
  const g = ctx.sesion.grupo_activo_datos
  return g?.grado ? `${g.grado}${String(g.grado).includes('°') ? '' : '°'} ${g.grupo ?? ''}`.trim() : null
}

type DatosResultadosGrupo = { aclaracion: string } | { concentrado: ConcentradoGrupo; filtroTexto: string; filtro: FiltroHistorial }
const herramientaResultadosGrupo = definir({
  intent: 'consultar_resultados_grupo',
  puedeEjecutar: (_clasificacion, ctx) => {
    if (!ctx.sesion.grupo_activo_id || !ctx.sesion.ciclo_escolar_id) return { listo: false, mensaje: 'No tengo un grupo activo con ciclo escolar configurado para consultar sus resultados.' }
    return { listo: true }
  },
  ejecutar: async (_clasificacion, ctx) => {
    try {
      const d = await datosConcentradoGrupo(ctx.sb, ctx.sesion.grupo_activo_id!, ctx.sesion.ciclo_escolar_id!)
      const pedido = filtroDelMensaje(ctx.mensaje ?? '', d.periodos, d.historial.proyectos, ctx.sesion.fecha_actual)
      if ('aclaracion' in pedido) return { exito: true, datos: pedido as DatosResultadosGrupo }
      return { exito: true, datos: { concentrado: construirConcentradoGrupo(d.historial, d.inscripciones, pedido.filtro), filtroTexto: pedido.texto, filtro: pedido.filtro } as DatosResultadosGrupo }
    } catch (e) {
      console.error('[HERRAMIENTA] consultar_resultados_grupo — fallo consultando:', e)
      return { exito: false, error: 'No fue posible consultar los resultados confirmados del grupo' }
    }
  },
  formatearRespuesta: (datos: DatosResultadosGrupo, _clasificacion, ctx) =>
    'aclaracion' in datos ? datos.aclaracion : textoResultadosGrupo(datos.concentrado, nombreGrupo(ctx), datos.filtroTexto, ctx.canal === 'voice'),
  formatearContexto: (datos: DatosResultadosGrupo, _clasificacion, ctx) =>
    'aclaracion' in datos ? datos.aclaracion : contextoOrientacionGrupo(datos.concentrado, nombreGrupo(ctx), datos.filtroTexto),
  presentacion: (datos: DatosResultadosGrupo, _clasificacion, ctx) =>
    'aclaracion' in datos ? null : presentacionResultadosGrupo(datos.concentrado, nombreGrupo(ctx), datos.filtroTexto),
  fuente: (datos: DatosResultadosGrupo, _clasificacion, ctx) =>
    'aclaracion' in datos || !ctx.sesion.grupo_activo_id || !ctx.sesion.ciclo_escolar_id ? null
      : { tipo: 'resultados_grupo', grupoId: ctx.sesion.grupo_activo_id, cicloId: ctx.sesion.ciclo_escolar_id, filtro: filtroReferido(datos.filtro), proyectos: refsDeConcentrado(datos.concentrado), consultadoEn: new Date().toISOString() },
})
const filtroReferido = (f: FiltroHistorial) => ({ ...(f.periodoId ? { periodoId: f.periodoId } : {}), ...(f.campoFormativo ? { campoFormativo: f.campoFormativo } : {}), ...(f.proyectoId ? { proyectoId: f.proyectoId } : {}) })
const itemsDelAlumno = (ins: InscripcionEnHistorialAlumno | null, filtro: FiltroHistorial) => (ins?.periodos ?? []).flatMap((g) => g.proyectos).filter((x) => cumpleFiltro(x.proyecto, filtro))

// Alumno: el que nombró el docente o, si dijo «este alumno», el abierto en pantalla.
const alumnoPedido = (clasificacion: ClasificacionNivel0, ctx: ContextoEjecucionHerramienta) =>
  clasificacion.entidades_resueltas.alumno_id
    ? { alumno_id: clasificacion.entidades_resueltas.alumno_id, nombre: clasificacion.entidades_resueltas.alumno_nombre_detectado || 'Ese alumno' }
    : ctx.alumnoEnPantalla ?? null

type DatosResultadosAlumno = { aclaracion: string } | { alumnoId: string; nombre: string; ins: InscripcionEnHistorialAlumno | null; filtro: FiltroHistorial; filtroTexto: string }
const herramientaResultadosAlumno = definir({
  intent: 'consultar_resultados_alumno',
  puedeEjecutar: (clasificacion, ctx) => {
    const e = clasificacion.entidades_resueltas
    if (e.alumno_ambiguo && e.opciones_alumno_ambiguo.length) return { listo: false, mensaje: `¿Te refieres a ${e.opciones_alumno_ambiguo.join(' o a ')}?` }
    if (!alumnoPedido(clasificacion, ctx)) return { listo: false, mensaje: '¿De qué alumno quieres consultar los resultados?' }
    if (!ctx.sesion.grupo_activo_id || !ctx.sesion.ciclo_escolar_id || !ctx.userId) return { listo: false, mensaje: 'No tengo un grupo activo con ciclo escolar configurado para consultar sus resultados.' }
    return { listo: true }
  },
  ejecutar: async (clasificacion, ctx) => {
    const alumno = alumnoPedido(clasificacion, ctx)!
    try {
      const [h, periodos] = await Promise.all([
        historialAlumnoCompleto(ctx.sb, alumno.alumno_id, ctx.userId!),
        periodosEvaluacionDeCiclos(ctx.sb, [ctx.sesion.ciclo_escolar_id!]),
      ])
      // Separación estricta: solo su inscripción en el grupo y ciclo activos.
      const ins = inscripcionActiva(h, ctx.sesion.grupo_activo_id!, ctx.sesion.ciclo_escolar_id!)
      const proyectos = (ins?.periodos ?? []).flatMap((g) => g.proyectos.map((x) => x.proyecto))
      const pedido = filtroDelMensaje(ctx.mensaje ?? '', periodos, proyectos, ctx.sesion.fecha_actual)
      if ('aclaracion' in pedido) return { exito: true, datos: pedido as DatosResultadosAlumno }
      return { exito: true, datos: { alumnoId: alumno.alumno_id, nombre: alumno.nombre, ins, filtro: pedido.filtro, filtroTexto: pedido.texto } as DatosResultadosAlumno }
    } catch (e) {
      console.error('[HERRAMIENTA] consultar_resultados_alumno — fallo consultando:', e)
      return { exito: false, error: 'No fue posible consultar los resultados confirmados del alumno' }
    }
  },
  formatearRespuesta: (datos: DatosResultadosAlumno, _clasificacion, ctx) => {
    if ('aclaracion' in datos) return datos.aclaracion
    const texto = textoResultadosAlumno(datos.nombre, datos.ins, datos.filtro, datos.filtroTexto, ctx.canal === 'voice')
    // Botón «Abrir en Lista» (pestaña Evaluaciones), mismo marcador que la consulta de Lista.
    const accion: AccionNavegacion = { modulo: 'lista', accion: 'abrir_registro', alumnoId: datos.alumnoId, pestana: 'evaluaciones', automatica: false }
    return `${texto}\n[[NAVEGACION:${Buffer.from(JSON.stringify(accion), 'utf-8').toString('base64')}]]`
  },
  presentacion: (datos: DatosResultadosAlumno) =>
    'aclaracion' in datos ? null : presentacionResultadosAlumno(datos.nombre, datos.ins, datos.filtro, datos.filtroTexto),
  fuente: (datos: DatosResultadosAlumno, _clasificacion, ctx) => {
    if ('aclaracion' in datos || !ctx.sesion.grupo_activo_id || !ctx.sesion.ciclo_escolar_id) return null
    const proyectos = itemsDelAlumno(datos.ins, datos.filtro).filter((x) => x.proyecto.confirmadoEn).map((x) => ({ id: x.proyecto.proyectoId, confirmadoEn: x.proyecto.confirmadoEn! }))
    return { tipo: 'resultados_alumno', grupoId: ctx.sesion.grupo_activo_id, cicloId: ctx.sesion.ciclo_escolar_id, alumnoId: datos.alumnoId, nombre: datos.nombre, filtro: filtroReferido(datos.filtro), proyectos, consultadoEn: new Date().toISOString() }
  }
})

const REGISTRO: Record<string, DefinicionHerramientaModulo<unknown>> = {
  consultar_asistencia: herramientaConsultarAsistencia,
  consultar_asistencia_grupo: herramientaConsultarAsistenciaGrupo,
  consultar_incidencias_alumno: herramientaConsultarIncidencias,
  consultar_apoyo: herramientaConsultarApoyo,
  consultar_documentos: herramientaConsultarDocumentos,
  planeacion_consultar: herramientaConsultarPlaneaciones,
  consultar_resultados_grupo: herramientaResultadosGrupo,
  consultar_resultados_alumno: herramientaResultadosAlumno,
}

// Único punto de entrada: si la intención clasificada tiene una
// Herramienta registrada, la ejecuta UNA vez y regresa su resultado; si la
// intención NO pertenece a ningún módulo interno (conversación general,
// generación de documentos, calendario, navegación, una escritura),
// regresa null para que el llamador siga con su propio flujo.
//   - modo 'respuesta': texto final determinista (éxito, aclaración o
//     error), sin el modelo grande. Es el caso de proposito_respuesta
//     'dato' — exactamente el comportamiento de siempre — y de cualquier
//     aclaración o error (fail-closed: sin datos no se orienta).
//   - modo 'contexto': el docente pidió orientación, una actividad o una
//     prioridad. Los mismos datos, en su versión COMPLETA (nunca la breve
//     de voz) y sin marcadores, para la llamada conversacional existente.
export type ResultadoDespachoModulo = { modo: 'respuesta' | 'contexto'; texto: string; fuente?: FuenteConfirmada; presentacion?: Presentacion }

const sinMarcadores = (texto: string) => texto.replace(/\n?\[\[[A-Z_]+:[^\]]*\]\]/g, '').trim()

export async function resolverHerramientaDeModulo(
  clasificacion: ClasificacionNivel0,
  ctx: ContextoEjecucionHerramienta
): Promise<ResultadoDespachoModulo | null> {
  const definicion = REGISTRO[clasificacion.intencion_principal]
  if (!definicion) return null
  const orientar = (clasificacion.proposito_respuesta ?? 'dato') !== 'dato'
  const ctxConsulta: ContextoEjecucionHerramienta = orientar ? { ...ctx, canal: 'text' } : ctx

  const disponibilidad = definicion.puedeEjecutar(clasificacion, ctxConsulta)
  if (!disponibilidad.listo) {
    console.log(`[HERRAMIENTA] ${definicion.intent} — no se pudo ejecutar: ${disponibilidad.mensaje}`)
    return { modo: 'respuesta', texto: disponibilidad.mensaje }
  }

  const resultado = await definicion.ejecutar(clasificacion, ctxConsulta)
  if (!resultado.exito) {
    console.error(`[HERRAMIENTA] ${definicion.intent} — error real: ${resultado.error}`)
    return { modo: 'respuesta', texto: `${resultado.error}. Intenta nuevamente.` }
  }

  const texto = definicion.formatearRespuesta(resultado.datos, clasificacion, ctxConsulta)
  const esAclaracion = typeof resultado.datos === 'object' && resultado.datos !== null && 'aclaracion' in resultado.datos
  // Procedencia: solo de datos reales (nunca de una aclaración).
  const fuente = esAclaracion ? undefined : definicion.fuente?.(resultado.datos, clasificacion, ctxConsulta) ?? undefined
  if (!orientar || esAclaracion) {
    console.log(`[HERRAMIENTA] ${definicion.intent} OK — respuesta construida desde datos reales, sin pasar por el modelo`)
    const presentacion = esAclaracion ? undefined : presentacionDeModulo(definicion, resultado.datos, clasificacion, ctxConsulta, fuente)
    return { modo: 'respuesta', texto, ...(fuente ? { fuente } : {}), ...(presentacion ? { presentacion } : {}) }
  }
  console.log(`[HERRAMIENTA] ${definicion.intent} OK — datos confirmados para orientar (proposito=${clasificacion.proposito_respuesta})`)
  const textoContexto = definicion.formatearContexto ? definicion.formatearContexto(resultado.datos, clasificacion, ctxConsulta) : texto
  // La orientación también conserva el visual de los datos ya consultados.
  const presentacion = presentacionDeModulo(definicion, resultado.datos, clasificacion, ctxConsulta, fuente)
  return { modo: 'contexto', texto: sinMarcadores(textoContexto), ...(fuente ? { fuente } : {}), ...(presentacion ? { presentacion } : {}) }
}

// Presentación de los datos ya consultados (MPI): procedencia interna fijada
// aquí, en el servidor, con la herramienta que leyó los datos y su fuente
// confirmada. Nunca rompe la respuesta: ante cualquier fallo, solo texto.
function presentacionDeModulo(definicion: DefinicionHerramientaModulo<unknown>, datos: unknown, clasificacion: ClasificacionNivel0, ctx: ContextoEjecucionHerramienta, fuente: FuenteConfirmada | undefined): Presentacion | undefined {
  if (!definicion.presentacion) return undefined
  try {
    const inicio = performance.now()
    const contenido = definicion.presentacion(datos, clasificacion, ctx)
    if (!contenido) {
      console.log(`[MPI] ${definicion.intent} — sin visual (la respuesta breve basta)`)
      return undefined
    }
    const fuentes = fuente ? [fuente] : []
    const r = crearPresentacionDeDatosInternos(definicion.intent as HerramientaDatosInternos, contenido, fuentes, fuente ? 0 : undefined)
    const ms = Math.round((performance.now() - inicio) * 10) / 10
    if (!r.ok) {
      console.warn(`[MPI] ${definicion.intent} — visual descartado (${r.motivo}); solo texto`)
      return undefined
    }
    console.log(`[MPI] ${definicion.intent} — ${r.valor.tipo} ${r.valor.id} bytes=${new TextEncoder().encode(JSON.stringify(r.valor)).length} ms=${ms} llamadas_ia=0`)
    return r.valor
  } catch (e) {
    console.error(`[MPI] ${definicion.intent} — fallo construyendo el visual; solo texto:`, e)
    return undefined
  }
}

// Reconstrucción server-side de la evidencia a la que se refiere el turno
// anterior (fuentesConfirmadas). El referente viene del cliente: solo dice
// QUÉ registros se usaron; aquí se vuelven a leer con la sesión del docente
// (RLS), dentro del grupo y ciclo ACTIVOS y de alumnos de ese grupo. Nada
// se sustituye en silencio: si un proyecto referido ya no está o cambió su
// confirmación, o falta algún registro, la evidencia ya no es la misma y
// se informa (ok:false), sin consultar datos distintos en su lugar.
// presentacion: el visual de esa MISMA evidencia (mismos constructores que la
// respuesta directa); los resultados solo se reconstruyen si los registros
// referidos no cambiaron, así que el visual coincide con el original.
export type ReconstruccionFuente = { ok: true; texto: string; fuente: FuenteConfirmada; presentacion?: Presentacion } | { ok: false; motivo: 'otro_grupo' | 'otro_alumno' | 'evidencia_cambio' | 'error' }

function visualDeEvidencia(herramienta: HerramientaDatosInternos, contenido: NuevaPresentacion | null, fuente: FuenteConfirmada): Presentacion | undefined {
  if (!contenido) return undefined
  try {
    const r = crearPresentacionDeDatosInternos(herramienta, contenido, [fuente], 0)
    return r.ok ? r.valor : undefined
  } catch {
    return undefined
  }
}

// Solo fuentes de módulo (datos del grupo): la normativa se reconstruye con
// la memoria normativa central (lib/vigilancia/consultaNormativaServidor.ts).
export async function reconstruirFuenteConfirmada(fuente: FuenteDeModulo, ctx: ContextoEjecucionHerramienta): Promise<ReconstruccionFuente> {
  const grupoId = ctx.sesion.grupo_activo_id
  if (!grupoId || fuente.grupoId !== grupoId) return { ok: false, motivo: 'otro_grupo' }
  const alumnoDelGrupo = (id: string) => ctx.sesion.alumnos_del_grupo_activo.find((a) => a.alumno_id === id) ?? null
  const ctxTexto: ContextoEjecucionHerramienta = { ...ctx, canal: 'text' }
  try {
    if (fuente.tipo === 'resultados_grupo' || fuente.tipo === 'apoyo') {
      const cicloId = ctx.sesion.ciclo_escolar_id
      let academico: ConcentradoGrupo | null = null
      let etiquetasFiltro = ''
      if (fuente.tipo === 'resultados_grupo' || fuente.proyectos.length) {
        if (!cicloId || fuente.cicloId !== cicloId) return { ok: false, motivo: 'otro_grupo' }
        const refs = new Map(fuente.proyectos.map((p) => [p.id, p.confirmadoEn]))
        const d = await datosConcentradoGrupo(ctx.sb, grupoId, cicloId, (f) => refs.get(f.proyecto_id) === (f.proyectos_seguimiento?.confirmado_en ?? null))
        if (d.historial.proyectos.length !== refs.size) return { ok: false, motivo: 'evidencia_cambio' }
        const filtro = fuente.tipo === 'resultados_grupo' ? fuente.filtro : {}
        academico = construirConcentradoGrupo(d.historial, d.inscripciones, filtro)
        etiquetasFiltro = textoFiltro(filtro, {
          periodo: d.periodos.find((p) => p.id === filtro.periodoId)?.nombre,
          campo: filtro.campoFormativo,
          proyecto: d.historial.proyectos.find((p) => p.proyectoId === filtro.proyectoId)?.nombre ?? undefined,
        })
      }
      if (fuente.tipo === 'resultados_grupo') {
        const presentacion = visualDeEvidencia('consultar_resultados_grupo', presentacionResultadosGrupo(academico!, nombreGrupo(ctxTexto), etiquetasFiltro), fuente)
        return { ok: true, texto: contextoOrientacionGrupo(academico!, nombreGrupo(ctxTexto), etiquetasFiltro), fuente, ...(presentacion ? { presentacion } : {}) }
      }
      // Necesidades de apoyo referidas, solo de alumnos del grupo activo.
      let necesidades: DatosApoyo['necesidades'] = []
      if (fuente.necesidades.length) {
        const { data, error } = await ctx.sb.from('necesidades_apoyo').select('id, alumno_id, tipo, descripcion').in('id', fuente.necesidades)
        if (error) return { ok: false, motivo: 'error' }
        const filas = ((data ?? []) as { id: string; alumno_id: string; tipo: string | null; descripcion: string | null }[]).filter((n) => alumnoDelGrupo(n.alumno_id))
        if (filas.length !== fuente.necesidades.length) return { ok: false, motivo: 'evidencia_cambio' }
        necesidades = filas.map((n) => ({ id: n.id, nombre: alumnoDelGrupo(n.alumno_id)!.nombre_completo, tipo: n.tipo, descripcion: n.descripcion }))
      }
      return { ok: true, texto: contextoApoyo({ necesidades, academico }), fuente }
    }
    if (fuente.tipo === 'asistencia') {
      if (fuente.alumnoId && !alumnoDelGrupo(fuente.alumnoId)) return { ok: false, motivo: 'otro_alumno' }
      const d = await asistenciaDelPeriodo(ctx.sb, { grupoId, cicloEscolarId: ctx.sesion.ciclo_escolar_id, periodo: fuente.periodo, zonaHoraria: ctx.sesion.zona_horaria })
      const presentacion = fuente.alumnoId ? undefined : visualDeEvidencia('consultar_asistencia_grupo', presentacionAsistenciaPeriodo(d, fuente.consulta), fuente)
      return { ok: true, texto: fuente.alumnoId ? textoAsistenciaAlumno(d, fuente.alumnoId, fuente.nombre) : textoAsistenciaGrupo(d, fuente.consulta, alumnosActuales(d)), fuente, ...(presentacion ? { presentacion } : {}) }
    }
    const alumno = alumnoDelGrupo(fuente.alumnoId)
    if (!alumno) return { ok: false, motivo: 'otro_alumno' }
    if (fuente.tipo === 'resultados_alumno') {
      const cicloId = ctx.sesion.ciclo_escolar_id
      if (!cicloId || fuente.cicloId !== cicloId || !ctx.userId) return { ok: false, motivo: 'otro_grupo' }
      const [h, periodos] = await Promise.all([historialAlumnoCompleto(ctx.sb, alumno.alumno_id, ctx.userId), periodosEvaluacionDeCiclos(ctx.sb, [cicloId])])
      const ins = inscripcionActiva(h, grupoId, cicloId)
      const refs = new Map(fuente.proyectos.map((p) => [p.id, p.confirmadoEn]))
      const insReferida = ins ? { ...ins, periodos: ins.periodos.map((g) => ({ ...g, proyectos: g.proyectos.filter((x) => refs.get(x.proyecto.proyectoId) === x.proyecto.confirmadoEn) })) } : null
      if (itemsDelAlumno(insReferida, {}).length !== refs.size) return { ok: false, motivo: 'evidencia_cambio' }
      const filtroTexto = textoFiltro(fuente.filtro, {
        periodo: periodos.find((p) => p.id === fuente.filtro.periodoId)?.nombre,
        campo: fuente.filtro.campoFormativo,
        proyecto: itemsDelAlumno(insReferida, {}).find((x) => x.proyecto.proyectoId === fuente.filtro.proyectoId)?.proyecto.nombre ?? undefined,
      })
      const presentacion = visualDeEvidencia('consultar_resultados_alumno', presentacionResultadosAlumno(alumno.nombre_completo, insReferida, fuente.filtro, filtroTexto), fuente)
      return { ok: true, texto: textoResultadosAlumno(alumno.nombre_completo, insReferida, fuente.filtro, filtroTexto, false), fuente, ...(presentacion ? { presentacion } : {}) }
    }
    // Incidencias referidas del alumno (insertadas, nunca editadas en la app).
    if (!fuente.incidencias.length) return { ok: true, texto: textoIncidencias(alumno.nombre_completo, { total: 0, incidencias: [] }), fuente }
    const { data, error } = await ctx.sb.from('incidencias').select('id, fecha, tipo, descripcion').in('id', fuente.incidencias).eq('alumno_id', alumno.alumno_id).order('fecha', { ascending: false })
    if (error) return { ok: false, motivo: 'error' }
    const incidencias = (data ?? []) as DatosIncidencias['incidencias']
    if (incidencias.length !== fuente.incidencias.length) return { ok: false, motivo: 'evidencia_cambio' }
    return { ok: true, texto: textoIncidencias(alumno.nombre_completo, { total: incidencias.length, incidencias }), fuente }
  } catch (e) {
    console.error(`[FUENTES] no se pudo reconstruir ${fuente.tipo}:`, e)
    return { ok: false, motivo: 'error' }
  }
}

export const esIntencionDeModulo = (intencion: string): boolean => intencion in REGISTRO

// Prioridad de la intención explícita: el referente del turno anterior solo
// se reutiliza (continuidad) si es del MISMO tema que la intención que Nivel0
// clasificó —la herramienta que produce ese tipo de fuente— y, si la fuente es
// de un alumno y el docente nombró uno, del mismo alumno. Una conversación
// general («¿y eso?») puede referirse a cualquiera. Otro tema: responde la
// herramienta de la intención explícita, con su texto exacto y su gráfica.
const INTENCIONES_DE_FUENTE: Record<FuenteDeModulo['tipo'], readonly string[]> = {
  asistencia: ['consultar_asistencia', 'consultar_asistencia_grupo'],
  resultados_grupo: ['consultar_resultados_grupo'],
  resultados_alumno: ['consultar_resultados_alumno'],
  apoyo: ['consultar_apoyo'],
  incidencias_alumno: ['consultar_incidencias_alumno'],
}
export function referenteCompatibleConIntencion(fuente: FuenteDeModulo, clasificacion: ClasificacionNivel0): boolean {
  const intencion = clasificacion.intencion_principal
  if (intencion === 'conversacion_general') return true
  if (!INTENCIONES_DE_FUENTE[fuente.tipo].includes(intencion)) return false
  const alumno = clasificacion.entidades_resueltas.alumno_id
  return !('alumnoId' in fuente && fuente.alumnoId && alumno && alumno !== fuente.alumnoId)
}

// Compatibilidad: solo el texto (pruebas y consumidores existentes).
export async function ejecutarHerramientaDeModulo(
  clasificacion: ClasificacionNivel0,
  ctx: ContextoEjecucionHerramienta
): Promise<string | null> {
  return (await resolverHerramientaDeModulo(clasificacion, ctx))?.texto ?? null
}
