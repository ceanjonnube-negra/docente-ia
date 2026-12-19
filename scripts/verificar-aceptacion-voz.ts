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
    const turno = async (texto: string, evidencia: Evidencia[]) => {
      m.transcripcionUsuarioAcumulada = texto
      m.huboAudioSinConfirmar = false
      m.evidenciaTurno = evidencia.map((e) => Promise.resolve(e))
      await m.finalizarTurno()
    }
    return { motor, m, alChat, encolados, interrupciones, eventos, coordinador, turno }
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

  console.log('')
  if (fallos > 0) { console.error(`${fallos} prueba(s) fallaron.`); process.exit(1) }
  console.log('Todas las pruebas pasaron.')
  process.exit(0)
})().catch((e) => { console.error(e); process.exit(1) })
