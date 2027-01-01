// Entrega y conversión del documento activo con Nivel0 como autoridad — sin
// red ni IA real (POST real de /api/chat con fetch simulado: Supabase,
// Storage y Anthropic). Con referente, ningún detector de palabras decide un
// archivo: Nivel0 decide entregar/convertir (archivo derivado del contenido
// canónico, sin Sonnet ni versión nueva), editar y entregar (una sola
// generación; el archivo sale de la versión nueva) o conversar.
//   npx tsx scripts/verificar-entrega-referente.ts

export {}

process.env.NEXT_PUBLIC_SUPABASE_URL = 'https://prueba.supabase.co'
process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY = 'anon-prueba'
process.env.SUPABASE_SERVICE_ROLE_KEY = 'servicio-prueba'
process.env.ANTHROPIC_API_KEY = 'prueba-sin-red'
process.env.OPENAI_API_KEY = 'prueba-sin-red'

import { rutaArchivoVigente } from './apoyo-contrato-vigente'

let fallos = 0
let total = 0
function verificar(ok: boolean, nombre: string) {
  total++
  if (!ok) fallos++
  console.info(`${ok ? '✓' : '✗'} ${nombre}`)
}
let registro: string[] = []
let disparador: { prefijo: string; accion: () => void } | null = null
const anotar = (a: unknown[]) => {
  const linea = a.map(String).join(' ')
  registro.push(linea)
  if (disparador && linea.includes(disparador.prefijo)) { const d = disparador; disparador = null; d.accion() }
}
console.log = (...a: unknown[]) => anotar(a)
console.error = (...a: unknown[]) => anotar(a)
console.warn = (...a: unknown[]) => anotar(a)

const USUARIO = '00000000-0000-4000-8000-00000000000a'
const CONV = '00000000-0000-4000-8000-0000000000c1'
const ARCH_NUEVO = '00000000-0000-4000-8000-0000000000f1'
const ARCH_EXISTENTE = '00000000-0000-4000-8000-0000000000f2'
const DOC = '📝 ACTIVIDAD: FRACCIONES\n\nGrado: 3°\n\n1. Ordena de menor a mayor: 3/4, 1/8, 1/2.\n2. Escribe una fracción equivalente a 2/3.\n\n💬 CIERRE\nComparte tu respuesta con un compañero.'
const FRASE_2213 = '¿Qué otra estrategia me recomiendas para reforzar las fracciones? Solo quiero conocer tu propuesta, no modifiques el documento todavía.'
const json = (c: unknown, s = 200) => new Response(JSON.stringify(c), { status: s, headers: { 'content-type': 'application/json' } })
const sse = (e: { type: string }) => `event: ${e.type}\ndata: ${JSON.stringify(e)}\n\n`

type Llamada = { tipo: 'nivel0' | 'caso3' | 'stream'; cuerpo: { messages: { content: unknown }[] } }
let clasificacion: Record<string, unknown> = { intencion_principal: 'conversacion_general' }
let textoCaso3 = DOC
let llamadas: Llamada[] = []
let subidas = 0
// Regla 32 (fallo parcial): la subida número N falla (0 = ninguna).
let fallarSubida = 0
// Evidencia canónica de archivos ya generados (consultas de archivosDerivadosCanonicos).
type Fila = { id: string; creado_en: string; contenido: Record<string, unknown> }
let contenidoPropio: Record<string, unknown> = {}
let derivados: Fila[] = []
let turnos: { mensaje_asistente_id: string }[] = []
let filasDeTurnos: Fila[] = []
let propietarioArchivo = USUARIO
const tarjeta = (tipo: string, archivoId: string) => ({ archivo: { tipo, nombre: `ACTIVIDAD.${tipo === 'word' ? 'docx' : tipo}`, url: 'https://x', archivoId } })

