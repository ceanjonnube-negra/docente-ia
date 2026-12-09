// Continuidad contextual de ACCIONES — sin red y sin IA real. Mismo arnés que
// verificar-continuidad-datos.ts (ruta real de /api/chat con fetch simulado).
// Verifica: (1) la advertencia «no se pudo cargar» solo aparece si se intentó
// reconstruir y falló (no cuando el turno ya trae datos actuales o no los
// necesita); (2) la política de «actividad» con una o varias necesidades;
// (3) referencia_turno_anterior / respaldo determinista para acciones
// generativas que continúan el foco, y que un tema nuevo explícito gana.
//   npx tsx scripts/verificar-continuidad-acciones.ts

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
  const { extraerFuentesConfirmadas } = await import('../lib/asistente/textoFinalChat')
  const { instruccionesOrientacion } = await import('../lib/asistente/orientacionDatos')
  const { seRefiereAlTurnoAnterior } = await import('../lib/asistente/fuentesConfirmadas')

  const turno = async (mensaje: string, clasif: Record<string, unknown>, extra: Record<string, unknown> = {}) => {
    llamadas = []
    clasificacion = clasif
    const r = await chat.POST(new Request('http://localhost/api/chat', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ mensaje, historial: [], accessToken: 'valido', userId: D, ...extra }) }) as never)
    const crudo = await r.text()
    const { fuentesConfirmadas } = extraerFuentesConfirmadas(crudo)
    const conv = llamadas.filter((l) => l.url.includes('api.anthropic.com') && !l.cuerpo.includes('Clasificador de Nivel 0'))
    const sistema = conv.length ? JSON.stringify(JSON.parse(conv[0].cuerpo).system) : ''
    const propias = [...llamadas]
    return { fuentes: fuentesConfirmadas ?? [], ia: propias.filter((l) => l.url.includes('api.anthropic.com')).length, conv: conv.length, sistema, consultas: (t: string) => propias.filter((l) => l.url.includes(`/rest/v1/${t}`)).length }
  }
  const GRUPO = { intencion_principal: 'consultar_resultados_grupo', nivel_ejecucion: 1, requiere_ia: false, requiere_contexto_memoria: false }
  const GENERAL = { intencion_principal: 'conversacion_general', nivel_ejecucion: 3, requiere_ia: true, requiere_contexto_memoria: false }
  const AVISO_FALLO = 'no se pudo volver a cargar o verificar'
  const DATOS = 'DATOS CONFIRMADOS DE LA APLICACIÓN (recuperados'
  const bloques = (sistema: string) => (sistema.match(/• E2E colibrí|• Alumn[ao] /g) ?? []).length

  // Referente con DOS necesidades (base original): orientación del turno anterior.
  const r2 = (await turno('¿Qué me recomiendas trabajar esta semana con mi grupo?', { ...GRUPO, proposito_respuesta: 'orientacion' })).fuentes
  // Referente con UNA necesidad: Alumna Dos ya no requiere apoyo en presentación.
  const fila5 = TABLAS.seguimiento_resultados.find((f) => f.indicador_numero === 5 && f.alumno_id === 'a-dos') as Record<string, unknown>
  fila5.nivel = 'logrado'
  const r1 = (await turno('¿Qué me recomiendas trabajar esta semana con mi grupo?', { ...GRUPO, proposito_respuesta: 'orientacion' })).fuentes
  fila5.nivel = 'requiere_apoyo'

  // 1. Corrección de procedencia: consulta nueva de la misma fuente.
  const nueva = await turno('Hazme una actividad con 10 ejercicios.', { ...GRUPO, proposito_respuesta: 'actividad', referencia_turno_anterior: false }, { fuentesReferidas: r2 })
  verificar(nueva.conv === 1 && nueva.sistema.includes(DATOS) && nueva.sistema.includes('PROCEDENCIA CONFIRMADA') && !nueva.sistema.includes(AVISO_FALLO),
    '1a. Referente previo + consulta nueva válida: datos actuales inyectados y SIN la advertencia «no se pudo cargar» (antes contradictoria)')
  const otroTema = await turno('Hazme una actividad de fracciones.', { ...GENERAL, proposito_respuesta: 'actividad', referencia_turno_anterior: false }, { fuentesReferidas: r2 })
  verificar(!otroTema.sistema.includes(AVISO_FALLO) && otroTema.sistema.includes('Nunca afirmes que esos hechos fueron inventados'),
    '1b. Referente previo sin necesidad de reconstruir: solo la regla de integridad, sin advertencia')
  const fallida = await turno('Con esos resultados, hazme una actividad.', { ...GENERAL, proposito_respuesta: 'actividad', referencia_turno_anterior: true }, { fuentesReferidas: [{ ...(r2[0] as object), grupoId: 'g-ajeno' }] })
  verificar(fallida.sistema.includes(AVISO_FALLO), '1c. La advertencia sí aparece cuando se intentó reconstruir y falló')

  // A. Una necesidad: generar directo sobre ella (los resultados de un
  // proyecto confirmado no cambian: la base sigue con una sola necesidad).
  fila5.nivel = 'logrado'
  const a = await turno('Hazme una actividad con 10 ejercicios.', { ...GENERAL, proposito_respuesta: 'actividad', referencia_turno_anterior: true }, { fuentesReferidas: r1 })
  fila5.nivel = 'requiere_apoyo'
  verificar(a.conv === 1 && a.ia === 2 && a.sistema.includes(DATOS) && bloques(a.sistema) === 1 && a.sistema.includes('UNA sola necesidad (o un solo foco claro), hazla directamente sobre ella'),
    'A. Una necesidad (Alumno Uno, escritura): evidencia de un solo alumno + instrucción de generarla directamente (Nivel0 + 1)')

  // B. Dos necesidades: aclaración cerrada.
  const b = await turno('Hazme una actividad con 10 ejercicios.', { ...GENERAL, proposito_respuesta: 'actividad', referencia_turno_anterior: true }, { fuentesReferidas: r2 })
  const act = instruccionesOrientacion('actividad')
  verificar(b.conv === 1 && bloques(b.sistema) === 2 && b.sistema.includes('Necesidades compartidas: ninguna') && act.includes('pregunta en una sola frase breve solo entre las necesidades que aparecen en los datos, más una opción que las abarque a todas con tareas diferenciadas por alumno') && act.includes('nunca ofrezcas temas que no estén en los datos') && act.includes('no elijas tú ni preguntes desde cero'),
    'B. Dos necesidades: evidencia por alumno + aclaración cerrada solo entre ellas (o ambas diferenciadas); nunca temas ausentes ni pregunta desde cero')

  // C. Tema explícito: directo, sin heredar ni preguntar.
  const c = await turno('Hazme una actividad de conectores con 10 ejercicios.', { ...GENERAL, proposito_respuesta: 'actividad', referencia_turno_anterior: false }, { fuentesReferidas: r2 })
  verificar(c.conv === 1 && !c.sistema.includes(DATOS) && c.consultas('seguimiento_resultados') === 0 && act.includes('Si el docente nombró el tema, hazla de ese tema'),
    'C. Tema explícito («de conectores»): se genera de ese tema; no se reconstruye evidencia ni se pregunta')

  // D. Alcance explícito: ambas necesidades, diferenciadas por alumno.
  const d = await turno('Con esos resultados, hazme una actividad para los dos.', { ...GENERAL, proposito_respuesta: 'actividad', referencia_turno_anterior: true }, { fuentesReferidas: r2 })
  verificar(bloques(d.sistema) === 2 && act.includes('Si pide para todos o para "los dos", abarca todas las necesidades con tareas diferenciadas para cada alumno, sin mezclarlas'),
    'D. «Para los dos»: ambas necesidades reconstruidas, con tareas diferenciadas por alumno')

  // E. Tema nuevo explícito: no hereda.
  verificar(!otroTema.sistema.includes(DATOS) && otroTema.consultas('seguimiento_resultados') === 0 && !seRefiereAlTurnoAnterior('Hazme una actividad de fracciones.') && !seRefiereAlTurnoAnterior('Hazme una actividad de la Revolución Mexicana.'),
    'E. «Hazme una actividad de fracciones»: tema nuevo gana; no se reconstruye ni se heredan conectores')

  // F. Sin referente: como hoy.
  const f = await turno('Hazme una actividad con 10 ejercicios.', { ...GENERAL, proposito_respuesta: 'actividad', referencia_turno_anterior: true })
  verificar(f.conv === 1 && !f.sistema.includes(DATOS) && !f.sistema.includes('PROCEDENCIA CONFIRMADA') && f.consultas('seguimiento_resultados') === 0,
    'F. Sin referente previo: no se reconstruye nada ni hay regla de procedencia (pregunta el tema como hoy)')

  // G/H. «Hazme algo para practicarlo»: respaldo determinista aunque Nivel0 no marque la referencia.
  fila5.nivel = 'logrado'
  const g = await turno('Hazme algo para practicarlo.', { ...GENERAL, proposito_respuesta: 'actividad', referencia_turno_anterior: false }, { fuentesReferidas: r1 })
  fila5.nivel = 'requiere_apoyo'
  verificar(g.sistema.includes(DATOS) && bloques(g.sistema) === 1 && seRefiereAlTurnoAnterior('Hazme algo para practicarlo.') && seRefiereAlTurnoAnterior('¿Me ayudas a reforzarlo?'),
    'G. Un foco + «Hazme algo para practicarlo»: continúa el foco (respaldo determinista)')
  const h = await turno('Hazme algo para practicarlo.', { ...GENERAL, proposito_respuesta: 'actividad', referencia_turno_anterior: false }, { fuentesReferidas: r2 })
  verificar(h.sistema.includes(DATOS) && bloques(h.sistema) === 2 && h.sistema.includes('pregunta en una sola frase breve solo entre las necesidades'),
    'H. Varias necesidades + «practicarlo»: evidencia de ambas y aclaración cerrada')

  // Nivel0: regla 23 ampliada.
  const n0 = readFileSync('lib/clasificadorNivel0.ts', 'utf-8')
  verificar(n0.includes('También true si pide una ACCIÓN que continúa ese foco inmediato sin nombrar un tema nuevo ("hazme una actividad con 10 ejercicios", "prepárame unos ejercicios", "hazme algo para practicarlo", "hazme otra actividad sobre eso")')
    && n0.includes('Un tema NUEVO explícito siempre gana: "hazme una actividad de fracciones" o "de la Revolución Mexicana" después de hablar de evaluación → false.'),
  'N0. Regla 23: acciones generativas que continúan el foco → referencia_turno_anterior; tema nuevo explícito → false')

  verificar([nueva, otroTema, a, b, c, d, f, g, h].every((t) => t.ia <= 2), 'Costo: máximo Nivel0 + 1 conversacional en todos los casos (0 IA extra)')

  console.log(`\n${total - fallos}/${total} verificaciones correctas`)
  process.exit(fallos ? 1 : 0)
})()
