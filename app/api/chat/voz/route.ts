import { NextRequest, after } from 'next/server'
import { POST as atenderChat } from '../route'
import { atenderVozCancelable } from '@/lib/chat/transporteVoz'

// Solicitudes del modo voz: el MISMO POST de /api/chat (mismo motor,
// autenticación, clasificador, herramientas, prompts y contexto), con
// supportsCancellation en vercel.json — ver lib/chat/transporteVoz.ts.
// Igual que /api/chat (Route Segment Config literal).
export const maxDuration = 180

export async function POST(req: NextRequest) {
  return atenderVozCancelable(req, (r) => atenderChat(r as NextRequest), { proteger: (trabajo) => after(trabajo) })
}
