'use client'
// components/Asistente/presentacion/MapaConceptualPresentacion.tsx
//
// Renderizador del tipo 'mapa_conceptual' (MPI-1D). Distribución
// determinista, calculada en el cliente sin librerías: árbol jerárquico por
// niveles desde el concepto central (recorrido en anchura, en el orden de las
// relaciones). Cada rama muestra su conector; las relaciones que no forman
// parte del árbol se muestran como «relaciones cruzadas» del nodo. Las
// etiquetas se ajustan en varias líneas: no hay coordenadas, superposición
// ni desplazamiento horizontal. En pantallas anchas las ramas principales se
// reparten en columnas. Tocar un nodo lo selecciona, resalta sus relaciones
// y despliega su detalle (estado local; nunca llama al servidor).

import { useMemo, useState } from 'react'
import type { DatosMapaConceptual, NodoMapa } from '@/lib/presentacion/contrato'
import type { PropsRenderizador } from './registroRenderizadores'

// haciaHijo: la relación va del padre a este nodo («incluye ↓»); si no, de
// este nodo al padre («↑ impulsa»: Energía solar impulsa Evaporación).
type Rama = { nodo: NodoMapa; conector: string; haciaHijo: boolean; hijos: Rama[] }
type Cruzada = { otro: string; conector: string; saliente: boolean }

function construirArbol(d: DatosMapaConceptual) {
  const porClave = new Map(d.nodos.map((n) => [n.clave, n]))
  const adyacentes = new Map<string, { otro: string; conector: string; saliente: boolean; indice: number }[]>()
  d.relaciones.forEach((r, indice) => {
    adyacentes.set(r.desde, [...(adyacentes.get(r.desde) ?? []), { otro: r.hasta, conector: r.conector, saliente: true, indice }])
    adyacentes.set(r.hasta, [...(adyacentes.get(r.hasta) ?? []), { otro: r.desde, conector: r.conector, saliente: false, indice }])
  })
  const enArbol = new Set<number>()
  const visitado = new Set([d.central])
  const raiz: Rama = { nodo: porClave.get(d.central)!, conector: '', haciaHijo: true, hijos: [] }
  const cola: Rama[] = [raiz]
  while (cola.length) {
    const actual = cola.shift()!
    for (const a of adyacentes.get(actual.nodo.clave) ?? []) {
      if (visitado.has(a.otro)) continue
      visitado.add(a.otro)
      enArbol.add(a.indice)
      const hijo: Rama = { nodo: porClave.get(a.otro)!, conector: a.conector, haciaHijo: a.saliente, hijos: [] }
      actual.hijos.push(hijo)
      cola.push(hijo)
    }
  }
  const cruzadas = new Map<string, Cruzada[]>()
  d.relaciones.forEach((r, i) => {
    if (enArbol.has(i)) return
    cruzadas.set(r.desde, [...(cruzadas.get(r.desde) ?? []), { otro: r.hasta, conector: r.conector, saliente: true }])
    cruzadas.set(r.hasta, [...(cruzadas.get(r.hasta) ?? []), { otro: r.desde, conector: r.conector, saliente: false }])
  })
  const vecinos = new Map<string, Set<string>>()
  for (const r of d.relaciones) {
    vecinos.set(r.desde, (vecinos.get(r.desde) ?? new Set()).add(r.hasta))
    vecinos.set(r.hasta, (vecinos.get(r.hasta) ?? new Set()).add(r.desde))
  }
  return { raiz, cruzadas, vecinos, porClave }
}

type Contexto = {
  seleccionado: string | null
  relacionados: Set<string>
  seleccionar: (clave: string) => void
  cruzadas: Map<string, Cruzada[]>
  porClave: Map<string, NodoMapa>
}

function Nodo({ nodo, nivel, ctx }: { nodo: NodoMapa; nivel: 0 | 1 | 2; ctx: Contexto }) {
  const activo = ctx.seleccionado === nodo.clave
  const relacionado = ctx.relacionados.has(nodo.clave)
  const atenuado = ctx.seleccionado !== null && !activo && !relacionado
  const cruzadas = ctx.cruzadas.get(nodo.clave) ?? []
  const desplegable = Boolean(nodo.detalle) || cruzadas.length > 0
  const estilo = nivel === 0
    ? 'border-(--mpi-acento) bg-(--mpi-acento) text-white text-[14px] font-semibold'
    : nivel === 1
      ? 'border-(--mpi-acento) bg-(--mpi-acento-suave) text-(--mpi-texto) text-[13px] font-semibold'
      : 'border-(--mpi-borde) bg-(--mpi-superficie) text-(--mpi-texto) text-[12px] font-medium'
  return (
    <div className={`min-w-0 transition-opacity ${atenuado ? 'opacity-40' : ''}`}>
      <button type="button" onClick={() => ctx.seleccionar(nodo.clave)} aria-pressed={activo} aria-expanded={desplegable ? activo : undefined}
        className={`flex min-h-11 w-full items-center justify-between gap-2 rounded-xl border px-3 py-2 text-left leading-snug break-words shadow-xs transition focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-(--mpi-acento) ${estilo} ${activo ? 'ring-2 ring-(--mpi-acento) ring-offset-1 ring-offset-(--mpi-superficie)' : relacionado ? 'ring-1 ring-(--mpi-acento)' : ''}`}>
        <span className="min-w-0">{nodo.etiqueta}</span>
        {desplegable && <span aria-hidden="true" className={`shrink-0 text-[10px] opacity-70 transition-transform ${activo ? 'rotate-180' : ''}`}>▾</span>}
      </button>
      {activo && desplegable && (
        <div className="mt-1.5 rounded-lg bg-(--mpi-superficie-suave) px-3 py-2 text-[12px] leading-snug text-(--mpi-texto)">
          {nodo.detalle && <p>{nodo.detalle}</p>}
          {cruzadas.length > 0 && (
            <ul className={`space-y-0.5 text-[11px] text-(--mpi-texto-suave) ${nodo.detalle ? 'mt-1.5' : ''}`}>
              {cruzadas.map((c) => (
                <li key={`${c.otro}-${c.conector}`}>
                  <span aria-hidden="true">↔ </span>
                  {c.saliente ? <>{c.conector} <span className="font-semibold text-(--mpi-texto)">{ctx.porClave.get(c.otro)?.etiqueta}</span></> : <><span className="font-semibold text-(--mpi-texto)">{ctx.porClave.get(c.otro)?.etiqueta}</span> {c.conector} este concepto</>}
                </li>
              ))}
            </ul>
          )}
        </div>
      )}
    </div>
  )
}

