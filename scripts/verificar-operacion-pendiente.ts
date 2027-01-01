// Operación de EDICIÓN pendiente (contrato aclaracionDocumento ampliado) — sin
// red y sin IA real: POST real de /api/chat dentro de un turno duradero
// (protocolo 1). Supabase simulado CON ESTADO, como el servidor real: el cliente
// inserta el mensaje del docente, adquirir_turno_chat crea el turno,
// completar_turno_chat guarda el mensaje del asistente y su copia en turnos_chat
// (o lo rechaza con las MISMAS restricciones del contrato SQL: las funciones
// reales de las migraciones, en un PostgreSQL local), fallar_turno_chat lo marca
// fallido. Anthropic y Storage simulados.
//   TURNOS_PG="postgresql://postgres@127.0.0.1:54329" npx tsx scripts/verificar-operacion-pendiente.ts

export {}

process.env.NEXT_PUBLIC_SUPABASE_URL = 'https://prueba.supabase.co'
process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY = 'anon-prueba'
process.env.SUPABASE_SERVICE_ROLE_KEY = 'servicio-prueba'
process.env.ANTHROPIC_API_KEY = 'prueba-sin-red'
process.env.OPENAI_API_KEY = 'prueba-sin-red'

import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { clavesContenidoVigentes } from './apoyo-contrato-vigente'
import { spawnSync } from 'node:child_process'

let fallos = 0
let total = 0
function verificar(ok: boolean, nombre: string) { total++; if (!ok) fallos++; console.info(`${ok ? '✓' : '✗'} ${nombre}`) }
let registro: string[] = []
console.log = (...a: unknown[]) => { registro.push(a.map(String).join(' ')) }
console.error = (...a: unknown[]) => { registro.push(a.map(String).join(' ')) }
console.warn = (...a: unknown[]) => { registro.push(a.map(String).join(' ')) }

// ---------- Contrato SQL real (PostgreSQL local, base temporal) ----------
const SERVIDOR = process.env.TURNOS_PG ?? 'postgresql://postgres@127.0.0.1:54329'
if (!/^postgresql:\/\/[^@]+@(127\.0\.0\.1|localhost):/.test(SERVIDOR)) { console.info('DETENIDO: solo un PostgreSQL local'); process.exit(1) }
const BASE_SQL = `operacion_pendiente_ruta_${process.pid}`
const psql = (url: string, sql: string) => spawnSync('psql', ['-X', '-q', '-At', '-v', 'ON_ERROR_STOP=1', url], { input: sql, encoding: 'utf-8' })
const RAIZ = join(__dirname, '..')
{
  const c = psql(`${SERVIDOR}/postgres`, `create database ${BASE_SQL};`)
  if (c.status !== 0) { console.info(`DETENIDO: sin PostgreSQL local (${c.stderr.trim()})`); process.exit(1) }
  const roles = `do $$ begin if not exists (select from pg_roles where rolname = 'anon') then create role anon nologin; end if; if not exists (select from pg_roles where rolname = 'authenticated') then create role authenticated nologin; end if; if not exists (select from pg_roles where rolname = 'service_role') then create role service_role nologin; end if; end $$;`
  const r = psql(`${SERVIDOR}/${BASE_SQL}`, roles + readFileSync(join(RAIZ, 'supabase/migrations/20261231000003_residuales_ambito.sql'), 'utf8') + readFileSync(join(RAIZ, 'supabase/migrations/20261231000004_aclaracion_operacion_pendiente.sql'), 'utf8') + readFileSync(join(RAIZ, 'supabase/migrations/20270101000001_operacion_pendiente_formatos.sql'), 'utf8'))
  if (r.status !== 0) { console.info(`DETENIDO: no se cargó el contrato SQL (${r.stderr.trim()})`); process.exit(1) }
}
const cerrarBase = () => { psql(`${SERVIDOR}/postgres`, `drop database if exists ${BASE_SQL} with (force);`) }
// Lista cerrada de claves y exclusividad de completar_turno_chat (su definición vigente).
const CLAVES_CONTENIDO = clavesContenidoVigentes(RAIZ)
const sqlVale = (fn: string, valor: unknown) => psql(`${SERVIDOR}/${BASE_SQL}`, `select coalesce(public.${fn}('${JSON.stringify(valor).replace(/'/g, "''")}'::jsonb)::text, 'NULL');`).stdout.trim() === 'true'
function contenidoAceptado(c: Record<string, unknown> | null): boolean {
  if (!c) return true
  if (!CLAVES_CONTENIDO.length || Object.keys(c).some((k) => !CLAVES_CONTENIDO.includes(k))) return false
  if ('aclaracionDocumento' in c && (['versionDe', 'documentoOrigenId', 'restauraVersion', 'aclaracionVersion'].some((k) => k in c) || !sqlVale('aclaracion_documento_valida', c.aclaracionDocumento))) return false
  if ('residuales' in c && !sqlVale('residuales_material_validos', c.residuales)) return false
  return true
}

