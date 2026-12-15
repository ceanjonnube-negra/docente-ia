// lib/vigilancia/consultaNormativaServidor.ts
//
// SERVER-ONLY. Lectura de la memoria normativa central para una consulta
// normativa (etapa 3B-3b): solo lectura, con la sesión del docente (RLS) para
// sus datos y para la memoria central (legible por cualquier docente), y con
// el almacenamiento privado solo para el texto oficial de una publicación ya
// resuelta. Nada se escribe ni se duplica.

import type { SupabaseClient } from '@supabase/supabase-js'
import { construirPerfil, type PerfilEntrega, type PublicacionCentral } from './entrega'
import { construirPaquete, referenciaDeMensaje, resolverReferencia, textoResolucion, type Candidato, type DatosPublicacion, type FuenteNormativa, type MensajeReferente, type Objetivo, type Paquete, type ReferenciaNormativa } from './consultaNormativa'
import { leerFuenteNormativa } from '../asistente/fuentesConfirmadas'
import { extraerPaginas, segmentar, unirDocumentos, type Unidad } from './textoOficial'

// Perfil del docente con datos confirmados (perfil, instituciones y TODOS
// sus grupos activos). Compartido por la entrega y la consulta normativa.
export async function cargarPerfilEntrega(sb: SupabaseClient, docenteId: string): Promise<PerfilEntrega> {
  const [perfil, vinculos, grupos] = await Promise.all([
    sb.from('perfiles_docentes').select('estado, nivel, rol, institucion_id').eq('id', docenteId).maybeSingle(),
    sb.from('docente_instituciones').select('institucion_id').eq('docente_id', docenteId),
    sb.from('grupos').select('institucion_id, nivel_educativo').eq('docente_id', docenteId).eq('activo', true),
  ])
  const error = perfil.error ?? vinculos.error ?? grupos.error
  if (error) throw new Error(error.message)
  const ids = [...new Set([perfil.data?.institucion_id, ...(vinculos.data ?? []).map((v) => v.institucion_id), ...(grupos.data ?? []).map((g) => g.institucion_id)].filter(Boolean))]
  const instituciones = ids.length ? await sb.from('instituciones').select('estado').in('id', ids) : { data: [], error: null }
  if (instituciones.error) throw new Error(instituciones.error.message)
  return construirPerfil({ perfil: perfil.data ?? null, instituciones: instituciones.data ?? [], gruposActivos: grupos.data ?? [] })
}

// Entregas referidas por la conversación, verificadas en la base: solo las
// del docente, con sus novedades y versiones REGISTRADAS (no las del cliente).
export async function entregasVerificadas(sb: SupabaseClient, docenteId: string, ids: string[]): Promise<{ id: string; novedades: string[]; versiones: string[] }[]> {
  const validos = ids.filter((x) => /^novedades-[a-z0-9]{6,40}$/.test(x)).slice(0, 5)
  if (!validos.length) return []
  const r = await sb.from('entregas_novedades').select('id, novedades, versiones').eq('docente_id', docenteId).in('id', validos)
  if (r.error) throw new Error(r.error.message)
  const porId = new Map((r.data ?? []).map((e) => [e.id, e]))
  return validos.map((id) => porId.get(id)).filter((e): e is { id: string; novedades: string[]; versiones: string[] } => !!e)
}

// Una fuente normativa referida por el cliente se acepta solo si su novedad
// y su versión existen en la memoria central.
export async function fuenteVerificada(sb: SupabaseClient, f: FuenteNormativa): Promise<FuenteNormativa | null> {
  if (!f.novedadId) return null
  const r = await sb.from('novedades_oficiales').select('id, documento_id, version_id').eq('id', f.novedadId).maybeSingle()
  return !r.error && r.data && r.data.version_id === f.versionId ? { ...f, documentoId: r.data.documento_id } : null
}

