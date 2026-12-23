// scripts/verificar-anexo.ts
//
// Ampliación por anexo con ensamblado determinista (lib/chat/referenteDocumento.ts):
// plan del documento, pedido inequívoco, partes generadas, ensamblado y
// validación. Las ampliaciones REALES de las rondas 6, 8 y 9 deben
// reproducirse byte a byte a partir del documento anterior y solo lo nuevo.
// Sin red ni costo:
//   npx tsx scripts/verificar-anexo.ts

import { readFileSync } from 'node:fs'
import { construirPromptAnexo } from '../lib/asistente/documentos'
import { ensamblarAnexo, planDeAnexo, puntajeIncoherente, separarAnexo, solicitudDeAnexo, validarAnexo, type PlanAnexo } from '../lib/chat/referenteDocumento'
import { auditarReactivos, coherenciaDelMaterial, estructuraDe, reactivosDe, zonasDeReactivos } from '../lib/verificacion/reactivos'
import { corregirMaterial } from '../lib/verificacion/correccion'
import { repararIntegridad, repararMaterial, residualesDe } from '../lib/verificacion/reparacion'

let fallos = 0
const verificar = (ok: boolean, nombre: string) => { console.info(`${ok ? '✓' : '✗'} ${nombre}`); if (!ok) fallos++ }
const F = (n: string) => readFileSync(`scripts/fixtures/materiales-reales/${n}`, 'utf8')

// Lo que escribiría el generador a partir del material ampliado real.
function fragmento(base: string, completo: string, o: { conTitulo?: boolean } = {}) {
  const pb = planDeAnexo(base)!
  const pc = planDeAnexo(completo)!
  const rc = reactivosDe(completo)
  const inicio = o.conTitulo ? completo.lastIndexOf('\n\n', rc[pb.existentes].inicio - 3) + 2 : rc[pb.existentes].inicio
  const reactivos = completo.slice(inicio, pc.insercionReactivos).trim()
  const k = rc[pb.existentes].claves.find((c) => c.seccion === 'clave')
  const claves = pb.modo === 'agrupada' && k && pc.claves ? completo.slice(k.inicio, pc.claves.insercion).trim() : ''
  const puntaje = pb.puntaje && pc.puntaje ? completo.slice(pc.puntaje.inicio, pc.puntaje.fin).trim() : ''
  return `@@REACTIVOS_NUEVOS@@\n${reactivos}\n${claves ? `@@CLAVES_NUEVAS@@\n${claves}\n` : ''}${puntaje ? `@@PUNTAJE@@\n${puntaje}\n` : ''}`
}
const ensamblar = (base: string, frag: string) => { const plan = planDeAnexo(base)!; const partes = separarAnexo(frag, plan); return { plan, partes, texto: partes ? ensamblarAnexo(base, plan, partes) : null } }

// 1. Ampliaciones reales reproducidas byte a byte
const pares: [string, string, boolean][] = [
  ['r9-t2-examen-fracciones-equivalentes-4.txt', 'r9-t3-examen-fracciones-ampliado.txt', true],
  ['r8-t3-examen-fracciones-equivalentes-4.txt', 'r8-t4-examen-fracciones-ampliado.txt', true],
  ['r6-t2-cuestionario-sin-claves-4.txt', 'r6-t3-cuestionario-ampliado.txt', false],
]
for (const [a, b, titulo] of pares) {
  const A = F(a)
  const B = F(b)
  const e = ensamblar(A, fragmento(A, B, { conTitulo: titulo }))
  verificar(e.texto?.trimEnd() === B.trimEnd() && validarAnexo(A, e.texto!, e.plan, 5) === null, `1. ${a.slice(0, 6)} (${e.plan.modo}${e.plan.puntaje ? ', puntaje sustituido' : ''}): el documento anterior + solo lo nuevo reproduce byte a byte la ampliación real; validación correcta`)
}

