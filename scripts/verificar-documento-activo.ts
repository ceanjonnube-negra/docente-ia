// Documento activo: relación explícita con la solicitud, identidad documental
// e integridad del historial — sin red ni IA real (Nivel0 y la generación son
// simulados; la ruta /api/chat es la real).
//   - Nivel0 declara relacion_documento_activo (nuevo, modifica, entrega,
//     sin_relacion) y conciliarDocumentoActivo la hace cumplir en código.
//   - Una edición solo es versión si conserva la identidad del documento base;
//     un resultado de otro tema se entrega como documento nuevo, sin vínculo.
//   - La recuperación educativa depende de lo que el turno genera, no de la
//     etiqueta; una entrega o conversión sin cambios no recupera ni genera.
//   npx tsx scripts/verificar-documento-activo.ts

export {}

process.env.NEXT_PUBLIC_SUPABASE_URL = 'https://prueba.supabase.co'
process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY = 'anon-prueba'
process.env.SUPABASE_SERVICE_ROLE_KEY = 'servicio-prueba'
process.env.ANTHROPIC_API_KEY = 'prueba-sin-red'
process.env.OPENAI_API_KEY = 'prueba-sin-red'

import { readFileSync } from 'node:fs'

let fallos = 0
function verificar(ok: boolean, nombre: string) { if (!ok) fallos++; console.info(`${ok ? '✓' : '✗'} ${nombre}`) }
let registro: string[] = []
console.log = (...a: unknown[]) => { registro.push(a.map(String).join(' ')) }
console.error = (...a: unknown[]) => { registro.push(a.map(String).join(' ')) }

const USUARIO = '00000000-0000-4000-8000-00000000000a'
const CONV = '00000000-0000-4000-8000-0000000000c1'
const EXAMEN = ['📝 EXAMEN: CONSUMACIÓN DE LA INDEPENDENCIA', '', 'Grado: 5°', 'Nombre: ____________', '',
  '1. ¿Quién proclamó el Plan de Iguala?', 'a) Miguel Hidalgo', 'b) Agustín de Iturbide', 'c) José María Morelos', 'Respuesta correcta: b)', '',
  '2. ¿En qué año se consumó la Independencia de México?', 'Respuesta esperada: 1821', '',
  '3. ¿Qué ejército entró a la Ciudad de México el 27 de septiembre de 1821?', 'Respuesta esperada: el Ejército Trigarante', '',
  '4. ¿Qué garantías ofrecía el Plan de Iguala?', 'Respuesta esperada: religión, independencia y unión'].join('\n')
const FRACCIONES = ['📝 ACTIVIDAD: SUMA DE FRACCIONES', '', 'Grado: 4°', 'Nombre: ____________', '',
  '1. Resuelve: 1/4 + 2/4', '2. Resuelve: 3/8 + 1/8', '3. Ana comió 2/6 de una pizza y Luis 3/6. ¿Qué parte de la pizza comieron juntos?', '4. Representa con un dibujo la suma 1/3 + 1/3.', '',
  'Respuestas: 3/4, 4/8, 5/6, 2/3'].join('\n')
const LUNA = ['📝 CUESTIONARIO: FASES DE LA LUNA', '', 'Grado: 3°', '',
  '1. ¿Por qué la Luna parece cambiar de forma durante el mes?', '2. ¿Cómo se llama la fase en que no vemos la Luna?', '3. ¿Cuánto dura aproximadamente el ciclo lunar?', '4. Dibuja la Luna llena y el cuarto creciente.', '',
  'Respuestas: la Luna refleja la luz del Sol; luna nueva; unos 29 días y medio.'].join('\n')
// Versiones legítimas del mismo examen: reformulación completa, cambio de
// grado y edición de reactivos.
const REFORMULADO = ['📝 EVALUACIÓN: LA INDEPENDENCIA DE MÉXICO SE CONSUMA', '', 'Grado: 5°', 'Nombre: ____________', '',
  '1. El Plan de Iguala fue proclamado por:', 'a) José María Morelos', 'b) Miguel Hidalgo', 'c) Agustín de Iturbide', 'Respuesta correcta: c)', '',
  '2. Escribe el año en que terminó la guerra de Independencia y se consumó.', 'Respuesta esperada: 1821', '',
  '3. Explica qué hizo el Ejército Trigarante en septiembre de 1821.', 'Respuesta esperada: entró a la Ciudad de México y consumó la Independencia', '',
  '4. Menciona las tres garantías del Plan de Iguala.', 'Respuesta esperada: religión, independencia y unión'].join('\n')
const TERCERO = ['📝 EXAMEN: CONSUMACIÓN DE LA INDEPENDENCIA', '', 'Grado: 3°', 'Nombre: ____________', '',
  '1. ¿Quién proclamó el Plan de Iguala?', 'a) Miguel Hidalgo', 'b) Agustín de Iturbide', 'Respuesta correcta: b)', '',
  '2. ¿En qué año terminó la Independencia de México?', 'Respuesta esperada: 1821', '',
  '3. Colorea la bandera del Ejército Trigarante.'].join('\n')
const AMPLIADO = `${EXAMEN}\n\n5. ¿Quién fue el primer emperador de México?\nRespuesta esperada: Agustín de Iturbide\n\n6. ¿Qué tratado reconoció la Independencia en 1821?\nRespuesta esperada: los Tratados de Córdoba`

const json = (c: unknown, s = 200) => new Response(JSON.stringify(c), { status: s, headers: { 'content-type': 'application/json' } })
const sse = (e: { type: string }) => `event: ${e.type}\ndata: ${JSON.stringify(e)}\n\n`
type Cuerpo = { stream?: boolean; messages: { role: string; content: unknown }[]; system?: unknown }