globalThis.fetch = (async (entrada: RequestInfo | URL, init?: RequestInit) => {
  const url = typeof entrada === 'string' ? entrada : entrada instanceof URL ? entrada.href : entrada.url
  const metodo = init?.method ?? 'GET'
  const objeto = new Headers(init?.headers).get('accept')?.includes('vnd.pgrst.object') ?? false
  if (url.includes('/auth/v1/user')) return json({ id: USUARIO, aud: 'authenticated', role: 'authenticated', email: 'a@prueba.mx', app_metadata: {}, user_metadata: {}, created_at: '2026-01-01T00:00:00Z' })
  if (url.includes('api.anthropic.com')) {
    const cuerpo = JSON.parse(String(init?.body)) as Llamada['cuerpo'] & { stream?: boolean; max_tokens?: number }
    const tipo: Llamada['tipo'] = cuerpo.stream ? 'stream' : cuerpo.max_tokens === 1500 ? 'nivel0' : 'caso3'
    llamadas.push({ tipo, cuerpo })
    if (tipo === 'nivel0') return json({ id: 'm', type: 'message', role: 'assistant', model: 'x', content: [{ type: 'text', text: JSON.stringify({ nivel_ejecucion: 4, requiere_ia: true, requiere_contexto_memoria: true, ...clasificacion, ...(clasificacion.intencion_principal === 'editar_documento_activo' && !('alcance_edicion' in clasificacion) ? { alcance_edicion: { cambios: [{ operacion: 'reformular', objetivo: ['documento'] }] } } : {}) }) }], stop_reason: 'end_turn', usage: { input_tokens: 1, output_tokens: 1 } })
    if (tipo === 'caso3') return json({ id: 'm', type: 'message', role: 'assistant', model: 'x', content: [{ type: 'text', text: textoCaso3 }], stop_reason: 'end_turn', usage: { input_tokens: 1, output_tokens: 1 } })
    const eventos = [
      { type: 'message_start', message: { id: 'm', type: 'message', role: 'assistant', model: 'x', content: [], stop_reason: null, stop_sequence: null, usage: { input_tokens: 1, output_tokens: 1 } } },
      { type: 'content_block_start', index: 0, content_block: { type: 'text', text: '' } },
      { type: 'content_block_delta', index: 0, delta: { type: 'text_delta', text: 'Te propongo una ruleta de fracciones.' } },
      { type: 'content_block_stop', index: 0 },
      { type: 'message_delta', delta: { stop_reason: 'end_turn', stop_sequence: null }, usage: { output_tokens: 3 } },
      { type: 'message_stop' },
    ]
    return new Response(eventos.map(sse).join(''), { headers: { 'content-type': 'text/event-stream' } })
  }
  if (url.includes('api.openai.com')) return json({ error: { message: 'sin red' } }, 400)
  if (url.includes('/rest/v1/conversaciones_chat')) { const f = { id: CONV, grupo_contexto_version: 0, grupo_id: null, eliminada_en: null }; return json(objeto ? f : [f]) }
  if (url.includes('/rest/v1/turnos_chat')) return json(turnos)
  if (url.includes('/rest/v1/mensajes_chat')) {
    const q = decodeURIComponent(url)
    if (q.includes('documentoOrigenId')) return json(derivados)
    if (q.includes('id=in.')) return json(filasDeTurnos)
    const f = { id: `${CONV}:msg-7`, creado_en: '2026-12-11T00:00:00Z', rol: 'asistente', texto: DOC, contenido: contenidoPropio }
    return json(objeto ? f : [f])
  }
  if (url.includes('/rest/v1/archivos_generados')) {
    if (metodo === 'GET') { const f = { docente_id: propietarioArchivo, bucket: 'documentos-generados-ia', ruta: rutaArchivoVigente(propietarioArchivo, 'actividad.docx'), nombre: 'ACTIVIDAD.docx', estado: 'activo' }; return json(objeto ? f : [f]) }
    return json([{ id: ARCH_NUEVO }])
  }
  if (url.includes('/storage/v1/object/documentos-generados-ia/') && metodo === 'POST') { subidas++; if (fallarSubida && subidas >= fallarSubida) return json({ error: 'falla simulada', message: 'falla simulada', statusCode: '500' }, 500); return json({ Key: 'k', Id: 'k' }) }
  if (url.includes('/storage/v1/object/sign/')) return metodo === 'HEAD' ? new Response(null, { status: 200 }) : json({ signedURL: '/object/sign/k?token=t' })
  if (url.includes('/storage/v1/')) return json({ id: 'documentos-generados-ia', name: 'documentos-generados-ia' })
  if (url.includes('prueba.supabase.co')) return json(objeto ? null : [])
  return json({}, 404)
}) as typeof fetch

