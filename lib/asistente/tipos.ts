// lib/asistente/tipos.ts
//
// Interfaces núcleo del Asistente IA de Docente IA. Ningún módulo de la
// aplicación (Lista, Asistencias, Planeaciones, Fichas, memoria,
// herramientas) debe importar un SDK de un proveedor de IA directamente.
// Todo pasa por estas interfaces. Un proveedor (OpenAI, Claude, Gemini...)
// es una implementación intercambiable de MotorConversacional; cambiar de
// proveedor significa escribir una clase nueva que la implemente y
// cambiar qué motor se instancia — nada más en la aplicación se entera.

import type { CalidadEntrega } from '@/lib/verificacion/avisosCalidad'
import type { PropuestaListaParaCliente, VistaOperacionPropuestaLista } from '../listaOficial/vistaPropuestaLista'
import type { FormatoEntrega } from './documentos'
import type { MarcaTurno } from './textoFinalChat'
import type { FuenteConfirmada } from './fuentesConfirmadas'
import type { Residual } from '../verificacion/advertencia'
import type { Presentacion } from '../presentacion/contrato'
import type { EventoOperacion } from './progresoOperacion'

export type RolMensaje = 'usuario' | 'asistente' | 'herramienta'

// Archivo real generado por una de las 7 herramientas (ver
// lib/asistente/documentos.ts TipoHerramienta y lib/documentGen/
// herramientas.ts) — cuando está presente, la burbuja del mensaje
// muestra un botón de descarga real en vez de la tarjeta de borrador.
// tamanoBytes es opcional: los archivos generados antes de este campo
// (ya guardados en conversaciones existentes) siguen restaurándose sin
// él — la tarjeta universal simplemente no muestra el tamaño si falta.
//
// tipoDocumento/descripcion (corrección "el adjunto de planeación abre
// la hoja de evaluación"): campos opcionales y aditivos, solo los usan
// los documentos de planeación/hoja de evaluación — cuando están
// presentes, la tarjeta muestra un título legible ("📘 Planeación
// didáctica") en vez del nombre técnico del archivo. tipoDocumento
// además viaja como parámetro explícito en la URL de vista previa
// (nunca se infiere solo de a qué ruta se llegó ni del nombre del
// archivo) — cada ruta de vista previa lo valida server-side antes de
// generar nada, para que un documento nunca pueda servir el contenido
// del otro.
export type TipoDocumentoPlaneacion = 'planeacion' | 'hoja_evaluacion'
// Hito 4d-2 — documentos académicos (ficha y reportes): la tarjeta guarda
// los ids de archivo y el referente; nunca una URL firmada ni el texto.
export type TipoDocumentoAcademico = 'ficha_descriptiva' | 'reporte_individual' | 'reporte_grupal'
export const TIPOS_DOCUMENTO_ACADEMICO: readonly TipoDocumentoAcademico[] = ['ficha_descriptiva', 'reporte_individual', 'reporte_grupal']
// Mensajes únicos de Ver, Descargar y Copiar (Chat y Lista): eliminación o
// archivo inexistente (definitivo) frente a un fallo pasajero (reintentable).
export const MENSAJE_DOCUMENTO_NO_DISPONIBLE = 'Este documento ya no está disponible. Si lo necesitas, pídelo de nuevo en el Chat.'
export const MENSAJE_DOCUMENTO_FALLO_TEMPORAL = 'No se pudo abrir el documento en este momento. Intenta de nuevo en unos minutos.'
export const esArchivoAcademico = (a: { tipoDocumento?: string; archivoId?: string }) =>
  !!a.archivoId && (TIPOS_DOCUMENTO_ACADEMICO as readonly string[]).includes(a.tipoDocumento ?? '')
