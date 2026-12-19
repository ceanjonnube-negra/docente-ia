// Telemetría acústica de voz — sin red, sin WebRTC y sin IA. Instancia el
// MotorOpenAIRealtime real con un DataChannel y un getStats() simulados.
// Fase 2: la medición es siempre activa y SOLO decide la aceptación de
// intervenciones breves (lib/asistente/aceptacionVoz.ts). Comprueba las
// métricas por segmento y que ?voiceDebug=1 solo cambia lo que se registra:
// mismos envíos al Chat, mismos estados y mismos eventos al servidor con y
// sin él, aunque la energía sea 0 o getStats() falle (sin evidencia, se acepta).
//   npx tsx scripts/verificar-telemetria-acustica-voz.ts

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
type Stat = Record<string, unknown>

const fuente = (o: Partial<{ audioLevel: number; totalAudioEnergy: number; totalSamplesDuration: number }>): Stat[] => [
  { type: 'media-source', kind: 'audio', id: 'ms1', ...o },
  { type: 'outbound-rtp', kind: 'audio', id: 'o1' },
  { type: 'inbound-rtp', kind: 'audio', id: 'i1', audioLevel: 0.2 },
]

;(async () => {
  const { MotorOpenAIRealtime } = await import('../lib/asistente/motores/motorOpenAIRealtime')
  const { CONFIG_FIN_TURNO } = await import('../lib/asistente/deteccionFinTurno')
  const T = await import('../lib/asistente/telemetriaAcustica')
  const original = { ...CONFIG_FIN_TURNO }
  const COMPLETA = 40, INCOMPLETA = 90
  Object.assign(CONFIG_FIN_TURNO, { silencioFraseCompletaMs: COMPLETA, silencioFraseIncompletaMs: INCOMPLETA })

  // stats: cola de reportes (el último se repite); 'lanza' hace fallar getStats().
  const nuevo = (debug: boolean, stats: Stat[][] | 'lanza' = [fuente({ audioLevel: 0, totalAudioEnergy: 0, totalSamplesDuration: 0 })]) => {
    const motor = new MotorOpenAIRealtime()
    const m = motor as unknown as Record<string, unknown> & { manejarEventoServidor: (e: unknown) => void }
    const enviados: Record<string, unknown>[] = []
    const eventos: Evento[] = []
    const alChat: string[] = []
    let llamadasStats = 0
    m.voiceDebugActivo = debug
    m.canal = { readyState: 'open', send: (s: string) => enviados.push(JSON.parse(s)), close: () => {} }
    m.pc = {
      connectionState: 'connected',
      getStats: async () => {
        llamadasStats++
        if (stats === 'lanza') throw new Error('stats rotas')
        const r = stats.length > 1 ? stats.shift()! : stats[0]
        return new Map(r.map((s, i) => [String(i), s]))
      },
    }
    motor.suscribir((e) => eventos.push(e as Evento))
    motor.establecerCanalDeTexto(async (t) => { alChat.push(t) })
    motor.establecerInterruptorTexto(() => {})
    motor.establecerLectorArtefactos(() => ({ mensajeId: 'm1', tipo: 'examen', texto: 'EXAMEN DE FRACCIONES\n1. ¿Cuánto es 1/2 + 1/4?\na) 3/4\nb) 2/6\n2. Escribe una fracción equivalente a 2/3.\n3. Ordena de menor a mayor: 1/3, 1/2, 1/6.' }))
    const srv = (type: string, extra: Record<string, unknown> = {}) => m.manejarEventoServidor({ type, ...extra })
    const lineas = () => eventos.filter((e) => e.tipo === 'debug-paso' && e.paso === 'turno-evidencia-acustica').map((e) => e.detalle ?? '')
    // Comportamiento observable sin el diagnóstico: lo que debe ser idéntico.
    const conducta = () => JSON.stringify({
      alChat,
      eventos: eventos.filter((e) => e.tipo !== 'debug-paso').map((e) => ({ ...e })),
      enviados,
    })
    return { motor, m, srv, enviados, eventos, alChat, lineas, conducta, llamadasStats: () => llamadasStats }
  }

  type V = ReturnType<typeof nuevo>
  const segmento = async (v: V, texto: string, item = 'item_1', inicioMs = 1000, finMs = 1800) => {
    v.srv('input_audio_buffer.speech_started', { item_id: item, audio_start_ms: inicioMs })
    await esperar(2)
    v.srv('input_audio_buffer.speech_stopped', { item_id: item, audio_end_ms: finMs })
    await esperar(2)
    v.srv('conversation.item.input_audio_transcription.completed', { item_id: item, transcript: texto })
    await esperar(COMPLETA + 40)
  }

  // Escenarios guionizados: se corren con y sin telemetría y se compara la conducta.
  const escenarios: Record<string, (v: V) => Promise<void>> = {
    'frase corta «Sí.»': async (v) => { await segmento(v, 'Sí.') },
    'frase normal': async (v) => { await segmento(v, '¿Qué grupo tengo activo?') },
    '«Alto» durante una respuesta': async (v) => {
      v.motor.reproducirRespuestaEnVoz('Tienes activo el grupo 3° A.')
      v.srv('response.created', { response: { id: 'r1' } })
      v.srv('input_audio_buffer.speech_started', { item_id: 'a1', audio_start_ms: 10 })
      v.srv('response.done', { response: { id: 'r1', status: 'cancelled' } })
      v.srv('input_audio_buffer.speech_stopped', { item_id: 'a1', audio_end_ms: 400 })
      v.srv('conversation.item.input_audio_transcription.completed', { item_id: 'a1', transcript: '¡Alto!' })
      await esperar(COMPLETA + 60)
    },
    'Léemelo + Alto': async (v) => {
      await segmento(v, 'Léemelo.', 'l1')
      const c = v.enviados.find((e) => e.type === 'response.create') as { response?: { metadata?: Record<string, unknown> } } | undefined
      v.srv('response.created', { response: { id: 'lr1', metadata: c?.response?.metadata } })
      v.srv('response.done', { response: { id: 'lr1', status: 'completed' } })   // generado; sigue sonando
      v.srv('output_audio_buffer.started', { response_id: 'lr1' })
      await segmento(v, 'Alto.', 'l2')
    },
    'fragmentación (retoma antes de la transcripción)': async (v) => {
      v.srv('input_audio_buffer.speech_started', { item_id: 'f1', audio_start_ms: 0 })
      v.srv('input_audio_buffer.speech_stopped', { item_id: 'f1', audio_end_ms: 900 })
      v.srv('input_audio_buffer.speech_started', { item_id: 'f2', audio_start_ms: 1200 })
      v.srv('conversation.item.input_audio_transcription.completed', { item_id: 'f1', transcript: 'Hazme una actividad.' })
      await esperar(COMPLETA + 60)
      v.srv('input_audio_buffer.speech_stopped', { item_id: 'f2', audio_end_ms: 2500 })
      v.srv('conversation.item.input_audio_transcription.completed', { item_id: 'f2', transcript: 'de fracciones.' })
      await esperar(COMPLETA + 60)
    },
    'transcripción vacía y fallida': async (v) => {
      v.srv('input_audio_buffer.speech_started', { item_id: 'v1' })
      v.srv('input_audio_buffer.speech_stopped', { item_id: 'v1' })
      v.srv('conversation.item.input_audio_transcription.completed', { item_id: 'v1', transcript: '' })
      v.srv('input_audio_buffer.speech_started', { item_id: 'v2' })
      v.srv('input_audio_buffer.speech_stopped', { item_id: 'v2' })
      v.srv('conversation.item.input_audio_transcription.failed', { item_id: 'v2', error: { message: 'x' } })
      await esperar(COMPLETA + 60)
    },
  }

  // A. media-source completo: deltas, RMS, fondo y señal/fondo.
  {
    const v = nuevo(true, [
      fuente({ audioLevel: 0.02, totalAudioEnergy: 0.9, totalSamplesDuration: 9 }),       // fondo 1
      fuente({ audioLevel: 0.02, totalAudioEnergy: 0.9004, totalSamplesDuration: 10 }),   // fondo 2
      fuente({ audioLevel: 0.05, totalAudioEnergy: 1.0, totalSamplesDuration: 10.2 }),    // speech_started
      fuente({ audioLevel: 0.3, totalAudioEnergy: 1.5, totalSamplesDuration: 11.2 }),     // speech_stopped
    ])
    await v.motor.nivelesAudio(); await v.motor.nivelesAudio()
    await segmento(v, '¡Gracias!', 'item_A', 1000, 1800)
    const l = v.lineas()[0] ?? ''
    verificar(v.lineas().length === 1, 'A1. Una línea turno-evidencia-acustica por segmento')
    verificar(l.includes('item=item_A') && l.includes('texto="¡Gracias!"') && /turno=t\w+/.test(l), 'A2. Incluye turnId, item_id y el texto final')
    verificar(l.includes('duración VAD=800ms') && l.includes('duración muestras=1.000s (speech_started→speech_stopped)'), 'A3. Duración VAD (audio_end_ms − audio_start_ms) y Δ totalSamplesDuration')
    verificar(l.includes('energía=0.500000') && l.includes(`rms=${Math.sqrt(0.5).toFixed(4)}`), 'A4. Energía = Δ totalAudioEnergy; rms = √(ΔE/ΔT)')
    verificar(l.includes('audioLevel inicio=0.0500 fin=0.3000'), 'A5. audioLevel inicial y final')
    verificar(l.includes('fondo rms=0.0200') && l.includes('fondo audioLevel=0.0200') && l.includes(`señal/fondo=${(Math.sqrt(0.5) / 0.02).toFixed(2)}×`), 'A6. Fondo (√(ΔE/ΔT) de intervalos en silencio) y señal/fondo = rms/fondo')
    verificar(l.includes('contexto: Te escucho') && l.includes('fin de lectura hace no_disponible') && l.includes('Alto hace no_disponible'), 'A7. Contexto del segmento')
    verificar(l.includes('campos inicio: audioLevel=sí totalAudioEnergy=sí totalSamplesDuration=sí'), 'A8. Disponibilidad de campos registrada')
    verificar(v.alChat.length === 1 && v.alChat[0] === '¡Gracias!', 'A9. El turno sale igual que hoy (la telemetría no filtra)')
  }

  // B / C. Campos parciales.
  {
    const v = nuevo(true, [fuente({ audioLevel: 0.1, totalSamplesDuration: 3 }), fuente({ audioLevel: 0.2, totalSamplesDuration: 4 })])
    await segmento(v, 'No.')
    const l = v.lineas()[0] ?? ''
    verificar(l.includes('energía=no_disponible') && l.includes('rms=no_disponible') && l.includes('totalAudioEnergy=no') && l.includes('duración muestras=1.000s'), 'B1. Sin totalAudioEnergy: energía/rms no_disponible, lo demás sí')
    verificar(v.alChat.length === 1 && v.alChat[0] === 'No.', 'B2. Sin totalAudioEnergy: turno normal')
  }
  {
    const v = nuevo(true, [fuente({ audioLevel: 0.1, totalAudioEnergy: 1 }), fuente({ audioLevel: 0.2, totalAudioEnergy: 2 })])
    await segmento(v, 'Ok.')
    const l = v.lineas()[0] ?? ''
    verificar(l.includes('duración muestras=no_disponible') && l.includes('energía=1.000000') && l.includes('rms=no_disponible') && l.includes('totalSamplesDuration=no'), 'C1. Sin totalSamplesDuration: sin RMS (no se inventa), energía sí')
    verificar(v.alChat.length === 1 && v.alChat[0] === 'Ok.', 'C2. Sin totalSamplesDuration: turno normal')
  }

  // D. Sin media-source.
  {
    const v = nuevo(true, [[{ type: 'outbound-rtp', kind: 'audio' }, { type: 'inbound-rtp', kind: 'audio', audioLevel: 0.1 }]])
    await v.motor.nivelesAudio(); await v.motor.nivelesAudio()
    await segmento(v, 'Sí.')
    const l = v.lineas()[0] ?? ''
    verificar(l.includes('media-source no_disponible (tipos: inbound-rtp,outbound-rtp)') && l.includes('rms=no_disponible') && l.includes('fondo rms=no_disponible') && l.includes('señal/fondo=no_disponible'), 'D1. Sin media-source: no_disponible y qué tipos sí existen')
    verificar(v.alChat.length === 1 && v.alChat[0] === 'Sí.', 'D2. Sin media-source: turno normal')
  }

  // E. getStats() lanza.
  {
    const v = nuevo(true, 'lanza')
    await segmento(v, 'Gracias.')
    const l = v.lineas()[0] ?? ''
    verificar(l.includes('getStats falló: stats rotas') && v.alChat.length === 1 && v.alChat[0] === 'Gracias.', 'E. getStats() lanza: se registra y el turno no se rompe')
  }

  // Energía 0 absoluta: se registra y NO se descarta.
  {
    const v = nuevo(true, [fuente({ audioLevel: 0, totalAudioEnergy: 0, totalSamplesDuration: 1 }), fuente({ audioLevel: 0, totalAudioEnergy: 0, totalSamplesDuration: 4 })])
    await segmento(v, '¡Gracias!')
    const l = v.lineas()[0] ?? ''
    verificar(l.includes('energía=0.000000') && l.includes('rms=0.0000') && v.alChat.length === 1 && v.alChat[0] === '¡Gracias!', 'Energía 0: registrada y el turno sale igual (fase observacional)')
  }

  // F/G/H/I. Paridad exacta: misma conducta con y sin telemetría, incluso con energía 0 o getStats roto.
  for (const [nombre, correr] of Object.entries(escenarios)) {
    const base = nuevo(false)
    await correr(base)
    const conStats = nuevo(true, [fuente({ audioLevel: 0, totalAudioEnergy: 0, totalSamplesDuration: 0 })])
    await correr(conStats)
    const roto = nuevo(true, 'lanza')
    await correr(roto)
    verificar(base.conducta() === conStats.conducta() && base.conducta() === roto.conducta(),
      `Paridad «${nombre}»: Chat, estados y eventos al servidor idénticos con/sin voiceDebug (energía 0 o getStats roto: sin evidencia, se acepta)`)
  }

  // F. Frase corta: además de la paridad, se registra.
  {
    const v = nuevo(true)
    await escenarios['frase corta «Sí.»'](v)
    verificar(v.alChat.length === 1 && v.alChat[0] === 'Sí.' && v.lineas().length === 1, 'F. «Sí.»: telemetría registrada y turno idéntico')
  }

  // G. «Alto»: comportamiento actual + contexto Hablando, y el siguiente segmento ve «Alto hace …».
  {
    const v = nuevo(true)
    await escenarios['«Alto» durante una respuesta'](v)
    verificar(v.alChat.length === 0 && v.eventos.filter((e) => e.tipo === 'estado-escucha').at(-1)?.estado === 'escuchando', 'G1. «¡Alto!»: sin envío al Chat, vuelve a Te escucho')
    verificar((v.lineas()[0] ?? '').includes('contexto: Hablando'), 'G2. El segmento de «Alto» queda marcado como ocurrido durante Hablando')
    await segmento(v, '¡Gracias!', 'g2')
    verificar(/Alto hace \d+ms/.test(v.lineas()[1] ?? '') && v.alChat.length === 1, 'G3. El segmento siguiente registra el tiempo desde Alto (y sale como hoy)')
  }

  // H. Léemelo + Alto: lectura y parada intactas; contexto durante y después de la lectura.
  {
    const v = nuevo(true)
    await escenarios['Léemelo + Alto'](v)
    const creates = v.enviados.filter((e) => e.type === 'response.create').length
    verificar(creates === 1 && v.alChat.length === 0 && v.enviados.some((e) => e.type === 'output_audio_buffer.clear'), 'H1. Léemelo lee localmente y Alto corta (clear), sin Chat')
    verificar((v.lineas()[1] ?? '').includes('contexto: Hablando (Léemelo)'), 'H2. El segmento de Alto queda marcado como ocurrido durante la lectura')
    await segmento(v, '¡Gracias!', 'h3')
    const l = v.lineas()[2] ?? ''
    verificar(/fin de lectura hace \d+ms/.test(l) && /Alto hace \d+ms/.test(l) && l.includes('contexto: Te escucho'), 'H3. Segmento posterior: tiempo desde fin de lectura y desde Alto')
  }

  // I. Fragmentación: métricas por item_id aunque los segmentos se solapen.
  {
    const v = nuevo(true)
    await escenarios['fragmentación (retoma antes de la transcripción)'](v)
    const ls = v.lineas()
    verificar(v.alChat.length === 1 && v.alChat[0] === 'Hazme una actividad. de fracciones.' && ls.length === 2 && ls[0].includes('item=f1') && ls[0].includes('duración VAD=900ms') && ls[1].includes('item=f2') && ls[1].includes('duración VAD=1300ms'),
      'I. Fragmentación: un solo turno unido y una línea por segmento, emparejada por item_id')
  }

  // Ruido de fondo: solo intervalos consecutivos en silencio.
  {
    const s0 = T.leerMuestraMicrofono(new Map([['a', { type: 'media-source', kind: 'audio', audioLevel: 0.01, totalAudioEnergy: 0, totalSamplesDuration: 0 }]]), 0)
    const s1 = { ...s0, ms: 100, totalAudioEnergy: 0.0001, totalSamplesDuration: 0.1 }
    const reiniciado = { ...s0, ms: 200, totalAudioEnergy: 0, totalSamplesDuration: 0 }
    let f = T.acumularFondo(T.fondoVacio(), null, s0)
    f = T.acumularFondo(f, s0, s1)
    const r = T.resumirFondo(f)
    verificar(r.rms !== null && Math.abs(r.rms - Math.sqrt(0.0001 / 0.1)) < 1e-9 && Math.abs(r.segundos - 0.1) < 1e-9, 'Fondo: √(ΣΔE/ΣΔT) sobre intervalos en silencio')
    const f2 = T.acumularFondo(f, s1, reiniciado)
    verificar(f2.energia === f.energia && f2.duracion === f.duracion, 'Fondo: un contador reiniciado no se cuenta')
    const v = nuevo(true, [fuente({ audioLevel: 0.5, totalAudioEnergy: 1, totalSamplesDuration: 1 }), fuente({ audioLevel: 0.5, totalAudioEnergy: 2, totalSamplesDuration: 2 })])
    v.motor.reproducirRespuestaEnVoz('Hola.')
    v.srv('response.created', { response: { id: 'r9' } })
    await v.motor.nivelesAudio(); await v.motor.nivelesAudio()
    verificar(T.resumirFondo((v.m as unknown as { fondoAcustico: Parameters<typeof T.resumirFondo>[0] }).fondoAcustico).rms === null, 'Fondo: durante Hablando no se mide (no contamina con la voz del asistente)')
  }

  // J. Las métricas acústicas solo alimentan la aceptación de intervenciones.
  {
    const fs = await import('node:fs')
    const src = fs.readFileSync('lib/asistente/motores/motorOpenAIRealtime.ts', 'utf-8')
    const ini = src.indexOf('// --- Telemetría acústica (siempre; decide solo la aceptación de breves) ---')
    const fin = src.indexOf('// Una sola conexión WebRTC completa')
    const fuera = src.slice(0, ini) + src.slice(fin)
    const ids = /segmentosAcusticos|fondoAcustico|muestraFondoPrevia|generacionSegmentoAcustico|SegmentoAcustico|contextoAcustico|finLecturaMs|ultimaParadaMs|silencioAlPedir|muestraMicrofono|metricas|rms\b/
    const usos = fuera.split('\n').filter((l) => ids.test(l)).map((l) => l.trim())
    const permitidas = [
      /^import /,
      /^type SegmentoAcustico = \{$/,
      /^private (segmentosAcusticos|generacionSegmentoAcustico|fondoAcustico|muestraFondoPrevia|finLecturaMs|ultimaParadaMs)\b.* = /,
      /^this\.(segmentosAcusticos\.clear\(\)|fondoAcustico = fondoVacio\(\)|muestraFondoPrevia = null|finLecturaMs = (null|Date\.now\(\))|ultimaParadaMs = (null|Date\.now\(\)))$/,
      /^const contextoAcustico = this\.contextoSegmentoAcustico\(\)$/,
      /^this\.iniciarSegmentoAcustico\(evento, contextoAcustico\)$/,
      /^const silencioAlPedir = this\.enSilencioParaFondo\(\)$/,
      /^const generacion = this\.generacionSegmentoAcustico$/,
      /^this\.marcarFinSegmentoAcustico\(evento\)$/,
      /^this\.medirFondoAcustico\(stats, silencioAlPedir && generacion === this\.generacionSegmentoAcustico\)$/,
      // Única decisión: la evidencia del turno va a la aceptación de breves
      // y las frases aceptadas actualizan la voz habitual del docente.
      /^this\.evidenciaTurno\.push\(this\.cerrarSegmentoAcustico\(evento, .*\)\)$/,
      /^void this\.cerrarSegmentoAcustico\(evento, .*\)$/,
      /^const rms = todas\.filter\(.*\)$/,
      /^if \(rms\.length\) this\.historialVoz = actualizarReferenciaVoz\(this\.historialVoz, Math\.max\(\.\.\.rms\)\)$/,
    ]
    const sospechosas = usos.filter((l) => !permitidas.some((p) => p.test(l)))
    verificar(sospechosas.length === 0, `J1. Fuera del bloque de telemetría, las métricas solo alimentan la aceptación de intervenciones y la voz habitual${sospechosas.length ? ` — revisar: ${sospechosas.join(' | ')}` : ''}`)
    const bloque = src.slice(ini, fin)
    verificar(!/enviarComoMensaje|finalizarTurno|programarEvaluacionFinTurno|transcripcionUsuarioAcumulada\s*=|emitir\(\{ tipo: 'estado|enviarEventoCliente|cortarLectura|interrumpirTexto/.test(bloque), 'J2. El bloque de telemetría no envía, no cierra turnos, no cambia estados ni toca la lectura')
    const llamadas = (src.match(/this\.(marcarFinSegmentoAcustico|cerrarSegmentoAcustico)\(/g) ?? []).length
    const canalizadas = (src.match(/(this\.evidenciaTurno\.push\(|void |^\s*)this\.(marcarFinSegmentoAcustico|cerrarSegmentoAcustico)\(/gm) ?? []).length
    verificar(llamadas === canalizadas && llamadas === 3, 'J3. Toda llamada de telemetría en eventos del servidor solo alimenta la evidencia del turno (o se descarta)')
    const importadores = ['lib', 'components', 'app'].flatMap((d) => fs.readdirSync(d, { recursive: true, withFileTypes: false }) as string[]).filter((f) => /\.(ts|tsx)$/.test(f))
    const conImport = importadores.filter((f) => !f.endsWith('telemetriaAcustica.ts')).filter((f) => ['lib', 'components', 'app'].some((d) => { try { return fs.readFileSync(`${d}/${f}`, 'utf-8').includes('telemetriaAcustica') } catch { return false } }))
    verificar(conImport.length === 2 && conImport.some((f) => f.endsWith('motorOpenAIRealtime.ts')) && conImport.some((f) => f.endsWith('aceptacionVoz.ts')), `J4. telemetriaAcustica solo la usan el motor y la aceptación de intervenciones (${conImport.join(', ')})`)
    verificar(original.silencioFraseCompletaMs === 1200 && original.silencioFraseIncompletaMs === 3500, 'J5. Esperas de fin de turno intactas (1200/3500 ms)')
  }

  Object.assign(CONFIG_FIN_TURNO, original)
  console.log(`\n${total - fallos}/${total} verificaciones correctas`)
  process.exit(fallos ? 1 : 0)
})()
