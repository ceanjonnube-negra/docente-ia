// Continuidad de datos confirmados entre turnos — sin red y sin IA real.
// Llama al POST real de /api/chat varias veces (fetch simulado: Supabase
// Auth, PostgREST con filtros reales y Anthropic) sobre una base mutable, y
// verifica que la procedencia (fuentesConfirmadas) viaja como metadata, que
// el turno siguiente reconstruye EXACTAMENTE la evidencia referida (no datos
// actuales distintos), que una consulta nueva sí lee datos actuales, que un
// referente manipulado no da acceso a nada, la regla de integridad, la
// persistencia en mensajes_chat.contenido, la reapertura, los turnos
// duraderos, el reintento y que el marcador nunca es visible.
//   npx tsx scripts/verificar-continuidad-datos.ts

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

// ---------- Base simulada (mutable entre turnos) ----------
const D = '00000000-0000-4000-8000-0000000000d1'
const G = 'g-3a', C = 'ciclo-1', G_OTRO = 'g-ajeno'
const proyecto = (id: string, grupo: string, confirmado: string) => ({ nombre: `Proyecto ${id}`, docente_id: D, grupo_id: grupo, ciclo_escolar_id: C, periodo_evaluacion_id: null, campos_formativos: ['Lenguajes'], fecha_inicio: '2026-10-05', fecha_fin: '2026-10-09', origen_resultados: 'fotografia', confirmado_en: confirmado, _id: id })
const PA = proyecto('pA', G, '2026-10-10T10:00:00+00:00')
const res = (p: ReturnType<typeof proyecto>, ins: string, alu: string, n: number, texto: string, nivel: string) => ({ proyecto_id: p._id, alumno_id: alu, inscripcion_id: ins, indicador_numero: n, indicador_especifico: texto, aspecto_general: 'logro_aprendizaje', nivel, confianza: 1, corregido_manualmente: false, observacion: null, proyectos_seguimiento: p })
const ORAL = 'Presenta oralmente su cuento ante el grupo'
const ESCRITURA = 'Escribe y corrige su cuento con conectores y puntuación'
const NUEVO = 'Resuelve problemas de reparto equitativo'
const SECRETO = 'Indicador SECRETO de otro grupo'
type Fila = Record<string, unknown>
let TABLAS: Record<string, Fila[]> = {}
const reiniciarBase = () => {
  TABLAS = {
    docente_contexto_activo: [{ docente_id: D, grupo_id: G, ciclo_escolar_id: C }],
    grupos: [{ id: G, nombre_grupo: null, institucion_id: 'inst-1', docente_id: D, ciclo_escolar_id: C, creado_en: '2026-08-01T00:00:00Z', grado: '3', grupo: 'A', ciclos_escolares: { activo: true } }],
    inscripciones: [
      { id: 'i-dos', alumno_id: 'a-dos', grupo_id: G, ciclo_escolar_id: C, estatus: 'activo', fecha_inscripcion: '2026-08-20', fecha_baja: null, alumnos: { nombre: 'Alumna Dos', sexo: 'M' } },
      { id: 'i-uno', alumno_id: 'a-uno', grupo_id: G, ciclo_escolar_id: C, estatus: 'activo', fecha_inscripcion: '2026-08-20', fecha_baja: null, alumnos: { nombre: 'Alumno Uno', sexo: 'H' } },
    ],
    seguimiento_resultados: [
      res(PA, 'i-dos', 'a-dos', 5, ORAL, 'requiere_apoyo'), res(PA, 'i-dos', 'a-dos', 1, 'Identifica personajes', 'logrado'),
      res(PA, 'i-uno', 'a-uno', 4, ESCRITURA, 'requiere_apoyo'), res(PA, 'i-uno', 'a-uno', 1, 'Identifica personajes', 'destacado'),
      res(proyecto('pX', G_OTRO, '2026-10-11T10:00:00+00:00'), 'i-x', 'a-x', 1, SECRETO, 'requiere_apoyo'),
    ],
    periodos_evaluacion: [],
    necesidades_apoyo: [{ id: 'n-1', alumno_id: 'a-uno', grupo_id: G, tipo: 'Lectura', descripcion: 'Apoyo en lectura', activa: true }, { id: 'n-ajena', alumno_id: 'a-x', grupo_id: G_OTRO, tipo: 'SECRETO', descripcion: 'ajena', activa: true }],
    incidencias: [{ id: 'inc-1', alumno_id: 'a-uno', grupo_id: G, docente_id: D, fecha: '2026-11-03', tipo: 'conducta', descripcion: 'Interrumpió la clase' }],
  }
}
reiniciarBase()

