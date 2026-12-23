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
import { esTituloDeClaves, esTituloDeSeccion, estructuraDe, reactivosDe, zonasDeReactivos } from '../verificacion/reactivos'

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


// ---------------------------------------------------------------------
// Ampliación por ANEXO con ensamblado determinista. Cuando el docente pide
// AGREGAR reactivos conservando los anteriores, el generador escribe solo lo
// nuevo (reactivos, sus respuestas y explicaciones, y la sección de puntaje
// actualizada) y el servidor lo inserta en el documento CANÓNICO: lo anterior
// se conserva por construcción. Base reutilizable para ediciones parciales:
// un plan (dónde se inserta qué), las partes generadas y un ensamblado puro.
// Si la intención o el documento no permiten un ensamblado seguro, null: se
// usa el flujo de edición completo de siempre.

export type PlanAnexo = {
  // intercalada: respuesta y explicación dentro de cada reactivo;
  // agrupada: en una sección final de claves; sin_claves: cuestionario.
  modo: 'intercalada' | 'agrupada' | 'sin_claves'
  existentes: number
  // Posición (fin del último renglón con contenido) donde se agregan los
  // reactivos nuevos y, en «agrupada», sus claves.
  insercionReactivos: number
  // Separador entre bloques, el mismo que usa el documento («\n\n» o «\n»).
  separadorReactivos: string
  claves: { titulo: string; insercion: number; separador: string } | null
  // Sección de puntaje o escala (se sustituye completa si el generador la da).
  puntaje: { titulo: string; inicio: number; fin: number } | null
}
export const SEPARADORES_ANEXO = { reactivos: '@@REACTIVOS_NUEVOS@@', claves: '@@CLAVES_NUEVAS@@', puntaje: '@@PUNTAJE@@' } as const

type Renglon = { texto: string; inicio: number; fin: number }
const renglonesDe = (texto: string): Renglon[] => { let pos = 0; return texto.split('\n').map((l) => { const r = { texto: l, inicio: pos, fin: pos + l.length }; pos += l.length + 1; return r }) }
// Fin del último renglón con contenido antes de «hasta».
const finConContenido = (renglones: Renglon[], desde: number, hasta: number) => { let fin = desde; for (const r of renglones) if (r.inicio >= desde && r.fin <= hasta && r.texto.trim()) fin = r.fin; return fin }
const SUSTANTIVO_REACTIVO = String.raw`(?:reactivos?|preguntas?|ejercicios?|problemas?|items?|incisos?)`
const NUMEROS: Record<string, number> = { un: 1, una: 1, uno: 1, dos: 2, tres: 3, cuatro: 4, cinco: 5, seis: 6, siete: 7, ocho: 8, nueve: 9, diez: 10, once: 11, doce: 12, trece: 13, catorce: 14, quince: 15, dieciseis: 16, diecisiete: 17, dieciocho: 18, diecinueve: 19, veinte: 20 }
const NUMERO = String.raw`(\d{1,2}|${Object.keys(NUMEROS).join('|')})`
const valorNumero = (t: string) => (/^\d+$/.test(t) ? Number(t) : NUMEROS[t] ?? 0)

