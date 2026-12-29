// Contrato documental unificado — sin red y sin IA real: Nivel0 decide la
// OPERACIÓN (consultar, derivar, crear, modificar, entregar), el OBJETO
// (vigente o versión anterior), el FORMATO (atributo, nunca la operación) y
// las RESTRICCIONES; el servidor ejecuta con los ejecutores existentes y el
// cliente ya no intercepta por palabras sueltas. POST real de /api/chat con
// Supabase, Storage y Anthropic simulados.
//   npx tsx scripts/verificar-contrato-documental.ts

export {}

process.env.NEXT_PUBLIC_SUPABASE_URL = 'https://prueba.supabase.co'
process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY = 'anon-prueba'
process.env.SUPABASE_SERVICE_ROLE_KEY = 'servicio-prueba'
process.env.ANTHROPIC_API_KEY = 'prueba-sin-red'
process.env.OPENAI_API_KEY = 'prueba-sin-red'

import { readFileSync } from 'node:fs'
import type { SupabaseClient } from '@supabase/supabase-js'

let fallos = 0
let total = 0
function verificar(ok: boolean, nombre: string) { total++; if (!ok) fallos++; console.info(`${ok ? '✓' : '✗'} ${nombre}`) }
let registro: string[] = []
console.log = (...a: unknown[]) => { registro.push(a.map(String).join(' ')) }
console.error = (...a: unknown[]) => { registro.push(a.map(String).join(' ')) }
console.warn = (...a: unknown[]) => { registro.push(a.map(String).join(' ')) }

const USUARIO = '00000000-0000-4000-8000-00000000000a'
const CONV = '00000000-0000-4000-8000-0000000000c1'
const GRUPO = '00000000-0000-4000-8000-0000000000g1'.replace('g', 'a')
const CICLO = '00000000-0000-4000-8000-0000000000e1'
const PEDIDO = 'Elabórame una planeación de cinco sesiones sobre el cuidado del agua para cuarto grado de primaria.'
const resumen = (inicio: string, fin: string, extra = '') => ['📎 RESUMEN PARA GUARDAR', 'Nombre: Guardianes del agua', 'Grupo: 4.º de primaria', 'Periodo de evaluación: sin periodo configurado',
  `Fecha de inicio: ${inicio}`, `Fecha de fin: ${fin}`, 'Duración: 5 días efectivos', 'Propósito: cuidar el agua', 'Campos formativos: Saberes y Pensamiento Científico', 'Contenidos: El agua', 'PDA: ninguno',
  'Ejes articuladores: Vida Saludable', 'Metodología: Aprendizaje basado en proyectos', 'Producto final: cartel', 'Secuencia didáctica: Día 1: agua; Día 2: Detectives del agua sucia; Día 3: gotera; Día 4: suelos; Día 5: compromiso',
  'Recursos: botellas', 'Evidencias: cartel', `Indicadores de evaluación: uno; dos; tres; cuatro; cinco${extra}`].join('\n')
const BORRADOR = ['📋 PLANEACIÓN DIDÁCTICA', '', 'Proyecto: Guardianes del agua', 'Grado: 4.º de primaria, fase 4', '', 'Sesión 1. El agua que tenemos', 'Sesión 2. Detectives del agua sucia: filtramos agua turbia con arena y grava.', '',
  resumen('pendiente de programación', 'pendiente de programación'), '', 'Ya preparé la planeación. ¿Deseas corregir algo o aprobarla para guardarla?'].join('\n')
// Versión ANTERIOR del borrador (v1 → msg-borrador): texto propio verificable.
const V1 = BORRADOR.replace('filtramos agua turbia con arena y grava.', 'filtramos agua turbia con un paliacate.')
const AJUSTADO = BORRADOR.replace('filtramos agua turbia con arena y grava.', 'filtramos agua turbia con arena, grava y carbón, y comparamos resultados.')

