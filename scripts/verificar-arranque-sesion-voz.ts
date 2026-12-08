// Arranque autenticado y limpieza de la voz — sin red, sin WebRTC real y
// sin IA. Entorno de navegador simulado (micrófono, RTCPeerConnection,
// DataChannel, <audio>, fetch) y el AsistenteService real:
//   - la sesión se verifica ANTES de pedir el micrófono;
//   - sin sesión ≠ sesión no verificable ≠ fallo técnico (aviso distinto);
//   - cualquier fallo después de abrir el micrófono libera TODO (pistas,
//     PeerConnection, canal, elemento de audio) y motorVoz queda en null;
//   - la limpieza es idempotente.
//   npx tsx scripts/verificar-arranque-sesion-voz.ts

export {}

process.env.NEXT_PUBLIC_SUPABASE_URL = 'https://prueba.supabase.co'
process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY = 'anon-prueba'

let fallos = 0
let total = 0
function verificar(ok: boolean, nombre: string) {
  total++
  if (!ok) fallos++
  console.log(`${ok ? '✓' : '✗'} ${nombre}`)
}

// ---------- Navegador simulado ----------
class Pista { detenciones = 0; readyState = 'live'; enabled = true; muted = false; stop() { this.detenciones++; this.readyState = 'ended' } }
let pistas: Pista[] = []
let getUserMediaLlamadas = 0
const almacen = new Map<string, string>()
const g = globalThis as Record<string, unknown>
g.window = globalThis
g.location = { search: '', href: 'http://localhost/', origin: 'http://localhost', pathname: '/' }
g.localStorage = { getItem: (k: string) => almacen.get(k) ?? null, setItem: (k: string, v: string) => { almacen.set(k, v) }, removeItem: (k: string) => { almacen.delete(k) }, clear: () => almacen.clear(), key: () => null, length: 0 }
g.addEventListener = () => {}
g.removeEventListener = () => {}
Object.defineProperty(globalThis, 'navigator', {
  configurable: true,
  value: { userAgent: 'prueba', onLine: true, mediaDevices: { getUserMedia: async () => { getUserMediaLlamadas++; const p = new Pista(); pistas.push(p); return { id: 's', getAudioTracks: () => [p], getTracks: () => [p] } } } },
})
type ElementoAudio = { srcObject: unknown; retirado: boolean; autoplay?: boolean; style: Record<string, string>; setAttribute: () => void; remove: () => void; play: () => Promise<void> }
let audios: ElementoAudio[] = []
g.document = {
  hidden: false, visibilityState: 'visible',
  addEventListener: () => {}, removeEventListener: () => {},
  body: { appendChild: () => {} },
  createElement: () => { const a: ElementoAudio = { srcObject: null, retirado: false, style: {}, setAttribute: () => {}, remove: () => { a.retirado = true }, play: async () => {} }; audios.push(a); return a },
}

// RTCPeerConnection con fallas inyectables por etapa.
type Falla = 'ninguna' | 'peerconnection' | 'sdp' | 'canal'
let falla: Falla = 'ninguna'
class Canal { readyState = 'connecting'; cerrado = 0; private escuchas: (() => void)[] = []; onmessage: unknown; onerror: unknown; onclose: unknown
  addEventListener(tipo: string, f: () => void) { if (tipo === 'open') this.escuchas.push(f) }
  abrir() { this.readyState = 'open'; this.escuchas.forEach((f) => f()) }
  close() { this.cerrado++; this.readyState = 'closed' } }
