// lib/verificacion/observacion.ts
//
// V2: verificación selectiva en MODO OBSERVACIÓN dentro del único Chat IA.
// Nunca modifica lo entregado (contenido, documentos, fuentes ni interfaz):
// corre DESPUÉS de la respuesta (after de Next, el mismo mecanismo de la
// telemetría de uso) y solo escribe una línea [VERIFICACION] sin contenido.
//   - Bandera VERIFICACION_OBSERVACION=1, desactivada por defecto y efectiva
//     SOLO en Preview (VERCEL_ENV=preview).
//   - Solo materiales (reactivos o claves de respuesta) de una generación
//     educativa del turno (generaContenidoEducativo: material nuevo, en vista
//     previa o en archivo, o edición que cambia contenido); reutiliza su
//     contexto y su evidencia, si la hubo. Toda generación educativa (y todo
//     material fuera de ella) deja su línea: observada u omitida con motivo.
//   - Una sola ejecución por material: solo dentro de un turno duradero
//     (turnos_chat: el mismo envío nunca se ejecuta dos veces y una
//     reconexión recupera la respuesta sin volver a generarla) y, además,
//     una por turno y ejecución en la instancia.
//   - Llamadas: una habitual; dos solo con el respaldo técnico (seleccion.ts).
// Pendiente obligatorio antes de V3: una coincidencia léxica con la fuente
// es una señal de respaldo, NO demuestra que la afirmación sea verdadera.

import type { SupabaseClient } from '@supabase/supabase-js'
import type { Cita } from '@/lib/acervo/citas'
import { compararContexto, type ContextoEducativo, type EvidenciaAcervo } from '@/lib/acervo/evidencia'
import type { PerfilContenido } from '@/lib/clasificadorNivel0'
import { costoEstimadoUsd } from '@/lib/asistente/telemetriaUso'
import { buscadorDelAcervo } from './evidenciaBajoDemanda'
import { contenidoConceptualPendiente, esMaterial, seleccionarModelo, verificarMaterial } from './seleccion'
import { alcanceDeRevision, facturacionDesconocida, huellaRevision, lineaAuditoria, lineaSemantica, lineaVerificacion, semanticaActiva, verificarSemantico } from './verificador'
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
  // Snapshot del documento editado (V4 incremental); null fuera de una edición.
  anterior?: string | null
}