export function planDeAnexo(texto: string): PlanAnexo | null {
  // Misma interpretación estructural que el análisis (estructuraDe): sin una
  // asociación confiable reactivo–clave no hay ensamblado seguro.
  const estructura = estructuraDe(texto)
  const rs = estructura.reactivos
  if (!rs.length || !estructura.confiable || rs.some((r, i) => r.numero !== i + 1)) return null
  const renglones = renglonesDe(texto)
  const ultimo = rs[rs.length - 1]
  const posteriores = estructura.secciones.filter((s) => s.inicio > ultimo.inicio)
  const finReactivos = posteriores[0]?.inicio ?? texto.length
  // Un encabezado que declara cuántos reactivos hay quedaría desactualizado.
  const preambulo = texto.slice(0, rs[0].inicio).normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase()
  if (new RegExp(String.raw`\b(?:${rs.length}|${Object.keys(NUMEROS).filter((k) => NUMEROS[k] === rs.length).join('|') || '-'})\s+${SUSTANTIVO_REACTIVO}\b`).test(preambulo)) return null
  // Puntaje declarado en el encabezado (fuera de la sección comprobable): el
  // valor por reactivo sigue vigente al ampliar; cualquier otra cifra de
  // puntos (un total) quedaría desactualizada.
  if (/\d+(?:[.,]\d+)?\s*puntos?\b/.test(preambulo.replace(/cada\s+(?:pregunta|reactivo|ejercicio|problema|acierto|respuesta)s?(?:\s+correct[oa]s?)?\s+vale\s+\d+(?:[.,]\d+)?\s*puntos?/g, ' '))) return null
  const claves = posteriores.filter((s) => s.tipo === 'claves')
  const puntajes = posteriores.filter((s) => s.tipo === 'puntaje')
  if (claves.length > 1 || puntajes.length > 1) return null
  const seccionClaves = claves[0] ?? null
  const enClave = rs.every((r) => r.claves.some((c) => c.seccion === 'clave') && !r.claves.some((c) => c.seccion === 'respuesta'))
  const enLinea = rs.every((r) => r.claves.some((c) => c.seccion === 'respuesta') && !r.claves.some((c) => c.seccion === 'clave'))
  const sinClaves = rs.every((r) => !r.claves.length)
  const modo = seccionClaves && enClave ? 'agrupada' : !seccionClaves && enLinea ? 'intercalada' : !seccionClaves && sinClaves ? 'sin_claves' : null
  if (!modo) return null
  // Separador: lo que hay entre los dos últimos bloques (o claves) existentes.
  const separador = (a: number | undefined, b: number | undefined) => (a !== undefined && b !== undefined && !/\n[ \t]*\n/.test(texto.slice(a, b)) ? '\n' : '\n\n')
  const clavesFinales = rs.slice(-2).map((r) => r.claves.find((c) => c.seccion === 'clave'))
  const puntaje = puntajes[0] ?? null
  return {
    modo,
    existentes: rs.length,
    insercionReactivos: finConContenido(renglones, rs[0].inicio, finReactivos),
    // (el bloque anterior termina donde empieza el siguiente: se mide desde su último renglón con contenido)
    separadorReactivos: rs.length > 1 ? separador(finConContenido(renglones, rs[rs.length - 2].inicio, ultimo.inicio), ultimo.inicio) : '\n\n',
    claves: seccionClaves ? { titulo: seccionClaves.titulos[0], insercion: finConContenido(renglones, seccionClaves.inicio, seccionClaves.fin), separador: rs.length > 1 ? separador(clavesFinales[0]?.fin, clavesFinales[1]?.inicio) : '\n' } : null,
    // Puntaje y escala contiguos: una unidad (todos sus títulos, en orden).
    puntaje: puntaje ? { titulo: puntaje.titulos.join('» y «'), inicio: puntaje.inicio, fin: finConContenido(renglones, puntaje.inicio, puntaje.fin) } : null,
  }
}

// Pedido INEQUÍVOCO de agregar reactivos (sin otro cambio al contenido
// existente). «Actualiza el puntaje» y «conserva intactas las anteriores» se
// admiten; cambiar, quitar, reordenar o convertir lo existente, no.
const VERBO_AGREGAR = String.raw`(?:agrega|anade|anexa|aumenta|incluye|suma|pon|mete)(?:le|me|les|selo|sela)?`
const VERBO_CREAR = String.raw`(?:haz|hazme|crea|creame|escribe|escribeme|genera|generame|dame|redacta)`
const MODIFICA = /\b(?:cambia|modifica|corrige|quita|elimina|borra|reemplaza|sustituye|reordena|ordena|mezcla|revuelve|traduce|adapta|simplifica|reescribe|mejora|arregla|convierte|edita|reduce|acorta)\w*/g
export function solicitudDeAnexo(mensaje: string, existentes: number): { cantidad: number } | null {
  const n = mensaje.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase()
    // Ajustes del puntaje y conservación explícita: parte del anexo.
    .replace(/\b(?:actualiza|ajusta|recalcula|corrige|cambia|modifica)\w*\s+(?:tambien\s+)?(?:el|la|los|las)?\s*(?:puntaje|puntuacion|calificacion|escala|total|valor|conversion)(?:\s+total)?\b/g, ' ')
    .replace(/\b(?:sin|no)\s+(?:\w+\s+){0,2}(?:cambia|modifica|toca|altera|corrige|quita|elimina|borra|reemplaza|sustituye|reordena|reescribe)\w*/g, ' ')
  if ((n.match(MODIFICA) ?? []).length) return null
  // Varias cantidades («3 preguntas y 2 problemas»): no es inequívoco.
  if (new RegExp(String.raw`(?:\by|,)\s+${NUMERO}\s+${SUSTANTIVO_REACTIVO}\b`).test(n)) return null
  const pedidos = [
    ...[...n.matchAll(new RegExp(String.raw`\b${VERBO_AGREGAR}\s+(?:otr[oa]s\s+)?${NUMERO}\s+${SUSTANTIVO_REACTIVO}\b`, 'g'))].map((m) => valorNumero(m[1])),
    ...[...n.matchAll(new RegExp(String.raw`\b${VERBO_CREAR}\s+(?:otr[oa]s\s+${NUMERO}\s+${SUSTANTIVO_REACTIVO}|${NUMERO}\s+${SUSTANTIVO_REACTIVO}\s+(?:mas|adicionales|nuev[oa]s|extra)\b)`, 'g'))].map((m) => valorNumero(m[1] ?? m[2])),
    ...[...n.matchAll(new RegExp(String.raw`\b(?:amplia|extiende|aumenta|lleva)\w*\s+(?:\w+\s+){0,3}?a\s+${NUMERO}\s+${SUSTANTIVO_REACTIVO}\b`, 'g'))].map((m) => valorNumero(m[1]) - existentes),
  ]
  if (pedidos.length !== 1 || !(pedidos[0] >= 1 && pedidos[0] <= 20)) return null
  return { cantidad: pedidos[0] }
}

