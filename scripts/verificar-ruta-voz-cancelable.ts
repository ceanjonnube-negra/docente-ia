// /api/chat/voz — mismo motor que /api/chat, con cancelación real en
// Vercel (supportsCancellation) y la unidad de trabajo protegida. Sin red
// ni IA real: el POST real de /api/chat detrás del transporte de voz, con
// fetch simulado (Supabase, Storage, Anthropic) y after() simulado.
//   npx tsx scripts/verificar-ruta-voz-cancelable.ts

export {}

process.env.NEXT_PUBLIC_SUPABASE_URL = 'https://prueba.supabase.co'
process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY = 'anon-prueba'
process.env.SUPABASE_SERVICE_ROLE_KEY = 'servicio-prueba'
process.env.ANTHROPIC_API_KEY = 'prueba-sin-red'
process.env.OPENAI_API_KEY = 'prueba-sin-red'

import { readFileSync } from 'node:fs'
import { execFileSync } from 'node:child_process'

let fallos = 0
let total = 0
function verificar(ok: boolean, nombre: string) {
  total++
  if (!ok) fallos++
  console.info(`${ok ? '✓' : '✗'} ${nombre}`)
}

let registro: string[] = []
let disparador: { prefijo: string; accion: () => void } | null = null
const anotar = (args: unknown[]) => {
  const linea = args.map((a) => (typeof a === 'string' ? a : a instanceof Error ? `${a.name}: ${a.message}` : JSON.stringify(a))).join(' ')
  registro.push(linea)
  if (disparador && linea.startsWith(disparador.prefijo)) { const d = disparador; disparador = null; d.accion() }
}
console.log = (...a: unknown[]) => anotar(a)
console.error = (...a: unknown[]) => anotar(a)
console.warn = (...a: unknown[]) => anotar(a)

const USUARIO = '00000000-0000-4000-8000-00000000000a'
const ARCHIVO = '00000000-0000-4000-8000-0000000000f1'
const json = (cuerpo: unknown, status = 200) => new Response(JSON.stringify(cuerpo), { status, headers: { 'content-type': 'application/json' } })
const codificador = new TextEncoder()
const sse = (e: { type: string }) => `event: ${e.type}\ndata: ${JSON.stringify(e)}\n\n`
const abortError = () => new DOMException('This operation was aborted', 'AbortError')
const AVISO = '📢 AVISO\n\nEstimados padres de familia:\n\nLes informamos que el próximo viernes no habrá clases por junta de consejo técnico escolar. Agradecemos su comprensión y apoyo.\n\nAtentamente,\nLa maestra del grupo'

type Paso = { type: string } | 'abortar'
const inicioMensaje = { type: 'message_start', message: { id: 'm', type: 'message', role: 'assistant', model: 'x', content: [], stop_reason: null, stop_sequence: null, usage: { input_tokens: 1, output_tokens: 1 } } }
const texto = (t: string, index = 0): Paso[] => [
  { type: 'content_block_start', index, content_block: { type: 'text', text: '' } } as never,
  { type: 'content_block_delta', index, delta: { type: 'text_delta', text: t } } as never,
  { type: 'content_block_stop', index } as never,
]
const fin: Paso[] = [{ type: 'message_delta', delta: { stop_reason: 'end_turn', stop_sequence: null }, usage: { output_tokens: 3 } } as never, { type: 'message_stop' }]

type Escenario = { nivel0: 'responde' | 'cuelga'; stream: Paso[]; abortar: () => void; subidaRetenida: Promise<void> | null; alSubir: (() => void) | null }
let esc: Escenario
type Llamada = { url: string; metodo: string; ia: 'nivel0' | 'documento' | 'stream' | null; señal: AbortSignal | null }
let llamadas: Llamada[] = []

