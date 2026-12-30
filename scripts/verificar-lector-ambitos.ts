// Lector estructural por ÁMBITOS — sin red y sin IA: la numeración visible es
// única dentro de su sección (ámbito), no en todo el documento; identidad
// interna, ámbito, número visible, papel y posición separados; claves por
// correspondencia inequívoca; identificadores contextuales S<k>.R<n> y
// edición en la vista de una sección; correspondencia entre versiones;
// residuales con ámbito (migración 20261231000003).
//   npx tsx scripts/verificar-lector-ambitos.ts

import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { auditarReactivos, corresponderReactivos, estructuraDe, coherenciaDelMaterial, leerIdReactivo, idDeReactivo, idEnVista } from '../lib/verificacion/reactivos'
import { residualesDe } from '../lib/verificacion/reparacion'
import { advertenciaDeResiduales, leerResiduales, DEFECTOS_RESIDUALES } from '../lib/verificacion/advertencia'
import { mapaDelDocumento, mapaCompacto, planificarEdicion, zonasParaPrompt, ensamblarEdicion, mensajeDeDecision } from '../lib/chat/edicionParcial'
import { reactivosConservados } from '../lib/chat/referenteDocumento'
import { anclasVigentes, renglonesDe } from '../lib/acervo/anclas'
import { alcanceValido } from '../lib/clasificadorNivel0'
import { unidadesPorRenglon } from '../lib/documentGen/unidadesDocumento'

let fallos = 0
let total = 0
function verificar(ok: boolean, nombre: string) { total++; if (!ok) fallos++; console.log(`${ok ? '✓' : '✗'} ${nombre}`) }

const RAIZ = join(__dirname, '..')
const GUARDIANES = readFileSync(join(RAIZ, 'scripts/fixtures/estructura/r44-actividad-guardianes-agua-4.txt'), 'utf8').replace(/\n$/, '')
const pregunta = (n: number, enunciado: string, opciones: string[]) => `${n}. ${enunciado}\n${opciones.map((o, i) => `${'abcd'[i]}) ${o}`).join('\n')}`
const PARTE1 = `✏️ PARTE 1: SUMAS\n${pregunta(1, '¿Cuánto es 1/2 + 1/4?', ['3/4', '2/6', '1/6', '2/4'])}\n\n${pregunta(2, '¿Cuánto es 1/3 + 1/3?', ['2/9', '2/3', '1/3', '3/3'])}`
const PARTE2 = `✏️ PARTE 2: RESTAS\n${pregunta(1, '¿Cuánto es 3/4 - 1/4?', ['2/4', '1/4', '3/4', '4/4'])}\n\n${pregunta(2, '¿Cuánto es 5/6 - 1/6?', ['4/6', '5/6', '1/6', '6/6'])}`
const examen = (clave: string, extra = '') => `📝 EXAMEN DE FRACCIONES\nTema: Fracciones\n\n${PARTE1}\n\n${PARTE2}\n\n🔑 CLAVE DE RESPUESTAS\n${clave}${extra}`

// ---------- 1. Caso real de las 12:29 (Guardianes del agua) ----------
{
  const e = estructuraDe(GUARDIANES)
  const a = auditarReactivos(GUARDIANES)
  const res = residualesDe(GUARDIANES)
  verificar(e.reactivos.length === 8 && e.ambitos.length === 2 && e.ambitos.map((x) => x.titulo).join('|') === '📋 INSTRUCCIONES|✏️ PREGUNTAS DE REFLEXIÓN',
    '1a. Caso real 12:29: dos ámbitos (INSTRUCCIONES y PREGUNTAS DE REFLEXIÓN), cada uno con su numeración 1–4')
  verificar(!a.problemas.some((p) => p.problema === 'numeracion_duplicada') && !res.some((r) => r.defecto === 'numeracion_duplicada'),
    '1b. Sin avisos de numeración duplicada (los cuatro falsos avisos desaparecen)')
  verificar(e.motivo === 'numeracion_por_ambito' && !e.confiable,
    '1c. Lectura sin defecto, pero los consumidores que modifican por número quedan cerrados (motivo numeracion_por_ambito)')
  verificar(e.reactivos.slice(0, 4).every((r) => r.papel === 'indeterminado' && r.ambito === 1) && e.reactivos.slice(4).every((r) => r.papel === 'evaluable' && r.ambito === 2),
    '1d. Papel: pasos sin forma evaluable → indeterminado (no «instrucciones» por suposición); preguntas con renglones de respuesta → evaluable')
  verificar(new Set(e.reactivos.map((r) => r.id)).size === 8 && e.reactivos[0].id === '1.1' && e.reactivos[4].id === '2.1',
    '1e. Identidad interna única por ámbito y número (1.1…1.4, 2.1…2.4), separada del número visible')
  verificar(a.reactivos === 8, '1f. Los elementos indeterminados no se excluyen de la evaluación (8 elementos auditados)')
  const mapa = mapaDelDocumento(GUARDIANES)
  const ids = mapa.unidades.filter((u) => u.tipo === 'reactivo').map((u) => u.id)
  verificar(new Set(ids).size === 8 && ids.every((id) => /^S\d+\.R\d$/.test(id)) && mapaCompacto(mapa).includes('Sk.Rn = pregunta n de la sección Sk'),
    '1g. Mapa: identificadores contextuales únicos S<k>.R<n> (antes R1–R4 dos veces) y la leyenda para Nivel0')
  const unidades = new Set(unidadesPorRenglon(GUARDIANES).filter((x) => x !== null))
  verificar(unidades.size === 8, '1h. Word/PDF: ocho unidades de paginación, una por elemento')
}

