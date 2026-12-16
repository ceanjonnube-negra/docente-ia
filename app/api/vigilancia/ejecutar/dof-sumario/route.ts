// app/api/vigilancia/ejecutar/dof-sumario/route.ts
//
// Ruta fija de UNA fuente (dof-sumario) para el cron de Vercel (ver
// ../fuenteFija.ts): solo esta fuente, nunca la etapa de inteligencia.

import { ejecutarFuenteFija } from '../fuenteFija'

export const runtime = 'nodejs'
export const maxDuration = 300

export async function GET(request: Request): Promise<Response> {
  return ejecutarFuenteFija(request, 'dof-sumario')
}
