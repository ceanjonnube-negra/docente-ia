// app/api/vigilancia/ejecutar/fuenteFija.ts
//
// Ejecución de UNA fuente desde una ruta fija (para el cron de Vercel, que
// inyecta CRON_SECRET; nunca se lee aquí). Reutiliza la ejecución existente
// (./route.ts) con ?fuente=<clave> y conserva sus protecciones
// (VIGILANCIA_ACTIVA y CRON_SECRET). Cualquier otro parámetro se descarta:
// nunca ejecuta la etapa de inteligencia ni otra fuente.

import { GET as ejecutar } from './route'

export function ejecutarFuenteFija(request: Request, clave: string): Promise<Response> {
  const url = new URL(request.url)
  url.pathname = '/api/vigilancia/ejecutar'
  url.search = `?fuente=${encodeURIComponent(clave)}`
  return ejecutar(new Request(url, { method: 'GET', headers: request.headers }))
}
