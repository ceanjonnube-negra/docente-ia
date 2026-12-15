// Cancelación diferida en modo voz — sin red, sin WebRTC y sin IA. Usa el
// AsistenteService REAL (enviarMensaje, manejo de eventos, generando,
// turnoAbierto, burbujas) y el MotorOpenAIRealtime REAL conectados con el
// mismo puente de producción (conectarMotorVoz). Solo se simulan el
// DataChannel de Realtime y el motor de texto (/api/chat), que se comporta
// como el real: interrumpir() aborta y la petición termina EN SILENCIO
// (sin emitir nada), y una petición abortada ya no emite eventos.
//   npx tsx scripts/verificar-cancelacion-diferida-voz.ts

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
type Mensaje = { id: string; rol: 'usuario' | 'asistente'; texto: string; creadoEn: number }
type Enviado = { type: string; item?: { content?: { text?: string }[] }; response?: { conversation?: string; metadata?: Record<string, unknown> } }

const EXAMEN = `📝 EXAMEN

Tema: Fracciones
Grado: 4°

1. ¿Cuánto es 1/2 + 1/4?
a) 3/4
b) 2/6

2. Escribe una fracción equivalente a 2/3.`

;(async () => {
  const { AsistenteService } = await import('../lib/asistente/AsistenteService')
  const { MotorOpenAIRealtime } = await import('../lib/asistente/motores/motorOpenAIRealtime')
  const { CONFIG_FIN_TURNO } = await import('../lib/asistente/deteccionFinTurno')
  const original = { ...CONFIG_FIN_TURNO }
  const COMPLETA = 40
  Object.assign(CONFIG_FIN_TURNO, { silencioFraseCompletaMs: COMPLETA, silencioFraseIncompletaMs: 90 })

  const chat = AsistenteService as unknown as Record<string, unknown> & {
    mensajes: Mensaje[]; generando: boolean; turnoAbierto: string | null; estadoEscucha: string | null; modoVoz: boolean
    manejarEventoMotor(e: unknown): void; conectarMotorVoz(m: unknown): void; nuevaConversacion(): void
    conversacionActivaId: string | null; sincronizadaEn: Map<string, number>; solicitudVoz: unknown
  }

  // Motor de texto con el comportamiento observable del real (MotorTextoClaude).
  class TextoFalso {
    envios: string[] = []
    interrupciones = 0
    retrasoAbortoMs = 0
    actual: { texto: string; fin: () => void; viva: boolean } | null = null
    establecerHistorial() {}
    establecerFuentesReferidas() {}
    establecerReferentesNormativos() {}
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
      setTimeout(a.fin, this.retrasoAbortoMs)       // AbortError → return en silencio
    }
    parcial(t: string) { if (this.actual?.viva) chat.manejarEventoMotor({ tipo: 'respuesta-parcial', texto: t }) }
    final(t: string) {
      const a = this.actual
      if (!a?.viva) return
      chat.manejarEventoMotor({ tipo: 'respuesta-parcial', texto: t })
      chat.manejarEventoMotor({ tipo: 'respuesta-final', texto: t })
      a.viva = false
      a.fin()
    }
    error(mensaje: string) {
      const a = this.actual
      if (!a?.viva) return
      chat.manejarEventoMotor({ tipo: 'error', mensaje })
      a.viva = false
      a.fin()
    }
  }

  const montar = (previos: Mensaje[] = []) => {
    const motor = new MotorOpenAIRealtime()
    const m = motor as unknown as Record<string, unknown> & { manejarEventoServidor: (e: unknown) => void }
    const enviados: Enviado[] = []
    const canal = { readyState: 'open', send: (s: string) => enviados.push(JSON.parse(s)), close: () => {} }
    m.canal = canal
    const texto = new TextoFalso()
    const interno = chat as Record<string, unknown>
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
    // Una intervención completa del docente (VAD → transcripción → cierre).
    const decir = async (t: string) => {
      srv('input_audio_buffer.speech_started')
      srv('input_audio_buffer.speech_stopped')
      srv('conversation.item.input_audio_transcription.completed', { transcript: t })
      await esperar(COMPLETA + 40)
    }
    const ruido = (t = '') => {
      srv('input_audio_buffer.speech_started')
      srv('input_audio_buffer.speech_stopped')
      srv('conversation.item.input_audio_transcription.completed', { transcript: t })
    }
    const lecturas = () => enviados.filter((e) => e.type === 'conversation.item.create').map((e) => e.item?.content?.[0]?.text ?? '')
    const asistente = () => chat.mensajes.filter((x) => x.rol === 'asistente')
    const usuario = () => chat.mensajes.filter((x) => x.rol === 'usuario').map((x) => x.texto)
    return { motor, m, canal, texto, enviados, srv, decir, ruido, lecturas, asistente, usuario }
  }

  // 1. speech_started sin transcripción válida durante una petición en vuelo.
  {
    const v = montar()
    await v.decir('¿Qué grupo tengo activo?')
    const pensando = chat.estadoEscucha
    v.srv('input_audio_buffer.speech_started')
    const alSonar = chat.estadoEscucha
    v.srv('input_audio_buffer.speech_stopped')
    v.srv('conversation.item.input_audio_transcription.completed', { transcript: '' })
    await esperar(COMPLETA + 40)
    verificar(pensando === 'pensando' && alSonar === 'escuchando' && v.texto.interrupciones === 0 && chat.estadoEscucha === 'pensando',
      '1a. Ruido (speech_started sin texto) con /api/chat en vuelo: corta a «Te escucho», NO cancela y vuelve a «Pensando»')
    v.srv('input_audio_buffer.speech_started')
    v.srv('conversation.item.input_audio_transcription.failed', { error: { message: 'x' } })
    v.srv('input_audio_buffer.speech_stopped')
    await esperar(COMPLETA + 40)
    verificar(v.texto.interrupciones === 0 && v.texto.envios.length === 1, '1b. Transcripción fallida: tampoco cancela ni reenvía')
    v.texto.final('Tienes activo el grupo 3° A.')
    await esperar(5)
    verificar(v.lecturas().length === 1 && v.lecturas()[0].includes('3° A') && chat.estadoEscucha === 'hablando' && v.asistente().at(-1)?.texto === 'Tienes activo el grupo 3° A.',
      '1c. La respuesta llega completa, se muestra y se lee normalmente')
  }

  // 2 y 3. Respuesta completa mientras el docente habla; recuperación si no se consolida.
  {
    const v = montar()
    await v.decir('¿Cuántos alumnos tengo?')
    v.srv('input_audio_buffer.speech_started')
    v.texto.final('Tienes 28 alumnos.')
    await esperar(5)
    verificar(v.asistente().at(-1)?.texto === 'Tienes 28 alumnos.' && !chat.generando && v.lecturas().length === 0,
      '2. Respuesta completa mientras el docente habla: íntegra en el Chat, solo se pospone su lectura')
    v.srv('input_audio_buffer.speech_stopped')
    v.srv('conversation.item.input_audio_transcription.completed', { transcript: '' })
    await esperar(COMPLETA + 40)
    verificar(v.lecturas().length === 1 && v.lecturas()[0].includes('28 alumnos') && chat.estadoEscucha === 'hablando' && v.texto.interrupciones === 0,
      '3. La voz no se consolidó (sin texto): se recupera la lectura pendiente')
  }

  // 3b. Respuesta completa mientras habla y la intervención SÍ se consolida.
  {
    const v = montar()
    await v.decir('¿Cuántos alumnos tengo?')
    v.srv('input_audio_buffer.speech_started')
    v.texto.final('Tienes 28 alumnos.')
    const completa = v.asistente().at(-1)?.id
    v.srv('input_audio_buffer.speech_stopped')
    v.srv('conversation.item.input_audio_transcription.completed', { transcript: '¿Y cuántas niñas?' })
    await esperar(COMPLETA + 60)
    verificar(v.lecturas().length === 0 && v.texto.envios.join('|') === '¿Cuántos alumnos tengo?|¿Y cuántas niñas?' && v.texto.interrupciones === 0 && v.asistente().some((x) => x.id === completa && x.texto === 'Tienes 28 alumnos.'),
      '3b. Se consolida otra intervención: la respuesta anterior NO se lee (obsoleta), sigue completa en el Chat y no se cancela nada')
  }

  // 4. Sustitución después de una respuesta parcial (servicio real: generando y burbuja).
  {
    const v = montar()
    await v.decir('Hazme un examen de fracciones.')
    v.texto.parcial('📝 EXAMEN\n\nTema: Fracc')
    const parcial = chat.turnoAbierto
    const generandoAntes = chat.generando
    await v.decir('Mejor de decimales.')
    await esperar(20)
    verificar(generandoAntes && v.texto.interrupciones === 1 && v.texto.envios.join('|') === 'Hazme un examen de fracciones.|Mejor de decimales.',
      '4a. Intervención nueva consolidada: cancela la petición en vuelo y la sustituye (un solo envío nuevo)')
    verificar(!chat.mensajes.some((x) => x.id === parcial) && !v.asistente().some((x) => x.texto.includes('Fracc')) && v.usuario().join('|') === 'Hazme un examen de fracciones.|Mejor de decimales.',
      '4b. La burbuja parcial de la solicitud cancelada se elimina (sin texto truncado); las del docente se conservan')
    verificar(chat.estadoEscucha === 'pensando' && chat.generando === false,
      '4c. Sin bloqueo: generando liberado y el turno nuevo sigue en «Pensando» (el cierre tardío del anterior no lo pisa)')
    v.texto.final('📝 EXAMEN\n\nTema: Decimales')
    await esperar(5)
    verificar(v.asistente().length === 1 && v.asistente()[0].texto.includes('Decimales') && v.lecturas().length === 1 && !chat.generando,
      '4d. La respuesta del turno nuevo se muestra y se lee; no queda ninguna burbuja del cancelado')
  }

  // 5. Eventos tardíos de una solicitud cancelada: su terminación (el aborto
  // tarda), el cierre de su callback y eventos de audio viejos de Realtime
  // llegan cuando el turno nuevo ya está en curso.
  {
    const v = montar()
    await v.decir('Hazme un examen de fracciones.')
    v.texto.parcial('Parcial A')
    v.texto.retrasoAbortoMs = 60
    await v.decir('Mejor de decimales.')
    const esperandoAnterior = v.texto.envios.length === 1 && chat.estadoEscucha === 'pensando'
    await esperar(100)                                  // termina el cancelado y sale el nuevo
    v.srv('response.done', { response: { id: 'respuesta-vieja', status: 'cancelled' } })
    v.srv('output_audio_buffer.stopped', { response_id: 'respuesta-vieja' })
    v.srv('output_audio_buffer.cleared', { response_id: 'respuesta-vieja' })
    verificar(esperandoAnterior && v.texto.envios.at(-1) === 'Mejor de decimales.' && chat.estadoEscucha === 'pensando' && !v.asistente().length && v.lecturas().length === 0 && chat.solicitudVoz !== null,
      '5. Terminación tardía del cancelado y eventos de audio viejos: no tocan el estado, la solicitud ni las burbujas del turno nuevo')
    v.texto.final('Ok decimales')
  }

  // 6. Dos intervenciones consecutivas sin duplicados.
  {
    const v = montar()
    v.texto.retrasoAbortoMs = 150                     // el aborto tarda: la 2.ª espera y llega una 3.ª
    await v.decir('Hazme un examen de fracciones.')
    await v.decir('Mejor de decimales.')
    await v.decir('No, mejor de porcentajes.')
    // Mientras la primera no se clasifica, las correcciones esperan (coordinador
    // de operaciones); al revelarse conversacional, sale solo la más nueva.
    v.texto.parcial('Examen de fracciones parcial')
    await esperar(220)
    verificar(v.texto.envios.join('|') === 'Hazme un examen de fracciones.|No, mejor de porcentajes.' && v.texto.interrupciones === 1,
      '6a. La intervención intermedia queda sustituida por la más nueva antes de salir: sin envíos duplicados ni dobles cancelaciones')
    const enviadosAlChat = v.usuario().filter((t) => t === 'No, mejor de porcentajes.').length
    v.texto.final('Examen de porcentajes')
    await esperar(5)
    verificar(enviadosAlChat === 1 && v.asistente().length === 1 && v.lecturas().length === 1 && chat.estadoEscucha === 'hablando',
      '6b. Una sola burbuja y una sola lectura para la intervención vigente')
  }

  // 7. «Alto» durante «Pensando».
  {
    const v = montar()
    await v.decir('Hazme una planeación de la semana.')
    v.texto.parcial('PLANEACIÓN parcial')
    await v.decir('Alto.')
    await esperar(10)
    verificar(v.texto.interrupciones === 1 && v.texto.envios.length === 1 && !v.asistente().length && !chat.generando && chat.estadoEscucha === 'escuchando' && !v.usuario().includes('Alto.'),
      '7. «Alto» durante «Pensando»: local (sin Chat ni burbuja), cancela la petición, limpia la parcial y vuelve a «Te escucho»')
  }

  // 8. «Léemelo» durante una petición en vuelo.
  {
    const previo: Mensaje = { id: 'examen-1', rol: 'asistente', texto: EXAMEN, creadoEn: 1 }
    const v = montar([previo])
    await v.decir('¿Qué grupo tengo activo?')
    await v.decir('Léemelo.')
    const creates = () => v.enviados.filter((e) => e.type === 'response.create')
    verificar(v.texto.interrupciones === 0 && creates().length === 1 && creates()[0].response?.conversation === 'none' && chat.estadoEscucha === 'hablando',
      '8a. «Léemelo» con /api/chat en vuelo: lee localmente y NO cancela la petición')
    v.texto.final('Tienes activo el grupo 3° A.')
    await esperar(5)
    verificar(v.lecturas().length === 0 && v.asistente().at(-1)?.texto === 'Tienes activo el grupo 3° A.' && chat.estadoEscucha === 'hablando',
      '8b. La respuesta del Chat llega durante la lectura: queda en el Chat y NO interrumpe «Léemelo»')
    const segmentos = (v.m as unknown as { lectura: { segmentos: string[] } }).lectura.segmentos.length
    for (let k = 0; k < segmentos; k++) {
      const c = creates().at(-1)!
      const id = `lr${k}`
      v.srv('response.created', { response: { id, metadata: c.response?.metadata } })
      v.srv('response.done', { response: { id, status: 'completed' } })
      v.srv('output_audio_buffer.started', { response_id: id })
      v.srv('output_audio_buffer.stopped', { response_id: id })
    }
    verificar(v.lecturas().length === 0 && v.asistente().at(-1)?.texto === 'Tienes activo el grupo 3° A.' && v.texto.interrupciones === 0 && chat.estadoEscucha === 'escuchando',
      '8c. Al terminar «Léemelo» NO se lee la respuesta anterior (prioridad de la intervención explícita); sigue completa en el Chat')
  }

  // 8d. La respuesta anterior llega DESPUÉS de terminar «Léemelo».
  {
    const previo: Mensaje = { id: 'examen-2', rol: 'asistente', texto: EXAMEN, creadoEn: 1 }
    const v = montar([previo])
    await v.decir('¿Qué grupo tengo activo?')
    await v.decir('Léemelo.')
    const creates = () => v.enviados.filter((e) => e.type === 'response.create')
    const segmentos = (v.m as unknown as { lectura: { segmentos: string[] } }).lectura.segmentos.length
    for (let k = 0; k < segmentos; k++) {
      const c = creates().at(-1)!
      const id = `ld${k}`
      v.srv('response.created', { response: { id, metadata: c.response?.metadata } })
      v.srv('response.done', { response: { id, status: 'completed' } })
      v.srv('output_audio_buffer.started', { response_id: id })
      v.srv('output_audio_buffer.stopped', { response_id: id })
    }
    const trasLeer = chat.estadoEscucha
    v.texto.final('Tienes activo el grupo 3° A.')
    await esperar(5)
    verificar(trasLeer === 'pensando' && v.lecturas().length === 0 && v.asistente().at(-1)?.texto === 'Tienes activo el grupo 3° A.' && chat.estadoEscucha === 'escuchando' && v.texto.interrupciones === 0,
      '8d. Si llega después de «Léemelo»: «Pensando» mientras falta, luego se muestra en el Chat sin leerse ni cancelarse')
  }

  // 9. Error del Chat y desconexión durante el proceso.
  {
    const v = montar()
    await v.decir('¿Qué grupo tengo activo?')
    v.texto.parcial('Parcial')
    v.texto.error('No se pudo conectar con el asistente. Intenta de nuevo.')
    await esperar(5)
    await v.decir('Inténtalo otra vez.')
    await esperar(10)
    verificar(v.texto.interrupciones === 0 && v.texto.envios.length === 2 && chat.estadoEscucha === 'pensando' && chat.solicitudVoz !== null,
      '9a. Error del Chat: la solicitud termina sin quedar «cancelable»; el turno siguiente sale normal')
    v.texto.final('Listo')
    const w = montar()
    await w.decir('¿Qué grupo tengo activo?')
    w.canal.readyState = 'closed'
    w.texto.final('Tienes activo el grupo 3° A.')
    await esperar(10)
    verificar(w.asistente().at(-1)?.texto === 'Tienes activo el grupo 3° A.' && chat.modoVoz === false && !chat.generando && w.texto.interrupciones === 0,
      '9b. Desconexión al llegar la respuesta: queda en el Chat, la voz se cierra con aviso y nada queda bloqueado')
  }

  // 10. Cancelación mientras el envío todavía se prepara (sin controlador de aborto aún).
  {
    const v = montar()
    let liberar: () => void = () => {}
    let primera = true
    ;(chat as Record<string, unknown>).asegurarContextoActualizado = () => primera ? (primera = false, new Promise((r) => { liberar = () => r('al_dia') })) : Promise.resolve('al_dia')
    await v.decir('Hazme un examen de fracciones.')
    await v.decir('Mejor de decimales.')
    liberar()
    await esperar(30)
    // Coordinador de operaciones: mientras la primera no se clasifica, la
    // corrección espera (nunca la cancela antes de tiempo); al revelarse
    // conversacional, la sustituye y sale la nueva.
    const sinCancelar = v.texto.interrupciones === 0 && v.texto.envios.join('|') === 'Hazme un examen de fracciones.'
    v.texto.parcial('Examen de fracciones parcial')
    await esperar(30)
    verificar(sinCancelar && v.texto.envios.join('|') === 'Hazme un examen de fracciones.|Mejor de decimales.' && v.texto.interrupciones === 1 && chat.estadoEscucha === 'pensando',
      '10. Corrección mientras la anterior se preparaba: espera su clasificación y luego la sustituye; solo una cancelación')
    v.texto.final('Ok')
  }

  // 12–14. Edición / conversión del documento activo por voz, cancelada.
  const DOC = '📝 EXAMEN\n\nTema: Fracciones\nGrado: 4°\n\n1. ¿Cuánto es 1/2 + 1/4?'
  const conDocumento = () => {
    const doc: Mensaje = { id: 'doc-1', rol: 'asistente', texto: DOC, creadoEn: 1 }
    const v = montar([doc])
    const interno = chat as Record<string, unknown>
    interno.documentoActivo = { id: 'doc-1', texto: DOC }
    interno.persistirIdentidadDelTurno = async () => {}
    interno.editandoDocumentoId = null
    interno.documentoFinalizandoId = null
    interno.textoDocumentoFinalizando = null
    interno.ultimoIntentoEdicion = null
    return { v, interno, activo: () => JSON.stringify(interno.documentoActivo) }
  }

  // 12. Edición cancelada → conversación normal: no se vincula como versión.
  {
    const { v, interno, activo } = conDocumento()
    const antes = activo()
    await v.decir('Agrégale una conclusión.')
    const editando = interno.editandoDocumentoId
    v.texto.parcial('📝 EXAMEN\n\nTema: Fracciones (versión parcial')
    await v.decir('Hazme un examen de decimales.')
    await esperar(20)
    const limpio = interno.editandoDocumentoId === null && interno.ultimoIntentoEdicion === null
    const activoTrasCancelar = activo() === antes
    v.texto.final('📝 EXAMEN\n\nTema: Decimales')
    await esperar(5)
    const nueva = v.asistente().at(-1) as Mensaje & { versionDe?: string }
    // El documento va como referente: el cliente no abre estado de edición
    // (lo decide el servidor), así que la cancelación no tiene nada que limpiar.
    verificar(editando === null && v.texto.interrupciones === 1 && limpio && nueva.texto.includes('Decimales') && !nueva.versionDe && v.asistente().filter((x) => x.id !== 'doc-1').length === 1 && activoTrasCancelar && v.asistente()[0].texto === DOC,
      '12. Petición sobre el documento por voz cancelada y sustituida: la respuesta nueva NO se vincula como versión; la cancelación no toca el documento activo ni el original')
  }

  // 13. Conversión cancelada → conversación normal: aparece como burbuja del Chat.
  {
    const { v, interno, activo } = conDocumento()
    const antes = activo()
    await v.decir('Pásalo a Word.')
    const finalizando = interno.documentoFinalizandoId
    v.texto.parcial('Documento generado correctamente.')
    await v.decir('Hazme un examen de decimales.')
    await esperar(20)
    v.texto.parcial('📝 EXAMEN\n\nTema: Decim')
    const parcialVisible = v.asistente().some((x) => x.texto.includes('Decim'))
    const activoTrasCancelar = activo() === antes
    v.texto.final('📝 EXAMEN\n\nTema: Decimales')
    await esperar(5)
    verificar(finalizando === null && v.texto.envios.at(-1) === 'Hazme un examen de decimales.' && parcialVisible && v.asistente().at(-1)?.texto === '📝 EXAMEN\n\nTema: Decimales' && interno.documentoFinalizandoId === null && activoTrasCancelar && v.asistente()[0].texto === DOC && v.lecturas().length === 1,
      '13. Petición de conversión por voz (con referente, sin estado local) cancelada y sustituida: la respuesta nueva aparece (y se lee) como burbuja normal del Chat; la cancelación no toca el documento')
  }

  // 14. Una cancelación tardía no modifica el estado de una operación posterior.
  {
    const { v, interno } = conDocumento()
    await v.decir('Agrégale una conclusión.')
    // Otra operación reemplaza el estado mientras la solicitud sigue vigente.
    const posterior = { idDocumento: 'doc-2', textoParaModelo: 'otra' }
    interno.editandoDocumentoId = 'doc-2'
    interno.ultimoIntentoEdicion = posterior
    ;(chat as unknown as { cancelarSolicitudVoz(): void }).cancelarSolicitudVoz()
    verificar(interno.editandoDocumentoId === 'doc-2' && interno.ultimoIntentoEdicion === posterior,
      '14a. Cancelar no limpia el estado de documento que ya pertenece a otra operación')
    const w = conDocumento()
    w.v.texto.retrasoAbortoMs = 60
    await w.v.decir('Agrégale una conclusión.')
    w.v.texto.parcial('parcial')
    await w.v.decir('Pásalo a Word.')                   // sustituye; el aborto del anterior llega tarde
    await esperar(100)
    verificar(w.v.texto.envios.at(-1) === 'Pásalo a Word.' && w.interno.documentoFinalizandoId === null && w.interno.editandoDocumentoId === null && w.interno.ultimoIntentoEdicion === null && chat.estadoEscucha === 'pensando',
      '14b. La terminación tardía de la petición cancelada no crea ni altera estado de documento para la que la sustituyó (ambas van con referente)')
    w.v.texto.final('Documento generado correctamente.')
  }

  // 11. El motor de texto real sale en silencio al abortar y filtra por solicitud vigente.
  {
    const fs = await import('node:fs')
    const src = fs.readFileSync('lib/asistente/motores/motorTextoClaude.ts', 'utf-8')
    const motorVoz = fs.readFileSync('lib/asistente/motores/motorOpenAIRealtime.ts', 'utf-8')
    const caso = motorVoz.slice(motorVoz.indexOf("case 'input_audio_buffer.speech_started'"), motorVoz.indexOf("case 'response.created'"))
    verificar(/if \(solicitud === this\.solicitudVigente\) this\.emitir\(evento\)/.test(src) && /if \(this\.interrumpidoManualmente\) return/.test(src),
      '11a. Motor de texto real: emite solo la solicitud vigente y una interrupción intencional termina sin eventos')
    // Con motivo explícito: 'sustituida' (intervención consolidada) o 'cancelada' («Alto»).
    verificar(!/interrumpirTexto\?\.\(/.test(caso) && (motorVoz.match(/this\.interrumpirTexto\?\.\('(sustituida|cancelada)'\)/g) ?? []).length === 2,
      '11b. speech_started ya no cancela /api/chat; solo la sustitución consolidada y «Alto» lo hacen')
    verificar(original.silencioFraseCompletaMs === 1200 && original.silencioFraseIncompletaMs === 3500, '11c. Esperas de fin de turno intactas (1200/3500 ms)')
  }

  Object.assign(CONFIG_FIN_TURNO, original)
  console.log(`\n${total - fallos}/${total} verificaciones correctas`)
  process.exit(fallos ? 1 : 0)
})()
