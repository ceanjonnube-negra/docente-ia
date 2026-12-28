// Asistencia por periodo desde el Chat IA — sin red y sin IA. Resolución de
// periodos (fecha local del docente), POST real de /api/chat con PostgREST
// simulado (filtros de fecha, orden, límite y conteo reales), continuidad
// por fuentes confirmadas, cobertura (sin registros / parcial / completa),
// separación por grupo y ciclo, y negativos del detector determinista.
//   npx tsx scripts/verificar-asistencia-periodo.ts

export {}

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
const HOY = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Mexico_City' }).format(new Date())
// Mes pasado completo y este mes (relativos a HOY, para que la prueba no caduque).
const [aH, mH] = HOY.split('-').map(Number)
const mesPasado = (d: number) => { const a = mH === 1 ? aH - 1 : aH, m = mH === 1 ? 12 : mH - 1; return `${a}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}` }
const esteMes = (d: number) => `${aH}-${String(mH).padStart(2, '0')}-${String(d).padStart(2, '0')}`
const ins = (id: string, alumno: string, nombre: string, ciclo = C, grupo = G) => ({ id, alumno_id: alumno, grupo_id: grupo, ciclo_escolar_id: ciclo, estatus: 'activo', fecha_inscripcion: '2026-08-20', fecha_baja: null, alumnos: { nombre, sexo: 'M' } })
const reg = (i: string, fecha: string, estatus: string) => ({ id: `${i}-${fecha}`, inscripcion_id: i, fecha, estatus })
let TABLAS: Record<string, Record<string, unknown>[]> = {}
const base = () => ({
  docente_contexto_activo: [{ docente_id: D, grupo_id: G, ciclo_escolar_id: C }],
  grupos: [{ id: G, nombre_grupo: null, institucion_id: 'inst-1', docente_id: D, ciclo_escolar_id: C, creado_en: '2026-08-01T00:00:00Z', grado: '3', grupo: 'A', ciclos_escolares: { activo: true } }],
  inscripciones: [ins('i-uno', 'a-uno', 'Alumno Uno'), ins('i-dos', 'a-dos', 'Alumna Dos'), ins('i-tres', 'a-tres', 'Mateo Hernández'),
    ins('i-viejo', 'a-viejo', 'Alumno De Otro Ciclo', 'ciclo-0'), ins('i-otro', 'a-otro', 'Alumno De Otro Grupo', C, 'g-otro')],
  asistencia_registro: [
    // Mes pasado: dos días completos; Alumno Uno faltó dos veces, Mateo una.
    reg('i-uno', mesPasado(10), 'falta'), reg('i-dos', mesPasado(10), 'presente'), reg('i-tres', mesPasado(10), 'falta'),
    reg('i-uno', mesPasado(11), 'falta'), reg('i-dos', mesPasado(11), 'presente'), reg('i-tres', mesPasado(11), 'retardo'),
    // Registros que NUNCA deben contarse (otro ciclo y otro grupo).
    reg('i-viejo', mesPasado(10), 'falta'), reg('i-viejo', mesPasado(11), 'falta'), reg('i-otro', mesPasado(10), 'falta'),
  ] as Record<string, unknown>[],
  calendario_eventos: [],
})

