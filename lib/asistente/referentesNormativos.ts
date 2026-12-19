// lib/asistente/referentesNormativos.ts

import { leerFuenteConfirmada, type FuenteNormativa, type FuenteOpcionesNormativas, type FuenteReferenciaOficial } from './fuentesConfirmadas'
import type { MensajeConversacion } from './tipos'

// Referencias normativas del historial (consulta normativa, 3B-3b): las
// entregas de novedades, las fuentes normativas usadas y las alternativas de
// una aclaración («¿a cuál te refieres?»), en UNA lista de la
// más reciente a la más antigua (el orden decide a qué se refiere «ese
// acuerdo»). Incluye los documentos oficiales de referencia usados en
// consultas ordinarias: cualquier fuente oficial confirmada de la
// conversación es referente, sea cual sea su procedencia. Solo referencias:
// el servidor las verifica en la base.
export type ReferenteNormativo = { entrega: string } | { fuente: FuenteNormativa } | { opciones: FuenteOpcionesNormativas } | { referencia: FuenteReferenciaOficial }
export function referentesNormativosDelHistorial(historial: MensajeConversacion[]): ReferenteNormativo[] {
  const r: ReferenteNormativo[] = []
  for (const m of [...historial].reverse()) {
    for (const f of m.fuentesConfirmadas ?? []) {
      if (f.tipo === 'normativa') r.push({ fuente: f })
      if (f.tipo === 'normativa_opciones') r.push({ opciones: f })
      if (f.tipo === 'referencia_oficial') r.push({ referencia: f })
    }
    if (m.novedadesOficiales?.entrega) r.push({ entrega: m.novedadesOficiales.entrega })
    if (r.length >= 6) break
  }
  return r.slice(0, 6)
}

// Referencia oficial más reciente de la lista (si lo más reciente es una):
// referente de una continuación («lo que me acabas de explicar»).
export function referenciaOficialMasReciente(referentes: unknown): FuenteReferenciaOficial | null {
  const primero = Array.isArray(referentes) ? referentes[0] : null
  const f = leerFuenteConfirmada((primero as { referencia?: unknown } | null)?.referencia)
  return f?.tipo === 'referencia_oficial' ? f : null
}

