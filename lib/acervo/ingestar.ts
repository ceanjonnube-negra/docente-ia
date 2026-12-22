// lib/acervo/ingestar.ts
//
// Ingestión centralizada, incremental e idempotente del acervo educativo,
// compartida por todos los docentes. Sin IA ni dependencias nuevas:
//   1. planificar: solo lo nuevo, lo rechazado o lo verificado hace más de N
//      días (las demás entradas no se descargan).
//   2. procesar: descarga segura (hosts permitidos, IP pública, TLS
//      verificado), texto por página, identidad contra el contenido (marcas
//      obligatorias, reutilizando identificar), edición y ciclo del propio
//      documento, huella del texto normalizado y fragmentos.
//   3. sqlDelLote: una sola transacción. Misma huella → solo metadatos y
//      verificación (no se vuelve a fragmentar ni a escribir fragmentos). Huella nueva →
//      se reemplazan sus fragmentos. Un rechazo nunca borra un documento ya
//      indexado (una falla transitoria no destruye evidencia válida).
// Los originales no se almacenan: solo fragmentos y huella.

import { createHash } from 'node:crypto'
import { descargarSeguro } from '@/lib/vigilancia/descargaSegura'
import { extraerPaginas } from '@/lib/vigilancia/textoOficial'
import { CATALOGO_REFERENCIAS } from '@/lib/vigilancia/referencias/catalogo'
import { identificar, normalizarOficial } from '@/lib/vigilancia/referencias/verificar'
import type { EntradaAcervo } from './catalogo'
import { fragmentosCurriculares, fragmentosDePaginas, VERSION_FRAGMENTACION, type FragmentoNuevo } from './fragmentar'

export type EstadoAcervo = { identidad: string; huella: string | null; estado: 'indexado' | 'rechazado'; verificado_en: string }[]

export type FilaAcervo = {
  identidad: string; autoridad: 'curricular' | 'factual'; institucion: string; titulo: string; url: string
  niveles: string[]; grados: number[]; fases: number[]; areas: string[]; edicion: string | null; ciclo: string | null
  referencia: string | null; huella: string; bytes: number; paginas: number
}
export type ResultadoEntrada =
  | { tipo: 'indexado'; fila: FilaAcervo; fragmentos: FragmentoNuevo[] }
  | { tipo: 'rechazado'; entrada: EntradaAcervo; motivo: string }

const TIPOS = /^(text\/html|application\/pdf|application\/octet-stream)/i
const MAX_BYTES = 120 * 1024 * 1024
const DIA_MS = 24 * 60 * 60 * 1000

export function planificar(catalogo: EntradaAcervo[], estado: EstadoAcervo, opciones: { ahora?: number; vigenciaDias?: number; forzar?: boolean; identidades?: string[] } = {}): EntradaAcervo[] {
  const ahora = opciones.ahora ?? Date.now()
  const vigencia = (opciones.vigenciaDias ?? 30) * DIA_MS
  const porIdentidad = new Map(estado.map((e) => [e.identidad, e]))
  return catalogo.filter((e) => {
    if (opciones.identidades?.length && !opciones.identidades.includes(e.identidad)) return false
    if (opciones.forzar) return true
    const previo = porIdentidad.get(e.identidad)
    return !previo || previo.estado !== 'indexado' || ahora - Date.parse(previo.verificado_en) > vigencia
  })
}

// Edición y ciclo tal como los declara el documento (primeras páginas).
export function edicionYCiclo(texto: string): { edicion: string | null; ciclo: string | null } {
  const inicio = texto.slice(0, 20000).replace(/\s+/g, ' ')
  const ciclo = inicio.match(/ciclo escolar (20\d{2})\s*[-–]\s*(20\d{2})/i)
  const ORD = '(?:Primera|Segunda|Tercera|Cuarta|Quinta|Sexta)'
  const edicion = inicio.match(new RegExp(`(${ORD} edición,?\\s*20\\d{2}(?:,?\\s+${ORD} reimpresión,?\\s*20\\d{2})?(?:\\s*\\(ciclo escolar 20\\d{2}\\s*[-–]\\s*20\\d{2}\\))?)`, 'i'))
  return { edicion: edicion ? edicion[1].trim().slice(0, 200) : null, ciclo: ciclo ? `${ciclo[1]}-${ciclo[2]}` : null }
}

// Huella del contenido indexado: texto normalizado + versión de la fragmentación.
const huellaDe = (texto: string) => createHash('sha256').update(`${normalizarOficial(texto)}|fragmentacion:${VERSION_FRAGMENTACION}`).digest('hex')

