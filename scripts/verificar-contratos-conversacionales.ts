// Contratos conversacionales transversales — sin red y sin IA real:
// resolución contextual del referente (planeación guardada: consulta y
// modificación autorizada), resultado documental declarado por el servidor,
// respuesta compuesta (documento + comentario separado), persistencia y
// reconstrucción del comentario, destino académico por linaje canónico y
// exportación sin comentario ni bloques internos. Llama al POST real de
// /api/chat y a conTurnoDuradero con Supabase y Anthropic simulados.
//   npx tsx scripts/verificar-contratos-conversacionales.ts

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
const resumen = () => ['📎 RESUMEN PARA GUARDAR', 'Nombre: Guardianes del agua', 'Grupo: 3.° A', 'Periodo de evaluación: sin periodo configurado', 'Fecha de inicio: pendiente de programación', 'Fecha de fin: pendiente de programación',
  'Duración: 5 días efectivos', 'Propósito: cuidar el agua', 'Campos formativos: Saberes y Pensamiento Científico', 'Contenidos: El agua', 'PDA: ninguno', 'Ejes articuladores: Vida Saludable', 'Metodología: Proyectos', 'Producto final: cartel',
  'Secuencia didáctica: Día 1: agua; Día 2: filtro; Día 3: gotera; Día 4: suelos; Día 5: compromiso', 'Recursos: botellas', 'Evidencias: cartel', 'Indicadores de evaluación: uno; dos; tres; cuatro; cinco'].join('\n')
const BORRADOR = ['📋 PLANEACIÓN DIDÁCTICA', '', 'Proyecto: Guardianes del agua', 'Sesión 2. Detectives del agua sucia: filtramos agua turbia con arena y grava.', '', resumen(), '', 'Ya preparé la planeación. ¿Deseas corregir algo o aprobarla para guardarla?'].join('\n')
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
    if (tabla === 'mensajes_chat' && metodo === 'GET') { const f = { id: `${CONV}:msg-ref`, rol: 'asistente', texto: referenteActual, contenido: {} }; return json(objeto ? f : [f]) }
    if (tabla === 'planeacion_versiones') { const f = { id: VERSION, planeacion_id: PLANEACION, numero: 1, origen: 'aprobacion', contenido: CONTENIDO_GUARDADO, documento_word_archivo_id: null, documento_pdf_archivo_id: null, creada_en: '2026-12-28T00:00:00Z', estructura: null }; return json(objeto ? f : [f]) }
    if (tabla === 'planeaciones') { const f = { id: PLANEACION, docente_id: USUARIO, grupo_id: GRUPO, nombre: 'Guardianes del agua', version: 1, estado: 'aprobada', fecha_inicio: null, fecha_fin: null, creado_en: '2026-12-28T00:00:00Z', actualizado_en: '2026-12-28T00:00:00Z' }; return json(objeto ? f : [f]) }
    if (tabla === 'perfiles_docentes') { const f = { id: USUARIO, niveles: ['primaria'], nivel: 'primaria' }; return json(objeto ? f : [f]) }
    return json(objeto ? null : [])
  }
  return json({}, 404)
}) as typeof fetch
let referenteActual = BORRADOR

