// lib/chat/turnosChat.ts
//
// Turnos duraderos del Chat IA (etapa del servidor). Cada envío de texto
// que /api/chat atiende es un turno de public.turnos_chat (migración
// 20261129000000):
//
// - Identidad: (docente, request_id) + conversación del mismo docente, su
//   grupo y el mensaje del docente que lo originó. La adquisición es
//   atómica (adquirir_turno_chat): el mismo envío nunca se ejecuta dos
//   veces y una conversación tiene un solo turno activo.
// - Durabilidad: la generación NO depende de que el dispositivo consuma el
//   stream. Un puente lee el stream original desde el servidor y reenvía
//   cada fragmento al cliente mientras siga conectado; after() mantiene viva
//   la función hasta que la respuesta completa queda guardada (dentro de la
//   duración máxima de la ruta). Si el cliente se desconecta, solo se deja
//   de reenviar.
// - Persistencia antes del cierre: el stream del cliente se cierra solo
//   después de completar_turno_chat (turno + mensaje del asistente con
//   protocolo >= 1 + metadatos del ajuste, en una transacción). Un resultado
//   que no se pudo guardar marca el turno como fallido.
// - Sin turnos eternos: el plazo (vence_en) supera la duración máxima de la
//   función; si la función muere, el turno vence y se cierra como
//   interrumpido al consultarlo. Completar o fallar exigen la misma
//   ejecución y rechazan una finalización tardía.
// - Recuperar ≠ reejecutar: un turno terminado se reproduce sin IA; uno
//   fallido o interrumpido solo se vuelve a ejecutar con un reintento
//   explícito del cliente (reintento_de). Nunca hay reintentos automáticos;
//   los efectos académicos conservan su propia idempotencia (p. ej. la
//   publicación de versiones por borrador_clave).
// - Compatibilidad: el cliente actual (sin requestId ni protocoloTurno)
//   recibe exactamente el mismo stream; el servidor no crea su mensaje (lo
//   guarda el cliente con su propio id). Si la infraestructura de turnos no
//   está disponible, /api/chat responde como siempre.
//
// Alcance de esta etapa: el flujo de texto. Imágenes, archivos por
// finalizar, entregas con formato y voz siguen sin turno.

import { createHash, randomUUID } from 'node:crypto'
import { leerProgresoOperacion, sinMarcadoresDeOperacion } from '../asistente/progresoOperacion'
import { after } from 'next/server'
import { createClient, type SupabaseClient } from '@supabase/supabase-js'
import { marcadorDestinoAcademico, marcadorTurno as marca, mensajeDeRespuesta, textoVisibleDeRespuesta, type MarcaTurno } from '../asistente/textoFinalChat'
import { esDocumentoFormal } from '../asistente/documentos'
import { leerFuentesConfirmadas } from '../asistente/fuentesConfirmadas'
import { leerResiduales } from '../verificacion/advertencia'
import { leerCalidad } from '../verificacion/avisosCalidad'
import { presentacionesActivas } from '../presentacion/contrato'
import { ejecutarEnTurno, type ContextoTurno } from './contextoTurno'
import { MAX_COMENTARIO } from './comentarioDocumento'

// Duración máxima de /api/chat (180 s) + margen: si el plazo pasó, la
// función que lo ejecutaba ya no existe.
export const PLAZO_TURNO_SEGUNDOS = 210
export const MENSAJE_CONVERSACION_OCUPADA = 'Todavía estoy terminando la respuesta anterior de esta conversación. Espera unos segundos y vuelve a enviarlo.'
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const REQUEST_ID = /^[A-Za-z0-9:_-]{8,200}$/

export type TurnoPublico = {
  id: string
  request_id: string
  conversacion_id: string
  grupo_id: string | null
  estado: 'queued' | 'generating' | 'completed' | 'failed'
  codigo_error: 'interrumpido' | 'error_generacion' | 'error_persistencia' | null
  texto_crudo: string | null
  texto_parcial: string | null
  mensaje_usuario_id: string | null
  mensaje_asistente_id: string | null
  reintento_de: string | null
  reintentable: boolean
  creado_en: string
  completado_en: string | null
}
type ResultadoAdquisicion = { resultado: string; turno?: TurnoPublico; ejecucion_id?: string }