type Llamada = { url: string; metodo: string; cuerpo: string }
let llamadas: Llamada[] = []
let clasificacion: Record<string, unknown> = {}
const json = (cuerpo: unknown, status = 200, extra: Record<string, string> = {}) => new Response(JSON.stringify(cuerpo), { status, headers: { 'content-type': 'application/json', ...extra } })
const valorEn = (f: unknown, ruta: string) => ruta.split('.').reduce<unknown>((o, k) => (o as Record<string, unknown> | null)?.[k], f)
function filtrar(tabla: string, params: URLSearchParams) {
  let filas = [...(TABLAS[tabla] ?? [])]
  for (const [col, cond] of params) {
    if (['select', 'order', 'limit', 'offset'].includes(col)) continue
    if (cond.startsWith('eq.')) filas = filas.filter((f) => String(valorEn(f, col)) === cond.slice(3))
    else if (cond.startsWith('in.(')) { const vs = cond.slice(4, -1).split(',').map((v) => v.replace(/^"|"$/g, '')); filas = filas.filter((f) => vs.includes(String(valorEn(f, col)))) }
    else if (cond.startsWith('gte.')) filas = filas.filter((f) => String(valorEn(f, col)) >= cond.slice(4))
    else if (cond.startsWith('lte.')) filas = filas.filter((f) => String(valorEn(f, col)) <= cond.slice(4))
    else if (cond === 'is.null') filas = filas.filter((f) => valorEn(f, col) == null)
  }
  const orden = params.get('order')
  if (orden) { const [col, dir] = orden.split('.'); filas.sort((a, b) => (String(valorEn(a, col)) < String(valorEn(b, col)) ? -1 : 1) * (dir === 'desc' ? -1 : 1)) }
  const limite = params.get('limit')
  return limite ? filas.slice(0, Number(limite)) : filas
}
const SSE = (texto: string) => {
  const ev = (tipo: string, datos: unknown) => `event: ${tipo}\ndata: ${JSON.stringify(datos)}\n\n`
  return [ev('message_start', { type: 'message_start', message: { id: 'm', type: 'message', role: 'assistant', model: 'claude-prueba', content: [], stop_reason: null, stop_sequence: null, usage: { input_tokens: 10, output_tokens: 1 } } }),
    ev('content_block_start', { type: 'content_block_start', index: 0, content_block: { type: 'text', text: '' } }),
    ev('content_block_delta', { type: 'content_block_delta', index: 0, delta: { type: 'text_delta', text: texto } }),
    ev('content_block_stop', { type: 'content_block_stop', index: 0 }),
    ev('message_delta', { type: 'message_delta', delta: { stop_reason: 'end_turn', stop_sequence: null }, usage: { output_tokens: 5 } }),
    ev('message_stop', { type: 'message_stop' })].join('')
}
globalThis.fetch = (async (entrada: RequestInfo | URL, init?: RequestInit) => {
  const url = typeof entrada === 'string' ? entrada : entrada instanceof URL ? entrada.href : entrada.url
  const metodo = (init?.method ?? (entrada instanceof Request ? entrada.method : 'GET')).toUpperCase()
  const cuerpo = typeof init?.body === 'string' ? init.body : ''
  llamadas.push({ url, metodo, cuerpo })
  if (url.includes('/auth/v1/user')) return json({ id: D, aud: 'authenticated', role: 'authenticated', email: 'd@prueba.mx', app_metadata: {}, user_metadata: {}, created_at: '2026-01-01T00:00:00Z' })
  if (url.includes('api.anthropic.com')) {
    const p = JSON.parse(cuerpo || '{}') as { stream?: boolean; system?: unknown }
    if (JSON.stringify(p.system ?? '').includes('Clasificador de Nivel 0')) return json({ id: 'n0', type: 'message', role: 'assistant', model: 'claude-prueba', content: [{ type: 'text', text: JSON.stringify(clasificacion) }], stop_reason: 'end_turn', stop_sequence: null, usage: { input_tokens: 10, output_tokens: 10 } })
    if (p.stream) return new Response(SSE('Respuesta conversacional.'), { status: 200, headers: { 'content-type': 'text/event-stream' } })
    return json({ id: 'x', type: 'message', role: 'assistant', model: 'claude-prueba', content: [{ type: 'text', text: 'Respuesta.' }], stop_reason: 'end_turn', stop_sequence: null, usage: { input_tokens: 10, output_tokens: 5 } })
  }
  if (url.includes('api.openai.com')) return json({ error: 'sin red' }, 400)
  if (url.includes('/rest/v1/rpc/')) return json(null)
  if (url.includes('/rest/v1/')) {
    const u = new URL(url)
    const filas = filtrar(u.pathname.split('/rest/v1/')[1], u.searchParams)
    const rango = { 'content-range': `0-${Math.max(filas.length - 1, 0)}/${filas.length}` }
    if (metodo === 'HEAD') return new Response(null, { status: 200, headers: { 'content-range': `*/${filas.length}` } })
    if (metodo !== 'GET') return json([], 201)
    if ((new Headers(init?.headers).get('accept') ?? '').includes('vnd.pgrst.object')) return filas.length ? json(filas[0]) : json(null)
    return json(filas, 200, rango)
  }
  return json({}, 404)
}) as typeof fetch

