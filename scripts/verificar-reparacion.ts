// scripts/verificar-reparacion.ts
//
// V3-B (reparación localizada) y defectos deterministas de la ronda real del
// 22-dic-2026 (ab18b90), con cliente de IA SIMULADO (sin red ni costo):
//   npx tsx scripts/verificar-reparacion.ts

import { readFileSync } from 'node:fs'
import { contextoDeDestino, gradoExplicito } from '../lib/acervo/evidencia'
import { conIdentidadMaterial, tipoMaterialDelTexto, tipoMaterialExplicito, tituloDeMaterialSolicitado } from '../lib/asistente/documentos'
import { tipoDelDocumento } from '../lib/asistente/confirmacionOperacion'
import { advertenciaMaterial } from '../lib/verificacion/advertencia'
import { corregirMaterial } from '../lib/verificacion/correccion'
import { auditarReactivos, evaluarReactivo, reactivosDe } from '../lib/verificacion/reactivos'
import { lineaReparacion, reactivosParaReparar, repararMaterial, solicitudReparacion, instruccionesReparacion } from '../lib/verificacion/reparacion'

let fallos = 0
const verificar = (ok: boolean, nombre: string) => { console.info(`${ok ? '✓' : '✗'} ${nombre}`); if (!ok) fallos++ }
const F = (n: string) => readFileSync(`scripts/fixtures/materiales-reales/${n}`, 'utf8')
const T1 = F('r4-t1-examen-suma-5.txt')
const T2 = F('r4-t2-cuestionario-multiplicacion-6.txt')
const T3 = F('r4-t3-cuestionario-editado.txt')
const T5 = F('r4-t5-actividad-resta-4.txt')
const RUBRICA = F('r3-rubrica-exposicion.txt')

type Propuesta = { reactivo: number; opciones: { letra: string; texto: string }[]; clave: string; procedimiento: string }
const op = (pares: [string, string][]) => pares.map(([letra, texto]) => ({ letra, texto }))
// Cliente simulado: registra cada llamada y responde lo indicado.
function simulado(respuesta: (() => unknown) | { reparaciones: Propuesta[]; no_reparables?: number[] }) {
  const llamadas: { system: string; contenido: string; modelo: string }[] = []
  const cliente = { messages: { create: async (p: { system: string; model: string; messages: { content: string }[] }) => {
    llamadas.push({ system: p.system, contenido: p.messages[0].content, modelo: p.model })
    if (typeof respuesta === 'function') return respuesta()
    return { content: [{ type: 'text', text: JSON.stringify({ no_reparables: [], ...respuesta }) }], stop_reason: 'end_turn', usage: { input_tokens: Math.ceil(p.messages[0].content.length / 3.5) + 300, output_tokens: 180 } }
  } } } as never
  return { cliente, llamadas }
}
const DESTINO_5 = { nivel: 'primaria' as const, grado: 5, fase: 5 }
const REP_T1: Propuesta[] = [
  { reactivo: 1, opciones: op([['a', '2/6'], ['b', '2/4'], ['c', '3/4'], ['d', '2/8']]), clave: 'c', procedimiento: '' },
  { reactivo: 2, opciones: op([['a', '2/9'], ['b', '1/2'], ['c', '2/3'], ['d', '2/6']]), clave: 'b', procedimiento: '' },
  { reactivo: 3, opciones: op([['a', '4/12'], ['b', '4/8'], ['c', '5/8'], ['d', '3/4']]), clave: 'c', procedimiento: '' },
  { reactivo: 4, opciones: op([['a', '3/15'], ['b', '3/10'], ['c', '5/10'], ['d', '3/5']]), clave: 'c', procedimiento: '' },
]
const REP_R6: Propuesta = { reactivo: 6, opciones: op([['a', '1/2 × 1/2'], ['b', '1/3 × 1/4'], ['c', '2/4 × 1/4'], ['d', '1/8 × 1/2']]), clave: 'a', procedimiento: '' }
const problemas = (t: string) => auditarReactivos(t).problemas.map((p) => `r${p.numero}.${p.problema}`)
const fueraDe = (a: string, b: string, numeros: number[]) => {
  // Renglones distintos entre a y b: todos deben pertenecer a los reactivos indicados.
  const ra = reactivosDe(a)
  const la = a.split('\n'); const lb = b.split('\n')
  let pos = 0
  return la.length === lb.length && la.every((l, i) => { const inicio = pos; pos += l.length + 1; return l === lb[i] || ra.some((r) => numeros.includes(r.numero) && ((inicio >= r.inicio && inicio < r.fin) || r.claves.some((c) => c.inicio === inicio))) })
}

