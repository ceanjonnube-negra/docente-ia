// Documento activo como REFERENTE y Nivel0 como autoridad — sin red ni IA
// real. Contrato: el cliente envía el mensaje tal cual y el documento en
// documentoReferente; Nivel0 recibe solo un descriptor (título y cierre);
// si Nivel0 decide editar_documento_activo, el servidor arma el prompt de
// edición DESPUÉS de clasificar con el referente validado contra mensajes_chat
// y, al terminar bien, cierra con [[VERSION_DE:id]]. Si decide otra cosa, la
// solicitud sigue su camino sin edición ni marcador.
//   npx tsx scripts/verificar-referente-documento.ts

export {}

process.env.NEXT_PUBLIC_SUPABASE_URL = 'https://prueba.supabase.co'
process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY = 'anon-prueba'
process.env.SUPABASE_SERVICE_ROLE_KEY = 'servicio-prueba'
process.env.ANTHROPIC_API_KEY = 'prueba-sin-red'
process.env.OPENAI_API_KEY = 'prueba-sin-red'

import { readFileSync } from 'node:fs'
import type Anthropic from '@anthropic-ai/sdk'

let fallos = 0
let total = 0
function verificar(ok: boolean, nombre: string) {
  total++
  if (!ok) fallos++
  console.info(`${ok ? '✓' : '✗'} ${nombre}`)
}
let registro: string[] = []
console.log = (...a: unknown[]) => { registro.push(a.map(String).join(' ')) }
console.error = (...a: unknown[]) => { registro.push(a.map(String).join(' ')) }

const USUARIO = '00000000-0000-4000-8000-00000000000a'
const CONV = '00000000-0000-4000-8000-0000000000c1'
const DOC = '📝 ACTIVIDAD: FRACCIONES\n\nGrado: 4°\n\n1. Ordena de menor a mayor: 3/4, 1/8, 1/2.\n2. Escribe una fracción equivalente a 2/3.\n\n¿Quieres que agregue la clave de respuestas al final?'
const json = (c: unknown, s = 200) => new Response(JSON.stringify(c), { status: s, headers: { 'content-type': 'application/json' } })
const sse = (e: { type: string }) => `event: ${e.type}\ndata: ${JSON.stringify(e)}\n\n`
type Cuerpo = { stream?: boolean; max_tokens?: number; messages: { role: string; content: unknown }[]; system?: unknown }

let intencion = 'editar_documento_activo'
let filaCanonica: Record<string, unknown> | null = { rol: 'asistente', texto: DOC, contenido: {} }
let llamadas: Cuerpo[] = []
let lecturasCanonicas = 0
let conversacionPropiaOk = true
let errorCanonico = false

