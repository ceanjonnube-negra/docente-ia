// Consultas canónicas sin Nivel 0 (total de alumnos, incidencias de un
// alumno identificado) y telemetría de la intención — sin red y sin IA.
// Detector puro (positivos y negativos naturales, contextuales y
// compuestos) y POST real de /api/chat con un fetch simulado que cuenta las
// llamadas de IA.
//   npx tsx scripts/verificar-consulta-canonica.ts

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

const D = '00000000-0000-4000-8000-0000000000d1'
const G = 'g-3a', C = 'ciclo-1'
const TABLAS: Record<string, Record<string, unknown>[]> = {
  docente_contexto_activo: [{ docente_id: D, grupo_id: G, ciclo_escolar_id: C }],
  grupos: [{ id: G, nombre_grupo: null, institucion_id: 'inst-1', docente_id: D, ciclo_escolar_id: C, creado_en: '2026-08-01T00:00:00Z', grado: '3', grupo: 'A', ciclos_escolares: { activo: true } }],
  inscripciones: [
    { id: 'i-dos', alumno_id: 'a-dos', grupo_id: G, ciclo_escolar_id: C, estatus: 'activo', fecha_inscripcion: '2026-08-20', fecha_baja: null, alumnos: { nombre: 'Alumna Dos', sexo: null } },
    { id: 'i-uno', alumno_id: 'a-uno', grupo_id: G, ciclo_escolar_id: C, estatus: 'activo', fecha_inscripcion: '2026-08-20', fecha_baja: null, alumnos: { nombre: 'Alumno Uno', sexo: 'M' } },
    { id: 'i-tres', alumno_id: 'a-tres', grupo_id: G, ciclo_escolar_id: C, estatus: 'activo', fecha_inscripcion: '2026-08-20', fecha_baja: null, alumnos: { nombre: 'Mateo Hernández Ruiz', sexo: 'H' } },
  ],
  incidencias: [{ id: 'inc-1', alumno_id: 'a-tres', fecha: '2026-12-10', tipo: 'Conducta', descripcion: 'x' }],
  asistencia_registro: [],
}

