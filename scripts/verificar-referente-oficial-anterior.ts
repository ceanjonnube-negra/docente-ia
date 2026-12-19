// Referente oficial de un turno anterior — sin red, base ni IA. Cualquier
// fuente oficial confirmada de la conversación (vigilancia o consulta
// ordinaria) es referente de una anáfora; la evidencia se reconstruye con las
// unidades exactas de la versión citada (validadas), sin sustituir versiones;
// la suficiencia depende de lo que se pregunta; un nombre explícito manda.
// Enlaces: contrato común de disponibilidad y respuesta directa a la
// solicitud exclusiva del enlace de un referente inequívoco.
//   npx tsx scripts/verificar-referente-oficial-anterior.ts

export {}

import { readFileSync } from 'node:fs'
import { isDeepStrictEqual } from 'node:util'
import { resolverReferencia, type MensajeReferente } from '../lib/vigilancia/consultaNormativa'
import { referentesNormativosDelHistorial, referenciaOficialMasReciente } from '../lib/asistente/referentesNormativos'
import { evidenciaDeUnidades, fuenteDeEnlace, referenteDeEnlace, refiereFuenteAnterior, resolverMenciones, soloPideEnlace, textoEnlaceOficial, type DocumentoReferencia, type UnidadReferencia } from '../lib/vigilancia/referencias/consulta'
import { avisoEnlacesVerificados, leerFuenteConfirmada, type FuenteNormativa, type FuenteReferenciaOficial } from '../lib/asistente/fuentesConfirmadas'
import { fuenteNormativaDe, paqueteParaModelo, type Paquete } from '../lib/vigilancia/consultaNormativa'
import { extraerFuentesConfirmadas, marcadorFuentesConfirmadas } from '../lib/asistente/textoFinalChat'
import { evidenciaSolicitudArchivo } from '../lib/asistente/documentos'
import type { MensajeConversacion } from '../lib/asistente/tipos'

let fallos = 0
let total = 0
function verificar(ok: boolean, nombre: string) {
  total++
  if (!ok) fallos++
  console.log(`${ok ? '✓' : '✗'} ${nombre}`)
}

const DOC = '3b838f42-7bab-4786-aa5f-78023032d5bd', V1 = 'aac4c523-6ddc-463f-a89a-ce4ba0ad63b6', V2 = 'bbc4c523-6ddc-463f-a89a-ce4ba0ad63b6'
const referencia = (extra: Partial<FuenteReferenciaOficial> = {}): FuenteReferenciaOficial => ({ tipo: 'referencia_oficial', documentoId: DOC, versionId: V1, titulo: 'Plan de Estudio para la educación preescolar, primaria y secundaria 2022 (edición SEP 2024)', url: 'https://educacionbasica.sep.gob.mx/wp-content/uploads/2024/06/Plan-de-Estudio-ISBN-ELECTRONICO.pdf', vigencia: 'desconocida', consultada: true, unidades: ['plan-8.1-apartados', 'plan-8.1-2'], sucesor: null, consultadoEn: '2026-12-19T05:41:58.347Z', ...extra })
const normativa = { tipo: 'normativa', novedadId: '11111111-1111-4111-8111-111111111111', documentoId: '22222222-2222-4222-8222-222222222222', versionId: '33333333-3333-4333-8333-333333333333', entregaId: null, titulo: 'Acuerdo del ISSSTE', url: 'https://www.dof.gob.mx/x', consultadoEn: '2026-12-19T05:00:00.000Z' } as unknown as FuenteNormativa
const TURNO2 = '¿En qué documento oficial se establece lo que me acabas de explicar? Compárteme el enlace directo y dime en qué apartado puedo consultarlo.'