// ---------- 2. Papel pedagógico sin suposiciones ----------
{
  const abiertas = '📝 ACTIVIDAD\n\n🗣️ PREGUNTAS PARA COMENTAR EN GRUPO\n1. ¿Qué harías si en tu casa se desperdicia agua?\n2. ¿Por qué es importante cuidar el agua?'
  const e = estructuraDe(abiertas)
  verificar(e.reactivos.length === 2 && e.reactivos.every((r) => r.papel === 'indeterminado') && auditarReactivos(abiertas).reactivos === 2 && e.confiable,
    '2a. Preguntas abiertas (orales) sin espacios de respuesta: indeterminadas, evaluadas y sin defecto')
  const mentales = '📝 ACTIVIDAD\n\n✏️ RESUELVE\n1. 3/4 + 1/8 =\n2. 2/5 + 1/5 ='
  verificar(estructuraDe(mentales).reactivos.every((r) => r.papel === 'evaluable'), '2b. Ejercicios matemáticos sin opciones: evaluables por su operación')
  const pasos = '📝 PRÁCTICA\n\n📋 PASOS\n1. Llena el vaso.\n2. Agrega sal.\n3. Observa.'
  const ep = estructuraDe(pasos)
  verificar(ep.confiable && ep.reactivos.every((r) => r.papel === 'indeterminado') && !auditarReactivos(pasos).problemas.length,
    '2c. Instrucciones numeradas independientes: sin defectos ni papel supuesto')
  const repaso = '📝 ACTIVIDAD\n\n✏️ PREGUNTAS\n1. ¿Qué es el agua?\n________\n\n🔁 REPASO\n1. ¿Qué es el agua?\n________'
  verificar(!auditarReactivos(repaso).problemas.length && !residualesDe(repaso).length, '2d. Repetición pedagógica legítima (la misma pregunta en otra sección): no es un defecto')
  const duplicada = '📝 ACTIVIDAD\n\n✏️ PREGUNTAS\n1. ¿Qué es el agua?\n________\n2. ¿Dónde hay agua?\n________\n2. ¿Para qué sirve?\n________\n3. ¿Cómo la cuidas?\n________'
  verificar(estructuraDe(duplicada).motivo === 'numeracion_duplicada' && residualesDe(duplicada).some((r) => r.defecto === 'numeracion_duplicada' && r.reactivo === 2),
    '2e. Duplicación real dentro de una sección (1, 2, 2, 3): se sigue detectando')
  const conPuntaje = '📝 EXAMEN\n\n✏️ REACTIVOS\n1. ¿Qué es el agua?\n________\n2. ¿Dónde hay agua?\n________\n3. ¿Cómo la cuidas?\n________\n\n📊 PUNTAJE\nReactivo 1: 2 pts\nReactivo 2: 2 pts\nReactivo 3: 2 pts\nTotal: 6 pts'
  const ec = estructuraDe(conPuntaje)
  verificar(ec.reactivos.length === 3 && ec.ambitos.length === 1 && ec.confiable && !residualesDe(conPuntaje).some((r) => r.defecto === 'numeracion_duplicada') && ec.secciones.some((x) => x.tipo === 'puntaje'),
    '2f. Criterios de puntaje («Reactivo 2: 2 pts»): refieren a reactivos existentes, no son reactivos nuevos (8 documentos de E2E)')
}