// Decide si se observa (sin llamadas): devuelve el motivo de omisión o null.
// 'silencio': ni generación educativa ni material (nada que registrar).
export function motivoOmision(s: SolicitudObservacion, env = process.env): string | null {
  if (!observacionActiva(env) && !semanticaActiva(env)) return 'desactivada'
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

type Cliente = Parameters<typeof verificarMaterial>[0]
export async function observarVerificacion(cliente: Cliente, sb: SupabaseClient, s: SolicitudObservacion, env = process.env): Promise<string> {
  const omision = motivoOmision(s, env)
  // El perfil se registra también al omitir (con el motivo), y el contexto
  // generado frente al canónico de destino (solo registro).
  const perfilOmision = ` perfil=${s.perfil ? `${s.perfil.tipos.join('+')}:${s.perfil.riesgo}` : '-'}${lineaContexto(s)}`
  if (omision) return omision === 'desactivada' || omision === 'silencio' ? '' : `[VERIFICACION] ruta=${s.ruta} omitido=${omision}${perfilOmision}${s.turno ? ` turno=${s.turno.turnoId}` : ''}`
  const clave = `${s.turno!.turnoId}:${s.turno!.ejecucionId}`
  if (observados.size >= MAXIMO_OBSERVADOS) observados.clear()
  observados.add(clave)
  // V4 (CORRECCION_SEMANTICA) SUSTITUYE a la observación anterior: una sola
  // llamada, después de la entrega, solo registro. Se omite si el cálculo
  // cubre todo sin prosa conceptual o si una edición no cambió ningún reactivo.
  if (semanticaActiva(env)) {
    try {
      const revisado = (n: number) => revisiones.has(huellaRevision(s.texto, n, s.contexto))
      const total = reactivosDe(s.texto).length
      if (!seleccionarModelo(s.texto, { perfil: s.perfil ?? null }).verificar && !contenidoConceptualPendiente(s.texto)) return `[SEMANTICA] ruta=${s.ruta} revision=omitida motivo=cubierto_determinista reactivos=${total} llamadas=0 turno=${s.turno!.turnoId}`
      const alcance = alcanceDeRevision(s.anterior, s.texto, revisado)
      if (alcance.modo === 'sin_cambios') return `[SEMANTICA] ruta=${s.ruta} revision=omitida motivo=sin_cambios reactivos=${total} llamadas=0 turno=${s.turno!.turnoId}`
      const r = await verificarSemantico(cliente as never, { texto: s.texto, contexto: s.contexto, ...(alcance.modo === 'incremental' ? { reactivos: alcance.reactivos } : {}) })
      // Constancia SOLO de los reactivos que el modelo respondió.
      if (r.estado === 'revisado') {
        if (revisiones.size >= MAXIMO_REVISIONES) revisiones.clear()
        for (const n of r.numerosRevisados) revisiones.add(huellaRevision(s.texto, n, s.contexto))
      }
      return `${lineaSemantica(r, s.ruta, total)} llamadas=${r.estado === 'omitido' ? 0 : 1} turno=${s.turno!.turnoId}`
    } catch (e) {
      return `[SEMANTICA] ruta=${s.ruta} revision=fallida motivo=excepcion:${(e as Error).name.slice(0, 40)} turno=${s.turno!.turnoId}`
    }
  }
  try {
    const { resultado, seleccion, respaldoTecnico, previo } = await verificarMaterial(cliente, {
      texto: s.texto, tipo: 'material', evidencia: s.evidencia?.piezas ?? [], buscarEvidencia: buscadorDelAcervo(sb, s.contexto!, env),
    }, { citas: s.citas, aceptadas: s.aceptadas, perfil: s.perfil ?? null })
    // Sin llamada (p. ej. todo lo cubre el cálculo): queda la validación determinista.
    if (!resultado) return `[VERIFICACION] ruta=${s.ruta} omitido=${seleccion.regla}${perfilOmision} ${lineaAuditoria({ auditoria: seleccion.auditoria, detalle: [] })} llamadas=0 turno=${s.turno!.turnoId}`
    // Consumo de TODAS las llamadas (con respaldo técnico, también la fallida).
    const costo = [previo, resultado].reduce((t, r) => t + (r ? costoEstimadoUsd(r.modelo, { entrada: r.uso.entrada, salida: r.uso.salida, cacheEscritura: 0, cacheEscritura1h: 0, cacheLectura: 0, busquedas: 0 }) : 0), 0)
    const anterior = previo ? ` previo=${previo.modelo}:${previo.motivoError ?? previo.estado}:${previo.uso.entrada}/${previo.uso.salida}:${previo.ms}ms` : ''
    const r = seleccion.recomendacion
    const perfil = ` perfil=${r.perfil ? `${r.perfil.tipos.join('+')}:${r.perfil.riesgo}` : '-'} recomendado=${r.modelo}:${r.controles}${lineaContexto(s)}`
    // Llamadas sin uso reportado (interrumpidas): costo desconocido, no cero.
    const desconocidas = [previo, resultado].filter((r) => r && facturacionDesconocida(r)).length
    return `${lineaVerificacion(resultado, s.ruta, { regla: seleccion.regla, respaldoTecnico })}${perfil}${anterior} llamadas=${previo ? 2 : 1} costo_usd=${Math.round(costo * 1e6) / 1e6}${desconocidas ? `+desconocido(${desconocidas})` : ''} turno=${s.turno!.turnoId}`
  } catch (e) {
    return `[VERIFICACION] ruta=${s.ruta} turno=${s.turno!.turnoId} estado=error motivo=excepcion:${(e as Error).name.slice(0, 40)}`
  }
}
