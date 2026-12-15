// Arquitectura de la consulta normativa (sin IA ni red): texto canónico
// (formato real, calidad, integridad, idempotencia, separación de versiones,
// relleno reanudable), tablas con rowspan, metadatos tipados (autoridad ≠
// medio, análisis en revisión solo como cita literal), resolución documental
// (identificadores, glosario, descripción explícita frente a anáfora,
// alternativas persistentes, memoria primero), respuestas deterministas
// íntegras, segmentación del streaming, validación cualitativa y fuentes
// verificadas (enlaces azules, persistentes, nunca inventados).
//   npx tsx scripts/verificar-consulta-normativa-arquitectura.ts

export {}

// La persistencia del cliente crea su cliente de Supabase al cargarse: valores ficticios (sin red).
process.env.NEXT_PUBLIC_SUPABASE_URL ??= 'https://ficticio.supabase.co'
process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY ??= 'ficticia'

import { readFileSync } from 'node:fs'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import type { SupabaseClient } from '@supabase/supabase-js'
import { desenlazarNoVerificadas, fuentesConEnlace, leerFuentesConfirmadas, type FuenteConfirmada } from '../lib/asistente/fuentesConfirmadas'
import { extraerFuentesConfirmadas, marcadorFuentesConfirmadas } from '../lib/asistente/textoFinalChat'
import { referentesNormativosDelHistorial } from '../lib/asistente/referentesNormativos'
import type { MensajeConversacion } from '../lib/asistente/tipos'
import { FuentesVerificadas } from '../components/Asistente/FuentesVerificadas'
import { construirPaquete, FiltroNormativo, paqueteParaModelo, referenciaDeMensaje, resolverPorNombre, resolverReferencia, textoResolucion, type Candidato, type Paquete } from '../lib/vigilancia/consultaNormativa'
import { prepararConsultaNormativa } from '../lib/vigilancia/consultaNormativaServidor'
import { rellenarCanonicos } from '../lib/vigilancia/canonicoServidor'
import { construirTextoCanonico, obtenerTextoCanonico, rutaCanonica, sha256, type AlmacenCanonico } from '../lib/vigilancia/textoCanonico'
import { construirPerfil, type PublicacionCentral } from '../lib/vigilancia/entrega'
import { extraerPaginas, formatoReal, segmentar, tablasATexto, unirDocumentos } from '../lib/vigilancia/textoOficial'

let fallos = 0
let total = 0
function verificar(ok: boolean, nombre: string) {
  total++
  if (!ok) fallos++
  console.log(`${ok ? '✓' : '✗'} ${nombre}`)
}
const fixture = (n: string) => readFileSync(`scripts/fixtures/vigilancia/${n}`)
const rutaDe = (b: Buffer) => { const h = sha256(b); return `sha256/${h.slice(0, 2)}/${h}` }

// Almacén en memoria con la semántica del bucket: upsert:false.
function almacenMemoria(inicial: Record<string, { cuerpo: Buffer; tipo: string | null }> = {}) {
  const objetos = new Map(Object.entries(inicial))
  const escrituras: string[] = []
  const almacen: AlmacenCanonico = {
    descargar: async (r) => objetos.get(r) ?? null,
    subir: async (r, cuerpo, tipo) => { if (objetos.has(r)) return 'existente'; objetos.set(r, { cuerpo, tipo }); escrituras.push(r); return 'creado' },
  }
  return { almacen, objetos, escrituras }
}

// Base simulada (select/eq/in/not/order/limit/maybeSingle) y storage.
type Fila = Record<string, unknown>
function baseSimulada(tablas: Record<string, Fila[]>, storage?: ReturnType<typeof almacenMemoria>): SupabaseClient {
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
  return {
    from: (t: string) => consulta(tablas[t] ?? []),
    storage: { from: () => ({
      download: async (ruta: string) => { const o = await storage!.almacen.descargar(ruta); return o ? { data: new Blob([new Uint8Array(o.cuerpo)], { type: o.tipo ?? '' }), error: null } : { data: null, error: { message: 'not found' } } },
      upload: async (ruta: string, cuerpo: Buffer, op: { contentType: string }) => { const r = await storage!.almacen.subir!(ruta, cuerpo, op.contentType); return r === 'creado' ? { error: null } : { error: { message: 'The resource already exists' } } },
    }) },
  } as unknown as SupabaseClient
}

