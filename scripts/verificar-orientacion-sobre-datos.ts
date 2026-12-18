// Orientación pedagógica sobre datos confirmados — sin red y sin IA real.
// Dos dimensiones separadas: intencion_principal decide QUÉ datos consulta
// la herramienta del módulo; proposito_respuesta decide si esos datos se
// devuelven tal cual ('dato', short-circuit de siempre) o entran como
// fuente factual a la MISMA llamada conversacional ('orientacion',
// 'actividad', 'prioridad'). Llama al POST real de /api/chat con un fetch
// simulado (Supabase Auth, PostgREST con filtros reales y Anthropic) que
// cuenta las llamadas de IA y las consultas de cada herramienta.
//   npx tsx scripts/verificar-orientacion-sobre-datos.ts

import { readFileSync } from 'node:fs'

process.env.NEXT_PUBLIC_SUPABASE_URL = 'https://prueba.supabase.co'
process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY = 'anon-prueba'
process.env.SUPABASE_SERVICE_ROLE_KEY = 'servicio-prueba'
process.env.ANTHROPIC_API_KEY = 'prueba-sin-red'
process.env.OPENAI_API_KEY = 'prueba-sin-red'

let fallos = 0
let total = 0
function verificar(ok: boolean, nombre: string) {
  total++
  if (!ok) fallos++
  console.log(`${ok ? '✓' : '✗'} ${nombre}`)
}

// ---------- Datos del grupo simulado ----------
const D = '00000000-0000-4000-8000-0000000000d1'
const G = 'g-3a', C = 'ciclo-1'
const PROY = { nombre: '¡A contar historias! Elaboración de cuentos propios', docente_id: D, grupo_id: G, ciclo_escolar_id: C, periodo_evaluacion_id: null, campos_formativos: ['Lenguajes'], fecha_inicio: '2026-10-05', fecha_fin: '2026-10-09', origen_resultados: 'fotografia', confirmado_en: '2026-10-10T10:00:00Z' }
const res = (ins: string, alu: string, n: number, texto: string, nivel: string) => ({ proyecto_id: 'pA', alumno_id: alu, inscripcion_id: ins, indicador_numero: n, indicador_especifico: texto, aspecto_general: 'logro_aprendizaje', nivel, confianza: 1, corregido_manualmente: false, observacion: null, proyectos_seguimiento: PROY })
const TABLAS: Record<string, Record<string, unknown>[]> = {
  docente_contexto_activo: [{ docente_id: D, grupo_id: G, ciclo_escolar_id: C }],
  grupos: [{ id: G, nombre_grupo: null, institucion_id: 'inst-1', docente_id: D, ciclo_escolar_id: C, creado_en: '2026-08-01T00:00:00Z', grado: '3', grupo: 'A', ciclos_escolares: { activo: true } }],
  inscripciones: [
    { id: 'i-dos', alumno_id: 'a-dos', grupo_id: G, ciclo_escolar_id: C, estatus: 'activo', fecha_inscripcion: '2026-08-20', fecha_baja: null, alumnos: { nombre: 'Alumna Dos', sexo: 'M' } },
    { id: 'i-uno', alumno_id: 'a-uno', grupo_id: G, ciclo_escolar_id: C, estatus: 'activo', fecha_inscripcion: '2026-08-20', fecha_baja: null, alumnos: { nombre: 'Alumno Uno', sexo: 'H' } },
  ],
  seguimiento_resultados: [
    res('i-dos', 'a-dos', 5, 'Presenta oralmente su cuento ante el grupo', 'requiere_apoyo'),
    res('i-dos', 'a-dos', 1, 'Identifica personajes del cuento', 'logrado'),
    res('i-uno', 'a-uno', 4, 'Escribe y corrige su cuento con conectores y puntuación', 'requiere_apoyo'),
    res('i-uno', 'a-uno', 1, 'Identifica personajes del cuento', 'destacado'),
  ],
  periodos_evaluacion: [],
  necesidades_apoyo: [],
}
const RPC: Record<string, unknown> = { consultar_asistencia_alumno: { faltas: 4, retardos: 1, justificadas: 0, dias_registrados: 60 } }

