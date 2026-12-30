// lib/asistente/textoFinalChat.ts
//
// Texto final de una respuesta del Chat fijado por el servidor después del
// streaming (Hito 1 — normalización curricular del borrador de
// planeación): el modelo ya transmitió su texto, y el servidor manda al
// final [[TEXTO_FINAL:base64]] con la versión normalizada (una sola
// sección de contenidos y PDA, en su lugar). El cliente la adopta como
// texto del mensaje, que es el que se guarda y se reenvía en el
// historial. Sin marcador, nada cambia.

import { extraerMarcadorRecuperado } from './documentos'
import { leerFuentesConfirmadas, type FuenteConfirmada } from './fuentesConfirmadas'
import { leerCalidad, type CalidadEntrega } from '../verificacion/avisosCalidad'
import { INICIOS_MARCADOR_OPERACION, leerProgresoOperacion, sinProgresoParcial } from './progresoOperacion'
import type { ArchivoGeneradoInfo } from './tipos'
import { LIMITES_PRESENTACION, type Presentacion } from '../presentacion/contrato'
import { leerPresentaciones } from '../presentacion/validar'
import { leerResiduales, type Residual } from '../verificacion/advertencia'

export const PATRON_TEXTO_FINAL = /\[\[TEXTO_FINAL:([^\]]*)(\]\])?/

export function extraerTextoFinal(respuesta: string): { texto: string; textoFinal?: string } {
  const match = respuesta.match(PATRON_TEXTO_FINAL)
  if (!match) return { texto: respuesta }
  const texto = respuesta.replace(match[0], '').trim()
  if (!match[2]) return { texto } // marcador incompleto: se ignora
  try {
    const bytes = Uint8Array.from(atob(match[1]), (c) => c.charCodeAt(0))
    const textoFinal = new TextDecoder('utf-8', { fatal: true }).decode(bytes).trim()
    return textoFinal ? { texto, textoFinal } : { texto }
  } catch {
    return { texto }
  }
}

// Texto parcial durante el streaming: sin los marcadores de cierre
// (completos o a medias) ni un inicio de marcador cortado al final del
// fragmento ("[[TEXTO_FI", "[[TUR"), que nunca debe verse ni un instante.
// Los marcadores de progreso de una operación (progresoOperacion.ts) tampoco.
const INICIOS_MARCADOR = ['[[TEXTO_FINAL:', '[[TURNO:', '[[FUENTES_CONFIRMADAS:', '[[RESIDUALES:', '[[CALIDAD:', '[[PRESENTACION:', '[[VERSION_DE:', '[[DERIVADO_DE:', '[[COMENTARIO:', '[[RESULTADO_DOCUMENTAL:', '[[RESTAURA_VERSION:', '[[CONSULTA_VERSION:', '[[ACLARACION_VERSION:', '[[ACLARACION_DOCUMENTO:', '[[DESTINO_ACADEMICO:', ...INICIOS_MARCADOR_OPERACION]
export function sinTextoFinalParcial(texto: string): string {
  const sinMarcador = sinProgresoParcial(texto).replace(PATRON_TEXTO_FINAL, '').replace(PATRON_TURNO, '').replace(PATRON_FUENTES, '').replace(PATRON_PRESENTACION, '').replace(PATRON_VERSION_DE, '').replace(PATRON_DERIVADO_DE, '').replace(PATRON_COMENTARIO, '').replace(PATRON_RESULTADO_DOCUMENTAL, '').replace(PATRON_RESTAURA_VERSION, '').replace(PATRON_CONSULTA_VERSION, '').replace(PATRON_ACLARACION_VERSION, '').replace(PATRON_ACLARACION_DOCUMENTO, '').replace(PATRON_DESTINO_ACADEMICO, '')
  for (let n = Math.min(Math.max(...INICIOS_MARCADOR.map((m) => m.length)) - 1, sinMarcador.length); n > 0; n--) {
    if (INICIOS_MARCADOR.some((m) => n < m.length && sinMarcador.endsWith(m.slice(0, n)))) return sinMarcador.slice(0, -n)
  }
  return sinMarcador
}

