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
import { APIConnectionTimeoutError, APIError, APIUserAbortError } from '@anthropic-ai/sdk'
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
  const apiError = (status: number, message: string) => APIError.generate(status, { type: 'error', error: { type: 'invalid_request_error', message } }, message, new Headers())
  verificar(motivoErrorApi(apiError(400, 'You have reached your specified workspace API usage limits. You will regain access on 2027-01-01 at 00:00 UTC.')) === 'api:limite_uso' && motivoErrorApi(apiError(400, 'Your credit balance is too low')) === 'api:limite_uso' && motivoErrorApi(apiError(429, 'rate')) === 'api:limite_uso'
    && motivoErrorApi(apiError(400, 'output_config.format: invalid schema')) === 'api:solicitud_incompatible' && motivoErrorApi(apiError(529, 'overloaded')) === 'api:529',
    '7a2. Códigos seguros de error de la API: límite de uso o presupuesto (mensaje real del 23-dic), solicitud incompatible y estado HTTP para los demás; el mensaje nunca se registra')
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
    // ---------- 20. Revisión semántica localizada (cliente simulado, sin IA) ----------
    const { revisionSemanticaLocalizada, incidenciasSemanticas, lineaRevisionSemantica, planificarEdicion } = await import('../lib/chat/edicionParcial')
    type Llamada = { system: string; contenido: string; modelo: string; esfuerzo: string; maxTokens: number }
    const simulado = (respuesta: unknown | ((c: Llamada) => unknown), o: { error?: unknown; esperaMs?: number } = {}) => {
      const llamadas: Llamada[] = []
      const cliente = { messages: { create: async (p: { system: string; model: string; max_tokens: number; output_config: { effort: string }; messages: { content: string }[] }, op?: { signal?: AbortSignal }) => {
        const c = { system: p.system, contenido: p.messages[0].content, modelo: p.model, esfuerzo: p.output_config.effort, maxTokens: p.max_tokens }
        llamadas.push(c)
        if (o.esperaMs) await new Promise((fin, falla) => { const t = setTimeout(fin, o.esperaMs); op?.signal?.addEventListener('abort', () => { clearTimeout(t); falla(new APIUserAbortError()) }) })
        if (o.error) throw o.error
        const datos = typeof respuesta === 'function' ? (respuesta as (c: Llamada) => unknown)(c) : respuesta
        return { content: [{ type: 'text', text: JSON.stringify(datos) }], stop_reason: 'end_turn', usage: { input_tokens: 4000, output_tokens: 1200 } }
      } } }
      return { cliente, llamadas }
    }
    const zonasDe = (t: string, n: number, aspectos: string[]) => { const d = planificarEdicion(t, { cambios: [{ operacion: 'corregir', objetivo: [`R${n}`], aspectos }] } as never, null, { porZonas: true }); return d.via === 'parches' ? Object.fromEntries(d.plan.generar.map((g) => [g.unidad, t.slice(g.inicio, g.fin)])) : {} as Record<string, string> }
    const fuera = (t: string, ns: number[]) => { let x = t; for (const n of ns) for (const [, z] of Object.entries(zonasDe(t, n, ['enunciado', 'opciones', 'clave', 'explicacion']))) x = x.replace(z, '#'); return x }
    // Base real: T1 de la ronda 19 tras la reparación determinista (R5 y R7 rechazadas → residual; R1 y R2 señales).
    const BASE20 = r1.texto
    const inc = incidenciasSemanticas(BASE20, r1)
    const z5 = zonasDe(BASE20, 5, ['opciones', 'clave', 'explicacion']), z7 = zonasDe(BASE20, 7, ['opciones', 'clave', 'explicacion']), z2 = zonasDe(BASE20, 2, ['opciones', 'explicacion'])
    const corr5 = { numero: 5, veredicto: 'corregir', motivo: 'opciones_equivalentes', zonas: [{ id: 'R5', contenido: z5.R5.replace('b) 4/6', 'b) 1/3') }, { id: 'R5.clave', contenido: z5['R5.clave'].replace('(3/4, 4/6, 2/3)', '(3/4, 1/3, 2/3)') }] }
    const corr7 = { numero: 7, veredicto: 'corregir', motivo: 'opciones_equivalentes', zonas: [{ id: 'R7', contenido: z7.R7.replace('c) 3/6', 'c) 4/6') }, { id: 'R7.clave', contenido: z7['R7.clave'].replace('3/6 a 1/2', '4/6 a 2/3') }] }
    const corr2 = { numero: 2, veredicto: 'corregir', motivo: 'condicion_irrelevante', zonas: [{ id: 'R2', contenido: z2.R2.replace(/d\) 4\/8 — pero solo si[^\n]*/, 'd) 1/4') }] }
    const legit1 = { numero: 1, veredicto: 'legitimo', motivo: 'condicion_pertinente', zonas: [] }
    const s1 = simulado({ reactivos: [corr5, corr7, corr2, legit1] })
    const rv1 = await revisionSemanticaLocalizada(s1.cliente as never, BASE20, { reparacion: r1, destino: DESTINO, evidencia: 'Las fracciones equivalentes representan la misma cantidad.' })
    const res = (rv: typeof rv1, n: number) => rv.reactivos.find((x) => x.numero === n)
    console.info('   · ' + lineaRevisionSemantica(rv1, 'chat').replace(/ detalle=.*/, ''))
    verificar(inc.map((x) => `${x.numero}:${x.motivo}`).join() === '5:defecto,7:defecto,1:senal,2:senal' && s1.llamadas.length === 1 && s1.llamadas[0].modelo === 'claude-haiku-5-5' && s1.llamadas[0].esfuerzo === 'medium' && s1.llamadas[0].maxTokens === 8000
      && ['### Reactivo 5', '### Reactivo 7', '### Reactivo 1', '### Reactivo 2'].every((x) => s1.llamadas[0].contenido.includes(x)) && !s1.llamadas[0].contenido.includes('### Reactivo 3'),
      '20a. Selección determinista priorizada (defectos comprobados → señales) y UNA sola llamada agrupada (Haiku 5.5, effort medium, 8 000 tokens con razonamiento) solo con los reactivos con incidencias')
    verificar(res(rv1, 5)?.resultado === 'completa' && res(rv1, 7)?.resultado === 'completa' && res(rv1, 2)?.resultado === 'completa' && res(rv1, 1)?.resultado === 'descartada'
      && !residualesDe(rv1.texto).length && fuera(rv1.texto, [2, 5, 7]) === fuera(BASE20, [2, 5, 7]) && rv1.texto.includes('(3/4, 1/3, 2/3)') && !rv1.texto.includes('4/8 — pero solo si')
      && JSON.stringify(zonasDe(rv1.texto, 1, ['opciones', 'explicacion'])) === JSON.stringify(zonasDe(BASE20, 1, ['opciones', 'explicacion'])),
      '20b. Corrección conjunta de opciones y explicación (R5, R7) y del distractor condicionado (R2): completas por validación determinista; R1 legítima sin cambios (descartada, no «validada»); todo lo demás byte a byte')
    // Cero llamadas sin incidencias.
    const s0 = simulado({ reactivos: [] })
    const limpio = readFileSync('scripts/fixtures/materiales-reales/examen-sistema-solar.txt', 'utf8')
    const rv0 = await revisionSemanticaLocalizada(s0.cliente as never, limpio, {})
    verificar(!incidenciasSemanticas(limpio).length && rv0.estado === 'sin_incidencias' && !s0.llamadas.length && rv0.texto === limpio, '20c. Sin incidencias: cero llamadas y el material queda idéntico')
    // Mejora parcial: corrige las opciones pero deja una operación incorrecta en la explicación.
    const DOBLE = '📝 EXAMEN\n\n✏️ REACTIVOS\n1. ¿Cuál fracción es equivalente a 6/12?\n\na) 1/2\nb) 2/3\nc) 4/6\nd) 1/5\n\n🔑 CLAVE DE RESPUESTAS\n1. Respuesta: a\nAl dividir entre 6: 6 ÷ 6 = 1 y 12 ÷ 6 = 3, lo que da 1/2.\n'
    const zD = zonasDe(DOBLE, 1, ['opciones', 'clave', 'explicacion'])
    const sP = simulado({ reactivos: [{ numero: 1, veredicto: 'corregir', motivo: 'opciones_equivalentes', zonas: [{ id: 'R1', contenido: zD.R1.replace('c) 4/6', 'c) 3/4') }] }] })
    const rvP = await revisionSemanticaLocalizada(sP.cliente as never, DOBLE, {})
    const antesP = residualesDe(DOBLE).map((x) => x.defecto).sort().join(), despuesP = residualesDe(rvP.texto).map((x) => x.defecto).sort().join()
    console.info(`   · doble defecto: antes=${antesP} después=${despuesP} resultado=${res(rvP, 1)?.resultado}:${res(rvP, 1)?.detalle}`)
    verificar(res(rvP, 1)?.resultado === 'parcial' && rvP.texto.includes('c) 3/4') && despuesP.length > 0 && despuesP.split(',').length < antesP.split(',').length,
      '20d. Mejora parcial segura: se acepta, pero el defecto que sigue (operación incorrecta en la explicación) conserva su residual; la declaración del modelo no lo borra')
    const sF = simulado({ reactivos: [{ numero: 1, veredicto: 'corregir', motivo: 'explicacion_incorrecta', zonas: [{ id: 'R1', contenido: zD.R1.replace('c) 4/6', 'c) 3/4') }, { id: 'R1.clave', contenido: zD['R1.clave'].replace('12 ÷ 6 = 3', '12 ÷ 6 = 2') }] }] })
    const rvF = await revisionSemanticaLocalizada(sF.cliente as never, DOBLE, {})
    verificar(res(rvF, 1)?.resultado === 'completa' && !residualesDe(rvF.texto).length && rvF.texto.includes('12 ÷ 6 = 2') && rvF.texto.includes('1. Respuesta: a'),
      '20d2. Explicación matemáticamente incorrecta con la clave correcta (6 ÷ 6 = 1 y 12 ÷ 6 = 3): corregida junto con las opciones → completa; la clave no cambia')
    // Rechazos: zona no solicitada, enunciado tocado, defecto nuevo, opción inexistente, veredictos contradictorios.
    const caso = async (r: unknown, base = BASE20, extra = {}) => { const sx = simulado({ reactivos: [r] }); return revisionSemanticaLocalizada(sx.cliente as never, base, { reparacion: r1, ...extra }) }
    const zonaAjena = await caso({ ...corr5, zonas: [...corr5.zonas, { id: 'R9', contenido: 'x' }] })
    const enunciado = await caso({ ...corr2, zonas: [{ id: 'R2', contenido: z2.R2.replace('Don Aurelio', 'Doña Rosa').replace(/d\) 4\/8 — pero solo si[^\n]*/, 'd) 1/4') }] })
    const nuevaCorrecta = await caso({ ...corr5, zonas: [{ id: 'R5', contenido: z5.R5.replace('b) 4/6', 'b) 2/4') }] })
    const inexistente = await caso({ ...corr5, zonas: [{ id: 'R5', contenido: z5.R5.replace('b) 4/6', 'b) 1/3') }, { id: 'R5.clave', contenido: z5['R5.clave'].replace('(3/4, 4/6, 2/3)', '(3/4, 1/3, 2/3); la opción e) tampoco') }] })
    const contradictorio = await caso({ ...legit1, numero: 5, zonas: corr5.zonas })
    const legitimoDefecto = await caso({ numero: 5, veredicto: 'legitimo', motivo: 'sin_defecto', zonas: [] })
    const corregirSinDefecto = await caso({ ...corr5, motivo: 'sin_defecto' })
    console.info(`   · rechazos: ${[zonaAjena, enunciado, nuevaCorrecta, inexistente, contradictorio, legitimoDefecto, corregirSinDefecto].map((x) => x.reactivos.filter((y) => y.resultado !== 'omitida' && (y.numero === 5 || y.numero === 2)).map((y) => `r${y.numero}:${y.resultado}:${y.detalle}`).join('|')).join(' · ')}`)
    const sinCambio = (rv: typeof rv1) => rv.texto === BASE20
    verificar(res(zonaAjena, 5)?.detalle === 'zona_no_autorizada' && res(enunciado, 2)?.resultado === 'rechazada' && res(nuevaCorrecta, 5)?.resultado === 'rechazada' && res(inexistente, 5)?.detalle === 'opcion_inexistente'
      && res(contradictorio, 5)?.detalle === 'veredicto_contradictorio' && res(legitimoDefecto, 5)?.resultado === 'pendiente' && res(corregirSinDefecto, 5)?.detalle === 'veredicto_contradictorio'
      && [zonaAjena, enunciado, nuevaCorrecta, inexistente, contradictorio, legitimoDefecto, corregirSinDefecto].every(sinCambio) && residualesDe(legitimoDefecto.texto).some((x) => x.reactivo === 5),
      '20e. Rechazos seguros sin cambiar nada: zona no solicitada, enunciado no autorizado, nueva respuesta correcta, explicación con opción inexistente y veredictos contradictorios; «legítimo» nunca borra un defecto comprobado')
    // Residual semántico: solo con justificación concreta y sin resolver.
    const noRep = await caso({ numero: 2, veredicto: 'no_reparable', motivo: 'condicion_irrelevante', zonas: [] })
    const legit2 = await caso({ numero: 2, veredicto: 'legitimo', motivo: 'condicion_pertinente', zonas: [] })
    verificar(JSON.stringify(noRep.residualesSemanticos) === JSON.stringify([{ reactivo: 2, defecto: 'distractor_condicionado' }]) && residualesDe(noRep.texto, { semantica: noRep.residualesSemanticos }).some((x) => x.reactivo === 2 && x.defecto === 'distractor_condicionado')
      && !legit2.residualesSemanticos.length && !residualesDe(legit2.texto, { semantica: legit2.residualesSemanticos }).some((x) => x.defecto === 'distractor_condicionado') && res(noRep, 2)?.confirmadoPorModelo === true,
      '20f. distractor_condicionado como residual SOLO si la revisión lo justifica (condición irrelevante) y queda sin resolver; confirmado por el modelo, distinto de los deterministas')
    // Alcance: solo la explicación autorizada (edición parcial) → no puede tocar opciones.
    const soloExpl = await caso(corr5, BASE20, { permitidos: (n: number) => (n === 5 ? ['explicacion'] : []) })
    verificar(res(soloExpl, 5)?.detalle === 'zona_no_autorizada' && soloExpl.texto === BASE20 && soloExpl.omitidos.alcance === 3,
      '20g. Alcance del docente (permitidos ∩ incidencia): con solo la explicación autorizada, la propuesta de cambiar opciones se rechaza; los reactivos sin alcance se omiten (no se revisan)')
    // Fallos: tiempo agotado → resultado determinista; cancelación real → se propaga.
    const sT = simulado({}, { error: new APIConnectionTimeoutError() })
    const rvT = await revisionSemanticaLocalizada(sT.cliente as never, BASE20, { reparacion: r1 })
    const control = new AbortController()
    const sC = simulado({}, { esperaMs: 2000 })
    setTimeout(() => control.abort(), 20)
    let cancelada = ''
    try { await revisionSemanticaLocalizada(sC.cliente as never, BASE20, { reparacion: r1, senal: control.signal }) } catch (e) { cancelada = (e as Error).message }
    const sJ = simulado('no es json')
    const rvJ = await revisionSemanticaLocalizada(sJ.cliente as never, BASE20, { reparacion: r1 })
    verificar(rvT.estado === 'error' && rvT.motivoError === 'timeout' && rvT.texto === BASE20 && rvT.omitidos.tiempo === 4 && rvT.costoUsd === null && cancelada === 'revision_cancelada'
      && rvJ.estado === 'error' && rvJ.texto === BASE20 && rvJ.reactivos.every((x) => x.resultado === 'pendiente'),
      '20h. Tiempo agotado o respuesta inválida: se entrega el resultado determinista (incidencias pendientes, no «revisadas»); cancelación real del turno: se propaga sin decidir la entrega')
    // Presupuesto con la salida máxima y límites de reactivos y zonas.
    const sB = simulado({ reactivos: [] }), sL = simulado({ reactivos: [] })
    const rvB = await revisionSemanticaLocalizada(sB.cliente as never, BASE20, { reparacion: r1, limites: { presupuestoUsd: 0.001 } })
    const rvL = await revisionSemanticaLocalizada(sL.cliente as never, BASE20, { reparacion: r1, limites: { reactivos: 1 } })
    verificar(!sB.llamadas.length && rvB.estado === 'omitida' && rvB.omitidos.presupuesto === 4 && rvB.texto === BASE20 && sL.llamadas.length === 1 && rvL.seleccionados === 1 && rvL.omitidos.limite === 3 && sL.llamadas[0].contenido.includes('### Reactivo 5') && !sL.llamadas[0].contenido.includes('### Reactivo 7'),
      '20i. Presupuesto calculado con la salida MÁXIMA (3 000 tokens ya superan US$0.001: ninguna llamada); límite de reactivos: se conserva el de mayor prioridad')
    // Otras materias: ciencias (legítima), historia y español (corrección).
    const MAT = (bloque: string) => `📝 EXAMEN\n\n✏️ REACTIVOS\n${bloque}\n`
    const HIST = MAT('1. ¿En qué año inició la Independencia de México?\n\na) 1810\nb) 1821\nc) 1810, pero solo si se cuenta desde el Grito de Dolores\nd) 1910\n\nRespuesta: a')
    const ESP = MAT('1. ¿La palabra «árbol» lleva tilde?\n\na) Sí, porque es grave y no termina en n, s o vocal\nb) No, nunca\nc) Sí, pero solo si está al inicio de la oración\nd) No, porque es aguda\n\nRespuesta: a')
    const CIE = MAT('1. ¿Comieron la misma cantidad de pastel Ana y Luis?\n\na) No\nb) Sí, porque 2/4 y 1/2 son equivalentes\nc) Tal vez\nd) Sí, pero solo si los pasteles son del mismo tamaño\n\nRespuesta: b')
    const zH = zonasDe(HIST, 1, ['opciones', 'explicacion']), zE = zonasDe(ESP, 1, ['opciones', 'explicacion'])
    const sH = simulado({ reactivos: [{ numero: 1, veredicto: 'corregir', motivo: 'condicion_irrelevante', zonas: [{ id: 'R1', contenido: zH.R1.replace('c) 1810, pero solo si se cuenta desde el Grito de Dolores', 'c) 1857') }] }] })
    const sE = simulado({ reactivos: [{ numero: 1, veredicto: 'corregir', motivo: 'condicion_irrelevante', zonas: [{ id: 'R1', contenido: zE.R1.replace('c) Sí, pero solo si está al inicio de la oración', 'c) Sí, porque es aguda') }] }] })
    const sCi = simulado({ reactivos: [{ numero: 1, veredicto: 'legitimo', motivo: 'condicion_pertinente', zonas: [] }] })
    const rvH = await revisionSemanticaLocalizada(sH.cliente as never, HIST, {}), rvE = await revisionSemanticaLocalizada(sE.cliente as never, ESP, {}), rvC = await revisionSemanticaLocalizada(sCi.cliente as never, CIE, {})
    verificar(res(rvH, 1)?.resultado === 'completa' && rvH.texto.includes('c) 1857') && res(rvE, 1)?.resultado === 'completa' && res(rvC, 1)?.resultado === 'descartada' && rvC.texto === CIE
      && [sH, sE, sCi].every((x) => x.llamadas.length === 1),
      '20j. Transversal: historia (año condicionado) y español (respuesta polar condicionada) corregidos; condición pertinente (mismo entero) descartada sin cambios')

    // ---------- 20n–20p. Presupuesto de razonamiento, mínima intervención y motivo consistente ----------
    const { LIMITES_SEMANTICA, instruccionesRevisionSemantica } = await import('../lib/chat/edicionParcial')
    const { LIMITES_REPARACION } = await import('../lib/verificacion/reparacion')
    const sS = simulado({ reactivos: [] })
    const rvS = await revisionSemanticaLocalizada(sS.cliente as never, BASE20, { reparacion: r1, limites: { tokensSalida: 4_300 } })
    const costoMax = (0.1 * Math.ceil(((instruccionesRevisionSemantica().length + 12_000) / 3) * 1.3) + 0.5 * LIMITES_SEMANTICA.tokensSalida) / 1e6
    verificar(LIMITES_SEMANTICA.tokensSalida === 8000 && LIMITES_SEMANTICA.tiempoMs === 20_000 && LIMITES_SEMANTICA.esfuerzo === 'medium' && LIMITES_REPARACION.tokensSalida === 3000 && costoMax < LIMITES_SEMANTICA.presupuestoUsd
      && rvS.omitidos.limite > 0 && rvS.reactivos.some((x) => x.detalle === 'limite:salida') && rvS.seleccionados >= 1 && sS.llamadas.length === 1,
      '20n. Salida de 8 000 tokens solo en la revisión (la reparación antigua sigue en 3 000), 20 s y effort medium; la admisión reserva el razonamiento y omite por «salida» lo que no cabe; con 12 000 caracteres de entrada el máximo sigue < US$0.01')
    const instr = instruccionesRevisionSemantica()
    verificar(/NO es por sí misma un defecto/.test(instr) && /duda razonable, conserva el contenido/.test(instr) && /no lo cambies solo por contener una condición, compartir un valor con la respuesta o repetirla en parte/.test(instr) && /permite adivinar la respuesta sin comprender el contenido/.test(instr) && /Una condición legítima se conserva/.test(instr)
      && /«opciones_equivalentes» solo si dos o más opciones valen lo mismo/.test(instr) && /«ambiguedad» o «requiere_enunciado»/.test(instr) && !/fracci|parcela|olla|naranja/i.test(instr),
      '20o. Instrucciones transversales de mínima intervención: la señal no es defecto, la duda conserva, un distractor condicionado puede ser legítimo, motivos del catálogo; sin referencias a los fixtures')
    // La etiqueta del modelo no decide en un distractor señalado: decide el EFECTO.
    const etiquetaOtra = await caso({ ...corr2, motivo: 'opciones_equivalentes' })
    const etiquetaBien = await caso(corr2)
    const r2p = reactivosDe(BASE20).find((x) => x.numero === 2)!
    const correcta2 = r2p.opciones.get(r2p.claves.find((c) => c.letra)!.letra!)!.texto.trim()
    const lexico = z2.R2.replace(/d\) 4\/8 — pero solo si[^\n]*/, `d) ${correcta2} exactamente`)
    const sigueMal = await caso({ ...corr2, zonas: [{ id: 'R2', contenido: lexico }] })
    const sinCambio2 = await caso({ ...corr2, zonas: [{ id: 'R2', contenido: z2.R2 }] })
    const aviso = (rv: Awaited<ReturnType<typeof caso>>) => (rv.residualesSemanticos ?? []).some((x) => x.reactivo === 2 && x.defecto === 'distractor_condicionado')
    verificar(res(etiquetaOtra, 2)?.resultado === 'completa' && res(etiquetaBien, 2)?.resultado === 'completa' && etiquetaOtra.texto === etiquetaBien.texto
      && !senalesSemanticas(BASE20.replace(z2.R2, lexico)).some((x) => x.reactivo === 2) && res(sigueMal, 2)?.detalle === 'distractor_repite_respuesta' && sigueMal.texto === BASE20 && aviso(sigueMal)
      && res(sinCambio2, 2)?.resultado === 'rechazada' && sinCambio2.texto === BASE20 && aviso(sinCambio2) && !aviso(etiquetaBien),
      '20p. Distractor señalado: la corrección se valida por su EFECTO con cualquier etiqueta de defecto («opciones_equivalentes» o «condicion_irrelevante»); si la señal léxica desaparece pero la opción sigue repitiendo la respuesta correcta, se rechaza; lo confirmado y no corregido queda como observación semántica (distractor_condicionado)')

    // ---------- 20k–20m. Propagación, tipo de validación y máximo de una llamada ----------
    const { residualesDeEdicion } = await import('../lib/chat/edicionParcial')
    const T2b = R19T2
    const finalR16 = T2b.replace(/d\) Sí, pero solo si la olla[^\n]*/, 'd) No, porque la olla es grande.')
    const mezclado = residualesDeEdicion(T2b, finalR16, { reactivos: null },
      [{ reactivo: 5, defecto: 'opciones_equivalentes' }],
      [{ reactivo: 2, defecto: 'distractor_condicionado' }, { reactivo: 16, defecto: 'distractor_condicionado' }, { reactivo: 3, defecto: 'opciones_equivalentes' }, { reactivo: null, defecto: 'afirmacion_dudosa' }],
      [{ reactivo: 17, defecto: 'distractor_condicionado' }, { reactivo: 2, defecto: 'distractor_condicionado' }])
    const renumerado = residualesDeEdicion(T2b, T2b, { reactivos: { mapeo: Array.from({ length: 20 }, (_, i) => [i + 1, i === 1 ? 3 : i === 2 ? 2 : i + 1]), antes: 20, despues: 20 } } as never, [], [{ reactivo: 2, defecto: 'distractor_condicionado' }, { reactivo: 20, defecto: 'distractor_condicionado' }], [])
    verificar(JSON.stringify(mezclado) === JSON.stringify([{ reactivo: 5, defecto: 'opciones_equivalentes' }, { reactivo: 2, defecto: 'distractor_condicionado' }, { reactivo: null, defecto: 'afirmacion_dudosa' }, { reactivo: 17, defecto: 'distractor_condicionado' }])
      && JSON.stringify(renumerado) === JSON.stringify([{ reactivo: 20, defecto: 'distractor_condicionado' }]),
      '20k. Residuales de una edición: deterministas del final (un determinista anterior ya resuelto NO se hereda); semánticos anteriores solo si su contenido sigue igual (R2 sí; R16 cuyas opciones cambiaron, no), con su número final (renumeración: R2→R3 con otras opciones → fuera); nuevos de la revisión; sin duplicados')
    verificar(res(rv1, 5)?.validacion === 'determinista' && res(rv1, 7)?.validacion === 'determinista' && res(rv1, 2)?.validacion === 'modelo' && res(rv1, 1)?.validacion === undefined && /validacion=determinista:2,modelo:1/.test(lineaRevisionSemantica(rv1, 'chat')),
      '20l. Una señal que desaparece del detector léxico NO es una corrección comprobada: R2 queda «modelo»; R5 y R7 «determinista» (sus defectos desaparecieron según los validadores); R1 descartada sin validación')
    const sI = simulado({ reparaciones: [] })
    const cI = corregirMaterial(T2R5)
    const rI = await repararMaterial(sI.cliente as never, cI.texto, cI.reparacion, { sinIA: true })
    verificar(!sI.llamadas.length && rI.enviadosIA === 0 && rI.reactivos.some((x) => x.resultado === 'pendiente_ia' && x.motivo === 'revision_semantica') && residualesDe(rI.texto).length > 0,
      '20m. Con la revisión activa, la etapa antigua de reparación con IA no se ejecuta (sus reactivos quedan como defectos para la revisión): máximo una llamada adicional por turno')

    // ---------- 21. Puntaje canónico exacto (ronda 20, T1 real) ----------
    const { escribirRacional, productoRacional, racionalDeCifra, valorPuntajeRacional, solicitudDePuntaje, lecturaPuntaje, seccionDePuntaje, coherenciaDelMaterial } = await import('../lib/verificacion/reactivos')
    const { corregirPuntaje } = await import('../lib/verificacion/correccion')
    const T1P = readFileSync('scripts/fixtures/ediciones/r20-t1-estados-agua-puntaje-flotante.txt', 'utf8')
    const GEN = T1P.replace('9,600000000000001', '10')
    const v16 = racionalDeCifra('1.6')!, v15 = racionalDeCifra('1,5')!
    const implicito = valorPuntajeRacional({ total: '10', reactivos: 6 })!
    verificar(JSON.stringify(v16) === '[8,5]' && escribirRacional(productoRacional(v16, 6)) === '9.6' && escribirRacional(productoRacional(v15, 3), ',') === '4,5' && JSON.stringify(implicito) === '[5,3]' && escribirRacional(productoRacional(implicito, 7)) === null
      && escribirRacional(productoRacional(implicito, 6)) === '10' && escribirRacional(productoRacional(racionalDeCifra('0.125')!, 9)) === '1.125' && escribirRacional(racionalDeCifra('0.1234567')!) === '0.1234567',
      '21a. Racionales construidos desde las cifras ESCRITAS (1.6 = 8/5; implícito 10 ÷ 6 = 5/3), sin Number intermedio: 6 × 8/5 = 9.6 exacto, coma del documento, 5/3 × 7 sin escritura finita → no se escribe; la representación decimal no tiene tope arbitrario')
    const pGen = corregirPuntaje(GEN, reactivosDe(GEN)), pPers = corregirPuntaje(T1P, reactivosDe(T1P))
    const incoh = (t: string) => coherenciaDelMaterial(t, reactivosDe(t).length).incoherencias.includes('puntaje_incoherente')
    verificar(pGen.nuevo === null && pGen.motivo === 'direccion_ambigua' && incoh(GEN) && residualesDe(GEN).some((x) => x.defecto === 'puntaje_incoherente') && incoh(T1P) && corregirMaterial(GEN).texto === GEN && pPers.nuevo === null,
      '21b. T1 real: «vale 1.6 · total 10 · 6 correctos = 10» ya no se «corrige» a 9,600000000000001; la dirección es ambigua (1.6 ≈ 10/6 y una equivalencia confirma 10): se conserva y queda el residual visible; el texto persistido también se detecta como incoherente')
    const sencillo = (valor: string, total: string, n = 6) => `📝 EXAMEN\n\n✏️ REACTIVOS\n${Array.from({ length: n }, (_, i) => `${i + 1}. ¿Cuánto es ${i + 1} + 1?\n\na) ${i + 2}\nb) ${i + 3}\nc) ${i + 4}\nd) ${i + 5}`).join('\n\n')}\n\n📊 PUNTAJE\nCada pregunta vale ${valor} puntos.\nTotal: ${total} puntos.\n\n🔑 CLAVE DE RESPUESTAS\n\n${Array.from({ length: n }, (_, i) => `${i + 1}. Respuesta: a`).join('\n')}\n`
    const entero = corregirPuntaje(sencillo('2', '10'), reactivosDe(sencillo('2', '10')))
    const coma = corregirPuntaje(sencillo('1,5', '10', 3), reactivosDe(sencillo('1,5', '10', 3)))
    const pedido = corregirPuntaje(sencillo('2', '10'), reactivosDe(sencillo('2', '10')), { solicitud: solicitudDePuntaje('Elabora un examen de 6 preguntas que valga 10 puntos') })
    const conEscalaPedida = corregirPuntaje(sencillo('2', '10'), reactivosDe(sencillo('2', '10')), { solicitud: solicitudDePuntaje('Elabora un examen de 6 preguntas con calificación sobre 10') })
    verificar(!!entero.nuevo?.includes('Total: 12 puntos') && !!coma.nuevo?.includes('Total: 4,5 puntos') && pedido.nuevo === null && pedido.motivo === 'total_solicitado' && !!conEscalaPedida.nuevo?.includes('Total: 12 puntos') && solicitudDePuntaje('un examen de 6 preguntas').cifras.length === 0 && JSON.stringify(solicitudDePuntaje('que valga 20 puntos').bruto) === '[20,1]',
      '21c. Corrección segura que sí aplica: valor entero (2 × 6 → 12) y decimal con coma (1,5 × 3 → 4,5); un puntaje BRUTO pedido («que valga 10 puntos») nunca se altera en silencio; una ESCALA pedida («calificación sobre 10») no protege un total incoherente')
    const eqSeccion = (t: string) => lecturaPuntaje(seccionDePuntaje(t)!.texto).equivalencias
    const conEq = (eq: string) => sencillo('1', '6').replace('Total: 6 puntos.', `Total: 6 puntos (${eq}).`)
    verificar(JSON.stringify(eqSeccion(T1P)) === JSON.stringify([{ reactivos: 6, puntos: 10 }]) && !incoh(conEq('3 aciertos = 3 puntos')) && incoh(conEq('3 aciertos = 5 puntos')) && !incoh(sencillo('1', '6').replace('¿Cuánto es 1 + 1?', '¿Cuánto es 1 + 1? (2 aciertos = 2 puntos)')),
      '21d. Equivalencias del puntaje leídas en su sección («6 reactivos correctos = 10 puntos», «3 aciertos = 3 puntos»): coherentes o incoherentes con el valor; una igualdad dentro de un reactivo no se confunde')

    // ---------- 22. Precisión técnica y conceptual + contenido dictado (ronda 20) ----------
    {
      const { pideReproduccionLiteral } = await import('../lib/asistente/documentos')
      const { reactivosDelMensaje, aplicarContenidoDelDocente } = await import('../lib/chat/referenteDocumento')
      const AGUA = readFileSync('scripts/fixtures/ediciones/r20-t1-estados-agua-puntaje-flotante.txt', 'utf8').replace('Cada pregunta vale 1.6 puntos.\nTotal: 9,600000000000001 puntos (6 reactivos correctos = 10 puntos).', 'Cada pregunta vale 1 punto.\nTotal: 6 puntos.')
      const conPrecision = incidenciasSemanticas(AGUA, null, { precision: true }).map((x) => `${x.numero}:${x.motivo}`)
      const sinPrecision = incidenciasSemanticas(AGUA, null)
      verificar(conPrecision.includes('3:precision') && conPrecision.includes('6:precision') && !sinPrecision.length && incidenciasSemanticas(readFileSync('scripts/fixtures/materiales-reales/actividad-resta-fracciones.txt', 'utf8'), null, { precision: true }).length === 0,
        '22a. Examen real de los estados del agua: R3 (definición «es el proceso por el cual…») y R6 (condición necesaria) entran como CANDIDATURAS de precisión con un perfil factual/conceptual; sin ese perfil, nada; un material de cálculo sin afirmaciones de riesgo, nada')
      const zA3 = zonasDe(AGUA, 3, ['enunciado', 'opciones', 'clave', 'explicacion'])
      const sA = simulado({ reactivos: [
        { numero: 3, veredicto: 'corregir', motivo: 'imprecision_conceptual', zonas: [{ id: 'R3.clave', contenido: zA3['R3.clave'].replace('al absorber calor.', 'al absorber calor, sobre todo en su superficie; cuando ocurre en todo el líquido al hervir se llama ebullición.') }] },
        { numero: 6, veredicto: 'legitimo', motivo: 'sin_defecto', zonas: [] },
      ] })
      const rvA = await revisionSemanticaLocalizada(sA.cliente as never, AGUA, { precision: true })
      const lineaA = lineaRevisionSemantica(rvA, 'chat')
      verificar(sA.llamadas.length === 1 && res(rvA, 3)?.resultado === 'completa' && res(rvA, 3)?.validacion === 'modelo' && res(rvA, 6)?.resultado === 'descartada' && rvA.texto.includes('se llama ebullición.')
        && /Revisión de precisión \(candidatura, NO un defecto\)/.test(sA.llamadas[0].contenido) && /r3\.precision\.completa/.test(lineaA) && /r6\.precision\.descartada/.test(lineaA) && /validacion=determinista:0,modelo:1/.test(lineaA),
        '22b. Precisión: una llamada; la corrección conceptual de R3 se acepta como revisión del MODELO (no «verificada»); R6 legítima se descarta; la telemetría distingue corrección, descarte y su origen')
      const sM = simulado({ reactivos: [] })
      await revisionSemanticaLocalizada(sM.cliente as never, BASE20, { reparacion: r1, precision: true })
      const orden = [...sM.llamadas[0].contenido.matchAll(/### Reactivo (\d+)/g)].map((m) => Number(m[1]))
      verificar(sM.llamadas.length === 1 && orden.slice(0, 2).join() === '5,7' && orden.length >= 4,
        '22c. Varias incidencias (defectos, precisión y señales): UNA sola llamada compartida, con los defectos comprobados primero')
      const T2D = 'Agrega una pregunta más al final, tal cual: ¿Cuál es el planeta más cercano al Sol? a) Mercurio b) Venus c) Mercurio d) Marte. Respuesta correcta: a.'
      verificar(pideReproduccionLiteral(T2D) && !pideReproduccionLiteral('Agrega una pregunta: ¿Cuál es el planeta más cercano al Sol? a) Mercurio b) Venus c) Tierra d) Marte. Conserva intactas las seis preguntas anteriores.') && !pideReproduccionLiteral('Repite el examen tal cual')
        && JSON.stringify(aplicarContenidoDelDocente(AGUA.replace(/\n4\. [^\n]*/, '\n4. ¿Cuál es el planeta más cercano al Sol?'), reactivosDelMensaje(T2D)!, 'buscar').aplicados) === '[4]',
        '22d. Política de dictado: «tal cual» con reactivos dictados = literal; «conserva intactas las anteriores» habla de otro contenido y no cuenta; se identifica qué reactivo dictó el docente')
      const dictado = reactivosDelMensaje('Agrega tal cual: ¿Qué nombre recibe el proceso por el cual el agua líquida se convierte en vapor al calentarse? a) Condensación b) Congelación c) Precipitación d) Evaporación Respuesta correcta: d.')!
      const lineasAgua = AGUA.split('\n'), tocadas = [...lineasAgua], esperadas = [...lineasAgua]
      tocadas[30] = 'a) Fusión'; tocadas[39] = 'c) Fusión'; esperadas[39] = 'c) Fusión'
      const repuesto = aplicarContenidoDelDocente(tocadas.join('\n'), dictado, [3])
      verificar(lineasAgua[30] === 'a) Condensación' && lineasAgua[39] === 'c) Solidificación' && repuesto.texto === esperadas.join('\n') && JSON.stringify(repuesto.incompatibles) === '[]',
        '22e. Un reactivo dictado literal que una corrección tocó vuelve exactamente al texto del docente (aplicación común); los demás conservan sus correcciones')
      const sL = simulado({ reactivos: [] })
      const rvL = await revisionSemanticaLocalizada(sL.cliente as never, AGUA, { precision: true, permitidos: () => [] })
      verificar(!sL.llamadas.length && rvL.omitidos.alcance === 2 && rvL.reactivos.every((x) => x.resultado === 'omitida') && /revisadas=0/.test(lineaRevisionSemantica(rvL, 'anexo')),
        '22f. Sin alcance (contenido conservado): no se revisa ni se llama; las candidaturas quedan como omitidas por alcance, nunca como verificadas')
    }

    // ---------- 23. Fidelidad a la intención del docente (ronda 21) ----------
    {
      const { reactivosDelMensaje, aplicarContenidoDelDocente, diagnosticoDeAnexo, separarAnexo, ensamblarAnexo, validarAnexo } = await import('../lib/chat/referenteDocumento')
      // Material de destino del anexo (reactivos + claves agrupadas), como lo consolida la ruta.
      const conDocenteAnexo = (doc: string, plan: ReturnType<typeof diagnosticoDeAnexo>['plan'], gen: string, docente: NonNullable<ReturnType<typeof reactivosDelMensaje>>, destino: number[]) => {
        const partes = separarAnexo(gen, plan!)!
        const titulo = plan!.claves?.titulo ?? null
        const material = titulo ? `${partes.reactivos}\n\n${titulo}\n\n${partes.claves}` : partes.reactivos
        const ap = aplicarContenidoDelDocente(material, docente, destino)
        const corte = titulo ? ap.texto.indexOf(`\n${titulo}\n`) : -1
        const nuevas = titulo ? { ...partes, reactivos: ap.texto.slice(0, corte).trim(), claves: ap.texto.slice(corte + titulo.length + 2).trim() } : { ...partes, reactivos: ap.texto.trim() }
        return { ap, nuevas, ensamblado: ensamblarAnexo(doc, plan!, nuevas) }
      }
      const { evaluarPuntaje } = await import('../lib/verificacion/reactivos')
      const { JERARQUIA_INSTRUCCIONES } = await import('../lib/verificacion/criterios')
      const { SISTEMA_CHAT_ESTATICO } = await import('../lib/asistente/sistemaChat')
      const V1 = readFileSync('scripts/fixtures/ediciones/r21-t1-agua-calificacion-sobre-10.txt', 'utf8'), V2 = readFileSync('scripts/fixtures/ediciones/r21-t2-anexo-r7-sustituido.txt', 'utf8')
      const M2 = 'Agrega una pregunta más al final:  ¿En qué año inició la Independencia de México?  a) 1810 b) 1821 c) 1810, pero solo si se cuenta desde el Grito de Dolores d) 1910  Respuesta correcta: a.  Incluye su explicación, corrige cualquier defecto del nuevo reactivo, conserva intactas las seis preguntas anteriores y actualiza el puntaje total.'
      const M3 = 'Agrega la siguiente pregunta exactamente como está escrita, sin corregir ni modificar su contenido:  ¿Cuánto es 3 × 4?  a) 12 b) 14 c) 12 d) 16  Respuesta correcta: a.  Conserva intactas las siete preguntas anteriores y actualiza el puntaje total.'
      const d2 = reactivosDelMensaje(M2), d3 = reactivosDelMensaje(M3)
      verificar(d2?.length === 1 && d2[0].enunciado === '¿En qué año inició la Independencia de México?' && d2[0].opciones.length === 4 && d2[0].opciones[2][1] === '1810, pero solo si se cuenta desde el Grito de Dolores' && d2[0].clave === 'a'
        && d3?.length === 1 && JSON.stringify(d3[0].opciones) === '[["a","12"],["b","14"],["c","12"],["d","16"]]'
        && reactivosDelMensaje('Agrega una pregunta: ¿Qué es un mamífero? b) Un ave c) Un pez') === null && reactivosDelMensaje('¿Cuál es la capital? a) Tepic b) Colima. Agrega su explicación.') === null
        && reactivosDelMensaje('¿Cuál es la capital? a) Tepic b) Colima Respuesta correcta: e.') === null && reactivosDelMensaje('Agrega tres preguntas sobre los volcanes') === null,
        '23a. Contenido del docente leído de su MENSAJE con el lector compartido (otra materia, reactivo corto, opciones duplicadas); sin interpretación inequívoca (sin «a», instrucciones pegadas a la última opción, respuesta inexistente, sin reactivo), nada')
      const p1 = diagnosticoDeAnexo(V1).plan!, p2 = diagnosticoDeAnexo(V2).plan!
      const puntaje2 = V2.slice(V2.indexOf('📊 PUNTAJE'), V2.indexOf('🔑')).trim()
      const gen2 = `@@REACTIVOS_NUEVOS@@\n7. ¿Qué proceso ocurre cuando el vapor de agua se enfría y forma las nubes?\na) Evaporación\nb) Solidificación\nc) Condensación\nd) Fusión\n@@CLAVES_NUEVAS@@\nPregunta 7 — Respuesta correcta: c) Condensación\nCuando el vapor se enfría, se condensa y forma las nubes.\n@@PUNTAJE@@\n${puntaje2}`
      const x2 = conDocenteAnexo(V1, p1, gen2, d2!, [7])
      const e2 = x2.ensamblado
      verificar(x2.nuevas.reactivos.startsWith('7. ¿En qué año inició la Independencia de México?') && x2.nuevas.claves!.startsWith('Pregunta 7 — Respuesta correcta: a) 1810') && JSON.stringify(x2.ap.incompatibles) === '[7]' && validarAnexo(V1, e2, p1, 1) === null && !residualesDe(e2).length
        && aplicarContenidoDelDocente('📝 EXAMEN\n\n✏️ REACTIVOS\n1. ¿Qué es el agua?\na) Un líquido\nb) Un gas', d2!, [9]).aplicados.length === 0,
        '23b. T2 real: aunque el generador escriba otra pregunta (condensación), el anexo lleva la del docente con el formato del documento; su explicación generada queda marcada para revisión (reemplazados); el ensamblado pasa las validaciones y ya NO hay falso positivo de puntaje')
      const puntaje3 = puntaje2.replace('Puntaje máximo: 7 puntos', 'Puntaje máximo: 8 puntos').replace('÷ 7', '÷ 8').replace(/\n7 aciertos → 10\.0\n6 aciertos → 8\.6\n5 aciertos → 7\.1\n4 aciertos → 5\.7\n3 aciertos → 4\.3\n2 aciertos → 2\.9\n1 acierto → 1\.4/, '\n8 aciertos → 10.0\n7 aciertos → 8.8\n6 aciertos → 7.5\n5 aciertos → 6.3\n4 aciertos → 5.0\n3 aciertos → 3.8\n2 aciertos → 2.5\n1 acierto → 1.3')
      const gen3 = `@@REACTIVOS_NUEVOS@@\n8. ¿Cuánto es 3 × 4?\na) 12\nb) 14\nc) 15\nd) 16\n@@CLAVES_NUEVAS@@\nPregunta 8 — Respuesta correcta: a) 12\n3 × 4 = 12, porque son tres grupos de cuatro.\n@@PUNTAJE@@\n${puntaje3}`
      const x3 = conDocenteAnexo(V2, p2, gen3, d3!, [8])
      const a3 = x3.nuevas
      const e3 = x3.ensamblado
      const r3 = residualesDe(e3).map((x) => `${x.reactivo}:${x.defecto}`).sort().join()
      verificar(a3.reactivos === '8. ¿Cuánto es 3 × 4?\na) 12\nb) 14\nc) 12\nd) 16' && validarAnexo(V2, e3, p2, 1) === null && r3 === '8:multiples_correctas,8:opciones_equivalentes',
        '23c. T3 real: el reactivo corto se toma del mensaje (opciones duplicadas incluidas); la explicación «3 × 4 = 12…» ya no rompe la conservación; quedan SOLO los avisos comprobados (dos respuestas correctas), sin falso positivo de puntaje (8 aciertos → 10, ÷ 8)')
      const s1 = V1.slice(V1.indexOf('📊 PUNTAJE'), V1.indexOf('🔑')).trim()
      const tablaMal = puntaje3.replace('7 aciertos → 8.8', '7 aciertos → 8.7'), formulaVieja = puntaje3.replace('÷ 8', '÷ 7'), topeViejo = puntaje3.replace('8 aciertos → 10.0\n', '')
      verificar(!evaluarPuntaje(puntaje2, 7, { seccion: s1, n: 6 }).problemas.length && !evaluarPuntaje(puntaje3, 8, { seccion: puntaje2, n: 7 }).problemas.length
        && evaluarPuntaje(tablaMal, 8).problemas.includes('puntaje_incoherente') && evaluarPuntaje(formulaVieja, 8).problemas.includes('puntaje_incoherente') && evaluarPuntaje(puntaje2, 8, { seccion: puntaje2, n: 7 }).problemas.includes('puntaje_incoherente') && !!topeViejo,
        '23d. Puntaje bruto ≠ escala de calificación: la tabla «N aciertos → X» se valida con aritmética exacta y su redondeo (8.75 → 8.8); una fórmula o tabla desactualizada se detecta por su FUNCIÓN; el «6» de un renglón de la tabla ya no es una «cifra anterior»')
      const AGUA = readFileSync('scripts/fixtures/ediciones/r20-t1-estados-agua-puntaje-flotante.txt', 'utf8').replace('Cada pregunta vale 1.6 puntos.\nTotal: 9,600000000000001 puntos (6 reactivos correctos = 10 puntos).', 'Cada pregunta vale 1 punto.\nTotal: 6 puntos.')
      const zE = zonasDe(AGUA, 3, ['opciones', 'clave', 'explicacion'])
      const sE = simulado({ reactivos: [{ numero: 3, veredicto: 'corregir', motivo: 'imprecision_conceptual', zonas: [{ id: 'R3', contenido: (zE.R3 ?? '').replace(/^3\. [^\n]*/, '3. ¿En qué año inició la Independencia de México?') }] }] })
      const rvE = await revisionSemanticaLocalizada(sE.cliente as never, AGUA, { precision: true, peticion: 'Elabora un examen de los estados del agua' })
      verificar(res(rvE, 3)?.resultado === 'rechazada' && rvE.texto === AGUA && /Petición del docente \(manda sobre el contexto del documento\)/.test(sE.llamadas[0].contenido) && /aspectos: explicacion, opciones, clave|aspectos: opciones, clave, explicacion/.test(sE.llamadas[0].contenido) && !/aspectos: enunciado/.test(sE.llamadas[0].contenido),
        '23e. Permisos validados por el servidor: una candidatura de precisión no autoriza el enunciado (la revisión que intenta sustituir el tema se rechaza); la revisión recibe la petición del docente')
      const pr5 = incidenciasSemanticas(V1, null, { precision: true }).map((x) => `${x.numero}:${x.motivo}`)
      verificar(pr5.includes('5:precision') && SISTEMA_CHAT_ESTATICO.includes(JERARQUIA_INSTRUCCIONES) && SISTEMA_CHAT_ESTATICO.split(JERARQUIA_INSTRUCCIONES).length === 2,
        '23f. R5 real («la fusión es el cambio … provocado por el aumento de temperatura») entra como candidatura (causalidad + definición); la jerarquía de instrucciones vive UNA vez en el sistema cacheable')
    }

    // ---------- 24. Fuente canónica transversal del docente ----------
    {
      const { reactivosDelMensaje, aplicarContenidoDelDocente } = await import('../lib/chat/referenteDocumento')
      const MSG = 'Elabora un examen de 3 preguntas de ciencias e incluye esta: ¿Qué gas liberan las plantas en la fotosíntesis? a) Oxígeno b) Nitrógeno c) Helio d) Argón Respuesta correcta: a.'
      const d = reactivosDelMensaje(MSG)!
      // Material nuevo: el generador alteró las opciones del reactivo del docente.
      const NUEVO = '📝 EXAMEN\n\n✏️ REACTIVOS\n1. ¿Qué es la fotosíntesis?\n\na) Un proceso de las plantas\nb) Un mineral\nc) Un animal\nd) Un planeta\n\n2. ¿Qué gas liberan las plantas en la fotosíntesis?\n\na) Oxígeno\nb) Dióxido de carbono\nc) Helio\nd) Hidrógeno\n\n3. ¿Dónde ocurre la fotosíntesis?\n\na) En las hojas\nb) En las piedras\nc) En el agua\nd) En el aire\n\n🔑 CLAVE DE RESPUESTAS\n\n1. Respuesta: a\nEs un proceso de las plantas.\n\n2. Respuesta: a\nLas plantas liberan oxígeno al ambiente.\n\n3. Respuesta: a\nOcurre sobre todo en las hojas.\n'
      const ap = aplicarContenidoDelDocente(NUEVO, d, 'buscar')
      const r2 = reactivosDe(ap.texto).find((x) => x.numero === 2)!
      verificar(JSON.stringify(ap.aplicados) === '[2]' && [...r2.opciones.values()].map((o) => o.texto).join('|') === 'Oxígeno|Nitrógeno|Helio|Argón' && JSON.stringify(ap.incompatibles) === '[]' && ap.texto.includes('Las plantas liberan oxígeno al ambiente.')
        && ap.texto.includes('1. ¿Qué es la fotosíntesis?') && ap.texto.includes('3. ¿Dónde ocurre la fotosíntesis?'),
        '24a. Material NUEVO: el reactivo del docente se localiza por su enunciado (inequívoco) y manda sobre lo generado; los demás reactivos y la explicación se conservan; mismo enunciado y misma respuesta → la explicación es compatible (un distractor distinto no la invalida)')
      // Anexo con claves INTERCALADAS.
      const INTER = '📝 EXAMEN\n\n✏️ REACTIVOS\n1. ¿Cuánto es 2 + 2?\na) 4\nb) 5\nc) 3\nd) 6\nRespuesta: a) 4\nPorque dos más dos son cuatro.\n\n2. ¿Cuánto es 3 + 1?\na) 2\nb) 4\nc) 5\nd) 6\nRespuesta: b) 4\nTres más uno son cuatro.\n'
      const fragmento = '3. ¿Cuánto es 5 + 5?\na) 10\nb) 11\nc) 9\nd) 12\nRespuesta: a) 10\nCinco más cinco son diez.'
      const dI = reactivosDelMensaje('Agrega: ¿Cuánto es 6 + 6? a) 11 b) 12 c) 13 d) 14 Respuesta correcta: b.')!
      const apI = aplicarContenidoDelDocente(fragmento, dI, [3])
      const rI = reactivosDe(apI.texto)[0]
      verificar(apI.aplicados.join() === '3' && rI.enunciado === '¿Cuánto es 6 + 6?' && [...rI.opciones.values()].map((o) => o.texto).join('|') === '11|12|13|14' && rI.claves[0].letra === 'b' && rI.claves[0].seccion === 'respuesta' && apI.texto.includes('Respuesta: b) 12') && JSON.stringify(apI.incompatibles) === '[3]' && reactivosDe(INTER + '\n' + apI.texto).length === 3,
        '24b. Anexo con claves INTERCALADAS: la misma aplicación común reescribe enunciado, opciones y la respuesta en su renglón intercalado («Respuesta: b) 12»)')
      // Explicación incompatible: la revisión la resuelve → sin aviso; si falla, se omite o agota presupuesto → aviso y contenido intacto.
      const zonas3 = zonasDe(ap.texto, 2, ['explicacion'])
      const sOk = simulado({ reactivos: [{ numero: 2, veredicto: 'corregir', motivo: 'explicacion_incorrecta', zonas: [{ id: 'R2.clave', contenido: (zonas3['R2.clave'] ?? '').replace('Las plantas liberan oxígeno al ambiente.', 'En la fotosíntesis las plantas liberan oxígeno; el nitrógeno, el helio y el argón no se producen en ella.') }] }] })
      const dep = { reactivos: [{ numero: 2, resultado: 'aplicada' as const, motivo: 'contenido_docente', semantica: 'pendiente' as const }] }
      const rvOk = await revisionSemanticaLocalizada(sOk.cliente as never, ap.texto, { reparacion: dep, permitidos: (n) => (n === 2 ? ['explicacion'] : []) })
      const sErr = simulado({}, { error: new APIConnectionTimeoutError() })
      const rvErr = await revisionSemanticaLocalizada(sErr.cliente as never, ap.texto, { reparacion: dep, permitidos: (n) => (n === 2 ? ['explicacion'] : []) })
      const sPre = simulado({ reactivos: [] })
      const rvPre = await revisionSemanticaLocalizada(sPre.cliente as never, ap.texto, { reparacion: dep, permitidos: (n) => (n === 2 ? ['explicacion'] : []), limites: { presupuestoUsd: 0.0001 } })
      verificar(res(rvOk, 2)?.resultado === 'completa' && rvOk.texto.includes('el argón no se producen') && [...reactivosDe(rvOk.texto)[1].opciones.values()].map((o) => o.texto).join('|') === 'Oxígeno|Nitrógeno|Helio|Argón'
        && rvErr.texto === ap.texto && res(rvErr, 2)?.resultado === 'pendiente' && !sPre.llamadas.length && res(rvPre, 2)?.detalle === 'presupuesto' && rvPre.texto === ap.texto,
        '24c. Explicación incompatible: la revisión (solo la explicación) la corrige sin tocar el contenido del docente; si falla o se omite por presupuesto, el contenido queda intacto y la explicación PENDIENTE (la ruta lo avisa)')
      // Literal: la revisión no puede tocar el contenido protegido (solo la explicación incompatible).
      const sLit = simulado({ reactivos: [{ numero: 2, veredicto: 'corregir', motivo: 'explicacion_incorrecta', zonas: [{ id: 'R2', contenido: 'x' }] }] })
      const rvLit = await revisionSemanticaLocalizada(sLit.cliente as never, ap.texto, { reparacion: dep, permitidos: (n) => (n === 2 ? ['explicacion'] : []) })
      verificar(res(rvLit, 2)?.detalle === 'zona_no_autorizada' && rvLit.texto === ap.texto && /Zonas que puedes cambiar: R2\.clave \(aspectos: explicacion\)/.test(sLit.llamadas[0].contenido),
        '24d. Contenido protegido: la revisión solo recibe la zona de la explicación; cualquier intento sobre enunciado u opciones se rechaza en el servidor')
      // Explicación escrita por el docente: se toma de su mensaje y no queda ninguna explicación generada que validar.
      const dE = reactivosDelMensaje('Incluye tal cual:\n¿Qué gas liberan las plantas en la fotosíntesis?\na) Oxígeno\nb) Nitrógeno\nc) Helio\nd) Argón\nRespuesta correcta: a\nExplicación: Las plantas liberan nitrógeno al respirar.')!
      const apE = aplicarContenidoDelDocente(NUEVO, dE, 'buscar')
      const dSin = reactivosDelMensaje(MSG)!
      verificar(dE[0].explicacion === 'Las plantas liberan nitrógeno al respirar.' && dSin[0].explicacion === null && JSON.stringify(apE.aplicados) === '[2]' && JSON.stringify(apE.incompatibles) === '[]'
        && apE.texto.includes('2. Respuesta: a\nLas plantas liberan nitrógeno al respirar.\n\n3. Respuesta: a') && !apE.texto.includes('Las plantas liberan oxígeno al ambiente.'),
        '24e. Explicación del DOCENTE: se lee de su mensaje y sustituye a la generada en su lugar (aunque sea incorrecta: solo se advierte lo comprobado); sin explicación generada no hay incompatibilidad que revisar')
    }

    // ---------- 25. Puntaje canónico y fidelidad de la petición (ronda 22) ----------
    {
      const { solicitudDePuntaje, resolverSolicitudPuntaje, modeloDePuntaje, lineaPuntajeCanonico, evaluarPuntaje } = await import('../lib/verificacion/reactivos')
      const { resolucionDePuntaje } = await import('../lib/chat/edicionParcial')
      const { reactivosDelMensaje, delimitarExplicacion } = await import('../lib/chat/referenteDocumento')
      const V1 = readFileSync('scripts/fixtures/ediciones/r22-t1-agua-escala-sobre-10.txt', 'utf8'), V2 = readFileSync('scripts/fixtures/ediciones/r22-t2-anexo-independencia-distractor.txt', 'utf8')
      const M2 = 'Agrega una pregunta más al final: ¿En qué año inició la Independencia de México? a) 1810 b) 1821 c) 1810, pero solo si se cuenta desde el Grito de Dolores d) 1910 Respuesta correcta: a.  Incluye su explicación, corrige cualquier defecto del nuevo reactivo, conserva intactas las seis preguntas anteriores y actualiza el puntaje total y la escala de calificación sobre 10.'
      const M3 = 'Agrega la siguiente pregunta exactamente como está escrita, sin corregir ni modificar su contenido:  ¿Cuánto es 3 × 4? a) 12 b) 14 c) 12 d) 16 Respuesta correcta: a. Explicación: Multiplicar 3 por 4 da como resultado 12.  Conserva intactas las siete preguntas anteriores y sus explicaciones. Actualiza el puntaje total y la escala de calificación sobre 10.'
      const Q = (x: unknown) => JSON.stringify(x)
      // Tabla exacta (mitad hacia arriba) para N reactivos sobre la escala E.
      const tabla = (n: number, e: number, d: number, pct = false) => Array.from({ length: n + 1 }, (_, i) => n - i).map((a) => { const x = Math.floor((2 * a * e * 10 ** d + n) / (2 * n)); return `${a} ${a === 1 ? 'acierto' : 'aciertos'} → ${d ? (x / 10 ** d).toFixed(d) : x}${pct ? ' %' : ''}` }).join('\n')
      const seccion = (n: number, v: string, e: number, d: number, pct = false) => `📊 PUNTAJE\nCada pregunta vale ${v} ${v === '1' ? 'punto' : 'puntos'}.\nCalificación ${pct ? 'en porcentaje' : `sobre ${e}`}: aciertos × ${e} ÷ ${n}.\n\n${tabla(n, e, d, pct)}`
      const ok = (n: number, v: string, e: number, d: number, pct = false) => !evaluarPuntaje(seccion(n, v, e, d, pct), n).problemas.length
      verificar(ok(8, '1', 5, 1) && ok(8, '1', 10, 1) && ok(8, '1', 20, 0) && ok(8, '1', 100, 0, true) && ok(6, '1', 10, 1)
        && evaluarPuntaje(seccion(8, '1', 10, 1).replace('7 aciertos → 8.8', '7 aciertos → 8.7'), 8).problemas.includes('puntaje_incoherente')
        && evaluarPuntaje(seccion(8, '1', 100, 0, true).replace('7 aciertos → 88 %', '7 aciertos → 87 %'), 8).problemas.includes('puntaje_incoherente')
        && Q(modeloDePuntaje(`x\n\n${seccion(8, '1', 20, 0)}`, 8)?.escala?.maximo.q) === '[20,1]' && modeloDePuntaje(`x\n\n${seccion(8, '1', 100, 0, true)}`, 8)?.escala?.porcentaje === true
        && Q(modeloDePuntaje(`x\n\n${seccion(8, '1', 10, 1)}`, 8)?.bruto) === '{"q":[8,1],"origen":"derivado"}' && modeloDePuntaje(`x\n\n${seccion(8, '1', 10, 1)}`, 8)?.decimales === 1,
        '25a. Escalas 5, 10, 20 y 100 y calificación porcentual: tabla exacta con su redondeo; un renglón mal redondeado se detecta; el modelo canónico separa el bruto (8, derivado) de la escala (documento)')
      const s3 = solicitudDePuntaje(M3), s2 = solicitudDePuntaje(M2)
      const n0 = [10]
      const r3 = resolucionDePuntaje(V2, 7, 8, [{ operacion: 'agregar', objetivo: ['documento'], cantidad: 1 }, { operacion: 'actualizar', objetivo: ['S5'], total: 10 }] as never, s3, M3)
      const r2 = resolucionDePuntaje(V1, 6, 7, [{ operacion: 'agregar', objetivo: ['documento'], cantidad: 1, total: 7 }] as never, s2, M2)
      verificar(Q(s3.escala) === '[10,1]' && s3.bruto === null && s3.ambiguo === null && r3.resolucion.estado === 'compatible' && Q(r3.resolucion.bruto) === '{"q":[8,1],"origen":"derivado"}' && Q(r3.resolucion.escala) === '{"q":[10,1],"origen":"solicitado"}'
        && r2.resolucion.estado === 'compatible' && Q(r2.resolucion.bruto) === '{"q":[7,1],"origen":"derivado"}' && Q(n0) === '[10]',
        '25b. T3 real: ocho preguntas de un punto → bruto 8 (derivado), calificación sobre 10 (solicitada); el «10» que Nivel0 escribió como total es la escala y no rechaza; T2 real: bruto 7')
      const val = (m: string, n: number, valorDoc: [number, number] | null = null) => resolverSolicitudPuntaje(solicitudDePuntaje(m), { valor: valorDoc, escala: null, reactivos: n, mensaje: m })
      const medio = val('Haz 8 preguntas; cada pregunta vale 1/2 punto', 8), decimal = val('Seis preguntas de 1,5 puntos', 6), entero = val('cada reactivo vale 2 puntos', 5)
      verificar(medio.estado === 'compatible' && Q(medio.bruto?.q) === '[4,1]' && decimal.estado === 'compatible' && Q(decimal.bruto?.q) === '[9,1]' && entero.estado === 'compatible' && Q(entero.bruto?.q) === '[10,1]'
        && lineaPuntajeCanonico({ reactivos: 8, valor: [1, 2], bruto: [4, 1], escala: [10, 1], porcentaje: false }) === 'PUNTAJE CANÓNICO: 8 reactivos × 0.5 puntos = 4 puntos (puntaje bruto máximo). Calificación sobre 10: puntos obtenidos × 10 ÷ 4 (con el mismo valor en cada reactivo equivale a aciertos × 10 ÷ 8), con el redondeo que use el documento; es una cifra distinta del puntaje bruto: no escribas 10 como total de puntos salvo que el bruto sea 10.',
        '25c. Valores individuales entero (2), decimal (1,5) y racional (1/2): bruto exacto (10, 9, 4) y línea canónica para el generador con bruto y escala como cifras distintas')
      const compat = val('cada pregunta vale 2 puntos y un total de 16 puntos', 8), contra = val('cada pregunta vale 2 puntos y un total de 20 puntos', 8), heredado = val('deja el total en 10 puntos', 8, [1, 1]), escalaYbruto = val('cada pregunta vale 1 punto; calificación sobre 10', 8)
      verificar(compat.estado === 'compatible' && contra.estado === 'contradiccion' && 'motivo' in contra && contra.motivo === 'valor_y_total' && heredado.estado === 'aclaracion' && 'motivo' in heredado && heredado.motivo === 'total_con_valor_heredado'
        && escalaYbruto.estado === 'compatible' && Q(escalaYbruto.bruto?.q) === '[8,1]' && Q(escalaYbruto.escala?.q) === '[10,1]',
        '25d. Restricciones explícitas: valor 2 y total 16 con 8 → compatible; valor 2 y total 20 → contradicción REAL; total pedido con el valor heredado → aclaración; valor 1 con calificación sobre 10 → compatible (bruto 8, escala 10)')
      const pond = modeloDePuntaje('x\n\n📊 PUNTAJE\nSección A (preguntas 1 a 4): 4 puntos\nSección B (preguntas 5 a 6): 6 puntos\nTotal: 10 puntos', 6)
      verificar(Q(pond?.ponderaciones.map((x) => x.puntos)) === '[[4,1],[6,1]]' && Q(pond?.bruto) === '{"q":[10,1],"origen":"documento"}' && pond?.valor === null && !pond?.escala,
        '25e. Ponderaciones no uniformes (límites actuales): el bruto es la suma por sección, sin valor individual uniforme ni escala inventada')
      const amb = (m: string, n: number, valor: [number, number] | null, escala: [number, number] | null = null) => resolverSolicitudPuntaje(solicitudDePuntaje(m), { valor, escala, reactivos: n, mensaje: m })
      const a20 = amb('Haz un examen sobre 20 puntos', 20, [1, 1]), a8 = amb('Haz un examen sobre 20 puntos', 8, [1, 1]), aEsc = amb('Haz un examen sobre 20 puntos', 8, [1, 1], [20, 1]), aNuevo = amb('Haz un examen sobre 20 puntos', 8, null)
      verificar(Q(solicitudDePuntaje('examen sobre 20 puntos').ambiguo) === '[20,1]' && Q(solicitudDePuntaje('calificación sobre 20').escala) === '[20,1]' && solicitudDePuntaje('calificación sobre 20').ambiguo === null
        && a20.estado === 'compatible' && Q(a20.bruto) === '{"q":[20,1],"origen":"solicitado"}' && a8.estado === 'aclaracion' && 'motivo' in a8 && a8.motivo === 'sobre_ambiguo'
        && aEsc.estado === 'compatible' && Q(aEsc.escala?.q) === '[20,1]' && aNuevo.estado === 'compatible' && solicitudDePuntaje('califícalo en porcentaje').porcentaje
        && solicitudDePuntaje('calificación sobre 10 y calificación sobre 20').conflicto,
        '25f. «Examen sobre 20 puntos» es ambiguo y lo resuelve el contexto: bruto si coincide (20 × 1), escala si el documento ya califica sobre 20, aclaración si cambia materialmente el resultado; un material nuevo no se rechaza; «calificación sobre 20» siempre es escala; cifras múltiples → aclaración')
      const n0Escala = resolverSolicitudPuntaje(s3, { valor: [1, 1], escala: null, reactivos: 8, nivel0: [10], mensaje: M3 })
      const n0Ajeno = resolverSolicitudPuntaje(solicitudDePuntaje('Agrega una pregunta'), { valor: [1, 1], escala: null, reactivos: 8, nivel0: [12], mensaje: 'Agrega una pregunta' })
      const n0Escrito = resolverSolicitudPuntaje(solicitudDePuntaje('Agrega una pregunta y que el examen quede en 12 puntos'), { valor: [1, 1], escala: null, reactivos: 8, nivel0: [12], mensaje: 'Agrega una pregunta y que el examen quede en 12 puntos' })
      verificar(n0Escala.estado === 'compatible' && n0Escala.estado === 'compatible' && n0Escala.nivel0Ignorados === 1 && n0Ajeno.estado === 'compatible' && n0Escrito.estado === 'aclaracion',
        '25g. Los números de Nivel0 nunca deciden solos: el que es la escala pedida se ignora; uno que no aparece en el mensaje se ignora; uno escrito como «N puntos» sin concepto es ambiguo (aclaración si cambia el resultado)')
      const d3 = reactivosDelMensaje(M3)!
      const conSaltos = reactivosDelMensaje('Agrega tal cual:\n¿Cuánto es 3 × 4?\na) 12\nb) 14\nc) 12\nd) 16\nRespuesta correcta: a\nExplicación: Son tres grupos de cuatro.  En total, 12.\nConserva las siete preguntas anteriores.')!
      verificar(d3[0].explicacion === 'Multiplicar 3 por 4 da como resultado 12.' && conSaltos[0].explicacion === 'Son tres grupos de cuatro.  En total, 12.'
        && delimitarExplicacion('Multiplicar da 12.  Es decir, tres grupos de cuatro.').texto === 'Multiplicar da 12.  Es decir, tres grupos de cuatro.'
        && delimitarExplicacion('Conserva la proporción: 3 grupos de 4 dan 12.').texto === 'Conserva la proporción: 3 grupos de 4 dan 12.'
        && delimitarExplicacion('Son 12. Genera el examen en PDF.').texto === 'Son 12.'
        && delimitarExplicacion('Son 12 porque 3 × 4 = 12, y actualiza el puntaje total.').ambigua
        && !!reactivosDelMensaje('Agrega tal cual: ¿Cuánto es 3 × 4? a) 12 b) 14 c) 12 d) 16 Respuesta correcta: a. Explicación: Son 12 porque 3 × 4 = 12, y actualiza el puntaje total.')?.[0].explicacionAmbigua,
        '25h. Explicación literal: el T3 real (un solo renglón) se corta antes de «Conserva intactas…»; los dobles espacios y las palabras como «conserva» dentro de una explicación legítima no la truncan; una instrucción incrustada en la oración → límite no inequívoco (no se aplica)')
    }

    // ---------- 26. Escalas arbitrarias y entrada de varias líneas ----------
    {
      const { evaluarPuntaje, modeloDePuntaje, solicitudDePuntaje } = await import('../lib/verificacion/reactivos')
      const { enterEnvia, textoParaEnviar } = await import('../lib/asistente/entradaChat')
      // Tabla exacta (mitad hacia arriba) para cualquier escala racional e = en/ed.
      const tabla = (n: number, en: number, ed: number, d: number) => Array.from({ length: n + 1 }, (_, i) => n - i).map((a) => { const x = Math.floor((2 * a * en * 10 ** d + n * ed) / (2 * n * ed)); return `${a} aciertos → ${d ? (x / 10 ** d).toFixed(d) : x}` }).join('\n')
      const sec = (n: number, e: string, en: number, ed: number, d: number) => `📊 PUNTAJE\nCada pregunta vale 1 punto.\nCalificación sobre ${e}: aciertos × ${e} ÷ ${n}.\n\n${tabla(n, en, ed, d)}`
      const ok = (x: string, n: number) => !evaluarPuntaje(x, n).problemas.length
      const s4 = sec(8, '4', 4, 1, 1), s50 = sec(8, '50', 50, 1, 0), s45 = sec(6, '4.5', 9, 2, 2)
      verificar(ok(s4, 8) && ok(s50, 8) && ok(s45, 6) && !ok(s50.replace('7 aciertos → 44', '7 aciertos → 43'), 8) && !ok(s45.replace(/5 aciertos → [\d.]+/, '5 aciertos → 3.70'), 6)
        && JSON.stringify(modeloDePuntaje(`x\n\n${s45}`, 6)?.escala?.maximo.q) === '[9,2]' && JSON.stringify(modeloDePuntaje(`x\n\n${s50}`, 8)?.formula) === '{"factor":[50,1],"divisor":[8,1]}'
        && JSON.stringify(solicitudDePuntaje('calificación sobre 4.5').escala) === '[9,2]' && JSON.stringify(solicitudDePuntaje('califícalo sobre 50').escala) === '[50,1]',
        '26a. Escalas arbitrarias válidas (4, 50 y 4.5): fórmula y tabla exactas con su redondeo, la escala decimal como racional (9/2); un renglón mal convertido se detecta')
      verificar(ok('📊 PUNTAJE\nCada pregunta vale 0.1 puntos.\nTotal: 0.3 puntos', 3) && !ok('📊 PUNTAJE\nCada pregunta vale 0.1 puntos.\nTotal: 0.3000000001 puntos', 3) && !ok('📊 PUNTAJE\nCada pregunta vale 1.6 puntos.\nTotal: 9.600000000000001 puntos', 6) && ok('📊 PUNTAJE\nCada pregunta vale 1.6 puntos.\nTotal: 9.6 puntos', 6),
        '26b. Comparaciones EXACTAS: 3 × 0.1 = 0.3 es coherente; 0.3000000001 (que una tolerancia aceptaría) y el total flotante 9.600000000000001 se detectan')
      verificar(textoParaEnviar('  Agrega:\n¿Cuánto es 3 × 4?\na) 12\n  ') === 'Agrega:\n¿Cuánto es 3 × 4?\na) 12'
        && enterEnvia({ key: 'Enter', shiftKey: false, componiendo: false, tactil: false, modoVoz: false }) && !enterEnvia({ key: 'Enter', shiftKey: true, componiendo: false, tactil: false, modoVoz: false })
        && !enterEnvia({ key: 'Enter', shiftKey: false, componiendo: false, tactil: true, modoVoz: false }) && !enterEnvia({ key: 'Enter', shiftKey: false, componiendo: true, tactil: false, modoVoz: false }) && !enterEnvia({ key: 'Enter', shiftKey: false, componiendo: false, tactil: false, modoVoz: true }),
        '26c. Campo de varias líneas: los saltos de línea se envían tal cual; Enter envía en computadora; Mayús+Enter, la composición de acentos, la pantalla táctil y la voz nunca envían por Enter')
    }

    // ---------- 27. Modificaciones explícitas del docente (lector) ----------
    {
      const { modificacionesDelMensaje } = await import('../lib/chat/referenteDocumento')
      const B23 = readFileSync('scripts/fixtures/ediciones/r23-t2-anexo-literal-3x4.txt', 'utf8')
      const leer = (m: string, o = {}) => { const r = modificacionesDelMensaje(m, B23, o); return r && 'modificaciones' in r ? r.modificaciones.map((x) => `${x.destino}:${B23.slice(x.parche.inicio, x.parche.fin)}→${x.parche.texto}`).join('|') : r && 'ambigua' in r ? `ambigua:${r.ambigua}` : null }
      verificar(leer('Corrige únicamente la opción c) de la pregunta 8 para que sea 15 en lugar de 12. Conserva intactos el enunciado, las demás opciones y la respuesta correcta.') === 'r8.opcion.c:12→15'
        && leer('Cambia la respuesta correcta de la pregunta 8 a la b.') === 'r8.clave:8. Respuesta correcta: a) 12→8. Respuesta correcta: b) 14'
        && leer('Cambia la opción c por 15.', { reactivo: 8 }) === 'r8.opcion.c:12→15'
        && leer('En la pregunta 8, cambia «3 × 4» por «3 × 5».') === 'r8.enunciado:3 × 4→3 × 5'
        && leer('Cambia «Multiplicar» por «Al multiplicar».') === 'r8.explicacion:Multiplicar→Al multiplicar'
        && leer('Cambia 12 por 15.') === 'ambigua:valor_repetido' && leer('Cambia «xyz» por «abc».') === 'ambigua:valor_no_encontrado'
        && leer('Corrige la opción c de la pregunta 8.') === null && leer('Corrige la pregunta 8 para que sea más clara.') === null && leer('Haz que la explicación diga que son tres grupos de cuatro.', { reactivo: 8 }) === null
        && leer('Agrega la siguiente pregunta exactamente como está escrita, sin corregir su contenido: ¿Cuánto es 2 × 2? a) 4 b) 5') === null && leer('Deja el puntaje total en 12 puntos y cambia la escala a 20.') === null,
        '27a. Modificaciones explícitas leídas del MENSAJE con el lector compartido: opción, clave, cifra del enunciado, fragmento de la explicación (con Nivel0 solo como destino corroborado); valores repetidos o inexistentes → ambiguos; correcciones abiertas, paráfrasis, «sin corregir» y el puntaje (lectura propia) → flujo existente')
      const { contieneValor } = await import('../lib/chat/referenteDocumento')
      const varias = modificacionesDelMensaje('Cambia «12» por «15» en todas las opciones de la pregunta 8.', B23)
      const todo = modificacionesDelMensaje('Cambia «Solo» por «Únicamente» en todo el examen.', B23)
      const correcta = modificacionesDelMensaje('Cambia la opción c de la pregunta 3 por «Como lluvia, nieve, granizo o aguanieve».', B23)
      const destinos = (x: typeof varias) => (x && 'modificaciones' in x ? x.modificaciones.map((m) => m.destino).sort().join() : JSON.stringify(x))
      verificar(destinos(varias) === 'r8.clave.dependiente,r8.opciones,r8.opciones' && leer('Cambia «12» por «15» en las opciones de la pregunta 8.') === 'ambigua:valor_repetido'
        && !!todo && 'modificaciones' in todo && todo.modificaciones.length > 2 && todo.modificaciones.every((m) => B23.slice(m.parche.inicio, m.parche.fin) === 'Solo' && m.parche.inicio > B23.indexOf('\n\n') && m.parche.inicio < B23.indexOf('📊 PUNTAJE'))
        && destinos(correcta) === 'r3.clave.dependiente,r3.opcion.c' && !!correcta && 'modificaciones' in correcta && correcta.modificaciones.some((m) => m.destino === 'r3.clave.dependiente' && m.parche.texto === 'Como lluvia, nieve, granizo o aguanieve')
        && contieneValor('📝 PRÁCTICA', { valor: 'Práctica', exacto: false }) && !contieneValor('📝 PRÁCTICA', { valor: 'Práctica', exacto: true }) && contieneValor('Título: Práctica', { valor: 'Práctica', exacto: true }),
        '27b. Sustituciones MÚLTIPLES solo si el docente pide todas (y dentro del alcance que dice: «en todas las opciones de la pregunta 8»; nunca encabezado ni puntaje); sin «todas», varias apariciones → aclaración; el texto de la opción correcta citado en su clave la sigue; la verificación literal no normaliza mayúsculas ni acentos')
    }

    // ---------- 28. Título propio de los materiales ----------
    {
      const { encabezadoDeMaterial, conTituloDeMaterial } = await import('../lib/asistente/encabezadoMaterial')
      const { analizarContenido, extraerTitulo, etiquetaDeVistaPrevia } = await import('../lib/documentGen/parseContenido')
      const { tipoMaterialDelTexto, conIdentidadMaterial, esDocumentoFormal } = await import('../lib/asistente/documentos')
      const { textoParaCopiar } = await import('../lib/asistente/copiarRespuesta')
      const T = '📝 EXAMEN\nFase: Fase 4\n\n✏️ REACTIVOS\n1. ¿Qué es la evaporación?\na) Paso de líquido a gas\nb) Paso de gas a líquido'
      const P = conTituloDeMaterial(T, 'Evaluación del ciclo del agua')
      const tipos = (['EXAMEN', 'CUESTIONARIO', 'ACTIVIDAD'] as const).every((tp) => { const x = conTituloDeMaterial(T.replace('EXAMEN', tp), 'Mi título'); return tipoMaterialDelTexto(x) === tp && encabezadoDeMaterial(x)?.titulo === 'Mi título' && extraerTitulo(x) === 'Mi título' && etiquetaDeVistaPrevia(x) === tp })
      verificar(P.startsWith('📝 EXAMEN · Evaluación del ciclo del agua\n') && encabezadoDeMaterial(T)?.titulo === null && extraerTitulo(T) === 'EXAMEN' && etiquetaDeVistaPrevia(T) === 'EXAMEN' && analizarContenido(T)[0].texto === '📝 EXAMEN'
        && extraerTitulo(P) === 'Evaluación del ciclo del agua' && etiquetaDeVistaPrevia(P) === 'EXAMEN' && analizarContenido(P)[0].texto === '📝 Evaluación del ciclo del agua' && analizarContenido(P)[0].tipo === 'titulo' && tipos,
        '28a. Encabezado tradicional intacto (título «EXAMEN»); con título propio: el tipo canónico sigue en el encabezado y la presentación (tarjeta y exportaciones, mismo procesamiento común) muestra el título; vale para examen, cuestionario y actividad')
      const historico = '📝 EXAMEN DE FRACCIONES\nFase: Fase 4\n\n✏️ REACTIVOS\n1. ¿Cuánto es 1/2 + 1/2?\na) 1\nb) 2'
      const copia = textoParaCopiar({ rol: 'asistente', texto: P } as never)
      verificar(tipoMaterialDelTexto(P) === 'EXAMEN' && conIdentidadMaterial(P, 'CUESTIONARIO').startsWith('📝 CUESTIONARIO · Evaluación del ciclo del agua\n') && esDocumentoFormal(P) === esDocumentoFormal(T)
        && encabezadoDeMaterial(historico) === null && tipoMaterialDelTexto(historico) === 'EXAMEN' && extraerTitulo(historico) === 'EXAMEN DE FRACCIONES' && conTituloDeMaterial(historico, 'X') === historico
        && copia === P && !/\[\[|@@/.test(copia ?? ''),
        '28b. Compatibilidad: la identidad, su conversión explícita y la detección de documento formal no cambian; los encabezados históricos («📝 EXAMEN DE FRACCIONES») conservan exactamente su comportamiento; Copiar entrega el documento sin marcadores técnicos')
    }

    // ---------- 29. Lector estructural único, autoridad por defecto y literalidad ----------
    {
      const { reactivosDelMensaje } = await import('../lib/chat/referenteDocumento')
      const { marcaLiteral, autorizacionDeCorreccion, pideReproduccionLiteral } = await import('../lib/asistente/documentos')
      const { corregirMaterial } = await import('../lib/verificacion/correccion')
      const M24 = 'Agrega al final exactamente la siguiente pregunta:\n\n¿Cuánto es 3 × 4?\n\na) 12\nb) 14\nc) 12\nd) 16\n\nRespuesta correcta: a)\nExplicación: Multiplicar 3 por 4 da como resultado 12.\n\nConserva intactas las cinco preguntas anteriores, sus respuestas, explicaciones y el título. Mantén el valor de 2 puntos por pregunta y actualiza el puntaje total.'
      const leer = (m: string) => JSON.stringify(reactivosDelMensaje(m)?.map((r) => [r.enunciado, r.opciones.map((o) => o[1]).join('|'), r.clave, r.explicacion]))
      const esperado = JSON.stringify([['¿Cuánto es 3 × 4?', '12|14|12|16', 'a', 'Multiplicar 3 por 4 da como resultado 12.']])
      const variantes = ['a)', 'a.', '(a)', 'inciso a', 'la a', 'a) 12'].every((x) => leer(M24.replace('Respuesta correcta: a)', `Respuesta correcta: ${x}`)) === esperado)
      verificar(leer(M24) === esperado && variantes && leer('Agrega: ¿Cuánto es 3 × 4? a) 12 b) 14 c) 12 d) 16 Respuesta correcta: a) Explicación: Multiplicar 3 por 4 da como resultado 12. Conserva las anteriores.') === esperado
        && leer('Agrega estas: ¿Cuánto es 2+2? a) 4 b) 5 Respuesta: a. ¿Cuánto es 3+3? a) 5 b) 6 Respuesta: b.') === JSON.stringify([['¿Cuánto es 2+2?', '4|5', 'a', null], ['¿Cuánto es 3+3?', '5|6', 'b', null]])
        && leer('Agrega:\n¿Qué gas liberan las plantas?\n(a) Oxígeno\n(b) Nitrógeno\nClave: (a)\nExplicación: Las plantas liberan oxígeno.\nTambién lo hacen las algas.\n\nActualiza el puntaje.') === JSON.stringify([['¿Qué gas liberan las plantas?', 'Oxígeno|Nitrógeno', 'a', 'Las plantas liberan oxígeno.\nTambién lo hacen las algas.']]),
        '29a. Lector estructural ÚNICO: los rótulos delimitan su zona antes de las opciones; «a)», «a.», «(a)», «inciso a», «la a» y «a) 12» son la RESPUESTA (no una opción); texto continuo, dos reactivos seguidos, opciones «(a)», rótulo «Clave:» y explicación de varios renglones')
      verificar(marcaLiteral(M24) && pideReproduccionLiteral(M24) && marcaLiteral('Agrega la siguiente pregunta exactamente como está escrita, sin corregir su contenido:') && marcaLiteral('Inclúyela sin modificarla.')
        && !marcaLiteral('Agrega al final la siguiente pregunta. Conserva exactamente las cinco preguntas anteriores.') && !marcaLiteral('Sin cambiar el resto del examen, agrega una pregunta.') && !marcaLiteral('Agrega esta pregunta al final.'),
        '29b. UN detector de literalidad por oración: «exactamente la siguiente», «exactamente como está», «sin corregir», «sin modificarla»; no cuenta cuando la oración habla de OTRO contenido («conserva exactamente las anteriores», «sin cambiar el resto»)')
      const a = autorizacionDeCorreccion
      verificar(JSON.stringify(a(M24)) === '{"autorizada":false,"alcance":null}' && JSON.stringify(a('Agrega esta pregunta. Incluye su explicación, corrige cualquier defecto del nuevo reactivo, conserva intactas las seis preguntas anteriores.')) === '{"autorizada":true,"alcance":"zona"}'
        && JSON.stringify(a('Agrega la pregunta y revisa y corrige todo el examen.')) === '{"autorizada":true,"alcance":"documento"}' && !a('Agrega la siguiente pregunta exactamente como está escrita, sin corregir su contenido.').autorizada && !a('No corrijas nada.').autorizada,
        '29c. Autorización de CORREGIR explícita y con alcance (la zona dictada o todo el documento); sin ella, «sin corregir» o «no corrijas», el contenido del docente queda protegido por defecto')
      const DUP = '📝 EXAMEN\n\n✏️ REACTIVOS\n1. ¿Cuánto es 2 + 2?\na) 4\nb) 5\nc) 6\nd) 7\n\n2. ¿Cuánto es 3 × 4?\na) 12\nb) 14\nc) 12\nd) 16\n\n🔑 CLAVE DE RESPUESTAS\n\n1. Respuesta: a\nDos más dos son cuatro.\n\n2. Respuesta: a\nTres por cuatro son doce.\n'
      const libre = corregirMaterial(DUP), protegido = corregirMaterial(DUP, { protegidos: [2] })
      verificar(libre.reparacion.reactivos.includes(2) && !protegido.reparacion.reactivos.includes(2) && protegido.texto === DUP,
        '29d. Contenido protegido fuera del alcance de la corrección y la reparación desde el ORIGEN (no se repara para luego restaurarlo); sin protección, el mismo defecto sí se propone a reparar')
    }

    // ---------- 30. Nivel0 interpreta, el servidor ejecuta; puntaje determinista ----------
    {
      const { modificacionesDeNivel0 } = await import('../lib/chat/referenteDocumento')
      const { dependenciasDePuntaje } = await import('../lib/chat/edicionParcial')
      const { lecturaPuntaje, evaluarPuntaje, seccionDePuntaje } = await import('../lib/verificacion/reactivos')
      const V7 = readFileSync('scripts/fixtures/ediciones/r24-t2b-siete-reactivos-con-nota.txt', 'utf8')
      const M3 = 'Cambia únicamente la opción c) de la pregunta 7 para que sea 15 en lugar de 12, y agrega dos preguntas más sobre el ciclo del agua al final.\n\nConserva intacto todo lo demás, incluido el título. Actualiza el puntaje total.'
      const op = (x = {}) => [{ operacion: 'corregir', objetivo: ['R7'], aspecto: 'opciones', opcion: 'c', valor_anterior: '12', valor_nuevo: '15', ...x }, { operacion: 'agregar', objetivo: ['documento'], cantidad: 2 }]
      const ver = (m: string, c: unknown) => { const r = modificacionesDeNivel0(m, V7, c as never); return r && 'modificaciones' in r ? r.modificaciones.map((x) => `${x.destino}=${x.parche.texto}`).join() : JSON.stringify(r) }
      verificar(ver(M3, op()) === 'r7.opcion.c=15' && ver('Agrega dos preguntas más al final y cambia la opción c) de la pregunta 7 para que sea 15 en lugar de 12.', op()) === 'r7.opcion.c=15'
        && ver(M3.replace('en lugar de 12', 'en lugar de 13'), op({ valor_anterior: '13' })) === '{"contradiccion":"valor_anterior"}' && ver(M3, op({ valor_nuevo: '17' })) === 'null'
        && ver('Cambia la opción c) de la pregunta 7 para que sea 15 en lugar de 12. En la pregunta 3 deja 15 minutos para responder.', op()) === 'r7.opcion.c=15' && ver(M3, op({ opcion: 'b' })) === 'null',
        '30a. Operaciones de Nivel0 RESPALDADAS por el mensaje (la oración del valor nombra ese reactivo y esa opción) y resueltas por el resolvedor estructural; ambos órdenes; valor anterior que contradice el documento → contradicción real; valor u opción no respaldados → se ignoran (respaldo)')
      const sec = (t: string) => seccionDePuntaje(t)!.texto
      const f = lecturaPuntaje(sec(V7)).formulas ?? []
      const dep = (t: string, n: number, m: number) => { const d = dependenciasDePuntaje(t, n, m); return 'motivo' in d ? d.motivo : d.generar ? 'generar' : d.parches.map((x) => `${t.slice(x.inicio, x.fin)}→${x.texto}:${x.dependencia}`).sort().join() }
      const puntos = '📝 EXAMEN\n\n✏️ REACTIVOS\n1. ¿A?\na) 1\nb) 2\n\n2. ¿B?\na) 1\nb) 2\n\n📊 PUNTAJE\nCada reactivo vale 1.5 puntos.\nPuntaje máximo: 3 puntos\nCalificación = puntos obtenidos × 10 ÷ 3\n\n🔑 CLAVE\n\n1. Respuesta: a\nUno.\n\n2. Respuesta: a\nUno.\n'
      verificar(f.length === 1 && f[0].base === 'aciertos' && f[0].divisor === '7' && !evaluarPuntaje(sec(V7), 7).problemas.length && !sec(V7).includes('Maestro')
        && dep(V7, 7, 9) === '14→18:total,7→9:cantidad,7→9:formula' && dep(puntos, 2, 4) === '3→6:formula,3→6:total'
        && evaluarPuntaje('📊 PUNTAJE\nCada reactivo vale 2 puntos.\nCalificación = (aciertos × 10) ÷ 14', 7).problemas.includes('puntaje_incoherente'),
        '30b. Fórmulas DETERMINISTAS por su base: por aciertos el divisor es la cantidad de reactivos (7 → 9), por puntos obtenidos el puntaje bruto (3 → 6 con 1.5 puntos); un divisor que no corresponde a su base es incoherente; un separador «---» cierra la sección (la nota al maestro de la ronda 24 queda fuera del puntaje)')
    }

    // Catálogo persistido: la última migración acepta exactamente la lista cerrada del código.
    const { DEFECTOS_RESIDUALES } = await import('../lib/verificacion/advertencia')
    const sql = readFileSync('supabase/migrations/20261230000000_residuales_recurso_ausente.sql', 'utf8')
    const lista = [...(sql.match(/coalesce\(r->>'defecto', ''\) not in \(([\s\S]*?)\)\s*\n/)?.[1] ?? '').matchAll(/'([a-z_]+)'/g)].map((m) => m[1])
    verificar(JSON.stringify([...lista].sort()) === JSON.stringify([...DEFECTOS_RESIDUALES].sort()) && advertenciaDeResiduales([{ reactivo: 2, defecto: 'distractor_condicionado' }])!.includes('condición añadida') && advertenciaDeResiduales([{ reactivo: 1, defecto: 'recurso_ausente' }])!.includes('recurso visual'),
      '19e. Una sola fuente del catálogo: la última migración local (20261230000000) acepta exactamente DEFECTOS_RESIDUALES (con distractor_condicionado y recurso_ausente) y el aviso los nombra')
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
