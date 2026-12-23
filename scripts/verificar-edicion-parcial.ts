// scripts/verificar-edicion-parcial.ts
//
// Motor de edición parcial por parches, fase 1 (lib/chat/edicionParcial.ts y
// lib/chat/parches.ts): mapa estructural, plan, parches, validación de
// rangos, invariante de conservación y operaciones deterministas, con
// ALCANCES SIMULADOS (mismo contrato que dará Nivel0 en la fase 2). Sin red
// ni costo:
//   npx tsx scripts/verificar-edicion-parcial.ts

import { readdirSync, readFileSync } from 'node:fs'
import { aplicarEdicion, lineaEdicion, mapaDelDocumento, planificarEdicion, type AlcanceEdicion, type DecisionEdicion, type PlanEdicion } from '../lib/chat/edicionParcial'
import { aplicarParches, conservaFuera, huellaDe, validarParches } from '../lib/chat/parches'
import { auditarReactivos, estructuraDe, evaluarPuntaje, reactivosDe, referenciasEstructurales, seccionDePuntaje, zonasDeReactivos } from '../lib/verificacion/reactivos'

let fallos = 0
const verificar = (ok: boolean, nombre: string) => { console.info(`${ok ? '✓' : '✗'} ${nombre}`); if (!ok) fallos++ }
const D = 'scripts/fixtures/materiales-reales/'
const F = (n: string) => readFileSync(D + n, 'utf8')
const R14 = F('r14-t1-examen-cantidad-en-instrucciones-4.txt')
const R15 = F('r15-t1-examen-claves-agrupadas-total-en-frase-4.txt')
const plan = (d: DecisionEdicion): PlanEdicion | null => (d.via === 'parches' ? d.plan : null)
const editar = (texto: string, alcance: AlcanceEdicion) => { const d = planificarEdicion(texto, alcance); const p = plan(d); return { d, p, r: p ? aplicarEdicion(texto, p) : null } }
const textoDe = (r: ReturnType<typeof aplicarEdicion> | null) => (r && 'texto' in r ? r.texto : null)
const motivo = (d: DecisionEdicion) => ('motivo' in d ? d.motivo : d.via)
// Zona de un reactivo sin su número de cabecera (comparación de contenido).
const zonaSinNumero = (t: string, k: number) => zonasDeReactivos(t).filter((z) => z.numero === k).map((z) => t.slice(z.inicio, z.fin).trimEnd().replace(/^(\s*\D{0,12}?)\d{1,2}/, '$1#')).join('\n')

// 1. Mapa estructural
const materiales = readdirSync(D).sort()
const mapas = materiales.map((f) => ({ f, t: F(f), m: mapaDelDocumento(F(f)) }))
verificar(mapas.length === 45 && mapas.every(({ t, m }) => m.reactivos === estructuraDe(t).reactivos.length && m.unidades.every((u) => u.inicio >= 0 && u.fin <= t.length && u.inicio < u.fin) && new Set(m.unidades.map((u) => u.id)).size === m.unidades.length),
  '1a. 45 materiales reales: identificadores únicos, rangos dentro del snapshot y los mismos reactivos que el lector estructural')
verificar(mapas.every(({ m }) => { const s = m.unidades.filter((u) => u.tipo === 'seccion'); return s.every((a, i) => i === 0 || a.inicio >= s[i - 1].fin) && m.unidades.filter((u) => u.tipo === 'reactivo').every((r) => r.padre && s.some((x) => x.id === r.padre && x.rol === 'reactivos')) }),
  '1b. Secciones en orden y sin traslapes; cada reactivo pertenece a una sección de reactivos')
verificar(mapas.every(({ m }) => m.unidades.filter((u) => u.tipo === 'parrafo').every((p) => { const s = m.unidades.find((x) => x.id === p.padre)!; return p.inicio >= s.inicio && p.fin <= s.fin }))
  && mapas.every(({ t, m }) => JSON.stringify(mapaDelDocumento(t)) === JSON.stringify(m)),
  '1c. Párrafos dentro de su sección; el mapa es determinista (mismo snapshot → mismo mapa)')