const json = (c: unknown, s = 200) => new Response(JSON.stringify(c), { status: s, headers: { 'content-type': 'application/json' } })
const sse = (e: { type: string }) => `event: ${e.type}\ndata: ${JSON.stringify(e)}\n\n`
type Cuerpo = { stream?: boolean; messages: { role: string; content: unknown }[]; system?: unknown }
let nivel0: string[] = []
let generado = ''
let llamadas: Cuerpo[] = []
let rest: string[] = []
// Archivos subidos a Storage (entregas): ruta → bytes.
const subidos = new Map<string, Buffer>()
const nivelGrupo: string | null = 'primaria'
// Historial CANÓNICO (RLS) de la conversación: grafo v1 → msg-borrador; «otros»
// agrega dos documentos distintos; «falla» simula una página que no se lee.
type Fila = { id: string; rol: string; texto: string; contenido: Record<string, unknown>; creado_en: string }
const fila = (id: string, rol: string, texto: string, contenido: Record<string, unknown>, n: number): Fila => ({ id: `${CONV}:${id}`, rol, texto, contenido, creado_en: `2026-12-29T10:0${n}:00Z` })
const HISTORIAL_BASE: Fila[] = [fila('u0', 'usuario', PEDIDO, {}, 0), fila('v1', 'asistente', V1, {}, 1), fila('u1', 'usuario', 'Cambia el filtro', {}, 2), fila('msg-borrador', 'asistente', BORRADOR, { versionDe: 'v1', documentoRaizId: 'v1' }, 3)]
const OTROS: Fila[] = [fila('d1', 'asistente', '📄 CITATORIO A PADRES\n\nReunión el viernes.', {}, 4), fila('d2', 'asistente', '📝 EXAMEN DE MATEMÁTICAS\n\n1. ¿Cuánto es 2 + 2?', {}, 5)]
let historial: Fila[] | 'falla' = HISTORIAL_BASE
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
      // Primero Nivel0 (su respuesta en cola); después, una generación sin
      // streaming (documento con archivo) devuelve el texto «generado».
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
    if (tabla === 'conversaciones_chat') { const f = { id: CONV, docente_id: USUARIO, grupo_contexto_version: 0, grupo_id: GRUPO, eliminada_en: null, documento_activo: null, planeacion_activa: null, accion_pendiente: null }; return json(objeto ? f : [f]) }
    if (tabla === 'grupos') { const f = { id: GRUPO, nombre_grupo: '3° A', institucion_id: null, docente_id: USUARIO, ciclo_escolar_id: CICLO, creado_en: '2026-08-01T00:00:00Z', grado: '3', grupo: 'A', nivel_educativo: nivelGrupo, ciclos_escolares: { activo: true } }; return json(objeto ? f : [f]) }
    if (tabla === 'mensajes_chat' && metodo === 'GET') {
      const u = new URL(url)
      const filas = historial === 'falla' ? [] : historial
      // Lectura paginada del historial canónico (orden determinista).
      if (u.searchParams.get('order')?.startsWith('creado_en.asc') && u.searchParams.get('conversacion_id')) {
        if (historial === 'falla') return json({ message: 'timeout' }, 500)
        const desde = Number(u.searchParams.get('offset') ?? 0)
        const limite = Number(u.searchParams.get('limit') ?? filas.length)
        return json(filas.slice(desde, desde + limite))
      }
      // Copia canónica por identidad.
      const id = u.searchParams.get('id')?.replace(/^eq\./, '')
      const porId = id ? filas.find((x) => x.id === id) : undefined
      if (porId) return json(objeto ? porId : [porId])
      const f = { id: 'msg-borrador', rol: 'asistente', texto: BORRADOR, contenido: {} }
      return json(objeto ? f : [f])
    }
    // Registro de archivos (archivos_generados): la confirmación devuelve la fila activada.
    if (tabla === 'archivos_generados') { const f = { id: 'archivo', clase: 'conservar', estado: 'activo' }; return json(objeto ? f : [f]) }
    if (tabla === 'perfiles_docentes') { const f = { id: USUARIO, niveles: ['primaria'], nivel: 'primaria', grado: '3', grupo: 'A' }; return json(objeto ? f : [f]) }
    return json(objeto ? null : [])
  }
  return json({}, 404)
}) as typeof fetch


