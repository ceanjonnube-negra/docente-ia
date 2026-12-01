// lib/seguimiento/valoracionPedagogica.ts
//
// Hito 4c — valoración pedagógica como conocimiento académico reutilizable
// (documentos hoy; Chat, reforzamiento, planeaciones adaptadas y
// seguimiento después). Módulo puro y determinista: contrato v1, contexto
// compacto que se envía a la IA, suficiencia de evidencia, validador
// semántico, identidad de reutilización y versiones. La única llamada a la
// IA vive en lib/ia/generarValoracionPedagogica.ts.
//
// Separación explícita en el contrato:
//   evidencias       → hechos canónicos del expediente (no los redacta la IA);
//   interpretaciones → lectura pedagógica redactada por la IA, cada una con
//                      las evidencias que la sustentan;
//   recomendaciones  → propuestas a futuro, también sustentadas.
//
// El validador reduce riesgos (evidencias inexistentes o impertinentes,
// cifras ajenas al contexto, diagnósticos, etiquetas, causas, evolución no
// comparable, datos personales), pero no garantiza por sí solo la veracidad
// semántica del texto: la revisión del docente sigue siendo necesaria.

import { createHash } from 'node:crypto'
import { CAMPOS_FORMATIVOS } from './tipos'
import { ETIQUETA_NIVEL_CANONICO, type NivelTextoCanonico } from './conversionCalificacion'
import type { ResultadoProyectoContrato } from './contratoHistorial'
import type { ExpedienteAlumnoV1, ExpedienteGrupoV1 } from './expedienteAlumno'
import type { AlcancePeriodo } from '../documentGen/maquetaAcademica'

export const VERSION_VALORACION = 1 as const

export type TipoValoracion = 'ficha_descriptiva' | 'reporte_individual' | 'reporte_grupal'
export type Suficiencia = 'suficiente' | 'parcial' | 'insuficiente'
export type Preferencias = { extension: 'breve' | 'estandar' }
export const PREFERENCIAS_DEFECTO: Preferencias = { extension: 'estandar' }

// Hito 4d-3 — preferencias de redacción del docente para UN documento
// (su identidad académica), no globales. Son reutilizables: se acumulan
// entre ajustes y se conservan cuando cambian las evidencias. No forman
// parte de la clave (un ajuste de redacción es una versión nueva de la
// misma valoración) ni del contexto que se valida. Las instrucciones
// puntuales («menciona la lectura en voz alta») NO son preferencias: solo
// aplican al ajuste en el que se piden.
export type PreferenciasRedaccion = {
  extension?: 'breve' | 'amplia'
  registro?: 'formal' | 'sencillo'
  destinatario?: 'familias' | 'direccion' | 'docentes'
}
const CAMPOS_PREFERENCIA = { extension: ['breve', 'amplia'], registro: ['formal', 'sencillo'], destinatario: ['familias', 'direccion', 'docentes'] } as const
// Solo valores reconocidos; una preferencia nueva sustituye a la anterior
// del mismo aspecto (incompatible) y conserva las demás.
export function combinarPreferencias(anteriores: PreferenciasRedaccion | null | undefined, nuevas: PreferenciasRedaccion | null | undefined): PreferenciasRedaccion {
  const r: PreferenciasRedaccion = {}
  for (const fuente of [anteriores, nuevas]) {
    for (const [k, validos] of Object.entries(CAMPOS_PREFERENCIA)) {
      const v = (fuente as Record<string, unknown> | null | undefined)?.[k]
      if (typeof v === 'string' && (validos as readonly string[]).includes(v)) (r as Record<string, string>)[k] = v
    }
  }
  return r
}
export const hayPreferencias = (p: PreferenciasRedaccion | null | undefined) => !!p && Object.keys(combinarPreferencias(null, p)).length > 0
export function describirPreferencias(p: PreferenciasRedaccion | null | undefined): string[] {
  const c = combinarPreferencias(null, p)
  return [
    c.extension === 'breve' ? 'más breve' : c.extension === 'amplia' ? 'más amplia' : null,
    c.registro === 'formal' ? 'registro formal' : c.registro === 'sencillo' ? 'lenguaje sencillo' : null,
    c.destinatario === 'familias' ? 'dirigida a las familias' : c.destinatario === 'direccion' ? 'dirigida a la dirección' : c.destinatario === 'docentes' ? 'dirigida a docentes' : null,
  ].filter((x): x is string => !!x)
}

// ---------------------------------------------------------------------------
// Evidencias canónicas (hechos). Identificadores cortos y seudónimos: lo que
// ve la IA no contiene UUID ni nombres; la referencia real queda aquí.
// ---------------------------------------------------------------------------
// mixta: indicador grupal favorable para la mayoría con alumnos en proceso
// o que requieren apoyo; sustenta fortalezas y áreas de oportunidad.
export type Polaridad = 'favorable' | 'oportunidad' | 'mixta' | 'sin_evaluar' | 'contexto'
export type EvidenciaCanonica =
  | { id: string; tipo: 'indicador'; proyectoId: string; numero: number; campo: string | null; nivel: NivelTextoCanonico; polaridad: Polaridad }
  | { id: string; tipo: 'indicador_grupo'; proyectoId: string; numero: number; campo: string | null; distribucion: Record<NivelTextoCanonico, number>; polaridad: Polaridad }
  | { id: string; tipo: 'asistencia'; polaridad: Polaridad }
  | { id: string; tipo: 'incidencia'; incidenciaId: string; polaridad: Polaridad }
  | { id: string; tipo: 'observacion'; origen: 'nota' | 'inscripcion' | 'resultado'; polaridad: Polaridad }

