// Hito 4, etapa 4d-2 — documentos académicos en el único Chat IA. Sin red,
// sin IA y sin base real: resolución contextual (alumno, grupo, periodo,
// referente persistido), enrutamiento de ficha/reporte individual/reporte
// grupal, respuesta breve con tarjetas que llevan ids y referente (nunca
// URL firmada ni texto), historial del servidor sin duplicados, evidencia
// insuficiente, errores, Copiar desde la fuente autorizada y documentos
// eliminados.
//   npx tsx scripts/verificar-chat-academico-4d2.ts

import { readFileSync } from 'node:fs'
import type { SupabaseClient } from '@supabase/supabase-js'
import { atenderDocumentoAcademico, esIntencionAcademica, referenteDeConversacion, resolverSolicitudAcademica, textoDeDocumentoAcademico, type EntradaResolucion } from '../lib/asistente/documentoAcademicoChat'
import { extraerArchivos, mensajeDeRespuesta } from '../lib/asistente/textoFinalChat'
import { documentoParaHistorial } from '../lib/asistente/documentos'
import { copiarTextoDiferido } from '../lib/asistente/copiarRespuesta'
import { esArchivoAcademico } from '../lib/asistente/tipos'
import type { ReferenteDocumental, ResultadoDocumentoAcademico, SolicitudDocumentoAcademico } from '../lib/documentGen/generarDocumentoAcademico'

let fallos = 0
let total = 0
function verificar(ok: boolean, nombre: string) {
  total++
  if (!ok) fallos++
  console.log(`${ok ? '✓' : '✗'} ${nombre}`)
}

