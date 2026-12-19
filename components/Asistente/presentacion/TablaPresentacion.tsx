'use client'
// components/Asistente/presentacion/TablaPresentacion.tsx
//
// Renderizador del tipo 'tabla' (MPI): tabla real y accesible (encabezados
// con alcance, orden anunciado con aria-sort), desplazamiento horizontal en
// pantallas pequeñas con la primera columna fija. Los botones de orden
// miden al menos 44 × 44 px (márgenes negativos: la fila sigue compacta). Ordenar es estado local de
// la vista: nunca modifica los datos (congelados) ni llama al servidor. Una
// celda sin dato se muestra «—», nunca un valor aproximado.

import { useMemo, useState } from 'react'
import { COLOR_NIVEL_CANONICO, ETIQUETA_NIVEL_CANONICO, ORDEN_NIVELES_CANONICOS, type NivelTextoCanonico } from '@/lib/seguimiento/conversionCalificacion'
import type { CeldaTabla, ColumnaTabla } from '@/lib/presentacion/contrato'
import type { PropsRenderizador } from './registroRenderizadores'

type Orden = { columna: number; direccion: 'asc' | 'desc' } | null

const numero = new Intl.NumberFormat('es-MX', { maximumFractionDigits: 2 })
function formatoFecha(iso: string) {
  const [a, m, d] = iso.split('-').map(Number)
  return new Date(a, m - 1, d).toLocaleDateString('es-MX', { day: 'numeric', month: 'short', year: 'numeric' })
}

function Celda({ valor, columna }: { valor: CeldaTabla; columna: ColumnaTabla }) {
  if (valor === null) return <span className="text-(--mpi-texto-suave)" aria-label="Sin dato">—</span>
  switch (columna.tipo) {
    case 'numero': return <>{numero.format(valor as number)}</>
    case 'porcentaje': return <>{numero.format(valor as number)} %</>
    case 'fecha': return <>{formatoFecha(valor as string)}</>
    case 'nivel': return <span className={`inline-block rounded-full px-2 py-0.5 text-[11px] font-medium ${COLOR_NIVEL_CANONICO[valor as NivelTextoCanonico]}`}>{ETIQUETA_NIVEL_CANONICO[valor as NivelTextoCanonico]}</span>
    default: return <>{valor}</>
  }
}

// Comparación por tipo de columna; «sin dato» siempre al final.
function comparar(a: CeldaTabla, b: CeldaTabla, columna: ColumnaTabla): number {
  if (a === null || b === null) return a === b ? 0 : a === null ? 1 : -1
  if (columna.tipo === 'numero' || columna.tipo === 'porcentaje') return (a as number) - (b as number)
  if (columna.tipo === 'nivel') return ORDEN_NIVELES_CANONICOS.indexOf(a as NivelTextoCanonico) - ORDEN_NIVELES_CANONICOS.indexOf(b as NivelTextoCanonico)
  return String(a).localeCompare(String(b), 'es-MX', { numeric: true, sensitivity: 'base' })
}

const alineada = (c: ColumnaTabla) => (c.tipo === 'numero' || c.tipo === 'porcentaje' ? 'text-right tabular-nums' : 'text-left')

export default function TablaPresentacion({ presentacion }: PropsRenderizador<'tabla'>) {
  const { columnas, filas } = presentacion.datos
  const vista = presentacion.vista ?? {}
  const ordenable = vista.ordenable !== false && filas.length > 1
  const [orden, setOrden] = useState<Orden>(() => {
    const i = vista.orden ? columnas.findIndex((c) => c.clave === vista.orden!.columna) : -1
    return i === -1 ? null : { columna: i, direccion: vista.orden!.direccion }
  })
  const visibles = useMemo(() => {
    if (!orden) return filas
    const signo = orden.direccion === 'asc' ? 1 : -1
    return [...filas].sort((x, y) => {
      const a = x.celdas[orden.columna], b = y.celdas[orden.columna]
      if (a === null || b === null) return comparar(a, b, columnas[orden.columna])
      return signo * comparar(a, b, columnas[orden.columna])
    })
  }, [filas, columnas, orden])
  const relleno = vista.densidad === 'compacta' ? 'px-2 py-1' : 'px-2.5 py-1.5'

  if (!filas.length) return <p className="text-xs text-(--mpi-texto-suave)">Sin registros para mostrar.</p>
  return (
    <div className="-mx-3 overflow-x-auto overscroll-x-contain" tabIndex={0} role="region" aria-label={`Tabla: ${presentacion.contenido.titulo}`}>
      <table className="w-full min-w-max border-collapse text-[12px] leading-snug">
        <caption className="sr-only">{presentacion.contenido.titulo}</caption>
        <thead>
          <tr className="border-b border-(--mpi-borde) text-(--mpi-texto-suave)">
            {columnas.map((c, i) => {
              const activa = orden?.columna === i
              const sentido = activa ? (orden!.direccion === 'asc' ? 'ascending' : 'descending') : 'none'
              return (
                <th key={c.clave} scope="col" aria-sort={ordenable ? sentido : undefined}
                  className={`${relleno} font-semibold whitespace-nowrap ${alineada(c)} ${i === 0 ? 'sticky left-0 z-10 bg-(--mpi-superficie) pl-3' : ''}`}>
                  {ordenable ? (
                    <button type="button" onClick={() => setOrden(activa && orden!.direccion === 'asc' ? { columna: i, direccion: 'desc' } : activa ? null : { columna: i, direccion: 'asc' })}
                      className="-my-3 inline-flex min-h-11 min-w-11 items-center gap-1 rounded hover:text-(--mpi-texto) focus-visible:outline-2 focus-visible:outline-(--mpi-acento)">
                      {c.etiqueta}
                      <span aria-hidden="true" className={activa ? 'text-(--mpi-acento)' : 'opacity-30'}>{activa && orden!.direccion === 'desc' ? '↓' : '↑'}</span>
                    </button>
                  ) : c.etiqueta}
                </th>
              )
            })}
          </tr>
        </thead>
        <tbody>
          {visibles.map((f) => (
            <tr key={f.clave} className="border-b border-(--mpi-borde) bg-(--mpi-superficie) last:border-b-0 even:bg-(--mpi-superficie-suave)">
              {f.celdas.map((v, i) => i === 0 ? (
                <th key={columnas[i].clave} scope="row" className={`${relleno} sticky left-0 bg-inherit pl-3 font-medium whitespace-nowrap ${alineada(columnas[i])}`}>
                  <Celda valor={v} columna={columnas[i]} />
                </th>
              ) : (
                <td key={columnas[i].clave} className={`${relleno} whitespace-nowrap ${alineada(columnas[i])}`}>
                  <Celda valor={v} columna={columnas[i]} />
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  )
}