// 2. Claves agrupadas al final (formato de la ronda 10 y renglones seguidos)
const R10 = F('r10-t1-examen-fracciones-polaridad-4.txt')
const p10 = planDeAnexo(R10)!
const fr10 = '@@REACTIVOS_NUEVOS@@\n7. ¿Cuál de las siguientes fracciones es equivalente a 2/5?\n\na) 4/10\nb) 2/10\nc) 4/5\nd) 3/5\n\n8. ¿Cuál de las siguientes fracciones está en su mínima expresión?\n\na) 2/8\nb) 5/7\nc) 6/9\nd) 4/10\n@@CLAVES_NUEVAS@@\nPregunta 7 — Respuesta correcta: a) 4/10\n4/10 es equivalente a 2/5 porque al multiplicar numerador y denominador por 2 se obtiene 4/10.\n\nPregunta 8 — Respuesta correcta: b) 5/7\n5/7 está en mínima expresión porque 5 y 7 no tienen divisores comunes aparte del 1.\n@@PUNTAJE@@\n📊 PUNTAJE\nCada pregunta vale 2 puntos.\nTotal: 16 puntos = 10 (calificación sobre 10)\nSe convierte así: (puntos obtenidos ÷ 16) × 10\n'
const e10 = ensamblar(R10, fr10)
const t10 = e10.texto!
verificar(p10.modo === 'agrupada' && validarAnexo(R10, t10, p10, 2) === null && t10.indexOf('8. ¿Cuál') < t10.indexOf('📊 PUNTAJE') && t10.indexOf('Total: 16 puntos') > 0 && !t10.includes('Total: 12')
  && t10.trimEnd().endsWith('aparte del 1.') && t10.includes('1/3.\n\nPregunta 7 — Respuesta correcta: a) 4/10') && reactivosDe(t10).length === 8 && t10.startsWith(R10.slice(0, p10.insercionReactivos)),
  '2a. Ronda 10 (agrupada, puntaje ANTES de las claves): reactivos antes del puntaje, claves al final con su mismo espaciado, puntaje sustituido, lo anterior intacto')
const SUMA = F('actividad-suma-fracciones-con-errores.txt')
const tSuma = ensamblar(SUMA, '@@REACTIVOS_NUEVOS@@\n7. ¿Cuánto es 1/2 + 1/4?\na) 2/6\nb) 3/4\nc) 2/4\nd) 1/8\n@@CLAVES_NUEVAS@@\n7 — b) 3/4\n').texto!
verificar(tSuma.trimEnd().endsWith('6 — b) 4/6 (equivalente a 2/3)\n7 — b) 3/4') && tSuma.includes('c) 2/3\nd) 5/6\n\n7. ¿Cuánto es 1/2 + 1/4?'),
  '2b. Claves en renglones seguidos: la clave nueva sigue el mismo estilo (sin renglón vacío extra)')

// 3. Pedido inequívoco de agregar
const sol = (m: string) => solicitudDeAnexo(m, 10)?.cantidad ?? null
verificar(sol('Agrega cinco preguntas más de comprensión conceptual sobre fracciones equivalentes, conserva intactas las diez preguntas anteriores, incluye cuatro opciones por cada pregunta nueva, sus respuestas correctas y explicaciones. Actualiza el puntaje total del examen.') === 5
  && sol('Agrega cinco reactivos de comprensión y conserva intactos los diez anteriores') === 5 && sol('Amplía el examen a 15 preguntas') === 5 && sol('Agrégale 2 ejercicios') === 2 && sol('Hazme 3 preguntas más') === 3
  && sol('Añade una pregunta') === 1 && sol('Agrega 4 preguntas sin cambiar las anteriores') === 4,
  '3a. Pedidos reales y variantes (cantidad o total, «conserva», «actualiza el puntaje», «sin cambiar») → cantidad de reactivos nuevos')
verificar(['Agrega 5 preguntas y cambia la 3', 'Cambia la pregunta 4', 'Hazme un examen de 10 preguntas', 'Agrega 3 preguntas y 2 problemas', 'Quita la pregunta 2 y agrega 3 preguntas', 'Agrega 5 preguntas y ordénalas por dificultad', 'Amplía el examen a 8 preguntas', 'Agrega 40 preguntas', 'Agrega preguntas'].every((m) => sol(m) === null),
  '3b. Con otro cambio al contenido, varias cantidades, sin cantidad, total menor o fuera de rango → null (flujo completo)')

