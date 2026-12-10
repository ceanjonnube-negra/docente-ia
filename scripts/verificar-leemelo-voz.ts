// «Léemelo» V1 — sin red, sin WebRTC y sin IA. Funciones puras (detector,
// fuente del artefacto, limpieza, segmentación) y el MotorOpenAIRealtime
// real con un DataChannel simulado: lectura local por segmentos fuera de la
// conversación, «Hablando» sostenido, encadenamiento por fin audible, Alto,
// vigilancia y fidelidad (solo voiceDebug).
//   npx tsx scripts/verificar-leemelo-voz.ts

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
type Evento = { tipo: string; estado?: string; texto?: string; paso?: string; detalle?: string }
type Enviado = { type: string; event_id?: string; response_id?: string; response?: { conversation?: string; instructions?: string; output_modalities?: string[]; metadata?: Record<string, string>; input?: { content: { text: string }[] }[] } }

const REACTIVOS = Array.from({ length: 10 }, (_, i) => `${i + 1}. ¿Cuánto es ${i + 1}/2 + 3/4? Escribe el resultado simplificado y explica tu procedimiento. ____________\n   a) ${i + 5}/4\n   b) 2/6\n   c) 1/8`).join('\n')
const EXAMEN = `📝 EXAMEN\nFase: 4\nCampo Formativo: Saberes y Pensamiento Científico\nTema: Suma de fracciones\nFecha: ____________\nNombre del alumno:\n\n🎯 PROPÓSITO\nQue los alumnos sumen fracciones con distinto denominador.\n\n───────────────\n📋 INSTRUCCIONES\nLee con atención y marca la respuesta correcta.\n\n✏️ REACTIVOS\n${REACTIVOS}\n( ) Verdadero   ( ) Falso\n\n📊 PUNTAJE\n| Reactivo | Puntos |\n|---|---|\n| 1 a 10 | 1 |\n| Total | 10 |\n\n**Clave de respuestas:**\n1. Cinco cuartos exactos\n2. Siete medios exactos\n\n💬 CIERRE\n¿Qué fue lo más difícil?`
const ACTIVIDAD = `📝 ACTIVIDAD\nTema: Fracciones equivalentes\n\n🎯 PROPÓSITO\nReconocer fracciones equivalentes.\n\n✏️ EJERCICIOS\n1. Encuentra dos fracciones equivalentes a 2/3.\n2. ¿Es 4/8 igual a 1/2?\n\n🧰 MATERIALES\nTiras de papel.`
const PLANEACION = `Te propongo esta planeación para 4° A.\n\nInicio: lluvia de ideas sobre fracciones.\nDesarrollo: trabajo con tiras de papel.\nCierre: puesta en común.\n\n📎 RESUMEN PARA GUARDAR\nTítulo: Fracciones\nFecha: 2026-12-10`
const LISTA = Array.from({ length: 10 }, (_, i) => `${i + 1}. Problema ${i + 1}: reparte ${i + 2} pizzas entre 4 niños.`).join('\n')

