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
  calendarioCicloCompleto,
  contextoGrupo,
  periodosEvaluacionDelCiclo,
  type EventoCalendarioCompleto,
  type PeriodoEvaluacion,
} from '../motorContexto'
import { listarPlaneaciones } from './persistencia'
import { calcularFechasPlaneacion, type DiaNoLaborable, type ResultadoCalculoFechas } from './calculoFechasHabiles'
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
  eventosCalendarioDelPeriodo: { fecha: string; titulo: string; motivo: string }[]
  // Cómo se interpretó una duración expresada en sesiones o clases.
  explicacionDuracion: string | null
  // true solo si hay eventos OFICIALES (SEP) registrados en el ciclo: sin
  // ellos, los días efectivos excluyen únicamente fines de semana y deben
  // presentarse como provisionales, nunca como lectivos confirmados.
  calendarioOficialRegistrado: boolean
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
export type ContextoGeneracionPlaneacion = {
  paraPrompt: ResultadoContextoGeneracion
  curricularServidor: ResultadoContextoCurricularPlaneacion
  cambioProgramacion: CambioProgramacion
}

// Solo eventos OFICIALES SEP cancelan clases automáticamente — una
// actividad propia que el docente agregó a su calendario nunca reduce
// por sí sola los días efectivos disponibles (mismo criterio que ya
// usa categoriaEventoCalendario en lib/motorContexto.ts).
export function mapearEventosADiasNoLaborables(eventos: EventoCalendarioCompleto[]): DiaNoLaborable[] {
  const resultado: DiaNoLaborable[] = []
  const vistos = new Set<string>()
  for (const e of eventos) {
    if (!e.es_sep || vistos.has(e.fecha)) continue
    const t = (e.tipo || '').toLowerCase()
    let motivo: DiaNoLaborable['motivo'] | null = null
    if (t.includes('vacacion')) motivo = 'vacaciones'
    else if (t.includes('suspension') || t.includes('suspensión')) motivo = 'suspension'
    else if (t.includes('festiv')) motivo = 'dia_inhabil'
    else if (t.includes('cte') || t.includes('consejo')) motivo = 'evento_sin_clases'
    if (!motivo) continue
    vistos.add(e.fecha)
    resultado.push({ fecha: e.fecha, motivo, descripcion: e.titulo })
  }
  return resultado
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

// Inicio OFICIAL del ciclo: el evento SEP de inicio registrado en el
// calendario; sin él, ninguno (nunca una fecha supuesta).
export function inicioOficialDelCiclo(eventos: EventoCalendarioCompleto[]): string | null {
  const inicios = eventos.filter((e) => e.es_sep && /inicio/i.test(e.tipo || '') && !/fin/i.test(e.tipo || '')).map((e) => e.fecha).sort()
  return inicios[0] ?? null
}

function resolverFechaReferencia(
  momentoRelativo: string | null,
  eventos: EventoCalendarioCompleto[],
  hoy: string
): { fechaReferencia: string; explicacion: string | null } {
  if (!momentoRelativo) return { fechaReferencia: hoy, explicacion: null }

  const normalizado = momentoRelativo.toLowerCase()
  if (PATRON_INICIO_CICLO.test(normalizado)) {
    const inicioCiclo = inicioOficialDelCiclo(eventos)
    if (!inicioCiclo) {
      return {
        fechaReferencia: hoy,
        explicacion: `Se solicitó iniciar en "${momentoRelativo}", pero no hay una fecha oficial de inicio de ciclo registrada en el calendario escolar — se usó la fecha más próxima disponible. Indica la fecha de inicio si es otra.`,
      }
    }
    return {
      fechaReferencia: inicioCiclo,
      explicacion: `Se solicitó iniciar en "${momentoRelativo}" — se ubicó el inicio oficial del ciclo escolar registrado en el calendario (${inicioCiclo}) y se calculó a partir de ahí, ajustando al siguiente día efectivo si cae en fin de semana o día no laborable.`,
    }
  }
  if (normalizado.includes('vacacion')) {
    const vacacionesFuturas = eventos
      .filter((e) => e.es_sep && (e.tipo || '').toLowerCase().includes('vacacion') && e.fecha >= hoy)
      .sort((a, b) => (a.fecha < b.fecha ? 1 : -1)) // más reciente primero
    if (vacacionesFuturas.length > 0) {
      const ultimaFecha = vacacionesFuturas[0].fecha
      const [y, m, d] = ultimaFecha.split('-').map(Number)
      const siguiente = new Date(y, m - 1, d + 1)
      const fechaReferencia = `${siguiente.getFullYear()}-${String(siguiente.getMonth() + 1).padStart(2, '0')}-${String(siguiente.getDate()).padStart(2, '0')}`
      return { fechaReferencia, explicacion: `Se solicitó iniciar "después de vacaciones" — se ubicó el periodo de vacaciones más próximo en el calendario y se calculó a partir del día siguiente (${fechaReferencia}).` }
    }
    return { fechaReferencia: hoy, explicacion: 'Se solicitó iniciar "después de vacaciones", pero no se encontró un periodo de vacaciones registrado en el calendario a partir de hoy — se usó la fecha más próxima disponible.' }
  }

  return { fechaReferencia: hoy, explicacion: `Se solicitó iniciar "${momentoRelativo}" — no fue posible resolver esa referencia automáticamente contra el calendario; se usó la fecha más próxima disponible. Ajusta las fechas si no es lo que buscabas.` }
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
  const finCiclo = `${inicioAnioCiclo + 1}-07-31`

  const solicitudCurricular = { tema: solicitud.tema, mensajeDocente: solicitud.mensajeDocente ?? null }
  // Destino de otro grado o nivel: nada del grupo activo (ni sus alumnos,
  // calendario, periodos, planeaciones previas o catálogo) entra al borrador.
  const ajeno = !!solicitud.destino && !solicitud.destino.compatible
  const [ctxGrupo, eventosCiclo, periodos, planeacionesPrevias, curricular] = await Promise.all([
    ajeno ? Promise.resolve(null) : contextoGrupo(sb, grupoId),
    ajeno ? Promise.resolve<EventoCalendarioCompleto[]>([]) : calendarioCicloCompleto(sb, sesion.docente_id, inicioCiclo, finCiclo),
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

  const diasNoLaborables = mapearEventosADiasNoLaborables(eventosCiclo)
  const { fechaReferencia, explicacion: explicacionMomentoRelativo } = resolverFechaReferencia(solicitud.momentoRelativo, eventosCiclo, sesion.fecha_actual)
  const calendarioOficialRegistrado = eventosCiclo.some((e) => e.es_sep)
  // Sin calendario oficial, las fechas son ESTIMADAS: se avisa junto al
  // cálculo (lo que el modelo ya debe mencionar), nunca como lectivas.
  const AVISO_FECHAS_ESTIMADAS = 'Fechas estimadas: no hay un calendario escolar oficial registrado, así que solo se excluyeron fines de semana; pueden cambiar si hay suspensiones, días inhábiles o vacaciones.'

  // Ajuste de un borrador: la duración anterior sigue vigente si el mensaje no
  // la cambia; sus fechas, solo con respaldo (ver «heredado»).
  const h = solicitud.heredado ?? null
  const fechasPropias = !!solicitud.fechaInicio || !!solicitud.fechaFin
  const duracionPropia = !!solicitud.duracionDias || !!solicitud.duracionSemanas
  const duracionDias = duracionPropia ? solicitud.duracionDias : h?.duracionDias ?? null
  let heredarFechas = !fechasPropias && !!h?.fechaInicio && !!h?.fechaFin && (h.fechasDelDocente || (!ajeno && eventosCiclo.some((e) => e.es_sep)))
  const calcular = (inicio: string | null, fin: string | null) => calcularFechasPlaneacion({
    fechaInicio: inicio,
    fechaFin: fin,
    duracionDiasEfectivos: inicio && fin ? null : duracionDias,
    duracionSemanas: inicio && fin ? null : duracionPropia ? solicitud.duracionSemanas : null,
    diasNoLaborables,
    fechaReferencia,
  })
  let calculo = heredarFechas ? calcular(h!.fechaInicio, h!.fechaFin) : calcular(solicitud.fechaInicio, solicitud.fechaFin)
  // Fechas heredadas que no se sostienen (conflicto con el calendario o
  // distinta cantidad de sesiones): no se conservan.
  if (heredarFechas && (calculo.conflicto || (h!.duracionDias && calculo.totalDiasEfectivos !== h!.duracionDias))) {
    heredarFechas = false
    calculo = calcular(null, null)
  }
  const cambioProgramacion: CambioProgramacion = !h || fechasPropias || !h.fechaInicio ? null : heredarFechas ? null : 'fechas_sin_respaldo'
  // Sin un calendario confirmado (ni fechas dadas por el docente), o con un
  // destino que no es el grupo, las sesiones se numeran y sus fechas quedan
  // pendientes de programación: nunca se presentan días escolares efectivos
  // que nadie confirmó. El cálculo solo aporta la cantidad de sesiones.
  const fechasDelDocente = (!!solicitud.fechaInicio && !!solicitud.fechaFin) || (heredarFechas && !!h?.fechasDelDocente)
  const programacion: ResultadoContextoGeneracion['programacion'] = !ajeno && calendarioOficialRegistrado ? 'calendario' : !ajeno && fechasDelDocente ? 'fechas_del_docente' : 'pendiente'
  const AVISO_FECHAS_PENDIENTES = ajeno
    ? 'Fechas pendientes de programación: la planeación es para otro grado que el del grupo activo, así que no se usó su calendario; las sesiones van numeradas.'
    : 'Fechas pendientes de programación: no hay un calendario escolar confirmado, así que las sesiones van numeradas y sin fechas.'
  const fechas: ResultadoCalculoFechas = programacion === 'calendario' ? calculo
    : programacion === 'fechas_del_docente' ? { ...calculo, advertencias: [...calculo.advertencias, AVISO_FECHAS_ESTIMADAS] }
    : calculo.conflicto ? calculo
    : { fechaInicioResuelta: null, fechaFinResuelta: null, totalDiasNaturales: 0, totalDiasEfectivos: calculo.totalDiasEfectivos, diasEfectivos: [], fechasExcluidas: [], advertencias: [AVISO_FECHAS_PENDIENTES], conflicto: false, explicacion: `${calculo.totalDiasEfectivos} sesiones numeradas, sin fechas.` }

  const periodoEvaluacionActual = resolverPeriodoEvaluacionActual(periodos, sesion.fecha_actual)

  const resumenPrevias: ResumenPlaneacionPrevia[] = planeacionesPrevias?.ok
    ? planeacionesPrevias.datos.slice(0, 10).map((p) => ({
        nombre: p.nombre,
        periodo: periodos.find((per) => per.id === p.periodo_evaluacion_id)?.nombre || null,
        fechaInicio: p.fecha_inicio,
        fechaFin: p.fecha_fin,
      }))
    : []

  const eventosCalendarioDelPeriodo = fechas.fechasExcluidas
    .filter((f) => f.motivo !== 'fin_de_semana')
    .map((f) => ({ fecha: f.fecha, titulo: f.descripcion || f.motivo, motivo: f.motivo }))

  const paraPrompt: ResultadoContextoGeneracion = {
    contextoGrupo: ctxGrupo,
    fechas,
    explicacionMomentoRelativo,
    explicacionDuracion: solicitud.unidadDuracion && solicitud.duracionDias
      ? `Supuesto: el maestro pidió ${solicitud.duracionDias} ${solicitud.unidadDuracion} y no hay un horario de clases registrado, así que se supone una ${solicitud.unidadDuracion === 'clases' ? 'clase' : 'sesión'} por día efectivo (${solicitud.duracionDias} días efectivos). Si el horario es otro, el maestro puede indicarlo.`
      : null,
    calendarioOficialRegistrado,
    programacion,
    // Solo con un destino conocido (un destino desconocido no se describe).
    destinoAcademico: ajeno && (solicitud.destino!.contexto.nivel || solicitud.destino!.contexto.grado) ? { ...solicitud.destino!.contexto, compatibleConGrupo: false } : null,
    periodoEvaluacionActual,
    planeacionesPrevias: resumenPrevias,
    eventosCalendarioDelPeriodo,
    contextoCurricularPlaneacion: curricular.paraPrompt,
  }
  return { paraPrompt, curricularServidor: curricular, cambioProgramacion }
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
