// lib/verificacion/seleccion.ts
//
// Política ÚNICA de selección del verificador (determinista, anticipada, sin
// usar la confianza declarada por un modelo) y orquestación de una sola
// verificación por material. Se basa en:
//   - el perfil semántico del contenido y su riesgo (Nivel0, regla 27, en la
//     misma llamada de clasificación);
//   - la cobertura determinista (reactivos.ts): si TODO el contenido
//     verificable ya lo comprueba el cálculo y no hay nada factual,
//     conceptual ni científico que revisar, el modelo sería redundante;
//   - la complejidad conceptual y la necesidad de comprobación externa: alto
//     riesgo en hechos, conceptos o ciencia (lo que el cálculo no alcanza)
//     → verificador reforzado (Sonnet); lo demás → Haiku, económico.
// La ausencia de citas NO es una señal de selección: ni activa Sonnet ni
// cuenta como respaldo de que algo sea correcto (las métricas de citas solo
// se registran). Sin perfil (Nivel0 no lo declaró), Haiku.
//   - petición explícita del docente → reforzado;
//   - cuota diaria de Sonnet: configurable, SIN valor por ahora (null);
//   - respaldo técnico excepcional: si Haiku se trunca o devuelve JSON
//     inválido en un material de evaluación, UNA llamada a Sonnet.

// Limitaciones DEMOSTRADAS de la verificación semántica (rondas reales del
// 22-dic-2026, 0aa8e31), por las que su alcance queda en observación:
//   - Truncamiento de Haiku: con ~5.9K tokens de entrada agotó los 3,000 de
//     salida (casi todo razonamiento) sin producir JSON.
//   - Respaldo técnico con Sonnet: superó el límite de 15 s (sin resultado).
//   - Omisión de errores conceptuales: Sonnet no propuso ninguna corrección
//     en materiales con 4 imprecisiones conceptuales cada uno.
//   - Costo sin beneficio comprobado: ~US$0.02 por material con Sonnet sin
//     hallazgos; los errores objetivos los detectó la validación determinista.
// No se compensan con más tokens, más tiempo ni más modelos (decisión del
// equipo): las correcciones futuras (V3) se limitan a lo objetivo.
import type { Cita } from '@/lib/acervo/citas'
import type { PerfilContenido } from '@/lib/clasificadorNivel0'
import { afirmacionesDe, analizarRiesgo, senalesDeRevision } from '@/lib/acervo/riesgo'
import { auditarReactivos, esMaterialEstructurado, reactivosDe, zonasDeReactivos, type Auditoria } from './reactivos'
import { MODELO_VERIFICADOR, MODELO_VERIFICADOR_REFORZADO, verificarContenido, type ResultadoVerificacion } from './verificador'

export const CONFIG_SELECCION = {
  cuotaDiariaSonnet: null as number | null,
}
export type ConfigSeleccion = typeof CONFIG_SELECCION
export type ReglaSeleccion = 'sin_contenido_verificable' | 'peticion_docente' | 'sin_perfil' | 'cubierto_determinista' | 'perfil_alto_no_calculable' | 'perfil_estandar' | 'perfil_bajo' | 'cuota_agotada'
export type Seleccion = {
  verificar: boolean
  modelo: string
  // Motivo EFECTIVO de la selección (el que se registra).
  regla: ReglaSeleccion
  metricas: { afirmaciones: number; reactivos: number; evaluacion: boolean; riesgoSinRespaldo: number; densidadTecnica: number }
  recomendacion: { perfil: PerfilContenido | null; modelo: string; controles: 'determinista' | 'evidencia' | 'ligero' }
  // Validación determinista (siempre, sin costo).
  auditoria: Auditoria
}

const NO_CALCULABLES = new Set(['factual', 'conceptual', 'tecnico_cientifico'])
const CALCULABLES = new Set(['operaciones_verificables', 'evaluacion_con_claves'])