const m14 = mapaDelDocumento(R14)
const rot = (id: string) => m14.unidades.find((u) => u.id === id)?.rotulo
verificar(rot('S2') === '🎯 PROPÓSITO' && rot('S3') === '📋 INSTRUCCIONES' && m14.unidades.find((u) => u.id === 'S5')?.rol === 'reactivos' && m14.unidades.find((u) => u.id === 'S7')?.rol === 'puntaje' && m14.modoClaves === 'intercalada'
  && mapaDelDocumento(R15).modoClaves === 'agrupada' && mapaDelDocumento(R15).unidades.find((u) => u.id === 'R7')!.zonas!.length === 2,
  '1d. R14: propósito, instrucciones, partes, puntaje y escala identificados; R15 agrupado: cada reactivo con su zona y la de su clave')

// 2. Primitivas de parches
const base = 'abcdefghij'
verificar(validarParches(base, [{ inicio: 2, fin: 5, texto: 'X' }, { inicio: 4, fin: 6, texto: 'Y' }]) === 'traslape' && validarParches(base, [{ inicio: 3, fin: 3, texto: 'X' }, { inicio: 3, fin: 3, texto: 'Y' }]) === 'insercion_ambigua'
  && validarParches(base, [{ inicio: 8, fin: 12, texto: '' }]) === 'rango_invalido' && validarParches(base, [{ inicio: 1.5, fin: 2, texto: '' }]) === 'rango_invalido' && validarParches(base, [{ inicio: 2, fin: 4, texto: 'X' }, { inicio: 4, fin: 4, texto: 'Y' }]) === null,
  '2a. Rangos validados: traslapes, inserciones ambiguas, fuera del documento y no enteros se rechazan; adyacentes se aceptan')
verificar(aplicarParches(base, [{ inicio: 0, fin: 1, texto: 'A' }, { inicio: 9, fin: 10, texto: 'J' }, { inicio: 5, fin: 5, texto: '-' }]) === 'AbcdeJ'.slice(0, 5) + '-fghiJ'
  && conservaFuera(base, 'abcXYZghij', [{ inicio: 3, fin: 6 }]) && !conservaFuera(base, 'abcXYZghiK', [{ inicio: 3, fin: 6 }]) && !conservaFuera(base, 'abXYZfghij', [{ inicio: 3, fin: 6 }]) && huellaDe(base) !== huellaDe('abcdefghiJ'),
  '2b. Aplicación de mayor a menor; el invariante detecta cualquier cambio fuera de los rangos autorizados; la huella distingue snapshots')

// 3. Decisión: global, parcial, ambigua, inexistente
verificar(planificarEdicion(R14, { cambios: [{ operacion: 'reformular', objetivo: ['documento'] }] }).via === 'completa'
  && JSON.stringify(planificarEdicion(R14, { cambios: [{ operacion: 'agregar', objetivo: ['documento'], cantidad: 5 }] })) === JSON.stringify({ via: 'anexo', cantidad: 5 }),
  '3a. Solicitud explícitamente global → edición completa existente; agregar al documento → anexo existente')
const amb = (a: AlcanceEdicion) => { const d = planificarEdicion(R14, a); return d.via === 'aclaracion' ? `${d.motivo}:${d.objetivos.join(',')}` : d.via }
verificar(amb({ cambios: [] }) === 'sin_objetivo:' && amb({ cambios: [{ operacion: 'sustituir', objetivo: ['R17'] }] }) === 'objetivo_inexistente:R17'
  && amb({ cambios: [{ operacion: 'sustituir', objetivo: ['R3', 'documento'] }] }) === 'alcance_mixto:documento'
  && amb({ cambios: [{ operacion: 'sustituir', objetivo: ['R7'] }, { operacion: 'corregir', objetivo: ['R7.clave'] }] }).startsWith('objetivos_superpuestos')
  && amb({ cambios: [{ operacion: 'eliminar', objetivo: ['S5'] }, { operacion: 'sustituir', objetivo: ['R3'] }] }).startsWith('objetivos_superpuestos')
  && amb({ cambios: [{ operacion: 'reformular', objetivo: ['S3'], aspecto: 'clave' }] }) === 'aspecto_no_aplicable:S3'
  && amb({ cambios: [{ operacion: 'mover', objetivo: ['R7'] }] }) === 'destino_no_indicado:R7' && amb({ cambios: [{ operacion: 'mover', objetivo: ['R7'], destino: { antesDe: 'S3' } }] }).startsWith('destino_no_aplicable')
  && amb({ cambios: [{ operacion: 'agregar', objetivo: ['documento'] }] }) === 'cantidad_no_indicada:documento',
  '3b. Parcial ambigua o inexistente → ACLARACIÓN (nunca edición completa): sin objetivo, «pregunta 17», alcance mixto, objetivos superpuestos, aspecto o destino no aplicables, cantidad no indicada')
