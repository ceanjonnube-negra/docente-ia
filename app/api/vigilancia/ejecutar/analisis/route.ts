// app/api/vigilancia/ejecutar/analisis/route.ts
//
// Ruta fija de UN ANÁLISIS por corrida para el cron de Vercel (que inyecta
// CRON_SECRET; nunca se lee aquí). Reutiliza la etapa de inteligencia
// existente (../route.ts) con ?etapa=inteligencia&un_analisis=1: ningún
// triaje y como máximo un análisis (el primero de la cola). Conserva
// VIGILANCIA_ACTIVA, VIGILANCIA_IA_ACTIVA, CRON_SECRET, la clave propia, el
// presupuesto mensual y el límite diario. Cualquier otro parámetro se descarta.

import { GET as ejecutar } from '../route'

export const runtime = 'nodejs'
export const maxDuration = 300

export async function GET(request: Request): Promise<Response> {
  const url = new URL(request.url)
  url.pathname = '/api/vigilancia/ejecutar'
  url.search = '?etapa=inteligencia&un_analisis=1'
  return ejecutar(new Request(url, { method: 'GET', headers: request.headers }))
}