const USUARIO = '00000000-0000-4000-8000-00000000000a'
const CONV = '00000000-0000-4000-8000-0000000000c1'
const GRUPO = '00000000-0000-4000-8000-0000000000a1'
const CICLO = '00000000-0000-4000-8000-0000000000e1'
const ACT = readFileSync(join(__dirname, 'fixtures/estructura/r44-actividad-guardianes-agua-4.txt'), 'utf8').replace(/\n$/, '')
const PREGUNTA_2 = '2. ¿A dónde pudo irse el agua que no salió por abajo ni quedó en el charco?'
const PREGUNTA_2_NUEVA = '2. ¿Hacia dónde se fue el agua que no salió por abajo ni se quedó en el charco?'
const INSTRUCCION = 'Modifica el número 2 para que sea más fácil de comprender para mis alumnos y entrégamela en Word.'

const json = (c: unknown, s = 200) => new Response(JSON.stringify(c), { status: s, headers: { 'content-type': 'application/json' } })
const sse = (e: { type: string }) => `event: ${e.type}\ndata: ${JSON.stringify(e)}\n\n`
type Cuerpo = { stream?: boolean; messages: { role: string; content: unknown }[]; system?: unknown }
type Fila = { id: string; rol: string; texto: string; contenido: Record<string, unknown>; creado_en: string }
type Turno = { id: string; estado: string; texto_crudo: string | null; creado_en: string; mensaje_usuario_id: string | null }
let reloj = 0
const ahora = () => new Date(Date.UTC(2026, 11, 29, 10, 0, reloj++)).toISOString()
const ARCHIVO = { tipo: 'word', nombre: 'ACTIVIDAD.docx', url: 'https://prueba.supabase.co/storage/v1/object/sign/documentos-generados-ia/a.docx?token=firma' }
let mensajes: Fila[] = []
let turnos: Turno[] = []
const reiniciar = () => { reloj = 0; turnos = []; mensajes = [{ id: `${CONV}:u0`, rol: 'usuario', texto: 'Prepárame una hoja de actividades', contenido: {}, creado_en: ahora() }, { id: `${CONV}:act`, rol: 'asistente', texto: 'Listo, preparé tu actividad en Word.', contenido: { contenidoDocumento: ACT, archivo: ARCHIVO, archivos: [ARCHIVO] }, creado_en: ahora() }] }
// Fallas inyectadas: persistencia del siguiente turno, lectura de turnos,
// un mensaje del asistente escrito por otro medio durante la generación.
let fallarCompletar = false
let fallarLecturaTurnos = false
let durante: (() => void) | null = null
let nivel0: string[] = []
let generado = ''
let llamadas: Cuerpo[] = []
let rpc: { nombre: string; args: Record<string, unknown> }[] = []
const clasif = (o: Record<string, unknown>) => JSON.stringify({ nivel_ejecucion: 3, requiere_ia: true, requiere_contexto_memoria: true, ...o })
let siguienteTurno = 0

