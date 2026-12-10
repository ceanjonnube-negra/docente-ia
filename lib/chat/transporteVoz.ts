// lib/chat/transporteVoz.ts
//
// Transporte de /api/chat/voz (solo servidor): misma atención que
// /api/chat — el mismo POST, sin otra lógica de chat —, con otro ciclo de
// vida. Esa ruta tiene supportsCancellation en vercel.json: al
// desconectarse el cliente, Vercel avisa por request.signal (la
// cancelación de lib/chat/cancelacionChat.ts detiene el trabajo de IA
// restante) y termina la función, salvo lo protegido con after/waitUntil.
//
// Protección de efectos persistentes: la unidad de trabajo COMPLETA de la
// petición (preparación, herramientas, archivos, registro escolar,
// escrituras en Supabase y el post-proceso del stream) queda protegida
// desde que entra la petición hasta que el stream interno termina. Una
// escritura nunca empieza sin protección y nunca se corta a medias; lo
// que la cancelación detiene son las llamadas de IA y las etapas que aún
// no empezaron (sus verificaciones).
//
// Solo solicitudes de voz: un turno duradero (texto, con requestId o
// protocolo) nunca entra por aquí — su durabilidad no depende de la
// conexión y vive en /api/chat.

export const MENSAJE_RUTA_SOLO_VOZ = 'Esta ruta solo atiende solicitudes del modo voz.'

export type DependenciasVoz = {
  // Mantiene viva la función hasta que el trabajo termine (after()).
  proteger: (trabajo: Promise<unknown>) => void
}

type CuerpoVoz = { channel?: unknown; requestId?: unknown; protocoloTurno?: unknown; mensajeUsuarioId?: unknown; reintentoDe?: unknown }

export function esSolicitudDeVoz(cuerpo: unknown): boolean {
  if (!cuerpo || typeof cuerpo !== 'object') return false
  const c = cuerpo as CuerpoVoz
  return c.channel === 'voice' && c.requestId === undefined && c.protocoloTurno === undefined && c.mensajeUsuarioId === undefined && c.reintentoDe === undefined
}

export async function atenderVozCancelable(req: Request, procesar: (req: Request) => Promise<Response>, deps: DependenciasVoz): Promise<Response> {
  const texto = await req.text()
  let cuerpo: unknown = null
  try { cuerpo = JSON.parse(texto) } catch { /* no es JSON */ }
  if (!esSolicitudDeVoz(cuerpo)) {
    return new Response(JSON.stringify({ error: MENSAJE_RUTA_SOLO_VOZ }), { status: 400, headers: { 'Content-Type': 'application/json; charset=utf-8' } })
  }

  // Protegida desde ANTES de cualquier efecto: se libera solo cuando la
  // atención y su stream interno terminaron (con éxito, error o cancelación).
  let liberar!: () => void
  deps.proteger(new Promise<void>((r) => { liberar = r }))

  // La señal de la petición original (Vercel) o el cierre del stream hacia
  // el cliente cancelan la atención (ver crearControlCancelacion).
  const corte = new AbortController()
  const peticion = new Request(req.url, { method: 'POST', headers: req.headers, body: texto, signal: AbortSignal.any([req.signal, corte.signal]) })
  let respuesta: Response
  try {
    respuesta = await procesar(peticion)
  } catch (e) {
    liberar()
    throw e
  }
  if (!respuesta.body) {
    liberar()
    return respuesta
  }
  return new Response(bombear(respuesta.body, corte, liberar), { status: respuesta.status, headers: respuesta.headers })
}

// El stream interno se consume completo desde el servidor (su post-proceso
// y sus escrituras terminan aunque el cliente ya no lea); a la salida solo
// se reenvía mientras el cliente siga conectado. Si el cliente cancela, se
// pide la cancelación — nunca se corta el stream interno a medias.
function bombear(fuente: ReadableStream<Uint8Array>, corte: AbortController, liberar: () => void): ReadableStream<Uint8Array> {
  let control!: ReadableStreamDefaultController<Uint8Array>
  let conectado = true
  const salida = new ReadableStream<Uint8Array>({
    start(c) { control = c },
    cancel() { conectado = false; corte.abort() },
  })
  const enviar = (accion: () => void) => {
    if (!conectado) return
    try { accion() } catch { conectado = false }
  }
  void (async () => {
    const lector = fuente.getReader()
    try {
      for (;;) {
        const { done, value } = await lector.read()
        if (done) break
        enviar(() => control.enqueue(value))
      }
      enviar(() => control.close())
    } catch (e) {
      enviar(() => control.error(e))
    } finally {
      liberar()
    }
  })()
  return salida
}
