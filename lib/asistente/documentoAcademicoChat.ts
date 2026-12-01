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
import type { TipoValoracion } from '../seguimiento/valoracionPedagogica'
import type { AlcancePeriodo } from '../documentGen/maquetaAcademica'
import type { ReferenteDocumental, ResultadoDocumentoAcademico, SolicitudDocumentoAcademico } from '../documentGen/generarDocumentoAcademico'
import { resolverPeriodoPorTexto } from './herramientasModulo'
import type { ArchivoGeneradoInfo } from './tipos'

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
  | { tipo: 'solicitud'; solicitud: Omit<SolicitudDocumentoAcademico, 'docenteId'>; sujeto: string | null; etiquetaAlcance: string }
  | { tipo: 'pregunta'; texto: string }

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
    if (er.alumno_ambiguo && er.opciones_alumno_ambiguo.length) {
      return { tipo: 'pregunta', texto: `Tengo más de un alumno que coincide: ${er.opciones_alumno_ambiguo.join(', ')}. ¿A cuál te refieres?` }
    }
    const resuelto = enGrupo(er.alumno_id)
    if (resuelto) { alumnoId = resuelto.alumno_id; sujeto = resuelto.nombre_completo }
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
  if (res.estado === 'error') {
    console.error(`[DOC_ACADEMICO] etapa=${res.etapa} recuperable=${res.recuperable}: ${res.mensaje}`)
    if (res.etapa === 'contexto') return res.mensaje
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
  const avisos = [
    res.valoracion.reutilizada ? 'Es la versión vigente; sus evidencias no han cambiado.' : null,
    res.valoracion.estado === 'evidencia_insuficiente' ? 'Incluye la información disponible e indica lo que todavía falta.'
      : res.valoracion.suficiencia === 'parcial' ? 'La información disponible aún es limitada, así que la valoración es prudente.' : null,
  ].filter(Boolean).join(' ')
  const texto = `Listo. ${capital(n.nombre)}${de} — ${r.etiquetaAlcance === 'el ciclo escolar' ? 'ciclo escolar (evidencias hasta hoy)' : r.etiquetaAlcance}.${avisos ? ` ${avisos}` : ''}`
  return `${texto}\n${marcador(tarjeta('pdf'))}\n${marcador(tarjeta('word'))}`
}

// ---------------------------------------------------------------------------
// Copiar: texto desde el historial del docente, solo si el archivo sigue activo.
// ---------------------------------------------------------------------------
export type TextoAcademico = { ok: true; texto: string } | { ok: false; estado: 404 | 410; mensaje: string }
export async function textoDeDocumentoAcademico(sbServidor: SupabaseClient, sbDocente: SupabaseClient, docenteId: string, archivoId: string): Promise<TextoAcademico> {
  const noDisponible: TextoAcademico = { ok: false, estado: 410, mensaje: 'Este documento ya no está disponible.' }
  if (!UUID.test(docenteId) || !UUID.test(archivoId)) return { ok: false, estado: 404, mensaje: 'Documento no encontrado.' }
  const { data: archivo } = await sbServidor.from('archivos_generados').select('docente_id, ruta, estado').eq('id', archivoId).eq('docente_id', docenteId).maybeSingle()
  const a = archivo as { docente_id: string; ruta: string; estado: string } | null
  if (!a || a.docente_id !== docenteId || a.ruta.split('/')[0] !== docenteId || a.ruta.split('/')[1] !== 'academicos') return { ok: false, estado: 404, mensaje: 'Documento no encontrado.' }
  if (a.estado !== 'activo') return noDisponible
  const { data: hist } = await sbDocente.from('documentos_generados').select('contenido').eq('archivo_id', archivoId).eq('user_id', docenteId).limit(1).maybeSingle()
  const texto = (hist as { contenido?: string } | null)?.contenido
  return texto ? { ok: true, texto } : noDisponible
}
