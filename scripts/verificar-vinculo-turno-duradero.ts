// Vínculos documentales persistidos por el servidor en el turno duradero
// (migración 20261211000000): versionDe / documentoOrigenId viajan a
// completar_turno_chat desde el contexto del turno (resultado validado por la
// ruta), nunca desde marcadores del texto; documentoRaizId lo calcula la
// función SQL. Sin red ni IA real.
//   npx tsx scripts/verificar-vinculo-turno-duradero.ts

export {}

process.env.NEXT_PUBLIC_SUPABASE_URL = 'https://prueba.supabase.co'
process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY = 'anon-prueba'
process.env.SUPABASE_SERVICE_ROLE_KEY = 'servicio-prueba'
process.env.ANTHROPIC_API_KEY = 'prueba-sin-red'
process.env.OPENAI_API_KEY = 'prueba-sin-red'

import type { SupabaseClient } from '@supabase/supabase-js'

let fallos = 0
let total = 0
function verificar(ok: boolean, nombre: string) {
  total++
  if (!ok) fallos++
  console.info(`${ok ? '✓' : '✗'} ${nombre}`)
}
console.log = () => {}
console.error = () => {}

const USUARIO = '00000000-0000-4000-8000-00000000000a'
const CONV = '00000000-0000-4000-8000-0000000000c1'
const TURNO = 'f0000000-0000-4000-8000-000000000001'
const EJECUCION = 'e0000000-0000-4000-8000-000000000001'
const DOC = '📝 ACTIVIDAD: FRACCIONES\n\nGrado: 3°\n\n1. Ordena de menor a mayor: 3/4, 1/8, 1/2.\n\n💬 CIERRE\nComparte tu respuesta.'
const espera = (ms: number) => new Promise((r) => setTimeout(r, ms))

