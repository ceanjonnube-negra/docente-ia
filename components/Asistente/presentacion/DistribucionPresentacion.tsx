'use client'
// components/Asistente/presentacion/DistribucionPresentacion.tsx
//
// Renderizador del tipo 'distribucion' (MPI): niveles canónicos confirmados
// con los mismos colores y etiquetas que Evaluación y la ficha del alumno
// (DistribucionNiveles). Arriba, la distribución de todo lo incluido; tocar
// un nivel de la leyenda filtra las filas que lo tienen (solo entre los datos
// incluidos en la presentación) y tocar una fila muestra su desglose. Una
// fila sin registro nunca se dibuja como cero. Todo es estado local.

import { useState } from 'react'
import { BARRA_NIVEL } from '@/components/ui/DistribucionNiveles'
import { ETIQUETA_NIVEL_CANONICO, ORDEN_NIVELES_CANONICOS, type NivelTextoCanonico } from '@/lib/seguimiento/conversionCalificacion'
import type { ConteoNiveles, FilaDistribucion } from '@/lib/presentacion/contrato'
import { BotonLeyenda, BotonVerTodos, Indicadores, Notas, numero, SinRegistro } from './comunes'
import type { PropsRenderizador } from './registroRenderizadores'

const totalDe = (c: ConteoNiveles) => ORDEN_NIVELES_CANONICOS.reduce((s, n) => s + c[n], 0)
const desglose = (c: ConteoNiveles) => ORDEN_NIVELES_CANONICOS.filter((n) => c[n] > 0).map((n) => `${numero.format(c[n])} ${ETIQUETA_NIVEL_CANONICO[n]}`).join(' · ')

function Barra({ conteos, alta = false, resaltado }: { conteos: ConteoNiveles; alta?: boolean; resaltado: NivelTextoCanonico | null }) {
  const total = totalDe(conteos)
  return (
    <span className={`flex overflow-hidden rounded-full bg-(--mpi-superficie-suave) ${alta ? 'h-3.5' : 'h-2.5'}`} aria-hidden="true">
      {total > 0 && ORDEN_NIVELES_CANONICOS.filter((n) => conteos[n] > 0).map((n) => (
        <span key={n} className={`${BARRA_NIVEL[n]} transition-[width,opacity] duration-300 ${resaltado && resaltado !== n ? 'opacity-25' : ''}`} style={{ width: `${(conteos[n] / total) * 100}%` }} />
      ))}
    </span>
  )
}

export default function DistribucionPresentacion({ presentacion }: PropsRenderizador<'distribucion'>) {
  const { dimension, unidad, filas, total, indicadores, notas } = presentacion.datos
  const vista = presentacion.vista ?? {}
  const [nivel, setNivel] = useState<NivelTextoCanonico | null>(null)
  const [seleccionada, setSeleccionada] = useState<string | null>(null)
  const [todas, setTodas] = useState(false)
  // Filtro local: solo filas incluidas que tienen el nivel elegido, de más a menos.
  const filtradas: FilaDistribucion[] = nivel ? filas.filter((f) => f.conteos && f.conteos[nivel] > 0).sort((a, b) => b.conteos![nivel] - a.conteos![nivel]) : filas
  const limite = nivel ? filtradas.length : vista.visibles ?? filas.length
  const visibles = todas ? filtradas : filtradas.slice(0, limite)
  const base = total ?? null

  return (
    <div>
      <Indicadores indicadores={indicadores} />
      {base && totalDe(base) > 0 && (
        <div className="mb-3">
          <div className="mb-1.5 flex items-baseline justify-between text-[11px] text-(--mpi-texto-suave)">
            <span>Todos los {unidad} incluidos</span>
            <span className="font-semibold tabular-nums text-(--mpi-texto)">{numero.format(totalDe(base))}</span>
          </div>
          <div role="img" aria-label={`Distribución total: ${desglose(base)}`}><Barra conteos={base} alta resaltado={nivel} /></div>
          <div className="mt-2 flex flex-wrap gap-1.5" role="group" aria-label="Filtrar por nivel">
            {ORDEN_NIVELES_CANONICOS.filter((n) => base[n] > 0).map((n) => (
              <BotonLeyenda key={n} activo={nivel === n} atenuado={!!nivel && nivel !== n} color={BARRA_NIVEL[n]} etiqueta={ETIQUETA_NIVEL_CANONICO[n]} valor={numero.format(base[n])} onClick={() => { setNivel(nivel === n ? null : n); setSeleccionada(null) }} />
            ))}
          </div>
        </div>
      )}
      <p className="mb-1 text-[11px] font-semibold uppercase tracking-wide text-(--mpi-texto-suave)">
        {nivel ? `${dimension === 'Alumno' ? 'Alumnos' : 'Proyectos'} con ${ETIQUETA_NIVEL_CANONICO[nivel]} (${filtradas.length})` : `Por ${dimension.toLowerCase()}`}
      </p>
      {nivel && !filtradas.length && <p className="py-2 text-[12px] text-(--mpi-texto-suave)">Ninguna fila incluida tiene ese nivel.</p>}
      <ul className="space-y-0.5">
        {visibles.map((f) => {
          const abierta = seleccionada === f.clave
          const etiquetaAccesible = f.conteos ? `${f.etiqueta}: ${desglose(f.conteos) || 'sin indicadores'}${f.detalle ? ` (${f.detalle})` : ''}` : `${f.etiqueta}: sin registro${f.detalle ? ` (${f.detalle})` : ''}`
          return (
            <li key={f.clave}>
              <button type="button" aria-expanded={abierta} aria-label={etiquetaAccesible} onClick={() => setSeleccionada(abierta ? null : f.clave)}
                className={`grid min-h-11 w-full grid-cols-[minmax(0,40%)_1fr_auto] items-center gap-2 rounded-lg px-1.5 text-left transition hover:bg-(--mpi-superficie-suave) focus-visible:outline-2 focus-visible:outline-(--mpi-acento) ${abierta ? 'bg-(--mpi-superficie-suave)' : ''}`}>
                <span className="min-w-0">
                  <span className="block truncate text-[12px]">{f.etiqueta}</span>
                  {f.detalle && <span className="block truncate text-[10px] text-(--mpi-texto-suave)">{f.detalle}</span>}
                </span>
                {f.conteos ? (
                  <>
                    <Barra conteos={f.conteos} resaltado={nivel} />
                    <span className="min-w-6 text-right text-[12px] font-semibold tabular-nums">{numero.format(nivel ? f.conteos[nivel] : totalDe(f.conteos))}</span>
                  </>
                ) : <span className="col-span-2 justify-self-end"><SinRegistro /></span>}
              </button>
              {abierta && (
                <p className="px-1.5 pb-1.5 text-[11px] text-(--mpi-texto-suave)" aria-live="polite">
                  {f.conteos ? `${desglose(f.conteos) || 'Sin indicadores'} · ${numero.format(totalDe(f.conteos))} ${unidad}` : 'Sin registro: no aparece en la hoja confirmada de este proyecto.'}
                </p>
              )}
            </li>
          )
        })}
      </ul>
      <BotonVerTodos abierto={todas} total={filtradas.length} visibles={limite} onClick={() => setTodas((t) => !t)} />
      <Notas notas={notas} />
    </div>
  )
}
