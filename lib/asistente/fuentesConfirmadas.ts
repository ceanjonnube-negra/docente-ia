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

import { tituloCanonicoDeUrl } from '../vigilancia/referencias/catalogo'

export type RefProyecto = { id: string; confirmadoEn: string }
export type FiltroReferido = { periodoId?: string; campoFormativo?: string; proyectoId?: string }

export type FuenteConfirmada =
  | { tipo: 'resultados_grupo'; grupoId: string; cicloId: string; filtro: FiltroReferido; proyectos: RefProyecto[]; consultadoEn: string }
  | { tipo: 'resultados_alumno'; grupoId: string; cicloId: string; alumnoId: string; nombre: string; filtro: FiltroReferido; proyectos: RefProyecto[]; consultadoEn: string }
  | { tipo: 'apoyo'; grupoId: string; cicloId: string | null; necesidades: string[]; proyectos: RefProyecto[]; consultadoEn: string }
  | { tipo: 'incidencias_alumno'; grupoId: string; alumnoId: string; nombre: string; incidencias: string[]; consultadoEn: string }
  // Asistencia de un periodo (lib/asistencia): referencia del periodo y de lo
  // consultado, para continuar la conversación («¿y el mes pasado?»).
  | { tipo: 'asistencia'; grupoId: string; alumnoId: string | null; nombre: string | null; periodo: PeriodoReferido; consulta: ConsultaReferida; consultadoEn: string }
  | FuenteNormativa
  | FuenteOficialExterna
  | FuenteOpcionesNormativas
  | FuenteReferenciaOficial
  | FuenteAcervo

// Acervo educativo (F2): fragmento de un documento verificado del acervo que
// la respuesta citó y cuya cita pasó las comprobaciones deterministas
// (lib/acervo/citas.ts). titulo, url (con #page=N) y nota (página y
// edición) son metadata del servidor, nunca del modelo.
// heredada: verificada en la versión anterior del MISMO documento y conservada
// porque su contenido sigue intacto (no se volvió a citar en esta edición).
// anclas: huellas de los renglones del contenido DEFINITIVO que esta fuente
// respalda (citas aceptadas por el verificador; lib/acervo/anclas.ts). Solo
// las calcula el servidor; el cliente las conserva tal cual. Sin el campo: una
// fuente histórica (política de herencia de siempre); vacío: una fuente nueva
// sin ancla válida (no se hereda).
export type FuenteAcervo = { tipo: 'acervo'; identidad: string; autoridad: 'curricular' | 'factual'; titulo: string; url: string; pagina: number | null; ciclo: string | null; edicionAnterior: boolean; nota: string | null; consultadoEn: string; heredada?: true; anclas?: string[] } & RespaldoDeDatos