// Referente documental persistible (ids canónicos, sin datos personales).
export type ReferenteDocumentalTarjeta = {
  version: 1
  tipo: TipoDocumentoAcademico
  grupoId: string
  cicloEscolarId: string
  alumnoId: string | null
  inscripcionId: string | null
  alcance: { tipo: 'ciclo' } | { tipo: 'periodo'; id: string } | { tipo: 'sin_periodo' }
  clave: string
  numero: number
}
export type ArchivoGeneradoInfo = {
  tipo: string
  nombre: string
  url: string
  tamanoBytes?: number
  // Id del registro del archivo en archivos_generados (etapa 3B-2A). Solo
  // en archivos nuevos; los anteriores no lo tienen.
  archivoId?: string
  // Grado y grupo con los que se armó el encabezado del archivo (el grupo
  // de la conversación, ver perfilConGrupoAcademico). Vacíos si no había
  // grupo confirmado. El historial de documentos registra estos mismos.
  grupoAcademico?: { grado: string; grupo: string }
  tipoDocumento?: TipoDocumentoPlaneacion | TipoDocumentoAcademico
  referente?: ReferenteDocumentalTarjeta
  descripcion?: string
  // urlVer (CORRECCIÓN AISLADA — "separar 'Ver PDF' de 'Descargar
  // PDF'"): URL alterna EXCLUSIVA para visualización en línea de un
  // PDF (Content-Disposition: inline) — solo presente cuando el
  // documento es planeación/hoja de evaluación en PDF. `url` sigue
  // siendo, sin ningún cambio, la ruta de DESCARGA forzada (la que ya
  // usaba TarjetaDescarga antes de este ajuste). Un pdf sin urlVer
  // (documento genérico de FINALIZAR ARCHIVO fuera de
  // planeación/hoja) sigue mostrando el botón único de siempre.
  urlVer?: string
  // EVAL-1G — id real de proyectos_seguimiento (ver lib/seguimiento/
  // tipos.ts), solo presente cuando tipoDocumento==='hoja_evaluacion'.
  // Es lo único que la tarjeta necesita para poder ofrecer "Subir foto
  // ya contestada" (CapturaHoja.tsx) — sin él, esa acción no puede
  // resolver a qué proyecto pertenece la hoja, así que simplemente no
  // se muestra. Campo aditivo: una tarjeta de hoja generada ANTES de
  // este cambio (ya persistida en una conversación existente) no lo
  // trae — se restaura igual, solo sin esa acción nueva, nunca rompe.
  proyectoSeguimientoId?: string
}

// Botón de acción sobre un mensaje del asistente (ver "Mejora del flujo
// inteligente de actualización del Calendario Escolar") — el docente
// confirma con un toque, sin tener que escribir. `estilo` decide el
// color del botón (primario = verde, la acción recomendada; secundario
// = gris, cancelar/alternativa). Genérico a propósito: cualquier flujo
// futuro que necesite "proponer → confirmar con un botón" reutiliza
// este mismo tipo en vez de inventar otro.
export type AccionMensaje = { id: string; etiqueta: string; estilo: 'primario' | 'secundario' }

// Acción de navegación que el Chat IA puede proponer o ejecutar sobre
// otro módulo de la aplicación (ver "Integración de comandos verbales
// con navegación y consulta interna") — hoy solo cubre lo que
// realmente existe como pantalla navegable: Lista (con sus pestañas
// reales, ver Pestana en app/dashboard/lista/[alumnoId]/page.tsx —
// tipado aquí como string suelto para no importar un tipo de un
// archivo "page.tsx", nunca idiomático en Next.js). Calendario e
// Historial quedan para una siguiente etapa.
export type ModuloNavegable = 'lista'
export type TipoAccionNavegacion = 'abrir_modulo' | 'abrir_registro' | 'resaltar_registro'
export type AccionNavegacion = {
  modulo: ModuloNavegable
  accion: TipoAccionNavegacion
  alumnoId?: string
  pestana?: string
  filtros?: Record<string, string>
  // true = navegar de inmediato ("Abre a Sergio en la lista"); false =
  // solo ofrecer el botón "Abrir en Lista" sin cambiar de pantalla
  // ("Muéstrame a Sergio en la lista") — ver DIFERENCIA ENTRE
  // CONSULTAR Y NAVEGAR del RFC.
  automatica: boolean
}

export type TipoAccionCalendario = 'agregar' | 'corregir' | 'eliminar'

// Una diferencia detectada entre la foto del calendario oficial y
// calendario_eventos real — ver lib/calendario/analisisCalendario.ts.
// `id` identifica la fila real a modificar/eliminar (ausente en
// 'agregar', obligatorio en 'corregir'/'eliminar' — así nunca hace
// falta re-adivinar qué fila es cuál al aplicar los cambios).
export type DiferenciaCalendario = {
  accion: TipoAccionCalendario
  id?: string
  evento: { titulo: string; fecha: string; tipo: string; color: string; descripcion: string }
  motivo: string
}

