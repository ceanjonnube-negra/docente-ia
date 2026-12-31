// lib/asistente/versiones.ts
//
// Selector COMPARTIDO de versiones históricas (P2c), extraído del cliente:
// una sola lógica sobre el grafo de versiones de la conversación (versionDe,
// documentoRaizId, restauraVersion) para el servidor —que lo usa con el
// historial canónico leído con RLS, tras la decisión semántica de Nivel0— y
// para el cliente —acciones explícitas de interfaz y continuaciones de
// aclaraciones con opciones cerradas—. Sin red, sin IA y sin estado.

import { contenidoDocumentoDe, documentoRaizDe, documentosDeConversacion, resolverDocumentoVigente } from './persistencia'
import { documentoTieneIdentificador, palabrasDeNombre, tituloNombraTipo } from './documentos'
import type { MensajeConversacion } from './tipos'

export type SolicitudHistorica = { accion: 'consultar' | 'restaurar'; objetivo: 'anterior' | 'primera'; referencia: 'version' | 'documento'; tipo?: string }
export type AclaracionVersion = NonNullable<MensajeConversacion['aclaracionVersion']>
// destino: la versión elegida aún por validar (validarDestino); aviso: no se
// puede elegir con seguridad (con la aclaración que lo completa, si aplica).
export type EleccionHistorica = { destino: string; distinto: boolean; raiz: string } | { aviso: string; aclaracion?: AclaracionVersion }
export type SeleccionHistorica = { id: string; distinto: boolean } | { aviso: string; aclaracion?: AclaracionVersion }

export const MENSAJE_VERSION_ANTERIOR_RESTAURADA = 'Volví a la versión anterior del documento. Los siguientes cambios y archivos partirán de ella.'
export const MENSAJE_PRIMERA_VERSION_RESTAURADA = 'Volví a la primera versión del documento. Los siguientes cambios y archivos partirán de ella.'
export const MENSAJE_DOCUMENTO_ANTERIOR_RESTAURADO = 'Volví al documento anterior. Los siguientes cambios y archivos partirán de él.'
export const MENSAJE_VERSION_ANTERIOR_CONSULTADA = 'Esta es la versión anterior del documento; la resalté más arriba. No cambié el documento actual.'
export const MENSAJE_PRIMERA_VERSION_CONSULTADA = 'Esta es la primera versión del documento; la resalté más arriba. No cambié el documento actual.'
export const MENSAJE_DOCUMENTO_ANTERIOR_CONSULTADO = 'Este es el documento anterior; lo resalté más arriba. No cambié el documento actual.'
export const ACLARAR_TIPO_NOMBRADO = 'El documento actual no corresponde al que mencionas, así que no sé a qué documento te refieres. No cambié nada.'
export const ACLARAR_VERSION_O_DOCUMENTO = '¿Te refieres a una versión anterior de este mismo documento o a otro documento de la conversación? Dime "la versión anterior", "la primera versión" o "el otro documento". No cambié nada.'
export const ACLARAR_CUAL_DOCUMENTO = 'Hay varios documentos anteriores en esta conversación y no puedo saber a cuál te refieres. No cambié nada.'
export const ACLARAR_RAMA = 'Esta versión se restauró: ¿quieres la versión anterior en su historial o la que usabas antes de restaurarla? No cambié nada.'
export const MENSAJE_SIN_VERSION_ANTERIOR = 'No hay una versión anterior registrada de este documento, así que no cambié nada.'
export const MENSAJE_VERSION_NO_DISPONIBLE = 'Esa versión no está disponible en esta conversación en este dispositivo, así que no cambié el documento actual.'
// Historial que no se pudo leer completo: nunca se aproxima el referente.
export const MENSAJE_HISTORIAL_INCOMPLETO = 'No pude revisar el historial completo de esta conversación, así que no identifiqué con seguridad esa versión. No cambié nada.'

export function confirmacionHistorica(accion: 'consultar' | 'restaurar', objetivo: 'anterior' | 'primera', distinto: boolean): string {
  if (accion === 'restaurar') return distinto ? MENSAJE_DOCUMENTO_ANTERIOR_RESTAURADO : objetivo === 'primera' ? MENSAJE_PRIMERA_VERSION_RESTAURADA : MENSAJE_VERSION_ANTERIOR_RESTAURADA
  return distinto ? MENSAJE_DOCUMENTO_ANTERIOR_CONSULTADO : objetivo === 'primera' ? MENSAJE_PRIMERA_VERSION_CONSULTADA : MENSAJE_VERSION_ANTERIOR_CONSULTADA
}

