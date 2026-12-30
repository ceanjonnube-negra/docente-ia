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
import { obtenerTextoCanonico, type AlmacenCanonico, type OrigenCanonico } from '../textoCanonico'
import type { PaginaTexto, Unidad } from '../textoOficial'
import { normalizarOficial, PREFIJO_RECONOCIMIENTO } from './verificar'
import { esIlegible, esPreguntaCurricular, expandirTerminos, faseEnPregunta, raiz, seccionesDelPlan, unidadesCurriculares } from './curricular'
import { fuentesConEnlace, leerFuenteConfirmada, type FuenteConfirmada, type FuenteReferenciaOficial } from '@/lib/asistente/fuentesConfirmadas'
import { referenciaOficialMasReciente } from '@/lib/asistente/referentesNormativos'

export type DocumentoReferencia = {
  id: string; identidad: string; versionId: string; storageRuta: string; titulo: string; url: string
  nombres: string[]; fases: number[]; niveles: string[]; entidad: string | null; tipoActo: string | null
  // en_uso: reconocido como aplicable por un documento oficial posterior (no confirma vigencia integral).
  vigencia: 'vigente' | 'en_uso' | 'modificada' | 'derogada' | 'desconocida' | 'por_entrar_en_vigor'
  sucesor: { titulo: string; url: string } | null
  // Anexos verificados de la misma versión (con su URL directa).
  anexos: { nombre: string; url: string; ruta: string }[]
}
// Unidad recuperable: del documento principal, de un anexo (url propia) o
// curricular (campo · contenido · PDA de una fase).
export type UnidadReferencia = Pick<Unidad, 'id' | 'encabezado' | 'texto'> & { anexo?: { nombre: string; url: string } | null; curricular?: boolean }
export type ContextoPertinencia = { entidades: string[]; fase: number | null }
export type Fragmento = { documento: DocumentoReferencia; unidad: UnidadReferencia; puntaje: number }

// ---------- Catálogo (con caché por instancia) ----------
let cache: { en: number; docs: DocumentoReferencia[] } | null = null
const VIGENCIA_CACHE_MS = 10 * 60 * 1000

