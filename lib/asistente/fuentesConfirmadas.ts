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
  | FuenteOficialExterna
  | FuenteOpcionesNormativas

// Consulta normativa fundamentada (3B-3b): referencia a la evidencia usada
// de la memoria normativa central. No depende de un grupo: la versión
// EXACTA referida, la vigente al consultar, la entrega de origen y las
// unidades usadas. El servidor la vuelve a verificar contra la base.
// titulo y url: metadata verificada del servidor (nunca del modelo).
export type FuenteNormativa = { tipo: 'normativa'; novedadId: string | null; documentoId: string | null; versionId: string; versionVigenteId: string | null; entregaId: string | null; claves: string[]; consultadoEn: string; titulo?: string; url?: string }
// Fuente oficial externa confirmada por la búsqueda oficial del turno
// (resultado real de la herramienta, dominio oficial), nunca escrita por el modelo.
export type FuenteOficialExterna = { tipo: 'oficial_externa'; titulo: string; url: string; consultadoEn: string }
// Alternativas de una aclaración (respuesta determinista ante una referencia
// ambigua): referente persistente para «el segundo», etc. Sin enlace: aún no
// hay documento elegido.
// consulta: la pregunta que originó las alternativas (texto del docente),
// para responder «el segundo» con la misma intención.
export type FuenteOpcionesNormativas = { tipo: 'normativa_opciones'; opciones: { novedadId: string | null; documentoId: string | null; versionId: string }[]; consultadoEn: string; consulta?: string }

// Las fuentes de módulo (datos del grupo) se reconstruyen con herramientas
// de módulo; la normativa y las externas, nunca por ese camino.
export type FuenteDeModulo = Exclude<FuenteConfirmada, FuenteNormativa | FuenteOficialExterna | FuenteOpcionesNormativas>
export const esFuenteDeModulo = (f: FuenteConfirmada): f is FuenteDeModulo => f.tipo !== 'normativa' && f.tipo !== 'oficial_externa' && f.tipo !== 'normativa_opciones'

// Enlaces verificados: solo https; las externas, solo dominios oficiales.
const enlaceSeguro = (v: unknown): v is string => { if (typeof v !== 'string' || v.length > 600) return false; try { return new URL(v).protocol === 'https:' } catch { return false } }
export const esDominioOficial = (url: string) => { try { const h = new URL(url).hostname.toLowerCase(); return h === 'gob.mx' || h.endsWith('.gob.mx') } catch { return false } }
const tituloSeguro = (v: unknown): v is string => typeof v === 'string' && !!v.trim() && v.length <= 400
export function leerFuenteOficialExterna(v: unknown): FuenteOficialExterna | null {
  if (!v || typeof v !== 'object') return null
  const f = v as Record<string, unknown>
  if (f.tipo !== 'oficial_externa' || !tituloSeguro(f.titulo) || !enlaceSeguro(f.url) || !esDominioOficial(f.url) || typeof f.consultadoEn !== 'string' || Number.isNaN(Date.parse(f.consultadoEn))) return null
  return { tipo: 'oficial_externa', titulo: f.titulo.trim(), url: f.url, consultadoEn: f.consultadoEn }
}
export function leerFuenteOpciones(v: unknown): FuenteOpcionesNormativas | null {
  if (!v || typeof v !== 'object') return null
  const f = v as Record<string, unknown>
  if (f.tipo !== 'normativa_opciones' || !Array.isArray(f.opciones) || !f.opciones.length || f.opciones.length > 10 || typeof f.consultadoEn !== 'string' || Number.isNaN(Date.parse(f.consultadoEn))) return null
  const opciones = f.opciones.map((o) => { const x = (o ?? {}) as Record<string, unknown>; return typeof x.versionId === 'string' && UUID.test(x.versionId) && opcional(x.novedadId, UUID) && opcional(x.documentoId, UUID) ? { novedadId: x.novedadId as string | null, documentoId: x.documentoId as string | null, versionId: x.versionId } : null })
  if (!opciones.every(Boolean)) return null
  const consulta = typeof f.consulta === 'string' && f.consulta.trim() ? f.consulta.trim().slice(0, 300) : undefined
  return { tipo: 'normativa_opciones', opciones: opciones as FuenteOpcionesNormativas['opciones'], consultadoEn: f.consultadoEn, ...(consulta ? { consulta } : {}) }
}
// Enlaces que escribió el modelo: solo quedan clicables los verificados del
// turno; los demás pasan a texto (sin URL inventada clicable).
export function desenlazarNoVerificadas(texto: string, verificadas: Set<string>): string {
  return texto
    .replace(/\[([^\]\n]+)\]\((https?:\/\/[^)\s]+)\)/g, (todo, etiqueta: string, url: string) => verificadas.has(url) ? todo : etiqueta)
    .replace(/(^|[^\w(\[/=])(https?:\/\/[^\s)<>\]]+)/g, (todo, antes: string, url: string) => {
      if (verificadas.has(url)) return todo
      try { return `${antes}${new URL(url).hostname.replace(/^www\./, '')}` } catch { return antes }
    })
    .replace(/(^|[^\w/.])www\.([a-z0-9-]+(?:\.[a-z0-9-]+)+)/gi, '$1$2')
}

