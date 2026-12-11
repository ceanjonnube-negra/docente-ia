// lib/chat/referenteDocumento.ts
//
// Documento activo como REFERENTE de una solicitud del Chat (solo
// servidor). El cliente ya no decide que un mensaje es una edición por
// tener un documento abierto: envía el mensaje del docente tal cual y, en
// un campo aparte, el documento activo { id, texto }. Nivel0 recibe solo un
// descriptor compacto (título y cierre) y decide la intención; si decide
// editar, la ruta arma el prompt de edición con este texto (ver
// construirPromptEdicion) y, al terminar bien, marca la respuesta como
// versión del documento ([[VERSION_DE:id]]).
//
// Validación contra la fuente canónica: la copia remota del mensaje en
// mensajes_chat (id «conversación:mensaje»), leída con la sesión del docente
// (RLS = pertenencia), dentro de una conversación que el servidor ya
// confirmó como propia. Solo dos estados permiten editar:
// - 'valido': la copia existe, es del asistente y es el mismo documento.
// - 'no_persistido': documento legítimamente nuevo — la conversación es
//   propia, la lectura respondió sin error y la copia todavía no existe —:
//   se edita con el texto del cliente.
// Cualquier otro resultado nunca edita (nunca hay respaldo al texto del
// cliente): 'invalido' (la copia es otra versión, otro contenido o un
// mensaje que no es del asistente), 'sin_conversacion' (la solicitud no
// trae conversación remota), 'conversacion_no_verificada' (ajena,
// inexistente o el vínculo no se pudo leer) y 'error' (la lectura falló:
// sesión, RLS, red).

import type { SupabaseClient } from '@supabase/supabase-js'
import { esDocumentoAcademicoReservado, esDocumentoFormal, LIMITE_CARACTERES_DOCUMENTO } from '../asistente/documentos'
import { tipoArtefactoLectura } from '../asistente/lecturaVoz'
import { esBorradorDeAjuste, esBorradorPlaneacion, esVersionGuardadaMostrada } from '../planeacion/extraerBorrador'

export type ReferenteDocumento = { id: string; texto: string }
export type EstadoReferente = 'valido' | 'no_persistido' | 'invalido' | 'sin_conversacion' | 'conversacion_no_verificada' | 'error'
export function referentePermiteEditar(estado: EstadoReferente | null): boolean {
  return estado === 'valido' || estado === 'no_persistido'
}
export type DescriptorDocumento = { titulo: string; cierre: string }

const ID_MENSAJE = /^[A-Za-z0-9:_-]{1,200}$/

export function leerReferente(valor: unknown): ReferenteDocumento | null {
  if (!valor || typeof valor !== 'object') return null
  const { id, texto } = valor as { id?: unknown; texto?: unknown }
  if (typeof id !== 'string' || !ID_MENSAJE.test(id)) return null
  if (typeof texto !== 'string' || !texto.trim() || texto.length > LIMITE_CARACTERES_DOCUMENTO) return null
  return { id, texto }
}

const normal = (s: string) => s.replace(/\r\n/g, '\n').trim()

// Documento de una fila de mensajes_chat: el mismo criterio que el cliente
// (contenidoDocumentoDe): el texto si es un documento formal; si no, el
// contenido guardado de su tarjeta de archivo.
function documentoDeFila(fila: { rol?: string; texto?: string | null; contenido?: Record<string, unknown> | null }): string | null {
  if (fila.rol !== 'asistente') return null
  if (fila.texto && esDocumentoFormal(fila.texto)) return fila.texto
  const contenido = fila.contenido?.contenidoDocumento
  return typeof contenido === 'string' && contenido.trim() ? contenido : null
}

// conversacionPropia: id de la conversación ya confirmada como del docente
// (vínculo con RLS), o null si no lo está.
export async function validarReferente(sb: SupabaseClient, conversacionSolicitada: string | null, conversacionPropia: string | null, referente: ReferenteDocumento): Promise<EstadoReferente> {
  if (!conversacionSolicitada) return 'sin_conversacion'
  if (!conversacionPropia) return 'conversacion_no_verificada'
  try {
    const { data, error } = await sb.from('mensajes_chat').select('rol, texto, contenido').eq('id', `${conversacionPropia}:${referente.id}`).maybeSingle()
    if (error) return 'error'
    if (!data) return 'no_persistido'
    const documento = documentoDeFila(data as { rol?: string; texto?: string | null; contenido?: Record<string, unknown> | null })
    return documento !== null && normal(documento) === normal(referente.texto) ? 'valido' : 'invalido'
  } catch {
    return 'error'
  }
}

// Descriptor para Nivel0: identifica el documento y conserva su cierre (donde
// el asistente deja una propuesta), sin su contenido completo.
const LIMITE_TITULO = 120
const LIMITE_CIERRE = 300
export function describirDocumento(texto: string): DescriptorDocumento {
  const lineas = normal(texto).split('\n').map((l) => l.trim()).filter(Boolean)
  const titulo = (lineas[0] ?? '').replace(/^[#>*\s]+/, '').slice(0, LIMITE_TITULO)
  const parrafos = normal(texto).split(/\n\s*\n/).map((p) => p.trim()).filter(Boolean)
  const ultimo = parrafos.length > 1 ? parrafos[parrafos.length - 1] : ''
  const cierre = ultimo.length > LIMITE_CIERRE ? `…${ultimo.slice(-LIMITE_CIERRE)}` : ultimo
  return { titulo, cierre }
}

// Documento con flujo especializado propio (planeaciones, fichas y reportes):
// sus reglas de Nivel0 (3 y 4) leen su turno completo, así que nunca se
// compacta.
function esDocumentoEspecializado(texto: string): boolean {
  return esBorradorPlaneacion(texto) || esBorradorDeAjuste(texto) || esVersionGuardadaMostrada(texto) || tipoArtefactoLectura(texto) === 'planeacion' || esDocumentoAcademicoReservado(texto)
}

// En los últimos turnos que ve Nivel0 (nunca en lo que se persiste ni en la
// generación), el documento activo se sustituye por su descriptor, y las
// versiones anteriores de documentos (cualquier otro documento formal
// genérico) por su título, en el mismo orden: Nivel0 conserva qué documento
// se mostró en cada turno sin cargar su contenido completo.
export function compactarHistorialConReferente<T extends { role: string; content: string }>(historial: T[], referente: ReferenteDocumento | null): T[] {
  if (!referente) return historial
  const documento = normal(referente.texto)
  const { titulo } = describirDocumento(referente.texto)
  return historial.map((h) => {
    if (h.role !== 'assistant') return h
    if (normal(h.content).includes(documento)) return { ...h, content: `[DOCUMENTO ACTIVO: «${titulo}» — ver «DOCUMENTO ACTIVO» en el contexto]` }
    if (esDocumentoFormal(h.content) && !esDocumentoEspecializado(h.content)) return { ...h, content: `[DOCUMENTO ANTERIOR: «${describirDocumento(h.content).titulo}»]` }
    return h
  })
}

// Resultado de una edición del referente ya generada (completa): solo un
// DOCUMENTO distinto del referente es una versión nueva. Un documento idéntico
// conserva la versión vigente (sin versión redundante); una respuesta que no
// es documento (una propuesta, una aclaración) no versiona nada.
export type ResultadoEdicionReferente = 'version' | 'sin_cambios' | 'no_documento'
export function resultadoEdicionReferente(generado: string, referente: ReferenteDocumento): ResultadoEdicionReferente {
  if (!esDocumentoFormal(generado)) return 'no_documento'
  return normal(generado) === normal(referente.texto) ? 'sin_cambios' : 'version'
}
