// Estructura jurídica y presentación de la consulta normativa (texto-oficial-3,
// sin IA ni red): instrumentos de una publicación (dictamen frente a decreto
// aprobado, texto modificado, transitorios propios), encabezados sin falsos
// positivos, selección estructural, enumeraciones oficiales completas, claves
// agrupadas sin marcadores visibles, oraciones dependientes, números con
// letra, pasajes en su lugar, especulación, ausencias literal/conceptual/
// insuficiente, resolución documental (publicación nombrada frente a
// anáfora), intención heredada («el segundo»), fuentes externas verificadas y
// versionado canónico sin respaldo en V2.
//   npx tsx scripts/verificar-consulta-normativa-instrumentos.ts

export {}

process.env.NEXT_PUBLIC_SUPABASE_URL ??= 'https://ficticio.supabase.co'
process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY ??= 'ficticia'

import { readFileSync } from 'node:fs'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import type { SupabaseClient } from '@supabase/supabase-js'
import { leerFuenteOpciones, quitarBloqueFuentes, type FuenteConfirmada } from '../lib/asistente/fuentesConfirmadas'
import { seleccionarFuentesExternas, type Inspeccion } from '../lib/asistente/fuentesExternas'
import { extraerFuentesConfirmadas, marcadorFuentesConfirmadas } from '../lib/asistente/textoFinalChat'
import { FuentesVerificadas } from '../components/Asistente/FuentesVerificadas'
import { construirPaquete, FiltroNormativo, intencionDocumentalNueva, paqueteParaModelo, resolverPorNombre, sinMarcadoresInternos, type Candidato, type DatosPublicacion, type Paquete } from '../lib/vigilancia/consultaNormativa'
import { prepararConsultaNormativa } from '../lib/vigilancia/consultaNormativaServidor'
import { EXTRACTOR, obtenerTextoCanonico, rutaCanonica, sha256, type AlmacenCanonico } from '../lib/vigilancia/textoCanonico'
import { construirPerfil, type PublicacionCentral } from '../lib/vigilancia/entrega'
import { extraerPaginas, referenciaUnidad, segmentar, unirDocumentos, type Unidad } from '../lib/vigilancia/textoOficial'

let fallos = 0
let total = 0
function verificar(ok: boolean, nombre: string) {
  total++
  if (!ok) fallos++
  console.log(`${ok ? '✓' : '✗'} ${nombre}`)
}
const fixture = (n: string) => readFileSync(`scripts/fixtures/vigilancia/${n}`)
const rutaDe = (b: Buffer) => { const h = sha256(b); return `sha256/${h.slice(0, 2)}/${h}` }
function almacenMemoria(inicial: Record<string, { cuerpo: Buffer; tipo: string | null }> = {}) {
  const objetos = new Map(Object.entries(inicial))
  const escrituras: string[] = []
  const almacen: AlmacenCanonico = {
    descargar: async (r) => objetos.get(r) ?? null,
    subir: async (r, cuerpo, tipo) => { if (objetos.has(r)) return 'existente'; objetos.set(r, { cuerpo, tipo }); escrituras.push(r); return 'creado' },
  }
  return { almacen, objetos, escrituras }
}
type Fila = Record<string, unknown>
function baseSimulada(tablas: Record<string, Fila[]>): SupabaseClient {
  const consulta = (filas: Fila[]) => {
    let r = [...filas]
    let limite = Infinity
    const q = {
      select: () => q,
      eq: (c: string, v: unknown) => { r = r.filter((x) => x[c] === v); return q },
      in: (c: string, vs: unknown[]) => { r = r.filter((x) => vs.includes(x[c])); return q },
      not: (c: string, _op: string, v: unknown) => { r = r.filter((x) => (x[c] ?? null) !== v); return q },
      order: (c: string, o?: { ascending?: boolean }) => { r.sort((a, b) => String(a[c]).localeCompare(String(b[c])) * (o?.ascending === false ? -1 : 1)); return q },
      limit: (n: number) => { limite = n; return q },
      maybeSingle: async () => ({ data: r.slice(0, limite)[0] ?? null, error: null }),
      then: (ok: (v: { data: Fila[]; error: null }) => unknown) => Promise.resolve({ data: r.slice(0, limite), error: null }).then(ok),
    }
    return q
  }
  return { from: (t: string) => consulta(tablas[t] ?? []) } as unknown as SupabaseClient
}
const transmitir = (texto: string, pq: Paquete) => { const f = new FiltroNormativo(pq); let s = ''; for (let i = 0; i < texto.length; i += 3) s += f.agregar(texto.slice(i, i + 3)); return { salida: s + f.cerrar(), f } }
const MARCADOR = /\[\s*[AFMLU]\d|\(\s*[AFM]\d+\s*[,;)]|\b[AFM]\d{1,2}\b(?=[,\]])/

