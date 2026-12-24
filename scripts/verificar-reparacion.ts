// scripts/verificar-reparacion.ts
//
// V3-B (reparación localizada) y defectos deterministas de la ronda real del
// 22-dic-2026 (ab18b90), con cliente de IA SIMULADO (sin red ni costo):
//   npx tsx scripts/verificar-reparacion.ts

import { readFileSync } from 'node:fs'
import { contextoDeDestino, gradoExplicito } from '../lib/acervo/evidencia'
import { conIdentidadMaterial, tipoMaterialDelTexto, tipoMaterialExplicito, tituloDeMaterialSolicitado } from '../lib/asistente/documentos'
import { tipoDelDocumento } from '../lib/asistente/confirmacionOperacion'
import { advertenciaDeResiduales, leerResiduales } from '../lib/verificacion/advertencia'
import { ajustarCitas, corregirMaterial } from '../lib/verificacion/correccion'
import { auditarReactivos, evaluarReactivo, integridadDe, reactivosDe } from '../lib/verificacion/reactivos'
import { APIConnectionTimeoutError, APIUserAbortError } from '@anthropic-ai/sdk'
import { costoEstimadoUsd, medirCliente, TelemetriaTurno } from '../lib/asistente/telemetriaUso'
import { marcadorFuentesConfirmadas, marcadorResiduales, mensajeDeRespuesta } from '../lib/asistente/textoFinalChat'
import { textoParaCopiar } from '../lib/asistente/copiarRespuesta'
import { advertenciaMaterial, cambiosPorRenglon, lineaIntegridad, lineaReparacion, residualesDe, nivelesDeValidacion, reactivosParaReparar, repararIntegridad, repararMaterial, repararReactivoProgramatico, solicitudReparacion, instruccionesReparacion } from '../lib/verificacion/reparacion'
import { motivoErrorApi } from '../lib/verificacion/verificador'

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

  // 3. Reparación programática (sin IA): cliente que falla si se le llama
  const sinIA = () => simulado(() => { throw new Error('no debía llamarse a la IA') })
  const reparar = async (t: string, destino: typeof DESTINO_5 | null = DESTINO_5, s = sinIA()) => { const v = corregirMaterial(t, { destino }); return { v, s, r: await repararMaterial(s.cliente, v.texto, v.reparacion, { destino }) } }
  const t4 = await reparar(T1)
  verificar(t4.s.llamadas.length === 0 && t4.r.programaticas === 4 && t4.r.estado === 'reparado' && problemas(t4.r.texto).length === 0 && reactivosDe(t4.r.texto).length === 8 && fueraDe(t4.v.texto, t4.r.texto, [1, 2, 3, 4]) && reactivosDe(t4.r.texto).every((r, i) => r.enunciado === reactivosDe(T1)[i].enunciado),
    '3a. Ronda 4, T1: R1–R4 reparados por código (CERO llamadas): sin defectos, mismos enunciados y numeración, el resto idéntico')
  const T1R5 = F('r5-t1-examen-multiplicacion-6.txt')
  const t1 = await reparar(T1R5, { nivel: 'primaria', grado: 6, fase: 5 } as never)
  const r8 = reactivosDe(t1.r.texto).find((r) => r.numero === 8)!
  const bloque8 = t1.r.texto.slice(r8.inicio, r8.fin)
  verificar(t1.s.llamadas.length === 0 && t1.r.programaticas === 5 && problemas(t1.r.texto).length === 0 && evaluarReactivo(r8).correctas.join() === 'b' && !/opciones c\) y d\)|se recomienda al docente/.test(bloque8) && bloque8.includes('Resultado: 1/6.'),
    '3b. Ronda 5, T1 (R2, R4, R7, R8, R10): todo por código; R8 conserva la clave b y su explicación pierde la oración sobre «c) y d)» (plantilla determinista)')
  const r7 = t1.r.reactivos.find((x) => x.numero === 7)!
  verificar(r7.resultado === 'aplicada' && r7.semantica === 'pendiente' && !evaluarReactivo(reactivosDe(t1.r.texto).find((r) => r.numero === 7)!).verificable && reactivosDe(t1.r.texto).find((r) => r.numero === 7)!.opciones.get('b')!.texto === '10/24',
    '3c. T1 R7 (problema redactado): la equivalencia se elimina conservando la clave, pero queda como reparación ESTRUCTURAL con verificación semántica pendiente (no se declara validado)')
  const T2R5 = F('r5-t2-cuestionario-sin-claves-6.txt')
  const sR4 = simulado({ reparaciones: [{ reactivo: 4, opciones: op([['a', '3/4 × 1/2'], ['b', '3/2 × 5/4'], ['c', '1/5 × 1/3'], ['d', '2/7 × 3/8']]), clave: 'b', procedimiento: '' }] })
  const t2 = await reparar(T2R5, { nivel: 'primaria', grado: 6, fase: 5 } as never, sR4)
  // R3 («¿qué operación…?», c y d valen 3/10) se detecta desde la ronda 6: la
  // pregunta no es sobre una forma, así que dos opciones del mismo valor son defecto.
  verificar(t2.r.programaticas === 4 && t2.r.reactivos.find((x) => x.numero === 3)?.semantica === 'pendiente' && t2.s.llamadas.length === 1 && t2.s.llamadas[0].contenido.includes('REACTIVO 4') && !/REACTIVO [1235]\b/.test(t2.s.llamadas[0].contenido) && problemas(t2.r.texto).length === 0
    && !/^\s*(?:respuesta(?:\s+correcta)?|clave)\s*:/im.test(t2.r.texto) && t2.r.texto.startsWith(T2R5.split('\n')[0]),
    '3d. Ronda 5, T2 (cuestionario SIN claves): R1, R2, R3 y R5 por código; solo R4 va a la IA (una llamada); no se agregan claves ni cambia la identidad')
  const r4T2 = reactivosDe(T2R5).find((r) => r.numero === 4)!
  verificar(evaluarReactivo(r4T2).tipo === 'comparacion' && evaluarReactivo(r4T2).problemas.includes('sin_opcion_correcta') && repararReactivoProgramatico(T2R5, 4, ['sin_opcion_correcta'] as never).hasOwnProperty('motivo'),
    '3e. T2 R4 («mayor que ambos factores»): la comparación exacta detecta que NINGUNA opción la cumple y el código no inventa una respuesta')
  const cmp = '1. ¿Cuál multiplicación da un resultado menor que ambos factores?\na) 1/2 × 1/3\nb) 2/3 × 3/4\nc) 3/2 × 4/3\nd) 5/4 × 2\nRespuesta correcta: a) 1/2 × 1/3\n\n2. ¿Cuánto es 1 + 1?\na) 2\nb) 3\nRespuesta correcta: a) 2'
  const tcmp = await reparar(cmp, null)
  verificar(evaluarReactivo(reactivosDe(cmp)[0]).correctas.join() === 'a,b' && tcmp.s.llamadas.length === 0 && evaluarReactivo(reactivosDe(tcmp.r.texto)[0]).correctas.join() === 'a',
    '3f. Comparación con dos opciones que la cumplen: el código sustituye la sobrante por una operación que NO la cumple (aritmética exacta)')
  const t3 = await reparar(F('r5-t3-cuestionario-editado.txt'), { nivel: 'primaria', grado: 6, fase: 5 } as never, simulado({ reparaciones: [{ reactivo: 4, opciones: op([['a', '3/4 × 1/2'], ['b', '3/2 × 5/4'], ['c', '1/5 × 1/3'], ['d', '2/7 × 3/8']]), clave: 'b', procedimiento: '' }] }))
  verificar(t3.r.programaticas === 5 && t3.s.llamadas.length === 1 && problemas(t3.r.texto).length === 0 && reactivosDe(t3.r.texto).length === 8, '3g. Ronda 5, T3 (edición): defectos heredados y el nuevo R7 por código; solo R4 a la IA')
  // Materiales correctos intactos y ninguna reparación falsa en TODOS los fixtures.
  const todos = ['actividad-multiplicacion-fracciones.txt', 'actividad-resta-fracciones.txt', 'cuestionario-estados-materia-v1.txt', 'examen-sistema-solar.txt', 'problemas-perimetro.txt', 'r3-examen-estados-materia-6.txt', 'r3-examen-sistema-solar-5.txt', 'r3-problemas-perimetro-sin-encabezado.txt', 'r4-t5-actividad-resta-4.txt', 'r5-t5-examen-sistema-solar-5.txt', 'r5-t4-rubrica-exposiciones.txt']
  let intactos = true
  for (const f of todos) { const x = await reparar(F(f), null); if (x.r.cambio || x.s.llamadas.length) intactos = false }
  verificar(intactos, `3h. ${todos.length} materiales correctos: completamente intactos y sin llamadas`)
  const idem = await reparar(t1.r.texto, null)
  verificar(!idem.r.cambio && idem.r.estado === 'sin_defectos' && idem.s.llamadas.length === 0, '3i. Idempotencia: reparar un material ya reparado no cambia nada')

  // 4. Respaldo con IA: aceptación
  const sMala = simulado({ reparaciones: [{ reactivo: 4, opciones: op([['a', '3/4 × 1/2'], ['b', '2/3 × 5/4'], ['c', '1/5 × 1/3'], ['d', '2/7 × 3/8']]), clave: 'b', procedimiento: '' }] })
  const mala = await reparar(T2R5, null, sMala)
  verificar(mala.r.estado === 'parcial' && mala.r.reactivos.find((x) => x.numero === 4)!.resultado === 'rechazada' && problemas(mala.r.texto).join() === 'r4.sin_opcion_correcta' && reactivosDe(mala.r.texto).find((r) => r.numero === 4)!.opciones.get('b')!.texto === '2/3 × 5/4',
    '4a. Propuesta de IA que no cumple la condición exacta: se rechaza y SOLO ese bloque queda como estaba (lo programático se conserva)')
  const sAjena = simulado({ reparaciones: [{ reactivo: 4, opciones: op([['a', '3/4 × 1/2'], ['b', '3/2 × 5/4'], ['c', '1/5 × 1/3'], ['d', '2/7 × 3/8']]), clave: 'b', procedimiento: '' }, { reactivo: 1, opciones: op([['a', '1'], ['b', '2'], ['c', '3'], ['d', '4']]), clave: 'a', procedimiento: '' }, { reactivo: 6, opciones: op([['a', 'x'], ['b', 'y'], ['c', 'z'], ['d', 'w']]), clave: 'a', procedimiento: '' }] })
  const ajena = await reparar(T2R5, { nivel: 'primaria', grado: 6, fase: 5 } as never, sAjena)
  verificar(ajena.r.texto === t2.r.texto, '4b. Una salida de IA no puede modificar reactivos ajenos a la solicitud (R1 y R6 devueltos se ignoran)')
  const contradictoria = '1. ¿Cuánto es 1/3 + 5/12?\na) 6/15\nb) 9/12\nc) 7/12\nRespuesta correcta: c) 7/12\nProcedimiento: 4/12 + 3/12 = 7/12\n\n2. ¿Cuánto es 1 + 1?\na) 2\nb) 3\nRespuesta correcta: a) 2'
  const propuestaProc = (p: string) => simulado({ reparaciones: [{ reactivo: 1, opciones: op([['a', '6/15'], ['b', '9/12'], ['c', '7/12']]), clave: 'b', procedimiento: p }] })
  const malProc = await reparar(contradictoria, null, propuestaProc('1/3 = 4/12, entonces 4/12 + 5/12 = 3/5'))
  const bienProc = await reparar(contradictoria, null, propuestaProc('1/3 = 4/12, entonces 4/12 + 5/12 = 9/12'))
  verificar(malProc.r.texto === malProc.v.texto && bienProc.r.estado === 'reparado' && bienProc.r.texto.includes('Respuesta correcta: b) 9/12') && bienProc.r.texto.includes('Procedimiento: 1/3 = 4/12, entonces 4/12 + 5/12 = 9/12'),
    '4c. Clave y explicación contradictorias: la IA corrige ambas; un procedimiento que no llega a la clave se rechaza')

  // 5. Fallos, costos y telemetría
  const timeout = simulado(() => { throw new APIConnectionTimeoutError() })
  const rT = await reparar(T2R5, null, timeout)
  const invalida = simulado(() => ({ content: [{ type: 'text', text: '{"reparaciones": "no"}' }], stop_reason: 'end_turn', usage: { input_tokens: 10, output_tokens: 5 } }))
  const rI = await reparar(T2R5, null, invalida)
  const truncada = simulado(() => ({ content: [{ type: 'text', text: '{"reparaciones": [' }], stop_reason: 'max_tokens', usage: { input_tokens: 10, output_tokens: 3000 } }))
  const rM = await reparar(T2R5, null, truncada)
  const soloCodigo = (x: typeof rT) => problemas(x.r.texto).join() === 'r4.sin_opcion_correcta'
  verificar(rT.r.motivoError === 'timeout' && rT.r.costoUsd === null && soloCodigo(rT) && rI.r.motivoError === 'json_invalido' && soloCodigo(rI) && rM.r.motivoError === 'truncado' && soloCodigo(rM) && timeout.llamadas.length === 1,
    '5a. Timeout (tipo real de la SDK), salida inválida o truncada → se conservan las reparaciones programáticas, sin reintentos; costo del timeout DESCONOCIDO (no cero)')
  verificar(motivoErrorApi(new APIConnectionTimeoutError()) === 'timeout' && motivoErrorApi(new APIUserAbortError()) === 'cancelada' && motivoErrorApi(new Error('x')).startsWith('excepcion:'),
    '5b. Clasificación de timeout y cancelación por los tipos reales de error de la SDK (reparación y observación)')
  verificar(advertenciaMaterial(rT.r.texto) === 'Revisa antes de usar: el reactivo 4 no tiene ninguna opción correcta. Puedes pedirme que lo corrija.' && advertenciaMaterial(t1.r.texto) === null && advertenciaMaterial(T5) === null,
    '5c. Advertencia solo para el error residual confirmado (R4 tras la falla); material reparado o correcto → ninguna')
  const sesgado = Array.from({ length: 8 }, (_, i) => `${i + 1}. ¿Cuánto es ${i + 1} + 1?\na) ${i + 2}\nb) ${i + 9}\nc) ${i + 20}\nRespuesta correcta: a) ${i + 2}`).join('\n\n')
  verificar(auditarReactivos(sesgado).calidad.length > 0 && advertenciaMaterial(sesgado) === null && advertenciaMaterial(F('examen-sistema-solar.txt')) === null,
    '5d. Sin advertencias rutinarias: observaciones de calidad o contenido no verificable no generan aviso')
  const linea = lineaReparacion(t2.r, 'chat')
  verificar(/^\[REPARACION\] ruta=chat estado=reparado programaticas=4 enviados_ia=1 aplicadas=5 rechazadas=0 semantica_pendiente=2 residuales=0 llamadas=1 detalle=r1\.programatica\.aplicada\.validada;r2\.programatica\.aplicada\.validada\.semantica_pendiente;r3\.programatica\.aplicada\.validada\.semantica_pendiente;r4\.ia\.aplicada/.test(linea) && / costo_usd=\d/.test(linea) && lineaReparacion(rT.r, 'chat').includes('costo_usd=desconocido') && !linea.includes('3/2'),
    '5e. Telemetría sin contenido: programáticas, enviados a IA, aceptadas, rechazadas, semántica pendiente, residuales, tokens, tiempo y costo (o «desconocido»)')
  verificar(costoEstimadoUsd('claude-haiku-5-5', { entrada: 3000, salida: 900, cacheEscritura: 0, cacheEscritura1h: 0, cacheLectura: 0, busquedas: 0 }) === 0.00075 && costoEstimadoUsd('claude-haiku-5-5', { entrada: 150_000, salida: 0, cacheEscritura: 0, cacheEscritura1h: 0, cacheLectura: 0, busquedas: 0 }) === 0.075 && costoEstimadoUsd('claude-sonnet-5-5', { entrada: 0, salida: 0, cacheEscritura: 0, cacheEscritura1h: 0, cacheLectura: 1_000_000, busquedas: 0 }) === 0.1,
    '5f. Tarifas oficiales (22-dic): Haiku 5.5 $0.10/$0.50 hasta 100K de prompt y $0.50/$2.50 por encima; Sonnet 5.5 lectura de caché 0.05× ($0.10)')

  const tel = new TelemetriaTurno({ requestId: 'r', ejecucion: 'e', turnoId: null, docenteId: 'd', canal: 'texto' })
  const medidoOk = medirCliente({ messages: { create: async () => ({ usage: { input_tokens: 3000, output_tokens: 900 } }) } } as never, tel, 'respuesta') as unknown as { messages: { create: (p: unknown) => Promise<unknown> } }
  const medidoFalla = medirCliente({ messages: { create: async () => { throw new APIConnectionTimeoutError() } } } as never, tel, 'herramienta') as unknown as { messages: { create: (p: unknown) => Promise<unknown> } }
  await medidoOk.messages.create({ model: 'claude-haiku-5-5' })
  await medidoFalla.messages.create({ model: 'claude-haiku-5-5' }).catch(() => {})
  const filasTel = tel.filas()
  verificar((filasTel[0].etapas as { llamadas_costo_desconocido?: number }).llamadas_costo_desconocido === 1 && filasTel[2].estado === 'error',
    '5g. Telemetría consolidada del turno: la llamada interrumpida queda como «llamadas_costo_desconocido», no como un costo cero válido')

  // 6. Integridad estructural (ronda 6, f8e75c1) antes del cálculo
  const R6T1 = F('r6-t1-examen-fracciones-4-integridad.txt')
  const R6T2 = F('r6-t2-cuestionario-sin-claves-4.txt')
  const R6T3 = F('r6-t3-cuestionario-ampliado.txt')
  const rs6 = reactivosDe(R6T1)
  verificar(rs6.length === 15 && rs6.every((r) => r.claves.length === 1 && r.claves[0].letra) && rs6.find((r) => r.numero === 6)!.claves[0].letra === 'c',
    '6a. T1: se leen las 15 claves con formato «Reactivo N — Respuesta: c) …» (antes, ninguna tenía letra)')
  const r4 = rs6.find((r) => r.numero === 4)!
  verificar(r4.apariciones!.length === 8 && integridadDe(r4).includes('bloque_duplicado') && integridadDe(r4).includes('opcion_autocorregida') && !evaluarReactivo(r4).verificable && evaluarReactivo(r4).problemas.includes('bloque_duplicado'),
    '6b. El lector conserva las 8 apariciones de R4 (dos bloques y la autocorrección); el reactivo NO queda «no verificable» en silencio: el defecto se registra')
  const i6 = repararIntegridad(R6T1, { fase: 4 })
  const r4b = reactivosDe(i6.texto).find((r) => r.numero === 4)!
  verificar(r4b.apariciones!.length === 4 && [...r4b.opciones.values()].map((o) => o.texto).join() === '1/8,2/8,3/8,6/8' && evaluarReactivo(r4b).correctas.join() === 'b' && !i6.texto.includes('no, mejor') && i6.resultados.some((x) => x.numero === 4 && x.defecto === 'bloque_duplicado' && x.resultado === 'reparada'),
    '6c. R4: se conserva el ÚNICO bloque cuyo cálculo da una sola correcta (2/8 = 1/4) y coincide con la clave; el otro bloque y su autocorrección desaparecen')
  const dosBloquesSinCalculo = '1. ¿Qué planeta es el más grande?\na) Marte\nb) Júpiter\nc) Venus\nd) Tierra\na) Saturno\nb) Júpiter\nc) Urano\nd) Mercurio\nRespuesta correcta: b) Júpiter\n\n2. ¿Cuánto es 1 + 1?\na) 2\nb) 3\nRespuesta correcta: a) 2'
  const sinCalculo = repararIntegridad(dosBloquesSinCalculo)
  verificar(sinCalculo.texto === dosBloquesSinCalculo && sinCalculo.resultados[0]?.resultado === 'residual' && sinCalculo.resultados[0]?.motivo === 'sin_bloque_comprobable',
    '6d. Bloques duplicados sin cálculo posible: la coincidencia con la clave NO basta; queda como residual explícito')
  const ceros = (t: string) => reactivosDe(t).filter((r) => [...r.opciones.values()].some((o) => /\/\s*0\b/.test(o.texto))).map((r) => r.numero)
  const i62 = repararIntegridad(R6T2, { fase: 4 })
  const i63 = repararIntegridad(R6T3, { fase: 4 })
  const unaCorrecta = (t: string, n: number) => { const e = evaluarReactivo(reactivosDe(t).find((r) => r.numero === n)!); return e.verificable && e.correctas.length === 1 }
  verificar(ceros(R6T1).join() === '7,8' && ceros(i6.texto).length === 0 && ceros(i62.texto).length === 0 && ceros(i63.texto).length === 0 && [7, 8].every((n) => unaCorrecta(i6.texto, n)) && unaCorrecta(i62.texto, 2) && [2, 12].every((n) => unaCorrecta(i63.texto, n)),
    '6e. Denominadores cero (T1 R7, R8; T2 R2; T3 R2, R12): sustituidos; cada reactivo queda calculable con UNA sola correcta (no se quita ni se agrega otra)')
  const ceroClave = '1. ¿Cuánto es 1/4 + 1/4?\na) 2/8\nb) 2/0\nc) 1/2\nd) 3/4\nRespuesta correcta: b) 2/0\n\n2. ¿Cuánto es 1 + 1?\na) 2\nb) 3\nRespuesta correcta: a) 2'
  const ceroSinCalculo = '1. Ana comió una parte del pastel. ¿Qué fracción le queda?\na) 1/4\nb) 3/0\nc) 1/2\nd) 3/4\n\n2. ¿Cuánto es 1 + 1?\na) 2\nb) 3'
  verificar(repararIntegridad(ceroClave).resultados[0]?.motivo === 'clave_en_opcion_invalida' && repararIntegridad(ceroSinCalculo).resultados[0]?.motivo === 'resultado_no_calculable' && advertenciaMaterial(ceroSinCalculo)!.includes('denominador cero'),
    '6f. Denominador cero señalado por la clave, o sin resultado calculable: no se adivina; residual explícito con advertencia')
  const auto = '1. ¿Cuánto es 1/8 + 2/8?\na) 3/16\nb) 3/8\nc) 2/8\nd) 4/16 no, mejor: 5/8\nRespuesta correcta: b) 3/8\n\n2. ¿Cuánto es 1 + 1?\na) 2\nb) 3\nRespuesta correcta: a) 2'
  const autoAmbigua = auto.replace('4/16 no, mejor: 5/8', '4/16 no, mejor: 5/8 perdón, 6/8')
  verificar(repararIntegridad(auto).texto.includes('d) 5/8\n') && repararIntegridad(autoAmbigua).resultados[0]?.resultado === 'residual',
    '6g. Autocorrección interna: queda el valor final cuando es inequívoco; con varias correcciones encadenadas, residual')
  const letras = '1. ¿Cuánto es 1/8 + 2/8?\na) 3/16\nb) 3/8\nc) 2/8\nc) 5/8\n\n2. ¿Cuánto es 1 + 1?\na) 2\nb) 3'
  const letrasClave = `${letras.replace('\n\n2.', '\nRespuesta correcta: c) 2/8\n\n2.')}`
  verificar(repararIntegridad(letras).texto.includes('c) 2/8\nd) 5/8') && repararIntegridad(letrasClave).resultados[0]?.motivo === 'clave_comprometida',
    '6h. Letras repetidas: se reasignan en orden sin clave; si la clave apunta a la letra repetida, residual (no se compromete la respuesta)')
  const vacia = '1. ¿Cuánto es 1/4 + 2/4?\na) 3/8\nb) 3/4\nc)\nd) 1/4\n\n2. ¿Cuánto es 1 + 1?\na) 2\nb) 3'
  const otros = '1. ¿Cuánto es 1/4 + 2/4?\na) 3/8\nb) 3/4\nc) 1/4\nRespuesta correcta: e) 1/2\n\n1. ¿Cuánto es 1 + 1?\na) 2\nb) 3\nc) 4'
  const res = repararIntegridad(otros, { opcionesEsperadas: 4 }).resultados.map((x) => `${x.defecto}.${x.resultado}`)
  verificar(!/c\)\s*\n/.test(repararIntegridad(vacia).texto) && unaCorrecta(repararIntegridad(vacia).texto, 1) && ['clave_sin_opcion.residual', 'numeracion_duplicada.residual', 'cantidad_opciones.residual'].every((x) => res.includes(x)),
    '6i. Opción vacía reparada; clave sin opción, numeración duplicada y cantidad de opciones distinta de la pedida: detectadas y residuales')
  const v6 = corregirMaterial(i6.texto)
  verificar(['r6.opciones_equivalentes', 'r13.opciones_equivalentes'].every((p) => problemas(i6.texto).includes(p)) && evaluarReactivo(reactivosDe(F('r4-t1-examen-suma-5.txt')).find((r) => r.numero === 5)!).problemas.length === 0,
    '6j. Equivalencias de R6 y R13 detectadas («representa» ya no las suprime); T1 R5 de la ronda 4 sigue sin falsos defectos')
  const forma = '1. Simplifica 6/8 a su mínima expresión.\na) 6/8\nb) 3/4\nc) 12/16\nd) 2/3\nRespuesta correcta: b) 3/4\n\n2. ¿Cuánto es 1 + 1?\na) 2\nb) 3\nRespuesta correcta: a) 2'
  verificar(problemas(forma).length === 0 && evaluarReactivo(reactivosDe(forma)[0]).verificable === false, '6k. Pregunta por una forma concreta (mínima expresión): 6/8, 3/4 y 12/16 son distintas a propósito, sin falso defecto')
  const fin6 = await repararMaterial(sinIA().cliente, v6.texto, v6.reparacion, { destino: { nivel: 'primaria', grado: 4, fase: 4 } })
  verificar(problemas(fin6.texto).length === 0 && fin6.llamadas === 0 && advertenciaMaterial(fin6.texto) === null && nivelesDeValidacion(fin6.texto, 2) === 'estructura_ok=15/15 calculo_ok=5 semantica_pendiente=2 semantica_respaldada=0 semantica_validada=0 verificacion_semantica=no_aplica',
    '6l. T1 completo: integridad → V3-A → V3-B programática, CERO llamadas, sin advertencia; niveles distinguen estructura, cálculo y semántica pendiente (nunca semántica validada)')
  const d6 = reactivosDe(fin6.texto).find((r) => r.numero === 6)!
  verificar([...d6.opciones.values()].every((o) => { const v = o.texto.match(/(\d+)\/(\d+)/); return !v || Number(v[1]) <= Number(v[2]) }),
    '6m. Calidad: en un problema de fracciones propias (parte de 1 metro) el distractor sustituto no excede la unidad')
  verificar(!/^\s*(?:respuesta(?:\s+correcta)?|clave)\s*:/im.test(i62.texto) && !/^\s*(?:respuesta(?:\s+correcta)?|clave)\s*:/im.test(i63.texto) && i63.texto.startsWith('📝 CUESTIONARIO'), '6n. Cuestionarios sin claves (T2, T3): no se agregan claves; identidad CUESTIONARIO')
  const correctos6 = ['actividad-multiplicacion-fracciones.txt', 'examen-sistema-solar.txt', 'r3-examen-estados-materia-6.txt', 'r4-t5-actividad-resta-4.txt', 'r5-t5-examen-sistema-solar-5.txt', 'r6-t4-rubrica-exposiciones.txt', 'r6-t5-examen-estados-materia-6.txt']
  verificar(correctos6.every((f) => { const x = repararIntegridad(F(f)); return x.texto === F(f) && !x.resultados.length }), `6o. ${correctos6.length} materiales correctos: integridad sin cambios ni hallazgos`)
  verificar([i6, i62, i63].every((x) => { const y = repararIntegridad(x.texto); return y.texto === x.texto && !y.resultados.some((z) => z.resultado === 'reparada') }), '6p. Idempotencia de la reparación estructural')
  const clavesAntes = R6T1.slice(R6T1.indexOf('🗝️'))
  const clavesDespues = fin6.texto.slice(fin6.texto.indexOf('🗝️'))
  verificar(clavesAntes === clavesDespues, '6q. Las explicaciones de la sección de claves se conservan íntegras')
  const quitados = cambiosPorRenglon(R6T1, i6.texto)
  const citaEnBloque = ajustarCitas([{ clave: 'E1', oracion: 'd) 4/16 no, mejor: 3/16' }], quitados)
  verificar(quitados.some((c) => c.antes.includes('4/16 no, mejor') && c.despues === '') && citaEnBloque[0].oracion.trim() === '',
    '6r. Renglones eliminados quedan registrados (antes → vacío) para revalidar o descartar las citas que los respaldaban')
  verificar(!lineaIntegridad(i6.resultados, 'chat', nivelesDeValidacion(i6.texto, 0), 1).match(/\d+\/\d+\s*(?:no|mejor)|6\/16|2\/0/), '6s. Telemetría de integridad sin opciones originales ni modificadas')

  // 7. Residuales: el servidor es la única fuente de la advertencia
  const resFalla = residualesDe(rT.r.texto)
  verificar(JSON.stringify(resFalla) === JSON.stringify([{ reactivo: 4, defecto: 'sin_opcion_correcta' }]) && residualesDe(fin6.texto).length === 0 && residualesDe(T5).length === 0,
    '7a. Residuales del material DEFINITIVO: solo lo que queda sin resolver (R4 tras la falla); nada para defectos ya reparados ni materiales correctos')
  const tresOpciones = '1. ¿Cuánto es 1/4 + 1/4?\na) 2/8\nb) 1/2\nc) 3/4\nRespuesta correcta: b) 1/2\n\n2. ¿Cuánto es 1 + 1?\na) 2\nb) 3\nc) 4\nd) 5\nRespuesta correcta: a) 2'
  verificar(residualesDe(tresOpciones, { opcionesEsperadas: 4 }).some((x) => x.reactivo === 1 && x.defecto === 'cantidad_opciones') && !residualesDe(tresOpciones).length
    && advertenciaDeResiduales(residualesDe(tresOpciones, { opcionesEsperadas: 4 }))!.includes('el reactivo 1 no tiene la cantidad de opciones que pediste'),
    '7b. La cantidad de opciones pedida explícitamente llega como residual del servidor (el cliente no interpreta el pedido)')
  verificar(advertenciaDeResiduales(resFalla) === advertenciaMaterial(rT.r.texto) && advertenciaDeResiduales([]) === null && advertenciaDeResiduales(undefined) === null,
    '7c. La advertencia del cliente se arma SOLO con los residuales recibidos (sin analizar el texto); mensajes históricos sin residuales: sin advertencia')
  verificar(leerResiduales([{ reactivo: 4, defecto: 'sin_opcion_correcta' }, { reactivo: 4, defecto: 'sin_opcion_correcta' }, { reactivo: 0, defecto: 'opcion_vacia' }, { reactivo: 2, defecto: 'inventado' }, { reactivo: null, defecto: 'escala_incompleta' }, 'x']).length === 2,
    '7d. Lectura defensiva idéntica a la base: lista cerrada, reactivo 1..99 o null, sin duplicados')
  const crudoConMarcas = `📝 EXAMEN\n\n1. ¿Cuánto es 1/4 + 1/4?${marcadorResiduales(resFalla)}${marcadorFuentesConfirmadas([{ tipo: 'acervo', identidad: 'edu:sep:x', autoridad: 'factual', titulo: 'L', url: 'https://x.gob.mx', pagina: 1, ciclo: null, edicionAnterior: false, nota: 'p. 1', consultadoEn: '2026-12-22T00:00:00Z' } as never])}`
  const msg = mensajeDeRespuesta(crudoConMarcas)!
  verificar(msg.texto === '📝 EXAMEN\n\n1. ¿Cuánto es 1/4 + 1/4?' && JSON.stringify(msg.residuales) === JSON.stringify(resFalla) && !textoParaCopiar({ id: 'm', rol: 'asistente', texto: msg.texto, creadoEn: 0 } as never)?.includes('RESIDUALES') && marcadorResiduales([]) === '',
    '7e. El marcador [[RESIDUALES]] nunca queda en el texto, la vista previa ni lo copiado; convive con las fuentes')

  // ---------- Ronda 19: coherencia de la reparación y distractores condicionados ----------
  {
    const { dependenciaDeSustitucion } = await import('../lib/verificacion/reparacion')
    const { distractoresCondicionados, senalesSemanticas, polaridadDe } = await import('../lib/verificacion/reactivos')
    const E = (n: string) => readFileSync(`scripts/fixtures/ediciones/${n}`, 'utf8')
    const R19T1 = E('r19-t1-examen-15-reparado.txt'), R19T2 = E('r19-t2-anexo-20-reparado.txt')
    const DESTINO = { nivel: 'primaria', grado: 4, fase: 4 } as never
    const sinIA = { messages: { create: async () => { throw new Error('sin IA') } } }
    // Texto previo a la reparación real: las opciones que la reparación sustituyó (sus explicaciones lo delatan).
    const opcion = (t: string, k: number, l: string, actual: string, previa: string) => { const o = reactivosDe(t).find((x) => x.numero === k)!.opciones.get(l)!; if (o.texto.trim() !== actual) throw new Error(`R${k}${l}`); const i = t.indexOf(actual, o.inicio); return t.slice(0, i) + previa + t.slice(i + actual.length) }
    const PRE1 = opcion(opcion(R19T1, 5, 'b', '1/3', '4/6'), 7, 'c', '4/6', '3/6')
    const PRE2 = opcion(opcion(R19T2, 17, 'a', '2/3', '2/4'), 17, 'd', '3/7', '3/6')
    const reparar = async (t: string) => { const c = corregirMaterial(t, { destino: DESTINO }); return repararMaterial(sinIA as never, c.texto, c.reparacion, { destino: DESTINO }) }
    const r1 = await reparar(PRE1), r2 = await reparar(PRE2)
    const estado = (r: Awaited<ReturnType<typeof reparar>>, n: number) => r.reactivos.find((x) => x.numero === n)
    verificar(estado(r1, 5)?.motivo === 'explicacion_desactualizada' && estado(r1, 7)?.motivo === 'explicacion_desactualizada' && estado(r2, 17)?.motivo === 'explicacion_desactualizada'
      && r1.texto.includes('(3/4, 4/6, 2/3)') && reactivosDe(r1.texto).find((x) => x.numero === 5)!.opciones.get('b')!.texto === '4/6'
      && residualesDe(r1.texto).some((x) => x.reactivo === 5 && x.defecto === 'opciones_equivalentes') && residualesDe(r2.texto).some((x) => x.reactivo === 17 && x.defecto === 'opciones_equivalentes'),
      '19a. Ronda 19 real (R5, R7, R17): la reparación que dejaría la explicación citando el valor sustituido SIN letra («las otras opciones (3/4, 4/6, 2/3)», «3/6 a 1/2», «2/4 y 3/6 equivalen») se rechaza; el original y su residual se conservan (ningún defecto nuevo)')
    // Negativos: valores intermedios, letras solas, valor del enunciado.
    const reactivo = (expl: string, enunciado = '¿Cuál fracción es equivalente a 6/12?') => `📝 EXAMEN\n\n✏️ REACTIVOS\n1. ${enunciado}\n\na) 1/2\nb) 3/4\nc) 2/3\nd) 1/5\n\n🔑 CLAVE DE RESPUESTAS\n1. Respuesta: a\n${expl}\n`
    const cambiar = (t: string, de: string, a: string) => { const i = t.indexOf(`c) ${de}`); return t.slice(0, i) + `c) ${a}` + t.slice(i + 3 + de.length) }
    const intermedio = reactivo('Se divide entre 2 y se obtiene 3/6; al dividir otra vez entre 3 queda 1/2.')
    const soloLetras = reactivo('Al dividir entre 6 se obtiene 1/2. Las opciones b, c y d no son equivalentes.')
    const citaOpciones = reactivo('Al dividir entre 6 se obtiene 1/2. Las demás opciones, como 3/6, no lo son.')
    const enEnunciado = reactivo('6/12 se simplifica a 1/2.', '¿Cuál fracción es equivalente a 6/12? (Pista: 3/6 también lo es.)')
    verificar(dependenciaDeSustitucion(cambiar(intermedio, '2/3', '3/6'), intermedio, 1) === 'dependiente' && dependenciaDeSustitucion(cambiar(soloLetras, '2/3', '3/6'), soloLetras, 1) === null
      && dependenciaDeSustitucion(cambiar(enEnunciado, '2/3', '3/6'), enEnunciado, 1) === null && dependenciaDeSustitucion(cambiar(citaOpciones, '2/3', '3/6'), citaOpciones, 1) === 'obsoleta',
      '19b. Sin falsos positivos: un valor intermedio del procedimiento es dependencia semántica (no defecto); letras solas o un valor que sigue en el enunciado no cuentan; el valor citado al hablar de las opciones sí es obsoleto')
    // Distractores condicionados en varias materias (comprobado solo con valor puro igual a la clave).
    const r = (bloque: string) => reactivosDe(`📝 EXAMEN\n\n✏️ REACTIVOS\n${bloque}\n`)[0]
    const mat = reactivosDe(R19T1).find((x) => x.numero === 2)!
    const historia = r('1. ¿En qué año inició la Independencia de México?\n\na) 1810\nb) 1821\nc) 1810, pero solo si se cuenta desde el Grito de Dolores\nd) 1910\n\nRespuesta: a')
    const ciencias = r('1. ¿A qué temperatura hierve el agua al nivel del mar?\n\na) El agua hierve a 100 °C solo si la presión es de una atmósfera\nb) A 50 °C\nc) A 0 °C\nd) A 200 °C\n\nRespuesta: a')
    const geografia = r('1. ¿Cuál es la capital de México?\n\na) Guadalajara\nb) La Ciudad de México\nc) La Ciudad de México, siempre que sea temporada de lluvias\nd) Monterrey\n\nRespuesta: b')
    const espanol = r('1. ¿La palabra «árbol» lleva tilde?\n\na) Sí, porque es grave y no termina en n, s o vocal\nb) No, nunca\nc) Sí, pero solo si está al inicio de la oración\nd) No, porque es aguda\n\nRespuesta: a')
    const negativa = r('1. ¿Cuál de estas fracciones NO es equivalente a 1/2?\n\na) 2/4\nb) 3/4\nc) 4/8, pero solo si el entero es igual\nd) 3/6\n\nRespuesta: b')
    const legitima = r('1. ¿Cuándo son equivalentes a/b y c/d?\n\na) Solo si a×d = b×c\nb) Siempre\nc) Nunca\nd) Solo si a = c\n\nRespuesta: a')
    const porcentaje = r('1. ¿Qué parte del terreno se sembró si se sembró la mitad?\n\na) 25 %\nb) 1/2\nc) 50 %, pero solo si el terreno es plano\nd) 75 %\n\nRespuesta: b')
    const decimal = r('1. ¿Qué número equivale a 1/4?\n\na) 0.25\nb) 0.5\nc) 0.25 siempre que se redondee\nd) 0.75\n\nRespuesta: a')
    const dc = (x: ReturnType<typeof r>) => distractoresCondicionados(x).map((y) => `${y.letra}:${y.tipo}`).join()
    verificar(dc(mat) === 'd:valor_correcto' && dc(historia) === 'c:valor_correcto' && dc(porcentaje) === 'c:valor_correcto' && dc(decimal) === 'c:valor_correcto'
      && dc(geografia) === 'c:misma_respuesta' && dc(espanol) === 'c:misma_respuesta' && dc(ciencias) === '' && dc(legitima) === ''
      && polaridadDe(negativa.enunciado) !== 'afirmativa' && !senalesSemanticas('📝 EXAMEN\n\n✏️ REACTIVOS\n1. ¿Cuál de estas fracciones NO es equivalente a 1/2?\n\na) 2/4\nb) 3/4\nc) 4/8, pero solo si el entero es igual\nd) 3/6\n\nRespuesta: b\n').length
      && ![mat, historia, porcentaje, decimal, geografia, espanol].some((x) => evaluarReactivo(x).problemas.some((p) => String(p) === 'distractor_condicionado')),
      '19c. Distractor condicionado = SEÑAL semántica, nunca defecto por marcadores léxicos: valor igual a la clave con el comparador existente (fracción R2 real, año, porcentaje 50 % = 1/2, decimal) o misma respuesta (geografía, español); nada en la clave (ciencias, condición matemática legítima) ni en preguntas de excepción')
    verificar(senalesSemanticas(R19T2).some((x) => x.reactivo === 16 && x.tipo === 'misma_respuesta') && senalesSemanticas(R19T1).some((x) => x.reactivo === 2 && x.tipo === 'valor_correcto') && senalesSemanticas(R19T1).some((x) => x.reactivo === 1)
      && !residualesDe(R19T1).some((x) => x.defecto === 'distractor_condicionado') && !residualesDe(R19T2).length,
      '19d. Ronda 19 real: R2 («4/8 — pero solo si…»), R1 y R16 quedan como señales semánticas tipificadas, sin residual ni advertencia visible')
    // Una dependencia pendiente no cuenta como validación semántica.
    const pendienteR = await reparar(cambiar(reactivo('Se divide entre 2 y se obtiene 3/6; al dividir otra vez entre 3 queda 1/2. La opción c) 3/6 vale lo mismo que a).'), '2/3', '3/6').replace('La opción c) 3/6 vale lo mismo que a).', ''))
    const pr = pendienteR.reactivos.find((x) => x.numero === 1)
    verificar(pr?.resultado === 'aplicada' && pr.semantica === 'pendiente' && /semantica_pendiente=1 semantica_respaldada=0 semantica_validada=0/.test(nivelesDeValidacion(pendienteR.texto, pendienteR.reactivos.filter((x) => x.semantica).length)),
      '19f. Reparación con dependencia semántica (valor sustituido como resultado intermedio): se aplica con revisión semántica PENDIENTE y nunca suma como validación semántica')
    // Catálogo persistido: la última migración acepta exactamente la lista cerrada del código.
    const { DEFECTOS_RESIDUALES } = await import('../lib/verificacion/advertencia')
    const sql = readFileSync('supabase/migrations/20261228000000_residuales_distractor_condicionado.sql', 'utf8')
    const lista = [...(sql.match(/coalesce\(r->>'defecto', ''\) not in \(([\s\S]*?)\)\s*\n/)?.[1] ?? '').matchAll(/'([a-z_]+)'/g)].map((m) => m[1])
    verificar(JSON.stringify([...lista].sort()) === JSON.stringify([...DEFECTOS_RESIDUALES].sort()) && advertenciaDeResiduales([{ reactivo: 2, defecto: 'distractor_condicionado' }])!.includes('condición añadida'),
      '19e. Una sola fuente del catálogo: la migración local 20261228000000 acepta exactamente DEFECTOS_RESIDUALES (con distractor_condicionado) y el aviso lo nombra')
  }
  // Costo con el tamaño real de las solicitudes de esta ronda.
  // Calibrado con el verificador real (22-dic): ~2,500 tokens fijos de esquema y
  // formato estructurado, ~3 caracteres por token y ~800 de razonamiento.
  const estimar = (x: { c: number; n: number }) => { const entrada = Math.ceil(x.c / 3) + 2500; const salida = 800 + 120 * x.n; return { entrada, salida, costo: (entrada * 0.1 + salida * 0.5) / 1e6 } }
  console.info(`\ncosto estimado (Haiku 5.5, US$0.10/M entrada, US$0.50/M salida):`)
  { const m = corregirMaterial(T2R5); const pend = reactivosParaReparar(m.texto, m.reparacion).filter((x) => x.numero === 4); const x = { c: solicitudReparacion(pend, null).length + instruccionesReparacion().length, n: pend.length }; const e = estimar(x); console.info(`  Ronda 5 T2/T3 (1 reactivo pendiente, R4): ${x.c} caracteres ≈ ${e.entrada} tokens de entrada + ≈ ${e.salida} de salida → ≈ US$${e.costo.toFixed(5)}; ronda 4 T1–T3 y ronda 5 T1: US$0 (sin llamada)`) }

  console.info('')
  if (fallos) { console.info(`${fallos} prueba(s) fallaron.`); process.exit(1) }
  console.info('Todas las pruebas pasaron.')
  process.exit(0)
})().catch((e) => { console.info('fallo:', e); process.exit(1) })