export type ElementoRedactado = { texto: string; evidencias: string[] }
export type ElementoPorCampo = ElementoRedactado & { campo: string }

export type SujetoValoracion = { tipo: 'alumno'; alumnoId: string; inscripcionId: string } | { tipo: 'grupo' }
export type IdentidadValoracion = {
  docenteId: string
  grupoId: string
  cicloEscolarId: string
  sujeto: SujetoValoracion
  tipo: TipoValoracion
  alcance: AlcancePeriodo
  huellaEvidencias: string
  versionEsquema: typeof VERSION_VALORACION
  preferencias: Preferencias
}

export type ValoracionPedagogicaV1 = {
  version: typeof VERSION_VALORACION
  identidad: IdentidadValoracion
  clave: string
  numero: number
  // generada: IA · ajuste_docente: IA con indicación del docente ·
  // edicion_docente: corregida por el docente · revision_docente: aceptada
  // sin cambios · evidencia_insuficiente: explicación determinista.
  origen: 'generada' | 'ajuste_docente' | 'edicion_docente' | 'revision_docente' | 'evidencia_insuficiente'
  basadaEn: { clave: string; numero: number } | null
  instruccionDocente: string | null
  // Preferencias de redacción acumuladas de esta versión (Hito 4d-3).
  preferenciasRedaccion?: PreferenciasRedaccion
  estado: 'completa' | 'evidencia_insuficiente'
  suficiencia: { general: Suficiencia; porCampo: Record<string, Suficiencia> }
  evidencias: EvidenciaCanonica[]
  interpretaciones: {
    sintesis: ElementoRedactado | null
    fortalezas: ElementoRedactado[]
    areasOportunidad: ElementoRedactado[]
    porCampo: ElementoPorCampo[]
  }
  recomendaciones: {
    generales: ElementoRedactado[]
    porCampo: ElementoPorCampo[]
    estrategiasReforzamiento: ElementoRedactado[]
  }
  // Explicación determinista cuando la evidencia no alcanza (sin IA).
  explicacion: string | null
  generacion: { modelo: string; generadaEn: string; intentos: number; tokens: { entrada: number; salida: number } } | null
}

// ---------------------------------------------------------------------------
// Contexto compacto (lo único que recibe la IA).
// ---------------------------------------------------------------------------
export type ContextoValoracion = {
  tipo: TipoValoracion
  sujeto: 'alumno' | 'grupo'
  nivelEducativo: string | null
  grado: string | null
  // Solo con el sexo registrado (M = niña, H = niño, convención de Lista); si
  // no, redacción neutral.
  genero: 'femenino' | 'masculino' | 'neutral'
  alcance: string
  alumnosEnGrupo: number | null
  suficiencia: { general: Suficiencia; porCampo: Record<string, Suficiencia> }
  // Los indicadores son propios de cada proyecto: no son comparables entre
  // proyectos ni entre periodos, por lo que no se infiere evolución.
  evolucionComparable: false
  proyectos: { id: string; nombre: string; campo: string | null; camposRegistrados: string[]; periodo: string | null }[]
  indicadores: { id: string; proyecto: string; numero: number; texto: string; aspecto: string; nivel?: string; distribucion?: Record<string, number>; observacion?: string }[]
  asistencia: { id: string; registros: number; presentes: number; retardos: number; faltas: number; justificadas: number; porcentaje: number | null } | { id: string; registros: 0; nota: 'sin registros' } | null
  incidencias: { id: string; fecha: string; tipo: string | null; descripcion: string | null }[]
  observaciones: { id: string; origen: string; texto: string }[]
  preferencias: Preferencias
}

export type ContextoPreparado = { contexto: ContextoValoracion; evidencias: EvidenciaCanonica[]; huella: string; enmascarar: string[] }

const enAlcance = (r: ResultadoProyectoContrato, a: AlcancePeriodo) =>
  a.tipo === 'ciclo' ? true : a.tipo === 'sin_periodo' ? r.proyecto.periodo === null : r.proyecto.periodo?.id === a.id
const etiquetaAlcance = (a: AlcancePeriodo, periodos: { id: string; nombre: string }[]) =>
  a.tipo === 'ciclo' ? 'Ciclo escolar completo' : a.tipo === 'sin_periodo' ? 'Sin periodo asignado' : periodos.find((p) => p.id === a.id)?.nombre ?? 'Periodo'
const ordenCrono = (x: ResultadoProyectoContrato, y: ResultadoProyectoContrato) =>
  (x.proyecto.confirmadoEn ?? '').localeCompare(y.proyecto.confirmadoEn ?? '') || x.proyecto.proyectoId.localeCompare(y.proyecto.proyectoId)
const polaridadNivel = (n: NivelTextoCanonico): Polaridad =>
  n === 'destacado' || n === 'logrado' ? 'favorable' : n === 'en_proceso' || n === 'requiere_apoyo' ? 'oportunidad' : 'sin_evaluar'
