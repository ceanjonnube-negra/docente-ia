// components/Asistente/presentacion/registroRenderizadores.ts
//
// Registro extensible de renderizadores del MPI: un componente por tipo del
// contrato (lib/presentacion/contrato.ts), cargado bajo demanda (cada tipo
// es su propio fragmento de JavaScript; un mensaje sin presentaciones no
// carga ninguno). El tipo del registro obliga a que todo tipo del contrato
// tenga su componente.

import { lazy, type ComponentType, type LazyExoticComponent } from 'react'
import type { PresentacionDe, TipoPresentacion } from '@/lib/presentacion/contrato'

export type PropsRenderizador<T extends TipoPresentacion> = { presentacion: PresentacionDe<T> }

export const RENDERIZADORES: { [T in TipoPresentacion]: LazyExoticComponent<ComponentType<PropsRenderizador<T>>> } = {
  tabla: lazy(() => import('./TablaPresentacion')),
  barras: lazy(() => import('./BarrasPresentacion')),
  distribucion: lazy(() => import('./DistribucionPresentacion')),
  mapa_conceptual: lazy(() => import('./MapaConceptualPresentacion')),
  linea_tiempo: lazy(() => import('./LineaTiempoPresentacion')),
}
