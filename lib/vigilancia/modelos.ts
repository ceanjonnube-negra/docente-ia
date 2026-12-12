// lib/vigilancia/modelos.ts
//
// Modelos y precios de la inteligencia central (etapa 3A). Verificados el
// 2026-12-12 en la referencia de modelos de Anthropic: identificadores
// activos y precios por millón de tokens. El Chat IA conserva su propio
// modelo (claude-sonnet-4-6); esto solo afecta a la vigilancia.
//
// La disponibilidad en la cuenta se confirma con la API de modelos cuando
// exista la clave de Development (sin llamadas de IA).

export const MODELOS_VIGILANCIA = {
  triaje: 'claude-haiku-5-5',
  verificacion: 'claude-haiku-5-5',
  analisis: 'claude-sonnet-5-5',
} as const

export type ModeloVigilancia = (typeof MODELOS_VIGILANCIA)[keyof typeof MODELOS_VIGILANCIA]

// USD por millón de tokens. Haiku 5.5 cobra la tarifa alta si el prompt
// supera 100K tokens. Escritura de caché (5 min) = 1.25 × entrada; lectura =
// 0.1 × entrada.
const PRECIOS: Record<ModeloVigilancia, { entrada: number; salida: number; entradaLarga?: number; salidaLarga?: number; umbralLargo?: number }> = {
  'claude-haiku-5-5': { entrada: 0.1, salida: 0.5, entradaLarga: 0.5, salidaLarga: 2.5, umbralLargo: 100_000 },
  'claude-sonnet-5-5': { entrada: 2, salida: 10 },
}

export type UsoTokens = { input_tokens: number; output_tokens: number; cache_creation_input_tokens?: number | null; cache_read_input_tokens?: number | null }

export function costoUsd(modelo: ModeloVigilancia, uso: UsoTokens): number {
  const p = PRECIOS[modelo]
  const escritura = uso.cache_creation_input_tokens ?? 0
  const lectura = uso.cache_read_input_tokens ?? 0
  const prompt = uso.input_tokens + escritura + lectura
  const largo = p.umbralLargo !== undefined && prompt > p.umbralLargo
  const entrada = largo ? p.entradaLarga! : p.entrada
  const salida = largo ? p.salidaLarga! : p.salida
  const usd = (uso.input_tokens * entrada + escritura * entrada * 1.25 + lectura * entrada * 0.1 + uso.output_tokens * salida) / 1_000_000
  return Math.round(usd * 1_000_000) / 1_000_000
}
