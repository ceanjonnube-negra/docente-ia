// app/api/vigilancia/ejecutar/recopilacion/route.ts
//
// Cron de recopilación (sin IA): todas las fuentes activas con el motor
// existente (../route.ts), primero las de corrida más antigua y con límite de
// tiempo; lo que no alcanza se retoma en la siguiente corrida. Vercel inyecta
// CRON_SECRET (nunca se lee aquí). Conserva VIGILANCIA_ACTIVA y descarta
// cualquier parámetro: nunca ejecuta la etapa de inteligencia.

import { GET as ejecutar } from '../route'

export const runtime = 'nodejs'
export const maxDuration = 300

export async function GET(request: Request): Promise<Response> {
  const url = new URL(request.url)
  url.pathname = '/api/vigilancia/ejecutar'
  url.search = ''
  return ejecutar(new Request(url, { method: 'GET', headers: request.headers }))
}