const gen = editar(R14, { cambios: [{ operacion: 'sustituir', objetivo: ['R7'] }, { operacion: 'reformular', objetivo: ['S3'] }] })
verificar(!!gen.p && gen.p.generar.map((g) => `${g.unidad}:${g.operacion}`).join() === 'R7:sustituir,S3:reformular' && !gen.p.parches.length && !!gen.r && 'motivo' in gen.r && gen.r.motivo === 'requiere_generacion',
  '3c. Cambios que requieren redacción → zonas por generar (fase 2) con su rango exacto; nunca se aplican ni caen a edición completa')
const p14 = plan(planificarEdicion(R14, { cambios: [{ operacion: 'eliminar', objetivo: ['S2'] }] }))!
verificar(motivo(planificarEdicion(R14, { cambios: [{ operacion: 'eliminar', objetivo: ['S2'] }] }, 'otra-huella')) === 'snapshot' && 'motivo' in aplicarEdicion(R14 + ' ', p14) && (aplicarEdicion(R14 + ' ', p14) as { motivo: string }).motivo === 'snapshot',
  '3d. Un plan solo se calcula y se aplica sobre el MISMO snapshot (huella)')

// 4. Eliminar (determinista con dependencias comprobables)
const CUEST = F('r6-t2-cuestionario-sin-claves-4.txt')
const e1 = editar(CUEST, { cambios: [{ operacion: 'eliminar', objetivo: ['R4'] }] })
const t1 = textoDe(e1.r)!
verificar(!!t1 && reactivosDe(t1).length === 9 && reactivosDe(t1).every((r, i) => r.numero === i + 1) && [1, 2, 3].every((k) => zonaSinNumero(t1, k) === zonaSinNumero(CUEST, k)) && [5, 6, 7, 8, 9, 10].every((k) => zonaSinNumero(t1, k - 1) === zonaSinNumero(CUEST, k))
  && t1.slice(0, reactivosDe(CUEST)[0].inicio) === CUEST.slice(0, reactivosDe(CUEST)[0].inicio) && e1.p!.dependencias.join() === 'renumeracion',
  '4a. Cuestionario sin claves: eliminar R4 → 9 reactivos renumerados; los demás idénticos salvo su número; encabezado intacto')
const CI = F('r4-t2-cuestionario-multiplicacion-6.txt')
const e2 = editar(CI, { cambios: [{ operacion: 'eliminar', objetivo: ['R2'] }] })
const t2 = textoDe(e2.r)!
verificar(!!t2 && reactivosDe(t2).length === 5 && [3, 4, 5, 6].every((k) => zonaSinNumero(t2, k - 1) === zonaSinNumero(CI, k))
  && JSON.stringify(auditarReactivos(t2).problemas) === JSON.stringify(auditarReactivos(CI).problemas.map((x) => ({ ...x, numero: x.numero - 1 }))) && 'residuales' in e2.r! && e2.r.residuales.some((x) => x.reactivo === 5),
  '4b. Intercalado: eliminar R2 → claves y explicaciones viajan con cada reactivo; el defecto preexistente de R6 sigue intacto (ahora R5) y queda como residual, no se corrige')