// Bloques de fuentes que escribe el modelo («Fuentes consultadas:» y su
// lista, «Fuente: …»): las fuentes verificadas se muestran aparte, como
// enlaces; el texto no las repite como nombres sueltos.
const ENCABEZADO_FUENTES = /^\W*(?:fuentes?(?:\s+(?:consultadas|oficiales|utilizadas|de consulta|verificadas))?|referencias(?:\s+consultadas)?|bibliograf[ií]a)\s*:?\W*$/i
const LINEA_FUENTE_SUELTA = /^\W*(?:fuentes?(?:\s+(?:consultadas|oficiales|utilizadas))?|referencias?)\s*:\s*\S/i
const ELEMENTO_LISTA = /^\s*(?:[-*•]|\d{1,2}[.)])\s+/
export function quitarBloqueFuentes(texto: string): string {
  const lineas = texto.split('\n')
  const r: string[] = []
  for (let i = 0; i < lineas.length; i++) {
    const l = lineas[i]
    if (ENCABEZADO_FUENTES.test(l.trim()) && l.trim()) {
      let j = i + 1
      while (j < lineas.length && (ELEMENTO_LISTA.test(lineas[j]) || (!lineas[j].trim() && j + 1 < lineas.length && ELEMENTO_LISTA.test(lineas[j + 1])))) j++
      if (j > i + 1 || i === lineas.length - 1) { i = j - 1; continue }
    }
    if (LINEA_FUENTE_SUELTA.test(l.trim())) continue
    r.push(l)
  }
  // Sin separadores ni líneas vacías sobrantes al final.
  while (r.length && (!r.at(-1)!.trim() || /^\s*(?:-{3,}|\*{3,}|_{3,})\s*$/.test(r.at(-1)!))) r.pop()
  return r.join('\n')
}

// Fuentes con enlace verificado de un mensaje (para presentarlas).
export function fuentesConEnlace(fuentes: FuenteConfirmada[] | undefined): { titulo: string; url: string }[] {
  const vistos = new Set<string>()
  return (fuentes ?? []).flatMap((f) => (f.tipo === 'normativa' && f.url && f.titulo) || f.tipo === 'oficial_externa' ? [{ titulo: f.titulo!, url: f.url! }] : [])
    .filter((x) => enlaceSeguro(x.url) && !vistos.has(x.url) && !!vistos.add(x.url))
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/
const ENTREGA = /^novedades-[a-z0-9]{6,40}$/
const opcional = (v: unknown, r: RegExp) => v === null || (typeof v === 'string' && r.test(v))
export function leerFuenteNormativa(v: unknown): FuenteNormativa | null {
  if (!v || typeof v !== 'object') return null
  const f = v as Record<string, unknown>
  if (f.tipo !== 'normativa' || typeof f.versionId !== 'string' || !UUID.test(f.versionId) || !opcional(f.novedadId, UUID) || !opcional(f.documentoId, UUID)
    || !opcional(f.versionVigenteId, UUID) || !opcional(f.entregaId, ENTREGA) || !Array.isArray(f.claves) || f.claves.length > 50
    || !f.claves.every((c) => typeof c === 'string' && /^(A\d{1,3}|U\d{1,4})$/.test(c)) || typeof f.consultadoEn !== 'string' || Number.isNaN(Date.parse(f.consultadoEn))
    || (f.url !== undefined && !enlaceSeguro(f.url)) || (f.titulo !== undefined && !tituloSeguro(f.titulo))) return null
  return { tipo: 'normativa', novedadId: f.novedadId as string | null, documentoId: f.documentoId as string | null, versionId: f.versionId, versionVigenteId: f.versionVigenteId as string | null, entregaId: f.entregaId as string | null, claves: f.claves as string[], consultadoEn: f.consultadoEn, ...(f.url && f.titulo ? { url: f.url as string, titulo: (f.titulo as string).trim() } : {}) }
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
  if (f.tipo === 'oficial_externa') return leerFuenteOficialExterna(f)
  if (f.tipo === 'normativa_opciones') return leerFuenteOpciones(f)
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
  return valor.slice(0, 8).map(leerFuenteConfirmada).filter((f): f is FuenteConfirmada => f !== null)
}

// Respaldo determinista para «conversacion_general»: el mensaje se refiere
// a lo que se acaba de decir («¿por qué?», «dímelo», «dime más», «con eso»,
// «¿cuál me sugieres?», «para practicarlo»). Solo se consulta si el último mensaje del
// asistente tiene procedencia confirmada.
const REFERENCIA_ANTERIOR = /\b(esos?|esas?|eso|esto|estos|estas|lo anterior|anterior|por qu[eé]|d[ií]melo|d[ií]me m[aá]s|expl[ií]camelo|cu[aá]l(es)? me (sugieres|recomiendas)|qu[eé] hago con)\b|\b\w+(melo|mela|melos|selo|sela)\b|\b(practicar|trabajar|reforzar|repasar|atender)(lo|la|los|las)\b/i
export function seRefiereAlTurnoAnterior(mensaje: string): boolean {
  return REFERENCIA_ANTERIOR.test(mensaje)
}