// 4. Documentos que no admiten un ensamblado seguro
const numeracionRota = F('r9-t2-examen-fracciones-equivalentes-4.txt').replace('\n4. ', '\n5. ')
const encabezadoConCantidad = F('r9-t2-examen-fracciones-equivalentes-4.txt').replace('Lee cada pregunta con atención.', 'Este examen tiene 10 preguntas. Lee cada pregunta con atención.')
const mixto = F('r10-t1-examen-fracciones-polaridad-4.txt').replace('\n\nMÍNIMA EXPRESIÓN', '\nRespuesta correcta: c\n\nMÍNIMA EXPRESIÓN')
verificar(!planDeAnexo(numeracionRota) && !planDeAnexo(encabezadoConCantidad) && !planDeAnexo(mixto) && !planDeAnexo(F('rubrica-exposicion-oral.txt')) && !planDeAnexo('Hola, ¿cómo estás?'),
  '4a. Numeración con huecos, encabezado que declara la cantidad, claves mezcladas (en línea y agrupadas), rúbrica o texto sin reactivos → sin plan')

// 5. Partes generadas
const p9 = planDeAnexo(F('r9-t2-examen-fracciones-equivalentes-4.txt'))!
const conClaves: PlanAnexo = p10
verificar(!separarAnexo('11. ¿Pregunta?\na) 1\nb) 2', p9) && !separarAnexo('@@REACTIVOS_NUEVOS@@\n7. x\n', conClaves) && !separarAnexo('@@REACTIVOS_NUEVOS@@\n11. a\n@@CLAVES_NUEVAS@@\n11 — a', p9)
  && !separarAnexo('@@REACTIVOS_NUEVOS@@\n11. a\n@@REACTIVOS_NUEVOS@@\n12. b', p9) && separarAnexo('Claro, aquí están:\n@@REACTIVOS_NUEVOS@@\n11. a\na) 1\nb) 2\n', p9)?.reactivos === '11. a\na) 1\nb) 2',
  '5a. Sin separadores, claves faltantes (agrupada) o sobrantes (intercalada), separador repetido → rechazo; el texto antes del primer separador se descarta')

// 6. Validación del ensamblado
const A9 = F('r9-t2-examen-fracciones-equivalentes-4.txt')
const B9 = F('r9-t3-examen-fracciones-ampliado.txt')
const f9 = fragmento(A9, B9, { conTitulo: true })
const motivo = (frag: string, cantidad = 5) => { const e = ensamblar(A9, frag); return e.texto ? validarAnexo(A9, e.texto, e.plan, cantidad) : 'sin_partes' }
verificar(motivo(f9, 4) === 'cantidad:5' && motivo(f9.replace('\n11. ', '\n12. ')) === 'numeracion' && motivo(f9.replace(/\nRespuesta correcta: [a-d]\n(?=Explicación: Simplificar)/, '\n')) === 'claves'
  && motivo(f9.replace(/\nExplicación: Simplificar[^\n]*/, '')) === 'explicaciones' && motivo(f9.replace('SECCIÓN C', '🔑 RESPUESTAS')) !== null,
  '6a. Cantidad distinta de la pedida, numeración que no continúa, reactivo nuevo sin clave o sin explicación (si los anteriores la tienen), sección de claves intrusa → rechazo')
const e9 = ensamblar(A9, f9)
verificar(validarAnexo(A9, e9.texto!.replace('Respuesta correcta: c\nExplicación: Para pasar del denominador 3', 'Respuesta correcta: b\nExplicación: Para pasar del denominador 3'), e9.plan, 5) === 'conservacion',
  '6b. Cualquier cambio en un reactivo anterior → rechazo por conservación (la garantía se comprueba, no se supone)')

// 7. Prompt de anexo
const pr = construirPromptAnexo(A9, 'Agrega cinco preguntas', { existentes: 10, cantidad: 5, modo: 'intercalada', tituloClaves: null, tituloPuntaje: '📊 PUNTAJE' })
const prA = construirPromptAnexo(R10, 'Agrega dos', { existentes: 6, cantidad: 2, modo: 'agrupada', tituloClaves: p10.claves!.titulo, tituloPuntaje: null })
verificar(pr.includes('@@REACTIVOS_NUEVOS@@') && pr.includes('numerados del 11 al 15') && pr.includes('@@PUNTAJE@@') && !pr.includes('@@CLAVES_NUEVAS@@') && pr.includes(A9) && !pr.includes('Devuelve el documento COMPLETO')
  && prA.includes('@@CLAVES_NUEVAS@@') && prA.includes('«✅ RESPUESTAS CORRECTAS Y EXPLICACIONES»') && !prA.includes('@@PUNTAJE@@'),
  '7a. Prompt: solo lo nuevo, numeración continua, separadores según el documento (claves agrupadas, puntaje), documento canónico como contexto')