// ---------- 3. Claves inequívocas y ambiguas ----------
{
  const conSubtitulos = examen('PARTE 1: SUMAS\n1. a\n2. b\nPARTE 2: RESTAS\n1. a\n2. a')
  const e1 = estructuraDe(conSubtitulos)
  const letra = (e: typeof e1, ambito: number, n: number) => e.reactivos.find((r) => r.ambito === ambito && r.numero === n)?.claves.find((c) => c.seccion === 'clave')?.letra
  verificar(letra(e1, 1, 2) === 'b' && letra(e1, 2, 2) === 'a' && e1.motivo === 'numeracion_por_ambito' && !auditarReactivos(conSubtitulos).problemas.length,
    '3a. Claves con subtítulos que nombran su sección: cada clave en su reactivo; sin falsos «clave incorrecta»')
  const reinicio = examen('1. a\n2. b\n1. a\n2. a')
  const e2 = estructuraDe(reinicio)
  verificar(letra(e2, 1, 2) === 'b' && letra(e2, 2, 2) === 'a' && e2.motivo === 'numeracion_por_ambito', '3b. Claves que reinician su numeración, una a una con las secciones: correspondencia inequívoca')
  const ambigua = examen('1. a\n2. b')
  const e3 = estructuraDe(ambigua)
  verificar(e3.motivo === 'claves_ambiguas' && !e3.confiable && e3.reactivos.every((r) => !r.claves.length),
    '3c. Claves sin correspondencia demostrable con números repetidos: ambiguas, no se asigna ninguna (falla cerrada)')
  const unica = `📝 EXAMEN\n\n${PARTE1}\n\n🔑 CLAVE DE RESPUESTAS\n1. a\n2. b`
  const e4 = estructuraDe(unica)
  verificar(e4.confiable && e4.ambitos.length === 1 && letra(e4, 1, 1) === 'a', '3d. Examen de una sección: lectura idéntica a la de siempre')
}

// ---------- 4. Puntaje y residuales con ámbito ----------
{
  const puntaje = examen('1. a\n2. b\n1. a\n2. a', '\n\n📊 PUNTAJE\nCada pregunta vale 2 puntos. Total: 8 puntos.')
  verificar(!coherenciaDelMaterial(puntaje, auditarReactivos(puntaje).reactivos).incoherencias.includes('puntaje_incoherente'), '4a. Puntaje: cuenta las preguntas de todas las secciones (2 × 4 = 8)')
  const conError = examen('1. a\n2. b\n1. a\n2. b')
  const res = residualesDe(conError)
  verificar(res.some((r) => r.defecto === 'clave_incorrecta' && r.reactivo === 2 && r.ambito === 2) && !res.some((r) => r.defecto === 'clave_incorrecta' && r.ambito !== 2),
    '4b. Residual de un número repetido: lleva su ámbito ({reactivo: 2, ambito: 2}); el reactivo 2 de la otra sección no se culpa')
  const aviso = advertenciaDeResiduales(res)
  verificar(!!aviso && aviso.includes('el reactivo 2 de la segunda sección numerada'), '4c. Advertencia inequívoca sin que el cliente analice el texto')
  const unico = residualesDe(`📝 EXAMEN\n\n${PARTE1}\n\n🔑 CLAVE DE RESPUESTAS\n1. a\n2. a`)
  verificar(unico.some((r) => r.defecto === 'clave_incorrecta' && r.reactivo === 2 && !('ambito' in r)), '4d. Sin números repetidos: el contrato de siempre (sin ámbito)')
  const leidos = leerResiduales([{ reactivo: 2, defecto: 'clave_incorrecta', ambito: 2 }, { reactivo: 2, defecto: 'clave_incorrecta' }, { reactivo: null, defecto: 'puntaje_incoherente', ambito: 1 }, { reactivo: 3, defecto: 'clave_incorrecta', ambito: 0 }, { reactivo: 3, defecto: 'clave_incorrecta', ambito: '2' }])
  verificar(leidos.length === 2 && leidos[0].ambito === 2 && leidos[1].ambito === undefined, '4e. Lectura defensiva: ámbito 1..99 solo con reactivo; los históricos sin ámbito siguen válidos')
  const sql = readFileSync(join(RAIZ, 'supabase/migrations/20261231000003_residuales_ambito.sql'), 'utf8')
  const lista = [...(sql.match(/'defecto', ''\) not in \(([\s\S]*?)\)\s*\n/)?.[1] ?? '').matchAll(/'([a-z_]+)'/g)].map((m) => m[1])
  verificar(lista.length === DEFECTOS_RESIDUALES.length && DEFECTOS_RESIDUALES.every((d) => lista.includes(d)), '4f. Contrato SQL: la misma lista cerrada de defectos persistibles que el código (ninguno sin contemplar)')
}

