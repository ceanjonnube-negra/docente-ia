// scripts/verificar-solicitud-compuesta.ts
//
// Solicitudes COMPUESTAS (regla 32 de Nivel 0, lib/asistente/solicitudCompuesta.ts):
// un mensaje con varias solicitudes compatibles se comprende con la MISMA
// clasificación y se ejecuta con las capacidades existentes, sin otra llamada
// de IA. POST real de /api/chat con PostgREST y Anthropic simulados (mismo
// arnés que verificar-asistencia-periodo), más pruebas del contrato y del
// coordinador. Sin red ni IA real.
//   npx tsx scripts/verificar-solicitud-compuesta.ts

export {}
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
    else if (cond.startsWith('neq.')) filas = filas.filter((f) => String(valorEn(f, col)) !== cond.slice(4))
    else if (cond.startsWith('in.(')) { const vs = cond.slice(4, -1).split(',').map((v) => v.replace(/^"|"$/g, '')); filas = filas.filter((f) => vs.includes(String(valorEn(f, col)))) }
    else if (cond.startsWith('gte.')) filas = filas.filter((f) => String(valorEn(f, col)) >= cond.slice(4))
    else if (cond.startsWith('lte.')) filas = filas.filter((f) => String(valorEn(f, col)) <= cond.slice(4))
    else if (cond === 'is.null') filas = filas.filter((f) => valorEn(f, col) == null)
    else if (col === 'or') {
      // «or=(fecha.lt.X,fecha.gt.Y)»: alguna condición simple (lt/gt) se cumple.
      const partes = cond.replace(/^\(|\)$/g, '').split(',').map((x) => x.split('.'))
      filas = filas.filter((f) => partes.some(([c, op, ...v]) => { const a = String(valorEn(f, c)), b = v.join('.'); return op === 'lt' ? a < b : op === 'gt' ? a > b : false }))
    }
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
  const { extraerFuentesConfirmadas } = await import('../lib/asistente/textoFinalChat')
  const { normalizarClasificacion, formatosDelResultado } = await import('../lib/clasificadorNivel0')
  const { partesAdicionales, resolverAdicionales, textoDeAdicionales, bloqueAdicionalesParaModelo, capacidadDe } = await import('../lib/asistente/solicitudCompuesta')
  const { respuestaArchivosVersion } = await import('../lib/planeacion/archivosVersion')
  const { confirmacionFinalOperacion } = await import('../lib/asistente/confirmacionOperacion')
  const chat = await import('../app/api/chat/route')
  const { readFileSync } = await import('node:fs')
  const { join } = await import('node:path')

  const enviar = async (mensaje: string, n0: Record<string, unknown>) => {
    llamadas = []
    clasificacion = n0
    const r = await chat.POST(new Request('http://localhost/api/chat', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ mensaje, historial: [], accessToken: 'valido', userId: D, zonaHoraria: 'America/Mexico_City' }) }) as never)
    const crudo = await r.text()
    const { texto, fuentesConfirmadas } = extraerFuentesConfirmadas(crudo)
    const anthropic = llamadas.filter((l) => l.url.includes('api.anthropic.com'))
    const conversacional = anthropic.map((l) => JSON.parse(l.cuerpo || '{}') as { stream?: boolean; system?: unknown }).find((c) => c.stream)
    return { texto, fuentes: fuentesConfirmadas ?? [], ia: anthropic.length, sistema: JSON.stringify(conversacional?.system ?? ''), escrituras: llamadas.filter((l) => l.metodo !== 'GET' && l.metodo !== 'HEAD' && l.url.includes('/rest/v1/') && !l.url.includes('/rest/v1/rpc/consultar')) }
  }
  const GRUPO = { nivel_ejecucion: 1, requiere_ia: false, requiere_contexto_memoria: true }
  TABLAS = base()

  // ---------- 1. Cantidad de alumnos inscritos y faltas del mes (el caso de Production) ----------
  {
    const r = await enviar('¿Cuántos alumnos tengo inscritos en mi grupo y cuántas faltas se han registrado durante este mes?', {
      intencion_principal: 'consultar_asistencia_grupo', ...GRUPO, nivel_detalle_asistencia_grupo: 'cantidad', categoria_asistencia_grupo: 'faltas',
      solicitudes_adicionales: [{ intencion: 'consultar_asistencia_grupo', depende_de_principal: false, descripcion: '¿Cuántos alumnos tengo inscritos en mi grupo?', nivel_detalle_asistencia_grupo: 'cantidad', categoria_asistencia_grupo: 'total' }],
    })
    verificar(r.ia === 1 && r.texto.includes('No hay registros de asistencia del grupo en este mes') && r.texto.includes('El grupo tiene 3 alumnos en total.') && !r.texto.includes('No realicé'),
      `1a. «Alumnos inscritos y faltas del mes»: las DOS partes responden con datos reales, una sola llamada (Nivel 0) y ninguna parte omitida («${r.texto.replace(/\n+/g, ' ⏎ ')}»)`)
    verificar(r.escrituras.length === 0, '1b. Solo lectura: ninguna escritura en la base')
  }

  // ---------- 2. Una parte con resultados y otra sin registros ----------
  {
    const r = await enviar('¿Quién faltó el mes pasado y cuántas faltas hubo este mes?', {
      intencion_principal: 'consultar_asistencia_grupo', ...GRUPO, nivel_detalle_asistencia_grupo: 'nombres', categoria_asistencia_grupo: 'faltas', descripcion_principal: '¿Quién faltó el mes pasado?',
      solicitudes_adicionales: [{ intencion: 'consultar_asistencia_grupo', depende_de_principal: false, descripcion: '¿cuántas faltas hubo este mes?', nivel_detalle_asistencia_grupo: 'cantidad', categoria_asistencia_grupo: 'faltas' }],
    })
    const porPeriodo = r.fuentes.map((f) => (f as { periodo?: { tipo: string; desde: string } }).periodo?.desde).filter(Boolean)
    verificar(r.ia === 1 && r.texto.includes('Alumno Uno') && r.texto.includes('No hay registros de asistencia del grupo en este mes'),
      `2a. Resultados del mes pasado y «sin registros» de este mes, cada parte con SU periodo («${r.texto.replace(/\n+/g, ' ⏎ ').slice(0, 260)}»)`)
    verificar(porPeriodo.includes(mesPasado(1)) && porPeriodo.includes(esteMes(1)), `2b. Cada parte conserva su procedencia (periodos ${porPeriodo.join(', ')}) para continuar la conversación`)
  }

  // ---------- 3. Lectura + modificación de datos que requiere confirmación ----------
  {
    const r = await enviar('¿Quién faltó el mes pasado? Y márcale falta hoy a Alumno Uno', {
      intencion_principal: 'consultar_asistencia_grupo', ...GRUPO, nivel_detalle_asistencia_grupo: 'nombres', categoria_asistencia_grupo: 'faltas',
      solicitudes_adicionales: [{ intencion: 'marcar_asistencia_individual', depende_de_principal: false, descripcion: 'márcale falta hoy a Alumno Uno', estado_asistencia_solicitado: 'falta', entidades_resueltas: { alumno_id: 'a-uno', alumno_nombre_detectado: 'Alumno Uno', alumno_ambiguo: false, opciones_alumno_ambiguo: [] } }],
    })
    verificar(r.texto.includes('Alumno Uno') && r.texto.includes('«márcale falta hoy a Alumno Uno»: es un cambio en tus registros') && r.escrituras.length === 0 && !llamadas.some((l) => l.url.includes('/rpc/') && !l.url.includes('consultar')),
      '3. La consulta se responde; la modificación de datos NO se ejecuta como parte adicional (sin escrituras) y se dice por qué')
  }

  // ---------- 4. Consulta de datos seguida de una elaboración basada en ellos ----------
  {
    const r = await enviar('Revisa quién faltó el mes pasado y con eso redáctame un aviso breve para las familias', {
      intencion_principal: 'conversacion_general', nivel_ejecucion: 3, requiere_ia: true, requiere_contexto_memoria: true,
      solicitudes_adicionales: [{ intencion: 'consultar_asistencia_grupo', depende_de_principal: true, descripcion: 'quién faltó el mes pasado', nivel_detalle_asistencia_grupo: 'nombres', categoria_asistencia_grupo: 'faltas' }],
    })
    verificar(r.ia === 2 && r.sistema.includes('CONSULTAS DEL MISMO MENSAJE YA RESUELTAS POR EL SISTEMA') && r.sistema.includes('base de lo que pide') && r.sistema.includes('Alumno Uno'),
      '4a. Dependiente: la consulta se ejecuta una vez y sus datos reales entran a la MISMA llamada que redacta (Nivel 0 + 1 llamada, sin agentes)')
    verificar(r.texto.startsWith('Respuesta conversacional.') && !r.texto.includes('No realicé'), '4b. La respuesta es la elaboración; nada quedó sin atender')
  }

  // ---------- 5. Una segunda elaboración: se informa, no se omite ----------
  {
    const r = await enviar('¿Cuántas faltas hubo este mes? Y prepárame un examen de fracciones', {
      intencion_principal: 'consultar_asistencia_grupo', ...GRUPO, nivel_detalle_asistencia_grupo: 'cantidad', categoria_asistencia_grupo: 'faltas',
      solicitudes_adicionales: [{ intencion: 'conversacion_general', depende_de_principal: false, descripcion: 'prepárame un examen de fracciones', solicita_documento: true }],
    })
    verificar(r.ia === 1 && r.texto.includes('No hay registros de asistencia del grupo en este mes') && r.texto.includes('«prepárame un examen de fracciones»: preparo una elaboración por mensaje'),
      '5. Consulta respondida y la elaboración adicional informada con su motivo (ninguna parte desaparece en silencio)')
  }

  // ---------- 5b. Más solicitudes que el máximo: lo excedente se informa, nunca se ejecuta ----------
  {
    const consulta = (d: string) => ({ intencion: 'consultar_asistencia_grupo', depende_de_principal: false, descripcion: d, nivel_detalle_asistencia_grupo: 'cantidad', categoria_asistencia_grupo: 'total' })
    const r = await enviar('Dime faltas, alumnos, apoyos, documentos, planeaciones y prepárame un examen y un aviso', {
      intencion_principal: 'consultar_asistencia_grupo', ...GRUPO, nivel_detalle_asistencia_grupo: 'cantidad', categoria_asistencia_grupo: 'faltas', descripcion_principal: '¿cuántas faltas hubo este mes?',
      solicitudes_adicionales: [consulta('alumnos inscritos'), { intencion: 'consultar_apoyo', descripcion: 'quién necesita apoyo' }, { intencion: 'consultar_documentos', descripcion: 'mis documentos' }, { intencion: 'planeacion_consultar', descripcion: 'mis planeaciones', tipo_consulta_planeacion: 'listado_general' }],
      solicitudes_excedentes: ['un examen de fracciones', 'un aviso para las familias'],
    })
    verificar(r.ia === 1 && r.texto.includes('«un examen de fracciones», «un aviso para las familias» y «mis planeaciones»: tu mensaje pedía más cosas de las que atiendo en una sola respuesta') && r.escrituras.length === 0 && !llamadas.some((l) => l.url.includes('/planeaciones?')),
      `5b. Excedentes (los que indicó Nivel 0 y la 4.ª adicional recortada): se nombran como pendientes y ninguno se ejecuta; sin otra llamada de IA («${r.texto.split('No realicé')[1]?.slice(0, 200) ?? '-'}»)`)
    const n = normalizarClasificacion({ intencion_principal: 'conversacion_general', solicitudes_excedentes: ['  un   examen  ', 'x'.repeat(80), 7 as never, 'a', 'b'] } as never)
    verificar(JSON.stringify(n.solicitudes_excedentes) === JSON.stringify(['un examen', 'x'.repeat(40), 'y otras más']) && textoDeAdicionales({ respuestas: [], fuentes: [], pendientes: [] }) === '', '5c. Etiquetas excedentes acotadas: breves, sin valores inválidos y, si son muchas, «y otras más»')
    const simple = await enviar('¿Cuántas faltas hubo este mes?', { intencion_principal: 'consultar_asistencia_grupo', ...GRUPO, nivel_detalle_asistencia_grupo: 'cantidad', categoria_asistencia_grupo: 'faltas', solicitudes_excedentes: [] })
    verificar(!simple.texto.includes('No realicé'), '5d. Sin excedentes: nada que informar')
    const tres = normalizarClasificacion({ intencion_principal: 'conversacion_general', solicitudes_excedentes: ['a', 'b', 'c'], mas_excedentes: true } as never)
    const r2 = await resolverAdicionales([], async () => null, tres.solicitudes_excedentes)
    verificar(JSON.stringify(tres.solicitudes_excedentes) === JSON.stringify(['a', 'b', 'c', 'y otras más']) && textoDeAdicionales(r2).includes('«a», «b», «c» y otras solicitudes que no alcancé a enumerar'),
      '5e. Nivel 0 enumera 3 e indica que hay más: el mensaje dice que existen otras no enumeradas (nunca aparenta una lista completa)')
  }

  // ---------- 6. Solicitudes simples: sin regresión ----------
  {
    const r = await enviar('¿Cuántas faltas hubo este mes?', { intencion_principal: 'consultar_asistencia_grupo', ...GRUPO, nivel_detalle_asistencia_grupo: 'cantidad', categoria_asistencia_grupo: 'faltas' })
    verificar(r.ia <= 1 && r.texto.startsWith('No hay registros de asistencia del grupo en este mes') && !r.texto.includes('No realicé') && !r.texto.includes('\n\n'), '6a. Consulta simple: la misma respuesta de siempre (incluso sin IA, por la consulta canónica), sin agregados')
    const c = await enviar('Dame una idea para repasar fracciones', { intencion_principal: 'conversacion_general', nivel_ejecucion: 3, requiere_ia: true, requiere_contexto_memoria: true })
    verificar(c.ia === 2 && !c.sistema.includes('CONSULTAS DEL MISMO MENSAJE') && c.texto.startsWith('Respuesta conversacional.'), '6b. Conversación simple: sin bloque de consultas adicionales')
  }

  // ---------- 7. Contrato de Nivel 0 (normalización determinista) ----------
  {
    const n = normalizarClasificacion({
      intencion_principal: 'consultar_asistencia_grupo', categoria_asistencia_grupo: 'faltas', nivel_detalle_asistencia_grupo: 'cantidad',
      solicitudes_adicionales: [
        { intencion: 'consultar_asistencia_grupo', depende_de_principal: false, descripcion: 'repite', campos: {}, categoria_asistencia_grupo: 'faltas', nivel_detalle_asistencia_grupo: 'cantidad' },
        { intencion: 'inventada', depende_de_principal: false, descripcion: 'x' },
        { intencion: 'consultar_apoyo', depende_de_principal: 'si', descripcion: 'quién necesita apoyo', solicitudes_adicionales: [{ intencion: 'consultar_documentos' }], campo_desconocido: 1 },
        { intencion: 'consultar_documentos', descripcion: 'a' }, { intencion: 'planeacion_consultar', descripcion: 'b' }, { intencion: 'consultar_calendario', descripcion: 'c' }, { intencion: 'consultar_incidencias_alumno', descripcion: 'd' },
      ],
    } as never)
    const a = n.solicitudes_adicionales ?? []
    verificar(a.length === 3 && a[0].intencion === 'consultar_apoyo' && a[0].depende_de_principal === false && !('solicitudes_adicionales' in a[0].campos) && !('campo_desconocido' in a[0].campos),
      '7a. Adicionales válidas: sin repetir la principal, sin intenciones inventadas, sin anidar, solo campos del contrato y máximo 3')
    verificar(normalizarClasificacion({ intencion_principal: 'conversacion_general' } as never).solicitudes_adicionales?.length === 0, '7b. Solicitud simple: compatible (sin adicionales)')
    verificar(formatosDelResultado({ formato_documento_activo: 'word', formatos_documento: ['pdf', 'word', 'pdf', 'docx' as never] }).join() === 'word,pdf' && formatosDelResultado({ formato_documento_activo: null, formatos_documento: ['pdf'] }).length === 0,
      '7c. Formatos del mismo resultado: el principal primero, sin repetir ni inválidos; sin formato principal, ninguno')
    const partes = partesAdicionales(normalizarClasificacion({ intencion_principal: 'editar_documento_activo', formato_documento_activo: 'pdf', alcance_edicion: { cambios: [{ operacion: 'sustituir', objetivo: ['R2'] }] }, solicitudes_adicionales: [{ intencion: 'consultar_asistencia_grupo', descripcion: 'x', categoria_asistencia_grupo: 'total' }, { intencion: 'registrar_incidencia', descripcion: 'y' }, { intencion: 'planeacion_generar', accion_planeacion_generar: 'aprobar', descripcion: 'z' }] } as never))
    const interfaz = partesAdicionales(normalizarClasificacion({ intencion_principal: 'conversacion_general', solicitudes_adicionales: [{ intencion: 'navegar_lista_filtrada', descripcion: 'w' }] } as never))
    verificar(partes.map((p) => p.capacidad).join() === 'consulta,escritura,escritura' && interfaz[0]?.capacidad === 'interfaz' && partes[0].clasificacion.formato_documento_activo === null && partes[0].clasificacion.alcance_edicion === null,
      '7d. Cada parte con su capacidad (aprobar = escritura) y sin heredar el formato ni el alcance de la principal')
    verificar(capacidadDe({ intencion_principal: 'planeacion_generar', accion_planeacion_generar: 'crear' }) === 'generativa', '7e. Una elaboración es generativa')
    const { clasificacionAjustePlaneacion } = await import('../lib/clasificadorNivel0')
    const conAdicional = normalizarClasificacion({ intencion_principal: 'editar_documento_activo', descripcion_principal: 'cambia la sesión 2', solicitudes_adicionales: [{ intencion: 'consultar_asistencia_grupo', descripcion: 'faltas de hoy', categoria_asistencia_grupo: 'faltas' }] } as never)
    const ajuste = clasificacionAjustePlaneacion(conAdicional)
    verificar(ajuste.solicitudes_adicionales?.length === 1 && ajuste.descripcion_principal === 'cambia la sesión 2', '7f. Convertir la principal en ajuste de planeación conserva las demás solicitudes del mensaje (nunca se pierden en silencio)')
  }

  // ---------- 8. Coordinador: una ejecución por consulta y fallo parcial ----------
  {
    let ejecuciones = 0
    const partes = partesAdicionales(normalizarClasificacion({ intencion_principal: 'conversacion_general', solicitudes_adicionales: [
      { intencion: 'consultar_asistencia_grupo', descripcion: 'faltas de hoy', categoria_asistencia_grupo: 'faltas' },
      { intencion: 'consultar_apoyo', descripcion: 'quién necesita apoyo' },
      { intencion: 'registrar_asistencia', descripcion: 'pasa lista' },
    ] } as never))
    const r = await resolverAdicionales(partes, async (c) => { ejecuciones++; if (c.intencion_principal === 'consultar_apoyo') throw new Error('falla simulada'); return { texto: 'Hoy faltaron 2.' } })
    verificar(ejecuciones === 2 && r.respuestas.length === 1 && r.pendientes.length === 2 && r.pendientes[0].includes('no pude consultarlo') && r.pendientes[1].includes('es un cambio en tus registros'),
      '8a. Cada consulta se ejecuta UNA vez; la que falla se informa sin afectar a la otra; la escritura nunca se ejecuta')
    const t = textoDeAdicionales(r)
    verificar(t.startsWith('Hoy faltaron 2.') && t.includes('No realicé todo lo que pediste:\n- «quién necesita apoyo»'), '8b. Texto para el docente: respuestas y, aparte, lo no realizado con su motivo')
    verificar(bloqueAdicionalesParaModelo({ respuestas: [{ descripcion: 'faltas', texto: 'Hoy faltaron 2.', depende: true }], fuentes: [], pendientes: [] }).includes('faltas (base de lo que pide)'), '8c. Bloque para el modelo: distingue los datos base de las respuestas a incluir')
  }

  // ---------- 9. Varios formatos de una misma versión (sin IA) ----------
  {
    const archivo = (formato: 'word' | 'pdf') => ({ tipo: 'archivo' as const, formato, numero: 2, generado: true, archivo: { nombre: `P.${formato === 'word' ? 'docx' : 'pdf'}`, url: 'https://x', urlVer: 'https://v', archivoId: `id-${formato}` } })
    const dos = respuestaArchivosVersion([archivo('word'), archivo('pdf')])
    verificar(dos.startsWith('Aquí están el Word y el PDF de la versión 2.') && (dos.match(/\[\[DOCUMENTO_ARCHIVO:/g) ?? []).length === 2, '9a. Word y PDF de la versión 2 en una sola respuesta, un archivo de cada formato')
    const parcial = respuestaArchivosVersion([archivo('word'), { tipo: 'error', formato: 'pdf', numero: 2 }])
    verificar(parcial.startsWith('Aquí está el Word de la versión 2.') && parcial.includes('No pude preparar el PDF de la versión 2') && (parcial.match(/\[\[DOCUMENTO_ARCHIVO:/g) ?? []).length === 1, '9b. Fallo parcial: el Word se entrega y el PDF se informa')
    verificar(respuestaArchivosVersion([archivo('pdf')]) === respuestaArchivosVersion([archivo('pdf')].slice(0, 1)) && respuestaArchivosVersion([archivo('pdf')]).startsWith('Aquí está el PDF de la versión 2.'), '9c. Un solo formato: la respuesta de siempre')
    verificar(confirmacionFinalOperacion({ resultado: 'entrega', formato: 'word', formatos: ['word', 'pdf'], documento: 'examen' }) === 'Ya tienes tu examen en Word y PDF.' && confirmacionFinalOperacion({ resultado: 'entrega', formato: 'word', documento: 'examen' }) === 'Ya tienes tu examen en Word.',
      '9d. Confirmación con varios formatos y, con uno, la de siempre')
  }

  // ---------- 10. Estructura: una sola clasificación, ejecutores existentes ----------
  {
    const ruta = readFileSync(join(__dirname, '..', 'app', 'api', 'chat', 'route.ts'), 'utf-8')
    const n0 = readFileSync(join(__dirname, '..', 'lib', 'clasificadorNivel0.ts'), 'utf-8')
    verificar(n0.includes('32. SOLICITUDES COMPUESTAS') && n0.includes('"solicitudes_adicionales": [') && n0.includes('"formatos_documento": (') && n0.includes('Una RESTRICCIÓN ("sin modificarla", "sin crear otra versión", "conserva lo demás") nunca es una solicitud'),
      '10a. El contrato de Nivel 0 describe solicitudes compuestas, formatos múltiples y que una restricción nunca es una orden')
    verificar((ruta.match(/await clasificarNivel0\(/g) ?? []).length === 1 && ruta.includes('resolverHerramientaDeModulo(c, {') && ruta.includes("for (const f of formatosAdicionalesDelTurno)") && ruta.includes("ejecutarHerramientaDocumento(f as NonNullable<typeof tipoCaso3>, texto,"),
      '10b. Una sola clasificación; las consultas adicionales usan la herramienta de módulo existente; los formatos extra salen del MISMO texto ya redactado')
    verificar(ruta.includes('avisosDelServidor.push(adicionalesDelCierre)') && ruta.includes('respuestas: r.respuestas.filter((x) => x.depende || !produceDocumento)'),
      '10c. Con un documento, lo adicional va como comentario del mismo mensaje (nunca dentro del documento); solo los datos base entran a su elaboración')
  }

  console.log(`\n${total - fallos}/${total} verificaciones correctas`)
  process.exit(fallos ? 1 : 0)
})()