class PC { cerrada = 0; connectionState = 'new'; iceConnectionState = 'new'; iceGatheringState = 'complete'; signalingState = 'stable'; localDescription: { sdp: string } | null = null
  canal: Canal | null = null; onconnectionstatechange: (() => void) | null = null; ontrack: unknown; onsignalingstatechange: unknown; onicegatheringstatechange: unknown; oniceconnectionstatechange: unknown
  constructor() { if (falla === 'peerconnection') throw new Error('RTCPeerConnection no disponible'); pcs.push(this) }
  addTrack() {} addEventListener() {} removeEventListener() {} getSenders() { return [] }
  createDataChannel() { this.canal = new Canal(); return this.canal }
  async createOffer() { return { type: 'offer', sdp: 'v=0 oferta' } }
  async setLocalDescription(o: { sdp: string }) { this.localDescription = o }
  async setRemoteDescription() {
    if (falla === 'canal') { this.connectionState = 'failed'; this.onconnectionstatechange?.(); return }
    this.connectionState = 'connected'; setTimeout(() => this.canal?.abrir(), 0)
  }
  async getStats() { return new Map() }
  close() { this.cerrada++; this.connectionState = 'closed' } }
let pcs: PC[] = []
g.RTCPeerConnection = PC

// fetch: token del servidor y SDP de OpenAI.
let tokenFalla = false
let llamadasToken = 0
globalThis.fetch = (async (entrada: RequestInfo | URL) => {
  const url = typeof entrada === 'string' ? entrada : entrada instanceof URL ? entrada.href : entrada.url
  if (url.includes('/api/realtime-token')) { llamadasToken++; return tokenFalla ? new Response(JSON.stringify({ error: 'fallo' }), { status: 500 }) : new Response(JSON.stringify({ value: 'ek_prueba', model: 'gpt-realtime' }), { status: 200 }) }
  if (url.includes('api.openai.com/v1/realtime/calls')) return falla === 'sdp' ? new Response('rechazado', { status: 400 }) : new Response('v=0 respuesta', { status: 201 })
  return new Response(JSON.stringify([]), { status: 200, headers: { 'content-type': 'application/json' } })
}) as typeof fetch

