// lib/vigilancia/referencias/consulta.ts
//
// Documentos de referencia en el Chat IA, sin llamadas adicionales de IA:
//   - resolverMenciones: documentos del catálogo nombrados por su nombre
//     oficial preciso en un texto (identificados, NO consultados).
//   - necesitaFundamentacion: la solicitud pide fundamentación oficial.
//   - recuperarEvidencia: antes de generar, fragmentos pertinentes del texto
//     canónico existente (selección local por términos), nunca el documento
//     completo; son la evidencia efectivamente consultada.
// Pertinencia: entidad y nivel/fase del contexto confirmado del docente.

import type { SupabaseClient } from '@supabase/supabase-js'
import { almacenServidor } from '../canonicoServidor'
import { obtenerTextoCanonico } from '../textoCanonico'
import type { Unidad } from '../textoOficial'
import { normalizarOficial } from './verificar'
import type { FuenteReferenciaOficial } from '@/lib/asistente/fuentesConfirmadas'

export type DocumentoReferencia = {
  id: string; identidad: string; versionId: string; storageRuta: string; titulo: string; url: string
  nombres: string[]; fases: number[]; niveles: string[]; entidad: string | null
  vigencia: 'vigente' | 'modificada' | 'derogada' | 'desconocida' | 'por_entrar_en_vigor'
  sucesor: { titulo: string; url: string } | null
}
export type ContextoPertinencia = { entidades: string[]; fase: number | null }
export type Fragmento = { documento: DocumentoReferencia; unidad: Pick<Unidad, 'id' | 'encabezado' | 'texto'>; puntaje: number }

// ---------- Catálogo (con caché por instancia) ----------
let cache: { en: number; docs: DocumentoReferencia[] } | null = null
const VIGENCIA_CACHE_MS = 10 * 60 * 1000

export async function catalogoReferencias(sb: SupabaseClient, ahora = Date.now()): Promise<DocumentoReferencia[]> {
  if (cache && ahora - cache.en < VIGENCIA_CACHE_MS) return cache.docs
  const d = await sb.from('documentos_oficiales').select('id, identidad, titulo, url, nombres, fases, niveles, entidad_fuente, vigencia_juridica, sucesor_id').eq('clase', 'referencia')
  if (d.error) throw new Error(d.error.message)
  const filas = (d.data ?? []) as { id: string; identidad: string; titulo: string; url: string; nombres: string[]; fases: number[]; niveles: string[]; entidad_fuente: string | null; vigencia_juridica: DocumentoReferencia['vigencia']; sucesor_id: string | null }[]
  const v = filas.length ? await sb.from('versiones_documento').select('id, documento_id, storage_ruta, detectada_en').in('documento_id', filas.map((f) => f.id)).order('detectada_en', { ascending: false }) : { data: [], error: null }
  if (v.error) throw new Error(v.error.message)
  const ultima = new Map<string, { id: string; storage_ruta: string }>()
  for (const x of (v.data ?? []) as { id: string; documento_id: string; storage_ruta: string }[]) if (!ultima.has(x.documento_id)) ultima.set(x.documento_id, x)
  const porId = new Map(filas.map((f) => [f.id, f]))
  const docs = filas.filter((f) => ultima.has(f.id)).map((f) => {
    const s = f.sucesor_id ? porId.get(f.sucesor_id) : null
    return { id: f.id, identidad: f.identidad, versionId: ultima.get(f.id)!.id, storageRuta: ultima.get(f.id)!.storage_ruta, titulo: f.titulo, url: f.url, nombres: f.nombres, fases: f.fases, niveles: f.niveles, entidad: f.entidad_fuente, vigencia: f.vigencia_juridica, sucesor: s ? { titulo: s.titulo, url: s.url } : null }
  })
  cache = { en: ahora, docs }
  return docs
}
export const reiniciarCacheReferencias = () => { cache = null }

// ---------- Menciones (puro) ----------
const escapar = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
// Siglas (LGE, CPEUM…): solo en mayúsculas y como palabra completa en el texto original.
const esSigla = (n: string) => /^[A-ZÑ]{3,8}$/.test(n)
export function resolverMenciones(texto: string, docs: DocumentoReferencia[]): DocumentoReferencia[] {
  const t = normalizarOficial(texto)
  return docs.filter((d) => d.nombres.some((n) => esSigla(n)
    ? new RegExp(`(^|[^A-ZÑa-zñ])${escapar(n)}([^A-ZÑa-zñ]|$)`).test(texto)
    : new RegExp(`(^|[^a-z0-9])${escapar(normalizarOficial(n))}([^a-z0-9]|$)`).test(t)))
}

export function esPertinente(d: DocumentoReferencia, c: ContextoPertinencia): boolean {
  if (d.entidad && !c.entidades.includes(d.entidad)) return false
  return !d.fases.length || c.fase === null || d.fases.includes(c.fase)
}

