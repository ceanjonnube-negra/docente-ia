// scripts/verificar-polaridad.ts
//
// Polaridad del predicado y calificativos (polaridadDe, preguntaPorForma):
// una sola decisión para la detección, V3-A, la reparación programática y por
// IA, la validación posterior y los residuales. Casos reales de la ronda 9
// (R8 en negativo, R14 «en su mínima expresión») y controles transversales.
// Sin red ni costo (cliente simulado que cuenta llamadas):
//   npx tsx scripts/verificar-polaridad.ts

import { readFileSync } from 'node:fs'
import { corregirMaterial } from '../lib/verificacion/correccion'
import { auditarReactivos, polaridadDe, reactivosDe } from '../lib/verificacion/reactivos'
import { aceptarReparacion, repararMaterial, residualesDe, type ResultadoReparacion } from '../lib/verificacion/reparacion'

let fallos = 0
const verificar = (ok: boolean, nombre: string) => { console.info(`${ok ? '✓' : '✗'} ${nombre}`); if (!ok) fallos++ }
const M = (reactivo: string) => `📝 EXAMEN\nFase: Fase 4\n\n✏️ REACTIVOS\n\n${reactivo}\n`
const item = (enunciado: string, opciones: string[], clave: string) => M(`1. ${enunciado}\n${opciones.map((o, i) => `${'abcd'[i]}) ${o}`).join('\n')}\n\nRespuesta correcta: ${clave}`)
const problemas = (t: string) => auditarReactivos(t).problemas.map((p) => p.problema).sort().join(',')
const v3a = (t: string) => corregirMaterial(t, { destino: null })
const clave = (t: string) => t.match(/Respuesta correcta: (\w)/)?.[1]
let llamadas = 0
const cliente = { messages: { create: async () => { llamadas++; return { content: [{ type: 'text', text: '{"reactivos":[]}' }], stop_reason: 'end_turn', usage: { input_tokens: 1, output_tokens: 1 } } } } } as never
// Recorrido completo: V3-A → V3-B (programática y, si quedara algo, IA).
async function recorrido(t: string) {
  llamadas = 0
  const c = v3a(t)
  const r: ResultadoReparacion = await repararMaterial(cliente, c.texto, c.reparacion)
  return { texto: r.texto, llamadas, residuales: residualesDe(r.texto).map((x) => x.defecto).sort().join(','), detalle: r.reactivos.map((x) => `r${x.numero}.${x.via}.${x.resultado}.${x.motivo}`).join(';') }
}

