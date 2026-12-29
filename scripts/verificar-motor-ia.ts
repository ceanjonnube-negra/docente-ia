// Motor del Chat IA por capacidad (lib/ia/modelos.ts, MOTOR_IA) — sin red y
// sin IA real: perfiles, reversión, revisión integral según el motor,
// clasificador de Nivel 0 con el mismo contrato y telemetría del modelo
// efectivo con su tarifa.
//   npx tsx scripts/verificar-motor-ia.ts

export {}

process.env.ANTHROPIC_API_KEY = 'prueba-sin-red'

import { MOTORES_IA, motorIA, parametrosGeneracion } from '../lib/ia/modelos'
import { modeloRevisionIntegral, revisionIntegralActiva } from '../lib/verificacion/verificador'
import { costoEstimadoUsd, medirCliente, TelemetriaTurno } from '../lib/asistente/telemetriaUso'

let fallos = 0
let total = 0
function verificar(ok: boolean, nombre: string) {
  total++
  if (!ok) fallos++
  console.info(`${ok ? '✓' : '✗'} ${nombre}`)
}
const registro: string[] = []
const original = { error: console.error, warn: console.warn, log: console.log }
console.error = (...a: unknown[]) => { registro.push(a.map(String).join(' ')) }
console.warn = (...a: unknown[]) => { registro.push(a.map(String).join(' ')) }
console.log = (...a: unknown[]) => { registro.push(a.map(String).join(' ')) }

