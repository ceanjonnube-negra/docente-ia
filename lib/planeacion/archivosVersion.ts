// lib/planeacion/archivosVersion.ts
//
// Hito 2, etapa 4 — Word y PDF de una VERSIÓN de planeación, bajo demanda
// y sin IA. El archivo se genera desde el snapshot canónico de la versión
// (planeacion_versiones.contenido + sus indicadores de la estructura), con
// el generador de siempre (ejecutarHerramientaDocumento), y queda ligado a
// esa versión una sola vez (migración 20261202000000):
//
// - Ya ligado: se recupera el original con enlaces firmados nuevos; nunca
//   se regenera ni se sustituye la referencia (inmutable). Si el archivo
//   realmente ya no existe se dice; un error pasajero se distingue.
// - Sin archivo: reserva atómica por versión + formato (una sola
//   generación entre dispositivos y reintentos), generación, y vinculación
//   que el servidor comprueba (propiedad, grupo, formato, estado,
//   procedencia). Una generación que falla se marca y se puede volver a
//   pedir después, sin aprobar de nuevo.
// - Nunca toca hojas de evaluación ni resultados: si la evaluación ya tiene
//   capturas o resultados con criterios distintos a los de la versión, el
//   documento lo dice en una nota discreta.

import { leerProcedenciaSellada } from './procedenciaPlaneacion'
import type { SupabaseClient } from '@supabase/supabase-js'
import { ejecutarHerramientaDocumento } from '../documentGen/herramientas'
import { perfilConGrupoAcademico } from '../documentGen/encabezadoDocumento'
import { estadoEnlacesArchivo, marcarArchivoNoEntregado, type EnlacesArchivo } from '../documentGen/registroArchivos'
import { marcador } from './consultaPlaneaciones'
import { notaSiEvaluacionDistinta, sufijoNombreVersion, textoDocumentoVersion } from './documentoVersion'

// Texto canónico y regla de evaluación protegida: documentoVersion.ts
// (módulo ligero que también usa la pestaña Planeación).
export { ENCABEZADO_INDICADORES, notaEvaluacionHistorica, notaSiEvaluacionDistinta, sufijoNombreVersion, textoDocumentoVersion } from './documentoVersion'

export type FormatoVersion = 'word' | 'pdf'
const ETIQUETA: Record<FormatoVersion, string> = { word: 'Word', pdf: 'PDF' }

// ------------------------------------------------------------------
// Datos de la versión (RLS del docente)
// ------------------------------------------------------------------
type VersionCompleta = {
  id: string
  planeacion_id: string
  grupo_id: string
  numero: number
  contenido: string | null
  estructura: { proyecto?: { indicadores?: string[] } } | null
  hoja_id: string | null
  documento_word_archivo_id: string | null
  documento_pdf_archivo_id: string | null
  procedencia: unknown
  procedencia_huella: string | null
}

async function leerVersion(sb: SupabaseClient, versionId: string): Promise<VersionCompleta | null> {
  const { data } = await sb
    .from('planeacion_versiones')
    .select('id, planeacion_id, grupo_id, numero, contenido, estructura, hoja_id, documento_word_archivo_id, documento_pdf_archivo_id, procedencia, procedencia_huella')
    .eq('id', versionId)
    .maybeSingle()
  return (data as VersionCompleta | null) ?? null
}

// ------------------------------------------------------------------
// Orquestación
// ------------------------------------------------------------------
export type ArchivoDeVersion = { nombre: string; url: string; urlVer: string; archivoId: string }
export type ResultadoArchivoVersion =
  | { tipo: 'archivo'; formato: FormatoVersion; numero: number; archivo: ArchivoDeVersion; generado: boolean }
  | { tipo: 'en_proceso'; formato: FormatoVersion; numero: number }
  | { tipo: 'inexistente'; formato: FormatoVersion; numero: number }
  // Solo con soloExistente: la versión aún no tiene ese archivo (no se genera).
  | { tipo: 'sin_archivo'; formato: FormatoVersion; numero: number }
  | { tipo: 'error'; formato: FormatoVersion; numero: number | null }

