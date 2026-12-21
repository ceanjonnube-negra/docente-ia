'use client'
// components/Asistente/presentacion/BloquePresentacion.tsx
//
// Bloque visual del Motor de Presentación Inteligente dentro de un mensaje
// del Chat: revalida la presentación (la copia local y mensajes_chat no son
// de confianza), elige su renderizador del registro y lo aísla. Si la
// presentación no es válida, el tipo no tiene renderizador o el componente
// falla, queda un respaldo textual sobrio; el texto de la respuesta nunca se
// pierde. Todo es local: dibujar o interactuar no llama al servidor.

import { Component, Suspense, useMemo, type ComponentType, type ReactNode } from 'react'
import type { ClaseProcedencia, Presentacion, TipoPresentacion } from '@/lib/presentacion/contrato'
import { leerPresentaciones } from '@/lib/presentacion/validar'
import { RENDERIZADORES, type PropsRenderizador } from './registroRenderizadores'

export type TemaPresentacion = 'claro' | 'oscuro' | 'sistema'

// Procedencia visible y explícita: datos internos confirmados, fuente
// oficial verificada, contenido elaborado por el asistente o ejemplo.
const ETIQUETA_PROCEDENCIA: Record<ClaseProcedencia, string> = {
  datos_internos: 'Datos de tu grupo',
  fuente_oficial: 'Fuente oficial verificada',
  contenido_generado: 'Elaborado por el asistente',
  ejemplo_didactico: 'Ejemplo didáctico',
}
const ESTILO_PROCEDENCIA: Record<ClaseProcedencia, string> = {
  datos_internos: 'bg-(--mpi-acento-suave) text-(--mpi-acento)',
  fuente_oficial: 'bg-blue-50 text-blue-700',
  contenido_generado: 'bg-(--mpi-superficie-suave) text-(--mpi-texto-suave)',
  ejemplo_didactico: 'bg-amber-50 text-amber-800',
}

// Respaldo de un bloque que no se pudo dibujar: su descripción (contenido
// semántico ya validado), nunca los datos crudos.
function Respaldo({ presentacion }: { presentacion: Presentacion }) {
  return <p className="text-xs text-(--mpi-texto-suave)">{presentacion.contenido.descripcion}</p>
}

class LimiteDeError extends Component<{ respaldo: ReactNode; children: ReactNode }, { fallo: boolean }> {
  state = { fallo: false }
  static getDerivedStateFromError() {
    return { fallo: true }
  }
  componentDidCatch(error: unknown) {
    console.error('[MPI] el bloque visual no se pudo dibujar:', error)
  }
  render() {
    return this.state.fallo ? this.props.respaldo : this.props.children
  }
}

function Marco({ presentacion, tema, children }: { presentacion: Presentacion; tema: TemaPresentacion; children: ReactNode }) {
  const idTitulo = `${presentacion.id}-titulo`
  const idDescripcion = `${presentacion.id}-descripcion`
  return (
    <figure data-tema={tema} aria-labelledby={idTitulo} aria-describedby={idDescripcion}
      className="mpi not-prose my-3 [&_ol]:list-none! [&_ol]:pl-0! [&_ul]:list-none! [&_ul]:pl-0! w-full min-w-0 overflow-hidden rounded-xl border border-(--mpi-borde) bg-(--mpi-superficie) text-(--mpi-texto)">
      <figcaption className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1 border-b border-(--mpi-borde) px-3 py-2">
        <span id={idTitulo} className="text-[13px] font-semibold leading-snug">{presentacion.contenido.titulo}</span>
        <span className={`rounded-full px-2 py-0.5 text-[10px] font-semibold ${ESTILO_PROCEDENCIA[presentacion.procedencia.clase]}`}>{ETIQUETA_PROCEDENCIA[presentacion.procedencia.clase]}</span>
      </figcaption>
      <p id={idDescripcion} className="sr-only">{presentacion.contenido.descripcion}</p>
      <div className="px-3 py-2.5">{children}</div>
      {presentacion.contenido.nota && <p className="border-t border-(--mpi-borde) px-3 py-1.5 text-[11px] text-(--mpi-texto-suave)">{presentacion.contenido.nota}</p>}
    </figure>
  )
}

function Renderizador<T extends TipoPresentacion>({ presentacion }: { presentacion: Presentacion & { tipo: T } }) {
  const Componente = RENDERIZADORES[presentacion.tipo] as unknown as ComponentType<PropsRenderizador<T>>
  return <Componente presentacion={presentacion as PropsRenderizador<T>['presentacion']} />
}

// Presentaciones de un mensaje. fuentes: fuentes confirmadas del mismo
// mensaje (validan los índices y la clase de la procedencia).
export default function BloquePresentacion({ presentaciones, fuentes, tema = 'claro' }: { presentaciones: unknown; fuentes: readonly { tipo: string }[] | undefined; tema?: TemaPresentacion }) {
  const { validas, descartadas } = useMemo(() => leerPresentaciones(presentaciones, { fuentes }), [presentaciones, fuentes])
  if (!validas.length && !descartadas.length) return null
  return (
    <>
      {validas.map((p) => (
        <Marco key={p.id} presentacion={p} tema={tema}>
          <LimiteDeError respaldo={<Respaldo presentacion={p} />}>
            <Suspense fallback={<div className="h-24 animate-pulse rounded-lg bg-(--mpi-superficie-suave)" aria-hidden="true" />}>
              {RENDERIZADORES[p.tipo] ? <Renderizador presentacion={p} /> : <Respaldo presentacion={p} />}
            </Suspense>
          </LimiteDeError>
        </Marco>
      ))}
      {descartadas.length > 0 && (
        <p role="note" className="not-prose mt-2 text-[11px] text-gray-500">
          {descartadas.length === 1 ? 'Un elemento visual de esta respuesta no se pudo mostrar' : 'Algunos elementos visuales de esta respuesta no se pudieron mostrar'}; la respuesta en texto está completa.
        </p>
      )}
    </>
  )
}