;(async () => {
  // A. Objetivo matemático del reactivo
  const r5 = reactivosDe(T1).find((r) => r.numero === 5)!
  verificar(!evaluarReactivo(r5).verificable && evaluarReactivo(r5).problemas.length === 0 && !problemas(T1).some((p) => p.startsWith('r5.')),
    'A1. T1 R5 («¿cuál es el denominador común…?»): pregunta por una propiedad, no por el resultado → no verificable, sin falsos defectos')
  verificar(JSON.stringify(problemas(T1)) === JSON.stringify(['r1.opciones_equivalentes', 'r2.multiples_correctas', 'r3.opciones_equivalentes', 'r4.multiples_correctas']),
    'A2. T1: el analizador reconoce exactamente los cuatro reactivos afectados (R1–R4)')
  const sinVerificar = (e: string) => !evaluarReactivo(reactivosDe(`1. ${e}\na) 9/12\nb) 3/4\nc) 1/2\nRespuesta correcta: b) 3/4`)[0]).verificable
  verificar(sinVerificar('Simplifica el resultado de 1/4 + 1/2') && sinVerificar('¿Qué numerador tiene el resultado de 1/4 + 2/4?') && sinVerificar('¿Cuál es el primer paso para resolver 1/4 + 1/2?') && !sinVerificar('¿Cuánto es 1/4 + 1/2?'),
    'A3. Equivalencia, simplificación, numerador o procedimiento → no verificables; «¿Cuánto es…?» sigue verificable')
  verificar(reactivosParaReparar(T1, corregirMaterial(T1).reparacion).every((r) => r.numero !== 5), 'A4. T1 R5 queda fuera de toda reparación automática')

  // B. Grado explícito
  const g = { nivel: 'primaria' as const, grado: 3, fase: 4 }
  const d = (m: string, grupo: typeof g | { nivel: 'secundaria'; grado: number; fase: number } | { nivel: null; grado: null; fase: null } = g) => contextoDeDestino({ mensaje: m, documentoEditado: null, grupo })
  verificar(d('Ahora hazme un cuestionario de 6 preguntas de opción múltiple sobre multiplicación de fracciones para 6°.').grado === 6 && d('para 6°').fase === 5 && d('una actividad para sexto').grado === 6 && d('de 4to grado').fase === 4 && d('Hazme una actividad de 6 ejercicios de resta de fracciones con respuestas para 4°.').grado === 4,
    'B1. «para 6°», «para sexto», «de 4to grado», «para 4°» → grado explícito con el nivel del grupo (T2 ya no toma 3°/F4)')
  verificar(gradoExplicito('Hazme 6 ejercicios') === null && gradoExplicito('quita la pregunta 5') === null && gradoExplicito('resta un cuarto de litro') === null && gradoExplicito('el 22 de diciembre') === null && gradoExplicito('3/4 de pastel') === null && gradoExplicito('quedó en 1° lugar') === null && gradoExplicito('6 o 7 ejercicios') === null,
    'B2. Cantidades, números de reactivo, fracciones, fechas y lugares no son grados')
  verificar(d('examen para 6°', { nivel: 'secundaria', grado: 1, fase: 6 }).origen === 'grupo' && d('examen para 3°', { nivel: 'secundaria', grado: 1, fase: 6 }).fase === 6 && d('examen para 5°', { nivel: null, grado: null, fase: null }).nivel === 'primaria' && d('examen para 2°', { nivel: null, grado: null, fase: null }).origen === 'grupo',
    'B3. Nivel del grupo solo si el grado es compatible (6° no existe en secundaria); sin nivel, 4°–6° son primaria y 1°–3° no se adivinan')
  verificar(contextoDeDestino({ mensaje: 'Agrégale dos preguntas', documentoEditado: T2, grupo: g }).origen === 'documento' && contextoDeDestino({ mensaje: 'Hazlo para 4°', documentoEditado: T2, grupo: g }).grado === 4,
    'B4. Prioridad: grado explícito > documento en modificación > grupo')

  // C. Identidad documental
  verificar(tipoMaterialExplicito('Ahora hazme un cuestionario de 6 preguntas') === 'CUESTIONARIO' && tipoMaterialExplicito('Hazme un examen de 8 preguntas') === 'EXAMEN' && tipoMaterialExplicito('Hazme una actividad de 6 ejercicios') === 'ACTIVIDAD' && tipoMaterialExplicito('una actividad para repasar antes del examen') === null && tituloDeMaterialSolicitado('Hazme algo de fracciones') === 'ACTIVIDAD',
    'C1. Tipo explícito: cuestionario, examen y actividad; si se nombran dos tipos, no hay intención inequívoca')
  verificar(conIdentidadMaterial(T2, tipoMaterialExplicito('cuestionario de multiplicación para 6°')).startsWith('📝 CUESTIONARIO\nFase: Fase 5') && conIdentidadMaterial(T2, 'CUESTIONARIO').slice('📝 CUESTIONARIO'.length) === T2.slice('📝 ACTIVIDAD'.length) && conIdentidadMaterial('📋 PLANEACIÓN DIDÁCTICA', 'EXAMEN') === '📋 PLANEACIÓN DIDÁCTICA',
    'C2. T2: el título generado «📝 ACTIVIDAD» pasa a «📝 CUESTIONARIO» sin tocar el resto; otros documentos nunca cambian')
  const cuestionario = conIdentidadMaterial(T2, 'CUESTIONARIO')
  verificar(tipoMaterialExplicito('Agrégale dos preguntas más', { modificacion: true }) === null && tipoMaterialExplicito('Agrégale dos ejercicios', { modificacion: true }) === null && tipoMaterialExplicito('Conviértelo en examen', { modificacion: true }) === 'EXAMEN'
    && conIdentidadMaterial(T3, tipoMaterialExplicito('Agrégale dos preguntas más', { modificacion: true }) ?? tipoMaterialDelTexto(cuestionario)).startsWith('📝 CUESTIONARIO'),
    'C3. Modificación: conserva la identidad del documento (T3 sigue siendo cuestionario) salvo conversión explícita')
  verificar(tipoDelDocumento(cuestionario) === 'cuestionario', 'C4. Tipo documental derivado del título (avisos, archivos, voz) reconoce el cuestionario')

  // 2. Escalas de rúbrica
  const escala = corregirMaterial(RUBRICA)
  verificar(escala.cambio && escala.cambios.length === 1 && escala.cambios[0].despues.startsWith('6-8 puntos') && !auditarReactivos(escala.texto).material.length,
    '2a. Rúbrica 6 criterios × 1–4 (rango 6–24) con «1-8»: solo el límite inferior pasa a 6; niveles y criterios intactos')
  const conHueco = corregirMaterial(RUBRICA.replace('16-21 puntos', '17-21 puntos'))
  const traslape = corregirMaterial(RUBRICA.replace('16-21 puntos', '15-21 puntos'))
  verificar(!conHueco.cambio && !traslape.cambio && conHueco.correcciones[0]?.motivo === 'ambigua' && traslape.correcciones[0]?.motivo === 'ambigua',
    '2b. Con huecos o traslapes internos (varias reparaciones posibles), la escala no se modifica')
  verificar(!corregirMaterial(escala.texto).cambio, '2c. Idempotente: una escala ya coherente no cambia')

  // 3–5. V3-B
  const v3a = corregirMaterial(T1, { destino: DESTINO_5 })
  const s1 = simulado({ reparaciones: REP_T1 })
  const r1 = await repararMaterial(s1.cliente, v3a.texto, v3a.reparacion, { destino: DESTINO_5 })
  verificar(s1.llamadas.length === 1 && s1.llamadas[0].modelo === 'claude-haiku-5-5' && ['REACTIVO 1', 'REACTIVO 2', 'REACTIVO 3', 'REACTIVO 4'].every((x) => s1.llamadas[0].contenido.includes(x)) && !s1.llamadas[0].contenido.includes('REACTIVO 5') && !s1.llamadas[0].contenido.includes('PUNTAJE'),
    '3a. T1: UNA sola llamada Haiku con los cuatro reactivos afectados, solo sus bloques (ni R5 ni el resto del documento)')
  verificar(r1.estado === 'reparado' && problemas(r1.texto).length === 0 && reactivosDe(r1.texto).length === 8 && fueraDe(v3a.texto, r1.texto, [1, 2, 3, 4]) && reactivosDe(r1.texto).every((r, i) => r.enunciado === reactivosDe(T1)[i].enunciado),
    '3b. T1 R1–R4 reparados y validados: sin defectos, mismos enunciados y numeración, el resto del documento idéntico')
  const s2 = simulado({ reparaciones: [REP_R6] })
  const v3a2 = corregirMaterial(cuestionario, { destino: DESTINO_5 })
  const r2 = await repararMaterial(s2.cliente, v3a2.texto, v3a2.reparacion, { destino: DESTINO_5 })
  verificar(r2.estado === 'reparado' && problemas(r2.texto).length === 0 && evaluarReactivo(reactivosDe(r2.texto).find((r) => r.numero === 6)!).correctas.join() === 'a' && s2.llamadas.length === 1,
    '3c. T2 R6 (tres opciones correctas a, c, d): queda una sola correcta (la clave a), validada')
  const s3 = simulado({ reparaciones: [REP_R6] })
  const v3a3 = corregirMaterial(T3, { destino: DESTINO_5 })
  const r3 = await repararMaterial(s3.cliente, v3a3.texto, v3a3.reparacion, { destino: DESTINO_5 })
  verificar(r3.estado === 'reparado' && problemas(r3.texto).length === 0 && reactivosDe(r3.texto).length === 8 && fueraDe(T3, r3.texto, [6]),
    '3d. T3 (edición): el defecto heredado de R6 se repara y los siete reactivos restantes quedan intactos')
  const s5 = simulado({ reparaciones: [] })
  const v3a5 = corregirMaterial(T5, { destino: { nivel: 'primaria', grado: 4, fase: 4 } })
  const r5b = await repararMaterial(s5.cliente, v3a5.texto, v3a5.reparacion)
  verificar(s5.llamadas.length === 0 && r5b.estado === 'sin_defectos' && r5b.texto === T5 && !v3a5.cambio, '3e. T5 (material correcto): intacto y cero llamadas adicionales')

  // 4. Aceptación
  const sMala = simulado({ reparaciones: [REP_T1[0], { ...REP_T1[1], opciones: op([['a', '2/9'], ['b', '1/2'], ['c', '1/2'], ['d', '2/6']]) }, { ...REP_T1[2], opciones: op([['a', '4/12'], ['b', '4/8'], ['c', '5/8']]) }, { ...REP_T1[3], clave: 'd' }] })
  const rMala = await repararMaterial(sMala.cliente, v3a.texto, v3a.reparacion)
  const det = Object.fromEntries(rMala.reactivos.map((x) => [x.numero, `${x.resultado}:${x.motivo}`]))
  verificar(rMala.estado === 'parcial' && det[1] === 'aplicada:validada' && det[2].startsWith('rechazada:persiste') && det[3] === 'rechazada:forma_invalida' && det[4].startsWith('rechazada') && fueraDe(v3a.texto, rMala.texto, [1])
    && problemas(rMala.texto).join() === 'r2.multiples_correctas,r3.opciones_equivalentes,r4.multiples_correctas',
    '4a. Reparaciones inválidas (sigue con dos correctas, falta una opción, clave a otra opción equivalente) se rechazan y SOLO ese bloque se revierte')
  const sAjena = simulado({ reparaciones: [...REP_T1, { reactivo: 6, opciones: op([['a', '1'], ['b', '2'], ['c', '3'], ['d', '4']]), clave: 'a', procedimiento: '' }, { reactivo: 8, opciones: op([['a', 'x'], ['b', 'y'], ['c', 'z'], ['d', 'w']]), clave: 'a', procedimiento: '' }] })
  const rAjena = await repararMaterial(sAjena.cliente, v3a.texto, v3a.reparacion)
  verificar(rAjena.texto === r1.texto && rAjena.reactivos.length === 4, '4b. Una salida de IA no puede modificar reactivos ajenos a la solicitud (R6 y R8 devueltos se ignoran)')
  const conProcedimiento = '1. ¿Cuánto es 1/3 + 1/6?\na) 2/9\nb) 1/2\nc) 3/6\nd) 2/6\nRespuesta correcta: b) 1/2\nProcedimiento: 1/3 = 2/6, entonces 2/6 + 1/6 = 3/6\n\n2. ¿Cuánto es 1 + 1?\na) 2\nb) 3\nRespuesta correcta: a) 2'
  const sProc = simulado({ reparaciones: [{ reactivo: 1, opciones: op([['a', '2/9'], ['b', '1/2'], ['c', '2/3'], ['d', '2/6']]), clave: 'b', procedimiento: '1/3 = 2/6, entonces 2/6 + 1/6 = 3/5' }] })
  const rProc = await repararMaterial(sProc.cliente, conProcedimiento, corregirMaterial(conProcedimiento).reparacion)
  verificar(rProc.estado === 'sin_cambios' && rProc.texto === conProcedimiento && rProc.reactivos[0].motivo !== 'validada', '4c. Un procedimiento reparado que no llega a la clave se rechaza (sin nuevos errores)')

  // 5. Fallos
  const timeout = simulado(() => { const e = new Error('Request timed out.'); e.name = 'APIConnectionTimeoutError'; throw e })
  const rT = await repararMaterial(timeout.cliente, v3a.texto, v3a.reparacion)
  const invalida = simulado(() => ({ content: [{ type: 'text', text: '{"reparaciones": "no"}' }], stop_reason: 'end_turn', usage: { input_tokens: 10, output_tokens: 5 } }))
  const rI = await repararMaterial(invalida.cliente, v3a.texto, v3a.reparacion)
  const truncada = simulado(() => ({ content: [{ type: 'text', text: '{"reparaciones": [' }], stop_reason: 'max_tokens', usage: { input_tokens: 10, output_tokens: 2000 } }))
  const rM = await repararMaterial(truncada.cliente, v3a.texto, v3a.reparacion)
  verificar(rT.estado === 'error' && rT.motivoError === 'timeout' && rT.texto === v3a.texto && rI.motivoError === 'json_invalido' && rI.texto === v3a.texto && rM.motivoError === 'truncado' && rM.texto === v3a.texto && timeout.llamadas.length === 1,
    '5a. Timeout, salida estructurada inválida o truncada → se conserva el texto de V3-A, sin reintentos')
  verificar(advertenciaMaterial(rT.texto) === 'Revisa antes de usar: el reactivo 1 tiene opciones con el mismo valor; el reactivo 2 tiene más de una opción correcta; el reactivo 3 tiene opciones con el mismo valor; el reactivo 4 tiene más de una opción correcta. Puedes pedirme que lo corrija.'
    && advertenciaMaterial(r1.texto) === null && advertenciaMaterial(T5) === null,
    '5b. Errores residuales confirmados → advertencia específica; material reparado o correcto → ninguna')
  const sesgado = Array.from({ length: 8 }, (_, i) => `${i + 1}. ¿Cuánto es ${i + 1} + 1?\na) ${i + 2}\nb) ${i + 9}\nc) ${i + 20}\nRespuesta correcta: a) ${i + 2}`).join('\n\n')
  verificar(auditarReactivos(sesgado).calidad.length > 0 && advertenciaMaterial(sesgado) === null && advertenciaMaterial(F('examen-sistema-solar.txt')) === null,
    '5c. Sin advertencias rutinarias: observaciones de calidad (claves uniformes) o contenido no verificable no generan aviso')
  verificar(/^\[REPARACION\] ruta=chat estado=reparado llamadas=1 solicitados=4 aplicadas=4 detalle=r1\.aplicada\.validada;r2/.test(lineaReparacion(r1, 'chat')) && !lineaReparacion(r1, 'chat').includes('3/4'),
    '5d. Telemetría sin contenido: estado, llamadas, reactivos, resultado, tamaño, tokens, tiempo y costo')

  // Costo con el tamaño real de las solicitudes de esta ronda.
  const tam = (t: string, destino = DESTINO_5) => { const m = corregirMaterial(t, { destino }); const rs = reactivosParaReparar(m.texto, m.reparacion); return { c: solicitudReparacion(rs, destino).length + instruccionesReparacion().length, n: rs.length } }
  // Calibrado con el verificador real (22-dic): ~2,500 tokens fijos de esquema y
  // formato estructurado, ~3 caracteres por token y ~800 de razonamiento.
  const estimar = (x: { c: number; n: number }) => { const entrada = Math.ceil(x.c / 3) + 2500; const salida = 800 + 120 * x.n; return { entrada, salida, costo: (entrada * 0.1 + salida * 0.5) / 1e6 } }
  console.info(`\ncosto estimado (Haiku 5.5, US$0.10/M entrada, US$0.50/M salida):`)
  for (const [n, t] of [['T1 (4 reactivos)', T1], ['T2 (1 reactivo)', cuestionario], ['T3 (1 reactivo)', T3]] as const) { const x = tam(t); const e = estimar(x); console.info(`  ${n}: ${x.c} caracteres de solicitud ≈ ${e.entrada} tokens de entrada + ≈ ${e.salida} de salida → ≈ US$${e.costo.toFixed(5)}`) }

  console.info('')
  if (fallos) { console.info(`${fallos} prueba(s) fallaron.`); process.exit(1) }
  console.info('Todas las pruebas pasaron.')
  process.exit(0)
})().catch((e) => { console.info('fallo:', e); process.exit(1) })
