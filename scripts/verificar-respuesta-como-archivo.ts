// Respuesta anterior del Chat como archivo (regla 34 de Nivel0) — sin red ni
// IA real (POST real de /api/chat con fetch simulado: Supabase, Storage y
// Anthropic). Sin documento activo, una respuesta textual YA dada (sin título
// ni emoji especial) es un referente válido: Nivel0 decide la intención, cuál
// respuesta y todos los formatos; el servidor toma su texto canónico
// (turnos_chat de la conversación propia, revalidado contra su copia), y el
// mismo despachador de la entrega del documento activo genera cada formato
// del MISMO texto, sin volver a redactarlo. También: los formatos de un
// documento nuevo los decide Nivel0 y su entrega no depende del título.
//   npx tsx scripts/verificar-respuesta-como-archivo.ts

export {}

process.env.NEXT_PUBLIC_SUPABASE_URL = 'https://prueba.supabase.co'
process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY = 'anon-prueba'
process.env.SUPABASE_SERVICE_ROLE_KEY = 'servicio-prueba'
process.env.ANTHROPIC_API_KEY = 'prueba-sin-red'
process.env.OPENAI_API_KEY = 'prueba-sin-red'

import { extraerTextoDocumento } from '../lib/documentGen/extraerTextoDocumento'

let fallos = 0
let total = 0
function verificar(ok: boolean, nombre: string) {
  total++
  if (!ok) fallos++
  console.info(`${ok ? '✓' : '✗'} ${nombre}`)
}
let registro: string[] = []
const anotar = (a: unknown[]) => { registro.push(a.map(String).join(' ')) }
console.log = (...a: unknown[]) => anotar(a)
console.error = (...a: unknown[]) => anotar(a)
console.warn = (...a: unknown[]) => anotar(a)

const USUARIO = '00000000-0000-4000-8000-00000000000a'
const CONV = '00000000-0000-4000-8000-0000000000c1'
const R1 = 'turno-43b0a226-d6c3-4c47-b580-b51f4b5a50ea'
const R2 = 'turno-bd41a845-d773-41aa-bb40-2513921299c1'
// La respuesta real de enero (sin título especial ni emoji).
const ORGANIZACION = [
  '**Bloque 1: Reencuentro y diagnóstico**',
  'Del lunes 11 al viernes 15 (5 días)',
  '',
  '- Retomar acuerdos de convivencia y rutinas.',
  '- Identificar conocimientos previos y necesidades de apoyo.',
  '',
  '**Bloque 2: Desarrollo del proyecto**',
  'Del lunes 18 al viernes 22 (5 días)',
  '',
  '- Investigar en equipos y registrar hallazgos.',
  '',
  '**Bloque 3: Cierre y feria**',
  'Del lunes 25 al jueves 28 (4 días)',
  '',
  '- Presentar los resultados en la feria escolar.',
].join('\n')
const CALENDARIO = 'Tus alumnos tendrán 14 días de clases en enero, del lunes 11 al jueves 28.\n\nNo asistirán el viernes 29 por Consejo Técnico Escolar.'
const DOC = '📝 ACTIVIDAD: FRACCIONES\n\nGrado: 3°\n\n1. Ordena de menor a mayor: 3/4, 1/8, 1/2.\n2. Escribe una fracción equivalente a 2/3.\n\n💬 CIERRE\nComparte tu respuesta con un compañero.'
// Encabezado del bloque de contexto (las instrucciones fijas también nombran la regla).
const BLOQUE = 'RESPUESTAS ANTERIORES (referentes'
const MENSAJE_ENERO = 'Convierte esta organización de enero en un documento Word y también en PDF, conservando exactamente los tres bloques de trabajo y sus fechas.'
const json = (c: unknown, s = 200) => new Response(JSON.stringify(c), { status: s, headers: { 'content-type': 'application/json' } })
const sse = (e: { type: string }) => `event: ${e.type}\ndata: ${JSON.stringify(e)}\n\n`