// ---------- fetch simulado ----------
type Llamada = { url: string; metodo: string; cuerpo: string }
let llamadas: Llamada[] = []
let clasificacionSimulada: Record<string, unknown> = {}
const json = (cuerpo: unknown, status = 200) => new Response(JSON.stringify(cuerpo), { status, headers: { 'content-type': 'application/json' } })
const valorEn = (f: unknown, ruta: string) => ruta.split('.').reduce<unknown>((o, k) => (o as Record<string, unknown> | null)?.[k], f)
function filtrar(tabla: string, params: URLSearchParams) {
  let filas = TABLAS[tabla] ?? []
  for (const [col, cond] of params) {
    if (['select', 'order', 'limit', 'offset'].includes(col) || col.endsWith('.order')) continue
    if (cond.startsWith('eq.')) filas = filas.filter((f) => String(valorEn(f, col)) === cond.slice(3))
    else if (cond.startsWith('in.(')) { const vs = cond.slice(4, -1).split(',').map((v) => v.replace(/^"|"$/g, '')); filas = filas.filter((f) => vs.includes(String(valorEn(f, col)))) }
    else if (cond === 'not.is.null') filas = filas.filter((f) => valorEn(f, col) != null)
    else if (cond === 'is.null') filas = filas.filter((f) => valorEn(f, col) == null)
  }
  return filas
}
const SSE = (texto: string) => {
  const ev = (tipo: string, datos: unknown) => `event: ${tipo}\ndata: ${JSON.stringify(datos)}\n\n`
  return [
    ev('message_start', { type: 'message_start', message: { id: 'msg_conv', type: 'message', role: 'assistant', model: 'claude-prueba', content: [], stop_reason: null, stop_sequence: null, usage: { input_tokens: 10, output_tokens: 0 } } }),
    ev('content_block_start', { type: 'content_block_start', index: 0, content_block: { type: 'text', text: '' } }),
    ev('content_block_delta', { type: 'content_block_delta', index: 0, delta: { type: 'text_delta', text: texto } }),
    ev('content_block_stop', { type: 'content_block_stop', index: 0 }),
    ev('message_delta', { type: 'message_delta', delta: { stop_reason: 'end_turn', stop_sequence: null }, usage: { output_tokens: 20 } }),
    ev('message_stop', { type: 'message_stop' }),
  ].join('')
}
const RESPUESTA_CONVERSACIONAL = 'Te sugiero un taller breve de cuentos en pareja.'

globalThis.fetch = (async (entrada: RequestInfo | URL, init?: RequestInit) => {
  const url = typeof entrada === 'string' ? entrada : entrada instanceof URL ? entrada.href : entrada.url
  const metodo = (init?.method ?? (entrada instanceof Request ? entrada.method : 'GET')).toUpperCase()
  const cuerpo = typeof init?.body === 'string' ? init.body : ''
  llamadas.push({ url, metodo, cuerpo })
  if (url.includes('/auth/v1/user')) return json({ id: D, aud: 'authenticated', role: 'authenticated', email: 'd@prueba.mx', app_metadata: {}, user_metadata: {}, created_at: '2026-01-01T00:00:00Z' })
  if (url.includes('api.anthropic.com')) {
    const peticion = JSON.parse(cuerpo || '{}') as { stream?: boolean; system?: unknown }
    if (JSON.stringify(peticion.system ?? '').includes('Clasificador de Nivel 0')) {
      return json({ id: 'msg_n0', type: 'message', role: 'assistant', model: 'claude-prueba', content: [{ type: 'text', text: JSON.stringify(clasificacionSimulada) }], stop_reason: 'end_turn', stop_sequence: null, usage: { input_tokens: 10, output_tokens: 10 } })
    }
    if (peticion.stream) return new Response(SSE(RESPUESTA_CONVERSACIONAL), { status: 200, headers: { 'content-type': 'text/event-stream' } })
    return json({ id: 'msg_x', type: 'message', role: 'assistant', model: 'claude-prueba', content: [{ type: 'text', text: RESPUESTA_CONVERSACIONAL }], stop_reason: 'end_turn', stop_sequence: null, usage: { input_tokens: 10, output_tokens: 10 } })
  }
  if (url.includes('api.openai.com')) return json({ error: 'sin red' }, 400)
  if (url.includes('/rest/v1/rpc/')) {
    const nombre = url.split('/rpc/')[1].split('?')[0]
    return nombre in RPC ? json(RPC[nombre]) : json(null)
  }
  if (url.includes('/rest/v1/')) {
    if (metodo !== 'GET' && metodo !== 'HEAD') return json([], 201)
    const u = new URL(url)
    const tabla = u.pathname.split('/rest/v1/')[1]
    const filas = filtrar(tabla, u.searchParams)
    const accept = new Headers(init?.headers).get('accept') ?? ''
    if (accept.includes('vnd.pgrst.object')) return filas.length ? json(filas[0]) : json({ code: 'PGRST116', message: 'sin filas' }, 406)
    return json(filas)
  }
  return json({}, 404)
}) as typeof fetch

