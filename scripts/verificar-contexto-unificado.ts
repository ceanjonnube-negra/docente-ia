// Contexto académico unificado y programación escolar — sin red y sin IA
// real: relación «consulta» frente a una conversación ajena, una sola
// resolución del destino canónico del referente (consultar, derivar,
// ajustar), contrato de fechas único entre generación y ajuste, y avisos del
// servidor en el comentario solo ante una corrección comprobada. POST real de
// /api/chat con Supabase y Anthropic simulados (grupo activo 3.° A de
// primaria; planeación de 4.º pedida por el docente).
//   npx tsx scripts/verificar-contexto-unificado.ts

export {}

process.env.NEXT_PUBLIC_SUPABASE_URL = 'https://prueba.supabase.co'
process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY = 'anon-prueba'
process.env.SUPABASE_SERVICE_ROLE_KEY = 'servicio-prueba'
process.env.ANTHROPIC_API_KEY = 'prueba-sin-red'
process.env.OPENAI_API_KEY = 'prueba-sin-red'

import type { SupabaseClient } from '@supabase/supabase-js'

let fallos = 0
let total = 0
function verificar(ok: boolean, nombre: string) { total++; if (!ok) fallos++; console.info(`${ok ? '✓' : '✗'} ${nombre}`) }
let registro: string[] = []
console.log = (...a: unknown[]) => { registro.push(a.map(String).join(' ')) }
console.error = (...a: unknown[]) => { registro.push(a.map(String).join(' ')) }
console.warn = (...a: unknown[]) => { registro.push(a.map(String).join(' ')) }

const USUARIO = '00000000-0000-4000-8000-00000000000a'
const CONV = '00000000-0000-4000-8000-0000000000c1'
const GRUPO = '00000000-0000-4000-8000-0000000000a1'
const CICLO = '00000000-0000-4000-8000-0000000000e1'
const PLANEACION = '00000000-0000-4000-8000-0000000000p1'.replace('p', 'b')
const VERSION = '00000000-0000-4000-8000-0000000000d1'
const CONTENIDO_GUARDADO = ['📋 PLANEACIÓN DIDÁCTICA', '', 'Proyecto: Guardianes del agua', 'Sesión 1. El agua que tenemos', 'Sesión 2. Detectives del agua sucia: filtramos agua turbia con arena y grava.'].join('\n')
const VERSION_MOSTRADA = `${CONTENIDO_GUARDADO}\n\n_Versión 1 (vigente) · guardada el 28 de diciembre de 2026_`
const resumen = () => ['📎 RESUMEN PARA GUARDAR', 'Nombre: Guardianes del agua', 'Grupo: 4° de primaria', 'Periodo de evaluación: sin periodo configurado', 'Fecha de inicio: 2026-12-28', 'Fecha de fin: 2027-01-01',
  'Duración: 5 días efectivos', 'Propósito: cuidar el agua', 'Campos formativos: Saberes y Pensamiento Científico', 'Contenidos: El agua', 'PDA: ninguno', 'Ejes articuladores: Vida Saludable', 'Metodología: Proyectos', 'Producto final: cartel',
  'Secuencia didáctica: Día 1: agua; Día 2: filtro; Día 3: gotera; Día 4: suelos; Día 5: compromiso', 'Recursos: botellas', 'Evidencias: cartel', 'Indicadores de evaluación: uno; dos; tres; cuatro; cinco'].join('\n')
const BORRADOR = ['📋 PLANEACIÓN DIDÁCTICA', '', 'Proyecto: Guardianes del agua', 'Grado: 4° de primaria, fase 4', 'Fechas estimadas: inicio 2026-12-28, fin 2027-01-01', '', 'Sesión 1. El agua que tenemos', 'Sesión 2. Detectives del agua sucia: filtramos agua turbia con arena y grava.', 'Sesión 3. La gotera', '', '📌 CONTENIDOS Y PDA DE ESTA PLANEACIÓN', 'Fuente: Catálogo curricular de la app — pendiente de validación oficial', '', resumen(), '', 'Ya preparé la planeación. ¿Deseas corregir algo o aprobarla para guardarla?'].join('\n')
const AJUSTADO = BORRADOR.replace('con arena y grava.', 'con arena, grava y carbón.')
const EXPLICACION = 'El carbón retiene olores y colorantes; por eso el agua sale más clara.'

