// lib/asistente/documentoAcademicoChat.ts
//
// Hito 4d-2 — conexión del motor académico (generarDocumentoAcademico) con
// el único Chat IA. Solo servidor.
//   - resolverSolicitudAcademica: tipo, alumno, grupo, ciclo y periodo desde
//     datos canónicos (clasificador, grupo activo, alumno en pantalla y el
//     referente documental persistido en la conversación). Nunca elige un
//     alumno ambiguo ni inventa periodos: pregunta.
//   - atenderDocumentoAcademico: genera o reutiliza, guarda el historial
//     (documentos_generados, texto académico solo ahí) y responde con un
//     mensaje breve + tarjetas que llevan ids y el referente, nunca URLs
//     firmadas ni el texto del documento. El modelo conversacional no
//     redacta ni reescribe el contenido.
//   - textoDeDocumentoAcademico: fuente autorizada de «Copiar» (historial
//     del docente, solo si el archivo sigue activo).

import type { SupabaseClient } from '@supabase/supabase-js'
import type { ClasificacionNivel0 } from '../clasificadorNivel0'
import type { PeriodoEvaluacion } from '../motorContexto'
import { combinarPreferencias, hayPreferencias, operacionValida, preferenciasDeAjuste, type CapacidadOperacion, type OperacionAjuste, type SeccionAjuste, type TipoValoracion } from '../seguimiento/valoracionPedagogica'
import type { AlcancePeriodo } from '../documentGen/maquetaAcademica'
import type { ReferenteDocumental, ResultadoDocumentoAcademico, SolicitudDocumentoAcademico } from '../documentGen/generarDocumentoAcademico'
import { resolverPeriodoPorTexto } from './herramientasModulo'
import { MENSAJE_DOCUMENTO_FALLO_TEMPORAL, MENSAJE_DOCUMENTO_NO_DISPONIBLE, type ArchivoGeneradoInfo } from './tipos'
import { esDocumentoFormal } from './documentos'

export const TIPO_POR_INTENCION = {
  ficha_descriptiva: 'ficha_descriptiva',
  reporte_evaluacion_alumno: 'reporte_individual',
  reporte_evaluacion_grupo: 'reporte_grupal',
} as const satisfies Record<string, TipoValoracion>
export type IntencionAcademica = keyof typeof TIPO_POR_INTENCION
export const esIntencionAcademica = (i: string): i is IntencionAcademica => i in TIPO_POR_INTENCION

const NOMBRE: Record<TipoValoracion, { articulo: string; nombre: string }> = {
  ficha_descriptiva: { articulo: 'la', nombre: 'ficha descriptiva' },
  reporte_individual: { articulo: 'el', nombre: 'reporte de evaluación' },
  reporte_grupal: { articulo: 'el', nombre: 'reporte de evaluación del grupo' },
}
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const normalizar = (t: string) => t.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase().trim()

// ---------------------------------------------------------------------------
// Resolución (pura)
// ---------------------------------------------------------------------------
export type EntradaResolucion = {
  intencion: IntencionAcademica
  clasificacion: Pick<ClasificacionNivel0, 'entidades_resueltas' | 'periodo_documento_academico' | 'con_informacion_disponible'>
  grupoId: string | null
  cicloEscolarId: string | null
  alumnos: { alumno_id: string; nombre_completo: string }[]
  alumnoEnPantalla: { alumno_id: string; nombre: string } | null
  periodos: Pick<PeriodoEvaluacion, 'id' | 'nombre' | 'numero_periodo'>[]
  referente: ReferenteDocumental | null
}
export type ResolucionAcademica =
  | { tipo: 'solicitud'; solicitud: Omit<SolicitudDocumentoAcademico, 'docenteId'>; sujeto: string | null; etiquetaAlcance: string; esAjuste?: true }
  | { tipo: 'pregunta'; texto: string }
  // El documento más reciente de la conversación no es académico: la
  // solicitud sigue el flujo de ese otro documento.
  | { tipo: 'no_academico' }

const CICLO_COMPLETO = /\b(todo el ciclo|ciclo (escolar )?completo|del ciclo|anual|todo el ano|todo el curso)\b/