const AG = F('r7-t5-examen-estados-materia-6.txt')
const e3 = editar(AG, { cambios: [{ operacion: 'eliminar', objetivo: ['R3'] }] })
const t3 = textoDe(e3.r)!
const ag = estructuraDe(AG).reactivos, ag3 = t3 ? estructuraDe(t3).reactivos : []
verificar(!!t3 && ag3.length === 9 && ag3.every((r, i) => r.numero === i + 1 && r.claves.length === 1 && r.claves[0].seccion === 'clave') && ag3.slice(2).every((r, i) => r.claves[0].letra === ag[i + 3].claves[0].letra) && zonaSinNumero(t3, 3) === zonaSinNumero(AG, 4),
  '4c. Claves agrupadas: eliminar R3 quita su clave de la sección final y renumera reactivos y claves (cada clave sigue a su reactivo)')
const e4 = editar(R14, { cambios: [{ operacion: 'eliminar', objetivo: ['R4'] }] })
verificar(!!e4.p && e4.p.generar.map((g) => g.unidad).join() === 'S7+S8' && e4.p.dependencias.sort().join() === 'cantidad,escala,renumeracion,total' && 'motivo' in e4.r! && (e4.r as { motivo: string }).motivo === 'requiere_generacion'
  && e4.p.parches.filter((p) => p.unidad === 'referencias').map((p) => `${R14.slice(p.inicio, p.fin)}→${p.texto}`).join() === '10→9,10→9',
  '4d. R14: eliminar R4 actualiza cantidad y total (10 → 9) y renumera, pero la escala 0-4/5-6/7-8/9-10 no tiene transformación inequívoca a 9 → dependencia por generar (fase 2); no se aplica nada ni se inventan criterios')
// Escala con transformación proporcional exacta: 0-5 / 6-7 / 8-10 sobre 10 → sobre 5.
const ESC = R14.replace(/9 - 10 puntos: Excelente[\s\S]*$/, '0-5 puntos: Requiere apoyo — Se recomienda retomar el concepto.\n6-7 puntos: En proceso — Identifica algunos casos.\n8-10 puntos: Logrado — Domina el concepto.')
const e5 = editar(ESC, { cambios: [{ operacion: 'eliminar', objetivo: ['S5'] }] })
const t5 = textoDe(e5.r)!
verificar(!!t5 && reactivosDe(t5).length === 5 && !t5.includes('PARTE A') && t5.includes('PARTE B — CÁLCULO\n\n1. ¿Cuál es una fracción equivalente a 1/2') && t5.includes('consta de 5 preguntas') && t5.includes('Puntaje total: 5 puntos.') && (t5.match(/Puntaje total: 5 puntos\./g) ?? []).length === 2
  && t5.includes('0-2 puntos: Requiere apoyo — Se recomienda retomar el concepto.\n3-3 puntos: En proceso — Identifica algunos casos.\n4-5 puntos: Logrado — Domina el concepto.') && !evaluarPuntaje(seccionDePuntaje(t5)!.texto, 5).problemas.length
  && [6, 7, 8, 9, 10].every((k) => zonaSinNumero(t5, k - 5) === zonaSinNumero(ESC, k)),
  '4e. Eliminar la PARTE A completa: título y R1–R5 fuera; R6–R10 → R1–R5; cantidad y ambos totales a 5; escala con cortes proporcionales EXACTOS (criterios intactos); puntaje coherente')
