// lib/verificacion/verificador.ts
//
// Verificación selectiva de contenido educativo (etapa 2: materiales). Una
// sola llamada a un modelo (elegido ANTES por reglas: ver seleccion.ts), sin
// reintentos ni ciclos: revisa el contenido COMPLETO (reactivos, opciones,
// respuestas y explicaciones) y propone correcciones mínimas en JSON (salida
// estructurada nativa). El sistema aplica solo las que pasan controles
// deterministas:
//   - el fragmento original aparece exactamente una vez y no toca datos
//     protegidos (encabezados institucionales y curriculares, datos del
//     docente y del grupo);
//   - un dato NUEVO (cifra, fecha o nombre propio que no está en la misma
//     oración del original) necesita respaldo en la evidencia autorizada: una
//     misma oración de un fragmento que contiene el dato y comparte al menos
//     dos palabras de contenido con la corrección (misma regla que
//     validarCitas). Que el dato aparezca en otra parte del material NO es
//     evidencia. La coincidencia es una SEÑAL de respaldo, no una
//     confirmación semántica: nunca se rotula como «comprobado»;
//   - una clave de respuesta solo cambia con validación determinista (cálculo
//     exacto de una operación aritmética) o con respaldo de la evidencia para
//     la pregunta y la opción elegida: elegir una opción existente no prueba
//     que sea la correcta;
//   - sin evasivas: el reemplazo conserva el foco educativo del original (sus
//     palabras de contenido, sin el dato erróneo);
//   - sin URLs, claves ni marcadores; límites de correcciones, longitud,
//     tokens y tiempo.
// Un dato sin respaldo activa UNA búsqueda en el acervo autorizado (sin IA,
// como máximo LIMITES_VERIFICACION.consultasEvidencia consultas en paralelo);
// si sigue sin respaldo se usa la alternativa sin dato que propuso el modelo
// (si no es evasiva) y, si no, el error queda DETECTADO SIN CORREGIR en la
// telemetría. Ante timeout, truncamiento, error de API o JSON inválido, el
// contenido queda intacto. Preparado para explicaciones conversacionales (no
// activado).

import { APIConnectionTimeoutError, APIError, APIUserAbortError } from '@anthropic-ai/sdk'
import { datosVerificables, palabras, raiz } from '@/lib/acervo/citas'
import type { PiezaEvidencia } from '@/lib/acervo/evidencia'
import { auditarReactivos, evaluarReactivo, reactivosDe, tramosDe, ubicar, type Auditoria, type Reactivo, type Seccion } from './reactivos'
import { senalesParaRevision } from '@/lib/acervo/riesgo'
import { contextoDelDocumento, type ContextoEducativo } from '@/lib/acervo/evidencia'
import { createHash } from 'node:crypto'
import { costoEstimadoUsd } from '@/lib/asistente/telemetriaUso'
import { reactivoEnPosicion, zonasDeReactivos } from './reactivos'

export { claveCalculada } from './reactivos'

export const MODELO_VERIFICADOR = 'claude-haiku-5-5'
export const MODELO_VERIFICADOR_REFORZADO = 'claude-sonnet-5-5'
// Tokens de salida por modelo: margen contra el truncamiento (Haiku llegó a
// 1,484 de 1,500 en la evaluación del 2026-12-22).
export const LIMITES_VERIFICACION = {
  correcciones: 8, tiempoMs: 15_000, caracteresEntrada: 24_000, caracteresCorreccion: 600, consultasEvidencia: 3,
  tokensSalida: { 'claude-haiku-5-5': 3000, 'claude-sonnet-5-5': 2000 } as Record<string, number>, tokensSalidaPredeterminado: 3000,
}
// Control de evasivas: proporción mínima del foco del original (palabras de
// contenido sin el dato erróneo) que el reemplazo conserva. «quitaDato»: el
// reemplazo quita un dato del original (más exigente). Configurable.
export const UMBRALES_EVASIVA = { general: 0.5, quitaDato: 0.6, focoMinimo: 2 }

export type TipoCorreccion = 'incorrecta' | 'imprecisa' | 'presuposicion_falsa' | 'incoherencia'
export type Correccion = { original: string; reemplazo: string; tipo: TipoCorreccion; motivo: string; reemplazo_sin_dato?: string; consulta?: string; reactivo?: number }
export type MotivoRechazo = 'no_encontrado' | 'ambiguo' | 'protegido' | 'dato_sin_evidencia' | 'nombre_sin_evidencia' | 'clave_sin_respaldo' | 'clave_incorrecta' | 'calculo_inconsistente' | 'evasiva' | 'contenido_prohibido' | 'limite' | 'longitud' | 'sin_cambio'
export type Rechazo = { correccion: Correccion; motivo: MotivoRechazo }
// Evidencia del verificador: texto libre (sin fuente atribuible) o pieza del acervo.
export type Pieza = { clave: string; texto: string; fuente?: PiezaEvidencia }
// Respaldo de una corrección aplicada: señal determinista, no confirmación semántica.
export type RespaldoCorreccion = { original: string; via: 'evidencia' | 'calculo'; claves: string[]; fuentes: { identidad: string; pagina: number | null }[] }
export type ResultadoVerificacion = {
  estado: 'sin_cambios' | 'corregido' | 'error' | 'omitido'
  modelo: string
  texto: string
  aplicadas: (Correccion & { variante: 'con_dato' | 'sin_dato' })[]
  rechazadas: Rechazo[]
  // Ubicación estructural de cada propuesta (sin contenido): reactivo,
  // sección y resultado, para contrastar detecciones reales.
  detalle: { reactivo: number | null; seccion: Seccion; tipo: TipoCorreccion; resultado: string }[]
  // Validación determinista de los reactivos (sin IA, independiente del modelo).
  auditoria: Auditoria
  respaldos: RespaldoCorreccion[]
  consultas: number
  abstenciones: number
  // razonamiento: solo si la API reporta thinking_tokens (nunca estimado).
  uso: { entrada: number; salida: number; razonamiento?: number }
  ms: number
  motivoError?: string
}
type ClienteMensajes = { messages: { create: (params: never, opciones?: never) => Promise<unknown> } }