;(async () => {
  const { detectarPeticionLectura, CONFIG_FIN_TURNO } = await import('../lib/asistente/deteccionFinTurno')
  const { textoParaLecturaCompleta, segmentarParaLectura, limpiarTextoParaVoz, textoParaLeerEnVoz, AVISO_CLAVE_EN_PANTALLA, AVISO_SOLO_ARCHIVO, SEGMENTO_MAXIMO } = await import('../lib/asistente/lecturaVoz')
  const { obtenerArtefactoParaLectura } = await import('../lib/asistente/artefactoLectura')
  const { MotorOpenAIRealtime, CONFIG_LECTURA, AVISO_LECTURA_FALLIDA, MENSAJE_ERROR_VOZ } = await import('../lib/asistente/motores/motorOpenAIRealtime')
  const { MARCADOR_LECTURA_EXACTA } = await import('../lib/asistente/personaVoz')
  type Mensaje = Parameters<typeof obtenerArtefactoParaLectura>[0][number]
  let n = 0
  const msj = (rol: 'usuario' | 'asistente', texto: string, extra: Partial<Mensaje> = {}): Mensaje => ({ id: `m${++n}`, rol, texto, creadoEn: n, ...extra } as Mensaje)

  // ---------- Detector ----------
  const positivos: [string, string | null][] = [['Léemelo.', null], ['Léelo', null], ['Léeme eso.', null], ['Léeme esto', null], ['Léeme el contenido.', null], ['Léeme el examen.', 'examen'], ['Léeme la actividad', 'actividad'], ['Léeme la planeación.', 'planeacion'], ['Léeme el documento', 'documento'], ['Quiero escucharlo.', null], ['Por favor, léemelo.', null], ['Léemelo otra vez.', null], ['Lee melo', null]]
  verificar(positivos.every(([f, t]) => { const p = detectarPeticionLectura(f); return !!p && !p.ambigua && p.tipo === t }), `Detector: ${positivos.length} variantes claras (con su tipo explícito simple)`)
  const negativos = ['Léeme un cuento de dinosaurios.', 'Léeme el examen de fracciones.', 'Léelo y corrígelo.', 'Hazme un examen de fracciones con 10 reactivos.', 'Lee el capítulo 3', '¿Me lo lees más tarde?', 'Léeme la planeación de la semana pasada', 'Alto.']
  verificar(negativos.every((f) => detectarPeticionLectura(f) === null), 'Detector: solicitudes nuevas o por tema («Léeme un cuento de dinosaurios», «Léeme el examen de fracciones», «Léelo y corrígelo»…) NO se interceptan')
  verificar(['Dímelo con tu voz.', 'Quiero escucharte'].every((f) => detectarPeticionLectura(f)?.ambigua === true), 'Detector: «Dímelo con tu voz» y «Quiero escucharte» quedan marcadas como ambiguas')

  // ---------- Fuente del artefacto ----------
  const examen = msj('asistente', EXAMEN)
  const actividad = msj('asistente', ACTIVIDAD)
  const conversacion = [msj('usuario', '¿Cuántos alumnos tengo?'), msj('asistente', 'Tienes 28 alumnos en 4° A.')]
  const historial = [msj('usuario', 'Hazme un examen'), examen, msj('usuario', 'Y una actividad'), actividad, ...conversacion]
  const copia = JSON.stringify(historial)
  const ultimo = obtenerArtefactoParaLectura(historial)
  verificar(ultimo?.mensajeId === actividad.id && ultimo.tipo === 'actividad' && ultimo.texto === ACTIVIDAD, 'Fuente: el último artefacto (actividad); la conversación posterior no lo desplaza')
  verificar(obtenerArtefactoParaLectura(historial, 'examen')?.mensajeId === examen.id && obtenerArtefactoParaLectura(historial, 'examen')?.tipo === 'examen', 'Fuente: tipo explícito «examen» → el último examen')
  verificar(obtenerArtefactoParaLectura(historial, 'documento')?.mensajeId === actividad.id, 'Fuente: «el documento» es genérico → el último artefacto')
  verificar(obtenerArtefactoParaLectura(historial, 'planeacion') === null && obtenerArtefactoParaLectura(conversacion) === null && obtenerArtefactoParaLectura([]) === null, 'Fuente: sin artefacto (o sin uno del tipo pedido) → null')
  const borrador = msj('asistente', PLANEACION)
  verificar(obtenerArtefactoParaLectura([borrador])?.tipo === 'planeacion', 'Fuente: borrador de planeación')
  const conArchivo = msj('asistente', 'Documento generado correctamente.', { archivo: { nombre: 'p.docx', tipoDocumento: 'planeacion' } as never, contenidoDocumento: '📋 PLANEACIÓN DIDÁCTICA\nTema: Fracciones\nInicio: lluvia de ideas.' })
  const r = obtenerArtefactoParaLectura([conArchivo, ...conversacion])
  verificar(r?.mensajeId === conArchivo.id && r.texto.startsWith('📋 PLANEACIÓN') && r.tipo === 'planeacion', 'Fuente: archivo con contenidoDocumento → se lee el texto guardado, no «Documento generado correctamente.»')
  const soloArchivo = msj('asistente', 'Listo. Generé tu ficha en Word.', { archivo: { nombre: 'f.docx' } as never })
  verificar(obtenerArtefactoParaLectura([examen, soloArchivo])?.mensajeId === soloArchivo.id && obtenerArtefactoParaLectura([examen, soloArchivo])?.texto === '', 'Fuente: archivo antiguo sin texto guardado → se reconoce (texto vacío), no salta a otro')
  verificar(obtenerArtefactoParaLectura([msj('asistente', LISTA)])?.texto === LISTA, 'Fuente: material estructurado (10 problemas sin título) que modoLecturaVoz clasifica como breve')
  verificar(JSON.stringify(historial) === copia, 'Fuente: los mensajes quedan intactos')

  // ---------- Limpieza ----------
  const limpio = textoParaLecturaCompleta(EXAMEN)
  verificar(!/[\u{1F300}-\u{1FAFF}\u{2600}-\u{27BF}️]/u.test(limpio) && !/[─|_]/.test(limpio) && !limpio.includes('( )'), 'Limpieza: sin emoji, \\uFE0F, separadores, barras de tabla, subrayados ni casillas')
  verificar(!/Fecha/.test(limpio) && !/Nombre del alumno/.test(limpio), 'Limpieza: campos vacíos para llenar (Fecha: ____, Nombre del alumno:) no se leen')
  verificar(['Examen.', 'Tema: Suma de fracciones.', 'Propósito.', 'Que los alumnos sumen fracciones', 'Instrucciones.', '1. ¿Cuánto es 1/2 + 3/4?', 'a) 5/4.', 'b) 2/6.', '10. ¿Cuánto es 10/2 + 3/4?', 'Verdadero Falso.', 'Puntaje.', 'Reactivo: Total, Puntos: 10.', 'Cierre.', '¿Qué fue lo más difícil?'].every((t) => limpio.includes(t)), 'Limpieza: conserva título, tema, propósito, instrucciones, reactivos numerados, opciones, puntaje (tabla en frases) y cierre')
  verificar(!limpio.includes('cuartos exactos') && !limpio.includes('medios exactos') && limpio.endsWith(AVISO_CLAVE_EN_PANTALLA), 'Limpieza: la clave de respuestas NO se lee; al final: «La clave de respuestas está en pantalla.»')
  verificar(!textoParaLecturaCompleta(PLANEACION).includes('RESUMEN PARA GUARDAR') && !textoParaLecturaCompleta(ACTIVIDAD).includes(AVISO_CLAVE_EN_PANTALLA), 'Limpieza: sin el resumen interno de la planeación; sin aviso de clave si no hay clave')
  verificar(textoParaLeerEnVoz(EXAMEN) === 'Listo, te dejé el examen completo en pantalla.' && limpiarTextoParaVoz('**Hola** 📋') === 'Hola', 'Limpieza normal y aviso breve de siempre: sin cambios')

  // ---------- Segmentación ----------
  const segs = segmentarParaLectura(limpio)
  const espacios = (s: string) => s.replace(/\s+/g, ' ').trim()
  verificar(segs.length >= 3 && segs.every((s) => s.length <= SEGMENTO_MAXIMO) && segs.slice(0, -1).every((s) => s.length >= 200), `Segmentación: ${segs.length} segmentos de ${segs.map((s) => s.length).join('/')} caracteres (≤ ${SEGMENTO_MAXIMO})`)
  verificar(espacios(segs.join(' ')) === espacios(limpio), 'Segmentación: unir los segmentos devuelve todo el texto limpio')
  verificar(segs.every((s) => !/^[a-e]\)/.test(s)) && Array.from({ length: 10 }, (_, i) => i + 1).every((k) => segs.some((s) => s.includes(`${k}. ¿Cuánto es ${k}/2 + 3/4?`) && s.includes(`a) ${k + 4}/4.`) && s.includes('c) 1/8.'))), 'Segmentación: cada reactivo completo con sus opciones en el mismo segmento; fracciones intactas')
  const largo = 'Primera idea con el número 1 250 y la fracción 3/4. '.repeat(20).trim()
  const sl = segmentarParaLectura(largo)
  verificar(sl.length > 1 && sl.every((s) => s.length <= SEGMENTO_MAXIMO && s.endsWith('.')) && espacios(sl.join(' ')) === espacios(largo), 'Segmentación: un párrafo largo se corta en fin de oración, nunca dentro de un número o fracción')
  const sinPuntos = Array.from({ length: 90 }, (_, i) => `palabra${i} a) opcion${i}`).join(' ')
  const sp = segmentarParaLectura(sinPuntos)
  verificar(sp.length > 1 && sp.every((s) => s.length <= SEGMENTO_MAXIMO && !/\b[a-e]\)$/.test(s)) && espacios(sp.join(' ')) === espacios(sinPuntos), 'Segmentación: sin puntuación, el último recurso nunca separa «a)» de su contenido')

  // ---------- Motor ----------
  const originalFin = { ...CONFIG_FIN_TURNO }
  const COMPLETA = 30
  Object.assign(CONFIG_FIN_TURNO, { silencioFraseCompletaMs: COMPLETA, silencioFraseIncompletaMs: 60 })
  const nuevo = (mensajes: Mensaje[], opciones: { voiceDebug?: boolean } = {}) => {
    const motor = new MotorOpenAIRealtime()
    const m = motor as unknown as Record<string, unknown> & { manejarEventoServidor: (e: unknown) => void }
    const enviados: Enviado[] = []
    const eventos: Evento[] = []
    const alChat: string[] = []
    m.canal = { readyState: 'open', send: (s: string) => enviados.push(JSON.parse(s)), close: () => {} }
    m.voiceDebugActivo = !!opciones.voiceDebug
    motor.suscribir((e) => eventos.push(e as Evento))
    motor.establecerCanalDeTexto(async (t) => { alChat.push(t) })
    motor.establecerLectorArtefactos((tipo) => obtenerArtefactoParaLectura(mensajes, tipo))
    const srv = (type: string, extra: Record<string, unknown> = {}) => m.manejarEventoServidor({ type, ...extra })
    const decir = async (texto: string) => { srv('input_audio_buffer.speech_started'); srv('input_audio_buffer.speech_stopped'); srv('conversation.item.input_audio_transcription.completed', { transcript: texto }); await esperar(COMPLETA + 40) }
    const creates = () => enviados.filter((e) => e.type === 'response.create')
    const estados = () => eventos.filter((e) => e.tipo === 'estado-escucha').map((e) => e.estado)
    const textoDe = (c: Enviado) => c.response?.input?.[0]?.content?.[0]?.text ?? ''
    // El servidor «lee» el segmento k: created → transcript → done → started → stopped.
    const leer = (k: number, { parar = true } = {}) => {
      const id = `r${k}-${creates().length}`
      const c = creates().at(-1)!
      srv('response.created', { response: { id, metadata: c.response?.metadata } })
      srv('output_audio_buffer.started', { response_id: id })
      srv('response.output_audio_transcript.done', { response_id: id, transcript: textoDe(c).replace(`${MARCADOR_LECTURA_EXACTA}\n`, '') })
      srv('response.done', { response: { id, status: 'completed' } })
      if (parar) srv('output_audio_buffer.stopped', { response_id: id })
      return id
    }
    return { motor, m, enviados, eventos, alChat, srv, decir, creates, estados, textoDe, leer }
  }

  // 1. Flujo E2E: examen → «Léemelo» → lectura completa local.
  {
    const mensajes = [msj('usuario', 'Hazme un examen de fracciones con 10 reactivos.'), msj('asistente', EXAMEN)]
    const copiaM = JSON.stringify(mensajes)
    const v = nuevo(mensajes)
    await v.decir('Léemelo.')
    const esperados = segmentarParaLectura(textoParaLecturaCompleta(EXAMEN))
    const c0 = v.creates()[0]
    verificar(v.alChat.length === 0 && !v.estados().includes('pensando') && v.estados().at(-1) === 'hablando', '1a. «Léemelo»: 0 enviarMensaje (0 burbuja, 0 Nivel0, 0 /api/chat), 0 Pensando → Hablando')
    verificar(v.creates().length === 1 && c0.response?.conversation === 'none' && (c0.response?.instructions ?? '').includes('No resumas') && c0.response?.output_modalities?.[0] === 'audio' && v.textoDe(c0) === `${MARCADOR_LECTURA_EXACTA}\n${esperados[0]}` && c0.response?.metadata?.segmento === '0',
      '1b. Segmento 1: response.create fuera de la conversación (conversation:none), instrucciones de lector literal, [LEER_EXACTO] + texto exacto del segmento')
    verificar(!v.enviados.some((e) => e.type === 'conversation.item.create'), '1c. No se agrega nada a la conversación de Realtime')
    const id0 = `r0-1`
    v.srv('response.created', { response: { id: id0, metadata: c0.response?.metadata } })
    v.srv('output_audio_buffer.started', { response_id: id0 })
    v.srv('response.done', { response: { id: id0, status: 'completed' } })
    const trasDone = v.creates().length
    v.srv('output_audio_buffer.stopped', { response_id: id0 })
    verificar(trasDone === 1 && v.creates().length === 2 && v.textoDe(v.creates()[1]).endsWith(esperados[1]), '1d. response.done NO es fin audible: el segmento 2 se pide solo tras output_audio_buffer.stopped del 1')
    for (let k = 1; k < esperados.length; k++) v.leer(k)
    const tras = v.estados().slice(v.estados().indexOf('hablando'))
    verificar(v.creates().length === esperados.length && v.creates().every((c, i) => v.textoDe(c).endsWith(esperados[i]) && c.response?.conversation === 'none'), `1e. ${esperados.length} segmentos → ${v.creates().length} response.create, en orden y completos`)
    verificar(tras.join(',') === 'hablando,escuchando', '1f. Hablando sostenido durante todos los segmentos (sin Te escucho intermedio); Te escucho solo tras el stopped del último')
    verificar(JSON.stringify(mensajes) === copiaM && v.alChat.length === 0, '1g. Artefacto intacto y 0 envíos al Chat durante toda la lectura')
    v.srv('output_audio_buffer.stopped', { response_id: 'r-tardio' })
    verificar(v.creates().length === esperados.length && v.estados().at(-1) === 'escuchando', '1h. Eventos sueltos después del final no reabren la lectura')
  }

  // 2. stopped antes que done: avanza cuando ambos llegaron.
  {
    const v = nuevo([msj('asistente', EXAMEN)])
    await v.decir('Léeme el examen.')
    const c = v.creates()[0]
    v.srv('response.created', { response: { id: 'a1', metadata: c.response?.metadata } })
    v.srv('output_audio_buffer.started', { response_id: 'a1' })
    v.srv('output_audio_buffer.stopped', { response_id: 'a1' })
    const antes = v.creates().length
    v.srv('response.done', { response: { id: 'a1', status: 'completed' } })
    verificar(antes === 1 && v.creates().length === 2, '2. Si stopped llega antes que done, el siguiente se pide al completarse ambos (nunca dos respuestas a la vez)')
  }

  // 3. Alto a mitad de la lectura.
  {
    const ex = msj('asistente', EXAMEN)
    const v = nuevo([ex])
    await v.decir('Léemelo.')
    v.leer(0)
    const c1 = v.creates()[1]
    v.srv('response.created', { response: { id: 'b1', metadata: c1.response?.metadata } })
    v.srv('output_audio_buffer.started', { response_id: 'b1' })
    v.srv('input_audio_buffer.speech_started')        // «Alto» empieza a sonar
    const cancel = v.enviados.find((e) => e.type === 'response.cancel' && e.response_id === 'b1')
    const clear = v.enviados.find((e) => e.type === 'output_audio_buffer.clear')
    const estadoAlHablar = v.estados().at(-1)
    v.srv('response.done', { response: { id: 'b1', status: 'cancelled' } })
    v.srv('output_audio_buffer.cleared', { response_id: 'b1' })
    v.srv('error', { error: { code: 'x', message: 'nada que limpiar', event_id: clear?.event_id } })
    v.srv('input_audio_buffer.speech_stopped')
    v.srv('conversation.item.input_audio_transcription.completed', { transcript: 'Alto.' })
    await esperar(COMPLETA + 40)
    verificar(!!cancel && !!clear && estadoAlHablar === 'escuchando', '3a. Alto: corta de inmediato (response.cancel del segmento + output_audio_buffer.clear) → Te escucho')
    verificar(v.creates().length === 2 && v.alChat.length === 0 && v.estados().at(-1) === 'escuchando' && !v.eventos.some((e) => e.tipo === 'error'), '3b. No se pide el siguiente segmento, 0 Chat, 0 burbuja, sin error visible por el cancel/clear tardío')
    const pos = (v.m as unknown as { posicionLecturaInterrumpida: { mensajeId: string; indice: number } | null }).posicionLecturaInterrumpida
    verificar(pos?.mensajeId === ex.id && pos.indice === 1, `3c. Posición conservada internamente para V2 (mensaje ${pos?.mensajeId}, segmento ${pos ? pos.indice + 1 : '-'})`)
    await v.decir('Léemelo.')
    const reinicio = v.creates()[2]
    verificar(v.creates().length === 3 && reinicio.response?.metadata?.segmento === '0' && v.textoDe(reinicio).endsWith(segmentarParaLectura(textoParaLecturaCompleta(EXAMEN))[0]) && v.alChat.length === 0, '3d. Un nuevo «Léemelo» empieza desde el principio (sin Sigue en V1)')
    v.leer(0, { parar: false })
    v.srv('input_audio_buffer.speech_started')
    v.srv('input_audio_buffer.speech_stopped')
    v.srv('conversation.item.input_audio_transcription.completed', { transcript: '¿Cuántos alumnos reprobaron?' })
    await esperar(COMPLETA + 40)
    verificar(v.alChat.length === 1 && v.alChat[0] === '¿Cuántos alumnos reprobaron?' && v.creates().length === 3, '3e. Otra instrucción después de cortar → turno normal al Chat; la lectura no sigue')
  }

  // 4. Cortada antes de conocer su response_id: se cancela al crearse.
  {
    const v = nuevo([msj('asistente', EXAMEN)])
    await v.decir('Léemelo.')
    const meta = v.creates()[0].response?.metadata
    v.srv('input_audio_buffer.speech_started')
    v.srv('response.created', { response: { id: 'tarde', metadata: meta } })
    v.srv('output_audio_buffer.started', { response_id: 'tarde' })
    verificar(v.enviados.some((e) => e.type === 'response.cancel' && e.response_id === 'tarde') && v.estados().at(-1) === 'escuchando', '4. Alto antes de que nazca la respuesta del segmento: esa respuesta se cancela al crearse y no cambia el estado')
  }

  // 5. cleared del servidor → no avanzar.
  {
    const v = nuevo([msj('asistente', EXAMEN)])
    await v.decir('Léemelo.')
    const c = v.creates()[0]
    v.srv('response.created', { response: { id: 'c1', metadata: c.response?.metadata } })
    v.srv('output_audio_buffer.started', { response_id: 'c1' })
    v.srv('response.done', { response: { id: 'c1', status: 'completed' } })
    v.srv('output_audio_buffer.cleared', { response_id: 'c1' })
    verificar(v.creates().length === 1 && v.estados().at(-1) === 'escuchando', '5. output_audio_buffer.cleared → lectura interrumpida, no se lanza el siguiente segmento, Te escucho')
  }

  // 6. Vigilancia: sin audio → salida segura.
  {
    const original = CONFIG_LECTURA.sinAudioMs
    CONFIG_LECTURA.sinAudioMs = 50
    const v = nuevo([msj('asistente', EXAMEN)])
    await v.decir('Léemelo.')
    v.srv('response.created', { response: { id: 'w1', metadata: v.creates()[0].response?.metadata } })
    await esperar(90)
    v.srv('output_audio_buffer.started', { response_id: 'w1' })
    v.srv('response.done', { response: { id: 'w1', status: 'completed' } })
    v.srv('output_audio_buffer.stopped', { response_id: 'w1' })
    CONFIG_LECTURA.sinAudioMs = original
    verificar(v.estados().at(-1) === 'escuchando' && v.eventos.some((e) => e.tipo === 'aviso-voz' && e.texto === AVISO_LECTURA_FALLIDA) && v.creates().length === 1 && v.enviados.some((e) => e.type === 'response.cancel' && e.response_id === 'w1'),
      '6. Vigilancia: un segmento sin output_audio_buffer.started a tiempo cancela la lectura, vuelve a Te escucho con aviso breve; los eventos tardíos no la reanudan')
  }

  // 7. Segmento rechazado por el servidor.
  {
    const v = nuevo([msj('asistente', EXAMEN)])
    await v.decir('Léemelo.')
    v.srv('error', { error: { code: 'invalid_value', message: 'rechazado', event_id: v.creates()[0].event_id } })
    verificar(v.estados().at(-1) === 'escuchando' && v.eventos.some((e) => e.tipo === 'aviso-voz') && !v.eventos.some((e) => e.tipo === 'error' && e.texto === MENSAJE_ERROR_VOZ), '7. Segmento rechazado: termina la lectura con aviso breve (no el error genérico de la voz)')
  }

  // 8. Sin artefacto, solo archivo y frases ambiguas.
  {
    const v = nuevo([msj('asistente', 'Tienes 28 alumnos.')])
    await v.decir('Léemelo.')
    verificar(v.alChat.length === 0 && v.creates().length === 1 && v.textoDe(v.creates()[0]).endsWith('No tengo un contenido en pantalla para leer.') && !v.estados().includes('pensando'), '8a. Sin artefacto: aviso local fijo en voz, 0 Chat, 0 IA de texto')
    const w = nuevo([msj('asistente', ACTIVIDAD)])
    await w.decir('Léeme el examen.')
    verificar(w.alChat.length === 0 && w.textoDe(w.creates()[0]).endsWith('No tengo un examen en pantalla para leer.'), '8b. Tipo explícito sin artefacto de ese tipo: aviso local («No tengo un examen…»)')
    const x = nuevo([msj('asistente', 'Listo. Generé tu ficha en Word.', { archivo: { nombre: 'f.docx' } as never })])
    await x.decir('Léemelo.')
    verificar(x.alChat.length === 0 && x.textoDe(x.creates()[0]).endsWith(AVISO_SOLO_ARCHIVO), '8c. Archivo sin texto guardado: aviso local, nada inventado')
    const y = nuevo([msj('asistente', 'Tienes 28 alumnos.')])
    await y.decir('Dímelo con tu voz.')
    verificar(y.alChat.length === 1 && y.creates().length === 0, '8d. Ambigua sin artefacto («Dímelo con tu voz») → sigue al Chat como hoy')
    const z = nuevo([msj('asistente', EXAMEN)])
    await z.decir('Dímelo con tu voz.')
    verificar(z.alChat.length === 0 && z.creates().length === 1 && z.creates()[0].response?.conversation === 'none', '8e. Ambigua con artefacto → lectura local')
    const q = nuevo([msj('asistente', EXAMEN)])
    await q.decir('Léeme un cuento de dinosaurios.')
    verificar(q.alChat.length === 1 && q.creates().length === 0 && q.estados().includes('pensando'), '8f. «Léeme un cuento de dinosaurios» → Chat (Pensando), sin lectura local')
  }

  // 9. Fidelidad: solo con voiceDebug.
  {
    const v = nuevo([msj('asistente', EXAMEN)], { voiceDebug: true })
    await v.decir('Léemelo.')
    const id = v.leer(0)
    const f = v.eventos.find((e) => e.tipo === 'debug-paso' && e.paso === 'lectura-fidelidad')
    const w = nuevo([msj('asistente', EXAMEN)])
    await w.decir('Léemelo.')
    w.leer(0)
    verificar(!!f && f.detalle!.includes(`response_id=${id}`) && f.detalle!.includes('segmento 1/') && f.detalle!.includes('coincide=true') && f.detalle!.includes('ENVIADO: ') && f.detalle!.includes('DICHO: ') && !w.eventos.some((e) => e.paso === 'lectura-fidelidad'),
      '9. Fidelidad: con voiceDebug compara enviado vs. dicho por segmento (número, response_id); sin voiceDebug no se registra')
  }

  // 10. Una respuesta del Chat que llega durante la lectura NO la interrumpe
  // ni se lee al terminar («Léemelo» tiene prioridad; queda en el Chat).
  {
    const v = nuevo([msj('asistente', EXAMEN)])
    await v.decir('Léemelo.')
    v.leer(0, { parar: false })
    v.motor.reproducirRespuestaEnVoz('Tienes 28 alumnos.')
    v.srv('output_audio_buffer.stopped', { response_id: 'r0-1' })
    const siguio = v.creates().length === 2 && v.creates()[1].response?.conversation === 'none'
    const total = (v.m as unknown as { lectura: { segmentos: string[] } }).lectura.segmentos.length
    for (let k = 1; k < total; k++) v.leer(k)
    verificar(siguio && v.enviados.filter((e) => e.type === 'conversation.item.create').length === 0 && v.estados().at(-1) === 'escuchando',
      '10. Una respuesta del Chat durante «Léemelo» no corta la lectura ni se lee después')
  }

  // 11. Alcance: VAD, tiempos y servidor intactos.
  const fs = await import('node:fs')
  const token = fs.readFileSync('app/api/realtime-token/route.ts', 'utf-8')
  verificar(originalFin.silencioFraseCompletaMs === 1200 && originalFin.silencioFraseIncompletaMs === 3500 && token.includes("turn_detection: { type: 'semantic_vad', eagerness: 'low', interrupt_response: true, create_response: false }"), '11. VAD, eagerness, interrupt_response y 1200/3500 ms sin cambios')

  Object.assign(CONFIG_FIN_TURNO, originalFin)
  console.log(`\n${total - fallos}/${total} verificaciones correctas`)
  process.exit(fallos ? 1 : 0)
})()
