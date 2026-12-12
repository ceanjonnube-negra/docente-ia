// lib/asistente/estadoVoz.ts
//
// Estado visible de la superficie de voz a partir de estados separados:
// captura (estadoEscucha del motor), procesamiento (coordinador de
// operaciones) y reproducción. Precedencia: Hablando > Pensando (o
// Preparando, con una operación documental) > Te escucho. El micrófono
// puede seguir escuchando mientras una operación está en curso.

export type EstadoSuperficieVoz = 'conectando' | 'escuchando' | 'pensando' | 'hablando' | 'error'

export function estadoSuperficieVoz(a: { estadoMotor: string; modoVoz: boolean; estadoEscucha: 'escuchando' | 'pensando' | 'hablando' | null; procesamientoVoz?: 'ninguno' | 'respondiendo' | 'documento' }): EstadoSuperficieVoz {
  if (!a.modoVoz) return 'conectando'
  if (a.estadoMotor === 'error') return 'error'
  if (a.estadoEscucha === 'hablando') return 'hablando'
  if (a.procesamientoVoz && a.procesamientoVoz !== 'ninguno') return 'pensando'
  return a.estadoEscucha ?? 'escuchando'
}
