// lib/documentGen/limpiezaArchivosAcademicos.ts
//
// Hito 4d-1 — limpieza física de los documentos académicos marcados
// 'eliminando' por una eliminación autorizada (migración
// 20261204000000_eliminacion_archivos_academicos). Solo servidor.
//
// Por lote: borra cada objeto de Storage por su ruta exacta y luego
// finaliza los registros en la base (finalizar_eliminacion_archivos_academicos).
// Idempotente y recuperable: si Storage falla, el registro sigue en
// 'eliminando' y la siguiente ejecución lo reintenta. Los registros creados
// hace menos de 15 minutos no se finalizan (marca para subidas tardías), pero
// su objeto sí se retira en cada pasada.
//
// Se ejecuta: inmediatamente tras una eliminación autorizada (ruta POST del
// docente) y en el proceso programado diario (ruta GET con CRON_SECRET).

import type { SupabaseClient } from '@supabase/supabase-js'
import { BUCKET_DOCUMENTOS_GENERADOS, eliminarArchivo } from './almacenamiento'

export type ResultadoLimpieza = { revisados: number; objetosRetirados: number; registrosFinalizados: number; pendientes: number; errores: number }

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
// Solo rutas académicas exactas: {docente}/academicos/{grupo}/{inscripción|grupo}/{archivo}.
const esRutaAcademica = (ruta: string, docenteId: string) => {
  const s = ruta.split('/')
  return s.length === 5 && s[0] === docenteId && s[1] === 'academicos' && UUID.test(s[2]) && (s[3] === 'grupo' || UUID.test(s[3])) && !s.some((x) => x === '' || x === '.' || x === '..')
}

// Storage no distingue de forma consistente «no existía» de otros errores;
// un objeto ya ausente es el resultado buscado.
const ausente = (mensaje: string) => /not.?found|no existe|does not exist|404/i.test(mensaje)

export async function limpiarArchivosAcademicosPendientes(sb: SupabaseClient, opciones: { docenteId?: string; limite?: number } = {}): Promise<ResultadoLimpieza> {
  const limite = Math.min(Math.max(opciones.limite ?? 100, 1), 500)
  let consulta = sb.from('archivos_generados').select('id, docente_id, ruta')
    .eq('estado', 'eliminando').like('ruta', '%/academicos/%')
    .order('creado_en', { ascending: true }).limit(limite)
  if (opciones.docenteId) consulta = consulta.eq('docente_id', opciones.docenteId)
  const { data, error } = await consulta
  if (error) throw new Error(`No se pudo consultar los archivos por eliminar: ${error.message}`)
  const filas = ((data ?? []) as { id: string; docente_id: string; ruta: string }[]).filter((f) => esRutaAcademica(f.ruta, f.docente_id))

  const r: ResultadoLimpieza = { revisados: filas.length, objetosRetirados: 0, registrosFinalizados: 0, pendientes: 0, errores: 0 }
  const listosPorDocente = new Map<string, string[]>()
  for (const f of filas) {
    const fallo = await eliminarArchivo(sb, f.ruta, BUCKET_DOCUMENTOS_GENERADOS)
    if (fallo && !ausente(fallo)) {
      r.errores++
      console.error(`[LIMPIEZA_ACADEMICOS] no se pudo retirar el objeto (se reintentará) archivo=${f.id}: ${fallo}`)
      continue
    }
    r.objetosRetirados++
    listosPorDocente.set(f.docente_id, [...(listosPorDocente.get(f.docente_id) ?? []), f.id])
  }
  for (const [docenteId, ids] of listosPorDocente) {
    const { data: finalizados, error: errorFin } = await sb.rpc('finalizar_eliminacion_archivos_academicos', { p_docente_id: docenteId, p_ids: ids })
    if (errorFin) {
      r.errores++
      console.error(`[LIMPIEZA_ACADEMICOS] no se pudieron finalizar registros (se reintentará): ${errorFin.message}`)
      continue
    }
    const n = Array.isArray(finalizados) ? finalizados.length : 0
    r.registrosFinalizados += n
    r.pendientes += ids.length - n // en periodo de gracia: se finalizan en otra pasada
  }
  return r
}