export type MensajeConversacion = {
  id: string
  rol: RolMensaje
  texto: string
  creadoEn: number
  // Procedencia: la respuesta se construyó con datos canónicos de una
  // herramienta (referencias, no hechos). Metadata que viaja en
  // mensajes_chat.contenido; el servidor la usa como referente del turno
  // siguiente, nunca como autorización (lib/asistente/fuentesConfirmadas.ts).
  fuentesConfirmadas?: FuenteConfirmada[]
  // Defectos objetivos que el material definitivo conserva, según el SERVIDOR
  // (mensajes_chat.contenido.residuales): única fuente de la advertencia.
  residuales?: Residual[]
  // Estado de calidad de la entrega según el SERVIDOR (no un defecto:
  // mensajes_chat.contenido.calidad): revisión no realizada o fuentes
  // solicitadas sin respaldo (lib/verificacion/avisosCalidad.ts).
  calidad?: CalidadEntrega
  // Comentario conversacional de una respuesta compuesta (documento + comentario,
  // lib/chat/comentarioDocumento.ts): ligado al mensaje, nunca parte del documento
  // (mensajes_chat.contenido.comentario).
  comentario?: string
  // Presentaciones del MPI (lib/presentacion): bloques visuales validados que
  // complementan el texto; sus índices de fuentes apuntan a fuentesConfirmadas.
  // Viajan en mensajes_chat.contenido y se revalidan al dibujarse.
  presentaciones?: Presentacion[]
  // Identidades de esas presentaciones tal como viajan en mensajes_chat (la
  // base copia el snapshot canónico registrado por el servidor; el cliente
  // nunca sube su contenido). Llegan con las filas leídas del servidor.
  presentacionesRef?: string[]
  archivo?: ArchivoGeneradoInfo
  // Varios archivos generados en ESTE mismo turno (ej. planeación +
  // hoja de evaluación en la misma respuesta) — campo nuevo y aditivo,
  // mismo criterio que `imagenes` más abajo: nunca reemplaza a
  // `archivo` (singular), que sigue siendo exactamente el mismo campo
  // que usan todos los flujos de un solo documento (Word/PDF/PPT/Excel
  // de "FINALIZAR ARCHIVO", ficha_descriptiva...) sin ningún cambio.
  // `archivos` solo se llena cuando el turno trae 2 o más adjuntos a
  // la vez — cuando trae exactamente uno, sigue viajando únicamente en
  // `archivo`, igual que siempre.
  archivos?: ArchivoGeneradoInfo[]
  // Texto real del documento que este mensaje entregó SOLO como archivo
  // (CASO 3 en /api/chat: en `texto` queda "Documento generado
  // correctamente."). Lo usa únicamente "Copiar" (copiarRespuesta.ts);
  // no cambia lo que se muestra. Se guarda y restaura con el resto del
  // mensaje (lib/asistente/persistencia.ts). Mensajes anteriores no lo
  // tienen y no se reconstruye.
  contenidoDocumento?: string
  // Aviso técnico del transporte (tiempo agotado, conexión, servidor):
  // estado de la interfaz, no contenido. Se muestra en la conversación
  // abierta, pero nunca se guarda (local ni mensajes_chat), nunca va al
  // historial del modelo y desaparece al recargar.
  errorTecnico?: true
  // Solicitud del DOCENTE que no llegó a responderse porque se canceló
  // («Alto») o la sustituyó una intervención posterior. Se muestra como
  // siempre, pero queda fuera del contexto ejecutable (historial que reciben
  // Nivel0 y el modelo): nunca vuelve a ejecutarse como instrucción
  // pendiente. Viaja con el mensaje (mensajes_chat.contenido).
  solicitudCancelada?: 'cancelada' | 'sustituida'
  // Versiones de un documento (P2b), solo en mensajes nuevos: una versión
  // creada por una edición guarda la versión inmediata anterior
  // (versionDe) y la identidad estable del documento (documentoRaizId: el
  // id del documento original, igual en todas sus versiones aunque cambie
  // el título). Una entrega de archivo (conversión o archivo reutilizado)
  // guarda la versión exacta usada (documentoOrigenId) y no es una versión.
  // Un mensaje sin estos campos es su propia raíz (los históricos no se
  // reconstruyen). Viajan con el resto del mensaje (mensajes_chat.contenido).
  versionDe?: string
  documentoRaizId?: string
  documentoOrigenId?: string
  // Restauración de una versión (P2c): mensaje del asistente que vuelve a
  // hacer vigente la versión con este id (con su documentoRaizId). Solo
  // referencias: no copia el contenido ni es una versión nueva.
  restauraVersion?: string
  // Selección de otro documento (P3a), en el mensaje del DOCENTE que lo
  // nombró ("Cambia la fecha del citatorio", "Regresa al examen"): la
  // versión vigente de ese documento cuando lo pidió. La vuelve vigente sin
  // copiarla ni crear versiones; no es una restauración.
  documentoDestinoId?: string
  // Aclaración pendiente sobre a qué documento se refiere el docente
  // (P3a): la solicitud original, el evento que hacía vigente al documento
  // cuando se preguntó (origenId) y los candidatos (la versión vigente de
  // cada uno, en el orden mostrado, con sus títulos: pueden no estar en
  // memoria, P3b). Solo se usa si es el último mensaje y el documento
  // vigente no cambió.
  aclaracionDocumento?: { origenId: string; instruccion: string; candidatos: string[]; titulos?: string[] }
  // Aclaración pendiente sobre versiones (P2c): la acción original, el
  // evento que hacía vigente al documento cuando se preguntó (origenId) y
  // los ids candidatos para cada respuesta posible. Solo se usa si es el
  // último mensaje y el documento vigente no cambió.
  aclaracionVersion?: { accion: 'consultar' | 'restaurar'; objetivo: 'anterior' | 'primera'; origenId: string; version?: string; otroDocumento?: string; previa?: string; varios?: boolean }
  // Adjunto (foto o documento) que el docente agregó a ESTE mensaje —
  // ver AdjuntoImagen más abajo. Se guarda junto con el mensaje para
  // que la burbuja lo siga mostrando después de restaurar la
  // conversación (ver lib/asistente/persistencia.ts), no solo mientras
  // dura la sesión.
  imagen?: AdjuntoImagen
  // Varias fotos en ESTE mismo mensaje ("Compara estas dos listas",
  // "revisa estas cuatro evidencias"...) — campo nuevo y aditivo, ver
  // "Implementar soporte completo para múltiples fotografías". Nunca
  // reemplaza a `imagen` (singular): un mensaje con una sola foto
  // sigue usando exactamente el mismo camino que ya existía (ver
  // AsistenteService.enviarMensaje) para no arriesgar ningún flujo ya
  // probado — `imagenes` solo se llena cuando el docente selecciona
  // 2 o más fotos a la vez.
  imagenes?: AdjuntoImagen[]
  // Botones de confirmación sobre este mensaje (ver AccionMensaje) y,
  // una vez que el docente toca uno, qué id eligió — con esto la
  // burbuja deja de mostrar los botones y nunca se puede confirmar dos
  // veces el mismo mensaje (ver confirmarAccionCalendario en
  // AsistenteService.ts).
  acciones?: AccionMensaje[]
  accionElegida?: string
  // Diferencias de calendario pendientes de confirmar, calculadas por
  // /api/calendario/analizar — viajan pegadas al mensaje (no a un
  // "proceso activo" en el servidor) para no interferir con el
  // mecanismo genérico de "proceso activo en curso" que ya usa la
  // generación de documentos largos.
  datosAccionCalendario?: DiferenciaCalendario[]
  // Acción de navegación pendiente de confirmar con el botón "Abrir en
  // Lista" — presente solo cuando la consulta NO fue automática (ver
  // AccionNavegacion.automatica). Igual que datosAccionCalendario,
  // viaja pegada al mensaje.
  datosAccionNavegacion?: AccionNavegacion
  // Propuesta de actualización de lista oficial con su tarjeta de
  // confirmación (ver PropuestaListaEnMensaje).
  datosPropuestaLista?: PropuestaListaEnMensaje
  // Turnos duraderos (lib/chat/turnosChat.ts). En el mensaje del DOCENTE:
  // identidad persistente de su turno, guardada ANTES de enviarlo
  // (requestId del intento vigente; solo un reintento explícito la
  // cambia). edicion: se envió como edición del documento activo.
  // reintento: el turno no terminó y se puede repetir con un toque (se
  // guarda en el mensaje: sigue disponible al recargar o en otro
  // dispositivo, sin depender de avisos temporales).
  turno?: { requestId: string; intento: number; edicion?: true; reintento?: 'fallido' | 'no_enviado' | 'ocupada' }
  // En la respuesta del asistente: 'pendiente' mientras el servidor no
  // confirme que la guardó (el cliente nunca la escribe: su único escritor
  // es el servidor); 'guardado' cuando ya adoptó el id canónico del
  // servidor ("turno-<id>").
  turnoServidor?: { requestId: string; estado: 'pendiente' | 'guardado' }
  // Identidad que el servidor escribe en el mensaje canónico del asistente
  // (mensajes_chat.contenido).
  turnoId?: string
  requestId?: string
  mensajeUsuarioId?: string
  // Novedades oficiales entregadas en este mensaje (etapa 3B-2): ids de
  // las novedades centrales y su estado para este docente. La entrega
  // queda registrada en la base (novedades_docente); el mensaje tiene una
  // identidad estable derivada de esas novedades.
  // entrega: identidad exacta de la entrega (entregas_novedades); las
  // acciones (vista, Descartar) solo actúan sobre ella.
  novedadesOficiales?: { novedades: string[]; estado: 'entregada' | 'vista' | 'incorporada' | 'descartada' | 'sustituida' | 'reiniciada'; entrega?: string; versiones?: string[] }
}

