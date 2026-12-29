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
// Texto que «genera» Sonnet; null = el documento con su clave (edición normal).
let textoGeneracion: string | null = null
// Errores HTTP que devuelve Anthropic a las próximas generaciones (stream).
let erroresStream: { status: number; cuerpo: unknown; cabeceras?: Record<string, string> }[] = []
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
    if (cuerpo.stream && erroresStream.length) {
      const e = erroresStream.shift()!
      return new Response(JSON.stringify(e.cuerpo), { status: e.status, headers: { 'content-type': 'application/json', 'request-id': 'req_stream', ...e.cabeceras } })
    }
    if (!cuerpo.stream) return json({ id: 'm', type: 'message', role: 'assistant', model: 'x', content: [{ type: 'text', text: JSON.stringify({ intencion_principal: intencion, nivel_ejecucion: 4, requiere_ia: true, requiere_contexto_memoria: true, ...(intencion === 'editar_documento_activo' ? { alcance_edicion: { cambios: [{ operacion: 'reformular', objetivo: ['documento'] }] } } : {}) }) }], stop_reason: 'end_turn', usage: { input_tokens: 1, output_tokens: 1 } })
    const eventos = [
      { type: 'message_start', message: { id: 'm', type: 'message', role: 'assistant', model: 'x', content: [], stop_reason: null, stop_sequence: null, usage: { input_tokens: 1, output_tokens: 1 } } },
      { type: 'content_block_start', index: 0, content_block: { type: 'text', text: '' } },
      { type: 'content_block_delta', index: 0, delta: { type: 'text_delta', text: textoGeneracion ?? (intencion === 'editar_documento_activo' ? `${DOC}\n\nCLAVE: 1/8, 1/2, 3/4.` : 'Con gusto.') } },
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
    // Lecturas de VALIDACIÓN del referente (no la del linaje, ordenada por fecha).
    if (!url.includes('order=creado_en.asc')) lecturasCanonicas++
    if (errorCanonico) return json({ code: '42501', message: 'permiso denegado' }, 403)
    if (!filaCanonica) return json([])
    return json(objeto ? filaCanonica : [filaCanonica])
  }
  if (url.includes('prueba.supabase.co')) return json(objeto ? null : [])
  return json({}, 404)
}) as typeof fetch

