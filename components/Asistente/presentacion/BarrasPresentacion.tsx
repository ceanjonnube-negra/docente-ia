'use client'
// components/Asistente/presentacion/BarrasPresentacion.tsx
//
// Renderizador del tipo 'barras' (MPI): cantidades por categoría en barras
// horizontales (legibles con nombres largos en pantallas pequeñas). Con una
// sola categoría se dibuja como proporción (un día del grupo). La leyenda
// muestra u oculta series y cada fila se toca para ver su detalle: estado
// local que nunca modifica los datos ni llama al servidor. Un valor null es
// «Sin registro», nunca una barra de cero.

import { useState } from 'react'
import type { CategoriaBarras, SerieBarras } from '@/lib/presentacion/contrato'
import { BotonLeyenda, BotonVerTodos, COLOR_TONO, Indicadores, Notas, numero, SinRegistro } from './comunes'
import type { PropsRenderizador } from './registroRenderizadores'

const sinDato = (c: CategoriaBarras) => c.valores.every((v) => v === null)

// Lectura accesible de una categoría (lector de pantalla).
function detalle(c: CategoriaBarras, series: SerieBarras[]): string {
  if (sinDato(c)) return `${c.etiqueta}: sin registro${c.nota ? ` (${c.nota})` : ''}`
  return `${c.etiqueta}: ${series.map((s, i) => `${numero.format(c.valores[i] ?? 0)} ${s.etiqueta.toLowerCase()}`).join(', ')}${c.nota ? ` (${c.nota})` : ''}`
}

function Proporcion({ categoria, series, ocultas, alternar }: { categoria: CategoriaBarras; series: SerieBarras[]; ocultas: Set<string>; alternar: (clave: string) => void }) {
  const total = series.reduce((s, x, i) => s + (ocultas.has(x.clave) ? 0 : categoria.valores[i] ?? 0), 0)
  return (
    <div>
      <div className="flex h-4 overflow-hidden rounded-full bg-(--mpi-superficie-suave)" role="img" aria-label={detalle(categoria, series)}>
        {series.map((s, i) => {
          const v = ocultas.has(s.clave) ? 0 : categoria.valores[i] ?? 0
          return v > 0 && total > 0 ? <span key={s.clave} className={`${COLOR_TONO[s.tono]} transition-[width] duration-300`} style={{ width: `${(v / total) * 100}%` }} /> : null
        })}
      </div>
      <div className="mt-2 flex flex-wrap gap-1.5">
        {series.map((s, i) => (
          <BotonLeyenda key={s.clave} activo={!ocultas.has(s.clave)} color={COLOR_TONO[s.tono]} etiqueta={s.etiqueta} valor={numero.format(categoria.valores[i] ?? 0)} onClick={() => alternar(s.clave)} />
        ))}
      </div>
    </div>
  )
}

export default function BarrasPresentacion({ presentacion }: PropsRenderizador<'barras'>) {
  const { series, categorias, indicadores, notas } = presentacion.datos
  const vista = presentacion.vista ?? {}
  const [ocultas, setOcultas] = useState<Set<string>>(() => new Set())
  const [seleccionada, setSeleccionada] = useState<string | null>(null)
  const [todas, setTodas] = useState(false)
  // Siempre queda al menos una serie visible.
  const alternar = (clave: string) => setOcultas((prev) => {
    const sig = new Set(prev)
    if (sig.has(clave)) sig.delete(clave)
    else if (series.length - sig.size > 1) sig.add(clave)
    return sig
  })
  const suma = (c: CategoriaBarras) => series.reduce((s, x, i) => s + (ocultas.has(x.clave) ? 0 : c.valores[i] ?? 0), 0)
  const maximo = Math.max(1, ...categorias.filter((c) => !sinDato(c)).map(suma))
  const visibles = todas ? categorias : categorias.slice(0, vista.visibles ?? categorias.length)

  return (
    <div>
      <Indicadores indicadores={indicadores} />
      {categorias.length === 1 ? (
        <Proporcion categoria={categorias[0]} series={series} ocultas={ocultas} alternar={alternar} />
      ) : (
        <>
          {series.length > 1 && (
            <div className="mb-2 flex flex-wrap gap-1.5" role="group" aria-label="Series visibles">
              {series.map((s) => <BotonLeyenda key={s.clave} activo={!ocultas.has(s.clave)} color={COLOR_TONO[s.tono]} etiqueta={s.etiqueta} onClick={() => alternar(s.clave)} />)}
            </div>
          )}
          <ul className="space-y-0.5">
            {visibles.map((c) => {
              const abierta = seleccionada === c.clave
              const total = suma(c)
              return (
                <li key={c.clave}>
                  <button type="button" aria-expanded={abierta} onClick={() => setSeleccionada(abierta ? null : c.clave)} aria-label={detalle(c, series)}
                    className={`grid min-h-11 w-full grid-cols-[minmax(0,38%)_1fr_auto] items-center gap-2 rounded-lg px-1.5 text-left transition hover:bg-(--mpi-superficie-suave) focus-visible:outline-2 focus-visible:outline-(--mpi-acento) ${abierta ? 'bg-(--mpi-superficie-suave)' : ''}`}>
                    <span className="truncate text-[12px]">{c.etiqueta}</span>
                    {sinDato(c) ? <span className="col-span-2 justify-self-end"><SinRegistro /></span> : (
                      <>
                        <span className="flex h-2.5 overflow-hidden rounded-full bg-(--mpi-superficie-suave)" aria-hidden="true">
                          {series.map((s, i) => {
                            const v = ocultas.has(s.clave) ? 0 : c.valores[i] ?? 0
                            return v > 0 ? <span key={s.clave} className={`${COLOR_TONO[s.tono]} transition-[width] duration-300`} style={{ width: `${(v / maximo) * 100}%` }} /> : null
                          })}
                        </span>
                        <span className="min-w-6 text-right text-[12px] font-semibold tabular-nums">{numero.format(total)}</span>
                      </>
                    )}
                  </button>
                  {abierta && (
                    <p className="px-1.5 pb-1.5 text-[11px] text-(--mpi-texto-suave)" aria-live="polite">
                      {sinDato(c) ? (c.nota ?? 'Sin registro en el periodo') : `${series.map((s, i) => `${numero.format(c.valores[i] ?? 0)} ${s.etiqueta.toLowerCase()}`).join(' · ')}${c.nota ? ` · ${c.nota}` : ''}`}
                    </p>
                  )}
                </li>
              )
            })}
          </ul>
          <BotonVerTodos abierto={todas} total={categorias.length} visibles={vista.visibles ?? categorias.length} onClick={() => setTodas((t) => !t)} />
        </>
      )}
      <Notas notas={notas} />
    </div>
  )
}