export function resolverSolicitudAcademica(e: EntradaResolucion): ResolucionAcademica {
  const tipo = TIPO_POR_INTENCION[e.intencion]
  const n = NOMBRE[tipo]
  if (!e.grupoId || !e.cicloEscolarId) return { tipo: 'pregunta', texto: `Para preparar ${n.articulo} ${n.nombre} necesito que tengas un grupo activo con su ciclo escolar.` }
  // El referente de la conversación solo vale para el mismo grupo y ciclo.
  const referente = e.referente && e.referente.grupoId === e.grupoId && e.referente.cicloEscolarId === e.cicloEscolarId ? e.referente : null

  // Sujeto
  let alumnoId: string | null = null
  let sujeto: string | null = null
  if (tipo !== 'reporte_grupal') {
    const er = e.clasificacion.entidades_resueltas
    const enGrupo = (id: string | null | undefined) => (id ? e.alumnos.find((a) => a.alumno_id === id) ?? null : null)
    // Ambigüedad por nombre: si el alumno abierto en pantalla (id canónico)
    // es una de las opciones, es él; si no, se pregunta.
    const pantallaEnOpciones = er.alumno_ambiguo && e.alumnoEnPantalla && enGrupo(e.alumnoEnPantalla.alumno_id) && er.opciones_alumno_ambiguo.some((o) => normalizar(o) === normalizar(e.alumnoEnPantalla!.nombre))
    if (pantallaEnOpciones) { alumnoId = e.alumnoEnPantalla!.alumno_id; sujeto = e.alumnoEnPantalla!.nombre }
    else if (er.alumno_ambiguo && er.opciones_alumno_ambiguo.length) {
      return { tipo: 'pregunta', texto: `Tengo más de un alumno que coincide: ${er.opciones_alumno_ambiguo.join(', ')}. ¿A cuál te refieres?` }
    }
    const resuelto = alumnoId ? null : enGrupo(er.alumno_id)
    if (alumnoId) { /* resuelto por pantalla */ }
    else if (resuelto) { alumnoId = resuelto.alumno_id; sujeto = resuelto.nombre_completo }
    else if (er.alumno_nombre_detectado?.trim()) {
      return { tipo: 'pregunta', texto: `No encontré a «${er.alumno_nombre_detectado.trim()}» en tu grupo activo. ¿De qué alumno se trata?` }
    } else if (e.alumnoEnPantalla && enGrupo(e.alumnoEnPantalla.alumno_id)) {
      alumnoId = e.alumnoEnPantalla.alumno_id; sujeto = e.alumnoEnPantalla.nombre
    } else if (referente?.alumnoId && enGrupo(referente.alumnoId)) {
      alumnoId = referente.alumnoId; sujeto = enGrupo(referente.alumnoId)!.nombre_completo
    } else {
      return { tipo: 'pregunta', texto: `¿De qué alumno quieres ${n.articulo} ${n.nombre}?` }
    }
  }

  // Periodo: explícito → referente de la conversación → ciclo activo.
  let alcance: AlcancePeriodo = { tipo: 'ciclo' }
  let etiquetaAlcance = 'el ciclo escolar'
  const texto = e.clasificacion.periodo_documento_academico?.trim()
  if (texto && !CICLO_COMPLETO.test(normalizar(texto))) {
    const periodo = resolverPeriodoPorTexto(e.periodos as PeriodoEvaluacion[], texto)
    if (!periodo) {
      const opciones = [...e.periodos].sort((a, b) => a.numero_periodo - b.numero_periodo).map((p) => p.nombre)
      return { tipo: 'pregunta', texto: opciones.length
        ? `No encontré el periodo «${texto}». Tus periodos de evaluación son: ${opciones.join(', ')}. ¿Cuál quieres, o prefieres todo el ciclo escolar?`
        : `No tienes periodos de evaluación registrados para este ciclo. ¿Preparo ${n.articulo} ${n.nombre} con todo el ciclo escolar?` }
    }
    alcance = { tipo: 'periodo', id: periodo.id }
    etiquetaAlcance = periodo.nombre
  } else if (!texto && referente && (referente.alcance.tipo !== 'periodo' || e.periodos.some((p) => p.id === (referente.alcance as { id: string }).id))) {
    alcance = referente.alcance
    etiquetaAlcance = alcance.tipo === 'periodo' ? e.periodos.find((p) => p.id === (alcance as { id: string }).id)!.nombre : alcance.tipo === 'sin_periodo' ? 'los proyectos sin periodo asignado' : 'el ciclo escolar'
  }

  return {
    tipo: 'solicitud',
    solicitud: { tipo, grupoId: e.grupoId, alumnoId, alcance, conDocumentoAunSinEvidencia: !!e.clasificacion.con_informacion_disponible },
    sujeto,
    etiquetaAlcance,
  }
}

// ---------------------------------------------------------------------------
// Referente documental persistido (mensajes_chat.contenido.archivos[].referente)
// ---------------------------------------------------------------------------
export function referenteValido(x: unknown): ReferenteDocumental | null {
  const r = x as Partial<ReferenteDocumental> | null
  if (!r || r.version !== 1 || typeof r.tipo !== 'string' || !(r.tipo in NOMBRE)) return null
  if (!UUID.test(String(r.grupoId)) || !UUID.test(String(r.cicloEscolarId)) || !/^[0-9a-f]{64}$/.test(String(r.clave)) || !Number.isInteger(r.numero)) return null
  if ((r.alumnoId != null && !UUID.test(String(r.alumnoId))) || (r.inscripcionId != null && !UUID.test(String(r.inscripcionId)))) return null
  const a = r.alcance as AlcancePeriodo | undefined
  if (!a || !(a.tipo === 'ciclo' || a.tipo === 'sin_periodo' || (a.tipo === 'periodo' && UUID.test(String(a.id))))) return null
  return r as ReferenteDocumental
}

// Referentes de la conversación, del más reciente al más antiguo, y si el
// documento entregado más recientemente es de otro tipo (planeación u otro
// documento): un referente académico anterior NO se usa solo porque siga
// disponible (RLS: solo conversaciones del docente).
export type ReferentesConversacion = { inmediato: ReferenteDocumental | null; todos: ReferenteDocumental[]; otroDocumentoMasReciente: boolean }
type FilaMensaje = { texto?: string | null; contenido: { archivos?: Record<string, unknown>[]; contenidoDocumento?: unknown } | null }
export function referentesDeMensajes(filas: FilaMensaje[]): ReferentesConversacion {
  const todos: ReferenteDocumental[] = []
  let otro = false
  let primero = true
  for (const fila of filas) {
    const archivos = fila.contenido?.archivos ?? []
    const academicos = archivos.map((a) => referenteValido(a?.referente)).filter((r): r is ReferenteDocumental => !!r)
    const esOtroDocumento = !academicos.length && (archivos.length > 0 || !!fila.contenido?.contenidoDocumento || esDocumentoFormal(fila.texto ?? ''))
    if (primero && (academicos.length || esOtroDocumento)) { otro = esOtroDocumento; primero = false }
    for (const r of academicos) if (!todos.some((x) => x.clave === r.clave && x.tipo === r.tipo)) todos.push(r)
  }
  return { inmediato: otro ? null : todos[0] ?? null, todos, otroDocumentoMasReciente: otro }
}
export async function referentesDeConversacion(sb: SupabaseClient, conversacionId: string | null): Promise<ReferentesConversacion> {
  const vacio = { inmediato: null, todos: [], otroDocumentoMasReciente: false }
  if (!conversacionId || !UUID.test(conversacionId)) return vacio
  const { data, error } = await sb.from('mensajes_chat').select('texto, contenido').eq('conversacion_id', conversacionId).eq('rol', 'asistente')
    .order('creado_en', { ascending: false }).limit(30)
  return error || !data ? vacio : referentesDeMensajes(data as FilaMensaje[])
}

