// lib/asistente/motores/motorOpenAIRealtime.ts
//
// Segundo MotorConversacional: conversación de voz CONTINUA en tiempo
// real sobre OpenAI Realtime/WebRTC — ver "Rediseñar el modo voz como
// conversación continua". Realtime es aquí exclusivamente oídos y
// boca, nunca cerebro:
//   - escucha continuamente mientras la sesión está activa;
//   - detecta el fin de turno con una heurística local (ver
//     lib/asistente/deteccionFinTurno.ts) y llama a finalizarTurno();
//   - finalizarTurno() manda el texto reconocido al MISMO pipeline que
//     un mensaje escrito (enviarComoMensaje = AsistenteService.
//     enviarMensaje — Clasificador de Nivel 0, Herramientas,
//     /api/chat, Claude);
//   - cuando la respuesta real llega, reproducirRespuestaEnVoz() le
//     pide a esta MISMA sesión que la lea en voz alta, palabra por
//     palabra (ver personaVoz.ts) — nunca que la componga;
//   - en cuanto termina de leer, vuelve sola a escuchar. El ciclo se
//     repite indefinidamente hasta que el docente cierra la sesión.
// Nunca genera contenido propio ni ejecuta Herramientas — no tiene
// tools registradas (ver app/api/realtime-token/route.ts), así que es
// arquitectónicamente imposible que lo haga, no solo por convención.
//
// Implementa exactamente la misma interfaz que MotorTextoClaude — nada
// fuera de este archivo sabe que existe WebRTC, SDP o un data channel.
// Si este motor falla al iniciar (sin micrófono, sin red, proveedor
// caído), AsistenteService recupera el control y sigue con
// MotorTextoClaude sin que ninguna pantalla se entere.
//
// El barge-in (el docente interrumpe mientras se lee una respuesta) se
// resuelve con el audio nativo de Realtime: interrupt_response=true
// hace que el servidor corte el audio en curso en cuanto detecta que
// el docente vuelve a hablar, y este motor cancela la respuesta de
// lectura explícitamente (response.cancel) apenas llega
// 'input_audio_buffer.speech_started' — mucho más inmediato y
// confiable que depender de un evento de un reproductor de audio del
// navegador.
//
// IMPORTANTE (iOS Safari): getUserMedia debe pedirse INMEDIATAMENTE al
// entrar a este método, antes de cualquier otro await (token, etc.).
// Safari en iPhone ata el permiso de micrófono a la "user activation" del
// tap que disparó la llamada; si se intercalan varias llamadas de red
// antes de pedir el micrófono, esa ventana puede expirar y getUserMedia
// falla (a veces sin diálogo de permiso siquiera), aunque el usuario
// nunca haya dicho que no. Por eso el orden aquí no es cosmético. Esa
// MISMA autorización (el <audio> remoto de esta sesión, conectado
// desde el toque inicial) es lo que permite reproducir la respuesta
// automáticamente más adelante sin volver a pedir permiso ni depender
// de un gesto nuevo por cada respuesta — a diferencia de
// speechSynthesis del navegador, que si exige gesto directo por
// llamada (la razón real por la que rondas anteriores necesitaron un
// botón de altavoz manual).
//
// Cada etapa emite un log con prefijo [VOZ][etapa] y, si falla, el error
// visible en el chat incluye la etapa + el mensaje real del navegador o
// de OpenAI — nunca un texto genérico que oculte la causa.

import { PERSONA_VOZ, MARCADOR_LECTURA_EXACTA, INSTRUCCIONES_LECTURA_LITERAL } from '../personaVoz'
import type { PoliticaIntervencion } from '../coordinadorOperaciones'
import { AVISO_SOLO_ARCHIVO, avisoSinArtefacto, limpiarTextoParaVoz, segmentarParaLectura, textoParaLecturaCompleta } from '../lecturaVoz'
import type { ArtefactoParaLectura } from '../artefactoLectura'
import { acumularFondo, calcularMetricasSegmento, fondoVacio, formatearEvidenciaAcustica, leerMuestraMicrofono, muestraNoDisponible, resumirFondo, type ContextoSegmento, type EstadoSegmento, type FondoRuido, type MuestraMicrofono, type ResumenFondo } from '../telemetriaAcustica'
import { actualizarReferenciaVoz, decidirAceptacion, esIntervencionBreve, palabrasDe, referenciaVoz, resumirEvidencia, type DecisionIntervencion, type EvidenciaSegmento, type ObservacionVoz } from '../aceptacionVoz'
import { analizarComplecionFrase, CONFIG_FIN_TURNO, descomponerComandosLocales, esComandoDeParada, sinParadasIniciales, type TipoArtefactoLectura } from '../deteccionFinTurno'

// Error real del servidor de Realtime durante la sesión (no del Chat).
export const MENSAJE_ERROR_VOZ = 'Ocurrió un problema con la voz. Toca para reintentar.'
export const AVISO_LECTURA_FALLIDA = 'No pude leer el contenido en voz. Intenta de nuevo.'
// Un segmento de «Léemelo» que no empieza a sonar en este tiempo se da por
// perdido: la lectura termina y vuelve a «Te escucho» (nunca se queda en
// «Hablando»). No estima duraciones: el fin audible sigue siendo .stopped.
export const CONFIG_LECTURA = { sinAudioMs: 8000 }

// «Léemelo» (V1) en curso: un artefacto leído por segmentos, cada uno en
// una respuesta FUERA de la conversación de Realtime.
type LecturaArtefacto = {
  generacion: number
  mensajeId: string | null
  segmentos: string[]
  indice: number
  idRespuesta: string | null
  esperandoRespuesta: boolean
  generada: boolean
  sonando: boolean
  audioTerminado: boolean
  transcripcion: string
}
const normalFidelidad = (s: string) => s.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^a-z0-9ñ]+/g, ' ').trim()
import { supabase } from '@/lib/supabaseClient'
import { BUILD_ID } from '@/lib/buildInfo'
import type {
  AdjuntoImagen,
  ContextoAplicacion,
  DesuscribirFn,
  DiagnosticoArranqueVoz,
  EventoMotor,
  FinalizarArchivoInfo,
  Herramienta,
  MotorConversacional,
} from '../tipos'

const MODELO_DEFECTO = 'gpt-realtime'
const VOZ = 'marin'
// Respaldo final si la heurística de fin de turno (CASO A/B, ver
// deteccionFinTurno.ts) nunca da una señal clara — por ejemplo, el
// docente se queda callado a medio pensamiento. No es el mecanismo
// principal: solo evita que un turno quede escuchando para siempre.
const SILENCIO_MAXIMO_MS = 20000
// Sin esto, RTCPeerConnection solo reúne candidatos ICE "host" (la IP
// privada del docente en su red local) — en un entorno con IP pública
// directa (como este entorno de pruebas) eso basta y por eso las pruebas
// aquí siempre conectaron limpio, pero en CUALQUIER red real detrás de
// NAT (wifi doméstico, y sobre todo datos móviles/celular, que casi
// siempre usan NAT de operador) un candidato host nunca es alcanzable
// desde el servidor de OpenAI — el ICE nunca completa, el DataChannel
// nunca abre, y el timeout de 10s es la consecuencia visible, no la
// causa. Con un servidor STUN público, el navegador también reúne un
// candidato "server reflexive" (la IP/puerto público real detrás del
// NAT), que sí es alcanzable. Esta es la causa real del reporte en
// iPhone, no una casualidad de temporización.
const ICE_SERVERS: RTCIceServer[] = [
  { urls: ['stun:stun.l.google.com:19302', 'stun:stun1.l.google.com:19302'] },
]
// Techo de seguridad SOLO para el caso raro de que se pierda el evento
// de transcripción o de error (red, etc.) — el caso "no había audio
// nuevo" ya no pasa por aquí: el error 'buffer too small' lo resuelve
// de inmediato (ver manejarEventoServidor). Transcribir unos segundos de
// audio con Whisper normalmente toma bastante menos de esto.
const ESPERA_MAXIMA_COMMIT_MS = 1200
// CORRECCIÓN AISLADA — "evitar envío prematuro y fragmentación del
// dictado de voz": cuánto esperar antes de reintentar cerrar un turno
// nuevo cuando el ANTERIOR todavía sigue esperando su respuesta
// completa (ver finalizarTurno) — corto a propósito, es solo un
// reintento barato, nunca una espera perceptible por el docente.
const REINTENTO_FIN_TURNO_MS = 400
// Plazo para reunir la evidencia acústica de una intervención breve antes de
// decidir (las lecturas de getStats ya están en camino; sin ella, se acepta).
const ESPERA_EVIDENCIA_ACUSTICA_MS = 300

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type EventoServidor = Record<string, any>

// Un segmento de voz del turno en curso (un item de Realtime). El orden
// es su posición temporal (audio_start_ms), no el orden de llegada.
type SegmentoVoz = {
  clave: string
  orden: number
  parcial: string
  final: string | null
  fallido: boolean
  // Evidencia acústica de este segmento (aceptación por segmento).
  evidencia?: Promise<EvidenciaSegmento | null>
}

// Referente de «contéstame la pregunta» (ver establecerRecuperacion).
export type RecuperacionVoz = { tipo: 'respondida'; mensajeId: string; texto: string } | { tipo: 'sin_respuesta'; texto: string }

type SegmentoAcustico = {
  turnoId: string | null
  itemId: string | null
  contexto: ContextoSegmento
  fondo: ResumenFondo
  audioStartMs: number | null
  audioEndMs: number | null
  inicio: Promise<MuestraMicrofono>
  fin: Promise<MuestraMicrofono> | null
}

function describirError(err: unknown): string {
  if (err instanceof Error) return `${err.name}: ${err.message}`
  if (typeof err === 'string') return err
  try { return JSON.stringify(err) } catch { return String(err) }
}

// Cuenta los candidatos ICE por tipo (host / srflx / relay) dentro de un
// SDP — diagnóstico rápido en consola de si el lado local o remoto
// realmente reunió candidatos alcanzables desde fuera de su NAT, sin
// tener que imprimir el SDP completo.
function resumirCandidatos(sdp: string | undefined): string {
  if (!sdp) return 'sin SDP'
  const lineas = sdp.split('\r\n').filter(l => l.startsWith('a=candidate'))
  if (lineas.length === 0) return '0 candidatos'
  const porTipo: Record<string, number> = {}
  for (const linea of lineas) {
    const tipo = linea.match(/typ (\w+)/)?.[1] || 'desconocido'
    porTipo[tipo] = (porTipo[tipo] || 0) + 1
  }
  return `${lineas.length} total (${Object.entries(porTipo).map(([t, n]) => `${t}=${n}`).join(', ')})`
}

// Envuelve el error real con la etapa donde ocurrió — es lo que termina
// visible en el chat, así que el mensaje siempre trae la causa concreta.
class ErrorEtapaVoz extends Error {
  constructor(public etapa: string, causaOriginal: unknown) {
    super(`Voz [${etapa}]: ${describirError(causaOriginal)}`)
    this.name = 'ErrorEtapaVoz'
  }
}

// Etapas de sesión del arranque (antes del micrófono). Sin sesión en este
// origen ≠ no se pudo verificar (red o Supabase): el docente ve un aviso
// distinto en cada caso; cualquier otra etapa es un fallo técnico.
export const ETAPA_SIN_SESION = '3-sin-sesion'
export const ETAPA_SESION_NO_VERIFICABLE = '3-sesion-no-verificable'
export function motivoFalloArranqueVoz(err: unknown): 'sin-sesion' | 'sesion-no-verificable' | 'tecnico' {
  if (err instanceof ErrorEtapaVoz && err.etapa === ETAPA_SIN_SESION) return 'sin-sesion'
  if (err instanceof ErrorEtapaVoz && err.etapa === ETAPA_SESION_NO_VERIFICABLE) return 'sesion-no-verificable'
  return 'tecnico'
}

// Señal de que el intento de conexión fue cancelado a propósito (el
// docente tocó el botón de nuevo mientras conectaba, o cambió de
// pantalla) — NUNCA es un error real, así que AsistenteService lo debe
// tratar distinto: silencio total, vuelta a idle, sin aviso ni mensaje.
export class ConexionCanceladaError extends Error {
  constructor() {
    super('Conexión de voz cancelada.')
    this.name = 'ConexionCanceladaError'
  }
}

export class MotorOpenAIRealtime implements MotorConversacional {
  readonly id = 'openai-realtime-voz'

  private listeners = new Set<(evento: EventoMotor) => void>()
  private contexto: ContextoAplicacion = { pantalla: 'inicio' }
  // Único puente hacia el pipeline de texto real — AsistenteService lo
  // asigna con establecerCanalDeTexto() al construir este motor (ver
  // activarModoVoz). Es literalmente this.enviarMensaje del panel de
  // texto: cuando un turno de voz termina de transcribirse, el texto
  // reconocido se manda AQUÍ, nunca se le pide una respuesta a OpenAI
  // Realtime (ver "Unificar el flujo de voz con el pipeline de texto" —
  // antes, este motor generaba su propia respuesta razonando
  // directamente sobre el audio, con sus propias instrucciones y sin
  // las Herramientas del Chat IA, por lo que consultas como "¿cuántos
  // alumnos vinieron hoy?" no tenían forma de responderse correctamente
  // por voz aunque sí funcionaran por texto).
  private enviarComoMensaje: ((texto: string, turnId?: string, voiceDebug?: boolean, observacion?: ObservacionVoz) => Promise<void>) | null = null
  // Segundo puente (AsistenteService.cancelarSolicitudVoz): cancela la
  // solicitud de voz que sigue en camino a /api/chat y cierra su estado
  // (generando, burbuja parcial). Solo se llama al CONSOLIDAR una
  // intervención nueva que la sustituye o un «Alto» — nunca por
  // speech_started solo (ver entregarTurno). Abortar el cliente no
  // detiene el procesamiento ni el costo del lado del servidor.
  // motivo: 'cancelada' («Alto», cancelación explícita) o 'sustituida' (una
  // intervención posterior la reemplaza).
  private interrumpirTexto: ((motivo: 'cancelada' | 'sustituida') => void) | null = null
  // Coordinador de operaciones (lib/asistente/coordinadorOperaciones.ts,
  // vía AsistenteService): decide si una intervención nueva sustituye a la
  // entrega en vuelo o espera su turno (operación documental en curso).
  private obtenerRecuperacion: (() => RecuperacionVoz | null) | null = null
  private coordinacion: { politica: (breve: boolean) => PoliticaIntervencion; encolar: (texto: string, turnId: string | undefined, breve: boolean) => void; contexto?: () => { preguntaPendiente: boolean } } | null = null
  // true mientras dura una lectura en voz alta pedida por
  // reproducirRespuestaEnVoz() — distingue esa respuesta "de lectura"
  // de una respuesta conversacional real (que ya no existen en este
  // motor). Mientras es true, los eventos response.* NUNCA se emiten
  // hacia AsistenteService como 'respuesta-parcial'/'respuesta-final'
  // — solo producen audio, nunca un mensaje nuevo en el chat.
  private leyendoRespuestaClaude = false
  // La lectura en curso es un AVISO de operación (reproducirAviso), no la
  // respuesta de la entrega: no la marca como respondida ni cierra el turno.
  private leyendoAviso = false

  private pc: RTCPeerConnection | null = null
  private canal: RTCDataChannel | null = null
  private stream: MediaStream | null = null
  private audioEl: HTMLAudioElement | null = null
  // true solo después de que iniciar() completó con éxito una vez —
  // distingue un problema de la conexión inicial (nunca se muestra al
  // docente, se reintenta) de una desconexión real después de que la
  // llamada ya estaba funcionando (esa sí debe verse).
  private conexionEstablecida = false

  // Identifica el intento de conexión en curso. Se incrementa al empezar
  // iniciar() y también al cancelar/detener — cualquier callback o await
  // que resuelva tarde (de un intento ya superado) se descarta en cuanto
  // detecta que su ID ya no es el vigente, en vez de pisar el estado del
  // intento nuevo. Esto es lo que evita que el indicador se quede
  // girando: sin esto, un fetch o un timeout que tarda en resolverse
  // podía llegar después de que el docente ya canceló o reintentó, y
  // corromper el estado.
  private idIntentoActual = 0
  // Controlador de aborto del intento de conexión en curso — cancelarConexion()
  // lo usa para cortar de inmediato cualquier fetch en vuelo (token
  // efímero, POST del SDP) en vez de dejarlo colgado indefinidamente si
  // la red está en un estado donde ni siquiera falla explícitamente.
  private controladorAbort: AbortController | null = null

  private transcripcionRespuesta = ''
  private transcripcionUsuarioParcial = ''
  // Consolidación por segmento: cada item_id acumula SUS deltas y su texto
  // final; el turno se arma por posición temporal. transcripcionUsuario-
  // Acumulada es el texto final ya ordenado (derivado de aquí). Los items
  // de turnos cerrados se recuerdan para ignorar sus eventos tardíos.
  private segmentosTurno = new Map<string, SegmentoVoz>()
  private itemsCerrados = new Set<string>()
  private secuenciaSegmento = 0
  private esperaSegmentos: (() => void) | null = null
  private respondiendoActivo = false
  // Fin de generación ≠ fin audible. Con WebRTC el servidor genera más
  // rápido que el tiempo real y transmite el audio al ritmo en que suena:
  // response.done llega cuando terminó de GENERAR, con audio todavía por
  // oírse. Los eventos WebRTC output_audio_buffer.started / .stopped
  // (buffer de salida vaciado, no viene más audio) / .cleared (cortado por
  // interrupción) marcan lo que realmente suena. «Hablando» dura hasta
  // .stopped o .cleared; sin .started (no hubo audio), response.done basta.
  private idRespuestaAudible: string | null = null
  private esperandoFinAudible = false
  private finAudibleEsLectura = false
  // ID de la respuesta que estamos acumulando ahora mismo. Todo evento
  // con un response_id distinto es de una respuesta anterior ya
  // superada (cancelada por interrupción, o una que el servidor
  // reemplazó) — se descarta. Sin esto, fragmentos tardíos de una
  // respuesta vieja podían mezclarse con la nueva.
  private idRespuestaActual: string | null = null
  // Para el diagnóstico ?voiceDebug=1: marca si ya se registró el primer
  // delta de texto/audio de LA respuesta actual, para no loguear cada
  // fragmento — solo el primero (ver 'turno-primer-texto'/'turno-primer-audio').
  private primerDeltaDeEstaRespuesta = true
  private primerAudioDeEstaRespuesta = true

