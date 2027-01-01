// Planeación como documento activo y destino académico — sin red y sin IA
// real. Llama al POST real de /api/chat con Supabase y Anthropic simulados
// (grupo activo 3.° A con dos alumnos y un borrador de planeación de 4.º
// como documento activo): el cliente transporta la solicitud y el referente;
// Nivel0 (simulado) decide la relación y el servidor ejecuta. Además: destino
// académico, fechas pendientes de programación y aprobación con destino.
//   npx tsx scripts/verificar-planeacion-referente.ts

export {}

process.env.NEXT_PUBLIC_SUPABASE_URL = 'https://prueba.supabase.co'
process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY = 'anon-prueba'
process.env.SUPABASE_SERVICE_ROLE_KEY = 'servicio-prueba'
process.env.ANTHROPIC_API_KEY = 'prueba-sin-red'
process.env.OPENAI_API_KEY = 'prueba-sin-red'

import { readFileSync } from 'node:fs'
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
const GRUPO = '00000000-0000-4000-8000-0000000000g1'.replace('g', 'a')
const CICLO = '00000000-0000-4000-8000-0000000000e1'
const PEDIDO = 'Elabórame una planeación de cinco sesiones sobre el cuidado del agua para cuarto grado de primaria.'
const resumen = (inicio: string, fin: string, extra = '') => ['📎 RESUMEN PARA GUARDAR', 'Nombre: Guardianes del agua', 'Grupo: 4.º de primaria', 'Periodo de evaluación: sin periodo configurado',
  `Fecha de inicio: ${inicio}`, `Fecha de fin: ${fin}`, 'Duración: 5 días efectivos', 'Propósito: cuidar el agua', 'Campos formativos: Saberes y Pensamiento Científico', 'Contenidos: El agua', 'PDA: ninguno',
  'Ejes articuladores: Vida Saludable', 'Metodología: Aprendizaje basado en proyectos', 'Producto final: cartel', 'Secuencia didáctica: Día 1: agua; Día 2: Detectives del agua sucia; Día 3: gotera; Día 4: suelos; Día 5: compromiso',
  'Recursos: botellas', 'Evidencias: cartel', `Indicadores de evaluación: uno; dos; tres; cuatro; cinco${extra}`].join('\n')
const BORRADOR = ['📋 PLANEACIÓN DIDÁCTICA', '', 'Proyecto: Guardianes del agua', 'Grado: 4.º de primaria, fase 4', '', 'Sesión 1. El agua que tenemos', 'Sesión 2. Detectives del agua sucia: filtramos agua turbia con arena y grava.', '',
  resumen('pendiente de programación', 'pendiente de programación'), '', 'Ya preparé la planeación. ¿Deseas corregir algo o aprobarla para guardarla?'].join('\n')
const AJUSTADO = BORRADOR.replace('filtramos agua turbia con arena y grava.', 'filtramos agua turbia con arena, grava y carbón, y comparamos resultados.')

const json = (c: unknown, s = 200) => new Response(JSON.stringify(c), { status: s, headers: { 'content-type': 'application/json' } })
const sse = (e: { type: string }) => `event: ${e.type}\ndata: ${JSON.stringify(e)}\n\n`
type Cuerpo = { stream?: boolean; messages: { role: string; content: unknown }[]; system?: unknown }
let nivel0: string[] = []
let generado = ''
let llamadas: Cuerpo[] = []
let rest: string[] = []
// Archivos subidos a Storage (entregas): ruta → bytes.
const subidos = new Map<string, Buffer>()
let nivelGrupo: string | null = 'primaria'
const clasif = (o: Record<string, unknown>) => JSON.stringify({ nivel_ejecucion: 3, requiere_ia: true, requiere_contexto_memoria: true, ...o })