// Conector con su dirección: «incluye ↓» (el padre incluye a este nodo) o
// «↑ impulsa» (este nodo impulsa al padre). El lector de pantalla oye la
// oración completa en el sentido real de la relación.
const Conector = ({ rama, padre }: { rama: Rama; padre: NodoMapa }) => {
  const [origen, destino] = rama.haciaHijo ? [padre, rama.nodo] : [rama.nodo, padre]
  return (
    <span className="inline-block max-w-full rounded-full border border-(--mpi-borde) bg-(--mpi-superficie) px-2 py-0.5 text-[10px] leading-tight text-(--mpi-texto-suave) break-words">
      <span aria-hidden="true">{rama.haciaHijo ? `${rama.conector} ↓` : `↑ ${rama.conector}`}</span>
      <span className="sr-only">{`${origen.etiqueta} ${rama.conector} ${destino.etiqueta}`}</span>
    </span>
  )
}

// Ramas de nivel 2 en adelante: lista con riel a la izquierda.
function Subramas({ padre, ramas, ctx, profundidad }: { padre: NodoMapa; ramas: Rama[]; ctx: Contexto; profundidad: number }) {
  if (!ramas.length) return null
  return (
    <ul className="mt-2 ml-3 space-y-2 border-l-2 border-(--mpi-borde)">
      {ramas.map((r) => (
        <li key={r.nodo.clave} className="relative pl-3">
          <span aria-hidden="true" className="absolute top-3 left-0 h-0.5 w-2.5 bg-(--mpi-borde)" />
          <div className="mb-1"><Conector rama={r} padre={padre} /></div>
          <Nodo nodo={r.nodo} nivel={2} ctx={ctx} />
          {profundidad < 6 && <Subramas padre={r.nodo} ramas={r.hijos} ctx={ctx} profundidad={profundidad + 1} />}
        </li>
      ))}
    </ul>
  )
}

export default function MapaConceptualPresentacion({ presentacion }: PropsRenderizador<'mapa_conceptual'>) {
  const { raiz, cruzadas, vecinos, porClave } = useMemo(() => construirArbol(presentacion.datos), [presentacion.datos])
  const [seleccionado, setSeleccionado] = useState<string | null>(null)
  const ctx: Contexto = {
    seleccionado,
    relacionados: seleccionado ? vecinos.get(seleccionado) ?? new Set() : new Set(),
    seleccionar: (clave) => setSeleccionado((s) => (s === clave ? null : clave)),
    cruzadas,
    porClave,
  }
  const columnas = raiz.hijos.length >= 3 ? 'sm:grid-cols-3' : raiz.hijos.length === 2 ? 'sm:grid-cols-2' : ''
  return (
    <div role="group" aria-label={`Mapa conceptual: ${presentacion.contenido.titulo}`}>
      <div className="mx-auto max-w-sm">
        <Nodo nodo={raiz.nodo} nivel={0} ctx={ctx} />
      </div>
      {raiz.hijos.length > 0 && <div aria-hidden="true" className="mx-auto h-3 w-0.5 bg-(--mpi-acento)" />}
      <ul className={`grid grid-cols-1 gap-3 border-t-2 border-(--mpi-acento) pt-3 ${columnas}`}>
        {raiz.hijos.map((r) => (
          <li key={r.nodo.clave} className="min-w-0">
            <div className="mb-1 flex justify-center"><Conector rama={r} padre={raiz.nodo} /></div>
            <Nodo nodo={r.nodo} nivel={1} ctx={ctx} />
            <Subramas padre={r.nodo} ramas={r.hijos} ctx={ctx} profundidad={2} />
          </li>
        ))}
      </ul>
      <p className="mt-3 text-[10px] text-(--mpi-texto-suave)">Toca un concepto para ver su explicación y sus relaciones.</p>
    </div>
  )
}