// Candidatos para la búsqueda por nombre o tema: publicaciones con análisis
// (verificado o en revisión) de la memoria central.
export async function candidatosNormativos(sb: SupabaseClient, limite = 300): Promise<Candidato[]> {
  const n = await sb.from('novedades_oficiales').select('id, documento_id, version_id, analisis').in('estado_central', ['publicable', 'pendiente_revision']).order('detectada_en', { ascending: false }).limit(limite)
  if (n.error) throw new Error(n.error.message)
  const ids = [...new Set((n.data ?? []).map((x) => x.documento_id))]
  const d = ids.length ? await sb.from('documentos_oficiales').select('id, titulo, dependencia, identidad').in('id', ids) : { data: [], error: null }
  if (d.error) throw new Error(d.error.message)
  const porId = new Map((d.data ?? []).map((x) => [x.id, x]))
  return (n.data ?? []).flatMap((x) => {
    const doc = porId.get(x.documento_id)
    return doc ? [{ novedadId: x.id, documentoId: x.documento_id, versionId: x.version_id, titulo: doc.titulo, dependencia: doc.dependencia, identidad: doc.identidad, resumen: (x.analisis as { resumen?: string } | null)?.resumen }] : []
  })
}

export type Almacen = { descargar: (ruta: string) => Promise<Buffer | null> }

// Datos de la versión EXACTA referida: metadatos, análisis, texto oficial
// segmentado (mismas claves U# del análisis, incluidos los anexos
// analizados) y la versión vigente del documento.
export async function cargarPublicacion(sb: SupabaseClient, almacen: Almacen, objetivo: Objetivo): Promise<DatosPublicacion | null> {
  const consulta = sb.from('novedades_oficiales').select('id, documento_id, version_id, estado_central, triaje, analisis, fecha_publicacion, texto_ruta')
  const n = objetivo.novedadId ? await consulta.eq('id', objetivo.novedadId).maybeSingle() : await consulta.eq('version_id', objetivo.versionId).limit(1).maybeSingle()
  if (n.error || !n.data || n.data.version_id !== objetivo.versionId) return null
  const [doc, vigente] = await Promise.all([
    sb.from('documentos_oficiales').select('id, identidad, fuente, titulo, dependencia, url, entidad_fuente, vigencia_juridica, fecha_entrada_vigor').eq('id', n.data.documento_id).maybeSingle(),
    sb.from('versiones_documento').select('id').eq('documento_id', n.data.documento_id).order('detectada_en', { ascending: false }).limit(1).maybeSingle(),
  ])
  if (doc.error || !doc.data) return null
  const d = doc.data
  const publicacion: PublicacionCentral = {
    novedad_id: n.data.id, documento_id: d.id, version_id: n.data.version_id, identidad: d.identidad, fuente: d.fuente, titulo: d.titulo, dependencia: d.dependencia, url: d.url,
    fecha_publicacion: n.data.fecha_publicacion, entidad_fuente: d.entidad_fuente, estado_central: n.data.estado_central, triaje: n.data.triaje, analisis: n.data.analisis,
    vigencia_juridica: d.vigencia_juridica, fecha_entrada_vigor: d.fecha_entrada_vigor,
  }
  let unidades: Unidad[] = []
  if (n.data.texto_ruta) {
    const principal = await almacen.descargar(n.data.texto_ruta)
    if (principal) {
      const documentos: { documento: string | null; unidades: Unidad[] }[] = [{ documento: null, unidades: segmentar((await extraerPaginas(principal, '', d.url)).paginas) }]
      const adjuntos = ((n.data.analisis as { cobertura?: { adjuntos?: { estado: string; ruta?: string; nombre: string; url: string }[] } } | null)?.cobertura?.adjuntos ?? []).filter((a) => a.estado === 'analizado' && a.ruta)
      for (const a of adjuntos) {
        const cuerpo = await almacen.descargar(a.ruta!)
        if (cuerpo) documentos.push({ documento: a.nombre, unidades: segmentar((await extraerPaginas(cuerpo, 'application/pdf', a.url)).paginas) })
      }
      unidades = unirDocumentos(documentos)
    }
  }
  return { objetivo: { ...objetivo, documentoId: d.id, novedadId: n.data.id }, publicacion, unidades, versionVigenteId: vigente.data?.id ?? null }
}