export async function catalogoReferencias(sb: SupabaseClient, ahora = Date.now()): Promise<DocumentoReferencia[]> {
  if (cache && ahora - cache.en < VIGENCIA_CACHE_MS) return cache.docs
  const d = await sb.from('documentos_oficiales').select('id, identidad, titulo, url, nombres, fases, niveles, entidad_fuente, vigencia_juridica, evidencia_vigencia, sucesor_id, tipo_acto').eq('clase', 'referencia')
  if (d.error) throw new Error(d.error.message)
  const filas = (d.data ?? []) as { id: string; identidad: string; titulo: string; url: string; nombres: string[]; fases: number[]; niveles: string[]; entidad_fuente: string | null; vigencia_juridica: DocumentoReferencia['vigencia']; evidencia_vigencia: string | null; sucesor_id: string | null; tipo_acto: string | null }[]
  const v = filas.length ? await sb.from('versiones_documento').select('id, documento_id, storage_ruta, detectada_en, procedencia').in('documento_id', filas.map((f) => f.id)).order('detectada_en', { ascending: false }) : { data: [], error: null }
  if (v.error) throw new Error(v.error.message)
  const ultima = new Map<string, { id: string; storage_ruta: string; procedencia: { anexos?: { nombre: string; url: string; ruta: string }[] } | null }>()
  for (const x of (v.data ?? []) as { id: string; documento_id: string; storage_ruta: string; procedencia: { anexos?: { nombre: string; url: string; ruta: string }[] } | null }[]) if (!ultima.has(x.documento_id)) ultima.set(x.documento_id, x)
  const porId = new Map(filas.map((f) => [f.id, f]))
  const docs = filas.filter((f) => ultima.has(f.id)).map((f) => {
    const s = f.sucesor_id ? porId.get(f.sucesor_id) : null
    const ver = ultima.get(f.id)!
    const vigencia: DocumentoReferencia['vigencia'] = f.vigencia_juridica === 'desconocida' && f.evidencia_vigencia?.startsWith(PREFIJO_RECONOCIMIENTO) ? 'en_uso' : f.vigencia_juridica
    return { id: f.id, identidad: f.identidad, versionId: ver.id, storageRuta: ver.storage_ruta, titulo: f.titulo, url: f.url, nombres: f.nombres, fases: f.fases, niveles: f.niveles, entidad: f.entidad_fuente, tipoActo: f.tipo_acto, vigencia, sucesor: s ? { titulo: s.titulo, url: s.url } : null,
      anexos: (ver.procedencia?.anexos ?? []).map((a) => ({ nombre: a.nombre, url: a.url, ruta: a.ruta })) }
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
  // Una pregunta curricular consulta el Plan y el programa de la fase (local, sin costo ni búsqueda externa).
  return requiereConsultaOficial || mencionados.length > 0 || PIDE_FUNDAMENTO.test(normalizarOficial(mensaje)) || esPreguntaCurricular(mensaje)
}

// ---------- Selección de fragmentos (puro) ----------
const VACIAS = new Set('de la el los las y o u a en por para con sin del al que se su sus un una unos unas es son lo como mas pero ya le les me mi tu ni si no hay este esta estos estas ese esa eso cual cuales qué dice establece segun sobre entre muy tambien'.split(' '))
// Palabras que nombran el instrumento (no su contenido): no puntúan un fragmento.
const INSTRUMENTO = new Set('acuerdo acuerdos numero ley leyes articulo articulos plan planes programa programas documento documentos norma normas sep secretaria'.split(' '))
const terminos = (t: string) => normalizarOficial(t).replace(/[^a-z0-9ñ/ ]/g, ' ').split(' ').filter((w) => w.length > 2 && !VACIAS.has(w))
const terminosDeContenido = (t: string) => terminos(t).filter((w) => !INSTRUMENTO.has(w))
// Tokens comparables: raíz singular (las equivalencias se agregan a la pregunta).
const tokensDe = (t: string) => terminos(t).map(raiz)

// Título o encabezado editorial (no contenido): mayúsculas sostenidas o la
// línea de publicación del DOF.
const esEncabezadoEditorial = (u: Pick<Unidad, 'texto'>) => {
  const t = u.texto.trim()
  const letras = t.replace(/[^A-Za-zÁÉÍÓÚÑáéíóúñ]/g, '')
  return /^DOF:\s*\d{2}\/\d{2}\/\d{4}/.test(t) || (t.length < 600 && letras.length > 20 && letras === letras.toUpperCase())
}

// BM25 sobre las unidades del texto canónico; solo unidades de contenido y,
// si la pregunta tiene varios términos, con al menos dos coincidencias.
export function seleccionarFragmentos(mensaje: string, unidadesPorDocumento: { documento: DocumentoReferencia; unidades: UnidadReferencia[] }[], max = 4): Fragmento[] {
  const q = expandirTerminos(terminosDeContenido(mensaje))
  if (!q.length) return []
  const todas = unidadesPorDocumento.flatMap((x) => x.unidades.filter((u) => !esEncabezadoEditorial(u) && !esIlegible(u.texto)).map((u) => ({ documento: x.documento, unidad: u, tokens: tokensDe(`${u.encabezado ?? ''} ${u.texto}`), encabezado: new Set(tokensDe(u.encabezado ?? '')) })))
  if (!todas.length) return []
  const n = todas.length
  const promedio = todas.reduce((t, u) => t + u.tokens.length, 0) / n
  const df = new Map(q.map((w) => [w, todas.filter((u) => u.tokens.includes(w)).length]))
  const minimo = q.length >= 2 ? 2 : 1
  // Términos de TEMA: los de la pregunta que no son parte del nombre de los
  // documentos consultados. Si existen, cada fragmento debe contener alguno
  // (coincidir solo con el nombre del documento no es evidencia del tema).
  const nombresDocs = new Set(unidadesPorDocumento.flatMap((x) => tokensDe(`${x.documento.titulo} ${x.documento.nombres.join(' ')}`)))
  const tema = q.filter((w) => !nombresDocs.has(w))
  const puntuados = todas.map((u) => {
    let coincidencias = 0
    const puntaje = q.reduce((s, w) => {
      const tf = u.tokens.filter((x) => x === w).length
      if (!tf) return s
      coincidencias++
      const idf = Math.log(1 + (n - (df.get(w) ?? 0) + 0.5) / ((df.get(w) ?? 0) + 0.5))
      // El tema en el encabezado del apartado (capítulo, artículo, contenido) pesa más.
      // Las palabras del nombre del documento casi no distinguen entre sus apartados.
      return s + idf * (tf * 2.2) / (tf + 1.2 * (0.6 + 0.4 * (u.tokens.length / (promedio || 1)))) * (u.encabezado.has(w) ? 1.6 : 1) * (tema.length && !tema.includes(w) ? 0.05 : 1)
    }, 0)
    return { documento: u.documento, unidad: u.unidad, puntaje, coincidencias, conTema: !tema.length || tema.some((w) => u.tokens.includes(w)) }
  }).filter((x) => x.puntaje > 0 && x.coincidencias >= minimo && x.conTema)
  // Solo los claramente pertinentes: lejos del mejor fragmento no es evidencia.
  const mejor = Math.max(0, ...puntuados.map((x) => x.puntaje))
  const elegidos = puntuados.filter((x) => x.puntaje >= mejor * 0.4).sort((a, b) => b.puntaje - a.puntaje).slice(0, max).map(({ documento, unidad, puntaje }) => ({ documento, unidad, puntaje }))
  // Si el mejor fragmento es de una sección con «apartados» (títulos oficiales
  // de sus subsecciones), esa estructura va primero: responde «¿cuáles son…?».
  const primero = elegidos[0]
  const apartados = primero && todas.find((u) => u.unidad.id.endsWith('-apartados') && u.documento.id === primero.documento.id && u.unidad.encabezado === primero.unidad.encabezado)
  if (apartados) return [{ documento: apartados.documento, unidad: apartados.unidad, puntaje: primero.puntaje }, ...elegidos.filter((e) => e.unidad.id !== apartados.unidad.id)].slice(0, max)
  return elegidos
}

const VIGENCIA_TEXTO: Record<DocumentoReferencia['vigencia'], string> = {
  en_uso: 'reconocido oficialmente como aplicable; vigencia integral no confirmada',
  vigente: 'vigente', modificada: 'vigente con modificaciones', derogada: 'derogado (referencia histórica)', desconocida: 'vigencia no confirmada', por_entrar_en_vigor: 'por entrar en vigor',
}
export const vigenciaLegible = (d: DocumentoReferencia) => VIGENCIA_TEXTO[d.vigencia] + (d.vigencia === 'derogada' && d.sucesor ? `; lo sustituye: ${d.sucesor.titulo}` : '')

const MAX_CARACTERES_FRAGMENTO = 900
export function bloqueEvidencia(fragmentos: Fragmento[]): string {
  if (!fragmentos.length) return ''
  const lineas = fragmentos.map((f, i) => `[${i + 1}] ${f.documento.titulo}${f.unidad.anexo ? ` — ${f.unidad.anexo.nombre}` : ''} — ${vigenciaLegible(f.documento)}${f.unidad.encabezado ? ` — ${f.unidad.encabezado}` : ''}\n«${f.unidad.texto.replace(/\s+/g, ' ').trim().slice(0, MAX_CARACTERES_FRAGMENTO)}»`)
  return `EVIDENCIA DOCUMENTAL OFICIAL CONSULTADA (fragmentos del texto oficial verificado; lo que afirmes de estos documentos debe salir de aquí; si no alcanza, dilo; no cites artículos, fechas ni contenidos que no estén en los fragmentos; el apartado de cada fragmento es su encabezado, tal como aparece; no indiques páginas; un documento derogado solo es referencia histórica):\n${lineas.join('\n\n')}`
}

// ---------- Recuperación (servidor) ----------
const unidadesCache = new Map<string, UnidadReferencia[]>()
// Los artículos llevan en su encabezado el capítulo (o sección) donde están:
// «Capítulo II De la admisión y promoción en educación básica › Artículo 39».
export function conCapitulo(unidades: UnidadReferencia[]): UnidadReferencia[] {
  let capitulo: string | null = null
  let anexo: string | null = null
  return unidades.map((u) => {
    if ((u.anexo?.nombre ?? null) !== anexo) { anexo = u.anexo?.nombre ?? null; capitulo = null }
    const e = u.encabezado ?? ''
    if (/^(cap[ií]tulo|t[ií]tulo|secci[oó]n)\b/i.test(e)) { capitulo = u.texto.replace(/\s+/g, ' ').split(/C[AÁ]MARA DE DIPUTADOS/i)[0].trim().slice(0, 140); return u }
    if (/^transitorio/i.test(e)) capitulo = null
    return capitulo && /^art[ií]culo/i.test(e) ? { ...u, encabezado: `${capitulo} › ${e}` } : u
  })
}

async function unidadesDe(sbServicio: SupabaseClient, d: DocumentoReferencia): Promise<UnidadReferencia[]> {
  const enCache = unidadesCache.get(d.versionId)
  if (enCache) return enCache
  const r = await obtenerTextoCanonico(almacenServidor(sbServicio, false), { identidad: d.identidad, documentoId: d.id, versionId: d.versionId, novedadId: null },
    { principal: { ruta: d.storageRuta, url: d.url }, adjuntos: d.anexos.map((a) => ({ ruta: a.ruta, url: a.url, nombre: a.nombre })) })
  const anexoDe = (nombre: string | null | undefined) => (nombre ? d.anexos.find((a) => a.nombre === nombre) ?? null : null)
  const unidades: UnidadReferencia[] = conCapitulo((r?.canonico.unidades ?? []).map((u) => {
    const a = anexoDe(u.documento)
    return { id: u.id, encabezado: u.encabezado, texto: u.texto, anexo: a ? { nombre: a.nombre, url: a.url } : null }
  }))
  // Plan de Estudio: secciones numeradas con su ruta (si se reconocen).
  if (d.tipoActo === 'plan' && r) {
    const secciones = seccionesDelPlan(r.canonico.documentos[0]?.paginas ?? [])
    if (secciones.length >= 10) unidades.splice(0, unidades.length, ...secciones.map((x) => ({ id: x.id, encabezado: x.encabezado, texto: x.texto })))
  }
  // Programa sintético de UNA fase: además, unidades curriculares (campo · contenido · PDA).
  if (d.tipoActo === 'programa' && d.fases.length === 1 && r) {
    unidades.push(...unidadesCurriculares(r.canonico.documentos[0]?.paginas ?? [], d.fases[0]).map((u) => ({ id: u.id, encabezado: u.encabezado, texto: u.texto, curricular: true })))
  }
  if (unidadesCache.size > 30) unidadesCache.delete(unidadesCache.keys().next().value as string)
  unidadesCache.set(d.versionId, unidades)
  return unidades
}

// Texto canónico PERSISTIDO de un documento de referencia (páginas del
// documento principal, huella SHA-256 de su original y calidad): el objeto
// guardado de su versión o, si falta, construido desde el original guardado;
// nunca una descarga de la web. Solo lectura. La caché por instancia es un
// complemento (en frío se lee el objeto guardado).
export type TextoDeReferencia = { paginas: PaginaTexto[]; huella: string; calidad: 'valida' | 'deficiente' | 'vacia'; origen: OrigenCanonico }
const textoCache = new Map<string, TextoDeReferencia>()
export async function textoCanonicoDeReferencia(almacen: AlmacenCanonico, d: DocumentoReferencia): Promise<TextoDeReferencia | null> {
  const enCache = textoCache.get(d.versionId)
  if (enCache) return enCache
  const r = await obtenerTextoCanonico(almacen, { identidad: d.identidad, documentoId: d.id, versionId: d.versionId, novedadId: null },
    { principal: { ruta: d.storageRuta, url: d.url }, adjuntos: d.anexos.map((a) => ({ ruta: a.ruta, url: a.url, nombre: a.nombre })) })
  const principal = r?.canonico.documentos.find((x) => x.documento === null)
  if (!r || !principal) return null
  const t: TextoDeReferencia = { paginas: principal.paginas, huella: principal.original.sha256, calidad: principal.calidad.estado, origen: r.origen }
  if (r.origen === 'conflicto') return t
  if (textoCache.size > 12) textoCache.delete(textoCache.keys().next().value as string)
  textoCache.set(d.versionId, t)
  return t
}
export const reiniciarCacheTextoReferencias = () => { textoCache.clear() }

// Documentos a consultar: los nombrados en el mensaje; si no nombra ninguno,
// los pertinentes cuyo título o nombres comparten términos con la pregunta.
export function documentosParaConsultar(mensaje: string, docs: DocumentoReferencia[], mencionados: DocumentoReferencia[], c: ContextoPertinencia, max = 2): DocumentoReferencia[] {
  // Pregunta curricular: solo el Plan de Estudio (su anexo) y el programa de la
  // fase del grupo activo (o la fase nombrada); nunca otra fase o nivel.
  if (esPreguntaCurricular(mensaje)) {
    const fase = faseEnPregunta(mensaje) ?? c.fase
    const curriculares = docs.filter((d) => d.vigencia !== 'derogada' && (d.tipoActo === 'plan' || (d.anexos.length > 0 && d.fases.length > 1) || (d.tipoActo === 'programa' && fase !== null && d.fases.length === 1 && d.fases[0] === fase)))
    const nombrados = mencionados.filter((d) => curriculares.includes(d) || d.tipoActo !== 'programa' || (fase !== null && d.fases.includes(fase)))
    return (nombrados.length ? [...new Set([...nombrados, ...curriculares])] : curriculares).slice(0, 3)
  }
  if (mencionados.length) return mencionados.slice(0, max)
  const q = new Set(terminos(mensaje))
  return docs.filter((d) => esPertinente(d, c) && d.vigencia !== 'derogada')
    .map((d) => ({ d, s: terminos(`${d.titulo} ${d.nombres.join(' ')}`).filter((w) => q.has(w)).length }))
    .filter((x) => x.s >= 2).sort((a, b) => b.s - a.s).slice(0, max).map((x) => x.d)
}

// En una pregunta curricular, el cuerpo de un acuerdo (considerandos,
// transitorios) no es evidencia: solo anexos y unidades del programa.
export function unidadesAdmisibles(mensaje: string, d: DocumentoReferencia, unidades: UnidadReferencia[]): UnidadReferencia[] {
  if (!esPreguntaCurricular(mensaje)) return unidades
  if (d.tipoActo === 'programa' || d.tipoActo === 'plan') return unidades
  return d.anexos.length ? unidades.filter((u) => !!u.anexo) : []
}

// ¿La memoria oficial basta para responder sin búsqueda externa? Sí cuando
// cada fragmento viene de un documento con vigencia confirmada (vigente,
// modificado o reconocido como aplicable), de la edición oficial del Plan o
// de un Programa (pregunta curricular), o del documento que el docente nombró
// (aunque esté derogado: se cita como histórico). No basta si no hay
// fragmentos, si la evidencia es de un documento derogado que nadie nombró, o
// si se pregunta por la vigencia o actualidad y alguna no está confirmada.
const PIDE_VIGENCIA = /\b(vigente|vigencia|en vigor|sigue aplicando|actualizad[oa]|ultima (reforma|version|actualizacion)|reformad[oa]|derogad[oa]|abrogad[oa]|todavia|aun aplica)\b/
export function evidenciaLocalSuficiente(mensaje: string, fragmentos: Fragmento[], mencionados: DocumentoReferencia[]): boolean {
  if (!fragmentos.length) return false
  const nombrados = new Set(mencionados.map((d) => d.id))
  const pideVigencia = PIDE_VIGENCIA.test(normalizarOficial(mensaje))
  return fragmentos.every(({ documento: d }) => {
    if (d.vigencia === 'vigente' || d.vigencia === 'modificada' || d.vigencia === 'en_uso') return true
    if (pideVigencia) return false
    if (d.tipoActo === 'plan' || d.tipoActo === 'programa') return esPreguntaCurricular(mensaje) || nombrados.has(d.id)
    return nombrados.has(d.id)
  })
}

// ---------- Referente oficial de un turno anterior ----------
// «¿En qué documento se establece lo que me acabas de explicar?»: la
// continuación se refiere a la fuente oficial que la conversación ya usó.
const CONTINUIDAD_FUENTE = /\b(acabas de|me (explicaste|dijiste|mencionaste|compartiste|respondiste)|lo que (me )?(explicaste|dijiste|mencionaste|respondiste)|lo anterior|(ese|esa|dicho|dicha|el mismo|la misma) (documento|fuente|acuerdo|plan|programa|ley|texto|publicacion))\b/
export const refiereFuenteAnterior = (mensaje: string) => CONTINUIDAD_FUENTE.test(normalizarOficial(mensaje))

// Palabras de la continuación que no son tema («en qué apartado puedo
// consultar lo que me explicaste, compárteme el enlace»).
const GENERICAS_CONTINUIDAD = new Set('documento documentos oficial oficiales establece establecen establecido explicar explica explicaste acabas enlace enlaces link liga directo directa apartado apartados seccion secciones consultar consultarlo consultarla puedo puede comparte comparteme compartir dime decir donde fuente fuentes dice menciona encuentro encontrar encuentra parte viene aparece leer leerlo publicacion texto mismo misma anterior respuesta respondiste dijiste mencionaste explicado'.split(' '))

// Evidencia de una fuente oficial citada antes (puro): primero las unidades
// EXACTAS que se usaron (solo las que pertenecen a esa versión); si la
// pregunta trae temas propios, además los fragmentos de ese mismo documento
// sobre esos temas. Suficiente solo si la evidencia cubre lo que se pregunta:
// hay fragmentos, los temas nuevos (si los hay) están en ellos y, si se pide
// la vigencia, está confirmada.
export function evidenciaDeUnidades(mensaje: string, ref: FuenteReferenciaOficial, citado: DocumentoReferencia, unidades: UnidadReferencia[], versionActualId: string) {
  const porId = new Map(unidades.map((u) => [u.id, u]))
  const exactas = ref.unidades.map((id) => porId.get(id)).filter((u): u is UnidadReferencia => !!u)
  const temas = terminosDeContenido(mensaje).filter((w) => !GENERICAS_CONTINUIDAD.has(w) && !GENERICAS_CONTINUIDAD.has(raiz(w)))
  const nuevos = temas.length ? seleccionarFragmentos(temas.join(' '), [{ documento: citado, unidades }]).filter((f) => !exactas.some((u) => u.id === f.unidad.id)) : []
  const fragmentos: Fragmento[] = [...exactas.map((unidad) => ({ documento: citado, unidad, puntaje: 1 })), ...nuevos].slice(0, 6)
  const cubiertos = (w: string) => fragmentos.some((f) => tokensDe(`${f.unidad.encabezado ?? ''} ${f.unidad.texto}`).includes(raiz(w)))
  const confirmada = citado.vigencia === 'vigente' || citado.vigencia === 'modificada' || citado.vigencia === 'en_uso'
  const suficiente = fragmentos.length > 0 && temas.every(cubiertos) && (confirmada || !PIDE_VIGENCIA.test(normalizarOficial(mensaje)))
  return { fragmentos, suficiente, exactas: exactas.length, descartadas: ref.unidades.length - exactas.length, versionPosterior: citado.versionId !== versionActualId }
}

// Versión CITADA de un documento del catálogo, validada en el servidor: el
// documento es una referencia oficial del catálogo y la versión pertenece a
// él. Nunca se sustituye por una versión posterior.
async function documentoCitado(sbServicio: SupabaseClient, ref: FuenteReferenciaOficial, catalogo: DocumentoReferencia[]): Promise<{ citado: DocumentoReferencia; actual: DocumentoReferencia } | null> {
  const actual = catalogo.find((d) => d.id === ref.documentoId)
  if (!actual) return null
  if (actual.versionId === ref.versionId) return { citado: actual, actual }
  const v = await sbServicio.from('versiones_documento').select('id, storage_ruta, procedencia').eq('id', ref.versionId).eq('documento_id', actual.id).maybeSingle()
  if (v.error || !v.data) return null
  const anexos = ((v.data.procedencia as { anexos?: { nombre: string; url: string; ruta: string }[] } | null)?.anexos ?? []).map((a) => ({ nombre: a.nombre, url: a.url, ruta: a.ruta }))
  return { citado: { ...actual, versionId: v.data.id as string, storageRuta: v.data.storage_ruta as string, anexos }, actual }
}

export async function evidenciaDeReferente(sbServicio: SupabaseClient, mensaje: string, ref: FuenteReferenciaOficial, catalogo: DocumentoReferencia[]) {
  const doc = await documentoCitado(sbServicio, ref, catalogo)
  if (!doc) return null
  return { ...evidenciaDeUnidades(mensaje, ref, doc.citado, await unidadesDe(sbServicio, doc.citado), doc.actual.versionId), documento: doc.citado }
}

// ---------- Solicitud exclusiva de enlace ----------
// «Compárteme el enlace directo», «pásame el link oficial del Plan»: solo el
// enlace, sin otra pregunta (apartado, explicación, vigencia). Los términos
// del documento nombrado no cuentan como otra pregunta.
const PIDE_ENLACE = /\b(enlace|link|liga|url|vinculo)s?\b/
const SOLO_ENLACE = new Set('enlace enlaces link links liga ligas url vinculo directo directa oficial oficiales original fuente fuentes comparte comparteme compartemelo compartes compartir compartirme pasa pasame pasamelo pasas pasar manda mandame mandamelo mandas envia enviame enviamelo envias dame damelo das puedes podrias quiero necesito favor porfa gracias tambien mismo misma anterior completo completa abrir abrirlo'.split(' '))
export function soloPideEnlace(mensaje: string, mencionados: DocumentoReferencia[] = []): boolean {
  const n = normalizarOficial(mensaje)
  if (!PIDE_ENLACE.test(n) || PIDE_VIGENCIA.test(n)) return false
  const delNombre = new Set(mencionados.flatMap((d) => terminos(`${d.titulo} ${d.nombres.join(' ')}`)))
  return terminosDeContenido(mensaje).every((w) => SOLO_ENLACE.has(w) || delNombre.has(w))
}

// Referente INEQUÍVOCO de la solicitud (puro): el único documento nombrado
// (la versión que ya citó la conversación, si la citó) o, sin nombre, la
// única fuente con enlace del último mensaje, que debe ser la referencia
// oficial más reciente. Varios nombrados o varios enlaces: ninguno.
export type ReferenteDeEnlace = { ref: FuenteReferenciaOficial } | { mencionado: DocumentoReferencia }
export function referenteDeEnlace(c: { mencionados: DocumentoReferencia[]; ultimoMensaje: FuenteConfirmada[]; referentes: unknown; delTurno: FuenteReferenciaOficial | null }): ReferenteDeEnlace | null {
  if (c.mencionados.length > 1) return null
  if (c.mencionados.length === 1) {
    const d = c.mencionados[0]
    const previa = (Array.isArray(c.referentes) ? c.referentes : []).map((r) => leerFuenteConfirmada((r as { referencia?: unknown } | null)?.referencia)).find((f): f is FuenteReferenciaOficial => f?.tipo === 'referencia_oficial' && f.documentoId === d.id)
    return previa ? { ref: previa } : { mencionado: d }
  }
  const ref = c.delTurno ?? referenciaOficialMasReciente(c.referentes)
  const ultimo = c.ultimoMensaje.filter((f): f is FuenteReferenciaOficial => f.tipo === 'referencia_oficial')
  return ref && fuentesConEnlace(c.ultimoMensaje).length === 1 && ultimo.some((f) => f.documentoId === ref.documentoId && f.versionId === ref.versionId) ? { ref } : null
}

// Fuente de la respuesta directa (puro): la evidencia validada del referente
// (unidades exactas de la versión citada) con la metadata del servidor; si
// ninguna unidad sigue perteneciendo a la versión, el documento como mencionado.
export function fuenteDeEnlace(ev: { fragmentos: Fragmento[]; exactas: number; documento: DocumentoReferencia }, consultadoEn: string): FuenteReferenciaOficial | null {
  const fuentes = ev.exactas ? fuentesDeFragmentos(ev.fragmentos.slice(0, ev.exactas), consultadoEn) : [fuenteMencionada(ev.documento, consultadoEn)]
  return fuentes.length === 1 ? fuentes[0] : null
}

// Servidor: valida el referente como cualquier otro (documento del catálogo,
// versión citada, unidades de esa versión); nunca sustituye la versión.
export async function enlaceDeReferente(sbServicio: SupabaseClient, mensaje: string, c: Parameters<typeof referenteDeEnlace>[0], catalogo: DocumentoReferencia[], consultadoEn: string): Promise<{ fuente: FuenteReferenciaOficial; versionPosterior: boolean } | null> {
  const r = referenteDeEnlace(c)
  if (!r) return null
  if ('mencionado' in r) return { fuente: fuenteMencionada(r.mencionado, consultadoEn), versionPosterior: false }
  const ev = await evidenciaDeReferente(sbServicio, mensaje, r.ref, catalogo)
  const fuente = ev ? fuenteDeEnlace(ev, consultadoEn) : null
  return fuente && ev ? { fuente, versionPosterior: ev.versionPosterior } : null
}

// Texto de la respuesta directa: la metadata confirmada, sin URL (la presenta
// el sistema debajo, con su vigencia y sucesor).
export function textoEnlaceOficial(f: FuenteReferenciaOficial, versionPosterior: boolean): string {
  return [
    `Aquí tienes el enlace oficial: **${f.titulo}**. Lo encuentras debajo de esta respuesta.`,
    versionPosterior ? 'Es la versión que consultamos en esta conversación; existe una versión posterior registrada del mismo documento.' : '',
    f.vigencia === 'derogada' ? 'Ten en cuenta que este documento está derogado; solo sirve como referencia histórica.' : '',
  ].filter(Boolean).join(' ')
}

export async function recuperarEvidencia(sbServicio: SupabaseClient, mensaje: string, docs: DocumentoReferencia[], mencionados: DocumentoReferencia[], c: ContextoPertinencia): Promise<Fragmento[]> {
  const elegidos = documentosParaConsultar(mensaje, docs, mencionados, c)
  if (!elegidos.length) return []
  const unidades = await Promise.all(elegidos.map(async (d) => ({ documento: d, unidades: unidadesAdmisibles(mensaje, d, await unidadesDe(sbServicio, d)) })))
  return seleccionarFragmentos(mensaje, unidades)
}

// ---------- Fuentes confirmadas (metadata del servidor) ----------
export function fuentesDeFragmentos(fragmentos: Fragmento[], consultadoEn: string): FuenteReferenciaOficial[] {
  // Una fuente por documento y por anexo: el enlace lleva a la fuente oficial específica usada.
  const porFuente = new Map<string, Fragmento[]>()
  for (const f of fragmentos) { const k = `${f.documento.id}|${f.unidad.anexo?.url ?? ''}`; porFuente.set(k, [...(porFuente.get(k) ?? []), f]) }
  return [...porFuente.values()].map((fs) => {
    const base = fuenteBase(fs[0].documento, consultadoEn)
    const anexo = fs[0].unidad.anexo
    return { ...base, ...(anexo ? { titulo: `${base.titulo} — ${anexo.nombre}`.slice(0, 400), url: anexo.url } : {}), consultada: true, unidades: fs.map((f) => f.unidad.id).slice(0, 12) }
  })
}
export const fuenteMencionada = (d: DocumentoReferencia, consultadoEn: string): FuenteReferenciaOficial => ({ ...fuenteBase(d, consultadoEn), consultada: false, unidades: [] })
function fuenteBase(d: DocumentoReferencia, consultadoEn: string) {
  return { tipo: 'referencia_oficial' as const, documentoId: d.id, versionId: d.versionId, titulo: d.titulo, url: d.url, vigencia: d.vigencia, sucesor: d.sucesor, consultadoEn }
}
