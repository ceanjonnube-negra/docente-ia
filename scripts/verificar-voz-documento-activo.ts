// Voz con un documento activo — sin red, sin WebRTC y sin IA. AsistenteService
// y MotorOpenAIRealtime REALES (mismo puente conectarMotorVoz); solo se
// simulan el DataChannel y el motor de texto, que registra los argumentos
// de cada envío. Comprueba que toda solicitud originada por voz conserva su
// canal (también ediciones y conversiones del documento activo: /api/chat/voz,
// sin turno duradero) y que el Chat escrito y sus turnos duraderos no
// cambian. Con un documento genérico activo, el cliente ya no presupone una
// edición: envía el mensaje tal cual con el documento como REFERENTE y el
// servidor (Nivel0) decide; la versión se vincula solo con [[VERSION_DE]].
//   npx tsx scripts/verificar-voz-documento-activo.ts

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

import { readFileSync } from 'node:fs'

let fallos = 0
let total = 0
function verificar(ok: boolean, nombre: string) {
  total++
  if (!ok) fallos++
  console.log(`${ok ? '✓' : '✗'} ${nombre}`)
}
const esperar = (ms: number) => new Promise((r) => setTimeout(r, ms))
type Mensaje = { id: string; rol: 'usuario' | 'asistente'; texto: string; creadoEn: number }
const DOC = '📝 EXAMEN\n\nTema: Fracciones\nGrado: 4°\n\n1. ¿Cuánto es 1/2 + 1/4?\n2. Escribe una fracción equivalente a 2/3.'

