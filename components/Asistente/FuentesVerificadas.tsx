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
import { fuentesConEnlace, type EnlaceFuente, type FuenteConfirmada } from '@/lib/asistente/fuentesConfirmadas'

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

// Dos grupos, para no presentar como fundamento lo que no lo es: las fuentes
// CONSULTADAS (evidencia que respalda la respuesta) y los documentos oficiales
// solo MENCIONADOS por su nombre (identificados y verificados, no consultados).
// Fuentes del mismo documento y edición (acervo): un solo título con su
// edición y un enlace por página; el resto, un enlace por fuente.
type Fila = { tipo: 'enlace'; enlace: EnlaceFuente } | { tipo: 'grupo'; titulo: string; nota?: string; enlaces: EnlaceFuente[] }
export function filasDeEnlaces(enlaces: EnlaceFuente[]): Fila[] {
  const filas: Fila[] = []
  const grupos = new Map<string, Extract<Fila, { tipo: 'grupo' }>>()
  for (const e of enlaces) {
    if (!e.grupo) { filas.push({ tipo: 'enlace', enlace: e }); continue }
    const g = grupos.get(e.grupo.clave)
    if (g) { g.enlaces.push(e); continue }
    const nuevo: Extract<Fila, { tipo: 'grupo' }> = { tipo: 'grupo', titulo: e.titulo, ...(e.grupo.nota ? { nota: e.grupo.nota } : {}), enlaces: [e] }
    grupos.set(e.grupo.clave, nuevo)
    filas.push(nuevo)
  }
  const pagina = (e: EnlaceFuente) => Number(e.etiqueta?.match(/\d+/)?.[0] ?? 0)
  for (const g of grupos.values()) {
    g.enlaces.sort((a, b) => pagina(a) - pagina(b))
    // Páginas con notas distintas (p. ej. qué reactivos tienen su dato en cada
    // una): la edición común una vez y la nota propia de cada página, sin
    // descartar ninguna.
    const notas = g.enlaces.map((e) => (e.grupo?.nota ?? '').split(' · ').filter(Boolean))
    if (new Set(notas.map((n) => n.join(' · '))).size > 1) {
      let comun = 0
      while (notas.every((n) => n[comun] !== undefined && n[comun] === notas[0][comun])) comun++
      const propias = g.enlaces.map((e, i) => { const resto = notas[i].slice(comun).join(' · '); return resto ? `${e.etiqueta ?? 'documento'}: ${resto}` : '' }).filter(Boolean)
      const nota = [...notas[0].slice(0, comun), propias.join('; ')].filter(Boolean).join(' · ')
      if (nota) g.nota = nota; else delete g.nota
    }
  }
  return filas
}

function ListaEnlaces({ titulo, enlaces }: { titulo: string; enlaces: EnlaceFuente[] }) {
  if (!enlaces.length) return null
  return (
    <>
      <p className="mb-1 font-semibold text-gray-700">{titulo}</p>
      <ul className="mb-1 space-y-1">
        {filasDeEnlaces(enlaces).map((f) => f.tipo === 'grupo' ? (
          <li key={f.enlaces[0].url}>
            <span className="text-gray-700">{f.titulo}</span>
            {f.nota && <span className="ml-1 text-gray-500">({f.nota})</span>}
            <span className="ml-1 inline-flex flex-wrap gap-x-2">
              {f.enlaces.map((e) => <EnlaceExterno key={e.url} href={e.url} titulo={`${f.titulo}, ${e.etiqueta}`}>{e.etiqueta}</EnlaceExterno>)}
            </span>
          </li>
        ) : (
          <li key={f.enlace.url}>
            <EnlaceExterno href={f.enlace.url} titulo={f.enlace.titulo}>{f.enlace.titulo}</EnlaceExterno>
            {f.enlace.nota && <span className="ml-1 text-gray-500">({f.enlace.nota})</span>}
            {f.enlace.sucesor && <span className="ml-1">— vigente: <EnlaceExterno href={f.enlace.sucesor.url} titulo={f.enlace.sucesor.titulo}>{f.enlace.sucesor.titulo}</EnlaceExterno></span>}
          </li>
        ))}
      </ul>
    </>
  )
}

export function FuentesVerificadas({ fuentes }: { fuentes: FuenteConfirmada[] | undefined }) {
  const enlaces = fuentesConEnlace(fuentes)
  if (!enlaces.length) return null
  const consultadas = enlaces.filter((e) => e.clase === 'consultada')
  const mencionadas = enlaces.filter((e) => e.clase === 'mencionada')
  return (
    <div className="mt-3 border-t border-gray-100 pt-2 text-xs text-gray-600">
      <ListaEnlaces titulo={consultadas.length === 1 ? 'Fuente oficial' : 'Fuentes oficiales'} enlaces={consultadas} />
      <ListaEnlaces titulo={mencionadas.length === 1 ? 'Documento oficial mencionado' : 'Documentos oficiales mencionados'} enlaces={mencionadas} />
    </div>
  )
}
