// Optimización del Chat IA, E0 (telemetría de uso) y E1 (prompt por capas),
// sin red, base ni IA.
//   npx tsx scripts/verificar-chat-optimizacion.ts

export {}

import { readFileSync } from 'node:fs'
import { ENCABEZADO_DATOS_DOCENTE, SISTEMA_CHAT_ESTATICO, separarDatosDocente, sistemaPorCapas, textoFechaHora, duracionCacheGlobal } from '../lib/asistente/sistemaChat'
import { costoEstimadoUsd, medirCliente, TelemetriaTurno } from '../lib/asistente/telemetriaUso'
import { construirHerramientaConsultaOficial } from '../lib/fuentesOficiales'
import { MARCO_CURRICULAR_VIGENTE } from '../lib/asistente/marcoCurricular'
import { cacheInstruccionesNivel0 } from '../lib/clasificadorNivel0'
import { MOTORES_IA } from '../lib/ia/modelos'

let fallos = 0
let total = 0
function verificar(ok: boolean, nombre: string) {
  total++
  if (!ok) fallos++
  console.log(`${ok ? '✓' : '✗'} ${nombre}`)
}

;(async () => {
  // ============ E1. Prompt por capas ============
  const fecha = (h: string) => textoFechaHora({ zonaHoraria: 'America/Mexico_City', diaSemana: 'martes', fechaLegible: '16 de diciembre de 2026', horaLegible: h, cicloEscolar: '2026-2027' })
  const s1 = sistemaPorCapas({ semiestatico: `${ENCABEZADO_DATOS_DOCENTE}Grupo 4°B, 27 alumnos`, dinamico: ['FUENTES…', fecha('08:15'), '', 'VOZ…'] }, '5m')
  const s2 = sistemaPorCapas({ semiestatico: `${ENCABEZADO_DATOS_DOCENTE}Grupo 2°A, 31 alumnos`, dinamico: ['FUENTES…', fecha('17:40')] }, '5m')
  const s3 = sistemaPorCapas({ semiestatico: '', dinamico: [] }, '1h')
  const fuente = readFileSync('app/api/chat/route.ts', 'utf-8')
  verificar(s1[0].text === s2[0].text && s1[0].text === s3[0].text && s1[0].text === SISTEMA_CHAT_ESTATICO
    && !/\$\{/.test(SISTEMA_CHAT_ESTATICO) && SISTEMA_CHAT_ESTATICO.includes(MARCO_CURRICULAR_VIGENTE)
    && !/DATOS DEL MAESTRO \(ya los conoces|FECHA Y HORA ACTUALES DEL SISTEMA|FUENTES REALES DE INFORMACIÓN EN ESTE TURNO|PROCESO ACTIVO EN CURSO/.test(SISTEMA_CHAT_ESTATICO)
    && SISTEMA_CHAT_ESTATICO.startsWith('Eres Docente IA, el asistente personal más avanzado para docentes mexicanos') && SISTEMA_CHAT_ESTATICO.length > 20_000,
    'E1-1. Capa estática global idéntica byte a byte en todos los turnos y docentes (sin interpolaciones, sin datos del docente, sin fecha ni fuentes del turno); conserva las reglas y el marco curricular')
  verificar(JSON.stringify(s1[0].cache_control) === '{"type":"ephemeral"}' && JSON.stringify(s3[0].cache_control) === '{"type":"ephemeral","ttl":"1h"}'
    && JSON.stringify(s1[1].cache_control) === '{"type":"ephemeral"}' && s1[1].text.startsWith('DATOS DEL MAESTRO') && !s1[2].cache_control
    && s1[2].text.includes('hoy es martes 16 de diciembre de 2026, son las 08:15') && s1.length === 3 && s3.length === 1
    && s1.filter((b) => b.cache_control).length <= 4 && duracionCacheGlobal({}) === '5m' && duracionCacheGlobal({ CHAT_CACHE_TTL_GLOBAL: '1h' }) === '1h',
    'E1-2. Marcas de caché solo en la capa global y la semiestática (la de 1 h, si se elige, va antes que la de 5 min); la capa dinámica (fecha, hora, voz…) sin caché y al final; duración global configurable, 5 min por omisión')
  const base = 'Pantalla: Lista\n\nGrupo 4°B'
  const conTurno = `${base}\n\nDATOS REALES YA CONSULTADOS PARA ESTE TURNO: asistencia de hoy`
  const sep = separarDatosDocente(base, conTurno)
  const sinBase = separarDatosDocente('', '\n\nCONTRATO…')
  const desordenado = separarDatosDocente(base, 'otro texto')
  verificar(sep.semiestatico === `${ENCABEZADO_DATOS_DOCENTE}${base}` && sep.delTurno === 'DATOS REALES YA CONSULTADOS PARA ESTE TURNO: asistencia de hoy'
    && sinBase.semiestatico === '' && sinBase.delTurno === `${ENCABEZADO_DATOS_DOCENTE}\n\nCONTRATO…` && desordenado.semiestatico === '' && desordenado.delTurno === `${ENCABEZADO_DATOS_DOCENTE}otro texto`,
    'E1-3. Datos del docente: el perfil y grupo (base) van a la capa semiestática; lo agregado en el turno (datos consultados, evidencia normativa) a la dinámica, con el mismo encabezado; sin base, todo dinámico')
  const h1 = JSON.stringify(construirHerramientaConsultaOficial()), h2 = JSON.stringify(construirHerramientaConsultaOficial())
  verificar(h1 === h2 && /system: sistemaChat,/.test(fuente) && /\[\.\.\.parametrosClaude\.system, \{ type: 'text' as const, text: instruccionesPresentacion/.test(fuente)
    && /textoFechaHora\(infoFechaHora\)/.test(fuente) && /datosDocente\.delTurno, contextoRAG, contextoProceso, bloqueVoz, bloqueConsultaOficial/.test(fuente) && !/system: `Eres Docente IA/.test(fuente),
    'E1-4. Herramientas deterministas (misma definición en cada solicitud); la ruta usa el sistema por capas, el caso de archivo final agrega su bloque sin romperlo y conserva todas las piezas dinámicas del turno')

  verificar(JSON.stringify(cacheInstruccionesNivel0({})) === '{"type":"ephemeral"}' && JSON.stringify(cacheInstruccionesNivel0({ NIVEL0_CACHE_TTL: 'otro' })) === '{"type":"ephemeral"}'
    && JSON.stringify(cacheInstruccionesNivel0({ NIVEL0_CACHE_TTL: '1h' })) === '{"type":"ephemeral","ttl":"1h"}' && /cache_control: cacheInstruccionesNivel0\(\)/.test(readFileSync('lib/clasificadorNivel0.ts', 'utf-8')),
    'E1-5. Caché de las instrucciones de Nivel 0: 5 min por omisión (sin cambio); 1 h solo con NIVEL0_CACHE_TTL=1h; cualquier otro valor vuelve a 5 min')

  // ============ E0. Telemetría de uso ============
  verificar(costoEstimadoUsd('claude-sonnet-4-6', { entrada: 1000, salida: 100, cacheEscritura: 10_000, cacheEscritura1h: 0, cacheLectura: 0, busquedas: 0 }) === 0.042
    && costoEstimadoUsd('claude-sonnet-4-6', { entrada: 0, salida: 0, cacheEscritura: 10_000, cacheEscritura1h: 10_000, cacheLectura: 0, busquedas: 0 }) === 0.06
    && costoEstimadoUsd('claude-sonnet-4-6', { entrada: 0, salida: 0, cacheEscritura: 0, cacheEscritura1h: 0, cacheLectura: 10_000, busquedas: 1 }) === 0.013
    && costoEstimadoUsd('claude-haiku-5-5', { entrada: 100_000, salida: 0, cacheEscritura: 0, cacheEscritura1h: 0, cacheLectura: 0, busquedas: 0 }) === 0.01
    && costoEstimadoUsd('claude-haiku-5-5', { entrada: 1_000_000, salida: 0, cacheEscritura: 0, cacheEscritura1h: 0, cacheLectura: 0, busquedas: 0 }) === 0.5
    && costoEstimadoUsd('claude-sonnet-5-5', { entrada: 0, salida: 0, cacheEscritura: 0, cacheEscritura1h: 0, cacheLectura: 10_000, busquedas: 0 }) === 0.001
    && costoEstimadoUsd('modelo-desconocido', { entrada: 5, salida: 5, cacheEscritura: 0, cacheEscritura1h: 0, cacheLectura: 0, busquedas: 2 }) === 0.02,
    'E0-1. Costo estimado con tarifas verificadas: entrada, salida, escritura de caché 1.25× (5 min) o 2× (1 h), lectura 0.1× (0.05× en Sonnet 5.5), tramo de Haiku 5.5 sobre 100K tokens y búsqueda web $0.01')

  let reloj = 1000
  const tel = new TelemetriaTurno({ requestId: 'req-1', ejecucion: 'ej-1', turnoId: null, docenteId: '00000000-0000-0000-0000-000000000001', canal: 'texto' }, 1000, () => reloj)
  const usoA = { input_tokens: 900, output_tokens: 60, cache_read_input_tokens: 14000, cache_creation_input_tokens: 0 }
  const falso = {
    messages: {
      create: async (p: { stream?: boolean; model: string }) => {
        reloj += 200
        if (p.model === 'falla') throw Object.assign(new Error('overloaded'), { name: 'APIError' })
        if (!p.stream) return { usage: usoA, content: [] }
        const eventos = [
          { type: 'message_start', message: { usage: { input_tokens: 5000, output_tokens: 1, cache_read_input_tokens: 7000, cache_creation_input_tokens: 2000, cache_creation: { ephemeral_5m_input_tokens: 2000, ephemeral_1h_input_tokens: 0 } } } },
          { type: 'content_block_delta', delta: { type: 'text_delta', text: 'Hola' } },
          { type: 'message_delta', usage: { output_tokens: 350, server_tool_use: { web_search_requests: 1 } } },
          { type: 'message_stop' },
        ]
        return { controller: 'ctl', async *[Symbol.asyncIterator]() { for (const e of eventos) { reloj += 100; yield e } } }
      },
    },
  }
  tel.marcar('intent:classification_finished')
  await medirCliente(falso, tel, 'clasificacion').messages.create({ model: 'claude-sonnet-4-6' } as never)
  const flujo = await medirCliente(falso, tel, 'respuesta').messages.create({ model: 'claude-sonnet-4-6', stream: true } as never) as unknown as AsyncIterable<{ type: string }> & { controller: string }
  const vistos: string[] = []
  for await (const e of flujo) vistos.push(e.type)
  let fallo = false
  try { await medirCliente(falso, tel, 'respuesta').messages.create({ model: 'falla' } as never) } catch { fallo = true }
  tel.marcar('claude:first_text_received'); tel.fijarRuta('normativa'); tel.terminar()
  const filas = tel.filas()
  const turno = filas[0], cla = filas[1], res = filas[2], err = filas[3]
  const permitidas = new Set(['request_id', 'ejecucion', 'turno_id', 'docente_id', 'canal', 'ruta', 'secuencia', 'tipo', 'intento', 'modelo', 'estado', 'tokens_entrada', 'tokens_salida', 'tokens_cache_escritura', 'tokens_cache_lectura', 'busquedas', 'costo_estimado_usd', 'ms', 'ms_primer_token', 'etapas', 'intencion', 'origen_clasificacion'])
  verificar(vistos.join() === 'message_start,content_block_delta,message_delta,message_stop' && flujo.controller === 'ctl' && fallo
    && cla.tipo === 'clasificacion' && cla.tokens_entrada === 900 && cla.tokens_cache_lectura === 14000 && cla.estado === 'ok'
    && res.tipo === 'respuesta' && res.tokens_entrada === 5000 && res.tokens_salida === 350 && res.tokens_cache_escritura === 2000 && res.busquedas === 1 && res.estado === 'ok' && (res.ms_primer_token as number) > 0
    && err.estado === 'error' && err.intento === 2 && err.tokens_entrada === 0 && err.modelo === null && (cla.ms as number) === 200
    && turno.tipo === 'turno' && turno.secuencia === 0 && turno.ruta === 'normativa' && turno.tokens_entrada === 5900 && turno.costo_estimado_usd === Math.round(((cla.costo_estimado_usd as number) + (res.costo_estimado_usd as number)) * 1e6) / 1e6
    && new Set(filas.map((f) => `${f.request_id}|${f.ejecucion}|${f.secuencia}`)).size === filas.length
    && filas.every((f) => Object.keys(f).every((k) => permitidas.has(k))) && (turno.etapas as Record<string, number>)['intent:classification_finished'] === 0,
    'E0-2. Cliente medido transparente (mismo flujo y propiedades): clasificación, respuesta en streaming (tokens, caché, búsquedas, primer token) y fallo (estado error, intento 2); fila del turno con totales y etapas; claves únicas (idempotencia) y solo campos sin contenido')

  const ruta = readFileSync('app/api/chat/route.ts', 'utf-8')
  const mig = readFileSync('supabase/migrations/20261217000000_uso_ia_chat.sql', 'utf-8')
  verificar(/try \{ after\(\(\) => enviarTelemetria\(supabaseRAG, telemetriaUso\)\) \} catch/.test(ruta)
    && ['clasificacion', 'respuesta', 'continuacion', 'herramienta'].every((t) => ruta.includes(`medirCliente(client, telemetriaUso, '${t}')`))
    && !ruta.split('\n').some((l) => !/^\s*\/\//.test(l) && /\bclient\.messages\.create\(/.test(l)) && /\.\.\.parametrosGeneracion\(\)/.test(ruta) && !/claude-sonnet-\d/.test(ruta) && /model: modeloNivel0\(\)/.test(readFileSync('lib/clasificadorNivel0.ts', 'utf-8')) && MOTORES_IA.anterior.generacion.modelo === 'claude-sonnet-4-6' && MOTORES_IA.anterior.clasificacion.modelo === 'claude-sonnet-4-6'
    && /unique \(request_id, ejecucion, secuencia\)/.test(mig) && /enable row level security/.test(mig) && /revoke all on table public\.uso_ia_chat from public, anon, authenticated/.test(mig) && /limit 5000/.test(mig),
    'E0-3. Todas las llamadas del turno pasan por el cliente medido; la telemetría se guarda después de la respuesta (after) sin bloquear; modelo de Nivel 0 y de la respuesta desde la configuración central (Sonnet 4.6 en el motor anterior); tabla idempotente, solo service_role, retención acotada')

  console.log(`\n${total - fallos}/${total} verificaciones correctas`)
  if (fallos) process.exit(1)
})().catch((e) => { console.error(e); process.exit(1) })
