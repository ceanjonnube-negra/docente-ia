// components/Asistente/EnlaceMarkdown.tsx
//
// Enlaces dentro de las respuestas del asistente (ReactMarkdown). Un enlace
// externo (https://…) se abre en una pestaña nueva del navegador: el Chat IA
// ocupa toda la pantalla y navegar en la misma pestaña sacaría al docente de
// la app (en iPhone, además, los navegadores integrados de otras apps solo
// abren enlaces externos así). La URL se conserva tal cual.

import type { AnchorHTMLAttributes } from 'react'
import { EnlaceExterno } from './FuentesVerificadas'

export function EnlaceMarkdown({ href, children, ...resto }: AnchorHTMLAttributes<HTMLAnchorElement> & { node?: unknown }) {
  const { node: _node, ...atributos } = resto as typeof resto & { node?: unknown }
  void _node
  const externo = /^https?:\/\//i.test(href ?? '')
  // Externo: el estilo común de fuentes (azul, icono, otra pestaña). Las URL
  // no verificadas que escriba el modelo ya llegan como texto (servidor).
  if (externo) return <EnlaceExterno href={href!}>{children}</EnlaceExterno>
  return (
    <a {...atributos} href={href}>
      {children}
    </a>
  )
}

export const componentesMarkdown = { a: EnlaceMarkdown }
