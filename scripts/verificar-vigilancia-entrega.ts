// Vigilancia oficial, etapa 3B-1 (sin IA ni red): perfil del docente con
// datos confirmados, aplicabilidad determinista, exclusión de lo no
// verificado, agrupación que conserva identidades, prioridad y tope.
//   npx tsx scripts/verificar-vigilancia-entrega.ts

export {}

import { idEntregaNovedades, mensajeDeEntrega, novedadesDeEntrega, textoNovedadesOficiales } from '../lib/asistente/novedadesOficiales'
import { textoParaCopiar } from '../lib/asistente/copiarRespuesta'
import { claveEntidad, construirPerfil, evaluarAplicabilidad, seleccionarEntrega, similares, vinculoConDocente, type PublicacionCentral } from '../lib/vigilancia/entrega'

let fallos = 0
let total = 0
function verificar(ok: boolean, nombre: string) {
  total++
  if (!ok) fallos++
  console.log(`${ok ? '✓' : '✗'} ${nombre}`)
}

let n = 0
const pub = (p: Partial<PublicacionCentral> & { aplic?: NonNullable<PublicacionCentral['analisis']>['aplicabilidad']; cita?: string }): PublicacionCentral => ({
  novedad_id: `n${++n}`, documento_id: `d${n}`, version_id: `v${n}`, identidad: `dof:${5800000 + n}`, fuente: 'dof-indice',
  titulo: 'Acuerdo de prueba', dependencia: 'SEP', url: `https://dof.gob.mx/nota_detalle.php?codigo=${5800000 + n}`, fecha_publicacion: '2026-12-10', entidad_fuente: null,
  estado_central: 'publicable', triaje: { relevancia: 'media' }, vigencia_juridica: 'desconocida', fecha_entrada_vigor: null,
  analisis: { naturaleza: 'acto_administrativo', resumen: 'r', fechas: [], acciones: [], afirmaciones: [{ texto: 't', cita: p.cita ?? 'Las presentes disposiciones son aplicables al personal docente de las escuelas públicas.' }], aplicabilidad: p.aplic ?? { ambito: 'federal', niveles: ['indeterminado'], funciones: ['indeterminado'], regimen_laboral: ['indeterminado'], entidades: [], condiciones: [] } },
  ...p,
})

// ============================ Perfil ============================
verificar(claveEntidad('Nayarit') === 'NT' && claveEntidad('Estado de México') === 'MC' && claveEntidad('CDMX') === 'DF' && claveEntidad('nuevo leon') === 'NL' && claveEntidad('Estado Ficticio') === null && claveEntidad('NT') === 'NT',
  'E1. Entidades: nombres, alias y claves de RENAPO para las 32; lo no reconocible no se adivina')
const docente = construirPerfil({ perfil: { estado: null, nivel: null, rol: 'Docente' }, instituciones: [{ estado: 'Nayarit' }], gruposActivos: [{ nivel_educativo: 'Primaria' }, { nivel_educativo: 'Telesecundaria' }] })
const sinDatos = construirPerfil({ perfil: { estado: 'Estado Ficticio', nivel: null, rol: null }, instituciones: [], gruposActivos: [] })
verificar(docente.entidades.join() === 'NT' && docente.niveles.sort().join() === 'primaria,secundaria' && docente.funciones.join() === 'docente_frente_a_grupo' && !docente.faltantes.length
  && sinDatos.entidades.length === 0 && sinDatos.faltantes.join() === 'entidad,nivel educativo,función',
  'E2. Perfil con datos confirmados: entidad de sus instituciones, niveles de TODOS sus grupos activos y función; lo que falta se registra')

// ============================ Aplicabilidad ============================
const estatal = (entidad: string, niveles = ['primaria']) => pub({ fuente: 'nay-periodico-oficial', entidad_fuente: entidad, aplic: { ambito: 'estatal', entidades: [entidad], niveles, funciones: ['docente_frente_a_grupo'], regimen_laboral: ['indeterminado'], condiciones: [] } })
verificar(evaluarAplicabilidad(estatal('NT'), docente).resultado === 'aplica'
  && evaluarAplicabilidad(estatal('JC'), docente).resultado === 'no_aplica'
  && evaluarAplicabilidad(estatal('NT', ['otros_niveles']), docente).resultado === 'no_aplica'
  && evaluarAplicabilidad(estatal('NT', ['preescolar']), docente).resultado === 'no_aplica'
  && evaluarAplicabilidad(estatal('Nayarit'), docente).resultado === 'aplica',
  'E3. Aplica solo si coinciden entidad, nivel de alguno de sus grupos y función; otra entidad u otro nivel → no aplica')