// Publicación de gaceta con dos instrumentos (estructura de la gaceta de
// Nayarit del 27/11/2026): sumario, dictamen con su proyecto de decreto y
// transitorios, y el decreto promulgado que modifica una ley (texto
// reformado) y los transitorios de otro decreto, con transitorios propios.
const paginasGaceta = [
  { num: 1, texto: 'Directora: Lic. Ejemplo\nSección Quinta Tomo CCXIX\nSUMARIO\nDECRETO QUE REFORMA, ADICIONA Y DEROGA LA LEY DEL FONDO DE PRUEBA' },
  { num: 2, texto: '2 Periódico Oficial Viernes 27 de Noviembre de 2026\nAl margen un Sello con el Escudo Nacional que dice: Estados Unidos Mexicanos.-\nPoder Legislativo.- Nayarit.\nDictamen con Proyectos de Decreto que reforma el\nartículo 137 de la Constitución Política local.\nI. ANTECEDENTES\nLas comisiones recibieron la iniciativa y la estudiaron con detenimiento durante varias sesiones.\nPROYECTO DE DECRETO QUE REFORMA DIVERSAS DISPOSICIONES DE LA CONSTITUCIÓN LOCAL\nÚNICO. Se reforma el artículo 137 de la Constitución Política local, para quedar como sigue:\nARTÍCULO 137.- Las pensiones tendrán un límite.\nTRANSITORIOS\nPRIMERO. El presente Decreto entrará en vigor al día siguiente de su publicación.\nSEGUNDO. Las pensiones deberán ajustarse al límite en un plazo de cuarenta y cinco días.\nDado en el Recinto Oficial del Congreso, a los treinta días del mes de marzo de dos mil veintiséis.' },
  { num: 3, texto: 'Viernes 27 de Noviembre de 2026 Periódico Oficial 3\nAl margen un Sello con el Escudo Nacional que dice: Estados Unidos Mexicanos.-\nQue el H. Congreso Local, se ha servido dirigirme para su promulgación, el siguiente:\nDECRETO\nEl Congreso del Estado decreta:\nReformar, Adicionar y Derogar diversas disposiciones de la Ley del Fondo de Prueba.\nPRIMERO. Se reforman: el artículo 2; las fracciones II y IV del\nartículo 42; el primer párrafo del\nartículo 59. Se adicionan: un tercer párrafo al\nartículo 3; el artículo 11 Bis. Se derogan: el artículo 67, todos de la Ley del Fondo de Prueba, para\nquedar como sigue:\nArtículo 2.- La Ley del Fondo de Prueba regula las cuentas individuales.\nArtículo 3.- Las aportaciones se depositan cada mes.' },
  { num: 4, texto: '4 Periódico Oficial Viernes 27 de Noviembre de 2026\nSEGUNDO. Se reforman los Transitorios Cuarto y Quinto del Decreto mediante el cual se expidió la Ley del Fondo de Prueba, publicado el 16 de marzo de 2023, para quedar como sigue:\nTRANSITORIOS\nCUARTO. Los derechos generados se reconocerán.\nQUINTO. Las personas trabajadoras en conservación de derechos podrán optar entre los regímenes.\nTransitorios\nPrimero. El presente Decreto entrará en vigor al día siguiente de su publicación en el Periódico Oficial.\nSegundo. En un plazo no mayor a treinta días naturales, la Secretaría de Finanzas deberá emitir los lineamientos correspondientes.\nTercero. Quedan sin efectos las disposiciones que se opongan al presente Decreto.\nDado en la Sala de Sesiones del Congreso, a los diecinueve días del mes de noviembre de dos mil veintiséis.' },
]

