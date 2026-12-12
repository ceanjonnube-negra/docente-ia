// Coordinador de operaciones, higiene del historial y precedencia visual —
// sin red, sin WebRTC y sin IA. A: el coordinador puro (identidad, revisión,
// estado terminal único, progreso tardío, cola). B: el marcador de progreso
// con su identidad documental. C: precedencia del orbe. D: AsistenteService y
// MotorOpenAIRealtime REALES con el puente de producción y un motor de texto
// simulado (mismo arnés que verificar-cancelacion-diferida-voz.ts): una
// intervención durante una operación documental espera su turno, «Alto» la
// cancela, una respuesta conversacional se sustituye, y las solicitudes
// canceladas/sustituidas quedan fuera del contexto ejecutable, también al
// recargar.
//   npx tsx scripts/verificar-coordinador-operaciones.ts

export {}

process.env.NEXT_PUBLIC_SUPABASE_URL ??= 'http://supabase.invalid'
process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY ??= 'clave-ficticia'
const almacen = new Map<string, string>()
const g = globalThis as unknown as Record<string, unknown>
g.window = {
  localStorage: { getItem: (k: string) => almacen.get(k) ?? null, setItem: (k: string, v: string) => { almacen.set(k, v) }, removeItem: (k: string) => { almacen.delete(k) } },
  addEventListener() {}, removeEventListener() {}, location: { search: '' },
}
g.localStorage = (g.window as { localStorage: unknown }).localStorage
g.document = { hidden: false, addEventListener() {} }

let fallos = 0
let total = 0
function verificar(ok: boolean, nombre: string) {
  total++
  if (!ok) fallos++
  console.log(`${ok ? '✓' : '✗'} ${nombre}`)
}
const esperar = (ms: number) => new Promise((r) => setTimeout(r, ms))
type Mensaje = { id: string; rol: 'usuario' | 'asistente'; texto: string; creadoEn: number; solicitudCancelada?: string }

