// Hito 4d-2 — corrección del respaldo del clasificador de Nivel 0 y del
// motor académico único. Sin red ni IA: cliente simulado del clasificador.
// Límite de salida suficiente, fallo técnico distinto de una conversación
// general válida (respuesta cortada, JSON inválido, forma inválida, error
// de llamada), diagnóstico sin contenido, respaldo sin documentos ni
// escrituras, las tres intenciones académicas y el historial del cliente
// (los tipos académicos solo vienen del motor; los documentos ordinarios
// se conservan).
//   npx tsx scripts/verificar-fallback-nivel0-4d2.ts

import { readFileSync } from 'node:fs'
import type Anthropic from '@anthropic-ai/sdk'

let fallos = 0
let total = 0
function verificar(ok: boolean, nombre: string) {
  total++
  if (!ok) fallos++
  console.log(`${ok ? '✓' : '✗'} ${nombre}`)
}

;(async () => {
  process.env.ANTHROPIC_API_KEY ??= 'prueba-sin-red'
  const { clasificarNivel0, respuestaAnteFalloTecnico, MAX_TOKENS_NIVEL0, RESPUESTA_FALLO_CLASIFICACION, INTENTOS_NIVEL0 } = await import('../lib/clasificadorNivel0')
  const { esIntencionAcademica } = await import('../lib/asistente/documentoAcademicoChat')
  const { documentoParaHistorial, esDocumentoFormal } = await import('../lib/asistente/documentos')
  const { extraerArchivos } = await import('../lib/asistente/textoFinalChat')

  const sesion = { grupo_activo_id: 'g', ciclo_escolar_id: 'c', alumnos_del_grupo_activo: [{ alumno_id: 'b3db5db7-824b-4a55-aef9-8bf088c5a90f', nombre_completo: 'Alumna Dos' }], fecha_actual: '2026-12-01' } as never
  const llamadas: Anthropic.MessageCreateParamsNonStreaming[] = []
  const cliente = (texto: string | null, stop: string = 'end_turn', error?: Error) => ({ messages: { create: async (p: Anthropic.MessageCreateParamsNonStreaming) => {
    llamadas.push(p)
    if (error) throw error
    return { content: texto === null ? [] : [{ type: 'text', text: texto }], stop_reason: stop, usage: { input_tokens: 3200, output_tokens: texto ? Math.ceil(texto.length / 2.6) : 0 } } as unknown as Anthropic.Message
  } } })
  // Respuesta completa con los 36 campos del formato actual.
  const plantilla = readFileSync('lib/clasificadorNivel0.ts', 'utf-8')
  const formato = plantilla.slice(plantilla.indexOf('Formato exacto de salida:'), plantilla.indexOf('CONTEXTO DE SESIÓN'))
  // Los campos de una solicitud COMPUESTA (regla 32) solo aparecen en ella (salida compacta): su peor caso se mide aparte (1b).
  const COMPUESTOS = ['formatos_documento', 'descripcion_principal', 'solicitudes_excedentes', 'mas_excedentes', 'solicitudes_adicionales']
  const campos = [...formato.matchAll(/^\s*"([a-z_]+)":/gm)].map((m) => m[1]).filter((c) => !['alumno_id', 'alumno_nombre_detectado', 'alumno_ambiguo', 'opciones_alumno_ambiguo', ...COMPUESTOS].includes(c))
  const completa = (o: Record<string, unknown> = {}) => JSON.stringify({ ...Object.fromEntries(campos.map((c) => [c, null])), nivel_ejecucion: 4, requiere_ia: true, requiere_contexto_memoria: true, datos_faltantes: [], nivel_confianza: 0.95, requiere_confirmacion: false, requiere_consulta_oficial: false, con_informacion_disponible: false, entidades_resueltas: { alumno_id: 'b3db5db7-824b-4a55-aef9-8bf088c5a90f', alumno_nombre_detectado: 'Alumna Dos', alumno_ambiguo: false, opciones_alumno_ambiguo: [] }, intencion_principal: 'ficha_descriptiva', ...o }, null, 2)
  const errores: string[] = []
  const errorOriginal = console.error
  console.error = (...a: unknown[]) => { errores.push(a.map(String).join(' ')) }

  // 1b. Peor caso compuesto: respuesta completa + 4 solicitudes adicionales con descripción máxima.
  {
    const { MAX_SOLICITUDES_ADICIONALES, MAX_DESCRIPCION_SOLICITUD, MAX_SOLICITUDES_EXCEDENTES, MAX_ETIQUETA_EXCEDENTE } = await import('../lib/clasificadorNivel0')
    const adicional = { intencion: 'consultar_asistencia_grupo', depende_de_principal: false, descripcion: 'x'.repeat(MAX_DESCRIPCION_SOLICITUD), nivel_detalle_asistencia_grupo: 'cantidad', categoria_asistencia_grupo: 'faltas', entidades_resueltas: { alumno_id: null, alumno_nombre_detectado: null, alumno_ambiguo: false, opciones_alumno_ambiguo: [] } }
    const compuesta = JSON.stringify({ ...JSON.parse(completa()), formatos_documento: ['word', 'pdf'], descripcion_principal: 'x'.repeat(MAX_DESCRIPCION_SOLICITUD), solicitudes_adicionales: Array(MAX_SOLICITUDES_ADICIONALES).fill(adicional), solicitudes_excedentes: Array(MAX_SOLICITUDES_EXCEDENTES).fill('x'.repeat(MAX_ETIQUETA_EXCEDENTE)) })
    verificar(Math.ceil(compuesta.length / 2.6) < 1500 * 0.8, `1b. Peor caso compuesto (${MAX_SOLICITUDES_ADICIONALES} adicionales y ${MAX_SOLICITUDES_EXCEDENTES} excedentes, ≈${Math.ceil(compuesta.length / 2.6)} tokens) cabe con margen en el límite de 1500`)
  }

  // 1. Límite suficiente y clasificación válida.
  const ok = await clasificarNivel0('Hazme la ficha descriptiva de Alumna Dos', sesion, [], cliente(completa()))
  verificar(llamadas[0].max_tokens === 1500 && MAX_TOKENS_NIVEL0 === 1500 && Math.ceil(completa().length / 2.6) < 1500 / 2 && ok.intencion_principal === 'ficha_descriptiva' && !ok.fallo_tecnico, `1. Respuesta completa (${campos.length + 4} campos, ≈${Math.ceil(completa().length / 2.6)} tokens) cabe con holgura en el nuevo límite de 1500`)

  // 2. Fallos técnicos tipificados, con diagnóstico sin contenido.
  const truncada = await clasificarNivel0('Hazme la ficha descriptiva de Alumna Dos', sesion, [], cliente(completa().slice(0, 900), 'max_tokens'))
  const invalida = await clasificarNivel0('hola', sesion, [], cliente('Claro, aquí está: {intencion'))
  const forma = await clasificarNivel0('hola', sesion, [], cliente('{"intencion_principal": "ficha_descriptiva"}'))
  const sinTexto = await clasificarNivel0('hola', sesion, [], cliente(null))
  const llamada = await clasificarNivel0('hola', sesion, [], cliente('', 'end_turn', new Error('timeout')))
  verificar(truncada.fallo_tecnico?.motivo === 'json_invalido' && truncada.fallo_tecnico.stop_reason === 'max_tokens' && truncada.fallo_tecnico.longitud === 900 && truncada.intencion_principal === 'conversacion_general', '2a. JSON cortado: fallo técnico con stop_reason, longitud y tokens (no una conversación válida)')
  verificar(invalida.fallo_tecnico?.motivo === 'json_invalido' && forma.fallo_tecnico?.motivo === 'forma_invalida' && sinTexto.fallo_tecnico?.motivo === 'sin_texto' && llamada.fallo_tecnico?.motivo === 'error_llamada', '2b. JSON inválido, forma incompleta, respuesta vacía y error de llamada: todos tipificados como fallo técnico')
  const diagnostico = errores.filter((e) => e.includes('[NIVEL0] fallo técnico'))
  verificar(diagnostico.length === 8 && diagnostico.some((e) => /stop_reason=max_tokens longitud=900 tokens_entrada=3200 tokens_salida=\d+/.test(e)) && !diagnostico.some((e) => e.includes('Alumna') || e.includes('b3db5db7') || e.includes('{')), '2c. Diagnóstico registrado sin datos personales ni contenido de la respuesta (JSON cortado y JSON inválido: un registro por intento; el error de llamada transitorio se reintenta una vez)')

  // 3. Conversación general válida ≠ fallo; el modelo no puede marcar un fallo.
  const general = await clasificarNivel0('¿Qué opinas de la lectura en voz alta?', sesion, [], cliente(completa({ intencion_principal: 'conversacion_general', nivel_ejecucion: 3, requiere_ia: true, requiere_contexto_memoria: false, entidades_resueltas: { alumno_id: null, alumno_nombre_detectado: null, alumno_ambiguo: false, opciones_alumno_ambiguo: [] } })))
  const disfrazada = await clasificarNivel0('hola', sesion, [], cliente(completa({ intencion_principal: 'conversacion_general', fallo_tecnico: { motivo: 'json_invalido' } })))
  verificar(general.intencion_principal === 'conversacion_general' && !general.fallo_tecnico && respuestaAnteFalloTecnico(general) === null && !disfrazada.fallo_tecnico, '3. Conversación general válida no es un fallo (sigue su flujo normal); el modelo no puede asignar fallo_tecnico')

  // 4. Comportamiento del respaldo: respuesta breve, sin documento, sin escrituras.
  const resp = respuestaAnteFalloTecnico(truncada)!
  verificar(resp === RESPUESTA_FALLO_CLASIFICACION && !esDocumentoFormal(resp) && documentoParaHistorial(resp) === null && !extraerArchivos(resp).archivos && !esIntencionAcademica(truncada.intencion_principal), '4a. Fallo técnico: respuesta breve de recuperación, sin documento, sin tarjeta, nada para el historial y sin rama académica')
  const ruta = readFileSync('app/api/chat/route.ts', 'utf-8') + readFileSync('lib/asistente/sistemaChat.ts', 'utf-8')
  const iGuarda = ruta.indexOf('const recuperacionClasificador = respuestaAnteFalloTecnico(clasificacion)')
  const despues = (marca: string) => ruta.indexOf(marca, iGuarda)
  verificar(iGuarda > ruta.indexOf("marcarTelemetria('intent:classification_finished')") && [despues('if ((esIntencionAcademica(clasificacion.intencion_principal)'), despues('await resolverHerramientaDeModulo(clasificacion'), despues(".messages.create({ ...parametrosClaude, stream: true }")].every((x) => x > iGuarda) && ruta.slice(iGuarda, iGuarda + 300).includes('return respuestaTexto(recuperacionClasificador)'), '4b. La guarda responde antes de la rama académica, de las herramientas operativas y de cualquier llamada al modelo grande')

  // 5. Tres intenciones académicas con el nuevo límite.
  const intenciones = ['ficha_descriptiva', 'reporte_evaluacion_alumno', 'reporte_evaluacion_grupo']
  const res = await Promise.all(intenciones.map((i) => clasificarNivel0('x', sesion, [], cliente(completa({ intencion_principal: i, periodo_documento_academico: 'primer trimestre' })))))
  verificar(res.every((r, k) => r.intencion_principal === intenciones[k] && esIntencionAcademica(r.intencion_principal) && r.periodo_documento_academico === 'primer trimestre' && !r.fallo_tecnico), '5. Las tres intenciones académicas se clasifican y enrutan al motor académico')

  // 6. Historial: tipos académicos solo del motor; documentos ordinarios intactos.
  const fichaRespaldo = '📋 FICHA DESCRIPTIVA DEL ALUMNO\n\nNo hay registros de asistencia.'
  const reporteRespaldo = '📊 Reporte de evaluación del grupo 3° A\n\nTexto.'
  const ordinarios = ['📋 FICHA DE TRABAJO: FRACCIONES\n\nResuelve.', '📝 EXAMEN DE MATEMÁTICAS\n\n1.', '📄 CITATORIO A PADRES DE FAMILIA\n\nTexto.', '📖 CUENTO: EL COLIBRÍ\n\nHabía una vez.']
  verificar(documentoParaHistorial(fichaRespaldo, { resultadoDocumental: 'documento' }) === null && documentoParaHistorial(reporteRespaldo, { resultadoDocumental: 'documento' }) === null && ordinarios.every((t) => documentoParaHistorial(t, { resultadoDocumental: 'documento' })?.origen === 'texto'), '6a. Una ficha descriptiva o un reporte de evaluación redactado fuera del motor nunca se guarda; fichas de trabajo, exámenes, citatorios y cuentos se siguen guardando')
  verificar(ruta.includes('FICHAS DESCRIPTIVAS DE ALUMNOS Y REPORTES DE EVALUACIÓN') && ruta.includes('Esto NO aplica a fichas de trabajo'), '6b. MODO DOCUMENTO: regla del motor académico único, sin afectar fichas de trabajo ni documentos ordinarios')

  // 7. Etapa 4B — reintento único solo ante json_invalido (sin salida estructurada:
  // el contrato excede el límite de 16 parámetros con tipos unión de la API).
  const secuencia = (textos: (string | null)[], errorEn?: number) => {
    const p: Anthropic.MessageCreateParamsNonStreaming[] = []
    let i = 0
    return { p, messages: { create: async (x: Anthropic.MessageCreateParamsNonStreaming) => {
      p.push(x); const k = i++
      if (errorEn === k) throw new Error('timeout')
      const texto = textos[Math.min(k, textos.length - 1)]
      return { content: texto === null ? [] : [{ type: 'text', text: texto }], stop_reason: 'end_turn', usage: { input_tokens: 12000, output_tokens: 170 } } as unknown as Anthropic.Message
    } } }
  }
  const usos: string[] = []
  const logOriginal = console.log
  console.log = (...a: unknown[]) => { const l = a.map(String).join(' '); if (l.includes('[NIVEL0_USO]')) usos.push(l); else logOriginal(...a) }
  errores.length = 0
  const fichaAlumno = completa()
  const casos = {
    valida: secuencia([fichaAlumno]),
    prosa: secuencia(['Claro, con gusto te ayudo a reformular el reporte grupal.']),
    alrededor: secuencia([`Aquí está la clasificación:\n${fichaAlumno}\nEspero que sirva.`]),
    incompleto: secuencia([fichaAlumno.slice(0, 490)]),
    semantica: secuencia(['{"intencion_principal": "ficha_descriptiva"}', fichaAlumno]),
    recupera: secuencia(['Claro: {intencion', fichaAlumno]),
    sinTexto: secuencia([null, fichaAlumno]),
    errorLlamada: secuencia([fichaAlumno], 0),
    trasError: secuencia(['{"x":', null]),
  }
  const r = Object.fromEntries(await Promise.all(Object.entries(casos).map(async ([k, c]) => [k, await clasificarNivel0('Reformula el reporte grupal de 3° A.', sesion, [], c)] as const)))
  const n = (k: keyof typeof casos) => casos[k].p.length
  verificar(INTENTOS_NIVEL0 === 2 && n('valida') === 1 && r.valida.intencion_principal === 'ficha_descriptiva' && !r.valida.fallo_tecnico, '7a. Respuesta válida: una sola llamada, sin reintento')
  verificar(n('prosa') === 2 && n('alrededor') === 2 && n('incompleto') === 2 && [r.prosa, r.alrededor, r.incompleto].every((x) => x.fallo_tecnico?.motivo === 'json_invalido' && respuestaAnteFalloTecnico(x) === RESPUESTA_FALLO_CLASIFICACION), '7b. Prosa, JSON con texto alrededor y JSON incompleto: exactamente un segundo intento; si vuelve a fallar, mensaje seguro actual')
  verificar(n('recupera') === 2 && r.recupera.intencion_principal === 'ficha_descriptiva' && !r.recupera.fallo_tecnico && casos.recupera.p[0] === casos.recupera.p[1], '7c. JSON inválido y luego válido: se recupera en el segundo intento con los mismos parámetros (mismo mensaje y contexto)')
  verificar(n('semantica') === 1 && r.semantica.fallo_tecnico?.motivo === 'forma_invalida' && n('sinTexto') === 1 && r.sinTexto.fallo_tecnico?.motivo === 'sin_texto' && n('errorLlamada') === 2 && r.errorLlamada.intencion_principal === 'ficha_descriptiva' && !r.errorLlamada.fallo_tecnico, '7d. Estructura válida pero semánticamente inválida, respuesta vacía sin reintento; un error de llamada transitorio (timeout) se reintenta una vez y se recupera')
  {
    let llamadasPermanente = 0
    const permanente = { messages: { create: async () => { llamadasPermanente++; throw Object.assign(new Error('400 invalid request'), { status: 400, error: { type: 'error', error: { type: 'invalid_request_error', message: 'invalid request' } } }) } } }
    const rp = await clasificarNivel0('Reformula el reporte grupal de 3° A.', sesion, [], permanente)
    verificar(llamadasPermanente === 1 && rp.fallo_tecnico?.motivo === 'error_llamada', '7e. Error de llamada permanente (solicitud inválida): sin reintento')
  }
  verificar(n('trasError') === 2 && r.trasError.fallo_tecnico?.motivo === 'sin_texto', '7e. Como máximo dos llamadas: un reintento por json_invalido que falla por otra causa no se vuelve a reintentar')
  const segundos = r.prosa
  verificar(!esIntencionAcademica(segundos.intencion_principal) && segundos.intencion_principal === 'conversacion_general' && documentoParaHistorial(respuestaAnteFalloTecnico(segundos)!) === null && !extraerArchivos(respuestaAnteFalloTecnico(segundos)!).archivos && ruta.slice(iGuarda, iGuarda + 300).includes('return respuestaTexto(recuperacionClasificador)'), '7f. Tras dos fallos: sin motor académico ni herramientas (la guarda responde antes), sin archivos ni historial; un solo mensaje de respuesta')
  const fallosLog = errores.filter((e) => e.includes('[NIVEL0] fallo técnico'))
  verificar(usos.some((l) => /intento=1 modelo=claude-sonnet-4-6 .*entrada=12000 salida=170 .*stop=end_turn/.test(l)) && usos.some((l) => l.includes('intento=2')) && fallosLog.some((e) => /intento=2 motivo=json_invalido stop_reason=end_turn longitud=\d+ tokens_entrada=12000 tokens_salida=170/.test(e)) && ![...usos, ...fallosLog].some((e) => e.includes('Claro') || e.includes('Alumna') || e.includes('reporte') || e.includes('{')), '7g. Observabilidad por intento (intento, motivo, stop_reason, tokens, longitud) sin contenido del clasificador')
  console.log = logOriginal

  console.error = errorOriginal
  // 8. Salida compacta (VOZ-L1): el modelo omite lo que no aplica y el código
  // reconstruye el mismo contrato completo; una salida completa con null da
  // exactamente el mismo resultado que su versión compacta.
  const ordenar = (v: unknown): unknown => Array.isArray(v) ? v.map(ordenar) : v && typeof v === 'object' ? Object.fromEntries(Object.entries(v as Record<string, unknown>).sort(([x], [y]) => x.localeCompare(y)).map(([k, x]) => [k, ordenar(x)])) : v
  const igual = (x: unknown, y: unknown) => JSON.stringify(ordenar(x)) === JSON.stringify(ordenar(y))
  const minima = '{"intencion_principal": "conversacion_general", "nivel_ejecucion": 3, "requiere_ia": true, "requiere_contexto_memoria": true}'
  const compacta = await clasificarNivel0('¿Qué grupo tengo actualmente?', sesion, [], cliente(minima))
  const conNulos = await clasificarNivel0('¿Qué grupo tengo actualmente?', sesion, [], cliente(JSON.stringify({ ...Object.fromEntries(campos.map((c) => [c, null])), intencion_principal: 'conversacion_general', nivel_ejecucion: 3, requiere_ia: true, requiere_contexto_memoria: true, entidades_resueltas: { alumno_id: null, alumno_nombre_detectado: null, alumno_ambiguo: false, opciones_alumno_ambiguo: [] }, datos_faltantes: [], nivel_confianza: 0, requiere_confirmacion: false, requiere_consulta_oficial: false, con_informacion_disponible: false })))
  verificar(!compacta.fallo_tecnico && compacta.intencion_principal === 'conversacion_general' && campos.every((c) => c in compacta) && compacta.entidades_resueltas.alumno_ambiguo === false && Array.isArray(compacta.entidades_resueltas.opciones_alumno_ambiguo) && Array.isArray(compacta.datos_faltantes) && compacta.requiere_confirmacion === false && compacta.instruccion_ajuste === null,
    `8a. Salida mínima (${minima.length} caracteres) → contrato completo: ${campos.length} campos presentes, booleanos en false, listas vacías, null en lo demás`)
  verificar(igual(compacta, conNulos), '8b. La versión compacta y la versión con todos los null producen exactamente el mismo objeto interno')
  const fichaCompacta = await clasificarNivel0('Hazme la ficha descriptiva de Alumna Dos', sesion, [], cliente('{"intencion_principal": "ficha_descriptiva", "nivel_ejecucion": 4, "requiere_ia": true, "requiere_contexto_memoria": true, "entidades_resueltas": {"alumno_id": "b3db5db7-824b-4a55-aef9-8bf088c5a90f", "alumno_nombre_detectado": "Alumna Dos"}, "periodo_documento_academico": "primer trimestre"}'))
  const fichaCompleta = await clasificarNivel0('Hazme la ficha descriptiva de Alumna Dos', sesion, [], cliente(JSON.stringify({ ...Object.fromEntries(campos.map((c) => [c, null])), intencion_principal: 'ficha_descriptiva', nivel_ejecucion: 4, requiere_ia: true, requiere_contexto_memoria: true, entidades_resueltas: { alumno_id: 'b3db5db7-824b-4a55-aef9-8bf088c5a90f', alumno_nombre_detectado: 'Alumna Dos', alumno_ambiguo: false, opciones_alumno_ambiguo: [] }, datos_faltantes: [], nivel_confianza: 0, requiere_confirmacion: false, requiere_consulta_oficial: false, con_informacion_disponible: false, periodo_documento_academico: 'primer trimestre' })))
  verificar(igual(fichaCompacta, fichaCompleta) && fichaCompacta.entidades_resueltas.alumno_id === 'b3db5db7-824b-4a55-aef9-8bf088c5a90f' && fichaCompacta.periodo_documento_academico === 'primer trimestre' && fichaCompacta.entidades_resueltas.alumno_ambiguo === false,
    '8c. Con entidades y periodo: compacta = completa (alumno, periodo y defaults de entidades intactos)')
  const nulosEnListas = await clasificarNivel0('hola', sesion, [], cliente('{"intencion_principal": "conversacion_general", "nivel_ejecucion": 3, "requiere_ia": true, "requiere_contexto_memoria": false, "datos_faltantes": null, "entidades_resueltas": {"opciones_alumno_ambiguo": null}}'))
  const sinNivel = await clasificarNivel0('hola', sesion, [], cliente('{"intencion_principal": "conversacion_general"}'))
  const entidadesMal = await clasificarNivel0('hola', sesion, [], cliente('{"intencion_principal": "conversacion_general", "nivel_ejecucion": 3, "entidades_resueltas": "Alumna"}'))
  verificar(Array.isArray(nulosEnListas.datos_faltantes) && Array.isArray(nulosEnListas.entidades_resueltas.opciones_alumno_ambiguo) && sinNivel.fallo_tecnico?.motivo === 'forma_invalida' && entidadesMal.fallo_tecnico?.motivo === 'forma_invalida',
    '8d. null en listas → []; sin intencion o nivel_ejecucion, o entidades que no son objeto → fallo técnico (fail-closed, igual que antes)')
  const prompt8 = readFileSync('lib/clasificadorNivel0.ts', 'utf-8')
  verificar(prompt8.includes('SALIDA COMPACTA (obligatorio): incluye SIEMPRE "intencion_principal", "nivel_ejecucion", "requiere_ia" y "requiere_contexto_memoria"') && prompt8.includes('OMITE (no escribas) cualquier campo cuyo valor sería null, false, []') && campos.length === [...formato.matchAll(/^\s*"([a-z_]+)":/gm)].length - 4 - COMPUESTOS.length,
    `8e. El prompt pide la salida compacta y conserva el formato completo de ${campos.length} campos (mismas reglas, mismo contrato)`)
  const completaTipica = JSON.stringify({ ...Object.fromEntries(campos.map((c) => [c, null])), intencion_principal: 'conversacion_general', nivel_ejecucion: 3, requiere_ia: true, requiere_contexto_memoria: true, entidades_resueltas: { alumno_id: null, alumno_nombre_detectado: null, alumno_ambiguo: false, opciones_alumno_ambiguo: [] }, datos_faltantes: [], nivel_confianza: 0.95, requiere_confirmacion: false, requiere_consulta_oficial: false, con_informacion_disponible: false }, null, 2)
  console.log(`   (estimación) salida completa con formato: ${completaTipica.length} caracteres; salida mínima: ${minima.length} caracteres (${Math.round(100 - minima.length * 100 / completaTipica.length)} % menos)`)

  // 9. Prompt caching (VOZ-L3): bloque fijo cacheable primero, contexto del
  // turno después y el mensaje en messages; sin datos de la sesión en el fijo.
  llamadas.length = 0
  await clasificarNivel0('Hazme la ficha descriptiva de Alumna Dos', Object.assign({}, sesion, { grupo_activo_id: 'grupo-privado-123', ciclo_escolar_id: 'ciclo-privado-456' }) as typeof sesion, [{ role: 'user', content: 'mensaje-previo-privado' }, { role: 'assistant', content: 'respuesta-previa-privada' }], cliente(minima))
  const sistema = llamadas[0]?.system as { type: string; text: string; cache_control?: { type: string } }[] | undefined
  const fijo = sistema?.[0]?.text ?? ''
  const variable = sistema?.[1]?.text ?? ''
  verificar(llamadas.length === 1 && llamadas[0].model === 'claude-sonnet-4-6' && Array.isArray(sistema) && sistema.length === 2 && sistema[0].cache_control?.type === 'ephemeral' && !sistema[1].cache_control,
    '9a. Una sola llamada, mismo modelo; system = [bloque fijo con cache_control ephemeral, bloque variable sin caché]')
  verificar(fijo.startsWith('Eres el Clasificador de Nivel 0') && fijo.includes('SALIDA COMPACTA (obligatorio)') && fijo.includes('\nREGLAS:') && !fijo.includes('CONTEXTO DE SESIÓN') && !fijo.includes('ÚLTIMOS TURNOS DE LA CONVERSACIÓN ('),
    '9b. El bloque fijo trae formato, salida compacta y todas las reglas; no trae el contexto de la sesión')
  verificar(!['grupo-privado-123', 'ciclo-privado-456', 'Alumna Dos', 'b3db5db7', 'mensaje-previo-privado', 'respuesta-previa-privada'].some((d) => fijo.includes(d))
    && ['grupo-privado-123', 'ciclo-privado-456', 'Alumna Dos', 'mensaje-previo-privado', 'respuesta-previa-privada'].every((d) => variable.includes(d))
    && JSON.stringify(llamadas[0].messages) === JSON.stringify([{ role: 'user', content: 'Hazme la ficha descriptiva de Alumna Dos' }]),
    '9c. Ningún dato del docente (grupo, ciclo, alumnos, historial ni mensaje) entra al bloque compartido; todos van en el bloque variable o en messages')
  llamadas.length = 0
  await clasificarNivel0('hola', Object.assign({}, sesion, { grupo_activo_id: 'otro-grupo' }) as typeof sesion, [], cliente(minima))
  const fijoOtro = (llamadas[0]?.system as { text: string }[])[0].text
  verificar(fijoOtro === fijo, '9d. El bloque fijo es idéntico entre docentes y turnos distintos (prefijo reutilizable de la caché)')

  console.log(`\n${total - fallos}/${total} verificaciones correctas`)
  if (fallos) process.exit(1)
})()
