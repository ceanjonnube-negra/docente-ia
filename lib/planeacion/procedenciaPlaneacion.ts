// lib/planeacion/procedenciaPlaneacion.ts
//
// Procedencia documental de una planeación (fuentes verificadas y estado de
// calidad) en todo su ciclo: borrador → vista previa → aprobación → versión
// guardada → ajustes → Word/PDF. Sin IA ni motor propio: reutiliza el contrato
// de fuentes (lib/asistente/fuentesConfirmadas.ts), su herencia por anclas
// (lib/acervo/anclas.ts) y el anexo de los archivos (lib/documentGen/anexoDocente.ts).
//
// - Origen autoritativo, nunca lo que envía el cliente: la procedencia que el
//   servidor guardó en el turno que produjo el contenido (turnos_chat, que el
//   cliente no puede escribir).
// - Cada versión es un snapshot autónomo: al publicarla, el servidor SELLA su
//   procedencia en la misma fila (sellar_procedencia_version, solo
//   service_role, una sola vez, ligada a la huella SHA-256 del contenido;
//   migración 20261231000006). Se lee directamente de esa fila: no depende del
//   Chat ni de las versiones anteriores. Sin sello, no hay procedencia.
// - Un ajuste parte de la procedencia SELLADA de su versión base y de la del
//   turno del ajuste; nada más.
// - La procedencia corresponde al contenido: una fuente con anclas se conserva
//   solo con las anclas cuyos renglones siguen intactos en el contenido
//   (heredarFuentes); sin ninguna, se retira. Las referencias sin anclas y el
//   estado de calidad del turno solo acompañan al contenido que ese turno
//   evaluó (correspondeAlEvaluado). Entre versiones nunca se heredan
//   referencias ni calidad.
// - Las fuentes no cambian el estado curricular: los contenidos y PDA solo se
//   verifican contra el catálogo (identidadCurricularVisibleBorrador.ts).

import { createHash } from 'node:crypto'
import { claveDeFuente, combinarFuentes, heredarFuentes, limitarFuentes, normalizarRenglon } from '../acervo/anclas'
import { conEvidencia, leerFuentesConfirmadas, type FuenteConEvidencia, type FuenteConfirmada } from '../asistente/fuentesConfirmadas'
import { leerCalidad, type CalidadEntrega } from '../verificacion/avisosCalidad'
import { identidadDelTurnoPersistido } from '../chat/referenteDocumento'
import { extraerTextoCompletoBorrador } from './extraerBorrador'
import type { SupabaseClient } from '@supabase/supabase-js'

export type ProcedenciaPlaneacion = { fuentes: FuenteConfirmada[]; calidad: CalidadEntrega | null }
// Procedencia y el texto EXACTO al que corresponde. delTurno: el turno que
// produjo (y evaluó) este contenido; otro origen es una versión anterior.
export type OrigenProcedencia = { procedencia: ProcedenciaPlaneacion; texto: string; delTurno: boolean }

// El contenido es el que se evaluó: el documento del texto evaluado (sin lo
// que no es documento: el «📎 RESUMEN PARA GUARDAR» y lo que le sigue, la
// misma transformación canónica de la aprobación y del ajuste,
// extraerTextoCompletoBorrador) tiene EXACTAMENTE los mismos renglones, en
// el mismo orden, que el contenido. Normalizados como las anclas (espacios y
// marcas de cita): un cambio de formato no cuenta; eliminar, reordenar,
// agregar o cambiar un renglón sí. Una transformación posterior que cambie
// el documento (p. ej. la sección curricular) tampoco corresponde.
const renglonesNormalizados = (t: string) => t.split('\n').map(normalizarRenglon).filter(Boolean)
export function correspondeAlEvaluado(evaluado: string, contenido: string): boolean {
  const a = renglonesNormalizados(extraerTextoCompletoBorrador(evaluado))
  const b = renglonesNormalizados(contenido)
  return a.length === b.length && a.every((l, i) => l === b[i])
}

