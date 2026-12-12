// lib/vigilancia/claude.ts
//
// Llamada a Claude para la inteligencia central: salida estructurada (JSON
// Schema), instrucciones del sistema en caché y uso de tokens devuelto
// SIEMPRE (también en error) para registrar el costo real. Solo servidor.

import Anthropic from '@anthropic-ai/sdk'
import type { ModeloVigilancia, UsoTokens } from './modelos'

export type PeticionClaude = { modelo: ModeloVigilancia; sistema: string; contenido: string; esquema: Record<string, unknown>; maxTokens: number; effort: 'low' | 'medium' | 'high' }
export type RespuestaClaude = { datos: unknown; uso: UsoTokens; solicitudId: string | null }
export type LlamadaClaude = (p: PeticionClaude) => Promise<RespuestaClaude>
export type ContarTokens = (p: PeticionClaude) => Promise<number>

// Conteo real de tokens de entrada del contexto completo (instrucciones,
// mensaje y esquema de salida), sin generar. No tiene costo de tokens.
export function crearContadorTokens(apiKey: string): ContarTokens {
  const cliente = new Anthropic({ apiKey, maxRetries: 2, timeout: 30_000 })
  return async (p) => (await cliente.messages.countTokens({
    model: p.modelo,
    system: [{ type: 'text', text: p.sistema }],
    messages: [{ role: 'user', content: p.contenido }],
    output_config: { effort: p.effort, format: { type: 'json_schema', schema: p.esquema } },
  })).input_tokens
}

export class ErrorClaude extends Error {
  constructor(message: string, readonly uso: UsoTokens | null, readonly solicitudId: string | null) { super(message) }
}

export function crearLlamadaClaude(apiKey: string): LlamadaClaude {
  const cliente = new Anthropic({ apiKey, maxRetries: 2, timeout: 180_000 })
  return async (p) => {
    let r: Anthropic.Message
    try {
      r = await cliente.messages.create({
        model: p.modelo,
        max_tokens: p.maxTokens,
        system: [{ type: 'text', text: p.sistema, cache_control: { type: 'ephemeral' } }],
        messages: [{ role: 'user', content: p.contenido }],
        output_config: { effort: p.effort, format: { type: 'json_schema', schema: p.esquema } },
      })
    } catch (e) {
      const id = (e as { requestID?: string }).requestID ?? null
      throw new ErrorClaude(`api: ${e instanceof Error ? e.message.slice(0, 300) : String(e)}`, null, id)
    }
    const solicitudId = (r as { _request_id?: string | null })._request_id ?? r.id
    if (r.stop_reason === 'refusal') throw new ErrorClaude('el modelo rechazó la solicitud', r.usage, solicitudId)
    if (r.stop_reason === 'max_tokens') throw new ErrorClaude('salida incompleta (max_tokens)', r.usage, solicitudId)
    const texto = r.content.find((b): b is Anthropic.TextBlock => b.type === 'text')?.text
    try {
      return { datos: JSON.parse(texto ?? ''), uso: r.usage, solicitudId }
    } catch {
      throw new ErrorClaude('salida no es JSON válido', r.usage, solicitudId)
    }
  }
}