// ¿«id» desciende de «ancestro» por versionDe?
export function desciendeDe(mensajes: MensajeConversacion[], id: string, ancestro: string): boolean {
  let actual = mensajes.find((m) => m.id === id)
  for (let paso = 0; actual?.versionDe && paso < 200; paso++) {
    if (actual.versionDe === ancestro) return true
    const padre: string = actual.versionDe
    actual = mensajes.find((m) => m.id === padre)
  }
  return false
}

// Elección de la versión pedida sobre el documento activo. completo: el
// historial recibido es el de toda la conversación (si no, otros documentos
// podrían no verse y se pide aclaración, igual que siempre en el cliente).
export function elegirVersionHistorica(mensajes: MensajeConversacion[], activoId: string | null, activoTexto: string | null, solicitud: SolicitudHistorica, completo: boolean): EleccionHistorica {
  const actual = activoId ? mensajes.find((m) => m.id === activoId) : undefined
  if (!activoId || !actual) return { aviso: MENSAJE_VERSION_NO_DISPONIBLE }
  if (solicitud.tipo && !tituloNombraTipo(activoTexto ?? '', solicitud.tipo)) return { aviso: ACLARAR_TIPO_NOMBRADO }
  const raiz = documentoRaizDe(actual)
  // Ancla: el documento activo o uno NOMBRADO (resolución documental). Las
  // ramas de una restauración solo existen para el documento vigente.
  const vigenteGlobal = resolverDocumentoVigente(mensajes)
  const vigente = vigenteGlobal?.documento.id === actual.id ? vigenteGlobal : null
  const origenId = vigente?.origenId ?? actual.id
  const versionId = solicitud.objetivo === 'primera' ? raiz : actual.versionDe
  if (solicitud.referencia === 'documento') {
    const otras = new Set(mensajes.filter((m) => contenidoDocumentoDe(m)).map((m) => documentoRaizDe(m)).filter((r) => r !== raiz))
    const restaurado = !!vigente && vigente.origenId !== vigente.documento.id
    const incompleta = !completo
    const otroDocumento = otras.size === 1 && !incompleta ? [...mensajes].reverse().find((m) => contenidoDocumentoDe(m) && documentoRaizDe(m) === [...otras][0])?.id : undefined
    if ((otras.size > 0 || incompleta) && (actual.versionDe || solicitud.objetivo === 'primera' || restaurado || incompleta)) {
      return { aviso: ACLARAR_VERSION_O_DOCUMENTO, aclaracion: { accion: solicitud.accion, objetivo: solicitud.objetivo, origenId, ...(versionId && versionId !== actual.id ? { version: versionId } : {}), ...(otroDocumento ? { otroDocumento } : { varios: true }) } }
    }
    if (otras.size > 1) return { aviso: ACLARAR_CUAL_DOCUMENTO }
    if (otroDocumento) return { destino: otroDocumento, distinto: true, raiz }
  }
  if (!versionId || versionId === actual.id) return { aviso: MENSAJE_SIN_VERSION_ANTERIOR }
  if (solicitud.objetivo === 'anterior') {
    // Solo tras una restauración: elegir otro documento (P3a) no crea ramas
    // en el historial de este.
    const idx = vigente && vigente.origenId !== vigente.documento.id && mensajes.some((m) => m.id === vigente.origenId && m.restauraVersion) ? mensajes.findIndex((m) => m.id === vigente.origenId) : -1
    const antesDeRestaurar = idx > 0 ? resolverDocumentoVigente(mensajes.slice(0, idx))?.documento.id : undefined
    if (antesDeRestaurar && antesDeRestaurar !== versionId && antesDeRestaurar !== actual.id && !desciendeDe(mensajes, antesDeRestaurar, actual.id)) {
      return { aviso: ACLARAR_RAMA, aclaracion: { accion: solicitud.accion, objetivo: 'anterior', origenId, version: versionId, previa: antesDeRestaurar } }
    }
  }
  return { destino: versionId, distinto: false, raiz }
}

// Validación del destino elegido: un documento de la misma raíz (u otra raíz
// si se pidió otro documento) presente en el historial.
export function validarDestinoHistorico(mensajes: MensajeConversacion[], destinoId: string, distinto: boolean, raiz: string): SeleccionHistorica {
  const destino = mensajes.find((m) => m.id === destinoId)
  const valido = !!destino && !!contenidoDocumentoDe(destino) && (distinto ? documentoRaizDe(destino) !== raiz : documentoRaizDe(destino) === raiz)
  return valido ? { id: destino!.id, distinto } : { aviso: MENSAJE_VERSION_NO_DISPONIBLE }
}