// Alcances de documentos académicos YA guardados (identidad canónica), con
// la sesión del docente (RLS) y estrictamente del grupo y ciclo activos.
// Solo lectura, sin IA. ok:false = no se pudo consultar (≠ no existe).
export type AlcanceExistente = { tipo: TipoValoracion; alumnoId: string | null; alcance: AlcancePeriodo }
export type ConsultaAlcances = (f: { tipos: TipoValoracion[]; alumnoId: string | null }) => Promise<{ ok: true; items: AlcanceExistente[] } | { ok: false }>
export function consultaAlcancesCanonicos(sb: SupabaseClient, docenteId: string, grupoId: string, cicloEscolarId: string): ConsultaAlcances {
  return async ({ tipos, alumnoId }) => {
    try {
      let q = sb.from('valoraciones_pedagogicas').select('tipo, alumno_id, alcance_tipo, periodo_id')
        .eq('docente_id', docenteId).eq('grupo_id', grupoId).eq('ciclo_escolar_id', cicloEscolarId).eq('estado', 'completa').in('tipo', tipos)
      q = alumnoId ? q.eq('alumno_id', alumnoId) : q.is('alumno_id', null)
      const { data, error } = await q
      if (error || !data) return { ok: false }
      const items = new Map<string, AlcanceExistente>()
      for (const f of data as { tipo: TipoValoracion; alumno_id: string | null; alcance_tipo: AlcancePeriodo['tipo']; periodo_id: string | null }[]) {
        const alcance: AlcancePeriodo = f.alcance_tipo === 'periodo' && f.periodo_id ? { tipo: 'periodo', id: f.periodo_id } : f.alcance_tipo === 'sin_periodo' ? { tipo: 'sin_periodo' } : { tipo: 'ciclo' }
        items.set(`${f.tipo}:${alcance.tipo}:${alcance.tipo === 'periodo' ? alcance.id : '-'}`, { tipo: f.tipo, alumnoId: f.alumno_id, alcance })
      }
      return { ok: true, items: [...items.values()] }
    } catch {
      return { ok: false }
    }
  }
}

const mismoAlcance = (a: AlcancePeriodo, b: AlcancePeriodo) => a.tipo === b.tipo && (a.tipo !== 'periodo' || (b.tipo === 'periodo' && a.id === b.id))
const etiquetaDe = (a: AlcancePeriodo, periodos: EntradaResolucion['periodos']) =>
  a.tipo === 'periodo' ? periodos.find((p) => p.id === a.id)?.nombre ?? 'el periodo' : a.tipo === 'sin_periodo' ? 'los proyectos sin periodo asignado' : 'el ciclo escolar'
const conDe = (etiqueta: string) => (etiqueta.startsWith('el ') ? `del ${etiqueta.slice(3)}` : `de ${etiqueta}`)
// Pregunta de aclaración del alcance: el texto la identifica en el turno
// siguiente para continuar el ajuste original (ver resolverAjusteAcademico).
export const PREFIJO_ACLARACION_ALCANCE = 'Tengo más de una versión de '

