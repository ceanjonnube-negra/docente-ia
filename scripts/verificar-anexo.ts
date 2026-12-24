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
import { causaFormatoAnexo, normalizarAnexo, actualizarReferenciasDelAnexo, conservacionSolicitada, contenidoConservado, diagnosticoDeAnexo, reactivosConservados, restaurarConservados, ensamblarAnexo, planDeAnexo, puntajeDelAnexo, separarAnexo, solicitudDeAnexo, validarAnexo, type PlanAnexo } from '../lib/chat/referenteDocumento'
import { auditarReactivos, coherenciaDelMaterial, estructuraDe, evaluarPuntaje, lecturaPuntaje, reactivosDe, referenciasEstructurales, seccionDePuntaje, zonasDeReactivos } from '../lib/verificacion/reactivos'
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
const encabezadoConCantidad = F('r9-t2-examen-fracciones-equivalentes-4.txt').replace('Lee cada pregunta con atención.', 'Este examen tiene 12 preguntas. Lee cada pregunta con atención.')
const mixto = F('r10-t1-examen-fracciones-polaridad-4.txt').replace('\n\nMÍNIMA EXPRESIÓN', '\nRespuesta correcta: c\n\nMÍNIMA EXPRESIÓN')
verificar(!planDeAnexo(numeracionRota) && !planDeAnexo(encabezadoConCantidad) && !planDeAnexo(mixto) && !planDeAnexo(F('rubrica-exposicion-oral.txt')) && !planDeAnexo('Hola, ¿cómo estás?'),
  '4a. Numeración con huecos, encabezado que declara OTRA cantidad (la real se actualiza: sección 12), claves mezcladas (en línea y agrupadas), rúbrica o texto sin reactivos → sin plan')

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
verificar(!sinValor.verificable && !sinValor.problemas.length && !evaluarPuntaje('Total: 15 puntos\nSon 10 puntos de cálculo', 15, { seccion: 'Total: 10 puntos', n: 10 }).problemas.length
  && evaluarPuntaje('Total: 15 puntos\nCalificación = puntos × 10 ÷ 10', 15, { seccion: 'Total: 10 puntos', n: 10 }).problemas.join() === 'puntaje_incoherente',
  '8e. Sin forma de comprobar: «no comprobado»; una cifra anterior solo es desactualizada por su función identificada (fórmula ÷ 10 con 15 puntos), nunca por aparecer en otro renglón')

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
verificar(!!p13 && p13.modo === 'intercalada' && p13.referencias.length === 1 && p13.referencias[0].tipo === 'total' && p13.referencias[0].valor === 10 && p13.valor === 1 && R13.slice(p13.referencias[0].inicio, p13.referencias[0].fin) === '10'
  && lecturaPuntaje('Valor por pregunta: 1 punto').valor === 1 && lecturaPuntaje('Valor: 1 punto por pregunta. Total: 10 puntos.').valor === 1 && lecturaPuntaje('2 puntos por reactivo').valor === 2,
  '11a. Plan válido: «Valor: 1 punto por pregunta» y «Valor por pregunta: 1 punto» se leen como valor; «Total: 10 puntos» de las instrucciones queda registrado con su posición exacta')
