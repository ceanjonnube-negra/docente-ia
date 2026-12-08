// Fin audible real de «Hablando» — sin red, sin WebRTC y sin IA. Instancia
// el MotorOpenAIRealtime real con un DataChannel simulado y verifica que
// response.done (fin de la GENERACIÓN) ya no cambia a «Te escucho» mientras
// el audio sigue sonando: el estado vuelve a «escuchando» con
// output_audio_buffer.stopped (buffer de salida vaciado: fin audible) o
// .cleared (cortado), y de inmediato si el docente interrumpe.
//   npx tsx scripts/verificar-fin-audible-voz.ts

export {}

process.env.NEXT_PUBLIC_SUPABASE_URL ??= 'https://prueba.supabase.co'
process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY ??= 'anon-prueba'

let fallos = 0
let total = 0
function verificar(ok: boolean, nombre: string) {
  total++
  if (!ok) fallos++
  console.log(`${ok ? '✓' : '✗'} ${nombre}`)
}

type Evento = { tipo: string; estado?: string; mensaje?: string }

;(async () => {
  const { MotorOpenAIRealtime } = await import('../lib/asistente/motores/motorOpenAIRealtime')
  const { textoParaLeerEnVoz } = await import('../lib/asistente/lecturaVoz')

  const nuevoMotor = () => {
    const motor = new MotorOpenAIRealtime()
    const m = motor as unknown as Record<string, unknown> & { manejarEventoServidor: (e: unknown) => void; finalizarTurno: () => Promise<void> }
    const enviados: { type: string; item?: { content?: { text?: string }[] } }[] = []
    const eventos: Evento[] = []
    m.canal = { readyState: 'open', send: (s: string) => enviados.push(JSON.parse(s)), close: () => {} }
    motor.suscribir((e) => eventos.push(e as Evento))
    motor.establecerCanalDeTexto(async () => {})
    const estados = () => eventos.filter((e) => e.tipo === 'estado-escucha').map((e) => e.estado)
    const ultimo = () => estados().at(-1)
    const srv = (type: string, extra: Record<string, unknown> = {}) => m.manejarEventoServidor({ type, ...extra })
    return { motor, m, enviados, eventos, estados, ultimo, srv }
  }
  const cerrarTurno = async (m: ReturnType<typeof nuevoMotor>['m'], texto: string) => {
    m.transcripcionUsuarioAcumulada = texto
    m.huboAudioSinConfirmar = false
    await m.finalizarTurno()
  }
  const cancels = (enviados: { type: string }[]) => enviados.filter((e) => e.type === 'response.cancel').length

  // 1. Caso central: response.done con audio todavía sonando.
  {
    const { motor, m, ultimo, estados, srv } = nuevoMotor()
    await cerrarTurno(m, '¿Qué grupo tengo activo?')
    const p1 = ultimo()
    motor.reproducirRespuestaEnVoz(textoParaLeerEnVoz('Tienes activo el grupo 3° A.'))
    const p3 = ultimo()
    srv('response.created', { response: { id: 'r1' } })
    srv('output_audio_buffer.started', { response_id: 'r1' })
    srv('response.done', { response: { id: 'r1', status: 'completed' } })
    const trasDone = ultimo()
    srv('output_audio_buffer.stopped', { response_id: 'r1' })
    verificar(p1 === 'pensando' && p3 === 'hablando', '1a. Pensando → se solicita audio → Hablando')
    verificar(trasDone === 'hablando', '1b. Llega response.done con reproducción pendiente: SIGUE en Hablando')
    verificar(ultimo() === 'escuchando' && JSON.stringify(estados()) === JSON.stringify(['pensando', 'hablando', 'escuchando']),
      `1c. Termina realmente la reproducción (output_audio_buffer.stopped) → recién entonces Te escucho: ${estados().join(' → ')}`)
  }

  // 2. Respuesta larga resumida por lecturaVoz: Hablando dura lo que se oye la frase breve.
  {
    const { motor, enviados, ultimo, estados, srv } = nuevoMotor()
    motor.reproducirRespuestaEnVoz(textoParaLeerEnVoz(`📝 EXAMEN / ACTIVIDAD\n${'Ejercicio de sumas. '.repeat(80)}`))
    const leido = enviados.find((e) => e.type === 'conversation.item.create')?.item?.content?.[0]?.text ?? ''
    srv('response.created', { response: { id: 'r2' } })
    srv('output_audio_buffer.started', { response_id: 'r2' })
    srv('response.done', { response: { id: 'r2', status: 'completed' } })
    const trasDone = ultimo()
    srv('output_audio_buffer.stopped', { response_id: 'r2' })
    verificar(leido.endsWith('Listo, te dejé el contenido completo en pantalla.') && trasDone === 'hablando' && ultimo() === 'escuchando' && estados().length === 2,
      '2. Respuesta larga → frase breve: Hablando mientras se oye la frase; Te escucho al terminar de oírse')
  }

  // 3. Interrupción mientras habla (antes de terminar la generación).
  {
    const { motor, enviados, ultimo, estados, srv, eventos } = nuevoMotor()
    motor.reproducirRespuestaEnVoz('Tienes activo el grupo 3° A y en este momento te leo la respuesta completa.')
    srv('response.created', { response: { id: 'r3' } })
    srv('output_audio_buffer.started', { response_id: 'r3' })
    const antes = cancels(enviados)
    srv('input_audio_buffer.speech_started')
    const inmediato = ultimo()
    srv('response.done', { response: { id: 'r3', status: 'cancelled' } })
    srv('output_audio_buffer.cleared', { response_id: 'r3' })
    verificar(inmediato === 'escuchando' && cancels(enviados) === antes, '3a. speech_started → Te escucho inmediatamente, sin response.cancel del cliente (sin response_cancel_not_active)')
    verificar(ultimo() === 'escuchando' && !estados().slice(estados().indexOf('escuchando')).includes('hablando') && !eventos.some((e) => e.tipo === 'error'),
      '3b. La cancelación y el buffer cortado no reabren Hablando ni producen errores')
  }

  // 3c. Interrupción cuando la generación ya terminó pero el audio aún suena.
  {
    const { motor, ultimo, estados, srv } = nuevoMotor()
    motor.reproducirRespuestaEnVoz('Tienes activo el grupo 3° A.')
    srv('response.created', { response: { id: 'r4' } })
    srv('output_audio_buffer.started', { response_id: 'r4' })
    srv('response.done', { response: { id: 'r4', status: 'completed' } })
    srv('input_audio_buffer.speech_started')
    const inmediato = ultimo()
    const n = estados().length
    srv('output_audio_buffer.cleared', { response_id: 'r4' })
    verificar(inmediato === 'escuchando' && estados().length === n, '3c. Interrumpe con audio pendiente tras response.done: Te escucho al instante; el buffer cortado no duplica estados')
  }

  // 4. Respuesta sin audio (nunca llegó output_audio_buffer.started): response.done basta.
  {
    const { motor, ultimo, srv } = nuevoMotor()
    motor.reproducirRespuestaEnVoz('Tienes activo el grupo 3° A.')
    srv('response.created', { response: { id: 'r5' } })
    srv('response.done', { response: { id: 'r5', status: 'completed' } })
    verificar(ultimo() === 'escuchando', '4. Sin audio transmitido (sin .started): response.done vuelve a Te escucho, como antes (sin esperar una señal que no llegará)')
  }

  // 5. Evento tardío de una lectura anterior no corta la lectura nueva.
  {
    const { motor, ultimo, srv } = nuevoMotor()
    motor.reproducirRespuestaEnVoz('Primera respuesta.')
    srv('response.created', { response: { id: 'rA' } })
    srv('output_audio_buffer.started', { response_id: 'rA' })
    srv('response.done', { response: { id: 'rA', status: 'completed' } })
    motor.reproducirRespuestaEnVoz('Segunda respuesta.')
    srv('output_audio_buffer.stopped', { response_id: 'rA' })
    const trasTardio = ultimo()
    srv('response.created', { response: { id: 'rB' } })
    srv('output_audio_buffer.started', { response_id: 'rB' })
    srv('output_audio_buffer.stopped', { response_id: 'rZ' })
    const trasAjeno = ultimo()
    srv('response.done', { response: { id: 'rB', status: 'completed' } })
    srv('output_audio_buffer.stopped', { response_id: 'rB' })
    verificar(trasTardio === 'hablando' && trasAjeno === 'hablando' && ultimo() === 'escuchando', '5. Un .stopped tardío o de otra respuesta no saca de Hablando a la lectura nueva')
  }

  // 6. Comando local «alto» con audio pendiente.
  {
    const { motor, m, ultimo, estados, srv } = nuevoMotor()
    motor.reproducirRespuestaEnVoz('Tienes activo el grupo 3° A.')
    srv('response.created', { response: { id: 'r6' } })
    srv('output_audio_buffer.started', { response_id: 'r6' })
    srv('response.done', { response: { id: 'r6', status: 'completed' } })
    await cerrarTurno(m, '¡Alto!')
    const n = estados().length
    srv('output_audio_buffer.stopped', { response_id: 'r6' })
    verificar(ultimo() === 'escuchando' && estados().length === n && !estados().includes('pensando'), '6. «¡Alto!»: Te escucho sin enviarse al Chat; el fin de buffer posterior no duplica estados')
  }

  // 7. Finalizar el modo voz con audio pendiente.
  {
    const { motor, eventos, srv } = nuevoMotor()
    motor.reproducirRespuestaEnVoz('Tienes activo el grupo 3° A.')
    srv('response.created', { response: { id: 'r7' } })
    srv('output_audio_buffer.started', { response_id: 'r7' })
    srv('response.done', { response: { id: 'r7', status: 'completed' } })
    await motor.detener()
    const n = eventos.filter((e) => e.tipo === 'estado-escucha').length
    srv('output_audio_buffer.stopped', { response_id: 'r7' })
    verificar(eventos.some((e) => e.tipo === 'estado' && e.estado === 'inactivo') && eventos.filter((e) => e.tipo === 'estado-escucha').length === n,
      '7. Terminar la voz: sesión inactiva y ningún evento tardío reabre estados')
  }

  // 8. Error real de Realtime y error benigno.
  {
    const { motor, eventos, srv } = nuevoMotor()
    motor.reproducirRespuestaEnVoz('Tienes activo el grupo 3° A.')
    srv('error', { error: { type: 'server_error', code: 'server_error', message: 'x' } })
    srv('error', { error: { type: 'invalid_request_error', code: 'response_cancel_not_active', message: 'y' } })
    verificar(eventos.filter((e) => e.tipo === 'error').length === 1, '8. Error real de Realtime: un solo evento de error (el servicio lo muestra en la superficie); response_cancel_not_active sigue sin error')
  }

  console.log(`\n${total - fallos}/${total} verificaciones correctas`)
  process.exit(fallos ? 1 : 0)
})()
