// scripts/verificar-semantica.ts
//
// V4 (verificación semántica) con respuestas SIMULADAS del verificador
// (tomadas de la evaluación real del 22-dic-2026), sin red ni costo:
//   npx tsx scripts/verificar-semantica.ts

import { readFileSync } from 'node:fs'
import { APIConnectionTimeoutError } from '@anthropic-ai/sdk'
import { INSTRUCCION_PRECISION_EDUCATIVA } from '../lib/acervo/evidencia'
import { senalesDeRevision } from '../lib/acervo/riesgo'
import { advertenciaDeResiduales, leerResiduales } from '../lib/verificacion/advertencia'
import { palabrasMezcladas, reactivoEnPosicion, zonasDeReactivos } from '../lib/verificacion/reactivos'
import { nivelesDeValidacion, residualesDe } from '../lib/verificacion/reparacion'
import { contenidoConceptualPendiente, seleccionarModelo } from '../lib/verificacion/seleccion'
import { LIMITES_SEMANTICA, lineaSemantica, MODELO_SEMANTICO, semanticaActiva, verificarSemantico } from '../lib/verificacion/verificador'

let fallos = 0
const verificar = (ok: boolean, nombre: string) => { console.info(`${ok ? '✓' : '✗'} ${nombre}`); if (!ok) fallos++ }
const F = (n: string) => readFileSync(`scripts/fixtures/materiales-reales/${n}`, 'utf8')
const R7 = F('r7-t5-examen-estados-materia-6.txt')
const R5 = F('r5-t5-examen-sistema-solar-5.txt')
const RESPUESTAS = JSON.parse(readFileSync('scripts/fixtures/semantica/respuestas-evaluacion.json', 'utf8')) as Record<string, unknown>
const CTX6 = { nivel: 'primaria' as const, grado: 6, fase: 5 }

type Llamada = { params: { model: string; max_tokens: number; output_config: { effort: string; format: { type: string } }; messages: { content: string }[] }; opciones: { timeout: number; maxRetries: number } }
function simulado(respuesta: unknown | (() => unknown)) {
  const llamadas: Llamada[] = []
  const cliente = { messages: { create: async (params: Llamada['params'], opciones: Llamada['opciones']) => {
    llamadas.push({ params, opciones })
    if (typeof respuesta === 'function') return (respuesta as () => unknown)()
    return { content: [{ type: 'text', text: JSON.stringify(respuesta) }], stop_reason: 'end_turn', usage: { input_tokens: 6400, output_tokens: 1900 } }
  } } } as never
  return { cliente, llamadas }
}