export async function procesar(e: EntradaAcervo): Promise<ResultadoEntrada> {
  try {
    const referencia = e.autoridad === 'curricular' ? CATALOGO_REFERENCIAS.find((r) => r.identidad === e.referencia) : null
    if (e.autoridad === 'curricular' && !referencia) return { tipo: 'rechazado', entrada: e, motivo: 'referencia curricular inexistente en el catálogo' }
    const url = referencia ? referencia.url : (e as Extract<EntradaAcervo, { autoridad: 'factual' }>).url
    const hosts = referencia ? referencia.hosts : (e as Extract<EntradaAcervo, { autoridad: 'factual' }>).hosts
    const d = await descargarSeguro(url, { hosts: new Set(hosts), tiposPermitidos: TIPOS, maxBytes: MAX_BYTES, tiempoMs: 240_000 })
    const { formato, paginas } = await extraerPaginas(d.cuerpo, d.tipoContenido, url)
    const texto = paginas.map((p) => p.texto).join('\n')
    const id = referencia
      ? identificar(texto, referencia)
      : identificar(texto, { marcas: e.autoridad === 'factual' ? e.marcas : [], titulo: { tipo: 'fijo', valor: e.autoridad === 'factual' ? e.titulo : '' }, fechaPublicacion: null, url })
    if (!id.ok) return { tipo: 'rechazado', entrada: e, motivo: `identidad: ${id.motivo}`.slice(0, 300) }
    const fragmentos = e.autoridad === 'curricular'
      ? fragmentosCurriculares(paginas, e.fases.length === 1 ? e.fases[0] : null, url, e.tituloCorto)
      : fragmentosDePaginas(formato === 'pdf' ? paginas : paginas.map((p) => ({ ...p, num: null })), url, e.tituloCorto)
    if (!fragmentos.length) return { tipo: 'rechazado', entrada: e, motivo: 'sin texto confiable para fragmentar' }
    const { edicion, ciclo } = edicionYCiclo(texto)
    return {
      tipo: 'indexado',
      fila: {
        identidad: e.identidad, autoridad: e.autoridad, institucion: e.autoridad === 'factual' ? e.institucion : referencia!.dependencia,
        titulo: id.titulo, url, niveles: e.niveles, grados: e.grados, fases: e.fases, areas: e.areas, edicion, ciclo,
        referencia: referencia ? referencia.identidad : null, huella: huellaDe(texto), bytes: d.cuerpo.length, paginas: paginas.length,
      },
      fragmentos,
    }
  } catch (err) {
    return { tipo: 'rechazado', entrada: e, motivo: (err as Error).message.slice(0, 300) }
  }
}

// ---------------- SQL del lote (una transacción) ----------------
const lit = (s: string | null) => (s === null ? 'null' : `'${s.replace(/\u0000/g, '').replace(/'/g, "''")}'`)
const textos = (a: string[]) => `array[${a.map(lit).join(',')}]::text[]`
const enteros = (a: number[]) => `array[${a.map((n) => String(Math.trunc(n))).join(',')}]::smallint[]`

