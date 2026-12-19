'use client'
// components/Asistente/presentacion/comunes.tsx
//
// Piezas compartidas por los renderizadores del MPI: indicadores destacados,
// notas de criterio y cobertura, colores semánticos y formato de cifras.
// Mismos tokens de tema (.mpi) y colores de nivel que el resto de la app.

import type { Indicador, TonoSerie } from '@/lib/presentacion/contrato'

export const numero = new Intl.NumberFormat('es-MX', { maximumFractionDigits: 1 })

// Colores de series (tonos cerrados del contrato), legibles en claro y oscuro.
export const COLOR_TONO: Record<TonoSerie, string> = {
  presente: 'bg-teal-500',
  retardo: 'bg-amber-400',
  falta: 'bg-red-500',
  justificada: 'bg-sky-400',
  sin_registro: 'bg-gray-300',
  neutro: 'bg-violet-500',
}

export function valorIndicador(i: Indicador): string {
  if (i.valor === null) return '—'
  return i.formato === 'porcentaje' ? `${numero.format(i.valor)} %` : numero.format(i.valor)
}

export function Indicadores({ indicadores }: { indicadores?: Indicador[] }) {
  if (!indicadores?.length) return null
  return (
    <dl className={`mb-3 grid gap-2 ${indicadores.length === 1 ? 'grid-cols-1' : indicadores.length === 3 ? 'grid-cols-3' : 'grid-cols-2 sm:grid-cols-4'}`}>
      {indicadores.map((i) => (
        <div key={i.clave} className="min-w-0 rounded-lg bg-(--mpi-superficie-suave) px-2.5 py-2">
          <dt className="truncate text-[11px] text-(--mpi-texto-suave)">{i.etiqueta}</dt>
          <dd className="text-lg font-semibold leading-tight tabular-nums" aria-label={i.valor === null ? 'Sin dato' : undefined}>{valorIndicador(i)}</dd>
          {i.detalle && <dd className="mt-0.5 text-[10px] leading-snug text-(--mpi-texto-suave)">{i.detalle}</dd>}
        </div>
      ))}
    </dl>
  )
}

export function Notas({ notas }: { notas?: string[] }) {
  if (!notas?.length) return null
  return (
    <ul className="mt-3 space-y-1 border-t border-(--mpi-borde) pt-2 text-[11px] leading-snug text-(--mpi-texto-suave)">
      {notas.map((n) => <li key={n} className="flex gap-1.5"><span aria-hidden="true">ⓘ</span><span>{n}</span></li>)}
    </ul>
  )
}

// Botón de la leyenda: selecciona o filtra localmente (44 px de alto).
export function BotonLeyenda({ activo, color, etiqueta, valor, onClick, atenuado = false }: { activo: boolean; color: string; etiqueta: string; valor?: string; onClick: () => void; atenuado?: boolean }) {
  return (
    <button type="button" aria-pressed={activo} onClick={onClick}
      className={`inline-flex min-h-11 items-center gap-1.5 rounded-full border px-2.5 text-[11px] transition focus-visible:outline-2 focus-visible:outline-(--mpi-acento) ${activo ? 'border-(--mpi-acento) bg-(--mpi-acento-suave) text-(--mpi-texto)' : 'border-(--mpi-borde) text-(--mpi-texto-suave)'} ${atenuado ? 'opacity-45' : ''}`}>
      <span aria-hidden="true" className={`h-2.5 w-2.5 shrink-0 rounded-full ${color}`} />
      <span>{etiqueta}</span>
      {valor && <span className="font-semibold tabular-nums text-(--mpi-texto)">{valor}</span>}
    </button>
  )
}

// «Ver todos» / «Ver menos»: estado local de la vista.
export function BotonVerTodos({ abierto, total, visibles, onClick }: { abierto: boolean; total: number; visibles: number; onClick: () => void }) {
  if (total <= visibles) return null
  return (
    <button type="button" onClick={onClick} aria-expanded={abierto}
      className="mt-1 inline-flex min-h-11 w-full items-center justify-center rounded-lg text-[12px] font-semibold text-(--mpi-acento) hover:bg-(--mpi-acento-suave) focus-visible:outline-2 focus-visible:outline-(--mpi-acento)">
      {abierto ? 'Ver menos' : `Ver todos (${total})`}
    </button>
  )
}

export const SinRegistro = () => <span className="rounded-full bg-(--mpi-superficie-suave) px-2 py-0.5 text-[10px] font-medium text-(--mpi-texto-suave)">Sin registro</span>