type Llamada = { url: string; metodo: string; cuerpo: string; autorizacion: string }
let llamadas: Llamada[] = []
const json = (cuerpo: unknown, status = 200) => new Response(JSON.stringify(cuerpo), { status, headers: { 'content-type': 'application/json' } })
const valorEn = (f: unknown, ruta: string) => ruta.split('.').reduce<unknown>((o, k) => (o as Record<string, unknown> | null)?.[k], f)
function filtrar(tabla: string, params: URLSearchParams) {
  let filas = TABLAS[tabla] ?? []
  for (const [col, cond] of params) {
    if (['select', 'order', 'limit', 'offset'].includes(col) || col.endsWith('.order')) continue
    if (cond.startsWith('eq.')) filas = filas.filter((f) => String(valorEn(f, col)) === cond.slice(3))
    else if (cond.startsWith('in.(')) { const vs = cond.slice(4, -1).split(',').map((v) => v.replace(/^"|"$/g, '')); filas = filas.filter((f) => vs.includes(String(valorEn(f, col)))) }
  }
  return filas
}
const N0 = { intencion_principal: 'conversacion_general', nivel_ejecucion: 3, requiere_ia: true, requiere_contexto_memoria: false }
const SSE = (texto: string) => {
  const ev = (tipo: string, datos: unknown) => `event: ${tipo}\ndata: ${JSON.stringify(datos)}\n\n`
  return [
    ev('message_start', { type: 'message_start', message: { id: 'm', type: 'message', role: 'assistant', model: 'claude-prueba', content: [], stop_reason: null, stop_sequence: null, usage: { input_tokens: 10, output_tokens: 1 } } }),
    ev('content_block_start', { type: 'content_block_start', index: 0, content_block: { type: 'text', text: '' } }),
    ev('content_block_delta', { type: 'content_block_delta', index: 0, delta: { type: 'text_delta', text: texto } }),
    ev('content_block_stop', { type: 'content_block_stop', index: 0 }),
    ev('message_delta', { type: 'message_delta', delta: { stop_reason: 'end_turn', stop_sequence: null }, usage: { output_tokens: 5 } }),
    ev('message_stop', { type: 'message_stop' }),
  ].join('')
}
globalThis.fetch = (async (entrada: RequestInfo | URL, init?: RequestInit) => {
  const url = typeof entrada === 'string' ? entrada : entrada instanceof URL ? entrada.href : entrada.url
  const metodo = (init?.method ?? (entrada instanceof Request ? entrada.method : 'GET')).toUpperCase()
  const cuerpo = typeof init?.body === 'string' ? init.body : ''
  llamadas.push({ url, metodo, cuerpo, autorizacion: new Headers(init?.headers).get('authorization') ?? '' })
  if (url.includes('/auth/v1/user')) return json({ id: D, aud: 'authenticated', role: 'authenticated', email: 'd@prueba.mx', app_metadata: {}, user_metadata: {}, created_at: '2026-01-01T00:00:00Z' })
  if (url.includes('api.anthropic.com')) {
    const p = JSON.parse(cuerpo || '{}') as { stream?: boolean; system?: unknown }
    if (JSON.stringify(p.system ?? '').includes('Clasificador de Nivel 0')) return json({ id: 'n0', type: 'message', role: 'assistant', model: 'claude-prueba', content: [{ type: 'text', text: JSON.stringify(N0) }], stop_reason: 'end_turn', stop_sequence: null, usage: { input_tokens: 10, output_tokens: 10 } })
    if (p.stream) return new Response(SSE('Respuesta conversacional.'), { status: 200, headers: { 'content-type': 'text/event-stream' } })
    return json({ id: 'x', type: 'message', role: 'assistant', model: 'claude-prueba', content: [{ type: 'text', text: 'Respuesta.' }], stop_reason: 'end_turn', stop_sequence: null, usage: { input_tokens: 10, output_tokens: 5 } })
  }
  if (url.includes('api.openai.com')) return json({ error: 'sin red' }, 400)
  if (url.includes('/rest/v1/rpc/')) return json(null)
  if (url.includes('/rest/v1/')) {
    if (metodo !== 'GET' && metodo !== 'HEAD') return json([], 201)
    const u = new URL(url)
    const filas = filtrar(u.pathname.split('/rest/v1/')[1], u.searchParams)
    const accept = new Headers(init?.headers).get('accept') ?? ''
    if (accept.includes('vnd.pgrst.object')) return filas.length ? json(filas[0]) : json({ code: 'PGRST116', message: 'sin filas' }, 406)
    return new Response(JSON.stringify(filas), { status: 200, headers: { 'content-type': 'application/json', 'content-range': `0-${Math.max(filas.length - 1, 0)}/${filas.length}` } })
  }
  return json({}, 404)
}) as typeof fetch

