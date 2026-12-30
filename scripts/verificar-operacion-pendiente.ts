// Operación de EDICIÓN pendiente (contrato aclaracionDocumento ampliado) — sin
// red y sin IA real: POST real de /api/chat dentro de un turno duradero
// (protocolo 1) con Supabase, Storage y Anthropic simulados.
//   - Nivel0 describe la referencia (número, sección, elemento); el servidor
//     resuelve contra el documento: única → ejecuta; ambigua → aclaración con
//     los candidatos reales y la operación guardada con el turno; ninguna → aviso.
//   - Continuación: selección inequívoca sin Nivel0; cancelación; cambio de
//     tema y solicitud nueva sin quedar atrapados; respuesta semántica con
//     Nivel0; vigencia del documento antes de ejecutar y antes de persistir.
//   npx tsx scripts/verificar-operacion-pendiente.ts

export {}

process.env.NEXT_PUBLIC_SUPABASE_URL = 'https://prueba.supabase.co'
process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY = 'anon-prueba'
process.env.SUPABASE_SERVICE_ROLE_KEY = 'servicio-prueba'
process.env.ANTHROPIC_API_KEY = 'prueba-sin-red'
process.env.OPENAI_API_KEY = 'prueba-sin-red'

import { readFileSync } from 'node:fs'
import { join } from 'node:path'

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
const TURNO = '00000000-0000-4000-8000-0000000000f1'
const TURNO_ACL = '00000000-0000-4000-8000-0000000000f0'
const ACT = readFileSync(join(__dirname, 'fixtures/estructura/r44-actividad-guardianes-agua-4.txt'), 'utf8').replace(/\n$/, '')
const PREGUNTA_2 = '2. ¿A dónde pudo irse el agua que no salió por abajo ni quedó en el charco?'
const PREGUNTA_2_NUEVA = '2. ¿Hacia dónde se fue el agua que no salió por abajo ni se quedó en el charco?'
const INSTRUCCION = 'Modifica el número 2 para que sea más fácil de comprender para mis alumnos y entrégamela en Word.'