export const generoDeSexo = (s: string | null | undefined): ContextoValoracion['genero'] =>
  s === 'M' ? 'femenino' : s === 'H' ? 'masculino' : 'neutral'

// Suficiencia por cantidad de indicadores evaluados (los «Sin evaluar» no
// cuentan: la falta de registro nunca se convierte en desempeño).
export const suficienciaDe = (evaluados: number): Suficiencia => (evaluados === 0 ? 'insuficiente' : evaluados < 3 ? 'parcial' : 'suficiente')
const suficienciaGeneral = (evaluados: number): Suficiencia => (evaluados === 0 ? 'insuficiente' : evaluados < 4 ? 'parcial' : 'suficiente')

// ---------------------------------------------------------------------------
// Privacidad: texto libre (observaciones, incidencias, instrucción docente)
// sin nombres, CURP, correos ni teléfonos. Se envía como dato, nunca como
// instrucción.
// ---------------------------------------------------------------------------
const OMITIDO = '[dato omitido]'
const normalizar = (t: string) => t.normalize('NFD').replace(/\p{M}/gu, '').toLocaleLowerCase('es')
export function tokensNombre(nombres: (string | null | undefined)[]): string[] {
  const comunes = new Set(['de', 'del', 'la', 'las', 'los', 'y', 'e2e', 'alumno', 'alumna'])
  return [...new Set(nombres.flatMap((n) => (n ?? '').split(/\s+/)).map((w) => w.replace(/[^\p{L}-]/gu, '')).filter((w) => w.length >= 3 && !comunes.has(normalizar(w))))]
}
export function sanearTextoLibre(texto: string | null | undefined, enmascarar: string[]): string | null {
  if (!texto) return null
  let t = texto
    .replace(/\b[A-Z]{4}\d{6}[HM][A-Z]{5}[A-Z0-9]\d\b/gi, OMITIDO)
    .replace(/[\w.+-]+@[\w-]+\.[\w.-]+/g, OMITIDO)
    .replace(/(?:\+?\d[\s-]?){8,}\d/g, OMITIDO)
  for (const w of enmascarar) t = t.replace(new RegExp(`(?<![\\p{L}])${w.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(?![\\p{L}])`, 'giu'), OMITIDO)
  return t.replace(/\s+/g, ' ').trim().slice(0, 400)
}

const huellaDe = (x: unknown) => createHash('sha256').update(JSON.stringify(x)).digest('hex')

export function prepararContextoAlumno(e: ExpedienteAlumnoV1, tipo: 'ficha_descriptiva' | 'reporte_individual', a: AlcancePeriodo, preferencias: Preferencias = PREFERENCIAS_DEFECTO): ContextoPreparado {
  const enmascarar = tokensNombre([e.alumno.nombre])
  const resultados = e.historial.periodos.flatMap((g) => g.proyectos).filter((r) => enAlcance(r, a)).sort(ordenCrono)
  const evidencias: EvidenciaCanonica[] = []
  const proyectos: ContextoValoracion['proyectos'] = []
  const indicadores: ContextoValoracion['indicadores'] = []
  const evaluadosPorCampo: Record<string, number> = Object.fromEntries(CAMPOS_FORMATIVOS.map((c) => [c, 0]))
  let evaluados = 0
  resultados.forEach((r, k) => {
    const pid = `P${k + 1}`
    const campo = r.proyecto.campoFormativoAtribuido
    proyectos.push({ id: pid, nombre: sanearTextoLibre(r.proyecto.nombre, enmascarar) ?? 'Proyecto', campo, camposRegistrados: r.proyecto.camposFormativos, periodo: r.proyecto.periodo?.nombre ?? null })
    if (r.estado !== 'con_resultados') return
    for (const i of r.indicadores) {
      const id = `${pid}.${i.numero}`
      evidencias.push({ id, tipo: 'indicador', proyectoId: r.proyecto.proyectoId, numero: i.numero, campo, nivel: i.nivel, polaridad: polaridadNivel(i.nivel) })
      const obs = sanearTextoLibre(i.observacion, enmascarar)
      indicadores.push({ id, proyecto: pid, numero: i.numero, texto: i.texto, aspecto: i.aspecto.etiqueta, nivel: ETIQUETA_NIVEL_CANONICO[i.nivel], ...(obs ? { observacion: obs } : {}) })
      if (i.evaluado) { evaluados++; if (campo && campo in evaluadosPorCampo) evaluadosPorCampo[campo]++ }
    }
  })
  // Asistencia del alcance: la del periodo solo si los periodos están delimitados.
  const delimitados = e.periodos.some((p) => p.delimitado)
  const conteo = a.tipo === 'periodo' ? (delimitados ? e.asistencia.porPeriodo.find((p) => p.periodo?.id === a.id)?.conteo ?? null : null) : e.asistencia.total
  let asistencia: ContextoValoracion['asistencia'] = null
  if (conteo) {
    asistencia = conteo.registros
      ? { id: 'A1', registros: conteo.registros, presentes: conteo.presentes, retardos: conteo.retardos, faltas: conteo.faltas, justificadas: conteo.justificadas, porcentaje: conteo.porcentajeAsistencia }
      : { id: 'A1', registros: 0, nota: 'sin registros' }
    evidencias.push({ id: 'A1', tipo: 'asistencia', polaridad: conteo.registros && conteo.porcentajeAsistencia !== null ? (conteo.porcentajeAsistencia >= 90 ? 'favorable' : conteo.porcentajeAsistencia < 85 ? 'oportunidad' : 'contexto') : 'sin_evaluar' })
  }
  const incid = a.tipo === 'periodo' ? e.incidencias.items.filter((i) => i.periodoId === a.id) : e.incidencias.items
  const incidencias = incid.map((i, k) => {
    evidencias.push({ id: `I${k + 1}`, tipo: 'incidencia', incidenciaId: i.id, polaridad: 'oportunidad' })
    return { id: `I${k + 1}`, fecha: i.fecha.slice(0, 10), tipo: sanearTextoLibre(i.tipo, enmascarar), descripcion: sanearTextoLibre(i.descripcion, enmascarar) }
  })
  // Observaciones de resultados ya viajan con su indicador; aquí, notas e inscripción.
  const observaciones = e.observaciones.filter((o) => o.origen !== 'resultado').flatMap((o, k) => {
    const texto = sanearTextoLibre(o.texto, enmascarar)
    if (!texto) return []
    evidencias.push({ id: `O${k + 1}`, tipo: 'observacion', origen: o.origen, polaridad: 'contexto' })
    return [{ id: `O${k + 1}`, origen: o.origen === 'nota' ? `nota del ${o.fecha.slice(0, 10)}` : 'inscripción', texto }]
  })
  const suficiencia = { general: suficienciaGeneral(evaluados), porCampo: Object.fromEntries(Object.entries(evaluadosPorCampo).map(([c, n]) => [c, suficienciaDe(n)])) }
  const contexto: ContextoValoracion = {
    tipo, sujeto: 'alumno', nivelEducativo: e.alcance.nivelEducativo, grado: e.alcance.grado, genero: generoDeSexo(e.alumno.sexo),
    alcance: etiquetaAlcance(a, e.periodos), alumnosEnGrupo: null, suficiencia, evolucionComparable: false,
    proyectos, indicadores, asistencia, incidencias, observaciones, preferencias,
  }
  return { contexto, evidencias, huella: huellaDe(contexto), enmascarar }
}