// ---------- fetch simulado ----------
type Llamada = { url: string; metodo: string; cuerpo: string }
let llamadas: Llamada[] = []
let clasificacion: Record<string, unknown> = {}
const json = (cuerpo: unknown, status = 200) => new Response(JSON.stringify(cuerpo), { status, headers: { 'content-type': 'application/json' } })
const valorEn = (f: unknown, ruta: string) => ruta.split('.').reduce<unknown>((o, k) => (o as Record<string, unknown> | null)?.[k], f)
function filtrar(tabla: string, params: URLSearchParams) {
  let filas = TABLAS[tabla] ?? []
  for (const [col, cond] of params) {
    if (['select', 'order', 'limit', 'offset', 'on_conflict', 'columns'].includes(col) || col.endsWith('.order')) continue
    if (cond.startsWith('eq.')) filas = filas.filter((f) => String(valorEn(f, col)) === cond.slice(3))
    else if (cond.startsWith('in.(')) { const vs = cond.slice(4, -1).split(',').map((v) => v.replace(/^"|"$/g, '')); filas = filas.filter((f) => vs.includes(String(valorEn(f, col)))) }
    else if (cond === 'not.is.null') filas = filas.filter((f) => valorEn(f, col) != null)
  }
  return filas
}
const SSE = (texto: string) => {
  const ev = (t: string, d: unknown) => `event: ${t}\ndata: ${JSON.stringify(d)}\n\n`
  return [ev('message_start', { type: 'message_start', message: { id: 'm', type: 'message', role: 'assistant', model: 'x', content: [], stop_reason: null, stop_sequence: null, usage: { input_tokens: 1, output_tokens: 0 } } }),
    ev('content_block_start', { type: 'content_block_start', index: 0, content_block: { type: 'text', text: '' } }),
    ev('content_block_delta', { type: 'content_block_delta', index: 0, delta: { type: 'text_delta', text: texto } }),
    ev('content_block_stop', { type: 'content_block_stop', index: 0 }),
    ev('message_delta', { type: 'message_delta', delta: { stop_reason: 'end_turn', stop_sequence: null }, usage: { output_tokens: 5 } }),
    ev('message_stop', { type: 'message_stop' })].join('')
}
const RESPUESTA = 'Te sugiero un taller breve de cuentos en pareja.'
globalThis.fetch = (async (entrada: RequestInfo | URL, init?: RequestInit) => {
  const url = typeof entrada === 'string' ? entrada : entrada instanceof URL ? entrada.href : entrada.url
  const metodo = (init?.method ?? 'GET').toUpperCase()
  const cuerpo = typeof init?.body === 'string' ? init.body : ''
  llamadas.push({ url, metodo, cuerpo })
  if (url.includes('/auth/v1/user')) return json({ id: D, aud: 'authenticated', role: 'authenticated', email: 'd@prueba.mx', app_metadata: {}, user_metadata: {}, created_at: '2026-01-01T00:00:00Z' })
  if (url.includes('api.anthropic.com')) {
    const p = JSON.parse(cuerpo || '{}') as { stream?: boolean; system?: unknown }
    if (JSON.stringify(p.system ?? '').includes('Clasificador de Nivel 0')) return json({ id: 'n0', type: 'message', role: 'assistant', model: 'x', content: [{ type: 'text', text: JSON.stringify(clasificacion) }], stop_reason: 'end_turn', stop_sequence: null, usage: { input_tokens: 1, output_tokens: 1 } })
    return p.stream ? new Response(SSE(RESPUESTA), { status: 200, headers: { 'content-type': 'text/event-stream' } }) : json({ id: 'x', type: 'message', role: 'assistant', model: 'x', content: [{ type: 'text', text: RESPUESTA }], stop_reason: 'end_turn', stop_sequence: null, usage: { input_tokens: 1, output_tokens: 1 } })
  }
  if (url.includes('api.openai.com')) return json({}, 400)
  if (url.includes('/rest/v1/rpc/')) return json(null)
  if (url.includes('/rest/v1/')) {
    const u = new URL(url)
    const tabla = u.pathname.split('/rest/v1/')[1]
    if (metodo !== 'GET' && metodo !== 'HEAD') return json(tabla === 'mensajes_chat' ? JSON.parse(cuerpo || '[]') : [], 201)
    const filas = filtrar(tabla, u.searchParams)
    const accept = new Headers(init?.headers).get('accept') ?? ''
    if (accept.includes('vnd.pgrst.object')) return filas.length ? json(filas[0]) : json({ code: 'PGRST116' }, 406)
    return json(filas)
  }
  return json({}, 404)
}) as typeof fetch

