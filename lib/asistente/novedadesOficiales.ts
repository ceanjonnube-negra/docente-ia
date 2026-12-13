// lib/asistente/novedadesOficiales.ts
//
// Presentación de las novedades oficiales como un mensaje natural del
// asistente en el Chat IA (etapa 3B-2). Determinista y sin IA: el texto se
// arma con la inteligencia central ya verificada y la aplicabilidad
// calculada para el docente (lib/vigilancia/entrega.ts). Es Markdown, así
// que «Copiar» y la lectura existentes funcionan igual que con cualquier
// respuesta.

import type { Entrega, Grupo } from '@/lib/vigilancia/entrega'
import type { MensajeConversacion } from './tipos'

type Publicacion = Grupo['publicaciones'][number]

const NATURALEZA: Record<string, string> = {
  norma_nueva: 'Disposición nueva', reforma: 'Reforma', derogacion_abrogacion: 'Derogación o abrogación',
  acto_administrativo: 'Acto administrativo', convocatoria_o_aviso: 'Convocatoria o aviso', comunicado_informativo: 'Comunicado informativo',
  iniciativa: 'Iniciativa (no vigente)', dictamen: 'Dictamen (no vigente)', aprobacion_legislativa: 'Aprobación legislativa (aún no publicada)',
}
const MESES = ['enero', 'febrero', 'marzo', 'abril', 'mayo', 'junio', 'julio', 'agosto', 'septiembre', 'octubre', 'noviembre', 'diciembre']
const fechaLarga = (f: string | null | undefined): string | null => {
  const m = f?.match(/^(\d{4})-(\d{2})-(\d{2})$/)
  return m ? `${Number(m[3])} de ${MESES[Number(m[2]) - 1]} de ${m[1]}` : null
}
const fuenteCorta = (fuente: string) => fuente.startsWith('dof-') ? 'DOF' : fuente === 'nay-periodico-oficial' ? 'Periódico Oficial de Nayarit' : fuente.startsWith('nay-') ? 'Gobierno de Nayarit' : fuente.includes('issste') ? 'ISSSTE' : fuente.includes('fovissste') ? 'FOVISSSTE' : fuente.startsWith('sep-') ? 'SEP' : 'fuente oficial'

// Título breve: el objeto del acto («…aprobó el Programa X» → «Programa X»).
function tituloBreve(titulo: string): string {
  const objeto = titulo.match(/aprob[oó] (?:el |la |los |las )?(.+?)\.?$/i)?.[1]
  const t = (objeto ?? titulo).replace(/\s+/g, ' ').trim()
  return t.length > 140 ? `${t.slice(0, 137).trimEnd()}…` : t
}

// Mismo trato («tú») que el resto del Chat IA.
const unir = (xs: string[]) => xs.length < 2 ? xs.join('') : `${xs.slice(0, -1).join(', ')} ni ${xs[xs.length - 1]}`
function lineaAplicabilidad(p: Publicacion): string {
  const a = p.aplicabilidad
  if (a.resultado === 'aplica') return 'Te aplica según tu perfil.'
  if (a.vinculo === 'indirecto' && a.dirigidaA) return `Dirigido a ${a.dirigidaA}. Te aplica si estás en ese caso.`
  return a.faltantes.length ? `Podría aplicarte; tu perfil no registra ${unir(a.faltantes)}.` : 'Podría aplicarte según las condiciones del texto oficial.'
}

// Resumen breve: sin repetir lo que ya dice el encabezado (entrada en
// vigor) ni la población (va en la línea de aplicabilidad); dos oraciones.
// Solo se omiten oraciones del resumen verificado; nunca se reescriben.
function resumenBreve(p: Publicacion): string | null {
  const oraciones = (p.analisis?.resumen ?? '').split(/(?<=[.!?])\s+(?=[A-ZÁÉÍÓÚÑ¿])/).map((o) => o.trim()).filter(Boolean)
  const utiles = oraciones.filter((o) => !/entra(?:n|rá|rán)? en vigor|vigente a partir/i.test(o) && !/poblaci[oó]n objetivo/i.test(o))
  return utiles.slice(0, 2).join(' ') || null
}

