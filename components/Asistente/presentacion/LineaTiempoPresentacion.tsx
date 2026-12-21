'use client'
// components/Asistente/presentacion/LineaTiempoPresentacion.tsx
//
// Renderizador del tipo 'linea_tiempo' (MPI-1D): línea vertical con las
// etapas en el orden del contrato (se adapta a cualquier ancho sin
// desplazamiento horizontal). Cada etapa con detalle es un botón de 44 px que
// lo despliega; «Ver todo» los abre a la vez. Estado local de la vista.

import { useState } from 'react'
import type { PropsRenderizador } from './registroRenderizadores'

export default function LineaTiempoPresentacion({ presentacion }: PropsRenderizador<'linea_tiempo'>) {
  const { eventos } = presentacion.datos
  const [abiertos, setAbiertos] = useState<Set<string>>(() => new Set())
  const conDetalle = eventos.filter((e) => e.detalle).map((e) => e.clave)
  const todos = conDetalle.length > 0 && conDetalle.every((c) => abiertos.has(c))
  const alternar = (clave: string) => setAbiertos((a) => {
    const n = new Set(a)
    if (n.has(clave)) n.delete(clave)
    else n.add(clave)
    return n
  })
  return (
    <div>
      <ol className="relative ml-2 border-l-2 border-(--mpi-borde)" aria-label={`Línea del tiempo: ${presentacion.contenido.titulo}`}>
        {eventos.map((e, i) => {
          const abierto = abiertos.has(e.clave)
          const contenido = (
            <>
              <span className="inline-block rounded-full bg-(--mpi-acento-suave) px-2 py-0.5 text-[10px] font-semibold text-(--mpi-acento)">{e.marca}</span>
              <span className="mt-0.5 flex items-start justify-between gap-2">
                <span className="min-w-0 text-[13px] font-semibold leading-snug break-words text-(--mpi-texto)">{e.titulo}</span>
                {e.detalle && <span aria-hidden="true" className={`mt-0.5 shrink-0 text-[10px] text-(--mpi-texto-suave) transition-transform ${abierto ? 'rotate-180' : ''}`}>▾</span>}
              </span>
            </>
          )
          return (
            <li key={e.clave} className={`relative pl-5 ${i < eventos.length - 1 ? 'pb-3' : ''}`}>
              <span aria-hidden="true" className={`absolute top-2.5 -left-[7px] h-3 w-3 rounded-full border-2 border-(--mpi-superficie) ${abierto ? 'bg-(--mpi-acento) ring-2 ring-(--mpi-acento-suave)' : 'bg-(--mpi-acento)'}`} />
              {e.detalle ? (
                <button type="button" onClick={() => alternar(e.clave)} aria-expanded={abierto}
                  className="block min-h-11 w-full rounded-lg px-2 py-1.5 text-left transition hover:bg-(--mpi-superficie-suave) focus-visible:outline-2 focus-visible:outline-(--mpi-acento)">
                  {contenido}
                </button>
              ) : <div className="px-2 py-1.5">{contenido}</div>}
              {abierto && e.detalle && <p className="mx-2 mt-1 rounded-lg bg-(--mpi-superficie-suave) px-3 py-2 text-[12px] leading-snug text-(--mpi-texto)">{e.detalle}</p>}
            </li>
          )
        })}
      </ol>
      {conDetalle.length > 1 && (
        <button type="button" onClick={() => setAbiertos(todos ? new Set() : new Set(conDetalle))} aria-expanded={todos}
          className="mt-1 inline-flex min-h-11 w-full items-center justify-center rounded-lg text-[12px] font-semibold text-(--mpi-acento) hover:bg-(--mpi-acento-suave) focus-visible:outline-2 focus-visible:outline-(--mpi-acento)">
          {todos ? 'Ocultar detalles' : 'Ver todos los detalles'}
        </button>
      )}
    </div>
  )
}
