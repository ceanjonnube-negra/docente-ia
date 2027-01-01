// lib/asistente/solicitudCompuesta.ts
//
// Solicitudes COMPUESTAS (regla 32 de Nivel 0): un mismo mensaje puede pedir
// varias cosas. La misma clasificación las describe (intención principal +
// solicitudes_adicionales); aquí solo se coordinan con las capacidades que ya
// existen, sin otra llamada de IA ni agentes:
//   - consulta: herramientas de módulo deterministas (resolverHerramientaDeModulo),
//     de solo lectura; se ejecutan una vez cada una y su resultado se presenta
//     junto al de la principal, o entra como dato confirmado a la elaboración
//     que depende de él (la misma llamada conversacional).
//   - escritura: modificaciones de datos reales (asistencia, incidencias,
//     perfil, aprobación). Nunca se ejecutan como parte adicional: conservan su
//     propia confirmación, permisos e idempotencia; se informa y se espera la
//     solicitud expresa.
//   - interfaz: abrir pantallas; no se dispara desde otra solicitud.
//   - generativa: otra elaboración con el modelo; una por mensaje. Se informa.
// Ninguna parte desaparece en silencio: lo que no se hizo se dice, con su motivo.
// Puro salvo por el ejecutor que recibe (inyectado por la ruta).

import { EXCEDENTES_NO_ENUMERADOS, normalizarClasificacion, type ClasificacionNivel0, type IntencionNivel0, type SolicitudAdicional } from '../clasificadorNivel0'
import type { FuenteConfirmada } from './fuentesConfirmadas'

export type CapacidadSolicitud = 'consulta' | 'escritura' | 'interfaz' | 'generativa'

// Consultas de solo lectura resueltas por herramientas de módulo.
const CONSULTAS = new Set<IntencionNivel0>(['consultar_asistencia', 'consultar_asistencia_grupo', 'consultar_incidencias_alumno', 'consultar_apoyo', 'consultar_documentos', 'planeacion_consultar', 'consultar_resultados_grupo', 'consultar_resultados_alumno'])
const ESCRITURAS = new Set<IntencionNivel0>(['registrar_asistencia', 'marcar_asistencia_individual', 'registrar_incidencia', 'actualizar_perfil_docente'])
const INTERFAZ = new Set<IntencionNivel0>(['navegar_alumno_lista', 'navegar_lista_filtrada', 'consultar_alumno_lista'])

export function capacidadDe(c: Pick<ClasificacionNivel0, 'intencion_principal' | 'accion_planeacion_generar'>): CapacidadSolicitud {
  if (c.intencion_principal === 'planeacion_generar' && c.accion_planeacion_generar === 'aprobar') return 'escritura'
  if (ESCRITURAS.has(c.intencion_principal)) return 'escritura'
  if (INTERFAZ.has(c.intencion_principal)) return 'interfaz'
  if (CONSULTAS.has(c.intencion_principal)) return 'consulta'
  return 'generativa'
}

export type ParteAdicional = {
  clasificacion: ClasificacionNivel0
  capacidad: CapacidadSolicitud
  depende: boolean
  descripcion: string
}

// Cada solicitud adicional como una clasificación completa (los mismos
// ejecutores que una solicitud simple), solo con sus propios campos: nunca
// hereda la operación, el formato ni el alcance de la principal.
export function partesAdicionales(c: ClasificacionNivel0): ParteAdicional[] {
  if (c.fallo_tecnico) return []
  return (c.solicitudes_adicionales ?? []).map((s: SolicitudAdicional) => {
    const clasificacion = normalizarClasificacion({
      ...s.campos,
      intencion_principal: s.intencion,
      nivel_ejecucion: CONSULTAS.has(s.intencion) || ESCRITURAS.has(s.intencion) ? 1 : 4,
      requiere_ia: !CONSULTAS.has(s.intencion),
      requiere_contexto_memoria: true,
      proposito_respuesta: 'dato',
      nivel_confianza: c.nivel_confianza,
    })
    return { clasificacion, capacidad: capacidadDe(clasificacion), depende: s.depende_de_principal, descripcion: s.descripcion }
  })
}

export type ConsultaResuelta = { texto: string; fuente?: FuenteConfirmada } | null
export type ResultadoAdicionales = {
  // Respuestas de las consultas adicionales, en el orden pedido.
  respuestas: { descripcion: string; texto: string; depende: boolean }[]
  fuentes: FuenteConfirmada[]
  // Partes no realizadas, con su motivo, para decírselo al docente.
  pendientes: string[]
}

