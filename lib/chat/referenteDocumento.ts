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

import { leerResiduales, type Residual } from '../verificacion/advertencia'
import type { SupabaseClient } from '@supabase/supabase-js'
import type { LeerNodoDocumental, NodoDocumental } from '../planeacion/identidadDocumentoPlaneacion'
import { formas, terminosDeConsulta } from '../acervo/recuperar'
import { esAvisoTecnicoDeArchivo, esDocumentoAcademicoReservado, esDocumentoFormal, LIMITE_CARACTERES_DOCUMENTO, marcaLiteral } from '../asistente/documentos'
import { tipoArtefactoLectura } from '../asistente/lecturaVoz'
import { esBorradorDeAjuste, esBorradorPlaneacion, esVersionGuardadaMostrada } from '../planeacion/extraerBorrador'
import { contextoDelDocumento, type ContextoEducativo } from '../acervo/evidencia'
import { conEvidencia, leerFuentesConfirmadas, type FuenteConEvidencia, type FuenteConfirmada } from '../asistente/fuentesConfirmadas'
import { leerCalidad, type CalidadEntrega } from '../verificacion/avisosCalidad'
import { extraerArchivos, extraerCalidad, extraerContenidoDocumento, extraerDerivadoDe, extraerDestinoAcademico, extraerFuentesConfirmadas } from '../asistente/textoFinalChat'
import { identidadAcademicaValida, identidadHistorica, type IdentidadAcademica } from '../planeacion/destinoAcademico'
import { iguales, racionalDeLectura, escribirTotalRacional, productoRacional, racionalDeCifra, separadorDecimal, type Racional, esTituloDeClaves, esTituloDeSeccion, estructuraDe, corresponderReactivos, numeroUnicoEnDocumento, evaluarPuntaje, escribirCifra, lecturaPuntaje, NUMEROS, reactivosDe, referenciasEstructurales, seccionDePuntaje, valorNumero, zonasDeReactivos, type EvaluacionPuntaje } from '../verificacion/reactivos'
import { aplicarParches } from './parches'
import { encabezadoDeMaterial, renglonDeEncabezado } from '../asistente/encabezadoMaterial'
import { mapaCompacto, mapaDelDocumento, type Aspecto, type ModificacionDocente } from './edicionParcial'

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
// mapa: identificadores y rótulos breves de sus unidades (edición parcial).
// archivos: formatos en que ya se entregó (respuestas anteriores, regla 34).
export type DescriptorDocumento = { titulo: string; cierre: string; mapa?: string; archivos?: FormatoEntregaReferente[] }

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

