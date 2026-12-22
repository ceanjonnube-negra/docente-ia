// lib/verificacion/evidenciaBajoDemanda.ts
//
// Búsqueda de respaldo para una corrección del verificador, SOLO en el
// acervo autorizado y sin IA. Reutiliza la recuperación de F2: índice
// buscar_acervo, pertinencia (al menos dos términos de la consulta como
// palabras completas) y prioridad por grado, fase y nivel del contexto.
// Únicamente autoridad factual (lo curricular no respalda hechos) y solo
// donde el acervo está activo (acervoActivo); fuera de ahí no busca.

import type { SupabaseClient } from '@supabase/supabase-js'
import { acervoActivo, extracto, priorizarPorNivel, terminosPresentes, type ContextoEducativo, type PiezaEvidencia } from '@/lib/acervo/evidencia'
import { buscarAcervo, terminosDeConsulta } from '@/lib/acervo/recuperar'

export function buscadorDelAcervo(sb: SupabaseClient, contexto: ContextoEducativo, env = process.env): ((consulta: string) => Promise<PiezaEvidencia[]>) | undefined {
  if (!acervoActivo(env)) return undefined
  return async (consulta) => {
    const terminos = terminosDeConsulta(consulta)
    if (terminos.length < 2) return []
    const lista = await buscarAcervo(sb, consulta, { fase: contexto.fase, autoridad: 'factual', limite: 8 })
    const pertinentes = lista.filter((f) => terminosPresentes(`${f.encabezado} ${f.texto}`, terminos).length >= 2)
    return priorizarPorNivel(pertinentes, terminos, contexto, 2).map((f, i) => ({ clave: `R${i + 1}`, fragmento: f, extracto: extracto(f.texto, terminosPresentes(f.texto, terminos)) }))
  }
}
