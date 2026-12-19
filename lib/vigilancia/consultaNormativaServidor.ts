// lib/vigilancia/consultaNormativaServidor.ts
//
// SERVER-ONLY. Lectura de la memoria normativa central para una consulta
// normativa (etapa 3B-3b): solo lectura, con la sesión del docente (RLS) para
// sus datos y para la memoria central (legible por cualquier docente), y con
// el almacenamiento privado solo para el texto oficial de una publicación ya
// resuelta. Nada se escribe ni se duplica.

import type { SupabaseClient } from '@supabase/supabase-js'
import { construirPerfil, type PerfilEntrega, type PublicacionCentral } from './entrega'
import { construirPaquete, intencionDocumentalNueva, referenciaDeMensaje, resolverPorNombre, resolverReferencia, sinTerminosPropios, textoResolucion, type Candidato, type DatosPublicacion, type FuenteNormativa, type MensajeReferente, type Objetivo, type Paquete, type ReferenciaNormativa } from './consultaNormativa'
import { leerFuenteConfirmada, leerFuenteNormativa, leerFuenteOpciones, type FuenteConfirmada, type FuenteOpcionesNormativas, type FuenteReferenciaOficial } from '../asistente/fuentesConfirmadas'
import { obtenerTextoCanonico, type AlmacenCanonico, type OrigenCanonico } from './textoCanonico'
import { fuentesDeNovedad } from './canonicoServidor'
import type { Unidad } from './textoOficial'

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

// Datos de la versión EXACTA referida: metadatos, análisis y TEXTO CANÓNICO
// (lib/vigilancia/textoCanonico.ts): el guardado si existe; si no, se
// construye desde los originales (sin IA) y se guarda sin sobrescribir.
export async function cargarPublicacion(sb: SupabaseClient, almacen: AlmacenCanonico, objetivo: Objetivo): Promise<(DatosPublicacion & { canonico: { origen: OrigenCanonico | 'sin_texto'; cobertura: string; caracteres: number } }) | null> {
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
  let canonico: { origen: OrigenCanonico | 'sin_texto'; cobertura: string; caracteres: number } = { origen: 'sin_texto', cobertura: 'vacia', caracteres: 0 }
  if (n.data.texto_ruta) {
    const o = await obtenerTextoCanonico(almacen, { identidad: d.identidad, documentoId: d.id, versionId: n.data.version_id, novedadId: n.data.id }, fuentesDeNovedad({ texto_ruta: n.data.texto_ruta, analisis: n.data.analisis }, d.url))
    if (o) {
      unidades = o.canonico.unidades
      canonico = { origen: o.origen, cobertura: o.canonico.cobertura.estado, caracteres: o.canonico.cobertura.caracteres }
    }
  }
  return { objetivo: { ...objetivo, documentoId: d.id, novedadId: n.data.id }, publicacion, unidades, versionVigenteId: vigente.data?.id ?? null, coberturaTexto: canonico.cobertura as DatosPublicacion['coberturaTexto'], canonico }
}

// ============ Orquestación de un turno normativo ============

export type PreparacionNormativa =
  | { tipo: 'respuesta'; texto: string; motivo: string; fuentes: FuenteConfirmada[] }
  | { tipo: 'evidencia'; paquete: Paquete; via: string; recuperacionMs: number; canonico: { origen: string; cobertura: string; caracteres: number } }
  // Sin la publicación en la memoria: el turno sigue con la consulta oficial
  // externa (misma llamada conversacional), nunca con una sustituta.
  | { tipo: 'sin_memoria'; motivo: string }
  // La anáfora se refiere a un documento oficial de referencia (consulta
  // ordinaria): la ruta reconstruye su evidencia (validada en el servidor).
  | { tipo: 'referencia'; referencia: FuenteReferenciaOficial; motivo: string }

