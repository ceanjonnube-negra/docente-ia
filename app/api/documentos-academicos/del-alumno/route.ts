// app/api/documentos-academicos/del-alumno/route.ts
//
// Hito 4d-3 — documentos académicos vigentes de un alumno para Lista (solo
// lectura). La lógica vive en lib/documentGen/documentosAcademicosDeAlumno.ts.

import { autenticarRequestApi, extraerBearerToken } from '@/lib/server/authApi'
import { clienteServidorArchivos } from '@/lib/documentGen/registroArchivos'
import { documentosAcademicosDeAlumno } from '@/lib/documentGen/documentosAcademicosDeAlumno'

export const runtime = 'nodejs'

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const json = (cuerpo: unknown, status = 200) => Response.json(cuerpo, { status, headers: { 'Cache-Control': 'private, no-store' } })

export async function POST(request: Request): Promise<Response> {
  const auth = await autenticarRequestApi(extraerBearerToken(request))
  if (!auth.ok) return json({ error: auth.mensaje }, auth.status)
  let alumnoId: unknown
  try { alumnoId = ((await request.json()) as { alumnoId?: unknown })?.alumnoId } catch { return json({ error: 'Solicitud inválida.' }, 400) }
  if (typeof alumnoId !== 'string' || !UUID.test(alumnoId)) return json({ error: 'Solicitud inválida.' }, 400)
  try {
    return json({ documentos: await documentosAcademicosDeAlumno(auth.supabase, clienteServidorArchivos(), auth.user.id, alumnoId) })
  } catch {
    return json({ error: 'No se pudieron consultar los documentos.' }, 502)
  }
}
