// Cancelación real del trabajo de /api/chat — sin red y sin IA real. Llama
// al POST real con un fetch simulado (Supabase y Anthropic): el abort del
// cliente (o la cancelación del stream de respuesta) llega a Nivel0, Sonnet
// y la continuación del registro escolar; cada etapa costosa la verifica
// antes de empezar; una cancelación nunca se reintenta ni se convierte en
// fallo técnico, mensaje genérico o respuesta completa. Los turnos normales
// y los turnos duraderos (desconexión ≠ cancelación) no cambian.
//   npx tsx scripts/verificar-cancelacion-chat.ts

export {}

process.env.NEXT_PUBLIC_SUPABASE_URL = 'https://prueba.supabase.co'
process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY = 'anon-prueba'
process.env.SUPABASE_SERVICE_ROLE_KEY = 'servicio-prueba'
process.env.ANTHROPIC_API_KEY = 'prueba-sin-red'
process.env.OPENAI_API_KEY = 'prueba-sin-red'

import { readFileSync } from 'node:fs'
import type Anthropic from '@anthropic-ai/sdk'

let fallos = 0
let total = 0
function verificar(ok: boolean, nombre: string) {
  total++
  if (!ok) fallos++
  console.info(`${ok ? '✓' : '✗'} ${nombre}`)
}

// Registro de la ruta (console.log / console.error) y disparadores por línea.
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
const json = (cuerpo: unknown, status = 200) => new Response(JSON.stringify(cuerpo), { status, headers: { 'content-type': 'application/json' } })
const codificador = new TextEncoder()
const sse = (e: { type: string }) => `event: ${e.type}\ndata: ${JSON.stringify(e)}\n\n`
const abortError = () => new DOMException('This operation was aborted', 'AbortError')

type Paso = { type: string } | 'abortar'
const inicioMensaje = { type: 'message_start', message: { id: 'm', type: 'message', role: 'assistant', model: 'x', content: [], stop_reason: null, stop_sequence: null, usage: { input_tokens: 1, output_tokens: 1 } } }
const texto = (t: string, index = 0): Paso[] => [
  { type: 'content_block_start', index, content_block: { type: 'text', text: '' } } as never,
  { type: 'content_block_delta', index, delta: { type: 'text_delta', text: t } } as never,
  { type: 'content_block_stop', index } as never,
]
const fin = (stop = 'end_turn'): Paso[] => [{ type: 'message_delta', delta: { stop_reason: stop, stop_sequence: null }, usage: { output_tokens: 3 } } as never, { type: 'message_stop' }]
const herramienta: Paso[] = [
  { type: 'content_block_start', index: 1, content_block: { type: 'tool_use', id: 'tu_1', name: 'registrar_dato_escolar', input: {} } } as never,
  { type: 'content_block_delta', index: 1, delta: { type: 'input_json_delta', partial_json: '{"tipo":"participacion","registros":[]}' } } as never,
  { type: 'content_block_stop', index: 1 } as never,
]

// Guion de cada escenario.
type Guion = {
  nivel0: 'responde' | 'cuelga'
  streams: Paso[][] // uno por petición stream:true, en orden
  abortar: () => void
}
let guion: Guion
type LlamadaIA = { stream: boolean; señal: AbortSignal | null; cuerpo: Record<string, unknown> }
let llamadasIA: LlamadaIA[] = []
let alAutenticar: (() => void) | null = null
let alLlamarNivel0: (() => void) | null = null

function cuerpoSSE(pasos: Paso[], señal: AbortSignal | null): ReadableStream<Uint8Array> {
  const cola = [inicioMensaje as Paso, ...pasos]
  return new ReadableStream<Uint8Array>({
    start(c) { señal?.addEventListener('abort', () => { try { c.error(abortError()) } catch { /* cerrado */ } }, { once: true }) },
    pull(c) {
      const paso = cola.shift()
      if (!paso) { c.close(); return }
      if (paso === 'abortar') { guion.abortar(); return new Promise<void>(() => {}) }
      c.enqueue(codificador.encode(sse(paso)))
    },
  })
}