;(async () => {
  const { conTurnoDuradero } = await import('../lib/chat/turnosChat')
  const { diferirVinculoAlTurno, ejecutarEnTurno } = await import('../lib/chat/contextoTurno')

  type Rpc = { nombre: string; args: Record<string, unknown> }
  const entorno = (completar?: (args: Record<string, unknown>) => { data: unknown; error: { message: string } | null }) => {
    const servidor: Rpc[] = []
    const tareas: Promise<unknown>[] = []
    let adquisiciones = 0
    const deps = {
      clienteDocente: () => ({ rpc: async () => {
        adquisiciones++
        return { data: { resultado: 'adquirido', turno: { id: TURNO, estado: 'generating' }, ejecucion_id: EJECUCION }, error: null }
      } }) as unknown as SupabaseClient,
      clienteServidor: () => ({ rpc: async (nombre: string, args: Record<string, unknown>) => {
        servidor.push({ nombre, args })
        if (nombre === 'completar_turno_chat') return completar ? completar(args) : { data: { resultado: 'completado', turno: { id: TURNO, mensaje_asistente_id: `${CONV}:turno-${TURNO}` } }, error: null }
        return { data: { resultado: 'fallido' }, error: null }
      } }) as unknown as SupabaseClient,
      despues: (tarea: () => Promise<unknown>) => { tareas.push(tarea()) },
    }
    return { deps, servidor, terminar: () => Promise.all(tareas), adquisiciones: () => adquisiciones }
  }
  const cuerpo = (extra: Record<string, unknown> = {}) => ({ mensaje: 'Agrégale tres ejercicios', accessToken: 'valido', userId: USUARIO, conversacionId: CONV, requestId: 'req-prueba-0001', mensajeUsuarioId: `${CONV}:msg-u`, protocoloTurno: 1, historial: [{ role: 'assistant', content: DOC }], ...extra })
  const peticion = (c: Record<string, unknown>) => new Request('http://localhost/api/chat', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(c) })
  const procesarCon = (texto: string, vinculo?: Parameters<typeof diferirVinculoAlTurno>[1]) => async () => new Response(new ReadableStream<Uint8Array>({
    async start(c) {
      await espera(5)
      if (vinculo) diferirVinculoAlTurno(CONV, vinculo)
      c.enqueue(new TextEncoder().encode(texto))
      c.close()
    },
  }))
  const contenidoCompletado = (servidor: Rpc[]) => servidor.find((r) => r.nombre === 'completar_turno_chat')?.args.p_contenido as Record<string, unknown> | null | undefined

  // A. Unidad: lo que llega a completar_turno_chat.
  {
    const e = entorno()
    const r = await conTurnoDuradero(peticion(cuerpo()), procesarCon(`${DOC}\n\nCLAVE.`, { versionDe: 'msg-7' }), e.deps)
    await r.text(); await e.terminar()
    const c = contenidoCompletado(e.servidor)
    verificar(c?.versionDe === 'msg-7' && !('documentoRaizId' in (c ?? {})) && !('documentoOrigenId' in (c ?? {})),
      'A1. Edición validada: versionDe llega a completar_turno_chat con el mensaje (la raíz la calcula SQL, nunca se envía)')
  }
  {
    const e = entorno()
    const r = await conTurnoDuradero(peticion(cuerpo()), procesarCon(`${DOC}\n\n[[VERSION_DE:msg-ajeno]]`), e.deps)
    await r.text(); await e.terminar()
    verificar(contenidoCompletado(e.servidor) == null, 'A2. Un marcador en el texto (p. ej. imitado por el modelo) no crea vínculo: solo el contexto validado del turno')
  }
  {
    const e = entorno()
    const tarjeta = Buffer.from(JSON.stringify({ tipo: 'word', nombre: 'A.docx', url: 'https://x', archivoId: '00000000-0000-4000-8000-0000000000f1' }), 'utf-8').toString('base64')
    const r = await conTurnoDuradero(peticion(cuerpo()), procesarCon(`Documento generado correctamente.\n[[DOCUMENTO_ARCHIVO:${tarjeta}]]`, { documentoOrigenId: 'msg-7' }), e.deps)
    await r.text(); await e.terminar()
    const c = contenidoCompletado(e.servidor)
    verificar(c?.documentoOrigenId === 'msg-7' && (c?.archivo as { tipo?: string })?.tipo === 'word' && !('versionDe' in (c ?? {})), 'A3. Conversión pura: documentoOrigenId junto con la tarjeta del archivo, en el mismo mensaje')
  }
  {
    const e = entorno()
    const r = await conTurnoDuradero(peticion(cuerpo({ protocoloTurno: undefined, requestId: undefined, mensajeUsuarioId: undefined })), procesarCon(DOC, { versionDe: 'msg-7' }), e.deps)
    await r.text(); await e.terminar()
    verificar(contenidoCompletado(e.servidor) == null, 'A4. Cliente sin protocolo (no se materializa el mensaje): sin p_contenido, como siempre')
  }
  {
    const e = entorno(() => ({ data: null, error: { message: 'referente_invalido' } }))
    const r = await conTurnoDuradero(peticion(cuerpo()), procesarCon(DOC, { versionDe: 'msg-ajeno' }), e.deps)
    const texto = await r.text(); await e.terminar()
    const fallo = e.servidor.find((x) => x.nombre === 'fallar_turno_chat')
    verificar(fallo?.args.p_codigo === 'error_persistencia' && texto.includes('[[TURNO:'), 'A5. SQL rechaza el vínculo (rollback): el turno queda fallido por persistencia, con su marcador; nada a medias')
  }
  {
    let dentro = false
    const fuera = diferirVinculoAlTurno(CONV, { versionDe: 'x' })
    ejecutarEnTurno({ conversacionId: CONV, ajuste: null }, () => { dentro = diferirVinculoAlTurno('otra-conversacion', { versionDe: 'x' }) })
    verificar(!fuera && !dentro, 'A6. Fuera de un turno, o con otra conversación, el vínculo no se difiere (el cliente lo reconcilia)')
  }

  // B. Integración con la ruta real dentro de un turno duradero.
  const json = (c: unknown, s = 200) => new Response(JSON.stringify(c), { status: s, headers: { 'content-type': 'application/json' } })
  const sse = (e: { type: string }) => `event: ${e.type}\ndata: ${JSON.stringify(e)}\n\n`
  let clasificacion: Record<string, unknown> = {}
  let textoStream = ''
  let textoCaso3 = DOC
  let filaReferente: Record<string, unknown> | null = { id: `${CONV}:msg-7`, rol: 'asistente', texto: DOC, contenido: {}, creado_en: '2026-12-11T00:00:00Z' }
  globalThis.fetch = (async (entrada: RequestInfo | URL, init?: RequestInit) => {
    const url = typeof entrada === 'string' ? entrada : entrada instanceof URL ? entrada.href : entrada.url
    const metodo = init?.method ?? 'GET'
    const objeto = new Headers(init?.headers).get('accept')?.includes('vnd.pgrst.object') ?? false
    if (url.includes('/auth/v1/user')) return json({ id: USUARIO, aud: 'authenticated', role: 'authenticated', email: 'a@prueba.mx', app_metadata: {}, user_metadata: {}, created_at: '2026-01-01T00:00:00Z' })
    if (url.includes('/rpc/adquirir_turno_chat')) return json({ message: 'turno ya adquirido por el entorno de prueba' }, 400)
    if (url.includes('api.anthropic.com')) {
      const c = JSON.parse(String(init?.body)) as { stream?: boolean; max_tokens?: number }
      if (!c.stream && c.max_tokens === 1500) return json({ id: 'm', type: 'message', role: 'assistant', model: 'x', content: [{ type: 'text', text: JSON.stringify({ nivel_ejecucion: 4, requiere_ia: true, requiere_contexto_memoria: true, ...clasificacion, ...(clasificacion.intencion_principal === 'editar_documento_activo' && !('alcance_edicion' in clasificacion) ? { alcance_edicion: { cambios: [{ operacion: 'reformular', objetivo: ['documento'] }] } } : {}) }) }], stop_reason: 'end_turn', usage: { input_tokens: 1, output_tokens: 1 } })
      if (!c.stream) return json({ id: 'm', type: 'message', role: 'assistant', model: 'x', content: [{ type: 'text', text: textoCaso3 }], stop_reason: 'end_turn', usage: { input_tokens: 1, output_tokens: 1 } })
      const eventos = [
        { type: 'message_start', message: { id: 'm', type: 'message', role: 'assistant', model: 'x', content: [], stop_reason: null, stop_sequence: null, usage: { input_tokens: 1, output_tokens: 1 } } },
        { type: 'content_block_start', index: 0, content_block: { type: 'text', text: '' } },
        { type: 'content_block_delta', index: 0, delta: { type: 'text_delta', text: textoStream } },
        { type: 'content_block_stop', index: 0 },
        { type: 'message_delta', delta: { stop_reason: 'end_turn', stop_sequence: null }, usage: { output_tokens: 3 } },
        { type: 'message_stop' },
      ]
      return new Response(eventos.map(sse).join(''), { headers: { 'content-type': 'text/event-stream' } })
    }
    if (url.includes('api.openai.com')) return json({ error: { message: 'sin red' } }, 400)
    if (url.includes('/rest/v1/conversaciones_chat')) { const f = { id: CONV, grupo_contexto_version: 0, grupo_id: null, eliminada_en: null }; return json(objeto ? f : [f]) }
    if (url.includes('/rest/v1/turnos_chat')) return json([])
    if (url.includes('/rest/v1/mensajes_chat')) {
      const q = decodeURIComponent(url)
      if (q.includes('documentoOrigenId') || q.includes('id=in.')) return json([])
      return json(objeto ? filaReferente : filaReferente ? [filaReferente] : [])
    }
    if (url.includes('/rest/v1/archivos_generados')) return json(metodo === 'GET' ? [] : [{ id: '00000000-0000-4000-8000-0000000000f1' }])
    if (url.includes('/storage/v1/object/documentos-generados-ia/') && metodo === 'POST') return json({ Key: 'k', Id: 'k' })
    if (url.includes('/storage/v1/object/sign/')) return metodo === 'HEAD' ? new Response(null, { status: 200 }) : json({ signedURL: '/object/sign/k?token=t' })
    if (url.includes('/storage/v1/')) return json({ id: 'documentos-generados-ia', name: 'documentos-generados-ia' })
    if (url.includes('prueba.supabase.co')) return json(objeto ? null : [])
    return json({}, 404)
  }) as typeof fetch
  const chat = await import('../app/api/chat/route')
  const ruta = async (extra: Record<string, unknown>) => {
    const e = entorno()
    // El turno lo adquiere este entorno; la ruta real atiende dentro de él (su
    // propia adquisición no está disponible y atiende sin turno anidado).
    const r = await conTurnoDuradero(peticion(cuerpo({ documentoReferente: { id: 'msg-7', texto: DOC }, ...extra })), (x) => chat.POST(x as never), e.deps)
    await r.text(); await e.terminar()
    return contenidoCompletado(e.servidor)
  }

  clasificacion = { intencion_principal: 'editar_documento_activo' }
  textoStream = `${DOC}\n\nCLAVE: 1/8, 1/2, 3/4.`
  const edicion = await ruta({ mensaje: 'Agrégale la clave al final' })
  verificar(edicion?.versionDe === 'msg-7' && !('documentoRaizId' in (edicion ?? {})), 'B1. Ruta real: edición con referente válido → versionDe persistido por el servidor (sin depender del cliente)')
  // Ampliación por anexo: lo guardado es el documento COMPLETO ensamblado
  // (nunca el fragmento), como versión del referente.
  {
    textoStream = '@@REACTIVOS_NUEVOS@@\n2. Ordena de mayor a menor: 2/5, 1/5, 4/5.\n\n3. Ordena de menor a mayor: 5/6, 1/6, 3/6.\n'
    const e = entorno()
    const r = await conTurnoDuradero(peticion(cuerpo({ documentoReferente: { id: 'msg-7', texto: DOC }, mensaje: 'Agrégale dos ejercicios' })), (x) => chat.POST(x as never), e.deps)
    await r.text(); await e.terminar()
    const completado = e.servidor.find((x) => x.nombre === 'completar_turno_chat')?.args as Record<string, unknown> | undefined
    const guardado = String(completado?.p_texto_final ?? '')
    verificar((completado?.p_contenido as Record<string, unknown> | undefined)?.versionDe === 'msg-7' && guardado.startsWith('📝 ACTIVIDAD: FRACCIONES\n\nGrado: 3°\n\n1. Ordena de menor a mayor: 3/4, 1/8, 1/2.\n\n2. Ordena de mayor a menor') && guardado.includes('3. Ordena de menor a mayor: 5/6') && guardado.trimEnd().endsWith('Comparte tu respuesta.') && !guardado.includes('@@'),
      'B1b. Anexo con turno duradero: se guarda el documento completo ensamblado (antes del cierre), nunca el fragmento, como versión del referente')
  }
  textoStream = DOC
  const identica = await ruta({ mensaje: 'Déjalo igual' })
  verificar(identica == null || (!('versionDe' in identica) && !('documentoOrigenId' in identica)), 'B2. Edición idéntica: sin versión nueva ni vínculo')
  clasificacion = { intencion_principal: 'conversacion_general' }
  textoStream = 'Con gusto.'
  const conversacion = await ruta({ mensaje: 'Gracias' })
  verificar(conversacion == null, 'B3. Conversación: sin vínculos documentales (compatible con los turnos existentes)')
  clasificacion = { intencion_principal: 'entregar_documento_activo', formato_documento_activo: 'word' }
  const entrega = await ruta({ mensaje: 'Pásalo a Word' })
  verificar(entrega?.documentoOrigenId === 'msg-7' && (entrega?.archivo as { tipo?: string })?.tipo === 'word' && !('versionDe' in (entrega ?? {})), 'B4. Conversión pura: documentoOrigenId con la tarjeta, sin versión')
  clasificacion = { intencion_principal: 'editar_documento_activo', formato_documento_activo: 'pdf' }
  textoCaso3 = `${DOC}\n\nCONCLUSIÓN: ya sabes ordenar fracciones.`
  const edicionPdf = await ruta({ mensaje: 'Agrégale una conclusión y guárdalo en PDF' })
  verificar(edicionPdf?.versionDe === 'msg-7' && (edicionPdf?.archivo as { tipo?: string })?.tipo === 'pdf' && String(edicionPdf?.contenidoDocumento ?? '').includes('CONCLUSIÓN'), 'B5. Edición más conversión: versión nueva con su PDF y su contenido, en el mismo mensaje')
  clasificacion = { intencion_principal: 'editar_documento_activo' }
  textoStream = `${DOC}\n\nCLAVE.`
  filaReferente = null
  const noPersistido = await ruta({})
  verificar(noPersistido == null || !('versionDe' in noPersistido), 'B6. Referente aún sin copia canónica (no_persistido): se edita, pero el servidor no persiste un vínculo que SQL no podría comprobar (lo reconcilia el cliente)')

  console.info(`\n${total - fallos}/${total} verificaciones correctas`)
  process.exit(fallos ? 1 : 0)
})()