// RESPUESTAS ANTERIORES del asistente como referente (regla 34 de Nivel0):
// las más recientes de la conversación propia, leídas de turnos_chat (solo
// la escribe el servidor; RLS = pertenencia), nunca del historial del
// cliente. Cada candidata es un CONTENIDO con su identidad exacta:
// - una respuesta de texto: ella misma;
// - una versión o documento guardado con su contenido ([[DOCUMENTO_CONTENIDO]],
//   p. ej. la versión nueva que salió como Word y PDF): esa versión, con su
//   contenido (nunca su confirmación visible);
// - la entrega de archivos de otro contenido ([[DERIVADO_DE]]): ese contenido de
//   origen, en la posición de la entrega más reciente y una sola vez, con los
//   formatos que ya se entregaron. Un aviso de entrega nunca es contenido.
// Sin error ni aviso técnico; un archivo sin contenido verificable se omite.
// Su id es el del mensaje del asistente (sin la conversación).
export type RespuestaAnterior = ReferenteDocumento & { formatos: FormatoEntregaReferente[] }
// Fila de turnos_chat (solo la escribe el servidor) con lo necesario para saber su contenido.
type FilaTurnoContenido = { mensaje_asistente_id?: unknown; texto_final?: unknown; texto_crudo?: unknown; codigo_error?: unknown }
const COLUMNAS_TURNO_CONTENIDO = 'mensaje_asistente_id, texto_final, texto_crudo, codigo_error'
// Contenido PROPIO de un turno completado: el documento que guardó
// ([[DOCUMENTO_CONTENIDO]]) o, si no entregó archivos, su texto. Sin error, sin
// aviso técnico y dentro del límite de un documento. null: no tiene contenido propio.
// Es la única definición de «respuesta con contenido» para las candidatas de la
// regla 34 y para la raíz textual del linaje.
function contenidoPropioDeTurno(t: FilaTurnoContenido): string | null {
  if (t.codigo_error) return null
  const aceptable = (texto: string | undefined) => { const x = texto === undefined ? '' : normal(texto); return x && x.length <= LIMITE_CARACTERES_DOCUMENTO && !esAvisoTecnicoDeArchivo(x) ? x : null }
  const crudo = typeof t.texto_crudo === 'string' ? t.texto_crudo : ''
  if (crudo.includes('[[DOCUMENTO_CONTENIDO:')) return aceptable(extraerContenidoDocumento(crudo).contenidoOriginal)
  if (crudo.includes('[[DOCUMENTO_ARCHIVO:')) return null
  return aceptable(typeof t.texto_final === 'string' ? t.texto_final : undefined)
}
export async function respuestasAnterioresCanonicas(sb: SupabaseClient, conversacionPropia: string | null, limite: number): Promise<RespuestaAnterior[]> {
  if (!conversacionPropia || limite <= 0) return []
  try {
    type Fila = FilaTurnoContenido
    const columnas = COLUMNAS_TURNO_CONTENIDO
    const prefijo = `${conversacionPropia}:`
    const idLocal = (v: unknown) => (typeof v === 'string' && v.startsWith(prefijo) && ID_MENSAJE.test(v.slice(prefijo.length)) ? v.slice(prefijo.length) : null)
    const crudoDe = (t: Fila) => (typeof t.texto_crudo === 'string' ? t.texto_crudo : '')
    const contenidoPropio = contenidoPropioDeTurno
    const { data, error } = await sb.from('turnos_chat').select(columnas).eq('conversacion_id', conversacionPropia).eq('estado', 'completed').order('creado_en', { ascending: false }).limit(limite * 2 + 2)
    if (error || !Array.isArray(data)) return []
    const candidatas: { id: string; texto: string | null; formatos: FormatoEntregaReferente[] }[] = []
    const agregar = (id: string, texto: string | null, formatos: FormatoEntregaReferente[]) => {
      const previa = candidatas.find((c) => c.id === id)
      if (!previa) { candidatas.push({ id, texto, formatos }); return }
      previa.texto ??= texto
      for (const f of formatos) if (!previa.formatos.includes(f)) previa.formatos.push(f)
    }
    for (const t of data as Fila[]) {
      const id = idLocal(t.mensaje_asistente_id)
      if (!id || t.codigo_error) continue
      const crudo = crudoDe(t)
      const formatos = [...new Set((extraerArchivos(crudo).archivos ?? []).map((a) => a.tipo).filter(esFormato))]
      const propio = contenidoPropio(t)
      const origen = propio === null ? extraerDerivadoDe(crudo).derivadoDe : undefined
      if (propio !== null) agregar(id, propio, formatos)
      else if (origen && ID_MENSAJE.test(origen)) agregar(origen, null, formatos)
    }
    // Contenido de origen de las entregas que no estaba entre los turnos leídos: una sola lectura.
    const pendientes = candidatas.filter((c) => c.texto === null).map((c) => `${prefijo}${c.id}`)
    if (pendientes.length) {
      const origenes = await sb.from('turnos_chat').select(columnas).eq('conversacion_id', conversacionPropia).eq('estado', 'completed').in('mensaje_asistente_id', pendientes)
      for (const t of (origenes.error ? [] : origenes.data ?? []) as Fila[]) {
        const c = candidatas.find((x) => x.id === idLocal(t.mensaje_asistente_id))
        if (c && c.texto === null) c.texto = contenidoPropio(t)
      }
    }
    return candidatas.flatMap((c) => (c.texto ? [{ id: c.id, texto: c.texto, formatos: c.formatos }] : [])).slice(0, limite)
  } catch {
    return []
  }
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

// Nodo del linaje documental (lib/planeacion/identidadDocumentoPlaneacion.ts)
// a partir de la fila canónica: su documento y sus vínculos tal como los
// guardó el servidor. Solo identificadores con la forma que valida la base.
const idDe = (v: unknown) => (typeof v === 'string' && ID_MENSAJE.test(v) ? v : null)
export function nodoDocumentalDeFila(id: string, fila: { rol?: string; texto?: string | null; contenido?: Record<string, unknown> | null }): NodoDocumental {
  const c = fila.contenido ?? null
  return {
    id,
    documento: documentoDeFila(fila),
    versionDe: idDe(c?.versionDe),
    documentoOrigenId: idDe(c?.documentoOrigenId),
    documentoRaizId: idDe(c?.documentoRaizId),
    vinculo: { presente: !!c && 'planeacionVersion' in c, valor: c?.planeacionVersion ?? null },
  }
}
// Lector de eslabones del linaje: un mensaje de ESTA conversación (ya
// confirmada como del docente), con RLS.
// RAÍZ TEXTUAL: una respuesta de texto del asistente es la raíz de su linaje
// (el servidor la acepta como referente, regla 34, y versiona desde ella) solo
// si cumple lo mismo que una candidata: no tiene vínculos (versionDe,
// documentoOrigenId, restauración ni aclaración), ni archivos, y su turno del
// servidor (turnos_chat, completado, de esta conversación) tiene ese mismo texto
// como contenido propio (contenidoPropioDeTurno: sin error, sin archivos, sin
// aviso técnico, dentro del límite). Sin turno verificable, no es documento
// (el linaje falla cerrado como siempre). Nunca por su título ni su formato.
const CLAVES_NO_RAIZ = ['versionDe', 'documentoOrigenId', 'documentoRaizId', 'restauraVersion', 'aclaracionVersion', 'aclaracionDocumento', 'archivo', 'archivos', 'contenidoDocumento']
async function raizTextualVerificada(sb: SupabaseClient, conversacionId: string, id: string, fila: { rol?: string; texto?: string | null; contenido?: Record<string, unknown> | null }): Promise<string | null | 'error'> {
  const c = fila.contenido ?? {}
  if (fila.rol !== 'asistente' || typeof fila.texto !== 'string' || !/^turno-[0-9a-f-]{36}$/.test(id) || CLAVES_NO_RAIZ.some((k) => k in c)) return null
  const { data, error } = await sb.from('turnos_chat').select(COLUMNAS_TURNO_CONTENIDO).eq('conversacion_id', conversacionId).eq('estado', 'completed').eq('mensaje_asistente_id', `${conversacionId}:${id}`).maybeSingle()
  if (error) return 'error'
  const propio = data ? contenidoPropioDeTurno(data as FilaTurnoContenido) : null
  const crudo = data && typeof (data as FilaTurnoContenido).texto_crudo === 'string' ? (data as { texto_crudo: string }).texto_crudo : ''
  // Una versión o un derivado nunca es raíz, aunque su fila haya perdido el vínculo.
  if (!propio || crudo.includes('[[VERSION_DE:') || crudo.includes('[[DERIVADO_DE:') || crudo.includes('[[RESTAURA_VERSION:')) return null
  return propio === normal(fila.texto) ? fila.texto : null
}

export function lectorDeNodos(sb: SupabaseClient, conversacionId: string): LeerNodoDocumental {
  return async (id) => {
    if (!ID_MENSAJE.test(id)) return null
    try {
      const { data, error } = await sb.from('mensajes_chat').select('rol, texto, contenido').eq('id', `${conversacionId}:${id}`).maybeSingle()
      if (error) return 'error'
      if (!data) return null
      const fila = data as { rol?: string; texto?: string | null; contenido?: Record<string, unknown> | null }
      const nodo = nodoDocumentalDeFila(id, fila)
      if (nodo.documento !== null) return nodo
      const raiz = await raizTextualVerificada(sb, conversacionId, id, fila)
      if (raiz === 'error') return 'error'
      return raiz === null ? nodo : { ...nodo, documento: raiz }
    } catch {
      return 'error'
    }
  }
}

// conversacionPropia: id de la conversación ya confirmada como del docente
// (vínculo con RLS), o null si no lo está.
// fuentes: si se da, recibe las fuentes con evidencia (acervo y web oficial) guardadas con la fila
// canónica de un referente válido (misma lectura, RLS; nunca las del cliente),
// para la continuidad de fuentes en ediciones.
// procedencia: si se da, recibe TODAS las fuentes confirmadas y el estado de
// calidad del referente válido (misma lectura), para el anexo de sus archivos.
// Identidad académica AUTORITATIVA del documento de un turno duradero (vistas
// previas de un borrador): la copia que el servidor guardó en turnos_chat
// (RLS: solo el docente dueño la lee; el cliente no la puede escribir).
// Turno completado sin copia: solo lo que su texto (del servidor) declara
// explícitamente, nunca el grupo activo. Turno aún en curso o fallido: sin
// documento persistido → pendiente / fallido (falla cerrada, nunca lo que
// envíe el cliente). En la MISMA lectura, su procedencia (fuentes y estado
// de calidad que guardó el servidor) y el texto al que corresponde, para el
// anexo de sus archivos (lib/planeacion/procedenciaPlaneacion.ts).
export type IdentidadDeTurno = { estado: 'ok'; identidad: IdentidadAcademica; procedencia: { fuentes: FuenteConfirmada[]; calidad: CalidadEntrega | null }; texto: string } | { estado: 'pendiente' | 'fallido' | 'ajeno' | 'error' }
export async function identidadDelTurnoPersistido(sb: SupabaseClient, docenteId: string, conversacionId: string, turnoId: string): Promise<IdentidadDeTurno> {
  try {
    const { data, error } = await sb.from('turnos_chat').select('estado, texto_crudo, texto_final').eq('id', turnoId).eq('conversacion_id', conversacionId).eq('docente_id', docenteId).maybeSingle()
    if (error) return { estado: 'error' }
    const t = data as { estado?: string; texto_crudo?: string | null; texto_final?: string | null } | null
    if (!t) return { estado: 'ajeno' }
    if (t.estado === 'generating') return { estado: 'pendiente' }
    if (t.estado !== 'completed') return { estado: 'fallido' }
    const crudo = t.texto_crudo ?? ''
    const inicioMarcadores = crudo.indexOf('\n\n[[')
    return {
      estado: 'ok',
      identidad: identidadAcademicaValida(extraerDestinoAcademico(crudo).destinoAcademico) ?? identidadHistorica(null, crudo),
      procedencia: { fuentes: extraerFuentesConfirmadas(crudo).fuentesConfirmadas ?? [], calidad: leerCalidad(extraerCalidad(crudo).calidad) },
      texto: t.texto_final ?? (inicioMarcadores === -1 ? crudo : crudo.slice(0, inicioMarcadores)),
    }
  } catch {
    return { estado: 'error' }
  }
}

// respuestaTextual: el referente es una RESPUESTA anterior del asistente
// (regla 34), cuyo texto vale como contenido aunque no tenga forma de
// documento formal; la comparación exacta con su copia es la misma.
export async function validarReferente(sb: SupabaseClient, conversacionSolicitada: string | null, conversacionPropia: string | null, referente: ReferenteDocumento, fuentes?: FuenteConEvidencia[], residuales?: Residual[], procedenciaDelArchivo?: { identidad?: IdentidadAcademica | null; fuentes: FuenteConfirmada[]; calidad: CalidadEntrega | null; documento?: string | null; planeacionVersion?: { presente: boolean; valor: unknown }; nodo?: NodoDocumental }, opciones: { respuestaTextual?: boolean } = {}): Promise<EstadoReferente> {
  if (!conversacionSolicitada) return 'sin_conversacion'
  if (!conversacionPropia) return 'conversacion_no_verificada'
  try {
    // Mensaje canónico de un turno duradero: su procedencia AUTORITATIVA es la del
    // turno (turnos_chat, que solo escribe el servidor; el cliente solo la lee),
    // nunca la copia de la fila, que una sincronización desactualizada del
    // cliente podría reescribir sin sus anclas. Misma espera (en paralelo).
    const idCanonico = `${conversacionPropia}:${referente.id}`
    const delTurno = (fuentes || procedenciaDelArchivo) && /^turno-[0-9a-f-]{36}$/.test(referente.id)
      ? sb.from('turnos_chat').select('texto_crudo').eq('mensaje_asistente_id', idCanonico).maybeSingle()
      : null
    const [{ data, error }, turno] = await Promise.all([sb.from('mensajes_chat').select('rol, texto, contenido').eq('id', idCanonico).maybeSingle(), delTurno])
    if (error) return 'error'
    if (!data) return 'no_persistido'
    const fila = data as { rol?: string; texto?: string | null; contenido?: Record<string, unknown> | null }
    const documento = documentoDeFila(fila) ?? (opciones.respuestaTextual && fila.rol === 'asistente' && typeof fila.texto === 'string' && fila.texto.trim() ? fila.texto : null)
    if (documento === null || normal(documento) !== normal(referente.texto)) return 'invalido'
    // Mensaje que no es de un turno duradero: la fila, como siempre. Mensaje
    // canónico cuyo turno no se pudo leer (o no existe): no prueba nada, sin
    // fuentes heredables (nunca la copia de la fila en su lugar).
    const procedencia = !turno
      ? leerFuentesConfirmadas((data as { contenido?: { fuentesConfirmadas?: unknown } | null }).contenido?.fuentesConfirmadas ?? [])
      : turno.error || !turno.data ? [] : extraerFuentesConfirmadas((turno.data as { texto_crudo?: string | null }).texto_crudo ?? '').fuentesConfirmadas ?? []
    fuentes?.push(...procedencia.filter(conEvidencia))
    if (procedenciaDelArchivo) {
      // Identidad académica canónica: SOLO la copia del turno del servidor (el
      // cliente puede reescribir la fila); sin turno legible, ninguna.
      procedenciaDelArchivo.identidad = turno && !turno.error && turno.data ? identidadAcademicaValida(extraerDestinoAcademico((turno.data as { texto_crudo?: string | null }).texto_crudo ?? '').destinoAcademico) : null
      procedenciaDelArchivo.fuentes.push(...procedencia)
      procedenciaDelArchivo.calidad = leerCalidad((data as { contenido?: { calidad?: unknown } | null }).contenido?.calidad ?? null)
      // Identidad de planeación (vínculo del servidor, 20261231000007) y el
      // documento canónico de la fila: la misma lectura; se revalidan al usarse
      // (lib/planeacion/identidadDocumentoPlaneacion.ts).
      const contenidoFila = (data as { contenido?: Record<string, unknown> | null }).contenido ?? null
      procedenciaDelArchivo.documento = documento
      procedenciaDelArchivo.planeacionVersion = { presente: !!contenidoFila && 'planeacionVersion' in contenidoFila, valor: contenidoFila?.planeacionVersion ?? null }
      // Su eslabón del linaje (versionDe, raíz): misma lectura.
      procedenciaDelArchivo.nodo = nodoDocumentalDeFila(referente.id, data as { rol?: string; texto?: string | null; contenido?: Record<string, unknown> | null })
    }
    // Residuales persistidos del documento vigente (misma lectura).
    residuales?.push(...leerResiduales((data as { contenido?: { residuales?: unknown } | null }).contenido?.residuales ?? []))
    return 'valido'
  } catch {
    return 'error'
  }
}

// DOCUMENTO REPRESENTADO por un referente que es solo la TARJETA de un archivo
// (un mensaje del asistente sin documento propio, p. ej. la entrega del Word de
// una versión que un cliente adoptó como documento activo). Un archivo es una
// representación de su documento canónico, nunca un documento: se recupera ese
// documento con evidencia del servidor, en este orden:
//   1. el origen declarado del archivo (documentoOrigenId, vínculo del servidor);
//   2. la versión de planeación de sus archivos (archivos_generados.version_id,
//      leídos de la copia del turno, que solo escribe el servidor) y el mensaje de
//      esta conversación con el vínculo canónico de esa versión (0007).
// Sin un documento verificable: 'sin_documento' (el turno sigue sin documento
// activo, nunca con la tarjeta). Un mensaje con documento propio, o que no se
// pudo leer: 'documento' (lo valida validarReferente, con su falla cerrada).
export type DocumentoRepresentado = { tipo: 'documento' } | { tipo: 'canonico'; referente: ReferenteDocumento; via: 'origen' | 'version' } | { tipo: 'sin_documento' }
export async function documentoRepresentado(sb: SupabaseClient, conversacionId: string, id: string): Promise<DocumentoRepresentado> {
  if (!ID_MENSAJE.test(id)) return { tipo: 'documento' }
  try {
    type Fila = { rol?: string; texto?: string | null; contenido?: Record<string, unknown> | null }
    const leer = async (mensajeId: string) => (await sb.from('mensajes_chat').select('rol, texto, contenido').eq('id', `${conversacionId}:${mensajeId}`).maybeSingle()) as { data: Fila | null; error: unknown }
    const { data, error } = await leer(id)
    if (error || !data || data.rol !== 'asistente' || documentoDeFila(data) !== null) return { tipo: 'documento' }
    const canonico = (mensajeId: string, fila: Fila | null, via: 'origen' | 'version'): DocumentoRepresentado | null => {
      const documento = fila ? documentoDeFila(fila) : null
      return documento ? { tipo: 'canonico', referente: { id: mensajeId, texto: documento }, via } : null
    }
    const origen = idDe(data.contenido?.documentoOrigenId)
    if (origen && origen !== id) {
      const r = canonico(origen, (await leer(origen)).data, 'origen')
      if (r) return r
    }
    if (!/^turno-[0-9a-f-]{36}$/.test(id)) return { tipo: 'sin_documento' }
    const turno = await sb.from('turnos_chat').select('texto_crudo').eq('mensaje_asistente_id', `${conversacionId}:${id}`).maybeSingle()
    const archivos = turno.error || !turno.data ? [] : extraerArchivos(String((turno.data as { texto_crudo?: string | null }).texto_crudo ?? '')).archivos ?? []
    const ids = [...new Set(archivos.flatMap((a) => (typeof a.archivoId === 'string' ? [a.archivoId] : [])))]
    if (!ids.length) return { tipo: 'sin_documento' }
    const registrados = await sb.from('archivos_generados').select('version_id').in('id', ids)
    const versiones = [...new Set(((registrados.data ?? []) as { version_id?: string | null }[]).flatMap((f) => (f.version_id ? [f.version_id] : [])))]
    if (registrados.error || versiones.length !== 1) return { tipo: 'sin_documento' }
    const vinculado = await sb.from('mensajes_chat').select('id, rol, texto, contenido').eq('conversacion_id', conversacionId).eq('contenido->planeacionVersion->>versionId', versiones[0]).order('creado_en', { ascending: false }).limit(1)
    const fila = ((vinculado.data ?? []) as (Fila & { id?: string })[])[0]
    const mensajeId = fila?.id?.startsWith(`${conversacionId}:`) ? fila.id.slice(conversacionId.length + 1) : null
    return (!vinculado.error && mensajeId && ID_MENSAJE.test(mensajeId) ? canonico(mensajeId, fila, 'version') : null) ?? { tipo: 'sin_documento' }
  } catch {
    return { tipo: 'documento' }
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
  const mapa = mapaCompacto(mapaDelDocumento(texto))
  return mapa ? { titulo, cierre, mapa } : { titulo, cierre }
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
export function compactarHistorialConReferente<T extends { role: string; content: string }>(historial: T[], referente: ReferenteDocumento | null, o: { activo?: (titulo: string) => string } = {}): T[] {
  if (!referente) return historial
  const documento = normal(referente.texto)
  const { titulo } = describirDocumento(referente.texto)
  return historial.map((h) => {
    if (h.role !== 'assistant') return h
    if (normal(h.content).includes(documento)) return { ...h, content: o.activo ? o.activo(titulo) : `[DOCUMENTO ACTIVO: «${titulo}» — ver «DOCUMENTO ACTIVO» en el contexto]` }
    if (esDocumentoFormal(h.content) && !esDocumentoEspecializado(h.content)) return { ...h, content: `[DOCUMENTO ANTERIOR: «${describirDocumento(h.content).titulo}»]` }
    return h
  })
}

// Historial para la GENERACIÓN de una operación sobre el documento activo
// (edición parcial, corrección, anexo o edición completa del referente). El
// snapshot canónico vigente va en la instrucción del turno: el historial no
// repite versiones completas (compactarHistorialConReferente, el mismo
// criterio que Nivel0). Memoria sin otra llamada: los mensajes del docente
// (preferencias, restricciones, instrucciones) y las respuestas
// conversacionales del asistente se conservan COMPLETOS: solo se compactan
// las versiones documentales redundantes. conservarVersiones (el pedido se
// refiere a contenido histórico): historial completo, como siempre. Nada
// persistido cambia.
export function historialParaGeneracion<T extends { role: string; content: string }>(historial: T[], referente: ReferenteDocumento, o: { conservarVersiones?: boolean } = {}): { historial: T[]; caracteresAntes: number; caracteresDespues: number } {
  const caracteres = (h: T[]) => h.reduce((t, x) => t + x.content.length, 0)
  if (o.conservarVersiones) return { historial, caracteresAntes: caracteres(historial), caracteresDespues: caracteres(historial) }
  const compacto = compactarHistorialConReferente(historial, referente, { activo: (titulo) => `[DOCUMENTO VIGENTE: «${titulo}» — su contenido actual va en la instrucción de este turno]` })
  return { historial: compacto, caracteresAntes: caracteres(historial), caracteresDespues: caracteres(compacto) }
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
// documento: si lo generado es un documento, cuando el turno ya lo comprobó con
// la integridad de lo redactado (formato decidido por Nivel0 o respuesta
// anterior como referente); si no, la regla de siempre.
export function resultadoEdicionReferente(generado: string, referente: ReferenteDocumento, documento: boolean = esDocumentoFormal(generado)): ResultadoEdicionReferente {
  if (!documento) return 'no_documento'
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
// Cada reactivo anterior (con su clave y su explicación) idéntico en el nuevo,
// por correspondencia inequívoca (número, o ámbito y número si la numeración
// se reinicia entre secciones); sin correspondencia demostrable: no conservado.
export function reactivosConservados(anterior: string, nuevo: string): boolean {
  const ea = estructuraDe(anterior)
  if (!ea.reactivos.length) return false
  const corr = corresponderReactivos(ea, estructuraDe(nuevo))
  if (!corr || corr.soloAntes.length) return false
  const za = zonasDeReactivos(anterior), zn = zonasDeReactivos(nuevo)
  const zona = (t: string, zs: typeof za, id: string) => zs.filter((z) => z.id === id).map((z) => t.slice(z.inicio, z.fin).trim()).join('\n')
  return corr.pares.every(([a, d]) => zona(anterior, za, a.id!) === zona(nuevo, zn, d.id!))
}
export function contenidoConservado(anterior: string, nuevo: string, canonico: ContextoEducativo | null = null): boolean {
  if (!reactivosConservados(anterior, nuevo)) return false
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
  // Referencias estructurales inequívocas FUERA de los reactivos y de la
  // sección de puntaje (instrucciones, notas): totales de puntos y cantidad
  // de reactivos. El servidor las actualiza (total = valor × reactivos
  // finales; cantidad = reactivos finales) con la misma forma escrita.
  referencias: { tipo: 'total' | 'cantidad'; inicio: number; fin: number; valor: number }[]
  // Valor canónico por reactivo (null si el documento no lo declara) y su
  // racional exacto desde la cifra escrita.
  valor: number | null
  valorQ?: Racional | null
}
export const SEPARADORES_ANEXO = { reactivos: '@@REACTIVOS_NUEVOS@@', claves: '@@CLAVES_NUEVAS@@', puntaje: '@@PUNTAJE@@' } as const

type Renglon = { texto: string; inicio: number; fin: number }
const renglonesDe = (texto: string): Renglon[] => { let pos = 0; return texto.split('\n').map((l) => { const r = { texto: l, inicio: pos, fin: pos + l.length }; pos += l.length + 1; return r }) }
// Fin del último renglón con contenido antes de «hasta».
const finConContenido = (renglones: Renglon[], desde: number, hasta: number) => { let fin = desde; for (const r of renglones) if (r.inicio >= desde && r.fin <= hasta && r.texto.trim()) fin = r.fin; return fin }
const SUSTANTIVO_REACTIVO = String.raw`(?:reactivos?|preguntas?|ejercicios?|problemas?|items?|incisos?)`
const NUMERO = String.raw`(\d{1,2}|${Object.keys(NUMEROS).join('|')})`

export function planDeAnexo(texto: string): PlanAnexo | null {
  return diagnosticoDeAnexo(texto).plan
}
// Plan o motivo explícito por el que el documento no admite el anexo
// (telemetría sin contenido).
export function diagnosticoDeAnexo(texto: string): { plan: PlanAnexo | null; motivo: string | null } {
  const sin = (motivo: string) => ({ plan: null, motivo })
  // Misma interpretación estructural que el análisis (estructuraDe): sin una
  // asociación confiable reactivo–clave no hay ensamblado seguro.
  const estructura = estructuraDe(texto)
  const rs = estructura.reactivos
  if (!rs.length) return sin('sin_reactivos')
  if (!estructura.confiable) return sin(`estructura_no_confiable:${estructura.motivo}`)
  if (rs.some((r, i) => r.numero !== i + 1)) return sin('numeracion')
  const renglones = renglonesDe(texto)
  const ultimo = rs[rs.length - 1]
  const posteriores = estructura.secciones.filter((s) => s.inicio > ultimo.inicio)
  const finReactivos = posteriores[0]?.inicio ?? texto.length
  // Referencias estructurales (lector único, referenciasEstructurales):
  //   - cantidad de reactivos: solo si TODAS declaran la cantidad real y
  //     ninguna es parcial, rango o ejemplo (se actualizan después);
  //   - puntaje: el valor por reactivo sigue vigente; un total que coincide
  //     con el canónico se actualiza después; cualquier otra cifra de
  //     puntos, o un total contradictorio, descarta.
  const refs = referenciasEstructurales(texto)
  if (!refs) return sin('encabezado_no_legible')
  if (refs.dudosas.length) return sin(`cantidad_${refs.dudosas[0]}`)
  if (refs.cantidades.some((c) => c.valor !== rs.length)) return sin('cantidad_contradictoria')
  if (refs.condicionado) return sin('puntaje_condicionado')
  if (refs.otras) return sin('puntos_no_reconocidos')
  const seccion = seccionDePuntaje(texto)
  const lecturaSeccion = seccion ? lecturaPuntaje(seccion.texto) : null
  const valores = [...refs.valores.map((v) => v.valor), ...(lecturaSeccion?.valor !== null && lecturaSeccion ? [lecturaSeccion.valor] : [])]
  if (new Set(valores).size > 1) return sin('valor_contradictorio')
  const valor = valores[0] ?? null
  const valorQ = refs.valores.length ? racionalDeCifra(texto.slice(refs.valores[0].inicio, refs.valores[0].fin)) : lecturaSeccion?.valorTexto ? racionalDeCifra(lecturaSeccion.valorTexto) : null
  if (refs.totales.length) {
    const totalCanonico = valor !== null && valorQ ? productoRacional(valorQ, rs.length) : null
    if (totalCanonico === null) return sin('valor_no_comprobable')
    if ((lecturaSeccion?.totalTexto && !iguales(racionalDeCifra(lecturaSeccion.totalTexto), totalCanonico)) || refs.totales.some((x) => !iguales(racionalDeLectura(x.valor), totalCanonico))) return sin('total_contradictorio')
  }
  const claves = posteriores.filter((s) => s.tipo === 'claves')
  const puntajes = posteriores.filter((s) => s.tipo === 'puntaje')
  if (claves.length > 1 || puntajes.length > 1) return sin('secciones_repetidas')
  const seccionClaves = claves[0] ?? null
  const enClave = rs.every((r) => r.claves.some((c) => c.seccion === 'clave') && !r.claves.some((c) => c.seccion === 'respuesta'))
  const enLinea = rs.every((r) => r.claves.some((c) => c.seccion === 'respuesta') && !r.claves.some((c) => c.seccion === 'clave'))
  const sinClaves = rs.every((r) => !r.claves.length)
  const modo = seccionClaves && enClave ? 'agrupada' : !seccionClaves && enLinea ? 'intercalada' : !seccionClaves && sinClaves ? 'sin_claves' : null
  if (!modo) return sin('claves_mezcladas')
  // Separador: lo que hay entre los dos últimos bloques (o claves) existentes.
  const separador = (a: number | undefined, b: number | undefined) => (a !== undefined && b !== undefined && !/\n[ \t]*\n/.test(texto.slice(a, b)) ? '\n' : '\n\n')
  const clavesFinales = rs.slice(-2).map((r) => r.claves.find((c) => c.seccion === 'clave'))
  const puntaje = puntajes[0] ?? null
  return { motivo: null, plan: {
    modo,
    existentes: rs.length,
    insercionReactivos: finConContenido(renglones, rs[0].inicio, finReactivos),
    // (el bloque anterior termina donde empieza el siguiente: se mide desde su último renglón con contenido)
    separadorReactivos: rs.length > 1 ? separador(finConContenido(renglones, rs[rs.length - 2].inicio, ultimo.inicio), ultimo.inicio) : '\n\n',
    claves: seccionClaves ? { titulo: seccionClaves.titulos[0], insercion: finConContenido(renglones, seccionClaves.inicio, seccionClaves.fin), separador: rs.length > 1 ? separador(clavesFinales[0]?.fin, clavesFinales[1]?.inicio) : '\n' } : null,
    // Puntaje y escala contiguos: una unidad (todos sus títulos, en orden).
    puntaje: puntaje ? { titulo: puntaje.titulos.join('» y «'), inicio: puntaje.inicio, fin: finConContenido(renglones, puntaje.inicio, puntaje.fin) } : null,
    referencias: [...refs.totales.map((x) => ({ tipo: 'total' as const, ...x })), ...refs.cantidades.map((x) => ({ tipo: 'cantidad' as const, ...x }))].sort((a, b) => a.inicio - b.inicio),
    valor,
    valorQ,
  } }
}

// Actualiza las referencias estructurales del documento ENSAMBLADO (fuera de
// los reactivos y de la sección de puntaje) con el mismo lector del plan:
// deben ser exactamente las registradas (mismas clases y cantidad, mismas
// cifras anteriores); cada una se reescribe con su forma (cifra o palabra).
// Después se relee: toda cantidad declara los reactivos finales y todo total
// el canónico. Cualquier diferencia: motivo (defecto crítico, sin entrega).
export function actualizarReferenciasDelAnexo(texto: string, plan: PlanAnexo, reactivos: number): { texto: string; actualizadas: number } | { motivo: string } {
  if (!plan.referencias.length) return { texto, actualizadas: 0 }
  const leidas = referenciasEstructurales(texto)
  if (!leidas || leidas.dudosas.length || leidas.otras || leidas.condicionado) return { motivo: 'referencias' }
  const enTexto = [...leidas.totales.map((x) => ({ tipo: 'total' as const, ...x })), ...leidas.cantidades.map((x) => ({ tipo: 'cantidad' as const, ...x }))].sort((a, b) => a.inicio - b.inicio)
  if (enTexto.length !== plan.referencias.length || enTexto.some((x, i) => x.tipo !== plan.referencias[i].tipo || x.valor !== plan.referencias[i].valor)) return { motivo: 'referencias' }
  const total = plan.valorQ ? productoRacional(plan.valorQ, reactivos) : null
  if (enTexto.some((x) => x.tipo === 'total') && total === null) return { motivo: 'referencias' }
  const separador = separadorDecimal(texto)
  let nuevo = texto
  for (const r of [...enTexto].reverse()) {
    const cifra = r.tipo === 'total' ? escribirTotalRacional(texto.slice(r.inicio, r.fin), total!, separador) : escribirCifra(texto.slice(r.inicio, r.fin), reactivos)
    if (cifra === null) return { motivo: 'total_no_exacto' }
    nuevo = nuevo.slice(0, r.inicio) + cifra + nuevo.slice(r.fin)
  }
  const finales = referenciasEstructurales(nuevo)
  if (!finales || finales.dudosas.length || finales.otras || finales.cantidades.length + finales.totales.length !== enTexto.length || finales.cantidades.some((c) => c.valor !== reactivos) || finales.totales.some((x) => !iguales(racionalDeLectura(x.valor), total))) return { motivo: 'referencias' }
  return { texto: nuevo, actualizadas: enTexto.length }
}

// Pedido INEQUÍVOCO de agregar reactivos (sin otro cambio al contenido
// existente). «Actualiza el puntaje» y «conserva intactas las anteriores» se
// admiten; cambiar, quitar, reordenar o convertir lo existente, no.
const VERBO_AGREGAR = String.raw`(?:agrega|anade|anexa|aumenta|incluye|suma|pon|mete)(?:le|me|les|selo|sela)?`
const VERBO_CREAR = String.raw`(?:haz|hazme|crea|creame|escribe|escribeme|genera|generame|dame|redacta)`
const MODIFICA = /\b(?:cambia|modifica|corrige|quita|elimina|borra|reemplaza|sustituye|reordena|ordena|mezcla|revuelve|traduce|adapta|simplifica|reescribe|mejora|arregla|convierte|edita|reduce|acorta)\w*/g
// Pedido normalizado sin lo que forma parte de una ampliación (ajustes del
// puntaje, de la cantidad y conservación explícita); null si además pide
// modificar lo existente.
function pedidoSinModificacion(mensaje: string): string | null {
  const n = mensaje.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase()
    .replace(/\b(?:actualiza|ajusta|recalcula|corrige|cambia|modifica)\w*\s+(?:tambien\s+)?(?:el|la|los|las)?\s*(?:puntaje|puntuacion|calificacion|escala|total|valor|conversion|cantidad|numero)(?:\s+(?:total|de\s+(?:preguntas|reactivos|ejercicios|problemas|items)))?\b/g, ' ')
    .replace(/\b(?:sin|no)\s+(?:\w+\s+){0,2}(?:cambia|modifica|toca|altera|corrige|quita|elimina|borra|reemplaza|sustituye|reordena|reescribe)\w*/g, ' ')
  return (n.match(MODIFICA) ?? []).length ? null : n
}
export function solicitudDeAnexo(mensaje: string, existentes: number): { cantidad: number } | null {
  const n = pedidoSinModificacion(mensaje)
  if (n === null) return null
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

// ---------------------------------------------------------------------
// Conservación EXPLÍCITA en una edición completa. Si el docente pidió
// conservar intacto lo existente (sin pedir modificarlo), la edición
// alternativa al anexo no puede cambiar en silencio los reactivos anteriores:
// cada uno se restaura desde el documento canónico cuando su correspondencia
// es demostrable (misma numeración y orden, mismas zonas, y cada reactivo
// editado se parece más a su original que a cualquier otro); si no, null y
// el documento vigente se conserva.
const CONSERVA = /\b(?:conserv|manten|mantien|deja|dejando|respet)\w*\s+(?:\w+\s+){0,8}?(?:intact|igual|sin\s+(?:cambio|modificac)|tal\s+(?:cual|como))|\bsin\s+(?:cambiar|modificar|tocar|alterar)\s+(?:\w+\s+){0,3}?(?:anteriores|existentes|originales|actuales|preguntas|reactivos|ejercicios|problemas)|\b(?:anteriores|existentes|originales|actuales)\s+(?:\w+\s+){0,2}?(?:intact|sin\s+cambios)/
// Señal de conservación explícita del resto («conserva igual lo demás»),
// aunque el pedido también modifique algo (eliminar una pregunta).
export function conservacionExplicita(mensaje: string): boolean {
  return CONSERVA.test(mensaje.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase())
}
export function conservacionSolicitada(mensaje: string): boolean {
  const n = pedidoSinModificacion(mensaje)
  return n !== null && CONSERVA.test(mensaje.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase())
}
const palabrasDe = (t: string) => t.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().match(/[\p{L}\p{N}]+(?:\/\d+)?/gu) ?? []
function parecido(a: string[], b: string[]): number {
  if (!a.length || !b.length) return 0
  const cuenta = new Map<string, number>()
  for (const x of a) cuenta.set(x, (cuenta.get(x) ?? 0) + 1)
  let comunes = 0
  for (const x of b) { const c = cuenta.get(x) ?? 0; if (c > 0) { comunes++; cuenta.set(x, c - 1) } }
  return comunes / Math.max(a.length, b.length)
}
export function restaurarConservados(anterior: string, editado: string): { texto: string; restaurados: number[] } | null {
  const ea = estructuraDe(anterior)
  const ee = estructuraDe(editado)
  const n = ea.reactivos.length
  if (!n || !ea.confiable || !ee.confiable || ee.reactivos.length < n) return null
  if (ea.reactivos.some((r, i) => r.numero !== i + 1) || ee.reactivos.some((r, i) => r.numero !== i + 1)) return null
  const za = zonasDeReactivos(anterior)
  const ze = zonasDeReactivos(editado)
  const zonas = (zs: typeof za, k: number) => zs.filter((z) => z.numero === k)
  const textoDe = (t: string, zs: typeof za) => zs.map((z) => t.slice(z.inicio, z.fin)).join('\n')
  const originales = ea.reactivos.map((r) => palabrasDe(textoDe(anterior, zonas(za, r.numero))))
  const restaurados: number[] = []
  const cambios: { inicio: number; fin: number; texto: string }[] = []
  for (let k = 1; k <= n; k++) {
    const a = zonas(za, k), e = zonas(ze, k)
    if (a.length !== e.length) return null
    if (a.every((z, i) => anterior.slice(z.inicio, z.fin).trim() === editado.slice(e[i].inicio, e[i].fin).trim())) continue
    // Correspondencia demostrable: el editado k se parece a su original
    // (≥ 0,6) y más que a cualquier otro reactivo anterior.
    const pe = palabrasDe(textoDe(editado, e))
    const propio = parecido(originales[k - 1], pe)
    if (propio < 0.6 || originales.some((o, j) => j !== k - 1 && parecido(o, pe) >= propio)) return null
    restaurados.push(k)
    a.forEach((z, i) => {
      const fuente = anterior.slice(z.inicio, z.fin).trim()
      const destino = editado.slice(e[i].inicio, e[i].fin)
      const inicio = e[i].inicio + (destino.length - destino.trimStart().length)
      cambios.push({ inicio, fin: inicio + destino.trim().length, texto: fuente })
    })
  }
  // Un reactivo nuevo casi idéntico a uno anterior delata un desplazamiento.
  for (const r of ee.reactivos.slice(n)) {
    const pr = palabrasDe(textoDe(editado, zonas(ze, r.numero)))
    if (originales.some((o) => parecido(o, pr) >= 0.9)) return null
  }
  const texto = cambios.sort((x, y) => y.inicio - x.inicio).reduce((t, c) => t.slice(0, c.inicio) + c.texto + t.slice(c.fin), editado)
  if (!reactivosConservados(anterior, texto) || reactivosDe(texto).length !== ee.reactivos.length) return null
  return { texto, restaurados }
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

// Causa exacta (sin contenido) de un fragmento que separarAnexo no acepta.
export type CausaFormatoAnexo = 'sin_separadores' | 'orden' | 'separador_repetido' | 'sin_reactivos' | 'sin_claves' | 'claves_inesperadas'
export function causaFormatoAnexo(generado: string, plan: PlanAnexo): CausaFormatoAnexo | null {
  const marcas = Object.entries(SEPARADORES_ANEXO).map(([k, v]) => ({ k, i: generado.indexOf(v), v })).filter((m) => m.i >= 0).sort((a, b) => a.i - b.i)
  if (!marcas.length) return 'sin_separadores'
  if (marcas.some((m) => generado.indexOf(m.v, m.i + 1) >= 0)) return 'separador_repetido'
  if (marcas[0].k !== 'reactivos') return 'orden'
  const siguiente = marcas[1]?.i ?? generado.length
  if (!generado.slice(marcas[0].i + marcas[0].v.length, siguiente).trim()) return 'sin_reactivos'
  const conClaves = marcas.some((m) => m.k === 'claves')
  if (plan.modo === 'agrupada' && !conClaves) return 'sin_claves'
  if (plan.modo !== 'agrupada' && conClaves) return 'claves_inesperadas'
  return null
}

// ---------- Contenido del docente como fuente de verdad ----------
// Reactivos completos que el docente escribió en su MENSAJE (enunciado,
// opciones y, si la da, su respuesta), leídos con el lector estructural
// compartido; nunca a partir de lo que reprodujo un generador. null si la
// extracción no es inequívoca (sin opciones consecutivas desde «a», con texto
// ajeno pegado a la última opción o con una respuesta que no es una opción).
// explicacion: la que escribió el docente («Explicación:» o «Justificación:»
// tras la respuesta, hasta el fin de su renglón), o null si no dio ninguna.
// explicacionAmbigua: su límite con las instrucciones posteriores no es
// inequívoco (no se aplica ni se afirma que se conservó).
export type ReactivoDelDocente = { enunciado: string; opciones: [string, string][]; clave: string | null; explicacion: string | null; explicacionAmbigua?: boolean }

// Límite de la explicación del docente dentro de su mensaje. El chat envía
// UN renglón (los saltos de línea pegados llegan como espacios), así que el
// límite sale de la ESTRUCTURA: termina donde empieza la primera oración que
// es una instrucción operativa sobre el documento — un verbo de las
// operaciones del alcance de edición (conservar, agregar, actualizar,
// corregir, eliminar, mover, sustituir, reformular, ampliar, resumir) o de
// producción (incluir, generar, crear, entregar, descargar) en imperativo,
// con un objeto del documento (preguntas, reactivos, puntaje, escala,
// calificación, explicaciones, opciones, clave, documento, examen, archivo).
// El doble espacio solo es una señal auxiliar: nunca corta por sí mismo.
// Ambigua: esa instrucción aparece dentro de una oración de la explicación
// («…son 12, y actualiza el puntaje»).
const VERBO_OPERATIVO = String.raw`(?:conserva|conservalas|conservalos|manten|mantenga|mantengan|respeta|agrega|anade|incluye|actualiza|corrige|elimina|quita|mueve|sustituye|reemplaza|cambia|ajusta|reformula|amplia|resume|renumera|ordena|genera|crea|elabora|haz|entrega|descarga|exporta|no\s+(?:modifiques|cambies|corrijas|toques|alteres|elimines))`
const OBJETO_DOCUMENTO = String.raw`(?:preguntas?|reactivos?|puntajes?|puntos|escalas?|calificacion(?:es)?|explicaciones|opciones|claves?|documento|examen|cuestionario|actividad|archivo|pdf|word|seccion(?:es)?|numeracion|formato|total|anteriores|demas|resto)`
export function delimitarExplicacion(resto: string): { texto: string | null; ambigua: boolean } {
  const plano = (t: string) => t.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase()
  const n = plano(resto)
  const instruccion = new RegExp(String.raw`^\s*(?:y\s+|tambien\s+|ademas\s+|por\s+favor\s+)?${VERBO_OPERATIVO}\b[^.!?;]*\b${OBJETO_DOCUMENTO}\b`)
  // Inicios de oración: el comienzo y después de «.», «!», «?» o «;».
  const inicios = [0, ...[...n.matchAll(/[.!?;]\s+/g)].map((m) => m.index! + m[0].length)]
  const corte = inicios.find((i) => instruccion.test(n.slice(i)))
  const texto = (corte === undefined ? resto : resto.slice(0, corte)).trim()
  // Instrucción incrustada en una oración de la explicación.
  const incrustada = new RegExp(String.raw`[,:]\s*(?:y\s+)?${VERBO_OPERATIVO}\b[^.!?;]*\b${OBJETO_DOCUMENTO}\b`).test(plano(texto))
  if (incrustada) return { texto: null, ambigua: true }
  return { texto: texto || null, ambigua: false }
}
// Renglones del mensaje con sus ZONAS estructurales separadas: los rótulos
// (respuesta, clave, solución, explicación) abren su propio renglón ANTES de
// interpretar opciones; dentro de un renglón sin rótulo, una opción («a)»,
// «(a)») solo empieza en secuencia ascendente (a, b, c…), así que la letra de
// una respuesta («Respuesta correcta: a)») nunca se confunde con una opción.
// Igual para texto continuo y multilínea.
const ROTULO_RESPUESTA = String.raw`(?:respuesta(?:\s+correcta)?|clave|soluci[oó]n)\s*:`
const ROTULO_EXPLICACION = String.raw`(?:explicaci[oó]n|justificaci[oó]n)\s*:`
function renglonesDelMensaje(mensaje: string): string[] {
  const t = mensaje.replace(/\r/g, '').replace(new RegExp(String.raw`[ \t]*(${ROTULO_RESPUESTA}|${ROTULO_EXPLICACION})`, 'gi'), '\n$1')
  const salida: string[] = []
  let esperada = 'a'
  const pendientes = t.split('\n')
  while (pendientes.length) {
    const linea = pendientes.shift()!
    // Respuesta rotulada seguida de OTRA pregunta en el mismo renglón (texto
    // continuo): la respuesta termina en su letra y lo demás se vuelve a leer.
    const resp = linea.trim().match(new RegExp(String.raw`^(${ROTULO_RESPUESTA}\s*(?:es\s+)?(?:(?:la|el)\s+)?(?:(?:inciso|opci[oó]n|letra)\s+)?\(?[a-h]\)?[.,;]?)\s+(.*)$`, 'i'))
    if (resp && /^(?:¿|\(?[aA]\)\s)|\s\(?[aA]\)\s/.test(resp[2]) && /¿/.test(resp[2])) { salida.push(resp[1].trim()); esperada = 'a'; pendientes.unshift(resp[2]); continue }
    if (new RegExp(`^\\s*(?:${ROTULO_RESPUESTA}|${ROTULO_EXPLICACION})`, 'i').test(linea)) { salida.push(linea.trim()); esperada = 'a'; continue }
    let resto = linea
    let corte: number | null = null
    const partes: string[] = []
    for (const m of linea.matchAll(/(^|\s)\(?([a-hA-H])\)\s+/g)) {
      const letra = m[2].toLowerCase()
      if (letra !== esperada && letra !== 'a') continue
      const pos = m.index! + m[1].length
      if (corte === null) partes.push(linea.slice(0, pos)); else partes.push(linea.slice(corte, pos))
      corte = pos
      esperada = String.fromCharCode(letra.charCodeAt(0) + 1)
    }
    if (corte !== null) { partes.push(linea.slice(corte)); resto = '' }
    for (const x of corte !== null ? partes : [resto]) if (x.trim() || corte === null) salida.push(x.trim())
    // Un renglón que no es opción ni está vacío termina la secuencia de opciones.
    if (corte === null && linea.trim()) esperada = 'a'
  }
  return salida
}
// Letra de una respuesta rotulada: «a)», «a.», «(a)», «a», «inciso a», «la a», «letra a».
const LETRA_RESPUESTA = new RegExp(String.raw`^${ROTULO_RESPUESTA}\s*(?:es\s+)?(?:(?:la|el)\s+)?(?:(?:inciso|opci[oó]n|letra)\s+)?\(?([a-h])\)?(?=$|[\s.,;:)])`, 'i')
export function reactivosDelMensaje(mensaje: string): ReactivoDelDocente[] | null {
  const lineas = renglonesDelMensaje(mensaje)
  const siguiente = (k: number) => { let x = k; while (x < lineas.length && !lineas[x].trim()) x++; return x }
  const salida: ReactivoDelDocente[] = []
  for (let i = 0; i < lineas.length; i++) {
    if (!/^\(?[aA]\)\s/.test(lineas[i])) continue
    // Enunciado: la pregunta al final del renglón no vacío anterior (desde su «¿» o tras «:»).
    let ip = i - 1
    while (ip >= 0 && !lineas[ip].trim()) ip--
    const previo = lineas[ip] ?? ''
    const desde = previo.lastIndexOf('¿') >= 0 ? previo.lastIndexOf('¿') : previo.lastIndexOf(':') + 1
    const enunciado = previo.slice(desde).trim()
    if (enunciado.length < 3) return null
    const opciones: [string, string][] = []
    let j = i
    for (; j < lineas.length; j = siguiente(j + 1)) {
      const m = lineas[j]?.match(/^\(?([a-hA-H])\)\s+(.+)$/)
      if (!m || m[1].toLowerCase() !== String.fromCharCode(97 + opciones.length)) break
      opciones.push([m[1].toLowerCase(), m[2].trim()])
    }
    if (opciones.length < 2) return null
    j = siguiente(j)
    const r = (lineas[j] ?? '').match(LETRA_RESPUESTA)
    const clave = r ? r[1].toLowerCase() : null
    // La última opción no puede llevar pegadas otras instrucciones («d) 1910. Incluye…»).
    const ultima = opciones[opciones.length - 1]
    if (!r && /[.;]\s+\S/.test(ultima[1])) return null
    ultima[1] = ultima[1].replace(/[.;]\s*$/, '').trim()
    if (clave && !opciones.some(([l]) => l === clave)) return null
    // Explicación: su rótulo y los renglones que siguen, hasta un renglón en
    // blanco u otro rótulo; el límite con las instrucciones lo decide delimitarExplicacion.
    const je = r ? siguiente(j + 1) : j
    const e = (lineas[je] ?? '').match(new RegExp(`^${ROTULO_EXPLICACION}\\s*(\\S[\\s\\S]*)$`, 'i'))
    let fin = je
    let cuerpo = e ? e[1] : ''
    if (e) for (let k = je + 1; k < lineas.length && lineas[k].trim() && !new RegExp(`^(?:${ROTULO_RESPUESTA}|${ROTULO_EXPLICACION})`, 'i').test(lineas[k]) && !/^\(?[a-hA-H]\)\s/.test(lineas[k]); k++) { cuerpo += `\n${lineas[k]}`; fin = k }
    const delimitada = e ? delimitarExplicacion(cuerpo) : null
    const explicacion = delimitada?.texto ?? null
    // Validación con el lector estructural compartido.
    const bloque = `1. ${enunciado}\n${opciones.map(([l, x]) => `${l}) ${x}`).join('\n')}`
    const leido = reactivosDe(bloque)
    if (leido.length !== 1 || leido[0].opciones.size !== opciones.length) return null
    salida.push({ enunciado, opciones, clave, explicacion, ...(delimitada?.ambigua ? { explicacionAmbigua: true } : {}) })
    i = e ? fin : r ? j : j - 1
  }
  return salida.length ? salida : null
}

// Formato real del documento para escribir un reactivo del docente: rótulo
// del número, separación entre enunciado y opciones y forma de las letras,
// tomados de su primer reactivo (solo adaptación estructural).
export function componerReactivoDelDocente(documento: string, numero: number, r: ReactivoDelDocente): string | null {
  const primero = reactivosDe(documento)[0]
  const zona = primero ? zonasDeReactivos(documento).find((z) => z.numero === primero.numero) : undefined
  const o1 = primero?.apariciones?.[0]
  if (!primero || !zona || !o1) return null
  const renglon = documento.slice(primero.inicio, documento.indexOf('\n', primero.inicio))
  const prefijo = renglon.slice(0, renglon.indexOf(primero.enunciado.split('\n')[0].trim().slice(0, 12)))
  if (!prefijo || !prefijo.includes(String(primero.numero))) return null
  const entre = documento.slice(documento.indexOf('\n', primero.inicio), o1.inicio).replace(/[^\n]/g, '') || '\n'
  const lineaOpcion = documento.slice(o1.inicio, o1.fin)
  const formaLetra = lineaOpcion.slice(0, lineaOpcion.indexOf(o1.texto))
  if (!formaLetra.includes(o1.letra)) return null
  const letra = (l: string) => formaLetra.replace(o1.letra, o1.letra === o1.letra.toUpperCase() ? l.toUpperCase() : l)
  return `${prefijo.replace(String(primero.numero), String(numero))}${r.enunciado}${entre}${r.opciones.map(([l, x]) => `${letra(l)}${x}`).join('\n')}`
}

// Renglón de una clave con el formato real de la primera clave agrupada del
// documento («Pregunta 7 — Respuesta correcta: a) 1810», «7. Respuesta: a»).
export function lineaDeClaveConFormato(documento: string, numero: number, letra: string, textoOpcion: string): string | null {
  const primero = reactivosDe(documento)[0]
  const k = primero?.claves.find((c) => c.seccion === 'clave' && c.letra)
  if (!primero || !k) return null
  const finRenglon = documento.indexOf('\n', k.inicio)
  const plantilla = documento.slice(k.inicio, finRenglon < 0 ? documento.length : finRenglon).trimEnd()
  const textoPlantilla = primero.opciones.get(k.letra!)?.texto.trim() ?? ''
  const posLetra = plantilla.search(new RegExp(`(?<=[\\s(*:—–-])${k.letra}(?=\\s*[).:—–-]|\\s*$)`))
  if (posLetra < 0 || !new RegExp(`\\b${primero.numero}\\b`).test(plantilla.slice(0, posLetra))) return null
  const conTexto = !!textoPlantilla && plantilla.slice(posLetra).includes(textoPlantilla)
  const resto = plantilla.slice(posLetra + 1)
  return plantilla.slice(0, posLetra).replace(new RegExp(`\\b${primero.numero}\\b`), String(numero)) + letra + (conTexto ? resto.replace(textoPlantilla, textoOpcion) : resto)
}

// ---------- Modificaciones EXPLÍCITAS del docente sobre fragmentos ----------
// La autoridad del docente no se limita a reactivos completos: «corrige la
// opción c) de la pregunta 8 para que sea 15», «cambia 12 por 15», «que la
// respuesta correcta sea b», «la explicación diga: …», «cambia «evaporación»
// por «vaporización»». Se lee la ORACIÓN que pide modificar (verbo afirmativo;
// «sin corregir…» o «no cambies…» no cuentan), su valor NUEVO (respaldado por
// el mensaje: entre comillas, tras «sea / diga / quede / por / con / :»), su
// valor ANTERIOR si lo da («en lugar de», «en vez de», «cambia X por…») y su
// destino estructural (reactivo, opción, clave, enunciado, explicación o un
// fragmento único del documento), resuelto con el lector compartido.
// null: no hay valores explícitos (corrección abierta: decide la IA, como
// siempre). ambigua: hay un valor explícito pero su destino o su valor no son
// inequívocos (se pide la aclaración indispensable). Nivel0 solo corrobora el
// destino (objetivo); nunca aporta el valor.
const SIN_ACENTO = (t: string) => t.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase()
const escaparRe = (t: string) => t.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
const sinComillas = (t: string) => t.trim().replace(/^[«"“'‘]\s*/, '').replace(/\s*[»"”'’]$/, '').trim()
// Ocurrencias de un literal con límites de palabra o cifra.
const ocurrencias = (texto: string, literal: string, desde = 0, hasta = texto.length): number[] => {
  const re = new RegExp(`(?<![\\p{L}\\d])${escaparRe(literal)}(?![\\p{L}\\d]|[.,]\\d)`, 'gu')
  const t = texto.slice(desde, hasta)
  return [...t.matchAll(re)].map((m) => desde + m.index!)
}
// verificar: valores EXPLÍCITOS cuyo destino es descriptivo («cambia el título
// por «Práctica»»): los resuelve la generación existente y el servidor comprueba
// que el valor quedó en el resultado.
// exacto: el docente pidió un texto exacto (entre comillas o «exactamente»,
// «tal cual», «textualmente»): se verifica sin normalizar su escritura.
export type ValorPorVerificar = { valor: string; exacto: boolean }
export type LecturaModificaciones = { modificaciones: ModificacionDocente[]; verificar: ValorPorVerificar[] } | { ambigua: string } | null
export function modificacionesDelMensaje(mensaje: string, documento: string, objetivo: { reactivo?: number | null } = {}): LecturaModificaciones {
  const oraciones = mensaje.replace(/\r/g, '').split(/(?<=[.!?;])\s+(?=[A-ZÁÉÍÓÚÑ¿¡«"“])|\n+/).map((x) => x.trim()).filter(Boolean)
  const VERBO = /(?<!\b(?:sin|no)\s+)\b(?:corrig\w*|corrij\w*|cambi\w*|sustitu\w*|reemplaz\w*|modific\w*|haz\s+que)\b/i
  const salida: ModificacionDocente[] = []
  const verificar: ValorPorVerificar[] = []
  const reactivos = reactivosDe(documento)
  const mapa = mapaDelDocumento(documento)
  const encabezadoDoc = encabezadoDeMaterial(documento)
  for (const o of oraciones) {
    const n = SIN_ACENTO(o)
    // Título del material: «cambia el título por…», «titula el examen «…»», «ponle de título «…»».
    const pideTitulo = !!encabezadoDoc && /\b(?:titulo|titul(?:alo|ala|ado|ada|ar)|nombre del (?:examen|cuestionario|actividad|documento|material))\b/.test(n)
    if (!VERBO.test(o) && !(pideTitulo && /\b(?:titul\w*|pon(?:le|er)?)\b/.test(n))) continue
    // El puntaje y la escala tienen su propia lectura canónica (solicitudDePuntaje).
    if (/\b(?:puntaje|puntos|calificacion|escala)\b/.test(n)) continue
    // Valor nuevo y anterior.
    let nuevo: string | null = null, anterior: string | null = null, cuerpo = o
    const porX = o.match(/\b(?:cambi\w*|sustitu\w*|reemplaz\w*)\s+(.+?)\s+(?:por|con)\s+(.+?)\s*[.;]?\s*$/i) ?? o.match(/\b(?:cambi\w*)\s+(.+?)\s+a\s+(.+?)\s*[.;]?\s*$/i)
    const seaX = o.match(/\b(?:sea|diga|quede(?:\s+como|\s+en)?)\s*:?\s+(.+?)(?:\s+(?:en\s+lugar\s+de|en\s+vez\s+de|y\s+no)\s+(.+?))?\s*[.;]?\s*$/i)
    const dosPuntos = o.match(/\b(?:explicaci[oó]n|justificaci[oó]n|enunciado)\b[^:]*:\s*(.+?)\s*$/i)
    if (seaX) { nuevo = seaX[1]; anterior = seaX[2] ?? null; cuerpo = o.slice(0, seaX.index) }
    else if (porX) { nuevo = porX[2]; anterior = porX[1]; cuerpo = porX[1] }
    else if (dosPuntos && VERBO.test(o.slice(0, dosPuntos.index))) { nuevo = dosPuntos[1]; cuerpo = o.slice(0, dosPuntos.index! + dosPuntos[0].indexOf(':')) }
    if (!nuevo && pideTitulo) nuevo = o.match(/[«"“][^»"”]+[»"”]/)?.[0] ?? null
    if (!nuevo) continue
    // Valor entre comillas: termina en su comilla de cierre; lo que sigue («en
    // todas las opciones de la pregunta 8») describe el alcance, no el valor.
    const citado = nuevo.trim().match(/^[«"“]([^»"”]*)[»"”]\s*(.*)$/)
    let alcanceTras = ''
    if (citado) { nuevo = `«${citado[1]}»`; alcanceTras = citado[2] }
    // Título: el valor pedido (entre comillas o tras el marcador) se escribe tal
    // cual en el encabezado, conservando el tipo canónico («📝 EXAMEN · …»).
    if (pideTitulo && encabezadoDoc) {
      const citadoEnOracion = o.match(/[«"“]([^»"”]+)[»"”]/)?.[1]
      const titulo = (citado ? citado[1] : citadoEnOracion ?? sinComillas(nuevo.replace(/[.;]\s*$/, ''))).trim()
      if (!titulo || titulo.length > 160) return { ambigua: 'titulo' }
      salida.push({ unidad: unidadQueContiene(mapa, encabezadoDoc.inicio, encabezadoDoc.fin), reactivo: null, aspecto: 'texto', parche: { inicio: encabezadoDoc.inicio, fin: encabezadoDoc.fin, texto: renglonDeEncabezado(encabezadoDoc, titulo) }, destino: 'titulo' })
      continue
    }
    // Paráfrasis («que diga que…», «sea más claro»): interpretación semántica → flujo abierto.
    const entreComillas = /^[«"“]/.test(nuevo.trim())
    if (!entreComillas && /^(?:que|m[aá]s|menos|mejor|correct[oa])\b/i.test(nuevo.trim())) continue
    // Valor EXPLÍCITO: entre comillas, una cifra u operación, una letra o una o
    // dos palabras; un valor descriptivo («una sobre fracciones») es una
    // petición abierta (decide la generación, como siempre).
    const crudo = sinComillas(nuevo.replace(/[.;]\s*$/, ''))
    const explicito = entreComillas || /^[\d\s.,/×x*+\-−=÷()]+$/.test(crudo) || /^\(?[a-hA-H]\)?$/.test(crudo) || (!/^(?:una?|otr[oa]s?|algun[oa]?)\b/i.test(crudo) && crudo.split(/\s+/).length <= 2)
    if (!explicito) continue
    nuevo = crudo
    const exacto = entreComillas || marcaLiteral(o)
    // «la b», «el 15»: el artículo no es parte de un valor de una sola palabra.
    if (!entreComillas) nuevo = nuevo.replace(/^(?:la|el|los|las|un|una)\s+(?=\S+$)/i, '')
    // Destino: reactivo, opción y aspecto dichos en la PARTE descriptiva de la oración.
    const nc = SIN_ACENTO(`${cuerpo} ${alcanceTras}`)
    const numero = Number(nc.match(/\b(?:pregunta|reactivo|ejercicio|problema)\s+(?:numero\s+)?(\d+)\b/)?.[1] ?? n.match(/\b(?:pregunta|reactivo|ejercicio|problema)\s+(?:numero\s+)?(\d+)\b/)?.[1] ?? NaN)
    const mencionOpcion = nc.match(/\b(?:opcion|inciso)\s+\(?([a-z])\)?(?![\p{L}])/u)
    const letra = mencionOpcion?.[1] ?? null
    if (mencionOpcion && !/^[a-h]$/.test(mencionOpcion[1])) return { ambigua: 'opcion_inexistente' }
    const aspecto: ModificacionDocente['aspecto'] = /\b(?:respuesta\s+correcta|clave)\b/.test(nc) ? 'clave' : letra ? 'opciones' : /\b(?:explicacion|justificacion)\b/.test(nc) ? 'explicacion' : /\benunciado\b/.test(nc) ? 'enunciado' : 'texto'
    // Anterior literal: lo que queda al quitar los descriptores del destino.
    let anteriorLiteral = false
    if (anterior !== null) {
      anteriorLiteral = /^[«"“]/.test(anterior.trim()) || /^[\d\s.,/×x*+\-−=÷()]+$/.test(anterior.trim())
      const literal = /^[«"“]/.test(anterior.trim()) ? sinComillas(anterior) : anterior
        .replace(/\s*(?:(?:de|en|del)\s+(?:la\s+|el\s+)?)?(?:pregunta|reactivo|ejercicio|problema)\s+(?:n[uú]mero\s+)?\d+\s*$/i, '')
        .replace(/^(?:(?:la|el|los|las)\s+)?(?:(?:opci[oó]n|inciso)\s+\(?[a-h]\)?|respuesta\s+correcta|clave|explicaci[oó]n|justificaci[oó]n|enunciado|palabra|cifra|n[uú]mero|frase|texto|valor)?\s*/i, '')
        .replace(/^(?:(?:de|en|del)\s+(?:la\s+|el\s+)?)?(?:pregunta|reactivo|ejercicio|problema)\s+(?:n[uú]mero\s+)?\d+\s*/i, '').trim()
      anterior = literal ? sinComillas(literal) : null
    }
    if (!nuevo || nuevo.length > 600) return { ambigua: 'valor' }
    const k = Number.isInteger(numero) ? numero : objetivo.reactivo ?? null
    const r = k !== null ? reactivos.find((x) => x.numero === k) : undefined
    if (k !== null && !r) return { ambigua: 'reactivo_inexistente' }
    // «La pregunta 3» con una pregunta 3 en más de una sección: ambiguo (nunca se elige una).
    if (k !== null && !numeroUnicoEnDocumento(reactivos, k)) return { ambigua: 'reactivo_ambiguo' }
    const destino = (d: string) => (r ? `r${r.numero}.${d}` : d)
    // (Un valor igual al vigente también se registra: queda PROTEGIDO de
    // cualquier reparación automática.)
    const empuje = (aspectoFinal: ModificacionDocente['aspecto'], inicio: number, fin: number, texto: string, d: string) => {
      salida.push({ unidad: r ? `R${r.numero}` : unidadQueContiene(mapa, inicio, fin), reactivo: r?.numero ?? null, aspecto: aspectoFinal, parche: { inicio, fin, texto }, destino: destino(d) })
    }
    if (aspecto === 'opciones' && r) {
      const ap = r.apariciones?.find((x) => x.letra === letra)
      if (!ap) return { ambigua: 'opcion_inexistente' }
      const ini = documento.indexOf(ap.texto, ap.inicio)
      if (ini < 0 || ini > ap.fin) return { ambigua: 'opcion' }
      if (anterior !== null && SIN_ACENTO(anterior) !== SIN_ACENTO(ap.texto.trim())) {
        const dentro = ocurrencias(documento, anterior, ini, ini + ap.texto.length)
        if (dentro.length !== 1) return { ambigua: 'valor_anterior' }
        empuje('opciones', dentro[0], dentro[0] + anterior.length, nuevo, `opcion.${letra}`)
      } else empuje('opciones', ini, ini + ap.texto.trimEnd().length, nuevo, `opcion.${letra}`)
      continue
    }
    if (aspecto === 'clave' && r) {
      const l = nuevo.match(/^\(?([a-hA-H])\)?(?:\s|$|[.)])/)?.[1]?.toLowerCase() ?? (nuevo.length === 1 ? nuevo.toLowerCase() : null)
      if (!l || !r.opciones.has(l)) return { ambigua: 'clave' }
      const claves = r.claves.filter((c) => c.letra)
      if (!claves.length) return { ambigua: 'clave' }
      for (const c of claves) {
        const renglon = documento.slice(c.inicio, c.fin)
        const pos = renglon.search(new RegExp(`(?<=[\\s(*:—–-]|^)${c.letra}(?=\\s*[).:—–-]|\\s*$)`))
        if (pos < 0) return { ambigua: 'clave' }
        const textoViejo = r.opciones.get(c.letra!)?.texto.trim() ?? ''
        const resto = renglon.slice(pos + 1)
        const linea = renglon.slice(0, pos) + l + (textoViejo && resto.includes(textoViejo) ? resto.replace(textoViejo, r.opciones.get(l)!.texto.trim()) : resto)
        empuje('clave', c.inicio, c.fin, linea, 'clave')
      }
      continue
    }
    if (aspecto === 'explicacion' && r) {
      const rango = rangoDeExplicacion(documento, r.numero)
      if (!rango || !rango.texto.trim()) return { ambigua: 'explicacion' }
      if (anterior !== null) {
        const dentro = ocurrencias(documento, anterior, rango.inicio, rango.fin)
        if (dentro.length !== 1) return { ambigua: 'valor_anterior' }
        empuje('explicacion', dentro[0], dentro[0] + anterior.length, nuevo, 'explicacion')
      } else empuje('explicacion', rango.inicio + rango.rotulo.length, rango.fin, nuevo, 'explicacion')
      continue
    }
    if (aspecto === 'enunciado' && r) {
      const fin = Math.min(...[...r.opciones.values()].map((x) => x.inicio), r.fin)
      if (anterior !== null) {
        const dentro = ocurrencias(documento, anterior, r.inicio, fin)
        if (dentro.length !== 1) return { ambigua: 'valor_anterior' }
        empuje('enunciado', dentro[0], dentro[0] + anterior.length, nuevo, 'enunciado')
      } else if (entreComillas) {
        const ini = documento.indexOf(r.enunciado.split('\n')[0].trim(), r.inicio)
        if (ini < 0) return { ambigua: 'enunciado' }
        empuje('enunciado', ini, ini + r.enunciado.trim().length, nuevo, 'enunciado')
      } else return { ambigua: 'enunciado' }
      continue
    }
    // Fragmento (palabra, cifra o frase). Sin anterior literal, el destino es
    // DESCRIPTIVO («el título», «la pregunta 7»): lo resuelve la generación
    // existente y se verifica el valor.
    if (anterior === null) { verificar.push({ valor: nuevo, exacto }); continue }
    // Alcance: el reactivo dicho o todos; nunca los metadatos del encabezado
    // ni la sección de puntaje (tiene su propia lectura canónica). La oración
    // puede acotarlo a enunciados, opciones, respuestas o explicaciones.
    const zonasReactivos = zonasDeReactivos(documento)
    const puntaje = seccionDePuntaje(documento)
    const encabezado = (pos: number) => { const ini = documento.lastIndexOf('\n', pos - 1) + 1; return ini === 0 || /^\s*(?:fase|campo formativo|tema|grado|grupo|fecha|nombre|escuela|docente|asignatura|materia|ciclo escolar)\s*:/i.test(documento.slice(ini, ini + 40)) }
    const aspectoEn = (pos: number): { numero: number | null; aspecto: ModificacionDocente['aspecto'] } => {
      const z = zonasReactivos.find((x) => pos >= x.inicio && pos < x.fin)
      const rz = z ? reactivos.find((x) => x.numero === z.numero) : undefined
      if (!rz) return { numero: null, aspecto: 'texto' }
      const enOpcion = rz.apariciones?.find((x) => pos >= x.inicio && pos < x.fin)
      const enClave = rz.claves.find((c) => pos >= c.inicio && pos < c.fin)
      const enEnunciado = pos >= rz.inicio && pos < Math.min(...[...rz.opciones.values()].map((x) => x.inicio), rz.fin)
      return { numero: rz.numero, aspecto: enOpcion ? 'opciones' : enClave ? 'clave' : enEnunciado ? 'enunciado' : 'explicacion' }
    }
    const acotados = [/\b(?:enunciados|preguntas)\b/.test(nc) && !Number.isInteger(numero) ? 'enunciado' : null, /\bopciones\b/.test(nc) ? 'opciones' : null, /\bexplicaciones\b/.test(nc) ? 'explicacion' : null, /\b(?:claves|respuestas)\b/.test(nc) ? 'clave' : null].filter((x): x is Aspecto => !!x)
    const zonas = r ? zonasReactivos.filter((z) => z.numero === r.numero) : [{ inicio: 0, fin: documento.length }]
    const todas = zonas.flatMap((z) => ocurrencias(documento, anterior!, z.inicio, z.fin)).filter((pos) => !encabezado(pos) && !(puntaje && pos >= puntaje.inicio && pos < puntaje.fin)).filter((pos) => !acotados.length || acotados.includes(aspectoEn(pos).aspecto as Aspecto))
    if (!todas.length && !anteriorLiteral) { verificar.push({ valor: nuevo, exacto }); continue }
    // Varias apariciones: solo si el docente pidió expresamente todas.
    const pidioTodas = /\b(?:todas\s+las\s+(?:veces|apariciones)|cada\s+vez\s+que\s+aparezca|en\s+todo\s+el\s+(?:examen|documento|cuestionario|material|texto)|en\s+todas\s+(?:las\s+)?(?:preguntas|opciones|explicaciones|respuestas|partes)|en\s+todos\s+los\s+(?:enunciados|reactivos))\b/.test(n)
    if (!todas.length) return { ambigua: 'valor_no_encontrado' }
    if (todas.length > 1 && !pidioTodas) return { ambigua: 'valor_repetido' }
    for (const pos of todas) {
      const { numero: kz, aspecto: az } = aspectoEn(pos)
      salida.push({ unidad: kz !== null ? `R${kz}` : unidadQueContiene(mapa, pos, pos + anterior.length), reactivo: kz, aspecto: az, parche: { inicio: pos, fin: pos + anterior.length, texto: nuevo }, destino: kz !== null ? `r${kz}.${az}` : 'texto' })
    }
  }
  // Dependencia directa: si cambió el texto de la opción CORRECTA y su renglón de
  // clave lo cita («Respuesta correcta: a) 12»), ese texto citado sigue a la
  // opción (misma letra; el resto de la clave intacto).
  for (const k of [...new Set(salida.filter((x) => x.aspecto === 'opciones' && x.reactivo !== null).map((x) => x.reactivo!))]) {
    const r = reactivos.find((x) => x.numero === k)
    const letraClave = r?.claves.find((c) => c.letra)?.letra
    const ap = letraClave ? r?.apariciones?.find((x) => x.letra === letraClave) : undefined
    if (!r || !ap) continue
    const ini = documento.indexOf(ap.texto, ap.inicio), viejo = ap.texto.trim()
    const dentro = salida.filter((x) => x.reactivo === k && x.parche.inicio >= ini && x.parche.fin <= ini + viejo.length).sort((a, b) => b.parche.inicio - a.parche.inicio)
    if (ini < 0 || !dentro.length) continue
    const nuevo = dentro.reduce((t, x) => t.slice(0, x.parche.inicio - ini) + x.parche.texto + t.slice(x.parche.fin - ini), viejo)
    for (const c of r.claves.filter((y) => y.letra === letraClave)) {
      if (salida.some((x) => x.parche.inicio < c.fin && x.parche.fin > c.inicio)) continue
      const pos = documento.slice(c.inicio, c.fin).indexOf(viejo)
      if (pos >= 0) salida.push({ unidad: `R${k}`, reactivo: k, aspecto: 'clave', parche: { inicio: c.inicio + pos, fin: c.inicio + pos + viejo.length, texto: nuevo }, destino: `r${k}.clave.dependiente` })
    }
  }
  return salida.length || verificar.length ? { modificaciones: salida, verificar } : null
}
// ---------- Modificaciones desde el alcance de Nivel0 (interpretación semántica) ----------
// Nivel0 separa la petición en operaciones y copia sus valores (opción, valor
// anterior y nuevo). El servidor NO los acepta a ciegas: cada valor debe estar
// LITERALMENTE en una oración del mensaje que se refiere a ese mismo reactivo
// (y a esa opción, si la hay). Validada, la operación se escribe en su forma
// canónica y la resuelve el MISMO resolvedor estructural del lector (no hay un
// segundo intérprete). Resultado: modificaciones resueltas; contradiccion si
// el valor anterior no coincide con el documento (aclaración real); null si
// Nivel0 no aportó valores respaldados (actúa el lector de respaldo).
export type LecturaNivel0 = { modificaciones: ModificacionDocente[]; unidades: Set<string> } | { contradiccion: string } | null
export function modificacionesDeNivel0(mensaje: string, documento: string, cambios: { operacion: string; objetivo: string[]; aspecto?: string | null; aspectos?: string[] | null; opcion?: string | null; valor_anterior?: string | null; valor_nuevo?: string | null }[]): LecturaNivel0 {
  const oraciones = mensaje.replace(/\r/g, '').split(/(?<=[.!?;])\s+|\n+/).filter((x) => x.trim())
  const plano = (t: string) => SIN_ACENTO(t).replace(/[«»"“”]/g, '').replace(/\s+/g, ' ').trim()
  const contiene = (o: string, v: string) => ` ${plano(o)} `.includes(` ${plano(v)} `) || new RegExp(`(?<![\\p{L}\\d])${escaparRe(plano(v))}(?![\\p{L}\\d])`, 'u').test(plano(o))
  const salida: ModificacionDocente[] = []
  const unidades = new Set<string>()
  for (const c of cambios) {
    if (!c.valor_nuevo || c.objetivo.length !== 1) continue
    const k = Number(c.objetivo[0].match(/^R(\d+)(?:\.clave)?$/)?.[1])
    if (!Number.isInteger(k)) continue
    const aspecto = c.aspecto ?? (c.aspectos?.length === 1 ? c.aspectos[0] : c.opcion ? 'opciones' : null)
    // Respaldo en el mensaje: una oración con el valor nuevo (y el anterior) que
    // nombra ese reactivo (o ninguno) y esa opción.
    const nombraOtro = (o: string) => [...plano(o).matchAll(/\b(?:pregunta|reactivo|ejercicio|problema)\s+(?:numero\s+)?(\d+)\b/g)].some((m) => Number(m[1]) !== k)
    const nombraEste = (o: string) => new RegExp(`\\b(?:pregunta|reactivo|ejercicio|problema)\\s+(?:numero\\s+)?${k}\\b`).test(plano(o))
    const nombraOpcion = (o: string) => !c.opcion || new RegExp(`(?:\\b(?:opcion|inciso|la)\\s+\\(?${c.opcion}\\)?(?![\\p{L}\\d])|(?:^|\\s)\\(?${c.opcion}\\))`, 'u').test(plano(o))
    const respaldo = oraciones.find((o) => contiene(o, c.valor_nuevo!) && (!c.valor_anterior || contiene(o, c.valor_anterior)) && (nombraEste(o) || !nombraOtro(o)) && nombraOpcion(o))
    if (!respaldo) continue
    const n = `«${c.valor_nuevo}»`, a = c.valor_anterior ? `«${c.valor_anterior}»` : null
    const canonica = aspecto === 'opciones' && c.opcion ? `Cambia la opción ${c.opcion}) de la pregunta ${k} para que sea ${n}${a ? ` en lugar de ${a}` : ''}.`
      : aspecto === 'clave' ? `Haz que la respuesta correcta de la pregunta ${k} sea ${n}.`
      : aspecto === 'explicacion' && !a ? `Cambia la explicación de la pregunta ${k} por ${n}.`
      : aspecto === 'enunciado' && !a ? `Cambia el enunciado de la pregunta ${k} por ${n}.`
      : a ? `En la pregunta ${k}, cambia ${a} por ${n}.` : null
    if (!canonica) continue
    const r = modificacionesDelMensaje(canonica, documento, { reactivo: k })
    if (r && 'ambigua' in r) return { contradiccion: r.ambigua }
    if (!r || !r.modificaciones.length) continue
    for (const x of r.modificaciones) { salida.push(x); unidades.add(x.unidad) }
  }
  return salida.length ? { modificaciones: salida, unidades } : null
}

// Lectura de respaldo ACOTADA por lo que Nivel0 ya decidió. El respaldo lee los
// valores explícitos del mensaje (Nivel0 los aporta cuando los copia), pero no
// sustituye sus decisiones estructurales:
//   - el formato de entrega que Nivel0 identificó (formato_documento_activo) es
//     una instrucción de entrega, nunca un valor del contenido;
//   - con el alcance de Nivel0 (sus cambios), la existencia del objetivo la decide
//     la resolución canónica (su mensaje preciso), no la ambigüedad del respaldo.
export function acotadaPorNivel0(lectura: LecturaModificaciones, nivel0: { cambios: unknown[]; formato?: string | null }): LecturaModificaciones {
  if (!lectura) return lectura
  if ('ambigua' in lectura) return nivel0.cambios.length && lectura.ambigua === 'reactivo_inexistente' ? null : lectura
  const formato = nivel0.formato ? SIN_ACENTO(nivel0.formato) : null
  if (!formato) return lectura
  const esEntrega = (t: string) => SIN_ACENTO(t).replace(/[«»"“”\s]/g, '') === formato
  const modificaciones = lectura.modificaciones.filter((m) => !esEntrega(m.parche.texto))
  const verificar = lectura.verificar.filter((v) => !esEntrega(v.valor))
  return modificaciones.length || verificar.length ? { modificaciones, verificar } : null
}

// ¿Un valor explícito quedó en el texto? (sin distinguir mayúsculas ni acentos)
// Exacto (texto literal pedido): sin ninguna normalización de su escritura.
export const contieneValor = (texto: string, v: ValorPorVerificar): boolean => (v.exacto ? texto.includes(v.valor.trim()) : SIN_ACENTO(texto).includes(SIN_ACENTO(v.valor.trim())))
// ¿Cada modificación del docente quedó en su destino del documento final?
// (opción por su letra, clave por su letra, lo demás por su texto en la unidad.)
export function modificacionesPresentes(final: string, mods: ModificacionDocente[]): boolean[] {
  const rs = reactivosDe(final)
  return mods.map((x) => {
    const r = x.reactivo !== null ? rs.find((y) => y.numero === x.reactivo) : undefined
    const opcion = x.destino.match(/\.opcion\.([a-h])$/)?.[1]
    if (opcion) return r?.opciones.get(opcion)?.texto.trim() === x.parche.texto.trim()
    if (x.destino === 'titulo') return encabezadoDeMaterial(final)?.titulo === encabezadoDeMaterial(x.parche.texto)?.titulo
    if (x.destino.endsWith('.clave')) { const l = x.parche.texto.match(/(?<=[\s(*:—–-]|^)([a-h])(?=\s*[).:—–-]|\s*$)/)?.[1]; return !!r && !!l && r.claves.some((c) => c.letra === l) }
    const zonas = r ? zonasDeReactivos(final).filter((z) => z.numero === r.numero) : [{ inicio: 0, fin: final.length }]
    return zonas.some((z) => final.slice(z.inicio, z.fin).includes(x.parche.texto.trim()))
  })
}
// Unidad más interna del mapa que contiene un rango (párrafo, sección o reactivo).
function unidadQueContiene(mapa: ReturnType<typeof mapaDelDocumento>, inicio: number, fin: number): string {
  const contienen = mapa.unidades.filter((u) => (u.zonas ?? [u]).some((z) => z.inicio <= inicio && fin <= z.fin))
  return contienen.sort((a, b) => (a.fin - a.inicio) - (b.fin - b.inicio))[0]?.id ?? 'documento'
}
// Párrafo de la explicación de un reactivo: tras el renglón de su clave hasta
// el siguiente reactivo, clave o línea en blanco; con su rótulo («Explicación:»).
export function rangoDeExplicacion(documento: string, numero: number): { inicio: number; fin: number; texto: string; rotulo: string } | null {
  const todos = reactivosDe(documento)
  const c = todos.find((x) => x.numero === numero)?.claves.find((x) => x.letra)
  if (!c) return null
  const finLinea = documento.indexOf('\n', c.inicio) < 0 ? documento.length : documento.indexOf('\n', c.inicio)
  const siguientes = todos.flatMap((x) => [x.inicio, ...x.claves.map((k) => k.inicio)]).filter((p) => p > finLinea)
  const parrafo = documento.indexOf('\n\n', finLinea)
  const fin = Math.min(...siguientes, parrafo < 0 ? documento.length : parrafo, documento.length)
  const inicio = finLinea + 1
  if (inicio >= fin) return null
  const texto = documento.slice(inicio, fin).replace(/\s+$/, '')
  const rotulo = texto.match(/^\s*((?:explicaci[oó]n|justificaci[oó]n)\s*:\s*)/i)?.[1] ?? ''
  return { inicio, fin: inicio + texto.length, texto, rotulo }
}

// ---------- Aplicación COMÚN del contenido del docente ----------
// Sobre el material de cualquier ruta (examen nuevo, reactivos del anexo con
// claves agrupadas o intercaladas, reactivos de una sustitución parcial), ya en
// el formato de destino: el enunciado, las opciones y la respuesta de cada
// reactivo indicado salen del MENSAJE del docente; de lo generado solo quedan
// el formato y lo que falte (explicaciones). destino: el número de cada
// reactivo del docente o 'buscar' (por su enunciado, solo si es inequívoco).
// incompatibles: reactivos cuyo contenido generado era OTRO (su explicación no
// se da por válida). Si algo no se puede aplicar con seguridad, ese reactivo
// no se toca (y no se afirma que se preservó).
const planoDocente = (t: string) => t.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/[^a-z0-9ñ]+/g, ' ').trim()
const palabras = (t: string) => new Set(planoDocente(t).split(' ').filter((x) => x.length > 2))
// sustituidos: aplicados cuyo texto generado era distinto del docente (una
// sustitución por su contenido, nunca una «reparación»).
export type AplicacionDelDocente = { texto: string; aplicados: number[]; incompatibles: number[]; sustituidos: number[]; sinAplicar: number }
export function aplicarContenidoDelDocente(material: string, docente: ReactivoDelDocente[], destino: number[] | 'buscar'): AplicacionDelDocente {
  const inicial = reactivosDe(material)
  // Destino de cada reactivo del docente.
  const numeros = docente.map((r, i) => {
    if (destino !== 'buscar') return destino[i] ?? null
    const p = palabras(r.enunciado)
    const parecidos = inicial.filter((g) => { const q = palabras(g.enunciado); const comunes = [...p].filter((x) => q.has(x)).length; return planoDocente(g.enunciado) === planoDocente(r.enunciado) || (p.size >= 2 && comunes / Math.max(p.size, q.size) >= 0.6) })
    return parecidos.length === 1 ? parecidos[0].numero : null
  })
  let texto = material
  const aplicados: number[] = [], incompatibles: number[] = [], sustituidos: number[] = []
  const orden = docente.map((r, i) => ({ r, n: numeros[i] })).filter((x): x is { r: ReactivoDelDocente; n: number } => x.n !== null && inicial.some((g) => g.numero === x.n)).sort((a, b) => b.n - a.n)
  for (const { r, n } of orden) {
    if (r.explicacionAmbigua) continue
    const g = reactivosDe(texto).find((x) => x.numero === n)
    const ultima = g?.apariciones?.length ? g.apariciones.reduce((a, b) => (b.fin > a.fin ? b : a)) : null
    if (!g || !ultima) continue
    const bloque = componerReactivoDelDocente(texto, n, r)
    if (!bloque) continue
    // Otro reactivo: cambia el enunciado o la respuesta (letra o texto de su
    // opción), que es lo que justifica la explicación generada; un distractor distinto no.
    const letraGenerada = g.claves.find((x) => x.letra)?.letra ?? null
    const respuesta = r.clave ?? letraGenerada
    const otro = planoDocente(g.enunciado) !== planoDocente(r.enunciado) || (!!r.clave && letraGenerada !== r.clave) || (!!respuesta && planoDocente(g.opciones.get(respuesta)?.texto ?? '') !== planoDocente(r.opciones.find(([l]) => l === respuesta)?.[1] ?? ''))
    let nuevo = texto.slice(0, g.inicio) + bloque + texto.slice(ultima.fin)
    // Respuesta: la del docente (en su renglón real, agrupado o intercalado).
    if (r.clave) {
      const h = reactivosDe(nuevo).find((x) => x.numero === n)
      const c = h?.claves.find((x) => x.letra)
      if (!h || !c) continue
      const renglon = nuevo.slice(c.inicio, c.fin)
      const textoViejo = g.opciones.get(c.letra!)?.texto.trim() ?? ''
      const pos = renglon.search(new RegExp(`(?<=[\\s(*:—–-]|^)${c.letra}(?=\\s*[).:—–-]|\\s*$)`))
      if (pos < 0) continue
      const resto = renglon.slice(pos + 1)
      const textoNuevo = r.opciones.find(([l]) => l === r.clave)![1]
      const linea = renglon.slice(0, pos) + r.clave + (textoViejo && resto.includes(textoViejo) ? resto.replace(textoViejo, textoNuevo) : resto)
      nuevo = nuevo.slice(0, c.inicio) + linea + nuevo.slice(c.fin)
    }
    // Explicación del docente: sustituye el párrafo que sigue al renglón de su
    // clave (o se escribe ahí si no había); sin clave donde ponerla, no se aplica.
    if (r.explicacion) {
      const todos = reactivosDe(nuevo)
      const c = todos.find((x) => x.numero === n)?.claves.find((x) => x.letra)
      if (!c) continue
      const finLinea = nuevo.indexOf('\n', c.inicio) < 0 ? nuevo.length : nuevo.indexOf('\n', c.inicio)
      const siguientes = todos.flatMap((x) => [x.inicio, ...x.claves.map((k) => k.inicio)]).filter((p) => p > finLinea)
      const parrafo = nuevo.indexOf('\n\n', finLinea)
      const fin = Math.min(...siguientes, parrafo < 0 ? nuevo.length : parrafo, nuevo.length)
      const previa = nuevo.slice(finLinea + 1, fin)
      // Rótulo del documento («Explicación:»): adaptación estructural, se conserva.
      const rotulo = previa.match(/^\s*((?:explicaci[oó]n|justificaci[oó]n)\s*:\s*)/i)?.[1] ?? ''
      nuevo = previa.trim() ? nuevo.slice(0, finLinea + 1) + rotulo + r.explicacion + nuevo.slice(fin) : nuevo.slice(0, finLinea) + '\n' + r.explicacion + nuevo.slice(finLinea)
    }
    // Lectura de comprobación: el reactivo dice exactamente lo del docente.
    const leido = reactivosDe(nuevo).find((x) => x.numero === n)
    if (!leido || reactivosDe(nuevo).length !== inicial.length || planoDocente(leido.enunciado) !== planoDocente(r.enunciado) || r.opciones.some(([l, x]) => leido.opciones.get(l)?.texto.trim() !== x) || (r.clave && leido.claves.find((x) => x.letra)?.letra !== r.clave) || (r.explicacion && !new RegExp(`\\n(?:(?:explicaci[oó]n|justificaci[oó]n)\\s*:\\s*)?${r.explicacion.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}`, 'i').test(nuevo))) continue
    if (nuevo !== texto) sustituidos.push(n)
    texto = nuevo
    aplicados.push(n)
    if (otro && !r.explicacion) incompatibles.push(n)
  }
  return { texto, aplicados: aplicados.sort((a, b) => a - b), incompatibles: incompatibles.sort((a, b) => a - b), sustituidos: sustituidos.sort((a, b) => a - b), sinAplicar: docente.length - aplicados.length }
}

// Normalización INEQUÍVOCA de un fragmento con las claves intercaladas cuando
// el documento las agrupa: cada reactivo nuevo trae exactamente una respuesta
// con letra de sus opciones, y se traslada (con su explicación) a una entrada
// de claves con el formato real de la primera clave del documento. Si algo no
// es inequívoco: null (el documento anterior se conserva). Las validaciones
// del anexo (cantidad, numeración, conservación, claves, explicaciones) se
// aplican después igual que siempre.
export function normalizarAnexo(generado: string, plan: PlanAnexo, documento: string): PartesAnexo | null {
  if (plan.modo !== 'agrupada' || !plan.claves || causaFormatoAnexo(generado, plan) !== 'sin_claves') return null
  const ir = generado.indexOf(SEPARADORES_ANEXO.reactivos) + SEPARADORES_ANEXO.reactivos.length
  const ip = generado.indexOf(SEPARADORES_ANEXO.puntaje)
  const bloque = generado.slice(ir, ip >= 0 && ip > ir ? ip : generado.length).trim()
  const puntaje = plan.puntaje && ip > ir ? generado.slice(ip + SEPARADORES_ANEXO.puntaje.length).trim() || null : null
  const nuevos = reactivosDe(bloque)
  if (!nuevos.length || nuevos.some((r, i) => r.numero !== plan.existentes + i + 1)) return null
  // Plantilla: la primera clave agrupada del documento (su renglón real).
  const primero = reactivosDe(documento)[0]
  const k = primero?.claves.find((c) => c.seccion === 'clave' && c.letra)
  if (!primero || !k) return null
  const finRenglon = documento.indexOf('\n', k.inicio)
  const plantilla = documento.slice(k.inicio, finRenglon < 0 ? documento.length : finRenglon).trimEnd()
  const textoOpcion = primero.opciones.get(k.letra!)?.texto.trim() ?? ''
  const posLetra = plantilla.search(new RegExp(`(?<=[\\s(*:—–-])${k.letra}(?=\\s*[).:—–-]|\\s*$)`))
  if (posLetra < 0) return null
  const conTexto = !!textoOpcion && plantilla.slice(posLetra).includes(textoOpcion)
  const zonas = zonasDeReactivos(bloque)
  const entradas: string[] = []
  const recortes: { inicio: number; fin: number }[] = []
  for (const r of nuevos) {
    if (r.claves.some((c) => c.seccion === 'clave')) return null
    const inline = r.claves.filter((c) => c.seccion === 'respuesta')
    if (inline.length !== 1 || !inline[0].letra || !r.opciones.has(inline[0].letra)) return null
    const c = inline[0]
    const z = zonas.filter((x) => x.numero === r.numero)
    if (z.length !== 1 || c.inicio < z[0].inicio || c.inicio > z[0].fin) return null
    const finClave = bloque.indexOf('\n', c.inicio)
    const explicacion = finClave < 0 || finClave > z[0].fin ? '' : bloque.slice(finClave + 1, z[0].fin).trim()
    // Renglón de la clave con el número y la letra nuevos (y el texto de su opción si la plantilla lo lleva).
    let linea = plantilla.slice(0, posLetra).replace(new RegExp(`\\b${primero.numero}\\b`), String(r.numero)) + inline[0].letra
    const resto = plantilla.slice(posLetra + 1)
    linea += conTexto ? resto.replace(textoOpcion, r.opciones.get(inline[0].letra)!.texto.trim()) : resto
    if (linea.includes(String(primero.numero)) && primero.numero !== r.numero && !plantilla.slice(0, posLetra).match(new RegExp(`\\b${primero.numero}\\b`))) return null
    entradas.push(explicacion ? `${linea}\n${explicacion}` : linea)
    recortes.push({ inicio: c.inicio, fin: z[0].fin })
  }
  const reactivos = recortes.sort((a, b) => b.inicio - a.inicio).reduce((t, x) => t.slice(0, x.inicio).trimEnd() + t.slice(x.fin), bloque).trim()
  // Separación entre entradas: la misma que entre las dos primeras claves del documento (o un renglón vacío).
  const claves = reactivosDe(documento).flatMap((x) => x.claves.filter((c) => c.seccion === 'clave'))
  const sep = claves.length > 1 && /\n\s*\n/.test(documento.slice(claves[0].fin, claves[1].inicio)) ? '\n\n' : claves.length > 1 ? '\n' : '\n\n'
  if (reactivosDe(reactivos).length !== nuevos.length) return null
  return { reactivos, claves: entradas.join(sep), puntaje }
}

// ESTRUCTURA CANÓNICA DEL EXAMEN: el examen del alumno y, al final, la clave del
// docente (página aparte al exportar: lib/documentGen). Un examen NUEVO con
// las claves intercaladas se normaliza de forma determinista: cada respuesta
// (con su explicación u operación) se traslada, tal cual y con el número de su
// reactivo, a la sección final. Solo si es inequívoco (lectura confiable, una
// respuesta por reactivo, sin sección de claves previa) y se comprueba que no
// se perdió, duplicó ni cambió nada; si no, null (se conserva lo generado).
export const TITULO_CLAVE_DOCENTE = '🔑 CLAVE DE RESPUESTAS (PARA EL DOCENTE)'
// El docente pidió expresamente las respuestas junto a cada pregunta.
export const pideClavesIntercaladas = (mensaje: string) =>
  /\b(?:respuestas?|claves?|soluci[oó]n(?:es)?)\s+(?:correctas?\s+)?(?:debajo|abajo|despu[eé]s|junto|al\s+lado|dentro|en\s+cada)\b|\b(?:debajo|despu[eé]s|abajo)\s+de\s+cada\s+(?:pregunta|reactivo|ejercicio)|\bintercalad[oa]s?\b/i.test(mensaje)
export function agruparClavesDelExamen(texto: string): string | null {
  const e = estructuraDe(texto)
  const rs = e.reactivos
  if (!e.confiable || !rs.length || e.secciones.some((x) => x.tipo === 'claves') || texto.split('\n').some((l) => esTituloDeClaves(l))) return null
  const tramos: { numero: number; inicio: number; fin: number }[] = []
  for (const r of rs) {
    const enLinea = r.claves.filter((c) => c.seccion === 'respuesta')
    if (enLinea.length !== 1 || r.claves.length !== 1 || (enLinea[0].letra && !r.opciones.has(enLinea[0].letra))) return null
    const ultimaOpcion = Math.max(r.inicio, ...[...r.opciones.values()].map((o) => o.fin))
    const explicacionPrevia = (r.partes ?? []).filter((x) => x.papel === 'explicacion' && x.inicio > ultimaOpcion && x.inicio < enLinea[0].inicio).map((x) => x.inicio)
    const desde = Math.min(enLinea[0].inicio, ...explicacionPrevia)
    const inicio = texto.lastIndexOf('\n', desde - 1) + 1
    if (inicio <= ultimaOpcion || inicio <= r.inicio) return null
    tramos.push({ numero: r.numero, inicio, fin: inicio + texto.slice(inicio, r.fin).trimEnd().length })
  }
  const entradas = tramos.map((t) => { const [primero, ...resto] = texto.slice(t.inicio, t.fin).trim().split('\n'); return [`${t.numero}. ${primero.trim()}`, ...resto.map((l) => l.trimEnd())].join('\n') })
  const sinClaves = [...tramos].sort((a, b) => b.inicio - a.inicio).reduce((t, x) => t.slice(0, x.inicio).trimEnd() + t.slice(x.fin), texto)
  // La clave va al final del examen: después del puntaje (o de los reactivos).
  const s2 = estructuraDe(sinClaves).secciones
  const ancla = [...s2].reverse().find((x) => x.tipo === 'puntaje') ?? [...s2].reverse().find((x) => x.tipo === 'reactivos')
  if (!ancla) return null
  const corte = sinClaves.slice(0, ancla.fin).trimEnd().length
  const resultado = `${sinClaves.slice(0, corte)}\n\n${TITULO_CLAVE_DOCENTE}\n${entradas.join('\n\n')}${sinClaves.slice(corte).replace(/^\s*\n/, '\n\n') || '\n'}`.replace(/\n+$/, texto.endsWith('\n') ? '\n' : '')
  // Comprobación: mismos reactivos, opciones y claves (ahora en la sección), y
  // los mismos renglones (solo se agregan el título y el número de cada clave).
  const f = estructuraDe(resultado)
  if (!f.confiable || f.reactivos.length !== rs.length) return null
  for (const [i, r] of rs.entries()) {
    const n = f.reactivos[i]
    const c = n.claves.filter((x) => x.seccion === 'clave')
    if (n.numero !== r.numero || c.length !== 1 || n.claves.length !== 1 || c[0].letra !== r.claves[0].letra || c[0].valor !== r.claves[0].valor) return null
    if (JSON.stringify([...n.opciones].map(([k, o]) => [k, o.texto])) !== JSON.stringify([...r.opciones].map(([k, o]) => [k, o.texto]))) return null
  }
  const renglones = (t: string) => t.split('\n').map((l) => l.trim()).filter(Boolean).sort()
  const esperados = renglones(texto)
  for (const t of tramos) { const primero = texto.slice(t.inicio, t.fin).trim().split('\n')[0].trim(); const k = esperados.indexOf(primero); if (k < 0) return null; esperados[k] = `${t.numero}. ${primero}` }
  if (JSON.stringify([...esperados, TITULO_CLAVE_DOCENTE].sort()) !== JSON.stringify(renglones(resultado))) return null
  return resultado
}

// Ensamblado puro: inserta lo nuevo en el documento canónico (de la posición
// mayor a la menor, sin tocar nada más) y sustituye la sección de puntaje.
export function ensamblarAnexo(documento: string, plan: PlanAnexo, partes: PartesAnexo): string {
  // Una sección nueva con título siempre va separada por un renglón vacío.
  const sepReactivos = esTituloDeSeccion(partes.reactivos.split('\n')[0]) ? '\n\n' : plan.separadorReactivos
  const cambios: { inicio: number; fin: number; texto: string }[] = [{ inicio: plan.insercionReactivos, fin: plan.insercionReactivos, texto: `${sepReactivos}${partes.reactivos}` }]
  if (plan.claves && partes.claves) cambios.push({ inicio: plan.claves.insercion, fin: plan.claves.insercion, texto: `${plan.claves.separador}${partes.claves}` })
  if (plan.puntaje && partes.puntaje) cambios.push({ inicio: plan.puntaje.inicio, fin: plan.puntaje.fin, texto: partes.puntaje })
  return aplicarParches(documento, cambios)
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
  // Si todas las claves anteriores señalan una letra, las nuevas también.
  if (antes.every((r) => r.claves.some((c) => c.letra)) && nuevos.some((r) => !r.claves.some((c) => c.letra))) return 'claves'
  if (antes.every((r) => r.opciones.size >= 2) && nuevos.some((r) => r.opciones.size < 2)) return 'opciones'
  // Explicaciones: si todos los anteriores la tienen, los nuevos también.
  const zonas = zonasDeReactivos(ensamblado)
  const conExplicacion = (t: string, r: (typeof rs)[number], zs: ReturnType<typeof zonasDeReactivos>) => {
    const fijos = new Set([r.inicio, ...[...r.opciones.values()].map((o) => o.inicio), ...r.claves.map((c) => c.inicio)])
    return zs.filter((z) => z.numero === r.numero).some((z) => renglonesDe(t.slice(z.inicio, z.fin)).some((l) => !fijos.has(z.inicio + l.inicio) && l.texto.trim().split(/\s+/).length >= 5))
  }
  const zonasAntes = zonasDeReactivos(documento)
  if (antes.every((r) => conExplicacion(documento, r, zonasAntes)) && nuevos.some((r) => !conExplicacion(ensamblado, r, zonas))) return 'explicaciones'
  // Solo defectos CRÍTICOS: el puntaje y la escala son secundarios
  // (puntajeDelAnexo): se resuelven o se advierten, nunca tiran el trabajo.
  return null
}

// Puntaje y escala del documento ampliado con la lectura canónica
// (evaluarPuntaje), comparados con la sección anterior (valor implícito y
// cifras anteriores sobrantes). null si el documento no tiene esa sección.
export function puntajeDelAnexo(documento: string, ensamblado: string, plan: PlanAnexo): EvaluacionPuntaje | null {
  if (!plan.puntaje) return null
  const final = seccionDePuntaje(ensamblado)
  const cantidad = reactivosDe(ensamblado).length
  if (!final) return { lectura: lecturaPuntaje(''), verificable: false, total: null, minimo: null, problemas: [] }
  const ev = evaluarPuntaje(final.texto, cantidad, { seccion: documento.slice(plan.puntaje.inicio, plan.puntaje.fin), n: plan.existentes })
  // Totales de las instrucciones contra el total final.
  const refs = referenciasEstructurales(ensamblado)
  if (ev.totalQ && refs?.totales.some((x) => !iguales(racionalDeLectura(x.valor), ev.totalQ!)) && !ev.problemas.includes('puntaje_incoherente')) ev.problemas.push('puntaje_incoherente')
  return ev
}