export function prepararContextoGrupo(e: ExpedienteGrupoV1, a: AlcancePeriodo, grupo: { nivelEducativo: string | null; grado: string | null }, preferencias: Preferencias = PREFERENCIAS_DEFECTO): ContextoPreparado {
  // En el grupal no viaja ningún texto libre ni nombre: solo agregados.
  const proys = e.historial.proyectos.filter((p) => enAlcance({ estado: 'sin_registro', proyecto: p.proyecto }, a))
    .sort((x, y) => ordenCrono({ estado: 'sin_registro', proyecto: x.proyecto }, { estado: 'sin_registro', proyecto: y.proyecto }))
  const evidencias: EvidenciaCanonica[] = []
  const proyectos: ContextoValoracion['proyectos'] = []
  const indicadores: ContextoValoracion['indicadores'] = []
  const evaluadosPorCampo: Record<string, number> = Object.fromEntries(CAMPOS_FORMATIVOS.map((c) => [c, 0]))
  let evaluados = 0
  proys.forEach((p, k) => {
    const pid = `P${k + 1}`
    const campo = p.proyecto.campoFormativoAtribuido
    proyectos.push({ id: pid, nombre: p.proyecto.nombre ?? 'Proyecto', campo, camposRegistrados: p.proyecto.camposFormativos, periodo: p.proyecto.periodo?.nombre ?? null })
    const porNumero = new Map<number, { texto: string; aspecto: string; dist: Record<NivelTextoCanonico, number> }>()
    for (const al of e.historial.alumnos) for (const r of al.proyectos) {
      if (r.proyecto.proyectoId !== p.proyecto.proyectoId || r.estado !== 'con_resultados') continue
      for (const i of r.indicadores) {
        if (!porNumero.has(i.numero)) porNumero.set(i.numero, { texto: i.texto, aspecto: i.aspecto.etiqueta, dist: { destacado: 0, logrado: 0, en_proceso: 0, requiere_apoyo: 0, no_evaluado: 0 } })
        porNumero.get(i.numero)!.dist[i.nivel]++
      }
    }
    for (const [numero, x] of [...porNumero.entries()].sort((m, n) => m[0] - n[0])) {
      const id = `${pid}.${numero}`
      const ev = x.dist.destacado + x.dist.logrado + x.dist.en_proceso + x.dist.requiere_apoyo
      const bajos = x.dist.en_proceso + x.dist.requiere_apoyo
      const pol: Polaridad = ev === 0 ? 'sin_evaluar' : bajos === 0 ? 'favorable' : (ev - bajos) / ev >= 0.5 ? 'mixta' : 'oportunidad'
      evidencias.push({ id, tipo: 'indicador_grupo', proyectoId: p.proyecto.proyectoId, numero, campo, distribucion: x.dist, polaridad: pol })
      indicadores.push({ id, proyecto: pid, numero, texto: x.texto, aspecto: x.aspecto, distribucion: Object.fromEntries(Object.entries(x.dist).map(([nv, c]) => [ETIQUETA_NIVEL_CANONICO[nv as NivelTextoCanonico], c])) })
      evaluados += ev
      if (campo && campo in evaluadosPorCampo) evaluadosPorCampo[campo] += ev
    }
  })
  const delimitados = e.periodos.some((p) => p.delimitado)
  const c = a.tipo === 'periodo'
    ? (delimitados ? e.alumnos.map((x) => x.asistencia.porPeriodo.find((p) => p.periodo?.id === a.id)?.conteo).filter(Boolean).reduce((s, k) => ({ registros: s.registros + k!.registros, presentes: s.presentes + k!.presentes, retardos: s.retardos + k!.retardos, faltas: s.faltas + k!.faltas, justificadas: s.justificadas + k!.justificadas }), { registros: 0, presentes: 0, retardos: 0, faltas: 0, justificadas: 0 }) : null)
    : e.asistencia
  let asistencia: ContextoValoracion['asistencia'] = null
  if (c) {
    const porcentaje = c.registros ? Math.round(((c.presentes + c.retardos) / c.registros) * 100) : null
    asistencia = c.registros ? { id: 'A1', registros: c.registros, presentes: c.presentes, retardos: c.retardos, faltas: c.faltas, justificadas: c.justificadas, porcentaje } : { id: 'A1', registros: 0, nota: 'sin registros' }
    evidencias.push({ id: 'A1', tipo: 'asistencia', polaridad: porcentaje === null ? 'sin_evaluar' : porcentaje >= 90 ? 'favorable' : porcentaje < 85 ? 'oportunidad' : 'contexto' })
  }
  const suficiencia = { general: suficienciaGeneral(evaluados), porCampo: Object.fromEntries(Object.entries(evaluadosPorCampo).map(([k, n]) => [k, suficienciaDe(n)])) }
  const contexto: ContextoValoracion = {
    tipo: 'reporte_grupal', sujeto: 'grupo', nivelEducativo: grupo.nivelEducativo, grado: grupo.grado, genero: 'neutral',
    alcance: etiquetaAlcance(a, e.periodos), alumnosEnGrupo: e.historial.alumnos.length, suficiencia, evolucionComparable: false,
    proyectos, indicadores, asistencia, incidencias: [], observaciones: [], preferencias,
  }
  return { contexto, evidencias, huella: huellaDe(contexto), enmascarar: tokensNombre(e.historial.alumnos.map((x) => x.nombre)) }
}