const vig = (t: string, a: AlcanceEdicion) => motivo(planificarEdicion(t, a))
const ELIM4: AlcanceEdicion = { cambios: [{ operacion: 'eliminar', objetivo: ['R4'] }] }
verificar(vig(R14.replace('Se multiplica numerador y denominador de 3/4 por 4', 'Como en la pregunta 6, se multiplica numerador y denominador de 3/4 por 4'), ELIM4) === 'referencias_cruzadas'
  && vig(CUEST.replace(/\n1\. /, '\nResponde las preguntas 5 a 10 en tu cuaderno.\n\n1. '), ELIM4) === 'referencias_cruzadas'
  && vig(R14.replace('PARTE A — COMPRENSIÓN CONCEPTUAL', 'PARTE A — COMPRENSIÓN CONCEPTUAL (5 PREGUNTAS)'), ELIM4) === 'cantidad_en_subtitulo'
  && vig(R14.replace('PARTE A — COMPRENSIÓN CONCEPTUAL', 'PARTE A — COMPRENSIÓN CONCEPTUAL (5 preguntas)'), ELIM4) === 'cantidad_contradictoria'
  && vig(R14.replace('Cada reactivo correcto vale 1 punto.', 'Cada reactivo correcto vale 1 punto.\nParte A (preguntas 1 a 5): 5 puntos'), { cambios: [{ operacion: 'eliminar', objetivo: ['R7'] }] }) === 'puntaje_condicionado'
  && vig(R14.replace('Cada reactivo correcto vale 1 punto.', 'Cada reactivo correcto vale 1 punto.\nParte A (preguntas 1 a 5): 5 puntos'), { cambios: [{ operacion: 'eliminar', objetivo: ['R3'] }] }) === 'referencias_cruzadas'
  && vig(R14.replace('Cada pregunta vale 1 punto.', 'Cada pregunta vale 1 punto. Las respuestas incorrectas restan medio punto.'), ELIM4) === 'puntaje_condicionado'
  && vig(R14.replace('Puntaje total: 10 puntos.', 'Puntaje total: 12 puntos.'), ELIM4) === 'total_contradictorio',
  '4f. Referencias cruzadas («como en la pregunta 6», «preguntas 5 a 10», una ponderación «preguntas 1 a 5» que incluye al eliminado), cantidades en subtítulos, ponderaciones, penalizaciones o totales contradictorios → documento vigente intacto')
verificar(vig(R14, { cambios: [{ operacion: 'eliminar', objetivo: ['R1', 'R2', 'R3', 'R4', 'R5'] }] }) === 'seccion_vacia' && vig(CUEST, { cambios: [{ operacion: 'eliminar', objetivo: Array.from({ length: 10 }, (_, i) => `R${i + 1}`) }] }) === 'sin_reactivos'
  && vig(R15, { cambios: [{ operacion: 'eliminar', objetivo: ['R3.clave'] }] }) === 'dependencia_no_eliminable' && vig(R14, { cambios: [{ operacion: 'eliminar', objetivo: ['S7'] }] }) === 'dependencia_no_eliminable'
  && vig(F('rubrica-exposicion-oral.txt'), { cambios: [{ operacion: 'eliminar', objetivo: ['S3'] }] }) === 'rubrica_sin_dependencias',
  '4g. Una parte que quedaría vacía, eliminar todo, una clave suelta, el puntaje o un criterio de rúbrica → documento vigente (dependencia no comprobable)')

// 5. Mover y reordenar
const e6 = editar(R14, { cambios: [{ operacion: 'mover', objetivo: ['R9'], destino: { antesDe: 'R6' } }] })
const t6 = textoDe(e6.r)!
verificar(!!t6 && zonaSinNumero(t6, 6) === zonaSinNumero(R14, 9) && zonaSinNumero(t6, 7) === zonaSinNumero(R14, 6) && zonaSinNumero(t6, 9) === zonaSinNumero(R14, 8) && [1, 2, 3, 4, 5, 10].every((k) => zonaSinNumero(t6, k) === zonaSinNumero(R14, k))
  && t6.slice(0, R14.indexOf('6. ')) === R14.slice(0, R14.indexOf('6. ')) && t6.length === R14.length,
  '5a. Mover R9 antes de R6 (misma parte): orden 9,6,7,8 en las posiciones 6–9, renumerados; todo lo demás idéntico')
const e7 = editar(R15, { cambios: [{ operacion: 'mover', objetivo: ['R2'], destino: { despuesDe: 'R4' } }] })
const t7 = textoDe(e7.r)!
const k15 = estructuraDe(R15).reactivos.map((r) => r.claves[0].letra), k7 = t7 ? estructuraDe(t7).reactivos.map((r) => r.claves[0].letra) : []
verificar(!!t7 && k7.join('') === [k15[0], k15[2], k15[3], k15[1], ...k15.slice(4)].join('') && zonaSinNumero(t7, 4) === zonaSinNumero(R15, 2) && !auditarReactivos(t7).problemas.length,
  '5b. Claves agrupadas: mover R2 después de R4 reordena también sus claves al final (cada clave sigue a su reactivo)')
