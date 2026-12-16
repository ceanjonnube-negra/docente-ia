// app/api/vigilancia/ejecutar/inteligencia/route.ts
//
// Cron de inteligencia central: triaje (Haiku) y análisis (Sonnet) con el
// motor existente (../route.ts) en modo automático: por corrida, hasta 5
// lotes de triaje y 5 análisis, además del límite diario y el presupuesto
// mensual de la base, la elegibilidad del servidor y la recuperación de
// reservas huérfanas. Vercel inyecta CRON_SECRET (nunca se lee aquí).
// Conserva VIGILANCIA_ACTIVA, VIGILANCIA_IA_ACTIVA y la clave propia;
// descarta cualquier otro parámetro.

import { GET as ejecutar } from '../route'

export const runtime = 'nodejs'
export const maxDuration = 300

export async function GET(request: Request): Promise<Response> {
  const url = new URL(request.url)
  url.pathname = '/api/vigilancia/ejecutar'
  url.search = '?etapa=inteligencia&automatica=1'
  return ejecutar(new Request(url, { method: 'GET', headers: request.headers }))
}