// ---------------------------------------------------------------------------
// Identidad y versiones.
// ---------------------------------------------------------------------------
export function claveDe(i: IdentidadValoracion): string {
  const s = i.sujeto.tipo === 'alumno' ? `alumno:${i.sujeto.alumnoId}:${i.sujeto.inscripcionId}` : 'grupo'
  const al = i.alcance.tipo === 'periodo' ? `periodo:${i.alcance.id}` : i.alcance.tipo
  return huellaDe([i.docenteId, i.grupoId, i.cicloEscolarId, s, i.tipo, al, i.huellaEvidencias, i.versionEsquema, i.preferencias.extension])
}

// Vigente = la versión más reciente de esa misma identidad (docente, grupo,
// sujeto, alcance, tipo, evidencias, esquema y preferencias). Una valoración
// de otro grupo o con evidencias distintas nunca se reutiliza.
export function valoracionVigente(guardadas: ValoracionPedagogicaV1[], identidad: IdentidadValoracion): ValoracionPedagogicaV1 | null {
  const clave = claveDe(identidad)
  return guardadas
    .filter((v) => v.version === VERSION_VALORACION && v.clave === clave && v.identidad.docenteId === identidad.docenteId && v.identidad.grupoId === identidad.grupoId)
    .sort((a, b) => b.numero - a.numero)[0] ?? null
}

// Almacén de valoraciones. guardar devuelve la versión realmente
// registrada (la base asigna el número): 'existente' si otra solicitud
// registró primero la misma identidad; 'desactualizada' si el ajuste partía
// de una versión ya superada. versionPrivacidad: la del grupo y ciclo, que
// se lee ANTES de tomar evidencias grupales y se entrega al guardar.
export type ResultadoGuardado = { resultado: 'registrada' | 'existente' | 'desactualizada'; valoracion: ValoracionPedagogicaV1 }
export interface AlmacenValoraciones {
  listar(filtro: { docenteId: string; grupoId: string; clave: string }): Promise<ValoracionPedagogicaV1[]>
  guardar(v: ValoracionPedagogicaV1, extra?: { versionPrivacidad?: number | null }): Promise<ResultadoGuardado>
  versionPrivacidad(grupoId: string, cicloEscolarId: string): Promise<number>
  // Última versión de la misma identidad académica (docente, grupo, ciclo,
  // sujeto, tipo y alcance), con cualquier evidencia: de ella se heredan las
  // preferencias de redacción cuando cambian las evidencias.
  ultimaDeIdentidad(i: Omit<IdentidadValoracion, 'huellaEvidencias' | 'versionEsquema' | 'preferencias'>): Promise<ValoracionPedagogicaV1 | null>
}
export const mismaIdentidadAcademica = (a: Omit<IdentidadValoracion, 'huellaEvidencias' | 'versionEsquema' | 'preferencias'>, b: Omit<IdentidadValoracion, 'huellaEvidencias' | 'versionEsquema' | 'preferencias'>) =>
  a.docenteId === b.docenteId && a.grupoId === b.grupoId && a.cicloEscolarId === b.cicloEscolarId && a.tipo === b.tipo
  && (a.sujeto.tipo === 'grupo' ? b.sujeto.tipo === 'grupo' : b.sujeto.tipo === 'alumno' && a.sujeto.inscripcionId === b.sujeto.inscripcionId)
  && a.alcance.tipo === b.alcance.tipo && (a.alcance.tipo !== 'periodo' || (b.alcance.tipo === 'periodo' && a.alcance.id === b.alcance.id))
