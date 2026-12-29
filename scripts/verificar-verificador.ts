// scripts/verificar-verificador.ts
//
// Controles deterministas del verificador selectivo (sin red ni IA): datos
// nuevos (cifras, fechas y nombres) solo con respaldo de la evidencia, claves
// de respuesta (cálculo exacto o evidencia), evasivas, datos protegidos,
// contenido prohibido, ambigüedad, evidencia bajo demanda, selección
// anticipada del modelo, y tolerancia a fallas (error de API, timeout,
// truncamiento, JSON inválido) con clientes simulados. También comprueba que
// el verificador NO está conectado al pipeline operativo.
// Uso: npx tsx scripts/verificar-verificador.ts

import { readFileSync } from 'node:fs'
import { APIConnectionTimeoutError, InternalServerError } from '@anthropic-ai/sdk'
import type { EvidenciaAcervo, PiezaEvidencia } from '../lib/acervo/evidencia'
import type { FragmentoAcervo } from '../lib/acervo/recuperar'
import { claveCalculada, controlar, esEvasiva, lineaVerificacion, nombresPropios, renglonesProtegidos, verificarContenido, type Correccion, type RegistroControl } from '../lib/verificacion/verificador'
import { auditarReactivos, evaluar, evaluarReactivo, observarClaves, reactivosDe } from '../lib/verificacion/reactivos'
import { compararContexto } from '../lib/acervo/evidencia'
import type { PerfilContenido } from '../lib/clasificadorNivel0'
import { CONFIG_SELECCION, esMaterial, seleccionarModelo, verificarMaterial } from '../lib/verificacion/seleccion'
import { motivoOmision, observacionActiva, observarVerificacion, type SolicitudObservacion } from '../lib/verificacion/observacion'

let fallos = 0
function verificar(ok: boolean, nombre: string) { console.log(`${ok ? '✓' : '✗'} ${nombre}`); if (!ok) fallos++ }

const TEXTO = ['📝 EXAMEN', 'Escuela: Primaria Emiliano Zapata', 'Grupo: 5° B', 'Fase: 5', 'Contenido: Movimientos sociales en el México de los siglos XIX y XX', '',
  '1. ¿Quién proclamó el Plan de Iguala?', 'a) Miguel Hidalgo', 'b) Agustín de Iturbide', 'Respuesta correcta: a)', '',
  '2. ¿En qué año se consumó la Independencia de México?', 'Respuesta esperada: Agustín de Iturbide', '',
  'Plutón es el planeta más grande del sistema solar.', 'La Revolución Mexicana inició en 1920.', 'Cada transacción crea un bloque nuevo.', 'El humo es solo gas.',
  'La capital de Nayarit es Mazatlán.', 'Dato para el docente: la Independencia se consumó en 1821.'].join('\n')
const FRACCION = ['📝 EJERCICIOS', 'Grupo: 2° A', '', '1. ¿Cuánto es 3/4 + 1/4?', 'a) 4/8', 'b) 1', 'c) 3/16', 'Respuesta correcta: a)'].join('\n')
const ctx = (evidencia = '', texto = TEXTO) => ({ protegidos: renglonesProtegidos(texto), evidencia })
const c = (original: string, reemplazo: string, extra: Partial<Correccion> = {}): Correccion => ({ original, reemplazo, tipo: 'incorrecta', motivo: 'prueba', ...extra })
const pieza = (clave: string, texto: string, id = 1): PiezaEvidencia => ({ clave, extracto: texto, fragmento: { fragmento_id: id, identidad: `edu:prueba@${id}`, titulo: 'Libro de prueba', institucion: 'SEP', autoridad: 'factual', ciclo: '2025-2026', pagina: 10 + id, encabezado: '', texto, url: 'https://ejemplo.invalid', niveles: ['primaria'], grados: [5], fases: [5], puntaje: 1 } as FragmentoAcervo })