globalThis.fetch = (async (entrada: RequestInfo | URL, init?: RequestInit) => {
  const url = typeof entrada === 'string' ? entrada : entrada instanceof URL ? entrada.href : entrada.url
  const objeto = new Headers(init?.headers).get('accept')?.includes('vnd.pgrst.object') ?? false
  const metodo = (init?.method ?? 'GET').toUpperCase()
  if (url.includes('/auth/v1/user')) return json({ id: USUARIO, aud: 'authenticated', role: 'authenticated', email: 'a@prueba.mx', app_metadata: {}, user_metadata: {}, created_at: '2026-01-01T00:00:00Z' })
  if (url.includes('api.anthropic.com')) {
    const cuerpo = JSON.parse(String(init?.body)) as Cuerpo
    llamadas.push(cuerpo)
    // Un mensaje escrito por otro medio mientras se redacta (no en Nivel0).
    if (durante && !JSON.stringify(cuerpo.system ?? '').includes('nivel_ejecucion')) { durante(); durante = null }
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
    const eq = (k: string) => u.searchParams.get(k)?.replace(/^eq\./, '')
    if (url.includes('/rpc/')) {
      const args = init?.body ? JSON.parse(String(init.body)) as Record<string, unknown> : {}
      rpc.push({ nombre: tabla, args })
      if (tabla === 'adquirir_turno_chat') {
        const t: Turno = { id: `00000000-0000-4000-8000-${String(++siguienteTurno).padStart(12, '0')}`, estado: 'generating', texto_crudo: null, creado_en: ahora(), mensaje_usuario_id: String(args.p_mensaje_usuario_id ?? '') }
        turnos.push(t)
        return json({ resultado: 'adquirido', turno: { id: t.id, estado: 'generating' }, ejecucion_id: '00000000-0000-4000-8000-0000000000e9' })
      }
      if (tabla === 'completar_turno_chat') {
        const t = turnos.find((x) => x.id === args.p_turno_id)
        const contenido = (args.p_contenido ?? null) as Record<string, unknown> | null
        if (!t || t.estado !== 'generating') return json({ resultado: 'rechazado' })
        if (fallarCompletar || !contenidoAceptado(contenido)) { fallarCompletar = false; return json({ code: 'P0001', message: 'contenido_invalido', details: null, hint: null }, 400) }
        t.estado = 'completed'; t.texto_crudo = String(args.p_texto_crudo ?? '')
        if (args.p_materializar) mensajes.push({ id: `${CONV}:turno-${t.id}`, rol: 'asistente', texto: String(args.p_texto_final ?? ''), contenido: contenido ?? {}, creado_en: ahora() })
        return json({ resultado: 'completado', turno: { id: t.id, estado: 'completed', mensaje_asistente_id: `${CONV}:turno-${t.id}` } })
      }
      if (tabla === 'fallar_turno_chat') { const t = turnos.find((x) => x.id === args.p_turno_id); if (t) t.estado = 'failed'; return json({ resultado: 'fallido' }) }
      return json(null)
    }
    if (tabla === 'conversaciones_chat') { const f = { id: CONV, docente_id: USUARIO, grupo_contexto_version: 0, grupo_id: GRUPO, eliminada_en: null, documento_activo: null, planeacion_activa: null, accion_pendiente: null }; return json(objeto ? f : [f]) }
    if (tabla === 'grupos') { const f = { id: GRUPO, nombre_grupo: '4° A', institucion_id: null, docente_id: USUARIO, ciclo_escolar_id: CICLO, creado_en: '2026-08-01T00:00:00Z', grado: '4', grupo: 'A', nivel_educativo: 'primaria', ciclos_escolares: { activo: true } }; return json(objeto ? f : [f]) }
    if (tabla === 'turnos_chat' && metodo === 'GET') {
      if (fallarLecturaTurnos) return json({ message: 'timeout' }, 500)
      const id = eq('id')
      if (id) { const t = turnos.find((x) => x.id === id); return json(objeto ? t ?? null : t ? [t] : []) }
      const desde = u.searchParams.get('creado_en')?.replace(/^gt\./, '')
      return json(turnos.filter((x) => !desde || x.creado_en > desde))
    }
    if (tabla === 'mensajes_chat' && metodo === 'GET') {
      const orden = [...mensajes].sort((a, b) => a.creado_en.localeCompare(b.creado_en))
      if (u.searchParams.get('order')?.startsWith('creado_en.asc') && eq('conversacion_id')) {
        const desde = Number(u.searchParams.get('offset') ?? 0)
        return json(orden.slice(desde, desde + Number(u.searchParams.get('limit') ?? orden.length)))
      }
      if (u.searchParams.get('order')?.startsWith('creado_en.desc')) {
        const rol = eq('rol')
        return json(orden.filter((x) => !rol || x.rol === rol).reverse().slice(0, Number(u.searchParams.get('limit') ?? 3)))
      }
      const id = eq('id')
      const porId = id ? mensajes.find((x) => x.id === id) : undefined
      return json(objeto ? porId ?? null : porId ? [porId] : [])
    }
    if (tabla === 'archivos_generados') { const f = { id: 'archivo', clase: 'conservar', estado: 'activo' }; return json(objeto ? f : [f]) }
    if (tabla === 'perfiles_docentes') { const f = { id: USUARIO, niveles: ['primaria'], nivel: 'primaria', grado: '4', grupo: 'A' }; return json(objeto ? f : [f]) }
    return json(objeto ? null : [])
  }
  return json({}, 404)
}) as typeof fetch

