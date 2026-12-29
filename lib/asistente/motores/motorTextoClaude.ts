// lib/asistente/motores/motorTextoClaude.ts
//
// Motor de conversación por texto: envuelve el flujo de /api/chat que ya
// existía (streaming de texto vía Claude). Es el motor por defecto y el
// respaldo cuando MotorOpenAIRealtime (voz en tiempo real, ver
// motores/motorOpenAIRealtime.ts) no está disponible — AsistenteService
// decide cuál usar; ninguno de los dos sabe que el otro existe.

import { supabase } from '@/lib/supabaseClient'
import { construirInstrucciones, obtenerPerfilYSesion } from '../perfilDocente'
import { obtenerZonaHorariaDispositivo } from '@/lib/tiempo/TimeService'
import { asegurarConversacionRemota } from '../persistencia'
import { documentoParaHistorial, extraerMarcadorRecuperado, type ArchivoOriginal, type FormatoEntrega, type GrupoDocumento, type OrigenDocumento } from '../documentos'
import type {
  AccionNavegacion,
  AdjuntoImagen,
  ArchivoGeneradoInfo,
  ContextoAplicacion,
  DesuscribirFn,
  EventoMotor,
  FinalizarArchivoInfo,
  Herramienta,
  MotorConversacional,
  TurnoSolicitud,
} from '../tipos'
import { esPropuestaListaParaCliente, type PropuestaListaParaCliente } from '@/lib/listaOficial/vistaPropuestaLista'
import { extraerArchivos, extraerContenidoDocumento, extraerDerivadoDe, extraerFuentesConfirmadas, extraerMarcadorTurno, extraerPresentaciones, extraerAclaracionDocumento, extraerAclaracionVersion, extraerCalidad, extraerComentario, extraerConsultaVersion, extraerResiduales, extraerRestauraVersion, extraerResultadoDocumental, extraerTextoFinal, extraerVersionDe, sinTextoFinalParcial } from '../textoFinalChat'
import { leerProgresoOperacion } from '../progresoOperacion'
import type { FuenteConfirmada } from '../fuentesConfirmadas'
import { referenciaCompacta } from '../../presentacion/referencia'
import type { ObservacionVoz } from '../aceptacionVoz'
import type { ReferenteNormativo } from '../referentesNormativos'
import { camposDeHistorial } from '../documentos'

type TurnoHistorial = { role: 'user' | 'assistant'; content: string }

// CAUSA RAÍZ del chat "colgado" tras generar/descargar un documento:
// ver el comentario grande dentro de enviarTexto(). Estos límites
// garantizan que CUALQUIER await de esta función SIEMPRE termina —
// con éxito o con un error real — en vez de quedar pendiente para
// siempre. obtenerPerfilYSesion() (auth de Supabase) rara vez tarda
// más de 1-2s; 12s ya es generoso.
const TIMEOUT_SESION_MS = 12_000
// Crear/fijar la conversación remota solo ocurre la primera vez por
// conversación; si tarda más, el mensaje se envía sin conversacionId.
const TIMEOUT_CONVERSACION_REMOTA_MS = 5_000
// Límite hasta que el servidor RESPONDE (encabezados), no hasta que
// termina: el texto llega por streaming y una operación documental abre su
// respuesta en cuanto se decide y avisa su progreso (ver
// LIMITES_OPERACION_CLIENTE). Antes de responder solo hay sesión, contexto
// y Nivel0 (con su reintento, ~25 s como máximo).
const TIMEOUT_FETCH_MS = 35_000
// Flujos que todavía responden solo al terminar (sin progreso): FINALIZAR
// ARCHIVO (conversión del documento con su generación, subida y
// verificación) y el análisis de varias imágenes. Un documento grande
// tardando 40-90 s es normal ahí, no un cuelgue.
const TIMEOUT_FETCH_DOCUMENTO_MS = 130_000
// Turnos duraderos: si el stream de un turno deja de traer datos este
// tiempo, se deja de esperarlo y se CONSULTA el turno en el servidor (que
// sigue generando y guarda la respuesta aunque el dispositivo se
// desconecte). Nunca dispara una generación nueva.
// (Objeto para que las pruebas puedan acortarlo.)
export const LIMITES_TURNO = { inactividadStreamMs: 45_000 }
// Operación anunciada por el servidor (lib/asistente/progresoOperacion.ts):
// el servidor decide qué es la solicitud; el cliente solo vigila con los
// límites que él anuncia. Tres relojes distintos:
// - etapa: el límite que el servidor aplica a la etapa en curso, más un
//   margen; solo un evento de PROGRESO (etapa o reintento nuevo) lo renueva;
// - actividad: sin ningún dato (ni el latido) durante sinActividadMs, la
//   conexión se dio por perdida;
// - global: desde el envío, maxDuration (180 s) más un margen; el servidor
//   deja de empezar trabajo antes (lib/chat/operacionChat.ts).
// Un latido acredita la conexión, nunca una operación detenida.
export const LIMITES_OPERACION_CLIENTE = { margenEtapaMs: 15_000, sinActividadMs: 30_000, globalMs: 185_000 }

class ErrorLimiteDeTiempo extends Error {}