export type CuerpoChat = {
  mensaje?: unknown
  accessToken?: unknown
  conversacionId?: unknown
  esEdicionDocumento?: unknown
  formatoEntrega?: unknown
  finalizarArchivo?: unknown
  imagenBase64?: unknown
  imagenesBase64?: unknown
  channel?: unknown
  requestId?: unknown
  mensajeUsuarioId?: unknown
  protocoloTurno?: unknown
  reintentoDe?: unknown
}

export type DependenciasTurno = {
  clienteDocente: (accessToken: string) => SupabaseClient
  clienteServidor: () => SupabaseClient | null
  // Mantiene viva la función hasta que la tarea termine (after()).
  despues: (tarea: () => Promise<unknown>) => void
}

let servidor: SupabaseClient | null = null
export const dependenciasReales: DependenciasTurno = {
  clienteDocente: (accessToken) => createClient(process.env.NEXT_PUBLIC_SUPABASE_URL!, process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!, {
    global: { headers: { Authorization: `Bearer ${accessToken}` } },
    auth: { persistSession: false, autoRefreshToken: false },
  }),
  // service_role: la única que puede completar o fallar un turno.
  clienteServidor: () => {
    const llave = process.env.SUPABASE_SERVICE_ROLE_KEY
    if (!llave || !process.env.NEXT_PUBLIC_SUPABASE_URL) return null
    servidor ??= createClient(process.env.NEXT_PUBLIC_SUPABASE_URL, llave, { auth: { persistSession: false, autoRefreshToken: false } })
    return servidor
  },
  despues: (tarea) => after(tarea),
}

// Envío de texto que se atiende como turno (alcance de esta etapa).
export function esTurnoDeTexto(cuerpo: CuerpoChat | null): cuerpo is CuerpoChat & { mensaje: string; accessToken: string; conversacionId: string } {
  return !!cuerpo
    && typeof cuerpo.mensaje === 'string' && cuerpo.mensaje.trim().length > 0
    && typeof cuerpo.accessToken === 'string' && cuerpo.accessToken.length > 0
    && typeof cuerpo.conversacionId === 'string' && UUID.test(cuerpo.conversacionId)
    && !cuerpo.imagenBase64 && !cuerpo.imagenesBase64 && !cuerpo.finalizarArchivo && !cuerpo.formatoEntrega
    && cuerpo.channel !== 'voice'
}

// Huella del CONTENIDO del envío: el mismo request_id con otro contenido es
// un conflicto, nunca el mismo turno.
export function huellaSolicitud(cuerpo: CuerpoChat & { mensaje: string; conversacionId: string }): string {
  return createHash('sha256').update(JSON.stringify([cuerpo.conversacionId, cuerpo.mensaje, cuerpo.esEdicionDocumento === true, typeof cuerpo.mensajeUsuarioId === 'string' ? cuerpo.mensajeUsuarioId : null]), 'utf8').digest('hex')
}

// Texto visible y marcador de cierre: compartidos con el cliente
// (lib/asistente/textoFinalChat.ts), que adopta exactamente el mismo texto.
export { textoVisibleDeRespuesta }
// Marcador de cierre para clientes con protocolo de turnos (nunca para el
// cliente actual): identidad del turno y del mensaje del asistente.
export function marcadorTurno(datos: MarcaTurno): string {
  return marca(datos)
}

function textoPlano(texto: string, status = 200): Response {
  return new Response(texto, { status, headers: { 'Content-Type': 'text/plain; charset=utf-8' } })
}
function json(datos: Record<string, unknown>, status: number): Response {
  return new Response(JSON.stringify(datos), { status, headers: { 'Content-Type': 'application/json; charset=utf-8' } })
}