;(async () => {
  const { periodoAsistenciaEnTexto } = await import('../lib/asistencia/periodoAsistencia')
  const { detectarConsultaCanonica } = await import('../lib/chat/consultaCanonica')
  const { extraerFuentesConfirmadas } = await import('../lib/asistente/textoFinalChat')
  const chat = await import('../app/api/chat/route')

  // ---------- 1. Periodos (fecha de referencia fija: viernes 18 de diciembre de 2026) ----------
  const H = '2026-12-18'
  const P = [{ id: 'p1', nombre: 'Primer trimestre', numero_periodo: 1, fecha_inicio: '2026-09-01', fecha_fin: '2026-11-28' }]
  const per = (t: string, periodos = P) => periodoAsistenciaEnTexto(t, H, periodos)
  const rango = (t: string) => { const r = per(t); return r.tipo === 'periodo' ? `${r.periodo.tipo}:${r.periodo.desde}→${r.periodo.hasta}` : r.tipo }
  const casos: [string, string][] = [['hoy', 'dia:2026-12-18→2026-12-18'], ['ayer', 'dia:2026-12-17→2026-12-17'], ['esta semana', 'semana:2026-12-14→2026-12-18'], ['la semana pasada', 'semana:2026-12-07→2026-12-13'],
    ['este mes', 'mes:2026-12-01→2026-12-18'], ['el mes pasado', 'mes:2026-11-01→2026-11-30'], ['en noviembre', 'mes:2026-11-01→2026-11-30'], ['el 27 de noviembre', 'dia:2026-11-27→2026-11-27'],
    ['del 1 al 15 de diciembre', 'rango:2026-12-01→2026-12-15'], ['del 20 de noviembre al 5 de diciembre', 'rango:2026-11-20→2026-12-05'], ['entre el 3 y el 10 de noviembre', 'rango:2026-11-03→2026-11-10'],
    ['desde el 1 de diciembre hasta hoy', 'rango:2026-12-01→2026-12-18'], ['en lo que va del ciclo', 'ciclo:null→2026-12-18'], ['en el primer trimestre', 'trimestre:2026-09-01→2026-11-28'], ['el 25 de diciembre', 'dia:2025-12-25→2025-12-25']]
  const malos = casos.filter(([t, e]) => rango(t) !== e)
  verificar(!malos.length, `1a. ${casos.length} periodos resueltos con la fecha local (día, semana, mes, mes nombrado, rangos, ciclo, trimestre del ciclo; una fecha sin año nunca es futura)${malos.length ? ` — MAL: ${malos.map(([t]) => `${t}=${rango(t)}`).join(' | ')}` : ''}`)
  verificar(['el 31 de noviembre', 'este mes y el pasado', 'este trimestre'].every((t) => per(t).tipo === 'aclaracion') && per('en el primer trimestre', []).tipo === 'aclaracion' && per('¿Quién tiene más faltas?').tipo === 'ninguno',
    '1b. Fecha inexistente, dos periodos, trimestre que no existe o sin periodos registrados: aclaración (nunca se inventa); sin periodo: ninguno')

  // ---------- 2. Detector determinista ----------
  const alumnos = [{ alumno_id: 'a-uno', nombre_completo: 'Alumno Uno', sexo: 'M', posicion_lista: 1 }, { alumno_id: 'a-dos', nombre_completo: 'Alumna Dos', sexo: null, posicion_lista: 2 }, { alumno_id: 's1', nombre_completo: 'Sofía Ruiz', sexo: 'M', posicion_lista: 3 }, { alumno_id: 's2', nombre_completo: 'Sofía Paz', sexo: 'M', posicion_lista: 4 }]
  const cond = { alumnos, grupoActivo: true, hayAdjuntos: false, hayDocumentoActivo: false, esEdicion: false, ultimoMensajeAsistente: null, hoy: H, referenteAsistencia: null }
  const det = (m: string, extra = {}) => detectarConsultaCanonica(m, { ...cond, ...extra } as never)
  const positivos: [string, string][] = [['¿Quién faltó hoy?', 'asistencia_grupo'], ['¿Quiénes faltaron la semana pasada?', 'asistencia_grupo'], ['¿Quién tiene más faltas este mes?', 'asistencia_grupo'], ['¿Quién tiene más faltas?', 'asistencia_grupo'],
    ['¿Cuántos alumnos faltaron ayer?', 'asistencia_grupo'], ['¿Cuántas faltas hubo en noviembre?', 'asistencia_grupo'], ['¿Quién llegó tarde el 27 de noviembre?', 'asistencia_grupo'],
    ['¿Cuántas faltas tiene Alumno Uno en noviembre?', 'asistencia_alumno'], ['¿Cuántas faltas tiene Alumno Uno?', 'asistencia_alumno'], ['¿Cuántos retardos tiene Uno este mes?', 'asistencia_alumno']]
  verificar(positivos.every(([m, t]) => det(m)?.tipo === t), `2a. ${positivos.length} consultas inequívocas de asistencia (grupales e individuales, con periodo exacto): sin Nivel 0`)
  const negativos = ['¿Quién faltó?', '¿Quién faltó ayer y hoy?', '¿Quién faltó en el primer trimestre?', '¿Cuántas faltas tiene Sofía este mes?', '¿Y el mes pasado?', '¿Y quién tiene más?', '¿Quién faltó este mes y el pasado?',
    '¿Quién faltó hoy? Hazle un citatorio', '¿Por qué faltó Alumno Uno ayer?', '¿Quién faltó el 31 de noviembre?', '¿Cuántas faltas tiene Alumno Uno y Alumna Dos?', 'Ponle falta a Alumno Uno hoy']
  const falsos = negativos.filter((m) => det(m) !== null)
  verificar(!falsos.length, `2b. ${negativos.length} negativos (sin periodo, dos periodos, trimestre, alumno ambiguo, continuación sin referente, compuestas, porqués, fechas inválidas, escrituras): a Nivel 0${falsos.length ? ` — FALSOS: ${falsos.join(' | ')}` : ''}`)
  const ref = { tipo: 'asistencia', grupoId: G, alumnoId: null, nombre: null, periodo: { tipo: 'mes', desde: '2026-12-01', hasta: H, etiqueta: 'este mes' }, consulta: { categoria: 'faltas', nivel: 'nombres', ranking: true }, consultadoEn: '2026-12-18T10:00:00Z' }
  const s1 = det('¿Y el mes pasado?', { referenteAsistencia: ref }), s2 = det('¿Y quién tiene más?', { referenteAsistencia: ref }), s3 = det('¿Y la semana pasada?', { referenteAsistencia: { ...ref, alumnoId: 'a-uno', nombre: 'Alumno Uno' } })
  verificar(s1?.tipo === 'asistencia_grupo' && !s1.heredaPeriodo && s2?.tipo === 'asistencia_grupo' && s2.heredaPeriodo && s2.consulta.ranking && s3?.tipo === 'asistencia_alumno' && s3.alumnoId === 'a-uno',
    '2c. Continuaciones con referente de asistencia: «¿Y el mes pasado?» (periodo nuevo), «¿Y quién tiene más?» (hereda el periodo), mismo alumno en una continuación individual')

  // ---------- 3. Ruta real (0 llamadas de IA en las consultas inequívocas) ----------
  const enviar = async (mensaje: string, extra: Record<string, unknown> = {}, n0: Record<string, unknown> = { intencion_principal: 'conversacion_general', nivel_ejecucion: 3, requiere_ia: true, requiere_contexto_memoria: false }) => {
    llamadas = []
    clasificacion = n0
    const r = await chat.POST(new Request('http://localhost/api/chat', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ mensaje, historial: [], accessToken: 'valido', userId: D, zonaHoraria: 'America/Mexico_City', ...extra }) }) as never)
    const crudo = await r.text()
    const { texto, fuentesConfirmadas } = extraerFuentesConfirmadas(crudo)
    return { texto, fuentes: fuentesConfirmadas ?? [], ia: llamadas.filter((l) => l.url.includes('api.anthropic.com')).length }
  }
  TABLAS = base()
  const mp = await enviar('¿Quién tiene más faltas el mes pasado?')
  verificar(mp.ia === 0 && /quien más faltó es Alumno Uno \(2 faltas\)\. Le siguen: Mateo Hernández \(1\)\./.test(mp.texto) && mp.texto.includes(', con 2 días con registro:') && !mp.texto.includes('Otro Ciclo') && !mp.texto.includes('Otro Grupo') && !mp.texto.includes('incompletos'),
    `3a. Ranking del mes pasado: 0 IA; cuenta solo inscripciones del grupo y ciclo activos; registros completos sin advertencia («${mp.texto.slice(0, 120)}…»)`)
  const fuente = mp.fuentes[0] as { tipo: string; periodo: { tipo: string; desde: string } } | undefined
  verificar(fuente?.tipo === 'asistencia' && fuente.periodo.tipo === 'mes' && fuente.periodo.desde === mesPasado(1), '3b. La respuesta lleva su procedencia de asistencia (periodo y consulta) para continuar la conversación')
  const em = await enviar('¿Cuántas faltas hubo este mes?')
  verificar(em.ia === 0 && em.texto.startsWith('No hay registros de asistencia del grupo en este mes') && em.texto.includes(`El último registro es del ${Number(mesPasado(11).slice(8))} de`),
    `3c. Sin registros en el periodo: lo dice y da el último registro; nunca «cero faltas» («${em.texto}»)`)
  // Parcial: este mes, día 1 completo sin faltas y día 2 sin el registro de Mateo.
  TABLAS = base()
  TABLAS.asistencia_registro.push(reg('i-uno', esteMes(1), 'presente'), reg('i-dos', esteMes(1), 'presente'), reg('i-tres', esteMes(1), 'presente'), reg('i-uno', esteMes(2), 'presente'), reg('i-dos', esteMes(2), 'presente'))
  const par = await enviar('¿Quién faltó este mes?')
  verificar(par.ia === 0 && par.texto.includes('no hay faltas registradas') && par.texto.includes('Los registros de ese periodo están incompletos (1 alumno no tiene registro en todos los días registrados)'),
    `3d. Registros parciales sin faltas: «no hay faltas registradas» + advertencia de cobertura («${par.texto}»)`)
  TABLAS.asistencia_registro.push(reg('i-tres', esteMes(2), 'presente'))
  const comp = await enviar('¿Quién faltó este mes?')
  verificar(comp.texto.includes('no hay faltas registradas') && !comp.texto.includes('incompletos'), '3e. Registros completos sin faltas: cero faltas registradas, sin advertencia')
  TABLAS = base()
  const ind = await enviar('¿Cuántas faltas tiene Alumno Uno el mes pasado?')
  verificar(ind.ia === 0 && ind.texto.includes('Alumno Uno tiene 2 faltas, 0 retardos en 2 días con registro'), `3f. Individual por periodo, 0 IA («${ind.texto}»)`)
  const hoyVacio = await enviar('¿Quién faltó hoy?')
  verificar(hoyVacio.ia === 0 && hoyVacio.texto.startsWith('Hoy todavía no hay registros de asistencia del grupo') && !/Nadie faltó/.test(hoyVacio.texto), '3g. Hoy sin registros: lo dice (ya no «Nadie faltó hoy»)')
  TABLAS.asistencia_registro.push(reg('i-uno', HOY, 'falta'), reg('i-dos', HOY, 'presente'))
  const hoyParcial = await enviar('¿Quién faltó hoy?')
  verificar(hoyParcial.texto.includes('Alumno Uno') && hoyParcial.texto.includes('(1 alumno(s) sin registro hoy)') && !hoyParcial.texto.includes('2 alumno'), `3h. Hoy con registros parciales: nombres y alumnos sin registro, sin contar inscripciones de otro ciclo («${hoyParcial.texto}»)`)

  // ---------- 4. Continuidad ----------
  TABLAS = base()
  const primero = await enviar('¿Quién tiene más faltas este mes?')
  const historial = [{ role: 'user', content: '¿Quién tiene más faltas este mes?' }, { role: 'assistant', content: primero.texto }]
  const cont = await enviar('¿Y el mes pasado?', { historial, fuentesReferidas: primero.fuentes })
  verificar(cont.ia === 0 && cont.texto.includes('quien más faltó es Alumno Uno (2 faltas)') && cont.texto.toLowerCase().includes('el mes pasado'), `4a. «¿Y el mes pasado?» tras un ranking de este mes: misma consulta con el periodo nuevo, 0 IA («${cont.texto.slice(0, 90)}…»)`)
  const h2 = [...historial, { role: 'user', content: '¿Y el mes pasado?' }, { role: 'assistant', content: cont.texto }]
  const mas = await enviar('¿Y quién tiene más retardos?', { historial: h2, fuentesReferidas: cont.fuentes })
  verificar(mas.ia === 0 && mas.texto.includes('quien más retardos tiene es Mateo Hernández (1 retardo)') && mas.texto.toLowerCase().includes('el mes pasado'), `4b. «¿Y quién tiene más retardos?» hereda el periodo anterior (el mes pasado), 0 IA («${mas.texto.slice(0, 90)}…»)`)
  const otroGrupo = await enviar('¿Y quién tiene más?', { historial: h2, fuentesReferidas: [{ ...(cont.fuentes[0] as object), grupoId: 'g-otro' }] })
  verificar(otroGrupo.ia >= 1, '4c. Un referente de otro grupo no se hereda: pasa por Nivel 0')

  // ---------- 4d. Concordancia del resumen de un día (prueba real 27-nov) ----------
  {
    const { textoAsistenciaGrupo } = await import('../lib/asistencia/textoAsistencia')
    const dia = (presentes: string[], faltas: string[], retardos: string[], justificadas: string[] = []) => textoAsistenciaGrupo({ periodo: { tipo: 'dia', desde: '2026-11-27', hasta: '2026-11-27', etiqueta: 'el viernes 27 de noviembre' }, alumnos: [], fechasConRegistro: ['2026-11-27'], cobertura: 'completa', alumnosIncompletos: 0, diasHabiles: null, ultimoRegistro: null, porDia: { presentes, faltas, retardos, justificadas, sinRegistro: [] } } as never, { categoria: null, nivel: null, ranking: false }, presentes.length + faltas.length + retardos.length)
    const uno = dia(['Ana'], ['Beto'], [])
    const varios = dia(['Ana', 'Caro'], ['Beto', 'Dani'], ['Eva', 'Fer'], ['Gil'])
    verificar(uno.startsWith('El viernes 27 de noviembre: 1 presente, 1 falta, 0 retardos.') && uno.includes('Faltaron: Beto.') && varios.includes('2 presentes, 2 faltas, 2 retardos, 1 justificada'),
      `4d. Resumen de un día con singular y plural correctos («${uno.slice(0, 60)}…»); consultas y cálculos sin cambios`)
  }

  // ---------- 5. Fallback seguro (pasa por Nivel 0; la herramienta aclara) ----------
  const N0_GRUPO = { intencion_principal: 'consultar_asistencia_grupo', nivel_ejecucion: 4, requiere_ia: true, requiere_contexto_memoria: true, nivel_detalle_asistencia_grupo: 'nombres', categoria_asistencia_grupo: 'faltas' }
  const dos = await enviar('¿Quién faltó este mes y el pasado?', {}, N0_GRUPO)
  const tri = await enviar('¿Quién faltó en el primer trimestre?', {}, N0_GRUPO)
  verificar(dos.ia === 1 && dos.texto.includes('Mencionaste más de un periodo') && tri.ia === 1 && tri.texto.includes('Todavía no hay periodos de evaluación registrados en este ciclo'),
    '5a. Dos periodos o trimestre sin periodos registrados: Nivel 0 y aclaración determinista, sin inventar fechas')

  console.log(`\n${total - fallos}/${total} verificaciones correctas`)
  if (fallos) process.exit(1)
})().catch((e) => { console.error(e); process.exit(1) })
