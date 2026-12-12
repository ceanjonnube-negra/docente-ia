// lib/chat/cancelacionChat.ts
//
// Cancelación real del trabajo de /api/chat (solo servidor). Una petición
// que el cliente abandonó (abort del fetch: voz sustituida o «Alto») o
// cuyo stream de respuesta se canceló deja de consumir IA: la señal llega
// a las llamadas de Anthropic (Nivel0, Sonnet, continuaciones) y cada
// etapa costosa la verifica antes de empezar. Lo ya procesado se cobra
// igual; lo que se evita es el trabajo restante y las llamadas nuevas.
//
// Turnos duraderos (lib/chat/turnosChat.ts): su generación NO depende del
// dispositivo — una desconexión no es una cancelación —, así que ahí no se
// vincula la señal de la petición.
//
// Telemetría sin contenido: «solicitada» (cuándo llegó la señal y en qué
// etapa iba) y «observada» (dónde se detuvo el trabajo).

export class CancelacionChat extends Error {
  constructor(readonly etapa: string) {
    super(`cancelacion:${etapa}`)
    this.name = 'CancelacionChat'
  }
}

export function esCancelacionChat(e: unknown): e is CancelacionChat {
  return e instanceof CancelacionChat
}

export type ControlCancelacion = {
  readonly señal: AbortSignal
  readonly cancelada: boolean
  // Marca la etapa en curso (solo para la telemetría).
  etapa(nombre: string): void
  // Lanza CancelacionChat si ya se canceló: antes de cada etapa costosa.
  verificar(etapa: string): void
  // La cancelación llegó por otra vía (p. ej. el stream de respuesta).
  cancelar(origen: string): void
  // Dónde se detuvo el trabajo (una sola vez).
  observada(etapa: string): void
  // Tiempo desde el inicio de la petición (presupuesto de una operación).
  transcurridoMs(): number
}

export function crearControlCancelacion(origen: AbortSignal | null, registrar: (linea: string) => void = console.log): ControlCancelacion {
  const inicio = Date.now()
  const controlador = new AbortController()
  let etapaActual = 'preparacion'
  let observadaYa = false
  const control: ControlCancelacion = {
    get señal() { return controlador.signal },
    get cancelada() { return controlador.signal.aborted },
    etapa(nombre) { etapaActual = nombre },
    verificar(etapa) {
      if (controlador.signal.aborted) throw new CancelacionChat(etapa)
    },
    cancelar(origenCancelacion) {
      if (controlador.signal.aborted) return
      registrar(`[CANCELACION][chat] solicitada origen=${origenCancelacion} etapa=${etapaActual} ms=${Date.now() - inicio}`)
      controlador.abort()
    },
    observada(etapa) {
      if (observadaYa) return
      observadaYa = true
      registrar(`[CANCELACION][chat] observada etapa=${etapa} ms=${Date.now() - inicio}`)
    },
    transcurridoMs() { return Date.now() - inicio },
  }
  if (origen) {
    if (origen.aborted) control.cancelar('cliente')
    else origen.addEventListener('abort', () => control.cancelar('cliente'), { once: true })
  }
  return control
}

// Nadie la lee (el cliente ya se fue): sin cuerpo ni mensaje de error.
export function respuestaCancelada(): Response {
  return new Response(null, { status: 499 })
}