async function conLimiteDeTiempo<T>(promesa: Promise<T>, ms: number, mensaje: string): Promise<T> {
  let temporizador!: ReturnType<typeof setTimeout>
  const limite = new Promise<never>((_, reject) => {
    temporizador = setTimeout(() => reject(new ErrorLimiteDeTiempo(mensaje)), ms)
  })
  try {
    return await Promise.race([promesa, limite])
  } finally {
    clearTimeout(temporizador)
  }
}

// Voz (nunca turno duradero): /api/chat/voz — el mismo motor, con
// cancelación real en Vercel al abortar (ver lib/chat/transporteVoz.ts).
// Todo lo demás, incluidos los turnos duraderos, sigue en /api/chat.
export function rutaDelEnvio(canal: 'texto' | 'voz' | undefined, turnoDuradero: unknown): '/api/chat' | '/api/chat/voz' {
  return canal === 'voz' && !turnoDuradero ? '/api/chat/voz' : '/api/chat'
}

export class MotorTextoClaude implements MotorConversacional {
  readonly id = 'claude-texto'

  private listeners = new Set<(evento: EventoMotor) => void>()
  private contexto: ContextoAplicacion = { pantalla: 'inicio' }
  private herramientas: Herramienta[] = []
  private controlador: AbortController | null = null
  private historial: TurnoHistorial[] = []
  // Procedencia del último mensaje del asistente: referente del turno
  // siguiente (el servidor la valida y reconstruye; ver /api/chat).
  private fuentesReferidas: FuenteConfirmada[] = []
  private referentesNormativos: ReferenteNormativo[] = []
  // Distingue una interrupción real (el docente tocó "detener" o cambió
  // de turno) de un abort automático por timeout — ambos producen el
  // mismo AbortError del lado de fetch(), pero solo el primero debe
  // quedar en silencio; el segundo SIEMPRE debe emitir un error real,
  // o el docente se queda viendo que "no pasa nada" sin explicación.
  private interrumpidoManualmente = false
  // Conversación local activa (AsistenteService la sincroniza antes de
  // cada envío) — de ella se deriva el conversacionId remoto.
  private conversacionLocalId: string | null = null
  // Solicitud vigente: si empieza otra antes de que esta termine, la
  // anterior ya no emite eventos (nunca se mezclan dos respuestas).
  private solicitudVigente = 0

  // AsistenteService llama esto con los mensajes previos de la
  // conversación (nunca el que se está por enviar) justo antes de cada
  // enviarTexto — así Claude ve la conversación completa como turnos
  // reales (messages[]), no solo el mensaje suelto de este momento. Esto
  // es lo que evita que "hazlo en Word" olvide de qué se estaba hablando.
  // Los avisos técnicos (errorTecnico) nunca son conversación; una solicitud
  // cancelada o sustituida nunca es una instrucción pendiente.
  // Una respuesta con presentaciones (MPI) lleva solo su referencia compacta
  // (tipo, título e id), nunca el JSON: ver lib/presentacion/referencia.ts.
  establecerHistorial(mensajes: { rol: 'usuario' | 'asistente' | 'herramienta'; texto: string; errorTecnico?: true; solicitudCancelada?: 'cancelada' | 'sustituida'; presentaciones?: unknown; fuentesConfirmadas?: { tipo: string }[] }[]) {
    this.historial = mensajes
      .filter(m => (m.rol === 'usuario' || m.rol === 'asistente') && !m.errorTecnico && !m.solicitudCancelada)
      .map(m => ({ role: m.rol === 'usuario' ? 'user' as const : 'assistant' as const, content: m.rol === 'asistente' && m.presentaciones ? `${m.texto}${referenciaCompacta(m.presentaciones, m.fuentesConfirmadas ?? [])}` : m.texto }))
  }

  private tomarObservacionVoz(): ObservacionVoz | undefined {
    const o = this.observacionVoz ?? undefined
    this.observacionVoz = null
    return o
  }

  establecerFuentesReferidas(fuentes: FuenteConfirmada[] | undefined) {
    this.fuentesReferidas = fuentes ?? []
  }

  // Referencias normativas del historial (consulta normativa, 3B-3b).
  establecerReferentesNormativos(r: ReferenteNormativo[]) {
    this.referentesNormativos = r
  }

  establecerConversacion(conversacionLocalId: string | null) {
    this.conversacionLocalId = conversacionLocalId
  }

  // Observación compacta de la intervención de voz (aceptación, sustitución,
  // recuperación, descartes previos; nunca audio ni texto descartado): viaja
  // una sola vez con la siguiente solicitud de voz, solo para los logs.
  private observacionVoz: ObservacionVoz | null = null
  establecerObservacionVoz(o: ObservacionVoz | null) {
    this.observacionVoz = o
  }

  async iniciar(contexto: ContextoAplicacion, herramientas: Herramienta[]) {
    this.contexto = contexto
    this.herramientas = herramientas
    this.emitir({ tipo: 'estado', estado: 'activo' })
  }

  async detener() {
    this.interrumpidoManualmente = true
    this.controlador?.abort()
    this.emitir({ tipo: 'estado', estado: 'inactivo' })
  }

  actualizarContexto(contexto: ContextoAplicacion) {
    this.contexto = contexto
  }

  interrumpir() {
    this.interrumpidoManualmente = true
    // La solicitud interrumpida deja de ser la vigente: un resultado que ya
    // estuviera en camino (stream completo, procesando sus marcadores) no se
    // emite nunca después de la cancelación.
    this.solicitudVigente++
    this.controlador?.abort()
  }