;(async () => {
  // 1. Perfiles y reversión.
  verificar(motorIA({}) === MOTORES_IA.anterior && motorIA({ MOTOR_IA: '' }) === MOTORES_IA.anterior && motorIA({ MOTOR_IA: 'anterior' }) === MOTORES_IA.anterior && motorIA({ MOTOR_IA: ' sonnet-5-6 ' }) === MOTORES_IA['sonnet-5-6'],
    '1a. Sin variable (o vacía, o «anterior»): motor anterior; «sonnet-5-6» selecciona el nuevo')
  verificar(JSON.stringify(parametrosGeneracion(MOTORES_IA.anterior.generacion)) === '{"model":"claude-sonnet-4-6","max_tokens":8000}'
    && JSON.stringify(parametrosGeneracion(MOTORES_IA['sonnet-5-6'].generacion)) === '{"model":"claude-sonnet-5-6","max_tokens":20000,"thinking":{"type":"adaptive"},"output_config":{"effort":"medium"}}',
    '1b. Parámetros: anterior idéntico al de siempre (Sonnet 4.6, 8000, sin razonamiento); nuevo con razonamiento adaptativo y esfuerzo medio')
  verificar(MOTORES_IA.anterior.clasificacion.modelo === 'claude-sonnet-4-6' && MOTORES_IA['sonnet-5-6'].clasificacion.modelo === 'claude-sonnet-5-6',
    '1c. Clasificador: Sonnet 4.6 en el anterior, Sonnet 5.6 en el nuevo')
  registro.length = 0
  const a = motorIA({ MOTOR_IA: 'haiku' }); const b = motorIA({ MOTOR_IA: 'constructor' }); const c = motorIA({ MOTOR_IA: 'toString' })
  verificar(a === MOTORES_IA.anterior && b === MOTORES_IA.anterior && c === MOTORES_IA.anterior && registro.filter((l) => l.startsWith('[MOTOR_IA] valor no reconocido')).length === 1,
    '1d. Valor desconocido (también nombres heredados de Object): motor anterior y un solo error registrado')

  // 2. Revisión integral: el motor la admite o no; REVISION_INTEGRAL y el modelo del revisor no cambian.
  const base = { CORRECCION_SEMANTICA: '1', REVISION_INTEGRAL: '1' }
  verificar(revisionIntegralActiva(base as never) && revisionIntegralActiva({ ...base, MOTOR_IA: 'anterior' } as never) && !revisionIntegralActiva({ ...base, MOTOR_IA: 'sonnet-5-6' } as never)
    && !revisionIntegralActiva({ CORRECCION_SEMANTICA: '1' } as never) && !revisionIntegralActiva({ REVISION_INTEGRAL: '1' } as never),
    '2a. Revisión integral: activa con el motor anterior y sus interruptores; desactivada con Sonnet 5.6 aunque REVISION_INTEGRAL=1')
  verificar(modeloRevisionIntegral({ MOTOR_IA: 'sonnet-5-6' } as never) === 'claude-sonnet-5-6' && modeloRevisionIntegral({ REVISION_INTEGRAL_MODELO: 'claude-sonnet-4-6' } as never) === 'claude-sonnet-4-6',
    '2b. El modelo del revisor y su variable se conservan (la revisión queda lista para activarse de forma selectiva)')

  // 3. Nivel 0: mismo contrato y mismo prompt en ambos motores; solo cambia el modelo.
  const { clasificarNivel0 } = await import('../lib/clasificadorNivel0')
  const pedidos: Record<string, unknown>[] = []
  const falso = (modeloRespuesta?: string) => ({ messages: { create: async (p: Record<string, unknown>) => { pedidos.push(p); return { id: 'm', type: 'message', role: 'assistant', ...(modeloRespuesta ? { model: modeloRespuesta } : {}), content: [{ type: 'text', text: '{"intencion_principal":"conversacion_general","nivel_ejecucion":4}' }], stop_reason: 'end_turn', usage: { input_tokens: 10, output_tokens: 5 } } } } })
  const sesion = { docente_id: 'd', grupo_activo_id: null } as never
  delete process.env.MOTOR_IA
  registro.length = 0
  const r1 = await clasificarNivel0('hola', sesion, [], falso() as never)
  process.env.MOTOR_IA = 'sonnet-5-6'
  const r2 = await clasificarNivel0('hola', sesion, [], falso('claude-sonnet-5-6') as never)
  delete process.env.MOTOR_IA
  const [p1, p2] = pedidos
  verificar(p1.model === 'claude-sonnet-4-6' && p2.model === 'claude-sonnet-5-6' && JSON.stringify(p1.system) === JSON.stringify(p2.system) && JSON.stringify(p1.messages) === JSON.stringify(p2.messages) && p1.max_tokens === p2.max_tokens
    && !('thinking' in p2) && !('output_config' in p2) && JSON.stringify(r1) === JSON.stringify(r2),
    '3a. Nivel 0: mismo prompt, mensajes, límite y contrato de salida; solo cambia el modelo, sin razonamiento')
  verificar(registro.some((l) => /\[NIVEL0_USO\] intento=1 modelo=claude-sonnet-4-6 /.test(l)) && registro.some((l) => /\[NIVEL0_USO\] intento=1 modelo=claude-sonnet-5-6 /.test(l)),
    '3b. Registro del clasificador con el modelo efectivo (el de la respuesta; si no lo informa, el solicitado)')

  // 4. Telemetría: modelo efectivo y tarifa.
  const tel = new TelemetriaTurno({ requestId: 'r', ejecucion: 'e', turnoId: null, docenteId: 'd', canal: 'texto' })
  const respuesta = (model?: string) => ({ messages: { create: async () => ({ ...(model ? { model } : {}), content: [], usage: { input_tokens: 1000, output_tokens: 100 } }) } })
  const flujo = (model: string) => ({ messages: { create: async () => ({ async *[Symbol.asyncIterator]() { yield { type: 'message_start', message: { model, usage: { input_tokens: 1000, output_tokens: 1 } } }; yield { type: 'message_delta', usage: { output_tokens: 100 } }; yield { type: 'message_stop' } } }) } })
  type Medido = { messages: { create: (p: unknown) => Promise<unknown> } }
  const medido = (c: unknown, tipo: 'clasificacion' | 'respuesta') => medirCliente(c as Medido, tel, tipo) as Medido
  registro.length = 0
  await medido(respuesta('claude-sonnet-5-6'), 'clasificacion').messages.create({ model: 'claude-sonnet-5-6' })
  await medido(respuesta(), 'clasificacion').messages.create({ model: 'claude-sonnet-4-6' })
  await medido(respuesta('claude-sonnet-5-6-20270101'), 'respuesta').messages.create({ model: 'claude-sonnet-5-6' })
  for await (const _ of (await medido(flujo('claude-sonnet-5-6'), 'respuesta').messages.create({ model: 'claude-sonnet-5-6', stream: true })) as unknown as AsyncIterable<unknown>) void _
  const filas = tel.filas().filter((f) => f.tipo !== 'turno')
  verificar(filas.map((f) => f.modelo).join(',') === 'claude-sonnet-5-6,claude-sonnet-4-6,claude-sonnet-5-6,claude-sonnet-5-6'
    && registro.some((l) => l === '[USO_IA] modelo efectivo sin tarifa: claude-sonnet-5-6-20270101 (solicitado claude-sonnet-5-6)'),
    '4a. Telemetría con el modelo efectivo (respuesta o stream); sin dato, el solicitado; uno sin tarifa conocida conserva el solicitado y se registra')
  const costo = costoEstimadoUsd('claude-sonnet-5-6', { entrada: 1000, salida: 100, cacheEscritura: 10_000, cacheEscritura1h: 10_000, cacheLectura: 10_000, busquedas: 0 })
  verificar(costo === 0.044 && filas[0].costo_estimado_usd === 0.003 && filas[1].costo_estimado_usd === 0.0045,
    `4b. Tarifa de Sonnet 5.6 ($2/$10, caché 1 h 2×, lectura 0.05×) aplicada al modelo efectivo (${costo}, ${filas[0].costo_estimado_usd}, ${filas[1].costo_estimado_usd})`)

  console.error = original.error; console.warn = original.warn; console.log = original.log
  console.info(`\n${total - fallos}/${total} verificaciones correctas`)
  process.exit(fallos ? 1 : 0)
})()