// Identidad del turno que viaja con un envío (ver MensajeConversacion.turno).
export type TurnoSolicitud = { requestId: string; mensajeUsuarioLocalId: string; reintentoDe?: string }

// LISTA-P5 (2b) — estado de la tarjeta de una propuesta de lista oficial.
// La fuente de verdad es el registro en la base (registrar/aplicar
// _propuesta_lista_oficial). El navegador nunca tiene el sobre firmado:
// solo un token cifrado opaco y la vista mínima de cada operación (ver
// lib/listaOficial/vistaPropuestaLista.ts). Ambos existen solo mientras
// la propuesta está pendiente y vigente: al aplicarse, cerrarse o vencer
// se descartan y quedan únicamente el estado y el aviso.
export type PropuestaListaEnMensaje = {
  estado: 'pendiente' | 'aplicada' | 'cerrada'
  expiraEn: string
  token?: string
  operaciones?: VistaOperacionPropuestaLista[]
  aviso?: string
}

export const MENSAJE_PROPUESTA_VENCIDA = 'La propuesta venció. Vuelve a enviarme las fotos de la lista para generar una propuesta nueva.'

// Lo único que se guarda de una propuesta que ya no se puede aplicar
// (aplicada, cerrada o vencida): estado y aviso, sin token ni vista.
export function propuestaListaParaGuardar(datos: PropuestaListaEnMensaje, ahora = Date.now()): PropuestaListaEnMensaje {
  if (datos.estado === 'pendiente' && datos.token && datos.operaciones && ahora < Date.parse(datos.expiraEn)) return datos
  if (datos.estado === 'pendiente') return { estado: 'cerrada', expiraEn: datos.expiraEn, aviso: MENSAJE_PROPUESTA_VENCIDA }
  return { estado: datos.estado, expiraEn: datos.expiraEn, aviso: datos.aviso }
}