globalThis.fetch = (async (entrada: RequestInfo | URL, init?: RequestInit) => {
  const url = typeof entrada === 'string' ? entrada : entrada instanceof URL ? entrada.href : entrada.url
  const objeto = new Headers(init?.headers).get('accept')?.includes('vnd.pgrst.object') ?? false
  const metodo = (init?.method ?? 'GET').toUpperCase()
  if (url.includes('/auth/v1/user')) return json({ id: USUARIO, aud: 'authenticated', role: 'authenticated', email: 'a@prueba.mx', app_metadata: {}, user_metadata: {}, created_at: '2026-01-01T00:00:00Z' })
  if (url.includes('api.anthropic.com')) {
    const cuerpo = JSON.parse(String(init?.body)) as Cuerpo
    llamadas.push(cuerpo)
    if (!cuerpo.stream) {
      const texto = nivel0.length ? nivel0.shift()! : clasif({ intencion_principal: 'conversacion_general' })
      return json({ id: 'm', type: 'message', role: 'assistant', model: 'claude-sonnet-5-6', content: [{ type: 'text', text: texto }], stop_reason: 'end_turn', usage: { input_tokens: 1, output_tokens: 1 } })
    }
    const eventos = [
      { type: 'message_start', message: { id: 'm', type: 'message', role: 'assistant', model: 'claude-sonnet-5-6', content: [], stop_reason: null, stop_sequence: null, usage: { input_tokens: 1, output_tokens: 1 } } },
      { type: 'content_block_start', index: 0, content_block: { type: 'text', text: '' } },
      { type: 'content_block_delta', index: 0, delta: { type: 'text_delta', text: generado } },
      { type: 'content_block_stop', index: 0 },
      { type: 'message_delta', delta: { stop_reason: 'end_turn', stop_sequence: null }, usage: { output_tokens: 3 } },
      { type: 'message_stop' },
    ]
    return new Response(eventos.map(sse).join(''), { headers: { 'content-type': 'text/event-stream' } })
  }
  if (url.includes('api.openai.com')) return json({ error: { message: 'sin red' } }, 400)
  if (url.includes('prueba.supabase.co/storage/v1/object/sign/')) return json({ signedURL: `/object/sign/${url.split('/object/sign/')[1]}?token=firma` })
  if (url.includes('prueba.supabase.co/storage/v1/object/')) {
    const cuerpo = init?.body
    const bytes = cuerpo instanceof Uint8Array ? Buffer.from(cuerpo) : cuerpo instanceof ArrayBuffer ? Buffer.from(new Uint8Array(cuerpo)) : cuerpo instanceof Blob ? Buffer.from(await cuerpo.arrayBuffer()) : Buffer.from(String(cuerpo ?? ''))
    subidos.set(url.split('/storage/v1/object/')[1].split('?')[0], bytes)
    return json({ Key: url.split('/storage/v1/object/')[1] })
  }
  if (url.includes('prueba.supabase.co')) {
    const tabla = url.match(/\/rest\/v1\/(?:rpc\/)?([a-z_]+)/)?.[1] ?? '-'
    rest.push(`${metodo} ${tabla}`)
    if (tabla === 'conversaciones_chat') { const f = { id: CONV, docente_id: USUARIO, grupo_contexto_version: 0, grupo_id: GRUPO, eliminada_en: null, documento_activo: null, planeacion_activa: null, accion_pendiente: null }; return json(objeto ? f : [f]) }
    if (tabla === 'grupos') { const f = { id: GRUPO, nombre_grupo: '3° A', institucion_id: null, docente_id: USUARIO, ciclo_escolar_id: CICLO, creado_en: '2026-08-01T00:00:00Z', grado: '3', grupo: 'A', nivel_educativo: nivelGrupo, ciclos_escolares: { activo: true } }; return json(objeto ? f : [f]) }
    if (tabla === 'mensajes_chat' && metodo === 'GET') { const f = { id: 'msg-borrador', rol: 'asistente', texto: BORRADOR, contenido: {} }; return json(objeto ? f : [f]) }
    // Registro de archivos (archivos_generados): la confirmación devuelve la fila activada.
    if (tabla === 'archivos_generados') { const f = { id: 'archivo', clase: 'conservar', estado: 'activo' }; return json(objeto ? f : [f]) }
    if (tabla === 'perfiles_docentes') { const f = { id: USUARIO, niveles: ['primaria'], nivel: 'primaria', grado: '3', grupo: 'A' }; return json(objeto ? f : [f]) }
    return json(objeto ? null : [])
  }
  return json({}, 404)
}) as typeof fetch