  suscribir(callback: (evento: EventoMotor) => void): DesuscribirFn {
    this.listeners.add(callback)
    return () => this.listeners.delete(callback)
  }

  private emitir(evento: EventoMotor) {
    this.listeners.forEach(l => l(evento))
  }

  // documentoReferente: documento activo como referente (el servidor decide
  // con Nivel0 si el mensaje lo edita; ver lib/chat/referenteDocumento.ts).
  async enviarTexto(texto: string, adjunto?: AdjuntoImagen, finalizarArchivo?: FinalizarArchivoInfo, esEdicionDocumento?: boolean, adjuntos?: AdjuntoImagen[], canal?: 'texto' | 'voz', turnId?: string, voiceDebug?: boolean, formatoEntrega?: FormatoEntrega, turno?: TurnoSolicitud, documentoReferente?: { id: string; texto: string }) {
    // Controlador y número propios de ESTA solicitud: el límite de tiempo
    // de una anterior nunca aborta esta, y una anterior que siga viva ya
    // no emite nada.
    const controlador = new AbortController()
    this.controlador = controlador
    const solicitud = ++this.solicitudVigente
    const emitir = (evento: EventoMotor) => { if (solicitud === this.solicitudVigente) this.emitir(evento) }
    this.interrumpidoManualmente = false

    // CAUSA RAÍZ del chat "colgado" después de generar o descargar un
    // documento: obtenerPerfilYSesion() (3 llamadas reales a Supabase
    // Auth/DB) vivía FUERA de este try/catch, sin ningún límite de
    // tiempo. El cliente de Supabase puede quedar esperando un candado
    // interno de refresh de sesión (más probable justo después de una
    // operación larga como generar un Word/PDF, y más probable todavía
    // en una red móvil inestable) — si eso pasaba, la función nunca
    // terminaba, nunca emitía NINGÚN evento (ni respuesta-final ni
    // error), y generando/documentoFinalizandoId se quedaban activos
    // para siempre: el docente veía que la app "dejó de responder" sin
    // ningún mensaje de error, y cualquier mensaje siguiente parecía
    // ignorado. Con conLimiteDeTiempo, esa espera SIEMPRE termina —con
    // éxito o con un error real y accionable— y con el timeout del
    // fetch de abajo, lo mismo aplica a la llamada a /api/chat en sí.
    let temporizadorFetch: ReturnType<typeof setTimeout> | null = null
    // Turno duradero (con conversación remota): cualquier corte —límite de
    // tiempo, red, inactividad del stream— pasa a recuperación, nunca a
    // una generación nueva ni a un error definitivo.
    let turnoDuradero: TurnoSolicitud | null = null
    let porInactividad = false
    // Lo recibido del servidor (también lo lee el manejo de errores).
    let recibido = ''
    let inicioEnvio = Date.now()
    const relojesOperacion: { etapa: ReturnType<typeof setTimeout> | null; actividad: ReturnType<typeof setTimeout> | null; global: ReturnType<typeof setTimeout> | null } = { etapa: null, actividad: null, global: null }
    const detenerRelojesOperacion = () => {
      for (const clave of ['etapa', 'actividad', 'global'] as const) {
        const reloj = relojesOperacion[clave]
        if (reloj) clearTimeout(reloj)
        relojesOperacion[clave] = null
      }
    }
    const recuperar = () => emitir({ tipo: 'turno', estado: 'pendiente', requestId: turnoDuradero!.requestId })
    try {
      const { user, session, perfil } = await conLimiteDeTiempo(
        obtenerPerfilYSesion(),
        TIMEOUT_SESION_MS,
        'Tiempo de espera agotado obteniendo la sesión del docente'
      )
      const contextoTexto = construirInstrucciones(perfil, this.contexto)
      // Fila canónica de conversaciones_chat (LISTA-P5). Si no se pudo,
      // el chat funciona exactamente igual que antes, sin conversacionId.
      const conversacionId = user?.id && this.conversacionLocalId
        ? await conLimiteDeTiempo(asegurarConversacionRemota(this.conversacionLocalId, user.id), TIMEOUT_CONVERSACION_REMOTA_MS, 'Tiempo de espera agotado preparando la conversación').catch(() => null)
        : null

      // Varias imágenes también necesitan el margen largo de un
      // documento: el servidor procesa varios MB y Claude analiza
      // varias fotos a la vez, más lento que un turno de solo texto.
      const esVariasImagenes = !!adjuntos && adjuntos.length > 1
      turnoDuradero = turno && conversacionId && !adjunto && !esVariasImagenes && !finalizarArchivo && !formatoEntrega && canal !== 'voz' ? turno : null
      // Una edición con formato (formatoEntrega) es una operación con progreso
      // (CASO 3): ya no necesita el límite largo.
      temporizadorFetch = setTimeout(() => controlador.abort(), finalizarArchivo || esVariasImagenes ? TIMEOUT_FETCH_DOCUMENTO_MS : TIMEOUT_FETCH_MS)
      inicioEnvio = Date.now()

      const res = await fetch(rutaDelEnvio(canal, turnoDuradero), {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          mensaje: texto,
          historial: this.historial,
          fuentesReferidas: this.fuentesReferidas.length ? this.fuentesReferidas : null,
          referentesNormativos: this.referentesNormativos.length ? this.referentesNormativos : null,
          contexto: contextoTexto,
          institucionId: perfil?.institucion_id || null,
          imagenBase64: adjunto?.base64 || null,
          imagenTipo: adjunto?.tipo || null,
          nombreArchivo: adjunto?.nombreArchivo || null,
          imagenesBase64: esVariasImagenes ? adjuntos!.map((a) => ({ base64: a.base64, tipo: a.tipo })) : null,
          userId: user?.id || null,
          accessToken: session?.access_token || null,
          zonaHoraria: obtenerZonaHorariaDispositivo(),
          finalizarArchivo: finalizarArchivo || null,
          esEdicionDocumento: esEdicionDocumento || false,
          // Edición que además pide el archivo (ver enviarComoEdicion):
          // el servidor lo valida contra FORMATOS_ENTREGA.
          formatoEntrega: esEdicionDocumento && formatoEntrega ? formatoEntrega : null,
          conversacionId,
          // Ver "Diagnóstico y Plan de Optimización del Pipeline de Voz"
          // — Fase 1: le dice a /api/chat que ajuste SOLO el estilo de
          // esta respuesta para lectura en voz alta, sin tocar el
          // Motor de intención, el Tool Registry ni ninguna herramienta.
          channel: canal === 'voz' ? 'voice' : undefined,
          // Telemetría temporal (ver "Medir con precisión el pipeline de
          // voz antes de optimizar") — turnId solo correlaciona logs,
          // voiceDebug es la bandera que activa el console.log detallado
          // en el servidor; ambos undefined en el chat escrito.
          turnId: turnId || undefined,
          voiceDebug: voiceDebug === true ? true : undefined,
          vozObservacion: canal === 'voz' ? this.tomarObservacionVoz() : undefined,
          documentoReferente: documentoReferente ?? undefined,
          // Turno duradero (ver lib/chat/turnosChat.ts): identidad del envío
          // y del mensaje del docente (ya guardado), y reintento explícito.
          ...(turnoDuradero ? {
            requestId: turnoDuradero.requestId,
            mensajeUsuarioId: `${conversacionId}:${turnoDuradero.mensajeUsuarioLocalId}`,
            protocoloTurno: 1,
            ...(turnoDuradero.reintentoDe ? { reintentoDe: turnoDuradero.reintentoDe } : {}),
          } : {}),
        }),
        signal: controlador.signal,
      })