;(async () => {
  // 1. Prevención desde el generador
  verificar(/una sola respuesta defendible/.test(INSTRUCCION_PRECISION_EDUCATIVA) && /no presentes como sinónimos términos cercanos/.test(INSTRUCCION_PRECISION_EDUCATIVA) && /condiciones necesarias/.test(INSTRUCCION_PRECISION_EDUCATIVA) && /tema y propósito/.test(INSTRUCCION_PRECISION_EDUCATIVA)
    && !/(fotos[ií]ntesis|planeta|fracci|evapora)/i.test(INSTRUCCION_PRECISION_EDUCATIVA) && INSTRUCCION_PRECISION_EDUCATIVA.length < 800
    && /Precisión en TODA generación educativa/.test(readFileSync('app/api/chat/route.ts', 'utf8')),
    '1a. Precisión del generador en TODA generación educativa (con o sin acervo): términos exactos, causas y condiciones, respuesta única, pertinencia; sin palabras de un tema')

  // 2. Señales transversales (orientan, no son errores)
  const historia = 'La Independencia de México se debe a una sola causa. Los virreyes siempre gobernaron con dureza. El cabildo, también conocido como ayuntamiento, organizaba la ciudad.'
  const lengua = 'Los sustantivos son palabras que nombran. Un adjetivo es más importante que un verbo.'
  verificar(senalesDeRevision('La Independencia de México se debe a una sola causa.').includes('causal') && senalesDeRevision('Los virreyes siempre gobernaron con dureza.').some((s) => s === 'absoluto' || s === 'generalizacion_de_clase')
    && senalesDeRevision('El cabildo, también conocido como ayuntamiento, organizaba la ciudad.').includes('equivalencia_o_definicion') && senalesDeRevision('Los sustantivos son palabras que nombran.').includes('generalizacion_de_clase')
    && senalesDeRevision('Un adjetivo es más importante que un verbo.').includes('comparacion') && historia.length > 0 && lengua.length > 0,
    '2a. Señales transversales en historia y lengua (no solo ciencias): causal, absoluto, equivalencia, generalización de clase y comparación')

  // 3. Alfabetos mezclados: detección determinista, sin transliterar
  const mezcla = palabrasMezcladas(R7)
  const zonas = zonasDeReactivos(R7)
  verificar(mezcla.length === 1 && mezcla[0].palabra === 'subliман' && reactivoEnPosicion(zonas, mezcla[0].posicion) === 7
    && ['La longitud es 2πr.', 'Usa Δt = 5 s', 'μm micrómetro', 'Москва (Moscú)', 'Ω es el ohm', 'v = Δx/Δt'].every((t) => !palabrasMezcladas(t).length) && palabrasMezcladas('αgua y cοmo').length === 2,
    '3a. «subliман» detectada y ubicada en R7 (su explicación en la clave); fórmulas, unidades y palabras en otro alfabeto no se marcan')
  const res7 = residualesDe(R7, { textoMezclado: true })
  verificar(JSON.stringify(res7) === JSON.stringify([{ reactivo: 7, defecto: 'texto_mezclado' }]) && residualesDe(R7).length === 0 && R7.includes('subliман'),
    '3b. texto_mezclado como residual (solo con V4 activo); el texto NO se translitera')

  // 4. Verificador semántico con respuestas reales de la evaluación
  const s7 = simulado(RESPUESTAS['H-r7-estados-6'])
  const v7 = await verificarSemantico(s7.cliente, { texto: R7, contexto: CTX6 })
  const p = s7.llamadas[0]
  verificar(s7.llamadas.length === 1 && p.params.model === MODELO_SEMANTICO && p.params.max_tokens === 4000 && p.params.output_config.effort === 'low' && p.opciones.timeout === 20_000 && p.opciones.maxRetries === 0
    && p.params.output_config.format.type === 'json_schema' && /SEÑALES \(orientación, no errores\)/.test(p.params.messages[0].content) && /R9 \[equivalencia_o_definicion\]/.test(p.params.messages[0].content) && LIMITES_SEMANTICA.tiempoMs === 20_000,
    '4a. Configuración H: UNA llamada, Sonnet 5.5, esfuerzo bajo, 4000 tokens, 20 s, sin reintentos, salida estructurada y señales (orientación)')
  verificar(v7.estado === 'revisado' && v7.revisados === 10 && v7.total === 10 && !('texto' in v7) && v7.dudosas.length === 0 && v7.hallazgos.some((h) => h.tipo === 'error_de_escritura'),
    '4b. Ronda 7 T5: revisa los 10 reactivos; NO devuelve texto (nunca modifica); el error de escritura no se duplica como afirmación dudosa (lo cubre la detección determinista)')
  const s5 = simulado(RESPUESTAS['E-r5-sistema-solar-5'])
  const v5 = await verificarSemantico(s5.cliente, { texto: R5, contexto: { nivel: 'primaria', grado: 5, fase: 5 } })
  verificar(JSON.stringify(v5.dudosas) === JSON.stringify([{ reactivo: 4, defecto: 'afirmacion_dudosa' }]) && v5.hallazgos.filter((h) => h.gravedad === 'imprecision_relevante').length > 0,
    '4c. Ronda 5 T5: el «error objetivo» ubicado en R4 queda como afirmación dudosa (una por reactivo); las imprecisiones solo se registran')
  const fuera = simulado({ reactivos: [{ numero: 3, veredicto: 'incorrecto', revisado: {}, hallazgos: [{ parte: 'explicacion', gravedad: 'error_objetivo', tipo: 'concepto_incorrecto', fragmento: 'conocido también como liofilización', reemplazo: 'x', respaldo: 'juicio', motivo: 'm' }] }, { numero: 5, veredicto: 'incorrecto', revisado: {}, hallazgos: [{ parte: 'explicacion', gravedad: 'error_objetivo', tipo: 'concepto_incorrecto', fragmento: 'texto que no existe en el material', reemplazo: 'x', respaldo: 'juicio', motivo: 'm' }] }, { numero: 77, veredicto: 'incorrecto', revisado: {}, hallazgos: [] }], generales: [] })
  const vf = await verificarSemantico(fuera.cliente, { texto: R7, contexto: CTX6 })
  verificar(vf.dudosas.length === 0 && vf.hallazgos.every((h) => !h.ubicado) && vf.revisados === 2,
    '4d. Un hallazgo cuyo fragmento está en OTRO reactivo, o no existe, no genera afirmación dudosa; reactivos inexistentes se ignoran')
  const control = simulado(RESPUESTAS['H-control-r7-corregido'])
  const vc = await verificarSemantico(control.cliente, { texto: R7.replace('subliман', 'subliman'), contexto: CTX6 })
  verificar(vc.estado === 'revisado' && vc.dudosas.length === 0, '4e. Control (respuesta real sobre el material corregido): sin afirmaciones dudosas')

  // 5. Tolerancia a fallos: sin reintento, sin residuales inventados, sin declarar revisada la semántica
  const t = simulado(() => { throw new APIConnectionTimeoutError() })
  const vt = await verificarSemantico(t.cliente, { texto: R7, contexto: CTX6 })
  const inv = simulado(() => ({ content: [{ type: 'text', text: '{"reactivos": "no"}' }], stop_reason: 'end_turn', usage: { input_tokens: 10, output_tokens: 5 } }))
  const vi = await verificarSemantico(inv.cliente, { texto: R7, contexto: CTX6 })
  const tr = simulado(() => ({ content: [{ type: 'text', text: '{"reactivos": [' }], stop_reason: 'max_tokens', usage: { input_tokens: 10, output_tokens: 4000 } }))
  const vtr = await verificarSemantico(tr.cliente, { texto: R7, contexto: CTX6 })
  verificar(vt.estado === 'error' && vt.motivoError === 'timeout' && vt.costoUsd === null && !vt.dudosas.length && t.llamadas.length === 1 && vi.motivoError === 'json_invalido' && !vi.dudosas.length && vtr.motivoError === 'truncado' && !vtr.dudosas.length,
    '5a. Timeout, JSON inválido o truncado: sin reintento, sin residuales y costo desconocido si no hubo uso')
  verificar(/verificacion_semantica=fallida/.test(nivelesDeValidacion(R7, 0, vt)) && /semantica_revisada_modelo=0/.test(nivelesDeValidacion(R7, 0, vt)) && /verificacion_semantica=completa/.test(nivelesDeValidacion(R5, 0, v5)) && /semantica_revisada_modelo=10/.test(nivelesDeValidacion(R5, 0, v5))
    && /semantica_respaldada=0 semantica_validada=0 hallazgos_no_resueltos=1/.test(nivelesDeValidacion(R5, 0, v5)) && /verificacion_semantica=no_aplica/.test(nivelesDeValidacion(R5, 0, null)) && /verificacion_semantica=incompleta/.test(nivelesDeValidacion(R7, 0, vf)),
    '5b. Niveles distintos: estructura, cálculo, semántica pendiente, revisada por modelo, respaldada (0), validada (0), hallazgos no resueltos y verificación completa/incompleta/fallida/no aplica')
  const linea = lineaSemantica(v5, 'chat')
  verificar(/^\[SEMANTICA\] ruta=chat estado=revisado modelo=claude-sonnet-5-5 esfuerzo=low revisados=10\/10 hallazgos=objetivo:/.test(linea) && !/metano|Urano|elemento/.test(linea) && lineaSemantica(vt, 'chat').includes('costo_usd=desconocido'),
    '5c. Telemetría [SEMANTICA] sin fragmentos, opciones ni reemplazos; costo desconocido ante falla')

  // 6. Advertencias: no presentan un hallazgo del modelo como error comprobado
  const resV4 = residualesDe(R5, { textoMezclado: true, semantica: v5.dudosas })
  const aviso = advertenciaDeResiduales(resV4)!
  verificar(aviso.includes('el reactivo 4 tiene una afirmación que conviene revisar') && !/error/i.test(aviso) && advertenciaDeResiduales(res7)!.includes('el reactivo 7 tiene una palabra con caracteres de otro alfabeto')
    && leerResiduales([{ reactivo: 4, defecto: 'afirmacion_dudosa' }, { reactivo: 4, defecto: 'afirmacion_dudosa' }]).length === 1,
    '6a. Aviso por reactivo, sin duplicados, redactado como «conviene revisar» (nunca como error)')

  // 7. Selección: determinista puro sin V4; mixtos con explicaciones sí se revisan
  const puro = '1. ¿Cuánto es 2/5 + 1/5?\na) 3/5\nb) 3/10\nc) 2/5\nRespuesta correcta: a) 3/5\n\n2. ¿Cuánto es 3/4 − 1/4?\na) 2/4\nb) 1/4\nc) 3/4\nRespuesta correcta: a) 2/4'
  const mixto = `${puro}\nExplicación: Las fracciones con el mismo denominador siempre se suman sumando los numeradores porque el denominador nunca cambia.`
  const OPS = { tipos: ['operaciones_verificables', 'evaluacion_con_claves'], riesgo: 'alto' } as never
  const requiereV4 = (t: string, perfil: never) => seleccionarModelo(t, { perfil }).verificar || contenidoConceptualPendiente(t)
  verificar(!requiereV4(puro, OPS) && requiereV4(mixto, OPS) && !seleccionarModelo(mixto, { perfil: OPS }).verificar && requiereV4(F('r6-t1-examen-fracciones-4-integridad.txt'), OPS) && seleccionarModelo(R7, { perfil: { tipos: ['evaluacion_con_claves', 'tecnico_cientifico'], riesgo: 'alto' } as never }).verificar,
    '7a. Material solo calculable y cubierto: sin V4; material mixto con explicación conceptual: con V4 (no se excluye)')
  verificar(!semanticaActiva({} as never) && semanticaActiva({ CORRECCION_SEMANTICA: '1' } as never), '7b. Interruptor CORRECCION_SEMANTICA, apagado por defecto')

  console.info('')
  if (fallos) { console.info(`${fallos} prueba(s) fallaron.`); process.exit(1) }
  console.info('Todas las pruebas pasaron.')
  process.exit(0)
})().catch((e) => { console.info('fallo:', e); process.exit(1) })