export type DependenciasArchivoVersion = {
  // Ejecución confiable (service_role): reservar / vincular / fallar.
  servidor: SupabaseClient
  generar: typeof ejecutarHerramientaDocumento
  enlaces: (docenteId: string, archivoId: string) => Promise<EnlacesArchivo>
  descartar: (archivoId: string, causa: string) => Promise<void>
}
export const dependenciasArchivoVersion = (servidor: SupabaseClient): DependenciasArchivoVersion => ({
  servidor,
  generar: ejecutarHerramientaDocumento,
  enlaces: estadoEnlacesArchivo,
  descartar: marcarArchivoNoEntregado,
})

type Rpc = { resultado: string; archivo_id?: string; ejecucion_id?: string }

export async function obtenerArchivoDeVersion(
  deps: DependenciasArchivoVersion,
  // soloExistente: recuperar el original si existe, sin generar nunca
  // (Ver/Descargar de la pestaña Planeación).
  entrada: { sb: SupabaseClient; docenteId: string; versionId: string; formato: FormatoVersion; zonaHoraria: string | null; soloExistente?: boolean }
): Promise<ResultadoArchivoVersion> {
  const { sb, docenteId, versionId, formato } = entrada
  const version = await leerVersion(sb, versionId)
  if (!version) return { tipo: 'error', formato, numero: null }
  const numero = version.numero
  const original = async (archivoId: string): Promise<ResultadoArchivoVersion> => {
    const e = await deps.enlaces(docenteId, archivoId)
    if (e.estado === 'ok') return { tipo: 'archivo', formato, numero, archivo: { nombre: e.nombre, url: e.url, urlVer: e.urlVer, archivoId }, generado: false }
    return e.estado === 'inexistente' ? { tipo: 'inexistente', formato, numero } : { tipo: 'error', formato, numero }
  }
  const ligado = formato === 'word' ? version.documento_word_archivo_id : version.documento_pdf_archivo_id
  if (ligado) return original(ligado)
  if (entrada.soloExistente) return { tipo: 'sin_archivo', formato, numero }
  if (!version.contenido?.trim()) return { tipo: 'error', formato, numero }

  const reserva = (await deps.servidor.rpc('reservar_archivo_version', { p_docente_id: docenteId, p_version_id: versionId, p_formato: formato })).data as Rpc | null
  if (reserva?.resultado === 'existente' && reserva.archivo_id) return original(reserva.archivo_id)
  if (reserva?.resultado === 'en_proceso') return { tipo: 'en_proceso', formato, numero }
  if (reserva?.resultado !== 'reservado' || !reserva.ejecucion_id) return { tipo: 'error', formato, numero }
  const ejecucion = reserva.ejecucion_id
  const fallar = (error: string) => deps.servidor.rpc('fallar_archivo_version', { p_docente_id: docenteId, p_version_id: versionId, p_formato: formato, p_ejecucion_id: ejecucion, p_error: error })

  let generado: Awaited<ReturnType<typeof ejecutarHerramientaDocumento>>
  try {
    const [{ data: perfil }, { data: grupo }] = await Promise.all([
      sb.from('perfiles_docentes').select('*').eq('id', docenteId).single(),
      sb.from('grupos').select('grado, grupo').eq('id', version.grupo_id).maybeSingle(),
    ])
    const texto = textoDocumentoVersion({
      contenido: version.contenido,
      numero,
      indicadores: version.estructura?.proyecto?.indicadores ?? [],
      notaEvaluacion: await notaSiEvaluacionDistinta(sb, version),
    })
    // Encabezado con el grupo DE LA PLANEACIÓN (no el grupo activo).
    generado = await deps.generar(formato, texto, perfilConGrupoAcademico(perfil, (grupo as { grado: string | null; grupo: string | null } | null) ?? { grado: null, grupo: null }), entrada.zonaHoraria, sb, docenteId, {
      registro: { clase: 'conservar' },
      sufijoNombre: sufijoNombreVersion(numero),
      // Fuentes y avisos de ESTA versión: su procedencia sellada (snapshot), su anexo.
      procedencia: leerProcedenciaSellada(version),
      // Identidad exacta de esta ejecución: la base la exige al ligar.
      origenVersion: { versionId, formato, ejecucionId: ejecucion },
    })
  } catch (e) {
    await fallar(e instanceof Error ? e.message : String(e))
    console.error(`[ARCHIVO_VERSION] no se pudo generar el ${ETIQUETA[formato]} de la versión ${numero}:`, e)
    return { tipo: 'error', formato, numero }
  }

  const archivoId = generado.archivoId
  if (!archivoId) {
    // Sin registro no hay procedencia que verificar: nunca se liga.
    await fallar('archivo generado sin registro')
    return { tipo: 'error', formato, numero }
  }
  const vinculo = (await deps.servidor.rpc('vincular_archivo_version', { p_docente_id: docenteId, p_version_id: versionId, p_formato: formato, p_ejecucion_id: ejecucion, p_archivo_id: archivoId })).data as Rpc | null
  if (vinculo?.resultado === 'vinculado') {
    console.log(`[ARCHIVO_VERSION] ${ETIQUETA[formato]} de la versión ${numero} generado y ligado — sin IA`)
    return { tipo: 'archivo', formato, numero, archivo: { nombre: generado.nombre, url: generado.url, urlVer: generado.urlVer ?? generado.url, archivoId }, generado: true }
  }
  // Otro intento ganó, esta ejecución venció o el archivo no pasó la
  // verificación: el generado nunca se entrega; se entrega el ligado si existe.
  await deps.descartar(archivoId, `No se ligó a la versión ${numero} (${vinculo?.resultado ?? 'sin respuesta'}).`)
  if (vinculo?.resultado === 'existente' && vinculo.archivo_id) return original(vinculo.archivo_id)
  // 'vencido' ya quedó fallido en la base; 'rechazado' es de otra ejecución.
  if (vinculo?.resultado !== 'rechazado' && vinculo?.resultado !== 'vencido') await fallar(`vinculación: ${vinculo?.resultado ?? 'sin respuesta'}`)
  return vinculo?.resultado === 'rechazado' ? { tipo: 'en_proceso', formato, numero } : { tipo: 'error', formato, numero }
}