// Selección completa con el historial ya disponible (servidor).
export function seleccionarVersionHistorica(mensajes: MensajeConversacion[], activoId: string | null, activoTexto: string | null, solicitud: SolicitudHistorica, completo: boolean): SeleccionHistorica {
  const eleccion = elegirVersionHistorica(mensajes, activoId, activoTexto, solicitud, completo)
  return 'aviso' in eleccion ? eleccion : validarDestinoHistorico(mensajes, eleccion.destino, eleccion.distinto, eleccion.raiz)
}

// Historial CANÓNICO de la conversación (servidor), leído con el cliente del
// docente (RLS) en páginas acotadas con orden determinista. completo=false si
// falló una página o se alcanzó el tope de páginas: quien llama no aproxima
// el referente (responde MENSAJE_HISTORIAL_INCOMPLETO).
type ClienteLectura = { from: (t: string) => { select: (c: string) => { eq: (k: string, v: string) => { order: (k: string, o: { ascending: boolean }) => { order: (k: string, o: { ascending: boolean }) => { range: (a: number, b: number) => PromiseLike<{ data: unknown; error: unknown }> } } } } } }
export const PAGINA_HISTORIAL = 500
export const MAX_PAGINAS_HISTORIAL = 20
export async function cargarHistorialCanonico(sb: unknown, conversacionId: string | null, opciones: { pagina?: number; maxPaginas?: number } = {}): Promise<{ mensajes: MensajeConversacion[]; completo: boolean }> {
  if (!conversacionId) return { mensajes: [], completo: false }
  const pagina = opciones.pagina ?? PAGINA_HISTORIAL
  const maxPaginas = opciones.maxPaginas ?? MAX_PAGINAS_HISTORIAL
  const prefijo = `${conversacionId}:`
  const mensajes: MensajeConversacion[] = []
  for (let p = 0; p < maxPaginas; p++) {
    let filas: unknown
    try {
      const r = await (sb as ClienteLectura).from('mensajes_chat').select('id, rol, texto, contenido, creado_en').eq('conversacion_id', conversacionId)
        .order('creado_en', { ascending: true }).order('id', { ascending: true }).range(p * pagina, (p + 1) * pagina - 1)
      if (r.error || !Array.isArray(r.data)) return { mensajes, completo: false }
      filas = r.data
    } catch { return { mensajes, completo: false } }
    const lista = filas as { id?: unknown; rol?: unknown; texto?: unknown; contenido?: unknown; creado_en?: unknown }[]
    for (const f of lista) {
      if (typeof f.id !== 'string' || !f.id.startsWith(prefijo) || (f.rol !== 'usuario' && f.rol !== 'asistente')) continue
      mensajes.push({ ...((f.contenido && typeof f.contenido === 'object' ? f.contenido : {}) as object), id: f.id.slice(prefijo.length), rol: f.rol, texto: typeof f.texto === 'string' ? f.texto : '', creadoEn: Date.parse(String(f.creado_en)) } as MensajeConversacion)
    }
    if (lista.length < pagina) return { mensajes, completo: true }
  }
  return { mensajes, completo: false }
}

// ---------- Documentos nombrados (resolución documental unificada) ----------
// Mención de un documento DISTINTO del activo, como la describió Nivel0
// (regla 30) o como la extrajo un detector (solo parámetros de búsqueda).
// origen (regla 30): la versión GUARDADA o el BORRADOR de una planeación
// nombrada que puede ser también el documento activo; ausente si no lo distingue.
export type MencionDocumento = { tipo: string | null; nombre: string | null; ordinal: number | null; origen?: 'guardada' | 'borrador' }
export type DocumentoNombrado = { raiz: string; id: string; titulo: string; creadoEn?: number }
// Tipos cuyo título los dice siempre (tituloNombraTipo); «actividad» se
// reconoce por su título propio.
const nombraTipo = (texto: string, tipo: string) => tipo === 'actividad' ? /^\W*actividad/i.test(texto.trim().normalize('NFD').replace(/\p{M}/gu, '')) : tituloNombraTipo(texto, tipo)

