// lib/acervo/politicaFuentes.ts
//
// Política ÚNICA y determinista de recuperación (sin IA): decide cuándo un
// turno usa solo el acervo y cuándo habilita la consulta oficial externa. Nivel0
// interpreta la intención (normativa, consulta oficial), pero en una generación
// de material educativo su marca por sí sola no decide: solicitudes equivalentes
// se resuelven igual en cualquier campo formativo. Criterios:
//   1. intención explícita del docente (pide fuentes oficiales);
//   2. pertinencia y 3. suficiencia del acervo (alguna pieza factual del grado,
//      no complementaria, entre las recuperadas por su pertinencia);
//   4. vigencia requerida (datos actuales o recientes);
//   5. naturaleza normativa (la consulta normativa conserva su camino).
// El acervo es la primera opción; la consulta externa entra cuando no cubre la
// necesidad o se requiere información actualizada. La palabra «fuentes» sola no
// activa nada.

import type { EvidenciaAcervo } from './evidencia'

export const solicitaFuentesOficiales = (mensaje: string) =>
  /\bfuentes?\s+(?:oficial(?:es)?|verificad[oa]s?|confiables?|de\s+la\s+sep)\b|\breferencias?\s+oficial(?:es)?\b/i.test(mensaje)

export const requiereVigencia = (mensaje: string) =>
  /\b(?:datos?|cifras?|estad[ií]sticas?|informaci[oó]n)\s+(?:m[aá]s\s+)?(?:actual(?:es|izad[oa]s?)?|recientes?)\b|\b(?:en\s+la\s+actualidad|hoy\s+en\s+d[ií]a|este\s+a[nñ]o|al\s+d[ií]a\s+de\s+hoy)\b/i.test(mensaje)

// Suficiencia del acervo para el contenido: alguna pieza factual del grado
// (no complementaria); las referencias curriculares (programas) no respaldan
// contenido factual por sí solas.
export function suficienciaDelAcervo(e: EvidenciaAcervo | null | undefined): 'suficiente' | 'insuficiente' {
  return e?.piezas.some((p) => !p.complementaria && p.fragmento.autoridad === 'factual') ? 'suficiente' : 'insuficiente'
}

export type PoliticaRecuperacion = { externa: boolean; motivo: 'normativa' | 'vigencia' | 'acervo_insuficiente' | 'acervo_suficiente' | 'nivel0' | 'sin_solicitud' }
export function politicaDeRecuperacion(o: { material: boolean; explicita: boolean; vigencia: boolean; normativa: boolean; nivel0: boolean; acervo: 'suficiente' | 'insuficiente' | 'no_consultado' }): PoliticaRecuperacion {
  if (o.normativa) return { externa: o.nivel0, motivo: 'normativa' }
  if (o.vigencia) return { externa: true, motivo: 'vigencia' }
  if (o.explicita) return o.acervo === 'suficiente' ? { externa: false, motivo: 'acervo_suficiente' } : { externa: true, motivo: 'acervo_insuficiente' }
  // Sin petición explícita: un material usa el acervo; otra consulta conserva la intención de Nivel0.
  if (!o.material && o.nivel0) return { externa: true, motivo: 'nivel0' }
  return { externa: false, motivo: 'sin_solicitud' }
}

export const lineaPoliticaFuentes = (p: PoliticaRecuperacion, o: Parameters<typeof politicaDeRecuperacion>[0], fase: 'intencion' | 'acervo') =>
  `[FUENTES_POLITICA] fase=${fase} material=${o.material ? 'si' : 'no'} explicita=${o.explicita ? 'si' : 'no'} vigencia=${o.vigencia ? 'si' : 'no'} normativa=${o.normativa ? 'si' : 'no'} nivel0=${o.nivel0 ? 'si' : 'no'} acervo=${o.acervo} externa=${p.externa ? 'si' : 'no'} motivo=${p.motivo}`
