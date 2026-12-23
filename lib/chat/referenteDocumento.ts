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
import { formas, terminosDeConsulta } from '../acervo/recuperar'
import { esDocumentoAcademicoReservado, esDocumentoFormal, LIMITE_CARACTERES_DOCUMENTO } from '../asistente/documentos'
import { tipoArtefactoLectura } from '../asistente/lecturaVoz'
import { esBorradorDeAjuste, esBorradorPlaneacion, esVersionGuardadaMostrada } from '../planeacion/extraerBorrador'
import { contextoDelDocumento, type ContextoEducativo } from '../acervo/evidencia'
import { leerFuentesConfirmadas, type FuenteAcervo } from '../asistente/fuentesConfirmadas'
import { zonasDeReactivos } from '../verificacion/reactivos'

export const FORMATOS_ENTREGA = ['word', 'pdf', 'powerpoint', 'excel'] as const
export type FormatoEntregaReferente = (typeof FORMATOS_ENTREGA)[number]
// Solo identidad y contenido: qué archivos existen de esta versión y en qué
// formato se entregó antes lo decide el servidor con evidencia canónica
// (archivosDerivadosCanonicos), nunca con datos del cliente.
export type ReferenteDocumento = { id: string; texto: string }
export type EstadoReferente = 'valido' | 'no_persistido' | 'invalido' | 'sin_conversacion' | 'conversacion_no_verificada' | 'error'
export function referentePermiteEditar(estado: EstadoReferente | null): boolean {
  return estado === 'valido' || estado === 'no_persistido'
}
export type DescriptorDocumento = { titulo: string; cierre: string }

const ID_MENSAJE = /^[A-Za-z0-9:_-]{1,200}$/
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const esFormato = (f: unknown): f is FormatoEntregaReferente => (FORMATOS_ENTREGA as readonly unknown[]).includes(f)

export function leerReferente(valor: unknown): ReferenteDocumento | null {
  if (!valor || typeof valor !== 'object') return null
  const { id, texto } = valor as { id?: unknown; texto?: unknown }
  if (typeof id !== 'string' || !ID_MENSAJE.test(id)) return null
  if (typeof texto !== 'string' || !texto.trim() || texto.length > LIMITE_CARACTERES_DOCUMENTO) return null
  return { id, texto }
}

