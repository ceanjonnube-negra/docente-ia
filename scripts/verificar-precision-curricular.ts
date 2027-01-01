// scripts/verificar-precision-curricular.ts
//
// Precisión curricular (etapa 4) — regresión «La fonda de las fracciones»
// (Production, 2026-12-31): 4.º de primaria, Saberes y Pensamiento Científico.
// La MISMA generación elige los PDA pertinentes (se reconocen por su texto
// canónico completo, nunca partido por «;»); el servidor solo valida. Se
// distinguen catálogo, adaptación del Programa Analítico, PDA seleccionados,
// cotejo y vigencia; el ajuste de una sesión conserva la selección de la base;
// un cambio real de propósito admite otra. Sin red ni IA.
//   npx tsx scripts/verificar-precision-curricular.ts

import { completarBorradorCurricular, elementosCotejablesDelBorrador } from '../lib/planeacion/completarBorradorCurricular'
import { decidirCurricularAprobacion, identidadDesdeTrazabilidad, type TrazabilidadCurricularAprobada } from '../lib/planeacion/curricularAprobacion'
import { construirProyecto } from '../lib/planeacion/aprobarBorrador'
import { construirBorradorAjustado, type BaseAjuste } from '../lib/planeacion/modificarPlaneacion'
import { renderizarBloqueIdentidadCurricularVisible, ROTULO_PROPUESTA_NO_VERIFICADA } from '../lib/planeacion/identidadCurricularVisibleBorrador'
import { construirCatalogoPorCampo, PRESUPUESTO_CARACTERES_PDA, type CandidatoCurricularPlaneacion, type ResultadoContextoCurricularPlaneacion } from '../lib/planeacion/resolverCurricularPlaneacion'
import { extraerResumenBorrador, ETIQUETA_INICIO_BLOQUE, type ResumenBorrador } from '../lib/planeacion/extraerBorrador'
import type { CotejoCurricular } from '../lib/planeacion/cotejoCurricular'
import { clasificacionAjustePlaneacion, normalizarClasificacion } from '../lib/clasificadorNivel0'

let fallos = 0
let total = 0
function verificar(ok: boolean, nombre: string) {
  total++
  if (!ok) fallos++
  console.log(`${ok ? '✓' : '✗'} ${nombre}`)
}