// Renglones protegidos: datos institucionales, del grupo y curriculares
// oficiales (fase, campo formativo, contenido, PDA). Nunca se modifican.
const PROTEGIDO = /^\s*(?:[*_#>\-•\s]*)(?:fase|campo formativo|campos formativos|contenido|contenidos|pda|proceso de desarrollo|procesos de desarrollo|eje articulador|ejes articuladores|escuela|docente|maestr[oa]|profesor[a]?|grupo|grado|ciclo escolar|nombre del alumno|nombre|fecha|cct|clave|zona escolar)\b[^:\n]{0,40}:/i
export function renglonesProtegidos(texto: string, extra: readonly string[] = []): string[] {
  return [...texto.split('\n').filter((l) => PROTEGIDO.test(l)).map((l) => l.trim()).filter(Boolean), ...extra.filter((x) => x.trim().length > 3)]
}

const normal = (t: string) => t.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase()
// Palabras comunes que suelen abrir una oración (no son nombres propios):
// artículos, preposiciones, conjunciones, pronombres, demostrativos,
// interrogativos, cuantificadores y verbos y adverbios frecuentes.
const INICIOS_COMUNES = new Set(('el la los las lo un una unos unas al del de en por para con sin sobre entre desde hasta hacia segun durante ante tras ' +
  'y o u e ni pero sino aunque porque pues como cuando donde mientras si ya tambien ademas asimismo incluso solo tampoco no sus su mi tu nuestro nuestra ' +
  'este esta estos estas ese esa esos esas aquel aquella esto eso ello ellos ellas ella nosotros ustedes usted yo se le les nos ' +
  'que quien quienes cual cuales cuanto cuanta cuantos cuantas cuyo cada todo toda todos todas algun alguna algunos algunas varios varias muchos muchas ' +
  'pocos pocas ciertos ciertas otro otra otros otras mismo misma ambos ambas cualquier ningun ninguna demas mas menos muy casi tan tanto tanta ' +
  'es son era eran fue fueron sera seran estan estaba estaban hay habia existe existen puede pueden podria suele suelen debe deben tiene tienen ' +
  'permite permiten ocurre ocurren consiste significa forma forman sirve sirven ayuda ayudan hace hacen produce producen contiene contienen ' +
  'luego despues antes ahora hoy aqui alli asi respuesta pregunta ejemplo nota dato correcto correcta incorrecto incorrecta verdadero falso ' +
  // Verbos frecuentes al inicio de preguntas e instrucciones de un material.
  'sabias sabes recuerdas recuerda conoces imagina imaginemos observa observen piensa piensen considera analiza menciona explica describe identifica ' +
  'escribe responde contesta elige selecciona completa relaciona indica investiga compara dibuja lee subraya encierra une anota calcula resuelve ordena clasifica').split(' '))
const esInicioComun = (w: string) => { const n = normal(w); return INICIOS_COMUNES.has(n) || n.endsWith('mente') }
// Nombres propios: palabras con mayúscula inicial dentro de una oración y,
// al inicio de una oración o renglón, las que no son palabras comunes de
// inicio («Júpiter es…» sí; «Normalmente…», «Los nodos…», «Existen…» no).
export function nombresPropios(t: string): Set<string> {
  const salida = new Set<string>()
  // El contexto previo se mira sin consumirlo: nombres seguidos («Miguel
  // Hidalgo») se detectan todos.
  for (const m of t.matchAll(/(?<![\p{L}\d])\p{Lu}\p{L}{2,}/gu)) {
    const alInicio = /(^|[.!?…\n¿¡(«"])\s*$/.test(t.slice(0, m.index))
    if (alInicio && esInicioComun(m[0])) continue
    salida.add(normal(m[0]))
  }
  return salida
}

const contiene = (oracionNormal: string, dato: string) => /^[a-zñ]/.test(dato) ? new RegExp(`(^|[^a-zñ])${dato}([^a-zñ]|$)`).test(oracionNormal) : oracionNormal.includes(dato)
const oracionesDe = (t: string) => normal(t).replace(/\s+/g, ' ').split(/(?<=[.!?;…])\s+/)
const raices = (t: string) => new Set([...palabras(t)].map(raiz))

export function piezasDe(evidencia: readonly (string | PiezaEvidencia)[]): Pieza[] {
  return evidencia.filter(Boolean).map((e, i) => typeof e === 'string' ? { clave: `T${i + 1}`, texto: e } : { clave: e.clave, texto: `${e.fragmento.encabezado} ${e.fragmento.texto}`, fuente: e })
}

// Respaldo de datos nuevos: cada dato en una misma oración de alguna pieza
// que comparte al menos dos palabras de contenido con la afirmación (sin
// contar el propio dato). Devuelve las piezas usadas o null.
export function respaldoEnEvidencia(afirmacion: string, datos: readonly string[], piezas: readonly Pieza[]): Pieza[] | null {
  const propias = [...raices(afirmacion)]
  const usadas = new Set<Pieza>()
  for (const d of datos) {
    const sinDato = propias.filter((w) => w !== raiz(d))
    const p = piezas.find((x) => oracionesDe(x.texto).some((o) => { if (!contiene(o, d)) return false; const r = raices(o); return sinDato.filter((w) => r.has(w)).length >= 2 }))
    if (!p) return null
    usadas.add(p)
  }
  return [...usadas]
}

// Respaldo conceptual de una clave sin datos: una oración que comparte al
// menos dos palabras con la pregunta y una con la opción (fuera de la pregunta).
function respaldoConceptual(pregunta: string, respuesta: string, piezas: readonly Pieza[]): Pieza[] | null {
  const q = raices(pregunta)
  const r = [...raices(respuesta)].filter((w) => !q.has(w))
  if (!r.length) return null
  const p = piezas.find((x) => oracionesDe(x.texto).some((o) => { const s = raices(o); return [...q].filter((w) => s.has(w)).length >= 2 && r.some((w) => s.has(w)) }))
  return p ? [p] : null
}

// Oración(es) del texto que contienen el fragmento [inicio, fin).
function oracionLocal(texto: string, inicio: number, fin: number): string {
  const antes = texto.slice(0, inicio)
  const a = Math.max(...['.', '!', '?', '…', '\n'].map((s) => antes.lastIndexOf(s))) + 1
  const despues = texto.slice(fin).search(/[.!?…\n]/)
  return texto.slice(a, despues === -1 ? texto.length : fin + despues + 1)
}

// Datos del texto: cifras, fechas y nombres propios (normalizados).
// Las fracciones («3/6», «7/12») son un dato completo aunque sus términos
// tengan un dígito.
const fraccionesDe = (t: string) => [...new Set([...t.matchAll(/(\d+)\s*\/\s*(\d+)/g)].map((m) => `${m[1]}/${m[2]}`))]
const cifrasDe = (t: string) => [...new Set([...datosVerificables(t.replace(/\d+\s*\/\s*\d+/g, ' ')), ...fraccionesDe(t)])]
const datosDe = (t: string) => [...cifrasDe(t), ...nombresPropios(t)]

// Evasiva: el reemplazo pierde el foco educativo del original.
export function esEvasiva(original: string, reemplazo: string): boolean {
  const nr = normal(reemplazo)
  const quitados = datosDe(original).filter((d) => !contiene(nr, d))
  const fuera = new Set(quitados.map(raiz))
  const foco = [...raices(original)].filter((w) => !fuera.has(w))
  if (foco.length < UMBRALES_EVASIVA.focoMinimo) return false
  const conservadas = raices(reemplazo)
  return foco.filter((w) => conservadas.has(w)).length / foco.length < (quitados.length ? UMBRALES_EVASIVA.quitaDato : UMBRALES_EVASIVA.general)
}

export type RegistroControl = { piezas?: Pieza[]; via?: 'evidencia' | 'calculo'; indice?: number; reactivo?: number | null; seccion?: Seccion }

// Posición del fragmento: única en el texto o, si se repite, única dentro del
// reactivo que indicó el modelo (su bloque y su renglón de clave).
function posicionDe(c: Correccion, texto: string, reactivos: Reactivo[]): number | 'no_encontrado' | 'ambiguo' {
  const posiciones: number[] = []
  for (let i = texto.indexOf(c.original); i !== -1; i = texto.indexOf(c.original, i + 1)) posiciones.push(i)
  if (!posiciones.length) return 'no_encontrado'
  if (posiciones.length === 1) return posiciones[0]
  const r = c.reactivo ? reactivos.find((x) => x.numero === c.reactivo) : undefined
  if (!r) return 'ambiguo'
  const dentro = posiciones.filter((i) => tramosDe(r).some(([a, b]) => i >= a && i + c.original.length <= b))
  return dentro.length === 1 ? dentro[0] : 'ambiguo'
}

export function controlar(c: Correccion, texto: string, contexto: { protegidos: string[]; evidencia: string | readonly Pieza[] }, aplicadas: number, registro: RegistroControl = {}): MotivoRechazo | null {
  if (aplicadas >= LIMITES_VERIFICACION.correcciones) return 'limite'
  if (!c.original || c.original.length > LIMITES_VERIFICACION.caracteresCorreccion || c.reemplazo.length > LIMITES_VERIFICACION.caracteresCorreccion) return 'longitud'
  if (c.original.trim() === c.reemplazo.trim()) return 'sin_cambio'
  const reactivos = reactivosDe(texto)
  const posicion = posicionDe(c, texto, reactivos)
  if (typeof posicion !== 'number') { registro.reactivo = c.reactivo || null; return posicion }
  const inicio = posicion
  const fin = inicio + c.original.length
  const lugar = ubicar(reactivos, inicio)
  Object.assign(registro, { indice: inicio, reactivo: lugar.reactivo?.numero ?? (c.reactivo || null), seccion: lugar.seccion })
  for (const p of contexto.protegidos) {
    let i = texto.indexOf(p)
    while (i !== -1) { if (i < fin && inicio < i + p.length) return 'protegido'; i = texto.indexOf(p, i + 1) }
  }
  if (/https?:\/\/|www\.|\[\[|\[[EC]\d{1,2}\]|\]\]/i.test(c.reemplazo)) return 'contenido_prohibido'
  const piezas = typeof contexto.evidencia === 'string' ? piezasDe([contexto.evidencia]) : contexto.evidencia

  // Reactivo verificable (operación exacta): la corrección se juzga por el
  // estado del reactivo antes y después. Nunca puede introducir un problema
  // nuevo; si los reduce, queda validada por cálculo; si no cambia nada
  // verificable, siguen los demás controles (una clave que no mejora se rechaza)
  // con sus números ya validados por el cálculo.
  let numerosValidados = false
  if (lugar.reactivo) {
    const antes = evaluarReactivo(lugar.reactivo)
    if (antes.verificable) {
      const despues = reactivosDe(texto.slice(0, inicio) + c.reemplazo + texto.slice(fin)).find((r) => r.numero === lugar.reactivo!.numero)
      const estado = despues ? evaluarReactivo(despues) : null
      if (!estado?.verificable || estado.problemas.some((p) => !antes.problemas.includes(p))) return 'calculo_inconsistente'
      if (estado.problemas.length < antes.problemas.length) { registro.via = 'calculo'; return [...nombresPropios(c.reemplazo)].some((n) => !contiene(normal(oracionLocal(texto, inicio, fin)), n)) ? 'nombre_sin_evidencia' : null }
      if (lugar.seccion === 'clave' || lugar.seccion === 'respuesta') return 'clave_incorrecta'
      numerosValidados = true
    }
  }

  // Clave o respuesta de un reactivo no verificable por cálculo: elegir una
  // opción existente no basta; se necesita respaldo de la evidencia para la
  // pregunta y la respuesta.
  if (lugar.reactivo && (lugar.seccion === 'clave' || lugar.seccion === 'respuesta')) {
    const nueva = c.reemplazo.replace(/^\s*(?:\d{1,2}\s*[—–\-.):]\s*|(?:[✅✔️☑️]\s*)?(?:respuesta|clave|soluci[oó]n)(?:\s+(?:correcta|esperada))?\s*:\s*)/i, '').trim()
    const letra = nueva.match(/^\(?([a-eA-E])\)?(?:[\s.:]|$)/)?.[1]?.toLowerCase()
    const afirmada = (letra && lugar.reactivo.opciones.get(letra)?.texto) || nueva
    const datos = datosDe(afirmada)
    const r = datos.length ? respaldoEnEvidencia(`${lugar.reactivo.enunciado} ${afirmada}`, datos, piezas) : respaldoConceptual(lugar.reactivo.enunciado, afirmada, piezas)
    if (!r) return 'clave_sin_respaldo'
    Object.assign(registro, { via: 'evidencia', piezas: r })
    return null
  }

  // Evasiva: el reemplazo pierde el foco educativo del original.
  if (esEvasiva(c.original, c.reemplazo)) return 'evasiva'
  // Datos nuevos (fuera de la misma oración del original): solo con respaldo.
  const local = normal(oracionLocal(texto, inicio, fin))
  const cifras = numerosValidados ? [] : cifrasDe(c.reemplazo).filter((d) => !contiene(local, d))
  const nombres = [...nombresPropios(c.reemplazo)].filter((n) => !contiene(local, n))
  if (cifras.length || nombres.length) {
    const r = respaldoEnEvidencia(c.reemplazo, [...cifras, ...nombres], piezas)
    if (!r) return cifras.length && !respaldoEnEvidencia(c.reemplazo, cifras, piezas) ? 'dato_sin_evidencia' : 'nombre_sin_evidencia'
    Object.assign(registro, { via: 'evidencia', piezas: r })
  }
  return null
}

// Salida estructurada nativa (output_config.format): el mismo esquema para
// todos los modelos (Sonnet 5.5 no admite tool_choice forzado).
const ESQUEMA = {
  type: 'object',
  properties: {
    correcciones: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          original: { type: 'string', description: 'Fragmento EXACTO del contenido, copiado carácter por carácter (una oración, cláusula, opción o respuesta).' },
          reemplazo: { type: 'string', description: 'Texto corregido mínimo, en el mismo estilo y extensión.' },
          reemplazo_sin_dato: { type: 'string', description: 'Si el reemplazo introduce una cifra, fecha o nombre nuevo: alternativa correcta SIN ese dato que conserve el propósito educativo. Si no, cadena vacía.' },
          consulta: { type: 'string', description: 'Si el reemplazo introduce un dato nuevo: 2 a 4 palabras para buscar su respaldo (por ejemplo «capital Nayarit Tepic»). Si no, cadena vacía.' },
          tipo: { type: 'string', enum: ['incorrecta', 'imprecisa', 'presuposicion_falsa', 'incoherencia'] },
          motivo: { type: 'string', description: 'Motivo breve (12 palabras como máximo).' },
          reactivo: { type: 'integer', description: 'Número del reactivo al que pertenece el fragmento (su pregunta, opciones o clave); 0 si no pertenece a un reactivo.' },
        },
        required: ['original', 'reemplazo', 'reemplazo_sin_dato', 'consulta', 'tipo', 'motivo', 'reactivo'],
        additionalProperties: false,
      },
    },
    abstenciones: { type: 'array', items: { type: 'string' }, description: 'Afirmaciones dudosas que no puedes confirmar ni corregir con certeza.' },
  },
  required: ['correcciones', 'abstenciones'],
  additionalProperties: false,
}

export function instruccionesVerificador(tipo: 'material' | 'explicacion'): string {
  return [
    `Eres el verificador factual de ${tipo === 'material' ? 'materiales educativos (exámenes, actividades, ejercicios)' : 'explicaciones educativas'} para docentes de educación básica en México. Revisa el contenido completo: afirmaciones, preguntas, opciones, respuestas esperadas y claves.`,
    'Reporta SOLO problemas reales: afirmaciones científica, histórica o técnicamente incorrectas; generalizaciones falsas; reactivos con presuposiciones falsas; incoherencias entre pregunta, opciones y respuesta. No corrijas estilo, redacción, nivel de dificultad ni opiniones pedagógicas. Lo correcto se deja intacto.',
    'Cada corrección: copia el fragmento original EXACTO, indica su número de reactivo (0 si no pertenece a uno) y propone el reemplazo mínimo. En un reactivo con presuposición falsa, reformula la pregunta para que sea verdadera; en una clave de respuesta errónea, corrige solo la clave.',
    'No modifiques encabezados ni datos institucionales, del grupo o del docente, ni el contenido curricular oficial (fase, campo formativo, contenidos, PDA).',
    'Si la corrección necesita una cifra, fecha o nombre que no está en la EVIDENCIA AUTORIZADA, escríbelo en reemplazo, añade en consulta 2 a 4 palabras para buscar su respaldo y en reemplazo_sin_dato una alternativa correcta sin ese dato que conserve el propósito educativo. Nunca sustituyas un dato por una afirmación genérica que pierda lo que se enseña.',
    'Si no puedes confirmar una afirmación (datos locales, de la escuela o de la comunidad, o hechos dudosos), no la corrijas: inclúyela en abstenciones.',
    'No añadas fuentes, enlaces, citas ni referencias. Responde únicamente con el JSON del esquema indicado: correcciones mínimas del contenido revisado y afirmaciones en las que te abstienes por falta de certeza. Motivos de 12 palabras como máximo.',
  ].join('\n')
}

const requiereEvidencia = (m: MotivoRechazo | null) => m === 'dato_sin_evidencia' || m === 'nombre_sin_evidencia' || m === 'clave_sin_respaldo'

// Motivo de una llamada fallida según los tipos reales de error de la SDK
// (sus clases no fijan «name»: se distinguen por instanceof).
// Códigos seguros (nunca el mensaje): límite de uso o presupuesto de la
// cuenta, solicitud incompatible (400 restante), timeout, cancelación y, para
// los demás, el estado HTTP. El truncamiento se distingue por stop_reason.
const LIMITE_DE_USO = /usage limit|spend(?:ing)? limit|credit balance|billing|quota/i
export function motivoErrorApi(e: unknown): string {
  if (e instanceof APIConnectionTimeoutError) return 'timeout'
  if (e instanceof APIUserAbortError) return 'cancelada'
  if (e instanceof APIError) {
    const mensaje = (e.error as { error?: { message?: unknown } } | undefined)?.error?.message
    if (e.status === 429 || ((e.status === 400 || e.status === 402 || e.status === 403) && typeof mensaje === 'string' && LIMITE_DE_USO.test(mensaje))) return 'api:limite_uso'
    if (e.status === 400) return 'api:solicitud_incompatible'
    return e.status ? `api:${e.status}` : 'conexion'
  }
  return `excepcion:${String((e as Error)?.name ?? 'desconocida').slice(0, 30)}`
}
// Una llamada sin «usage» (interrumpida, sin respuesta o con error) no se
// cuenta como gratuita: su facturación es desconocida.
export const facturacionDesconocida = (r: { estado: string; uso: { entrada: number; salida: number } }) => r.estado === 'error' && !r.uso.entrada && !r.uso.salida

export async function verificarContenido(cliente: ClienteMensajes, entrada: { texto: string; tipo: 'material' | 'explicacion'; evidencia?: readonly (string | PiezaEvidencia)[]; buscarEvidencia?: (consulta: string) => Promise<PiezaEvidencia[]>; protegidosExtra?: string[]; senal?: AbortSignal; modelo?: string }): Promise<ResultadoVerificacion> {
  const t0 = Date.now()
  const modelo = entrada.modelo ?? MODELO_VERIFICADOR
  // La validación determinista de los reactivos no depende del modelo: se
  // registra también ante un error técnico.
  const auditoria = auditarReactivos(entrada.texto)
  const base: ResultadoVerificacion = { estado: 'sin_cambios', modelo, texto: entrada.texto, aplicadas: [], rechazadas: [], detalle: [], auditoria, respaldos: [], consultas: 0, abstenciones: 0, uso: { entrada: 0, salida: 0 }, ms: 0 }
  if (!entrada.texto.trim() || entrada.texto.length > LIMITES_VERIFICACION.caracteresEntrada) return { ...base, estado: 'omitido', motivoError: 'longitud', ms: Date.now() - t0 }
  let piezas = piezasDe(entrada.evidencia ?? [])
  const evidencia = (entrada.evidencia ?? []).map((e) => typeof e === 'string' ? e : e.extracto).filter(Boolean).join('\n\n').slice(0, 12_000)
  const protegidos = renglonesProtegidos(entrada.texto, entrada.protegidosExtra)
  type Uso = { input_tokens?: number; output_tokens?: number; output_tokens_details?: { thinking_tokens?: unknown } | null }
  let respuesta: { content?: { type: string; text?: string }[]; stop_reason?: string; usage?: Uso }
  try {
    respuesta = await cliente.messages.create({
      model: modelo,
      max_tokens: LIMITES_VERIFICACION.tokensSalida[modelo] ?? LIMITES_VERIFICACION.tokensSalidaPredeterminado,
      system: instruccionesVerificador(entrada.tipo),
      output_config: { format: { type: 'json_schema', schema: ESQUEMA } },
      messages: [{ role: 'user', content: `${evidencia ? `EVIDENCIA AUTORIZADA (fragmentos verificados del acervo):\n${evidencia}\n\n` : 'EVIDENCIA AUTORIZADA: ninguna en este turno.\n\n'}DATOS PROTEGIDOS (no modificar):\n${protegidos.join('\n') || '—'}\n\nCONTENIDO A REVISAR:\n<<<\n${entrada.texto}\n>>>` }],
    } as never, { timeout: LIMITES_VERIFICACION.tiempoMs, maxRetries: 0, ...(entrada.senal ? { signal: entrada.senal } : {}) } as never) as typeof respuesta
  } catch (e) {
    return { ...base, estado: 'error', motivoError: motivoErrorApi(e), ms: Date.now() - t0 }
  }
  const razonamiento = respuesta.usage?.output_tokens_details?.thinking_tokens
  const uso = { entrada: respuesta.usage?.input_tokens ?? 0, salida: respuesta.usage?.output_tokens ?? 0, ...(typeof razonamiento === 'number' ? { razonamiento } : {}) }
  // Truncamiento o negativa: nada se aplica (un JSON parcial no es confiable).
  if (respuesta.stop_reason === 'max_tokens') return { ...base, estado: 'error', motivoError: 'truncado', uso, ms: Date.now() - t0 }
  if (respuesta.stop_reason === 'refusal') return { ...base, estado: 'error', motivoError: 'negativa', uso, ms: Date.now() - t0 }
  let datos: { correcciones?: unknown; abstenciones?: unknown } | undefined
  try { datos = JSON.parse(respuesta.content?.find((b) => b.type === 'text')?.text ?? '') } catch { datos = undefined }
  if (!datos || !Array.isArray(datos.correcciones) || !Array.isArray(datos.abstenciones)) return { ...base, estado: 'error', motivoError: 'json_invalido', uso, ms: Date.now() - t0 }
  const texto0 = (v: unknown) => typeof v === 'string' ? v : ''
  const propuestas: Correccion[] = datos.correcciones.filter((c): c is Correccion => !!c && typeof c === 'object' && typeof (c as Correccion).original === 'string' && typeof (c as Correccion).reemplazo === 'string' && ['incorrecta', 'imprecisa', 'presuposicion_falsa', 'incoherencia'].includes((c as Correccion).tipo))
    .map((c) => ({ ...c, motivo: texto0(c.motivo), reemplazo_sin_dato: texto0(c.reemplazo_sin_dato).trim(), consulta: texto0(c.consulta).trim(), reactivo: Number.isInteger(c.reactivo) && c.reactivo! > 0 && c.reactivo! < 100 ? c.reactivo : 0 }))

  // Evidencia bajo demanda (sin IA): solo para correcciones cuyo dato no
  // tiene respaldo; consultas distintas, en paralelo y con tope.
  let consultas = 0
  if (entrada.buscarEvidencia) {
    const pendientes = [...new Set(propuestas.filter((c) => c.consulta && requiereEvidencia(controlar(c, entrada.texto, { protegidos, evidencia: piezas }, 0))).map((c) => c.consulta!))].slice(0, LIMITES_VERIFICACION.consultasEvidencia)
    if (pendientes.length) {
      consultas = pendientes.length
      const vistos = new Set(piezas.map((p) => p.fuente?.fragmento.fragmento_id).filter((x) => x != null))
      const nuevas = (await Promise.allSettled(pendientes.map((x) => entrada.buscarEvidencia!(x)))).flatMap((r) => (r.status === 'fulfilled' ? r.value : []))
        .filter((p) => !vistos.has(p.fragmento.fragmento_id) && (vistos.add(p.fragmento.fragmento_id), true))
      piezas = [...piezas, ...piezasDe(nuevas).map((p, i) => ({ ...p, clave: `R${i + 1}` }))]
    }
  }

  let texto = entrada.texto
  const aplicadas: ResultadoVerificacion['aplicadas'] = []
  const rechazadas: Rechazo[] = []
  const respaldos: RespaldoCorreccion[] = []
  const detalle: ResultadoVerificacion['detalle'] = []
  for (const c of propuestas) {
    let registro: RegistroControl = {}
    let motivo = controlar(c, texto, { protegidos, evidencia: piezas }, aplicadas.length, registro)
    let usada: Correccion & { variante: 'con_dato' | 'sin_dato' } = { ...c, variante: 'con_dato' }
    // Sin respaldo para el dato: alternativa sin dato (también controlada, incluida la evasiva).
    if (requiereEvidencia(motivo) && c.reemplazo_sin_dato && registro.seccion !== 'clave' && registro.seccion !== 'respuesta') {
      const alterna = { ...c, reemplazo: c.reemplazo_sin_dato }
      const registroAlterno: RegistroControl = {}
      if (!controlar(alterna, texto, { protegidos, evidencia: piezas }, aplicadas.length, registroAlterno)) { motivo = null; usada = { ...alterna, variante: 'sin_dato' }; registro = registroAlterno }
    }
    detalle.push({ reactivo: registro.reactivo ?? null, seccion: registro.seccion ?? 'texto', tipo: c.tipo, resultado: motivo ?? (registro.via === 'calculo' ? 'aceptada_calculo' : 'aceptada') })
    if (motivo) { rechazadas.push({ correccion: c, motivo }); continue }
    // Se aplica en la posición resuelta (única, o única dentro de su reactivo).
    const i = registro.indice ?? texto.indexOf(usada.original)
    texto = texto.slice(0, i) + usada.reemplazo + texto.slice(i + usada.original.length)
    aplicadas.push(usada)
    if (registro.via) respaldos.push({ original: c.original, via: registro.via, claves: (registro.piezas ?? []).map((p) => p.clave), fuentes: (registro.piezas ?? []).filter((p) => p.fuente).map((p) => ({ identidad: p.fuente!.fragmento.identidad, pagina: p.fuente!.fragmento.pagina })) })
  }
  // Integridad final: los datos protegidos siguen intactos; si no, nada se aplica.
  if (protegidos.some((p) => !texto.includes(p))) return { ...base, estado: 'error', motivoError: 'integridad', detalle, uso, consultas, ms: Date.now() - t0 }
  return { estado: aplicadas.length ? 'corregido' : 'sin_cambios', modelo, texto, aplicadas, rechazadas, detalle, auditoria, respaldos, consultas, abstenciones: datos.abstenciones.length, uso, ms: Date.now() - t0 }
}

// Validación determinista: reactivos, verificables, problemas por reactivo y
// cuántos de esos reactivos también tocó alguna propuesta del modelo.
export function lineaAuditoria(r: Pick<ResultadoVerificacion, 'auditoria' | 'detalle'>): string {
  const a = r.auditoria
  const conProblema = [...new Set(a.problemas.map((p) => p.numero))]
  const tocados = new Set(r.detalle.map((d) => d.reactivo).filter((n): n is number => n !== null))
  return `deterministico=reactivos:${a.reactivos},verificables:${a.verificables},problemas:${a.problemas.map((p) => `r${p.numero}.${p.problema}`).join('|') || '-'},coinciden:${conProblema.filter((n) => tocados.has(n)).length}/${conProblema.length},operaciones:${a.operaciones.verificadas}/${a.operaciones.incorrectas},calidad:${a.calidad.join('|') || '-'},material:${a.material.join('|') || '-'}${a.rubrica ? `,rubrica:${a.rubrica.criterios}c.${a.rubrica.minimo}-${a.rubrica.maximo}` : ''}`
}

// Telemetría compacta (solo conteos y tipos; nunca contenido). sin_corregir:
// errores detectados que no se corrigieron, por motivo.
export function lineaVerificacion(r: ResultadoVerificacion, ruta: string, seleccion?: { regla: string; respaldoTecnico?: boolean }): string {
  const cuenta = (xs: string[]) => Object.entries(xs.reduce<Record<string, number>>((a, k) => ({ ...a, [k]: (a[k] ?? 0) + 1 }), {})).map(([k, v]) => `${k}:${v}`).join(',') || '-'
  return `[VERIFICACION] ruta=${ruta} modelo=${r.modelo}${seleccion ? ` regla=${seleccion.regla}${seleccion.respaldoTecnico ? ' respaldo_tecnico=si' : ''}` : ''} estado=${r.estado}${r.motivoError ? ` motivo=${r.motivoError}` : ''} propuestas=${r.aplicadas.length + r.rechazadas.length} aplicadas=${r.aplicadas.length} tipos=${cuenta(r.aplicadas.map((c) => c.tipo))} sin_dato=${r.aplicadas.filter((c) => c.variante === 'sin_dato').length} respaldos=${r.respaldos.length} consultas=${r.consultas} sin_corregir=${r.rechazadas.length} motivos=${cuenta(r.rechazadas.map((x) => x.motivo))} tipos_sin_corregir=${cuenta(r.rechazadas.map((x) => x.correccion.tipo))} abstenciones=${r.abstenciones} detalle=${r.detalle.slice(0, LIMITES_VERIFICACION.correcciones + 4).map((d) => `${d.reactivo ? `r${d.reactivo}` : '-'}.${d.seccion}.${d.tipo}.${d.resultado}`).join(';') || '-'} ${lineaAuditoria(r)} entrada=${r.uso.entrada} salida=${r.uso.salida}${r.uso.razonamiento !== undefined ? ` razonamiento=${r.uso.razonamiento}` : ''} ms=${r.ms}`
}


// =====================================================================
// V4: revisión SEMÁNTICA por reactivo (interruptor CORRECCION_SEMANTICA).
// Una sola llamada por material (Sonnet 5.5, esfuerzo bajo), que SUSTITUYE
// a la observación cuando se ejecuta. Revisión estructurada: cada reactivo
// con su enunciado, opciones, respuesta, explicación, precisión conceptual,
// adecuación al grado y ambigüedad, orientada por señales deterministas
// (riesgo.ts) que NO son errores. Corre DESPUÉS de la entrega (observación
// en after()) y NUNCA modifica el material ni crea residuales visibles: la
// clasificación del modelo no prueba un error (ronda 8: su único aviso fue
// un falso positivo). Sus hallazgos solo se registran como metadatos
// (reactivo, parte, gravedad, tipo, ubicación y huella del fragmento).
// En una edición se revisan solo los reactivos nuevos o cambiados cuando la
// correspondencia es inequívoca (alcanceDeRevision).
// Las correcciones respaldadas por documentos quedan fuera de este alcance.
// Ante falla, límite de tiempo o respuesta inválida: sin reintento, sin
// residuales inventados y sin declarar revisada la semántica.
// =====================================================================
export const semanticaActiva = (env = process.env) => env.CORRECCION_SEMANTICA === '1'
export const MODELO_SEMANTICO = 'claude-sonnet-5-5'
export const LIMITES_SEMANTICA = { tiempoMs: 20_000, tokensSalida: 4_000, esfuerzo: 'low' as const, caracteresEntrada: 24_000 }

const ESTADO_ASPECTO = { type: 'string', enum: ['ok', 'problema', 'no_aplica'] }
const HALLAZGO_SEMANTICO = {
  type: 'object',
  properties: {
    parte: { type: 'string', enum: ['enunciado', 'opcion', 'respuesta', 'explicacion', 'texto'] },
    gravedad: { type: 'string', enum: ['error_objetivo', 'imprecision_relevante', 'simplificacion_aceptable'] },
    tipo: { type: 'string', enum: ['concepto_incorrecto', 'terminos_confundidos', 'generalizacion_indebida', 'presuposicion_falsa', 'requisito_o_causa_falsa', 'fuera_de_tema_o_grado', 'ambiguedad', 'error_de_escritura', 'otro'] },
    fragmento: { type: 'string', description: 'Fragmento EXACTO del material, copiado carácter por carácter.' },
    reemplazo: { type: 'string', description: 'Reemplazo mínimo sugerido; cadena vacía si es simplificación aceptable.' },
    respaldo: { type: 'string', enum: ['documental', 'conocimiento_general', 'juicio'] },
    motivo: { type: 'string', description: 'Motivo breve (15 palabras como máximo).' },
  },
  required: ['parte', 'gravedad', 'tipo', 'fragmento', 'reemplazo', 'respaldo', 'motivo'],
  additionalProperties: false,
}
const ESQUEMA_SEMANTICO = {
  type: 'object',
  properties: {
    reactivos: { type: 'array', items: { type: 'object', properties: {
      numero: { type: 'integer' },
      veredicto: { type: 'string', enum: ['correcto', 'con_observaciones', 'incorrecto'] },
      revisado: { type: 'object', properties: { enunciado: ESTADO_ASPECTO, opciones: ESTADO_ASPECTO, respuesta: ESTADO_ASPECTO, explicacion: ESTADO_ASPECTO, precision_conceptual: ESTADO_ASPECTO, adecuacion_grado: ESTADO_ASPECTO, ambiguedad: ESTADO_ASPECTO }, required: ['enunciado', 'opciones', 'respuesta', 'explicacion', 'precision_conceptual', 'adecuacion_grado', 'ambiguedad'], additionalProperties: false },
      hallazgos: { type: 'array', items: HALLAZGO_SEMANTICO },
    }, required: ['numero', 'veredicto', 'revisado', 'hallazgos'], additionalProperties: false } },
    generales: { type: 'array', items: HALLAZGO_SEMANTICO, description: 'Hallazgos fuera de los reactivos (encabezado, propósito, puntaje).' },
  },
  required: ['reactivos', 'generales'],
  additionalProperties: false,
}
export function instruccionesSemanticas(): string {
  return [
    'Eres revisor científico y pedagógico de materiales educativos para educación básica en México (cualquier nivel, campo formativo o asignatura). Revisa CADA reactivo, uno por uno y sin omitir ninguno (incluye su clave y su explicación aunque estén en otra sección).',
    'En cada reactivo evalúa: enunciado, opciones, respuesta marcada, explicación, precisión conceptual, adecuación al grado indicado, y ambigüedad o generalizaciones indebidas.',
    'Clasifica cada hallazgo: error_objetivo (afirmación falsa o respuesta equivocada); imprecision_relevante (induce un concepto equivocado, confunde términos cercanos o generaliza indebidamente); simplificacion_aceptable (simplificación habitual y válida para el grado: no la corrijas, reemplazo vacío).',
    'No corrijas estilo ni redacción. Copia el fragmento EXACTO y propone el reemplazo mínimo que conserve el propósito, el nivel y la respuesta correcta cuando sea posible.',
    'respaldo: «documental» solo si se te entregó un documento que lo respalda (en esta revisión no hay documentos); «conocimiento_general» si es un hecho establecido; «juicio» si es tu criterio.',
    'Recibirás SEÑALES automáticas: oraciones con generalizaciones, relaciones causales, condiciones necesarias, afirmaciones absolutas, definiciones o equivalencias entre términos, y comparaciones. Son una orientación, NO errores: la mayoría serán correctas. En cada una comprueba si lo afirmado vale en general o solo en ciertos casos, si la causa o la condición es real y necesaria, si dos términos cercanos se confunden y si la definición es exacta.',
    'Si un reactivo no tiene problemas, márcalo «correcto» sin hallazgos. Responde solo con el JSON del esquema.',
  ].join('\n')
}

export type HallazgoRegistrado = { reactivo: number | null; parte: string; gravedad: string; tipo: string; respaldo: string; ubicado: boolean; huella: string }
export type ResultadoSemantico = {
  estado: 'revisado' | 'error' | 'omitido'
  motivoError?: string
  revisados: number
  total: number
  hallazgos: HallazgoRegistrado[]
  // Errores objetivos ubicados en su reactivo (solo telemetría; no son avisos).
  objetivosUbicados: number
  // Reactivos que el modelo SÍ respondió (base de la constancia de revisión).
  numerosRevisados: number[]
  alcance: 'completo' | 'incremental'
  senales: number
  uso: { entrada: number; salida: number }
  costoUsd: number | null
  ms: number
}

const contextoTexto = (c: ContextoEducativo | null | undefined) => (c && (c.nivel || c.fase) ? [c.nivel, c.grado ? `${c.grado}°` : '', c.fase ? `fase ${c.fase}` : ''].filter(Boolean).join(' · ') : 'no indicado')

export async function verificarSemantico(cliente: ClienteMensajes, entrada: { texto: string; contexto?: ContextoEducativo | null; senal?: AbortSignal; reactivos?: number[] }): Promise<ResultadoSemantico> {
  const t0 = Date.now()
  // Incremental: solo los reactivos indicados (con el encabezado del material).
  const texto = entrada.reactivos ? textoReducido(entrada.texto, entrada.reactivos) : entrada.texto
  const alcance = entrada.reactivos ? 'incremental' as const : 'completo' as const
  const zonas = zonasDeReactivos(texto)
  const numeros = [...new Set(reactivosDe(texto).map((r) => r.numero))]
  const base: ResultadoSemantico = { estado: 'omitido', revisados: 0, total: numeros.length, hallazgos: [], objetivosUbicados: 0, numerosRevisados: [], alcance, senales: 0, uso: { entrada: 0, salida: 0 }, costoUsd: 0, ms: 0 }
  if (!numeros.length || texto.length > LIMITES_SEMANTICA.caracteresEntrada) return { ...base, motivoError: !numeros.length ? 'sin_reactivos' : 'longitud', ms: Date.now() - t0 }
  const porNumero = numeros.map((n) => ({ numero: n, texto: zonas.filter((z) => z.numero === n).map((z) => texto.slice(z.inicio, z.fin)).join('\n') }))
  const senales = senalesParaRevision(porNumero)
  const conteoSenales = senales ? senales.split('\n').length : 0
  type Respuesta = { content?: { type: string; text?: string }[]; stop_reason?: string; usage?: { input_tokens?: number; output_tokens?: number } }
  let respuesta: Respuesta
  try {
    respuesta = await cliente.messages.create({
      model: MODELO_SEMANTICO,
      max_tokens: LIMITES_SEMANTICA.tokensSalida,
      system: instruccionesSemanticas(),
      output_config: { effort: LIMITES_SEMANTICA.esfuerzo, format: { type: 'json_schema', schema: ESQUEMA_SEMANTICO } },
      messages: [{ role: 'user', content: `CONTEXTO: ${contextoTexto(entrada.contexto)}\n\nMATERIAL:\n<<<\n${texto}\n>>>\n\nSEÑALES (orientación, no errores):\n${senales || '—'}` }],
    } as never, { timeout: LIMITES_SEMANTICA.tiempoMs, maxRetries: 0, ...(entrada.senal ? { signal: entrada.senal } : {}) } as never) as Respuesta
  } catch (e) {
    // Sin uso reportado: costo desconocido (nunca cero) y sin residuales.
    return { ...base, estado: 'error', motivoError: motivoErrorApi(e), senales: conteoSenales, costoUsd: null, ms: Date.now() - t0 }
  }
  const uso = { entrada: respuesta.usage?.input_tokens ?? 0, salida: respuesta.usage?.output_tokens ?? 0 }
  const costoUsd = respuesta.usage ? costoEstimadoUsd(MODELO_SEMANTICO, { entrada: uso.entrada, salida: uso.salida, cacheEscritura: 0, cacheEscritura1h: 0, cacheLectura: 0, busquedas: 0 }) : null
  const fallo = (motivo: string): ResultadoSemantico => ({ ...base, estado: 'error', motivoError: motivo, senales: conteoSenales, uso, costoUsd, ms: Date.now() - t0 })
  if (respuesta.stop_reason === 'max_tokens') return fallo('truncado')
  if (respuesta.stop_reason === 'refusal') return fallo('negativa')
  let datos: { reactivos?: unknown; generales?: unknown } | undefined
  try { datos = JSON.parse(respuesta.content?.find((b) => b.type === 'text')?.text ?? '') } catch { datos = undefined }
  if (!datos || !Array.isArray(datos.reactivos) || !Array.isArray(datos.generales)) return fallo('json_invalido')
  type H = { parte?: unknown; gravedad?: unknown; tipo?: unknown; fragmento?: unknown; respaldo?: unknown }
  const valido = (h: H) => !!h && typeof h.fragmento === 'string' && ['error_objetivo', 'imprecision_relevante', 'simplificacion_aceptable'].includes(String(h.gravedad))
  // Ubicación: el fragmento debe existir TAL CUAL dentro de la zona del
  // reactivo indicado (o, para los generales, fuera de toda zona).
  const ubicarFragmento = (fragmento: string, reactivo: number | null): boolean => {
    const f = fragmento.trim()
    if (f.length < 3) return false
    for (let i = texto.indexOf(f); i !== -1; i = texto.indexOf(f, i + 1)) if (reactivoEnPosicion(zonas, i) === reactivo) return true
    return false
  }
  const revisados = new Set<number>()
  const hallazgos: HallazgoRegistrado[] = []
  const registrar = (h: H, reactivo: number | null) => {
    if (!valido(h)) return
    const ubicado = ubicarFragmento(String(h.fragmento), reactivo)
    // Huella del fragmento (sin su texto) para auditar casos como R10.
    const huella = createHash('sha256').update(String(h.fragmento).trim()).digest('hex').slice(0, 10)
    hallazgos.push({ reactivo, parte: String(h.parte ?? ''), gravedad: String(h.gravedad), tipo: String(h.tipo ?? ''), respaldo: String(h.respaldo ?? ''), ubicado, huella })
  }
  for (const r of datos.reactivos as { numero?: unknown; hallazgos?: unknown }[]) {
    const n = Number(r?.numero)
    if (!numeros.includes(n)) continue
    revisados.add(n)
    for (const h of Array.isArray(r.hallazgos) ? r.hallazgos as H[] : []) registrar(h, n)
  }
  for (const h of datos.generales as H[]) registrar(h, null)
  return { estado: 'revisado', revisados: revisados.size, total: numeros.length, hallazgos, objetivosUbicados: hallazgos.filter((h) => h.gravedad === 'error_objetivo' && h.ubicado).length, numerosRevisados: [...revisados].sort((a, b) => a - b), alcance, senales: conteoSenales, uso, costoUsd, ms: Date.now() - t0 }
}

// Telemetría sin contenido (sin fragmentos, opciones ni reemplazos).
// revision: completa | parcial (no respondió todos los reactivos del alcance)
// | omitida | fallida. Nunca «validada».
export const revisionDe = (r: Pick<ResultadoSemantico, 'estado' | 'revisados' | 'total'>) => (r.estado === 'error' ? 'fallida' : r.estado === 'omitido' ? 'omitida' : r.revisados < r.total ? 'parcial' : 'completa')
export function lineaSemantica(r: ResultadoSemantico, ruta: string, totalMaterial?: number): string {
  const cuenta = (g: string) => r.hallazgos.filter((h) => h.gravedad === g).length
  const detalle = r.hallazgos.map((h) => `${h.reactivo ? `r${h.reactivo}` : '-'}.${h.parte}.${h.gravedad}.${h.tipo}.${h.ubicado ? 'ubicado' : 'no_ubicado'}.${h.huella}`).join(';') || '-'
  return `[SEMANTICA] ruta=${ruta} revision=${revisionDe(r)} estado=${r.estado}${r.motivoError ? ` motivo=${r.motivoError}` : ''} alcance=${r.alcance}${r.alcance === 'incremental' && totalMaterial ? `:${r.total}/${totalMaterial}` : ''} modelo=${MODELO_SEMANTICO} esfuerzo=${LIMITES_SEMANTICA.esfuerzo} revisados=${r.revisados}/${r.total} hallazgos=objetivo:${cuenta('error_objetivo')},imprecision:${cuenta('imprecision_relevante')},aceptable:${cuenta('simplificacion_aceptable')} no_ubicados=${r.hallazgos.filter((h) => !h.ubicado).length} objetivos_ubicados=${r.objetivosUbicados} avisos=0 semantica_validada=0 respaldo_documental=0 senales=${r.senales} detalle=${detalle} entrada=${r.uso.entrada} salida=${r.uso.salida} ms=${r.ms} costo_usd=${r.costoUsd ?? 'desconocido'}`
}

// ---------- Alcance incremental de la revisión (ediciones) ----------
// Texto de una zona de reactivo completa (bloque + explicación en la clave).
const zonaDe = (texto: string, zonas: ReturnType<typeof zonasDeReactivos>, n: number) => zonas.filter((z) => z.numero === n).map((z) => texto.slice(z.inicio, z.fin).trim()).join('\n')
const preambuloDe = (texto: string) => { const r = reactivosDe(texto)[0]; return r ? texto.slice(0, r.inicio).trim() : texto.trim() }
// Huella de revisión de un reactivo: su zona completa + el encabezado del
// material + el contexto canónico. Un reactivo idéntico solo se omite si hay
// CONSTANCIA de que esta misma huella ya se revisó (revisión respondida, no
// omitida, fallida ni ausente); otro contexto o encabezado es otra huella.
export function huellaRevision(texto: string, numero: number, contexto: ContextoEducativo | null | undefined): string {
  const c = contextoDelDocumento(texto)
  const clave = [preambuloDe(texto), `${contexto?.nivel ?? '-'}|${contexto?.grado ?? '-'}|${contexto?.fase ?? '-'}`, `${c?.nivel ?? '-'}|${c?.grado ?? '-'}|${c?.fase ?? '-'}`, zonaDe(texto, zonasDeReactivos(texto), numero)].join('\n\u0000')
  return createHash('sha256').update(clave).digest('hex')
}
// completo: no hay snapshot, cambió el encabezado (grado, propósito,
// instrucciones…), el contexto, o la correspondencia no es inequívoca
// (numeración repetida, reactivos quitados o renumerados).
// incremental: los nuevos, los cambiados y los idénticos SIN constancia de
// revisión (revisado); sin_cambios: todos idénticos y con constancia.
export function alcanceDeRevision(anterior: string | null | undefined, nuevo: string, revisado: (numero: number) => boolean = () => false): { modo: 'completo' } | { modo: 'incremental'; reactivos: number[] } | { modo: 'sin_cambios' } {
  if (!anterior) return { modo: 'completo' }
  const na = reactivosDe(anterior).map((r) => r.numero)
  const nn = reactivosDe(nuevo).map((r) => r.numero)
  if (!na.length || new Set(na).size !== na.length || new Set(nn).size !== nn.length || na.some((n) => !nn.includes(n))) return { modo: 'completo' }
  if (preambuloDe(anterior) !== preambuloDe(nuevo)) return { modo: 'completo' }
  const ca = contextoDelDocumento(anterior)
  const cn = contextoDelDocumento(nuevo)
  if ((ca?.fase ?? null) !== (cn?.fase ?? null) || (ca?.grado ?? null) !== (cn?.grado ?? null) || (ca?.nivel ?? null) !== (cn?.nivel ?? null)) return { modo: 'completo' }
  const za = zonasDeReactivos(anterior)
  const zn = zonasDeReactivos(nuevo)
  const pendientes = nn.filter((n) => !na.includes(n) || zonaDe(anterior, za, n) !== zonaDe(nuevo, zn, n) || !revisado(n))
  if (!pendientes.length) return { modo: 'sin_cambios' }
  return pendientes.length === nn.length ? { modo: 'completo' } : { modo: 'incremental', reactivos: pendientes }
}
// Encabezado del material + solo los reactivos indicados (con su explicación).
export function textoReducido(texto: string, numeros: number[]): string {
  const zonas = zonasDeReactivos(texto)
  const reactivos = reactivosDe(texto).filter((r) => numeros.includes(r.numero))
  const bloques = reactivos.map((r) => texto.slice(r.inicio, r.fin).trim())
  const claves = zonas.filter((z) => numeros.includes(z.numero) && !reactivos.some((r) => r.inicio === z.inicio)).map((z) => texto.slice(z.inicio, z.fin).trim())
  return [preambuloDe(texto), ...bloques, ...(claves.length ? ['🔑 CLAVE DE RESPUESTAS', ...claves] : [])].join('\n\n')
}
