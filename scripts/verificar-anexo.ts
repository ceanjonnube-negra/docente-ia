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
import { actualizarTotalesDelAnexo, contenidoConservado, diagnosticoDeAnexo, ensamblarAnexo, planDeAnexo, puntajeDelAnexo, separarAnexo, solicitudDeAnexo, validarAnexo, type PlanAnexo } from '../lib/chat/referenteDocumento'
import { auditarReactivos, coherenciaDelMaterial, estructuraDe, evaluarPuntaje, lecturaPuntaje, reactivosDe, seccionDePuntaje, zonasDeReactivos } from '../lib/verificacion/reactivos'
import { corregirEscalaExamen, corregirMaterial } from '../lib/verificacion/correccion'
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

// 8. Puntaje y escala: defectos SECUNDARIOS (nunca rechazan el anexo; se
// resuelven con evidencia o quedan como residual), lectura canónica.
const pp = (base: string, ens: string, plan: PlanAnexo) => (puntajeDelAnexo(base, ens, plan)?.problemas ?? []).sort().join(',')
const escalaVieja = '📊 PUNTAJE\nCada reactivo correcto vale 1 punto.\nTotal: 15 puntos\n9-10 puntos: Excelente\n7-8 puntos: Bueno\n5-6 puntos: Suficiente\n0-4 puntos: Necesita reforzamiento'
const conEscalaVieja = ensamblar(A9, f9.replace(/@@PUNTAJE@@\n[\s\S]*$/, `@@PUNTAJE@@\n${escalaVieja}\n`))
const sinPuntaje = ensamblar(A9, f9.replace(/@@PUNTAJE@@\n[\s\S]*$/, ''))
verificar(validarAnexo(A9, conEscalaVieja.texto!, e9.plan, 5) === null && pp(A9, conEscalaVieja.texto!, e9.plan) === 'escala_incompleta'
  && validarAnexo(A9, sinPuntaje.texto!, e9.plan, 5) === null && pp(A9, sinPuntaje.texto!, e9.plan).includes('puntaje_incoherente'),
  '8a. Total 15 con la escala anterior (0–10) o sin sección de puntaje nueva: no se rechaza el anexo; quedan como residuales secundarios')
const e10b = ensamblar(R10, fr10.replace('(puntos obtenidos ÷ 16) × 10', '(puntos obtenidos ÷ 12) × 10'))
verificar(pp(R10, e10b.texto!, p10) === 'puntaje_incoherente' && pp(R10, ensamblar(R10, fr10.replace('Total: 16 puntos = 10', 'Total: 16 puntos = 12')).texto!, p10) === 'puntaje_incoherente',
  '8b. Fórmula de conversión con el denominador anterior (÷ 12) o equivalencia desactualizada → puntaje_incoherente')
verificar(!pp(R10, t10, p10) && !pp(A9, e9.texto!, e9.plan) && !evaluarPuntaje('Total: 12 puntos\n11-12 puntos: A\n0-10 puntos: B', 12, { seccion: 'Total: 10 puntos\n9-10 puntos: A\n0-8 puntos: B', n: 10 }).problemas.length,
  '8c. Escala y fórmula correctamente actualizadas (rondas 9 y 10; valor implícito por la sección anterior) → sin residuales')
const A8 = F('r8-t3-examen-fracciones-equivalentes-4.txt')
const B8 = F('r8-t4-examen-fracciones-ampliado.txt')
const p8 = (pon: string) => { const e = ensamblar(A8, fragmento(A8, B8, { conTitulo: true }).replace('Sección C — Comprensión conceptual ampliada (preguntas 11 a 15): 5 puntos', pon)); return pp(A8, e.texto!, e.plan) }
verificar(!p8('Sección C — Comprensión conceptual ampliada (preguntas 11 a 15): 5 puntos') && p8('Sección C — Comprensión conceptual ampliada (preguntas 11 a 15): 4 puntos') === 'puntaje_incoherente' && p8('Sección C — Comprensión conceptual ampliada (preguntas 11 a 14): 5 puntos') === 'puntaje_incoherente',
  '8d. Ponderaciones por sección (ronda 8): coherentes → sin residual; suma o rango incorrectos → puntaje_incoherente')