;(async () => {
  const perfil = construirPerfil({ perfil: { estado: null, nivel: null, rol: 'Docente' }, instituciones: [], gruposActivos: [{ nivel_educativo: 'Primaria' }] })
  const pubs = JSON.parse(fixture('analisis-fovissste.json').toString('utf-8')) as PublicacionCentral[]
  const p16 = pubs.find((x) => x.identidad === 'dof:5804320')!
  const pub = (x: Partial<PublicacionCentral>): PublicacionCentral => ({ ...p16, analisis: null, estado_central: 'pendiente_revision', fecha_entrada_vigor: null, ...x })
  const datosDe = (p: PublicacionCentral, unidades: Unidad[], coberturaTexto: DatosPublicacion['coberturaTexto'] = 'valida'): DatosPublicacion => ({ objetivo: { novedadId: p.novedad_id, documentoId: p.documento_id, versionId: p.version_id, entregaId: null }, publicacion: p, unidades, versionVigenteId: p.version_id, coberturaTexto })

  // ============ 1. Estructura jurídica ============
  const ug = unirDocumentos([{ documento: null, unidades: segmentar(paginasGaceta) }])
  const porEncabezado = (r: RegExp) => ug.filter((u) => r.test(u.encabezado ?? ''))
  const primero = ug.find((u) => u.encabezado === 'PRIMERO' && u.instrumento?.tipo === 'decreto')
  const instrumentos = [...new Map(ug.filter((u) => u.instrumento).map((u) => [u.instrumento!.n, u.instrumento!])).values()]
  const transDictamen = porEncabezado(/^Transitorio SEGUNDO$/).find((u) => u.instrumento?.estado === 'propuesta')
  const transReformado = porEncabezado(/^Transitorio QUINTO$/)[0]
  const transPropio = porEncabezado(/^Transitorio Primero$/)[0]
  verificar(instrumentos.map((i) => `${i.tipo}:${i.estado}`).join(',') === 'sumario:indeterminado,dictamen:propuesta,proyecto de decreto:propuesta,decreto:definitivo'
    && !ug.some((u) => /^artículo (42|59|3)$/.test(u.encabezado ?? '')) && !!primero && /artículo 42/.test(primero.texto) && /Se derogan: el artículo 67/.test(primero.texto)
    && !!transDictamen && /^Proyecto de decreto \(propuesta\) · pág\. 2 · Transitorio SEGUNDO$/.test(referenciaUnidad(transDictamen))
    && transReformado?.naturaleza === 'reformado' && /Decreto mediante el cual se expidió/.test(transReformado.reforma ?? '') && referenciaUnidad(transReformado) === 'pág. 4 · Transitorio QUINTO (texto reformado)'
    && transPropio?.naturaleza === 'transitorio' && transPropio.instrumento?.estado === 'definitivo' && referenciaUnidad(transPropio) === 'pág. 4 · Transitorio Primero'
    && ug.find((u) => /^Artículo 2$/.test(u.encabezado ?? ''))?.naturaleza === 'reformado' && !ug.some((u) => /Periódico Oficial Viernes|Periódico Oficial \d+$/.test(u.texto)),
    'T1. Instrumentos de una publicación: sumario, dictamen y su proyecto (propuesta), decreto promulgado (definitivo); «artículo 42;» no es encabezado (la lista de reformas queda completa); texto reformado y transitorios reformados de otro decreto distinguidos de los transitorios propios; sin encabezados de página')
  const u16 = unirDocumentos([{ documento: null, unidades: segmentar((await extraerPaginas(fixture('dof-fovissste-16.html'), 'text/html', p16.url)).paginas) }])
  const inst16 = [...new Map(u16.filter((u) => u.instrumento).map((u) => [u.instrumento!.n, u.instrumento!])).values()]
  const poblacion = u16.find((u) => /Población objetivo/.test(u.texto))
  verificar(inst16.map((i) => `${i.tipo}:${i.estado}`).join(',') === 'acuerdo:definitivo,programa:definitivo,lineamientos:definitivo'
    && !!poblacion && poblacion.naturaleza === 'disposicion' && !/CONSIDERANDO|parte/.test(referenciaUnidad(poblacion)) && /^Programa de vivienda/.test(referenciaUnidad(poblacion))
    && u16.some((u) => u.encabezado === 'CONSIDERANDO' && u.naturaleza === 'motivacion') && !u16.some((u) => /\(parte \d+\)/.test(referenciaUnidad(u))),
    `T2. Acuerdo que aprueba un programa y sus lineamientos: tres instrumentos definitivos; la población objetivo se refiere al Programa (no a «CONSIDERANDO (parte 6)»); los considerandos son motivación; ninguna «(parte N)» visible (${u16.length} unidades)`)

  // ============ 2. Selección estructural ============
  const pg = pub({ titulo: 'DECRETO QUE REFORMA, ADICIONA Y DEROGA DIVERSAS DISPOSICIONES DE LA LEY DEL FONDO DE PRUEBA', fuente: 'po-nayarit', url: 'https://periodicooficial.nayarit.gob.mx/x.pdf', dependencia: 'Periódico Oficial del Estado de Nayarit' })
  const cambio = construirPaquete(datosDe(pg, ug), '¿Qué cambió en la Ley del Fondo de Prueba?', perfil)
  const articulos = construirPaquete(datosDe(pg, ug), '¿Cuáles son los artículos que se reformaron, adicionaron y derogaron exactamente?', perfil)
  const dictamen = construirPaquete(datosDe(pg, ug), '¿Qué proponía el dictamen?', perfil)
  const textoCambio = paqueteParaModelo(cambio)
  verificar(cambio.fragmentos.some((f) => /Se reforman: el artículo 2/.test(f.texto)) && cambio.fragmentos.some((f) => /Transitorios Cuarto y Quinto/.test(f.texto)) && cambio.fragmentos.some((f) => f.referencia === 'pág. 4 · Transitorio Primero')
    && !cambio.fragmentos.some((f) => f.rol === 'propuesta' || f.rol === 'motivacion') && !cambio.fragmentos.some((f) => /cuarenta y cinco/.test(f.texto))
    && /Estructura de la publicación/.test(textoCambio) && /PROPUESTA \(dictamen, iniciativa o proyecto\)/.test(textoCambio) && /TEXTO MODIFICADO de otro ordenamiento/.test(textoCambio)
    && articulos.fragmentos.some((f) => /artículo 42; el primer párrafo del\nartículo 59/.test(f.texto) && /Se derogan: el artículo 67/.test(f.texto)) && articulos.fragmentos.some((f) => /Transitorios Cuarto y Quinto/.test(f.texto))
    && dictamen.fragmentos.some((f) => f.rol === 'propuesta') && /PROPUESTA o dictamen: NO es disposición aprobada/.test(paqueteParaModelo(dictamen)),
    'T3. Selección estructural: «¿qué cambió?» usa el decreto definitivo (disposiciones que modifican, texto reformado marcado, transitorios propios) y nunca el dictamen; «¿qué artículos se reformaron…?» recibe completas las disposiciones de reforma; el dictamen solo si se pide, marcado como propuesta')

  // ============ 3. Enumeraciones oficiales ============
  const calendario = 'DOF: 11/12/2026\nDISPOSICIONES de carácter general que señalan los días del año 2027 en los que las Administradoras de Fondos para el Retiro deberán cerrar sus puertas y suspender operaciones.\nAl margen un sello con el Escudo Nacional.\nArtículo 1. Las Administradoras de Fondos para el Retiro deberán cerrar sus puertas y suspender operaciones, además de los días sábados y domingos del año 2027, los siguientes:\na) Viernes 1° de enero;\nb) Lunes 1° de febrero;\nc) Lunes 15 de marzo;\nd) Jueves 25 y viernes 26 de marzo;\ne) Jueves 16 de septiembre;\nf) Martes 2 de noviembre, y\ng) Lunes 15 de noviembre\nArtículo 2. La Comisión Nacional del Sistema de Ahorro para el Retiro suspenderá sus labores, además de los días sábados y domingos del año 2027, los siguientes:\na) Viernes 1° de enero;\nb) Miércoles 5 de mayo;\nc) Lunes 15 de noviembre\nTRANSITORIOS\nPRIMERO.- Las presentes disposiciones entrarán en vigor el 31 de diciembre de 2026.'
  const uc = unirDocumentos([{ documento: null, unidades: segmentar([{ num: null, texto: calendario }]) }])
  const pc = pub({ titulo: 'Disposiciones de carácter general que señalan los días del año 2027 en los que las Administradoras de Fondos para el Retiro deberán cerrar sus puertas', fuente: 'dof-sumario', url: 'https://dof.gob.mx/nota_detalle.php?codigo=5807406&fecha=11/12/2026', dependencia: 'SECRETARIA DE HACIENDA Y CREDITO PUBLICO', fecha_publicacion: '2026-12-11' })
  const pqc = construirPaquete(datosDe(pc, uc), '¿Qué días de 2027 no abrirán las Afores?', perfil)
  const f1 = pqc.fragmentos.find((f) => /^Artículo 1\./.test(f.texto))!.clave
  const f2 = pqc.fragmentos.find((f) => /^Artículo 2\./.test(f.texto))!.clave
  const intro = `Las Administradoras deberán cerrar sus puertas en 2027, además de sábados y domingos, los siguientes días [${f1}]:\n\n`
  const completa = transmitir(`${intro}- Viernes 1 de enero\n- Lunes 1 de febrero\n- Lunes 15 de marzo\n- Jueves 25 y viernes 26 de marzo\n- Jueves 16 de septiembre\n- Martes 2 de noviembre\n- Lunes 15 de noviembre\n\nTambién son inhábiles los días que determine otra autoridad [${f1}].`, pqc)
  const parcial = transmitir(`${intro}- Viernes 1 de enero\n- Lunes 1 de febrero\n- Martes 2 de noviembre\n\nEso es lo que establece el artículo [${f1}].`, pqc)
  const alterada = transmitir(`${intro}- Viernes 1 de enero\n- Lunes 1 de febrero\n- Lunes 14 de marzo\n- Jueves 25 y viernes 26 de marzo\n- Jueves 16 de septiembre\n- Martes 2 de noviembre\n- Lunes 15 de noviembre`, pqc)
  const lineasLista = (s: string) => s.split('\n').filter((l) => /^- /.test(l))
  verificar(pqc.listas.some((l) => l.clave === f1 && l.elementos.length === 7) && completa.f.estadisticas.bloqueadas === 0 && lineasLista(completa.salida).length === 7 && !/\n- [^\n]*\n\n- /.test(completa.salida) && completa.f.estadisticas.listasOficiales === 0
    && parcial.f.estadisticas.listasOficiales === 1 && lineasLista(parcial.salida).join('|') === '- Viernes 1° de enero|- Lunes 1° de febrero|- Lunes 15 de marzo|- Jueves 25 y viernes 26 de marzo|- Jueves 16 de septiembre|- Martes 2 de noviembre|- Lunes 15 de noviembre'
    && alterada.f.estadisticas.listasOficiales === 1 && !/14 de marzo/.test(alterada.salida) && lineasLista(alterada.salida).length === 7,
    'T4. Enumeración oficial íntegra: los días de uno y dos dígitos heredan la clave de su introducción (7 elementos, sin huecos); una lista parcial o con un elemento alterado se sustituye por la enumeración oficial completa y literal')

  // ============ 4. Claves agrupadas y marcadores internos ============
  const mt = pqc.metadatosEvidencia.find((m) => m.tipo === 'titulo')!.clave
  const mp = pqc.metadatosEvidencia.find((m) => m.tipo === 'publicacion')!.clave
  const agrupadas = transmitir(`Se publicó en el Diario Oficial de la Federación el 11 de diciembre de 2026 [${mt}, ${mp}]. La CONSAR suspenderá labores el 5 de mayo (${f2}). Las Administradoras cierran el 4 de julio [${f1}; ${f2}].`, pqc)
  verificar(!MARCADOR.test(agrupadas.salida) && /\(título oficial; datos de publicación\)/.test(agrupadas.salida) && /5 de mayo \(Artículo 2\)/.test(agrupadas.salida)
    && agrupadas.f.bloqueos.some((b) => b.motivo === 'dato_sin_respaldo' && /4 de julio/.test(b.oracion)) && agrupadas.f.clavesUsadas.has(f2)
    && sinMarcadoresInternos('Texto [A2, A7] y (M1, M4) más [U28].') === 'Texto y más.',
    'T5. Claves agrupadas «[M1, M4]», «(F2)», «[F1; F2]»: se validan (un dato sin respaldo se bloquea) y se convierten en referencias legibles; ningún marcador interno llega al texto visible')

  // ============ 5. Dependientes, números con letra y pasajes en su lugar ============
  const pqPlazo = construirPaquete(datosDe(pg, ug), '¿Qué plazo tiene la Secretaría de Finanzas para emitir lineamientos?', perfil)
  const fs = pqPlazo.fragmentos.find((f) => /treinta días/.test(f.texto))!.clave
  const dependiente = transmitir(`**Plazos**\nLa Secretaría de Finanzas tiene hasta 30 días naturales para emitir los lineamientos [${fs}]. El Congreso debe adecuar las leyes en 45 días [${fs}]. Tampoco podrá ampliarse ese plazo [${fs}]. La Secretaría tiene el mismo plazo [${fs}].\n\nEl decreto entra en vigor al día siguiente de su publicación [${fs}].`, pqPlazo)
  const enLugar = transmitir(`Las Administradoras cierran el 15 de marzo y la CONSAR el 5 de mayo [${f1}][${f2}].\n\nAdemás de esos días, también cierran sábados y domingos [${f1}].`, pqc)
  const iPasaje = enLugar.salida.indexOf('Según el texto oficial')
  verificar(/hasta 30 días naturales para emitir los lineamientos \(pág\. 4 · Transitorio Segundo\)/.test(dependiente.salida) && !/45 días|Tampoco|mismo plazo/.test(dependiente.salida) && dependiente.f.bloqueos.filter((b) => b.motivo === 'dependiente_de_bloqueada').length === 2
    && /al día siguiente/.test(dependiente.salida) && !/^ /m.test(dependiente.salida)
    && iPasaje >= 0 && iPasaje < enLugar.salida.indexOf('sábados y domingos') && /«c\) Lunes 15 de marzo;»/.test(enLugar.salida) && /5 de mayo/.test(enLugar.salida.slice(iPasaje)),
    'T6. «treinta días» respalda «30 días»; tras bloquear una oración, «Tampoco…» y «…el mismo plazo» no quedan huérfanas; los pasajes literales se integran al cerrar su párrafo (antes del siguiente), no acumulados al final')

  // ============ 6. Especulación y ausencias ============
  const pq16 = construirPaquete(datosDe({ ...p16 }, u16), '¿El Acuerdo 16.1395.2026 menciona subsidios?', perfil)
  const k16 = pq16.fragmentos[0].clave
  const m16 = pq16.metadatosEvidencia.find((m) => m.tipo === 'titulo')!.clave
  const especula = transmitir(`El término «subsidios» no aparece en el texto del acuerdo [${m16}]. Es posible que las Reglas de Operación incluyan subsidios en el futuro [${k16}]. El documento no menciona subsidios [${k16}].`, pq16)
  const aviso = pub({ titulo: 'Aviso que contiene las comisiones que cobrará el FONDOPRUEBA a partir del 1o. de enero de 2027', fuente: 'dof-sumario', url: 'https://dof.gob.mx/nota_detalle.php?codigo=1', estado_central: 'publicable' })
  const ua = unirDocumentos([{ documento: null, unidades: segmentar([{ num: null, texto: 'AVISO que contiene las comisiones que cobrará el FONDOPRUEBA.\nComisión sobre saldo. | 0.52% anual\nReposición de documentos. | No se cobra comisión\nConsultas adicionales. | No se cobra comisión' }]) }])
  const pqa = construirPaquete(datosDe(aviso, ua), '¿Cuánto cobrará FONDOPRUEBA de comisión y qué servicios no tendrán costo?', perfil)
  const ka = pqa.fragmentos[0].clave
  const contradicha = transmitir(`El documento no menciona comisiones ni costos [${ka}]. La comisión sobre saldo es de 0.52% anual [${ka}].`, pqa)
  const parcialCob = construirPaquete(datosDe(aviso, ua, 'deficiente'), '¿Qué dice sobre los retiros?', perfil)
  const noConcluyente = transmitir(`El documento no menciona los retiros [${parcialCob.fragmentos[0]?.clave ?? ka}]. No lo encontré en lo consultado.`, parcialCob)
  const pqAf = construirPaquete(datosDe(pc, uc), '¿Qué días de 2027 no abrirán las Afores?', perfil)
  verificar(especula.f.bloqueos.some((b) => b.motivo === 'especulacion') && especula.f.bloqueos.some((b) => b.motivo === 'ausencia_sin_respaldo' && /afines/.test(b.detalle)) && /«subsidios» no aparece/.test(especula.salida) && !/Es posible|futuro/.test(especula.salida)
    && pq16.ausencias.relacionados.some((x) => x.termino === 'subsidios' && x.presentes.includes('credito')) && /«subsidios» no aparece; sí aparecen términos afines que NO son equivalentes/.test(paqueteParaModelo(pq16))
    && pqa.ausencias.relacionados.some((x) => x.termino === 'costo') && !pqa.ausencias.enDocumento.includes('costo') && contradicha.f.bloqueos[0]?.motivo === 'ausencia_sin_respaldo' && /0\.52% anual/.test(contradicha.salida)
    && !parcialCob.ausencias.concluyente && noConcluyente.f.bloqueos[0]?.motivo === 'ausencia_sin_respaldo' && /No lo encontré en lo consultado/.test(noConcluyente.salida)
    && pqAf.ausencias.presentes.includes('afores') && !pqAf.ausencias.enDocumento.length,
    'T7. Sin especulación sobre disposiciones futuras; ausencia literal («el término no aparece», con conceptos afines no equivalentes) frente a conceptual; una ausencia contradicha por el texto o con cobertura parcial no se afirma («no lo encontré en lo consultado» sí); «Afores» = Administradoras (glosario)')
  const enumera = transmitir(`La implementación está sujeta a la aprobación de la Comisión Ejecutiva del FOVISSSTE, la Junta Directiva del ISSSTE y la Secretaría de Hacienda y Crédito Público [${pq16.fragmentos.concat([]).find((f) => /Secretaría Anticorrupción/.test(f.texto))?.clave ?? construirPaquete(datosDe({ ...p16 }, u16), '¿De qué depende la implementación?', perfil).fragmentos.find((f) => /Secretaría Anticorrupción/.test(f.texto))!.clave}].`, construirPaquete(datosDe({ ...p16 }, u16), '¿De qué depende la implementación?', perfil))
  verificar(enumera.f.bloqueos[0]?.motivo === 'enumeracion_incompleta' && /Secretaría Anticorrupción y Buen Gobierno/.test(enumera.salida) && /^Según el texto oficial/.test(enumera.salida),
    'T8. Enumeración incompleta en una oración (3 de 4 autoridades): no se muestra como el total; se presenta el pasaje literal completo')

  // ============ 7. Resolución documental ============
  const cand: Candidato[] = [
    { novedadId: 'c0000000-0000-4000-8000-000000000001', documentoId: 'd0000000-0000-4000-8000-000000000001', versionId: 'e0000000-0000-4000-8000-000000000001', titulo: pc.titulo, dependencia: 'COMISION NACIONAL DEL SISTEMA DE AHORRO PARA EL RETIRO', identidad: 'dof:1' },
    { novedadId: 'c0000000-0000-4000-8000-000000000002', documentoId: 'd0000000-0000-4000-8000-000000000002', versionId: 'e0000000-0000-4000-8000-000000000002', titulo: aviso.titulo, dependencia: 'FONDO NACIONAL DE PRUEBA', identidad: 'dof:2' },
    { novedadId: 'c0000000-0000-4000-8000-000000000016', documentoId: 'd0000000-0000-4000-8000-000000000016', versionId: 'e0000000-0000-4000-8000-000000000016', titulo: p16.titulo, dependencia: 'INSTITUTO DE SEGURIDAD Y SERVICIOS SOCIALES DE LOS TRABAJADORES DEL ESTADO', identidad: 'dof:16' },
    { novedadId: 'c0000000-0000-4000-8000-000000000003', documentoId: 'd0000000-0000-4000-8000-000000000003', versionId: 'e0000000-0000-4000-8000-000000000003', titulo: 'LISTA DE ORDENAMIENTO PARA LA AUTORIZACIÓN DE CAMBIO DE CENTRO DE TRABAJO CICLO ESCOLAR 2026-2027', dependencia: null, identidad: 'pagina:x' },
  ]
  const obj = (c: Candidato) => ({ novedadId: c.novedadId, documentoId: c.documentoId, versionId: c.versionId, entregaId: null })
  const nueva = intencionDocumentalNueva('¿Cuánto cobrará FONDOPRUEBA de comisión a partir de 2027 y qué servicios no tendrán costo?', cand, obj(cand[0]))
  const estricta = resolverPorNombre('¿Cuánto cobrará FONDOPRUEBA de comisión a partir de 2027 y qué servicios no tendrán costo?', cand, { estricto: true })
  verificar(nueva?.estado === 'resuelta' && nueva.objetivo.versionId === cand[1].versionId && intencionDocumentalNueva('¿Y qué pasa con los sábados?', cand, obj(cand[0])) === null
    && intencionDocumentalNueva('¿Y qué requisitos pide el FOVISSSTE para ese programa?', cand, obj(cand[2])) === null && intencionDocumentalNueva('¿Aplica a docentes de Nayarit?', cand, obj(cand[2])) === null
    && estricta.estado === 'resuelta' && estricta.objetivo.versionId === cand[1].versionId && resolverPorNombre('¿Cuándo termina el ciclo escolar 2025-2026?', cand, { estricto: true }).estado === 'no_encontrada',
    'T9. Una publicación nombrada en la consulta (sigla distintiva y otra palabra de su título) prevalece sobre el referente anterior; los seguimientos del mismo documento conservan la anáfora; la búsqueda estricta reconoce la pregunta larga y no confunde «ciclo escolar»')

  // Integración servidor: anáfora de Nivel 0 frente a la publicación nombrada, y «el segundo».
  const htmlCal = Buffer.from(`<html><body><div id="DivDetalleNota">${calendario.split('\n').map((l) => `<p>${l}</p>`).join('')}</div></body></html>`, 'utf-8')
  const htmlAviso = Buffer.from('<html><body><div id="DivDetalleNota"><p>AVISO que contiene las comisiones que cobrará el FONDOPRUEBA.</p><p>Comisión sobre saldo: 0.52% anual.</p><p>Reposición de documentos: no se cobra comisión.</p></div></body></html>', 'utf-8')
  const html16 = fixture('dof-fovissste-16.html')
  const st = almacenMemoria({ [rutaDe(htmlCal)]: { cuerpo: htmlCal, tipo: 'text/plain' }, [rutaDe(htmlAviso)]: { cuerpo: htmlAviso, tipo: 'text/plain' }, [rutaDe(html16)]: { cuerpo: html16, tipo: 'text/plain' } })
  const fila = (c: Candidato, ruta: string, extra: Fila = {}) => ({ id: c.novedadId, documento_id: c.documentoId, version_id: c.versionId, estado_central: 'publicable', analisis: null, detectada_en: '2026-12-10', texto_ruta: ruta, fecha_publicacion: '2026-12-11', triaje: null, ...extra })
  const sb = baseSimulada({
    novedades_oficiales: [fila(cand[0], rutaDe(htmlCal)), fila(cand[1], rutaDe(htmlAviso)), fila(cand[2], rutaDe(html16), { analisis: p16.analisis })],
    documentos_oficiales: cand.slice(0, 3).map((c, i) => ({ id: c.documentoId, titulo: c.titulo, dependencia: c.dependencia, identidad: c.identidad, fuente: 'dof-sumario', url: ['https://www.gob.mx/calendario', 'https://www.gob.mx/aviso', p16.url][i], entidad_fuente: null, vigencia_juridica: null, fecha_entrada_vigor: null })),
    versiones_documento: cand.slice(0, 3).map((c) => ({ id: c.versionId, documento_id: c.documentoId, detectada_en: '2026-12-10' })),
  })
  const fuenteCal = { tipo: 'normativa', novedadId: cand[0].novedadId, documentoId: cand[0].documentoId, versionId: cand[0].versionId, versionVigenteId: cand[0].versionId, entregaId: null, claves: [], consultadoEn: '2026-12-15T00:00:00Z' }
  const prepNueva = await prepararConsultaNormativa({ sb, docenteId: 'x', almacen: st.almacen, mensaje: '¿Cuánto cobrará FONDOPRUEBA de comisión a partir de 2027?', referencia: { tipo: 'anafora' }, referentes: [{ fuente: fuenteCal }] })
  const prepSigue = await prepararConsultaNormativa({ sb, docenteId: 'x', almacen: st.almacen, mensaje: '¿Y los sábados también cierran?', referencia: { tipo: 'anafora' }, referentes: [{ fuente: fuenteCal }] })
  verificar(prepNueva.tipo === 'evidencia' && prepNueva.paquete.objetivo.versionId === cand[1].versionId && prepNueva.via === 'nombre' && prepSigue.tipo === 'evidencia' && prepSigue.paquete.objetivo.versionId === cand[0].versionId,
    'T10. En el servidor, la anáfora de Nivel 0 no sustituye la publicación nombrada (va al aviso, no al calendario anterior); un seguimiento sin nueva publicación conserva el referente')
  const opciones = { tipo: 'normativa_opciones', opciones: [cand[0], cand[2], cand[1]].map((c) => ({ novedadId: c.novedadId, documentoId: c.documentoId, versionId: c.versionId })), consultadoEn: '2026-12-15T00:00:00Z', consulta: '¿Qué dice el acuerdo de la Junta Directiva del ISSSTE?' }
  const segundo = await prepararConsultaNormativa({ sb, docenteId: 'x', almacen: st.almacen, mensaje: 'El segundo.', referencia: { tipo: 'ordinal', n: 2 }, referentes: [{ opciones }] })
  const sinConsulta = await prepararConsultaNormativa({ sb, docenteId: 'x', almacen: st.almacen, mensaje: 'El segundo.', referencia: { tipo: 'ordinal', n: 2 }, referentes: [{ opciones: { ...opciones, consulta: undefined } }] })
  verificar(segundo.tipo === 'evidencia' && segundo.paquete.objetivo.versionId === cand[2].versionId && segundo.paquete.fragmentos.length >= 5 && segundo.paquete.presupuesto.ampliado
    && sinConsulta.tipo === 'evidencia' && sinConsulta.paquete.fragmentos.length > 0 && leerFuenteOpciones(opciones)?.consulta === opciones.consulta,
    `T11. «El segundo.» resuelve la alternativa y hereda la intención de la pregunta que la originó (panorama: ${segundo.tipo === 'evidencia' ? segundo.paquete.fragmentos.length : 0} fragmentos, no 0); la consulta viaja en el referente persistente`)

  // ============ 8. Fuentes externas verificadas ============
  const respuesta = 'La ley tiene por objeto regular la explotación, uso o aprovechamiento de las aguas nacionales. Las personas ejidatarias y comuneras dispondrán del derecho de explotación de las aguas concesionadas. Su última reforma fue publicada el 11-12-2025.\n\nFuentes consultadas:\n- Ley de Aguas Nacionales – Cámara de Diputados\n- ordenjuridico.gob.mx'
  const vigente = ' ley de aguas nacionales ultima reforma publicada dof 11 12 2025 tiene por objeto regular la explotacion uso o aprovechamiento de las aguas nacionales las personas ejidatarias y comuneras dispondran del derecho de explotacion de las aguas concesionadas '
  const anterior = ' ley de aguas nacionales ultima reforma publicada dof 06 01 2020 tiene por objeto regular la explotacion uso o aprovechamiento de las aguas nacionales '
  const ins = (url: string, formato: Inspeccion['formato'], ultimaReforma: string, texto: string, titulo: string | null = 'Ley de Aguas Nacionales'): Inspeccion => ({ url, formato, titulo, ultimaReforma, texto })
  const uVig = 'https://www.diputados.gob.mx/LeyesBiblio/pdf/LAN.pdf'
  const uAnt = 'https://portalhcd.diputados.gob.mx/LeyesBiblio/MOV/Ley_de_Aguas_Nacionales.pdf'
  const uOj = 'https://www.ordenjuridico.gob.mx/Documentos/Federal/html/wo83103.html'
  const uSre = 'https://portales.sre.gob.mx/transparencia?download=1'
  const resultados = new Map([[uVig, 'LEY DE AGUAS NACIONALES'], [uAnt, 'Ley de Aguas Nacionales'], [uOj, 'ley de aguas nacionales'], [uSre, '21/01/2026 11:19 a. m.']])
  const inspecciones = new Map([[uVig, ins(uVig, 'pdf', '2025-12-11', vigente)], [uAnt, ins(uAnt, 'pdf', '2020-01-06', anterior)], [uOj, ins(uOj, 'html', '2023-05-08', anterior.replace('06 01 2020', '08 05 2023'))]])
  const sel = seleccionarFuentesExternas({ resultados, citadas: new Set([uAnt, uOj, uSre]), inspecciones, respuesta, historico: false, consultadoEn: '2026-12-15T00:00:00Z' })
  const selMal = seleccionarFuentesExternas({ resultados, citadas: new Set([uVig]), inspecciones, respuesta: respuesta.replace('11-12-2025', '08-05-2023'), historico: false, consultadoEn: '2026-12-15T00:00:00Z' })
  const marcado = `${quitarBloqueFuentes(respuesta)}${marcadorFuentesConfirmadas(sel.fuentes as FuenteConfirmada[])}`
  const restaurado = extraerFuentesConfirmadas(marcado)
  const html = renderToStaticMarkup(createElement(FuentesVerificadas, { fuentes: restaurado.fuentesConfirmadas }))
  verificar(sel.fuentes.length === 1 && sel.fuentes[0].url === uVig && sel.fuentes[0].titulo === 'Ley de Aguas Nacionales — Cámara de Diputados, última reforma DOF 11-12-2025 (PDF)'
    && sel.descartadas.some((d) => d.motivo === 'version_anterior_2020-01-06') && sel.descartadas.some((d) => d.motivo === 'version_anterior_2023-05-08') && sel.descartadas.some((d) => d.motivo === 'no_verificable')
    && sel.aviso === null && /11-12-2025/.test(selMal.aviso ?? '')
    && !/Fuentes consultadas|ordenjuridico\.gob\.mx$/m.test(restaurado.texto) && restaurado.fuentesConfirmadas?.[0]?.tipo === 'oficial_externa'
    && html.includes(`href="${uVig}"`) && /target="_blank"/.test(html) && /text-blue-600/.test(html) && html.includes('Ley de Aguas Nacionales — Cámara de Diputados'),
    'T12. Fuentes externas: procedencia comprobable (la vigente se muestra aunque el modelo no la citó; las citadas sin versión vigente o no verificables no), sin mezclar versiones; título descriptivo con versión y formato; aviso si la respuesta indica otra reforma; sin bloque «Fuentes consultadas» en el texto; persistente y azul al recargar')

  // ============ 9. Versionado canónico ============
  const v = 'bbbbbbbb-0000-4000-8000-0000000000aa'
  const meta = { identidad: 'dof:1', documentoId: 'aaaaaaaa-0000-4000-8000-000000000001', versionId: v, novedadId: null }
  const v2 = Buffer.from(JSON.stringify({ esquema: 1, extractor: 'texto-oficial-2', versionId: v, documentos: [], unidades: [{ id: 'U1', texto: 'v2' }] }))
  const mv = almacenMemoria({ [rutaDe(htmlCal)]: { cuerpo: htmlCal, tipo: 'text/plain' }, [`canonico/texto-oficial-2/${v}.json`]: { cuerpo: v2, tipo: 'application/json' } })
  const o = await obtenerTextoCanonico(mv.almacen, meta, { principal: { ruta: rutaDe(htmlCal), url: 'https://www.gob.mx/calendario' }, adjuntos: [] })
  const mConflicto = almacenMemoria({ [rutaDe(htmlCal)]: { cuerpo: htmlCal, tipo: 'text/plain' }, [rutaCanonica(v)]: { cuerpo: v2, tipo: 'application/json' } })
  const oc = await obtenerTextoCanonico(mConflicto.almacen, meta, { principal: { ruta: rutaDe(htmlCal), url: 'https://www.gob.mx/calendario' }, adjuntos: [] })
  verificar(EXTRACTOR === 'texto-oficial-3' && rutaCanonica(v) === `canonico/texto-oficial-3/${v}.json` && o?.origen === 'creado' && o.canonico.esquema === 2 && o.canonico.estructura.instrumentos.length >= 1
    && mv.objetos.get(`canonico/texto-oficial-2/${v}.json`)!.cuerpo.equals(v2) && mv.escrituras.join() === rutaCanonica(v)
    && oc?.origen === 'conflicto' && mConflicto.objetos.get(rutaCanonica(v))!.cuerpo.equals(v2) && oc.canonico.unidades.some((u) => u.instrumento),
    'T13. texto-oficial-3 es un objeto independiente (esquema 2 con estructura): V2 se conserva intacto y nunca se usa como respaldo; un objeto ajeno en la ruta de V3 es conflicto (no se sobrescribe ni se usa)')

  console.log(`\n${total - fallos}/${total} verificaciones correctas`)
  if (fallos) process.exit(1)
})()
