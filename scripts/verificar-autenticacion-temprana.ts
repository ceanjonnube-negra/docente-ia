// Autenticación temprana del motor IA — sin red y sin IA real. Llama a los
// POST reales de /api/chat y /api/calendario/analizar con un fetch simulado
// que registra cada llamada (Supabase Auth, PostgREST, Anthropic): sin
// sesión válida debe haber 401 JSON antes de cualquier extracción, consulta
// o modelo; con sesión válida el flujo sigue como siempre.
//   npx tsx scripts/verificar-autenticacion-temprana.ts

export {}

process.env.NEXT_PUBLIC_SUPABASE_URL = 'https://prueba.supabase.co'
process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY = 'anon-prueba'
process.env.SUPABASE_SERVICE_ROLE_KEY = 'servicio-prueba'
process.env.ANTHROPIC_API_KEY = 'prueba-sin-red'
process.env.OPENAI_API_KEY = 'prueba-sin-red'

let fallos = 0
let total = 0
function verificar(ok: boolean, nombre: string) {
  total++
  if (!ok) fallos++
  console.log(`${ok ? '✓' : '✗'} ${nombre}`)
}

const USUARIO_A = '00000000-0000-4000-8000-00000000000a'
const USUARIO_B = '00000000-0000-4000-8000-00000000000b'
type Llamada = { url: string; auth: string | null }
let llamadas: Llamada[] = []
const json = (cuerpo: unknown, status = 200) => new Response(JSON.stringify(cuerpo), { status, headers: { 'content-type': 'application/json' } })

globalThis.fetch = (async (entrada: RequestInfo | URL, init?: RequestInit) => {
  const url = typeof entrada === 'string' ? entrada : entrada instanceof URL ? entrada.href : entrada.url
  const cabeceras = new Headers(init?.headers ?? (entrada instanceof Request ? entrada.headers : undefined))
  const auth = cabeceras.get('authorization')
  llamadas.push({ url, auth })
  if (url.includes('/auth/v1/user')) {
    if (auth === 'Bearer cuelga') return new Promise<Response>(() => {})
    if (auth === 'Bearer valido-A') return json({ id: USUARIO_A, aud: 'authenticated', role: 'authenticated', email: 'a@prueba.mx', app_metadata: {}, user_metadata: {}, created_at: '2026-01-01T00:00:00Z' })
    return json({ code: 401, msg: 'invalid JWT' }, 401)
  }
  if (url.includes('api.anthropic.com') || url.includes('api.openai.com')) {
    return json({ type: 'error', error: { type: 'invalid_request_error', message: 'prueba sin red' } }, 400)
  }
  if (url.includes('prueba.supabase.co')) return json([])
  return json({}, 404)
}) as typeof fetch

const ia = () => llamadas.filter((l) => l.url.includes('api.anthropic.com') || l.url.includes('api.openai.com')).length
const auths = () => llamadas.filter((l) => l.url.includes('/auth/v1/user')).length
const datos = () => llamadas.filter((l) => l.url.includes('/rest/v1/')).length
const peticion = (ruta: string, cuerpo: Record<string, unknown>) => new Request(`http://localhost${ruta}`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(cuerpo) })
const WORD = 'application/vnd.openxmlformats-officedocument.wordprocessingml.document'
const BASURA = Buffer.from('no es un documento de Word').toString('base64')