;(async () => {
  const { extraerComentario, extraerResultadoDocumental, mensajeDeRespuesta, sinTextoFinalParcial, extraerVersionDe } = await import('../lib/asistente/textoFinalChat')
  const { documentoParaHistorial } = await import('../lib/asistente/documentos')
  const { SeparadorComentario, separarComentario, SEPARADOR_COMENTARIO } = await import('../lib/chat/comentarioDocumento')
  const { NeutralizadorProtocolo } = await import('../lib/presentacion/filtroModelo')
  const { destinoDelLinaje } = await import('../lib/planeacion/destinoAcademico')
  const { conTurnoDuradero } = await import('../lib/chat/turnosChat')
  const { diferirComentarioAlTurno } = await import('../lib/chat/contextoTurno')
  const { mensajeAFilaRemota } = await import('../lib/asistente/persistencia')
  const { extraerTextoCompletoBorrador } = await import('../lib/planeacion/extraerBorrador')
  const chat = await import('../app/api/chat/route')

  async function enviar(mensaje: string, referente: string | null, historial: { role: string; content: string }[] = []) {
    llamadas = []; registro = []; rest = []
    referenteActual = referente ?? BORRADOR
    const r = await chat.POST(new Request('http://localhost/api/chat', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({
      historial, accessToken: 'valido', userId: USUARIO, conversacionId: CONV, mensaje, ...(referente ? { documentoReferente: { id: 'msg-ref', texto: referente } } : {}),
    }) }) as never)
    const crudo = await r.text()
    const generacion = llamadas.find((c) => c.stream)
    const ultimo = generacion?.messages[generacion.messages.length - 1]?.content
    return { crudo, visible: sinTextoFinalParcial(crudo), mensaje: mensajeDeRespuesta(crudo), generacion, mensajeGenerado: typeof ultimo === 'string' ? ultimo : JSON.stringify(ultimo ?? ''), sistema: JSON.stringify(generacion?.system ?? '') }
  }

  // 1. Consulta sobre una planeación GUARDADA: Nivel0 «sin_relacion» → respuesta sobre su texto canónico.
  {
    referenciaGuardada = { esquema: 'referencia-planeacion-v1', planeacionId: PLANEACION, numero: 1, opciones: [] }
    nivel0 = [clasif({ intencion_principal: 'conversacion_general', relacion_documento_activo: 'sin_relacion' })]
    fragmentos = ['En la sesión 2, los alumnos comparan el agua antes y después del filtro.']
    const r = await enviar('¿Qué se hace en la sesión 2 y cómo la guío?', VERSION_MOSTRADA, [{ role: 'assistant', content: VERSION_MOSTRADA }])
    verificar(registro.some((l) => l.startsWith('[REFERENTE] resolución contextual tipo=guardada relacion=sin_relacion')) && registro.some((l) => /\[PLANEACION_CONSULTA\] consulta sobre la versión 1 — decidida por Nivel0/.test(l))
      && r.mensajeGenerado.includes('[Pregunta sobre la planeación guardada') && r.mensajeGenerado.includes('filtramos agua turbia con arena y grava') && !r.mensajeGenerado.includes('Devuelve el documento COMPLETO'),
      '1a. Planeación guardada: Nivel0 decide la consulta; se responde sobre su texto canónico (versión consultada), sin edición')
    verificar(!extraerVersionDe(r.crudo).versionDe && !extraerResultadoDocumental(r.crudo).resultadoDocumental && !registro.some((l) => l.includes('[PLANEACION_AJUSTE]')),
      '1b. La consulta no crea versión, ajuste ni resultado documental')
  }

  // 2. Modificación AUTORIZADA de una planeación guardada: Nivel0 decide «modifica»; ejecutor de Hito 2 (no la edición genérica).
  {
    nivel0 = [clasif({ intencion_principal: 'editar_documento_activo', nivel_ejecucion: 4, relacion_documento_activo: 'modifica', alcance_edicion: { cambios: [{ operacion: 'ampliar', objetivo: ['S2'] }] } })]
    fragmentos = [AJUSTADO]
    const r = await enviar('Agrégale carbón al filtro de la sesión 2', VERSION_MOSTRADA, [{ role: 'assistant', content: VERSION_MOSTRADA }])
    verificar(registro.some((l) => l.startsWith('[REFERENTE] resolución contextual tipo=guardada relacion=modifica')) && !registro.some((l) => l.startsWith('[REFERENTE] edición decidida por Nivel0')) && !r.mensajeGenerado.includes('Devuelve el documento COMPLETO')
      && (registro.some((l) => l.includes('[PLANEACION_AJUSTE]')) || /planeación guardada|no tengo su texto completo/.test(r.visible)),
      `2. Planeación guardada: la modificación decidida por Nivel0 va al ejecutor de Hito 2 (vigencia, base y versionado), nunca a la edición genérica (${registro.find((l) => l.includes('[PLANEACION_AJUSTE]')) ?? r.visible.slice(0, 60)})`)
    referenciaGuardada = null
  }

  // 3. Conversación sin registro documental (aunque tenga forma de documento).
  {
    nivel0 = [clasif({ intencion_principal: 'conversacion_general' })]
    fragmentos = ['📋 GUÍA PARA LA SESIÓN 2\n\nInicio: pregunta qué pasa con el agua sucia.\nDesarrollo: arma el filtro con los alumnos.']
    const r = await enviar('Guíame para impartir la sesión de filtrado', null)
    const resultado = extraerResultadoDocumental(r.crudo).resultadoDocumental
    verificar(!resultado && documentoParaHistorial(r.mensaje?.texto ?? '', { resultadoDocumental: resultado }) === null,
      '3. Acompañamiento con forma de documento: sin resultado documental declarado, no se registra en el historial de documentos')
  }

  // 4. Material NUEVO en texto: intención (Nivel0) + generación completa con estructura → resultado declarado y registro.
  {
    nivel0 = [clasif({ intencion_principal: 'conversacion_general', solicita_documento: true })]
    fragmentos = ['📝 EXAMEN: EL CUIDADO DEL AGUA\n\nNombre: ____________\n\n1. ¿Qué filtra mejor el agua?\na) Arena\nb) Papel\nRespuesta correcta: a)']
    const r = await enviar('Hazme un examen de tres preguntas sobre el cuidado del agua', null)
    const resultado = extraerResultadoDocumental(r.crudo).resultadoDocumental
    const doc = documentoParaHistorial(r.mensaje?.texto ?? '', { resultadoDocumental: resultado })
    verificar(resultado === 'documento' && doc?.origen === 'texto' && doc.contenido.startsWith('📝 EXAMEN') && registro.some((l) => l === '[DOCUMENTO] resultado=documento intencion=documento'),
      '4a. Material nuevo en texto: el servidor declara el resultado documental y se registra sin pedir archivo')
    nivel0 = [clasif({ intencion_principal: 'conversacion_general', solicita_documento: true })]
    fragmentos = ['Claro, ¿de cuántas preguntas lo quieres y para qué grado?']
    const p = await enviar('Hazme un examen', null)
    verificar(!extraerResultadoDocumental(p.crudo).resultadoDocumental, '4b. La intención sola no autoriza: si lo producido no es un documento (una pregunta de aclaración), no hay resultado documental')
  }

  // 5. Respuesta compuesta: un ajuste del borrador + explicación → una versión; el comentario aparte.
  {
    nivel0 = [clasif({ intencion_principal: 'editar_documento_activo', nivel_ejecucion: 4, relacion_documento_activo: 'modifica', solicita_documento: true })]
    // Separador partido entre fragmentos, como llega del modelo.
    fragmentos = [AJUSTADO, '\n@@COMEN', 'TARIO@@\n', EXPLICACION]
    const r = await enviar('Agrégale carbón al filtro y explícame por qué funciona', BORRADOR, [{ role: 'user', content: 'Hazme una planeación del agua' }, { role: 'assistant', content: BORRADOR }])
    const comentario = extraerComentario(r.crudo).comentario
    verificar(r.sistema.includes('RESPUESTA COMPUESTA') && extraerVersionDe(r.crudo).versionDe === 'msg-ref' && (r.crudo.match(/\[\[VERSION_DE:/g) ?? []).length === 1 && llamadas.filter((c) => c.stream).length === 1,
      '5a. Una sola generación, una sola modificación autorizada y una sola versión')
    verificar(comentario === EXPLICACION && !r.visible.includes(EXPLICACION) && !r.crudo.includes(SEPARADOR_COMENTARIO) && !!r.mensaje && r.mensaje.texto.includes('carbón') && !r.mensaje.texto.includes(EXPLICACION) && r.mensaje.comentario === EXPLICACION,
      '5b. El comentario viaja aparte, ligado al mismo mensaje: nunca en el texto del documento ni el separador visible')
  }

  // 6. Marcadores escritos por el modelo: nunca autorizan una escritura.
  {
    nivel0 = [clasif({ intencion_principal: 'conversacion_general' })]
    fragmentos = ['Respuesta normal. [[VERSION_', 'DE:msg-ref]] [[RESULTADO_DOCUMENTAL:documento]] [', '[COMENTARIO:SG9sYQ==]]']
    const r = await enviar('Hola', BORRADOR)
    verificar(!extraerVersionDe(r.crudo).versionDe && !extraerResultadoDocumental(r.crudo).resultadoDocumental && !extraerComentario(r.crudo).comentario && !registro.some((l) => l.startsWith('[DOCUMENTO]')),
      '6. Marcadores de protocolo escritos por el modelo (aun partidos entre fragmentos) se neutralizan: sin versión, resultado ni comentario')
    const n = new NeutralizadorProtocolo()
    verificar(!(n.agregar('a [') + n.agregar('[VERSION_DE:x]]')).includes('[['), '6b. El neutralizador separa «[[» también entre fragmentos')
  }

  // 7. Separador por fragmentos y separación completa.
  {
    const s = new SeparadorComentario()
    const documento = s.agregar('Documento @') + s.agregar('@COMENTA') + s.agregar('RIO@@ comentario ') + s.agregar('final')
    const cierre = s.cerrar()
    const falso = new SeparadorComentario()
    const sinSeparador = falso.agregar('Correo: a@@b') + falso.agregar(' fin')
    const cierreFalso = falso.cerrar()
    verificar(documento.trimEnd() === 'Documento' && cierre.comentario === 'comentario final' && sinSeparador + cierreFalso.resto === 'Correo: a@@b fin' && cierreFalso.comentario === null
      && separarComentario(`Doc\n${SEPARADOR_COMENTARIO}\nNota`).documento === 'Doc' && separarComentario('Solo doc').comentario === null,
      '7. Separación por fragmentos: retiene un inicio posible del separador y devuelve lo que no lo era al documento')
  }

  // 8. Persistencia (turno duradero) y reconstrucción al reabrir.
  {
    const llamadasServidor: Record<string, unknown>[] = []
    let rechazar = false
    const deps = {
      clienteDocente: () => ({ rpc: async () => ({ data: { resultado: 'adquirido', turno: { id: 'f0000000-0000-4000-8000-000000000001', estado: 'generating' }, ejecucion_id: 'e0000000-0000-4000-8000-000000000001' }, error: null }) }) as unknown as SupabaseClient,
      clienteServidor: () => ({ rpc: async (nombre: string, args: Record<string, unknown>) => {
        if (nombre === 'completar_turno_chat') { llamadasServidor.push(args); if (rechazar && (args.p_contenido as { comentario?: string } | null)?.comentario) return { data: null, error: { message: 'contenido no válido' } } }
        return { data: { resultado: 'completado', turno: { id: 'f0000000-0000-4000-8000-000000000001', mensaje_asistente_id: `${CONV}:turno-1` } }, error: null }
      } }) as unknown as SupabaseClient,
      despues: (t: () => Promise<unknown>) => { tareas.push(t()) },
    }
    const tareas: Promise<unknown>[] = []
    const procesar = async () => {
      diferirComentarioAlTurno(EXPLICACION)
      return new Response(`${AJUSTADO}\n\n[[COMENTARIO:${Buffer.from(EXPLICACION, 'utf-8').toString('base64')}]]`)
    }
    const peticion = () => new Request('http://local/api/chat', { method: 'POST', body: JSON.stringify({ mensaje: 'x', accessToken: 't', conversacionId: CONV, requestId: 'req-comentario-1', mensajeUsuarioId: `${CONV}:msg-1`, protocoloTurno: 1 }) })
    await (await conTurnoDuradero(peticion(), procesar, deps as never)).text()
    await Promise.all(tareas)
    const c = llamadasServidor[0]
    const contenido = c?.p_contenido as { comentario?: string } | null
    verificar(!!c && contenido?.comentario === EXPLICACION && String(c.p_texto_final).includes('carbón') && !String(c.p_texto_final).includes(EXPLICACION),
      '8a. Turno duradero: el comentario se guarda con el MISMO mensaje (contenido.comentario), fuera de su texto')
    llamadasServidor.length = 0; tareas.length = 0; rechazar = true
    await (await conTurnoDuradero(new Request('http://local/api/chat', { method: 'POST', body: JSON.stringify({ mensaje: 'x', accessToken: 't', conversacionId: CONV, requestId: 'req-comentario-2', mensajeUsuarioId: `${CONV}:msg-2`, protocoloTurno: 1 }) }), procesar, deps as never)).text()
    await Promise.all(tareas)
    verificar(llamadasServidor.length === 2 && !(llamadasServidor[1].p_contenido as { comentario?: string } | null)?.comentario && registro.some((l) => l.startsWith('[TURNO] comentario rechazado al guardar')),
      '8b. Base sin la migración del comentario: el mensaje se guarda sin él (reintento atómico) y el cliente lo conserva del marcador')
    const fila = mensajeAFilaRemota(CONV, USUARIO, { id: 'turno-1', rol: 'asistente', texto: AJUSTADO, creadoEn: 1, comentario: EXPLICACION } as never)
    const reabierto = { ...(fila.contenido ?? {}), texto: fila.texto } as { texto: string; comentario?: string }
    verificar(fila.texto === AJUSTADO && reabierto.comentario === EXPLICACION && extraerComentario(`${AJUSTADO}\n\n[[COMENTARIO:${Buffer.from(EXPLICACION, 'utf-8').toString('base64')}]]`).comentario === EXPLICACION,
      '8c. Reabrir la conversación: el mensaje se reconstruye con su documento y su comentario por separado (guardado del cliente y recuperación del turno)')
  }

  // 9. Destino académico por LINAJE canónico, con conversación intermedia.
  {
    const filas = [
      { id: `${CONV}:u1`, rol: 'usuario', texto: 'Hazme una planeación del agua para 4.º de primaria', contenido: null },
      { id: `${CONV}:b1`, rol: 'asistente', texto: BORRADOR, contenido: null },
      { id: `${CONV}:u2`, rol: 'usuario', texto: 'Desglósame la sesión 2', contenido: null },
      { id: `${CONV}:a2`, rol: 'asistente', texto: 'En la sesión 2…', contenido: null },
      { id: `${CONV}:u3`, rol: 'usuario', texto: 'Agrégale carbón al filtro', contenido: null },
      { id: `${CONV}:b2`, rol: 'asistente', texto: AJUSTADO, contenido: { versionDe: 'b1' } },
    ]
    const sb = { from: () => { const q: object = new Proxy({}, { get: (_o, m) => m === 'then' ? (r: (v: unknown) => unknown) => Promise.resolve({ data: filas, error: null }).then(r) : () => q }); return q } } as unknown as SupabaseClient
    const porId = await destinoDelLinaje(sb, CONV, { id: 'b2' })
    const porTexto = await destinoDelLinaje(sb, CONV, { texto: AJUSTADO })
    const sinVinculo = await destinoDelLinaje({ from: () => { const q: object = new Proxy({}, { get: (_o, m) => m === 'then' ? (r: (v: unknown) => unknown) => Promise.resolve({ data: filas.map((f) => ({ ...f, contenido: null })), error: null }).then(r) : () => q }); return q } } as unknown as SupabaseClient, CONV, { id: 'b2' })
    const grado = (l: Awaited<ReturnType<typeof destinoDelLinaje>>) => (l.estado === 'leido' ? l.destino?.grado ?? null : l.estado)
    const falla = await destinoDelLinaje({ from: () => { throw new Error('sin red') } } as unknown as SupabaseClient, CONV, { id: 'b2' })
    const ausente = await destinoDelLinaje(sb, CONV, { id: 'no-existe' })
    verificar(grado(porId) === 4 && porId.estado === 'leido' && porId.destino?.nivel === 'primaria' && grado(porTexto) === 4 && sinVinculo.estado === 'leido' && sinVinculo.destino === null && falla.estado === 'falla' && ausente.estado === 'no_encontrado',
      '9. Destino por el linaje canónico (versionDe → raíz y mensajes del docente que las originaron): la conversación intermedia no lo pierde; sin vínculo no se infiere del texto del modelo; distingue falla, mensaje no persistido y ausencia legítima')
  }

  // 9b. Aprobación: una falla del linaje NO equivale a ausencia de destino.
  {
    const { aprobarBorradorPlaneacion } = await import('../lib/planeacion/aprobarBorrador')
    const consulta = (datos: unknown, error: unknown) => { const q: object = new Proxy({}, { get: (_o, m) => m === 'then' ? (r: (v: unknown) => unknown) => Promise.resolve({ data: datos, error }).then(r) : m === 'maybeSingle' ? async () => ({ data: { nivel_educativo: 'primaria', grado: '3', grupo: 'A' }, error: null }) : () => q }); return q }
    let siguio = false
    const sbCon = (filas: unknown, error: unknown) => ({ from: (t: string) => { if (t === 'conversaciones_chat') return consulta(null, null); if (t === 'mensajes_chat') return consulta(filas, error); if (t === 'grupos') return consulta(null, null); siguio = true; throw new Error('sigue al guardado') }, rpc: () => { siguio = true; throw new Error('sigue') } }) as unknown as SupabaseClient
    const sesion = { docente_id: USUARIO, institucion_id: null, ciclo_escolar_id: CICLO, grupo_activo_id: GRUPO, fecha_actual: '2026-12-29', alumnos_del_grupo_activo: [], grupo_activo_grado: '3', grupo_activo_datos: { grado: '3', grupo: 'A' } } as never
    // Historial cortado por una conversación intermedia: la cadena no ve el pedido de 4.º.
    const historial = [{ role: 'user', content: 'Hazme una planeación del agua para 4.º de primaria' }, { role: 'assistant', content: BORRADOR }, { role: 'user', content: 'Desglósame la sesión 2' }, { role: 'assistant', content: 'En la sesión 2…' }, { role: 'user', content: 'Agrégale carbón' }, { role: 'assistant', content: AJUSTADO }]
    const falla = await aprobarBorradorPlaneacion(sbCon(null, { message: 'tiempo agotado' }), sesion, historial, 'sí, apruébala', CONV).catch((e: Error) => ({ ok: false as const, codigo: 'EXCEPCION', mensaje: e.message }))
    verificar(!falla.ok && falla.codigo === 'DESTINO_INCOMPATIBLE' && /No pude confirmar para qué grado/.test(falla.mensaje) && !siguio,
      '9b. Falla al recuperar el linaje y la cadena no encuentra destino: no se aprueba (desconocido ≠ compatible)')
    siguio = false
    const filas = [{ id: `${CONV}:u1`, rol: 'usuario', texto: 'Hazme una planeación del agua', contenido: null }, { id: `${CONV}:b1`, rol: 'asistente', texto: AJUSTADO, contenido: null }]
    const legitima = await aprobarBorradorPlaneacion(sbCon(filas, null), sesion, [{ role: 'user', content: 'Hazme una planeación del agua' }, { role: 'assistant', content: AJUSTADO }], 'sí, apruébala', CONV).catch((e: Error) => ({ ok: false as const, codigo: 'EXCEPCION', mensaje: e.message }))
    verificar(!legitima.ok && legitima.codigo !== 'DESTINO_INCOMPATIBLE' && siguio,
      '9c. Linaje recuperado sin destino explícito (ausencia legítima): la planeación es del grupo y la aprobación sigue a su guardado')
  }

  // 10. Exportación: sin comentario ni bloques internos.
  {
    const mensaje = mensajeDeRespuesta(`${AJUSTADO}\n\n[[COMENTARIO:${Buffer.from(EXPLICACION, 'utf-8').toString('base64')}]]`)
    const exportado = extraerTextoCompletoBorrador(mensaje?.texto ?? '')
    verificar(!!mensaje && !mensaje.texto.includes(EXPLICACION) && !exportado.includes(EXPLICACION) && !exportado.includes('RESUMEN PARA GUARDAR') && !exportado.includes('aprobarla para guardarla') && exportado.includes('carbón'),
      '10. Exportación del documento: su texto canónico, sin el comentario, el bloque interno de guardado ni la pregunta de cierre')
  }

  console.info(`\n${total - fallos}/${total} verificaciones correctas`)
  process.exit(fallos ? 1 : 0)
})()
