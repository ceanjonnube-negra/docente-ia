// Referente oficial de un turno anterior — sin red, base ni IA. Cualquier
// fuente oficial confirmada de la conversación (vigilancia o consulta
// ordinaria) es referente de una anáfora; la evidencia se reconstruye con las
// unidades exactas de la versión citada (validadas), sin sustituir versiones;
// la suficiencia depende de lo que se pregunta; un nombre explícito manda.
//   npx tsx scripts/verificar-referente-oficial-anterior.ts

export {}

import { readFileSync } from 'node:fs'
import { resolverReferencia, type MensajeReferente } from '../lib/vigilancia/consultaNormativa'
import { referentesNormativosDelHistorial, referenciaOficialMasReciente } from '../lib/asistente/referentesNormativos'
import { evidenciaDeUnidades, refiereFuenteAnterior, resolverMenciones, type DocumentoReferencia, type UnidadReferencia } from '../lib/vigilancia/referencias/consulta'
import { leerFuenteConfirmada, type FuenteNormativa, type FuenteReferenciaOficial } from '../lib/asistente/fuentesConfirmadas'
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

console.log(`\n${total - fallos}/${total} verificaciones correctas`)
if (fallos) process.exit(1)