const nuevos13 = Array.from({ length: 5 }, (_, i) => `${11 + i}. ¿Qué significa que dos fracciones sean equivalentes en el caso ${i + 1}?\n\na) Que tienen el mismo numerador\nb) Que representan la misma parte del entero\nc) Que tienen el mismo denominador\nd) Que suman un entero\n\nRespuesta correcta: b\nExplicación: Dos fracciones equivalentes representan la misma parte del entero aunque se escriban distinto.`).join('\n\n')
const seccion13 = '📊 PUNTAJE Y ESCALA DE DESEMPEÑO\n\nValor por pregunta: 1 punto\nTotal: 15 puntos\n\n14 — 15 puntos: Excelente. El alumno comprende y calcula fracciones equivalentes con seguridad en situaciones conceptuales y de cálculo.\n\n11 — 13 puntos: Bueno. El alumno domina los procedimientos principales; puede reforzar la comprensión gráfica o la conversión en situaciones de medición.\n\n8 — 10 puntos: En desarrollo. El alumno identifica algunas equivalencias, pero requiere acompañamiento para consolidar el procedimiento de multiplicar numerador y denominador.\n\n0 — 7 puntos: Necesita apoyo. Se recomienda retomar la idea de fracción como parte de un entero y trabajar con material concreto y representaciones gráficas antes de avanzar.'
const f13 = `@@REACTIVOS_NUEVOS@@\nPARTE 3 — COMPRENSIÓN CONCEPTUAL (AMPLIACIÓN)\n\n${nuevos13}\n@@PUNTAJE@@\n${seccion13}\n`
const a13 = ensamblarAnexo(R13, p13, separarAnexo(f13, p13)!)
const u13 = actualizarReferenciasDelAnexo(a13, p13, reactivosDe(a13).length)
if ('motivo' in u13) throw new Error(u13.motivo)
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
verificar(motivo13(R13.replace('Total: 10 puntos.', 'Total: 12 puntos.')) === 'total_contradictorio' && motivo13(R13.replace('Total: 10 puntos.', 'Total: 10 puntos. Bono: 2 puntos extra.')) === 'puntaje_condicionado' && motivo13(R13.replace('Total: 10 puntos.', 'Total: 10 puntos. Puntos de la Parte A: 4 puntos.')) === 'puntos_no_reconocidos'
  && motivo13(R13.replace('Valor: 1 punto por pregunta.', 'Valor: 2 puntos por pregunta.')) === 'valor_contradictorio' && motivo13(R13) === null,
  '11e. Referencias ambiguas o contradictorias (total distinto del canónico, cifra de puntos no reconocida, valor contradictorio) → sin plan, con motivo explícito')
verificar('motivo' in actualizarReferenciasDelAnexo(a13.replace('Total: 10 puntos.', 'Total: 11 puntos.'), p13, 15),
  '11f. Si la referencia ya no dice exactamente lo registrado, no se toca nada y el anexo se rechaza (defecto crítico)')
// 12. Ronda 14: cantidad de reactivos declarada fuera de los reactivos
// (mismo lector y misma sustitución que los totales)
const R14 = F('r14-t1-examen-cantidad-en-instrucciones-4.txt')
const p14 = diagnosticoDeAnexo(R14).plan!
verificar(!!p14 && p14.modo === 'intercalada' && p14.referencias.map((r) => `${r.tipo}:${R14.slice(r.inicio, r.fin)}`).join() === 'cantidad:10,total:10' && p14.valor === 1 && p14.puntaje?.titulo === '📊 PUNTAJE» y «📈 ESCALA DE DESEMPEÑO',
  '12a. Real R14: «El examen consta de 10 preguntas» y «Puntaje total: 10 puntos» quedan registrados (cantidad y total) con su posición; ya no se descarta el anexo')
const M14 = 'Agrega cinco preguntas más de comprensión conceptual sobre fracciones equivalentes. Conserva intactas las diez preguntas anteriores, incluyendo su numeración, opciones, respuestas y explicaciones. Agrega las nuevas al final, con cuatro opciones por pregunta, sus respuestas correctas y explicaciones. Actualiza la cantidad de preguntas, el puntaje total y la escala de desempeño.'
verificar(solicitudDeAnexo(M14, 10)?.cantidad === 5 && solicitudDeAnexo('Agrega 3 preguntas y actualiza el número de preguntas', 10)?.cantidad === 3,
  '12b. «Actualiza la cantidad de preguntas, el puntaje total y la escala» es parte del anexo (pedido inequívoco de 5)')