// La versión de privacidad cambió durante la generación (se eliminaron
// datos del grupo): el resultado no se guarda.
export class ErrorPrivacidadValoracion extends Error {}

// ---------------------------------------------------------------------------
// Salida estructurada de la IA (esquema estable para reutilizar su caché).
// ---------------------------------------------------------------------------
const ITEM = { type: 'object', additionalProperties: false, required: ['texto', 'evidencias'], properties: { texto: { type: 'string' }, evidencias: { type: 'array', items: { type: 'string' } } } }
const ITEM_CAMPO = { type: 'object', additionalProperties: false, required: ['campo', 'observacion', 'recomendacion', 'evidencias'], properties: { campo: { type: 'string' }, observacion: { type: 'string' }, recomendacion: { type: 'string' }, evidencias: { type: 'array', items: { type: 'string' } } } }
export const ESQUEMA_SALIDA_IA = {
  type: 'object',
  additionalProperties: false,
  required: ['sintesis', 'fortalezas', 'areasOportunidad', 'recomendaciones', 'porCampo', 'estrategiasReforzamiento'],
  properties: {
    sintesis: ITEM,
    fortalezas: { type: 'array', items: ITEM },
    areasOportunidad: { type: 'array', items: ITEM },
    recomendaciones: { type: 'array', items: ITEM },
    porCampo: { type: 'array', items: ITEM_CAMPO },
    estrategiasReforzamiento: { type: 'array', items: ITEM },
  },
} as const
export type SalidaIA = {
  sintesis: ElementoRedactado
  fortalezas: ElementoRedactado[]
  areasOportunidad: ElementoRedactado[]
  recomendaciones: ElementoRedactado[]
  porCampo: { campo: string; observacion: string; recomendacion: string; evidencias: string[] }[]
  estrategiasReforzamiento: ElementoRedactado[]
}

// ---------------------------------------------------------------------------
// Validador semántico determinista.
// ---------------------------------------------------------------------------
const LIMITES = { estandar: { items: 4, campo: 4, caracteres: 600, sintesis: 900 }, breve: { items: 3, campo: 4, caracteres: 380, sintesis: 550 }, amplia: { items: 6, campo: 4, caracteres: 900, sintesis: 1200 } }
const DIAGNOSTICOS = /\b(tdah|deficit de atencion|hiperactiv\w*|dislexi\w*|discalcul\w*|disgrafi\w*|autism\w*|asperger|trastorn\w*|sindrome|diagnostic\w*|discapacidad|coeficiente intelectual|retraso)\b/
const ETIQUETAS = /\b(flojo|floja|perezos[oa]|latos[oa]|burr[oa]|torpe|inmadur[oa]|problematic[oa]|desobediente|grosero|grosera|agresiv[oa]|berrinchud[oa]|distraid[oa]|desinteresad[oa]|irresponsable|mal alumn[oa]|buen alumn[oa]|excelente alumn[oa])\b/
const CAUSALES = /\b(debido a|a causa de|se debe a|derivado de|por culpa de|ya que en casa|su familia no|en su casa no|falta de apoyo en casa)\b/
const GENERICAS = /\b(sigue asi|echale ganas|echarle ganas|debe esforzarse mas|tiene que esforzarse|puede dar mas|es muy inteligente)\b/
const EVOLUCION = /\b(mejoro|ha mejorado|avanzo|ha avanzado|progreso|ha progresado|retrocedio|empeoro|ha empeorado|evoluciono|ha evolucionado|en comparacion con el periodo|respecto al periodo anterior)\b/
const PASADO_EN_RECOMENDACION = /\b(se realizo|se aplico|se implemento|se trabajo|se llevo a cabo|ya se|ya ha|ha participado en el taller|se le asigno)\b/
const GENERO_EXPLICITO = /\b(el alumno|la alumna|del alumno|de la alumna|al alumno|a la alumna|el nino|la nina|del nino|de la nina|al nino|a la nina|el estudiante|la estudiante|el educando|la educanda)\b/
const ID_EN_TEXTO = /\b[PIOA]\d+(\.\d+)?\b/
const TERMINOS_INTERNOS = /\b(suficiencia|evidencia canonica|contexto json|identificador)\b/

export type ErrorValidacion = { ruta: string; motivo: string }