verificar(vig(R14, { cambios: [{ operacion: 'mover', objetivo: ['R7'], destino: { antesDe: 'R2' } }] }) === 'mover_entre_secciones'
  && vig(R14.replace('Se multiplica numerador y denominador de 3/4 por 4', 'Como en la pregunta 6, se multiplica numerador y denominador de 3/4 por 4'), { cambios: [{ operacion: 'mover', objetivo: ['R6'], destino: { despuesDe: 'R8' } }] }) === 'referencias_cruzadas',
  '5c. Mover entre partes (cambiaría su categoría) o con referencias cruzadas → documento vigente')

// 6. Corregir la clave de UN reactivo
const MAL = R15.replace('7. Respuesta correcta: c — 12/16', '7. Respuesta correcta: b — 9/16').replace('8. Respuesta correcta: b — 1/2', '8. Respuesta correcta: a — 1/4')
const e8 = editar(MAL, { cambios: [{ operacion: 'corregir', objetivo: ['R7.clave'] }] })
const t8 = textoDe(e8.r)!
verificar(!!t8 && t8 === MAL.replace('7. Respuesta correcta: b — 9/16', '7. Respuesta correcta: c — 12/16') && e8.p!.parches.length === 1 && t8.includes('8. Respuesta correcta: a — 1/4')
  && 'residuales' in e8.r! && e8.r.residuales.some((x) => x.reactivo === 8 && x.defecto === 'clave_incorrecta') && !e8.r.residuales.some((x) => x.reactivo === 7),
  '6a. Corregir la respuesta de R7 (calculable): solo su renglón de clave, con su formato; el defecto PREEXISTENTE de R8 no se toca y queda como residual')
const SUMA = F('r4-t1-examen-suma-5.txt')
const e9 = editar(SUMA.replace('Respuesta correcta: b) 7/12', 'Respuesta correcta: d) 4/12'), { cambios: [{ operacion: 'corregir', objetivo: ['R6'], aspecto: 'clave' }] })
const r1Ambiguo = plan(planificarEdicion(SUMA.replace('Respuesta correcta: c) 3/4', 'Respuesta correcta: b) 2/4'), { cambios: [{ operacion: 'corregir', objetivo: ['R1'], aspecto: 'clave' }] }))
verificar(textoDe(e9.r) === SUMA && 'residuales' in e9.r! && e9.r.residuales.some((x) => x.reactivo === 2) && r1Ambiguo?.generar[0]?.unidad === 'R1.clave'
  && plan(planificarEdicion(R14, { cambios: [{ operacion: 'corregir', objetivo: ['R6'], aspecto: 'clave' }] }))?.generar[0]?.unidad === 'R6.clave',
  '6b. Intercalado: corregir la respuesta de R6 (calculable) devuelve exactamente el original, sin tocar los defectos preexistentes de R1–R4 (residuales); R1 con opciones equivalentes o un reactivo no calculable → por generar')
const g1 = plan(planificarEdicion(R15, { cambios: [{ operacion: 'corregir', objetivo: ['R1'] }] }))
const g7 = plan(planificarEdicion(R15, { cambios: [{ operacion: 'corregir', objetivo: ['R7.clave'] }] }))
const gx = plan(planificarEdicion(R15, { cambios: [{ operacion: 'corregir', objetivo: ['R7'], aspecto: 'explicacion' }] }))
verificar(g1?.generar[0]?.unidad === 'R1.clave' && !g1.parches.length && g7?.generar[0]?.unidad === 'R7.clave' && gx?.generar[0]?.unidad === 'R7' && gx.generar[0].aspecto === 'explicacion',
  '6c. Sin evidencia determinista (reactivo conceptual, clave ya correcta, corregir una explicación) → zona por generar; nunca juicio semántico en código')