// Fase de aprendizaje del grupo activo (solo con nivel inequívoco).
export function faseDelGrupo(niveles: string[], grado: string | null | undefined): number | null {
  const n = [...new Set(niveles)]
  if (n.length !== 1) return null
  if (n[0] === 'inicial') return 1
  if (n[0] === 'preescolar') return 2
  if (n[0] === 'secundaria') return 6
  const g = Number(String(grado ?? '').match(/[1-6]/)?.[0])
  if (n[0] !== 'primaria' || !g) return null
  return g <= 2 ? 3 : g <= 4 ? 4 : 5
}

// La solicitud pide fundamentación oficial: la marca el clasificador, nombra
// un documento del catálogo o pregunta qué establece un instrumento oficial.
const PIDE_FUNDAMENTO = /\b(que|como) (dice|establece|senala|indica|marca|define|plantea|dispone|norma)\b.{0,80}\b(plan|programa|acuerdo|ley|lineamiento|norma|calendario|constitucion|articulo|sep)\b|\bsegun (el|la|los|las) (plan|programa|acuerdo|ley|lineamientos?|norma|constitucion|sep)\b|\bfundament/
export function necesitaFundamentacion(mensaje: string, requiereConsultaOficial: boolean, mencionados: DocumentoReferencia[]): boolean {
  return requiereConsultaOficial || mencionados.length > 0 || PIDE_FUNDAMENTO.test(normalizarOficial(mensaje))
}

// ---------- Selección de fragmentos (puro) ----------
const VACIAS = new Set('de la el los las y o u a en por para con sin del al que se su sus un una unos unas es son lo como mas pero ya le les me mi tu ni si no hay este esta estos estas ese esa eso cual cuales qué dice establece segun sobre entre muy tambien'.split(' '))
// Palabras que nombran el instrumento (no su contenido): no puntúan un fragmento.
const INSTRUMENTO = new Set('acuerdo acuerdos numero ley leyes articulo articulos plan planes programa programas documento documentos norma normas sep secretaria'.split(' '))
const terminos = (t: string) => normalizarOficial(t).replace(/[^a-z0-9ñ/ ]/g, ' ').split(' ').filter((w) => w.length > 2 && !VACIAS.has(w))
const terminosDeContenido = (t: string) => terminos(t).filter((w) => !INSTRUMENTO.has(w))

// Título o encabezado editorial (no contenido): mayúsculas sostenidas o la
// línea de publicación del DOF.
const esEncabezadoEditorial = (u: Pick<Unidad, 'texto'>) => {
  const t = u.texto.trim()
  const letras = t.replace(/[^A-Za-zÁÉÍÓÚÑáéíóúñ]/g, '')
  return /^DOF:\s*\d{2}\/\d{2}\/\d{4}/.test(t) || (t.length < 600 && letras.length > 20 && letras === letras.toUpperCase())
}

// BM25 sobre las unidades del texto canónico; solo unidades de contenido y,
// si la pregunta tiene varios términos, con al menos dos coincidencias.
export function seleccionarFragmentos(mensaje: string, unidadesPorDocumento: { documento: DocumentoReferencia; unidades: Pick<Unidad, 'id' | 'encabezado' | 'texto'>[] }[], max = 4): Fragmento[] {
  const q = [...new Set(terminosDeContenido(mensaje))]
  if (!q.length) return []
  const todas = unidadesPorDocumento.flatMap((x) => x.unidades.filter((u) => !esEncabezadoEditorial(u)).map((u) => ({ documento: x.documento, unidad: u, tokens: terminos(`${u.encabezado ?? ''} ${u.texto}`) })))
  if (!todas.length) return []
  const n = todas.length
  const promedio = todas.reduce((t, u) => t + u.tokens.length, 0) / n
  const df = new Map(q.map((w) => [w, todas.filter((u) => u.tokens.includes(w)).length]))
  const minimo = q.length >= 2 ? 2 : 1
  // Términos de TEMA: los de la pregunta que no son parte del nombre de los
  // documentos consultados. Si existen, cada fragmento debe contener alguno
  // (coincidir solo con el nombre del documento no es evidencia del tema).
  const nombresDocs = new Set(unidadesPorDocumento.flatMap((x) => terminos(`${x.documento.titulo} ${x.documento.nombres.join(' ')}`)))
  const tema = q.filter((w) => !nombresDocs.has(w))
  const puntuados = todas.map((u) => {
    let coincidencias = 0
    const puntaje = q.reduce((s, w) => {
      const tf = u.tokens.filter((x) => x === w).length
      if (!tf) return s
      coincidencias++
      const idf = Math.log(1 + (n - (df.get(w) ?? 0) + 0.5) / ((df.get(w) ?? 0) + 0.5))
      return s + idf * (tf * 2.2) / (tf + 1.2 * (0.25 + 0.75 * (u.tokens.length / (promedio || 1))))
    }, 0)
    return { documento: u.documento, unidad: u.unidad, puntaje, coincidencias, conTema: !tema.length || tema.some((w) => u.tokens.includes(w)) }
  }).filter((x) => x.puntaje > 0 && x.coincidencias >= minimo && x.conTema)
  // Solo los claramente pertinentes: lejos del mejor fragmento no es evidencia.
  const mejor = Math.max(0, ...puntuados.map((x) => x.puntaje))
  return puntuados.filter((x) => x.puntaje >= mejor * 0.4).sort((a, b) => b.puntaje - a.puntaje).slice(0, max).map(({ documento, unidad, puntaje }) => ({ documento, unidad, puntaje }))
}

