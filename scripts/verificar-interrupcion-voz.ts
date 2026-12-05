// Interrupción segura del modo voz — sin red, sin WebRTC y sin IA. Instancia
// el MotorOpenAIRealtime real con un DataChannel simulado (registra cada
// evento enviado a Realtime) y un canal de texto simulado (cuenta los envíos
// al Chat), y le entrega eventos de servidor como los de la reproducción real:
//   - speech_started durante una lectura ya no manda un segundo response.cancel
//     (interrupt_response: true cancela en el servidor);
//   - response_cancel_not_active es benigno: sin error visible ni mensaje;
//   - otros errores reales de Realtime siguen mostrándose;
//   - «alto», «¡Alto!», «detente»… como turno completo no llegan al Chat.
//   npx tsx scripts/verificar-interrupcion-voz.ts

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

type Evento = { tipo: string; mensaje?: string; texto?: string; estado?: string }

;(async () => {
  const { MotorOpenAIRealtime } = await import('../lib/asistente/motores/motorOpenAIRealtime')
  const { esComandoDeParada } = await import('../lib/asistente/deteccionFinTurno')

  const nuevoMotor = () => {
    const motor = new MotorOpenAIRealtime()
    const enviados: { type: string }[] = []
    const eventos: Evento[] = []
    const alChat: string[] = []
    const m = motor as unknown as Record<string, unknown> & { manejarEventoServidor: (e: unknown) => void; finalizarTurno: () => Promise<void> }
    m.canal = { readyState: 'open', send: (s: string) => enviados.push(JSON.parse(s)) }
    motor.suscribir((e) => eventos.push(e as Evento))
    motor.establecerCanalDeTexto(async (texto) => { alChat.push(texto) })
    return { motor, m, enviados, eventos, alChat }
  }
  const cancelaciones = (enviados: { type: string }[]) => enviados.filter((e) => e.type === 'response.cancel').length

  // 1. Interrupción durante una lectura: sin cancel propio; el estado se
  // actualiza con el response.done (cancelled) del servidor.
  {
    const { m, enviados, eventos } = nuevoMotor()
    m.respondiendoActivo = true
    m.leyendoRespuestaClaude = true
    m.idRespuestaActual = 'resp_1'
    m.manejarEventoServidor({ type: 'input_audio_buffer.speech_started' })
    verificar(cancelaciones(enviados) === 0 && m.leyendoRespuestaClaude === false && eventos.some((e) => e.tipo === 'estado-escucha' && e.estado === 'escuchando'),
      '1a. speech_started durante la lectura: 0 response.cancel del cliente; deja de leer y vuelve a «escuchando»')
    m.manejarEventoServidor({ type: 'response.done', response: { id: 'resp_1', status: 'cancelled' } })
    verificar(m.respondiendoActivo === false && !eventos.some((e) => e.tipo === 'error'), '1b. response.done (cancelled) del servidor: respuesta inactiva, sin error')
  }

  // 2. Error benigno de la carrera residual.
  {
    const { m, eventos } = nuevoMotor()
    m.manejarEventoServidor({ type: 'error', error: { type: 'invalid_request_error', code: 'response_cancel_not_active', message: 'Cancellation failed: no active response found' } })
    verificar(!eventos.some((e) => e.tipo === 'error'), '2a. response_cancel_not_active: sin evento de error (no hay mensaje visible, ni mensaje guardado, ni motor en error)')
  }

  // 3. Otros errores reales siguen siendo error.
  {
    const { m, eventos } = nuevoMotor()
    m.manejarEventoServidor({ type: 'error', error: { type: 'server_error', code: 'server_error', message: 'The server had an error' } })
    verificar(eventos.some((e) => e.tipo === 'error' && e.mensaje === 'Ocurrió un problema con la voz. Toca para reintentar.'), '3a. Otro error real de Realtime: sigue mostrándose como error')
  }

  // 4. Cancelaciones legítimas se conservan.
  {
    const { motor, m, enviados } = nuevoMotor()
    m.respondiendoActivo = true
    motor.interrumpir()
    verificar(cancelaciones(enviados) === 1, '4a. interrumpir() explícito sigue enviando response.cancel')
    const otro = nuevoMotor()
    otro.m.respondiendoActivo = true
    otro.m.leyendoRespuestaClaude = false
    otro.motor.reproducirRespuestaEnVoz('Respuesta nueva.')
    verificar(cancelaciones(otro.enviados) === 1, '4b. Una lectura nueva corta la anterior con response.cancel (sin cambios)')
  }

  // 5. Comandos locales: el turno completo no llega al Chat.
  const comandos = ['alto', 'Alto.', '¡Alto!', 'detente', 'Detente.', 'silencio', 'basta', 'ya']
  for (const comando of comandos) {
    const { m, alChat, eventos } = nuevoMotor()
    m.transcripcionUsuarioAcumulada = comando
    m.huboAudioSinConfirmar = false
    await m.finalizarTurno()
    verificar(alChat.length === 0 && eventos.some((e) => e.tipo === 'transcripcion-parcial' && e.texto === '') && eventos.some((e) => e.tipo === 'estado-escucha' && e.estado === 'escuchando') && m.transcripcionUsuarioAcumulada === '',
      `5. «${comando}»: 0 envíos al Chat (0 /api/chat, 0 persistencia, 0 IA); limpia la transcripción y vuelve a escuchar`)
  }

  // 6. Contraste: no son comandos puros.
  for (const frase of ['para cuarto grado', 'alto gracias', 'Hazme una actividad de matemáticas.']) {
    const { m, alChat } = nuevoMotor()
    m.transcripcionUsuarioAcumulada = frase
    m.huboAudioSinConfirmar = false
    await m.finalizarTurno()
    verificar(alChat.length === 1 && alChat[0] === frase, `6. «${frase}»: se envía al Chat como siempre`)
  }
  verificar(!esComandoDeParada('para') && !esComandoDeParada('ya está listo') && esComandoDeParada('  ¡¡BASTA!!  '), '6b. «para» no es comando; «ya está listo» tampoco; mayúsculas y signos se ignoran')

  console.log(`\n${total - fallos}/${total} verificaciones correctas`)
  process.exit(fallos ? 1 : 0)
})()