type Llamada = { tipo: 'nivel0' | 'caso3' | 'stream'; cuerpo: { system?: { text: string }[]; messages: { content: unknown }[] } }
let clasificacion: Record<string, unknown> = { intencion_principal: 'conversacion_general' }
let textoCaso3 = ''
let llamadas: Llamada[] = []
// Turnos completados de la conversación (turnos_chat, el más reciente primero) y copias en mensajes_chat.
let turnos: { id: string; texto: string; archivos?: unknown[] }[] = []
let copias: Record<string, string> = {}
let subidas: { ruta: string; cuerpo: Buffer }[] = []
let fallarSubida = 0
let escrituras: string[] = []
let consultasRespuestas = 0

const cuerpoBinario = async (b: unknown): Promise<Buffer> => {
  if (!b) return Buffer.alloc(0)
  if (Buffer.isBuffer(b)) return b
  if (b instanceof Uint8Array) return Buffer.from(b)
  if (b instanceof ArrayBuffer) return Buffer.from(new Uint8Array(b))
  if (typeof Blob !== 'undefined' && b instanceof Blob) return Buffer.from(await b.arrayBuffer())
  if (typeof FormData !== 'undefined' && b instanceof FormData) { for (const [, v] of b.entries()) if (typeof v !== 'string') return Buffer.from(await v.arrayBuffer()) }
  return Buffer.from(String(b))
}

globalThis.fetch = (async (entrada: RequestInfo | URL, init?: RequestInit) => {
  const url = typeof entrada === 'string' ? entrada : entrada instanceof URL ? entrada.href : entrada.url
  const metodo = init?.method ?? 'GET'
  const objeto = new Headers(init?.headers).get('accept')?.includes('vnd.pgrst.object') ?? false
  const q = decodeURIComponent(url)
  if (url.includes('/auth/v1/user')) return json({ id: USUARIO, aud: 'authenticated', role: 'authenticated', email: 'a@prueba.mx', app_metadata: {}, user_metadata: {}, created_at: '2026-01-01T00:00:00Z' })
  if (url.includes('api.anthropic.com')) {
    const cuerpo = JSON.parse(String(init?.body)) as Llamada['cuerpo'] & { stream?: boolean; max_tokens?: number }
    const tipo: Llamada['tipo'] = cuerpo.stream ? 'stream' : cuerpo.max_tokens === 1500 ? 'nivel0' : 'caso3'
    llamadas.push({ tipo, cuerpo })
    if (tipo === 'nivel0') return json({ id: 'm', type: 'message', role: 'assistant', model: 'x', content: [{ type: 'text', text: JSON.stringify({ nivel_ejecucion: 4, requiere_ia: true, requiere_contexto_memoria: true, ...clasificacion }) }], stop_reason: 'end_turn', usage: { input_tokens: 1, output_tokens: 1 } })
    if (tipo === 'caso3') return json({ id: 'm', type: 'message', role: 'assistant', model: 'x', content: [{ type: 'text', text: textoCaso3 }], stop_reason: 'end_turn', usage: { input_tokens: 1, output_tokens: 1 } })
    const eventos = [
      { type: 'message_start', message: { id: 'm', type: 'message', role: 'assistant', model: 'x', content: [], stop_reason: null, stop_sequence: null, usage: { input_tokens: 1, output_tokens: 1 } } },
      { type: 'content_block_start', index: 0, content_block: { type: 'text', text: '' } },
      { type: 'content_block_delta', index: 0, delta: { type: 'text_delta', text: 'Claro, te cuento.' } },
      { type: 'content_block_stop', index: 0 },
      { type: 'message_delta', delta: { stop_reason: 'end_turn', stop_sequence: null }, usage: { output_tokens: 3 } },
      { type: 'message_stop' },
    ]
    return new Response(eventos.map(sse).join(''), { headers: { 'content-type': 'text/event-stream' } })
  }
  if (url.includes('api.openai.com')) return json({ error: { message: 'sin red' } }, 400)
  if (url.includes('/rest/v1/') && metodo !== 'GET' && metodo !== 'HEAD' && !url.includes('/rest/v1/archivos_generados') && !url.includes('/rest/v1/rpc/')) escrituras.push(`${metodo} ${url.split('/rest/v1/')[1].split('?')[0]}`)
  if (url.includes('/rest/v1/conversaciones_chat')) { const f = { id: CONV, grupo_contexto_version: 0, grupo_id: null, eliminada_en: null }; return json(objeto ? f : [f]) }
  if (url.includes('/rest/v1/turnos_chat')) {
    // Respuestas anteriores canónicas (solo la lectura de la regla 34 pide texto_final).
    if (q.includes('texto_final')) {
      consultasRespuestas++
      const propias = q.includes(`conversacion_id=eq.${CONV}`) && q.includes('estado=eq.completed')
      return json(propias ? turnos.map((t) => ({ mensaje_asistente_id: `${CONV}:${t.id}`, texto_final: t.texto, archivos: t.archivos ?? [], codigo_error: null })) : [])
    }
    return json(objeto ? null : [])
  }
  if (url.includes('/rest/v1/mensajes_chat')) {
    if (q.includes('documentoOrigenId') || q.includes('id=in.')) return json([])
    const id = /id=eq\.([^&]+)/.exec(q)?.[1] ?? ''
    const propio = id.startsWith(`${CONV}:`) ? id.slice(CONV.length + 1) : ''
    const texto = copias[propio] ?? (propio === 'msg-7' ? DOC : undefined)
    const f = texto === undefined ? null : { id, creado_en: '2027-01-01T17:34:00Z', rol: 'asistente', texto, contenido: {} }
    return json(objeto ? f : f ? [f] : [])
  }
  if (url.includes('/rest/v1/archivos_generados')) {
    if (metodo === 'GET') return json(objeto ? null : [])
    return json([{ id: `00000000-0000-4000-8000-0000000000f${subidas.length}` }])
  }
  if (url.includes('/storage/v1/object/documentos-generados-ia/') && metodo === 'POST') {
    subidas.push({ ruta: url.split('documentos-generados-ia/')[1], cuerpo: await cuerpoBinario(init?.body) })
    if (fallarSubida && subidas.length >= fallarSubida) return json({ error: 'falla simulada', message: 'falla simulada', statusCode: '500' }, 500)
    return json({ Key: 'k', Id: 'k' })
  }
  if (url.includes('/storage/v1/object/sign/')) return metodo === 'HEAD' ? new Response(null, { status: 200 }) : json({ signedURL: '/object/sign/k?token=t' })
  if (url.includes('/storage/v1/')) return json({ id: 'documentos-generados-ia', name: 'documentos-generados-ia' })
  if (url.includes('prueba.supabase.co')) return json(objeto ? null : [])
  return json({}, 404)
}) as typeof fetch