export type PartesAnexo = { reactivos: string; claves: string | null; puntaje: string | null }
// Partes del texto generado (lo que haya antes del primer separador se
// descarta: nunca forma parte del documento).
export function separarAnexo(generado: string, plan: PlanAnexo): PartesAnexo | null {
  const marcas = Object.entries(SEPARADORES_ANEXO).map(([k, v]) => ({ k, i: generado.indexOf(v), v })).filter((m) => m.i >= 0).sort((a, b) => a.i - b.i)
  if (!marcas.length || marcas[0].k !== 'reactivos' || marcas.some((m) => generado.indexOf(m.v, m.i + 1) >= 0)) return null
  const parte = (k: string) => { const j = marcas.findIndex((m) => m.k === k); if (j < 0) return null; const desde = marcas[j].i + marcas[j].v.length; return generado.slice(desde, marcas[j + 1]?.i ?? generado.length).trim() || null }
  const reactivos = parte('reactivos')
  const claves = parte('claves')
  if (!reactivos || (plan.modo === 'agrupada') !== !!claves) return null
  return { reactivos, claves, puntaje: plan.puntaje ? parte('puntaje') : null }
}

// Ensamblado puro: inserta lo nuevo en el documento canónico (de la posición
// mayor a la menor, sin tocar nada más) y sustituye la sección de puntaje.
export function ensamblarAnexo(documento: string, plan: PlanAnexo, partes: PartesAnexo): string {
  // Una sección nueva con título siempre va separada por un renglón vacío.
  const sepReactivos = esTituloDeSeccion(partes.reactivos.split('\n')[0]) ? '\n\n' : plan.separadorReactivos
  const cambios: { inicio: number; fin: number; texto: string }[] = [{ inicio: plan.insercionReactivos, fin: plan.insercionReactivos, texto: `${sepReactivos}${partes.reactivos}` }]
  if (plan.claves && partes.claves) cambios.push({ inicio: plan.claves.insercion, fin: plan.claves.insercion, texto: `${plan.claves.separador}${partes.claves}` })
  if (plan.puntaje && partes.puntaje) cambios.push({ inicio: plan.puntaje.inicio, fin: plan.puntaje.fin, texto: partes.puntaje })
  return cambios.sort((a, b) => b.inicio - a.inicio).reduce((t, c) => t.slice(0, c.inicio) + c.texto + t.slice(c.fin), documento)
}