;(async () => {
  const { extraerVersionDe, extraerResultadoDocumental, mensajeDeRespuesta } = await import('../lib/asistente/textoFinalChat')
  const { detectarSolicitudVersion } = await import('../lib/asistente/documentos')
  const { normalizarClasificacion } = await import('../lib/clasificadorNivel0')
  const chat = await import('../app/api/chat/route')
  async function enviar(mensaje: string, referente: string | null = BORRADOR, historial = [{ role: 'user', content: PEDIDO }, { role: 'assistant', content: BORRADOR }]) {
    llamadas = []; registro = []; rest = []; subidos.clear()
    const r = await chat.POST(new Request('http://localhost/api/chat', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({
      historial, accessToken: 'valido', userId: USUARIO, conversacionId: CONV, mensaje, ...(referente ? { documentoReferente: { id: 'msg-borrador', texto: referente } } : {}),
    }) }) as never)
    const crudo = await r.text()
    const generaciones = llamadas.slice(1)
    const archivos = (crudo.match(/\[\[DOCUMENTO_ARCHIVO:([^\]]+)\]\]/g) ?? []).map((m) => JSON.parse(Buffer.from(m.slice(20, -2), 'base64').toString('utf-8')) as { tipo: string; url: string })
    return { crudo, generaciones, archivos, versionDe: extraerVersionDe(crudo).versionDe, resultado: extraerResultadoDocumental(crudo).resultadoDocumental, mensaje: mensajeDeRespuesta(crudo), edicion: JSON.stringify(llamadas).includes('Devuelve el documento COMPLETO') }
  }
  const sinEscrituras = () => !rest.some((l) => /^(POST|PATCH|DELETE) (planeaciones|proyectos_seguimiento|documentos_generados)/.test(l))

  // Contrato: el formato es un atributo; el objeto (versión) y las restricciones van aparte.
  {
    const c = normalizarClasificacion({ intencion_principal: 'conversacion_general', nivel_ejecucion: 3, requiere_ia: true, requiere_contexto_memoria: true, relacion_documento_activo: 'deriva', version_objetivo: 'cualquiera', formato_documento_activo: 'word' } as never)
    const v = normalizarClasificacion({ intencion_principal: 'conversacion_general', nivel_ejecucion: 3, requiere_ia: true, requiere_contexto_memoria: true, relacion_documento_activo: 'consulta', version_objetivo: 'primera' } as never)
    verificar(c.version_objetivo === null && v.version_objetivo === 'primera', '0. Contrato: «version_objetivo» acotado (anterior, primera, otro_documento); un valor desconocido se descarta')
  }

  // A. Actividad basada en la planeación, en Word, SIN modificar el original.
  {
    const pedido = 'Prepárame una hoja de actividades para los alumnos basada en el experimento de la cuarta sesión de Guardianes del agua. Incluye una tabla para registrar sus predicciones y resultados, cuatro preguntas de reflexión y una actividad creativa de cierre. Entrégamela en Word, sin modificar la planeación original.'
    // El detector del cliente lee «original» + «Word» como «convertir»: ya no intercepta (solo consultar o restaurar).
    const d = detectarSolicitudVersion(pedido)
    const servicio = (await import('node:fs')).readFileSync('lib/asistente/AsistenteService.ts', 'utf-8')
    verificar(d?.accion === 'convertir' && !/const solicitudVersion = detectarSolicitudVersion\(limpio\)/.test(servicio) && !/atenderSolicitudVersion\(limpio, solicitudVersion/.test(servicio),
      'A1. Cliente: ninguna solicitud conversacional sobre versiones se intercepta por palabras (ni convertir, ni consultar, ni restaurar): todas viajan al servidor')
    nivel0 = [clasif({ intencion_principal: 'conversacion_general', relacion_documento_activo: 'deriva', solicita_documento: true })]
    generado = '📝 HOJA DE ACTIVIDADES: EL SUELO QUE BEBE\n\nGrado: 4.º\n\n| Suelo | Predicción | Resultado |\n|---|---|---|\n| Arena | | |\n\n1. ¿Qué suelo dejó pasar más agua?'
    const r = await enviar(pedido)
    verificar(r.archivos.some((a) => a.tipo === 'word') && r.generaciones.length === 1 && !r.edicion && !r.versionDe && /origen=documento nivel=primaria grado=4/.test(registro.find((l) => l.startsWith('[CONTEXTO_EDUCATIVO]')) ?? '') && sinEscrituras(),
      'A2. Servidor: «deriva» + formato Word → material NUEVO generado desde el referente (destino 4.º) y entregado en Word; la planeación no se edita ni se versiona')
  }

  // B. Documento independiente en Word.
  {
    nivel0 = [clasif({ intencion_principal: 'conversacion_general', relacion_documento_activo: 'nuevo', solicita_documento: true })]
    generado = '📄 CITATORIO A PADRES DE FAMILIA\n\nEstimados padres: reunión el viernes a las 8:00.'
    const r = await enviar('Hazme un citatorio para padres de familia en Word')
    verificar(r.archivos.some((a) => a.tipo === 'word') && r.generaciones.length === 1 && !r.edicion && !r.versionDe && !registro.some((l) => l.startsWith('[DESTINO] referente')),
      'B. «nuevo» + Word → documento independiente generado y entregado en Word, sin heredar el destino del referente ni tocarlo')
  }

  // C. Convertir el documento existente a PDF sin reescribirlo.
  {
    nivel0 = [clasif({ intencion_principal: 'entregar_documento_activo', nivel_ejecucion: 1, requiere_ia: false, requiere_contexto_memoria: false, relacion_documento_activo: 'entrega', formato_documento_activo: 'pdf' })]
    const r = await enviar('Pásamela a PDF')
    verificar(r.archivos.some((a) => a.tipo === 'pdf') && r.generaciones.length === 0 && !r.versionDe && sinEscrituras(),
      'C. «entrega» + PDF → archivo del contenido canónico, sin el modelo y sin versión')
  }

  // D. Modificar una sección y entregar la nueva versión en Word.
  {
    nivel0 = [clasif({ intencion_principal: 'editar_documento_activo', nivel_ejecucion: 4, relacion_documento_activo: 'modifica', formato_documento_activo: 'word' })]
    generado = AJUSTADO
    const r = await enviar('Agrégale carbón al filtro de la sesión 2 y dámela en Word')
    verificar(registro.some((l) => l.startsWith('[REFERENTE] resolución contextual tipo=borrador relacion=modifica')) && r.versionDe === 'msg-borrador' && r.generaciones.length === 1 && r.archivos.length >= 1,
      'D. «modifica» (+ formato) → ajuste del borrador: una generación, una versión nueva del referente y sus archivos')
  }

  // E/F. Versiones históricas: Nivel0 decide la operación y el objeto; el
  // servidor resuelve la versión sobre el historial canónico (selector compartido).
  {
    nivel0 = [clasif({ intencion_principal: 'conversacion_general', relacion_documento_activo: 'consulta', version_objetivo: 'anterior', mostrar_version: true })]
    const ver = await enviar('Muéstrame la versión anterior')
    verificar(ver.generaciones.length === 0 && ver.crudo.includes('[[CONSULTA_VERSION:v1]]') && /Esta es la versión anterior/.test(ver.mensaje?.texto ?? '') && !ver.versionDe && sinEscrituras(),
      'E1. Mostrar la versión anterior: determinista (sin IA), la versión v1 se resalta; nada se escribe')
    nivel0 = [clasif({ intencion_principal: 'conversacion_general', relacion_documento_activo: 'consulta', version_objetivo: 'anterior' })]
    generado = 'Antes el filtro usaba un paliacate; ahora usa arena y grava.'
    const comparar = await enviar('¿Qué cambió respecto a la versión anterior?')
    const prompt = JSON.stringify(comparar.generaciones[0]?.messages ?? [])
    verificar(comparar.generaciones.length === 1 && prompt.includes('un paliacate') && prompt.includes('Versión vigente, solo de consulta') && !comparar.versionDe && comparar.archivos.length === 0 && !comparar.edicion,
      'E2. Explicar o comparar versiones: la llamada conversacional con AMBAS versiones autorizadas; sin versión, archivo ni edición')
    nivel0 = [clasif({ intencion_principal: 'conversacion_general', relacion_documento_activo: 'restaura', version_objetivo: 'anterior' })]
    const restaurar = await enviar('Regresa a la versión anterior')
    verificar(restaurar.generaciones.length === 0 && !restaurar.crudo.includes('RESTAURA_VERSION') && /no cambié el documento actual/.test(restaurar.mensaje?.texto ?? '') && sinEscrituras(),
      'E3. Restaurar fuera de un turno duradero: fail-closed (sin marcador ni vínculo; el documento vigente no cambia)')
    nivel0 = [clasif({ intencion_principal: 'editar_documento_activo', nivel_ejecucion: 4, relacion_documento_activo: 'modifica', version_objetivo: 'anterior' })]
    generado = V1.replace('un paliacate', 'un paliacate y carbón')
    const modificar = await enviar('Toma la versión anterior y agrégale carbón al filtro')
    verificar(modificar.generaciones.length === 1 && modificar.versionDe === 'v1' && registro.some((l) => l === '[VERSION] operacion=modificar objetivo=anterior destino=version'),
      'E4. Modificar desde la versión anterior: una generación y la nueva versión desciende de v1 (linaje correcto); la vigente no se reescribe')
    nivel0 = [clasif({ intencion_principal: 'entregar_documento_activo', nivel_ejecucion: 1, requiere_ia: false, requiere_contexto_memoria: false, relacion_documento_activo: 'entrega', version_objetivo: 'anterior', formato_documento_activo: 'word' })]
    const convertir = await enviar('Pásame la versión anterior en Word')
    const docx = [...subidos.values()].find((b) => b.subarray(0, 2).toString() === 'PK')
    const xml = docx ? await (await (await import('jszip')).default.loadAsync(docx)).file('word/document.xml')?.async('string') ?? '' : ''
    verificar(xml.includes('un paliacate') && !xml.includes('arena y grava') && convertir.archivos.some((a) => a.tipo === 'word') && convertir.generaciones.length === 0 && !convertir.versionDe && registro.some((l) => l === '[VERSION] operacion=convertir objetivo=anterior destino=version') && sinEscrituras(),
      'E5. Convertir la versión anterior: archivo de su contenido canónico, sin IA ni versión nueva')
    nivel0 = [clasif({ intencion_principal: 'conversacion_general', relacion_documento_activo: 'deriva', version_objetivo: 'primera', solicita_documento: true })]
    generado = '📝 HOJA DE ACTIVIDADES: EL FILTRO\n\n1. ¿Qué pasó con el agua?'
    const derivar = await enviar('Hazme una hoja de actividades con base en la primera versión de la planeación')
    const promptDerivar = JSON.stringify(derivar.generaciones[0]?.messages ?? [])
    verificar(derivar.generaciones.length === 1 && promptDerivar.includes('Documento base indicado por el docente') && promptDerivar.includes('un paliacate') && !derivar.versionDe && !derivar.edicion && sinEscrituras(),
      'E6. Crear a partir de la primera versión: material nuevo con v1 SOLO como fuente; ni la fuente ni la vigente se modifican')
    historial = 'falla'
    nivel0 = [clasif({ intencion_principal: 'conversacion_general', relacion_documento_activo: 'consulta', version_objetivo: 'anterior', mostrar_version: true })]
    const sinHistorial = await enviar('Muéstrame la versión anterior')
    historial = HISTORIAL_BASE
    verificar(sinHistorial.generaciones.length === 0 && /historial completo/.test(sinHistorial.mensaje?.texto ?? '') && !sinHistorial.crudo.includes('CONSULTA_VERSION'),
      'E7. Historial canónico que no se pudo leer completo: no se aproxima el referente (sin IA ni resaltado)')
  }

  // G. Solicitar un archivo existente: entrega del original (sin IA ni versión).
  {
    nivel0 = [clasif({ intencion_principal: 'entregar_documento_activo', nivel_ejecucion: 1, requiere_ia: false, requiere_contexto_memoria: false, relacion_documento_activo: 'entrega' })]
    const r = await enviar('Mándame el archivo de la planeación')
    verificar(r.archivos.length === 1 && r.generaciones.length === 0 && !r.versionDe && registro.some((l) => /\[REFERENTE\] entrega decidida por Nivel0 · formato=word/.test(l)),
      'G. Pedir el archivo → entrega del documento (formato habitual), sin generación ni versión')
  }

  // H. Consultar sin generar archivos.
  {
    nivel0 = [clasif({ intencion_principal: 'conversacion_general', relacion_documento_activo: 'consulta' })]
    generado = 'En la sesión 2 los alumnos filtran agua turbia.'
    const r = await enviar('¿Qué hacen los alumnos en la sesión 2?')
    verificar(r.archivos.length === 0 && !r.versionDe && !r.resultado && !r.edicion, 'H. «consulta» → respuesta conversacional, sin archivos, versión ni registro documental')
  }

  // I. Restricciones negativas sobre modificación o conversión.
  {
    nivel0 = [clasif({ intencion_principal: 'conversacion_general', relacion_documento_activo: 'consulta' })]
    generado = 'Te recomiendo agregar una pregunta sobre el filtro; no cambié la planeación.'
    const r = await enviar('¿Qué le agregarías a la sesión 2? No la cambies todavía ni la conviertas a Word.')
    verificar(r.archivos.length === 0 && !r.versionDe && !r.edicion && detectarSolicitudVersion('¿Qué le agregarías a la sesión 2? No la cambies todavía ni la conviertas a Word.') === null,
      'I. Restricción negativa («no la cambies ni la conviertas»): Nivel0 decide «consulta»; ni edición, ni versión, ni archivo')
  }

  // J. Referente ambiguo o no autorizado.
  {
    historial = [...HISTORIAL_BASE, ...OTROS]
    nivel0 = [clasif({ intencion_principal: 'editar_documento_activo', nivel_ejecucion: 4, relacion_documento_activo: 'modifica', version_objetivo: 'otro_documento' })]
    const ambiguo = await enviar('Corrige el documento de antes y agrégale una pregunta')
    historial = HISTORIAL_BASE
    verificar(ambiguo.generaciones.length === 0 && /quieres modificar/.test(ambiguo.mensaje?.texto ?? '') && !ambiguo.versionDe && sinEscrituras(),
      'J1. Objeto ambiguo (varios documentos anteriores): P2a, sin generar ni escribir')
    nivel0 = [clasif({ intencion_principal: 'editar_documento_activo', nivel_ejecucion: 4, relacion_documento_activo: 'modifica' })]
    const falso = await enviar('Agrégale carbón al filtro', BORRADOR.replace('Guardianes del agua', 'Otro proyecto'))
    verificar(falso.generaciones.length === 0 && !falso.versionDe && /no lo modifiqué|No pude verificar|documento/.test(falso.mensaje?.texto ?? falso.crudo),
      'J2. Referente que no coincide con su copia canónica (no autorizado): no se edita ni se versiona')
  }

  // K. Historial canónico paginado (sin límite fijo): páginas acotadas y orden determinista.
  {
    const { cargarHistorialCanonico } = await import('../lib/asistente/versiones')
    const filas = [...HISTORIAL_BASE, ...OTROS, { ...fila('ajeno', 'asistente', 'otra conversación', {}, 6), id: 'otra:ajeno' }]
    const paginas: [number, number][] = []
    const sb = { from: () => ({ select: () => ({ eq: () => ({ order: () => ({ order: () => ({ range: async (a: number, b: number) => { paginas.push([a, b]); return { data: filas.slice(a, b + 1), error: null } } }) }) }) }) }) }
    const completo = await cargarHistorialCanonico(sb, CONV, { pagina: 2 })
    const tope = await cargarHistorialCanonico(sb, CONV, { pagina: 2, maxPaginas: 2 })
    const falla = await cargarHistorialCanonico({ from: () => ({ select: () => ({ eq: () => ({ order: () => ({ order: () => ({ range: async () => ({ data: null, error: { message: 'x' } }) }) }) }) }) }) }, CONV)
    verificar(completo.completo && completo.mensajes.length === 6 && !completo.mensajes.some((m) => m.id === 'ajeno') && completo.mensajes[1].id === 'v1' && paginas.length >= 4 && !tope.completo && !falla.completo,
      'K. Historial canónico: todas las páginas hasta el final (sin tope fijo de 500), filas de otra conversación descartadas; tope de páginas o falla de lectura → incompleto')
  }

  console.info(`\n${total - fallos}/${total} verificaciones correctas`)
  process.exit(fallos ? 1 : 0)
})()
