// lib/vigilancia/referencias/sincronizar.ts
//
// SERVER-ONLY. Carga y verificación del catálogo de referencia en la memoria
// documental existente (documentos_oficiales clase 'referencia',
// versiones_documento, originales direccionados por contenido en el bucket
// de vigilancia y su texto canónico). Los anexos verificados forman parte de
// la MISMA versión: su huella combina principal y anexos (agregar un anexo es
// una versión nueva del mismo documento, nunca otro documento). Idempotente.
// Nunca crea novedades; lo que no se verifica no se escribe y se informa.

import { createHash } from 'node:crypto'
import type { SupabaseClient } from '@supabase/supabase-js'
import { descargarSeguro } from '../descargaSegura'
import { extraerPaginas } from '../textoOficial'
import { almacenServidor } from '../canonicoServidor'
import { obtenerTextoCanonico } from '../textoCanonico'
import { CATALOGO_REFERENCIAS, type EntradaCatalogo } from './catalogo'
import { dependenciaDe, evaluarVigencia, identificar, identificarAnexo, normalizarOficial } from './verificar'

const BUCKET = 'vigilancia-evidencias'
const TIPOS = /^(text\/html|application\/pdf|application\/octet-stream)/i
const MAX_BYTES = 120 * 1024 * 1024

export type AnexoVersion = { nombre: string; url: string; ruta: string; sha256: string; bytes: number; caracteres: number }
export type ReporteReferencias = {
  cargados: { identidad: string; titulo: string; vigencia: string; evidencia: string | null; version: 'nueva' | 'existente'; unidades: number; anexos: { nombre: string; caracteres: number }[] }[]
  rechazados: { identidad: string; url: string; motivo: string }[]
}

const sha = (b: Buffer) => createHash('sha256').update(b).digest('hex')
const rutaDe = (h: string) => `sha256/${h.slice(0, 2)}/${h}`

async function descargarTexto(url: string, hosts: string[]) {
  const r = await descargarSeguro(url, { hosts: new Set(hosts), tiposPermitidos: TIPOS, maxBytes: MAX_BYTES, tiempoMs: 240_000 })
  const { paginas } = await extraerPaginas(r.cuerpo, r.tipoContenido, url)
  return { cuerpo: r.cuerpo, tipo: r.tipoContenido, texto: paginas.map((p) => p.texto).join('\n') }
}

async function guardarOriginal(sb: SupabaseClient, cuerpo: Buffer, tipo: string): Promise<{ ruta: string; huella: string }> {
  const huella = sha(cuerpo)
  const ruta = rutaDe(huella)
  const r = await sb.storage.from(BUCKET).upload(ruta, cuerpo, { contentType: tipo, upsert: false })
  if (r.error && !/exist|duplicate/i.test(r.error.message)) throw new Error(`original ${ruta}: ${r.error.message}`)
  return { ruta, huella }
}

