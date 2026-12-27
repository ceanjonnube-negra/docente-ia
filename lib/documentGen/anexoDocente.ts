// lib/documentGen/anexoDocente.ts
//
// Fuentes y avisos del material en sus archivos (Word y PDF): lo mismo que el
// Chat presenta debajo de la respuesta, transportado desde la procedencia
// canónica del documento (fuentes confirmadas, residuales y estado de
// calidad guardados con su mensaje; nunca los del cliente). Determinista: se
// arma con los mismos lectores y textos del Chat (fuentesConEnlace,
// claseDeFuente, advertenciaDeResiduales, avisosDeCalidad); no se inventan
// referencias ni se reconstruyen avisos con IA, y el contenido del material
// no cambia: el anexo se agrega solo en el archivo, al final (en un examen,
// después de la clave, dentro de la sección exclusiva del docente).

import { fuentesConEnlace, type FuenteConfirmada } from '../asistente/fuentesConfirmadas'
import { advertenciaDeResiduales, type Residual } from '../verificacion/advertencia'
import { avisosDeCalidad, type CalidadEntrega } from '../verificacion/avisosCalidad'
import type { BloqueMaqueta } from './maquetaDocumento'

export type EnlaceAnexo = { etiqueta: string; url: string; detalle: string | null }
export type FuenteAnexo = { titulo: string; edicion: string | null; enlaces: EnlaceAnexo[] }
export type AnexoDocente = { fuentes: FuenteAnexo[]; avisos: string[] }
export type ProcedenciaDocumento = { fuentes?: FuenteConfirmada[] | null; residuales?: Residual[] | null; calidad?: CalidadEntrega | null }

export const TITULO_ANEXO_DOCENTE = '📚 FUENTES Y AVISOS (PARA EL DOCENTE)'
export const ROTULO_FUENTES = 'Fuentes consultadas'
export const ROTULO_AVISOS = 'Avisos de exactitud pendientes'
// Una coincidencia textual nunca se presenta como certificación científica.
export const NOTA_COINCIDENCIA = 'Que un dato aparezca en una fuente indica que coincide con su texto; no certifica la exactitud científica del material.'

// La invitación a corregir es una acción del Chat; en el archivo solo queda el aviso.
const sinAccionDelChat = (t: string) => t.replace(/\s*Puedes pedirme que lo corrija\./g, '').trim()

export function anexoDocente(p: ProcedenciaDocumento | null | undefined): AnexoDocente | null {
  if (!p) return null
  const fuentes: FuenteAnexo[] = []
  const porGrupo = new Map<string, FuenteAnexo>()
  for (const e of fuentesConEnlace(p.fuentes ?? [])) {
    // Edición y ciclo del documento (sin la página, que va en su enlace).
    const edicion = (e.nota ?? '').split(' · ').filter((x) => x && !/^p\. \d+$/.test(x)).join(' · ') || null
    const enlace: EnlaceAnexo = { etiqueta: e.etiqueta ?? 'Enlace oficial', url: e.url, detalle: e.grupo ? e.detalle ?? null : e.nota ?? null }
    const clave = e.grupo?.clave
    const existente = clave ? porGrupo.get(clave) : undefined
    if (existente) { existente.enlaces.push(enlace); continue }
    const f: FuenteAnexo = { titulo: e.titulo, edicion: e.grupo ? edicion : null, enlaces: [enlace] }
    fuentes.push(f)
    if (clave) porGrupo.set(clave, f)
  }
  const residual = advertenciaDeResiduales(p.residuales ?? [])
  const avisos = [...(residual ? [sinAccionDelChat(residual)] : []), ...avisosDeCalidad(p.calidad ?? null)].filter(Boolean)
  return fuentes.length || avisos.length ? { fuentes, avisos } : null
}

// Hay un dato localizado en alguna fuente: el anexo aclara su alcance.
export const conDatoLocalizado = (a: AnexoDocente) => a.fuentes.some((f) => f.enlaces.some((e) => /aparecen? en esta fuente/.test(e.detalle ?? '')))

// El anexo como bloques del motor editorial de las planeaciones (misma
// información y orden que en los demás documentos).
export function bloquesDeAnexo(a: AnexoDocente | null): BloqueMaqueta[] {
  if (!a) return []
  const b: BloqueMaqueta[] = [{ tipo: 'seccion', texto: TITULO_ANEXO_DOCENTE.replace(/^\p{Extended_Pictographic}️?\s*/u, '') }]
  if (a.fuentes.length) {
    b.push({ tipo: 'parrafo', texto: ROTULO_FUENTES, etiqueta: null, valor: null, enSesion: false })
    for (const f of a.fuentes) {
      b.push(f.edicion ? { tipo: 'parrafo', texto: `${f.titulo}: ${f.edicion}`, etiqueta: f.titulo, valor: f.edicion, enSesion: false } : { tipo: 'parrafo', texto: f.titulo, etiqueta: null, valor: null, enSesion: false })
      for (const e of f.enlaces) b.push({ tipo: 'enlace', etiqueta: e.etiqueta, url: e.url, detalle: e.detalle })
    }
    if (conDatoLocalizado(a)) b.push({ tipo: 'nota', texto: NOTA_COINCIDENCIA })
  }
  if (a.avisos.length) {
    b.push({ tipo: 'parrafo', texto: ROTULO_AVISOS, etiqueta: null, valor: null, enSesion: false })
    for (const aviso of a.avisos) b.push({ tipo: 'item', texto: aviso, enSesion: false })
  }
  return b
}