// Puente servidor → cliente: el servidor consume TODO el stream original
// (la generación nunca espera al dispositivo); cada fragmento se reenvía
// mientras el cliente siga conectado (si cancela, solo se deja de reenviar).
// El texto de una respuesta del chat es pequeño, así que el búfer del lado
// del cliente no necesita contrapresión. Se cierra solo después de
// alTerminar (la persistencia).
export function puenteDuradero(
  fuente: ReadableStream<Uint8Array>,
  alTerminar: (crudo: string) => Promise<string | null>,
  alFallar: (crudo: string, error: unknown) => Promise<void>,
  despues: DependenciasTurno['despues']
): ReadableStream<Uint8Array> {
  let control!: ReadableStreamDefaultController<Uint8Array>
  let clienteConectado = true
  const salida = new ReadableStream<Uint8Array>({
    start(c) { control = c },
    cancel() { clienteConectado = false },
  })
  const enviar = (accion: () => void) => {
    if (!clienteConectado) return
    try { accion() } catch { clienteConectado = false }
  }
  const bomba = (async () => {
    const lector = fuente.getReader()
    const decodificador = new TextDecoder()
    let crudo = ''
    try {
      for (;;) {
        const { done, value } = await lector.read()
        if (done) break
        crudo += decodificador.decode(value, { stream: true })
        enviar(() => control.enqueue(value))
      }
      crudo += decodificador.decode()
    } catch (error) {
      await alFallar(crudo, error).catch((e) => console.error('[TURNO] no se pudo registrar la falla:', e))
      enviar(() => control.error(error))
      return
    }
    let cola: string | null = null
    try {
      cola = await alTerminar(crudo)
    } catch (e) {
      console.error('[TURNO] error al guardar el resultado:', e)
    }
    if (cola) enviar(() => control.enqueue(new TextEncoder().encode(cola!)))
    enviar(() => control.close())
  })()
  despues(() => bomba)
  return salida
}

