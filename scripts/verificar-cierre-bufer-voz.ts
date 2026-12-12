// Cierre del búfer de audio y del turno de voz — sin red, sin WebRTC y sin
// IA: MotorOpenAIRealtime real con un DataChannel simulado que registra los
// eventos del cliente. Reproduce el orden de eventos de Realtime (VAD
// semántico: speech_stopped → committed automático → transcripción) y
// verifica: ningún commit manual cuando el servidor ya confirmó (o va a
// confirmar) el audio, un solo cierre efectivo y un solo envío al Chat por
// turno, transcripción tardía sin evaluación redundante, fragmentos
// íntegros, interrupción y cancelación. Las esperas de CONFIG_FIN_TURNO se
// acortan solo aquí.
//   npx tsx scripts/verificar-cierre-bufer-voz.ts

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
type Evento = { tipo: string; estado?: string; texto?: string; paso?: string; resultado?: string }
const ERROR_BUFER_VACIO = { type: 'error', error: { type: 'invalid_request_error', code: 'input_audio_buffer_commit_empty', message: 'Error committing input audio buffer: buffer too small. Expected at least 100ms of audio, but buffer only has 0.00ms of audio.' } }

;(async () => {
  const { MotorOpenAIRealtime } = await import('../lib/asistente/motores/motorOpenAIRealtime')
  const { CONFIG_FIN_TURNO } = await import('../lib/asistente/deteccionFinTurno')
  const COMPLETA = 40, INCOMPLETA = 90
  Object.assign(CONFIG_FIN_TURNO, { silencioFraseCompletaMs: COMPLETA, silencioFraseIncompletaMs: INCOMPLETA })

  const nuevo = () => {
    const motor = new MotorOpenAIRealtime()
    const m = motor as unknown as Record<string, unknown> & { manejarEventoServidor: (e: unknown) => void }
    const eventos: Evento[] = []
    const alChat: string[] = []
    const enviados: string[] = []
    // Servidor simulado: un commit manual sobre un búfer ya confirmado responde input_audio_buffer_commit_empty.
    let buferConfirmado = false
    m.canal = {
      readyState: 'open',
      close: () => {},
      send: (crudo: string) => {
        const e = JSON.parse(crudo) as { type: string }
        enviados.push(e.type)
        if (e.type === 'input_audio_buffer.commit' && buferConfirmado) setTimeout(() => m.manejarEventoServidor(ERROR_BUFER_VACIO), 5)
      },
    }
    motor.suscribir((e) => eventos.push(e as Evento))
    motor.establecerCanalDeTexto(async (t) => { alChat.push(t) })
    motor.establecerInterruptorTexto(() => {})
    motor.establecerLectorArtefactos(() => null)
    const srv = (type: string, extra: Record<string, unknown> = {}) => m.manejarEventoServidor({ type, ...extra })
    const inicio = (item: string, ms: number) => { buferConfirmado = false; srv('input_audio_buffer.speech_started', { item_id: item, audio_start_ms: ms }) }
    // VAD del servidor: al detectar el fin de la voz, confirma el búfer por su cuenta.
    const fin = (item: string, ms: number, confirmar = true) => {
      srv('input_audio_buffer.speech_stopped', { item_id: item, audio_end_ms: ms })
      if (confirmar) { buferConfirmado = true; srv('input_audio_buffer.committed', { item_id: item }) }
    }
    const final = (item: string, t: string) => srv('conversation.item.input_audio_transcription.completed', { item_id: item, transcript: t })
    const commits = () => enviados.filter((t) => t === 'input_audio_buffer.commit').length
    const pasos = (p: string) => eventos.filter((e) => e.tipo === 'debug-paso' && e.paso === p)
    const cierres = () => pasos('turno-fin-detectado').length
    const cierresVacios = () => pasos('turno-transcripcion-final').filter((e) => e.resultado === 'error').length
    const erroresVoz = () => eventos.filter((e) => e.tipo === 'error').length
    return { motor, m, srv, inicio, fin, final, alChat, eventos, commits, cierres, cierresVacios, erroresVoz, pasos }
  }

  // 1. Hipótesis 1 y 2 (orden observado el 2026-12-11 17:08): solicitud compuesta
  // cuyo primer fragmento se transcribe mientras el docente ya dice el segundo.
  {
    const v = nuevo()
    v.inicio('A', 0); v.fin('A', 1800)
    v.inicio('B', 2400) // el docente sigue: «y guárdalo en PDF»
    v.final('A', 'Agrégale una conclusión sobre las fracciones') // llega tarde, con el docente hablando
    v.fin('B', 3600) // el servidor confirma B por su cuenta
    await esperar(INCOMPLETA + 40) // vence la evaluación programada por A, antes de la transcripción de B
    v.final('B', 'y guárdalo en PDF.')
    await esperar(COMPLETA + INCOMPLETA + 200)
    verificar(v.commits() === 0, `1a. Sin commit manual cuando Realtime ya confirmó el búfer (commits manuales: ${v.commits()}; antes producía input_audio_buffer_commit_empty)`)
    verificar(v.alChat.length === 1 && v.alChat[0] === 'Agrégale una conclusión sobre las fracciones y guárdalo en PDF.', `1b. Un solo envío al Chat con los dos fragmentos íntegros («${v.alChat.join(' | ')}»)`)
    verificar(v.cierres() === 1 && v.cierresVacios() === 0, `1c. Un solo cierre efectivo: la transcripción recibida durante el cierre no reprograma otro (cierres ${v.cierres()}, vacíos ${v.cierresVacios()})`)
    verificar(v.erroresVoz() === 0, '1d. Sin errores de voz para el docente')
  }

  // 2. Cierre automático normal (transcripción antes de la evaluación).
  {
    const v = nuevo()
    v.inicio('A', 0); v.fin('A', 1500)
    v.final('A', '¿Qué grupo tengo activo?')
    await esperar(COMPLETA + 120)
    verificar(v.commits() === 0 && v.alChat.length === 1 && v.alChat[0] === '¿Qué grupo tengo activo?' && v.cierres() === 1 && v.cierresVacios() === 0, '2. Cierre automático: sin commit manual, un cierre y un envío')
  }

  // 3. Cierre con audio realmente sin confirmar (el docente sigue hablando
  // cuando vence el respaldo): el commit manual sigue siendo necesario y único.
  {
    const v = nuevo()
    v.inicio('A', 0); v.fin('A', 1500)
    v.final('A', 'Necesito una planeación')
    v.inicio('B', 2000) // sigue hablando; el servidor aún no confirma nada de B
    ;(v.m.finalizarTurno as () => Promise<void>).call(v.motor) // cierre forzado (techo de silencio)
    await esperar(10)
    v.final('B', 'de quince días.')
    await esperar(INCOMPLETA + 200)
    verificar(v.commits() === 1, `3a. Audio sin confirmar al cerrar: un único commit manual (${v.commits()})`)
    verificar(v.alChat.length === 1 && v.alChat[0] === 'Necesito una planeación de quince días.', `3b. …y un solo envío con todo el audio («${v.alChat.join(' | ')}»)`)
  }

  // 4. Transcripción tardía de un segmento anterior (fuera de orden) durante el cierre.
  {
    const v = nuevo()
    v.inicio('A', 0); v.fin('A', 1500); v.inicio('B', 1800); v.fin('B', 2600)
    v.final('B', 'para tercer grado.')
    await esperar(COMPLETA + 20) // se cierra esperando la transcripción de A
    v.final('A', 'Hazme una actividad de fracciones')
    await esperar(COMPLETA + INCOMPLETA + 200)
    verificar(v.commits() === 0 && v.alChat.length === 1 && v.alChat[0] === 'Hazme una actividad de fracciones para tercer grado.' && v.cierres() === 1 && v.cierresVacios() === 0,
      `4. Transcripción tardía durante el cierre: se incluye en orden, sin cierre redundante («${v.alChat.join(' | ')}», cierres ${v.cierres()})`)
  }

  // 5. Fragmentación con pausas: tres segmentos, un solo turno.
  {
    const v = nuevo()
    v.inicio('A', 0); v.fin('A', 1000); v.final('A', 'Necesito una planeación')
    await esperar(20)
    v.inicio('B', 1400); v.fin('B', 2200); v.final('B', 'de quince días')
    await esperar(20)
    v.inicio('C', 2600); v.fin('C', 3400); v.final('C', 'para tercer grado.')
    await esperar(COMPLETA + INCOMPLETA + 200)
    verificar(v.alChat.length === 1 && v.alChat[0] === 'Necesito una planeación de quince días para tercer grado.' && v.commits() === 0 && v.cierres() === 1, `5. Fragmentación: un turno con los tres fragmentos («${v.alChat.join(' | ')}»)`)
  }

  // 6. Interrupción: el docente retoma durante el cierre; el cierre se invalida y
  // todo sale junto en el siguiente, una sola vez.
  {
    const v = nuevo()
    v.inicio('A', 0); v.fin('A', 1000)
    v.inicio('B', 1400) // ya habla B
    v.final('A', 'Hazme un examen')
    v.fin('B', 2000)
    await esperar(INCOMPLETA + 20) // cierre abierto esperando la transcripción de B
    v.inicio('C', 2600) // retoma antes de que salga
    v.final('B', 'de matemáticas')
    v.fin('C', 3200)
    v.final('C', 'con diez preguntas.')
    await esperar(COMPLETA + INCOMPLETA + 300)
    verificar(v.alChat.length === 1 && v.alChat[0] === 'Hazme un examen de matemáticas con diez preguntas.' && v.commits() === 0, `6. Interrupción durante el cierre: se une al segmento nuevo y sale una sola vez («${v.alChat.join(' | ')}»)`)
  }

  // 7. Cancelación: «Alto» como fragmento final descarta lo pendiente sin enviar.
  {
    const v = nuevo()
    v.inicio('A', 0); v.fin('A', 1000)
    v.inicio('B', 1300)
    v.final('A', 'Hazme una actividad')
    v.fin('B', 1700)
    await esperar(INCOMPLETA + 20)
    v.final('B', 'Alto.')
    await esperar(COMPLETA + INCOMPLETA + 200)
    verificar(v.alChat.length === 0 && v.commits() === 0 && v.cierresVacios() === 0, `7. Cancelación con «Alto» durante el cierre: nada se envía ni se reabre (envíos ${v.alChat.length})`)
  }

  // 8. Red de seguridad: si aun así llegara commit_empty, nunca es un error para el docente.
  {
    const v = nuevo()
    v.inicio('A', 0); v.fin('A', 1000)
    v.m.manejarEventoServidor(ERROR_BUFER_VACIO)
    v.final('A', '¿Cuántos alumnos tengo?')
    await esperar(COMPLETA + 120)
    verificar(v.erroresVoz() === 0 && v.alChat.length === 1, '8. Un commit_empty tardío sigue siendo inofensivo (sin error de voz, un envío)')
  }

  console.log(`\n${total - fallos}/${total} verificaciones correctas`)
  process.exit(fallos ? 1 : 0)
})()
