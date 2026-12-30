// lib/asistente/fuentesExternas.ts
//
// SERVER-ONLY. Fuentes oficiales externas de una consulta oficial (búsqueda
// del turno): procedencia comprobable, sin IA. Cada resultado oficial se
// descarga una vez (con límite de tiempo y tamaño) y se lee de forma
// determinista: título del documento, «Última reforma publicada» y texto.
// Así se decide qué fuentes mostrar:
//   - usada: la cita la respuesta o su texto contiene pasajes de la
//     respuesta (la falta de una cita del modelo no pierde una fuente real);
//   - del mismo ordenamiento, solo la versión más reciente (no se mezclan
//     versiones históricas con vigentes, salvo que se pida la comparación);
//   - primero el publicador o compilador oficial, luego portales secundarios;
//   - título descriptivo tomado del propio documento, no de la búsqueda;
//   - identidad documental comprobable: dos URL con el MISMO archivo (huella
//     SHA-256 de sus bytes) son un solo documento y se muestra una vez; un
//     avance preliminar se distingue de la edición definitiva y no se muestra
//     junto a ella (salvo que se pida la comparación). Sin huella común, dos
//     documentos nunca se fusionan.

import { createHash } from 'node:crypto'
import { extraerPaginas, htmlATexto } from '../vigilancia/textoOficial'
import { sinAcentos } from '../vigilancia/prefiltro'
import { FUENTES_OFICIALES } from '../vigilancia/fuentes'
import { CATALOGO_REFERENCIAS, tituloCanonicoDeUrl } from '../vigilancia/referencias/catalogo'
import { esDominioOficial, type FuenteOficialExterna } from './fuentesConfirmadas'

export type Formato = 'pdf' | 'html' | 'doc' | 'otro'
// legible: el texto extraído antes de normalizar (con su puntuación), SOLO en
// memoria del turno: localiza la oración que contiene un pasaje (evidencia
// candidata, lib/acervo/anclas.ts). Nunca se persiste ni se registra.
// huella: SHA-256 de los bytes descargados (identidad del archivo).
export type Inspeccion = { url: string; formato: Formato; titulo: string | null; ultimaReforma: string | null; texto: string; legible?: string; huella?: string }

const MAX_BYTES = 8_000_000
const MESES: Record<string, string> = { enero: '01', febrero: '02', marzo: '03', abril: '04', mayo: '05', junio: '06', julio: '07', agosto: '08', septiembre: '09', octubre: '10', noviembre: '11', diciembre: '12' }
const iso = (d: string, m: string, a: string) => { const mes = /^\d+$/.test(m) ? m.padStart(2, '0') : MESES[sinAcentos(m)]; return mes ? `${a}-${mes}-${d.padStart(2, '0')}` : null }
const ULTIMA_REFORMA = /[ÚU]ltima\s+reforma(?:\s+publicada)?\s*(?:en\s+el\s+)?(?:DOF|D\.O\.F\.|Diario Oficial de la Federaci[óo]n|POE|Peri[óo]dico Oficial)?\s*(?:el\s+)?(\d{1,2})(?:[-/]|\s+de\s+)(\d{1,2}|\p{L}+)(?:[-/]|\s+de\s+)(\d{4})/iu
export function ultimaReformaDe(texto: string): string | null {
  const m = texto.slice(0, 20_000).match(ULTIMA_REFORMA)
  return m ? iso(m[1], m[2], m[3]) : null
}
const TITULO_DOC = /^\s*((?:LEY|REGLAMENTO|C[ÓO]DIGO|DECRETO|ACUERDO|CONSTITUCI[ÓO]N|LINEAMIENTOS|REGLAS|NORMA|ESTATUTO|AVISO|PROGRAMA|DISPOSICIONES)\b[^\n]{3,150})$/m
const MENORES = new Set('de del la las los el y e en para por con que sus su al a o u un una lo'.split(' '))
function legible(t: string): string {
  const x = t.replace(/\s+/g, ' ').trim()
  const letras = x.replace(/[^\p{L}]/gu, '')
  if ((letras.match(/\p{Lu}/gu) ?? []).length / Math.max(1, letras.length) < 0.8 && /\p{Lu}/u.test(x[0] ?? '')) return x
  return x.toLowerCase().split(' ').map((w, i) => i === 0 || !MENORES.has(w) ? w.charAt(0).toUpperCase() + w.slice(1) : w).join(' ')
}
export function tituloDeDocumento(texto: string): string | null {
  const m = texto.slice(0, 4_000).match(TITULO_DOC)
  return m ? legible(m[1]).replace(/[.:;,]+$/, '') : null
}