const seccion14 = '📊 PUNTAJE\nCada reactivo correcto vale 1 punto.\nPuntaje total: 15 puntos.\n\n📈 ESCALA DE DESEMPEÑO\n14 - 15 puntos: Excelente — Domina el concepto.\n11 - 13 puntos: Bueno — Comprende con pequeñas áreas de oportunidad.\n8 - 10 puntos: En proceso — Identifica algunos casos.\n0 - 7 puntos: Requiere apoyo — Retomar con material concreto.'
const f14 = `@@REACTIVOS_NUEVOS@@\nPARTE C — COMPRENSIÓN CONCEPTUAL\n\n${nuevos13}\n@@PUNTAJE@@\n${seccion14}\n`
const anexo14 = (base: string) => {
  const plan = diagnosticoDeAnexo(base).plan
  if (!plan) return { motivo: diagnosticoDeAnexo(base).motivo, texto: null as string | null, plan, actualizadas: 0 }
  const a = ensamblarAnexo(base, plan, separarAnexo(f14, plan)!)
  const u = actualizarReferenciasDelAnexo(a, plan, reactivosDe(a).length)
  return 'motivo' in u ? { motivo: u.motivo, texto: null, plan, actualizadas: 0 } : { motivo: validarAnexo(base, u.texto, plan, 5), texto: u.texto, plan, actualizadas: u.actualizadas }
}
const x14 = anexo14(R14)
const t14 = x14.texto!
const encabezado = (t: string) => t.slice(0, t.indexOf('PARTE A'))
verificar(x14.motivo === null && x14.actualizadas === 2 && t14.includes('El examen consta de 15 preguntas de opción múltiple. Cada pregunta vale 1 punto. Puntaje total: 15 puntos.')
  && encabezado(t14) === encabezado(R14).replace('consta de 10 preguntas', 'consta de 15 preguntas').replace('Puntaje total: 10 puntos', 'Puntaje total: 15 puntos'),
  '12c. Anexo 10 → 15: cantidad y total de las instrucciones actualizados por el servidor; el resto del encabezado, byte a byte')
const r14 = reactivosDe(t14)
verificar(reactivosConservados(R14, t14) && contenidoConservado(R14, t14) && r14.length === 15 && r14.map((r) => r.numero).join() === Array.from({ length: 15 }, (_, i) => i + 1).join()
  && t14.slice(R14.indexOf('PARTE A'), R14.indexOf('📊')).trim() === R14.slice(R14.indexOf('PARTE A'), R14.indexOf('📊')).trim() && t14.includes('9. ¿Cuál de las siguientes pares'),
  '12d. Los diez originales idénticos (numeración, orden, enunciados, opciones, claves y explicaciones; R9 tal cual), los nuevos en 11–15')
verificar(!(puntajeDelAnexo(R14, t14, x14.plan!)?.problemas.length) && !residualesDe(t14).length && coherenciaDelMaterial(t14, 15).incoherencias.length === 0,
  '12e. Puntaje, escala e instrucciones coherentes con 15; sin residuales')
// Variantes de redacción (sintéticas sobre R14)
const INSTR = 'El examen consta de 10 preguntas de opción múltiple.'
const variante = (nueva: string) => R14.replace(INSTR, nueva)
const conForma = (nueva: string, esperada: string) => { const x = anexo14(variante(nueva)); return x.motivo === null && !!x.texto?.includes(esperada) }
verificar(conForma('El examen consta de diez preguntas de opción múltiple.', 'El examen consta de quince preguntas de opción múltiple.')
  && conForma('Diez preguntas de opción múltiple.', 'Quince preguntas de opción múltiple.')
  && conForma('EXAMEN DE DIEZ REACTIVOS.', 'EXAMEN DE QUINCE REACTIVOS.')
  && conForma('Responde los 10 ejercicios.', 'Responde los 15 ejercicios.')
  && conForma('Contesta los diez ítems.', 'Contesta los quince ítems.'),
  '12f. Cifra o palabra (y sus mayúsculas) se conservan: 10 → 15, diez → quince, Diez → Quince, DIEZ → QUINCE; preguntas, reactivos, ejercicios e ítems')
verificar(conForma('Número de preguntas: 10.', 'Número de preguntas: 15.') && conForma('Total de reactivos: 10.', 'Total de reactivos: 15.') && conForma('Total: 10 preguntas.', 'Total: 15 preguntas.')
  && conForma('Datos del examen\nReactivos: 10', 'Reactivos: 15') && lecturaPuntaje('Total: 10 preguntas').total === null,
  '12g. Etiquetas («Número de preguntas: 10», «Total de reactivos: 10», «Reactivos: 10») y «Total: 10 preguntas» son cantidades (no un total de puntos)')
