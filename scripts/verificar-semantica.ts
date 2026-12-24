// scripts/verificar-semantica.ts
//
// Verificación posterior a la entrega (V4 como observación), igualdades
// explícitas en explicaciones, alfabetos mezclados y continuidad de fuentes,
// con respuestas SIMULADAS del verificador (tomadas de la evaluación real del
// 22-dic-2026), sin red ni costo:
//   npx tsx scripts/verificar-semantica.ts

import { readFileSync, readdirSync } from 'node:fs'
import { APIConnectionTimeoutError } from '@anthropic-ai/sdk'
import { INSTRUCCION_PRECISION_EDUCATIVA } from '../lib/acervo/evidencia'
import { senalesDeRevision } from '../lib/acervo/riesgo'
import { leerFuentesConfirmadas } from '../lib/asistente/fuentesConfirmadas'
import { contenidoConservado } from '../lib/chat/referenteDocumento'
import { advertenciaDeResiduales } from '../lib/verificacion/advertencia'
import { observarVerificacion } from '../lib/verificacion/observacion'
import { auditarReactivos, igualdadesDe, palabrasMezcladas, reactivoEnPosicion, reactivosDe, zonasDeReactivos } from '../lib/verificacion/reactivos'
import { nivelesDeValidacion, residualesDe } from '../lib/verificacion/reparacion'
import { contenidoConceptualPendiente, seleccionarModelo } from '../lib/verificacion/seleccion'
import { alcanceDeRevision, LIMITES_SEMANTICA, lineaSemantica, MODELO_SEMANTICO, revisionDe, semanticaActiva, textoReducido, verificarSemantico } from '../lib/verificacion/verificador'

let fallos = 0
const verificar = (ok: boolean, nombre: string) => { console.info(`${ok ? '✓' : '✗'} ${nombre}`); if (!ok) fallos++ }
const D = 'scripts/fixtures/materiales-reales/'
const F = (n: string) => readFileSync(`${D}${n}`, 'utf8')
const R7 = F('r7-t5-examen-estados-materia-6.txt')
const R5 = F('r5-t5-examen-sistema-solar-5.txt')
const T3R8 = F('r8-t3-examen-fracciones-equivalentes-4.txt')
const T4R8 = F('r8-t4-examen-fracciones-ampliado.txt')
const RESPUESTAS = JSON.parse(readFileSync('scripts/fixtures/semantica/respuestas-evaluacion.json', 'utf8')) as Record<string, unknown>
const CTX6 = { nivel: 'primaria' as const, grado: 6, fase: 5 }

