// Estado «pensando» del modo voz — sin red, sin WebRTC y sin IA. Instancia el
// MotorOpenAIRealtime real con un DataChannel simulado y un canal de texto
// simulado, y verifica la secuencia de estados que ve el docente:
// escuchando → pensando (al enviar el turno, antes de cualquier respuesta)
// → hablando (al pedir la lectura) → escuchando (al terminar), sin romper
// la interrupción, la lectura breve ni los comandos locales.
//   npx tsx scripts/verificar-estado-pensando-voz.ts

import { readFileSync } from 'node:fs'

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
    const enviados: { type: string }[] = []
    const eventos: Evento[] = []
    const estadoAlEnviar: (string | undefined)[] = []
    m.canal = { readyState: 'open', send: (s: string) => enviados.push(JSON.parse(s)) }
    motor.suscribir((e) => eventos.push(e as Evento))
    const estados = () => eventos.filter((e) => e.tipo === 'estado-escucha').map((e) => e.estado)
    // El canal de texto registra qué estado tenía la interfaz al salir el turno.
    motor.establecerCanalDeTexto(async () => { estadoAlEnviar.push(estados().at(-1)) })
    return { motor, m, enviados, eventos, estados, estadoAlEnviar }
  }
  const cerrarTurno = async (m: ReturnType<typeof nuevoMotor>['m'], texto: string) => {
    m.transcripcionUsuarioAcumulada = texto
    m.huboAudioSinConfirmar = false
    await m.finalizarTurno()
  }

  // 1. Caso normal con respuesta corta: escuchando → pensando → hablando → escuchando.
  {
    const { motor, m, estados, estadoAlEnviar } = nuevoMotor()
    m.manejarEventoServidor({ type: 'input_audio_buffer.speech_started' })
    m.manejarEventoServidor({ type: 'input_audio_buffer.speech_stopped' })
    await cerrarTurno(m, '¿Qué grupo tengo activo?')
    verificar(estadoAlEnviar[0] === 'pensando', '1a. Al enviar el turno al Chat la interfaz ya está en «pensando» (antes de cualquier respuesta)')
    motor.reproducirRespuestaEnVoz(textoParaLeerEnVoz('Tienes activo el grupo 3° A.'))
    m.manejarEventoServidor({ type: 'response.created', response: { id: 'r1' } })
    m.manejarEventoServidor({ type: 'response.done', response: { id: 'r1', status: 'completed' } })
    verificar(JSON.stringify(estados()) === JSON.stringify(['escuchando', 'pensando', 'hablando', 'escuchando']), `1b. Secuencia completa: ${estados().join(' → ')}`)
  }

  // 2. Respuesta larga: pensando → frase breve (hablando) → escuchando.
  {
    const { motor, m, enviados, estados } = nuevoMotor()
    await cerrarTurno(m, 'Hazme una actividad de matemáticas para cuarto grado.')
    motor.reproducirRespuestaEnVoz(textoParaLeerEnVoz(`📝 EXAMEN / ACTIVIDAD\n${'Ejercicio de sumas. '.repeat(80)}`))
    m.manejarEventoServidor({ type: 'response.created', response: { id: 'r2' } })
    m.manejarEventoServidor({ type: 'response.done', response: { id: 'r2', status: 'completed' } })
    const leido = JSON.stringify(enviados.find((e) => e.type === 'conversation.item.create'))
    verificar(JSON.stringify(estados()) === JSON.stringify(['pensando', 'hablando', 'escuchando']) && leido.includes('te dejé el contenido completo en pantalla'),
      '2. Respuesta larga: pensando → hablando (solo la frase breve) → escuchando')
  }

  // 3. Interrupción mientras habla: sin cancel duplicado; vuelve a escuchar.
  {
    const { motor, m, enviados, estados } = nuevoMotor()
    await cerrarTurno(m, '¿Qué grupo tengo activo?')
    motor.reproducirRespuestaEnVoz('Tienes activo el grupo 3° A.')
    m.manejarEventoServidor({ type: 'response.created', response: { id: 'r3' } })
    const antes = enviados.filter((e) => e.type === 'response.cancel').length
    m.manejarEventoServidor({ type: 'input_audio_buffer.speech_started' })
    m.manejarEventoServidor({ type: 'response.done', response: { id: 'r3', status: 'cancelled' } })
    verificar(enviados.filter((e) => e.type === 'response.cancel').length === antes && estados().at(-1) === 'escuchando', '3. Interrupción mientras habla: 0 response.cancel del cliente y vuelve a «escuchando»')
  }

  // 4. Nueva voz mientras piensa: muestra «escuchando» pero NO cancela el
  // turno pendiente; si esa voz no llega a ser intervención, vuelve a
  // «pensando». La cancelación solo ocurre al consolidar otra intervención.
  {
    const { motor, m, estados } = nuevoMotor()
    let interrumpido = 0
    let liberar: () => void = () => {}
    motor.establecerCanalDeTexto(() => new Promise<void>((r) => { liberar = r }))
    motor.establecerInterruptorTexto(() => { interrumpido++ })
    void cerrarTurno(m, '¿Qué grupo tengo activo?')
    await new Promise((r) => setTimeout(r, 0))                 // el turno ya salió (en vuelo)
    m.manejarEventoServidor({ type: 'input_audio_buffer.speech_started' })
    const alHablar = estados().at(-1)
    m.manejarEventoServidor({ type: 'input_audio_buffer.speech_stopped' })
    m.manejarEventoServidor({ type: 'conversation.item.input_audio_transcription.completed', transcript: '' })
    verificar(interrumpido === 0 && alHablar === 'escuchando' && estados().at(-1) === 'pensando',
      '4. Nueva voz mientras piensa: «escuchando» sin cancelar el turno pendiente; sin intervención vuelve a «pensando»')
    liberar()
  }
  // 5. Comando local: nunca pasa por «pensando».
  {
    const { m, estados, estadoAlEnviar } = nuevoMotor()
    await cerrarTurno(m, '¡Alto!')
    verificar(estadoAlEnviar.length === 0 && !estados().includes('pensando') && estados().at(-1) === 'escuchando', '5. «¡Alto!»: no se envía al Chat, no muestra «pensando» y sigue escuchando')
  }

  // 6. Error real de Realtime y error benigno.
  {
    const { m, eventos } = nuevoMotor()
    m.manejarEventoServidor({ type: 'error', error: { type: 'server_error', code: 'server_error', message: 'x' } })
    m.manejarEventoServidor({ type: 'error', error: { type: 'invalid_request_error', code: 'response_cancel_not_active', message: 'y' } })
    verificar(eventos.filter((e) => e.tipo === 'error').length === 1, '6. Un error real emite «error» (AsistenteService pone el motor en error); response_cancel_not_active sigue sin error')
  }

  // 7. Integración estática: AsistenteService y panel.
  const servicio = readFileSync('lib/asistente/AsistenteService.ts', 'utf-8')
  const panel = readFileSync('components/Asistente/AsistentePanel.tsx', 'utf-8')
  verificar(/await this\.enviarMensaje\(texto, undefined, undefined, 'voz', turnId, voiceDebug\)[\s\S]{0,1200}if \(this\.solicitudVoz === solicitud\) \{[\s\S]{0,300}if \(this\.modoVoz && this\.estadoEscucha === 'pensando'\) \{\s*\n\s*this\.estadoEscucha = 'escuchando'/.test(servicio),
    '7a. Si el turno termina sin pedir lectura (no enviado, respuesta local, vacía o cancelada), «pensando» vuelve a «escuchando» — solo si sigue siendo la solicitud vigente')
  verificar(servicio.includes("estadoEscucha: 'escuchando' | 'pensando' | 'hablando' | null") && /this\.estadoEscucha = null/.test(servicio),
    '7b. Mismo estado de voz (estadoEscucha) con «pensando»; al cerrar la voz queda en null (idle)')
  verificar(panel.includes("asistente.estadoEscucha === 'pensando' ? 'Pensando…'") && panel.includes('readOnly={asistente.modoVoz}'),
    '7c. Panel: el compositor (de solo lectura en voz) muestra «Pensando…», «Hablando…» o «Escuchando…»')

  console.log(`\n${total - fallos}/${total} verificaciones correctas`)
  process.exit(fallos ? 1 : 0)
})()