globalThis.fetch = (async (entrada: RequestInfo | URL, init?: RequestInit) => {
  const url = typeof entrada === 'string' ? entrada : entrada instanceof URL ? entrada.href : entrada.url
  if (url.includes('/auth/v1/user')) {
    alAutenticar?.()
    return json({ id: USUARIO, aud: 'authenticated', role: 'authenticated', email: 'a@prueba.mx', app_metadata: {}, user_metadata: {}, created_at: '2026-01-01T00:00:00Z' })
  }
  if (url.includes('api.anthropic.com')) {
    const cuerpo = JSON.parse(String(init?.body ?? '{}')) as { stream?: boolean }
    const señal = init?.signal ?? null
    llamadasIA.push({ stream: cuerpo.stream === true, señal, cuerpo })
    if (cuerpo.stream !== true) {
      alLlamarNivel0?.()
      if (guion.nivel0 === 'cuelga') {
        return new Promise<Response>((_, rechazar) => {
          if (señal?.aborted) rechazar(abortError())
          señal?.addEventListener('abort', () => rechazar(abortError()), { once: true })
        })
      }
      return json({ id: 'm', type: 'message', role: 'assistant', model: 'x', content: [{ type: 'text', text: '{"intencion_principal":"conversacion_general","nivel_ejecucion":4}' }], stop_reason: 'end_turn', usage: { input_tokens: 1, output_tokens: 1 } })
    }
    const pasos = guion.streams.shift() ?? [...texto('extra'), ...fin()]
    return new Response(cuerpoSSE(pasos, señal), { headers: { 'content-type': 'text/event-stream' } })
  }
  if (url.includes('api.openai.com')) return json({ error: { message: 'sin red' } }, 400)
  if (url.includes('prueba.supabase.co')) return json([])
  return json({}, 404)
}) as typeof fetch

type Resultado = { status: number; texto: string; errorLectura: string | null; ia: number; streams: number; registro: string[] }