const json = (c: unknown, s = 200) => new Response(JSON.stringify(c), { status: s, headers: { 'content-type': 'application/json' } })
const sse = (e: { type: string }) => `event: ${e.type}\ndata: ${JSON.stringify(e)}\n\n`
type Cuerpo = { stream?: boolean; messages: { role: string; content: unknown }[]; system?: unknown }
type Fila = { id: string; rol: string; texto: string; contenido: Record<string, unknown>; creado_en: string }
const fila = (id: string, rol: string, texto: string, contenido: Record<string, unknown>, n: number): Fila => ({ id: `${CONV}:${id}`, rol, texto, contenido, creado_en: `2026-12-29T10:${String(n).padStart(2, '0')}:00Z` })
const ARCHIVO = { tipo: 'word', nombre: 'ACTIVIDAD.docx', url: 'https://prueba.supabase.co/storage/v1/object/sign/documentos-generados-ia/a.docx?token=firma' }
const BASE: Fila[] = [fila('u0', 'usuario', 'Prepárame una hoja de actividades', {}, 0), fila('act', 'asistente', 'Listo, preparé tu actividad en Word.', { contenidoDocumento: ACT, archivo: ARCHIVO, archivos: [ARCHIVO] }, 1)]
let historial: Fila[] = BASE
// Lecturas «últimos mensajes» (aclaración pendiente): a partir de la n-ésima,
// otra lista (un mensaje del asistente escrito entre la ejecución y la persistencia).
let ultimosDespues: { desde: number; filas: Fila[] } | null = null
let lecturasUltimos = 0
let turnos: { id: string; texto_crudo: string; estado: string }[] = []
let nivel0: string[] = []
let generado = ''
let llamadas: Cuerpo[] = []
let rpc: { nombre: string; args: Record<string, unknown> }[] = []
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
  if (url.includes('prueba.supabase.co/storage/v1/object/')) return json({ Key: url.split('/storage/v1/object/')[1] })
  if (url.includes('prueba.supabase.co')) {
    const tabla = url.match(/\/rest\/v1\/(?:rpc\/)?([a-z_]+)/)?.[1] ?? '-'
    const u = new URL(url)
    if (url.includes('/rpc/')) {
      const args = init?.body ? JSON.parse(String(init.body)) as Record<string, unknown> : {}
      rpc.push({ nombre: tabla, args })
      if (tabla === 'adquirir_turno_chat') return json({ resultado: 'adquirido', turno: { id: TURNO, estado: 'generating' }, ejecucion_id: '00000000-0000-4000-8000-0000000000e9' })
      if (tabla === 'completar_turno_chat') return json({ resultado: 'completado', turno: { id: TURNO, estado: 'completed', mensaje_asistente_id: `${CONV}:turno-${TURNO}` } })
      if (tabla === 'fallar_turno_chat') return json({ resultado: 'fallido', turno: { id: TURNO, estado: 'failed' } })
      return json(null)
    }
    if (tabla === 'conversaciones_chat') { const f = { id: CONV, docente_id: USUARIO, grupo_contexto_version: 0, grupo_id: GRUPO, eliminada_en: null, documento_activo: null, planeacion_activa: null, accion_pendiente: null }; return json(objeto ? f : [f]) }
    if (tabla === 'grupos') { const f = { id: GRUPO, nombre_grupo: '4° A', institucion_id: null, docente_id: USUARIO, ciclo_escolar_id: CICLO, creado_en: '2026-08-01T00:00:00Z', grado: '4', grupo: 'A', nivel_educativo: 'primaria', ciclos_escolares: { activo: true } }; return json(objeto ? f : [f]) }
    if (tabla === 'turnos_chat' && metodo === 'GET') {
      const id = u.searchParams.get('id')?.replace(/^eq\./, '')
      const t = turnos.find((x) => x.id === id)
      return json(objeto ? t ?? null : t ? [t] : [])
    }
    if (tabla === 'mensajes_chat' && metodo === 'GET') {
      if (u.searchParams.get('order')?.startsWith('creado_en.asc') && u.searchParams.get('conversacion_id')) {
        const desde = Number(u.searchParams.get('offset') ?? 0)
        return json(historial.slice(desde, desde + Number(u.searchParams.get('limit') ?? historial.length)))
      }
      if (u.searchParams.get('order')?.startsWith('creado_en.desc')) {
        lecturasUltimos++
        const filas = ultimosDespues && lecturasUltimos >= ultimosDespues.desde ? ultimosDespues.filas : historial
        return json([...filas].reverse().slice(0, Number(u.searchParams.get('limit') ?? 3)))
      }
      const id = u.searchParams.get('id')?.replace(/^eq\./, '')
      const porId = id ? historial.find((x) => x.id === id) : undefined
      if (porId) return json(objeto ? porId : [porId])
      return json(objeto ? null : [])
    }
    if (tabla === 'archivos_generados') { const f = { id: 'archivo', clase: 'conservar', estado: 'activo' }; return json(objeto ? f : [f]) }
    if (tabla === 'perfiles_docentes') { const f = { id: USUARIO, niveles: ['primaria'], nivel: 'primaria', grado: '4', grupo: 'A' }; return json(objeto ? f : [f]) }
    return json(objeto ? null : [])
  }
  return json({}, 404)
}) as typeof fetch

