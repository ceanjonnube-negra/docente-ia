// scripts/verificar-aceptacion-voz.ts
//
// Fiabilidad de voz y continuidad contextual (sin red, sin WebRTC y sin IA):
// aceptación de intervenciones breves con evidencia acústica relativa,
// protección de la solicitud en curso frente a intervenciones ambiguas,
// correcciones intencionales, «Alto» inmediato, recuperación de «contéstame la
// pregunta», observabilidad compacta y el incidente real de MPI-1C («No.»
// fantasma que sustituyó la pregunta del grupo).
//   npx tsx scripts/verificar-aceptacion-voz.ts

export {}

process.env.NEXT_PUBLIC_SUPABASE_URL ??= 'https://prueba.supabase.co'
process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY ??= 'anon-prueba'

let fallos = 0
function verificar(ok: boolean, nombre: string) {
  if (!ok) fallos++
  console.log(`${ok ? '✓' : '✗'} ${nombre}`)
}

;(async () => {
  const A = await import('../lib/asistente/aceptacionVoz')
  const { CoordinadorOperaciones } = await import('../lib/asistente/coordinadorOperaciones')
  const { MotorOpenAIRealtime } = await import('../lib/asistente/motores/motorOpenAIRealtime')
  type Evidencia = import('../lib/asistente/aceptacionVoz').EvidenciaSegmento

  // Evidencia de un segmento: rms del segmento, rms del fondo (con segundos medidos) y estado.
  const ev = (rms: number | null, fondo: number | null, estado: 'escuchando' | 'pensando' | 'hablando' | 'hablando-lectura' = 'escuchando', msDesdeFinLectura: number | null = null, duracionVadMs = 400): Evidencia => ({
    metricas: { duracionVadMs, duracionMuestrasS: 0.4, energia: rms === null ? null : rms * rms * 0.4, rms, nivelInicio: null, nivelFin: null, senalFondo: rms !== null && fondo ? rms / fondo : null, senalFondoDb: null, notas: [] },
    contexto: { estado, msDesdeFinLectura, msDesdeAlto: null },
    fondo: { rms: fondo, nivel: null, segundos: fondo === null ? 0 : 3 },
  })
  const decide = (texto: string, segmentos: Evidencia[], referencia: number | null = null, preguntaPendiente = false) => A.decidirAceptacion({ texto, segmentos, referenciaVoz: referencia, preguntaPendiente })

  // ============================================================
  // 1. Clasificación de intervenciones
  // ============================================================
  verificar(['No.', 'Sí', 'Ajá', 'ok', 'Gracias.', 'no gracias'].every(A.esIntervencionBreve) && !['¿Cómo van los resultados del grupo?', 'Dame la lista'].some((t) => A.esIntervencionBreve(t) && A.palabrasDe(t) > 2),
    '1a. Breve: una o dos palabras; una solicitud de tres o más nunca lo es')
  verificar(['No, mejor del grupo', 'Perdón', 'Me equivoqué', 'Mejor de 3° B', 'En realidad era Ana', 'Olvídalo'].every(A.esCorreccionExplicita) && !A.esIntervencionBreve('Perdón') && !A.esCorreccionExplicita('No.'),
    '1b. Corrección explícita (aunque sea corta) nunca cuenta como breve')
  verificar(['No, solamente contéstame la pregunta.', 'Contéstame la pregunta', 'Respóndeme lo que te pregunté', '¿Y mi pregunta?', 'responde mi pregunta por favor', 'Dime lo que te pedí'].every(A.esRecuperacionDePregunta)
    && !['Contéstame cuántos alumnos tengo', '¿Cuál fue la pregunta del examen?', 'No'].some(A.esRecuperacionDePregunta),
    '1c. «Contéstame la pregunta» y equivalentes, solo como frase completa')

  // ============================================================
  // 2. Aceptación con evidencia acústica relativa
  // ============================================================
  verificar(decide('¿Cómo van los resultados del grupo?', [ev(0.001, 0.01)]).aceptar, '2a. Una frase siempre se acepta, aunque sea débil')
  verificar(decide('No.', []).motivo === 'sin_evidencia' && decide('No.', [ev(null, null)]).aceptar, '2b. Sin evidencia acústica: se acepta (nunca se descarta a ciegas)')
  verificar(!decide('No.', [ev(0.013, 0.01)]).aceptar && decide('No.', [ev(0.013, 0.01)]).motivo === 'energia_baja', '2c. «No.» apenas por encima del fondo y sin voz de referencia: descartado (energía baja)')
  verificar(decide('No.', [ev(0.05, 0.01)]).aceptar, '2d. «No.» claramente por encima del fondo: aceptado')
  verificar(decide('Sí.', [ev(0.018, 0.005)], 0.02).aceptar && decide('Sí.', [ev(0.015, 0.009)], 0.02).aceptar,
    '2e. Docente que habla bajo: su «sí» se compara con SU voz habitual y su fondo, y se acepta')
  verificar(!decide('No.', [ev(0.012, 0.01)], 0.08).aceptar, '2f. Muy por debajo de su voz habitual y casi en el fondo: descartado')
  verificar(decide('Sí.', [ev(0.016, 0.01)], null, true).aceptar && !decide('Sí.', [ev(0.012, 0.01)], null, true).aceptar,
    '2g. Con una pregunta pendiente basta un margen menor; el ruido casi al nivel del fondo sigue descartado')
  verificar(!decide('No.', [ev(0.02, 0.01, 'hablando')], 0.1).aceptar && decide('No.', [ev(0.02, 0.01, 'hablando')], 0.1).motivo === 'eco',
    '2h. Durante la lectura del asistente, una intervención breve más débil que la voz del docente: eco')
  verificar(decide('No.', [ev(0.09, 0.01, 'hablando')], 0.1).aceptar, '2i. Interrupción breve legítima durante la lectura (con su voz habitual): aceptada')
  verificar(!decide('Sí.', [ev(0.015, 0.01, 'escuchando', 300)], 0.1).aceptar, '2j. Inmediatamente después de terminar la lectura (ventana de eco): descartado si es débil')
  const hist = A.actualizarReferenciaVoz(A.actualizarReferenciaVoz(A.actualizarReferenciaVoz([], 0.05), 0.07), 0.06)
  verificar(A.referenciaVoz(hist) === 0.06 && A.referenciaVoz([]) === null && A.actualizarReferenciaVoz(hist, null) === hist, '2k. Voz habitual: mediana de las frases aceptadas de la sesión')

  // ============================================================
  // 3. Coordinador: una intervención breve nunca sustituye
  // ============================================================
  {
    const c = new CoordinadorOperaciones()
    const op = c.iniciar({ inicio: 1 })
    verificar(c.politica(true) === 'encolar' && c.politica(false) === 'encolar', '3a. Operación pendiente de clasificar: todo espera (como antes)')
    c.clasificarRespuesta(op.id)
    verificar(c.politica(true) === 'encolar' && c.politica(false) === 'sustituir', '3b. Respuesta en curso: una corrección o solicitud nueva la sustituye; una breve espera')
    c.encolar({ texto: 'No.', breve: true })
    verificar(!c.esperaSustitucion(), '3c. Solo una breve en espera: la respuesta en curso no se sustituye')
    c.encolar({ texto: 'No, mejor del grupo de 3° B', breve: false })
    c.encolar({ texto: 'Sí', breve: true })
    verificar(c.esperaSustitucion(), '3d. Con una corrección en espera, sí se sustituye')
    c.conservarUltima()
    c.terminar(op.id, 'sustituida')
    verificar(c.extraerSiguiente()?.texto === 'No, mejor del grupo de 3° B' && c.enCola() === 0, '3e. Sale la corrección más nueva; una breve posterior no la desplaza')
  }

  // ============================================================
  // 4. Motor: la intervención dudosa no sale
  // ============================================================
  const nuevoMotor = (opciones: { preguntaPendiente?: boolean } = {}) => {
    const motor = new MotorOpenAIRealtime()
    const m = motor as unknown as Record<string, unknown> & { finalizarTurno: () => Promise<void> }
    const alChat: { texto: string; observacion?: import('../lib/asistente/aceptacionVoz').ObservacionVoz }[] = []
    const encolados: { texto: string; breve: boolean }[] = []
    const interrupciones: string[] = []
    const eventos: { tipo: string; estado?: string; paso?: string; texto?: string }[] = []
    m.canal = { readyState: 'open', send: () => {}, close: () => {} }
    motor.suscribir((e) => eventos.push(e as { tipo: string }))
    motor.establecerCanalDeTexto(async (texto, _t, _d, observacion) => { alChat.push({ texto, observacion }) })
    motor.establecerInterruptorTexto((motivo) => interrupciones.push(motivo))
    const coordinador = new CoordinadorOperaciones()
    motor.establecerCoordinacion({
      politica: (breve) => coordinador.politica(breve),
      encolar: (texto, _t, breve) => encolados.push({ texto, breve }),
      contexto: () => ({ preguntaPendiente: opciones.preguntaPendiente ?? false }),
    })
    // Un turno de uno o varios segmentos [texto, evidencia] (como los arma el motor).
    const turnoSegmentos = async (segmentos: [string, Evidencia | null][]) => {
      m.segmentosTurno = new Map(segmentos.map(([texto, e], i) => [`s${i}`, { clave: `s${i}`, orden: i, parcial: '', final: texto, fallido: false, evidencia: Promise.resolve(e) }]))
      m.transcripcionUsuarioAcumulada = segmentos.map(([t]) => t).join(' ')
      m.huboAudioSinConfirmar = false
      await m.finalizarTurno()
    }
    const turno = (texto: string, evidencia: Evidencia[]) => turnoSegmentos([[texto, evidencia[0] ?? null]])
    return { motor, m, alChat, encolados, interrupciones, eventos, coordinador, turno, turnoSegmentos }
  }

  {
    // El incidente: la solicitud del grupo está en vuelo y llega un «No.» casi en el fondo.
    const v = nuevoMotor()
    v.coordinador.iniciar({ inicio: 1 })
    v.m.entregaEnVuelo = { id: 1, terminada: new Promise<void>(() => {}), respondida: false, silenciada: false }
    await v.turno('No.', [ev(0.012, 0.01)])
    verificar(v.alChat.length === 0 && v.encolados.length === 0 && v.interrupciones.length === 0, '4a. «No.» fantasma con una solicitud en vuelo: no sale, no espera turno y no cancela nada')
    verificar(v.eventos.some((e) => e.tipo === 'debug-paso' && e.paso === 'turno-intervencion-descartada') && v.eventos.some((e) => e.tipo === 'transcripcion-parcial' && e.texto === '') && v.eventos.at(-1)?.estado === 'pensando',
      '4b. Se registra el descarte, se borra la vista previa y sigue «Pensando» por la solicitud en curso')
    v.m.entregaEnVuelo = null
    await v.turno('¿Cuántos alumnos tengo en el grupo?', [ev(0.06, 0.01)])
    const obs = v.alChat[0]?.observacion
    verificar(v.alChat.length === 1 && obs?.aceptacion === 'frase' && obs.descartadas?.length === 1 && obs.descartadas[0].motivo === 'energia_baja' && obs.descartadas[0].palabras === 1,
      '4c. La siguiente solicitud informa el descarte previo (motivo y palabras, sin texto)')
  }
  {
    // Breve legítima con la respuesta en curso: espera como seguimiento, no sustituye.
    const v = nuevoMotor()
    const op = v.coordinador.iniciar({ inicio: 1 })
    v.coordinador.clasificarRespuesta(op.id)
    let terminarEnVuelo: () => void = () => {}
    v.m.entregaEnVuelo = { id: 1, terminada: new Promise<void>((r) => { terminarEnVuelo = r }), respondida: false, silenciada: false }
    // Como el servicio real: interrumpir la solicitud la termina.
    v.motor.establecerInterruptorTexto((motivo) => { v.interrupciones.push(motivo); v.m.entregaEnVuelo = null; terminarEnVuelo() })
    await v.turno('No.', [ev(0.06, 0.01)])
    verificar(v.encolados.length === 1 && v.encolados[0].breve && v.interrupciones.length === 0 && v.alChat.length === 0, '4d. «No.» real con una respuesta en curso: espera y sale después; la respuesta no se descarta')
    await v.turno('No, mejor dame los resultados de 3° B', [ev(0.06, 0.01)])
    verificar(v.interrupciones.includes('sustituida'), '4e. Una corrección intencional sí sustituye la respuesta en curso')
  }
  {
    // «Alto» débil: se atiende siempre, sin pasar por la aceptación.
    const v = nuevoMotor()
    v.m.entregaEnVuelo = { id: 1, terminada: new Promise<void>(() => {}), respondida: false, silenciada: false }
    await v.turno('Alto', [ev(0.011, 0.01, 'hablando')])
    verificar(v.interrupciones.includes('cancelada') && v.alChat.length === 0, '4f. «Alto» (aunque suene débil o durante la lectura) detiene de inmediato, como siempre')
  }
  {
    // Pregunta pendiente: un «sí» suave legítimo sale.
    const v = nuevoMotor({ preguntaPendiente: true })
    await v.turno('Sí.', [ev(0.016, 0.01)])
    verificar(v.alChat.length === 1 && v.alChat[0].texto === 'Sí.' && v.alChat[0].observacion?.breve === true, '4g. Con una confirmación pendiente, un «sí» suave legítimo se envía')
  }

  // ============================================================
  // 5. Continuidad: «contéstame la pregunta» y pregunta pendiente
  // ============================================================
  {
    const ahora = 1_000_000
    const m = (rol: string, texto: string, extra: Record<string, unknown> = {}) => ({ rol, texto, creadoEn: ahora - 60_000, ...extra })
    const incidente = [
      m('usuario', '¿Cómo va Alumno Uno en sus evaluaciones?'), m('asistente', 'Alumno Uno — 1 proyecto…'),
      m('usuario', '¿Cómo van los resultados de evaluación del grupo?', { solicitudCancelada: 'sustituida' }),
      m('usuario', 'No.'), m('asistente', '¿Necesitas algo diferente sobre Alumno Uno?'),
    ]
    const r = A.solicitudParaRecuperar(incidente, ahora)
    verificar(r?.tipo === 'sin_respuesta' && r.texto === '¿Cómo van los resultados de evaluación del grupo?', '5a. El incidente: la pregunta del grupo (sustituida, sin respuesta) se recupera; el contexto de Alumno Uno no la desplaza')
    const respondida = [m('usuario', '¿Cómo van los resultados del grupo?'), m('asistente', 'Resultados confirmados de 3° A…')]
    const rr = A.solicitudParaRecuperar(respondida, ahora)
    verificar(rr?.tipo === 'respondida' && rr.respuesta.texto.startsWith('Resultados'), '5b. Pregunta ya respondida: se reutiliza su respuesta (sin servidor)')
    verificar(A.solicitudParaRecuperar([m('usuario', '¿Cómo van los resultados del grupo?', { creadoEn: ahora - 11 * 60_000, solicitudCancelada: 'cancelada' })], ahora) === null && A.solicitudParaRecuperar([], ahora) === null,
      '5c. Sin referente vigente (más de 10 minutos o ninguno): flujo normal')
    verificar(A.hayPreguntaPendiente([m('asistente', '¿Quieres que la guarde?')], false) && !A.hayPreguntaPendiente([m('asistente', 'Listo.')], false) && !A.hayPreguntaPendiente([m('asistente', '¿Algo más?')], true)
      && A.hayPreguntaPendiente([m('asistente', 'Revisa la propuesta', { datosPropuestaLista: { estado: 'pendiente' } })], false),
      '5d. Pregunta o confirmación pendiente: última respuesta completa que pregunta o espera confirmación')
  }

  // ============================================================
  // 6. Observabilidad compacta y ciclo de vida
  // ============================================================
  {
    const linea = A.textoObservacionVoz({ breve: false, aceptacion: 'frase', sustituye: true, recuperacion: 'reenviada', descartadas: [{ motivo: 'energia_baja', palabras: 1, senalFondoDb: 2.3, eco: false }, { motivo: '<script>', palabras: 99, senalFondoDb: 'x', eco: true }] }, 'tabc123')
    verificar(linea === 'turno=tabc123 breve=false aceptacion=frase sustituye=true diferida=false recuperacion=reenviada descartadas_previas=energia_baja:1p:2.3dB,n/d:n/dp:n/ddB:eco', '6a. Log del servidor: solo valores conocidos y acotados (nada inyectable)')
    verificar(A.textoObservacionVoz('basura', 'id con espacios').startsWith('turno=n/d breve=false aceptacion=n/d'), '6b. Una observación inválida se registra sin datos')
    const fs = await import('node:fs')
    const motor = fs.readFileSync('lib/asistente/motores/motorOpenAIRealtime.ts', 'utf-8')
    const token = fs.readFileSync('app/api/realtime-token/route.ts', 'utf-8')
    verificar(motor.includes('if (this.canal !== canal) {') && motor.includes('sesionVoz: this.sesionVoz,') && token.includes('sesion=') && token.includes('intento='),
      '6c. Ciclo de vida: un canal reemplazado no entrega eventos; el token registra sesión e intento')
  }

  // ============================================================
  // 7. Comandos locales encadenados y segmentos fantasma (pruebas del iPhone)
  // ============================================================
  {
    const { descomponerComandosLocales, CONFIG_FIN_TURNO } = await import('../lib/asistente/deteccionFinTurno')
    const d1 = descomponerComandosLocales('Alto. Contéstame la pregunta.')
    verificar(d1.comandos.map((c) => c.tipo).join() === 'parada,recuperacion' && d1.resto === '', '7a. «Alto. Contéstame la pregunta.» son dos comandos locales, en orden')
    const d2 = descomponerComandosLocales('Alto. Dime cómo va la asistencia de noviembre.')
    verificar(d2.comandos.map((c) => c.tipo).join() === 'parada' && d2.resto === 'Dime cómo va la asistencia de noviembre.', '7b. «Alto» seguido de una solicitud: la parada se ejecuta y la solicitud sale sola')
    verificar(['¿Quién tiene el promedio más alto?', 'Hazme una actividad sobre el salto alto.', 'Ya terminé de pasar lista', 'Silencio en el aula: estrategias', 'Contéstame cuántos alumnos faltaron'].every((t) => descomponerComandosLocales(t).comandos.length === 0),
      '7c. Palabras dentro de una consulta académica normal nunca son comandos')
    verificar(descomponerComandosLocales('Léemelo. Y dame la asistencia').comandos.length === 0 && descomponerComandosLocales('Detente. Léemelo.').comandos.map((c) => c.tipo).join() === 'parada,lectura',
      '7d. Lectura y recuperación solo como última cláusula; la parada puede ir antes')

    Object.assign(CONFIG_FIN_TURNO, { silencioFraseCompletaMs: 40, silencioFraseIncompletaMs: 90 })
    const esperar = (ms: number) => new Promise((r) => setTimeout(r, ms))
    {
      // El caso real: ambas instrucciones en un solo turno, sin nada sonando.
      const v = nuevoMotor()
      await v.turno('Alto. Contéstame la pregunta.', [ev(0.06, 0.01)])
      verificar(v.alChat.length === 1 && v.alChat[0].texto === 'Contéstame la pregunta.' && v.eventos.some((e) => e.tipo === 'debug-paso' && e.paso === 'turno-comando-local-parada'),
        '7e. Turno «Alto. Contéstame la pregunta.»: se ejecuta la parada y solo sale la recuperación (el Chat la resuelve sin IA si ya hay respuesta)')
    }
    {
      // «Alto» mientras se lee una respuesta: inmediato, sin esperar el cierre del turno.
      const v = nuevoMotor()
      v.m.leyendoRespuestaClaude = true
      v.m.respondiendoActivo = true
      const srv = (v.m as unknown as { manejarEventoServidor: (e: unknown) => void }).manejarEventoServidor.bind(v.m)
      srv({ type: 'input_audio_buffer.speech_started', item_id: 'x1', audio_start_ms: 0 })
      srv({ type: 'input_audio_buffer.speech_stopped', item_id: 'x1', audio_end_ms: 500 })
      srv({ type: 'conversation.item.input_audio_transcription.completed', item_id: 'x1', transcript: 'Alto.' })
      const inmediata = v.eventos.some((e) => e.tipo === 'debug-paso' && e.paso === 'turno-comando-local-parada') && v.m.transcripcionUsuarioAcumulada === ''
      await esperar(150)
      verificar(inmediata && v.alChat.length === 0, '7f. «Alto» durante la lectura se ejecuta en cuanto llega su transcripción y no va al Chat')
      srv({ type: 'input_audio_buffer.speech_started', item_id: 'x2', audio_start_ms: 1500 })
      srv({ type: 'input_audio_buffer.speech_stopped', item_id: 'x2', audio_end_ms: 2600 })
      srv({ type: 'conversation.item.input_audio_transcription.completed', item_id: 'x2', transcript: 'Contéstame la pregunta.' })
      await esperar(200)
      verificar(v.alChat.length === 1 && v.alChat[0].texto === 'Contéstame la pregunta.', '7g. La instrucción siguiente es un turno propio: nunca se le une «Alto»')
    }
    {
      // Realtime entrega las dos en UNA transcripción mientras sonaba la lectura.
      const v = nuevoMotor()
      v.m.leyendoRespuestaClaude = true
      const srv = (v.m as unknown as { manejarEventoServidor: (e: unknown) => void }).manejarEventoServidor.bind(v.m)
      srv({ type: 'input_audio_buffer.speech_started', item_id: 'y1', audio_start_ms: 0 })
      srv({ type: 'input_audio_buffer.speech_stopped', item_id: 'y1', audio_end_ms: 2000 })
      srv({ type: 'conversation.item.input_audio_transcription.completed', item_id: 'y1', transcript: 'Alto. Contéstame la pregunta.' })
      const inmediata = v.eventos.some((e) => e.tipo === 'debug-paso' && e.paso === 'turno-comando-local-parada')
      await esperar(200)
      verificar(inmediata && v.alChat.length === 1 && v.alChat[0].texto === 'Contéstame la pregunta.', '7h. En una sola transcripción: la parada es inmediata y la recuperación sale sola')
    }
    {
      // «Tal vez» fantasma antes de la pregunta real (segmentos unidos por la espera de frase incompleta).
      const v = nuevoMotor()
      await v.turnoSegmentos([['Tal vez', ev(0.012, 0.01)], ['¿Cómo van?', ev(0.06, 0.01)], ['Los resultados de evaluación del grupo', ev(0.06, 0.01)]])
      verificar(v.alChat.length === 1 && v.alChat[0].texto === '¿Cómo van? Los resultados de evaluación del grupo', '7i. Un segmento breve dudoso no contamina la pregunta real')
      const w = nuevoMotor()
      await w.turnoSegmentos([['Oye,', ev(0.05, 0.01)], ['¿cómo va el grupo?', ev(0.06, 0.01)]])
      verificar(w.alChat[0]?.texto === 'Oye, ¿cómo va el grupo?', '7j. Un segmento breve legítimo dentro de la frase se conserva')
    }
  }

  // ============================================================
  // 8. Recuperación como comando local (bloqueo real del iPhone en 7c28f6d)
  // ============================================================
  {
    const esperar = (ms: number) => new Promise((r) => setTimeout(r, ms))
    const RESPUESTA = 'Resultados confirmados de 3° A: 1 proyecto y 2 alumnos.'
    type Recuperacion = import('../lib/asistente/motores/motorOpenAIRealtime').RecuperacionVoz
    const montar = (recuperacion: Recuperacion | null) => {
      const motor = new MotorOpenAIRealtime()
      const m = motor as unknown as Record<string, unknown> & { manejarEventoServidor: (e: unknown) => void }
      const enviados: { type: string; response?: { metadata?: Record<string, string>; input?: { content: { text: string }[] }[] } }[] = []
      const eventos: { tipo: string; estado?: string }[] = []
      const alChat: { texto: string; observacion?: import('../lib/asistente/aceptacionVoz').ObservacionVoz }[] = []
      let consultas = 0
      m.canal = { readyState: 'open', send: (x: string) => enviados.push(JSON.parse(x)), close: () => {} }
      motor.suscribir((e) => eventos.push(e as { tipo: string }))
      motor.establecerCanalDeTexto(async (texto, _t, _d, observacion) => { alChat.push({ texto, observacion }) })
      motor.establecerInterruptorTexto(() => {})
      motor.establecerRecuperacion(() => { consultas++; return recuperacion })
      const srv = (type: string, extra: Record<string, unknown> = {}) => m.manejarEventoServidor({ type, ...extra })
      const decir = (id: string, texto: string, desde: number) => {
        srv('input_audio_buffer.speech_started', { item_id: id, audio_start_ms: desde })
        srv('input_audio_buffer.speech_stopped', { item_id: id, audio_end_ms: desde + 600 })
        srv('conversation.item.input_audio_transcription.completed', { item_id: id, transcript: texto })
      }
      const lecturas = () => enviados.filter((e) => e.type === 'response.create' && e.response?.metadata?.lectura)
      return { motor, m, enviados, eventos, alChat, srv, decir, lecturas, consultas: () => consultas }
    }

    {
      // Secuencia exacta: se lee la respuesta del grupo, «Alto», pausa, «Contesta la pregunta».
      const v = montar({ tipo: 'respondida', mensajeId: 'm-grupo', texto: RESPUESTA })
      v.m.leyendoRespuestaClaude = true
      v.m.respondiendoActivo = true
      v.decir('a1', 'Alto.', 0)
      await esperar(120)
      const desde = v.eventos.length
      v.decir('a2', 'Contesta la pregunta.', 1500)
      await esperar(200)
      const estados = v.eventos.slice(desde).filter((e) => e.tipo === 'estado-escucha').map((e) => e.estado)
      const lectura = v.lecturas().at(-1)
      verificar(v.alChat.length === 0 && v.consultas() === 1 && !estados.includes('pensando') && estados.at(-1) === 'hablando',
        '8a. «Contesta la pregunta» tras «Alto»: nunca pasa a Pensando, no va al Chat ni al servidor y pasa a Hablando')
      verificar(!!lectura && (lectura.response?.input?.[0]?.content?.[0]?.text ?? '').includes('Resultados confirmados de 3° A') && v.m.lecturaPendiente === null && v.m.finalizandoTurno === false && v.m.entregaEnVuelo === null,
        '8b. La reproducción empieza de verdad (response.create con la respuesta anterior) y el motor queda libre: sin lectura pendiente ni turno ocupado')
      const id = 'lec-1'
      v.srv('response.created', { response: { id, metadata: lectura?.response?.metadata } })
      v.srv('response.done', { response: { id, status: 'completed' } })
      v.srv('output_audio_buffer.stopped', { response_id: id })
      await esperar(20)
      verificar(v.eventos.filter((e) => e.tipo === 'estado-escucha').at(-1)?.estado === 'escuchando' && v.m.lectura === null,
        '8c. Al terminar la lectura vuelve a «Te escucho» (mismo ciclo que Léemelo)')
    }
    {
      // «Alto» conserva su prioridad durante la lectura recuperada.
      const v = montar({ tipo: 'respondida', mensajeId: 'm-grupo', texto: `${RESPUESTA} ${'Más detalle. '.repeat(40)}` })
      v.decir('b1', 'Contéstame la pregunta.', 0)
      await esperar(200)
      const antes = v.lecturas().length
      v.decir('b2', 'Alto.', 2000)
      await esperar(150)
      verificar(antes === 1 && v.m.lectura === null && v.lecturas().length === 1 && v.alChat.length === 0 && v.eventos.filter((e) => e.tipo === 'estado-escucha').at(-1)?.estado === 'escuchando',
        '8d. «Alto» durante la lectura recuperada la detiene de inmediato, sin enviar nada')
    }
    {
      // Sin respuesta (cancelada antes de contestar): se reenvía la pregunta original.
      const v = montar({ tipo: 'sin_respuesta', texto: '¿Cómo van los resultados de evaluación del grupo?' })
      v.decir('c1', 'Respóndeme lo que te pregunté.', 0)
      await esperar(200)
      verificar(v.alChat.length === 1 && v.alChat[0].texto === '¿Cómo van los resultados de evaluación del grupo?' && v.alChat[0].observacion?.recuperacion === 'reenviada' && v.lecturas().length === 0,
        '8e. Solicitud sin respuesta: sale la pregunta original (no la frase), marcada como recuperación')
    }
    {
      // Sin referente: la frase sale como un mensaje normal.
      const v = montar(null)
      v.decir('d1', 'Contesta la pregunta.', 0)
      await esperar(200)
      verificar(v.alChat.length === 1 && v.alChat[0].texto === 'Contesta la pregunta.' && v.lecturas().length === 0, '8f. Sin referente en la conversación: flujo normal del Chat')
    }
    {
      const variantes = ['Contesta la pregunta', 'Contésteme la pregunta por favor', 'Dímelo otra vez', 'Repítelo', '¿Y mi respuesta?', 'Oye, no me respondiste la pregunta', 'Ya, contéstame lo que te pregunté hace rato', 'Respóndeme lo de antes']
      const consultas = ['Contesta cuántos alumnos faltaron', 'Dime la asistencia de noviembre', 'Responde a las preguntas del examen de fracciones', 'Repite la actividad de fracciones', 'Dime', 'Dame la lista']
      verificar(variantes.every(A.esRecuperacionDePregunta) && !consultas.some(A.esRecuperacionDePregunta), '8g. Expresiones naturales equivalentes se reconocen por estructura; las consultas nuevas no')
    }
    {
      const fs = await import('node:fs')
      const servicio = fs.readFileSync('lib/asistente/AsistenteService.ts', 'utf-8')
      verificar(servicio.includes('motor.establecerRecuperacion(() => {') && servicio.includes('if (this.generando) return null') && !servicio.includes('esRecuperacionDePregunta('),
        '8h. El servicio solo resuelve el referente de la conversación activa (nada en curso); la recuperación ya no pasa por el envío al Chat')
    }
  }

  // ============================================================
  // 9. Parada tolerante con contexto (prueba real 0629576: «Altos. Contesta la pregunta.»)
  // ============================================================
  {
    const { esParadaAproximada, descomponerComandosLocales } = await import('../lib/asistente/deteccionFinTurno')
    verificar(['Altos', 'Alta', 'Altos.', 'Detenté', 'Basta ya', 'Alto ahí', 'Silencios'].every(esParadaAproximada),
      '9a. Variantes cercanas de una parada (plural, una edición, acento, refuerzo) se reconocen como aproximadas')
    verificar(!['Alto rendimiento del grupo', '¿Quién tiene el promedio más alto?', 'Altos y bajos del grupo', 'Ya', 'Yo', 'Alumnos', 'Altas calificaciones', 'Dame los altos'].some(esParadaAproximada),
      '9b. Frases de más de dos palabras, palabras cortas o lejanas nunca son paradas aproximadas')
    const d = (t: string, salidaActiva = false) => descomponerComandosLocales(t, { salidaActiva }).comandos.map((c) => c.tipo).join()
    verificar(d('Altos. Contesta la pregunta.') === 'parada,recuperacion' && d('Altos.') === '' && d('Altos.', true) === 'parada' && d('Alta. Dime la asistencia de noviembre.', true) === 'parada',
      '9c. La aproximada solo cuenta con contexto: seguida de otro comando local, o con algo que detener')
    verificar(d('Altos rendimientos del grupo', true) === '' && d('¿Quién tiene el promedio más alto?', true) === '' && d('Salto de longitud: actividad para el grupo', true) === '',
      '9d. Consultas legítimas nunca se interceptan, aunque haya una lectura en curso')

    const esperar = (ms: number) => new Promise((r) => setTimeout(r, ms))
    const motor = new MotorOpenAIRealtime()
    const m = motor as unknown as Record<string, unknown> & { manejarEventoServidor: (e: unknown) => void }
    const enviados: { type: string; response?: { metadata?: Record<string, string> } }[] = []
    const alChat: string[] = []
    m.canal = { readyState: 'open', send: (x: string) => enviados.push(JSON.parse(x)), close: () => {} }
    const eventos: { tipo: string; paso?: string; estado?: string }[] = []
    motor.suscribir((e) => eventos.push(e as { tipo: string }))
    motor.establecerCanalDeTexto(async (t) => { alChat.push(t) })
    motor.establecerInterruptorTexto(() => {})
    motor.establecerRecuperacion(() => ({ tipo: 'respondida', mensajeId: 'm-grupo', texto: 'Resultados confirmados de 3° A.' }))
    m.leyendoRespuestaClaude = true
    const srv = (type: string, extra: Record<string, unknown> = {}) => m.manejarEventoServidor({ type, ...extra })
    srv('input_audio_buffer.speech_started', { item_id: 'z1', audio_start_ms: 0 })
    srv('input_audio_buffer.speech_stopped', { item_id: 'z1', audio_end_ms: 2000 })
    srv('conversation.item.input_audio_transcription.completed', { item_id: 'z1', transcript: 'Altos. Contesta la pregunta.' })
    const inmediata = eventos.some((e) => e.tipo === 'debug-paso' && e.paso === 'turno-comando-local-parada')
    await esperar(200)
    verificar(inmediata && alChat.length === 0 && enviados.some((e) => e.type === 'response.create' && e.response?.metadata?.lectura) && eventos.filter((e) => e.tipo === 'estado-escucha').at(-1)?.estado === 'hablando',
      '9e. El caso real: «Altos. Contesta la pregunta.» durante la lectura: parada inmediata y relectura local, sin mensaje ni Chat ni IA')
    const libre = new MotorOpenAIRealtime()
    const ml = libre as unknown as Record<string, unknown> & { finalizarTurno: () => Promise<void> }
    const alChat2: string[] = []
    ml.canal = { readyState: 'open', send: () => {}, close: () => {} }
    libre.establecerCanalDeTexto(async (t) => { alChat2.push(t) })
    ml.segmentosTurno = new Map([['s0', { clave: 's0', orden: 0, parcial: '', final: 'Altas calificaciones del grupo', fallido: false, evidencia: Promise.resolve(null) }]])
    ml.transcripcionUsuarioAcumulada = 'Altas calificaciones del grupo'
    await ml.finalizarTurno()
    verificar(alChat2[0] === 'Altas calificaciones del grupo', '9f. Sin nada que detener, una consulta que empieza parecido sale íntegra al Chat')
  }

  // ============================================================
  // 10. Recuperación por contexto de interrupción (prueba real 9ef032d: «Claro Contesta la pregunta.»)
  // ============================================================
  {
    const { descomponerComandosLocales } = await import('../lib/asistente/deteccionFinTurno')
    const d = (t: string, interrupcionConfirmada: boolean) => descomponerComandosLocales(t, { interrupcionConfirmada, salidaActiva: interrupcionConfirmada })
    const real = d('Claro Contesta la pregunta.', true)
    verificar(real.comandos.length === 1 && real.comandos[0].tipo === 'recuperacion' && real.comandos[0].texto === 'Contesta la pregunta.' && (real.comandos[0] as { original?: string }).original === 'Claro Contesta la pregunta.' && real.resto === '',
      '10a. Con interrupción confirmada, un residuo inicial antes de una recuperación válida se trata como resto de la interrupción')
    verificar(d('Claro Contesta la pregunta.', false).comandos.length === 0, '10b. Sin interrupción confirmada, la misma frase sigue el flujo normal')
    verificar(d('Eh claro contéstame la pregunta', true).comandos[0]?.tipo === 'recuperacion' && d('Sí eh claro contesta la pregunta', true).comandos.length === 0,
      '10c. Residuo de una o dos palabras; con tres o más ya no es residuo')
    verificar(['Claro, ¿cuántos alumnos tengo?', 'Oye contesta cuántos alumnos faltaron', 'Claro dime la asistencia de noviembre', 'Bueno, haz una pregunta para el grupo'].every((t) => d(t, true).comandos.length === 0),
      '10d. Con contenido nuevo después del prefijo, sigue el flujo conversacional normal')

    const esperar = (ms: number) => new Promise((r) => setTimeout(r, ms))
    const montar = (recuperacion: import('../lib/asistente/motores/motorOpenAIRealtime').RecuperacionVoz | null) => {
      const motor = new MotorOpenAIRealtime()
      const m = motor as unknown as Record<string, unknown> & { manejarEventoServidor: (e: unknown) => void }
      const enviados: { type: string; response?: { metadata?: Record<string, string> } }[] = []
      const alChat: string[] = []
      let consultas = 0
      m.canal = { readyState: 'open', send: (x: string) => enviados.push(JSON.parse(x)), close: () => {} }
      motor.establecerCanalDeTexto(async (t) => { alChat.push(t) })
      motor.establecerInterruptorTexto(() => {})
      motor.establecerRecuperacion(() => { consultas++; return recuperacion })
      const srv = (type: string, extra: Record<string, unknown> = {}) => m.manejarEventoServidor({ type, ...extra })
      const decir = (id: string, texto: string, desde: number) => {
        srv('input_audio_buffer.speech_started', { item_id: id, audio_start_ms: desde })
        srv('input_audio_buffer.speech_stopped', { item_id: id, audio_end_ms: desde + 900 })
        srv('conversation.item.input_audio_transcription.completed', { item_id: id, transcript: texto })
      }
      const lecturas = () => enviados.filter((e) => e.type === 'response.create' && e.response?.metadata?.lectura)
      return { m, alChat, srv, decir, lecturas, consultas: () => consultas }
    }
    {
      // El caso real: se lee la respuesta, el docente dice «Alto» y llega «Claro Contesta la pregunta.».
      const v = montar({ tipo: 'respondida', mensajeId: 'm-resultados', texto: 'Tienes dos alumnos en el proyecto de cuentos.' })
      v.m.leyendoRespuestaClaude = true
      v.m.respondiendoActivo = true
      v.decir('r1', 'Claro Contesta la pregunta.', 0)
      await esperar(200)
      verificar(v.alChat.length === 0 && v.lecturas().length === 1 && v.consultas() === 1 && v.m.salidaInterrumpida === false,
        '10e. El caso real: relectura local de la respuesta anterior, sin mensaje ni Chat ni IA; el contexto se consumió una vez')
      // Termina la relectura: el siguiente turno ya no tiene interrupción.
      const lectura = v.lecturas()[0]
      v.srv('response.created', { response: { id: 'l1', metadata: lectura.response?.metadata } })
      v.srv('response.done', { response: { id: 'l1', status: 'completed' } })
      v.srv('output_audio_buffer.stopped', { response_id: 'l1' })
      await esperar(20)
      v.decir('r2', 'Claro Contesta la pregunta.', 3000)
      await esperar(200)
      verificar(v.alChat.length === 1 && v.alChat[0] === 'Claro Contesta la pregunta.' && v.lecturas().length === 1 && v.consultas() === 1,
        '10f. El contexto no sobrevive al turno: sin una interrupción nueva, la frase sigue el flujo normal (sin relectura duplicada)')
    }
    {
      const v = montar(null)
      v.m.leyendoRespuestaClaude = true
      v.decir('s1', 'Claro Contesta la pregunta.', 0)
      await esperar(200)
      verificar(v.alChat.length === 1 && v.alChat[0] === 'Claro Contesta la pregunta.' && v.lecturas().length === 0, '10g. Sin respuesta recuperable, sale la frase original por el flujo normal')
    }
    {
      const v = montar({ tipo: 'sin_respuesta', texto: '¿Cómo van los resultados de evaluación del grupo?' })
      v.m.leyendoRespuestaClaude = true
      v.decir('t1', 'Claro Contesta la pregunta.', 0)
      await esperar(200)
      verificar(v.alChat.length === 1 && v.alChat[0] === '¿Cómo van los resultados de evaluación del grupo?', '10h. Si la anterior quedó sin respuesta, se reenvía la pregunta original (como siempre)')
    }
  }

  // ============================================================
  // 11. Lectura unificada y residuos de otra escritura (pruebas reales en Production)
  // ============================================================
  {
    const { contenidoParaLectura } = await import('../lib/asistente/artefactoLectura')
    const { detectarPeticionLectura, descomponerComandosLocales, esResiduoNoLatino } = await import('../lib/asistente/deteccionFinTurno')
    type M = import('../lib/asistente/tipos').MensajeConversacion
    const doc: M = { id: 'doc', rol: 'asistente', texto: '📝 ACTIVIDAD: Fracciones', creadoEn: 1, contenidoDocumento: 'Actividad de fracciones completa.', archivo: { tipo: 'pdf', nombre: 'a.pdf', url: '/a' } }
    const pregunta: M = { id: 'u', rol: 'usuario', texto: '¿Cómo van los resultados del grupo?', creadoEn: 2 }
    const respuesta: M = { id: 'r', rol: 'asistente', texto: 'Resultados confirmados de 4° B: 110 Dominio destacado.', creadoEn: 3 }
    const error: M = { id: 'e', rol: 'asistente', texto: 'Se perdió la conexión.', creadoEn: 4, errorTecnico: true }
    const generico = contenidoParaLectura([doc, pregunta, respuesta, error], null)
    verificar(generico?.mensajeId === 'r' && generico.texto.includes('110 Dominio destacado'), '11a. «Léemelo»: el último contenido válido (la respuesta reciente), nunca un documento anterior')
    verificar(contenidoParaLectura([doc, pregunta, respuesta], 'documento')?.mensajeId === 'doc' && contenidoParaLectura([respuesta, doc], null)?.mensajeId === 'doc',
      '11b. Referente explícito («léeme el documento») o documento más reciente: se lee el documento')
    verificar(contenidoParaLectura([pregunta], null) === null && contenidoParaLectura([error], null) === null, '11c. Sin contenido válido: nada que leer (aviso de siempre)')
    verificar(['Léemelo', 'Léemelo de nuevo', 'Vuelve a leerlo', 'Vuelve a leérmelo', 'Léelo otra vez'].every((t) => !!detectarPeticionLectura(t)) && A.esRecuperacionDePregunta('Repítemelo')
      && !['Vuelve a leer el cuento de dinosaurios', 'Léeme un cuento de dinosaurios'].some((t) => !!detectarPeticionLectura(t)),
      '11d. Expresiones naturales de relectura; con contenido nuevo siguen al Chat')
    const conResiduo = descomponerComandosLocales('カイト。 ¿Cuántos alumnos tengo en total?', { interrupcionConfirmada: true, salidaActiva: true })
    verificar(esResiduoNoLatino('カイト。') && !esResiduoNoLatino('Alto') && conResiduo.comandos.map((c) => c.tipo).join() === 'parada' && conResiduo.resto === '¿Cuántos alumnos tengo en total?',
      '11e. Con interrupción confirmada, una cláusula inicial en otra escritura es residuo: la pregunta sale limpia')
    verificar(descomponerComandosLocales('カイト。 ¿Cuántos alumnos tengo en total?', {}).comandos.length === 0 && descomponerComandosLocales('Ich möchte die Ergebnisse sehen.', { interrupcionConfirmada: true }).comandos.length === 0,
      '11f. Sin interrupción no se filtra nada; un texto en otro idioma con letras latinas nunca es residuo')
    verificar(descomponerComandosLocales('Alto。 Contesta la pregunta。').comandos.map((c) => c.tipo).join() === 'parada,recuperacion', '11g. Puntuación de ancho completo como cierre de oración')

    const esperar = (ms: number) => new Promise((r) => setTimeout(r, ms))
    const montar = () => {
      const motor = new MotorOpenAIRealtime()
      const m = motor as unknown as Record<string, unknown> & { manejarEventoServidor: (e: unknown) => void }
      const enviados: { type: string; response?: { metadata?: Record<string, string>; input?: { content: { text: string }[] }[] } }[] = []
      const alChat: string[] = []
      m.canal = { readyState: 'open', send: (x: string) => enviados.push(JSON.parse(x)), close: () => {} }
      motor.establecerCanalDeTexto(async (t) => { alChat.push(t) })
      motor.establecerInterruptorTexto(() => {})
      motor.establecerLectorArtefactos((tipo) => contenidoParaLectura([doc, pregunta, respuesta], tipo))
      const srv = (type: string, extra: Record<string, unknown> = {}) => m.manejarEventoServidor({ type, ...extra })
      const decir = (id: string, texto: string) => {
        srv('input_audio_buffer.speech_started', { item_id: id, audio_start_ms: 0 })
        srv('input_audio_buffer.speech_stopped', { item_id: id, audio_end_ms: 900 })
        srv('conversation.item.input_audio_transcription.completed', { item_id: id, transcript: texto })
      }
      const lecturas = () => enviados.filter((e) => e.type === 'response.create' && e.response?.metadata?.lectura)
      return { m, alChat, decir, lecturas }
    }
    {
      const v = montar()
      v.decir('l1', 'Léemelo de nuevo.')
      await esperar(200)
      const texto = v.lecturas()[0]?.response?.input?.[0]?.content?.[0]?.text ?? ''
      verificar(v.alChat.length === 0 && texto.includes('110 Dominio destacado') && !texto.includes('fracciones'), '11h. «Léemelo de nuevo» lee localmente la respuesta reciente (sin Chat, sin IA, sin mensajes)')
    }
    {
      const v = montar()
      v.m.leyendoRespuestaClaude = true
      v.decir('k1', 'カイト。 ¿Cuántos alumnos tengo en total?')
      await esperar(200)
      verificar(v.alChat.length === 1 && v.alChat[0] === '¿Cuántos alumnos tengo en total?', '11i. El caso real: interrupción con «カイト。»; la pregunta llega limpia al Chat (sin residuo en el historial)')
    }
    {
      const v = montar()
      v.decir('k2', 'カイト。 ¿Cuántos alumnos tengo en total?')
      await esperar(200)
      verificar(v.alChat[0] === 'カイト。 ¿Cuántos alumnos tengo en total?', '11j. Sin interrupción, el texto se conserva íntegro (no hay filtro global)')
    }
  }

  // ============================================================
  // 12. Relectura por estructura (prueba real a737ed1: «Vuélvemelos a leer»)
  // ============================================================
  {
    const { detectarPeticionLectura } = await import('../lib/asistente/deteccionFinTurno')
    const { contenidoParaLectura } = await import('../lib/asistente/artefactoLectura')
    const relecturas = ['Vuélvemelos a leer', 'Vuélvemelo a leer', 'Vuélvemela a leer', 'Vuelve a leerlos', 'Vuelve a leérmelos', 'Vuelve a leer eso', 'Léemelos', 'Léemelas otra vez', 'Léelos de nuevo', 'Lee eso otra vez', 'Léemelo todo otra vez', '¿Puedes volver a leerlo?', 'Vuélvelo a leer por favor', 'Léemelo nuevamente', 'Oye, léemelo completo', 'Léelo en voz alta']
    const nuevas = ['Vuelve a leer el cuento de dinosaurios', 'Léeme un cuento', 'Léemelo y resúmelo', 'Vuelve a hacerlo más corto', 'Lee el plan de estudios', 'Léeme los resultados de noviembre', 'Vuélvemelos a escribir', 'Lee cuántos alumnos faltaron', 'Vuelve a leer la planeación de fracciones y corrígela', 'Leer es importante para los alumnos']
    verificar(relecturas.every((t) => detectarPeticionLectura(t)?.tipo === null), '12a. Relectura en singular, plural y con pronombres pegados, sin frases literales')
    verificar(!nuevas.some((t) => !!detectarPeticionLectura(t)) && detectarPeticionLectura('Léeme el examen')?.tipo === 'examen',
      '12b. Ampliación, modificación o consulta nueva siguen al Chat; el referente explícito se conserva')
    const esperar = (ms: number) => new Promise((r) => setTimeout(r, ms))
    const motor = new MotorOpenAIRealtime()
    const m = motor as unknown as Record<string, unknown> & { manejarEventoServidor: (e: unknown) => void }
    const enviados: { type: string; response?: { metadata?: Record<string, string>; input?: { content: { text: string }[] }[] } }[] = []
    const alChat: string[] = []
    m.canal = { readyState: 'open', send: (x: string) => enviados.push(JSON.parse(x)), close: () => {} }
    motor.establecerCanalDeTexto(async (t) => { alChat.push(t) })
    motor.establecerInterruptorTexto(() => {})
    const respuesta = { id: 'r', rol: 'asistente' as const, texto: 'Resultados confirmados de 4° B: 110 Dominio destacado.', creadoEn: 3 }
    motor.establecerLectorArtefactos((tipo) => contenidoParaLectura([respuesta], tipo))
    const srv = (type: string, extra: Record<string, unknown> = {}) => m.manejarEventoServidor({ type, ...extra })
    srv('input_audio_buffer.speech_started', { item_id: 'v1', audio_start_ms: 0 })
    srv('input_audio_buffer.speech_stopped', { item_id: 'v1', audio_end_ms: 900 })
    srv('conversation.item.input_audio_transcription.completed', { item_id: 'v1', transcript: 'Vuélvemelos a leer.' })
    await esperar(200)
    const texto = enviados.find((e) => e.type === 'response.create' && e.response?.metadata?.lectura)?.response?.input?.[0]?.content?.[0]?.text ?? ''
    verificar(alChat.length === 0 && texto.includes('110 Dominio destacado'), '12c. El caso real: «Vuélvemelos a leer» relee localmente la última respuesta (sin servidor, sin IA, sin mensajes)')
  }

  // ============================================================
  // 13. Referencia nominal a lo ya dicho (prueba real c037472: «Vuélveme a leer este último reporte»)
  // ============================================================
  {
    const { detectarPeticionLectura } = await import('../lib/asistente/deteccionFinTurno')
    const { contenidoParaLectura } = await import('../lib/asistente/artefactoLectura')
    const releer = ['Vuélveme a leer este último reporte', 'Léeme la respuesta anterior', 'Vuelve a leerme esos resultados', 'Léeme lo que me acabas de decir', 'Vuélveme a leer lo que me dijiste', 'Léeme otra vez el último resumen', 'Lee de nuevo ese mensaje', 'Vuelve a leer lo último']
    const chat = ['Hazme un resumen y vuélvemelo a leer', 'Léeme los resultados', 'Léeme los resultados de noviembre', 'Léeme el resumen de fracciones', 'Vuelve a leer este reporte y corrígelo', 'Léeme el último reporte de Ana', 'Léeme ese cuento', 'Léeme la respuesta anterior y hazla más corta']
    verificar(releer.every((t) => detectarPeticionLectura(t)?.tipo === null), '13a. Referencias nominales a lo ya dicho (demostrativo o «último/anterior», «lo que me acabas de decir»): relectura local')
    verificar(!chat.some((t) => !!detectarPeticionLectura(t)) && detectarPeticionLectura('Léeme el documento')?.tipo === 'documento',
      '13b. Peticiones compuestas, temas nuevos, artículos sin marca de lo ya dicho y modificaciones siguen al Chat; el documento explícito se conserva')
    const esperar = (ms: number) => new Promise((r) => setTimeout(r, ms))
    const motor = new MotorOpenAIRealtime()
    const m = motor as unknown as Record<string, unknown> & { manejarEventoServidor: (e: unknown) => void }
    const enviados: { type: string; response?: { metadata?: Record<string, string>; input?: { content: { text: string }[] }[] } }[] = []
    const alChat: string[] = []
    m.canal = { readyState: 'open', send: (x: string) => enviados.push(JSON.parse(x)), close: () => {} }
    motor.establecerCanalDeTexto(async (t) => { alChat.push(t) })
    motor.establecerInterruptorTexto(() => {})
    const reporte = { id: 'r', rol: 'asistente' as const, texto: 'Los dos alumnos de 3° A trabajaron el proyecto de cuentos.', creadoEn: 3 }
    motor.establecerLectorArtefactos((tipo) => contenidoParaLectura([reporte], tipo))
    const srv = (type: string, extra: Record<string, unknown> = {}) => m.manejarEventoServidor({ type, ...extra })
    srv('input_audio_buffer.speech_started', { item_id: 'w1', audio_start_ms: 0 })
    srv('input_audio_buffer.speech_stopped', { item_id: 'w1', audio_end_ms: 1200 })
    srv('conversation.item.input_audio_transcription.completed', { item_id: 'w1', transcript: 'Vuélveme a leer este último reporte.' })
    await esperar(200)
    const texto = enviados.find((e) => e.type === 'response.create' && e.response?.metadata?.lectura)?.response?.input?.[0]?.content?.[0]?.text ?? ''
    verificar(alChat.length === 0 && texto.includes('trabajaron el proyecto de cuentos'), '13c. El caso real: relectura local del último reporte, sin servidor, sin modelo y sin mensaje nuevo')
  }

  console.log('')
  if (fallos > 0) { console.error(`${fallos} prueba(s) fallaron.`); process.exit(1) }
  console.log('Todas las pruebas pasaron.')
  process.exit(0)
})().catch((e) => { console.error(e); process.exit(1) })