const VIGENCIA_TEXTO: Record<DocumentoReferencia['vigencia'], string> = {
  vigente: 'vigente', modificada: 'vigente con modificaciones', derogada: 'derogado (referencia histórica)', desconocida: 'vigencia no confirmada', por_entrar_en_vigor: 'por entrar en vigor',
}
export const vigenciaLegible = (d: DocumentoReferencia) => VIGENCIA_TEXTO[d.vigencia] + (d.vigencia === 'derogada' && d.sucesor ? `; lo sustituye: ${d.sucesor.titulo}` : '')

const MAX_CARACTERES_FRAGMENTO = 900
export function bloqueEvidencia(fragmentos: Fragmento[]): string {
  if (!fragmentos.length) return ''
  const lineas = fragmentos.map((f, i) => `[${i + 1}] ${f.documento.titulo} — ${vigenciaLegible(f.documento)}${f.unidad.encabezado ? ` — ${f.unidad.encabezado}` : ''}\n«${f.unidad.texto.replace(/\s+/g, ' ').trim().slice(0, MAX_CARACTERES_FRAGMENTO)}»`)
  return `EVIDENCIA DOCUMENTAL OFICIAL CONSULTADA (fragmentos del texto oficial verificado; lo que afirmes de estos documentos debe salir de aquí; si no alcanza, dilo; no cites artículos, fechas ni contenidos que no estén en los fragmentos; un documento derogado solo es referencia histórica):\n${lineas.join('\n\n')}`
}

// ---------- Recuperación (servidor) ----------
const unidadesCache = new Map<string, Pick<Unidad, 'id' | 'encabezado' | 'texto'>[]>()
async function unidadesDe(sbServicio: SupabaseClient, d: DocumentoReferencia): Promise<Pick<Unidad, 'id' | 'encabezado' | 'texto'>[]> {
  const enCache = unidadesCache.get(d.versionId)
  if (enCache) return enCache
  const r = await obtenerTextoCanonico(almacenServidor(sbServicio, false), { identidad: d.identidad, documentoId: d.id, versionId: d.versionId, novedadId: null }, { principal: { ruta: d.storageRuta, url: d.url }, adjuntos: [] })
  const unidades = (r?.canonico.unidades ?? []).map((u) => ({ id: u.id, encabezado: u.encabezado, texto: u.texto }))
  if (unidadesCache.size > 30) unidadesCache.delete(unidadesCache.keys().next().value as string)
  unidadesCache.set(d.versionId, unidades)
  return unidades
}

// Documentos a consultar: los nombrados en el mensaje; si no nombra ninguno,
// los pertinentes cuyo título o nombres comparten términos con la pregunta.
export function documentosParaConsultar(mensaje: string, docs: DocumentoReferencia[], mencionados: DocumentoReferencia[], c: ContextoPertinencia, max = 2): DocumentoReferencia[] {
  if (mencionados.length) return mencionados.slice(0, max)
  const q = new Set(terminos(mensaje))
  return docs.filter((d) => esPertinente(d, c) && d.vigencia !== 'derogada')
    .map((d) => ({ d, s: terminos(`${d.titulo} ${d.nombres.join(' ')}`).filter((w) => q.has(w)).length }))
    .filter((x) => x.s >= 2).sort((a, b) => b.s - a.s).slice(0, max).map((x) => x.d)
}

export async function recuperarEvidencia(sbServicio: SupabaseClient, mensaje: string, docs: DocumentoReferencia[], mencionados: DocumentoReferencia[], c: ContextoPertinencia): Promise<Fragmento[]> {
  const elegidos = documentosParaConsultar(mensaje, docs, mencionados, c)
  if (!elegidos.length) return []
  const unidades = await Promise.all(elegidos.map(async (d) => ({ documento: d, unidades: await unidadesDe(sbServicio, d) })))
  return seleccionarFragmentos(mensaje, unidades)
}

// ---------- Fuentes confirmadas (metadata del servidor) ----------
export function fuentesDeFragmentos(fragmentos: Fragmento[], consultadoEn: string): FuenteReferenciaOficial[] {
  const porDoc = new Map<string, Fragmento[]>()
  for (const f of fragmentos) porDoc.set(f.documento.id, [...(porDoc.get(f.documento.id) ?? []), f])
  return [...porDoc.values()].map((fs) => ({ ...fuenteBase(fs[0].documento, consultadoEn), consultada: true, unidades: fs.map((f) => f.unidad.id).slice(0, 12) }))
}
export const fuenteMencionada = (d: DocumentoReferencia, consultadoEn: string): FuenteReferenciaOficial => ({ ...fuenteBase(d, consultadoEn), consultada: false, unidades: [] })
function fuenteBase(d: DocumentoReferencia, consultadoEn: string) {
  return { tipo: 'referencia_oficial' as const, documentoId: d.id, versionId: d.versionId, titulo: d.titulo, url: d.url, vigencia: d.vigencia, sucesor: d.sucesor, consultadoEn }
}