  // Con create_response:false (ver /api/realtime-token) el servidor NUNCA
  // dispara una respuesta por su cuenta — solo transcribe cada segmento
  // de habla que detecta el VAD. Esto junta esos segmentos entre pausas
  // en UN solo texto, para que "Hazme una fábula... con caballos... para
  // tercer grado" quede como un solo mensaje en vez de tres respuestas.
  private transcripcionUsuarioAcumulada = ''
  private resolverCommitFinal: (() => void) | null = null
  // Última vez que llegó un delta de transcripción parcial — no se loguea
  // cada uno (saturaría el panel de diagnóstico), solo se usa para medir
  // cuánto tardó la transcripción final desde el último fragmento parcial.
  private ultimoDeltaTranscripcionMs: number | null = null
  // Detección automática de fin de turno (ver
  // lib/asistente/deteccionFinTurno.ts y programarEvaluacionFinTurno) —
  // ventana adaptativa CASO A/B, reiniciada en cada segmento nuevo.
  private temporizadorFinTurno: ReturnType<typeof setTimeout> | null = null
  // Respaldo CASO D — techo largo de silencio total, independiente de
  // la ventana adaptativa de arriba (ver SILENCIO_MAXIMO_MS).
  private temporizadorSilencio: ReturnType<typeof setTimeout> | null = null

  // Verdadero solo cuando hay audio hablado que el servidor todavía NO
  // comiteó por su cuenta (entre 'speech_started' y el próximo
  // 'input_audio_transcription.completed/failed', que es la señal de que
  // YA hubo un commit — automático o manual — para ese fragmento).
  // finalizarTurno() solo manda 'input_audio_buffer.commit' cuando esto es
  // true: es la validación previa que evita el error "buffer too small"
  // en vez de solo reaccionar a él, y de paso evita la espera de red
  // completa en el caso normal (el VAD ya había comiteado momentos antes).
  private huboAudioSinConfirmar = false
  // Evita que la detección de fin de turno dispare finalizarTurno() dos
  // veces en paralelo (por ejemplo, si el techo de silencio y la
  // ventana adaptativa vencieran casi al mismo tiempo) — eso mandaría
  // dos turnos del mismo texto.
  private finalizandoTurno = false
  // CORRECCIÓN AISLADA — "evitar envío prematuro y fragmentación del
  // dictado de voz": CAUSA RAÍZ real de "la segunda parte del dictado
  // quedó en el input y nunca se envió" — finalizarTurno() espera la
  // respuesta COMPLETA (enviarComoMensaje = AsistenteService.
  // enviarMensaje solo resuelve cuando el streaming entero terminó),
  // así que finalizandoTurno sigue en true por 1-varios segundos
  // reales. Si el docente sigue hablando y ESE fragmento nuevo termina
  // de transcribirse y programa su propio cierre MIENTRAS el turno
  // anterior todavía sigue esperando esa respuesta, el guard de arriba
  // antes simplemente descartaba la llamada (`return` sin más) — el
  // texto ya acumulado (ej. "y unos dibujos bonitos para el examen")
  // se quedaba huérfano para siempre, nadie volvía a intentar
  // mandarlo. Este temporizador reintenta solo, sin perder nada: si al
  // reintentar ya no queda texto nuevo que mandar (el turno anterior
  // ya se resolvió y este era justo ese mismo turno), finalizarTurno()
  // ya sabe no hacer nada (ver el `if (!textoFinal) return` de abajo)
  // — nunca produce un envío duplicado.
  private reintentoFinTurno: ReturnType<typeof setTimeout> | null = null
  // Fragmentación del dictado (carrera real en E2E): el docente retoma la
  // frase ANTES de que llegue la transcripción del segmento anterior; esa
  // transcripción armaba el cierre adaptativo con el docente todavía
  // hablando y se enviaba solo el fragmento previo. docenteHablando cubre
  // ese tramo (speech_started → speech_stopped del VAD del servidor): con
  // el docente hablando, el cierre no se ejecuta; lo vuelve a programar la
  // transcripción del segmento nuevo. generacionCierre/cierreAbierto cubren
  // la otra ventana: si retoma mientras finalizarTurno() espera el commit,
  // ese intento se invalida sin enviar ni limpiar nada. Una vez llamado
  // enviarComoMensaje, el turno ya salió: no se fusiona (interrupción de
  // siempre).
  private docenteHablando = false
  private generacionCierre = 0
  private cierreAbierto: number | null = null

  // «Léemelo» (V1): lectura local del último artefacto, sin Chat. Cada
  // segmento es un response.create con conversation:'none' (no entra a la
  // conversación de Realtime ni la usa como contexto). El siguiente se pide
  // solo tras el fin audible (output_audio_buffer.stopped) del actual, con
  // «Hablando» sostenido hasta el último. La voz del docente la corta (Alto
  // o cualquier frase) y deja la posición guardada para una futura V2
  // («Sigue»); hoy un nuevo «Léemelo» empieza desde el principio.
  private obtenerArtefacto: ((tipo: TipoArtefactoLectura | null) => ArtefactoParaLectura | null) | null = null
  private lectura: LecturaArtefacto | null = null
  private generacionLectura = 0
  private posicionLecturaInterrumpida: { mensajeId: string | null; indice: number } | null = null
  private vigilanteLectura: ReturnType<typeof setTimeout> | null = null
  // Respuestas de lectura ya superadas: sus eventos tardíos no tocan el estado.
  private respuestasLectura = new Set<string>()
  // Cortada antes de conocer su response_id: si esa respuesta llega a
  // crearse, se cancela al momento.
  private lecturaPorCancelar: number | null = null

  // Cancelación diferida: la consolidación del turno (finalizarTurno) y su
  // entrega al Chat (entregarTurno) van por separado. Mientras una entrega
  // está en vuelo el docente puede volver a hablar: el audio se corta al
  // instante, pero la petición solo se cancela si se consolida una
  // intervención nueva (sustitución) o un «Alto». Una respuesta que llega
  // mientras el docente habla se muestra completa en el Chat y solo se
  // pospone su lectura (lecturaPendiente); se lee si la voz nueva no se
  // consolida y se descarta si se consolida otra intervención.
  private generacionEntrega = 0
  // respondida: su respuesta ya llegó (reproducirRespuestaEnVoz); deja de
  // mostrarse «Pensando» por ella. silenciada: el docente pidió «Léemelo»
  // mientras estaba en vuelo; su respuesta queda en el Chat, sin leerse.
  private entregaEnVuelo: { id: number; terminada: Promise<void>; respondida: boolean; silenciada: boolean } | null = null
  private lecturaPendiente: string | null = null

  // Telemetría acústica: describe cada segmento con las estadísticas que
  // WebRTC ya calcula para el micrófono (ver lib/asistente/telemetriaAcustica.ts).
  // Se mide siempre (las mismas lecturas de getStats de la superficie); solo
  // decide la aceptación de intervenciones breves (aceptacionVoz.ts). El
  // detalle completo se muestra solo con ?voiceDebug=1.
  private segmentosAcusticos = new Map<string, SegmentoAcustico>()
  private generacionSegmentoAcustico = 0
  private fondoAcustico: FondoRuido = fondoVacio()
  private muestraFondoPrevia: MuestraMicrofono | null = null
  private finLecturaMs: number | null = null
  private ultimaParadaMs: number | null = null
  // Aceptación de intervenciones (lib/asistente/aceptacionVoz.ts): la misma
  // medición acústica, ahora siempre activa, decide si una intervención
  // BREVE es voz real. evidenciaTurno: segmentos del turno en curso;
  // historialVoz: energía de las frases aceptadas (voz habitual del docente);
  // descartesPendientes: se informan con la siguiente solicitud (sin texto).
  private evidenciaTurno: Promise<EvidenciaSegmento | null>[] = []
  // La voz de ESTE turno interrumpió una salida (lectura, respuesta o
  // Léemelo): una parada se ejecuta de inmediato, sin esperar el cierre.
  private salidaInterrumpida = false
  private historialVoz: number[] = []
  private descartesPendientes: NonNullable<ObservacionVoz['descartadas']> = []

  private registrar(etapa: string, detalle: unknown) {
    console.log(`[VOZ][${etapa}]`, detalle)
  }

  // Último paso (de cualquier resultado) registrado por debug() — "qué
  // fue lo último que pasó antes de la falla", sin tener que mantener a
  // mano una tabla de qué checkpoint corresponde a qué sub-etapa de
  // conectarWebRTC() (ver capturarErrorArranque).
  private ultimoCheckpoint: { paso: string; resultado: string; detalle?: string } | null = null

  // Marcas de tiempo del turno en curso (ver "Medir con precisión el
  // pipeline de voz antes de optimizar") — SOLO medición sobre eventos
  // que ya existen, cero esperas/timeouts/polling nuevos. Se reinicia
  // en cada turno nuevo (ver 'input_audio_buffer.speech_started').
  private marcasTurno: Record<string, number> = {}
  // Identificador corto del turno en curso — solo para correlacionar
  // los logs de este cliente con los de /api/chat (turnId viaja en el
  // body, ver enviarComoMensaje) en ?voiceDebug=1 y en vercel logs.
  // Nunca contiene datos del docente ni del alumno.
  private turnoId: string | null = null
  // Bandera de diagnóstico — misma que ?voiceDebug=1 del cliente,
  // reenviada a /api/chat para activar su telemetría detallada. Se lee
  // una sola vez al conectar; false en uso normal (nunca corre
  // console.log de más).
  private voiceDebugActivo = false
  // Identificador corto de ESTA instancia del motor (una por activación del
  // modo voz): correlaciona en los logs del token sus intentos de conexión.
  private readonly sesionVoz = Math.random().toString(36).slice(2, 8)

  // Reporte final del turno (ver "Medir con precisión el pipeline de
  // voz antes de optimizar") — SOLO con voiceDebugActivo, para no
  // agregar ruido en uso normal. El desglose de intención/herramienta/
  // Claude vive en los logs del SERVIDOR (mismo turnId, buscar en
  // vercel logs [VOZ-TELEMETRIA]) — desde el cliente solo se puede medir
  // el tramo completo de ida y vuelta a /api/chat, no sus etapas
  // internas.
  private reportarTelemetriaTurno() {
    if (!this.voiceDebugActivo) return
    const m = this.marcasTurno
    const tramo = (desde: string, hasta: string) => (m[desde] && m[hasta] ? `${m[hasta] - m[desde]}ms` : 'n/d')
    const resumen = [
      `TURN ID: ${this.turnoId}`,
      `VAD cierre: ${tramo('voice:speech_started', 'voice:turn_committed')}`,
      `Transcripción: ${tramo('voice:turn_committed', 'voice:transcript_final')}`,
      `Ida y vuelta a /api/chat (intención+herramienta+Claude+red — ver [VOZ-TELEMETRIA] en vercel logs con este mismo turnId): ${tramo('chat:request_started', 'chat:response_received_by_client')}`,
      `TTS solicitado: ${tramo('chat:response_received_by_client', 'tts:request_started')}`,
      `Primer audio: ${tramo('tts:request_started', 'playback:started')}`,
      `TOTAL HASTA PRIMER SONIDO: ${tramo('voice:speech_started', 'playback:started')}`,
      `Duración de la reproducción: ${tramo('playback:started', 'playback:finished')}`,
    ].join('\n')
    this.debug('telemetria:resumen_turno', 'info', resumen)
    this.registrar('telemetria-resumen', resumen)
  }

  private marcarLatencia(nombre: string) {
    const ahora = Date.now()
    const previas = Object.values(this.marcasTurno)
    const anterior = previas.length > 0 ? Math.max(...previas) : null
    this.marcasTurno[nombre] = ahora
    this.debug(nombre, 'info', anterior !== null ? `turno=${this.turnoId} · +${ahora - anterior}ms` : `turno=${this.turnoId} · inicio del turno`)
  }

  // Un paso del diagnóstico ?voiceDebug=1 (ver AsistentePanel). Siempre
  // se emite — es barato (un evento más al mismo bus que ya existe) y
  // AsistenteService simplemente lo ignora si el panel de debug no está
  // activo. "detalle" nunca debe llevar el token/clave real, solo
  // estados, códigos HTTP o el mensaje de error real.
  private debug(paso: string, resultado: 'ok' | 'error' | 'info', detalle?: string) {
    this.registrar(`debug:${paso}`, detalle ?? resultado)
    this.ultimoCheckpoint = { paso, resultado, detalle }
    this.emitir({ tipo: 'debug-paso', paso, resultado, detalle, ms: Date.now() })
  }

  // Extrae "HTTP 500" / "cuerpo real" del texto de mensaje — todos los
  // Error de este archivo que vienen de una respuesta HTTP usan el
  // mismo formato `HTTP ${status}: ${cuerpo}` (ver intentarConexionConReintentos
  // y conectarWebRTC), así que no hace falta un tipo de error nuevo
  // para separar ambos campos.
  private extraerHttpDeMensaje(mensaje: string): { status: string | null; body: string | null } {
    const m = mensaje.replace(/\n/g, ' ').match(/^HTTP (\d+)[^:]*:?\s*(.*)$/)
    if (!m) return { status: null, body: null }
    return { status: m[1], body: m[2]?.slice(0, 300) || null }
  }

  // Panel técnico TEMPORAL visible en el propio iPhone sin ?voiceDebug=1
  // (ver "Capturar el error real de arranque de voz directamente desde
  // el iPhone") — se llama justo ANTES de cada throw new
  // ErrorEtapaVoz(...), mientras this.pc/this.canal todavía existen
  // (antes de que limpiarConexionParcial()/cancelarConexion() los
  // pongan en null), para que el estado real de WebRTC en el momento
  // exacto del fallo quede capturado.
  private capturarErrorArranque(etapa: string, err: unknown) {
    const e = err instanceof Error ? err : null
    const mensaje = e?.message || describirError(err)
    const { status, body } = this.extraerHttpDeMensaje(mensaje)
    const checkpointPrevio = this.ultimoCheckpoint
      ? `${this.ultimoCheckpoint.paso} (${this.ultimoCheckpoint.resultado}${this.ultimoCheckpoint.detalle ? `: ${this.ultimoCheckpoint.detalle.slice(0, 120)}` : ''})`
      : null

    const datos: DiagnosticoArranqueVoz = {
      buildId: BUILD_ID,
      etapa,
      ultimoCheckpoint: checkpointPrevio,
      errorName: e?.name || 'desconocido',
      errorMessage: mensaje,
      httpStatus: status,
      responseBody: body,
      connectionState: this.pc?.connectionState ?? 'sin-pc',
      iceConnectionState: this.pc?.iceConnectionState ?? 'sin-pc',
      dataChannelState: this.canal?.readyState ?? 'sin-canal',
    }
    this.emitir({ tipo: 'diagnostico-arranque-voz', datos })

    // Se conserva también en el bus de ?voiceDebug=1, ahora con el
    // mismo detalle completo — útil cuando SÍ hay Mac/consola a mano.
    this.debug('voice:start_error', 'error', [
      `etapa=${etapa}`,
      `name=${datos.errorName}`,
      `message=${datos.errorMessage}`,
      `httpStatus=${status ?? 'n/a'}`,
      `connectionState=${datos.connectionState}`,
      `iceConnectionState=${datos.iceConnectionState}`,
      `dataChannelState=${datos.dataChannelState}`,
    ].join(' · '))
    // El stack completo solo a consola — es largo y el panel visible
    // está pensado para leerse en la pantalla de un teléfono.
    if (e?.stack) this.registrar('voice:start_error-stack', e.stack)
  }

  // Lanza ConexionCanceladaError si, mientras se esperaba el último await,
  // este intento dejó de ser el vigente (cancelarConexion()/detener()
  // avanzaron idIntentoActual). Se llama después de CADA await de la
  // secuencia de conexión — es lo que evita que un fetch o un timeout que
  // resuelve tarde pise el estado de un intento nuevo o de una cancelación,
  // que es la causa real del indicador que se queda girando.
  private verificarIntentoVigente(idIntento: number) {
    if (idIntento !== this.idIntentoActual) throw new ConexionCanceladaError()
  }

  // AbortController con un techo de tiempo propio — cubre el caso real de
  // una red que ni conecta ni falla explícitamente (algunas redes
  // celulares restrictivas simplemente descartan paquetes en silencio),
  // donde un fetch sin límite se queda colgado para siempre y el
  // indicador nunca se apaga. cancelarConexion() también aborta este
  // mismo controlador para cortar de inmediato un fetch en vuelo.
  private crearControladorConTimeout(ms: number): AbortController {
    const controlador = new AbortController()
    const limite = setTimeout(() => controlador.abort(new Error(`Tiempo de espera agotado (${ms}ms)`)), ms)
    controlador.signal.addEventListener('abort', () => clearTimeout(limite), { once: true })
    this.controladorAbort = controlador
    return controlador
  }

  // Cancela el intento de conexión en curso (segundo toque del botón
  // mientras conectaba, o el panel se desmonta a mitad de la conexión):
  // invalida el intento vigente, corta cualquier fetch en vuelo, y limpia
  // absolutamente todo lo que se haya alcanzado a crear. No es un error —
  // AsistenteService lo trata como una vuelta silenciosa a idle.
  cancelarConexion() {
    this.idIntentoActual++
    this.controladorAbort?.abort()
    this.limpiarConexionParcial()
    this.stream?.getTracks().forEach(pista => pista.stop())
    this.stream = null
  }

  // Llamado por AsistenteService justo después de construir este motor,
  // antes de iniciar() — ver activarModoVoz(). No forma parte de
  // MotorConversacional (lib/asistente/tipos.ts): es específico de este
  // motor, igual que enviarAudio.
  establecerCanalDeTexto(fn: (texto: string, turnId?: string, voiceDebug?: boolean, observacion?: ObservacionVoz) => Promise<void>) {
    this.enviarComoMensaje = fn
  }

