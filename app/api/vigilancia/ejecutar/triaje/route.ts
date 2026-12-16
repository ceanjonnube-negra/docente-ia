// app/api/vigilancia/ejecutar/triaje/route.ts
//
// Ruta fija de SOLO TRIAJE para el cron de Vercel (que inyecta CRON_SECRET;
// nunca se lee aquí). Reutiliza la etapa de inteligencia existente
// (../route.ts) con ?etapa=inteligencia&solo_triaje=1: un lote de triaje y
// ningún análisis. Conserva VIGILANCIA_ACTIVA, VIGILANCIA_IA_ACTIVA,
// CRON_SECRET, la clave propia y el presupuesto mensual. Cualquier otro
// parámetro se descarta.

import { GET as ejecutar } from '../route'

export const runtime = 'nodejs'
export const maxDuration = 300

export async function GET(request: Request): Promise<Response> {
  const url = new URL(request.url)
  url.pathname = '/api/vigilancia/ejecutar'
  url.search = '?etapa=inteligencia&solo_triaje=1'
  return ejecutar(new Request(url, { method: 'GET', headers: request.headers }))
}