// Controles por el perfil: operaciones → determinista; solo creativo → ligero.
export function recomendarPorPerfil(perfil: PerfilContenido | null | undefined): Seleccion['recomendacion'] {
  if (!perfil) return { perfil: null, modelo: MODELO_VERIFICADOR, controles: 'evidencia' }
  const modelo = perfil.riesgo === 'alto' && perfil.tipos.some((t) => NO_CALCULABLES.has(t)) ? MODELO_VERIFICADOR_REFORZADO : MODELO_VERIFICADOR
  const controles = perfil.tipos.includes('operaciones_verificables') ? 'determinista' : perfil.tipos.every((t) => t === 'creativo_bajo_riesgo') ? 'ligero' : 'evidencia'
  return { perfil, modelo, controles }
}

const CLAVE_RESPUESTA = /^\s*respuesta(?:\s+(?:correcta|esperada))?\s*:/im
const REACTIVO = /^\s*\d{1,2}[.)]\s.*|^.*¿[^?\n]+\?/gm
// Material educativo (examen, cuestionario, ejercicios, rúbrica…): por su
// ESTRUCTURA (reactivos, claves o criterios con escala), sin depender del
// encabezado con que empiece la respuesta.
export const esMaterial = (texto: string) => esMaterialEstructurado(texto) || CLAVE_RESPUESTA.test(texto) || (texto.match(REACTIVO) ?? []).length >= 2

export function seleccionarModelo(texto: string, opciones: { peticionExplicita?: boolean; usoSonnetHoy?: number; citas?: Cita[]; aceptadas?: ReadonlySet<string>; config?: ConfigSeleccion; perfil?: PerfilContenido | null } = {}): Seleccion {
  const cfg = opciones.config ?? CONFIG_SELECCION
  const analisis = analizarRiesgo(texto, opciones.citas ?? [], opciones.aceptadas ?? new Set())
  const afirmaciones = afirmacionesDe(texto).length
  const reactivos = (texto.match(REACTIVO) ?? []).length
  const evaluacion = CLAVE_RESPUESTA.test(texto)
  const tecnicas = analisis.filter((a) => a.senales.some((s) => s === 'tecnico' || s === 'condicional' || s === 'absoluto')).length
  // Solo registro (no deciden): la falta de citas no es riesgo ni respaldo.
  const metricas = { afirmaciones, reactivos, evaluacion, riesgoSinRespaldo: analisis.filter((a) => a.respaldo !== 'cita_aceptada' && a.senales.length).length, densidadTecnica: Number((afirmaciones ? tecnicas / afirmaciones : 0).toFixed(2)) }
  const recomendacion = recomendarPorPerfil(opciones.perfil)
  const auditoria = auditarReactivos(texto)
  const resultado = (verificar: boolean, modelo: string, regla: ReglaSeleccion): Seleccion => ({ verificar, modelo, regla, metricas, recomendacion, auditoria })
  if (!afirmaciones && !reactivos && !evaluacion && !esMaterialEstructurado(texto)) return resultado(false, MODELO_VERIFICADOR, 'sin_contenido_verificable')
  const reforzado = (regla: ReglaSeleccion) => cuotaDisponible(opciones.usoSonnetHoy, cfg) ? resultado(true, MODELO_VERIFICADOR_REFORZADO, regla) : resultado(true, MODELO_VERIFICADOR, 'cuota_agotada')
  if (opciones.peticionExplicita) return reforzado('peticion_docente')
  const perfil = opciones.perfil
  if (!perfil) return resultado(true, MODELO_VERIFICADOR, 'sin_perfil')
  // Todo lo verificable ya lo comprueba el cálculo y no hay contenido que el
  // cálculo no alcance: el modelo sería redundante (queda la validación).
  // Reconocer reactivos no es verificarlos: TODOS deben ser verificables
  // (un problema redactado o una respuesta abierta no lo son, aunque sus
  // operaciones escritas sean correctas), el perfil solo calculable y, como
  // resguardo ante un perfil equivocado, sin afirmaciones con señales de
  // riesgo FUERA de los reactivos (explicaciones conceptuales del material).
  if (auditoria.reactivos > 0 && auditoria.verificables === auditoria.reactivos && perfil.tipos.every((t) => CALCULABLES.has(t)) && !afirmacionesConRiesgoFueraDeReactivos(texto)) return resultado(false, MODELO_VERIFICADOR, 'cubierto_determinista')
  if (recomendacion.modelo === MODELO_VERIFICADOR_REFORZADO) return reforzado('perfil_alto_no_calculable')
  return resultado(true, MODELO_VERIFICADOR, perfil.tipos.every((t) => t === 'creativo_bajo_riesgo') ? 'perfil_bajo' : 'perfil_estandar')
}