// 8. Coherencia determinista de la sección de puntaje
const escalaVieja = '📊 PUNTAJE\nCada reactivo correcto vale 1 punto.\nTotal: 15 puntos\n9-10 puntos: Excelente\n7-8 puntos: Bueno\n5-6 puntos: Suficiente\n0-4 puntos: Necesita reforzamiento'
const conEscalaVieja = f9.replace(/@@PUNTAJE@@\n[\s\S]*$/, `@@PUNTAJE@@\n${escalaVieja}\n`)
verificar(motivo(conEscalaVieja) === 'puntaje_escala' && motivo(f9.replace(/@@PUNTAJE@@\n[\s\S]*$/, '')) === 'puntaje_total',
  '8a. Total correcto (15) con la escala anterior (0–10) → rechazo; sin sección de puntaje nueva (total 10 de antes) → rechazo')
const e10b = ensamblar(R10, fr10.replace('(puntos obtenidos ÷ 16) × 10', '(puntos obtenidos ÷ 12) × 10'))
verificar(validarAnexo(R10, e10b.texto!, p10, 2) === 'puntaje_conversion' && validarAnexo(R10, ensamblar(R10, fr10.replace('Total: 16 puntos = 10', 'Total: 16 puntos = 12')).texto!, p10, 2) !== null,
  '8b. Fórmula de conversión con el denominador anterior (÷ 12) o equivalencia desactualizada → rechazo')
verificar(validarAnexo(R10, t10, p10, 2) === null && validarAnexo(A9, e9.texto!, e9.plan, 5) === null && puntajeIncoherente('Total: 10 puntos\n9-10 puntos: A\n0-8 puntos: B', 'Total: 12 puntos\n11-12 puntos: A\n0-10 puntos: B', 10, 12) === null,
  '8c. Escala y fórmula correctamente actualizadas (rondas 9 y 10; valor implícito por la sección anterior) → válido')
const A8 = F('r8-t3-examen-fracciones-equivalentes-4.txt')
const B8 = F('r8-t4-examen-fracciones-ampliado.txt')
const p8 = (pon: string) => validarAnexo(A8, ensamblar(A8, fragmento(A8, B8, { conTitulo: true }).replace('Sección C — Comprensión conceptual ampliada (preguntas 11 a 15): 5 puntos', pon)).texto!, planDeAnexo(A8)!, 5)
verificar(p8('Sección C — Comprensión conceptual ampliada (preguntas 11 a 15): 5 puntos') === null && p8('Sección C — Comprensión conceptual ampliada (preguntas 11 a 15): 4 puntos') === 'puntaje_ponderacion' && p8('Sección C — Comprensión conceptual ampliada (preguntas 11 a 14): 5 puntos') === 'puntaje_ponderacion',
  '8d. Ponderaciones por sección (ronda 8): suma y rangos de preguntas coherentes → válido; suma o rango incorrectos → rechazo')
verificar(puntajeIncoherente('Total: 10 puntos\nSección A: 4 puntos\nSección B: 6 puntos', 'Total: 15 puntos\nSección A: 4 puntos\nSección B: 6 puntos', 10, 15) === 'puntaje_ponderacion' && puntajeIncoherente('9-10 puntos: Excelente\n0-8 puntos: Otro', '14-15 puntos: Excelente\n0-13 puntos: Otro', 10, 15) === 'puntaje_no_verificable'
  && puntajeIncoherente('Total: 10 puntos\nCalificación sobre 10', 'Total: 15 puntos\nSon 10 puntos de cálculo', 10, 15) === 'puntaje_desactualizado',
  '8e. Sin forma de comprobar (escala sin total ni valor), ponderaciones que no suman o cifras anteriores sobrantes → rechazo seguro')

