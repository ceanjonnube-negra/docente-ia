// Consolidación robusta de transcripciones por segmento (item_id) — sin
// red, sin WebRTC y sin IA. MotorOpenAIRealtime real con un DataChannel
// simulado: deltas intercalados, finales fuera de orden, duplicados,
// eventos tardíos de turnos cerrados y frases fragmentadas. Las esperas
// de CONFIG_FIN_TURNO se acortan solo aquí.
//   npx tsx scripts/verificar-consolidacion-segmentos-voz.ts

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

  const nuevo = () => {
    const motor = new MotorOpenAIRealtime()
    const m = motor as unknown as Record<string, unknown> & { manejarEventoServidor: (e: unknown) => void }
    const eventos: Evento[] = []
    const alChat: string[] = []
    m.canal = { readyState: 'open', send: () => {}, close: () => {} }
    motor.suscribir((e) => eventos.push(e as Evento))
    motor.establecerCanalDeTexto(async (t) => { alChat.push(t) })
    motor.establecerInterruptorTexto(() => {})
    motor.establecerLectorArtefactos(() => null)
    const srv = (type: string, extra: Record<string, unknown> = {}) => m.manejarEventoServidor({ type, ...extra })
    const inicio = (item: string, ms: number) => srv('input_audio_buffer.speech_started', { item_id: item, audio_start_ms: ms })
    const fin = (item: string, ms: number) => srv('input_audio_buffer.speech_stopped', { item_id: item, audio_end_ms: ms })
    const delta = (item: string, d: string) => srv('conversation.item.input_audio_transcription.delta', { item_id: item, delta: d })
    const final = (item: string, t: string) => srv('conversation.item.input_audio_transcription.completed', { item_id: item, transcript: t })
    const vista = () => [...eventos].reverse().find((e) => e.tipo === 'transcripcion-parcial')?.texto ?? ''
    const vistas = () => eventos.filter((e) => e.tipo === 'transcripcion-parcial').map((e) => e.texto ?? '')
    return { motor, m, srv, inicio, fin, delta, final, vista, vistas, alChat, eventos }
  }

  // 1. Deltas intercalados de dos segmentos: cada uno en el suyo, vista ordenada.
  {
    const v = nuevo()
    v.inicio('A', 0); v.fin('A', 1800); v.inicio('B', 2400); v.fin('B', 2900)
    v.delta('A', '¿Qué'); v.delta('B', 'Sí'); v.delta('A', ' grupo'); v.delta('B', '.'); v.delta('A', ' tengo activo?')
    verificar(v.vista() === '¿Qué grupo tengo activo? Sí.' && v.vistas().every((t) => !t.includes('QuéSí') && !t.includes('grupoSí')),
      `1. Deltas intercalados: cada segmento acumula los suyos; vista «${v.vista()}»`)
  }

  // 2. Finales fuera de orden: el turno se arma por posición temporal.
  {
    const v = nuevo()
    v.inicio('A', 0); v.fin('A', 1800); v.inicio('B', 2400); v.fin('B', 2900)
    v.final('B', 'Sí.')
    v.final('A', '¿Qué grupo tengo activo?')
    await esperar(COMPLETA + 80)
    verificar(v.alChat.length === 1 && v.alChat[0] === '¿Qué grupo tengo activo? Sí.', `2. Finales fuera de orden: un solo turno en orden temporal («${v.alChat[0]}»)`)
  }

  // 3. El final reemplaza a los parciales (sin duplicar).
  {
    const v = nuevo()
    v.inicio('A', 0); v.fin('A', 1500)
    v.delta('A', 'Hazme una '); v.delta('A', 'actividad')
    const conParcial = v.vista()
    v.final('A', 'Hazme una actividad.')
    await esperar(COMPLETA + 80)
    verificar(conParcial === 'Hazme una actividad' && v.alChat[0] === 'Hazme una actividad.' && !v.vistas().some((t) => t.includes('actividadHazme') || t.includes('actividad Hazme')),
      '3. El transcript final es la fuente definitiva: reemplaza los parciales sin duplicarlos')
  }

  // 4. Final duplicado del mismo item: una sola vez.
  {
    const v = nuevo()
    v.inicio('A', 0); v.fin('A', 1200)
    v.final('A', 'Pasa lista.')
    v.final('A', 'Pasa lista.')
    v.delta('A', ' extra')                                    // delta después del final: ignorado
    await esperar(COMPLETA + 80)
    verificar(v.alChat.length === 1 && v.alChat[0] === 'Pasa lista.', `4. Final duplicado y delta tras el final: ignorados («${v.alChat[0]}»)`)
  }

  // 5. Eventos tardíos de un turno ya cerrado no contaminan el siguiente.
  {
    const v = nuevo()
    v.inicio('A', 0); v.fin('A', 1200); v.final('A', '¿Cuántos alumnos tengo?')
    await esperar(COMPLETA + 80)
    v.final('A', '¿Cuántos alumnos tengo?')                   // tardío/duplicado del turno cerrado
    v.delta('A', ' más texto')
    await esperar(COMPLETA + 80)
    const trasTardio = v.alChat.length
    v.inicio('B', 5000); v.fin('B', 6000); v.final('B', '¿Y cuántas niñas?')
    await esperar(COMPLETA + 80)
    verificar(trasTardio === 1 && v.alChat.length === 2 && v.alChat[1] === '¿Y cuántas niñas?', '5. Final/delta tardíos de un turno cerrado: ni turno nuevo ni contaminación del siguiente')
  }

  // 6. Un segmento anterior llega tarde (después de que venció la espera de compleción): se espera, acotado.
  {
    const v = nuevo()
    v.inicio('A', 0); v.fin('A', 1800); v.inicio('B', 2400); v.fin('B', 2900)
    v.final('B', 'de fracciones.')
    await esperar(COMPLETA + 60)                              // el cierre ya se disparó y espera a A
    const antes = v.alChat.length
    v.final('A', 'Hazme una actividad')
    await esperar(30)
    verificar(antes === 0 && v.alChat.length === 1 && v.alChat[0] === 'Hazme una actividad de fracciones.', `6. Cierre con un segmento anterior pendiente: espera y sale completo y en orden («${v.alChat[0]}»)`)
  }

  // 7. Espera acotada: si el anterior nunca llega, sale lo que hay y el tardío se ignora.
  {
    const v = nuevo()
    v.inicio('A', 0); v.fin('A', 900); v.inicio('B', 1500); v.fin('B', 2500)
    v.final('B', '¿Qué grupo tengo activo?')
    const t0 = Date.now()
    while (v.alChat.length === 0 && Date.now() - t0 < 3000) await esperar(20)
    const ms = Date.now() - t0
    v.final('A', '¡Fuera!')                                    // llega después del cierre
    await esperar(COMPLETA + 80)
    verificar(v.alChat.length === 1 && v.alChat[0] === '¿Qué grupo tengo activo?' && ms < 1200 + COMPLETA + 300,
      `7. Pendiente que nunca llega: espera acotada (${ms} ms, ≤ ESPERA_MAXIMA_COMMIT_MS) y su final tardío se ignora`)
  }

  // 8. Sin pendientes: ninguna latencia añadida.
  {
    const v = nuevo()
    v.inicio('A', 0); v.fin('A', 1200)
    const t0 = Date.now()
    v.final('A', '¿Qué grupo tengo activo?')
    while (v.alChat.length === 0 && Date.now() - t0 < 1000) await esperar(5)
    const ms = Date.now() - t0
    verificar(v.alChat.length === 1 && ms < COMPLETA + 60, `8. Sin segmentos pendientes: sale tras la espera configurada, sin retraso extra (${ms} ms)`)
  }

  // 9. Frase fragmentada con retoma: un solo turno unido y en orden.
  {
    const v = nuevo()
    v.inicio('A', 0); v.fin('A', 1500); v.inicio('B', 1900)
    v.final('A', 'Hazme una actividad.')
    v.delta('B', 'de fracciones')
    const vistaDurante = v.vista()
    await esperar(COMPLETA + 60)
    const enviadosDurante = v.alChat.length
    v.fin('B', 3200); v.final('B', 'de fracciones con diez ejercicios.')
    await esperar(COMPLETA + 80)
    verificar(enviadosDurante === 0 && vistaDurante === 'Hazme una actividad. de fracciones' && v.alChat.length === 1 && v.alChat[0] === 'Hazme una actividad. de fracciones con diez ejercicios.',
      '9. Frase fragmentada con retoma: vista coherente y un solo turno completo')
  }

  // 10. Segmento fallido: no bloquea el cierre.
  {
    const v = nuevo()
    v.inicio('A', 0); v.fin('A', 700); v.inicio('B', 1200); v.fin('B', 2400)
    v.srv('conversation.item.input_audio_transcription.failed', { item_id: 'A', error: { message: 'x' } })
    const t0 = Date.now()
    v.final('B', 'Sigue.')
    while (v.alChat.length === 0 && Date.now() - t0 < 1000) await esperar(5)
    verificar(v.alChat.length === 1 && v.alChat[0] === 'Sigue.' && Date.now() - t0 < COMPLETA + 80, '10. Segmento fallido: no se espera por él ni aparece en el texto')
  }

  // 11. «Alto» tras un fragmento: descarta y cierra; los tardíos de esos items se ignoran.
  {
    const v = nuevo()
    v.inicio('A', 0); v.fin('A', 1500); v.inicio('B', 2000); v.fin('B', 2500)
    v.final('A', 'Hazme una actividad')
    v.final('B', 'Alto.')
    await esperar(INCOMPLETA + 60)
    v.final('A', 'Hazme una actividad')
    v.delta('B', 'Alto')
    await esperar(INCOMPLETA + 60)
    verificar(v.alChat.length === 0 && v.vista() === '' && v.eventos.filter((e) => e.tipo === 'estado-escucha').at(-1)?.estado === 'escuchando',
      '11. «Alto» tras un fragmento: no se envía nada y los eventos tardíos de esos segmentos no reabren el turno')
  }

  // 12. Intervenciones cortas legítimas intactas.
  for (const corta of ['Sí.', 'No.', 'Sigue.', 'Léemelo.']) {
    const v = nuevo()
    v.inicio('A', 0); v.fin('A', 500); v.delta('A', corta); v.final('A', corta)
    await esperar(COMPLETA + 80)
    const esLeemelo = corta === 'Léemelo.'
    verificar(esLeemelo ? v.alChat.length === 0 : (v.alChat.length === 1 && v.alChat[0] === corta), `12. «${corta}» se consolida igual que antes`)
  }

  // 13. Plazo compartido: commit sin confirmar + segmento pendiente no suman esperas.
  {
    const v = nuevo()
    v.inicio('A', 0); v.fin('A', 900); v.inicio('B', 1500); v.fin('B', 2200)
    v.final('B', 'Hazme una actividad.')
    v.m.huboAudioSinConfirmar = true                         // además hay audio sin confirmar
    const t0 = Date.now()
    await (v.m as unknown as { finalizarTurno: () => Promise<void> }).finalizarTurno()
    const ms = Date.now() - t0
    verificar(v.alChat.length === 1 && v.alChat[0] === 'Hazme una actividad.' && ms >= 1100 && ms < 1200 + 150,
      `13. Commit sin confirmar + segmento pendiente que nunca llegan: UN solo plazo (${ms} ms, antes ~2400)`)
  }
  {
    const v = nuevo()
    v.inicio('A', 0); v.fin('A', 900); v.inicio('B', 1500); v.fin('B', 2200)
    v.final('B', 'de fracciones.')
    v.m.huboAudioSinConfirmar = true
    const t0 = Date.now()
    const cierre = (v.m as unknown as { finalizarTurno: () => Promise<void> }).finalizarTurno()
    setTimeout(() => v.srv('conversation.item.input_audio_transcription.completed', { item_id: 'C', transcript: '' }), 300)   // el item del commit
    setTimeout(() => v.final('A', 'Hazme una actividad'), 600)                                                  // y luego el pendiente
    await cierre
    const ms = Date.now() - t0
    verificar(v.alChat[0] === 'Hazme una actividad de fracciones.' && ms >= 550 && ms < 800, `13b. Si las transcripciones llegan, el cierre sale en cuanto llegan, en orden (${ms} ms)`)
  }

  // 14. «Alto» inequívoco no queda bloqueado por un segmento anterior pendiente.
  {
    const v = nuevo()
    v.inicio('A', 0); v.fin('A', 700); v.inicio('B', 1500); v.fin('B', 2000)
    const t0 = Date.now()
    v.final('B', 'Alto.')                                     // A (p. ej. una tos) sigue sin transcripción
    const ms = Date.now() - t0
    const estado = v.eventos.filter((e) => e.tipo === 'estado-escucha').at(-1)?.estado
    v.final('A', '¡Fuera!')                                    // llega después: se ignora
    await esperar(COMPLETA + 80)
    verificar(ms < 20 && estado === 'escuchando' && v.vista() === '' && v.alChat.length === 0,
      `14a. «Alto» con un segmento anterior pendiente: parada inmediata (${ms} ms), sin Chat; el pendiente tardío se ignora`)
  }
  {
    // «alto» dentro de una solicitud no es comando, aunque haya un pendiente anterior.
    const v = nuevo()
    v.inicio('A', 0); v.fin('A', 700); v.inicio('B', 1500); v.fin('B', 2600)
    v.final('B', 'el volumen está muy alto.')
    v.final('A', 'Oye,')
    await esperar(COMPLETA + 80)
    const w = nuevo()
    w.inicio('A', 0); w.fin('A', 1500); w.final('A', 'Hazme una actividad sobre el salto alto.')
    await esperar(COMPLETA + 80)
    verificar(v.alChat[0] === 'Oye, el volumen está muy alto.' && w.alChat[0] === 'Hazme una actividad sobre el salto alto.',
      '14b. «alto» dentro de una solicitud ordinaria: no es comando, sale al Chat completa y en orden')
  }
  {
    // Solo cuentan los pendientes ANTERIORES: si siguió hablando después, «Alto» no se adelanta.
    const v = nuevo()
    v.inicio('A', 0); v.fin('A', 600); v.inicio('B', 1200)
    v.final('A', 'Alto.')
    const inmediato = v.vista() === '' && v.eventos.some((e) => e.tipo === 'estado-escucha')
    v.fin('B', 2500); v.final('B', 'mejor hazme un examen.')
    await esperar(COMPLETA + 80)
    verificar(!inmediato && v.alChat.length === 1 && v.alChat[0] === 'mejor hazme un examen.',
      '14c. Sin nada que detener, «Alto» no se adelanta; al cerrar el turno es un comando: la parada no se envía y la solicitud sale sola')
  }

  Object.assign(CONFIG_FIN_TURNO, original)
  console.log(`\n${total - fallos}/${total} verificaciones correctas`)
  process.exit(fallos ? 1 : 0)
})()