// 1. Anáfora con referentes mixtos: gana la fuente oficial más reciente.
const conRef: MensajeReferente[] = [{ rol: 'asistente', fuenteNormativa: normativa }, { rol: 'asistente', referenciaOficial: referencia() }]
const conNorm: MensajeReferente[] = [{ rol: 'asistente', referenciaOficial: referencia() }, { rol: 'asistente', fuenteNormativa: normativa }]
const r1 = resolverReferencia(conRef, { tipo: 'anafora' }), r2 = resolverReferencia(conNorm, { tipo: 'anafora' })
verificar(r1.estado === 'referencia' && r1.referencia.documentoId === DOC && r2.estado === 'resuelta' && r2.objetivo.versionId === normativa.versionId,
  '1a. Anáfora: la fuente oficial más reciente gana, sea de una consulta ordinaria (referencia) o de vigilancia (normativa)')
const conLista: MensajeReferente[] = [{ rol: 'asistente', referenciaOficial: referencia() }, { rol: 'asistente', opciones: [{ novedadId: null, documentoId: null, versionId: V2, entregaId: null }, { novedadId: null, documentoId: null, versionId: V1, entregaId: null }] }]
const r3 = resolverReferencia(conLista, { tipo: 'anafora' }), r4 = resolverReferencia([], { tipo: 'anafora' }), r5 = resolverReferencia(conRef, { tipo: 'ordinal', n: 1 })
verificar(r3.estado === 'ambigua' && r4.estado === 'no_encontrada' && r4.motivo.startsWith('No hay una publicación oficial previa') && r5.estado === 'no_encontrada',
  '1b. Una lista posterior sigue siendo ambigua; sin ninguna fuente oficial, «no hay publicación previa»; los ordinales no cambian')

// 2. Una sola lista ordenada en el cliente (más reciente primero).
const m = (id: string, fuentes: unknown[]): MensajeConversacion => ({ id, rol: 'asistente', texto: 'x', fuentesConfirmadas: fuentes } as unknown as MensajeConversacion)
const lista = referentesNormativosDelHistorial([m('a', [normativa]), m('b', [referencia(), referencia({ consultada: false, unidades: [], documentoId: '44444444-4444-4444-8444-444444444444' })])])
verificar(lista.length === 3 && 'referencia' in lista[0] && 'fuente' in lista[2] && referenciaOficialMasReciente(lista)?.documentoId === DOC
  && referenciaOficialMasReciente(referentesNormativosDelHistorial([m('b', [referencia()]), m('a', [normativa])])) === null,
  '2a. referentesNormativosDelHistorial incluye las referencias oficiales en el mismo orden; la más reciente solo si lo último es una referencia')
verificar(referenciaOficialMasReciente([{ referencia: { ...referencia(), documentoId: 'no-uuid' } }]) === null && leerFuenteConfirmada({ ...referencia(), unidades: Array(13).fill('u') }) === null
  && referenciaOficialMasReciente([{ referencia: { ...referencia(), url: 'http://inseguro' } }]) === null,
  '2b. El servidor lee el referente con el lector estricto: ids, enlace https y unidades acotadas; lo inválido se descarta')

// 3. Reconstrucción por unidades exactas de la versión citada.
const plan: DocumentoReferencia = { id: DOC, identidad: 'ref:sep:plan-de-estudio-2022', versionId: V1, storageRuta: 'sha256/aa/' + 'a'.repeat(64), titulo: referencia().titulo, url: referencia().url, nombres: ['Plan de Estudio 2022'], fases: [2, 3, 4, 5, 6], niveles: [], entidad: null, tipoActo: 'plan', vigencia: 'desconocida', sucesor: null, anexos: [] }
const unidades: UnidadReferencia[] = [
  { id: 'plan-8.1-apartados', encabezado: '8 Organización curricular › 8.1 Ejes articuladores del currículo', texto: 'Apartados de «8.1 Ejes articuladores del currículo»: 8.1.1 Inclusión; 8.1.2 Pensamiento crítico; 8.1.3 Interculturalidad crítica; 8.1.4 Igualdad de género; 8.1.5 Vida saludable; 8.1.6 Apropiación de las culturas a través de la lectura y la escritura; 8.1.7 Artes y experiencias estéticas.' },
  { id: 'plan-8.1-2', encabezado: '8 Organización curricular › 8.1 Ejes articuladores del currículo', texto: 'Los ejes articuladores conectan los contenidos de las disciplinas con la realidad de las y los estudiantes.' },
  { id: 'plan-8.2-1', encabezado: '8 Organización curricular › 8.2 Campos formativos', texto: 'Los campos formativos integran disciplinas.' },
]
const e1 = evidenciaDeUnidades(TURNO2, referencia(), plan, unidades, V1)
verificar(e1.exactas === 2 && e1.fragmentos.map((f) => f.unidad.id).join(',') === 'plan-8.1-apartados,plan-8.1-2' && e1.suficiente && !e1.versionPosterior && e1.fragmentos.every((f) => f.documento.versionId === V1),
  '3a. El turno real: se reconstruyen las unidades exactas citadas (apartado = su encabezado), evidencia suficiente, misma versión')