// Alternativas de una aclaración, verificadas en la memoria central.
async function opcionesVerificadas(sb: SupabaseClient, o: FuenteOpcionesNormativas): Promise<Objetivo[]> {
  const r = await sb.from('novedades_oficiales').select('id, documento_id, version_id').in('version_id', o.opciones.map((x) => x.versionId))
  if (r.error) return []
  const porVersion = new Map((r.data ?? []).map((x) => [x.version_id, x]))
  return o.opciones.flatMap((x) => { const v = porVersion.get(x.versionId); return v ? [{ novedadId: v.id, documentoId: v.documento_id, versionId: v.version_id, entregaId: null }] : [] })
}

// Resuelve la referencia con las identidades VERIFICADAS en la base (las
// referencias del cliente solo dicen dónde buscar) y arma la evidencia
// selectiva. modo 'memoria_primero': pregunta oficial general; solo cuenta
// una coincidencia exacta o fuerte por nombre o identificador; si no la hay,
// el turno sigue con la consulta oficial externa.
export async function prepararConsultaNormativa(p: {
  sb: SupabaseClient; docenteId: string; almacen: AlmacenCanonico; mensaje: string
  referencia: ReferenciaNormativa | null; referentes: unknown; modo?: 'consulta' | 'memoria_primero'
}): Promise<PreparacionNormativa> {
  const inicio = Date.now()
  if (p.modo === 'memoria_primero') {
    const r = resolverPorNombre(p.mensaje, await candidatosNormativos(p.sb), { estricto: true })
    if (r.estado !== 'resuelta') return { tipo: 'sin_memoria', motivo: r.estado }
    return evidenciaDe(p, r.objetivo, r.via, inicio)
  }
  const lista = Array.isArray(p.referentes) ? p.referentes.slice(0, 6) : []
  const idsEntrega = lista.map((x) => (x as { entrega?: unknown })?.entrega).filter((x): x is string => typeof x === 'string')
  const entregas = new Map((await entregasVerificadas(p.sb, p.docenteId, idsEntrega)).map((e) => [e.id, e]))
  // Historial mínimo en orden cronológico (el cliente lo envía del más reciente al más antiguo).
  const mensajes: MensajeReferente[] = []
  let consultaPrevia: string | null = null
  for (const x of [...lista].reverse()) {
    const id = (x as { entrega?: unknown })?.entrega
    if (typeof id === 'string' && entregas.has(id)) {
      const e = entregas.get(id)!
      mensajes.push({ rol: 'asistente', novedadesOficiales: { entrega: e.id, novedades: e.novedades, versiones: e.versiones } })
      continue
    }
    const o = leerFuenteOpciones((x as { opciones?: unknown })?.opciones)
    if (o) { const v = await opcionesVerificadas(p.sb, o); if (v.length) { mensajes.push({ rol: 'asistente', opciones: v, consulta: o.consulta }); consultaPrevia = o.consulta ?? null }; continue }
    // Referencia oficial de una consulta ordinaria: solo su lugar en el orden;
    // la identidad, la versión y las unidades se validan al reconstruirla.
    const r = leerFuenteConfirmada((x as { referencia?: unknown })?.referencia)
    if (r?.tipo === 'referencia_oficial') { mensajes.push({ rol: 'asistente', referenciaOficial: r }); continue }
    const f = leerFuenteNormativa((x as { fuente?: unknown })?.fuente)
    const verificada = f ? await fuenteVerificada(p.sb, f) : null
    if (verificada) mensajes.push({ rol: 'asistente', fuenteNormativa: verificada })
  }
  // Una descripción explícita o un identificador en el mensaje mandan sobre
  // la anáfora; sin referencia, la anáfora solo si hay a qué referirse.
  const local = referenciaDeMensaje(p.mensaje)
  let referencia: ReferenciaNormativa = p.referencia ?? local
  if (referencia.tipo === 'anafora' && local.tipo === 'nombre') referencia = local
  if (referencia.tipo === 'ninguna') referencia = local.tipo !== 'ninguna' ? local : mensajes.length ? { tipo: 'anafora' } : { tipo: 'nombre', texto: p.mensaje }
  // Una anáfora que no viene del propio mensaje («ese acuerdo») no sustituye
  // una publicación nombrada en él: se comprueba contra la memoria.
  const verificarAnafora = referencia.tipo === 'anafora' && local.tipo !== 'anafora' && mensajes.length > 0
  const candidatos = referencia.tipo === 'nombre' || verificarAnafora ? await candidatosNormativos(p.sb) : []
  let resolucion = resolverReferencia(mensajes, referencia, candidatos, { identificadoresDe: p.mensaje })
  if (verificarAnafora && resolucion.estado === 'resuelta') {
    const nueva = intencionDocumentalNueva(p.mensaje, candidatos, resolucion.objetivo)
    if (nueva) { console.log(`[CONSULTA_NORMATIVA] anafora_sustituida motivo=publicacion_nombrada resultado=${nueva.estado}`); resolucion = nueva }
  }
  // «El segundo»: la intención es la de la pregunta que originó las alternativas.
  const pregunta = consultaPrevia && (resolucion.estado === 'resuelta' && (resolucion.via === 'ordinal' || resolucion.via === 'anafora')) && sinTerminosPropios(p.mensaje) ? `${consultaPrevia} ${p.mensaje}` : p.mensaje
  if (resolucion.estado === 'resuelta') return evidenciaDe({ ...p, mensaje: pregunta }, resolucion.objetivo, resolucion.via, inicio)
  if (resolucion.estado === 'referencia') return { tipo: 'referencia', referencia: resolucion.referencia, motivo: 'anafora' }
  if (resolucion.estado === 'no_encontrada' && referencia.tipo === 'nombre') return { tipo: 'sin_memoria', motivo: 'no_encontrada' }
  const titulos = new Map<string, string>()
  if (resolucion.estado === 'ambigua') {
    const versiones = resolucion.candidatos.map((c) => c.versionId)
    const n = await p.sb.from('novedades_oficiales').select('version_id, documento_id').in('version_id', versiones)
    const docs = n.data?.length ? await p.sb.from('documentos_oficiales').select('id, titulo').in('id', n.data.map((x) => x.documento_id)) : { data: [] }
    const porDoc = new Map((docs.data ?? []).map((d) => [d.id, d.titulo as string]))
    for (const x of n.data ?? []) titulos.set(x.version_id, porDoc.get(x.documento_id) ?? '')
    // Las alternativas quedan como referente persistente («el segundo»).
    const opciones: FuenteOpcionesNormativas = { tipo: 'normativa_opciones', opciones: resolucion.candidatos.map((c) => ({ novedadId: c.novedadId, documentoId: c.documentoId, versionId: c.versionId })), consultadoEn: new Date().toISOString(), consulta: p.mensaje.trim().slice(0, 300) }
    return { tipo: 'respuesta', texto: textoResolucion(resolucion, titulos), motivo: 'ambigua', fuentes: [opciones] }
  }
  return { tipo: 'respuesta', texto: textoResolucion(resolucion, titulos), motivo: resolucion.estado, fuentes: [] }
}

async function evidenciaDe(p: { sb: SupabaseClient; docenteId: string; almacen: AlmacenCanonico; mensaje: string }, objetivo: Objetivo, via: string, inicio: number): Promise<PreparacionNormativa> {
  const datos = await cargarPublicacion(p.sb, p.almacen, objetivo)
  if (!datos) return { tipo: 'respuesta', texto: 'No pude consultar esa publicación en la memoria normativa en este momento. Intenta de nuevo en unos segundos.', motivo: 'sin_datos', fuentes: [] }
  const perfil = await cargarPerfilEntrega(p.sb, p.docenteId)
  return { tipo: 'evidencia', paquete: construirPaquete(datos, p.mensaje, perfil), via, recuperacionMs: Date.now() - inicio, canonico: datos.canonico }
}