// Contexto de lo que el docente tiene abierto en este momento. Cada
// pantalla se registra aquí (ver useContextoAsistente) para que el
// asistente nunca tenga que volver a preguntar algo que ya está frente al
// usuario.
export type ContextoAplicacion = {
  pantalla: string
  alumnoId?: string
  alumnoNombre?: string
  grupoId?: string
  documentoId?: string
  datosAdicionales?: Record<string, unknown>
}

export const CONTEXTO_VACIO: ContextoAplicacion = { pantalla: 'inicio' }

// Resultado de ejecutar una herramienta — siempre texto plano (lo que el
// motor conversacional le dice al docente), nunca un objeto crudo, para
// que cualquier proveedor pueda leerlo igual.
export type ResultadoHerramienta = {
  exito: boolean
  mensaje: string
  datos?: Record<string, unknown>
}

// Esquema de parámetros en formato JSON Schema — es el formato que tanto
// OpenAI como Claude (y la mayoría de proveedores con function-calling)
// aceptan de forma nativa o casi idéntica, así que una Herramienta se
// describe una sola vez y cada motor la traduce a su propio formato.
export type EsquemaParametros = {
  type: 'object'
  properties: Record<string, unknown>
  required?: string[]
}

export type Herramienta = {
  nombre: string
  descripcion: string
  parametros: EsquemaParametros
  ejecutar: (argumentos: Record<string, unknown>, contexto: ContextoAplicacion) => Promise<ResultadoHerramienta>
}