// Documentos de la conversación que corresponden a la mención: por tipo
// (título), por nombre (palabras del nombre en el contenido de su versión más
// reciente; nunca solo el título) y por orden de aparición.
export function candidatosNombrados(mensajes: MensajeConversacion[], mencion: MencionDocumento): DocumentoNombrado[] {
  const documentos = documentosDeConversacion(mensajes).filter((d) => !d.noRecuperado)
  const texto = (id: string) => { const m = mensajes.find((x) => x.id === id); return (m ? contenidoDocumentoDe(m) : null) ?? '' }
  const ultimaDe = (raiz: string) => [...mensajes].reverse().find((m) => contenidoDocumentoDe(m) && documentoRaizDe(m) === raiz)?.id ?? raiz
  let lista = documentos.map((d) => ({ raiz: d.raiz, id: d.id, titulo: d.titulo ?? '', creadoEn: d.creadoEn, contenido: texto(ultimaDe(d.raiz)) }))
  if (mencion.tipo) lista = lista.filter((d) => nombraTipo(d.contenido, mencion.tipo!))
  const palabras = mencion.nombre ? palabrasDeNombre(mencion.nombre) : []
  if (palabras.length) lista = lista.filter((d) => documentoTieneIdentificador(d.contenido, palabras))
  if (mencion.ordinal) { const e = lista[mencion.ordinal === -1 ? lista.length - 1 : mencion.ordinal - 1]; lista = e ? [e] : [] }
  return lista.map(({ raiz, id, titulo, creadoEn }) => ({ raiz, id, titulo, creadoEn }))
}

// Planeación aprobada candidata, con sus vínculos canónicos de origen
// (planeaciones.borrador_clave y planeacion_versiones.borrador_clave:
// «msg:<conversación>:<mensaje>»).
export type PlaneacionCandidata = { id: string; nombre: string; claves: string[] }
// unidad: identidad interna (ámbito.número) de un ELEMENTO del documento `id`
// cuando la aclaración es sobre cuál parte editar (operación pendiente).
export type OpcionDocumento = { fuente: 'conversacion' | 'planeacion'; id: string; titulo: string; unidad?: string }
// Máximo de opciones de una aclaración (P3b: todas las coincidencias, sin el tope de 30).
export const MAX_OPCIONES_DOCUMENTO = 100
export type ResolucionNombrada =
  | { tipo: 'conversacion'; documento: DocumentoNombrado }
  | { tipo: 'planeacion'; planeacion: PlaneacionCandidata }
  | { tipo: 'ambiguo'; opciones: (OpcionDocumento & { creadoEn?: number })[] }
  | { tipo: 'ninguno' }

// Une los candidatos de la conversación y los aprobados: una planeación
// aprobada que nació de un borrador de esta conversación (su clave apunta a
// un mensaje de esa raíz) es la MISMA entidad (manda la aprobada: sus
// garantías académicas y su historial de versiones). Nunca se deduplica por
// título: dos candidatos sin vínculo canónico son documentos distintos.
export function resolverNombrado(mensajes: MensajeConversacion[], conversacionId: string, conversacion: DocumentoNombrado[], planeaciones: PlaneacionCandidata[]): ResolucionNombrada {
  const raizDeClave = (clave: string) => {
    if (!clave.startsWith(`msg:${conversacionId}:`)) return null
    const m = mensajes.find((x) => x.id === clave.slice(`msg:${conversacionId}:`.length))
    return m ? documentoRaizDe(m) : null
  }
  const unidas = new Set<string>()
  for (const p of planeaciones) for (const c of p.claves) { const r = raizDeClave(c); if (r) unidas.add(r) }
  const propios = conversacion.filter((d) => !unidas.has(d.raiz))
  const opciones: OpcionDocumento[] = [
    ...propios.map((d) => ({ fuente: 'conversacion' as const, id: d.id, titulo: d.titulo, ...(d.creadoEn ? { creadoEn: d.creadoEn } : {}) })),
    ...planeaciones.map((p) => ({ fuente: 'planeacion' as const, id: p.id, titulo: p.nombre })),
  ]
  if (opciones.length === 0) return { tipo: 'ninguno' }
  if (opciones.length > 1) return { tipo: 'ambiguo', opciones }
  return propios.length ? { tipo: 'conversacion', documento: propios[0] } : { tipo: 'planeacion', planeacion: planeaciones[0] }
}

// Versión n (1 = la primera) del documento de esa raíz, en su orden.
export function versionNumeroDe(mensajes: MensajeConversacion[], raiz: string, numero: number): string | null {
  const versiones = mensajes.filter((m) => contenidoDocumentoDe(m) && documentoRaizDe(m) === raiz)
  return versiones[numero - 1]?.id ?? null
}