const u = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`
const D = u(1), G = u(2), C = u(3), ANA = u(4), LUIS = u(5), INS = u(6), P1 = u(7), P2 = u(8), OTRO_G = u(9)
const ALUMNOS = [{ alumno_id: ANA, nombre_completo: 'Ana López Pérez' }, { alumno_id: LUIS, nombre_completo: 'Luis Ramírez Soto' }]
const PERIODOS = [{ id: P1, nombre: 'Primer Trimestre', numero_periodo: 1 }, { id: P2, nombre: 'Segundo Trimestre', numero_periodo: 2 }]
const entidades = (o: Partial<EntradaResolucion['clasificacion']['entidades_resueltas']> = {}) => ({ alumno_id: null, alumno_nombre_detectado: null, alumno_ambiguo: false, opciones_alumno_ambiguo: [], ...o })
const entrada = (o: Partial<EntradaResolucion> & { ent?: Parameters<typeof entidades>[0]; periodo?: string | null; conInfo?: boolean } = {}): EntradaResolucion => ({
  intencion: 'ficha_descriptiva', grupoId: G, cicloEscolarId: C, alumnos: ALUMNOS, alumnoEnPantalla: null, periodos: PERIODOS, referente: null,
  clasificacion: { entidades_resueltas: entidades(o.ent), periodo_documento_academico: o.periodo ?? null, con_informacion_disponible: o.conInfo ?? false },
  ...o,
})
const REF: ReferenteDocumental = { version: 1, tipo: 'ficha_descriptiva', grupoId: G, cicloEscolarId: C, alumnoId: LUIS, inscripcionId: INS, alcance: { tipo: 'periodo', id: P2 }, clave: 'a'.repeat(64), numero: 2 }

;(async () => {
  // 1. Enrutamiento y resolución contextual.
  verificar(['ficha_descriptiva', 'reporte_evaluacion_alumno', 'reporte_evaluacion_grupo'].every(esIntencionAcademica) && !esIntencionAcademica('consultar_resultados_alumno'), '1a. Las tres solicitudes académicas se enrutan al motor; las consultas de resultados no')
  const r1 = resolverSolicitudAcademica(entrada({ ent: { alumno_id: ANA, alumno_nombre_detectado: 'Ana' } }))
  const r2 = resolverSolicitudAcademica(entrada({ intencion: 'reporte_evaluacion_alumno', ent: { alumno_id: ANA }, periodo: 'primer trimestre' }))
  const r3 = resolverSolicitudAcademica(entrada({ intencion: 'reporte_evaluacion_grupo', periodo: 'el segundo trimestre' }))
  verificar(r1.tipo === 'solicitud' && r1.solicitud.tipo === 'ficha_descriptiva' && r1.solicitud.alumnoId === ANA && r1.solicitud.alcance.tipo === 'ciclo' && r1.sujeto === 'Ana López Pérez'
    && r2.tipo === 'solicitud' && r2.solicitud.tipo === 'reporte_individual' && r2.solicitud.alcance.tipo === 'periodo' && (r2.solicitud.alcance as { id: string }).id === P1
    && r3.tipo === 'solicitud' && r3.solicitud.tipo === 'reporte_grupal' && r3.solicitud.alumnoId === null && (r3.solicitud.alcance as { id: string }).id === P2, '1b. Ficha (ciclo por omisión), reporte individual del primer trimestre y reporte grupal del segundo trimestre')
  const amb = resolverSolicitudAcademica(entrada({ ent: { alumno_ambiguo: true, opciones_alumno_ambiguo: ['Ana López Pérez', 'Ana Ruiz'] } }))
  const ajeno = resolverSolicitudAcademica(entrada({ ent: { alumno_nombre_detectado: 'Pedro' }, alumnoEnPantalla: { alumno_id: ANA, nombre: 'Ana López Pérez' } }))
  verificar(amb.tipo === 'pregunta' && amb.texto.includes('Ana Ruiz') && ajeno.tipo === 'pregunta' && ajeno.texto.includes('«Pedro»'), '1c. Alumno ambiguo o nombrado y fuera del grupo: pregunta (nunca elige uno arbitrario, ni el de pantalla)')
  const pantalla = resolverSolicitudAcademica(entrada({ alumnoEnPantalla: { alumno_id: ANA, nombre: 'Ana López Pérez' }, referente: REF }))
  const porReferente = resolverSolicitudAcademica(entrada({ intencion: 'reporte_evaluacion_alumno', referente: REF }))
  verificar(pantalla.tipo === 'solicitud' && pantalla.solicitud.alumnoId === ANA && porReferente.tipo === 'solicitud' && porReferente.solicitud.alumnoId === LUIS && (porReferente.solicitud.alcance as { id: string }).id === P2 && porReferente.etiquetaAlcance === 'Segundo Trimestre', '1d. «Su ficha»: alumno en pantalla; si no, el referente persistido de la conversación (alumno y periodo)')
  const otroGrupo = resolverSolicitudAcademica(entrada({ referente: { ...REF, grupoId: OTRO_G } }))
  const sinGrupo = resolverSolicitudAcademica(entrada({ grupoId: null, ent: { alumno_id: ANA } }))
  verificar(otroGrupo.tipo === 'pregunta' && otroGrupo.texto.includes('¿De qué alumno') && sinGrupo.tipo === 'pregunta' && sinGrupo.texto.includes('grupo activo'), '1e. Referente de otro grupo ignorado; sin grupo activo, se pide')
  const malPeriodo = resolverSolicitudAcademica(entrada({ ent: { alumno_id: ANA }, periodo: 'quinto bimestre' }))
  const cicloExplicito = resolverSolicitudAcademica(entrada({ ent: { alumno_id: ANA }, periodo: 'todo el ciclo escolar', referente: REF }))
  const expresa = resolverSolicitudAcademica(entrada({ ent: { alumno_id: ANA }, conInfo: true }))
  verificar(malPeriodo.tipo === 'pregunta' && malPeriodo.texto.includes('Primer Trimestre, Segundo Trimestre') && cicloExplicito.tipo === 'solicitud' && cicloExplicito.solicitud.alcance.tipo === 'ciclo' && expresa.tipo === 'solicitud' && expresa.solicitud.conDocumentoAunSinEvidencia === true, '1f. Periodo inexistente: pregunta con los reales (no inventa); «todo el ciclo» explícito gana al referente; solicitud expresa con la información disponible')

  // 2. Atención: tarjetas sin URL ni texto, historial del servidor.
  const referente = { ...REF, alumnoId: ANA, numero: 1 }
  const listo = (extra: Partial<Extract<ResultadoDocumentoAcademico, { estado: 'listo' }>> = {}): ResultadoDocumentoAcademico => ({
    estado: 'listo', referente,
    valoracion: { estado: 'completa', origen: 'generada', numero: 1, reutilizada: false, suficiencia: 'suficiente' },
    archivos: {
      pdf: { archivoId: u(501), ruta: `${D}/academicos/x.pdf`, nombre: 'Ficha descriptiva - Ana López Pérez.pdf', tamanoBytes: 1000, formato: 'pdf', reutilizado: false },
      word: { archivoId: u(502), ruta: `${D}/academicos/x.docx`, nombre: 'Ficha descriptiva - Ana López Pérez.docx', tamanoBytes: 900, formato: 'word', reutilizado: false },
    },
    texto: 'FICHA DESCRIPTIVA\nTEXTO ACADÉMICO COMPLETO', historial: { tipo: 'Ficha descriptiva', titulo: 'Ficha descriptiva - Ana López Pérez', grado: '3', grupo: 'A', archivoId: u(501), archivoFormato: 'pdf' }, costo: null, ...extra,
  })
  const inserciones: Record<string, unknown>[] = []
  let codigoHistorial: string | null = null
  const sbDocente = { from: () => ({ insert: async (fila: Record<string, unknown>) => { inserciones.push(fila); return { error: codigoHistorial ? { code: codigoHistorial, message: 'duplicado' } : null } } }) } as unknown as SupabaseClient
  const solicitudes: SolicitudDocumentoAcademico[] = []
  const ctx = (res: ResultadoDocumentoAcademico | Error) => ({ sbDocente, docenteId: D, generar: async (s: SolicitudDocumentoAcademico) => { solicitudes.push(s); if (res instanceof Error) throw res; return res } })
  const resolucion = r1 as Extract<typeof r1, { tipo: 'solicitud' }>
  const resp = await atenderDocumentoAcademico(resolucion, ctx(listo()))
  const { archivos } = extraerArchivos(resp)
  const msg = mensajeDeRespuesta(resp)
  verificar(solicitudes[0].docenteId === D && solicitudes[0].alumnoId === ANA && archivos?.length === 2 && archivos.every((a) => a.url === '' && !a.urlVer && !!a.archivoId && a.referente?.clave === REF.clave && esArchivoAcademico(a)) && archivos[1].tipo === 'word', '2a. Tarjetas PDF y Word con archivoId y referente; sin URL firmada persistida')
  verificar(!resp.includes('TEXTO ACADÉMICO') && !resp.includes('DOCUMENTO_CONTENIDO') && !msg?.contenidoDocumento && msg!.texto.startsWith('Listo. Ficha descriptiva de Ana López Pérez') && documentoParaHistorial(msg!.texto, { archivos, contenidoOriginal: msg?.contenidoDocumento }) === null, '2b. El texto académico no viaja en la conversación; el cliente no duplica el historial')
  verificar(inserciones.length === 1 && inserciones[0].contenido === 'FICHA DESCRIPTIVA\nTEXTO ACADÉMICO COMPLETO' && inserciones[0].archivo_id === u(501) && inserciones[0].origen === 'archivo' && inserciones[0].user_id === D, '2c. Historial guardado por el servidor (fuente autorizada del texto) vinculado al PDF')
  codigoHistorial = '23505'
  const reuso = await atenderDocumentoAcademico(resolucion, ctx(listo({ valoracion: { estado: 'completa', origen: 'generada', numero: 1, reutilizada: true, suficiencia: 'parcial' } })))
  codigoHistorial = null
  verificar(reuso.includes('Es la versión vigente') && reuso.includes('información disponible aún es limitada') && extraerArchivos(reuso).archivos?.length === 2, '2d. Reutilización: avisa que es la versión vigente; el historial no se duplica (registro único por archivo)')
  const n0 = inserciones.length
  const sinEv = await atenderDocumentoAcademico(resolucion, ctx({ estado: 'sin_evidencia', referente, explicacion: 'x', faltantes: ['resultados confirmados de algún proyecto', 'registros de asistencia'], costo: null }))
  verificar(!sinEv.includes('[[DOCUMENTO_ARCHIVO') && sinEv.includes('hacen falta resultados confirmados de algún proyecto y registros de asistencia') && sinEv.includes('no indica un desempeño bajo') && sinEv.includes('solo con la información disponible') && inserciones.length === n0, '2e. Evidencia insuficiente: explica qué falta, ofrece el documento con lo disponible, sin tarjeta ni historial')
  const errCtx = await atenderDocumentoAcademico(resolucion, ctx({ estado: 'error', etapa: 'contexto', mensaje: 'No encontré a ese alumno inscrito en el grupo y ciclo activos.', recuperable: false, referente: null, costo: null }))
  const errArch = await atenderDocumentoAcademico(resolucion, ctx({ estado: 'error', etapa: 'archivos', mensaje: 'Storage', recuperable: true, referente, costo: null }))
  const excepcion = await atenderDocumentoAcademico(resolucion, ctx(new Error('red')))
  verificar(errCtx === 'No encontré a ese alumno inscrito en el grupo y ciclo activos.' && errArch.includes('lo ya avanzado se conserva') && !errArch.includes('[[DOCUMENTO_ARCHIVO') && excepcion.includes('No pude preparar') && inserciones.length === n0, '2f. Errores de contexto, de archivos (recuperable) y excepciones: mensaje claro, nunca una tarjeta incompleta')

  // 3. Referente persistido y recuperable al reabrir la conversación.
  let consultas = 0
  const sbMensajes = (filas: unknown[]) => ({ from: () => { consultas++; const q = { select: () => q, eq: () => q, order: () => q, limit: async () => ({ data: filas, error: null }) }; return q } }) as unknown as SupabaseClient
  const recuperado = await referenteDeConversacion(sbMensajes([{ contenido: { archivos: [{ tipo: 'pdf' }] } }, { contenido: { archivos: [{ referente: { ...REF, clave: 'mala' } }] } }, { contenido: { archivos: [{ referente: REF }] } }]), u(77))
  const sinConversacion = await referenteDeConversacion(sbMensajes([]), 'no-uuid')
  verificar(recuperado?.alumnoId === LUIS && recuperado.numero === 2 && sinConversacion === null && consultas === 1, '3. Referente recuperado desde mensajes_chat (el más reciente válido); referentes corruptos ignorados')

  // 4. Copiar: fuente autorizada y documentos eliminados.
  const sbArchivo = (fila: unknown) => ({ from: () => { const q = { select: () => q, eq: () => q, limit: () => q, maybeSingle: async () => ({ data: fila, error: null }) }; return q } }) as unknown as SupabaseClient
  const hist = sbArchivo({ contenido: 'TEXTO DEL HISTORIAL' })
  const rutaAcad = `${D}/academicos/${G}/${INS}/ficha-descriptiva-v1-a-b.pdf`
  const t1 = await textoDeDocumentoAcademico(sbArchivo({ docente_id: D, ruta: rutaAcad, estado: 'activo' }), hist, D, u(501))
  const t2 = await textoDeDocumentoAcademico(sbArchivo({ docente_id: D, ruta: rutaAcad, estado: 'eliminando' }), hist, D, u(501))
  const t3 = await textoDeDocumentoAcademico(sbArchivo(null), hist, D, u(501))
  const t4 = await textoDeDocumentoAcademico(sbArchivo({ docente_id: D, ruta: `${D}/1700-planeacion.pdf`, estado: 'activo' }), hist, D, u(501))
  const t5 = await textoDeDocumentoAcademico(sbArchivo({ docente_id: D, ruta: rutaAcad, estado: 'activo' }), sbArchivo(null), D, u(501))
  verificar(t1.ok && t1.texto === 'TEXTO DEL HISTORIAL' && !t2.ok && t2.estado === 410 && t2.mensaje === 'Este documento ya no está disponible. Si lo necesitas, pídelo de nuevo en el Chat.' && !t3.ok && t3.estado === 404 && !t4.ok && t4.estado === 404 && !t5.ok && t5.estado === 410, '4a. Copiar: solo texto de un archivo académico propio y activo; eliminado → «ya no está disponible»; ajeno o no académico → no encontrado')
  const escrito: unknown[] = []
  class ClipboardItemFalso { constructor(public datos: Record<string, Promise<Blob>>) {} }
  const entorno = (conItem: boolean) => ({ isSecureContext: true, ...(conItem ? { ClipboardItem: ClipboardItemFalso } : {}), navigator: { clipboard: { write: async (items: unknown[]) => { const b = await (items[0] as ClipboardItemFalso).datos['text/plain']; escrito.push(await b.text()) }, writeText: async (t: string) => { escrito.push(t) } } } })
  const c1 = await copiarTextoDiferido(async () => 'TEXTO', entorno(true) as never)
  const c2 = await copiarTextoDiferido(async () => null, entorno(true) as never)
  const c3 = await copiarTextoDiferido(async () => 'OTRO', entorno(false) as never)
  verificar(c1 === 'copiado' && c2 === 'no_disponible' && c3 === 'copiado' && escrito.join('|') === 'TEXTO|OTRO', '4b. Copiar en el mismo toque (ClipboardItem con promesa, compatible con Safari) o con writeText; sin texto → no disponible')
  // Etapa 3: un fallo pasajero nunca se presenta como documento eliminado.
  const sbFalla = { from: () => { const q = { select: () => q, eq: () => q, limit: () => q, maybeSingle: async () => ({ data: null, error: { message: 'conexión' } }) }; return q } } as unknown as SupabaseClient
  const t6 = await textoDeDocumentoAcademico(sbFalla, hist, D, u(501))
  const t7 = await textoDeDocumentoAcademico(sbArchivo({ docente_id: D, ruta: rutaAcad, estado: 'activo' }), sbFalla, D, u(501))
  const c4 = await copiarTextoDiferido(async () => { throw new Error('red') }, entorno(true) as never)
  const c5 = await copiarTextoDiferido(async () => { throw new Error('red') }, entorno(false) as never)
  const panelCopiar = readFileSync('components/Asistente/AsistentePanel.tsx', 'utf-8')
  const recuperacion = readFileSync('lib/asistente/recuperacionArchivo.ts', 'utf-8')
  verificar(!t6.ok && t6.estado === 503 && !t7.ok && t7.estado === 503 && t6.mensaje.startsWith('No se pudo abrir el documento en este momento') && c4 === 'fallo' && c5 === 'fallo' && panelCopiar.includes('{MENSAJE_DOCUMENTO_NO_DISPONIBLE}') && /status === 404 \|\| r\.status === 410\) return null/.test(recuperacion) && recuperacion.includes("throw new Error(`estado ${r.status}`)"),
    'E3. Copiar: un fallo de consulta o de red es pasajero (503 / «No se pudo copiar»), nunca «ya no está disponible»; la tarjeta usa el mensaje único')

  // 5. Tarjeta y clasificador.
  const panel = readFileSync('components/Asistente/AsistentePanel.tsx', 'utf-8')
  const clasificador = readFileSync('lib/clasificadorNivel0.ts', 'utf-8')
  verificar(esArchivoAcademico({ tipoDocumento: 'reporte_grupal', archivoId: u(1) }) && !esArchivoAcademico({ tipoDocumento: 'planeacion', archivoId: u(1) }) && !esArchivoAcademico({ tipoDocumento: 'ficha_descriptiva' }) && panel.includes('const ocultarPorVencido = academico ||') && panel.includes("esArchivoAcademico(m.archivo)"), '5a. Tarjeta académica: Ver/Descargar siempre por recuperación autenticada (sin URL guardada ni Compartir) y visible sin URL')
  verificar(clasificador.includes('"reporte_evaluacion_alumno" | "reporte_evaluacion_grupo"') && clasificador.includes('"periodo_documento_academico": string | null') && clasificador.includes('DISTINGUE: preguntar "¿cómo va?"'), '5b. Clasificador: reportes individual y grupal, periodo textual y distinción con las consultas de resultados')

  // 9. Encabezado de una versión nueva (sin IA): una solicitud normal que crea
  // una versión posterior a la primera lo dice; la primera, la reutilización
  // y el ajuste real conservan su mensaje.
  const val = (o: Partial<Extract<ResultadoDocumentoAcademico, { estado: 'listo' }>['valoracion']>) => listo({ valoracion: { estado: 'completa', origen: 'generada', numero: 1, reutilizada: false, suficiencia: 'suficiente', ...o } })
  const enc = (t: string) => t.split('\n')[0]
  const v1 = enc(await atenderDocumentoAcademico(resolucion, ctx(val({}))))
  const v2 = enc(await atenderDocumentoAcademico(resolucion, ctx(val({ numero: 2 }))))
  const v2Reuso = enc(await atenderDocumentoAcademico(resolucion, ctx(val({ numero: 2, reutilizada: true }))))
  const v3Ajuste = enc(await atenderDocumentoAcademico(resolucion, ctx(val({ numero: 3, origen: 'ajuste_docente', ajuste: 'aplicado' }))))
  const v4Regenerada = enc(await atenderDocumentoAcademico(resolucion, ctx(val({ numero: 4, ajuste: 'aplicado' }))))
  verificar(v1 === 'Listo. Ficha descriptiva de Ana López Pérez — ciclo escolar (evidencias hasta hoy).' && !/Generé|versión/.test(v1), '9a. Primera ficha (v1): «Listo. Ficha descriptiva…», sin anunciar versión nueva')
  verificar(v2 === 'Listo. Generé una nueva ficha descriptiva de Ana López Pérez con los datos actuales — ciclo escolar (evidencias hasta hoy) (versión 2).', '9b. Solicitud normal que crea la v2: «Generé una nueva ficha … con los datos actuales … (versión 2)»')
  verificar(v2Reuso.includes('Es la versión vigente') && !v2Reuso.includes('Generé'), '9c. Solicitud reutilizada: sigue siendo la versión vigente, sin mensaje de versión nueva')
  verificar(v3Ajuste === 'Listo. Ajusté la ficha descriptiva de Ana López Pérez — ciclo escolar (evidencias hasta hoy) (versión 3).' && v4Regenerada === 'Listo. Generé una nueva ficha descriptiva de Ana López Pérez con los datos actuales — ciclo escolar (evidencias hasta hoy) (versión 4).', '9d. Ajuste real: «Ajusté… (versión 3)»; ajuste pedido con datos cambiados (origen generada): «Generé una nueva…»')
  const grupal = r3 as Extract<typeof r3, { tipo: 'solicitud' }>
  const g2 = enc(await atenderDocumentoAcademico(grupal, ctx(listo({ valoracion: { estado: 'completa', origen: 'generada', numero: 2, reutilizada: false, suficiencia: 'suficiente' } }))))
  verificar(/^Listo\. Generé un nuevo reporte de evaluación del grupo 3° A con los datos actuales — .+ \(versión 2\)\.$/.test(g2), `9e. Reporte grupal v2: «Generé un nuevo reporte…» (${g2})`)

  console.log(`\n${total - fallos}/${total} verificaciones correctas`)
  if (fallos) process.exit(1)
})()