const almacen = new Map<string, string>()
;(globalThis as Record<string, unknown>).localStorage = { getItem: (k: string) => almacen.get(k) ?? null, setItem: (k: string, v: string) => { almacen.set(k, v) }, removeItem: (k: string) => { almacen.delete(k) }, clear: () => almacen.clear(), key: () => null, length: 0 }

;(async () => {
  const chat = await import('../app/api/chat/route')
  const { extraerFuentesConfirmadas, mensajeDeRespuesta, sinTextoFinalParcial, marcadorFuentesConfirmadas } = await import('../lib/asistente/textoFinalChat')
  const { leerFuenteConfirmada } = await import('../lib/asistente/fuentesConfirmadas')
  const persistencia = await import('../lib/asistente/persistencia')
  const { referenteDelHistorial } = await import('../lib/asistente/AsistenteService')
  type Fuente = NonNullable<ReturnType<typeof leerFuenteConfirmada>>

  const turno = async (mensaje: string, clasif: Record<string, unknown>, extra: Record<string, unknown> = {}) => {
    llamadas = []
    clasificacion = clasif
    const r = await chat.POST(new Request('http://localhost/api/chat', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ mensaje, historial: [], accessToken: 'valido', userId: D, ...extra }) }) as never)
    const crudo = await r.text()
    const { texto, fuentesConfirmadas } = extraerFuentesConfirmadas(crudo)
    const conv = llamadas.filter((l) => l.url.includes('api.anthropic.com') && !l.cuerpo.includes('Clasificador de Nivel 0'))
    const sistema = conv.length ? JSON.stringify(JSON.parse(conv[0].cuerpo).system) : ''
    const consultas = (tabla: string) => llamadas.filter((l) => l.url.includes(`/rest/v1/${tabla}`)).length
    return { crudo, texto, fuentes: fuentesConfirmadas ?? [], ia: llamadas.filter((l) => l.url.includes('api.anthropic.com')).length, conv: conv.length, sistema, consultas }
  }
  const GRUPO = { intencion_principal: 'consultar_resultados_grupo', nivel_ejecucion: 1, requiere_ia: false, requiere_contexto_memoria: false }
  const GENERAL = { intencion_principal: 'conversacion_general', nivel_ejecucion: 3, requiere_ia: true, requiere_contexto_memoria: false }
  const INVENTADO = /invent[eéa]|no tengo resultados de evaluaci[oó]n/i

  // 1. Turno 1: orientación con evaluación confirmada → procedencia.
  const t1 = await turno('¿Qué me recomiendas trabajar esta semana con mi grupo?', { ...GRUPO, proposito_respuesta: 'orientacion' })
  const f1 = t1.fuentes[0] as Fuente | undefined
  verificar(t1.conv === 1 && t1.ia === 2 && t1.sistema.includes(ORAL) && t1.sistema.includes(ESCRITURA) && !t1.sistema.includes(SECRETO),
    '1a. Turno 1: los dos indicadores confirmados entran a la única llamada conversacional (Nivel0 + 1); nada de otro grupo')
  verificar(!!f1 && f1.tipo === 'resultados_grupo' && f1.grupoId === G && f1.proyectos.length === 1 && f1.proyectos[0].id === 'pA' && f1.proyectos[0].confirmadoEn === PA.confirmado_en && !JSON.stringify(f1).includes(RESPUESTA) && !JSON.stringify(f1).includes(ORAL),
    `1b. Procedencia: solo referencias (proyecto pA + confirmado_en, grupo, ciclo) — ni hechos ni texto de Claude: ${JSON.stringify(f1)}`)
  verificar(!t1.texto.includes('[[') && t1.texto.trim() === RESPUESTA, '1c. El texto visible no contiene ningún marcador interno')

  // 2. Turno 2 (caso real): «¿Por qué no me lo dices? ¡Dímelo!» — Nivel0 sin marca de referencia.
  const t2 = await turno('¿Por qué no me lo dices? ¡Dímelo!', GENERAL, { fuentesReferidas: [f1] })
  verificar(t2.conv === 1 && t2.ia === 2 && t2.sistema.includes('DATOS CONFIRMADOS DE LA APLICACIÓN (recuperados') && t2.sistema.includes(ORAL) && t2.sistema.includes(ESCRITURA),
    '2a. «¿Por qué no me lo dices? ¡Dímelo!»: la evidencia del turno 1 se reconstruye server-side y vuelve a inyectarse (respaldo determinista, 0 IA extra)')
  verificar(t2.sistema.includes('PROCEDENCIA CONFIRMADA') && t2.sistema.includes('Nunca afirmes que esos hechos fueron inventados') && t2.sistema.includes('Esa misma evidencia se volvió a cargar') && t2.sistema.includes('que sigas sobre lo que le respondiste'),
    '2b. Regla de integridad con evidencia cargada: prohíbe llamarlos inventados; propósito de continuación')
  verificar(!INVENTADO.test(t2.texto) && t2.fuentes[0]?.tipo === 'resultados_grupo' && t2.consultas('seguimiento_resultados') === 1,
    '2c. La respuesta conserva la procedencia para el turno siguiente; la evidencia se leyó 1 vez (sin consulta extra de datos actuales)')

  // 3. Datos cambian después del turno original: nuevo proyecto confirmado.
  const PB = proyecto('pB', G, '2026-12-01T10:00:00+00:00')
  TABLAS.seguimiento_resultados.push(res(PB, 'i-uno', 'a-uno', 2, NUEVO, 'requiere_apoyo'))
  const t3 = await turno('Con esos resultados, ¿qué debería reforzar primero?', { ...GRUPO, proposito_respuesta: 'prioridad', referencia_turno_anterior: true }, { fuentesReferidas: [f1] })
  verificar(t3.conv === 1 && t3.sistema.includes(ORAL) && !t3.sistema.includes(NUEVO) && t3.sistema.includes('pidió qué atender primero'),
    '3a. «Con esos resultados…» tras un cambio en la base: reconstruye la MISMA evidencia (pA), sin el proyecto nuevo')
  const t4 = await turno('¿Cómo va mi grupo ahora?', { ...GRUPO, referencia_turno_anterior: false }, { fuentesReferidas: [f1] })
  verificar(t4.conv === 0 && t4.texto.includes('2 proyectos') && t4.fuentes[0]?.tipo === 'resultados_grupo' && (t4.fuentes[0] as Fuente & { proyectos: unknown[] }).proyectos.length === 2,
    '3b. «¿Cómo va mi grupo ahora?»: consulta NUEVA de datos actuales (2 proyectos), respuesta directa sin modelo y con su propia procedencia')
  const t5 = await turno('¿Cuál me sugieres?', { ...GENERAL, referencia_turno_anterior: true }, { fuentesReferidas: [f1] })
  verificar(t5.conv === 1 && t5.sistema.includes(ESCRITURA) && !t5.sistema.includes(NUEVO), '3c. «¿Cuál me sugieres?» con referente inmediato: misma evidencia referida')

  // 4. La evidencia referida ya no es la misma: no se sustituye.
  const original = PA.confirmado_en
  PA.confirmado_en = '2026-12-05T10:00:00+00:00'
  const t6 = await turno('Con esos resultados, ¿qué hago?', { ...GRUPO, proposito_respuesta: 'orientacion', referencia_turno_anterior: true }, { fuentesReferidas: [f1] })
  PA.confirmado_en = original
  verificar(t6.conv === 1 && !t6.sistema.includes('DATOS CONFIRMADOS DE LA APLICACIÓN (recuperados') && !t6.sistema.includes(ORAL) && t6.sistema.includes('no se pudo volver a cargar o verificar') && t6.sistema.includes('nunca que eran falsos') && t6.fuentes.length === 0,
    '4. Confirmación cambiada: no se sustituye con datos distintos; regla «no se pudo verificar», nunca «falsos»')

  // 5. Referentes manipulados.
  const otroGrupo = { ...f1!, grupoId: G_OTRO }
  const t7 = await turno('¿Por qué? Dímelo.', GENERAL, { fuentesReferidas: [otroGrupo] })
  const conAjeno = { ...f1!, proyectos: [{ id: 'pX', confirmadoEn: '2026-10-11T10:00:00+00:00' }] }
  const t8 = await turno('¿Por qué? Dímelo.', GENERAL, { fuentesReferidas: [conAjeno] })
  const alumnoAjeno = { tipo: 'resultados_alumno', grupoId: G, cicloId: C, alumnoId: 'a-x', nombre: 'Alguien', filtro: {}, proyectos: [{ id: 'pX', confirmadoEn: '2026-10-11T10:00:00+00:00' }], consultadoEn: '2026-12-08T00:00:00Z' }
  const t9 = await turno('¿Por qué? Dímelo.', GENERAL, { fuentesReferidas: [alumnoAjeno] })
  const apoyoAjeno = { tipo: 'apoyo', grupoId: G, cicloId: C, necesidades: ['n-ajena'], proyectos: [], consultadoEn: '2026-12-08T00:00:00Z' }
  const t10 = await turno('¿Por qué? Dímelo.', GENERAL, { fuentesReferidas: [apoyoAjeno] })
  const malformado = await turno('¿Por qué? Dímelo.', GENERAL, { fuentesReferidas: [{ tipo: 'resultados_grupo', grupoId: G, proyectos: 'todos' }] })
  verificar([t7, t8, t9, t10].every((t) => !t.sistema.includes(SECRETO) && !t.sistema.includes('(recuperados') && t.fuentes.length === 0 && t.sistema.includes('no se pudo volver a cargar')),
    '5a. Referente de otro grupo, con proyecto ajeno, de otro alumno o con necesidad ajena: no carga nada ajeno (evidencia no verificable)')
  verificar(!malformado.sistema.includes('PROCEDENCIA CONFIRMADA') && malformado.consultas('seguimiento_resultados') === 0, '5b. Referente malformado: se descarta entero (ni regla ni consultas)')

  // 6. Sin referente: nada se ejecuta solo.
  const t11 = await turno('¿Por qué? Dímelo.', GENERAL)
  verificar(t11.conv === 1 && t11.consultas('seguimiento_resultados') === 0 && t11.consultas('necesidades_apoyo') === 0 && !t11.sistema.includes('PROCEDENCIA CONFIRMADA'),
    '6. Conversación sin referente: no se ejecuta ninguna herramienta ni aparece la regla de procedencia')

  // 7. Incidencias y apoyo: referencia por id.
  const inc = await turno('¿Cuántas incidencias tiene Alumno Uno?', { intencion_principal: 'consultar_incidencias_alumno', nivel_ejecucion: 1, requiere_ia: false, requiere_contexto_memoria: false, entidades_resueltas: { alumno_id: 'a-uno', alumno_nombre_detectado: 'Alumno Uno' } })
  const fInc = inc.fuentes[0] as Fuente | undefined
  TABLAS.incidencias.push({ id: 'inc-2', alumno_id: 'a-uno', grupo_id: G, docente_id: D, fecha: '2026-12-07', tipo: 'otro', descripcion: 'INCIDENCIA-POSTERIOR' })
  const incSigue = await turno('¿Y qué hago con eso?', { ...GENERAL, referencia_turno_anterior: true }, { fuentesReferidas: [fInc] })
  verificar(inc.conv === 0 && !inc.texto.includes('[[') && fInc?.tipo === 'incidencias_alumno' && JSON.stringify(fInc).includes('inc-1') && incSigue.sistema.includes('1 incidencia(s)') && !incSigue.sistema.includes('2 incidencia(s)'),
    '7a. Incidencias: respuesta directa con procedencia por id; «¿y qué hago con eso?» reconstruye esas mismas (1), no la nueva')
  const apo = await turno('¿Quiénes requieren apoyo?', { intencion_principal: 'consultar_apoyo', nivel_ejecucion: 4, requiere_ia: true, requiere_contexto_memoria: true })
  const apoSigue = await turno('Dime más.', GENERAL, { fuentesReferidas: apo.fuentes })
  verificar(apo.fuentes[0]?.tipo === 'apoyo' && JSON.stringify(apo.fuentes[0]).includes('n-1') && apoSigue.sistema.includes('Lectura') && apoSigue.sistema.includes(ORAL),
    '7b. Apoyo: necesidades por id + evaluación por proyecto; «Dime más» reconstruye ambas')

  // 8. Marcador: nunca visible.
  const marca = marcadorFuentesConfirmadas([f1!])
  const partes = ['Te sugiero', `Te sugiero${marca.slice(0, 12)}`, `Te sugiero${marca.slice(0, 30)}`, `Te sugiero${marca}`]
  verificar(partes.every((p) => !sinTextoFinalParcial(p).includes('[[') && !sinTextoFinalParcial(p).includes('FUENTES')), '8a. Durante el streaming, el marcador (completo o a medias) nunca se pinta')
  const delServidor = mensajeDeRespuesta(`${RESPUESTA}${marca}`)
  verificar(delServidor?.texto === RESPUESTA, '8b. Turno duradero: el servidor guarda el texto sin el marcador (el guardado no se rompe)')

  // 9. Persistencia, reapertura y turnos duraderos (almacén local del navegador).
  ;(globalThis as Record<string, unknown>).window = globalThis
  const CONV = '00000000-0000-4000-8000-00000000c0c0'
  const mensaje = { id: 'turno-1', rol: 'asistente' as const, texto: RESPUESTA, creadoEn: Date.parse('2026-12-08T10:00:00Z'), fuentesConfirmadas: [f1!] }
  const fila = persistencia.mensajeAFilaRemota(CONV, D, mensaje)
  verificar(JSON.stringify((fila.contenido as { fuentesConfirmadas?: unknown }).fuentesConfirmadas) === JSON.stringify([f1]) && fila.texto === RESPUESTA,
    '9a. Persistencia: la procedencia viaja en mensajes_chat.contenido.fuentesConfirmadas; el texto queda limpio')
  TABLAS.mensajes_chat = [{ ...fila }]
  const reabierto = await persistencia.leerMensajesRemotosPorId(D, CONV, ['turno-1'])
  verificar(JSON.stringify(reabierto[0]?.fuentesConfirmadas) === JSON.stringify([f1]) && JSON.stringify(referenteDelHistorial(reabierto)) === JSON.stringify([f1]),
    '9b. Cerrar y reabrir: el mensaje leído de Supabase conserva la procedencia y vuelve a ser el referente del siguiente turno')
  const { fuentesConfirmadas: _f, ...sinFuentes } = mensaje
  persistencia.registrarMensajeDelServidor(D, CONV, sinFuentes)
  const estado = JSON.parse(almacen.get(`docente-ia:mensajes-remotos:${D}`) ?? '{}') as { huellas?: Record<string, string> }
  const filaServidor = persistencia.mensajeAFilaRemota(CONV, D, sinFuentes)
  verificar(filaServidor.id === fila.id && !!estado.huellas?.[fila.id] && JSON.stringify(filaServidor.contenido) !== JSON.stringify(fila.contenido),
    '9c. Turno duradero: la fila del servidor se registra SIN procedencia; la versión local (con procedencia) difiere y se sube a esa MISMA fila (mismo id)')
  const servicio = readFileSync('lib/asistente/AsistenteService.ts', 'utf-8')
  const pers = readFileSync('lib/asistente/persistencia.ts', 'utf-8')
  verificar(servicio.includes('const { fuentesConfirmadas: _procedencia, ...sinProcedencia } = mensaje') && servicio.includes('const delServidor = pendiente.fuentesGuardadas ? mensaje : sinProcedencia') && pers.includes(".from('mensajes_chat').upsert(filas, { onConflict: 'id' })"),
    '9d. Sin segunda fila: la sincronización es upsert por id sobre la fila canónica del servidor (si el servidor ya guardó la procedencia, se registra completa, sin escritura extra)')

  // 9e–9g. Fila del SERVIDOR que el cliente actualiza después (la edición real
  // del ejercicio 5, E2E 2026-12-29): solo viaja la modificación del cliente;
  // los metadatos estructurados del servidor que él nunca recibió se conservan.
  {
    const { supabase } = await import('../lib/supabaseClient')
    ;(supabase.auth as unknown as { getSession: () => Promise<unknown> }).getSession = async () => ({ data: { session: { user: { id: D } } }, error: null })
    const real = JSON.parse(readFileSync('scripts/fixtures/identidad-academica/edicion-ejercicio5-fila-servidor.json', 'utf-8')) as { texto: string; contenido: Record<string, unknown> }
    const LOCAL = 'conv-local-ejercicio5'
    const CONV_R = await persistencia.idRemotoDe(D, LOCAL)
    const ID = 'turno-8330ef84-8821-49b4-b110-b8e2fcd3b221'
    const RAIZ = 'turno-d316b46d-0ddd-4776-b3f2-1e43d52cd8be'
    const creado = Date.now() + 60_000
    const { destinoAcademico: identidad, ...adoptable } = real.contenido
    TABLAS.mensajes_chat = [{ id: `${CONV_R}:${ID}`, conversacion_id: CONV_R, docente_id: D, rol: 'asistente', texto: real.texto, contenido: real.contenido, creado_en: new Date(creado).toISOString() }]
    // Lo que el cliente adoptó del stream: todo menos la identidad (nunca la recibe).
    const adoptado = { id: ID, rol: 'asistente', texto: real.texto, creadoEn: creado, ...adoptable, turnoServidor: { requestId: String(adoptable.requestId), estado: 'guardado' } } as unknown as Parameters<typeof persistencia.registrarMensajeDelServidor>[2]
    persistencia.registrarMensajeDelServidor(D, CONV_R, adoptado)
    const subidas = () => llamadas.filter((l) => l.metodo === 'POST' && l.url.includes('/rest/v1/mensajes_chat')).flatMap((l) => JSON.parse(l.cuerpo) as { id: string; texto: string; contenido: Record<string, unknown> }[])
    const posicion = (metodo: string) => llamadas.findIndex((l) => l.metodo === metodo && l.url.includes('/rest/v1/mensajes_chat'))
    llamadas = []
    // El cambio que solo conoce el cliente: el vínculo con la raíz del documento.
    const vinculado = { ...adoptado, documentoRaizId: RAIZ }
    await persistencia.guardarMensajesRemotos(LOCAL, D, [vinculado])
    const [fila] = subidas()
    verificar(!!fila && posicion('GET') !== -1 && posicion('GET') < posicion('POST') && JSON.stringify(fila.contenido.destinoAcademico) === JSON.stringify(identidad) && fila.contenido.documentoRaizId === RAIZ
      && fila.contenido.contenidoDocumento === real.contenido.contenidoDocumento && fila.contenido.versionDe === real.contenido.versionDe && JSON.stringify(fila.contenido.archivo) === JSON.stringify(real.contenido.archivo) && fila.texto === real.texto,
      '9e. Actualización de una fila del servidor (edición real del ejercicio 5): viaja solo la modificación del cliente (documentoRaizId) y se conservan la identidad académica, el documento, el vínculo y el archivo que escribió el servidor')
    // 9f. Segunda modificación (procedencia que el servidor no guardó, contrato 9c),
    // sobre la fila remota vigente: lo que el servidor escribió entretanto prevalece.
    TABLAS.mensajes_chat[0].contenido = { ...fila.contenido, calidad: { estado: 'revisada' } }
    llamadas = []
    await persistencia.guardarMensajesRemotos(LOCAL, D, [{ ...vinculado, fuentesConfirmadas: [f1!] }])
    const [segunda] = subidas()
    verificar(!!segunda && JSON.stringify(segunda.contenido.destinoAcademico) === JSON.stringify(identidad) && JSON.stringify(segunda.contenido.calidad) === JSON.stringify({ estado: 'revisada' })
      && JSON.stringify(segunda.contenido.fuentesConfirmadas) === JSON.stringify([f1]) && segunda.contenido.documentoRaizId === RAIZ,
      '9f. Una segunda modificación parte de la primera: conserva la identidad y la calidad del servidor (el cliente nunca las tuvo) y aplica solo su cambio')
    // 9g. Mensaje que solo escribió el cliente (sin base del servidor): upsert completo de siempre, sin lectura previa.
    llamadas = []
    await persistencia.guardarMensajesRemotos(LOCAL, D, [{ id: 'msg-propio-1', rol: 'usuario', texto: 'Hola', creadoEn: creado + 1 }])
    verificar(subidas().some((f) => f.id === `${CONV_R}:msg-propio-1` && f.texto === 'Hola') && posicion('GET') === -1,
      '9g. Un mensaje que solo escribió el cliente se sube como siempre, sin lectura previa')
  }

  // 10. Reintento: el referente es el del mensaje reintentado, nunca otro.
  const a1 = { id: 'a1', rol: 'asistente' as const, texto: 'x', creadoEn: 1, fuentesConfirmadas: [f1!] }
  const u2 = { id: 'u2', rol: 'usuario' as const, texto: '¿por qué?', creadoEn: 2 }
  const a3 = { id: 'a3', rol: 'asistente' as const, texto: 'y', creadoEn: 3, fuentesConfirmadas: [fInc!] }
  const mensajes = [a1, u2, a3]
  verificar(JSON.stringify(referenteDelHistorial(mensajes.slice(0, 1))) === JSON.stringify([f1]) && JSON.stringify(referenteDelHistorial(mensajes)) === JSON.stringify([fInc])
    && servicio.includes('this.motorTexto?.establecerFuentesReferidas(referenteDelHistorial(historialPrevio))'),
  '10. Reintento: usa la procedencia del último asistente ANTES del mensaje reintentado (no la de un turno posterior)')

  // 11. Prioridad de la intención explícita y continuidad de presentaciones (MPI).
  {
    const { extraerPresentaciones } = await import('../lib/asistente/textoFinalChat')
    const { referenteCompatibleConIntencion } = await import('../lib/asistente/herramientasModulo')
    const entorno = process.env.VERCEL_ENV
    process.env.VERCEL_ENV = 'preview'
    const CONV = 'cb000000-0000-4000-8000-0000000000c1'
    TABLAS.conversaciones_chat = [{ id: CONV, docente_id: D, grupo_id: G, eliminada_en: null }]
    const conVisual = (t: { crudo: string; fuentes: unknown[] }) => extraerPresentaciones(t.crudo, t.fuentes as { tipo: string }[]).presentaciones?.[0]
    const registros = () => llamadas.filter((l) => l.url.includes('/rest/v1/presentaciones_emitidas') && l.metodo === 'POST').length
    const asistencia = { tipo: 'asistencia', grupoId: G, alumnoId: null, nombre: null, periodo: { tipo: 'mes', desde: '2026-11-01', hasta: '2026-11-30', etiqueta: 'noviembre' }, consulta: { categoria: null, nivel: null, ranking: false }, consultadoEn: '2026-12-19T00:00:00Z' }

    const cambio = await turno('A ver, repíteme los resultados de evaluación del grupo', { ...GRUPO, referencia_turno_anterior: true }, { fuentesReferidas: [asistencia], conversacionId: CONV })
    const v1 = conVisual(cambio)
    verificar(cambio.conv === 0 && cambio.ia === 1 && cambio.fuentes[0]?.tipo === 'resultados_grupo' && v1?.tipo === 'distribucion' && v1.procedencia.clase === 'datos_internos' && registros() === 1,
      '11a. El caso real: «repíteme los resultados del grupo» con un referente de asistencia responde la herramienta de evaluación (sin modelo), con su gráfica registrada')
    const sigue = await turno('Con esos resultados, ¿qué debería reforzar primero?', { ...GRUPO, proposito_respuesta: 'prioridad', referencia_turno_anterior: true }, { fuentesReferidas: [f1], conversacionId: CONV })
    const v2 = conVisual(sigue)
    verificar(sigue.conv === 1 && sigue.sistema.includes(ORAL) && v2?.tipo === 'distribucion' && (v2.procedencia as { herramienta?: string }).herramienta === 'consultar_resultados_grupo' && sigue.fuentes[0]?.tipo === 'resultados_grupo',
      '11b. Continuidad válida (mismo tema): responde el modelo con la misma evidencia y conserva la gráfica de esa evidencia')
    const general = await turno('¿Y cuál indicador está más bajo?', { ...GENERAL, referencia_turno_anterior: true }, { fuentesReferidas: [f1], conversacionId: CONV })
    verificar(general.conv === 1 && conVisual(general)?.tipo === 'distribucion', '11c. Seguimiento conversacional («¿y cuál está más bajo?»): continuidad con la gráfica de la evidencia referida')
    const orienta = await turno('¿Qué me recomiendas trabajar con mi grupo?', { ...GRUPO, proposito_respuesta: 'orientacion' }, { conversacionId: CONV })
    verificar(orienta.conv === 1 && conVisual(orienta)?.tipo === 'distribucion', '11d. Orientación sobre datos consultados: la respuesta del modelo también conserva su gráfica')
    const sinConversacion = await turno('¿Cómo va mi grupo?', GRUPO)
    verificar(sinConversacion.conv === 0 && !conVisual(sinConversacion), '11e. Sin conversación propia no se emite gráfica (no podría reconstruirse); el texto exacto sale igual')
    const fAlumno = { tipo: 'resultados_alumno', grupoId: G, cicloId: C, alumnoId: 'a-uno', nombre: 'Alumno Uno', filtro: {}, proyectos: [], consultadoEn: '2026-12-19T00:00:00Z' } as Fuente
    const ent = (alumno?: string) => ({ intencion_principal: 'consultar_resultados_alumno', entidades_resueltas: { alumno_id: alumno ?? null } }) as never
    verificar(!referenteCompatibleConIntencion(asistencia as Fuente as never, { intencion_principal: 'consultar_resultados_grupo', entidades_resueltas: {} } as never)
      && referenteCompatibleConIntencion(f1 as never, { intencion_principal: 'consultar_resultados_grupo', entidades_resueltas: {} } as never)
      && referenteCompatibleConIntencion(fAlumno as never, ent('a-uno')) && referenteCompatibleConIntencion(fAlumno as never, ent()) && !referenteCompatibleConIntencion(fAlumno as never, ent('a-dos'))
      && !referenteCompatibleConIntencion(f1 as never, { intencion_principal: 'planeacion_consultar', entidades_resueltas: {} } as never)
      && referenteCompatibleConIntencion(asistencia as never, { intencion_principal: 'conversacion_general', entidades_resueltas: {} } as never),
      '11f. Compatibilidad semántica del referente: mismo tema y mismo alumno; otro tema u otro alumno nunca; la conversación general puede referirse a cualquiera')
    if (entorno === undefined) delete process.env.VERCEL_ENV
    else process.env.VERCEL_ENV = entorno
  }

  console.log(`\n${total - fallos}/${total} verificaciones correctas`)
  process.exit(fallos ? 1 : 0)
})()