// --- Catálogo real de 4.º (textos del Programa Sintético de la Fase 4) ---
const U = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`
const P = {
  sucesion: 'Expresa oralmente la sucesión numérica hasta cinco cifras, en español y hasta donde sea posible, en su lengua materna, de manera ascendente y descendente a partir de un número natural dado.',
  naturales: 'A través de situaciones cotidianas y de diversos contextos, cuenta, representa de diferentes formas, interpreta, ordena, lee y escribe números naturales de hasta cinco cifras; identifica regularidades en los números.',
  decimales: 'A partir de situaciones vinculadas a diferentes contextos, representa, interpreta, lee, escribe y ordena números decimales hasta centésimos en notación decimal y con letras apoyándose en modelos gráficos; comprende la equivalencia entre décimos, centésimos y la unidad.',
  representa: 'Representa, con el apoyo de material concreto y modelos gráficos, fracciones: tercios, quintos, sextos, novenos y décimos, para expresar el resultado de mediciones y repartos en diversos contextos.',
  equivalentes: 'Propone expresiones aditivas equivalentes de tercios, quintos, sextos, novenos y décimos; también compara fracciones (con igual numerador o igual denominador) utilizando los signos > (mayor que), < (menor que) o = (igual).',
  unidad: 'Identifica y representa la unidad de referencia, a partir de una fracción dada de esta en la resolución de situaciones problemáticas.',
  sumaNaturales: 'Resuelve situaciones problemáticas vinculadas a su contexto que implican sumas o restas de números naturales de hasta cuatro cifras utilizando los algoritmos convencionales.',
  sumaDecimales: 'Resuelve situaciones problemáticas vinculadas a su contexto que implican sumas o restas de dos números decimales hasta centésimos, con apoyo de material concreto y representaciones gráficas.',
  sumaFracciones: 'Resuelve situaciones problemáticas que implican sumas o restas de fracciones con diferente denominador (tercios, quintos, sextos, novenos y décimos) vinculados a su contexto, mediante diversos procedimientos, en particular, la equivalencia.',
}
const DE_FRACCIONES = [P.representa, P.equivalentes, P.unidad, P.sumaFracciones]
const AJENOS = [P.sucesion, P.naturales, P.decimales, P.sumaNaturales, P.sumaDecimales]
let n = 100
const pda = (texto: string) => ({ id: U(++n), curriculoPdaGradoId: U(++n), curriculoPdaId: U(++n), texto })
const ADAPTACION_1 = 'Estudio de los números, con énfasis en el fortalecimiento del valor posicional, la lectura, escritura y representación de números naturales de hasta cinco cifras y números decimales.'
const ADAPTACION_2 = 'Suma y resta como operaciones inversas, con énfasis en el fortalecimiento de la fluidez en el cálculo y la comprensión del procedimiento.'
const candidato = (id: number, titulo: string, adaptacion: string, pdas: string[]): CandidatoCurricularPlaneacion => ({
  id: U(id), fuente: 'programa_analitico', decision: 'contextualizado', estadoVerificacion: 'pendiente_validacion_oficial',
  programaAnalitico: { id: U(900), versionId: U(901) }, curriculoVersionId: U(902), curriculoContenidoId: U(id + 50),
  campoFormativo: { id: U(903), nombre: 'Saberes y Pensamiento Científico' } as never, tituloContenido: titulo, textoContextualizado: adaptacion, textoLocal: null, pda: pdas.map(pda),
})
const NUMEROS = candidato(1, 'Estudio de los números.', ADAPTACION_1, [P.sucesion, P.naturales, P.decimales, P.representa, P.equivalentes, P.unidad])
const SUMA = candidato(2, 'Suma y resta, su relación como operaciones inversas.', ADAPTACION_2, [P.sumaNaturales, P.sumaDecimales, P.sumaFracciones])
const CANDIDATOS = [NUMEROS, SUMA]
const curricular = (candidatos = CANDIDATOS): ResultadoContextoCurricularPlaneacion => ({
  paraPrompt: { disponible: true, fuente: 'programa_analitico', estadoVerificacion: 'pendiente_validacion_oficial', rotuloFuente: '', referenciasDocente: [], modo: 'A', candidatosCerrados: [] } as never,
  candidatosOfrecidos: candidatos, candidatosGrupo: candidatos, contextoCurricular: { nivelEducativo: 'primaria', curriculoFaseClave: 'fase-4' }, resolucion: null, programaAnalitico: null, programaAnaliticoNoUsado: null,
} as never)

const CUERPO = (dia2: string) => ['📋 PLANEACIÓN DIDÁCTICA', 'Fase: 4', 'Proyecto Didáctico: La fonda de las fracciones', '', '🎯 PROPÓSITO GENERAL', 'Que representen, comparen, sumen y resten fracciones en repartos cotidianos.', '',
  '📅 DÍA 1: La fonda abre sus puertas', 'Repartos con tiras.', '', `📅 DÍA 2: ${dia2}`, 'Comparar fracciones.', '', '📅 DÍA 3: El menú de la fonda', 'Sumar y restar fracciones.'].join('\n')
const RESUMEN = (pdas: string[], dia2 = 'El duelo de las porciones') => [ETIQUETA_INICIO_BLOQUE, 'Nombre: La fonda de las fracciones', 'Fecha de inicio: 2027-01-11', 'Fecha de fin: 2027-01-13', 'Duración: 3 días efectivos', 'Propósito: Fracciones en repartos.',
  'Campos formativos: Saberes y Pensamiento Científico', `Contenidos: ${ADAPTACION_1}; ${ADAPTACION_2}`, `PDA: ${pdas.join('; ')}`, 'Ejes articuladores: Pensamiento Crítico',
  `Secuencia didáctica: Día 1: Repartos; Día 2: ${dia2}; Día 3: Suma y resta`, 'Indicadores de evaluación: i1; i2; i3; i4; i5'].join('\n')
const COTEJO = (elementos: { tipo: 'contenido' | 'pda'; id: string }[]): CotejoCurricular => ({ estado: 'completo', motivo: null, documento: { identidad: 'ref:sep:programa-sintetico-fase-4', documentoId: 'd', versionId: 'v', titulo: 'Programa Sintético de la Fase 4', url: 'https://x', huella: 'h', vigencia: 'no_acreditada', vigenciaTexto: 'vigencia no confirmada' }, elementos: elementos.map((e) => ({ ...e, estado: 'cotejado', pagina: 48 })) } as never)

// ---------- 1. Borrador: solo los 4 PDA de fracciones, completos ----------
const modelo = `${CUERPO('El duelo de las porciones')}\n\n${RESUMEN(DE_FRACCIONES)}`
const elementos = elementosCotejablesDelBorrador({ textoModelo: modelo, curricular: curricular() })
const borrador = completarBorradorCurricular({ textoModelo: modelo, curricular: curricular(), textosDocente: ['Planeación de fracciones'], cotejo: COTEJO(elementos) })!
const id = borrador.identidad!
verificar(JSON.stringify(id.pda) === JSON.stringify(DE_FRACCIONES), '1a. Selección del propósito: exactamente los 4 PDA de fracciones que eligió la generación, en su orden')
verificar(AJENOS.every((p) => !borrador.textoFinal.includes(p.slice(0, 60))), '1b. Los 5 PDA ajenos (sucesión, naturales, decimales, sumas de naturales y de decimales) quedan fuera')
verificar(borrador.textoFinal.includes(`- ${P.equivalentes}`) && !borrador.textoFinal.includes('- también compara fracciones'), '1c. El PDA con «;» se conserva íntegro, nunca partido')
verificar(elementos.filter((e) => e.tipo === 'pda').length === 4 && elementos.filter((e) => e.tipo === 'contenido').length === 2, '1d. El cotejo comprueba exactamente lo presentado: 2 contenidos del catálogo y los 4 PDA seleccionados')
const seccion = renderizarBloqueIdentidadCurricularVisible(id)
verificar(seccion.includes('Contenidos del catálogo curricular:\n- Estudio de los números.\n- Suma y resta, su relación como operaciones inversas.') && seccion.includes(`Adaptación del Programa Analítico del grupo:\n- ${ADAPTACION_1}`) && seccion.includes('PDA seleccionados:')
  && seccion.includes('no la adaptación del Programa Analítico') && seccion.includes('Vigencia normativa del documento: no acreditada'),
  '1e. Se distinguen catálogo, adaptación del Programa Analítico, PDA seleccionados, cotejo (sin respaldar la adaptación) y vigencia')
verificar(seccion.split('\n').length <= 16, `1f. Presentación breve (${seccion.split('\n').length} renglones), sin explicaciones del proceso`)

// ---------- 2. Aprobación, versión y documentos coherentes ----------
const resumenAprobado = extraerResumenBorrador([{ role: 'assistant', content: borrador.textoFinal }]) as ResumenBorrador
const carga = { ok: true, fuente: 'programa_analitico', estadoVerificacion: 'pendiente_validacion_oficial', contexto: { nivelEducativo: 'primaria', curriculoFaseClave: 'fase-4', curriculoVersionId: U(902) }, programaAnalitico: { id: U(900), versionId: U(901) }, programaAnaliticoNoUsado: null, candidatos: CANDIDATOS } as never
const aprobado = decidirCurricularAprobacion(carga, 'grupo-4b', borrador.textoFinal, resumenAprobado, [])
const items = aprobado.trazabilidad.items
verificar(items.length === 2 && JSON.stringify(items.flatMap((i) => i.pda.map((p) => p.texto))) === JSON.stringify(DE_FRACCIONES) && items[0].textoCatalogo === 'Estudio de los números.' && items[0].adaptacionAnalitico === ADAPTACION_1,
  '2a. Trazabilidad canónica: solo los PDA seleccionados (con sus identificadores) y, aparte, título del catálogo y adaptación')
const proyecto = construirProyecto(resumenAprobado, 'pl-1', aprobado)
verificar(JSON.stringify(proyecto.pda) === JSON.stringify(DE_FRACCIONES), `2b. Lo guardado en el proyecto: 4 PDA completos (antes, 12 fragmentos partidos por «;»; hoy ${proyecto.pda.length})`)
verificar(aprobado.textoDefinitivo.includes('PDA seleccionados:') && aprobado.textoDefinitivo.includes(`- ${P.equivalentes}`) && !aprobado.textoDefinitivo.includes(P.sucesion.slice(0, 60)),
  '2c. El texto definitivo (Word y PDF de la versión) presenta la misma selección')

// ---------- 3. Ajuste de una sesión: se conserva la selección de la base ----------
const base: BaseAjuste = { planeacion: { id: 'pl-1', nombre: 'La fonda de las fracciones', grupo_id: 'g' } as never, numero: 1, contenido: aprobado.textoDefinitivo, estructura: { planeacion: { nombre: 'La fonda de las fracciones' }, proyecto } as never, trazabilidad: aprobado.trazabilidad } as never
const modeloAjuste = `${CUERPO('El memorama de las porciones')}\n\n${RESUMEN([...AJENOS.slice(0, 3), ...DE_FRACCIONES], 'El memorama de las porciones')}`
const ajuste = construirBorradorAjustado({ textoModelo: modeloAjuste, base, instruccion: 'Modifica únicamente la segunda sesión: sustituye el juego por un memorama de equivalencias.' })
const resumenAjuste = ajuste ? extraerResumenBorrador([{ role: 'assistant', content: ajuste.textoFinal }]) : null
verificar(!!resumenAjuste && JSON.stringify(resumenAjuste.pda.join(' ')) === JSON.stringify(resumenAprobado.pda.join(' ')) && ajuste!.textoFinal.includes('El memorama de las porciones'),
  '3a. Ajuste de la sesión 2 (sin cambio de propósito): la selección curricular de la base se conserva aunque la generación copie otros PDA')

// ---------- 4. Cambio real de propósito: nueva selección, validada ----------
const nuevoProposito = construirBorradorAjustado({ textoModelo: `${CUERPO('Decimales en la tienda')}\n\n${RESUMEN([P.decimales, P.sumaDecimales], 'Decimales en la tienda')}`, base, instruccion: 'Mejor enfócala en los números decimales con la tiendita.', cambiaProposito: true })
const resumenNuevo = nuevoProposito ? extraerResumenBorrador([{ role: 'assistant', content: nuevoProposito.textoFinal }]) : null
const sinMarca = construirBorradorAjustado({ textoModelo: `${CUERPO('Decimales en la tienda')}\n\n${RESUMEN([P.decimales, P.sumaDecimales], 'Decimales en la tienda')}`, base, instruccion: 'Mejor enfócala en los números decimales con la tiendita.' })
verificar(!!resumenNuevo && resumenNuevo.pda.join(' ').includes('números decimales hasta centésimos en notación decimal') && !resumenNuevo.pda.join(' ').includes('Representa, con el apoyo')
  && !!sinMarca && extraerResumenBorrador([{ role: 'assistant', content: sinMarca.textoFinal }])!.pda.join(' ') === resumenAprobado.pda.join(' '),
  '4a. Con cambio de propósito (Nivel 0, regla 33) se admite la nueva selección de la generación; sin esa señal se conserva la de la base')
const revalidado = completarBorradorCurricular({ textoModelo: nuevoProposito!.textoFinal, curricular: curricular(), textosDocente: [] })!
verificar(JSON.stringify(revalidado.identidad!.pda) === JSON.stringify([P.decimales, P.sumaDecimales]), '4b. La nueva selección se valida otra vez contra los PDA canónicos de sus contenidos')

// ---------- 5. Versiones históricas: se leen como se aprobaron ----------
const historica: TrazabilidadCurricularAprobada = { ...aprobado.trazabilidad, items: aprobado.trazabilidad.items.map(({ textoCatalogo: _a, adaptacionAnalitico: _b, ...i }) => ({ ...i, pda: [...NUMEROS.pda, ...SUMA.pda] })) } as never
const leida = identidadDesdeTrazabilidad(historica)!
const seccionHistorica = renderizarBloqueIdentidadCurricularVisible(leida)
verificar(!leida.catalogo && seccionHistorica.includes('Contenidos de referencia:') && seccionHistorica.includes('PDA de referencia:') && !seccionHistorica.includes('Adaptación del Programa Analítico') && leida.pda.length === 9,
  '5a. Versión anterior: sin campos nuevos ni distinción inventada; se presenta exactamente con lo que se aprobó')
verificar(JSON.stringify(identidadDesdeTrazabilidad(aprobado.trazabilidad)!.catalogo) === JSON.stringify([{ titulo: 'Estudio de los números.', adaptacion: ADAPTACION_1 }, { titulo: 'Suma y resta, su relación como operaciones inversas.', adaptacion: ADAPTACION_2 }]),
  '5b. Versión nueva: su trazabilidad reconstruye la misma distinción al leerla')

// ---------- 6. Sin cobertura y otros niveles ----------
const sinCobertura = completarBorradorCurricular({ textoModelo: modelo, curricular: { ...curricular([]), paraPrompt: { disponible: false, motivo: 'SIN_CATALOGO', rotuloFuente: ROTULO_PROPUESTA_NO_VERIFICADA, referenciasDocente: [] } } as never, textosDocente: [] })!
verificar(sinCobertura.textoFinal.includes(ROTULO_PROPUESTA_NO_VERIFICADA) && !sinCobertura.textoFinal.includes('Contenidos del catálogo curricular') && !sinCobertura.textoFinal.includes('Cotejo documental'),
  '6a. Sin catálogo para el grado: se informa como propuesta no verificada, sin contenidos «oficiales» ni cotejo')
const SECUNDARIA = candidato(7, 'Números racionales.', 'Números racionales en situaciones de proporcionalidad.', ['Resuelve problemas con fracciones y decimales positivos y negativos.', 'Ordena números racionales en la recta numérica.'])
const sec = completarBorradorCurricular({ textoModelo: `${CUERPO('x')}\n\n${RESUMEN(['Ordena números racionales en la recta numérica.']).replace(`${ADAPTACION_1}; ${ADAPTACION_2}`, 'Números racionales en situaciones de proporcionalidad.')}`, curricular: curricular([SECUNDARIA]), textosDocente: [] })!
verificar(JSON.stringify(sec.identidad!.pda) === JSON.stringify(['Ordena números racionales en la recta numérica.']), '6b. El mismo mecanismo en secundaria (y en cualquier nivel con catálogo): solo el PDA elegido')
const sinElegidos = completarBorradorCurricular({ textoModelo: `${CUERPO('x')}\n\n${RESUMEN(['ninguno'])}`, curricular: curricular(), textosDocente: [] })!
verificar(sinElegidos.identidad!.pda.length === 0 && sinElegidos.textoFinal.includes('PDA: pendientes de selección para esta planeación.'), '6c. Si la generación no eligió PDA, se dice; nunca se completan con todos los del contenido')

// ---------- 7. El catálogo del modo B ofrece PDA a la misma generación ----------
const muchos = Array.from({ length: 30 }, (_, i) => candidato(200 + i, `Contenido ${i}`, `Contenido ${i} adaptado`, [`PDA largo ${i} `.repeat(30)]))
const { catalogo } = construirCatalogoPorCampo([...muchos, NUMEROS], 'fracciones')
const items7 = catalogo.flatMap((g) => g.contenidos)
const caracteresPda = items7.reduce((t, i) => t + (i.pda ?? []).reduce((s, p) => s + p.length, 0), 0)
verificar(items7.find((i) => i.texto === ADAPTACION_1)?.pda?.length === 6 && caracteresPda <= PRESUPUESTO_CARACTERES_PDA && items7.some((i) => !i.pda),
  `7a. Modo B: PDA completos de los contenidos más relacionados con el tema, dentro de su presupuesto (${caracteresPda} de ${PRESUPUESTO_CARACTERES_PDA} caracteres); los demás sin PDA`)

// ---------- 8. Contrato de Nivel 0: cambio de propósito ----------
{
  const conCambio = normalizarClasificacion({ intencion_principal: 'planeacion_generar', accion_planeacion_generar: 'ajustar', cambia_proposito: true } as never)
  verificar(conCambio.cambia_proposito === true && normalizarClasificacion({ intencion_principal: 'planeacion_generar', cambia_proposito: 'si' } as never).cambia_proposito === false && clasificacionAjustePlaneacion(conCambio).cambia_proposito === true && clasificacionAjustePlaneacion().cambia_proposito === false,
    '8a. «cambia_proposito» llega de la MISMA clasificación, solo verdadero explícito, y se conserva al ejecutar el ajuste (sin Nivel 0, se conserva la selección)')
}

console.log(`\n${total - fallos}/${total} verificaciones correctas`)
process.exit(fallos ? 1 : 0)
