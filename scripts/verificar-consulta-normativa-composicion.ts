// Composición, integridad y presentación de la consulta normativa (sin IA ni
// red), con los fixtures reales de la ronda de validación V3 (15/12/2026):
// texto canónico generado por el extractor real a partir de los documentos
// oficiales (decreto del Fondo de Ahorro de Nayarit, aviso de PENSIONISSSTE,
// Acuerdo 16 del FOVISSSTE), las respuestas guardadas en E2E y las oraciones
// que registró el diagnóstico. Cada caso reproduce una de las seis
// respuestas problemáticas y comprueba su corrección.
//   npx tsx scripts/verificar-consulta-normativa-composicion.ts

export {}

process.env.NEXT_PUBLIC_SUPABASE_URL ??= 'https://ficticio.supabase.co'
process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY ??= 'ficticia'

import { readFileSync } from 'node:fs'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { FiltroBloqueFuentes, quitarBloqueFuentes, type FuenteConfirmada } from '../lib/asistente/fuentesConfirmadas'
import { extraerFuentesConfirmadas, marcadorFuentesConfirmadas, mensajeDeRespuesta } from '../lib/asistente/textoFinalChat'
import { FuentesVerificadas } from '../components/Asistente/FuentesVerificadas'
import { construirPaquete, datosVerificables, FiltroNormativo, paqueteParaModelo, validarOracion, type DatosPublicacion, type Paquete } from '../lib/vigilancia/consultaNormativa'
import { construirPerfil, type PublicacionCentral } from '../lib/vigilancia/entrega'
import { extraerPaginas, segmentar, unirDocumentos, type Unidad } from '../lib/vigilancia/textoOficial'

let fallos = 0
let total = 0
function verificar(ok: boolean, nombre: string) {
  total++
  if (!ok) fallos++
  console.log(`${ok ? '✓' : '✗'} ${nombre}`)
}
const fixture = (n: string) => readFileSync(`scripts/fixtures/vigilancia/${n}`)
type Ronda = { publicaciones: Record<string, { publicacion: PublicacionCentral; unidades: Unidad[] }>; respuestasGuardadas: Record<string, { pregunta: string; texto: string }> }
const ronda = JSON.parse(fixture('ronda-v3-validacion.json').toString('utf-8')) as Ronda
const datosDe = (p: PublicacionCentral, unidades: Unidad[]): DatosPublicacion => ({ objetivo: { novedadId: p.novedad_id, documentoId: p.documento_id, versionId: p.version_id, entregaId: null }, publicacion: p, unidades, versionVigenteId: p.version_id, coberturaTexto: 'valida' })
// Transmisión como en la ruta del Chat: filtro de bloques de fuentes y
// después el filtro normativo, en trozos pequeños.
function transmitir(texto: string, pq: Paquete, trozo = 5) {
  const fuentes = new FiltroBloqueFuentes()
  const f = new FiltroNormativo(pq)
  let salida = ''
  for (let i = 0; i < texto.length; i += trozo) salida += f.agregar(fuentes.agregar(texto.slice(i, i + trozo)))
  return { salida: salida + f.agregar(fuentes.cerrar()) + f.cerrar(), f }
}
// Clave del fragmento (o afirmación) cuyo texto cumple un patrón.
const clave = (pq: Paquete, r: RegExp) => (pq.fragmentos.find((x) => r.test(x.texto)) ?? pq.afirmaciones.find((x) => r.test(x.pasaje)))!.clave
const sinEspacioInicial = (t: string) => !/^ /m.test(t)

