// components/Asistente/FuentesVerificadas.tsx
//
// Presentación común de fuentes externas verificadas en todo el Chat IA: un
// enlace clicable en azul, con título descriptivo e icono de enlace externo,
// que abre el documento oficial exacto en otra pestaña sin perder la
// conversación. Solo recibe enlaces verificados por el servidor (metadata de
// la memoria normativa o resultados oficiales confirmados de la búsqueda);
// nunca URLs escritas por el modelo. Se conservan con el mensaje
// (fuentesConfirmadas), así que siguen al recargar.

import type { ReactNode } from 'react'
import { fuentesConEnlace, type FuenteConfirmada } from '@/lib/asistente/fuentesConfirmadas'

export function IconoEnlaceExterno() {
  return (
    <svg aria-hidden="true" viewBox="0 0 20 20" fill="currentColor" className="inline-block h-3.5 w-3.5 shrink-0 align-[-2px]">
      <path d="M11 3a1 1 0 1 0 0 2h2.59l-6.3 6.29a1 1 0 1 0 1.42 1.42L15 6.41V9a1 1 0 1 0 2 0V4a1 1 0 0 0-1-1h-5Z" />
      <path d="M5 5a2 2 0 0 0-2 2v8a2 2 0 0 0 2 2h8a2 2 0 0 0 2-2v-3a1 1 0 1 0-2 0v3H5V7h3a1 1 0 0 0 0-2H5Z" />
    </svg>
  )
}

// Enlace externo con el estilo común (también lo usa el Markdown del Chat).
export function EnlaceExterno({ href, children, titulo }: { href: string; children: ReactNode; titulo?: string }) {
  return (
    <a href={href} target="_blank" rel="noopener noreferrer" title={titulo}
      className="inline-flex items-baseline gap-1 font-medium text-blue-600 underline decoration-blue-300 underline-offset-2 hover:text-blue-700 active:text-blue-800 break-words">
      <span>{children}</span>
      <IconoEnlaceExterno />
      <span className="sr-only"> (se abre en otra pestaña)</span>
    </a>
  )
}

export function FuentesVerificadas({ fuentes }: { fuentes: FuenteConfirmada[] | undefined }) {
  const enlaces = fuentesConEnlace(fuentes)
  if (!enlaces.length) return null
  return (
    <div className="mt-3 border-t border-gray-100 pt-2 text-xs text-gray-600">
      <p className="mb-1 font-semibold text-gray-700">{enlaces.length === 1 ? 'Fuente oficial' : 'Fuentes oficiales'}</p>
      <ul className="space-y-1">
        {enlaces.map((e) => <li key={e.url}><EnlaceExterno href={e.url} titulo={e.titulo}>{e.titulo}</EnlaceExterno></li>)}
      </ul>
    </div>
  )
}
