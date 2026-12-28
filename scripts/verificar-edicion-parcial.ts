// scripts/verificar-edicion-parcial.ts
//
// Motor de edición parcial por parches, fase 1 (lib/chat/edicionParcial.ts y
// lib/chat/parches.ts): mapa estructural, plan, parches, validación de
// rangos, invariante de conservación y operaciones deterministas, con
// ALCANCES SIMULADOS (mismo contrato que dará Nivel0 en la fase 2). Sin red
// ni costo:
//   npx tsx scripts/verificar-edicion-parcial.ts

import { readdirSync, readFileSync } from 'node:fs'
import { solicitudDePuntaje, sonIncisosAbiertos } from '../lib/verificacion/reactivos'
import { type OpcionesPlan, aplicarEdicion, ensamblarEdicion, formatoSolicitado, paresRepetidos, lineaAlcance, lineaEdicion, normalizarAlcance, mapaCompacto, mapaDelDocumento, mensajeDeDecision, planificarEdicion, separarZonas, zonasParaPrompt, type AlcanceEdicion, type DecisionEdicion, type PlanEdicion } from '../lib/chat/edicionParcial'
import { compactarHistorialConReferente, conservacionExplicita, describirDocumento, historialParaGeneracion } from '../lib/chat/referenteDocumento'
import { residualesDe } from '../lib/verificacion/reparacion'
import { construirPromptAnexo, construirPromptParcial } from '../lib/asistente/documentos'
import { CRITERIOS_CALIDAD, BLOQUE_CALIDAD_VERIFICABLE, DEFECTOS_FUERA_DE_CRITERIOS, catalogoCubierto, conteoPorCriterio, criterioDeDefecto } from '../lib/verificacion/criterios'
import { DEFECTOS_RESIDUALES, advertenciaDeResiduales, leerResiduales } from '../lib/verificacion/advertencia'
import { SISTEMA_CHAT_ESTATICO } from '../lib/asistente/sistemaChat'
import { alcanceValido, conciliarDocumentoActivo, normalizarClasificacion, type ClasificacionNivel0 } from '../lib/clasificadorNivel0'
import { aplicarParches, conservaFuera, huellaDe, validarParches } from '../lib/chat/parches'
import { auditarReactivos, estructuraDe, evaluarPuntaje, finEditable, recursosReferidosAusentes, reactivosDe, referenciasEstructurales, seccionDePuntaje, tramosDeReactivos, zonasDeReactivos } from '../lib/verificacion/reactivos'
import { unidadesPorRenglon } from '../lib/documentGen/unidadesDocumento'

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
verificar(mapas.length === 48 && mapas.every(({ t, m }) => m.reactivos === estructuraDe(t).reactivos.length && m.unidades.every((u) => u.inicio >= 0 && u.fin <= t.length && u.inicio < u.fin) && new Set(m.unidades.map((u) => u.id)).size === m.unidades.length),
  '1a. 48 materiales reales: identificadores únicos, rangos dentro del snapshot y los mismos reactivos que el lector estructural')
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
  && conservaFuera(base, 'abcXYZghij', [{ inicio: 3, fin: 6, texto: 'XYZ' }]) && !conservaFuera(base, 'abcXYZghiK', [{ inicio: 3, fin: 6, texto: 'XYZ' }]) && !conservaFuera(base, 'abXYZfghij', [{ inicio: 3, fin: 6, texto: 'XYZ' }]) && huellaDe(base) !== huellaDe('abcdefghiJ')
  // Segmentos repetidos: autorizado cambiar el PRIMER «abc»; cambiar el segundo no pasa aunque los segmentos coincidan.
  && conservaFuera('abc-abc', 'X-abc', [{ inicio: 0, fin: 3, texto: 'X' }]) && !conservaFuera('abc-abc', 'abc-X', [{ inicio: 0, fin: 3, texto: 'X' }]) && !conservaFuera('abc-abc', 'Xabc-abc', [{ inicio: 0, fin: 3, texto: 'X' }]),
  '2b. Aplicación de mayor a menor; invariante ESTRICTO (el resultado es exactamente el ensamblado de los parches autorizados): ni cambios fuera del alcance ni alteraciones que coinciden con segmentos repetidos; la huella distingue snapshots')

// 3. Decisión: global, parcial, ambigua, inexistente
verificar(planificarEdicion(R14, { cambios: [{ operacion: 'reformular', objetivo: ['documento'] }] }).via === 'completa'
  && JSON.stringify(planificarEdicion(R14, { cambios: [{ operacion: 'agregar', objetivo: ['documento'], cantidad: 5 }] })) === JSON.stringify({ via: 'anexo', cantidad: 5 }),
  '3a. Solicitud explícitamente global → edición completa existente; agregar al documento → anexo existente')