// 9. Ronda 11: claves agrupadas con subtítulos internos y escala separada
;(async () => {
const R11 = F('r11-t1-examen-fracciones-claves-subtitulos-4.txt')
const e11 = estructuraDe(R11)
const puntaje11 = e11.secciones.find((x) => x.tipo === 'puntaje')
verificar(e11.reactivos.length === 10 && e11.reactivos.map((r) => r.claves.map((c) => c.letra).join('')).join('') === 'bcbadcbccb' && e11.confiable
  && JSON.stringify(puntaje11?.titulos) === JSON.stringify(['📊 PUNTAJE', '📈 ESCALA DE DESEMPEÑO']) && e11.secciones.filter((x) => x.tipo === 'claves').length === 1,
  '9a. Exactamente 10 reactivos, las 10 claves asociadas pese a los subtítulos «PARTE 1/2» de la clave; puntaje y escala como una unidad')
verificar(!coherenciaDelMaterial(R11, 10).incoherencias.length && !auditarReactivos(R11).problemas.length && !residualesDe(R11, { opcionesEsperadas: 4, textoMezclado: true }).length
  && zonasDeReactivos(R11).filter((z) => z.numero === 5).every((z) => !R11.slice(z.inicio, z.fin).includes('PARTE 2')),
  '9b. Puntaje y escala válidos, sin advertencias falsas; la explicación de la clave 5 no absorbe el subtítulo «PARTE 2»')
const c11 = corregirMaterial(repararIntegridad(R11, { opcionesEsperadas: 4, fase: 4 }).texto, { destino: { nivel: 'primaria', grado: 4, fase: 4 } })
const r11 = await repararMaterial({ messages: { create: async () => { throw new Error('sin IA') } } } as never, c11.texto, c11.reparacion)
verificar(r11.texto === R11 && R11.includes('b) 8/12') && !r11.reactivos.length,
  '9c. R7 original («multiplicando … por 4», b) 8/12) intacto en todo el recorrido (integridad, V3-A, reparación)')
const p11 = planDeAnexo(R11)!
const fr11 = '@@REACTIVOS_NUEVOS@@\nPARTE 3: APLICACIÓN\n\n11. ¿Cuál de las siguientes fracciones es equivalente a 3/5?\na) 6/10\nb) 5/3\nc) 3/10\nd) 4/6\n\n12. Marta tiene 2/4 de pizza y Juan 1/2. ¿Quién tiene más?\na) Marta\nb) Juan\nc) Tienen la misma cantidad\nd) No se puede saber\n@@CLAVES_NUEVAS@@\nPARTE 3: APLICACIÓN\n\n11. Respuesta correcta: a\nSe multiplica 3 × 2 = 6 y 5 × 2 = 10, obteniendo 6/10, que es equivalente a 3/5.\n\n12. Respuesta correcta: c\n2/4 y 1/2 son equivalentes, así que ambos tienen la misma cantidad de pizza.\n@@PUNTAJE@@\n📊 PUNTAJE\nCada pregunta correcta vale 1 punto.\nTotal: 12 puntos.\n\n📈 ESCALA DE DESEMPEÑO\n11-12 puntos: Excelente. Comprende y aplica con seguridad el concepto de fracciones equivalentes.\n8-10 puntos: Bueno. Domina la mayor parte del tema con pequeñas áreas de oportunidad.\n6-7 puntos: En desarrollo. Comprende algunos aspectos; requiere práctica adicional.\n0-5 puntos: Necesita apoyo. Se recomienda reforzar el concepto desde representaciones concretas y gráficas.\n'
const t11 = ensamblarAnexo(R11, p11, separarAnexo(fr11, p11)!)
const n11 = estructuraDe(t11)
verificar(p11.modo === 'agrupada' && p11.puntaje!.titulo === '📊 PUNTAJE» y «📈 ESCALA DE DESEMPEÑO' && validarAnexo(R11, t11, p11, 2) === null && n11.reactivos.length === 12 && n11.confiable
  && n11.reactivos.map((r) => r.claves.map((c) => c.letra).join('')).join('') === 'bcbadcbccbac' && t11.indexOf('12. Marta') < t11.indexOf('📊 PUNTAJE') && t11.trimEnd().endsWith('misma cantidad de pizza.')
  && t11.startsWith(R11.slice(0, p11.insercionReactivos)) && !auditarReactivos(t11).problemas.length,
  '9d. Anexo con claves agrupadas, subtítulos internos y escala separada: reactivos antes del puntaje, claves al final, puntaje y escala sustituidos juntos; lo anterior intacto')
verificar(validarAnexo(R11, ensamblarAnexo(R11, p11, separarAnexo(fr11.replace('11-12 puntos: Excelente', '9-10 puntos: Excelente'), p11)!), p11, 2) === 'puntaje_escala',
  '9e. Escala que no se actualizó con el total nuevo → rechazo')
console.info('')
if (fallos) { console.info(`${fallos} prueba(s) fallaron.`); process.exit(1) }
console.info('Todas las pruebas pasaron.')
})()
