// lib/asistente/referentesNormativos.ts

import type { FuenteNormativa, FuenteOpcionesNormativas } from './fuentesConfirmadas'
import type { MensajeConversacion } from './tipos'

// Referencias normativas del historial (consulta normativa, 3B-3b): las
// entregas de novedades, las fuentes normativas usadas y las alternativas de
// una aclaración («¿a cuál te refieres?»), en UNA lista de la
// más reciente a la más antigua (el orden decide a qué se refiere «ese
// acuerdo»). Solo referencias: el servidor las verifica en la base.
export type ReferenteNormativo = { entrega: string } | { fuente: FuenteNormativa } | { opciones: FuenteOpcionesNormativas }
export function referentesNormativosDelHistorial(historial: MensajeConversacion[]): ReferenteNormativo[] {
  const r: ReferenteNormativo[] = []
  for (const m of [...historial].reverse()) {
    for (const f of m.fuentesConfirmadas ?? []) {
      if (f.tipo === 'normativa') r.push({ fuente: f })
      if (f.tipo === 'normativa_opciones') r.push({ opciones: f })
    }
    if (m.novedadesOficiales?.entrega) r.push({ entrega: m.novedadesOficiales.entrega })
    if (r.length >= 6) break
  }
  return r.slice(0, 6)
}