globalThis.fetch = (async (entrada: RequestInfo | URL, init?: RequestInit) => {
  const url = typeof entrada === 'string' ? entrada : entrada instanceof URL ? entrada.href : entrada.url
  const objeto = new Headers(init?.headers).get('accept')?.includes('vnd.pgrst.object') ?? false
  if (url.includes('/auth/v1/user')) return json({ id: USUARIO, aud: 'authenticated', role: 'authenticated', email: 'a@prueba.mx', app_metadata: {}, user_metadata: {}, created_at: '2026-01-01T00:00:00Z' })
  if (url.includes('api.anthropic.com')) {
    const cuerpo = JSON.parse(String(init?.body)) as Cuerpo
    llamadas.push(cuerpo)
    if (!cuerpo.stream) return json({ id: 'm', type: 'message', role: 'assistant', model: 'x', content: [{ type: 'text', text: JSON.stringify({ intencion_principal: intencion, nivel_ejecucion: 4, requiere_ia: true, requiere_contexto_memoria: true }) }], stop_reason: 'end_turn', usage: { input_tokens: 1, output_tokens: 1 } })
    const eventos = [
      { type: 'message_start', message: { id: 'm', type: 'message', role: 'assistant', model: 'x', content: [], stop_reason: null, stop_sequence: null, usage: { input_tokens: 1, output_tokens: 1 } } },
      { type: 'content_block_start', index: 0, content_block: { type: 'text', text: '' } },
      { type: 'content_block_delta', index: 0, delta: { type: 'text_delta', text: intencion === 'editar_documento_activo' ? `${DOC}\n\nCLAVE: 1/8, 1/2, 3/4.` : 'Con gusto.' } },
      { type: 'content_block_stop', index: 0 },
      { type: 'message_delta', delta: { stop_reason: 'end_turn', stop_sequence: null }, usage: { output_tokens: 3 } },
      { type: 'message_stop' },
    ]
    return new Response(eventos.map(sse).join(''), { headers: { 'content-type': 'text/event-stream' } })
  }
  if (url.includes('api.openai.com')) return json({ error: { message: 'sin red' } }, 400)
  if (url.includes('/rest/v1/conversaciones_chat')) {
    const fila = { id: CONV, grupo_contexto_version: 0, grupo_id: null, eliminada_en: null }
    if (!conversacionPropiaOk) return json([])
    return json(objeto ? fila : [fila])
  }
  if (url.includes('/rest/v1/mensajes_chat')) {
    lecturasCanonicas++
    if (errorCanonico) return json({ code: '42501', message: 'permiso denegado' }, 403)
    if (!filaCanonica) return json([])
    return json(objeto ? filaCanonica : [filaCanonica])
  }
  if (url.includes('prueba.supabase.co')) return json(objeto ? null : [])
  return json({}, 404)
}) as typeof fetch

