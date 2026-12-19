// app/api/vigilancia/referencias/route.ts
//
// TEMPORAL — carga y verificación del catálogo de documentos de referencia en
// E2E (lib/vigilancia/referencias/sincronizar.ts). Solo en el Preview de la
// rama feat/chat-optimizacion-costos contra Supabase E2E y con
// REFERENCIAS_CARGA_PREVIEW=1; en cualquier otro entorno responde 404. El
// acceso al Preview exige la protección de Vercel. Idempotente (identidad y
// huella). Sin IA. Se elimina al terminar la carga.

import { createClient } from '@supabase/supabase-js'
import { sincronizarReferencias } from '@/lib/vigilancia/referencias/sincronizar'
import { catalogoReferencias, necesitaFundamentacion, recuperarEvidencia, resolverMenciones } from '@/lib/vigilancia/referencias/consulta'

export const runtime = 'nodejs'
export const maxDuration = 300

export async function POST(request: Request): Promise<Response> {
  if (process.env.VERCEL_ENV !== 'preview' || process.env.VERCEL_GIT_COMMIT_REF !== 'feat/chat-optimizacion-costos' || process.env.REFERENCIAS_CARGA_PREVIEW !== '1'
    || !process.env.NEXT_PUBLIC_SUPABASE_URL?.includes('wxmnnielzngutntdpect')) return new Response('No disponible.', { status: 404 })
  const sb = createClient(process.env.NEXT_PUBLIC_SUPABASE_URL!, process.env.SUPABASE_SERVICE_ROLE_KEY!, { auth: { persistSession: false } })
  // ?probar=1: solo lectura — fragmentos recuperados para preguntas de muestra (sin IA).
  if (new URL(request.url).searchParams.get('probar') === '1') {
    const docs = await catalogoReferencias(sb)
    const preguntas = ['¿Qué establece el Acuerdo 10/09/23 sobre la promoción de los alumnos de primaria?', '¿Qué dice el Plan de Estudio 2022 sobre los ejes articuladores?', '¿Cuándo terminan las clases del ciclo escolar 2026-2027?', '¿Qué es la evaluación formativa?']
    const resultados = []
    for (const p of preguntas) {
      const menc = resolverMenciones(p, docs)
      const fundamentar = necesitaFundamentacion(p, false, menc)
      const frag = fundamentar ? await recuperarEvidencia(sb, p, docs, menc, { entidades: ['NT'], fase: 4 }) : []
      resultados.push({ pregunta: p, fundamentar, mencionados: menc.map((d) => d.identidad), fragmentos: frag.map((f) => ({ doc: f.documento.identidad, encabezado: f.unidad.encabezado, puntaje: Math.round(f.puntaje * 100) / 100, texto: f.unidad.texto.slice(0, 220) })) })
    }
    return Response.json({ catalogo: docs.length, resultados }, { headers: { 'Cache-Control': 'no-store' } })
  }
  const reporte = await sincronizarReferencias(sb)
  return Response.json(reporte, { headers: { 'Cache-Control': 'no-store' } })
}