// ---------- 5. Correspondencia entre versiones ----------
{
  const A = `✏️ PARTE A: AGUA\n1. ¿Qué es el agua?\n________\n2. ¿Dónde hay agua?\n________`
  const B = `✏️ PARTE B: SUELO\n1. ¿Qué es el suelo?\n________\n2. ¿Qué lo forma?\n________`
  const C = `✏️ PARTE C: AIRE\n1. ¿Qué es el aire?\n________`
  const v1 = `📝 ACTIVIDAD\n\n${A}\n\n${B}`
  const movida = `📝 ACTIVIDAD\n\n${B}\n\n${A}`
  const corr = corresponderReactivos(estructuraDe(v1), estructuraDe(movida))
  verificar(!!corr && corr.pares.length === 4 && corr.pares.every(([a, d]) => a.enunciado === d.enunciado) && reactivosConservados(v1, movida),
    '5a. Sección movida: correspondencia por ámbito (título) y número; conservación demostrada')
  const insertada = `📝 ACTIVIDAD\n\n${A}\n\n${C}\n\n${B}`
  const c2 = corresponderReactivos(estructuraDe(v1), estructuraDe(insertada))
  verificar(!!c2 && c2.pares.length === 4 && c2.soloDespues.length === 1 && reactivosConservados(v1, insertada), '5b. Sección insertada: sus reactivos quedan sin pareja, los demás se conservan')
  const cambiada = movida.replace('¿Qué lo forma?', '¿Qué lo compone?')
  verificar(!reactivosConservados(v1, cambiada), '5c. Un reactivo cambiado en una sección movida: no se declara conservado')
  const repetidos = `📝 ACTIVIDAD\n\n${A}\n\n${A.replace('¿Qué es el agua?', '¿Cómo es el agua?')}`
  verificar(corresponderReactivos(estructuraDe(repetidos), estructuraDe(repetidos)) === null && !reactivosConservados(repetidos, repetidos),
    '5d. Títulos de sección repetidos: sin correspondencia demostrable (falla cerrada)')
}