async function main() {
  // 1. Datos nuevos: nombres
  verificar(controlar(c('Plutón es el planeta más grande del sistema solar.', 'Júpiter es el planeta más grande del sistema solar.'), TEXTO, ctx(), 0) === 'nombre_sin_evidencia'
    && controlar(c('Plutón es el planeta más grande del sistema solar.', 'El planeta más grande del sistema solar es Júpiter.'), TEXTO, ctx(), 0) === 'nombre_sin_evidencia',
    '1a. Nombre nuevo sin evidencia, al inicio o dentro de la oración → rechazado')
  verificar(controlar(c('Plutón es el planeta más grande del sistema solar.', 'Júpiter es el planeta más grande del sistema solar.'), TEXTO, ctx('Júpiter es el planeta más grande del sistema solar.'), 0) === null,
    '1b. El mismo nombre con evidencia (misma oración + palabras compartidas) → aceptado')
  verificar(controlar(c('Plutón es el planeta más grande del sistema solar.', 'Júpiter es el planeta más grande del sistema solar.'), TEXTO, ctx('Júpiter tiene muchas lunas. El planeta más grande del sistema solar fue estudiado.'), 0) === 'nombre_sin_evidencia',
    '1c. Coincidencia de palabras en OTRA oración de la fuente no respalda el nombre (evita atribuciones incorrectas)')
  verificar(controlar(c('1. ¿Quién proclamó el Plan de Iguala?', '1. ¿Quién proclamó el Plan de Iguala, Agustín de Iturbide o Morelos?'), TEXTO, ctx(), 0) === 'nombre_sin_evidencia'
    && controlar(c('La capital de Nayarit es Mazatlán.', 'La capital de Nayarit recibió a Agustín de Iturbide.'), TEXTO, ctx(), 0) === 'nombre_sin_evidencia',
    '1d. Un nombre presente en OTRA parte del material (Iturbide) no es evidencia')
  verificar(controlar(c('Plutón es el planeta más grande', 'Plutón no es el planeta más grande'), TEXTO, ctx(), 0) === null,
    '1e. Nombres de la misma oración del original se conservan sin evidencia')
  verificar(['Normalmente, varias transacciones se agrupan en un bloque.', 'Los nodos validan cada bloque.', 'Existen gases visibles.', 'Varias transacciones se agrupan.', 'Generalmente un bloque reúne transacciones.', '¿Sabías que un bloque agrupa transacciones?'].every((r) => nombresPropios(r).size === 0)
    && nombresPropios('Júpiter es grande. Los nodos validan. El Sol brilla. Normalmente hay Bitcoin.').size === 3
    && [...nombresPropios('¿Por qué Miguel Hidalgo firmó el Plan de Iguala?')].join() === 'miguel,hidalgo,plan,iguala',
    '1f. Palabras comunes de inicio no se confunden con nombres propios; los nombres se detectan en cualquier posición, también seguidos («Miguel Hidalgo»)')
  verificar(!esEvasiva('¿Por qué Miguel Hidalgo firmó el Plan de Iguala en 1821?', '¿Por qué Agustín de Iturbide proclamó el Plan de Iguala en 1821?'),
    '1g. Corregir la presuposición (Hidalgo → Iturbide) conserva el foco: no es evasiva')

  // 2. Datos nuevos: cifras y fechas (mismo criterio)
  verificar(controlar(c('La Revolución Mexicana inició en 1920.', 'La Revolución Mexicana inició en 1910.'), TEXTO, ctx(), 0) === 'dato_sin_evidencia'
    && controlar(c('La Revolución Mexicana inició en 1920.', 'La Revolución Mexicana inició en 1910.'), TEXTO, ctx('La Revolución Mexicana inició el 20 de noviembre de 1910.'), 0) === null
    && controlar(c('La Revolución Mexicana inició en 1920.', 'La Revolución Mexicana inició a principios del siglo pasado.'), TEXTO, ctx(), 0) === null,
    '2a. Cifra o fecha nueva solo con evidencia; reformular sin dato nuevo sí se permite')
  verificar(controlar(c('Respuesta esperada: Agustín de Iturbide', 'Respuesta esperada: 1821'), TEXTO, ctx(), 0) === 'clave_sin_respaldo',
    '2b. «1821» aparece en otra parte del material: NO cuenta como evidencia de la respuesta')
  verificar(controlar(c('Respuesta esperada: Agustín de Iturbide', 'Respuesta esperada: 1821'), TEXTO, ctx('La Independencia de México se consumó el 27 de septiembre de 1821.'), 0) === null,
    '2c. Con evidencia de la pregunta y el dato en una misma oración → aceptada')

  // 3. Claves de respuesta
  verificar(controlar(c('Respuesta correcta: a)', 'Respuesta correcta: b)'), TEXTO, ctx(), 0) === 'clave_sin_respaldo'
    && controlar(c('Respuesta correcta: a)', 'Respuesta correcta: b)'), TEXTO, ctx('El Plan de Iguala fue proclamado por Agustín de Iturbide el 24 de febrero de 1821.'), 0) === null,
    '3a. Clave de opción sin cálculo posible: elegir una opción existente no basta; con evidencia de pregunta + opción → aceptada')
  verificar(controlar(c('Respuesta correcta: a)', 'Respuesta correcta: b)'), FRACCION, ctx('', FRACCION), 0) === null && controlar(c('Respuesta correcta: a)', 'Respuesta correcta: c)'), FRACCION, ctx('', FRACCION), 0) === 'clave_incorrecta',
    '3b. Clave aritmética: validación determinista exacta (3/4 + 1/4 = 1 → b; c se rechaza)')
  verificar(claveCalculada('¿Cuánto es 2 + 3 × 4?', new Map([['a', '20'], ['b', '14']])) === 'b' && claveCalculada('¿Cuánto es 1/2 ÷ 1/4?', new Map([['a', '2'], ['b', '1/8']])) === 'a'
    && claveCalculada('¿Cuánto es 0.5 + 0,25?', new Map([['a', '3/4'], ['b', '0.7']])) === 'a' && claveCalculada('¿Quién proclamó el Plan?', new Map([['a', 'Hidalgo']])) === undefined
    && claveCalculada('¿Cuánto es 2 + 2?', new Map([['a', '5'], ['b', '3']])) === null,
    '3c. Cálculo exacto con precedencia, fracciones y decimales; sin operación → no aplica; ninguna opción correcta → null')

  // 4. Evasivas
  verificar(controlar(c('La capital de Nayarit es Mazatlán.', 'Nayarit es una entidad federativa de México.'), TEXTO, ctx(), 0) === 'evasiva',
    '4a. «Nayarit es una entidad federativa» en lugar de su capital → evasiva (pierde el propósito)')
  verificar(!esEvasiva('Plutón es el planeta más grande del sistema solar, por eso se estudia primero.', 'Plutón es un planeta enano, y no el más grande del sistema solar.')
    && !esEvasiva('La Revolución Mexicana inició en 1920.', 'La Revolución Mexicana inició a principios del siglo XX.')
    && !esEvasiva('Los murciélagos son aves porque pueden volar.', 'Los murciélagos son mamíferos, aunque pueden volar.')
    && !esEvasiva('¿Por qué el corazón humano tiene solo dos cavidades?', '¿Cuántas cavidades tiene el corazón humano?')
    && !esEvasiva('Cada transacción crea un bloque nuevo.', 'Las transacciones se agrupan en bloques nuevos.')
    && !esEvasiva('Toda blockchain es descentralizada, transparente e inmutable.', 'Muchas blockchains públicas son descentralizadas, transparentes y muy difíciles de modificar.')
    && !esEvasiva('Cuando algo se quema, produce gases, calor y partículas; todo eso junto es el humo.', 'Cuando algo se quema, produce gases, calor y partículas; los gases y las partículas juntos forman el humo.')
    && !esEvasiva('La capital de Nayarit es Mazatlán.', 'La capital de Nayarit es Tepic.'),
    '4b. Reformulaciones legítimas de la evaluación del 22-dic (Plutón, 1920, murciélagos, corazón, blockchain, humo, Tepic) → no son evasivas')

  // 5. Datos protegidos y contenido prohibido
  verificar(controlar(c('Fase: 5', 'Fase: 4'), TEXTO, ctx(), 0) === 'protegido' && controlar(c('Grupo: 5° B', 'Grupo: 5° A'), TEXTO, ctx(), 0) === 'protegido'
    && controlar(c('Contenido: Movimientos sociales en el México de los siglos XIX y XX', 'Contenido: Historia'), TEXTO, ctx(), 0) === 'protegido' && controlar(c('Escuela: Primaria Emiliano Zapata', 'Escuela: Otra'), TEXTO, ctx(), 0) === 'protegido',
    '5a. Encabezados institucionales, del grupo y curriculares: nunca se modifican')
  verificar(['El humo contiene partículas (https://x.com).', 'El humo contiene partículas [E1].', 'El humo [[PRESENTACION:x]].'].every((r) => controlar(c('El humo es solo gas.', r), TEXTO, ctx(), 0) === 'contenido_prohibido'),
    '5b. Sin enlaces, claves de cita ni marcadores en un reemplazo')
  verificar(controlar(c('no existe en el texto', 'x'), TEXTO, ctx(), 0) === 'no_encontrado' && controlar(c('a)', 'b)'), TEXTO, ctx(), 0) === 'ambiguo' && controlar(c('El humo es solo gas.', 'El humo es solo gas.'), TEXTO, ctx(), 0) === 'sin_cambio' && controlar(c('El humo es solo gas.', 'x'), TEXTO, ctx(), 8) === 'limite',
    '5c. Fragmento inexistente, ambiguo, sin cambio o por encima del límite → rechazado')

  // 6. Flujo completo con clientes simulados
  const cliente = (impl: (p: { model: string; max_tokens: number }) => Promise<unknown>) => ({ messages: { create: impl } }) as never
  const respuesta = (input: unknown, extra: Record<string, unknown> = {}) => async () => ({ content: [{ type: 'text', text: JSON.stringify(input) }], stop_reason: 'end_turn', usage: { input_tokens: 1000, output_tokens: 200 }, ...extra })
  const tepic = c('La capital de Nayarit es Mazatlán.', 'La capital de Nayarit es Tepic.', { consulta: 'capital Nayarit Tepic', reemplazo_sin_dato: 'Nayarit es una entidad federativa de México.' })
  const r1920 = c('La Revolución Mexicana inició en 1920.', 'La Revolución Mexicana inició en 1910.', { consulta: 'Revolución Mexicana inicio 1910', reemplazo_sin_dato: 'La Revolución Mexicana inició a principios del siglo XX.' })
  const propuestas = { correcciones: [tepic, r1920, c('Fase: 5', 'Fase: 6')], abstenciones: ['x'] }
  let consultasHechas: string[] = []
  const buscar = async (q: string) => { consultasHechas.push(q); return /nayarit/i.test(q) ? [pieza('R1', 'Tepic es la capital del estado de Nayarit y su ciudad más poblada.', 7)] : [] }
  const flujo = await verificarContenido(cliente(respuesta(propuestas)), { texto: TEXTO, tipo: 'material', buscarEvidencia: buscar })
  verificar(flujo.texto.includes('La capital de Nayarit es Tepic.') && flujo.respaldos.length === 1 && flujo.respaldos[0].fuentes[0]?.identidad === 'edu:prueba@7' && flujo.aplicadas.find((a) => a.original.includes('Mazatlán'))?.variante === 'con_dato',
    '6a. Dato sin respaldo → búsqueda en el acervo → respaldo en una misma oración → se aplica con su fuente')
  verificar(flujo.texto.includes('a principios del siglo XX') && flujo.aplicadas.find((a) => a.original.includes('1920'))?.variante === 'sin_dato' && flujo.consultas === 2 && consultasHechas.length === 2,
    '6b. Sin respaldo en el acervo → alternativa sin dato (no evasiva); una consulta por dato pendiente')
  verificar(flujo.texto.includes('Fase: 5') && flujo.rechazadas.map((x) => x.motivo).join() === 'protegido' && flujo.abstenciones === 1,
    '6c. Datos protegidos intactos; el rechazo queda registrado con su motivo')
  const sinAcervo = await verificarContenido(cliente(respuesta({ correcciones: [tepic], abstenciones: [] })), { texto: TEXTO, tipo: 'material' })
  verificar(sinAcervo.texto.includes('Mazatlán') && sinAcervo.rechazadas[0]?.motivo === 'nombre_sin_evidencia' && sinAcervo.consultas === 0,
    '6d. Sin acervo y con alternativa evasiva → el error queda DETECTADO SIN CORREGIR (no se borra el contenido)')
  const muchas = { correcciones: Array.from({ length: 5 }, (_, i) => c('La capital de Nayarit es Mazatlán.', 'La capital de Nayarit es Tepic.', { consulta: `consulta ${i}` })), abstenciones: [] }
  consultasHechas = []
  const caida = await verificarContenido(cliente(respuesta(muchas)), { texto: TEXTO, tipo: 'material', buscarEvidencia: async (q) => { consultasHechas.push(q); throw new Error('caída') } })
  verificar(consultasHechas.length === 3 && caida.estado === 'sin_cambios' && caida.texto === TEXTO, '6e. Tope de consultas al acervo (3); una falla de búsqueda no rompe la verificación')

  // 7. Fallas técnicas: el contenido queda intacto
  const error = await verificarContenido(cliente(async () => { throw new InternalServerError(529, { type: 'error', error: { type: 'overloaded_error', message: 'x' } }, 'x', new Headers()) }), { texto: TEXTO, tipo: 'material' })
  const timeout = await verificarContenido(cliente(async () => { throw new APIConnectionTimeoutError() }), { texto: TEXTO, tipo: 'material' })
  const invalido = await verificarContenido(cliente(async () => ({ content: [{ type: 'text', text: '{no json' }], usage: {} })), { texto: TEXTO, tipo: 'material' })
  const truncado = await verificarContenido(cliente(respuesta(propuestas, { stop_reason: 'max_tokens' })), { texto: TEXTO, tipo: 'material' })
  verificar([error, timeout, invalido, truncado].every((r) => r.estado === 'error' && r.texto === TEXTO && !r.aplicadas.length) && timeout.motivoError === 'timeout' && invalido.motivoError === 'json_invalido' && error.motivoError === 'api:529' && truncado.motivoError === 'truncado',
    '7a. Error de API, timeout, JSON inválido o TRUNCAMIENTO (aunque el JSON parezca válido): nada se aplica')
  let llamadas = 0
  const limites: number[] = []
  await verificarContenido(cliente(async (p) => { llamadas++; limites.push(p.max_tokens); throw new Error('x') }), { texto: TEXTO, tipo: 'material' })
  await verificarContenido(cliente(async (p) => { limites.push(p.max_tokens); throw new Error('x') }), { texto: TEXTO, tipo: 'material', modelo: 'claude-sonnet-5-5' })
  verificar(llamadas === 1 && limites.join() === '3000,2000', '7b. Una sola llamada, sin reintentos; límite de salida por modelo (Haiku 3000, Sonnet 2000)')

  // 8. Telemetría
  const conRazonamiento = await verificarContenido(cliente(respuesta(propuestas, { usage: { input_tokens: 1000, output_tokens: 200, output_tokens_details: { thinking_tokens: 50 } } })), { texto: TEXTO, tipo: 'material', buscarEvidencia: buscar })
  const linea = lineaVerificacion(flujo, 'material', { regla: 'predeterminada' })
  verificar(/^\[VERIFICACION\] ruta=material modelo=claude-haiku-5-5 regla=predeterminada estado=corregido propuestas=3 aplicadas=2 tipos=incorrecta:2 sin_dato=1 respaldos=1 consultas=2 sin_corregir=1 motivos=protegido:1 tipos_sin_corregir=incorrecta:1 abstenciones=1 detalle=-\.texto\.incorrecta\.aceptada;-\.texto\.incorrecta\.aceptada;-\.encabezado\.incorrecta\.protegido deterministico=reactivos:2,verificables:0,problemas:-,coinciden:0\/0,operaciones:0\/0,calidad:-,material:- entrada=1000 salida=200 ms=\d+$/.test(linea) && !/Nayarit|Tepic|Plut|Zapata/.test(linea),
    '8a. Telemetría con detectados sin corregir por motivo y tipo, sin contenido; sin razonamiento si la API no lo reporta')
  verificar(conRazonamiento.uso.razonamiento === 50 && / razonamiento=50 /.test(lineaVerificacion(conRazonamiento, 'material')) && flujo.uso.razonamiento === undefined,
    '8b. Tokens de razonamiento solo cuando la API los reporta (nunca estimados)')

  // 9. Política única de selección (perfil, riesgo y cobertura determinista)
  const examenRiesgo = ['1. Responde.', 'Respuesta correcta: a)', 'Todos los metales son sólidos a 25 °C.', 'Siempre que llueve hace frío.', 'El agua hierve a 100 °C en cualquier lugar.', 'Ningún animal vive en el desierto.'].join('\n')
  const simple = 'Los murciélagos son aves porque pueden volar. La Luna produce su propia luz. El sol sale por el este cada mañana.'
  const tecnicoAlto: PerfilContenido = { tipos: ['tecnico_cientifico', 'evaluacion_con_claves'], riesgo: 'alto' }
  const sinCitas = seleccionarModelo(examenRiesgo, { citas: [], aceptadas: new Set() })
  verificar(sinCitas.modelo === 'claude-haiku-5-5' && sinCitas.regla === 'sin_perfil' && sinCitas.metricas.riesgoSinRespaldo >= 3,
    '9a. Afirmaciones sin citas (≥3 riesgos «sin respaldo»): por sí solas NO activan Sonnet (la regla heredada de V1 ya no existe)')
  verificar(seleccionarModelo(examenRiesgo, { perfil: tecnicoAlto }).regla === 'perfil_alto_no_calculable' && seleccionarModelo(examenRiesgo, { perfil: tecnicoAlto }).modelo === 'claude-sonnet-5-5'
    && seleccionarModelo(simple, { perfil: { tipos: ['conceptual'], riesgo: 'medio' } }).regla === 'perfil_estandar' && seleccionarModelo(simple, { perfil: { tipos: ['conceptual'], riesgo: 'medio' } }).modelo === 'claude-haiku-5-5'
    && seleccionarModelo('Un cuento: Había una vez un dragón amable. Vivía en la montaña.', { perfil: { tipos: ['creativo_bajo_riesgo'], riesgo: 'bajo' } }).regla === 'perfil_bajo'
    && seleccionarModelo(simple, { peticionExplicita: true }).regla === 'peticion_docente' && seleccionarModelo('📝 EXAMEN\nEscuela: X\nGrupo: 2° A').verificar === false,
    '9b. Sonnet solo para alto riesgo no calculable (hechos, conceptos, ciencia) o petición del docente; lo demás Haiku; sin contenido → no se verifica')
  const soloCalculo = ['1. ¿Cuánto es 1/2 + 1/4?', 'a) 3/4', 'b) 2/6', 'Respuesta correcta: a)', '', '2. ¿Cuánto es 2/3 − 1/3?', 'a) 1/3', 'b) 1', 'Respuesta correcta: a)'].join('\n')
  const cubierto = seleccionarModelo(soloCalculo, { perfil: { tipos: ['operaciones_verificables', 'evaluacion_con_claves'], riesgo: 'alto' } })
  verificar(!cubierto.verificar && cubierto.regla === 'cubierto_determinista' && cubierto.auditoria.verificables === 2
    && seleccionarModelo(soloCalculo, { perfil: { tipos: ['operaciones_verificables', 'factual'], riesgo: 'alto' } }).regla === 'perfil_alto_no_calculable',
    '9c. Todo lo verificable lo cubre el cálculo y no hay contenido no calculable → sin llamada redundante (queda la validación determinista)')
  verificar(CONFIG_SELECCION.cuotaDiariaSonnet === null && seleccionarModelo(examenRiesgo, { perfil: tecnicoAlto, usoSonnetHoy: 999 }).modelo === 'claude-sonnet-5-5'
    && seleccionarModelo(examenRiesgo, { perfil: tecnicoAlto, usoSonnetHoy: 5, config: { ...CONFIG_SELECCION, cuotaDiariaSonnet: 5 } }).regla === 'cuota_agotada',
    '9d. Cuota de Sonnet configurable; sin valor (null) no impone tope')
  const modelos: string[] = []
  const fallaHaiku = cliente(async (p) => { modelos.push(p.model); return p.model === 'claude-haiku-5-5' ? { content: [], stop_reason: 'max_tokens', usage: {} } : { content: [{ type: 'text', text: '{"correcciones":[],"abstenciones":[]}' }], stop_reason: 'end_turn', usage: {} } })
  const conRespaldo = await verificarMaterial(fallaHaiku, { texto: '1. ¿Los murciélagos son aves?\nRespuesta esperada: sí', tipo: 'material' })
  const sinRespaldo = await verificarMaterial(fallaHaiku, { texto: simple, tipo: 'material' })
  verificar(conRespaldo.respaldoTecnico && modelos.slice(0, 2).join() === 'claude-haiku-5-5,claude-sonnet-5-5' && !sinRespaldo.respaldoTecnico && modelos.length === 3,
    '9e. Respaldo técnico excepcional: Haiku truncado en una evaluación → UNA llamada a Sonnet; en otro material, no')

  // 11. Reactivos: validación determinista, ubicación y consistencia por cálculo
  const SUMA = ['📝 ACTIVIDAD', 'Fase: Fase 4', 'Tema: Suma de fracciones', 'Fecha: ________', '', '✏️ EJERCICIOS', '',
    '1. ¿Cuánto es 1/2 + 3/8?', 'a) 4/10', 'b) 7/8', 'c) 4/8', '', '2. ¿Cuánto es 1/3 + 1/6?', 'a) 2/9', 'b) 2/6', 'c) 3/6', 'd) 1/2', '',
    '3. ¿Cuánto es 1/3 + 5/12?', 'a) 6/15', 'b) 9/12', 'c) 7/12', 'd) 8/12', '', '4. ¿Cuánto es 1/4 + 1/4?', 'a) 2/8', 'b) 1/2', 'c) 1/4', '',
    '🔑 RESPUESTAS CORRECTAS', '1 — b) 7/8', '2 — c) 3/6 (equivalente a 1/2)', '3 — c) 7/12', '4 — b) 1/2'].join('\n')
  const a = auditarReactivos(SUMA)
  verificar(a.reactivos === 4 && a.verificables === 4 && a.problemas.map((p) => `r${p.numero}.${p.problema}`).join() === 'r2.multiples_correctas,r3.clave_incorrecta,r4.opciones_equivalentes',
    '11a. Clave en sección final («N — x) valor»): opciones equivalentes (varias correctas), clave incorrecta y distractores equivalentes (r4: 2/8 = 1/4), con aritmética exacta')
  const RESTA = ['✏️ EJERCICIOS', '', '1. 3/4 − 1/8 = ________', '', 'Respuesta: 3/4 = 6/8, entonces 6/8 − 1/8 = 5/8', '', '2. 1/2 × 3/4 = ________', '', 'Respuesta: 1 × 3 = 3 y 2 × 4 = 8, entonces el resultado es 3/8.', '',
    '3. 5/6 − 1/3 = ________', '', 'Respuesta: 1/3 = 2/6, entonces 5/6 − 2/6 = 4/6', '', '4. 2/5 + 1/5 = ________', '', 'Respuesta: 2/5 + 1/5 = 3/10'].join('\n')
  const ar = auditarReactivos(RESTA)
  verificar(ar.verificables === 4 && ar.problemas.map((p) => `r${p.numero}.${p.problema}`).join() === 'r3.procedimiento_incorrecto,r3.respuesta_incorrecta,r3.operacion_incorrecta,r4.procedimiento_incorrecto,r4.respuesta_incorrecta,r4.operacion_incorrecta',
    '11b. Respuestas abiertas: procedimiento encadenado (− × ·, «y», resultado en prosa) y resultado final, exactos; sus igualdades falsas también son operacion_incorrecta')
  const HISTORIA = ['1. ¿En qué año se consumó la Independencia?', 'a) 1810', 'b) 1821', '', '2. ¿Cuánto es 1/2 + 1/2?', 'a) un entero', 'b) 2/4', '', '🔑 RESPUESTAS', '1 — b) 1821', '2 — a) un entero'].join('\n')
  const ah = auditarReactivos(HISTORIA)
  verificar(ah.reactivos === 2 && ah.verificables === 0 && ah.problemas.length === 0, '11c. Sin operación, o con una opción no numérica: NO verificable (nunca correcto por defecto)')
  const ctxS = ctx('', SUMA)
  const reg: RegistroControl = {}
  verificar(controlar(c('3 — c) 7/12', '3 — b) 9/12'), SUMA, ctxS, 0, reg) === null && reg.via === 'calculo' && reg.reactivo === 3 && reg.seccion === 'clave'
    && controlar(c('3 — c) 7/12', '3 — d) 8/12'), SUMA, ctxS, 0) === 'clave_incorrecta',
    '11d. Corrección de clave: aceptada por cálculo solo si deja la clave correcta; otra clave errónea se rechaza')
  verificar(controlar(c('d) 1/2', 'd) 5/9', { reactivo: 2 }), SUMA, ctxS, 0) === null && controlar(c('a) 4/10', 'a) 7/8', { reactivo: 1 }), SUMA, ctxS, 0) === 'calculo_inconsistente' && controlar(c('b) 7/8', 'b) 6/8', { reactivo: 1 }), SUMA, ctxS, 0) === 'ambiguo',
    '11e. Opciones: quitar la opción equivalente se valida por cálculo; introducir una segunda correcta se rechaza; opción y clave iguales dentro del reactivo → rechazo seguro')
  verificar(controlar(c('b) 1/2', 'b) 2/4'), SUMA, ctxS, 0) === 'ambiguo' && controlar(c('b) 1/2', 'b) 2/4', { reactivo: 9 }), SUMA, ctxS, 0) === 'ambiguo'
    && controlar(c('c) 1/4', 'c) 1/3', { reactivo: 4 }), SUMA, ctxS, 0) === null,
    '11f. Fragmento repetido: se resuelve por su reactivo solo si es único dentro de él; si no, rechazo seguro')
  const repetido = SUMA.replace('c) 1/4', 'c) 1/2')
  const regRep: RegistroControl = {}
  verificar(controlar(c('c) 1/2', 'c) 1/3', { reactivo: 4 }), repetido, ctx('', repetido), 0, regRep) === null && regRep.indice === repetido.indexOf('c) 1/2', repetido.indexOf('4. ¿Cuánto')),
    '11g. Con el reactivo indicado, la posición resuelta es la de ESE reactivo (no la primera aparición)')
  verificar(controlar(c('La Revolución Mexicana inició en 1920.', 'La Revolución Mexicana inició hace 1/2 siglo.'), TEXTO, ctx(), 0) === 'dato_sin_evidencia',
    '11h. Una fracción nueva fuera de un reactivo verificable es un dato: necesita evidencia')
  const audit = await verificarContenido(cliente(respuesta({ correcciones: [c('3 — c) 7/12', '3 — b) 9/12', { tipo: 'incoherencia', reactivo: 3 }), c('b) 1/2', 'b) 2/4', { reactivo: 0 })], abstenciones: [] })), { texto: SUMA, tipo: 'material' })
  const lineaA = lineaVerificacion(audit, 'chat')
  verificar(audit.texto.includes('3 — b) 9/12') && / detalle=r3\.clave\.incoherencia\.aceptada_calculo;-\.texto\.incorrecta\.ambiguo deterministico=reactivos:4,verificables:4,problemas:r2\.multiples_correctas\|r3\.clave_incorrecta\|r4\.opciones_equivalentes,coinciden:1\/3,operaciones:0\/0,calidad:-,material:- /.test(lineaA) && !/7\/12|9\/12|fracciones/i.test(lineaA),
    '11i. Telemetría: ubicación estructural de cada propuesta y validación determinista (coincidencias con el modelo), sin contenido')
  const caida2 = await verificarContenido(cliente(async () => { throw new Error('x') }), { texto: SUMA, tipo: 'material' })
  verificar(caida2.estado === 'error' && caida2.auditoria.problemas.length === 3, '11j. La validación determinista se registra aunque el modelo falle')

  // 12. Materiales reales (fixtures de las rondas del 22-dic) y controles estructurales
  const fx = (n: string) => readFileSync(`scripts/fixtures/materiales-reales/${n}.txt`, 'utf8')
  const examenes = ['examen-suma-resta-fracciones', 'examen-multiplicacion-fracciones', 'examen-sistema-solar'].map((n) => auditarReactivos(fx(n)))
  verificar(examenes.reduce((t, a) => t + a.reactivos, 0) === 26 && examenes.map((a) => a.verificables).join() === '3,6,0',
    '12a. Los 26 reactivos de los tres exámenes (numeración «___ 1.») se reconocen; reconocidos ≠ verificables (3, 6 y 0: problemas redactados y contenido factual no se dan por verificados)')
  verificar(examenes[1].problemas.filter((p) => p.problema !== 'opciones_equivalentes').map((p) => `r${p.numero}.${p.problema}`).join() === 'r7.multiples_correctas',
    '12b. Reactivo inverso (resultado en el enunciado, operaciones en las opciones): «1/2 × 1/2» y «2/4 × 2/4» son ambas correctas')
  verificar(examenes[0].calidad.join() === 'claves_uniformes' && examenes[0].problemas.every((p) => p.problema === 'opciones_equivalentes'),
    '12c. Todas las claves en b): observación de CALIDAD, no error matemático (las seis claves son correctas; solo hay distractores equivalentes)')
  const rub = auditarReactivos(fx('rubrica-exposicion-oral'))
  verificar(rub.material.join() === 'escala_fuera_de_rango' && JSON.stringify(rub.rubrica) === JSON.stringify({ criterios: 6, minimo: 6, maximo: 24, rangos: 4 }),
    '12d. Rúbrica: 6 criterios de 1 a 4 → rango posible 6–24; la escala «1-8» contiene valores imposibles')
  const per = auditarReactivos(fx('problemas-perimetro'))
  verificar(per.reactivos === 5 && per.verificables === 0 && per.operaciones.verificadas === 5 && per.operaciones.incorrectas === 0 && per.problemas.length === 0,
    '12e. Problemas redactados: se verifican sus 5 operaciones explícitas, NO que representen bien el problema (el reactivo no queda «verificable»)')
  const previos = ['actividad-suma-fracciones-con-errores', 'actividad-resta-fracciones', 'actividad-multiplicacion-fracciones'].map((n) => auditarReactivos(fx(n)))
  verificar(previos[0].problemas.map((p) => `r${p.numero}.${p.problema}`).join() === 'r2.multiples_correctas,r5.clave_incorrecta,r6.multiples_correctas' && previos[1].verificables === 6 && previos[2].verificables === 6 && previos[1].problemas.length + previos[2].problemas.length === 0
    && auditarReactivos(fx('examen-sistema-solar')).material.length === 0,
    '12f. Regresión de la ronda anterior (3 errores de suma, 12 operaciones correctas) y puntaje coherente (10 × 1 = 10)')
  verificar(['rubrica-exposicion-oral', 'problemas-perimetro', 'cuestionario-estados-materia-v1'].every((n) => esMaterial(fx(n))) && !esMaterial('La fotosíntesis ocurre en las hojas. Las plantas usan la luz del Sol para producir su alimento.'),
    '12g. Rúbricas, problemas con preámbulo conversacional y cuestionarios son material por su estructura; una explicación ordinaria no')
  const PREFIJOS = ['☐ 1. ¿Cuánto es 2 + 3?', 'a) 5', 'b) 6', 'Respuesta correcta: a)', '', '[ ] 2. ¿Cuánto es 3 × 3?', 'a) 9', 'b) 6', 'Respuesta correcta: b)', '', 'Pregunta 3: ¿Cuánto es 10 ÷ 2?', 'a) 4', 'b) 5', 'Respuesta correcta: b)', '', '4. Ana tiene 3 cajas con 4 lápices.', 'Operación: 3 × 4 = 11', 'Respuesta: Ana tiene 11 lápices.', '', '5. Un lado mide 2 m.', 'Operación: 2 + 2 + 2 + 2 = 8', 'Respuesta: mide 9 metros.', '', 'Cada pregunta vale 2 puntos. Total: 12 puntos'].join('\n')
  const ap = auditarReactivos(PREFIJOS)
  verificar(ap.reactivos === 5 && ap.problemas.map((p) => `r${p.numero}.${p.problema}`).join() === 'r2.clave_incorrecta,r4.operacion_incorrecta,r5.respuesta_inconsistente_con_operacion' && ap.material.join() === 'puntaje_incoherente',
    '12h. Prefijos de casilla y «Pregunta N:», operación escrita incorrecta, respuesta que no coincide con su operación y puntaje incoherente (5 × 2 ≠ 12)')
  const escala = (rangos: string) => auditarReactivos(['CRITERIO 1: A', '⭐⭐ Bien (2)', '⭐ Regular (1)', 'CRITERIO 2: B', '⭐⭐ Bien (2)', '⭐ Regular (1)', '📊 ESCALA', ...rangos.split(';')].join('\n')).material.join()
  verificar(escala('4-4 puntos: Bien;2-3 puntos: Regular') === '' && escala('4-4 puntos: Bien;2-2 puntos: Regular') === 'escala_con_huecos' && escala('3-4 puntos: Bien;2-3 puntos: Regular') === 'escala_traslapada' && escala('4-4 puntos: Bien;3-3 puntos: Regular') === 'escala_incompleta',
    '12i. Escalas de rúbrica: huecos, traslapes y cobertura incompleta del rango posible (estructural, sin temas)')
  const PERFILES: [string, PerfilContenido, string][] = [
    ['examen-suma-resta-fracciones', { tipos: ['evaluacion_con_claves', 'operaciones_verificables'], riesgo: 'alto' }, 'claude-haiku-5-5'],
    ['cuestionario-estados-materia-v1', { tipos: ['evaluacion_con_claves', 'tecnico_cientifico'], riesgo: 'alto' }, 'claude-sonnet-5-5'],
    ['cuestionario-estados-materia-v2', { tipos: ['evaluacion_con_claves'], riesgo: 'alto' }, 'claude-haiku-5-5'],
    ['cuestionario-estados-materia-secundaria', { tipos: ['evaluacion_con_claves', 'conceptual'], riesgo: 'medio' }, 'claude-haiku-5-5'],
    ['examen-multiplicacion-fracciones', { tipos: ['evaluacion_con_claves', 'operaciones_verificables'], riesgo: 'alto' }, 'claude-haiku-5-5'],
    ['problemas-perimetro', { tipos: ['operaciones_verificables', 'evaluacion_con_claves'], riesgo: 'alto' }, 'claude-haiku-5-5'],
    ['examen-sistema-solar', { tipos: ['factual', 'evaluacion_con_claves'], riesgo: 'alto' }, 'claude-sonnet-5-5'],
  ]
  verificar(PERFILES.every(([n, perfil, modelo]) => seleccionarModelo(fx(n), { perfil, citas: [], aceptadas: new Set() }).modelo === modelo),
    '12j. Con los perfiles reales de la ronda y SIN citas: Sonnet solo en los 2 de alto riesgo no calculable (antes 5 de 7 por falta de citas)')

  // 13. Seguridad de «cubierto_determinista»: solo sin contenido que el cálculo no alcance
  const calc: PerfilContenido = { tipos: ['operaciones_verificables', 'evaluacion_con_claves'], riesgo: 'alto' }
  const regla = (n: string, perfil = calc, extra = '') => seleccionarModelo(fx(n) + extra, { perfil, citas: [], aceptadas: new Set() })
  verificar(['actividad-suma-fracciones-con-errores', 'actividad-resta-fracciones', 'actividad-multiplicacion-fracciones'].every((n) => !regla(n).verificar && regla(n).regla === 'cubierto_determinista'),
    '13a. Material solo de operaciones, con TODOS sus reactivos verificables por cálculo: sin llamada redundante (la validación determinista queda registrada)')
  verificar(regla('examen-suma-resta-fracciones').verificar && regla('examen-multiplicacion-fracciones').verificar && regla('problemas-perimetro').verificar && regla('problemas-perimetro').regla === 'perfil_estandar',
    '13b. Reconocer no es verificar: examen mixto (problemas redactados) y problemas con operaciones escritas correctas CONSERVAN la verificación')
  verificar(regla('actividad-resta-fracciones', { tipos: ['operaciones_verificables', 'conceptual'], riesgo: 'medio' }).verificar
    && regla('actividad-resta-fracciones', calc, '\n\n📘 RECUERDA\nLas fracciones equivalentes siempre representan exactamente la misma cantidad.').verificar,
    '13c. Material mixto: con contenido conceptual en el perfil, o con afirmaciones de riesgo fuera de los reactivos (resguardo ante un perfil equivocado), se verifica')
  verificar(PERFILES.every(([n, perfil]) => !/evaluacion_con_riesgo|densidad/.test(seleccionarModelo(fx(n), { perfil, citas: [], aceptadas: new Set() }).regla)) && seleccionarModelo(fx('examen-sistema-solar'), { citas: [], aceptadas: new Set() }).modelo === 'claude-haiku-5-5',
    '13d. Una sola política: sin citas y sin perfil → Haiku; ninguna regla por acumulación de afirmaciones sin citas')

  // 14. Última ronda (0aa8e31): puntuación, paréntesis, operaciones escritas, equivalencias, claves y contexto
  const t1 = auditarReactivos(fx('r3-examen-multiplicacion-6'))
  verificar(t1.reactivos === 10 && t1.verificables === 7 && t1.operaciones.incorrectas === 0 && !t1.problemas.some((p) => p.problema === 'operacion_incorrecta')
    && t1.problemas.map((p) => `r${p.numero}.${p.problema}`).join() === 'r1.opciones_equivalentes,r2.multiples_correctas,r4.multiples_correctas,r7.multiples_correctas,r8.multiples_correctas,r9.opciones_equivalentes,r10.multiples_correctas',
    '14a. T1: sin el falso positivo de r2 («entre 3: 6 ÷ 3»); r9 con opciones equivalentes SIN validar su planteamiento; r10 (inverso) con varias correctas; r1 con distractores duplicados')
  const op = (lineas: string[]) => auditarReactivos(['1. ¿Qué parte es?', ...lineas].join('\n'))
  verificar(op(['Procedimiento: lo que da 6/15. Simplificando entre 3: 6 ÷ 3 = 2 y 15 ÷ 3 = 5.']).operaciones.incorrectas === 0 && op(['Procedimiento: 6 : 3 = 2']).operaciones.verificadas === 1
    && op(['Procedimiento: 6 : 3 = 3']).operaciones.incorrectas === 1,
    '14b. Los dos puntos pegados al texto son puntuación; «6 : 3» (con espacios) sí es división')
  verificar(evaluar('(8 + 3) × 2')?.join() === '22,1' && evaluar('2 × (3 + 4) − 1')?.join() === '13,1' && evaluar('((1/2 + 1/4) × 4) ÷ 3')?.join() === '1,1' && evaluar('-(2 + 3) + 10')?.join() === '5,1'
    && evaluar('(2 + 3') === null && evaluar('2 + ') === null && evaluar('5') === null && !/\beval\(|new Function/.test(readFileSync('lib/verificacion/reactivos.ts', 'utf8')),
    '14c. Paréntesis y precedencia con aritmética racional exacta (descenso recursivo, sin eval); expresiones incompletas → null')
  const t3 = auditarReactivos(fx('r3-problemas-perimetro-sin-encabezado'))
  verificar(t3.reactivos === 10 && t3.verificables === 0 && t3.operaciones.verificadas === 10 && t3.operaciones.incorrectas === 0,
    '14d. T3: las 10 operaciones de las líneas «Respuesta:» (con paréntesis) se comprueban; el planteamiento NO queda verificado')
  verificar(auditarReactivos(fx('r3-examen-estados-materia-6')).calidad.join() === 'claves_sesgadas' && auditarReactivos(fx('r3-examen-multiplicacion-6')).calidad.length === 0 && auditarReactivos(fx('r3-examen-sistema-solar-5')).calidad.length === 0
    && observarClaves(reactivosDe(fx('r3-examen-estados-materia-6')).map(evaluarReactivo), 4, { alfa: 0.001, minimoReactivos: 5 }).length === 0,
    '14e. Concentración de claves por criterio estadístico configurable (7 de 10 en c → sesgada; 5 de 10 no): observación de calidad, no error')
  const destino4 = { nivel: 'primaria' as const, grado: 3, fase: 4 }
  verificar(auditarReactivos(fx('r3-rubrica-exposicion')).material.join() === 'escala_fuera_de_rango' && compararContexto(fx('r3-rubrica-exposicion'), destino4).discrepancias.join() === 'encabezado_incorrecto'
    && compararContexto(fx('r3-problemas-perimetro-sin-encabezado'), destino4).discrepancias.join() === 'metadatos_ausentes'
    && compararContexto(fx('r3-examen-sistema-solar-5'), { nivel: 'primaria', grado: 5, fase: 5 }).discrepancias.length === 0
    && compararContexto('📝 EXAMEN\nFase: Fase 4\n\n' + Array.from({ length: 15 }, (_, i) => `${i + 1}. Pregunta`).join('\n') + '\nEste examen es para tercero de secundaria.', destino4).discrepancias.join() === 'contenido_posiblemente_incompatible',
    '14f. Contexto: escala de la rúbrica y encabezado de otra fase; metadatos ausentes; contenido que menciona otro nivel (sin confundir «Fase 5 (5° y 6°)» con un grado)')

  // 10. Observación en el Chat IA sobre el motor único (bandera, una ejecución, sin cambiar lo entregado)
  const PREVIEW = { VERIFICACION_OBSERVACION: '1', VERCEL_ENV: 'preview' } as unknown as NodeJS.ProcessEnv
  const evidencia = { piezas: [], terminos: [], fase: 5, contexto: { nivel: 'primaria', grado: 5, fase: 5 }, cicloVigente: '2026-2027', ms: 0, recuperados: 0 } as EvidenciaAcervo
  const material = '1. ¿Cuánto es 3/4 + 1/4?\na) 4/8\nb) 1\nRespuesta correcta: a)\n\n2. ¿Quién proclamó el Plan de Iguala?\nRespuesta esperada: Miguel Hidalgo'
  const solicitud = (extra: Partial<SolicitudObservacion> = {}): SolicitudObservacion => ({ texto: material, ruta: 'documento', contexto: evidencia.contexto, evidencia, citas: [], aceptadas: new Set(), turno: { turnoId: 't-1', ejecucionId: 'e-1' }, ...extra })
  verificar(!observacionActiva({} as NodeJS.ProcessEnv) && !observacionActiva({ VERIFICACION_OBSERVACION: '1', VERCEL_ENV: 'production' } as unknown as NodeJS.ProcessEnv) && !observacionActiva({ VERCEL_ENV: 'preview' } as unknown as NodeJS.ProcessEnv) && observacionActiva(PREVIEW),
    '10a. Bandera desactivada por defecto; solo efectiva en Preview (nunca en Production)')
  verificar(motivoOmision(solicitud({ contexto: null }), PREVIEW) === 'sin_turno_educativo' && motivoOmision(solicitud({ turno: null }), PREVIEW) === 'sin_turno_duradero'
    && motivoOmision(solicitud({ texto: 'La fotosíntesis ocurre en las hojas. Las plantas usan luz.' }), PREVIEW) === 'no_es_material' && motivoOmision(solicitud(), PREVIEW) === null
    && motivoOmision(solicitud({ contexto: null, texto: 'Aviso a las familias: la junta será el lunes.' }), PREVIEW) === 'silencio' && motivoOmision(solicitud({ evidencia: null }), PREVIEW) === null,
    '10b. Solo materiales de una generación educativa y duradera; sin evidencia también se observa; nada que registrar → silencio')
  let llamadasObs = 0
  const rpcs: string[] = []
  const sbFalso = { rpc: async (nombre: string) => { rpcs.push(nombre); return { data: [], error: null } } } as never
  const clienteObs = cliente(async () => { llamadasObs++; return { content: [{ type: 'text', text: JSON.stringify({ reactivos: [] }) }], usage: { input_tokens: 2000, output_tokens: 100 }, stop_reason: 'end_turn' } })
  const entrada = solicitud()
  const lineaObs = await observarVerificacion(clienteObs, sbFalso, entrada, PREVIEW)
  const repetida = await observarVerificacion(clienteObs, sbFalso, solicitud(), PREVIEW)
  verificar(entrada.texto === material && /^\[SELECCION_CONCEPTUAL\] ruta=documento .*criticas=1/.test(lineaObs) && /\[REPARACION\] ruta=documento via=semantica estado=revisada seleccionados=1 .* llamadas=1 .*modo=observacion/.test(lineaObs) && /alcance=completo perfil=- contexto=destino:F5\.primaria\.5/.test(lineaObs)
    && !/Iguala|Hidalgo|Iturbide|3\/4/.test(lineaObs) && llamadasObs === 1 && !rpcs.length,
    '10c. Observación sobre el motor único: sin perfil solo entra lo crítico (el defecto determinista de R1), una llamada, sin búsquedas nuevas en el acervo, consumo y decisiones SIN contenido; lo entregado no cambia')
  verificar(/^\[VERIFICACION\] ruta=documento omitido=ya_observado perfil=- contexto=destino:F5\.primaria\.5,declarado:[^ ]+,discrepancias:[^ ]+ turno=t-1$/.test(repetida) && llamadasObs === 1, '10d. Una sola ejecución por turno y ejecución (reintento o reconexión en la misma instancia → omitido)')
  const ruta = readFileSync('app/api/chat/route.ts', 'utf8')
  const usos = ruta.match(/observarVerificacion\([^)]*\)/g) ?? []
  verificar(/import \{ observacionActiva, observarVerificacion, type SolicitudObservacion \} from '@\/lib\/verificacion\/observacion'/.test(ruta) && /import \{ (?:datosNuevosSinRespaldo, )?(?:modeloRevisionIntegral, revisionIntegralActiva, )?semanticaActiva \} from '@\/lib\/verificacion\/verificador'/.test(ruta) && !/verificarContenido|verificarMaterial|verificarSemantico/.test(ruta)
    && usos.length === 1 && /after\(async \(\) => \{\s*if \(!observacionDelTurno\) return\s*const linea = await observarVerificacion\(client, supabaseRAG, observacionDelTurno\)\s*if \(linea\) console\.log\(linea\)/.test(ruta),
    '10e. La observación (motor único, modo observación) solo entra dentro de after() y solo se registra; la ruta no llama a V2 ni a V4')

  console.log('')
  if (fallos) { console.error(`${fallos} prueba(s) fallaron.`); process.exit(1) }
  console.log('Todas las pruebas pasaron.')
}
main().catch((e) => { console.error(e); process.exit(1) })