// Texto visible de un archivo subido (Word por su XML; PDF con pdf-parse).
const textoDe = async (s: { ruta: string; cuerpo: Buffer }): Promise<string> => {
  if (s.ruta.endsWith('.docx')) return extraerTextoDocumento(s.cuerpo, 'docx')
  if (s.ruta.endsWith('.pdf')) {
    const { PDFParse } = await import('pdf-parse') as unknown as { PDFParse: new (o: { data: Buffer }) => { getText: () => Promise<{ text: string }> } }
    return (await new PDFParse({ data: s.cuerpo }).getText()).text
  }
  return ''
}
const compacto = (t: string) => t.replace(/\*\*/g, '').replace(/[-•]\s+/g, '').replace(/\s+/g, ' ').trim()
// Cada renglón con contenido de la respuesta aparece, en su orden, en el archivo.
const conservaEnOrden = (archivo: string, original: string) => {
  const a = compacto(archivo)
  let desde = 0
  for (const l of original.split('\n').map((x) => compacto(x)).filter(Boolean)) {
    const i = a.indexOf(l, desde)
    if (i < 0) return false
    desde = i + l.length
  }
  return true
}

;(async () => {
  const chat = await import('../app/api/chat/route')
  const { extraerArchivos, extraerDerivadoDe, extraerVersionDe } = await import('../lib/asistente/textoFinalChat')
  const enviar = async (cuerpo: Record<string, unknown>) => {
    llamadas = []
    registro = []
    subidas = []
    escrituras = []
    consultasRespuestas = 0
    const historial = cuerpo.historial ?? [{ role: 'user', content: '¿Cuántos días de clase hay en enero?' }, { role: 'assistant', content: CALENDARIO }, { role: 'user', content: 'Organízalos en tres bloques' }, { role: 'assistant', content: ORGANIZACION }]
    const r = await chat.POST(new Request('http://localhost/api/chat', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ accessToken: 'valido', userId: USUARIO, conversacionId: CONV, ...cuerpo, historial }) }) as never)
    const texto = await r.text()
    const { derivadoDe } = extraerDerivadoDe(texto)
    const { versionDe } = extraerVersionDe(texto)
    const { archivo, archivos } = extraerArchivos(extraerDerivadoDe(extraerVersionDe(texto).texto).texto)
    const n = (t: Llamada['tipo']) => llamadas.filter((l) => l.tipo === t).length
    const sistemaNivel0 = (llamadas.find((l) => l.tipo === 'nivel0')?.cuerpo.system ?? []).map((b) => b.text).join('\n')
    return { status: r.status, texto, derivadoDe, versionDe, archivos: archivos ?? (archivo ? [archivo] : []), nivel0: n('nivel0'), caso3: n('caso3'), stream: n('stream'), sistemaNivel0 }
  }
  const conversacionDeEnero = () => {
    turnos = [{ id: R1, texto: ORGANIZACION }, { id: R2, texto: CALENDARIO }]
    copias = { [R1]: ORGANIZACION, [R2]: CALENDARIO }
    fallarSubida = 0
  }

  // 1. La solicitud exacta de enero: Word y PDF de la respuesta anterior, tal cual.
  {
    conversacionDeEnero()
    clasificacion = { intencion_principal: 'entregar_documento_activo', relacion_documento_activo: 'entrega', respuesta_previa: 1, formato_documento_activo: 'word', formatos_documento: ['word', 'pdf'], nivel_ejecucion: 1, requiere_ia: false }
    const r = await enviar({ mensaje: MENSAJE_ENERO })
    verificar(r.status === 200 && r.archivos.map((a) => a.tipo).join() === 'word,pdf' && r.derivadoDe === R1 && !r.versionDe && subidas.length === 2,
      `1a. «${MENSAJE_ENERO.slice(0, 48)}…»: Word y PDF de la respuesta anterior (sin título ni emoji), derivados de ella, sin versión nueva (${r.archivos.map((a) => a.nombre).join(', ')})`)
    verificar(r.nivel0 === 1 && r.caso3 === 0 && r.stream === 0,
      '1b. Una sola llamada de IA (la clasificación): el contenido no se vuelve a redactar')
    const [word, pdf] = await Promise.all(subidas.map(textoDe))
    verificar(conservaEnOrden(word, ORGANIZACION) && conservaEnOrden(pdf, ORGANIZACION),
      '1c. Word y PDF conservan exactamente los tres bloques, sus fechas y sus actividades, en su orden (mismo texto para ambos formatos)')
    verificar(r.sistemaNivel0.includes(BLOQUE) && r.sistemaNivel0.includes('1. comienza: Bloque 1: Reencuentro y diagnóstico') && r.sistemaNivel0.includes('2. comienza: Tus alumnos tendrán') && !r.sistemaNivel0.slice(r.sistemaNivel0.indexOf(BLOQUE)).includes('Investigar en equipos'),
      '1d. Nivel0 recibe las respuestas anteriores como descriptores (inicio y cierre), nunca su texto completo')
    verificar(escrituras.every((e) => !e.includes('mensajes_chat') && !e.includes('turnos_chat')) && registro.some((l) => l.includes('[REFERENTE] respuesta anterior 1 de 2 como referente de la entrega · formatos=word+pdf')) && registro.some((l) => l.includes('referente=valido')),
      '1e. La respuesta original no se modifica; el referente se valida contra su copia canónica (referente=valido)')
    verificar(/Word/.test(r.texto) && /PDF/.test(r.texto) && !/\bturno-|msg-\d/.test(r.texto.replace(/\[\[[^\]]*\]\]/g, '')),
      '1f. La confirmación nombra ambos formatos y no expone identificadores internos')
  }

  // 2. Conversión individual.
  {
    conversacionDeEnero()
    clasificacion = { intencion_principal: 'entregar_documento_activo', respuesta_previa: 1, formato_documento_activo: 'pdf', formatos_documento: ['pdf'] }
    const r = await enviar({ mensaje: 'Pásalo a PDF' })
    verificar(r.archivos.map((a) => a.tipo).join() === 'pdf' && r.derivadoDe === R1 && subidas.length === 1 && r.caso3 === 0 && r.stream === 0,
      '2. «Pásalo a PDF» tras una respuesta normal: solo el PDF, del texto canónico, sin redactar')
  }

  // 3. Otra respuesta de la lista, y el texto canónico del servidor manda sobre el del cliente.
  {
    conversacionDeEnero()
    clasificacion = { intencion_principal: 'entregar_documento_activo', respuesta_previa: 2, formato_documento_activo: 'word', formatos_documento: ['word'] }
    const r = await enviar({ mensaje: 'Ahora dame en Word lo de los días de clase', historial: [{ role: 'assistant', content: 'Tus alumnos tendrán 20 días de clases en enero (texto alterado por el cliente).' }, { role: 'assistant', content: ORGANIZACION }] })
    const word = subidas[0] ? await textoDe(subidas[0]) : ''
    verificar(r.derivadoDe === R2 && conservaEnOrden(word, CALENDARIO) && !word.includes('20 días'),
      '3a. La respuesta 2 elegida por Nivel0: su texto del servidor (turnos_chat), nunca el historial que envía el cliente')
    copias = { [R1]: ORGANIZACION, [R2]: 'Texto distinto en la copia.' }
    const alterada = await enviar({ mensaje: 'Ahora dame en Word lo de los días de clase' })
    verificar(alterada.archivos.length === 0 && subidas.length === 0 && /No encuentro el contenido/.test(alterada.texto),
      '3b. Si la copia del mensaje no coincide con el texto canónico, no se entrega nada (falla cerrada, con aviso)')
  }

  // 4. Ambigüedad real y referentes que no existen.
  {
    conversacionDeEnero()
    clasificacion = { intencion_principal: 'entregar_documento_activo', respuesta_previa: 'ambigua', formato_documento_activo: 'word', formatos_documento: ['word'] }
    const r = await enviar({ mensaje: 'Pásame eso en Word' })
    verificar(r.archivos.length === 0 && subidas.length === 0 && r.caso3 === 0 && r.stream === 0 && /cuál de mis respuestas anteriores/.test(r.texto),
      '4a. Referente ambiguo: se pregunta cuál, sin generar ningún archivo ni redactar')
    clasificacion = { intencion_principal: 'entregar_documento_activo', respuesta_previa: 3, formato_documento_activo: 'word', formatos_documento: ['word'] }
    const fuera = await enviar({ mensaje: 'Pásame la tercera en Word' })
    verificar(!fuera.derivadoDe && registro.some((l) => l.includes('conciliada=sin_documento_activo')),
      '4b. Un número que no está en la lista no es un referente: ninguna respuesta se entrega como si fuera la pedida')
    turnos = []
    copias = {}
    clasificacion = { intencion_principal: 'entregar_documento_activo', respuesta_previa: 1, formato_documento_activo: 'word' }
    const sin = await enviar({ mensaje: 'Pásalo a Word', historial: [] })
    verificar(!sin.sistemaNivel0.includes(BLOQUE) && !sin.derivadoDe && registro.some((l) => l.includes('conciliada=sin_documento_activo')),
      '4c. Sin respuestas anteriores: no se ofrecen a Nivel0 y nada se entrega como respuesta anterior')
    turnos = [{ id: R1, texto: 'Documento generado correctamente.', archivos: [{ tipo: 'word' }] }, { id: R2, texto: CALENDARIO }]
    copias = { [R2]: CALENDARIO }
    clasificacion = { intencion_principal: 'conversacion_general' }
    const conArchivo = await enviar({ mensaje: 'Gracias' })
    verificar(conArchivo.sistemaNivel0.includes('1. comienza: Tus alumnos tendrán') && !conArchivo.sistemaNivel0.includes('Documento generado'),
      '4d. Una respuesta que entregó un archivo no es candidata (solo respuestas de texto)')
  }

  // 5. Fallo parcial: se informa el formato que falló y se conserva el que quedó.
  {
    conversacionDeEnero()
    fallarSubida = 2
    clasificacion = { intencion_principal: 'entregar_documento_activo', respuesta_previa: 1, formato_documento_activo: 'word', formatos_documento: ['word', 'pdf'] }
    const r = await enviar({ mensaje: MENSAJE_ENERO })
    verificar(r.archivos.map((a) => a.tipo).join() === 'word' && /No pude preparar el PDF/.test(r.texto) && r.caso3 === 0,
      '5. Si el PDF falla, el Word se entrega y se dice que el PDF no se pudo preparar')
    fallarSubida = 0
  }

  // 6. Regresión: documento activo.
  {
    conversacionDeEnero()
    clasificacion = { intencion_principal: 'entregar_documento_activo', formato_documento_activo: 'word' }
    const r = await enviar({ mensaje: 'Pásalo a Word', documentoReferente: { id: 'msg-7', texto: DOC }, historial: [{ role: 'assistant', content: DOC }] })
    verificar(r.archivos.map((a) => a.tipo).join() === 'word' && r.derivadoDe === 'msg-7' && consultasRespuestas === 0 && !r.sistemaNivel0.includes(BLOQUE) && r.caso3 === 0,
      '6. Con documento activo, la entrega sigue siendo la del documento activo (sin leer ni ofrecer respuestas anteriores)')
  }

  // 7. Regresión y corrección: documento nuevo con formato.
  {
    conversacionDeEnero()
    textoCaso3 = 'EXAMEN DE FRACCIONES\n\nGrado: 3°\n\n1. ¿Qué fracción es mayor, 1/2 o 1/4?\n2. Escribe una fracción equivalente a 2/4.'
    clasificacion = { intencion_principal: 'conversacion_general', solicita_documento: true, formatos_documento: ['word', 'pdf'] }
    const r = await enviar({ mensaje: 'Hazme un examen de fracciones para tercero en Word y PDF' })
    verificar(r.caso3 === 1 && r.archivos.map((a) => a.tipo).join() === 'word,pdf' && !r.derivadoDe,
      '7a. Documento nuevo: Nivel0 decide Word y PDF y se entregan ambos aunque el título no lleve emoji (una redacción, dos formatos)')
    textoCaso3 = '📝 EXAMEN DE FRACCIONES\n\n1. ¿Qué fracción es mayor, 1/2 o 1/4?'
    clasificacion = { intencion_principal: 'conversacion_general', solicita_documento: true }
    const lexico = await enviar({ mensaje: 'Hazme un examen de fracciones en Word' })
    verificar(lexico.caso3 === 1 && lexico.archivos.map((a) => a.tipo).join() === 'word',
      '7b. Sin formatos de Nivel0, el documento nuevo con formato explícito se entrega como siempre')
    textoCaso3 = '¿Para qué grado lo necesitas?'
    clasificacion = { intencion_principal: 'conversacion_general', solicita_documento: true, formatos_documento: ['word'] }
    const pregunta = await enviar({ mensaje: 'Hazme un examen en Word' })
    verificar(pregunta.archivos.length === 0 && subidas.length === 0,
      '7c. La validación de integridad se conserva: una pregunta del modelo nunca se convierte en archivo')
  }

  // 8. Sin conversación verificable, la conversión del historial sigue como antes.
  {
    conversacionDeEnero()
    clasificacion = { intencion_principal: 'conversacion_general' }
    const r = await enviar({ mensaje: 'Conviértelo a Word', conversacionId: undefined, historial: [{ role: 'assistant', content: DOC }] })
    verificar(r.archivos.map((a) => a.tipo).join() === 'word' && r.nivel0 === 0 && consultasRespuestas === 0,
      '8a. Sin conversación remota (cliente anterior), el último documento del historial se convierte como siempre')
    const conConv = await enviar({ mensaje: 'Conviértelo a Word', historial: [{ role: 'assistant', content: DOC }] })
    verificar(conConv.nivel0 === 1 && registro.some((l) => l.includes('fuenteContenido=respuesta-anterior (Nivel0)')),
      '8b. Con conversación propia y respuestas canónicas, qué respuesta se convierte lo decide Nivel0 (ningún detector lo decide antes)')
  }

  console.info(`\n${total - fallos}/${total} verificaciones correctas`)
  process.exit(fallos ? 1 : 0)
})()
