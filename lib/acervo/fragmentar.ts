// lib/acervo/fragmentar.ts
//
// Fragmentación determinista del acervo (puro, sin red): páginas de un
// documento factual → fragmentos de ~1 200 caracteres con su página y enlace
// directo (#page=N); unidades curriculares (campo · contenido · PDA) y
// secciones del Plan → fragmentos curriculares de su fase. Se omiten índices
// y glosarios de índice (líneas con puntos guía) y páginas ilegibles.

import { esIlegible, seccionesDelPlan, unidadesCurriculares } from '@/lib/vigilancia/referencias/curricular'

// Versión de la fragmentación: forma parte de la huella del contenido
// indexado (un cambio aquí reindexa en la siguiente corrida).
export const VERSION_FRAGMENTACION = 2

export type FragmentoNuevo = { orden: number; pagina: number | null; encabezado: string; texto: string; url: string }

const MAXIMO = 1200
const MINIMO = 80
const LIMITE_FRAGMENTO = 4000

// Página de índice: muchas líneas con puntos guía («Materia……111») o una
// sucesión de «Término 110 Término 110…» (índice sin puntos guía).
export function esPaginaDeIndice(texto: string): boolean {
  const lineas = texto.split('\n').map((l) => l.trim()).filter(Boolean)
  if (lineas.length >= 4 && lineas.filter((l) => /(?:…{2,}|\.{4,}|…\s*\d+\s*$)/.test(l)).length / lineas.length >= 0.3) return true
  const palabras = texto.split(/\s+/).filter(Boolean).length
  const entradas = (texto.match(/\p{L}[\p{L})]*\s+\d{1,3}(?=\s|$)/gu) ?? []).length
  return entradas >= 8 && entradas / Math.max(palabras, 1) >= 0.2
}

// Une líneas en oraciones y las agrupa hasta MAXIMO caracteres.
function bloques(texto: string): string[] {
  const plano = texto.replace(/-\n(?=\p{Ll})/gu, '').replace(/\s*\n\s*/g, ' ').replace(/\s+/g, ' ').trim()
  const oraciones = plano.match(/[^.!?…]+[.!?…]+["»”)]*\s*|[^.!?…]+$/g) ?? [plano]
  const salida: string[] = []
  let actual = ''
  for (const o of oraciones) {
    if (actual && actual.length + o.length > MAXIMO) { salida.push(actual.trim()); actual = '' }
    actual += o
    while (actual.length > LIMITE_FRAGMENTO) { salida.push(actual.slice(0, MAXIMO).trim()); actual = actual.slice(MAXIMO) }
  }
  if (actual.trim()) salida.push(actual.trim())
  // Un resto muy corto se une al anterior.
  if (salida.length > 1 && salida[salida.length - 1].length < MINIMO) salida[salida.length - 2] += ` ${salida.pop()}`
  return salida
}

export function fragmentosDePaginas(paginas: { num: number | null; texto: string }[], url: string, tituloCorto: string): FragmentoNuevo[] {
  const salida: FragmentoNuevo[] = []
  for (const p of paginas) {
    if (p.texto.replace(/\s/g, '').length < MINIMO || esPaginaDeIndice(p.texto) || esIlegible(p.texto)) continue
    for (const b of bloques(p.texto)) {
      if (b.length < MINIMO) continue
      salida.push({ orden: salida.length, pagina: p.num, encabezado: p.num ? `${tituloCorto}, p. ${p.num}` : tituloCorto, texto: b, url: p.num ? `${url}#page=${p.num}` : url })
    }
  }
  return salida
}

const recortar = (t: string) => (t.length > LIMITE_FRAGMENTO ? t.slice(0, LIMITE_FRAGMENTO) : t)

export function fragmentosCurriculares(paginas: { texto: string }[], fase: number | null, url: string, tituloCorto: string): FragmentoNuevo[] {
  if (fase !== null) {
    return unidadesCurriculares(paginas, fase)
      .filter((u) => u.texto.length >= MINIMO)
      .map((u, i) => ({ orden: i, pagina: null, encabezado: `${tituloCorto} · ${u.encabezado}`.slice(0, 300), texto: recortar(u.texto), url }))
  }
  return seccionesDelPlan(paginas)
    .filter((s) => s.texto.length >= MINIMO)
    .map((s, i) => ({ orden: i, pagina: null, encabezado: `${tituloCorto} · ${s.encabezado}`.slice(0, 300), texto: recortar(s.texto), url }))
}
