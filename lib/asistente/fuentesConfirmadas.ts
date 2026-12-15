// lib/asistente/fuentesConfirmadas.ts
//
// Procedencia de una respuesta del Chat construida con datos canónicos
// recuperados por una herramienta de módulo. Es metadata del mensaje
// (mensajes_chat.contenido.fuentesConfirmadas), nunca texto visible ni
// fuente de verdad: guarda REFERENCIAS a los registros, no los hechos. En
// el turno siguiente el servidor vuelve a cargar esa misma evidencia por
// esas referencias, con la sesión del docente (RLS), el grupo activo y sus
// validaciones; un referente del cliente nunca autoriza nada por sí solo.
//
// Solo fuentes con identidad suficiente para reconstruir exactamente lo
// que se usó:
//   - resultados de evaluación: proyecto + confirmado_en (los resultados
//     de un proyecto confirmado no cambian; si cambiara su confirmación, la
//     evidencia ya no es la misma y se dice);
//   - incidencias y necesidades de apoyo: id de cada registro.
// La asistencia NO está aquí: se actualiza en el mismo registro
// (upsert por inscripción y fecha, sin versión), así que no hay forma de
// reconstruir lo que se mostró antes sin guardar un snapshot.

export type RefProyecto = { id: string; confirmadoEn: string }
export type FiltroReferido = { periodoId?: string; campoFormativo?: string; proyectoId?: string }

export type FuenteConfirmada =
  | { tipo: 'resultados_grupo'; grupoId: string; cicloId: string; filtro: FiltroReferido; proyectos: RefProyecto[]; consultadoEn: string }
  | { tipo: 'resultados_alumno'; grupoId: string; cicloId: string; alumnoId: string; nombre: string; filtro: FiltroReferido; proyectos: RefProyecto[]; consultadoEn: string }
  | { tipo: 'apoyo'; grupoId: string; cicloId: string | null; necesidades: string[]; proyectos: RefProyecto[]; consultadoEn: string }
  | { tipo: 'incidencias_alumno'; grupoId: string; alumnoId: string; nombre: string; incidencias: string[]; consultadoEn: string }
  | FuenteNormativa

// Consulta normativa fundamentada (3B-3b): referencia a la evidencia usada
// de la memoria normativa central. No depende de un grupo: la versión
// EXACTA referida, la vigente al consultar, la entrega de origen y las
// unidades usadas. El servidor la vuelve a verificar contra la base.
export type FuenteNormativa = { tipo: 'normativa'; novedadId: string | null; documentoId: string | null; versionId: string; versionVigenteId: string | null; entregaId: string | null; claves: string[]; consultadoEn: string }

// Las fuentes de módulo (datos del grupo) se reconstruyen con herramientas
// de módulo; la normativa, con la memoria central.
export type FuenteDeModulo = Exclude<FuenteConfirmada, FuenteNormativa>
export const esFuenteDeModulo = (f: FuenteConfirmada): f is FuenteDeModulo => f.tipo !== 'normativa'

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/
const ENTREGA = /^novedades-[a-z0-9]{6,40}$/
const opcional = (v: unknown, r: RegExp) => v === null || (typeof v === 'string' && r.test(v))
export function leerFuenteNormativa(v: unknown): FuenteNormativa | null {
  if (!v || typeof v !== 'object') return null
  const f = v as Record<string, unknown>
  if (f.tipo !== 'normativa' || typeof f.versionId !== 'string' || !UUID.test(f.versionId) || !opcional(f.novedadId, UUID) || !opcional(f.documentoId, UUID)
    || !opcional(f.versionVigenteId, UUID) || !opcional(f.entregaId, ENTREGA) || !Array.isArray(f.claves) || f.claves.length > 50
    || !f.claves.every((c) => typeof c === 'string' && /^(A\d{1,3}|U\d{1,4})$/.test(c)) || typeof f.consultadoEn !== 'string' || Number.isNaN(Date.parse(f.consultadoEn))) return null
  return { tipo: 'normativa', novedadId: f.novedadId as string | null, documentoId: f.documentoId as string | null, versionId: f.versionId, versionVigenteId: f.versionVigenteId as string | null, entregaId: f.entregaId as string | null, claves: f.claves as string[], consultadoEn: f.consultadoEn }
}

