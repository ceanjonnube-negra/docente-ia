// Vigilancia oficial, etapa 3B-1 (sin IA ni red): perfil del docente con
// datos confirmados, aplicabilidad determinista, exclusión de lo no
// verificado, agrupación que conserva identidades, prioridad y tope.
//   npx tsx scripts/verificar-vigilancia-entrega.ts

export {}

import { claveEntidad, construirPerfil, evaluarAplicabilidad, seleccionarEntrega, similares, type PublicacionCentral } from '../lib/vigilancia/entrega'

let fallos = 0
let total = 0
function verificar(ok: boolean, nombre: string) {
  total++
  if (!ok) fallos++
  console.log(`${ok ? '✓' : '✗'} ${nombre}`)
}

let n = 0
const pub = (p: Partial<PublicacionCentral> & { aplic?: NonNullable<PublicacionCentral['analisis']>['aplicabilidad'] }): PublicacionCentral => ({
  novedad_id: `n${++n}`, documento_id: `d${n}`, version_id: `v${n}`, identidad: `dof:${5800000 + n}`, fuente: 'dof-indice',
  titulo: 'Acuerdo de prueba', dependencia: 'SEP', url: `https://dof.gob.mx/nota_detalle.php?codigo=${5800000 + n}`, fecha_publicacion: '2026-12-10', entidad_fuente: null,
  estado_central: 'publicable', triaje: { relevancia: 'media' }, vigencia_juridica: 'desconocida', fecha_entrada_vigor: null,
  analisis: { naturaleza: 'acto_administrativo', resumen: 'r', fechas: [], acciones: [], aplicabilidad: p.aplic ?? { ambito: 'federal', niveles: ['indeterminado'], funciones: ['indeterminado'], regimen_laboral: ['indeterminado'], entidades: [], condiciones: [] } },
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

console.log(`\n${total - fallos}/${total} verificaciones correctas`)
process.exit(fallos ? 1 : 0)