// Afirmaciones con señales de riesgo fuera de los bloques de reactivos.
export function afirmacionesConRiesgoFueraDeReactivos(texto: string): boolean {
  let fuera = texto
  for (const r of [...reactivosDe(texto)].reverse()) fuera = fuera.slice(0, r.inicio) + fuera.slice(r.fin)
  return analizarRiesgo(fuera, [], new Set()).some((a) => a.senales.length > 0)
}

const cuotaDisponible = (uso: number | undefined, cfg: ConfigSeleccion) => cfg.cuotaDiariaSonnet === null || (uso ?? 0) < cfg.cuotaDiariaSonnet

type EntradaVerificacion = Omit<Parameters<typeof verificarContenido>[1], 'modelo'>
export async function verificarMaterial(cliente: Parameters<typeof verificarContenido>[0], entrada: EntradaVerificacion, opciones: Parameters<typeof seleccionarModelo>[1] = {}): Promise<{ resultado: ResultadoVerificacion | null; seleccion: Seleccion; respaldoTecnico: boolean; previo?: ResultadoVerificacion }> {
  const seleccion = seleccionarModelo(entrada.texto, opciones)
  if (!seleccion.verificar) return { resultado: null, seleccion, respaldoTecnico: false }
  const resultado = await verificarContenido(cliente, { ...entrada, modelo: seleccion.modelo })
  const fallaTecnica = resultado.estado === 'error' && (resultado.motivoError === 'truncado' || resultado.motivoError === 'json_invalido')
  if (seleccion.modelo === MODELO_VERIFICADOR && fallaTecnica && seleccion.metricas.evaluacion && cuotaDisponible(opciones.usoSonnetHoy, opciones.config ?? CONFIG_SELECCION)) {
    return { resultado: await verificarContenido(cliente, { ...entrada, modelo: MODELO_VERIFICADOR_REFORZADO }), seleccion, respaldoTecnico: true, previo: resultado }
  }
  return { resultado, seleccion, respaldoTecnico: false }
}

// V4: contenido CONCEPTUAL pendiente dentro de los reactivos (explicaciones,
// justificaciones o procedimientos en prosa, en su bloque o en la clave),
// aunque todo su cálculo sea verificable. Un material mixto (operaciones
// correctas con explicaciones conceptuales) NO queda cubierto solo por el
// cálculo. Se excluyen enunciados, opciones y renglones de clave; cuenta la
// prosa sustancial (8+ palabras) o con señales de revisión.
const RENGLON_NO_EXPLICATIVO = /^\s*(?:(?:reactivo|pregunta|ejercicio)\s+)?\d{1,2}\s*[.):—–-]|^\s*(?:\([a-eA-E]\)|[a-e][).]|[A-E]\))\s|^\s*(?:[✅✔️☑️]\s*)?(?:respuesta|clave|soluci[oó]n)(?:\s+(?:correcta|esperada))?\s*:\s*\(?[a-eA-E]?\)?[^a-záéíóúñ]*$/i
export function contenidoConceptualPendiente(texto: string): boolean {
  for (const z of zonasDeReactivos(texto)) {
    const prosa = texto.slice(z.inicio, z.fin).split('\n').filter((l) => l.trim() && !RENGLON_NO_EXPLICATIVO.test(l)).join('\n')
    if (afirmacionesDe(prosa).some((o) => (o.match(/\p{L}{2,}/gu) ?? []).length >= 8 || senalesDeRevision(o).length > 0)) return true
  }
  return false
}