const sinValor = evaluarPuntaje('14-15 puntos: Excelente\n0-13 puntos: Otro', 15, { seccion: '9-10 puntos: Excelente\n0-8 puntos: Otro', n: 10 })
verificar(!sinValor.verificable && !sinValor.problemas.length && evaluarPuntaje('Total: 15 puntos\nSon 10 puntos de cálculo', 15, { seccion: 'Total: 10 puntos', n: 10 }).problemas.join() === 'puntaje_incoherente',
  '8e. Sin forma de comprobar: «no comprobado» (nunca validado ni inventado); cifras anteriores sobrantes → puntaje_incoherente')

// 10. Ronda 12: escala que empieza en 1 (el mínimo alcanzable es 0)
const R12 = F('r12-t1-examen-escala-desde-uno-4.txt')
const s12 = seccionDePuntaje(R12)!
verificar(evaluarPuntaje(s12.texto, 10).problemas.join() === 'escala_incompleta' && JSON.stringify(residualesDe(R12)) === JSON.stringify([{ reactivo: null, defecto: 'escala_incompleta' }]) && lecturaPuntaje(s12.texto).total === 10,
  '10a. Generación: la escala original que omite el 0 se detecta (escala_incompleta); «Puntaje máximo: 10 puntos» se lee como total')
const c12 = corregirMaterial(R12, { destino: { nivel: 'primaria', grado: 4, fase: 4 } })
verificar(c12.texto === R12.replace('1-4 puntos: Necesita apoyo', '0-4 puntos: Necesita apoyo') && !residualesDe(c12.texto).length && c12.correcciones.some((x) => x.tipo === 'escala_examen' && x.resultado === 'aplicada'),
  '10b. V3-A: solo el límite inferior pasa de 1 a 0; niveles, descripciones y demás límites intactos')
const p12 = planDeAnexo(R12)!
const nuevos12 = Array.from({ length: 5 }, (_, i) => `${11 + i}. Pregunta conceptual ${i + 1} sobre fracciones equivalentes?\na) 1/2\nb) 1/3\nc) 2/5\nd) 3/7`).join('\n\n')
const claves12 = Array.from({ length: 5 }, (_, i) => `${11 + i}. Respuesta correcta: a\nExplicación breve de la respuesta número ${i + 1} con suficientes palabras.`).join('\n\n')
const pun12 = (bajo: string, max = 'Puntaje máximo: 15 puntos.', medio = '8-10') => `📊 PUNTAJE Y ESCALA DE DESEMPEÑO\nCada reactivo correcto vale 1 punto. ${max}\n\n14-15 puntos: Excelente — El alumno comprende y aplica con solidez el concepto de fracciones equivalentes.\n11-13 puntos: Bueno — El alumno domina el tema con algunos errores menores.\n${medio} puntos: En desarrollo — El alumno muestra comprensión parcial; se recomienda reforzar con material concreto y gráfico.\n${bajo}-7 puntos: Necesita apoyo — El alumno requiere intervención docente directa para afianzar el concepto de equivalencia.`
const frag12 = (pun: string) => `@@REACTIVOS_NUEVOS@@\n${nuevos12}\n@@CLAVES_NUEVAS@@\n${claves12}\n@@PUNTAJE@@\n${pun}\n`
const amp12 = (pun: string) => { let t = ensamblarAnexo(R12, p12, separarAnexo(frag12(pun), p12)!); const e = corregirEscalaExamen(t, reactivosDe(t).length); if (e.nuevo) t = e.nuevo; return t }
const t12 = amp12(pun12('1'))
verificar(validarAnexo(R12, t12, p12, 5) === null && !pp(R12, t12, p12) && t12.includes('0-7 puntos: Necesita apoyo') && reactivosDe(t12).length === 15 && contenidoConservado(R12, t12) && estructuraDe(t12).confiable,
  '10c. Ampliación 10 → 15 (caso de la ronda 12, escala conservando el 1): ensamblada, límite inferior normalizado a 0, sin residuales, lo anterior intacto')