;(async () => {
  const { detectarConsultaCanonica } = await import('../lib/chat/consultaCanonica')
  const { clasificacionConsultaCanonica } = await import('../lib/clasificadorNivel0')
  const { TelemetriaTurno, INTENCIONES_TELEMETRIA } = await import('../lib/asistente/telemetriaUso')
  const chat = await import('../app/api/chat/route')

  // ---------- 1. Detector puro ----------
  const alumnos = [
    { alumno_id: 'a-uno', nombre_completo: 'Alumno Uno', sexo: 'M', posicion_lista: 1 },
    { alumno_id: 'a-dos', nombre_completo: 'Alumna Dos', sexo: null, posicion_lista: 2 },
    { alumno_id: 'a-tres', nombre_completo: 'Mateo Hernández Ruiz', sexo: 'H', posicion_lista: 3 },
    { alumno_id: 'a-s1', nombre_completo: 'Sofía Ramírez López', sexo: 'M', posicion_lista: 4 },
    { alumno_id: 'a-s2', nombre_completo: 'Sofía Ramírez Torres', sexo: 'M', posicion_lista: 5 },
  ]
  // Nombres reales de E2E (con prefijo) y partículas.
  const alumnosE2E = [
    { alumno_id: 'e-uno', nombre_completo: 'E2E colibrí-turquesa Alumno Uno', sexo: 'M', posicion_lista: 1 },
    { alumno_id: 'e-dos', nombre_completo: 'E2E colibrí-turquesa Alumna Dos', sexo: null, posicion_lista: 2 },
    { alumno_id: 'e-luz', nombre_completo: 'María de la Luz Pérez', sexo: 'M', posicion_lista: 3 },
  ]
  const base = { alumnos, grupoActivo: true, hayAdjuntos: false, hayDocumentoActivo: false, esEdicion: false, ultimoMensajeAsistente: null as string | null }
  const det = (m: string, extra: Partial<typeof base> = {}) => detectarConsultaCanonica(m, { ...base, ...extra } as never)
  const totales = ['¿Cuántos alumnos tengo en mi grupo?', 'cuantos alumnos tengo', '¿Cuántos estudiantes hay en mi salón?', '¿Cuántos alumnos son en total?', '¿De cuántos alumnos es mi grupo?', 'CUÁNTOS ALUMNOS TIENE MI GRUPO', '¿Cuántos alumnos hay en la lista?']
  verificar(totales.every((m) => det(m)?.tipo === 'total_alumnos'), `1a. Total de alumnos: ${totales.length} formas naturales reconocidas`)
  const inc = ['¿Cuántas incidencias tiene Mateo?', '¿Cuántas incidencias tiene registradas Mateo Hernández Ruiz?', 'cuantos reportes lleva mateo hernandez', '¿Alumno Uno tiene incidencias?', '¿Mateo tiene reportes registrados?']
  verificar(inc.every((m) => { const r = det(m); return r?.tipo === 'incidencias_alumno' && (r.alumnoId === 'a-tres' || (m.includes('Uno') && r.alumnoId === 'a-uno')) }), `1b. Incidencias de un alumno identificado: ${inc.length} formas, alumno resuelto sin ambigüedad`)
  const detE2E = (m: string) => detectarConsultaCanonica(m, { ...base, alumnos: alumnosE2E } as never)
  const parciales: [string, string][] = [['¿Cuántas incidencias tiene Alumno Uno?', 'e-uno'], ['¿Cuántas incidencias tiene Uno?', 'e-uno'], ['¿Alumna Dos tiene incidencias?', 'e-dos'], ['¿Cuántas incidencias tiene Luz Pérez?', 'e-luz'], ['¿Cuántas incidencias tiene María de la Luz?', 'e-luz']]
  const ambiguosE2E = ['¿Cuántas incidencias tiene E2E?', '¿Cuántas incidencias tiene colibrí-turquesa?', '¿Cuántas incidencias tiene de la Luz?', '¿Cuántas incidencias tiene Uno Alumno?', '¿Cuántas incidencias tiene Alumn?']
  verificar(parciales.every(([m, id]) => { const r = detE2E(m); return r?.tipo === 'incidencias_alumno' && r.alumnoId === id }) && ambiguosE2E.every((m) => detE2E(m) === null),
    '1b2. Nombre parcial por secuencia completa y contigua de palabras (nombres reales con prefijo): identificado si es único; si se repite, va en otro orden, es incompleto o empieza/termina en partícula, a Nivel 0')
  const negativos: [string, string][] = [
    ['¿Cuántos alumnos faltaron hoy?', 'asistencia'], ['¿Cuántas alumnas tengo?', 'subconjunto'], ['¿Cuántos niños tengo?', 'ambiguo'], ['¿Cuántos alumnos tengo en 4° B?', 'otro grupo'],
    ['¿Cuántos alumnos tenía el ciclo pasado?', 'periodo'], ['¿Cuántos alumnos tengo y cuántas niñas?', 'compuesta'], ['¿Cuántos alumnos tengo? Y hazme la lista', 'dos oraciones'],
    ['¿Cuántos alumnos tengo, y cuántos faltaron?', 'compuesta con coma'], ['Y ¿cuántos alumnos tengo?', 'contextual'], ['¿Cuántos alumnos tiene la maestra Ana?', 'otro docente'],
    ['¿Cuántos alumnos requieren apoyo?', 'otra intención'], ['Dime cuántos alumnos tengo para hacer los equipos', 'compuesta'], ['¿Cuántos alumnos tengo con faltas este mes?', 'periodo'],
    ['¿Cuántas incidencias tiene Sofía?', 'ambiguo'], ['¿Cuántas incidencias tiene Sofía Ramírez?', 'ambiguo'], ['¿Cuántas incidencias tiene él?', 'pronombre'], ['¿Y cuántas incidencias tiene Mateo?', 'contextual'],
    ['¿Cuántas incidencias tiene Mateo este mes?', 'periodo'], ['¿Cuántas incidencias tiene Mateo y Alumno Uno?', 'compuesta'], ['¿Cuántas incidencias tiene Pedro?', 'no existe'],
    ['¿Cuántas incidencias tiene ese alumno?', 'referencia'], ['Regístrale una incidencia a Mateo', 'escritura'], ['¿Qué incidencias tiene Mateo?', 'detalle, no cifra'],
    ['¿Cuántas incidencias tiene Mateo? Hazle un citatorio', 'compuesta'], ['¿Mi grupo tiene incidencias?', 'grupo'], ['¿Cuántas incidencias tiene Ramírez?', 'apellido ambiguo'],
    ['¿cuántas incidencias tiene mateo, y cuántas faltas?', 'compuesta'], ['¿Cuántos alumnos tengo?\nY dame sus nombres', 'varias líneas'], ['¿Cuántas faltas tiene Mateo?', 'asistencia'],
  ]
  const falsos = negativos.filter(([m]) => det(m) !== null)
  verificar(!falsos.length, `1c. ${negativos.length} negativos (asistencia, subconjuntos, otro grupo, periodos, compuestas, contextuales, pronombres, ambiguos, escrituras): ninguno interceptado${falsos.length ? ` — FALSOS: ${falsos.map(([m]) => m).join(' | ')}` : ''}`)
  verificar([{ hayAdjuntos: true }, { hayDocumentoActivo: true }, { esEdicion: true }, { grupoActivo: false }, { ultimoMensajeAsistente: '¿A cuál Sofía te refieres?' }].every((x) => det('¿Cuántos alumnos tengo?', x as never) === null)
    && det('¿Cuántos alumnos tengo?', { ultimoMensajeAsistente: 'Listo, registré la falta.' })?.tipo === 'total_alumnos',
    '1d. Con adjunto, documento activo, edición, sin grupo o con una pregunta pendiente del asistente: siempre a Nivel 0')
  const ct = clasificacionConsultaCanonica({ tipo: 'total_alumnos' })
  const ci = clasificacionConsultaCanonica({ tipo: 'incidencias_alumno', alumnoId: 'a-tres', nombre: 'Mateo Hernández Ruiz' })
  verificar(ct.intencion_principal === 'consultar_asistencia_grupo' && ct.nivel_detalle_asistencia_grupo === 'cantidad' && ct.categoria_asistencia_grupo === 'total' && ct.proposito_respuesta === 'dato' && !ct.requiere_ia && !ct.fallo_tecnico
    && ci.intencion_principal === 'consultar_incidencias_alumno' && ci.entidades_resueltas.alumno_id === 'a-tres' && !ci.entidades_resueltas.alumno_ambiguo && ci.nivel_confianza === 1,
    '1e. Clasificación sintética: herramientas existentes (asistencia del grupo → total; incidencias del alumno), propósito «dato», sin fallo técnico')

  // ---------- 2. Ruta real ----------
  const enviar = async (mensaje: string, extra: Record<string, unknown> = {}) => {
    llamadas = []
    const r = await chat.POST(new Request('http://localhost/api/chat', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ mensaje, historial: [], accessToken: 'valido', userId: D, ...extra }) }) as never)
    const texto = await r.text()
    const ia = llamadas.filter((l) => l.url.includes('api.anthropic.com'))
    const rest = llamadas.filter((l) => l.url.includes('/rest/v1/') && !l.url.includes('/rpc/'))
    return { status: r.status, texto, ia: ia.length, nivel0: ia.filter((l) => l.cuerpo.includes('Clasificador de Nivel 0')).length, rest }
  }
  const t = await enviar('¿Cuántos alumnos tengo en mi grupo?')
  verificar(t.status === 200 && t.ia === 0 && t.texto.includes('El grupo tiene 3 alumnos en total.'),
    `2a. «¿Cuántos alumnos tengo en mi grupo?»: 0 llamadas de IA; respuesta con el total real del grupo activo (IA ${t.ia})`)
  verificar(t.rest.some((l) => l.url.includes('/rest/v1/inscripciones') && l.url.includes(`grupo_id=eq.${G}`)) && t.rest.filter((l) => l.url.includes('/rest/v1/inscripciones')).every((l) => l.autorizacion === 'Bearer valido'),
    '2b. Datos leídos del grupo activo con el token del docente (RLS), nunca con la clave de servicio')
  const i = await enviar('¿Cuántas incidencias tiene Mateo?')
  verificar(i.ia === 0 && i.texto.includes('Mateo Hernández Ruiz tiene 1 incidencia(s) registrada(s); la más reciente es del 2026-12-10 (Conducta).') && i.rest.some((l) => l.url.includes('/rest/v1/incidencias') && l.url.includes('alumno_id=eq.a-tres') && l.autorizacion === 'Bearer valido'),
    `2c. Incidencias de un alumno identificado: 0 llamadas de IA, herramienta de siempre con la sesión del docente (IA ${i.ia})`)
  const n = await enviar('¿Cuántas incidencias tiene Sofía?')
  const h = await enviar('¿Cuántos alumnos tengo?', { historial: [{ role: 'user', content: 'Registra una falta' }, { role: 'assistant', content: '¿A qué alumno le registro la falta?' }] })
  const img = await enviar('¿Cuántos alumnos tengo?', { imagenBase64: 'iVBORw0KGgo=', imagenTipo: 'image/png' })
  verificar(n.nivel0 === 1 && h.nivel0 === 1 && img.nivel0 === 1, `2d. Sin alumno inequívoco, con una pregunta pendiente o con imagen: pasa por Nivel 0 como siempre (${n.nivel0}/${h.nivel0}/${img.nivel0})`)

  // ---------- 3. Telemetría ----------
  const tel = new TelemetriaTurno({ requestId: 'r', ejecucion: 'e', turnoId: null, docenteId: D, canal: 'texto' }, 0, () => 0)
  tel.fijarClasificacion('texto libre con nombre de alumno', 'modelo')
  const sinClasificar = tel.filas()[0]
  tel.fijarClasificacion('consultar_incidencias_alumno', 'determinista')
  const filas = tel.filas()
  const mig = readFileSync('supabase/migrations/20261218000000_uso_ia_chat_intencion.sql', 'utf-8')
  const enMigracion = [...mig.slice(mig.indexOf('intencion in ('), mig.indexOf('add column origen_clasificacion')).matchAll(/'([a-z_]+)'/g)].map((m) => m[1])
  const ruta = readFileSync('app/api/chat/route.ts', 'utf-8')
  verificar(sinClasificar.intencion === null && filas[0].intencion === 'consultar_incidencias_alumno' && filas[0].origen_clasificacion === 'determinista'
    && JSON.stringify(enMigracion) === JSON.stringify([...INTENCIONES_TELEMETRIA]) && /origen_clasificacion in \('modelo', 'determinista', 'fallback'\)/.test(mig) && /tipo = 'turno' and intencion is not null/.test(mig)
    && /clasificacion\.fallo_tecnico \? 'fallback' : ajustePorNivel0 \? 'modelo' : ajusteDelTurno \|\| ordenAprobarPlaneacion \|\| consultaPlaneacion \|\| preguntaContenido \|\| identidadContinuacion \|\| consultaCanonica \? 'determinista' : 'modelo'/.test(ruta),
    '3a. Intención de catálogo cerrado (texto libre rechazado), idéntico en código y migración; solo en la fila del turno; origen modelo / determinista / fallback')

  // Persistencia de un turno determinista (sin llamadas de IA).
  const { enviarTelemetria } = await import('../lib/asistente/telemetriaUso')
  const guardadas: Record<string, unknown>[][] = []
  const sbFalso = { from: () => ({ upsert: async (f: Record<string, unknown>[]) => { guardadas.push(f); return { error: null } } }), rpc: async () => ({ error: null }) }
  const det0 = new TelemetriaTurno({ requestId: 'r0', ejecucion: 'e', turnoId: null, docenteId: D, canal: 'texto' }, 0, () => 5)
  det0.fijarClasificacion('consultar_asistencia_grupo', 'determinista')
  await enviarTelemetria(sbFalso as never, det0, () => 1)
  const descarte = new TelemetriaTurno({ requestId: 'r1', ejecucion: 'e', turnoId: null, docenteId: D, canal: 'texto' }, 0, () => 5)
  await enviarTelemetria(sbFalso as never, descarte, () => 1)
  verificar(guardadas.length === 1 && guardadas[0].length === 1 && guardadas[0][0].origen_clasificacion === 'determinista' && guardadas[0][0].costo_estimado_usd === 0 && (guardadas[0][0].etapas as { llamadas: number }).llamadas === 0,
    '3b. Un turno determinista sin llamadas de IA se guarda (costo 0, 0 llamadas); un descarte temprano sin clasificación no')

  console.log(`\n${total - fallos}/${total} verificaciones correctas`)
  if (fallos) process.exit(1)
})().catch((e) => { console.error(e); process.exit(1) })