// Aclaración de cantidad (la pedida no cabe en la sección de la versión
// vigente). Su forma fija permite continuar en el turno siguiente con la
// misma operación y sección (ver continuacionDeAclaracion).
const NUMEROS = ['ninguna', 'una', 'dos', 'tres', 'cuatro', 'cinco', 'seis', 'siete', 'ocho', 'nueve', 'diez', 'once', 'doce', 'trece', 'catorce', 'quince', 'dieciséis', 'diecisiete', 'dieciocho', 'diecinueve', 'veinte']
const enLetra = (x: number) => NUMEROS[x] ?? String(x)
const SECCION_TEXTO: Record<Exclude<SeccionAjuste, 'sintesis'>, [string, string]> = {
  recomendaciones: ['recomendación', 'recomendaciones'],
  fortalezas: ['fortaleza', 'fortalezas'],
  areas_oportunidad: ['área de oportunidad', 'áreas de oportunidad'],
  por_campo: ['valoración por campo formativo', 'valoraciones por campo formativo'],
  estrategias_reforzamiento: ['estrategia de reforzamiento', 'estrategias de reforzamiento'],
}
const VERBO: Record<CapacidadOperacion['tipo'], string> = { agregar: 'agregar', eliminar: 'quitar', sustituir: 'cambiar', resumir: 'dejar' }
const FORMA_ACLARACION_CANTIDAD = /^(.+?) ya tiene (\S+) (.+?)\. Puedo (agregar|quitar|cambiar|dejar) hasta (\S+)(?: más)?\. ¿Cuántas quieres (?:agregar|quitar|cambiar|dejar)\?$/
// documento: «La ficha descriptiva de <alumno>»; alcance: «del ciclo escolar»,
// «del Primer Trimestre»… (identifican el documento sin volver a clasificar).
export function aclaracionCantidad(documento: string, alcance: string, c: CapacidadOperacion): string {
  const [uno, varios] = SECCION_TEXTO[c.seccion as Exclude<SeccionAjuste, 'sintesis'>]
  const tiene = `${documento} ${alcance} ya tiene ${enLetra(c.existentes)} ${c.existentes === 1 ? uno : varios}`
  if (c.disponible === 0) return c.tipo === 'agregar'
    ? `${tiene}, el máximo por sección, así que no puedo agregar más. La versión vigente se conserva sin cambios.`
    : `${documento} ${alcance} no tiene ${varios} que ${VERBO[c.tipo]}. La versión vigente se conserva sin cambios.`
  return `${tiene}. Puedo ${VERBO[c.tipo]} hasta ${enLetra(c.disponible)}${c.tipo === 'agregar' ? ' más' : ''}. ¿Cuántas quieres ${VERBO[c.tipo]}?`
}
function operacionDeAclaracion(texto: string): Omit<OperacionAjuste, 'cantidad'> | null {
  const m = FORMA_ACLARACION_CANTIDAD.exec(texto.trim())
  if (!m) return null
  const seccion = (Object.entries(SECCION_TEXTO) as [SeccionAjuste, [string, string]][]).find(([, nombres]) => nombres.includes(m[3]))?.[0]
  const tipo = (Object.entries(VERBO) as [CapacidadOperacion['tipo'], string][]).find(([, v]) => v === m[4])?.[0]
  return seccion && tipo ? { tipo, seccion } : null
}
// Documento de la aclaración (tipo, alumno exacto del grupo activo y
// periodo), leído de su forma fija. null si algo no es inequívoco.
export type IdentidadAclaracion = { documentoObjetivo: IntencionAcademica; alumnoId: string | null; alumnoNombre: string | null; periodo: string }
export function identidadDeAclaracion(texto: string, alumnos: { alumno_id: string; nombre_completo: string }[]): IdentidadAclaracion | null {
  const m = FORMA_ACLARACION_CANTIDAD.exec(texto.trim())
  if (!m) return null
  const cabeza = m[1]
  const tipos = (Object.keys(NOMBRE) as TipoValoracion[]).sort((a, b) => NOMBRE[b].nombre.length - NOMBRE[a].nombre.length)
  const tipo = tipos.find((t) => cabeza.startsWith(`${capital(NOMBRE[t].articulo)} ${NOMBRE[t].nombre} `))
  if (!tipo) return null
  let resto = cabeza.slice(`${capital(NOMBRE[tipo].articulo)} ${NOMBRE[tipo].nombre}`.length)
  let alumno: { alumno_id: string; nombre_completo: string } | null = null
  if (tipo !== 'reporte_grupal') {
    const candidatos = alumnos.filter((a) => resto.startsWith(` de ${a.nombre_completo} `)).sort((a, b) => b.nombre_completo.length - a.nombre_completo.length)
    if (!candidatos.length || (candidatos.length > 1 && candidatos[0].nombre_completo.length === candidatos[1].nombre_completo.length)) return null
    alumno = candidatos[0]
    resto = resto.slice(` de ${alumno.nombre_completo}`.length)
  }
  // Alcance: del ciclo escolar o de un periodo (sin periodo asignado → se clasifica).
  const periodo = /^ del? (.+)$/.exec(resto)?.[1]
  if (!periodo || periodo.startsWith('los proyectos sin periodo')) return null
  const documentoObjetivo = (Object.keys(TIPO_POR_INTENCION) as IntencionAcademica[]).find((k) => TIPO_POR_INTENCION[k] === tipo)!
  return { documentoObjetivo, alumnoId: alumno?.alumno_id ?? null, alumnoNombre: alumno?.nombre_completo ?? null, periodo: periodo === 'ciclo escolar' ? 'del ciclo escolar' : periodo }
}
// Respuesta que SOLO indica la cantidad («tres», «3», «agrega 3», «solo dos
// por favor»); cualquier otra palabra (otra petición, otro tema) → null y
// el mensaje sigue el flujo normal con el clasificador.
const RELLENO_CANTIDAD = new Set(['agrega', 'agregar', 'agregale', 'quita', 'quitar', 'cambia', 'cambiar', 'deja', 'dejar', 'pon', 'ponle', 'solo', 'solamente', 'nada', 'mas', 'por', 'favor', 'porfa', 'gracias', 'si', 'ok', 'bueno', 'entonces', 'las', 'los', 'unas', 'unos', 'de', 'recomendacion', 'recomendaciones', 'fortaleza', 'fortalezas', 'area', 'areas', 'oportunidad', 'estrategia', 'estrategias', 'reforzamiento', 'valoracion', 'valoraciones', 'campo', 'formativo'])
export function cantidadDeRespuesta(texto: string): number | null {
  const palabras = texto.normalize('NFD').replace(/\p{M}/gu, '').toLocaleLowerCase('es').replace(/[^\p{L}\p{N}\s]/gu, ' ').split(/\s+/).filter(Boolean)
  if (!palabras.length || palabras.length > 6) return null
  const letras = NUMEROS.map((x) => x.normalize('NFD').replace(/\p{M}/gu, ''))
  const numeroDe = (w: string) => (/^\d{1,3}$/.test(w) ? Number(w) : w === 'un' || w === 'uno' ? 1 : letras.indexOf(w) > 0 ? letras.indexOf(w) : null)
  const numeros = palabras.map(numeroDe).filter((x): x is number => x !== null)
  if (numeros.length !== 1 || palabras.some((w) => numeroDe(w) === null && !RELLENO_CANTIDAD.has(w))) return null
  return numeros[0]
}