// 7. Documentos genéricos: secciones y párrafos
const CIRC = 'CIRCULAR INFORMATIVA\n\nEstimadas familias:\n\nLes informamos que el viernes habrá reunión de padres a las 8:00.\n\nSe solicita puntualidad y traer el cuaderno de tareas.\n\nGracias por su atención.\n\nATENTAMENTE\nLa Dirección'
const mc = mapaDelDocumento(CIRC)
verificar(mc.unidades.filter((u) => u.tipo === 'seccion').map((u) => u.rotulo).join('|') === 'CIRCULAR INFORMATIVA|ATENTAMENTE' && mc.unidades.filter((u) => u.padre === 'S1').length === 4 && !mc.reactivos,
  '7a. Circular: secciones por títulos y párrafos por bloques (S1.P1–S1.P4)')
const c1 = textoDe(editar(CIRC, { cambios: [{ operacion: 'eliminar', objetivo: ['S1.P3'] }] }).r)
const c2 = textoDe(editar(CIRC, { cambios: [{ operacion: 'mover', objetivo: ['S1.P4'], destino: { antesDe: 'S1.P2' } }] }).r)
const c3 = textoDe(editar(R14, { cambios: [{ operacion: 'eliminar', objetivo: ['S2'] }] }).r)
verificar(c1 === CIRC.replace('Se solicita puntualidad y traer el cuaderno de tareas.\n\n', '') && c2 === 'CIRCULAR INFORMATIVA\n\nEstimadas familias:\n\nGracias por su atención.\n\nLes informamos que el viernes habrá reunión de padres a las 8:00.\n\nSe solicita puntualidad y traer el cuaderno de tareas.\n\nATENTAMENTE\nLa Dirección'
  && c3 === R14.replace(/🎯 PROPÓSITO\n[^\n]+\n\n/, ''),
  '7b. Eliminar un párrafo, moverlo, o quitar el propósito de un examen: solo esa unidad cambia; separadores y todo lo demás idénticos')
const g2 = plan(planificarEdicion(CIRC, { cambios: [{ operacion: 'reformular', objetivo: ['S1.P2'] }] }))
verificar(g2?.generar[0]?.unidad === 'S1.P2' && CIRC.slice(g2.generar[0].inicio, g2.generar[0].fin) === 'Les informamos que el viernes habrá reunión de padres a las 8:00.',
  '7c. «Haz más formal el segundo párrafo» → zona por generar con el rango exacto de ese párrafo')

// 8. Conservación verificada en todo resultado aplicado
const aplicados = [[CUEST, e1], [CI, e2], [AG, e3], [ESC, e5], [R14, e6], [R15, e7], [MAL, e8]] as const
verificar(aplicados.every(([o, x]) => { const t = textoDe(x.r); return !!t && !!x.p && conservaFuera(o, t, x.p.parches) && x.p.parches.every((p) => p.origen === 'solicitado' || p.origen === 'dependencia') }),
  '8a. Invariante: en cada edición aplicada, fuera de los parches (solicitados o dependencias) el documento es idéntico byte a byte')
const p5 = e5.p!
const alterado = aplicarParches(ESC, p5.parches).replace('Lee cada pregunta', 'Lee bien cada pregunta')
verificar(!conservaFuera(ESC, alterado, p5.parches) && referenciasEstructurales(t5)!.cantidades.every((c) => c.valor === 5),
  '8b. Un cambio fuera del alcance (aunque sea una palabra) rompe el invariante; las referencias finales declaran la cantidad real')
verificar(lineaEdicion(e4.d).startsWith('[EDICION] via=parches cambios=eliminar:R4 parches=') && lineaEdicion(e4.d).includes('generar=S7+S8') && lineaEdicion(planificarEdicion(R14, { cambios: [{ operacion: 'sustituir', objetivo: ['R17'] }] })) === '[EDICION] via=aclaracion motivo=objetivo_inexistente objetivos=R17',
  '8c. Telemetría sin contenido: vía, operaciones, parches, zonas por generar, dependencias y motivos')

console.info('')
if (fallos) { console.info(`${fallos} prueba(s) fallaron.`); process.exit(1) }
console.info('Todas las pruebas pasaron.')
