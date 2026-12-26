// lib/verificacion/observacion.ts
//
// MODO OBSERVACIÓN del motor único de calidad (revisionSemanticaLocalizada con
// modo «observacion»): la misma selección conceptual, evidencia, instrucciones,
// esquema, veredictos y validadores que el modo operativo, pero nunca modifica
// lo entregado (contenido, documentos, fuentes ni interfaz). Corre DESPUÉS de
// la respuesta (after de Next) y solo escribe telemetría sin contenido.
//   - Bandera VERIFICACION_OBSERVACION=1, desactivada por defecto y efectiva
//     SOLO en Preview (VERCEL_ENV=preview).
//   - Nunca hay una segunda revisión pagada: si el modo operativo está activo
//     (CORRECCION_SEMANTICA), la observación se omite (revision_operativa).
//   - Solo materiales de una generación educativa del turno, dentro de un turno
//     duradero; una ejecución por turno y ejecución en la instancia.
//   - Alcance incremental con constancia (huellaRevision): en una edición solo
//     se observan los reactivos nuevos o cambiados.
//   - Haiku, una llamada como máximo; cero sin unidades seleccionadas.
// Sustituye a V2 (verificarContenido + respaldo Sonnet) y a V4 (verificarSemantico).

import type { SupabaseClient } from '@supabase/supabase-js'
import type { Cita } from '@/lib/acervo/citas'
import type { EvidenciaEvaluada } from '@/lib/acervo/anclas'
import { compararContexto, type ContextoEducativo, type EvidenciaAcervo } from '@/lib/acervo/evidencia'
import type { PerfilContenido } from '@/lib/clasificadorNivel0'
import { lineaRevisionSemantica, revisionSemanticaLocalizada } from '@/lib/chat/edicionParcial'
import { esMaterial } from './seleccion'
import { lineaSeleccionConceptual, seleccionConceptual } from './seleccionConceptual'
import { alcanceDeRevision, huellaRevision, semanticaActiva } from './verificador'
import { reactivosDe } from './reactivos'

export const observacionActiva = (env = process.env) => env.VERIFICACION_OBSERVACION === '1' && env.VERCEL_ENV === 'preview'

// Turnos ya observados en esta instancia (tope acotado).
const observados = new Set<string>()
const MAXIMO_OBSERVADOS = 500
// Constancia de revisión semántica (huellaRevision) de esta instancia: sin
// ella, un reactivo idéntico se vuelve a revisar (instancia nueva = completa).
const revisiones = new Set<string>()
const MAXIMO_REVISIONES = 5000

export type SolicitudObservacion = {
  texto: string
  ruta: 'documento' | 'chat'
  // Contexto de la generación educativa del turno (null: no es educativa).
  contexto: ContextoEducativo | null
  evidencia: EvidenciaAcervo | null
  // Perfil semántico declarado por Nivel0 (regla 27), si lo hubo.
  perfil?: PerfilContenido | null
  citas: Cita[]
  aceptadas: ReadonlySet<string>
  turno: { turnoId: string; ejecucionId: string } | null
  // Evidencia del turno ya evaluada (acervo y web), la misma que usa el modo operativo.
  evaluadas?: EvidenciaEvaluada[]
  // Snapshot del documento editado (alcance incremental); null fuera de una edición.
  anterior?: string | null
}

// Decide si se observa (sin llamadas): devuelve el motivo de omisión o null.
// 'silencio': ni generación educativa ni material (nada que registrar).
export function motivoOmision(s: SolicitudObservacion, env = process.env): string | null {
  if (!observacionActiva(env)) return 'desactivada'
  const material = esMaterial(s.texto)
  if (!s.contexto) return material ? 'sin_turno_educativo' : 'silencio'
  if (!s.turno) return 'sin_turno_duradero'
  if (!material) return 'no_es_material'
  if (observados.has(`${s.turno.turnoId}:${s.turno.ejecucionId}`)) return 'ya_observado'
  return null
}