function numerosPermitidos(c: ContextoValoracion): Set<string> {
  const s = new Set<string>()
  const recorrer = (x: unknown) => {
    if (typeof x === 'number') s.add(String(x))
    else if (typeof x === 'string') for (const m of x.match(/\d+/g) ?? []) s.add(String(Number(m)))
    else if (Array.isArray(x)) x.forEach(recorrer)
    else if (x && typeof x === 'object') Object.values(x).forEach(recorrer)
  }
  recorrer(c)
  for (const n of ['1', '2', '3', '4']) s.add(n) // numeración y conteos menores de la propia redacción
  return s
}

export function validarSalidaIA(salida: SalidaIA, p: ContextoPreparado, redaccion?: PreferenciasRedaccion): ErrorValidacion[] {
  const { contexto: c, evidencias } = p
  const errores: ErrorValidacion[] = []
  const porId = new Map(evidencias.map((x) => [x.id, x]))
  const permitidos = numerosPermitidos(c)
  // La extensión pedida por el docente fija los límites; si no, la del contexto.
  const lim = LIMITES[redaccion?.extension ?? c.preferencias.extension]
  const indicadoresNorm = c.indicadores.map((i) => normalizar(i.texto)).filter((t) => t.length >= 40)
  const vistos = new Set<string>()
  const camposValidos = new Set(Object.entries(c.suficiencia.porCampo).filter(([, s]) => s !== 'insuficiente').map(([k]) => k))

  const revisarTexto = (ruta: string, texto: string, max: number, recomendacion: boolean) => {
    const n = normalizar(texto)
    if (texto.trim().length < 25) errores.push({ ruta, motivo: 'texto vacío o demasiado breve' })
    if (texto.length > max) errores.push({ ruta, motivo: `excede ${max} caracteres` })
    if (DIAGNOSTICOS.test(n)) errores.push({ ruta, motivo: 'contiene un término diagnóstico o clínico' })
    if (ETIQUETAS.test(n)) errores.push({ ruta, motivo: 'contiene una etiqueta personal' })
    if (CAUSALES.test(n)) errores.push({ ruta, motivo: 'atribuye causas sin evidencia' })
    if (GENERICAS.test(n)) errores.push({ ruta, motivo: 'frase genérica' })
    if (!c.evolucionComparable && EVOLUCION.test(n)) errores.push({ ruta, motivo: 'infiere evolución entre indicadores no comparables' })
    if (recomendacion && PASADO_EN_RECOMENDACION.test(n)) errores.push({ ruta, motivo: 'presenta una recomendación como actividad ya realizada' })
    if (c.genero === 'neutral' && GENERO_EXPLICITO.test(n)) errores.push({ ruta, motivo: 'usa género o sujeto explícito; se requiere redacción neutral' })
    if (ID_EN_TEXTO.test(texto)) errores.push({ ruta, motivo: 'incluye identificadores internos en el texto' })
    if (TERMINOS_INTERNOS.test(n)) errores.push({ ruta, motivo: 'usa términos internos del sistema' })
    for (const m of texto.match(/\d+/g) ?? []) if (!permitidos.has(String(Number(m)))) errores.push({ ruta, motivo: `cifra ${m} ausente de las evidencias` })
    for (const w of p.enmascarar) if (new RegExp(`(?<![\\p{L}])${normalizar(w)}(?![\\p{L}])`, 'u').test(n)) { errores.push({ ruta, motivo: 'incluye un nombre personal' }); break }
    if (/\b[A-Z]{4}\d{6}[HM][A-Z]{5}/i.test(texto)) errores.push({ ruta, motivo: 'incluye una CURP' })
    if (indicadoresNorm.some((i) => n.includes(i))) errores.push({ ruta, motivo: 'reproduce literalmente un indicador' })
    const clave = n.replace(/[^\p{L}\p{N}]/gu, '')
    if (vistos.has(clave)) errores.push({ ruta, motivo: 'texto repetido' })
    vistos.add(clave)
  }
  // Pertinencia: la evidencia citada debe sostener el tipo de afirmación.
  const revisarEvidencias = (ruta: string, ids: string[], admitidas: Polaridad[], campo?: string) => {
    if (!ids.length) { errores.push({ ruta, motivo: 'sin evidencias' }); return }
    for (const id of ids) {
      const ev = porId.get(id)
      if (!ev) { errores.push({ ruta, motivo: `evidencia inexistente ${id}` }); continue }
      if (ev.polaridad === 'sin_evaluar') errores.push({ ruta, motivo: `${id} no tiene registro evaluado; no puede sustentar una valoración` })
      if (campo && (ev.tipo === 'indicador' || ev.tipo === 'indicador_grupo') && ev.campo !== campo) errores.push({ ruta, motivo: `${id} no está atribuido a ${campo}` })
    }
    const sustenta = (pol: Polaridad | undefined) => !!pol && (admitidas.includes(pol) || (pol === 'mixta' && (admitidas.includes('favorable') || admitidas.includes('oportunidad'))))
    if (!ids.some((id) => sustenta(porId.get(id)?.polaridad))) errores.push({ ruta, motivo: 'ninguna evidencia citada sustenta este tipo de afirmación' })
  }

  revisarTexto('sintesis', salida.sintesis.texto, lim.sintesis, false)
  revisarEvidencias('sintesis', salida.sintesis.evidencias, ['favorable', 'oportunidad', 'contexto'])
  const listas: [keyof SalidaIA, Polaridad[], boolean][] = [
    ['fortalezas', ['favorable'], false],
    ['areasOportunidad', ['oportunidad'], false],
    ['recomendaciones', ['oportunidad', 'favorable'], true],
    ['estrategiasReforzamiento', ['oportunidad'], true],
  ]
  for (const [k, pol, rec] of listas) {
    const items = salida[k] as ElementoRedactado[]
    if (items.length > lim.items) errores.push({ ruta: k, motivo: `más de ${lim.items} elementos` })
    items.forEach((it, j) => { revisarTexto(`${k}[${j}]`, it.texto, lim.caracteres, rec); revisarEvidencias(`${k}[${j}]`, it.evidencias, pol) })
  }
  if (c.sujeto === 'alumno' && salida.estrategiasReforzamiento.length) errores.push({ ruta: 'estrategiasReforzamiento', motivo: 'solo corresponde al reporte grupal' })
  if (c.tipo === 'reporte_individual' && !salida.porCampo.length && camposValidos.size) errores.push({ ruta: 'porCampo', motivo: 'faltan las observaciones por campo formativo con evidencia' })
  if (c.tipo !== 'reporte_individual' && salida.porCampo.length) errores.push({ ruta: 'porCampo', motivo: 'solo corresponde al reporte individual' })
  const camposUsados = new Set<string>()
  salida.porCampo.forEach((x, j) => {
    const ruta = `porCampo[${j}]`
    if (!camposValidos.has(x.campo)) errores.push({ ruta, motivo: `${x.campo} no tiene evidencia atribuida suficiente` })
    if (camposUsados.has(x.campo)) errores.push({ ruta, motivo: 'campo repetido' })
    camposUsados.add(x.campo)
    revisarTexto(`${ruta}.observacion`, x.observacion, lim.caracteres, false)
    revisarTexto(`${ruta}.recomendacion`, x.recomendacion, lim.caracteres, true)
    revisarEvidencias(ruta, x.evidencias, ['favorable', 'oportunidad'], x.campo)
  })
  if (c.suficiencia.general !== 'insuficiente' && !salida.fortalezas.length && !salida.areasOportunidad.length) errores.push({ ruta: 'fortalezas', motivo: 'sin fortalezas ni áreas de oportunidad' })
  return errores
}