const e2 = evidenciaDeUnidades(TURNO2, referencia({ unidades: ['plan-8.1-apartados', 'unidad-de-otra-version'] }), plan, unidades, V1)
verificar(e2.exactas === 1 && e2.descartadas === 1 && !e2.fragmentos.some((f) => f.unidad.id === 'unidad-de-otra-version'),
  '3b. Una unidad que no pertenece a la versión citada se descarta (nunca se inventa)')
const e3 = evidenciaDeUnidades(TURNO2, referencia({ versionId: V1 }), plan, unidades, V2)
verificar(e3.versionPosterior && e3.fragmentos.every((f) => f.documento.versionId === V1),
  '3c. Con una versión posterior registrada, la evidencia sigue siendo la de la versión citada (se informa, no se sustituye)')
const e4 = evidenciaDeUnidades('¿Y qué dice ese documento sobre la evaluación formativa?', referencia(), plan, unidades, V1)
const e5 = evidenciaDeUnidades('¿Sigue vigente ese documento?', referencia(), plan, unidades, V1)
const e6 = evidenciaDeUnidades('¿Dónde dice lo anterior sobre los campos formativos?', referencia(), plan, unidades, V1)
verificar(!e4.suficiente && !e5.suficiente && e6.suficiente && e6.fragmentos.some((f) => f.unidad.id === 'plan-8.2-1'),
  '3d. La suficiencia depende de lo que se pregunta: un tema que la evidencia no cubre o una vigencia no confirmada no bastan; un tema del mismo documento se recupera de él')
const e7 = evidenciaDeUnidades(TURNO2, referencia({ unidades: [] }), plan, unidades, V1)
verificar(e7.fragmentos.length === 0 && !e7.suficiente, '3e. Sin unidades citadas ni tema propio: no hay evidencia suficiente (se usa la recuperación o la consulta oficial)')

// 4. Continuidad y referente explícito.
const catalogo = [plan, { ...plan, id: '55555555-5555-4555-8555-555555555555', identidad: 'ref:dof:5703099', titulo: 'Acuerdo número 10/09/23 por el que se establecen las normas generales para la evaluación', nombres: ['Acuerdo número 10/09/23', 'Acuerdo 10/09/23'], tipoActo: 'acuerdo' }]
verificar(refiereFuenteAnterior(TURNO2) && refiereFuenteAnterior('¿En qué apartado de ese documento viene?') && !refiereFuenteAnterior('¿Cuáles son los campos formativos?')
  && resolverMenciones('¿Y en el Acuerdo 10/09/23 dónde se establece lo que me acabas de explicar?', catalogo).length === 1,
  '4a. Continuación detectada sin IA («lo que me acabas de explicar», «ese documento»); un documento nombrado se identifica como referente explícito')

// 5. Cableado.
const ruta = readFileSync('app/api/chat/route.ts', 'utf-8'), servidor = readFileSync('lib/vigilancia/consultaNormativaServidor.ts', 'utf-8'), consulta = readFileSync('lib/vigilancia/referencias/consulta.ts', 'utf-8')
verificar(/const referente = mencionadosEnMensaje\.length \? null : referenteOficialDelTurno \?\? \(continua \? referenciaOficialMasReciente\(referentesNormativos\) : null\)/.test(ruta)
  && /if \(referencia\.tipo === 'anafora' && local\.tipo === 'nombre'\) referencia = local/.test(servidor),
  '5a. El referente explícito del docente manda (nombre en el mensaje); la anáfora usa la fuente oficial más reciente')