const repetidas = anexo14(R14.replace('📝 EXAMEN', '📝 EXAMEN DE 10 PREGUNTAS').replace('Puntaje total: 10 puntos.', 'Puntaje total: 10 puntos (sobre 10 puntos).'))
verificar(repetidas.motivo === null && repetidas.actualizadas === 4 && !!repetidas.texto?.startsWith('📝 EXAMEN DE 15 PREGUNTAS') && !!repetidas.texto?.includes('Puntaje total: 15 puntos (sobre 15 puntos).'),
  '12h. Referencias repetidas (título e instrucciones; dos totales): todas se actualizan, cada una en su lugar')
const motivo14 = (nueva: string) => diagnosticoDeAnexo(variante(nueva)).motivo
verificar(motivo14('Consta de 10 preguntas: cinco de comprensión conceptual y cinco de cálculo.') === 'cantidad_parcial'
  && motivo14('Responde 8 de las 10 preguntas.') === 'cantidad_parcial'
  && motivo14('Incluye 5 preguntas de comprensión y 5 de cálculo.') === 'cantidad_parcial'
  && motivo14('El examen consta de 12 preguntas.') === 'cantidad_contradictoria'
  && motivo14('Las preguntas 1 a 10 son de opción múltiple.') === 'cantidad_rango'
  && motivo14('Por ejemplo, 10 ejercicios de práctica.') === 'cantidad_ejemplo',
  '12i. Parciales, selección, contradictorias, rangos y ejemplos NO se reescriben: sin plan, con motivo explícito (la edición completa queda protegida, sección 13)')
const sinCantidad = (nueva: string) => { const r = referenciasEstructurales(variante(nueva)); return !!r && !r.cantidades.length && !r.dudosas.length && diagnosticoDeAnexo(variante(nueva)).motivo === null }
verificar(sinCantidad('Cada pregunta tiene cuatro opciones.') && sinCantidad('Cada pregunta tiene 4 incisos.') && sinCantidad('Tiempo: 60 minutos.') && sinCantidad('Fecha: 10 de diciembre.')
  && sinCantidad('Material para 3° y 4° grado.') && sinCantidad('Elige la opción correcta.'),
  '12j. Opciones por pregunta, incisos, tiempo, fechas y grado no son cantidades de reactivos (no se tocan ni bloquean)')
const intactas = anexo14(variante('Cada pregunta tiene cuatro opciones. Tiempo: 60 minutos.'))
verificar(intactas.motivo === null && !!intactas.texto?.includes('Cada pregunta tiene cuatro opciones. Tiempo: 60 minutos.'), '12k. Esas cifras ajenas quedan intactas en el documento ampliado')
const P = F('problemas-perimetro.txt')
const pp5 = diagnosticoDeAnexo(P).plan!
verificar(!!pp5 && pp5.referencias.length === 1 && P.slice(pp5.referencias[0].inicio, pp5.referencias[0].fin) === 'cinco'
  && (() => { const u = actualizarReferenciasDelAnexo(P, { ...pp5 }, 10); return !('motivo' in u) && u.texto.startsWith('Aquí van diez problemas de perímetro') })(),
  '12l. Real: «Aquí van cinco problemas…» se registra y pasa a «diez» con 5 nuevos')
verificar((() => { const b = variante('Consta de diez preguntas.'); const u = actualizarReferenciasDelAnexo(b, diagnosticoDeAnexo(b).plan!, 23); return !('motivo' in u) && u.texto.includes('Consta de 23 preguntas.') })(),
  '12m. Sin forma escrita conocida (más de 20) la palabra pasa a cifra: «diez» → «23»')
// 13. Protección de conservación en la edición completa (alternativa al anexo)
verificar(conservacionSolicitada(M14) && conservacionSolicitada('Agrega 3 ejercicios sin cambiar las preguntas anteriores') && conservacionSolicitada('Mantén las preguntas originales tal cual y añade dos más')
  && !conservacionSolicitada('Agrega cinco preguntas más') && !conservacionSolicitada('Cambia la pregunta 3 y conserva intacto lo demás') && !conservacionSolicitada('Mejora las explicaciones y conserva las preguntas intactas'),
  '13a. Conservación explícita sin pedir modificar lo existente: aplica; si el pedido también modifica algo (cambia, mejora), no se restaura nada')