  // Ver comentario junto a interrumpirTexto (campo privado).
  establecerInterruptorTexto(fn: (motivo: 'cancelada' | 'sustituida') => void) {
    this.interrumpirTexto = fn
  }

  // Ver comentario junto a coordinacion (campo privado).
  // contexto: ¿el asistente dejó una pregunta o confirmación pendiente? (un
  // «sí»/«no» breve es entonces una respuesta esperada).
  establecerCoordinacion(c: { politica: (breve: boolean) => PoliticaIntervencion; encolar: (texto: string, turnId: string | undefined, breve: boolean) => void; contexto?: () => { preguntaPendiente: boolean } }) {
    this.coordinacion = c
  }

  // Entrega de una intervención que esperaba en la cola del coordinador
  // (sale cuando la operación anterior llegó a su estado terminal).
  entregarEnEspera(texto: string, turnId?: string, breve = false): Promise<void> {
    this.emitir({ tipo: 'estado-escucha', estado: 'pensando' })
    return this.entregarTurno(texto, turnId, { breve, aceptacion: breve ? 'evidencia_suficiente' : 'frase', diferida: true })
  }

  // «Léemelo»: AsistenteService entrega el último artefacto en pantalla.
  establecerLectorArtefactos(fn: (tipo: TipoArtefactoLectura | null) => ArtefactoParaLectura | null) {
    this.obtenerArtefacto = fn
  }

  // «Contéstame la pregunta»: AsistenteService resuelve el referente en la
  // conversación activa (lib/asistente/aceptacionVoz.ts). respondida: la
  // respuesta ya existente, que se vuelve a leer aquí (mismo ciclo que
  // «Léemelo»); sin_respuesta: la solicitud que quedó sin contestar.
  establecerRecuperacion(fn: () => RecuperacionVoz | null) {
    this.obtenerRecuperacion = fn
  }

