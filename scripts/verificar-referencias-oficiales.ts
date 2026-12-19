// Documentos oficiales de referencia — sin red, base ni IA. Identidad por
// contenido, vigencia con evidencia, menciones con nombres parecidos,
// pertinencia por entidad y fase, selección de fragmentos, fuentes
// consultadas frente a mencionadas, y cableado de la ruta.
//   npx tsx scripts/verificar-referencias-oficiales.ts

export {}

import { readFileSync } from 'node:fs'
import { CATALOGO_REFERENCIAS, type EntradaCatalogo } from '../lib/vigilancia/referencias/catalogo'
import { evaluarVigencia, identificar, normalizarOficial } from '../lib/vigilancia/referencias/verificar'
import { bloqueEvidencia, documentosParaConsultar, esPertinente, faseDelGrupo, fuenteMencionada, fuentesDeFragmentos, necesitaFundamentacion, resolverMenciones, seleccionarFragmentos, type DocumentoReferencia } from '../lib/vigilancia/referencias/consulta'
import { fuentesConEnlace, leerFuenteConfirmada } from '../lib/asistente/fuentesConfirmadas'

let fallos = 0
let total = 0
function verificar(ok: boolean, nombre: string) {
  total++
  if (!ok) fallos++
  console.log(`${ok ? '✓' : '✗'} ${nombre}`)
}

const ordenado = (o: unknown) => JSON.stringify(o, (_k, v) => (v && typeof v === 'object' && !Array.isArray(v) ? Object.fromEntries(Object.entries(v).sort(([a], [b]) => a.localeCompare(b))) : v))
const relleno = ' Considerando que la Secretaría de Educación Pública tiene atribuciones conforme a la Ley General de Educación. '.repeat(10)
const entrada = (identidad: string) => CATALOGO_REFERENCIAS.find((e) => e.identidad === identidad)!
const texto = {
  plan: `DOF ACUERDO número 14/08/22 por el que se establece el Plan de Estudio para la educación preescolar, primaria y secundaria. Al margen un sello SECRETARÍA DE EDUCACIÓN PÚBLICA.${relleno}`,
  modifica: `ACUERDO número 06/08/23 por el que se modifica el diverso número 14/08/22 por el que se establece el Plan de Estudio para la Educación Preescolar, Primaria y Secundaria.${relleno}`,
  programas: `ACUERDO número 08/08/23 por el que se establecen los Programas de Estudio para la educación preescolar, primaria y secundaria: Programas Sintéticos de las Fases 2 a 6. Conforme al Acuerdo número 14/08/22.${relleno}`,
  evaluacion: `ACUERDO número 10/09/23 por el que se establecen las normas generales para la evaluación del aprendizaje, acreditación, promoción, regularización y certificación. TRANSITORIOS Segundo.- Se abroga el Acuerdo número 11/03/19 por el que se establecen las normas.${relleno}`,
  ley: `LEY GENERAL DE EDUCACIÓN CÁMARA DE DIPUTADOS Nueva Ley publicada en el Diario Oficial de la Federación el 30 de septiembre de 2019 Última reforma publicada DOF 15-01-2026.${relleno}`,
}