// Consulta normativa fundamentada (3B-3b): referencia a la evidencia usada
// de la memoria normativa central. No depende de un grupo: la versión
// EXACTA referida, la vigente al consultar, la entrega de origen y las
// unidades usadas. El servidor la vuelve a verificar contra la base.
// titulo y url: metadata verificada del servidor (nunca del modelo).
export type PeriodoReferido = { tipo: 'dia' | 'semana' | 'mes' | 'trimestre' | 'ciclo' | 'rango'; desde: string | null; hasta: string; etiqueta: string }
export type ConsultaReferida = { categoria: 'faltas' | 'retardos' | 'presentes' | 'total' | null; nivel: 'cantidad' | 'nombres' | 'resumen' | 'completo' | null; ranking: boolean }
export type FuenteNormativa = { tipo: 'normativa'; novedadId: string | null; documentoId: string | null; versionId: string; versionVigenteId: string | null; entregaId: string | null; claves: string[]; consultadoEn: string; titulo?: string; url?: string }
// Fuente oficial externa confirmada por la búsqueda oficial del turno
// (resultado real de la herramienta, dominio oficial), nunca escrita por el modelo.
// heredada / anclas: mismo contrato de evidencia que FuenteAcervo (lib/acervo/anclas.ts).
// respaldo «datos»: un dato concreto del contenido (cifra, fecha…) aparece en la
// misma oración de la fuente (coincidencia TEXTUAL comprobada, nunca validación
// científica ni garantía del material completo; una coincidencia de vocabulario
// no cuenta). anclasConDato: SOLO las anclas cuyo renglón tiene ese dato (las
// demás anclas son referencia consultada); datosEn: sus reactivos en el texto
// vigente. Sin estos dos campos (fuentes históricas): un dato sin ubicar.
export type RespaldoDeDatos = { respaldo?: 'datos'; anclasConDato?: string[]; datosEn?: number[] }
export type FuenteOficialExterna = { tipo: 'oficial_externa'; titulo: string; url: string; consultadoEn: string; heredada?: true; anclas?: string[] } & RespaldoDeDatos
// Documento oficial de REFERENCIA (catálogo verificado, lib/vigilancia/
// referencias). consultada=true: sus fragmentos (unidades) se recuperaron
// antes de generar y respaldan la respuesta; false: solo se identificó por su
// nombre oficial en la respuesta (no es fundamento confirmado). Título, URL,
// vigencia y sucesor: metadata verificada del servidor, nunca del modelo.
export type FuenteReferenciaOficial = { tipo: 'referencia_oficial'; documentoId: string; versionId: string; titulo: string; url: string; vigencia: 'vigente' | 'en_uso' | 'modificada' | 'derogada' | 'desconocida' | 'por_entrar_en_vigor'; consultada: boolean; unidades: string[]; sucesor: { titulo: string; url: string } | null; consultadoEn: string }
// Alternativas de una aclaración (respuesta determinista ante una referencia
// ambigua): referente persistente para «el segundo», etc. Sin enlace: aún no
// hay documento elegido.
// consulta: la pregunta que originó las alternativas (texto del docente),
// para responder «el segundo» con la misma intención.
export type FuenteOpcionesNormativas = { tipo: 'normativa_opciones'; opciones: { novedadId: string | null; documentoId: string | null; versionId: string }[]; consultadoEn: string; consulta?: string }

// Las fuentes de módulo (datos del grupo) se reconstruyen con herramientas
// de módulo; la normativa y las externas, nunca por ese camino.
export type FuenteDeModulo = Exclude<FuenteConfirmada, FuenteNormativa | FuenteOficialExterna | FuenteOpcionesNormativas | FuenteReferenciaOficial | FuenteAcervo>
export const esFuenteDeModulo = (f: FuenteConfirmada): f is FuenteDeModulo => f.tipo !== 'normativa' && f.tipo !== 'oficial_externa' && f.tipo !== 'normativa_opciones' && f.tipo !== 'referencia_oficial' && f.tipo !== 'acervo'