verificar(/if \(preparacion\.tipo === 'referencia'\) referenteOficialDelTurno = preparacion\.referencia/.test(ruta) && /if \(resolucion\.estado === 'referencia'\) return \{ tipo: 'referencia'/.test(servidor)
  && /r\?\.tipo === 'referencia_oficial'\) \{ mensajes\.push\(\{ rol: 'asistente', referenciaOficial: r \}\)/.test(servidor),
  '5b. La anáfora a una referencia ya no termina en la respuesta determinista: la ruta reconstruye su evidencia con la recuperación de referencias')
verificar(/\.from\('versiones_documento'\)\.select\('id, storage_ruta, procedencia'\)\.eq\('id', ref\.versionId\)\.eq\('documento_id', actual\.id\)/.test(consulta) && /const actual = catalogo\.find\(\(d\) => d\.id === ref\.documentoId\)/.test(consulta),
  '5c. Validación en el servidor: documento del catálogo de referencias y versión perteneciente a ese documento')
verificar(/if \(suficiente\) requiereConsultaOficial = false\s+else if \(referente\) requiereConsultaOficial = true/.test(ruta) && /existe una versión posterior registrada del mismo documento \(no se sustituyó\)/.test(ruta)
  && /no indiques páginas/.test(consulta),
  '5d. Memoria primero; si la fuente citada no alcanza, consulta oficial; versión posterior informada; sin páginas inventadas')

// 6. Disponibilidad de enlaces (contrato común) y respuesta directa.
const externa = { tipo: 'oficial_externa', titulo: 'Calendario escolar 2026-2027', url: 'https://www.gob.mx/sep/calendario', consultadoEn: '2026-12-19T05:00:00.000Z' } as const
const aRef = avisoEnlacesVerificados([referencia(), referencia({ documentoId: '44444444-4444-4444-8444-444444444444', titulo: 'Acuerdo número 10/09/23', url: 'https://www.dof.gob.mx/a', consultada: false, unidades: [] })], false)
const aNorm = avisoEnlacesVerificados([normativa], false), aExt = avisoEnlacesVerificados([externa], false)
const asistencia = { tipo: 'asistencia', grupoId: '00eb65c6-fe90-409f-ba80-e36a98f24a53', alumnoId: null, nombre: null, periodo: { tipo: 'dia', desde: null, hasta: '2026-12-19', etiqueta: 'hoy' }, consulta: { categoria: null, nivel: null, ranking: false }, consultadoEn: '2026-12-19T05:00:00.000Z' } as const
const aNada = avisoEnlacesVerificados([asistencia], false), aBusqueda = avisoEnlacesVerificados([], true)
verificar(aRef.includes('disponibles') && aRef.includes(`«${referencia().titulo}» (consultado)`) && aRef.includes('«Acuerdo número 10/09/23» (mencionado)')
  && aNorm.includes('«Acuerdo del ISSSTE» (consultado)') && aExt.includes('«Calendario escolar 2026-2027» (consultado)')
  && ![aRef, aNorm, aExt].some((a) => /https?:/.test(a)),
  '6a. Contrato común: referencias, normativa (vigilancia) y fuentes externas anuncian sus enlaces verificados por título (consultado o mencionado), nunca la URL')
verificar(aNada.includes('NO disponibles') && aBusqueda.includes('NO disponibles') && aBusqueda.includes('solo si su enlace se verifica') && avisoEnlacesVerificados([{ ...normativa, url: undefined, titulo: undefined } as unknown as FuenteNormativa], false).includes('NO disponibles'),
  '6b. Sin enlaces confirmados (datos de módulo, normativa sin enlace, búsqueda aún sin verificar): se declara que no hay enlace disponible')
const pq = { metadatos: { titulo: 'Acuerdo del ISSSTE', url: 'https://www.dof.gob.mx/x', autoridad: null, medio: 'DOF', naturaleza: 'acuerdo', estadoAnalisis: 'confirmado', publicacion: null, entradaEnVigor: null, entradaEnVigorPendiente: null, coberturaTexto: 'valida', disponibilidad: [] }, metadatosEvidencia: [], afirmaciones: [], fragmentos: [], aplicabilidad: { resultado: 'x', condicion: null, noConfirmado: [], condiciones: [] }, estructura: [], ausencias: { enDocumento: [], relacionados: [], noRecuperadas: [], concluyente: true }, listas: [], categorias: { pedidas: [], segmentos: [] }, limites: [], objetivo: { novedadId: null, documentoId: null, versionId: V1, entregaId: null }, version: { vigente: V1 } } as unknown as Paquete
const fn = fuenteNormativaDe(pq, [])
verificar(!paqueteParaModelo(pq).includes('https://') && fn.url === 'https://www.dof.gob.mx/x' && avisoEnlacesVerificados([fn], false).includes('«Acuerdo del ISSSTE» (consultado)'),
  '6c. Consulta normativa: el paquete ya no entrega la URL al modelo; el aviso se calcula con la misma fuente que se emitirá')

const SOLO = ['Compárteme el enlace directo', 'Pásame el link oficial, por favor', '¿Me compartes el enlace oficial del Plan de Estudio 2022?', 'Dame la liga directa de la fuente']
const CON_MAS = [TURNO2, 'Pásame el enlace y explícame el eje de inclusión', '¿Sigue vigente? Compárteme el enlace oficial', 'Compárteme el enlace directo y dime qué dice sobre la evaluación', '¿Cuáles son los campos formativos?']
verificar(SOLO.every((t) => soloPideEnlace(t, resolverMenciones(t, catalogo))) && CON_MAS.every((t) => !soloPideEnlace(t, resolverMenciones(t, catalogo))),
  '6d. Solicitud exclusiva de enlace (también con el documento nombrado) frente a enlace con apartado, explicación, vigencia u otra pregunta')
verificar(['Dame el link de descarga', 'Dame el link', 'Compártemelo en PDF', 'Mándame el archivo'].every((t) => evidenciaSolicitudArchivo(t) === 'solicitud')
  && evidenciaSolicitudArchivo('Compárteme el enlace directo') !== 'solicitud',
  '6e. Las solicitudes reales de descarga y archivo se conservan; el enlace de una fuente no es un archivo')

const historial = [m('a', [normativa]), m('b', [referencia()])]
const refs = referentesNormativosDelHistorial(historial)
const base = { mencionados: [] as DocumentoReferencia[], referentes: refs, delTurno: null }
const unico = referenteDeEnlace({ ...base, ultimoMensaje: [referencia()] })
const dos = referenteDeEnlace({ ...base, ultimoMensaje: [referencia(), { ...externa }] })
const otraVersion = referenteDeEnlace({ ...base, ultimoMensaje: [referencia({ versionId: V2 })] })
const sinFuentes = referenteDeEnlace({ ...base, ultimoMensaje: [] })
const dosNombrados = referenteDeEnlace({ ...base, mencionados: catalogo, ultimoMensaje: [referencia()] })
verificar(!!unico && 'ref' in unico && unico.ref.versionId === V1 && dos === null && otraVersion === null && sinFuentes === null && dosNombrados === null,
  '6f. Referente inequívoco: una sola fuente con enlace en el último mensaje y coincide con el referente; varias, otra versión, ninguna o dos documentos nombrados → flujo ordinario')
const nombrado = referenteDeEnlace({ ...base, mencionados: [catalogo[1]], ultimoMensaje: [referencia()] })
const nombradoCitado = referenteDeEnlace({ ...base, mencionados: [plan], ultimoMensaje: [] })
verificar(!!nombrado && 'mencionado' in nombrado && nombrado.mencionado.id === catalogo[1].id && !!nombradoCitado && 'ref' in nombradoCitado && nombradoCitado.ref.versionId === V1,
  '6g. Un documento nombrado manda: si la conversación ya lo citó se usa esa versión; si no, el documento verificado del catálogo como mencionado')

const ev = evidenciaDeUnidades('Compárteme el enlace directo', referencia(), plan, unidades, V1)
const directa = fuenteDeEnlace({ ...ev, documento: plan }, '2026-12-19T06:00:00.000Z')!
const ev2 = evidenciaDeUnidades('Compárteme el enlace directo', referencia({ versionId: V1, unidades: ['ajena-1'] }), { ...plan }, unidades, V2)
const sinUnidades = fuenteDeEnlace({ ...ev2, documento: plan }, '2026-12-19T06:00:00.000Z')!
verificar(directa.url === referencia().url && directa.versionId === V1 && directa.consultada && directa.unidades.join(',') === 'plan-8.1-apartados,plan-8.1-2' && directa.vigencia === 'desconocida'
  && !sinUnidades.consultada && sinUnidades.unidades.length === 0 && sinUnidades.versionId === V1 && ev2.versionPosterior,
  '6h. Respuesta directa: misma URL, versión, vigencia y unidades exactas del referente (metadata del servidor); unidades ajenas no se arrastran y la versión citada no se sustituye')
const texto = textoEnlaceOficial(directa, false), textoPosterior = textoEnlaceOficial({ ...directa, vigencia: 'derogada' }, true)
verificar(texto.includes(referencia().titulo) && texto.includes('debajo de esta respuesta') && !/https?:/.test(texto) && !/no puedo/i.test(texto)
  && textoPosterior.includes('versión posterior') && textoPosterior.includes('derogado'),
  '6i. El texto directo remite al enlace presentado debajo, sin URL escrita ni negación; informa versión posterior y derogación')
const persistida = extraerFuentesConfirmadas(`${texto}${marcadorFuentesConfirmadas([directa])}`)
const reabierta = referentesNormativosDelHistorial([...historial, m('c', persistida.fuentesConfirmadas ?? [])])
const otraVez = referenteDeEnlace({ ...base, referentes: reabierta, ultimoMensaje: persistida.fuentesConfirmadas ?? [] })
verificar(persistida.texto === texto && persistida.fuentesConfirmadas?.length === 1 && isDeepStrictEqual(leerFuenteConfirmada(persistida.fuentesConfirmadas[0]), directa)
  && !!otraVez && 'ref' in otraVez && otraVez.ref.versionId === V1 && otraVez.ref.unidades.length === 2,
  '6j. Persistencia y reapertura: la fuente viaja por fuentesConfirmadas, se relee con el lector estricto y sigue siendo el referente (misma versión y unidades)')

// 7. Cableado del contrato y de la respuesta directa.
const sistema = readFileSync('lib/asistente/sistemaChat.ts', 'utf-8')
verificar(/- \$\{avisoEnlacesVerificados\(normativaDelTurno \? \[fuenteNormativaDe\(normativaDelTurno\.paquete, \[\]\)\] : fuentesDelTurno, requiereConsultaOficial\)\}/.test(ruta)
  && /figura en los «Enlaces oficiales verificados» del turno/.test(sistema) && /nunca niegues que está disponible/.test(sistema) && /sin sugerir sitios, portales ni personas/.test(sistema),
  '7a. El aviso se declara en FUENTES REALES DE INFORMACIÓN EN ESTE TURNO con las fuentes que se emitirán; el prompt pide reconocerlas sin negarlas ni sugerir alternativas')
verificar(/if \(turnoConReferencias && catalogo\.length && soloPideEnlace\(/.test(ruta) && /return respuestaTexto\(`\$\{textoEnlaceOficial\(directa\.fuente, directa\.versionPosterior\)\}\$\{marcadorFuentesConfirmadas\(\[directa\.fuente\]\)\}`\)/.test(ruta),
  '7b. La respuesta directa solo en turnos de referencias (sin archivo, edición ni imagen) y con el protocolo de fuentesConfirmadas')

console.log(`\n${total - fallos}/${total} verificaciones correctas`)
if (fallos) process.exit(1)