      // El límite de arriba solo protege contra una conexión que nunca
      // llega a responder nada — una vez que hay respuesta (aunque sea
      // un error HTTP), se libera de inmediato. NO debe seguir corriendo
      // durante la lectura del stream: un documento largo redactado por
      // Claude puede tardar bastante más de TIMEOUT_FETCH_MS en
      // transmitirse completo, y eso es tráfico real, no un cuelgue.
      if (temporizadorFetch) { clearTimeout(temporizadorFetch); temporizadorFetch = null }

      // CLAVE de la "burbuja vacía": fetch() solo rechaza por fallas de
      // RED, nunca por un código de estado de error — un 500/502 de
      // /api/chat llega aquí como una respuesta "exitosa" a los ojos de
      // fetch(). Sin este chequeo, el código seguía de largo, intentaba
      // leer un cuerpo de error como si fuera el streaming de texto
      // normal, y terminaba emitiendo una respuesta vacía en vez de un
      // error real.
      if (!res.ok) {
        const detalle = await res.text().catch(() => '')
        // Estado del turno informado por el servidor al adquirirlo (en
        // proceso, fallido, ocupada…): no es un error de generación; el
        // servicio decide (consultar, ofrecer reintento) sin generar.
        if (turnoDuradero && (res.status === 409 || res.status === 400)) {
          let estadoTurno: unknown = null
          try { estadoTurno = JSON.parse(detalle)?.estadoTurno } catch { /* no era un estado de turno */ }
          const conocidos = ['en_proceso', 'mensaje_en_curso', 'ocupada', 'fallido', 'reintento_requerido', 'conflicto'] as const
          if (typeof estadoTurno === 'string') {
            const estado = (conocidos as readonly string[]).includes(estadoTurno) ? (estadoTurno as (typeof conocidos)[number]) : 'invalido'
            emitir({ tipo: 'turno', estado, requestId: turnoDuradero.requestId })
            return
          }
        }
        console.error('[CHAT] /api/chat respondió con error:', res.status, detalle)
        // El servidor manda un mensaje específico y accionable (ej. "Error
        // detectado en el módulo DOCX") en vez del genérico de abajo —
        // se usa tal cual cuando existe.
        // 413 lo responde la plataforma (límite de 4.5MB por petición)
        // antes de llegar a /api/chat, sin cuerpo JSON: reintentar con lo
        // mismo volvería a fallar, así que se dice qué pasó.
        let mensajeError = res.status === 413
          ? 'El archivo adjunto es demasiado pesado para enviarlo. Intenta con una foto más ligera o un archivo más pequeño.'
          : 'No pude generar la respuesta. Toca para reintentar.'
        try {
          const cuerpo = JSON.parse(detalle)
          if (typeof cuerpo?.error === 'string' && cuerpo.error.trim()) mensajeError = cuerpo.error
        } catch {
          // el cuerpo no era JSON — se usa el mensaje genérico
        }
        emitir({ tipo: 'error', mensaje: mensajeError })
        return
      }

      const reader = res.body?.getReader()
      const decoder = new TextDecoder()
      let respuesta = ''