// Resolución de un AJUSTE (Hito 4d-3).
//   Implícito («hazla más breve»): solo el referente inmediato de la conversación.
//   Explícito (nombra el documento y/o al alumno, o el reporte del grupo):
//     1. periodo explícito → ese alcance, siempre;
//     2. si no, el referente de la conversación que coincida inequívocamente;
//     3. si no, los documentos guardados (identidad canónica, sin IA):
//        uno → ese; varios → solo se aclara el alcance; ninguno → no existe;
//        consulta fallida → se dice que no se pudo consultar (no que no existe).
// continuacion: instrucción del mensaje original cuando el docente responde
// a la aclaración del alcance («la del primer trimestre»).
const TIPO_OBJETIVO: Record<string, TipoValoracion> = TIPO_POR_INTENCION
export async function resolverAjusteAcademico(e: Omit<EntradaResolucion, 'intencion' | 'referente'> & {
  clasificacion: EntradaResolucion['clasificacion'] & Pick<ClasificacionNivel0, 'instruccion_ajuste' | 'preferencias_redaccion' | 'documento_objetivo' | 'operacion_ajuste' | 'seccion_ajuste' | 'cantidad_ajuste'>
  referentes: ReferentesConversacion
  consultarAlcances: ConsultaAlcances
  continuacion?: { instruccion: string; operacion?: OperacionAjuste } | null
}): Promise<ResolucionAcademica> {
  if (!e.grupoId || !e.cicloEscolarId) return { tipo: 'pregunta', texto: 'Para ajustar el documento necesito que tengas un grupo activo con su ciclo escolar.' }
  const c = e.clasificacion
  const er = c.entidades_resueltas
  if (er.alumno_ambiguo && er.opciones_alumno_ambiguo.length) {
    return { tipo: 'pregunta', texto: `Tengo más de un alumno que coincide: ${er.opciones_alumno_ambiguo.join(', ')}. ¿A cuál te refieres?` }
  }
  // Respuesta a la aclaración de cantidad: la operación y la sección
  // originales (deterministas) con la cantidad elegida.
  const continuaOperacion = e.continuacion?.operacion ?? null
  const instruccion = (continuaOperacion ? e.continuacion!.instruccion : null) || c.instruccion_ajuste?.trim() || e.continuacion?.instruccion || null
  // Una operación explícita inválida no se convierte en una reformulación
  // general: se aclara. La capacidad de la sección (cuántos caben) se
  // comprueba contra la versión vigente en el motor, sin IA.
  const operacion = continuaOperacion ?? operacionValida({ tipo: c.operacion_ajuste, seccion: c.seccion_ajuste, cantidad: c.cantidad_ajuste })
  if (!continuaOperacion && c.cantidad_ajuste != null && (!operacion || operacion.cantidad === null)) {
    return { tipo: 'pregunta', texto: '¿Cuántos elementos quieres agregar, quitar o cambiar? Indícalo con un número entero.' }
  }
  if (!continuaOperacion && c.operacion_ajuste != null && !operacion) return { tipo: 'pregunta', texto: '¿Qué cambio quieres exactamente: agregar, quitar, cambiar, ampliar, resumir o reformular?' }
  // Una operación sobre una sección no cambia la preferencia global de su dimensión.
  const preferencias = preferenciasDeAjuste(combinarPreferencias(null, (c.preferencias_redaccion ?? null) as Parameters<typeof combinarPreferencias>[1]), operacion, c.instruccion_ajuste ?? null)
  const enGrupo = (id: string | null | undefined) => (id ? e.alumnos.find((a) => a.alumno_id === id) ?? null : null)
  const alumnoNombrado = enGrupo(er.alumno_id)?.alumno_id ?? null
  if (!alumnoNombrado && er.alumno_nombre_detectado?.trim()) return { tipo: 'pregunta', texto: `No encontré a «${er.alumno_nombre_detectado.trim()}» en tu grupo activo. ¿De qué alumno se trata?` }
  const objetivo = c.documento_objetivo ? TIPO_OBJETIVO[c.documento_objetivo] : null
  const delGrupo = e.referentes.todos.filter((r) => r.grupoId === e.grupoId && r.cicloEscolarId === e.cicloEscolarId)
  const textoPeriodo = c.periodo_documento_academico?.trim() || null
  const explicito = !!objetivo || !!alumnoNombrado || !!textoPeriodo

  // Alcance pedido explícitamente (prioridad sobre cualquier referente).
  let alcancePedido: AlcancePeriodo | null = null
  if (textoPeriodo) {
    if (CICLO_COMPLETO.test(normalizar(textoPeriodo))) alcancePedido = { tipo: 'ciclo' }
    else {
      const periodo = resolverPeriodoPorTexto(e.periodos as PeriodoEvaluacion[], textoPeriodo)
      if (!periodo) {
        const opciones = [...e.periodos].sort((a, b) => a.numero_periodo - b.numero_periodo).map((p) => p.nombre)
        return { tipo: 'pregunta', texto: opciones.length ? `No encontré el periodo «${textoPeriodo}». Tus periodos son: ${opciones.join(', ')}. ¿Cuál quieres, o el ciclo escolar?` : 'No tienes periodos de evaluación registrados en este ciclo. ¿Te refieres a la del ciclo escolar?' }
      }
      alcancePedido = { tipo: 'periodo', id: periodo.id }
    }
  }

  let tipo: TipoValoracion | null = objetivo
  let alumnoId: string | null = null
  let alcance: AlcancePeriodo | null = null
  if (!explicito) {
    // Implícito: solo el referente inmediato.
    if (e.referentes.otroDocumentoMasReciente) return { tipo: 'no_academico' }
    const ref = e.referentes.inmediato && delGrupo.includes(e.referentes.inmediato) ? e.referentes.inmediato : null
    if (!ref) return { tipo: 'pregunta', texto: '¿Qué documento quieres ajustar? Dime cuál (ficha descriptiva o reporte de evaluación) y de qué alumno o del grupo.' }
    ;({ tipo, alumnoId, alcance } = { tipo: ref.tipo, alumnoId: ref.alumnoId, alcance: ref.alcance })
  } else {
    const inmediato = e.referentes.inmediato && delGrupo.includes(e.referentes.inmediato) ? e.referentes.inmediato : null
    // Sujeto fijado por la solicitud: el alumno nombrado o, en el reporte grupal, el grupo.
    let alumnoFijo: string | null | undefined = tipo === 'reporte_grupal' ? null : alumnoNombrado ?? undefined
    // Solo se dijo el periodo: es el documento inmediato en ese alcance.
    if (!tipo && alumnoFijo === undefined && inmediato) { tipo = inmediato.tipo; alumnoFijo = inmediato.alumnoId }
    const tiposPosibles: TipoValoracion[] = tipo ? [tipo] : ['ficha_descriptiva', 'reporte_individual']
    // 2. Referente de la conversación que coincida inequívocamente.
    const compatibles = delGrupo.filter((r) => tiposPosibles.includes(r.tipo) && (alumnoFijo === undefined || r.alumnoId === alumnoFijo) && (!alcancePedido || mismoAlcance(r.alcance, alcancePedido)))
    const distintos = [...new Map(compatibles.map((r) => [`${r.tipo}:${r.alumnoId}:${r.alcance.tipo}:${r.alcance.tipo === 'periodo' ? r.alcance.id : '-'}`, r])).values()]
    if (distintos.length === 1) ({ tipo, alumnoId, alcance } = { tipo: distintos[0].tipo, alumnoId: distintos[0].alumnoId, alcance: distintos[0].alcance })
    else {
      alumnoId = alumnoFijo !== undefined ? alumnoFijo
        : inmediato && tiposPosibles.includes(inmediato.tipo) && inmediato.alumnoId ? inmediato.alumnoId
        : e.alumnoEnPantalla && enGrupo(e.alumnoEnPantalla.alumno_id) ? e.alumnoEnPantalla.alumno_id : null
      if (tipo !== 'reporte_grupal' && !alumnoId) return { tipo: 'pregunta', texto: `¿De qué alumno quieres ajustar ${tipo ? `${NOMBRE[tipo].articulo} ${NOMBRE[tipo].nombre}` : 'el documento'}?` }
      // 3. Documentos guardados (identidad canónica, sin IA).
      const r = await e.consultarAlcances({ tipos: tiposPosibles, alumnoId })
      if (!r.ok) return { tipo: 'pregunta', texto: 'No pude consultar tus documentos guardados en este momento. Intenta de nuevo en unos minutos.' }
      const existentes = r.items.filter((x) => x.alumnoId === alumnoId && (!alcancePedido || mismoAlcance(x.alcance, alcancePedido)))
      const nombreDoc = tipo ? `${NOMBRE[tipo].articulo} ${NOMBRE[tipo].nombre}` : 'la ficha descriptiva o el reporte de evaluación'
      const de = alumnoId ? ` de ${enGrupo(alumnoId)?.nombre_completo ?? 'ese alumno'}` : ''
      if (!existentes.length) {
        return { tipo: 'pregunta', texto: `Aún no existe ${nombreDoc}${de}${alcancePedido ? ` ${conDe(etiquetaDe(alcancePedido, e.periodos))}` : ''}. ¿Quieres que lo prepare?` }
      }
      if (existentes.length > 1) {
        const tiposDistintos = new Set(existentes.map((x) => x.tipo)).size > 1
        const opciones = existentes.map((x) => `${tiposDistintos ? `${NOMBRE[x.tipo].nombre} ` : 'la '}${conDe(etiquetaDe(x.alcance, e.periodos))}`)
        return { tipo: 'pregunta', texto: `${PREFIJO_ACLARACION_ALCANCE}${nombreDoc}${de}: ${opciones.join(' o ')}. ¿Cuál ajusto?` }
      }
      ;({ tipo, alcance } = { tipo: existentes[0].tipo, alcance: existentes[0].alcance })
    }
  }

  const n = NOMBRE[tipo!]
  const alumno = alumnoId ? enGrupo(alumnoId) : null
  if (alumnoId && !alumno) return { tipo: 'pregunta', texto: `${capital(n.articulo)} ${n.nombre} que mencionas es de un alumno que ya no está en tu grupo activo.` }
  if (!instruccion && !hayPreferencias(preferencias)) return { tipo: 'pregunta', texto: `¿Qué cambio quieres en ${n.articulo} ${n.nombre}?` }
  return {
    tipo: 'solicitud', esAjuste: true, sujeto: alumno?.nombre_completo ?? null, etiquetaAlcance: etiquetaDe(alcance!, e.periodos),
    solicitud: { tipo: tipo!, grupoId: e.grupoId, alumnoId, alcance: alcance!, instruccionDocente: instruccion, ...(hayPreferencias(preferencias) ? { preferenciasRedaccion: preferencias } : {}), operacion },
  }
}