;(async () => {
  const chat = await import('../app/api/chat/route')
  const calendario = await import('../app/api/calendario/analizar/route')
  const enviar = async (fn: (r: never) => Promise<Response>, ruta: string, cuerpo: Record<string, unknown>) => {
    llamadas = []
    const r = await fn(peticion(ruta, cuerpo) as never)
    const texto = await r.text()
    let cuerpoJson: { error?: string } | null = null
    try { cuerpoJson = JSON.parse(texto) } catch { /* no era JSON */ }
    return { status: r.status, tipo: r.headers.get('content-type') ?? '', cuerpo: cuerpoJson, ia: ia(), auths: auths(), datos: datos() }
  }
  const sinSesion = (r: Awaited<ReturnType<typeof enviar>>) => r.status === 401 && r.tipo.includes('application/json') && r.cuerpo?.error === 'Inicia sesión para usar el asistente.' && r.ia === 0 && r.datos === 0

  // /api/chat
  const a = await enviar(chat.POST, '/api/chat', { mensaje: 'Hola, ¿qué puedes hacer?', historial: [] })
  verificar(sinSesion(a) && a.auths === 0, `A. Sin token: 401 JSON, sin Supabase, sin IA y sin stream (status ${a.status}, IA ${a.ia}, auth ${a.auths})`)
  const b = await enviar(chat.POST, '/api/chat', { mensaje: 'Hola', historial: [], accessToken: 'falso' })
  verificar(sinSesion(b) && b.auths === 1, `B. Token inválido: una sola validación, 401 JSON y 0 IA (status ${b.status}, IA ${b.ia}, auth ${b.auths})`)
  // Hardening pendiente (documentado): con conversacionId, el turno durable
  // intenta adquirir_turno_chat con ese token antes del guard; Supabase la
  // rechaza por el JWT y el guard responde 401. Nunca hay IA ni datos.
  const b2 = await enviar(chat.POST, '/api/chat', { mensaje: 'Hola', historial: [], accessToken: 'falso', conversacionId: USUARIO_B })
  const rest = llamadas.filter((l) => l.url.includes('/rest/v1/'))
  verificar(b2.status === 401 && b2.cuerpo?.error === 'Inicia sesión para usar el asistente.' && b2.ia === 0 && b2.auths === 1 && rest.length === 1 && rest[0].url.includes('/rpc/adquirir_turno_chat') && rest[0].auth === 'Bearer falso',
    `B2. Token inválido con conversación: solo la RPC de turno con ese token (rechazada por Supabase), 401 y 0 IA (REST ${rest.length})`)
  const t0 = Date.now()
  const c = await enviar(chat.POST, '/api/chat', { mensaje: 'Hola', historial: [], accessToken: 'cuelga' })
  verificar(sinSesion(c) && c.auths === 1, `C. Auth sin respuesta: fail-closed por tiempo, 401 y 0 IA (${Math.round((Date.now() - t0) / 1000)} s)`)
  const adjuntos = await Promise.all([
    enviar(chat.POST, '/api/chat', { mensaje: 'Revisa este documento', imagenBase64: BASURA, imagenTipo: WORD, nombreArchivo: 'x.docx' }),
    enviar(chat.POST, '/api/chat', { mensaje: 'Revisa este PDF', imagenBase64: BASURA, imagenTipo: 'application/pdf', nombreArchivo: 'x.pdf' }),
    enviar(chat.POST, '/api/chat', { mensaje: 'Mira esta foto', imagenBase64: BASURA, imagenTipo: 'image/png' }),
  ])
  verificar(adjuntos.every(sinSesion), `F. Sin token con Word, PDF o imagen: 401 sin procesar el adjunto (${adjuntos.map((r) => r.status).join('/')})`)
  const e = await enviar(chat.POST, '/api/chat', { mensaje: 'Revisa este documento', imagenBase64: BASURA, imagenTipo: WORD, nombreArchivo: 'x.docx', accessToken: 'valido-A' })
  verificar(e.status !== 401 && e.status >= 400 && e.ia === 0 && e.auths === 1 && typeof e.cuerpo?.error === 'string', `E. Token válido + Word ilegible: pasa la sesión y falla en la validación del adjunto, sin IA (status ${e.status}: «${e.cuerpo?.error?.slice(0, 60)}»)`)
  const d = await enviar(chat.POST, '/api/chat', { mensaje: '¿Qué es un proyecto comunitario?', historial: [], accessToken: 'valido-A', userId: USUARIO_A })
  verificar(d.status !== 401 && d.auths === 1 && d.ia >= 1, `D. Token válido: una sola validación y el flujo sigue hasta el modelo como siempre (status ${d.status}, IA ${d.ia}, auth ${d.auths})`)

  // /api/calendario/analizar
  const g = await enviar(calendario.POST, '/api/calendario/analizar', { imagenBase64: BASURA, imagenTipo: 'image/png', userId: USUARIO_A })
  verificar(g.status === 401 && g.ia === 0 && g.datos === 0 && g.auths === 0, `G. Calendario sin token (aunque mande userId): 401, sin consulta y sin visión (status ${g.status})`)
  const h = await enviar(calendario.POST, '/api/calendario/analizar', { imagenBase64: BASURA, imagenTipo: 'image/png', userId: USUARIO_A, accessToken: 'falso' })
  verificar(h.status === 401 && h.ia === 0 && h.datos === 0, `H. Calendario con token inválido: 401, sin consulta y sin visión (status ${h.status})`)
  const i = await enviar(calendario.POST, '/api/calendario/analizar', { imagenBase64: BASURA, imagenTipo: 'image/png', userId: USUARIO_B, accessToken: 'valido-A' })
  const consultas = llamadas.filter((l) => l.url.includes('/rest/v1/calendario_eventos'))
  verificar(consultas.length === 1 && decodeURIComponent(consultas[0].url).includes(`user_id.eq.${USUARIO_A}`) && !decodeURIComponent(consultas[0].url).includes(USUARIO_B) && consultas[0].auth === 'Bearer valido-A',
    'I. Token válido de A con userId de B: la consulta usa la identidad autenticada (A) con su sesión, nunca la de B')
  verificar(i.status !== 401 && i.auths === 1 && i.ia === 1, `J. Usuario válido: una sola validación, consulta y análisis como siempre (status ${i.status}, IA ${i.ia})`)

  console.log(`\n${total - fallos}/${total} verificaciones correctas`)
  process.exit(fallos ? 1 : 0)
})()
