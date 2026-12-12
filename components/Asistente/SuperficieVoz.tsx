'use client'

// Superficie de la conversación por voz dentro del mismo AsistentePanel.
// Ampliada: una presencia en la parte baja del Chat (degradado atmosférico,
// la conversación sigue visible arriba) con el orbe, el estado, la
// transcripción en vivo y dos controles discretos. Minimizada: una cápsula
// en el lugar del compositor. Solo presenta el estado de la sesión de voz
// (AsistenteService); nunca genera contenido ni habla por su cuenta: la
// respuesta sigue viniendo únicamente del Chat.
//
// El orbe son capas fijas (aura, halos, ondas, órbita, núcleo con luces
// internas, profundidad y brillo) que siempre están montadas: cambiar de
// estado solo cambia opacidades y escalas con transición, por eso no hay
// saltos entre Escuchando, Pensando y Hablando. Todo se anima con transform
// y opacity (ver app/globals.css).

import { memo, useEffect, useRef, useState } from 'react'

export type EstadoSuperficieVoz = 'conectando' | 'escuchando' | 'pensando' | 'hablando' | 'error'
export type NivelesAudioVoz = { entrada: number | null; salida: number | null } | null

const ETIQUETAS: Record<EstadoSuperficieVoz, string> = {
  conectando: 'Conectando',
  escuchando: 'Te escucho',
  pensando: 'Pensando',
  hablando: 'Hablando',
  error: 'Hubo un problema con la voz',
}
const AYUDA_ERROR = 'Puedes seguir hablando.'

// Precedencia: Hablando (reproducción) > Pensando (procesamiento en curso,
// aunque el micrófono siga escuchando) > Te escucho (captura).
export function estadoSuperficieVoz(a: { estadoMotor: string; modoVoz: boolean; estadoEscucha: 'escuchando' | 'pensando' | 'hablando' | null; procesamientoVoz?: 'ninguno' | 'respondiendo' | 'documento' }): EstadoSuperficieVoz {
  if (!a.modoVoz) return 'conectando'
  if (a.estadoMotor === 'error') return 'error'
  if (a.estadoEscucha === 'hablando') return 'hablando'
  if (a.procesamientoVoz && a.procesamientoVoz !== 'ninguno') return 'pensando'
  return a.estadoEscucha ?? 'escuchando'
}
// Pensando de una operación documental: el mismo orbe, con su etiqueta.
const ETIQUETA_DOCUMENTO = 'Preparando el documento'

// Si el navegador reporta el nivel de audio de WebRTC (getStats), el orbe
// reacciona a la voz del docente al escuchar y a la reproducción al hablar.
// Escribe una variable CSS directamente en el elemento (sin re-render de
// React). Si tras ~2 s no llega ningún dato, deja de preguntar y queda solo
// la animación por estado.
const INTERVALO_NIVEL_MS = 100
const LECTURAS_SIN_DATO_MAX = 20

function useNivelAudio(ref: React.RefObject<HTMLDivElement | null>, estado: EstadoSuperficieVoz, leerNivel?: () => Promise<NivelesAudioVoz>) {
  useEffect(() => {
    const el = ref.current
    if (!el || !leerNivel || (estado !== 'escuchando' && estado !== 'hablando')) return
    if (window.matchMedia?.('(prefers-reduced-motion: reduce)').matches) return
    let vivo = true
    let temporizador: ReturnType<typeof setTimeout> | undefined
    let sinDato = 0
    let suavizado = 0
    const leer = async () => {
      const niveles = await leerNivel().catch(() => null)
      if (!vivo) return
      const valor = estado === 'hablando' ? niveles?.salida : niveles?.entrada
      if (typeof valor !== 'number') {
        if (++sinDato >= LECTURAS_SIN_DATO_MAX) return
      } else {
        sinDato = 0
        const objetivo = Math.min(1, Math.sqrt(valor) * 1.6)
        suavizado += (objetivo - suavizado) * (objetivo > suavizado ? 0.5 : 0.2)
        el.style.setProperty('--voz-nivel', suavizado.toFixed(3))
      }
      temporizador = setTimeout(leer, INTERVALO_NIVEL_MS)
    }
    void leer()
    return () => {
      vivo = false
      clearTimeout(temporizador)
      el.style.setProperty('--voz-nivel', '0')
    }
  }, [ref, estado, leerNivel])
}

const Orbe = memo(function Orbe({ estado, tamano, leerNivel }: { estado: EstadoSuperficieVoz; tamano: 'grande' | 'mini'; leerNivel?: () => Promise<NivelesAudioVoz> }) {
  const ref = useRef<HTMLDivElement>(null)
  useNivelAudio(ref, estado, leerNivel)
  return (
    <div ref={ref} className={`voz-orbe voz-orbe-${tamano} voz-${estado}`} aria-hidden="true">
      <span className="voz-aura" />
      <span className="voz-halos"><span className="voz-halo" /><span className="voz-halo voz-halo-2" /></span>
      <span className="voz-ondas"><span className="voz-onda" /><span className="voz-onda voz-onda-2" /></span>
      <span className="voz-orbita" />
      <span className="voz-reactivo">
        <span className="voz-cuerpo">
          <span className="voz-pulso" />
          <span className="voz-nucleo">
            <span className="voz-luz" />
            <span className="voz-luz-rapida" />
            <span className="voz-profundidad" />
            <span className="voz-gris" />
            <span className="voz-brillo" />
          </span>
        </span>
      </span>
    </div>
  )
})