// ---------------------------------------------------------------------
// Turnos duraderos (lib/chat/turnosChat.ts). Solo con clientes que envían
// protocoloTurno: 1, el servidor cierra el stream con
// [[TURNO:base64(json)]] DESPUÉS de guardar el turno. Es la ÚNICA señal de
// que la respuesta quedó guardada: un stream que termina sin ella (o con
// estado 'fallido') nunca se da por guardado; el cliente consulta el turno.
// creadoEn: hora del servidor del mensaje canónico (el cliente la conserva).
// fuentesGuardadas: el servidor guardó la procedencia con el mensaje canónico.
export type MarcaTurno = { estado: 'completado' | 'fallido'; requestId: string; turnoId?: string; mensajeAsistenteId?: string | null; codigoError?: string | null; creadoEn?: string | null; fuentesGuardadas?: boolean }
export const PATRON_TURNO = /\n?\[\[TURNO:([^\]]*)(\]\])?/

function base64Utf8(texto: string): string {
  const bytes = new TextEncoder().encode(texto)
  // Por tramos: un marcador grande (presentaciones) no cabe en un solo
  // String.fromCharCode(...bytes).
  let binario = ''
  for (let i = 0; i < bytes.length; i += 0x8000) binario += String.fromCharCode(...bytes.subarray(i, i + 0x8000))
  return btoa(binario)
}

export function marcadorTurno(datos: MarcaTurno): string {
  return `\n[[TURNO:${base64Utf8(JSON.stringify(datos))}]]`
}

export function extraerMarcadorTurno(respuesta: string): { texto: string; turno?: MarcaTurno } {
  const match = respuesta.match(PATRON_TURNO)
  if (!match) return { texto: respuesta }
  const texto = respuesta.replace(match[0], '')
  if (!match[2]) return { texto }
  try {
    const datos = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(Uint8Array.from(atob(match[1]), (c) => c.charCodeAt(0)))) as MarcaTurno
    return (datos?.estado === 'completado' || datos?.estado === 'fallido') && typeof datos.requestId === 'string' ? { texto, turno: datos } : { texto }
  } catch {
    return { texto }
  }
}

// ---------------------------------------------------------------------
// Tarjetas de archivo y contenido (marcadores del servidor): datos puros
// del mensaje. Una sola implementación para el motor del cliente y para el
// servidor, que guarda el mensaje con sus tarjetas (turnos duraderos).
function decodificarBase64Utf8(b64: string): string {
  return new TextDecoder('utf-8').decode(Uint8Array.from(atob(b64), (c) => c.charCodeAt(0)))
}

export function extraerArchivos(respuesta: string): { texto: string; archivo?: ArchivoGeneradoInfo; archivos?: ArchivoGeneradoInfo[] } {
  const regex = /\[\[DOCUMENTO_ARCHIVO:([^\]]+)\]\]/g
  const archivos: ArchivoGeneradoInfo[] = []
  let texto = respuesta
  let match: RegExpExecArray | null
  while ((match = regex.exec(respuesta)) !== null) {
    try {
      archivos.push(JSON.parse(decodificarBase64Utf8(match[1])) as ArchivoGeneradoInfo)
    } catch {
      // marcador corrupto — se quita del texto igual, sin adjuntar nada por él
    }
    texto = texto.replace(match[0], '')
  }
  texto = texto.trim()
  if (archivos.length === 0) return { texto }
  return { texto, archivo: archivos[0], archivos }
}

export function extraerContenidoDocumento(respuesta: string): { texto: string; contenidoOriginal?: string } {
  const match = respuesta.match(/\[\[DOCUMENTO_CONTENIDO:([^\]]+)\]\]/)
  if (!match) return { texto: respuesta }
  try {
    return { texto: respuesta.replace(match[0], '').trim(), contenidoOriginal: decodificarBase64Utf8(match[1]) }
  } catch {
    return { texto: respuesta.replace(match[0], '').trim() }
  }
}

