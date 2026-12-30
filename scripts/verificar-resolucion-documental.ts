// Resolución documental UNIFICADA — sin red y sin IA real: una sola
// autoridad (servidor) para el documento al que se refiere el docente
// cuando no es el activo (borrador, versión histórica o planeación
// aprobada). Nivel0 describe la mención y decide la operación; el detector
// de consultas de planeaciones solo aporta parámetros en una petición por
// nombre (nunca la decide); las consultas de colección siguen deterministas. POST real de /api/chat con Supabase, Storage y Anthropic
// simulados.
//   npx tsx scripts/verificar-resolucion-documental.ts

export {}

process.env.NEXT_PUBLIC_SUPABASE_URL = 'https://prueba.supabase.co'
process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY = 'anon-prueba'
process.env.SUPABASE_SERVICE_ROLE_KEY = 'servicio-prueba'
process.env.ANTHROPIC_API_KEY = 'prueba-sin-red'
process.env.OPENAI_API_KEY = 'prueba-sin-red'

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
const PLANEACION = (n: number) => ['📋 PLANEACIÓN DIDÁCTICA', '', 'Proyecto: Guardianes del agua', 'Grado: 4.º de primaria, fase 4', '', `Sesión 1. El agua que tenemos (v${n})`, n === 1 ? 'Sesión 2. Filtramos agua con un paliacate.' : 'Sesión 2. Filtramos agua con arena y grava.', '', 'Ya preparé la planeación. ¿Deseas corregir algo o aprobarla para guardarla?'].join('\n')
const ACTIVIDAD = '📝 ACTIVIDAD\n\nTema: El suelo que bebe\n\n📋 INSTRUCCIONES\n1. Observa las muestras.\n2. Vierte el agua.'
const CITATORIO = '📄 CITATORIO A PADRES DE FAMILIA\n\nReunión el viernes 12 de mayo a las 8:00.'
const EXAMEN = '📝 EXAMEN DE FRACCIONES\n\n1. ¿Cuánto es 1/2 + 1/4?\na) 3/4\nb) 2/6'

const json = (c: unknown, s = 200) => new Response(JSON.stringify(c), { status: s, headers: { 'content-type': 'application/json' } })
const sse = (e: { type: string }) => `event: ${e.type}\ndata: ${JSON.stringify(e)}\n\n`
type Cuerpo = { stream?: boolean; messages: { role: string; content: unknown }[]; system?: unknown }
type Fila = { id: string; rol: string; texto: string; contenido: Record<string, unknown>; creado_en: string }
const fila = (id: string, rol: string, texto: string, contenido: Record<string, unknown>, n: number): Fila => ({ id: `${CONV}:${id}`, rol, texto, contenido, creado_en: `2026-12-29T10:${String(n).padStart(2, '0')}:00Z` })
// Conversación del caso real: planeación v1 → v2 → v3 y después la ACTIVIDAD derivada (activa).
const CONVERSACION_REAL: Fila[] = [
  fila('u0', 'usuario', 'Elabórame una planeación sobre el cuidado del agua', {}, 0), fila('p1', 'asistente', PLANEACION(1), {}, 1),
  fila('u1', 'usuario', 'Desglosa la sesión 2', {}, 2), fila('p2', 'asistente', PLANEACION(2), { versionDe: 'p1', documentoRaizId: 'p1' }, 3),
  fila('u2', 'usuario', 'Agrega una actividad creativa', {}, 4), fila('p3', 'asistente', PLANEACION(3), { versionDe: 'p2', documentoRaizId: 'p1' }, 5),
  fila('u3', 'usuario', 'Prepárame una hoja de actividades', {}, 6), fila('act', 'asistente', 'Listo, preparé tu actividad en Word.', { contenidoDocumento: ACTIVIDAD }, 7),
]
const CON_CITATORIO: Fila[] = [
  fila('u0', 'usuario', 'Haz un citatorio', {}, 0), fila('c1', 'asistente', CITATORIO, {}, 1),
  fila('u1', 'usuario', 'Hazme un examen de fracciones', {}, 2), fila('e1', 'asistente', EXAMEN, {}, 3),
]
let historial: Fila[] | 'falla' = CONVERSACION_REAL
type Planeacion = { id: string; nombre: string; borrador_clave: string | null; claves_versiones: string[] }
let planeaciones: Planeacion[] | 'falla' = []
let nivel0: string[] = []
let generado = ''
let llamadas: Cuerpo[] = []
let rest: string[] = []
const subidos = new Map<string, Buffer>()
const clasif = (o: Record<string, unknown>) => JSON.stringify({ nivel_ejecucion: 3, requiere_ia: true, requiere_contexto_memoria: true, ...o })
const filaPlaneacion = (p: Planeacion) => ({ id: p.id, docente_id: USUARIO, grupo_id: GRUPO, ciclo_escolar_id: CICLO, periodo_evaluacion_id: null, nombre: p.nombre, proposito: 'Cuidar el agua', fecha_inicio: '2026-12-01', fecha_fin: '2026-12-05', estado: 'borrador', version: 1, creado_en: '2026-12-01T00:00:00Z', actualizado_en: '2026-12-01T00:00:00Z' })