;(async () => {
  const { esBorradorPlaneacion, extraerResumenBorrador } = await import('../lib/planeacion/extraerBorrador')
  const { compatibilidadDestino, destinoDelBorrador, destinoExplicito } = await import('../lib/planeacion/destinoAcademico')
  const { prepararContextoGeneracionPlaneacion } = await import('../lib/planeacion/generarBorrador')
  const { aprobarBorradorPlaneacion } = await import('../lib/planeacion/aprobarBorrador')
  const { extraerVersionDe } = await import('../lib/asistente/textoFinalChat')
  const chat = await import('../app/api/chat/route')
  verificar(esBorradorPlaneacion(BORRADOR) && esBorradorPlaneacion(AJUSTADO), '0. Borrador de prueba reconocido como borrador de planeación')

  async function enviar(mensaje: string, historial = [{ role: 'user', content: PEDIDO }, { role: 'assistant', content: BORRADOR }]) {
    llamadas = []; registro = []; rest = []
    const r = await chat.POST(new Request('http://localhost/api/chat', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({
      historial, accessToken: 'valido', userId: USUARIO, conversacionId: CONV, mensaje, documentoReferente: { id: 'msg-borrador', texto: BORRADOR },
    }) }) as never)
    const texto = await r.text()
    const generacion = llamadas.find((c) => c.stream)
    const ultimo = generacion?.messages[generacion.messages.length - 1]?.content
    return { status: r.status, texto, generacion, mensajeGenerado: typeof ultimo === 'string' ? ultimo : JSON.stringify(ultimo ?? ''), versionDe: extraerVersionDe(texto).versionDe, sistema: JSON.stringify(generacion?.system ?? ''), clasificador: llamadas.find((c) => !c.stream) }
  }
  const escrituras = () => rest.filter((l) => !l.startsWith('GET') && !/ (uso_ia_chat|turnos_chat|adquirir_turno_chat|conversaciones_chat|mensajes_chat|contexto_turno)/.test(l))

  // 1. Acompañamiento de una sesión: conversación con el borrador de solo lectura.
  {
    nivel0 = [clasif({ intencion_principal: 'conversacion_general', relacion_documento_activo: 'sin_relacion' })]
    generado = 'Para la sesión 2, empieza mostrando dos frascos de agua turbia y pregunta: ¿cómo podríamos limpiarla?'
    const r = await enviar('Desglósame la segunda sesión, Detectives del agua sucia. Guíame como compañero docente para impartirla.')
    verificar(r.status === 200 && r.texto.includes('frascos de agua turbia') && !r.versionDe && !r.mensajeGenerado.includes('Devuelve el documento COMPLETO') && !r.texto.includes('DOCUMENTO_ARCHIVO'),
      '1a. Acompañamiento: el mensaje llega tal cual (sin instrucción de edición), la respuesta es conversación, sin versión nueva ni archivos')
    verificar(JSON.stringify(r.clasificador?.system ?? '').includes('DOCUMENTO ACTIVO') && !registro.some((l) => l.startsWith('[REFERENTE] ajuste del borrador') || l.includes('[NIVEL4][planeacion_generar]')) && escrituras().length === 0,
      '1b. Nivel0 recibe el documento activo y decide la relación; no se ajusta el borrador ni se escribe nada canónico')
  }

  // 2. Edición real de una sesión: Nivel0 «modifica» → ajuste del borrador, versión declarada por el servidor.
  {
    nivel0 = [clasif({ intencion_principal: 'editar_documento_activo', nivel_ejecucion: 4, relacion_documento_activo: 'modifica', alcance_edicion: { cambios: [{ operacion: 'ampliar', objetivo: ['S2'] }] } })]
    generado = AJUSTADO
    const r = await enviar('En la sesión 2 agrega carbón al filtro y una comparación de resultados.')
    verificar(registro.some((l) => l === '[REFERENTE] borrador de planeación: la modificación se atiende como ajuste del borrador') && registro.some((l) => l.includes('[NIVEL4][planeacion_generar]'))
      && r.versionDe === 'msg-borrador' && registro.some((l) => l === '[REFERENTE] ajuste del borrador activo: versión nueva declarada por el servidor'),
      `2a. Modificación del borrador activo: se atiende con el flujo de ajuste de la planeación y el servidor declara la versión nueva (versionDe=${r.versionDe ?? '-'})`)
    verificar(r.texto.includes('carbón') && !r.mensajeGenerado.includes('Devuelve el documento COMPLETO') && /INSTRUCCIONES|GENERACIÓN DE BORRADOR/.test(r.sistema + JSON.stringify(r.generacion?.messages ?? '')),
      '2b. El ajuste usa las reglas de la planeación (no el prompt de edición genérica del cliente)')
  }

  // 3. Material derivado: Nivel0 «nuevo» → documento nuevo, el borrador intacto.
  {
    nivel0 = [clasif({ intencion_principal: 'conversacion_general', relacion_documento_activo: 'nuevo' })]
    generado = '📝 EXAMEN: EL CUIDADO DEL AGUA\n\nGrado: 4.º\n\n1. ¿Qué filtra mejor el agua?\na) Arena\nb) Papel\nRespuesta correcta: a)'
    const r = await enviar('Hazme un examen de cinco preguntas sobre la sesión 2.')
    verificar(r.status === 200 && r.texto.includes('EXAMEN') && !r.versionDe && !registro.some((l) => l.startsWith('[REFERENTE] ajuste del borrador')),
      '3. Material derivado: documento nuevo sin versión del borrador (el borrador queda intacto)')
  }

  // 4. Conversación ajena a la planeación.
  {
    nivel0 = [clasif({ intencion_principal: 'conversacion_general', relacion_documento_activo: 'sin_relacion' })]
    generado = '¡Con gusto! Una pausa activa de dos minutos ayuda a recuperar la atención.'
    const r = await enviar('Oye, ¿qué me recomiendas para una pausa activa?')
    verificar(r.texto.includes('pausa activa') && !r.versionDe && !r.texto.includes('DOCUMENTO_ARCHIVO'), '4. Conversación ajena: respuesta normal, sin versión ni archivos')
  }

  // 5. Solicitud compuesta (explicar y modificar): la modificación decide la escritura, una sola versión.
  {
    nivel0 = [clasif({ intencion_principal: 'planeacion_generar', nivel_ejecucion: 4, accion_planeacion_generar: 'ajustar', relacion_documento_activo: 'modifica' })]
    generado = AJUSTADO
    const r = await enviar('Explícame por qué funciona el filtro de la sesión 2 y agrégale carbón.')
    verificar(r.versionDe === 'msg-borrador' && (r.texto.match(/\[\[VERSION_DE:/g) ?? []).length === 1 && llamadas.filter((c) => !c.stream).length === 1,
      '5. Solicitud compuesta: un solo clasificador, una sola generación y una sola versión del borrador')
  }

  // 6. Planeación para un grado distinto al del grupo activo (4.º con grupo 3.° A).
  {
    nivel0 = [clasif({ intencion_principal: 'planeacion_generar', nivel_ejecucion: 4, accion_planeacion_generar: 'crear', duracion_dias_planeacion: 5, tema_planeacion: 'cuidado del agua' })]
    generado = BORRADOR
    const r = await enviar(PEDIDO, [])
    const contexto = (JSON.stringify(r.generacion?.messages ?? '') + r.sistema).replace(/\\"/g, '"')
    verificar(registro.some((l) => /\[DESTINO\] destino=primaria:4 grupo=primaria:3:A incompatible/.test(l)) && /"destinoAcademico":\{[^}]*"grado":4/.test(contexto) && /"programacion":"pendiente"/.test(contexto) && /"contextoGrupo":null/.test(contexto),
      '6a. Otro grado: se genera directo para 4.º, sin contexto del grupo 3.° A y con fechas pendientes de programación')
    verificar(!rest.some((l) => / (contexto_grupo|calendario_eventos|periodos_evaluacion|planeaciones)$/.test(l)),
      `6b. Sin lecturas del grupo incompatible (alumnos, calendario, periodos, planeaciones previas)`)
    const archivo = r.texto.match(/\[\[DOCUMENTO_ARCHIVO:([^\]]+)\]\]/g) ?? []
    const datos = archivo.map((m) => JSON.parse(Buffer.from(m.slice(20, -2), 'base64').toString('utf-8')) as { url: string; tipoDocumento?: string })
    const { gunzipSync } = await import('node:zlib')
    const planeacion = datos.find((d) => d.url.includes('vista-previa-documento?'))
    const enlace = planeacion ? JSON.parse(gunzipSync(Buffer.from(new URL(`http://x${planeacion.url}`).searchParams.get('datos')!, 'base64url')).toString('utf-8')) as Record<string, unknown> : null
    verificar(!!enlace && !('grupoId' in enlace) && !('gradoDestino' in enlace) && !datos.some((d) => d.url.includes('vista-previa-hoja')),
      '6c. Vista previa sin grupo ni grado en el enlace (la identidad sale del turno, 20261231000005); sin hoja de evaluación del grupo incompatible')
  }

  // 7. Fechas: sin calendario confirmado, sesiones numeradas; con calendario oficial, cálculo determinista.
  {
    const sbFalso = (eventos: unknown[]) => ({
      auth: { getUser: async () => ({ data: { user: { id: USUARIO } }, error: null }) },
      rpc: async () => ({ data: { alumnos: 2 }, error: null }),
      // Consulta encadenable con cualquier filtro; resuelve las filas de la tabla.
      from: (t: string) => {
        const datos = t === 'calendario_eventos' ? eventos : []
        const q: object = new Proxy({}, { get: (_o, m) => m === 'then' ? (r: (v: unknown) => unknown) => Promise.resolve({ data: datos, error: null }).then(r)
          : m === 'maybeSingle' || m === 'single' ? async () => ({ data: null, error: null }) : () => q })
        return q
      },
    }) as unknown as SupabaseClient
    const sesion = { docente_id: USUARIO, institucion_id: null, ciclo_escolar_id: null, grupo_activo_id: GRUPO, fecha_actual: '2026-12-28', alumnos_del_grupo_activo: [] } as never
    const base = { tema: 'agua', fechaInicio: null, fechaFin: null, duracionDias: 5, duracionSemanas: null, momentoRelativo: null }
    const sin = (await prepararContextoGeneracionPlaneacion(sbFalso([]), sesion, base)).paraPrompt
    verificar(sin.programacion === 'pendiente' && sin.fechas.fechaInicioResuelta === null && sin.fechas.diasEfectivos.length === 0 && sin.fechas.totalDiasEfectivos === 5 && !sin.fechas.conflicto && sin.fechas.advertencias.some((a) => a.startsWith('Fechas pendientes de confirmación')),
      '7a. Sin calendario confirmado: 5 sesiones numeradas, sin fechas ni días efectivos, con el aviso de fechas pendientes')
    // Calendario confirmado: su cobertura y sus eventos, de la misma procedencia (calendarioCanonico.ts).
    const procedencia = { tipo: 'prueba_e2e', descripcion: 'Calendario sintético de la suite' }
    const oficial = [{ fecha: '2026-08-31', fecha_fin: '2027-07-15', tipo: 'ciclo_escolar', es_sep: true, user_id: null, procedencia, titulo: 'Ciclo escolar' }, { fecha: '2026-12-21', fecha_fin: '2027-01-08', tipo: 'vacaciones', es_sep: true, user_id: null, procedencia, titulo: 'Vacaciones' }]
    const con = (await prepararContextoGeneracionPlaneacion(sbFalso(oficial), sesion, base)).paraPrompt
    verificar(con.programacion === 'calendario' && !!con.fechas.fechaInicioResuelta && con.fechas.diasEfectivos.length === 5, `7b. Con calendario oficial: cálculo determinista de siempre (${con.fechas.fechaInicioResuelta} → ${con.fechas.fechaFinResuelta})`)
    const docente = (await prepararContextoGeneracionPlaneacion(sbFalso([]), sesion, { ...base, fechaInicio: '2027-01-11', fechaFin: '2027-01-15', duracionDias: null })).paraPrompt
    verificar(docente.programacion === 'fechas_del_docente' && docente.fechas.fechaInicioResuelta === '2027-01-11' && docente.fechas.advertencias.some((a) => a.startsWith('Fechas estimadas')),
      '7c. Fechas dadas por el docente sin calendario: se respetan como estimadas')
    const r = extraerResumenBorrador([{ role: 'assistant', content: BORRADOR }])
    const mixto = extraerResumenBorrador([{ role: 'assistant', content: BORRADOR.replace('Fecha de fin: pendiente de programación', 'Fecha de fin: 2027-01-15') }])
    verificar(!!r && r.fechaInicio === null && r.fechaFin === null && r.duracionDias === 5 && mixto === null,
      '7d. Resumen con fechas pendientes: se guarda sin fechas; una sola fecha pendiente no es un resumen válido')
  }

  // 8. Destino académico del borrador y aprobación.
  {
    const historial = [{ role: 'user', content: PEDIDO }, { role: 'assistant', content: BORRADOR }, { role: 'user', content: 'En la sesión 2 agrega carbón' }, { role: 'assistant', content: AJUSTADO }]
    const d = destinoDelBorrador(historial)
    const g = (nivel: 'primaria' | 'secundaria' | null, grado: number | null, letra: string | null = 'A') => ({ nivel, grado, letra })
    verificar(d?.grado === 4 && compatibilidadDestino(d, g('primaria', 3)) === 'incompatible' && compatibilidadDestino(d, g('primaria', 4)) === 'compatible' && compatibilidadDestino(null, g('primaria', 3)) === 'compatible'
      && destinoExplicito('Hazla para tercer grado')?.grado === 3 && destinoDelBorrador([{ role: 'user', content: 'Hazme una planeación del agua' }, { role: 'assistant', content: BORRADOR }]) === null,
      '8a. Destino del borrador: el grado que pidió el docente en la cadena de solicitudes (no el texto del modelo); sin grado explícito, el del grupo')
    let escrito = false
    // Solo se permite leer la identidad registrada del grupo; cualquier otra
    // lectura o escritura marca que la aprobación siguió a su guardado.
    let identidad: Record<string, unknown> = { nivel_educativo: 'primaria', grado: '3', grupo: 'A' }
    const sbAprobacion = { from: (t: string) => {
      // Lecturas permitidas: la metadata de ajustes de la conversación (sin ajustes).
      if (t === 'conversaciones_chat') { const q: object = new Proxy({}, { get: (_o, m) => m === 'maybeSingle' ? async () => ({ data: null, error: null }) : () => q }); return q }
      // Linaje canónico sin filas legibles: se usa la cadena del historial.
      if (t === 'mensajes_chat') { const q: object = new Proxy({}, { get: (_o, m) => m === 'then' ? (r: (v: unknown) => unknown) => Promise.resolve({ data: null, error: { message: 'sin datos' } }).then(r) : () => q }); return q }
      if (t === 'grupos') { const q: object = new Proxy({}, { get: (_o, m) => m === 'maybeSingle' ? async () => ({ data: identidad, error: null }) : () => q }); return q }
      escrito = true; throw new Error('no debe leer ni escribir')
    }, rpc: () => { escrito = true; throw new Error('no debe escribir') } } as unknown as SupabaseClient
    const sesion3 = { docente_id: USUARIO, institucion_id: null, ciclo_escolar_id: CICLO, grupo_activo_id: GRUPO, fecha_actual: '2026-12-28', alumnos_del_grupo_activo: [], grupo_activo_grado: '3', grupo_activo_datos: { grado: '3', grupo: 'A' } } as never
    const bloqueado = await aprobarBorradorPlaneacion(sbAprobacion, sesion3, [...historial, { role: 'user', content: 'sí, apruébala' }].slice(0, 4), 'sí, apruébala', CONV).catch((e: Error) => ({ ok: false as const, codigo: 'EXCEPCION', mensaje: e.message }))
    verificar(!bloqueado.ok && bloqueado.codigo === 'DESTINO_INCOMPATIBLE' && !escrito && /4\.º de primaria/.test(bloqueado.mensaje) && /3\.º A/.test(bloqueado.mensaje),
      `8b. Aprobar en un grupo incompatible: se detiene antes de leer o escribir y pide resolver el destino («${!bloqueado.ok ? bloqueado.mensaje.slice(0, 70) : ''}…»)`)
    identidad = { nivel_educativo: 'primaria', grado: '4', grupo: 'B' }
    const sesion4 = { ...(sesion3 as object), grupo_activo_grado: '4', grupo_activo_datos: { grado: '4', grupo: 'B' } } as never
    const compatible = await aprobarBorradorPlaneacion(sbAprobacion, sesion4, historial, 'sí, apruébala', CONV).catch((e: Error) => ({ ok: false as const, codigo: 'EXCEPCION', mensaje: e.message }))
    verificar(!compatible.ok && compatible.codigo !== 'DESTINO_INCOMPATIBLE' && escrito,
      '8c. Destino compatible (grupo de 4.º): la aprobación sigue a su flujo de guardado de siempre')
  }

  // 10. Identidad académica: nivel, grado y grupo; la fase sola no demuestra compatibilidad.
  {
    const g = (nivel: 'primaria' | 'secundaria' | null, grado: number | null, letra: string | null = 'A') => ({ nivel, grado, letra })
    const sec3 = destinoExplicito('Hazme una planeación de ecosistemas para tercero de secundaria')
    const fase4 = { nivel: 'primaria' as const, grado: null, fase: 4 }
    const soloNivel = destinoExplicito('Una planeación del agua para primaria')
    const cuartoB = destinoExplicito('planeación para 4.º B de primaria')
    verificar(sec3?.nivel === 'secundaria' && sec3.grado === 3 && compatibilidadDestino(sec3, g('primaria', 3)) === 'incompatible' && compatibilidadDestino(sec3, g('secundaria', 3)) === 'compatible',
      '10a. Mismo número de grado en otro nivel (3.º de secundaria frente a 3.° A de primaria): incompatible')
    verificar(compatibilidadDestino(fase4, g('primaria', 3)) === 'indeterminado' && compatibilidadDestino(fase4, g('primaria', 4)) === 'indeterminado' && soloNivel?.nivel === 'primaria' && soloNivel.grado === null && compatibilidadDestino(soloNivel, g('primaria', 3)) === 'indeterminado',
      '10b. Solo la fase curricular o solo el nivel: no demuestran compatibilidad con ningún grupo (indeterminado)')
    verificar(cuartoB?.letra === 'B' && compatibilidadDestino(cuartoB, g('primaria', 4, 'A')) === 'incompatible' && compatibilidadDestino(cuartoB, g('primaria', 4, 'B')) === 'compatible' && compatibilidadDestino(cuartoB, g(null, 4, 'B')) === 'indeterminado',
      '10c. Grupo indicado (4.º B): otra letra es incompatible; un grupo sin nivel registrado no se puede confirmar')
    const historial = [{ role: 'user', content: 'Hazme una planeación de ecosistemas para tercero de secundaria' }, { role: 'assistant', content: BORRADOR }]
    let leidas = 0
    const sb = { from: (t: string) => { if (t === 'conversaciones_chat') { const q: object = new Proxy({}, { get: (_o, m) => m === 'maybeSingle' ? async () => ({ data: null, error: null }) : () => q }); return q } leidas++; if (t === 'mensajes_chat') { const q: object = new Proxy({}, { get: (_o, m) => m === 'then' ? (r: (v: unknown) => unknown) => Promise.resolve({ data: null, error: { message: 'sin datos' } }).then(r) : () => q }); return q } if (t !== 'grupos') throw new Error('no debe seguir'); const q: object = new Proxy({}, { get: (_o, m) => m === 'maybeSingle' ? async () => ({ data: { nivel_educativo: 'primaria', grado: '3', grupo: 'A' }, error: null }) : () => q }); return q } } as unknown as SupabaseClient
    const sesion = { docente_id: USUARIO, institucion_id: null, ciclo_escolar_id: CICLO, grupo_activo_id: GRUPO, fecha_actual: '2026-12-28', alumnos_del_grupo_activo: [], grupo_activo_grado: '3', grupo_activo_datos: { grado: '3', grupo: 'A' } } as never
    const r = await aprobarBorradorPlaneacion(sb, sesion, historial, 'sí, apruébala', CONV).catch((e: Error) => ({ ok: false as const, codigo: 'EXCEPCION', mensaje: e.message }))
    const fr = await aprobarBorradorPlaneacion(sb, sesion, [{ role: 'user', content: 'Una planeación del agua para primaria' }, { role: 'assistant', content: BORRADOR }], 'sí', CONV).catch((e: Error) => ({ ok: false as const, codigo: 'EXCEPCION', mensaje: e.message }))
    verificar(!r.ok && r.codigo === 'DESTINO_INCOMPATIBLE' && /3\.º de secundaria/.test(r.mensaje) && !fr.ok && fr.codigo === 'DESTINO_INCOMPATIBLE' && /no puedo confirmar/.test(fr.mensaje) && leidas === 4,
      '10d. Aprobación: 3.º de secundaria en 3.° A de primaria se rechaza; con solo el nivel se pide confirmar el destino; ninguna escritura')
  }

  // 11. Conversión del borrador activo a PDF y Word: Nivel0 «entrega»; el archivo sale del borrador sin su bloque interno.
  {
    const { default: JSZip } = await import('jszip')
    const { PDFParse } = await import('pdf-parse')
    const pdfParse = async (b: Buffer) => new PDFParse({ data: new Uint8Array(b) }).getText()
    for (const formato of ['word', 'pdf'] as const) {
      subidos.clear()
      nivel0 = [clasif({ intencion_principal: 'entregar_documento_activo', nivel_ejecucion: 1, requiere_ia: false, requiere_contexto_memoria: false, relacion_documento_activo: 'entrega', formato_documento_activo: formato })]
      const r = await enviar(`Pásala a ${formato === 'word' ? 'Word' : 'PDF'}`)
      const bytes = [...subidos.values()][0]
      const texto = !bytes ? '' : formato === 'word' ? await (await JSZip.loadAsync(bytes)).file('word/document.xml')!.async('string') : (await pdfParse(bytes)).text
      const plano = texto.replace(/<[^>]+>/g, '')
      verificar(r.texto.includes('[[DOCUMENTO_ARCHIVO:') && !r.generacion && plano.includes('Detectives del agua sucia') && !plano.includes('RESUMEN PARA GUARDAR') && !plano.includes('Fecha de inicio:') && !plano.includes('aprobarla para guardarla'),
        `11${formato === 'word' ? 'a' : 'b'}. Borrador a ${formato === 'word' ? 'Word' : 'PDF'}: archivo del contenido del borrador, sin el bloque interno de guardado ni la pregunta de cierre, sin generar con el modelo`)
    }
  }

  // 9. Conservación: el cliente ya no convierte la consulta en edición; los flujos guardados siguen igual.
  {
    const servicio = readFileSync('lib/asistente/AsistenteService.ts', 'utf-8')
    const generico = servicio.slice(servicio.indexOf('private esReferenteGenerico('), servicio.indexOf('private esReferenteGenerico(') + 600)
    verificar(!/esBorradorPlaneacion|esBorradorDeAjuste|esVersionGuardadaMostrada|esConfirmacionDePlaneacionGuardada|tipoArtefactoLectura/.test(generico) && /if \(!documento \|\| documento\.noRecuperado \|\| adjunto\) return false/.test(generico),
      '9. Cliente: toda planeación (borrador, guardada, confirmación o borrador de ajuste) viaja como referente; decide el servidor')
  }

  console.info(`\n${total - fallos}/${total} verificaciones correctas`)
  process.exit(fallos ? 1 : 0)
})()