// Valoración ensamblada a partir de una salida ya validada.
export function ensamblarValoracion(
  salida: SalidaIA,
  p: ContextoPreparado,
  identidad: IdentidadValoracion,
  version: { numero: number; origen: 'generada' | 'ajuste_docente'; basadaEn: { clave: string; numero: number } | null; instruccionDocente: string | null; preferenciasRedaccion?: PreferenciasRedaccion },
  generacion: NonNullable<ValoracionPedagogicaV1['generacion']>
): ValoracionPedagogicaV1 {
  return {
    version: VERSION_VALORACION, identidad, clave: claveDe(identidad), ...version,
    estado: 'completa', suficiencia: p.contexto.suficiencia, evidencias: p.evidencias,
    interpretaciones: {
      sintesis: salida.sintesis,
      fortalezas: salida.fortalezas,
      areasOportunidad: salida.areasOportunidad,
      porCampo: salida.porCampo.map((x) => ({ campo: x.campo, texto: x.observacion, evidencias: x.evidencias })),
    },
    recomendaciones: {
      generales: salida.recomendaciones,
      porCampo: salida.porCampo.map((x) => ({ campo: x.campo, texto: x.recomendacion, evidencias: x.evidencias })),
      estrategiasReforzamiento: salida.estrategiasReforzamiento,
    },
    explicacion: null,
    generacion,
  }
}

// Sin evidencia evaluada: explicación determinista, sin llamar a la IA. No es
// un fallo técnico ni un desempeño bajo.
export function valoracionPorEvidenciaInsuficiente(p: ContextoPreparado, identidad: IdentidadValoracion, numero: number): ValoracionPedagogicaV1 {
  const c = p.contexto
  const sujeto = c.sujeto === 'grupo' ? 'el grupo' : 'este alumno o alumna'
  const sinAsistencia = !c.asistencia || c.asistencia.registros === 0
  const explicacion = [
    `Todavía no hay indicadores evaluados y confirmados para ${sujeto} en ${c.alcance === 'Ciclo escolar completo' ? 'el ciclo escolar' : `«${c.alcance}»`}, por lo que no es posible elaborar una valoración pedagógica sustentada.`,
    'La ausencia de registros no indica un desempeño bajo.',
    sinAsistencia ? 'Tampoco hay registros de asistencia en este alcance.' : null,
    'La valoración podrá generarse cuando se confirmen resultados de al menos un proyecto.',
  ].filter(Boolean).join(' ')
  return {
    version: VERSION_VALORACION, identidad, clave: claveDe(identidad), numero, origen: 'evidencia_insuficiente', basadaEn: null, instruccionDocente: null,
    estado: 'evidencia_insuficiente', suficiencia: c.suficiencia, evidencias: p.evidencias,
    interpretaciones: { sintesis: null, fortalezas: [], areasOportunidad: [], porCampo: [] },
    recomendaciones: { generales: [], porCampo: [], estrategiasReforzamiento: [] },
    explicacion, generacion: null,
  }
}
