// lib/planeacion/cotejoCurricularServidor.ts
//
// SERVER-ONLY. Cotejo documental de los contenidos y PDA ya resueltos contra
// el programa oficial de su nivel y fase, con la infraestructura del sistema de
// referencias (lib/vigilancia/referencias): su catálogo verificado
// (documentos_oficiales, clase 'referencia') y su texto canónico persistido
// por versión (sin descargar de la web; sin repositorio paralelo). No depende
// del acervo educativo. Sin IA. Cualquier falla deja el cotejo como «no
// disponible»: nunca se presenta como comprobado.

import type { SupabaseClient } from '@supabase/supabase-js'
import { almacenServidor } from '../vigilancia/canonicoServidor'
import type { AlmacenCanonico } from '../vigilancia/textoCanonico'
import { catalogoReferencias, textoCanonicoDeReferencia, vigenciaLegible, type DocumentoReferencia } from '../vigilancia/referencias/consulta'
import { normalizarRenglon, renglonesDe } from '../acervo/anclas'
import type { FuenteAcervo } from '../asistente/fuentesConfirmadas'
import { cotejarTexto, cotejoNoDisponible, resultadoDeCotejo, type Cotejador, type CotejoCurricular, type ElementoCurricular } from './cotejoCurricular'

// Contexto curricular ya resuelto: nivel y clave de fase («fase_4»).
export type ContextoCotejo = { nivelEducativo: string | null; curriculoFaseClave: string | null }

// El programa de UNA fase y de ese nivel, no derogado; ambiguo o ausente: ninguno.
export function programaDeFase(docs: DocumentoReferencia[], c: ContextoCotejo): DocumentoReferencia | null {
  const fase = Number(c.curriculoFaseClave?.match(/\d+/)?.[0])
  if (!fase || !c.nivelEducativo) return null
  const candidatos = docs.filter((d) => d.tipoActo === 'programa' && d.fases.length === 1 && d.fases[0] === fase && d.niveles.includes(c.nivelEducativo!) && d.vigencia !== 'derogada')
  return candidatos.length === 1 ? candidatos[0] : null
}

export async function cotejarSeleccionCurricular(
  servidor: SupabaseClient | null,
  contexto: ContextoCotejo | null,
  elementos: ElementoCurricular[],
  titulosCatalogo: string[],
  // Pruebas: catálogo y almacén inyectados.
  o: { documentos?: DocumentoReferencia[]; almacen?: AlmacenCanonico } = {}
): Promise<CotejoCurricular> {
  const t0 = Date.now()
  const registrar = (c: CotejoCurricular, origen = '-') => {
    console.log(`[COTEJO_CURRICULAR] estado=${c.estado} motivo=${c.motivo ?? '-'} documento=${c.documento?.identidad ?? '-'} version=${c.documento?.versionId ?? '-'} huella=${c.documento?.huella.slice(0, 12) ?? '-'} cotejados=${c.elementos.filter((e) => e.estado === 'cotejado').length}/${c.elementos.length} origen=${origen} ms=${Date.now() - t0}`)
    return c
  }
  if (!elementos.length) return registrar(cotejoNoDisponible('sin_elementos'))
  if (!contexto || (!servidor && !(o.documentos && o.almacen))) return registrar(cotejoNoDisponible('sin_referencia'))
  let docs: DocumentoReferencia[]
  try { docs = o.documentos ?? await catalogoReferencias(servidor!) } catch { return registrar(cotejoNoDisponible('documento_inaccesible')) }
  const d = programaDeFase(docs, contexto)
  if (!d) return registrar(cotejoNoDisponible('sin_referencia'))
  let texto: Awaited<ReturnType<typeof textoCanonicoDeReferencia>>
  try { texto = await textoCanonicoDeReferencia(o.almacen ?? almacenServidor(servidor!, false), d) } catch { texto = null }
  if (!texto) return registrar(cotejoNoDisponible('documento_inaccesible'))
  const documento = { identidad: d.identidad, documentoId: d.id, versionId: d.versionId, titulo: d.titulo, url: d.url, huella: texto.huella, vigencia: d.vigencia, vigenciaTexto: vigenciaLegible(d) }
  if (texto.calidad !== 'valida') return registrar(cotejoNoDisponible('texto_insuficiente', documento), texto.origen)
  return registrar(resultadoDeCotejo(documento, cotejarTexto(texto.paginas, elementos, titulosCatalogo)), texto.origen)
}

// Precarga del texto oficial del programa del contexto (sin esperar): al
// terminar la generación, el cotejo lo encuentra listo en esta instancia.
export function precargarTextoDelPrograma(servidor: SupabaseClient, contexto: ContextoCotejo | null): void {
  if (!contexto) return
  void catalogoReferencias(servidor).then((docs) => { const d = programaDeFase(docs, contexto); return d ? textoCanonicoDeReferencia(almacenServidor(servidor, false), d) : null }).catch(() => null)
}

// Fuente de referencia curricular del cotejo: anclas SOLO en los renglones de
// los elementos cotejados («- texto», únicos en el texto final). Sin anclas, no
// hay fuente que presentar.
const NOTA_MAX = 160
export function fuenteDeCotejo(c: CotejoCurricular, textoFinal: string, consultadoEn: string): FuenteAcervo | null {
  const d = c.documento
  if (!d || (c.estado !== 'completo' && c.estado !== 'parcial')) return null
  const renglones = renglonesDe(textoFinal)
  const anclas = [...new Set(c.elementos.filter((e) => e.estado === 'cotejado').flatMap((e) => {
    const visible = normalizarRenglon(`- ${e.texto}`)
    const iguales = renglones.filter((r) => r.visible === visible)
    return iguales.length === 1 && iguales[0].huella ? [iguales[0].huella] : []
  }))].slice(0, 12)
  if (!anclas.length) return null
  const n = c.elementos.filter((e) => e.estado === 'cotejado').length
  const pagina = Math.min(...c.elementos.filter((e) => e.estado === 'cotejado' && e.pagina !== null).map((e) => e.pagina!))
  const nota = `Cotejo documental ${c.estado}: ${n} de ${c.elementos.length} contenidos y PDA con texto idéntico · vigencia ${d.vigencia === 'vigente' ? 'vigente' : 'no acreditada'}`.slice(0, NOTA_MAX)
  return { tipo: 'acervo', identidad: d.identidad, autoridad: 'curricular', titulo: d.titulo, url: d.url, pagina: Number.isFinite(pagina) ? pagina : null, ciclo: null, edicionAnterior: false, nota, consultadoEn, anclas }
}

// Cotejador para la aprobación (inyectado: curricularAprobacion.ts no importa servidor).
export const cotejadorDeServidor = (servidor: SupabaseClient): Cotejador => (contexto, elementos, titulos) => cotejarSeleccionCurricular(servidor, contexto, elementos, titulos)