// Transcripción en vivo: aparece y desaparece con un fundido; al confirmarse
// el turno conserva el último texto mientras se desvanece.
const Transcripcion = memo(function Transcripcion({ texto, visible }: { texto: string; visible: boolean }) {
  const [ultimo, setUltimo] = useState(texto)
  if (texto && texto !== ultimo) setUltimo(texto)
  const mostrar = visible && !!texto
  return (
    <p className={`voz-transcripcion ${mostrar ? 'voz-visible' : ''} w-full max-w-sm min-h-[3rem] text-center text-[15px] leading-6 text-gray-500 line-clamp-2 break-words`}>
      {mostrar ? texto : ultimo}
    </p>
  )
})

function IconoDetener() {
  return <span className="block w-3.5 h-3.5 rounded-[4px] bg-current" aria-hidden="true" />
}

export default function SuperficieVoz({ estado, documento, transcripcion, minimizada, onMinimizar, onExpandir, onTerminar, leerNivel }: {
  estado: EstadoSuperficieVoz
  // Hay una operación documental en curso (coordinador de operaciones).
  documento?: boolean
  transcripcion: string
  minimizada: boolean
  onMinimizar: () => void
  onExpandir: () => void
  onTerminar: () => void
  leerNivel?: () => Promise<NivelesAudioVoz>
}) {
  const etiqueta = estado === 'pensando' && documento ? ETIQUETA_DOCUMENTO : ETIQUETAS[estado]
  const terminar = estado === 'conectando' ? 'Cancelar conexión de voz' : 'Terminar conversación por voz'

  if (minimizada) {
    return (
      <div className="voz-entra w-full max-w-md mx-auto flex items-center gap-2 pl-1.5 pr-1.5 py-1.5 rounded-full bg-white border border-violet-100 shadow-[0_6px_24px_rgba(76,29,149,0.10)]" style={{ marginBottom: 'env(safe-area-inset-bottom)' }}>
        <button type="button" onClick={onExpandir} aria-label="Ampliar conversación por voz" className="flex flex-1 items-center gap-3 min-w-0 min-h-[44px] pl-1 text-left rounded-full focus:outline-none focus-visible:ring-2 focus-visible:ring-violet-300">
          <Orbe estado={estado} tamano="mini" leerNivel={leerNivel} />
          <span key={estado} className={`voz-entra text-sm font-medium truncate ${estado === 'error' ? 'text-red-700' : 'text-gray-700'}`} aria-live="polite">{etiqueta}</span>
        </button>
        <button type="button" onClick={onTerminar} aria-label={terminar} title="Terminar" className="flex-shrink-0 w-11 h-11 rounded-full bg-gray-100 text-gray-800 flex items-center justify-center hover:bg-gray-200 focus:outline-none focus-visible:ring-2 focus-visible:ring-violet-300">
          <IconoDetener />
        </button>
      </div>
    )
  }

  return (
    <div className="absolute inset-0 z-20 flex flex-col justify-end pointer-events-none">
      <section
        aria-label="Conversación por voz"
        className="voz-superficie voz-sube pointer-events-auto flex flex-col items-center px-5 pt-12"
        style={{ paddingBottom: 'max(1rem, env(safe-area-inset-bottom))' }}
      >
        <Orbe estado={estado} tamano="grande" leerNivel={leerNivel} />
        <div className="mt-6 w-full max-w-sm grid grid-cols-[44px_1fr_44px] items-center gap-3">
          <button type="button" onClick={onMinimizar} aria-label="Minimizar conversación por voz" title="Minimizar" className="w-11 h-11 rounded-full flex items-center justify-center text-gray-500 bg-white/70 border border-gray-200/80 hover:text-gray-700 hover:bg-white focus:outline-none focus-visible:ring-2 focus-visible:ring-violet-300">
            <svg viewBox="0 0 20 20" className="w-5 h-5" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M5 8l5 5 5-5" /></svg>
          </button>
          <p key={estado} className={`voz-entra text-center text-base font-medium tracking-tight ${estado === 'error' ? 'text-red-700' : 'text-gray-800'}`} aria-live="polite">{etiqueta}</p>
          <button type="button" onClick={onTerminar} aria-label={terminar} title="Terminar" className="w-11 h-11 rounded-full flex items-center justify-center text-gray-800 bg-white border border-gray-200 shadow-sm hover:bg-gray-50 active:scale-95 transition-transform focus:outline-none focus-visible:ring-2 focus-visible:ring-violet-300">
            <IconoDetener />
          </button>
        </div>
        <div className="mt-2 w-full flex justify-center">
          <Transcripcion texto={estado === 'error' ? (transcripcion || AYUDA_ERROR) : transcripcion} visible={estado === 'escuchando' || estado === 'error' || (estado === 'pensando' && !!transcripcion)} />
        </div>
      </section>
    </div>
  )
}
