// lib/planeacion/generarBorrador.ts
//
// Ensamblado de contexto real para planeacion_generar (C-005, Paso
// 3B) — nunca redacta el borrador (eso lo hace Claude, con este
// contexto ya inyectado, exactamente igual que ficha_descriptiva y el
// resto del bloque Nivel 4 de app/api/chat/route.ts), nunca escribe
// en la base de datos (solo lecturas), nunca crea su propio cliente
// de Supabase ni usa service_role — recibe siempre el cliente ya
// autenticado de la solicitud.
//
// Reutiliza obligatoriamente calcularFechasPlaneacion()
// (lib/planeacion/calculoFechasHabiles.ts) como única autoridad para
// la aritmética real de días — este módulo solo prepara sus
// parámetros a partir de datos reales (calendario, periodos,
// planeaciones previas), nunca reimplementa el cálculo de fechas.

import type { SupabaseClient } from '@supabase/supabase-js'
import {
  contextoGrupo,
  periodosEvaluacionDelCiclo,
  type PeriodoEvaluacion,
} from '../motorContexto'
import { crearCalendarioCanonico, entornoActual, sumarDiasISO, type CalendarioCanonico } from '../calendario/calendarioCanonico'
import { cargarCalendarioCanonico } from '../calendario/calendarioServidor'
import { listarPlaneaciones } from './persistencia'
import { calcularFechasPlaneacion, type ResultadoCalculoFechas } from './calculoFechasHabiles'
import type { SesionContexto } from '../sesionContexto'
import { contextoSinCobertura, prepararContextoCurricularPlaneacion, type ContextoCurricularParaPrompt, type ResultadoContextoCurricularPlaneacion, type SolicitudResolucionCurricular } from './resolverCurricularPlaneacion'
import type { ContextoEducativo } from '../acervo/evidencia'

export type SolicitudGeneracionPlaneacion = {
  tema: string | null
  fechaInicio: string | null
  fechaFin: string | null
  duracionDias: number | null
  duracionSemanas: number | null
  momentoRelativo: string | null
  // Unidad en que el docente expresó la duración, si no fue en días o
  // semanas (ver duracionSolicitadaEnMensaje).
  unidadDuracion?: 'sesiones' | 'clases' | null
  // Mensaje del docente en este turno: solo para detectar contenidos o
  // PDA del catálogo citados literalmente y un campo formativo nombrado
  // (lib/planeacion/resolverCurricularPlaneacion.ts).
  mensajeDocente?: string | null
  // Destino académico de la planeación (lib/planeacion/destinoAcademico.ts):
  // incompatible con el grupo activo → sin alumnos, calendario, periodos,
  // planeaciones previas ni Programa Analítico de ESE grupo; su currículo se
  // resuelve con la identidad académica canónica del documento (identidad:
  // nivel y grado que resolvió el servidor; si falta, los del destino).
  destino?: { contexto: ContextoEducativo; compatible: boolean; identidad?: { nivel: string | null; grado: number | null } | null } | null
  // Ajuste de un borrador NO guardado: su programación anterior (resumen) y si
  // sus fechas las indicó el docente. Mismo contrato que una generación: solo
  // se conservan fechas con respaldo (del docente, o confirmadas por el
  // calendario oficial sin conflicto); sin él, sesiones numeradas.
  heredado?: { fechaInicio: string | null; fechaFin: string | null; duracionDias: number | null; fechasDelDocente: boolean } | null
}

function curricularDelDestino(sb: SupabaseClient, destino: NonNullable<SolicitudGeneracionPlaneacion['destino']>, solicitud: SolicitudResolucionCurricular) {
  const identidad = destino.identidad ?? { nivel: destino.contexto.nivel, grado: destino.contexto.grado }
  if (!identidad.nivel || !identidad.grado) return Promise.resolve(contextoSinCobertura('DESTINO_DISTINTO', solicitud))
  return prepararContextoCurricularPlaneacion(sb, { identidad }, solicitud)
}

export type ResumenPlaneacionPrevia = { nombre: string; periodo: string | null; fechaInicio: string | null; fechaFin: string | null }