;(async () => {
  const perfil = construirPerfil({ perfil: { estado: 'Nayarit', nivel: 'primaria', rol: 'Docente' }, instituciones: [], gruposActivos: [] })
  const fondo = ronda.publicaciones['a8597271']
  const pension = ronda.publicaciones['07b2cfb6']
  const g = ronda.respuestasGuardadas

  // ============ 1. Referencias: rangos, elisiones y fechas con letra ============
  const pqF = construirPaquete(datosDe(fondo.publicacion, fondo.unidades), g.fondoEnumeracion.pregunta, perfil)
  const kP = clave(pqF, /^PRIMERO\. Se reforman/)
  const kS = clave(pqF, /^SEGUNDO\. Se reforman los Transitorios/)
  const valida = (o: string) => validarOracion(o, pqF).map((h) => h.detalle)
  verificar(!valida(`Se derogan las secciones II y III del Capítulo II del Título III con sus respectivos artículos del 72 al 78 [${kP}].`).length
    && !valida(`Se derogan el artículo 80, el 81 y el artículo 82 [${kP}].`).length && !valida(`Se deroga el artículo 81 [${kP}].`).length
    && !valida(`Se derogan los artículos 73 al 77 [${kP}].`).length
    && valida(`Se derogan los artículos 72 al 88 [${kP}].`).some((d) => /72 al 88/.test(d))
    && valida(`Se derogan los artículos 79 al 83 [${kP}].`).some((d) => /79 al 83/.test(d))
    && valida(`Se deroga el artículo 5 [${kP}].`).length > 0
    && valida(`Se deroga el artículo 18 [${kS}].`).length > 0
    && !valida(`Ese decreto se publicó el 16 de marzo de 2023 [${kS}].`).length && valida(`Ese decreto se publicó el 16 de marzo de 2022 [${kS}].`).length > 0
    && !valida(`También se reformaron transitorios del decreto original de 2023 [${kS}].`).length
    && datosVerificables('los artículos 176 y 177').join() === 'artículos 176 y 177',
    'R1. Referencias: «del 72 al 78», «el 81» dentro de la enumeración y un subrango respaldan; «72 al 88» y «79 al 83» no (la fuente solo tiene un rango discontinuo y artículos sueltos); una fracción V o el Transitorio Décimo Octavo no son artículos; «dieciséis de marzo de dos mil veintitrés» respalda «16 de marzo de 2023» (no 2022) y «2023»')

  // ============ 2. Derogaciones (Fondo, relación completa) ============
  // Respuesta del modelo: la guardada (reformas, adiciones, transitorios
  // reformados) con sus claves, más las dos oraciones de derogaciones que el
  // filtro bloqueó en la ronda (registradas, completadas con su pasaje).
  const g2 = g.fondoEnumeracion.texto
  const reformas = g2.slice(g2.indexOf('El artículo 2; las fracciones'), g2.indexOf(' (págs. 22–23 · PRIMERO).\n\n**Lo que se ADICIONÓ'))
  const adiciones = g2.slice(g2.indexOf('Un tercer párrafo al artículo 3'), g2.indexOf(' (págs. 22–23 · PRIMERO).\n\n**Cambios'))
  const derogPrimero = `Las fracciones I, III, XIII, XXVII y XXX del artículo 4; el segundo párrafo del artículo 9; las fracciones I, II, III, IV y V del artículo 11; la fracción VI del artículo 21; las fracciones V y VI del artículo 57; el artículo 67; las secciones II y III del Capítulo II del Título III con sus respectivos artículos del 72 al 78; el artículo 79; el artículo 80; el artículo 81; el artículo 82; el artículo 83; el artículo 86; el artículo 87; el artículo 88; el artículo 90; el artículo 176, y el artículo 177 [${kP}].`
  const derogSegundo = `Se derogaron el Transitorio Décimo Octavo; el segundo párrafo del Transitorio Décimo Noveno; el Transitorio Vigésimo; el Transitorio Vigésimo Primero; el primer párrafo del Transitorio Vigésimo Segundo; el Transitorio Vigésimo Tercero; el Transitorio Vigésimo Cuarto, y el Transitorio Vigésimo Quinto, todos del decreto publicado el 16 de marzo de 2023 [${kS}].`
  const modelo2 = `La enumeración completa está en el artículo PRIMERO y en el artículo SEGUNDO del decreto [${kP}][${kS}].\n\n**Lo que se REFORMÓ (artículo PRIMERO)**\n${reformas} [${kP}].\n\n**Lo que se ADICIONÓ (artículo PRIMERO)**\n${adiciones} [${kP}].\n\n**Lo que se DEROGÓ (artículo PRIMERO)**\n${derogPrimero}\n\n**Cambios en transitorios del decreto original de 2023 (artículo SEGUNDO)**\nSe reformaron los transitorios Cuarto, Quinto, Octavo, Décimo Quinto, el primer párrafo del Transitorio Décimo Noveno, el tercer párrafo del Transitorio Vigésimo Segundo y el Transitorio Vigésimo Sexto [${kS}]. ${derogSegundo}`
  const r2 = transmitir(modelo2, pqF)
  const iDerog = r2.salida.indexOf('**Lo que se DEROGÓ')
  verificar(pqF.categorias.exhaustiva && pqF.categorias.pedidas.join() === 'reforma,adicion,derogacion' && r2.f.estadisticas.bloqueadas === 0 && r2.f.estadisticas.categorias === 0
    && iDerog > 0 && /el 81|artículo 81/.test(r2.salida.slice(iDerog)) && /artículo 177/.test(r2.salida.slice(iDerog)) && /Décimo Octavo/.test(r2.salida) && /16 de marzo de 2023 \(pág\. 37 · SEGUNDO\)/.test(r2.salida)
    && /La enumeración completa/.test(r2.salida) && sinEspacioInicial(r2.salida),
    'R2. «¿Cuáles son exactamente todos los artículos que se reformaron, adicionaron y derogaron?»: las derogaciones del PRIMERO («el 81», «del 72 al 78») y del SEGUNDO («16 de marzo de 2023» con letra en el texto) ya no se bloquean; las tres categorías quedan cubiertas, sin composición ni bloqueos')

  // Si el modelo omite o deforma la categoría, se compone en su lugar.
  const deformada = modelo2.replace(derogPrimero, `Se eliminaron fracciones del artículo 4 (I, III, XIII, XXVII y XXX), el segundo párrafo del artículo 9, secciones completas del Capítulo II del Título III (artículos 72 al 88, 90), los artículos 176 y 177 [${kP}].`)
  const r2b = transmitir(deformada, pqF)
  const seccion = r2b.salida.slice(r2b.salida.indexOf('**Lo que se DEROGÓ'), r2b.salida.indexOf('**Cambios en transitorios'))
  verificar(r2b.f.bloqueos.some((b) => b.motivo === 'dato_sin_respaldo' && /72 al 88/.test(b.detalle)) && /Según el texto oficial \(págs\. 22–23 · PRIMERO\): «Se derogan: las fracciones I, III, XIII, XXVII y XXX del artículo 4;[^»]*artículos del 72 al 78; el artículo 79; el artículo 80; el 81;[^»]*el artículo 177, todos de la Ley[^»]*»\./.test(seccion)
    && !/72 al 88/.test(r2b.salida) && (r2b.salida.match(/Se derogan: las fracciones I, III/g) ?? []).length === 1 && r2b.f.clavesUsadas.has(kP),
    'R3. Una derogación deformada («artículos 72 al 88») se bloquea y la categoría pedida se compone en su lugar con el segmento literal «Se derogan: …» del PRIMERO, su referencia exacta y sin duplicarse')

  // ============ 3. Derogaciones (Fondo, «¿Qué cambió?») ============
  const pqC = construirPaquete(datosDe(fondo.publicacion, fondo.unidades), g.fondoCambios.pregunta, perfil)
  const kPc = clave(pqC, /^PRIMERO\. Se reforman/)
  const kSc = clave(pqC, /^SEGUNDO\. Se reforman los Transitorios/)
  const modelo1 = `Se trata de un decreto que reforma, adiciona y deroga diversas disposiciones de esa ley.\n\nLos cambios son amplios.\n\n**Lo que se reformó**\nSe modificaron artículos centrales de la ley: el objeto (artículo 2), las reglas de interpretación y aplicación (artículos 6 y 7) y la obligatoriedad de las cuotas (artículo 10) [${kPc}]. También se reformaron varios transitorios del decreto original de 2023 [${kSc}].\n\n**Lo que se adicionó**\nSe incorporaron nuevos artículos, entre ellos el artículo 11 Bis, el 54 Bis y el 123 Bis [${kPc}].\n\n**Lo que se derogó**\nSe eliminaron fracciones del artículo 4 (I, III, XIII, XXVII y XXX), el segundo párrafo del artículo 9, todas las fracciones I a V del artículo 11, secciones completas del Capítulo II del Título III (artículos 72 al 88, 90), los artículos 176 y 177, y varios transitorios del decreto de 2023 [${kPc}][${kSc}].\n\n**Aspectos transitorios relevantes**\nCualquier referencia al nombre anterior del organismo deberá entenderse como "Fondo de Ahorro Nayarit" [${clave(pqC, /Fondo de Ahorro\s+Nayarit/)}].`
  const r1 = transmitir(modelo1, pqC)
  const s1 = r1.salida
  const iD = s1.indexOf('**Lo que se derogó**'), iA = s1.indexOf('**Aspectos transitorios')
  verificar(!pqC.categorias.exhaustiva && /decreto original de 2023 \(pág\. 37 · SEGUNDO\)/.test(s1) && iD > 0 && iA > iD
    && /«Se derogan: las fracciones I, III/.test(s1.slice(iD, iA)) && /«Se derogan: el Transitorio Décimo Octavo[^»]*dieciséis de marzo de dos mil veintitrés[^»]*»/.test(s1.slice(iD, iA))
    && !/72 al 88/.test(s1) && r1.f.estadisticas.categorias === 1 && !/\*\*Lo que se derogó\*\*[\s\S]*\*\*Lo que se derogó\*\*/.test(s1) && sinEspacioInicial(s1),
    'R4. «¿Qué cambió…?»: las tres categorías del decreto se verifican; la derogación bloqueada no deja la categoría vacía: en su propia sección se muestran los segmentos literales del PRIMERO y del SEGUNDO (con su fecha con letra), antes de la sección siguiente; «decreto original de 2023» ya se respalda')

  // Evidencia insuficiente para una categoría pedida: se dice, y no se
  // afirma que la enumeración esté completa.
  const pqI = construirPaquete(datosDe(fondo.publicacion, fondo.unidades), '¿Cuáles son exactamente los artículos que se reformaron, derogaron y abrogaron?', perfil)
  const rI = transmitir(`La enumeración completa de los cambios está en el decreto [${clave(pqI, /^PRIMERO\. Se reforman/)}].\n\n${derogPrimero.replace(/\[F\d+\]/, `[${clave(pqI, /^PRIMERO\. Se reforman/)}]`)}`, pqI)
  verificar(pqI.categorias.pedidas.includes('abrogacion') && rI.f.bloqueos.some((b) => b.motivo === 'completitud_sin_respaldo') && !/enumeración completa/.test(rI.salida)
    && /No encontré en el texto consultado una relación de abrogaciones\./.test(rI.salida) && /Lo que se reformó/.test(rI.salida),
    'R5. Categoría pedida sin evidencia (abrogaciones): se indica la limitación y no se afirma que la enumeración esté completa; la categoría pedida y omitida (reformas) se compone con su segmento literal')

  // ============ 4. Tablas (PENSIONISSSTE) ============
  const pqT = construirPaquete(datosDe(pension.publicacion, pension.unidades), g.pensionissste.pregunta, perfil)
  const kT = pqT.fragmentos[0].clave
  const conceptos = ['Expedición de estados de cuenta adicionales a los previstos en la Ley de los Sistemas de Ahorro para el Retiro', 'Reposición de documentos de la cuenta individual de los trabajadores', 'Consultas adicionales a las previstas en la Ley de los Sistemas de Ahorro para el Retiro', 'Pago de retiros programados', 'Por depósitos o retiros de la subcuenta de aportaciones voluntarias de los trabajadores afiliados']
  const introT = `El PENSIONISSSTE cobrará una comisión sobre saldo de 0.52% anual, vigente a partir del 1° de enero de 2027 [${kT}].\n\nEn cuanto a los servicios sin costo, el aviso establece que no se cobra comisión por los siguientes conceptos [${kT}]:\n\n`
  const cierreT = `\n\nAdemás, el aviso indica que no aplica comisión para SIEFORE Adicionales que manejen Ahorro Voluntario [${kT}].`
  const rT = transmitir(introT + conceptos.map((c) => `- ${c}`).join('\n') + cierreT, pqT)
  const listaT = rT.salida.split('\n').filter((l) => l.startsWith('- '))
  verificar(pqT.listas[0]?.tabla?.filas.length === 7 && rT.f.estadisticas.listasOficiales === 0 && listaT.length === 5 && !/0\.52%[^\n]*\n[\s\S]*- Comisión sobre saldo/.test(rT.salida)
    && !listaT.some((l) => /0\.52|No aplica|\|/.test(l)) && (rT.salida.match(/no aplica comisión para SIEFORE/gi) ?? []).length === 1 && !/\|/.test(rT.salida),
    'R6. «¿Qué servicios no tendrán costo?»: la selección del modelo (las 5 filas «No se cobra comisión») es semánticamente correcta y se conserva; no se sustituye por la tabla completa ni aparece 0.52% bajo «sin costo»; «No aplica» se dice una vez, aparte')

  const rT4 = transmitir(introT + conceptos.slice(0, 4).map((c) => `- ${c}`).join('\n') + cierreT, pqT)
  const listaT4 = rT4.salida.split('\n').filter((l) => l.startsWith('- '))
  const rTx = transmitir(introT + ['Comisión sobre saldo: 0.52% anual', ...conceptos].map((c) => `- ${c}`).join('\n'), pqT)
  const listaTx = rTx.salida.split('\n').filter((l) => l.startsWith('- '))
  verificar(rT4.f.estadisticas.listasOficiales === 1 && listaT4.length === 5 && listaT4.some((l) => /Pago de retiros programados/.test(l)) && !listaT4.some((l) => /0\.52|No aplica|\|/.test(l))
    && listaTx.length === 5 && !listaTx.some((l) => /0\.52/.test(l)) && rTx.f.bloqueos.some((b) => b.motivo === 'contradice_introduccion'),
    'R7. Integridad por grupo de la tabla: con 4 de 5 conceptos sin cobro se muestran los 5 del grupo (no las 7 filas); una fila de otro grupo (0.52%) bajo la introducción «no se cobra» no se muestra')

  const rTt = transmitir(`El aviso establece estas comisiones [${kT}]:\n- Comisión sobre saldo: 0.52% anual\n- Pago de retiros programados: no se cobra comisión\n\nEso es todo.`, pqT)
  const listaTt = rTt.salida.split('\n').filter((l) => l.startsWith('- '))
  verificar(listaTt.length === 7 && listaTt[0] === '- Comisión sobre saldo: 0.52% anual; vigente a partir del 1º de enero de 2027' && listaTt[1] === '- Comisión para SIEFORE Adicionales que manejen Ahorro Voluntario: No aplica'
    && listaTt.filter((l) => /: No se cobra comisión$/.test(l)).length === 5 && !/\|/.test(rTt.salida),
    'R8. Una enumeración de toda la tabla incompleta se sustituye por sus filas como «concepto: valor», conservando valor, unidad y condición (0.52% anual; vigente…), «No aplica» y «No se cobra comisión» distinguidos')

  // ============ 5. Referencias de ausencias y conceptos afines (Acuerdo 16) ============
  const pubs = JSON.parse(fixture('analisis-fovissste.json').toString('utf-8')) as PublicacionCentral[]
  const p16 = pubs.find((x) => x.identidad === 'dof:5804320')!
  const u16 = unirDocumentos([{ documento: null, unidades: segmentar((await extraerPaginas(fixture('dof-fovissste-16.html'), 'text/html', p16.url)).paginas) }])
  const pqS = construirPaquete(datosDe(p16, u16), g.subsidios.pregunta, perfil)
  const busqueda = pqS.metadatosEvidencia.find((x) => x.tipo === 'busqueda')
  const mTitulo = pqS.metadatosEvidencia.find((x) => x.tipo === 'titulo')!.clave
  const afines = pqS.ausencias.relacionados[0]?.fuentes ?? []
  const modeloS = `El término "subsidios" no aparece en ninguna parte del texto del Acuerdo 16.1395.2026 [${mTitulo}].\n\nEl documento sí establece esquemas relacionados con el acceso a vivienda, pero bajo términos distintos: crédito, financiamiento y arrendamiento [${mTitulo}].\n\nEl programa otorga créditos con tasas preferentes a derechohabientes de menores ingresos [${mTitulo}].`
  const rS = transmitir(modeloS, pqS)
  const lineasS = rS.salida.split('\n').filter(Boolean)
  verificar(!!busqueda && busqueda.referencia === 'búsqueda en todo el texto oficial' && ['credito', 'financiamiento', 'arrendamiento'].every((t) => afines.some((f) => f.termino === t))
    && /\[M\d+\]/.test(paqueteParaModelo(pqS).match(/Búsqueda literal en TODO el texto oficial[^\n]*/)?.[0] ?? '')
    && /no aparece en ninguna parte del texto del Acuerdo 16\.1395\.2026 \(búsqueda en todo el texto oficial\)\./.test(lineasS[0] ?? '')
    && /crédito, financiamiento y arrendamiento \((?!título)[^)]+\)\./.test(lineasS[1] ?? '') && !/título oficial/.test(rS.salida)
    && rS.f.bloqueos.some((b) => b.motivo === 'metadato_sin_significado') && !/tasas preferentes/.test(rS.salida),
    'R9. «¿Menciona subsidios?»: la ausencia se refiere a la búsqueda en todo el texto oficial (identificada como tal) y los conceptos afines a las disposiciones que los contienen; nunca al título; un contenido sustantivo respaldado solo por el título no se muestra')

  // ============ 6. Cifras con contexto y estado actual (Acuerdo 16, «El segundo») ============
  const pqA = construirPaquete(datosDe(p16, u16), '¿Qué dice el acuerdo de la Junta Directiva del ISSSTE?', perfil)
  const kTabla = clave(pqA, /Total \| 100,000/)
  const kPres = clave(pqA, /al menos 60,000 millones de pesos/)
  const kSeg = clave(pqA, /estructura orgánica/)
  const modeloA = `**Meta y presupuesto**\nLa meta es de 100,000 soluciones de vivienda distribuidas en todas las entidades federativas, con municipios preferentes en cada estado [${kTabla}]. Durante el periodo 2025-2030 se destinarán al menos 60,000 millones de pesos a partir del arranque del Programa [${kPres}].\n\n**¿Ya está operando?**\nNo de forma plena. La implementación está sujeta a la aprobación de la estructura orgánica por parte de la Comisión Ejecutiva del FOVISSSTE [${kSeg}]. Actualmente el programa ya opera en todo el país [${kSeg}].\n\n**Proyectos en curso**\nLos proyectos iniciados continuarán vigentes [${clave(pqA, /continuar[aá]n vigentes/)}].`
  const rA = transmitir(modeloA, pqA)
  const sA = rA.salida
  verificar(kTabla === kPres && !/Total/.test(sA) && !/\|/.test(sA) && !/100,000/.test(sA) && /^Durante el periodo 2025-2030 se destinarán al menos 60,000 millones de pesos a partir del arranque del Programa \([^)]+\)\.$/m.test(sA)
    && rA.f.bloqueos.some((b) => b.motivo === 'cuantificador_sin_respaldo') && sinEspacioInicial(sA),
    'R10. Cifras: «al menos 60,000 millones de pesos 2025-2030» se conserva con su pasaje; la oración de las 100,000 soluciones se bloquea y no se recupera la fila aislada «Total | 100,000» (ninguna cifra sin su concepto); sin espacios al inicio de línea')
  verificar(!/No de forma plena|ya opera en todo el país/.test(sA) && (sA.match(/El texto oficial no indica si ya está en operación\./g) ?? []).length === 1
    && /La implementación está sujeta a la aprobación de la estructura orgánica[^\n]*\(pág\. \d+ · Transitorio SEGUNDO\)|La implementación está sujeta a la aprobación de la estructura orgánica[^\n]*\(Transitorio SEGUNDO\)/.test(sA)
    && rA.f.bloqueos.filter((b) => b.motivo === 'estado_actual_sin_respaldo').length === 2 && /Proyectos en curso/.test(sA),
    'R11. Estado actual: «No de forma plena» y «Actualmente ya opera» (deducidos de condiciones jurídicas) no se muestran; se dice una vez que el texto oficial no indica si ya está en operación y las condiciones se muestran como tales, con su transitorio')

  // ============ 7. Bloques de fuentes: streaming, persistencia y recarga ============
  const aguas = g.aguas.texto
  const recortes = [1, 2, 3, 5, 7, 13, aguas.length]
  const porTrozos = recortes.map((n) => { const f = new FiltroBloqueFuentes(); let s = ''; for (let i = 0; i < aguas.length; i += n) s += f.agregar(aguas.slice(i, i + n)); return s + f.cerrar() })
  const fragmentado = (() => { const f = new FiltroBloqueFuentes(); const i = aguas.indexOf('Fuente:') + 4; return f.agregar(aguas.slice(0, i)) + f.agregar(aguas.slice(i)) + f.cerrar() })()
  const cuerpo = aguas.slice(0, aguas.indexOf('\n\nFuente:'))
  const fuentesAguas: FuenteConfirmada[] = [
    { tipo: 'oficial_externa', titulo: 'Ley de Aguas Nacionales — Cámara de Diputados, última reforma DOF 11-12-2025 (PDF)', url: 'https://www.diputados.gob.mx/LeyesBiblio/pdf/LAN.pdf', consultadoEn: '2026-12-15T21:06:10.482Z' },
    { tipo: 'oficial_externa', titulo: 'Ley de Aguas Nacionales — Cámara de Diputados, última reforma DOF 11-12-2025 (Word)', url: 'https://www.diputados.gob.mx/LeyesBiblio/doc/LAN.doc', consultadoEn: '2026-12-15T21:06:10.482Z' },
  ]
  const crudo = `${porTrozos[0]}${marcadorFuentesConfirmadas(fuentesAguas)}`
  const recargado = mensajeDeRespuesta(crudo)
  const html = renderToStaticMarkup(createElement(FuentesVerificadas, { fuentes: extraerFuentesConfirmadas(crudo).fuentesConfirmadas }))
  verificar(porTrozos.every((x) => x === porTrozos[0]) && fragmentado === porTrozos[0] && quitarBloqueFuentes(aguas) === porTrozos[0].replace(/\s+$/, '')
    && porTrozos[0].replace(/\s+$/, '') === cuerpo && !/Fuente:|SEP\/DOF/.test(porTrozos[0]) && /reglamentaria del Artículo 27 de la Constitución/.test(porTrozos[0])
    && recargado?.texto === cuerpo && html.includes('LeyesBiblio/pdf/LAN.pdf') && html.includes('LeyesBiblio/doc/LAN.doc') && /\(PDF\)/.test(html) && /\(Word\)/.test(html) && !/SEP/.test(html),
    'R12. Ley de Aguas: el bloque «Fuente:\\nSEP/DOF – …» del modelo se quita durante el streaming con cualquier corte (incluido «Fuen|te:»); lo transmitido, lo guardado y lo recargado coinciden; la referencia constitucional se conserva; las fuentes verificadas PDF y Word se presentan juntas, sin atribución a la SEP')

  const variantes: [string, string][] = [
    ['Texto.\n\n**Fuentes consultadas:**\n- DOF\n- SEP\n\nY sigue la explicación.', 'Texto.\n\nY sigue la explicación.'],
    ['Texto.\n\n---\n\nFuentes:\n\n1. Diario Oficial de la Federación\n2. gob.mx\nConclusión.', 'Texto.\n\nConclusión.'],
    ['Texto.\nFuente oficial: Diario Oficial de la Federación, 11/12/2026\nEl decreto establece algo más.', 'Texto.\nEl decreto establece algo más.'],
    ['Texto.\n\n📚 Referencias:\n\nDiario Oficial de la Federación, consultado en dof.gob.mx\n\nPor último, conviene revisarlo.', 'Texto.\n\nPor último, conviene revisarlo.'],
    ['Texto.\n\nBibliografía:\n\nEn resumen, la ley regula el agua.', 'Texto.\n\nEn resumen, la ley regula el agua.'],
    ['La fuente de financiamiento: recursos federales, conforme al artículo 4 de la Ley.', 'La fuente de financiamiento: recursos federales, conforme al artículo 4 de la Ley.'],
  ]
  const okVariantes = variantes.every(([entrada, esperado]) => [1, 3, 8].every((n) => { const f = new FiltroBloqueFuentes(); let s = ''; for (let i = 0; i < entrada.length; i += n) s += f.agregar(entrada.slice(i, i + n)); return (s + f.cerrar()).replace(/\s+$/, '') === esperado }))
  // Turno normativo (CONSAR): el bloque «Fuente:\nDiario Oficial… – …» no llega
  // al filtro normativo ni cuenta como bloqueo.
  const rN = transmitir(`El aviso publica la comisión [${kT}].\n\nFuente:\nDiario Oficial de la Federación – Aviso que contiene las comisiones por administración de Cuentas Individuales`, pqT)
  verificar(okVariantes && !/Fuente|Diario Oficial/.test(rN.salida) && rN.f.estadisticas.bloqueadas === 0 && /publica la comisión/.test(rN.salida),
    'R13. Variantes de bloques de fuentes (viñetas, numeradas, prosa, en una línea, con emoji y separador) se quitan sin eliminar el contenido que continúa ni referencias legítimas; en un turno normativo el bloque se quita antes del filtro, sin contarse como bloqueo')

  // ============ 8. Montos, referencias y exclusiones (Boletín 429 de la SEP, texto oficial) ============
  const texto429 = [
    'El secretario de Educación Pública, Mario Delgado Carrillo, informó que, a partir de hoy, 15 de diciembre, la SEP, a través de la Coordinación Nacional de Becas para el Bienestar (CNBB) y el Banco del Bienestar, inicia la dispersión de recursos de la Beca Universal Rita Cetina de continuidad para más de 5.2 millones de estudiantes de secundaria de escuelas públicas, correspondiente al bimestre noviembre-diciembre.',
    'Delgado Carrillo destacó que las familias beneficiarias recibirán mil 900 pesos por estudiante de secundaria y que, en caso de tener más de un hijo inscrito en este nivel educativo, se depositarán 700 pesos adicionales por cada estudiante.',
    'El coordinador nacional de Becas para el Bienestar, Julio León Trujillo, invitó a las familias beneficiarias a consultar el calendario y estar pendientes de la fecha que les corresponde para recibir oportunamente el depósito directamente en su tarjeta del Banco del Bienestar. Recordó que este calendario de pagos aplica únicamente para las familias beneficiarias de continuidad.',
  ].join('\n')
  const p429: PublicacionCentral = { ...p16, identidad: 'gobmx:/sep/prensa/boletin-429', fuente: 'sep-prensa', titulo: 'Boletín 429. Inicia dispersión de la Beca Rita Cetina para 5.2 millones de estudiantes de secundaria: Mario Delgado', dependencia: 'SEP — comunicados (gob.mx)', url: 'https://www.gob.mx/sep/prensa/boletin-429', analisis: null, estado_central: 'pendiente_revision', fecha_entrada_vigor: null }
  const u429 = unirDocumentos([{ documento: null, unidades: segmentar([{ num: null as unknown as number, texto: texto429 }]) }])
  const pqB = construirPaquete(datosDe(p429, u429), '¿Qué dice el boletín de la Beca Rita Cetina?', perfil)
  const kB = pqB.fragmentos[0].clave
  const rB = transmitir(`El boletín informa que inicia la dispersión de la Beca Universal Rita Cetina para más de 5.2 millones de estudiantes de secundaria [${kB}]. Las familias recibirán $1,900 por estudiante de secundaria y $700 adicionales por cada otro estudiante inscrito en ese nivel [${kB}]. Los depósitos llegan a la tarjeta del Banco del Bienestar [${kB}].\n\nUn dato importante: este calendario aplica únicamente para las familias beneficiarias de continuidad, no para nuevos registros [${kB}].`, pqB)
  const estrictos = ['Las familias recibirán $1,900 por cada 5.2 millones [F1].', 'Se depositarán $700 millones adicionales [F1].', 'Recibirán 1,900 becas [F1].', 'Se depositarán $7,000 [F1].'].map((o) => validarOracion(o.replace('F1', kB), pqB).length > 0)
  verificar(/\$1,900 por estudiante de secundaria y \$700 adicionales/.test(rB.salida) && !rB.f.bloqueos.some((b) => b.motivo === 'dato_sin_respaldo')
    && estrictos.join() === 'false,true,false,true' && validarOracion(`Recibirán 1,900 pesos [${kB}].`, pqB).length === 0,
    'R14. Montos: «mil 900 pesos» y «700 pesos» del texto oficial respaldan «$1,900» y «$700»; la validación sigue estricta (millones, otra cifra o un monto inexistente no se respaldan)')
  const generica = (rB.salida.match(/\(texto del boletín\)/g) ?? []).length
  const rRef = transmitir(`Se reforma el artículo 2 [${kP}]. Se deroga el artículo 67 [${kP}]. También se reformaron transitorios del decreto original de 2023 [${kS}].`, pqF)
  verificar(generica === 1 && !/cuerpo del documento/.test(rB.salida) && (rRef.salida.split('\n\n')[0].match(/\(págs\. 22–23 · PRIMERO\)/g) ?? []).length === 2 && /\(pág\. 37 · SEGUNDO\)/.test(rRef.salida.split('\n\n')[0]),
    'R15. Referencias: la genérica de un texto sin divisiones («texto del boletín») se muestra una sola vez; las específicas (artículos, transitorios) se conservan en cada oración')
  verificar(!/nuevos registros/.test(rB.salida) && rB.f.bloqueos.some((b) => b.motivo === 'exclusion_sin_respaldo') && /«[^»]*Recordó que este calendario de pagos aplica únicamente para las familias beneficiarias de continuidad\.»/.test(rB.salida),
    'R16. Inferencias: «…de continuidad, no para nuevos registros» (exclusión que el texto no dice) no se presenta como afirmación del documento; en su lugar se muestra la oración literal que sí lo establece')

  console.log(`\n${total - fallos}/${total} verificaciones correctas`)
  if (fallos) process.exit(1)
})().catch((e) => { console.error(e); process.exit(1) })
