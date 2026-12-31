// Operaciones documentales con progreso real (lib/chat/operacionChat.ts y
// lib/asistente/progresoOperacion.ts), sin red ni IA real y con tiempos
// escalados (milisegundos en lugar de segundos):
// A. El helper del servidor: respuesta abierta de inmediato, etapas,
//    latido, límite global y cancelación (sin cortar una escritura).
// B. La ruta real (/api/chat y /api/chat/voz) en una edición con PDF del
//    documento activo: Sonnet tarda sin emitir texto, la respuesta ya está
//    abierta, la tarjeta PDF llega al final; turno duradero sin marcadores
//    guardados; voz cancelada durante la redacción.
// C. El motor del cliente (MotorTextoClaude real): fase larga que termina,
//    operación bloqueada con la conexión viva, conexión perdida, aviso de
//    error y conversación normal sin cambios.
//   npx tsx scripts/verificar-operacion-documental.ts

export {}

process.env.NEXT_PUBLIC_SUPABASE_URL = 'https://prueba.supabase.co'
process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY = 'anon-prueba'
process.env.SUPABASE_SERVICE_ROLE_KEY = 'servicio-prueba'
process.env.ANTHROPIC_API_KEY = 'prueba-sin-red'
process.env.OPENAI_API_KEY = 'prueba-sin-red'

import type { SupabaseClient } from '@supabase/supabase-js'

let fallos = 0
let total = 0
function verificar(ok: boolean, nombre: string) {
  total++
  if (!ok) fallos++
  console.info(`${ok ? '✓' : '✗'} ${nombre}`)
}
const registro: string[] = []
console.log = (...a: unknown[]) => { registro.push(a.map(String).join(' ')) }
console.error = () => {}

const USUARIO = '00000000-0000-4000-8000-00000000000a'
const CONV = '00000000-0000-4000-8000-0000000000c1'
const TURNO = 'f0000000-0000-4000-8000-000000000001'
const DOC = '📝 ACTIVIDAD: FRACCIONES\n\nGrado: 3°\n\n1. Ordena de menor a mayor: 3/4, 1/8, 1/2.\n\n💬 CIERRE\nComparte tu respuesta.'
const espera = (ms: number) => new Promise((r) => setTimeout(r, ms))
const decodificador = new TextDecoder()

