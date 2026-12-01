// app/api/documentos-academicos/limpieza/route.ts
//
// Limpieza física de documentos académicos en 'eliminando' (ver
// lib/documentGen/limpiezaArchivosAcademicos.ts).
//   GET  — proceso programado (Vercel Cron, vercel.json). Exige
//          Authorization: Bearer <CRON_SECRET>; sin CRON_SECRET configurado
//          no hace nada (falla cerrada). Lote global limitado.
//   POST — inmediatamente después de una eliminación autorizada, con la
//          sesión del docente: solo sus propios archivos.
// Todo se espera antes de responder (sin tareas sueltas que una función
// serverless pueda interrumpir).

import { timingSafeEqual } from 'node:crypto'
import { autenticarRequestApi, extraerBearerToken } from '@/lib/server/authApi'
import { clienteServidorArchivos } from '@/lib/documentGen/registroArchivos'
import { limpiarArchivosAcademicosPendientes } from '@/lib/documentGen/limpiezaArchivosAcademicos'

export const runtime = 'nodejs'
export const maxDuration = 60

const json = (cuerpo: unknown, status = 200) => Response.json(cuerpo, { status, headers: { 'Cache-Control': 'no-store' } })

function secretoValido(recibido: string | null): boolean {
  const esperado = process.env.CRON_SECRET
  if (!esperado || esperado.length < 16 || !recibido) return false
  const a = Buffer.from(recibido)
  const b = Buffer.from(esperado)
  return a.length === b.length && timingSafeEqual(a, b)
}

export async function GET(request: Request): Promise<Response> {
  if (!process.env.CRON_SECRET) return json({ error: 'Limpieza programada no configurada.' }, 503)
  if (!secretoValido(extraerBearerToken(request))) return json({ error: 'No autorizado.' }, 401)
  try {
    return json(await limpiarArchivosAcademicosPendientes(clienteServidorArchivos(), { limite: 200 }))
  } catch (e) {
    console.error('[LIMPIEZA_ACADEMICOS] programada:', e instanceof Error ? e.message : e)
    return json({ error: 'La limpieza no pudo completarse; se reintentará.' }, 500)
  }
}

export async function POST(request: Request): Promise<Response> {
  const auth = await autenticarRequestApi(extraerBearerToken(request))
  if (!auth.ok) return json({ error: auth.mensaje }, auth.status)
  try {
    return json(await limpiarArchivosAcademicosPendientes(clienteServidorArchivos(), { docenteId: auth.user.id, limite: 100 }))
  } catch (e) {
    console.error('[LIMPIEZA_ACADEMICOS] inmediata:', e instanceof Error ? e.message : e)
    return json({ error: 'La limpieza no pudo completarse; se reintentará automáticamente.' }, 500)
  }
}