const regimen = evaluarAplicabilidad(pub({ aplic: { ambito: 'federal', niveles: ['primaria'], funciones: ['docente_frente_a_grupo'], regimen_laboral: ['federal'], entidades: [], condiciones: [] } }), docente)
const federalGeneral = evaluarAplicabilidad(pub({}), docente)
const sinEntidad = evaluarAplicabilidad(estatal('NT'), sinDatos)
verificar(regimen.resultado === 'puede_aplicar' && regimen.faltantes.join() === 'régimen laboral' && regimen.condiciones.some((c) => /régimen laboral: federal/.test(c))
  && federalGeneral.resultado === 'puede_aplicar' && sinEntidad.resultado === 'puede_aplicar' && sinEntidad.faltantes.includes('entidad'),
  'E4. Sin un dato confirmado (régimen laboral, entidad) o sin precisión del texto, la aplicabilidad queda condicional y dice qué falta, sin inventarlo')
verificar(evaluarAplicabilidad(pub({ aplic: { ambito: 'estatal', entidades: ['NT'], niveles: ['primaria', 'secundaria'], funciones: ['personal_de_apoyo'], regimen_laboral: [], condiciones: [] } }), docente).resultado === 'no_aplica',
  'E5. Lo dirigido a otra función (personal de apoyo) no aplica a un docente frente a grupo')

// ============================ Selección ============================
const hoy = '2026-12-12'
const revision = pub({ estado_central: 'pendiente_revision', triaje: { relevancia: 'alta' } })
const entregada = pub({})
const antigua = pub({ fecha_publicacion: '2026-09-01' })
const noAplica = estatal('JC')
const e = seleccionarEntrega([revision, entregada, antigua, noAplica, pub({})], docente, { hoy, entregadas: new Set([entregada.novedad_id]) })
verificar(e.grupos.length === 1 && !e.grupos.some((g) => g.publicaciones.some((p) => p.novedad_id === revision.novedad_id)) && e.resumen.en_revision === 1 && e.resumen.ya_entregadas === 1 && e.resumen.fuera_de_ventana === 1 && e.resumen.no_aplica === 1,
  'E6. Nunca se entrega lo que está en revisión; tampoco lo ya entregado, lo que no aplica ni lo anterior a la ventana (sigue en la base para consulta)')

const a17 = pub({ titulo: 'Acuerdo 17.1395.2026 mediante el cual la Junta Directiva del Instituto de Seguridad y Servicios Sociales de los Trabajadores del Estado, aprobó el Programa Anual de Esquemas de Financiamiento 2027 del FOVISSSTE.', dependencia: 'ISSSTE', fecha_publicacion: '2026-12-01' })
const a20 = pub({ titulo: 'Acuerdo 20.1395.2026 mediante el cual la Junta Directiva del Instituto de Seguridad y Servicios Sociales de los Trabajadores del Estado, aprobó el Programa de Financiamiento 2027 del FOVISSSTE.', dependencia: 'ISSSTE', fecha_publicacion: '2026-11-17', identidad: 'dof:5803871', fuente: 'dof-sumario' })
const a16 = pub({ titulo: 'Acuerdo 16.1395.2026 mediante el cual la Junta Directiva del Instituto de Seguridad y Servicios Sociales de los Trabajadores del Estado, aprobó el Programa de Vivienda para el Bienestar del FOVISSSTE y sus Lineamientos Generales.', dependencia: 'ISSSTE', fecha_publicacion: '2026-11-19' })
const g = seleccionarEntrega([a17, a20, a16], docente, { hoy })
const grupo1720 = g.grupos.find((x) => x.publicaciones.some((p) => p.novedad_id === a17.novedad_id))!
verificar(similares(a17, a20) && !similares(a17, a16) && g.grupos.length === 2 && grupo1720.publicaciones.length === 2
  && grupo1720.publicaciones.map((p) => `${p.identidad}|${p.fuente}|${p.fecha_publicacion}|${p.version_id}`).sort().join() === [a17, a20].map((p) => `${p.identidad}|${p.fuente}|${p.fecha_publicacion}|${p.version_id}`).sort().join(),
  'E7. Agrupación temática (acuerdos 17 y 20 del mismo programa FOVISSSTE) sin fusionar identidades: cada uno conserva identidad, fuente, fecha y versión; el 16 (otro programa) va aparte')