// Una vista previa de planeación/hoja nunca guarda el `token=` de la
// sesión (ni en el dispositivo ni en mensajes_chat): solo su referencia.
export function sinTokenVistaPrevia<T extends string | undefined>(url: T): T {
  if (!url || !url.startsWith('/api/planeaciones/vista-previa-') || !url.includes('?')) return url
  const [ruta, consulta] = [url.slice(0, url.indexOf('?')), url.slice(url.indexOf('?') + 1)]
  const parametros = consulta.split('&').filter((par) => par !== '' && !/^token(=|$)/i.test(par))
  return (parametros.length > 0 ? `${ruta}?${parametros.join('&')}` : ruta) as T
}

export function archivoSinTokenVistaPrevia(archivo: ArchivoGeneradoInfo): ArchivoGeneradoInfo {
  const url = sinTokenVistaPrevia(archivo.url)
  const urlVer = sinTokenVistaPrevia(archivo.urlVer)
  return url === archivo.url && urlVer === archivo.urlVer ? archivo : { ...archivo, url, ...(archivo.urlVer !== undefined ? { urlVer } : {}) }
}

// Mensaje del asistente tal como lo guarda el chat a partir de la
// respuesta cruda: texto visible (el texto final del servidor si lo hay) y
// sus tarjetas de archivo/contenido, sin tokens de vista previa. null si
// quedan marcadores que dependen del estado del cliente (navegación,
// propuesta de lista, perfil, proceso): esos mensajes los guarda el cliente.
export type MensajeDeRespuesta = { texto: string; archivo?: ArchivoGeneradoInfo; archivos?: ArchivoGeneradoInfo[]; contenidoDocumento?: string; versionDe?: string; derivadoDe?: string; presentaciones?: Presentacion[]; calidad?: CalidadEntrega; residuales?: Residual[]; comentario?: string }
export function mensajeDeRespuesta(crudo: string): MensajeDeRespuesta | null {
  // Progreso de la operación: nunca es parte del mensaje; una operación
  // fallida no tiene mensaje.
  const progreso = leerProgresoOperacion(crudo)
  if (progreso.error !== null) return null
  // Presentaciones (MPI): se quitan SIEMPRE del texto, válidas o no, antes de
  // buscar marcadores restantes; una inválida nunca deja al mensaje sin texto.
  // Resultados históricos (restauración, consulta, aclaración): metadata del
  // turno que guarda el servidor por su contexto; nunca texto del mensaje.
  const sinHistoricos = extraerDestinoAcademico(extraerAclaracionDocumento(extraerAclaracionVersion(extraerConsultaVersion(extraerRestauraVersion(progreso.texto).texto).texto).texto).texto).texto
  const { texto: sinComentario, comentario } = extraerComentario(extraerResultadoDocumental(sinHistoricos).texto)
  const { texto: sinCalidad, calidad } = extraerCalidad(sinComentario)
  const { texto: sinResiduales, residuales } = extraerResiduales(sinCalidad)
  const { texto: sinFuentes, fuentesConfirmadas } = extraerFuentesConfirmadas(sinResiduales)
  const { texto: sinPresentaciones, presentaciones } = extraerPresentaciones(sinFuentes, fuentesConfirmadas ?? [])
  const { texto: sinDerivado, derivadoDe } = extraerDerivadoDe(sinPresentaciones)
  const { texto: sinVersion, versionDe } = extraerVersionDe(sinDerivado)
  const { texto: sinRecuperado } = extraerMarcadorRecuperado(sinVersion)
  const { texto: sinFinal, textoFinal } = extraerTextoFinal(sinRecuperado)
  const { texto: sinArchivo, archivo, archivos } = extraerArchivos(sinFinal)
  const { texto: restante, contenidoOriginal } = extraerContenidoDocumento(sinArchivo)
  const texto = (textoFinal ?? restante).trim()
  if (!texto || /\[\[[A-Z_]+(?::|\]\])/.test(restante) || /\[\[[A-Z_]+(?::|\]\])/.test(texto)) return null
  return {
    texto,
    ...(archivo ? { archivo: archivoSinTokenVistaPrevia(archivo), archivos: archivos!.map(archivoSinTokenVistaPrevia) } : {}),
    ...(contenidoOriginal ? { contenidoDocumento: contenidoOriginal } : {}),
    ...(versionDe ? { versionDe } : {}),
    ...(derivadoDe ? { derivadoDe } : {}),
    ...(presentaciones ? { presentaciones } : {}),
    ...(residuales ? { residuales } : {}),
    ...(calidad ? { calidad } : {}),
    ...(comentario ? { comentario } : {}),
  }
}

