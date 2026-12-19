// app/api/vigilancia/referencias/route.ts
//
// TEMPORAL — carga y verificación del catálogo de documentos de referencia en
// E2E (lib/vigilancia/referencias/sincronizar.ts), por lotes (?identidades=),
// y prueba de recuperación de solo lectura (?probar=1, sin IA). Solo en el
// Preview de la rama feat/chat-optimizacion-costos contra Supabase E2E y con
// REFERENCIAS_CARGA_PREVIEW=1; en cualquier otro entorno responde 404. Se
// elimina al terminar.

import { createClient } from '@supabase/supabase-js'
import { sincronizarReferencias } from '@/lib/vigilancia/referencias/sincronizar'
import { catalogoReferencias, necesitaFundamentacion, recuperarEvidencia, reiniciarCacheReferencias, resolverMenciones } from '@/lib/vigilancia/referencias/consulta'

export const runtime = 'nodejs'
export const maxDuration = 300

const PREGUNTAS: { pregunta: string; fase: number | null }[] = [
  { pregunta: '¿Cuáles son los ejes articuladores del Plan de Estudio?', fase: 4 },
  { pregunta: '¿Cuáles son los campos formativos del plan de estudio?', fase: 4 },
  { pregunta: '¿Qué contenidos de Lenguajes se trabajan sobre la narración?', fase: 4 },
  { pregunta: '¿Qué PDA tiene la fase 6 de Saberes y Pensamiento Científico sobre ecuaciones?', fase: 4 },
  { pregunta: '¿Qué contenidos de la fase 2 trabajan los lenguajes artísticos?', fase: 4 },
  { pregunta: '¿Qué contenidos de Lenguajes se trabajan sobre la narración?', fase: null },
  { pregunta: '¿Qué establece el Acuerdo 10/09/23 sobre la promoción de grado en primaria?', fase: 4 },
  { pregunta: '¿Qué establece el calendario escolar 2026-2027 sobre el fin del ciclo?', fase: 4 },
  { pregunta: '¿Qué establece la Ley General del Sistema para la Carrera de las Maestras y los Maestros sobre la admisión?', fase: 4 },
  { pregunta: '¿Qué decía el Acuerdo 11/03/19 sobre la boleta de evaluación?', fase: 4 },
  { pregunta: '¿Qué es la evaluación formativa?', fase: 4 },
]

export async function POST(request: Request): Promise<Response> {
  if (process.env.VERCEL_ENV !== 'preview' || process.env.VERCEL_GIT_COMMIT_REF !== 'feat/chat-optimizacion-costos' || process.env.REFERENCIAS_CARGA_PREVIEW !== '1'
    || !process.env.NEXT_PUBLIC_SUPABASE_URL?.includes('wxmnnielzngutntdpect')) return new Response('No disponible.', { status: 404 })
  const sb = createClient(process.env.NEXT_PUBLIC_SUPABASE_URL!, process.env.SUPABASE_SERVICE_ROLE_KEY!, { auth: { persistSession: false } })
  const url = new URL(request.url)
  if (url.searchParams.get('probar') === '1') {
    reiniciarCacheReferencias()
    const docs = await catalogoReferencias(sb)
    const resultados = []
    for (const { pregunta, fase } of PREGUNTAS) {
      const menc = resolverMenciones(pregunta, docs)
      const fundamentar = necesitaFundamentacion(pregunta, false, menc)
      const frag = fundamentar ? await recuperarEvidencia(sb, pregunta, docs, menc, { entidades: ['NT'], fase }) : []
      resultados.push({ pregunta, fase, fundamentar, fragmentos: frag.map((f) => ({ doc: f.documento.identidad, vigencia: f.documento.vigencia, anexo: f.unidad.anexo?.nombre ?? null, curricular: !!f.unidad.curricular, encabezado: f.unidad.encabezado, texto: f.unidad.texto.slice(0, 260) })) })
    }
    return Response.json({ catalogo: docs.map((d) => ({ identidad: d.identidad, vigencia: d.vigencia, anexos: d.anexos.length })), resultados }, { headers: { 'Cache-Control': 'no-store' } })
  }
  const identidades = url.searchParams.get('identidades')?.split(',').filter(Boolean)
  const reporte = await sincronizarReferencias(sb, { identidades })
  return Response.json(reporte, { headers: { 'Cache-Control': 'no-store' } })
}