// ============ Orquestación de un turno normativo (3B-3b) ============

export type PreparacionNormativa =
  | { tipo: 'respuesta'; texto: string; motivo: string }
  | { tipo: 'evidencia'; paquete: Paquete; via: string; recuperacionMs: number }

// Resuelve la referencia con las identidades VERIFICADAS en la base (las
// referencias del cliente solo dicen dónde buscar) y arma la evidencia
// selectiva. Si no se resuelve, responde de forma determinista (sin IA).
export async function prepararConsultaNormativa(p: {
  sb: SupabaseClient; docenteId: string; almacen: Almacen; mensaje: string
  referencia: ReferenciaNormativa | null; referentes: unknown
}): Promise<PreparacionNormativa> {
  const inicio = Date.now()
  const lista = Array.isArray(p.referentes) ? p.referentes.slice(0, 6) : []
  const idsEntrega = lista.map((x) => (x as { entrega?: unknown })?.entrega).filter((x): x is string => typeof x === 'string')
  const entregas = new Map((await entregasVerificadas(p.sb, p.docenteId, idsEntrega)).map((e) => [e.id, e]))
  // Historial mínimo en orden cronológico (el cliente lo envía del más reciente al más antiguo).
  const mensajes: MensajeReferente[] = []
  for (const x of [...lista].reverse()) {
    const id = (x as { entrega?: unknown })?.entrega
    if (typeof id === 'string' && entregas.has(id)) {
      const e = entregas.get(id)!
      mensajes.push({ rol: 'asistente', novedadesOficiales: { entrega: e.id, novedades: e.novedades, versiones: e.versiones } })
      continue
    }
    const f = leerFuenteNormativa((x as { fuente?: unknown })?.fuente)
    const verificada = f ? await fuenteVerificada(p.sb, f) : null
    if (verificada) mensajes.push({ rol: 'asistente', fuenteNormativa: verificada })
  }
  let referencia: ReferenciaNormativa = p.referencia ?? referenciaDeMensaje(p.mensaje)
  // Sin referencia explícita: lo recién tratado en la conversación, o el
  // nombre/tema que el mensaje menciona.
  if (referencia.tipo === 'ninguna') referencia = mensajes.length ? { tipo: 'anafora' } : { tipo: 'nombre', texto: p.mensaje }
  const candidatos = referencia.tipo === 'nombre' ? await candidatosNormativos(p.sb) : []
  const resolucion = resolverReferencia(mensajes, referencia, candidatos)
  if (resolucion.estado !== 'resuelta') {
    const titulos = new Map<string, string>()
    if (resolucion.estado === 'ambigua') {
      const versiones = resolucion.candidatos.map((c) => c.versionId)
      const n = await p.sb.from('novedades_oficiales').select('version_id, documento_id').in('version_id', versiones)
      const docs = n.data?.length ? await p.sb.from('documentos_oficiales').select('id, titulo').in('id', n.data.map((x) => x.documento_id)) : { data: [] }
      const porDoc = new Map((docs.data ?? []).map((d) => [d.id, d.titulo as string]))
      for (const x of n.data ?? []) titulos.set(x.version_id, porDoc.get(x.documento_id) ?? '')
    }
    return { tipo: 'respuesta', texto: textoResolucion(resolucion, titulos), motivo: resolucion.estado }
  }
  const datos = await cargarPublicacion(p.sb, p.almacen, resolucion.objetivo)
  if (!datos) return { tipo: 'respuesta', texto: 'No pude consultar esa publicación en la memoria normativa en este momento. Intenta de nuevo en unos segundos.', motivo: 'sin_datos' }
  const perfil = await cargarPerfilEntrega(p.sb, p.docenteId)
  return { tipo: 'evidencia', paquete: construirPaquete(datos, p.mensaje, perfil), via: resolucion.via, recuperacionMs: Date.now() - inicio }
}