export type EstadoMotor = 'inactivo' | 'conectando' | 'activo' | 'error'

// Eventos que cualquier motor conversacional puede emitir. Un motor de
// solo texto (MotorTextoClaude, hoy) usa un subconjunto; un motor de voz
// en tiempo real (futuro MotorVozOpenAIRealtime) usa el resto también.
export type EventoMotor =
  | { tipo: 'estado'; estado: EstadoMotor }
  // Solo lo emiten motores de voz, apenas el VAD detecta que el docente
  // empezó a hablar — mucho antes de que exista texto transcrito. Sirve
  // para que AsistenteService nunca deje que una respuesta del asistente
  // se muestre antes de que la burbuja del docente exista (ver
  // 'mensaje-usuario' más abajo): la transcripción del habla del
  // docente y la respuesta del modelo son dos procesos async
  // independientes en la Realtime API, y el segundo puede terminar
  // primero.
  | { tipo: 'inicio-turno-usuario' }
  // Solo lo emite MotorOpenAIRealtime — dos únicos valores reales (ver
  // "Rediseñar el modo voz como conversación continua": la máquina de
  // estados expuesta a la interfaz se simplificó a propósito, toda la
  // detección de turnos/pausas queda encapsulada dentro del motor).
  // 'escuchando': la sesión está captando audio, sin importar si el
  // docente está hablando en este instante o en una pausa natural
  // entre frases — nunca se distingue eso visualmente. 'hablando': se
  // está reproduciendo la respuesta (ver reproducirRespuestaEnVoz).
  | { tipo: 'estado-escucha'; estado: 'escuchando' | 'pensando' | 'hablando' }
  | { tipo: 'transcripcion-parcial'; texto: string }
  // Aviso breve junto al micrófono (no es un mensaje del chat): p. ej. una
  // lectura de «Léemelo» que no pudo completarse.
  | { tipo: 'aviso-voz'; texto: string }
  | { tipo: 'mensaje-usuario'; texto: string }
  | { tipo: 'respuesta-parcial'; texto: string }
  // contenidoOriginal: solo presente cuando el servidor generó el
  // archivo Y redactó el contenido en el mismo turno (CASO 3 de
  // FINALIZAR ARCHIVO, ver app/api/chat/route.ts) — el texto real que
  // nunca se muestra en pantalla, para que AsistenteService pueda
  // seguir usándolo como fuente si el docente pide otro formato
  // después ("ahora en PDF").
  // perfilActualizado: true cuando el turno escribió en
  // perfiles_docentes (ver actualizar_perfil_docente en
  // app/api/chat/route.ts) — AsistenteService lo usa como señal para
  // recargar EstadoAsistente.perfil, la única fuente que consumen el
  // menú lateral, /dashboard/inicio y el resto de la interfaz.
  | { tipo: 'respuesta-final'; texto: string; archivo?: ArchivoGeneradoInfo; archivos?: ArchivoGeneradoInfo[]; contenidoOriginal?: string; acciones?: AccionMensaje[]; datosAccionCalendario?: DiferenciaCalendario[]; accionNavegacion?: AccionNavegacion; perfilActualizado?: boolean; propuestaLista?: PropuestaListaParaCliente; fuentesConfirmadas?: FuenteConfirmada[]; residuales?: Residual[]; calidad?: CalidadEntrega; comentario?: string; restauraVersion?: string; documentoRaizId?: string; consultaVersion?: string; aclaracionVersion?: MensajeConversacion['aclaracionVersion']; presentaciones?: Presentacion[]; turno?: MarcaTurno | { estado: 'sin_confirmar'; requestId: string } | { estado: 'no_duradero'; requestId: string }; versionDe?: string; derivadoDe?: string }
  // Turno duradero cuya respuesta no llegó completa por este stream: se
  // recupera consultando el servidor (nunca generando otra vez).
  // 'pendiente': se cortó la conexión o se agotó la inactividad del stream.
  // El resto son estados que informó el servidor al adquirir el turno.
  // Progreso real de una operación documental anunciado por el servidor
  // (lib/asistente/progresoOperacion.ts): solo coordina el estado, nunca es texto.
  | { tipo: 'operacion'; evento: EventoOperacion }
  | { tipo: 'turno'; estado: 'pendiente' | 'en_proceso' | 'mensaje_en_curso' | 'ocupada' | 'fallido' | 'reintento_requerido' | 'conflicto' | 'invalido'; requestId: string; mensaje?: string }
  | { tipo: 'llamada-herramienta'; nombre: string; argumentos: Record<string, unknown> }
  | { tipo: 'error'; mensaje: string }
  // Solo lo emite MotorOpenAIRealtime, un paso a la vez, para el panel de
  // diagnóstico ?voiceDebug=1 (ver AsistentePanel). Siempre se emite —
  // barato y sin efecto en la interfaz normal, que simplemente no lo
  // renderiza si el panel no está activo. Nunca incluye tokens ni claves,
  // solo estados/códigos/mensajes de error reales.
  | { tipo: 'debug-paso'; paso: string; resultado: 'ok' | 'error' | 'info'; detalle?: string; ms: number }
  // Panel técnico TEMPORAL (ver "Capturar el error real de arranque de
  // voz directamente desde el iPhone") — a diferencia de 'debug-paso'
  // (que solo se ve con ?voiceDebug=1), esto se muestra SIEMPRE que
  // arrancar la sesión de voz falla, sin flag ni configuración previa,
  // porque el objetivo es diagnosticar en el propio dispositivo sin
  // depender de que alguien recuerde agregar el parámetro a la URL.
  // Quitar este panel (y esta variante) en cuanto deje de hacer falta.
  | { tipo: 'diagnostico-arranque-voz'; datos: DiagnosticoArranqueVoz }