// Punto de entrada: envuelve el manejador de /api/chat sin cambiar su
// interior.
export async function conTurnoDuradero(req: Request, procesar: (req: Request) => Promise<Response>, deps: DependenciasTurno = dependenciasReales): Promise<Response> {
  const cuerpo = (await req.clone().json().catch(() => null)) as CuerpoChat | null
  if (!esTurnoDeTexto(cuerpo)) return procesar(req)
  const servidorTurnos = deps.clienteServidor()
  if (!servidorTurnos) return procesar(req)

  const delCliente = typeof cuerpo.requestId === 'string' && REQUEST_ID.test(cuerpo.requestId)
  const requestId = delCliente ? (cuerpo.requestId as string) : `srv-${randomUUID()}`
  // Protocolo 1 solo con identidad del cliente (requestId y su mensaje).
  const protocolo = delCliente && cuerpo.protocoloTurno === 1 && typeof cuerpo.mensajeUsuarioId === 'string' ? 1 : 0
  const { data, error } = await deps.clienteDocente(cuerpo.accessToken).rpc('adquirir_turno_chat', {
    p_request_id: requestId,
    p_conversacion_id: cuerpo.conversacionId,
    p_mensaje_usuario_id: protocolo === 1 ? cuerpo.mensajeUsuarioId : null,
    p_huella: huellaSolicitud(cuerpo),
    p_protocolo: protocolo,
    p_reintento_de: protocolo === 1 && typeof cuerpo.reintentoDe === 'string' && REQUEST_ID.test(cuerpo.reintentoDe) ? cuerpo.reintentoDe : null,
    p_plazo_segundos: PLAZO_TURNO_SEGUNDOS,
  })
  const adquisicion = data as ResultadoAdquisicion | null
  if (error || !adquisicion?.resultado) {
    // Sin infraestructura de turnos (p. ej. migración pendiente): como siempre.
    console.error('[TURNO] adquisición no disponible; se atiende sin turno:', error?.message ?? 'sin respuesta')
    return procesar(req)
  }
  const turno = adquisicion.turno
  console.log(`[TURNO] ${adquisicion.resultado} request=${requestId.slice(0, 12)} protocolo=${protocolo}`)

  switch (adquisicion.resultado) {
    case 'adquirido':
      break
    case 'completado':
      // Recuperar: la respuesta guardada, sin volver a ejecutar ni llamar a la IA.
      return textoPlano(`${turno!.texto_crudo ?? ''}${protocolo === 1 ? marcadorTurno({ estado: 'completado', requestId, turnoId: turno!.id, mensajeAsistenteId: turno!.mensaje_asistente_id, creadoEn: turno!.completado_en }) : ''}`)
    case 'ocupada':
      return protocolo === 1 ? json({ estadoTurno: 'ocupada', requestId, error: MENSAJE_CONVERSACION_OCUPADA }, 409) : textoPlano(MENSAJE_CONVERSACION_OCUPADA)
    case 'en_proceso':
    case 'mensaje_en_curso':
    case 'fallido':
    case 'conflicto':
    case 'reintento_requerido':
    case 'reintento_invalido':
      return json({ estadoTurno: adquisicion.resultado, requestId, turno: turno ?? null }, 409)
    default:
      // conversacion_invalida, grupo_invalido, mensaje_invalido, parametros_invalidos:
      // el cliente actual sigue como siempre (la ruta valida lo suyo); con
      // protocolo, es un envío inválido.
      return protocolo === 1 ? json({ estadoTurno: adquisicion.resultado, requestId }, 400) : procesar(req)
  }

  const turnoId = turno!.id
  const ejecucionId = adquisicion.ejecucion_id!
  const fallar = async (codigo: 'error_generacion' | 'error_persistencia', parcial: string, detalle: string) => {
    const r = await servidorTurnos.rpc('fallar_turno_chat', { p_turno_id: turnoId, p_ejecucion_id: ejecucionId, p_codigo: codigo, p_texto_parcial: parcial, p_error: detalle.slice(0, 500) })
    if (r.error) console.error('[TURNO] no se pudo marcar fallido:', r.error.message)
  }
  const contexto: ContextoTurno = { conversacionId: cuerpo.conversacionId, ajuste: null, vinculo: null, identidad: { requestId, turnoId, ejecucionId } }
  let respuesta: Response
  try {
    respuesta = await ejecutarEnTurno(contexto, () => procesar(req))
  } catch (e) {
    await fallar('error_generacion', '', e instanceof Error ? e.message : String(e))
    throw e
  }
  if (!respuesta.ok || !respuesta.body) {
    const texto = await respuesta.text().catch(() => '')
    await fallar('error_generacion', texto, `http ${respuesta.status}`)
    return new Response(texto, { status: respuesta.status, headers: respuesta.headers })
  }

  const alTerminar = async (recibido: string): Promise<string | null> => {
    // Progreso de una operación (lib/chat/operacionChat.ts): nunca se guarda.
    // Una operación que terminó sin resultado deja el turno fallido (se
    // recupera como tal y se ofrece el reintento), nunca un mensaje.
    const progreso = leerProgresoOperacion(recibido)
    const crudo = progreso.texto
    if (progreso.error !== null) {
      await fallar('error_generacion', crudo, 'operacion sin resultado')
      return protocolo === 1 ? marcadorTurno({ estado: 'fallido', requestId, turnoId, codigoError: 'error_generacion' }) : null
    }
    // El mensaje tal como lo guarda el chat: texto visible y tarjetas de
    // archivo/contenido (referencias a archivos ya generados; nada se
    // vuelve a generar). null si depende del estado del cliente.
    const mensaje = mensajeDeRespuesta(crudo)
    const visible = mensaje?.texto ?? null
    // Presentaciones (MPI): solo las identidades de las que el servidor
    // registró y difirió a este turno (contexto), nunca las que aparezcan en el
    // texto; la base copia su snapshot canónico (migración 20261223000000).
    const presentaciones = presentacionesActivas() && mensaje && contexto.presentaciones?.length ? contexto.presentaciones : null
    const tarjetas = mensaje && (mensaje.archivo || mensaje.contenidoDocumento || presentaciones) ? { ...(mensaje.archivo ? { archivo: mensaje.archivo, archivos: mensaje.archivos } : {}), ...(mensaje.contenidoDocumento ? { contenidoDocumento: mensaje.contenidoDocumento } : {}), ...(presentaciones ? { presentacionesRef: presentaciones.map((p) => p.id) } : {}) } : null
    // Procedencia que la ruta validó y difirió al turno (nunca el marcador del
    // texto ni el cliente), en la misma inserción del mensaje.
    const fuentes = mensaje ? leerFuentesConfirmadas(contexto.fuentes ?? []) : []
    // Vínculo documental que la ruta validó y difirió al turno (nunca los
    // marcadores del texto): se guarda atómicamente con el mensaje.
    // Residuales del material definitivo (calculados por la ruta tras todas las
    // reparaciones; nunca del cliente ni del texto): con el mensaje.
    const residuales = mensaje ? leerResiduales(contexto.residuales ?? []) : []
    // Estado de calidad de la entrega (no un defecto: revisión no realizada,
    // fuentes solicitadas sin respaldo), calculado por la ruta: con el mensaje.
    const calidad = mensaje ? leerCalidad(contexto.calidad ?? null) : null
    // Comentario de una respuesta compuesta que la ruta separó y difirió (nunca
    // el marcador del texto): con el mensaje, fuera de su texto.
    const comentario = mensaje && typeof contexto.comentario === 'string' && contexto.comentario.trim() ? contexto.comentario.trim().slice(0, MAX_COMENTARIO) : null
    // Aclaración sobre versiones decidida por el servidor (P2c): con el mensaje.
    const aclaracionVersion = mensaje && contexto.aclaracionVersion ? contexto.aclaracionVersion : null
    const aclaracionDocumento = mensaje && contexto.aclaracionDocumento ? contexto.aclaracionDocumento : null
    // Identidad académica del documento (resuelta por la ruta): solo con un
    // documento en el mensaje (tarjeta con su contenido, versión o archivo
    // derivado, o un documento formal en el texto); nunca con una
    // restauración ni con una aclaración.
    const conDocumento = !!mensaje && (!!mensaje.contenidoDocumento || !!mensaje.archivo || !!(contexto.vinculo && !('restauraVersion' in contexto.vinculo)) || esDocumentoFormal(visible ?? ''))
    const destinoAcademico = conDocumento && contexto.destinoAcademico && !aclaracionVersion && !aclaracionDocumento && !(contexto.vinculo && 'restauraVersion' in contexto.vinculo) ? contexto.destinoAcademico : null
    // Identidad de planeación: solo con el documento mismo en el mensaje y sin
    // otro vínculo documental ni aclaración (la base lo exige y lo valida).
    const planeacionVersion = mensaje?.contenidoDocumento && contexto.planeacionVersion && !contexto.vinculo && !aclaracionVersion && !aclaracionDocumento ? contexto.planeacionVersion : null
    const contenido = tarjetas || contexto.vinculo || fuentes.length || residuales.length || calidad || comentario || aclaracionVersion || aclaracionDocumento || destinoAcademico ? { ...(destinoAcademico ? { destinoAcademico } : {}), ...(planeacionVersion ? { planeacionVersion } : {}), ...(tarjetas ?? {}), ...(contexto.vinculo ?? {}), ...(fuentes.length ? { fuentesConfirmadas: fuentes } : {}), ...(residuales.length ? { residuales } : {}), ...(calidad ? { calidad } : {}), ...(comentario ? { comentario } : {}), ...(aclaracionVersion ? { aclaracionVersion } : {}), ...(aclaracionDocumento ? { aclaracionDocumento } : {}) } : null
    // Una restauración (o una aclaración) solo existe guardada con el mensaje del
    // servidor (protocolo 1): sin materialización, el turno falla y nada cambia
    // (fail-closed; nunca se aplica desde el marcador).
    const exigeMaterializar = !!(contexto.vinculo && 'restauraVersion' in contexto.vinculo) || !!aclaracionVersion || !!aclaracionDocumento
    if (exigeMaterializar && (protocolo !== 1 || visible === null)) {
      await fallar('error_persistencia', crudo, 'restauración o aclaración sin mensaje del servidor')
      return protocolo === 1 ? marcadorTurno({ estado: 'fallido', requestId, turnoId, codigoError: 'error_persistencia' }) : null
    }
    // Un borrador de ajuste sin mensaje no se podría aprobar: no es un resultado utilizable.
    if (protocolo === 1 && contexto.ajuste && visible === null) {
      await fallar('error_persistencia', crudo, 'borrador de ajuste sin texto final')
      return marcadorTurno({ estado: 'fallido', requestId, turnoId, codigoError: 'error_persistencia' })
    }
    // Vigencia inmediatamente antes de persistir (operación pendiente continuada).
    if (contexto.precondicion && !(await contexto.precondicion().catch(() => false))) {
      await fallar('error_persistencia', crudo, 'precondición del turno no vigente')
      return protocolo === 1 ? marcadorTurno({ estado: 'fallido', requestId, turnoId, codigoError: 'error_persistencia' }) : null
    }
    const completarCon = (c: typeof contenido) => servidorTurnos.rpc('completar_turno_chat', {
      p_turno_id: turnoId,
      p_ejecucion_id: ejecucionId,
      // Copia AUTORITATIVA de la identidad académica en el texto crudo del turno
      // (turnos_chat, que el cliente no puede modificar).
      p_texto_crudo: destinoAcademico ? `${crudo}${marcadorDestinoAcademico(destinoAcademico)}` : crudo,
      p_texto_final: visible,
      p_materializar: protocolo === 1 && visible !== null,
      p_ajuste: contexto.ajuste,
      p_contenido: protocolo === 1 && visible !== null ? c : null,
    })
    let enviado = contenido
    let r = await completarCon(enviado)
    // Identidad académica (20261231000005): NUNCA se reintenta sin ella. Un
    // rechazo (identidad inválida, origen no autorizado, incoherencia o una base
    // sin la migración: contenido_invalido en ambos casos, indistinguibles) deja
    // el turno fallido; los reintentos de abajo la conservan siempre.
    // Una base sin la migración del comentario (20261231000000, pendiente)
    // rechaza la clave: el mensaje se guarda sin él (atómico) y el cliente lo
    // conserva del marcador del turno.
    if (r.error && comentario && enviado) {
      console.warn(`[TURNO] comentario rechazado al guardar (${r.error.message}); se guarda el mensaje sin él`)
      const sinComentario: Record<string, unknown> = { ...enviado }
      delete sinComentario.comentario
      enviado = Object.keys(sinComentario).length ? sinComentario as typeof contenido : null
      r = await completarCon(enviado)
    }
    // Una base sin la migración del estado de calidad (20261229000000, pendiente)
    // rechaza la clave: el mensaje se guarda sin ella (atómico) y el cliente la
    // conserva del marcador del turno.
    if (r.error && calidad && enviado) {
      console.warn(`[TURNO] calidad rechazada al guardar (${r.error.message}); se guarda el mensaje sin ella`)
      const sinCalidad: Record<string, unknown> = { ...enviado }
      delete sinCalidad.calidad
      enviado = Object.keys(sinCalidad).length ? sinCalidad as typeof contenido : null
      r = await completarCon(enviado)
    }
    // Una base sin la migración de residuales (20261226000000) rechaza la
    // clave: el mensaje se guarda sin ellos (atómico: el intento rechazado no
    // dejó nada) y el cliente los conserva del marcador como metadata.
    if (r.error && residuales.length && enviado) {
      console.warn(`[TURNO] residuales rechazados al guardar (${r.error.message}); se guarda el mensaje sin ellos`)
      const sinResiduales: Record<string, unknown> = { ...enviado }
      delete sinResiduales.residuales
      enviado = Object.keys(sinResiduales).length ? sinResiduales as typeof contenido : null
      r = await completarCon(enviado)
    }
    // Una base sin la migración de fuentes (20261225000000) rechaza la clave:
    // el mensaje se guarda sin ellas y el cliente las agrega como siempre (la
    // función es atómica: el intento rechazado no dejó nada).
    if (r.error && fuentes.length && enviado) {
      console.warn(`[TURNO] fuentes rechazadas al guardar (${r.error.message}); se guarda el mensaje sin ellas`)
      const sinFuentes: Record<string, unknown> = { ...enviado }
      delete sinFuentes.fuentesConfirmadas
      enviado = Object.keys(sinFuentes).length ? sinFuentes as typeof contenido : null
      r = await completarCon(enviado)
    }
    // Un visual que la base rechaza nunca cuesta el mensaje: se guarda el turno
    // sin presentaciones (la función es atómica: el primer intento no dejó nada).
    if (r.error && presentaciones && enviado) {
      console.warn(`[MPI] presentaciones rechazadas al guardar (${r.error.message}); se guarda el mensaje sin ellas`)
      const { presentacionesRef: _rechazadas, ...sinPresentaciones } = enviado as Record<string, unknown>
      enviado = Object.keys(sinPresentaciones).length ? sinPresentaciones as typeof contenido : null
      r = await completarCon(enviado)
    }
    const fuentesGuardadas = !!(enviado as Record<string, unknown> | null)?.fuentesConfirmadas
    const completado = r.data as ResultadoAdquisicion | null
    if (r.error || completado?.resultado !== 'completado') {
      // Error de persistencia: nada quedó a medias (la función es atómica).
      if (r.error) await fallar('error_persistencia', crudo, r.error.message)
      console.error(`[TURNO] no se completó: ${r.error?.message ?? completado?.resultado}`)
      return protocolo === 1 ? marcadorTurno({ estado: 'fallido', requestId, turnoId, codigoError: completado?.turno?.codigo_error ?? 'error_persistencia' }) : null
    }
    return protocolo === 1 ? marcadorTurno({ estado: 'completado', requestId, turnoId, mensajeAsistenteId: completado.turno?.mensaje_asistente_id ?? null, creadoEn: completado.turno?.completado_en ?? null, ...(fuentesGuardadas ? { fuentesGuardadas: true } : {}) }) : null
  }
  const alFallar = (crudo: string, e: unknown) => fallar('error_generacion', sinMarcadoresDeOperacion(crudo), e instanceof Error ? e.message : String(e))
  return new Response(puenteDuradero(respuesta.body, alTerminar, alFallar, deps.despues), { status: respuesta.status, headers: respuesta.headers })
}
