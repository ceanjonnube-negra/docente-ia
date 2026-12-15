// Consulta normativa fundamentada, etapa 3B-3b (sin IA ni red): integración
// del turno normativo — clasificación de Nivel 0 (normalización), referencias
// del historial, orquestación en el servidor con identidades verificadas
// (base simulada con las mismas consultas), filtro del streaming por unidades
// completas y procedencia en fuentesConfirmadas.
//   npx tsx scripts/verificar-consulta-normativa-chat.ts

export {}

import { readFileSync } from 'node:fs'
import type { SupabaseClient } from '@supabase/supabase-js'
import { normalizarClasificacion } from '../lib/clasificadorNivel0'
import { esFuenteDeModulo, leerFuentesConfirmadas } from '../lib/asistente/fuentesConfirmadas'
import { referentesNormativosDelHistorial } from '../lib/asistente/referentesNormativos'
import type { MensajeConversacion } from '../lib/asistente/tipos'
import { construirPaquete, FiltroNormativo, fuenteNormativaDe, referenciaDeMensaje, type DatosPublicacion } from '../lib/vigilancia/consultaNormativa'
import { prepararConsultaNormativa } from '../lib/vigilancia/consultaNormativaServidor'
import { construirPerfil, type PublicacionCentral } from '../lib/vigilancia/entrega'
import { extraerPaginas, segmentar, unirDocumentos } from '../lib/vigilancia/textoOficial'

let fallos = 0
let total = 0
function verificar(ok: boolean, nombre: string) {
  total++
  if (!ok) fallos++
  console.log(`${ok ? '✓' : '✗'} ${nombre}`)
}
const fixture = (n: string) => readFileSync(`scripts/fixtures/vigilancia/${n}`)

// Base simulada con la API encadenable que usa el servidor (select/eq/in/
// is/order/limit/maybeSingle); RLS simulado: las filas por docente filtran
// por docente_id cuando la consulta lo pide.
type Fila = Record<string, unknown>
function baseSimulada(tablas: Record<string, Fila[]>): SupabaseClient {
  const consulta = (filas: Fila[]) => {
    let r = [...filas]
    let limite = Infinity
    const q = {
      select: () => q,
      eq: (c: string, v: unknown) => { r = r.filter((x) => x[c] === v); return q },
      in: (c: string, vs: unknown[]) => { r = r.filter((x) => vs.includes(x[c])); return q },
      is: (c: string, v: unknown) => { r = r.filter((x) => (x[c] ?? null) === v); return q },
      gte: () => q,
      order: (c: string, o?: { ascending?: boolean }) => { r.sort((a, b) => String(a[c]).localeCompare(String(b[c])) * (o?.ascending === false ? -1 : 1)); return q },
      limit: (n: number) => { limite = n; return q },
      maybeSingle: async () => ({ data: r.slice(0, limite)[0] ?? null, error: null }),
      then: (ok: (v: { data: Fila[]; error: null }) => unknown) => Promise.resolve({ data: r.slice(0, limite), error: null }).then(ok),
    }
    return q
  }
  return { from: (t: string) => consulta(tablas[t] ?? []) } as unknown as SupabaseClient
}