const amb = (a: AlcanceEdicion) => { const d = planificarEdicion(R14, a); return d.via === 'aclaracion' ? `${d.motivo}:${d.objetivos.join(',')}` : d.via }
verificar(amb({ cambios: [] }) === 'sin_objetivo:' && amb({ cambios: [{ operacion: 'sustituir', objetivo: ['R17'] }] }) === 'objetivo_inexistente:R17'
  && amb({ cambios: [{ operacion: 'sustituir', objetivo: ['R3', 'documento'] }] }) === 'alcance_mixto:documento'
  && amb({ cambios: [{ operacion: 'eliminar', objetivo: ['R7'] }, { operacion: 'corregir', objetivo: ['R7.clave'] }] }).startsWith('objetivos_superpuestos')
  && amb({ cambios: [{ operacion: 'eliminar', objetivo: ['S5'] }, { operacion: 'sustituir', objetivo: ['R3'] }] }).startsWith('objetivos_superpuestos')
  && amb({ cambios: [{ operacion: 'reformular', objetivo: ['S3'], aspecto: 'clave' }] }) === 'aspecto_no_aplicable:S3'
  && amb({ cambios: [{ operacion: 'mover', objetivo: ['R7'] }] }) === 'destino_no_indicado:R7' && amb({ cambios: [{ operacion: 'mover', objetivo: ['R7'], destino: { antesDe: 'S3' } }] }).startsWith('destino_no_aplicable')
  && planificarEdicion(R14, { cambios: [{ operacion: 'agregar', objetivo: ['documento'] }] }).via === 'completa',
  '3b. Parcial ambigua o inexistente → ACLARACIÓN (nunca edición completa): sin objetivo, «pregunta 17», alcance mixto, objetivos superpuestos, aspecto o destino no aplicables; agregar al documento SIN cantidad (una conclusión) es global')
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
verificar(g1?.generar[0]?.unidad === 'R1.clave' && !g1.parches.length && g7?.generar[0]?.unidad === 'R7.clave' && gx?.generar[0]?.unidad === 'R7.clave' && gx.generar[0].aspecto === 'explicacion',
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

// ---------- FASE 2: generación selectiva (fragmentos simulados) ----------
const conFragmentos = (t: string, a: AlcanceEdicion, generado: string) => {
  const p = plan(planificarEdicion(t, a))
  if (!p) return { motivo: 'sin_plan' }
  const z = separarZonas(generado, p)
  if ('motivo' in z) return z
  return ensamblarEdicion(t, p, z.fragmentos)
}
const ok = (r: ReturnType<typeof conFragmentos>) => ('texto' in r ? r.texto : null)
const mot = (r: ReturnType<typeof conFragmentos>) => ('motivo' in r ? r.motivo : 'ok')
// 9. Zonas: separación estricta
const pR7 = plan(planificarEdicion(R15, { cambios: [{ operacion: 'sustituir', objetivo: ['R7'] }] }))!
verificar(pR7.generar.map((g) => g.unidad).join() === 'R7,R7.clave' && JSON.stringify(separarZonas('Claro:\n@@ZONA:R7@@\nA\n@@ZONA:R7.clave@@\nB', pR7)) === JSON.stringify({ fragmentos: { R7: 'A', 'R7.clave': 'B' } })
  && mot(separarZonas('@@ZONA:R7@@\nA', pR7) as never) === 'zona_faltante' && mot(separarZonas('@@ZONA:R7@@\nA\n@@ZONA:R7@@\nA2\n@@ZONA:R7.clave@@\nB', pR7) as never) === 'zona_duplicada'
  && mot(separarZonas('@@ZONA:R7@@\nA\n@@ZONA:R8@@\nC\n@@ZONA:R7.clave@@\nB', pR7) as never) === 'zona_ajena' && mot(separarZonas('@@ZONA:R7@@\n\n@@ZONA:R7.clave@@\nB', pR7) as never) === 'zona_vacia',
  '9a. Zonas: exactamente las del plan (agrupada: el reactivo y su clave), una vez cada una; faltantes, duplicadas, ajenas o vacías se rechazan; lo previo al primer marcador se descarta')
// 10. Sustitución de reactivos
const R7N = '7. ¿Cuál es una fracción equivalente a 2/3 con denominador 12?\n\na) 4/12\nb) 6/12\nc) 8/12\nd) 9/12\n\nRespuesta correcta: c\nExplicación: Se multiplica numerador y denominador de 2/3 por 4: 2×4 = 8 y 3×4 = 12, obteniendo 8/12.'
const z7 = mapaDelDocumento(R14).unidades.find((u) => u.id === 'R7')!
const s1 = conFragmentos(R14, { cambios: [{ operacion: 'sustituir', objetivo: ['R7'] }] }, `@@ZONA:R7@@\n${R7N}`)
verificar(ok(s1) === R14.slice(0, z7.inicio) + R7N + R14.slice(z7.fin) && 'residuales' in s1 && !s1.residuales.length,
  '10a. Intercalado: sustituir R7 → el documento final es EXACTAMENTE el original con la zona de R7 sustituida')
verificar(mot(conFragmentos(R14, { cambios: [{ operacion: 'sustituir', objetivo: ['R7'] }] }, `@@ZONA:R7@@\n${R7N.replace('7. ', '8. ')}`)) === 'estructura'
  && mot(conFragmentos(R14, { cambios: [{ operacion: 'sustituir', objetivo: ['R7'] }] }, `@@ZONA:R7@@\n${R7N.replace('\nd) 9/12', '')}`)) === 'opciones'
  && mot(conFragmentos(R14, { cambios: [{ operacion: 'sustituir', objetivo: ['R7'] }] }, `@@ZONA:R7@@\n${R7N.replace('Respuesta correcta: c', 'Respuesta correcta: e')}`)) === 'claves'
  && mot(conFragmentos(R14, { cambios: [{ operacion: 'sustituir', objetivo: ['R7'] }] }, `@@ZONA:R7@@\n${R7N.replace(/\nExplicación:.*$/, '')}`)) === 'explicaciones'
  && mot(conFragmentos(R14, { cambios: [{ operacion: 'sustituir', objetivo: ['R7'] }] }, `@@ZONA:R7@@\n${R7N}\n\n8. ¿Otra?\n\na) 1\nb) 2\nc) 3\nd) 4\n\nRespuesta correcta: a\nExplicación: Una pregunta que no se pidió agregar aquí.`)) === 'estructura',
  '10b. Fragmento con otro número, opciones de menos, clave fuera de las opciones, sin explicación o con un reactivo de más → rechazo')
const s2 = conFragmentos(R15, { cambios: [{ operacion: 'sustituir', objetivo: ['R7'] }] }, '@@ZONA:R7@@\n7. ¿Qué fracción equivalente a 2/3 tiene denominador 12?\n\na) 4/12\nb) 6/12\nc) 8/12\nd) 9/12\n@@ZONA:R7.clave@@\n7. Respuesta correcta: c — 8/12\nSe multiplica numerador y denominador de 2/3 por 4: 2×4=8 y 3×4=12.')
const e2t = ok(s2)
verificar(!!e2t && estructuraDe(e2t).reactivos[6].claves[0].letra === 'c' && estructuraDe(e2t).reactivos[6].enunciado.includes('2/3') && [1, 2, 3, 4, 5, 6, 8, 9, 10].every((k) => zonaSinNumero(e2t, k) === zonaSinNumero(R15, k)) && !auditarReactivos(e2t).problemas.length,
  '10c. Claves agrupadas: sustituir R7 cambia su reactivo y su clave al final; los otros nueve (con sus claves) idénticos')
const R3N = '3. ¿Por qué número se puede dividir numerador y denominador de 6/9 para obtener una fracción equivalente más simple?\n\na) 2\nb) 3\nc) 4\nd) 5\n\nRespuesta correcta: b\nExplicación: 6 y 9 son múltiplos de 3: 6÷3 = 2 y 9÷3 = 3, obteniendo 2/3.'
const R5N = R14.slice(mapaDelDocumento(R14).unidades.find((u) => u.id === 'R5')!.inicio, mapaDelDocumento(R14).unidades.find((u) => u.id === 'R5')!.fin).replace('En una barra dividida en 8 partes iguales se sombrean 4.', 'Una cinta se divide en 12 partes iguales y se colorean 6.').replace('4/8 es equivalente a 1/2, 2/4 y 8/16', '6/12 es equivalente a 1/2, 2/4 y 8/16').replace('NO es equivalente a 4/8?', 'NO es equivalente a 6/12?')
const s3 = conFragmentos(R14, { cambios: [{ operacion: 'reformular', objetivo: ['R3', 'R5'] }] }, `@@ZONA:R3@@\n${R3N}\n@@ZONA:R5@@\n${R5N}`)
verificar(!!ok(s3) && ok(s3)!.includes(R3N) && ok(s3)!.includes('Una cinta se divide en 12') && [1, 2, 4, 6, 7, 8, 9, 10].every((k) => zonaSinNumero(ok(s3)!, k) === zonaSinNumero(R14, k)),
  '10d. Varios reactivos (R3 y R5) en UNA generación: ambos sustituidos, los otros ocho idénticos')
// 11. Clave por generar con su contexto
const pR1 = plan(planificarEdicion(R15, { cambios: [{ operacion: 'corregir', objetivo: ['R1'], aspecto: 'clave' }] }))!
const zp = zonasParaPrompt(R15, pR1)
verificar(zp.zonas.length === 1 && zp.zonas[0].id === 'R1.clave' && !!zp.zonas[0].contexto?.includes('a) Que tienen el mismo numerador') && zp.zonas[0].actual.startsWith('1. Respuesta correcta: c') && zp.encabezado.includes('Tema: Fracciones equivalentes'),
  '11a. Corregir la respuesta de R1 (no calculable): zona R1.clave con el enunciado y las opciones como contexto de solo lectura; encabezado con tema y grado')
const k1 = R15.slice(pR1.generar[0].inicio, pR1.generar[0].fin)
verificar(!!ok(conFragmentos(R15, { cambios: [{ operacion: 'corregir', objetivo: ['R1'], aspecto: 'clave' }] }, `@@ZONA:R1.clave@@\n${k1.replace('Respuesta correcta: c', 'Respuesta correcta: c')}`))
  && mot(conFragmentos(R15, { cambios: [{ operacion: 'corregir', objetivo: ['R1'], aspecto: 'clave' }] }, `@@ZONA:R1.clave@@\n${k1.replace('Respuesta correcta: c', 'Respuesta correcta: e')}`)) === 'claves',
  '11b. Una clave generada con una letra que no está entre las opciones existentes se rechaza')
const pR6 = plan(planificarEdicion(R14, { cambios: [{ operacion: 'corregir', objetivo: ['R6'], aspecto: 'explicacion' }] }))!
const g6 = pR6.generar[0]
verificar(g6.unidad === 'R6.clave' && R14.slice(g6.inicio, g6.fin).startsWith('Respuesta correcta: c') && !!ok(conFragmentos(R14, { cambios: [{ operacion: 'corregir', objetivo: ['R6'], aspecto: 'explicacion' }] }, '@@ZONA:R6.clave@@\nRespuesta correcta: c\nExplicación: Para pasar de medios a octavos se multiplica numerador y denominador por 4: 1×4 = 4 y 2×4 = 8, obteniendo 4/8.'))
  && mot(conFragmentos(R14, { cambios: [{ operacion: 'corregir', objetivo: ['R6'], aspecto: 'explicacion' }] }, '@@ZONA:R6.clave@@\nRespuesta correcta: b\nExplicación: Para pasar de medios a octavos se multiplica numerador y denominador por 4.')) === 'claves',
  '11c. Intercalado: corregir la explicación de R6 genera solo «respuesta + explicación» (el enunciado y las opciones quedan); cambiar la letra al corregir una explicación se rechaza')
// 12. Escala como dependencia (generada conservando criterios)
const p4 = plan(planificarEdicion(R14, ELIM4))!
const secc = R14.slice(p4.generar[0].inicio, p4.generar[0].fin)
const escala9 = secc.replace('Puntaje total: 10 puntos', 'Puntaje total: 9 puntos').replace('9 - 10 puntos', '8 - 9 puntos').replace('7 - 8 puntos', '6 - 7 puntos').replace('5 - 6 puntos', '4 - 5 puntos').replace('0 - 4 puntos', '0 - 3 puntos')
const s5 = conFragmentos(R14, ELIM4, `@@ZONA:S7+S8@@\n${escala9}`)
verificar(!!ok(s5) && reactivosDe(ok(s5)!).length === 9 && ok(s5)!.includes('consta de 9 preguntas') && ok(s5)!.includes(escala9) && !evaluarPuntaje(seccionDePuntaje(ok(s5)!)!.texto, 9).problemas.length && zp.zonas.length === 1
  && zonasParaPrompt(R14, p4).zonas[0].indicacion.includes('9 reactivos (total: 9 puntos)'),
  '12a. Eliminar R4: UNA generación solo de la escala (ajustada a 9, mismos niveles y descripciones); cantidad y total deterministas; 9 reactivos renumerados')
verificar(mot(conFragmentos(R14, ELIM4, `@@ZONA:S7+S8@@\n${escala9.replace('Excelente — Domina', 'Sobresaliente — Domina')}`)) === 'criterios_de_escala'
  && mot(conFragmentos(R14, ELIM4, `@@ZONA:S7+S8@@\n${escala9.replace('0 - 3 puntos', '0 - 2 puntos')}`)) === 'puntaje'
  && mot(conFragmentos(R14, ELIM4, `@@ZONA:S7+S8@@\n${escala9}\n10 puntos: Perfecto — Nivel nuevo.`)) !== 'ok',
  '12b. Escala dependiente que cambia una descripción, deja un hueco o inventa un nivel → rechazo (no se inventan criterios)')
const s4 = conFragmentos(R14, { cambios: [{ operacion: 'eliminar', objetivo: ['R2'] }, { operacion: 'sustituir', objetivo: ['R7'] }] }, `@@ZONA:R7@@\n${R7N.replace(/^7\./, '6.')}\n@@ZONA:S7+S8@@\n${escala9}`)
verificar(!!ok(s4) && reactivosDe(ok(s4)!).length === 9 && ok(s4)!.includes(R7N.replace(/^7\./, '6.')) && mot(conFragmentos(R14, { cambios: [{ operacion: 'eliminar', objetivo: ['R2'] }, { operacion: 'sustituir', objetivo: ['R7'] }] }, `@@ZONA:R7@@\n${R7N}\n@@ZONA:S7+S8@@\n${escala9}`)) === 'estructura',
  '12c. Eliminar R2 y sustituir R7 en un pedido: UNA generación (R7 y la escala); el R7 generado llega ya como 6 (su número final); con el número viejo se rechaza')
// 13. Instrucciones y párrafos
const S3 = mapaDelDocumento(R14).unidades.find((u) => u.id === 'S3')!
const instr = 'Lee con calma cada pregunta y marca la letra de la opción correcta. El examen consta de 10 preguntas de opción múltiple. Cada pregunta vale 1 punto. Puntaje total: 10 puntos.'
const s6 = conFragmentos(R14, { cambios: [{ operacion: 'reformular', objetivo: ['S3'] }] }, `@@ZONA:S3@@\n${instr}`)
verificar(ok(s6) === R14.replace(R14.slice(R14.indexOf('\n', S3.inicio) + 1, S3.fin), instr) && mot(conFragmentos(R14, { cambios: [{ operacion: 'reformular', objetivo: ['S3'] }] }, `@@ZONA:S3@@\n${instr.replace('10 preguntas', '12 preguntas')}`)) === 'referencias'
  && mot(conFragmentos(R14, { cambios: [{ operacion: 'reformular', objetivo: ['S3'] }] }, `@@ZONA:S3@@\n${instr}\n\n11. ¿Pregunta intrusa?\n\na) 1\nb) 2\nc) 3\nd) 4`)) === 'zona_con_reactivos',
  '13a. Mejorar SOLO las instrucciones: el título se conserva y solo cambia su contenido; cambiar la cantidad declarada o introducir reactivos se rechaza')
verificar(ok(conFragmentos(CIRC, { cambios: [{ operacion: 'reformular', objetivo: ['S1.P2'] }] }, '@@ZONA:S1.P2@@\nNos permitimos informarles que el próximo viernes se llevará a cabo la reunión de padres de familia a las 8:00 horas.')) === CIRC.replace('Les informamos que el viernes habrá reunión de padres a las 8:00.', 'Nos permitimos informarles que el próximo viernes se llevará a cabo la reunión de padres de familia a las 8:00 horas.'),
  '13b. «Haz más formal el segundo párrafo» de una circular: solo ese párrafo cambia')
// 14. Contrato de Nivel0, mapa compacto y mensajes
const mc14 = mapaCompacto(mapaDelDocumento(R14))
verificar(mc14.includes('S3 «📋 INSTRUCCIONES» (1 párrafo)') && mc14.includes('S5 «PARTE A — COMPRENSIÓN CONCEPTUAL» R1–R5') && mc14.includes('  R7 «¿Cuál es una fracción equivalente') && mc14.includes('S8 «📈 ESCALA DE DESEMPEÑO» (puntaje/escala)') && mc14.length < 1500 && !mc14.includes('Respuesta correcta')
  && describirDocumento(R14).mapa === mc14 && mapaCompacto(mapaDelDocumento(CIRC)).includes('S1.P2 «Les informamos que el viernes'),
  '14a. Mapa compacto para Nivel0: identificadores y rótulos breves (sin contenido ni respuestas), menos de 1 500 caracteres; párrafos en documentos genéricos')
verificar(JSON.stringify(alcanceValido({ cambios: [{ operacion: 'reformular', objetivo: ['R3', 'R5'] }] })) === JSON.stringify({ cambios: [{ operacion: 'reformular', objetivo: ['R3', 'R5'], aspecto: null, destino: null, cantidad: null }] })
  && alcanceValido(undefined) === null && JSON.stringify(alcanceValido({ cambios: [{ operacion: 'reescribir', objetivo: ['R3'] }] })) === '{"cambios":[]}'
  && JSON.stringify(alcanceValido({ cambios: [{ operacion: 'sustituir', objetivo: ['párrafo 2'] }] })) === '{"cambios":[]}' && JSON.stringify(alcanceValido({ cambios: [{ operacion: 'sustituir', objetivo: ['R3'], inicio: 40, fin: 90 }] })) === JSON.stringify({ cambios: [{ operacion: 'sustituir', objetivo: ['R3'], aspecto: null, destino: null, cantidad: null }] }),
  '14b. Alcance de Nivel0: forma acotada (operaciones e identificadores válidos); mal formado → sin cambios (aclaración); posiciones que escriba el modelo se ignoran')
const cl = (x: Partial<ClasificacionNivel0>) => normalizarClasificacion({ intencion_principal: 'conversacion_general', nivel_ejecucion: 3, requiere_ia: true, requiere_contexto_memoria: true, ...x } as ClasificacionNivel0)
verificar(conciliarDocumentoActivo(cl({ intencion_principal: 'editar_documento_activo', relacion_documento_activo: 'modifica', alcance_edicion: { cambios: [{ operacion: 'sustituir', objetivo: ['R7'] }] } }), true).clasificacion.alcance_edicion?.cambios[0].objetivo[0] === 'R7'
  && conciliarDocumentoActivo(cl({ intencion_principal: 'editar_documento_activo', relacion_documento_activo: 'nuevo', alcance_edicion: { cambios: [{ operacion: 'sustituir', objetivo: ['R7'] }] } }), true).clasificacion.alcance_edicion === null,
  '14c. El alcance solo acompaña a una edición del documento activo (otra relación lo descarta)')
const m14x = mapaDelDocumento(R14)
verificar(mensajeDeDecision(planificarEdicion(R14, { cambios: [{ operacion: 'sustituir', objetivo: ['R17'] }] }), m14x) === 'No encontré la pregunta 17 en el documento. El documento tiene 10 preguntas. ¿Cuál quieres cambiar?'
  && mensajeDeDecision(planificarEdicion(R14, { cambios: [] }), m14x)!.startsWith('¿Qué parte del documento quieres cambiar?') && mensajeDeDecision(planificarEdicion(R14, { cambios: [{ operacion: 'sustituir', objetivo: ['R7'] }] }), m14x) === null,
  '14d. Aclaración indispensable, sin modelo: qué no se encontró y cuántas preguntas tiene; una edición válida no genera aviso')

// 15. Normalización del alcance por inclusión estructural (ronda 16)
const R16 = F('r16-t1-examen-claves-agrupadas-pregunta-mayusculas-4.txt')
const m16 = mapaDelDocumento(R16)
const zonas16 = (a: AlcanceEdicion) => { const d = planificarEdicion(R16, a); return d.via === 'parches' ? `${d.plan.generar.map((g) => `${g.unidad}${g.aspecto ? '#' + g.aspecto : ''}`).join(',')}|${d.plan.cambios.map((c) => `${c.operacion}:${c.objetivo.join('+')}`).join(',')}|${d.plan.fusiones.join(',')}` : `${d.via}:${'motivo' in d ? d.motivo : ''}` }
verificar(zonas16({ cambios: [{ operacion: 'sustituir', objetivo: ['R7'] }, { operacion: 'sustituir', objetivo: ['R7.clave'] }] }) === 'R7,R7.clave|sustituir:R7|R7.clave→R7'
  && zonas16({ cambios: [{ operacion: 'sustituir', objetivo: ['R7', 'R7.clave'] }] }) === 'R7,R7.clave|sustituir:R7|R7.clave→R7'
  && zonas16({ cambios: [{ operacion: 'sustituir', objetivo: ['R7'] }, { operacion: 'corregir', objetivo: ['R7'], aspecto: 'clave' }] }) === 'R7,R7.clave|sustituir:R7|R7#clave→R7',
  '15a. Ronda 16 (real): las tres representaciones del registro (R7 + R7.clave en dos cambios, en uno, o R7 + aspecto clave) → UNA edición de R7 con su clave; fusión registrada')
verificar(zonas16({ cambios: [{ operacion: 'corregir', objetivo: ['R7.clave'] }] }).startsWith('R7.clave#clave|corregir:R7.clave|') && (plan(planificarEdicion(R16, { cambios: [{ operacion: 'corregir', objetivo: ['R7.clave'] }] }))?.generar[0].contexto?.fin ?? 0) > 0
  && zonas16({ cambios: [{ operacion: 'reformular', objetivo: ['R3', 'R5'] }] }) === 'R3,R3.clave,R5,R5.clave|reformular:R3+R5|'
  && zonas16({ cambios: [{ operacion: 'reformular', objetivo: ['R3'] }, { operacion: 'reformular', objetivo: ['R5'] }] }) === 'R3,R3.clave,R5,R5.clave|reformular:R3,reformular:R5|',
  '15b. Conservación del alcance: solo R7.clave → solo respuesta y explicación (enunciado y opciones como contexto); R3 + R5 → exclusivamente esos dos, nunca su sección')
const sec = m16.unidades.find((u) => u.rol === 'reactivos')!.id
verificar(zonas16({ cambios: [{ operacion: 'reformular', objetivo: ['S3'] }, { operacion: 'reformular', objetivo: ['S3.P1'] }] }) === 'S3|reformular:S3|S3.P1→S3'
  && zonas16({ cambios: [{ operacion: 'reformular', objetivo: ['S2.P1'] }, { operacion: 'reformular', objetivo: ['S3.P1'] }] }) === 'S2.P1,S3.P1|reformular:S2.P1,reformular:S3.P1|'
  && zonas16({ cambios: [{ operacion: 'reformular', objetivo: [sec] }, { operacion: 'sustituir', objetivo: ['R7'] }] }).split('|')[0].split(',').length === 20,
  '15c. Sección + párrafo propio → la sección (autorizada explícitamente); párrafos de secciones distintas no se fusionan; una parte de reactivos autorizada contiene a R7')
verificar(zonas16({ cambios: [{ operacion: 'eliminar', objetivo: ['R7'] }, { operacion: 'sustituir', objetivo: ['R7.clave'] }] }) === 'aclaracion:objetivos_superpuestos'
  && zonas16({ cambios: [{ operacion: 'mover', objetivo: ['R7'], destino: { antesDe: 'R6' } }, { operacion: 'reformular', objetivo: ['R7'] }] }) === 'aclaracion:objetivos_superpuestos'
  && zonas16({ cambios: [{ operacion: 'eliminar', objetivo: ['S3'] }, { operacion: 'reformular', objetivo: ['S3.P1'] }] }) === 'aclaracion:objetivos_superpuestos',
  '15d. Conflictos reales (eliminar R7 y cambiar su respuesta; mover y reformular R7; eliminar una sección y reformular su párrafo) → aclaración, documento vigente')
const dup = normalizarAlcance([{ operacion: 'sustituir', objetivo: ['R7'] }, { operacion: 'sustituir', objetivo: ['R7'] }, { operacion: 'eliminar', objetivo: ['R2'] }, { operacion: 'eliminar', objetivo: ['R2'] }], m16)
verificar(lineaAlcance(dup.cambios) === 'sustituir:R7|eliminar:R2' && dup.fusiones.join() === 'R7→R7,R2→R2' && lineaAlcance([{ operacion: 'mover', objetivo: ['R9'], destino: { antesDe: 'R6' } }, { operacion: 'corregir', objetivo: ['R7'], aspecto: 'clave' }]) === 'mover:R9<R6|corregir:R7#clave'
  && mapaCompacto(m16).includes('Rn = pregunta completa (enunciado, opciones, respuesta y explicación); Rn.clave = SOLO su respuesta y explicación'),
  '15e. Objetivos equivalentes deduplicados; telemetría del alcance solo con operaciones e identificadores; la leyenda del mapa explica que Rn incluye su respuesta y explicación')

// 16. Operación principal, dependencias mencionadas, modificaciones independientes y conflictos (ronda 16, 11:18)
const V2 = F('r16-t3-version-r3-r5-base-eliminacion-4.txt')
const REAL: AlcanceEdicion = { cambios: [{ operacion: 'eliminar', objetivo: ['R4'] }, { operacion: 'sustituir', objetivo: ['S4'] }, { operacion: 'sustituir', objetivo: ['S5'] }, { operacion: 'sustituir', objetivo: ['S6'] }] }
const CONSERVA = { conservacionExplicita: true }
const resumen = (t: string, a: AlcanceEdicion, o: OpcionesPlan = CONSERVA) => { const d = planificarEdicion(t, a, null, o); return d.via === 'parches' ? `${d.plan.cambios.map((c) => `${c.operacion}:${c.objetivo.join('+')}`).join(',')}|gen=${d.plan.generar.map((g) => `${g.unidad}:${g.motivo}`).join(',')}|men=${d.plan.mencionadas.join(',')}|n=${d.plan.reactivos?.despues ?? '-'}` : `${d.via}:${'motivo' in d ? d.motivo : ''}` }
const SOLO_ELIMINAR = resumen(V2, { cambios: [{ operacion: 'eliminar', objetivo: ['R4'] }] })
verificar(resumen(V2, REAL) === 'eliminar:R4|gen=S5+S6:dependencia|men=S4(renumeracion),S5(puntaje),S6(puntaje)|n=9' && SOLO_ELIMINAR === 'eliminar:R4|gen=S5+S6:dependencia|men=|n=9',
  '16a. Alcance REAL del fallo (eliminar R4 + «sustituir» S4, S5, S6): la renumeración, el puntaje y la escala mencionados son dependencias de la eliminación; mismo plan que eliminar R4 solo, con UNA zona (la escala) y sin regenerar secciones')
verificar([{ operacion: 'eliminar', objetivo: ['R4.clave'] }, { operacion: 'actualizar', objetivo: ['S7'] }, { operacion: 'actualizar', objetivo: ['R5', 'R6'] }, { operacion: 'corregir', objetivo: ['S5'] }].every((extra) => resumen(V2, { cambios: [{ operacion: 'eliminar', objetivo: ['R4'] }, extra as never] }).startsWith('eliminar:R4|gen=S5+S6:dependencia|men='))
  && resumen(V2, { cambios: [{ operacion: 'mover', objetivo: ['R7'], destino: { antesDe: 'R6' } }, { operacion: 'actualizar', objetivo: ['S4'] }, { operacion: 'actualizar', objetivo: ['S7'] }] }) === 'mover:R7|gen=|men=S4(renumeracion),S7(renumeracion)|n=9'.replace('n=9', 'n=10'),
  '16b. Redundancias y dependencias mencionadas: eliminar también la clave, «actualizar» claves o reactivos siguientes, «corregir» el puntaje; mover con renumeración mencionada')
const conEscala = (fr: string) => { const p = plan(planificarEdicion(V2, REAL, null, CONSERVA))!; const g = p.generar[0]; const actual = V2.slice(g.inicio, g.fin); return ensamblarEdicion(V2, p, { [g.unidad]: fr.replace('#', actual) }) }
const escala16 = (t: string) => t.replace('Puntaje total: 10 puntos.', 'Puntaje total: 9 puntos.').replace('9 – 10 puntos', '8 – 9 puntos').replace('7 – 8 puntos', '6 – 7 puntos').replace('5 – 6 puntos', '4 – 5 puntos').replace('0 – 4 puntos', '0 – 3 puntos')
const pR = plan(planificarEdicion(V2, REAL, null, CONSERVA))!
const r16 = ensamblarEdicion(V2, pR, { [pR.generar[0].unidad]: escala16(V2.slice(pR.generar[0].inicio, pR.generar[0].fin)) })
const t16 = 'texto' in r16 ? r16.texto : ''
const m2 = mapaDelDocumento(V2)
const seccion = (t: string, id: string) => { const u = mapaDelDocumento(t).unidades.find((x) => x.id === id)!; return t.slice(u.inicio, u.fin) }
verificar(!!t16 && reactivosDe(t16).length === 9 && [1, 2, 3].every((k) => zonaSinNumero(t16, k) === zonaSinNumero(V2, k)) && [5, 6, 7, 8, 9, 10].every((k) => zonaSinNumero(t16, k - 1) === zonaSinNumero(V2, k))
  && seccion(t16, 'S1') === seccion(V2, 'S1') && seccion(t16, 'S2') === seccion(V2, 'S2') && seccion(t16, 'S3') === seccion(V2, 'S3') && t16.includes('Puntaje total: 9 puntos.') && t16.includes('8 – 9 puntos: Excelente.') && !t16.includes('Excelente. Domina el concepto de fracciones equivalentes y lo aplica con seguridad.\n7 – 8')
  && conservaFuera(V2, t16, 'parches' in r16 ? r16.parches : []) && m2.reactivos === 10 && !conEscala('#').hasOwnProperty('texto'),
  '16c. Ensamblado: 9 reactivos, R1–R3 idénticos y R5–R10 → R4–R9 idénticos salvo su número; encabezado, propósito e instrucciones intactos; total y escala a 9 con los mismos niveles; la escala sin ajustar se rechaza')
const v9 = planificarEdicion(V2, { cambios: [{ operacion: 'eliminar', objetivo: ['R4'], total: 9 }, { operacion: 'actualizar', objetivo: ['S5', 'S6'] }] })
const M10 = 'Elimina la pregunta 4 y deja el total en 10 puntos'
const v10 = planificarEdicion(V2, { cambios: [{ operacion: 'eliminar', objetivo: ['R4'] }, { operacion: 'actualizar', objetivo: ['S5'], total: 10 }] }, null, { solicitudPuntaje: solicitudDePuntaje(M10), mensaje: M10 })
const v10m = planificarEdicion(V2, { cambios: [{ operacion: 'eliminar', objetivo: ['R4'] }] }, null, { solicitudPuntaje: solicitudDePuntaje('Elimina la pregunta 4 y deja un puntaje total de 12 puntos'), mensaje: 'Elimina la pregunta 4 y deja un puntaje total de 12 puntos' })
const v9m = planificarEdicion(V2, { cambios: [{ operacion: 'eliminar', objetivo: ['R4'] }] }, null, { solicitudPuntaje: solicitudDePuntaje('Elimina la 4; ajusta el puntaje total a 9 puntos'), mensaje: 'Elimina la 4; ajusta el puntaje total a 9 puntos' })
const vOrigen = planificarEdicion(V2, { cambios: [{ operacion: 'eliminar', objetivo: ['R4'] }] }, null, { solicitudPuntaje: solicitudDePuntaje('Elimina la 4: el total de 10 puntos debe bajar'), mensaje: 'Elimina la 4: el total de 10 puntos debe bajar' })
verificar(v9.via === 'parches' && v10.via === 'documento_vigente' && v10.motivo === 'total_requiere_aclaracion' && JSON.stringify(v10.datos) === JSON.stringify({ pedido: 10, calculado: 9, reactivos: 9, valor: 1 })
  && mensajeDeDecision(v10, m2) === 'Pediste un total de 10 puntos, pero con 9 preguntas de 1 punto cada una el total es 9. No hice el cambio para no dejar el puntaje incoherente; dime si quieres cambiar el valor de cada pregunta.'
  && planificarEdicion(V2, { cambios: [{ operacion: 'reformular', objetivo: ['S2'], total: 12 }] }, null, { solicitudPuntaje: solicitudDePuntaje('Reformula el propósito y deja el total en 12 puntos'), mensaje: 'Reformula el propósito y deja el total en 12 puntos' }).via === 'documento_vigente'
  && planificarEdicion(V2, { cambios: [{ operacion: 'eliminar', objetivo: ['R4'] }, { operacion: 'actualizar', objetivo: ['S5'], total: 10 }] }, null, { solicitudPuntaje: solicitudDePuntaje('Elimina la 4 y actualiza la escala de calificación sobre 10'), mensaje: 'Elimina la 4 y actualiza la escala de calificación sobre 10' }).via === 'parches'
  && v10m.via === 'documento_vigente' && v10m.motivo === 'total_requiere_aclaracion' && v9m.via === 'parches' && vOrigen.via === 'parches',
  '16d. Puntaje explícito: compatible (9) → se aplica; un total pedido distinto del valor HEREDADO (10 con 9 preguntas de 1 punto) → aclaración; el total de Nivel0 que es la ESCALA pedida («calificación sobre 10») no rechaza; si Nivel0 OMITE «total», la lectura del mensaje lo encuentra (12 → aclaración; 9 → se aplica; el total vigente de origen no cuenta)')
verificar(resumen(V2, { cambios: [{ operacion: 'eliminar', objetivo: ['R4'] }, { operacion: 'reformular', objetivo: ['S6'] }] }) === 'eliminar:R4,reformular:S6|gen=S5+S6:dependencia|men=|n=9'
  && resumen(V2, { cambios: [{ operacion: 'eliminar', objetivo: ['R4'] }, { operacion: 'reformular', objetivo: ['S2'] }] }) === 'eliminar:R4,reformular:S2|gen=S2:solicitada,S5+S6:dependencia|men=|n=9'
  && resumen(V2, { cambios: [{ operacion: 'eliminar', objetivo: ['R4'] }, { operacion: 'reformular', objetivo: ['S4'] }] }).startsWith('eliminar:R4,reformular:R1+R2+R3+R5+R6+R7+R8+R9+R10|gen=R1:solicitada,R1.clave:solicitada,R2:solicitada')
  && zonasParaPrompt(V2, plan(planificarEdicion(V2, { cambios: [{ operacion: 'eliminar', objetivo: ['R4'] }, { operacion: 'reformular', objetivo: ['S3'] }] }))!).zonas.find((z) => z.id === 'S3')!.indicacion.includes('quedará con 9 preguntas y un total de 9 puntos'),
  '16e. Modificación independiente frente a dependencia: transformar la escala se ejecuta (una sola zona combinada, solicitada); reformular el propósito sigue aparte; transformar la parte reescribe solo sus reactivos restantes; las instrucciones generadas conocen la cantidad final')
verificar(resumen(V2, { cambios: [{ operacion: 'eliminar', objetivo: ['R4'] }, { operacion: 'sustituir', objetivo: ['R4.clave'] }] }) === 'aclaracion:objetivos_superpuestos'
  && resumen(V2, { cambios: [{ operacion: 'mover', objetivo: ['R7'], destino: { antesDe: 'R6' } }, { operacion: 'reformular', objetivo: ['S4'] }] }) === 'aclaracion:objetivos_superpuestos'
  && resumen(V2, { cambios: [{ operacion: 'actualizar', objetivo: ['S5'] }] }) === 'aclaracion:actualizar_sin_dependencia'
  && resumen(V2, { cambios: [{ operacion: 'eliminar', objetivo: ['R4'] }, { operacion: 'mover', objetivo: ['R7'], destino: { antesDe: 'R6' } }] }) === 'aclaracion:operaciones_combinadas',
  '16f. Conflictos reales y planes contradictorios → aclaración ANTES de generar: cambiar la clave de un reactivo eliminado, mover y transformar su parte, «actualizar» sin operación principal, eliminar y mover a la vez')
verificar(JSON.stringify(planificarEdicion(V2, { cambios: [{ operacion: 'agregar', objetivo: ['documento'], cantidad: 5 }, { operacion: 'actualizar', objetivo: ['S5', 'S6'] }] })) === '{"via":"anexo","cantidad":5}'
  && planificarEdicion(V2, { cambios: [{ operacion: 'agregar', objetivo: ['documento'], cantidad: 5, total: 15 }] }).via === 'anexo'
  && (planificarEdicion(V2, { cambios: [{ operacion: 'agregar', objetivo: ['documento'], cantidad: 5, total: 20 }] }, null, { solicitudPuntaje: solicitudDePuntaje('Agrega cinco preguntas y deja el total en 20 puntos'), mensaje: 'Agrega cinco preguntas y deja el total en 20 puntos' }) as { motivo?: string }).motivo === 'total_requiere_aclaracion'
  && planificarEdicion(V2, { cambios: [{ operacion: 'agregar', objetivo: ['documento'], cantidad: 5, total: 20 }] }, null, { solicitudPuntaje: solicitudDePuntaje('Agrega cinco preguntas con calificación sobre 20'), mensaje: 'Agrega cinco preguntas con calificación sobre 20' }).via === 'anexo'
  && (planificarEdicion(V2, { cambios: [{ operacion: 'agregar', objetivo: ['documento'], cantidad: 5 }, { operacion: 'reformular', objetivo: ['S2'] }] }) as { motivo?: string }).motivo === 'alcance_mixto',
  '16g. Ampliación: agregar preguntas con puntaje y escala mencionados → anexo; total compatible (15) → anexo; total pedido 20 con el valor heredado → aclaración; el 20 de Nivel0 que es la ESCALA pedida → anexo; agregar y reformular otra sección → aclaración')
const sinGenerar = (a: AlcanceEdicion) => { const p = plan(planificarEdicion(V2, a)); return !!p && p.generar.length === 0 }
verificar(resumen(V2, { cambios: [{ operacion: 'eliminar', objetivo: ['R4'] }, { operacion: 'sustituir', objetivo: ['S5'] }, { operacion: 'sustituir', objetivo: ['S6'] }, { operacion: 'reformular', objetivo: ['S6'] }] }) === 'eliminar:R4,reformular:S6|gen=S5+S6:dependencia|men=S5(puntaje),S6(puntaje)|n=9'
  && sinGenerar({ cambios: [{ operacion: 'mover', objetivo: ['R7'], destino: { antesDe: 'R6' } }, { operacion: 'actualizar', objetivo: ['S4'] }] }) && lineaAlcance(REAL.cambios) === 'eliminar:R4|sustituir:S4|sustituir:S5|sustituir:S6',
  '16h. Plan saneado antes de generar: zonas solicitadas y de dependencia sobre el mismo rango → UNA zona, sin duplicados ni traslapes; mover con renumeración mencionada no genera nada')

// 17. Intención: consecuencia explícita frente a modificación real; restricciones de las zonas combinadas
const SIN: OpcionesPlan = {}
const amb16 = (a: AlcanceEdicion) => { const d = planificarEdicion(V2, a, null, SIN); return d.via === 'aclaracion' ? `${d.motivo}:${d.objetivos.join(',')}` : resumen(V2, a, SIN) }
verificar(amb16(REAL) === 'dependencia_o_contenido:R4,S4' && amb16({ cambios: [{ operacion: 'eliminar', objetivo: ['R4'] }, { operacion: 'sustituir', objetivo: ['S6'] }] }) === 'dependencia_o_contenido:R4,S6'
  && amb16({ cambios: [{ operacion: 'eliminar', objetivo: ['R4'] }, { operacion: 'actualizar', objetivo: ['S4', 'S5', 'S6'] }] }) === 'eliminar:R4|gen=S5+S6:dependencia|men=S4(renumeracion),S5(puntaje),S6(puntaje)|n=9'
  && resumen(V2, REAL) === 'eliminar:R4|gen=S5+S6:dependencia|men=S4(renumeracion),S5(puntaje),S6(puntaje)|n=9'
  && mensajeDeDecision(planificarEdicion(V2, REAL, null, SIN), m2) === 'Puedo hacer ese cambio y ajustar automáticamente la numeración, el puntaje y la escala, conservando sus criterios. ¿También quieres cambiar el contenido de «📊 PUNTAJE»?'.replace('«📊 PUNTAJE»', '«✏️ REACTIVOS»') + ' Responde «solo ajústalo» o dime qué cambio quieres.'
  && conservacionExplicita('Elimina la 4. Conserva exactamente igual el contenido de las demás preguntas') && !conservacionExplicita('Elimina la 4 y cambia la escala'),
  '17a. «actualizar» = consecuencia (siempre); «sustituir/corregir» sobre la envolvente se absorbe SOLO con conservación explícita (caso real R16); sin ella → aclaración específica, nunca absorción silenciosa')
const pc = plan(planificarEdicion(V2, { cambios: [{ operacion: 'eliminar', objetivo: ['R4'] }, { operacion: 'reformular', objetivo: ['S6'] }] }, null, CONSERVA))!
const gz = pc.generar[0]
const u5 = m2.unidades.find((u) => u.id === 'S5')!, u6 = m2.unidades.find((u) => u.id === 'S6')!
const zonaCombinada = V2.slice(gz.inicio, gz.fin)
const reformada = escala16(zonaCombinada).replace('Excelente. Domina el concepto de fracciones equivalentes y lo aplica con seguridad.', 'Sobresaliente. Resuelve con autonomía problemas de equivalencia en contextos variados.')
const conS5Alterado = reformada.replace('Cada reactivo correcto vale 1 punto.', 'Cada respuesta acertada otorga 1 punto.')
verificar(pc.generar.length === 1 && gz.inicio === u5.inicio && gz.fin >= u6.fin - 1 && gz.solicitadas?.length === 1 && gz.solicitadas[0].inicio > u6.inicio && gz.solicitadas[0].fin <= gz.fin && gz.solicitadas[0].inicio > u5.fin && gz.motivo === 'dependencia'
  && 'texto' in ensamblarEdicion(V2, pc, { [gz.unidad]: reformada }) && mot(ensamblarEdicion(V2, pc, { [gz.unidad]: conS5Alterado })) === 'criterios_de_escala'
  && zonasParaPrompt(V2, pc).zonas[0].indicacion.includes('En «📈 ESCALA DE DESEMPEÑO» aplica además la instrucción del maestro (reformular)'),
  '17b. Zonas combinadas: la zona final es la ya autorizada (nunca mayor); la petición libera SOLO la escala (sus descripciones pueden cambiar); la parte de puntaje conserva sus restricciones (alterarla se rechaza)')

// 18. Corrección conversacional de defectos detectados (ronda 16, pruebas 6 y 7)
const V6 = F('r16-t6-ampliado-r10-opciones-equivalentes-4.txt')
const m6 = mapaDelDocumento(V6)
const P7: AlcanceEdicion = { cambios: [{ operacion: 'corregir', objetivo: ['R10'], aspecto: 'opciones' }, { operacion: 'corregir', objetivo: ['R10'], aspecto: 'explicacion' }] }
const p7 = plan(planificarEdicion(V6, P7, null, CONSERVA))!
const z10 = m6.unidades.find((u) => u.id === 'R10')!.zonas!
const R10Z = V6.slice(z10[0].inicio, z10[0].fin)
const R10OK = R10Z.replace('d) 2/4', 'd) 2/5')
const K10OK = 'PREGUNTA 10 — Respuesta correcta: b) 1/2\nPara simplificar 3/6 se divide numerador y denominador entre 3: 3÷3 = 1 y 6÷3 = 2, lo que da 1/2. Las opciones a) 1/3, c) 2/3 y d) 2/5 no representan la misma cantidad que 3/6.'
const fr7 = (r: string, k: string) => ensamblarEdicion(V6, p7, { R10: r, 'R10.clave': k })
const ok7 = fr7(R10OK, K10OK)
const t18 = 'texto' in ok7 ? ok7.texto : ''
verificar(m6.defectos.map((x) => `${x.reactivo}.${x.defecto}`).join() === '10.opciones_equivalentes' && p7.cambios.length === 1 && lineaAlcance(p7.cambios) === 'corregir:R10#opciones+explicacion' && p7.fusiones.join() === 'R10#explicacion→R10#opciones'
  && p7.generar.map((g) => g.unidad).join() === 'R10,R10.clave' && JSON.stringify(p7.permitidos) === '{"10":["opciones","explicacion"]}' && JSON.stringify(p7.defectos) === '[{"numero":10,"solicitados":["opciones_equivalentes"],"previos":["opciones_equivalentes"]}]',
  '18a. Prueba 7 real (corregir R10: opciones + explicación): UNA operación lógica con ese conjunto de aspectos; zonas de R10 y su clave; el defecto detectado de R10 queda como objetivo')
const ind = zonasParaPrompt(V6, p7).zonas.find((z) => z.id === 'R10')!.indicacion
verificar(ind.includes('opciones equivalentes (las opciones b) y d) representan el mismo valor') && ind.includes('conserva exactamente el enunciado, la respuesta correcta (su letra y el texto de esa opción)'),
  '18b. La generación recibe el defecto descrito por la auditoría (b) y d) equivalentes) y lo que debe conservar (enunciado y respuesta b) 1/2)')
verificar(!!t18 && !residualesDe(t18).length && Array.from({ length: 12 }, (_, i) => i + 1).filter((k) => k !== 10).every((k) => zonaSinNumero(t18, k) === zonaSinNumero(V6, k)) && ['S1', 'S2', 'S3', 'S5', 'S6'].every((id) => seccion(t18, id) === seccion(V6, id)) && residualesDe(V6).some((x) => x.reactivo === 10),
  '18c. Corrección válida: el defecto de R10 desaparece; los otros once reactivos, encabezado, propósito, instrucciones, puntaje y escala idénticos; la versión anterior conserva su advertencia')
verificar(mot(fr7(R10OK.replace('Una receta necesita', 'Una receta pide'), K10OK)) === 'contexto_modificado' && mot(fr7(R10OK, K10OK.replace('Respuesta correcta: b) 1/2', 'Respuesta correcta: d) 2/5'))) === 'claves'
  && mot(fr7(R10OK.replace('b) 1/2', 'b) 2/4').replace('d) 2/5', 'd) 1/2'), K10OK.replace('b) 1/2', 'b) 2/4'))) === 'claves' && mot(fr7(R10Z, K10OK)) === 'defecto_persistente'
  && mot(fr7(R10OK.replace('c) 2/3', 'c) 1/2'), K10OK)) === 'defecto_persistente',
  '18d. Restricciones del conjunto: cambiar el enunciado, la letra correcta o el texto de la opción correcta se rechaza; si el defecto persiste (o se crea otro en R10) → documento vigente')
const sinNumero = plan(planificarEdicion(V6, { cambios: [{ operacion: 'corregir', objetivo: ['R10'] }] }, null, CONSERVA))!
verificar(sinNumero.generar.map((g) => `${g.unidad}`).join() === 'R10,R10.clave' && JSON.stringify(sinNumero.permitidos) === '{"10":["opciones","clave","explicacion"]}' && sinNumero.defectos.map((d) => d.numero).join() === '10'
  && mapaCompacto(m6).includes('R10 «Una receta necesita 3/6 de') && mapaCompacto(m6).includes('⚠ opciones equivalentes') && mapaCompacto(m6).includes('⚠ = posible error detectado por la aplicación'),
  '18e. «Corrige el error que detectaste» (corregir R10 sin aspecto): los aspectos salen del defecto comprobado (opciones, respuesta y explicación; enunciado conservado); el mapa de Nivel0 marca R10 con ⚠')
const ERR = F('actividad-suma-fracciones-con-errores.txt')
const mErr = mapaDelDocumento(ERR)
verificar(mErr.defectos.map((x) => `${x.reactivo}.${x.defecto}`).join() === '2.multiples_correctas,5.clave_incorrecta,6.multiples_correctas'
  && mensajeDeDecision(planificarEdicion(ERR, { cambios: [] }), mErr) === 'Detecté posibles errores en las preguntas 2, 5 y 6. ¿Cuál quieres que corrija, o las corrijo todas?',
  '18f. Varios defectos y alcance ambiguo → aclaración breve que los nombra; sin generar')
const todos = plan(planificarEdicion(ERR, { cambios: [{ operacion: 'corregir', objetivo: ['R2', 'R5', 'R6'] }] }))!
const rTodos = aplicarEdicion(ERR, todos)
const soloR5 = editar(ERR, { cambios: [{ operacion: 'corregir', objetivo: ['R5'] }] })
const tR5 = textoDe(soloR5.r)!
verificar(todos.defectos.map((d) => d.numero).join() === '2,5,6' && todos.corregidos.join() === '5' && todos.generar.length === 0 && [...new Set(todos.parches.map((p) => p.unidad))].join() === 'R2,R5,R6'
  && 'texto' in rTodos && !rTodos.residuales.length && [1, 3, 4].every((k) => zonaSinNumero(rTodos.texto, k) === zonaSinNumero(ERR, k))
  && !!tR5 && soloR5.p!.generar.length === 0 && 'residuales' in soloR5.r! && JSON.stringify(soloR5.r.residuales) === JSON.stringify([{ reactivo: 2, defecto: 'multiples_correctas' }, { reactivo: 6, defecto: 'multiples_correctas' }]),
  '18g. Corregir todos: la clave de R5 (V3-A) y las opciones de R2 y R6 (V3-B programática) se corrigen SIN generación; ningún residual queda; R1, R3 y R4 intactos. Corregir solo R5: los residuales no relacionados (R2, R6) siguen en la versión nueva')
verificar(amb16({ cambios: [{ operacion: 'eliminar', objetivo: ['R4'] }, { operacion: 'corregir', objetivo: ['R4'], aspecto: 'opciones' }] }).startsWith('objetivos_superpuestos')
  && planificarEdicion(V6, { cambios: [{ operacion: 'corregir', objetivo: ['R10'], aspectos: ['opciones', 'explicacion'] }, { operacion: 'mover', objetivo: ['R10'], destino: { antesDe: 'R9' } }] }).via === 'aclaracion',
  '18h. Conflictos reales siguen rechazándose antes de generar (eliminar y corregir el mismo reactivo; mover y corregir)')

// 19. Opciones protegidas, defectos sin categoría y validación proporcional
const P7P: AlcanceEdicion = { cambios: [{ operacion: 'corregir', objetivo: ['R10'], aspectos: ['opciones', 'explicacion'], opciones_protegidas: ['a', 'c'] }] }
const p7p = plan(planificarEdicion(V6, P7P, null, CONSERVA))!
const conP = (r: string, k: string) => mot(ensamblarEdicion(V6, p7p, { R10: r, 'R10.clave': k }))
verificar(JSON.stringify(p7p.protegidas) === '{"10":["a","c"]}' && conP(R10OK, K10OK) === 'ok' && conP(R10OK.replace('a) 1/3', 'a) 1/4'), K10OK) === 'opciones_protegidas'
  && zonasParaPrompt(V6, p7p).zonas[0].indicacion.includes('Conserva exactamente las opciones a) y c)')
  && JSON.stringify(normalizarAlcance([{ operacion: 'corregir', objetivo: ['R10'], aspecto: 'opciones', opciones_protegidas: ['a'] }, { operacion: 'corregir', objetivo: ['R10'], aspecto: 'explicacion', opciones_protegidas: ['c'] }], m6).cambios[0].opciones_protegidas) === '["a","c"]',
  '19a. Opciones protegidas: conservar a) y c) se comprueba en la generación parcial (cambiar a) se rechaza); llegan al prompt; se unen al fusionar aspectos')
verificar(amb16({ cambios: [] }) === 'sin_objetivo:' && (() => { const d = planificarEdicion(V6, { cambios: [{ operacion: 'corregir', objetivo: ['R10'], aspectos: ['opciones', 'explicacion'], opciones_protegidas: ['d'] }] }, null, SIN); const libre = planificarEdicion(V6, { cambios: [{ operacion: 'corregir', objetivo: ['R10'], opciones_protegidas: ['d'] }] }, null, SIN); return d.via === 'aclaracion' && d.motivo === 'restricciones_incompatibles' && libre.via === 'parches' })()
  && (() => { const d = planificarEdicion(V6, { cambios: [{ operacion: 'corregir', objetivo: ['R10'], opciones_protegidas: ['e'] }] }, null, SIN); return d.via === 'aclaracion' && d.motivo === 'opcion_protegida_inexistente' })(),
  '19b. Protecciones imposibles de cumplir (proteger d) sin autorizar la respuesta b), su equivalente) o una opción inexistente → aclaración ANTES de generar; si la respuesta sí está autorizada, se puede corregir')
const pErrP = plan(planificarEdicion(ERR, { cambios: [{ operacion: 'corregir', objetivo: ['R2'] }] }))!
const cambiadas = (() => { const t = aplicarParches(ERR, pErrP.parches); const a = estructuraDe(ERR).reactivos[1], b = estructuraDe(t).reactivos[1]; return [...a.opciones].filter(([l, o]) => b.opciones.get(l)?.texto !== o.texto).map(([l]) => l) })()
const pErrP2 = plan(planificarEdicion(ERR, { cambios: [{ operacion: 'corregir', objetivo: ['R2'], opciones_protegidas: cambiadas } as never] }))
verificar(pErrP.generar.length === 0 && cambiadas.length === 1 && (pErrP2 === null || (pErrP2.generar.some((g) => g.numero === 2) && !pErrP2.parches.some((p) => p.unidad === 'R2'))),
  '19c. Reparación determinista que tocaría una opción protegida → no se aplica; la corrección pasa a generación (o aclaración), nunca altera la opción protegida')
const DESCONOCIDO = V6.replace('a) 1/3\nb) 1/2', 'a) 1/0\nb) 1/2')
verificar(mapaDelDocumento(DESCONOCIDO).defectos.some((x) => x.reactivo === 10 && x.defecto === 'denominador_cero')
  && (() => { const d = planificarEdicion(DESCONOCIDO, { cambios: [{ operacion: 'corregir', objetivo: ['R10'] }] }, null, SIN); return d.via === 'aclaracion' && d.motivo === 'defecto_sin_alcance' && mensajeDeDecision(d, mapaDelDocumento(DESCONOCIDO))!.startsWith('Detecté un posible error en la pregunta 10, pero no puedo determinar con seguridad qué parte corregir.') })()
  && plan(planificarEdicion(DESCONOCIDO, { cambios: [{ operacion: 'corregir', objetivo: ['R10'], aspecto: 'opciones' }] }, null, SIN))?.generar.map((g) => g.unidad).join() === 'R10,R10.clave',
  '19d. Defecto sin categoría reconocida (denominador cero): sin aspectos explícitos → aclaración específica, nunca el reactivo completo; con aspectos explícitos, se respetan')
// Un reactivo con dos defectos: opciones equivalentes (solicitado) y una operación incorrecta en la explicación (NO autorizada).
const DOS = V6.replace('3÷3 = 1 y 6÷3 = 2', '3÷3 = 1 y 6÷3 = 3')
const pDos = plan(planificarEdicion(DOS, { cambios: [{ operacion: 'corregir', objetivo: ['R10'], aspecto: 'opciones' }] }, null, SIN))!
const zDos = mapaDelDocumento(DOS).unidades.find((u) => u.id === 'R10')!.zonas!
const kDos = DOS.slice(zDos[1].inicio, zDos[1].fin)
const conDos = (r: string) => { const x = ensamblarEdicion(DOS, pDos, Object.fromEntries(pDos.generar.map((g) => [g.unidad, g.unidad === 'R10' ? r : kDos]))) ; return 'texto' in x ? `ok:${x.residuales.filter((y) => y.reactivo === 10).map((y) => y.defecto).join('+')}` : x.motivo }
verificar(mapaDelDocumento(DOS).defectos.filter((x) => x.reactivo === 10).map((x) => x.defecto).sort().join() === 'opciones_equivalentes,operacion_incorrecta' && JSON.stringify(pDos.defectos) === '[{"numero":10,"solicitados":["opciones_equivalentes"],"previos":["opciones_equivalentes","operacion_incorrecta"]}]'
  && conDos(R10OK) === 'ok:operacion_incorrecta' && conDos(R10Z) === 'defecto_persistente' && conDos(R10OK.replace('c) 2/3', 'c) 2/5')) === 'defecto_persistente' && conDos(R10OK.replace('c) 2/3', 'c) 3/0')) === 'defecto_nuevo',
  '19e. Validación proporcional: corregir solo las opciones de R10 resuelve el defecto solicitado aunque R10 conserve otro defecto previo NO autorizado (queda como residual); si el solicitado persiste (también como otra pareja equivalente) o aparece uno de otro tipo (denominador cero) → documento vigente')

// 20. Contexto de generación compacto (historial sin versiones completas redundantes)
const BASE16 = F('r16-t1-examen-claves-agrupadas-pregunta-mayusculas-4.txt')
const PREF = 'Para todo lo que hagamos usa números pequeños y lenguaje sencillo.'
const LARGA = 'Claro. ' + 'Te explico con calma cómo pensar las fracciones equivalentes. '.repeat(20)
const u = (c: string) => ({ role: 'user', content: c }), a = (c: string) => ({ role: 'assistant', content: c })
const H16 = [u(PREF), a(LARGA), u('Elabora un examen de fracciones equivalentes'), a(BASE16), u('Cambia la pregunta 7'), a(BASE16.replace('¿Cuál de estas parejas', '¿Qué pareja')), u('Aumenta la dificultad de la 3 y la 5'), a(V2), u('Elimina la 4'), a(V2), u('Mejora las instrucciones'), a(V2), u('Agrega tres preguntas'), a(V6)]
const est = (n: number) => Math.round(n / 4)
const h7 = historialParaGeneracion(H16, { id: 'x', texto: V6 } as never)
const textoH7 = h7.historial.map((x) => x.content).join('\n')
verificar(h7.historial.length === H16.length && h7.historial.filter((x) => x.role === 'user').every((x, i) => x.content === H16.filter((y) => y.role === 'user')[i].content)
  && textoH7.includes('[DOCUMENTO VIGENTE: «📝 EXAMEN»') && (textoH7.match(/\[DOCUMENTO ANTERIOR: «📝 EXAMEN»\]/g) ?? []).length === 5 && !textoH7.includes('Lupita cortó') && h7.historial[1].content === LARGA,
  '20a. Historial para generación: mensajes del docente y respuestas conversacionales COMPLETOS (también fuera de los últimos seis turnos); solo las versiones completas → referencia; la vigente señalada, no repetida')
const completo = historialParaGeneracion(H16, { id: 'x', texto: V6 } as never, { conservarVersiones: true })
verificar(completo.historial === H16 && completo.caracteresAntes === completo.caracteresDespues && JSON.stringify(compactarHistorialConReferente(H16, { id: 'x', texto: V6 } as never)) === JSON.stringify(H16.map((x) => (x.role === 'assistant' && x.content === V6 ? { ...x, content: '[DOCUMENTO ACTIVO: «📝 EXAMEN» — ver «DOCUMENTO ACTIVO» en el contexto]' } : x.role === 'assistant' && x.content.length > 3000 ? { ...x, content: '[DOCUMENTO ANTERIOR: «📝 EXAMEN»]' } : x))),
  '20b. Referencia a una versión anterior → historial completo (sin sustituirla por la vigente); Nivel0 conserva exactamente su compactación de siempre')
const porPrueba = ([[4, 6], [5, 8], [6, 10], [7, 14]] as const).map(([n, k]) => { const r = historialParaGeneracion(H16.slice(0, k), { id: 'x', texto: k === 14 ? V6 : V2 } as never); return `P${n}:${est(r.caracteresAntes)}→${est(r.caracteresDespues)}` })
console.info(`   · historial estimado por prueba (tokens ≈ caracteres/4): ${porPrueba.join(' · ')}`)
verificar(porPrueba.every((x) => { const [, a2, b2] = x.match(/:(\d+)→(\d+)/)!.map(Number); return b2 < a2 * 0.2 }),
  '20c. Pruebas 4–7 de la ronda 16 (historial reconstruido con los fixtures reales): el historial de la generación baja más de 80 % en todas')

// 21. Instrucciones de zona derivadas del plan y de la estructura (ronda 17, 14:17)
const V7 = readFileSync('scripts/fixtures/ediciones/r17-t1-v7-sustituir-r10-mercado-4.txt', 'utf8')
const SOL17 = 'Sustituye únicamente la pregunta 10 por una situación práctica de fracciones equivalentes relacionada con la compra de fruta en el mercado. Incluye cuatro opciones, una sola respuesta correcta y su explicación. Conserva exactamente igual todo lo demás.'
const plan17 = (cambio: Record<string, unknown>) => { const d = planificarEdicion(V7, { cambios: [{ objetivo: ['R10'], ...cambio }] } as never); return d.via === 'parches' ? d.plan : null }
const indicaciones = (plan: ReturnType<typeof plan17>) => Object.fromEntries(zonasParaPrompt(V7, plan!).zonas.map((z) => [z.id, z.indicacion]))
const ps = plan17({ operacion: 'sustituir' })!
const is = indicaciones(ps)
const prompt17 = construirPromptParcial(SOL17, zonasParaPrompt(V7, ps))
verificar(ps.generar.map((g) => g.unidad).join() === 'R10,R10.clave' && is['R10.clave'].includes('Empieza exactamente con «PREGUNTA 10 — Respuesta correcta:»') && is['R10.clave'].includes('opciones NUEVAS') && !is['R10.clave'].includes('(10.)') && !is['R10.clave'].includes('NO cambia')
  && is.R10.includes('SIN su respuesta') && is.R10.includes('debe corresponder a las opciones que escribas aquí') && !prompt17.includes('se muestra como contexto y NO cambia'),
  '21a. Sustituir un reactivo con clave agrupada (v7, solicitud real de las 14:17): la clave sigue su encabezado real «PREGUNTA 10 — Respuesta correcta:», sin «(10.)», y corresponde a las opciones NUEVAS')
const pcl = plan17({ operacion: 'corregir', aspectos: ['clave'] })
const po = plan17({ operacion: 'reformular', aspectos: ['opciones'] })
const pe = plan17({ operacion: 'reformular', aspectos: ['explicacion'] })
const pq = plan17({ operacion: 'reformular', aspectos: ['enunciado'] })
const ic = pcl && indicaciones(pcl), io = po && indicaciones(po), ie = pe && indicaciones(pe), iq = pq && indicaciones(pq)
console.info(`   · zonas: clave=${pcl?.generar.map((g) => g.unidad)} opciones=${po?.generar.map((g) => g.unidad)} explicacion=${pe?.generar.map((g) => g.unidad)} enunciado=${pq?.generar.map((g) => g.unidad)}`)
verificar(!!ic && !!ic['R10.clave'] && ic['R10.clave'].includes('opciones actuales') && !ic['R10.clave'].includes('NUEVAS') && ic['R10.clave'].includes('«PREGUNTA 10 — Respuesta correcta:»')
  && !!io && io['R10.clave'].includes('la respuesta correcta se conserva') && !io['R10.clave'].includes('NUEVAS') && !io.R10.includes('debe corresponder')
  && !!ie && !!ie['R10.clave'] && ie['R10.clave'].includes('Conserva literalmente su primer renglón «PREGUNTA 10 — Respuesta correcta: b) 1/2»')
  && !!iq && Object.values(iq).every((t) => !t.includes('NUEVAS')),
  '21b. Cada caso con su instrucción: corregir la respuesta (opciones actuales), solo opciones (cambian los distractores; la respuesta correcta se conserva, como exige el validador), solo explicación (renglón de la respuesta literal), solo enunciado (opciones intactas)')
const pcomb = planificarEdicion(V7, { cambios: [{ operacion: 'sustituir', objetivo: ['R10'] }, { operacion: 'corregir', objetivo: ['R9'], aspectos: ['clave'] }] } as never)
const icomb = pcomb.via === 'parches' ? indicaciones(pcomb.plan) : {} as Record<string, string>
verificar(pcomb.via === 'parches' && icomb['R10.clave']?.includes('opciones NUEVAS') && icomb['R9.clave']?.includes('opciones actuales') && !icomb['R9.clave'].includes('NUEVAS') && icomb['R9.clave'].includes('«PREGUNTA 9 — Respuesta correcta:»'),
  '21b2. Operación combinada (sustituir R10 + corregir la respuesta de R9): cada clave recibe la instrucción de su propio alcance')
const INTER = F('actividad-resta-fracciones.txt')
const di = planificarEdicion(INTER, { cambios: [{ operacion: 'sustituir', objetivo: ['R2'] }] } as never)
const ii = di.via === 'parches' ? zonasParaPrompt(INTER, di.plan).zonas : []
verificar(ii.length === 1 && ii[0].id === 'R2' && ii[0].indicacion.includes('con su respuesta correcta y su explicación como la actual') && !ii[0].indicacion.includes('.clave'),
  '21c. Claves intercaladas: una sola zona por reactivo, con su respuesta y explicación junto a la pregunta (sin zona de clave ni encabezado supuesto)')
// Validador sobre v7: lo autorizado se ensambla exacto; las claves inválidas se rechazan con detalle estructural y sin contenido.
const R17 = '10. En el mercado, Ana compró 2/4 de kilo de uvas y Luis compró una cantidad equivalente. ¿Cuál de las siguientes cantidades compró Luis?\n\na) 1/4 de kilo\nb) 4/8 de kilo\nc) 3/4 de kilo\nd) 5/8 de kilo'
const K17 = 'PREGUNTA 10 — Respuesta correcta: b) 4/8 de kilo\nAl multiplicar numerador y denominador de 2/4 por 2 se obtiene 4/8: 2×2 = 4 y 4×2 = 8. Las otras opciones representan cantidades distintas.'
const ensamblar17 = (r: string, k: string): { motivo: string; detalle?: string } | { texto: string } => { const sep = separarZonas(`@@ZONA:R10@@\n${r}\n@@ZONA:R10.clave@@\n${k}`, ps); return 'motivo' in sep ? sep : ensamblarEdicion(V7, ps, sep.fragmentos) }
const ok17 = ensamblar17(R17, K17)
const zs = ps.generar
verificar('texto' in ok17 && ok17.texto === V7.slice(0, zs[0].inicio) + R17 + V7.slice(zs[0].fin, zs[1].inicio) + K17 + V7.slice(zs[1].fin),
  '21d. Fragmento válido: ensamblado byte a byte (todo lo no autorizado idéntico)')
const casos17: [string, string, string, string][] = [
  ['respuesta en la zona de la pregunta', R17 + '\n\nRespuesta correcta: b) 4/8 de kilo', K17, 'regla=seccion'],
  ['letra inexistente', R17, K17.replace('b) 4/8', 'e) 4/8'), 'regla=letra_inexistente'],
  ['clave sin letra', R17, K17.replace('b) 4/8 de kilo', '4/8 de kilo'), 'regla=sin_letra'],
  ['numeración duplicada', R17, K17.replace('PREGUNTA 10 — ', '10. PREGUNTA 10 — '), 'cualquiera'],
]
const detalles = casos17.map(([n, r, k, regla]) => { const x = ensamblar17(r, k); return { n, ok: 'motivo' in x && (regla === 'cualquiera' ? ['claves', 'estructura'].includes(x.motivo) : x.motivo === 'claves' && !!x.detalle?.includes(regla)) && !/kilo|uvas|Ana|mercado/.test(x.detalle ?? ''), d: 'motivo' in x ? `${x.motivo} ${x.detalle ?? ''}` : 'ensamblado' } })
for (const d of detalles) console.info(`   · ${d.n}: ${d.d}`)
verificar(detalles.every((d) => d.ok), '21e. Claves inválidas → rechazo seguro «claves» con la regla específica e indicadores estructurales (cantidades, secciones, letras), sin texto del reactivo')

// 22. Calidad verificable: generación, validación y reparación con los mismos criterios
{
  const enCriterios = CRITERIOS_CALIDAD.flatMap((c) => [...c.defectos])
  verificar(catalogoCubierto() && enCriterios.every((d) => (DEFECTOS_RESIDUALES as readonly string[]).includes(d)) && new Set(enCriterios).size === enCriterios.length && !DEFECTOS_FUERA_DE_CRITERIOS.some((d) => enCriterios.includes(d)),
    '22a. Catálogo único: cada defecto que detectan los motores (DEFECTOS_RESIDUALES) tiene exactamente un criterio de generación o una exclusión explícita (V4)')
  const textos = CRITERIOS_CALIDAD.map((c) => c.texto).join(' ')
  verificar(/2\/4 y 1\/2; 0\.5, 50 % y 1\/2/.test(textos) && /Exactamente una opción correcta/.test(textos) && /nunca descarta como incorrecta una opción que también es válida/.test(textos) && /distractores son errores plausibles/.test(textos) && /da EXACTAMENTE el total, sin redondeos/.test(textos) && /de 0 al total, sin huecos ni traslapes/.test(textos) && /conversión proporcional/.test(textos) && /Nunca cambies una escala que pidió el docente/.test(textos)
    && /No la impongas a preguntas abiertas, rúbricas, planeaciones ni otros recursos/.test(BLOQUE_CALIDAD_VERIFICABLE) && /nivel, grado, fase, propósito y contexto curricular/.test(BLOQUE_CALIDAD_VERIFICABLE),
    '22b. Los 8 principios: opciones distintas (fracción, decimal, porcentaje), una correcta, coherencia sin justificar como incorrecta una válida, operaciones y distractores, puntaje y escala, alcance por tipo de material y contexto curricular')
  const veces = SISTEMA_CHAT_ESTATICO.split(BLOQUE_CALIDAD_VERIFICABLE).length - 1
  console.info(`   · bloque en la parte cacheable: ${BLOQUE_CALIDAD_VERIFICABLE.length} caracteres (≈ ${Math.round(BLOQUE_CALIDAD_VERIFICABLE.length / 4)} tokens estimados)`)
  verificar(veces === 1 && SISTEMA_CHAT_ESTATICO.indexOf(BLOQUE_CALIDAD_VERIFICABLE) > SISTEMA_CHAT_ESTATICO.indexOf('CUESTIONARIO (pidió un cuestionario)'),
    '22c. El bloque va UNA vez en el sistema estático (cacheable), junto a los formatos de examen, actividad y cuestionario')
  // Fase 3: calidad preventiva del contenido dentro del MISMO bloque (sin otro sistema de instrucciones).
  {
    const contenido = CRITERIOS_CALIDAD.find((c) => c.id === 'contenido')!
    const parteContenido = BLOQUE_CALIDAD_VERIFICABLE.slice(0, BLOQUE_CALIDAD_VERIFICABLE.indexOf('Reactivos —'))
    verificar(!!contenido && criterioDeDefecto('afirmacion_dudosa') === contenido && conteoPorCriterio([{ defecto: 'afirmacion_dudosa' }]) === 'contenido:1' && !DEFECTOS_FUERA_DE_CRITERIOS.includes('afirmacion_dudosa')
        && parteContenido.includes(contenido.texto) && /de preescolar a secundaria y en cualquier campo formativo/.test(parteContenido) && BLOQUE_CALIDAD_VERIFICABLE.split(contenido.texto).length === 2
        && ['término preciso', 'acontecimientos relacionados', 'atribuyas un hecho a quien no lo hizo', 'causas son las correctas', 'generalización', 'interpretaciones e hipótesis', 'cambia con el tiempo', 'sin sembrar dudas sobre lo bien establecido', 'respalda datos, no su interpretación', 'simplificación para el grado', 'ortografía'].every((f) => contenido.texto.includes(f))
        && /Cada distractor es plausible e inequívocamente incorrecto/.test(BLOQUE_CALIDAD_VERIFICABLE)
        && !/acatempan|c[oó]rdoba|iturbide|evapora|liofiliz|sublima|colón|dinosaur|asteroide|5 de mayo|fracci[oó]n/i.test(contenido.texto),
      '22g. Fase 3: el principio de contenido (exactitud, término, causalidad, hechos/interpretaciones/hipótesis, prudencia sin dudas artificiales, evidencia, grado, ortografía) va UNA vez en el bloque existente, para todo nivel y campo, ligado al defecto que señala la revisión (afirmacion_dudosa), sin reglas de los casos del corpus')
    console.info(`   · bloque completo: ${BLOQUE_CALIDAD_VERIFICABLE.length} caracteres (contenido ${contenido.texto.length})`)
  }
  const pAnexo = construirPromptAnexo(V7, 'Agrega tres', { existentes: 12, cantidad: 3, modo: 'agrupada', tituloClaves: '🔑 CLAVE DE RESPUESTAS CON EXPLICACIONES', tituloPuntaje: null })
  const pReactivo = construirPromptParcial('x', zonasParaPrompt(V7, ps))
  const dS = planificarEdicion(V7, { cambios: [{ operacion: 'reformular', objetivo: ['S3'] }] } as never)
  const pSeccion = dS.via === 'parches' ? construirPromptParcial('x', zonasParaPrompt(V7, dS.plan)) : ''
  verificar(pAnexo.includes('cumplir la CALIDAD VERIFICABLE del sistema') && pReactivo.includes('cumplen la CALIDAD VERIFICABLE del sistema') && !!pSeccion && !pSeccion.includes('CALIDAD VERIFICABLE') && !pAnexo.includes(BLOQUE_CALIDAD_VERIFICABLE) && !pReactivo.includes(BLOQUE_CALIDAD_VERIFICABLE),
    '22d. Anexo y zonas de reactivo remiten al bloque (sin repetirlo); una zona que no es reactivo (instrucciones) no lo menciona')
  const dC = planificarEdicion(V6, { cambios: [{ operacion: 'corregir', objetivo: ['R10'], aspectos: ['opciones', 'explicacion'] }] } as never)
  const iC = dC.via === 'parches' ? zonasParaPrompt(V6, dC.plan).zonas.find((z) => z.id === 'R10')?.indicacion ?? '' : ''
  verificar(iC.includes('Error detectado que debes corregir: opciones equivalentes') && iC.includes(`Criterio: ${criterioDeDefecto('opciones_equivalentes')!.texto}`),
    '22e. Corrección por zona: el defecto detectado llega con el MISMO criterio que la generación')
  const V9 = readFileSync('scripts/fixtures/ediciones/r18-t2-v9-anexo-r13-opciones-equivalentes.txt', 'utf8')
  const V8 = readFileSync('scripts/fixtures/ediciones/r18-t1-v8-sustituir-r10-manzanas.txt', 'utf8')
  const porMaterial = materiales.map((f) => residualesDe(F(f)))
  const total = conteoPorCriterio(porMaterial.flat())
  console.info(`   · 48 materiales reales: ${porMaterial.filter((r) => r.length).length} con defectos · por criterio ${total}`)
  verificar(conteoPorCriterio(residualesDe(V9)) === 'opciones_distintas:1' && conteoPorCriterio(residualesDe(V8)) === '-' && !total.includes('otro'),
    '22f. Telemetría por criterio sin contenido: R13 real (ronda 18) → opciones_distintas:1; v8 sin defectos; los 48 materiales reales sin defectos fuera del catálogo')
}

// 23. Renglón de la clave: conservación literal exigida por el validador (ronda 19, T3 real)
{
  const T2r = readFileSync('scripts/fixtures/ediciones/r19-t2-anexo-20-reparado.txt', 'utf8'), T3r = readFileSync('scripts/fixtures/ediciones/r19-t3-explicacion-r17.txt', 'utf8')
  const dE = planificarEdicion(T2r, { cambios: [{ operacion: 'corregir', objetivo: ['R17'], aspectos: ['explicacion'] }] } as never)
  const pE = dE.via === 'parches' ? dE.plan : null
  const g = pE!.generar[0]
  const realT3 = T3r.slice(g.inicio, T3r.length - (T2r.length - g.fin))
  const literal = realT3.replace('17. Respuesta: b) 1/3', '17. Respuesta: b')
  const ens = (frag: string) => { const sep = separarZonas(`@@ZONA:R17.clave@@\n${frag}`, pE!); return 'motivo' in sep ? sep : ensamblarEdicion(T2r, pE!, sep.fragmentos) }
  const rReal = ens(realT3), rLit = ens(literal)
  const iE = zonasParaPrompt(T2r, pE!).zonas[0].indicacion
  const dK = planificarEdicion(T2r, { cambios: [{ operacion: 'corregir', objetivo: ['R17'], aspectos: ['clave'] }] } as never)
  const iK = dK.via === 'parches' ? zonasParaPrompt(T2r, dK.plan).zonas.find((z) => z.id === 'R17.clave')!.indicacion : ''
  verificar(g.unidad === 'R17.clave' && 'motivo' in rReal && rReal.motivo === 'claves' && !!(rReal as { detalle?: string }).detalle?.includes('regla=renglon_modificado')
    && 'texto' in rLit && rLit.texto === T2r.slice(0, g.inicio) + literal + T2r.slice(g.fin)
    && iE.includes('Conserva literalmente su primer renglón «17. Respuesta: b»') && !iE.includes('texto de la opción correcta')
    && iK.includes('seguido solo de la letra de la opción correcta') && iK.includes('«17. Respuesta:»'),
    '23a. Solo explicación (T3 real): «Respuesta: b» → «b) 1/3» se rechaza (regla=renglon_modificado); con el renglón literal se ensambla byte a byte; la instrucción pide el renglón literal y, al corregir la respuesta, deriva el formato real (solo letra)')
  const dV = planificarEdicion(V7, { cambios: [{ operacion: 'corregir', objetivo: ['R10'], aspectos: ['clave'] }] } as never)
  const iV = dV.via === 'parches' ? zonasParaPrompt(V7, dV.plan).zonas.find((z) => z.id === 'R10.clave')!.indicacion : ''
  verificar(iV.includes('seguido de la letra y el texto de la opción correcta') && iV.includes('«PREGUNTA 10 — Respuesta correcta:»'),
    '23b. Documento cuya clave lleva letra y texto (v7): el formato derivado lo conserva')
}

// 24. Cambio de formato de un reactivo (prueba real 16:26, actividad de fracciones):
// incisos abiertos frente a opciones de selección y formato explícito del docente,
// limitado al reactivo y al formato pedidos; la clave sigue al formato.
{
  const R37 = readFileSync('scripts/fixtures/estructura/r37-t1-actividad-fracciones-4.txt', 'utf8')
  const seccionDePuntajeDe = (r: object) => ('texto' in r && typeof r.texto === 'string' ? seccionDePuntaje(r.texto) : null)
  const conMensaje = (t: string, a: AlcanceEdicion, mensaje: string, generado: string) => {
    const d = planificarEdicion(t, a, null, { mensaje })
    if (d.via !== 'parches') return { motivo: `sin_plan:${d.via}`, plan: null }
    const z = separarZonas(generado, d.plan)
    if ('motivo' in z) return { ...z, plan: d.plan }
    return { ...ensamblarEdicion(t, d.plan, z.fragmentos), plan: d.plan }
  }
  const S2: AlcanceEdicion = { cambios: [{ operacion: 'sustituir', objetivo: ['R2'] }] }
  const TABLA2 = '2. Completa la tabla escribiendo dos fracciones equivalentes a cada fracción.\n\nFracción | Equivalente 1 | Equivalente 2\n1/2 | | \n2/3 | | \n3/5 | | '
  const z2 = mapaDelDocumento(R37).unidades.find((u) => u.id === 'R2')!
  const t1 = conMensaje(R37, S2, 'Cambia el ejercicio 2 por uno de completar una tabla.', `@@ZONA:R2@@\n${TABLA2}`)
  // (separarZonas recorta el espacio final de la zona generada)
  verificar('texto' in t1 && t1.texto === R37.slice(0, z2.inicio) + TABLA2.trimEnd() + R37.slice(z2.fin) && JSON.stringify(t1.plan?.formatos) === JSON.stringify({ 2: { formato: 'tabla' } }),
    '24a. Actividad real: «Cambia el ejercicio 2 por uno de completar una tabla» se aplica; el resto del documento queda byte a byte y la autorización es solo para R2 y para «tabla»')
  const r2 = estructuraDe(R37).reactivos.find((r) => r.numero === 2)!
  const cuatro = '2. Observa cada par de fracciones y escribe si son equivalentes o no.\n\na) 1/3 y 2/6  →  ¿Son equivalentes? _______\n\nb) 3/4 y 6/9  →  ¿Son equivalentes? _______\n\nc) 2/5 y 4/10  →  ¿Son equivalentes? _______\n\nd) 5/6 y 10/12  →  ¿Son equivalentes? _______'
  const t2 = conMensaje(R37, S2, 'Cambia el ejercicio 2 por otro parecido.', `@@ZONA:R2@@\n${cuatro}`)
  verificar(sonIncisosAbiertos(r2) && 'texto' in t2 && !t2.plan?.formatos,
    '24b. Ejercicio abierto con incisos y sin clave (cada inciso con su espacio de respuesta): sus incisos no son opciones de selección; pueden cambiar de cantidad sin pedir formato')
  const MC = R37.replace(/2\. Observa[\s\S]*?(?=\n3\. )/, '2. ¿Qué fracción es equivalente a 1/2?\n\na) 2/4\nb) 2/3\nc) 3/5\n')
  const rMC = estructuraDe(MC).reactivos.find((r) => r.numero === 2)!
  const t3 = conMensaje(MC, S2, 'Cambia la pregunta 2 por otra.', '@@ZONA:R2@@\n2. ¿Qué fracción es equivalente a 2/3?\n\na) 4/6\nb) 3/4')
  const t3b = conMensaje(MC, S2, 'Cambia la pregunta 2 por otra.', `@@ZONA:R2@@\n${TABLA2}`)
  verificar(!sonIncisosAbiertos(rMC) && rMC.claves.length === 0 && 'motivo' in t3 && t3.motivo === 'opciones' && 'motivo' in t3b && t3b.motivo === 'opciones',
    '24c. Pregunta real de opción múltiple SIN clave: sigue protegida (no cambia su cantidad de opciones ni pasa a tabla sin que el docente lo pida)')
  const S7: AlcanceEdicion = { cambios: [{ operacion: 'sustituir', objetivo: ['R7'] }] }
  const t4 = conMensaje(R14, S7, 'Cambia la pregunta 7 por otra.', `@@ZONA:R7@@\n${R7N.replace('\nd) 9/12', '')}`)
  verificar('motivo' in t4 && t4.motivo === 'opciones', '24d. Examen con clave: cambiar la cantidad de opciones sin autorización se rechaza (como siempre)')
  const VF = '7. Indica si la afirmación es verdadera o falsa: 8/12 es una fracción equivalente a 2/3.\n\n( ) Verdadero     ( ) Falso\n\nRespuesta correcta: Verdadero\nExplicación: Se multiplica numerador y denominador de 2/3 por 4: 2×4 = 8 y 3×4 = 12, obteniendo 8/12.'
  const t5 = conMensaje(R14, S7, 'Cambia la pregunta 7 por una de verdadero o falso.', `@@ZONA:R7@@\n${VF}`)
  const t5b = conMensaje(R14, S7, 'Cambia la pregunta 7 por una de verdadero o falso.', `@@ZONA:R7@@\n${R7N}`)
  verificar('texto' in t5 && JSON.stringify(t5.plan?.formatos) === JSON.stringify({ 7: { formato: 'verdadero_falso' } }) && 'motivo' in t5b && t5b.motivo === 'formato',
    '24e. Cambio de formato explícito autorizado (examen, opción múltiple → verdadero o falso): se aplica; si el reactivo nuevo no tiene el formato pedido, se rechaza (formato)')
  const ambos: AlcanceEdicion = { cambios: [{ operacion: 'sustituir', objetivo: ['R7'] }, { operacion: 'sustituir', objetivo: ['R8'] }] }
  const dAmbos = planificarEdicion(R14, ambos, null, { mensaje: 'Cambia las preguntas 7 y 8 por unas de verdadero o falso.' })
  const t6 = conMensaje(R37, S2, 'Cambia el ejercicio 2 por uno de completar una tabla.', `@@ZONA:R2@@\n${TABLA2}\n\n3. Ejercicio agregado. _______`)
  verificar(dAmbos.via === 'parches' && !dAmbos.plan.formatos && 'motivo' in t6 && t6.motivo === 'estructura'
      && formatoSolicitado('Cambia la pregunta 3 por una tabla o por una de verdadero o falso') === null && formatoSolicitado('Agrega una tabla de puntaje') === null,
    '24f. La autorización no se extiende: con dos reactivos o dos formatos no hay permiso de formato; una zona que agrega o altera otros reactivos se rechaza (estructura)')
  const t7 = conMensaje(R14, S7, 'Cambia la pregunta 7 por una de verdadero o falso.', `@@ZONA:R7@@\n${VF.replace('Respuesta correcta: Verdadero', 'Respuesta correcta: c')}`)
  const t7b = conMensaje(R14, S7, 'Cambia la pregunta 7 por una de verdadero o falso.', `@@ZONA:R7@@\n${VF.replace(/\nExplicación:.*$/, '')}`)
  verificar('motivo' in t7 && t7.motivo === 'claves' && 'motivo' in t7b && t7b.motivo === 'explicaciones' && 'texto' in t5 && 'residuales' in t5 && !t5.residuales.length,
    '24g. Clave coherente tras la transformación: una letra sin opciones a las que apunte se rechaza; la explicación se conserva; la versión aceptada no deja residuales')
  const dZ = planificarEdicion(R14, S7, null, { mensaje: 'Cambia la pregunta 7 por una de verdadero o falso.' })
  const ind = dZ.via === 'parches' ? zonasParaPrompt(R14, dZ.plan).zonas.find((z) => z.id === 'R7')!.indicacion : ''
  verificar(ind.includes('verdadero o falso') && !ind.includes('la misma cantidad de opciones'), '24h. La instrucción de la zona pide el formato solicitado (no «la misma cantidad de opciones»)')

  // Clave agrupada (formato editorial estándar): examen real del Sistema Solar (7 reactivos, 16:20).
  const SS = readFileSync('scripts/fixtures/estructura/r37-t2-examen-sistema-solar-6.txt', 'utf8')
  const S3: AlcanceEdicion = { cambios: [{ operacion: 'sustituir', objetivo: ['R3'] }] }
  const PEDIDO = 'Cambia la pregunta 3 por una de verdadero o falso.'
  const P3 = '3. Indica si la afirmación es verdadera o falsa: Júpiter es el planeta más grande del Sistema Solar.   ( )\n\n( ) Verdadero     ( ) Falso'
  const C3 = '3. Respuesta correcta: Verdadero\nJúpiter es el planeta más grande del Sistema Solar; su masa equivale a más de dos veces la suma de todos los demás planetas juntos.'
  const t8 = conMensaje(SS, S3, PEDIDO, `@@ZONA:R3@@\n${P3}\n@@ZONA:R3.clave@@\n${C3}`)
  // Zonas del plan: el reactivo 3 y su entrada de la clave (respuesta y explicación).
  const zr3 = t8.plan?.generar.find((g) => g.unidad === 'R3'), zc3 = t8.plan?.generar.find((g) => g.unidad === 'R3.clave')
  const esperado = zr3 && zc3 ? SS.slice(0, zr3.inicio) + P3 + SS.slice(zr3.fin, zc3.inicio) + C3 + SS.slice(zc3.fin) : null
  const eA = estructuraDe(SS), eF = 'texto' in t8 ? estructuraDe(t8.texto) : null
  const igualesSalvo3 = !!eF && eA.reactivos.filter((r) => r.numero !== 3).every((r) => { const f = eF.reactivos.find((x) => x.numero === r.numero)!; return f.enunciado === r.enunciado && JSON.stringify([...f.opciones].map(([l, o]) => [l, o.texto])) === JSON.stringify([...r.opciones].map(([l, o]) => [l, o.texto])) && JSON.stringify(f.claves.map((c) => [c.letra, c.valor, c.seccion])) === JSON.stringify(r.claves.map((c) => [c.letra, c.valor, c.seccion])) })
  const r3 = eF?.reactivos.find((r) => r.numero === 3)
  verificar('texto' in t8 && t8.texto === esperado && JSON.stringify(t8.plan?.generar.map((g) => g.unidad)) === JSON.stringify(['R3', 'R3.clave']) && JSON.stringify(t8.plan?.formatos) === JSON.stringify({ 3: { formato: 'verdadero_falso' } }),
    '24i. Clave agrupada (examen real del Sistema Solar): solo cambian el reactivo 3 y su entrada en la clave; el resto del documento queda byte a byte')
  verificar(igualesSalvo3 && eF!.reactivos.map((r) => r.numero).join() === '1,2,3,4,5,6,7' && seccionDePuntajeDe(t8)?.texto === seccionDePuntaje(SS)?.texto
      && !!r3 && r3.opciones.size === 0 && r3.claves.length === 1 && r3.claves[0].seccion === 'clave' && r3.claves[0].letra === null && /Verdadero/.test(r3.claves[0].valor) && 'residuales' in t8 && !t8.residuales.length,
    '24j. Los otros seis reactivos y sus respuestas intactos; numeración 1–7 y puntaje idénticos; la clave nueva es coherente con verdadero o falso (sin letra, en la sección del docente) y sin residuales')
  const conLetra = conMensaje(SS, S3, PEDIDO, `@@ZONA:R3@@\n${P3}\n@@ZONA:R3.clave@@\n${C3.replace('Respuesta correcta: Verdadero', 'Respuesta correcta: d) Júpiter')}`)
  const sinClave = conMensaje(SS, S3, PEDIDO, `@@ZONA:R3@@\n${P3}\n@@ZONA:R3.clave@@\nJúpiter es el planeta más grande del Sistema Solar; su masa equivale a más de dos veces la suma de todos los demás planetas juntos.`)
  verificar('motivo' in conLetra && conLetra.motivo === 'claves' && 'motivo' in sinClave && !('texto' in sinClave),
    '24k. Clave agrupada incoherente con el nuevo formato (letra de una opción que ya no existe) o sin respuesta: rechazo seguro')

  // 25. Contenido del alumno sin soluciones no solicitadas (prueba real 17:32).
  const REAL_1732 = '2. Completa la tabla escribiendo la fracción equivalente que falta. Multiplica o divide el numerador y el denominador por el mismo número.\n\nFracción dada | Operación | Fracción equivalente\n1/2 | × 3 | ___/___\n2/3 | × 4 | ___/___\n15/20 | ÷ 5 | ___/___\n4/6 | ÷ 2 | ___/___\n3/5 | × 2 | ___/___\n\nRespuestas correctas:\n1/2 × 3 = 3/6\n2/3 × 4 = 8/12\n15/20 ÷ 5 = 3/4\n4/6 ÷ 2 = 2/3\n3/5 × 2 = 6/10\n\nExplicación: dos fracciones son equivalentes cuando al multiplicar o dividir el numerador y el denominador por un mismo número se obtiene la otra fracción.'
  const PIDE_TABLA = 'Cambia el ejercicio 2 por uno de completar una tabla.'
  const real = conMensaje(R37, S2, PIDE_TABLA, `@@ZONA:R2@@\n${REAL_1732}`)
  const limpio = REAL_1732.replace(/\n\nRespuestas correctas:[\s\S]*$/, '')
  const sinSol = conMensaje(R37, S2, PIDE_TABLA, `@@ZONA:R2@@\n${limpio}`)
  verificar('motivo' in real && real.motivo === 'respuestas_no_solicitadas' && 'texto' in sinSol && sinSol.texto.includes('Fracción dada | Operación') && !sinSol.texto.includes('Respuestas correctas'),
    '25a. Actividad real: la tabla con «Respuestas correctas:» y «Explicación:» no pedidas se rechaza; la misma tabla sin soluciones se aplica')
  const variantes = ['Respuesta correcta: 3/6', 'Solución: 3/6, 8/12, 3/4, 2/3 y 6/10', 'Soluciones:\n3/6, 8/12', '🔑 CLAVE DE RESPUESTAS\n3/6, 8/12', 'Clave de respuestas: 3/6, 8/12']
  // (el título «🔑 CLAVE DE RESPUESTAS» además abre una sección: lo detiene antes la validación de estructura)
  verificar(variantes.every((v) => { const r = conMensaje(R37, S2, PIDE_TABLA, `@@ZONA:R2@@\n${limpio}\n\n${v}`); return 'motivo' in r && (r.motivo === 'respuestas_no_solicitadas' || (v.startsWith('🔑') && r.motivo === 'estructura')) }),
    '25b. Variantes protegidas (todas rechazadas): «Respuesta correcta:», «Solución:», «Soluciones:», «Clave de respuestas», «🔑 CLAVE DE RESPUESTAS»')
  const espacios = conMensaje(R37, S2, PIDE_TABLA, `@@ZONA:R2@@\n${limpio}\n\nRespuesta: ________________________\nEjemplo: 1/2 = 2/4`)
  verificar('texto' in espacios, '25c. Un espacio de respuesta («Respuesta: ____») o un ejemplo didáctico no son soluciones: se aceptan')
  const pedidas = conMensaje(R37, S2, 'Cambia el ejercicio 2 por uno de completar una tabla y agrégale sus respuestas.', `@@ZONA:R2@@\n${REAL_1732}`)
  verificar('texto' in pedidas && pedidas.plan?.respuestasSolicitadas === true && pedidas.texto.includes('Respuestas correctas:'), '25d. Si el docente pide expresamente las respuestas, se respeta su autorización')
  const dA = planificarEdicion(R37, S2, null, { mensaje: PIDE_TABLA })
  const iA = dA.via === 'parches' ? zonasParaPrompt(R37, dA.plan).zonas.find((z) => z.id === 'R2')!.indicacion : ''
  const dE = planificarEdicion(R14, S7, null, { mensaje: 'Cambia la pregunta 7 por otra.' })
  const iE2 = dE.via === 'parches' ? zonasParaPrompt(R14, dE.plan).zonas.find((z) => z.id === 'R7')!.indicacion : ''
  verificar(iA.includes('sin respuestas, soluciones ni explicaciones') && !iA.includes('con su respuesta correcta') && iE2.includes('con su respuesta correcta y su explicación'),
    '25e. Instrucción de la zona: en la actividad del alumno no pide respuestas; en el examen con clave conserva la respuesta y su explicación')
  verificar(!!ok(s1) && 'texto' in t8, '25f. Claves docentes de los exámenes intactas (intercalada y agrupada) con la protección activa')
}

// 26. Unidad editable completa (prueba real de Production 27-dic 19:52: «convierte
// únicamente el ejercicio 2 en una tabla» dejó las 4 preguntas originales debajo).
{
  const AGUA = readFileSync('scripts/fixtures/estructura/r41-actividad-estados-agua-4.txt', 'utf8')
  const PIDE = 'Convierte únicamente el ejercicio 2 en una tabla con dos columnas: cambio de estado y nombre del proceso. Deja vacía la segunda columna y conserva todo lo demás exactamente igual.'
  const ALCANCE: AlcanceEdicion = { cambios: [{ operacion: 'reformular', objetivo: ['R2'], aspecto: 'enunciado' }] }
  const RENGLONES = ['Cuando el agua líquida se convierte en hielo: _______________', 'Cuando el hielo se convierte en agua líquida: _______________', 'Cuando el agua líquida se convierte en vapor: _______________', 'Cuando el vapor se convierte en agua líquida: _______________']
  const veces = (t: string, x: string) => t.split(x).length - 1
  const TABLA = '2. Completa la tabla escribiendo el nombre del proceso en cada cambio de estado:\n\nCambio de estado|Nombre del proceso\nEl agua líquida se convierte en vapor|\nEl vapor de agua se convierte en líquido|\nEl agua líquida se convierte en hielo|\nEl hielo se convierte en agua líquida|'
  const tramos = tramosDeReactivos(AGUA)
  const t2 = tramos.find((t) => t.numero === 2)!
  const t4 = tramos.find((t) => t.numero === 4)!
  verificar(tramos.length === 4 && RENGLONES.every((l) => AGUA.slice(t2.inicio, t2.fin).includes(l)) && AGUA.slice(t4.inicio, t4.fin).includes('Recuadro 3 — Estado gaseoso:') && !AGUA.slice(t4.inicio, t4.fin).includes('CIERRE') && tramos.every((t, i) => t.cierre === null && (!tramos[i + 1] || t.fin < tramos[i + 1].inicio)),
    '26a. Tramo completo: el ejercicio 2 incluye sus 4 renglones; el 4, sus recuadros; ningún tramo invade al siguiente ni la sección «💬 CIERRE»')
  const u = unidadesPorRenglon(AGUA), lineas = AGUA.split('\n')
  const i2 = lineas.findIndex((l) => l.startsWith('2. ')), iCierre = lineas.findIndex((l) => l.includes('CIERRE'))
  verificar(RENGLONES.every((l) => u[lineas.indexOf(l)] === u[i2]) && u[iCierre] === null, '26b. Paginación con la misma fuente: los 4 renglones van en la unidad del ejercicio 2; el cierre queda fuera')
  verificar(formatoSolicitado(PIDE)?.formato === 'tabla' && formatoSolicitado('Convierte el ejercicio 2 en uno de relacionar dos columnas.')?.formato === 'relacion',
    '26c. «Una tabla con dos columnas» es una tabla (antes: tabla + relación = ningún formato); «relacionar dos columnas» sigue siendo relación')
  const d = planificarEdicion(AGUA, ALCANCE, null, { mensaje: PIDE })
  const p = plan(d)
  const z = p?.generar.find((g) => g.unidad === 'R2')
  verificar(!!p && !!z && z.inicio === t2.inicio && z.fin === finEditable(AGUA, t2) && p.permitidos[2] === null && p.formatos?.[2]?.formato === 'tabla' && p.generar.length === 1,
    '26d. Transformar el formato abarca la unidad completa (aunque Nivel0 nombre solo el enunciado): zona = tramo del ejercicio 2, formato tabla autorizado')
  const r = p ? ensamblarEdicion(AGUA, p, { R2: TABLA }) : { motivo: 'sin_plan' }
  const final = 'texto' in r ? r.texto : ''
  const fuera = (t: string, ini: number, fin: number) => t.slice(0, ini) + '\u0000' + t.slice(fin)
  const ft2 = tramosDeReactivos(final).find((t) => t.numero === 2)
  verificar(!!final && RENGLONES.every((l) => veces(final, l) === 0) && veces(final, 'Cambio de estado|Nombre del proceso') === 1 && !!ft2 && fuera(final, ft2.inicio, ft2.fin) === fuera(AGUA, t2.inicio, t2.fin) && estructuraDe(final).reactivos.length === 4,
    '26e. Caso real: la tabla sustituye el ejercicio 2 completo, sin las preguntas anteriores debajo; todo lo demás (ejercicios 1, 3, 4, cierre) byte a byte')
  const dentro = p ? ensamblarEdicion(AGUA, p, { R2: `${TABLA}\n\n${RENGLONES.join('\n')}` }) : { motivo: '' }
  const corto = p ? ensamblarEdicion(AGUA, { ...p, generar: p.generar.map((g) => ({ ...g, fin: AGUA.indexOf('proceso:') + 'proceso:'.length })) }, { R2: TABLA }) : { motivo: '' }
  verificar('motivo' in dentro && dentro.motivo === 'duplicacion_estructural' && 'motivo' in corto && corto.motivo === 'residuo_de_unidad',
    '26f. Validación posterior: la tabla junto con las preguntas originales se rechaza (duplicación estructural); el plan anterior, solo del enunciado, deja residuo y se rechaza')
  // Reformular SOLO el enunciado: su tramo leído; los renglones del ejercicio se conservan.
  const dE = planificarEdicion(AGUA, ALCANCE, null, { mensaje: 'Reformula solo el enunciado del ejercicio 2 para que sea más claro.' })
  const pE = plan(dE)
  const zE = pE?.generar[0]
  const rE = pE ? ensamblarEdicion(AGUA, pE, { R2: '2. Escribe el nombre del proceso que ocurre en cada cambio de estado del agua:' }) : { motivo: '' }
  verificar(!!zE && AGUA.slice(zE.inicio, zE.fin) === '2. Observa los siguientes cambios y escribe cómo se llama cada proceso:' && pE!.permitidos[2]?.join() === 'enunciado' && 'texto' in rE && RENGLONES.every((l) => veces(rE.texto, l) === 1) && rE.texto.includes('2. Escribe el nombre del proceso'),
    '26g. Reformular solo el enunciado: la zona es el enunciado; los 4 renglones se conservan una sola vez')
  // Sustituir el ejercicio completo (sin formato): todo su tramo.
  const dS = planificarEdicion(AGUA, { cambios: [{ operacion: 'sustituir', objetivo: ['R2'] }] }, null, { mensaje: 'Cambia el ejercicio 2 por otro sobre la condensación.' })
  const pS = plan(dS)
  const nuevo2 = '2. Escribe qué ocurre en cada situación:\n\nUn vaso frío en un día caluroso: _______________\nEl espejo del baño después de bañarte: _______________'
  const rS = pS ? ensamblarEdicion(AGUA, pS, { R2: nuevo2 }) : { motivo: '' }
  verificar(!!pS && pS.generar[0].fin === finEditable(AGUA, t2) && 'texto' in rS && RENGLONES.every((l) => !rS.texto.includes(l)) && rS.texto.includes('El espejo del baño'),
    '26h. Sustituir el ejercicio completo: se reemplaza todo su tramo, sin restos del anterior')
  // Repetición pedagógica legítima: una mención del enunciado en la tabla (un solo
  // par) y una repetición que ya tenía el original no son duplicación accidental.
  const unaMencion = p ? ensamblarEdicion(AGUA, p, { R2: `${TABLA}\nEl agua líquida se convierte en vapor al hervir|` }) : { motivo: '' }
  const conEco = AGUA.replace('El rocío en las hojas por la mañana: _______________', 'El rocío en las hojas por la mañana: _______________\nEl agua de un vaso de la cocina: _______________\nEl agua de un vaso de la cocina: _______________')
  const pEco = plan(planificarEdicion(conEco, { cambios: [{ operacion: 'reformular', objetivo: ['R1'], aspecto: 'enunciado' }] }, null, { mensaje: 'Reformula solo el enunciado del ejercicio 1.' }))
  const rEco = pEco ? ensamblarEdicion(conEco, pEco, { R1: '1. Escribe el estado del agua en cada ejemplo:' }) : { motivo: '' }
  verificar('texto' in unaMencion && 'texto' in rEco && paresRepetidos(conEco.slice(tramosDeReactivos(conEco)[0].inicio, tramosDeReactivos(conEco)[0].fin)) >= 1,
    '26i. Repetición legítima: una mención aislada y una repetición que ya existía en el original se aceptan')
  // Eliminar y mover también usan la unidad completa (antes dejaban renglones huérfanos).
  const sinDos = textoDe(aplicarEdicion(AGUA, plan(planificarEdicion(AGUA, { cambios: [{ operacion: 'eliminar', objetivo: ['R2'] }] }))!))
  const movido = textoDe(aplicarEdicion(AGUA, plan(planificarEdicion(AGUA, { cambios: [{ operacion: 'mover', objetivo: ['R2'], destino: { despuesDe: 'R3' } }] }))!))
  const t3m = movido ? tramosDeReactivos(movido).find((t) => t.numero === 3) : null
  verificar(!!sinDos && RENGLONES.every((l) => !sinDos.includes(l)) && estructuraDe(sinDos).reactivos.length === 3 && !!movido && !!t3m && movido.slice(t3m.inicio, t3m.fin).startsWith('3. Observa los siguientes cambios') && RENGLONES.every((l) => veces(movido.slice(t3m.inicio, t3m.fin), l) === 1),
    '26j. Eliminar el ejercicio 2 quita también sus renglones; moverlo los lleva con él (renumerado como 3)')
  // Cierre sin título tras el último reactivo: pertenece a la paginación del
  // ejercicio, pero la edición lo conserva fuera de la unidad.
  const R3P = F('r3-problemas-perimetro-sin-encabezado.txt')
  const t10 = tramosDeReactivos(R3P).find((t) => t.numero === 10)!
  const p10 = plan(planificarEdicion(R3P, { cambios: [{ operacion: 'sustituir', objetivo: ['R10'] }] }))
  verificar(t10.cierre !== null && R3P.slice(t10.cierre, t10.fin).startsWith('¿Los quieres como hoja') && !!p10 && p10.generar[0].fin <= t10.cierre,
    '26k. Cierre final sin título (pregunta al maestro): se pagina con el último ejercicio, pero sustituir ese ejercicio no lo incluye')
}

// 27. Listas numeradas INTERNAS de un reactivo (Preview 27-dic 20:58: la columna
// «1. Evaporación … 4. Solidificación» del ejercicio de relación se leía como
// cuatro reactivos repetidos). Se distinguen por el contexto del padre, la
// continuidad de la numeración principal y el bloque subordinado; ante la
// duda, se conserva la lectura de reactivos (aviso de numeración repetida).
{
  const REL = readFileSync('scripts/fixtures/estructura/r42-actividad-relacion-lista-interna-4.txt', 'utf8')
  const LISTA = ['1. Evaporación', '2. Condensación', '3. Fusión', '4. Solidificación']
  const BLANCOS = ['___ El agua líquida se convierte en hielo al enfriarse.', '___ El agua líquida se convierte en vapor al calentarse.']
  const numeros = (t: string) => estructuraDe(t).reactivos.map((r) => r.numero).join(',')
  const duplicada = (t: string) => residualesDe(t).some((x) => x.defecto === 'numeracion_duplicada')
  const tramo = (t: string, k: number) => { const x = tramosDeReactivos(t).find((y) => y.numero === k)!; return t.slice(x.inicio, x.fin) }
  const m = mapaDelDocumento(REL)
  verificar(numeros(REL) === '1,2,3,4' && estructuraDe(REL).confiable && !duplicada(REL) && m.confiable && new Set(m.unidades.filter((u) => u.tipo === 'reactivo').map((u) => u.id)).size === 4 && [...LISTA, ...BLANCOS].every((l) => tramo(REL, 2).includes(l)),
    '27a. Caso real (relación): 4 reactivos, sin aviso de numeración repetida; la lista y los renglones ___ pertenecen al ejercicio 2')
  const conParentesis = REL.replace(/^([1-4])\. (Evaporación|Condensación|Fusión|Solidificación)$/gm, '$1) $2')
  verificar(numeros(conParentesis) === '1,2,3,4' && !duplicada(conParentesis), '27b. La misma lista con «1)» en lugar de «1.» también es interna')
  const PASOS = '✏️ EJERCICIOS\n\n1. Escribe el estado del agua en cada caso:\n\na) El hielo: ________\nb) El vapor: ________\n\n2. Realiza el experimento siguiendo estos pasos:\n\n1. Llena un vaso con agua.\n2. Colócalo al sol durante dos horas.\n3. Observa el nivel del agua.\n\nEscribe lo que observaste: ________________\n\n3. Dibuja el ciclo del agua.\n\n[espacio para dibujar]\n'
  verificar(numeros(PASOS) === '1,2,3' && !duplicada(PASOS) && tramo(PASOS, 2).includes('3. Observa el nivel del agua.') && tramo(PASOS, 2).includes('Escribe lo que observaste'),
    '27c. Lista interna de instrucciones (pasos de un experimento): pertenece al ejercicio 2')
  const ULTIMO = '✏️ EJERCICIOS\n\n1. Escribe un ejemplo de agua en estado sólido: ________\n\n2. Define con tus palabras los siguientes conceptos:\n\n1. Evaporación\n2. Condensación\n3. Fusión\n\n________________________________\n\n💬 CIERRE\nComenta con tu compañero lo que aprendiste.\n'
  verificar(numeros(ULTIMO) === '1,2' && !duplicada(ULTIMO) && tramo(ULTIMO, 2).includes('3. Fusión') && !tramo(ULTIMO, 2).includes('CIERRE'),
    '27d. Lista interna de conceptos en el ÚLTIMO ejercicio de la sección: no abre reactivos ni invade el cierre')
  // Duplicaciones reales (comportamiento seguro): preguntas abiertas repetidas,
  // con o sin espacio de respuesta, y series que no continúan la numeración.
  const ABIERTAS = '✏️ EJERCICIOS\n\n1. ¿Qué es la evaporación?\n\n________\n\n2. ¿Qué es la condensación?\n\n________\n\n1. ¿Qué es la evaporación?\n\n________\n\n2. ¿Qué es la condensación?\n\n________\n'
  const SIN_ESPACIO = '✏️ EJERCICIOS\n\n1. Explica qué es la evaporación.\n2. Explica qué es la condensación.\n1. Explica qué es la evaporación.\n2. Explica qué es la condensación.\n'
  const TRAS_DOS_PUNTOS = '✏️ EJERCICIOS\n\n1. Contesta en tu cuaderno:\n2. Describe el ciclo del agua.\n3. Responde lo siguiente:\n1. ¿Qué es la fusión?\n2. ¿Qué es la solidificación?\n4. Dibuja un ejemplo.\n'
  const SIN_CONTINUIDAD = '✏️ EJERCICIOS\n\n1. Escribe un ejemplo: ________\n\n2. Relaciona los procesos:\n\n1. Evaporación\n2. Condensación\n\n5. Dibuja un ejemplo.\n'
  // (Con la jerarquía de la numeración, las subpreguntas breves presentadas por
  // su reactivo y seguidas del número siguiente ya no son duplicación: 28d.)
  verificar([ABIERTAS, SIN_ESPACIO, SIN_CONTINUIDAD].every(duplicada) && numeros(ABIERTAS) === '1,2,1,2' && numeros(SIN_ESPACIO) === '1,2,1,2' && numeros(TRAS_DOS_PUNTOS) === '1,2,3,4',
    '27e. Duplicaciones reales de preguntas abiertas (con y sin espacio de respuesta) y series sin continuidad: se conserva el aviso seguro')
  // Unidades editables: cada ejercicio con su tramo, sin traslapes ni huecos de contenido.
  const rs = m.unidades.filter((u) => u.tipo === 'reactivo')
  const textoFuera = rs.reduce((t, u) => t.slice(0, u.inicio) + '\u0000'.repeat(u.fin - u.inicio) + t.slice(u.fin), REL)
  verificar(rs.every((u, i) => !rs[i + 1] || u.fin < rs[i + 1].inicio) && !textoFuera.slice(REL.indexOf('✏️ EJERCICIOS') + 13).replace(/\u0000/g, '').trim(),
    '27f. Unidades editables íntegras: los 4 ejercicios cubren todo su contenido, sin traslapes ni renglones huérfanos')
  const PIDE = 'Convierte el ejercicio 2 en una tabla con dos columnas: proceso y definición. Deja vacía la segunda columna.'
  const d = planificarEdicion(REL, { cambios: [{ operacion: 'reformular', objetivo: ['R2'], aspecto: 'enunciado' }] }, null, { mensaje: PIDE })
  const p = plan(d)
  const TABLA = '2. Completa la tabla escribiendo la definición de cada proceso:\n\nProceso|Definición\nEvaporación|\nCondensación|\nFusión|\nSolidificación|'
  const r = p ? ensamblarEdicion(REL, p, { R2: TABLA }) : { motivo: motivo(d) }
  const final = 'texto' in r ? r.texto : ''
  const u2 = rs.find((u) => u.id === 'R2')!
  const tf2 = final ? tramosDeReactivos(final).find((t) => t.numero === 2) : undefined
  verificar(!!p && p.generar.length === 1 && p.generar[0].inicio === u2.inicio && p.generar[0].fin === u2.fin && p.formatos?.[2]?.formato === 'tabla' && !!final && !!tf2
    && [...LISTA, ...BLANCOS].every((l) => !final.includes(l)) && final.slice(0, tf2.inicio) + final.slice(tf2.fin) === REL.slice(0, u2.inicio) + REL.slice(u2.fin) && numeros(final) === '1,2,3,4' && !duplicada(final),
    '27g. Ejercicio 2 completo en tabla: sin la lista ni los renglones anteriores; todo lo demás byte a byte; 4 reactivos sin avisos')
  const u = unidadesPorRenglon(REL), lineas = REL.split('\n')
  verificar([...LISTA, ...BLANCOS].every((l) => u[lineas.indexOf(l)] === u[lineas.findIndex((x) => x.startsWith('2. Relaciona'))]), '27h. Paginación: la lista interna y sus renglones van en la unidad del ejercicio 2')
}

// 28. Lector estructural en etapas (Preview 27-dic 21:14: rótulos intermedios
// «Conceptos:»/«Definiciones:», columna numerada y casillas de relación, e
// incisos con espacio de respuesta leídos como opciones vacías). Matriz de
// formas educativas, con pares positivo/negativo de forma parecida.
{
  const REAL = readFileSync('scripts/fixtures/estructura/r43-actividad-relacion-rotulos-incisos-4.txt', 'utf8')
  const numeros = (t: string) => estructuraDe(t).reactivos.map((r) => r.numero).join(',')
  const defectos = (t: string) => residualesDe(t).map((x) => `${x.reactivo}:${x.defecto}`)
  const tramo = (t: string, k: number) => { const x = tramosDeReactivos(t).find((y) => y.numero === k)!; return t.slice(x.inicio, x.fin) }
  const ENC = '✏️ EJERCICIOS\n\n'
  verificar(numeros(REAL) === '1,2,3,4' && estructuraDe(REAL).confiable && defectos(REAL).join() === '1:recurso_ausente' && ['Conceptos:', '4. Fusión', 'Definiciones:', '(   ) Proceso por el cual el vapor de agua'].every((x) => tramo(REAL, 2).includes(x)),
    '28a. Caso real: 4 reactivos sin avisos estructurales (solo el recurso ausente del ejercicio 1, 28k); rótulos, columna y casillas pertenecen al ejercicio 2; los incisos «a) ____» no son opciones vacías')
  const SIN_ROTULO = `${ENC}1. Escribe un ejemplo: ________\n\n2. Relaciona cada proceso con su definición.\n\n1. Evaporación\n2. Fusión\n\n(   ) Del sólido al líquido.\n(   ) Del líquido al gas.\n\n3. Dibuja el ciclo del agua.\n`
  const AL_FINAL_SIN_PRESENTAR = `${ENC}1. Escribe un ejemplo: ________\n\n2. Escribe una oración con cada palabra.\n\n1. Evaporación\n2. Fusión\n`
  verificar(numeros(SIN_ROTULO) === '1,2,3' && !defectos(SIN_ROTULO).length && numeros(AL_FINAL_SIN_PRESENTAR) === '1,2,1,2' && defectos(AL_FINAL_SIN_PRESENTAR).some((d) => d.endsWith('numeracion_duplicada')),
    '28b. Lista sin «:» seguida del ejercicio siguiente: subordinada; la misma lista al final de la sección sin presentación ni casillas: ambigua → lectura segura')
  const PRESENTADA_AL_FINAL = `${ENC}1. Escribe un ejemplo: ________\n\n2. Escribe una oración con cada palabra:\n\n1. Evaporación\n2. Fusión\n`
  verificar(numeros(PRESENTADA_AL_FINAL) === '1,2' && !defectos(PRESENTADA_AL_FINAL).length, '28c. Al final de la sección, la lista presentada por su reactivo («…cada palabra:») es subordinada')
  const SUBPREGUNTAS = `${ENC}1. Escribe un ejemplo: ________\n\n2. Responde lo siguiente:\n1. ¿Qué es la fusión?\n2. ¿Qué es la solidificación?\n\n3. Dibuja un ejemplo.\n`
  const CON_CUERPO = `${ENC}1. Escribe un ejemplo: ________\n\n2. Lee el texto y responde:\n\n1. ¿Qué le pasó al hielo?\n________\n\n2. ¿Por qué?\n________\n\n3. Dibuja un ejemplo.\n`
  const CON_CUERPO_SIN_PRESENTAR = CON_CUERPO.replace('Lee el texto y responde:', 'Lee el texto con atención.')
  verificar(numeros(SUBPREGUNTAS) === '1,2,3' && numeros(CON_CUERPO) === '1,2,3' && !defectos(CON_CUERPO).length && tramo(CON_CUERPO, 2).includes('2. ¿Por qué?') && numeros(CON_CUERPO_SIN_PRESENTAR) === '1,2,1,2,3',
    '28d. Subpreguntas (breves o con su espacio) presentadas por el reactivo y seguidas del número siguiente: subordinadas; las mismas con cuerpo sin presentación: lectura segura')
  // Duplicación real con la MISMA forma que una lista o subpreguntas legítimas.
  const COPIA_ATOMICA = `${ENC}1. Explica qué es la evaporación.\n2. Explica qué es la fusión:\n1. Explica qué es la evaporación.\n2. Explica qué es la fusión.\n3. Dibuja un ejemplo.\n`
  const COPIA_CON_CUERPO = `${ENC}1. ¿Qué es la evaporación?\n________\n\n2. Responde:\n\n1. ¿Qué es la evaporación?\n________\n\n2. ¿Qué es la fusión?\n________\n\n3. Dibuja un ejemplo.\n`
  verificar([COPIA_ATOMICA, COPIA_CON_CUERPO].every((t) => defectos(t).some((d) => d.endsWith('numeracion_duplicada'))),
    '28e. Copias de reactivos principales con forma de lista o de subpreguntas (presentadas y con continuidad): duplicación real, se conserva el aviso')
  const MIXTO = `${SIN_ROTULO}\n3. Dibuja el ciclo del agua.\n`
  verificar(defectos(MIXTO).some((d) => d.endsWith('numeracion_duplicada')) && numeros(MIXTO) === estructuraDe(MIXTO).reactivos.map((r) => r.numero).join(','),
    '28f. Todo o nada: una lista legítima junto a una duplicación real deja la lectura segura completa (sin asignaciones parciales)')
  // Incisos, espacios de respuesta y opciones de selección (clasificación única).
  const INCISOS = `${ENC}1. Escribe el estado del agua:\n\na) El hielo: ________\nb) El vapor: ________\nc) ________\n`
  const PARCIAL = `${ENC}1. ¿Cuál es mayor?\na) 3/4\nb) ________\nc) 1/2\n\nRespuesta correcta: a\n`
  const TODAS_VACIAS = `${ENC}1. ¿Cuál es mayor?\na) ________\nb) ________\nc) ________\n\nRespuesta correcta: a\n`
  const SIN_CLAVE_PARCIAL = `${ENC}1. ¿Cuál es mayor?\na) 3/4\nb)\nc) 1/2\n`
  verificar(!defectos(INCISOS).length && defectos(PARCIAL).includes('1:opcion_vacia') && defectos(TODAS_VACIAS).includes('1:opcion_vacia') && defectos(SIN_CLAVE_PARCIAL).includes('1:opcion_vacia'),
    '28g. Incisos con espacio de respuesta: sin aviso; opción vacía en un bloque de selección (parcial, todas con clave, o sin clave con otras con contenido): se detecta')
  // Unidades editables y transformación del ejercicio 2 completo en tabla.
  const m = mapaDelDocumento(REAL)
  const u2 = m.unidades.find((u) => u.id === 'R2')!
  const p = plan(planificarEdicion(REAL, { cambios: [{ operacion: 'reformular', objetivo: ['R2'], aspecto: 'enunciado' }] }, null, { mensaje: 'Convierte el ejercicio 2 en una tabla con dos columnas: concepto y definición.' }))
  const TABLA = '2. Completa la tabla escribiendo la definición de cada concepto:\n\nConcepto|Definición\nEvaporación|\nCondensación|\nSolidificación|\nFusión|'
  const r = p ? ensamblarEdicion(REAL, p, { R2: TABLA }) : { motivo: 'sin_plan' }
  const final = 'texto' in r ? r.texto : ''
  const tf = final ? tramosDeReactivos(final).find((t) => t.numero === 2) : undefined
  verificar(m.confiable && new Set(m.unidades.filter((u) => u.tipo === 'reactivo').map((u) => u.id)).size === 4 && !!p && p.generar[0].inicio === u2.inicio && p.generar[0].fin === u2.fin && !!tf
    && !['Conceptos:', 'Definiciones:', '(   )'].some((x) => final.includes(x)) && final.slice(0, tf.inicio) + final.slice(tf.fin) === REAL.slice(0, u2.inicio) + REAL.slice(u2.fin) && numeros(final) === '1,2,3,4',
    '28h. Ejercicio 2 completo en tabla: reemplaza rótulos, columna y casillas, sin residuos; el resto del documento byte a byte')
  // Recursos visuales referidos y ausentes (sin IA).
  const casos: [string, boolean][] = [
    [REAL, true],
    [`${ENC}1. Observa las imágenes de tu libro de texto en la página 32 y escribe qué estado del agua muestran.\n\n________\n`, false],
    [`${ENC}1. Dibuja el agua en sus tres estados.\n\n[espacio para dibujar]\n`, false],
    [`${ENC}1. Observa a tu alrededor y escribe dónde encuentras agua.\n\n________\n`, false],
    // Un marcador textual no muestra el recurso al alumno: sigue ausente; una imagen insertada, no.
    [`${ENC}1. Observa la imagen y escribe su estado.\n\n[imagen: un cubo de hielo]\n\n________\n`, true],
    [`${ENC}1. Observa la imagen y escribe su estado.\n\n![Cubo de hielo](https://ejemplo.mx/hielo.png)\n\n________\n`, false],
    [`${ENC}1. Observa la imagen y escribe su estado.\n\n________\n`, true],
    [F('r9-t2-examen-fracciones-equivalentes-4.txt'), false],
    [readFileSync('scripts/fixtures/estructura/r28-t2-matematicas-proporcionalidad-6.txt', 'utf8'), false],
    [readFileSync('scripts/fixtures/estructura/r28-t1-ciencias-fotosintesis-5.txt', 'utf8'), false],
  ]
  verificar(casos.every(([t, esperado]) => (recursosReferidosAusentes(t).length > 0) === esperado),
    '28i. Recursos referidos: imágenes afirmadas y ausentes (también con solo un marcador textual) se detectan; libro de texto, espacio para dibujar, observación del entorno, imagen insertada, imágenes descritas en las opciones y menciones narrativas, no')
  const recursos = CRITERIOS_CALIDAD.find((c) => c.id === 'recursos_presentes')
  verificar(!!recursos && criterioDeDefecto('recurso_ausente') === recursos && BLOQUE_CALIDAD_VERIFICABLE.includes(`Recursos — en todo material educativo: ${recursos.texto}`) && SISTEMA_CHAT_ESTATICO.includes(recursos.texto) && SISTEMA_CHAT_ESTATICO.split(recursos.texto).length === 2,
    '28j. Prevención en la generación: criterio «recursos_presentes» del catálogo (una sola vez en las instrucciones, para todo material)')
  // Integración con el mecanismo de calidad existente (persistencia, recuperación, presentación y corrección).
  const guardados = leerResiduales(JSON.parse(JSON.stringify(residualesDe(REAL))))
  const aviso = advertenciaDeResiduales(guardados) ?? ''
  verificar((DEFECTOS_RESIDUALES as readonly string[]).includes('recurso_ausente') && guardados.length === 1 && guardados[0].reactivo === 1 && guardados[0].defecto === 'recurso_ausente'
    && aviso === 'Revisa antes de usar: el reactivo 1 pide observar un recurso visual que el material no incluye. Puedes pedirme que lo corrija.',
    '28k. recurso_ausente: residual del catálogo cerrado; se recupera al recargar (lectura defensiva) y se presenta con el aviso existente')
  const dC = planificarEdicion(REAL, { cambios: [{ operacion: 'corregir', objetivo: ['R1'] }] })
  const pC = plan(dC)
  const corregido = '1. Escribe debajo de cada ejemplo el estado del agua que representa: hielo, agua de un río y vapor que sale de una olla.\n\n(Espacio para escribir:)\n\na) _______________\nb) _______________\nc) _______________'
  const rC = pC ? ensamblarEdicion(REAL, pC, { R1: corregido }) : { motivo: motivo(dC) }
  const rSigue = pC ? ensamblarEdicion(REAL, pC, { R1: corregido.replace('Escribe debajo de cada ejemplo', 'Observa las siguientes imágenes y escribe debajo de cada una') }) : { motivo: '' }
  verificar(!!pC && pC.permitidos[1]?.join() === 'enunciado' && pC.defectos.some((x) => x.numero === 1 && x.solicitados.includes('recurso_ausente')) && 'texto' in rC && !rC.residuales.length && 'motivo' in rSigue && rSigue.motivo === 'defecto_persistente',
    '28l. «Corrígelo»: el defecto autoriza solo el enunciado; la corrección sin la referencia se acepta y el aviso desaparece; si la referencia sigue, se rechaza (defecto persistente)')
}

console.info('')
if (fallos) { console.info(`${fallos} prueba(s) fallaron.`); process.exit(1) }
console.info('Todas las pruebas pasaron.')