// Validación del documento ensamblado; null si es seguro, si no el motivo.
export function validarAnexo(documento: string, ensamblado: string, plan: PlanAnexo, cantidad: number): string | null {
  const antes = reactivosDe(documento)
  const rs = reactivosDe(ensamblado)
  if (rs.length !== plan.existentes + cantidad) return `cantidad:${rs.length - plan.existentes}`
  if (rs.some((r, i) => r.numero !== i + 1)) return 'numeracion'
  // Conservación exacta de cada reactivo anterior (con su explicación).
  if (!contenidoConservado(documento, ensamblado)) return 'conservacion'
  const titulos = (t: string) => renglonesDe(t).filter((r) => esTituloDeClaves(r.texto)).length
  if (titulos(ensamblado) !== titulos(documento)) return 'secciones'
  const nuevos = rs.slice(plan.existentes)
  const seccion = plan.modo === 'agrupada' ? 'clave' : 'respuesta'
  if (plan.modo !== 'sin_claves' && nuevos.some((r) => !r.claves.some((c) => c.seccion === seccion))) return 'claves'
  if (plan.modo === 'sin_claves' && nuevos.some((r) => r.claves.length)) return 'claves'
  if (antes.every((r) => r.opciones.size >= 2) && nuevos.some((r) => r.opciones.size < 2)) return 'opciones'
  // Explicaciones: si todos los anteriores la tienen, los nuevos también.
  const zonas = zonasDeReactivos(ensamblado)
  const conExplicacion = (t: string, r: (typeof rs)[number], zs: ReturnType<typeof zonasDeReactivos>) => {
    const fijos = new Set([r.inicio, ...[...r.opciones.values()].map((o) => o.inicio), ...r.claves.map((c) => c.inicio)])
    return zs.filter((z) => z.numero === r.numero).some((z) => renglonesDe(t.slice(z.inicio, z.fin)).some((l) => !fijos.has(z.inicio + l.inicio) && l.texto.trim().split(/\s+/).length >= 5))
  }
  const zonasAntes = zonasDeReactivos(documento)
  if (antes.every((r) => conExplicacion(documento, r, zonasAntes)) && nuevos.some((r) => !conExplicacion(ensamblado, r, zonas))) return 'explicaciones'
  // Sección de puntaje coherente con la nueva cantidad (o rechazo).
  if (plan.puntaje) {
    const final = planDeAnexo(ensamblado)?.puntaje
    if (!final) return 'puntaje'
    return puntajeIncoherente(documento.slice(plan.puntaje.inicio, plan.puntaje.fin), ensamblado.slice(final.inicio, final.fin), plan.existentes, rs.length)
  }
  return null
}