export type ResultadoContextoGeneracion = {
  contextoGrupo: unknown
  fechas: ResultadoCalculoFechas
  explicacionMomentoRelativo: string | null
  periodoEvaluacionActual: PeriodoEvaluacion | null
  planeacionesPrevias: ResumenPlaneacionPrevia[]
  // Eventos del calendario confirmado que tocan el periodo (rangos inclusivos).
  eventosCalendarioDelPeriodo: { fecha: string; hasta?: string; titulo: string; motivo: string; audiencia?: string }[]
  // Cómo se interpretó una duración expresada en sesiones o clases.
  explicacionDuracion: string | null
  // true solo si un calendario escolar CONFIRMADO (cobertura verificable, ver
  // lib/calendario/calendarioCanonico.ts) cubre todo el periodo programado:
  // sin él, las fechas se presentan como estimadas o quedan pendientes.
  calendarioOficialRegistrado: boolean
  // El calendario que confirmó las fechas es de PRUEBA (datos sintéticos,
  // nunca en Production): se dice así, nunca como oficial.
  calendarioDePrueba: boolean
  // Solo la parte segura para el prompt (referencias cortas y textos
  // literales). Los candidatos completos nunca viajan al modelo: la
  // aprobación vuelve a cargarlos y valida las referencias en el servidor.
  contextoCurricularPlaneacion: ContextoCurricularParaPrompt
  // Cómo se programan las sesiones: con el calendario oficial registrado,
  // con las fechas que dio el docente, o PENDIENTE (sesiones numeradas, sin
  // fechas: no hay un calendario confirmado o el destino no es el grupo).
  programacion: 'calendario' | 'fechas_del_docente' | 'pendiente'
  // Solo si el docente pidió otro grado o nivel que el del grupo activo.
  destinoAcademico: (ContextoEducativo & { compatibleConGrupo: false }) | null
}

// Lo que se serializa al prompt (ResultadoContextoGeneracion) va aparte de
// lo que solo usa el servidor en este mismo turno: los candidatos
// ofrecidos, para validar las referencias al terminar el streaming
// (completarBorradorCurricular). Nunca se serializan.
// Corrección del servidor sobre la programación de un borrador que se ajusta
// (para informarla al docente): sus fechas anteriores no tenían respaldo.
export type CambioProgramacion = 'fechas_sin_respaldo' | null
// Programación que decide el SERVIDOR (única autoridad sobre las fechas): el
// borrador la recibe escrita por él (programacionServidor.ts), nunca la del modelo.
export type ProgramacionServidor = {
  estado: ResultadoContextoGeneracion['programacion']
  fechaInicio: string | null
  fechaFin: string | null
  diasEfectivos: string[]
  totalDiasEfectivos: number
  procedencia: 'oficial' | 'prueba' | null
  // Por qué las fechas quedan pendientes o son estimadas (texto para el docente).
  aviso: string | null
}
export type ContextoGeneracionPlaneacion = {
  paraPrompt: ResultadoContextoGeneracion
  curricularServidor: ResultadoContextoCurricularPlaneacion
  cambioProgramacion: CambioProgramacion
  programacionServidor: ProgramacionServidor
}

export function resolverPeriodoEvaluacionActual(periodos: PeriodoEvaluacion[], hoy: string): PeriodoEvaluacion | null {
  return periodos.find((p) => p.fecha_inicio && p.fecha_fin && p.fecha_inicio <= hoy && hoy <= p.fecha_fin) || null
}

// Patrones relativos resueltos de forma determinista en este paso:
// "después de vacaciones" → el día siguiente a la última vacación
// oficial SEP que empiece en o después de hoy; "inicio/regreso a
// clases" o "primeras semanas de clases" → el inicio oficial del
// ciclo escolar (nunca "hoy" — una planeación diagnóstica de inicio
// de ciclo pedida a mitad del ciclo debe seguir anclada al arranque
// real del ciclo, no a la fecha en que se pidió). Cualquier otra
// referencia relativa que el clasificador no pudo convertir en fecha
// se deja pasar tal cual como fechaReferencia=hoy (calcularFechasPlaneacion
// ya busca el siguiente día efectivo desde ahí) — nunca se bloquea, y
// el texto original se devuelve en `explicacionMomentoRelativo` para
// que el borrador lo mencione con honestidad en vez de fingir certeza.
const PATRON_INICIO_CICLO = /inicio de clases|primer d[ií]a de clases|comienzo (del |de )?(ciclo|curso)|regreso a clases|inicio del? ciclo escolar|inicio de ciclo|primeras?.*de clases/