// Todos los campos son texto simple listos para mostrarse tal cual —
// nunca tokens ni claves reales, solo etapas/estados/códigos/mensajes.
export type DiagnosticoArranqueVoz = {
  buildId: string
  etapa: string
  ultimoCheckpoint: string | null
  errorName: string
  errorMessage: string
  httpStatus: string | null
  responseBody: string | null
  connectionState: string
  iceConnectionState: string
  dataChannelState: string
}

export type DesuscribirFn = () => void

// Interfaz que implementa cada motor conversacional (un proveedor de IA
// conectado). El resto de la aplicación solo conoce esta interfaz.
//
// A pesar del nombre (histórico — nació solo para fotos), también
// carga documentos (PDF/Word/Excel/PowerPoint) desde el menú de
// adjuntos del Chat IA — ver RFC-CHAT-ADJUNTOS-003. `tipo` es el MIME
// real del archivo; `nombreArchivo` solo se usa para mostrarlo en la
// vista previa y el historial, nunca para decidir cómo procesarlo.
export type AdjuntoImagen = { base64: string; tipo: string; nombreArchivo?: string }

// Instrucción de finalizar el documento activo como archivo real (ver
// TipoHerramienta en lib/asistente/documentos.ts) — solo la implementa
// MotorTextoClaude (POST directo a /api/chat, sin pasar por el modelo).
// Un motor de voz simplemente ignora este parámetro si no lo declara.
export type FinalizarArchivoInfo = { tipo: string; documentoTexto: string }