const T14b = F('r14-t2-edicion-completa-r9-alterado.txt')
const rest = restaurarConservados(R14, T14b)
verificar(!!rest && rest.restaurados.join() === '9' && rest.texto === T14b.replace('¿Cuál de los siguientes pares', '¿Cuál de las siguientes pares') && reactivosConservados(R14, rest.texto)
  && contenidoConservado(R14, rest.texto, { nivel: 'primaria', grado: 4, fase: 4 } as never),
  '13b. Real R14: la edición completa cambió R9 en silencio → se restaura solo R9 desde el documento canónico; nuevos 11–15, cantidad, total y escala de la edición se conservan; las fuentes vuelven a ser heredables')
verificar(restaurarConservados(R14, rest!.texto)?.restaurados.length === 0 && restaurarConservados(R14, rest!.texto)?.texto === rest!.texto, '13c. Ya conservado: nada que restaurar, texto idéntico')
verificar(restaurarConservados(F('r13-t1-examen-total-en-instrucciones-4.txt'), F('r13-t2-edicion-completa-renumerada.txt')) === null,
  '13d. Real R13: la edición completa insertó reactivos y renumeró los originales → sin correspondencia demostrable: null (se conserva el documento vigente)')
const zonas9 = zonasDeReactivos(T14b).filter((z) => z.numero === 9)[0]
const reescrito = T14b.slice(0, zonas9.inicio) + '9. ¿Qué número multiplicado por 7 da 63?\n\na) 6\nb) 8\nc) 9\nd) 7\n\nRespuesta correcta: c\nExplicación: 7 × 9 = 63.\n\n' + T14b.slice(zonas9.fin).trimStart()
verificar(restaurarConservados(R14, reescrito) === null, '13e. Un reactivo anterior sustituido por otro distinto (sin parecido demostrable) → null, nunca se "restaura" sobre contenido ajeno')
const sinR10 = T14b.replace(/10\. Para obtener[\s\S]*?es 8\/16\.\n\n/, '')
verificar(restaurarConservados(R14, sinR10) === null, '13f. Falta un reactivo anterior (numeración desplazada) → null')
// Claves agrupadas (R11): cambio silencioso en un enunciado y en una explicación de la sección de claves.
const R11b = F('r11-t1-examen-fracciones-claves-subtitulos-4.txt')
const z11 = zonasDeReactivos(R11b)
const k3 = z11.filter((z) => z.numero === 3)
const tocar = (t: string, z: { inicio: number; fin: number }, de: RegExp, a: string) => t.slice(0, z.inicio) + t.slice(z.inicio, z.fin).replace(de, a) + t.slice(z.fin)
const alterado11 = tocar(tocar(R11b, k3[k3.length - 1], /\b(\w{5,})\b/, '$1s'), k3[0], /\?/, ' ?')
const rest11 = restaurarConservados(R11b, alterado11)
verificar(k3.length === 2 && alterado11 !== R11b && !!rest11 && rest11.restaurados.join() === '3' && rest11.texto === R11b,
  '13g. Claves agrupadas: el enunciado y la explicación (en la sección de claves) del reactivo 3 se restauran juntos; resultado idéntico al original')

// 14. Totales en lenguaje natural (lector canónico: marca + puente cerrado + unidad)
const TOT = 'Puntaje total: 10 puntos.'
const conTotal = (frase: string) => R14.replace(TOT, frase)
const totalLeido = (frase: string) => { const r = referenciasEstructurales(conTotal(frase)); return r ? r.totales.map((x) => x.valor).join() : 'null' }
const totalActualizado = (frase: string, esperada: string) => { const x = anexo14(conTotal(frase)); return x.motivo === null && x.actualizadas === 2 && !!x.texto?.includes(esperada) }
verificar(totalActualizado('El puntaje total es de 10 puntos.', 'El puntaje total es de 15 puntos.') && totalActualizado('El examen tiene un valor total de 10 puntos.', 'El examen tiene un valor total de 15 puntos.')
  && totalActualizado('La puntuación máxima es de 10 puntos.', 'La puntuación máxima es de 15 puntos.') && totalActualizado('Se califica sobre 10 puntos.', 'Se califica sobre 15 puntos.')
  && totalActualizado('En total se pueden obtener 10 puntos.', 'En total se pueden obtener 15 puntos.') && totalActualizado('Puedes obtener 10 puntos en total.', 'Puedes obtener 15 puntos en total.')
  && totalActualizado('Se evalúa sobre un total de 10 puntos.', 'Se evalúa sobre un total de 15 puntos.') && totalActualizado('La calificación máxima posible es de 10 puntos.', 'La calificación máxima posible es de 15 puntos.'),
  '14a. Totales naturales («es de», «valor total de», «puntuación máxima», «se califica sobre», «en total se pueden obtener», «puntos en total»…) se reconocen y el servidor los actualiza a 15 con la misma redacción')
