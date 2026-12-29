// lib/ia/modelos.ts
//
// Configuración central de modelos de IA para los motores nuevos. Se puede
// cambiar por variable de entorno sin tocar código. Verificado contra la
// API de modelos (2026-11-30): claude-sonnet-5-5 admite salida estructurada,
// effort y razonamiento adaptativo.

export const MODELO_VALORACION = process.env.MODELO_VALORACION_PEDAGOGICA || 'claude-sonnet-5-5'
export const EFFORT_VALORACION: 'low' | 'medium' | 'high' = 'high'

// Motor del Chat IA por capacidad (generación y conversación; clasificación
// de Nivel 0). Un solo punto de decisión, elegido con MOTOR_IA:
//   - 'anterior' (predeterminado, sin variable): Sonnet 4.6 sin razonamiento
//     y revisión integral permitida — la configuración vigente en Production;
//   - 'sonnet-5-6': Sonnet 5.6 con razonamiento adaptativo y esfuerzo medio
//     (evaluación comparativa del 2026-12-29, configuración A1), clasificador
//     Sonnet 5.6 con el mismo contrato y sin razonamiento (como se evaluó), y
//     la revisión integral desactivada para sus materiales (su código,
//     guardianes y pruebas se conservan; REVISION_INTEGRAL sigue decidiendo
//     en el perfil anterior).
// Reversión: quitar MOTOR_IA o ponerla en 'anterior'. Un valor desconocido no
// cambia el motor: se usa 'anterior' y se registra el error (sin reintentos
// ni llamadas adicionales).
// max_tokens: el razonamiento cuenta dentro del límite; 20,000 conserva los
// ~8,000 de texto visible de antes más la reserva de razonamiento con la que
// se evaluó.
export type PerfilGeneracion = { modelo: string; maxTokens: number; razonamiento: { esfuerzo: 'low' | 'medium' | 'high' } | null }
export type MotorIA = { nombre: 'anterior' | 'sonnet-5-6'; generacion: PerfilGeneracion; clasificacion: { modelo: string }; revisionIntegral: boolean }

export const MOTORES_IA: Record<MotorIA['nombre'], MotorIA> = {
  anterior: {
    nombre: 'anterior',
    generacion: { modelo: 'claude-sonnet-4-6', maxTokens: 8000, razonamiento: null },
    clasificacion: { modelo: 'claude-sonnet-4-6' },
    revisionIntegral: true,
  },
  'sonnet-5-6': {
    nombre: 'sonnet-5-6',
    generacion: { modelo: 'claude-sonnet-5-6', maxTokens: 20_000, razonamiento: { esfuerzo: 'medium' } },
    clasificacion: { modelo: 'claude-sonnet-5-6' },
    revisionIntegral: false,
  },
}

let avisoMotorInvalido = false
export function motorIA(env: Record<string, string | undefined> = process.env): MotorIA {
  const valor = env.MOTOR_IA?.trim()
  if (!valor) return MOTORES_IA.anterior
  if (Object.hasOwn(MOTORES_IA, valor)) return MOTORES_IA[valor as MotorIA['nombre']]
  if (!avisoMotorInvalido) { avisoMotorInvalido = true; console.error(`[MOTOR_IA] valor no reconocido: se usa 'anterior' (válidos: ${Object.keys(MOTORES_IA).join(', ')})`) }
  return MOTORES_IA.anterior
}

// Parámetros de la API para la generación del perfil: modelo, límite y, solo
// con razonamiento, thinking adaptativo + effort (sin temperature ni top_k,
// incompatibles con el razonamiento; el Chat no los usa).
export function parametrosGeneracion(p: PerfilGeneracion = motorIA().generacion) {
  return {
    model: p.modelo,
    max_tokens: p.maxTokens,
    ...(p.razonamiento ? { thinking: { type: 'adaptive' as const }, output_config: { effort: p.razonamiento.esfuerzo } } : {}),
  }
}