const sinRespaldo = (f: FuenteConEvidencia): FuenteConEvidencia => {
  const { respaldo: _r, anclasConDato: _a, datosEn: _d, heredada: _h, ...propia } = f
  void _r; void _a; void _d; void _h
  return { ...propia, anclas: [] } as FuenteConEvidencia
}

// Fuentes de cada origen que siguen correspondiendo al contenido; las del
// turno que lo produjo van primero.
export function procedenciaParaContenido(origenes: OrigenProcedencia[], contenido: string): ProcedenciaPlaneacion | null {
  let fuentes: FuenteConEvidencia[] = []
  let calidad: CalidadEntrega | null = null
  for (const o of origenes) {
    const evaluado = o.delTurno && correspondeAlEvaluado(o.texto, contenido)
    const evidencia = o.procedencia.fuentes.filter(conEvidencia)
    const { heredadas } = heredarFuentes(evidencia, o.texto, contenido, null, false)
    // Del turno que evaluó ESTE contenido: lo que no conserva anclas sigue como
    // referencia consultada (sin anclas ni respaldo), y su estado de calidad.
    const conservadas = new Set(heredadas.map(claveDeFuente))
    const referencias = evaluado ? evidencia.filter((f) => !conservadas.has(claveDeFuente(f))).map(sinRespaldo) : []
    // Del mismo contenido no son «heredadas», salvo las que el turno ya traía
    // heredadas de una versión anterior.
    const yaHeredadas = new Set(evidencia.filter((f) => f.heredada).map(claveDeFuente))
    const propias = evaluado ? heredadas.map(({ heredada: _h, ...f }) => { void _h; return (yaHeredadas.has(claveDeFuente(f as FuenteConEvidencia)) ? { ...f, heredada: true } : f) as FuenteConEvidencia }) : heredadas
    fuentes = combinarFuentes(fuentes, [...propias, ...referencias]).fuentes
    if (evaluado && !calidad) calidad = o.procedencia.calidad
  }
  const limitadas = limitarFuentes(fuentes).fuentes
  return limitadas.length || calidad ? { fuentes: limitadas, calidad } : null
}

// Origen de un borrador por su identidad persistida (resolverIdentidadBorrador:
// «msg:<conversación>:turno-<turno>»): la procedencia que guardó su turno
// (RLS del docente). Sin turno legible (borrador anterior a los turnos
// duraderos, o ajeno): null, sin procedencia.
const CLAVE_DE_TURNO = /^msg:([0-9a-f-]{36}):turno-([0-9a-f-]{36})$/
export async function origenDelBorrador(sb: SupabaseClient, docenteId: string, clave: string | null): Promise<OrigenProcedencia | null> {
  const m = clave?.match(CLAVE_DE_TURNO)
  if (!m) return null
  const r = await identidadDelTurnoPersistido(sb, docenteId, m[1], m[2])
  return r.estado === 'ok' ? { procedencia: r.procedencia, texto: r.texto, delTurno: true } : null
}

// Huella del contenido de una versión: la misma que calcula la base
// (encode(sha256(convert_to(contenido, 'UTF8')), 'hex')).
export function huellaContenido(contenido: string): string {
  return createHash('sha256').update(contenido, 'utf8').digest('hex')
}

// Procedencia sellada de una fila de versión, solo si su huella es la de su
// contenido. Cualquier otro dato de la versión (estructura) nunca se lee.
export type FilaProcedencia = { contenido: string | null; procedencia: unknown; procedencia_huella: string | null }
export function leerProcedenciaSellada(fila: FilaProcedencia | null | undefined): ProcedenciaPlaneacion | null {
  if (!fila?.contenido || !fila.procedencia_huella || fila.procedencia_huella !== huellaContenido(fila.contenido)) return null
  const p = fila.procedencia as { fuentes?: unknown; calidad?: unknown } | null
  if (!p || typeof p !== 'object') return null
  const fuentes = leerFuentesConfirmadas(p.fuentes)
  const calidad = leerCalidad(p.calidad ?? null)
  return fuentes.length || calidad ? { fuentes, calidad } : null
}