;(async () => {
  const { supabase } = await import('../lib/supabaseClient')
  const { AsistenteService } = await import('../lib/asistente/AsistenteService')
  const { MotorOpenAIRealtime } = await import('../lib/asistente/motores/motorOpenAIRealtime')
  const servicio = AsistenteService as unknown as Record<string, unknown> & { activarModoVoz: () => Promise<void>; desactivarModoVoz: () => Promise<void>; obtenerSnapshot: () => { avisoVoz: string | null; modoVoz: boolean; estadoMotor: string } }
  const auth = supabase.auth as unknown as { getSession: () => Promise<unknown> }
  const SESION = { data: { session: { access_token: 'token-real', user: { id: 'u1', email: 'd@prueba.mx' } } }, error: null }
  const reiniciar = () => { pistas = []; pcs = []; audios = []; getUserMediaLlamadas = 0; llamadasToken = 0; falla = 'ninguna'; tokenFalla = false }
  const todoLiberado = () => pistas.length > 0 && pistas.every((p) => p.detenciones >= 1 && p.readyState === 'ended')
    && pcs.every((p) => p.cerrada >= 1) && pcs.every((p) => !p.canal || p.canal.cerrado >= 1) && audios.every((a) => a.retirado && a.srcObject === null)

  // A. Sin sesión en este origen.
  reiniciar()
  auth.getSession = async () => ({ data: { session: null }, error: null })
  await servicio.activarModoVoz()
  const a = servicio.obtenerSnapshot()
  verificar(getUserMediaLlamadas === 0 && llamadasToken === 0 && a.avisoVoz === 'Inicia sesión para usar la voz.' && !a.modoVoz && servicio.motorVoz === null,
    `A. Sin sesión: 0 getUserMedia, 0 /api/realtime-token, aviso «${a.avisoVoz}», motorVoz null`)

  // B. Error al verificar la sesión (red/Supabase).
  reiniciar()
  auth.getSession = async () => ({ data: { session: null }, error: { name: 'AuthRetryableFetchError', message: 'Failed to fetch', status: 0 } })
  await servicio.activarModoVoz()
  const b = servicio.obtenerSnapshot()
  verificar(getUserMediaLlamadas === 0 && llamadasToken === 0 && b.avisoVoz === 'No pude verificar tu sesión. Revisa tu conexión y toca para reintentar.' && (b.avisoVoz as string) !== 'Inicia sesión para usar la voz.',
    `B. Error al verificar: 0 getUserMedia, aviso de conexión «${b.avisoVoz}» (no se presenta como logout)`)
  reiniciar()
  // Lanza solo en la lectura del arranque de la voz; el resto de la app
  // (abrirPanel, perfil), que también lee la sesión, recibe «sin sesión».
  auth.getSession = async () => { if (new Error().stack?.includes('MotorOpenAIRealtime')) throw new Error('excepción inesperada'); return { data: { session: null }, error: null } }
  await servicio.activarModoVoz()
  verificar(getUserMediaLlamadas === 0 && servicio.obtenerSnapshot().avisoVoz === 'No pude verificar tu sesión. Revisa tu conexión y toca para reintentar.', 'B2. Si getSession() lanza: mismo trato que un error de verificación')

  // C. Sesión válida: camino normal completo.
  reiniciar()
  auth.getSession = async () => SESION
  await servicio.activarModoVoz()
  const c = servicio.obtenerSnapshot()
  verificar(getUserMediaLlamadas === 1 && llamadasToken === 1 && pcs.length === 1 && c.modoVoz && c.estadoMotor === 'activo' && servicio.motorVoz !== null && pistas[0].readyState === 'live',
    'C. Sesión válida: sesión → micrófono → token → WebRTC → canal abierto; modo voz activo con el micrófono vivo')
  await servicio.desactivarModoVoz()
  verificar(pistas[0].readyState === 'ended' && pcs[0].cerrada >= 1 && servicio.motorVoz === null, 'C2. Terminar la voz libera micrófono y conexión, como siempre')

  // D. Fallos después de abrir el micrófono: todo se libera.
  const casos: [string, () => void][] = [
    ['token del servidor (HTTP 500)', () => { tokenFalla = true }],
    ['creación del PeerConnection', () => { falla = 'peerconnection' }],
    ['SDP/answer de Realtime (HTTP 400)', () => { falla = 'sdp' }],
    ['DataChannel/conexión (connectionState=failed)', () => { falla = 'canal' }],
  ]
  for (const [nombre, preparar] of casos) {
    reiniciar()
    auth.getSession = async () => SESION
    preparar()
    await servicio.activarModoVoz()
    const d = servicio.obtenerSnapshot()
    verificar(getUserMediaLlamadas === 1 && todoLiberado() && servicio.motorVoz === null && !d.modoVoz && d.avisoVoz === 'No se pudo conectar la voz. Toca para reintentar.',
      `D. Fallo en ${nombre}: ${pistas.length} pista(s) detenida(s), ${pcs.length} PeerConnection cerrada(s), canal y <audio> liberados, motorVoz null, aviso técnico`)
  }

  // E. Doble limpieza: detener() tras un arranque fallido no lanza ni repite efectos.
  reiniciar()
  auth.getSession = async () => SESION
  falla = 'sdp'
  const motor = new MotorOpenAIRealtime()
  let error: unknown = null
  await motor.iniciar({ pantalla: 'prueba' }, []).catch((e) => { error = e })
  const detencionesTrasFallo = pistas.map((p) => p.detenciones).join(',')
  let lanzo = false
  try { await motor.detener(); await motor.detener() } catch { lanzo = true }
  verificar(!!error && todoLiberado() && !lanzo && pistas.map((p) => p.detenciones).join(',') === detencionesTrasFallo,
    'E. Limpieza idempotente: iniciar() fallido ya liberó todo; detener() dos veces después no lanza ni vuelve a detener pistas')

  console.log(`\n${total - fallos}/${total} verificaciones correctas`)
  process.exit(fallos ? 1 : 0)
})()