;(async () => {
  // ---------- 1. Identidad por contenido ----------
  const okPlan = identificar(texto.plan, entrada('ref:dof:5661845'))
  const okProg = identificar(texto.programas, entrada('ref:dof:5698665'))
  verificar(okPlan.ok && okPlan.titulo === 'Acuerdo número 14/08/22 por el que se establece el Plan de Estudio para la educación preescolar, primaria y secundaria' && okPlan.fechaPublicacion === '2022-08-19'
    && okProg.ok && okProg.titulo.startsWith('Acuerdo número 08/08/23 por el que se establecen los Programas de Estudio'),
    '1a. Documento verificado: marcas presentes, título oficial EXTRAÍDO del propio texto (no escrito a mano) y fecha coherente con la oficial del DOF')
  const confundido = identificar(texto.modifica, entrada('ref:dof:5698665'))
  verificar(!confundido.ok && confundido.motivo.includes('08/08/23'),
    `1b. Caso real: una URL que responde con el Acuerdo 06/08/23 registrada como Programas Sintéticos (08/08/23) se RECHAZA (${!confundido.ok ? confundido.motivo.slice(0, 60) : ''}…)`)
  const corto = identificar('ACUERDO número 14/08/22', entrada('ref:dof:5661845'))
  const fechaMal = identificar(texto.plan, { ...entrada('ref:dof:5661845'), fechaPublicacion: '2023-01-01' } as EntradaCatalogo)
  const otroAcuerdo = identificar(texto.plan.replace(/14\/08\/22/g, '15/08/22'), entrada('ref:dof:5661845'))
  verificar(!corto.ok && !fechaMal.ok && !otroAcuerdo.ok, '1c. Contenido insuficiente, fecha distinta de la oficial o número de acuerdo distinto: rechazados (HTTP 200 no basta)')
  const ley = identificar(texto.ley, entrada('ref:diputados:LGE'))
  verificar(ley.ok && ley.titulo === 'Ley General de Educación' && ley.fechaPublicacion === '2019-09-30', '1d. Ley: título oficial fijo y fecha de publicación EXTRAÍDA del texto oficial (no del catálogo)')

  // ---------- 2. Vigencia con evidencia oficial ----------
  const textos = new Map([['ref:dof:5703099', normalizarOficial(texto.evaluacion)], ['ref:dof:5698663', normalizarOficial(texto.modifica)]])
  const ctx = (propio: string, externa: string | null = null, hoy = '2026-12-18') => ({ textoPropio: normalizarOficial(propio), textoDe: (i: string) => textos.get(i) ?? null, evidenciaExterna: externa, hoy })
  const abrogado = evaluarVigencia(entrada('ref:dof:5555921').vigencia, ctx('acuerdo 11/03/19'))
  const sinAbrogacion = evaluarVigencia({ tipo: 'abrogado_por', identidad: 'ref:dof:5703099', marca: 'se abroga el acuerdo numero 12/05/18' }, ctx('x'))
  const modificado = evaluarVigencia(entrada('ref:dof:5661845').vigencia, ctx(texto.plan))
  verificar(abrogado.vigencia === 'derogada' && abrogado.sucesor === 'ref:dof:5703099' && sinAbrogacion.vigencia === 'desconocida' && modificado.vigencia === 'modificada',
    '2a. Derogado solo si el texto del sucesor lo abroga (vínculo al sucesor); sin esa evidencia, desconocida; modificado con evidencia del modificador')
  const citado = evaluarVigencia(entrada('ref:dof:5703099').vigencia, ctx(texto.evaluacion, 'el docente debera regirse por el acuerdo numero 10/09/23, por el que'))
  const noCitado = evaluarVigencia(entrada('ref:dof:5703099').vigencia, ctx(texto.evaluacion, 'otro documento sin la cita'))
  const compilada = evaluarVigencia(entrada('ref:diputados:LGE').vigencia, ctx(texto.ley))
  verificar(citado.vigencia === 'vigente' && !!citado.evidencia?.includes('aefcm') && noCitado.vigencia === 'desconocida' && compilada.vigencia === 'vigente' && compilada.ultimaReforma === '15-01-2026',
    '2b. Vigente solo con evidencia verificada (cita oficial posterior o compilación con su última reforma); una fuente que no lo cita no basta')
  const cal = entrada('ref:dof:5793645').vigencia
  const calTexto = 'el ciclo inicia el 31 de agosto de 2026 y concluye el 9 de julio de 2027'
  const dentro = evaluarVigencia(cal, ctx(calTexto, null, '2026-12-18')), fuera = evaluarVigencia(cal, ctx(calTexto, null, '2027-08-01')), sinFechas = evaluarVigencia(cal, ctx('calendario'))
  const sinRegla = evaluarVigencia({ tipo: 'sin_evidencia' }, ctx(texto.modifica))
  verificar(dentro.vigencia === 'vigente' && fuera.vigencia === 'desconocida' && sinFechas.vigencia === 'desconocida' && sinRegla.vigencia === 'desconocida',
    '2c. Calendario: vigente solo dentro de su propio ciclo (fechas del texto); sin evidencia nunca se infiere de la fecha de publicación')

  // ---------- 3. Menciones con nombres parecidos ----------
  const doc = (identidad: string, extra: Partial<DocumentoReferencia> = {}): DocumentoReferencia => {
    const e = entrada(identidad)
    return { id: `00000000-0000-4000-8000-${String(CATALOGO_REFERENCIAS.indexOf(e)).padStart(12, '0')}`, identidad, versionId: `10000000-0000-4000-8000-${String(CATALOGO_REFERENCIAS.indexOf(e)).padStart(12, '0')}`, storageRuta: 'sha256/aa/' + 'a'.repeat(64), titulo: e.titulo.tipo === 'fijo' ? e.titulo.valor : `Acuerdo número ${e.titulo.numero}`, url: e.url, nombres: e.nombres, fases: e.fases, niveles: e.niveles, entidad: e.entidadFuente, vigencia: 'vigente', sucesor: null, ...extra }
  }
  const evaluacion = doc('ref:dof:5703099')
  const docs = [doc('ref:dof:5661845', { vigencia: 'modificada' }), doc('ref:dof:5698663', { vigencia: 'desconocida' }), doc('ref:dof:5698664'), doc('ref:dof:5698665'), evaluacion,
    doc('ref:dof:5555921', { vigencia: 'derogada', sucesor: { titulo: evaluacion.titulo, url: evaluacion.url } }), doc('ref:dof:5793645'), doc('ref:diputados:LGE'), doc('ref:congreso-nt:ley-educacion')]
  const ids = (t: string) => resolverMenciones(t, docs).map((d) => d.identidad).sort().join(',')
  verificar(ids('Según el Plan de Estudio 2022, la evaluación es formativa.') === 'ref:dof:5661845'
    && ids('Los Programas Sintéticos de las Fases 2 a 6 organizan los contenidos.') === 'ref:dof:5698665'
    && ids('El Acuerdo número 08/08/23 y el Acuerdo 14/08/22') === 'ref:dof:5661845,ref:dof:5698665'
    && ids('El acuerdo 06/08/23 modificó transitorios') === 'ref:dof:5698663'
    && ids('Revisa el plan de estudio con tu colectivo') === '' && ids('Acuerdo 108/08/23') === '',
    '3a. Nombres parecidos: Plan 2022 (14/08/22) ≠ Programas Sintéticos (08/08/23) ≠ 06/08/23; «plan de estudio» genérico o un número contenido en otro no se resuelven')
  verificar(ids('Lo establece la LGE en su artículo 7') === 'ref:diputados:LGE' && ids('la lge dice') === '' && ids('El Acuerdo 11/03/19 ya no rige') === 'ref:dof:5555921',
    '3b. Siglas solo en mayúsculas y como palabra completa; un documento derogado también se identifica (para presentarlo como histórico)')

  // ---------- 4. Cuándo fundamentar, pertinencia y fase ----------
  verificar(!necesitaFundamentacion('¿Qué es la evaluación formativa?', false, []) && necesitaFundamentacion('¿Qué establece el Acuerdo 10/09/23 sobre la promoción?', false, resolverMenciones('Acuerdo 10/09/23', docs))
    && necesitaFundamentacion('¿Qué dice el plan de estudio sobre los campos formativos?', false, []) && necesitaFundamentacion('x', true, []),
    '4a. Pregunta conceptual sencilla: sin consulta (ni búsqueda ni fragmentos); fundamentación solo si se pide, se nombra un documento o lo marca el clasificador')
  const primariaNT = { entidades: ['NT'], fase: faseDelGrupo(['primaria'], '4°') }, primariaJA = { entidades: ['JA'], fase: 4 }
  verificar(faseDelGrupo(['primaria'], '4°') === 4 && faseDelGrupo(['preescolar'], null) === 2 && faseDelGrupo(['secundaria'], '2°') === 6 && faseDelGrupo(['primaria', 'secundaria'], '1°') === null
    && esPertinente(doc('ref:congreso-nt:ley-educacion'), primariaNT) && !esPertinente(doc('ref:congreso-nt:ley-educacion'), primariaJA)
    && !esPertinente(doc('ref:dof:5698664'), primariaNT) && esPertinente(doc('ref:dof:5698665'), primariaNT),
    '4b. Pertinencia: la ley estatal solo en su entidad (admite las 32 claves); el programa de la Fase 1 no aplica a una primaria de Fase 4')
  const elegidos = documentosParaConsultar('¿Qué normas generales de evaluación del aprendizaje y acreditación aplican?', docs, [], primariaNT).map((d) => d.identidad)
  verificar(elegidos.includes('ref:dof:5703099') && !elegidos.includes('ref:dof:5555921'), '4c. Sin documento nombrado: se eligen los pertinentes por su título; un derogado nunca se consulta como fundamento')

  // ---------- 5. Fragmentos y fuentes ----------
  const unidades = [
    { id: 'u1', encabezado: 'Artículo 5', texto: 'La evaluación formativa permite identificar avances y dificultades de los alumnos para ajustar la enseñanza.' },
    { id: 'u2', encabezado: 'Artículo 9', texto: 'La boleta de evaluación se entrega a madres, padres o tutores.' },
    { id: 'u3', encabezado: 'Transitorios', texto: 'El presente Acuerdo entrará en vigor al día siguiente de su publicación.' },
    { id: 'u4', encabezado: null, texto: 'ACUERDO NÚMERO 10/09/23 POR EL QUE SE ESTABLECEN LAS NORMAS PARA LA EVALUACIÓN FORMATIVA Y LA ENSEÑANZA' },
    { id: 'u5', encabezado: null, texto: 'DOF: 27/09/2023 ACUERDO número 10/09/23 sobre evaluación formativa y enseñanza' },
  ]
  const frag = seleccionarFragmentos('¿Qué dice el acuerdo sobre la evaluación formativa y la enseñanza?', [{ documento: evaluacion, unidades }])
  const bloque = bloqueEvidencia(frag)
  verificar(frag[0]?.unidad.id === 'u1' && !frag.some((f) => ['u3', 'u4', 'u5'].includes(f.unidad.id)) && bloque.startsWith('EVIDENCIA DOCUMENTAL OFICIAL CONSULTADA') && bloque.includes('Acuerdo número 10/09/23 — vigente — Artículo 5') && seleccionarFragmentos('hola', [{ documento: evaluacion, unidades }]).length === 0
    && seleccionarFragmentos('¿Qué dice el Acuerdo 10/09/23 sobre los ejes articuladores?', [{ documento: evaluacion, unidades }]).length === 0,
    '5a. Solo los fragmentos pertinentes (no el documento completo ni títulos o encabezados del DOF), con documento, vigencia y apartado; sin términos útiles, o si ningún fragmento trata el tema preguntado, no se inyecta evidencia')
  const consultada = fuentesDeFragmentos(frag, '2026-12-18T00:00:00Z')[0]
  const mencionada = fuenteMencionada(docs[5], '2026-12-18T00:00:00Z')
  const enlaces = fuentesConEnlace([consultada, mencionada, fuenteMencionada(evaluacion, '2026-12-18T00:00:00Z')])
  verificar(consultada.consultada && consultada.unidades.includes('u1') && !mencionada.consultada
    && enlaces.length === 2 && enlaces[0].clase === 'consultada' && enlaces[1].clase === 'mencionada' && enlaces[1].nota === 'derogado' && enlaces[1].sucesor?.url === evaluacion.url
    && ordenado(leerFuenteConfirmada(JSON.parse(JSON.stringify(consultada)))) === ordenado(consultada) && leerFuenteConfirmada({ ...consultada, url: 'http://inseguro' }) === null,
    '5b. Consultada (fragmentos usados) ≠ mencionada (solo nombrada); la mención de un documento ya consultado no se duplica; derogado con su vigente; forma estricta')

  // ---------- 6. Catálogo, prompt, ruta y migración ----------
  const identidades = CATALOGO_REFERENCIAS.map((e) => e.identidad)
  verificar(new Set(identidades).size === identidades.length && entrada('ref:dof:5661845').marcas.includes('14/08/22') && entrada('ref:dof:5698665').marcas.includes('08/08/23')
    && CATALOGO_REFERENCIAS.every((e) => e.marcas.length >= 1 && e.url.startsWith('https://') && e.hosts.includes(new URL(e.url).host))
    && CATALOGO_REFERENCIAS.filter((e) => e.titulo.tipo === 'fijo').every((e) => e.fechaPublicacion === null),
    `6a. Catálogo inicial de ${CATALOGO_REFERENCIAS.length} documentos: identidades únicas, Plan 2022 = 14/08/22 y Programas = 08/08/23, hosts permitidos, fechas de leyes extraídas del texto`)
  const sistema = readFileSync('lib/asistente/sistemaChat.ts', 'utf-8'), ruta = readFileSync('app/api/chat/route.ts', 'utf-8'), mig = readFileSync('supabase/migrations/20261221000000_documentos_referencia.sql', 'utf-8')
  verificar(sistema.includes('FUENTES Y CITAS') && !sistema.includes('SEP – [nombre') && sistema.includes('Nunca escribas bloques de «Fuente:»') && sistema.includes('EVIDENCIA DOCUMENTAL OFICIAL CONSULTADA'),
    '6b. Prompt: el modelo ya no escribe «Fuente: SEP – …» de memoria; nombra documentos solo con su nombre oficial y se apoya en la evidencia consultada')
  verificar(/recuperarEvidencia\(supabaseRAG/.test(ruta) && /resolverMenciones\(textoVisible, catalogoDelTurno\)/.test(ruta) && /normativaDelTurno \|\| requiereConsultaOficial \|\| turnoConReferencias \? new FiltroBloqueFuentes\(\)/.test(ruta)
    && ruta.indexOf('recuperarEvidencia(supabaseRAG') < ruta.indexOf('const filtroFuentes'),
    '6c. Ruta: evidencia recuperada ANTES de generar; menciones resueltas al terminar; bloques de fuentes del modelo filtrados también en turnos con referencias')
  verificar(/clase text not null default 'novedad' check \(clase in \('novedad', 'referencia'\)\)/.test(mig) && /raise exception 'documento_de_referencia_sin_novedades'/.test(mig) && /sucesor_id uuid references public\.documentos_oficiales\(id\)/.test(mig),
    '6d. Migración: clase novedad/referencia en la misma tabla, un documento de referencia nunca genera novedades (sin notificaciones), sucesor vinculado')

  console.log(`\n${total - fallos}/${total} verificaciones correctas`)
  if (fallos) process.exit(1)
})().catch((e) => { console.error(e); process.exit(1) })