// «contexto=destino:F4.primaria,declarado:F5.primaria,discrepancias:encabezado_incorrecto»
function lineaContexto(s: SolicitudObservacion): string {
  if (!s.contexto || !esMaterial(s.texto)) return ''
  const { declarado, discrepancias } = compararContexto(s.texto, s.contexto)
  const c = (x: ContextoEducativo | null) => (x ? `F${x.fase ?? '-'}.${x.nivel ?? '-'}${x.grado ? `.${x.grado}` : ''}` : '-')
  return ` contexto=destino:${c(s.contexto)},declarado:${c(declarado)},discrepancias:${discrepancias.join('|') || '-'}`
}

type Cliente = Parameters<typeof revisionSemanticaLocalizada>[0]
export async function observarVerificacion(cliente: Cliente, _sb: SupabaseClient, s: SolicitudObservacion, env = process.env): Promise<string> {
  const omision = motivoOmision(s, env)
  const perfilOmision = ` perfil=${s.perfil ? `${s.perfil.tipos.join('+')}:${s.perfil.riesgo}` : '-'}${lineaContexto(s)}`
  if (omision) return omision === 'desactivada' || omision === 'silencio' ? '' : `[VERIFICACION] ruta=${s.ruta} omitido=${omision}${perfilOmision}${s.turno ? ` turno=${s.turno.turnoId}` : ''}`
  const clave = `${s.turno!.turnoId}:${s.turno!.ejecucionId}`
  if (observados.size >= MAXIMO_OBSERVADOS) observados.clear()
  observados.add(clave)
  const fin = ` turno=${s.turno!.turnoId}`
  // El modo operativo ya revisó (y corrigió) en el turno: observar sería pagar dos veces lo mismo.
  if (semanticaActiva(env)) return `[VERIFICACION] ruta=${s.ruta} modo=observacion omitido=revision_operativa llamadas=0${perfilOmision}${fin}`
  try {
    const total = reactivosDe(s.texto).length
    const revisado = (n: number) => revisiones.has(huellaRevision(s.texto, n, s.contexto))
    const alcance = alcanceDeRevision(s.anterior, s.texto, revisado)
    if (alcance.modo === 'sin_cambios') return `[VERIFICACION] ruta=${s.ruta} modo=observacion omitido=sin_cambios reactivos=${total} llamadas=0${perfilOmision}${fin}`
    const sel = seleccionConceptual(s.texto, { perfil: s.perfil ?? null, evaluadas: s.evaluadas ?? [], piezas: s.evidencia?.piezas, soloReactivos: true })
    const numeros = alcance.modo === 'incremental' ? alcance.reactivos : null
    // Igual que el modo operativo: solo reactivos (la prosa no tiene corrección por zonas).
    const seleccion = { ...sel, seleccionadas: sel.seleccionadas.filter((u) => u.reactivo !== null && (!numeros || numeros.includes(u.reactivo))) }
    const r = await revisionSemanticaLocalizada(cliente, s.texto, { modo: 'observacion', seleccion, destino: s.contexto, ...(numeros ? { reactivos: numeros } : {}) })
    // Constancia SOLO de los reactivos que el modelo respondió.
    if (r.estado === 'revisada') {
      if (revisiones.size >= MAXIMO_REVISIONES) revisiones.clear()
      for (const x of r.reactivos) if (x.resultado !== 'omitida' && x.detalle !== 'sin_respuesta') revisiones.add(huellaRevision(s.texto, x.numero, s.contexto))
    }
    const alcanceLinea = alcance.modo === 'incremental' ? `incremental:${alcance.reactivos.length}/${total}` : 'completo'
    return `${lineaSeleccionConceptual(sel, s.ruta)}\n${lineaRevisionSemantica(r, s.ruta)} alcance=${alcanceLinea}${perfilOmision}${fin}`
  } catch (e) {
    return `[VERIFICACION] ruta=${s.ruta} modo=observacion estado=error motivo=excepcion:${(e as Error).name.slice(0, 40)}${fin}`
  }
}