// Texto legible de un .doc (Word 97): sus cadenas en Latin-1 o UTF-16.
function textoDeDoc(b: Buffer): string {
  const utf16 = b.toString('utf16le').replace(/[^\p{L}\p{N}\p{P}\s]+/gu, ' ')
  const latin = b.toString('latin1').replace(/[^\x20-\x7E\xA0-\xFF\n]+/g, ' ')
  const util = (t: string) => (t.match(/\p{L}{3,}/gu) ?? []).length
  return (util(utf16) > util(latin) ? utf16 : latin).replace(/[ \t]{2,}/g, ' ')
}

export async function inspeccionDeCuerpo(url: string, cuerpo: Buffer, tipo: string): Promise<Inspeccion> {
  const cabecera = cuerpo.subarray(0, 8).toString('latin1')
  let formato: Formato = 'otro'
  let texto = ''
  if (cabecera.startsWith('%PDF') || /pdf/i.test(tipo)) {
    formato = 'pdf'
    texto = (await extraerPaginas(cuerpo, 'application/pdf', url)).paginas.map((p) => p.texto).join('\n')
  } else if (cuerpo.subarray(0, 4).toString('hex') === 'd0cf11e0' || /msword|officedocument/i.test(tipo)) {
    formato = 'doc'
    texto = textoDeDoc(cuerpo)
  } else if (/html|text/i.test(tipo) || /^\s*</.test(cuerpo.subarray(0, 200).toString('latin1'))) {
    formato = 'html'
    const charset = (tipo.match(/charset=([\w-]+)/i)?.[1] ?? cuerpo.subarray(0, 2_000).toString('latin1').match(/charset=["']?([\w-]+)/i)?.[1] ?? 'utf-8').toLowerCase()
    texto = htmlATexto(cuerpo.toString(/8859|latin|1252/.test(charset) ? 'latin1' : 'utf-8'))
  }
  return { url, formato, titulo: tituloDeDocumento(texto), ultimaReforma: ultimaReformaDe(texto), texto: normal(texto), legible: texto, huella: createHash('sha256').update(cuerpo).digest('hex') }
}

export async function inspeccionarFuente(url: string, señal: AbortSignal): Promise<Inspeccion> {
  const r = await fetch(url, { signal: señal, redirect: 'follow', headers: { 'user-agent': 'Mozilla/5.0 (DocenteIA verificador de fuentes oficiales)' } })
  if (!r.ok) throw new Error(`HTTP ${r.status}`)
  const largo = Number(r.headers.get('content-length') ?? 0)
  if (largo > MAX_BYTES) throw new Error('demasiado grande')
  const cuerpo = Buffer.from(await r.arrayBuffer())
  if (cuerpo.length > MAX_BYTES) throw new Error('demasiado grande')
  return inspeccionDeCuerpo(url, cuerpo, r.headers.get('content-type') ?? '')
}

const normal = (t: string) => ` ${sinAcentos(t).replace(/[^a-z0-9]+/g, ' ').trim()} `
const VACIAS = new Set('el la los las un una de del al a en y o que se su sus por para con como es son lo le este esta ese esa esto ser sera seran puede pueden'.split(' '))
// Pasajes de la respuesta presentes en el documento (secuencias de cuatro
// palabras con contenido): procedencia comprobable, no una suposición.
export function coincidencias(respuesta: string, textoNormalizado: string): number {
  return pasajesComunes(respuesta, textoNormalizado).length
}
// Los pasajes mismos (normalizados), para localizar evidencia candidata: una
// coincidencia textual SOLO localiza; el respaldo lo decide el verificador.
export function pasajesComunes(respuesta: string, textoNormalizado: string): string[] {
  const palabras = normal(respuesta).trim().split(' ').filter(Boolean)
  const vistas = new Set<string>()
  const salida: string[] = []
  for (let i = 0; i + 4 <= palabras.length; i++) {
    const v = palabras.slice(i, i + 4)
    if (v.filter((w) => !VACIAS.has(w) && w.length > 2).length < 3) continue
    const s = ` ${v.join(' ')} `
    if (vistas.has(s)) continue
    vistas.add(s)
    if (textoNormalizado.includes(s)) salida.push(s)
  }
  return salida
}
export const normalizarParaPasajes = normal
const UMBRAL_SOPORTE = 3

// Autoridad de la fuente: 3 publicador o compilador oficial (gacetas del
// catálogo, Cámara de Diputados, Senado, congresos), 2 dependencia oficial,
// 1 portal secundario (transparencia, descargas de portales, municipios).
const PRIMARIAS = /(^|\.)(dof\.gob\.mx|diputados\.gob\.mx|senado\.gob\.mx)$|congreso|periodicooficial|gaceta/i
export function rangoDeFuente(url: string): number {
  try {
    const u = new URL(url)
    const h = u.hostname.toLowerCase()
    if (PRIMARIAS.test(h) || FUENTES_OFICIALES.some((f) => f.tipo === 'gaceta_oficial' && f.host === h)) return 3
    if (/transparencia|download=|descarga/i.test(u.pathname + u.search)) return 1
    return 2
  } catch { return 0 }
}
const INSTITUCIONES: [RegExp, string][] = [
  [/(^|\.)dof\.gob\.mx$/, 'Diario Oficial de la Federación'], [/(^|\.)diputados\.gob\.mx$/, 'Cámara de Diputados'], [/(^|\.)senado\.gob\.mx$/, 'Senado de la República'],
  [/(^|\.)ordenjuridico\.gob\.mx$/, 'Orden Jurídico Nacional'], [/(^|\.)scjn\.gob\.mx$/, 'Suprema Corte de Justicia de la Nación'], [/(^|\.)sre\.gob\.mx$/, 'Secretaría de Relaciones Exteriores'],
  [/(^|\.)sep\.gob\.mx$/, 'Secretaría de Educación Pública'], [/^(www\.)?gob\.mx$/, 'Gobierno de México'],
]
function institucionDe(url: string): string {
  const h = new URL(url).hostname.toLowerCase()
  return INSTITUCIONES.find(([r]) => r.test(h))?.[1] ?? FUENTES_OFICIALES.find((f) => f.host === h)?.nombre.split(' — ')[0] ?? h.replace(/^www\./, '')
}
// Título de búsqueda descriptivo: palabras, no una fecha u hora, y completo
// (no termina en preposición, artículo o conjunción: «Programa de»).
const descriptivo = (t: string | undefined) => !!t && (t.match(/\p{L}{3,}/gu) ?? []).length >= 2 && !/^\s*\d{1,2}\/\d{1,2}\/\d{2,4}|\b[ap]\.\s?m\./i.test(t) && !/\b(?:de|del|la|las|el|los|y|e|o|para|en|a|al|con|por|sobre)\s*[:,—–-]?\s*$/i.test(t.trim())
// Título de buscador que es un fragmento del CUERPO truncado, no un título: empieza
// con un número de página seguido de minúscula («1 la Consumación…») o termina en
// un tratamiento o conector que exige continuación («…de la Muerte de Don»). Un
// número o «Introducción» solos no lo descartan.
const CONTINUACION = /\b(?:don|do[nñ]a|sr|sra|srta|dr|dra|gral|lic|ing|fray|sor|san|santa|santo|el|la|los|las|un|una|de|del|y|e|o|que|en|con|por|para|a|al)\.?\s*$/i
export const esCuerpoTruncado = (t: string) => { const x = t.replace(/\s+/g, ' ').trim(); return /^\d{1,3}\s+\p{Ll}/u.test(x) || CONTINUACION.test(x) }
// Nombre descriptivo del archivo del URL (sin inventar: sus propias palabras,
// sin acentos agregados): «fasciculo_3_momentos_estelares.pdf» → «Fasciculo 3 momentos estelares».
// Nombres que son identificadores, sellos de tiempo o hashes: ninguno.
export function nombreDeArchivo(url: string): string | null {
  let base: string
  try { base = decodeURIComponent(new URL(url).pathname.split('/').pop() ?? '') } catch { return null }
  const nombre = base.replace(/\.[a-z0-9]{2,5}$/i, '').replace(/[_\-+.]+/g, ' ').replace(/\s+/g, ' ').trim()
  const palabras = nombre.match(/\p{L}{3,}/gu) ?? []
  if (palabras.length < 2 || /\d{6,}|[0-9a-f]{12,}/i.test(nombre) || nombre.length > 90) return null
  return nombre.charAt(0).toUpperCase() + nombre.slice(1)
}
// Título oficial del catálogo canónico de referencias (mismo URL): prevalece
// sobre los metadatos del archivo o el título del buscador.
const tituloCanonico = tituloCanonicoDeUrl
const fechaVisible = (f: string) => f.split('-').reverse().join('-')
const claveOrdenamiento = (t: string) => sinAcentos(t).replace(/\b(texto vigente|pdf|doc|descargar|version|vigente|ultima reforma.*)\b/g, ' ').replace(/[^a-z0-9]+/g, ' ').trim().split(' ').slice(0, 7).join(' ')

// Edición de un documento de referencia: un avance preliminar lo declara en su
// propio inicio o en el nombre de su archivo («Avance del contenido del
// Programa sintético de la Fase 4»). La referencia (programa o plan del
// catálogo) se reconoce por su URL canónico o por su nombre en ese mismo inicio.
const AVANCE = /\bavance\b/
export function edicionDeDocumento(url: string, i: Inspeccion | null): { referencia: string | null; avance: boolean } {
  const inicio = i ? normal((i.legible ?? i.texto).slice(0, 600)) : ' '
  const archivo = normal(nombreDeArchivo(url) ?? '')
  const avance = AVANCE.test(inicio.slice(0, 120)) || AVANCE.test(archivo)
  const porUrl = CATALOGO_REFERENCIAS.find((e) => e.url === url)
  const porNombre = CATALOGO_REFERENCIAS.filter((e) => e.tipoActo === 'programa' || e.tipoActo === 'plan').find((e) => e.nombres.some((n) => { const k = normal(n); return inicio.includes(k) || archivo.includes(k) }))
  return { referencia: (porUrl ?? porNombre)?.identidad ?? null, avance }
}

export type SeleccionExterna = { fuentes: FuenteOficialExterna[]; descartadas: { host: string; motivo: string }[]; versionFuente: string | null; versionRespuesta: string | null; aviso: string | null; equivalentes: Map<string, string> }
export function seleccionarFuentesExternas(p: { resultados: Map<string, string>; citadas: Set<string>; inspecciones: Map<string, Inspeccion>; respuesta: string; historico: boolean; consultadoEn: string }): SeleccionExterna {
  const descartadas: SeleccionExterna['descartadas'] = []
  const host = (u: string) => { try { return new URL(u).hostname } catch { return u } }
  const candidatas = [...p.resultados.keys()].filter(esDominioOficial).map((url) => {
    const i = p.inspecciones.get(url) ?? null
    const soporte = i && i.texto.trim() ? coincidencias(p.respuesta, i.texto) : null
    return { url, i, soporte, citada: p.citadas.has(url), rango: rangoDeFuente(url), titulo: tituloCanonico(url) ?? (descriptivo(i?.titulo ?? undefined) ? i!.titulo : null) ?? (descriptivo(p.resultados.get(url)) && !esCuerpoTruncado(p.resultados.get(url)!) ? legible(p.resultados.get(url)!) : null) ?? (i?.formato === 'pdf' || i?.formato === 'doc' ? nombreDeArchivo(url) : null) }
  })
  const usadas = candidatas.filter((c) => {
    if (c.soporte !== null && c.soporte < UMBRAL_SOPORTE) { if (c.citada) descartadas.push({ host: host(c.url), motivo: 'sin_pasajes_de_la_respuesta' }); return false }
    if (c.soporte === null && !c.citada) return false
    return true
  })
  // Si alguna fuente se comprobó contra la respuesta, las que no se pudieron
  // leer (sin texto ni versión) no se muestran junto a ella.
  if (usadas.some((c) => (c.soporte ?? 0) >= UMBRAL_SOPORTE)) {
    for (const c of usadas.filter((x) => x.soporte === null)) descartadas.push({ host: host(c.url), motivo: 'no_verificable' })
    usadas.splice(0, usadas.length, ...usadas.filter((x) => x.soporte !== null))
  }
  // Un documento, una fuente: las URL con el mismo archivo (huella) se reúnen
  // en la mejor (más soporte, rango, citada); sus citas pasan a ella.
  const equivalentes = new Map<string, string>()
  const mejor = (a: (typeof usadas)[number], b: (typeof usadas)[number]) => (b.soporte ?? 0) - (a.soporte ?? 0) || b.rango - a.rango || Number(b.citada) - Number(a.citada) || Number(!!tituloCanonico(b.url)) - Number(!!tituloCanonico(a.url))
  for (const g of Map.groupBy(usadas.filter((c) => c.i?.huella), (c) => c.i!.huella!).values()) {
    if (g.length < 2) continue
    const [conservada, ...repetidas] = [...g].sort(mejor)
    for (const r of repetidas) {
      equivalentes.set(r.url, conservada.url)
      descartadas.push({ host: host(r.url), motivo: 'mismo_documento' })
      if (r.citada) conservada.citada = true
      if (!conservada.titulo && r.titulo) conservada.titulo = r.titulo
    }
    usadas.splice(0, usadas.length, ...usadas.filter((c) => !repetidas.includes(c)))
  }
  // Avance preliminar y edición definitiva de la misma referencia: solo la
  // definitiva (salvo que se pida la comparación); un avance solo se muestra
  // rotulado como tal.
  const ediciones = new Map(usadas.map((c) => [c.url, edicionDeDocumento(c.url, c.i)]))
  const definitivas = new Set(usadas.flatMap((c) => { const e = ediciones.get(c.url)!; return e.referencia && !e.avance ? [e.referencia] : [] }))
  if (!p.historico) {
    for (const c of usadas.filter((x) => { const e = ediciones.get(x.url)!; return e.avance && !!e.referencia && definitivas.has(e.referencia) })) descartadas.push({ host: host(c.url), motivo: 'avance_con_edicion_definitiva' })
    usadas.splice(0, usadas.length, ...usadas.filter((x) => { const e = ediciones.get(x.url)!; return !(e.avance && e.referencia && definitivas.has(e.referencia)) }))
  }
  // Un ordenamiento, una versión: la más reciente entre las fuentes usadas.
  const grupos = new Map<string, typeof usadas>()
  for (const c of usadas) {
    const k = c.titulo ? claveOrdenamiento(c.titulo) : c.url
    grupos.set(k, [...(grupos.get(k) ?? []), c])
  }
  const elegidas: typeof usadas = []
  let versionFuente: string | null = null
  for (const g of grupos.values()) {
    const versiones = g.map((c) => c.i?.ultimaReforma).filter((v): v is string => !!v).sort()
    const vigente = versiones.at(-1) ?? null
    const vigentes = p.historico || !vigente ? g : g.filter((c) => {
      if (c.i?.ultimaReforma === vigente) return true
      descartadas.push({ host: host(c.url), motivo: c.i?.ultimaReforma ? `version_anterior_${c.i.ultimaReforma}` : 'version_no_verificada' })
      return false
    })
    if (vigente && (!versionFuente || vigente > versionFuente)) versionFuente = vigente
    vigentes.sort((a, b) => (b.soporte ?? 0) - (a.soporte ?? 0) || b.rango - a.rango || Number(a.i?.formato === 'doc') - Number(b.i?.formato === 'doc') || Number(b.citada) - Number(a.citada))
    elegidas.push(...vigentes.slice(0, 2))
  }
  elegidas.sort((a, b) => b.rango - a.rango || (b.soporte ?? 0) - (a.soporte ?? 0))
  const fuentes: FuenteOficialExterna[] = elegidas.slice(0, 4).map((c) => {
    const formato = c.i?.formato === 'pdf' ? ' (PDF)' : c.i?.formato === 'doc' ? ' (Word)' : ''
    const version = c.i?.ultimaReforma && !p.historico ? `, última reforma DOF ${fechaVisible(c.i.ultimaReforma)}` : ''
    const base = c.titulo ?? institucionDe(c.url)
    const avance = ediciones.get(c.url)?.avance ? ' — avance preliminar, no es la edición definitiva' : ''
    const titulo = `${base}${c.titulo ? ` — ${institucionDe(c.url)}` : ''}${avance}${version}${formato}`.slice(0, 400)
    return { tipo: 'oficial_externa', titulo, url: c.url, consultadoEn: p.consultadoEn }
  })
  // La respuesta dice una «última reforma» distinta de la verificada.
  const m = p.respuesta.match(/[úu]ltima reforma[^.\n]{0,60}?(\d{1,2})[-/](\d{1,2})[-/](\d{4})|[úu]ltima reforma[^.\n]{0,60}?(\d{1,2}) de (\p{L}+) de (\d{4})/iu)
  const versionRespuesta = m ? (m[1] ? iso(m[1], m[2], m[3]) : iso(m[4], m[5], m[6])) : null
  const aviso = versionRespuesta && versionFuente && versionRespuesta !== versionFuente && !p.historico
    ? `Nota: el texto vigente consultado registra como última reforma la publicada el ${fechaVisible(versionFuente)}.` : null
  return { fuentes, descartadas, versionFuente, versionRespuesta, aviso, equivalentes }
}

// Pide comparar versiones o el texto histórico.
export const pideHistorico = (mensaje: string) => /hist[oó]ric|versi[oó]n anterior|compar|antes de la reforma|texto original|c[oó]mo dec[ií]a/i.test(mensaje)