// Continuación tras la aclaración del alcance: si el último mensaje del
// asistente fue esa pregunta, la instrucción original es el mensaje del
// docente que la provocó (el docente no la repite).
export function continuacionDeAclaracion(historial: { role: 'user' | 'assistant'; content: string }[], mensajeActual?: string): { instruccion: string; operacion?: OperacionAjuste } | null {
  const k = historial.length - 1
  if (k < 1 || historial[k].role !== 'assistant') return null
  // Aclaración de cantidad: misma operación y sección; la cantidad es la
  // respuesta del docente. La instrucción original es la del mensaje que
  // abrió la aclaración (aunque haya habido varias seguidas).
  const op = operacionDeAclaracion(historial[k].content)
  if (op) {
    const cantidad = mensajeActual ? cantidadDeRespuesta(mensajeActual) : null
    if (cantidad === null) return null
    let j = k
    while (j >= 3 && historial[j - 1].role === 'user' && cantidadDeRespuesta(historial[j - 1].content) !== null && historial[j - 2].role === 'assistant' && operacionDeAclaracion(historial[j - 2].content)) j -= 2
    const original = historial[j - 1]
    if (original?.role !== 'user' || !original.content.trim()) return null
    // Instrucción original intacta; la cantidad confirmada viaja en la operación.
    return { instruccion: original.content.trim(), operacion: { ...op, cantidad, confirmada: true } }
  }
  if (!historial[k].content.startsWith(PREFIJO_ACLARACION_ALCANCE)) return null
  const original = historial[k - 1]
  return original?.role === 'user' && original.content.trim() ? { instruccion: original.content.trim() } : null
}

