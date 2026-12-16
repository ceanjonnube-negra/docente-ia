// app/api/vigilancia/ejecutar/dof-sumario/route.ts
//
// Ruta fija de UNA fuente (dof-sumario) para el cron de Vercel: un cron solo
// se declara por ruta, y Vercel le inyecta CRON_SECRET (nunca se lee ni se
// escribe aquí). Reutiliza la ejecución existente (../route.ts) con
// ?fuente=dof-sumario y conserva sus protecciones (VIGILANCIA_ACTIVA y
// CRON_SECRET). Cualquier otro parámetro se descarta: esta ruta nunca
// ejecuta la etapa de inteligencia ni otra fuente.

import { GET as ejecutar } from '../route'

export const runtime = 'nodejs'
export const maxDuration = 300

export async function GET(request: Request): Promise<Response> {
  const url = new URL(request.url)
  url.pathname = '/api/vigilancia/ejecutar'
  url.search = '?fuente=dof-sumario'
  return ejecutar(new Request(url, { method: 'GET', headers: request.headers }))
}