const urgente = pub({ titulo: 'Lineamientos para la inscripción escolar 2027', triaje: { relevancia: 'alta' }, aplic: { ambito: 'estatal', entidades: ['NT'], niveles: ['primaria'], funciones: ['docente_frente_a_grupo'], regimen_laboral: [], condiciones: [] }, analisis: { naturaleza: 'norma_nueva', fechas: [{ tipo: 'plazo', fecha: '2026-12-20', descripcion: 'Registro' }], acciones: [{ descripcion: 'Registrar', fecha_limite: '2026-12-20' }], aplicabilidad: { ambito: 'estatal', entidades: ['NT'], niveles: ['primaria'], funciones: ['docente_frente_a_grupo'], regimen_laboral: [], condiciones: [] } } })
const muchas = Array.from({ length: 9 }, (_, i) => pub({ titulo: `Aviso distinto número ${i} sobre tema ${['agua', 'luz', 'gas', 'vias', 'aduana', 'pesca', 'minas', 'radio', 'aves'][i]}`, dependencia: `Dependencia ${i}` }))
const s = seleccionarEntrega([...muchas, urgente], docente, { hoy })
verificar(s.grupos.length === 5 && s.resumen.grupos_disponibles === 10 && s.grupos[0].publicaciones[0].novedad_id === urgente.novedad_id && s.grupos[0].razones.some((r) => /fecha próxima: 2026-12-20/.test(r)),
  'E8. Tope de 5 grupos por entrega, priorizando relevancia, aplicabilidad y urgencia (plazo próximo primero)')

// ====================== Vínculo con el docente (3B-2) ======================
const afore = pub({ cita: 'Las Administradoras de Fondos para el Retiro y las empresas operadoras de la Base de Datos Nacional SAR deberán cerrar los días señalados.' })
const fovissste = pub({ cita: 'Personas derechohabientes del FOVISSSTE con ingreso total mensual de hasta 2 salarios mínimos que no cuenten con vivienda propia.' })
const paae = pub({ cita: 'Listado de vacancias de plazas iniciales del personal de apoyo y asistencia a la educación.', aplic: { ambito: 'estatal', entidades: ['NT'], niveles: ['primaria'], funciones: ['personal_de_apoyo'], regimen_laboral: [], condiciones: [] } })
verificar(vinculoConDocente(afore).vinculo === 'institucional' && evaluarAplicabilidad(afore, sinDatos).resultado === 'no_aplica' && evaluarAplicabilidad(afore, docente).resultado === 'no_aplica',
  'E9. Una disposición dirigida a las AFORE es institucional: no se entrega, aunque falten datos en el perfil del docente')
const ind = evaluarAplicabilidad(fovissste, docente)
verificar(vinculoConDocente(fovissste).vinculo === 'indirecto' && ind.resultado === 'puede_aplicar' && ind.dirigidaA === 'personas derechohabientes del FOVISSSTE con ingreso total mensual de hasta 2 salarios mínimos que no cuenten con vivienda propia',
  'E10. Efecto indirecto acreditado por la cita verificada (derechohabientes del FOVISSSTE): condicional, con esa condición textual')
verificar(evaluarAplicabilidad(paae, sinDatos).resultado === 'no_aplica', 'E11. Lo dirigido a personal de apoyo no se entrega a un docente aunque su perfil no tenga función registrada')