globalThis.fetch = (async (entrada: RequestInfo | URL, init?: RequestInit) => {
  const url = typeof entrada === 'string' ? entrada : entrada instanceof URL ? entrada.href : entrada.url
  const objeto = new Headers(init?.headers).get('accept')?.includes('vnd.pgrst.object') ?? false
  const metodo = (init?.method ?? 'GET').toUpperCase()
  if (url.includes('/auth/v1/user')) return json({ id: USUARIO, aud: 'authenticated', role: 'authenticated', email: 'a@prueba.mx', app_metadata: {}, user_metadata: {}, created_at: '2026-01-01T00:00:00Z' })
  if (url.includes('api.anthropic.com')) {
    const cuerpo = JSON.parse(String(init?.body)) as Cuerpo
    llamadas.push(cuerpo)
    if (!cuerpo.stream) {
      const texto = nivel0.length ? nivel0.shift()! : generado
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
    const u = new URL(url)
    if (tabla === 'conversaciones_chat') { const f = { id: CONV, docente_id: USUARIO, grupo_contexto_version: 0, grupo_id: GRUPO, eliminada_en: null, documento_activo: null, planeacion_activa: null, accion_pendiente: null }; return json(objeto ? f : [f]) }
    if (tabla === 'grupos') { const f = { id: GRUPO, nombre_grupo: '3° A', institucion_id: null, docente_id: USUARIO, ciclo_escolar_id: CICLO, creado_en: '2026-08-01T00:00:00Z', grado: '3', grupo: 'A', nivel_educativo: 'primaria', ciclos_escolares: { activo: true } }; return json(objeto ? f : [f]) }
    if (tabla === 'mensajes_chat' && metodo === 'GET') {
      if (historial === 'falla') return json({ message: 'timeout' }, 500)
      const filas = historial
      // Historial canónico paginado.
      if (u.searchParams.get('order')?.startsWith('creado_en.asc') && u.searchParams.get('conversacion_id')) {
        const desde = Number(u.searchParams.get('offset') ?? 0)
        return json(filas.slice(desde, desde + Number(u.searchParams.get('limit') ?? filas.length)))
      }
      // Últimos mensajes (aclaración pendiente).
      if (u.searchParams.get('order')?.startsWith('creado_en.desc')) { const rol = u.searchParams.get('rol')?.replace(/^eq\./, ''); return json([...filas].filter((x) => !rol || x.rol === rol).reverse().slice(0, Number(u.searchParams.get('limit') ?? 3))) }
      const id = u.searchParams.get('id')?.replace(/^eq\./, '')
      const porId = id ? filas.find((x) => x.id === id) : undefined
      if (porId) return json(objeto ? porId : [porId])
      return json(objeto ? null : [])
    }
    if (tabla === 'planeaciones' && metodo === 'GET') {
      if (planeaciones === 'falla') return json({ message: 'timeout' }, 500)
      if ((u.searchParams.get('select') ?? '').includes('borrador_clave')) return json(planeaciones.map((p) => ({ id: p.id, borrador_clave: p.borrador_clave })))
      const id = u.searchParams.get('id')?.replace(/^eq\./, '')
      const lista = (id ? planeaciones.filter((p) => p.id === id) : planeaciones).map(filaPlaneacion)
      return json(objeto ? lista[0] ?? null : lista)
    }
    if (tabla === 'planeacion_versiones' && metodo === 'GET') {
      if (planeaciones === 'falla') return json({ message: 'timeout' }, 500)
      return json(planeaciones.flatMap((p) => p.claves_versiones.map((c) => ({ planeacion_id: p.id, borrador_clave: c }))))
    }
    // Copia del turno del servidor (autoridad de una aclaración guardada): el
    // texto crudo con su marcador, tal como lo escribe completar_turno_chat.
    if (tabla === 'turnos_chat' && metodo === 'GET') {
      const id = u.searchParams.get('id')?.replace(/^eq\./, '')
      // Sin id: turnos posteriores (ninguno completado en estas conversaciones de prueba).
      if (!id) return json([])
      const m = historial === 'falla' ? undefined : historial.find((x) => x.id === `${CONV}:turno-${id}`)
      const t = m ? { id, estado: 'completed', creado_en: m.creado_en, texto_crudo: `${m.texto}${m.contenido.aclaracionDocumento ? `\n\n[[ACLARACION_DOCUMENTO:${Buffer.from(JSON.stringify(m.contenido.aclaracionDocumento), 'utf-8').toString('base64')}]]` : ''}` } : null
      return json(objeto ? t : t ? [t] : [])
    }
    if (tabla === 'archivos_generados') { const f = { id: 'archivo', clase: 'conservar', estado: 'activo' }; return json(objeto ? f : [f]) }
    if (tabla === 'perfiles_docentes') { const f = { id: USUARIO, niveles: ['primaria'], nivel: 'primaria', grado: '3', grupo: 'A' }; return json(objeto ? f : [f]) }
    return json(objeto ? null : [])
  }
  return json({}, 404)
}) as typeof fetch

;(async () => {
  const { extraerVersionDe, mensajeDeRespuesta } = await import('../lib/asistente/textoFinalChat')
  const chat = await import('../app/api/chat/route')
  async function enviar(mensaje: string, referente: { id: string; texto: string } | null, conConversacion = true) {
    llamadas = []; registro = []; rest = []; subidos.clear()
    const filas = historial === 'falla' ? [] : historial
    const r = await chat.POST(new Request('http://localhost/api/chat', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({
      historial: filas.slice(-4).map((f) => ({ role: f.rol === 'usuario' ? 'user' : 'assistant', content: f.texto })), accessToken: 'valido', userId: USUARIO, ...(conConversacion ? { conversacionId: CONV } : {}), mensaje,
      ...(referente ? { documentoReferente: referente } : {}),
    }) }) as never)
    const crudo = await r.text()
    const archivos = (crudo.match(/\[\[DOCUMENTO_ARCHIVO:([^\]]+)\]\]/g) ?? []).map((m) => JSON.parse(Buffer.from(m.slice(20, -2), 'base64').toString('utf-8')) as { tipo: string })
    return { crudo, nivel0: llamadas.filter((l) => !l.stream && JSON.stringify(l.system ?? '').includes('nivel_ejecucion')).length, generaciones: llamadas.filter((l) => l.stream || !JSON.stringify(l.system ?? '').includes('nivel_ejecucion')), archivos, versionDe: extraerVersionDe(crudo).versionDe, texto: mensajeDeRespuesta(crudo)?.texto ?? crudo, edicion: JSON.stringify(llamadas).includes('Devuelve el documento COMPLETO') }
  }
  const sinEscrituras = () => !rest.some((l) => /^(POST|PATCH|DELETE) (planeaciones|planeacion_versiones|proyectos_seguimiento|documentos_generados|mensajes_chat)/.test(l))
  const ACTIVA = { id: 'act', texto: ACTIVIDAD }
  const EXAMEN_ACTIVO = { id: 'e1', texto: EXAMEN }
  const PEDIDO_REAL = 'Muéstrame la primera versión de la planeación Guardianes del agua, sin modificarla ni restaurarla'

  // A. Caso real de las 12:44 (ACTIVIDAD activa).
  {
    historial = CONVERSACION_REAL; planeaciones = []
    nivel0 = [clasif({ intencion_principal: 'planeacion_consultar', nivel_ejecucion: 1, requiere_ia: false, tipo_consulta_planeacion: 'por_nombre', nombre_planeacion_consulta: 'Guardianes del agua', version_planeacion_consulta: 'original' })]
    const r = await enviar(PEDIDO_REAL, ACTIVA)
    verificar(registro.some((l) => l.includes('[PLANEACION_CONSULTA] por_nombre — parámetros al resolutor; decide Nivel0')) && r.nivel0 === 1,
      'A1. Precedencia: el detector «por nombre» ya no decide; aporta el nombre y decide Nivel0 (una sola llamada, la de siempre)')
    verificar(r.crudo.includes('[[CONSULTA_VERSION:p1]]') && /primera versión/.test(r.texto) && r.generaciones.length === 0 && !r.versionDe && !r.crudo.includes('RESTAURA_VERSION') && sinEscrituras() && !/No encontré/.test(r.texto),
      'A2. Recupera la PRIMERA versión del borrador Guardianes del agua aunque la ACTIVIDAD sea la activa; sin IA de redacción, sin restaurar ni escribir')
    nivel0 = [clasif({ intencion_principal: 'conversacion_general', relacion_documento_activo: 'consulta', version_objetivo: 'primera', mostrar_version: true, documento_referido: { tipo: 'planeacion', nombre: 'Guardianes del agua', ordinal: null } })]
    const r2 = await enviar(PEDIDO_REAL, ACTIVA)
    verificar(r2.crudo.includes('[[CONSULTA_VERSION:p1]]') && r2.generaciones.length === 0 && sinEscrituras(),
      'A3. Igual si Nivel0 lo describe como consulta + versión + documento referido (regla 30)')
  }

  // B. Planeación APROBADA por nombre, sin documento con ese nombre en la conversación:
  // la ausencia no prueba la intención; decide Nivel0 y la resolución la encuentra.
  {
    historial = CON_CITATORIO; planeaciones = [{ id: 'da000000-0000-4000-8000-000000000001', nombre: 'Leyendas de mi pueblo', borrador_clave: null, claves_versiones: [] }]
    nivel0 = [clasif({ intencion_principal: 'planeacion_consultar', nivel_ejecucion: 1, requiere_ia: false, tipo_consulta_planeacion: 'por_nombre', nombre_planeacion_consulta: 'Leyendas de mi pueblo' })]
    const r = await enviar('Muéstrame la planeación Leyendas de mi pueblo', EXAMEN_ACTIVO)
    verificar(r.nivel0 === 1 && !registro.some((l) => l.includes('[PLANEACION_CONSULTA] determinista tipo=por_nombre')) && registro.some((l) => l.startsWith('[DOCUMENTO] resolución planeacion')) && registro.some((l) => l.startsWith('[HERRAMIENTA] planeacion_consultar')) && !r.crudo.includes('CONSULTA_VERSION') && sinEscrituras(),
      'B1. Planeación aprobada por nombre (sin documento con ese nombre en la conversación): decide Nivel0; la resolución la encuentra y la atiende su herramienta de siempre')
    nivel0 = [clasif({ intencion_principal: 'planeacion_consultar', nivel_ejecucion: 1, requiere_ia: false, tipo_consulta_planeacion: 'por_nombre', nombre_planeacion_consulta: 'Leyendas de mi pueblo', version_planeacion_consulta: 'original' })]
    const r2 = await enviar('Muéstrame la versión original de la planeación Leyendas de mi pueblo, sin modificarla', EXAMEN_ACTIVO)
    verificar(r2.nivel0 === 1 && !registro.some((l) => l.includes('determinista tipo=por_nombre')) && registro.some((l) => l.startsWith('[HERRAMIENTA] planeacion_consultar')) && !r2.versionDe && sinEscrituras(),
      'B2. Con versión y restricción («versión original…, sin modificarla»): pasa por Nivel0, sin modificar ni escribir')
    nivel0 = [clasif({ intencion_principal: 'planeacion_consultar', nivel_ejecucion: 1, requiere_ia: false, tipo_consulta_planeacion: 'por_nombre', nombre_planeacion_consulta: 'Leyendas de mi pueblo' })]
    const r3 = await enviar('Muéstrame la planeación Leyendas de mi pueblo', null, false)
    verificar(r3.nivel0 === 1 && registro.some((l) => l.startsWith('[DOCUMENTO] resolución planeacion')) && registro.some((l) => l.startsWith('[HERRAMIENTA] planeacion_consultar')) && !/No pude revisar/.test(r3.texto),
      'B3. Sin conversación remota (chat nuevo): la fuente conversacional está vacía, no incompleta; busca en las aprobadas')
    planeaciones = []
    nivel0 = [clasif({ intencion_principal: 'planeacion_consultar', nivel_ejecucion: 1, requiere_ia: false, tipo_consulta_planeacion: 'por_nombre', nombre_planeacion_consulta: 'Leyendas de mi pueblo' })]
    const r4 = await enviar('Muéstrame la planeación Leyendas de mi pueblo', EXAMEN_ACTIVO)
    verificar(registro.some((l) => l.startsWith('[DOCUMENTO] resolución ninguno')) && !r4.crudo.includes('CONSULTA_VERSION') && r4.generaciones.length === 0 && sinEscrituras(),
      'B4. Sin coincidencias en ninguna fuente (todas leídas): aviso de no encontrado, sin operar sobre el activo')
  }

  // C. Documento nombrado de otro tipo con un activo diferente.
  {
    historial = CON_CITATORIO; planeaciones = []
    nivel0 = [clasif({ intencion_principal: 'conversacion_general', relacion_documento_activo: 'consulta', mostrar_version: true, documento_referido: { tipo: 'citatorio', nombre: null, ordinal: null } })]
    const r = await enviar('Muéstrame el citatorio', EXAMEN_ACTIVO)
    verificar(r.crudo.includes('[[CONSULTA_VERSION:c1]]') && /documento que mencionas/.test(r.texto) && r.generaciones.length === 0 && sinEscrituras(),
      'C. «Muéstrame el citatorio» con el examen activo: resalta el citatorio (servidor), sin cambiar el documento vigente')
  }

  // D. Borrador y planeación aprobada con la MISMA identidad (borrador_clave).
  {
    historial = CONVERSACION_REAL; planeaciones = [{ id: 'da000000-0000-4000-8000-000000000002', nombre: 'Guardianes del agua', borrador_clave: `msg:${CONV}:p3`, claves_versiones: [] }]
    nivel0 = [clasif({ intencion_principal: 'planeacion_consultar', nivel_ejecucion: 1, requiere_ia: false, tipo_consulta_planeacion: 'por_nombre', nombre_planeacion_consulta: 'Guardianes del agua' })]
    const r = await enviar('Muéstrame la planeación Guardianes del agua', ACTIVA)
    verificar(registro.some((l) => l.startsWith('[DOCUMENTO] resolución planeacion')) && registro.some((l) => l.startsWith('[HERRAMIENTA] planeacion_consultar')) && !r.crudo.includes('ACLARACION_DOCUMENTO') && !/más de un documento/.test(r.texto),
      'D. Borrador de la conversación y planeación aprobada vinculados (borrador_clave): UNA entidad; manda la aprobada (sin aclaración)')
  }

  // E. Dos documentos distintos con el mismo nombre (sin vínculo canónico).
  {
    historial = CONVERSACION_REAL; planeaciones = [{ id: 'da000000-0000-4000-8000-000000000003', nombre: 'Guardianes del agua', borrador_clave: null, claves_versiones: [] }]
    nivel0 = [clasif({ intencion_principal: 'planeacion_consultar', nivel_ejecucion: 1, requiere_ia: false, tipo_consulta_planeacion: 'por_nombre', nombre_planeacion_consulta: 'Guardianes del agua' })]
    const r = await enviar('Muéstrame la planeación Guardianes del agua', ACTIVA)
    verificar(/más de un documento/.test(r.texto) && /1\. .*en esta conversación/.test(r.texto) && /2\. .*planeación guardada/.test(r.texto) && !r.crudo.includes('ACLARACION_DOCUMENTO') && r.generaciones.length === 0 && sinEscrituras(),
      'E1. Mismo nombre, documentos distintos (sin vínculo): aclaración con opciones cerradas; fuera de un turno duradero, sin opciones que continuar (fail-closed)')
    // La aclaración guardada por el servidor con su último mensaje: la respuesta «1» la continúa.
    const ACL = { instruccion: PEDIDO_REAL, opciones: [{ fuente: 'conversacion', id: 'p3', titulo: '📋 PLANEACIÓN DIDÁCTICA' }, { fuente: 'planeacion', id: 'da000000-0000-4000-8000-000000000003', titulo: 'Guardianes del agua' }] }
    historial = [...CONVERSACION_REAL, fila('u9', 'usuario', 'Muéstrame la planeación Guardianes del agua', {}, 30), fila('turno-00000000-0000-4000-8000-0000000000a1', 'asistente', 'Encontré más de un documento que coincide.', { aclaracionDocumento: ACL }, 31)]
    nivel0 = [clasif({ intencion_principal: 'conversacion_general', relacion_documento_activo: 'consulta', version_objetivo: 'primera', mostrar_version: true, documento_referido: { tipo: 'planeacion', nombre: 'Guardianes del agua', ordinal: null } })]
    const r2 = await enviar('1', ACTIVA)
    const aNivel0 = JSON.stringify(llamadas[0]?.messages ?? [])
    verificar(registro.some((l) => l.startsWith('[DOCUMENTO] aclaración continuada · fuente=conversacion opcion=1/2')) && aNivel0.includes('sin modificarla ni restaurarla') && r2.crudo.includes('[[CONSULTA_VERSION:p1]]') && sinEscrituras(),
      'E2. Respuesta «1» a la aclaración guardada: el servidor la toma de su copia canónica y atiende la instrucción ORIGINAL sobre el elegido')
    historial = [...CONVERSACION_REAL, fila('turno-00000000-0000-4000-8000-0000000000a2', 'asistente', 'Encontré más de un documento que coincide.', { aclaracionDocumento: { ...ACL, opciones: [{ ...ACL.opciones[0], id: 'no-existe' }, ACL.opciones[1]] } }, 31)]
    nivel0 = [clasif({ intencion_principal: 'conversacion_general', relacion_documento_activo: 'consulta', mostrar_version: true })]
    const r3 = await enviar('1', ACTIVA)
    verificar(!r3.crudo.includes('CONSULTA_VERSION') && /No encontré|No pude/.test(r3.texto) && sinEscrituras(),
      'E3. Opción cuyo documento ya no está en el historial canónico: no se aproxima a otro')
  }

  // F. Consulta de colección inequívoca: determinista.
  {
    historial = CONVERSACION_REAL; planeaciones = [{ id: 'da000000-0000-4000-8000-000000000001', nombre: 'Leyendas de mi pueblo', borrador_clave: null, claves_versiones: [] }]
    const r = await enviar('¿Qué planeaciones tengo guardadas?', ACTIVA)
    verificar(r.nivel0 === 0 && registro.some((l) => l.includes('[PLANEACION_CONSULTA] determinista tipo=listado')) && !registro.some((l) => l.startsWith('[DOCUMENTO]')),
      'F. Consulta de colección («¿qué planeaciones tengo?»): ruta determinista de siempre, sin Nivel0 ni resolución documental')
  }

  // G. Modificar, convertir y derivar sobre un referente nombrado (examen activo).
  {
    historial = CON_CITATORIO; planeaciones = []
    nivel0 = [clasif({ intencion_principal: 'editar_documento_activo', nivel_ejecucion: 4, relacion_documento_activo: 'modifica', alcance_edicion: { cambios: [{ operacion: 'corregir', objetivo: ['S1.P1'] }] }, documento_referido: { tipo: 'citatorio', nombre: null, ordinal: null } })]
    // Edición parcial (zona S1.P1 del mapa del CITATORIO), el ejecutor de siempre.
    generado = '@@ZONA:S1.P1@@\nReunión el viernes 12 de mayo a las 9:00.'
    const m = await enviar('Cambia la hora del citatorio a las 9:00', EXAMEN_ACTIVO)
    const sistema = JSON.stringify(llamadas[0]?.system ?? '')
    verificar(sistema.includes('DOCUMENTO MENCIONADO') && sistema.includes('MAPA DEL DOCUMENTO MENCIONADO') && sistema.includes('CITATORIO A PADRES'),
      'G1a. El candidato nombrado (citatorio) llega a Nivel0 con su MAPA en la misma llamada: el alcance usa sus identificadores, no los del examen activo')
    verificar(m.versionDe === 'c1' && m.generaciones.length === 1 && /a las 9:00/.test(m.texto) && /CITATORIO/.test(m.texto) && !/fracciones/i.test(m.texto),
      'G1b. Modificar el citatorio con el examen activo: la nueva versión desciende del CITATORIO (linaje), nunca del examen')
    nivel0 = [clasif({ intencion_principal: 'entregar_documento_activo', nivel_ejecucion: 1, requiere_ia: false, relacion_documento_activo: 'entrega', formato_documento_activo: 'word', documento_referido: { tipo: 'citatorio', nombre: null, ordinal: null } })]
    const c = await enviar('Pásame el citatorio en Word', EXAMEN_ACTIVO)
    const docx = [...subidos.values()].find((b) => b.subarray(0, 2).toString() === 'PK')
    const xml = docx ? await (await (await import('jszip')).default.loadAsync(docx)).file('word/document.xml')?.async('string') ?? '' : ''
    verificar(c.archivos.some((a) => a.tipo === 'word') && xml.includes('Reunión el viernes') && !xml.includes('fracciones') && c.generaciones.length === 0 && !c.versionDe,
      'G2. Convertir el citatorio nombrado: archivo con SU contenido canónico, sin IA ni versión nueva')
    nivel0 = [clasif({ intencion_principal: 'conversacion_general', relacion_documento_activo: 'deriva', solicita_documento: true, documento_referido: { tipo: 'citatorio', nombre: null, ordinal: null } })]
    generado = '📝 RECORDATORIO PARA PADRES\n\nNo olviden la reunión del viernes.'
    const d = await enviar('Con base en el citatorio, hazme un recordatorio breve', EXAMEN_ACTIVO)
    verificar(d.generaciones.length === 1 && JSON.stringify(d.generaciones[0].messages).includes('Documento base indicado por el docente') && JSON.stringify(d.generaciones[0].messages).includes('Reunión el viernes') && !d.versionDe && !d.edicion,
      'G3. Derivar del citatorio nombrado: material nuevo con el citatorio SOLO como fuente (sin versión ni edición)')
    nivel0 = [clasif({ intencion_principal: 'conversacion_general', relacion_documento_activo: 'restaura', documento_referido: { tipo: 'citatorio', nombre: null, ordinal: null } })]
    const t = await enviar('Trabajemos con el citatorio', EXAMEN_ACTIVO)
    verificar(!t.crudo.includes('RESTAURA_VERSION') && /no cambié el documento actual/.test(t.texto) && t.generaciones.length === 0,
      'G4. «Trabajemos con el citatorio» fuera de un turno duradero: fail-closed (la selección solo existe guardada)')
  }

  // H. Historial incompleto, fuente guardada que falla, y ninguna coincidencia.
  {
    historial = 'falla'; planeaciones = []
    nivel0 = [clasif({ intencion_principal: 'conversacion_general', relacion_documento_activo: 'consulta', mostrar_version: true, documento_referido: { tipo: 'citatorio', nombre: null, ordinal: null } })]
    const h1 = await enviar('Muéstrame el citatorio', EXAMEN_ACTIVO)
    verificar(/No pude revisar todas las fuentes/.test(h1.texto) && !/No encontré/.test(h1.texto) && !h1.crudo.includes('CONSULTA_VERSION'),
      'H1. Historial que no se pudo leer: «no pude revisar», nunca «no encontré» ni una elección aproximada')
    historial = CONVERSACION_REAL; planeaciones = 'falla'
    nivel0 = [clasif({ intencion_principal: 'conversacion_general', relacion_documento_activo: 'consulta', mostrar_version: true, documento_referido: { tipo: 'planeacion', nombre: 'Leyendas de mi pueblo', ordinal: null } })]
    const h2 = await enviar('Muéstrame la planeación Leyendas de mi pueblo', ACTIVA)
    verificar(/No pude revisar todas las fuentes/.test(h2.texto) && !/No encontré/.test(h2.texto),
      'H2. Planeaciones guardadas que no se pudieron leer: resolución incompleta, sin «no encontré»')
    planeaciones = []
    nivel0 = [clasif({ intencion_principal: 'conversacion_general', relacion_documento_activo: 'consulta', mostrar_version: true, documento_referido: { tipo: 'planeacion', nombre: 'Leyendas de mi pueblo', ordinal: null } })]
    const h3 = await enviar('Muéstrame la planeación Leyendas de mi pueblo', ACTIVA)
    verificar(/No encontré la planeación «leyendas de mi pueblo» ni en esta conversación ni en las planeaciones guardadas/i.test(h3.texto) && h3.generaciones.length === 0,
      'H3. Sin coincidencias en TODAS las fuentes (leídas por completo): «no encontré», sin IA')
  }

  // I. Restricciones negativas y conservación del documento vigente.
  {
    historial = CONVERSACION_REAL; planeaciones = []
    nivel0 = [clasif({ intencion_principal: 'conversacion_general', relacion_documento_activo: 'consulta', documento_referido: { tipo: 'planeacion', nombre: 'Guardianes del agua', ordinal: null } })]
    generado = 'La sesión 2 filtra agua con arena y grava.'
    const r = await enviar('¿Qué se hace en la sesión 2 de la planeación Guardianes del agua? No la cambies.', ACTIVA)
    const prompt = JSON.stringify(r.generaciones[0]?.messages ?? [])
    verificar(r.generaciones.length === 1 && prompt.includes('Documento que menciona el docente, solo de consulta') && prompt.includes('arena y grava') && !r.versionDe && !r.edicion && r.archivos.length === 0 && sinEscrituras(),
      'I. Pregunta sobre la planeación nombrada con una restricción («no la cambies»): respuesta con su texto, sin versión, edición, archivo ni escritura; la ACTIVIDAD sigue vigente')
  }

  // ---- Casos portados del P3a/P3b del cliente (ahora en el servidor) ----
  const CIT = (motivo: string, n: number) => `📄 CITATORIO ${motivo}\n\nReunión del día ${n} de mayo.`
  function referido(tipo: string | null, extra: Record<string, unknown> = {}): Record<string, unknown> {
    return { documento_referido: { tipo, nombre: null, ordinal: null, ...extra } }
  }
  // J. Dos citatorios distintos: aclaración y su continuación por número, por palabra del título o imprecisa.
  {
    const DOS: Fila[] = [fila('u0', 'usuario', 'Haz un citatorio de reunión', {}, 0), fila('ca', 'asistente', CIT('A REUNIÓN', 1), {}, 1), fila('u1', 'usuario', 'Haz un citatorio por conducta', {}, 2), fila('cb', 'asistente', CIT('POR CONDUCTA', 2), {}, 3), fila('u2', 'usuario', 'Hazme un examen', {}, 4), fila('e1', 'asistente', EXAMEN, {}, 5)]
    historial = DOS; planeaciones = []
    nivel0 = [clasif({ intencion_principal: 'editar_documento_activo', nivel_ejecucion: 4, relacion_documento_activo: 'modifica', ...referido('citatorio') })]
    const r = await enviar('Corrige el citatorio', EXAMEN_ACTIVO)
    verificar(/más de un documento/.test(r.texto) && /1\. «CITATORIO A REUNIÓN»/.test(r.texto) && /2\. «CITATORIO POR CONDUCTA»/.test(r.texto) && r.generaciones.length === 0 && sinEscrituras(),
      'J1. «Corrige el citatorio» con dos citatorios: aclaración con ambos títulos, sin IA ni cambios (nunca edita el examen)')
    const ACL = { instruccion: 'Muéstrame el citatorio', opciones: [{ fuente: 'conversacion', id: 'ca', titulo: '📄 CITATORIO A REUNIÓN' }, { fuente: 'conversacion', id: 'cb', titulo: '📄 CITATORIO POR CONDUCTA' }] }
    historial = [...DOS, fila('u3', 'usuario', 'Muéstrame el citatorio', {}, 6), fila('turno-00000000-0000-4000-8000-0000000000a1', 'asistente', 'Encontré más de un documento que coincide. ¿Cuál de ellos?', { aclaracionDocumento: ACL }, 7)]
    nivel0 = [clasif({ intencion_principal: 'conversacion_general', relacion_documento_activo: 'consulta', mostrar_version: true, ...referido('citatorio') })]
    const r2 = await enviar('El segundo', EXAMEN_ACTIVO)
    nivel0 = [clasif({ intencion_principal: 'conversacion_general', relacion_documento_activo: 'consulta', mostrar_version: true, ...referido('citatorio') })]
    const r3 = await enviar('El de la conducta', EXAMEN_ACTIVO)
    const r4 = await enviar('El de reunión o el de conducta', EXAMEN_ACTIVO)
    nivel0 = [clasif({ intencion_principal: 'conversacion_general', relacion_documento_activo: 'sin_relacion', respuesta_aclaracion: 'duda' })]
    const r5 = await enviar('mmm', EXAMEN_ACTIVO)
    verificar(r2.crudo.includes('[[CONSULTA_VERSION:cb]]') && r3.crudo.includes('[[CONSULTA_VERSION:cb]]') && /¿Cuál de ellos\?/.test(r4.texto) && r4.nivel0 === 0 && !r4.crudo.includes('CONSULTA_VERSION') && /¿Cuál de ellos\?/.test(r5.texto) && r5.nivel0 === 1 && !r5.crudo.includes('CONSULTA_VERSION'),
      'J2. Continuación en el servidor: «El segundo» y una palabra del título eligen ese citatorio; una respuesta que señala ambos repite la pregunta (sin IA); una duda la interpreta Nivel0 y repite la pregunta')
  }
  // K. Ordinales por orden de aparición en la conversación (historial completo).
  {
    historial = [fila('a', 'asistente', CIT('A REUNIÓN', 1), {}, 1), fila('b', 'asistente', CIT('POR CONDUCTA', 2), {}, 2), fila('c', 'asistente', CIT('POR FALTAS', 3), {}, 3), fila('e1', 'asistente', EXAMEN, {}, 4)]
    nivel0 = [clasif({ intencion_principal: 'conversacion_general', relacion_documento_activo: 'consulta', mostrar_version: true, ...referido('citatorio', { ordinal: 1 }) })]
    const primero = await enviar('Muéstrame el primer citatorio', EXAMEN_ACTIVO)
    nivel0 = [clasif({ intencion_principal: 'conversacion_general', relacion_documento_activo: 'consulta', mostrar_version: true, ...referido('citatorio', { ordinal: 2 }) })]
    const segundo = await enviar('Muéstrame el segundo citatorio', EXAMEN_ACTIVO)
    nivel0 = [clasif({ intencion_principal: 'conversacion_general', relacion_documento_activo: 'consulta', mostrar_version: true, ...referido('citatorio', { ordinal: -1 }) })]
    const ultimo = await enviar('Muéstrame el último citatorio', EXAMEN_ACTIVO)
    nivel0 = [clasif({ intencion_principal: 'conversacion_general', relacion_documento_activo: 'consulta', mostrar_version: true, ...referido('citatorio', { ordinal: 9 }) })]
    const noventa = await enviar('Muéstrame el noveno citatorio', EXAMEN_ACTIVO)
    verificar(primero.crudo.includes('[[CONSULTA_VERSION:a]]') && segundo.crudo.includes('[[CONSULTA_VERSION:b]]') && ultimo.crudo.includes('[[CONSULTA_VERSION:c]]') && /No encontré ese documento/.test(noventa.texto) && !noventa.crudo.includes('CONSULTA_VERSION'),
      'K. Ordinales («el primer», «el segundo», «el último») por orden en la conversación; un ordinal inexistente: aviso, sin elegir otro')
  }
  // L. Más de 30 coincidencias: todas en la aclaración (sin el tope de 30).
  {
    historial = [...Array.from({ length: 35 }, (_, i) => fila(`cit${i + 1}`, 'asistente', CIT(`NÚMERO ${i + 1}`, i + 1), {}, i)), fila('e1', 'asistente', EXAMEN, {}, 40)]
    nivel0 = [clasif({ intencion_principal: 'editar_documento_activo', nivel_ejecucion: 4, relacion_documento_activo: 'modifica', ...referido('citatorio') })]
    const r = await enviar('Corrige el citatorio', EXAMEN_ACTIVO)
    verificar(/\n35\. «CITATORIO NÚMERO 35»/.test(r.texto) && /\n1\. «CITATORIO NÚMERO 1»/.test(r.texto) && r.generaciones.length === 0,
      'L. 35 citatorios: la aclaración los lista todos, en orden de aparición')
  }
  // M. Mismo título: la aclaración agrega la fecha de cada uno.
  {
    historial = [fila('m1', 'asistente', CIT('A REUNIÓN', 1), {}, 1), fila('m2', 'asistente', CIT('A REUNIÓN', 2), {}, 2), fila('e1', 'asistente', EXAMEN, {}, 3)]
    nivel0 = [clasif({ intencion_principal: 'editar_documento_activo', nivel_ejecucion: 4, relacion_documento_activo: 'modifica', ...referido('citatorio') })]
    const r = await enviar('Corrige el citatorio', EXAMEN_ACTIVO)
    verificar(/1\. «CITATORIO A REUNIÓN \(\d{2}\/\d{2} \d{2}:\d{2}\)»/.test(r.texto) && /2\. «CITATORIO A REUNIÓN \(\d{2}\/\d{2} \d{2}:\d{2}\)»/.test(r.texto),
      'M. Dos citatorios con el mismo título: cada opción lleva su fecha')
  }
  // N. Documento nombrado con una versión restaurada: su vigente es la restaurada.
  {
    historial = [fila('v1', 'asistente', CIT('A REUNIÓN', 1), {}, 1), fila('v2', 'asistente', CIT('A REUNIÓN', 2), { versionDe: 'v1', documentoRaizId: 'v1' }, 2), fila('r1', 'asistente', 'Volví a la versión anterior del documento.', { restauraVersion: 'v1', documentoRaizId: 'v1' }, 3), fila('e1', 'asistente', EXAMEN, {}, 4)]
    nivel0 = [clasif({ intencion_principal: 'conversacion_general', relacion_documento_activo: 'consulta', mostrar_version: true, ...referido('citatorio') })]
    const r = await enviar('Muéstrame el citatorio', EXAMEN_ACTIVO)
    verificar(r.crudo.includes('[[CONSULTA_VERSION:v1]]') && !r.crudo.includes('CONSULTA_VERSION:v2'),
      'N. Citatorio con su V1 restaurada: el nombrado es la versión RESTAURADA (regla canónica), no la V2 descartada')
  }
  // O. Tipo sin ningún documento en la conversación: aviso, sin operar sobre el activo.
  {
    historial = [fila('e1', 'asistente', EXAMEN, {}, 1)]
    nivel0 = [clasif({ intencion_principal: 'editar_documento_activo', nivel_ejecucion: 4, relacion_documento_activo: 'modifica', ...referido('citatorio') })]
    const r = await enviar('Corrige el citatorio', EXAMEN_ACTIVO)
    verificar(/No encontré ese documento en esta conversación/.test(r.texto) && r.generaciones.length === 0 && !r.versionDe && sinEscrituras(),
      'O. «Corrige el citatorio» con solo un examen: aviso; no edita ni convierte el examen')
  }
  // P. Elegir el documento que ya es el activo.
  {
    historial = CON_CITATORIO
    nivel0 = [clasif({ intencion_principal: 'conversacion_general', relacion_documento_activo: 'restaura', ...referido('examen') })]
    const r = await enviar('Trabajemos con el examen', EXAMEN_ACTIVO)
    verificar(/Ya estamos trabajando con «EXAMEN DE FRACCIONES»/.test(r.texto) && r.generaciones.length === 0 && !r.crudo.includes('RESTAURA_VERSION'),
      'P. Elegir el documento que ya está activo: solo lo confirma, sin registrar selección ni IA')
  }

  console.info(`\n${total - fallos}/${total} verificaciones correctas`)
  process.exit(fallos ? 1 : 0)
})()
