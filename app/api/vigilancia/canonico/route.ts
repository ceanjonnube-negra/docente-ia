// app/api/vigilancia/canonico/route.ts
//
// Relleno determinista del texto canónico (sin IA), SOLO en Preview (E2E).
// Idempotente y reanudable: POST ?limite=N crea como máximo N objetos y
// verifica los existentes; nunca sobrescribe ni toca originales, análisis o
// historial. En producción el texto canónico lo crean la etapa de
// inteligencia y la primera consulta (mismas funciones).

import { clienteServidorArchivos } from '@/lib/documentGen/registroArchivos'
import { rellenarCanonicos } from '@/lib/vigilancia/canonicoServidor'

export const maxDuration = 300

export async function POST(request: Request) {
  if (process.env.VERCEL_ENV !== 'preview') return new Response('No disponible.', { status: 404 })
  const limite = Math.max(1, Math.min(25, Number(new URL(request.url).searchParams.get('limite') ?? 10) || 10))
  try {
    const r = await rellenarCanonicos(clienteServidorArchivos(), limite)
    console.log(`[CANONICO] relleno extractor=${r.extractor} revisadas=${r.revisadas} creadas=${r.creadas} existentes=${r.existentes} conflictos=${r.conflictos} sin_original=${r.sin_original}`)
    return Response.json(r)
  } catch (e) {
    console.error('[CANONICO] error', (e as Error).message)
    return Response.json({ error: 'No se pudo completar el relleno.' }, { status: 500 })
  }
}