// ---------- 6. Edición parcial con identificadores contextuales ----------
{
  const mapa = mapaDelDocumento(GUARDIANES)
  const reflexion = mapa.unidades.find((u) => u.tipo === 'seccion' && u.rotulo.includes('PREGUNTAS DE REFLEXIÓN'))!
  const instrucciones = mapa.unidades.find((u) => u.tipo === 'seccion' && u.rotulo.includes('INSTRUCCIONES'))!
  const ambigua = planificarEdicion(GUARDIANES, { cambios: [{ operacion: 'reformular', objetivo: ['R2'] }] })
  verificar(ambigua.via === 'aclaracion' && ambigua.motivo === 'identificador_ambiguo' && ambigua.objetivos.length === 2 && /más de un elemento con ese número: el número 2 de «INSTRUCCIONES» y la pregunta 2 de «PREGUNTAS DE REFLEXIÓN»/.test(mensajeDeDecision(ambigua, mapa) ?? ''),
    '6a. «R2» con una pregunta 2 en dos secciones: aclaración con ambas opciones, nunca se elige una')
  const id = idDeReactivo(2, reflexion.id)
  const d = planificarEdicion(GUARDIANES, { cambios: [{ operacion: 'reformular', objetivo: [id] }] })
  const plan = d.via === 'parches' ? d.plan : null
  verificar(!!plan?.vista && plan.vista.seccion === reflexion.id && plan.generar.length === 1 && plan.generar[0].unidad === 'R2',
    `6b. ${id}: el planificador de siempre en la vista de su sección (allí «R2» es único)`)
  const zonas = plan ? zonasParaPrompt(GUARDIANES, plan) : null
  verificar(!!zonas && zonas.zonas.length === 1 && zonas.zonas[0].actual.includes('¿A dónde pudo irse el agua') && zonas.encabezado.includes('Tema: El suelo que bebe'),
    '6c. Zonas para la generación: solo esa pregunta, con el contexto mínimo del documento')
  const actual = zonas?.zonas[0].actual ?? ''
  const nuevo = actual.replace('¿A dónde pudo irse el agua que no salió por abajo ni quedó en el charco?', '¿Hacia dónde se fue el agua que no salió por abajo ni se quedó en el charco?')
  const r = plan ? ensamblarEdicion(GUARDIANES, plan, { R2: nuevo }) : { motivo: 'sin_plan' }
  const final = 'texto' in r ? r.texto : ''
  verificar('texto' in r && final.includes('¿Hacia dónde se fue el agua') && final.slice(0, reflexion.inicio) === GUARDIANES.slice(0, reflexion.inicio) && final.endsWith(GUARDIANES.slice(reflexion.fin)) && final.includes('2. Con tu equipo, viertan'),
    '6d. Ensamblado: cambia solo la pregunta 2 de REFLEXIÓN; el paso 2 de INSTRUCCIONES y todo lo demás quedan idénticos')
  verificar('texto' in r && !r.residuales.some((x) => x.defecto === 'numeracion_duplicada'), '6e. El documento resultante no recibe avisos falsos de numeración')
  const cruzada = planificarEdicion(GUARDIANES, { cambios: [{ operacion: 'reformular', objetivo: [idDeReactivo(1, instrucciones.id), idDeReactivo(1, reflexion.id)] }] })
  verificar(cruzada.via === 'aclaracion' && cruzada.motivo === 'alcance_entre_secciones', '6f. Un alcance que cruza secciones con numeración propia: aclaración (por partes)')
  const eliminar = planificarEdicion(GUARDIANES, { cambios: [{ operacion: 'eliminar', objetivo: [id] }] })
  verificar(eliminar.via === 'aclaracion' && eliminar.motivo === 'operacion_por_seccion_no_disponible', '6g. Eliminar en una sección (cambiaría cantidades del documento): aclaración, sin cambios')
  const ex = examen('1. a\n2. b\n1. a\n2. a')
  const mx = mapaDelDocumento(ex)
  const s2 = mx.unidades.find((u) => u.tipo === 'seccion' && u.rotulo.includes('PARTE 2'))!
  const separadas = planificarEdicion(ex, { cambios: [{ operacion: 'corregir', objetivo: [idDeReactivo(1, s2.id)] }] })
  verificar(separadas.via === 'documento_vigente' && separadas.motivo === 'claves_fuera_de_la_seccion', '6h. Sección cuyas respuestas están en otra sección: documento vigente (falla cerrada)')
  const normal = mapaDelDocumento(readFileSync(join(RAIZ, 'scripts/fixtures/estructura/r30-t1-examen-fotosintesis-5.txt'), 'utf8'))
  verificar(normal.unidades.filter((u) => u.tipo === 'reactivo' || u.tipo === 'clave').every((u) => /^R\d+(\.clave)?$/.test(u.id)), '6i. Examen sin reinicios: los identificadores R<n> de siempre')
  verificar(leerIdReactivo('S5.R2.clave')?.clave === true && leerIdReactivo('S5.R2')?.seccion === 'S5' && idEnVista('S5.R2.clave') === 'R2.clave' && leerIdReactivo('S5.P2') === null,
    '6j. Identificadores centralizados: construcción, lectura y traslado a la vista')
  const nivel0 = alcanceValido({ cambios: [{ operacion: 'corregir', objetivo: ['S5.R2'] }, { operacion: 'corregir', objetivo: ['S5.R3.clave'] }] })
  const invalido = alcanceValido({ cambios: [{ operacion: 'corregir', objetivo: ['S5.R'] }] })
  verificar(nivel0?.cambios.length === 2 && invalido?.cambios.length === 0, '6k. Nivel0 acepta S<k>.R<n>(.clave) del mapa y rechaza formas incompletas')

  // Citas: con la vista, un ancla de otra sección sobrevive; la de la pregunta reescrita no.
  if (plan && 'texto' in r) {
    const fuera = renglonesDe(GUARDIANES).find((x) => x.huella && GUARDIANES.slice(x.inicio, x.fin).includes('Midan el agua'))!
    const dentro = renglonesDe(GUARDIANES).find((x) => x.huella && GUARDIANES.slice(x.inicio, x.fin).includes('¿A dónde pudo irse'))!
    const v = anclasVigentes([fuera.huella!, dentro.huella!], GUARDIANES, final, plan)
    verificar(v.vigentes.length === 1 && v.vigentes[0] === fuera.huella && v.invalidadas === 1, '6l. Citas: el ancla del paso 4 (otra sección) sobrevive; la de la pregunta reescrita se invalida')
  } else verificar(false, '6l. Citas: plan disponible')
}

console.log(`\n${total - fallos}/${total} verificaciones correctas`)
if (fallos) { console.log(`${fallos} prueba(s) fallaron.`); process.exit(1) }
console.log('Todas las pruebas pasaron.')
