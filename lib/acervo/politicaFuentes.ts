// lib/acervo/politicaFuentes.ts
//
// Política ÚNICA y determinista de recuperación (sin IA): decide cuándo un
// turno usa solo el acervo y cuándo habilita la consulta oficial externa. Nivel0
// interpreta la intención (normativa, consulta oficial), pero en una generación
// de material educativo su marca por sí sola no decide: solicitudes equivalentes
// se resuelven igual en cualquier campo formativo. Criterios:
//   1. intención explícita del docente (pide fuentes oficiales);
//   2. pertinencia y 3. suficiencia del acervo: alguna pieza factual del grado
//      (no complementaria) Y que sus piezas cubran los subtemas específicos de
//      la consulta; si faltan subtemas, la cobertura es PARCIAL (coincidencia
//      léxica: no es cobertura factual comprobada);
//   4. vigencia requerida (datos actuales o recientes);
//   5. naturaleza normativa (la consulta normativa conserva su camino).
// En una planeación, la suficiencia es curricular (suficienciaCurricularDelAcervo).
// El acervo es la primera opción; la consulta externa entra cuando no cubre la
// necesidad o se requiere información actualizada. La palabra «fuentes» sola no
// activa nada.

import { terminosPresentes, type EvidenciaAcervo } from './evidencia'

export const solicitaFuentesOficiales = (mensaje: string) =>
  /\bfuentes?\s+(?:oficial(?:es)?|verificad[oa]s?|confiables?|de\s+la\s+sep)\b|\breferencias?\s+oficial(?:es)?\b/i.test(mensaje)

export const requiereVigencia = (mensaje: string) =>
  /\b(?:datos?|cifras?|estad[ií]sticas?|informaci[oó]n)\s+(?:m[aá]s\s+)?(?:actual(?:es|izad[oa]s?)?|recientes?)\b|\b(?:en\s+la\s+actualidad|hoy\s+en\s+d[ií]a|este\s+a[nñ]o|al\s+d[ií]a\s+de\s+hoy)\b/i.test(mensaje)

// Suficiencia del acervo para el contenido: alguna pieza factual del grado
// (no complementaria); las referencias curriculares (programas) no respaldan
// contenido factual por sí solas. Con piezas propias, si los subtemas
// específicos de la consulta no aparecen en ellas, la cobertura es PARCIAL
// (sin estimación de subtemas, la regla de siempre).
export type SuficienciaAcervo = 'suficiente' | 'parcial' | 'insuficiente'
export function suficienciaDelAcervo(e: EvidenciaAcervo | null | undefined): SuficienciaAcervo {
  if (!e?.piezas.some((p) => !p.complementaria && p.fragmento.autoridad === 'factual')) return 'insuficiente'
  return e.pertinencia?.faltantes?.length ? 'parcial' : 'suficiente'
}
// Planeación: lo que se respalda es su fundamento curricular (contenidos y PDA
// se verifican aparte, contra el catálogo). Basta un fragmento PROPIO (no
// complementario) de la referencia curricular oficial de su fase que sea
// PERTINENTE con el mismo criterio que la evidencia factual (prepararEvidenciaAcervo):
// trata el tema central de la solicitud y, si la consulta los tiene, sus
// subtemas distintivos requeridos. Coincidir solo en términos genéricos
// («programa», «PDA», el campo formativo) no basta: la búsqueda externa sigue.
export function suficienciaCurricularDelAcervo(e: EvidenciaAcervo | null | undefined): SuficienciaAcervo {
  const nucleo = e?.pertinencia?.nucleo ?? []
  const distintivos = e?.pertinencia?.distintivos ?? []
  const requeridos = e?.pertinencia?.requeridos ?? 0
  if (!e?.fase || (!nucleo.length && !requeridos)) return 'insuficiente'
  const pertinente = (texto: string) => (!nucleo.length || terminosPresentes(texto, nucleo).length > 0) && terminosPresentes(texto, distintivos).length >= requeridos
  return e.piezas.some((p) => !p.complementaria && p.fragmento.autoridad === 'curricular' && pertinente(`${p.fragmento.encabezado} ${p.fragmento.texto}`)) ? 'suficiente' : 'insuficiente'
}
// Complemento de la consulta oficial cuando el acervo cubre parte del tema:
// buscar SOLO lo que falta y conservar la evidencia del acervo (sin otra llamada).
export function instruccionComplementoOficial(faltantes: string[]): string {
  return faltantes.length ? `\nCOMPLEMENTO DEL ACERVO — la evidencia del acervo de este turno ya respalda parte del tema: consérvala y cita sus claves donde corresponda. Usa la búsqueda oficial SOLO para lo que el acervo no cubre (${faltantes.map((t) => `«${t}»`).join(', ')}), en una sola búsqueda; no vuelvas a buscar lo que ya respalda el acervo.` : ''
}

export type PoliticaRecuperacion = { externa: boolean; motivo: 'normativa' | 'vigencia' | 'acervo_insuficiente' | 'acervo_parcial' | 'acervo_suficiente' | 'nivel0' | 'sin_solicitud' }
export function politicaDeRecuperacion(o: { material: boolean; planeacion?: boolean; explicita: boolean; vigencia: boolean; normativa: boolean; nivel0: boolean; acervo: SuficienciaAcervo | 'no_consultado' }): PoliticaRecuperacion {
  if (o.normativa) return { externa: o.nivel0, motivo: 'normativa' }
  if (o.vigencia) return { externa: true, motivo: 'vigencia' }
  // Planeación con su referencia curricular oficial en el acervo: el acervo
  // atiende (aunque Nivel0 o el docente pidan la consulta oficial); sin ella,
  // sigue la regla general.
  if (o.planeacion && o.acervo === 'suficiente') return { externa: false, motivo: 'acervo_suficiente' }
  // Pedido explícito de fuentes oficiales: el acervo suficiente atiende solo; con
  // cobertura parcial, la consulta oficial complementa lo que falta; sin acervo, la consulta.
  if (o.explicita) return o.acervo === 'suficiente' ? { externa: false, motivo: 'acervo_suficiente' } : o.acervo === 'parcial' ? { externa: true, motivo: 'acervo_parcial' } : { externa: true, motivo: 'acervo_insuficiente' }
  // Sin petición explícita: un material usa el acervo; otra consulta conserva la intención de Nivel0.
  if (!o.material && o.nivel0) return { externa: true, motivo: 'nivel0' }
  return { externa: false, motivo: 'sin_solicitud' }
}

export const lineaPoliticaFuentes = (p: PoliticaRecuperacion, o: Parameters<typeof politicaDeRecuperacion>[0], fase: 'intencion' | 'acervo') =>
  `[FUENTES_POLITICA] fase=${fase} material=${o.material ? 'si' : 'no'}${o.planeacion ? ' planeacion=si' : ''} explicita=${o.explicita ? 'si' : 'no'} vigencia=${o.vigencia ? 'si' : 'no'} normativa=${o.normativa ? 'si' : 'no'} nivel0=${o.nivel0 ? 'si' : 'no'} acervo=${o.acervo} externa=${p.externa ? 'si' : 'no'} motivo=${p.motivo}`
