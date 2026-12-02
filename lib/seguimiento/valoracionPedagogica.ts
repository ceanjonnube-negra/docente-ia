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
  // Operación de edición aplicada (tipo, sección, cantidad), separada de la
  // instrucción original del docente; confirmada: la cantidad se eligió en
  // una aclaración.
  operacion?: OperacionAjuste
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
// Nombres personales: se enmascaran las referencias reales a la persona, no
// las coincidencias léxicas. Cada nombre se divide en partes; se enmascaran
// (1) cualquier secuencia de 2 o más partes («Alumna Dos», «Ana López») y
// (2) cada parte suelta que no sea una palabra común del idioma. Una parte
// que SÍ es palabra común («Dos», «Rosa», «Alumna») solo se enmascara cuando
// aparece con mayúscula en medio de una oración (uso como nombre propio):
// «agrega dos recomendaciones» se conserva; «la ficha de Dos» no.
// Palabras funcionales (números, artículos, preposiciones, «alumna»): con
// mayúscula al inicio de una oración son la palabra, no un nombre.
const PALABRAS_FUNCIONALES = new Set([
  'uno', 'una', 'dos', 'tres', 'cuatro', 'cinco', 'seis', 'siete', 'ocho', 'nueve', 'diez', 'once', 'doce', 'trece', 'catorce', 'quince', 'veinte', 'cien', 'mil',
  'primero', 'primera', 'segundo', 'segunda', 'tercero', 'tercera',
  'el', 'la', 'los', 'las', 'un', 'unos', 'unas', 'lo', 'al', 'del', 'de', 'y', 'e', 'o', 'u', 'a', 'en', 'con', 'por', 'para', 'sin', 'sobre', 'entre',
  'alumno', 'alumna', 'nino', 'nina', 'estudiante', 'grupo', 'maestro', 'maestra', 'profesor', 'profesora',
])
// Palabras de contenido que también son nombres (Rosa, Luz, Paz…): con
// mayúscula en CUALQUIER posición se tratan como nombre.
const PALABRAS_NOMBRE = new Set(['rosa', 'flor', 'sol', 'luz', 'paz', 'mar', 'cruz', 'leon', 'blanca', 'clara', 'esperanza', 'victoria', 'pilar', 'gloria', 'angel', 'santos', 'reyes', 'rey', 'fe', 'alegria', 'libertad'])
const PALABRAS_COMUNES = new Set([...PALABRAS_FUNCIONALES, ...PALABRAS_NOMBRE])
// Referencia explícita a una persona: «la ficha de rosa», «alumna dos»,
// «el reporte para luz»… la parte del nombre se enmascara aunque esté en
// minúsculas (las cantidades viajan como operación estructurada).
const REFERENCIA_PERSONA = '(?:ficha|reporte|informe|documento|valoraci[oó]n|alumn[oa]|niñ[oa]|estudiante|hij[oa])(?:\\s+(?:descriptiva|de\\s+evaluaci[oó]n))?\\s+(?:(?:de|del|para|a)\\s+)?'
const CONECTORES = new Set(['de', 'del', 'la', 'las', 'los', 'y'])
const VARIANTES: Record<string, string> = { a: 'aáàä', e: 'eéèë', i: 'iíìï', o: 'oóòö', u: 'uúùü', n: 'nñ', c: 'cç' }
// Patrón insensible a acentos (las mayúsculas se controlan con la bandera).
const flexible = (palabra: string) => [...normalizar(palabra)].map((ch) => (VARIANTES[ch] ? `[${VARIANTES[ch]}${VARIANTES[ch].toUpperCase()}]` : ch.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'))).join('')
const capitalizada = (palabra: string) => {
  const f = [...normalizar(palabra)]
  const primera = VARIANTES[f[0]] ? `[${VARIANTES[f[0]].toUpperCase()}]` : f[0].toUpperCase()
  return primera + f.slice(1).map((ch) => (VARIANTES[ch] ? `[${VARIANTES[ch]}]` : ch.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'))).join('')
}
const LIMITE_IZQ = '(?<![\\p{L}\\p{N}])'
const LIMITE_DER = '(?![\\p{L}\\p{N}])'
export function nombresParaEnmascarar(nombres: (string | null | undefined)[]): string[] {
  return [...new Set(nombres.map((n) => (n ?? '').trim()).filter(Boolean))]
}
// estricto (texto libre del docente): una parte común con mayúscula se
// enmascara en cualquier posición, también al inicio de oración; la cantidad
// pedida no se pierde porque viaja en la operación estructurada. El
// validador de la redacción generada usa el modo no estricto para no
// rechazar oraciones que empiezan con un número («Dos actividades…»).
export function enmascararNombres(texto: string, nombres: string[], estricto = true): string {
  let t = texto
  for (const nombre of nombres) {
    // Partes con dígitos (p. ej. «E2E») no son nombre; se descartan.
    const partes = nombre.split(/\s+/).filter((w) => !/\d/.test(w)).map((w) => w.replace(/[^\p{L}-]/gu, '')).filter((w) => w.length >= 2)
    // (1) Secuencias de 2+ partes, de la más larga a la más corta.
    for (let largo = partes.length; largo >= 2; largo--) {
      for (let k = 0; k + largo <= partes.length; k++) {
        const tramo = partes.slice(k, k + largo)
        if (tramo.every((w) => CONECTORES.has(normalizar(w)))) continue
        t = t.replace(new RegExp(`${LIMITE_IZQ}${tramo.map(flexible).join('\\s+')}${LIMITE_DER}`, 'giu'), OMITIDO)
      }
    }
    // (2) Partes sueltas.
    for (const w of partes) {
      if (w.length < 3 || CONECTORES.has(normalizar(w))) continue
      const base = normalizar(w)
      if (!PALABRAS_COMUNES.has(base)) { t = t.replace(new RegExp(`${LIMITE_IZQ}${flexible(w)}${LIMITE_DER}`, 'giu'), OMITIDO); continue }
      // Referencia explícita a la persona: en cualquier forma.
      t = t.replace(new RegExp(`(${REFERENCIA_PERSONA})${flexible(w)}${LIMITE_DER}`, 'giu'), `$1${OMITIDO}`)
      // Nombre de contenido en minúsculas como complemento de persona («con rosa», «a luz»).
      if (PALABRAS_NOMBRE.has(base)) t = t.replace(new RegExp(`((?<![\\p{L}])(?:con|a)\\s+)${flexible(w)}${LIMITE_DER}`, 'giu'), `$1${OMITIDO}`)
      t = PALABRAS_NOMBRE.has(base) || estricto
        ? t.replace(new RegExp(`${LIMITE_IZQ}${capitalizada(w)}${LIMITE_DER}`, 'gu'), OMITIDO)
        : t.replace(new RegExp(`(?<![.!?¡¿:;\\n]\\s*)(?<!^\\s*)${LIMITE_IZQ}${capitalizada(w)}${LIMITE_DER}`, 'gu'), OMITIDO)
    }
  }
  return t
}
export function sanearTextoLibre(texto: string | null | undefined, nombres: string[]): string | null {
  if (!texto) return null
  const t = enmascararNombres(texto
    .replace(/\b[A-Z]{4}\d{6}[HM][A-Z]{5}[A-Z0-9]\d\b/gi, OMITIDO)
    .replace(/[\w.+-]+@[\w-]+\.[\w.-]+/g, OMITIDO)
    .replace(/(?:\+?\d[\s-]?){8,}\d/g, OMITIDO), nombres)
  return t.replace(/\s+/g, ' ').trim().slice(0, 400)
}

const huellaDe = (x: unknown) => createHash('sha256').update(JSON.stringify(x)).digest('hex')

export function prepararContextoAlumno(e: ExpedienteAlumnoV1, tipo: 'ficha_descriptiva' | 'reporte_individual', a: AlcancePeriodo, preferencias: Preferencias = PREFERENCIAS_DEFECTO): ContextoPreparado {
  const enmascarar = nombresParaEnmascarar([e.alumno.nombre])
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
  // Con pocos registros (< MIN_REGISTROS_ASISTENCIA) solo es contexto.
  const delimitados = e.periodos.some((p) => p.delimitado)
  const conteo = a.tipo === 'periodo' ? (delimitados ? e.asistencia.porPeriodo.find((p) => p.periodo?.id === a.id)?.conteo ?? null : null) : e.asistencia.total
  let asistencia: ContextoValoracion['asistencia'] = null
  if (conteo) {
    asistencia = conteo.registros
      ? { id: 'A1', registros: conteo.registros, presentes: conteo.presentes, retardos: conteo.retardos, faltas: conteo.faltas, justificadas: conteo.justificadas, porcentaje: conteo.porcentajeAsistencia }
      : { id: 'A1', registros: 0, nota: 'sin registros' }
    evidencias.push({ id: 'A1', tipo: 'asistencia', polaridad: conteo.registros && conteo.porcentajeAsistencia !== null ? (asistenciaLimitada(conteo.registros, 1) ? 'contexto' : conteo.porcentajeAsistencia >= 90 ? 'favorable' : conteo.porcentajeAsistencia < 85 ? 'oportunidad' : 'contexto') : 'sin_evaluar' })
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
    evidencias.push({ id: 'A1', tipo: 'asistencia', polaridad: porcentaje === null ? 'sin_evaluar' : asistenciaLimitada(c.registros, e.historial.alumnos.length) ? 'contexto' : porcentaje >= 90 ? 'favorable' : porcentaje < 85 ? 'oportunidad' : 'contexto' })
  }
  const suficiencia = { general: suficienciaGeneral(evaluados), porCampo: Object.fromEntries(Object.entries(evaluadosPorCampo).map(([k, n]) => [k, suficienciaDe(n)])) }
  const contexto: ContextoValoracion = {
    tipo: 'reporte_grupal', sujeto: 'grupo', nivelEducativo: grupo.nivelEducativo, grado: grupo.grado, genero: 'neutral',
    alcance: etiquetaAlcance(a, e.periodos), alumnosEnGrupo: e.historial.alumnos.length, suficiencia, evolucionComparable: false,
    proyectos, indicadores, asistencia, incidencias: [], observaciones: [], preferencias,
  }
  return { contexto, evidencias, huella: huellaDe(contexto), enmascarar: nombresParaEnmascarar(e.historial.alumnos.map((x) => x.nombre)) }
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
// Frases motivacionales vacías. Siempre genéricas (aunque continúen con un
// objeto: centradas en el esfuerzo, no son estrategias de intervención).
// «Puede dar más» solo cuando queda autónoma (fin de la oración o
// puntuación); «puede dar más ejemplos de…» es una recomendación concreta.
const GENERICAS_SIEMPRE = /\b(sigue asi|echale ganas|echarle ganas|es muy inteligente|debe esforzarse mas|tiene que esforzarse)\b/
const GENERICAS_AUTONOMAS = /\bpuede dar mas\s*(?:[.!?,;:)»"'…]|$)/
export const esFraseGenerica = (normalizado: string) => GENERICAS_SIEMPRE.test(normalizado) || GENERICAS_AUTONOMAS.test(normalizado)
const EVOLUCION = /\b(mejoro|ha mejorado|avanzo|ha avanzado|progreso|ha progresado|retrocedio|empeoro|ha empeorado|evoluciono|ha evolucionado|en comparacion con el periodo|respecto al periodo anterior)\b/
const PASADO_EN_RECOMENDACION = /\b(se realizo|se aplico|se implemento|se trabajo|se llevo a cabo|ya se|ya ha|ha participado en el taller|se le asigno)\b/
const GENERO_EXPLICITO = /\b(el alumno|la alumna|del alumno|de la alumna|al alumno|a la alumna|el nino|la nina|del nino|de la nina|al nino|a la nina|el estudiante|la estudiante|el educando|la educanda)\b/
// Etapa 2 (precisión pedagógica): afirmaciones que el CONTEXTO nunca
// sustenta. Frases concretas, no palabras sueltas, para no restar
// naturalidad a la redacción.
// Hábitos de asistencia (solo con registros suficientes).
const HABITO_ASISTENCIA = /\b(asiste (de (forma|manera) )?(regular|regularmente|constante|constantemente|puntual|puntualmente|siempre)|asistencia (regular|constante|habitual|irregular|perfecta|excelente|ejemplar|deficiente)|siempre asiste|nunca falta|falta (con frecuencia|frecuentemente|seguido)|ausentismo|inasistencias (frecuentes|recurrentes)|es puntual|llega tarde con frecuencia)\b/
// Comparaciones con compañeros, tendencias y jerarquías sin respaldo.
const COMPARACIONES = /\b(mejor que|peor que|(mas|menos) que (sus|los demas|el resto de sus) companer\w*|por (encima|debajo) (del grupo|de sus companer\w*|del promedio)|(el|la) mejor del grupo|en comparacion con (sus|los demas) companer\w*|a diferencia de (sus|los demas) companer\w*|promedio del grupo|tendencia (a la alza|a la baja|ascendente|descendente|positiva|negativa|de mejora)|cada vez (mas|menos|mejor|peor)|de manera (creciente|progresiva)|su mayor (fortaleza|dificultad|debilidad)|la principal dificultad|lo mas importante es|prioridad (principal|maxima|numero uno))\b/
// Género del docente (nunca está registrado): redacción neutral.
const GENERO_DOCENTE = /\b(el maestro|la maestra|el profesor|la profesora|su maestro|su maestra|su profesor|su profesora|del maestro|de la maestra|del profesor|de la profesora)\b/
// Rasgos de personalidad o condiciones no registrables como evidencia.
const RASGOS = /\b(es (muy |una persona |un nino |una nina )?(timid[oa]|insegur[oa]|nervios[oa]|ansios[oa]|introvertid[oa]|extrovertid[oa]|impulsiv[oa]|inquiet[oa]|callad[oa]|inteligente|brillante|list[oa])|tiene (baja|poca) autoestima|problemas (emocionales|de conducta|familiares|de aprendizaje))\b/
// Registros mínimos para valorar asistencia (por alumno): menos es contexto.
export const MIN_REGISTROS_ASISTENCIA = 5
const asistenciaLimitada = (registros: number, alumnos: number) => registros < MIN_REGISTROS_ASISTENCIA * Math.max(1, alumnos)
// Recomendaciones casi idénticas: misma actividad con otras palabras.
const VACIAS = new Set(['para', 'como', 'con', 'que', 'una', 'uno', 'los', 'las', 'del', 'por', 'sus', 'sobre', 'entre', 'cada', 'algun', 'alguna', 'esta', 'este', 'estas', 'estos', 'donde', 'cuando', 'mas', 'muy', 'tambien', 'casa', 'familia', 'escuela', 'aula', 'juntos', 'juntas'])
const contenido = (t: string) => new Set(normalizar(t).split(/[^\p{L}]+/u).filter((w) => w.length > 3 && !VACIAS.has(w)).map((w) => w.slice(0, 6)))
export function casiIguales(a: string, b: string): boolean {
  const x = contenido(a), y = contenido(b)
  if (x.size < 3 || y.size < 3) return false
  const comunes = [...x].filter((w) => y.has(w)).length
  return comunes / Math.min(x.size, y.size) >= 0.6
}
const ID_EN_TEXTO = /\b[PIOA]\d+(\.\d+)?\b/
const TERMINOS_INTERNOS = /\b(suficiencia|evidencia canonica|contexto json|identificador)\b/

export type ErrorValidacion = { ruta: string; motivo: string }

// Criterio único de sustento (validador y conservación de elementos): alguna
// evidencia citada tiene la polaridad que admite ese tipo de afirmación.
const sustentaPolaridad = (pol: Polaridad | undefined, admitidas: Polaridad[]) => !!pol && (admitidas.includes(pol) || (pol === 'mixta' && (admitidas.includes('favorable') || admitidas.includes('oportunidad'))))
const citaSustento = (ids: string[], admitidas: Polaridad[], porId: Map<string, EvidenciaCanonica>) => ids.some((id) => sustentaPolaridad(porId.get(id)?.polaridad, admitidas))
// Polaridades que sustentan cada sección de lista (las mismas del validador).
const POLARIDAD_SECCION: Partial<Record<keyof SalidaIA, Polaridad[]>> = { fortalezas: ['favorable'], areasOportunidad: ['oportunidad'], recomendaciones: ['oportunidad', 'favorable'], estrategiasReforzamiento: ['oportunidad'] }
// Elementos de una versión anterior que ya no pueden conservarse: ninguna de
// las evidencias que citan sustenta su tipo de afirmación con las reglas y
// los datos vigentes (p. ej., solo citan una asistencia con registros
// insuficientes). Lo calcula el validador, nunca el modelo.
export function elementosNoConservables(anterior: SalidaIA, p: ContextoPreparado): Partial<Record<keyof SalidaIA, number>> {
  const porId = new Map(p.evidencias.map((x) => [x.id, x]))
  const r: Partial<Record<keyof SalidaIA, number>> = {}
  for (const [k, admitidas] of Object.entries(POLARIDAD_SECCION) as [keyof SalidaIA, Polaridad[]][]) {
    const n = ((anterior[k] ?? []) as ElementoRedactado[]).filter((x) => !citaSustento(x.evidencias ?? [], admitidas, porId)).length
    if (n) r[k] = n
  }
  return r
}

// Observabilidad (etapa 4B): código estable de la regla y sección de un
// error del validador, derivados del propio error. Solo códigos: nunca
// texto generado, evidencias ni datos personales.
const REGLAS: [RegExp, string][] = [
  [/^conserva (exactamente )?sus \d+ elementos|^al (reformular|resumir|ampliar) se|^debe conservar entre/, 'conservacion_cantidad'],
  [/^debe (tener|quedar)|^al sustituir/, 'cantidad_operacion'],
  [/^al (agregar|eliminar) se deben conservar/, 'conservacion_textual'],
  [/^cambió una sección que no se pidió/, 'seccion_no_pedida'],
  [/^se pidió (ampliar|resumir|reformular)/, 'operacion_sin_efecto'],
  [/^ninguna evidencia citada sustenta/, 'evidencia_no_sustenta'],
  [/^sin evidencias$/, 'sin_evidencias'],
  [/^evidencia inexistente/, 'evidencia_inexistente'],
  [/no tiene registro evaluado/, 'evidencia_sin_evaluar'],
  [/no está atribuido a|no tiene evidencia atribuida suficiente/, 'evidencia_campo'],
  [/^cifra .* ausente/, 'cifra_no_sustentada'],
  [/^excede \d+ caracteres/, 'extension_caracteres'],
  [/^más de \d+ elementos/, 'extension_elementos'],
  [/prácticamente la misma actividad/, 'redundancia'],
  [/^texto repetido/, 'texto_repetido'],
  [/^establece comparaciones/, 'comparacion_no_sustentada'],
  [/hábitos de asistencia/, 'asistencia_limitada'],
  [/^menciona al docente con género/, 'genero_docente'],
  [/^usa género o sujeto explícito/, 'genero_alumno'],
  [/rasgos personales/, 'rasgos_personales'],
  [/^atribuye causas/, 'causas'],
  [/término diagnóstico/, 'diagnostico'],
  [/etiqueta personal/, 'etiqueta_personal'],
  [/^frase genérica/, 'frase_generica'],
  [/^infiere evolución/, 'evolucion'],
  [/actividad ya realizada/, 'recomendacion_pasado'],
  [/identificadores internos/, 'identificadores_internos'],
  [/términos internos/, 'terminos_internos'],
  [/nombre personal/, 'nombre_personal'],
  [/CURP/, 'curp'],
  [/reproduce literalmente un indicador/, 'indicador_literal'],
  [/vacío o demasiado breve/, 'texto_breve'],
  [/sin JSON válido/, 'json_invalido'],
  [/respuesta incompleta/, 'respuesta_incompleta'],
  [/^campo repetido|faltan las observaciones|solo corresponde al reporte|sin fortalezas ni áreas/, 'estructura_documento'],
]
export const reglaDe = (e: ErrorValidacion): string => REGLAS.find(([r]) => r.test(e.motivo))?.[1] ?? 'otra'
export const seccionDe = (e: ErrorValidacion): string => e.ruta.split(/[.[]/)[0] || 'general'
// Resumen «sección:regla → cantidad», para registrar un rechazo.
export function resumenErroresValidacion(errores: ErrorValidacion[]): Record<string, number> {
  const r: Record<string, number> = {}
  for (const e of errores) { const k = `${seccionDe(e)}:${reglaDe(e)}`; r[k] = (r[k] ?? 0) + 1 }
  return r
}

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

// previos: textos que ya estaban en la versión vigente (se conservan tal cual
// en un ajuste; no se les exige de nuevo la diferencia entre sí).
export function validarSalidaIA(salida: SalidaIA, p: ContextoPreparado, redaccion?: PreferenciasRedaccion, maxPorSeccion?: Partial<Record<keyof SalidaIA, number>>, ampliada?: keyof SalidaIA, previos?: Set<string>): ErrorValidacion[] {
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
    if (esFraseGenerica(n)) errores.push({ ruta, motivo: 'frase genérica' })
    if (!c.evolucionComparable && EVOLUCION.test(n)) errores.push({ ruta, motivo: 'infiere evolución entre indicadores no comparables' })
    if (recomendacion && PASADO_EN_RECOMENDACION.test(n)) errores.push({ ruta, motivo: 'presenta una recomendación como actividad ya realizada' })
    if (c.genero === 'neutral' && GENERO_EXPLICITO.test(n)) errores.push({ ruta, motivo: 'usa género o sujeto explícito; se requiere redacción neutral' })
    if (GENERO_DOCENTE.test(n)) errores.push({ ruta, motivo: 'menciona al docente con género; usa una forma neutral (p. ej., «con acompañamiento docente»)' })
    if (COMPARACIONES.test(n)) errores.push({ ruta, motivo: 'establece comparaciones, tendencias o jerarquías sin respaldo en los resultados registrados' })
    if (RASGOS.test(n)) errores.push({ ruta, motivo: 'atribuye rasgos personales o condiciones no registradas; describe lo observado en las evidencias' })
    if (HABITO_ASISTENCIA.test(n) && (!c.asistencia || asistenciaLimitada(c.asistencia.registros, c.sujeto === 'grupo' ? c.alumnosEnGrupo ?? 1 : 1))) errores.push({ ruta, motivo: 'concluye sobre hábitos de asistencia sin registros suficientes' })
    if (ID_EN_TEXTO.test(texto)) errores.push({ ruta, motivo: 'incluye identificadores internos en el texto' })
    if (TERMINOS_INTERNOS.test(n)) errores.push({ ruta, motivo: 'usa términos internos del sistema' })
    for (const m of texto.match(/\d+/g) ?? []) if (!permitidos.has(String(Number(m)))) errores.push({ ruta, motivo: `cifra ${m} ausente de las evidencias` })
    if (enmascararNombres(texto, p.enmascarar, false) !== texto) errores.push({ ruta, motivo: 'incluye un nombre personal' })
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
    if (!citaSustento(ids, admitidas, porId)) errores.push({ ruta, motivo: 'ninguna evidencia citada sustenta este tipo de afirmación' })
  }

  // La sección que se pidió ampliar usa los límites de «amplia» aunque la
  // preferencia global sea otra (la operación explícita prevalece).
  const limDe = (k: keyof SalidaIA) => (k === ampliada ? LIMITES.amplia : lim)
  revisarTexto('sintesis', salida.sintesis.texto, limDe('sintesis').sintesis, false)
  revisarEvidencias('sintesis', salida.sintesis.evidencias, ['favorable', 'oportunidad', 'contexto'])
  const listas: [keyof SalidaIA, Polaridad[], boolean][] = [
    ['fortalezas', ['favorable'], false],
    ['areasOportunidad', ['oportunidad'], false],
    ['recomendaciones', ['oportunidad', 'favorable'], true],
    ['estrategiasReforzamiento', ['oportunidad'], true],
  ]
  for (const [k, pol, rec] of listas) {
    const items = salida[k] as ElementoRedactado[]
    // Una cantidad pedida explícitamente fija el máximo de su sección.
    const maximo = Math.max(limDe(k).items, maxPorSeccion?.[k] ?? 0)
    if (items.length > maximo) errores.push({ ruta: k, motivo: `más de ${maximo} elementos` })
    items.forEach((it, j) => { revisarTexto(`${k}[${j}]`, it.texto, limDe(k).caracteres, rec); revisarEvidencias(`${k}[${j}]`, it.evidencias, pol) })
    // Recomendaciones y estrategias variadas: dos elementos no proponen
    // prácticamente la misma actividad (se pide reformular, nunca quitar).
    if (rec) items.forEach((it, j) => items.slice(0, j).forEach((otro, q) => {
      const yaEstaban = previos?.has(normalizar(it.texto)) && previos.has(normalizar(otro.texto))
      if (!yaEstaban && casiIguales(it.texto, otro.texto)) errores.push({ ruta: `${k}[${j}]`, motivo: `propone prácticamente la misma actividad que ${k}[${q}]; reformúlala con una actividad distinta y vinculada a las evidencias (no la elimines)` })
    }))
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
    revisarTexto(`${ruta}.observacion`, x.observacion, limDe('porCampo').caracteres, false)
    revisarTexto(`${ruta}.recomendacion`, x.recomendacion, limDe('porCampo').caracteres, true)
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
  version: { numero: number; origen: 'generada' | 'ajuste_docente'; basadaEn: { clave: string; numero: number } | null; instruccionDocente: string | null; preferenciasRedaccion?: PreferenciasRedaccion; operacion?: OperacionAjuste },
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

// ---------------------------------------------------------------------------
// Operaciones de edición (Hito 4d-3): datos estructurados que extrae el
// clasificador (no la instrucción saneada) y que se validan aquí de forma
// determinista antes de guardar una versión.
// ---------------------------------------------------------------------------
export type SeccionAjuste = 'sintesis' | 'fortalezas' | 'areas_oportunidad' | 'recomendaciones' | 'por_campo' | 'estrategias_reforzamiento'
// cantidad: en agregar/eliminar/sustituir, cuántos elementos; en resumir,
// cuántos deben quedar («deja solo tres») — sin cantidad, resumir acorta la
// redacción y conserva todos los elementos.
export type OperacionAjuste = { tipo: 'agregar' | 'sustituir' | 'ampliar' | 'eliminar' | 'resumir' | 'reformular'; seccion: SeccionAjuste | null; cantidad: number | null; confirmada?: true }
const TIPOS_OPERACION = ['agregar', 'sustituir', 'ampliar', 'eliminar', 'resumir', 'reformular'] as const
const CLAVE_SECCION: Record<SeccionAjuste, keyof SalidaIA> = { sintesis: 'sintesis', fortalezas: 'fortalezas', areas_oportunidad: 'areasOportunidad', recomendaciones: 'recomendaciones', por_campo: 'porCampo', estrategias_reforzamiento: 'estrategiasReforzamiento' }
// Límite técnico por sección (no pedagógico): solo acota cantidades explícitas.
export const MAX_ELEMENTOS_TECNICO = 12
export function operacionValida(x: { tipo?: unknown; seccion?: unknown; cantidad?: unknown } | null | undefined): OperacionAjuste | null {
  if (!x || !(TIPOS_OPERACION as readonly unknown[]).includes(x.tipo)) return null
  const seccion = typeof x.seccion === 'string' && x.seccion in CLAVE_SECCION ? (x.seccion as SeccionAjuste) : null
  // Cantidad entera (también 0 o mayor que el límite técnico): la
  // capacidad real de la sección se comprueba contra la versión vigente
  // (capacidadOperacion), nunca se descarta en silencio.
  const cantidad = typeof x.cantidad === 'number' && Number.isInteger(x.cantidad) && x.cantidad >= 0 && x.cantidad <= 999 ? x.cantidad : null
  return { tipo: x.tipo as OperacionAjuste['tipo'], seccion, cantidad, ...((x as { confirmada?: unknown }).confirmada === true ? { confirmada: true as const } : {}) }
}
const textosDe = (s: SalidaIA, k: keyof SalidaIA): string[] => {
  const v = s[k] as unknown
  const t = (x: { texto?: string; observacion?: string; recomendacion?: string }) => [x.texto, x.observacion, x.recomendacion].filter(Boolean).join(' ')
  return (Array.isArray(v) ? v : v ? [v] : []).map((x) => t(x as never).replace(/\s+/g, ' ').trim())
}
const SECCIONES_LISTA: (keyof SalidaIA)[] = ['fortalezas', 'areasOportunidad', 'recomendaciones', 'porCampo', 'estrategiasReforzamiento']
// Máximo de la sección objetivo cuando se pide agregar una cantidad: la
// cantidad explícita prevalece sobre la preferencia de extensión.
// En un ajuste, ninguna sección se obliga a perder elementos que ya tiene la
// versión vigente (p. ej. 5 recomendaciones con «breve»); la sección donde
// se pide agregar admite además la cantidad solicitada.
export function maximosParaOperacion(anterior: SalidaIA, op: OperacionAjuste | null): Partial<Record<keyof SalidaIA, number>> {
  const m: Partial<Record<keyof SalidaIA, number>> = Object.fromEntries(SECCIONES_LISTA.map((k) => [k, textosDe(anterior, k).length]))
  if (op?.tipo === 'agregar' && op.seccion && op.seccion !== 'sintesis') {
    const k = CLAVE_SECCION[op.seccion]
    m[k] = Math.min(MAX_ELEMENTOS_TECNICO, textosDe(anterior, k).length + (op.cantidad ?? 1))
  }
  return m
}
// Textos normalizados de una versión (para no reexigir lo que se conserva).
export const textosPrevios = (s: SalidaIA) => new Set(SECCIONES_LISTA.flatMap((k) => textosDe(s, k)).map((t) => normalizar(t)))
// Sección que una operación local pide ampliar (para sus límites).
export const seccionAmpliada = (op: OperacionAjuste | null): keyof SalidaIA | undefined => (op?.tipo === 'ampliar' && op.seccion ? CLAVE_SECCION[op.seccion] : undefined)

// Capacidad real de una operación cuantificable sobre la versión vigente:
// null si cabe; si no, lo necesario para aclarar sin llamar al modelo
// (cuántos hay y cuántos se pueden agregar, quitar o cambiar).
export type CapacidadOperacion = { tipo: 'agregar' | 'eliminar' | 'sustituir' | 'resumir'; seccion: SeccionAjuste; existentes: number; disponible: number; pedida: number }
export function capacidadOperacion(anterior: SalidaIA, op: OperacionAjuste | null): CapacidadOperacion | null {
  if (!op || op.cantidad === null || !op.seccion || op.seccion === 'sintesis' || (op.tipo !== 'agregar' && op.tipo !== 'eliminar' && op.tipo !== 'sustituir' && op.tipo !== 'resumir')) return null
  const existentes = textosDe(anterior, CLAVE_SECCION[op.seccion]).length
  const disponible = op.tipo === 'agregar' ? Math.max(0, MAX_ELEMENTOS_TECNICO - existentes) : existentes
  return op.cantidad >= 1 && op.cantidad <= disponible ? null : { tipo: op.tipo, seccion: op.seccion, existentes, disponible, pedida: op.cantidad }
}

// Operaciones locales vs. preferencias globales: una operación sobre UNA
// sección («amplía las fortalezas») no cambia la preferencia global de la
// dimensión que ella misma expresa (extensión al ampliar o resumir;
// registro al reformular), salvo que la instrucción la dirija
// explícitamente a todo el documento («haz toda la ficha más amplia»).
// Las demás preferencias explícitas se conservan («… y haz toda la ficha
// más formal» → registro formal).
const DIMENSION_LOCAL: Partial<Record<OperacionAjuste['tipo'], { clave: keyof PreferenciasRedaccion; palabras: string }>> = {
  ampliar: { clave: 'extension', palabras: 'ampli|extens|larg|detall|breve|cort|resum|concis' },
  resumir: { clave: 'extension', palabras: 'ampli|extens|larg|detall|breve|cort|resum|concis' },
  reformular: { clave: 'registro', palabras: 'formal|sencill|claro|clara|tecnic' },
}
const TODO_DOCUMENTO = '(?:tod[oa]s?\\s+(?:la|el|las|los)?\\s*(?:ficha|reporte|documento|texto|informe)|(?:la\\s+)?(?:ficha|reporte|documento|informe)\\s+(?:complet[oa]|enter[oa])|en\\s+general|todo\\s+el\\s+documento)'
export function preferenciasDeAjuste(preferencias: PreferenciasRedaccion, op: OperacionAjuste | null, instruccion: string | null): PreferenciasRedaccion {
  const local = op?.seccion ? DIMENSION_LOCAL[op.tipo] : undefined
  if (!local || preferencias[local.clave] == null) return preferencias
  const n = normalizar(instruccion ?? '')
  // Global explícita: «todo el documento» y la palabra de esa dimensión en la misma cláusula.
  const global = n.split(/[,;.]|\by\b/).some((clausula) => new RegExp(TODO_DOCUMENTO).test(clausula) && new RegExp(local.palabras).test(clausula))
  if (global) return preferencias
  const resto = { ...preferencias }
  delete resto[local.clave]
  return resto
}
// Conservación del contenido (criterio reutilizable): resumir, ampliar,
// reformular, las preferencias de extensión y una instrucción general sin
// operación cambian la REDACCIÓN, nunca cuántos elementos hay. Solo una
// operación explícita de cantidad (agregar, eliminar, sustituir o «deja
// solo N») cambia ese número.
// Devuelve, por sección, cómo puede variar su cantidad en este ajuste.
type ReglaCantidad = 'igual' | 'no_menos' | 'libre'
export function reglaCantidad(op: OperacionAjuste | null, seccion: keyof SalidaIA): ReglaCantidad {
  const k = op?.seccion ? CLAVE_SECCION[op.seccion] : null
  if (k && k !== seccion) return 'igual'
  if (op && (op.tipo === 'agregar' || op.tipo === 'eliminar' || op.tipo === 'sustituir' || (op.tipo === 'resumir' && op.cantidad !== null))) return k ? 'libre' : op.tipo === 'agregar' ? 'no_menos' : 'libre'
  return 'igual'
}
// noConservables (solo al reformular): por sección, elementos de la versión
// anterior que ya no tienen sustento (elementosNoConservables). Su cantidad
// puede bajar hasta en ese número; nunca subir ni bajar más.
export function verificarOperacion(anterior: SalidaIA, salida: SalidaIA, op: OperacionAjuste | null, noConservables?: Partial<Record<keyof SalidaIA, number>>): ErrorValidacion[] {
  const errores: ErrorValidacion[] = []
  const k = op?.seccion ? CLAVE_SECCION[op.seccion] : null
  const rango = (sec: keyof SalidaIA, antes: number) => (op?.tipo === 'reformular' ? noConservables?.[sec] ?? 0 : 0) > 0 ? [antes - noConservables![sec]!, antes] as const : null
  const fueraDeRango = (sec: keyof SalidaIA, antes: number, despues: number): ErrorValidacion | null => {
    const r = rango(sec, antes)
    if (!r) return despues !== antes ? { ruta: sec, motivo: `conserva exactamente sus ${antes} elementos: se pidió cambiar la redacción, no la cantidad` } : null
    return despues < r[0] || despues > r[1] ? { ruta: sec, motivo: `debe conservar entre ${r[0]} y ${r[1]} elementos: solo pueden retirarse los que ya no tienen sustento` } : null
  }
  for (const sec of SECCIONES_LISTA) {
    if (sec === k) continue
    const antes = textosDe(anterior, sec).length, despues = textosDe(salida, sec).length
    const regla = reglaCantidad(op, sec)
    if (regla === 'no_menos' && despues < antes) errores.push({ ruta: sec, motivo: `conserva sus ${antes} elementos: no se pidió quitar ninguno` })
    if (regla === 'igual' && !k) { const e = fueraDeRango(sec, antes, despues); if (e) errores.push(e) }
  }
  if (!op) return errores
  // Secciones no pedidas: intactas (la síntesis puede ajustarse por coherencia).
  if (k) for (const otra of SECCIONES_LISTA) {
    if (otra !== k && JSON.stringify(textosDe(anterior, otra)) !== JSON.stringify(textosDe(salida, otra))) errores.push({ ruta: otra, motivo: 'cambió una sección que no se pidió modificar; cópiala sin cambios' })
  }
  if (!k) return errores
  const antes = textosDe(anterior, k), despues = textosDe(salida, k)
  const largo = (xs: string[]) => xs.join(' ').length
  const conservados = antes.every((t) => despues.includes(t))
  if (op.tipo === 'agregar') {
    if (op.cantidad ? despues.length !== antes.length + op.cantidad : despues.length <= antes.length) errores.push({ ruta: k, motivo: `debe tener ${op.cantidad ? antes.length + op.cantidad : `más de ${antes.length}`} elementos: se pidió agregar${op.cantidad ? ` ${op.cantidad}` : ''}` })
    if (!conservados) errores.push({ ruta: k, motivo: 'al agregar se deben conservar textualmente los elementos anteriores' })
  } else if (op.tipo === 'eliminar') {
    if (op.cantidad ? despues.length !== antes.length - op.cantidad : despues.length >= antes.length) errores.push({ ruta: k, motivo: `debe tener ${op.cantidad ? Math.max(0, antes.length - op.cantidad) : `menos de ${antes.length}`} elementos: se pidió eliminar` })
    if (!despues.every((t) => antes.includes(t))) errores.push({ ruta: k, motivo: 'al eliminar se deben conservar textualmente los demás elementos' })
  } else if (op.tipo === 'sustituir') {
    const cambiados = despues.filter((t) => !antes.includes(t)).length
    if (despues.length !== antes.length || cambiados < 1 || cambiados > (op.cantidad ?? antes.length)) errores.push({ ruta: k, motivo: `al sustituir se cambian solo ${op.cantidad ?? 'los'} elementos indicados y se conserva la cantidad` })
  } else if (op.tipo === 'ampliar') {
    if (largo(despues) <= largo(antes)) errores.push({ ruta: k, motivo: 'se pidió ampliar y el contenido no creció' })
    if (despues.length !== antes.length) errores.push({ ruta: k, motivo: `al ampliar se desarrolla la redacción y se conservan exactamente sus ${antes.length} elementos` })
  } else if (op.tipo === 'resumir' && op.cantidad !== null) {
    if (despues.length !== op.cantidad) errores.push({ ruta: k, motivo: `debe quedar con exactamente ${op.cantidad} elementos: se pidió dejar ${op.cantidad}` })
  } else if (op.tipo === 'resumir') {
    if (largo(despues) >= largo(antes)) errores.push({ ruta: k, motivo: 'se pidió resumir y el contenido no se redujo' })
    if (despues.length !== antes.length) errores.push({ ruta: k, motivo: `al resumir se acorta la redacción y se conservan sus ${antes.length} elementos` })
  } else if (op.tipo === 'reformular') {
    if (JSON.stringify(antes) === JSON.stringify(despues)) errores.push({ ruta: k, motivo: 'se pidió reformular y el texto no cambió' })
    const r = rango(k, antes.length)
    if (r ? despues.length < r[0] || despues.length > r[1] : despues.length !== antes.length) errores.push({ ruta: k, motivo: r ? `debe conservar entre ${r[0]} y ${r[1]} elementos: solo pueden retirarse los que ya no tienen sustento` : `al reformular se conservan sus ${antes.length} elementos` })
  }
  return errores
}
