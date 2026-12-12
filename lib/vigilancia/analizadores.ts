// lib/vigilancia/analizadores.ts
//
// Analizadores deterministas de las fuentes oficiales verificadas (sin IA).
// Cada uno devuelve publicaciones con identidad estable y la evidencia
// normalizada que se guarda (su huella decide si hay versión nueva). Una
// página vigilada por huella se normaliza a texto (sin scripts, estilos ni
// marcas) para que un cambio de presentación no cuente como versión.

export type PublicacionAnalizada = {
  identidad: string
  url: string
  titulo: string
  dependencia: string | null
  fechaPublicacion: string | null // AAAA-MM-DD
  evidencia: string               // contenido normalizado que se conserva
  tipoContenido: 'application/json' | 'text/plain'
}

const ENTIDADES: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ', aacute: 'á', eacute: 'é', iacute: 'í', oacute: 'ó', uacute: 'ú', Aacute: 'Á', Eacute: 'É', Iacute: 'Í', Oacute: 'Ó', Uacute: 'Ú', ntilde: 'ñ', Ntilde: 'Ñ', uuml: 'ü', Uuml: 'Ü', iquest: '¿', iexcl: '¡', laquo: '«', raquo: '»', ndash: '–', mdash: '—', hellip: '…' }
export function decodificarEntidades(s: string): string {
  return s
    .replace(/&#(\d+);/g, (_m, n) => String.fromCodePoint(Number(n)))
    .replace(/&#x([0-9a-f]+);/gi, (_m, n) => String.fromCodePoint(parseInt(n, 16)))
    .replace(/&([a-z]+);/gi, (m, n) => ENTIDADES[n] ?? m)
}
const limpiar = (s: string) => decodificarEntidades(s.replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1').replace(/<[^>]+>/g, ' ')).replace(/\s+/g, ' ').trim()
const evidenciaJson = (o: Record<string, unknown>) => JSON.stringify(o, Object.keys(o).sort())

const MESES: Record<string, string> = { enero: '01', febrero: '02', marzo: '03', abril: '04', mayo: '05', junio: '06', julio: '07', agosto: '08', septiembre: '09', setiembre: '09', octubre: '10', noviembre: '11', diciembre: '12' }
const MESES_RFC: Record<string, string> = { Jan: '01', Feb: '02', Mar: '03', Apr: '04', May: '05', Jun: '06', Jul: '07', Aug: '08', Sep: '09', Oct: '10', Nov: '11', Dec: '12' }
export function fechaDdMmAaaa(s: string | undefined | null): string | null {
  const m = s?.match(/(\d{2})\/(\d{2})\/(\d{4})/)
  return m ? `${m[3]}-${m[2]}-${m[1]}` : null
}
function fechaRfc822(s: string | undefined): string | null {
  const m = s?.match(/(\d{1,2}) ([A-Z][a-z]{2}) (\d{4})/)
  return m && MESES_RFC[m[2]] ? `${m[3]}-${MESES_RFC[m[2]]}-${m[1].padStart(2, '0')}` : null
}
function fechaTextoEs(s: string): string | null {
  const m = s.toLowerCase().match(/(\d{1,2}) de ([a-záéíóú]+) de (\d{4})/)
  return m && MESES[m[2]] ? `${m[3]}-${MESES[m[2]]}-${m[1].padStart(2, '0')}` : null
}
const etiqueta = (bloque: string, nombre: string) => bloque.match(new RegExp(`<${nombre}>([\\s\\S]*?)</${nombre}>`, 'i'))?.[1]

// DOF: sumario RSS (ISO-8859-1). title = PODER/DEPENDENCIA, description = nota.
export function analizarDofSumario(cuerpo: Buffer): PublicacionAnalizada[] {
  const texto = new TextDecoder('latin1').decode(cuerpo)
  return [...texto.matchAll(/<item>([\s\S]*?)<\/item>/g)].flatMap(([, item]) => {
    const enlace = limpiar(etiqueta(item, 'link') ?? '')
    const codigo = enlace.match(/codigo=(\d+)/)?.[1]
    if (!codigo) return []
    const titulo = limpiar(etiqueta(item, 'description') ?? '')
    const dependencia = limpiar(etiqueta(item, 'title') ?? '') || null
    const fecha = fechaDdMmAaaa(etiqueta(item, 'valueDate') ?? enlace)
    const url = `https://dof.gob.mx/nota_detalle.php?codigo=${codigo}&fecha=${enlace.match(/fecha=([\d/]+)/)?.[1] ?? ''}`
    return [{ identidad: `dof:${codigo}`, url, titulo: titulo || `DOF ${codigo}`, dependencia, fechaPublicacion: fecha, evidencia: evidenciaJson({ codigo, titulo, dependencia, fecha, url }), tipoContenido: 'application/json' as const }]
  })
}

// DOF: índice de una edición (MAT/VES/EXT) por fecha. La dependencia es el
// último encabezado «subtitle_azul» anterior a cada nota.
export function analizarDofIndice(cuerpo: Buffer, edicion: string): PublicacionAnalizada[] {
  const html = cuerpo.toString('utf-8')
  const salida: PublicacionAnalizada[] = []
  const vistos = new Set<string>()
  let dependencia: string | null = null
  const patron = /class="subtitle_azul">([\s\S]*?)<\/td>|<a href="\/?nota_detalle\.php\?codigo=(\d+)&amp;fecha=([\d/]+)"[^>]*>([\s\S]*?)<\/a>/g
  for (const m of html.matchAll(patron)) {
    if (m[1] !== undefined) { dependencia = limpiar(m[1].replace(/<!--[\s\S]*?-->/g, '').replace(/<a[\s\S]*$/, '')) || null; continue }
    const codigo = m[2]
    if (vistos.has(codigo)) continue
    vistos.add(codigo)
    const fecha = fechaDdMmAaaa(m[3])
    const titulo = limpiar(m[4])
    const url = `https://dof.gob.mx/nota_detalle.php?codigo=${codigo}&fecha=${m[3]}`
    salida.push({ identidad: `dof:${codigo}`, url, titulo: titulo || `DOF ${codigo}`, dependencia, fechaPublicacion: fecha, evidencia: evidenciaJson({ codigo, titulo, dependencia, fecha, url, edicion }), tipoContenido: 'application/json' })
  }
  return salida
}

// gob.mx (SEP, ISSSTE, FOVISSSTE): fragmento JS con artículos de prensa.
export function analizarListadoGobMx(cuerpo: Buffer, dependencia: string): PublicacionAnalizada[] {
  const texto = cuerpo.toString('utf-8').replace(/\\"/g, '"').replace(/\\n/g, '\n').replace(/\\\//g, '/')
  return [...texto.matchAll(/<article>([\s\S]*?)<\/article>/g)].flatMap(([, art]) => {
    const ruta = art.match(/href="(\/[a-z0-9-]+\/prensa\/[a-z0-9-]+)(?:\?[^"]*)?"/)?.[1]
    if (!ruta) return []
    const titulo = limpiar(art.match(/<h2>([\s\S]*?)<\/h2>/)?.[1] ?? '')
    const fecha = art.match(/datetime="(\d{4}-\d{2}-\d{2})/)?.[1] ?? fechaTextoEs(limpiar(art.match(/<time[^>]*>([\s\S]*?)<\/time>/)?.[1] ?? ''))
    const url = `https://www.gob.mx${ruta}`
    return [{ identidad: `gobmx:${ruta}`, url, titulo: titulo || ruta, dependencia, fechaPublicacion: fecha, evidencia: evidenciaJson({ ruta, titulo, fecha, dependencia }), tipoContenido: 'application/json' as const }]
  })
}

// RSS 2.0 genérico (WordPress de autoridades estatales).
export function analizarRss(cuerpo: Buffer, prefijo: string, dependencia: string): PublicacionAnalizada[] {
  const texto = cuerpo.toString('utf-8')
  return [...texto.matchAll(/<item>([\s\S]*?)<\/item>/g)].flatMap(([, item]) => {
    const url = limpiar(etiqueta(item, 'link') ?? '')
    if (!/^https:\/\//.test(url)) return []
    const guid = limpiar(etiqueta(item, 'guid') ?? '') || url
    const titulo = limpiar(etiqueta(item, 'title') ?? '')
    const fecha = fechaRfc822(etiqueta(item, 'pubDate'))
    const resumen = limpiar(etiqueta(item, 'description') ?? '').slice(0, 2000)
    return [{ identidad: `${prefijo}:${guid}`.slice(0, 300), url, titulo: titulo || url, dependencia, fechaPublicacion: fecha, evidencia: evidenciaJson({ guid, titulo, fecha, url, resumen }), tipoContenido: 'application/json' as const }]
  })
}

// Periódico Oficial (búsqueda JSON oficial). Fallo de forma: error explícito.
export type RespuestaPeriodico = { total: number; pagina: number; resultadosPorPagina: number; resultados: { id: number; fecha_publicacion: string; seccion?: string; tomo?: string; numero?: string; tiraje?: string; sumario: string; tipo?: string; nombre_pdf: string }[] }
export function analizarPeriodicoNayarit(cuerpo: Buffer): { publicaciones: PublicacionAnalizada[]; total: number; porPagina: number } {
  const datos = JSON.parse(cuerpo.toString('utf-8')) as RespuestaPeriodico
  if (!Array.isArray(datos?.resultados) || typeof datos.total !== 'number') throw new Error('respuesta del Periódico Oficial con forma inesperada')
  const publicaciones = datos.resultados.flatMap((r) => {
    if (!Number.isInteger(r.id) || !/^\d{4}-\d{2}-\d{2}$/.test(r.fecha_publicacion) || typeof r.nombre_pdf !== 'string') return []
    const url = `https://periodicooficial.nayarit.gob.mx/descargar_pdf.php?archivo=${encodeURIComponent(r.nombre_pdf)}.pdf`
    const titulo = limpiar(r.sumario ?? '').slice(0, 2000)
    return [{ identidad: `po-na:${r.id}`, url, titulo: titulo || `Periódico Oficial ${r.id}`, dependencia: 'Periódico Oficial del Estado de Nayarit', fechaPublicacion: r.fecha_publicacion, evidencia: evidenciaJson({ id: r.id, fecha: r.fecha_publicacion, seccion: r.seccion ?? null, tomo: r.tomo ?? null, numero: r.numero ?? null, tiraje: r.tiraje ?? null, tipo: r.tipo ?? null, sumario: titulo, pdf: r.nombre_pdf }), tipoContenido: 'application/json' as const }]
  })
  return { publicaciones, total: datos.total, porPagina: datos.resultadosPorPagina || 10 }
}

// Página vigilada por huella: texto normalizado (sin scripts, estilos,
// comentarios ni marcas). Un cambio aquí es «actualización de contenido»,
// nunca por sí mismo una reforma.
export function analizarPaginaHuella(cuerpo: Buffer, url: string): PublicacionAnalizada[] {
  const html = cuerpo.toString('utf-8')
  const titulo = limpiar(html.match(/<title[^>]*>([\s\S]*?)<\/title>/i)?.[1] ?? '') || url
  const texto = limpiar(html.replace(/<script[\s\S]*?<\/script>/gi, ' ').replace(/<style[\s\S]*?<\/style>/gi, ' ').replace(/<!--[\s\S]*?-->/g, ' '))
  if (texto.length < 50) throw new Error('página sin contenido suficiente')
  return [{ identidad: `pagina:${url}`, url, titulo, dependencia: null, fechaPublicacion: null, evidencia: texto, tipoContenido: 'text/plain' }]
}
