// lib/documentGen/documentosAcademicosDeAlumno.ts
//
// Hito 4d-3 — documentos académicos vigentes de un alumno para Lista
// (consulta y descarga, sin regresar a la conversación). Solo lectura.
// Se resuelven por la identidad académica canónica (valoraciones del
// docente, con RLS) y se verifican propietario, grupo, inscripción y ciclo;
// los archivos son los de ESA versión, activos y del docente (ruta derivada
// de la identidad, nunca buscada por nombre). Ver/Descargar usan la
// recuperación autenticada existente (/api/archivos/descargar).

import type { SupabaseClient } from '@supabase/supabase-js'

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const SLUG: Record<string, string> = { ficha_descriptiva: 'ficha-descriptiva', reporte_individual: 'reporte-individual' }

type FilaValoracion = { tipo: string; numero: number; clave: string; grupo_id: string; ciclo_escolar_id: string; inscripcion_id: string; alcance_tipo: string; periodo_id: string | null; creada_en: string }
export type DocumentoAcademicoDeAlumno = {
  tipo: 'ficha_descriptiva' | 'reporte_individual'
  numero: number
  alcance: string
  creadaEn: string
  archivos: { formato: 'pdf' | 'word'; archivoId: string; nombre: string; tamanoBytes: number }[]
}

// sb: cliente del docente (RLS); servidor: service role, solo para leer
// archivos_generados tras verificar la identidad académica.
export async function documentosAcademicosDeAlumno(sb: SupabaseClient, servidor: SupabaseClient, docenteId: string, alumnoId: string): Promise<DocumentoAcademicoDeAlumno[]> {
  if (!UUID.test(docenteId) || !UUID.test(alumnoId)) return []
  // Identidad académica canónica (RLS: solo valoraciones del docente).
  const { data: filas, error } = await sb.from('valoraciones_pedagogicas')
    .select('tipo, numero, clave, grupo_id, ciclo_escolar_id, inscripcion_id, alcance_tipo, periodo_id, creada_en')
    .eq('docente_id', docenteId).eq('alumno_id', alumnoId).in('tipo', Object.keys(SLUG)).eq('estado', 'completa')
    .order('creada_en', { ascending: false })
  if (error) throw new Error('No se pudieron consultar los documentos.')
  // Vigente por identidad (tipo, inscripción, alcance): la versión más reciente.
  const vigentes = new Map<string, FilaValoracion>()
  for (const f of (filas ?? []) as FilaValoracion[]) {
    const id = `${f.tipo}:${f.inscripcion_id}:${f.alcance_tipo}:${f.periodo_id ?? '-'}`
    if (!vigentes.has(id)) vigentes.set(id, f)
  }
  if (!vigentes.size) return []

  // Propietario, grupo, inscripción y ciclo.
  const inscripciones = [...new Set([...vigentes.values()].map((v) => v.inscripcion_id))]
  const [{ data: ins }, { data: periodos }] = await Promise.all([
    sb.from('inscripciones').select('id, alumno_id, grupo_id, ciclo_escolar_id, grupos!inner(docente_id)').in('id', inscripciones).eq('alumno_id', alumnoId).eq('grupos.docente_id', docenteId),
    sb.from('periodos_evaluacion').select('id, nombre').eq('docente_id', docenteId),
  ])
  const insValidas = new Map(((ins ?? []) as { id: string; alumno_id: string; grupo_id: string; ciclo_escolar_id: string }[]).filter((i) => i.alumno_id === alumnoId).map((i) => [i.id, i]))
  const nombrePeriodo = new Map(((periodos ?? []) as { id: string; nombre: string }[]).map((p) => [p.id, p.nombre]))

  const documentos: DocumentoAcademicoDeAlumno[] = []
  for (const v of vigentes.values()) {
    const i = insValidas.get(v.inscripcion_id)
    if (!i || i.grupo_id !== v.grupo_id || i.ciclo_escolar_id !== v.ciclo_escolar_id || !/^[0-9a-f]{64}$/.test(v.clave)) continue
    // Archivos de ESA valoración y versión: el prefijo incluye 12 hex de su
    // clave (alcance, sujeto y evidencias), así que nunca coincide con los de
    // otro trimestre o alcance con el mismo número de versión.
    const prefijo = `${docenteId}/academicos/${v.grupo_id}/${v.inscripcion_id}/${SLUG[v.tipo]}-v${v.numero}-${v.clave.slice(0, 12)}`
    const { data: archivos } = await servidor.from('archivos_generados').select('id, ruta, nombre, tamano_bytes, creado_en')
      .eq('docente_id', docenteId).eq('estado', 'activo').like('ruta', `${prefijo}%`).order('creado_en', { ascending: false })
    const porFormato = new Map<'pdf' | 'word', DocumentoAcademicoDeAlumno['archivos'][number]>()
    for (const a of (archivos ?? []) as { id: string; ruta: string; nombre: string; tamano_bytes: number }[]) {
      if (!a.ruta.startsWith(prefijo)) continue
      const formato = a.ruta.endsWith('.pdf') ? 'pdf' : a.ruta.endsWith('.docx') ? 'word' : null
      if (formato && !porFormato.has(formato)) porFormato.set(formato, { formato, archivoId: a.id, nombre: a.nombre, tamanoBytes: Number(a.tamano_bytes) })
    }
    if (!porFormato.size) continue
    documentos.push({
      tipo: v.tipo as DocumentoAcademicoDeAlumno['tipo'], numero: v.numero, creadaEn: v.creada_en,
      alcance: v.alcance_tipo === 'periodo' ? nombrePeriodo.get(v.periodo_id ?? '') ?? 'Periodo' : v.alcance_tipo === 'sin_periodo' ? 'Sin periodo asignado' : 'Ciclo escolar',
      archivos: [...porFormato.values()].sort((a, b) => (a.formato === b.formato ? 0 : a.formato === 'pdf' ? -1 : 1)),
    })
  }
  return documentos
}