// ------------------------------------------------------------------
// Respuesta del chat (tarjeta de siempre: Ver, Descargar, Compartir)
// ------------------------------------------------------------------
export function respuestaArchivoVersion(r: ResultadoArchivoVersion): string {
  const etiqueta = ETIQUETA[r.formato]
  const de = r.numero ? `de la versión ${r.numero}` : 'de esta versión'
  switch (r.tipo) {
    case 'archivo': {
      const datos = r.formato === 'word'
        ? { tipo: 'word', nombre: r.archivo.nombre, url: r.archivo.url, archivoId: r.archivo.archivoId, tipoDocumento: 'planeacion' }
        : { tipo: 'pdf', nombre: r.archivo.nombre, url: r.archivo.url, urlVer: r.archivo.urlVer, archivoId: r.archivo.archivoId, tipoDocumento: 'planeacion' }
      return `${r.generado ? `Aquí está el ${etiqueta} ${de}.` : `Aquí está el ${etiqueta} original ${de}.`}\n${marcador(datos)}`
    }
    case 'en_proceso':
      return `Ya estoy preparando el ${etiqueta} ${de}. Pídemelo de nuevo en unos segundos.`
    case 'inexistente':
      return `El ${etiqueta} original ${de} ya no está disponible entre tus archivos. La versión sigue guardada tal cual; no lo reemplazo automáticamente.`
    default:
      return `No pude preparar el ${etiqueta} ${de} en este momento. La planeación sigue guardada; pídemelo de nuevo en unos segundos.`
  }
}

// Varios formatos de la MISMA versión (mismo snapshot canónico, sin IA): una
// sola respuesta con cada archivo listo y, aparte, el que no se pudo preparar
// (un fallo parcial nunca oculta ni repite los demás).
// soloTarjetas: sin la frase «Aquí está…» (la aprobación ya confirma con su propio mensaje).
export function respuestaArchivosVersion(rs: ResultadoArchivoVersion[], opciones: { soloTarjetas?: boolean } = {}): string {
  if (rs.length === 1 && !opciones.soloTarjetas) return respuestaArchivoVersion(rs[0])
  const listos = rs.filter((r): r is Extract<ResultadoArchivoVersion, { tipo: 'archivo' }> => r.tipo === 'archivo')
  const otros = rs.filter((r) => r.tipo !== 'archivo')
  const numero = rs.find((r) => r.numero)?.numero ?? null
  const de = numero ? `de la versión ${numero}` : 'de esta versión'
  const nombres = listos.map((r) => `el ${ETIQUETA[r.formato]}`)
  const encabezado = listos.length > 1 ? `Aquí están ${nombres.slice(0, -1).join(', ')} y ${nombres[nombres.length - 1]} ${de}.` : listos.length === 1 ? `Aquí está ${nombres[0]} ${de}.` : ''
  const marcadores = listos.map((r) => respuestaArchivoVersion(r).split('\n').slice(1).join('\n'))
  return [opciones.soloTarjetas ? '' : encabezado, ...marcadores, ...otros.map(respuestaArchivoVersion)].filter(Boolean).join('\n')
}