type Llamada = { params: { model: string; max_tokens: number; system: string; output_config: { effort: string; format: { type: string } }; messages: { content: string }[] }; opciones: { timeout: number; maxRetries: number } }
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
  verificar(/una sola respuesta defendible/.test(INSTRUCCION_PRECISION_EDUCATIVA) && /no presentes como sinónimos términos cercanos/.test(INSTRUCCION_PRECISION_EDUCATIVA) && /condiciones necesarias/.test(INSTRUCCION_PRECISION_EDUCATIVA)
    && !/(fotos[ií]ntesis|planeta|fracci|evapora)/i.test(INSTRUCCION_PRECISION_EDUCATIVA) && /Precisión en TODA generación educativa/.test(readFileSync('app/api/chat/route.ts', 'utf8')),
    '1a. Precisión del generador en TODA generación educativa (con o sin acervo), transversal')

  // 2. Igualdades explícitas en toda la zona del reactivo (motor racional)
  const z4 = zonasDeReactivos(T4R8)
  const ig = (n: number) => z4.filter((z) => z.numero === n).map((z) => igualdadesDe(T4R8.slice(z.inicio, z.fin)))[0]
  verificar(JSON.stringify(ig(14).incorrectas) === JSON.stringify(['3/9 ÷ 3 = 1/3', '5/15 ÷ 5 = 1/3', '1/3 * 3 = 3/9', '1/3 * 5 = 5/15']) && ig(10).verificadas === 4 && !ig(10).incorrectas.length
    && auditarReactivos(T4R8).problemas.filter((p) => p.problema === 'operacion_incorrecta').map((p) => p.numero).join() === '14',
    '2a. Ronda 8 R14: las 4 igualdades falsas detectadas (sin encabezado «Procedimiento»); R10 (control negativo): 4 comprobadas, ninguna falsa')
  let total = 0
  const marcadas: string[] = []
  for (const f of readdirSync(D).filter((x) => !x.startsWith('r8-t4'))) { const t = F(f); for (const z of zonasDeReactivos(t)) { const g = igualdadesDe(t.slice(z.inicio, z.fin)); total += g.verificadas; marcadas.push(...g.incorrectas.map((x) => `${f} r${z.numero}: ${x}`)) } }
  verificar(total >= 119 && marcadas.length === 0, `2b. Regresión: ${total} igualdades con operación en los demás fixtures, ninguna marcada${marcadas.length ? ` (${marcadas.join(' | ')})` : ''}`)
  const caso = (t: string) => igualdadesDe(t)
  verificar(caso('3 + 4 × 2 = 11').incorrectas.length === 0 && caso('3 + 4 × 2 = 14').incorrectas.length === 1 && caso('(3 + 4) × 2 = 14').incorrectas.length === 0 && caso('-3 + 5 = 2').incorrectas.length === 0
    && caso('1/2 + 1/4 = 3/4 = 6/8').incorrectas.length === 0 && caso('1/2 + 1/4 = 3/4 = 5/8').incorrectas.length === 1,
    '2c. Precedencia, paréntesis, signos, fracciones y cadenas de igualdades')
  verificar(['1/2 de 8 = 4', '20 m + 10 m = 30 m', '0.5 + 0.5 = 1', '50% de 20 = 10', 'x + 2 = 5', 'aproximadamente 3 + 3 = 7', '2 + 2 ≈ 4', '2/4 = 1/2'].every((c) => caso(c).verificadas === 0)
    && caso('6/8 - 1/8 = 5/8 de metro').incorrectas.length === 0,
    '2d. No se juzga lo ambiguo: «de», unidades pegadas, decimales, porcentajes, variables, aproximaciones e igualdades sin operación')
  verificar(advertenciaDeResiduales(residualesDe(T4R8))!.includes('el reactivo 14 tiene una operación incorrecta') && !advertenciaDeResiduales(residualesDe(T4R8))!.includes('reactivo 10'),
    '2e. Advertencia determinista solo para R14 (residual existente operacion_incorrecta, sin migración)')

  // 3. Alfabetos mezclados: control estructural, sin transliterar
  const mezcla = palabrasMezcladas(R7)
  verificar(mezcla.length === 1 && reactivoEnPosicion(zonasDeReactivos(R7), mezcla[0].posicion) === 7 && JSON.stringify(residualesDe(R7, { textoMezclado: true })) === JSON.stringify([{ reactivo: 7, defecto: 'texto_mezclado' }]) && R7.includes('subliман')
    && ['2πr', 'Δt = 5 s', 'μm', 'Москва'].every((t) => !palabrasMezcladas(t).length),
    '3a. texto_mezclado determinista (fórmulas y palabras en otro alfabeto excluidas); el texto no se translitera')
  const ruta = readFileSync('app/api/chat/route.ts', 'utf8')
  verificar(/if \(\(correccionActiva\(\) \|\| reparacionActiva\(\)\) && o\.residuales !== false\) \{\s*try \{ residuales = residualesDe\(actual, \{ opcionesEsperadas: opcionesSolicitadas\(String\(mensaje \?\? ''\)\), textoMezclado: true, semantica: \[\.\.\.\(revision\?\.residualesSemanticos \?\? \[\]\), \.\.\.explicacionesPendientes\] \}\)/.test(ruta) && !/semantica: semantico/.test(ruta)
    && (ruta.match(/afirmacion_dudosa/g) ?? []).length === 1 && /const explicacionesPendientes: Residual\[\] = incompatibles\.filter\(\(n\) => !resueltas\.has\(n\)\)\.map\(\(n\) => \(\{ reactivo: n, defecto: 'afirmacion_dudosa' as const \}\)\)/.test(ruta),
    '3b. En la ruta los residuales son deterministas, salvo los que la revisión semántica localizada confirma con justificación y quedan sin resolver (residualesSemanticos) y la explicación generada para OTRO contenido del docente que la revisión no resolvió (único origen de afirmacion_dudosa en la ruta); V4 nunca los crea')

  // 4. V4 (configuración H) como capacidad: nunca modifica ni crea avisos
  const s7 = simulado(RESPUESTAS['H-r7-estados-6'])
  const v7 = await verificarSemantico(s7.cliente, { texto: R7, contexto: CTX6 })
  const p = s7.llamadas[0]
  verificar(s7.llamadas.length === 1 && p.params.model === MODELO_SEMANTICO && p.params.max_tokens === 4000 && p.params.output_config.effort === 'low' && p.opciones.timeout === 20_000 && p.opciones.maxRetries === 0 && LIMITES_SEMANTICA.tiempoMs === 20_000
    && /SEÑALES \(orientación, no errores\)/.test(p.params.messages[0].content) && v7.revisados === 10 && !('texto' in v7) && !('dudosas' in v7),
    '4a. Configuración H: una llamada, Sonnet 5.5, esfuerzo bajo, 4000 tokens, 20 s, sin reintentos; no devuelve texto ni avisos')
  const v5 = await verificarSemantico(simulado(RESPUESTAS['E-r5-sistema-solar-5']).cliente, { texto: R5, contexto: { nivel: 'primaria', grado: 5, fase: 5 } })
  const linea = lineaSemantica(v5, 'chat')
  verificar(v5.objetivosUbicados >= 1 && /revision=completa/.test(linea) && /avisos=0 semantica_validada=0/.test(linea) && /detalle=r\d+\.\w+\.\w+\.\w+\.(?:ubicado|no_ubicado)\.[0-9a-f]{10}/.test(linea) && !/metano|Urano|elemento/.test(linea),
    '4b. Telemetría por hallazgo (reactivo, parte, gravedad, tipo, ubicación y huella del fragmento) sin texto; cero avisos y nunca «validada»')
  const vt = await verificarSemantico(simulado(() => { throw new APIConnectionTimeoutError() }).cliente, { texto: R7, contexto: CTX6 })
  const vi = await verificarSemantico(simulado(() => ({ content: [{ type: 'text', text: '{"x":1}' }], stop_reason: 'end_turn', usage: { input_tokens: 1, output_tokens: 1 } })).cliente, { texto: R7, contexto: CTX6 })
  verificar(revisionDe(vt) === 'fallida' && vt.costoUsd === null && revisionDe(vi) === 'fallida' && revisionDe({ estado: 'omitido', revisados: 0, total: 3 }) === 'omitida' && revisionDe({ estado: 'revisado', revisados: 2, total: 3 }) === 'parcial',
    '4c. Estados de revisión: completa, parcial, omitida y fallida (timeout o respuesta inválida, sin reintento)')

  // 5. Ediciones incrementales
  const hasta10 = (n: number) => n <= 10
  const alc = alcanceDeRevision(T3R8, T4R8, hasta10)
  verificar(alc.modo === 'incremental' && JSON.stringify(alc.reactivos) === '[11,12,13,14,15]' && alcanceDeRevision(T3R8, T4R8).modo === 'completo' && alcanceDeRevision(T4R8, T4R8).modo === 'completo'
    && alcanceDeRevision(T4R8, T4R8, () => true).modo === 'sin_cambios' && alcanceDeRevision(null, T4R8, () => true).modo === 'completo',
    '5a. Ronda 8 (T3 → T4): con constancia de 1–10 solo los 5 nuevos; SIN constancia, completa aunque sean idénticos; sin cambios solo con constancia de todos')
  const otroGrado = T4R8.replace(/Fase:\s*Fase 4/i, 'Fase: Fase 5')
  const quitado = T4R8.replace(/\n2\. [\s\S]*?(?=\n3\. )/, '\n')
  verificar(alcanceDeRevision(T3R8, otroGrado, () => true).modo === 'completo' && alcanceDeRevision(T3R8, quitado, () => true).modo === 'completo',
    '5b. Si cambia el encabezado (grado o fase) o se quita un reactivo anterior, la revisión vuelve a ser completa')
  const reducido = textoReducido(T4R8, [11, 12, 13, 14, 15])
  verificar(reactivosDe(reducido).map((r) => r.numero).join() === '11,12,13,14,15' && reducido.startsWith(T4R8.slice(0, 20)) && reducido.length < T4R8.length * 0.6,
    '5c. El material enviado en una edición incremental contiene el encabezado y solo los reactivos nuevos (no se paga por lo idéntico)')

  // 6. Observación posterior a la entrega: V4 sustituye a la anterior y solo
  // omite lo que tiene CONSTANCIA de revisión completa y compatible.
  const CTX4 = { nivel: 'primaria' as const, grado: 4, fase: 4 }
  let turno = 0
  const observar = async (texto: string, anterior: string | null, respuesta: unknown, contexto: typeof CTX4 = CTX4) => {
    const sm = simulado(respuesta)
    const linea = await observarVerificacion(sm.cliente, {} as never, { texto, ruta: 'chat', contexto, evidencia: null, perfil: { tipos: ['evaluacion_con_claves', 'operaciones_verificables'], riesgo: 'alto' } as never, citas: [], aceptadas: new Set<string>(), turno: { turnoId: `t-${++turno}`, ejecucionId: 'e' }, anterior }, { CORRECCION_SEMANTICA: '1', VERIFICACION_OBSERVACION: '1', VERCEL_ENV: 'preview' } as never)
    return { linea, llamadas: sm.llamadas }
  }
  const responde = (numeros: number[]) => ({ reactivos: numeros.map((numero) => ({ numero, hallazgos: [] })), generales: [] })
  const vacio = responde([])
  const rango = (a: number, b: number) => Array.from({ length: b - a + 1 }, (_, i) => a + i)
  // Revisión anterior FALLIDA (timeout): nada cuenta como revisado.
  await observar(T3R8, null, () => { throw new APIConnectionTimeoutError() })
  const o1 = await observar(T4R8, T3R8, vacio)
  verificar(o1.llamadas.length === 1 && /alcance=completo/.test(o1.linea) && o1.llamadas[0].params.system.includes('revisor científico y pedagógico') && !o1.llamadas[0].params.system.includes('verificador factual'),
    '6a. Revisión anterior fallida o inexistente: la edición se revisa COMPLETA (una sola llamada, V4, nunca la observación anterior)')
  // Revisión anterior PARCIAL: solo cuenta lo que el modelo respondió (1–5).
  await observar(T3R8, null, responde(rango(1, 5)))
  const o2 = await observar(T4R8, T3R8, vacio)
  verificar(/alcance=incremental:10\/15/.test(o2.linea) && JSON.stringify(reactivosDe(o2.llamadas[0].params.messages[0].content).map((r) => r.numero)) === JSON.stringify(rango(6, 15)),
    '6b. Revisión anterior parcial (1–5): se revisan 6–15; lo no respondido no cuenta como revisado')
  // Revisión anterior COMPLETA y compatible: solo los nuevos.
  await observar(T3R8, null, responde(rango(1, 10)))
  const o3 = await observar(T4R8, T3R8, vacio)
  verificar(/alcance=incremental:5\/15/.test(o3.linea) && /llamadas=1/.test(o3.linea), '6c. Con constancia de revisión completa de 1–10: solo los 5 nuevos')
  // Idénticos sin constancia (11–15 no se respondieron): se revisan.
  const o4 = await observar(T4R8, T4R8, responde(rango(11, 15)))
  const o5 = await observar(T4R8, T4R8, vacio)
  verificar(/alcance=incremental:5\/15/.test(o4.linea) && o5.llamadas.length === 0 && /revision=omitida motivo=sin_cambios/.test(o5.linea),
    '6d. Reactivos idénticos SIN constancia se revisan; sin cambios y con constancia de todos: cero llamadas')
  // Otro contexto canónico (grado 5): la constancia previa no aplica.
  const o6 = await observar(T4R8, T4R8, vacio, { nivel: 'primaria', grado: 5, fase: 5 })
  const puro = '1. ¿Cuánto es 2/5 + 1/5?\na) 3/5\nb) 3/10\nRespuesta correcta: a) 3/5\n\n2. ¿Cuánto es 3/4 − 1/4?\na) 2/4\nb) 1/4\nRespuesta correcta: a) 2/4'
  const o7 = await observar(puro, null, vacio)
  verificar(/alcance=completo/.test(o6.linea) && o7.llamadas.length === 0 && /motivo=cubierto_determinista/.test(o7.linea) && contenidoConceptualPendiente(`${puro}\nExplicación: Las fracciones siempre se suman sumando numeradores porque el denominador nunca cambia.`) && !seleccionarModelo(puro, { perfil: { tipos: ['operaciones_verificables'], riesgo: 'alto' } as never }).verificar,
    '6e. Si cambia el contexto canónico, la revisión es completa; cubierto por el cálculo: cero llamadas; con explicación conceptual sí se revisa')
  verificar(/after\(async \(\) => \{\s*if \(!observacionDelTurno\) return\s*const linea = await observarVerificacion/.test(ruta) && /if \(observacionActiva\(\)\) \{/.test(ruta) && !/verificarSemantico/.test(ruta),
    '6c. La ruta no espera a V4: solo se programa en after(), después de la entrega, y únicamente con su propia bandera')

  // 7. Continuidad de fuentes en ediciones
  verificar(contenidoConservado(T3R8, T4R8) && !contenidoConservado(T3R8, quitado) && !contenidoConservado(T3R8, otroGrado) && !contenidoConservado(T3R8, T4R8.replace(/^Tema:.*$/m, 'Tema: Otro tema')),
    '7a. Herencia de fuentes solo si TODO el contenido anterior se conserva carácter por carácter, con el mismo grado, fase y tema')
  verificar(contenidoConservado(T3R8, T4R8, CTX4) && !contenidoConservado(T3R8, T4R8, { nivel: 'primaria', grado: 5, fase: 5 }) && !contenidoConservado(T3R8, T4R8, { nivel: null, grado: 6, fase: null })
    && !contenidoConservado(T3R8.replace(/^Fase:.*\n/m, ''), T4R8.replace(/^Fase:.*\n/m, ''), CTX4),
    '7c. Texto idéntico NO basta: si el contexto canónico del turno cambió, o no se puede demostrar que coincide con el del documento, no se hereda')
  const heredada = leerFuentesConfirmadas([{ tipo: 'acervo', identidad: 'ref:sep:programa-sintetico-fase-4', autoridad: 'curricular', titulo: 'Programa sintético', url: 'https://www.gob.mx/sep', pagina: 12, ciclo: null, edicionAnterior: false, nota: null, consultadoEn: '2026-12-22T00:00:00Z', heredada: true }])
  verificar(heredada.length === 1 && (heredada[0] as { heredada?: boolean }).heredada === true && /heredarFuentesDeEdicion\(referente\.texto, consolidadoEdicion\.texto, 'edicion'\)/.test(ruta) && ruta.includes("conversacionPropia() : null, referente, fuentesDelReferente, residualesDelReferente)"),
    '7b. La fuente heredada (y los residuales vigentes) se leen de la fila canónica del servidor (RLS) en la misma lectura, nunca del cliente')

  // 8. Niveles de la entrega (sin semántica declarada)
  verificar(nivelesDeValidacion(T4R8, 0, 'diferida').endsWith('semantica_respaldada=0 semantica_validada=0 verificacion_semantica=diferida') && nivelesDeValidacion(T4R8, 0).endsWith('verificacion_semantica=no_aplica')
    && senalesDeRevision('La Independencia se debe a una sola causa.').includes('causal') && semanticaActiva({ CORRECCION_SEMANTICA: '1' } as never) && !semanticaActiva({} as never),
    '8a. La entrega declara la semántica «diferida» o «no aplica», nunca revisada ni validada; interruptor apagado por defecto')

  console.info('')
  if (fallos) { console.info(`${fallos} prueba(s) fallaron.`); process.exit(1) }
  console.info('Todas las pruebas pasaron.')
  process.exit(0)
})().catch((e) => { console.info('fallo:', e); process.exit(1) })