  // herramientas: parte de la interfaz MotorConversacional compartida
  // con MotorTextoClaude — este motor ya no las usa para nada (ver
  // "Rediseñar el modo voz como conversación continua": Realtime nunca
  // ejecuta Herramientas, ni siquiera las conoce).
  async iniciar(contexto: ContextoAplicacion, _herramientas: Herramienta[]) {
    const idIntento = ++this.idIntentoActual
    this.contexto = contexto
    this.ultimoCheckpoint = null
    this.voiceDebugActivo = typeof window !== 'undefined' && new URLSearchParams(window.location.search).get('voiceDebug') === '1'
    this.emitir({ tipo: 'estado', estado: 'conectando' })
    this.registrar('0-inicio', 'Activando modo voz')

    if (typeof window === 'undefined' || typeof RTCPeerConnection === 'undefined') {
      throw new ErrorEtapaVoz('3-webrtc-no-soportado', 'Este navegador no tiene RTCPeerConnection.')
    }
    if (!navigator.mediaDevices?.getUserMedia) {
      throw new ErrorEtapaVoz('1-permiso-microfono', 'navigator.mediaDevices.getUserMedia no existe en este navegador.')
    }

    // --- Etapa 3 (autenticación docente) — ANTES del micrófono ---
    // Sin sesión no se pide permiso ni se abre ninguna pista. Solo el
    // access_token: perfil y contexto los relee /api/chat en cada turno.
    // getSession() ya renueva un token vencido si la sesión es recuperable
    // (supabase-js); aquí solo se distingue el resultado, sin reintentos:
    //   error            → no se pudo verificar (red/Supabase), no es logout;
    //   sin access_token → no hay sesión en este origen;
    //   access_token     → sigue el flujo de siempre.
    let sesionLeida: Awaited<ReturnType<typeof supabase.auth.getSession>>
    try {
      sesionLeida = await supabase.auth.getSession()
    } catch (err) {
      sesionLeida = { data: { session: null }, error: err as never }
    }
    if (sesionLeida.error) {
      this.registrar('3-sesion-docente-error', sesionLeida.error)
      this.capturarErrorArranque(ETAPA_SESION_NO_VERIFICABLE, sesionLeida.error)
      throw new ErrorEtapaVoz(ETAPA_SESION_NO_VERIFICABLE, sesionLeida.error)
    }
    if (!sesionLeida.data.session?.access_token) {
      const sinSesion = new Error('No hay sesión activa en este origen (getSession sin access_token y sin error).')
      this.registrar('3-sesion-docente-error', sinSesion)
      this.capturarErrorArranque(ETAPA_SIN_SESION, sinSesion)
      throw new ErrorEtapaVoz(ETAPA_SIN_SESION, sinSesion)
    }
    const accessToken = sesionLeida.data.session.access_token
    this.registrar('3-sesion-docente', `Sesión válida (${sesionLeida.data.session.user?.email || 'sin email'})`)
    this.verificarIntentoVigente(idIntento)

    // A partir de aquí se adquieren recursos (micrófono, PeerConnection,
    // canal, elemento de audio): cualquier fallo los libera TODOS antes de
    // propagarse — nunca queda el micrófono abierto por un arranque fallido.
    try {
      // --- Etapas 1 y 2: permiso + captura de audio (solo con sesión válida). ---
      this.debug('voice:permission_requested', 'info')
      try {
        // Constraints explícitas (no confiar en el default del navegador):
        // sin cancelación de eco, el micrófono capta la propia voz del
        // asistente saliendo por la bocina y el VAD la interpreta como el
        // docente interrumpiendo — cancela la respuesta a medias y dispara
        // una nueva, que es exactamente el patrón de "se corta y llega
        // otra respuesta" reportado.
        this.stream = await navigator.mediaDevices.getUserMedia({
          audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true },
        })
        this.registrar('1-2-microfono', `Permiso concedido, ${this.stream.getAudioTracks().length} pista(s) de audio`)
        this.debug('voice:permission_granted', 'ok')
        const pista = this.stream.getAudioTracks()[0]
        this.debug('voice:media_stream_created', 'ok', `${this.stream.getAudioTracks().length} pista(s), readyState=${pista?.readyState}`)
      } catch (err) {
        // err aquí es típicamente un DOMException real de getUserMedia —
        // describirError ya extrae err.name (NotAllowedError, NotFoundError,
        // NotReadableError, AbortError, SecurityError...) y err.message tal
        // cual, nunca un texto genérico inventado.
        this.registrar('1-2-microfono-error', err)
        this.capturarErrorArranque('1-2-microfono', err)
        throw new ErrorEtapaVoz('1-2-microfono', err)
      }
      this.verificarIntentoVigente(idIntento)


      // --- Techo duro para TODA la secuencia de token + WebRTC + canal de
      // datos (con sus reintentos incluidos): si no se completó en ese
      // tiempo, se cancela todo y se vuelve a idle en vez de dejar el
      // indicador girando a la espera de un timeout interno más largo. El
      // caso de éxito real nunca se acerca a este techo (conexiones limpias
      // observadas en pruebas: 1.8-2.3s de punta a punta).
      //
      // CAUSA RAÍZ real de "No se pudo conectar la voz" en cuanto se
      // presiona el micrófono (ver "Auditar el arranque de la sesión de
      // voz"): este techo estaba en 12000ms, pero la SUMA de los propios
      // timeouts internos de una sola conexión ya alcanza hasta 29000ms
      // (token 8000 + espera de ICE gathering 3000 + POST del SDP 8000 +
      // apertura del canal de datos 10000) — el techo global mataba la
      // conexión ANTES de que sus propias etapas hubieran tenido chance de
      // completarse en cualquier red que no fuera excelente (datos
      // móviles, wifi de escuela), y de paso eliminaba en la práctica el
      // segundo intento de intentarConexionConReintentos(): un primer
      // intento lento ya consumía casi todo el presupuesto, sin dejar
      // tiempo real para el reintento con token nuevo. 20000ms deja margen
      // para un intento completo realista y todavía un segundo intento
      // parcial si el primero falla rápido, sin llegar a los 58000ms del
      // peor caso absoluto de dos intentos completos (que sí sería
      // demasiado tiempo esperando con el indicador de "conectando").
      const TECHO_CONEXION_MS = 20000
      const promesaConexion = this.intentarConexionConReintentos(idIntento, accessToken)
      let temporizadorTecho: ReturnType<typeof setTimeout> | null = null
      const resultado = await Promise.race([
        promesaConexion.then(() => 'listo' as const),
        new Promise<'techo'>(resolve => { temporizadorTecho = setTimeout(() => resolve('techo'), TECHO_CONEXION_MS) }),
      ])
      if (temporizadorTecho) clearTimeout(temporizadorTecho)

      if (resultado === 'techo') {
        this.debug('techo-conexion', 'error', `No se completó en ${TECHO_CONEXION_MS / 1000}s`)
        this.registrar('techo-conexion', `No se completó en ${TECHO_CONEXION_MS}ms — cancelando`)
        this.cancelarConexion()
        // promesaConexion sigue corriendo en segundo plano — al cancelar ya
        // subió idIntentoActual, así que en cuanto llegue a su próximo
        // verificarIntentoVigente() va a rechazar sola con
        // ConexionCanceladaError. Nadie más la espera desde aquí en
        // adelante; sin este catch, ese rechazo tardío aparecería como una
        // promesa no manejada en la consola.
        promesaConexion.catch(() => {})
        this.capturarErrorArranque('techo-12s', new Error(`No se completó en ${TECHO_CONEXION_MS / 1000}s`))
        throw new ErrorEtapaVoz('techo-12s', `La conexión de voz no se completó en ${TECHO_CONEXION_MS / 1000} segundos.`)
      }

    } catch (err) {
      this.liberarRecursosArranque()
      throw err
    }
  }

  // Secuencia real de conexión (token efímero + WebRTC + canal de datos),
  // con un reintento completo si la primera conexión no llega a abrir el
  // canal. Aislada en su propio método para poder correr contra el techo
  // de 12s de iniciar() con Promise.race sin duplicar esa lógica.
  private async intentarConexionConReintentos(idIntento: number, accessToken: string): Promise<void> {
    // Un client secret efímero se considera consumido en cuanto se manda
    // en la oferta SDP, aunque el canal nunca haya llegado a abrir — por
    // eso el reintento pide uno nuevo en vez de reusar el mismo
    // (reusarlo haría fallar el segundo intento con un 401/400).
    const MAX_INTENTOS_CONEXION = 2
    for (let intento = 1; intento <= MAX_INTENTOS_CONEXION; intento++) {
      this.verificarIntentoVigente(idIntento)
      let clientSecret: string
      let model: string
      try {
        this.debug('voice:token_request_started', 'info', `intento ${intento}`)
        const controlador = this.crearControladorConTimeout(8000)
        // instrucciones: PERSONA_VOZ tal cual, sin contexto dinámico —
        // este motor ya no razona ni compone nada (ver "Rediseñar el
        // modo voz como conversación continua"), así que las mismas
        // reglas de lectura literal sirven para toda la sesión.
        // Ningún parámetro "herramientas": /api/realtime-token ya no
        // acepta ninguno — garantía a nivel de arquitectura de que
        // Realtime nunca puede ejecutar una Herramienta.
        const tokenRes = await fetch('/api/realtime-token', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            accessToken,
            instrucciones: PERSONA_VOZ,
            voz: VOZ,
            // Ciclo de vida (solo correlación de logs): qué motor y qué
            // intento pide el token — distingue un reintento de una sesión nueva.
            sesionVoz: this.sesionVoz,
            intento,
          }),
          signal: controlador.signal,
        })
        this.registrar('5-token-efimero', `POST /api/realtime-token -> HTTP ${tokenRes.status} (intento ${intento})`)
        // Nunca se asume JSON válido — si el body no parsea (ej. una
        // página de error HTML de un 500/502 de la plataforma), data
        // queda {} y el mensaje de abajo usa 'sin detalle del servidor'
        // en vez de reventar aquí mismo.
        const data = await tokenRes.json().catch(() => ({}))
        this.debug('voice:token_response_status', tokenRes.ok ? 'ok' : 'error', `HTTP ${tokenRes.status} · body=${JSON.stringify(data).slice(0, 300)}`)
        if (!tokenRes.ok) throw new Error(`HTTP ${tokenRes.status}: ${data.error || 'sin detalle del servidor'}`)
        if (!data.value) throw new Error('La respuesta del servidor no incluyó un client secret.')
        clientSecret = data.value
        model = data.model || MODELO_DEFECTO
        this.debug('voice:ephemeral_token_received', 'ok', `HTTP ${tokenRes.status}, modelo=${model}`)
      } catch (err) {
        this.verificarIntentoVigente(idIntento)
        this.registrar('5-token-efimero-error', err)
        this.capturarErrorArranque('5-token-efimero', err)
        throw new ErrorEtapaVoz('5-token-efimero', err)
      }
      this.verificarIntentoVigente(idIntento)

      try {
        await this.conectarWebRTC(clientSecret, model)
        this.verificarIntentoVigente(idIntento)
        this.registrar('8-listo', 'Modo voz completamente conectado')
        this.debug('voice:session_ready', 'ok')
        this.conexionEstablecida = true
        this.emitir({ tipo: 'estado', estado: 'activo' })
        return
      } catch (err) {
        if (err instanceof ConexionCanceladaError) throw err
        this.verificarIntentoVigente(idIntento)
        // Captura el diagnóstico ANTES de limpiarConexionParcial(), que
        // pone this.pc en null — si se hiciera después, connectionState/
        // iceConnectionState/signalingState ya no se podrían leer.
        if (intento >= MAX_INTENTOS_CONEXION) this.capturarErrorArranque('6-7-conexion-webrtc', err)
        this.limpiarConexionParcial()
        if (intento >= MAX_INTENTOS_CONEXION) {
          this.registrar('6-7-error', err)
          throw new ErrorEtapaVoz('6-7-conexion-webrtc', err)
        }
        // Mientras quede un reintento disponible, esto NUNCA debe llegar
        // al docente como error — sigue viendo el estado "conectando".
        this.registrar('6-7-reintento', `Intento ${intento} falló, reintentando con un token nuevo: ${describirError(err)}`)
      }
    }
  }

  private limpiarConexionParcial() {
    try { this.canal?.close() } catch { /* ya cerrado */ }
    try { this.pc?.close() } catch { /* ya cerrada */ }
    try {
      if (this.audioEl) this.audioEl.srcObject = null
      this.audioEl?.remove()
    } catch { /* ya desconectado del DOM */ }
    this.pc = null
    this.canal = null
    this.audioEl = null
  }

  // Arranque fallido en cualquier etapa posterior a la sesión: corta
  // fetches en vuelo y libera canal, PeerConnection, elemento de audio y
  // TODAS las pistas del micrófono. Idempotente (detener() o
  // cancelarConexion() posteriores no hacen nada de más).
  private liberarRecursosArranque() {
    try { this.controladorAbort?.abort() } catch { /* ya abortado */ }
    this.limpiarConexionParcial()
    try { this.stream?.getTracks().forEach(pista => pista.stop()) } catch { /* pistas ya detenidas */ }
    this.stream = null
  }

  // Nivel aproximado (0–1) del micrófono (media-source) y de la voz que se
  // reproduce (inbound-rtp), tal como WebRTC ya lo calcula en getStats().
  // Solo lectura: no abre AudioContext ni toca la ruta de audio. null en
  // cada lado que el navegador no reporte.
  async nivelesAudio(): Promise<{ entrada: number | null; salida: number | null }> {
    const pc = this.pc
    let entrada: number | null = null
    let salida: number | null = null
    if (!pc || pc.connectionState !== 'connected') return { entrada, salida }
    const silencioAlPedir = this.enSilencioParaFondo()
    const generacion = this.generacionSegmentoAcustico
    const stats = await pc.getStats()
    this.medirFondoAcustico(stats, silencioAlPedir && generacion === this.generacionSegmentoAcustico)
    stats.forEach((s: { type?: string; kind?: string; audioLevel?: unknown }) => {
      if (s.kind !== 'audio' || typeof s.audioLevel !== 'number') return
      if (s.type === 'media-source') entrada = s.audioLevel
      else if (s.type === 'inbound-rtp') salida = s.audioLevel
    })
    return { entrada, salida }
  }

  // --- Telemetría acústica (siempre; decide solo la aceptación de breves) ---

  // Estado real del motor en este instante (no el último emitido).
  private estadoSegmentoAcustico(): EstadoSegmento {
    if (this.lectura) return 'hablando-lectura'
    if (this.respondiendoActivo || this.esperandoFinAudible) return 'hablando'
    if (this.finalizandoTurno) return 'pensando'
    return 'escuchando'
  }

  private enSilencioParaFondo(): boolean {
    return !this.docenteHablando && this.estadoSegmentoAcustico() === 'escuchando'
  }

  private contextoSegmentoAcustico(): ContextoSegmento {
    const ahora = Date.now()
    return {
      estado: this.estadoSegmentoAcustico(),
      msDesdeFinLectura: this.lectura || this.finLecturaMs === null ? null : ahora - this.finLecturaMs,
      msDesdeAlto: this.ultimaParadaMs === null ? null : ahora - this.ultimaParadaMs,
    }
  }

  // Una lectura del micrófono. Nunca lanza: sin conexión, sin media-source
  // o con getStats() fallando devuelve una muestra «no disponible».
  private async muestraMicrofono(): Promise<MuestraMicrofono> {
    const pc = this.pc
    if (!pc || pc.connectionState !== 'connected') return muestraNoDisponible(Date.now(), 'sin conexión WebRTC')
    try {
      return leerMuestraMicrofono(await pc.getStats(), Date.now())
    } catch (err) {
      return muestraNoDisponible(Date.now(), `getStats falló: ${err instanceof Error ? err.message : String(err)}`)
    }
  }

  // Ruido de fondo con las MISMAS lecturas de getStats() de la superficie
  // (nivelesAudio): solo intervalos entre dos lecturas consecutivas en
  // «Te escucho» sin voz. Cualquier otra lectura corta la continuidad.
  private medirFondoAcustico(stats: RTCStatsReport, enSilencio: boolean) {
    try {
      if (!enSilencio || !this.enSilencioParaFondo()) { this.muestraFondoPrevia = null; return }
      const actual = leerMuestraMicrofono(stats as unknown as Parameters<typeof leerMuestraMicrofono>[0], Date.now())
      if (!actual.disponible) { this.muestraFondoPrevia = null; return }
      this.fondoAcustico = acumularFondo(this.fondoAcustico, this.muestraFondoPrevia, actual)
      this.muestraFondoPrevia = actual
    } catch { this.muestraFondoPrevia = null }
  }

  private iniciarSegmentoAcustico(evento: EventoServidor, contexto: ContextoSegmento) {
    this.generacionSegmentoAcustico++
    this.muestraFondoPrevia = null
    const itemId = typeof evento.item_id === 'string' ? evento.item_id : null
    const clave = itemId ?? `segmento-${this.generacionSegmentoAcustico}`
    this.segmentosAcusticos.set(clave, {
      turnoId: this.turnoId,
      itemId,
      contexto,
      fondo: resumirFondo(this.fondoAcustico),
      audioStartMs: typeof evento.audio_start_ms === 'number' ? evento.audio_start_ms : null,
      audioEndMs: null,
      inicio: this.muestraMicrofono(),
      fin: null,
    })
    // Solo para diagnóstico: nunca crece sin límite.
    while (this.segmentosAcusticos.size > 8) {
      const primera = this.segmentosAcusticos.keys().next().value
      if (primera === undefined) break
      this.segmentosAcusticos.delete(primera)
    }
  }

  // Por item_id; sin él, el segmento abierto más reciente (speech_stopped)
  // o el más antiguo (las transcripciones llegan en orden).
  private buscarSegmentoAcustico(evento: EventoServidor, masReciente: boolean): [string, SegmentoAcustico] | null {
    const itemId = typeof evento.item_id === 'string' ? evento.item_id : null
    if (itemId && this.segmentosAcusticos.has(itemId)) return [itemId, this.segmentosAcusticos.get(itemId) as SegmentoAcustico]
    const entradas = [...this.segmentosAcusticos.entries()]
    if (masReciente) return [...entradas].reverse().find(([, s]) => !s.fin) ?? null
    return entradas[0] ?? null
  }

  private marcarFinSegmentoAcustico(evento: EventoServidor) {
    const encontrado = this.buscarSegmentoAcustico(evento, true)
    if (!encontrado || encontrado[1].fin) return
    const s = encontrado[1]
    s.audioEndMs = typeof evento.audio_end_ms === 'number' ? evento.audio_end_ms : null
    s.fin = this.muestraMicrofono()
  }

  // Evidencia acústica del segmento (null si no se registró su inicio).
  // Nunca lanza ni retrasa el turno: las lecturas ya están en camino.
  private cerrarSegmentoAcustico(evento: EventoServidor, texto: string): Promise<EvidenciaSegmento | null> {
    const encontrado = this.buscarSegmentoAcustico(evento, false)
    if (!encontrado) {
      if (this.voiceDebugActivo) this.debug('turno-evidencia-acustica', 'info', `texto=${texto}
segmento sin speech_started registrado — métricas no_disponible`)
      return Promise.resolve(null)
    }
    const [clave, s] = encontrado
    this.segmentosAcusticos.delete(clave)
    const origenFin = s.fin ? 'speech_stopped' : 'transcripcion'
    const fin = s.fin ?? this.muestraMicrofono()
    return Promise.all([s.inicio, fin]).then(([inicio, final]) => {
      const metricas = calcularMetricasSegmento(inicio, final, s.audioStartMs, s.audioEndMs, s.fondo)
      if (this.voiceDebugActivo) this.debug('turno-evidencia-acustica', 'info', formatearEvidenciaAcustica({
        turnoId: s.turnoId, itemId: s.itemId ?? (typeof evento.item_id === 'string' ? evento.item_id : null),
        texto, contexto: s.contexto, origenFin, inicio, fin: final, metricas, fondo: s.fondo,
      }))
      return { metricas, contexto: s.contexto, fondo: s.fondo }
    }).catch(() => null)
  }

  // Decide si la intervención consolidada sale (lib/asistente/aceptacionVoz.ts).
  // Solo espera evidencia para intervenciones breves, con un plazo corto.
  private async decidirIntervencion(texto: string, evidencias: Promise<EvidenciaSegmento | null>[]): Promise<{ decision: DecisionIntervencion; segmentos: EvidenciaSegmento[] }> {
    if (!esIntervencionBreve(texto)) {
      return { decision: { aceptar: true, motivo: 'frase' }, segmentos: [] }
    }
    const plazo = new Promise<null>((r) => setTimeout(() => r(null), ESPERA_EVIDENCIA_ACUSTICA_MS))
    const segmentos = (await Promise.all(evidencias.map((e) => Promise.race([e, plazo])))).filter((e): e is EvidenciaSegmento => e !== null)
    const decision = decidirAceptacion({ texto, segmentos, referenciaVoz: referenciaVoz(this.historialVoz), preguntaPendiente: this.coordinacion?.contexto?.().preguntaPendiente ?? false })
    return { decision, segmentos }
  }

  // Una sola conexión WebRTC completa: PeerConnection, pista de audio
  // remota, canal de datos, oferta/respuesta SDP y espera a que el canal
  // abra. Aislado en su propio método para poder reintentarlo entero
  // (con una PeerConnection nueva) si el primer intento no llega a abrir
  // el canal.
  private async conectarWebRTC(clientSecret: string, model: string): Promise<void> {
    const pc = new RTCPeerConnection({ iceServers: ICE_SERVERS })
    this.pc = pc
    this.debug('voice:peer_connection_created', 'ok')

    let rechazarCanalListo: ((err: Error) => void) | null = null
    // Diagnóstico completo del ciclo de vida de la conexión — solo va a
    // la consola (registrar = console.log), nunca al chat. Sirve para
    // reconstruir exactamente en qué estado se quedó una conexión que
    // falló, sin tener que mostrarle nada técnico al docente.
    pc.onsignalingstatechange = () => this.registrar('4-signaling', pc.signalingState)
    pc.onicegatheringstatechange = () => {
      this.registrar('4-ice-gathering', pc.iceGatheringState)
    }
    pc.oniceconnectionstatechange = () => {
      this.registrar('4-ice', pc.iceConnectionState)
      this.debug('voice:connection_state', pc.iceConnectionState === 'failed' ? 'error' : 'info', `ice=${pc.iceConnectionState}`)
    }
    pc.onconnectionstatechange = () => {
      this.registrar('4-conexion', pc.connectionState)
      this.debug('voice:connection_state', pc.connectionState === 'failed' ? 'error' : 'info', `connection=${pc.connectionState}`)
      // No esperar los 10s completos si la conexión ya falló de plano —
      // esto es lo que hace que el reintento sea rápido en vez de que el
      // docente se quede viendo "conectando" sin necesidad.
      if (pc.connectionState === 'failed') {
        rechazarCanalListo?.(new Error('La conexión WebRTC falló (connectionState=failed).'))
      }
    }

    const audioEl = document.createElement('audio')
    audioEl.autoplay = true
    audioEl.setAttribute('playsinline', 'true')
    audioEl.style.display = 'none'
    document.body.appendChild(audioEl)
    this.audioEl = audioEl
    pc.ontrack = (evento) => {
      const pista = evento.streams[0]?.getAudioTracks()[0]
      this.debug('voice:audio_track_received', 'ok', `streamId=${evento.streams[0]?.id || 'sin-id'} trackState=${pista?.readyState || 'sin-track'}`)
      audioEl.srcObject = evento.streams[0]
      audioEl.play().then(
        () => this.debug('voice:playback_started', 'ok', 'play() resuelto correctamente'),
        err => this.debug('voice:output_error', 'error', `audioEl.play() rechazado: ${describirError(err)}`)
      )
    }

    const pistasAudio = this.stream!.getAudioTracks()
    this.registrar('2-pista-local', pistasAudio.map(t => `readyState=${t.readyState} enabled=${t.enabled} muted=${t.muted}`))
    pistasAudio.forEach(pista => pc.addTrack(pista, this.stream!))
    this.debug('voice:local_track_added', pistasAudio.length > 0 ? 'ok' : 'error', `${pistasAudio.length} pista(s)`)

    const canal = pc.createDataChannel('oai-events')
    this.canal = canal
    this.debug('datachannel-creado', 'ok', `readyState=${canal.readyState}`)
    canal.onmessage = (evento) => {
      // Un canal que ya no es el vigente (reintento o sesión anterior) nunca
      // entrega eventos a la sesión actual.
      if (this.canal !== canal) {
        this.registrar('evento-conexion-anterior', 'evento de un canal ya reemplazado — ignorado')
        return
      }
      try {
        this.manejarEventoServidor(JSON.parse(evento.data))
      } catch {
        // evento no-JSON del data channel: se ignora
      }
    }
    canal.onerror = (evento) => {
      this.registrar('7-canal-error', evento)
      // Solo se muestra al docente si esto pasa DESPUÉS de haber quedado
      // conectados alguna vez — durante el intento inicial (con o sin
      // reintento en curso) nunca debe verse como error en el chat.
      if (this.conexionEstablecida) {
        // El detalle técnico ("[7-canal-datos]") ya quedó registrado
        // arriba (ver registrar) para el panel ?voiceDebug=1 — el
        // docente solo debe ver un mensaje simple, ver ARQUITECTURA
        // MAESTRA, principio de ERRORES.
        this.emitir({ tipo: 'error', mensaje: 'Se perdió la conexión de voz. Toca para reintentar.' })
      }
    }
    canal.onclose = () => {
      this.registrar('7-canal-cerrado', 'Data channel cerrado')
      // CAUSA RAÍZ real de "la sesión aparentemente permanece abierta"
      // (ver "Confirmar arquitectura híbrida y corregir botón de colgar
      // y reproducción"): si el canal se cierra SOLO mientras el
      // docente solo está escuchando (sin que reproducirRespuestaEnVoz
      // ni ningún otro método lo detecte), antes nada le avisaba a
      // AsistenteService — modoVoz se quedaba en true para siempre, sin
      // ningún error visible, con la interfaz mostrando que sigue
      // escuchando aunque la conexión real ya haya muerto. Mismo
      // criterio que canal.onerror: solo se avisa si esto pasa DESPUÉS
      // de haber quedado conectados (nunca durante el intento inicial).
      if (this.conexionEstablecida) {
        this.debug('voice:output_error', 'error', 'DataChannel se cerró solo, fuera de un detener() explícito')
        this.emitir({ tipo: 'error', mensaje: 'Se perdió la conexión de voz. Toca para reintentar.' })
      }
    }

    const canalListo = new Promise<void>((resolve, reject) => {
      rechazarCanalListo = reject
      const limite = setTimeout(() => {
        // Diagnóstico completo del estado en el momento exacto del
        // timeout — esto es lo que hay que mirar en consola para saber
        // si el problema fue ICE (nunca conectó) o el propio canal
        // (ICE sí conectó pero el DataChannel se quedó en 'connecting').
        const diagnostico = {
          dataChannelReadyState: canal.readyState,
          signalingState: pc.signalingState,
          iceConnectionState: pc.iceConnectionState,
          iceGatheringState: pc.iceGatheringState,
          connectionState: pc.connectionState,
        }
        this.registrar('7-canal-timeout-diagnostico', diagnostico)
        this.debug('voice:data_channel_open', 'error', `timeout 10s — ${JSON.stringify(diagnostico)}`)
        reject(new Error('Tiempo de espera agotado (10s) esperando que abriera el canal de datos.'))
      }, 10000)
      canal.addEventListener('open', () => {
        clearTimeout(limite)
        this.registrar('7-canal-abierto', `Data channel abierto (readyState=${canal.readyState})`)
        this.debug('voice:data_channel_open', 'ok', `readyState=${canal.readyState}`)
        resolve()
      }, { once: true })
    })

    // Si la conexión falla antes de llegar a esperarla (oferta, SDP), su
    // rechazo por tiempo no debe quedar como promesa sin manejar.
    canalListo.catch(() => {})

    const offer = await pc.createOffer()
    this.debug('voice:offer_created', 'ok')
    await pc.setLocalDescription(offer)
    this.debug('localdescription-configurada', 'ok', `signalingState=${pc.signalingState}`)

    // CLAVE del bug real: /v1/realtime/calls NO es trickle-ICE — se manda
    // UNA sola oferta y se recibe UNA sola respuesta, sin forma de
    // agregar candidatos después. offer.sdp es el snapshot de
    // createOffer(), tomado ANTES de que arranque la recolección de
    // candidatos (esa recolección solo empieza al llamar
    // setLocalDescription, y los candidatos se van agregando aparte a
    // pc.localDescription, nunca al objeto "offer" original). En redes
    // simples (localhost, el entorno de pruebas) sirve igual porque casi
    // no hace falta más que el candidato local. En una red real de
    // celular o wifi con NAT, mandar la oferta sin los candidatos
    // reflexivos/relay puede impedir que el canal de datos llegue a
    // abrir — es la causa real del timeout reportado, no una casualidad
    // de temporización. Por eso se espera aquí a que termine (o venza un
    // techo corto) el ICE gathering antes de mandar la oferta.
    await this.esperarIceGatheringCompleto(pc)
    const sdpParaEnviar = pc.localDescription?.sdp || offer.sdp
    this.registrar(
      '6-oferta-sdp',
      `Oferta local lista (${sdpParaEnviar?.length || 0} bytes), ICE gathering=${pc.iceGatheringState}, candidatos=${resumirCandidatos(sdpParaEnviar)}`
    )
    this.debug('voice:offer_sent', 'info', `candidatos=${resumirCandidatos(sdpParaEnviar)}`)

    const controladorSdp = this.crearControladorConTimeout(8000)
    let respuestaSdp: Response
    try {
      respuestaSdp = await fetch(`https://api.openai.com/v1/realtime/calls?model=${model}`, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${clientSecret}`,
          'Content-Type': 'application/sdp',
        },
        body: sdpParaEnviar,
        signal: controladorSdp.signal,
      })
    } catch (err) {
      this.debug('voice:answer_received', 'error', describirError(err))
      throw err
    }
    this.registrar('6-respuesta-sdp', `POST /v1/realtime/calls -> HTTP ${respuestaSdp.status}`)
    if (!respuestaSdp.ok) {
      const textoError = await respuestaSdp.text().catch(() => '')
      this.debug('voice:answer_received', 'error', `HTTP ${respuestaSdp.status} · body=${textoError.slice(0, 300) || 'sin cuerpo de respuesta'}`)
      throw new Error(`HTTP ${respuestaSdp.status} de OpenAI: ${textoError.slice(0, 300) || 'sin cuerpo de respuesta'}`)
    }
    this.debug('voice:answer_received', 'ok', `HTTP ${respuestaSdp.status}`)
    const answerSdp = await respuestaSdp.text()
    this.registrar('6-respuesta-sdp-contenido', `candidatos remotos=${resumirCandidatos(answerSdp)}`)
    await pc.setRemoteDescription({ type: 'answer', sdp: answerSdp })
    this.registrar('6-respuesta-remota', 'setRemoteDescription OK')
    this.debug('voice:remote_description_set', 'ok', `signalingState=${pc.signalingState}`)

    await canalListo
  }

  // Techo de espera para el ICE gathering antes de mandar la oferta (ver
  // conectarWebRTC). En la enorme mayoría de redes termina en unos
  // cientos de ms; si alguna red rara nunca llega a 'complete', no vale
  // la pena bloquear la conexión por eso — se sigue con los candidatos
  // que ya se hayan reunido para ese momento.
  private esperarIceGatheringCompleto(pc: RTCPeerConnection): Promise<void> {
    if (pc.iceGatheringState === 'complete') return Promise.resolve()
    return new Promise<void>((resolve) => {
      const limite = setTimeout(() => {
        pc.removeEventListener('icegatheringstatechange', verificar)
        resolve()
      }, 3000)
      const verificar = () => {
        if (pc.iceGatheringState === 'complete') {
          clearTimeout(limite)
          pc.removeEventListener('icegatheringstatechange', verificar)
          resolve()
        }
      }
      pc.addEventListener('icegatheringstatechange', verificar)
    })
  }

  async detener() {
    this.registrar('detener', 'Cerrando modo voz')
    this.debug('voice:stop_started', 'ok')
    // Invalida cualquier intento de conexión que aún pudiera estar en
    // vuelo (ver verificarIntentoVigente) y corta cualquier fetch
    // pendiente — detener() puede llamarse mientras iniciar() todavía no
    // ha terminado (ver AsistenteService.activarModoVoz, red de
    // seguridad por si quedó un motor de voz vivo sin cerrar).
    this.idIntentoActual++
    this.controladorAbort?.abort()
    this.resolverCommitFinal = null
    this.huboAudioSinConfirmar = false
    this.finalizandoTurno = false
    // Evita que un reintento de finalizarTurno() programado (ver
    // REINTENTO_FIN_TURNO_MS) dispare tras colgar — sería un evento
    // tardío intentando mandar un mensaje a una sesión que ya cerró.
    if (this.reintentoFinTurno) { clearTimeout(this.reintentoFinTurno); this.reintentoFinTurno = null }
    this.cancelarTemporizadorFinTurno()
    if (this.temporizadorSilencio) { clearTimeout(this.temporizadorSilencio); this.temporizadorSilencio = null }
    this.leyendoRespuestaClaude = false
    // El usuario siempre tiene prioridad al cerrar: si había una
    // respuesta en curso, cancelarla explícitamente (evento nativo)
    // antes de tirar la conexión entera.
    if (this.respondiendoActivo && this.canal?.readyState === 'open') {
      try {
        this.enviarEventoCliente({ type: 'response.cancel' })
        this.debug('voice:response_cancelled', 'ok')
      } catch (err) {
        this.debug('voice:response_cancelled', 'error', describirError(err))
      }
    }
    this.conexionEstablecida = false
    // Cada paso de limpieza va en su propio try/catch — ver "Confirmar
    // arquitectura híbrida y corregir botón de colgar y reproducción":
    // antes, si UN solo paso (ej. canal.close()) lanzaba una excepción
    // real, TODOS los pasos siguientes (detener pistas, cerrar la
    // PeerConnection) se saltaban en seco, dejando recursos vivos y —
    // más grave — impidiendo que este método terminara de correr, lo
    // que a su vez impedía que AsistenteService.desactivarModoVoz()
    // llegara a notificar() a React.
    try {
      this.canal?.close()
      this.debug('voice:data_channel_closed', 'ok')
    } catch (err) {
      this.debug('voice:data_channel_closed', 'error', describirError(err))
    }
    try {
      this.pc?.getSenders().forEach(remitente => remitente.track?.stop())
      this.stream?.getTracks().forEach(pista => pista.stop())
      this.debug('voice:tracks_stopped', 'ok')
    } catch (err) {
      this.debug('voice:tracks_stopped', 'error', describirError(err))
    }
    try {
      this.pc?.close()
      this.debug('voice:peer_closed', 'ok')
    } catch (err) {
      this.debug('voice:peer_closed', 'error', describirError(err))
    }
    try {
      this.audioEl?.remove()
    } catch {
      // Elemento ya desconectado del DOM — no es un error real.
    }
    this.pc = null
    this.canal = null
    this.stream = null
    this.audioEl = null
    this.transcripcionRespuesta = ''
    this.transcripcionUsuarioParcial = ''
    this.transcripcionUsuarioAcumulada = ''
    this.segmentosTurno.clear()
    this.itemsCerrados.clear()
    // El contexto de interrupción nunca sobrevive a la sesión de voz.
    this.evidenciaTurno = []
    this.salidaInterrumpida = false
    this.esperaSegmentos = null
    this.respondiendoActivo = false
    this.olvidarReproduccion()
    this.docenteHablando = false
    this.cierreAbierto = null
    this.lectura = null
    this.lecturaPorCancelar = null
    this.respuestasLectura.clear()
    if (this.vigilanteLectura) { clearTimeout(this.vigilanteLectura); this.vigilanteLectura = null }
    this.segmentosAcusticos.clear()
    this.entregaEnVuelo = null
    this.lecturaPendiente = null
    this.fondoAcustico = fondoVacio()
    this.muestraFondoPrevia = null
    this.finLecturaMs = null
    this.ultimaParadaMs = null
    this.marcasTurno = {}
    this.debug('voice:state_idle', 'ok')
    this.emitir({ tipo: 'estado', estado: 'inactivo' })
  }

  // Parte de la interfaz MotorConversacional — se conserva el contexto
  // local por si algo lo necesita más adelante, pero ya no se manda
  // ningún session.update: las instrucciones de este motor (PERSONA_VOZ,
  // leer texto tal cual) nunca dependen de qué pantalla esté viendo el
  // docente, así que no hay nada dinámico que refrescar (ver "Rediseñar
  // el modo voz como conversación continua").
  actualizarContexto(contexto: ContextoAplicacion) {
    this.contexto = contexto
  }

  // Texto completo reconocido HASTA AHORA en esta sesión de dictado:
  // todos los segmentos ya finalizados (transcripcionUsuarioAcumulada)
  // más lo que se está transcribiendo en este momento
  // (transcripcionUsuarioParcial). Se emite como 'transcripcion-parcial'
  // en cada cambio para que AsistentePanel muestre la vista previa
  // completa (ver "Corregir envío prematuro de mensajes durante el
  // dictado por voz") — nunca solo el último fragmento, que perdía de
  // vista todo lo dicho antes de la pausa más reciente.
  private textoReconocidoHastaAhora(): string {
    // Por segmento, en orden temporal: el final si ya llegó, si no su parcial.
    if (this.segmentosTurno.size) {
      return this.segmentosOrdenados().map((x) => (x.final ?? x.parcial).trim()).filter(Boolean).join(' ')
    }
    if (!this.transcripcionUsuarioParcial) return this.transcripcionUsuarioAcumulada
    return this.transcripcionUsuarioAcumulada
      ? `${this.transcripcionUsuarioAcumulada} ${this.transcripcionUsuarioParcial}`
      : this.transcripcionUsuarioParcial
  }

  // --- Consolidación por segmento -------------------------------------

  private segmentosOrdenados(): SegmentoVoz[] {
    return [...this.segmentosTurno.values()].sort((a, b) => a.orden - b.orden)
  }

  private pendiente(x: SegmentoVoz) { return x.final === null && !x.fallido }

  // Sin item_id (eventos sin identidad): orden de llegada, después de los
  // que sí tienen posición temporal.
  private ordenPorLlegada() { return 1e12 + ++this.secuenciaSegmento }

  // Segmento de un evento de transcripción. Con item_id: el suyo (o uno
  // nuevo); sin item_id: el pendiente más antiguo (o uno nuevo). null si el
  // item pertenece a un turno ya cerrado (evento tardío).
  private segmentoDeEvento(evento: EventoServidor): SegmentoVoz | null {
    const id = typeof evento.item_id === 'string' ? evento.item_id : null
    if (id) {
      if (this.itemsCerrados.has(id)) return null
      let x = this.segmentosTurno.get(id)
      if (!x) {
        x = { clave: id, orden: this.ordenPorLlegada(), parcial: '', final: null, fallido: false }
        this.segmentosTurno.set(id, x)
      }
      return x
    }
    const pendienteMasAntiguo = this.segmentosOrdenados().find((x) => this.pendiente(x))
    if (pendienteMasAntiguo) return pendienteMasAntiguo
    const clave = `sin-id-${++this.secuenciaSegmento}`
    const x = { clave, orden: this.ordenPorLlegada(), parcial: '', final: null, fallido: false }
    this.segmentosTurno.set(clave, x)
    return x
  }

  private registrarInicioSegmento(evento: EventoServidor) {
    const id = typeof evento.item_id === 'string' ? evento.item_id : null
    if (id && this.itemsCerrados.has(id)) return
    const orden = typeof evento.audio_start_ms === 'number' ? evento.audio_start_ms : this.ordenPorLlegada()
    const clave = id ?? `sin-id-${++this.secuenciaSegmento}`
    const previo = this.segmentosTurno.get(clave)
    if (previo) { previo.orden = orden; return }
    this.segmentosTurno.set(clave, { clave, orden, parcial: '', final: null, fallido: false })
  }

  // Texto final del turno, ordenado por posición temporal.
  private reconstruirAcumulada(excepto?: SegmentoVoz): string {
    return this.segmentosOrdenados().filter((x) => x !== excepto && x.final).map((x) => x.final as string).join(' ')
  }

  // El turno se cerró (salió, se descartó o fue «Alto»): sus items quedan
  // cerrados y cualquier evento suyo que llegue después se ignora.
  private cerrarSegmentosTurno() {
    for (const clave of this.segmentosTurno.keys()) this.itemsCerrados.add(clave)
    this.segmentosTurno.clear()
    this.evidenciaTurno = []
    this.salidaInterrumpida = false
    while (this.itemsCerrados.size > 64) {
      const primero = this.itemsCerrados.values().next().value
      if (primero === undefined) break
      this.itemsCerrados.delete(primero)
    }
    this.transcripcionUsuarioParcial = ''
  }

  // Antes de cerrar el turno: si un segmento anterior todavía espera su
  // transcripción (llegan fuera de orden), se espera hasta `limite` — el
  // MISMO plazo que la espera del commit (nunca se suman) — y sin ninguna
  // espera si no hay pendientes.
  private esperarSegmentosPendientes(limite: number): Promise<void> {
    const hayPendientes = () => [...this.segmentosTurno.values()].some((x) => this.pendiente(x))
    const restante = limite - Date.now()
    if (!hayPendientes() || restante <= 0) return Promise.resolve()
    this.debug('turno-espera-segmentos', 'info', 'segmento anterior aún sin transcripción')
    return new Promise<void>((resolve) => {
      const terminar = () => { clearTimeout(limite); if (this.esperaSegmentos === revisar) this.esperaSegmentos = null; resolve() }
      const revisar = () => { if (!hayPendientes()) terminar() }
      const limite = setTimeout(terminar, restante)
      this.esperaSegmentos = revisar
    })
  }

  // Corta de inmediato lo que se esté reproduciendo — respuesta de
  // lectura en curso (response.cancel nativo, ver reproducirRespuestaEnVoz)
  // y cualquier envío de texto todavía en vuelo. Se llama automáticamente
  // en cuanto el VAD detecta que el docente vuelve a hablar (ver
  // 'input_audio_buffer.speech_started') — el usuario SIEMPRE tiene
  // prioridad, nunca hay que esperar a que termine de hablar la IA.
  interrumpir() {
    this.cortarLecturaArtefacto('interrumpir')
    if (this.respondiendoActivo) this.enviarEventoCliente({ type: 'response.cancel' })
    this.leyendoRespuestaClaude = false
  }

  private cancelarTemporizadorFinTurno() {
    if (this.temporizadorFinTurno) {
      clearTimeout(this.temporizadorFinTurno)
      this.temporizadorFinTurno = null
    }
  }

  private reiniciarTemporizadorSilencio() {
    if (this.temporizadorSilencio) clearTimeout(this.temporizadorSilencio)
    // Respaldo (CASO D) — si el docente dijo algo y luego se queda
    // callado este tiempo sin que la heurística adaptativa (CASO A/B)
    // haya dado una señal clara, el turno se cierra solo para no dejar
    // la conversación colgada escuchando para siempre.
    this.temporizadorSilencio = setTimeout(() => {
      if (this.transcripcionUsuarioAcumulada.trim() && !this.respondiendoActivo) {
        this.registrar('silencio-prolongado', 'Cerrando turno automáticamente como respaldo')
        this.finalizarTurno()
      }
    }, SILENCIO_MAXIMO_MS)
  }

  // Detección automática de fin de turno — ver
  // lib/asistente/deteccionFinTurno.ts. Se llama cada vez que un
  // fragmento de transcripción se confirma, con la transcripción
  // ACUMULADA completa hasta ese momento (no solo el fragmento nuevo)
  // — así una idea de varias partes con pausas para pensar ("Necesito
  // una planeación de quince días... para tercer grado... del campo
  // formativo Lenguajes") se evalúa completa cada vez, no fragmento
  // por fragmento. Es el ÚNICO disparador real de un turno: no existe
  // botón para forzar el cierre — la conversación se siente continua
  // porque nunca hace falta tocar nada entre un turno y el siguiente
  // (ver "Rediseñar el modo voz como conversación continua").
  private programarEvaluacionFinTurno() {
    this.cancelarTemporizadorFinTurno()

    const texto = this.transcripcionUsuarioAcumulada.trim()
    if (!texto) return

    const estado = analizarComplecionFrase(texto)
    this.debug('turno-analisis-complecion', 'info', estado)

    if (estado === 'espera_explicita') {
      // El docente literalmente pidió una pausa ("espera", "a ver...")
      // — no se programa cierre automático. Solo el techo de silencio
      // prolongado (CASO D) cierra el turno desde aquí si nunca vuelve.
      return
    }

    const espera = estado === 'completa'
      ? CONFIG_FIN_TURNO.silencioFraseCompletaMs
      : CONFIG_FIN_TURNO.silencioFraseIncompletaMs
    this.temporizadorFinTurno = setTimeout(() => {
      this.temporizadorFinTurno = null
      // Con el docente hablando el turno no termina: la transcripción de lo
      // que está diciendo vuelve a programar este cierre.
      if (this.docenteHablando) {
        this.debug('turno-cierre-diferido', 'info', 'el docente sigue hablando')
        return
      }
      this.registrar('fin-turno-adaptativo', `estado=${estado}, espera=${espera}ms`)
      this.finalizarTurno()
    }, espera)
  }

  // Cierra el turno actual: confirma cualquier audio que el VAD todavía
  // no hubiera comiteado por su cuenta y manda el texto reconocido al
  // MISMO pipeline que un mensaje escrito — nunca le pide una respuesta
  // a OpenAI Realtime (ver enviarComoMensaje = AsistenteService.
  // enviarMensaje, inyectado por activarModoVoz): mismo Clasificador de
  // Nivel 0, mismas Herramientas, mismo historial, mismo prompt, misma
  // respuesta que el chat escrito. Se llama automáticamente desde
  // programarEvaluacionFinTurno()/reiniciarTemporizadorSilencio() — no
  // hace falta ningún toque del docente para cerrar un turno.
  async finalizarTurno() {
    // Ya hay un finalizarTurno() en vuelo — puede ser el MISMO turno
    // (el techo de silencio y la ventana adaptativa vencieron casi al
    // mismo tiempo — no reintentar, es exactamente el mismo texto) o
    // un turno NUEVO que el docente terminó de decir mientras el
    // anterior todavía esperaba su respuesta completa (ver
    // reintentoFinTurno arriba) — nunca se puede distinguir cuál es
    // desde aquí, así que NUNCA se descarta en silencio: se reintenta
    // en un momento; si para entonces ya no queda texto nuevo que
    // mandar, el propio chequeo de textoFinal vacío más abajo lo
    // resuelve sin producir ningún envío de más.
    if (this.finalizandoTurno) {
      this.registrar('turno-fin-ocupado', 'Un turno anterior todavía espera su respuesta — reintentando en breve')
      this.debug('turno-fin-ocupado', 'info', `reintentando en ${REINTENTO_FIN_TURNO_MS}ms`)
      if (this.reintentoFinTurno) clearTimeout(this.reintentoFinTurno)
      this.reintentoFinTurno = setTimeout(() => {
        this.reintentoFinTurno = null
        this.finalizarTurno()
      }, REINTENTO_FIN_TURNO_MS)
      return
    }
    this.finalizandoTurno = true
    const cierre = ++this.generacionCierre
    // Entrega al Chat de este turno: corre aparte de la consolidación, así
    // que finalizandoTurno se libera en cuanto el turno queda decidido.
    let entrega: Promise<void> | null = null
    this.cierreAbierto = cierre
    this.cancelarTemporizadorFinTurno()
    if (this.temporizadorSilencio) { clearTimeout(this.temporizadorSilencio); this.temporizadorSilencio = null }
    this.marcarLatencia('voice:turn_committed')
    try {
      this.debug('turno-fin-detectado', 'ok')

      // Solo comitear (y esperar su transcripción) si de verdad hay
      // audio nuevo sin confirmar. El caso normal es que el VAD ya haya
      // comiteado el fragmento momentos antes de esto — ahí no hay nada
      // que mandar ni que esperar.
      // Un solo plazo para todas las esperas del cierre (commit y segmentos pendientes).
      const limiteEspera = Date.now() + ESPERA_MAXIMA_COMMIT_MS
      let promesaTranscripcion: Promise<void> = Promise.resolve()
      if (this.huboAudioSinConfirmar) {
        this.enviarEventoCliente({ type: 'input_audio_buffer.commit' })
        this.debug('turno-fin-captura', 'ok', 'commit enviado, esperando transcripción')
        promesaTranscripcion = new Promise<void>((resolve) => {
          this.resolverCommitFinal = resolve
          setTimeout(resolve, limiteEspera - Date.now())
        })
      } else {
        this.debug('turno-fin-captura', 'ok', 'sin audio nuevo que comitear')
      }

      await promesaTranscripcion
      this.resolverCommitFinal = null
      // Un segmento anterior aún sin transcripción (fuera de orden): espera acotada.
      await this.esperarSegmentosPendientes(limiteEspera)

      // El docente retomó la frase durante el cierre: no se envía ni se
      // limpia nada; lo acumulado espera al segmento nuevo.
      if (this.cierreAbierto !== cierre) {
        this.debug('turno-cierre-invalidado', 'info', 'se conserva lo acumulado para el turno completo')
        return
      }
      // Punto de no retorno: desde aquí el turno sale (texto leído y limpiado
      // y enviarComoMensaje, sin más esperas de por medio).
      this.cierreAbierto = null
      // Contexto operativo para comandos aproximados (antes de cerrar el turno):
      // la interrupción confirmada es de ESTE turno y se consume aquí una sola
      // vez (cerrarSegmentosTurno la borra).
      const interrupcionConfirmada = this.salidaInterrumpida
      const salidaActiva = interrupcionConfirmada || this.entregaEnVuelo !== null || this.lecturaPendiente !== null || this.lectura !== null || this.respondiendoActivo
      const segmentosDelTurno = this.segmentosOrdenados().filter((x) => x.final)
      const textoConsolidado = this.transcripcionUsuarioAcumulada.trim()
      this.transcripcionUsuarioAcumulada = ''
      this.cerrarSegmentosTurno()
      this.marcarLatencia('voice:transcript_final')
      // Aceptación por segmento: un fragmento breve dudoso no contamina la frase real.
      const filtrado = textoConsolidado && segmentosDelTurno.length > 1 ? await this.filtrarSegmentosDudosos(segmentosDelTurno) : { texto: textoConsolidado, evidencias: segmentosDelTurno.map((x) => x.evidencia ?? Promise.resolve(null)) }
      let textoFinal = filtrado.texto
      const evidencias = filtrado.evidencias
      if (!textoFinal) {
        // Caso raro: el VAD marcó actividad pero no hubo texto
        // transcribible (ruido, falsa alarma) — no hay nada que enviar.
        this.debug('turno-transcripcion-final', 'error', 'vacío — nada que enviar')
        this.finalizandoTurno = false
        this.reanudarTrasVozSinTurno()
        return
      }
      this.debug('turno-transcripcion-final', 'ok', textoFinal.slice(0, 60))
      // Comandos locales al inicio del turno, en orden (deteccionFinTurno.ts,
      // descomponerComandosLocales): «Alto», «Léemelo», «contéstame la
      // pregunta», aunque Realtime los entregue juntos. Nunca van al Chat
      // como texto; lo que sigue a una parada sale como solicitud nueva.
      const { comandos, resto } = descomponerComandosLocales(textoFinal, { salidaActiva, interrupcionConfirmada })
      const final = comandos.at(-1)
      let reenviada = false
      if (comandos.length) {
        // Intervención consolidada: una respuesta anterior que esperaba para
        // leerse ya es obsoleta (sigue completa en el Chat).
        this.descartarLecturaPendiente('comando local')
        for (const c of comandos) if (c.tipo === 'parada') this.ejecutarParada(c.texto.slice(0, 20))
        // «Léemelo» y variantes: se lee el último artefacto aquí mismo — sin
        // Pensando, sin burbuja, sin Nivel0 ni /api/chat. Las formas ambiguas
        // («dímelo con tu voz») solo si hay un artefacto; si no, van al Chat.
        if (final?.tipo === 'lectura' && this.obtenerArtefacto) {
          const artefacto = this.obtenerArtefacto(final.peticion.tipo)
          if (artefacto || !final.peticion.ambigua) {
            this.debug('turno-comando-local-lectura', 'ok', artefacto ? `mensaje=${artefacto.mensajeId} tipo=${artefacto.tipo ?? 'contenido'}` : 'sin artefacto')
            this.emitir({ tipo: 'transcripcion-parcial', texto: '' })
            // «Léemelo» tiene prioridad sobre la lectura de una respuesta
            // anterior todavía en vuelo: no se cancela ni se borra, solo no
            // se lee automáticamente (ni durante ni después del artefacto).
            if (this.entregaEnVuelo) this.entregaEnVuelo.silenciada = true
            this.leerArtefacto(artefacto, final.peticion.tipo)
            return
          }
        }
        // «Contéstame la pregunta»: comando local. Con una respuesta ya
        // existente se vuelve a leer aquí mismo, por el ciclo de «Léemelo»
        // (Hablando → Te escucho, «Alto» con prioridad): sin Pensando, sin
        // burbuja, sin servidor ni IA; la respuesta y su gráfica siguen en el
        // Chat. Sin respuesta, la solicitud original sale de nuevo; sin
        // referente, la frase sale como un mensaje normal.
        if (final?.tipo === 'recuperacion' && !resto) {
          const recuperacion = this.obtenerRecuperacion?.() ?? null
          if (recuperacion?.tipo === 'respondida') {
            this.debug('turno-comando-local-recuperacion', 'ok', `reutilizada · mensaje=${recuperacion.mensajeId}${final.original ? ` · tras interrupción, residuo ignorado («${final.original.slice(0, 30)}»)` : ''}`)
            this.registrar('recuperacion', 'reutilizada: se vuelve a leer la respuesta anterior, sin servidor')
            this.emitir({ tipo: 'transcripcion-parcial', texto: '' })
            if (this.entregaEnVuelo) this.entregaEnVuelo.silenciada = true
            this.leerArtefacto({ mensajeId: recuperacion.mensajeId, texto: recuperacion.texto, tipo: null }, null)
            return
          }
          if (recuperacion?.tipo === 'sin_respuesta') {
            this.debug('turno-comando-local-recuperacion', 'ok', 'reenviada · la solicitud anterior no recibió respuesta')
            reenviada = true
            textoFinal = recuperacion.texto
          }
        }
        // Solo paradas: vuelve a escuchar, sin guardar nada.
        if (!resto && final?.tipo === 'parada') {
          this.emitir({ tipo: 'transcripcion-parcial', texto: '' })
          this.emitir({ tipo: 'estado-escucha', estado: 'escuchando' })
          return
        }
        // «Contéstame la pregunta» (última cláusula) o una lectura ambigua sin
        // artefacto: sale sola, sin las paradas que la precedían; la
        // recuperación la resuelve el Chat sin IA cuando ya hay respuesta.
        // Lo que sigue a una parada sale como solicitud nueva.
        // Sin referente, la frase sale tal como se dijo (la original si se
        // reconoció con tolerancia) por el flujo normal.
        if (!reenviada) textoFinal = resto || (final?.tipo === 'parada' ? '' : final?.tipo === 'recuperacion' ? final.original ?? final.texto : final?.texto ?? '')
        if (!textoFinal) return
      }
      // Aceptación (lib/asistente/aceptacionVoz.ts): una intervención breve
      // acústicamente dudosa (ruido, respiración, eco de la lectura) no sale:
      // ni burbuja, ni Nivel0, ni cancela lo que está en curso, ni espera
      // turno; lo pendiente sigue como estaba. Los comandos locales ya se
      // atendieron arriba, sin pasar por aquí.
      let observacion: ObservacionVoz = { breve: false, aceptacion: 'frase', ...(reenviada ? { recuperacion: 'reenviada' as const } : {}) }
      if (!comandos.length || resto) {
        const { decision, segmentos } = await this.decidirIntervencion(textoFinal, evidencias)
        const resumen = resumirEvidencia(segmentos, referenciaVoz(this.historialVoz))
        if (!decision.aceptar) {
          this.descartesPendientes = [...this.descartesPendientes, { motivo: decision.motivo, palabras: palabrasDe(textoFinal), senalFondoDb: resumen.senalFondoDb, eco: resumen.eco }].slice(-5)
          this.debug('turno-intervencion-descartada', 'info', `${decision.motivo} · ${palabrasDe(textoFinal)} palabra(s) · señal/fondo=${resumen.senalFondoDb ?? 'n/d'} dB · relativa a su voz=${resumen.relativaVoz ?? 'n/d'} · eco=${resumen.eco}`)
          this.registrar('intervencion-descartada', `${decision.motivo} (${palabrasDe(textoFinal)} palabra(s))`)
          this.emitir({ tipo: 'transcripcion-parcial', texto: '' })
          this.finalizandoTurno = false
          if (!this.reanudarTrasVozSinTurno()) this.emitir({ tipo: 'estado-escucha', estado: 'escuchando' })
          return
        }
        // Una frase aceptada actualiza la voz habitual del docente.
        // Sin esperar: nunca retrasa la entrega de una frase.
        if (decision.motivo === 'frase') {
          void Promise.all(evidencias).then((todas) => {
            const rms = todas.filter((e): e is EvidenciaSegmento => e !== null && e.contexto.estado === 'escuchando').map((e) => e.metricas.rms).filter((r): r is number => r !== null)
            if (rms.length) this.historialVoz = actualizarReferenciaVoz(this.historialVoz, Math.max(...rms))
          })
        }
        observacion = { breve: esIntervencionBreve(textoFinal), aceptacion: decision.motivo }
        if (this.descartesPendientes.length) { observacion.descartadas = this.descartesPendientes; this.descartesPendientes = [] }
      }
      // Intervención consolidada: una respuesta anterior que esperaba para
      // leerse ya es obsoleta (sigue completa en el Chat).
      this.descartarLecturaPendiente('intervención nueva consolidada')
      if (!this.enviarComoMensaje) {
        console.error('[VOZ] No hay canal de texto configurado (establecerCanalDeTexto) — no se pudo enviar el turno reconocido.')
        this.emitir({ tipo: 'error', mensaje: 'No se pudo procesar lo que dijiste. Intenta de nuevo.' })
        return
      }
      // Único punto real de entrega: mismo enviarMensaje() que usa el
      // botón Enviar — agrega la burbuja del docente, pasa por el
      // Clasificador de Nivel 0, las Herramientas y /api/chat, y deja
      // la respuesta real en el historial exactamente igual que un
      // mensaje escrito. Cuando la respuesta llegue, AsistenteService
      // (case 'respuesta-final') llama a reproducirRespuestaEnVoz() —
      // este método no necesita saber nada de eso.
      // Reacción inmediata y local: el turno ya va al Chat.
      this.emitir({ tipo: 'estado-escucha', estado: 'pensando' })
      this.marcarLatencia('chat:request_started')
      entrega = this.entregarTurno(textoFinal, this.turnoId || undefined, observacion)
    } finally {
      if (this.cierreAbierto === cierre) this.cierreAbierto = null
      // Solo libera la consolidación de ESTE cierre (una más nueva pudo
      // empezar si esta ya había quedado decidida).
      if (this.generacionCierre === cierre) this.finalizandoTurno = false
    }
    if (entrega) await entrega
  }

  // Entrega de un turno consolidado al Chat. Si la entrega anterior sigue
  // en vuelo, esta la SUSTITUYE: se cancela (con cierre limpio del estado
  // en AsistenteService), se espera a que termine y solo entonces sale la
  // nueva. Si mientras tanto se consolidó otra más nueva, esta ya no sale.
  private async entregarTurno(texto: string, turnId: string | undefined, observacion: ObservacionVoz = { breve: esIntervencionBreve(texto), aceptacion: 'frase' }) {
    // Operación pendiente o documental en curso, o intervención breve: no la
    // cancela; espera su turno (detener la reproducción nunca cancela una
    // operación y un «sí»/«no» suelto nunca descarta una respuesta válida).
    if (this.entregaEnVuelo && this.coordinacion?.politica(observacion.breve) === 'encolar') {
      this.debug('turno-en-espera', 'info', observacion.breve ? 'intervención breve — sale como seguimiento al terminar la respuesta en curso' : 'operación en curso — la intervención sale al terminar')
      this.coordinacion.encolar(texto, turnId, observacion.breve)
      return
    }
    const id = ++this.generacionEntrega
    const anterior = this.entregaEnVuelo
    let terminar: () => void = () => {}
    this.entregaEnVuelo = { id, terminada: new Promise<void>((r) => { terminar = r }), respondida: false, silenciada: false }
    try {
      if (anterior) {
        observacion = { ...observacion, sustituye: true }
        this.debug('turno-sustituye-anterior', 'info', `entrega ${anterior.id} cancelada por la intervención consolidada ${id}`)
        this.interrumpirTexto?.('sustituida')
        await anterior.terminada
        if (this.entregaEnVuelo?.id !== id) {
          this.debug('turno-sustituido', 'info', `entrega ${id} sustituida antes de salir`)
          return
        }
        // La anterior, al terminar, pudo dejar «Te escucho»: este turno sigue.
        this.emitir({ tipo: 'estado-escucha', estado: 'pensando' })
      }
      if (!this.enviarComoMensaje) return
      await this.enviarComoMensaje(texto, turnId, this.voiceDebugActivo, observacion)
      this.debug('turno-mensaje-enviado-a-texto', 'ok')
    } finally {
      if (this.entregaEnVuelo?.id === id) this.entregaEnVuelo = null
      terminar()
    }
  }

  // Comando local de parada (único punto): corta lectura y audio, cancela la
  // petición en vuelo y descarta lecturas pendientes. Nunca va al Chat.
  private ejecutarParada(detalle: string) {
    this.debug('turno-comando-local-parada', 'ok', detalle)
    this.ultimaParadaMs = Date.now()
    this.detenerTodo('alto')
    if (this.respondiendoActivo) this.enviarEventoCliente({ type: 'response.cancel' })
    this.leyendoRespuestaClaude = false
    this.olvidarReproduccion()
  }

  // Segmentos breves acústicamente dudosos dentro de un turno de varios
  // segmentos (p. ej. un «Tal vez» de ruido antes de la pregunta real): se
  // quitan antes de unir el texto. Los comandos locales nunca se quitan.
  private async filtrarSegmentosDudosos(segmentos: SegmentoVoz[]): Promise<{ texto: string; evidencias: Promise<EvidenciaSegmento | null>[] }> {
    const todos = { texto: segmentos.map((x) => x.final as string).join(' ').trim(), evidencias: segmentos.map((x) => x.evidencia ?? Promise.resolve(null)) }
    if (segmentos.length < 2) return todos
    const plazo = () => new Promise<null>((r) => setTimeout(() => r(null), ESPERA_EVIDENCIA_ACUSTICA_MS))
    const conservados: SegmentoVoz[] = []
    for (const x of segmentos) {
      const texto = (x.final as string).trim()
      if (!esIntervencionBreve(texto) || descomponerComandosLocales(texto).comandos.length) { conservados.push(x); continue }
      const evidencia = x.evidencia ? await Promise.race([x.evidencia, plazo()]) : null
      const decision = decidirAceptacion({ texto, segmentos: evidencia ? [evidencia] : [], referenciaVoz: referenciaVoz(this.historialVoz), preguntaPendiente: false })
      if (decision.aceptar) { conservados.push(x); continue }
      const resumen = resumirEvidencia(evidencia ? [evidencia] : [], referenciaVoz(this.historialVoz))
      this.descartesPendientes = [...this.descartesPendientes, { motivo: decision.motivo, palabras: palabrasDe(texto), senalFondoDb: resumen.senalFondoDb, eco: resumen.eco }].slice(-5)
      this.debug('turno-segmento-descartado', 'info', `${decision.motivo} · ${palabrasDe(texto)} palabra(s) dentro de un turno de ${segmentos.length} segmentos`)
    }
    if (!conservados.length) return todos
    return { texto: conservados.map((x) => x.final as string).join(' ').trim(), evidencias: conservados.map((x) => x.evidencia ?? Promise.resolve(null)) }
  }

  // «Alto»: corta lectura y audio (como siempre), cancela EXPLÍCITAMENTE la
  // petición en vuelo (también una operación documental; el coordinador
  // descarta lo que esperaba turno) y descarta cualquier lectura pendiente.
  // Detener solo la reproducción (barge-in, interrumpir()) nunca cancela.
  private detenerTodo(motivo: string) {
    this.descartarLecturaPendiente(motivo)
    if (this.entregaEnVuelo) {
      this.debug('turno-cancelado', 'info', `entrega ${this.entregaEnVuelo.id} cancelada (${motivo})`)
      this.interrumpirTexto?.('cancelada')
    }
  }

  private descartarLecturaPendiente(motivo: string) {
    if (this.lecturaPendiente === null) return
    this.lecturaPendiente = null
    this.debug('lectura-pendiente-descartada', 'info', motivo)
  }

  // La voz que interrumpió no llegó a ser una intervención (sin texto,
  // transcripción fallida) o terminó lo que ocupaba la voz (Léemelo): se
  // retoma lo que quedó en espera. Devuelve true si cambió el estado.
  private reanudarTrasVozSinTurno(): boolean {
    if (this.docenteHablando || this.finalizandoTurno || this.cierreAbierto !== null || this.lectura || this.transcripcionUsuarioAcumulada.trim()) return false
    if (this.lecturaPendiente !== null) {
      const texto = this.lecturaPendiente
      this.lecturaPendiente = null
      this.debug('lectura-pendiente-reanudada', 'info', `${texto.length} caracteres`)
      this.reproducirRespuestaEnVoz(texto)
      return true
    }
    if (this.entregaEnVuelo && !this.entregaEnVuelo.respondida) {
      this.emitir({ tipo: 'estado-escucha', estado: 'pensando' })
      return true
    }
    return false
  }

  // Le pide a ESTA MISMA sesión de Realtime (ya conectada y autorizada
  // desde el toque inicial) que lea en voz alta el texto EXACTO que
  // redactó Claude — ver personaVoz.ts: la sesión está instruida para
  // solo leer literal, nunca razonar ni responder por su cuenta.
  // Reutiliza el canal de audio WebRTC ya autorizado por el gesto de
  // usuario que abrió la sesión, así que nunca choca con la política de
  // autoplay de Safari/iOS — a diferencia de speechSynthesis del
  // navegador, que exige un gesto nuevo por cada llamada (ver
  // "Rediseñar el modo voz como conversación continua").
  // Aviso breve de una operación en curso («Claro, voy a…»), por el mismo
  // canal de lectura y con la menor prioridad: no se reproduce si el docente
  // habla o se cierra su turno, si hay otra lectura o respuesta en curso, ni
  // sin canal; nunca marca la entrega como respondida ni se pospone (si no
  // cabe ahora, se omite). La intervención del docente lo corta (Realtime
  // interrumpe la respuesta al detectar voz) y la respuesta final lo sustituye.
  reproducirAviso(texto: string) {
    const ocupado = this.docenteHablando ? 'el docente está hablando'
      : this.finalizandoTurno || this.cierreAbierto !== null ? 'cerrando un turno'
      : this.transcripcionUsuarioAcumulada.trim() ? 'hay una intervención sin cerrar'
      : this.lectura || this.leyendoRespuestaClaude || this.respondiendoActivo || this.idRespuestaAudible !== null ? 'otra lectura en curso'
      : this.canal?.readyState !== 'open' ? 'sin canal de voz'
      : null
    const textoLimpio = limpiarTextoParaVoz(texto)
    if (ocupado || !textoLimpio) {
      this.debug('aviso-omitido', 'info', ocupado ?? 'texto vacío')
      return
    }
    this.leyendoRespuestaClaude = true
    this.leyendoAviso = true
    this.esperandoFinAudible = false
    this.emitir({ tipo: 'estado-escucha', estado: 'hablando' })
    this.debug('aviso-solicitado', 'info', textoLimpio.slice(0, 80))
    this.enviarEventoCliente({
      type: 'conversation.item.create',
      item: { type: 'message', role: 'user', content: [{ type: 'input_text', text: `${MARCADOR_LECTURA_EXACTA}\n${textoLimpio}` }] },
    })
    this.enviarEventoCliente({ type: 'response.create', response: { output_modalities: ['audio'] } })
  }

  reproducirRespuestaEnVoz(texto: string) {
    // La respuesta real sustituye a un aviso que todavía suene.
    if (this.leyendoAviso || this.avisoAudible) this.cortarAviso()
    const silenciada = !!this.entregaEnVuelo?.silenciada
    if (this.entregaEnVuelo) this.entregaEnVuelo.respondida = true
    // Respuesta de una petición anterior a «Léemelo» (o que llega mientras
    // se lee un artefacto): ya está completa en el Chat; no se lee.
    if (silenciada || this.lectura) {
      this.debug('lectura-omitida', 'info', silenciada ? '«Léemelo» pedido con esta respuesta en vuelo' : 'lectura de artefacto en curso')
      if (!this.lectura && !this.docenteHablando && !this.finalizandoTurno && !this.transcripcionUsuarioAcumulada.trim()) this.emitir({ tipo: 'estado-escucha', estado: 'escuchando' })
      return
    }
    this.marcarLatencia('chat:response_received_by_client')
    this.debug('voice:output_requested', 'info', `${texto.length} caracteres recibidos de /api/chat`)
    const textoLimpio = limpiarTextoParaVoz(texto)
    if (!textoLimpio) {
      this.debug('voice:output_error', 'error', 'texto vacío después de limpiar Markdown — nada que leer')
      return
    }
    // CAUSA RAÍZ real de "el texto llega pero nunca se reproduce, sin
    // ningún error visible" (ver "Confirmar arquitectura híbrida y
    // corregir botón de colgar y reproducción"): enviarEventoCliente()
    // ya comprobaba canal.readyState === 'open' antes de mandar cada
    // evento, pero si NO estaba abierto (el DataChannel puede cerrarse
    // solo mientras se espera la respuesta de Claude, que a veces tarda
    // varios segundos — ver LATENCIA) simplemente no mandaba nada, en
    // silencio, sin avisarle a nadie. Ahora se comprueba una sola vez
    // aquí, explícitamente, y si no está abierto se emite un error real
    // (mismo mensaje/canal que canal.onerror) en vez de un vacío.
    if (this.canal?.readyState !== 'open') {
      this.debug('voice:output_error', 'error', `DataChannel no está abierto (readyState=${this.canal?.readyState ?? 'sin-canal'}) — no se pudo pedir la lectura`)
      this.emitir({ tipo: 'error', mensaje: 'Se perdió la conexión de voz. Toca para reintentar.' })
      return
    }
    // El docente está hablando o se está decidiendo su turno: la respuesta
    // ya quedó completa en el Chat; solo su lectura espera (ver
    // reanudarTrasVozSinTurno).
    const ocupado = this.docenteHablando ? 'el docente está hablando'
      : this.finalizandoTurno || this.cierreAbierto !== null ? 'cerrando un turno nuevo'
      : this.transcripcionUsuarioAcumulada.trim() ? 'hay una intervención sin cerrar'
      : null
    if (ocupado) {
      this.lecturaPendiente = texto
      this.debug('lectura-pospuesta', 'info', ocupado)
      return
    }
    // Nunca se solapan dos lecturas — corta cualquiera en curso primero
    // (no debería haber ninguna normalmente, ya que enviarComoMensaje
    // se espera antes de llegar aquí, pero es defensivo).
    this.cortarLecturaArtefacto('respuesta-nueva')
    if (this.respondiendoActivo) this.enviarEventoCliente({ type: 'response.cancel' })
    this.leyendoRespuestaClaude = true
    this.esperandoFinAudible = false
    this.emitir({ tipo: 'estado-escucha', estado: 'hablando' })
    this.debug('lectura-solicitada', 'info', `${textoLimpio.length} caracteres`)
    this.enviarEventoCliente({
      type: 'conversation.item.create',
      item: {
        type: 'message',
        role: 'user',
        content: [{ type: 'input_text', text: `${MARCADOR_LECTURA_EXACTA}\n${textoLimpio}` }],
      },
    })
    this.marcarLatencia('tts:request_started')
    // output_modalities — NO "modalities" (ese nombre es de la API beta
    // vieja / de RealtimeSession, no de RealtimeResponseCreateParams en
    // esta versión GA del SDK, la misma que ya usa la forma anidada
    // audio.output/audio.input en /api/realtime-token). Enviar
    // "modalities" aquí hace que el servidor rechace response.create
    // con un evento 'error' — la causa raíz real de "Ocurrió un
    // problema con la voz": el reconocimiento y el Chat IA nunca
    // pasaban por este método, solo la reproducción.
    this.enviarEventoCliente({ type: 'response.create', response: { output_modalities: ['audio'] } })
    this.debug('voice:response_create_sent', 'ok')
  }

  // «Léemelo»: prepara el texto del artefacto (o el aviso local si no hay
  // nada que leer), lo segmenta y empieza a leerlo desde el principio.
  private leerArtefacto(artefacto: ArtefactoParaLectura | null, tipo: TipoArtefactoLectura | null) {
    const texto = !artefacto ? avisoSinArtefacto(tipo) : artefacto.texto ? textoParaLecturaCompleta(artefacto.texto) : AVISO_SOLO_ARCHIVO
    const segmentos = segmentarParaLectura(texto)
    if (segmentos.length === 0) segmentos.push(avisoSinArtefacto(tipo))
    this.cortarLecturaArtefacto('reinicio')
    this.posicionLecturaInterrumpida = null
    if (this.respondiendoActivo) this.enviarEventoCliente({ type: 'response.cancel' })
    this.leyendoRespuestaClaude = false
    this.olvidarReproduccion()
    this.lectura = {
      generacion: ++this.generacionLectura,
      mensajeId: artefacto?.mensajeId ?? null,
      segmentos,
      indice: 0,
      idRespuesta: null,
      esperandoRespuesta: false,
      generada: false,
      sonando: false,
      audioTerminado: false,
      transcripcion: '',
    }
    this.debug('lectura-artefacto-iniciada', 'info', `${segmentos.length} segmento(s) · ${texto.length} caracteres`)
    this.emitir({ tipo: 'estado-escucha', estado: 'hablando' })
    this.pedirSegmentoLectura()
  }

  private pedirSegmentoLectura() {
    const l = this.lectura
    if (!l) return
    if (this.canal?.readyState !== 'open') {
      this.debug('lectura-artefacto-error', 'error', `DataChannel no está abierto (readyState=${this.canal?.readyState ?? 'sin-canal'})`)
      this.abandonarLecturaArtefacto('sin canal', false)
      this.emitir({ tipo: 'error', mensaje: 'Se perdió la conexión de voz. Toca para reintentar.' })
      return
    }
    Object.assign(l, { idRespuesta: null, esperandoRespuesta: true, generada: false, sonando: false, audioTerminado: false, transcripcion: '' })
    const segmento = l.segmentos[l.indice]
    this.enviarEventoCliente({
      type: 'response.create',
      event_id: `lectura-segmento-${l.generacion}-${l.indice}`,
      response: {
        conversation: 'none',
        output_modalities: ['audio'],
        instructions: INSTRUCCIONES_LECTURA_LITERAL,
        input: [{ type: 'message', role: 'user', content: [{ type: 'input_text', text: `${MARCADOR_LECTURA_EXACTA}\n${segmento}` }] }],
        metadata: { lectura: String(l.generacion), segmento: String(l.indice) },
      },
    })
    this.debug('lectura-segmento-solicitado', 'info', `${l.indice + 1}/${l.segmentos.length} · ${segmento.length} caracteres`)
    if (this.vigilanteLectura) clearTimeout(this.vigilanteLectura)
    this.vigilanteLectura = setTimeout(() => {
      this.vigilanteLectura = null
      if (this.lectura !== l || l.sonando || l.audioTerminado) return
      this.debug('lectura-artefacto-error', 'error', `segmento ${l.indice + 1} sin audio en ${CONFIG_LECTURA.sinAudioMs} ms`)
      this.abandonarLecturaArtefacto('sin audio', true)
    }, CONFIG_LECTURA.sinAudioMs)
  }

  // Corte por voz del docente, respuesta nueva o reinicio: deja de sonar,
  // no se pide el siguiente segmento y la posición queda guardada (V2).
  private cortarLecturaArtefacto(motivo: string) {
    const l = this.lectura
    if (!l) return
    this.lectura = null
    this.finLecturaMs = Date.now()
    if (this.vigilanteLectura) { clearTimeout(this.vigilanteLectura); this.vigilanteLectura = null }
    this.posicionLecturaInterrumpida = { mensajeId: l.mensajeId, indice: l.indice }
    if (l.esperandoRespuesta) this.lecturaPorCancelar = l.generacion
    if (l.idRespuesta && !l.generada) this.enviarEventoCliente({ type: 'response.cancel', response_id: l.idRespuesta, event_id: `lectura-cancelar-${l.generacion}-${l.indice}` })
    if (l.sonando) this.enviarEventoCliente({ type: 'output_audio_buffer.clear', event_id: `lectura-silenciar-${l.generacion}-${l.indice}` })
    this.debug('lectura-artefacto-interrumpida', 'info', `segmento ${l.indice + 1}/${l.segmentos.length} · ${motivo}`)
  }

  // Salida segura (sin audio, segmento rechazado o fallido): termina la
  // lectura y vuelve a «Te escucho»; nunca se queda en «Hablando».
  private abandonarLecturaArtefacto(motivo: string, avisar: boolean) {
    if (!this.lectura) return
    this.cortarLecturaArtefacto(motivo)
    this.posicionLecturaInterrumpida = null
    this.emitir({ tipo: 'estado-escucha', estado: 'escuchando' })
    if (avisar) this.emitir({ tipo: 'aviso-voz', texto: AVISO_LECTURA_FALLIDA })
    this.reanudarTrasVozSinTurno()
  }

  private avanzarLecturaArtefacto(l: LecturaArtefacto) {
    if (!l.generada || !l.audioTerminado || this.lectura !== l) return
    l.indice++
    if (l.indice < l.segmentos.length) {
      this.pedirSegmentoLectura()
      return
    }
    this.lectura = null
    this.finLecturaMs = Date.now()
    this.posicionLecturaInterrumpida = null
    this.debug('lectura-artefacto-terminada', 'ok', `${l.segmentos.length} segmento(s)`)
    if (!this.reanudarTrasVozSinTurno()) this.emitir({ tipo: 'estado-escucha', estado: 'escuchando' })
  }

  // Solo con ?voiceDebug=1: texto enviado vs. lo que Realtime dijo, para
  // medir la fidelidad en E2E. Nunca en uso normal ni se persiste.
  private registrarFidelidadLectura(l: LecturaArtefacto, status: unknown) {
    if (!this.voiceDebugActivo) return
    const enviado = l.segmentos[l.indice]
    const coincide = normalFidelidad(enviado) === normalFidelidad(l.transcripcion)
    this.debug('lectura-fidelidad', coincide ? 'ok' : 'info', `segmento ${l.indice + 1}/${l.segmentos.length} · response_id=${l.idRespuesta} · status=${String(status)} · coincide=${coincide}\nENVIADO: ${enviado}\nDICHO: ${l.transcripcion}`)
  }

  // Eventos de las respuestas de lectura. Devuelve true si el evento era de
  // una lectura (vigente o superada) y ya quedó atendido aquí.
  private manejarEventoLectura(evento: EventoServidor): boolean {
    const tipo = String(evento.type ?? '')
    if (!tipo.startsWith('response.') && !tipo.startsWith('output_audio_buffer.')) return false
    const id: string | null = evento.response?.id ?? evento.response_id ?? null
    const l = this.lectura

    if (tipo === 'response.created') {
      const meta = evento.response?.metadata
      const deLectura = meta?.lectura !== undefined ? Number(meta.lectura) : null
      if (l && l.esperandoRespuesta && (deLectura === null || deLectura === l.generacion)) {
        l.esperandoRespuesta = false
        l.idRespuesta = id
        if (id) this.respuestasLectura.add(id)
        this.respondiendoActivo = true
        return true
      }
      // Lectura cortada antes de conocer su respuesta: se cancela al nacer.
      const pendiente = this.lecturaPorCancelar
      if (pendiente !== null && (deLectura === pendiente || (deLectura === null && !this.leyendoRespuestaClaude))) {
        this.lecturaPorCancelar = null
        if (id) {
          this.respuestasLectura.add(id)
          this.enviarEventoCliente({ type: 'response.cancel', response_id: id, event_id: `lectura-cancelar-${pendiente}-tardia` })
        }
        return true
      }
      if (deLectura !== null) return true
      return false
    }

    if (!id && !(l && tipo.startsWith('output_audio_buffer.') && l.sonando)) return false
    const esVigente = !!l && (id === null ? true : id === l.idRespuesta)
    if (!esVigente) {
      if (!id || !this.respuestasLectura.has(id)) return false
      // Evento tardío de una lectura superada: no toca el estado actual.
      if (tipo === 'response.done' && !this.lectura && !this.leyendoRespuestaClaude) this.respondiendoActivo = false
      return true
    }
    const actual = l as LecturaArtefacto
    switch (tipo) {
      case 'response.output_audio_transcript.delta':
        actual.transcripcion += evento.delta || ''
        return true
      case 'response.output_audio_transcript.done':
        if (evento.transcript) actual.transcripcion = evento.transcript
        return true
      case 'response.done': {
        this.respondiendoActivo = false
        const status = evento.response?.status
        this.registrarFidelidadLectura(actual, status)
        if (status === 'failed' || status === 'cancelled') {
          this.debug('lectura-artefacto-error', 'error', `segmento ${actual.indice + 1}: status=${status}`)
          this.abandonarLecturaArtefacto(`status=${status}`, status === 'failed')
          return true
        }
        actual.generada = true
        this.avanzarLecturaArtefacto(actual)
        return true
      }
      case 'output_audio_buffer.started':
        actual.sonando = true
        if (this.vigilanteLectura) { clearTimeout(this.vigilanteLectura); this.vigilanteLectura = null }
        return true
      case 'output_audio_buffer.stopped':
        actual.sonando = false
        actual.audioTerminado = true
        this.avanzarLecturaArtefacto(actual)
        return true
      case 'output_audio_buffer.cleared':
        // Cortado del lado del servidor: no se avanza; «Te escucho».
        this.cortarLecturaArtefacto('audio cortado')
        this.emitir({ tipo: 'estado-escucha', estado: 'escuchando' })
        return true
      default:
        return true
    }
  }

  suscribir(callback: (evento: EventoMotor) => void): DesuscribirFn {
    this.listeners.add(callback)
    return () => this.listeners.delete(callback)
  }

  private emitir(evento: EventoMotor) {
    this.listeners.forEach(l => l(evento))
  }

  private enviarEventoCliente(evento: Record<string, unknown>) {
    if (this.canal?.readyState === 'open') this.canal.send(JSON.stringify(evento))
  }

  // Parte de la interfaz MotorConversacional (todo motor debe
  // implementarlo), pero nunca debería ejecutarse en la práctica:
  // AsistenteService.motorDeContenido() manda SIEMPRE por motorTexto
  // (nunca por este motor) mientras modoVoz esté activo, para que
  // escribir con el teclado durante una llamada de voz también pase
  // por Claude/Herramientas. Deliberadamente no hace nada: esta sesión
  // solo sabe leer texto ya marcado con [LEER_EXACTO] (ver
  // reproducirRespuestaEnVoz/personaVoz.ts) — mandarle texto libre sin
  // esa marca no tiene un resultado bien definido y podría hacer que
  // "razone" algo por su cuenta, justo lo que esta arquitectura
  // prohíbe (ver "Rediseñar el modo voz como conversación continua").
  async enviarTexto(_texto: string, _adjunto?: AdjuntoImagen, _finalizarArchivo?: FinalizarArchivoInfo, _esEdicionDocumento?: boolean, _adjuntos?: AdjuntoImagen[], _canal?: 'texto' | 'voz', _turnId?: string, _voiceDebug?: boolean) {
    console.error('[VOZ] enviarTexto() llamado sobre MotorOpenAIRealtime — no debería pasar nunca (ver motorDeContenido en AsistenteService.ts).')
  }

  // Un evento con response_id trae la respuesta a la que pertenece. Si ya
  // estamos siguiendo una respuesta distinta, es un fragmento tardío de
  // una respuesta anterior (cancelada por interrupción, o superada) —
  // se descarta en vez de mezclarse con la respuesta actual.
  private esEventoDeRespuestaSuperada(responseId: unknown): boolean {
    return typeof responseId === 'string' && this.idRespuestaActual !== null && responseId !== this.idRespuestaActual
  }

  // Fin audible real (o respuesta sin audio): vuelve a «Te escucho».
  // Audio de un aviso ya generado que todavía suena.
  private avisoAudible = false
  private cortarAviso() {
    this.debug('aviso-sustituido', 'info', 'llegó la respuesta de la operación')
    if (this.respondiendoActivo) this.enviarEventoCliente({ type: 'response.cancel' })
    if (this.idRespuestaAudible !== null) this.enviarEventoCliente({ type: 'output_audio_buffer.clear' })
    this.leyendoAviso = false
    this.avisoAudible = false
    this.olvidarReproduccion()
  }

  private terminarReproduccion(eraLecturaCompleta: boolean) {
    this.debug('voice:playback_finished', 'ok')
    if (eraLecturaCompleta) this.marcarLatencia('playback:finished')
    // Fin de un audio viejo con una petición al Chat todavía sin respuesta:
    // sigue «Pensando» (no «Te escucho»).
    if (!this.reanudarTrasVozSinTurno()) this.emitir({ tipo: 'estado-escucha', estado: 'escuchando' })
    if (eraLecturaCompleta) {
      this.marcarLatencia('voice:listening_resumed')
      this.reportarTelemetriaTurno()
    }
  }

  // Interrupción, comando local o cierre: lo que sonaba ya no decide el estado.
  private olvidarReproduccion() {
    this.idRespuestaAudible = null
    this.esperandoFinAudible = false
    this.finAudibleEsLectura = false
  }

  private manejarEventoServidor(evento: EventoServidor) {
    if (this.manejarEventoLectura(evento)) return
    switch (evento.type) {
      case 'input_audio_buffer.speech_stopped':
        this.docenteHablando = false
        // Con VAD del servidor, el fin de la voz va seguido del commit
        // automático de ese audio (input_audio_buffer.committed): ya no hay
        // nada que comitear a mano. Un commit manual aquí llegaría sobre el
        // búfer vacío (input_audio_buffer_commit_empty).
        this.huboAudioSinConfirmar = false
        this.marcarFinSegmentoAcustico(evento)
        break

      case 'input_audio_buffer.committed':
        // Confirmación del servidor (automática o manual): el audio hasta
        // aquí ya quedó comiteado, salvo que el docente ya esté hablando otra vez.
        if (!this.docenteHablando) this.huboAudioSinConfirmar = false
        break

      case 'input_audio_buffer.speech_started': {
        const contextoAcustico = this.contextoSegmentoAcustico()
        if (this.lectura || this.leyendoRespuestaClaude || this.respondiendoActivo || this.esperandoFinAudible) this.salidaInterrumpida = true
        this.docenteHablando = true
        this.registrarInicioSegmento(evento)
        // Alto (o cualquier voz) durante «Léemelo»: corta ya y guarda la posición.
        this.cortarLecturaArtefacto('voz')
        // Retomó antes de que el turno saliera: ese intento de cierre (o su
        // reintento diferido) ya no envía el fragmento; se une al nuevo.
        if (this.cierreAbierto !== null) {
          this.cierreAbierto = null
          this.debug('turno-cierre-cancelado', 'info', 'el docente siguió hablando antes del envío — se une al segmento nuevo')
        }
        if (this.reintentoFinTurno) { clearTimeout(this.reintentoFinTurno); this.reintentoFinTurno = null }
        // Barge-in real: el docente SIEMPRE tiene prioridad. La sesión usa
        // interrupt_response: true (ver app/api/realtime-token), así que
        // Realtime ya cancela la lectura en curso al detectar la voz. Un
        // response.cancel propio aquí llegaba después de esa cancelación y
        // devolvía response_cancel_not_active (reproducción real con
        // voiceDebug): no se envía. respondiendoActivo se actualiza con el
        // response.done (cancelled) que llega a continuación.
        this.leyendoRespuestaClaude = false
        // Un aviso de operación que sonaba también cede ante el docente.
        this.leyendoAviso = false
        this.avisoAudible = false
        // El audio que sonaba se corta del lado del servidor
        // (output_audio_buffer.cleared llega después): «Te escucho» ya.
        this.olvidarReproduccion()
        // Una petición al Chat en vuelo NO se cancela aquí: speech_started
        // solo es evidencia de sonido. Se decide al consolidar la
        // intervención (finalizarTurno → entregarTurno).
        // El docente volvió a hablar antes de que se cerrara el turno
        // — cancela cualquier cierre automático que estuviera contando
        // (CASO A/B en pausa) y vuelve a "escuchando". Se reevalúa
        // desde cero en cuanto este nuevo fragmento termine de
        // transcribirse.
        this.cancelarTemporizadorFinTurno()
        this.huboAudioSinConfirmar = true
        // Turno nuevo (no una interrupción a medio turno acumulado) —
        // reinicia las marcas de latencia y genera un turnId nuevo, para
        // no arrastrar tiempos ni identificador del turno anterior.
        if (!this.transcripcionUsuarioAcumulada) {
          this.marcasTurno = {}
          this.turnoId = `t${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`
        }
        this.marcarLatencia('voice:speech_started')
        this.debug('turno-ultimo-fragmento-audio', 'info')
        this.emitir({ tipo: 'estado-escucha', estado: 'escuchando' })
        this.iniciarSegmentoAcustico(evento, contextoAcustico)
        break
      }

      case 'response.created':
        this.idRespuestaActual = evento.response?.id || null
        this.respondiendoActivo = true
        this.transcripcionRespuesta = ''
        this.primerDeltaDeEstaRespuesta = true
        this.primerAudioDeEstaRespuesta = true
        this.registrar('respuesta-iniciada', this.idRespuestaActual)
        this.debug('turno-primer-evento-respuesta', 'ok')
        break

      case 'conversation.item.input_audio_transcription.delta': {
        // Cada delta solo dentro de SU segmento; tardíos o tras el final, nada.
        const seg = this.segmentoDeEvento(evento)
        if (!seg || seg.final !== null) {
          this.debug('turno-segmento-tardio', 'info', `delta ignorado (${seg ? 'segmento ya final' : 'turno cerrado'})`)
          break
        }
        seg.parcial += evento.delta || ''
        this.ultimoDeltaTranscripcionMs = Date.now()
        this.emitir({ tipo: 'transcripcion-parcial', texto: this.textoReconocidoHastaAhora() })
        break
      }

      case 'conversation.item.input_audio_transcription.completed': {
        // Con create_response:false, cada pausa natural genera SU PROPIO
        // evento de transcripción — se van juntando aquí en un solo
        // texto acumulado (transcripcionUsuarioAcumulada), sin importar
        // cuántas pausas haya. Cada segmento nuevo reevalúa si el turno
        // ya terminó (ver programarEvaluacionFinTurno) — nunca se
        // cierra directamente desde aquí.
        // Transcript final = fuente definitiva de SU segmento. Duplicado o de
        // un turno ya cerrado: se ignora (nunca contamina otro turno).
        const seg = this.segmentoDeEvento(evento)
        if (!seg || seg.final !== null || seg.fallido) {
          this.debug('turno-segmento-tardio', 'info', `final ignorado (${seg ? 'duplicado' : 'turno cerrado'}) "${String(evento.transcript ?? '').slice(0, 40)}"`)
          break
        }
        this.transcripcionUsuarioParcial = ''
        // Este evento solo llega DESPUÉS de un commit ya resuelto (auto o
        // manual) — el fragmento que acaba de transcribirse ya quedó
        // confirmado del lado del servidor, así que ya no hay nada
        // pendiente de comitear para él. Si el docente ya retomó la frase,
        // el audio de lo que está diciendo sigue sin confirmar.
        if (!this.docenteHablando) this.huboAudioSinConfirmar = false
        this.marcarLatencia('voice:last_audio_detected')
        const texto = evento.transcript ? String(evento.transcript).trim() : ''
        const msDesdeUltimoParcial = this.ultimoDeltaTranscripcionMs ? Date.now() - this.ultimoDeltaTranscripcionMs : null
        this.debug(
          'turno-transcripcion-segmento',
          texto ? 'ok' : 'info',
          `"${texto.slice(0, 60)}"${msDesdeUltimoParcial !== null ? ` · ${msDesdeUltimoParcial}ms desde el último parcial` : ''}`
        )
        seg.final = texto
        seg.parcial = ''
        // Evidencia acústica de ESTE segmento para la aceptación del turno.
        seg.evidencia = this.cerrarSegmentoAcustico(evento, `"${texto}"`)
        this.evidenciaTurno.push(seg.evidencia)
        const otrosSegmentos = this.reconstruirAcumulada(seg)
        // Un segmento ANTERIOR aún sin transcripción también es «lo pendiente»
        // que «Alto» descarta; los posteriores (siguió hablando) no cuentan.
        const anteriorPendiente = [...this.segmentosTurno.values()].some((x) => x !== seg && x.orden < seg.orden && this.pendiente(x))
        // Parada con algo que detener (salida activa o recién interrumpida, o
        // una solicitud en vuelo): se ejecuta YA, sin esperar el cierre del
        // turno, así la frase siguiente nunca se le une. Si el mismo segmento
        // trae algo después («Alto. Contéstame la pregunta.»), eso sigue
        // como el texto de este segmento.
        const hayQueDetener = this.salidaInterrumpida || this.entregaEnVuelo !== null || this.lecturaPendiente !== null || this.lectura !== null || this.respondiendoActivo
        const paradaInicial = texto ? sinParadasIniciales(texto, { salidaActiva: hayQueDetener, interrupcionConfirmada: this.salidaInterrumpida }) : { paradas: 0, resto: '' }
        if (paradaInicial.paradas > 0 && paradaInicial.resto && !otrosSegmentos.trim() && !anteriorPendiente && hayQueDetener) {
          this.ejecutarParada(`${texto.slice(0, 20)} (inmediata; sigue «${paradaInicial.resto.slice(0, 30)}»)`)
          this.salidaInterrumpida = false
          seg.final = paradaInicial.resto
        }
        const soloParada = !!texto && paradaInicial.paradas > 0 && !paradaInicial.resto
        if (texto && (esComandoDeParada(texto) || soloParada) && (otrosSegmentos.trim() || anteriorPendiente || hayQueDetener)) {
          // «Alto» después de un fragmento que todavía no salió: es una
          // parada, nunca parte de la solicitud. No se envía nada.
          this.ejecutarParada(`${texto.slice(0, 20)} (inmediata; descarta lo pendiente sin enviar)`)
          this.cancelarTemporizadorFinTurno()
          this.cierreAbierto = null
          this.cerrarSegmentosTurno()
          this.transcripcionUsuarioAcumulada = ''
          this.emitir({ tipo: 'transcripcion-parcial', texto: '' })
          this.emitir({ tipo: 'estado-escucha', estado: 'escuchando' })
        } else if (texto) {
          // Texto acumulado = finales de todos los segmentos, en orden temporal.
          this.transcripcionUsuarioAcumulada = this.reconstruirAcumulada()
          // Vista previa: refleja el segmento recién confirmado de
          // inmediato, sin esperar al próximo delta (que puede tardar
          // si el docente hace una pausa larga antes de seguir).
          this.emitir({ tipo: 'transcripcion-parcial', texto: this.textoReconocidoHastaAhora() })
          // Con un cierre abierto (esperando este segmento), ESE cierre lo
          // incluye y envía: no se programa otro cierre del mismo turno.
          if (this.cierreAbierto === null) {
            this.reiniciarTemporizadorSilencio()
            this.programarEvaluacionFinTurno()
          }
        } else if (!texto && this.transcripcionUsuarioAcumulada.trim() && this.cierreAbierto === null) {
          // Voz que no produjo texto (ruido, falsa alarma del VAD) con un
          // fragmento pendiente: el cierre normal vuelve a programarse.
          this.programarEvaluacionFinTurno()
        }
        if (this.resolverCommitFinal) {
          const resolver = this.resolverCommitFinal
          this.resolverCommitFinal = null
          resolver()
        }
        this.esperaSegmentos?.()
        // Voz sin texto y nada pendiente: no hubo intervención.
        if (!texto) this.reanudarTrasVozSinTurno()
        break
      }

      case 'conversation.item.input_audio_transcription.failed': {
        const seg = this.segmentoDeEvento(evento)
        if (seg && seg.final === null) { seg.fallido = true; seg.parcial = '' }
        this.transcripcionUsuarioParcial = ''
        this.huboAudioSinConfirmar = false
        // Igual que con un final: un cierre abierto ya decide este turno.
        if (this.transcripcionUsuarioAcumulada.trim() && this.cierreAbierto === null) this.programarEvaluacionFinTurno()
        if (this.resolverCommitFinal) {
          const resolver = this.resolverCommitFinal
          this.resolverCommitFinal = null
          resolver()
        }
        this.esperaSegmentos?.()
        this.reanudarTrasVozSinTurno()
        void this.cerrarSegmentoAcustico(evento, '(transcripción fallida)')
        break
      }

      // response.output_audio_transcript.* es la transcripción de LO QUE
      // ESTÁ LEYENDO Realtime — solo se usa para el diagnóstico (¿leyó
      // lo que se le pidió, palabra por palabra?), NUNCA se reenvía
      // como 'respuesta-parcial'/'respuesta-final': ese texto ya lo
      // tiene AsistenteService desde Claude, y volver a emitirlo aquí
      // duplicaría o corrompería el mensaje real en el chat (ver
      // "Rediseñar el modo voz como conversación continua" —
      // leyendoRespuestaClaude es la señal de que esta respuesta es de
      // lectura, no conversacional).
      case 'response.output_audio_transcript.delta':
        if (this.esEventoDeRespuestaSuperada(evento.response_id)) break
        if (!this.idRespuestaActual && evento.response_id) this.idRespuestaActual = evento.response_id
        if (this.primerDeltaDeEstaRespuesta) {
          this.primerDeltaDeEstaRespuesta = false
          this.debug('turno-primer-texto', 'ok')
        }
        this.transcripcionRespuesta += evento.delta || ''
        break

      // Audio crudo (no la transcripción de texto) — la señal real de que
      // ya hay bytes de audio de ESTA respuesta viajando por WebRTC. El
      // elemento <audio> reproduce un stream continuo que normalmente no
      // se pausa entre turnos, así que su evento 'playing' del navegador
      // no es confiable turno a turno; este evento del servidor sí lo es.
      case 'response.output_audio.delta':
        if (this.esEventoDeRespuestaSuperada(evento.response_id)) break
        if (this.primerAudioDeEstaRespuesta) {
          this.primerAudioDeEstaRespuesta = false
          this.debug('voice:audio_event_received', 'ok')
          this.marcarLatencia('playback:started')
          // Resumen completo del turno — desglose de dónde se fue el
          // tiempo (silencio/transcripción/clasificación+herramienta+
          // Claude/TTS), visible en ?voiceDebug=1 sin agregar ninguna
          // espera nueva: son las mismas marcas ya tomadas arriba.
          if (this.marcasTurno.speech_started) {
            const total = Date.now() - this.marcasTurno.speech_started
            this.debug('latencia:resumen-turno', 'info', `total=${total}ms · ${JSON.stringify(this.marcasTurno)}`)
          }
        }
        break

      case 'response.output_audio_transcript.done':
        // OJO: este evento se dispara también si la respuesta fue
        // interrumpida o cancelada (lo documenta la propia API) — aquí
        // solo se guarda el texto. Decidir si es una respuesta válida le
        // toca únicamente a response.done, que trae el status real.
        if (this.esEventoDeRespuestaSuperada(evento.response_id)) break
        if (evento.transcript) this.transcripcionRespuesta = evento.transcript
        break

      case 'response.done': {
        const idDeEstaRespuesta = evento.response?.id
        if (this.esEventoDeRespuestaSuperada(idDeEstaRespuesta)) break
        this.respondiendoActivo = false
        const status = evento.response?.status
        if (status && status !== 'completed') {
          // cancelled / failed / incomplete (interrupción real — el
          // docente volvió a hablar — o falsa alarma del VAD): se deja
          // constancia, pero nunca es un error para el docente.
          this.registrar('respuesta-no-completada', `status=${status}`)
        }
        this.debug('voice:generation_finished', status === 'completed' || !status ? 'ok' : 'info', status)
        const eraLecturaDeUnaRespuestaReal = this.leyendoRespuestaClaude && !this.leyendoAviso && (status === 'completed' || !status)
        // El audio del aviso puede seguir sonando tras la generación.
        this.avisoAudible = this.leyendoAviso && this.idRespuestaAudible !== null
        this.leyendoAviso = false
        // Diagnóstico temporal: compara lo que se le pidió leer contra
        // lo que Realtime realmente dijo (ver reproducirRespuestaEnVoz)
        // — si algún día difieren, esto lo hace visible de inmediato en
        // vez de tener que adivinar por qué "sonó distinto".
        if (this.leyendoRespuestaClaude) {
          this.debug('lectura-transcripcion-real', 'info', this.transcripcionRespuesta.slice(0, 200))
        }
        // NUNCA se emite 'respuesta-final' aquí — ver el comentario
        // junto a response.output_audio_transcript.delta. Esta
        // respuesta era de lectura (o, si function-calling alguna vez
        // reviviera por error, tampoco tiene destino válido: este motor
        // no tiene Herramientas registradas).
        this.leyendoRespuestaClaude = false
        this.transcripcionRespuesta = ''
        this.idRespuestaActual = null
        // Generación terminada, pero si su audio empezó a sonar y no ha
        // terminado, sigue «Hablando» hasta output_audio_buffer.stopped.
        if (this.idRespuestaAudible !== null && (status === 'completed' || !status)) {
          this.esperandoFinAudible = true
          this.finAudibleEsLectura = eraLecturaDeUnaRespuestaReal
          this.debug('voice:audio_todavia_audible', 'info')
          break
        }
        this.idRespuestaAudible = null
        this.terminarReproduccion(eraLecturaDeUnaRespuestaReal)
        break
      }

      // WebRTC: el servidor empezó a transmitir el audio de una respuesta.
      case 'output_audio_buffer.started':
        this.idRespuestaAudible = typeof evento.response_id === 'string' ? evento.response_id : (this.idRespuestaActual ?? 'sin-id')
        this.debug('voice:audible_started', 'ok')
        break

      // WebRTC: buffer de salida vaciado (ya no viene más audio) o cortado
      // por una interrupción. Es el fin audible real de esa respuesta; si
      // la generación ya había terminado, recién ahora vuelve «Te escucho».
      case 'output_audio_buffer.stopped':
      case 'output_audio_buffer.cleared': {
        const id = typeof evento.response_id === 'string' ? evento.response_id : null
        if (this.idRespuestaAudible === null || (id && this.idRespuestaAudible !== 'sin-id' && id !== this.idRespuestaAudible)) break
        this.idRespuestaAudible = null
        this.avisoAudible = false
        this.debug('voice:audible_finished', 'ok', evento.type)
        if (this.esperandoFinAudible) {
          this.esperandoFinAudible = false
          this.terminarReproduccion(this.finAudibleEsLectura && evento.type === 'output_audio_buffer.stopped')
        }
        break
      }

      case 'error': {
        this.registrar('8-error-servidor', evento)
        const detalle = String(evento.error?.message || evento.error?.code || describirError(evento))
        // Antes este detalle solo llegaba a console.log (registrar) —
        // invisible en un iPhone real sin Mac conectado por cable. debug()
        // sí llega al panel ?voiceDebug=1 en el propio dispositivo.
        this.debug('8-error-servidor-detalle', 'error', `type=${evento.error?.type || 'sin-tipo'} code=${evento.error?.code || 'sin-code'} · ${detalle}`)

        // Cancelación de una respuesta que Realtime ya había cancelado (carrera
        // residual con interrupt_response): benigno. Solo queda en el debug;
        // no es un error para el docente ni se guarda en el historial.
        // Eventos propios de «Léemelo» (event_id «lectura-…»): un cancel o
        // clear que llegó tarde no es un problema de la voz; un segmento que
        // el servidor rechazó termina la lectura con un aviso breve.
        const eventoCliente = String(evento.error?.event_id ?? '')
        if (eventoCliente.startsWith('lectura-')) {
          if (eventoCliente.startsWith('lectura-segmento-') && this.lectura) this.abandonarLecturaArtefacto('segmento rechazado', true)
          break
        }
        if (evento.error?.code === 'response_cancel_not_active') {
          this.registrar('cancelacion-sin-respuesta-activa', detalle)
          break
        }

        // "buffer too small" / "Expected at least Xms of audio": con la
        // validación de huboAudioSinConfirmar en finalizarTurno() esto ya
        // no debería pasar en el caso normal (ya no se manda commit sin
        // audio nuevo) — se deja como red de seguridad para el caso raro
        // de una condición de carrera entre eventos. Nunca es un error
        // real para el docente y nunca debe verse en el chat.
        if (/buffer too small|expected at least/i.test(detalle)) {
          this.registrar('commit-sin-audio-nuevo', detalle)
          if (this.resolverCommitFinal) {
            const resolver = this.resolverCommitFinal
            this.resolverCommitFinal = null
            resolver()
          }
          break
        }

        // El detalle técnico real ya quedó registrado arriba (8-error-
        // servidor-detalle, visible en ?voiceDebug=1) — el docente solo
        // debe ver un mensaje simple, ver ARQUITECTURA MAESTRA, principio
        // de ERRORES.
        this.emitir({ tipo: 'error', mensaje: MENSAJE_ERROR_VOZ })
        break
      }

      default:
        break
    }
  }
}
