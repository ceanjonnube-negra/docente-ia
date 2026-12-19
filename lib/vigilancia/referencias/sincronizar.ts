// lib/vigilancia/referencias/sincronizar.ts
//
// SERVER-ONLY. Carga y verificación del catálogo de referencia en la memoria
// documental existente (documentos_oficiales clase 'referencia',
// versiones_documento, originales direccionados por contenido en el bucket
// de vigilancia y su texto canónico). Idempotente por identidad y huella.
// Nunca crea novedades (sin notificaciones ni entregas); un documento que no
// se verifica no se escribe y se informa.

import { createHash } from 'node:crypto'
import type { SupabaseClient } from '@supabase/supabase-js'
import { descargarSeguro } from '../descargaSegura'
import { extraerPaginas } from '../textoOficial'
import { almacenServidor } from '../canonicoServidor'
import { obtenerTextoCanonico } from '../textoCanonico'
import { CATALOGO_REFERENCIAS, type EntradaCatalogo } from './catalogo'
import { evaluarVigencia, identificar, normalizarOficial } from './verificar'

const BUCKET = 'vigilancia-evidencias'
const TIPOS = /^(text\/html|application\/pdf|application\/octet-stream)/i
const MAX_BYTES = 25 * 1024 * 1024

export type ReporteReferencias = {
  cargados: { identidad: string; titulo: string; vigencia: string; evidencia: string | null; version: 'nueva' | 'existente'; unidades: number }[]
  rechazados: { identidad: string; url: string; motivo: string }[]
}

async function descargarTexto(url: string, hosts: string[]) {
  const r = await descargarSeguro(url, { hosts: new Set(hosts), tiposPermitidos: TIPOS, maxBytes: MAX_BYTES, tiempoMs: 60_000 })
  const { paginas } = await extraerPaginas(r.cuerpo, r.tipoContenido, url)
  return { cuerpo: r.cuerpo, tipo: r.tipoContenido, texto: paginas.map((p) => p.texto).join('\n') }
}

export async function sincronizarReferencias(sb: SupabaseClient, catalogo: EntradaCatalogo[] = CATALOGO_REFERENCIAS, hoy = new Date().toISOString().slice(0, 10)): Promise<ReporteReferencias> {
  const reporte: ReporteReferencias = { cargados: [], rechazados: [] }
  const verificados = new Map<string, { entrada: EntradaCatalogo; documentoId: string; normalizado: string }>()
  const almacen = almacenServidor(sb, true)

  for (const e of catalogo) {
    try {
      const d = await descargarTexto(e.url, e.hosts)
      const id = identificar(d.texto, e)
      if (!id.ok) { reporte.rechazados.push({ identidad: e.identidad, url: e.url, motivo: id.motivo }); continue }
      const huella = createHash('sha256').update(d.cuerpo).digest('hex')
      const ruta = `sha256/${huella.slice(0, 2)}/${huella}`
      const subida = await sb.storage.from(BUCKET).upload(ruta, d.cuerpo, { contentType: d.tipo, upsert: false })
      if (subida.error && !/exist|duplicate/i.test(subida.error.message)) throw new Error(`original: ${subida.error.message}`)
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
          documento_id: documentoId, huella, storage_ruta: ruta, bytes: d.cuerpo.length, tipo_contenido: d.tipo,
          procedencia: { url: e.url, mecanismo: 'referencia', verificado_en: new Date().toISOString(), marcas: e.marcas },
        }).select('id').single()
        if (v.error || !v.data) throw new Error(`versión: ${v.error?.message}`)
        versionId = v.data.id as string
      }
      const canonico = await obtenerTextoCanonico(almacen, { identidad: e.identidad, documentoId, versionId, novedadId: null }, { principal: { ruta, url: e.url }, adjuntos: [] })
      verificados.set(e.identidad, { entrada: e, documentoId, normalizado: normalizarOficial(d.texto) })
      reporte.cargados.push({ identidad: e.identidad, titulo: id.titulo, vigencia: 'desconocida', evidencia: null, version: previa.data ? 'existente' : 'nueva', unidades: canonico?.canonico.unidades.length ?? 0 })
    } catch (err) {
      reporte.rechazados.push({ identidad: e.identidad, url: e.url, motivo: (err as Error).message.slice(0, 200) })
    }
  }

  // Vigencia con evidencia oficial (después de verificar todo el catálogo).
  for (const [identidad, v] of verificados) {
    const regla = v.entrada.vigencia
    let evidenciaExterna: string | null = null
    if (regla.tipo === 'citado_vigente_por') {
      try { evidenciaExterna = normalizarOficial((await descargarTexto(regla.url, regla.hosts)).texto) } catch { evidenciaExterna = null }
    }
    const r = evaluarVigencia(regla, { textoPropio: v.normalizado, textoDe: (i) => verificados.get(i)?.normalizado ?? null, evidenciaExterna, hoy })
    const sucesorId = r.sucesor ? verificados.get(r.sucesor)?.documentoId ?? null : null
    const vigenciaBd = r.vigencia === 'vigente' ? 'vigente' : r.vigencia === 'modificada' ? 'modificada' : r.vigencia === 'derogada' ? 'derogada' : 'desconocida'
    const u = await sb.from('documentos_oficiales').update({ vigencia_juridica: vigenciaBd, evidencia_vigencia: r.evidencia, sucesor_id: sucesorId }).eq('id', v.documentoId)
    if (u.error) throw new Error(`vigencia ${identidad}: ${u.error.message}`)
    const fila = reporte.cargados.find((c) => c.identidad === identidad)
    if (fila) { fila.vigencia = vigenciaBd; fila.evidencia = r.evidencia }
  }
  return reporte
}