const json = (c: unknown, s = 200) => new Response(JSON.stringify(c), { status: s, headers: { 'content-type': 'application/json' } })
const sse = (e: { type: string }) => `event: ${e.type}\ndata: ${JSON.stringify(e)}\n\n`
type Cuerpo = { stream?: boolean; messages: { role: string; content: unknown }[]; system?: unknown }
let nivel0: string[] = []
let fragmentos: string[] = []
let llamadas: Cuerpo[] = []
let rest: string[] = []
let referenciaGuardada: unknown = null
const CONTEXTO_CLIENTE = 'Nombre: Docente de Prueba\nEscuela: Primaria Benito Juárez\nMunicipio: Hermosillo\nEstado: Sonora\n\nPantalla actual: chat\nAlumno seleccionado: Ana López Pérez'
const clasif = (o: Record<string, unknown>) => JSON.stringify({ nivel_ejecucion: 3, requiere_ia: true, requiere_contexto_memoria: true, ...o })

globalThis.fetch = (async (entrada: RequestInfo | URL, init?: RequestInit) => {
  const url = typeof entrada === 'string' ? entrada : entrada instanceof URL ? entrada.href : entrada.url
  const objeto = new Headers(init?.headers).get('accept')?.includes('vnd.pgrst.object') ?? false
  const metodo = (init?.method ?? 'GET').toUpperCase()
  if (url.includes('/auth/v1/user')) return json({ id: USUARIO, aud: 'authenticated', role: 'authenticated', email: 'a@prueba.mx', app_metadata: {}, user_metadata: {}, created_at: '2026-01-01T00:00:00Z' })
  if (url.includes('api.anthropic.com')) {
    const cuerpo = JSON.parse(String(init?.body)) as Cuerpo
    llamadas.push(cuerpo)
    if (!cuerpo.stream) return json({ id: 'm', type: 'message', role: 'assistant', model: 'claude-sonnet-5-6', content: [{ type: 'text', text: nivel0.shift() ?? clasif({ intencion_principal: 'conversacion_general' }) }], stop_reason: 'end_turn', usage: { input_tokens: 1, output_tokens: 1 } })
    const eventos = [
      { type: 'message_start', message: { id: 'm', type: 'message', role: 'assistant', model: 'claude-sonnet-5-6', content: [], stop_reason: null, stop_sequence: null, usage: { input_tokens: 1, output_tokens: 1 } } },
      { type: 'content_block_start', index: 0, content_block: { type: 'text', text: '' } },
      ...fragmentos.map((t) => ({ type: 'content_block_delta', index: 0, delta: { type: 'text_delta', text: t } })),
      { type: 'content_block_stop', index: 0 },
      { type: 'message_delta', delta: { stop_reason: 'end_turn', stop_sequence: null }, usage: { output_tokens: 3 } },
      { type: 'message_stop' },
    ]
    return new Response(eventos.map(sse).join(''), { headers: { 'content-type': 'text/event-stream' } })
  }
  if (url.includes('api.openai.com')) return json({ error: { message: 'sin red' } }, 400)
  if (url.includes('prueba.supabase.co')) {
    const tabla = url.match(/\/rest\/v1\/(?:rpc\/)?([a-z_]+)/)?.[1] ?? '-'
    rest.push(`${metodo} ${tabla}`)
    if (tabla === 'conversaciones_chat') { const f = { id: CONV, docente_id: USUARIO, grupo_contexto_version: 0, grupo_id: GRUPO, eliminada_en: null, documento_activo: null, planeacion_activa: referenciaGuardada, accion_pendiente: null }; return json(objeto ? f : [f]) }
    if (tabla === 'grupos') { const f = { id: GRUPO, nombre_grupo: '3° A', institucion_id: null, docente_id: USUARIO, ciclo_escolar_id: CICLO, creado_en: '2026-08-01T00:00:00Z', grado: '3', grupo: 'A', nivel_educativo: 'primaria', ciclos_escolares: { activo: true } }; return json(objeto ? f : [f]) }
    if (tabla === 'mensajes_chat' && metodo === 'GET') {
      const f = { id: `${CONV}:msg-ref`, rol: 'asistente', texto: referenteActual, contenido: {} }
      // Linaje: el pedido del docente y el documento (lecturas de lista).
      if (objeto || !url.includes('order=creado_en.asc')) return json(objeto ? f : [f])
      if (fallaLinaje) return json({ message: 'tiempo agotado' }, 500)
      return json([{ id: `${CONV}:msg-pedido`, rol: 'usuario', texto: pedidoLinaje, contenido: null }, f])
    }
    if (tabla === 'calendario_eventos') return json(calendario)
    if (tabla === 'inscripciones') return json([{ alumno_id: 'a1', alumnos: { nombre: 'Ana López Pérez', sexo: 'M' } }, { alumno_id: 'a2', alumnos: { nombre: 'Beto Ruiz Soto', sexo: 'H' } }])
    if (tabla === 'planeacion_versiones') { const f = { id: VERSION, planeacion_id: PLANEACION, numero: 1, origen: 'aprobacion', contenido: CONTENIDO_GUARDADO, documento_word_archivo_id: null, documento_pdf_archivo_id: null, creada_en: '2026-12-28T00:00:00Z', estructura: null }; return json(objeto ? f : [f]) }
    if (tabla === 'planeaciones') { const f = { id: PLANEACION, docente_id: USUARIO, grupo_id: GRUPO, nombre: 'Guardianes del agua', version: 1, estado: 'aprobada', fecha_inicio: null, fecha_fin: null, creado_en: '2026-12-28T00:00:00Z', actualizado_en: '2026-12-28T00:00:00Z' }; return json(objeto ? f : [f]) }
    if (tabla === 'perfiles_docentes') { const f = { id: USUARIO, niveles: ['primaria'], nivel: 'primaria' }; return json(objeto ? f : [f]) }
    return json(objeto ? null : [])
  }
  return json({}, 404)
}) as typeof fetch
let referenteActual = BORRADOR
let pedidoLinaje = 'Elabórame una planeación de cinco sesiones sobre el cuidado del agua para cuarto grado de primaria.'
let calendario: unknown[] = []
let fallaLinaje = false