;(async () => {
  const R9T2 = readFileSync('scripts/fixtures/materiales-reales/r9-t2-examen-fracciones-equivalentes-4.txt', 'utf8')
  const R9T3 = readFileSync('scripts/fixtures/materiales-reales/r9-t3-examen-fracciones-ampliado.txt', 'utf8')

  // 1. Clasificación de la polaridad (enunciado completo, con paréntesis)
  const pol = (e: string) => polaridadDe(e)
  verificar(pol('¿Cuál fracción es equivalente a 1/2?') === 'afirmativa' && pol('¿Cuál de las siguientes fracciones NO es equivalente a 2/4?') === 'negativa'
    && pol('¿Qué multiplicación no da un resultado menor que ambos factores?') === 'negativa' && pol('Todas las fracciones son equivalentes a 1/2, excepto:') === 'negativa',
    '1a. Negación inequívoca del predicado de la pregunta y excepción sobre el conjunto → negativa')
  verificar(['¿Cuál igualdad es incorrecta?', '¿Cuál afirmación es falsa?', '¿Cuál fracción no es la que no equivale a 1/2?', 'Si Ana no comió 1/4, ¿cuál fracción es equivalente a 2/4?',
    '¿Cuál fracción (no simplificada) es equivalente a 1/2?', '¿Cuál de estas fracciones, que no es 1/2, es equivalente a 2/4?', 'Todas son equivalentes a 1/2 menos una:', '¿Por qué NO son equivalentes 1/3 y 2/5?', 'Excepto 1/2, ¿cuál es equivalente a 2/4?'].every((e) => pol(e) === 'ambigua'),
    '1b. «Incorrecta», «falsa», doble negación, negación fuera de la pregunta, entre paréntesis o en una subordinada, «todas menos», excepción sin conjunto → ambigua (abstención)')

  // 2. Casos reales de la ronda 9
  const r8 = await recorrido(R9T2)
  verificar(!problemas(R9T2) && !v3a(R9T2).cambio && r8.llamadas === 0 && r8.texto === R9T2 && !r8.residuales && !problemas(R9T3),
    '2a. R8 (ronda 9, «NO es equivalente a 2/4», clave d): sin defectos, V3-A sin cambio, cero llamadas, sin advertencia (también en la ampliación)')
  const r14 = item('¿Cuál es la fracción más simple (en su mínima expresión) equivalente a 6/12?', ['1/4', '3/6', '1/2', '1/3'], 'c')
  const r14b = await recorrido(r14)
  verificar(!problemas(r14) && r14b.texto === r14 && r14b.llamadas === 0 && !problemas(r14.replace(' (en su mínima expresión)', '')) && !problemas(item('¿Cuál fracción (simplificada) es equivalente a 6/12?', ['1/4', '3/6', '1/2', '1/3'], 'c')),
    '2b. R14 (ronda 9) con distractor equivalente sin simplificar (3/6): calificativo entre paréntesis o «más simple» → abstención; la reparación no sustituye el distractor')

  // 3. Igualdad y equivalencia
  const a1 = item('¿Cuál fracción es equivalente a 1/2?', ['2/4', '1/3', '2/5', '3/7'], 'a')
  const a2 = a1.replace('correcta: a', 'correcta: b')
  verificar(!problemas(a1) && !v3a(a1).cambio && problemas(a2) === 'clave_incorrecta' && clave(v3a(a2).texto) === 'a',
    '3a. Afirmativa: clave correcta intacta; clave realmente incorrecta → V3-A la corrige')
  const n2 = item('¿Cuál de estas fracciones NO es equivalente a 1/2?', ['2/4', '1/3', '3/6', '4/8'], 'b')
  const n3 = n2.replace('correcta: b', 'correcta: a')
  const rn3 = await recorrido(n3)
  verificar(!problemas(n2) && !v3a(n2).cambio && problemas(n3) === 'clave_incorrecta' && !v3a(n3).cambio && rn3.texto === n3 && rn3.llamadas === 0 && rn3.residuales === 'clave_incorrecta',
    '3b. Negativa: complemento exacto; clave correcta intacta; clave incorrecta detectada como residual SIN reescribirla ni repararla')
  const n5 = item('¿Cuál de estas fracciones NO es equivalente a 1/2?', ['2/4', '1/3', '2/5', '3/7'], 'b')
  const rn5 = await recorrido(n5)
  verificar(problemas(n5) === 'multiples_correctas' && !v3a(n5).cambio && clave(rn5.texto) === 'b' && rn5.texto === n5 && rn5.llamadas === 0,
    '3c. Caso que antes cambiaba la clave b por a: ahora detecta el defecto real (tres opciones no equivalentes) y NUNCA toca la clave ni llama a la IA')

  // 4. Excepciones
  const e1 = item('Todas las fracciones son equivalentes a 1/2, excepto:', ['2/4', '1/3', '3/6', '4/8'], 'b')
  verificar(!problemas(e1) && problemas(e1.replace('correcta: b', 'correcta: c')) === 'clave_incorrecta' && !v3a(e1.replace('correcta: b', 'correcta: c')).cambio,
    '4a. Excepción explícita: correcta = la única que no cumple; clave incorrecta detectada, no reescrita')

  // 5. Comparaciones
  const c1 = item('¿Cuál multiplicación da un resultado menor que ambos factores?', ['1/2 × 1/3', '3 × 1/2', '2 × 3/2', '4 × 2'], 'a')
  const c2 = item('¿Cuál multiplicación NO da un resultado menor que ambos factores?', ['1/2 × 1/3', '2/3 × 1/4', '3 × 1/2', '1/5 × 1/2'], 'c')
  verificar(!problemas(c1) && problemas(c1.replace('correcta: a', 'correcta: b')) === 'clave_incorrecta' && !problemas(c2) && problemas(c2.replace('correcta: c', 'correcta: a')) === 'clave_incorrecta' && !v3a(c2.replace('correcta: c', 'correcta: a')).cambio,
    '5a. Comparación afirmativa y negada: complemento exacto; en negativa la clave nunca se reescribe')

  // 6. Operaciones directas e inversas
  const d1 = item('¿Cuánto es 1/2 + 1/4?', ['3/4', '2/6', '1/8', '2/4'], 'a')
  const d2 = item('¿Cuál de estos resultados NO es igual a 1/2 + 1/4?', ['3/4', '6/8', '2/6', '9/12'], 'c')
  const d3 = item('¿Cuál fracción es igual a 1/2 + 1/4?', ['3/4', '1/2', '2/6', '1/8'], 'a')
  verificar(!problemas(d1) && clave(v3a(d1.replace('correcta: a', 'correcta: b')).texto) === 'a' && !problemas(d2) && !problemas(d3) && !v3a(d3).cambio,
    '6a. Directa: afirmativa corrige la clave incorrecta; negada con opciones equivalentes legítimas (3/4, 6/8, 9/12) sin defectos; «igual a 1/2 + 1/4» compara con la operación completa, no con 1/2')
  const i1 = item('¿Cuál de estas sumas da 3/4?', ['1/4 + 2/4', '1/2 + 1/2', '1/4 + 1/4', '2/8 + 1/8'], 'a')
  const i2 = item('¿Cuál de estas sumas NO da 3/4?', ['1/4 + 2/4', '1/2 + 1/4', '1/4 + 1/4', '5/8 + 1/8'], 'c')
  const i3 = item('¿Cuál de estas sumas NO da 3/4?', ['1/4 + 2/4', '1/2 + 1/8', '1/4 + 1/4', '5/8 + 1/8'], 'c')
  const ri3 = await recorrido(i3)
  verificar(!problemas(i1) && !problemas(i2) && problemas(i3) === 'multiples_correctas' && ri3.texto === i3 && ri3.llamadas === 0,
    '6b. Inversa: afirmativa y negada sin falsos positivos; defecto real en negativa → residual, sin reparación')

  // 7. Ambigüedad: ninguna conclusión matemática, reparación ni advertencia
  const am = item('¿Cuál resultado es incorrecto para 1/2 + 1/4?', ['3/4', '2/6', '6/8', '9/12'], 'b')
  const ram = await recorrido(am)
  verificar(!problemas(am) && !v3a(am).cambio && ram.texto === am && ram.llamadas === 0 && !ram.residuales && !problemas(item('¿Cuál igualdad es incorrecta?', ['1/2 = 2/4', '1/3 = 2/6', '1/4 = 2/6', '2/5 = 4/10'], 'c')),
    '7a. «¿Cuál resultado es incorrecto…?» (antes: clave corregida por error): abstención total, sin advertencias ni llamadas')
  verificar(problemas(item('¿Cuál fracción no es la que no equivale a 1/2?', ['2/4', '3/0', '1/3', '1/5'], 'a')) === 'denominador_cero' && problemas(item('¿Cuál igualdad es incorrecta?', ['1/2 + 1/4 = 3/4', '1/3', '', '1/5'], 'a')).includes('opcion_vacia'),
    '7b. Los controles estructurales siguen activos aunque la polaridad sea ambigua')

  // 8. Opciones equivalentes legítimas y defectos reales que sí se reparan
  verificar(!problemas(item('Simplifica 6/12.', ['3/6', '1/2', '2/4', '6/12'], 'b')) && problemas(item('¿Cuánto es 1/2 + 1/4?', ['3/4', '6/8', '1/8', '2/6'], 'a')) === 'multiples_correctas',
    '8a. Forma concreta: equivalentes legítimos; afirmativa con dos opciones del valor correcto: defecto real')
  const a3 = item('¿Cuál fracción es equivalente a 1/2?', ['2/4', '3/6', '1/3', '2/7'], 'a')
  const ra3 = await recorrido(a3)
  verificar(ra3.llamadas === 0 && ra3.texto !== a3 && !ra3.residuales && clave(ra3.texto) === 'a' && reactivosDe(ra3.texto)[0].opciones.get('a')!.texto === '2/4',
    '8b. Afirmativa con varias correctas: la reparación programática sigue actuando (conserva la clave y sustituye el otro equivalente)')

  // 9. Validación posterior a una reparación: nunca en polaridad no afirmativa
  verificar(aceptarReparacion(n3, n3.replace('a) 2/4', 'a) 2/7'), 1) === 'polaridad_no_afirmativa' && aceptarReparacion(am, am.replace('d) 9/12', 'd) 1/9'), 1) === 'polaridad_no_afirmativa',
    '9a. aceptarReparacion rechaza cualquier cambio a un reactivo negativo o ambiguo')

  // 10. Duplicación literal (integridad, cualquier polaridad) — ronda 10, R4
  const R10 = readFileSync('scripts/fixtures/materiales-reales/r10-t1-examen-fracciones-polaridad-4.txt', 'utf8')
  const enR = (t: string, n: number) => auditarReactivos(t).problemas.filter((p) => p.numero === n).map((p) => p.problema).sort().join(',')
  const rr4 = await recorrido(R10)
  verificar(enR(R10, 4) === 'opciones_duplicadas' && JSON.stringify(residualesDe(R10)) === JSON.stringify([{ reactivo: 4, defecto: 'opciones_equivalentes' }]) && rr4.texto === R10 && rr4.llamadas === 0,
    '10a. R4 real (negativa, a) y d) = 2/8): duplicación literal detectada (diagnóstico propio, residual opciones_equivalentes); la pregunta negativa no se modifica')
  const dupA = item('¿Cuál fracción es equivalente a 1/2?', ['2/4', '1/3', '2/5', '1 / 3.'], 'a')
  const dupAmb = item('¿Cuál afirmación es falsa?', ['2/8', '4/16', '3/9', '2/8'], 'c')
  verificar(problemas(dupA) === 'opciones_duplicadas,opciones_equivalentes' && problemas(dupAmb) === 'opciones_duplicadas' && !v3a(dupAmb).cambio
    && !problemas(item('¿Cuál fracción NO es equivalente a 1/4?', ['2/8', '4/16', '3/9', '3/12'], 'c')) && !problemas(R9T2),
    '10b. Duplicación literal en afirmativa y ambigua (normalización conservadora: «1 / 3.» = «1/3»); distractores equivalentes distintos de una negativa: sin defecto')

  // 11. Coherencia de reparaciones — ronda 10, R2 (a) 4/8 sustituida por 3/8)
  const R2orig = R10.replace('a) 3/8\nb) 6/8', 'a) 4/8\nb) 6/8')
  const rr2 = await recorrido(R2orig)
  verificar(enR(R2orig, 2) === 'opciones_equivalentes' && rr2.texto === R2orig && rr2.llamadas === 0 && residualesDe(rr2.texto).some((x) => x.reactivo === 2 && x.defecto === 'opciones_equivalentes') && rr2.detalle.includes('r2.programatica.rechazada.explicacion_desactualizada')
    && aceptarReparacion(R2orig, R10, 2) === 'explicacion_desactualizada',
    '11a. R2 real: la sustitución que dejaba «La opción a) 4/8…» en la explicación final se rechaza; se conserva el original, sin llamada a IA, con residual')
  const R2sinRef = R2orig.replace(' La opción a) 4/8 equivale a 1/2, no a 3/4.', '')
  const rr2b = await recorrido(R2sinRef)
  verificar(R2sinRef !== R2orig && rr2b.texto !== R2sinRef && rr2b.llamadas === 0 && !residualesDe(rr2b.texto).some((x) => x.reactivo === 2) && rr2b.detalle === 'r2.programatica.aplicada.validada' && R2sinRef.includes('La opción a) 4/8 se simplifica a 1/2'),
    '11b. Sin la referencia obsoleta, la misma reparación se aplica; «a) 4/8» en la explicación de OTRO reactivo (R5) no interfiere')

  // 12. Restricciones de procedimiento, factor, numerador, unidad o representación
  const r7 = item('¿Qué fracción equivalente a 2/3 se obtiene multiplicando numerador y denominador por 4?', ['1/3', '8/12', '4/6', '3/6'], 'b')
  const rr7 = await recorrido(r7)
  verificar(!problemas(r7) && rr7.texto === r7 && rr7.llamadas === 0 && !problemas(item('¿Qué fracción equivalente a 1/2 tiene numerador 3? Escribe la que tenga con numerador 3.', ['3/6', '2/4', '1/3', '4/8'], 'a'))
    && !problemas(item('¿Qué fracción equivalente a 1/2 se ubica en la recta numérica en el mismo punto?', ['2/4', '3/6', '1/3', '1/5'], 'a')),
    '12a. R7 (ronda 11): «multiplicando … por 4» restringe la forma → abstención; la respuesta correcta 8/12 nunca se elimina')
  // 13. Estructura no confiable: sin modificaciones automáticas
  const dup = M('1. ¿Cuánto es 1/2 + 1/4?\na) 3/4\nb) 6/8\nc) 1/8\nd) 2/6\n\nRespuesta correcta: a\n\n1. ¿Cuánto es 1/3 + 1/3?\na) 2/3\nb) 2/6\nc) 1/9\nd) 4/6\n\nRespuesta correcta: b')
  const rdup = await recorrido(dup)
  verificar(problemas(dup).includes('numeracion_duplicada') && problemas(dup).includes('multiples_correctas') && rdup.texto === dup && rdup.llamadas === 0 && !v3a(dup).cambio,
    '13a. Numeración repetida: los defectos se detectan, pero ni V3-A ni la reparación modifican nada')
  // 14. Invariante: la explicación respalda el valor de la opción → no se sustituye
  const respaldo = item('¿Cuál fracción es equivalente a 2/3?', ['1/3', '8/12', '4/6', '3/6'], 'b').replace('\n\nRespuesta correcta: b', '\nExplicación: 2 × 4 = 8 y 3 × 4 = 12, obteniendo 8/12.')
  verificar(aceptarReparacion(respaldo, respaldo.replace('b) 8/12', 'b) 5/6'), 1) === 'explicacion_desactualizada' && aceptarReparacion(respaldo, respaldo.replace('c) 4/6', 'c) 5/6'), 1) !== 'explicacion_desactualizada',
    '14a. Sin clave escrita, la opción cuyo valor respalda la explicación (sin letra) no se sustituye; otra opción sí puede repararse')

  console.info('')
  if (fallos) { console.info(`${fallos} prueba(s) fallaron.`); process.exit(1) }
  console.info('Todas las pruebas pasaron.')
  process.exit(0)
})().catch((e) => { console.info('fallo:', e); process.exit(1) })