export interface MotorConversacional {
  readonly id: string
  iniciar(contexto: ContextoAplicacion, herramientas: Herramienta[]): Promise<void>
  detener(): Promise<void>
  // esEdicionDocumento: true cuando `texto` no es lo que escribió el
  // maestro sino un prompt interno (ver construirPromptEdicion en
  // AsistenteService.ts) que envuelve su instrucción de edición junto
  // con el documento activo — le dice a /api/chat que NUNCA debe
  // interpretar este mensaje como una solicitud de archivo (ver
  // tipoHerramientaSolicitado en app/api/chat/route.ts), sin importar
  // qué palabras traiga el texto de la plantilla.
  // adjuntos: varias fotos en un mismo mensaje (ver
  // MensajeConversacion.imagenes) — parámetro nuevo, al final y
  // opcional, para que ningún motor existente tenga que cambiar su
  // firma salvo para ignorarlo (ver MotorOpenAIRealtime, que hace lo
  // mismo con `adjunto` desde antes).
  // canal: "voz" cuando el turno viene del modo voz (ver "Diagnóstico y
  // Plan de Optimización del Pipeline de Voz" — Fase 1) — MotorTextoClaude
  // lo manda como channel:"voice" a /api/chat para que Claude ajuste el
  // estilo de la respuesta SOLO ese turno, sin tocar el prompt general
  // del chat escrito. Opcional y al final: ningún motor ni llamador
  // existente tiene que cambiar, salvo para ignorarlo.
  // turnId/voiceDebug: ver "Medir con precisión el pipeline de voz antes
  // de optimizar" — se reenvían a /api/chat solo para correlacionar los
  // logs de telemetría temporal del servidor con los del cliente
  // (?voiceDebug=1). turnId nunca contiene datos del docente ni del
  // alumno, es un identificador corto generado localmente.
  enviarTexto(texto: string, adjunto?: AdjuntoImagen, finalizarArchivo?: FinalizarArchivoInfo, esEdicionDocumento?: boolean, adjuntos?: AdjuntoImagen[], canal?: 'texto' | 'voz', turnId?: string, voiceDebug?: boolean, formatoEntrega?: FormatoEntrega, turno?: TurnoSolicitud, documentoReferente?: { id: string; texto: string }): Promise<void>
  // Opcional: solo los motores con entrada de audio (voz en tiempo real)
  // lo implementan. Un motor de solo texto puede omitirlo.
  enviarAudio?(fragmento: ArrayBuffer): void
  // Interrumpe una respuesta en curso (barge-in) — solo tiene efecto real
  // en motores que soportan streaming de salida; en un motor de solo
  // texto es un no-op seguro.
  interrumpir(): void
  actualizarContexto(contexto: ContextoAplicacion): void
  suscribir(callback: (evento: EventoMotor) => void): DesuscribirFn
}

// V1-C2 (ver diseño aprobado "contrato HMAC + transporte + persistencia
// de la propuesta de lista oficial") — sobre firmado server-side que
// V1-C genera y V1-D verificará/aplicará. Deliberadamente mínimo: SOLO
// las entradas realmente accionableV1=true de la comparación
// determinista (ver lib/listaOficial/matchingListaOficial.ts) — nunca
// roster completo, nombres, observaciones de Vision, ni categorías
// SOLO_REPORTE. `campo` se limita a 'curp' a propósito: es el único
// campo que V1-B puede marcar accionableV1 hoy.
export type CambioListaOficialFirmable = {
  alumnoId: string
  campo: 'curp'
  valorPropuesto: string
}

// Exactamente lo que la firma HMAC protege — ver
// lib/listaOficial/propuestaFirmada.ts (canonicalización). docenteId/
// conversacionId identifican el contexto autorizado en el momento de
// generar la propuesta; generadoEn es la marca de tiempo ISO real de
// esa generación (nunca reconstruida después) — ambos existen para que
// V1-D pueda, en su propia fase, comparar contra auth.uid()/la
// conversación real/una ventana de expiración, nunca para que este
// tipo por sí solo autorice nada.
export type PayloadPropuestaListaOficial = {
  docenteId: string
  conversacionId: string
  generadoEn: string
  propuesta: CambioListaOficialFirmable[]
  // V1-D1 — huella determinista del roster activo usado para construir
  // la propuesta (ver lib/listaOficial/rosterFingerprint.ts), para que
  // una fase posterior (aplicación real) pueda rechazar una propuesta
  // generada contra un roster que ya cambió. Opcional/aditivo a
  // propósito: un llamador existente que no la calcule (como la
  // integración read-only actual en app/api/chat/route.ts) sigue
  // firmando/verificando exactamente igual que antes — su ausencia
  // nunca invalida un sobre ya válido. Cuando SÍ está presente, queda
  // cubierta por la firma HMAC (ver construirPayloadCanonico) — nunca
  // viaja fuera de lo firmado.
  rosterFingerprint?: string
}

export type PropuestaListaOficialFirmada = {
  payload: PayloadPropuestaListaOficial
  firma: string
}