;(async () => {
  const { marcadorVersionDe, extraerVersionDe, mensajeDeRespuesta, sinTextoFinalParcial } = await import('../lib/asistente/textoFinalChat')
  const { leerReferente, describirDocumento, compactarHistorialConReferente, validarReferente, referentePermiteEditar } = await import('../lib/chat/referenteDocumento')
  const { clasificarNivel0 } = await import('../lib/clasificadorNivel0')
  const chat = await import('../app/api/chat/route')

  // 1. Protocolo [[VERSION_DE]].
  {
    const crudo = `${DOC}${marcadorVersionDe('msg-1-2-abc')}`
    const { texto, versionDe } = extraerVersionDe(crudo)
    verificar(texto === DOC && versionDe === 'msg-1-2-abc' && extraerVersionDe(`x\n\n[[VERSION_DE:con espacios]]`).versionDe === undefined,
      '1a. El marcador se extrae completo; un id inválido nunca se acepta')
    verificar(sinTextoFinalParcial(`${DOC}\n\n[[VERSION_D`) === `${DOC}\n\n` && !sinTextoFinalParcial(crudo).includes('VERSION_DE'), '1b. Nunca se ve durante el streaming (ni completo ni a medias)')
    const m = mensajeDeRespuesta(crudo)
    verificar(m?.texto === DOC && m.versionDe === 'msg-1-2-abc', '1c. Turno duradero: el mensaje que materializa el servidor no lleva el marcador y conserva la versión')
  }

  // 2. Referente: forma, descriptor, historial compacto y fuente canónica.
  {
    verificar(leerReferente({ id: 'msg-1', texto: DOC })?.id === 'msg-1' && leerReferente({ id: 'a b', texto: DOC }) === null && leerReferente({ id: 'msg-1', texto: '  ' }) === null && leerReferente({ id: 'msg-1', texto: 'x'.repeat(60_001) }) === null && leerReferente('msg-1') === null,
      '2a. Solo un referente bien formado (id seguro, texto no vacío y dentro del límite de documento)')
    const d = describirDocumento(DOC)
    verificar(d.titulo === '📝 ACTIVIDAD: FRACCIONES' && d.cierre === '¿Quieres que agregue la clave de respuestas al final?', `2b. Descriptor: título y cierre del documento («${d.titulo}» / «${d.cierre}»)`)
    const h = compactarHistorialConReferente([{ role: 'user', content: 'Hazme una actividad' }, { role: 'assistant', content: DOC }], { id: 'msg-1', texto: DOC })
    verificar(h[0].content === 'Hazme una actividad' && !h[1].content.includes('Ordena de menor a mayor') && h[1].content.includes('ACTIVIDAD: FRACCIONES'), '2c. En los turnos que ve Nivel0, el documento activo se sustituye por su descriptor')
    const sb = (fila: unknown, error: unknown = null) => ({ from: () => ({ select: () => ({ eq: () => ({ maybeSingle: async () => ({ data: fila, error }) }) }) }) }) as never
    const ref = { id: 'msg-1', texto: DOC }
    const v = (fila: unknown, error: unknown = null, solicitada: string | null = CONV, propia: string | null = CONV) => validarReferente(sb(fila, error), solicitada, propia, ref)
    verificar(await v({ rol: 'asistente', texto: DOC, contenido: {} }) === 'valido'
      && await v({ rol: 'asistente', texto: 'Documento generado correctamente.', contenido: { contenidoDocumento: DOC } }) === 'valido'
      && await v(null) === 'no_persistido'
      && await v({ rol: 'asistente', texto: `${DOC}\nOtra versión.`, contenido: {} }) === 'invalido'
      && await v({ rol: 'usuario', texto: DOC, contenido: {} }) === 'invalido'
      && await v(null, { message: 'JWT expired' }) === 'error'
      && await v(null, null, null, null) === 'sin_conversacion'
      && await v(null, null, CONV, null) === 'conversacion_no_verificada',
      '2d. Validación canónica explícita: mismo documento → válido; conversación propia sin copia todavía → no persistido; otra versión o mensaje ajeno → inválido; lectura fallida, sin conversación o conversación no confirmada → cada uno su estado')
    verificar(referentePermiteEditar('valido') && referentePermiteEditar('no_persistido') && !(['invalido', 'error', 'sin_conversacion', 'conversacion_no_verificada'] as const).some(referentePermiteEditar) && !referentePermiteEditar(null),
      '2e. Solo un referente válido o legítimamente nuevo permite editar')
  }

  // 3. Nivel0: descriptor en el contexto, regla 24 en la parte cacheada.
  {
    let parametros: Anthropic.MessageCreateParamsNonStreaming | null = null
    const cliente = { messages: { create: async (p: Anthropic.MessageCreateParamsNonStreaming) => { parametros = p; return { content: [{ type: 'text', text: '{"intencion_principal":"conversacion_general","nivel_ejecucion":3,"requiere_ia":true,"requiere_contexto_memoria":false}' }], stop_reason: 'end_turn', usage: { input_tokens: 1, output_tokens: 1 } } as unknown as Anthropic.Message } } }
    const sesion = { grupo_activo_id: null, ciclo_escolar_id: null, alumnos_del_grupo_activo: [] } as never
    await clasificarNivel0('Sí', sesion, [], cliente, undefined, describirDocumento(DOC))
    const bloques = (parametros!.system as { text: string; cache_control?: unknown }[])
    verificar(!!bloques[0].cache_control && bloques[0].text.includes('24. DOCUMENTO ACTIVO') && bloques[0].text.includes('"editar_documento_activo"') && !bloques[1].cache_control,
      '3a. La regla 24 y la intención viven en el bloque fijo cacheado (prompt caching intacto)')
    verificar(bloques[1].text.includes('DOCUMENTO ACTIVO (referente') && bloques[1].text.includes('¿Quieres que agregue la clave') && !bloques[1].text.includes('Ordena de menor a mayor') && JSON.stringify(parametros!.messages) === JSON.stringify([{ role: 'user', content: 'Sí' }]),
      '3b. Nivel0 recibe el mensaje tal cual y solo el descriptor (título y cierre), nunca el documento completo')
    await clasificarNivel0('Sí', sesion, [], cliente)
    verificar(!(parametros!.system as { text: string }[])[1].text.includes('DOCUMENTO ACTIVO'), '3c. Sin referente, el contexto de Nivel0 no cambia')
  }

  // 4. Ruta: Nivel0 decide; la edición se arma después de clasificar.
  const enviar = async (cuerpo: Record<string, unknown>) => {
    llamadas = []
    registro = []
    lecturasCanonicas = 0
    const r = await chat.POST(new Request('http://localhost/api/chat', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ historial: [{ role: 'user', content: 'Hazme una actividad de fracciones' }, { role: 'assistant', content: DOC }], accessToken: 'valido', userId: USUARIO, ...cuerpo }) }) as never)
    const texto = await r.text()
    const nivel0 = llamadas.find((c) => !c.stream)
    const generacion = llamadas.find((c) => c.stream)
    const ultimo = (c?: Cuerpo) => { const u = c?.messages[c.messages.length - 1]?.content; return typeof u === 'string' ? u : JSON.stringify(u ?? '') }
    return { status: r.status, texto, nivel0, generacion, nivel0Mensaje: ultimo(nivel0), generacionMensaje: ultimo(generacion), sistema: JSON.stringify(generacion?.system ?? '') }
  }
  const voz = { channel: 'voice', conversacionId: CONV }
  {
    intencion = 'editar_documento_activo'
    filaCanonica = { rol: 'asistente', texto: DOC, contenido: {} }
    const r = await enviar({ ...voz, mensaje: 'Sí', documentoReferente: { id: 'msg-1', texto: DOC } })
    const sistemaNivel0 = JSON.stringify(r.nivel0?.system ?? '')
    verificar(r.nivel0Mensaje === 'Sí' && !sistemaNivel0.includes('Ordena de menor a mayor') && sistemaNivel0.includes('DOCUMENTO ACTIVO (referente'),
      '4a. Nivel0 clasifica «Sí» con el descriptor, sin el documento completo (ni en el mensaje ni en los turnos)')
    verificar(r.generacionMensaje.includes('Devuelve el documento COMPLETO') && r.generacionMensaje.includes('Ordena de menor a mayor') && r.generacionMensaje.trimEnd().endsWith('Sí') && lecturasCanonicas === 1 && registro.some((l) => l.includes('[REFERENTE] edición decidida por Nivel0 · referente=valido')),
      '4b. Nivel0 decidió editar: el prompt de edición se arma en el servidor con el referente validado contra mensajes_chat')
    const { texto, versionDe } = extraerVersionDe(r.texto)
    verificar(r.status === 200 && versionDe === 'msg-1' && texto.includes('CLAVE: 1/8, 1/2, 3/4.') && !r.sistema.includes('MODO VOZ ACTIVO'),
      '4c. Edición terminada: la respuesta cierra con [[VERSION_DE:msg-1]]; el estilo conversacional de voz no se aplica a la edición')
  }
  {
    intencion = 'conversacion_general'
    const r = await enviar({ ...voz, mensaje: 'Gracias', documentoReferente: { id: 'msg-1', texto: DOC } })
    verificar(r.generacionMensaje === 'Gracias' && !r.texto.includes('VERSION_DE') && r.sistema.includes('MODO VOZ ACTIVO') && !registro.some((l) => l.includes('[REFERENTE]')),
      '4d. Nivel0 decidió conversar: el mensaje sigue tal cual, sin prompt de edición ni marcador (el documento no se toca)')
  }
  {
    intencion = 'editar_documento_activo'
    filaCanonica = { rol: 'asistente', texto: `${DOC}\n\nVersión distinta en el servidor.`, contenido: {} }
    const r = await enviar({ ...voz, mensaje: 'Agrégale tres ejercicios', documentoReferente: { id: 'msg-1', texto: DOC } })
    verificar(!r.generacion && r.texto.startsWith('No encuentro el contenido de ese documento') && !r.texto.includes('VERSION_DE'),
      '4e. Referente que no coincide con su copia canónica: nunca se edita (sin generación ni versión)')
  }
  const sinEdicion = (r: Awaited<ReturnType<typeof enviar>>, estado: string) =>
    !r.generacion && r.texto.startsWith('No pude verificar ese documento') && !r.texto.includes('VERSION_DE') && registro.some((l) => l.includes(`referente=${estado}`))
  {
    intencion = 'editar_documento_activo'
    filaCanonica = null
    const r = await enviar({ ...voz, mensaje: 'Agrégale tres ejercicios', documentoReferente: { id: 'msg-2', texto: DOC } })
    verificar(extraerVersionDe(r.texto).versionDe === 'msg-2' && registro.some((l) => l.includes('referente=no_persistido')) && r.generacionMensaje.includes('Agrégale tres ejercicios') && r.generacionMensaje.includes('Ordena de menor a mayor'),
      '4f. Documento legítimamente nuevo (conversación propia, lectura correcta, copia aún no guardada): se edita con el texto del cliente')
    verificar(sinEdicion(await enviar({ channel: 'voice', mensaje: 'Agrégale tres ejercicios', documentoReferente: { id: 'msg-2', texto: DOC } }), 'sin_conversacion'),
      '4i. Sin conversación remota: no se edita (no hay fuente canónica que confirme el documento)')
    errorCanonico = true
    verificar(sinEdicion(await enviar({ ...voz, mensaje: 'Agrégale tres ejercicios', documentoReferente: { id: 'msg-2', texto: DOC } }), 'error'),
      '4j. Lectura canónica fallida (sesión, RLS, red): no se edita, nunca se recurre al texto del cliente')
    errorCanonico = false
    conversacionPropiaOk = false
    verificar(sinEdicion(await enviar({ ...voz, mensaje: 'Agrégale tres ejercicios', documentoReferente: { id: 'msg-2', texto: DOC } }), 'conversacion_no_verificada'),
      '4k. Conversación ajena, inexistente o no confirmada: no se edita')
    conversacionPropiaOk = true
    filaCanonica = { rol: 'asistente', texto: DOC, contenido: {} }
  }
  {
    intencion = 'editar_documento_activo'
    const r = await enviar({ ...voz, mensaje: 'Agrégale tres ejercicios', documentoReferente: { id: 'msg-1', texto: DOC }, esEdicionDocumento: true })
    verificar(!registro.some((l) => l.includes('[REFERENTE]')) && !r.texto.includes('VERSION_DE'), '4g. Con una edición explícita (flujos especializados) el referente se ignora: nada cambia para ellos')
    const r2 = await enviar({ ...voz, mensaje: 'Hola' })
    verificar(!r2.texto.includes('VERSION_DE') && !JSON.stringify(r2.nivel0?.system ?? '').includes('DOCUMENTO ACTIVO (referente'), '4h. Sin referente, Nivel0 nunca ve un documento activo ni hay versión')
  }

  // 6. Recuperación de un turno duradero: la edición recuperada queda
  // vinculada igual que una recibida en vivo (texto_crudo del turno).
  {
    const g = globalThis as unknown as Record<string, unknown>
    const almacen = new Map<string, string>()
    g.window ??= { localStorage: { getItem: (k: string) => almacen.get(k) ?? null, setItem: (k: string, v: string) => { almacen.set(k, v) }, removeItem: (k: string) => { almacen.delete(k) } }, addEventListener() {}, removeEventListener() {}, location: { search: '' } }
    g.localStorage ??= (g.window as { localStorage: unknown }).localStorage
    g.document ??= { hidden: false, addEventListener() {} }
    const { AsistenteService } = await import('../lib/asistente/AsistenteService')
    type M = { id: string; rol: 'usuario' | 'asistente'; texto: string; creadoEn: number; versionDe?: string; documentoRaizId?: string }
    const svc = AsistenteService as unknown as Record<string, unknown> & { mensajes: M[]; nuevaConversacion(): void; conversacionActivaId: string | null; documentoActivo: { id: string } | null; consultarTurnoPendiente(r: string): Promise<void>; incorporarSincronizacion(): void; sincronizacionDiferida: unknown; recuperaciones: Map<string, unknown>; actualizarDocumentoActivo(id: string, t: string): void }
    const DOC2 = `${DOC}\n\nCLAVE: 1/8, 1/2, 3/4.`
    const recuperar = async (crudo: string, idCanonico: string) => {
      svc.nuevaConversacion()
      const conv = svc.conversacionActivaId!
      svc.mensajes = [
        { id: 'doc-0', rol: 'asistente', texto: DOC, creadoEn: 1 },
        { id: 'doc-1', rol: 'asistente', texto: DOC, creadoEn: 2, versionDe: 'doc-0', documentoRaizId: 'doc-0' },
        { id: 'u-2', rol: 'usuario', texto: 'Agrégale la clave', creadoEn: 3 },
      ]
      svc.actualizarDocumentoActivo('doc-1', DOC)
      svc.consultarTurno = async () => ({ estado: 'completed', mensaje_asistente_id: `${conv}:${idCanonico}`, codigo_error: null, texto_crudo: crudo })
      svc.traerMensajeCanonico = async () => { svc.sincronizacionDiferida = { id: conv, nuevos: [{ id: idCanonico, rol: 'asistente', texto: DOC2, creadoEn: 4 }] } }
      svc.actualizarCanalTurnos = async () => {}
      svc.recuperaciones.set('req-1', { conversacion: conv, intento: 1, desde: 0, timer: null, consultando: false })
      await svc.consultarTurnoPendiente('req-1')
      // Al notificar, el servicio ya incorpora lo traído si no está generando.
      if (svc.sincronizacionDiferida) svc.incorporarSincronizacion()
      return svc.mensajes.find((m) => m.id === idCanonico)
    }
    const v = await recuperar(`${DOC2}${marcadorVersionDe('doc-1')}\n[[TURNO:x]]`, 'msg-9')
    verificar(v?.versionDe === 'doc-1' && v.documentoRaizId === 'doc-0' && svc.documentoActivo?.id === 'msg-9',
      `6a. Edición recuperada tras desconexión: versión de doc-1 con la misma identidad del documento (raíz doc-0) y documento activo (versionDe=${v?.versionDe}, raíz=${v?.documentoRaizId})`)
    svc.sincronizacionDiferida = { id: svc.conversacionActivaId, nuevos: [{ id: 'msg-9', rol: 'asistente', texto: DOC2, creadoEn: 4 }] }
    svc.incorporarSincronizacion()
    verificar(svc.mensajes.filter((m) => m.id === 'msg-9').length === 1 && svc.mensajes.find((m) => m.id === 'msg-9')?.versionDe === 'doc-1' && svc.mensajes.length === 4,
      '6b. Una segunda incorporación del mismo mensaje no duplica el mensaje ni el vínculo')
    const sinMarcador = await recuperar(DOC2, 'msg-10')
    verificar(!!sinMarcador && !sinMarcador.versionDe && !sinMarcador.documentoRaizId, '6c. Turno recuperado sin [[VERSION_DE]] (Nivel0 no editó): sin vínculo')
  }

  // 5. Fuentes únicas: el cliente no presupone la edición ni duplica el prompt.
  {
    const servicio = readFileSync('lib/asistente/AsistenteService.ts', 'utf-8')
    const ruta = readFileSync('app/api/chat/route.ts', 'utf-8')
    verificar(servicio.includes('if (!this.esReferenteGenerico(limpio, adjunto)) {') && /enviarTexto\(limpio, adjunto, undefined, undefined, undefined, canal, turnId, voiceDebug, undefined, turno, documentoReferente\)/.test(servicio),
      '5a. Cliente: un documento genérico activo viaja como referente en el envío normal; la operación local queda para formatos, fotos y flujos especializados')
    verificar(ruta.includes("clasificacion.intencion_principal === 'editar_documento_activo' && referente") && ruta.includes('mensajeConDocumento = construirPromptEdicion(referente.texto, String(mensaje ?? \'\'))'),
      '5b. Servidor: la misma construirPromptEdicion, después de clasificar y solo si Nivel0 decide editar')
  }

  console.info(`\n${total - fallos}/${total} verificaciones correctas`)
  process.exit(fallos ? 1 : 0)
})()