globalThis.fetch = (async (entrada: RequestInfo | URL, init?: RequestInit) => {
  const url = typeof entrada === 'string' ? entrada : entrada instanceof URL ? entrada.href : entrada.url
  const metodo = init?.method ?? 'GET'
  const señal = init?.signal ?? null
  let cuerpo: { stream?: boolean; max_tokens?: number } | null = null
  try { cuerpo = typeof init?.body === 'string' ? JSON.parse(init.body) : null } catch { /* binario */ }
  const ia = url.includes('api.anthropic.com') ? (cuerpo?.stream ? 'stream' : cuerpo?.max_tokens === 1500 ? 'nivel0' : 'documento') : null
  llamadas.push({ url, metodo, ia, señal })
  if (url.includes('/auth/v1/user')) return json({ id: USUARIO, aud: 'authenticated', role: 'authenticated', email: 'a@prueba.mx', app_metadata: {}, user_metadata: {}, created_at: '2026-01-01T00:00:00Z' })
  if (ia === 'nivel0') {
    if (esc.nivel0 === 'cuelga') {
      setTimeout(esc.abortar, 5)
      return new Promise<Response>((_, rechazar) => señal?.addEventListener('abort', () => rechazar(abortError()), { once: true }))
    }
    return json({ id: 'm', type: 'message', role: 'assistant', model: 'x', content: [{ type: 'text', text: '{"intencion_principal":"conversacion_general","nivel_ejecucion":4}' }], stop_reason: 'end_turn', usage: { input_tokens: 1, output_tokens: 1 } })
  }
  if (ia === 'documento') return json({ id: 'm', type: 'message', role: 'assistant', model: 'x', content: [{ type: 'text', text: AVISO }], stop_reason: 'end_turn', usage: { input_tokens: 1, output_tokens: 1 } })
  if (ia === 'stream') {
    const cola: Paso[] = [inicioMensaje as Paso, ...esc.stream]
    return new Response(new ReadableStream<Uint8Array>({
      start(c) { señal?.addEventListener('abort', () => { try { c.error(abortError()) } catch { /* cerrado */ } }, { once: true }) },
      pull(c) {
        const paso = cola.shift()
        if (!paso) { c.close(); return }
        if (paso === 'abortar') { esc.abortar(); return new Promise<void>(() => {}) }
        c.enqueue(codificador.encode(sse(paso)))
      },
    }), { headers: { 'content-type': 'text/event-stream' } })
  }
  if (url.includes('/storage/v1/object/documentos-generados-ia/') && metodo === 'POST') {
    esc.alSubir?.()
    if (esc.subidaRetenida) await esc.subidaRetenida
    return json({ Key: 'k', Id: 'k' })
  }
  if (url.includes('/storage/v1/object/sign/')) return metodo === 'HEAD' ? new Response(null, { status: 200 }) : json({ signedURL: '/object/sign/k?token=t' })
  if (url.includes('/storage/v1/')) return json({ id: 'documentos-generados-ia', name: 'documentos-generados-ia' })
  if (url.includes('/rest/v1/archivos_generados')) return json(metodo === 'GET' ? [] : [{ id: ARCHIVO }])
  if (url.includes('prueba.supabase.co')) return json([])
  return json({}, 404)
}) as typeof fetch

