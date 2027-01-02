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
const b64 = (t: string) => Buffer.from(t, 'utf-8').toString('base64')
const marcaArchivo = (tipo: string) => `[[DOCUMENTO_ARCHIVO:${b64(JSON.stringify({ tipo, nombre: `ORGANIZACION.${tipo === 'word' ? 'docx' : 'pdf'}`, url: 'https://prueba.supabase.co/x' }))}]]`
const json = (c: unknown, s = 200) => new Response(JSON.stringify(c), { status: s, headers: { 'content-type': 'application/json' } })
const sse = (e: { type: string }) => `event: ${e.type}\ndata: ${JSON.stringify(e)}\n\n`

type Llamada = { tipo: 'nivel0' | 'caso3' | 'stream'; cuerpo: { system?: { text: string }[]; messages: { content: unknown }[] } }
let clasificacion: Record<string, unknown> = { intencion_principal: 'conversacion_general' }
let textoCaso3 = ''
let textoStream = 'Claro, te cuento.'
let llamadas: Llamada[] = []
// Turnos completados de la conversación (turnos_chat, el más reciente primero) y copias en mensajes_chat.
// texto_crudo: la copia completa del servidor, con sus marcadores (archivos, contenido, vínculos).
let turnos: { id: string; texto: string; crudo?: string }[] = []
let copias: Record<string, string> = {}
let contenidos: Record<string, Record<string, unknown>> = {}
let subidas: { ruta: string; cuerpo: Buffer }[] = []
let fallarSubida = 0
let escrituras: string[] = []
let consultasRespuestas = 0
// Versiones de planeación guardadas en el grupo activo (en E2E, 10): con ellas se recorre el linaje.
let versionesGuardadas = 0
// Grupo activo del docente (como en E2E), solo en las pruebas que lo necesitan.
let conGrupo = false
let conteosVersiones = 0
const GRUPO = '00000000-0000-4000-8000-0000000000b1'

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
      { type: 'content_block_delta', index: 0, delta: { type: 'text_delta', text: textoStream } },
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
      const propias = q.includes(`conversacion_id=eq.${CONV}`) && q.includes('estado=eq.completed')
      const uno = /mensaje_asistente_id=eq\.([^&]+)/.exec(q)?.[1]
      const ids = /mensaje_asistente_id=in\.\(([^)]*)\)/.exec(q)?.[1]?.split(',').map((x) => x.replace(/"/g, ''))
      if (!uno) consultasRespuestas++
      const filas = turnos.filter((t) => (uno ? uno === `${CONV}:${t.id}` : !ids || ids.includes(`${CONV}:${t.id}`)))
      const salida = propias ? filas.map((t) => ({ mensaje_asistente_id: `${CONV}:${t.id}`, texto_final: t.texto, texto_crudo: t.crudo ?? t.texto, codigo_error: null })) : []
      return json(objeto ? salida[0] ?? null : salida)
    }
    return json(objeto ? null : [])
  }
  if (url.includes('/rest/v1/mensajes_chat')) {
    if (q.includes('documentoOrigenId') || q.includes('id=in.')) return json([])
    const id = /id=eq\.([^&]+)/.exec(q)?.[1] ?? ''
    const propio = id.startsWith(`${CONV}:`) ? id.slice(CONV.length + 1) : ''
    const texto = copias[propio] ?? (propio === 'msg-7' ? DOC : undefined)
    const f = texto === undefined ? null : { id, creado_en: '2027-01-01T17:34:00Z', rol: 'asistente', texto, contenido: contenidos[propio] ?? {} }
    return json(objeto ? f : f ? [f] : [])
  }
  if (url.includes('/rest/v1/grupos') && conGrupo) { const g = { id: GRUPO, nombre_grupo: '3°A', institucion_id: '00000000-0000-4000-8000-0000000000e1', docente_id: USUARIO, ciclo_escolar_id: '00000000-0000-4000-8000-0000000000d1', creado_en: '2026-10-23T01:22:18Z', grado: '3', grupo: 'A', ciclos_escolares: { activo: true } }; return json(objeto ? g : [g]) }
  if (url.includes('/rest/v1/planeacion_versiones') && metodo === 'HEAD') { conteosVersiones++; return new Response(null, { status: 200, headers: { 'content-range': `*/${versionesGuardadas}` } }) }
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
    contenidos = {}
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
    turnos = [{ id: R1, texto: 'Documento generado correctamente.', crudo: `Documento generado correctamente.\n${marcaArchivo('word')}` }, { id: R2, texto: CALENDARIO }]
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

  // 9. Continuidad: crear → convertir → MODIFICAR la respuesta convertida → versión nueva en Word y PDF → modificar de nuevo.
  {
    const E1 = 'turno-ccd6bcc2-adb0-4947-b7d3-8b479f22fa3b'
    const V1 = 'turno-5f1e0c2a-6b7d-4c8e-9a1b-2c3d4e5f6a7b'
    const AVISO_ENTREGA = 'Ya tienes tu documento en Word y PDF.'
    const MENSAJE_1854 = 'Agrega un propósito pedagógico a cada uno de los tres bloques de trabajo, conserva las actividades y fechas originales, y entrégame esta nueva versión en Word y PDF sin modificar los archivos anteriores.'
    const CON_PROPOSITOS = ORGANIZACION
      .replace('Del lunes 11 al viernes 15 (5 días)', 'Del lunes 11 al viernes 15 (5 días)\nPropósito: reconocer lo que cada alumno sabe para planear el mes.')
      .replace('Del lunes 18 al viernes 22 (5 días)', 'Del lunes 18 al viernes 22 (5 días)\nPropósito: indagar en equipo y comunicar hallazgos con evidencias.')
      .replace('Del lunes 25 al jueves 28 (4 días)', 'Del lunes 25 al jueves 28 (4 días)\nPropósito: aplicar lo aprendido y valorar el propio avance.')
    // La conversión de las 18:47 tal como quedó en el servidor: aviso + archivos + vínculo con su origen.
    const despuesDeConvertir = () => {
      conversacionDeEnero()
      turnos = [{ id: E1, texto: AVISO_ENTREGA, crudo: `${AVISO_ENTREGA}\n${marcaArchivo('word')}\n${marcaArchivo('pdf')}\n[[DERIVADO_DE:${R1}]]` }, { id: R1, texto: ORGANIZACION }, { id: R2, texto: CALENDARIO }]
      copias = { [E1]: AVISO_ENTREGA, [R1]: ORGANIZACION, [R2]: CALENDARIO }
      contenidos = { [E1]: { documentoOrigenId: R1 } }
    }
    const caso3Prompt = () => JSON.stringify(llamadas.find((l) => l.tipo === 'caso3')?.cuerpo.messages ?? [])

    despuesDeConvertir()
    textoCaso3 = CON_PROPOSITOS
    clasificacion = { intencion_principal: 'editar_documento_activo', relacion_documento_activo: 'modifica', respuesta_previa: 1, formato_documento_activo: 'word', formatos_documento: ['word', 'pdf'], alcance_edicion: { cambios: [{ operacion: 'agregar', objetivo: ['documento'] }] } }
    const r = await enviar({ mensaje: MENSAJE_1854, historial: [{ role: 'assistant', content: ORGANIZACION }, { role: 'user', content: MENSAJE_ENERO }, { role: 'assistant', content: AVISO_ENTREGA }] })
    verificar(r.nivel0 === 1 && !registro.some((l) => l.includes('edicion+formato sin-documento')) && registro.some((l) => l.includes('fuenteContenido=respuesta-anterior (Nivel0)')),
      '9a. La solicitud real de las 18:54 llega a Nivel0: ningún detector del historial la rechaza antes')
    const bloque = r.sistemaNivel0.slice(r.sistemaNivel0.indexOf(BLOQUE))
    verificar(bloque.includes('1. comienza: Bloque 1: Reencuentro y diagnóstico') && bloque.includes('entregada como: Word y PDF') && !bloque.includes(AVISO_ENTREGA) && registro.some((l) => l.includes('[REFERENTE] respuesta anterior 1 de 2 como referente de la modificación · formatos=word+pdf')),
      '9b. El aviso de entrega nunca es candidato: los archivos entregados se resuelven a su contenido de origen (DERIVADO_DE), una sola vez y con sus formatos')
    verificar(r.versionDe === R1 && r.archivos.map((a) => a.tipo).join() === 'word,pdf' && subidas.length === 2 && r.caso3 === 1 && r.stream === 0 && caso3Prompt().includes('Retomar acuerdos de convivencia'),
      '9c. La modificación es una versión NUEVA de la respuesta original (VERSION_DE), con una sola redacción sobre su texto canónico, entregada en Word y PDF')
    const [word, pdf] = await Promise.all(subidas.map(textoDe))
    verificar(conservaEnOrden(word, CON_PROPOSITOS) && conservaEnOrden(pdf, CON_PROPOSITOS) && /indagar en equipo/.test(word) && /Investigar en equipos/.test(pdf),
      '9d. Word y PDF de la versión nueva: los tres propósitos y las actividades y fechas originales (el mismo texto en ambos)')
    verificar(escrituras.every((e) => !e.includes('mensajes_chat') && !e.includes('turnos_chat')) && registro.some((l) => l.includes('referente=valido')),
      '9e. La respuesta original y sus archivos no se modifican; el referente se valida contra su copia canónica')

    // La versión nueva como quedó en el servidor (confirmación visible, contenido y vínculo de versión).
    const CONFIRMACION = 'Ya tienes la versión nueva en Word y PDF.'
    turnos = [{ id: V1, texto: CONFIRMACION, crudo: `${CONFIRMACION}\n${marcaArchivo('word')}\n${marcaArchivo('pdf')}\n[[DOCUMENTO_CONTENIDO:${b64(CON_PROPOSITOS)}]]\n\n[[VERSION_DE:${R1}]]` }, ...turnos]
    copias[V1] = CONFIRMACION
    contenidos[V1] = { contenidoDocumento: CON_PROPOSITOS, versionDe: R1, documentoRaizId: R1 }
    textoCaso3 = `${CON_PROPOSITOS}\n\nEvaluación: rúbrica breve al cierre de cada bloque.`
    clasificacion = { intencion_principal: 'editar_documento_activo', respuesta_previa: 1, formato_documento_activo: 'word', formatos_documento: ['word'], alcance_edicion: { cambios: [{ operacion: 'agregar', objetivo: ['documento'] }] } }
    const otra = await enviar({ mensaje: 'Ahora agrega una forma de evaluación al final y dámelo en Word' })
    const bloque2 = otra.sistemaNivel0.slice(otra.sistemaNivel0.indexOf(BLOQUE))
    verificar(otra.versionDe === V1 && caso3Prompt().includes('indagar en equipo') && !bloque2.includes(CONFIRMACION) && registro.some((l) => l.includes('respuesta anterior 1 de 3 como referente de la modificación')),
      '9f. Una modificación posterior parte de la versión nueva (VERSION_DE de ella, con sus propósitos), nunca del texto inicial')
    verificar(otra.archivos.map((a) => a.tipo).join() === 'word' && otra.caso3 === 1,
      '9g. La versión siguiente también sale de una sola redacción')

    // Ambigüedad, referencias inválidas, falla cerrada e integridad.
    despuesDeConvertir()
    clasificacion = { intencion_principal: 'editar_documento_activo', respuesta_previa: 'ambigua', formato_documento_activo: 'word', formatos_documento: ['word'] }
    const ambigua = await enviar({ mensaje: 'Agrégale un propósito y dámelo en Word' })
    verificar(ambigua.caso3 === 0 && ambigua.stream === 0 && subidas.length === 0 && /cuál de mis respuestas anteriores quieres modificar/.test(ambigua.texto),
      '9h. Modificación con referente ambiguo: se pregunta cuál, sin redactar ni generar archivos')
    clasificacion = { intencion_principal: 'editar_documento_activo', respuesta_previa: 3, formato_documento_activo: 'word', formatos_documento: ['word'] }
    const fuera = await enviar({ mensaje: 'Cambia la tercera y dámela en Word' })
    verificar(!fuera.versionDe && registro.some((l) => l.includes('conciliada=sin_documento_activo')),
      '9i. Un número fuera de la lista no es referente de una modificación')
    copias[R1] = 'Texto distinto en la copia.'
    clasificacion = { intencion_principal: 'editar_documento_activo', respuesta_previa: 1, formato_documento_activo: 'word', formatos_documento: ['word'], alcance_edicion: { cambios: [{ operacion: 'agregar', objetivo: ['documento'] }] } }
    const alterada = await enviar({ mensaje: MENSAJE_1854 })
    verificar(alterada.caso3 === 0 && subidas.length === 0 && !alterada.versionDe && /No encuentro el contenido/.test(alterada.texto),
      '9j. Si la copia no coincide con el texto canónico, no se modifica nada (falla cerrada)')
    despuesDeConvertir()
    textoCaso3 = '¿Qué tipo de propósito prefieres, general o por campo formativo?'
    const pregunta = await enviar({ mensaje: MENSAJE_1854 })
    verificar(pregunta.archivos.length === 0 && subidas.length === 0 && !pregunta.versionDe,
      '9k. Integridad: si el modelo pregunta en vez de redactar, no se genera archivo ni versión')
    conversacionDeEnero()
    const anterior = await enviar({ mensaje: MENSAJE_1854, conversacionId: undefined, historial: [{ role: 'assistant', content: ORGANIZACION }] })
    verificar(anterior.nivel0 === 0 && consultasRespuestas === 0 && /No encuentro el contenido/.test(anterior.texto),
      '9l. Sin conversación remota (cliente anterior) se conserva el camino de siempre')
    despuesDeConvertir()
    textoStream = CON_PROPOSITOS
    clasificacion = { intencion_principal: 'editar_documento_activo', respuesta_previa: 1, alcance_edicion: { cambios: [{ operacion: 'agregar', objetivo: ['documento'] }] } }
    const sinFormato = await enviar({ mensaje: 'Agrega un propósito pedagógico a cada bloque' })
    textoStream = 'Claro, te cuento.'
    verificar(sinFormato.versionDe === R1 && sinFormato.stream === 1 && sinFormato.caso3 === 0 && subidas.length === 0 && /indagar en equipo/.test(sinFormato.texto),
      '9m. Sin formato, la modificación de la respuesta anterior también es su versión nueva (texto en el chat, una sola redacción, sin archivos)')
  }

  // 10. Regresión: modificación del documento activo con formato.
  {
    conversacionDeEnero()
    textoCaso3 = DOC.replace('2. Escribe una fracción equivalente a 2/3.', '2. Escribe una fracción equivalente a 3/5.')
    clasificacion = { intencion_principal: 'editar_documento_activo', relacion_documento_activo: 'modifica', formato_documento_activo: 'word', formatos_documento: ['word'], alcance_edicion: { cambios: [{ operacion: 'sustituir', objetivo: ['documento'] }] } }
    const r = await enviar({ mensaje: 'Cambia la segunda pregunta y dámelo en Word', documentoReferente: { id: 'msg-7', texto: DOC }, historial: [{ role: 'assistant', content: DOC }] })
    verificar(r.versionDe === 'msg-7' && r.archivos.map((a) => a.tipo).join() === 'word' && r.caso3 === 1 && consultasRespuestas === 0 && !r.sistemaNivel0.includes(BLOQUE),
      '10. Con documento activo, la modificación con formato sigue siendo versión del documento activo (sin respuestas anteriores)')
  }

  // 11. Modificar o entregar contenido EXISTENTE sin referente resuelto: aclaración, nunca un contenido nuevo.
  {
    conversacionDeEnero()
    textoCaso3 = 'ORGANIZACIÓN NUEVA\n\nBloque único: todo el mes.\n- Actividades varias.'
    clasificacion = { intencion_principal: 'editar_documento_activo', relacion_documento_activo: 'modifica', formato_documento_activo: 'word', formatos_documento: ['word', 'pdf'], alcance_edicion: { cambios: [{ operacion: 'agregar', objetivo: ['documento'] }] } }
    const modifica = await enviar({ mensaje: 'Agrégale propósitos y dámelo en Word y PDF' })
    verificar(modifica.caso3 === 0 && modifica.stream === 0 && subidas.length === 0 && !modifica.versionDe && /cuál de mis respuestas anteriores quieres modificar/.test(modifica.texto) && registro.some((l) => l.includes('modifica sin referente resuelto')),
      '11a. Nivel0 decide MODIFICAR pero no elige respuesta: se pide aclarar; no se redacta ni se crea un documento nuevo con sus formatos')
    clasificacion = { intencion_principal: 'entregar_documento_activo', relacion_documento_activo: 'entrega', formato_documento_activo: 'pdf', formatos_documento: ['pdf'] }
    const entrega = await enviar({ mensaje: 'Pásalo a PDF' })
    verificar(entrega.caso3 === 0 && entrega.stream === 0 && subidas.length === 0 && /cuál de mis respuestas anteriores quieres como archivo/.test(entrega.texto),
      '11b. Nivel0 decide ENTREGAR sin referente resuelto: la misma aclaración, sin archivo')
    turnos = []
    copias = {}
    clasificacion = { intencion_principal: 'editar_documento_activo', formato_documento_activo: 'word', formatos_documento: ['word'] }
    const sin = await enviar({ mensaje: 'Corrígelo y dámelo en Word', historial: [] })
    verificar(sin.caso3 === 0 && sin.stream === 0 && subidas.length === 0 && /No encuentro el contenido/.test(sin.texto),
      '11c. Sin ninguna respuesta que modificar: el aviso de siempre, sin redactar ni crear')
    conversacionDeEnero()
    textoCaso3 = 'EXAMEN DE FRACCIONES\n\nGrado: 3°\n\n1. ¿Qué fracción es mayor, 1/2 o 1/4?'
    clasificacion = { intencion_principal: 'conversacion_general', solicita_documento: true, formatos_documento: ['word'] }
    const crear = await enviar({ mensaje: 'Hazme un examen de fracciones en Word' })
    verificar(crear.caso3 === 1 && crear.archivos.map((a) => a.tipo).join() === 'word' && !registro.some((l) => l.includes('sin referente resuelto')),
      '11d. Si la intención es CREAR, se genera normalmente (con respuestas anteriores presentes)')
  }

  // 12. Un borrador de planeación elegido como respuesta previa sigue su ajuste canónico, nunca la edición genérica.
  {
    const BORRADOR = 'Planeación: Fracciones en la cocina\nGrado: 4°\n\nSesión 1: repartos equitativos.\nSesión 2: fracciones equivalentes.\n\n📎 RESUMEN PARA GUARDAR\nNombre: Fracciones en la cocina\nDuración: 2 sesiones'
    const B1 = 'turno-7a8b9c0d-1e2f-4a3b-8c4d-5e6f7a8b9c0d'
    conversacionDeEnero()
    turnos = [{ id: B1, texto: BORRADOR }, { id: R1, texto: ORGANIZACION }]
    copias = { [B1]: BORRADOR, [R1]: ORGANIZACION }
    textoStream = 'Claro, te cuento.'
    clasificacion = { intencion_principal: 'editar_documento_activo', relacion_documento_activo: 'modifica', respuesta_previa: 1, alcance_edicion: { cambios: [{ operacion: 'agregar', objetivo: ['documento'] }] } }
    const r = await enviar({ mensaje: 'Agrégale una sesión de cierre a esa planeación' })
    verificar(registro.some((l) => l.includes('respuesta anterior 1 de 2 como referente de la modificación')) && registro.some((l) => l.includes('borrador de planeación: la modificación se atiende como ajuste del borrador')) && !registro.some((l) => l.includes('edición decidida por Nivel0')) && r.caso3 === 0,
      '12. Borrador de planeación como respuesta previa: se atiende como ajuste del borrador (flujo canónico de planeación), nunca como edición documental genérica')
  }

  // 13. Continuidad en las condiciones reales de E2E: grupo activo con planeaciones guardadas (se recorre el
  //     linaje), respuesta de texto como raíz, primera modificación en Word y PDF, versión persistida como la
  //     guarda el servidor, adoptada por el cliente como documento activo, y segunda modificación sobre ella.
  const { extraerContenidoDocumento } = await import('../lib/asistente/textoFinalChat')
  const E1 = 'turno-ccd6bcc2-adb0-4947-b7d3-8b479f22fa3b'
  const V1 = 'turno-93ca0fda-2605-45d3-9200-e4ad19ef9d5c'
  const V2 = 'turno-d8b78841-069c-4738-b4b1-454a18447d4e'
  const AVISO_ENTREGA = 'Ya tienes tu documento en Word y PDF.'
  const MENSAJE_PRUEBA5 = 'Agrega un propósito pedagógico a cada uno de los tres bloques de trabajo, conserva las actividades y fechas originales, y entrégame esta nueva versión en Word y PDF sin modificar los archivos anteriores.'
  const MENSAJE_PRUEBA6 = 'Agrega una lista de materiales necesarios para cada bloque de trabajo, conserva los propósitos pedagógicos, las actividades y las fechas de la última versión, y entrégame el resultado en Word y PDF.'
  const CON_PROPOSITOS = ORGANIZACION
    .replace('Del lunes 11 al viernes 15 (5 días)', 'Del lunes 11 al viernes 15 (5 días)\nPropósito: reconocer lo que cada alumno sabe para planear el mes.')
    .replace('Del lunes 18 al viernes 22 (5 días)', 'Del lunes 18 al viernes 22 (5 días)\nPropósito: indagar en equipo y comunicar hallazgos con evidencias.')
    .replace('Del lunes 25 al jueves 28 (4 días)', 'Del lunes 25 al jueves 28 (4 días)\nPropósito: aplicar lo aprendido y valorar el propio avance.')
  const CON_MATERIALES = CON_PROPOSITOS
    .replace('- Identificar conocimientos previos y necesidades de apoyo.', '- Identificar conocimientos previos y necesidades de apoyo.\nMateriales: cuaderno, tarjetas de acuerdos.')
    .replace('- Investigar en equipos y registrar hallazgos.', '- Investigar en equipos y registrar hallazgos.\nMateriales: lupas, bitácora de equipo.')
    .replace('- Presentar los resultados en la feria escolar.', '- Presentar los resultados en la feria escolar.\nMateriales: cartulinas, marcadores.')
  // Lo que completar_turno_chat guarda al cerrar una edición: la raíz es la del referente o el propio referente.
  const persistirVersion = (id: string, texto: string, versionDe: string) => {
    const contenidoDocumento = extraerContenidoDocumento(texto).contenidoOriginal!
    const raiz = (contenidos[versionDe]?.documentoRaizId as string | undefined) ?? versionDe
    const visible = 'Listo, actualicé tu documento y te dejé el Word y el PDF.'
    turnos = [{ id, texto: visible, crudo: `${visible}\n${marcaArchivo('word')}\n${marcaArchivo('pdf')}\n[[DOCUMENTO_CONTENIDO:${b64(contenidoDocumento)}]]\n\n[[VERSION_DE:${versionDe}]]` }, ...turnos]
    copias[id] = visible
    contenidos[id] = { contenidoDocumento, versionDe, documentoRaizId: raiz, archivos: [{ tipo: 'word' }, { tipo: 'pdf' }] }
    return contenidoDocumento
  }
  const escenarioE2E = () => {
    conversacionDeEnero()
    conGrupo = true
    versionesGuardadas = 10
    turnos = [{ id: E1, texto: AVISO_ENTREGA, crudo: `${AVISO_ENTREGA}\n${marcaArchivo('word')}\n${marcaArchivo('pdf')}\n[[DERIVADO_DE:${R1}]]` }, { id: R1, texto: ORGANIZACION }, { id: R2, texto: CALENDARIO }]
    copias = { [E1]: AVISO_ENTREGA, [R1]: ORGANIZACION, [R2]: CALENDARIO }
    contenidos = { [E1]: { documentoOrigenId: R1, archivos: [{ tipo: 'word' }, { tipo: 'pdf' }] } }
  }
  const caso3Prompt = () => JSON.stringify(llamadas.find((l) => l.tipo === 'caso3')?.cuerpo.messages ?? [])
  const alcance = { cambios: [{ operacion: 'agregar', objetivo: ['documento'] }] }
  {
    escenarioE2E()
    textoCaso3 = CON_PROPOSITOS
    clasificacion = { intencion_principal: 'editar_documento_activo', relacion_documento_activo: 'modifica', respuesta_previa: 1, formato_documento_activo: 'word', formatos_documento: ['word', 'pdf'], alcance_edicion: alcance }
    const p5 = await enviar({ mensaje: MENSAJE_PRUEBA5, historial: [{ role: 'assistant', content: ORGANIZACION }, { role: 'user', content: MENSAJE_ENERO }, { role: 'assistant', content: AVISO_ENTREGA }] })
    verificar(p5.versionDe === R1 && p5.archivos.map((a) => a.tipo).join() === 'word,pdf' && p5.caso3 === 1 && escrituras.every((e) => !e.includes('mensajes_chat') && !e.includes('turnos_chat')),
      '13a. Prueba 5 con grupo y planeaciones guardadas: versión nueva de la respuesta de texto, en Word y PDF, sin tocar el original')
    const v1 = persistirVersion(V1, p5.texto, R1)
    textoCaso3 = CON_MATERIALES
    clasificacion = { intencion_principal: 'editar_documento_activo', relacion_documento_activo: 'modifica', formato_documento_activo: 'word', formatos_documento: ['word', 'pdf'], alcance_edicion: alcance }
    conteosVersiones = 0
    // El cliente adoptó la versión 1 como documento activo (su id y su contenido guardado).
    const p6 = await enviar({ mensaje: MENSAJE_PRUEBA6, documentoReferente: { id: V1, texto: v1 }, historial: [{ role: 'user', content: MENSAJE_PRUEBA5 }, { role: 'assistant', content: 'Listo, actualicé tu documento y te dejé el Word y el PDF.' }] })
    verificar(conteosVersiones > 0 && !registro.some((l) => l.includes('IDENTIDAD_PLANEACION] estado=invalida')) && !/No pude verificar el historial/.test(p6.texto),
      '13b. Prueba 6: se recorre el linaje (grupo con planeaciones) y la respuesta de texto se reconoce como su raíz verificada: el historial se valida, no se rechaza')
    verificar(p6.versionDe === V1 && p6.archivos.map((a) => a.tipo).join() === 'word,pdf' && p6.caso3 === 1 && subidas.length === 2 && caso3Prompt().includes('indagar en equipo') && consultasRespuestas === 0,
      '13c. La segunda modificación usa la identidad y el contenido del documento activo (versión 1): VERSION_DE de ella, una redacción, Word y PDF')
    const [word, pdf] = await Promise.all(subidas.map(textoDe))
    verificar(conservaEnOrden(word, CON_MATERIALES) && conservaEnOrden(pdf, CON_MATERIALES),
      '13d. Word y PDF de la versión 2: propósitos, actividades y fechas conservados, con los materiales agregados')
    const raizV2 = (contenidos[V1]?.documentoRaizId as string | undefined) ?? V1
    verificar(raizV2 === R1 && copias[R1] === ORGANIZACION && escrituras.every((e) => !e.includes('mensajes_chat') && !e.includes('turnos_chat')),
      '13e. Raíz consistente (la respuesta original, para la versión 1 y la 2) y originales intactos')
  }

  // 14. El linaje sigue fallando cerrado.
  {
    const FALLA = /No pude verificar el historial de este documento/
    const segunda = async () => {
      textoCaso3 = CON_MATERIALES
      clasificacion = { intencion_principal: 'editar_documento_activo', relacion_documento_activo: 'modifica', formato_documento_activo: 'word', formatos_documento: ['word', 'pdf'], alcance_edicion: alcance }
      return enviar({ mensaje: MENSAJE_PRUEBA6, documentoReferente: { id: V1, texto: CON_PROPOSITOS }, historial: [] })
    }
    const conV1 = (ajuste: (c: Record<string, unknown>) => void) => {
      escenarioE2E()
      const visible = 'Listo, actualicé tu documento y te dejé el Word y el PDF.'
      turnos = [{ id: V1, texto: visible, crudo: `${visible}\n[[DOCUMENTO_CONTENIDO:${b64(CON_PROPOSITOS)}]]\n\n[[VERSION_DE:${R1}]]` }, ...turnos]
      copias[V1] = visible
      contenidos[V1] = { contenidoDocumento: CON_PROPOSITOS, versionDe: R1, documentoRaizId: R1 }
      ajuste(contenidos[V1])
    }
    conV1((c) => { c.documentoRaizId = 'turno-00000000-0000-4000-8000-00000000abcd' })
    const ajena = await segunda()
    verificar(FALLA.test(ajena.texto) && ajena.caso3 === 0 && subidas.length === 0 && registro.some((l) => l.includes('motivo=linaje:raiz')),
      '14a. Raíz ajena a la cadena: falla cerrada (linaje:raiz), sin redactar ni generar archivos')
    conV1((c) => { c.versionDe = V2 })
    copias[V2] = 'Listo, actualicé tu documento.'
    contenidos[V2] = { versionDe: R1, documentoRaizId: R1 }
    turnos = [{ id: V2, texto: 'Listo, actualicé tu documento.', crudo: `Listo, actualicé tu documento.\n\n[[VERSION_DE:${R1}]]` }, ...turnos]
    const intermedio = await segunda()
    verificar(FALLA.test(intermedio.texto) && intermedio.caso3 === 0 && registro.some((l) => l.includes('motivo=linaje:eslabon')),
      '14b. Eslabón intermedio sin documento (una versión con vínculo, nunca raíz textual): falla cerrada')
    conV1(() => {})
    turnos = turnos.map((t) => (t.id === R1 ? { ...t, texto: 'Otro texto en el turno del servidor.' } : t))
    const inconsistente = await segunda()
    verificar(FALLA.test(inconsistente.texto) && inconsistente.caso3 === 0 && registro.some((l) => l.includes('motivo=linaje:eslabon')),
      '14c. Raíz textual cuya copia no coincide con su turno del servidor: no se reconoce como raíz (falla cerrada)')
    conV1(() => {})
    turnos = turnos.filter((t) => t.id !== R1)
    const sinTurno = await segunda()
    verificar(FALLA.test(sinTurno.texto) && sinTurno.caso3 === 0,
      '14d. Raíz textual sin turno verificable en el servidor: falla cerrada')
    conV1(() => {})
    contenidos[R1] = { archivos: [{ tipo: 'word' }] }
    const conArchivos = await segunda()
    verificar(FALLA.test(conArchivos.texto) && conArchivos.caso3 === 0,
      '14e. Un mensaje con archivos no es raíz textual aunque no tenga vínculos: falla cerrada')
    conGrupo = false
    versionesGuardadas = 0
  }

  console.info(`\n${total - fallos}/${total} verificaciones correctas`)
  process.exit(fallos ? 1 : 0)
})()