// Texto visible de una respuesta tal como la guarda el chat (ver
// mensajeDeRespuesta). El servidor lo usa como texto del mensaje que
// materializa; el cliente, como texto del mensaje que adopta.
export function textoVisibleDeRespuesta(crudo: string): string | null {
  return mensajeDeRespuesta(crudo)?.texto ?? null
}

// ---------------------------------------------------------------------
// Procedencia confirmada (lib/asistente/fuentesConfirmadas.ts). El servidor
// cierra el stream con [[FUENTES_CONFIRMADAS:base64(json)]] cuando la
// respuesta se construyó con datos de una herramienta; el cliente lo quita
// del texto y lo guarda como metadata del mensaje. Nunca se ve.
export const PATRON_FUENTES = /\n*\[\[FUENTES_CONFIRMADAS:([^\]]*)(\]\])?/

export function marcadorFuentesConfirmadas(fuentes: FuenteConfirmada[]): string {
  return `\n\n[[FUENTES_CONFIRMADAS:${base64Utf8(JSON.stringify(fuentes))}]]`
}

export function extraerFuentesConfirmadas(respuesta: string): { texto: string; fuentesConfirmadas?: FuenteConfirmada[] } {
  const match = respuesta.match(PATRON_FUENTES)
  if (!match) return { texto: respuesta }
  const texto = respuesta.replace(match[0], '').trimEnd()
  if (!match[2]) return { texto }
  try {
    const fuentes = leerFuentesConfirmadas(JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(Uint8Array.from(atob(match[1]), (c) => c.charCodeAt(0)))))
    return fuentes.length ? { texto, fuentesConfirmadas: fuentes } : { texto }
  } catch {
    return { texto }
  }
}

