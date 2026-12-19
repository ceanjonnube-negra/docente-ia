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

export const runtime = 'nodejs'
export const maxDuration = 300

export async function POST(): Promise<Response> {
  if (process.env.VERCEL_ENV !== 'preview' || process.env.VERCEL_GIT_COMMIT_REF !== 'feat/chat-optimizacion-costos' || process.env.REFERENCIAS_CARGA_PREVIEW !== '1'
    || !process.env.NEXT_PUBLIC_SUPABASE_URL?.includes('wxmnnielzngutntdpect')) return new Response('No disponible.', { status: 404 })
  const sb = createClient(process.env.NEXT_PUBLIC_SUPABASE_URL!, process.env.SUPABASE_SERVICE_ROLE_KEY!, { auth: { persistSession: false } })
  const reporte = await sincronizarReferencias(sb)
  return Response.json(reporte, { headers: { 'Cache-Control': 'no-store' } })
}