// Procedencia de una versión guardada: lectura directa de SU fila.
export async function procedenciaDeVersion(sb: SupabaseClient, docenteId: string, version: { planeacionId: string; numero: number }): Promise<ProcedenciaPlaneacion | null> {
  const { data } = await sb.from('planeacion_versiones').select('contenido, procedencia, procedencia_huella').eq('planeacion_id', version.planeacionId).eq('docente_id', docenteId).eq('numero', version.numero).maybeSingle()
  return leerProcedenciaSellada(data as FilaProcedencia | null)
}

// Origen para un ajuste: la procedencia SELLADA de la versión base y el
// texto exacto al que corresponde (su contenido). Sin sello, null.
export async function origenDeVersion(sb: SupabaseClient, docenteId: string, version: { planeacionId: string; numero: number }): Promise<OrigenProcedencia | null> {
  const { data } = await sb.from('planeacion_versiones').select('contenido, procedencia, procedencia_huella').eq('planeacion_id', version.planeacionId).eq('docente_id', docenteId).eq('numero', version.numero).maybeSingle()
  const fila = data as FilaProcedencia | null
  const procedencia = leerProcedenciaSellada(fila)
  return procedencia && fila?.contenido ? { procedencia, texto: fila.contenido, delTurno: false } : null
}

// Sellado de la procedencia de una versión recién publicada, con el cliente
// de servidor (service_role). Idempotente: un reintento con la misma
// procedencia se reconoce (ya_sellada). Reintento acotado solo ante fallos
// transitorios (error de red o de la base); un rechazo de la RPC es
// definitivo. Devuelve la procedencia SELLADA o null (sin sello no hay
// procedencia que presentar como verificada).
export const INTENTOS_SELLADO = 3
export type ResultadoSellado = { procedencia: ProcedenciaPlaneacion | null; resultado: string }
export async function sellarProcedenciaVersion(
  servidor: SupabaseClient | null,
  entrada: { docenteId: string; versionId: string; contenido: string; procedencia: ProcedenciaPlaneacion | null },
  esperar: (ms: number) => Promise<void> = (ms) => new Promise((r) => setTimeout(r, ms))
): Promise<ResultadoSellado> {
  if (!entrada.procedencia) return { procedencia: null, resultado: 'sin_procedencia' }
  if (!servidor) {
    console.error('[PROCEDENCIA_VERSION] sin cliente de servidor: la versión queda sin procedencia sellada')
    return { procedencia: null, resultado: 'sin_servidor' }
  }
  const p_procedencia = { fuentes: entrada.procedencia.fuentes, calidad: entrada.procedencia.calidad ?? null }
  let resultado = 'error'
  for (let intento = 1; intento <= INTENTOS_SELLADO; intento++) {
    try {
      const { data, error } = await servidor.rpc('sellar_procedencia_version', { p_docente_id: entrada.docenteId, p_version_id: entrada.versionId, p_huella: huellaContenido(entrada.contenido), p_procedencia })
      resultado = error ? 'error' : String((data as { resultado?: unknown } | null)?.resultado ?? 'error')
    } catch {
      resultado = 'error'
    }
    if (resultado !== 'error') break
    if (intento < INTENTOS_SELLADO) await esperar(200 * intento)
  }
  if (resultado === 'sellada' || resultado === 'ya_sellada') return { procedencia: entrada.procedencia, resultado }
  console.error(`[PROCEDENCIA_VERSION] sellado no completado (${resultado}) version=${entrada.versionId}: la versión queda sin procedencia sellada`)
  return { procedencia: null, resultado }
}