;(async () => {
  const turnosChat = await import('../lib/chat/turnosChat')
  // Fuera de Next no hay after(): la tarea del turno se ejecuta directamente.
  turnosChat.dependenciasReales.despues = (tarea) => { void tarea() }
  const { mensajeDeRespuesta, extraerAclaracionDocumento } = await import('../lib/asistente/textoFinalChat')
  const { huellaDe } = await import('../lib/chat/parches')
  const { mapaDelDocumento, planificarEdicion, zonasParaPrompt } = await import('../lib/chat/edicionParcial')
  const { ACLARAR_ELEMENTO, MENSAJE_ACLARACION_CANCELADA, MENSAJE_OPERACION_NO_VIGENTE, MENSAJE_OPERACION_NO_RECUPERABLE } = await import('../lib/asistente/versiones')
  const { aclaracionDocumentoValida, contratoAclaracion } = await import('../lib/chat/contratoAclaracion')
  const chat = await import('../app/api/chat/route')
  let n = 0
  // Como el cliente: inserta el mensaje del docente y pide el turno con su identidad.
  async function enviar(mensaje: string, referente: { id: string; texto: string } = { id: 'act', texto: ACT }) {
    llamadas = []; registro = []; rpc = []
    n++
    const idUsuario = `${CONV}:u-${n}`
    const previo = [...mensajes].sort((a, b) => a.creado_en.localeCompare(b.creado_en)).slice(-4)
    mensajes.push({ id: idUsuario, rol: 'usuario', texto: mensaje, contenido: {}, creado_en: ahora() })
    const r = await chat.POST(new Request('http://localhost/api/chat', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({
      historial: previo.map((f) => ({ role: f.rol === 'usuario' ? 'user' : 'assistant', content: f.texto })), accessToken: 'valido', userId: USUARIO, conversacionId: CONV, mensaje,
      requestId: `req-prueba-${String(n).padStart(4, '0')}`, mensajeUsuarioId: idUsuario, protocoloTurno: 1, documentoReferente: referente,
    }) }) as never)
    const crudo = await r.text()
    const completar = rpc.find((x) => x.nombre === 'completar_turno_chat')?.args
    const contenido = (completar?.p_contenido ?? null) as Record<string, unknown> | null
    const archivos = (crudo.match(/\[\[DOCUMENTO_ARCHIVO:([^\]]+)\]\]/g) ?? []).map((m) => JSON.parse(Buffer.from(m.slice(20, -2), 'base64').toString('utf-8')) as { tipo: string })
    const guardado = mensajes.find((m) => m.id === `${CONV}:turno-${turnos[turnos.length - 1]?.id}`)
    return { crudo, completar, contenido, guardado, fallido: rpc.some((x) => x.nombre === 'fallar_turno_chat'), archivos, nivel0: llamadas.filter((l) => !l.stream && JSON.stringify(l.system ?? '').includes('nivel_ejecucion')).length, generaciones: llamadas.filter((l) => l.stream || !JSON.stringify(l.system ?? '').includes('nivel_ejecucion')), texto: mensajeDeRespuesta(crudo)?.texto ?? crudo }
  }
  const documentoFinal = (x: Awaited<ReturnType<typeof enviar>>) => String(x.guardado?.contenido.contenidoDocumento ?? x.guardado?.texto ?? '').trim()
  const continuada = (via: string) => registro.some((l) => l.includes(`[EDICION] operación pendiente continuada · via=${via}`))
  // Fragmento generado para la zona de la pregunta 2 de REFLEXIÓN (vista de su sección).
  const mapa = mapaDelDocumento(ACT)
  const reflexion = mapa.unidades.find((u) => u.tipo === 'seccion' && u.rotulo.includes('REFLEXIÓN'))!
  const instrucciones = mapa.unidades.find((u) => u.tipo === 'seccion' && u.rotulo.includes('INSTRUCCIONES'))!
  const plan = planificarEdicion(ACT, { cambios: [{ operacion: 'reformular', objetivo: [`${reflexion.id}.R2`] }] })
  const zona = plan.via === 'parches' ? zonasParaPrompt(ACT, plan.plan).zonas[0] : null
  const FRAGMENTO = `@@ZONA:R2@@\n${(zona?.actual ?? '').replace(PREGUNTA_2, PREGUNTA_2_NUEVA)}`
  const ESPERADO = ACT.replace(PREGUNTA_2, PREGUNTA_2_NUEVA)
  const AMBIGUA = clasif({ intencion_principal: 'editar_documento_activo', nivel_ejecucion: 4, relacion_documento_activo: 'modifica', formato_documento_activo: 'word', alcance_edicion: { cambios: [{ operacion: 'reformular', objetivo: [], referencia: { numero: 2, seccion: null, elemento: null } }] } })
  const DUDA = clasif({ intencion_principal: 'conversacion_general', relacion_documento_activo: 'sin_relacion', respuesta_aclaracion: 'duda' })
  const SIN_RELACION = clasif({ intencion_principal: 'conversacion_general', relacion_documento_activo: 'sin_relacion' })
  const conAclaracion = async () => { reiniciar(); nivel0 = [AMBIGUA]; return enviar(INSTRUCCION) }

  // ---------- 0. Contrato persistible centralizado ----------
  {
    const base = { instruccion: INSTRUCCION, opciones: [{ fuente: 'conversacion' as const, id: 'act', titulo: 'a', unidad: '1.2' }, { fuente: 'conversacion' as const, id: 'act', titulo: 'b', unidad: '2.2' }], operacion: { tipo: 'edicion' as const, documento: { id: 'act', huella: huellaDe(ACT) }, cambio: { operacion: 'reformular' as const, objetivo: ['S4.R2'], referencia: null, destino: null } as never, formato: 'word' as const } }
    const conMetadatos = { ...base, mensajeId: 'turno-x', turnoId: 'x' }
    const c = contratoAclaracion(conMetadatos as never)
    verificar(!!c && !('mensajeId' in c) && !('turnoId' in c) && Object.keys(c.operacion!.cambio).join() === 'operacion' && sqlVale('aclaracion_documento_valida', c) && !sqlVale('aclaracion_documento_valida', conMetadatos),
      '0a. Un solo constructor: copia solo los campos autorizados (sin metadatos de lectura ni objetivo); lo acepta el contrato SQL real, que rechaza el objeto con metadatos')
  }

  // ---------- 1. Secuencia real: ambigua con Word → «No sé.» → «La de reflexión.» ----------
  const r1 = await conAclaracion()
  const acl1 = aclaracionDocumentoValida(r1.guardado?.contenido.aclaracionDocumento)
  verificar(r1.texto.startsWith(ACLARAR_ELEMENTO) && /1\. El número 2 de «INSTRUCCIONES»/.test(r1.texto) && /2\. La pregunta 2 de «PREGUNTAS DE REFLEXIÓN»/.test(r1.texto) && !/S\d+\.R\d/.test(r1.texto),
    '1a. Solicitud ambigua: solo los dos candidatos reales, por su nombre natural, sin identificadores internos')
  verificar(!!acl1?.operacion && acl1.instruccion === INSTRUCCION && acl1.operacion.documento.huella === huellaDe(ACT) && acl1.operacion.formato === 'word' && !r1.fallido,
    '1b. Persistida y ACEPTADA por el contrato SQL real: instrucción original, documento, huella, alcance y formato Word')
  nivel0 = [DUDA]
  const r2 = await enviar('No sé.')
  const acl2 = aclaracionDocumentoValida(r2.guardado?.contenido.aclaracionDocumento)
  verificar(!r2.fallido && r2.texto.startsWith(ACLARAR_ELEMENTO) && !!acl2 && JSON.stringify(acl2) === JSON.stringify(acl1) && r2.nivel0 === 1 && r2.generaciones.length === 0,
    '1c. «No sé.» (duda): repite la pregunta y el turno se COMPLETA; el contrato repetido es idéntico y lo acepta el SQL real (sin el aviso de respuesta incompleta)')
  generado = FRAGMENTO
  const r3 = await enviar('La de reflexión.')
  const prompt3 = JSON.stringify(r3.generaciones.map((g) => g.messages))
  verificar(continuada('eleccion') && r3.nivel0 === 0, '1d. «La de reflexión.»: selección inequívoca del contrato guardado, sin otra llamada a Nivel0')
  verificar(prompt3.includes('más fácil de comprender'), '1e. La redacción recibe la instrucción ORIGINAL completa')
  verificar(documentoFinal(r3) === ESPERADO && r3.guardado?.contenido.versionDe === 'act' && r3.archivos.some((a) => a.tipo === 'word'),
    '1f. Modificación localizada exacta (solo la pregunta 2 de REFLEXIÓN), nueva versión del mismo documento y Word entregado')
  nivel0 = [SIN_RELACION]
  const r4 = await enviar('La de reflexión.')
  verificar(!continuada('eleccion') && !continuada('nivel0') && !r4.guardado?.contenido.versionDe, '1g. La misma respuesta otra vez: la operación ya se ejecutó; no hay doble ejecución')

  // ---------- 2. Falla de persistencia: no consume ni pierde la operación ----------
  await conAclaracion()
  nivel0 = [DUDA]; fallarCompletar = true
  const f2 = await enviar('No sé.')
  verificar(f2.fallido && !f2.guardado, '2a. Falla simulada de persistencia en «No sé.»: el turno queda fallido, sin mensaje')
  generado = FRAGMENTO
  const f3 = await enviar('La de reflexión.')
  verificar(continuada('eleccion') && f3.nivel0 === 0 && documentoFinal(f3) === ESPERADO && f3.archivos.some((a) => a.tipo === 'word'),
    '2b. Tras la falla, «La de reflexión.» continúa la operación GUARDADA (turnos_chat), sin reconstruirla por inferencia ni llamar a Nivel0')
  nivel0 = [SIN_RELACION]
  await enviar('La de reflexión.')
  verificar(!continuada('eleccion') && mensajes.filter((m) => m.contenido.versionDe === 'act').length === 1, '2c. Una sola ejecución: sin versión duplicada')

  // ---------- 3. Estado no recuperable con certeza: no se modifica nada ----------
  await conAclaracion()
  turnos.push({ id: '00000000-0000-4000-8000-0000000009a1', estado: 'completed', texto_crudo: 'otra', creado_en: ahora(), mensaje_usuario_id: null })
  const i1 = await enviar('La de reflexión.')
  verificar(i1.texto.includes(MENSAJE_OPERACION_NO_RECUPERABLE) && i1.nivel0 === 0 && i1.generaciones.length === 0 && !i1.guardado?.contenido.versionDe, '3a. Un turno posterior completado sin mensaje: estado incierto → sin cambios y sin inferencia')
  await conAclaracion()
  fallarLecturaTurnos = true
  const i2 = await enviar('La de reflexión.')
  fallarLecturaTurnos = false
  verificar(i2.texto.includes(MENSAJE_OPERACION_NO_RECUPERABLE) && i2.nivel0 === 0 && i2.generaciones.length === 0, '3b. Lectura de turnos fallida: no se ejecuta ni se infiere')
  await conAclaracion()
  const ultimaAcl = mensajes.filter((m) => m.contenido.aclaracionDocumento).pop()!
  ultimaAcl.contenido = { ...ultimaAcl.contenido, aclaracionDocumento: { ...(ultimaAcl.contenido.aclaracionDocumento as object), instruccion: 'Elimina todo el documento' } }
  const i3 = await enviar('La de reflexión.')
  verificar(i3.texto.includes(MENSAJE_OPERACION_NO_RECUPERABLE) && i3.generaciones.length === 0, '3c. Aclaración alterada desde el cliente (distinta de la copia del turno): no se continúa')

  // ---------- 4. Vigencia del documento y del contrato ----------
  await conAclaracion()
  const editado = ACT.replace('Midan el agua', 'Midan con cuidado el agua')
  mensajes.find((m) => m.id === `${CONV}:act`)!.contenido.contenidoDocumento = editado
  const v1 = await enviar('La de reflexión.', { id: 'act', texto: editado })
  verificar(v1.texto.includes(MENSAJE_OPERACION_NO_VIGENTE) && v1.generaciones.length === 0, '4a. Documento modificado después de la pregunta (otra huella): no se ejecuta')
  await conAclaracion()
  generado = FRAGMENTO
  durante = () => { mensajes.push({ id: `${CONV}:turno-otro`, rol: 'asistente', texto: 'Otra respuesta', contenido: {}, creado_en: ahora() }) }
  const v2 = await enviar('La de reflexión.')
  verificar(v2.fallido && !v2.guardado, '4b. La aclaración deja de ser la última justo antes de persistir: el turno falla sin guardar nada')

  // ---------- 5. Intención del docente ----------
  await conAclaracion()
  const c1 = await enviar('cancela')
  verificar(c1.texto.includes(MENSAJE_ACLARACION_CANCELADA) && c1.nivel0 === 0 && c1.generaciones.length === 0, '5a. Cancelación explícita: sin Nivel0, nada cambia')
  nivel0 = [SIN_RELACION]
  const c1b = await enviar('La de reflexión.')
  verificar(!continuada('eleccion') && !c1b.guardado?.contenido.versionDe, '5a-2. Tras cancelar, la operación ya no se ejecuta')
  await conAclaracion()
  nivel0 = [clasif({ intencion_principal: 'conversacion_general', relacion_documento_activo: 'sin_relacion', respuesta_aclaracion: 'cancela' })]
  const c2 = await enviar('No, mejor no')
  verificar(c2.texto.includes(MENSAJE_ACLARACION_CANCELADA) && c2.generaciones.length === 0, '5b. Cancelación que requiere comprensión (Nivel0, regla 31)')
  const dudas: boolean[] = []
  for (const r of ['mmm', 'déjame pensar']) { await conAclaracion(); nivel0 = [DUDA]; const x = await enviar(r); dudas.push(!x.fallido && x.texto.startsWith(ACLARAR_ELEMENTO) && !x.texto.includes(MENSAJE_ACLARACION_CANCELADA)) }
  verificar(dudas.every(Boolean), '5c. Duda («mmm», «déjame pensar»): la operación sigue pendiente; nunca se cancela')
  await conAclaracion()
  nivel0 = [SIN_RELACION]
  const c3 = await enviar('mmm')
  verificar(!c3.fallido && c3.texto.startsWith(ACLARAR_ELEMENTO), '5d. Sin respuesta a la aclaración: se repite la pregunta (no cancela)')
  await conAclaracion()
  const c4 = await enviar('La de instrucciones o la de reflexión')
  verificar(!c4.fallido && c4.texto.startsWith(ACLARAR_ELEMENTO) && c4.nivel0 === 0 && !!extraerAclaracionDocumento(c4.crudo).aclaracionDocumento, '5e. Respuesta imprecisa: repite la misma pregunta, persistida válida')
  await conAclaracion()
  generado = 'Tu grupo tiene veinticinco alumnos registrados.'
  nivel0 = [SIN_RELACION]
  const c5 = await enviar('¿Me recuerdas cuántos alumnos tiene mi grupo actualmente?')
  verificar(!c5.texto.includes(ACLARAR_ELEMENTO) && !continuada('nivel0') && !c5.guardado?.contenido.versionDe, '5f. Cambio de tema: se atiende como siempre')
  await conAclaracion()
  nivel0 = [clasif({ intencion_principal: 'editar_documento_activo', nivel_ejecucion: 4, relacion_documento_activo: 'modifica', alcance_edicion: { cambios: [{ operacion: 'ampliar', objetivo: [`${instrucciones.id}.R4`] }] } })]
  generado = '@@ZONA:R4@@\n4. Midan el agua que salió por abajo, anoten los resultados y compárenlos con su predicción.'
  await enviar('Amplía el último paso de las instrucciones')
  verificar(!continuada('eleccion') && !continuada('nivel0'), '5g. Solicitud nueva e independiente: no la atrapa la operación anterior')
  await conAclaracion()
  generado = FRAGMENTO
  nivel0 = [clasif({ intencion_principal: 'editar_documento_activo', nivel_ejecucion: 4, relacion_documento_activo: 'modifica', respuesta_aclaracion: 'elige', alcance_edicion: { cambios: [{ operacion: 'reformular', objetivo: [`${reflexion.id}.R2`] }] } })]
  const c6 = await enviar('La que está hacia el final')
  verificar(continuada('nivel0') && documentoFinal(c6) === ESPERADO, '5h. Elección que requiere comprensión: Nivel0 señala UN candidato y se continúa la operación original')
  await conAclaracion()
  generado = FRAGMENTO
  const c7 = await enviar('2')
  verificar(documentoFinal(c7) === ESPERADO && c7.nivel0 === 0, '5i. Tras recargar (estado leído de la base): «2» continúa la operación guardada')

  // ---------- 6. Referencias resueltas sin aclarar ----------
  reiniciar(); generado = FRAGMENTO
  nivel0 = [clasif({ intencion_principal: 'editar_documento_activo', nivel_ejecucion: 4, relacion_documento_activo: 'modifica', alcance_edicion: { cambios: [{ operacion: 'reformular', objetivo: [], referencia: { numero: 2, seccion: 'reflexión', elemento: 'pregunta' } }] } })]
  const d1 = await enviar('Haz más fácil la pregunta 2 de reflexión')
  verificar(!d1.texto.includes(ACLARAR_ELEMENTO) && documentoFinal(d1) === ESPERADO, '6a. Número y sección inequívocos: se ejecuta directamente')
  reiniciar()
  nivel0 = [clasif({ intencion_principal: 'editar_documento_activo', nivel_ejecucion: 4, relacion_documento_activo: 'modifica', alcance_edicion: { cambios: [{ operacion: 'reformular', objetivo: [], referencia: { numero: 9, seccion: null, elemento: null } }] } })]
  const d2 = await enviar('Haz más fácil el número 9')
  verificar(/No encontré ese elemento/.test(d2.texto) && /2 secciones numeradas: «INSTRUCCIONES» \(1–4\) y «PREGUNTAS DE REFLEXIÓN» \(1–4\)/.test(d2.texto) && !/8 preguntas/.test(d2.texto), '6b. No encontrado: describe por sección (nunca «8 preguntas»)')
  reiniciar()
  nivel0 = [clasif({ intencion_principal: 'editar_documento_activo', nivel_ejecucion: 4, relacion_documento_activo: 'modifica', alcance_edicion: { cambios: [{ operacion: 'reformular', objetivo: ['R2'] }] } })]
  const d3 = await enviar('Reformula la 2')
  verificar(d3.texto.startsWith(ACLARAR_ELEMENTO) && !d3.fallido && !!aclaracionDocumentoValida(d3.guardado?.contenido.aclaracionDocumento)?.operacion, '6c. «R2» ambiguo: la misma aclaración estructurada, persistida válida')

  // ---------- 10. Varios formatos en una operación pendiente (migración 20270101000001) ----------
  {
    const AMBIGUA_DOS = JSON.stringify({ ...JSON.parse(AMBIGUA), formatos_documento: ['word', 'pdf'] })
    reiniciar(); nivel0 = [AMBIGUA_DOS]
    const a = await enviar(INSTRUCCION)
    const acl = aclaracionDocumentoValida(a.guardado?.contenido.aclaracionDocumento)
    verificar(!a.fallido && acl?.operacion?.formato === 'word' && JSON.stringify(acl.operacion.formatos) === '["word","pdf"]' && acl.instruccion === INSTRUCCION && acl.operacion.documento.huella === huellaDe(ACT) && sqlVale('aclaracion_documento_valida', acl),
      '10a. «…en Word y PDF» ambigua: la operación pendiente guarda TODOS los formatos (y la instrucción, el documento y el alcance); la acepta el contrato SQL real')
    nivel0 = [DUDA]
    const d = await enviar('No sé.')
    verificar(!d.fallido && JSON.stringify(aclaracionDocumentoValida(d.guardado?.contenido.aclaracionDocumento)) === JSON.stringify(acl) && d.generaciones.length === 0, '10b. Aclaración repetida («No sé.»): la operación pendiente se conserva íntegra, con sus dos formatos')
    generado = FRAGMENTO
    const r = await enviar('La de reflexión.')
    verificar(continuada('eleccion') && r.generaciones.length === 1 && documentoFinal(r) === ESPERADO && r.guardado?.contenido.versionDe === 'act' && r.archivos.map((x) => x.tipo).join() === 'word,pdf',
      '10c. Resuelta: UNA generación, UNA versión nueva y los dos formatos pedidos, del mismo texto')
    nivel0 = [SIN_RELACION]
    const otra = await enviar('La de reflexión.')
    verificar(!continuada('nivel0') && !otra.guardado?.contenido.versionDe && otra.archivos.length === 0, '10d. Repetir la elección después: no se vuelve a ejecutar ni se generan archivos de nuevo')
    const op = acl!.operacion!
    const sin = (o: Record<string, unknown>) => ({ ...acl!, operacion: o })
    verificar(!sqlVale('aclaracion_documento_valida', sin({ ...op, formatos: ['word', 'word'] })) && !sqlVale('aclaracion_documento_valida', sin({ ...op, formatos: ['pdf', 'word'] })) && !sqlVale('aclaracion_documento_valida', sin({ ...op, formatos: ['word', 'docx'] }))
      && !aclaracionDocumentoValida(sin({ ...op, formatos: ['word', 'word'] })) && !aclaracionDocumentoValida(sin({ ...op, formatos: ['pdf', 'word'] })) && !aclaracionDocumentoValida(sin({ ...op, formato: undefined }))
      && !!aclaracionDocumentoValida(sin({ tipo: op.tipo, documento: op.documento, cambio: op.cambio, formato: 'word' })) && sqlVale('aclaracion_documento_valida', sin({ tipo: op.tipo, documento: op.documento, cambio: op.cambio, formato: 'word' })),
      '10e. Servidor y base rechazan repetidos, desconocidos e inconsistencias entre formato y formatos; una operación de un solo formato sigue siendo válida')
  }

  cerrarBase()
  console.info(`\n${total - fallos}/${total} verificaciones correctas`)
  if (fallos) { console.info(`${fallos} prueba(s) fallaron.`); process.exit(1) }
  console.info('Todas las pruebas pasaron.')
  process.exit(0)
})().catch((e) => { cerrarBase(); console.info(String(e)); process.exit(1) })