const anthropic = () => llamadas.filter((l) => l.url.includes('api.anthropic.com'))
const conversacionales = () => anthropic().filter((l) => !l.cuerpo.includes('Clasificador de Nivel 0'))
const openai = () => llamadas.filter((l) => l.url.includes('api.openai.com')).length
const consultasDe = (tabla: string) => llamadas.filter((l) => l.url.includes(`/rest/v1/${tabla}`)).length

;(async () => {
  const nivel0 = await import('../lib/clasificadorNivel0')
  const orientacion = await import('../lib/asistente/orientacionDatos')
  const chat = await import('../app/api/chat/route')

  // ---------- 1. Contrato de Nivel0 ----------
  const n = nivel0.normalizarClasificacion
  verificar(n({ intencion_principal: 'consultar_resultados_grupo' }).proposito_respuesta === 'dato'
    && n({ proposito_respuesta: 'cualquier cosa' as never }).proposito_respuesta === 'dato'
    && n({ proposito_respuesta: null as never }).proposito_respuesta === 'dato'
    && n({ proposito_respuesta: 'prioridad' }).proposito_respuesta === 'prioridad',
  '1a. proposito_respuesta ausente, null o inválido → "dato" (fail-closed); un valor válido se conserva')
  const fuente = readFileSync('lib/clasificadorNivel0.ts', 'utf-8')
  const regla22 = fuente.slice(fuente.indexOf('22. PROPÓSITO DE LA RESPUESTA'), fuente.indexOf('23. REFERENCIA AL TURNO ANTERIOR'))
  const ejemplos = (clave: string) => regla22.slice(regla22.indexOf(`- "${clave}"`)).split('\n')[0]
  verificar(['¿Cómo va mi grupo?', '¿Cuántas faltas tiene Axel?', '¿Qué actividad aparece registrada?'].every((f) => ejemplos('dato').includes(f))
    && ['¿Qué me recomiendas trabajar con mi grupo?', '¿Cómo puedo apoyar a Ana?', 'Juan tiene 4 faltas, ¿qué me recomiendas hacer?'].every((f) => ejemplos('orientacion').includes(f))
    && ejemplos('actividad').includes('Con esos resultados, dame una actividad') && ejemplos('prioridad').includes('¿Qué debería reforzar primero?'),
  '1b. Regla 22: cada frase de prueba está en su propósito; «¿Qué actividad aparece registrada?» es dato (consultar ≠ pedir)')
  verificar(regla22.includes('INDEPENDIENTE de intencion_principal') && regla22.includes('Por omisión y ante cualquier duda: "dato"')
    && regla22.includes('no lo convierte en consultar_calendario') && regla22.includes('faltas o asistencia de un alumno → "consultar_asistencia"'),
  '1c. Propósito independiente de la intención; la intención sigue eligiendo la fuente; «para mañana» no desvía a calendario')
  const regla23 = fuente.slice(fuente.indexOf('23. REFERENCIA AL TURNO ANTERIOR'))
  verificar(regla23.includes('"con esos resultados"') && regla23.includes('usa la MISMA intención de consulta de ese turno') && regla23.includes('NO heredes nada') && regla23.includes('Nunca inventes un alumno ni una fuente')
    && fuente.includes('heredar la fuente de datos de una referencia explícita al turno anterior (regla 23)'),
  '1d. Regla 23: hereda solo la fuente ante una referencia explícita; sin referente claro no hereda; los últimos turnos la permiten')

  // ---------- 2. Prompt de orientación ----------
  const ins = orientacion.instruccionesOrientacion('orientacion')
  verificar(orientacion.bloqueDatosConfirmados('X').startsWith('DATOS CONFIRMADOS DE LA APLICACIÓN') && orientacion.bloqueDatosConfirmados('X').includes('son la fuente factual: no los modifiques ni les agregues hechos'),
    '2a. El bloque se identifica como DATOS CONFIRMADOS y fuente factual')
  verificar(ins.includes('salen SOLO de ese bloque') && ins.includes('No agregues hechos que no estén ahí') && ins.includes('sí razona pedagógicamente') && ins.includes('nunca como si fuera un registro existente') && ins.includes('no hacen falta encabezados'),
    '2b. Instrucciones: hechos solo del bloque, orientación permitida como propuesta, sin tono mecánico')
  verificar(orientacion.instruccionesOrientacion('actividad').includes('no vuelvas a pedir información que ya está en los datos') && orientacion.instruccionesOrientacion('prioridad').includes('Nunca inventes urgencia, gravedad, impacto, dificultad ni diagnósticos'),
    '2c. Actividad sin volver a pedir datos; prioridad sin inventar urgencia ni gravedad')

  // ---------- 3. Ruta real: dato vs. orientación ----------
  const enviar = async (mensaje: string, clasificacion: Record<string, unknown>, extra: Record<string, unknown> = {}) => {
    llamadas = []
    clasificacionSimulada = clasificacion
    const r = await chat.POST(new Request('http://localhost/api/chat', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ mensaje, historial: [], accessToken: 'valido', userId: D, ...extra }) }) as never)
    const texto = await r.text()
    const conv = conversacionales()
    const sistema = conv.length ? JSON.stringify(JSON.parse(conv[0].cuerpo).system) : ''
    return { status: r.status, texto, ia: anthropic().length, conv: conv.length, sistema, openai: openai() }
  }
  const grupo = { intencion_principal: 'consultar_resultados_grupo', nivel_ejecucion: 1, requiere_ia: false, requiere_contexto_memoria: false }
  const asistencia = { intencion_principal: 'consultar_asistencia', nivel_ejecucion: 1, requiere_ia: false, requiere_contexto_memoria: false, entidades_resueltas: { alumno_id: 'a-uno', alumno_nombre_detectado: 'Alumno Uno' } }

  const d1 = await enviar('¿Cómo va mi grupo?', grupo)
  verificar(d1.texto.includes('Resultados confirmados de 3° A') && d1.ia === 1 && d1.conv === 0 && consultasDe('seguimiento_resultados') === 1,
    `3a. «¿Cómo va mi grupo?» (dato): short-circuit intacto — concentrado determinista, 1 llamada IA (Nivel0), 0 conversacional, herramienta 1 vez (IA ${d1.ia})`)
  const d2 = await enviar('¿Cuántas faltas tiene Alumno Uno?', asistencia)
  verificar(d2.texto.includes('Alumno Uno lleva 4 falta(s)') && d2.ia === 0 && d2.conv === 0, `3b. «¿Cuántas faltas tiene…?» (dato): respuesta directa sin IA (consulta canónica de asistencia, lib/chat/consultaCanonica.ts), 0 conversacional (IA ${d2.ia})`)

  const o1 = await enviar('¿Qué me recomiendas trabajar con mi grupo?', { ...grupo, proposito_respuesta: 'orientacion' })
  verificar(o1.conv === 1 && o1.ia === 2 && consultasDe('seguimiento_resultados') === 1 && o1.texto.includes(RESPUESTA_CONVERSACIONAL) && !o1.texto.includes('Resultados confirmados de 3° A —\n'),
    `3c. «¿Qué me recomiendas trabajar con mi grupo?»: sin short-circuit final, herramienta 1 vez, exactamente 1 llamada conversacional (IA total ${o1.ia}: Nivel0 + conversacional)`)
  verificar(o1.sistema.includes('DATOS CONFIRMADOS DE LA APLICACIÓN') && o1.sistema.includes('Presenta oralmente su cuento ante el grupo') && o1.sistema.includes('Escribe y corrige su cuento con conectores y puntuación') && o1.sistema.includes('ORIENTACIÓN SOBRE DATOS CONFIRMADOS') && o1.sistema.includes('pidió una recomendación'),
    '3d. La llamada conversacional recibe los datos confirmados completos (ambos indicadores en Requiere apoyo) y la regla de orientación')

  const o2 = await enviar('Alumno Uno tiene varias faltas, ¿qué me recomiendas hacer?', { ...asistencia, proposito_respuesta: 'orientacion' })
  verificar(o2.conv === 1 && o2.ia === 2 && llamadas.filter((l) => l.url.includes('/rpc/consultar_asistencia_alumno')).length === 1 && o2.sistema.includes('Alumno Uno lleva 4 falta(s), 1 retardo(s)') && !o2.texto.startsWith('Alumno Uno lleva 4 falta(s)'),
    '3e. «…varias faltas, ¿qué me recomiendas?»: la herramienta de asistencia consulta 1 vez y el dato real entra a la única llamada conversacional; no termina en «Alumno Uno lleva 4 faltas»')

  const resAlumno = { intencion_principal: 'consultar_resultados_alumno', nivel_ejecucion: 1, requiere_ia: false, requiere_contexto_memoria: false, entidades_resueltas: { alumno_id: 'a-dos', alumno_nombre_detectado: 'Alumna Dos' }, proposito_respuesta: 'orientacion' }
  const o3 = await enviar('¿Cómo puedo apoyar a Alumna Dos?', resAlumno)
  verificar(o3.conv === 1 && o3.sistema.includes('Presenta oralmente su cuento ante el grupo') && !o3.sistema.includes('NAVEGACION:'),
    '3f. «¿Cómo puedo apoyar a…?»: resultados del alumno como contexto, sin el marcador de navegación')

  const historial = [{ role: 'user', content: '¿Cómo va mi grupo?' }, { role: 'assistant', content: d1.texto }]
  const a1 = await enviar('Con esos resultados, dame una actividad para mañana.', { ...grupo, proposito_respuesta: 'actividad' }, { historial })
  verificar(a1.conv === 1 && a1.ia === 2 && a1.sistema.includes('DATOS CONFIRMADOS DE LA APLICACIÓN') && a1.sistema.includes('pidió una actividad') && consultasDe('seguimiento_resultados') === 1 && llamadas.filter((l) => l.url.includes('calendario')).length === 0,
    '3g. «Con esos resultados, dame una actividad para mañana»: fuente heredada (resultados), datos inyectados, 1 conversacional, sin desviarse a calendario')

  const p1 = await enviar('¿Qué debería reforzar primero?', { ...grupo, proposito_respuesta: 'prioridad' }, { historial })
  verificar(p1.conv === 1 && p1.sistema.includes('pidió qué atender primero'), '3h. «¿Qué debería reforzar primero?»: propósito prioridad con datos confirmados')

  const vozGrupo = await enviar('¿Qué me recomiendas trabajar con mi grupo?', { ...grupo, proposito_respuesta: 'orientacion' }, { channel: 'voice' })
  const vozDato = await enviar('¿Cómo va mi grupo?', grupo, { channel: 'voice' })
  verificar(vozGrupo.conv === 1 && vozGrupo.sistema.includes('Presenta oralmente su cuento ante el grupo') && vozDato.texto.includes('1 indicador') && !vozDato.texto.includes('Presenta oralmente'),
    '3i. Voz: el cerebro recibe el contenido COMPLETO (no la versión breve); la consulta pura por voz conserva su versión breve')

  const sinGrupo = TABLAS.docente_contexto_activo, gruposOrig = TABLAS.grupos
  TABLAS.docente_contexto_activo = []; TABLAS.grupos = []
  const f1 = await enviar('¿Qué me recomiendas trabajar con mi grupo?', { ...grupo, proposito_respuesta: 'orientacion' })
  TABLAS.docente_contexto_activo = sinGrupo; TABLAS.grupos = gruposOrig
  verificar(f1.conv === 0 && f1.ia === 1 && f1.texto.includes('No tengo un grupo activo'), '3j. Sin datos (herramienta no lista): aclaración determinista, sin orientar a ciegas (0 conversacional)')

  verificar([d1, d2, o1, o2, o3, a1, p1, vozGrupo, vozDato, f1].every((r) => r.openai === 0 && r.ia <= 2), '3k. Nunca una tercera llamada: máximo Nivel0 + 1 conversacional; 0 llamadas a OpenAI')

  // ---------- 4. Contradicción de consultar_apoyo ----------
  const { ejecutarHerramientaDeModulo } = await import('../lib/asistente/herramientasModulo')
  const sesion = { docente_id: D, institucion_id: null, ciclo_escolar_id: C, grupo_activo_id: G, fecha_actual: '2026-10-20', alumnos_del_grupo_activo: [] }
  const { createClient } = await import('@supabase/supabase-js')
  const sb = createClient('https://prueba.supabase.co', 'anon-prueba')
  const apoyo = await ejecutarHerramientaDeModulo(nivel0.normalizarClasificacion({ intencion_principal: 'consultar_apoyo', nivel_ejecucion: 4, requiere_ia: true, requiere_contexto_memoria: true }), { sb, sesion, userId: D, zonaHoraria: 'America/Hermosillo', canal: 'text' })
  verificar(!!apoyo && apoyo.includes('No hay necesidades de apoyo registradas en los expedientes de los alumnos (esto es aparte de los resultados de evaluación).') && apoyo.includes('Indicadores confirmados en Requiere apoyo en las hojas de evaluación (2):') && !apoyo.includes('No hay alumnos con necesidad de apoyo registrada todavía.'),
    '4. consultar_apoyo: sin necesidades en expedientes pero con indicadores en Requiere apoyo, aclara que son fuentes distintas')

  console.log(`\n${total - fallos}/${total} verificaciones correctas`)
  process.exit(fallos ? 1 : 0)
})()