const MAX_REFERENCIAS = 100
const ID = /^[A-Za-z0-9_-]{1,64}$/
const esId = (v: unknown): v is string => typeof v === 'string' && ID.test(v)
const esFecha = (v: unknown): v is string => typeof v === 'string' && v.length <= 40 && !Number.isNaN(Date.parse(v))
const esTextoCorto = (v: unknown): v is string => typeof v === 'string' && v.length <= 200
const listaIds = (v: unknown): string[] | null => (Array.isArray(v) && v.length <= MAX_REFERENCIAS && v.every(esId) ? [...v] : null)
const listaProyectos = (v: unknown): RefProyecto[] | null => {
  if (!Array.isArray(v) || v.length > MAX_REFERENCIAS) return null
  const r: RefProyecto[] = []
  for (const p of v) {
    if (!p || typeof p !== 'object' || !esId((p as RefProyecto).id) || !esFecha((p as RefProyecto).confirmadoEn)) return null
    r.push({ id: (p as RefProyecto).id, confirmadoEn: (p as RefProyecto).confirmadoEn })
  }
  return r
}
const filtroReferido = (v: unknown): FiltroReferido | null => {
  if (v === undefined || v === null) return {}
  if (typeof v !== 'object') return null
  const f = v as Record<string, unknown>
  const r: FiltroReferido = {}
  if (f.periodoId !== undefined) { if (!esId(f.periodoId)) return null; r.periodoId = f.periodoId }
  if (f.campoFormativo !== undefined) { if (!esTextoCorto(f.campoFormativo)) return null; r.campoFormativo = f.campoFormativo }
  if (f.proyectoId !== undefined) { if (!esId(f.proyectoId)) return null; r.proyectoId = f.proyectoId }
  return r
}

// Forma estricta: cualquier campo inválido descarta el referente completo
// (nunca se «repara»). Viene del cliente: solo se usa como referencia.
export function leerFuenteConfirmada(valor: unknown): FuenteConfirmada | null {
  if (!valor || typeof valor !== 'object') return null
  const f = valor as Record<string, unknown>
  if (f.tipo === 'normativa') return leerFuenteNormativa(f)
  if (!esId(f.grupoId) || !esFecha(f.consultadoEn)) return null
  const base = { grupoId: f.grupoId, consultadoEn: f.consultadoEn }
  if (f.tipo === 'resultados_grupo' || f.tipo === 'resultados_alumno') {
    const proyectos = listaProyectos(f.proyectos)
    const filtro = filtroReferido(f.filtro)
    if (!proyectos || !filtro || !esId(f.cicloId)) return null
    if (f.tipo === 'resultados_grupo') return { tipo: 'resultados_grupo', ...base, cicloId: f.cicloId, filtro, proyectos }
    if (!esId(f.alumnoId) || !esTextoCorto(f.nombre)) return null
    return { tipo: 'resultados_alumno', ...base, cicloId: f.cicloId, alumnoId: f.alumnoId, nombre: f.nombre, filtro, proyectos }
  }
  if (f.tipo === 'apoyo') {
    const proyectos = listaProyectos(f.proyectos)
    const necesidades = listaIds(f.necesidades)
    if (!proyectos || !necesidades || !(f.cicloId === null || esId(f.cicloId))) return null
    return { tipo: 'apoyo', ...base, cicloId: f.cicloId as string | null, necesidades, proyectos }
  }
  if (f.tipo === 'incidencias_alumno') {
    const incidencias = listaIds(f.incidencias)
    if (!incidencias || !esId(f.alumnoId) || !esTextoCorto(f.nombre)) return null
    return { tipo: 'incidencias_alumno', ...base, alumnoId: f.alumnoId, nombre: f.nombre, incidencias }
  }
  return null
}

export function leerFuentesConfirmadas(valor: unknown): FuenteConfirmada[] {
  if (!Array.isArray(valor)) return []
  return valor.slice(0, 4).map(leerFuenteConfirmada).filter((f): f is FuenteConfirmada => f !== null)
}

// Respaldo determinista para «conversacion_general»: el mensaje se refiere
// a lo que se acaba de decir («¿por qué?», «dímelo», «dime más», «con eso»,
// «¿cuál me sugieres?», «para practicarlo»). Solo se consulta si el último mensaje del
// asistente tiene procedencia confirmada.
const REFERENCIA_ANTERIOR = /\b(esos?|esas?|eso|esto|estos|estas|lo anterior|anterior|por qu[eé]|d[ií]melo|d[ií]me m[aá]s|expl[ií]camelo|cu[aá]l(es)? me (sugieres|recomiendas)|qu[eé] hago con)\b|\b\w+(melo|mela|melos|selo|sela)\b|\b(practicar|trabajar|reforzar|repasar|atender)(lo|la|los|las)\b/i
export function seRefiereAlTurnoAnterior(mensaje: string): boolean {
  return REFERENCIA_ANTERIOR.test(mensaje)
}