verificar(totalLeido('Hay un total de 10 preguntas y cada una vale 1 punto.') === '' && (() => { const x = anexo14(conTotal('Hay un total de 10 preguntas y cada una vale 1 punto.')); return x.motivo === null && !!x.texto?.includes('Hay un total de 15 preguntas y cada una vale 1 punto.') })()
  && totalLeido('En total, la Parte A suma 5 puntos.') === '' && totalLeido('Total de alumnos: 30.') === '' && totalLeido('El total depende de la Parte A, que vale 5 puntos.') === '',
  '14b. Una cifra que solo comparte la oración con «total» no es el total: «un total de 10 preguntas» es la cantidad (y se actualiza como tal), «cada una vale 1 punto» es el valor; «En total, la Parte A suma 5 puntos» y «Total de alumnos: 30» no son totales')
const motivoTotal = (frase: string) => diagnosticoDeAnexo(conTotal(frase)).motivo
verificar(motivoTotal('Puntaje total: 10 puntos. Las respuestas incorrectas restan 0.5 puntos.') === 'puntaje_condicionado' && motivoTotal('Puntaje total: 10 puntos, más 2 puntos extra por limpieza.') === 'puntaje_condicionado'
  && motivoTotal('La Parte A tiene una ponderación del 60% del puntaje.') === 'puntaje_condicionado' && motivoTotal('Las respuestas en blanco tienen calificación negativa.') === 'puntaje_condicionado'
  && motivoTotal('El puntaje total es de 12 puntos.') === 'total_contradictorio' && motivoTotal('El total es de 10 puntos y el máximo es de 12 puntos.') === 'total_contradictorio'
  && motivoTotal('En total, la Parte A suma 5 puntos.') === 'puntos_no_reconocidos' && motivoTotal('Las preguntas difíciles valen 2 puntos.') === 'puntos_no_reconocidos',
  '14c. Penalizaciones, bonos, ponderaciones, totales contradictorios y cifras de puntos sin función reconocida → sin plan, con motivo explícito')
verificar(lecturaPuntaje('El puntaje total es de 15 puntos.').total === 15 && lecturaPuntaje('Cada una vale 2 puntos.').valor === 2 && lecturaPuntaje('Las preguntas valen 2 puntos cada una.').valor === 2 && lecturaPuntaje('Total: 10 preguntas.').total === null,
  '14d. La sección de puntaje usa el mismo lector (total natural y valor «cada una vale», «valen N puntos cada una»)')
// 15. Claves: regla común de letra + separador
const reactivoSuma = (clave: string) => `1. ¿Cuánto es 1/2 + 1/4?\n\na) 2/6\nb) 3/4\nc) 2/4\nd) 1/8\n\nRespuesta correcta: ${clave}\nExplicación: Se convierte 1/2 en 2/4 y se suman los cuartos.`
const FORMATOS = ['b — 3/4', 'b – 3/4', 'b - 3/4', 'b) 3/4', 'b. 3/4', 'b: 3/4', '(b) 3/4']
verificar(FORMATOS.every((f) => { const r = reactivosDe(reactivoSuma(f))[0]; return r.claves.length === 1 && r.claves[0].letra === 'b' && r.claves[0].valor === '3/4' && !auditarReactivos(reactivoSuma(f)).problemas.length }),
  '15a. «b — 3/4», «b – 3/4», «b - 3/4», «b) 3/4», «b. 3/4», «b: 3/4», «(b) 3/4»: letra b y valor 3/4; clave correcta, sin problemas')