;(async () => {
  const { extraerComentario, extraerResultadoDocumental, mensajeDeRespuesta, extraerVersionDe } = await import('../lib/asistente/textoFinalChat')
  const { prepararContextoGeneracionPlaneacion } = await import('../lib/planeacion/generarBorrador')
  const { conciliarDocumentoActivo, normalizarClasificacion } = await import('../lib/clasificadorNivel0')
  const chat = await import('../app/api/chat/route')

  async function enviar(mensaje: string, referente: string | null, historial: { role: string; content: string }[] = []) {
    llamadas = []; registro = []; rest = []
    referenteActual = referente ?? BORRADOR
    const r = await chat.POST(new Request('http://localhost/api/chat', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({
      historial, accessToken: 'valido', userId: USUARIO, conversacionId: CONV, mensaje, contexto: CONTEXTO_CLIENTE, ...(referente ? { documentoReferente: { id: 'msg-ref', texto: referente } } : {}),
    }) }) as never)
    const crudo = await r.text()
    const generacion = llamadas.find((c) => c.stream)
    const contexto = (JSON.stringify(generacion?.messages ?? '') + JSON.stringify(generacion?.system ?? '')).replace(/\\"/g, '"')
    return { crudo, mensaje: mensajeDeRespuesta(crudo), contexto, comentario: extraerComentario(crudo).comentario ?? null, sistema: JSON.stringify(generacion?.system ?? '') }
  }
  const contextoEducativo = () => registro.find((l) => l.startsWith('[CONTEXTO_EDUCATIVO]')) ?? ''
  const historialBorrador = [{ role: 'user', content: pedidoLinaje }, { role: 'assistant', content: BORRADOR }]
  const conGrupo = (sistema: string) => sistema.includes('Ana López Pérez') && sistema.includes('Alumnos inscritos activos: 2')
  const sinGrupo = (sistema: string) => !sistema.includes('Ana López Pérez') && !sistema.includes('Beto Ruiz Soto') && !sistema.includes('Alumnos inscritos activos') && !sistema.includes('Alumno seleccionado')
  const conDocente = (sistema: string) => sistema.includes('Nombre: Docente de Prueba') && sistema.includes('Escuela: Primaria Benito Juárez')

  // 1. Contrato: «consulta» es una relación válida y nunca escala a edición.
  {
    const c = normalizarClasificacion({ intencion_principal: 'editar_documento_activo', nivel_ejecucion: 4, requiere_ia: true, requiere_contexto_memoria: true, relacion_documento_activo: 'consulta' } as never)
    const conciliada = conciliarDocumentoActivo(c, true).clasificacion
    const vieja = conciliarDocumentoActivo(normalizarClasificacion({ intencion_principal: 'conversacion_general', nivel_ejecucion: 3, requiere_ia: true, requiere_contexto_memoria: true, relacion_documento_activo: 'sin_relacion' } as never), true).clasificacion
    verificar(c.relacion_documento_activo === 'consulta' && conciliada.intencion_principal === 'conversacion_general' && conciliada.relacion_documento_activo === 'consulta' && vieja.relacion_documento_activo === 'sin_relacion',
      '1. «consulta» forma parte del contrato, no autoriza editar ni entregar; «sin_relacion» se conserva (retrocompatible)')
  }

  // 2. Consulta de una planeación de 4.º con el grupo activo 3.° A: destino del referente.
  {
    nivel0 = [clasif({ intencion_principal: 'conversacion_general', relacion_documento_activo: 'consulta' })]
    fragmentos = ['Para la sesión 2, empieza con dos frascos de agua turbia.']
    const r = await enviar('Desglósame la sesión 2 y guíame para impartirla', BORRADOR, historialBorrador)
    verificar(/\[CONTEXTO_EDUCATIVO\] origen=documento nivel=primaria grado=4/.test(contextoEducativo()) && registro.some((l) => l === '[DESTINO] referente origen=linaje relacion=consulta') && r.contexto.includes('DESTINO ACADÉMICO DEL TURNO: el documento o material de este turno es para 4.º de primaria')
      && !extraerVersionDe(r.crudo).versionDe && !extraerResultadoDocumental(r.crudo).resultadoDocumental,
      '2. Consulta: el destino canónico del referente (4.º, por su linaje) es el contexto del turno; nada académico del grupo 3.° A, sin versión ni registro')
  }

  // 3. Conversación ajena al referente: contexto del grupo, sin indicación de destino.
  {
    nivel0 = [clasif({ intencion_principal: 'conversacion_general', relacion_documento_activo: 'sin_relacion' })]
    fragmentos = ['Una pausa activa de dos minutos ayuda a recuperar la atención.']
    const r = await enviar('¿Qué pausa activa me recomiendas para mañana?', BORRADOR, historialBorrador)
    verificar(!registro.some((l) => l.startsWith('[DESTINO]')) && !r.contexto.includes('DESTINO ACADÉMICO DEL TURNO') && !/origen=documento/.test(contextoEducativo()),
      '3. Conversación ajena: no usa el destino del referente ni lo indica')
  }

  // 4. Derivación: sin grado en el mensaje, el destino del referente; con grado explícito, el pedido.
  {
    nivel0 = [clasif({ intencion_principal: 'conversacion_general', relacion_documento_activo: 'deriva', solicita_documento: true })]
    fragmentos = ['📝 EXAMEN: EL FILTRO DE AGUA\n\nGrado: 4.º\n\n1. ¿Qué capa filtra primero?\na) Grava\nb) Arena\nRespuesta correcta: a)']
    const r = await enviar('Hazme un examen de tres preguntas sobre la sesión 2', BORRADOR, historialBorrador)
    verificar(/origen=documento nivel=primaria grado=4/.test(contextoEducativo()) && extraerResultadoDocumental(r.crudo).resultadoDocumental === 'documento' && !extraerVersionDe(r.crudo).versionDe,
      '4a. Material DERIVADO («deriva») sin grado en el mensaje: hereda el destino del referente (4.º); es un documento nuevo, no una versión')
    nivel0 = [clasif({ intencion_principal: 'conversacion_general', relacion_documento_activo: 'nuevo', solicita_documento: true })]
    await enviar('Hazme un examen de fracciones', BORRADOR, historialBorrador)
    verificar(/origen=grupo nivel=primaria grado=3/.test(contextoEducativo()) && !registro.some((l) => l.startsWith('[DESTINO] referente')),
      '4c. Material nuevo INDEPENDIENTE («nuevo») con el borrador activo: el contexto es el del grupo; no hereda el destino del referente')
    nivel0 = [clasif({ intencion_principal: 'conversacion_general', relacion_documento_activo: 'nuevo', solicita_documento: true })]
    const e = await enviar('Hazme ese examen pero para sexto grado de primaria', BORRADOR, historialBorrador)
    verificar(/origen=explicito nivel=primaria grado=6/.test(contextoEducativo()) && e.contexto.includes('es para 6.º de primaria'),
      '4b. Grado explícito del docente para un material nuevo: manda el pedido (6.º), igualmente sin datos del grupo incompatible')
  }

  // 5. Ajuste de un borrador histórico con fechas estimadas sin calendario: sesiones numeradas y aviso.
  {
    calendario = []
    nivel0 = [clasif({ intencion_principal: 'editar_documento_activo', nivel_ejecucion: 4, relacion_documento_activo: 'modifica' })]
    fragmentos = [AJUSTADO]
    const r = await enviar('Agrégale carbón al filtro de la sesión 2', BORRADOR, historialBorrador)
    verificar(/"programacion":"pendiente"/.test(r.contexto) && /"totalDiasEfectivos":5/.test(r.contexto) && !/"fechaInicioResuelta":"2026-12-28"/.test(r.contexto)
      && !!r.comentario?.includes('Ajusté la programación: las fechas anteriores eran estimadas'),
      '5. Ajuste de un borrador con fechas estimadas sin respaldo: no se heredan; 5 sesiones numeradas pendientes de programación y aviso en el comentario')
  }

  // 6. Conservación de fechas válidas: indicadas por el docente, o confirmadas por el calendario.
  {
    const sbFalso = (eventos: unknown[]) => ({
      auth: { getUser: async () => ({ data: { user: { id: USUARIO } }, error: null }) },
      rpc: async () => ({ data: {}, error: null }),
      from: (t: string) => { const datos = t === 'calendario_eventos' ? eventos : []; const q: object = new Proxy({}, { get: (_o, m) => m === 'then' ? (r: (v: unknown) => unknown) => Promise.resolve({ data: datos, error: null }).then(r) : m === 'maybeSingle' || m === 'single' ? async () => ({ data: null, error: null }) : () => q }); return q },
    }) as unknown as SupabaseClient
    const sesion = { docente_id: USUARIO, institucion_id: null, ciclo_escolar_id: null, grupo_activo_id: GRUPO, fecha_actual: '2026-12-29', alumnos_del_grupo_activo: [] } as never
    const base = { tema: 'agua', fechaInicio: null, fechaFin: null, duracionDias: null, duracionSemanas: null, momentoRelativo: null }
    const delDocente = await prepararContextoGeneracionPlaneacion(sbFalso([]), sesion, { ...base, heredado: { fechaInicio: '2027-01-11', fechaFin: '2027-01-15', duracionDias: 5, fechasDelDocente: true } })
    // Calendario CONFIRMADO (calendarioCanonico.ts): cobertura declarada y eventos de la misma procedencia.
    const procedencia = { tipo: 'prueba_e2e', descripcion: 'Calendario sintético de la suite' }
    const oficial = [{ fecha: '2026-08-31', fecha_fin: '2027-07-15', tipo: 'ciclo_escolar', es_sep: true, user_id: null, procedencia, titulo: 'Ciclo escolar' }, { fecha: '2026-11-16', tipo: 'festivo', es_sep: true, user_id: null, procedencia, titulo: 'Festivo' }]
    const conCalendario = await prepararContextoGeneracionPlaneacion(sbFalso(oficial), sesion, { ...base, heredado: { fechaInicio: '2027-01-11', fechaFin: '2027-01-15', duracionDias: 5, fechasDelDocente: false } })
    const inconsistente = await prepararContextoGeneracionPlaneacion(sbFalso(oficial), sesion, { ...base, heredado: { fechaInicio: '2027-01-11', fechaFin: '2027-01-12', duracionDias: 5, fechasDelDocente: false } })
    const estimadas = await prepararContextoGeneracionPlaneacion(sbFalso([]), sesion, { ...base, heredado: { fechaInicio: '2027-01-11', fechaFin: '2027-01-15', duracionDias: 5, fechasDelDocente: false } })
    verificar(delDocente.paraPrompt.programacion === 'fechas_del_docente' && delDocente.paraPrompt.fechas.fechaInicioResuelta === '2027-01-11' && delDocente.cambioProgramacion === null,
      '6a. Fechas indicadas por el docente (en el linaje): se conservan como suyas, sin aviso')
    verificar(conCalendario.paraPrompt.programacion === 'calendario' && conCalendario.paraPrompt.fechas.fechaInicioResuelta === '2027-01-11' && conCalendario.paraPrompt.fechas.fechaFinResuelta === '2027-01-15' && conCalendario.cambioProgramacion === null,
      '6b. Fechas estimadas que el calendario oficial confirma sin conflicto: se conservan, sin aviso')
    verificar(inconsistente.paraPrompt.programacion === 'calendario' && inconsistente.paraPrompt.fechas.fechaFinResuelta !== '2027-01-12' && inconsistente.cambioProgramacion === 'fechas_sin_respaldo'
      && estimadas.paraPrompt.programacion === 'pendiente' && estimadas.paraPrompt.fechas.totalDiasEfectivos === 5 && estimadas.cambioProgramacion === 'fechas_sin_respaldo',
      '6c. Fechas heredadas que no se sostienen (otra cantidad de sesiones) se recalculan; estimadas sin calendario quedan pendientes; ambas se informan')
  }

  // 7. Transparencia curricular: solo ante la corrección comprobada; sin avisos rutinarios.
  {
    calendario = []
    nivel0 = [clasif({ intencion_principal: 'editar_documento_activo', nivel_ejecucion: 4, relacion_documento_activo: 'modifica' })]
    fragmentos = [AJUSTADO, '\n@@COMENTARIO@@\nEl carbón retiene olores.']
    const r = await enviar('Agrégale carbón y explícame por qué', BORRADOR, historialBorrador)
    verificar(!!r.comentario && r.comentario.startsWith('El carbón retiene olores.') && r.comentario.includes('Actualicé la sección de contenidos y PDA') && !r.mensaje?.texto.includes('Actualicé la sección'),
      '7a. Sección curricular del grupo incompatible corregida: se informa en el comentario (junto al que pidió el docente), nunca en el documento')
    // Planeación del grupo (sin destino distinto ni fechas que corregir): ningún aviso.
    pedidoLinaje = 'Elabórame una planeación de cinco sesiones sobre el cuidado del agua.'
    const propio = BORRADOR.replace('Grado: 4° de primaria, fase 4', 'Grado: 3° de primaria, fase 4').replace('Fechas estimadas: inicio 2026-12-28, fin 2027-01-01', '').replace('Fecha de inicio: 2026-12-28', 'Fecha de inicio: pendiente de programación').replace('Fecha de fin: 2027-01-01', 'Fecha de fin: pendiente de programación').replace('Grupo: 4° de primaria', 'Grupo: 3.° A')
    nivel0 = [clasif({ intencion_principal: 'editar_documento_activo', nivel_ejecucion: 4, relacion_documento_activo: 'modifica' })]
    fragmentos = [propio.replace('con arena y grava.', 'con arena, grava y carbón.')]
    const p = await enviar('Agrégale carbón al filtro', propio, [{ role: 'user', content: pedidoLinaje }, { role: 'assistant', content: propio }])
    verificar(!p.comentario && !registro.some((l) => l.startsWith('[DESTINO] destino=')), '7b. Sin inconsistencia comprobada: ningún aviso del servidor')
    pedidoLinaje = 'Elabórame una planeación de cinco sesiones sobre el cuidado del agua para cuarto grado de primaria.'
  }

  // 8. Integridad: el servidor no toca las sesiones que el ajuste no modificó.
  {
    nivel0 = [clasif({ intencion_principal: 'editar_documento_activo', nivel_ejecucion: 4, relacion_documento_activo: 'modifica' })]
    fragmentos = [AJUSTADO]
    const r = await enviar('Agrégale carbón al filtro de la sesión 2', BORRADOR, historialBorrador)
    const lineas = (t: string) => t.split('\n').filter((l) => /^Sesión [13]\./.test(l))
    verificar(!!r.mensaje && JSON.stringify(lineas(r.mensaje.texto)) === JSON.stringify(lineas(BORRADOR)) && r.mensaje.texto.includes('arena, grava y carbón'),
      '8. Sesiones no modificadas: el texto canónico conserva exactamente las sesiones 1 y 3; solo cambia la sesión 2')
  }

  // 9. AISLAMIENTO real del contexto del generador (no solo una instrucción).
  {
    nivel0 = [clasif({ intencion_principal: 'conversacion_general', relacion_documento_activo: 'consulta' })]
    fragmentos = ['Para la sesión 2, empieza con dos frascos de agua turbia.']
    const consulta = await enviar('Desglósame la sesión 2', BORRADOR, historialBorrador)
    verificar(sinGrupo(consulta.sistema) && conDocente(consulta.sistema) && registro.some((l) => l.startsWith('[DESTINO] contexto del generador sin datos del grupo activo (alumnos=2 omitidos)')),
      '9a. Consulta de una planeación de 4.º con 3.° A activo: el generador no recibe rótulo, alumnos ni alumno seleccionado del grupo; sí la identidad del docente')
    nivel0 = [clasif({ intencion_principal: 'conversacion_general', relacion_documento_activo: 'deriva', solicita_documento: true })]
    fragmentos = ['📝 EXAMEN: EL FILTRO\n\n1. ¿Qué capa filtra primero?\na) Grava\nb) Arena\nRespuesta correcta: a)']
    const derivado = await enviar('Hazme un examen de la sesión 2', BORRADOR, historialBorrador)
    verificar(sinGrupo(derivado.sistema) && conDocente(derivado.sistema), '9b. Material derivado de esa planeación: mismo aislamiento')
    nivel0 = [clasif({ intencion_principal: 'conversacion_general', relacion_documento_activo: 'nuevo', solicita_documento: true })]
    const independiente = await enviar('Hazme un examen de fracciones para mi grupo', BORRADOR, historialBorrador)
    verificar(conGrupo(independiente.sistema) && independiente.sistema.includes('Alumno seleccionado: Ana López Pérez'), '9c. Material independiente para el grupo activo: el contexto del grupo se conserva')
    nivel0 = [clasif({ intencion_principal: 'conversacion_general', relacion_documento_activo: 'sin_relacion' })]
    fragmentos = ['Tienes una niña y un niño en tu grupo.']
    const alumnos = await enviar('¿Cuántas niñas y niños tengo en mi grupo?', BORRADOR, historialBorrador)
    verificar(conGrupo(alumnos.sistema), '9d. Conversación sobre los alumnos del grupo activo: el contexto del grupo se conserva')
    // Indeterminado: el linaje no se puede leer y el referente no declara grado.
    fallaLinaje = true
    const sinGrado = BORRADOR.replace('Grado: 4° de primaria, fase 4\n', '').replace('Grupo: 4° de primaria', 'Grupo: -')
    nivel0 = [clasif({ intencion_principal: 'conversacion_general', relacion_documento_activo: 'consulta' })]
    fragmentos = ['Una guía para la sesión 2.']
    const indeterminado = await enviar('Desglósame la sesión 2', sinGrado, [{ role: 'assistant', content: sinGrado }])
    fallaLinaje = false
    verificar(sinGrupo(indeterminado.sistema) && conDocente(indeterminado.sistema) && indeterminado.contexto.includes('no se pudo confirmar que corresponda al grupo activo') && registro.some((l) => l.startsWith('[DESTINO] referente origen=desconocido')),
      '9e. Destino indeterminado (linaje ilegible, sin grado declarado): también sin datos del grupo, con la indicación de destino no confirmado')
  }

  // 10. El encabezado que escribe el modelo nunca autoriza aprobar ni vincular.
  {
    const { aprobarBorradorPlaneacion } = await import('../lib/planeacion/aprobarBorrador')
    // El borrador DICE ser de 3.° A, pero el docente lo pidió para 4.º.
    const disfrazado = BORRADOR.replace('Grado: 4° de primaria, fase 4', 'Grado: 3° A de primaria').replace('Grupo: 4° de primaria', 'Grupo: 3.° A')
    const consulta = (datos: unknown, error: unknown, uno?: unknown) => { const q: object = new Proxy({}, { get: (_o, m) => m === 'then' ? (r: (v: unknown) => unknown) => Promise.resolve({ data: datos, error }).then(r) : m === 'maybeSingle' ? async () => ({ data: uno ?? null, error: null }) : () => q }); return q }
    let siguio = false
    const sb = { from: (t: string) => {
      if (t === 'conversaciones_chat') return consulta(null, null)
      if (t === 'mensajes_chat') return consulta([{ id: `${CONV}:u1`, rol: 'usuario', texto: pedidoLinaje, contenido: null }, { id: `${CONV}:b1`, rol: 'asistente', texto: disfrazado, contenido: null }], null)
      if (t === 'grupos') return consulta(null, null, { nivel_educativo: 'primaria', grado: '3', grupo: 'A' })
      siguio = true; throw new Error('sigue al guardado')
    }, rpc: () => { siguio = true; throw new Error('sigue') } } as unknown as SupabaseClient
    const sesion = { docente_id: USUARIO, institucion_id: null, ciclo_escolar_id: CICLO, grupo_activo_id: GRUPO, fecha_actual: '2026-12-29', alumnos_del_grupo_activo: [], grupo_activo_grado: '3', grupo_activo_datos: { grado: '3', grupo: 'A' } } as never
    const r = await aprobarBorradorPlaneacion(sb, sesion, [{ role: 'user', content: pedidoLinaje }, { role: 'assistant', content: disfrazado }], 'sí, apruébala', CONV).catch((e: Error) => ({ ok: false as const, codigo: 'EXCEPCION', mensaje: e.message }))
    verificar(!r.ok && r.codigo === 'DESTINO_INCOMPATIBLE' && /4\.º de primaria/.test(r.mensaje) && !siguio,
      '10. Un encabezado que dice «3.° A» no autoriza: manda lo que pidió el docente (4.º) y la aprobación se detiene sin escribir')
  }

  console.info(`\n${total - fallos}/${total} verificaciones correctas`)
  process.exit(fallos ? 1 : 0)
})()
