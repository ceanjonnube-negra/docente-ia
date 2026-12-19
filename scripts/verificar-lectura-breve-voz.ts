// Lectura breve de respuestas largas en modo voz — sin red, sin WebRTC y sin
// IA. La respuesta completa sigue en el Chat y en el historial; a la voz solo
// llega una frase breve cuando hay un documento formal, una tarjeta con texto
// largo o un texto conversacional por encima del umbral. Se verifica la
// decisión (textoParaLeerEnVoz), lo que el motor real envía a Realtime y que la
// interrupción («alto», speech_started) sigue intacta durante la frase breve.
//   npx tsx scripts/verificar-lectura-breve-voz.ts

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

;(async () => {
  const { textoParaLeerEnVoz, UMBRAL_LECTURA_COMPLETA } = await import('../lib/asistente/lecturaVoz')
  const { MotorOpenAIRealtime } = await import('../lib/asistente/motores/motorOpenAIRealtime')

  const CONTENIDO = 'Listo, te dejé el contenido completo en pantalla.'
  const relleno = (n: number) => 'Los alumnos resolverán problemas de suma y resta con números de tres cifras. '.repeat(Math.ceil(n / 77)).slice(0, n)

  // 1. Respuestas cortas y medias: lectura completa.
  const corta = 'Tu grupo activo es 4° B.'
  const media = relleno(400)
  verificar(textoParaLeerEnVoz(corta) === corta && textoParaLeerEnVoz(media) === media && UMBRAL_LECTURA_COMPLETA === 450,
    `1. Respuesta corta y explicación de 400 caracteres (bajo el umbral de ${UMBRAL_LECTURA_COMPLETA}): se leen completas`)

  // 2. Documentos formales (título estructurado del Chat): frase breve.
  const actividad = `📝 EXAMEN / ACTIVIDAD\nFase: Fase 4\n${relleno(1500)}`
  const examen = `📝 EXAMEN\n${relleno(900)}`
  const soloActividad = `📝 ACTIVIDAD\n${relleno(900)}`
  const planeacion = `📋 PLANEACIÓN DIDÁCTICA\n${relleno(3000)}`
  const rubrica = `📋 CRITERIOS DE EVALUACIÓN\n${relleno(200)}`
  verificar(textoParaLeerEnVoz(actividad) === CONTENIDO, '2a. «EXAMEN / ACTIVIDAD» (1 500+ caracteres, título ambiguo): frase genérica, sin inferir el tipo')
  verificar(textoParaLeerEnVoz(examen) === 'Listo, te dejé el examen completo en pantalla.' && textoParaLeerEnVoz(soloActividad) === 'Listo, te dejé la actividad completa en pantalla.', '2b. Examen y actividad con título inequívoco: frase con su tipo')
  verificar(textoParaLeerEnVoz(planeacion) === 'Listo, te dejé la planeación completa en pantalla.', '2c. Planeación: frase de planeación')
  verificar(textoParaLeerEnVoz(rubrica) === CONTENIDO, '2d. Documento formal corto (rúbrica de 200 caracteres): también frase breve, por ser documento')

  // 3. Respuestas con tarjeta de archivo.
  const aviso = 'Listo. Generé una nueva ficha descriptiva de Ana López Pérez con los datos actuales — ciclo escolar (versión 2).\n[[ARCHIVO:{"tipo":"pdf"}]]'
  verificar(textoParaLeerEnVoz(aviso, [{ tipoDocumento: 'ficha_descriptiva' }]) === aviso, '3a. Tarjeta con aviso breve («Listo. Generé…»): se lee el aviso tal cual')
  verificar(textoParaLeerEnVoz(relleno(900), [{ tipoDocumento: 'planeacion' }]) === 'Listo, te dejé la planeación completa en pantalla.'
    && textoParaLeerEnVoz(relleno(900), [{}, { tipoDocumento: 'hoja_evaluacion' }]) === 'Listo, te dejé el documento completo en pantalla.', '3b. Tarjeta con texto largo: frase de planeación o de documento según la tarjeta')

  // 4. Texto largo sin metadatos: respaldo por longitud.
  // Contrato por tipo (ver verificar-lectura-por-tipo.ts): la conversación ya
  // no se corta por longitud; solo un tope de seguridad con lectura real.
  const largo = textoParaLeerEnVoz(relleno(1553))
  verificar(textoParaLeerEnVoz(relleno(451)) === relleno(451) && textoParaLeerEnVoz(relleno(450)) === relleno(450) && largo !== CONTENIDO && largo.startsWith('Los alumnos resolverán') && largo.endsWith('El resto te lo dejé en pantalla.'),
    '4. Texto conversacional sin título ni tarjeta: se lee (451 completo); 1 553 se lee hasta el tope y avisa del resto, nunca la frase genérica')

  // 5. Lo que llega a Realtime y la interrupción durante la frase breve.
  const motor = new MotorOpenAIRealtime()
  const m = motor as unknown as Record<string, unknown> & { manejarEventoServidor: (e: unknown) => void; finalizarTurno: () => Promise<void> }
  const enviados: { type: string; item?: { content?: { text?: string }[] } }[] = []
  const alChat: string[] = []
  m.canal = { readyState: 'open', send: (s: string) => enviados.push(JSON.parse(s)) }
  motor.establecerCanalDeTexto(async (t) => { alChat.push(t) })
  motor.reproducirRespuestaEnVoz(textoParaLeerEnVoz(actividad))
  const leido = enviados.find((e) => e.type === 'conversation.item.create')?.item?.content?.[0]?.text ?? ''
  verificar(leido.endsWith(CONTENIDO) && leido.length < 80 && enviados.some((e) => e.type === 'response.create'), `5a. A Realtime llega solo la frase breve (${leido.length} caracteres en lugar de ~1 500)`)
  m.respondiendoActivo = true
  const antes = enviados.filter((e) => e.type === 'response.cancel').length
  m.idRespuestaActual = 'resp_breve'
  m.manejarEventoServidor({ type: 'input_audio_buffer.speech_started' })
  // Realtime cancela por su cuenta (interrupt_response) y lo confirma.
  m.manejarEventoServidor({ type: 'response.done', response: { id: 'resp_breve', status: 'cancelled' } })
  m.transcripcionUsuarioAcumulada = '¡Alto!'
  m.huboAudioSinConfirmar = false
  await m.finalizarTurno()
  verificar(enviados.filter((e) => e.type === 'response.cancel').length === antes && alChat.length === 0, '5b. «¡Alto!» durante la frase breve: sin cancel duplicado y sin envío al Chat (interrupción intacta)')

  // 6. Persistencia: solo cambia lo que se lee, nunca el mensaje.
  const servicio = readFileSync('lib/asistente/AsistenteService.ts', 'utf-8')
  // Puntos de lectura: la respuesta recién llegada y la recuperación de la
  // última respuesta («contéstame la pregunta»); ambos leen el texto derivado.
  const lecturas = servicio.match(/reproducirRespuestaEnVoz\([^\n]*/g) ?? []
  verificar(lecturas.length === 2 && lecturas.every((l) => l.startsWith('reproducirRespuestaEnVoz(textoParaLeerEnVoz(')) && servicio.includes('this.motorVoz?.reproducirRespuestaEnVoz(textoParaLeerEnVoz(evento.texto, evento.archivos ?? (evento.archivo ? [evento.archivo] : [])))'),
    '6. Todo punto de lectura recibe el texto derivado; el mensaje guardado, el historial, las tarjetas y Copiar siguen usando evento.texto completo')

  console.log(`\n${total - fallos}/${total} verificaciones correctas`)
  process.exit(fallos ? 1 : 0)
})()