// ---------- Coherencia determinista de la sección de puntaje ----------
// Lee valor por reactivo, total, escala de desempeño (rangos) y fórmulas de
// conversión («÷ 12) × 10», «12 puntos = 10»). Con la cantidad final N:
//   total = N × valor (el valor escrito o, si no lo hay, el que implica la
//   sección anterior: total anterior ÷ reactivos anteriores);
//   la escala cubre sin huecos ni traslapes de 0 al total (o a N si cuenta
//   aciertos); las fórmulas usan el total nuevo; ninguna cifra restante
//   repite el total o la cantidad ANTERIORES. Sin poder comprobarlo → motivo
//   de rechazo (nunca se inventa ni se corrige una escala).
type LecturaPuntaje = { valor: number | null; total: number | null; rangos: { bajo: number; alto: number; aciertos: boolean }[]; denominadores: number[]; ponderaciones: { puntos: number; desde: number | null; hasta: number | null }[]; resto: number[] }
const numeroDe = (t: string) => Number(t.replace(',', '.'))
function leerPuntaje(seccion: string): LecturaPuntaje {
  let t = seccion.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase()
  const quitar = (re: RegExp, f: (m: RegExpMatchArray) => void) => { t = t.replace(re, (...a) => { f(a as unknown as RegExpMatchArray); return ' ' }) }
  let valor: number | null = null
  let total: number | null = null
  const rangos: LecturaPuntaje['rangos'] = []
  const denominadores: number[] = []
  const ponderaciones: LecturaPuntaje['ponderaciones'] = []
  // Ponderación por sección («Sección B — … (preguntas 6 a 10): 5 puntos»).
  quitar(/^[ \t]*(?:seccion|parte|bloque|apartado)\b([^\n:]*):\s*(\d+(?:[.,]\d+)?)\s*puntos?[ \t]*$/gm, (m) => { const r = m[1].match(/(?:preguntas?|reactivos?|ejercicios?)\s+(\d+)\s*(?:a|al|-|–)\s*(\d+)/); ponderaciones.push({ puntos: numeroDe(m[2]), desde: r ? Number(r[1]) : null, hasta: r ? Number(r[2]) : null }) })
  quitar(/cada\s+(?:pregunta|reactivo|ejercicio|problema|acierto|respuesta)s?(?:\s+correct[oa]s?)?\s+vale\s+(\d+(?:[.,]\d+)?)\s*puntos?/g, (m) => { valor = numeroDe(m[1]) })
  quitar(/total(?:\s+de\s+puntos)?\s*:?\s*(\d+(?:[.,]\d+)?)\s*puntos?/g, (m) => { total ??= numeroDe(m[1]) })
  quitar(/^[ \t]*(\d+)\s*(?:-|–|—|a)\s*(\d+)\s*(puntos?|aciertos?|reactivos?|respuestas?(?:\s+correctas)?)?\s*[:=—–-]/gm, (m) => { const a = Number(m[1]); const b = Number(m[2]); rangos.push({ bajo: Math.min(a, b), alto: Math.max(a, b), aciertos: !!m[3] && !/^punto/.test(m[3]) }) })
  quitar(/^[ \t]*(\d+)\s*(puntos?|aciertos?)\s*[:=—–-]/gm, (m) => { const a = Number(m[1]); rangos.push({ bajo: a, alto: a, aciertos: !/^punto/.test(m[2]) }) })
  quitar(/(?:÷|\/|entre)\s*(\d+(?:[.,]\d+)?)\s*\)?\s*(?:[×x*]|por)\s*10\b/g, (m) => { denominadores.push(numeroDe(m[1])) })
  quitar(/(\d+(?:[.,]\d+)?)\s*puntos?\s*=\s*10\b/g, (m) => { denominadores.push(numeroDe(m[1])) })
  const resto = [...t.matchAll(/\d+(?:[.,]\d+)?/g)].map((m) => numeroDe(m[0]))
  return { valor, total, rangos, denominadores, ponderaciones, resto }
}
export function puntajeIncoherente(anterior: string, nueva: string, existentes: number, cantidad: number): string | null {
  const a = leerPuntaje(anterior)
  const n = leerPuntaje(nueva)
  const totalAnterior = a.total ?? (a.valor !== null ? a.valor * existentes : null)
  const valor = n.valor ?? a.valor ?? (a.total !== null ? a.total / existentes : null)
  const hayAlgo = n.total !== null || n.rangos.length || n.denominadores.length || n.ponderaciones.length
  if (!hayAlgo) return null
  if (valor === null) return 'puntaje_no_verificable'
  const total = valor * cantidad
  if (n.total !== null && Math.abs(n.total - total) > 1e-9) return 'puntaje_total'
  if (n.rangos.length) {
    if (!Number.isInteger(total) || new Set(n.rangos.map((r) => r.aciertos)).size > 1) return 'puntaje_no_verificable'
    const tope = n.rangos[0].aciertos ? cantidad : total
    const orden = [...n.rangos].sort((x, y) => x.bajo - y.bajo)
    if (orden[0].bajo !== 0 || orden[orden.length - 1].alto !== tope || orden.some((r, i) => i > 0 && r.bajo !== orden[i - 1].alto + 1)) return 'puntaje_escala'
  }
  if (n.denominadores.some((d) => Math.abs(d - total) > 1e-9)) return 'puntaje_conversion'
  if (n.ponderaciones.length) {
    if (Math.abs(n.ponderaciones.reduce((s, p) => s + p.puntos, 0) - total) > 1e-9) return 'puntaje_ponderacion'
    if (n.ponderaciones.every((p) => p.desde !== null)) {
      const orden = [...n.ponderaciones].sort((x, y) => x.desde! - y.desde!)
      if (orden[0].desde !== 1 || orden[orden.length - 1].hasta !== cantidad || orden.some((p, i) => (i > 0 && p.desde !== orden[i - 1].hasta! + 1) || Math.abs(p.puntos - (p.hasta! - p.desde! + 1) * valor) > 1e-9)) return 'puntaje_ponderacion'
    } else if (n.ponderaciones.some((p) => p.desde !== null)) return 'puntaje_no_verificable'
  }
  if (n.resto.some((x) => (totalAnterior !== null && totalAnterior !== total && x === totalAnterior) || (existentes !== cantidad && x === existentes))) return 'puntaje_desactualizado'
  return null
}
