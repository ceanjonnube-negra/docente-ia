// app/api/documentos-academicos/texto/route.ts
//
// Hito 4d-2 — texto completo de un documento académico para «Copiar».
// Fuente autorizada: el historial del docente (documentos_generados), solo
// si el archivo es suyo, es académico y sigue activo. El texto nunca se
// guarda en la conversación. Sin escritura ni IA.

import { autenticarRequestApi, extraerBearerToken } from '@/lib/server/authApi'
import { clienteServidorArchivos } from '@/lib/documentGen/registroArchivos'
import { textoDeDocumentoAcademico } from '@/lib/asistente/documentoAcademicoChat'

export const runtime = 'nodejs'

const json = (cuerpo: unknown, status = 200) => Response.json(cuerpo, { status, headers: { 'Cache-Control': 'private, no-store' } })

export async function POST(request: Request): Promise<Response> {
  const auth = await autenticarRequestApi(extraerBearerToken(request))
  if (!auth.ok) return json({ error: auth.mensaje }, auth.status)
  let archivoId: unknown
  try {
    archivoId = ((await request.json()) as { archivoId?: unknown })?.archivoId
  } catch {
    return json({ error: 'Solicitud inválida.' }, 400)
  }
  if (typeof archivoId !== 'string') return json({ error: 'Solicitud inválida.' }, 400)
  const r = await textoDeDocumentoAcademico(clienteServidorArchivos(), auth.supabase, auth.user.id, archivoId)
  return r.ok ? json({ texto: r.texto }) : json({ error: r.mensaje }, r.estado)
}