export async function sincronizarReferencias(sb: SupabaseClient, opciones: { identidades?: string[]; catalogo?: EntradaCatalogo[]; hoy?: string } = {}): Promise<ReporteReferencias> {
  const catalogo = (opciones.catalogo ?? CATALOGO_REFERENCIAS).filter((e) => !opciones.identidades?.length || opciones.identidades.includes(e.identidad))
  const hoy = opciones.hoy ?? new Date().toISOString().slice(0, 10)
  const reporte: ReporteReferencias = { cargados: [], rechazados: [] }
  const verificados = new Map<string, { entrada: EntradaCatalogo; documentoId: string; normalizado: string }>()
  const almacen = almacenServidor(sb, true)

  for (const e of catalogo) {
    try {
      const d = await descargarTexto(e.url, e.hosts)
      const id = identificar(d.texto, e)
      if (!id.ok) { reporte.rechazados.push({ identidad: e.identidad, url: e.url, motivo: id.motivo }); continue }
      const principal = await guardarOriginal(sb, d.cuerpo, d.tipo)
      // Anexos: todos deben verificarse; si uno no corresponde, la versión no se registra.
      const anexos: AnexoVersion[] = []
      const anexosTexto: string[] = []
      for (const a of e.anexos ?? []) {
        const da = await descargarTexto(a.url, a.hosts)
        const ok = identificarAnexo(da.texto, a)
        if (!ok.ok) throw new Error(ok.motivo)
        const g = await guardarOriginal(sb, da.cuerpo, da.tipo)
        anexos.push({ nombre: a.nombre, url: a.url, ruta: g.ruta, sha256: g.huella, bytes: da.cuerpo.length, caracteres: normalizarOficial(da.texto).length })
        anexosTexto.push(da.texto)
      }
      // Huella de la versión sobre el TEXTO normalizado (las páginas HTML del DOF
      // cambian en partes dinámicas sin cambiar el documento); los originales
      // conservan su huella de bytes en el almacenamiento.
      const huellaTexto = (t: string) => sha(Buffer.from(normalizarOficial(t)))
      const huella = sha(Buffer.from([huellaTexto(d.texto), ...anexosTexto.map(huellaTexto)].join('|')))
      const doc = await sb.from('documentos_oficiales').upsert({
        identidad: e.identidad, fuente: e.fuente, url: e.url, titulo: id.titulo, dependencia: e.dependencia, entidad_fuente: e.entidadFuente,
        fecha_publicacion: id.fechaPublicacion, prefiltro: 'candidata', prefiltro_version: 1, estado_clasificacion: 'clasificada',
        categorias: ['referencia_oficial'], niveles: e.niveles, entidades_aplicacion: e.entidadFuente ? [e.entidadFuente] : null, tipo_acto: e.tipoActo,
        clase: 'referencia', nombres: e.nombres, fases: e.fases, ultima_deteccion: new Date().toISOString(),
      }, { onConflict: 'identidad' }).select('id').single()
      if (doc.error || !doc.data) throw new Error(`documento: ${doc.error?.message}`)
      const documentoId = doc.data.id as string
      const previa = await sb.from('versiones_documento').select('id').eq('documento_id', documentoId).eq('huella', huella).maybeSingle()
      let versionId = previa.data?.id as string | undefined
      if (!versionId) {
        const v = await sb.from('versiones_documento').insert({
          documento_id: documentoId, huella, storage_ruta: principal.ruta, bytes: d.cuerpo.length, tipo_contenido: d.tipo,
          procedencia: { url: e.url, mecanismo: 'referencia', verificado_en: new Date().toISOString(), marcas: e.marcas, sha256_principal: principal.huella, anexos },
        }).select('id').single()
        if (v.error || !v.data) throw new Error(`versión: ${v.error?.message}`)
        versionId = v.data.id as string
      }
      const canonico = await obtenerTextoCanonico(almacen, { identidad: e.identidad, documentoId, versionId, novedadId: null },
        { principal: { ruta: principal.ruta, url: e.url }, adjuntos: anexos.map((a) => ({ ruta: a.ruta, url: a.url, nombre: a.nombre })) })
      verificados.set(e.identidad, { entrada: e, documentoId, normalizado: normalizarOficial(d.texto) })
      reporte.cargados.push({ identidad: e.identidad, titulo: id.titulo, vigencia: 'desconocida', evidencia: null, version: previa.data ? 'existente' : 'nueva', unidades: canonico?.canonico.unidades.length ?? 0, anexos: anexos.map((a) => ({ nombre: a.nombre, caracteres: a.caracteres })) })
    } catch (err) {
      reporte.rechazados.push({ identidad: e.identidad, url: e.url, motivo: (err as Error).message.slice(0, 200) })
    }
  }

  // Vigencia con evidencia oficial. Si la regla depende de otro documento que
  // no se cargó en esta corrida, se conserva la vigencia registrada.
  for (const [identidad, v] of verificados) {
    const regla = v.entrada.vigencia
    const dependencia = dependenciaDe(regla)
    if (dependencia && !verificados.has(dependencia)) continue
    let evidenciaExterna: string | null = null
    if (regla.tipo === 'reconocido_por') {
      try { evidenciaExterna = normalizarOficial((await descargarTexto(regla.url, regla.hosts)).texto) } catch { evidenciaExterna = null }
    }
    const r = evaluarVigencia(regla, { textoPropio: v.normalizado, textoDe: (i) => verificados.get(i)?.normalizado ?? null, evidenciaExterna, hoy })
    const sucesorId = r.sucesor ? verificados.get(r.sucesor)?.documentoId ?? null : null
    const vigenciaBd = r.vigencia === 'en_uso' ? 'desconocida' : r.vigencia
    const u = await sb.from('documentos_oficiales').update({ vigencia_juridica: vigenciaBd, evidencia_vigencia: r.evidencia, sucesor_id: sucesorId }).eq('id', v.documentoId)
    if (u.error) throw new Error(`vigencia ${identidad}: ${u.error.message}`)
    const fila = reporte.cargados.find((c) => c.identidad === identidad)
    if (fila) { fila.vigencia = r.vigencia; fila.evidencia = r.evidencia }
  }
  return reporte
}