// Inicio OFICIAL del ciclo: el de la cobertura del calendario confirmado que
// contiene hoy (o la siguiente); sin calendario confirmado, ninguno (nunca una
// fecha supuesta). La calculadora lo lleva al primer día efectivo.
export function inicioOficialDelCiclo(calendario: CalendarioCanonico, hoy: string): string | null {
  const c = calendario.coberturas.find((x) => x.inicio <= hoy && hoy <= x.fin) ?? calendario.coberturas.find((x) => x.inicio > hoy)
  return c?.inicio ?? null
}

function resolverFechaReferencia(
  momentoRelativo: string | null,
  calendario: CalendarioCanonico,
  hoy: string
): { fechaReferencia: string; explicacion: string | null } {
  if (!momentoRelativo) return { fechaReferencia: hoy, explicacion: null }

  const normalizado = momentoRelativo.toLowerCase()
  if (PATRON_INICIO_CICLO.test(normalizado)) {
    const inicioCiclo = inicioOficialDelCiclo(calendario, hoy)
    if (!inicioCiclo) {
      return {
        fechaReferencia: hoy,
        explicacion: `Se solicitó iniciar en "${momentoRelativo}", pero no hay un calendario escolar confirmado con el inicio del ciclo — se usó la fecha más próxima disponible.`,
      }
    }
    return {
      fechaReferencia: inicioCiclo,
      explicacion: `Se solicitó iniciar en "${momentoRelativo}" — se ubicó el inicio del ciclo escolar en el calendario confirmado (${inicioCiclo}) y se calculó a partir de ahí, ajustando al primer día efectivo de clase.`,
    }
  }
  if (normalizado.includes('vacacion')) {
    const despues = calendario.despuesDeVacaciones(hoy)
    if (despues) return { fechaReferencia: despues, explicacion: `Se solicitó iniciar "después de vacaciones" — se ubicó el fin de las próximas vacaciones en el calendario confirmado y se calculó a partir del ${despues}.` }
    return { fechaReferencia: hoy, explicacion: 'Se solicitó iniciar "después de vacaciones", pero ningún calendario escolar confirmado registra las próximas vacaciones — se usó la fecha más próxima disponible.' }
  }

  return { fechaReferencia: hoy, explicacion: `Se solicitó iniciar "${momentoRelativo}" — no fue posible resolver esa referencia automáticamente contra el calendario; se usó la fecha más próxima disponible.` }
}