;(async () => {
  const chat = await import('../app/api/chat/route')
  const { extraerArchivos, extraerContenidoDocumento, extraerDerivadoDe, extraerVersionDe } = await import('../lib/asistente/textoFinalChat')
  const enviar = async (cuerpo: Record<string, unknown>, señal?: AbortSignal) => {
    llamadas = []
    registro = []
    subidas = 0
    const r = await chat.POST(new Request('http://localhost/api/chat', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ historial: [{ role: 'assistant', content: DOC }], accessToken: 'valido', userId: USUARIO, channel: 'voice', conversacionId: CONV, ...cuerpo }), ...(señal ? { signal: señal } : {}) }) as never)
    const texto = r.status === 499 ? '' : await r.text()
    const { derivadoDe } = extraerDerivadoDe(texto)
    const { versionDe } = extraerVersionDe(texto)
    const { archivo, archivos } = extraerArchivos(extraerDerivadoDe(extraerVersionDe(texto).texto).texto)
    const contenido = extraerContenidoDocumento(extraerDerivadoDe(extraerVersionDe(texto).texto).texto).contenidoOriginal
    const n = (t: Llamada['tipo']) => llamadas.filter((l) => l.tipo === t).length
    return { status: r.status, texto, derivadoDe, versionDe, archivo, archivos: archivos ?? (archivo ? [archivo] : []), contenido, nivel0: n('nivel0'), caso3: n('caso3'), stream: n('stream'), pipelineAntes: registro.some((l) => l.includes('[PIPELINE') && l.includes('fuenteContenido=')) }
  }
  const ref = (extra: Record<string, unknown> = {}) => ({ documentoReferente: { id: 'msg-7', texto: DOC, ...extra } })

  // 1. Menciones incidentales, negativas y capacidades: nada se intercepta.
  for (const [nombre, frase] of [['solicitud exacta de las 22:13', FRASE_2213], ['consulta de capacidades', '¿Puedes generar documentos en PDF?'], ['negativa explícita', 'No lo conviertas a Word todavía']] as const) {
    clasificacion = { intencion_principal: 'conversacion_general' }
    const r = await enviar({ mensaje: frase, ...ref() })
    const enviado = JSON.stringify(llamadas.find((l) => l.tipo === 'stream')?.cuerpo.messages.at(-1)?.content ?? '')
    verificar(r.status === 200 && !r.pipelineAntes && subidas === 0 && !r.archivo && !r.derivadoDe && r.nivel0 === 1 && r.stream === 1 && enviado.includes(frase.slice(0, 30)),
      `1. ${nombre}: llega a Nivel0 (ningún detector decide un archivo antes), sin archivo ni Word generado; responde la conversación`)
  }

  // 2. Conversión directa autorizada: archivo derivado del contenido canónico.
  {
    clasificacion = { intencion_principal: 'entregar_documento_activo', formato_documento_activo: 'word' }
    const r = await enviar({ mensaje: 'Pásalo a Word', ...ref() })
    verificar(r.status === 200 && r.archivo?.tipo === 'word' && r.derivadoDe === 'msg-7' && !r.versionDe && !r.contenido && subidas === 1,
      `2a. «Pásalo a Word» (Nivel0: entregar, word): archivo generado del referente, marcado como derivado de msg-7, sin versión nueva (${r.archivo?.nombre})`)
    verificar(r.nivel0 === 1 && r.caso3 === 0 && r.stream === 0 && registro.some((l) => l.includes('[REFERENTE] entrega decidida por Nivel0 · formato=word · referente=valido · reutilizado=false')),
      '2b. Una sola clasificación y ninguna llamada a Sonnet: el documento no se reescribe')
  }

  const sinEvidencia = () => { contenidoPropio = {}; derivados = []; turnos = []; filasDeTurnos = []; propietarioArchivo = USUARIO }
  const OTRO = '00000000-0000-4000-8000-0000000000f9'

  // 3. Entrega contextual (sin formato nombrado): el formato habitual sale de la evidencia canónica.
  {
    sinEvidencia()
    derivados = [{ id: `${CONV}:msg-8`, creado_en: '2026-12-11T01:00:00Z', contenido: { documentoOrigenId: 'msg-7', ...tarjeta('pdf', ARCH_EXISTENTE) } }]
    clasificacion = { intencion_principal: 'entregar_documento_activo' }
    const r = await enviar({ mensaje: 'Mándame el archivo', ...ref() })
    verificar(r.archivo?.tipo === 'pdf' && r.archivo.archivoId === ARCH_EXISTENTE && subidas === 0 && r.derivadoDe === 'msg-7' && r.stream === 0 && r.caso3 === 0,
      `3a. «Mándame el archivo»: formato habitual (pdf) tomado de la evidencia canónica, y se reutiliza ese mismo archivo (${r.archivo?.nombre})`)
    sinEvidencia()
    const sinPrevio = await enviar({ mensaje: 'Mándame el archivo', ...ref({ formatoPrevio: 'pdf' }) })
    verificar(sinPrevio.archivo?.tipo === 'word' && subidas === 1, '3b. Sin evidencia canónica: Word, aunque el cliente diga otro formato previo (no es evidencia)')
  }

  // 4. Reutilización solo con evidencia canónica: documento, versión, formato y propietario.
  {
    clasificacion = { intencion_principal: 'entregar_documento_activo', formato_documento_activo: 'word' }
    sinEvidencia()
    derivados = [{ id: `${CONV}:msg-8`, creado_en: '2026-12-11T01:00:00Z', contenido: { documentoOrigenId: 'msg-7', ...tarjeta('word', ARCH_EXISTENTE) } }]
    const a = await enviar({ mensaje: 'Pásalo a Word', ...ref() })
    verificar(a.archivo?.archivoId === ARCH_EXISTENTE && subidas === 0 && a.derivadoDe === 'msg-7' && registro.some((l) => l.includes('reutilizado=true')),
      '4a. Tarjeta persistida con documentoOrigenId = esta versión y mismo formato: se reutiliza (re-firmado), sin regenerar ni subir')
    sinEvidencia()
    turnos = [{ mensaje_asistente_id: `${CONV}:turno-1` }]
    filasDeTurnos = [{ id: `${CONV}:turno-1`, creado_en: '2026-12-11T02:00:00Z', contenido: tarjeta('word', ARCH_EXISTENTE) }]
    const b = await enviar({ mensaje: 'Pásalo a Word', ...ref() })
    verificar(b.archivo?.archivoId === ARCH_EXISTENTE && subidas === 0, '4b. Turno duradero sin documentoOrigenId (el cliente no alcanzó a completarlo): su texto_crudo con [[DERIVADO_DE]] es la evidencia y el archivo se reutiliza')
    sinEvidencia()
    contenidoPropio = tarjeta('word', ARCH_EXISTENTE)
    const c = await enviar({ mensaje: 'Pásalo a Word', ...ref() })
    verificar(c.archivo?.archivoId === ARCH_EXISTENTE && subidas === 0, '4c. La tarjeta del propio mensaje de la versión (nacida con ella) también es evidencia')
    sinEvidencia()
    const d = await enviar({ mensaje: 'Pásalo a Word', ...ref({ archivos: { word: OTRO } }) })
    verificar(d.archivo?.archivoId !== OTRO && d.archivo?.archivoId !== ARCH_EXISTENTE && subidas === 1 && registro.some((l) => l.includes('reutilizado=false')), '4d. Un id enviado por el cliente sin evidencia canónica nunca se reutiliza: se genera de nuevo')
    sinEvidencia()
    derivados = [{ id: `${CONV}:msg-8`, creado_en: '2026-12-11T01:00:00Z', contenido: { documentoOrigenId: 'msg-7', ...tarjeta('pdf', ARCH_EXISTENTE) } }]
    const e = await enviar({ mensaje: 'Pásalo a Word', ...ref() })
    verificar(e.archivo?.tipo === 'word' && e.archivo.archivoId !== ARCH_EXISTENTE && subidas === 1, '4e. Evidencia de otro formato (pdf): no se reutiliza para Word')
    sinEvidencia()
    derivados = [{ id: `${CONV}:msg-8`, creado_en: '2026-12-11T01:00:00Z', contenido: { documentoOrigenId: 'msg-7', ...tarjeta('word', ARCH_EXISTENTE) } }]
    propietarioArchivo = '00000000-0000-4000-8000-00000000000b'
    const f = await enviar({ mensaje: 'Pásalo a Word', ...ref() })
    verificar(f.archivo?.archivoId !== ARCH_EXISTENTE && subidas === 1, '4f. Archivo de otro docente (propiedad no verificada): no se reutiliza')
    sinEvidencia()
  }

  // 5. Edición más conversión: una sola generación; el archivo sale de la versión nueva.
  {
    const NUEVO = `${DOC}\n\nCONCLUSIÓN: las fracciones equivalentes representan la misma cantidad.`
    clasificacion = { intencion_principal: 'editar_documento_activo', formato_documento_activo: 'pdf' }
    textoCaso3 = NUEVO
    const r = await enviar({ mensaje: 'Agrégale una conclusión y guárdalo en PDF', ...ref() })
    const prompt = JSON.stringify(llamadas.find((l) => l.tipo === 'caso3')?.cuerpo.messages.at(-1)?.content ?? '')
    verificar(r.caso3 === 1 && r.stream === 0 && prompt.includes('Devuelve el documento COMPLETO') && r.archivo?.tipo === 'pdf' && r.contenido === NUEVO && r.versionDe === 'msg-7' && !r.derivadoDe && subidas === 1,
      '5a. «Agrégale una conclusión y guárdalo en PDF»: una sola generación (con el prompt de edición), PDF de la versión NUEVA, marcada como versión de msg-7')
    textoCaso3 = DOC
    const igual = await enviar({ mensaje: 'Agrégale el cierre y guárdalo en PDF', ...ref() })
    verificar(igual.archivo?.tipo === 'pdf' && igual.derivadoDe === 'msg-7' && !igual.versionDe && !igual.contenido && registro.some((l) => l.includes('resultado de la edición: sin_cambios · formato=pdf')),
      '5b. Edición sin cambios más formato: sin versión redundante; el archivo es un derivado de la versión vigente')
  }

  // 5c–5g. Edición PARCIAL más archivo: solo la zona pedida; el archivo sale
  // del documento ensamblado (versión nueva); si falla, ni archivo ni versión.
  {
    const R2 = '2. Escribe una fracción equivalente a 3/5.'
    const esperado = DOC.replace('2. Escribe una fracción equivalente a 2/3.', R2)
    clasificacion = { intencion_principal: 'editar_documento_activo', formato_documento_activo: 'pdf', alcance_edicion: { cambios: [{ operacion: 'sustituir', objetivo: ['R2'] }] } }
    textoCaso3 = `@@ZONA:R2@@\n${R2}`
    const r = await enviar({ mensaje: 'Cambia la pregunta 2 y pásalo a PDF', ...ref() })
    const prompt = JSON.stringify(llamadas.find((l) => l.tipo === 'caso3')?.cuerpo.messages.at(-1)?.content ?? '')
    verificar(r.caso3 === 1 && r.stream === 0 && prompt.includes('@@ZONA:R2@@') && !prompt.includes('Devuelve el documento COMPLETO') && !prompt.includes('Ordena de menor a mayor: 3/4, 1/8, 1/2.')
      && r.archivo?.tipo === 'pdf' && r.contenido === esperado && r.versionDe === 'msg-7' && subidas === 1 && !r.texto.includes('@@ZONA'),
      '5c. «Cambia la pregunta 2 y pásalo a PDF»: UNA generación solo de esa zona; el PDF sale del documento ensamblado (versión nueva de msg-7); el fragmento nunca aparece')
    textoCaso3 = 'Claro, aquí está la pregunta nueva: 2. Escribe una fracción equivalente a 3/5.'
    const f = await enviar({ mensaje: 'Cambia la pregunta 2 y pásalo a PDF', ...ref() })
    verificar(!f.archivo && subidas === 0 && !f.versionDe && !f.contenido && f.texto.includes('No pude aplicar ese cambio sin arriesgar el resto del documento') && f.caso3 === 1 && registro.some((l) => l.includes('[EDICION] rechazado') && l.includes('motivo=zona_faltante')),
      '5d. Edición parcial fallida con formato: NI archivo NI versión (nunca un PDF del documento anterior como si estuviera actualizado); sin reintento')
    clasificacion = { intencion_principal: 'editar_documento_activo', formato_documento_activo: 'pdf', alcance_edicion: { cambios: [{ operacion: 'eliminar', objetivo: ['R1'] }] } }
    const d = await enviar({ mensaje: 'Quita la pregunta 1 y pásalo a PDF', ...ref() })
    verificar(d.caso3 === 0 && d.stream === 0 && d.archivo?.tipo === 'pdf' && d.contenido === DOC.replace('1. Ordena de menor a mayor: 3/4, 1/8, 1/2.\n2. Escribe', '1. Escribe') && d.versionDe === 'msg-7' && subidas === 1,
      '5e. Edición determinista con formato: sin llamada de generación; PDF del documento renumerado; versión nueva')
    clasificacion = { intencion_principal: 'editar_documento_activo', formato_documento_activo: 'pdf', alcance_edicion: { cambios: [{ operacion: 'eliminar', objetivo: ['R1'] }, { operacion: 'actualizar', objetivo: ['S1'] }] } }
    const dm = await enviar({ mensaje: 'Quita la pregunta 1, renumera las demás y pásalo a PDF', ...ref() })
    const registroDm = [...registro]
    clasificacion = { intencion_principal: 'editar_documento_activo', formato_documento_activo: 'pdf', alcance_edicion: { cambios: [{ operacion: 'eliminar', objetivo: ['R1'] }, { operacion: 'sustituir', objetivo: ['S1'] }] } }
    const da = await enviar({ mensaje: 'Quita la pregunta 1, cambia la actividad y pásalo a PDF', ...ref() })
    verificar(da.caso3 === 0 && !da.archivo && subidas === 0 && !da.versionDe && da.texto.includes('¿También quieres cambiar el contenido de')
      && dm.caso3 === 0 && dm.archivo?.tipo === 'pdf' && dm.contenido === d.contenido && dm.versionDe === 'msg-7' && registroDm.some((l) => l.includes('dependencias_mencionadas=S1(renumeracion)')),
      '5g. Eliminación con su renumeración mencionada («actualizar») y formato: edición determinista, PDF del documento actualizado; con «sustituir» y sin conservación explícita → aclaración, ningún archivo')
    clasificacion = { intencion_principal: 'editar_documento_activo', formato_documento_activo: 'pdf', alcance_edicion: { cambios: [{ operacion: 'sustituir', objetivo: ['R9'] }] } }
    const a = await enviar({ mensaje: 'Cambia la pregunta 9 y pásalo a PDF', ...ref() })
    clasificacion = { intencion_principal: 'editar_documento_activo', formato_documento_activo: 'pdf', alcance_edicion: null }
    const o = await enviar({ mensaje: 'Cámbialo y pásalo a PDF', ...ref() })
    verificar(a.caso3 === 0 && !a.archivo && subidas === 0 && !a.versionDe && a.texto.startsWith('No encontré la pregunta 9') && o.caso3 === 0 && !o.archivo && !o.versionDe && o.texto.startsWith('¿Quieres que cambie todo el documento o solo una parte?'),
      '5f. Objetivo inexistente o alcance omitido con formato: aclaración sin modelo; ningún archivo ni versión')
    // 5h–5j. El lector de respaldo no confunde el formato de entrega (decidido por
    // Nivel0) con un valor del contenido; un valor explícito legítimo se conserva.
    clasificacion = { intencion_principal: 'editar_documento_activo', formato_documento_activo: 'word', alcance_edicion: { cambios: [{ operacion: 'sustituir', objetivo: ['R2'] }] } }
    textoCaso3 = `@@ZONA:R2@@\n${R2}`
    const w = await enviar({ mensaje: 'Cambia la pregunta 2 y pásalo a Word', ...ref() })
    verificar(w.caso3 === 1 && w.archivo?.tipo === 'word' && w.contenido === esperado && w.versionDe === 'msg-7' && subidas === 1 && !registro.some((l) => l.includes('[EDICION] rechazado')),
      '5h. «Cambia la pregunta 2 y pásalo a Word»: el formato de entrega no se exige como valor; Word de la versión nueva, solo la pregunta 2 cambia')
    // Nivel0 copia el valor explícito literalmente (su contrato: valor_nuevo / valor_anterior).
    clasificacion = { intencion_principal: 'editar_documento_activo', formato_documento_activo: 'pdf', alcance_edicion: { cambios: [{ operacion: 'sustituir', objetivo: ['R2'], valor_anterior: '2/3', valor_nuevo: '3/5' }] } }
    textoCaso3 = `@@ZONA:R2@@\n${R2}`
    const legitimo = await enviar({ mensaje: 'Cambia 2/3 por 3/5 en la pregunta 2 y pásalo a PDF', ...ref() })
    verificar(legitimo.archivo?.tipo === 'pdf' && legitimo.contenido === esperado && legitimo.versionDe === 'msg-7' && registro.some((l) => /\[DOCENTE\] modificaciones solicitadas=[1-9]/.test(l)),
      '5i. Valor explícito legítimo con formato («2/3 por 3/5 … y pásalo a PDF»): la modificación del docente se conserva y se aplica exacta; el resto byte a byte')
    textoCaso3 = `@@ZONA:R2@@\n2. Escribe una fracción equivalente a 4/7.`
    const contradice = await enviar({ mensaje: 'Cambia 2/3 por 3/5 en la pregunta 2 y pásalo a PDF', ...ref() })
    verificar(contradice.contenido === esperado && !contradice.contenido.includes('4/7') && contradice.archivo?.tipo === 'pdf' && contradice.versionDe === 'msg-7',
      '5j. Aunque la generación escriba otro valor, prevalece el valor explícito del docente (3/5): la autoridad del docente se conserva con formato')
    textoCaso3 = DOC
  }

  // 6. Integridad del referente: uno que no coincide con su copia canónica nunca se entrega.
  {
    clasificacion = { intencion_principal: 'entregar_documento_activo', formato_documento_activo: 'word' }
    const r = await enviar({ mensaje: 'Pásalo a Word', documentoReferente: { id: 'msg-7', texto: `${DOC}\nAlterado.` } })
    verificar(!r.archivo && subidas === 0 && r.texto.startsWith('No encuentro el contenido de ese documento'), '6. Referente distinto de su copia canónica: no se genera ni entrega ningún archivo')
  }

  // 7. Acciones deterministas de interfaz (archivo y operación ya identificados): sin IA.
  {
    const r = await enviar({ mensaje: 'Pásalo a Word', finalizarArchivo: { tipo: 'word', documentoTexto: DOC }, ...ref() })
    verificar(r.pipelineAntes && r.nivel0 === 0 && r.stream === 0 && r.archivo?.tipo === 'word' && !r.derivadoDe,
      '7. Una entrega identificada por la interfaz (finalizarArchivo) conserva su ejecución determinista, sin Nivel0 ni Sonnet (el referente se ignora)')
  }

  // 8. Cancelación: una entrega cancelada antes de generar el archivo no escribe nada.
  {
    clasificacion = { intencion_principal: 'entregar_documento_activo', formato_documento_activo: 'word' }
    const ac = new AbortController()
    disparador = { prefijo: '[NIVEL0_USO]', accion: () => ac.abort() }
    const r = await enviar({ mensaje: 'Pásalo a Word', ...ref() }, ac.signal)
    verificar(r.status === 499 && subidas === 0 && registro.some((l) => l.includes('observada etapa=antes_de_archivo')), '8. Cancelada tras clasificar: no se genera, registra ni sube ningún archivo')
  }

  // 9. Regla 32 — varios formatos del MISMO resultado: un solo contenido y una
  //    sola versión; cada formato sale de ese texto, sin otra llamada al modelo.
  {
    const R2 = '2. Escribe una fracción equivalente a 3/5.'
    const esperado = DOC.replace('2. Escribe una fracción equivalente a 2/3.', R2)
    clasificacion = { intencion_principal: 'entregar_documento_activo', formato_documento_activo: 'word', formatos_documento: ['word', 'pdf'] }
    const r = await enviar({ mensaje: 'Entrégamelo en Word y PDF, sin modificarlo', ...ref() })
    verificar(r.archivos.map((a) => a.tipo).join() === 'word,pdf' && subidas === 2 && r.derivadoDe === 'msg-7' && !r.versionDe && !r.contenido && r.caso3 === 0 && r.stream === 0 && r.nivel0 === 1 && r.texto.includes('en Word y PDF'),
      `9a. «En Word y PDF, sin modificarlo»: dos archivos derivados del mismo contenido, sin versión nueva ni modelo (${r.archivos.map((a) => a.nombre).join(', ')})`)
    clasificacion = { intencion_principal: 'editar_documento_activo', formato_documento_activo: 'pdf', formatos_documento: ['pdf', 'word'], alcance_edicion: { cambios: [{ operacion: 'sustituir', objetivo: ['R2'] }] } }
    textoCaso3 = `@@ZONA:R2@@\n${R2}`
    const e = await enviar({ mensaje: 'Cambia la pregunta 2 y entrégamelo en PDF y Word', ...ref() })
    verificar(e.caso3 === 1 && e.archivos.map((a) => a.tipo).join() === 'pdf,word' && subidas === 2 && e.versionDe === 'msg-7' && e.contenido === esperado && /te dejé el PDF y el Word/i.test(e.texto),
      '9b. Modificar la pregunta 2 y entregar en PDF y Word: UNA generación y UNA versión nueva; ambos archivos de ese mismo texto')
    // Fallo parcial: el segundo formato no se sube; el primero se conserva y se informa.
    fallarSubida = 2
    const p = await enviar({ mensaje: 'Cambia la pregunta 2 y entrégamelo en PDF y Word', ...ref() })
    fallarSubida = 0
    verificar(p.caso3 === 1 && p.archivos.map((a) => a.tipo).join() === 'pdf' && p.versionDe === 'msg-7' && p.texto.includes('No pude preparar el Word'),
      '9c. Fallo parcial: el PDF ya listo se conserva (sin regenerar ni repetir la edición) y se dice que el Word no se pudo preparar')
    clasificacion = { intencion_principal: 'entregar_documento_activo', formato_documento_activo: 'word', formatos_documento: ['word', 'pdf'] }
    fallarSubida = 2
    const q = await enviar({ mensaje: 'Entrégamelo en Word y PDF', ...ref() })
    fallarSubida = 0
    verificar(q.archivos.map((a) => a.tipo).join() === 'word' && q.derivadoDe === 'msg-7' && q.texto.includes('No pude preparar el PDF'),
      '9d. Entrega con fallo parcial: el Word se entrega y el PDF faltante se informa, nunca en silencio')
    textoCaso3 = DOC
  }

  console.info(`\n${total - fallos}/${total} verificaciones correctas`)
  process.exit(fallos ? 1 : 0)
})()