;(async () => {
  const chat = await import('../app/api/chat/route')
  const { atenderVozCancelable, esSolicitudDeVoz, MENSAJE_RUTA_SOLO_VOZ } = await import('../lib/chat/transporteVoz')
  const { rutaDelEnvio } = await import('../lib/asistente/motores/motorTextoClaude')

  type Resultado = { status: number; texto: string; errorLectura: string | null; protegido: boolean; registro: string[]; llamadas: Llamada[] }
  async function ejecutar(o: { cuerpo?: Record<string, unknown>; escenario?: Partial<Escenario>; abortarEn?: { linea: string }; cancelarLectura?: boolean; procesar?: (r: Request) => Promise<Response> }): Promise<Resultado & { protegida: Promise<unknown> | null }> {
    registro = []
    llamadas = []
    disparador = null
    const cliente = new AbortController()
    let lector: ReadableStreamDefaultReader<Uint8Array> | null = null
    const abortar = o.cancelarLectura ? () => { void lector?.cancel() } : () => cliente.abort()
    esc = { nivel0: 'responde', stream: [...texto('Hola docente.'), ...fin], abortar, subidaRetenida: null, alSubir: null, ...o.escenario }
    if (o.abortarEn) disparador = { prefijo: o.abortarEn.linea, accion: abortar }
    let protegida: Promise<unknown> | null = null
    let liberada = false
    const peticion = new Request('http://localhost/api/chat/voz', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ mensaje: 'Hazme una actividad de matemáticas', historial: [], accessToken: 'valido', userId: USUARIO, channel: 'voice', ...o.cuerpo }),
      signal: cliente.signal,
    })
    const r = await atenderVozCancelable(peticion, o.procesar ?? ((x) => chat.POST(x as never)), { proteger: (t) => { protegida = t; void t.then(() => { liberada = true }) } })
    let textoLeido = ''
    let errorLectura: string | null = null
    if (r.body) {
      lector = r.body.getReader()
      const dec = new TextDecoder()
      try {
        for (;;) { const { done, value } = await lector.read(); if (done) break; textoLeido += dec.decode(value, { stream: true }) }
      } catch (e) { errorLectura = e instanceof Error ? `${e.name}: ${e.message}` : String(e) }
    }
    if (protegida) await Promise.race([protegida, new Promise((r2) => setTimeout(r2, 2000))])
    await new Promise((r2) => setTimeout(r2, 20))
    return { status: r.status, texto: textoLeido, errorLectura, protegido: protegida !== null && liberada, registro: [...registro], llamadas: [...llamadas], protegida }
  }
  const tiene = (r: Resultado, p: string) => r.registro.some((l) => l.includes(p))
  const ia = (r: Resultado, tipo?: Llamada['ia']) => r.llamadas.filter((l) => (tipo ? l.ia === tipo : l.ia !== null))
  const escrituras = (r: Resultado) => r.llamadas.filter((l) => l.url.includes('archivos_generados') && l.metodo !== 'GET' || (l.url.includes('/storage/v1/object/documentos-generados-ia/') && l.metodo === 'POST'))
  const sinRespaldo = (r: Resultado) => !tiene(r, '[NIVEL0] fallo técnico') && !tiene(r, 'Falla definitiva') && !tiene(r, 'reintentando') && !tiene(r, 'Error durante el streaming') && !r.texto.includes('No pude procesar') && !r.texto.includes('No fue posible')

  // 1. Un solo cerebro: la ruta de voz es solo transporte.
  {
    const ruta = readFileSync('app/api/chat/voz/route.ts', 'utf-8')
    const transporte = readFileSync('lib/chat/transporteVoz.ts', 'utf-8')
    const importaciones = [...ruta.matchAll(/^import .* from '([^']+)'/gm)].map((m) => m[1])
    verificar(JSON.stringify(importaciones) === JSON.stringify(['next/server', '../route', '@/lib/chat/transporteVoz']) && ruta.includes('atenderChat(r as NextRequest)') && ruta.split('\n').length < 20,
      `1a. /api/chat/voz solo importa el POST de /api/chat y el transporte (${importaciones.join(', ')})`)
    verificar(!/^import /m.test(transporte) && !/anthropic|clasificar|prompt|system|herramienta|supabase/i.test(transporte.replace(/^\/\/.*$/gm, '')),
      '1b. El transporte no tiene lógica de chat: sin modelo, clasificador, prompts, herramientas ni datos')
    verificar(/export const maxDuration = 180/.test(ruta) && /export const maxDuration = 180/.test(readFileSync('app/api/chat/route.ts', 'utf-8')), '1c. Mismo maxDuration que /api/chat (Route Segment Config literal)')
  }

  // 2. vercel.json: cancelación solo para la ruta de voz; cron intacto.
  {
    const actual = JSON.parse(readFileSync('vercel.json', 'utf-8'))
    const base = JSON.parse(execFileSync('git', ['show', 'HEAD:vercel.json'], { encoding: 'utf-8' }))
    verificar(JSON.stringify(actual.crons) === JSON.stringify(base.crons), '2a. El cron existente no cambia')
    verificar(JSON.stringify(actual.functions) === JSON.stringify({ 'app/api/chat/voz/route.ts': { supportsCancellation: true } }) && Object.keys(actual).sort().join() === 'crons,functions',
      '2b. supportsCancellation solo en app/api/chat/voz/route.ts (ruta literal: no coincide con app/api/chat/route.ts ni con otras rutas)')
  }

  // 3. Enrutamiento del cliente y frontera de la ruta.
  {
    verificar(rutaDelEnvio('voz', null) === '/api/chat/voz' && rutaDelEnvio('texto', null) === '/api/chat' && rutaDelEnvio(undefined, null) === '/api/chat' && rutaDelEnvio('texto', { requestId: 'r' }) === '/api/chat' && rutaDelEnvio('voz', { requestId: 'r' }) === '/api/chat',
      '3a. Cliente: solo la voz (nunca un turno duradero) va a /api/chat/voz; texto y turnos duraderos siguen en /api/chat')
    const motor = readFileSync('lib/asistente/motores/motorTextoClaude.ts', 'utf-8')
    verificar(motor.includes('fetch(rutaDelEnvio(canal, turnoDuradero), {') && /turnoDuradero = turno && conversacionId && [^\n]*canal !== 'voz' \? turno : null/.test(motor) && motor.includes("const res = await fetch('/api/chat', {\n        method: 'POST',\n        headers: { 'Content-Type': 'application/json' },\n        body: JSON.stringify({\n          mensaje: '',"),
      '3b. Un envío de voz nunca es turno duradero; la conversión directa de archivos sigue en /api/chat')
    let procesadas = 0
    const contar = async () => { procesadas++; return new Response('x') }
    const rechazos = await Promise.all([
      { mensaje: 'hola', accessToken: 'valido', conversacionId: USUARIO },
      { mensaje: 'hola', accessToken: 'valido', channel: 'voice', requestId: 'req-12345678', protocoloTurno: 1, mensajeUsuarioId: 'm' },
      { mensaje: 'hola', channel: 'voice', reintentoDe: 'req-12345678' },
    ].map(async (cuerpo) => {
      const r = await atenderVozCancelable(new Request('http://localhost/api/chat/voz', { method: 'POST', body: JSON.stringify(cuerpo) }), contar, { proteger: () => { procesadas += 100 } })
      return r.status === 400 && (await r.json()).error === MENSAJE_RUTA_SOLO_VOZ
    }))
    const noJson = await atenderVozCancelable(new Request('http://localhost/api/chat/voz', { method: 'POST', body: 'no-json' }), contar, { proteger: () => { procesadas += 100 } })
    verificar(rechazos.every(Boolean) && noJson.status === 400 && procesadas === 0 && esSolicitudDeVoz({ channel: 'voice' }),
      '3c. La ruta de voz rechaza texto, turnos duraderos (requestId/protocolo/reintento) y cuerpos inválidos: 400 sin procesar ni proteger nada')
    const normal = await ejecutar({})
    verificar(normal.status === 200 && normal.texto === 'Hola docente.' && ia(normal).length === 2 && normal.protegido && !tiene(normal, '[CANCELACION]'),
      `3d. Voz normal por /api/chat/voz: misma respuesta que /api/chat, unidad protegida y liberada al terminar (status ${normal.status}, «${normal.texto}»)`)
  }

  // 4. Cancelación durante Nivel0 y durante Sonnet.
  {
    const n = await ejecutar({ escenario: { nivel0: 'cuelga' } })
    verificar(n.status === 499 && ia(n).length === 1 && ia(n, 'nivel0')[0].señal?.aborted === true && tiene(n, 'observada etapa=nivel0') && sinRespaldo(n) && n.protegido,
      `4a. Durante Nivel0: se aborta, sin Sonnet ni respaldo; unidad liberada (status ${n.status})`)
    const s = await ejecutar({ escenario: { stream: [...texto('Parte uno'), 'abortar', ...texto(' y dos', 1), ...fin] } })
    verificar(ia(s, 'stream').length === 1 && ia(s, 'stream')[0].señal?.aborted === true && s.texto === 'Parte uno' && s.errorLectura?.startsWith('CancelacionChat') === true && tiene(s, 'observada etapa=claude_stream') && sinRespaldo(s) && s.protegido,
      `4b. Durante Sonnet (abort de la petición): la generación se aborta y termina con CancelacionChat (${s.errorLectura})`)
    const d = await ejecutar({ escenario: { stream: [...texto('Parte uno'), 'abortar', ...texto(' y dos', 1), ...fin] }, cancelarLectura: true })
    verificar(ia(d, 'stream')[0]?.señal?.aborted === true && tiene(d, 'solicitada origen=cliente') && d.protegido,
      '4c. Desconexión (el cliente deja de leer): el transporte pide la cancelación y la generación se aborta')
  }

  // 5. Escrituras: antes de empezar, no empiezan; ya empezadas, terminan.
  const word = { mensaje: 'Hazme un aviso para los padres en Word' }
  {
    const r = await ejecutar({ cuerpo: word })
    // Confirmación contextual del archivo ya disponible (confirmacionOperacion.ts).
    verificar(r.status === 200 && r.texto.includes('Listo, preparé tu documento en Word.') && escrituras(r).length >= 3 && r.protegido,
      `5a. Referencia: el archivo por voz se genera, registra, sube y confirma (escrituras ${escrituras(r).length})`)
    const antes = await ejecutar({ cuerpo: word, abortarEn: { linea: '[PIPELINE DOCX:contenido] OK' } })
    // La operación documental ya abrió su respuesta (lib/chat/operacionChat.ts): termina sin resultado ni aviso.
    verificar(antes.status === 200 && !/Documento generado|Listo, preparé/.test(antes.texto) && !antes.texto.includes('[[ERROR_OPERACION') && escrituras(antes).length === 0 && tiene(antes, 'observada etapa=antes_de_archivo') && antes.protegido,
      `5b. Cancelada antes de iniciar la escritura: ni registro ni subida (escrituras ${escrituras(antes).length}); la respuesta abierta termina sin resultado`)

    let soltar!: () => void
    const retenida = new Promise<void>((r2) => { soltar = r2 })
    let protegidaDurante: Promise<unknown> | null = null
    let liberadaDurante = false
    const cliente = new AbortController()
    esc = { nivel0: 'responde', stream: [], abortar: () => cliente.abort(), subidaRetenida: retenida, alSubir: () => cliente.abort() }
    registro = []
    llamadas = []
    const enCurso = atenderVozCancelable(new Request('http://localhost/api/chat/voz', { method: 'POST', body: JSON.stringify({ ...word, historial: [], accessToken: 'valido', userId: USUARIO, channel: 'voice' }), signal: cliente.signal }),
      (x) => chat.POST(x as never), { proteger: (t) => { protegidaDurante = t; void t.then(() => { liberadaDurante = true }) } })
    await new Promise((r2) => setTimeout(r2, 300))
    const subiendo = llamadas.some((l) => l.url.includes('/storage/v1/object/documentos-generados-ia/') && l.metodo === 'POST')
    verificar(cliente.signal.aborted && subiendo && protegidaDurante !== null && !liberadaDurante,
      '5c. Desconexión DURANTE la subida: la unidad sigue protegida (after) mientras la escritura está en curso')
    soltar()
    const respuesta = await enCurso
    await respuesta.text().catch(() => '')
    if (protegidaDurante) await Promise.race([protegidaDurante, new Promise((r2) => setTimeout(r2, 3000))])
    const confirmada = llamadas.some((l) => l.url.includes('/rest/v1/archivos_generados') && l.metodo === 'PATCH')
    verificar(liberadaDurante && confirmada && !llamadas.some((l, i) => l.ia !== null && i > llamadas.findIndex((x) => x.url.includes('/storage/v1/object/documentos-generados-ia/'))),
      '5d. La operación persistente termina completa (subida + confirmación «activo», recuperable desde el registro de archivos) y solo entonces se libera; sin IA nueva después')
  }

  // 5e. Fase de stream: una escritura del post-proceso (registro escolar,
  // ajuste, archivo del borrador) que sigue en curso cuando el cliente se
  // desconecta mantiene la unidad protegida hasta terminar.
  {
    let soltar!: () => void
    const escritura = new Promise<void>((r2) => { soltar = r2 })
    let escrita = false
    let liberada = false
    let protegida: Promise<unknown> | null = null
    const procesar = async () => new Response(new ReadableStream<Uint8Array>({
      async start(c) {
        c.enqueue(codificador.encode('Registrando… '))
        await escritura
        escrita = true
        try { c.enqueue(codificador.encode('listo.')); c.close() } catch { /* cliente ya no lee */ }
      },
    }))
    const r = await atenderVozCancelable(new Request('http://localhost/api/chat/voz', { method: 'POST', body: JSON.stringify({ mensaje: 'x', channel: 'voice' }) }), procesar, { proteger: (t) => { protegida = t; void t.then(() => { liberada = true }) } })
    const lector = r.body!.getReader()
    await lector.read()
    await lector.cancel()
    await new Promise((r2) => setTimeout(r2, 50))
    const pendienteDurante = !liberada && !escrita
    soltar()
    if (protegida) await Promise.race([protegida, new Promise((r2) => setTimeout(r2, 1000))])
    verificar(pendienteDurante && escrita && liberada, '5e. Desconexión durante una escritura del stream: protegida hasta que la escritura termina; el stream interno nunca se corta a medias')
  }

  // 6. Turnos duraderos y recuperación: /api/chat sin cambios.
  {
    const ruta = readFileSync('app/api/chat/route.ts', 'utf-8')
    // turnosChat/contextoTurno solo crecen con el vínculo documental (20261211000000).
    const turnos = execFileSync('git', ['diff', 'd616276', '--', 'app/api/chat/turno/route.ts', 'lib/chat/transporteVoz.ts', 'app/api/chat/voz/route.ts'], { encoding: 'utf-8' })
    // La cancelación solo crece con transcurridoMs (presupuesto de lib/chat/operacionChat.ts).
    const cambiosCancelacion = execFileSync('git', ['diff', '-U0', 'd616276', '--', 'lib/chat/cancelacionChat.ts'], { encoding: 'utf-8' }).split('\n').filter((l) => /^[+-](?![+-])/.test(l))
    verificar(cambiosCancelacion.every((l) => l.startsWith('+') && /transcurridoMs|presupuesto de una operación/.test(l)) &&
      turnos === '' && ruta.includes('return conTurnoDuradero(req, (r) => atenderChat(r as NextRequest))') && ruta.includes('crearControlCancelacion(enTurnoDuradero() ? null : req.signal)'),
      '6a. La consulta/recuperación de turnos, el transporte de voz y la cancelación de cf8c66c no cambian; /api/chat sigue envolviendo el turno duradero')
  }

  console.info(`\n${total - fallos}/${total} verificaciones correctas`)
  process.exit(fallos ? 1 : 0)
})()