const hueco = amp12(pun12('0', 'Puntaje máximo: 15 puntos.', '9-10'))
const traslape = amp12(pun12('0', 'Puntaje máximo: 15 puntos.', '7-10'))
verificar(validarAnexo(R12, hueco, p12, 5) === null && pp(R12, hueco, p12) === 'escala_con_huecos' && pp(R12, traslape, p12) === 'escala_traslapada' && hueco.includes('9-10 puntos: En desarrollo'),
  '10d. Escala con hueco interno o traslape: no se inventa un arreglo; se entrega con su residual')
const sinComprobar = amp12(pun12('1').replace('Cada reactivo correcto vale 1 punto. ', ''))
verificar(validarAnexo(R12, sinComprobar, p12, 5) === null && puntajeDelAnexo(R12, sinComprobar, p12)!.verificable && !pp(R12, sinComprobar, p12) && sinComprobar.includes('0-7 puntos'),
  '10e. Sin valor por reactivo escrito, el valor implícito de la sección anterior (10 ÷ 10) permite comprobar y normalizar')
const rubrica = F('rubrica-exposicion-oral.txt')
verificar(!corregirEscalaExamen(rubrica, 0).nuevo && JSON.stringify(corregirMaterial(rubrica, { destino: null }).correcciones.map((x) => x.tipo)) === JSON.stringify(['escala_rubrica']),
  '10f. Rúbricas (mínimo = suma de los niveles mínimos): nunca se normalizan a 0; su corrección de escala es la de siempre')
verificar(validarAnexo(R12, t12.replace('1. ¿', '1. ¡'), p12, 5) === 'conservacion' && validarAnexo(R12, t12, p12, 4) !== null && validarAnexo(R12, t12.replace('\n13. Respuesta correcta: a', '\n13. Respuesta: -'), p12, 5) !== null,
  '10g. Defectos críticos (contenido anterior alterado, cantidad, clave perdida) mantienen el rechazo seguro')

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
const e11b = ensamblarAnexo(R11, p11, separarAnexo(fr11.replace('11-12 puntos: Excelente', '9-10 puntos: Excelente'), p11)!)
verificar(validarAnexo(R11, e11b, p11, 2) === null && pp(R11, e11b, p11).includes('escala_'),
  '9e. Escala que no se actualizó con el total nuevo → se entrega con residual de escala (defecto secundario)')
// 11. Ronda 13: total declarado en las instrucciones (fuera de la sección)
const R13 = F('r13-t1-examen-total-en-instrucciones-4.txt')
const d13 = diagnosticoDeAnexo(R13)
const p13 = d13.plan!
verificar(!!p13 && p13.modo === 'intercalada' && p13.referenciasTotal.length === 1 && p13.referenciasTotal[0].valor === 10 && p13.valor === 1 && R13.slice(p13.referenciasTotal[0].inicio, p13.referenciasTotal[0].fin) === '10'
  && lecturaPuntaje('Valor por pregunta: 1 punto').valor === 1 && lecturaPuntaje('Valor: 1 punto por pregunta. Total: 10 puntos.').valor === 1 && lecturaPuntaje('2 puntos por reactivo').valor === 2,
  '11a. Plan válido: «Valor: 1 punto por pregunta» y «Valor por pregunta: 1 punto» se leen como valor; «Total: 10 puntos» de las instrucciones queda registrado con su posición exacta')