;(async () => {
  const { marcadorVersionDe, extraerVersionDe, mensajeDeRespuesta, sinTextoFinalParcial, marcadorDerivadoDe, extraerDerivadoDe, marcadorFuentesConfirmadas } = await import('../lib/asistente/textoFinalChat')
  const { leerReferente, describirDocumento, compactarHistorialConReferente, validarReferente, referentePermiteEditar, resultadoEdicionReferente } = await import('../lib/chat/referenteDocumento')
  const { extraerTextoFinal } = await import('../lib/asistente/textoFinalChat')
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
    // Autoridad de la procedencia de un mensaje canónico: la del turno (solo la
    // escribe el servidor), nunca una copia de la fila que el cliente reescribió.
    {
      const { marcadorFuentesConfirmadas } = await import('../lib/asistente/textoFinalChat')
      const ANCLA = `1:${'cd'.repeat(32)}`
      const F = (x: Record<string, unknown> = {}) => ({ tipo: 'acervo', identidad: 'edu:sep:nuestros-saberes-3', autoridad: 'factual', titulo: 'Nuestros saberes — SEP', url: 'https://conocetuslibros.sep.gob.mx/x.pdf#page=99', pagina: 99, ciclo: null, edicionAnterior: false, nota: 'p. 99', consultadoEn: '2026-12-24T12:00:00.000Z', ...x })
      const ID = 'turno-0f8594b7-feab-45f8-80ff-01c6309d3bb4'
      const consultas: string[] = []
      const sbTablas = (fila: unknown, turno: { data: unknown; error: unknown } | null) => ({ from: (tabla: string) => { consultas.push(tabla); return { select: () => ({ eq: () => ({ maybeSingle: async () => (tabla === 'turnos_chat' ? turno ?? { data: null, error: null } : { data: fila, error: null }) }) }) } } }) as never
      // La fila quedó reescrita por una copia local desactualizada: sin anclas.
      const filaDesactualizada = { rol: 'asistente', texto: DOC, contenido: { fuentesConfirmadas: [F()] } }
      const leer = async (id: string, turno: { data: unknown; error: unknown } | null) => { const f: import('../lib/asistente/fuentesConfirmadas').FuenteAcervo[] = []; consultas.length = 0; const r = await validarReferente(sbTablas(filaDesactualizada, turno), CONV, CONV, { id, texto: DOC }, f); return { r, f, tablas: [...consultas] } }
      const canonica = await leer(ID, { data: { texto_crudo: `Texto${marcadorFuentesConfirmadas([F({ anclas: [ANCLA] }) as never])}` }, error: null })
      const sinMarcador = await leer(ID, { data: { texto_crudo: 'Texto sin procedencia' }, error: null })
      const ilegible = await leer(ID, { data: null, error: { message: 'fallo de red' } })
      const inexistente = await leer(ID, { data: null, error: null })
      const historico = await leer('msg-1', null)
      verificar(canonica.r === 'valido' && canonica.f.length === 1 && JSON.stringify(canonica.f[0].anclas) === JSON.stringify([ANCLA]) && canonica.tablas.includes('turnos_chat')
          && sinMarcador.r === 'valido' && sinMarcador.f.length === 0 && ilegible.r === 'valido' && ilegible.f.length === 0 && inexistente.f.length === 0
          && historico.r === 'valido' && historico.f.length === 1 && historico.f[0].anclas === undefined && !historico.tablas.includes('turnos_chat'),
        '2f. Procedencia AUTORITATIVA de un mensaje canónico: la del turno (con sus anclas), aunque la fila quedó reescrita sin ellas por una copia local desactualizada; turno sin procedencia, ilegible o inexistente → sin fuentes heredables (nunca la copia de la fila); un mensaje que no es de turno sigue leyendo su fila (sin consulta extra)')
      // Procedencia para el anexo de sus archivos: TODAS las fuentes confirmadas,
      // los residuales y el estado de calidad guardados con el documento válido;
      // un referente inválido no aporta nada.
      const EXT = { tipo: 'oficial_externa', titulo: 'Programa sintético — SEP', url: 'https://www.gob.mx/sep/programa.pdf', consultadoEn: '2026-12-26T00:00:00.000Z' }
      const filaCompleta = { rol: 'asistente', texto: DOC, contenido: { fuentesConfirmadas: [F(), EXT], residuales: [{ reactivo: 4, defecto: 'afirmacion_dudosa' }], calidad: { fuentes: 'solo_referencias' } } }
      const proc = { fuentes: [] as import('../lib/asistente/fuentesConfirmadas').FuenteConfirmada[], calidad: null as import('../lib/verificacion/avisosCalidad').CalidadEntrega | null }
      const res: import('../lib/verificacion/advertencia').Residual[] = []
      const okProc = await validarReferente(sbTablas(filaCompleta, null), CONV, CONV, { id: 'msg-1', texto: DOC }, undefined, res, proc)
      const procInv = { fuentes: [] as import('../lib/asistente/fuentesConfirmadas').FuenteConfirmada[], calidad: null as import('../lib/verificacion/avisosCalidad').CalidadEntrega | null }
      const inv = await validarReferente(sbTablas({ ...filaCompleta, texto: `${DOC}\nOtra versión.` }, null), CONV, CONV, { id: 'msg-1', texto: DOC }, undefined, [], procInv)
      verificar(okProc === 'valido' && proc.fuentes.length === 2 && proc.fuentes.some((f) => f.tipo === 'oficial_externa') && proc.calidad?.fuentes === 'solo_referencias' && res.length === 1
          && inv === 'invalido' && procInv.fuentes.length === 0 && procInv.calidad === null,
        '2g. Procedencia de los archivos: todas las fuentes confirmadas, residuales y calidad del documento válido (misma lectura canónica); un referente inválido no aporta ninguna')
    }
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
    verificar(bloques[1].text.includes('DOCUMENTO ACTIVO (referente') && bloques[1].text.includes('¿Quieres que agregue la clave') && !bloques[1].text.includes('3/4, 1/8, 1/2') && bloques[1].text.includes('MAPA DEL DOCUMENTO') && bloques[1].text.includes('R1 «Ordena de menor a mayor: 3/4,»') && JSON.stringify(parametros!.messages) === JSON.stringify([{ role: 'user', content: 'Sí' }]),
      '3b. Nivel0 recibe el mensaje tal cual y solo el descriptor (título, cierre y mapa con rótulos breves de 6 palabras), nunca el documento completo')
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
    verificar(r.nivel0Mensaje === 'Sí' && !sistemaNivel0.includes('3/4, 1/8, 1/2') && sistemaNivel0.includes('DOCUMENTO ACTIVO (referente') && sistemaNivel0.includes('MAPA DEL DOCUMENTO'),
      '4a. Nivel0 clasifica «Sí» con el descriptor y el mapa compacto, sin el documento completo (ni en el mensaje ni en los turnos)')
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
    const r = await enviar({ ...voz, mensaje: 'Agrégale tres ejercicios y cambia el título', documentoReferente: { id: 'msg-2', texto: DOC } })
    verificar(extraerVersionDe(r.texto).versionDe === 'msg-2' && registro.some((l) => l.includes('referente=no_persistido')) && r.generacionMensaje.includes('Agrégale tres ejercicios y cambia el título') && r.generacionMensaje.includes('Ordena de menor a mayor'),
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
    const ARCH = '[[DOCUMENTO_ARCHIVO:e30=]]'
    svc.traerMensajeCanonico = async () => { svc.sincronizacionDiferida = { id: svc.conversacionActivaId, nuevos: [{ id: 'msg-11', rol: 'asistente', texto: 'Documento generado correctamente.', creadoEn: 5 }] } }
    svc.consultarTurno = async () => ({ estado: 'completed', mensaje_asistente_id: `${svc.conversacionActivaId}:msg-11`, codigo_error: null, texto_crudo: `Documento generado correctamente.\n${ARCH}${marcadorDerivadoDe('msg-9')}` })
    svc.recuperaciones.set('req-2', { conversacion: svc.conversacionActivaId, intento: 1, desde: 0, timer: null, consultando: false })
    await svc.consultarTurnoPendiente('req-2')
    if (svc.sincronizacionDiferida) svc.incorporarSincronizacion()
    const entregado = svc.mensajes.find((m) => m.id === 'msg-11') as (M & { documentoOrigenId?: string }) | undefined
    verificar(entregado?.documentoOrigenId === 'msg-9' && !entregado.versionDe && svc.documentoActivo?.id === 'msg-9',
      '6d. Entrega recuperada tras desconexión: el archivo queda derivado de su documento (documentoOrigenId), sin versión, y el documento sigue activo')
    // Fuentes verificadas de una respuesta recuperada: las mismas que en vivo,
    // sin marcadores en el texto y sin duplicarse al incorporar de nuevo.
    const FUENTE = { tipo: 'acervo', identidad: 'edu:sep:prueba', autoridad: 'factual', titulo: 'Libro de prueba — SEP', url: 'https://ejemplo.invalid', pagina: 12, ciclo: '2025-2026', edicionAnterior: false, nota: 'p. 12', consultadoEn: '2026-12-22T00:00:00Z' }
    const conFuentes = await recuperar(`${DOC2}${marcadorFuentesConfirmadas([FUENTE as never])}${marcadorVersionDe('doc-1')}\n[[TURNO:x]]`, 'msg-12') as (M & { fuentesConfirmadas?: { identidad: string }[] }) | undefined
    svc.sincronizacionDiferida = { id: svc.conversacionActivaId, nuevos: [{ id: 'msg-12', rol: 'asistente', texto: DOC2, creadoEn: 4 }] }
    svc.incorporarSincronizacion()
    const conFuentes2 = svc.mensajes.filter((m) => m.id === 'msg-12') as (M & { fuentesConfirmadas?: unknown[] })[]
    verificar(conFuentes?.fuentesConfirmadas?.length === 1 && conFuentes.fuentesConfirmadas[0].identidad === 'edu:sep:prueba' && !conFuentes.texto.includes('FUENTES_CONFIRMADAS') && conFuentes2.length === 1 && conFuentes2[0].fuentesConfirmadas?.length === 1,
      '6f. Respuesta recuperada tras reconexión: conserva las mismas fuentes verificadas que en vivo, sin marcadores en el texto ni duplicados')
    const sinMarcador = await recuperar(DOC2, 'msg-10')
    verificar(!!sinMarcador && !sinMarcador.versionDe && !sinMarcador.documentoRaizId, '6c. Turno recuperado sin [[VERSION_DE]] (Nivel0 no editó): sin vínculo')
  }

  // 7. Integridad del versionado: solo un documento distinto es versión.
  {
    const ref = { id: 'msg-1', texto: DOC }
    verificar(resultadoEdicionReferente(`${DOC}\n\nCLAVE: 1/8.`, ref) === 'version' && resultadoEdicionReferente(`\n${DOC.replace(/\n/g, '\r\n')}  \n`, ref) === 'sin_cambios' && resultadoEdicionReferente('Te propongo una ruleta de fracciones: ¿la agrego?', ref) === 'no_documento',
      '7a. Documento distinto → versión; idéntico (salvo espacios/saltos) → sin cambios; propuesta o aclaración → no es documento')
    intencion = 'editar_documento_activo'
    filaCanonica = { rol: 'asistente', texto: DOC, contenido: {} }
    textoGeneracion = 'Te propongo una ruleta de fracciones para reforzar. ¿Quieres que la agregue al final?'
    const propuesta = await enviar({ ...voz, mensaje: '¿Qué le agregarías para reforzar?', documentoReferente: { id: 'msg-1', texto: DOC } })
    verificar(!propuesta.texto.includes('VERSION_DE') && propuesta.texto.includes('ruleta') && registro.some((l) => l.includes('resultado de la edición: no_documento')),
      '7b. Respuesta conversacional bajo una edición (una propuesta): sin [[VERSION_DE]]; el documento no se versiona')
    textoGeneracion = DOC
    const igual = await enviar({ ...voz, mensaje: 'Agrégale la clave', documentoReferente: { id: 'msg-1', texto: DOC } })
    const final = extraerTextoFinal(igual.texto).textoFinal
    const materializado = mensajeDeRespuesta(igual.texto)
    verificar(!igual.texto.includes('VERSION_DE') && final === 'El documento ya incluía eso, así que lo dejé igual.' && materializado?.texto === final && !materializado.versionDe && registro.some((l) => l.includes('resultado de la edición: sin_cambios')),
      '7c. Documento idéntico al referente: sin versión nueva; el turno queda como aviso breve (también al materializar o recuperar el turno duradero)')
    textoGeneracion = null
    const nueva = await enviar({ ...voz, mensaje: 'Agrégale la clave', documentoReferente: { id: 'msg-1', texto: DOC } })
    verificar(extraerVersionDe(nueva.texto).versionDe === 'msg-1' && registro.some((l) => l.includes('resultado de la edición: version')), '7d. Documento modificado: [[VERSION_DE]] como siempre')
  }

  // 8. Compactación de versiones anteriores (solo en lo que ve Nivel0).
  {
    const V_ANTERIOR = '📝 ACTIVIDAD: FRACCIONES\n\n1. Ordena 1/2 y 1/4.\n2. Suma 1/4 + 1/4.'
    const PLANEACION = '📋 PLANEACIÓN DIDÁCTICA\nProyecto: Leyendas\nSesión 1: leer.\n\n📎 RESUMEN PARA GUARDAR\nnombre: Leyendas'
    const historial = [
      { role: 'user', content: 'Hazme una actividad' },
      { role: 'assistant', content: V_ANTERIOR },
      { role: 'assistant', content: PLANEACION },
      { role: 'user', content: 'Agrégale tres' },
      { role: 'assistant', content: DOC },
      { role: 'assistant', content: 'Tienes 28 alumnos.' },
    ]
    const c = compactarHistorialConReferente(historial, { id: 'msg-1', texto: DOC })
    verificar(c.length === historial.length && c[0].content === historial[0].content && c[1].content === '[DOCUMENTO ANTERIOR: «📝 ACTIVIDAD: FRACCIONES»]' && c[2].content === PLANEACION && c[3].content === 'Agrégale tres' && c[4].content.startsWith('[DOCUMENTO ACTIVO:') && c[5].content === 'Tienes 28 alumnos.' && historial[1].content === V_ANTERIOR,
      '8a. Versiones anteriores → su título, en el mismo orden; planeaciones y conversación intactas; el historial original no se modifica')
    verificar(compactarHistorialConReferente(historial, null) === historial, '8b. Sin referente no se compacta nada')
  }

  // 9. Nivel0: observabilidad y un solo reintento transitorio.
  {
    const sesion = { grupo_activo_id: null, ciclo_escolar_id: null, alumnos_del_grupo_activo: [] } as never
    const ok = { content: [{ type: 'text', text: '{"intencion_principal":"conversacion_general","nivel_ejecucion":3,"requiere_ia":true,"requiere_contexto_memoria":false}' }], stop_reason: 'end_turn', usage: { input_tokens: 1, output_tokens: 1 } } as unknown as Anthropic.Message
    const errorApi = (status: number, tipo: string, mensaje: string, cabeceras: Record<string, string> = {}) => Object.assign(new Error(`${status} ${mensaje}`), { status, error: { type: 'error', error: { type: tipo, message: mensaje } }, headers: new Headers({ 'request-id': 'req_prueba', ...cabeceras }), requestID: 'req_prueba' })
    const cliente = (errores: unknown[]) => {
      const opciones: { maxRetries?: number }[] = []
      return { opciones, messages: { create: async (_p: Anthropic.MessageCreateParamsNonStreaming, o?: { maxRetries?: number }) => { opciones.push(o ?? {}); const e = errores.shift(); if (e) throw e; return ok } } }
    }
    registro = []
    const transitorio = cliente([errorApi(529, 'overloaded_error', 'Overloaded', { 'retry-after-ms': '20' })])
    const r1 = await clasificarNivel0('hola', sesion, [], transitorio)
    verificar(!r1.fallo_tecnico && transitorio.opciones.length === 2 && transitorio.opciones.every((o) => o.maxRetries === 0) && registro.some((l) => l.includes('categoria=proveedor status=529 tipo=overloaded_error request_id=req_prueba reintentable=true')),
      '9a. Error transitorio (529): estado, tipo y request ID registrados; un solo reintento y éxito; el SDK no reintenta por su cuenta (maxRetries 0)')
    for (const [nombre, e] of [['saldo', errorApi(400, 'invalid_request_error', 'Your credit balance is too low')], ['autenticación', errorApi(401, 'authentication_error', 'invalid x-api-key')], ['solicitud inválida', errorApi(400, 'invalid_request_error', 'messages: field required')], ['x-should-retry=false', errorApi(529, 'overloaded_error', 'Overloaded', { 'x-should-retry': 'false' })]] as const) {
      registro = []
      const c = cliente([e, errorApi(529, 'overloaded_error', 'no debería llamarse')])
      const r = await clasificarNivel0('hola', sesion, [], c)
      verificar(r.fallo_tecnico?.motivo === 'error_llamada' && c.opciones.length === 1 && registro.some((l) => l.includes('reintentable=false')), `9b. Error permanente (${nombre}): sin reintento (${registro.find((l) => l.includes('[NIVEL0] fallo'))?.replace(/.*motivo=error_llamada /, '')})`)
    }
    registro = []
    const largo = cliente([errorApi(429, 'rate_limit_error', 'Rate limited', { 'retry-after': '60' })])
    const r2 = await clasificarNivel0('hola', sesion, [], largo)
    verificar(r2.fallo_tecnico?.motivo === 'error_llamada' && largo.opciones.length === 1 && registro.some((l) => l.includes('excede el presupuesto')), '9c. Retry-After mayor que el presupuesto: no se reintenta')
    const ac = new AbortController()
    const espera = cliente([errorApi(529, 'overloaded_error', 'Overloaded', { 'retry-after-ms': '300' })])
    setTimeout(() => ac.abort(), 60)
    const e3 = await clasificarNivel0('hola', sesion, [], espera, ac.signal).then(() => null, (e) => e)
    verificar(e3?.name === 'CancelacionChat' && e3.etapa === 'nivel0_reintento' && espera.opciones.length === 1, '9d. Cancelación durante la espera del reintento: se detiene sin segunda llamada')
  }

  // 10. Regla 24: autorización, no tema.
  {
    const nivel0 = readFileSync('lib/clasificadorNivel0.ts', 'utf-8')
    verificar(/"consulta": [\s\S]*ideas, sugerencias, opiniones o propuestas SOBRE él[\s\S]*eso no autoriza ningún cambio/.test(nivel0) && /"sin_relacion": una conversación AJENA al documento[\s\S]*no autoriza ningún cambio/.test(nivel0) && /que NO cambie o NO convierta todavía[\s\S]*se respeta/.test(nivel0) && /VARIAS alternativas y la respuesta no elige una sin ambigüedad, o si no propuso ninguna acción, es "sin_relacion"/.test(nivel0) && /SOLO si ese turno propuso o preguntó por UNA modificación concreta/.test(nivel0),
      '10. Regla 24: ideas/sugerencias no autorizan edición; una negativa explícita se respeta; una confirmación solo vale para UNA modificación concreta propuesta; alternativas ambiguas → conversación')
  }

  // 11. Formato significativo: nunca se confunde con «sin cambios».
  {
    const ref = { id: 'msg-1', texto: '📝 EXAMEN\n\n| Fracción | Equivalente |\n|---|---|\n| 1/2 | ____ |\n\n1. Ordena:\n   a) 1/2\n   b) 1/4\n\nRespuesta: __________' }
    const cambios = [
      ref.texto.replace('| 1/2 | ____ |', '| 1/2 | 2/4 |'),
      ref.texto.replace('|---|---|', '|---|:---:|'),
      ref.texto.replace('   a) 1/2', 'a) 1/2'),
      ref.texto.replace('1. Ordena:', '- Ordena:'),
      ref.texto.replace('\n\n1. Ordena:', '\n1. Ordena:'),
      ref.texto.replace('__________', '_____'),
      ref.texto.replace('1. Ordena:', '1. Ordena:   '),
    ]
    verificar(cambios.every((c) => resultadoEdicionReferente(c, ref) === 'version') && resultadoEdicionReferente(`\n\n${ref.texto.replace(/\n/g, '\r\n')}\n  `, ref) === 'sin_cambios',
      '11. Tablas, alineación de columnas, sangrías, listas, líneas en blanco y espacios de respuesta cuentan como cambio; incluidos espacios al final de una línea; solo se ignoran los espacios al inicio/fin de TODO el documento y CRLF')
  }

  // 12. Reintentos de Sonnet: un solo control (sin reintentos del SDK).
  {
    intencion = 'conversacion_general'
    textoGeneracion = 'Con gusto.'
    const generaciones = () => llamadas.filter((c) => c.stream).length
    erroresStream = [{ status: 529, cuerpo: { type: 'error', error: { type: 'overloaded_error', message: 'Overloaded' } }, cabeceras: { 'retry-after-ms': '20' } }]
    const t = await enviar({ ...voz, mensaje: 'Hola' })
    verificar(t.status === 200 && t.texto === 'Con gusto.' && generaciones() === 2 && registro.some((l) => l.includes('categoria=proveedor status=529 tipo=overloaded_error request_id=req_stream')),
      `12a. 529 en Sonnet: exactamente 2 peticiones (1 + 1 reintento, el SDK no reintenta por su cuenta) y detalle registrado (peticiones ${generaciones()})`)
    erroresStream = [{ status: 400, cuerpo: { type: 'error', error: { type: 'invalid_request_error', message: 'Your credit balance is too low' } } }, { status: 529, cuerpo: {} }]
    const p = await enviar({ ...voz, mensaje: 'Hola' })
    verificar(p.status === 502 && generaciones() === 1 && registro.some((l) => l.includes('categoria=creditos status=400')), `12b. Saldo insuficiente: 1 sola petición, sin reintento (peticiones ${generaciones()})`)
    erroresStream = [{ status: 529, cuerpo: { type: 'error', error: { type: 'overloaded_error', message: 'Overloaded' } }, cabeceras: { 'retry-after': '30' } }]
    const l = await enviar({ ...voz, mensaje: 'Hola' })
    verificar(l.status === 502 && generaciones() === 1 && registro.some((x) => x.includes('excede el tope')), '12c. Retry-After mayor que el tope: sin reintento')
    erroresStream = [{ status: 529, cuerpo: { type: 'error', error: { type: 'overloaded_error', message: 'Overloaded' } }, cabeceras: { 'retry-after-ms': '400' } }]
    const ac = new AbortController()
    llamadas = []
    registro = []
    setTimeout(() => ac.abort(), 80)
    const cancelada = await chat.POST(new Request('http://localhost/api/chat', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ historial: [], accessToken: 'valido', userId: USUARIO, ...voz, mensaje: 'Hola' }), signal: ac.signal }) as never)
    await new Promise((r) => setTimeout(r, 450))
    verificar(cancelada.status === 499 && generaciones() === 1 && registro.some((x) => x.includes('observada etapa=conversacion')), '12d. Cancelación durante la espera del reintento de Sonnet: se detiene sin segunda petición')
    erroresStream = []
    textoGeneracion = null
  }

  // 13. Entrega del referente: protocolo, referente extendido y contrato de Nivel0.
  {
    const crudo = `Documento generado correctamente.\n[[DOCUMENTO_ARCHIVO:e30=]]${marcadorDerivadoDe('msg-7')}`
    const m = mensajeDeRespuesta(crudo)
    verificar(extraerDerivadoDe(crudo).derivadoDe === 'msg-7' && !sinTextoFinalParcial(`${crudo}`).includes('DERIVADO_DE') && sinTextoFinalParcial('Listo.\n[[DERIVADO_D') === 'Listo.\n' && m?.derivadoDe === 'msg-7' && !m.texto.includes('DERIVADO_DE'),
      '13a. [[DERIVADO_DE]] se extrae, nunca se ve (ni a medias) y el mensaje materializado del turno duradero lo conserva aparte')
    const r = leerReferente({ id: 'msg-7', texto: DOC, formatoPrevio: 'pdf', archivos: { word: '00000000-0000-4000-8000-0000000000f2' } })
    verificar(JSON.stringify(r) === JSON.stringify({ id: 'msg-7', texto: DOC }),
      '13b. El referente es solo identidad y contenido: formato previo e ids de archivo enviados por el cliente se descartan (no son evidencia)')
    const nivel0 = readFileSync('lib/clasificadorNivel0.ts', 'utf-8')
    const { normalizarClasificacion } = await import('../lib/clasificadorNivel0')
    verificar(nivel0.includes('"entregar_documento_activo"') && nivel0.includes('"formato_documento_activo": "word" | "pdf" | "powerpoint" | "excel" | null') && /"entrega": pide recibir, descargar, enviar o convertir ESTE documento tal como está[\s\S]*→ intencion_principal="entregar_documento_activo"/.test(nivel0) && /nombrar "documento", "archivo", "examen", "Word" o "PDF" no decide nada por sí solo/.test(nivel0) && /capacidades de la aplicación[\s\S]*tampoco autoriza una conversión/.test(nivel0) && /NO convierta todavía/.test(nivel0) && /"modifica":[\s\S]*→ intencion_principal="editar_documento_activo"[\s\S]*"formato_documento_activo" = ese formato/.test(nivel0),
      '13c. Regla 24: entregar/convertir solo si se autoriza; mencionar un formato, preguntar capacidades o negarse no convierte; editar y entregar = edición con formato')
    verificar(normalizarClasificacion({ intencion_principal: 'entregar_documento_activo', formato_documento_activo: 'imagen' } as never).formato_documento_activo === null && normalizarClasificacion({ intencion_principal: 'entregar_documento_activo', formato_documento_activo: 'pdf' } as never).formato_documento_activo === 'pdf' && normalizarClasificacion({ intencion_principal: 'conversacion_general' } as never).formato_documento_activo === null,
      '13d. Un formato fuera de los soportados nunca pasa del clasificador')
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