;(async () => {
  const { mensajeDeRespuesta, extraerVersionDe, extraerAclaracionDocumento } = await import('../lib/asistente/textoFinalChat')
  const { huellaDe } = await import('../lib/chat/parches')
  const { mapaDelDocumento, planificarEdicion, zonasParaPrompt } = await import('../lib/chat/edicionParcial')
  const { ACLARAR_ELEMENTO, MENSAJE_ACLARACION_CANCELADA, MENSAJE_OPERACION_NO_VIGENTE, textoAclaracionDocumento } = await import('../lib/asistente/versiones')
  const { aclaracionDocumentoValida } = await import('../lib/chat/resolucionDocumental')
  const turnosChat = await import('../lib/chat/turnosChat')
  // Fuera de Next no hay after(): la tarea del turno se ejecuta directamente.
  turnosChat.dependenciasReales.despues = (tarea) => { void tarea() }
  const chat = await import('../app/api/chat/route')
  let n = 0
  async function enviar(mensaje: string, referente: { id: string; texto: string } | null = { id: 'act', texto: ACT }) {
    llamadas = []; registro = []; rpc = []; lecturasUltimos = 0
    n++
    const r = await chat.POST(new Request('http://localhost/api/chat', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({
      historial: historial.slice(-4).map((f) => ({ role: f.rol === 'usuario' ? 'user' : 'assistant', content: f.texto })), accessToken: 'valido', userId: USUARIO, conversacionId: CONV, mensaje,
      requestId: `req-prueba-${String(n).padStart(4, '0')}`, mensajeUsuarioId: `${CONV}:u-${n}`, protocoloTurno: 1,
      ...(referente ? { documentoReferente: referente } : {}),
    }) }) as never)
    const crudo = await r.text()
    const completar = rpc.find((x) => x.nombre === 'completar_turno_chat')?.args
    const contenido = (completar?.p_contenido ?? null) as Record<string, unknown> | null
    const archivos = (crudo.match(/\[\[DOCUMENTO_ARCHIVO:([^\]]+)\]\]/g) ?? []).map((m) => JSON.parse(Buffer.from(m.slice(20, -2), 'base64').toString('utf-8')) as { tipo: string })
    return { crudo, completar, contenido, fallido: rpc.some((x) => x.nombre === 'fallar_turno_chat'), archivos, nivel0: llamadas.filter((l) => !l.stream && JSON.stringify(l.system ?? '').includes('nivel_ejecucion')).length, generaciones: llamadas.filter((l) => l.stream || !JSON.stringify(l.system ?? '').includes('nivel_ejecucion')), texto: mensajeDeRespuesta(crudo)?.texto ?? crudo, versionDe: extraerVersionDe(crudo).versionDe }
  }
  // Fragmento generado para la zona de la pregunta 2 de REFLEXIÓN (vista de su sección).
  const mapa = mapaDelDocumento(ACT)
  const reflexion = mapa.unidades.find((u) => u.tipo === 'seccion' && u.rotulo.includes('REFLEXIÓN'))!
  const instrucciones = mapa.unidades.find((u) => u.tipo === 'seccion' && u.rotulo.includes('INSTRUCCIONES'))!
  const plan = planificarEdicion(ACT, { cambios: [{ operacion: 'reformular', objetivo: [`${reflexion.id}.R2`] }] })
  const zona = plan.via === 'parches' ? zonasParaPrompt(ACT, plan.plan).zonas[0] : null
  const FRAGMENTO = `@@ZONA:R2@@\n${(zona?.actual ?? '').replace(PREGUNTA_2, PREGUNTA_2_NUEVA)}`
  const ESPERADO = ACT.replace(PREGUNTA_2, PREGUNTA_2_NUEVA)
  const ambigua = clasif({ intencion_principal: 'editar_documento_activo', nivel_ejecucion: 4, relacion_documento_activo: 'modifica', alcance_edicion: { cambios: [{ operacion: 'reformular', objetivo: [], referencia: { numero: 2, seccion: null, elemento: null } }] } })

  // ---------- 1. Referencia ambigua → aclaración estructurada ----------
  historial = BASE; turnos = []
  nivel0 = [ambigua]
  const r1 = await enviar(INSTRUCCION)
  const acl = aclaracionDocumentoValida(r1.contenido?.aclaracionDocumento)
  verificar(r1.texto.startsWith(ACLARAR_ELEMENTO) && /1\. El número 2 de «INSTRUCCIONES»/.test(r1.texto) && /2\. La pregunta 2 de «PREGUNTAS DE REFLEXIÓN»/.test(r1.texto) && !/S\d+\.R\d/.test(r1.texto) && (r1.texto.match(/^\d\. /gm) ?? []).length === 2,
    '1a. «El número 2» con un 2 en dos secciones: solo los dos candidatos reales, por su nombre natural (paso sin suponer: número y sección; pregunta por su forma) y nunca un identificador interno')
  verificar(!!acl?.operacion && acl.instruccion === INSTRUCCION && acl.operacion.documento.id === 'act' && acl.operacion.documento.huella === huellaDe(ACT) && acl.operacion.cambio.operacion === 'reformular' && acl.operacion.formato === 'word' && acl.opciones.every((o) => o.id === 'act' && !!o.unidad),
    '1b. Persistida con el turno: instrucción original completa, documento y huella exactos, alcance, restricciones y formato pedido')
  verificar(r1.nivel0 === 1 && r1.generaciones.length === 0 && !r1.versionDe && !r1.archivos.length, '1c. Una sola llamada (Nivel0), sin redacción, sin versión ni archivo')

  // Estado tras la aclaración: su mensaje y la copia del turno (autoridad).
  const MENSAJE_ACL = fila(`turno-${TURNO_ACL}`, 'asistente', textoAclaracionDocumento(acl!.opciones), { aclaracionDocumento: acl }, 3)
  const CON_ACL = [...BASE, fila('u1', 'usuario', INSTRUCCION, {}, 2), MENSAJE_ACL]
  const TURNO_COPIA = { id: TURNO_ACL, estado: 'completed', texto_crudo: r1.crudo }
  const preparar = () => { historial = CON_ACL; turnos = [TURNO_COPIA]; ultimosDespues = null }

  // ---------- 2. Selección inequívoca: continuación determinista ----------
  preparar(); generado = FRAGMENTO
  const r2 = await enviar('La de reflexión')
  const final = String(r2.contenido?.contenidoDocumento ?? '')
  const promptGeneracion = JSON.stringify(r2.generaciones.map((g) => g.messages))
  verificar(r2.nivel0 === 0 && registro.some((l) => l.includes('[EDICION] operación pendiente continuada · via=eleccion')),
    '2a. «La de reflexión»: la respuesta solo fija el objetivo; sin llamada a Nivel0')
  verificar(promptGeneracion.includes('más fácil de comprender') && !/\\"La de reflexión\\"/.test(promptGeneracion.split('Zonas')[0] ?? ''),
    '2b. La redacción recibe la instrucción ORIGINAL completa (no la respuesta breve)')
  verificar(final === ESPERADO && r2.contenido?.versionDe === 'act', '2c. Conservación exacta: cambia solo la pregunta 2 de REFLEXIÓN; el paso 2 y todo lo demás quedan idénticos; nueva versión del mismo documento')
  verificar(r2.archivos.some((a) => a.tipo === 'word'), '2d. Formato original conservado: la respuesta breve entrega el Word que pidió la instrucción')

  // ---------- 3. Vigencia ----------
  preparar(); generado = FRAGMENTO
  const editado = ACT.replace('Midan el agua', 'Midan con cuidado el agua')
  historial = [...CON_ACL.slice(0, 1), fila('act', 'asistente', 'Listo, preparé tu actividad en Word.', { contenidoDocumento: editado, archivo: ARCHIVO, archivos: [ARCHIVO] }, 1), ...CON_ACL.slice(2)]
  const r3 = await enviar('La de reflexión', { id: 'act', texto: editado })
  verificar(r3.texto.includes(MENSAJE_OPERACION_NO_VIGENTE) && r3.generaciones.length === 0 && !r3.contenido?.contenidoDocumento, '3a. Documento modificado después de la pregunta (otra huella): no se ejecuta, sin redacción')
  preparar(); generado = FRAGMENTO
  ultimosDespues = { desde: 2, filas: [...CON_ACL, fila('u2', 'usuario', 'La de reflexión', {}, 4), fila('turno-otro', 'asistente', 'Otra respuesta', {}, 5)] }
  const r3b = await enviar('La de reflexión')
  verificar(r3b.fallido && !r3b.completar && rpc.some((x) => x.nombre === 'fallar_turno_chat' && x.args.p_codigo === 'error_persistencia'),
    '3b. La aclaración dejó de ser la última antes de persistir (otra continuación ya respondió): el turno falla sin guardar nada')
  preparar(); generado = FRAGMENTO
  historial = [...CON_ACL, fila('u2', 'usuario', 'La de reflexión', {}, 4), fila(`turno-${TURNO}`, 'asistente', ESPERADO, { contenidoDocumento: ESPERADO, versionDe: 'act' }, 5)]
  nivel0 = [clasif({ intencion_principal: 'conversacion_general', relacion_documento_activo: 'sin_relacion' })]
  const r3c = await enviar('La de reflexión')
  verificar(!registro.some((l) => l.includes('operación pendiente continuada')) && !r3c.contenido?.contenidoDocumento, '3c. Segunda continuación de una aclaración ya respondida: no se vuelve a ejecutar')
  preparar(); generado = FRAGMENTO
  turnos = [{ ...TURNO_COPIA, texto_crudo: r1.crudo.replace(/\[\[ACLARACION_DOCUMENTO:[^\]]+\]\]/, '') }]
  nivel0 = [clasif({ intencion_principal: 'conversacion_general', relacion_documento_activo: 'sin_relacion' })]
  const r3d = await enviar('La de reflexión')
  verificar(!registro.some((l) => l.includes('operación pendiente continuada')) && !r3d.contenido?.contenidoDocumento, '3d. Aclaración alterada fuera del servidor (no coincide con la copia del turno): no se continúa')

  // ---------- 4. Intención del docente ----------
  preparar()
  const r4 = await enviar('cancela')
  verificar(r4.texto.includes(MENSAJE_ACLARACION_CANCELADA) && r4.nivel0 === 0 && r4.generaciones.length === 0 && !r4.contenido?.contenidoDocumento, '4a. Cancelación explícita (la lectura cerrada de las propuestas pendientes): sin Nivel0; nada cambia y la aclaración deja de estar vigente')
  preparar()
  nivel0 = [clasif({ intencion_principal: 'conversacion_general', relacion_documento_activo: 'sin_relacion', respuesta_aclaracion: 'cancela' })]
  const r4b = await enviar('No, mejor no')
  verificar(r4b.texto.includes(MENSAJE_ACLARACION_CANCELADA) && r4b.nivel0 === 1 && r4b.generaciones.length === 0 && !r4b.contenido?.contenidoDocumento, '4a-2. Cancelación que requiere comprensión («No, mejor no»): Nivel0 (regla 31) la reconoce; nada cambia')
  preparar(); generado = 'Tu grupo tiene veinticinco alumnos registrados.'
  nivel0 = [clasif({ intencion_principal: 'conversacion_general', relacion_documento_activo: 'sin_relacion' })]
  const r4c = await enviar('¿Me recuerdas cuántos alumnos tiene mi grupo actualmente?')
  verificar(!r4c.texto.includes(ACLARAR_ELEMENTO) && !registro.some((l) => l.includes('operación pendiente continuada')) && !r4c.contenido?.versionDe, '4b. Cambio de tema: se atiende como siempre, sin quedar atrapado en la aclaración')
  preparar()
  nivel0 = [clasif({ intencion_principal: 'editar_documento_activo', nivel_ejecucion: 4, relacion_documento_activo: 'modifica', alcance_edicion: { cambios: [{ operacion: 'ampliar', objetivo: [`${instrucciones.id}.R4`] }] } })]
  generado = `@@ZONA:R4@@\n4. Midan el agua que salió por abajo, anoten los resultados y compárenlos con su predicción.`
  const r4d = await enviar('Amplía el último paso de las instrucciones')
  verificar(!registro.some((l) => l.includes('operación pendiente continuada')) && r4d.nivel0 === 1, '4c. Solicitud nueva e independiente: Nivel0 la atiende con su propio alcance, no la operación anterior')
  preparar()
  const r4e = await enviar('La de instrucciones o la de reflexión')
  verificar(r4e.texto.startsWith(ACLARAR_ELEMENTO) && !!extraerAclaracionDocumento(r4e.crudo).aclaracionDocumento && r4e.generaciones.length === 0 && r4e.nivel0 === 0, '4d. Respuesta imprecisa (señala más de una opción): repite la misma pregunta con sus opciones vigentes, sin IA')
  const duda: boolean[] = []
  for (const r of ['mmm', 'no sé', 'déjame pensar']) {
    preparar()
    nivel0 = [clasif({ intencion_principal: 'conversacion_general', relacion_documento_activo: 'sin_relacion', respuesta_aclaracion: 'duda' })]
    const x = await enviar(r)
    duda.push(x.texto.startsWith(ACLARAR_ELEMENTO) && !!extraerAclaracionDocumento(x.crudo).aclaracionDocumento && !x.texto.includes(MENSAJE_ACLARACION_CANCELADA) && x.generaciones.length === 0 && x.nivel0 === 1)
  }
  verificar(duda.every(Boolean), '4d-2. Duda («mmm», «no sé», «déjame pensar»; Nivel0 regla 31): la operación sigue pendiente y se repite la misma pregunta; nunca se cancela')
  preparar()
  nivel0 = [clasif({ intencion_principal: 'conversacion_general', relacion_documento_activo: 'sin_relacion' })]
  const r4h = await enviar('mmm')
  verificar(r4h.texto.startsWith(ACLARAR_ELEMENTO) && !r4h.texto.includes(MENSAJE_ACLARACION_CANCELADA), '4d-3. Sin respuesta a la aclaración ni otra solicitud: se repite la pregunta (la falta de respuesta nunca cancela)')
  preparar(); generado = FRAGMENTO
  nivel0 = [clasif({ intencion_principal: 'editar_documento_activo', nivel_ejecucion: 4, relacion_documento_activo: 'modifica', alcance_edicion: { cambios: [{ operacion: 'reformular', objetivo: [`${reflexion.id}.R2`] }] } })]
  const r4f = await enviar('La que está hacia el final')
  verificar(registro.some((l) => l.includes('operación pendiente continuada · via=nivel0')) && String(r4f.contenido?.contenidoDocumento ?? '') === ESPERADO && r4f.nivel0 === 1,
    '4e. Respuesta que requiere comprensión semántica: Nivel0 señala UNO de los candidatos y se continúa la operación original')

  // ---------- 5. Recarga de la conversación ----------
  preparar(); generado = FRAGMENTO
  const r5 = await enviar('2')
  verificar(String(r5.contenido?.contenidoDocumento ?? '') === ESPERADO && r5.nivel0 === 0, '5a. Tras recargar (historial y aclaración leídos de la base): «2» continúa la operación guardada')

  // ---------- 6. Referencias resueltas sin aclarar ----------
  historial = BASE; turnos = []; generado = FRAGMENTO
  nivel0 = [clasif({ intencion_principal: 'editar_documento_activo', nivel_ejecucion: 4, relacion_documento_activo: 'modifica', alcance_edicion: { cambios: [{ operacion: 'reformular', objetivo: [], referencia: { numero: 2, seccion: 'reflexión', elemento: 'pregunta' } }] } })]
  const r6 = await enviar('Haz más fácil la pregunta 2 de reflexión')
  verificar(!r6.texto.includes(ACLARAR_ELEMENTO) && String(r6.completar?.p_texto_final ?? '').trim() === ESPERADO && r6.contenido?.versionDe === 'act', '6a. Número y sección inequívocos: se ejecuta directamente, sin aclaración')
  historial = BASE
  nivel0 = [clasif({ intencion_principal: 'editar_documento_activo', nivel_ejecucion: 4, relacion_documento_activo: 'modifica', alcance_edicion: { cambios: [{ operacion: 'reformular', objetivo: [], referencia: { numero: 9, seccion: null, elemento: null } }] } })]
  const r6b = await enviar('Haz más fácil el número 9')
  verificar(/No encontré ese elemento/.test(r6b.texto) && /2 secciones numeradas: «INSTRUCCIONES» \(1–4\) y «PREGUNTAS DE REFLEXIÓN» \(1–4\)/.test(r6b.texto) && !/8 preguntas/.test(r6b.texto) && r6b.generaciones.length === 0,
    '6b. No encontrado: dice qué hay por sección (nunca «8 preguntas»), sin cambios')
  historial = BASE
  nivel0 = [clasif({ intencion_principal: 'editar_documento_activo', nivel_ejecucion: 4, relacion_documento_activo: 'modifica' })]
  const r6c = await enviar('Modifícalo para que sea más claro')
  verificar(!/8 preguntas/.test(r6c.texto) && /2 secciones numeradas/.test(r6c.texto), '6c. Aclaración sin objetivo: describe los elementos por sección, no «8 preguntas»')
  historial = BASE; generado = FRAGMENTO
  nivel0 = [clasif({ intencion_principal: 'editar_documento_activo', nivel_ejecucion: 4, relacion_documento_activo: 'modifica', alcance_edicion: { cambios: [{ operacion: 'reformular', objetivo: ['R2'] }] } })]
  const r6d = await enviar('Reformula la 2')
  verificar(r6d.texto.startsWith(ACLARAR_ELEMENTO) && !!aclaracionDocumentoValida(r6d.contenido?.aclaracionDocumento)?.operacion, '6d. «R2» ambiguo (Nivel0 con un identificador sin sección): la misma aclaración estructurada')

  console.info(`\n${total - fallos}/${total} verificaciones correctas`)
  if (fallos) { console.info(`${fallos} prueba(s) fallaron.`); process.exit(1) }
  console.info('Todas las pruebas pasaron.')
  process.exit(0)
})()