      // Límite de inactividad del stream de un turno: sin datos durante
      // LIMITES_TURNO.inactividadStreamMs, se suelta la lectura y se recupera.
      let temporizadorInactividad: ReturnType<typeof setTimeout> | null = null
      const vigilar = () => {
        if (!turnoDuradero) return
        if (temporizadorInactividad) clearTimeout(temporizadorInactividad)
        temporizadorInactividad = setTimeout(() => { porInactividad = true; controlador.abort() }, LIMITES_TURNO.inactividadStreamMs)
      }
      // Progreso de una operación anunciada por el servidor (ver
      // LIMITES_OPERACION_CLIENTE): solo vigila; nunca es texto del mensaje.
      let eventosOperacion = 0
      let ultimoParcial = ''
      const vigilarOperacion = () => {
        const progreso = leerProgresoOperacion(respuesta)
        if (progreso.eventos === 0) return
        if (relojesOperacion.actividad) clearTimeout(relojesOperacion.actividad)
        relojesOperacion.actividad = setTimeout(() => controlador.abort(), LIMITES_OPERACION_CLIENTE.sinActividadMs)
        if (!relojesOperacion.global) relojesOperacion.global = setTimeout(() => controlador.abort(), Math.max(0, LIMITES_OPERACION_CLIENTE.globalMs - (Date.now() - inicioEnvio)))
        if (progreso.eventos === eventosOperacion) return
        eventosOperacion = progreso.eventos
        // Etapa (o reintento) nueva: el coordinador de operaciones la registra.
        if (progreso.ultimo) emitir({ tipo: 'operacion', evento: progreso.ultimo })
        if (relojesOperacion.etapa) clearTimeout(relojesOperacion.etapa)
        const limiteEtapa = progreso.ultimo?.limiteMs
        relojesOperacion.etapa = limiteEtapa ? setTimeout(() => controlador.abort(), limiteEtapa + LIMITES_OPERACION_CLIENTE.margenEtapaMs) : null
      }
      if (reader) {
        vigilar()
        while (true) {
          let lectura: ReadableStreamReadResult<Uint8Array>
          try {
            lectura = await reader.read()
          } finally {
            if (temporizadorInactividad) clearTimeout(temporizadorInactividad)
          }
          const { done, value } = lectura
          if (done) break
          vigilar()
          respuesta += decoder.decode(value, { stream: true })
          recibido = respuesta
          vigilarOperacion()
          // El marcador de propuesta (largo, en base64) nunca se pinta; el
          // progreso de una operación tampoco (sigue «Pensando»).
          const parcial = sinTextoFinalParcial(extraerMarcadorRecuperado(respuesta.replace(/\[\[PROPUESTA_LISTA:[^\]]*(\]\])?/, '')).texto).trim()
          if (parcial !== ultimoParcial || eventosOperacion === 0) {
            ultimoParcial = parcial
            emitir({ tipo: 'respuesta-parcial', texto: parcial })
          }
        }
      }
      detenerRelojesOperacion()

      // Operación terminada sin resultado (aviso del servidor): estado de
      // la interfaz, nunca una respuesta. Un turno duradero se consulta (el
      // servidor lo dejó fallido y se ofrece el reintento).
      const progresoFinal = leerProgresoOperacion(respuesta)
      if (progresoFinal.error !== null) {
        if (turnoDuradero) {
          // El servidor ya lo dejó fallido (lo confirma su cierre): «Reintentar»
          // y el aviso seguro del servidor; sin cierre, se consulta.
          const cierre = extraerMarcadorTurno(progresoFinal.texto).turno
          if (cierre?.estado === 'fallido') emitir({ tipo: 'turno', estado: 'fallido', requestId: turnoDuradero.requestId, ...(progresoFinal.error ? { mensaje: progresoFinal.error } : {}) })
          else recuperar()
          return
        }
        emitir({ tipo: 'error', mensaje: progresoFinal.error || 'No pude generar la respuesta. Toca para reintentar.' })
        return
      }
      respuesta = progresoFinal.texto

      // Confirmación de guardado del turno: solo el marcador del servidor
      // (emitido DESPUÉS de guardar) la da; sin él, el turno queda por
      // confirmar y el servicio lo consulta.
      // Resultado documental y comentario: los declara el servidor (nunca el texto del modelo).
      // Resultados históricos decididos por el servidor (restauración, consulta, aclaración).
      const { texto: sinRestauracion, restauraVersion, documentoRaizId: raizRestaurada } = extraerRestauraVersion(respuesta)
      const { texto: sinConsulta, consultaVersion } = extraerConsultaVersion(sinRestauracion)
      // La aclaración sobre cuál documento la continúa el servidor con su copia
      // canónica: aquí solo se retira del texto visible.
      const { texto: sinAclaracion, aclaracionVersion } = extraerAclaracionVersion(extraerAclaracionDocumento(sinConsulta).texto)
      const { texto: respuestaSinResultado, resultadoDocumental } = extraerResultadoDocumental(sinAclaracion)
      const { texto: respuestaSinComentario, comentario } = extraerComentario(respuestaSinResultado)
      const { texto: respuestaSinCalidad, calidad } = extraerCalidad(respuestaSinComentario)
      const { texto: respuestaSinResiduales, residuales } = extraerResiduales(respuestaSinCalidad)
      const { texto: respuestaConPresentaciones, fuentesConfirmadas } = extraerFuentesConfirmadas(respuestaSinResiduales)
      // Presentaciones (MPI): validadas contra las fuentes del mismo mensaje;
      // una inválida se descarta y el texto sigue intacto.
      const { texto: respuestaConVersion, presentaciones } = extraerPresentaciones(respuestaConPresentaciones, fuentesConfirmadas ?? [])
      // Versión o archivo derivado del documento referente (decididos por el servidor).
      const { texto: respuestaConDerivado, versionDe } = extraerVersionDe(respuestaConVersion)
      const { texto: respuestaSinFuentes, derivadoDe } = extraerDerivadoDe(respuestaConDerivado)
      const { texto: respuestaSinTurno, turno: marcaTurno } = extraerMarcadorTurno(respuestaSinFuentes)
      // Texto final normalizado por el servidor (ver textoFinalChat.ts).
      const { texto: respuestaSinRecuperado, recuperado } = extraerMarcadorRecuperado(respuestaSinTurno)
      const { texto: respuestaSinFinal, textoFinal } = extraerTextoFinal(respuestaSinRecuperado)
      const respuestaSinProceso = await this.procesarMarcadorDeProceso(respuestaSinFinal, texto, user?.id)
      const { texto: sinArchivo, archivo, archivos } = this.procesarMarcadorDeArchivo(respuestaSinProceso)
      const { texto: sinContenido, contenidoOriginal } = this.procesarMarcadorDeContenido(sinArchivo)
      const { texto: sinNavegacion, accionNavegacion } = this.procesarMarcadorDeNavegacion(sinContenido)
      const { texto: sinPerfil, perfilActualizado } = this.procesarMarcadorDePerfilActualizado(sinNavegacion)
      const { texto: sinPropuesta, propuestaLista } = this.procesarMarcadorDePropuestaLista(sinPerfil)
      const respuestaLimpia = textoFinal ?? sinPropuesta
      emitir({ tipo: 'respuesta-parcial', texto: respuestaLimpia })
      emitir({ tipo: 'respuesta-final', texto: respuestaLimpia, archivo, archivos, contenidoOriginal, accionNavegacion, perfilActualizado, propuestaLista, ...(fuentesConfirmadas ? { fuentesConfirmadas } : {}), ...(residuales ? { residuales } : {}), ...(calidad ? { calidad } : {}), ...(comentario ? { comentario } : {}), ...(restauraVersion && raizRestaurada ? { restauraVersion, documentoRaizId: raizRestaurada } : {}), ...(consultaVersion ? { consultaVersion } : {}), ...(aclaracionVersion ? { aclaracionVersion } : {}), ...(presentaciones ? { presentaciones } : {}), ...(versionDe ? { versionDe } : {}), ...(derivadoDe ? { derivadoDe } : {}), ...(turnoDuradero ? { turno: marcaTurno ?? { estado: 'sin_confirmar' as const, requestId: turnoDuradero.requestId } } : turno ? { turno: { estado: 'no_duradero' as const, requestId: turno.requestId } } : {}) })

      // Solo los documentos van al historial de documentos (primero por los
      // metadatos de entrega del servidor); las respuestas conversacionales
      // (saludos, consultas) no.
      const documento = documentoParaHistorial(respuestaLimpia, { contenidoOriginal, archivos, recuperado, resultadoDocumental })
      if (user && documento) await this.guardarEnHistorial(documento, perfil, user.id)
    } catch (err) {
      if (err instanceof DOMException && err.name === 'AbortError') {
        if (this.interrumpidoManualmente) return // interrupción intencional real, en silencio
        // Turno duradero: el servidor sigue y guarda la respuesta; se
        // consulta en vez de mostrar un error o generar de nuevo.
        if (turnoDuradero) {
          console.error(`[CHAT] turno sin respuesta completa por el stream (${porInactividad ? 'inactividad' : 'límite de tiempo'}) — se recupera`)
          recuperar()
          return
        }
        console.error('[CHAT] /api/chat no respondió dentro del tiempo límite — abortado automáticamente')
        emitir({ tipo: 'error', mensaje: 'Tardó demasiado en responder. Toca para reintentar.' })
        return
      }
      // Stream cortado después de que el servidor avisó que la operación falló.
      const avisoOperacion = leerProgresoOperacion(recibido).error
      if (avisoOperacion !== null && !turnoDuradero) {
        emitir({ tipo: 'error', mensaje: avisoOperacion || 'No pude generar la respuesta. Toca para reintentar.' })
        return
      }
      if (err instanceof ErrorLimiteDeTiempo) {
        console.error('[CHAT]', err.message)
        emitir({ tipo: 'error', mensaje: 'Tardó demasiado en responder. Toca para reintentar.' })
        return
      }
      // Señal explícita del servidor (ver app/api/chat/route.ts,
      // controller.error()) cuando el streaming se interrumpe A MITAD
      // de una respuesta ya empezada (ej. una planeación larga) — antes
      // esto caía en el genérico de abajo, indistinguible de un
      // problema real de red ("Error al conectar con la IA" cuando en
      // realidad la conexión sí conectó y ya venía transmitiendo texto
      // real). El docente ya tiene el texto parcial en pantalla — el
      // mensaje debe decir con honestidad que se cortó, no sugerir un
      // problema de conexión que no existió.
      // Turno duradero cortado por la red: también se recupera (si el
      // servidor lo marcó fallido, el servicio ofrece el reintento).
      if (turnoDuradero && !(err instanceof ErrorLimiteDeTiempo)) {
        console.error('[CHAT] turno cortado durante la transmisión — se recupera')
        recuperar()
        return
      }
      if (err instanceof Error && err.message === 'RESPUESTA_INTERRUMPIDA') {
        console.error('[CHAT] La respuesta se interrumpió a mitad de la transmisión')
        emitir({ tipo: 'error', mensaje: 'La respuesta se interrumpió antes de terminar. Vuelve a pedir la planeación.' })
        return
      }
      emitir({ tipo: 'error', mensaje: 'Error al conectar con la IA.' })
    } finally {
      if (temporizadorFetch) clearTimeout(temporizadorFetch)
      detenerRelojesOperacion()
    }
  }

  // Genera un documento existente en OTRO formato de forma mecánica
  // (nunca pasa por Claude — reutiliza el mismo endpoint/mecanismo de
  // FINALIZAR ARCHIVO que ya usa enviarTexto, ver app/api/chat/route.ts).
  // NUNCA emite eventos de chat (ni respuesta-parcial, ni
  // respuesta-final) y usa su PROPIO AbortController (nunca
  // this.controlador) para no interferir con una conversación de texto
  // en curso. Ver "CONTENCIÓN DEFINITIVA — retirar temporalmente
  // Convertir de todas las tarjetas de documentos": el botón que
  // llamaba a este método fue retirado de la interfaz; el método se
  // conserva como infraestructura para la conversión directa real que
  // se implementará más adelante, pero hoy ningún camino del
  // renderizado actual lo invoca.
  async generarArchivoDirecto(tipo: string, documentoTexto: string): Promise<ArchivoGeneradoInfo> {
    const controlador = new AbortController()
    const temporizador = setTimeout(() => controlador.abort(), TIMEOUT_FETCH_DOCUMENTO_MS)
    try {
      const { user, session, perfil } = await conLimiteDeTiempo(
        obtenerPerfilYSesion(),
        TIMEOUT_SESION_MS,
        'Tiempo de espera agotado obteniendo la sesión del docente'
      )
      const res = await fetch('/api/chat', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          mensaje: '',
          historial: [],
          contexto: '',
          institucionId: perfil?.institucion_id || null,
          userId: user?.id || null,
          accessToken: session?.access_token || null,
          zonaHoraria: obtenerZonaHorariaDispositivo(),
          finalizarArchivo: { tipo, documentoTexto },
        }),
        signal: controlador.signal,
      })
      if (!res.ok) {
        const detalle = await res.text().catch(() => '')
        let mensajeError = 'No fue posible generar el archivo.'
        try {
          const cuerpo = JSON.parse(detalle)
          if (typeof cuerpo?.error === 'string' && cuerpo.error.trim()) mensajeError = cuerpo.error
        } catch {
          // el cuerpo no era JSON — se usa el mensaje genérico
        }
        throw new Error(mensajeError)
      }
      const reader = res.body?.getReader()
      const decoder = new TextDecoder()
      let respuesta = ''
      if (reader) {
        while (true) {
          const { done, value } = await reader.read()
          if (done) break
          respuesta += decoder.decode(value, { stream: true })
        }
      }
      const { archivo } = this.procesarMarcadorDeArchivo(respuesta)
      if (!archivo) throw new Error('El servidor no devolvió un archivo válido.')
      return archivo
    } finally {
      clearTimeout(temporizador)
    }
  }

  // Marcador técnico con el archivo real ya generado y subido (ver
  // FINALIZAR ARCHIVO en app/api/chat/route.ts) — mismo patrón que
  // procesarMarcadorDeProceso: el docente nunca ve esta línea, se
  // extrae y se quita del texto visible antes de mostrarlo.
  // Un turno puede traer más de un adjunto (ej. planeación + hoja de
  // evaluación en la misma respuesta, ver "corrección funcional — falta
  // mostrar y descargar la planeación") — se extraen TODOS los
  // marcadores presentes, no solo el primero. `archivo` (singular) se
  // sigue devolviendo con el primero para que ningún flujo existente
  // de un solo documento (Word/PDF/PPT/Excel, ficha_descriptiva...)
  // tenga que cambiar.
  private procesarMarcadorDeArchivo(respuesta: string): { texto: string; archivo?: ArchivoGeneradoInfo; archivos?: ArchivoGeneradoInfo[] } {
    return extraerArchivos(respuesta)
  }

  // Marcador técnico con el contenido REAL redactado por Claude cuando
  // CASO 3 (ver app/api/chat/route.ts) generó contenido y archivo en el
  // mismo turno, sin documento previo que recuperar — nunca se muestra
  // en pantalla, solo permite que AsistenteService guarde un
  // documentoActivo con texto real, para que "ahora en PDF" después no
  // se quede sin fuente que reutilizar.
  private procesarMarcadorDeContenido(respuesta: string): { texto: string; contenidoOriginal?: string } {
    return extraerContenidoDocumento(respuesta)
  }

  // Marcador técnico con la acción de navegación resuelta por el
  // Clasificador de Nivel 0 (ver "consultar_alumno_lista" /
  // "navegar_alumno_lista" en app/api/chat/route.ts) — mismo patrón
  // que procesarMarcadorDeArchivo: el docente nunca ve esta línea.
  private procesarMarcadorDeNavegacion(respuesta: string): { texto: string; accionNavegacion?: AccionNavegacion } {
    const match = respuesta.match(/\[\[NAVEGACION:([^\]]+)\]\]/)
    if (!match) return { texto: respuesta }
    try {
      const binario = atob(match[1])
      const bytes = Uint8Array.from(binario, (c) => c.charCodeAt(0))
      const accionNavegacion = JSON.parse(new TextDecoder('utf-8').decode(bytes)) as AccionNavegacion
      return { texto: respuesta.replace(match[0], '').trim(), accionNavegacion }
    } catch {
      return { texto: respuesta.replace(match[0], '').trim() }
    }
  }

  // Propuesta de lista oficial firmada y registrada por el servidor (ver
  // LISTA OFICIAL en app/api/chat/route.ts) — mismo patrón que
  // procesarMarcadorDeNavegacion. Trae solo el token cifrado y la vista
  // mínima; aquí solo se comprueba su forma, el servidor decide al aplicar.
  private procesarMarcadorDePropuestaLista(respuesta: string): { texto: string; propuestaLista?: PropuestaListaParaCliente } {
    const match = respuesta.match(/\[\[PROPUESTA_LISTA:([^\]]+)\]\]/)
    if (!match) return { texto: respuesta }
    const texto = respuesta.replace(match[0], '').trim()
    try {
      const binario = atob(match[1])
      const bytes = Uint8Array.from(binario, (c) => c.charCodeAt(0))
      const propuesta: unknown = JSON.parse(new TextDecoder('utf-8').decode(bytes))
      return esPropuestaListaParaCliente(propuesta) ? { texto, propuestaLista: propuesta } : { texto }
    } catch {
      return { texto }
    }
  }

  // Marcador técnico sin datos propios (ver actualizar_perfil_docente en
  // app/api/chat/route.ts) — su sola presencia es la señal de que
  // perfiles_docentes cambió. El valor real nunca viaja en el marcador:
  // AsistenteService vuelve a leer la MISMA fuente única
  // (obtenerPerfilYSesion, ver lib/asistente/perfilDocente.ts) en vez de
  // confiar en una copia serializada aquí, para que nunca puedan
  // divergir dos representaciones del mismo perfil.
  private procesarMarcadorDePerfilActualizado(respuesta: string): { texto: string; perfilActualizado: boolean } {
    const match = respuesta.match(/\[\[PERFIL_ACTUALIZADO\]\]/)
    if (!match) return { texto: respuesta, perfilActualizado: false }
    return { texto: respuesta.replace(match[0], '').trim(), perfilActualizado: true }
  }

  // El modelo grande puede pedir continuar una tarea larga (varias fichas,
  // varios exámenes...) con un marcador técnico al final de su respuesta.
  // Esto es específico de cómo este motor conversa con Claude — otro
  // motor/proveedor podría no necesitar nada equivalente.
  private async procesarMarcadorDeProceso(respuesta: string, mensajeOriginal: string, userId: string | undefined): Promise<string> {
    const match = respuesta.match(/\[\[PROCESO:tipo=([^;]+);actual=(\d+);total=(\d+);estado=([^\]]+)\]\]/)
    if (!match || !userId) return respuesta

    const [marcadorCompleto, tipo, actual, total, estadoProceso] = match
    const nuevoEstado = estadoProceso.includes('completado') ? 'completado' : 'activo'
    const { data: existente } = await supabase
      .from('procesos_activos')
      .select('id, contexto')
      .eq('user_id', userId)
      .eq('tipo_proceso', tipo)
      .eq('estado', 'activo')
      .maybeSingle()

    if (existente) {
      const mensajeGuardado = existente.contexto?.mensajeOriginal || mensajeOriginal
      await supabase.from('procesos_activos').update({
        contexto: { actual: parseInt(actual), total: parseInt(total), mensajeOriginal: mensajeGuardado },
        estado: nuevoEstado,
        updated_at: new Date().toISOString(),
      }).eq('id', existente.id)
    } else {
      await supabase.from('procesos_activos').insert({
        user_id: userId,
        tipo_proceso: tipo,
        contexto: { actual: parseInt(actual), total: parseInt(total), mensajeOriginal },
        estado: nuevoEstado,
      })
    }
    return respuesta.replace(marcadorCompleto, '').trim()
  }

  private async guardarEnHistorial(documento: { contenido: string; origen: OrigenDocumento; grupo: GrupoDocumento; archivo: ArchivoOriginal | null }, perfil: any, userId: string) {
    const texto = documento.contenido
    const { error } = await supabase.from('documentos_generados').insert({
      user_id: userId,
      tipo: camposDeHistorial(texto).tipo,
      titulo: camposDeHistorial(texto).titulo,
      contenido: texto,
      campo_formativo: camposDeHistorial(texto).campoFormativo || perfil?.campo_formativo || null,
      // El grupo con el que se generó el documento, no el del perfil.
      grado: documento.grupo.grado,
      grupo: documento.grupo.grupo,
      origen: documento.origen,
      // Archivo original del documento, para recuperarlo desde Historial.
      archivo_id: documento.archivo?.id ?? null,
      archivo_formato: documento.archivo?.formato ?? null,
    })
    // 23505: ese archivo original ya tiene su registro (índice único por
    // archivo): el Historial ya está completo, no es un error.
    if (error && error.code !== '23505') console.error('[HISTORIAL] No se pudo guardar el documento en documentos_generados:', error.message)
  }
}