const comillas = (d: string) => (d ? `«${d}»` : 'Otra parte de tu mensaje')
export const MOTIVO_NO_REALIZADA: Record<Exclude<CapacidadSolicitud, 'consulta'>, string> = {
  escritura: 'es un cambio en tus registros, así que no lo hice junto con lo demás; pídemelo por separado y lo registro con su confirmación',
  interfaz: 'para abrir esa pantalla, pídemelo por separado',
  generativa: 'preparo una elaboración por mensaje; pídemela a continuación y la hago',
}

export const MOTIVO_EXCEDENTE = 'tu mensaje pedía más cosas de las que atiendo en una sola respuesta, así que eso quedó pendiente; pídemelo a continuación'

// Ejecuta UNA vez cada consulta adicional (en paralelo: son lecturas
// independientes) y reúne lo que no se realizó. Un fallo de una parte nunca
// deshace ni repite las demás.
export async function resolverAdicionales(
  partes: ParteAdicional[],
  ejecutarConsulta: (c: ClasificacionNivel0, parte: ParteAdicional) => Promise<ConsultaResuelta>,
  // Etiquetas de lo que excedió el máximo de solicitudes (regla 32): se informan.
  excedentes: readonly string[] = [],
): Promise<ResultadoAdicionales> {
  const resultado: ResultadoAdicionales = { respuestas: [], fuentes: [], pendientes: [] }
  const consultas = await Promise.all(partes.map(async (p) => {
    if (p.capacidad !== 'consulta') return { p, r: null as ConsultaResuelta, error: false }
    try { return { p, r: await ejecutarConsulta(p.clasificacion, p), error: false } }
    catch (e) { console.error(`[SOLICITUD_COMPUESTA] consulta adicional ${p.clasificacion.intencion_principal} falló:`, e); return { p, r: null, error: true } }
  }))
  for (const { p, r, error } of consultas) {
    if (p.capacidad !== 'consulta') { resultado.pendientes.push(`${comillas(p.descripcion)}: ${MOTIVO_NO_REALIZADA[p.capacidad]}.`); continue }
    if (!r || !r.texto.trim()) { resultado.pendientes.push(`${comillas(p.descripcion)}: ${error ? 'no pude consultarlo en este momento; pídemelo de nuevo' : 'no encontré cómo responderlo con tus datos'}.`); continue }
    resultado.respuestas.push({ descripcion: p.descripcion, texto: r.texto.trim(), depende: p.depende })
    if (r.fuente) resultado.fuentes.push(r.fuente)
  }
  if (excedentes.length) resultado.pendientes.push(`${excedentes.length === 1 ? `«${excedentes[0]}»` : excedentes.map((e) => (e === EXCEDENTES_NO_ENUMERADOS ? 'otras solicitudes que no alcancé a enumerar' : `«${e}»`)).join(', ').replace(/, ([^,]*)$/, ' y $1')}: ${MOTIVO_EXCEDENTE}.`)
  console.log(`[SOLICITUD_COMPUESTA] excedentes=${excedentes.length} adicionales=${partes.length} consultas_respondidas=${resultado.respuestas.length} pendientes=${resultado.pendientes.length} capacidades=${partes.map((p) => p.capacidad).join(',')}`)
  return resultado
}

// Texto para el docente: las respuestas adicionales y, al final, lo que no se
// hizo. Vacío si no hay nada que agregar.
export function textoDeAdicionales(r: ResultadoAdicionales, incluirRespuestas = true): string {
  const partes: string[] = []
  if (incluirRespuestas) for (const x of r.respuestas) partes.push(x.texto)
  if (r.pendientes.length) partes.push(r.pendientes.length === 1 ? `No realicé todo lo que pediste: ${r.pendientes[0]}` : `No realicé todo lo que pediste:\n${r.pendientes.map((x) => `- ${x}`).join('\n')}`)
  return partes.join('\n\n')
}

// Bloque para la llamada conversacional cuando la principal es una
// elaboración: los datos consultados entran como fuente factual (si la
// elaboración los usa) o como respuestas que debe incluir tal cual.
export function bloqueAdicionalesParaModelo(r: ResultadoAdicionales): string {
  if (!r.respuestas.length) return ''
  const lineas = r.respuestas.map((x) => `- ${x.descripcion || 'Consulta'}${x.depende ? ' (base de lo que pide)' : ' (respóndela también)'}:\n${x.texto}`)
  return `CONSULTAS DEL MISMO MENSAJE YA RESUELTAS POR EL SISTEMA (datos reales; no los modifiques ni inventes otros). Las marcadas «base de lo que pide» son los datos sobre los que debe apoyarse tu respuesta; las marcadas «respóndela también» inclúyelas en tu respuesta con sus cifras exactas:\n${lineas.join('\n')}`
}