// Enlaces verificados: solo https; las externas, solo dominios oficiales.
const enlaceSeguro = (v: unknown): v is string => { if (typeof v !== 'string' || v.length > 600) return false; try { return new URL(v).protocol === 'https:' } catch { return false } }
export const esDominioOficial = (url: string) => { try { const h = new URL(url).hostname.toLowerCase(); return h === 'gob.mx' || h.endsWith('.gob.mx') } catch { return false } }
const esUuid = (v: unknown): v is string => typeof v === 'string' && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/.test(v)
const tituloSeguro = (v: unknown): v is string => typeof v === 'string' && !!v.trim() && v.length <= 400
export function leerFuenteOficialExterna(v: unknown): FuenteOficialExterna | null {
  if (!v || typeof v !== 'object') return null
  const f = v as Record<string, unknown>
  if (f.tipo !== 'oficial_externa' || !tituloSeguro(f.titulo) || !enlaceSeguro(f.url) || !esDominioOficial(f.url) || typeof f.consultadoEn !== 'string' || Number.isNaN(Date.parse(f.consultadoEn))) return null
  return { tipo: 'oficial_externa', titulo: f.titulo.trim(), url: f.url, consultadoEn: f.consultadoEn, ...(f.heredada === true ? { heredada: true as const } : {}), ...(f.anclas !== undefined ? { anclas: anclasLeidas(f.anclas) } : {}), ...respaldoLeido(f) }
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

// Bloques de fuentes que escribe el modelo («Fuente:», «Fuentes:», «Fuente
// oficial:», «Fuentes consultadas:», «Referencias:», «Bibliografía:», con o
// sin Markdown, seguidos de viñetas o de prosa, o en una sola línea): las
// fuentes verificadas se presentan aparte (FuentesVerificadas); el texto no
// las repite ni atribuye fuentes que el servidor no verificó. Un solo
// mecanismo, línea por línea, para el streaming y para el texto final: lo
// que se transmite es lo que se guarda y lo que se ve al recargar. Solo se
// quitan bloques encabezados; las referencias jurídicas dentro de la
// explicación («conforme al artículo 27…») no se tocan.
const NOMBRE_FUENTES = String.raw`(?:fuentes?(?:\s+(?:oficial(?:es)?|consultadas?|utilizadas?|de consulta|verificadas?|de (?:la )?informaci[oó]n))?|referencias?(?:\s+(?:consultadas|oficiales|bibliogr[aá]ficas))?|bibliograf[ií]a)`
const ENCABEZADO_FUENTES = new RegExp(String.raw`^[^\p{L}\p{N}]*${NOMBRE_FUENTES}[\s*_]*:?[\s*_]*$`, 'iu')
const LINEA_FUENTE_SUELTA = new RegExp(String.raw`^[^\p{L}\p{N}]*${NOMBRE_FUENTES}[\s*_]*:[\s*_]*\S`, 'iu')
const ELEMENTO_LISTA = /^\s*(?:[-*•]|\d{1,2}[.)])\s+/
const SEPARADOR = /^\s*(?:-{3,}|\*{3,}|_{3,})\s*$/
// Prosa que, después de una línea en blanco, todavía es parte del bloque.
const PARECE_CITA = /\b(?:DOF|Diario Oficial|Peri[oó]dico Oficial|Gaceta|C[aá]mara de Diputados|Congreso|SEP|Secretar[ií]a|[uú]ltima reforma|versi[oó]n vigente|consultad[oa])\b|gob\.mx|https?:\/\/|www\./i
const INICIOS_ENCABEZADO = ['fuente', 'referencia', 'bibliografia']
const letrasDe = (s: string) => s.replace(/^[^\p{L}\p{N}]+/u, '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase()
export class FiltroBloqueFuentes {
  // Parte aún no transmitida de la línea en curso; si ya se decidió que la
  // línea no es de fuentes, el resto se transmite directo.
  private linea = ''
  private pasante = false
  // Dentro de un bloque: 'inicio' (tras el encabezado), 'lista' o 'prosa'.
  private bloque: null | 'inicio' | 'lista' | 'prosa' = null
  private blancosEnBloque = 0
  // Líneas en blanco y separadores pendientes: se transmiten solo si sigue contenido.
  private retenidas: string[] = []
  agregar(delta: string): string {
    let salida = ''
    for (const parte of delta.split(/(\n)/)) {
      if (parte === '\n') { salida += this.finDeLinea(); continue }
      if (!parte) continue
      if (this.pasante) { salida += parte; continue }
      this.linea += parte
      salida += this.decidirParcial()
    }
    return salida
  }
  cerrar(): string {
    if (this.pasante) { this.pasante = false; return '' }
    const l = this.linea
    this.linea = ''
    const salida = l ? this.lineaCompleta(l, false) : ''
    this.retenidas = []
    return salida
  }
  // Una línea incompleta se retiene solo mientras pueda ser el inicio de un
  // encabezado de fuentes (o esté en blanco o sea un separador).
  private decidirParcial(): string {
    if (this.bloque) return ''
    const letras = letrasDe(this.linea)
    if (!letras.trim() || INICIOS_ENCABEZADO.some((p) => p.startsWith(letras) || letras.startsWith(p))) return ''
    this.pasante = true
    const salida = this.soltarRetenidas() + this.linea
    this.linea = ''
    return salida
  }
  // (Como máximo una línea en blanco seguida: un bloque quitado no deja hueco.)
  private soltarRetenidas(): string {
    const r = this.retenidas.filter((x, i, a) => x.trim() || !i || a[i - 1].trim()).map((x) => `${x}\n`).join('')
    this.retenidas = []
    return r
  }
  private finDeLinea(): string {
    if (this.pasante) { this.pasante = false; return '\n' }
    const l = this.linea
    this.linea = ''
    return this.lineaCompleta(l, true)
  }
  private lineaCompleta(l: string, conSalto: boolean): string {
    if (this.bloque) {
      if (!l.trim()) { if (this.bloque === 'inicio') this.blancosEnBloque++; else this.bloque = null; this.retenidas.push(''); return '' }
      if (this.bloque === 'inicio') {
        if (ELEMENTO_LISTA.test(l)) { this.bloque = 'lista'; return '' }
        if (!this.blancosEnBloque || PARECE_CITA.test(l)) { this.bloque = 'prosa'; return '' }
        this.bloque = null
      } else if (this.bloque === 'lista') {
        if (ELEMENTO_LISTA.test(l) || /^\s{2,}\S/.test(l)) return ''
        this.bloque = null
      } else return ''
    }
    if (!l.trim() || SEPARADOR.test(l)) { this.retenidas.push(l); return '' }
    if (ENCABEZADO_FUENTES.test(l.trim())) {
      this.retenidas = this.retenidas.filter((x) => !x.trim())
      this.bloque = 'inicio'
      this.blancosEnBloque = 0
      return ''
    }
    if (LINEA_FUENTE_SUELTA.test(l.trim())) {
      this.retenidas = this.retenidas.filter((x) => !x.trim())
      this.bloque = 'lista'
      return ''
    }
    return this.soltarRetenidas() + l + (conSalto ? '\n' : '')
  }
}
// Texto completo sin bloques de fuentes (mismo filtro que el streaming).
export function quitarBloqueFuentes(texto: string): string {
  const f = new FiltroBloqueFuentes()
  return (f.agregar(texto) + f.cerrar()).replace(/\s+$/, '')
}

// Fuentes con enlace verificado de un mensaje (para presentarlas).
// clase: 'consultada' (evidencia que respalda la respuesta: normativa,
// resultado oficial de la búsqueda o fragmentos de referencia recuperados) o
// 'mencionada' (documento de referencia solo identificado por su nombre).
// grupo: fuentes del mismo documento y edición (acervo), presentadas con un
// solo título y un enlace por página (etiqueta).
// detalle (acervo): la clase de ESTA página (claseDeFuente), p. ej. el reactivo
// cuyo dato aparece en ella; los archivos la presentan junto a su enlace.
export type EnlaceFuente = { titulo: string; url: string; clase: 'consultada' | 'mencionada'; nota?: string; sucesor?: { titulo: string; url: string }; grupo?: { clave: string; nota?: string }; etiqueta?: string; detalle?: string }
const NOTA_VIGENCIA: Partial<Record<FuenteReferenciaOficial['vigencia'], string>> = { en_uso: 'reconocido oficialmente; vigencia integral no confirmada', derogada: 'derogado', modificada: 'con modificaciones', desconocida: 'vigencia no confirmada', por_entrar_en_vigor: 'por entrar en vigor' }
// Clase de una fuente con evidencia: un dato concreto localizado en ella (dicho
// por reactivo; es coincidencia textual, no validación científica ni del
// material completo), referencia curricular (programas, planes) o referencia
// consultada. La complementaria de otro grado ya lo dice su nota.
const enumerar = (ns: number[]) => (ns.length === 1 ? `${ns[0]}` : `${ns.slice(0, -1).join(', ')} y ${ns[ns.length - 1]}`)
export function claseDeFuente(f: FuenteAcervo | FuenteOficialExterna): string {
  if (f.respaldo === 'datos' && (f.anclas?.length ?? 0) > 0 && (f.anclasConDato === undefined || f.anclasConDato.length > 0)) {
    const r = f.datosEn ?? []
    return r.length === 1 ? `el dato del reactivo ${r[0]} aparece en esta fuente` : r.length ? `los datos de los reactivos ${enumerar(r)} aparecen en esta fuente` : 'un dato concreto del contenido aparece en esta fuente'
  }
  return f.tipo === 'acervo' && f.autoridad === 'curricular' ? 'referencia curricular' : 'referencia consultada'
}
export function fuentesConEnlace(fuentes: FuenteConfirmada[] | undefined): EnlaceFuente[] {
  const vistos = new Set<string>()
  const enlaces = (fuentes ?? []).flatMap((f): EnlaceFuente[] => {
    if (f.tipo === 'normativa' && f.url && f.titulo) return [{ titulo: f.titulo, url: f.url, clase: 'consultada' }]
    // Referencia catalogada: su título oficial (corrige títulos guardados incompletos, sin reescribir el dato).
    if (f.tipo === 'oficial_externa') { const canon = tituloCanonicoDeUrl(f.url); return [{ titulo: canon ? f.titulo.replace(/^.*?(?= — |$)/, canon) : f.titulo, url: f.url, clase: 'consultada', nota: claseDeFuente(f) }] }
    if (f.tipo === 'referencia_oficial') return [{ titulo: f.titulo, url: f.url, clase: f.consultada ? 'consultada' : 'mencionada', ...(NOTA_VIGENCIA[f.vigencia] ? { nota: NOTA_VIGENCIA[f.vigencia] } : {}), ...(f.sucesor ? { sucesor: f.sucesor } : {}) }]
    if (f.tipo === 'acervo') {
      // La edición es del documento (va en el grupo); la página, del enlace.
      const complementaria = /referencia complementaria/.test(f.nota ?? '')
      const edicion = [...(f.nota ?? '').split(' · ').filter((x) => x && !/^p\. \d+$/.test(x)), ...(complementaria ? [] : [claseDeFuente(f)])].join(' · ')
      return [{ titulo: f.titulo, url: f.url, clase: 'consultada', ...(f.nota ? { nota: f.nota } : {}), grupo: { clave: `${f.identidad}|${f.ciclo ?? ''}`, ...(edicion ? { nota: edicion } : {}) }, etiqueta: f.pagina ? `p. ${f.pagina}` : 'documento', ...(complementaria ? {} : { detalle: claseDeFuente(f) }) }]
    }
    return []
  })
  // Una misma URL consultada prevalece sobre su mención.
  const consultadas = new Set(enlaces.filter((e) => e.clase === 'consultada').map((e) => e.url))
  return enlaces.filter((e) => enlaceSeguro(e.url) && !(e.clase === 'mencionada' && consultadas.has(e.url)) && !vistos.has(e.url) && !!vistos.add(e.url))
}

// Contrato común de disponibilidad (todas las rutas): qué enlaces oficiales
// verificados presentará el sistema debajo de la respuesta, calculado con las
// fuentes que realmente se emitirán en el turno. El modelo recibe títulos,
// nunca URLs. Los resultados de una búsqueda se verifican después de
// responder: no se anuncian como disponibles.
export function avisoEnlacesVerificados(fuentes: FuenteConfirmada[], busquedaExterna: boolean): string {
  const enlaces = fuentesConEnlace(fuentes)
  const lista = enlaces.length
    ? `disponibles — el sistema los presenta debajo de tu respuesta: ${enlaces.map((e) => `«${e.titulo}» (${e.clase === 'consultada' ? 'consultado' : 'mencionado'})`).join('; ')}`
    : 'NO disponibles — no hay un enlace oficial verificado de lo consultado en este turno'
  return `Enlaces oficiales verificados: ${lista}${busquedaExterna ? '. Los resultados oficiales de la búsqueda que cites se presentan solo si su enlace se verifica: no prometas ni niegues un enlace concreto de ellos' : ''}.`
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
  if (f.tipo === 'referencia_oficial') {
    const s = f.sucesor as Record<string, unknown> | null
    if (!esUuid(f.documentoId) || !esUuid(f.versionId) || !tituloSeguro(f.titulo) || !enlaceSeguro(f.url) || typeof f.consultada !== 'boolean' || !esFecha(f.consultadoEn)
      || !['vigente', 'en_uso', 'modificada', 'derogada', 'desconocida', 'por_entrar_en_vigor'].includes(f.vigencia as string)
      || !Array.isArray(f.unidades) || f.unidades.length > 12 || !f.unidades.every((u) => typeof u === 'string' && u.length <= 64)
      || !(s === null || (s && typeof s === 'object' && tituloSeguro(s.titulo) && enlaceSeguro(s.url)))) return null
    return { tipo: 'referencia_oficial', documentoId: f.documentoId, versionId: f.versionId, titulo: f.titulo, url: f.url, vigencia: f.vigencia as FuenteReferenciaOficial['vigencia'], consultada: f.consultada,
      unidades: f.unidades as string[], sucesor: s ? { titulo: s.titulo as string, url: s.url as string } : null, consultadoEn: f.consultadoEn }
  }
  if (f.tipo === 'normativa_opciones') return leerFuenteOpciones(f)
  if (f.tipo === 'acervo') {
    if (typeof f.identidad !== 'string' || !/^(edu|ref):[a-z0-9:._-]{3,120}$/.test(f.identidad) || !['curricular', 'factual'].includes(f.autoridad as string) || !tituloSeguro(f.titulo) || !enlaceSeguro(f.url)
      || !(f.pagina === null || (Number.isInteger(f.pagina) && (f.pagina as number) > 0)) || !(f.ciclo === null || (typeof f.ciclo === 'string' && /^20\d{2}-20\d{2}$/.test(f.ciclo)))
      || typeof f.edicionAnterior !== 'boolean' || !(f.nota === null || (typeof f.nota === 'string' && f.nota.length <= 160)) || !esFecha(f.consultadoEn)) return null
    return { tipo: 'acervo', identidad: f.identidad, autoridad: f.autoridad as FuenteAcervo['autoridad'], titulo: f.titulo, url: f.url, pagina: f.pagina as number | null, ciclo: f.ciclo as string | null, edicionAnterior: f.edicionAnterior, nota: f.nota as string | null, consultadoEn: f.consultadoEn, ...(f.heredada === true ? { heredada: true as const } : {}), ...(f.anclas !== undefined ? { anclas: anclasLeidas(f.anclas) } : {}), ...respaldoLeido(f) }
  }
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
  if (f.tipo === 'asistencia') {
    const p = f.periodo as Record<string, unknown> | null
    const c = f.consulta as Record<string, unknown> | null
    const fechaCorta = (v: unknown) => typeof v === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(v)
    if (!p || typeof p !== 'object' || !['dia', 'semana', 'mes', 'trimestre', 'ciclo', 'rango'].includes(p.tipo as string) || !(p.desde === null || fechaCorta(p.desde)) || !fechaCorta(p.hasta) || !esTextoCorto(p.etiqueta)) return null
    if (!c || typeof c !== 'object' || ![null, 'faltas', 'retardos', 'presentes', 'total'].includes(c.categoria as string | null) || ![null, 'cantidad', 'nombres', 'resumen', 'completo'].includes(c.nivel as string | null) || typeof c.ranking !== 'boolean') return null
    if (!(f.alumnoId === null || esId(f.alumnoId)) || !(f.nombre === null || esTextoCorto(f.nombre))) return null
    return { tipo: 'asistencia', ...base, alumnoId: f.alumnoId as string | null, nombre: f.nombre as string | null,
      periodo: { tipo: p.tipo as PeriodoReferido['tipo'], desde: p.desde as string | null, hasta: p.hasta as string, etiqueta: p.etiqueta as string },
      consulta: { categoria: c.categoria as ConsultaReferida['categoria'], nivel: c.nivel as ConsultaReferida['nivel'], ranking: c.ranking } }
  }
  if (f.tipo === 'incidencias_alumno') {
    const incidencias = listaIds(f.incidencias)
    if (!incidencias || !esId(f.alumnoId) || !esTextoCorto(f.nombre)) return null
    return { tipo: 'incidencias_alumno', ...base, alumnoId: f.alumnoId, nombre: f.nombre, incidencias }
  }
  return null
}

// Anclas de evidencia (lib/acervo/anclas.ts): «1:» + SHA-256 completo. Una lista
// con cualquier elemento inválido no prueba nada: queda vacía (sin derecho a
// herencia), nunca se interpreta como fuente histórica.
export const FORMATO_ANCLA = /^1:[0-9a-f]{64}$/
// Fuentes con evidencia citada (contrato de anclas y herencia único): el acervo
// y la búsqueda web oficial. Las demás procedencias no tienen evidencia
// localizada en la respuesta y no se heredan.
export type FuenteConEvidencia = FuenteAcervo | FuenteOficialExterna
export const conEvidencia = (f: FuenteConfirmada): f is FuenteConEvidencia => f.tipo === 'acervo' || f.tipo === 'oficial_externa'
export const MAXIMO_ANCLAS_POR_FUENTE = 12
// Respaldo de datos leído de forma defensiva (mismos límites que las anclas).
function respaldoLeido(f: Record<string, unknown>): RespaldoDeDatos {
  if (f.respaldo !== 'datos') return {}
  const reactivos = Array.isArray(f.datosEn) ? [...new Set(f.datosEn.filter((n): n is number => Number.isInteger(n) && n >= 1 && n <= 99))].sort((a, b) => a - b).slice(0, 30) : []
  return { respaldo: 'datos', ...(f.anclasConDato !== undefined ? { anclasConDato: anclasLeidas(f.anclasConDato) } : {}), ...(reactivos.length ? { datosEn: reactivos } : {}) }
}
function anclasLeidas(valor: unknown): string[] {
  if (!Array.isArray(valor) || valor.length > MAXIMO_ANCLAS_POR_FUENTE || !valor.every((a) => typeof a === 'string' && FORMATO_ANCLA.test(a))) return []
  return [...new Set(valor as string[])]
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