// ====================== Mensaje en el Chat (3B-2) ======================
const fov17 = { ...a17, url: 'https://dof.gob.mx/nota_detalle.php?codigo=5806134&fecha=01/12/2026', fecha_entrada_vigor: '2027-01-01', analisis: { ...a17.analisis!, resumen: 'El Programa entra en vigor el 1° de enero de 2027.', afirmaciones: [{ texto: 't', cita: 'personas derechohabientes del FOVISSSTE' }] } }
const entregaReal = seleccionarEntrega([fov17], docente, { hoy })
const texto = textoNovedadesOficiales(entregaReal.grupos)!
verificar(textoNovedadesOficiales([]) === null && /\*\*Programa Anual de Esquemas de Financiamiento 2027 del FOVISSSTE\*\*/.test(texto) && /Acto administrativo · publicado el 1 de diciembre de 2026 \(DOF\) · entra en vigor el 1 de enero de 2027/.test(texto)
  && /Dirigido a personas derechohabientes del FOVISSSTE\. Te aplica si estás en ese caso\./.test(texto) && !/Puede aplicarle si forma parte de/.test(texto) && /\[Documento oficial\]\(https:\/\/dof\.gob\.mx\/nota_detalle\.php\?codigo=5806134/.test(texto),
  'E12. Mensaje breve y determinista: título, naturaleza, publicación y vigencia por separado, condición acreditada y enlace oficial; sin novedades no hay mensaje')
const ids = novedadesDeEntrega(entregaReal)
verificar(idEntregaNovedades(ids) === idEntregaNovedades([...ids].reverse()) && /^novedades-[a-z0-9]{6,40}$/.test(idEntregaNovedades(ids)) && idEntregaNovedades(['x']) !== idEntregaNovedades(['y']),
  'E13. Identidad estable de la entrega (misma selección → mismo mensaje), válida para la base')
const copia = textoParaCopiar({ rol: 'asistente', texto })
verificar(!!copia && /Programa Anual de Esquemas de Financiamiento 2027/.test(copia) && !/\*\*/.test(copia), 'E14. «Copiar» funciona con el mensaje de novedades (texto limpio, sin Markdown)')
const conLimitaciones = textoNovedadesOficiales(seleccionarEntrega([{ ...fov17, novedad_id: 'z1', analisis: { ...fov17.analisis!, naturaleza: 'reforma', alcance: 'parcial', cobertura: { adjuntos: [{ estado: 'no_analizado' }] } }, fecha_entrada_vigor: null }], docente, { hoy }).grupos)!
verificar(/Ten en cuenta: el análisis cubre solo una parte del documento; hay anexos que no se analizaron; el texto no fija una fecha de entrada en vigor\./.test(conLimitaciones), 'E15. Las limitaciones (cobertura parcial, anexos no analizados, vigencia no fijada) se muestran')

// ============ Correcciones tras la prueba en iPhone (3B-2) ============
// Condición completa: la población se toma hasta el fin de la oración (antes
// se cortaba en «de hasta» por una expresión que ignoraba mayúsculas).
const conIds = pub({ titulo: 'Acuerdo 17.1395.2026 mediante el cual la Junta Directiva del Instituto de Seguridad y Servicios Sociales de los Trabajadores del Estado, aprobó el Programa Anual de Esquemas de Financiamiento 2027 del FOVISSSTE.',
  aplic: { ambito: 'federal', niveles: ['indeterminado'], funciones: ['indeterminado'], regimen_laboral: ['indeterminado'], entidades: [], condiciones: [], afirmacion_ids: ['A3'] } })
conIds.analisis!.afirmaciones = [
  { id: 'A4', texto: 't', cita: 'se prevé el otorgamiento de hasta 25,000 créditos, para facilitar la adquisición de vivienda de las personas trabajadoras de menores ingresos.' },
  { id: 'A3', texto: 't', cita: 'El Programa prevé hasta 48,000 créditos hipotecarios y 13,000 acciones de vivienda para las personas derechohabientes.' },
]
verificar(vinculoConDocente(conIds).dirigidaA === 'las personas derechohabientes del FOVISSSTE',
  'E16. La población sale de las afirmaciones que sustentan la aplicabilidad (el programa completo, no un subprograma); la institución, del título oficial')
const redundante = { ...fov17, novedad_id: 'r1', analisis: { ...fov17.analisis!, resumen: 'El Programa entra en vigor el 1° de enero de 2027. La población objetivo son derechohabientes. Prevé 48,000 créditos. Incluye 13,000 acciones. Tiene metodología nueva.' } }
const t2 = textoNovedadesOficiales(seleccionarEntrega([redundante], docente, { hoy }).grupos)!
verificar(!/entra en vigor el 1° de enero/.test(t2) && !/población objetivo/.test(t2) && /Prevé 48,000 créditos\. Incluye 13,000 acciones\./.test(t2) && !/metodología nueva/.test(t2) && /^Hay una novedad oficial reciente que puede interesarte:/.test(t2),
  'E17. Resumen breve (dos oraciones) sin repetir el encabezado (vigencia) ni la población; redacción natural')

// ============ Pantalla inicial: el mensaje es el snapshot entregado ============
const snapshot = { id: 'novedades-abc123def4567890', texto: 'Hay 2 novedades oficiales recientes que pueden interesarte: …', contenido: { entrega: 'novedades-abc123def4567890' }, estado: 'vista', novedades: ['n1', 'n2'], versiones: ['v1', 'v2'], creada_en: '2026-12-13T06:00:00Z' }
const m = mensajeDeEntrega(snapshot)
verificar(m.id === snapshot.id && m.texto === snapshot.texto && m.rol === 'asistente' && m.novedadesOficiales?.entrega === snapshot.id && m.novedadesOficiales.versiones?.join() === 'v1,v2'
  && m.novedadesOficiales.estado === 'vista' && m.acciones?.[0]?.id === 'descartar_novedades' && !!textoParaCopiar(m),
  'E18. El mensaje de la pantalla inicial es exactamente el snapshot entregado (texto, identidad, versiones), con Descartar y Copiar; «vista» no lo oculta')

// ============================ Respaldo del triaje ============================
// Cuando el análisis no precisa niveles ni ámbito, se usan los explícitos del
// triaje (niveles básicos; ámbito estatal con la entidad de la fuente); lo
// indeterminado no restringe y lo laboral transversal conserva su aplicabilidad.
const primaria = construirPerfil({ perfil: { estado: 'Nayarit', nivel: 'primaria', rol: 'docente' }, instituciones: [], gruposActivos: [{ nivel_educativo: 'Primaria' }] })
const secundaria = construirPerfil({ perfil: { estado: 'Nayarit', nivel: 'secundaria', rol: 'docente' }, instituciones: [], gruposActivos: [{ nivel_educativo: 'Secundaria' }] })
const sinPrecisar = { ambito: 'indeterminado', niveles: ['indeterminado'], funciones: ['indeterminado'], regimen_laboral: ['indeterminado'], entidades: [], condiciones: [] }
const conTriaje = (triaje: PublicacionCentral['triaje'], extra: Partial<PublicacionCentral> = {}, aplic = sinPrecisar) => pub({ triaje, aplic, ...extra })
const beca = conTriaje({ relevancia: 'media', niveles: ['secundaria'], materias: ['administracion_escolar'], ambito: 'federal' })
const becaP = evaluarAplicabilidad(beca, primaria)
const becaS = evaluarAplicabilidad(beca, secundaria)
const indet = evaluarAplicabilidad(conTriaje({ relevancia: 'media', niveles: ['indeterminado'], materias: ['educacion_basica'] }), primaria)
const otros = evaluarAplicabilidad(conTriaje({ relevancia: 'media', niveles: ['otros_niveles'], materias: ['educacion_basica'] }), primaria)
const pension = evaluarAplicabilidad(conTriaje({ relevancia: 'alta', niveles: ['secundaria'], materias: ['seguridad_social_pensiones'] }), primaria)
const manda = evaluarAplicabilidad(conTriaje({ relevancia: 'media', niveles: ['secundaria'], materias: ['educacion_basica'] }, {}, { ...sinPrecisar, niveles: ['primaria'] }), primaria)
const general = evaluarAplicabilidad(conTriaje({ relevancia: 'media', niveles: ['educacion_basica_general'], materias: ['educacion_basica'] }), primaria)
const otraEntidad = evaluarAplicabilidad(conTriaje({ relevancia: 'media', niveles: ['primaria'], materias: ['educacion_basica'], ambito: 'estatal' }, { fuente: 'nay-periodico-oficial', entidad_fuente: 'JC' }), primaria)
const mismaEntidad = evaluarAplicabilidad(conTriaje({ relevancia: 'media', niveles: ['primaria'], materias: ['educacion_basica'], ambito: 'estatal' }, { fuente: 'nay-periodico-oficial', entidad_fuente: 'NT' }), primaria)
const estatalSinEntidad = evaluarAplicabilidad(conTriaje({ relevancia: 'media', niveles: ['primaria'], materias: ['educacion_basica'], ambito: 'estatal' }), primaria)
const federalTriaje = evaluarAplicabilidad(conTriaje({ relevancia: 'media', niveles: ['primaria'], materias: ['educacion_basica'], ambito: 'federal' }, { entidad_fuente: 'JC' }), primaria)
verificar(becaP.resultado === 'no_aplica' && becaP.motivos.includes('dirigida a secundaria (según el triaje)') && becaS.resultado !== 'no_aplica' && becaS.motivos.includes('coincide con el nivel de sus grupos (según el triaje)')
  && indet.resultado === 'puede_aplicar' && otros.resultado === 'puede_aplicar' && pension.resultado !== 'no_aplica'
  && manda.resultado !== 'no_aplica' && manda.motivos.includes('coincide con el nivel de sus grupos') && general.resultado !== 'no_aplica'
  && otraEntidad.resultado === 'no_aplica' && otraEntidad.motivos.includes('dirigida a JC (según el triaje)') && mismaEntidad.resultado !== 'no_aplica'
  && estatalSinEntidad.resultado !== 'no_aplica' && federalTriaje.resultado !== 'no_aplica',
  'E13. Respaldo del triaje: sin niveles del análisis, «secundaria» del triaje no se presenta a primaria (motivo marcado «según el triaje») y sí a secundaria; «indeterminado» u «otros niveles» no restringen; lo laboral transversal (pensiones) conserva su aplicabilidad; el análisis manda cuando precisa; ámbito estatal del triaje con la entidad de la fuente acota, sin entidad o federal no')

console.log(`\n${total - fallos}/${total} verificaciones correctas`)
process.exit(fallos ? 1 : 0)