;(async () => {
  const op = await import('../lib/chat/operacionChat')
  const prog = await import('../lib/asistente/progresoOperacion')
  const { crearControlCancelacion, CancelacionChat } = await import('../lib/chat/cancelacionChat')

  // Lector de una respuesta con la hora de cada fragmento.
  const leer = async (r: Response) => {
    const partes: { t: number; texto: string }[] = []
    const inicio = Date.now()
    const lector = r.body!.getReader()
    for (;;) {
      const { done, value } = await lector.read()
      if (done) break
      partes.push({ t: Date.now() - inicio, texto: decodificador.decode(value) })
    }
    return { partes, texto: partes.map((p) => p.texto).join('') }
  }
  const latidos = (texto: string) => texto.split('[[LATIDO]]').length - 1

  // ======================= A. Helper del servidor =======================
  op.LIMITES_OPERACION.latidoMs = 15
  op.LIMITES_OPERACION.presupuestoMs = 400
  {
    const cancelacion = crearControlCancelacion(null, () => {})
    let soltar!: () => void
    const sonnet = new Promise<void>((r) => { soltar = r })
    const inicio = Date.now()
    const r = op.respuestaDeOperacion(cancelacion, 'aviso', async (progreso) => {
      progreso('redaccion', 300)
      await sonnet
      progreso('archivo', null)
      await espera(20)
      return 'Documento generado correctamente.\n[[DOCUMENTO_ARCHIVO:e30=]]'
    })
    const abierta = Date.now() - inicio
    const lectura = leer(r)
    await espera(120)
    soltar()
    const { partes, texto } = await lectura
    const leido = prog.leerProgresoOperacion(texto)
    verificar(abierta < 50 && partes[0].t < 50 && partes[0].texto.startsWith('[[OPERACION:'), `A1. La respuesta se abre de inmediato (${abierta} ms) y el primer dato es la etapa anunciada, no el resultado`)
    verificar(latidos(texto) >= 5 && partes.filter((p) => p.t < 120).every((p) => !p.texto.includes('Documento')), `A2. Fase larga sin texto: solo latidos (${latidos(texto)}) mientras Sonnet trabaja; el resultado sale al final`)
    verificar(leido.eventos === 2 && leido.ultimo?.etapa === 'archivo' && leido.ultimo.limiteMs === null && leido.error === null && leido.texto.trim() === 'Documento generado correctamente.\n[[DOCUMENTO_ARCHIVO:e30=]]', 'A3. Etapas reales (redacción con su límite, archivo sin límite propio) y el resultado intacto al quitar el progreso')
    const antes = latidos(texto)
    await espera(60)
    verificar(latidos(texto) === antes, 'A4. Al terminar, el latido se detiene')
  }
  {
    // Operación bloqueada: la conexión sigue viva (latidos), pero el límite global la corta.
    const cancelacion = crearControlCancelacion(null, () => {})
    let llamadasIA = 0
    const r = op.respuestaDeOperacion(cancelacion, 'aviso', async (progreso) => {
      progreso('redaccion', null)
      llamadasIA++
      await new Promise((_r, rechazar) => cancelacion.señal.addEventListener('abort', () => rechazar(new Error('abort'))))
        .catch(() => { throw new CancelacionChat('claude-documento-combinado') })
      cancelacion.verificar('antes_de_archivo')
      llamadasIA++
      return 'nunca'
    })
    const { partes, texto } = await leer(r)
    const leido = prog.leerProgresoOperacion(texto)
    const final = partes[partes.length - 1].t
    verificar(cancelacion.cancelada && leido.error === op.AVISO_OPERACION_SIN_TIEMPO && final >= 390 && final < 600 && llamadasIA === 1 && latidos(texto) >= 15,
      `A5. Operación bloqueada: ${latidos(texto)} latidos no la mantienen viva; el presupuesto (${final} ms) la cancela y avisa, sin nuevas llamadas`)
  }
  {
    // Cancelación del cliente durante la redacción: se detiene sin aviso ni llamadas nuevas.
    const cancelacion = crearControlCancelacion(null, () => {})
    let llamadasIA = 0
    const r = op.respuestaDeOperacion(cancelacion, 'aviso', async (progreso) => {
      progreso('redaccion', 300)
      llamadasIA++
      await new Promise((_r, rechazar) => cancelacion.señal.addEventListener('abort', () => rechazar(new CancelacionChat('claude-documento-combinado'))))
      llamadasIA++
      return 'nunca'
    })
    setTimeout(() => cancelacion.cancelar('cliente'), 40)
    const { texto } = await leer(r)
    verificar(llamadasIA === 1 && !prog.leerProgresoOperacion(texto).error && !texto.includes('nunca'), 'A6. Cancelación durante la redacción: el trabajo se detiene, sin aviso (nadie lo espera) ni llamadas nuevas')
  }
  {
    // Cancelación durante la generación del archivo: la escritura iniciada termina.
    const cancelacion = crearControlCancelacion(null, () => {})
    let escrito = false
    let etapasDespues = 0
    const r = op.respuestaDeOperacion(cancelacion, 'aviso', async (progreso) => {
      progreso('archivo', null)
      await espera(60) // subida y registro: no reciben la señal
      escrito = true
      if (cancelacion.cancelada) { etapasDespues = 0; return 'Documento generado correctamente.' }
      etapasDespues++
      return 'Documento generado correctamente.'
    })
    setTimeout(() => cancelacion.cancelar('cliente'), 20)
    await leer(r)
    verificar(escrito && etapasDespues === 0, 'A7. Cancelación durante la generación del archivo: la escritura ya iniciada termina; no empieza nada nuevo')
  }

  {
    // El presupuesto cuenta desde el inicio de la petición (sesión, contexto, Nivel0).
    const cancelacion = crearControlCancelacion(null, () => {})
    await espera(150)
    const inicio = Date.now()
    const r = op.respuestaDeOperacion(cancelacion, 'aviso', async (progreso) => {
      progreso('redaccion', null)
      await new Promise((_r, rechazar) => cancelacion.señal.addEventListener('abort', () => rechazar(new CancelacionChat('claude-documento-combinado'))))
      return 'nunca'
    })
    const { texto } = await leer(r)
    const desdeApertura = Date.now() - inicio
    verificar(prog.leerProgresoOperacion(texto).error === op.AVISO_OPERACION_SIN_TIEMPO && desdeApertura >= 230 && desdeApertura < 330 && !/Toca para/i.test(op.AVISO_OPERACION_SIN_TIEMPO),
      `A8. El presupuesto descuenta lo ya consumido: 150 ms previos + ${desdeApertura} ms de operación ≈ 400 ms; aviso sin promesa de «Toca para reintentar»`)
  }
  {
    // Fragmentación: ningún prefijo deja ver un marcador (ni su inicio ni parte de su contenido).
    const limpio = 'Hola. Documento generado correctamente.'
    const conProgreso = `Hola. ${prog.marcadorOperacion({ operacion: 'documento', etapa: 'redaccion', limiteMs: 55_000 })}[[LATIDO]]Documento generado correctamente.`
    const conError = `Hola. [[LATIDO]]${prog.marcadorErrorOperacion('No pude generar el documento.')}`
    const { sinTextoFinalParcial } = await import('../lib/asistente/textoFinalChat')
    const fugas = [conProgreso, conError].flatMap((t) => Array.from({ length: t.length + 1 }, (_x, n) => sinTextoFinalParcial(t.slice(0, n)))).filter((v) => !limpio.startsWith(v))
    verificar(fugas.length === 0, `F1. Texto parcial con marcadores cortados en cualquier punto: nunca se ve ni un fragmento (${fugas.length} fugas)`)
  }

  // ======================= B. Ruta real =======================
  const { conTurnoDuradero } = await import('../lib/chat/turnosChat')
  const { atenderVozCancelable } = await import('../lib/chat/transporteVoz')
  type Rpc = { nombre: string; args: Record<string, unknown> }
  const entorno = () => {
    const servidor: Rpc[] = []
    const tareas: Promise<unknown>[] = []
    const deps = {
      clienteDocente: () => ({ rpc: async () => ({ data: { resultado: 'adquirido', turno: { id: TURNO, estado: 'generating' }, ejecucion_id: 'e0000000-0000-4000-8000-000000000001' }, error: null }) }) as unknown as SupabaseClient,
      clienteServidor: () => ({ rpc: async (nombre: string, args: Record<string, unknown>) => {
        servidor.push({ nombre, args })
        if (nombre === 'completar_turno_chat') return { data: { resultado: 'completado', turno: { id: TURNO, mensaje_asistente_id: `${CONV}:turno-${TURNO}` } }, error: null }
        return { data: { resultado: 'fallido' }, error: null }
      } }) as unknown as SupabaseClient,
      despues: (tarea: () => Promise<unknown>) => { tareas.push(tarea()) },
    }
    return { deps, servidor, terminar: () => Promise.all(tareas) }
  }
  const json = (c: unknown, s = 200) => new Response(JSON.stringify(c), { status: s, headers: { 'content-type': 'application/json' } })
  const sse = (e: { type: string }) => `event: ${e.type}\ndata: ${JSON.stringify(e)}\n\n`
  let clasificacion: Record<string, unknown> = {}
  const ia = { nivel0: 0, sonnet: 0, stream: 0, subidas: 0, sonnetAbortado: false, sonnetTerminado: false, retrasoSonnetMs: 0, errorSonnet: false }
  let textoSonnet = ''
  const anthropic = async (init?: RequestInit) => {
    const c = JSON.parse(String(init?.body)) as { stream?: boolean; max_tokens?: number }
    if (!c.stream && c.max_tokens === 1500) {
      ia.nivel0++
      return json({ id: 'm', type: 'message', role: 'assistant', model: 'x', content: [{ type: 'text', text: JSON.stringify({ nivel_ejecucion: 4, requiere_ia: true, requiere_contexto_memoria: true, ...clasificacion, ...(clasificacion.intencion_principal === 'editar_documento_activo' && !('alcance_edicion' in clasificacion) ? { alcance_edicion: { cambios: [{ operacion: 'reformular', objetivo: ['documento'] }] } } : {}) }) }], stop_reason: 'end_turn', usage: { input_tokens: 1, output_tokens: 1 } })
    }
    if (!c.stream) {
      ia.sonnet++
      if (ia.errorSonnet) return json({ type: 'error', error: { type: 'invalid_request_error', message: 'solicitud inválida' } }, 400)
      // Fase larga sin texto parcial (no hay streaming en CASO 3).
      await new Promise<void>((ok, ko) => {
        const t = setTimeout(() => { ia.sonnetTerminado = true; ok() }, ia.retrasoSonnetMs)
        init?.signal?.addEventListener('abort', () => { clearTimeout(t); ia.sonnetAbortado = true; ko(new DOMException('aborted', 'AbortError')) })
      })
      return json({ id: 'm', type: 'message', role: 'assistant', model: 'x', content: [{ type: 'text', text: textoSonnet }], stop_reason: 'end_turn', usage: { input_tokens: 1, output_tokens: 1 } })
    }
    ia.stream++
    const eventos = [
      { type: 'message_start', message: { id: 'm', type: 'message', role: 'assistant', model: 'x', content: [], stop_reason: null, stop_sequence: null, usage: { input_tokens: 1, output_tokens: 1 } } },
      { type: 'content_block_start', index: 0, content_block: { type: 'text', text: '' } },
      { type: 'content_block_delta', index: 0, delta: { type: 'text_delta', text: 'Con gusto, aquí estoy.' } },
      { type: 'content_block_stop', index: 0 },
      { type: 'message_delta', delta: { stop_reason: 'end_turn', stop_sequence: null }, usage: { output_tokens: 3 } },
      { type: 'message_stop' },
    ]
    return new Response(eventos.map(sse).join(''), { headers: { 'content-type': 'text/event-stream' } })
  }
  const filaReferente = { id: `${CONV}:msg-7`, rol: 'asistente', texto: DOC, contenido: {}, creado_en: '2026-12-11T00:00:00Z' }
  // Rutas relativas (/api/chat…) las atiende la sección C.
  let rutaCliente: ((url: string, init?: RequestInit) => Promise<Response>) | null = null
  globalThis.fetch = (async (entrada: RequestInfo | URL, init?: RequestInit) => {
    const url = typeof entrada === 'string' ? entrada : entrada instanceof URL ? entrada.href : entrada.url
    if (url.startsWith('/api/')) return rutaCliente!(url, init)
    const metodo = init?.method ?? 'GET'
    const objeto = new Headers(init?.headers).get('accept')?.includes('vnd.pgrst.object') ?? false
    if (url.includes('/auth/v1/user')) return json({ id: USUARIO, aud: 'authenticated', role: 'authenticated', email: 'a@prueba.mx', app_metadata: {}, user_metadata: {}, created_at: '2026-01-01T00:00:00Z' })
    if (url.includes('/rpc/adquirir_turno_chat')) return json({ message: 'turno ya adquirido por el entorno de prueba' }, 400)
    if (url.includes('api.anthropic.com')) return anthropic(init)
    if (url.includes('api.openai.com')) return json({ error: { message: 'sin red' } }, 400)
    if (url.includes('/rest/v1/conversaciones_chat')) { const f = { id: CONV, grupo_contexto_version: 0, grupo_id: null, eliminada_en: null }; return json(objeto ? f : [f]) }
    if (url.includes('/rest/v1/turnos_chat')) return json([])
    if (url.includes('/rest/v1/mensajes_chat')) {
      const q = decodeURIComponent(url)
      if (q.includes('documentoOrigenId') || q.includes('id=in.')) return json([])
      return json(objeto ? filaReferente : [filaReferente])
    }
    if (url.includes('/rest/v1/archivos_generados')) return json(metodo === 'GET' ? [] : [{ id: '00000000-0000-4000-8000-0000000000f1' }])
    if (url.includes('/storage/v1/object/documentos-generados-ia/') && metodo === 'POST') { ia.subidas++; return json({ Key: 'k', Id: 'k' }) }
    if (url.includes('/storage/v1/object/sign/')) return metodo === 'HEAD' ? new Response(null, { status: 200 }) : json({ signedURL: '/object/sign/k?token=t' })
    if (url.includes('/storage/v1/')) return json({ id: 'documentos-generados-ia', name: 'documentos-generados-ia' })
    if (url.includes('prueba.supabase.co')) return json(objeto ? null : [])
    return json({}, 404)
  }) as typeof fetch
  const chat = await import('../app/api/chat/route')
  const cuerpo = (extra: Record<string, unknown> = {}) => ({ mensaje: 'Agrégale una conclusión sobre la importancia de las fracciones y guárdalo en PDF', accessToken: 'valido', userId: USUARIO, conversacionId: CONV, historial: [{ role: 'assistant', content: DOC }], documentoReferente: { id: 'msg-7', texto: DOC }, ...extra })
  const peticion = (c: Record<string, unknown>, signal?: AbortSignal) => new Request('http://localhost/api/chat', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(c), signal })
  const reiniciarIA = () => Object.assign(ia, { nivel0: 0, sonnet: 0, stream: 0, subidas: 0, sonnetAbortado: false, sonnetTerminado: false, retrasoSonnetMs: 0, errorSonnet: false })
  op.LIMITES_OPERACION.latidoMs = 20
  op.LIMITES_OPERACION.presupuestoMs = 5_000
  clasificacion = { intencion_principal: 'editar_documento_activo', formato_documento_activo: 'pdf' }
  textoSonnet = `${DOC}\n\nCONCLUSIÓN: las fracciones están en la vida cotidiana.`

  {
    // Voz (sin turno duradero): Sonnet tarda «más de 35 s» (escalado) sin texto.
    reiniciarIA()
    ia.retrasoSonnetMs = 250
    const tareas: Promise<unknown>[] = []
    const r = await atenderVozCancelable(peticion(cuerpo({ channel: 'voice' })), (x) => chat.POST(x as never), { proteger: (t) => { tareas.push(t) } })
    const sonnetEnCurso = !ia.sonnetTerminado && ia.subidas === 0
    const { partes, texto } = await leer(r)
    await Promise.all(tareas)
    const leido = prog.leerProgresoOperacion(texto)
    // El resultado empieza con su confirmación contextual (confirmacionOperacion.ts).
    const antesDelResultado = partes.filter((p) => !p.texto.includes('Listo, actualicé'))
    const archivo = /\[\[DOCUMENTO_ARCHIVO:([^\]]+)\]\]/.exec(leido.texto)
    const tarjeta = archivo ? JSON.parse(Buffer.from(archivo[1], 'base64').toString('utf-8')) as { tipo?: string } : null
    verificar(r.status === 200 && sonnetEnCurso, 'B1. Respuesta abierta (200) mientras Sonnet sigue redactando: el límite previo a la respuesta del cliente ya no depende de la duración de la operación')
    verificar(antesDelResultado.length >= 5 && antesDelResultado.every((p) => prog.sinMarcadoresDeOperacion(p.texto).trim() === ''), `B2. Fase larga de Sonnet sin texto parcial: ${antesDelResultado.length} fragmentos, solo progreso y latidos`)
    verificar(leido.eventos === 2 && leido.error === null && tarjeta?.tipo === 'pdf' && leido.texto.includes('[[VERSION_DE:msg-7]]') && leido.texto.includes('[[DOCUMENTO_CONTENIDO:'), 'B3. Termina bien: etapas redacción → archivo y la tarjeta PDF de la versión nueva')
    verificar(ia.nivel0 === 1 && ia.sonnet === 1 && ia.stream === 0 && ia.subidas === 1, `B4. Sin llamadas de IA adicionales: Nivel0 ${ia.nivel0}, Sonnet ${ia.sonnet}, stream ${ia.stream}; una subida`)
  }
  {
    // Turno duradero de texto: lo guardado no lleva progreso.
    reiniciarIA()
    ia.retrasoSonnetMs = 120
    const e = entorno()
    const r = await conTurnoDuradero(peticion(cuerpo({ requestId: 'req-prueba-0001', mensajeUsuarioId: `${CONV}:msg-u`, protocoloTurno: 1 })), (x) => chat.POST(x as never), e.deps)
    const { texto } = await leer(r)
    await e.terminar()
    const completar = e.servidor.find((x) => x.nombre === 'completar_turno_chat')?.args
    const contenido = completar?.p_contenido as { archivo?: { tipo?: string }; versionDe?: string } | null
    verificar(!!completar && !String(completar.p_texto_crudo).includes('[[OPERACION') && !String(completar.p_texto_crudo).includes('[[LATIDO') && /^Listo, actualicé tu actividad: .+ Te dejé el PDF\.$/.test(String(completar.p_texto_final)) && prog.sinMarcadoresDeOperacion(texto).includes(String(completar.p_texto_final)) && contenido?.archivo?.tipo === 'pdf' && contenido.versionDe === 'msg-7',
      'B5. Turno duradero: se guarda el mensaje con su PDF y su vínculo, sin marcadores de progreso en texto_crudo ni en el texto')
    verificar(latidos(texto) >= 3 && texto.includes('[[TURNO:'), 'B6. …el cliente recibió el progreso por el stream y la confirmación de guardado al final')
  }
  {
    // Turno duradero cuya operación falla: turno fallido (recuperable), nunca un mensaje.
    reiniciarIA()
    ia.errorSonnet = true
    const e = entorno()
    const r = await conTurnoDuradero(peticion(cuerpo({ requestId: 'req-prueba-0002', mensajeUsuarioId: `${CONV}:msg-u2`, protocoloTurno: 1 })), (x) => chat.POST(x as never), e.deps)
    const { texto } = await leer(r)
    await e.terminar()
    const fallo = e.servidor.find((x) => x.nombre === 'fallar_turno_chat')?.args
    verificar(!e.servidor.some((x) => x.nombre === 'completar_turno_chat') && fallo?.p_codigo === 'error_generacion' && !String(fallo.p_texto_parcial).includes('[[') && prog.leerProgresoOperacion(texto).error !== null && texto.includes('[[TURNO:'),
      'B7. Operación fallida en un turno duradero: turno fallido (sin marcadores guardados), aviso por el stream y cierre fallido; nada se materializa')
  }
  {
    // Voz cancelada durante la redacción: Sonnet se aborta y no se genera archivo.
    reiniciarIA()
    ia.retrasoSonnetMs = 2_000
    registro.length = 0
    const corte = new AbortController()
    const tareas: Promise<unknown>[] = []
    const r = await atenderVozCancelable(peticion(cuerpo({ channel: 'voice' }), corte.signal), (x) => chat.POST(x as never), { proteger: (t) => { tareas.push(t) } })
    const lectura = leer(r).catch(() => null)
    await espera(60)
    corte.abort()
    await Promise.all(tareas)
    await lectura
    verificar(ia.sonnetAbortado && ia.subidas === 0 && ia.sonnet === 1 && registro.some((l) => l.includes('[CANCELACION][chat] observada')),
      'B8. Voz cancelada durante la redacción: Sonnet se aborta, no se genera ni sube el archivo, sin llamadas nuevas')
  }
  {
    // Conversación normal: sin progreso ni cambios.
    reiniciarIA()
    clasificacion = { intencion_principal: 'conversacion_general', nivel_ejecucion: 3 }
    const r = await chat.POST(peticion(cuerpo({ mensaje: 'Gracias', channel: 'voice' })) as never)
    const { texto } = await leer(r)
    verificar(!texto.includes('[[OPERACION') && !texto.includes('[[LATIDO') && texto.includes('Con gusto, aquí estoy.') && ia.sonnet === 0 && ia.stream === 1, 'B9. Respuesta conversacional normal: streaming de siempre, sin progreso ni latidos')
  }

  {
    // Turno duradero que recibe los marcadores partidos en fragmentos de 3 caracteres.
    const tarjeta = `[[DOCUMENTO_ARCHIVO:${Buffer.from(JSON.stringify({ tipo: 'pdf', nombre: 'A.pdf', url: 'https://x', archivoId: '00000000-0000-4000-8000-0000000000f1' }), 'utf-8').toString('base64')}]]`
    const enTrozos = (t: string) => async () => new Response(new ReadableStream<Uint8Array>({
      async start(c) {
        for (let i = 0; i < t.length; i += 3) { c.enqueue(new TextEncoder().encode(t.slice(i, i + 3))); if (i % 30 === 0) await espera(0) }
        c.close()
      },
    }))
    const evento = prog.marcadorOperacion({ operacion: 'documento', etapa: 'redaccion', limiteMs: 55_000 })
    const e = entorno()
    const r = await conTurnoDuradero(peticion(cuerpo({ requestId: 'req-prueba-0003', mensajeUsuarioId: `${CONV}:msg-u3`, protocoloTurno: 1 })), enTrozos(`${evento}[[LATIDO]]Documento generado correctamente.\n${tarjeta}`), e.deps)
    await leer(r); await e.terminar()
    const completar = e.servidor.find((x) => x.nombre === 'completar_turno_chat')?.args
    const e2 = entorno()
    const r2 = await conTurnoDuradero(peticion(cuerpo({ requestId: 'req-prueba-0004', mensajeUsuarioId: `${CONV}:msg-u4`, protocoloTurno: 1 })), enTrozos(`${evento}[[LATIDO]]${prog.marcadorErrorOperacion('No pude generar el documento.')}`), e2.deps)
    await leer(r2); await e2.terminar()
    verificar(!!completar && !/\[\[(OPERACION|LATIDO)/.test(String(completar.p_texto_crudo)) && completar.p_texto_final === 'Documento generado correctamente.' && (completar.p_contenido as { archivo?: { tipo?: string } })?.archivo?.tipo === 'pdf'
      && e2.servidor.some((x) => x.nombre === 'fallar_turno_chat') && !e2.servidor.some((x) => x.nombre === 'completar_turno_chat'),
      'F2. Turno duradero con marcadores fragmentados: texto_crudo y mensaje limpios; el aviso de error fragmentado deja el turno fallido')
  }

  // ======================= C. Motor del cliente =======================
  const { supabase } = await import('../lib/supabaseClient')
  const sb = supabase as unknown as Record<string, unknown>
  const auth = sb.auth as Record<string, unknown>
  auth.getUser = async () => ({ data: { user: { id: USUARIO } }, error: null })
  auth.getSession = async () => ({ data: { session: { user: { id: USUARIO }, access_token: 'token' } }, error: null })
  const consulta: Record<string, unknown> = {}
  for (const m of ['select', 'eq', 'single', 'maybeSingle', 'insert', 'upsert', 'update', 'order', 'limit', 'in']) consulta[m] = () => consulta
  consulta.then = (ok: (r: unknown) => unknown) => Promise.resolve({ data: null, error: null }).then(ok)
  sb.from = () => consulta
  const motorMod = await import('../lib/asistente/motores/motorTextoClaude')
  motorMod.LIMITES_OPERACION_CLIENTE.margenEtapaMs = 40
  motorMod.LIMITES_OPERACION_CLIENTE.sinActividadMs = 80
  motorMod.LIMITES_OPERACION_CLIENTE.globalMs = 2_000
  const tarjetaPdf = `[[DOCUMENTO_ARCHIVO:${Buffer.from(JSON.stringify({ tipo: 'pdf', nombre: 'Actividad.pdf', url: 'https://x/a.pdf', archivoId: '00000000-0000-4000-8000-0000000000f1' }), 'utf-8').toString('base64')}]]`
  type Paso = { ms: number; texto?: string; fin?: 'cerrar' | 'colgar' }
  let guion: Paso[] = []
  let llamadasRuta: string[] = []
  let abortada = false
  rutaCliente = async (url, init) => {
    llamadasRuta.push(url)
    const senal = init?.signal
    return new Response(new ReadableStream<Uint8Array>({
      async start(c) {
        let cerrada = false
        senal?.addEventListener('abort', () => { abortada = true; cerrada = true; try { c.error(new DOMException('aborted', 'AbortError')) } catch { /* cerrada */ } })
        for (const paso of guion) {
          await espera(paso.ms)
          if (cerrada) return
          if (paso.texto) c.enqueue(new TextEncoder().encode(paso.texto))
          if (paso.fin === 'cerrar') { c.close(); return }
          if (paso.fin === 'colgar') return
        }
      },
    }), { status: 200 })
  }
  const evento = (etapa: 'redaccion' | 'archivo', limiteMs: number | null) => prog.marcadorOperacion({ operacion: 'documento', etapa, limiteMs })
  const conLatidos = (desde: number, hasta: number, cada = 20): Paso[] => Array.from({ length: Math.floor((hasta - desde) / cada) }, () => ({ ms: cada, texto: '[[LATIDO]]' }))
  const enviar = async (pasos: Paso[]) => {
    guion = pasos
    llamadasRuta = []
    abortada = false
    const motor = new motorMod.MotorTextoClaude()
    const eventos: { tipo: string; texto?: string; mensaje?: string; archivo?: { tipo?: string } }[] = []
    motor.suscribir((e) => eventos.push(e as never))
    const inicio = Date.now()
    await motor.enviarTexto('Agrégale una conclusión y guárdalo en PDF', undefined, undefined, undefined, undefined, 'voz', undefined, undefined, undefined, undefined, { id: 'msg-7', texto: DOC })
    return { eventos, ms: Date.now() - inicio }
  }
  const sinMarcadores = (eventos: { texto?: string; mensaje?: string }[]) => eventos.every((e) => !/\[\[(OPERACION|LATIDO|ERROR_OPERACION)/.test(`${e.texto ?? ''}${e.mensaje ?? ''}`))
  {
    const x = await enviar([{ ms: 5, texto: evento('redaccion', 300) }, ...conLatidos(0, 240), { ms: 5, texto: evento('archivo', null) }, ...conLatidos(0, 60), { ms: 5, texto: `Documento generado correctamente.\n${tarjetaPdf}`, fin: 'cerrar' }])
    const final = x.eventos.find((e) => e.tipo === 'respuesta-final')
    const parciales = x.eventos.filter((e) => e.tipo === 'respuesta-parcial')
    verificar(!x.eventos.some((e) => e.tipo === 'error') && final?.texto === 'Documento generado correctamente.' && final.archivo?.tipo === 'pdf' && llamadasRuta[0] === '/api/chat/voz',
      `C1. Fase larga (${x.ms} ms, más que los límites de actividad y margen) que termina: tarjeta PDF entregada, sin error`)
    verificar(sinMarcadores(x.eventos) && parciales.every((e) => e.texto?.startsWith('Documento generado correctamente.')), `C2. Mientras dura: «Pensando» (ningún parcial antes del resultado: ${parciales.length} parciales, todos del resultado), nunca progreso en pantalla ni para la voz`)
  }
  {
    const x = await enviar([{ ms: 5, texto: evento('redaccion', 100) }, ...conLatidos(0, 1_000)])
    const error = x.eventos.find((e) => e.tipo === 'error')
    verificar(abortada && error?.mensaje === 'Tardó demasiado en responder. Toca para reintentar.' && x.ms >= 130 && x.ms < 400 && !x.eventos.some((e) => e.tipo === 'respuesta-final'),
      `C3. Operación bloqueada con la conexión viva: los latidos no extienden la etapa; se corta al vencer su límite + margen (${x.ms} ms) y la voz cancela el trabajo del servidor`)
  }
  {
    const x = await enviar([{ ms: 5, texto: evento('redaccion', 5_000) }, { ms: 0, fin: 'colgar' }])
    verificar(abortada && x.eventos.some((e) => e.tipo === 'error') && x.ms >= 75 && x.ms < 300, `C4. Conexión perdida (sin datos ni latidos): se detecta por inactividad del transporte (${x.ms} ms), aunque la etapa tenga margen`)
  }
  {
    const x = await enviar([{ ms: 5, texto: evento('redaccion', 300) }, { ms: 20, texto: prog.marcadorErrorOperacion('No pude generar el documento.'), fin: 'cerrar' }])
    const error = x.eventos.find((e) => e.tipo === 'error')
    verificar(error?.mensaje === 'No pude generar el documento.' && !x.eventos.some((e) => e.tipo === 'respuesta-final') && sinMarcadores(x.eventos), 'C5. Aviso de error del servidor: estado de error con su texto; ninguna respuesta del asistente')
  }
  {
    const x = await enviar([{ ms: 5, texto: 'Con gusto, ' }, { ms: 120, texto: 'aquí estoy.', fin: 'cerrar' }])
    const final = x.eventos.find((e) => e.tipo === 'respuesta-final')
    verificar(final?.texto === 'Con gusto, aquí estoy.' && !x.eventos.some((e) => e.tipo === 'error') && !abortada, 'C6. Conversación normal (sin operación anunciada): una pausa larga entre fragmentos no se corta; respuesta de siempre')
  }

  {
    const completo = `${evento('redaccion', 300)}[[LATIDO]]${evento('archivo', null)}[[LATIDO]]Documento generado correctamente.\n${tarjetaPdf}`
    const trozos: Paso[] = []
    for (let i = 0; i < completo.length; i += 3) trozos.push({ ms: 1, texto: completo.slice(i, i + 3) })
    trozos[trozos.length - 1].fin = 'cerrar'
    const x = await enviar(trozos)
    const resultado = 'Documento generado correctamente.'
    const parciales = x.eventos.filter((e) => e.tipo === 'respuesta-parcial').map((e) => e.texto ?? '')
    const final = x.eventos.find((e) => e.tipo === 'respuesta-final')
    verificar(final?.texto === resultado && final.archivo?.tipo === 'pdf' && parciales.every((p) => p === '' || resultado.startsWith(p) || p.startsWith(resultado)) && sinMarcadores(x.eventos),
      `F3. Motor del cliente con fragmentos de 3 caracteres (${trozos.length}): nunca aparece un marcador parcial y el resultado llega completo`)
  }

  console.info(`\n${total - fallos}/${total} verificaciones correctas`)
  process.exit(fallos ? 1 : 0)
})()
