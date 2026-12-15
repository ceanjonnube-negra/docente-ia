// lib/vigilancia/textoCanonico.ts
//
// Texto canónico por versión: la fuente de verdad textual compartida por
// vigilancia, análisis y consultas. Se extrae UNA vez de los originales
// guardados (documento principal y adjuntos analizados), se segmenta y se
// guarda como objeto derivado, sin IA. Nunca sustituye a los originales ni
// a los análisis; nunca se sobrescribe: si ya existe se valida y, si no
// corresponde a la misma versión y a los mismos originales, es un conflicto.

import { createHash } from 'node:crypto'
import { extraerPaginas, formatoReal, segmentar, unirDocumentos, type EstadoInstrumento, type PaginaTexto, type Unidad } from './textoOficial'

// Versión del extractor: si cambian la extracción o la segmentación, se
// sube y se crea un objeto nuevo (nunca se reescribe el anterior).
// texto-oficial-3: estructura jurídica (instrumentos, naturaleza de cada
// unidad, texto modificado de otros ordenamientos), encabezados sin falsos
// positivos y enumeraciones sin cortes. El objeto de texto-oficial-2 se
// conserva intacto y NUNCA se usa como respaldo de esta versión.
export const EXTRACTOR = 'texto-oficial-3'
export const ESQUEMA = 2
export const rutaCanonica = (versionId: string) => `canonico/${EXTRACTOR}/${versionId}.json`

export type Calidad = { estado: 'valida' | 'deficiente' | 'vacia'; caracteres: number; legibilidad: number; paginas: number }
export type DocumentoCanonico = {
  documento: string | null // null: principal; si no, nombre del adjunto
  url: string
  original: { ruta: string; sha256: string; bytes: number; tipoDeclarado: string | null; formato: 'pdf' | 'html' | 'texto'; inicio: number; coincideConDeclarado: boolean }
  paginas: PaginaTexto[]
  calidad: Calidad
}
// Estructura jurídica de la versión: instrumentos con su estado y páginas.
export type Estructura = { instrumentos: { documento: string | null; n: number; tipo: string; titulo: string; estado: EstadoInstrumento; paginas: [number | null, number | null]; unidades: number }[] }
export type TextoCanonico = {
  esquema: 2
  extractor: string
  identidad: string
  documentoId: string
  versionId: string
  novedadId: string | null
  creadoEn: string
  documentos: DocumentoCanonico[]
  unidades: Unidad[]
  estructura: Estructura
  // Cobertura: estado global (la peor calidad de los documentos con texto)
  // y adjuntos conocidos que no tienen original guardado.
  cobertura: { estado: Calidad['estado']; caracteres: number; unidades: number; adjuntosSinOriginal: string[] }
}

export const sha256 = (b: Buffer) => createHash('sha256').update(b).digest('hex')
// Ruta direccionada por contenido de un original: sha256/aa/<hash>.
export const hashDeRuta = (ruta: string) => ruta.match(/^sha256\/[0-9a-f]{2}\/([0-9a-f]{64})$/)?.[1] ?? null