// Residuales del material (lib/verificacion/advertencia.ts): defectos
// objetivos que el material definitivo conserva. El servidor los envía al
// cierre con [[RESIDUALES:base64(json)]]; el cliente los quita del texto y
// los guarda como metadata del mensaje. Nunca se ven ni se copian.
// Estado de calidad de la entrega (lib/verificacion/avisosCalidad.ts): no es un
// defecto ni un residual. Mismo cierre que los residuales: el cliente lo quita
// del texto y lo conserva como metadata del mensaje; el servidor lo guarda.
export const PATRON_CALIDAD = /\n*\[\[CALIDAD:([^\]]*)(\]\])?/
export function marcadorCalidad(calidad: CalidadEntrega | null): string {
  const c = leerCalidad(calidad)
  return c ? `\n\n[[CALIDAD:${base64Utf8(JSON.stringify(c))}]]` : ''
}
export function extraerCalidad(respuesta: string): { texto: string; calidad?: CalidadEntrega } {
  const match = respuesta.match(PATRON_CALIDAD)
  if (!match) return { texto: respuesta }
  const texto = respuesta.replace(PATRON_CALIDAD, '')
  try {
    const calidad = leerCalidad(JSON.parse(decodificarBase64Utf8(match[1])))
    return calidad ? { texto, calidad } : { texto }
  } catch { return { texto } }
}
// Comentario conversacional de una respuesta compuesta
// (lib/chat/comentarioDocumento.ts): lo emite SOLO el servidor al cierre; el
// cliente lo quita del texto y lo conserva aparte, ligado al mismo mensaje.
// Nunca forma parte del documento, de sus versiones ni de su exportación.
export const PATRON_COMENTARIO = /\n*\[\[COMENTARIO:([^\]]*)(\]\])?/
export function marcadorComentario(comentario: string | null): string {
  return comentario?.trim() ? `\n\n[[COMENTARIO:${base64Utf8(comentario.trim())}]]` : ''
}
export function extraerComentario(respuesta: string): { texto: string; comentario?: string } {
  const match = respuesta.match(PATRON_COMENTARIO)
  if (!match) return { texto: respuesta }
  const texto = respuesta.replace(PATRON_COMENTARIO, '')
  try { const comentario = decodificarBase64Utf8(match[1]).trim(); return comentario ? { texto, comentario } : { texto } } catch { return { texto } }
}
// Resultado documental del turno, declarado por el SERVIDOR después de
// validar la operación (la clasificación sola no lo autoriza): «documento»
// (material nuevo) o «version» (versión de un documento). Solo con él el
// cliente registra un texto en el historial de documentos; sin él, la
// respuesta es conversación aunque parezca un documento.
export type ResultadoDocumental = 'documento' | 'version'
export const PATRON_RESULTADO_DOCUMENTAL = /\n*\[\[RESULTADO_DOCUMENTAL:([a-z]*)(\]\])?/
export function marcadorResultadoDocumental(resultado: ResultadoDocumental | null): string {
  return resultado ? `\n\n[[RESULTADO_DOCUMENTAL:${resultado}]]` : ''
}
export function extraerResultadoDocumental(respuesta: string): { texto: string; resultadoDocumental?: ResultadoDocumental } {
  const match = respuesta.match(PATRON_RESULTADO_DOCUMENTAL)
  if (!match) return { texto: respuesta }
  const texto = respuesta.replace(PATRON_RESULTADO_DOCUMENTAL, '')
  return match[1] === 'documento' || match[1] === 'version' ? { texto, resultadoDocumental: match[1] } : { texto }
}
// Resultados de una solicitud sobre versiones históricas decidida por el
// SERVIDOR (Nivel0 + selector compartido, lib/asistente/versiones.ts):
// restauración (persistida con el mensaje: el cliente solo la aplica si el
// turno quedó completado), consulta (resaltar esa versión) y aclaración (con
// sus opciones cerradas).
const ID_HISTORICO = /^[A-Za-z0-9:_-]{1,200}$/
export const PATRON_RESTAURA_VERSION = /\n*\[\[RESTAURA_VERSION:([^\]]*)(\]\])?/
export const PATRON_CONSULTA_VERSION = /\n*\[\[CONSULTA_VERSION:([^\]]*)(\]\])?/
export const PATRON_ACLARACION_VERSION = /\n*\[\[ACLARACION_VERSION:([^\]]*)(\]\])?/
export const marcadorRestauraVersion = (id: string, raiz: string) => `\n\n[[RESTAURA_VERSION:${id}|${raiz}]]`
export const marcadorConsultaVersion = (id: string) => `\n\n[[CONSULTA_VERSION:${id}]]`
export function extraerRestauraVersion(respuesta: string): { texto: string; restauraVersion?: string; documentoRaizId?: string } {
  const m = respuesta.match(PATRON_RESTAURA_VERSION)
  if (!m) return { texto: respuesta }
  const [id, raiz] = m[1].split('|')
  const texto = respuesta.replace(PATRON_RESTAURA_VERSION, '')
  return ID_HISTORICO.test(id ?? '') && ID_HISTORICO.test(raiz ?? '') ? { texto, restauraVersion: id, documentoRaizId: raiz } : { texto }
}
export function extraerConsultaVersion(respuesta: string): { texto: string; consultaVersion?: string } {
  const m = respuesta.match(PATRON_CONSULTA_VERSION)
  if (!m) return { texto: respuesta }
  const texto = respuesta.replace(PATRON_CONSULTA_VERSION, '')
  return ID_HISTORICO.test(m[1]) ? { texto, consultaVersion: m[1] } : { texto }
}
export function marcadorAclaracionVersion(aclaracion: Record<string, unknown>): string {
  return `\n\n[[ACLARACION_VERSION:${base64Utf8(JSON.stringify(aclaracion))}]]`
}
export function extraerAclaracionVersion(respuesta: string): { texto: string; aclaracionVersion?: { accion: 'consultar' | 'restaurar'; objetivo: 'anterior' | 'primera'; origenId: string; version?: string; otroDocumento?: string; previa?: string; varios?: boolean } } {
  const m = respuesta.match(PATRON_ACLARACION_VERSION)
  if (!m) return { texto: respuesta }
  const texto = respuesta.replace(PATRON_ACLARACION_VERSION, '')
  try {
    const a = JSON.parse(decodificarBase64Utf8(m[1])) as Record<string, unknown>
    const ids = ['origenId', 'version', 'otroDocumento', 'previa'].every((k) => a[k] === undefined || (typeof a[k] === 'string' && ID_HISTORICO.test(a[k] as string)))
    const valida = (a.accion === 'consultar' || a.accion === 'restaurar') && (a.objetivo === 'anterior' || a.objetivo === 'primera') && typeof a.origenId === 'string' && ids && (a.varios === undefined || typeof a.varios === 'boolean')
    return valida ? { texto, aclaracionVersion: a as never } : { texto }
  } catch { return { texto } }
}
// Aclaración sobre cuál documento (resolución documental del servidor):
// opciones cerradas (fuente, id, título) y la instrucción original.
// Identidad académica CANÓNICA del documento del turno: la agrega el SERVIDOR
// al texto crudo que guarda en turnos_chat (autoridad, de solo lectura para el
// cliente); nunca se transmite al cliente ni es texto del mensaje.
export const PATRON_DESTINO_ACADEMICO = /\n*\[\[DESTINO_ACADEMICO:([^\]]*)(\]\])?/
export const marcadorDestinoAcademico = (identidad: object) => `\n\n[[DESTINO_ACADEMICO:${base64Utf8(JSON.stringify(identidad))}]]`
export function extraerDestinoAcademico(respuesta: string): { texto: string; destinoAcademico?: unknown } {
  const m = respuesta.match(PATRON_DESTINO_ACADEMICO)
  if (!m) return { texto: respuesta }
  const texto = respuesta.replace(PATRON_DESTINO_ACADEMICO, '')
  try { return { texto, destinoAcademico: JSON.parse(decodificarBase64Utf8(m[1])) } } catch { return { texto } }
}
export const PATRON_ACLARACION_DOCUMENTO = /\n*\[\[ACLARACION_DOCUMENTO:([^\]]*)(\]\])?/
export type AclaracionDocumentoServidor = { instruccion: string; opciones: { fuente: 'conversacion' | 'planeacion'; id: string; titulo: string }[] }
export function marcadorAclaracionDocumento(aclaracion: AclaracionDocumentoServidor): string {
  return `\n\n[[ACLARACION_DOCUMENTO:${base64Utf8(JSON.stringify(aclaracion))}]]`
}
export function extraerAclaracionDocumento(respuesta: string): { texto: string; aclaracionDocumento?: AclaracionDocumentoServidor } {
  const m = respuesta.match(PATRON_ACLARACION_DOCUMENTO)
  if (!m) return { texto: respuesta }
  const texto = respuesta.replace(PATRON_ACLARACION_DOCUMENTO, '')
  try {
    const a = JSON.parse(decodificarBase64Utf8(m[1])) as AclaracionDocumentoServidor
    const valida = typeof a.instruccion === 'string' && Array.isArray(a.opciones) && a.opciones.length >= 2 && a.opciones.every((o) => (o.fuente === 'conversacion' || o.fuente === 'planeacion') && typeof o.id === 'string' && ID_HISTORICO.test(o.id) && typeof o.titulo === 'string')
    return valida ? { texto, aclaracionDocumento: a } : { texto }
  } catch { return { texto } }
}
export const PATRON_RESIDUALES = /\n*\[\[RESIDUALES:([^\]]*)(\]\])?/
export function marcadorResiduales(residuales: Residual[]): string {
  return residuales.length ? `\n\n[[RESIDUALES:${base64Utf8(JSON.stringify(residuales))}]]` : ''
}
export function extraerResiduales(respuesta: string): { texto: string; residuales?: Residual[] } {
  const match = respuesta.match(PATRON_RESIDUALES)
  if (!match) return { texto: respuesta }
  const texto = respuesta.replace(match[0], '').trimEnd()
  if (!match[2]) return { texto }
  try {
    const residuales = leerResiduales(JSON.parse(decodificarBase64Utf8(match[1])))
    return residuales.length ? { texto, residuales } : { texto }
  } catch {
    return { texto }
  }
}