// ------------------------------------------------------------------
// MOTOR DOCUMENTAL DE VERSIÓN — servicio común de entrega, recuperación,
// conversión y aprobación (primera aprobación y ajustes): cada formato sale
// del MISMO snapshot canónico de la versión con obtenerArchivoDeVersion
// (identidad académica, contenido, procedencia sellada y avisos), se
// reutiliza el original ya ligado, nunca se usa IA y un formato que falla se
// recupera después por sí solo, sin repetir la aprobación ni crear otra
// versión. Solo Word y PDF: son los formatos de una planeación (PowerPoint y
// Excel tienen su propia estructura y no se fuerzan aquí).
// ------------------------------------------------------------------
export const FORMATOS_DE_VERSION: readonly FormatoVersion[] = ['word', 'pdf']

export async function obtenerArchivosDeVersion(
  deps: DependenciasArchivoVersion,
  entrada: Omit<Parameters<typeof obtenerArchivoDeVersion>[1], 'formato'> & { formatos: readonly FormatoVersion[] }
): Promise<ResultadoArchivoVersion[]> {
  const { formatos, ...resto } = entrada
  const r: ResultadoArchivoVersion[] = []
  // En orden y uno a la vez: cada uno con su propia reserva atómica.
  for (const formato of [...new Set(formatos)]) r.push(await obtenerArchivoDeVersion(deps, { ...resto, formato }))
  return r
}

// Una versión APROBADA se entrega con Word y PDF, como la primera
// aprobación; los que el docente pidió van primero.
export function formatosDeAprobacion(pedidos?: readonly (FormatoVersion | null | undefined)[] | null): FormatoVersion[] {
  return [...new Set([...(pedidos ?? []).filter((f): f is FormatoVersion => f === 'word' || f === 'pdf'), ...FORMATOS_DE_VERSION])]
}

// Documentos de una versión recién publicada (o ya publicada en un
// reintento): sus tarjetas, y lo que no se pudo preparar, dicho. La versión
// ya quedó guardada: un archivo pendiente se pide después, sin aprobar de nuevo.
export async function documentosDeVersionAprobada(
  aprobacion: { codigo: string; numero?: number; versionId?: string; formatosSolicitados?: readonly (FormatoVersion | null | undefined)[] | null },
  entrada: { servidor: SupabaseClient; sb: SupabaseClient; docenteId: string | null; zonaHoraria: string | null },
  deps: DependenciasArchivoVersion = dependenciasArchivoVersion(entrada.servidor)
): Promise<string> {
  if ((aprobacion.codigo !== 'VERSION_PUBLICADA' && aprobacion.codigo !== 'VERSION_YA_PUBLICADA') || !aprobacion.versionId || !entrada.docenteId) return ''
  const formatos = formatosDeAprobacion(aprobacion.formatosSolicitados)
  const archivos = await obtenerArchivosDeVersion(deps, { sb: entrada.sb, docenteId: entrada.docenteId, versionId: aprobacion.versionId, formatos, zonaHoraria: entrada.zonaHoraria })
  console.log(`[PLANEACION_ARCHIVO] ${formatos.join('+')} de la versión aprobada ${aprobacion.numero ?? '-'}: ${archivos.map((a) => (a.tipo === 'archivo' ? (a.generado ? 'generado' : 'reutilizado') : a.tipo)).join('+')} — sin IA`)
  return `\n${respuestaArchivosVersion(archivos, { soloTarjetas: true })}`
}

