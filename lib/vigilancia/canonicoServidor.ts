// lib/vigilancia/canonicoServidor.ts
//
// SERVER-ONLY. Almacén del texto canónico sobre el bucket privado de
// evidencias y relleno determinista (sin IA) para las versiones con
// original guardado. Idempotente y reanudable: lo que ya existe y es válido
// se omite; lo que existe y no corresponde se informa como conflicto y no se
// toca. Los originales, análisis e historial no se modifican.

import type { SupabaseClient } from '@supabase/supabase-js'
import { EXTRACTOR, obtenerTextoCanonico, type AlmacenCanonico, type OrigenCanonico } from './textoCanonico'

const BUCKET = 'vigilancia-evidencias'

export function almacenServidor(sb: SupabaseClient, escribir: boolean): AlmacenCanonico {
  return {
    descargar: async (ruta) => {
      const r = await sb.storage.from(BUCKET).download(ruta)
      return r.error || !r.data ? null : { cuerpo: Buffer.from(await r.data.arrayBuffer()), tipo: r.data.type || null }
    },
    ...(escribir ? {
      subir: async (ruta: string, cuerpo: Buffer, tipo: string) => {
        const r = await sb.storage.from(BUCKET).upload(ruta, cuerpo, { contentType: tipo, upsert: false })
        if (!r.error) return 'creado' as const
        if (/exist|duplicate/i.test(r.error.message)) return 'existente' as const
        throw new Error(`texto canónico: ${r.error.message}`)
      },
    } : {}),
  }
}

type AdjuntoAnalisis = { estado?: string; ruta?: string; nombre?: string; url?: string }
// Originales de una novedad analizada: el documento principal (texto_ruta) y
// los adjuntos que el análisis descargó; los conocidos sin original, aparte.
export function fuentesDeNovedad(n: { texto_ruta: string; analisis: unknown }, url: string) {
  const adjuntos = (((n.analisis as { cobertura?: { adjuntos?: AdjuntoAnalisis[] } } | null)?.cobertura?.adjuntos) ?? [])
  return {
    principal: { ruta: n.texto_ruta, url },
    adjuntos: adjuntos.filter((a) => a.estado === 'analizado' && a.ruta).map((a) => ({ ruta: a.ruta!, url: a.url ?? '', nombre: a.nombre ?? 'adjunto' })),
    adjuntosSinOriginal: adjuntos.filter((a) => a.estado !== 'analizado').map((a) => a.nombre ?? 'adjunto'),
  }
}

export type ResultadoRelleno = {
  extractor: string
  revisadas: number
  creadas: number
  existentes: number
  conflictos: number
  sin_original: number
  detalle: { identidad: string; version: string; origen: OrigenCanonico | 'sin_original' | 'error'; cobertura?: string; caracteres?: number; unidades?: number; documentos?: { documento: string | null; formato: string; declarado: string | null; coincide: boolean; calidad: string; legibilidad: number }[]; error?: string }[]
}

// Relleno: todas las novedades con original guardado, en orden estable. Las
// que ya tienen canónico válido solo se verifican; se crean como máximo
// `limite` objetos por ejecución (reanudable: la siguiente sigue donde quedó).
export async function rellenarCanonicos(sb: SupabaseClient, limite = 10): Promise<ResultadoRelleno> {
  const n = await sb.from('novedades_oficiales').select('id, documento_id, version_id, texto_ruta, analisis').not('texto_ruta', 'is', null).order('id')
  if (n.error) throw new Error(n.error.message)
  const docs = await sb.from('documentos_oficiales').select('id, identidad, url').in('id', [...new Set((n.data ?? []).map((x) => x.documento_id))])
  if (docs.error) throw new Error(docs.error.message)
  const porDoc = new Map((docs.data ?? []).map((d) => [d.id, d]))
  const almacen = almacenServidor(sb, true)
  const r: ResultadoRelleno = { extractor: EXTRACTOR, revisadas: 0, creadas: 0, existentes: 0, conflictos: 0, sin_original: 0, detalle: [] }
  for (const x of n.data ?? []) {
    if (r.creadas >= limite) break
    const d = porDoc.get(x.documento_id)
    if (!d) continue
    r.revisadas++
    try {
      const o = await obtenerTextoCanonico(almacen, { identidad: d.identidad, documentoId: d.id, versionId: x.version_id, novedadId: x.id }, fuentesDeNovedad(x, d.url))
      if (!o) { r.sin_original++; r.detalle.push({ identidad: d.identidad, version: x.version_id, origen: 'sin_original' }); continue }
      if (o.origen === 'creado') r.creadas++
      else if (o.origen === 'guardado') r.existentes++
      else if (o.origen === 'conflicto') r.conflictos++
      const c = o.canonico
      r.detalle.push({
        identidad: d.identidad, version: x.version_id, origen: o.origen, cobertura: c.cobertura.estado, caracteres: c.cobertura.caracteres, unidades: c.cobertura.unidades,
        documentos: c.documentos.map((doc) => ({ documento: doc.documento, formato: doc.original.formato, declarado: doc.original.tipoDeclarado, coincide: doc.original.coincideConDeclarado, calidad: doc.calidad.estado, legibilidad: doc.calidad.legibilidad })),
      })
    } catch (e) {
      r.detalle.push({ identidad: d.identidad, version: x.version_id, origen: 'error', error: (e as Error).message.slice(0, 200) })
    }
  }
  return r
}