// ---------------------------------------------------------------------
// Presentaciones del Motor de Presentación Inteligente (lib/presentacion):
// el servidor cierra el stream con [[PRESENTACION:base64(json)]] (una lista,
// después de [[FUENTES_CONFIRMADAS]], cuyos índices referencia). El cliente
// lo quita del texto, valida cada presentación y las guarda con el mensaje.
// Nunca se ve. Solo base64 entre los corchetes: un marcador cortado nunca
// se come un marcador posterior.
export const PATRON_PRESENTACION = /\n*\[\[PRESENTACION:([A-Za-z0-9+/=]*)(\]\])?/g

export function marcadorPresentaciones(presentaciones: Presentacion[]): string {
  return `\n\n[[PRESENTACION:${base64Utf8(JSON.stringify(presentaciones))}]]`
}

// fuentes: fuentes confirmadas del mismo mensaje (sus índices y clases
// validan la procedencia). descartadas: cuántas no pasaron la validación (diagnóstico).
export function extraerPresentaciones(respuesta: string, fuentes: readonly { tipo: string }[] = []): { texto: string; presentaciones?: Presentacion[]; descartadas: number } {
  const coincidencias = [...respuesta.matchAll(PATRON_PRESENTACION)]
  if (!coincidencias.length) return { texto: respuesta, descartadas: 0 }
  const texto = respuesta.replace(PATRON_PRESENTACION, '').trimEnd()
  // Un solo marcador completo por mensaje; varios, o uno cortado o
  // demasiado grande, no se interpretan.
  const completas = coincidencias.filter((c) => c[2])
  if (completas.length !== 1 || completas[0][1].length > LIMITES_PRESENTACION.caracteresMarcador) return { texto, descartadas: completas.length ? 1 : 0 }
  try {
    const json = new TextDecoder('utf-8', { fatal: true }).decode(Uint8Array.from(atob(completas[0][1]), (c) => c.charCodeAt(0)))
    const { validas, descartadas } = leerPresentaciones(JSON.parse(json), { fuentes })
    return validas.length ? { texto, presentaciones: validas, descartadas: descartadas.length } : { texto, descartadas: descartadas.length }
  } catch {
    return { texto, descartadas: 1 }
  }
}