// Archivos ya generados de ESTA versión (más reciente primero), con
// evidencia canónica de la conversación propia (sesión del docente, RLS):
// - la tarjeta del propio mensaje de la versión (CASO 3: el archivo nació
//   con ella);
// - mensajes cuya tarjeta declara documentoOrigenId = esta versión;
// - turnos duraderos completados cuyo texto_crudo cierra con
//   [[DERIVADO_DE:esta versión]] (el vínculo que el cliente no alcanzó a
//   completar), leyendo la tarjeta de su mensaje del asistente.
// Solo formatos soportados e ids válidos. Quien llama verifica además la
// propiedad del archivo (enlacesArchivoPropio) antes de reutilizarlo.
export type ArchivoDerivado = { archivoId: string; tipo: FormatoEntregaReferente }
type FilaTarjeta = { id?: string; creado_en?: string; contenido?: Record<string, unknown> | null }
function tarjetasDe(fila: FilaTarjeta): ArchivoDerivado[] {
  const c = fila.contenido ?? {}
  const lista = [c.archivo, ...(Array.isArray(c.archivos) ? c.archivos : [])] as { tipo?: unknown; archivoId?: unknown }[]
  return lista.filter((a) => a && esFormato(a.tipo) && typeof a.archivoId === 'string' && UUID.test(a.archivoId)).map((a) => ({ archivoId: a.archivoId as string, tipo: a.tipo as FormatoEntregaReferente }))
}
export async function archivosDerivadosCanonicos(sb: SupabaseClient, conversacionPropia: string | null, referenteId: string): Promise<ArchivoDerivado[]> {
  if (!conversacionPropia) return []
  try {
    const [propio, derivados, turnos] = await Promise.all([
      sb.from('mensajes_chat').select('id, creado_en, contenido').eq('id', `${conversacionPropia}:${referenteId}`).eq('rol', 'asistente').maybeSingle(),
      sb.from('mensajes_chat').select('id, creado_en, contenido').eq('conversacion_id', conversacionPropia).eq('rol', 'asistente').eq('contenido->>documentoOrigenId', referenteId).order('creado_en', { ascending: false }).limit(20),
      sb.from('turnos_chat').select('mensaje_asistente_id').eq('conversacion_id', conversacionPropia).eq('estado', 'completed').like('texto_crudo', `%[[DERIVADO_DE:${referenteId.replace(/[\\%_]/g, '\\$&')}]]%`).order('completado_en', { ascending: false }).limit(20),
    ])
    const idsTurnos = ((turnos.data ?? []) as { mensaje_asistente_id?: string | null }[]).map((t) => t.mensaje_asistente_id).filter((x): x is string => !!x && x.startsWith(`${conversacionPropia}:`))
    const deTurnos = idsTurnos.length
      ? (await sb.from('mensajes_chat').select('id, creado_en, contenido').in('id', idsTurnos).eq('rol', 'asistente')).data ?? []
      : []
    const filas = [...((derivados.data ?? []) as FilaTarjeta[]), ...(deTurnos as FilaTarjeta[])]
      .sort((a, b) => String(b.creado_en ?? '').localeCompare(String(a.creado_en ?? '')))
    if (propio.data) filas.push(propio.data as FilaTarjeta)
    const vistos = new Set<string>()
    return filas.flatMap(tarjetasDe).filter((a) => !vistos.has(a.archivoId) && !!vistos.add(a.archivoId))
  } catch {
    return []
  }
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
// fuentes: si se da, recibe las fuentes del acervo guardadas con la fila
// canónica de un referente válido (misma lectura, RLS; nunca las del cliente),
// para la continuidad de fuentes en ediciones.
export async function validarReferente(sb: SupabaseClient, conversacionSolicitada: string | null, conversacionPropia: string | null, referente: ReferenteDocumento, fuentes?: FuenteAcervo[]): Promise<EstadoReferente> {
  if (!conversacionSolicitada) return 'sin_conversacion'
  if (!conversacionPropia) return 'conversacion_no_verificada'
  try {
    const { data, error } = await sb.from('mensajes_chat').select('rol, texto, contenido').eq('id', `${conversacionPropia}:${referente.id}`).maybeSingle()
    if (error) return 'error'
    if (!data) return 'no_persistido'
    const documento = documentoDeFila(data as { rol?: string; texto?: string | null; contenido?: Record<string, unknown> | null })
    if (documento === null || normal(documento) !== normal(referente.texto)) return 'invalido'
    fuentes?.push(...leerFuentesConfirmadas((data as { contenido?: { fuentesConfirmadas?: unknown } | null }).contenido?.fuentesConfirmadas ?? []).filter((f): f is FuenteAcervo => f.tipo === 'acervo'))
    return 'valido'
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

// Identidad documental del resultado de una edición. La pertenencia la
// deciden, antes, la operación confirmada (Nivel0: relación "modifica") y el
// referente validado contra su copia canónica (validarReferente); esta
// comprobación solo detecta una CONTRADICCIÓN entre esa operación y lo
// generado: un resultado que no comparte el tema del documento base (sus
// términos de contenido, sin palabras de la tarea ni encabezados de
// formulario) no es una versión de él, aunque sea un documento formal.
// Reformular por completo, cambiar el grado, ampliar o recortar conservan el
// tema y siguen siendo versión. Con muy pocos términos no hay base para
// declarar contradicción y prevalece la operación confirmada.
export const IDENTIDAD_DOCUMENTAL = { coberturaMinima: 0.2, terminosMinimos: 6 }
const ETIQUETA_FORMULARIO = /^\s*[^:\n]{1,40}:\s*(?:_{2,}|\.{3,}|\S{0,40})\s*$/
function terminosDeTema(texto: string): Set<string> {
  const contenido = normal(texto).split('\n').filter((l) => !ETIQUETA_FORMULARIO.test(l)).join('\n')
  return new Set(terminosDeConsulta(contenido, 400).map((t) => formas(t).at(-1)!))
}
// Tema semántico del documento para recuperar evidencia en una edición (los
// títulos suelen ser genéricos: «📝 ACTIVIDAD»): su campo estructurado
// «Tema:» (o, sin él, su título) y los términos más frecuentes de su CONTENIDO
// (enunciados, opciones y párrafos), por estructura: sin títulos de sección,
// rótulos de formulario ni renglones de respuesta o clave.
const TITULO_SECCION = /^\s*(?:#{1,6}\s|[\p{Extended_Pictographic}])|^[^a-zñáéíóú]*[A-ZÑÁÉÍÓÚ]{4}[^a-zñáéíóú]*$/u
const RENGLON_RESPUESTA = /^\s*(?:[✅✔️☑️]\s*)?(?:respuestas?|claves?|soluci[oó]n(?:es)?)\b[^:\n]{0,20}:|^\s*\d{1,2}\s*[—–]/i
export function temaDelDocumento(texto: string, maximo = 4): { tema: string; frecuentes: string } {
  // Sin campo «Tema:», el título: uno genérico («📝 ACTIVIDAD») no aporta
  // términos (las palabras de la tarea no cuentan como tema).
  const tema = texto.match(/^\s*tema\s*:\s*(.+?)\s*$/im)?.[1] ?? describirDocumento(texto).titulo.replace(/^[^\p{L}\d]+/u, '')
  const frecuencia = new Map<string, number>()
  let enClaves = false
  for (const linea of texto.split('\n')) {
    if (TITULO_SECCION.test(linea)) { enClaves = /respuesta|clave|soluci/i.test(linea); continue }
    if (enClaves || ETIQUETA_FORMULARIO.test(linea) || RENGLON_RESPUESTA.test(linea) || /^\s*tema\s*:/i.test(linea)) continue
    for (const t of new Set(terminosDeConsulta(normal(linea), 40).map((x) => formas(x).at(-1)!))) frecuencia.set(t, (frecuencia.get(t) ?? 0) + 1)
  }
  const deTema = new Set(terminosDeConsulta(normal(tema), 20).map((x) => formas(x).at(-1)!))
  const frecuentes = [...frecuencia].filter(([t, n]) => n > 1 && !deTema.has(t) && !/^\d/.test(t)).sort((a, b) => b[1] - a[1]).slice(0, maximo).map(([t]) => t)
  return { tema, frecuentes: frecuentes.join(' ') }
}

export function conservaIdentidad(base: string, generado: string): boolean {
  const a = terminosDeTema(base)
  const b = terminosDeTema(generado)
  if (Math.min(a.size, b.size) < IDENTIDAD_DOCUMENTAL.terminosMinimos) return true
  const comunes = [...a].filter((t) => b.has(t)).length
  return comunes / Math.min(a.size, b.size) >= IDENTIDAD_DOCUMENTAL.coberturaMinima
}

// Resultado de una edición del referente ya generada (completa): solo un
// DOCUMENTO distinto del referente y que conserva su identidad es una versión
// nueva. Un documento idéntico conserva la versión vigente (sin versión
// redundante); una respuesta que no es documento (una propuesta, una
// aclaración) no versiona nada; un documento de OTRO tema
// ('documento_distinto') se entrega como documento nuevo, sin vínculo con el
// referente: el historial del documento base nunca se contamina.
export type ResultadoEdicionReferente = 'version' | 'sin_cambios' | 'no_documento' | 'documento_distinto'
export function resultadoEdicionReferente(generado: string, referente: ReferenteDocumento): ResultadoEdicionReferente {
  if (!esDocumentoFormal(generado)) return 'no_documento'
  if (normal(generado) === normal(referente.texto)) return 'sin_cambios'
  return conservaIdentidad(referente.texto, generado) ? 'version' : 'documento_distinto'
}


// ---------------------------------------------------------------------
// Continuidad de fuentes en ediciones. Una ampliación que CONSERVA todo el
// contenido anterior carácter por carácter (cada reactivo con su
// explicación), con el mismo contexto educativo y el mismo tema, sigue
// respaldada por las fuentes del acervo verificadas en la versión anterior:
// no hace falta que el generador las vuelva a citar. Si se quitó o cambió
// algo, o cambió el tema o el grado, no se hereda (no se sabe qué respaldaba).
// canonico: contexto educativo canónico del turno; si existe, el documento
// anterior debe declarar un contexto compatible (si no se puede demostrar, no
// se hereda): la coincidencia textual sola no basta.
export function contenidoConservado(anterior: string, nuevo: string, canonico: ContextoEducativo | null = null): boolean {
  const za = zonasDeReactivos(anterior)
  if (!za.length) return false
  const zn = zonasDeReactivos(nuevo)
  const zona = (t: string, zs: typeof za, n: number) => zs.filter((z) => z.numero === n).map((z) => t.slice(z.inicio, z.fin).trim()).join('\n')
  const numeros = [...new Set(za.map((z) => z.numero))]
  if (numeros.some((n) => zona(anterior, za, n) !== zona(nuevo, zn, n))) return false
  const ca = contextoDelDocumento(anterior)
  const cn = contextoDelDocumento(nuevo)
  if ((ca?.fase ?? null) !== (cn?.fase ?? null) || (ca?.grado ?? null) !== (cn?.grado ?? null) || (ca?.nivel ?? null) !== (cn?.nivel ?? null)) return false
  if (canonico && (canonico.fase !== null || canonico.grado !== null || canonico.nivel !== null)) {
    if (!ca) return false
    const campos = (['fase', 'grado', 'nivel'] as const).filter((k) => canonico[k] !== null && ca[k] !== null)
    if (!campos.length || campos.some((k) => canonico[k] !== ca[k])) return false
  }
  const tema = (t: string) => t.split('\n').slice(0, 15).find((l) => /^\s*tema\s*:/i.test(l))?.trim() ?? null
  return tema(anterior) === tema(nuevo)
}