;(async () => {
  const { CoordinadorOperaciones } = await import('../lib/asistente/coordinadorOperaciones')
  const prog = await import('../lib/asistente/progresoOperacion')
  type Evento = import('../lib/asistente/progresoOperacion').EventoOperacion
  const evento = (extra: Record<string, unknown> = {}): Evento => ({ operacion: 'documento', etapa: 'redaccion', limiteMs: 55_000, ...extra }) as Evento

  // ======================= A. Coordinador =======================
  {
    const c = new CoordinadorOperaciones()
    const sinNada = c.politica()
    const a = c.iniciar({ turnId: 't1', inicio: 1 })
    const pendiente = c.politica()
    const r = c.iniciar({ inicio: 2 })
    c.clasificarRespuesta(r.id)
    const conversacional = c.politica()
    const yaClasificada = c.clasificarRespuesta(r.id)
    const d = c.iniciar({ turnId: 't1', inicio: 3 })
    c.progreso(d.id, evento({ intencion: 'editar', formato: 'pdf', referenteId: 'msg-7' }))
    verificar(sinNada === 'enviar' && a.naturaleza === 'pendiente' && pendiente === 'encolar' && conversacional === 'sustituir' && !yaClasificada && c.politica() === 'encolar' && c.procesamiento() === 'documento',
      'A1. Política: sin operación se envía; pendiente de clasificar o documental hace esperar; solo una respuesta conversacional ya identificada se sustituye')
    verificar(d.intencion === 'editar' && d.formato === 'pdf' && d.referenteId === 'msg-7' && d.etapa === 'redaccion' && d.revision === 1 && d.turnId === 't1',
      'A2. Identidad documental (intención, formato, referente) y etapa real tomadas del servidor')
    const gana = c.terminar(d.id, 'completada')
    const tarde = c.terminar(d.id, 'cancelada')
    const progresoTardio = c.progreso(d.id, evento({ etapa: 'archivo' }))
    verificar(gana && !tarde && d.estado === 'completada' && !progresoTardio && d.etapa === 'redaccion' && c.activa() === null,
      'A3. Un solo estado terminal (el primero gana); cancelación y progreso tardíos se ignoran')
  }
  {
    const c = new CoordinadorOperaciones()
    const a = c.iniciar({ inicio: 1 })
    const otra = c.progreso('op-ajena', evento())
    const rev = c.revisar(a.id)
    verificar(!otra && rev === 2 && c.esVigente(a.id, 2) && !c.esVigente(a.id, 1), 'A4. Revisión: un resultado de la revisión anterior (u otra operación) deja de ser vigente')
    const b = c.iniciar({ inicio: 2 })
    verificar(a.estado === 'sustituida' && b.estado === 'en_curso' && c.activa() === b, 'A5. Nunca dos en curso: iniciar otra deja la anterior como sustituida')
  }
  {
    const c = new CoordinadorOperaciones()
    const a = c.iniciar({ inicio: 1 })
    c.progreso(a.id, evento())
    c.encolar({ texto: 'uno' }); c.encolar({ texto: 'dos' })
    const durante = c.extraerSiguiente()
    c.terminar(a.id, 'completada')
    const primero = c.extraerSiguiente()?.texto
    const segundo = c.extraerSiguiente()?.texto
    verificar(durante === null && primero === 'uno' && segundo === 'dos' && c.enCola() === 0, 'A6. Cola en orden; nada sale mientras la operación sigue en curso')
    const b = c.iniciar({ inicio: 2 })
    c.encolar({ texto: 'tres' })
    c.terminar(b.id, 'sustituida')
    const trasSustituir = c.enCola()
    const d = c.iniciar({ inicio: 3 })
    c.encolar({ texto: 'cuatro' })
    c.terminar(d.id, 'cancelada')
    verificar(trasSustituir === 1 && c.enCola() === 0, 'A7. La cancelación explícita vacía la cola; la sustitución no')
  }

  // ======================= B. Marcador de progreso =======================
  {
    const completo = prog.leerProgresoOperacion(prog.marcadorOperacion(evento({ intencion: 'editar', formato: 'pdf', referenteId: 'msg-7' }))).ultimo
    const viejo = prog.leerProgresoOperacion(prog.marcadorOperacion(evento())).ultimo
    const invalido = prog.leerProgresoOperacion(prog.marcadorOperacion(evento({ intencion: 'borrar', formato: 'exe', referenteId: 'x y' }) as never)).ultimo
    verificar(completo?.intencion === 'editar' && completo.formato === 'pdf' && completo.referenteId === 'msg-7' && viejo?.etapa === 'redaccion' && !('intencion' in (viejo ?? {}))
      && !!invalido && !('intencion' in invalido) && !('formato' in invalido) && !('referenteId' in invalido),
      'B1. [[OPERACION]] lleva la identidad documental; un evento sin ella sigue siendo válido y los valores inválidos se descartan')
  }

  // ======================= C. Precedencia visual =======================
  {
    const { estadoSuperficieVoz } = await import('../components/Asistente/SuperficieVoz')
    const e = (estadoEscucha: 'escuchando' | 'pensando' | 'hablando', procesamientoVoz: 'ninguno' | 'respondiendo' | 'documento') => estadoSuperficieVoz({ estadoMotor: 'activo', modoVoz: true, estadoEscucha, procesamientoVoz })
    verificar(e('hablando', 'documento') === 'hablando' && e('escuchando', 'documento') === 'pensando' && e('escuchando', 'respondiendo') === 'pensando' && e('escuchando', 'ninguno') === 'escuchando' && e('pensando', 'ninguno') === 'pensando'
      && estadoSuperficieVoz({ estadoMotor: 'activo', modoVoz: true, estadoEscucha: 'escuchando' }) === 'escuchando',
      'C1. Hablando > Pensando (procesamiento en curso aunque el micrófono escuche) > Te escucho; compatible sin el campo nuevo')
  }

  // ======================= D. Servicio y motor de voz reales =======================
  const { AsistenteService } = await import('../lib/asistente/AsistenteService')
  const { MotorOpenAIRealtime } = await import('../lib/asistente/motores/motorOpenAIRealtime')
  const { MotorTextoClaude } = await import('../lib/asistente/motores/motorTextoClaude')
  const p = await import('../lib/asistente/persistencia')
  const { CONFIG_FIN_TURNO } = await import('../lib/asistente/deteccionFinTurno')
  const COMPLETA = 40, INCOMPLETA = 90
  Object.assign(CONFIG_FIN_TURNO, { silencioFraseCompletaMs: COMPLETA, silencioFraseIncompletaMs: INCOMPLETA })
  const chat = AsistenteService as unknown as Record<string, unknown> & {
    mensajes: Mensaje[]; generando: boolean; turnoAbierto: string | null; estadoEscucha: string | null; modoVoz: boolean
    manejarEventoMotor(e: unknown): void; conectarMotorVoz(m: unknown): void; nuevaConversacion(): void; conversacionActivaId: string | null; solicitudVoz: unknown
  }
  const interno = chat as Record<string, unknown>
  type Snapshot = { procesamientoVoz: 'ninguno' | 'respondiendo' | 'documento'; estadoEscucha: 'escuchando' | 'pensando' | 'hablando' | null; estadoMotor: string; modoVoz: boolean }
  const snapshot = () => (interno.construirSnapshot as () => Snapshot).call(chat)

  class TextoFalso {
    envios: string[] = []
    historiales: { texto: string; solicitudCancelada?: string }[][] = []
    interrupciones = 0
    actual: { texto: string; fin: () => void; viva: boolean } | null = null
    establecerHistorial(h: { texto: string; solicitudCancelada?: string }[]) { this.historiales.push(h) }
    establecerFuentesReferidas() {}
    establecerConversacion() {}
    enviarTexto(texto: string) {
      this.envios.push(texto)
      return new Promise<void>((fin) => { this.actual = { texto, fin, viva: true } })
    }
    interrumpir() {
      this.interrupciones++
      const a = this.actual
      if (!a?.viva) return
      a.viva = false
      setTimeout(a.fin, 0)
    }
    operacion(e: Record<string, unknown>) { if (this.actual?.viva) chat.manejarEventoMotor({ tipo: 'operacion', evento: e }) }
    parcial(t: string) { if (this.actual?.viva) chat.manejarEventoMotor({ tipo: 'respuesta-parcial', texto: t }) }
    error(mensaje: string) {
      const a = this.actual
      if (!a?.viva) return
      chat.manejarEventoMotor({ tipo: 'error', mensaje })
      a.viva = false
      a.fin()
    }
    // Termina sin eventos (no enviada o respuesta local).
    terminarSinEventos() {
      const a = this.actual
      if (!a?.viva) return
      a.viva = false
      a.fin()
    }
    final(t: string) {
      const a = this.actual
      if (!a?.viva) return
      chat.manejarEventoMotor({ tipo: 'respuesta-parcial', texto: t })
      chat.manejarEventoMotor({ tipo: 'respuesta-final', texto: t })
      a.viva = false
      a.fin()
    }
  }
  const montar = (previos: Mensaje[] = []) => {
    const motor = new MotorOpenAIRealtime()
    const m = motor as unknown as Record<string, unknown> & { manejarEventoServidor: (e: unknown) => void }
    m.canal = { readyState: 'open', send: () => {}, close: () => {} }
    const texto = new TextoFalso()
    chat.nuevaConversacion()
    chat.mensajes = [...previos]
    interno.motorTexto = texto
    interno.motor = texto
    interno.asegurarMotor = async () => {}
    interno.asegurarMotorTexto = async () => texto
    interno.asegurarContextoActualizado = async () => 'al_dia'
    interno.guardarInmediatamente = () => {}
    chat.generando = false
    chat.turnoAbierto = null
    chat.solicitudVoz = null
    chat.modoVoz = true
    chat.estadoEscucha = 'escuchando'
    interno.motorVoz = motor
    motor.suscribir((e) => chat.manejarEventoMotor(e))
    chat.conectarMotorVoz(motor)
    const srv = (type: string, extra: Record<string, unknown> = {}) => m.manejarEventoServidor({ type, ...extra })
    const decir = async (t: string) => {
      srv('input_audio_buffer.speech_started')
      srv('input_audio_buffer.speech_stopped')
      srv('conversation.item.input_audio_transcription.completed', { transcript: t })
      await esperar(INCOMPLETA + 60)
    }
    const usuario = (t: string) => chat.mensajes.find((x) => x.rol === 'usuario' && x.texto === t)
    return { motor, texto, srv, decir, usuario }
  }
  const DOC = evento({ intencion: 'editar', formato: 'pdf', referenteId: 'msg-7' })

  // D1. El caso del 11 de diciembre: «¿Qué dices?» durante una edición con PDF.
  {
    const v = montar()
    await v.decir('Agrégale tres ejercicios más y pásala a PDF')
    v.texto.operacion(DOC)
    v.srv('input_audio_buffer.speech_started') // el docente vuelve a hablar: captura
    const alCapturar = snapshot()
    v.srv('input_audio_buffer.speech_stopped')
    v.srv('conversation.item.input_audio_transcription.completed', { transcript: '¿Qué dices?' })
    await esperar(INCOMPLETA + 60)
    const { estadoSuperficieVoz } = await import('../components/Asistente/SuperficieVoz')
    verificar(v.texto.interrupciones === 0 && v.texto.envios.length === 1 && alCapturar.estadoEscucha === 'escuchando' && alCapturar.procesamientoVoz === 'documento' && estadoSuperficieVoz(alCapturar) === 'pensando',
      'D1a. Intervención durante una operación documental: no la cancela, espera turno; con el micrófono escuchando, el orbe muestra el procesamiento')
    v.texto.final('Documento generado correctamente.')
    await esperar(30)
    verificar(v.texto.envios.length === 2 && v.texto.envios[1] === '¿Qué dices?' && !v.usuario('Agrégale tres ejercicios más y pásala a PDF')?.solicitudCancelada,
      'D1b. Al terminar la operación sale la intervención en espera; la solicitud original nunca se marca como cancelada')
    v.texto.final('Te escucho, ya quedó tu PDF.')
    await esperar(30)
  }

  // D2. Respuesta conversacional sustituida: la solicitud anterior sale del contexto ejecutable.
  {
    const v = montar()
    await v.decir('Hazme un examen de fracciones')
    v.texto.parcial('Claro, este es el examen') // ya identificada como respuesta conversacional
    await v.decir('No, mejor una actividad')
    await esperar(30)
    const anterior = v.usuario('Hazme un examen de fracciones')
    const historialNuevo = v.texto.historiales[v.texto.historiales.length - 1] ?? []
    verificar(v.texto.interrupciones === 1 && anterior?.solicitudCancelada === 'sustituida' && v.texto.envios.length === 2,
      'D2a. Una respuesta conversacional se sustituye (como siempre) y su solicitud queda marcada como sustituida')
    // Contexto ejecutable real: el motor de texto excluye la marca.
    const real = new MotorTextoClaude()
    real.establecerHistorial(chat.mensajes as never)
    const enviado = (real as unknown as { historial: { content: string }[] }).historial
    verificar(!enviado.some((h) => h.content === 'Hazme un examen de fracciones') && historialNuevo.some((h) => h.texto === 'Hazme un examen de fracciones'),
      'D2b. El historial que reciben Nivel0 y el modelo ya no la incluye (sigue visible en la conversación)')
    // Recarga: la marca viaja con el mensaje (local y mensajes_chat.contenido).
    const local = chat.conversacionActivaId!
    p.establecerPropietarioLocal('00000000-0000-4000-8000-0000000000aa')
    p.guardarConversacion(local, chat.mensajes as never, null)
    const recargada = p.cargarConversacionPorId(local)
    const fila = p.mensajeAFilaRemota('00000000-0000-4000-8000-0000000000c1', '00000000-0000-4000-8000-0000000000aa', anterior as never)
    verificar(recargada?.mensajes.find((x) => x.texto === 'Hazme un examen de fracciones')?.solicitudCancelada === 'sustituida' && (fila.contenido as { solicitudCancelada?: string }).solicitudCancelada === 'sustituida',
      'D2c. Al recargar (copia local y fila remota) la marca se conserva')
    v.texto.final('Aquí tienes la actividad.')
    await esperar(30)
  }

  // D3. «Alto» durante una operación documental con una intervención en espera.
  {
    const previo: Mensaje = { id: 'previo-1', rol: 'usuario', texto: 'Mensaje de otra conversación anterior', creadoEn: 1 }
    const v = montar([previo])
    await v.decir('Hazme una actividad de fracciones en Word')
    v.texto.operacion(evento({ intencion: 'crear', formato: 'word' }))
    await v.decir('Y también un examen')
    const enEspera = snapshot().procesamientoVoz
    await v.decir('Alto.')
    await esperar(30)
    v.texto.operacion(evento({ etapa: 'archivo' })) // progreso tardío de la operación cancelada
    verificar(enEspera === 'documento' && v.texto.interrupciones === 1 && v.usuario('Hazme una actividad de fracciones en Word')?.solicitudCancelada === 'cancelada',
      'D3a. «Alto» cancela explícitamente la operación documental (cancelación cooperativa) y marca su solicitud como cancelada')
    verificar(v.texto.envios.length === 1 && snapshot().procesamientoVoz === 'ninguno' && !chat.mensajes.find((x) => x.id === 'previo-1')?.solicitudCancelada,
      'D3b. La intervención en espera se descarta, el progreso tardío se ignora y los mensajes anteriores no se alteran')
  }

  // E. Ventana de clasificación inicial (antes de conocer la naturaleza).
  {
    const v = montar()
    await v.decir('Agrégale una conclusión y guárdalo en PDF')
    await v.decir('¿Qué dices?')
    verificar(v.texto.interrupciones === 0 && v.texto.envios.length === 1 && snapshot().procesamientoVoz === 'respondiendo',
      'E1. Intervención durante la clasificación inicial: espera; la solicitud original no se cancela')
    v.texto.operacion(DOC)
    const tras = snapshot().procesamientoVoz
    v.texto.final('Documento generado correctamente.')
    await esperar(30)
    verificar(tras === 'documento' && v.texto.interrupciones === 0 && v.texto.envios[1] === '¿Qué dices?' && !v.usuario('Agrégale una conclusión y guárdalo en PDF')?.solicitudCancelada,
      'E2. Se clasifica como documental: sigue sin cancelarse y la intervención sale al terminar')
    v.texto.final('Sí, ya está listo.')
    await esperar(30)
  }
  {
    const v = montar()
    await v.decir('Hazme un examen de fracciones')
    await v.decir('No, mejor una actividad')
    const antes = v.texto.interrupciones
    v.texto.parcial('Claro, aquí tienes el examen')
    await esperar(30)
    verificar(antes === 0 && v.texto.interrupciones === 1 && v.usuario('Hazme un examen de fracciones')?.solicitudCancelada === 'sustituida' && v.texto.envios[1] === 'No, mejor una actividad'
      && !chat.mensajes.some((m) => m.rol === 'asistente' && m.texto.includes('aquí tienes el examen')),
      'E3. Se clasifica como conversacional: la intervención en espera la sustituye en ese momento (sin mostrar su texto parcial)')
    v.texto.final('Aquí tienes la actividad.')
    await esperar(30)
  }
  {
    const v = montar()
    await v.decir('Hazme una actividad de fracciones en Word')
    await v.decir('Y también un examen')
    await v.decir('Alto.')
    await esperar(30)
    verificar(v.texto.interrupciones === 1 && v.usuario('Hazme una actividad de fracciones en Word')?.solicitudCancelada === 'cancelada' && v.texto.envios.length === 1 && snapshot().procesamientoVoz === 'ninguno',
      'E4. «Alto» durante la clasificación: cancela de inmediato y descarta lo que esperaba')
  }
  {
    const v = montar()
    await v.decir('Hazme una actividad de fracciones')
    await v.decir('¿Me escuchas?')
    v.texto.error('No pude completar la solicitud.')
    await esperar(30)
    const trasFallo = v.texto.envios[1] === '¿Me escuchas?' && !v.usuario('Hazme una actividad de fracciones')?.solicitudCancelada
    v.texto.final('Sí, te escucho.')
    await esperar(30)
    await v.decir('Dame un saludo')
    await v.decir('Y otro más')
    v.texto.terminarSinEventos()
    await esperar(30)
    verificar(trasFallo && v.texto.envios[3] === 'Y otro más' && v.texto.interrupciones === 0,
      'E5. Fallo o finalización antes de clasificarse: la intervención en espera sale después, sin cancelaciones')
  }

  // D4. Un resultado tardío nunca se emite tras interrumpir el motor de texto real.
  {
    const real = new MotorTextoClaude() as unknown as { interrumpir(): void; solicitudVigente: number }
    const antes = real.solicitudVigente
    real.interrumpir()
    verificar(real.solicitudVigente === antes + 1, 'D4. Interrumpir invalida la solicitud vigente: un resultado ya en camino no se emite después de la cancelación')
  }

  console.log(`\n${total - fallos}/${total} verificaciones correctas`)
  process.exit(fallos ? 1 : 0)
})()
