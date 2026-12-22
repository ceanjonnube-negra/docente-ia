// lib/verificacion/seleccion.ts
//
// Selección ANTICIPADA del modelo verificador (reglas deterministas, sin
// usar la confianza declarada por un modelo) y orquestación de una sola
// verificación por material:
//   - sin afirmaciones ni reactivos que revisar → no se verifica (0 llamadas);
//   - Sonnet si el docente lo pide, si es un material de evaluación (con
//     claves de respuesta) con al menos N afirmaciones con riesgo sin
//     respaldo, o si la densidad técnica (afirmaciones con señal técnica,
//     condicional o absoluta) alcanza el umbral; Haiku en los demás casos;
//   - cuota diaria de Sonnet: configurable, SIN valor por ahora (null = sin
//     tope); se decidirá con datos de consumo de V2;
//   - respaldo técnico excepcional: si Haiku se trunca o devuelve JSON
//     inválido en un material de evaluación, UNA llamada a Sonnet. Nunca se
//     encadenan modelos por desacuerdo ni por baja confianza.
// Los umbrales son iniciales y configurables, no reglas definitivas.

import type { Cita } from '@/lib/acervo/citas'
import { afirmacionesDe, analizarRiesgo } from '@/lib/acervo/riesgo'
import { MODELO_VERIFICADOR, MODELO_VERIFICADOR_REFORZADO, verificarContenido, type ResultadoVerificacion } from './verificador'

export const CONFIG_SELECCION = {
  afirmacionesRiesgoEvaluacion: 3,
  densidadTecnica: 0.3,
  afirmacionesMinimasDensidad: 3,
  cuotaDiariaSonnet: null as number | null,
}
export type ConfigSeleccion = typeof CONFIG_SELECCION
export type ReglaSeleccion = 'sin_contenido_verificable' | 'predeterminada' | 'peticion_docente' | 'evaluacion_con_riesgo' | 'densidad_tecnica' | 'cuota_agotada'
export type Seleccion = {
  verificar: boolean
  modelo: string
  regla: ReglaSeleccion
  metricas: { afirmaciones: number; reactivos: number; evaluacion: boolean; riesgoSinRespaldo: number; densidadTecnica: number }
}

const CLAVE_RESPUESTA = /^\s*respuesta(?:\s+(?:correcta|esperada))?\s*:/im
const REACTIVO = /^\s*\d{1,2}[.)]\s.*|^.*¿[^?\n]+\?/gm
// Material (examen, cuestionario, ejercicios): claves de respuesta o al menos dos reactivos.
export const esMaterial = (texto: string) => CLAVE_RESPUESTA.test(texto) || (texto.match(REACTIVO) ?? []).length >= 2

export function seleccionarModelo(texto: string, opciones: { peticionExplicita?: boolean; usoSonnetHoy?: number; citas?: Cita[]; aceptadas?: ReadonlySet<string>; config?: ConfigSeleccion } = {}): Seleccion {
  const cfg = opciones.config ?? CONFIG_SELECCION
  const analisis = analizarRiesgo(texto, opciones.citas ?? [], opciones.aceptadas ?? new Set())
  const afirmaciones = afirmacionesDe(texto).length
  const reactivos = (texto.match(REACTIVO) ?? []).length
  const evaluacion = CLAVE_RESPUESTA.test(texto)
  const riesgoSinRespaldo = analisis.filter((a) => a.respaldo !== 'cita_aceptada' && a.senales.length).length
  const tecnicas = analisis.filter((a) => a.senales.some((s) => s === 'tecnico' || s === 'condicional' || s === 'absoluto')).length
  const densidadTecnica = afirmaciones ? tecnicas / afirmaciones : 0
  const metricas = { afirmaciones, reactivos, evaluacion, riesgoSinRespaldo, densidadTecnica: Number(densidadTecnica.toFixed(2)) }
  if (!afirmaciones && !reactivos && !evaluacion) return { verificar: false, modelo: MODELO_VERIFICADOR, regla: 'sin_contenido_verificable', metricas }
  const regla: ReglaSeleccion | null = opciones.peticionExplicita ? 'peticion_docente'
    : evaluacion && riesgoSinRespaldo >= cfg.afirmacionesRiesgoEvaluacion ? 'evaluacion_con_riesgo'
    : afirmaciones >= cfg.afirmacionesMinimasDensidad && densidadTecnica >= cfg.densidadTecnica ? 'densidad_tecnica'
    : null
  if (!regla) return { verificar: true, modelo: MODELO_VERIFICADOR, regla: 'predeterminada', metricas }
  if (!cuotaDisponible(opciones.usoSonnetHoy, cfg)) return { verificar: true, modelo: MODELO_VERIFICADOR, regla: 'cuota_agotada', metricas }
  return { verificar: true, modelo: MODELO_VERIFICADOR_REFORZADO, regla, metricas }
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