// Respuestas simuladas de Nivel0 (texto crudo, en orden) y texto «generado».
let nivel0: string[] = []
let generado = ''
// Eventos del stream con forma real de la API (búsqueda web y citas); null: el texto `generado` en un solo bloque.
let eventosStream: ({ type: string } & Record<string, unknown>)[] | null = null
// Páginas oficiales que la inspección de fuentes descarga (HTML simulado).
const paginasSimuladas: Record<string, string> = {}
let llamadas: Cuerpo[] = []
let rpcs: { nombre: string; cuerpo: unknown }[] = []
// Fragmentos que devuelve la búsqueda del acervo (vacío salvo en las pruebas de fuentes).
let filasAcervo: unknown[] = []
// Copia canónica del documento activo (mensajes_chat).
let canonico = ''
// contenido de la fila canónica del referente (p. ej. sus fuentesConfirmadas).
let contenidoCanonico: Record<string, unknown> = {}
// V3-B: respuesta simulada de la llamada de reparación (cuerpo JSON o estado HTTP).
let reparacionRuta: { reparaciones: unknown[]; no_reparables?: number[] } | number | null = null
let llamadasReparacion: string[] = []
// Revisión semántica localizada simulada: recibe las zonas del prompt (id → contenido actual) y devuelve el JSON.
let revisionRuta: ((zonas: Record<string, string>, contenido: string) => unknown) | null = null
let llamadasRevision: string[] = []
// Cancelación simulada: la petición del cliente se aborta durante la revisión.
let senalEnvio: AbortSignal | undefined
let alRevisar: (() => void) | null = null
const zonasDelPrompt = (contenido: string) => Object.fromEntries([...contenido.matchAll(/#### Zona (\S+)\n(?:Contexto \(solo lectura\):\n[\s\S]*?\n)?Contenido actual:\n([\s\S]*?)(?=\n\n#### Zona |\n\n### Reactivo |$)/g)].map((m) => [m[1], m[2]]))
let retrasoReparacion = 0
// V4: respuesta simulada de la revisión semántica (JSON o estado HTTP).
let semanticaRuta: unknown = null
let llamadasSemantica: string[] = []
// Nivel0 declara el alcance con relación «modifica» (regla 24); los casos que
// simulan una edición del documento completo lo declaran global.
const clasif = (o: Record<string, unknown>) => JSON.stringify({ nivel_ejecucion: 3, requiere_ia: true, requiere_contexto_memoria: true, ...o, ...(o.intencion_principal === 'editar_documento_activo' && !('alcance_edicion' in o) ? { alcance_edicion: { cambios: [{ operacion: 'reformular', objetivo: ['documento'] }] } } : {}) })

globalThis.fetch = (async (entrada: RequestInfo | URL, init?: RequestInit) => {
  const url = typeof entrada === 'string' ? entrada : entrada instanceof URL ? entrada.href : entrada.url
  const objeto = new Headers(init?.headers).get('accept')?.includes('vnd.pgrst.object') ?? false
  if (url.includes('/auth/v1/user')) return json({ id: USUARIO, aud: 'authenticated', role: 'authenticated', email: 'a@prueba.mx', app_metadata: {}, user_metadata: {}, created_at: '2026-01-01T00:00:00Z' })
  if (url.includes('api.anthropic.com')) {
    const cuerpo = JSON.parse(String(init?.body)) as Cuerpo
    llamadas.push(cuerpo)
    if (!cuerpo.stream && String(cuerpo.system ?? '').includes('Eres revisor científico y pedagógico')) {
      llamadasSemantica.push(String(cuerpo.messages[0].content))
      if (typeof semanticaRuta === 'number' || !semanticaRuta) return json({ type: 'error', error: { type: 'api_error', message: 'falla simulada' } }, typeof semanticaRuta === 'number' ? semanticaRuta : 500)
      return json({ id: 'm', type: 'message', role: 'assistant', model: 'x', content: [{ type: 'text', text: JSON.stringify(semanticaRuta) }], stop_reason: 'end_turn', usage: { input_tokens: 6400, output_tokens: 1900 } })
    }
    if (!cuerpo.stream && String(cuerpo.system ?? '').includes('Revisión semántica localizada')) {
      const contenido = String(cuerpo.messages[0].content)
      llamadasRevision.push(contenido)
      alRevisar?.()
      if ((init as { signal?: AbortSignal } | undefined)?.signal?.aborted) throw new DOMException('This operation was aborted', 'AbortError')
      if (!revisionRuta) return json({ type: 'error', error: { type: 'api_error', message: 'falla simulada' } }, 500)
      return json({ id: 'm', type: 'message', role: 'assistant', model: 'x', content: [{ type: 'text', text: JSON.stringify(revisionRuta(zonasDelPrompt(contenido), contenido)) }], stop_reason: 'end_turn', usage: { input_tokens: 4000, output_tokens: 1200 } })
    }
    if (!cuerpo.stream && String(cuerpo.system ?? '').includes('Reparas reactivos')) {
      llamadasReparacion.push(String(cuerpo.messages[0].content))
      if (retrasoReparacion) await new Promise((fin) => setTimeout(fin, retrasoReparacion))
      if (typeof reparacionRuta === 'number' || !reparacionRuta) return json({ type: 'error', error: { type: 'api_error', message: 'falla simulada' } }, typeof reparacionRuta === 'number' ? reparacionRuta : 500)
      return json({ id: 'm', type: 'message', role: 'assistant', model: 'x', content: [{ type: 'text', text: JSON.stringify({ no_reparables: [], ...reparacionRuta }) }], stop_reason: 'end_turn', usage: { input_tokens: 3000, output_tokens: 900 } })
    }
    // Créditos del proveedor agotados (simulación de la respuesta real 400).
    if (!cuerpo.stream && nivel0[0] === 'SIN_CREDITOS') { nivel0.shift(); return json({ type: 'error', error: { type: 'invalid_request_error', message: 'Your credit balance is too low to access the Anthropic API. Please go to Plans & Billing to upgrade or purchase credits.' } }, 400) }
    if (cuerpo.stream && generado === 'SIN_CREDITOS') return json({ type: 'error', error: { type: 'invalid_request_error', message: 'Your credit balance is too low to access the Anthropic API. Please go to Plans & Billing to upgrade or purchase credits.' } }, 400)
    if (!cuerpo.stream) {
      const crudo = nivel0.length ? nivel0.shift()! : clasif({ intencion_principal: 'conversacion_general' })
      // Contrato de Nivel0 (regla 18b): un pedido de fuentes oficiales lleva
      // intencion_fuentes ["agregar"] (el simulador lo emite como el modelo).
      const ultimo = (cuerpo.messages as { content: unknown }[] | undefined)?.at(-1)?.content
      const pideFuentes = /fuentes oficiales/i.test(typeof ultimo === 'string' ? ultimo : JSON.stringify(ultimo ?? ''))
      const texto = (() => { try { const c = JSON.parse(crudo); return pideFuentes && !('intencion_fuentes' in c) ? JSON.stringify({ ...c, intencion_fuentes: ['agregar'] }) : crudo } catch { return crudo } })()
      return json({ id: 'm', type: 'message', role: 'assistant', model: 'x', content: [{ type: 'text', text: texto }], stop_reason: 'end_turn', usage: { input_tokens: 1, output_tokens: 1 } })
    }
    const eventos = eventosStream ?? [
      { type: 'message_start', message: { id: 'm', type: 'message', role: 'assistant', model: 'x', content: [], stop_reason: null, stop_sequence: null, usage: { input_tokens: 1, output_tokens: 1 } } },
      { type: 'content_block_start', index: 0, content_block: { type: 'text', text: '' } },
      { type: 'content_block_delta', index: 0, delta: { type: 'text_delta', text: generado } },
      { type: 'content_block_stop', index: 0 },
      { type: 'message_delta', delta: { stop_reason: 'end_turn', stop_sequence: null }, usage: { output_tokens: 3 } },
      { type: 'message_stop' },
    ]
    return new Response(eventos.map(sse).join(''), { headers: { 'content-type': 'text/event-stream' } })
  }
  if (url.includes('api.openai.com')) return json({ error: { message: 'sin red' } }, 400)
  if (url.includes('/rest/v1/rpc/buscar_acervo')) { rpcs.push({ nombre: 'buscar_acervo', cuerpo: JSON.parse(String(init?.body ?? '{}')) }); return json(filasAcervo) }
  if (url.includes('/rest/v1/conversaciones_chat')) { const fila = { id: CONV, grupo_contexto_version: 0, grupo_id: null, eliminada_en: null }; return json(objeto ? fila : [fila]) }
  if (url.includes('/rest/v1/mensajes_chat')) { const fila = { rol: 'asistente', texto: canonico || EXAMEN, contenido: contenidoCanonico }; return json(objeto ? fila : [fila]) }
  if (url.includes('prueba.supabase.co')) return json(objeto ? null : [])
  if (paginasSimuladas[url]) return new Response(paginasSimuladas[url], { headers: { 'content-type': 'text/html; charset=utf-8' } })
  return json({}, 404)
}) as typeof fetch

;(async () => {
  const { extraerVersionDe } = await import('../lib/asistente/textoFinalChat')
  const { conciliarDocumentoActivo, clasificarNivel0, normalizarClasificacion } = await import('../lib/clasificadorNivel0')
  const { agruparClavesDelExamen, conservaIdentidad, resultadoEdicionReferente, temaDelDocumento } = await import('../lib/chat/referenteDocumento')
  const { contextoDelDocumento, contextoDeDestino, generaContenidoEducativo, priorizarPorNivel } = await import('../lib/acervo/evidencia')
  // Material nuevo con grado explícito: su encabezado declara «Grado: N.º» tras la fase.
  const conGrado = (t: string, g: number) => t.replace(/^(Fase:[^\n]*)$/m, `$1\nGrado: ${g}.º`)
  const { fuentesDeCitas } = await import('../lib/acervo/citas')
  const { esPedidoDocumentoNuevo, documentoTrasPreambulo, esDocumentoFormal } = await import('../lib/asistente/documentos')
  const { extraerResiduales, extraerTextoFinal, mensajeDeRespuesta } = await import('../lib/asistente/textoFinalChat')
  const { sinMarcadoresDeOperacion } = await import('../lib/asistente/progresoOperacion')
  const { reactivosDe } = await import('../lib/verificacion/reactivos')
  const edicion = await import('../lib/chat/edicionParcial')
  const { recomendarPorPerfil } = await import('../lib/verificacion/seleccion')
  const chat = await import('../app/api/chat/route')

  async function enviar(mensaje: string, extra: Record<string, unknown> = {}) {
    llamadas = []; registro = []; rpcs = []
    const r = await chat.POST(new Request('http://localhost/api/chat', { method: 'POST', headers: { 'content-type': 'application/json' }, ...(senalEnvio ? { signal: senalEnvio } : {}), body: JSON.stringify({
      historial: [{ role: 'user', content: 'Hazme un examen de la consumación de la Independencia' }, { role: 'assistant', content: EXAMEN }],
      accessToken: 'valido', userId: USUARIO, conversacionId: CONV, mensaje, documentoReferente: { id: 'msg-examen', texto: EXAMEN }, ...extra,
    }) }) as never)
    const texto = await r.text()
    const generacion = llamadas.find((c) => c.stream)
    const u = generacion?.messages[generacion.messages.length - 1]?.content
    return { status: r.status, texto, generacion, mensajeGenerado: typeof u === 'string' ? u : JSON.stringify(u ?? ''), versionDe: extraerVersionDe(texto).versionDe }
  }
  const esEdicion = (m: string) => m.includes('Devuelve el documento COMPLETO')
  const esAnexo = (m: string) => m.includes('@@REACTIVOS_NUEVOS@@')
  // Fragmento de anexo (lo que escribe el generador) a partir de un material
  // ampliado completo: reactivos nuevos, sus claves agrupadas y el puntaje.
  const { planDeAnexo } = await import('../lib/chat/referenteDocumento')
  const { reactivosDe: reactivosDeTexto } = await import('../lib/verificacion/reactivos')
  const fragmentoNuevos = (base: string, completo: string) => {
    const pb = planDeAnexo(base)!
    const pc = planDeAnexo(completo)!
    const rc = reactivosDeTexto(completo)
    const reactivos = completo.slice(rc[pb.existentes].inicio, pc.insercionReactivos).trim()
    const k = rc[pb.existentes].claves.find((c) => c.seccion === 'clave')
    const claves = pb.modo === 'agrupada' && k && pc.claves ? completo.slice(k.inicio, pc.claves.insercion).trim() : ''
    const puntaje = pb.puntaje && pc.puntaje ? completo.slice(pc.puntaje.inicio, pc.puntaje.fin).trim() : ''
    return `@@REACTIVOS_NUEVOS@@\n${reactivos}\n${claves ? `@@CLAVES_NUEVAS@@\n${claves}\n` : ''}${puntaje ? `@@PUNTAJE@@\n${puntaje}\n` : ''}`
  }

  // 1. Conciliación determinista (sin IA)
  const c = (o: Record<string, unknown>) => normalizarClasificacion({ nivel_ejecucion: 4, requiere_ia: true, requiere_contexto_memoria: true, ...o } as never)
  const nuevoEditar = conciliarDocumentoActivo(c({ intencion_principal: 'editar_documento_activo', relacion_documento_activo: 'nuevo', formato_documento_activo: 'word' }), true)
  verificar(nuevoEditar.clasificacion.intencion_principal === 'conversacion_general' && nuevoEditar.clasificacion.formato_documento_activo === null && nuevoEditar.ajuste === 'relacion_nuevo' && nuevoEditar.clasificacion.relacion_documento_activo === 'nuevo',
    '1a. Relación «nuevo» con intención de editar → material nuevo por el flujo normal (sin edición ni formato del documento activo)')
  verificar(conciliarDocumentoActivo(c({ intencion_principal: 'editar_documento_activo', relacion_documento_activo: 'sin_relacion' }), true).clasificacion.intencion_principal === 'conversacion_general'
    && conciliarDocumentoActivo(c({ intencion_principal: 'entregar_documento_activo', relacion_documento_activo: 'modifica' }), true).clasificacion.intencion_principal === 'editar_documento_activo'
    && conciliarDocumentoActivo(c({ intencion_principal: 'editar_documento_activo', relacion_documento_activo: 'entrega' }), true).clasificacion.intencion_principal === 'entregar_documento_activo',
    '1b. Clasificación contradictoria: la relación explícita decide (sin_relacion → conversar; modifica → editar; entrega → entregar)')
  verificar(conciliarDocumentoActivo(c({ intencion_principal: 'editar_documento_activo' }), false).clasificacion.intencion_principal === 'conversacion_general'
    && conciliarDocumentoActivo(c({ intencion_principal: 'entregar_documento_activo' }), false).ajuste === 'sin_documento_activo',
    '1c. Sin documento activo nunca hay edición ni entrega (Luna y Word del 22-dic: el clasificador dijo editar sin referente)')
  const sinRelacion = conciliarDocumentoActivo(c({ intencion_principal: 'editar_documento_activo' }), true)
  verificar(sinRelacion.clasificacion.relacion_documento_activo === 'modifica' && sinRelacion.ajuste === null
    && conciliarDocumentoActivo(c({ intencion_principal: 'conversacion_general', relacion_documento_activo: 'modifica' }), true).clasificacion.intencion_principal === 'conversacion_general'
    && conciliarDocumentoActivo(c({ intencion_principal: 'ficha_descriptiva', relacion_documento_activo: 'nuevo' }), true).clasificacion.intencion_principal === 'ficha_descriptiva',
    '1d. Relación omitida → se deriva de la intención; una relación nunca escala otra intención hacia una edición ni cambia reglas específicas')

  // 2. Nivel0 con cliente simulado: prompt, JSON inválido y conciliación
  const sesion = { grupo_activo_id: 'g', ciclo_escolar_id: 'c', alumnos_del_grupo_activo: [], fecha_actual: '2026-12-22' } as never
  let sistemaVisto = ''
  const cliente = (textos: string[]) => ({ messages: { create: async (p: { system: unknown }) => { sistemaVisto = JSON.stringify(p.system); return { id: 'm', type: 'message', role: 'assistant', model: 'x', content: [{ type: 'text', text: textos.shift() ?? '' }], stop_reason: 'end_turn', usage: { input_tokens: 1, output_tokens: 1 } } } } }) as never
  const descriptor = { titulo: '📝 EXAMEN: CONSUMACIÓN DE LA INDEPENDENCIA', cierre: '' }
  const tras = await clasificarNivel0('Hazme una actividad de fracciones', sesion, [], cliente(['Claro: {intencion', clasif({ intencion_principal: 'editar_documento_activo', nivel_ejecucion: 4, relacion_documento_activo: 'nuevo' })]), undefined, descriptor)
  verificar(tras.intencion_principal === 'conversacion_general' && tras.relacion_documento_activo === 'nuevo' && registro.some((l) => l.includes('[NIVEL0] relacion_documento=nuevo intencion=conversacion_general conciliada=relacion_nuevo')),
    '2a. JSON inválido → un reintento → la relación explícita se concilia (una sola llamada extra, la que ya existía)')
  verificar(sistemaVisto.includes('PRIMERO decide \\"relacion_documento_activo\\"') && sistemaVisto.includes('elige \\"nuevo\\"') && sistemaVisto.includes('\\"relacion_documento_activo\\" es obligatorio'),
    '2b. Prompt de Nivel0: la relación se decide primero, es obligatoria con documento activo y la duda favorece «nuevo»')
  const doble = await clasificarNivel0('Hazme una actividad', sesion, [], cliente(['{x', '{y']), undefined, descriptor)
  verificar(!!doble.fallo_tecnico && doble.intencion_principal !== 'editar_documento_activo', '2c. Dos JSON inválidos → fallo técnico (respuesta de recuperación), nunca una edición')

  // 3. Identidad documental (sin IA)
  verificar(conservaIdentidad(EXAMEN, REFORMULADO) && conservaIdentidad(EXAMEN, TERCERO) && conservaIdentidad(EXAMEN, AMPLIADO),
    '3a. Reformulación completa, cambio de grado y edición de reactivos conservan la identidad del documento')
  verificar(!conservaIdentidad(EXAMEN, FRACCIONES) && !conservaIdentidad(EXAMEN, LUNA) && !conservaIdentidad(FRACCIONES, LUNA),
    '3b. Un material de otro tema (fracciones, Luna) no es versión del examen ni de la actividad')
  const ref = { id: 'msg-examen', texto: EXAMEN }
  verificar(resultadoEdicionReferente(REFORMULADO, ref) === 'version' && resultadoEdicionReferente(FRACCIONES, ref) === 'documento_distinto' && resultadoEdicionReferente(EXAMEN, ref) === 'sin_cambios' && resultadoEdicionReferente('¿Quieres que lo haga?', ref) === 'no_documento',
    '3c. Resultado de la edición: versión, documento distinto, sin cambios o no documento')

  // 4. Ruta completa (Nivel0 y generación simulados)
  nivel0 = [clasif({ intencion_principal: 'editar_documento_activo', nivel_ejecucion: 4, relacion_documento_activo: 'nuevo' })]
  generado = FRACCIONES
  let r = await enviar('Hazme una actividad nueva de 4 ejercicios de suma de fracciones para 4° de primaria')
  verificar(r.status === 200 && !esEdicion(r.mensajeGenerado) && r.mensajeGenerado.startsWith('Hazme una actividad nueva') && !r.versionDe && !registro.some((l) => l.includes('edición decidida por Nivel0')),
    '4a. Examen activo + actividad nueva: se genera directamente, sin prompt de edición, sin versión ni confirmación')
  nivel0 = [clasif({ intencion_principal: 'conversacion_general', relacion_documento_activo: 'nuevo' })]
  generado = LUNA
  r = await enviar('Ahora hazme un cuestionario de 4 preguntas sobre las fases de la Luna para 3°', { historial: [{ role: 'user', content: 'Hazme una actividad de fracciones' }, { role: 'assistant', content: FRACCIONES }], documentoReferente: { id: 'msg-fracciones', texto: FRACCIONES } })
  verificar(!esEdicion(r.mensajeGenerado) && !r.versionDe, '4b. Actividad de fracciones activa + cuestionario de ciencias: material nuevo, la actividad queda intacta')
  nivel0 = [clasif({ intencion_principal: 'conversacion_general', relacion_documento_activo: 'sin_relacion' })]
  generado = 'El Plan de Iguala se proclamó en 1821.'
  r = await enviar('¿En qué año se proclamó el Plan de Iguala?')
  verificar(!esEdicion(r.mensajeGenerado) && !r.versionDe && r.texto.includes('1821'), '4c. Documento activo + consulta conversacional: se responde sin tocar el documento')
  nivel0 = [clasif({ intencion_principal: 'conversacion_general', relacion_documento_activo: 'nuevo' })]
  generado = EXAMEN
  r = await enviar('Hazme un examen nuevo de 5 preguntas sobre el Porfiriato en Word')
  verificar(registro.some((l) => l.includes('[REFERENTE] material nuevo con documento activo · formato=word')) && !registro.some((l) => l.includes('edición decidida por Nivel0')) && !r.versionDe,
    '4d. Examen nuevo en Word con un documento activo: se detecta el formato del material nuevo (CASO 3, crear), sin editar el activo')
  nivel0 = [clasif({ intencion_principal: 'editar_documento_activo', nivel_ejecucion: 4, relacion_documento_activo: 'modifica' })]
  generado = REFORMULADO
  r = await enviar('Reformúlalo por completo con otras palabras')
  verificar(esEdicion(r.mensajeGenerado) && r.versionDe === 'msg-examen', '4e. Reformulación completa del mismo documento → versión del documento')
  nivel0 = [clasif({ intencion_principal: 'editar_documento_activo', nivel_ejecucion: 4, relacion_documento_activo: 'modifica' })]
  generado = TERCERO
  r = await enviar('Hazlo para tercer grado')
  verificar(esEdicion(r.mensajeGenerado) && r.versionDe === 'msg-examen', '4f. Cambio de grado sobre el documento existente → versión')
  nivel0 = [clasif({ intencion_principal: 'editar_documento_activo', nivel_ejecucion: 4, relacion_documento_activo: 'modifica' })]
  generado = planDeAnexo(EXAMEN) ? fragmentoNuevos(EXAMEN, AMPLIADO) : AMPLIADO
  r = await enviar('Agrégale dos preguntas más')
  verificar((esEdicion(r.mensajeGenerado) || esAnexo(r.mensajeGenerado)) && r.versionDe === 'msg-examen', '4g. Edición legítima de reactivos (anexo o edición completa) → versión')
  nivel0 = [clasif({ intencion_principal: 'editar_documento_activo', nivel_ejecucion: 4 })]
  generado = FRACCIONES
  r = await enviar('Hazme ejercicios de fracciones')
  verificar(esEdicion(r.mensajeGenerado) && !r.versionDe && registro.some((l) => l.includes('[REFERENTE] resultado de la edición: documento_distinto')),
    '4h. Clasificación incorrecta (editar sin relación) y resultado de otro tema → documento nuevo, el historial del examen NO se contamina')
  nivel0 = [clasif({ intencion_principal: 'entregar_documento_activo', nivel_ejecucion: 1, requiere_ia: false, relacion_documento_activo: 'entrega', formato_documento_activo: 'word' })]
  r = await enviar('Pásalo a Word')
  verificar(!r.generacion && rpcs.length === 0, '4i. Conversión a otro formato: sin regeneración ni recuperación educativa')

  // 5. Contexto educativo transversal
  verificar(generaContenidoEducativo({ intencion: 'conversacion_general' }) && generaContenidoEducativo({ intencion: 'editar_documento_activo', edicionDelReferente: true })
    && !generaContenidoEducativo({ intencion: 'editar_documento_activo', edicionDelReferente: false }) && !generaContenidoEducativo({ intencion: 'entregar_documento_activo' })
    && generaContenidoEducativo({ intencion: 'planeacion_generar', accionPlaneacion: 'generar' }) && !generaContenidoEducativo({ intencion: 'planeacion_generar', accionPlaneacion: 'aprobar' }) && !generaContenidoEducativo({ intencion: 'consultar_asistencia' }),
    '5a. Generación educativa por lo que el turno genera: material nuevo y edición con contenido sí; entrega, aprobación y consultas de datos no')
  process.env.ACERVO_EDUCATIVO = '1'
  nivel0 = [clasif({ intencion_principal: 'editar_documento_activo', nivel_ejecucion: 4, relacion_documento_activo: 'modifica' })]
  generado = TERCERO
  r = await enviar('Hazlo para tercer grado')
  const terminos = JSON.stringify(rpcs.map((x) => x.cuerpo))
  verificar(rpcs.length > 0 && /independencia/.test(terminos) && /consumacion/.test(terminos), '5b. Edición con contenido: recupera evidencia con el tema del documento (título) aunque la instrucción no lo nombre')
  nivel0 = [clasif({ intencion_principal: 'conversacion_general', relacion_documento_activo: 'nuevo' })]
  generado = FRACCIONES
  r = await enviar('Hazme una actividad nueva de suma de fracciones')
  verificar(rpcs.length > 0, '5c. Material nuevo con documento activo: también recupera evidencia (antes el turno mal clasificado la perdía)')
  // 6. Contexto educativo en ediciones: tema real, grado y fuentes previas
  const LUNA_GENERICA = ['📝 ACTIVIDAD', 'Fase: Fase 4', 'Campo Formativo: Saberes y Pensamiento Científico', 'Tema: Fases de la Luna', 'Fecha: ________', '', '✏️ EJERCICIOS', '',
    '1. ¿Cuáles son las fases principales de la Luna?', 'Respuesta: luna nueva, cuarto creciente, luna llena y cuarto menguante.', '', '2. ¿Por qué cambia la forma de la Luna vista desde la Tierra?', 'Respuesta: porque la Luna refleja la luz del Sol mientras gira alrededor de la Tierra.', '', '3. ¿Qué astro ilumina a la Luna y a la Tierra?', 'Respuesta: el Sol.', '',
    '🔑 RESPUESTAS CORRECTAS', '1 — luna nueva, cuarto creciente, luna llena y cuarto menguante'].join('\n')
  const t = temaDelDocumento(LUNA_GENERICA)
  verificar(t.tema === 'Fases de la Luna' && /tierra/.test(t.frecuentes) && !/respuesta|correcta|actividad/.test(t.frecuentes),
    '6a. Tema de un documento de título genérico: campo «Tema:» y términos de su contenido, sin títulos, rótulos ni renglones de respuesta')
  verificar(JSON.stringify(contextoDelDocumento(LUNA_GENERICA)) === JSON.stringify({ nivel: 'primaria', grado: null, fase: 4 }) && contextoDelDocumento('📝 EXAMEN\nFase: Fase 6\nTema: Compresibilidad')?.nivel === 'secundaria' && contextoDelDocumento('Hola') === null,
    '6b. Contexto declarado por el documento (fase y nivel de su encabezado); sin declaración → null')
  canonico = LUNA_GENERICA
  const edicionLuna = { historial: [{ role: 'user', content: 'Hazme un cuestionario de la Luna' }, { role: 'assistant', content: LUNA_GENERICA }], documentoReferente: { id: 'msg-luna', texto: LUNA_GENERICA } }
  process.env.ACERVO_EDUCATIVO = '1'
  nivel0 = [clasif({ intencion_principal: 'editar_documento_activo', nivel_ejecucion: 4, relacion_documento_activo: 'modifica' })]
  generado = `${LUNA_GENERICA}\n\n3. ¿Cuánto dura el ciclo de fases?`
  await enviar('Agrégale dos preguntas más.', edicionLuna)
  const llamadasRpc = rpcs.map((x) => x.cuerpo as { p_terminos: string[]; p_fase: number | null })
  verificar(llamadasRpc.some((x) => x.p_terminos.includes('luna') && x.p_terminos.includes('fases')) && llamadasRpc.every((x) => x.p_fase === 4),
    '6c. Edición sin tema en la instrucción («Agrégale dos preguntas»): recupera con el tema real del documento y su fase (4)')
  nivel0 = [clasif({ intencion_principal: 'editar_documento_activo', nivel_ejecucion: 4, relacion_documento_activo: 'modifica' })]
  await enviar('Hazlo para 5° de primaria.', edicionLuna)
  verificar(rpcs.length > 0 && rpcs.every((x) => (x.cuerpo as { p_fase: number }).p_fase === 5), '6d. Cambio de grado en la instrucción: el contexto de recuperación se actualiza a la fase 5')
  delete process.env.ACERVO_EDUCATIVO
  canonico = ''
  const frag = (id: string, pagina: number) => ({ fragmento_id: pagina, identidad: id, titulo: '', institucion: '', autoridad: 'factual', ciclo: null, pagina, encabezado: '', texto: 'fases luna tierra', url: '', niveles: ['primaria'], grados: [3], fases: [4], puntaje: 1 }) as never
  const orden = priorizarPorNivel([frag('a', 1), frag('b', 2), frag('c', 3)], ['fases', 'luna'], { nivel: 'primaria', grado: 3, fase: 4 }, 3, new Set(['c@3']))
  verificar((orden[0] as { identidad: string }).identidad === 'c', '6e. Fuentes de la versión anterior: a igual pertinencia van primero (solo se presentan si se vuelven a citar y la cita se valida)')

  // 7. Perfil semántico del contenido (Nivel0, misma llamada)
  const perfil = (v: unknown) => normalizarClasificacion({ intencion_principal: 'conversacion_general', nivel_ejecucion: 3, requiere_ia: true, requiere_contexto_memoria: true, perfil_contenido: v } as never).perfil_contenido
  verificar(JSON.stringify(perfil({ tipos: ['tecnico_cientifico', 'evaluacion_con_claves', 'inventado'], riesgo: 'alto' })) === JSON.stringify({ tipos: ['tecnico_cientifico', 'evaluacion_con_claves'], riesgo: 'alto' })
    && perfil({ tipos: [], riesgo: 'alto' }) === null && perfil({ tipos: ['factual'], riesgo: 'enorme' }) === null && perfil('alto') === null,
    '7a. Perfil del contenido: catálogo cerrado y extensible; valores desconocidos se descartan')
  verificar(recomendarPorPerfil({ tipos: ['tecnico_cientifico', 'evaluacion_con_claves'], riesgo: 'alto' }).modelo === 'claude-sonnet-5-5' && recomendarPorPerfil({ tipos: ['operaciones_verificables', 'evaluacion_con_claves'], riesgo: 'alto' }).controles === 'determinista'
    && recomendarPorPerfil({ tipos: ['operaciones_verificables'], riesgo: 'alto' }).modelo === 'claude-haiku-5-5' && recomendarPorPerfil({ tipos: ['creativo_bajo_riesgo'], riesgo: 'bajo' }).controles === 'ligero' && recomendarPorPerfil(null).modelo === 'claude-haiku-5-5',
    '7b. Recomendación por perfil: reforzado para alto riesgo no calculable; determinista para operaciones; ligero para creativo')
  const sel = readFileSync('lib/verificacion/seleccion.ts', 'utf8')
  verificar(!/evaluacion_con_riesgo|densidad_tecnica|afirmacionesRiesgoEvaluacion/.test(sel) && /if \(recomendacion\.modelo === MODELO_VERIFICADOR_REFORZADO\) return reforzado\('perfil_alto_no_calculable'\)/.test(sel),
    '7c. Una sola política efectiva: Sonnet solo por perfil de alto riesgo no calculable o petición del docente; la regla heredada por falta de citas ya no existe')
  verificar(readFileSync('lib/clasificadorNivel0.ts', 'utf8').includes('Decide por la naturaleza del contenido, nunca por el tema concreto'), '7d. Regla 27: el perfil se decide por la naturaleza del contenido, no por temas')

  // 8. Relación «nuevo» del servidor sin depender del filtro del cliente
  const frase = 'Ahora una actividad de fracciones para 4°'
  verificar(!esPedidoDocumentoNuevo(frase), '8a. Frase que el filtro del cliente NO descarta (envía el referente): ejercita el camino del servidor')
  nivel0 = [clasif({ intencion_principal: 'editar_documento_activo', nivel_ejecucion: 4, relacion_documento_activo: 'nuevo' })]
  generado = FRACCIONES
  r = await enviar(frase)
  verificar(!esEdicion(r.mensajeGenerado) && !r.versionDe, '8b. Con referente enviado, relación «nuevo»: material nuevo, el documento activo intacto')
  nivel0 = [clasif({ intencion_principal: 'editar_documento_activo', nivel_ejecucion: 4, relacion_documento_activo: 'modifica' })]
  r = await enviar(frase)
  verificar(esEdicion(r.mensajeGenerado) && !r.versionDe && registro.some((l) => l.includes('resultado de la edición: documento_distinto')),
    '8c. Con referente enviado y relación equivocada («modifica»): la identidad documental impide la versión ajena')

  // 9. Contexto educativo canónico (generador, evidencia y verificador)
  const grupo4 = { nivel: 'primaria' as const, grado: 4, fase: 4 }
  const SECUNDARIA = readFileSync('scripts/fixtures/materiales-reales/cuestionario-estados-materia-secundaria.txt', 'utf8')
  const d1 = contextoDeDestino({ mensaje: 'Hazme una rúbrica para exposiciones orales', documentoEditado: null, grupo: grupo4 })
  const d2 = contextoDeDestino({ mensaje: 'Agrégale dos preguntas', documentoEditado: SECUNDARIA, grupo: grupo4 })
  const d3 = contextoDeDestino({ mensaje: 'Hazlo para 5° de primaria', documentoEditado: SECUNDARIA, grupo: grupo4 })
  verificar(d1.origen === 'grupo' && d1.fase === 4 && d2.origen === 'documento' && d2.fase === 6 && d3.origen === 'explicito' && d3.fase === 5 && d3.grado === 5,
    '9a. Prioridad: lo que pide el docente > el documento SOLO si se modifica > el grupo activo (un material nuevo no hereda el grado de otro documento)')
  canonico = SECUNDARIA
  const conSecundaria = { historial: [{ role: 'user', content: 'Adáptalo para secundaria' }, { role: 'assistant', content: SECUNDARIA }], documentoReferente: { id: 'msg-sec', texto: SECUNDARIA } }
  process.env.ACERVO_EDUCATIVO = '1'
  nivel0 = [clasif({ intencion_principal: 'conversacion_general', relacion_documento_activo: 'nuevo' })]
  generado = 'Rúbrica'
  r = await enviar('Dame una rúbrica para evaluar exposiciones orales', conSecundaria)
  const sistemaNuevo = JSON.stringify(r.generacion?.system ?? '')
  verificar(registro.some((l) => l.includes('[CONTEXTO_EDUCATIVO] origen=grupo')) && !/CONTEXTO EDUCATIVO DE DESTINO: secundaria/.test(sistemaNuevo) && rpcs.every((x) => (x.cuerpo as { p_fase: number | null }).p_fase !== 6),
    '9b. Material nuevo con un documento de secundaria activo: contexto del grupo; ni el generador ni la evidencia heredan la fase 6')
  nivel0 = [clasif({ intencion_principal: 'editar_documento_activo', nivel_ejecucion: 4, relacion_documento_activo: 'modifica' })]
  generado = `${SECUNDARIA}\n\n8. ¿Qué es la sublimación?`
  r = await enviar('Agrégale una pregunta más', conSecundaria)
  verificar(registro.some((l) => l.includes('[CONTEXTO_EDUCATIVO] origen=documento nivel=secundaria grado=- fase=6')) && /CONTEXTO EDUCATIVO DE DESTINO: secundaria · fase 6/.test(JSON.stringify(r.generacion?.system ?? '')) && rpcs.length > 0 && rpcs.every((x) => (x.cuerpo as { p_fase: number }).p_fase === 6),
    '9c. Edición: el MISMO contexto (el del documento) llega al generador y a la evidencia')
  nivel0 = [clasif({ intencion_principal: 'editar_documento_activo', nivel_ejecucion: 4, relacion_documento_activo: 'modifica' })]
  r = await enviar('Hazlo para 5° de primaria', conSecundaria)
  verificar(registro.some((l) => l.includes('[CONTEXTO_EDUCATIVO] origen=explicito nivel=primaria grado=5 fase=5')) && /CONTEXTO EDUCATIVO DE DESTINO: primaria · 5° · fase 5/.test(JSON.stringify(r.generacion?.system ?? '')) && rpcs.every((x) => (x.cuerpo as { p_fase: number }).p_fase === 5),
    '9d. Grado pedido explícitamente: manda sobre el documento, para generador y evidencia')
  delete process.env.ACERVO_EDUCATIVO
  canonico = ''
  const f = (id: string, grados: number[], fases: number[], texto: string) => ({ fragmento_id: id.length, identidad: id, titulo: id, institucion: 'SEP', autoridad: 'factual', ciclo: '2025-2026', pagina: 1, encabezado: '', texto, url: 'https://x.gob.mx/a.pdf', niveles: ['primaria'], grados, fases, puntaje: 1 }) as never
  const c5 = { nivel: 'primaria' as const, grado: 5, fase: 5 }
  const orden5 = priorizarPorNivel([f('ns3', [3], [4], 'suma de fracciones'), f('ns5', [5], [5], 'suma de fracciones'), f('ns5b', [5], [5], 'fracciones y su suma')], ['suma', 'fracciones'], c5, 4).map((x) => (x as { identidad: string }).identidad)
  verificar(orden5.join() === 'ns5,ns5b', '9e. Con cobertura suficiente del grado solicitado (5°), no entran fuentes de otro grado')
  const fuente = fuentesDeCitas(new Map([['E1', { clave: 'E1', fragmento: f('ns3', [3], [4], 'x'), extracto: 'x', complementaria: true } as never]]), '2026-2027', '2026-12-22T00:00:00Z')
  verificar(/referencia complementaria de otro grado/.test(fuente[0]?.nota ?? ''), '9f. Una fuente de otro grado se presenta como referencia complementaria, no como respaldo curricular del grado solicitado')

  // 10. Presentación consistente: material con preámbulo → tarjeta de documento
  const PERIMETRO = readFileSync('scripts/fixtures/materiales-reales/problemas-perimetro.txt', 'utf8')
  const sinPreambulo = documentoTrasPreambulo(PERIMETRO)
  const EXPLICACION = 'La fotosíntesis es el proceso con el que las plantas producen su alimento.\n\n¿Qué necesitan?\n1. Luz del Sol\n2. Agua\n3. Dióxido de carbono'
  verificar(!!sinPreambulo && esDocumentoFormal(sinPreambulo) && sinPreambulo.startsWith('📝 ACTIVIDAD') && !sinPreambulo.includes('Aquí van cinco problemas')
    && documentoTrasPreambulo(EXPLICACION) === null && documentoTrasPreambulo(LUNA) === null
    && documentoTrasPreambulo(`Primero, un repaso.\nLuego algo más.\nY una tercera línea.\n\n${LUNA}`) === null && documentoTrasPreambulo(`1. ¿Cuánto es 2 + 2?\n\n${LUNA}`) === null,
    '10a. Documento formal tras un preámbulo breve → se presenta como el documento; una explicación con preguntas o listas, o un preámbulo largo o con reactivos, no cambia')
  nivel0 = [clasif({ intencion_principal: 'conversacion_general' })]
  generado = PERIMETRO
  r = await enviar('Y ahora unos problemas de perímetro para 3° con sus respuestas', { documentoReferente: undefined })
  const final = extraerTextoFinal(r.texto).textoFinal
  verificar(!!final && final.startsWith('📝 ACTIVIDAD') && registro.some((l) => l.includes('[DOCUMENTO] preámbulo conversacional retirado')),
    '10b. Ruta: el material con preámbulo termina como documento (texto final = el documento) y usa la tarjeta de vista previa existente')
  nivel0 = [clasif({ intencion_principal: 'conversacion_general' })]
  generado = EXPLICACION
  r = await enviar('Explícame la fotosíntesis', { documentoReferente: undefined })
  verificar(!extraerTextoFinal(r.texto).textoFinal && !registro.some((l) => l.includes('[DOCUMENTO] preámbulo')), '10c. Ruta: una explicación conversacional ordinaria sigue siendo conversación')

  // 11. Identidad documental canónica de un material sin encabezado formal
  const PERIMETRO10 = readFileSync('scripts/fixtures/materiales-reales/r3-problemas-perimetro-sin-encabezado.txt', 'utf8')
  nivel0 = [clasif({ intencion_principal: 'conversacion_general', perfil_contenido: { tipos: ['operaciones_verificables'], riesgo: 'alto' } })]
  generado = PERIMETRO10
  r = await enviar('Y ahora unos problemas de perímetro para 3° con sus respuestas', { documentoReferente: undefined })
  const finalCanonico = extraerTextoFinal(r.texto).textoFinal ?? ''
  verificar(finalCanonico.startsWith('📝 ACTIVIDAD') && esDocumentoFormal(finalCanonico) && !finalCanonico.includes('Aquí van diez problemas') && finalCanonico.includes('Respuesta: (8 + 3) × 2 = 22 cm.') && registro.some((l) => l.includes('[DOCUMENTO] material sin encabezado formal · identidad canónica (10 reactivos)')),
    '11a. Material pedido (perfil) y estructurado sin encabezado: identidad canónica para la tarjeta y lo guardado (texto final), con el mismo contenido y sin el preámbulo')
  nivel0 = [clasif({ intencion_principal: 'conversacion_general', perfil_contenido: { tipos: ['conceptual'], riesgo: 'medio' } })]
  r = await enviar('¿Por qué se calcula así el perímetro?', { documentoReferente: undefined })
  const conceptual = extraerTextoFinal(r.texto).textoFinal
  nivel0 = [clasif({ intencion_principal: 'conversacion_general', perfil_contenido: { tipos: ['operaciones_verificables'], riesgo: 'alto' } })]
  generado = 'Claro. Por ejemplo:\n1. 2 + 2 = 4\n2. 3 + 3 = 6\n¿Quieres más?'
  r = await enviar('Dame un par de ejemplos de suma', { documentoReferente: undefined })
  verificar(!conceptual?.startsWith('📝') && !extraerTextoFinal(r.texto).textoFinal?.startsWith('📝'),
    '11b. Sin perfil de material, o con menos de 3 reactivos, la respuesta conversacional se conserva')

  // 12. V3-A: corrección determinista con interruptor (apagado por defecto)
  const SUMA_ERR = readFileSync('scripts/fixtures/materiales-reales/actividad-suma-fracciones-con-errores.txt', 'utf8')
  nivel0 = [clasif({ intencion_principal: 'conversacion_general', perfil_contenido: { tipos: ['operaciones_verificables', 'evaluacion_con_claves'], riesgo: 'alto' } })]
  generado = SUMA_ERR
  r = await enviar('Hazme 6 ejercicios de suma de fracciones con opciones y respuestas', { documentoReferente: undefined })
  verificar(!extraerTextoFinal(r.texto).textoFinal && !registro.some((l) => l.includes('[CORRECCION]')), '12a. Interruptor apagado (por defecto): el material se entrega como se generó, sin corrección')
  process.env.CORRECCION_DETERMINISTA = '1'
  nivel0 = [clasif({ intencion_principal: 'conversacion_general', perfil_contenido: { tipos: ['operaciones_verificables', 'evaluacion_con_claves'], riesgo: 'alto' } })]
  r = await enviar('Hazme 6 ejercicios de suma de fracciones con opciones y respuestas', { documentoReferente: undefined })
  const persistido = mensajeDeRespuesta(r.texto)?.texto ?? ''
  // El cliente quita también la metadata de residuales (V3-B apagado aquí:
  // R2 y R6 siguen con varias correctas y el servidor los envía).
  const visibleCliente = extraerResiduales(sinMarcadoresDeOperacion(r.texto)).texto
  const residuales12b = mensajeDeRespuesta(r.texto)?.residuales ?? []
  verificar(persistido.includes('5 — b) 9/12') && !r.texto.includes('5 — c) 7/12') && r.texto.includes('[[LATIDO]]') && !extraerTextoFinal(r.texto).textoFinal && visibleCliente.trim() === persistido.trim() && residuales12b.map((x) => `r${x.reactivo}.${x.defecto}`).join() === 'r2.multiples_correctas,r6.multiples_correctas' && registro.some((l) => l.startsWith('[CORRECCION] ruta=chat aplicadas=1')),
    '12b. Encendido: el material NUNCA se transmite provisional (solo latidos); se entrega una vez, corregido; lo que ve el docente, la tarjeta, lo guardado y lo recuperado coinciden')
  canonico = SUMA_ERR
  nivel0 = [clasif({ intencion_principal: 'editar_documento_activo', nivel_ejecucion: 4, relacion_documento_activo: 'modifica', perfil_contenido: { tipos: ['operaciones_verificables', 'evaluacion_con_claves'], riesgo: 'alto' } })]
  generado = `${SUMA_ERR}\n\n7. ¿Cuánto es 1/5 + 2/5?\na) 3/5\nb) 3/10`
  r = await enviar('Agrégale un ejercicio más y cambia el título por «Práctica»', { historial: [{ role: 'user', content: 'Hazme ejercicios' }, { role: 'assistant', content: SUMA_ERR }], documentoReferente: { id: 'msg-suma', texto: SUMA_ERR } })
  const editadoFinal = mensajeDeRespuesta(r.texto)?.texto ?? ''
  verificar(editadoFinal.startsWith('📝 ACTIVIDAD · Práctica\n') && editadoFinal.includes('5 — b) 9/12') && !r.texto.includes('5 — c) 7/12') && r.versionDe === 'msg-suma' && (r.texto.match(/\[\[VERSION_DE:/g) ?? []).length === 1 && registro.some((l) => l.startsWith('[CORRECCION] ruta=edicion aplicadas=1')),
    '12c. Edición completa (pedido con otros cambios): la corrección queda DENTRO de la misma versión (una sola versión, texto final corregido)')
  nivel0 = [clasif({ intencion_principal: 'editar_documento_activo', nivel_ejecucion: 4, relacion_documento_activo: 'modifica', perfil_contenido: { tipos: ['operaciones_verificables', 'evaluacion_con_claves'], riesgo: 'alto' } })]
  generado = `${SUMA_ERR}\n\n7. ¿Cuánto es 1/5 + 2/5?\na) 3/5\nb) 3/10`
  r = await enviar('Agrégale un ejercicio más y cambia el propósito por «Repasar sumas de fracciones»', { historial: [{ role: 'user', content: 'Hazme ejercicios' }, { role: 'assistant', content: SUMA_ERR }], documentoReferente: { id: 'msg-suma', texto: SUMA_ERR } })
  verificar(!r.versionDe && mensajeDeRespuesta(r.texto)?.texto === 'No pude aplicar con seguridad el cambio que indicaste tal como lo pediste, así que dejé el documento como estaba. Puedes pedírmelo de nuevo.' && registro.some((l) => l.startsWith('[DOCENTE] valores_por_verificar=1 presentes=0 ruta=edicion')),
    '12d. Valor EXPLÍCITO con destino descriptivo («el propósito por «…»»): lo interpreta la generación existente, pero si el resultado no lo contiene no se entrega otro en su lugar (rechazo transparente, sin versión)')
  const SUMA_TIT = SUMA_ERR.replace('📝 ACTIVIDAD', '📝 ACTIVIDAD · Práctica de sumas')
  canonico = SUMA_TIT
  nivel0 = [clasif({ intencion_principal: 'editar_documento_activo', nivel_ejecucion: 4, relacion_documento_activo: 'modifica', perfil_contenido: { tipos: ['operaciones_verificables', 'evaluacion_con_claves'], riesgo: 'alto' } })]
  generado = `${SUMA_ERR}\n\nNota: revisa tus resultados antes de entregar.`
  r = await enviar('Agrega al final una nota breve para que revisen sus resultados', { historial: [{ role: 'user', content: 'Hazme ejercicios' }, { role: 'assistant', content: SUMA_TIT }], documentoReferente: { id: 'msg-suma', texto: SUMA_TIT } })
  verificar(r.versionDe === 'msg-suma' && (mensajeDeRespuesta(r.texto)?.texto ?? '').startsWith('📝 ACTIVIDAD · Práctica de sumas\n') && registro.some((l) => l.startsWith('[DOCUMENTO] titulo_propio conservado ruta=edicion')),
    '12e. El título propio se CONSERVA en una edición posterior que no pidió cambiarlo, aunque el generador reescriba el encabezado sin él')
  canonico = ''
  nivel0 = [clasif({ intencion_principal: 'conversacion_general', perfil_contenido: { tipos: ['conceptual'], riesgo: 'medio' } })]
  generado = 'La fotosíntesis transforma la luz en energía química.'
  r = await enviar('Explícame la fotosíntesis', { documentoReferente: undefined })
  verificar(r.texto.startsWith('La fotosíntesis transforma') && !r.texto.includes('[[LATIDO]]'), '12e. Encendido, respuesta conversacional: se transmite en streaming como siempre (sin retención)')
  delete process.env.CORRECCION_DETERMINISTA
  nivel0 = [clasif({ intencion_principal: 'conversacion_general', perfil_contenido: { tipos: ['operaciones_verificables', 'evaluacion_con_claves'], riesgo: 'alto' } })]
  generado = SUMA_ERR
  r = await enviar('Hazme 6 ejercicios de suma de fracciones con opciones y respuestas', { documentoReferente: undefined })
  verificar(r.texto.includes('5 — c) 7/12') && !r.texto.includes('[[LATIDO]]') && !registro.some((l) => l.includes('[CORRECCION]')), '12f. Interruptor apagado: streaming y contenido exactamente como antes')
  nivel0 = [clasif({ intencion_principal: 'conversacion_general', perfil_contenido: { tipos: ['evaluacion_con_claves'], riesgo: 'alto' } })]
  generado = 'Aquí está tu cuestionario:\n\n1. ¿Cuánto es 2 + 2?\na) 4\nb) 5\n\n2. ¿Cuánto es 3 + 3?\na) 6\nb) 7\n\n3. ¿Cuánto es 1 + 1?\na) 2\nb) 3'
  r = await enviar('Hazme un cuestionario de opción múltiple de sumas', { documentoReferente: undefined })
  verificar((extraerTextoFinal(r.texto).textoFinal ?? '').startsWith('📝 CUESTIONARIO'), '12d. Identidad: la intención explícita del docente («cuestionario») prevalece sobre la estructura de opción múltiple (no se convierte en examen)')

  // 13. Defectos de la ronda real (ab18b90) y V3-B en la ruta, con IA simulada
  const { auditarReactivos } = await import('../lib/verificacion/reactivos')
  const { advertenciaMaterial } = await import('../lib/verificacion/reparacion')
  const T1 = readFileSync('scripts/fixtures/materiales-reales/r4-t1-examen-suma-5.txt', 'utf8')
  const T2 = readFileSync('scripts/fixtures/materiales-reales/r4-t2-cuestionario-multiplicacion-6.txt', 'utf8')
  const T3 = readFileSync('scripts/fixtures/materiales-reales/r4-t3-cuestionario-editado.txt', 'utf8')
  const T5 = readFileSync('scripts/fixtures/materiales-reales/r4-t5-actividad-resta-4.txt', 'utf8')
  const op = (pares: [string, string][]) => pares.map(([letra, texto]) => ({ letra, texto }))
  // Ronda 5: el cuestionario sin claves con R4 («mayor que ambos factores»),
  // único defecto que el código no resuelve y va a la IA.
  const T1R5 = readFileSync('scripts/fixtures/materiales-reales/r5-t1-examen-multiplicacion-6.txt', 'utf8')
  const T2R5 = readFileSync('scripts/fixtures/materiales-reales/r5-t2-cuestionario-sin-claves-6.txt', 'utf8')
  const REP_R4 = { reactivo: 4, opciones: op([['a', '3/4 × 1/2'], ['b', '3/2 × 5/4'], ['c', '1/5 × 1/3'], ['d', '2/7 × 3/8']]), clave: 'b', procedimiento: '' }
  const MATERIAL = { tipos: ['operaciones_verificables', 'evaluacion_con_claves'], riesgo: 'alto' }
  process.env.CORRECCION_DETERMINISTA = '1'
  process.env.CORRECCION_REPARACION = '1'
  canonico = ''
  nivel0 = [clasif({ intencion_principal: 'conversacion_general', perfil_contenido: MATERIAL })]
  generado = T1; reparacionRuta = null; llamadasReparacion = []
  r = await enviar('Hazme un examen de 8 preguntas de opción múltiple sobre suma de fracciones con distinto denominador para 5° de primaria, con respuestas correctas.', { documentoReferente: undefined })
  const t1Final = mensajeDeRespuesta(r.texto)?.texto ?? ''
  verificar(llamadasReparacion.length === 0 && t1Final.startsWith('📝 EXAMEN') && auditarReactivos(t1Final).problemas.length === 0 && !r.texto.includes('c) 3/6') && !r.texto.includes('a) 2/6') && r.texto.includes('[[LATIDO]]')
    && sinMarcadoresDeOperacion(r.texto).trim() === t1Final.trim() && !extraerTextoFinal(r.texto).textoFinal && registro.some((l) => l.startsWith('[REPARACION] ruta=chat estado=reparado programaticas=4 enviados_ia=0') && l.includes('llamadas=0')),
    '13a. T1: R1–R4 reparados por código (CERO llamadas); nada provisional transmitido (solo latidos); lo visible = lo guardado = lo recuperado, sin defectos y sin TEXTO_FINAL')
  verificar(!registro.some((l) => /r5\.(?:programatica|ia)/.test(l)) && advertenciaMaterial(t1Final) === null, '13b. T1 R5 (denominador común) no se toca; el material reparado no lleva advertencia')
  nivel0 = [clasif({ intencion_principal: 'conversacion_general', perfil_contenido: MATERIAL })]
  generado = T2; reparacionRuta = null; llamadasReparacion = []
  r = await enviar('Ahora hazme un cuestionario de 6 preguntas de opción múltiple sobre multiplicación de fracciones para 6°.', { documentoReferente: undefined })
  const t2Final = mensajeDeRespuesta(r.texto)?.texto ?? ''
  verificar(t2Final.startsWith('📝 CUESTIONARIO\nFase: Fase 5') && auditarReactivos(t2Final).problemas.length === 0 && llamadasReparacion.length === 0 && registro.some((l) => l.includes('[CONTEXTO_EDUCATIVO] origen=explicito nivel=primaria grado=6 fase=5')),
    '13c. T2: «para 6°» → contexto canónico 6°/F5 (generación y reparación); identidad CUESTIONARIO aunque el generador escribió ACTIVIDAD; R6 reparado')
  canonico = t2Final
  nivel0 = [clasif({ intencion_principal: 'editar_documento_activo', nivel_ejecucion: 4, relacion_documento_activo: 'modifica', perfil_contenido: MATERIAL })]
  generado = fragmentoNuevos(t2Final, T3); reparacionRuta = null; llamadasReparacion = []
  r = await enviar('Agrégale dos preguntas más.', { historial: [{ role: 'user', content: 'Hazme un cuestionario' }, { role: 'assistant', content: t2Final }], documentoReferente: { id: 'msg-cuestionario', texto: t2Final } })
  const t3Final = mensajeDeRespuesta(r.texto)?.texto ?? ''
  verificar(t3Final.startsWith('📝 CUESTIONARIO') && auditarReactivos(t3Final).reactivos === 8 && auditarReactivos(t3Final).problemas.length === 0 && r.versionDe === 'msg-cuestionario' && (r.texto.match(/\[\[VERSION_DE:/g) ?? []).length === 1
    && !r.texto.includes('c) 2/4 × 2/4') && llamadasReparacion.length === 0 && t3Final.startsWith(t2Final.slice(0, reactivosDeTexto(t2Final).at(-1)!.fin)) && registro.some((l) => l.startsWith('[ANEXO] ensamblado')),
    '13d. T3 (anexo): lo anterior sale del canónico ya reparado (el defecto que el generador repetía no entra), una sola versión, identidad CUESTIONARIO, sin texto provisional')
  canonico = ''
  nivel0 = [clasif({ intencion_principal: 'conversacion_general', perfil_contenido: MATERIAL })]
  generado = T5; reparacionRuta = { reparaciones: [] }; llamadasReparacion = []
  r = await enviar('Hazme una actividad de 6 ejercicios de resta de fracciones con respuestas para 4°.', { documentoReferente: undefined })
  verificar(llamadasReparacion.length === 0 && (mensajeDeRespuesta(r.texto)?.texto ?? '').trim() === conGrado(T5, 4).trim() && registro.some((l) => l.includes('[CONTEXTO_EDUCATIVO] origen=explicito nivel=primaria grado=4 fase=4')),
    '13e. T5 (correcto): intacto y CERO llamadas de reparación; «para 4°» → 4°/F4')
  nivel0 = [clasif({ intencion_principal: 'conversacion_general', perfil_contenido: MATERIAL })]
  generado = T1R5; reparacionRuta = null; llamadasReparacion = []
  r = await enviar('Hazme un examen de 10 reactivos de multiplicación de fracciones para sexto grado', { documentoReferente: undefined })
  const t1r5 = mensajeDeRespuesta(r.texto)?.texto ?? ''
  verificar(llamadasReparacion.length === 0 && auditarReactivos(t1r5).problemas.length === 0 && !t1r5.includes('se recomienda al docente') && registro.some((l) => l.includes('programaticas=5 enviados_ia=0') && l.includes('r7.programatica.aplicada.validada.semantica_pendiente')) && advertenciaMaterial(t1r5) === null,
    '13j. Ronda 5, T1: cinco reactivos por código, cero llamadas; R7 registrado con verificación semántica pendiente; explicación de R8 coherente')
  nivel0 = [clasif({ intencion_principal: 'conversacion_general', perfil_contenido: MATERIAL })]
  generado = T2R5; reparacionRuta = { reparaciones: [REP_R4] }; llamadasReparacion = []
  r = await enviar('Ahora hazme un cuestionario de seis preguntas para 6°', { documentoReferente: undefined })
  const t2r5 = mensajeDeRespuesta(r.texto)?.texto ?? ''
  verificar(llamadasReparacion.length === 1 && llamadasReparacion[0].includes('REACTIVO 4') && !/REACTIVO [1235]\b/.test(llamadasReparacion[0]) && auditarReactivos(t2r5).problemas.length === 0 && !/^\s*(?:respuesta(?:\s+correcta)?|clave)\s*:/im.test(t2r5) && t2r5.startsWith('📝 CUESTIONARIO'),
    '13k. Ronda 5, T2 (sin claves): R1, R2, R3 y R5 por código; UNA llamada solo con R4; sin claves agregadas; identidad CUESTIONARIO')
  nivel0 = [clasif({ intencion_principal: 'conversacion_general', perfil_contenido: MATERIAL })]
  generado = T2R5; reparacionRuta = 500; llamadasReparacion = []
  r = await enviar('Ahora hazme un cuestionario de seis preguntas para 6°', { documentoReferente: undefined })
  const conFalla = mensajeDeRespuesta(r.texto)?.texto ?? ''
  verificar(llamadasReparacion.length === 1 && auditarReactivos(conFalla).problemas.map((p) => `r${p.numero}.${p.problema}`).join() === 'r4.sin_opcion_correcta' && !r.texto.includes('[[ERROR') && registro.some((l) => /^\[REPARACION\] ruta=chat estado=parcial motivo=api:500 programaticas=4/.test(l) && l.includes('costo_usd=desconocido')) && (advertenciaMaterial(conFalla) ?? '').includes('el reactivo 4 no tiene ninguna opción correcta')
    && JSON.stringify(mensajeDeRespuesta(r.texto)?.residuales) === JSON.stringify([{ reactivo: 4, defecto: 'sin_opcion_correcta' }]) && !conFalla.includes('RESIDUALES'),
    '13f. Falla de la IA: se entregan las reparaciones programáticas (sin reintentos), costo desconocido; el SERVIDOR envía como residual solo R4 (fuera del texto)')
  nivel0 = [clasif({ intencion_principal: 'conversacion_general', perfil_contenido: MATERIAL })]
  generado = T2R5; reparacionRuta = { reparaciones: [REP_R4] }; llamadasReparacion = []; retrasoReparacion = 5_600
  r = await enviar('Ahora hazme un cuestionario de seis preguntas para 6°', { documentoReferente: undefined })
  retrasoReparacion = 0
  const antesDelMaterial = r.texto.slice(0, r.texto.indexOf('📝'))
  verificar((antesDelMaterial.match(/\[\[LATIDO\]\]/g) ?? []).length >= 2 && antesDelMaterial.replace(/\[\[LATIDO\]\]/g, '').trim() === '' && auditarReactivos(mensajeDeRespuesta(r.texto)?.texto ?? '').problemas.length === 0,
    '13i. Reparación lenta (5.6 s): los latidos siguen durante la espera y antes del material definitivo no se transmite nada más')
  // Ronda 6: integridad estructural antes del cálculo, en la ruta
  const R6T1 = readFileSync('scripts/fixtures/materiales-reales/r6-t1-examen-fracciones-4-integridad.txt', 'utf8')
  const R6T2 = readFileSync('scripts/fixtures/materiales-reales/r6-t2-cuestionario-sin-claves-4.txt', 'utf8')
  const R6T3 = readFileSync('scripts/fixtures/materiales-reales/r6-t3-cuestionario-ampliado.txt', 'utf8')
  nivel0 = [clasif({ intencion_principal: 'conversacion_general', perfil_contenido: MATERIAL })]
  generado = R6T1; reparacionRuta = null; llamadasReparacion = []
  r = await enviar('Hazme un examen de matemáticas de fracciones para 4°, 15 reactivos de opción múltiple con cuatro opciones', { documentoReferente: undefined })
  const r6t1 = mensajeDeRespuesta(r.texto)?.texto ?? ''
  verificar(llamadasReparacion.length === 0 && auditarReactivos(r6t1).problemas.length === 0 && !/\/0\b|no, mejor/.test(r.texto) && sinMarcadoresDeOperacion(r.texto).trim() === r6t1.trim() && advertenciaMaterial(r6t1) === null && !r.texto.includes('[[RESIDUALES') && !mensajeDeRespuesta(r.texto)?.residuales
    && registro.some((l) => l.startsWith('[INTEGRIDAD] ruta=chat reparadas=3 residuales=0') && l.includes('estructura_ok=15/15') && l.includes('semantica_validada=0')),
    '13l. Ronda 6, T1: bloque duplicado, autocorrección y denominadores cero reparados por código ANTES del cálculo; R6 y R13 después; cero llamadas; nada provisional; lo visible = lo guardado')
  nivel0 = [clasif({ intencion_principal: 'conversacion_general', perfil_contenido: MATERIAL })]
  generado = R6T2; llamadasReparacion = []
  r = await enviar('Ahora hazme un cuestionario de opción múltiple de suma y resta de fracciones para 4°, 10 preguntas, sin respuestas', { documentoReferente: undefined })
  const r6t2 = mensajeDeRespuesta(r.texto)?.texto ?? ''
  verificar(r6t2.startsWith('📝 CUESTIONARIO') && !/\/0\b/.test(r6t2) && !/^\s*(?:respuesta(?:\s+correcta)?|clave)\s*:/im.test(r6t2) && llamadasReparacion.length === 0,
    '13m. Ronda 6, T2 (sin claves): «3/0» sustituido; sin claves agregadas; identidad CUESTIONARIO; cero llamadas')
  canonico = r6t2
  nivel0 = [clasif({ intencion_principal: 'editar_documento_activo', nivel_ejecucion: 4, relacion_documento_activo: 'modifica', perfil_contenido: MATERIAL })]
  generado = fragmentoNuevos(r6t2, R6T3); llamadasReparacion = []
  r = await enviar('Agrégale cinco preguntas más conservando las diez anteriores', { historial: [{ role: 'user', content: 'Hazme un cuestionario' }, { role: 'assistant', content: r6t2 }], documentoReferente: { id: 'msg-cuestionario-r6', texto: r6t2 } })
  const r6t3 = mensajeDeRespuesta(r.texto)?.texto ?? ''
  verificar(r6t3.startsWith('📝 CUESTIONARIO') && auditarReactivos(r6t3).reactivos === 15 && !/\/0\b/.test(r.texto) && r.versionDe === 'msg-cuestionario-r6' && (r.texto.match(/\[\[VERSION_DE:/g) ?? []).length === 1 && llamadasReparacion.length === 0,
    '13n. Ronda 6, T3 (anexo): lo anterior sale del canónico sin «3/0» y el «4/0» NUEVO se sustituye; una sola versión; identidad conservada; cero llamadas')
  canonico = ''
  delete process.env.CORRECCION_REPARACION
  nivel0 = [clasif({ intencion_principal: 'conversacion_general', perfil_contenido: MATERIAL })]
  generado = T1; reparacionRuta = null; llamadasReparacion = []
  r = await enviar('Hazme un examen de 8 preguntas de suma de fracciones para 5° de primaria', { documentoReferente: undefined })
  verificar(llamadasReparacion.length === 0 && (mensajeDeRespuesta(r.texto)?.texto ?? '').trim() === conGrado(agruparClavesDelExamen(T1) ?? T1, 5).trim() && !registro.some((l) => l.includes('[REPARACION]')), '13g. V3-B apagado: ninguna llamada de reparación (comportamiento de V3-A; el examen nuevo solo cambia a su estructura canónica con la clave del docente al final)')
  delete process.env.CORRECCION_DETERMINISTA
  nivel0 = [clasif({ intencion_principal: 'conversacion_general', perfil_contenido: MATERIAL })]
  generado = T1
  r = await enviar('Hazme un examen de 8 preguntas de suma de fracciones para 5° de primaria', { documentoReferente: undefined })
  verificar(r.texto.startsWith('📝 EXAMEN') && !r.texto.includes('[[LATIDO]]') && !r.texto.includes('[[RESIDUALES') && llamadasReparacion.length === 0 && !registro.some((l) => /\[(CORRECCION|REPARACION|INTEGRIDAD)\]/.test(l)), '13h. Ambos interruptores apagados: streaming y contenido como antes')
  reparacionRuta = null

  // 14. Verificación final: V4 fuera del camino crítico; avisos solo deterministas; continuidad de fuentes
  {
    const { extraerFuentesConfirmadas } = await import('../lib/asistente/textoFinalChat')
    const R7S = readFileSync('scripts/fixtures/materiales-reales/r7-t5-examen-estados-materia-6.txt', 'utf8')
    const R5S = readFileSync('scripts/fixtures/materiales-reales/r5-t5-examen-sistema-solar-5.txt', 'utf8')
    const T3R8 = readFileSync('scripts/fixtures/materiales-reales/r8-t3-examen-fracciones-equivalentes-4.txt', 'utf8')
    const T4R8 = readFileSync('scripts/fixtures/materiales-reales/r8-t4-examen-fracciones-ampliado.txt', 'utf8')
    const CIENCIA = { tipos: ['evaluacion_con_claves', 'tecnico_cientifico'], riesgo: 'alto' }
    const OPS = { tipos: ['operaciones_verificables', 'evaluacion_con_claves'], riesgo: 'alto' }
    process.env.CORRECCION_DETERMINISTA = '1'; process.env.CORRECCION_REPARACION = '1'; process.env.CORRECCION_SEMANTICA = '1'
    canonico = ''; reparacionRuta = null; contenidoCanonico = {}
    const pedir = async (texto: string, msg: string, perfil: unknown, extra: Record<string, unknown> = { documentoReferente: undefined }) => {
      nivel0 = [clasif({ intencion_principal: 'conversacion_general', perfil_contenido: perfil })]
      generado = texto; semanticaRuta = { reactivos: [], generales: [] }; llamadasSemantica = []
      return enviar(msg, extra)
    }
    r = await pedir(R7S, 'Hazme un examen de estados de la materia para 6°', CIENCIA)
    const m7 = mensajeDeRespuesta(r.texto)
    verificar(llamadasSemantica.length === 0 && m7?.texto.trim() === conGrado(R7S, 6).trim() && JSON.stringify(m7?.residuales) === JSON.stringify([{ reactivo: 7, defecto: 'texto_mezclado' }]) && !registro.some((l) => l.includes('[SEMANTICA]')),
      '14a. Con V4 activo, la entrega NO espera al verificador (ninguna llamada durante la solicitud); material intacto; aviso determinista texto_mezclado')
    r = await pedir(R5S, 'Hazme un examen del Sistema Solar para 5°', CIENCIA)
    verificar(llamadasSemantica.length === 0 && !mensajeDeRespuesta(r.texto)?.residuales && !r.texto.includes('afirmacion_dudosa'), '14b. Ningún aviso nace solo del juicio del modelo (sin afirmacion_dudosa)')
    r = await pedir(T4R8, 'Hazme un examen de fracciones equivalentes para 4°', OPS)
    const m14 = mensajeDeRespuesta(r.texto)
    verificar(JSON.stringify(m14?.residuales) === JSON.stringify([{ reactivo: 14, defecto: 'operacion_incorrecta' }]) && m14?.texto.trim() === conGrado(agruparClavesDelExamen(T4R8) ?? T4R8, 4).trim(),
      '14c. Ronda 8 R14: igualdades falsas → aviso determinista operacion_incorrecta, persistido con el mensaje; el texto no se reescribe')
    delete process.env.CORRECCION_SEMANTICA
    r = await pedir(R7S, 'Hazme un examen de estados de la materia para 6°', CIENCIA)
    verificar(JSON.stringify(mensajeDeRespuesta(r.texto)?.residuales) === JSON.stringify([{ reactivo: 7, defecto: 'texto_mezclado' }]), '14d. texto_mezclado ya no depende del interruptor semántico (control estructural)')
    // Continuidad de fuentes: ampliación que conserva T3 carácter por carácter.
    const FUENTE = { tipo: 'acervo', identidad: 'ref:sep:programa-sintetico-fase-4', autoridad: 'curricular', titulo: 'Programa sintético de la Fase 4 — SEP', url: 'https://www.gob.mx/sep', pagina: 12, ciclo: null, edicionAnterior: false, nota: 'p. 12', consultadoEn: '2026-12-22T00:00:00Z' }
    canonico = T3R8; contenidoCanonico = { fuentesConfirmadas: [FUENTE] }
    const editar = async (generadoEdicion: string, msg = 'Agrega cinco reactivos de comprensión y conserva intactos los diez anteriores') => {
      nivel0 = [clasif({ intencion_principal: 'editar_documento_activo', nivel_ejecucion: 4, relacion_documento_activo: 'modifica', perfil_contenido: OPS })]
      generado = generadoEdicion
      return enviar(msg, { historial: [{ role: 'user', content: 'Hazme un examen' }, { role: 'assistant', content: T3R8 }], documentoReferente: { id: 'msg-fracciones', texto: T3R8 } })
    }
    // Fragmento (anexo): reactivos 11–15 y la sección de puntaje del T4 real.
    const fragmentoDe = (completo: string, existentes: number) => {
      const ini = completo.search(new RegExp(`^(?:SECCI[ÓO]N [A-Z][^\\n]*\\n+)?${existentes + 1}\\. `, 'm'))
      const p = completo.indexOf('📊 PUNTAJE')
      return `@@REACTIVOS_NUEVOS@@\n${completo.slice(ini, p).trim()}\n@@PUNTAJE@@\n${completo.slice(p).trim()}\n`
    }
    r = await editar(fragmentoDe(T4R8, 10))
    const heredadas = extraerFuentesConfirmadas(r.texto).fuentesConfirmadas ?? []
    verificar(r.versionDe === 'msg-fracciones' && heredadas.length === 1 && (heredadas[0] as { heredada?: boolean }).heredada === true && (heredadas[0] as { identidad?: string }).identidad === FUENTE.identidad
      && registro.some((l) => l.startsWith('[FUENTES] ruta=edicion herencia=si heredadas=1')),
      '14e. Ampliación que conserva todo el contenido anterior: la fuente verificada se conserva como HEREDADA sin que el generador la vuelva a citar')
    r = await editar(T4R8.replace(/\n2\. [\s\S]*?(?=\n3\. )/, '\n'), 'Quita la pregunta 2 y agrega cinco reactivos')
    verificar(!(extraerFuentesConfirmadas(r.texto).fuentesConfirmadas ?? []).length && registro.some((l) => l.includes('[FUENTES] ruta=edicion herencia=no motivo=contenido_no_conservado')),
      '14f. Si se quitó contenido anterior no se hereda nada (política segura)')
    canonico = ''; contenidoCanonico = {}
    delete process.env.CORRECCION_DETERMINISTA; delete process.env.CORRECCION_REPARACION
    semanticaRuta = null
  }

  // 15. Ampliación por anexo con ensamblado determinista
  {
    const { extraerFuentesConfirmadas } = await import('../lib/asistente/textoFinalChat')
    const F = (n: string) => readFileSync(`scripts/fixtures/materiales-reales/${n}`, 'utf8')
    const T2 = F('r9-t2-examen-fracciones-equivalentes-4.txt')
    const T3 = F('r9-t3-examen-fracciones-ampliado.txt')
    const OPS = { tipos: ['operaciones_verificables', 'evaluacion_con_claves'], riesgo: 'alto' }
    const MSG9 = 'Agrega cinco preguntas más de comprensión conceptual sobre fracciones equivalentes, conserva intactas las diez preguntas anteriores, incluye cuatro opciones por cada pregunta nueva, sus respuestas correctas y explicaciones. Actualiza el puntaje total del examen.'
    process.env.CORRECCION_DETERMINISTA = '1'; process.env.CORRECCION_REPARACION = '1'
    const FUENTE = { tipo: 'acervo', identidad: 'ref:sep:programa-sintetico-fase-4', autoridad: 'curricular', titulo: 'Programa sintético de la Fase 4 — SEP', url: 'https://www.gob.mx/sep', pagina: null, ciclo: null, edicionAnterior: false, nota: null, consultadoEn: '2026-12-22T00:00:00Z' }
    const ampliar = async (base: string, fragmento: string, msg: string) => {
      canonico = base; contenidoCanonico = { fuentesConfirmadas: [FUENTE] }; llamadasReparacion = []; reparacionRuta = null
      nivel0 = [clasif({ intencion_principal: 'editar_documento_activo', nivel_ejecucion: 4, relacion_documento_activo: 'modifica', perfil_contenido: OPS })]
      generado = fragmento
      return enviar(msg, { historial: [{ role: 'user', content: 'Hazme un examen' }, { role: 'assistant', content: base }], documentoReferente: { id: 'msg-base', texto: base } })
    }
    const ini = T3.search(/^SECCIÓN C/m)
    const p = T3.indexOf('📊 PUNTAJE')
    const fragmento9 = `@@REACTIVOS_NUEVOS@@\n${T3.slice(ini, p).trim()}\n@@PUNTAJE@@\n${T3.slice(p).trim()}\n`
    r = await ampliar(T2, fragmento9, MSG9)
    const m9 = mensajeDeRespuesta(r.texto)
    const generaciones = llamadas.filter((c) => c.stream).length
    verificar(r.mensajeGenerado.includes('@@REACTIVOS_NUEVOS@@') && r.mensajeGenerado.includes('numerados del 11 al 15') && r.mensajeGenerado.includes('@@PUNTAJE@@') && !r.mensajeGenerado.includes('Devuelve el documento COMPLETO') && generaciones === 1,
      '15a. Ronda 9 (T2 → T3, intercalada): el generador recibe el prompt de anexo (solo lo nuevo: reactivos 11–15 y puntaje), una sola generación')
    verificar(m9?.texto.trim() === T3.trim() && !m9!.texto.includes('@@') && r.versionDe === 'msg-base' && registro.some((l) => l.startsWith('[ANEXO] ensamblado modo=intercalada existentes=10 nuevos=5 puntaje=sustituido')),
      '15b. El documento COMPLETO ensamblado (idéntico byte a byte al T3 real) es el mensaje y la versión nueva del referente; el fragmento nunca se entrega')
    const her = extraerFuentesConfirmadas(r.texto).fuentesConfirmadas ?? []
    verificar(her.length === 1 && (her[0] as { heredada?: boolean }).heredada === true && !m9!.residuales && llamadasReparacion.length === 0,
      '15c. Fuentes anteriores heredadas (contenido conservado por construcción); residuales revalidados (ninguno); sin llamadas de reparación')
    // Anexo con claves INTERCALADAS en la ruta completa: reactivo y explicación del docente, literal.
    {
      process.env.CORRECCION_SEMANTICA = '1'
      const M15 = 'Agrega esta pregunta tal cual, sin modificarla, y actualiza el puntaje:\n¿Qué fracción es equivalente a 1/2?\na) 2/4\nb) 1/3\nc) 2/3\nd) 3/5\nRespuesta correcta: a\nExplicación: 2/4 es equivalente porque 1 × 2 = 2 y 2 × 2 = 4.'
      const PUNTAJE11 = '📊 PUNTAJE\nCada reactivo correcto vale 1 punto.\nTotal: 11 puntos\n10-11 puntos: Excelente\n8-9 puntos: Bueno\n6-7 puntos: Suficiente\n0-5 puntos: Necesita reforzamiento'
      const fr15 = `@@REACTIVOS_NUEVOS@@\n11. ¿Qué fracción representa la mitad de un entero?\na) 1/2\nb) 1/3\nc) 2/3\nd) 3/5\n\nRespuesta correcta: a\nExplicación: La mitad de un entero se escribe 1/2.\n@@PUNTAJE@@\n${PUNTAJE11}\n`
      llamadasRevision = []; revisionRuta = () => ({ reactivos: [{ numero: 11, veredicto: 'corregir', motivo: 'explicacion_incorrecta', zonas: [{ id: 'R11', contenido: 'x' }] }] })
      canonico = T2; contenidoCanonico = { fuentesConfirmadas: [FUENTE] }; llamadasReparacion = []; reparacionRuta = null
      nivel0 = [clasif({ intencion_principal: 'editar_documento_activo', nivel_ejecucion: 4, relacion_documento_activo: 'modifica', perfil_contenido: OPS, alcance_edicion: { cambios: [{ operacion: 'agregar', objetivo: ['documento'], cantidad: 1 }] } })]
      generado = fr15
      r = await enviar(M15, { historial: [{ role: 'user', content: 'Hazme un examen' }, { role: 'assistant', content: T2 }], documentoReferente: { id: 'msg-base', texto: T2 } })
      const m15 = mensajeDeRespuesta(r.texto)?.texto ?? ''
      const reg15 = [...registro]
      verificar(r.versionDe === 'msg-base' && m15.startsWith(T2.slice(0, T2.indexOf('📊 PUNTAJE')).trimEnd())
        && m15.includes('11. ¿Qué fracción es equivalente a 1/2?\na) 2/4\nb) 1/3\nc) 2/3\nd) 3/5\n\nRespuesta correcta: a\nExplicación: 2/4 es equivalente porque 1 × 2 = 2 y 2 × 2 = 4.') && !m15.includes('mitad de un entero')
        && m15.includes('Total: 11 puntos') && !llamadasRevision.length && reg15.some((l) => l.startsWith('[ANEXO] ensamblado modo=intercalada existentes=10 nuevos=1'))
        && reg15.some((l) => l.startsWith('[DOCENTE] ruta=anexo reactivos=1 aplicados=11 incompatibles=-') && l.includes('literal=si')),
        '15d. Anexo con claves INTERCALADAS (ruta completa, fixture real de la ronda 9): el reactivo, la respuesta y la EXPLICACIÓN del docente sustituyen a lo generado con el formato del documento («Explicación:»); literal: la revisión no puede tocarlos (ni se llama); lo anterior byte a byte')
      revisionRuta = null; delete process.env.CORRECCION_SEMANTICA
    }
    // Agrupada, con defectos en lo conservado: no se corrigen; lo nuevo sí.
    const SUMA = F('actividad-suma-fracciones-con-errores.txt')
    const frSuma = '@@REACTIVOS_NUEVOS@@\n7. ¿Cuánto es 1/2 + 1/4?\na) 2/6\nb) 3/4\nc) 2/4\nd) 1/8\n\n8. ¿Cuánto es 1/5 + 3/10?\na) 4/15\nb) 1/2\nc) 4/10\nd) 3/10\n@@CLAVES_NUEVAS@@\n7 — a) 2/6\n8 — b) 1/2\n'
    r = await ampliar(SUMA, frSuma, 'Agrégale 2 ejercicios')
    const ms = mensajeDeRespuesta(r.texto)
    const final = ms?.texto ?? ''
    verificar(final.startsWith(SUMA.slice(0, SUMA.indexOf('🔑')).trimEnd()) && final.includes('6 — b) 4/6 (equivalente a 2/3)\n7 — b) 3/4\n8 — b) 1/2') && final.includes('5 — c) 7/12') && final.indexOf('8. ¿Cuánto') < final.indexOf('🔑')
      && JSON.stringify(ms?.residuales) === JSON.stringify([{ reactivo: 2, defecto: 'multiples_correctas' }, { reactivo: 5, defecto: 'clave_incorrecta' }, { reactivo: 6, defecto: 'multiples_correctas' }]) && llamadasReparacion.length === 0 && r.versionDe === 'msg-base',
      '15d. Agrupada: reactivos y claves en su sección; la clave incorrecta NUEVA (7) se corrige; los defectos de lo conservado (2, 5, 6) NO se tocan y quedan revalidados como residuales')
    // Fallos: sin reintento, documento vigente intacto, sin versión.
    r = await ampliar(T2, T3, MSG9)
    const fallo1 = mensajeDeRespuesta(r.texto)?.texto ?? ''
    const unaGeneracion = llamadas.filter((c) => c.stream).length === 1
    r = await ampliar(T2, fragmento9.replace(/\n15\. [\s\S]*?(?=\n📊|\n@@)/, '\n'), MSG9)
    verificar(fallo1.startsWith('No pude agregar los reactivos') && unaGeneracion && !mensajeDeRespuesta(r.texto)?.texto.includes('11.') && !r.versionDe && registro.some((l) => l.startsWith('[ANEXO] rechazado motivo=cantidad:4')),
      '15e. Generación que reescribe todo o trae 4 de 5 reactivos: se rechaza sin reintento, el documento vigente se conserva y no hay versión ni fragmento guardado')
    // Ronda 12: escala que empieza en 1 → se normaliza; incoherencia no
    // resoluble → entrega con advertencia (nunca rechazo por puntaje).
    const R12 = F('r12-t1-examen-escala-desde-uno-4.txt')
    const MSG12 = 'Agrega cinco preguntas más de comprensión conceptual sobre fracciones equivalentes, conserva intactas las diez preguntas anteriores, incluye cuatro opciones por cada pregunta nueva, sus respuestas correctas y explicaciones. Actualiza el puntaje total y la escala de desempeño.'
    const n12 = Array.from({ length: 5 }, (_, i) => `${11 + i}. ¿Cuál de estas fracciones es equivalente a ${i + 1}/${2 * (i + 1) + 1}?\na) ${2 * (i + 1)}/${4 * (i + 1) + 2}\nb) 1/9\nc) 2/9\nd) 8/9`).join('\n\n')
    const k12 = Array.from({ length: 5 }, (_, i) => `${11 + i}. Respuesta correcta: a\nSe multiplican numerador y denominador por 2 y se obtiene una fracción equivalente.`).join('\n\n')
    const pun12 = (medio: string) => `📊 PUNTAJE Y ESCALA DE DESEMPEÑO\nCada reactivo correcto vale 1 punto. Puntaje máximo: 15 puntos.\n\n14-15 puntos: Excelente — El alumno comprende y aplica con solidez el concepto de fracciones equivalentes.\n11-13 puntos: Bueno — El alumno domina el tema con algunos errores menores.\n${medio} puntos: En desarrollo — El alumno muestra comprensión parcial; se recomienda reforzar con material concreto y gráfico.\n1-7 puntos: Necesita apoyo — El alumno requiere intervención docente directa para afianzar el concepto de equivalencia.`
    r = await ampliar(R12, `@@REACTIVOS_NUEVOS@@\n${n12}\n@@CLAVES_NUEVAS@@\n${k12}\n@@PUNTAJE@@\n${pun12('8-10')}\n`, MSG12)
    const m12 = mensajeDeRespuesta(r.texto)
    verificar(r.versionDe === 'msg-base' && m12!.texto.includes('0-7 puntos: Necesita apoyo') && !m12!.residuales && m12!.texto.startsWith(R12.slice(0, R12.indexOf('📊'))) && registro.some((l) => /^\[ANEXO\] ensamblado .*escala=0-7,8-10,11-13,14-15 .*normalizacion=escala_desde_cero .*decision=ensamblado /.test(l)),
      '15g. Ronda 12: la ampliación se ensambla; el límite inferior de la escala pasa de 1 a 0; sin advertencias; telemetría numérica de la lectura y la normalización')
    r = await ampliar(R12, `@@REACTIVOS_NUEVOS@@\n${n12}\n@@CLAVES_NUEVAS@@\n${k12}\n@@PUNTAJE@@\n${pun12('9-10')}\n`, MSG12)
    const m12b = mensajeDeRespuesta(r.texto)
    verificar(r.versionDe === 'msg-base' && (m12b?.residuales ?? []).map((x) => `${x.reactivo}.${x.defecto}`).sort().join() === 'null.escala_con_huecos,null.escala_incompleta' && m12b!.texto.includes('1-7 puntos: Necesita apoyo') && m12b!.texto.includes('9-10 puntos: En desarrollo') && registro.some((l) => l.includes('decision=ensamblado_con_advertencia')),
      '15h. Escala con un hueco interno (no resoluble sin inventar): no se normaliza nada; se entrega el documento completo con sus residuales (hueco e inicio en 1) y su advertencia; nunca se descarta el trabajo válido')
    // Ronda 13: total en las instrucciones → anexo (no edición completa);
    // el servidor actualiza solo esa cifra; fuentes heredadas; versión.
    const R13 = F('r13-t1-examen-total-en-instrucciones-4.txt')
    const n13 = Array.from({ length: 5 }, (_, i) => `${11 + i}. ¿Qué significa que dos fracciones sean equivalentes en el caso ${i + 1}?\n\na) Que tienen el mismo numerador\nb) Que representan la misma parte del entero\nc) Que tienen el mismo denominador\nd) Que suman un entero\n\nRespuesta correcta: b\nExplicación: Dos fracciones equivalentes representan la misma parte del entero aunque se escriban distinto.`).join('\n\n')
    const sec13 = R13.slice(R13.indexOf('📊')).replace('Total: 10 puntos', 'Total: 15 puntos').replace('9 — 10 puntos', '14 — 15 puntos').replace('7 — 8 puntos', '11 — 13 puntos').replace('5 — 6 puntos', '8 — 10 puntos').replace('0 — 4 puntos', '0 — 7 puntos')
    r = await ampliar(R13, `@@REACTIVOS_NUEVOS@@\nPARTE 3 — COMPRENSIÓN CONCEPTUAL (AMPLIACIÓN)\n\n${n13}\n@@PUNTAJE@@\n${sec13}\n`, MSG12)
    const m13 = mensajeDeRespuesta(r.texto)
    const her13 = extraerFuentesConfirmadas(r.texto).fuentesConfirmadas ?? []
    verificar(r.mensajeGenerado.includes('@@REACTIVOS_NUEVOS@@') && r.versionDe === 'msg-base' && m13!.texto.includes('Valor: 1 punto por pregunta. Total: 15 puntos.') && m13!.texto.startsWith(R13.slice(0, R13.indexOf('Total: 10'))) && !m13!.residuales
      && her13.length === 1 && (her13[0] as { heredada?: boolean }).heredada === true && registro.some((l) => /^\[ANEXO\] plan .*referencias_total=1/.test(l)) && registro.some((l) => /^\[ANEXO\] ensamblado .*referencias_total=1 referencias_cantidad=0 actualizadas=1 .*decision=ensamblado /.test(l)),
      '15i. Ronda 13: con el total en las instrucciones va por anexo; el servidor lo actualiza a 15 (solo esa cifra); versión, fuentes heredadas y sin residuales')
    r = await ampliar(R13.replace('Total: 10 puntos.', 'Total: 12 puntos.'), T3, MSG12)
    verificar(r.mensajeGenerado.includes('Devuelve el documento COMPLETO') && registro.some((l) => l.startsWith('[ANEXO] sin_plan motivo=total_contradictorio solicitados=5')),
      '15j. Total contradictorio en las instrucciones: edición completa de siempre, con el motivo registrado')
    // Ronda 14: cantidad declarada en las instrucciones → anexo; el servidor
    // actualiza cantidad y total (mismo mecanismo de referencias).
    const R14 = F('r14-t1-examen-cantidad-en-instrucciones-4.txt')
    const MSG14 = 'Agrega cinco preguntas más de comprensión conceptual sobre fracciones equivalentes. Conserva intactas las diez preguntas anteriores, incluyendo su numeración, opciones, respuestas y explicaciones. Agrega las nuevas al final, con cuatro opciones por pregunta, sus respuestas correctas y explicaciones. Actualiza la cantidad de preguntas, el puntaje total y la escala de desempeño.'
    const sec14 = R14.slice(R14.indexOf('📊')).replace('Puntaje total: 10 puntos', 'Puntaje total: 15 puntos').replace('9 - 10 puntos', '14 - 15 puntos').replace('7 - 8 puntos', '11 - 13 puntos').replace('5 - 6 puntos', '8 - 10 puntos').replace('0 - 4 puntos', '0 - 7 puntos')
    r = await ampliar(R14, `@@REACTIVOS_NUEVOS@@\nPARTE C — COMPRENSIÓN CONCEPTUAL AVANZADA\n\n${n13}\n@@PUNTAJE@@\n${sec14}\n`, MSG14)
    const m14 = mensajeDeRespuesta(r.texto)
    const her14 = extraerFuentesConfirmadas(r.texto).fuentesConfirmadas ?? []
    verificar(r.mensajeGenerado.includes('@@REACTIVOS_NUEVOS@@') && r.versionDe === 'msg-base' && m14!.texto.includes('El examen consta de 15 preguntas de opción múltiple. Cada pregunta vale 1 punto. Puntaje total: 15 puntos.')
      && m14!.texto.includes(R14.slice(R14.indexOf('PARTE A'), R14.indexOf('📊')).trim()) && !m14!.residuales && her14.length === 1 && (her14[0] as { heredada?: boolean }).heredada === true
      && registro.some((l) => /^\[ANEXO\] plan .*referencias_total=1 referencias_cantidad=1$/.test(l)) && registro.some((l) => /^\[ANEXO\] ensamblado .*referencias_total=1 referencias_cantidad=1 actualizadas=2 .*decision=ensamblado /.test(l)),
      '15k. Ronda 14: con la cantidad en las instrucciones va por anexo; el servidor actualiza «10 preguntas» y el total a 15; los diez originales intactos; versión, fuentes heredadas y sin residuales')
    // Ronda 15: claves agrupadas «c — 12/16», cantidad y total en frase
    // natural («El puntaje total es de 10 puntos») → anexo agrupado real.
    const R15 = F('r15-t1-examen-claves-agrupadas-total-en-frase-4.txt')
    const T15b = F('r15-t2-ampliado-claves-agrupadas.txt')
    const rb15 = reactivosDe(T15b)
    const ini15 = T15b.lastIndexOf('\n\n', rb15[10].inicio - 3) + 2
    const fin15 = T15b.indexOf('\n📊 PUNTAJE')
    const clave15 = T15b.indexOf('\n11. Respuesta correcta:') + 1
    const pun15 = T15b.slice(fin15 + 1, T15b.indexOf('\n✅ CLAVE')).trim()
    r = await ampliar(R15, `@@REACTIVOS_NUEVOS@@\n${T15b.slice(ini15, fin15).trim()}\n@@CLAVES_NUEVAS@@\n${T15b.slice(clave15).trim()}\n@@PUNTAJE@@\n${pun15}\n`, MSG14)
    const m15 = mensajeDeRespuesta(r.texto)
    const her15 = extraerFuentesConfirmadas(r.texto).fuentesConfirmadas ?? []
    verificar(r.mensajeGenerado.includes('@@REACTIVOS_NUEVOS@@') && r.versionDe === 'msg-base' && m15!.texto === T15b && !m15!.residuales && her15.length === 1 && (her15[0] as { heredada?: boolean }).heredada === true
      && registro.some((l) => /^\[ANEXO\] plan modo=agrupada .*referencias_total=1 referencias_cantidad=1$/.test(l)) && registro.some((l) => /^\[ANEXO\] ensamblado modo=agrupada .*referencias_total=1 referencias_cantidad=1 actualizadas=2 .*decision=ensamblado /.test(l)),
      '15n. Ronda 15: claves agrupadas con «letra — valor» y total en frase natural van por ANEXO agrupado; el documento entregado es idéntico a la ampliación real; versión, fuente heredada y sin residuales')
    // Protección de conservación en la edición completa (el anexo no aplica).
    const T14b = F('r14-t2-edicion-completa-r9-alterado.txt')
    const PARCIAL = 'El examen consta de 10 preguntas de opción múltiple: cinco de comprensión conceptual y cinco de cálculo.'
    const R14p = R14.replace('El examen consta de 10 preguntas de opción múltiple.', PARCIAL)
    r = await ampliar(R14p, T14b.replace('El examen consta de 15 preguntas de opción múltiple.', PARCIAL.replace('10', '15')), MSG14)
    const m14b = mensajeDeRespuesta(r.texto)
    const her14b = extraerFuentesConfirmadas(r.texto).fuentesConfirmadas ?? []
    verificar(r.mensajeGenerado.includes('Devuelve el documento COMPLETO') && registro.some((l) => l.startsWith('[ANEXO] sin_plan motivo=cantidad_parcial solicitados=5')) && r.versionDe === 'msg-base'
      && m14b!.texto.includes('9. ¿Cuál de las siguientes pares') && !m14b!.texto.includes('9. ¿Cuál de los siguientes pares') && m14b!.texto.includes('15. Una receta') && her14b.length === 1 && (her14b[0] as { heredada?: boolean }).heredada === true
      && registro.some((l) => l === '[CONSERVACION] ruta=edicion etapa=generado conservado=no restaurados=9 decision=restaurado'),
      '15l. Edición completa con «conserva intactas»: el R9 alterado en silencio (real, ronda 14) se restaura desde el documento canónico; lo nuevo se conserva; versión y fuentes heredadas')
    const R13b = R13.replace('Total: 10 puntos.', 'Total: 12 puntos.')
    r = await ampliar(R13b, F('r13-t2-edicion-completa-renumerada.txt'), MSG12)
    verificar((mensajeDeRespuesta(r.texto)?.texto ?? '').startsWith('No pude aplicar el cambio sin modificar el contenido que pediste conservar') && !r.versionDe
      && registro.some((l) => l === '[CONSERVACION] ruta=edicion etapa=generado conservado=no restaurados=- decision=documento_vigente'),
      '15m. Edición completa que renumeró los originales (real, ronda 13) sin correspondencia demostrable: documento vigente intacto, sin versión ni reintento')
    // ---------- Edición PARCIAL (alcance de Nivel0 + fragmentos simulados) ----------
    const parcial = async (base: string, fragmentos: string, msg: string, alcance: unknown) => {
      canonico = base; contenidoCanonico = { fuentesConfirmadas: [FUENTE] }; llamadasReparacion = []; reparacionRuta = null
      nivel0 = [clasif({ intencion_principal: 'editar_documento_activo', nivel_ejecucion: 4, relacion_documento_activo: 'modifica', perfil_contenido: OPS, alcance_edicion: alcance })]
      generado = fragmentos
      const res = await enviar(msg, { historial: [{ role: 'user', content: 'Hazme un examen' }, { role: 'assistant', content: base }], documentoReferente: { id: 'msg-base', texto: base } })
      return { ...res, generaciones: llamadas.filter((c) => c.stream).length, mensaje: mensajeDeRespuesta(res.texto), fuentes: extraerFuentesConfirmadas(res.texto).fuentesConfirmadas ?? [] }
    }
    const esperado = (base: string, alcance: { cambios: never[] } | Record<string, unknown>, fr: string | null) => {
      const d = edicion.planificarEdicion(base, alcance as never)
      if (d.via !== 'parches') return null
      const z = fr === null ? { fragmentos: {} } : edicion.separarZonas(fr, d.plan)
      if ('motivo' in z) return null
      const x = edicion.ensamblarEdicion(base, d.plan, z.fragmentos)
      return 'texto' in x ? x.texto : null
    }
    const heredada = (f: unknown[]) => f.length === 1 && (f[0] as { heredada?: boolean }).heredada === true
    // Determinista: mover (sin generación; contenido idéntico → fuentes heredadas).
    const MOVER = { cambios: [{ operacion: 'mover', objetivo: ['R9'], destino: { antesDe: 'R6' } }] }
    let x = await parcial(R14, 'NO DEBE USARSE', 'Pasa la pregunta 9 antes de la 6', MOVER)
    verificar(x.generaciones === 0 && x.mensaje?.texto === esperado(R14, MOVER, null) && x.versionDe === 'msg-base' && heredada(x.fuentes) && registro.some((l) => l.startsWith('[EDICION] via=parches cambios=mover:R9 parches=')) && registro.some((l) => l.startsWith('[EDICION] ensamblado zonas=-')),
      '16a. Operación determinista (mover R9 antes de R6): CERO llamadas de generación; documento completo renumerado; versión; fuentes heredadas (contenido idéntico)')
    const CI = F('r4-t2-cuestionario-multiplicacion-6.txt')
    const QUITAR = { cambios: [{ operacion: 'eliminar', objetivo: ['R2'] }] }
    x = await parcial(CI, 'NO DEBE USARSE', 'Quita la pregunta 2', QUITAR)
    verificar(x.generaciones === 0 && x.mensaje?.texto.trimEnd() === esperado(CI, QUITAR, null)?.trimEnd() && reactivosDe(x.mensaje!.texto).length === 5 && x.versionDe === 'msg-base' && !x.fuentes.length && registro.includes('[FUENTES] ruta=parcial herencia=no motivo=contenido_modificado')
      && (x.mensaje?.residuales ?? []).some((y) => y.reactivo === 5 && y.defecto === 'multiples_correctas'),
      '16b. Eliminar R2 (determinista): sin generación; versión; NO hereda fuentes (contenido eliminado); el defecto preexistente (ahora R5) queda como residual, sin corregirse')
    // Sustitución de un reactivo intercalado: solo su zona se genera.
    const R7N = '7. ¿Cuál es una fracción equivalente a 2/3 con denominador 12?\n\na) 4/12\nb) 6/12\nc) 8/12\nd) 9/12\n\nRespuesta correcta: c\nExplicación: Se multiplica numerador y denominador de 2/3 por 4: 2×4 = 8 y 3×4 = 12, obteniendo 8/12.'
    const SUST7 = { cambios: [{ operacion: 'sustituir', objetivo: ['R7'] }] }
    x = await parcial(R14, `@@ZONA:R7@@\n${R7N}`, 'Cambia la pregunta 7', SUST7)
    verificar(x.generaciones === 1 && x.mensajeGenerado.includes('@@ZONA:R7@@') && !x.mensajeGenerado.includes('¿Qué son las fracciones equivalentes?') && !esEdicion(x.mensajeGenerado) && x.mensajeGenerado.includes('Tema: Fracciones equivalentes')
      && x.mensaje?.texto === esperado(R14, SUST7, `@@ZONA:R7@@\n${R7N}`) && !x.texto.includes('@@ZONA') && x.versionDe === 'msg-base' && !x.fuentes.length,
      '16c. Sustituir R7 (intercalado): UNA generación con solo su zona y el encabezado (nunca el documento completo); el fragmento nunca se muestra; documento completo y versión; sin herencia de fuentes')
    const R15b = F('r15-t1-examen-claves-agrupadas-total-en-frase-4.txt')
    const FR15 = '@@ZONA:R7@@\n7. ¿Qué fracción equivalente a 2/3 tiene denominador 12?\n\na) 4/12\nb) 6/12\nc) 8/12\nd) 9/12\n@@ZONA:R7.clave@@\n7. Respuesta correcta: c — 8/12\nSe multiplica numerador y denominador de 2/3 por 4: 2×4=8 y 3×4=12.'
    x = await parcial(R15b, FR15, 'Cambia la pregunta 7', SUST7)
    verificar(x.generaciones === 1 && x.mensajeGenerado.includes('@@ZONA:R7.clave@@') && x.mensaje?.texto === esperado(R15b, SUST7, FR15) && x.versionDe === 'msg-base',
      '16d. Sustituir R7 con clave agrupada: su reactivo y su clave al final, en la misma generación')
    const VARIOS = { cambios: [{ operacion: 'reformular', objetivo: ['R3', 'R5'] }] }
    const R3N = '3. ¿Por qué número se puede dividir numerador y denominador de 6/9 para obtener una fracción equivalente más simple?\n\na) 2\nb) 3\nc) 4\nd) 5\n\nRespuesta correcta: b\nExplicación: 6 y 9 son múltiplos de 3: 6÷3 = 2 y 9÷3 = 3, obteniendo 2/3.'
    const u5 = edicion.mapaDelDocumento(R14).unidades.find((u) => u.id === 'R5')!
    const R5N = R14.slice(u5.inicio, u5.fin).replace('En una barra dividida en 8 partes iguales se sombrean 4.', 'Una cinta se divide en 12 partes iguales y se colorean 6.')
    x = await parcial(R14, `@@ZONA:R3@@\n${R3N}\n@@ZONA:R5@@\n${R5N}`, 'Haz más difíciles las preguntas 3 y 5', VARIOS)
    verificar(x.generaciones === 1 && x.mensaje?.texto === esperado(R14, VARIOS, `@@ZONA:R3@@\n${R3N}\n@@ZONA:R5@@\n${R5N}`) && x.versionDe === 'msg-base',
      '16e. Varios reactivos (R3 y R5) en UNA sola generación')
    const p4 = (edicion.planificarEdicion(R14, { cambios: [{ operacion: 'eliminar', objetivo: ['R4'] }] }) as { plan: { generar: { inicio: number; fin: number }[] } }).plan
    const escala9 = R14.slice(p4.generar[0].inicio, p4.generar[0].fin).replace('Puntaje total: 10 puntos', 'Puntaje total: 9 puntos').replace('9 - 10 puntos', '8 - 9 puntos').replace('7 - 8 puntos', '6 - 7 puntos').replace('5 - 6 puntos', '4 - 5 puntos').replace('0 - 4 puntos', '0 - 3 puntos')
    const ELIM = { cambios: [{ operacion: 'eliminar', objetivo: ['R4'] }] }
    x = await parcial(R14, `@@ZONA:S7+S8@@\n${escala9}`, 'Elimina la pregunta 4', ELIM)
    verificar(x.generaciones === 1 && x.mensajeGenerado.includes('@@ZONA:S7+S8@@') && x.mensajeGenerado.includes('9 reactivos') && x.mensaje?.texto === esperado(R14, ELIM, `@@ZONA:S7+S8@@\n${escala9}`) && reactivosDe(x.mensaje!.texto).length === 9 && x.mensaje!.texto.includes('consta de 9 preguntas') && x.versionDe === 'msg-base',
      '16f. Eliminar R4 con escala no transformable: UNA generación SOLO de la escala; renumeración, cantidad y total deterministas; versión')
    const u3 = edicion.mapaDelDocumento(R14).unidades.find((u) => u.id === 'S3')!
    const INSTR = { cambios: [{ operacion: 'reformular', objetivo: ['S3'] }] }
    const instr = 'Lee con calma cada pregunta y marca la letra de la opción correcta. El examen consta de 10 preguntas de opción múltiple. Cada pregunta vale 1 punto. Puntaje total: 10 puntos.'
    x = await parcial(R14, `@@ZONA:S3@@\n${instr}`, 'Mejora únicamente las instrucciones', INSTR)
    verificar(x.generaciones === 1 && x.mensaje?.texto === R14.replace(R14.slice(R14.indexOf('\n', u3.inicio) + 1, u3.fin), instr) && x.versionDe === 'msg-base',
      '16g. Mejorar únicamente las instrucciones: solo su contenido cambia (título y todo lo demás idénticos)')
    // Ambigüedad, inexistencia y fragmentos defectuosos: nunca edición completa.
    x = await parcial(R14, 'NO DEBE USARSE', 'Cambia la pregunta 17', { cambios: [{ operacion: 'sustituir', objetivo: ['R17'] }] })
    const ambigua = await parcial(R14, 'NO DEBE USARSE', 'Arregla la que está mal', { cambios: [] })
    verificar(x.generaciones === 0 && x.texto.startsWith('No encontré la pregunta 17 en el documento. El documento tiene 10 preguntas.') && !x.versionDe
      && ambigua.generaciones === 0 && ambigua.texto.startsWith('¿Qué parte del documento quieres cambiar?') && !ambigua.versionDe && !esEdicion(ambigua.mensajeGenerado),
      '16h. Objetivo inexistente o ambiguo: aclaración indispensable SIN modelo; documento vigente, sin versión; nunca edición completa')
    const fallos16: [string, string][] = [['incompleto', `@@ZONA:R3@@\n${R3N}`], ['duplicado', `@@ZONA:R3@@\n${R3N}\n@@ZONA:R3@@\n${R3N}\n@@ZONA:R5@@\n${R5N}`], ['fuera', `@@ZONA:R3@@\n${R3N}\n@@ZONA:R5@@\n${R5N}\n@@ZONA:R6@@\nX`], ['reactivo_de_mas', `@@ZONA:R3@@\n${R3N}\n\n4. ¿Otra?\n\na) 1\nb) 2\nc) 3\nd) 4\n\nRespuesta correcta: a\nExplicación: Una pregunta que nadie pidió en este lugar.\n@@ZONA:R5@@\n${R5N}`]]
    let todosRechazados = true
    for (const [, fr] of fallos16) {
      const y = await parcial(R14, fr, 'Haz más difíciles las preguntas 3 y 5', VARIOS)
      todosRechazados &&= y.generaciones === 1 && (y.mensaje?.texto ?? '').startsWith('No pude aplicar ese cambio sin arriesgar el resto del documento') && !y.versionDe && !y.texto.includes('@@ZONA')
    }
    verificar(todosRechazados && registro.some((l) => l.startsWith('[EDICION] rechazado')), '16i. Fragmentos incompletos, duplicados, fuera del alcance o con contenido de más: documento vigente, sin versión, sin reintento ni edición completa')
    x = await parcial(R14, T3, 'Hazlo para tercer grado', { cambios: [{ operacion: 'reformular', objetivo: ['documento'] }] })
    verificar(esEdicion(x.mensajeGenerado) && registro.includes('[EDICION] via=completa'), '16j. Solicitud explícitamente global: edición completa existente')
    x = await parcial(R14, '@@REACTIVOS_NUEVOS@@\nX', MSG14, { cambios: [{ operacion: 'agregar', objetivo: ['documento'], cantidad: 5 }] })
    verificar(x.mensajeGenerado.includes('@@REACTIVOS_NUEVOS@@') && !registro.some((l) => l.startsWith('[EDICION]')), '16k. Compatibilidad: un pedido de ampliación sigue por el anexo existente (tiene prioridad sobre el alcance)')
    // Alcance omitido o mal formado: aclaración, nunca edición completa.
    const omitido = await parcial(R14, T3, 'Cambia eso', null)
    const registroOmitido = [...registro]
    const malFormado = await parcial(R14, T3, 'Cambia eso', { cambios: [{ operacion: 'reescribir', objetivo: ['la siete'] }] })
    verificar(omitido.generaciones === 0 && omitido.texto.startsWith('¿Quieres que cambie todo el documento o solo una parte?') && !omitido.versionDe && registroOmitido.some((l) => l.startsWith('[EDICION] via=aclaracion motivo=alcance_omitido'))
      && malFormado.generaciones === 0 && malFormado.texto.startsWith('¿Qué parte del documento quieres cambiar?') && !malFormado.versionDe,
      '16l. Nivel0 omite el alcance (o lo da mal formado): aclaración indispensable sin modelo; nunca una edición completa silenciosa')
    // Corrección y reparación limitadas a la zona: el defecto de R8 (clave
    // incorrecta calculable) NO se corrige al sustituir R7; queda como residual.
    const MAL15 = R15b.replace('8. Respuesta correcta: b — 1/2', '8. Respuesta correcta: a — 1/4')
    const FR7MAL = FR15.replace('7. Respuesta correcta: c — 8/12', '7. Respuesta correcta: b — 6/12')
    x = await parcial(MAL15, FR7MAL, 'Cambia la pregunta 7', SUST7)
    const fin = x.mensaje?.texto ?? ''
    verificar(x.generaciones === 1 && fin.includes('8. Respuesta correcta: a — 1/4') && fin.includes('7. Respuesta correcta: c — 8/12') && (x.mensaje?.residuales ?? []).some((y) => y.reactivo === 8 && y.defecto === 'clave_incorrecta') && !(x.mensaje?.residuales ?? []).some((y) => y.reactivo === 7) && x.versionDe === 'msg-base',
      '16m. V3-A solo sobre la zona: la clave incorrecta GENERADA en R7 se corrige (conservando su formato); el defecto preexistente de R8 no se toca y queda como residual')
    // Ronda 16 (real): «Cambia únicamente la pregunta 7 … Actualiza su
    // respuesta correcta y explicación» → Nivel0 nombra R7 y R7.clave.
    const R16 = F('r16-t1-examen-claves-agrupadas-pregunta-mayusculas-4.txt')
    const M16 = 'Cambia únicamente la pregunta 7 por un problema de fracciones equivalentes relacionado con el reparto de pizzas. Actualiza su respuesta correcta y explicación. Conserva todo lo demás exactamente igual.'
    const R7P = '7. Ana y Beto compraron dos pizzas del mismo tamaño. Ana comió 2/4 de la suya y Beto 1/2 de la otra. ¿Qué pareja de fracciones representa la misma cantidad de pizza?\n\na) 2/4 y 1/2\nb) 2/4 y 1/3\nc) 1/2 y 3/4\nd) 2/4 y 3/8'
    const K7P = 'PREGUNTA 7 — Respuesta correcta: a) 2/4 y 1/2\nAl dividir numerador y denominador de 2/4 entre 2 se obtiene 1/2: 2÷2 = 1 y 4÷2 = 2. Ana y Beto comieron la misma cantidad de pizza.'
    const m16 = edicion.mapaDelDocumento(R16)
    const z7 = m16.unidades.find((u) => u.id === 'R7')!.zonas!
    const esperado16 = R16.slice(0, z7[0].inicio) + R7P + R16.slice(z7[0].fin, z7[1].inicio) + K7P + R16.slice(z7[1].fin)
    x = await parcial(R16, `@@ZONA:R7@@\n${R7P}\n@@ZONA:R7.clave@@\n${K7P}`, M16, { cambios: [{ operacion: 'sustituir', objetivo: ['R7'] }, { operacion: 'sustituir', objetivo: ['R7.clave'] }] })
    const f16 = x.mensaje?.texto ?? ''
    const sinR7 = (t: string) => { const m = edicion.mapaDelDocumento(t); const z = m.unidades.find((u) => u.id === 'R7')!.zonas!; return t.slice(0, z[0].inicio) + t.slice(z[0].fin, z[1].inicio) + t.slice(z[1].fin) }
    verificar(x.generaciones === 1 && x.mensajeGenerado.includes('@@ZONA:R7@@') && x.mensajeGenerado.includes('@@ZONA:R7.clave@@') && !esEdicion(x.mensajeGenerado) && x.mensajeGenerado.includes(M16)
      && f16 === esperado16 && sinR7(f16) === sinR7(R16) && f16.includes(R7P) && f16.includes(K7P) && x.versionDe === 'msg-base' && !x.texto.includes('@@ZONA')
      && registro.some((l) => l === '[NIVEL0] alcance=sustituir:R7|sustituir:R7.clave') && registro.some((l) => l.startsWith('[EDICION] via=parches cambios=sustituir:R7 fusionados=R7.clave→R7')),
      '16n. Ronda 16 real: R7 + R7.clave se fusionan; UNA generación solo de R7 y su clave (con la instrucción completa); R7 y su respuesta actualizados; los otros nueve reactivos con sus explicaciones, propósito, instrucciones, puntaje y escala idénticos; versión nueva; sin regeneración completa')
    // Ronda 16 (11:18, real): eliminar R4 mencionando renumeración, puntaje y
    // escala → la eliminación con sus dependencias (una sola generación: la escala).
    const V2 = F('r16-t3-version-r3-r5-base-eliminacion-4.txt')
    const M18 = 'Elimina únicamente la pregunta 4 y su respuesta con explicación. Renumera las preguntas restantes y sus claves, ajusta el puntaje total a 9 puntos y actualiza la escala de desempeño. Conserva exactamente igual el contenido de las demás preguntas, respuestas, explicaciones, propósito e instrucciones.'
    const REAL18 = { cambios: [{ operacion: 'eliminar', objetivo: ['R4'] }, { operacion: 'sustituir', objetivo: ['S4'] }, { operacion: 'sustituir', objetivo: ['S5'] }, { operacion: 'sustituir', objetivo: ['S6'] }] }
    const p18 = (edicion.planificarEdicion(V2, REAL18 as never, null, { conservacionExplicita: true }) as { plan: { generar: { inicio: number; fin: number; unidad: string }[] } }).plan
    const escala18 = V2.slice(p18.generar[0].inicio, p18.generar[0].fin).replace('Puntaje total: 10 puntos.', 'Puntaje total: 9 puntos.').replace('9 – 10 puntos', '8 – 9 puntos').replace('7 – 8 puntos', '6 – 7 puntos').replace('5 – 6 puntos', '4 – 5 puntos').replace('0 – 4 puntos', '0 – 3 puntos')
    const FR18 = `@@ZONA:${p18.generar[0].unidad}@@\n${escala18}`
    x = await parcial(V2, FR18, M18, REAL18)
    const f18 = x.mensaje?.texto ?? ''
    verificar(x.generaciones === 1 && x.mensajeGenerado.includes('@@ZONA:S5+S6@@') && !x.mensajeGenerado.includes('@@ZONA:S4') && !x.mensajeGenerado.includes('@@ZONA:R') && !esEdicion(x.mensajeGenerado)
      && f18.trimEnd() === (() => { const d = edicion.planificarEdicion(V2, REAL18 as never, null, { conservacionExplicita: true }); if (d.via !== 'parches') return null; const z = edicion.separarZonas(FR18, d.plan); if ('motivo' in z) return null; const y = edicion.ensamblarEdicion(V2, d.plan, z.fragmentos); return 'texto' in y ? y.texto.trimEnd() : null })() && reactivosDe(f18).length === 9 && f18.includes('Puntaje total: 9 puntos.') && x.versionDe === 'msg-base' && !x.texto.includes('@@ZONA')
      && registro.some((l) => l.startsWith('[EDICION] via=parches cambios=eliminar:R4 dependencias_mencionadas=S4(renumeracion),S5(puntaje),S6(puntaje)')),
      '16o. Ronda 16 real (eliminar R4 con renumeración, puntaje y escala mencionados): sin aclaración; UNA generación SOLO de la escala; 9 reactivos renumerados; versión nueva; nada más regenerado')
    x = await parcial(V2, 'NO DEBE USARSE', 'Elimina la pregunta 4, renumera y cambia el puntaje y la escala', REAL18)
    verificar(x.generaciones === 0 && x.texto.startsWith('Puedo hacer ese cambio y ajustar automáticamente la numeración, el puntaje y la escala') && !x.versionDe && registro.some((l) => l.startsWith('[EDICION] via=aclaracion motivo=dependencia_o_contenido')),
      '16q. El mismo alcance SIN conservación explícita en el mensaje: no se puede distinguir ajuste de cambio de contenido → aclaración específica, sin generación ni versión')
    x = await parcial(V2, 'NO DEBE USARSE', 'Elimina la pregunta 4 y deja el total en 10 puntos', { cambios: [{ operacion: 'eliminar', objetivo: ['R4'], total: 10 }] })
    verificar(x.generaciones === 0 && x.texto.startsWith('Pediste un total de 10 puntos, pero con 9 preguntas de 1 punto cada una el total es 9.') && !x.versionDe,
      '16p. Puntaje explícito incompatible: aviso breve con ambas cifras, sin generación ni versión (documento vigente)')
    // Total explícito en la ampliación que tiene prioridad (regla anterior):
    // misma comprobación canónica antes de confirmar el anexo.
    const AMPLIA = 'Agrega cinco preguntas más de comprensión conceptual sobre fracciones equivalentes, conserva intactas las diez preguntas anteriores e incluye sus respuestas y explicaciones.'
    x = await parcial(R14, 'NO DEBE USARSE', `${AMPLIA} Deja un puntaje total de 20 puntos.`, { cambios: [{ operacion: 'agregar', objetivo: ['documento'], cantidad: 5 }] })
    const viaMensaje = x
    x = await parcial(R14, 'NO DEBE USARSE', AMPLIA, { cambios: [{ operacion: 'agregar', objetivo: ['documento'], cantidad: 5, total: 20 }] })
    const viaNivel0 = x
    x = await parcial(R14, '@@REACTIVOS_NUEVOS@@\nX', `${AMPLIA} Deja un puntaje total de 15 puntos.`, { cambios: [{ operacion: 'agregar', objetivo: ['documento'], cantidad: 5, total: 15 }] })
    verificar(viaMensaje.generaciones === 0 && viaMensaje.texto.startsWith('Pediste un total de 20 puntos, pero con 15 preguntas de 1 punto cada una el total es 15.') && !viaMensaje.versionDe
      && viaNivel0.generaciones === 1 && !viaNivel0.texto.startsWith('Pediste un total')
      && x.generaciones === 1 && x.mensajeGenerado.includes('@@REACTIVOS_NUEVOS@@') && x.mensajeGenerado.includes('PUNTAJE CANÓNICO: 15 reactivos × 1 punto = 15 puntos (puntaje bruto máximo).'),
      '16r. Ampliación por la regla con prioridad: un total pedido en el MENSAJE (20 con 15 preguntas de 1 punto heredadas) conserva el documento y pide aclaración, sin generar ni versionar; un «total» que solo escribió Nivel0 y no aparece en el mensaje no decide; uno compatible (15) sigue por el anexo con el puntaje canónico en la instrucción')
    // ---------- Autoridad del docente en modificaciones explícitas (ronda 23 real) ----------
    {
      const B23 = readFileSync('scripts/fixtures/ediciones/r23-t2-anexo-literal-3x4.txt', 'utf8')
      const M23 = 'Corrige únicamente la opción c) de la pregunta 8 para que sea 15 en lugar de 12. Conserva intactos el enunciado, las demás opciones, la respuesta correcta, la explicación, las siete preguntas anteriores y todo el resto del examen.'
      const R8op = { cambios: [{ operacion: 'corregir', objetivo: ['R8'], aspectos: ['opciones'] }] }
      const t3 = await parcial(B23, 'NO DEBE USARSE', M23, R8op)
      const reg3 = [...registro]
      verificar(t3.versionDe === 'msg-base' && t3.generaciones === 0 && t3.mensaje?.texto === B23.replace('c) 12\nd) 16', 'c) 15\nd) 16') && !t3.mensaje?.residuales
        && reg3.some((l) => l.startsWith('[DOCENTE] modificaciones solicitadas=1 destinos=r8.opcion.c')) && reg3.some((l) => l.startsWith('[DOCENTE] modificaciones solicitadas=1 verificar=0 ausentes=0 aplicadas=1 rechazadas=0 reparaciones_automaticas=0')),
        '17aa. T3 REAL (ronda 23): «que sea 15 en lugar de 12» → exactamente c) 15; el resto byte a byte; los dos residuales de R8 desaparecen; sin generación ni reparación automática; telemetría sin contenido')
      const clave = await parcial(B23, 'NO DEBE USARSE', 'Haz que la respuesta correcta de la pregunta 8 sea b.', { cambios: [{ operacion: 'corregir', objetivo: ['R8'], aspectos: ['clave'] }] })
      const tClave = clave.mensaje?.texto ?? ''
      verificar(clave.versionDe === 'msg-base' && clave.generaciones === 0 && tClave === B23.replace('8. Respuesta correcta: a) 12', '8. Respuesta correcta: b) 14') && (clave.mensaje?.residuales ?? []).some((x) => x.reactivo === 8),
        '17ab. Cambio explícito de la CLAVE (b): se aplica tal cual aunque deje un defecto comprobado; el aviso del reactivo 8 queda visible; nada más cambia')
      const cifra = await parcial(B23, 'NO DEBE USARSE', 'En la pregunta 8, cambia «3 × 4» por «3 × 5».', { cambios: [{ operacion: 'corregir', objetivo: ['R8'], aspectos: ['enunciado'] }] })
      const expl = await parcial(B23, 'NO DEBE USARSE', 'Sustituye la explicación de la pregunta 8 por: «Tres grupos de cuatro elementos son doce.»', { cambios: [{ operacion: 'corregir', objetivo: ['R8'], aspectos: ['explicacion'] }] })
      verificar(cifra.generaciones === 0 && cifra.mensaje?.texto === B23.replace('8. ¿Cuánto es 3 × 4?', '8. ¿Cuánto es 3 × 5?') && (cifra.mensaje?.residuales ?? []).some((x) => x.reactivo === 8)
        && expl.generaciones === 0 && expl.mensaje?.texto === B23.replace('Multiplicar 3 por 4 da como resultado 12.', 'Tres grupos de cuatro elementos son doce.'),
        '17ac. Cifra dentro del ENUNCIADO («3 × 4» → «3 × 5», con su aviso de defecto) y sustitución de la EXPLICACIÓN: deterministas, exactas y sin generación')
      const igual = await parcial(B23, 'NO DEBE USARSE', 'Cambia la opción c) de la pregunta 8 por 12.', R8op)
      verificar(igual.generaciones === 0 && !igual.versionDe && igual.mensaje?.texto === 'El documento ya incluía eso, así que lo dejé igual.' && !igual.texto.includes('c) 7'),
        '17ad. Un valor explícito igual al vigente («la c) debe ser 12») queda PROTEGIDO: la reparación automática no elige otro valor; sin cambios, sin versión nueva y lo dice')
      const amb = await parcial(B23, 'NO DEBE USARSE', 'Cambia 12 por 15.', R8op)
      const amb2 = await parcial(B23, 'NO DEBE USARSE', 'Cambia la opción z) de la pregunta 8 para que sea 15.', R8op)
      verificar([amb, amb2].every((x) => !x.versionDe && x.generaciones === 0 && x.texto.startsWith('No pude identificar con seguridad qué parte quieres cambiar o cuál es el valor nuevo')),
        '17ae. Destino o valor no inequívocos («cambia 12 por 15» con varios 12; una opción inexistente): aclaración indispensable, sin versión ni generación')
      const abierta = await parcial(B23, 'NO DEBE USARSE', 'Corrige la opción c de la pregunta 8.', R8op)
      const regA = [...registro]
      verificar(abierta.versionDe === 'msg-base' && !(abierta.mensaje?.texto ?? '').includes('c) 12\nd) 16') && !regA.some((l) => l.startsWith('[DOCENTE] modificaciones')) && !abierta.mensaje?.residuales,
        '17af. Corrección ABIERTA (sin valor impuesto): el docente delega la decisión; la reparación existente resuelve el defecto como siempre')
      // Instrucciones COMBINADAS: ampliación + modificación explícita → una operación, una versión.
      const puntaje10 = `📊 PUNTAJE\nCada reactivo vale 1.5 puntos.\nPuntaje bruto máximo: 15 puntos (10 × 1.5)\nCalificación sobre 10: puntos obtenidos × 10 ÷ 15\n\nTabla de conversión orientativa:\n${Array.from({ length: 11 }, (_, i) => 10 - i).map((a) => `${a} ${a === 1 ? 'acierto' : 'aciertos'} → ${a}.0`).join('\n')}`
      const frag = `@@REACTIVOS_NUEVOS@@\n9. ¿Qué forma el vapor de agua al enfriarse en el cielo?\n\na) Nubes\nb) Piedras\nc) Arena\nd) Hojas\n\n10. ¿Cómo se llama el agua que corre sobre el suelo?\n\na) Evaporación\nb) Escorrentía\nc) Fusión\nd) Sublimación\n@@CLAVES_NUEVAS@@\n9. Respuesta correcta: a) Nubes\nEl vapor se enfría y se condensa en gotitas que forman las nubes.\n\n10. Respuesta correcta: b) Escorrentía\nEl agua que corre sobre la superficie hacia ríos y lagos se llama escorrentía.\n@@PUNTAJE@@\n${puntaje10}`
      const Mc = 'Agrega dos preguntas al final y cambia la opción d de la pregunta 3 por «Solo como rocío».'
      const comb = await parcial(B23, frag, Mc, { cambios: [{ operacion: 'agregar', objetivo: ['documento'], cantidad: 2 }] })
      const regC = [...registro]
      const tc = comb.mensaje?.texto ?? ''
      const esperadoBase = B23.replace('d) Solo como granizo', 'd) Solo como rocío')
      verificar(comb.versionDe === 'msg-base' && comb.generaciones === 1 && tc.includes('d) Solo como rocío') && !tc.includes('d) Solo como granizo') && tc.includes('10. ¿Cómo se llama el agua que corre sobre el suelo?')
        && tc.startsWith(esperadoBase.slice(0, esperadoBase.indexOf('📊 PUNTAJE')).trimEnd()) && tc.includes(esperadoBase.slice(esperadoBase.indexOf('🔑'), esperadoBase.length).trimEnd())
        && (comb.mensaje?.residuales ?? []).map((x) => `${x.reactivo}:${x.defecto}`).sort().join() === '8:multiples_correctas,8:opciones_equivalentes'
        && regC.some((l) => l.includes('[DOCENTE] ruta=anexo modificaciones solicitadas=1 destinos=r3.opcion.d combinada=si')) && regC.some((l) => l.startsWith('[DOCENTE] ruta=anexo modificaciones solicitadas=1 aplicadas=1 rechazadas=0')),
        '17ag. Instrucción COMBINADA («agrega dos preguntas y cambia la opción d de la 3»): la modificación se aplica como parche sobre la base del anexo, que solo genera lo nuevo; una generación, una consolidación, una versión; lo demás byte a byte; residuales del resultado final')
      const combMal = await parcial(B23, frag, 'Agrega dos preguntas al final y cambia el propósito por «Repasar el ciclo del agua».', { cambios: [{ operacion: 'agregar', objetivo: ['documento'], cantidad: 2 }] })
      verificar(!combMal.versionDe && combMal.generaciones === 0 && combMal.texto.startsWith('No pude aplicar con seguridad el cambio que indicaste tal como lo pediste'),
        '17ah. Combinada con una parte que no puede ejecutarse por fragmentos (destino descriptivo): no se entrega una operación incompleta; documento anterior intacto, sin versión ni generación')
      const multi = await parcial(B23, 'NO DEBE USARSE', 'Cambia «12» por «15» en todas las opciones de la pregunta 8.', R8op)
      const tm = multi.mensaje?.texto ?? ''
      verificar(multi.versionDe === 'msg-base' && multi.generaciones === 0 && tm === B23.replace('a) 12\nb) 14\nc) 12', 'a) 15\nb) 14\nc) 15').replace('8. Respuesta correcta: a) 12', '8. Respuesta correcta: a) 15'),
        '17ai. Sustitución MÚLTIPLE pedida («en todas las opciones de la pregunta 8»): las dos opciones y el texto citado en la clave; explicación, enunciado y lo demás intactos; sin generación')
      // Título propio: determinista, literal, combinable con una ampliación.
      const tit = await parcial(B23, 'NO DEBE USARSE', 'Cambia el título por «Evaluación del ciclo del agua».', { cambios: [{ operacion: 'sustituir', objetivo: ['S1'] }] })
      const lit = await parcial(B23, 'NO DEBE USARSE', 'Cambia el título por «EVALUACIÓN del ciclo · 3°A».', { cambios: [{ operacion: 'sustituir', objetivo: ['S1'] }] })
      const combT = await parcial(B23, frag, 'Agrega dos preguntas al final y cambia el título por «Repaso del ciclo del agua».', { cambios: [{ operacion: 'agregar', objetivo: ['documento'], cantidad: 2 }] })
      const tct = combT.mensaje?.texto ?? ''
      verificar(tit.versionDe === 'msg-base' && tit.generaciones === 0 && tit.mensaje?.texto === B23.replace(/^📝 EXAMEN/, '📝 EXAMEN · Evaluación del ciclo del agua')
        && !!lit.mensaje?.texto?.startsWith('📝 EXAMEN · EVALUACIÓN del ciclo · 3°A\n')
        && combT.versionDe === 'msg-base' && combT.generaciones === 1 && tct.startsWith('📝 EXAMEN · Repaso del ciclo del agua\n') && tct.includes('10. ¿Cómo se llama el agua que corre sobre el suelo?') && tct.includes(B23.slice(B23.indexOf('\n'), B23.indexOf('📊 PUNTAJE')).trimEnd()),
        '17aj. TÍTULO propio: cambio determinista sin generación (el tipo EXAMEN se conserva: «📝 EXAMEN · …»); escritura literal exacta; combinado con una ampliación en UNA versión, lo demás byte a byte')
      // ---------- Ronda 24 REAL: autoridad por defecto y modelo de puntaje conservado ----------
      const B24 = readFileSync('scripts/fixtures/ediciones/r24-t1-viaje-gota-titulo.txt', 'utf8'), R24 = readFileSync('scripts/fixtures/ediciones/r24-t2-anexo-real-c7-escala.txt', 'utf8')
      const M24 = 'Agrega al final exactamente la siguiente pregunta:\n\n¿Cuánto es 3 × 4?\n\na) 12\nb) 14\nc) 12\nd) 16\n\nRespuesta correcta: a)\nExplicación: Multiplicar 3 por 4 da como resultado 12.\n\nConserva intactas las cinco preguntas anteriores, sus respuestas, explicaciones y el título. Mantén el valor de 2 puntos por pregunta y actualiza el puntaje total.'
      // Lo que escribió el generador real: c) 12, la explicación ampliada y una conversión sobre 10 no pedida.
      const puntajeReal = R24.slice(R24.indexOf('📊 PUNTAJE'), R24.indexOf('🔑')).trim()
      const gen24 = `@@REACTIVOS_NUEVOS@@\n___ 6. ¿Cuánto es 3 × 4?\n\na) 12\nb) 14\nc) 12\nd) 16\n@@CLAVES_NUEVAS@@\nPregunta 6 — Respuesta correcta: a) 12\nMultiplicar 3 por 4 da como resultado 12, ya que la multiplicación es una suma repetida: 3 + 3 + 3 + 3 = 12. Las opciones b), c) y d) no corresponden al resultado de esta operación.\n@@PUNTAJE@@\n${puntajeReal}`
      const alc24 = { cambios: [{ operacion: 'agregar', objetivo: ['documento'], cantidad: 1, total: 12 }] }
      const caso24 = async (m: string) => { const x = await parcial(B24, gen24, m, alc24); return { x, t: x.mensaje?.texto ?? '', reg: [...registro], res: (x.mensaje?.residuales ?? []).map((y) => `${y.reactivo}:${y.defecto}`).sort().join() } }
      const k1 = await caso24(M24)
      const r6 = (t: string) => t.slice(t.indexOf('6. ¿Cuánto es 3 × 4?'), t.indexOf('6. ¿Cuánto es 3 × 4?') + 60)
      const previas = B24.slice(0, B24.indexOf('📊 PUNTAJE')).trimEnd()
      verificar(k1.x.versionDe === 'msg-base' && k1.x.generaciones === 1 && r6(k1.t).includes('a) 12\nb) 14\nc) 12\nd) 16') && k1.t.trimEnd().endsWith('Pregunta 6 — Respuesta correcta: a) 12\nMultiplicar 3 por 4 da como resultado 12.') && !k1.t.includes('suma repetida')
        && k1.res === '6:multiples_correctas,6:opciones_equivalentes' && k1.t.includes('Total de reactivos: 6') && k1.t.includes('Puntaje máximo: 12 puntos') && !/sobre 10/i.test(k1.t)
        && k1.t.startsWith(previas) && k1.t.startsWith('📝 EXAMEN · El viaje de una gota\n') && k1.reg.some((l) => l.startsWith('[DOCENTE] proteccion ruta=anexo protegidos=6 autorizacion=no literal=si')) && k1.reg.some((l) => l.startsWith('[ANEXO] puntaje determinista')),
        '17ak. Ronda 24 REAL: c) 12 y la explicación EXACTA del docente («Respuesta correcta: a)» ya no se confunde con una opción); avisos de opciones iguales y dos respuestas correctas; total 12 por actualización determinista, SIN la conversión sobre 10 que inventó el generador; título, 5 reactivos previos e identidad intactos; una versión')
      const k2 = await caso24(M24.replace('Agrega al final exactamente la siguiente pregunta:', 'Agrega al final la siguiente pregunta:'))
      verificar(r6(k2.t).includes('c) 12') && k2.res === '6:multiples_correctas,6:opciones_equivalentes' && k2.reg.some((l) => l.startsWith('[DOCENTE] proteccion ruta=anexo protegidos=6 autorizacion=no literal=no')) && !k2.reg.some((l) => l.includes('r6.programatica')),
        '17al. AUTORIDAD POR DEFECTO: sin «exactamente» ni «tal cual», el contenido dictado tampoco se repara (c) 12 y sus avisos), y la reparación ni siquiera se ejecuta sobre él')
      const k3 = await caso24(M24.replace('Agrega al final exactamente la siguiente pregunta:', 'Agrega al final la siguiente pregunta y corrige cualquier defecto que tenga:'))
      verificar(!r6(k3.t).includes('c) 12') && !k3.res.includes('6:') && k3.reg.some((l) => l.startsWith('[DOCENTE] proteccion ruta=anexo protegidos=- autorizacion=zona')),
        '17am. Con AUTORIZACIÓN expresa de corregir lo dictado, la reparación existente sí corrige el defecto (y ya no hay aviso)')
      // Ampliación con escala previa: se conserva y recalcula; si el generador la quita, rechazo seguro.
      const fragSinTabla = frag.replace(/@@PUNTAJE@@[\s\S]*$/, '@@PUNTAJE@@\n📊 PUNTAJE\nCada reactivo vale 1.5 puntos.\nPuntaje bruto máximo: 15 puntos (10 × 1.5)')
      const sinTabla = await parcial(B23, fragSinTabla, 'Agrega dos preguntas al final sobre el ciclo del agua.', { cambios: [{ operacion: 'agregar', objetivo: ['documento'], cantidad: 2 }] })
      const regSinTabla = [...registro]
      const conTabla = await parcial(B23, frag, 'Agrega dos preguntas al final sobre el ciclo del agua.', { cambios: [{ operacion: 'agregar', objetivo: ['documento'], cantidad: 2 }] })
      verificar(!sinTabla.versionDe && regSinTabla.some((l) => l.startsWith('[ANEXO] puntaje_modelo_no_conservado conceptos=') && l.includes('formula') && l.includes('tabla')) && conTabla.versionDe === 'msg-base' && (conTabla.mensaje?.texto ?? '').includes('Calificación sobre 10: puntos obtenidos × 10 ÷ 15') && (conTabla.mensaje?.texto ?? '').includes('10 aciertos → 10.0'),
        '17an. Ampliación CON escala previa: se conserva y se recalcula (sobre 10 con 15 puntos y su tabla); si la sección generada QUITA la escala o la tabla sin que se pidiera, rechazo seguro sin versión')
      // ---------- Ronda 24, prueba 3 REAL: modificación + ampliación coordinadas ----------
      const V7 = readFileSync('scripts/fixtures/ediciones/r24-t2b-siete-reactivos-con-nota.txt', 'utf8')
      const M3 = 'Cambia únicamente la opción c) de la pregunta 7 para que sea 15 en lugar de 12, y agrega dos preguntas más sobre el ciclo del agua al final.\n\nConserva intacto todo lo demás, incluido el título. Actualiza el puntaje total.'
      const conValores = (x = {}) => ({ cambios: [{ operacion: 'corregir', objetivo: ['R7'], aspecto: 'opciones', opcion: 'c', valor_anterior: '12', valor_nuevo: '15', ...x }, { operacion: 'agregar', objetivo: ['documento'], cantidad: 2 }] })
      // Generador: dos reactivos nuevos y un puntaje regenerado con una nota al maestro (no debe llegar al material).
      const gen7 = `@@REACTIVOS_NUEVOS@@\n___ 8. ¿Qué forma el vapor de agua al enfriarse?\n\na) Nubes\nb) Piedras\nc) Arena\nd) Hojas\n\n___ 9. ¿Cómo se llama el agua que cae de las nubes?\n\na) Evaporación\nb) Precipitación\nc) Fusión\nd) Sublimación\n@@CLAVES_NUEVAS@@\nPregunta 8 — Respuesta correcta: a) Nubes\nEl vapor se condensa en gotitas que forman las nubes.\n\nPregunta 9 — Respuesta correcta: b) Precipitación\nEl agua que cae de las nubes se llama precipitación.\n@@PUNTAJE@@\n📊 PUNTAJE\nCada reactivo correcto vale 2 puntos.\nTotal de reactivos: 9\nPuntaje máximo: 18 puntos\n\nConversión a calificación sobre 10:\nCalificación = (aciertos × 10) ÷ 9\n\n---\n\nMaestro, revisé las preguntas nuevas y te sugiero revisar la redacción de la 8.`
      const corrida = async (m: string, alc: unknown) => { const x = await parcial(V7, gen7, m, alc); return { x, t: x.mensaje?.texto ?? '', reg: [...registro], res: (x.mensaje?.residuales ?? []).map((y) => `${y.reactivo}:${y.defecto}`).sort().join() } }
      const p3 = await corrida(M3, conValores())
      const r7 = (t: string) => t.slice(t.indexOf('___ 7. ¿Cuánto es 3 × 4?'), t.indexOf('___ 7. ¿Cuánto es 3 × 4?') + 62)
      const esperado7 = V7.replace('a) 12\nb) 14\nc) 12\nd) 16', 'a) 12\nb) 14\nc) 15\nd) 16')
      verificar(p3.x.versionDe === 'msg-base' && p3.x.generaciones === 1 && r7(p3.t).includes('a) 12\nb) 14\nc) 15\nd) 16') && reactivosDe(p3.t).length === 9
        && p3.t.includes('Total de reactivos: 9') && p3.t.includes('Puntaje máximo: 18 puntos') && p3.t.includes('Calificación = (aciertos × 10) ÷ 9') && !p3.t.includes('te sugiero revisar') && !p3.t.includes('Maestro, noté')
        && !p3.res.includes('7:') && p3.t.startsWith(esperado7.slice(0, esperado7.indexOf('📊 PUNTAJE')).trimEnd()) && p3.t.startsWith('📝 EXAMEN · El viaje de una gota\n')
        && p3.t.includes(esperado7.slice(esperado7.indexOf('🔑'), esperado7.length).trimEnd()) && p3.reg.some((l) => l.startsWith('[DOCENTE] origen=nivel0 modificaciones=1 respaldo=ambigua_ignorada:valor_anterior')) && p3.reg.some((l) => l.startsWith('[ANEXO] puntaje determinista')),
        '17ao. Ronda 24, prueba 3 REAL («…sea 15 en lugar de 12, y agrega dos preguntas…»): la operación de Nivel0 respaldada se ejecuta aunque el lector de respaldo se confunda con la cláusula coordinada; c) 15, nueve reactivos, 18 puntos y la fórmula recalculada (÷ 9) de forma DETERMINISTA; la nota que el generador añadió no llega al material y la que había quedado dentro del puntaje en la prueba 2 sale al actualizarlo; los avisos de R7 desaparecen; título, resto y claves anteriores intactos; una generación y una versión')
      const inv = await corrida('Agrega dos preguntas más sobre el ciclo del agua al final y cambia la opción c) de la pregunta 7 para que sea 15 en lugar de 12. Conserva intacto todo lo demás.', conValores())
      const sinValores = await corrida('Agrega dos preguntas más sobre el ciclo del agua al final y cambia la opción c) de la pregunta 7 para que sea 15 en lugar de 12. Conserva intacto todo lo demás.', { cambios: [{ operacion: 'corregir', objetivo: ['R7'], aspecto: 'opciones' }, { operacion: 'agregar', objetivo: ['documento'], cantidad: 2 }] })
      verificar([inv, sinValores].every((y) => y.x.versionDe === 'msg-base' && r7(y.t).includes('c) 15') && reactivosDe(y.t).length === 9 && y.t.includes('Puntaje máximo: 18 puntos')),
        '17ap. Orden invertido (ampliación primero): mismo resultado; sin valores de Nivel0, el lector de respaldo resuelve la misma petición')
      const contra = await corrida(M3.replace('en lugar de 12', 'en lugar de 13'), conValores({ valor_anterior: '13' }))
      verificar(!contra.x.versionDe && contra.x.generaciones === 0 && contra.reg.some((l) => l.startsWith('[DOCENTE] origen=nivel0 contradiccion=valor_anterior')),
        '17aq. Contradicción REAL (el valor anterior 13 no está en la opción c) del documento): aclaración, sin generación ni versión')
      // Sección que exige regeneración (tabla) con una nota al maestro: rechazo seguro.
      const fragNota = frag.replace('10 aciertos → 10.0', '10 aciertos → 10.0\n\nMaestro, te recomiendo revisar la tabla.')
      const nota = await parcial(B23, fragNota, 'Agrega dos preguntas al final sobre el ciclo del agua.', { cambios: [{ operacion: 'agregar', objetivo: ['documento'], cantidad: 2 }] })
      verificar(!nota.versionDe && registro.some((l) => l.startsWith('[ANEXO] puntaje_contenido_ajeno renglones=1')),
        '17ar. Sección de puntaje regenerada (con tabla) que incluye una nota al maestro: no es material de puntaje → rechazo seguro, sin versión (sin listas de frases: estructura del puntaje vigente)')
      // ---------- Anclas de evidencia en las rutas reales de edición ----------
      {
        const { renglonesDe, normalizarRenglon } = await import('../lib/acervo/anclas')
        const { extraerFuentesConfirmadas } = await import('../lib/asistente/textoFinalChat')
        const linea = (t: string, ini: string) => t.split('\n').find((l) => l.startsWith(ini))!
        const hu = (t: string, ini: string) => renglonesDe(t).find((r) => r.visible === normalizarRenglon(linea(t, ini)))!.huella!
        const VS = V7.replace(/\n---\n\nMaestro[^\n]*\n/, '\n')
        const hR1 = hu(V7, '___ 1.'), hK2 = hu(V7, 'Cuando el vapor de agua caliente'), hR3 = hu(V7, '___ 3.'), hR5 = hu(V7, '___ 5.'), hMax = hu(V7, 'Puntaje máximo')
        const FA = (anclas: string[] | undefined, x: Record<string, unknown> = {}) => ({ tipo: 'acervo', identidad: 'edu:sep:nuestros-saberes-3', autoridad: 'factual', titulo: 'Nuestros saberes — SEP', url: 'https://conocetuslibros.sep.gob.mx/x.pdf#page=99', pagina: 99, ciclo: null, edicionAnterior: false, nota: 'p. 99', consultadoEn: '2026-12-24T12:00:00.000Z', ...(anclas ? { anclas } : {}), ...x })
        const conFuentes = async (fuentes: unknown[], base: string, fragmentos: string, msg: string, alcance: unknown) => {
          canonico = base; contenidoCanonico = { fuentesConfirmadas: fuentes }; llamadasReparacion = []; reparacionRuta = null
          nivel0 = [clasif({ intencion_principal: 'editar_documento_activo', nivel_ejecucion: 4, relacion_documento_activo: 'modifica', perfil_contenido: OPS, alcance_edicion: alcance })]
          generado = fragmentos
          const res = await enviar(msg, { historial: [{ role: 'user', content: 'Hazme un examen' }, { role: 'assistant', content: base }], documentoReferente: { id: 'msg-base', texto: base } })
          return { ...res, generaciones: llamadas.filter((c) => c.stream).length, mensaje: mensajeDeRespuesta(res.texto), fuentes: (extraerFuentesConfirmadas(res.texto).fuentesConfirmadas ?? []) as { identidad?: string; heredada?: boolean; anclas?: string[] }[], reg: [...registro] }
        }
        const lineaAnclas = (reg: string[]) => reg.find((l) => l.startsWith('[FUENTES] ruta=') && l.includes('herencia=anclas')) ?? ''
        // Edición LOCALIZADA (explicación de R2, zona regenerada).
        const loc = await conFuentes([FA([hR1, hK2])], V7, '@@ZONA:R2.clave@@\nPregunta 2 — Respuesta correcta: b) Condensación\nAl subir, el vapor de agua se enfría y se condensa en gotitas que forman las nubes.', 'Mejora solo la explicación de la pregunta 2', { cambios: [{ operacion: 'corregir', objetivo: ['R2'], aspecto: 'explicacion' }] })
        verificar(loc.versionDe === 'msg-base' && loc.fuentes.length === 1 && loc.fuentes[0].heredada === true && JSON.stringify(loc.fuentes[0].anclas) === JSON.stringify([hR1])
            && / conservadas=1 retiradas=0 anclas_conservadas=1 anclas_invalidadas=1 /.test(lineaAnclas(loc.reg)) && !lineaAnclas(loc.reg).includes('Condens'),
          '17as. Edición LOCALIZADA (explicación de R2): la fuente se conserva con su ancla de R1 intacta y pierde solo la de la explicación regenerada (antes: se perdía completa); registro sin contenido')
        // ELIMINACIÓN del contenido citado y renumeración.
        const elim = await conFuentes([FA([hR3]), FA([hR5], { pagina: 100, url: 'https://conocetuslibros.sep.gob.mx/x.pdf#page=100', nota: 'p. 100' })], VS, 'NO DEBE USARSE', 'Elimina la pregunta 3', { cambios: [{ operacion: 'eliminar', objetivo: ['R3'] }] })
        verificar(elim.versionDe === 'msg-base' && elim.generaciones === 0 && elim.fuentes.length === 1 && (elim.fuentes[0] as { pagina?: number }).pagina === 100 && JSON.stringify(elim.fuentes[0].anclas) === JSON.stringify([hR5])
            && elim.mensaje?.texto?.includes('___ 4. El agua que cae como lluvia') === true && / retiradas=1 /.test(lineaAnclas(elim.reg)),
          '17at. ELIMINACIÓN: la fuente que respaldaba solo el reactivo eliminado se retira; la del reactivo renumerado (R5 → R4) se conserva con su ancla')
        // REORDENAMIENTO (mover).
        const mov = await conFuentes([FA([hR5, hR1])], V7, 'NO DEBE USARSE', 'Pasa la pregunta 5 antes de la 2', { cambios: [{ operacion: 'mover', objetivo: ['R5'], destino: { antesDe: 'R2' } }] })
        verificar(mov.versionDe === 'msg-base' && mov.generaciones === 0 && mov.fuentes.length === 1 && JSON.stringify(mov.fuentes[0].anclas) === JSON.stringify([hR5, hR1]) && mov.mensaje?.texto?.includes('___ 2. El agua que cae como lluvia') === true,
          '17au. REORDENAMIENTO (mover R5 antes de R2): las anclas siguen al reactivo trasladado, sin depender de su número')
        // OPERACIÓN COMBINADA (modificación + ampliación de la ronda 24) por anexo.
        const comb = await conFuentes([FA([hR1, hK2, hMax])], V7, gen7, M3, conValores())
        verificar(comb.versionDe === 'msg-base' && comb.fuentes.length === 1 && JSON.stringify(comb.fuentes[0].anclas) === JSON.stringify([hR1, hK2]) && comb.mensaje?.texto?.includes('Puntaje máximo: 18 puntos') === true,
          '17av. Operación COMBINADA (c) de R7 + dos reactivos, anexo): el contenido original intacto conserva sus anclas; la del puntaje máximo actualizado se invalida')
        // Edición DESCARTADA (contradicción real): ni fuentes, ni anclas, ni versión.
        const desc = await conFuentes([FA([hR1])], V7, gen7, M3.replace('en lugar de 12', 'en lugar de 13'), conValores({ valor_anterior: '13' }))
        verificar(!desc.versionDe && desc.fuentes.length === 0 && !desc.reg.some((l) => l.startsWith('[FUENTES] ruta=')),
          '17aw. Edición DESCARTADA: no altera fuentes ni anclas (sin herencia, sin versión; el documento vigente queda como estaba)')
        // Fuentes HISTÓRICAS (sin anclas) y nueva sin ancla.
        const hist = await conFuentes([FA(undefined), FA([], { pagina: 100, url: 'https://conocetuslibros.sep.gob.mx/x.pdf#page=100', nota: 'p. 100' })], V7, 'NO DEBE USARSE', 'Pasa la pregunta 5 antes de la 2', { cambios: [{ operacion: 'mover', objetivo: ['R5'], destino: { antesDe: 'R2' } }] })
        const histLoc = await conFuentes([FA(undefined)], V7, '@@ZONA:R2.clave@@\nPregunta 2 — Respuesta correcta: b) Condensación\nAl subir, el vapor de agua se enfría y se condensa en gotitas que forman las nubes.', 'Mejora solo la explicación de la pregunta 2', { cambios: [{ operacion: 'corregir', objetivo: ['R2'], aspecto: 'explicacion' }] })
        verificar(hist.fuentes.length === 1 && (hist.fuentes[0] as { pagina?: number }).pagina === 99 && hist.fuentes[0].anclas === undefined && hist.fuentes[0].heredada === true && / historicas=1 historicas_heredadas=1 sin_ancla=1 /.test(lineaAnclas(hist.reg))
            && histLoc.fuentes.length === 0 && histLoc.reg.some((l) => l === '[FUENTES] ruta=parcial herencia=no motivo=contenido_modificado'),
          '17ax. Históricas: misma política de siempre (un reordenamiento la conserva sin inventarle anclas; una modificación no); una fuente nueva sin ancla no adquiere derechos de herencia')
        // ---------- Contrato de evidencia único: fuentes web oficiales ----------
        const GOB = 'https://www.gob.mx/defensa/documentos/24-de-febrero-de-1821-proclamacion-del-plan-de-iguala-233730'
        const NEM = 'https://nuevaescuelamexicana.sep.gob.mx/contenido/coleccion/la-consumacion-de-la-independencia/'
        const WEB = (url: string, anclas?: string[]) => ({ tipo: 'oficial_externa', titulo: 'La consumación de la Independencia — SEP', url, consultadoEn: '2026-12-24T22:41:21.975Z', ...(anclas ? { anclas } : {}) })
        const fuentesWeb = (f: unknown[]) => f.filter((x) => (x as { tipo?: string }).tipo === 'oficial_externa') as { url: string; heredada?: boolean; anclas?: string[] }[]
        // Creación desde el stream real: resultados de búsqueda y bloques con citations_delta.
        const L1 = 'El Plan de Iguala fue proclamado por Agustín de Iturbide el 24 de febrero de 1821 en Iguala.'
        const L2 = 'Sus tres garantías fueron la religión, la independencia y la unión.'
        const cita = (index: number, url: string, cited_text: string) => ({ type: 'content_block_delta', index, delta: { type: 'citations_delta', citation: { type: 'web_search_result_location', url, title: 'x', cited_text, encrypted_index: 'x' } } })
        eventosStream = [
          { type: 'message_start', message: { id: 'm', type: 'message', role: 'assistant', model: 'x', content: [], stop_reason: null, stop_sequence: null, usage: { input_tokens: 1, output_tokens: 1 } } },
          { type: 'content_block_start', index: 0, content_block: { type: 'web_search_tool_result', tool_use_id: 'srv', content: [{ type: 'web_search_result', url: GOB, title: '24 de Febrero de 1821, Proclamación del Plan de Iguala', encrypted_content: 'x', page_age: null }, { type: 'web_search_result', url: NEM, title: 'La consumación de la Independencia', encrypted_content: 'x', page_age: null }] } },
          { type: 'content_block_stop', index: 0 },
          { type: 'content_block_start', index: 1, content_block: { type: 'text', text: '', citations: [] } },
          cita(1, GOB, 'El 24 de febrero de 1821, Agustín de Iturbide proclamó el Plan de Iguala en la ciudad de Iguala.'),
          { type: 'content_block_delta', index: 1, delta: { type: 'text_delta', text: `${L1}\n` } },
          { type: 'content_block_stop', index: 1 },
          { type: 'content_block_start', index: 2, content_block: { type: 'text', text: '', citations: [] } },
          cita(2, NEM, 'La Secretaría publica materiales sobre este periodo para todas las escuelas.'),
          { type: 'content_block_delta', index: 2, delta: { type: 'text_delta', text: L2 } },
          { type: 'content_block_stop', index: 2 },
          { type: 'message_delta', delta: { stop_reason: 'end_turn', stop_sequence: null }, usage: { output_tokens: 3, server_tool_use: { web_search_requests: 1 } } },
          { type: 'message_stop' },
        ]
        canonico = ''; contenidoCanonico = {}
        nivel0 = [clasif({ intencion_principal: 'conversacion_general', requiere_consulta_oficial: true })]
        const creada = await enviar('¿Qué fue el Plan de Iguala y cuáles fueron sus tres garantías?', { historial: [] })
        const regCreada = [...registro]
        eventosStream = null
        const webCreadas = fuentesWeb(extraerFuentesConfirmadas(creada.texto).fuentesConfirmadas ?? [])
        const hL1 = renglonesDe(`${L1}\n${L2}`).find((r) => r.visible === normalizarRenglon(L1))!.huella!
        verificar(webCreadas.length === 2 && JSON.stringify(webCreadas.find((f) => f.url === GOB)?.anclas) === JSON.stringify([hL1]) && JSON.stringify(webCreadas.find((f) => f.url === NEM)?.anclas) === '[]'
            && regCreada.some((l) => /^\[FUENTES_EXTERNAS\] evidencias=2 validas=1 anclas=1 sin_ancla=1/.test(l)) && !creada.texto.includes('Secretaría publica materiales') && !regCreada.some((l) => l.includes('Iturbide')),
          '17ay. Citas web del stream real (web_search_result_location): la fuente cuyo cited_text respalda su renglón queda anclada a él; la otra, aunque es oficial y está citada, queda sin ancla (sin respaldo); el cited_text no se persiste ni se registra')
        // Herencia única en una edición localizada del V7 (explicación de R2).
        const FRAG = '@@ZONA:R2.clave@@\nPregunta 2 — Respuesta correcta: b) Condensación\nAl subir, el vapor de agua se enfría y se condensa en gotitas que forman las nubes.'
        const ALC = { cambios: [{ operacion: 'corregir', objetivo: ['R2'], aspecto: 'explicacion' }] }
        const webLoc = await conFuentes([WEB(GOB, [hR1]), WEB(NEM, [hK2]), FA([hR3])], V7, FRAG, 'Mejora solo la explicación de la pregunta 2', ALC)
        const wl = fuentesWeb(webLoc.fuentes)
        verificar(webLoc.versionDe === 'msg-base' && wl.length === 1 && wl[0].url === GOB && wl[0].heredada === true && JSON.stringify(wl[0].anclas) === JSON.stringify([hR1]) && webLoc.fuentes.some((f) => (f as { tipo?: string }).tipo === 'acervo')
            && / web=1/.test(lineaAnclas(webLoc.reg)),
          '17az. Herencia ÚNICA: en la misma edición localizada, la fuente web que respalda un reactivo intacto se conserva con su ancla, junto a la del acervo; la que respaldaba solo la explicación modificada se retira')
        const webHist = await conFuentes([WEB(GOB)], V7, 'NO DEBE USARSE', 'Pasa la pregunta 5 antes de la 2', { cambios: [{ operacion: 'mover', objetivo: ['R5'], destino: { antesDe: 'R2' } }] })
        const webHistLoc = await conFuentes([WEB(GOB), WEB(NEM, [])], V7, FRAG, 'Mejora solo la explicación de la pregunta 2', ALC)
        const webDesc = await conFuentes([WEB(GOB, [hR1])], V7, gen7, M3.replace('en lugar de 12', 'en lugar de 13'), conValores({ valor_anterior: '13' }))
        verificar(fuentesWeb(webHist.fuentes).length === 1 && fuentesWeb(webHist.fuentes)[0].anclas === undefined && fuentesWeb(webHistLoc.fuentes).length === 0 && webDesc.fuentes.length === 0 && !webDesc.versionDe,
          '17ba. Web histórica (sin anclas): un reordenamiento la conserva sin inventarle anclas, una modificación no; una web nueva sin ancla no hereda; una edición descartada no altera fuentes ni anclas')
        // Sin citas web (como T1 real): la fuente mostrada por sus pasajes recibe ancla solo donde el verificador lo comprueba.
        const PAGINA = 'El 24 de febrero de 1821, Agustín de Iturbide proclamó el Plan de Iguala en la ciudad de Iguala. La Secretaría conmemora esta fecha cada año en todas las escuelas del país con actividades cívicas.'
        paginasSimuladas[GOB] = `<html><head><title>24 de Febrero de 1821, Proclamación del Plan de Iguala</title></head><body><article><p>${PAGINA}</p></article></body></html>`
        const M1 = 'El 24 de febrero de 1821, Agustín de Iturbide proclamó el Plan de Iguala en la ciudad de Iguala.'
        const M2 = 'La Secretaría conmemora esta fecha cada año en todas las escuelas del país con desfiles nocturnos desde 1700.'
        eventosStream = [
          { type: 'message_start', message: { id: 'm', type: 'message', role: 'assistant', model: 'x', content: [], stop_reason: null, stop_sequence: null, usage: { input_tokens: 1, output_tokens: 1 } } },
          { type: 'content_block_start', index: 0, content_block: { type: 'web_search_tool_result', tool_use_id: 'srv', content: [{ type: 'web_search_result', url: GOB, title: '24 de Febrero de 1821, Proclamación del Plan de Iguala', encrypted_content: 'x', page_age: null }] } },
          { type: 'content_block_stop', index: 0 },
          { type: 'content_block_start', index: 1, content_block: { type: 'text', text: '' } },
          { type: 'content_block_delta', index: 1, delta: { type: 'text_delta', text: `${M1}\n${M2}` } },
          { type: 'content_block_stop', index: 1 },
          { type: 'message_delta', delta: { stop_reason: 'end_turn', stop_sequence: null }, usage: { output_tokens: 3, server_tool_use: { web_search_requests: 1 } } },
          { type: 'message_stop' },
        ]
        canonico = ''; contenidoCanonico = {}
        nivel0 = [clasif({ intencion_principal: 'conversacion_general', requiere_consulta_oficial: true })]
        const insp = await enviar('¿Cuándo se proclamó el Plan de Iguala?', { historial: [] })
        const regInsp = [...registro]
        eventosStream = null
        delete paginasSimuladas[GOB]
        const webInsp = fuentesWeb(extraerFuentesConfirmadas(insp.texto).fuentesConfirmadas ?? [])
        const hM1 = renglonesDe(`${M1}\n${M2}`).find((r) => r.visible === normalizarRenglon(M1))!.huella!
        const lineaExt = regInsp.find((l) => l.startsWith('[FUENTES_EXTERNAS] evidencias=')) ?? ''
        verificar(webInsp.length === 1 && webInsp[0].url === GOB && JSON.stringify(webInsp[0].anclas) === JSON.stringify([hM1]) && / paginas=1 /.test(lineaExt) && /validas=web_inspeccion:1 /.test(lineaExt) && /rechazos=dato_sin_respaldo:1 /.test(lineaExt)
            && !regInsp.some((l) => l.includes('conmemora') || l.includes('Iturbide')),
          '17bb. Consulta oficial SIN citas web (como T1 real): con la página que la inspección ya descargó, el renglón respaldado recibe su ancla y el que comparte frases pero no sus datos (1700) se rechaza; sin descargas adicionales ni texto en el registro')
      }
    }
    // Créditos agotados: mensaje profesional sin invitar a reintentar ni
    // exponer detalles; el diagnóstico queda en el registro; sin reintentos.
    canonico = R14; nivel0 = ['SIN_CREDITOS']; generado = ''
    r = await enviar('Cambia la pregunta 7', { historial: [{ role: 'user', content: 'Hazme un examen' }, { role: 'assistant', content: R14 }], documentoReferente: { id: 'msg-base', texto: R14 } })
    const n0Creditos = llamadas.filter((c) => !c.stream).length
    const registroCreditos = [...registro]
    verificar(r.texto === 'El servicio de IA no está disponible temporalmente. Por favor, inténtalo más tarde.' && !llamadas.some((c) => c.stream) && n0Creditos === 1 && !/credit|billing|anthropic|saldo|clave/i.test(r.texto)
      && registroCreditos.some((l) => l.includes('[NIVEL0] fallo técnico') && l.includes('categoria=creditos') && l.includes('reintentable=false')),
      '16s. Nivel0 sin créditos: «El servicio de IA no está disponible temporalmente…» (sin invitar a repetir ni detalles de facturación); un solo intento; diagnóstico en el registro')
    nivel0 = [clasif({ intencion_principal: 'conversacion_general' })]; generado = 'SIN_CREDITOS'
    r = await enviar('Explícame qué son las fracciones equivalentes', { historial: [], documentoReferente: undefined })
    verificar(r.status === 502 && JSON.parse(r.texto).error === 'El servicio de IA no está disponible temporalmente. Por favor, inténtalo más tarde.' && llamadas.filter((c) => c.stream).length === 1 && registro.some((l) => l.includes('categoría=creditos')),
      '16t. Generación principal sin créditos: el mismo mensaje profesional, sin reintento; el diagnóstico técnico solo en el registro')
    generado = ''
    // Ronda 16, prueba 7 (real): corregir el defecto detectado de R10.
    const V6 = F('r16-t6-ampliado-r10-opciones-equivalentes-4.txt')
    const M7 = 'Corrige únicamente el error que detectaste en la pregunta 10. Conserva su enunciado y la respuesta correcta b) 1/2, sustituye la opción incorrecta que genera la duplicidad y ajusta su explicación. Conserva exactamente iguales las demás preguntas, opciones, respuestas, explicaciones, propósito, instrucciones, puntaje y escala de desempeño.'
    const P7 = { cambios: [{ operacion: 'corregir', objetivo: ['R10'], aspecto: 'opciones' }, { operacion: 'corregir', objetivo: ['R10'], aspecto: 'explicacion' }] }
    const z10 = edicion.mapaDelDocumento(V6).unidades.find((u) => u.id === 'R10')!.zonas!
    const R10OK = V6.slice(z10[0].inicio, z10[0].fin).replace('d) 2/4', 'd) 2/5')
    const K10OK = 'PREGUNTA 10 — Respuesta correcta: b) 1/2\nPara simplificar 3/6 se divide numerador y denominador entre 3: 3÷3 = 1 y 6÷3 = 2, lo que da 1/2. Las opciones a) 1/3, c) 2/3 y d) 2/5 no representan la misma cantidad que 3/6.'
    x = await parcial(V6, `@@ZONA:R10@@\n${R10OK}\n@@ZONA:R10.clave@@\n${K10OK}`, M7, P7)
    const f7 = x.mensaje?.texto ?? ''
    const sistemaNivel0 = JSON.stringify(llamadas.filter((c) => !c.stream).map((c) => c.system))
    verificar(x.generaciones === 1 && x.mensajeGenerado.includes('@@ZONA:R10@@') && x.mensajeGenerado.includes('las opciones b) y d) representan el mismo valor') && !esEdicion(x.mensajeGenerado)
      && f7 === V6.slice(0, z10[0].inicio) + R10OK + V6.slice(z10[0].fin, z10[1].inicio) + K10OK + V6.slice(z10[1].fin) && !x.mensaje?.residuales && x.versionDe === 'msg-base' && !x.texto.includes('@@ZONA')
      && sistemaNivel0.includes('⚠ opciones equivalentes') && registro.some((l) => l.startsWith('[EDICION] via=parches cambios=corregir:R10 fusionados=') && l.includes('defectos=10')),
      '16u. Prueba 7 real: Nivel0 ve R10 marcado con ⚠; opciones + explicación de R10 en UNA generación con el defecto descrito; enunciado y b) 1/2 conservados; defecto resuelto; los demás reactivos y secciones idénticos; versión nueva sin residuales')
    // La generación deja la duplicidad, pero su explicación ya no la cita:
    // V3-B sobre ESA zona la repara (sin llamada) y la versión sale limpia.
    x = await parcial(V6, `@@ZONA:R10@@\n${V6.slice(z10[0].inicio, z10[0].fin)}\n@@ZONA:R10.clave@@\n${K10OK}`, M7, P7)
    const reparadaEnZona = x.versionDe === 'msg-base' && !x.mensaje?.residuales && registro.some((l) => l.startsWith('[REPARACION] ruta=parcial estado=reparado') && l.includes('enviados_ia=0'))
    // Ni la generación ni la reparación lo resuelven (la explicación sigue
    // citando la opción duplicada): documento vigente, sin versión ni reintento.
    x = await parcial(V6, `@@ZONA:R10@@\n${V6.slice(z10[0].inicio, z10[0].fin)}\n@@ZONA:R10.clave@@\n${V6.slice(z10[1].inicio, z10[1].fin).replace('Para simplificar', 'Al simplificar')}`, M7, P7)
    verificar(reparadaEnZona && x.generaciones === 1 && (x.mensaje?.texto ?? '').startsWith('No logré corregir ese error sin modificar otras partes del documento') && !x.versionDe && registro.some((l) => l.includes('[EDICION] rechazado') && l.includes('motivo=defecto_persistente')),
      '16v. Si la generación deja el defecto, V3-B lo repara SOLO en la zona cuando es seguro; si aun así persiste: documento vigente (con su advertencia), sin versión engañosa ni reintento')
    // ---------- Contexto de generación compacto (operaciones documentales) ----------
    // Conversación real de la ronda 16: versiones completas anteriores en el
    // historial y una preferencia del docente FUERA de los últimos seis turnos.
    const BASE16 = F('r16-t1-examen-claves-agrupadas-pregunta-mayusculas-4.txt')
    const PREFERENCIA = 'Para todo lo que hagamos en esta conversación usa números pequeños y lenguaje sencillo para mis alumnos.'
    const EXPLICACION_LARGA = 'De acuerdo, usaré números pequeños y lenguaje sencillo. ' + 'Para fracciones equivalentes conviene partir de material concreto, como tiras de papel y pizzas dibujadas, antes de pasar a la notación. '.repeat(12) + 'FIN-EXPLICACION'
    const HIST16 = [
      { role: 'user', content: PREFERENCIA }, { role: 'assistant', content: EXPLICACION_LARGA },
      { role: 'user', content: 'Elabora un examen de fracciones equivalentes para cuarto grado' }, { role: 'assistant', content: BASE16 },
      { role: 'user', content: 'Cambia únicamente la pregunta 7 por un problema de pizzas' }, { role: 'assistant', content: BASE16.replace('¿Cuál de estas parejas', '¿Qué pareja') },
      { role: 'user', content: 'Aumenta la dificultad de las preguntas 3 y 5' }, { role: 'assistant', content: V2 },
      { role: 'user', content: 'Elimina la pregunta 4' }, { role: 'assistant', content: V2 },
      { role: 'user', content: 'Mejora las instrucciones' }, { role: 'assistant', content: V2 },
      { role: 'user', content: 'Agrega tres preguntas' }, { role: 'assistant', content: V6 },
    ]
    const conHistorial = async (alcance: unknown, fragmentos: string, texto = M7) => {
      canonico = V6; contenidoCanonico = { fuentesConfirmadas: [FUENTE] }; llamadasReparacion = []; reparacionRuta = null
      nivel0 = [clasif({ intencion_principal: 'editar_documento_activo', nivel_ejecucion: 4, relacion_documento_activo: 'modifica', perfil_contenido: OPS, alcance_edicion: alcance })]
      generado = fragmentos
      const res = await enviar(texto, { historial: HIST16, documentoReferente: { id: 'msg-base', texto: V6 } })
      const gen = llamadas.find((c) => c.stream)
      return { ...res, generada: !!gen, mensajes: JSON.stringify(gen?.messages ?? []), mensaje: mensajeDeRespuesta(res.texto), contexto: registro.find((l) => l.startsWith('[CONTEXTO_GENERACION]')) ?? '' }
    }
    const veces2 = (t: string, sub: string) => t.split(sub).length - 1
    const FR7 = `@@ZONA:R10@@\n${R10OK}\n@@ZONA:R10.clave@@\n${K10OK}`
    let y = await conHistorial(P7, FR7)
    const mensajesCompactos = y.mensajes
    const reduccion = Number(y.contexto.match(/reduccion=(\d+)%/)?.[1] ?? 0)
    verificar(y.mensaje?.texto === V6.slice(0, z10[0].inicio) + R10OK + V6.slice(z10[0].fin, z10[1].inicio) + K10OK + V6.slice(z10[1].fin) && y.versionDe === 'msg-base' && !y.mensaje?.residuales
      && !mensajesCompactos.includes('¿Cuál de estas parejas de fracciones NO son equivalentes?') && veces2(mensajesCompactos, 'Una receta necesita 3/6 de taza de azúcar') === 1 && !mensajesCompactos.includes('¿Cuál de las siguientes fracciones es equivalente a 1/2?') && mensajesCompactos.includes('[DOCUMENTO ANTERIOR: «📝 EXAMEN»]') && mensajesCompactos.includes('[DOCUMENTO VIGENTE: «📝 EXAMEN»')
      && mensajesCompactos.includes(PREFERENCIA) && mensajesCompactos.includes(JSON.stringify(EXPLICACION_LARGA).slice(1, -1)) && mensajesCompactos.includes('Cambia únicamente la pregunta 7 por un problema de pizzas') && reduccion >= 50,
      '16w. Prueba 7 con la conversación real: la generación NO recibe versiones completas anteriores (ni la vigente repetida); conserva literal la preferencia del docente, la respuesta conversacional larga y las instrucciones; mismo documento, versión y residuales; reducción ≥ 50 %')
    const ACLARA_VERSION = 'Necesito identificar con seguridad qué documento o versión anterior quieres modificar. No modifiqué ningún documento.'
    y = await conHistorial({ ...P7, referencia_version_anterior: true }, FR7)
    const conMarca = !y.generada && y.texto.includes(ACLARA_VERSION) && registro.includes('[EDICION] via=aclaracion motivo=version_anterior_no_verificable')
    y = await conHistorial(P7, FR7, 'Regresa la pregunta 10 a como estaba antes')
    const sinMarca = !y.generada && y.texto.includes(ACLARA_VERSION)
    verificar(conMarca && sinMarca,
      '16x. Zonas por generar que dependen de una versión ANTERIOR (marca de Nivel0 o, sin ella, el detector determinista detectarSolicitudVersion): no se reconstruyen como si fueran el original — aclaración, sin generar ni cambiar el documento')
    y = await conHistorial(P7, FR7, 'Corrige el error de la pregunta 10 como te pedí ayer')
    verificar(y.generada && y.mensajes.includes('¿Cuál de estas parejas de fracciones NO son equivalentes?') && y.contexto.includes('historico=si') && y.contexto.includes('reduccion=0%') && y.mensaje?.texto === V6.slice(0, z10[0].inicio) + R10OK + V6.slice(z10[0].fin, z10[1].inicio) + K10OK + V6.slice(z10[1].fin),
      '16x2. Referencia temporal a otro momento («ayer», referenciaDocumento → otro): la edición sigue, pero con el historial completo de siempre (sin compactar)')
    process.env.ACERVO_EDUCATIVO = '1'
    x = await parcial(V2, `@@ZONA:S5+S6@@\n${escala18}`, M18, REAL18)
    const rpcEstructural = rpcs.filter((q) => q.nombre === 'buscar_acervo').length
    const acervoOmitido = registro.some((l) => l === '[ACERVO] omitido motivo=edicion_estructural')
    x = await parcial(R14, `@@ZONA:R7@@\n${R7N}`, 'Cambia la pregunta 7', SUST7)
    const rpcContenido = rpcs.filter((q) => q.nombre === 'buscar_acervo').length
    delete process.env.ACERVO_EDUCATIVO
    verificar(rpcEstructural === 0 && acervoOmitido && rpcContenido > 0,
      '16y. Evidencia proporcional: eliminar con ajuste de escala (solo estructural) no recupera evidencia; generar contenido nuevo (sustituir R7) sí')
    // ---------- Entrega atómica (ronda 17, 14:17): fuentes solo de lo aceptado ----------
    const V7 = readFileSync('scripts/fixtures/ediciones/r17-t1-v7-sustituir-r10-mercado-4.txt', 'utf8')
    const SOL17 = 'Sustituye únicamente la pregunta 10 por una situación práctica de fracciones equivalentes relacionada con la compra de fruta en el mercado. Incluye cuatro opciones, una sola respuesta correcta y su explicación. Conserva exactamente igual todo lo demás.'
    const R17 = '10. En el mercado, Ana compró 2/4 de kilo de uvas y Luis compró una cantidad equivalente. ¿Cuál de las siguientes cantidades compró Luis?\n\na) 1/4 de kilo\nb) 4/8 de kilo\nc) 3/4 de kilo\nd) 5/8 de kilo'
    const K17 = 'PREGUNTA 10 — Respuesta correcta: b) 4/8 de kilo\nAl multiplicar numerador y denominador de 2/4 por 2 se obtiene 4/8: 2×2 = 4 y 4×2 = 8. Las fracciones equivalentes representan la misma cantidad [E1].'
    const SUST17 = { cambios: [{ operacion: 'sustituir', objetivo: ['R10'] }] }
    const { planificarEdicion } = await import('../lib/chat/edicionParcial')
    const zs17 = (planificarEdicion(V7, SUST17 as never) as { plan: { generar: { inicio: number; fin: number }[] } }).plan.generar
    process.env.ACERVO_EDUCATIVO = '1'
    filasAcervo = [{ fragmento_id: 1, identidad: 'edu:sep:nuestros-saberes-3', titulo: 'Nuestros saberes: Libro para alumnos, maestros y familia. Tercer grado', institucion: 'SEP', autoridad: 'factual', ciclo: null, pagina: 99, encabezado: 'Fracciones equivalentes', texto: 'Las fracciones equivalentes representan la misma cantidad aunque tengan distinto numerador y denominador, por ejemplo 2/4 y 4/8 de una fruta comprada en el mercado.', url: 'https://x.gob.mx/nuestros-saberes-3.pdf#page=99', niveles: ['primaria'], grados: [3, 4], fases: [4], puntaje: 9 }]
    const rechazo17 = await parcial(V7, `@@ZONA:R10@@\n${R17}\n\nRespuesta correcta: b) 4/8 de kilo [E1]\n@@ZONA:R10.clave@@\n${K17}`, SOL17, SUST17)
    const regRechazo = [...registro]
    const exito17 = await parcial(V7, `@@ZONA:R10@@\n${R17}\n@@ZONA:R10.clave@@\n${K17}`, SOL17, SUST17)
    const regExito = [...registro]
    canonico = V7; contenidoCanonico = { fuentesConfirmadas: [FUENTE] }; nivel0 = [clasif({ intencion_principal: 'editar_documento_activo', nivel_ejecucion: 4, relacion_documento_activo: 'modifica', perfil_contenido: OPS, alcance_edicion: { cambios: [{ operacion: 'agregar', objetivo: ['documento'], cantidad: 2 }] } })]; generado = '@@REACTIVOS_NUEVOS@@\nX [E1]'
    const anexo17 = await enviar('Agrega dos preguntas más al final', { historial: [], documentoReferente: { id: 'msg-base', texto: V7 } })
    const regAnexo = [...registro]
    delete process.env.ACERVO_EDUCATIVO
    filasAcervo = []
    const fuentesDe = (t: string) => extraerFuentesConfirmadas(t).fuentesConfirmadas ?? []
    const citado = (l: string[]) => l.some((x) => /^\[ACERVO\] citas=1 claves_validas=E1/.test(x))
    verificar(rechazo17.mensaje?.texto?.startsWith('No pude aplicar ese cambio') === true && rechazo17.fuentes.length === 0 && !rechazo17.versionDe && !rechazo17.mensaje?.residuales && regRechazo.some((l) => /^\[FUENTES\] descartadas motivo=contenido_rechazado fuentes=0 citas=[1-9]/.test(l)) && !regRechazo.some((l) => l.startsWith('[ACERVO] citas='))
      && regRechazo.some((l) => l.startsWith('[FUENTES] descartadas motivo=contenido_rechazado')) && !regRechazo.some((l) => l.startsWith('[PRECISION]'))
      && regRechazo.some((l) => l.includes('motivo=claves regla=seccion reactivo=10')) && !regRechazo.some((l) => l.startsWith('[EDICION] rechazado') && /kilo|uvas|mercado/.test(l)),
      '17a. Edición parcial RECHAZADA que citó el acervo: sin fuentes, versión, residuales ni precisión; el registro dice la regla de claves y sus indicadores, sin texto del reactivo')
    verificar(exito17.mensaje?.texto === V7.slice(0, zs17[0].inicio) + R17 + V7.slice(zs17[0].fin, zs17[1].inicio) + K17.replace(' [E1]', '') + V7.slice(zs17[1].fin) && exito17.versionDe === 'msg-base'
      && exito17.fuentes.some((f) => 'identidad' in f && f.identidad === 'edu:sep:nuestros-saberes-3') && citado(regExito) && !regExito.some((l) => l.startsWith('[FUENTES] descartadas')),
      '17b. La misma edición ACEPTADA (v7, solicitud de las 14:17): ensamblado byte a byte, versión del referente y la fuente válida citada se conserva')
    {
      const { renglonesDe, normalizarRenglon } = await import('../lib/acervo/anclas')
      const citada = exito17.fuentes.find((f) => 'identidad' in f && f.identidad === 'edu:sep:nuestros-saberes-3') as { anclas?: string[] } | undefined
      // El renglón que lleva la cita [E1], tal como quedó en el documento definitivo.
      const conCita = K17.split('\n').find((l) => l.includes('[E1]'))!
      const renglon = renglonesDe(exito17.mensaje?.texto ?? '').find((r) => r.visible === normalizarRenglon(conCita))
      verificar(citada?.anclas?.length === 1 && citada.anclas[0] === renglon?.huella && regExito.some((l) => /^\[ACERVO\] citas=1 claves_validas=E1 .* anclas=1 sin_ancla=0/.test(l)),
        '17b2. Creación: la fuente citada lleva el ancla del renglón DEFINITIVO que respalda (cita aceptada); la edición rechazada (17a) no produjo fuentes ni anclas')
    }
    verificar(mensajeDeRespuesta(anexo17.texto)?.texto?.startsWith('No pude agregar los reactivos') === true && fuentesDe(anexo17.texto).length === 0 && !anexo17.versionDe && !mensajeDeRespuesta(anexo17.texto)?.residuales
      && !regAnexo.some((l) => l.startsWith('[PRECISION]')) && regAnexo.some((l) => l.startsWith('[ANEXO] rechazado')),
      '17c. Anexo RECHAZADO que citó el acervo: sin fuentes, versión, residuales ni precisión del fragmento descartado')
    // ---------- Calidad verificable: telemetría por criterio (ronda 18) ----------
    const V8 = readFileSync('scripts/fixtures/ediciones/r18-t1-v8-sustituir-r10-manzanas.txt', 'utf8')
    const V9 = readFileSync('scripts/fixtures/ediciones/r18-t2-v9-anexo-r13-opciones-equivalentes.txt', 'utf8')
    const iPunt = V9.indexOf('📊 PUNTAJE'), iClaves = V9.indexOf('🔑 CLAVE'), iR13 = V9.search(/^13\. /m), iK13 = V9.indexOf('PREGUNTA 13 —')
    const fragmento18 = `@@REACTIVOS_NUEVOS@@\n${V9.slice(iR13, iPunt).trim()}\n@@CLAVES_NUEVAS@@\n${V9.slice(iK13).trim()}\n@@PUNTAJE@@\n${V9.slice(iPunt, iClaves).trim()}`
    canonico = V8; contenidoCanonico = { fuentesConfirmadas: [FUENTE] }; llamadasReparacion = []; reparacionRuta = null
    nivel0 = [clasif({ intencion_principal: 'editar_documento_activo', nivel_ejecucion: 4, relacion_documento_activo: 'modifica', perfil_contenido: OPS, alcance_edicion: { cambios: [{ operacion: 'agregar', objetivo: ['documento'], cantidad: 3 }] } })]; generado = fragmento18
    const anexo18 = await enviar('Agrega tres preguntas nuevas al final del examen', { historial: [], documentoReferente: { id: 'msg-base', texto: V8 } })
    const regAnexo18 = [...registro]
    const calidad = (l: string[]) => l.filter((x) => x.startsWith('[CALIDAD]'))
    const huella = calidad(regAnexo18)[0]?.match(/criterios=(\S+)/)?.[1]
    canonico = ''; nivel0 = [clasif({ intencion_principal: 'conversacion_general' })]; generado = 'Claro, con gusto.'
    await enviar('¿Qué opinas de las fracciones equivalentes?', { historial: [] })
    const regConv = [...registro]
    verificar(mensajeDeRespuesta(anexo18.texto)?.texto === V9 && JSON.stringify(mensajeDeRespuesta(anexo18.texto)?.residuales) === JSON.stringify([{ reactivo: 13, defecto: 'opciones_equivalentes' }])
      && calidad(regAnexo18).some((l) => l.includes('ruta=anexo') && l.includes('reactivos=3') && l.includes('comprobados=opciones_distintas:1') && l.includes('reparados=0') && l.includes('residuales=opciones_distintas:1') && l.includes('defectos=1->1') && l.includes('semantica=no_verificada'))
      && !!huella && calidad(regExito).some((l) => l.includes(`criterios=${huella}`) && l.includes('comprobados=-') && l.includes('residuales=-'))
      && !calidad(regConv).length && ![...calidad(regAnexo18), ...calidad(regExito)].some((l) => /harina|manzana|panader|kilo|uvas/i.test(l)),
      '17d. Anexo real de la ronda 18 (v8 + fragmento generado): mismo v9 byte a byte con el residual de R13; [CALIDAD] por criterio antes y después de la reparación, con la huella de los criterios, sin contenido; nada en la conversación general')
    // ---------- Perfil de contenido: registro e inferencia determinista (ronda 19) ----------
    const { perfilDeMaterialSolicitado } = await import('../lib/asistente/documentos')
    const T1_19 = 'Elabora un examen de fracciones equivalentes para cuarto grado de primaria, con 15 preguntas de opción múltiple, cuatro opciones por pregunta, situaciones de la vida cotidiana, clave de respuestas con explicaciones, puntaje y escala de desempeño.'
    const perfilTxt = (m: string) => { const p = perfilDeMaterialSolicitado(m); return p ? `${p.tipos.join('+')}:${p.riesgo}` : '-' }
    verificar(perfilTxt(T1_19) === 'evaluacion_con_claves+operaciones_verificables:alto'
      && perfilTxt('Haz un cuestionario de preguntas abiertas sobre la Revolución Mexicana para reflexionar') === '-'
      && perfilTxt('Elabora una actividad para colorear animales de la granja') === '-'
      && perfilTxt('Haz una actividad con 10 ejercicios de sumas y restas para segundo grado') === 'operaciones_verificables:alto'
      && perfilTxt('Prepara un cuestionario de opción múltiple sobre los estados del agua') === 'evaluacion_con_claves:alto'
      && perfilTxt('Explícame qué son las fracciones equivalentes') === '-',
      '17e. Perfil inferido SOLO con evidencia: examen real de T1 (opción múltiple, clave, fracciones); cuestionario abierto, actividad sin respuesta cerrada y explicación sin material → ninguno; ejercicios de cálculo → operaciones; cuestionario de opción múltiple → con claves')
    canonico = ''; nivel0 = [clasif({ intencion_principal: 'conversacion_general' })]; generado = 'Claro.'
    await enviar(T1_19, { historial: [] })
    const regInferido = [...registro]
    nivel0 = [clasif({ intencion_principal: 'conversacion_general', perfil_contenido: { tipos: ['conceptual'], riesgo: 'medio' } })]; generado = 'Claro.'
    await enviar(T1_19, { historial: [] })
    const regModelo = [...registro]
    nivel0 = [clasif({ intencion_principal: 'conversacion_general' })]; generado = 'Claro.'
    await enviar('¿Qué opinas del clima de hoy?', { historial: [] })
    const regNada = [...registro]
    const lineaN0 = (l: string[]) => l.find((x) => x.startsWith('[NIVEL0] intencion=')) ?? ''
    verificar(lineaN0(regInferido).includes('perfil=evaluacion_con_claves+operaciones_verificables:alto perfil_origen=inferido')
      && lineaN0(regModelo).includes('perfil=conceptual:medio perfil_origen=modelo') && lineaN0(regNada).includes('perfil=- perfil_origen=-'),
      '17f. [NIVEL0] registra el perfil y su origen: inferido si Nivel0 lo omite en un pedido de material; el del modelo nunca se sustituye; sin material no se infiere')
    // ---------- Revisión semántica localizada en la ruta (CORRECCION_SEMANTICA, cliente simulado) ----------
    process.env.CORRECCION_SEMANTICA = '1'
    // Anexo real de la ronda 18: R13 (b) 2/4 = c) 1/2) se corrige en la MISMA entrega; R1–R12 intactos.
    llamadasRevision = []; llamadasSemantica = []
    revisionRuta = (zonas) => ({ reactivos: [{ numero: 13, veredicto: 'corregir', motivo: 'opciones_equivalentes', zonas: [
      { id: 'R13', contenido: zonas.R13.replace('b) 2/4', 'b) 2/3') },
      { id: 'R13.clave', contenido: zonas['R13.clave'].replace('La opción b) 2/4 también equivale a 1/2, pero al simplificar 3/6 entre su propio factor común el resultado directo es 1/2.', 'La opción b) 2/3 es mayor que la mitad.') },
    ] }] })
    canonico = V8; contenidoCanonico = { fuentesConfirmadas: [FUENTE] }; llamadasReparacion = []; reparacionRuta = null
    nivel0 = [clasif({ intencion_principal: 'editar_documento_activo', nivel_ejecucion: 4, relacion_documento_activo: 'modifica', perfil_contenido: OPS, alcance_edicion: { cambios: [{ operacion: 'agregar', objetivo: ['documento'], cantidad: 3 }] } })]; generado = fragmento18
    const anexoRev = await enviar('Agrega tres preguntas nuevas al final del examen', { historial: [], documentoReferente: { id: 'msg-base', texto: V8 } })
    const regAnexoRev = [...registro]
    const esperadoRev = V9.replace('b) 2/4', 'b) 2/3').replace('La opción b) 2/4 también equivale a 1/2, pero al simplificar 3/6 entre su propio factor común el resultado directo es 1/2.', 'La opción b) 2/3 es mayor que la mitad.')
    const mAnexo = mensajeDeRespuesta(anexoRev.texto)
    verificar(mAnexo?.texto === esperadoRev && esperadoRev !== V9 && !mAnexo?.residuales && anexoRev.versionDe === 'msg-base' && llamadasRevision.length === 1 && !llamadasSemantica.length
      && llamadasRevision[0].includes('### Reactivo 13') && !/### Reactivo (?:[1-9]|1[0-2])\n/.test(llamadasRevision[0])
      && regAnexoRev.some((l) => l.startsWith('[REPARACION] ruta=anexo via=semantica estado=revisada seleccionados=1') && l.includes('completas=1'))
      && regAnexoRev.some((l) => l.startsWith('[CALIDAD] ruta=anexo') && l.includes('revision=seleccionados:1') && l.includes('completas:1') && l.includes('residuales=-') && l.includes('semantica=revisada')),
      '17g. Anexo real (ronda 18) con revisión: R13 corregido en la MISMA entrega (una versión, sin residual), una sola llamada solo con lo nuevo; R1–R12 y todo lo demás byte a byte; V4 fuera del flujo')
    // Sin incidencias: cero llamadas.
    llamadasRevision = []
    canonico = ''; nivel0 = [clasif({ intencion_principal: 'conversacion_general' })]; generado = F('examen-sistema-solar.txt')
    await enviar('Elabora un examen de opción múltiple del sistema solar para sexto grado', { historial: [] })
    const sinInc = [...registro]
    verificar(!llamadasRevision.length && !sinInc.some((l) => l.includes('via=semantica')) && sinInc.some((l) => l.startsWith('[CALIDAD]') && l.includes('semantica=no_verificada')),
      '17h. Material generado sin incidencias con la revisión activa: cero llamadas adicionales y semántica «no_verificada» (nunca «revisada» sin revisión)')
    // Edición parcial de SOLO la explicación de R16 (señal en sus opciones): la revisión solo puede tocar R16.clave.
    const T2r19 = readFileSync('scripts/fixtures/ediciones/r19-t2-anexo-20-reparado.txt', 'utf8')
    const { planificarEdicion: pe } = await import('../lib/chat/edicionParcial')
    const d16 = pe(T2r19, { cambios: [{ operacion: 'corregir', objetivo: ['R16'], aspectos: ['explicacion'] }] } as never) as { plan: { generar: { unidad: string; inicio: number; fin: number }[] } }
    const g16 = d16.plan.generar[0]
    const expl16 = T2r19.slice(g16.inicio, g16.fin).replace('por lo que la vecina tiene razón.', 'por lo que la vecina tiene razón: la mitad de la olla.')
    llamadasRevision = []
    revisionRuta = (zonas) => ({ reactivos: [{ numero: 16, veredicto: 'corregir', motivo: 'condicion_irrelevante', zonas: Object.keys(zonas).includes('R16') ? [{ id: 'R16', contenido: zonas.R16.replace(/d\) Sí, pero solo si[^\n]*/, 'd) No, porque la olla es grande.') }] : [{ id: 'R16', contenido: 'x' }] }] })
    canonico = T2r19; contenidoCanonico = { fuentesConfirmadas: [FUENTE] }; llamadasReparacion = []; reparacionRuta = null
    nivel0 = [clasif({ intencion_principal: 'editar_documento_activo', nivel_ejecucion: 4, relacion_documento_activo: 'modifica', perfil_contenido: OPS, alcance_edicion: { cambios: [{ operacion: 'corregir', objetivo: ['R16'], aspecto: 'explicacion' }] } })]
    generado = `@@ZONA:R16.clave@@\n${expl16}`
    const parcialRev = await enviar('Corrige únicamente la explicación de la pregunta 16', { historial: [], documentoReferente: { id: 'msg-base', texto: T2r19 } })
    const regParcialRev = [...registro]
    const mParcial = mensajeDeRespuesta(parcialRev.texto)
    verificar(g16.unidad === 'R16.clave' && mParcial?.texto === T2r19.slice(0, g16.inicio) + expl16 + T2r19.slice(g16.fin) && parcialRev.versionDe === 'msg-base' && llamadasRevision.length === 1
      && llamadasRevision[0].includes('Zonas que puedes cambiar: R16.clave (aspectos: explicacion)') && !llamadasRevision[0].includes('#### Zona R16\n')
      && regParcialRev.some((l) => l.includes('via=semantica') && l.includes('r16.senal.rechazada.zona_no_autorizada')),
      '17i. Edición parcial de solo la explicación: la revisión recibe únicamente R16.clave (alcance del docente ∩ incidencia); su propuesta de cambiar opciones se rechaza; el resultado es exactamente la edición pedida, una versión')
    // Residual semántico PERSISTIDO en edición parcial + residuales anteriores (vigentes y resueltos).
    llamadasRevision = []
    revisionRuta = () => ({ reactivos: [{ numero: 16, veredicto: 'no_reparable', motivo: 'condicion_irrelevante', zonas: [] }] })
    canonico = T2r19; contenidoCanonico = { fuentesConfirmadas: [FUENTE], residuales: [{ reactivo: 2, defecto: 'distractor_condicionado' }, { reactivo: 17, defecto: 'opciones_equivalentes' }] }; llamadasReparacion = []; reparacionRuta = null
    nivel0 = [clasif({ intencion_principal: 'editar_documento_activo', nivel_ejecucion: 4, relacion_documento_activo: 'modifica', perfil_contenido: OPS, alcance_edicion: { cambios: [{ operacion: 'corregir', objetivo: ['R16'], aspecto: 'explicacion' }] } })]
    generado = `@@ZONA:R16.clave@@\n${expl16}`
    const persistido = await enviar('Corrige únicamente la explicación de la pregunta 16', { historial: [], documentoReferente: { id: 'msg-base', texto: T2r19 } })
    const mPersistido = mensajeDeRespuesta(persistido.texto)
    verificar(mPersistido?.texto === T2r19.slice(0, g16.inicio) + expl16 + T2r19.slice(g16.fin) && persistido.versionDe === 'msg-base' && llamadasRevision.length === 1
      && JSON.stringify(mPersistido?.residuales) === JSON.stringify([{ reactivo: 2, defecto: 'distractor_condicionado' }, { reactivo: 16, defecto: 'distractor_condicionado' }]),
      '17j. Edición parcial: el residual que la revisión confirma (R16, condición irrelevante fuera del alcance autorizado) llega al resultado canónico; el semántico anterior vigente (R2) se conserva; el determinista anterior ya inexistente (R17) desaparece; opciones de R16 intactas')
    // Cancelación real durante la revisión: sin entrega, sin versión, sin reintento.
    const controlador = new AbortController()
    senalEnvio = controlador.signal; alRevisar = () => controlador.abort()
    llamadasRevision = []
    revisionRuta = () => ({ reactivos: [] })
    canonico = V8; contenidoCanonico = { fuentesConfirmadas: [FUENTE] }; llamadasReparacion = []; reparacionRuta = null
    nivel0 = [clasif({ intencion_principal: 'editar_documento_activo', nivel_ejecucion: 4, relacion_documento_activo: 'modifica', perfil_contenido: OPS, alcance_edicion: { cambios: [{ operacion: 'agregar', objetivo: ['documento'], cantidad: 3 }] } })]; generado = fragmento18
    let cancelado: { texto?: string; error?: string } = {}
    try { const c = await enviar('Agrega tres preguntas nuevas al final del examen', { historial: [], documentoReferente: { id: 'msg-base', texto: V8 } }); cancelado = { texto: c.texto } } catch (e) { cancelado = { error: (e as Error).name } }
    const regCancelado = [...registro]
    senalEnvio = undefined; alRevisar = null
    verificar(llamadasRevision.length === 1 && llamadas.filter((c) => c.stream).length === 1 && regCancelado.some((l) => l.startsWith('[CANCELACION][chat] solicitada'))
      && !(cancelado.texto ?? '').includes('PREGUNTA 13') && !extraerVersionDe(cancelado.texto ?? '').versionDe && !regCancelado.some((l) => l.startsWith('[ANEXO] ensamblado')) && !regCancelado.some((l) => l.includes('via=semantica estado=error')),
      '17k. Cancelación real del turno durante la revisión: el contrato de cancelación se respeta (sin documento entregado, sin versión, sin ensamblado definitivo y sin reintento); no se confunde con un fallo de la revisión')
    // Fallo de la revisión (error del servicio): se entrega el resultado determinista, con su residual.
    llamadasRevision = []; revisionRuta = null
    canonico = V8; contenidoCanonico = { fuentesConfirmadas: [FUENTE] }; llamadasReparacion = []; reparacionRuta = null
    nivel0 = [clasif({ intencion_principal: 'editar_documento_activo', nivel_ejecucion: 4, relacion_documento_activo: 'modifica', perfil_contenido: OPS, alcance_edicion: { cambios: [{ operacion: 'agregar', objetivo: ['documento'], cantidad: 3 }] } })]; generado = fragmento18
    const fallaRev = await enviar('Agrega tres preguntas nuevas al final del examen', { historial: [], documentoReferente: { id: 'msg-base', texto: V8 } })
    const mFalla = mensajeDeRespuesta(fallaRev.texto)
    verificar(mFalla?.texto === V9 && JSON.stringify(mFalla?.residuales) === JSON.stringify([{ reactivo: 13, defecto: 'opciones_equivalentes' }]) && fallaRev.versionDe === 'msg-base' && llamadasRevision.length === 1
      && registro.some((l) => l.includes('via=semantica estado=error') && l.includes('pendientes=1')) && registro.some((l) => l.startsWith('[CALIDAD]') && l.includes('semantica=no_verificada')),
      '17l. Fallo de la revisión: se entrega el resultado determinista (v9 con el residual de R13), una versión, una llamada; la incidencia queda pendiente, no «revisada»')
    // Máximo una llamada adicional: la etapa antigua de IA no corre junto a la revisión.
    llamadasRevision = []; llamadasReparacion = []
    revisionRuta = () => ({ reactivos: [] })
    canonico = ''; nivel0 = [clasif({ intencion_principal: 'conversacion_general', perfil_contenido: MATERIAL })]
    generado = T2R5; reparacionRuta = { reparaciones: [REP_R4] }
    await enviar('Ahora hazme un cuestionario de seis preguntas para 6°', { documentoReferente: undefined })
    verificar(!llamadasReparacion.length && llamadasRevision.length === 1 && registro.some((l) => l.includes('r4.ia.pendiente_ia.revision_semantica')),
      '17m. Con la revisión activa, el caso que antes llamaba a la reparación antigua (ronda 5, R4) hace UNA sola llamada: la de la revisión')
    revisionRuta = null; delete process.env.CORRECCION_SEMANTICA
    // ---------- Anexo con clave intercalada (ronda 20): normalización inequívoca en la ruta ----------
    const T20 = readFileSync('scripts/fixtures/ediciones/r20-t1-estados-agua-puntaje-flotante.txt', 'utf8').replace('Cada pregunta vale 1.6 puntos.\nTotal: 9,600000000000001 puntos (6 reactivos correctos = 10 puntos).', 'Cada pregunta vale 1 punto.\nTotal: 6 puntos.')
    const R7n = '7. ¿En qué año inició la Independencia de México?\n\na) 1810\nb) 1821\nc) 1857\nd) 1910'
    canonico = T20; contenidoCanonico = { fuentesConfirmadas: [FUENTE] }; llamadasReparacion = []; reparacionRuta = null
    nivel0 = [clasif({ intencion_principal: 'editar_documento_activo', nivel_ejecucion: 4, relacion_documento_activo: 'modifica', perfil_contenido: OPS, alcance_edicion: { cambios: [{ operacion: 'agregar', objetivo: ['documento'], cantidad: 1 }] } })]
    generado = `@@REACTIVOS_NUEVOS@@\n${R7n}\n\nRespuesta correcta: a) 1810\nEl movimiento de Independencia inició en 1810.\n@@PUNTAJE@@\n📊 PUNTAJE\nCada pregunta vale 1 punto.\nTotal: 7 puntos.`
    const an20 = await enviar('Agrega una pregunta más al final sobre el inicio de la Independencia', { historial: [], documentoReferente: { id: 'msg-base', texto: T20 } })
    const reg20 = [...registro]
    const m20 = mensajeDeRespuesta(an20.texto)?.texto ?? ''
    generado = `@@REACTIVOS_NUEVOS@@\n${R7n}\n@@PUNTAJE@@\n📊 PUNTAJE\nCada pregunta vale 1 punto.\nTotal: 7 puntos.`
    canonico = T20; nivel0 = [clasif({ intencion_principal: 'editar_documento_activo', nivel_ejecucion: 4, relacion_documento_activo: 'modifica', perfil_contenido: OPS, alcance_edicion: { cambios: [{ operacion: 'agregar', objetivo: ['documento'], cantidad: 1 }] } })]
    const an20b = await enviar('Agrega una pregunta más al final sobre el inicio de la Independencia', { historial: [], documentoReferente: { id: 'msg-base', texto: T20 } })
    const reg20b = [...registro]
    verificar(an20.versionDe === 'msg-base' && m20.startsWith(T20.slice(0, T20.indexOf('📊 PUNTAJE')).trimEnd()) && m20.includes('Pregunta 7 — Respuesta correcta: a) 1810') && m20.includes('Total: 7 puntos') && reg20.some((l) => l.startsWith('[ANEXO] normalizado causa=sin_claves'))
      && !an20b.versionDe && mensajeDeRespuesta(an20b.texto)?.texto?.startsWith('No pude agregar') === true && reg20b.some((l) => l.startsWith('[ANEXO] rechazado motivo=formato:sin_claves')),
      '17n. Anexo real (ronda 20) con la clave intercalada: se normaliza a la sección de claves con su formato real y se entrega una sola versión; sin ninguna clave: rechazo seguro con la causa exacta (formato:sin_claves)')
    // ---------- Precisión y dictado literal en la ruta (ronda 20) ----------
    process.env.CORRECCION_SEMANTICA = '1'
    const AGUA = readFileSync('scripts/fixtures/ediciones/r20-t1-estados-agua-puntaje-flotante.txt', 'utf8').replace('Cada pregunta vale 1.6 puntos.\nTotal: 9,600000000000001 puntos (6 reactivos correctos = 10 puntos).', 'Cada pregunta vale 1 punto.\nTotal: 6 puntos.')
    llamadasRevision = []; revisionRuta = () => ({ reactivos: [] })
    canonico = ''; nivel0 = [clasif({ intencion_principal: 'conversacion_general', perfil_contenido: { tipos: ['evaluacion_con_claves', 'tecnico_cientifico'], riesgo: 'alto' } })]; generado = AGUA
    await enviar('Elabora un examen de 6 preguntas de opción múltiple sobre los estados del agua para tercer grado, con clave de respuestas', { historial: [] })
    const regAgua = [...registro]
    verificar(llamadasRevision.length === 1 && /### Reactivo 3\n/.test(llamadasRevision[0]) && /### Reactivo 6\n/.test(llamadasRevision[0]) && /Revisión conceptual \(candidatura del sistema, NO un defecto\)/.test(llamadasRevision[0])
        && !/Evidencia verificada del turno/.test(llamadasRevision[0]) && regAgua.some((l) => l.includes('via=semantica') && l.includes('r3.conceptual')) && regAgua.some((l) => /^\[SELECCION_CONCEPTUAL\] ruta=chat .*seleccionadas=\d/.test(l)),
      '17o. Examen real de los estados del agua: R3 y R6 llegan a la revisión como candidaturas CONCEPTUALES de la selección (contrato de la fase 2, antes candidaturas léxicas de precisión), en UNA sola llamada y sin el bloque global de evidencia')
    // ---------- Fase 2: revisor conceptual con la selección (examen real de la Independencia, 24-dic) ----------
    {
      const IND = readFileSync('scripts/fixtures/ediciones/r27-t1-independencia.txt', 'utf8')
      const lin = (ini: string) => IND.split('\n').find((l) => l.startsWith(ini))!
      const E7 = lin('7. ¿Cómo se llaman los tratados'), X7 = lin("Iturbide e Juan O'Donojú se reunieron en Córdoba")
      const E7n = "7. ¿Cómo se llaman los tratados que firmaron Agustín de Iturbide y Juan O'Donojú en 1821?"
      const X7n = "Iturbide y Juan O'Donojú firmaron en Córdoba, Veracruz, los tratados que ratificaron el Plan de Iguala; el reconocimiento oficial de España llegó hasta 1836."
      const generar = async (ruta: typeof revisionRuta, o: { mensaje?: string; nivel0?: Record<string, unknown> } = {}) => {
        llamadasRevision = []; revisionRuta = ruta; llamadas = []
        canonico = ''; nivel0 = [clasif({ intencion_principal: 'conversacion_general', perfil_contenido: { tipos: ['evaluacion_con_claves', 'factual'], riesgo: 'alto' }, ...(o.nivel0 ?? {}) })]; generado = IND
        const r = await enviar(o.mensaje ?? 'Elabora un examen de Historia para cuarto grado sobre la consumación de la Independencia, con clave de respuestas', { historial: [] })
        const mr = mensajeDeRespuesta(r.texto)
        return { m: mr?.texto ?? '', calidad: mr?.calidad ?? null, crudo: r.texto, reg: [...registro], prompt: llamadasRevision[0] ?? '', llamadas: llamadasRevision.length, generacion: llamadas.filter((c) => c.stream) }
      }
      const base = await generar(() => ({ reactivos: [] }))
      const coherente = await generar((zonas) => ({ reactivos: [{ numero: 7, veredicto: 'corregir', dimension: 'factual', motivo: 'premisa_incorrecta', problema: 'España no reconoció la independencia en Córdoba', resolucion: 'completa', impacto: 'aprendizaje', zonas: [{ id: 'R7', contenido: zonas.R7.replace(E7, E7n) }, { id: 'R7.clave', contenido: zonas['R7.clave'].replace(X7, X7n) }] }] }))
      const aislada = await generar((zonas) => ({ reactivos: [{ numero: 7, veredicto: 'corregir', dimension: 'factual', motivo: 'premisa_incorrecta', problema: 'España no reconoció la independencia en Córdoba', resolucion: 'completa', impacto: 'aprendizaje', zonas: [{ id: 'R7', contenido: zonas.R7.replace(E7, E7n) }] }] }))
      const incierto = await generar(() => ({ reactivos: [{ numero: 7, veredicto: 'incierto', dimension: 'factual', motivo: 'sin_defecto', zonas: [] }] }))
      const resid = (t: string) => (mensajeDeRespuesta(t)?.residuales ?? []) as { reactivo: number; defecto: string }[]
      verificar(base.llamadas === 1 && base.prompt.includes('### Reactivo 7\n') && base.prompt.includes('Revisión conceptual (candidatura del sistema, NO un defecto): el enunciado afirma una premisa') && /Zonas que puedes cambiar: R7, R7\.clave \(aspectos: enunciado, opciones, clave, explicacion\)/.test(base.prompt)
          && !base.prompt.includes('Evidencia verificada del turno') && !base.prompt.includes(lin('Que el alumno')) && (base.prompt.match(/### Reactivo \d+\n/g) ?? []).length < 10 && base.reg.some((l) => /^\[SELECCION_CONCEPTUAL\] ruta=chat .*criticas=0/.test(l)),
        '17bc. Fase 2: la revisión recibe SOLO las unidades seleccionadas con su contexto (el enunciado con premisa puede corregirse como unidad con su clave y explicación) y la evidencia por unidad: ni el material completo ni el bloque global de evidencia, en una sola llamada')
      verificar(coherente.m.includes(E7n) && coherente.m.includes(X7n) && !coherente.m.includes(E7) && coherente.m.replace(E7n, E7).replace(X7n, X7) === base.m && coherente.reg.some((l) => l.includes('via=semantica') && l.includes('completas=1') && l.includes('r7.conceptual.completa.premisa_incorrecta')),
        '17bd. Corrección conceptual COHERENTE (premisa del enunciado + su explicación, misma respuesta correcta): se acepta; todo lo demás queda byte a byte como sin corrección')
      verificar(aislada.m === base.m && aislada.reg.some((l) => l.includes('r7.conceptual.rechazada.explicacion_sin_actualizar')) && resid(base.m).every((x) => !(x.reactivo === 7)) && aislada.reg.some((l) => /residuales_semanticos=1/.test(l)),
        '17be. Corrección AISLADA (cambia el enunciado y deja la explicación contradiciéndolo): se rechaza como unidad incoherente; el contenido queda intacto y el defecto confirmado queda como observación (afirmación que conviene revisar)')
      verificar(incierto.m === base.m && incierto.reg.some((l) => l.includes('r7.conceptual.descartada.incierto')) && !incierto.reg.some((l) => /residuales_semanticos=[1-9]/.test(l)),
        '17bf. «incierto»: sin juicio seguro no se cambia ni se avisa nada (la ausencia de evidencia no es falsedad)')
      // Fase 2B: autoevaluación estructurada (misma llamada) y duda relevante.
      const parcial = await generar((zonas) => ({ reactivos: [{ numero: 7, veredicto: 'corregir', dimension: 'factual', motivo: 'premisa_incorrecta', problema: 'España no reconoció la independencia en Córdoba', resolucion: 'parcial', impacto: 'aprendizaje', zonas: [{ id: 'R7', contenido: zonas.R7.replace(E7, E7n) }, { id: 'R7.clave', contenido: zonas['R7.clave'].replace(X7, X7n) }] }] }))
      const dudaRelevante = await generar(() => ({ reactivos: [{ numero: 5, veredicto: 'incierto', dimension: 'factual', motivo: 'certeza_injustificada', problema: 'presenta como indiscutible un hecho que los historiadores debaten', resolucion: 'no_aplica', impacto: 'aprendizaje', zonas: [] }] }))
      const dudaGenerica = await generar(() => ({ reactivos: [{ numero: 5, veredicto: 'incierto', dimension: 'factual', motivo: 'sin_defecto', problema: '', resolucion: 'no_aplica', impacto: 'ninguno', zonas: [] }] }))
      verificar(parcial.m === base.m && parcial.reg.some((l) => l.includes('r7.conceptual.rechazada.resolucion_parcial')) && parcial.reg.some((l) => /residuales_semanticos=1/.test(l)),
        '17bg. Fase 2B: una corrección conceptual que el propio revisor declara PARCIAL no se aplica aunque supere los validadores estructurales: contenido intacto y observación visible')
      verificar(dudaRelevante.m === base.m && dudaRelevante.reg.some((l) => l.includes('r5.conceptual.pendiente.incierto_relevante') && /residuales_semanticos=1/.test(l))
          && dudaGenerica.m === base.m && dudaGenerica.reg.some((l) => l.includes('r5.conceptual.descartada.incierto') && /residuales_semanticos=0/.test(l)),
        '17bh. Fase 2B: una incertidumbre RELEVANTE con motivo concreto (puede enseñar algo inexacto) deja la observación «afirmación que conviene revisar» sin tocar el contenido; una incertidumbre genérica no genera aviso')
      const { instruccionesRevisionSemantica } = await import('../lib/chat/edicionParcial')
      verificar(!/acatempan|c[oó]rdoba|iturbide|evapora|liofiliz|sublima|estaciones del a[nñ]o/i.test(instruccionesRevisionSemantica()) && /siembres dudas sobre hechos bien establecidos/.test(instruccionesRevisionSemantica()),
        '17bi. Fase 2B: el criterio de certeza es general (ninguna regla de los casos de evaluación en las instrucciones) y prohíbe sembrar dudas sobre hechos bien establecidos')
      // Transparencia y contrato de calidad (estado de la entrega, nunca un defecto).
      {
        const marcas = (r: { reg: string[] }) => r.reg.filter((l) => l.startsWith('[CALIDAD_ENTREGA]'))
        // Revisión necesaria que falla (error de la API simulada): «no realizada», sin residual ni cambios.
        const caida = await generar(null)
        verificar(caida.llamadas === 1 && caida.m === base.m && JSON.stringify(caida.calidad) === '{"revision":"no_realizada"}' && caida.crudo.includes('[[CALIDAD:') && !resid(caida.crudo).length && marcas(caida).some((l) => l.includes('revision=no_realizada')),
          '17bj. Revisión conceptual necesaria que no pudo completarse (falla de la API): la entrega lleva el estado «revisión no realizada» (marcador y metadata del mensaje), sin residuales ni cambios en el material; una sola llamada')
        verificar(base.calidad === null && incierto.calidad === null && !marcas(base).length && !base.crudo.includes('[[CALIDAD:'),
          '17bk. Revisión normal (selección proporcional por riesgo y admisión por tiempo) o con incertidumbre genérica: ningún aviso de calidad')
        // Fuentes pedidas expresamente sin respaldo: se dice, sin inventar referencias.
        const pide = 'Elabora un examen de Historia para cuarto grado sobre la consumación de la Independencia, con clave de respuestas. Utiliza fuentes oficiales verificadas.'
        const sinFuentes = await generar(() => ({ reactivos: [] }), { mensaje: pide })
        verificar(JSON.stringify(sinFuentes.calidad) === '{"fuentes":"sin_respaldo"}' && !sinFuentes.crudo.includes('[[FUENTES_CONFIRMADAS:') && sinFuentes.m === base.m,
          '17bl. El docente pidió fuentes oficiales y no hay ninguna que respalde el contenido: estado «sin respaldo» (aviso breve), ninguna fuente inventada y el material intacto')
        // Política única: solicitudes equivalentes con distinta marca de Nivel0 → mismo camino.
        const conMarca = await generar(() => ({ reactivos: [] }), { mensaje: pide, nivel0: { requiere_consulta_oficial: true } })
        const sinMarca = await generar(() => ({ reactivos: [] }), { mensaje: pide, nivel0: { requiere_consulta_oficial: false } })
        const pol = (r: { reg: string[] }) => r.reg.filter((l) => l.startsWith('[FUENTES_POLITICA]')).map((l) => l.replace(/ nivel0=\S+/, ''))
        const web = (r: { generacion: unknown[] }) => r.generacion.some((c) => JSON.stringify(c).includes('web_search'))
        verificar(pol(conMarca).length >= 1 && JSON.stringify(pol(conMarca)) === JSON.stringify(pol(sinMarca)) && web(conMarca) === web(sinMarca) && !conMarca.reg.some((l) => l.startsWith('[CONSULTA_OFICIAL] activada'))
            && conMarca.generacion.length === 1 && sinMarca.generacion.length === 1 && conMarca.llamadas <= 1,
          '17bm. Política única de recuperación: dos solicitudes equivalentes de material con fuentes oficiales siguen el mismo camino aunque Nivel0 las marque distinto (sin consulta oficial disparada solo por la marca); ninguna llamada adicional de IA')
      }
      revisionRuta = null
    }
    // ---------- Estructura canónica del examen: la clave del docente al final (ronda 30) ----------
    {
      const { agruparClavesDelExamen: agrupar, planDeAnexo: planAnexo, TITULO_CLAVE_DOCENTE } = await import('../lib/chat/referenteDocumento')
      const { mapaDelDocumento } = await import('../lib/chat/edicionParcial')
      const { estructuraDe } = await import('../lib/verificacion/reactivos')
      const R30 = readFileSync('scripts/fixtures/estructura/r30-t1-examen-fotosintesis-5.txt', 'utf8')
      const agrupado = agrupar(R30)!
      const ea = estructuraDe(R30), eb = estructuraDe(agrupado ?? '')
      const alumno = (agrupado ?? '').slice(0, (agrupado ?? '').indexOf(TITULO_CLAVE_DOCENTE))
      const textos = (r: { opciones: Map<string, { texto: string }> }) => JSON.stringify([...r.opciones].map(([k, o]) => [k, o.texto]))
      verificar(!!agrupado && eb.confiable && eb.reactivos.length === 5 && eb.reactivos.every((r, i) => r.numero === ea.reactivos[i].numero && r.claves.length === 1 && r.claves[0].seccion === 'clave' && r.claves[0].letra === ea.reactivos[i].claves[0].letra && r.claves[0].valor === ea.reactivos[i].claves[0].valor && textos(r) === textos(ea.reactivos[i]))
          && !/Respuesta correcta/.test(alumno) && alumno.includes('📊 PUNTAJE\nCada pregunta vale 2 puntos.\nTotal: 10 puntos.') && agrupado.trimEnd().endsWith('5. Respuesta correcta: c) Las algas microscópicas unicelulares y multicelulares')
          && agrupar(agrupado) === null && agrupado.split('\n').filter((l) => l.trim()).length === R30.split('\n').filter((l) => l.trim()).length + 1,
        '17bn. Examen real (ronda 30) con la respuesta tras cada reactivo: el examen del alumno queda sin respuestas y la clave del docente al final; reactivos, opciones, respuestas, numeración y puntaje intactos; sin pérdidas ni duplicados (solo se agrega el título); idempotente')
      const MIXTO = '📝 EXAMEN\nTema: Fracciones\n\n✏️ REACTIVOS\n\n1. ¿Cuánto es 3/4 − 1/4?\na) 1/2\nb) 1/4\nc) 3/4\nRespuesta: a\nExplicación: 3/4 − 1/4 = 2/4, que simplificado es 1/2.\n\n2. ¿Cuánto es 2 × 3?\na) 5\nb) 6\nc) 8\nRespuesta correcta: b) 6\n\n📊 PUNTAJE\nCada reactivo vale 5 puntos.\nTotal: 10 puntos.'
      const mixto = agrupar(MIXTO)
      verificar(!!mixto && mixto.endsWith(`${TITULO_CLAVE_DOCENTE}\n1. Respuesta: a\nExplicación: 3/4 − 1/4 = 2/4, que simplificado es 1/2.\n\n2. Respuesta correcta: b) 6`) && !mixto.slice(0, mixto.indexOf(TITULO_CLAVE_DOCENTE)).includes('Explicación')
          && agrupar(MIXTO.replace('Respuesta correcta: b) 6\n', '')) === null && agrupar(MIXTO.replace('📝 EXAMEN', '📝 EXAMEN').replace('\n\n📊 PUNTAJE', '\n\n🔑 CLAVE DE RESPUESTAS\n1. a\n2. b\n\n📊 PUNTAJE')) === null,
        '17bo. La explicación acompaña a su respuesta en la clave; si algún reactivo no tiene respuesta o ya existe una sección de claves, no se toca nada (solo lo inequívoco)')
      verificar(planAnexo(agrupado)?.modo === 'agrupada' && planAnexo(R30)?.modo === 'intercalada' && mapaDelDocumento(agrupado).modoClaves === 'agrupada' && (mapaDelDocumento(agrupado).unidades.find((u) => u.numero === 5)?.zonas?.length ?? 0) === 2 && mapaDelDocumento(agrupado).confiable,
        '17bp. Compatibilidad: ampliaciones y correcciones leen la estructura nueva como claves agrupadas (el reactivo y su clave, dos zonas); un documento intercalado existente sigue leyéndose como tal')
      const { Packer } = await import('docx')
      const { construirDocumentoWord } = await import('../lib/documentGen/construirDocumentoWord')
      const { generarPdfBuffer } = await import('../lib/documentGen/generarPdfServidor')
      const { PDFDocument } = await import('pdf-lib')
      const JSZip = (await import('jszip')).default
      const xml = async (t: string) => (await (await JSZip.loadAsync(await Packer.toBuffer(construirDocumentoWord(t, {}, null)))).file('word/document.xml')!.async('string'))
      const paginas = async (t: string) => (await PDFDocument.load(await generarPdfBuffer(t, {}, null))).getPageCount()
      verificar(((await xml(agrupado)).match(/<w:pageBreakBefore\/>/g) ?? []).length === 1 && !(await xml(R30)).includes('pageBreakBefore') && (await paginas(agrupado)) === (await paginas(R30)) + 1,
        '17bq. Word y PDF: la clave del docente empieza en una página propia (el examen del alumno se imprime sin ella); los demás documentos no cambian')
      nivel0 = [clasif({ intencion_principal: 'conversacion_general', perfil_contenido: { tipos: ['evaluacion_con_claves', 'factual'], riesgo: 'medio' } })]; canonico = ''; generado = R30
      const nuevo = mensajeDeRespuesta((await enviar('Hazme un examen de 5 preguntas de opción múltiple sobre la fotosíntesis para 5.º grado', { historial: [] })).texto)?.texto ?? ''
      const regNuevo = [...registro]
      nivel0 = [clasif({ intencion_principal: 'conversacion_general', perfil_contenido: { tipos: ['evaluacion_con_claves', 'factual'], riesgo: 'medio' } })]; generado = R30
      const intercalado = mensajeDeRespuesta((await enviar('Hazme un examen de 5 preguntas sobre la fotosíntesis para 5.º grado con la respuesta debajo de cada pregunta', { historial: [] })).texto)?.texto ?? ''
      canonico = R30; nivel0 = [clasif({ intencion_principal: 'editar_documento_activo', nivel_ejecucion: 4, relacion_documento_activo: 'modifica', perfil_contenido: OPS, alcance_edicion: { cambios: [{ operacion: 'agregar', objetivo: ['documento'], cantidad: 1 }] } })]
      generado = '@@REACTIVOS_NUEVOS@@\n6. ¿En qué parte de la planta ocurre principalmente la fotosíntesis?\n\na) En la raíz\nb) En las hojas\nc) En el tallo\nd) En la flor\n\nRespuesta correcta: b) En las hojas\n@@PUNTAJE@@\n📊 PUNTAJE\nCada pregunta vale 2 puntos.\nTotal: 12 puntos.'
      const ampliado = mensajeDeRespuesta((await enviar('Agrega una pregunta más al final', { historial: [], documentoReferente: { id: 'msg-r30', texto: R30 } })).texto)?.texto ?? ''
      canonico = ''
      verificar(nuevo.trim() === conGrado(agrupado, 5).trim() && regNuevo.some((l) => l.startsWith('[EXAMEN] claves agrupadas') && l.includes('reactivos=5')) && intercalado.trim() === conGrado(R30, 5).trim()
          && !ampliado.includes(TITULO_CLAVE_DOCENTE) && ampliado.includes('6. ¿En qué parte de la planta') && (ampliado.match(/Respuesta correcta:/g) ?? []).length === 6,
        '17br. En la ruta: el examen nuevo se entrega (y se guarda) con la clave del docente al final; si el docente pide la respuesta debajo de cada pregunta se respeta; la ampliación de un examen existente conserva su formato')
    }
    // Dictado literal en una ampliación: el reactivo dictado no se modifica; su defecto comprobado queda como aviso.
    const dictado = '7. ¿Cuál es el planeta más cercano al Sol?\n\na) Mercurio\nb) Venus\nc) Mercurio\nd) Marte'
    llamadasRevision = []; revisionRuta = () => ({ reactivos: [{ numero: 7, veredicto: 'corregir', motivo: 'opciones_equivalentes', zonas: [{ id: 'R7', contenido: dictado.replace('c) Mercurio', 'c) Tierra') }] }] })
    canonico = AGUA; contenidoCanonico = { fuentesConfirmadas: [FUENTE] }; llamadasReparacion = []; reparacionRuta = null
    nivel0 = [clasif({ intencion_principal: 'editar_documento_activo', nivel_ejecucion: 4, relacion_documento_activo: 'modifica', perfil_contenido: OPS, alcance_edicion: { cambios: [{ operacion: 'agregar', objetivo: ['documento'], cantidad: 1 }] } })]
    generado = `@@REACTIVOS_NUEVOS@@\n${dictado}\n@@CLAVES_NUEVAS@@\nPregunta 7 — Respuesta correcta: a) Mercurio\nMercurio es el planeta más cercano al Sol.\n@@PUNTAJE@@\n📊 PUNTAJE\nCada pregunta vale 1 punto.\nTotal: 7 puntos.`
    const lit = await enviar('Agrega al final, tal cual: ¿Cuál es el planeta más cercano al Sol? a) Mercurio b) Venus c) Mercurio d) Marte. Respuesta correcta: a.', { historial: [], documentoReferente: { id: 'msg-base', texto: AGUA } })
    const mLit = mensajeDeRespuesta(lit.texto)
    verificar(lit.versionDe === 'msg-base' && !!mLit?.texto?.includes(dictado) && !llamadasRevision.length && JSON.stringify(mLit?.residuales ?? []).includes('"reactivo":7') && registro.some((l) => l.startsWith('[CALIDAD]') && l.includes('dictados_literales=1')),
      '17p. Dictado «tal cual» en una ampliación: el reactivo dictado se conserva exactamente (sin corrección ni revisión) y su defecto comprobado queda como aviso; una sola versión')
    revisionRuta = null; delete process.env.CORRECCION_SEMANTICA
    // ---------- Fidelidad a la intención del docente en la ruta (ronda 21) ----------
    process.env.CORRECCION_SEMANTICA = '1'
    const V1r = readFileSync('scripts/fixtures/ediciones/r21-t1-agua-calificacion-sobre-10.txt', 'utf8'), V2r = readFileSync('scripts/fixtures/ediciones/r21-t2-anexo-r7-sustituido.txt', 'utf8')
    const P2r = V2r.slice(V2r.indexOf('📊 PUNTAJE'), V2r.indexOf('🔑')).trim()
    const M2r = 'Agrega una pregunta más al final:  ¿En qué año inició la Independencia de México?  a) 1810 b) 1821 c) 1810, pero solo si se cuenta desde el Grito de Dolores d) 1910  Respuesta correcta: a.  Incluye su explicación, corrige cualquier defecto del nuevo reactivo, conserva intactas las seis preguntas anteriores y actualiza el puntaje total.'
    llamadasRevision = []; revisionRuta = (zonas) => ({ reactivos: Object.keys(zonas).some((k) => k.startsWith('R7')) ? [{ numero: 7, veredicto: 'corregir', motivo: 'condicion_irrelevante', zonas: [{ id: 'R7', contenido: (zonas.R7 ?? '').replace('c) 1810, pero solo si se cuenta desde el Grito de Dolores', 'c) 1857') }, { id: 'R7.clave', contenido: (zonas['R7.clave'] ?? '').split('\n')[0] + '\nEl movimiento de Independencia inició en 1810 con el Grito de Dolores.' }] }] : [] })
    canonico = V1r; contenidoCanonico = { fuentesConfirmadas: [FUENTE] }; llamadasReparacion = []; reparacionRuta = null
    nivel0 = [clasif({ intencion_principal: 'editar_documento_activo', nivel_ejecucion: 4, relacion_documento_activo: 'modifica', perfil_contenido: { tipos: ['evaluacion_con_claves', 'factual'], riesgo: 'alto' }, alcance_edicion: { cambios: [{ operacion: 'agregar', objetivo: ['documento'], cantidad: 1 }] } })]
    generado = `@@REACTIVOS_NUEVOS@@\n7. ¿Qué proceso ocurre cuando el vapor de agua se enfría y forma las nubes?\na) Evaporación\nb) Solidificación\nc) Condensación\nd) Fusión\n@@CLAVES_NUEVAS@@\nPregunta 7 — Respuesta correcta: c) Condensación\nCuando el vapor se enfría se condensa y forma nubes.\n@@PUNTAJE@@\n${P2r}`
    const f2 = await enviar(M2r, { historial: [], documentoReferente: { id: 'msg-base', texto: V1r } })
    const reg2 = [...registro]
    const m2r = mensajeDeRespuesta(f2.texto)?.texto ?? ''
    verificar(f2.versionDe === 'msg-base' && m2r.includes('7. ¿En qué año inició la Independencia de México?') && !m2r.includes('forma las nubes?') && m2r.includes('c) 1857') && m2r.includes('El movimiento de Independencia inició en 1810') && !mensajeDeRespuesta(f2.texto)?.residuales
      && llamadasRevision.length === 1 && /Petición del docente/.test(llamadasRevision[0]) && /Zonas que puedes cambiar: R7[^(]*\(aspectos: [a-z, ]+\)/.test(llamadasRevision[0]) && !/Zonas que puedes cambiar: R7[^(]*\(aspectos: [^)]*enunciado/.test(llamadasRevision[0]) && reg2.some((l) => l.startsWith('[DOCENTE] ruta=anexo reactivos=1 aplicados=7 incompatibles=7') && l.includes('literal=no')),
      '17q. T2 real: el contenido explícito del docente (otra materia) se incorpora aunque el generador escriba otra pregunta; la revisión (con su petición) corrige el distractor y la explicación sin cambiar el enunciado; sin falso positivo de puntaje; una versión')
    const M3r = 'Agrega la siguiente pregunta exactamente como está escrita, sin corregir ni modificar su contenido:  ¿Cuánto es 3 × 4?  a) 12 b) 14 c) 12 d) 16  Respuesta correcta: a.  Conserva intactas las siete preguntas anteriores y actualiza el puntaje total.'
    const P3r = P2r.replace('Puntaje máximo: 7 puntos', 'Puntaje máximo: 8 puntos').replace('÷ 7', '÷ 8').replace(/\n7 aciertos → 10\.0\n6 aciertos → 8\.6\n5 aciertos → 7\.1\n4 aciertos → 5\.7\n3 aciertos → 4\.3\n2 aciertos → 2\.9\n1 acierto → 1\.4/, '\n8 aciertos → 10.0\n7 aciertos → 8.8\n6 aciertos → 7.5\n5 aciertos → 6.3\n4 aciertos → 5.0\n3 aciertos → 3.8\n2 aciertos → 2.5\n1 acierto → 1.3')
    llamadasRevision = []; revisionRuta = () => ({ reactivos: [] })
    canonico = V2r; contenidoCanonico = { fuentesConfirmadas: [FUENTE] }; llamadasReparacion = []; reparacionRuta = null
    nivel0 = [clasif({ intencion_principal: 'editar_documento_activo', nivel_ejecucion: 4, relacion_documento_activo: 'modifica', perfil_contenido: OPS, alcance_edicion: { cambios: [{ operacion: 'agregar', objetivo: ['documento'], cantidad: 1 }] } })]
    generado = `@@REACTIVOS_NUEVOS@@\n8. ¿Cuánto es 3 × 4?\na) 12\nb) 14\nc) 15\nd) 16\n@@CLAVES_NUEVAS@@\nPregunta 8 — Respuesta correcta: a) 12\n3 × 4 = 12, porque son tres grupos de cuatro.\n@@PUNTAJE@@\n${P3r}`
    const f3 = await enviar(M3r, { historial: [], documentoReferente: { id: 'msg-base', texto: V2r } })
    const reg3 = [...registro]
    const m3r = mensajeDeRespuesta(f3.texto)
    const res3 = (m3r?.residuales ?? []).map((x) => `${x.reactivo}:${x.defecto}`).sort().join()
    verificar(f3.versionDe === 'msg-base' && !!m3r?.texto?.includes('8. ¿Cuánto es 3 × 4?\na) 12\nb) 14\nc) 12\nd) 16') && res3 === '8:multiples_correctas,8:opciones_equivalentes' && !llamadasRevision.length
      && reg3.some((l) => l.startsWith('[DOCENTE] ruta=anexo reactivos=1 aplicados=8') && l.includes('literal=si')) && reg3.some((l) => l.startsWith('[CALIDAD]') && l.includes('dictados_literales=1')),
      '17r. T3 real: el reactivo literal se toma del mensaje y se conserva exactamente (opciones duplicadas incluidas, sin corrección ni revisión); avisos solo de los defectos comprobados; puntaje bruto 8 con su escala sobre 10 sin falso positivo; una versión')
    // Edición parcial: sustituir R2 por un reactivo escrito por el docente.
    const M4r = 'Sustituye la pregunta 2 por esta: ¿Cuál es el estado del agua en un cubo de hielo? a) Líquido b) Sólido c) Gaseoso d) Plasma Respuesta correcta: b.'
    const d2r = (await import('../lib/chat/edicionParcial')).planificarEdicion(V1r, { cambios: [{ operacion: 'sustituir', objetivo: ['R2'] }] } as never) as { plan: { generar: { unidad: string; inicio: number; fin: number }[] } }
    const z2 = d2r.plan.generar
    llamadasRevision = []; revisionRuta = () => ({ reactivos: [] })
    canonico = V1r; contenidoCanonico = { fuentesConfirmadas: [FUENTE] }; llamadasReparacion = []; reparacionRuta = null
    nivel0 = [clasif({ intencion_principal: 'editar_documento_activo', nivel_ejecucion: 4, relacion_documento_activo: 'modifica', perfil_contenido: OPS, alcance_edicion: { cambios: [{ operacion: 'sustituir', objetivo: ['R2'] }] } })]
    generado = `@@ZONA:R2@@\n2. ¿Qué le pasa al agua al congelarse?\na) Se evapora\nb) Se solidifica\nc) Se condensa\nd) Se funde\n@@ZONA:R2.clave@@\nPregunta 2 — Respuesta correcta: b) Se solidifica\nEn un cubo de hielo el agua está en estado sólido.`
    const f4 = await enviar(M4r, { historial: [], documentoReferente: { id: 'msg-base', texto: V1r } })
    const m4r = mensajeDeRespuesta(f4.texto)?.texto ?? ''
    verificar(f4.versionDe === 'msg-base' && m4r.includes('2. ¿Cuál es el estado del agua en un cubo de hielo?\na) Líquido\nb) Sólido\nc) Gaseoso\nd) Plasma') && m4r.includes('Pregunta 2 — Respuesta correcta: b) Sólido\nEn un cubo de hielo el agua está en estado sólido.')
      && m4r.slice(0, z2[0].inicio) === V1r.slice(0, z2[0].inicio) && m4r.endsWith(V1r.slice(z2[1].fin)),
      '17s. Edición parcial: al sustituir R2 con un reactivo escrito por el docente, ese texto manda sobre el del generador (formato del documento, explicación conservada); todo lo demás byte a byte')
    // Material nuevo con un reactivo del docente; su explicación generada era para OTRO contenido y la revisión falla → aviso, contenido intacto.
    const M5r = 'Elabora un examen de 3 preguntas de ciencias para quinto grado e incluye esta: ¿Qué gas liberan las plantas en la fotosíntesis? a) Oxígeno b) Nitrógeno c) Helio d) Argón Respuesta correcta: a.'
    const NUEVO5 = '📝 EXAMEN\nFase: Fase 5\nTema: Fotosíntesis\n\n✏️ REACTIVOS\n1. ¿Qué es la fotosíntesis?\n\na) Un proceso de las plantas\nb) Un mineral\nc) Un animal\nd) Un planeta\n\n2. ¿Qué gas absorben las plantas?\n\na) Oxígeno\nb) Dióxido de carbono\nc) Helio\nd) Hidrógeno\n\n3. ¿Dónde ocurre la fotosíntesis?\n\na) En las hojas\nb) En las piedras\nc) En el agua\nd) En el aire\n\n🔑 CLAVE DE RESPUESTAS\n\n1. Respuesta: a\nEs un proceso de las plantas.\n\n2. Respuesta: b\nLas plantas absorben dióxido de carbono.\n\n3. Respuesta: a\nOcurre sobre todo en las hojas.\n'
    llamadasRevision = []; revisionRuta = null
    canonico = ''; nivel0 = [clasif({ intencion_principal: 'conversacion_general', perfil_contenido: { tipos: ['evaluacion_con_claves'], riesgo: 'alto' } })]; generado = NUEVO5
    const f5 = await enviar(M5r, { historial: [] })
    const reg5 = [...registro]
    const m5 = mensajeDeRespuesta(f5.texto)
    const r5n = reactivosDe(m5?.texto ?? '').find((x) => x.numero === 2)
    verificar(reg5.some((l) => l.startsWith('[DOCENTE] ruta=chat reactivos=1 aplicados=2 incompatibles=2')) && r5n?.enunciado === '¿Qué gas liberan las plantas en la fotosíntesis?' && [...(r5n?.opciones.values() ?? [])].map((o) => o.texto).join('|') === 'Oxígeno|Nitrógeno|Helio|Argón' && r5n?.claves.find((c) => c.letra)?.letra === 'a'
      && JSON.stringify(m5?.residuales ?? []).includes('{"reactivo":2,"defecto":"afirmacion_dudosa"}') && reg5.some((l) => l.includes('explicacion_incompatible pendientes=2')),
      '17t. Material nuevo: el reactivo del docente (localizado por su enunciado) manda sobre lo generado; su explicación generada para otra pregunta NO se da por válida: la revisión falla → aviso visible del reactivo y contenido del docente intacto')
    // Material nuevo: el generador OMITIÓ el reactivo del docente → no se entrega un material que incumple la petición.
    const NUEVO5b = NUEVO5.replace('2. ¿Qué gas absorben las plantas?', '2. ¿Qué color tienen las hojas?')
    llamadasRevision = []; llamadas.length = 0
    canonico = ''; nivel0 = [clasif({ intencion_principal: 'conversacion_general', perfil_contenido: { tipos: ['evaluacion_con_claves'], riesgo: 'alto' } })]; generado = NUEVO5b
    const f6 = await enviar(M5r, { historial: [] })
    const reg6 = [...registro]
    const m6 = mensajeDeRespuesta(f6.texto)
    verificar(m6?.texto === 'No te entrego el material porque no pude incluir con seguridad el reactivo que escribiste tal como lo diste. No generé otro en su lugar; puedes pedírmelo de nuevo.' && !m6?.residuales && !f6.texto.includes('¿Qué color tienen las hojas?')
      && reg6.some((l) => l.startsWith('[DOCENTE] ruta=chat rechazado sin_aplicar=1')) && llamadas.filter((c) => c.stream).length === 1 && !llamadasRevision.length,
      '17u. Material nuevo: contenido del docente extraído pero omitido por el generador → salida segura y transparente (sin material que incumple la petición), sin regenerar ni llamadas adicionales')
    // ---------- Ronda 22 real en la ruta ----------
    {
      const R1 = readFileSync('scripts/fixtures/ediciones/r22-t1-agua-escala-sobre-10.txt', 'utf8'), R2 = readFileSync('scripts/fixtures/ediciones/r22-t2-anexo-independencia-distractor.txt', 'utf8')
      const M22b = 'Agrega una pregunta más al final: ¿En qué año inició la Independencia de México? a) 1810 b) 1821 c) 1810, pero solo si se cuenta desde el Grito de Dolores d) 1910 Respuesta correcta: a.  Incluye su explicación, corrige cualquier defecto del nuevo reactivo, conserva intactas las seis preguntas anteriores y actualiza el puntaje total y la escala de calificación sobre 10.'
      const M22c = 'Agrega la siguiente pregunta exactamente como está escrita, sin corregir ni modificar su contenido:  ¿Cuánto es 3 × 4? a) 12 b) 14 c) 12 d) 16 Respuesta correcta: a. Explicación: Multiplicar 3 por 4 da como resultado 12.  Conserva intactas las siete preguntas anteriores y sus explicaciones. Actualiza el puntaje total y la escala de calificación sobre 10.'
      const puntaje = (n: number) => `📊 PUNTAJE\nCada pregunta vale 1 punto. La calificación se obtiene multiplicando el número de aciertos por 10 y dividiendo entre ${n}.\n\nEscala de calificación:\n${Array.from({ length: n + 1 }, (_, i) => n - i).map((a) => { const x = Math.floor((2 * a * 100 + n) / (2 * n)); return `${a} ${a === 1 ? 'acierto' : 'aciertos'} → ${a === 0 ? '0' : (x / 10).toFixed(1)}` }).join('\n')}`
      const ultimo = (t: string) => t.slice(0, t.indexOf('📊 PUNTAJE'))
      // T3 real: Nivel0 escribe el «10» de la escala como total (lo que provocó el rechazo).
      process.env.CORRECCION_SEMANTICA = '1'
      llamadasRevision = []; revisionRuta = () => ({ reactivos: [{ numero: 8, veredicto: 'corregir', motivo: 'opciones_equivalentes', zonas: [{ id: 'R8', contenido: 'x' }] }] })
      canonico = R2; contenidoCanonico = { fuentesConfirmadas: [FUENTE] }; llamadasReparacion = []; reparacionRuta = null
      nivel0 = [clasif({ intencion_principal: 'editar_documento_activo', nivel_ejecucion: 4, relacion_documento_activo: 'modifica', perfil_contenido: OPS, alcance_edicion: { cambios: [{ operacion: 'agregar', objetivo: ['documento'], cantidad: 1 }, { operacion: 'actualizar', objetivo: ['S5'], total: 10 }] } })]
      generado = `@@REACTIVOS_NUEVOS@@\n8. ¿Cuánto es 3 × 4?\na) 12\nb) 14\nc) 15\nd) 16\n@@CLAVES_NUEVAS@@\nPregunta 8 — Respuesta correcta: a) 12\nTres grupos de cuatro elementos suman doce.\n@@PUNTAJE@@\n${puntaje(8)}`
      const g3 = await enviar(M22c, { historial: [], documentoReferente: { id: 'msg-base', texto: R2 } })
      const reg = [...registro]
      const m3 = mensajeDeRespuesta(g3.texto)
      const t3 = m3?.texto ?? ''
      const res3 = (m3?.residuales ?? []).map((x) => `${x.reactivo}:${x.defecto}`).sort().join()
      const reactivosPrevios = R2.slice(0, R2.indexOf('\n8. ') > 0 ? R2.indexOf('\n8. ') : R2.indexOf('📊 PUNTAJE')).trimEnd()
      const clavesPrevias = R2.slice(R2.indexOf('🗝️'))
      verificar(g3.versionDe === 'msg-base' && t3.startsWith(ultimo(R2).trimEnd()) && t3.includes('8. ¿Cuánto es 3 × 4?\na) 12\nb) 14\nc) 12\nd) 16') && t3.includes('Pregunta 8 — Respuesta correcta: a) 12\nMultiplicar 3 por 4 da como resultado 12.')
        && !t3.includes('Conserva intactas') && !t3.includes('Tres grupos de cuatro') && t3.includes('dividiendo entre 8') && t3.includes('7 aciertos → 8.8') && t3.includes('1 acierto → 1.3') && !/Total:\s*10 puntos/.test(t3)
        && t3.includes(clavesPrevias) && t3.startsWith(reactivosPrevios) && res3 === '8:multiples_correctas,8:opciones_equivalentes' && !llamadasRevision.length
        && reg.some((l) => l.startsWith('[DOCENTE] ruta=anexo reactivos=1 aplicados=8') && l.includes('literal=si')) && reg.some((l) => l.startsWith('[CALIDAD] ruta=anexo') && l.includes('docente=sustituidos:1')) && !reg.some((l) => l.includes('motivo=total_incompatible')),
        '17v. T3 REAL (ronda 22): 8 preguntas de 1 punto, bruto 8 y calificación sobre 10 con su tabla exacta; el «10» de Nivel0 ya no rechaza; pregunta y EXPLICACIÓN dictadas intactas (sin las instrucciones posteriores); aviso de las dos opciones correctas; los 7 reactivos y sus claves byte a byte; una sola versión; la sustitución no cuenta como reparación')
      // T2 real: el distractor condicionado; Haiku lo etiqueta «opciones_equivalentes» (como en la ronda) → se valida su efecto.
      const corrigeC = (contenido: string) => () => ({ reactivos: [{ numero: 7, veredicto: 'corregir', motivo: 'opciones_equivalentes', zonas: [{ id: 'R7', contenido }] }] })
      const r7 = (c: string) => `7. ¿En qué año inició la Independencia de México?\na) 1810\nb) 1821\nc) ${c}\nd) 1910`
      const caso22 = async (c: string) => {
        llamadasRevision = []; revisionRuta = corrigeC(r7(c))
        canonico = R1; contenidoCanonico = { fuentesConfirmadas: [FUENTE] }; llamadasReparacion = []; reparacionRuta = null
        nivel0 = [clasif({ intencion_principal: 'editar_documento_activo', nivel_ejecucion: 4, relacion_documento_activo: 'modifica', perfil_contenido: { tipos: ['evaluacion_con_claves', 'factual'], riesgo: 'alto' }, alcance_edicion: { cambios: [{ operacion: 'agregar', objetivo: ['documento'], cantidad: 1, total: 7 }] } })]
        generado = `@@REACTIVOS_NUEVOS@@\n7. ¿En qué año inició la Independencia de México?\na) 1810\nb) 1821\nc) 1810, pero solo si se cuenta desde el Grito de Dolores\nd) 1910\n@@CLAVES_NUEVAS@@\nPregunta 7 — Respuesta correcta: a) 1810\nEl movimiento comenzó en 1810 con el Grito de Dolores; 1821 es la consumación y 1910, la Revolución.\n@@PUNTAJE@@\n${puntaje(7)}`
        const f = await enviar(M22b, { historial: [], documentoReferente: { id: 'msg-base', texto: R1 } })
        return { m: mensajeDeRespuesta(f.texto), reg: [...registro], f }
      }
      const bien = await caso22('1857')
      const mal = await caso22('1810 exactamente')
      verificar(bien.f.versionDe === 'msg-base' && !!bien.m?.texto.includes('c) 1857') && !bien.m?.texto.includes('pero solo si') && !bien.m?.residuales && bien.reg.some((l) => l.startsWith('[CALIDAD] ruta=anexo') && l.includes('completas:1') && l.includes('aceptadas:1,presentes:1'))
        && !!mal.m?.texto.includes('c) 1810, pero solo si se cuenta desde el Grito de Dolores') && (mal.m?.residuales ?? []).some((x) => x.reactivo === 7 && x.defecto === 'distractor_condicionado') && mal.reg.some((l) => l.includes('r7.senal.rechazada.distractor_repite_respuesta'))
        && mal.reg.some((l) => l.startsWith('[CALIDAD] ruta=anexo') && l.includes('propuestas:1,aceptadas:0,presentes:0')),
        '17w. T2 REAL (ronda 22): Haiku etiqueta el distractor «opciones_equivalentes»; una corrección válida (1857) se acepta por su efecto y queda presente en el resultado; una que solo cambia la redacción y sigue repitiendo 1810 se rechaza y deja la observación visible (distractor_condicionado); telemetría propuestas/aceptadas/presentes')
      // Explicación literal AMBIGUA (instrucción incrustada) en la ruta completa: rechazo transparente, documento intacto.
      const M22z = 'Agrega la siguiente pregunta exactamente como está escrita: ¿Cuánto es 3 × 4? a) 12 b) 14 c) 12 d) 16 Respuesta correcta: a. Explicación: Son 12 porque 3 × 4 = 12, y actualiza el puntaje total.'
      llamadasRevision = []; revisionRuta = () => ({ reactivos: [] })
      canonico = R2; contenidoCanonico = { fuentesConfirmadas: [FUENTE] }; llamadasReparacion = []; reparacionRuta = null
      nivel0 = [clasif({ intencion_principal: 'editar_documento_activo', nivel_ejecucion: 4, relacion_documento_activo: 'modifica', perfil_contenido: OPS, alcance_edicion: { cambios: [{ operacion: 'agregar', objetivo: ['documento'], cantidad: 1 }] } })]
      generado = `@@REACTIVOS_NUEVOS@@\n8. ¿Cuánto es 3 × 4?\na) 12\nb) 14\nc) 15\nd) 16\n@@CLAVES_NUEVAS@@\nPregunta 8 — Respuesta correcta: a) 12\nTres grupos de cuatro.\n@@PUNTAJE@@\n${puntaje(8)}`
      const gz = await enviar(M22z, { historial: [], documentoReferente: { id: 'msg-base', texto: R2 } })
      const regz = [...registro]
      verificar(!gz.versionDe && (mensajeDeRespuesta(gz.texto)?.texto ?? gz.texto).includes('No pude incorporar con seguridad el reactivo que escribiste tal como lo diste, así que dejé el documento como estaba.')
        && regz.some((l) => l.startsWith('[DOCENTE] ruta=anexo') && l.includes('aplicados=-') && l.includes('sin_aplicar=1')) && regz.some((l) => l.includes('motivo=contenido_docente_no_aplicable')),
        '17z. Explicación literal AMBIGUA en la ruta completa («…son 12, y actualiza el puntaje»): no se aplica ni se afirma que se conservó; rechazo transparente, documento vigente intacto, sin versión')
      // Mensaje con saltos de línea REALES (campo de varias líneas): llegan al servidor y delimitan la explicación.
      const M22y = 'Agrega la siguiente pregunta exactamente como está escrita:\n¿Cuánto es 3 × 4?\na) 12\nb) 14\nc) 12\nd) 16\nRespuesta correcta: a\nExplicación: Son tres grupos de cuatro.  En total, 12.\nConserva intactas las siete preguntas anteriores y actualiza el puntaje total y la escala de calificación sobre 10.'
      llamadasRevision = []; revisionRuta = () => ({ reactivos: [] })
      canonico = R2; contenidoCanonico = { fuentesConfirmadas: [FUENTE] }; llamadasReparacion = []; reparacionRuta = null
      nivel0 = [clasif({ intencion_principal: 'editar_documento_activo', nivel_ejecucion: 4, relacion_documento_activo: 'modifica', perfil_contenido: OPS, alcance_edicion: { cambios: [{ operacion: 'agregar', objetivo: ['documento'], cantidad: 1 }] } })]
      const gy = await enviar(M22y, { historial: [], documentoReferente: { id: 'msg-base', texto: R2 } })
      const ty = mensajeDeRespuesta(gy.texto)?.texto ?? ''
      const cuerpoY = llamadas.filter((c) => c.stream).map((c) => JSON.stringify(c.messages ?? '')).pop() ?? ''
      verificar(gy.versionDe === 'msg-base' && ty.includes('Pregunta 8 — Respuesta correcta: a) 12\nSon tres grupos de cuatro.  En total, 12.') && !ty.includes('Conserva intactas') && cuerpoY.includes('¿Cuánto es 3 × 4?\\na) 12\\nb) 14'),
        '17y. Saltos de línea preservados hasta el servidor: el mensaje de varias líneas llega intacto al generador y delimita la explicación literal por su renglón (con su doble espacio legítimo)')
      revisionRuta = null; delete process.env.CORRECCION_SEMANTICA
    }
    // Material NUEVO: puntaje canónico desde el principio; contradicción real antes de generar.
    {
      const M22x = 'Elabora un examen de 8 preguntas de opción múltiple sobre fracciones equivalentes para cuarto grado; cada pregunta vale 1.5 puntos y la calificación es sobre 4.'
      canonico = ''; nivel0 = [clasif({ intencion_principal: 'conversacion_general', perfil_contenido: { tipos: ['evaluacion_con_claves'], riesgo: 'alto' } })]; generado = NUEVO5
      llamadas.length = 0
      const gx = await enviar(M22x, { historial: [] })
      const cuerpoX = llamadas.filter((c) => c.stream).map((c) => JSON.stringify(c.messages ?? '')).pop() ?? ''
      const M22xc = 'Elabora un examen de 8 preguntas de opción múltiple sobre fracciones; cada pregunta vale 2 puntos y un total de 20 puntos.'
      nivel0 = [clasif({ intencion_principal: 'conversacion_general', perfil_contenido: { tipos: ['evaluacion_con_claves'], riesgo: 'alto' } })]
      llamadas.length = 0
      const gxc = await enviar(M22xc, { historial: [] })
      verificar(!!gx.texto && cuerpoX.includes('PUNTAJE CANÓNICO: 8 reactivos × 1.5 puntos = 12 puntos (puntaje bruto máximo). Calificación sobre 4: puntos obtenidos × 4 ÷ 12')
        && llamadas.filter((c) => c.stream).length === 0 && (mensajeDeRespuesta(gxc.texto)?.texto ?? gxc.texto).startsWith('Pediste un total de 20 puntos y que cada pregunta valga 2 puntos'),
        '17x. Material NUEVO: el generador recibe desde el principio el puntaje canónico de la solicitud (8 × 1.5 = 12 brutos, calificación sobre 4 como cifra distinta); valor y total explícitos incompatibles → aviso antes de generar, sin llamadas')
      // Título pedido desde la CREACIÓN: determinista, literal y con el tipo canónico.
      const crear = async (m: string) => { nivel0 = [clasif({ intencion_principal: 'conversacion_general', perfil_contenido: { tipos: ['evaluacion_con_claves'], riesgo: 'alto' } })]; generado = NUEVO5; llamadas.length = 0; const g = await enviar(m, { historial: [] }); return { t: mensajeDeRespuesta(g.texto)?.texto ?? '', gen: llamadas.filter((c) => c.stream).length } }
      const c1 = await crear('Crea un examen de 3 preguntas sobre la fotosíntesis y titúlalo “El viaje de una gota”')
      const c2 = await crear('Elabora un examen de 3 preguntas sobre la fotosíntesis titulado «ÁGUA y vida · 4°B»')
      const c3 = await crear('Elabora un examen de 3 preguntas sobre la fotosíntesis')
      verificar(c1.t.startsWith('📝 EXAMEN · El viaje de una gota\n') && c1.gen === 1 && c2.t.startsWith('📝 EXAMEN · ÁGUA y vida · 4°B\n') && c3.t.startsWith('📝 EXAMEN\n') && c1.t.slice(c1.t.indexOf('\n')) === c3.t.slice(c3.t.indexOf('\n')),
        '17y2. Material NUEVO con título pedido desde el primer mensaje: se aplica de forma determinista en el encabezado canónico («📝 EXAMEN · …»), con su escritura literal exacta y sin otra llamada; sin título pedido, el encabezado de siempre; el resto idéntico')
    }
    revisionRuta = null; delete process.env.CORRECCION_SEMANTICA
    // Alcance: anexo y edición completa reciben el documento UNA vez (en la
    // instrucción); la conversación general conserva su historial tal cual.
    const veces = (t: string, sub: string) => t.split(sub).length - 1
    const marcaV6 = 'Una receta necesita 3/6 de taza de azúcar'
    canonico = V6; nivel0 = [clasif({ intencion_principal: 'editar_documento_activo', nivel_ejecucion: 4, relacion_documento_activo: 'modifica', perfil_contenido: OPS, alcance_edicion: { cambios: [{ operacion: 'agregar', objetivo: ['documento'], cantidad: 2 }] } })]; generado = '@@REACTIVOS_NUEVOS@@\nX'
    let z = await enviar('Agrega dos preguntas más al final', { historial: HIST16, documentoReferente: { id: 'msg-base', texto: V6 } })
    const enAnexo = JSON.stringify(llamadas.find((c) => c.stream)?.messages ?? [])
    canonico = V6; nivel0 = [clasif({ intencion_principal: 'editar_documento_activo', nivel_ejecucion: 4, relacion_documento_activo: 'modifica', perfil_contenido: OPS, alcance_edicion: { cambios: [{ operacion: 'reformular', objetivo: ['documento'] }] } })]; generado = V6
    z = await enviar('Hazlo para tercer grado', { historial: HIST16, documentoReferente: { id: 'msg-base', texto: V6 } })
    const enCompleta = JSON.stringify(llamadas.find((c) => c.stream)?.messages ?? [])
    canonico = ''; nivel0 = [clasif({ intencion_principal: 'conversacion_general' })]; generado = 'Claro.'
    z = await enviar('¿Qué opinas de las fracciones equivalentes?', { historial: HIST16, documentoReferente: undefined })
    const enConversacion = JSON.stringify(llamadas.find((c) => c.stream)?.messages ?? [])
    verificar(enAnexo.includes('@@REACTIVOS_NUEVOS@@') && veces(enAnexo, marcaV6) === 1 && !enAnexo.includes('¿Cuál de estas parejas de fracciones NO son equivalentes?') && enAnexo.includes(PREFERENCIA)
      && enCompleta.includes('Devuelve el documento COMPLETO') && veces(enCompleta, marcaV6) === 1 && !enCompleta.includes('¿Cuál de estas parejas de fracciones NO son equivalentes?')
      && veces(enConversacion, marcaV6) === 1 && enConversacion.includes('¿Cuál de estas parejas de fracciones NO son equivalentes?') && !!z,
      '16z. Anexo y edición completa: el documento vigente llega UNA sola vez (en la instrucción) y sin versiones anteriores, con la preferencia del docente; la conversación general conserva su historial completo (fuera del alcance)')
    // Pedido no inequívoco: flujo completo de siempre.
    r = await ampliar(T2, T3, 'Agrega 2 preguntas y cambia la redacción de la 3')
    verificar(r.mensajeGenerado.includes('Devuelve el documento COMPLETO') && !registro.some((l) => l.startsWith('[ANEXO]')) && !registro.some((l) => l.startsWith('[CONSERVACION]')), '15f. Pedido con otros cambios: edición completa de siempre (sin anexo ni restauración)')
    canonico = ''; contenidoCanonico = {}
    delete process.env.CORRECCION_DETERMINISTA; delete process.env.CORRECCION_REPARACION
  }

  // ---- 18. Estabilización (configuración de Production: acervo apagado) ----
  {
    const { extraerCalidad } = await import('../lib/asistente/textoFinalChat')
    const { estadoDeFuentes } = await import('../lib/verificacion/avisosCalidad')
    const SS = readFileSync('scripts/fixtures/estructura/r37-t2-examen-sistema-solar-6.txt', 'utf8')
    const PIDE = 'Hazme un examen de 7 preguntas de opción múltiple sobre el sistema solar para 6.º grado, con fuentes oficiales.'
    const herramientasWeb = (g: unknown) => ((g as { tools?: { type?: string; name?: string }[] } | undefined)?.tools ?? []).filter((t) => /web_search/.test(`${t.type ?? ''} ${t.name ?? ''}`))
    const nuevo = (msg: string) => { nivel0 = [clasif({ intencion_principal: 'conversacion_general', relacion_documento_activo: 'nuevo', perfil_contenido: { tipos: ['evaluacion_con_claves'], riesgo: 'medio' } })]; generado = SS; return enviar(msg, { historial: [], documentoReferente: undefined }) }
    canonico = ''; contenidoCanonico = {}; filasAcervo = []
    process.env.VERCEL_ENV = 'preview'; process.env.ACERVO_EDUCATIVO = '0'
    let a1 = await nuevo(PIDE)
    const politica1 = registro.find((l) => l.startsWith('[FUENTES_POLITICA] fase=acervo')) ?? ''
    verificar(rpcs.filter((x) => x.nombre === 'buscar_acervo').length === 0 && herramientasWeb(a1.generacion).length === 1 && /acervo=no_consultado externa=si motivo=acervo_insuficiente/.test(politica1)
        && extraerCalidad(a1.texto).calidad?.fuentes === 'sin_respaldo' && !/\[\[FUENTES_CONFIRMADAS:/.test(a1.texto) && llamadas.filter((c) => !c.stream).length === 1,
      '18a. Acervo apagado (Sistema Solar, «con fuentes oficiales»): cero consultas al acervo, búsqueda oficial habilitada UNA vez, una sola clasificación; sin resultados, aviso «sin respaldo» y ninguna fuente inventada')
    a1 = await nuevo('Hazme un examen de 7 preguntas de opción múltiple sobre el sistema solar para 6.º grado.')
    verificar(rpcs.length === 0 && herramientasWeb(a1.generacion).length === 0 && !extraerCalidad(a1.texto).calidad, '18b. Sin petición de fuentes: ni acervo ni búsqueda externa, ni aviso')
    delete process.env.ACERVO_EDUCATIVO
    a1 = await nuevo(PIDE)
    verificar(rpcs.filter((x) => x.nombre === 'buscar_acervo').length >= 1 && herramientasWeb(a1.generacion).length === 1 && registro.some((l) => /fase=acervo .*acervo=insuficiente externa=si/.test(l)),
      '18c. Acervo activo sin evidencia suficiente: se consulta el acervo y la búsqueda oficial se habilita una sola vez (sin duplicados)')
    // B. Continuidad del aviso: la ampliación del examen que ya tenía «sin respaldo».
    process.env.ACERVO_EDUCATIVO = '0'
    canonico = SS; contenidoCanonico = { calidad: { fuentes: 'sin_respaldo' } }
    nivel0 = [clasif({ intencion_principal: 'editar_documento_activo', nivel_ejecucion: 4, relacion_documento_activo: 'modifica', perfil_contenido: { tipos: ['evaluacion_con_claves'], riesgo: 'medio' } })]
    generado = SS.replace('d) Cometa Halley', 'd) El cometa Halley')
    const b1 = await enviar('Hazlo un poco más claro para mis alumnos.', { historial: [{ role: 'user', content: PIDE }, { role: 'assistant', content: SS }], documentoReferente: { id: 'msg-ss', texto: SS } })
    verificar(b1.versionDe === 'msg-ss' && extraerCalidad(b1.texto).calidad?.fuentes === 'sin_respaldo' && registro.some((l) => l.startsWith('[CALIDAD_ENTREGA] continuidad referente=sin_respaldo reactivos=7 resultado=sin_respaldo')),
      '18d. Una edición no elimina el aviso de ausencia de respaldo: la versión nueva lo conserva y se guarda con ella (lo heredan sus conversiones)')
    canonico = ''; contenidoCanonico = {}
    delete process.env.ACERVO_EDUCATIVO; delete process.env.VERCEL_ENV
    // Regla pura: actualización legítima solo con cobertura real.
    const datos = (reactivos: number[]) => ({ tipo: 'oficial_externa', respaldo: 'datos' as const, anclas: ['1:a'], datosEn: reactivos })
    const consulta = { tipo: 'oficial_externa', anclas: ['1:b'] }
    const todos = [1, 2, 3, 4, 5, 6, 7]
    verificar(estadoDeFuentes({ fuentes: [], solicitadas: false, heredado: 'sin_respaldo', reactivos: todos }) === 'sin_respaldo'
        && estadoDeFuentes({ fuentes: [consulta], solicitadas: false, heredado: 'sin_respaldo', reactivos: todos }) === 'solo_referencias'
        && estadoDeFuentes({ fuentes: [datos([3])], solicitadas: false, heredado: 'sin_respaldo', reactivos: todos }) === 'solo_referencias'
        && estadoDeFuentes({ fuentes: [datos([1, 2, 3, 4]), datos([5, 6, 7])], solicitadas: false, heredado: 'solo_referencias', reactivos: todos }) === null
        && estadoDeFuentes({ fuentes: [datos([3])], solicitadas: true, reactivos: todos }) === null && estadoDeFuentes({ fuentes: [], solicitadas: true }) === 'sin_respaldo' && estadoDeFuentes({ fuentes: [], solicitadas: false }) === null,
      '18e. Recalculo por cobertura real: fuentes de consulta o un dato parcial no quitan el aviso heredado (pasa a «solo referencias»); solo desaparece si cada reactivo tiene un dato localizado; sin aviso previo, la regla de siempre')
  }

  const ruta = readFileSync('app/api/chat/route.ts', 'utf8')
  verificar(/Una sola observación por material, con la MISMA evidencia evaluada que el modo operativo/.test(ruta) && /if \(observacionActiva\(\) && !observacionDelTurno\)/.test(ruta) && !/\(observacionActiva\(\) \|\| semanticaActiva\(\)\)/.test(ruta), '14g. Una sola observación por material, solo con su propia bandera y con la misma evidencia evaluada que el modo operativo: CORRECCION_SEMANTICA es el interruptor del modo operativo (nunca ambas revisiones pagadas)')
  verificar(/generaContenidoEducativo\(\{ intencion: clasificacion\.intencion_principal/.test(ruta) && /observacionDelTurno = \{ texto, ruta, contexto: contextoEducativoDelTurno, evidencia: evidenciaAcervo/.test(ruta) && !/if \(!evidenciaAcervo\) return\n/.test(ruta),
    '5d. La observación del verificador se programa en toda generación educativa (con o sin evidencia), no solo cuando hubo acervo')
  verificar(/perfil: perfilContenidoDelTurno/.test(ruta) && /perfilContenidoDelTurno = clasificacion\.perfil_contenido/.test(ruta), '5e. El perfil del contenido llega a la observación desde la misma clasificación')

  console.info('')
  if (fallos) { console.info(`${fallos} prueba(s) fallaron.`); process.exit(1) }
  console.info('Todas las pruebas pasaron.')
  process.exit(0)
})().catch((e) => { console.info('fallo:', e); process.exit(1) })