;(async () => {
  const chat = await import('../app/api/chat/route')

  async function ejecutar(opciones: { guion: Partial<Guion>; cuerpo?: Record<string, unknown>; abortarEn?: 'auth' | 'nivel0' | { linea: string }; cancelarLectura?: boolean }): Promise<Resultado> {
    registro = []
    llamadasIA = []
    disparador = null
    alAutenticar = null
    alLlamarNivel0 = null
    const cliente = new AbortController()
    let lector: ReadableStreamDefaultReader<Uint8Array> | null = null
    const abortar = opciones.cancelarLectura ? () => { void lector?.cancel() } : () => cliente.abort()
    guion = { nivel0: 'responde', streams: [], abortar, ...opciones.guion }
    if (opciones.abortarEn === 'auth') alAutenticar = abortar
    else if (opciones.abortarEn === 'nivel0') alLlamarNivel0 = () => setTimeout(abortar, 5)
    else if (opciones.abortarEn) disparador = { prefijo: opciones.abortarEn.linea, accion: abortar }
    const peticion = new Request('http://localhost/api/chat', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ mensaje: 'Hazme una actividad de matemáticas', historial: [], accessToken: 'valido', userId: USUARIO, channel: 'voice', ...opciones.cuerpo }),
      signal: cliente.signal,
    })
    const r = await chat.POST(peticion as never)
    let textoLeido = ''
    let errorLectura: string | null = null
    if (r.body) {
      lector = r.body.getReader()
      const decodificador = new TextDecoder()
      try {
        for (;;) {
          const { done, value } = await lector.read()
          if (done) break
          textoLeido += decodificador.decode(value, { stream: true })
        }
      } catch (e) {
        errorLectura = e instanceof Error ? `${e.name}: ${e.message}` : String(e)
      }
    }
    // Deja terminar lo que siga en vuelo del lado del servidor.
    await new Promise((r2) => setTimeout(r2, 30))
    return { status: r.status, texto: textoLeido, errorLectura, ia: llamadasIA.length, streams: llamadasIA.filter((l) => l.stream).length, registro: [...registro] }
  }

  const tiene = (r: Resultado, patron: string | RegExp) => r.registro.some((l) => (typeof patron === 'string' ? l.includes(patron) : patron.test(l)))
  const sinRespaldo = (r: Resultado) =>
    !tiene(r, '[NIVEL0] fallo técnico') && !tiene(r, 'Falla definitiva') && !tiene(r, 'reintentando') && !tiene(r, 'Error durante el streaming')
    && !tiene(r, 'Error en Clasificador') && !r.texto.includes('No pude procesar') && !r.texto.includes('No fue posible') && !r.texto.includes('Hubo un problema')
    && !tiene(r, 'streamFinalizado=true') && !tiene(r, 'eventoFinalEnviado')
  const cancelaciones = (r: Resultado) => r.registro.filter((l) => l.startsWith('[CANCELACION]'))

  // 1. Turnos normales: sin cambios.
  {
    const r = await ejecutar({ guion: { streams: [[...texto('Hola docente.'), ...fin()]] } })
    verificar(r.status === 200 && r.texto === 'Hola docente.' && r.errorLectura === null && r.ia === 2 && r.streams === 1, `1a. Voz normal: 200, texto completo, Nivel0 + Sonnet (status ${r.status}, IA ${r.ia}, «${r.texto}»)`)
    verificar(cancelaciones(r).length === 0 && tiene(r, 'streamFinalizado=true') && llamadasIA.every((l) => l.señal !== null && !l.señal.aborted), '1b. Sin cancelación registrada; cada llamada de IA lleva señal (no abortada)')
    const e = await ejecutar({ guion: { streams: [[...texto('Respuesta escrita.'), ...fin()]] }, cuerpo: { channel: undefined } })
    verificar(e.status === 200 && e.texto === 'Respuesta escrita.' && e.ia === 2 && cancelaciones(e).length === 0, `1c. Texto escrito (sin turno duradero): igual que siempre (status ${e.status})`)
    const h = await ejecutar({ guion: { streams: [[...texto('Voy a registrar. '), ...herramienta, ...fin('tool_use')], [...texto('Listo.'), ...fin()]] } })
    verificar(h.status === 200 && h.texto === 'Voy a registrar. Listo.' && h.streams === 2 && cancelaciones(h).length === 0, `1d. Herramienta + continuación normal: ambas generaciones completas («${h.texto}», streams ${h.streams})`)
  }

  // 2. Antes de Nivel0 (durante la preparación).
  {
    const r = await ejecutar({ guion: {}, abortarEn: 'auth' })
    verificar(r.status === 499 && r.texto === '' && r.ia === 0, `2a. Cancelada en la preparación: 499 sin cuerpo y 0 llamadas de IA (status ${r.status}, IA ${r.ia})`)
    verificar(tiene(r, '[CANCELACION][chat] solicitada origen=cliente etapa=preparacion') && tiene(r, '[CANCELACION][chat] observada etapa=antes_de_nivel0') && sinRespaldo(r), `2b. Telemetría: solicitada en preparación, observada antes de Nivel0; sin respaldo ni error (${cancelaciones(r).join(' | ')})`)
  }

  // 3. Durante Nivel0.
  {
    const r = await ejecutar({ guion: { nivel0: 'cuelga' }, abortarEn: 'nivel0' })
    verificar(r.status === 499 && r.ia === 1 && r.streams === 0 && llamadasIA[0].señal?.aborted === true, `3a. Cancelada durante Nivel0: la petición HTTP de Nivel0 se aborta, sin reintento ni Sonnet (status ${r.status}, IA ${r.ia})`)
    verificar(tiene(r, 'solicitada origen=cliente etapa=clasificacion') && tiene(r, 'observada etapa=nivel0') && sinRespaldo(r), `3b. Sin «fallo técnico», sin respuesta de recuperación ni flujo normal (${cancelaciones(r).join(' | ')})`)
  }

  // 4. Antes de Sonnet (Nivel0 ya respondió).
  {
    const r = await ejecutar({ guion: {}, abortarEn: { linea: '[NIVEL0] intencion=' } })
    verificar(r.status === 499 && r.ia === 1 && r.streams === 0, `4a. Cancelada tras Nivel0: Sonnet no se llama (status ${r.status}, IA ${r.ia})`)
    verificar(tiene(r, 'observada etapa=antes_de_sonnet') && sinRespaldo(r), `4b. Observada antes de Sonnet, sin respaldo (${cancelaciones(r).join(' | ')})`)
  }

  // 5. Durante el streaming de Sonnet.
  {
    const r = await ejecutar({ guion: { streams: [[...texto('Parte uno'), 'abortar', ...texto(' y parte dos', 1), ...fin()]] } })
    const sonnet = llamadasIA.find((l) => l.stream)
    verificar(r.status === 200 && r.texto === 'Parte uno' && r.streams === 1 && sonnet?.señal?.aborted === true, `5a. Abort del cliente a mitad del stream: la petición a Sonnet se aborta, nada después del corte, sin reintento («${r.texto}», streams ${r.streams})`)
    verificar(r.errorLectura?.startsWith('CancelacionChat') === true && !r.errorLectura.includes('RESPUESTA_INTERRUMPIDA'), `5b. El stream termina con CancelacionChat, nunca como respuesta completa ni RESPUESTA_INTERRUMPIDA (${r.errorLectura})`)
    verificar(tiene(r, 'solicitada origen=cliente etapa=claude_stream') && tiene(r, 'observada etapa=claude_stream') && sinRespaldo(r), `5c. Sin post-proceso ni cierre normal: lo parcial no se procesa como definitivo (${cancelaciones(r).join(' | ')})`)
    const s = await ejecutar({ guion: { streams: [[...texto('Parte uno'), 'abortar', ...texto(' y dos', 1), ...fin()]] }, cancelarLectura: true })
    const sonnet2 = llamadasIA.find((l) => l.stream)
    verificar(sonnet2?.señal?.aborted === true && tiene(s, 'solicitada origen=stream etapa=claude_stream') && sinRespaldo(s), `5d. Cancelar la lectura del stream (desconexión) también aborta la generación (${cancelaciones(s).join(' | ')})`)
  }

  // 6. Antes y durante la continuación del registro escolar.
  {
    const r = await ejecutar({ guion: { streams: [[...texto('Voy a registrar. '), ...herramienta, ...fin('tool_use')], [...texto('Listo.'), ...fin()]] }, abortarEn: { linea: '[REGISTRO_ESCOLAR] tipo=' } })
    verificar(r.streams === 1 && !r.texto.includes('Listo.') && !r.texto.includes('Hubo un problema'), `6a. Cancelada antes de la continuación: no se pide la segunda generación (streams ${r.streams}, «${r.texto}»)`)
    verificar(tiene(r, 'observada etapa=antes_de_continuacion') && sinRespaldo(r), `6b. Observada antes de la continuación, sin aviso de error (${cancelaciones(r).join(' | ')})`)
    const d = await ejecutar({ guion: { streams: [[...texto('Voy a registrar. '), ...herramienta, ...fin('tool_use')], [...texto('Lis'), 'abortar', ...texto('to.', 1), ...fin()]] } })
    const continuacion = llamadasIA.filter((l) => l.stream)[1]
    verificar(d.streams === 2 && continuacion?.señal?.aborted === true && d.texto === 'Voy a registrar. Lis' && tiene(d, 'observada etapa=continuacion') && sinRespaldo(d), `6c. Cancelada durante la continuación: se aborta, sin reintento ni aviso de error («${d.texto}», ${cancelaciones(d).join(' | ')})`)
  }

  // 7. Clasificador: contrato directo (cliente simulado).
  {
    const { clasificarNivel0 } = await import('../lib/clasificadorNivel0')
    const { esCancelacionChat } = await import('../lib/chat/cancelacionChat')
    const sesion = { grupo_activo_id: null, alumnos_del_grupo_activo: [], fecha_actual: '2026-12-09' } as never
    let llamadas = 0
    let opcionesRecibidas: { signal?: AbortSignal } | undefined
    const ac = new AbortController()
    const falla = { messages: { create: async (_p: Anthropic.MessageCreateParamsNonStreaming, o?: { signal?: AbortSignal }) => { llamadas++; opcionesRecibidas = o; ac.abort(); throw abortError() } } }
    const e1 = await clasificarNivel0('hola', sesion, [], falla, ac.signal).then(() => null, (e) => e)
    verificar(esCancelacionChat(e1) && e1.etapa === 'nivel0' && llamadas === 1 && opcionesRecibidas?.signal === ac.signal, '7a. Nivel0 recibe la señal; abort → CancelacionChat, una sola llamada')
    llamadas = 0
    const e2 = await clasificarNivel0('hola', sesion, [], falla, AbortSignal.abort()).then(() => null, (e) => e)
    verificar(esCancelacionChat(e2) && e2.etapa === 'antes_de_nivel0' && llamadas === 0, '7b. Señal ya cancelada: Nivel0 no se llama')
    const jsonMalo = { messages: { create: async () => { llamadas++; if (llamadas === 1) ac2.abort(); return { content: [{ type: 'text', text: 'no es json' }], stop_reason: 'end_turn', usage: { input_tokens: 1, output_tokens: 1 } } as unknown as Anthropic.Message } } }
    const ac2 = new AbortController()
    llamadas = 0
    const e3 = await clasificarNivel0('hola', sesion, [], jsonMalo, ac2.signal).then(() => null, (e) => e)
    verificar(esCancelacionChat(e3) && e3.etapa === 'nivel0_reintento' && llamadas === 1, '7c. JSON inválido con la petición ya cancelada: no se repite la llamada')
    llamadas = 0
    const errorReal = { messages: { create: async () => { llamadas++; throw new Error('fetch failed') } } }
    const c4 = await clasificarNivel0('hola', sesion, [], errorReal, new AbortController().signal)
    verificar(c4.fallo_tecnico?.motivo === 'error_llamada' && llamadas === 2, '7d. Error real sin cancelación (conexión, transitorio): un reintento y luego fallo técnico como siempre')
  }

  // 8. Turnos duraderos: la desconexión no cancela su generación.
  {
    const { ejecutarEnTurno, enTurnoDuradero } = await import('../lib/chat/contextoTurno')
    const { crearControlCancelacion } = await import('../lib/chat/cancelacionChat')
    const { puenteDuradero } = await import('../lib/chat/turnosChat')
    const ac = new AbortController()
    const control = ejecutarEnTurno({ conversacionId: 'c', ajuste: null }, () => crearControlCancelacion(enTurnoDuradero() ? null : ac.signal, () => {}))
    ac.abort()
    verificar(!control.cancelada && !enTurnoDuradero(), '8a. Dentro de un turno duradero la señal de la petición no se vincula: el abort no cancela')
    const ruta = readFileSync('app/api/chat/route.ts', 'utf-8')
    verificar(ruta.includes('crearControlCancelacion(enTurnoDuradero() ? null : req.signal)'), '8b. /api/chat vincula req.signal solo fuera de un turno duradero')
    let fuenteCancelada = false
    let guardado: string | null = null
    const partes = ['uno ', 'dos ', 'tres']
    const fuente = new ReadableStream<Uint8Array>({
      pull(c) { const p = partes.shift(); if (p) c.enqueue(codificador.encode(p)); else c.close() },
      cancel() { fuenteCancelada = true },
    })
    let tarea: Promise<unknown> = Promise.resolve()
    const salida = puenteDuradero(fuente, async (crudo) => { guardado = crudo; return null }, async () => {}, (t) => { tarea = t() })
    await salida.getReader().cancel()
    await tarea
    verificar(!fuenteCancelada && guardado === 'uno dos tres', `8c. Puente duradero: el cliente cancela y la generación igual se completa y se guarda («${guardado}»)`)
  }

  // 9. Telemetría sin contenido.
  {
    const r = await ejecutar({ guion: { streams: [[...texto('Dato privado de Alumna'), 'abortar', ...fin()]] } })
    verificar(cancelaciones(r).length === 2 && cancelaciones(r).every((l) => /^\[CANCELACION\]\[chat\] (solicitada origen=\w+ )?(observada )?etapa=\w+ ms=\d+$/.test(l) && !l.includes('Alumna')), `9. Dos líneas por cancelación (solicitada/observada), solo origen, etapa y ms (${cancelaciones(r).join(' | ')})`)
  }


  // 10. Motor Sonnet 5.6 (MOTOR_IA): razonamiento adaptativo en la respuesta y
  // la continuación; los bloques de razonamiento firmados se devuelven antes
  // de la herramienta y nunca llegan al docente; Nivel 0 sin razonamiento.
  {
    const razonamiento = (index: number, t: string, firma: string): Paso[] => [
      { type: 'content_block_start', index, content_block: { type: 'thinking', thinking: '', signature: '' } } as never,
      { type: 'content_block_delta', index, delta: { type: 'thinking_delta', thinking: t } } as never,
      { type: 'content_block_delta', index, delta: { type: 'signature_delta', signature: firma } } as never,
      { type: 'content_block_stop', index } as never,
    ]
    const herramientaEn = (index: number): Paso[] => herramienta.map((p) => ({ ...(p as object), index }) as never)
    const sinLatidos = (t: string) => t.replace(/\[\[LATIDO\]\]/g, '')
    process.env.MOTOR_IA = 'sonnet-5-6'
    const r = await ejecutar({ guion: { streams: [[...razonamiento(0, 'Pensamiento interno del modelo', 'firma-1'), ...texto('Voy a registrar. ', 1), ...herramientaEn(2), ...fin('tool_use')], [...razonamiento(0, 'Otro pensamiento', 'firma-2'), ...texto('Listo.', 1), ...fin()]] } })
    const [clasificacion, respuesta, continuacion] = llamadasIA.map((l) => l.cuerpo as Record<string, unknown> & { messages: { role: string; content: unknown }[] })
    const asistente = continuacion?.messages.at(-2)?.content as { type: string; thinking?: string; signature?: string }[] | undefined
    verificar(r.status === 200 && sinLatidos(r.texto) === 'Voy a registrar. Listo.' && !r.texto.includes('Pensamiento') && !r.texto.includes('firma') && r.streams === 2,
      `10a. Sonnet 5.6: herramienta + continuación completas; el razonamiento nunca llega al docente («${sinLatidos(r.texto)}»)`)
    verificar(clasificacion?.model === 'claude-sonnet-5-6' && !('thinking' in clasificacion) && !('output_config' in clasificacion)
      && [respuesta, continuacion].every((c) => c?.model === 'claude-sonnet-5-6' && c.max_tokens === 20000 && JSON.stringify(c.thinking) === '{"type":"adaptive"}' && JSON.stringify(c.output_config) === '{"effort":"medium"}' && !('temperature' in c) && !('top_k' in c) && !('tool_choice' in c)),
      '10b. Parámetros del motor: Nivel 0 Sonnet 5.6 sin razonamiento; respuesta y continuación Sonnet 5.6, razonamiento adaptativo, esfuerzo medio, 20,000 tokens; sin temperature, top_k ni tool_choice')
    verificar(asistente?.length === 2 && asistente[0].type === 'thinking' && asistente[0].thinking === 'Pensamiento interno del modelo' && asistente[0].signature === 'firma-1' && asistente[1].type === 'tool_use',
      '10c. Continuación: el bloque de razonamiento firmado se devuelve íntegro y antes de la llamada a la herramienta')
    verificar(/\[\[LATIDO\]\]/.test(r.texto) && !tiene(r, '[MOTOR_IA]'), '10d. Mientras el modelo razona sin texto visible, la conexión recibe latidos (el cliente los descarta)')
    delete process.env.MOTOR_IA
    const a = await ejecutar({ guion: { streams: [[...texto('Voy a registrar. '), ...herramienta, ...fin('tool_use')], [...texto('Listo.'), ...fin()]] } })
    const [ca, ra, ka] = llamadasIA.map((l) => l.cuerpo as Record<string, unknown> & { messages: { content: unknown }[] })
    verificar(a.texto === 'Voy a registrar. Listo.' && ca?.model === 'claude-sonnet-4-6' && [ra, ka].every((c) => c?.model === 'claude-sonnet-4-6' && c.max_tokens === 8000 && !('thinking' in c) && !('output_config' in c))
      && JSON.stringify((ka?.messages.at(-2)?.content as { type: string }[]).map((b) => b.type)) === '["tool_use"]',
      '10e. Sin MOTOR_IA: configuración anterior idéntica (Sonnet 4.6, 8000 tokens, sin razonamiento; continuación solo con la herramienta)')
    process.env.MOTOR_IA = 'opus-desconocido'
    const x = await ejecutar({ guion: { streams: [[...texto('Hola.'), ...fin()]] } })
    verificar(x.texto === 'Hola.' && llamadasIA.every((l) => l.cuerpo.model === 'claude-sonnet-4-6') && llamadasIA.length === 2 && x.registro.filter((l) => l.startsWith('[MOTOR_IA] valor no reconocido')).length === 1,
      '10f. Valor desconocido: no cambia el motor (anterior), lo registra como error y no hace llamadas adicionales')
    delete process.env.MOTOR_IA
  }

  console.info(`\n${total - fallos}/${total} verificaciones correctas`)
  process.exit(fallos ? 1 : 0)
})()
