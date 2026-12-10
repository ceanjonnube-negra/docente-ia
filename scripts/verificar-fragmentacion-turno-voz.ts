// Fragmentación del turno de voz — sin red, sin WebRTC y sin IA. Instancia el
// MotorOpenAIRealtime real con un DataChannel simulado y reproduce la
// carrera observada en E2E: el docente retoma la frase antes de que llegue
// la transcripción del segmento anterior (o mientras finalizarTurno espera
// el commit). Debe salir UN solo turno con la frase completa. Las esperas
// de CONFIG_FIN_TURNO se acortan solo aquí; la lógica es la misma.
//   npx tsx scripts/verificar-fragmentacion-turno-voz.ts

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
const esperar = (ms: number) => new Promise((r) => setTimeout(r, ms))
type Evento = { tipo: string; estado?: string; texto?: string }

;(async () => {
  const { MotorOpenAIRealtime } = await import('../lib/asistente/motores/motorOpenAIRealtime')
  const { CONFIG_FIN_TURNO } = await import('../lib/asistente/deteccionFinTurno')
  const original = { ...CONFIG_FIN_TURNO }
  const COMPLETA = 40, INCOMPLETA = 90
  Object.assign(CONFIG_FIN_TURNO, { silencioFraseCompletaMs: COMPLETA, silencioFraseIncompletaMs: INCOMPLETA })

  const nuevo = (opciones: { colgar?: boolean } = {}) => {
    const motor = new MotorOpenAIRealtime()
    const m = motor as unknown as Record<string, unknown> & { manejarEventoServidor: (e: unknown) => void; finalizarTurno: () => Promise<void> }
    const enviados: { type: string }[] = []
    const eventos: Evento[] = []
    const alChat: string[] = []
    let liberar: (() => void) | null = null
    let interrupciones = 0
    m.canal = { readyState: 'open', send: (s: string) => enviados.push(JSON.parse(s)), close: () => {} }
    motor.suscribir((e) => eventos.push(e as Evento))
    motor.establecerCanalDeTexto(async (t) => { alChat.push(t); if (opciones.colgar) await new Promise<void>((r) => { liberar = r }) })
    // Como el motor de texto real: interrumpir aborta y la petición termina.
    motor.establecerInterruptorTexto(() => { interrupciones++; liberar?.() })
    const srv = (type: string, extra: Record<string, unknown> = {}) => m.manejarEventoServidor({ type, ...extra })
    const transcripcion = (texto: string) => srv('conversation.item.input_audio_transcription.completed', { transcript: texto })
    const estados = () => eventos.filter((e) => e.tipo === 'estado-escucha').map((e) => e.estado)
    const ultimaVista = () => [...eventos].reverse().find((e) => e.tipo === 'transcripcion-parcial')?.texto ?? ''
    return { motor, m, enviados, eventos, alChat, srv, transcripcion, estados, ultimaVista, liberar: () => liberar?.(), interrupciones: () => interrupciones }
  }

  // 1. Carrera real E2E: retoma ANTES de que llegue la transcripción del segmento 1.
  {
    const v = nuevo()
    v.srv('input_audio_buffer.speech_started'); v.srv('input_audio_buffer.speech_stopped')
    v.srv('input_audio_buffer.speech_started')            // retoma: "de fracciones…"
    v.transcripcion('Hazme una actividad.')                 // llega tarde: antes armaba el cierre
    v.srv('conversation.item.input_audio_transcription.delta', { delta: 'de fracciones con diez ejercicios' })
    const vistaDurante = v.ultimaVista()
    await esperar(COMPLETA + 60)                             // el cierre vence con el docente hablando
    const enviadosDurante = v.alChat.length
    const pensandoDurante = v.estados().includes('pensando')
    v.srv('input_audio_buffer.speech_stopped')
    v.transcripcion('de fracciones con diez ejercicios.')
    const vistaFinal = v.ultimaVista()
    await esperar(COMPLETA + 60)
    verificar(enviadosDurante === 0 && !pensandoDurante, '1a. El cierre que vence con el docente hablando NO envía «Hazme una actividad» ni muestra Pensando')
    verificar(v.alChat.length === 1 && v.alChat[0] === 'Hazme una actividad. de fracciones con diez ejercicios.', `1b. Exactamente 1 envío con la frase completa: «${v.alChat[0]}»`)
    verificar(vistaDurante.startsWith('Hazme una actividad.') && vistaDurante.includes('de fracciones') && vistaFinal === v.alChat[0], '1c. Lo que se ve en la superficie es exactamente lo que se envía')
    verificar(v.estados().filter((e) => e === 'pensando').length === 1 && v.estados().at(-1) === 'pensando', '1d. Estados: Te escucho → Pensando una sola vez, solo al enviar el turno completo')
  }

  // 2. Ventana del commit: retoma mientras finalizarTurno espera la transcripción.
  {
    const v = nuevo()
    v.transcripcion('Hazme una actividad')
    v.m.huboAudioSinConfirmar = true
    const cierre = v.m.finalizarTurno()                     // manda commit y espera
    const commit = v.enviados.some((e) => e.type === 'input_audio_buffer.commit')
    v.srv('input_audio_buffer.speech_started')              // retoma antes del envío
    v.transcripcion('de fracciones')                        // resuelve la espera del commit
    await cierre
    const enviadosTrasCierre = v.alChat.length
    v.srv('input_audio_buffer.speech_stopped')
    v.transcripcion('con diez ejercicios')
    await esperar(INCOMPLETA + 60)
    verificar(commit && enviadosTrasCierre === 0, '2a. Cierre en curso invalidado: el fragmento no sale ni se limpia')
    verificar(v.alChat.length === 1 && v.alChat[0] === 'Hazme una actividad de fracciones con diez ejercicios', `2b. Un solo turno unido: «${v.alChat[0]}»`)
  }

  // B. Turno normal: mismo comportamiento y misma espera.
  {
    const v = nuevo()
    const t0 = Date.now()
    v.transcripcion('¿Qué grupo tengo activo?')
    await esperar(COMPLETA + 40)
    const ms = Date.now() - t0
    verificar(v.alChat.length === 1 && v.alChat[0] === '¿Qué grupo tengo activo?' && ms < COMPLETA + 80, `B. Turno normal sin reanudación: 1 envío tras la espera configurada, sin retraso extra (${ms} ms)`)
  }

  // C. Varias reanudaciones antes del envío.
  {
    const v = nuevo()
    v.srv('input_audio_buffer.speech_started'); v.srv('input_audio_buffer.speech_stopped')
    v.srv('input_audio_buffer.speech_started'); v.transcripcion('Hazme')
    await esperar(INCOMPLETA + 30)
    v.srv('input_audio_buffer.speech_stopped'); v.srv('input_audio_buffer.speech_started'); v.transcripcion('una actividad')
    await esperar(INCOMPLETA + 30)
    v.srv('input_audio_buffer.speech_stopped'); v.transcripcion('de fracciones.')
    await esperar(COMPLETA + 60)
    verificar(v.alChat.length === 1 && v.alChat[0] === 'Hazme una actividad de fracciones.', `C. Varias reanudaciones: un solo turno («${v.alChat[0]}»)`)
  }

  // D. Retoma DESPUÉS de que el turno ya salió: interrupción de siempre, sin concatenar.
  {
    const v = nuevo({ colgar: true })
    v.transcripcion('Hazme una actividad.')
    await esperar(COMPLETA + 40)                             // ya salió y espera la respuesta
    const yaEnviado = v.alChat.slice()
    v.srv('input_audio_buffer.speech_started')              // habla con el turno en vuelo
    const interrumpidoAlHablar = v.interrupciones()
    v.srv('input_audio_buffer.speech_stopped')
    v.transcripcion('Mejor de fracciones.')
    await esperar(COMPLETA + 500)
    verificar(yaEnviado.length === 1 && yaEnviado[0] === 'Hazme una actividad.' && interrumpidoAlHablar === 0 && v.interrupciones() === 1 && v.alChat.length === 2 && v.alChat[1] === 'Mejor de fracciones.',
      'D. Después del envío: lo nuevo es OTRO turno (no se concatena) y sustituye al que estaba en vuelo al consolidarse')
  }

  // E. «Alto» tras un fragmento pendiente, y «Alto» durante una respuesta.
  {
    const v = nuevo()
    v.srv('input_audio_buffer.speech_started')
    v.transcripcion('Hazme una actividad')
    v.srv('input_audio_buffer.speech_stopped')
    v.transcripcion('Alto.')
    await esperar(INCOMPLETA + 60)
    verificar(v.alChat.length === 0 && v.ultimaVista() === '' && v.estados().at(-1) === 'escuchando', 'E1. «Alto» después de un fragmento pendiente: no se concatena ni se envía nada; vuelve a Te escucho')
    const w = nuevo()
    w.motor.reproducirRespuestaEnVoz('Tienes activo el grupo 3° A.')
    w.srv('response.created', { response: { id: 'r1' } })
    w.srv('input_audio_buffer.speech_started')
    w.srv('response.done', { response: { id: 'r1', status: 'cancelled' } })
    w.srv('input_audio_buffer.speech_stopped')
    w.transcripcion('¡Alto!')
    await esperar(COMPLETA + 60)
    verificar(w.alChat.length === 0 && w.estados().at(-1) === 'escuchando' && !w.enviados.some((e) => e.type === 'response.cancel'), 'E2. «¡Alto!» durante una respuesta: igual que antes (sin envío, sin cancel duplicado)')
  }

  // F. speech_started espurio (sin texto después): no queda bloqueado.
  {
    const v = nuevo()
    v.transcripcion('Hazme una actividad.')
    v.srv('input_audio_buffer.speech_started')
    await esperar(COMPLETA + 40)
    const bloqueado = v.alChat.length === 0
    v.srv('input_audio_buffer.speech_stopped')
    v.transcripcion('')                                      // ruido: transcripción vacía
    await esperar(COMPLETA + 60)
    verificar(bloqueado && v.alChat.length === 1 && v.alChat[0] === 'Hazme una actividad.', 'F. Falsa alarma del VAD: tras speech_stopped y transcripción vacía, el fragmento pendiente se cierra normal')
  }

  // G. Error de transcripción con fragmento pendiente.
  {
    const v = nuevo()
    v.srv('input_audio_buffer.speech_started')
    v.transcripcion('Hazme una actividad.')
    v.srv('input_audio_buffer.speech_stopped')
    v.srv('conversation.item.input_audio_transcription.failed', { error: { message: 'x' } })
    await esperar(COMPLETA + 60)
    verificar(v.alChat.length === 1 && v.alChat[0] === 'Hazme una actividad.', 'G. Falla de transcripción: lo pendiente no se pierde y se cierra normal (fail-safe)')
  }

  // Respaldo de 20 s y tiempos intactos.
  const fuente = (await import('node:fs')).readFileSync('lib/asistente/motores/motorOpenAIRealtime.ts', 'utf-8')
  const respaldo = fuente.slice(fuente.indexOf('private reiniciarTemporizadorSilencio'), fuente.indexOf('private programarEvaluacionFinTurno'))
  verificar(!respaldo.includes('docenteHablando') && original.silencioFraseCompletaMs === 1200 && original.silencioFraseIncompletaMs === 3500,
    'H. El respaldo de 20 s no depende de docenteHablando (nunca bloquea) y las esperas siguen en 1200/3500 ms')

  Object.assign(CONFIG_FIN_TURNO, original)
  console.log(`\n${total - fallos}/${total} verificaciones correctas`)
  process.exit(fallos ? 1 : 0)
})()