// ---------------------------------------------------------------------
// Versión de un documento activo (referente): cuando el servidor decide
// (Nivel0) editar el documento que el cliente envió como referente y la
// edición TERMINA bien, cierra el stream con [[VERSION_DE:id]]. El cliente
// vincula la respuesta como versión nueva de ese documento solo con esta
// señal (y solo si la respuesta es un documento). Nunca se ve.
export const PATRON_VERSION_DE = /\n*\[\[VERSION_DE:([^\]]*)(\]\])?/
const ID_DOCUMENTO = /^[A-Za-z0-9:_-]{1,200}$/

export function marcadorVersionDe(id: string): string {
  return `\n\n[[VERSION_DE:${id}]]`
}

export function extraerVersionDe(respuesta: string): { texto: string; versionDe?: string } {
  const match = respuesta.match(PATRON_VERSION_DE)
  if (!match) return { texto: respuesta }
  const texto = respuesta.replace(match[0], '').trimEnd()
  return match[2] && ID_DOCUMENTO.test(match[1]) ? { texto, versionDe: match[1] } : { texto }
}

// Archivo derivado de un documento activo (referente): cuando el servidor
// (Nivel0) decide ENTREGAR o CONVERTIR ese documento, el archivo se genera
// de su contenido canónico y la respuesta cierra con [[DERIVADO_DE:id]]. El
// cliente adjunta la tarjeta al turno con documentoOrigenId = id y el
// documento sigue activo (nunca es una versión). Nunca se ve.
export const PATRON_DERIVADO_DE = /\n*\[\[DERIVADO_DE:([^\]]*)(\]\])?/

export function marcadorDerivadoDe(id: string): string {
  return `\n[[DERIVADO_DE:${id}]]`
}

export function extraerDerivadoDe(respuesta: string): { texto: string; derivadoDe?: string } {
  const match = respuesta.match(PATRON_DERIVADO_DE)
  if (!match) return { texto: respuesta }
  const texto = respuesta.replace(match[0], '').trimEnd()
  return match[2] && ID_DOCUMENTO.test(match[1]) ? { texto, derivadoDe: match[1] } : { texto }
}