export function sqlDelLote(resultados: ResultadoEntrada[], estado: EstadoAcervo): { sql: string; resumen: { identidad: string; accion: string; fragmentos: number; motivo?: string }[] } {
  const previo = new Map(estado.map((e) => [e.identidad, e]))
  const partes: string[] = ['begin;']
  const resumen: { identidad: string; accion: string; fragmentos: number; motivo?: string }[] = []
  for (const r of resultados) {
    if (r.tipo === 'rechazado') {
      const p = previo.get(r.entrada.identidad)
      if (p?.estado === 'indexado') { resumen.push({ identidad: r.entrada.identidad, accion: 'rechazo_transitorio_conserva_indexado', fragmentos: 0, motivo: r.motivo }); continue }
      const e = r.entrada
      const ref = e.autoridad === 'curricular' ? CATALOGO_REFERENCIAS.find((x) => x.identidad === e.referencia) : null
      const institucion = e.autoridad === 'factual' ? e.institucion : ref?.dependencia ?? 'SEP'
      const url = e.autoridad === 'factual' ? e.url : ref?.url ?? 'https://www.sep.gob.mx'
      const titulo = e.autoridad === 'factual' ? e.titulo : e.tituloCorto
      partes.push(`insert into public.acervo_documentos (identidad, autoridad, institucion, titulo, url, niveles, grados, fases, areas, reutilizacion, referencia_id, estado, motivo, verificado_en)
values (${lit(e.identidad)}, ${lit(e.autoridad)}, ${lit(institucion)}, ${lit(titulo)}, ${lit(url)}, ${textos(e.niveles)}, ${enteros(e.grados)}, ${enteros(e.fases)}, ${textos(e.areas)}, 'extractos_con_enlace', ${e.autoridad === 'curricular' ? `(select id from public.documentos_oficiales where identidad = ${lit(e.referencia)} and clase = 'referencia')` : 'null'}, 'rechazado', ${lit(r.motivo)}, now())
on conflict (identidad) do update set estado = 'rechazado', motivo = excluded.motivo, verificado_en = now();`)
      resumen.push({ identidad: e.identidad, accion: 'rechazado', fragmentos: 0, motivo: r.motivo })
      continue
    }
    const f = r.fila
    const p = previo.get(f.identidad)
    if (p?.estado === 'indexado' && p.huella === f.huella) {
      // Mismo contenido: solo metadatos y verificación (los fragmentos no se tocan).
      partes.push(`update public.acervo_documentos set institucion = ${lit(f.institucion)}, titulo = ${lit(f.titulo)}, url = ${lit(f.url)}, niveles = ${textos(f.niveles)}, grados = ${enteros(f.grados)}, fases = ${enteros(f.fases)}, areas = ${textos(f.areas)}, edicion = ${lit(f.edicion)}, ciclo = ${lit(f.ciclo)}, verificado_en = now() where identidad = ${lit(f.identidad)};`)
      resumen.push({ identidad: f.identidad, accion: 'sin_cambios', fragmentos: 0 })
      continue
    }
    partes.push(`insert into public.acervo_documentos (identidad, autoridad, institucion, titulo, url, niveles, grados, fases, areas, edicion, ciclo, reutilizacion, referencia_id, huella, bytes, paginas, fragmentos, estado, motivo, verificado_en)
values (${lit(f.identidad)}, ${lit(f.autoridad)}, ${lit(f.institucion)}, ${lit(f.titulo)}, ${lit(f.url)}, ${textos(f.niveles)}, ${enteros(f.grados)}, ${enteros(f.fases)}, ${textos(f.areas)}, ${lit(f.edicion)}, ${lit(f.ciclo)}, 'extractos_con_enlace', ${f.referencia ? `(select id from public.documentos_oficiales where identidad = ${lit(f.referencia)} and clase = 'referencia')` : 'null'}, ${lit(f.huella)}, ${f.bytes}, ${f.paginas}, ${r.fragmentos.length}, 'indexado', null, now())
on conflict (identidad) do update set autoridad = excluded.autoridad, institucion = excluded.institucion, titulo = excluded.titulo, url = excluded.url, niveles = excluded.niveles, grados = excluded.grados, fases = excluded.fases, areas = excluded.areas, edicion = excluded.edicion, ciclo = excluded.ciclo, referencia_id = excluded.referencia_id, huella = excluded.huella, bytes = excluded.bytes, paginas = excluded.paginas, fragmentos = excluded.fragmentos, estado = 'indexado', motivo = null, verificado_en = now();
delete from public.fragmentos_acervo where documento_id = (select id from public.acervo_documentos where identidad = ${lit(f.identidad)});`)
    for (let i = 0; i < r.fragmentos.length; i += 200) {
      const filas = r.fragmentos.slice(i, i + 200).map((x) => `(${x.orden}, ${x.pagina ?? 'null'}, ${lit(x.encabezado)}, ${lit(x.texto)}, ${lit(x.url)})`)
      partes.push(`insert into public.fragmentos_acervo (documento_id, orden, pagina, encabezado, texto, url, autoridad, fases, grados)
select d.id, v.orden::integer, v.pagina::integer, v.encabezado::text, v.texto::text, v.url::text, d.autoridad, d.fases, d.grados
from public.acervo_documentos d, (values ${filas.join(',\n')}) as v(orden, pagina, encabezado, texto, url)
where d.identidad = ${lit(f.identidad)};`)
    }
    resumen.push({ identidad: f.identidad, accion: p ? 'actualizado' : 'nuevo', fragmentos: r.fragmentos.length })
  }
  // Estadísticas del índice al día (el peso por rareza usa reltuples).
  if (resumen.some((r) => r.accion === 'nuevo' || r.accion === 'actualizado')) partes.push('analyze public.fragmentos_acervo;')
  partes.push('commit;')
  return { sql: partes.join('\n'), resumen }
}