;(async () => {
  const pdf = fixture('po-nayarit-decreto.pdf')
  // PDF servido detrás de una cabecera HTML, como el Periódico Oficial de Nayarit.
  const conCabecera = Buffer.concat([Buffer.from('<!DOCTYPE html>\n<html lang="es"><head><meta charset="UTF-8"><title>Periódico Oficial</title></head>\n', 'utf-8'), pdf])
  const html17 = fixture('dof-fovissste-17.html')
  const pubs = JSON.parse(fixture('analisis-fovissste.json').toString('utf-8')) as PublicacionCentral[]
  const p17 = pubs.find((x) => x.identidad === 'dof:5806134')!
  const p16 = pubs.find((x) => x.identidad === 'dof:5804320')!
  const meta = (version: string) => ({ identidad: 'po-na:1', documentoId: 'aaaaaaaa-0000-4000-8000-000000000001', versionId: version, novedadId: 'aaaaaaaa-0000-4000-8000-000000000002' })
  const vA = 'bbbbbbbb-0000-4000-8000-00000000000a'
  const vB = 'bbbbbbbb-0000-4000-8000-00000000000b'

  // ============ 1. Texto canónico ============
  const f1 = formatoReal(conCabecera, 'application/pdf')
  const f2 = formatoReal(pdf, 'text/html')
  const f3 = formatoReal(html17, 'application/pdf')
  verificar(f1.formato === 'pdf' && f1.inicio > 0 && !f1.coincideConDeclarado && f2.formato === 'pdf' && !f2.coincideConDeclarado && f3.formato === 'html' && !f3.coincideConDeclarado,
    'T1. Formato real por contenido, no por Content-Type: PDF tras cabecera HTML, PDF declarado como HTML y HTML declarado como PDF')
  const cDeclarado = await construirTextoCanonico(meta(vA), [{ documento: null, url: 'https://x.gob.mx/a.pdf', ruta: rutaDe(conCabecera), cuerpo: conCabecera, tipoDeclarado: 'application/pdf' }])
  const cSinTipo = await construirTextoCanonico(meta(vA), [{ documento: null, url: 'https://x.gob.mx/a.pdf', ruta: rutaDe(conCabecera), cuerpo: conCabecera, tipoDeclarado: null }])
  verificar(cDeclarado.cobertura.estado === 'valida' && cDeclarado.unidades.length > 0 && JSON.stringify(cDeclarado.unidades) === JSON.stringify(cSinTipo.unidades) && cDeclarado.documentos[0].original.sha256 === sha256(conCabecera) && cDeclarado.documentos[0].calidad.legibilidad >= 0.85,
    `T2. El PDF con cabecera HTML se extrae igual con o sin tipo declarado (${cDeclarado.unidades.length} unidades, legibilidad ${cDeclarado.documentos[0].calidad.legibilidad}); el objeto registra huella, formato y calidad`)
  const basura = Buffer.from('<html><body>' + '\u0001\u0002\u0003%%%###'.repeat(80) + '</body></html>', 'latin1')
  const cBasura = await construirTextoCanonico(meta(vA), [{ documento: null, url: 'https://x', ruta: rutaDe(basura), cuerpo: basura, tipoDeclarado: 'text/html' }])
  let integridad = false
  try { await construirTextoCanonico(meta(vA), [{ documento: null, url: 'https://x', ruta: rutaDe(html17), cuerpo: pdf, tipoDeclarado: null }]) } catch { integridad = true }
  verificar(cBasura.cobertura.estado !== 'valida' && cBasura.unidades.length === 0 && integridad,
    'T3. Una extracción ilegible queda marcada (no es evidencia) y un original que no corresponde a su huella se rechaza')
  const m = almacenMemoria({ [rutaDe(conCabecera)]: { cuerpo: conCabecera, tipo: 'application/pdf' } })
  const fuentes = { principal: { ruta: rutaDe(conCabecera), url: 'https://x.gob.mx/a.pdf' }, adjuntos: [] }
  const o1 = await obtenerTextoCanonico(m.almacen, meta(vA), fuentes)
  const guardado = m.objetos.get(rutaCanonica(vA))!.cuerpo
  const o2 = await obtenerTextoCanonico(m.almacen, meta(vA), fuentes)
  verificar(o1?.origen === 'creado' && o2?.origen === 'guardado' && m.escrituras.length === 1 && m.objetos.get(rutaCanonica(vA))!.cuerpo.equals(guardado) && m.objetos.get(rutaDe(conCabecera))!.cuerpo.equals(conCabecera),
    'T4. Idempotente: la segunda obtención reutiliza el guardado, no escribe de nuevo y el original queda intacto')
  m.objetos.set(rutaCanonica(vB), { cuerpo: guardado, tipo: 'application/json' })
  const o3 = await obtenerTextoCanonico(m.almacen, meta(vB), fuentes)
  verificar(o3?.origen === 'conflicto' && m.objetos.get(rutaCanonica(vB))!.cuerpo.equals(guardado) && o3.canonico.versionId === vB && rutaCanonica(vA) !== rutaCanonica(vB),
    'T5. Separación de versiones: un canónico de otra versión no se acepta ni se sobrescribe (conflicto informado); cada versión tiene su propio objeto')
  // Relleno reanudable (límite 1 por ejecución).
  const st = almacenMemoria({ [rutaDe(conCabecera)]: { cuerpo: conCabecera, tipo: 'application/pdf' }, [rutaDe(html17)]: { cuerpo: html17, tipo: 'text/html; charset=UTF-8' } })
  const sbRelleno = baseSimulada({
    novedades_oficiales: [
      { id: 'n1', documento_id: 'd1', version_id: vA, texto_ruta: rutaDe(conCabecera), analisis: null },
      { id: 'n2', documento_id: 'd2', version_id: vB, texto_ruta: rutaDe(html17), analisis: { cobertura: { adjuntos: [{ estado: 'no_analizado', nombre: 'lista.pdf' }] } } },
      { id: 'n3', documento_id: 'd3', version_id: 'v3', texto_ruta: null, analisis: null },
    ],
    documentos_oficiales: [{ id: 'd1', identidad: 'po-na:1', url: 'https://x.gob.mx/a.pdf' }, { id: 'd2', identidad: 'dof:5806134', url: p17.url }, { id: 'd3', identidad: 'x', url: 'https://x' }],
  }, st)
  const r1 = await rellenarCanonicos(sbRelleno, 1)
  const r2 = await rellenarCanonicos(sbRelleno, 1)
  const r3 = await rellenarCanonicos(sbRelleno, 5)
  verificar(r1.creadas === 1 && r2.creadas === 1 && r2.existentes === 1 && r3.creadas === 0 && r3.existentes === 2 && r3.conflictos === 0 && st.escrituras.length === 2
    && r3.detalle.find((x) => x.identidad === 'dof:5806134')?.documentos?.[0].formato === 'html' && r3.detalle.every((x) => x.cobertura === 'valida'),
    'T6. Relleno reanudable e idempotente: crea como máximo N por ejecución, retoma donde quedó, verifica lo existente y omite lo que no tiene original')

  // ============ 2. Tablas con rowspan ============
  const tabla = tablasATexto('<table><tr><td>Comisión sobre saldo.</td><td>0.52% anual</td></tr><tr><td>Estados de cuenta adicionales</td><td rowspan="3">No se cobra comisión</td></tr><tr><td>Reposición de documentos</td></tr><tr><td>Consultas adicionales</td></tr></table>')
  const maqueta = '<table><tr><td><p>Párrafo uno del documento.</p></td></tr><tr><td><p>Párrafo dos.</p></td></tr></table>'
  verificar(/Reposición de documentos \| No se cobra comisión/.test(tabla) && /Consultas adicionales \| No se cobra comisión/.test(tabla) && tablasATexto(maqueta) === maqueta,
    'R1. Tablas: una celda con rowspan conserva su valor en cada fila; una tabla de maquetación (una columna) no se altera')

  // ============ 3. Metadatos y análisis en revisión ============
  const perfil = construirPerfil({ perfil: { estado: null, nivel: null, rol: 'Docente' }, instituciones: [], gruposActivos: [] })
  const u17 = unirDocumentos([{ documento: null, unidades: segmentar((await extraerPaginas(html17, 'text/html', p17.url)).paginas) }])
  const nayarit: PublicacionCentral = { ...p17, fuente: 'nay-periodico-oficial', dependencia: 'Periódico Oficial del Estado de Nayarit', estado_central: 'pendiente_revision', fecha_entrada_vigor: null,
    analisis: { ...(p17.analisis as object), afirmaciones: [{ id: 'A1', texto: 'Conclusión del análisis que no debe confirmarse', cita: 'PRIMERO. El Programa Anual de Esquemas de Financiamiento 2027 del FOVISSSTE entrará en vigor a partir del 1° de enero de 2027.', unidad: 'U9' }, { id: 'A2', texto: 'Cita inexistente', cita: 'Texto que no está en el documento oficial.', unidad: 'U1' }], fechas: [{ tipo: 'entrada_en_vigor', fecha: '2027-01-01', descripcion: 'x', afirmacion_id: 'A1' }] } as unknown as PublicacionCentral['analisis'] }
  const pqN = construirPaquete({ objetivo: { novedadId: p17.novedad_id, documentoId: p17.documento_id, versionId: p17.version_id, entregaId: null }, publicacion: nayarit, unidades: u17, versionVigenteId: p17.version_id, coberturaTexto: 'valida' }, '¿Cuándo entra en vigor?', perfil)
  const textoN = paqueteParaModelo(pqN)
  verificar(pqN.metadatos.autoridad === null && pqN.metadatos.medio === 'Periódico Oficial del Estado de Nayarit' && !pqN.metadatosEvidencia.some((x) => x.tipo === 'autoridad') && /Autoridad emisora: no identificada/.test(textoN) && /medio de publicación, no autoridad emisora/.test(textoN),
    'M1. Autoridad ≠ medio: «Periódico Oficial del Estado de Nayarit» es el medio; la autoridad queda «no identificada» y nunca se deduce del medio')
  verificar(pqN.afirmaciones.length === 1 && pqN.afirmaciones[0].estado === 'pendiente_revision' && pqN.afirmaciones[0].texto === '' && !textoN.includes('Conclusión del análisis') && /cita literal, análisis pendiente de revisión/.test(textoN)
    && pqN.metadatos.entradaEnVigorPendiente === '2027-01-01' && /Entrada en vigor \(análisis pendiente de revisión\): 1 de enero de 2027/.test(textoN),
    'M2. Análisis en revisión: solo aporta la cita literal que está en el texto canónico (la conclusión y la cita inexistente se descartan); su vigencia se presenta como pendiente de revisión')

  // ============ 4. Resolución documental ============
  const cand: Candidato[] = [
    { novedadId: 'c0000000-0000-4000-8000-000000000016', documentoId: 'd0000000-0000-4000-8000-000000000016', versionId: 'e0000000-0000-4000-8000-000000000016', titulo: p16.titulo, dependencia: 'INSTITUTO DE SEGURIDAD Y SERVICIOS SOCIALES DE LOS TRABAJADORES DEL ESTADO', identidad: 'dof:5804320' },
    { novedadId: 'c0000000-0000-4000-8000-000000000017', documentoId: 'd0000000-0000-4000-8000-000000000017', versionId: 'e0000000-0000-4000-8000-000000000017', titulo: p17.titulo, dependencia: 'INSTITUTO DE SEGURIDAD Y SERVICIOS SOCIALES DE LOS TRABAJADORES DEL ESTADO', identidad: 'dof:5806134' },
    { novedadId: 'c0000000-0000-4000-8000-000000000020', documentoId: 'd0000000-0000-4000-8000-000000000020', versionId: 'e0000000-0000-4000-8000-000000000020', titulo: 'Acuerdo 20.1395.2026 mediante el cual la Junta Directiva del Instituto de Seguridad y Servicios Sociales de los Trabajadores del Estado, aprobó el Programa de Financiamiento 2027 del FOVISSSTE.', dependencia: 'INSTITUTO DE SEGURIDAD Y SERVICIOS SOCIALES DE LOS TRABAJADORES DEL ESTADO', identidad: 'dof:5803871' },
    { novedadId: 'c0000000-0000-4000-8000-000000000001', documentoId: 'd0000000-0000-4000-8000-000000000001', versionId: 'e0000000-0000-4000-8000-000000000001', titulo: 'Disposiciones de carácter general que señalan los días del año 2027 en los que las Administradoras de Fondos para el Retiro, las Empresas Operadoras de la Base de Datos Nacional SAR y las Entidades Receptoras deberán cerrar sus puertas', dependencia: 'COMISION NACIONAL DEL SISTEMA DE AHORRO PARA EL RETIRO', identidad: 'dof:5807000' },
    { novedadId: 'c0000000-0000-4000-8000-000000000002', documentoId: 'd0000000-0000-4000-8000-000000000002', versionId: 'e0000000-0000-4000-8000-000000000002', titulo: 'LISTA DE ORDENAMIENTO PARA LA AUTORIZACIÓN DE CAMBIO DE CENTRO DE TRABAJO CICLO ESCOLAR 2026-2027', dependencia: null, identidad: 'pagina:x' },
  ]
  const v = (r: ReturnType<typeof resolverPorNombre>) => r.estado === 'resuelta' ? r.objetivo.versionId : r.estado
  verificar(v(resolverPorNombre('el Acuerdo 16.1395.2026', cand)) === cand[0].versionId && v(resolverPorNombre('acuerdo 16 del FOVISSSTE', cand)) === cand[0].versionId
    && v(resolverPorNombre('Acuerdo 99.1395.2026', cand)) === 'no_encontrada' && v(resolverPorNombre('acuerdo de la Junta Directiva del ISSSTE', cand)) === 'ambigua',
    'B1. Identificadores exactos primero («16.1395.2026», «acuerdo 16»); un identificador inexistente nunca se sustituye por otro documento; una descripción genérica queda ambigua')
  verificar(v(resolverPorNombre('¿Qué días de 2027 no abrirán las Afores?', cand, { estricto: true })) === cand[3].versionId && v(resolverPorNombre('Afores', cand)) === cand[3].versionId
    && v(resolverPorNombre('¿Cuándo termina el ciclo escolar 2025-2026?', cand, { estricto: true })) === 'no_encontrada' && v(resolverPorNombre('¿Cuáles son los campos formativos vigentes?', cand, { estricto: true })) === 'no_encontrada',
    'B2. Glosario institucional (Afores = Administradoras de Fondos para el Retiro) y memoria primero estricta: no toma un documento parecido por la disposición preguntada')
  const conFuente = [{ rol: 'asistente', fuenteNormativa: { tipo: 'normativa' as const, novedadId: cand[0].novedadId, documentoId: cand[0].documentoId, versionId: cand[0].versionId, versionVigenteId: null, entregaId: null, claves: [], consultadoEn: '2026-12-15T00:00:00Z' } }]
  const explicita = referenciaDeMensaje('¿Qué dice el acuerdo de la Junta Directiva del ISSSTE?')
  verificar(explicita.tipo === 'nombre' && resolverReferencia(conFuente, explicita, cand).estado === 'ambigua' && referenciaDeMensaje('¿Y qué requisitos establece?').tipo === 'ninguna'
    && v(resolverReferencia(conFuente, { tipo: 'anafora' }, cand) as never) === cand[0].versionId,
    'B3. Anáfora frente a identificación explícita: describir otro documento no se resuelve con el anterior; «¿Y qué requisitos establece?» sí continúa')
  const opciones = [{ rol: 'asistente', opciones: cand.slice(0, 3).map((c) => ({ novedadId: c.novedadId, documentoId: c.documentoId, versionId: c.versionId, entregaId: null })) }]
  verificar(v(resolverReferencia(opciones, { tipo: 'ordinal', n: 2 }, cand) as never) === cand[1].versionId && v(resolverReferencia(opciones, referenciaDeMensaje('el del acuerdo 20'), cand) as never) === cand[2].versionId,
    'B4. Las alternativas de una aclaración son referente persistente: «el segundo» y «el del acuerdo 20» se resuelven')

  // ============ 5. Respuestas deterministas íntegras ============
  const titulos = new Map(cand.slice(0, 3).map((c) => [c.versionId, c.titulo]))
  const amb = textoResolucion({ estado: 'ambigua', candidatos: opciones[0].opciones, motivo: 'Hay 3 publicaciones que coinciden; ¿a cuál te refieres?' }, titulos)
  const sbAmb = baseSimulada({
    novedades_oficiales: cand.slice(0, 3).map((c) => ({ id: c.novedadId, documento_id: c.documentoId, version_id: c.versionId, estado_central: 'publicable', analisis: null, detectada_en: '2026-12-01' })),
    documentos_oficiales: cand.slice(0, 3).map((c) => ({ id: c.documentoId, titulo: c.titulo, dependencia: c.dependencia, identidad: c.identidad })),
    entregas_novedades: [],
  })
  const prep = await prepararConsultaNormativa({ sb: sbAmb, docenteId: 'x', almacen: almacenMemoria().almacen, mensaje: '¿Qué dice el acuerdo de la Junta Directiva del ISSSTE?', referencia: { tipo: 'anafora' }, referentes: [] })
  const marcado = prep.tipo === 'respuesta' ? `${prep.texto}${marcadorFuentesConfirmadas(prep.fuentes)}` : ''
  const restaurado = extraerFuentesConfirmadas(marcado)
  verificar(amb.split('\n').filter((l) => /^\d\. /.test(l)).every((l) => l.length > 10) && (amb.match(/^\d\. /gm) ?? []).length === 3
    && prep.tipo === 'respuesta' && restaurado.fuentesConfirmadas?.[0]?.tipo === 'normativa_opciones' && !fuentesConEnlace(restaurado.fuentesConfirmadas).length && !/\[\[/.test(restaurado.texto),
    'D1. Aclaración determinista íntegra (las 3 opciones con su título, sin modelo ni filtro), con las alternativas como referente y SIN fuente definitiva')
  const historial: MensajeConversacion[] = [{ id: 'r', rol: 'asistente', texto: restaurado.texto, creadoEn: 1, fuentesConfirmadas: restaurado.fuentesConfirmadas }]
  verificar(referentesNormativosDelHistorial(historial).some((x) => 'opciones' in x), 'D2. El cliente envía las alternativas como referente en el turno siguiente')

  // ============ 6. Streaming: bloques y validación cualitativa ============
  const pq = construirPaquete({ objetivo: { novedadId: p17.novedad_id, documentoId: p17.documento_id, versionId: p17.version_id, entregaId: null }, publicacion: p17, unidades: u17, versionVigenteId: p17.version_id }, '¿Cuánto es la tasa y el monto del crédito?', perfil)
  const transmitir = (texto: string, paquete: Paquete = pq) => { const f = new FiltroNormativo(paquete); let s = ''; for (let i = 0; i < texto.length; i += 3) s += f.agregar(texto.slice(i, i + 3)); return { salida: s + f.cerrar(), f } }
  const lista = transmitir('Hay varias publicaciones del ISSSTE:\n1. **Acuerdo 16.1395.2026** — Programa de Vivienda para el Bienestar\n2. **Acuerdo 17.1395.2026** — Programa Anual\n3. **Acuerdo 20.1395.2026** — Programa de Financiamiento')
  const abrev = transmitir('Su título menciona al Instituto «PROF. Y LIC. FRANCISCO BENÍTEZ SILVA» y fue publicado por el Lic. Pérez. Fin del texto.')
  verificar(!/^\s*\d\.\s*$/m.test(lista.salida) && (lista.salida.match(/^\d\. \*\*Acuerdo/gm) ?? []).length === 3 && lista.f.estadisticas.bloqueadas === 0
    && abrev.f.estadisticas.oraciones === 2 && /«PROF\. Y LIC\. FRANCISCO BENÍTEZ SILVA» y fue publicado por el Lic\. Pérez\./.test(abrev.salida),
    'S1. Segmentación por bloques: cada elemento de lista completo (sin números vacíos; los identificadores de otros acuerdos no son cifras) y las abreviaturas o comillas no cortan oraciones')
  const k = pq.fragmentos.find((f) => f.referencia === 'Anexo 1')?.clave
  const aVig = pq.afirmaciones.find((x) => /1° de enero de 2027/.test(x.cita))!
  const fecha = transmitir(`El programa entra en vigor a partir del 1° de enero de 2027 [${aVig.clave}].`)
  const naturaleza = transmitir(`Este documento es la base legal para tramitar un crédito [${aVig.clave}].`)
  const unica = transmitir(`En los créditos en moneda nacional, la única tasa es de 8% [${k}].`)
  verificar(fecha.f.estadisticas.bloqueadas === 0 && naturaleza.f.bloqueos[0]?.motivo === 'naturaleza_incorrecta' && unica.f.bloqueos[0]?.motivo === 'cuantificador_sin_respaldo',
    'S2. Fecha ordinal «1° de enero» respaldada; «base legal» para un acto administrativo y «la única tasa» sin respaldo se bloquean')
  const salidaSinEnlace = transmitir(`Consulta el detalle en [el portal](https://www.ejemplo.com/inventado) y en https://otro.com/x. El programa prevé hasta 48,000 créditos [${pq.afirmaciones.find((x) => /48,000/.test(x.cita))!.clave}].`)
  verificar(!/https?:\/\/|\]\(/.test(salidaSinEnlace.salida), 'S3. En la respuesta normativa ningún enlace escrito por el modelo queda clicable')

  // ============ 7. Fuentes verificadas (enlaces azules) ============
  const ahora = '2026-12-15T00:00:00Z'
  const fuentes2: FuenteConfirmada[] = [
    { tipo: 'normativa', novedadId: null, documentoId: null, versionId: p17.version_id, versionVigenteId: null, entregaId: null, claves: [], consultadoEn: ahora, titulo: p17.titulo, url: p17.url },
    { tipo: 'oficial_externa', titulo: 'Calendario escolar 2026-2027', url: 'https://www.gob.mx/sep/calendario', consultadoEn: ahora },
  ]
  const rechazadas = leerFuentesConfirmadas([{ tipo: 'oficial_externa', titulo: 'x', url: 'https://ejemplo.com/x', consultadoEn: ahora }, { tipo: 'oficial_externa', titulo: 'x', url: 'javascript:alert(1)', consultadoEn: ahora }, { tipo: 'oficial_externa', titulo: 'x', url: 'http://www.gob.mx/x', consultadoEn: ahora }])
  const html = renderToStaticMarkup(createElement(FuentesVerificadas, { fuentes: fuentes2 }))
  verificar(fuentesConEnlace(fuentes2).length === 2 && !rechazadas.length && (html.match(/<a /g) ?? []).length === 2 && /target="_blank"/.test(html) && /rel="noopener noreferrer"/.test(html) && /text-blue-600/.test(html) && /<svg/.test(html) && html.includes('Calendario escolar 2026-2027'),
    'F1. Fuentes azules: enlace clicable azul con título descriptivo e icono externo, en otra pestaña; solo https y, si es externa, dominio oficial')
  const { mensajeAFilaRemota } = await import('../lib/asistente/persistencia')
  const fila = mensajeAFilaRemota('conv', 'docente', { id: 'm1', rol: 'asistente', texto: 'Respuesta', creadoEn: 1, fuentesConfirmadas: fuentes2 })
  const recargado = { ...(fila.contenido as object), id: 'm1', rol: 'asistente', texto: fila.texto, creadoEn: 1 } as MensajeConversacion
  verificar(fuentesConEnlace(leerFuentesConfirmadas(recargado.fuentesConfirmadas)).map((x) => x.url).join() === [p17.url, 'https://www.gob.mx/sep/calendario'].join(),
    'F2. Persistentes: las fuentes verificadas viajan en el contenido guardado del mensaje y se restauran al recargar')
  const verificadas = new Set(['https://www.gob.mx/sep/calendario'])
  const saneado = desenlazarNoVerificadas('Según [la SEP](https://www.gob.mx/sep/calendario) y [SEMARNAT](https://inventado.gob.mx/ley). Ver https://falso.com/x o www.consar.gob.mx.', verificadas)
  verificar(saneado.includes('[la SEP](https://www.gob.mx/sep/calendario)') && !saneado.includes('inventado.gob.mx/ley') && saneado.includes('SEMARNAT') && !/https:\/\/falso/.test(saneado) && saneado.includes('o consar.gob.mx') && !/www\.consar/.test(saneado),
    'F3. Enlaces del modelo: solo los verificados del turno quedan clicables; los demás pasan a texto (sin URL inventada clicable)')

  console.log(`\n${total - fallos}/${total} verificaciones correctas`)
  process.exit(fallos ? 1 : 0)
})()