;(async () => {
  const { AsistenteService } = await import('../lib/asistente/AsistenteService')
  const { MotorOpenAIRealtime } = await import('../lib/asistente/motores/motorOpenAIRealtime')
  const { CONFIG_FIN_TURNO } = await import('../lib/asistente/deteccionFinTurno')
  const { rutaDelEnvio } = await import('../lib/asistente/motores/motorTextoClaude')
  const { esIntervencionSinInstruccion, AFIRMACION, NEGATIVA } = await import('../lib/planeacion/detectarConsultaPlaneacion')
  const { decidirEdicionGuardada, esRespuestaDeCambio } = await import('../lib/planeacion/consultaPlaneaciones')
  const COMPLETA = 40
  Object.assign(CONFIG_FIN_TURNO, { silencioFraseCompletaMs: COMPLETA, silencioFraseIncompletaMs: 90 })

  const chat = AsistenteService as unknown as Record<string, unknown> & {
    mensajes: Mensaje[]; generando: boolean; turnoAbierto: string | null; estadoEscucha: string | null; modoVoz: boolean
    manejarEventoMotor(e: unknown): void; conectarMotorVoz(m: unknown): void; nuevaConversacion(): void
    solicitudVoz: unknown; enviarMensaje(texto: string, adjunto?: unknown, adjuntos?: unknown, canal?: 'texto' | 'voz'): Promise<string>
  }

  // Argumentos de MotorTextoClaude.enviarTexto, en su orden real.
  type Envio = { texto: string; finalizarArchivo?: unknown; esEdicion?: boolean; canal?: string; turnId?: string; voiceDebug?: boolean; turno?: unknown; referente?: { id: string; texto: string; formatoPrevio?: string; archivos?: Record<string, string> } }
  class TextoFalso {
    envios: Envio[] = []
    // Último mensaje del docente visible en el momento en que sale cada petición.
    docenteAlEnviar: string[] = []
    historial: { rol: string; texto: string }[] = []
    actual: { fin: () => void } | null = null
    establecerHistorial(h: { rol: string; texto: string }[]) { this.historial = h }
    establecerFuentesReferidas() {}
    establecerReferentesNormativos() {}
    establecerConversacion() {}
    enviarTexto(texto: string, _adjunto?: unknown, finalizarArchivo?: unknown, esEdicion?: boolean, _adjuntos?: unknown, canal?: string, turnId?: string, voiceDebug?: boolean, _formato?: unknown, turno?: unknown, referente?: { id: string; texto: string }) {
      this.envios.push({ texto, finalizarArchivo, esEdicion, canal, turnId, voiceDebug, turno, referente })
      this.docenteAlEnviar.push([...chat.mensajes].reverse().find((m) => m.rol === 'usuario')?.texto ?? '')
      return new Promise<void>((fin) => { this.actual = { fin } })
    }
    interrumpir() { this.actual?.fin() }
    terminar(t: string, versionDe?: string, extra: Record<string, unknown> = {}) {
      chat.manejarEventoMotor({ tipo: 'respuesta-parcial', texto: t })
      chat.manejarEventoMotor({ tipo: 'respuesta-final', texto: t, ...(versionDe ? { versionDe } : {}), ...extra })
      this.actual?.fin()
    }
  }

  const montar = (voz: boolean, documento: string = DOC, despues: Mensaje[] = []) => {
    const motor = new MotorOpenAIRealtime()
    const m = motor as unknown as Record<string, unknown> & { manejarEventoServidor: (e: unknown) => void }
    m.canal = { readyState: 'open', send: () => {}, close: () => {} }
    m.voiceDebugActivo = true
    const texto = new TextoFalso()
    const interno = chat as Record<string, unknown>
    chat.nuevaConversacion()
    chat.mensajes = [{ id: 'doc-1', rol: 'asistente', texto: documento, creadoEn: 1 }, ...despues]
    interno.motorTexto = texto
    interno.motor = texto
    interno.asegurarMotor = async () => {}
    interno.asegurarMotorTexto = async () => texto
    interno.asegurarContextoActualizado = async () => 'al_dia'
    interno.guardarInmediatamente = () => {}
    interno.persistirIdentidadDelTurno = async () => {}
    interno.documentoActivo = { id: 'doc-1', texto: documento, archivosGenerados: {} }
    interno.editandoDocumentoId = null
    interno.documentoFinalizandoId = null
    interno.ultimoIntentoEdicion = null
    chat.generando = false
    chat.turnoAbierto = null
    chat.solicitudVoz = null
    chat.modoVoz = voz
    chat.estadoEscucha = voz ? 'escuchando' : null
    interno.motorVoz = voz ? motor : null
    motor.suscribir((e) => chat.manejarEventoMotor(e))
    chat.conectarMotorVoz(motor)
    const decir = async (t: string) => {
      m.manejarEventoServidor({ type: 'input_audio_buffer.speech_started' })
      m.manejarEventoServidor({ type: 'input_audio_buffer.speech_stopped' })
      m.manejarEventoServidor({ type: 'conversation.item.input_audio_transcription.completed', transcript: t })
      await esperar(COMPLETA + 60)
    }
    return { texto, interno, decir }
  }

  // 1. Definición única de las intervenciones sin instrucción.
  {
    const sin = ['Sí', 'sí.', 'Sí, por favor', 'No', 'No, gracias', 'Gracias', 'Ok', 'De acuerdo', 'Hazlo', 'Así está bien']
    const con = ['Sí, agrégale tres ejercicios', 'Que tenga cinco ejercicios', 'Para tercer grado', 'No le pongas respuestas', 'Agrégale una conclusión', 'Pásalo a Word', '¿Cuántos reactivos tiene?']
    verificar(sin.every(esIntervencionSinInstruccion) && !con.some(esIntervencionSinInstruccion),
      `1a. Sin instrucción: ${sin.length} afirmaciones/negativas; con instrucción (aunque empiece con «Sí»/«No»): ninguna`)
    const servidor = readFileSync('lib/planeacion/consultaPlaneaciones.ts', 'utf-8')
    verificar(/import \{ AFIRMACION, [^}]*NEGATIVA[^}]*\} from '\.\/detectarConsultaPlaneacion'/.test(servidor) && !/const (AFIRMACION|NEGATIVA) =/.test(servidor)
      && AFIRMACION.test('si') && NEGATIVA.test('gracias') && decidirEdicionGuardada('Gracias', { hoy: '2026-12-10', soloArchivo: false }) === 'negativa' && !esRespuestaDeCambio('No', '2026-12-10'),
      '1b. Una sola definición (la del resolvedor de ajustes del servidor, ahora compartida); el resolvedor responde igual')
  }

  // 2. Voz con documento activo.
  {
    const { texto, interno, decir } = montar(true)
    await decir('Sí.')
    const e = texto.envios[0]
    verificar(texto.envios.length === 1 && e.texto === 'Sí.' && !e.esEdicion && e.referente?.id === 'doc-1' && e.referente.texto === DOC && e.canal === 'voz' && e.turno === undefined && interno.editandoDocumentoId === null,
      '2a. «Sí» por voz con un documento abierto: el mensaje tal cual, con el documento como referente (decide Nivel0); sin edición presupuesta')
    verificar(rutaDelEnvio(e.canal as 'voz', e.turno) === '/api/chat/voz' && typeof e.turnId === 'string', '2b. …por /api/chat/voz, con su turnId')
    texto.terminar('De acuerdo.')
    await esperar(10)
  }
  {
    const { texto, interno, decir } = montar(true)
    await decir('Agrégale una conclusión.')
    const e = texto.envios[0]
    verificar(texto.envios.length === 1 && e.texto === 'Agrégale una conclusión.' && !e.esEdicion && e.referente?.id === 'doc-1' && e.canal === 'voz' && e.turno === undefined && interno.editandoDocumentoId === null,
      '2c. Instrucción de edición por voz: mensaje + referente (el prompt de edición lo arma el servidor si Nivel0 decide editar), canal voz, sin turno duradero')
    verificar(rutaDelEnvio(e.canal as 'voz', e.turno) === '/api/chat/voz' && (chat.mensajes.at(-1) as { turno?: unknown }).turno === undefined,
      '2d. …por /api/chat/voz (cancelación real y escrituras protegidas); el mensaje del docente no queda como turno duradero')
    texto.terminar(`${DOC}\n\nConclusión: repasa las fracciones equivalentes.`, 'doc-1')
    await esperar(10)
    const version = chat.mensajes.at(-1) as { versionDe?: string; id: string }
    verificar(version.versionDe === 'doc-1' && (interno.documentoActivo as { id: string }).id === version.id,
      '2f. Con [[VERSION_DE]] del servidor la respuesta queda como versión del mismo documento y pasa a ser el documento activo')
  }
  {
    const { texto, interno, decir } = montar(true)
    await decir('Gracias.')
    texto.terminar('¡Con gusto!')
    await esperar(10)
    verificar(!(chat.mensajes.at(-1) as { versionDe?: string }).versionDe && (interno.documentoActivo as { id: string }).id === 'doc-1',
      '2g. Sin [[VERSION_DE]] (Nivel0 decidió conversar) nada se vincula y el documento activo no cambia')
    await esperar(10)
  }
  {
    const { texto, interno, decir } = montar(true)
    await decir('Pásalo a Word.')
    const e = texto.envios[0]
    verificar(texto.envios.length === 1 && !e.finalizarArchivo && e.texto === 'Pásalo a Word.' && e.referente?.id === 'doc-1' && e.canal === 'voz' && rutaDelEnvio(e.canal as 'voz', e.turno) === '/api/chat/voz' && interno.documentoFinalizandoId === null,
      '2e. «Pásalo a Word» por voz: el mensaje con su referente por /api/chat/voz (Nivel0 decide la conversión; el cliente ya no la presupone)')
    const ARCHIVO = { tipo: 'word', nombre: 'ACTIVIDAD.docx', url: 'https://x/a', archivoId: '00000000-0000-4000-8000-0000000000f1' }
    texto.terminar('Documento generado correctamente.', undefined, { archivo: ARCHIVO, archivos: [ARCHIVO], derivadoDe: 'doc-1' })
    await esperar(10)
    const tarjeta = chat.mensajes.at(-1) as { archivo?: { archivoId?: string }; documentoOrigenId?: string; versionDe?: string }
    const activo = interno.documentoActivo as { id: string; texto: string; archivosGenerados?: Record<string, { archivoId?: string }>; ultimoFormatoGenerado?: string }
    verificar(tarjeta.archivo?.archivoId === ARCHIVO.archivoId && tarjeta.documentoOrigenId === 'doc-1' && !tarjeta.versionDe && activo.id === 'doc-1' && activo.texto === DOC && activo.archivosGenerados?.word?.archivoId === ARCHIVO.archivoId && activo.ultimoFormatoGenerado === 'word',
      '2h. [[DERIVADO_DE]]: la tarjeta queda en el turno como archivo derivado de doc-1; el documento sigue activo con su contenido y su Word en caché (sin versión ni documento nuevo)')
    texto.envios.length = 0
    await decir('Mándamelo otra vez.')
    const siguiente = texto.envios[0]
    verificar(JSON.stringify(Object.keys(siguiente?.referente ?? {}).sort()) === JSON.stringify(['id', 'texto']) && siguiente?.referente?.id === 'doc-1',
      '2i. La siguiente petición lleva solo identidad y contenido del documento: qué archivos existen lo resuelve el servidor con evidencia canónica')
    texto.interrumpir()
    await esperar(10)
  }

  // 3. Chat escrito: sin cambios (turnos duraderos y dictado en modo texto).
  {
    const { texto } = montar(false)
    const envio = chat.enviarMensaje('Agrégale una conclusión.', undefined, undefined, 'texto')
    await esperar(30)
    const e = texto.envios[0]
    verificar(!e?.esEdicion && e?.texto === 'Agrégale una conclusión.' && e.referente?.id === 'doc-1' && e.canal === 'texto' && (e.turno as { requestId?: string } | undefined)?.requestId !== undefined && rutaDelEnvio(e.canal as 'texto', e.turno) === '/api/chat',
      '3a. Escrito (o dictado en modo texto): mismo contrato de referente, con su turno duradero por /api/chat')
    texto.terminar(`${DOC}\n\nConclusión.`)
    await envio
  }
  // 3c. Reproducción exacta de la solicitud de las 22:13 (texto, sin modo voz).
  {
    const { texto, interno } = montar(false)
    const frase = '¿Qué otra estrategia me recomiendas para reforzar las fracciones? Solo quiero conocer tu propuesta, no modifiques el documento todavía.'
    const envio = chat.enviarMensaje(frase, undefined, undefined, 'texto')
    await esperar(30)
    const e = texto.envios[0]
    verificar(texto.envios.length === 1 && e?.texto === frase && !e.finalizarArchivo && !e.esEdicion && e.referente?.id === 'doc-1' && interno.documentoFinalizandoId === null && interno.editandoDocumentoId === null,
      '3c. La solicitud exacta de las 22:13 ya no se intercepta como Word: sale tal cual con su referente para que Nivel0 decida')
    texto.terminar('Te propongo una ruleta de fracciones.')
    await envio
  }

  // 3d. Entrega por voz y orden de llegada: la burbuja del docente siempre existe
  // antes de que salga la petición. Una intervención durante la entrega (una
  // operación documental, coordinador de operaciones) espera su turno: cada
  // tarjeta queda adjunta a la respuesta del turno que la pidió.
  {
    const { texto, interno, decir } = montar(true)
    await decir('Pásalo a Word.')
    await decir('Mejor pásalo a PDF.')
    chat.manejarEventoMotor({ tipo: 'operacion', evento: { operacion: 'documento', etapa: 'archivo', limiteMs: null, intencion: 'entregar', formato: 'word', referenteId: 'doc-1' } })
    const WORD = { tipo: 'word', nombre: 'ACTIVIDAD.docx', url: 'https://x/w', archivoId: '00000000-0000-4000-8000-0000000000f3' }
    const PDF = { tipo: 'pdf', nombre: 'ACTIVIDAD.pdf', url: 'https://x/p', archivoId: '00000000-0000-4000-8000-0000000000f4' }
    const enviosDurante = texto.envios.length
    texto.terminar('Documento generado correctamente.', undefined, { archivo: WORD, archivos: [WORD], derivadoDe: 'doc-1' })
    await esperar(30)
    texto.terminar('Documento generado correctamente.', undefined, { archivo: PDF, archivos: [PDF], derivadoDe: 'doc-1' })
    await esperar(10)
    const docente = chat.mensajes.filter((m) => m.rol === 'usuario').map((m) => m.texto)
    const tarjetas = chat.mensajes.filter((m) => (m as { archivo?: unknown }).archivo) as unknown as { archivo: { tipo: string }; documentoOrigenId?: string }[]
    const iWord = chat.mensajes.findIndex((m) => m.texto === 'Pásalo a Word.')
    const iPdf = chat.mensajes.findIndex((m) => m.texto === 'Mejor pásalo a PDF.')
    const tarjetaDe = (i: number) => (chat.mensajes[i + 1] as { archivo?: { tipo: string } }).archivo?.tipo
    verificar(enviosDurante === 1 && texto.docenteAlEnviar.join('|') === 'Pásalo a Word.|Mejor pásalo a PDF.' && texto.envios.every((e) => e.canal === 'voz' && e.referente?.id === 'doc-1'),
      '3d. En voz, la burbuja del docente ya está en el Chat cuando sale cada petición; la segunda espera a que termine la entrega en curso')
    verificar(docente.length === 2 && tarjetas.length === 2 && tarjetaDe(iWord) === 'word' && tarjetaDe(iPdf) === 'pdf' && tarjetas.every((t) => t.documentoOrigenId === 'doc-1') && (interno.documentoActivo as { id: string }).id === 'doc-1',
      '3e. Entrega con una intervención en espera: cada tarjeta adjunta a la respuesta del turno que la pidió; sin cancelar, duplicar ni crear documento nuevo')
    const fuentes = ['lib/asistente/motores/motorOpenAIRealtime.ts', 'lib/asistente/motores/motorTextoClaude.ts', 'lib/asistente/AsistenteService.ts'].map((f) => readFileSync(f, 'utf-8')).join('\n')
    verificar(!/tipo: 'mensaje-usuario'/.test(fuentes) && !/tipo: 'inicio-turno-usuario'/.test(fuentes),
      '3f. Ningún motor emite «inicio-turno-usuario» ni «mensaje-usuario»: el camino diferido (respuesta antes que la transcripción) es inalcanzable en la arquitectura actual')
  }

  // 4. Servidor: el canal no cambia la redacción de una edición.
  {
    const ruta = readFileSync('app/api/chat/route.ts', 'utf-8')
    verificar(ruta.includes("const bloqueVoz = channel === 'voice' && !esEdicionDocumento && !edicionDelReferente ? `"), '4a. El estilo conversacional de voz no se aplica a ediciones (documento completo, mismo prompt que hoy); sí a las respuestas por voz')
    const servicio = readFileSync('lib/asistente/AsistenteService.ts', 'utf-8')
    verificar((servicio.match(/this\.origenVozVigente\(\)/g) ?? []).length === 4 && !servicio.includes("if (canal === 'voz' && this.solicitudVoz) this.solicitudVoz.operaDocumento = true"),
      '4b. Un solo origen de voz con alcance de solicitud (edición, conversión, turno y propiedad de la operación), sin parámetros duplicados por camino')
  }

  console.log(`\n${total - fallos}/${total} verificaciones correctas`)
  process.exit(fallos ? 1 : 0)
})()