;(async () => {
  const pubs = JSON.parse(fixture('analisis-fovissste.json').toString('utf-8')) as PublicacionCentral[]
  const p17 = pubs.find((x) => x.identidad === 'dof:5806134')!
  const p16 = pubs.find((x) => x.identidad === 'dof:5804320')!
  const docente = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa'
  const otro = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb'
  const tablas: Record<string, Fila[]> = {
    entregas_novedades: [
      { id: 'novedades-6b57b59d004af13f', docente_id: docente, novedades: [p17.novedad_id, p16.novedad_id], versiones: [p17.version_id, p16.version_id] },
      { id: 'novedades-ajena0000000000', docente_id: otro, novedades: [p17.novedad_id], versiones: [p17.version_id] },
    ],
    novedades_oficiales: [p17, p16].map((p) => ({ id: p.novedad_id, documento_id: p.documento_id, version_id: p.version_id, estado_central: p.estado_central, triaje: p.triaje, analisis: p.analisis, fecha_publicacion: p.fecha_publicacion, texto_ruta: `sha256/aa/${p.identidad}`, detectada_en: '2026-12-01' })),
    documentos_oficiales: [p17, p16].map((p) => ({ id: p.documento_id, identidad: p.identidad, fuente: p.fuente, titulo: p.titulo, dependencia: p.dependencia, url: p.url, entidad_fuente: p.entidad_fuente, vigencia_juridica: p.vigencia_juridica, fecha_entrada_vigor: p.fecha_entrada_vigor })),
    versiones_documento: [p17, p16].map((p) => ({ id: p.version_id, documento_id: p.documento_id, detectada_en: '2026-12-01' })),
    perfiles_docentes: [{ id: docente, estado: null, nivel: null, rol: 'Docente', institucion_id: null }],
    docente_instituciones: [], grupos: [{ docente_id: docente, institucion_id: 'x', nivel_educativo: 'Primaria', activo: true }], instituciones: [],
  }
  const sb = baseSimulada(tablas)
  const descargas: string[] = []
  const almacen = { descargar: async (ruta: string) => { descargas.push(ruta); const cuerpo = ruta.endsWith('5806134') ? fixture('dof-fovissste-17.html') : ruta.endsWith('5804320') ? fixture('dof-fovissste-16.html') : null; return cuerpo ? { cuerpo, tipo: 'text/html' } : null } }
  const entrega = { entrega: 'novedades-6b57b59d004af13f' }

  // ============ Nivel 0 y referencias ============
  const c1 = normalizarClasificacion({ intencion_principal: 'conversacion_general', consulta_normativa: true, referencia_normativa: { tipo: 'ordinal', n: 1 } } as never)
  const c2 = normalizarClasificacion({ intencion_principal: 'conversacion_general', consulta_normativa: 'sí' as never, referencia_normativa: { tipo: 'ordinal', n: 99 } } as never)
  const c3 = normalizarClasificacion({ intencion_principal: 'consultar_asistencia' } as never)
  verificar(c1.consulta_normativa === true && c1.referencia_normativa?.tipo === 'ordinal' && c2.consulta_normativa === false && c2.referencia_normativa === null && c3.consulta_normativa === false && c3.referencia_normativa === null,
    'N1. Nivel 0: los campos normativos se normalizan fail-closed; un turno ajeno queda exactamente como antes (sin consulta normativa)')
  verificar(referenciaDeMensaje('¿Qué significa la primera novedad y cómo podría beneficiarme?').tipo === 'ordinal' && referenciaDeMensaje('¿Qué requisitos establece ese acuerdo?').tipo === 'anafora' && referenciaDeMensaje('Hola, ¿cómo estás?').tipo === 'ninguna',
    'N2. Respaldo determinista de la referencia: ordinal, anáfora y ninguna')
  const historial: MensajeConversacion[] = [
    { id: 'n', rol: 'asistente', texto: 'Hay 2 novedades', creadoEn: 1, novedadesOficiales: { novedades: [p17.novedad_id, p16.novedad_id], versiones: [p17.version_id, p16.version_id], entrega: 'novedades-6b57b59d004af13f', estado: 'incorporada' } },
    { id: 'u', rol: 'usuario', texto: '¿Qué es la segunda?', creadoEn: 2 },
    { id: 'r', rol: 'asistente', texto: '…', creadoEn: 3, fuentesConfirmadas: [{ tipo: 'normativa', novedadId: p16.novedad_id, documentoId: p16.documento_id, versionId: p16.version_id, versionVigenteId: p16.version_id, entregaId: null, claves: ['A1'], consultadoEn: '2026-12-15T00:00:00Z' }] },
  ]
  const refs = referentesNormativosDelHistorial(historial)
  verificar(refs.length === 2 && 'fuente' in refs[0] && 'entrega' in refs[1], 'N3. El cliente envía las referencias normativas del historial en orden (la fuente consultada más reciente primero)')
  const fuentes = leerFuentesConfirmadas(historial[2].fuentesConfirmadas)
  verificar(fuentes.length === 1 && fuentes[0].tipo === 'normativa' && !fuentes.some(esFuenteDeModulo), 'N4. fuentesConfirmadas acepta la fuente normativa sin grupo, y nunca llega a las herramientas de módulo')

  // ============ Orquestación en el servidor ============
  const ordinal = await prepararConsultaNormativa({ sb, docenteId: docente, almacen, mensaje: '¿Qué significa la primera novedad y cómo podría beneficiarme?', referencia: { tipo: 'ordinal', n: 1 }, referentes: [entrega] })
  verificar(ordinal.tipo === 'evidencia' && ordinal.paquete.objetivo.versionId === p17.version_id && ordinal.paquete.afirmaciones.length > 0 && ordinal.paquete.fragmentos.length > 0 && descargas.includes('sha256/aa/dof:5806134'),
    'S1. «La primera novedad»: entrega verificada en la base → versión exacta del acuerdo 17 → evidencia con afirmaciones y fragmentos del texto oficial guardado')
  const anaf = await prepararConsultaNormativa({ sb, docenteId: docente, almacen, mensaje: '¿Y qué requisitos establece?', referencia: { tipo: 'anafora' }, referentes: refs })
  verificar(anaf.tipo === 'evidencia' && anaf.paquete.objetivo.versionId === p16.version_id, 'S2. «¿Y qué requisitos establece?» continúa con la publicación recién consultada (acuerdo 16)')
  const ambigua = await prepararConsultaNormativa({ sb, docenteId: docente, almacen, mensaje: '¿Qué dice ese acuerdo?', referencia: { tipo: 'anafora' }, referentes: [entrega] })
  verificar(ambigua.tipo === 'respuesta' && /2 publicaciones/.test(ambigua.texto) && ambigua.texto.includes(p17.titulo) && ambigua.texto.includes(p16.titulo),
    'S3. Anáfora ambigua: respuesta determinista, sin IA, que lista las publicaciones para elegir')
  const ajena = await prepararConsultaNormativa({ sb, docenteId: docente, almacen, mensaje: '¿Qué significa la primera novedad?', referencia: { tipo: 'ordinal', n: 1 }, referentes: [{ entrega: 'novedades-ajena0000000000' }] })
  const alterada = await prepararConsultaNormativa({ sb, docenteId: docente, almacen, mensaje: '¿Qué dice ese acuerdo?', referencia: { tipo: 'anafora' }, referentes: [{ fuente: { ...(historial[2].fuentesConfirmadas![0]), versionId: '99999999-9999-4999-8999-999999999999' } }] })
  verificar(ajena.tipo === 'respuesta' && ajena.motivo === 'no_encontrada' && alterada.tipo === 'respuesta' && alterada.motivo === 'no_encontrada',
    'S4. Identidades verificadas en la base: una entrega de otro docente o una fuente con una versión que no corresponde se ignoran (no se usa nada del cliente como verdad)')
  const nombre = await prepararConsultaNormativa({ sb, docenteId: docente, almacen, mensaje: '¿Qué establece el Programa de Vivienda para el Bienestar?', referencia: { tipo: 'nombre', texto: 'Programa de Vivienda para el Bienestar' }, referentes: [] })
  const inexistente = await prepararConsultaNormativa({ sb, docenteId: docente, almacen, mensaje: '¿Qué dice la ley de aguas nacionales?', referencia: { tipo: 'nombre', texto: 'ley de aguas nacionales' }, referentes: [] })
  verificar(nombre.tipo === 'evidencia' && nombre.paquete.objetivo.versionId === p16.version_id && inexistente.tipo === 'sin_memoria',
    'S5. Por nombre: se resuelve en la memoria central; lo que no está pasa a la consulta oficial externa (nunca a una publicación sustituta)')

  // ============ Streaming por unidades completas ============
  const u17 = unirDocumentos([{ documento: null, unidades: segmentar((await extraerPaginas(fixture('dof-fovissste-17.html'), 'text/html', p17.url)).paginas) }])
  const perfil = construirPerfil({ perfil: { estado: null, nivel: null, rol: 'Docente' }, instituciones: [], gruposActivos: [] })
  const datos: DatosPublicacion = { objetivo: { novedadId: p17.novedad_id, documentoId: p17.documento_id, versionId: p17.version_id, entregaId: null }, publicacion: p17, unidades: u17, versionVigenteId: p17.version_id }
  const pq = construirPaquete(datos, 'Explícame el programa: créditos, plazos y a quién aplica', perfil)
  const a48 = pq.afirmaciones.find((x) => /48,000/.test(x.cita))!
  const aVig = pq.afirmaciones.find((x) => /1° de enero de 2027/.test(x.cita))!
  const transmitir = (texto: string, trozo: number) => {
    const f = new FiltroNormativo(pq)
    let salida = ''
    for (let i = 0; i < texto.length; i += trozo) salida += f.agregar(texto.slice(i, i + trozo))
    return { salida: salida + f.cerrar(), f }
  }
  const real = fixture('chat-respuesta-fovissste-17.txt').toString('utf-8')
  const r = transmitir(real, 7)
  verificar(r.f.estadisticas.bloqueadas >= 4 && !/docentes federales/.test(r.salida) && !/subsidios/.test(r.salida) && !/aún no has ejercido/.test(r.salida) && !/Omití/.test(r.salida) && /^No pude responder con exactitud a partir del texto oficial consultado\./.test(r.salida)
    && r.f.bloqueos.some((b) => b.motivo === 'condicion_sin_respaldo') && r.f.bloqueos.filter((b) => b.motivo === 'fuente_redundante').length === 2 && !/Fuente oficial|https?:\/\//.test(r.salida) && /^https:\/\/dof\.gob\.mx/.test(fuenteNormativaDe(pq, []).url ?? ''),
    `F1. La respuesta real del Chat, transmitida en trozos: nunca se muestran las afirmaciones no respaldadas (${r.f.estadisticas.bloqueadas} bloqueadas); sin contadores, lo dice con naturalidad; la fuente oficial viaja como enlace verificado (no en el texto); la condición inventada «aún no has ejercido» se bloquea y las líneas de fuente se omiten sin contarse`)
  const buena = `El programa prevé hasta 48,000 créditos hipotecarios y 13,000 acciones de vivienda [${a48.clave}]. Entra en vigor el 1 de enero de 2027 [${aVig.clave}].\nSi eres derechohabiente del FOVISSSTE, podrías considerar estos esquemas.\nEl documento no menciona subsidios.`
  const b1 = transmitir(buena, 3)
  const b2 = transmitir(buena, 1000)
  verificar(b1.salida === b2.salida && b1.f.estadisticas.bloqueadas === 0 && !/\[A\d+\]/.test(b1.salida) && /48,000 créditos hipotecarios y 13,000 acciones de vivienda \(cuerpo del acuerdo\)\. Entra en vigor el 1 de enero de 2027 \(Transitorio PRIMERO\)\./.test(b1.salida) && /Transitorio PRIMERO/.test(b1.salida) && b1.f.clavesUsadas.size === 2 && !/Omití/.test(b1.salida),
    'F2. Una respuesta fundamentada se transmite igual sin importar el tamaño de los trozos; las claves se vuelven referencias visibles antes del punto («cuerpo del acuerdo», «Transitorio PRIMERO») y nada se omite')
  const dec = transmitir(`La tasa es de 8.25% para algunos créditos [${a48.clave}]. Fin.`, 2)
  verificar(dec.f.estadisticas.oraciones === 2 && dec.f.estadisticas.bloqueadas === 1, 'F3. Un número con punto decimal no corta la oración; un dato que no está en la evidencia citada se bloquea completo')
  const sec = transmitir(`**¿A quién beneficia?**\nA los trabajadores al servicio del Estado, es decir, docentes federales.\n\n**Fechas**\nEntra en vigor el 1 de enero de 2027 [${aVig.clave}].\n\n\n\nSi tienes dudas, consulta al FOVISSSTE.`, 5)
  verificar(!/A quién beneficia/.test(sec.salida) && !/docentes federales/.test(sec.salida) && /^\*\*Fechas\*\*\nEntra en vigor/.test(sec.salida) && !/\n{3,}/.test(sec.salida) && sec.f.estadisticas.bloqueadas === 1,
    'F5. Una población sin clave en una sección «¿A quién beneficia?» se bloquea y su encabezado vacío no se muestra; los saltos se compactan')
  const fuente = fuenteNormativaDe(pq, [...b1.f.clavesUsadas])
  verificar(leerFuentesConfirmadas([fuente])[0]?.tipo === 'normativa' && fuente.versionId === p17.version_id, 'F4. La procedencia del turno viaja en fuentesConfirmadas con la versión exacta y las unidades usadas')

  console.log(`\n${total - fallos}/${total} verificaciones correctas`)
  process.exit(fallos ? 1 : 0)
})()