export async function prepararContextoGeneracionPlaneacion(
  sb: SupabaseClient,
  sesion: SesionContexto,
  solicitud: SolicitudGeneracionPlaneacion
): Promise<ContextoGeneracionPlaneacion> {
  const grupoId = sesion.grupo_activo_id!
  const anio = Number(sesion.fecha_actual.slice(0, 4))
  const mes = Number(sesion.fecha_actual.slice(5, 7))
  const inicioAnioCiclo = mes >= 8 ? anio : anio - 1
  const inicioCiclo = `${inicioAnioCiclo}-08-01`
  // Ventana del calendario: desde el inicio del ciclo en curso hasta 400 días
  // adelante (una planeación puede cruzar al ciclo siguiente si está cubierto).
  const finVentana = sumarDiasISO(sesion.fecha_actual, 400)

  const solicitudCurricular = { tema: solicitud.tema, mensajeDocente: solicitud.mensajeDocente ?? null }
  // Destino de otro grado o nivel: nada del grupo activo (ni sus alumnos,
  // calendario, periodos, planeaciones previas o catálogo) entra al borrador.
  const ajeno = !!solicitud.destino && !solicitud.destino.compatible
  const [ctxGrupo, calendarioCargado, periodos, planeacionesPrevias, curricular] = await Promise.all([
    ajeno ? Promise.resolve(null) : contextoGrupo(sb, grupoId),
    ajeno ? Promise.resolve(null) : cargarCalendarioCanonico(sb, { grupoId, desde: inicioCiclo, hasta: finVentana }),
    !ajeno && sesion.ciclo_escolar_id ? periodosEvaluacionDelCiclo(sb, sesion.ciclo_escolar_id) : Promise.resolve<PeriodoEvaluacion[]>([]),
    ajeno ? Promise.resolve(null) : listarPlaneaciones({ supabase: sb }, { grupo_id: grupoId }),
    // Un fallo del catálogo nunca impide el borrador: se genera como
    // propuesta no verificada. Destino ajeno: el catálogo público de su
    // nivel y grado (sin ningún dato del grupo); sin nivel o grado, sin catálogo.
    (ajeno ? curricularDelDestino(sb, solicitud.destino!, solicitudCurricular) : prepararContextoCurricularPlaneacion(sb, grupoId, solicitudCurricular)).catch((e) => {
      console.error('[PLANEACION_GENERAR] fallo cargando el contexto curricular:', e)
      return contextoSinCobertura('CARGA_FALLIDA', solicitudCurricular)
    }),
  ])

  // Interpretación CANÓNICA del calendario (calendarioCanonico.ts): rangos
  // inclusivos, efecto por tipo, audiencia, ámbito del grupo y cobertura
  // verificable. Destino ajeno: ningún calendario del grupo.
  const calendario = calendarioCargado?.calendario ?? crearCalendarioCanonico([], { nivel: null, entidad: null, entorno: entornoActual() })
  const { fechaReferencia, explicacion: explicacionMomentoRelativo } = resolverFechaReferencia(solicitud.momentoRelativo, calendario, sesion.fecha_actual)
  const h = solicitud.heredado ?? null
  const inicios = [fechaReferencia, solicitud.fechaInicio, h?.fechaInicio].filter((f): f is string => !!f).sort()
  // Fuera de toda cobertura, 'sin_calendario': no se afirma que haya clase. La
  // ventana cubre siempre todo lo que la calculadora puede recorrer (400 días
  // desde el inicio más tardío): ningún día sin cobertura queda sin marcar.
  const diasCalendario = calendario.diasNoLaborables(inicios[0], sumarDiasISO(inicios[inicios.length - 1], 401))
  // Solo lo conocido (fines de semana y días sin clase de un calendario
  // confirmado): para fechas del docente o para contar sesiones.
  const diasConocidos = diasCalendario.filter((d) => d.motivo !== 'sin_calendario')
  const coberturaDelPeriodo = (inicio: string | null, fin: string | null) => !!inicio && !!fin && calendario.cubre(inicio, fin)

  // Sin calendario confirmado, las fechas que dio el docente son ESTIMADAS: se
  // avisa junto al cálculo, nunca como lectivas confirmadas.
  const AVISO_FECHAS_ESTIMADAS = 'Fechas estimadas: ningún calendario escolar confirmado cubre estas fechas, así que solo se excluyeron fines de semana y los días sin clase conocidos; pueden cambiar si hay suspensiones, días inhábiles u otros eventos.'

  // Ajuste de un borrador: la duración anterior sigue vigente si el mensaje no
  // la cambia; sus fechas, solo con respaldo (ver «heredado»).
  const fechasPropias = !!solicitud.fechaInicio || !!solicitud.fechaFin
  const rangoDelDocente = !!solicitud.fechaInicio && !!solicitud.fechaFin
  const duracionPropia = !!solicitud.duracionDias || !!solicitud.duracionSemanas
  const duracionDias = duracionPropia ? solicitud.duracionDias : h?.duracionDias ?? null
  let heredarFechas = !fechasPropias && !!h?.fechaInicio && !!h?.fechaFin && (h.fechasDelDocente || calendario.coberturas.length > 0)
  const calcular = (inicio: string | null, fin: string | null, dias = diasCalendario) => calcularFechasPlaneacion({
    fechaInicio: inicio,
    fechaFin: fin,
    duracionDiasEfectivos: inicio && fin ? null : duracionDias,
    duracionSemanas: inicio && fin ? null : duracionPropia ? solicitud.duracionSemanas : null,
    diasNoLaborables: dias,
    fechaReferencia,
  })
  // Fechas del docente (rango completo): se respetan, con lo conocido del
  // calendario; las demás, solo con el calendario confirmado.
  const entradas = heredarFechas
    ? { inicio: h!.fechaInicio, fin: h!.fechaFin, delDocente: !!h!.fechasDelDocente }
    : { inicio: solicitud.fechaInicio, fin: solicitud.fechaFin, delDocente: rangoDelDocente }
  let calculo = calcular(entradas.inicio, entradas.fin, entradas.delDocente ? diasConocidos : diasCalendario)
  // Fechas heredadas que no se sostienen (conflicto con el calendario, sin
  // cobertura confirmada o distinta cantidad de sesiones): no se conservan.
  if (heredarFechas && (calculo.conflicto || (h!.duracionDias && calculo.totalDiasEfectivos !== h!.duracionDias) || (!entradas.delDocente && !coberturaDelPeriodo(calculo.fechaInicioResuelta, calculo.fechaFinResuelta)))) {
    heredarFechas = false
    // La misma duración desde su misma fecha de inicio, si el calendario
    // confirmado la cubre; si no, como una programación nueva.
    const desdeSuInicio = h!.fechaInicio && duracionDias ? calcular(h!.fechaInicio, null) : null
    if (desdeSuInicio && !desdeSuInicio.conflicto && coberturaDelPeriodo(desdeSuInicio.fechaInicioResuelta, desdeSuInicio.fechaFinResuelta)) {
      entradas.inicio = h!.fechaInicio; entradas.fin = null; entradas.delDocente = false
      calculo = desdeSuInicio
    } else {
      entradas.inicio = null; entradas.fin = null; entradas.delDocente = false
      calculo = calcular(null, null)
    }
  }
  const cambioProgramacion: CambioProgramacion = !h || fechasPropias || !h.fechaInicio ? null : heredarFechas ? null : 'fechas_sin_respaldo'
  // El SERVIDOR decide: fechas confirmadas solo si un calendario con
  // cobertura verificable cubre todo el periodo; fechas del docente, como
  // estimadas; si no, sesiones numeradas con fechas pendientes (el cálculo
  // solo aporta cuántas). Un destino ajeno nunca usa el calendario del grupo.
  const confirmado = !ajeno && !calculo.conflicto && coberturaDelPeriodo(calculo.fechaInicioResuelta, calculo.fechaFinResuelta)
  const programacion: ResultadoContextoGeneracion['programacion'] = confirmado ? 'calendario' : !ajeno && entradas.delDocente ? 'fechas_del_docente' : 'pendiente'
  const cobertura = confirmado ? calendario.estadoDia(calculo.fechaInicioResuelta!).cobertura : null
  const finCobertura = calendario.coberturas.find((c) => c.inicio <= fechaReferencia && fechaReferencia <= c.fin)?.fin ?? null
  const AVISO_FECHAS_PENDIENTES = ajeno
    ? 'Fechas pendientes de programación: la planeación es para otro grado que el del grupo activo, así que no se usó su calendario; las sesiones van numeradas.'
    : calendario.coberturas.length === 0
      ? 'Fechas pendientes de confirmación: no hay un calendario escolar confirmado para tu grupo, así que las sesiones van numeradas y sin fechas.'
      : `Fechas pendientes de confirmación: el calendario escolar confirmado no cubre todo el periodo${finCobertura ? ` (llega al ${finCobertura})` : ''}, así que las sesiones van numeradas y sin fechas.`
  // Conteo de sesiones sin depender de la cobertura (un conflicto real, como
  // una duración inválida, se conserva tal cual).
  const conteo = programacion === 'pendiente' ? calcular(entradas.inicio, entradas.fin, diasConocidos) : calculo
  const fechas: ResultadoCalculoFechas = programacion === 'calendario' ? calculo
    : programacion === 'fechas_del_docente' ? { ...calculo, advertencias: [...calculo.advertencias, AVISO_FECHAS_ESTIMADAS] }
    : conteo.conflicto ? conteo
    : { fechaInicioResuelta: null, fechaFinResuelta: null, totalDiasNaturales: 0, totalDiasEfectivos: conteo.totalDiasEfectivos, diasEfectivos: [], fechasExcluidas: [], advertencias: [AVISO_FECHAS_PENDIENTES], conflicto: false, explicacion: `${conteo.totalDiasEfectivos} sesiones numeradas; ${AVISO_FECHAS_PENDIENTES}` }
  const programacionServidor: ProgramacionServidor = {
    estado: programacion,
    fechaInicio: programacion === 'pendiente' ? null : fechas.fechaInicioResuelta,
    fechaFin: programacion === 'pendiente' ? null : fechas.fechaFinResuelta,
    diasEfectivos: programacion === 'pendiente' ? [] : fechas.diasEfectivos,
    totalDiasEfectivos: fechas.totalDiasEfectivos,
    procedencia: cobertura?.procedencia.tipo ?? null,
    aviso: programacion === 'pendiente' ? AVISO_FECHAS_PENDIENTES : programacion === 'fechas_del_docente' ? AVISO_FECHAS_ESTIMADAS : null,
  }

  const periodoEvaluacionActual = resolverPeriodoEvaluacionActual(periodos, sesion.fecha_actual)

  const resumenPrevias: ResumenPlaneacionPrevia[] = planeacionesPrevias?.ok
    ? planeacionesPrevias.datos.slice(0, 10).map((p) => ({
        nombre: p.nombre,
        periodo: periodos.find((per) => per.id === p.periodo_evaluacion_id)?.nombre || null,
        fechaInicio: p.fecha_inicio,
        fechaFin: p.fecha_fin,
      }))
    : []

  // Eventos del calendario confirmado que quitan días de clase dentro del
  // periodo (rangos inclusivos), para que el borrador los mencione.
  const eventosCalendarioDelPeriodo = programacion !== 'pendiente' && fechas.fechaInicioResuelta && fechas.fechaFinResuelta
    ? calendario.eventosDelPeriodo(fechas.fechaInicioResuelta, fechas.fechaFinResuelta)
      .filter((e) => e.sinClases)
      .map((e) => ({ fecha: e.fecha, ...(e.fechaFin !== e.fecha ? { hasta: e.fechaFin } : {}), titulo: e.titulo, motivo: e.etiqueta, ...(e.audiencia !== 'todos' ? { audiencia: e.audiencia } : {}) }))
    : []

  const paraPrompt: ResultadoContextoGeneracion = {
    contextoGrupo: ctxGrupo,
    fechas,
    explicacionMomentoRelativo,
    explicacionDuracion: solicitud.unidadDuracion && solicitud.duracionDias
      ? `Supuesto: el maestro pidió ${solicitud.duracionDias} ${solicitud.unidadDuracion} y no hay un horario de clases registrado, así que se supone una ${solicitud.unidadDuracion === 'clases' ? 'clase' : 'sesión'} por día efectivo (${solicitud.duracionDias} días efectivos). Si el horario es otro, el maestro puede indicarlo.`
      : null,
    calendarioOficialRegistrado: programacion === 'calendario',
    calendarioDePrueba: cobertura?.procedencia.tipo === 'prueba',
    programacion,
    // Solo con un destino conocido (un destino desconocido no se describe).
    destinoAcademico: ajeno && (solicitud.destino!.contexto.nivel || solicitud.destino!.contexto.grado) ? { ...solicitud.destino!.contexto, compatibleConGrupo: false } : null,
    periodoEvaluacionActual,
    planeacionesPrevias: resumenPrevias,
    eventosCalendarioDelPeriodo,
    contextoCurricularPlaneacion: curricular.paraPrompt,
  }
  return { paraPrompt, curricularServidor: curricular, cambioProgramacion, programacionServidor }
}

