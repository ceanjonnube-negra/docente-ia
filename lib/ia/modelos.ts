// lib/ia/modelos.ts
//
// Configuración central de modelos de IA para los motores nuevos. Se puede
// cambiar por variable de entorno sin tocar código. Verificado contra la
// API de modelos (2026-11-30): claude-sonnet-5-5 admite salida estructurada,
// effort y razonamiento adaptativo.

export const MODELO_VALORACION = process.env.MODELO_VALORACION_PEDAGOGICA || 'claude-sonnet-5-5'
export const EFFORT_VALORACION: 'low' | 'medium' | 'high' = 'high'
