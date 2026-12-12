// lib/chat/operacionChat.ts
//
// Ejecución de operaciones complejas del Chat (solo servidor), común a
// texto y voz. Una vez que el servidor decidió la operación (p. ej. Nivel0:
// redactar un documento y generar su archivo), la respuesta se abre de
// inmediato y el trabajo corre dentro de su stream:
// - progreso real: cada etapa (o reintento) se anuncia con el límite que el
//   servidor le aplica (lib/asistente/progresoOperacion.ts);
// - actividad: un latido periódico acredita que la conexión sigue viva, sin
//   extender ningún límite;
// - presupuesto global, contado desde el INICIO de la petición (sesión,
//   contexto y Nivel0 incluidos): al vencer se cancela el trabajo restante
//   (nuevas llamadas de IA y etapas sin empezar); una escritura ya iniciada
//   termina dentro del margen que queda hasta maxDuration, y si el
//   resultado llega, se entrega. Nunca se abandona una escritura en curso;
// - cancelación: la misma de la petición (lib/chat/cancelacionChat.ts) —
//   en voz, el cliente que se va detiene el trabajo; en un turno duradero
//   la desconexión no cancela nada.
// El resultado (texto con sus marcadores de siempre) sale al final; un
// error sale como [[ERROR_OPERACION]] (estado de la interfaz, nunca un
// mensaje del asistente).

import { marcadorErrorOperacion, marcadorLatido, marcadorOperacion, type EtapaOperacion, type EventoOperacion } from '../asistente/progresoOperacion'
import { esCancelacionChat, type ControlCancelacion } from './cancelacionChat'

// Objeto para que las pruebas puedan acortarlos.
// maxDuration de /api/chat y /api/chat/voz: 180 s. Trabajo nuevo hasta
// presupuestoMs desde el inicio de la petición; los 40 s restantes son el
// margen para terminar la escritura de un archivo ya iniciada (generación,
// subida y registro) y el guardado del turno.
export const LIMITES_OPERACION = {
  latidoMs: 10_000,
  presupuestoMs: 140_000,
}
export const AVISO_OPERACION_SIN_TIEMPO = 'La solicitud tardó demasiado en completarse.'

// Error con un aviso propio para el docente (si no, el aviso genérico de la operación).
export class ErrorOperacion extends Error {}

export type Progreso = (etapa: EtapaOperacion, limiteMs: number | null) => void

// Identidad documental de la operación (intención, formato y referente ya
// decididos por el servidor): viaja en cada evento de progreso para que el
// cliente la conserve hasta un estado terminal.
export type DescriptorOperacion = Pick<EventoOperacion, 'intencion' | 'formato' | 'referenteId' | 'documento'>

export function respuestaDeOperacion(cancelacion: ControlCancelacion, avisoError: string, trabajo: (progreso: Progreso) => Promise<string>, descriptor: DescriptorOperacion = {}): Response {
  const codificador = new TextEncoder()
  let abierta = true
  let latido: ReturnType<typeof setInterval> | null = null
  let limite: ReturnType<typeof setTimeout> | null = null
  const detenerRelojes = () => {
    if (latido) clearInterval(latido)
    if (limite) clearTimeout(limite)
    latido = limite = null
  }
  const cuerpo = new ReadableStream<Uint8Array>({
    start(control) {
      const enviar = (texto: string) => {
        if (!abierta) return
        try { control.enqueue(codificador.encode(texto)) } catch { abierta = false }
      }
      const cerrar = () => {
        detenerRelojes()
        if (!abierta) return
        abierta = false
        try { control.close() } catch { /* ya cerrada */ }
      }
      let porLimite = false
      latido = setInterval(() => enviar(marcadorLatido()), LIMITES_OPERACION.latidoMs)
      limite = setTimeout(() => { porLimite = true; cancelacion.cancelar('limite_operacion') }, Math.max(0, LIMITES_OPERACION.presupuestoMs - cancelacion.transcurridoMs()))
      const progreso: Progreso = (etapa, limiteMs) => enviar(marcadorOperacion({ operacion: 'documento', etapa, limiteMs, ...descriptor }))
      trabajo(progreso).then(
        (texto) => { enviar(texto); cerrar() },
        (e) => {
          if (esCancelacionChat(e)) {
            cancelacion.observada(e.etapa)
            // El cliente se fue (voz): nadie espera el resultado.
            if (!porLimite) { cerrar(); return }
          } else if (!(e instanceof ErrorOperacion)) {
            console.error('[OPERACION] error no controlado:', e)
          }
          enviar(marcadorErrorOperacion(e instanceof ErrorOperacion ? e.message : porLimite ? AVISO_OPERACION_SIN_TIEMPO : avisoError))
          cerrar()
        }
      )
    },
    cancel() {
      abierta = false
      detenerRelojes()
      cancelacion.cancelar('stream')
    },
  })
  return new Response(cuerpo, { headers: { 'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': 'no-cache, no-transform' } })
}
