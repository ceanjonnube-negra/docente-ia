'use client'

// Superficie de la conversación por voz dentro del mismo AsistentePanel:
// una hoja inferior translúcida (la conversación sigue visible detrás) con
// un orbe animado por estado, la transcripción en vivo y los controles.
// Minimizada, queda como una barra compacta en el lugar del compositor.
// Solo presenta el estado de la sesión de voz (AsistenteService); nunca
// genera contenido ni habla por su cuenta: la respuesta sigue viniendo
// únicamente del Chat.

export type EstadoSuperficieVoz = 'conectando' | 'escuchando' | 'pensando' | 'hablando' | 'error'

const ETIQUETAS: Record<EstadoSuperficieVoz, string> = {
  conectando: 'Conectando',
  escuchando: 'Te escucho',
  pensando: 'Pensando',
  hablando: 'Hablando',
  error: 'Algo falló con la voz. Puedes seguir hablando.',
}

export function estadoSuperficieVoz(a: { estadoMotor: string; modoVoz: boolean; estadoEscucha: 'escuchando' | 'pensando' | 'hablando' | null }): EstadoSuperficieVoz {
  if (!a.modoVoz) return 'conectando'
  if (a.estadoMotor === 'error') return 'error'
  return a.estadoEscucha ?? 'escuchando'
}

function Orbe({ estado, tamano }: { estado: EstadoSuperficieVoz; tamano: 'grande' | 'mini' }) {
  return (
    <div className={`voz-orbe voz-orbe-${tamano} voz-${estado}`} aria-hidden="true">
      <span className="voz-onda" />
      <span className="voz-onda voz-onda-2" />
      <span className="voz-nucleo" />
    </div>
  )
}

export default function SuperficieVoz({ estado, transcripcion, minimizada, onMinimizar, onExpandir, onTerminar }: {
  estado: EstadoSuperficieVoz
  transcripcion: string
  minimizada: boolean
  onMinimizar: () => void
  onExpandir: () => void
  onTerminar: () => void
}) {
  const etiqueta = ETIQUETAS[estado]
  const terminar = estado === 'conectando' ? 'Cancelar conexión de voz' : 'Terminar conversación por voz'

  if (minimizada) {
    return (
      <div className="flex items-center gap-3" style={{ paddingBottom: 'env(safe-area-inset-bottom)' }}>
        <button type="button" onClick={onExpandir} aria-label="Ampliar conversación por voz" className="flex flex-1 items-center gap-3 min-w-0 text-left rounded-2xl focus:outline-none focus:ring-2 focus:ring-purple-300">
          <Orbe estado={estado} tamano="mini" />
          <span className="text-sm font-medium text-gray-700 truncate" aria-live="polite">{etiqueta}</span>
        </button>
        <button type="button" onClick={onTerminar} aria-label={terminar} className="flex-shrink-0 h-10 px-4 rounded-full bg-gray-900 text-white text-sm font-medium hover:bg-gray-800 focus:outline-none focus:ring-2 focus:ring-purple-300">
          Terminar
        </button>
      </div>
    )
  }

  return (
    <div className="absolute inset-0 z-20 flex flex-col justify-end pointer-events-none">
      <div className="h-24 bg-gradient-to-t from-white/70 to-transparent" aria-hidden="true" />
      <section
        aria-label="Conversación por voz"
        className="pointer-events-auto flex flex-col items-center gap-5 px-6 pt-3 bg-white/90 backdrop-blur-xl rounded-t-[28px] shadow-[0_-12px_40px_rgba(76,29,149,0.12)] border-t border-white"
        style={{ paddingBottom: 'max(1.25rem, env(safe-area-inset-bottom))', minHeight: 'min(58vh, 460px)' }}
      >
        <div className="w-full flex items-center justify-between">
          <span className="w-10" aria-hidden="true" />
          <span className="w-10 h-1 rounded-full bg-gray-200" aria-hidden="true" />
          <button type="button" onClick={onMinimizar} aria-label="Minimizar conversación por voz" className="w-10 h-10 rounded-full flex items-center justify-center text-gray-400 hover:bg-gray-100 hover:text-gray-600 focus:outline-none focus:ring-2 focus:ring-purple-300">
            ⌄
          </button>
        </div>
        <Orbe estado={estado} tamano="grande" />
        <p className={`text-base font-medium ${estado === 'error' ? 'text-red-600 text-center text-sm' : 'text-gray-800'}`} aria-live="polite">{etiqueta}</p>
        <p className="w-full max-w-md min-h-[4.5rem] text-center text-[15px] leading-6 text-gray-500 line-clamp-3 break-words">
          {estado === 'escuchando' || estado === 'error' ? transcripcion : ''}
        </p>
        <button type="button" onClick={onTerminar} aria-label={terminar} className="mt-auto w-16 h-16 rounded-full bg-gray-900 text-white flex items-center justify-center shadow-lg hover:bg-gray-800 active:scale-95 transition focus:outline-none focus:ring-4 focus:ring-purple-200">
          <span className="block w-5 h-5 rounded-[5px] bg-white" aria-hidden="true" />
        </button>
      </section>
    </div>
  )
}
