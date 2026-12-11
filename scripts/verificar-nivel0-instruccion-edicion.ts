// Nivel0 clasifica la instrucción del docente, nunca el prompt de
// generación. Sin red ni IA real: POST real de /api/chat con fetch simulado
// que registra el cuerpo de cada llamada a Anthropic. En una edición del
// documento activo, Nivel0 recibe solo la instrucción («Agrega tres
// ejercicios más»); la generación sigue recibiendo el prompt de edición
// completo. Un mensaje normal no cambia.
//   npx tsx scripts/verificar-nivel0-instruccion-edicion.ts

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
  console.info(`${ok ? '✓' : '✗'} ${nombre}`)
}
console.log = () => {}
console.error = () => {}

const USUARIO = '00000000-0000-4000-8000-00000000000a'
const DOC = '📝 ACTIVIDAD\n\nTema: Fracciones\nGrado: 4°\n\n1. Ordena de menor a mayor: 3/4, 1/8, 1/2.\n2. Escribe una fracción equivalente a 2/3.'
const json = (c: unknown, s = 200) => new Response(JSON.stringify(c), { status: s, headers: { 'content-type': 'application/json' } })
const sse = (e: { type: string }) => `event: ${e.type}\ndata: ${JSON.stringify(e)}\n\n`
type Cuerpo = { stream?: boolean; max_tokens?: number; messages: { role: string; content: unknown }[]; system?: unknown }
let llamadas: Cuerpo[] = []

globalThis.fetch = (async (entrada: RequestInfo | URL, init?: RequestInit) => {
  const url = typeof entrada === 'string' ? entrada : entrada instanceof URL ? entrada.href : entrada.url
  if (url.includes('/auth/v1/user')) return json({ id: USUARIO, aud: 'authenticated', role: 'authenticated', email: 'a@prueba.mx', app_metadata: {}, user_metadata: {}, created_at: '2026-01-01T00:00:00Z' })
  if (url.includes('api.anthropic.com')) {
    const cuerpo = JSON.parse(String(init?.body)) as Cuerpo
    llamadas.push(cuerpo)
    if (!cuerpo.stream) return json({ id: 'm', type: 'message', role: 'assistant', model: 'x', content: [{ type: 'text', text: '{"intencion_principal":"conversacion_general","nivel_ejecucion":4}' }], stop_reason: 'end_turn', usage: { input_tokens: 1, output_tokens: 1 } })
    const eventos = [
      { type: 'message_start', message: { id: 'm', type: 'message', role: 'assistant', model: 'x', content: [], stop_reason: null, stop_sequence: null, usage: { input_tokens: 1, output_tokens: 1 } } },
      { type: 'content_block_start', index: 0, content_block: { type: 'text', text: '' } },
      { type: 'content_block_delta', index: 0, delta: { type: 'text_delta', text: `${DOC}\n3. Suma 1/4 + 2/4.` } },
      { type: 'content_block_stop', index: 0 },
      { type: 'message_delta', delta: { stop_reason: 'end_turn', stop_sequence: null }, usage: { output_tokens: 3 } },
      { type: 'message_stop' },
    ]
    return new Response(eventos.map(sse).join(''), { headers: { 'content-type': 'text/event-stream' } })
  }
  if (url.includes('api.openai.com')) return json({ error: { message: 'sin red' } }, 400)
  if (url.includes('prueba.supabase.co')) return json([])
  return json({}, 404)
}) as typeof fetch

;(async () => {
  const chat = await import('../app/api/chat/route')
  const { construirPromptEdicion } = await import('../lib/asistente/documentos')
  const enviar = async (cuerpo: Record<string, unknown>) => {
    llamadas = []
    const r = await chat.POST(new Request('http://localhost/api/chat', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ historial: [{ role: 'assistant', content: DOC }], accessToken: 'valido', userId: USUARIO, ...cuerpo }) }) as never)
    const texto = await r.text()
    const nivel0 = llamadas.find((c) => !c.stream)
    const generacion = llamadas.find((c) => c.stream)
    const contenido = (c?: Cuerpo) => { const u = c?.messages[c.messages.length - 1]?.content; return typeof u === 'string' ? u : JSON.stringify(u ?? '') }
    return { status: r.status, texto, nivel0: contenido(nivel0), generacion: contenido(generacion), llamadas: llamadas.length }
  }

  const instruccion = 'Agrega tres ejercicios más'
  const prompt = construirPromptEdicion(DOC, instruccion)
  for (const channel of ['voice', undefined]) {
    const r = await enviar({ mensaje: prompt, esEdicionDocumento: true, channel })
    const canal = channel ? 'voz' : 'texto'
    verificar(r.nivel0 === instruccion, `1${channel ? 'a' : 'c'}. Edición (${canal}): Nivel0 recibe solo la instrucción del docente («${r.nivel0.slice(0, 40)}», ${r.nivel0.length} caracteres)`)
    verificar(!r.nivel0.includes('Devuelve el documento COMPLETO') && !r.nivel0.includes('Escribe una fracción equivalente') && r.generacion.includes('Devuelve el documento COMPLETO') && r.generacion.includes('Escribe una fracción equivalente') && r.generacion.includes(instruccion) && r.status === 200 && r.texto.includes('3. Suma 1/4 + 2/4.'),
      `1${channel ? 'b' : 'd'}. …sin el prompt de generación ni el documento en Nivel0; la generación recibe el prompt de edición completo, como siempre (llamadas ${r.llamadas})`)
  }
  const normal = await enviar({ mensaje: '¿Cuántos alumnos tengo?', channel: 'voice' })
  verificar(normal.nivel0 === '¿Cuántos alumnos tengo?' && normal.generacion.includes('¿Cuántos alumnos tengo?'), '2. Mensaje normal: Nivel0 y la generación reciben el mensaje tal cual (sin cambios)')
  const sinMarcador = await enviar({ mensaje: 'Agrégale una conclusión', esEdicionDocumento: true })
  verificar(sinMarcador.nivel0 === 'Agrégale una conclusión', '3. Edición sin el marcador de instrucción: Nivel0 recibe el mensaje tal cual (respaldo seguro)')

  console.info(`\n${total - fallos}/${total} verificaciones correctas`)
  process.exit(fallos ? 1 : 0)
})()