function limitaciones(p: Publicacion): string[] {
  const r: string[] = []
  if (p.analisis?.alcance === 'parcial') r.push('el análisis cubre solo una parte del documento')
  if ((p.analisis?.cobertura?.adjuntos ?? []).some((x) => x.estado === 'no_analizado')) r.push('hay anexos que no se analizaron')
  if (!p.fecha_entrada_vigor && ['norma_nueva', 'reforma', 'derogacion_abrogacion'].includes(p.analisis?.naturaleza ?? '')) r.push('el texto no fija una fecha de entrada en vigor')
  return r
}

function bloque(p: Publicacion, titulo: boolean): string {
  const naturaleza = NATURALEZA[p.analisis?.naturaleza ?? ''] ?? 'Publicación oficial'
  const fechas = [fechaLarga(p.fecha_publicacion) && `publicado el ${fechaLarga(p.fecha_publicacion)} (${fuenteCorta(p.fuente)})`, fechaLarga(p.fecha_entrada_vigor) && `entra en vigor el ${fechaLarga(p.fecha_entrada_vigor)}`].filter(Boolean).join(' · ')
  const limites = limitaciones(p)
  return [
    titulo ? `**${tituloBreve(p.titulo)}**` : null,
    `${naturaleza}${fechas ? ` · ${fechas}` : ''}`,
    resumenBreve(p),
    lineaAplicabilidad(p),
    limites.length ? `Ten en cuenta: ${limites.join('; ')}.` : null,
    `[Documento oficial](${p.url})`,
  ].filter(Boolean).join('\n')
}

// Texto del mensaje. Sin grupos no hay mensaje (nunca avisos vacíos).
export function textoNovedadesOficiales(grupos: Grupo[]): string | null {
  if (!grupos.length) return null
  const total = grupos.reduce((n, g) => n + g.publicaciones.length, 0)
  const partes = grupos.map((g) => g.publicaciones.length === 1
    ? bloque(g.publicaciones[0], true)
    : [`**${tituloBreve(g.titulo)}** — ${g.publicaciones.length} publicaciones relacionadas`, ...g.publicaciones.map((p) => `*${tituloBreve(p.titulo)}*\n${bloque(p, false)}`)].join('\n\n'))
  return [total === 1 ? 'Hay una novedad oficial reciente que puede interesarte:' : `Hay ${total} novedades oficiales recientes que pueden interesarte:`, ...partes].join('\n\n')
}

// Entrega guardada (entregas_novedades): fuente única de verdad del mensaje.
export type EntregaGuardada = { id: string; texto: string; contenido: Record<string, unknown>; estado: string; novedades: string[]; versiones: string[]; creada_en: string }

// El mensaje del Chat es EXACTAMENTE el snapshot entregado (no se
// reconstruye desde datos que pueden cambiar).
export function mensajeDeEntrega(e: EntregaGuardada): MensajeConversacion {
  const estado = e.estado === 'vista' ? 'vista' : 'entregada'
  return {
    id: e.id, rol: 'asistente', texto: e.texto, creadoEn: Date.parse(e.creada_en),
    novedadesOficiales: { novedades: e.novedades, versiones: e.versiones, entrega: e.id, estado },
    acciones: [{ id: 'descartar_novedades', etiqueta: 'Descartar', estilo: 'secundario' }],
  }
}

// Identidad estable de una entrega: misma selección → mismo mensaje.
export function idEntregaNovedades(novedades: string[]): string {
  const texto = [...novedades].sort().join(',')
  let h = 0x811c9dc5
  for (let i = 0; i < texto.length; i++) { h ^= texto.charCodeAt(i); h = Math.imul(h, 0x01000193) }
  return `novedades-${(h >>> 0).toString(36).padStart(7, '0')}${novedades.length.toString(36)}`
}

export const novedadesDeEntrega = (e: Pick<Entrega, 'grupos'>) => e.grupos.flatMap((g) => g.publicaciones.map((p) => p.novedad_id))