export function calidadDe(paginas: PaginaTexto[]): Calidad {
  const texto = paginas.map((p) => p.texto).join('\n')
  const legibles = (texto.match(/[\p{L}\p{N}\s.,;:()¿?¡!"'«»“”%$°º/-]/gu) ?? []).length
  const legibilidad = texto.length ? Math.round((legibles / texto.length) * 100) / 100 : 0
  const estado = texto.length < 200 ? 'vacia' : legibilidad >= 0.85 ? 'valida' : 'deficiente'
  return { estado, caracteres: texto.length, legibilidad, paginas: paginas.length }
}

export type Original = { documento: string | null; url: string; ruta: string; cuerpo: Buffer; tipoDeclarado: string | null }

// Construye el texto canónico de una versión a partir de sus originales.
// Verifica que cada original corresponda a su ruta direccionada por
// contenido (no se procesa un objeto que no es el registrado).
export async function construirTextoCanonico(meta: { identidad: string; documentoId: string; versionId: string; novedadId: string | null }, originales: Original[], adjuntosSinOriginal: string[] = [], ahora = new Date()): Promise<TextoCanonico> {
  const documentos: DocumentoCanonico[] = []
  for (const o of originales) {
    const hash = sha256(o.cuerpo)
    const esperado = hashDeRuta(o.ruta)
    if (esperado && esperado !== hash) throw new Error(`el original ${o.ruta} no corresponde a su huella`)
    const real = formatoReal(o.cuerpo, o.tipoDeclarado)
    const { paginas } = await extraerPaginas(o.cuerpo, o.tipoDeclarado ?? '', o.url)
    documentos.push({ documento: o.documento, url: o.url, original: { ruta: o.ruta, sha256: hash, bytes: o.cuerpo.length, tipoDeclarado: o.tipoDeclarado, formato: real.formato, inicio: real.inicio, coincideConDeclarado: real.coincideConDeclarado }, paginas, calidad: calidadDe(paginas) })
  }
  const unidades = unirDocumentos(documentos.map((d) => ({ documento: d.documento, unidades: d.calidad.estado === 'valida' ? segmentar(d.paginas) : [] })))
  const conTexto = documentos.filter((d) => d.calidad.estado !== 'vacia')
  const estado: Calidad['estado'] = !documentos.length || documentos[0].calidad.estado === 'vacia' ? 'vacia' : conTexto.some((d) => d.calidad.estado === 'deficiente') ? 'deficiente' : 'valida'
  return {
    esquema: ESQUEMA, extractor: EXTRACTOR, ...meta, creadoEn: ahora.toISOString(), documentos, unidades, estructura: estructuraDe(unidades),
    cobertura: { estado, caracteres: unidades.reduce((n, u) => n + u.texto.length, 0), unidades: unidades.length, adjuntosSinOriginal },
  }
}

export function estructuraDe(unidades: Unidad[]): Estructura {
  const porClave = new Map<string, Estructura['instrumentos'][number]>()
  for (const u of unidades) {
    if (!u.instrumento) continue
    const k = `${u.documento ?? ''}#${u.instrumento.n}`
    const x = porClave.get(k) ?? { documento: u.documento ?? null, n: u.instrumento.n, tipo: u.instrumento.tipo, titulo: u.instrumento.titulo, estado: u.instrumento.estado, paginas: [u.pagina, u.pagina] as [number | null, number | null], unidades: 0 }
    x.unidades++
    x.paginas[1] = u.paginaFin ?? u.pagina ?? x.paginas[1]
    porClave.set(k, x)
  }
  return { instrumentos: [...porClave.values()] }
}

// Un objeto guardado solo vale para LA MISMA versión, el mismo extractor y
// los mismos originales (huellas): nunca se mezclan versiones.
export function canonicoValido(x: unknown, esperado: { versionId: string; rutasOriginales: string[] }): x is TextoCanonico {
  if (!x || typeof x !== 'object') return false
  const c = x as TextoCanonico
  if (c.esquema !== ESQUEMA || c.extractor !== EXTRACTOR || !c.estructura || !Array.isArray(c.estructura.instrumentos) || c.versionId !== esperado.versionId || !Array.isArray(c.documentos) || !Array.isArray(c.unidades)) return false
  const huellas = new Set(c.documentos.map((d) => d.original?.sha256))
  return esperado.rutasOriginales.every((r) => { const h = hashDeRuta(r); return !h || huellas.has(h) })
}

export type AlmacenCanonico = {
  descargar: (ruta: string) => Promise<{ cuerpo: Buffer; tipo: string | null } | null>
  // 'existente' si la ruta ya estaba ocupada (no se sobrescribe).
  subir?: (ruta: string, cuerpo: Buffer, tipo: string) => Promise<'creado' | 'existente'>
}
export type OrigenCanonico = 'guardado' | 'creado' | 'construido' | 'conflicto'

// Obtiene el texto canónico: el guardado si es válido; si no existe, lo
// construye desde los originales y, si el almacén permite escribir, lo
// guarda. Un objeto guardado que no corresponde es un conflicto: se informa
// y se usa la construcción en memoria, sin sobrescribirlo.
export async function obtenerTextoCanonico(almacen: AlmacenCanonico, meta: { identidad: string; documentoId: string; versionId: string; novedadId: string | null }, fuentes: { principal: { ruta: string; url: string }; adjuntos: { ruta: string; url: string; nombre: string }[]; adjuntosSinOriginal?: string[] }): Promise<{ canonico: TextoCanonico; origen: OrigenCanonico } | null> {
  const ruta = rutaCanonica(meta.versionId)
  const rutasOriginales = [fuentes.principal.ruta, ...fuentes.adjuntos.map((a) => a.ruta)]
  const guardado = await almacen.descargar(ruta)
  let conflicto = false
  if (guardado) {
    try {
      const x = JSON.parse(guardado.cuerpo.toString('utf-8'))
      if (canonicoValido(x, { versionId: meta.versionId, rutasOriginales })) return { canonico: x, origen: 'guardado' }
    } catch { /* objeto ilegible: conflicto */ }
    conflicto = true
  }
  const principal = await almacen.descargar(fuentes.principal.ruta)
  if (!principal) return null
  const originales: Original[] = [{ documento: null, url: fuentes.principal.url, ruta: fuentes.principal.ruta, cuerpo: principal.cuerpo, tipoDeclarado: principal.tipo }]
  const sinOriginal = [...(fuentes.adjuntosSinOriginal ?? [])]
  for (const a of fuentes.adjuntos) {
    const d = await almacen.descargar(a.ruta)
    if (d) originales.push({ documento: a.nombre, url: a.url, ruta: a.ruta, cuerpo: d.cuerpo, tipoDeclarado: d.tipo })
    else sinOriginal.push(a.nombre)
  }
  const canonico = await construirTextoCanonico(meta, originales, sinOriginal)
  if (conflicto) return { canonico, origen: 'conflicto' }
  if (!almacen.subir) return { canonico, origen: 'construido' }
  const r = await almacen.subir(ruta, Buffer.from(JSON.stringify(canonico), 'utf-8'), 'application/json')
  if (r === 'creado') return { canonico, origen: 'creado' }
  // Otra ejecución lo creó entre la lectura y la escritura: se usa el suyo.
  const otro = await almacen.descargar(ruta)
  try {
    const x = otro ? JSON.parse(otro.cuerpo.toString('utf-8')) : null
    if (canonicoValido(x, { versionId: meta.versionId, rutasOriginales })) return { canonico: x, origen: 'guardado' }
  } catch { /* conflicto */ }
  return { canonico, origen: 'conflicto' }
}