// El más reciente de la conversación (RLS: solo conversaciones del docente).
export async function referenteDeConversacion(sb: SupabaseClient, conversacionId: string | null): Promise<ReferenteDocumental | null> {
  if (!conversacionId || !UUID.test(conversacionId)) return null
  const { data, error } = await sb.from('mensajes_chat').select('contenido').eq('conversacion_id', conversacionId).eq('rol', 'asistente')
    .order('creado_en', { ascending: false }).limit(30)
  if (error || !data) return null
  for (const fila of data as { contenido: { archivos?: { referente?: unknown }[] } | null }[]) {
    for (const archivo of fila.contenido?.archivos ?? []) {
      const r = referenteValido(archivo?.referente)
      if (r) return r
    }
  }
  return null
}

// ---------------------------------------------------------------------------
// Respuesta del Chat
// ---------------------------------------------------------------------------
const marcador = (a: ArchivoGeneradoInfo) => `[[DOCUMENTO_ARCHIVO:${Buffer.from(JSON.stringify(a), 'utf-8').toString('base64')}]]`
const capital = (t: string) => t.charAt(0).toUpperCase() + t.slice(1)

export type ContextoAtencion = {
  sbDocente: SupabaseClient
  docenteId: string
  generar: (s: SolicitudDocumentoAcademico) => Promise<ResultadoDocumentoAcademico>
}

export async function atenderDocumentoAcademico(r: Extract<ResolucionAcademica, { tipo: 'solicitud' }>, ctx: ContextoAtencion): Promise<string> {
  const tipo = r.solicitud.tipo
  const n = NOMBRE[tipo]
  const de = r.sujeto ? ` de ${r.sujeto}` : ''
  let res: ResultadoDocumentoAcademico
  try {
    res = await ctx.generar({ ...r.solicitud, docenteId: ctx.docenteId })
  } catch (e) {
    console.error('[DOC_ACADEMICO] excepción:', e instanceof Error ? e.message : e)
    return `No pude preparar ${n.articulo} ${n.nombre}${de} en este momento. Intenta de nuevo en unos minutos.`
  }

  if (res.estado === 'sin_evidencia') {
    const falta = res.faltantes.length ? ` Para elaborar el documento hacen falta ${res.faltantes.join(' y ')}.` : ''
    return `Todavía no puedo elaborar ${n.articulo} ${n.nombre}${de} con información suficiente para ${r.etiquetaAlcance}.${falta} La falta de registros no indica un desempeño bajo. Si quieres, puedo preparar el documento solo con la información disponible.`
  }
  if (res.estado === 'error' && res.desactualizada) {
    return `${capital(n.articulo)} ${n.nombre}${de} cambió mientras preparaba tu ajuste${res.referente ? ` (ahora está en la versión ${res.referente.numero})` : ''}, así que tu solicitud no se aplicó. ¿Quieres que la aplique sobre la versión actual?`
  }
  // Aclaración esperada (la cantidad no cabe), no un error técnico.
  if (res.estado === 'error' && r.esAjuste && res.capacidad) {
    const c = res.capacidad
    console.log(`[DOC_ACADEMICO] aclaracion=capacidad tipo=${r.solicitud.tipo} op=${c.tipo} seccion=${c.seccion} existentes=${c.existentes} disponible=${c.disponible} pedida=${c.pedida}`)
    return aclaracionCantidad(`${capital(n.articulo)} ${n.nombre}${de}`, conDe(r.etiquetaAlcance), c)
  }
  if (res.estado === 'error') {
    console.error(`[DOC_ACADEMICO] etapa=${res.etapa} recuperable=${res.recuperable}: ${res.mensaje}`)
    if (res.etapa === 'contexto') return res.mensaje
    // Un ajuste que no se pudo aplicar nunca se presenta como realizado.

    if (r.esAjuste && res.etapa === 'valoracion') return `No pude aplicar el ajuste que pediste ${n.articulo === 'el' ? 'al' : `a ${n.articulo}`} ${n.nombre}${de}; la versión vigente se conserva sin cambios. ¿Quieres intentarlo de nuevo?`
    return res.recuperable
      ? `No pude terminar ${n.articulo} ${n.nombre}${de}. Intenta de nuevo en unos minutos; lo ya avanzado se conserva.`
      : `No fue posible preparar ${n.articulo} ${n.nombre}${de}.`
  }

  // Historial (fuente autorizada del texto). Reutilizar el mismo archivo no
  // duplica: el historial tiene un registro por archivo (23505).
  const { error: errorHistorial } = await ctx.sbDocente.from('documentos_generados').insert({
    user_id: ctx.docenteId, tipo: res.historial.tipo, titulo: res.historial.titulo, contenido: res.texto,
    grado: res.historial.grado, grupo: res.historial.grupo, origen: 'archivo',
    archivo_id: res.historial.archivoId, archivo_formato: res.historial.archivoFormato,
  })
  if (errorHistorial && errorHistorial.code !== '23505') console.error('[DOC_ACADEMICO] historial no guardado:', errorHistorial.message)

  const grupoAcademico = res.historial.grado || res.historial.grupo ? { grado: res.historial.grado ?? '', grupo: res.historial.grupo ?? '' } : undefined
  const tarjeta = (f: 'pdf' | 'word'): ArchivoGeneradoInfo => {
    const a = res.archivos[f]
    // Sin URL firmada persistida: Ver/Descargar se recuperan por archivoId
    // con la sesión vigente (propiedad y estado activo verificados).
    return { tipo: f, nombre: a.nombre, url: '', archivoId: a.archivoId, tamanoBytes: a.tamanoBytes, tipoDocumento: tipo, referente: res.referente, ...(grupoAcademico ? { grupoAcademico } : {}) }
  }
  const ajuste = res.valoracion.ajuste
  const avisos = [
    ajuste === 'sin_cambios' ? `Ya cumplía con lo que pides, así que no hubo cambios y conservé la versión ${res.valoracion.numero}.`
      : ajuste === 'no_aplicable' ? 'Todavía no tiene evidencia suficiente para ajustar su redacción.'
      : res.valoracion.reutilizada && !ajuste ? 'Es la versión vigente; sus evidencias no han cambiado.' : null,
    res.valoracion.preferenciasConservadas?.length ? `Lo actualicé con las evidencias nuevas y conservé tus preferencias: ${res.valoracion.preferenciasConservadas.join(', ')}.` : null,
    res.valoracion.estado === 'evidencia_insuficiente' ? 'Incluye la información disponible e indica lo que todavía falta.'
      : res.valoracion.suficiencia === 'parcial' ? 'La información disponible aún es limitada, así que la valoración es prudente.' : null,
  ].filter(Boolean).join(' ')
  const alcanceTexto = r.etiquetaAlcance === 'el ciclo escolar' ? 'ciclo escolar (evidencias hasta hoy)' : r.etiquetaAlcance
  // Reporte grupal: el grupo por su grado y grupo («del grupo 3° A»).
  const grado = res.historial.grado ? `${res.historial.grado}${res.historial.grado.includes('°') ? '' : '°'}` : ''
  const deGrupo = tipo === 'reporte_grupal' && (grado || res.historial.grupo) ? ` ${[grado, res.historial.grupo].filter(Boolean).join(' ')}` : de
  // Ajuste real sobre la versión vigente (ajuste_docente) frente a una
  // generación desde cero porque cambiaron los datos o las evidencias
  // (origen generada aunque se haya pedido ajustar). Una solicitud normal que
  // crea una versión posterior a la primera también es una generación nueva.
  const regenerada = (ajuste === 'aplicado' && res.valoracion.origen === 'generada')
    || (!ajuste && !res.valoracion.reutilizada && res.valoracion.numero > 1)
  const encabezado = regenerada ? `Listo. Generé ${n.articulo === 'la' ? 'una nueva' : 'un nuevo'} ${n.nombre}${deGrupo} con los datos actuales — ${alcanceTexto} (versión ${res.valoracion.numero}).`
    : ajuste === 'aplicado' ? `Listo. Ajusté ${n.articulo} ${n.nombre}${deGrupo} — ${alcanceTexto} (versión ${res.valoracion.numero}).`
    : ajuste ? `Revisé ${n.articulo} ${n.nombre}${deGrupo}.`
    : `Listo. ${capital(n.nombre)}${deGrupo} — ${alcanceTexto}.`
  const texto = avisos ? `${encabezado} ${avisos}` : encabezado
  return `${texto}\n${marcador(tarjeta('pdf'))}\n${marcador(tarjeta('word'))}`
}