// ------------------------------------------------------------------
// Duración expresada por el docente en su mensaje (determinista, sin IA):
// "10 sesiones", "ocho clases", "12 días efectivos", "dos semanas". Una
// frecuencia ("3 sesiones por semana") no es una duración: no se usa.
// Sin horario de clases registrado, una sesión o clase = un día efectivo.
// ------------------------------------------------------------------
const NUMEROS_EN_PALABRAS: Record<string, number> = {
  una: 1, un: 1, uno: 1, dos: 2, tres: 3, cuatro: 4, cinco: 5, seis: 6, siete: 7, ocho: 8, nueve: 9, diez: 10,
  once: 11, doce: 12, trece: 13, catorce: 14, quince: 15, dieciseis: 16, diecisiete: 17, dieciocho: 18, diecinueve: 19, veinte: 20,
}
export type DuracionSolicitada = { duracionDias: number | null; duracionSemanas: number | null; unidad: 'sesiones' | 'clases' | 'dias' | 'semanas' }

export function duracionSolicitadaEnMensaje(mensaje: string | null | undefined): DuracionSolicitada | null {
  const t = (mensaje ?? '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '')
  const numero = `(\\d{1,2}|${Object.keys(NUMEROS_EN_PALABRAS).join('|')})`
  const patron = new RegExp(`\\b${numero}\\s+(sesiones|sesion|clases|clase|dias|dia|semanas|semana)\\b(?!\\s*(por|a la|al|cada|de la)\\s+(semana|dia))`, 'g')
  const encontrados = [...t.matchAll(patron)]
  if (encontrados.length !== 1) return null // ninguna o varias: que decida el clasificador
  const [, n, unidadTexto] = encontrados[0]
  const valor = /^\d+$/.test(n) ? Number(n) : NUMEROS_EN_PALABRAS[n]
  if (!valor || valor < 1 || valor > 60) return null
  if (unidadTexto.startsWith('semana')) return { duracionDias: null, duracionSemanas: valor, unidad: 'semanas' }
  const unidad = unidadTexto.startsWith('sesion') ? 'sesiones' : unidadTexto.startsWith('clase') ? 'clases' : 'dias'
  return { duracionDias: valor, duracionSemanas: null, unidad }
}