verificar(FORMATOS.every((f) => auditarReactivos(reactivoSuma(f.replace('b', 'c').replace('3/4', '2/4'))).problemas.some((x) => x.numero === 1 && x.problema === 'clave_incorrecta')),
  '15b. La misma clave deliberadamente incorrecta («c — 2/4» en cada formato) se detecta en un reactivo calculable')
const R15 = F('r15-t1-examen-claves-agrupadas-total-en-frase-4.txt')
const R15mal = R15.replace('7. Respuesta correcta: c — 12/16', '7. Respuesta correcta: b — 9/16')
const c15 = corregirMaterial(R15mal, {})
verificar(estructuraDe(R15).reactivos.map((r) => r.claves.map((c) => c.letra).join('')).join('') === 'cccbbccbcb' && auditarReactivos(R15mal).problemas.some((x) => x.numero === 7 && x.problema === 'clave_incorrecta') && !auditarReactivos(R15).problemas.length
  && c15.cambio && c15.texto === R15 && !auditarReactivos(c15.texto).problemas.length
  && corregirMaterial(R15mal.replace('7. Respuesta correcta: b — 9/16', '7. Respuesta correcta: (b) 9/16'), {}).texto.includes('7. Respuesta correcta: (c) 12/16'),
  '15c. Real R15 (claves agrupadas «c — 12/16»): las diez claves con letra; una clave incorrecta en ese formato se detecta y V3-A la corrige CONSERVANDO su formato (prefijo y separador): el resultado es el original exacto')
verificar(reactivosDe(reactivoSuma('b').replace('Explicación: Se convierte', 'Explicación: a - b no aplica aquí; se convierte')).every((r) => r.claves.length === 1 && r.claves[0].letra === 'b')
  && reactivosDe('1. ¿Qué es la mitad de 8?\n\na) 2\nb) 4\nc) 6\nd) 8\n\nRespuesta correcta: a la mitad le corresponde 4').every((r) => r.claves[0].letra === null),
  '15d. Letras dentro de explicaciones o palabras («a la mitad…») no son claves: sin separador no hay letra')
// 16. Real R15: anexo AGRUPADO con cantidad y total en frase natural
const T15b = F('r15-t2-ampliado-claves-agrupadas.txt')
const p15 = diagnosticoDeAnexo(R15).plan!
verificar(!!p15 && p15.modo === 'agrupada' && p15.referencias.map((r) => `${r.tipo}:${R15.slice(r.inicio, r.fin)}`).join() === 'cantidad:10,total:10' && p15.claves?.titulo === '✅ CLAVE DE RESPUESTAS Y EXPLICACIONES',
  '16a. Real R15: «consta de 10 preguntas … con cuatro opciones cada una» (cantidad; las opciones no cuentan) y «El puntaje total es de 10 puntos» (total) registrados; modo agrupado')
const f15 = fragmento(R15, T15b, { conTitulo: true })
const a15 = ensamblarAnexo(R15, p15, separarAnexo(f15, p15)!)
const u15r = actualizarReferenciasDelAnexo(a15, p15, reactivosDe(a15).length)
if ('motivo' in u15r) throw new Error(u15r.motivo)
const u15 = u15r
verificar(u15.actualizadas === 2 && u15.texto === T15b && validarAnexo(R15, u15.texto, p15, 5) === null && reactivosConservados(R15, u15.texto),
  '16b. El anexo agrupado reproduce BYTE A BYTE la ampliación real (reactivos 11–15 en la PARTE 3, claves 11–15 al final, cantidad y total a 15, escala 0–15); los diez originales intactos')
verificar(!(puntajeDelAnexo(R15, u15.texto, p15)?.problemas.length) && !residualesDe(u15.texto).length && contenidoConservado(R15, u15.texto, { nivel: 'primaria', grado: 4, fase: 4 } as never),
  '16c. Puntaje y escala coherentes, sin residuales; contenido conservado (fuentes heredables)')
console.info('')