// Título legible de un documento (su primera línea, sin emoji ni formato).
export function tituloVisible(titulo: string): string {
  const limpio = titulo.replace(/^[^\p{L}\p{N}]+/u, '').replace(/[*_#]+/g, '').trim()
  return limpio.length > 70 ? `${limpio.slice(0, 67)}…` : limpio || 'Documento sin título'
}
export const tituloVisibleDe = (texto: string) => tituloVisible(texto.trim().split('\n')[0] ?? '')

export const MENSAJE_DOCUMENTO_NOMBRADO_MOSTRADO = 'Este es el documento que mencionas; lo resalté más arriba. No cambié el documento actual.'
export const MENSAJE_FUENTES_INCOMPLETAS = 'No pude revisar todas las fuentes de documentos (esta conversación o tus documentos guardados), así que no puedo asegurar cuál es. No cambié nada; intenta de nuevo en un momento.'
export const ACLARAR_DOCUMENTO_NOMBRADO = 'Encontré más de un documento que coincide. ¿Cuál de ellos? Responde con el número. No cambié nada.'
export function sinDocumentoNombrado(mencion: MencionDocumento, buscoGuardadas: boolean): string {
  const nombre = mencion.nombre ? ` «${mencion.nombre}»` : ''
  return buscoGuardadas
    ? `No encontré la planeación${nombre} ni en esta conversación ni en las planeaciones guardadas de tu grupo activo. No cambié nada.`
    : `No encontré ese documento${nombre} en esta conversación. No cambié nada.`
}
// Opciones listas para mostrarse y guardarse (claves cerradas): con títulos
// repetidos, el título lleva la fecha de creación (zona del docente).
export function opcionesParaAclarar(opciones: (OpcionDocumento & { creadoEn?: number })[], zonaHoraria?: string): OpcionDocumento[] {
  const repetidos = new Set(opciones.map((o) => tituloVisible(o.titulo)).filter((t, i, a) => a.indexOf(t) !== i))
  let formato: Intl.DateTimeFormat
  try { formato = new Intl.DateTimeFormat('es-MX', { timeZone: zonaHoraria || 'America/Mexico_City', day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }) } catch { formato = new Intl.DateTimeFormat('es-MX', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }) }
  return opciones.map(({ creadoEn, ...o }) => repetidos.has(tituloVisible(o.titulo)) && creadoEn ? { ...o, titulo: `${tituloVisible(o.titulo)} (${formato.format(new Date(creadoEn)).replace(',', '')})`.slice(0, 300) } : { ...o, titulo: o.titulo.slice(0, 300) })
}
// Aclaración sobre cuál PARTE de un documento editar (operación pendiente):
// solo los candidatos reales, por su nombre natural y su sección.
export const ACLARAR_ELEMENTO = 'Hay más de un elemento que coincide con lo que pediste. ¿Cuál quieres cambiar?'
export const MENSAJE_ACLARACION_CANCELADA = 'De acuerdo, lo dejo como está. No cambié nada.'
export const MENSAJE_OPERACION_NO_VIGENTE = 'El documento cambió desde mi pregunta o esa pregunta ya no está vigente, así que no apliqué ningún cambio. Vuelve a pedirme el cambio, por favor.'
export const MENSAJE_OPERACION_NO_RECUPERABLE = 'No pude recuperar con certeza la solicitud pendiente, así que no hice ningún cambio. Vuelve a pedírmelo, por favor.'
export const PREFIJOS_ACLARACION_SERVIDOR = [ACLARAR_DOCUMENTO_NOMBRADO.slice(0, 40), ACLARAR_ELEMENTO.slice(0, 40)]
export function textoAclaracionDocumento(opciones: OpcionDocumento[]): string {
  if (opciones.some((o) => o.unidad)) return `${ACLARAR_ELEMENTO}\n${opciones.map((o, i) => `${i + 1}. ${o.titulo.charAt(0).toUpperCase()}${o.titulo.slice(1)}`).join('\n')}\nResponde con el número de la opción o el nombre de la sección. No cambié nada.`
  return `${ACLARAR_DOCUMENTO_NOMBRADO}\n${opciones.map((o, i) => `${i + 1}. «${tituloVisible(o.titulo)}» (${o.fuente === 'planeacion' ? 'planeación guardada' : 'en esta conversación'})`).join('\n')}`
}