// ---------------------------------------------------------------------------
// Copiar: texto desde el historial del docente, solo si el archivo sigue activo.
// ---------------------------------------------------------------------------
export type TextoAcademico = { ok: true; texto: string } | { ok: false; estado: 404 | 410 | 503; mensaje: string }
export async function textoDeDocumentoAcademico(sbServidor: SupabaseClient, sbDocente: SupabaseClient, docenteId: string, archivoId: string): Promise<TextoAcademico> {
  // Mismo criterio que Ver y Descargar: eliminado o inexistente → «ya no
  // está disponible»; un fallo de consulta es pasajero (nunca se confunde).
  const noDisponible: TextoAcademico = { ok: false, estado: 410, mensaje: MENSAJE_DOCUMENTO_NO_DISPONIBLE }
  const temporal: TextoAcademico = { ok: false, estado: 503, mensaje: MENSAJE_DOCUMENTO_FALLO_TEMPORAL }
  if (!UUID.test(docenteId) || !UUID.test(archivoId)) return { ok: false, estado: 404, mensaje: MENSAJE_DOCUMENTO_NO_DISPONIBLE }
  const { data: archivo, error: errorArchivo } = await sbServidor.from('archivos_generados').select('docente_id, ruta, estado').eq('id', archivoId).eq('docente_id', docenteId).maybeSingle()
  if (errorArchivo) return temporal
  const a = archivo as { docente_id: string; ruta: string; estado: string } | null
  if (!a || a.docente_id !== docenteId || a.ruta.split('/')[0] !== docenteId || a.ruta.split('/')[1] !== 'academicos') return { ok: false, estado: 404, mensaje: MENSAJE_DOCUMENTO_NO_DISPONIBLE }
  if (a.estado !== 'activo') return noDisponible
  const { data: hist, error: errorHist } = await sbDocente.from('documentos_generados').select('contenido').eq('archivo_id', archivoId).eq('user_id', docenteId).limit(1).maybeSingle()
  if (errorHist) return temporal
  const texto = (hist as { contenido?: string } | null)?.contenido
  return texto ? { ok: true, texto } : noDisponible
}