// ---------- Formato del anexo: causa exacta y normalización inequívoca (ronda 20) ----------
{
  const T1P = readFileSync('scripts/fixtures/ediciones/r20-t1-estados-agua-puntaje-flotante.txt', 'utf8').replace('Cada pregunta vale 1.6 puntos.\nTotal: 9,600000000000001 puntos (6 reactivos correctos = 10 puntos).', 'Cada pregunta vale 1 punto.\nTotal: 6 puntos.')
  const plan = diagnosticoDeAnexo(T1P).plan!
  const R7 = '7. ¿En qué año inició la Independencia de México?\n\na) 1810\nb) 1821\nc) 1857\nd) 1910'
  const P7 = '📊 PUNTAJE\nCada pregunta vale 1 punto.\nTotal: 7 puntos.'
  const causas = [
    ['sin_separadores', `${R7}\n\n${P7}`], ['orden', `@@PUNTAJE@@\n${P7}\n@@REACTIVOS_NUEVOS@@\n${R7}\n@@CLAVES_NUEVAS@@\nPregunta 7 — Respuesta correcta: a) 1810`],
    ['separador_repetido', `@@REACTIVOS_NUEVOS@@\n${R7}\n@@REACTIVOS_NUEVOS@@\n${R7}`], ['sin_reactivos', '@@REACTIVOS_NUEVOS@@\n\n@@CLAVES_NUEVAS@@\nx'],
    ['sin_claves', `@@REACTIVOS_NUEVOS@@\n${R7}\n@@PUNTAJE@@\n${P7}`],
  ] as const
  verificar(plan.modo === 'agrupada' && causas.every(([c, g]) => causaFormatoAnexo(g, plan) === c && separarAnexo(g, plan) === null) && causaFormatoAnexo(`@@REACTIVOS_NUEVOS@@\n${R7}\n@@CLAVES_NUEVAS@@\nPregunta 7 — Respuesta correcta: a) 1810\n@@PUNTAJE@@\n${P7}`, plan) === null,
    '20a. Causa exacta del formato del anexo (sin separadores, orden, separador repetido, sin reactivos, sin claves), sin contenido')
  const intercalado = `@@REACTIVOS_NUEVOS@@\n${R7}\n\nRespuesta correcta: a) 1810\nEl movimiento de Independencia inició en 1810 con el Grito de Dolores.\n@@PUNTAJE@@\n${P7}`
  const norm = normalizarAnexo(intercalado, plan, T1P)
  const ensamblado = norm ? ensamblarAnexo(T1P, plan, norm) : ''
  verificar(!!norm && norm.claves === 'Pregunta 7 — Respuesta correcta: a) 1810\nEl movimiento de Independencia inició en 1810 con el Grito de Dolores.' && norm.reactivos === R7 && norm.puntaje === P7
    && validarAnexo(T1P, ensamblado, plan, 1) === null && ensamblado.startsWith(T1P.slice(0, plan.insercionReactivos)),
    '20b. Clave intercalada cuando el documento las agrupa: se traslada sin ambigüedad con el formato real de sus claves («Pregunta 7 — Respuesta correcta: a) 1810»); el ensamblado pasa todas las validaciones del anexo')
  const ambiguos = [
    `@@REACTIVOS_NUEVOS@@\n${R7}\n@@PUNTAJE@@\n${P7}`,
    `@@REACTIVOS_NUEVOS@@\n${R7}\n\nRespuesta correcta: e) 1999\n@@PUNTAJE@@\n${P7}`,
    `@@REACTIVOS_NUEVOS@@\n${R7}\n\nRespuesta correcta: a) 1810\nRespuesta correcta: b) 1821\n@@PUNTAJE@@\n${P7}`,
    `@@REACTIVOS_NUEVOS@@\n${R7.replace('7.', '8.')}\n\nRespuesta correcta: a) 1810\n@@PUNTAJE@@\n${P7}`,
  ]
  verificar(ambiguos.every((g) => normalizarAnexo(g, plan, T1P) === null),
    '20c. Sin interpretación segura (sin respuesta, letra inexistente, dos respuestas, numeración incorrecta): no se normaliza y el documento se conserva')
}
if (fallos) { console.info(`${fallos} prueba(s) fallaron.`); process.exit(1) }
console.info('Todas las pruebas pasaron.')
})()