const nuevos13 = Array.from({ length: 5 }, (_, i) => `${11 + i}. ¿Qué significa que dos fracciones sean equivalentes en el caso ${i + 1}?\n\na) Que tienen el mismo numerador\nb) Que representan la misma parte del entero\nc) Que tienen el mismo denominador\nd) Que suman un entero\n\nRespuesta correcta: b\nExplicación: Dos fracciones equivalentes representan la misma parte del entero aunque se escriban distinto.`).join('\n\n')
const seccion13 = '📊 PUNTAJE Y ESCALA DE DESEMPEÑO\n\nValor por pregunta: 1 punto\nTotal: 15 puntos\n\n14 — 15 puntos: Excelente. El alumno comprende y calcula fracciones equivalentes con seguridad en situaciones conceptuales y de cálculo.\n\n11 — 13 puntos: Bueno. El alumno domina los procedimientos principales; puede reforzar la comprensión gráfica o la conversión en situaciones de medición.\n\n8 — 10 puntos: En desarrollo. El alumno identifica algunas equivalencias, pero requiere acompañamiento para consolidar el procedimiento de multiplicar numerador y denominador.\n\n0 — 7 puntos: Necesita apoyo. Se recomienda retomar la idea de fracción como parte de un entero y trabajar con material concreto y representaciones gráficas antes de avanzar.'
const f13 = `@@REACTIVOS_NUEVOS@@\nPARTE 3 — COMPRENSIÓN CONCEPTUAL (AMPLIACIÓN)\n\n${nuevos13}\n@@PUNTAJE@@\n${seccion13}\n`
const a13 = ensamblarAnexo(R13, p13, separarAnexo(f13, p13)!)
const u13 = actualizarTotalesDelAnexo(a13, p13, reactivosDe(a13).length)
const t13 = u13.texto
const r13 = reactivosDe(t13)
verificar(validarAnexo(R13, t13, p13, 5) === null && u13.actualizadas === 1 && r13.length === 15 && r13.map((r) => r.numero).join() === Array.from({ length: 15 }, (_, i) => i + 1).join() && contenidoConservado(R13, t13)
  && t13.indexOf('11. ¿Qué significa') > t13.indexOf('10. Un listón') && t13.indexOf('PARTE 3') > t13.indexOf('PARTE 2'),
  '11b. Anexo 10 → 15: los diez originales idénticos (numeración, orden, enunciados, opciones, claves y explicaciones); los nuevos en 11–15, en una sección nueva al final')
verificar(t13.includes('Valor: 1 punto por pregunta. Total: 15 puntos.') && t13.includes('Valor por pregunta: 1 punto\nTotal: 15 puntos') && !(puntajeDelAnexo(R13, t13, p13)?.problemas.length) && !residualesDe(t13).length && evaluarPuntaje(seccionDePuntaje(t13)!.texto, 15).total === 15,
  '11c. Ambos totales en 15 (instrucciones por el servidor, sección por el generador), valor por pregunta en 1, escala 0–15 coherente, sin residuales')
// Ninguna cifra ajena cambia: fuera de lo insertado y de la sección, la única diferencia es «10» → «15».
const antesSeccion = (t: string) => t.slice(0, t.indexOf('PARTE 2')) 
verificar(antesSeccion(t13) === antesSeccion(R13).replace('Total: 10 puntos.', 'Total: 15 puntos.') && t13.slice(t13.indexOf('PARTE 2'), t13.indexOf('PARTE 3')).trim() === R13.slice(R13.indexOf('PARTE 2'), R13.indexOf('📊')).trim(),
  '11d. Ninguna modificación accidental: el encabezado solo cambia la cifra del total; todo lo demás anterior, byte a byte')
const motivo13 = (t: string) => diagnosticoDeAnexo(t).motivo
verificar(motivo13(R13.replace('Total: 10 puntos.', 'Total: 12 puntos.')) === 'total_contradictorio' && motivo13(R13.replace('Total: 10 puntos.', 'Total: 10 puntos. Bono: 2 puntos extra.')) === 'puntos_no_reconocidos'
  && motivo13(R13.replace('Valor: 1 punto por pregunta.', 'Valor: 2 puntos por pregunta.')) === 'valor_contradictorio' && motivo13(R13) === null,
  '11e. Referencias ambiguas o contradictorias (total distinto del canónico, cifra de puntos no reconocida, valor contradictorio) → sin plan, con motivo explícito')
verificar(actualizarTotalesDelAnexo(a13.replace('Total: 10 puntos.', 'Total: 11 puntos.'), p13, 15).actualizadas === 0,
  '11f. Si la referencia ya no dice exactamente lo registrado, no se toca')
console.info('')
if (fallos) { console.info(`${fallos} prueba(s) fallaron.`); process.exit(1) }
console.info('Todas las pruebas pasaron.')
})()
