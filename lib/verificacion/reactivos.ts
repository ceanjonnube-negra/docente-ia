// lib/verificacion/reactivos.ts
//
// Estructura de los reactivos de un material y su validación determinista
// (sin IA), para cualquier tema: el análisis solo depende de la FORMA de los
// materiales de Docente IA, nunca de su contenido.
//   - Reactivos: renglones numerados («1. …», «2) …») con sus opciones
//     («a) …», «(b) …», «C) …»), su respuesta en línea («Respuesta: …»,
//     «Respuesta correcta: b)», «✅ Clave: …») y, si existe, su renglón en
//     una sección final de claves («🔑 RESPUESTAS CORRECTAS» → «5 — c) 7/12»).
//     Cada parte conserva su posición en el texto (ubicación de propuestas).
//   - Validación exacta (aritmética racional: enteros, decimales y
//     fracciones; + − × ÷) cuando el enunciado contiene una operación:
//     opciones correctas (una, varias o ninguna), clave, respuesta abierta y
//     procedimiento encadenado («3/4 = 6/8, entonces 6/8 − 1/8 = 5/8»).
//   - Lo que no se puede interpretar con certeza es NO VERIFICABLE: nunca se
//     da por correcto.
//   - Alcances distintos: «verificable» = la respuesta del reactivo se
//     comprueba contra su enunciado (directo: la operación está en el
//     enunciado; inverso: el enunciado da el resultado y las opciones son
//     operaciones). «Operaciones» = solo la aritmética explícita escrita en
//     soluciones y explicaciones («Operación: 20 + 10 + 20 + 10 = 60»): que
//     sea correcta NO prueba que represente bien el problema planteado.
//   - Observaciones de calidad (no errores matemáticos): distribución de
//     claves. Coherencia del material: puntajes y escalas de rúbricas.

type Q = [number, number]
const mcd = (a: number, b: number): number => (b ? mcd(b, a % b) : Math.abs(a) || 1)
const q = (n: number, d: number): Q => { const g = mcd(n, d) * Math.sign(d); return [n / g, d / g] }
export const iguales = (a: Q | null, b: Q | null) => !!a && !!b && a[0] === b[0] && a[1] === b[1]

// Notación tipográfica → operadores internos: − → «-»; × y · → «*»; «x» entre
// números → «*»; ÷ se conserva como división. Los dos puntos solo son división
// entre números con espacio a ambos lados («6 : 3»); pegados al texto
// («Simplificando entre 3: 6 ÷ 3») son puntuación y nunca forman parte de una
// expresión.
const plano = (t: string) => t.replace(/[−–]/g, '-').replace(/[×·]/g, '*').replace(/\u00a0|\u202f/g, ' ')
  .replace(/([\d)])\s+x\s+([\d(])/gi, '$1 * $2').replace(/([\d)])\s+:\s+([\d(])/g, '$1 ÷ $2')
// Paréntesis con letras = aclaración («(equivalente a 1/2)»), se quita; con
// solo números y operadores = agrupación, se conserva.
const sinAclaraciones = (t: string) => t.replace(/\([^)]*\p{L}[^)]*\)/gu, ' ')

export function racional(s: string): Q | null {
  const t = plano(s).trim().replace(/\s+/g, ' ')
  let m = t.match(/^(-?\d+) (\d+)\/(\d+)$/) // número mixto «1 1/2»
  if (m && Number(m[3])) { const [n, d] = [Number(m[2]), Number(m[3])]; const e = Number(m[1]); return q(e * d + Math.sign(e || 1) * n, d) }
  m = t.match(/^(-?\d+)\s*\/\s*(\d+)$/)
  if (m) return Number(m[2]) ? q(Number(m[1]), Number(m[2])) : null
  m = t.replace(',', '.').match(/^-?\d+(?:\.(\d+))?$/)
  if (!m) return null
  const e = 10 ** (m[1]?.length ?? 0)
  return q(Math.round(Number(t.replace(',', '.')) * e), e)
}

// Expresión aritmética exacta por descenso recursivo (sin eval): + − con
// menor precedencia que × ÷, paréntesis y signo negativo. Las fracciones
// «a/b» son un solo número. null si no es una expresión completa con al
// menos un operador.
export function evaluar(expr: string): Q | null {
  const t = plano(expr).trim()
  if (!/^[\d\s.,/+*÷()-]+$/.test(t)) return null
  const fichas = t.match(/\d+\s*\/\s*\d+|\d+(?:[.,]\d+)?|[-+*÷()]/g) ?? []
  if (fichas.join('') !== t.replace(/\s+/g, '') || !fichas.some((f, i) => i > 0 && /^[-+*÷]$/.test(f))) return null
  let i = 0
  const suma = (): Q | null => {
    let v = producto()
    while (v && (fichas[i] === '+' || fichas[i] === '-')) { const op = fichas[i++]; const w = producto(); if (!w) return null; v = q(v[0] * w[1] + (op === '-' ? -1 : 1) * w[0] * v[1], v[1] * w[1]) }
    return v
  }
  const producto = (): Q | null => {
    let v = factor()
    while (v && (fichas[i] === '*' || fichas[i] === '÷')) { const op = fichas[i++]; const w = factor(); if (!w) return null; if (op === '÷' && !w[0]) return null; v = op === '*' ? q(v[0] * w[0], v[1] * w[1]) : q(v[0] * w[1], v[1] * w[0]) }
    return v
  }
  const factor = (): Q | null => {
    const f = fichas[i]
    if (f === '-') { i++; const v = factor(); return v ? q(-v[0], v[1]) : null }
    if (f === '(') { i++; const v = suma(); if (fichas[i] !== ')') return null; i++; return v }
    if (f && /^\d/.test(f)) { i++; return racional(f) }
    return null
  }
  const v = suma()
  return v && i === fichas.length ? v : null
}

// Operación del enunciado (la más larga que se pueda evaluar), sin la
// numeración del reactivo.
const CANDIDATA = /[\d(][\d\s.,/+*÷()-]*[\d)]/g
export function operacionDe(enunciado: string): Q | null {
  const sin = plano(sinAclaraciones(enunciado.replace(/^\s*\d{1,2}\s*[.)]\s*/, '')))
  const candidatas = (sin.match(CANDIDATA) ?? []).filter((c) => /[\d)]\s*[-+*÷]\s*[\d(]/.test(c)).sort((x, y) => y.length - x.length)
  for (const c of candidatas) { const v = evaluar(c); if (v) return v }
  return null
}

// Valor de una opción o respuesta: el número que la forma (sin aclaraciones
// entre paréntesis ni signos finales). null si no es solo un número.
export function valorDe(texto: string, unidad = ''): Q | null {
  let t = sinAclaraciones(texto).replace(/[.;,]\s*$/, '').trim()
  if (unidad && normal(t).endsWith(` ${unidad}`)) t = t.slice(0, t.length - unidad.length).trim()
  return racional(t) ?? evaluar(t)
}
const normal = (t: string) => t.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase()
// Unidad común a todas las opciones («60 metros», «3/8 de taza»…), si la hay.
export function unidadComun(textos: string[]): string {
  const sufijos = textos.map((t) => normal(sinAclaraciones(t).trim().replace(/[.;,]$/, '')).match(/[\d)]\s+([^\d()]+?)$/)?.[1]?.trim() ?? null)
  return sufijos.length && sufijos.every((u) => u && u === sufijos[0]) ? sufijos[0]! : ''
}
// Valor objetivo de un reactivo inverso: el único número del enunciado.
export function objetivoDe(enunciado: string): Q | null {
  const sin = enunciado.replace(/^\s*\d{1,2}\s*[.)]\s*/, '')
  const numeros = plano(sin).match(/\d+\s*\/\s*\d+|\d+(?:[.,]\d+)?/g) ?? []
  return numeros.length === 1 ? racional(numeros[0]) : null
}

// Objetivo matemático del reactivo. Una operación en el enunciado NO implica
// que se pregunte por su resultado: «Para sumar 1/3 + 1/4, ¿cuál es el
// denominador común?» pregunta por una PROPIEDAD. Solo se compara contra el
// valor de la operación cuando el enunciado no pregunta por otra cosa
// (denominador, numerador, múltiplo, procedimiento, paso, operación, error,
// comparación, estimación, forma equivalente o simplificada…): la igualdad
// de valores no distingue esas propiedades (9/12 y 3/4 valen lo mismo, pero
// «simplifica» solo acepta una). Con duda → propiedad (no verificable).
export type Objetivo = 'resultado' | 'propiedad'

// Operación binaria escrita («2/3 × 5/4», «6 × 3/4»): operandos tal como se
// escribieron (numerador y denominador sin simplificar) y operador.
export type Operando = { n: number; d: number }
export type OperacionBinaria = { a: Operando; op: '+' | '-' | '*' | '÷'; b: Operando; simbolo: string }
const OPERANDO = String.raw`(\d+)(?:\s*\/\s*(\d+))?`
export function operacionBinaria(texto: string): OperacionBinaria | null {
  const original = sinAclaraciones(texto).trim().replace(/[.;,]$/, '')
  const m = original.match(new RegExp(String.raw`^${OPERANDO}\s*([+\-−–×·*÷:x])\s*${OPERANDO}$`, 'i'))
  if (!m || (m[3] === ':' && !/\s:\s/.test(original)) || (/x/i.test(m[3]) && !/\sx\s/i.test(original))) return null
  const op = plano(` ${m[3]} `).trim().replace(/^x$/i, '*').replace(/^:$/, '÷') as OperacionBinaria['op']
  const a = { n: Number(m[1]), d: Number(m[2] ?? 1) }
  const b = { n: Number(m[4]), d: Number(m[5] ?? 1) }
  return a.d && b.d && ['+', '-', '*', '÷'].includes(op) ? { a, op, b, simbolo: m[3] } : null
}
export const valorOperando = (o: Operando): Q => q(o.n, o.d)
export function valorOperacion(o: OperacionBinaria): Q | null {
  const [x, y] = [valorOperando(o.a), valorOperando(o.b)]
  if (o.op === '+') return q(x[0] * y[1] + y[0] * x[1], x[1] * y[1])
  if (o.op === '-') return q(x[0] * y[1] - y[0] * x[1], x[1] * y[1])
  if (o.op === '*') return q(x[0] * y[0], x[1] * y[1])
  return y[0] ? q(x[0] * y[1], x[1] * y[0]) : null
}
const menor = (x: Q, y: Q) => x[0] * y[1] < y[0] * x[1]

// Condición inequívoca sobre el resultado de cada opción: «mayor/menor que
// ambos factores» (o «que los dos factores»). Se comprueba con aritmética
// exacta sobre los operandos de cada opción; null si el enunciado no la pide.
export type Comparacion = 'mayor_que_ambos' | 'menor_que_ambos'
export function comparacionDe(enunciado: string): Comparacion | null {
  const m = normal(enunciado).match(/\b(mayor|menor)(?:es)?\s+que\s+(?:ambos|los\s+dos|cada\s+uno\s+de\s+los)\s+(?:factores|numeros|fracciones|terminos)\b/)
  return m ? (m[1] === 'mayor' ? 'mayor_que_ambos' : 'menor_que_ambos') : null
}
export function cumpleComparacion(o: OperacionBinaria, c: Comparacion): boolean {
  const v = valorOperacion(o)
  if (!v) return false
  const [x, y] = [valorOperando(o.a), valorOperando(o.b)]
  return c === 'mayor_que_ambos' ? menor(x, v) && menor(y, v) : menor(v, x) && menor(v, y)
}
const PROPIEDAD = /\b(?:denominador|numerador|multiplo|m\.?\s?c\.?\s?m\b|minimo comun|divisor|factor comun|procedimiento|pasos?\b|primero\b|despues\b|estrategia|que operacion|cual operacion|que se hace|como se\b|por que\b|error|equivoca|mayor\b|menor\b|compar|orden|aproxima|estima|redonde|equivalen|simplific|minima expresion|irreducible|representa|se lee\b)/
// Preguntas sobre una FORMA concreta (simplificar, irreducible, número mixto,
// un denominador dado…): ahí dos opciones del mismo valor son distintas a
// propósito (9/12 y 3/4). En cualquier otra pregunta, dos opciones del mismo
// valor sí son un defecto, aunque no se pueda calcular la respuesta.
// También las restricciones que fijan el resultado más allá de su valor: un
// procedimiento o factor («multiplicando … por 4»), un numerador o
// denominador, una unidad o una representación concreta.
const FORMA = /\b(?:simplific|minima expresion|irreducible|mas (?:simple|sencill|reducid)|sin simplificar|(?:multiplic|divid|amplific|reduc)\w*\b[^?]*\b(?:por|entre)\s+(?:\d+|el mismo|un mismo)|con numerador \d+|recta numerica|grafic|dibujo|en (?:mili|centi|deci|kilo)?(?:metros|gramos|litros)\b|en (?:minutos|horas|segundos|dias|semanas)\b|fraccion impropia|numero mixto|con denominador \d+|en (?:medios|tercios|cuartos|quintos|sextos|septimos|octavos|novenos|decimos|centesimos)\b|en forma de|decimal|porcentaje|se escribe|se lee|representacion grafica)/
// Se lee el enunciado COMPLETO: un calificativo entre paréntesis («(en su
// mínima expresión)») restringe la pregunta igual que fuera de ellos.
export const preguntaPorForma = (enunciado: string) => FORMA.test(normal(enunciado))
// «¿Cuál es equivalente a 1/4?», «igual a 3/5»: objetivo = ese valor (si no
// se pide además una forma concreta).
// Si al número le sigue un operador («igual a 1/2 + 1/4»), el objetivo es la
// operación completa (camino directo), nunca su primer término.
export function objetivoDeIgualdad(enunciado: string): Q | null {
  if (preguntaPorForma(enunciado)) return null
  const m = normal(sinAclaraciones(enunciado)).match(/\b(?:equivalentes?|igual(?:es)?)\s+a\s+(\d+(?:\s*\/\s*\d+)?)(?!\s*(?:[\d/+\-−–×·*÷:]|x\s))/)
  return m ? racional(m[1]) : null
}
export function objetivoDelEnunciado(enunciado: string): Objetivo {
  return PROPIEDAD.test(normal(enunciado)) ? 'propiedad' : 'resultado'
}

// ---------- Polaridad del predicado ----------
// Una sola decisión para todo lo que juzga una respuesta (detección, V3-A,
// reparación programática e IA, validación posterior y residuales). Se lee el
// enunciado COMPLETO, con sus paréntesis:
//   afirmativa: ninguna marca de negación, excepción ni falsedad.
//   negativa: UNA sola negación, ligada al verbo del predicado dentro de la
//     pregunta («¿Cuál … NO es/da/cumple…?»), o una excepción explícita sobre
//     el conjunto («Todas … son …, excepto:»). La correcta es el complemento
//     exacto de las opciones que cumplen el predicado.
//   ambigua: cualquier otra marca («falsa», «incorrecta», «errónea», doble
//     negación, negación fuera de la pregunta, en una cláusula subordinada o
//     entre paréntesis, «todas menos…»): el motor se abstiene.
export type Polaridad = 'afirmativa' | 'negativa' | 'ambigua'
const NEGACION = /\b(?:no|nunca|jamas|tampoco|ningun[oa]?|ni)\b/g
const HAY_NEGACION = /\b(?:no|nunca|jamas|tampoco|ningun[oa]?|ni)\b/
const EXCEPCION = /\b(?:excepto|salvo|a excepcion de)\b/g
const FALSEDAD = /\b(?:incorrect[oa]s?|fals[oa]s?|erroneo|erronea|erroneos|erroneas|equivocad[oa]s?)\b|\btod[oa]s\b.*\bmenos\b/
const VERBO_PREDICADO = String.raw`(?:es|son|sea|sean|da|dan|tiene|tienen|representa|representan|corresponde|corresponden|cumple|cumplen|equivale|equivalen|resulta|resultan|esta|estan|se\s+obtiene|se\s+obtienen)`
const NEGATIVA_DIRECTA = new RegExp(String.raw`^\s*(?:¿\s*)?(?:(?:en|con|de)\s+)?(?:cual(?:es)?|que)\b[^,;:()]*?\bno\s+${VERBO_PREDICADO}\b[^,;:()]*\??\s*$`)
const NEGATIVA_EXCEPCION = /\btod[oa]s\b[^?¿()]*\b(?:excepto|salvo|a excepcion de)\b/
export function polaridadDe(enunciado: string): Polaridad {
  const t = normal(enunciado.replace(/^\s*\d{1,2}\s*[.)]\s*/, ''))
  if (FALSEDAD.test(t)) return 'ambigua'
  const negaciones = (t.match(NEGACION) ?? []).length
  const excepciones = (t.match(EXCEPCION) ?? []).length
  if (!negaciones && !excepciones) return 'afirmativa'
  if (negaciones + excepciones > 1) return 'ambigua'
  if (excepciones) return NEGATIVA_EXCEPCION.test(t) ? 'negativa' : 'ambigua'
  // La negación debe estar en la pregunta (lo que sigue al último «¿») y ser
  // su predicado principal; nada fuera de la pregunta puede negarse.
  const i = t.lastIndexOf('¿')
  const pregunta = i >= 0 ? t.slice(i).replace(/\?[\s\S]*$/, '?') : t
  if (i >= 0 && HAY_NEGACION.test(t.slice(0, i))) return 'ambigua'
  return NEGATIVA_DIRECTA.test(pregunta) ? 'negativa' : 'ambigua'
}
// Correctas según la polaridad: las que cumplen (afirmativa) o el complemento
// exacto (negativa; las opciones ya están todas evaluadas por el llamador).
const segunPolaridad = (letras: readonly string[], cumplen: readonly string[], polaridad: Polaridad) => (polaridad === 'negativa' ? letras.filter((l) => !cumplen.includes(l)) : [...cumplen])

export type Clave = { letra: string | null; valor: string; inicio: number; fin: number; seccion: 'respuesta' | 'clave' }
// Identidad estructural de un elemento numerado, en cinco aspectos separados:
//   - numero: la numeración VISIBLE («3.»); no identifica por sí sola;
//   - ambito: la sección estructural que lo contiene (1 = la primera sección
//     con elementos numerados); la numeración es única DENTRO de su ámbito;
//   - id: identidad INTERNA del snapshot («ámbito.número», con «.k» para la
//     k-ésima repetición real); nunca es permanente entre versiones;
//   - papel: 'evaluable' si su forma lo muestra (opciones, respuesta o clave,
//     espacio para responder, casillas, tabla, operación verificable);
//     'indeterminado' si la forma no lo distingue (instrucción, pregunta oral
//     o abierta, consigna): nunca se excluye de la evaluación por ello;
//   - inicio/fin: su posición en el documento.
// Los opcionales faltan solo en reactivos construidos fuera del lector.
export type PapelReactivo = 'evaluable' | 'indeterminado'
export type Reactivo = {
  numero: number
  ambito?: number
  id?: string
  papel?: PapelReactivo
  inicio: number
  fin: number
  enunciado: string
  opciones: Map<string, { texto: string; inicio: number; fin: number }>
  // TODAS las opciones leídas, en su orden original (con letras repetidas o
  // bloques duplicados); «opciones» es la vista por letra (la última gana) y
  // solo es confiable si la integridad del reactivo es correcta.
  apariciones?: { letra: string; texto: string; inicio: number; fin: number }[]
  claves: Clave[]
  // Operaciones explícitas de su solución o explicación (texto).
  operaciones: string[]
  // Renglones del bloque que no son opción ni clave, por su función: el
  // enunciado completo (contexto, fragmento de lectura, tabla y pregunta, con
  // sus párrafos) y la explicación escrita junto al reactivo.
  partes?: { papel: 'enunciado' | 'explicacion'; inicio: number; fin: number }[]
}
export type Seccion = 'encabezado' | 'enunciado' | 'opcion' | 'respuesta' | 'clave' | 'texto'

// Prefijos estructurales antes del número: espacio para calificar («___ 1.»),
// casillas («☐ 1.», «[ ] 1.», «( ) 1.») o la palabra del reactivo
// («Pregunta 1:»).
const PREFIJO = String.raw`(?:(?:_{2,}|\.{3,}|\(\s*\)|\[\s*\]|[☐□▢◻⬜])\s*)?(?:(?:pregunta|reactivo|ejercicio|problema)\s+)?`
const NUMERADO = new RegExp(String.raw`^\s*${PREFIJO}(\d{1,2})\s*[.):]\s+(.+)$`, 'i')
const OPCION = /^\s*(?:\(([a-eA-E])\)|([a-e])[).]|([A-E])\))\s*(.*?)\s*$/
const RESPUESTA = /^\s*(?:[✅✔️☑️]\s*)?(?:respuesta|clave|soluci[oó]n)(?:\s+(?:correcta|esperada))?\s*:\s*(.+?)\s*$/i
// Operación o explicación escrita de una solución: «Operación: …»,
// «Procedimiento: …» o un renglón entre paréntesis tras la respuesta.
const OPERACION_ESCRITA = /^\s*(?:(?:operaci[oó]n|procedimiento|c[aá]lculo|desarrollo)\s*:\s*(.+?)|\((.+)\))\s*$/i
const VACIO = /^[\s_.\-–—]*$/
// Explicación rotulada junto al reactivo («Explicación: …», «Justificación: …»).
const EXPLICACION = /^\s*(?:explicaci[oó]n|justificaci[oó]n|retroalimentaci[oó]n|argumentaci[oó]n|por\s+qu[eé]|raz[oó]n)\s*:/i
const RENGLON_CLAVE = new RegExp(String.raw`^\s*${PREFIJO}(\d{1,2})\s*(?:[—–\-.):]\s*|\s+)(.+?)\s*$`, 'i')
const esTitulo = (l: string) => /^\s*(?:#{1,6}\s|[\p{Extended_Pictographic}])/u.test(l) || (/[A-ZÁÉÍÓÚÑ]{4}/.test(l) && l.trim() === l.trim().toUpperCase() && !/[?¿]/.test(l) && l.trim().length < 70)
export const esTituloDeClaves = (l: string) => esTitulo(l) && /respuestas?|claves?|soluci[oó]n|solucionario/i.test(l)
// Clave del docente separada del examen del alumno («🔑 CLAVE DE RESPUESTAS»,
// «SOLUCIONARIO»): al exportar a Word o PDF empieza en una página propia.
export const esTituloClaveDocente = (l: string) => esTituloDeClaves(l) && /\bclaves?\s+de\s+respuestas?\b|\bsolucionario\b/i.test(l)
// Título de sección (no un reactivo numerado): delimita reactivos, claves y puntaje.
export const esTituloDeSeccion = (l: string) => esTitulo(l) && !NUMERADO.test(l)

// Prefijo interno de una clave («Reactivo 6 — Respuesta: c) 1/4», «6. Clave
// correcta: b»): se quita antes de leer la letra, en línea o en la sección.
const PREFIJO_INTERNO_CLAVE = /^(?:[✅✔️☑️]\s*)?(?:respuesta|clave|soluci[oó]n)(?:\s+(?:correcta|esperada))?\s*[:=—–-]\s*/i
function claveDe(crudo: string, inicio: number, fin: number, seccion: Clave['seccion']): Clave {
  const valor = crudo.replace(PREFIJO_INTERNO_CLAVE, '')
  // Regla común: la letra sola, o seguida de un separador habitual y el
  // valor: «c)», «(c)», «c.», «c:», «c —», «c –», «c -». Una palabra
  // («a la mitad») nunca es una letra de respuesta: exige separador.
  const m = valor.match(/^\(?([a-eA-E])\)\s*(.*)$/) ?? valor.match(/^([a-eA-E])\s*$/) ?? valor.match(/^([a-eA-E])[.:]\s+(.*)$/) ?? valor.match(/^([a-eA-E])\s*[—–-]\s*(.*)$/)
  return { letra: m ? m[1].toLowerCase() : null, valor: m ? (m[2] ?? '').trim() : valor.trim(), inicio, fin, seccion }
}

// ---------- Interpretación estructural compartida ----------
// UNA lectura del documento para el análisis, la corrección, la reparación,
// el puntaje, los residuales y el ensamblado por anexo:
//   - secciones: encabezado, reactivos, claves, puntaje (puntaje y escala
//     contiguos son UNA unidad lógica, con sus títulos) y otras;
//   - un título dentro de la sección de claves es un SUBTÍTULO (no la cierra)
//     si por su función lo es: lo que sigue son claves de reactivos que
//     existen («PARTE 2: CÁLCULO» ⏎ «6. Respuesta correcta: c»). No depende
//     de emojis ni de Markdown;
//   - confiable: numeración única y cada clave de la sección asociada a un
//     reactivo existente, y en un documento con sección de claves, todos sus
//     reactivos con clave. Sin confianza, ninguna modificación automática
//     que dependa de esa interpretación (la detección sigue).
export const ES_PUNTAJE = /puntaje|puntuaci[oó]n|calificaci[oó]n|escala|valoraci[oó]n|ponderaci[oó]n|desempe[nñ]o/i
export type TipoSeccion = 'encabezado' | 'reactivos' | 'claves' | 'puntaje' | 'otra'
// subtitulos: posiciones de los subtítulos internos (p. ej. «PARTE 2» en la clave).
export type Seccion_ = { tipo: TipoSeccion; titulos: string[]; inicio: number; fin: number; subtitulos: number[] }
// ambitos: secciones con elementos numerados, en orden (ámbito k = ambitos[k - 1]).
// confiable: lectura inequívoca Y cada número VISIBLE identifica un solo
// reactivo del documento. Con la numeración reiniciada entre ámbitos (legítima,
// sin defecto) el motivo es 'numeracion_por_ambito': los consumidores que
// modifican por número quedan cerrados; la edición por ámbito usa su vista.
export type Ambito = { ambito: number; titulo: string; inicio: number; fin: number }
export type Estructura = { reactivos: Reactivo[]; secciones: Seccion_[]; ambitos: Ambito[]; confiable: boolean; motivo: string | null }
const PREFIJO_CLAVE_EN_SECCION = /^(?:[✅✔️☑️]\s*)?(?:respuesta|clave|soluci[oó]n)/i
function esRenglonDeClave(linea: string, reactivos: Reactivo[]): boolean {
  const m = linea.match(RENGLON_CLAVE)
  if (!m || !reactivos.some((r) => r.numero === Number(m[1]))) return false
  return PREFIJO_CLAVE_EN_SECCION.test(m[2].trim()) || claveDe(m[2], 0, 0, 'clave').letra !== null
}
// Lectura en etapas (una sola fuente para todos los consumidores):
//   1. renglones clasificados por su FORMA (clasificarRenglones);
//   2. bloques de renglones contiguos (sin renglón vacío);
//   3. jerarquía de la numeración: la secuencia PRINCIPAL de la sección y las
//      series SUBORDINADAS de un reactivo (jerarquiaDeNumeracion);
//   4. composición de cada reactivo (leerEstructura): enunciado, opciones,
//      incisos, respuesta y explicación, con la jerarquía ya resuelta.
// Una serie subordinada siempre reinicia la numeración, así que solo puede
// existir cuando la lectura base encuentra números repetidos: sin repetición,
// la lectura es exactamente la base.
export function estructuraDe(texto: string): Estructura {
  const base = leerEstructura(texto, null)
  if (base.motivo !== 'numeracion_duplicada') return base
  const jerarquia = jerarquiaDeNumeracion(texto, base)
  if (!jerarquia.subordinados.size) return base
  // Todo o nada: la jerarquía se acepta solo si resuelve TODA la repetición
  // (numeración principal única). Si queda alguna, la lectura base completa
  // (con su aviso) es la segura: nunca una asignación parcial dudosa.
  const resuelta = leerEstructura(texto, jerarquia)
  return resuelta.motivo === 'numeracion_duplicada' ? base : resuelta
}

// ---- Etapa 1: clase de cada renglón por su forma ----
export type ClaseRenglon = 'vacio' | 'titulo' | 'numerado' | 'letra' | 'casilla' | 'espacio' | 'tabla' | 'respuesta' | 'explicacion' | 'rotulo' | 'texto'
export type RenglonClasificado = { indice: number; inicio: number; fin: number; clase: ClaseRenglon; numero: number | null; contenido: string }
// Casilla de un ejercicio de relación o de marcar: «(   ) texto», «[ ] texto»,
// «___ texto», «☐ texto» (sin número propio).
const CASILLA = /^\s*(?:\(\s*\)|\[\s*\]|_{2,}|[☐□▢◻⬜])\s+\S/
// Espacio para responder o dibujar: solo relleno, un rótulo breve con su
// relleno («Situación: ______») o un recuadro indicado («[espacio para dibujar]»).
const ESPACIO = /^\s*(?:[^_\n]{0,60}?(?:_{3,}|\.{4,})[\s_.]*|\[[^\]]*\]|\(\s*espacio[^)]*\))\s*$/i
// Rótulo intermedio: renglón sin número que presenta el bloque siguiente («Conceptos:»).
const ROTULO = /^\s*[^\s_|].{0,80}:\s*$/
export function clasificarRenglones(texto: string): RenglonClasificado[] {
  let pos = 0
  return texto.split('\n').map((l, indice) => {
    const inicio = pos
    pos += l.length + 1
    const n = l.match(NUMERADO)
    const clase: ClaseRenglon = !l.trim() ? 'vacio'
      : esTitulo(l) && !n ? 'titulo'
      : n ? 'numerado'
      : RESPUESTA.test(l) ? 'respuesta'
      : EXPLICACION.test(l) ? 'explicacion'
      : OPCION.test(l) ? 'letra'
      : l.includes('|') ? 'tabla'
      : CASILLA.test(l) ? 'casilla'
      : ESPACIO.test(l) ? 'espacio'
      : ROTULO.test(l) ? 'rotulo'
      : 'texto'
    return { indice, inicio, fin: inicio + l.length, clase, numero: n ? Number(n[1]) : null, contenido: n ? n[2].trim() : l.trim() }
  })
}

// ---- Etapa 2: bloques (renglones contiguos sin renglón vacío) ----
export type BloqueDeRenglones = { desde: number; hasta: number }
export function bloquesDeRenglones(renglones: RenglonClasificado[]): BloqueDeRenglones[] {
  const bloques: BloqueDeRenglones[] = []
  for (const r of renglones) {
    if (r.clase === 'vacio') continue
    const ultimo = bloques[bloques.length - 1]
    if (ultimo && ultimo.hasta === r.indice - 1 && renglones[r.indice - 1].clase !== 'vacio') ultimo.hasta = r.indice
    else bloques.push({ desde: r.indice, hasta: r.indice })
  }
  return bloques
}

// ---- Etapa 3: jerarquía de la numeración ----
// subordinados: renglón de la serie → renglón del encabezado de su reactivo
// padre; retener: inicio del padre → renglón con que termina su última serie.
export type JerarquiaNumeracion = { subordinados: Map<number, number>; retener: Map<number, number> }
// Una serie que reinicia en 1 dentro del cuerpo de un reactivo principal es
// SUBORDINADA solo con evidencia conjunta; si alguna falta, la lectura segura
// (reactivos con su aviso de numeración repetida) se conserva:
//   - límites: la serie está en el cuerpo del padre (sin título intermedio) y
//     el padre no ha cerrado su propia respuesta antes de ella;
//   - continuidad: después de la serie, la numeración principal sigue con el
//     número del padre + 1, o la sección termina;
//   - sin réplica: ningún elemento repite un reactivo principal (una copia
//     es duplicación real, tenga o no espacio de respuesta);
//   - forma subordinada: una serie ATÓMICA (un solo bloque, un renglón por
//     elemento) basta con la continuidad hacia el reactivo siguiente; al final
//     de la sección, o con elementos que tienen su propio cuerpo (subpreguntas
//     con espacio), exige además que el padre la presente (un rótulo o el
//     renglón previo que la introduce, o casillas de relación en su cuerpo),
//     y con elementos con cuerpo, que ninguno use el número que sigue al padre.
export function jerarquiaDeNumeracion(texto: string, base: Estructura): JerarquiaNumeracion {
  const renglones = clasificarRenglones(texto)
  const bloques = bloquesDeRenglones(renglones)
  const bloqueDe = (i: number) => bloques.find((b) => b.desde <= i && i <= b.hasta)
  const enClaves = (pos: number) => base.secciones.some((s) => s.tipo === 'claves' && pos >= s.inicio && pos < s.fin)
  const numerados = renglones.filter((r) => r.clase === 'numerado' && !enClaves(r.inicio))
  const comparable = (t: string) => t.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim()
  const tituloEntre = (a: number, b: number) => renglones.slice(a + 1, b).some((r) => r.clase === 'titulo')
  const subordinados = new Map<number, number>()
  const retener = new Map<number, number>()
  const principales: RenglonClasificado[] = []
  let padre: RenglonClasificado | null = null
  for (let k = 0; k < numerados.length; k++) {
    const r = numerados[k]
    const p = padre?.numero ?? 0
    if (r.numero! > p || !padre || r.numero !== 1 || tituloEntre(padre.indice, r.indice)) {
      if (r.numero! > p || !padre) { padre = r; principales.push(r) }
      continue
    }
    // Serie candidata: 1, 2, 3… desde aquí. Atómica: sus elementos son los
    // renglones numerados contiguos de UN bloque; con cuerpo: elementos
    // consecutivos en bloques distintos.
    const bloque = bloqueDe(r.indice)!
    const contiguos: RenglonClasificado[] = []
    for (let q = k; q < numerados.length && numerados[q].numero === contiguos.length + 1 && numerados[q].indice === r.indice + contiguos.length && numerados[q].indice <= bloque.hasta; q++) contiguos.push(numerados[q])
    // Atómica: la serie ocupa renglones contiguos y ningún renglón del bloque
    // tras ella es otro elemento numerado; con cuerpo: elementos consecutivos
    // en bloques distintos, antes del número que sigue al padre.
    const atomica = contiguos.length >= 2 && !renglones.slice(contiguos[contiguos.length - 1].indice + 1, bloque.hasta + 1).some((x) => x.clase === 'numerado')
    const conCuerpo: RenglonClasificado[] = []
    if (!atomica) for (let q = k; q < numerados.length && numerados[q].numero === conCuerpo.length + 1 && numerados[q].numero !== p + 1 && !tituloEntre(padre.indice, numerados[q].indice); q++) conCuerpo.push(numerados[q])
    const elementos = atomica ? contiguos : conCuerpo
    if (elementos.length < 2) continue
    const ultimo = elementos[elementos.length - 1]
    const siguiente = numerados.slice(k + elementos.length).find((x) => x.indice > ultimo.indice)
    const finDeSeccion = !siguiente || tituloEntre(ultimo.indice, siguiente.indice)
    const continua = !finDeSeccion && siguiente!.numero === p + 1
    if (!finDeSeccion && !continua) continue
    // El padre no cerró su respuesta antes de la serie.
    const reactivoPadre = base.reactivos.find((x) => x.inicio === padre!.inicio)
    if (reactivoPadre?.claves.some((c) => c.seccion === 'respuesta' && c.inicio < r.inicio)) continue
    // Réplica de reactivos principales: duplicación real.
    const textos = new Set(principales.map((x) => comparable(x.contenido)).filter((t) => t.split(' ').length >= 2))
    if (elementos.some((x) => textos.has(comparable(x.contenido)))) continue
    // Presentación por el padre: el renglón con contenido previo a la serie
    // (de su bloque o anterior) es un rótulo o la introduce; o el cuerpo del
    // padre tiene casillas de relación.
    let previo = r.indice - 1
    while (previo > padre.indice && renglones[previo].clase === 'vacio') previo--
    const limite = siguiente && !finDeSeccion ? siguiente.indice : renglones.length
    const presentada = renglones[previo].clase === 'rotulo' || /:\s*$/.test(texto.slice(renglones[previo].inicio, renglones[previo].fin))
      || renglones.slice(padre.indice + 1, limite).filter((x) => x.clase === 'casilla').length >= 2
    if (atomica ? !continua && !presentada : !(continua && presentada)) continue
    for (const x of elementos) subordinados.set(x.indice, padre.indice)
    retener.set(padre.inicio, Math.max(retener.get(padre.inicio) ?? -1, ultimo.indice))
    k += elementos.length - 1
  }
  return { subordinados, retener }
}

// ---- Etapa 4: composición de los reactivos ----
function leerEstructura(texto: string, jerarquia: JerarquiaNumeracion | null): Estructura {
  const reactivos: Reactivo[] = []
  const secciones: Seccion_[] = [{ tipo: 'encabezado', titulos: [], inicio: 0, fin: texto.length, subtitulos: [] }]
  let actual: Reactivo | null = null
  let enClaves = false
  // ¿Las claves de la sección llevan rótulo («Pregunta 1 —»)? null hasta la primera.
  let rotuloDeClaves: boolean | null = null
  let clavesHuerfanas = 0
  // Claves de la sección de claves, asignadas al terminar (con todos los
  // ámbitos conocidos): grupo = subtítulo interno o reinicio de la numeración.
  const pendientesClave: { numero: number; clave: Clave; seccion: number; grupo: number; titulo: string; candidatos: Reactivo[] }[] = []
  let grupoClaves = 0, ultimaClave = 0, tituloGrupo = ''
  // Tras un renglón vacío, el reactivo sigue si continúa con una opción, su
  // respuesta o su explicación rotulada (p. ej. «1. 3/4 − 1/8 = ___» ⏎ ⏎
  // «Respuesta: …»), o si aún no tiene opciones y sus opciones llegan antes
  // del siguiente reactivo o título (enunciado de varios párrafos: fragmento
  // de lectura, tabla o contexto y, después, la pregunta). Otro texto ya no
  // le pertenece.
  let trasVacio = false
  const lineas = texto.split('\n')
  const inicios: number[] = []
  { let p = 0; for (const l of lineas) { inicios.push(p); p += l.length + 1 } }
  // ¿Hay opciones o respuesta antes del siguiente reactivo o título? (un
  // renglón de una serie subordinada no es el siguiente reactivo)
  const opcionesMasAdelante = (i: number) => {
    for (let j = i; j < lineas.length; j++) {
      const l = lineas[j]
      if (j > i && jerarquia?.subordinados.has(j)) continue
      if (j > i && (NUMERADO.test(l) || (esTitulo(l) && !NUMERADO.test(l)))) return false
      if (OPCION.test(l) || RESPUESTA.test(l)) return true
    }
    return false
  }
  const abrir = (tipo: TipoSeccion, titulo: string, inicio: number) => {
    const ultima = secciones[secciones.length - 1]
    ultima.fin = inicio
    // Puntaje seguido de escala (o de otro título de puntaje): una unidad.
    if (tipo === 'puntaje' && ultima.tipo === 'puntaje') { ultima.titulos.push(titulo.trim()); ultima.subtitulos.push(inicio); ultima.fin = texto.length; return }
    secciones.push({ tipo, titulos: [titulo.trim()], inicio, fin: texto.length, subtitulos: [] })
  }
  for (let i = 0; i < lineas.length; i++) {
    const linea = lineas[i]
    const inicio = inicios[i]
    const fin = inicio + linea.length
    if (esTitulo(linea) && !NUMERADO.test(linea)) {
      if (actual) { actual.fin = inicio; actual = null }
      // Subtítulo de la sección de claves: lo que sigue son claves.
      if (enClaves && !esTituloDeClaves(linea) && !ES_PUNTAJE.test(linea)) {
        const siguiente = lineas.slice(i + 1).find((l) => l.trim() && !(esTitulo(l) && !NUMERADO.test(l)))
        if (siguiente !== undefined && esRenglonDeClave(siguiente, reactivos)) { const s = secciones[secciones.length - 1]; s.titulos.push(linea.trim()); s.subtitulos.push(inicio); grupoClaves++; ultimaClave = 0; tituloGrupo = linea.trim(); continue }
      }
      enClaves = esTituloDeClaves(linea)
      if (enClaves) { grupoClaves = 0; ultimaClave = 0; tituloGrupo = linea.trim() }
      rotuloDeClaves = null
      abrir(enClaves ? 'claves' : ES_PUNTAJE.test(linea) ? 'puntaje' : 'otra', linea, inicio)
      continue
    }
    if (enClaves) {
      // Encabezado de clave por su ESTRUCTURA, no solo por empezar con un número:
      // con un espacio como único separador («3 × 4 = 12», «3 grupos de 4…»), el
      // resto debe ser una clave («Respuesta…», «b) …»); y si la sección rotula sus
      // claves («Pregunta 1 —»), un renglón sin ese rótulo es explicación.
      const crudo = linea.match(RENGLON_CLAVE)
      const separado = crudo ? /^\s*\D*\d{1,2}\s*[—–\-.):]/.test(linea) : false
      const rotulo = crudo ? linea.slice(0, linea.search(/\d/)).trim() : ''
      const esCabecera = !!crudo && (separado || PREFIJO_CLAVE_EN_SECCION.test(crudo[2].trim()) || claveDe(crudo[2], 0, 0, 'clave').letra !== null) && (rotuloDeClaves === null || !!rotulo === rotuloDeClaves)
      const m = esCabecera ? crudo : null
      if (m && rotuloDeClaves === null) rotuloDeClaves = !!rotulo
      const candidatos = m ? reactivos.filter((r) => r.numero === Number(m[1])) : []
      if (m && candidatos.length) {
        const numero = Number(m[1])
        if (numero <= ultimaClave) grupoClaves++
        ultimaClave = numero
        pendientesClave.push({ numero, clave: claveDe(m[2], inicio, fin, 'clave'), seccion: secciones.length - 1, grupo: grupoClaves, titulo: tituloGrupo, candidatos })
      }
      else if (m && esRenglonDeClave(`${m[1]}. ${m[2]}`, [{ numero: Number(m[1]) } as Reactivo])) clavesHuerfanas++
      continue
    }
    const n = linea.match(NUMERADO)
    // En una sección de puntaje, «Reactivo 7: 2 puntos» REFIERE a un reactivo
    // que ya existe (como una clave en su sección): es parte del puntaje, no
    // un elemento nuevo.
    if (n && secciones[secciones.length - 1].tipo === 'puntaje' && reactivos.some((r) => r.numero === Number(n[1]))) { if (actual) { actual.fin = inicio; actual = null }; continue }
    const padre = n ? jerarquia?.subordinados.get(i) : undefined
    if (n && padre !== undefined) {
      // Elemento de una serie subordinada (lista, columna de relación, pasos,
      // subpreguntas): material del reactivo padre, nunca un reactivo.
      actual = reactivos.find((r) => r.inicio === inicios[padre]) ?? actual
      if (!actual) continue
      trasVacio = false
      actual.fin = fin
      actual.enunciado = `${actual.enunciado}\n${linea.trim()}`
      actual.partes!.push({ papel: 'enunciado', inicio, fin })
      continue
    }
    if (n) {
      trasVacio = false
      if (actual) actual.fin = inicio
      actual = { numero: Number(n[1]), inicio, fin, enunciado: n[2].trim(), opciones: new Map(), apariciones: [], claves: [], operaciones: [], partes: [{ papel: 'enunciado', inicio, fin }] }
      reactivos.push(actual)
      const s = secciones[secciones.length - 1]
      if (s.tipo === 'otra' || s.tipo === 'encabezado') s.tipo = 'reactivos'
      continue
    }
    if (!actual) continue
    if (!linea.trim()) { trasVacio = true; continue }
    const fase = actual.claves.some((c) => c.seccion === 'respuesta') ? 'respuesta' : actual.apariciones!.length ? 'opciones' : 'enunciado'
    // El reactivo con una serie subordinada sigue abierto hasta ella (rótulos
    // intermedios y contexto entre su encabezado y la serie son suyos).
    const retenido = (jerarquia?.retener.get(actual.inicio) ?? -1) > i
    if (trasVacio && !retenido && !RESPUESTA.test(linea) && !OPCION.test(linea) && !OPERACION_ESCRITA.test(linea) && !/^\s*_{3,}/.test(linea)
      && !(fase !== 'enunciado' && EXPLICACION.test(linea)) && !(fase === 'enunciado' && opcionesMasAdelante(i))) { actual = null; trasVacio = false; continue }
    trasVacio = false
    actual.fin = fin
    const r = linea.match(RESPUESTA)
    if (r) { if (!VACIO.test(r[1])) actual.claves.push(claveDe(r[1], inicio, fin, 'respuesta')); continue }
    const w = linea.match(OPERACION_ESCRITA)
    if (w) { const v = w[1] ?? w[2]; if (!VACIO.test(v)) actual.operaciones.push(v); continue }
    const o = linea.match(OPCION)
    if (o) { const letra = (o[1] ?? o[2] ?? o[3]).toLowerCase(); actual.apariciones!.push({ letra, texto: o[4], inicio, fin }); actual.opciones.set(letra, { texto: o[4], inicio, fin }); continue }
    // Renglón sin marca, por su lugar en el reactivo: explicación (rotulada o
    // tras la respuesta), parte del enunciado (antes de las opciones) o
    // continuación de la opción anterior (opción de varias líneas).
    if (EXPLICACION.test(linea) || fase === 'respuesta') { actual.partes!.push({ papel: 'explicacion', inicio, fin }); continue }
    if (fase === 'enunciado') { actual.enunciado = `${actual.enunciado}\n${linea.trim()}`; actual.partes!.push({ papel: 'enunciado', inicio, fin }); continue }
    const ultima = actual.apariciones![actual.apariciones!.length - 1]
    ultima.texto = `${ultima.texto} ${linea.trim()}`; ultima.fin = fin
    const vigente = actual.opciones.get(ultima.letra)
    if (vigente && vigente.inicio === ultima.inicio) { vigente.texto = ultima.texto; vigente.fin = fin }
  }
  // Ámbitos: secciones con elementos numerados, en orden de aparición.
  const ambitos: Ambito[] = []
  const indiceDeSeccion = (pos: number) => { let k = 0; for (let j = 0; j < secciones.length; j++) if (secciones[j].inicio <= pos) k = j; return k }
  const ambitoDeSeccion = new Map<number, number>()
  for (const r of reactivos) {
    const k = indiceDeSeccion(r.inicio)
    if (!ambitoDeSeccion.has(k)) { ambitoDeSeccion.set(k, ambitos.length + 1); ambitos.push({ ambito: ambitos.length + 1, titulo: secciones[k].titulos[0] ?? '', inicio: secciones[k].inicio, fin: secciones[k].fin }) }
    r.ambito = ambitoDeSeccion.get(k)!
  }
  // Identidad interna (ámbito.número; «.k» en la k-ésima repetición real) y papel.
  const veces = new Map<string, number>()
  let repetidaEnAmbito = false
  for (const r of reactivos) {
    const k = `${r.ambito}.${r.numero}`
    const n = (veces.get(k) ?? 0) + 1
    veces.set(k, n)
    if (n > 1) repetidaEnAmbito = true
    r.id = n > 1 ? `${k}.${n}` : k
    r.papel = formaEvaluable(texto, r) ? 'evaluable' : 'indeterminado'
  }
  // Claves de la sección de claves: un número que identifica un solo reactivo
  // va a él; repetido entre ámbitos, a su ámbito solo si la correspondencia es
  // inequívoca — el subtítulo del grupo nombra un único ámbito candidato, o los
  // grupos (subtítulos o reinicios) coinciden uno a uno, en orden, con los
  // ámbitos previos. Si no, la clave es ambigua: nunca se asigna por suposición.
  let clavesAmbiguas = 0
  for (const e of pendientesClave) {
    if (e.candidatos.length === 1) { e.candidatos[0].claves.push(e.clave); continue }
    const porTitulo = e.candidatos.filter((r) => mismoTitulo(e.titulo, ambitos[r.ambito! - 1].titulo))
    if (porTitulo.length === 1) { porTitulo[0].claves.push(e.clave); continue }
    const propias = pendientesClave.filter((x) => x.seccion === e.seccion)
    const grupos = [...new Set(propias.map((x) => x.grupo))]
    const previos = [...new Set(reactivos.filter((r) => r.inicio < secciones[e.seccion].inicio).map((r) => r.ambito!))]
    const unoAUno = grupos.length === previos.length && grupos.every((g, k) => propias.filter((x) => x.grupo === g).every((x) => x.candidatos.some((r) => r.ambito === previos[k])))
    const destino = unoAUno ? e.candidatos.find((r) => r.ambito === previos[grupos.indexOf(e.grupo)]) : undefined
    if (destino) destino.claves.push(e.clave)
    else clavesAmbiguas++
  }
  const numeros = reactivos.map((r) => r.numero)
  const hayClaves = secciones.some((s) => s.tipo === 'claves')
  const motivo = repetidaEnAmbito ? 'numeracion_duplicada'
    : clavesHuerfanas ? 'claves_sin_reactivo'
    : clavesAmbiguas ? 'claves_ambiguas'
    : hayClaves && reactivos.some((r) => r.opciones.size >= 2 && !r.claves.length) ? 'reactivo_sin_clave'
    : new Set(numeros).size !== numeros.length ? 'numeracion_por_ambito'
    : null
  return { reactivos, secciones, ambitos, confiable: !motivo, motivo }
}

// Forma evaluable de un elemento numerado (solo su estructura, sin palabras
// clave): opciones, respuesta o clave, operación escrita o verificable (una
// cifra suelta —«5 minutos»— no lo es),
// espacio para responder, casillas o tabla en su tramo leído.
function formaEvaluable(texto: string, r: Reactivo): boolean {
  if (r.apariciones?.length || r.claves.length || r.operaciones.length || operacionDe(r.enunciado)) return true
  return texto.slice(r.inicio, r.fin).split('\n').some((l) => ESPACIO_RESPUESTA.test(l) || l.includes('|') || CASILLA.test(l))
}
// Mismo título de sección (subtítulo de la clave frente al título del ámbito):
// las palabras de uno contenidas, completas y en orden, en las del otro.
const palabrasDeTitulo = (t: string) => t.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim()
export function mismoTitulo(a: string, b: string): boolean {
  const x = palabrasDeTitulo(a), y = palabrasDeTitulo(b)
  if (!x || !y) return false
  return ` ${y} `.includes(` ${x} `) || ` ${x} `.includes(` ${y} `)
}
export const reactivosDe = (texto: string): Reactivo[] => estructuraDe(texto).reactivos

// ---------- Identificadores estructurales (construcción, lectura y comparación) ----------
// Identificador CONTEXTUAL de un reactivo en el mapa del snapshot vigente:
// «R<n>» cuando su número visible es único en el documento (todos los
// históricos sin reinicio conservan exactamente su identificador) y
// «S<k>.R<n>» cuando el número se repite en otra sección (S<k>: la sección del
// mapa que lo contiene). Nunca es una identidad permanente entre versiones.
const ID_REACTIVO = /^(?:(S\d{1,3})\.)?R(\d{1,3})(\.clave)?$/
export type IdReactivoLeido = { seccion: string | null; numero: number; clave: boolean }
export function leerIdReactivo(id: string): IdReactivoLeido | null {
  const m = ID_REACTIVO.exec(id)
  return m ? { seccion: m[1] ?? null, numero: Number(m[2]), clave: !!m[3] } : null
}
export const esIdReactivo = (id: string) => { const l = leerIdReactivo(id); return !!l && !l.clave }
export const esIdClave = (id: string) => !!leerIdReactivo(id)?.clave
export const numeroUnicoEnDocumento = (reactivos: readonly Pick<Reactivo, 'numero'>[], numero: number) => reactivos.filter((r) => r.numero === numero).length === 1
export function idDeReactivo(numero: number, seccion: string | null, clave = false): string {
  return `${seccion ? `${seccion}.` : ''}R${numero}${clave ? '.clave' : ''}`
}
// El mismo identificador en la vista de su sección (donde el número es único).
export function idEnVista(id: string): string | null {
  const l = leerIdReactivo(id)
  return l ? idDeReactivo(l.numero, null, l.clave) : null
}

// Correspondencia de reactivos entre dos versiones, inequívoca o null:
//   - con la numeración visible única en ambas, por número (como siempre);
//   - si no, por ámbito: cada ámbito se identifica por su título, que debe ser
//     único y no vacío en cada versión; dentro del ámbito, por número. Una
//     sección movida conserva su correspondencia; una agregada o eliminada
//     deja sus reactivos sin pareja. Títulos repetidos o ausentes, o una
//     repetición real del número: null (falla cerrada, nunca se supone).
export type Correspondencia = { pares: [Reactivo, Reactivo][]; soloAntes: Reactivo[]; soloDespues: Reactivo[] }
export function corresponderReactivos(antes: Pick<Estructura, 'reactivos' | 'ambitos'>, despues: Pick<Estructura, 'reactivos' | 'ambitos'>): Correspondencia | null {
  const unica = (rs: readonly Reactivo[]) => new Set(rs.map((r) => r.numero)).size === rs.length
  const clave = (e: Pick<Estructura, 'ambitos'>, r: Reactivo): string | null => {
    const titulo = palabrasDeTitulo(e.ambitos[(r.ambito ?? 1) - 1]?.titulo ?? '')
    return titulo ? `${titulo}#${r.numero}` : null
  }
  const modo = unica(antes.reactivos) && unica(despues.reactivos) ? 'numero' : 'ambito'
  const indice = (e: Pick<Estructura, 'reactivos' | 'ambitos'>): Map<string, Reactivo> | null => {
    if (modo === 'ambito') {
      const titulos = e.ambitos.map((a) => palabrasDeTitulo(a.titulo))
      if (titulos.some((t) => !t) || new Set(titulos).size !== titulos.length) return null
    }
    const m = new Map<string, Reactivo>()
    for (const r of e.reactivos) {
      const k = modo === 'numero' ? String(r.numero) : clave(e, r)
      if (k === null || m.has(k)) return null
      m.set(k, r)
    }
    return m
  }
  const ia = indice(antes), id = indice(despues)
  if (!ia || !id) return null
  const pares: [Reactivo, Reactivo][] = []
  for (const [k, r] of ia) { const d = id.get(k); if (d) pares.push([r, d]) }
  return { pares, soloAntes: [...ia].filter(([k]) => !id.has(k)).map(([, r]) => r), soloDespues: [...id].filter(([k]) => !ia.has(k)).map(([, r]) => r) }
}
// Título visible del ámbito de un reactivo (para nombrarlo cuando su número se repite).
export function tituloDeAmbito(texto: string, ambito: number): string | null {
  const t = estructuraDe(texto).ambitos[ambito - 1]?.titulo
  return t ? t.replace(/^[^\p{L}\p{N}]+/u, '').replace(/[:\s]+$/, '').trim() || null : null
}

// Renglones de SOLUCIÓN (contenido para el docente): «Respuesta correcta: …»,
// «Respuestas correctas:», «Solución(es):», «Solucionario», «Clave(s) de
// respuestas», «Explicación: …». Un espacio de respuesta para el alumno
// («Respuesta: ______», «Respuesta:» sola) no es solución.
const ROTULO_SOLUCION = /^\s*(?:[✅✔️☑️🔑]\uFE0F?\s*)?(respuestas?(?:\s+(?:correctas?|esperadas?))?|soluci[oó]n(?:es)?|solucionario|claves?(?:\s+de\s+(?:las\s+)?respuestas?)?|explicaci[oó]n|justificaci[oó]n)\s*:?\s*(.*)$/iu
export function renglonesDeSolucion(texto: string): number {
  return texto.split('\n').filter((l) => {
    const m = l.match(ROTULO_SOLUCION)
    if (!m || (!/:/.test(l) && !/^soluci|^clave|^solucionario/i.test(m[1]))) return false
    const valor = m[2].trim()
    if (valor) return !VACIO.test(valor)
    // Rótulo sin valor: solo es solución si es un encabezado de respuestas (no el espacio «Respuesta:»).
    return /^(?:respuestas?\s+(?:correctas?|esperadas?)|respuestas|soluci[oó]n(?:es)?|solucionario|claves?)/i.test(m[1])
  }).length
}

// Incisos de un ejercicio ABIERTO, no opciones de selección: el reactivo no
// tiene clave y CADA renglón con letra lleva su propio espacio de respuesta
// («a) 3/6 y 1/2 → ¿Son equivalentes? ____»). Sin esa evidencia completa, las
// líneas con letra son opciones de selección (aunque no haya clave docente).
const ESPACIO_RESPUESTA = /_{3,}|\.{4,}/
// Clasificación ÚNICA de un bloque de renglones con letra (auditoría, edición
// y reparación): incisos abiertos si el reactivo no tiene clave y cada renglón
// lleva su espacio de respuesta (o es solo el espacio); si no, opciones de
// selección, donde una opción vacía sigue siendo un defecto.
export const esBloqueDeIncisos = (r: Pick<Reactivo, 'claves'>, bloque: { texto: string }[]): boolean =>
  r.claves.length === 0 && bloque.length > 0 && bloque.every((o) => ESPACIO_RESPUESTA.test(o.texto))
export const sonIncisosAbiertos = (r: Reactivo): boolean =>
  r.opciones.size > 0 && esBloqueDeIncisos(r, r.apariciones ?? [...r.opciones.values()])
export const seccionesDe = (texto: string): Seccion_[] => estructuraDe(texto).secciones

// Reactivo y sección de una posición del texto.
export function ubicar(reactivos: Reactivo[], indice: number): { reactivo: Reactivo | null; seccion: Seccion } {
  for (const r of reactivos) {
    const clave = r.claves.find((c) => indice >= c.inicio && indice <= c.fin)
    if (clave) return { reactivo: r, seccion: clave.seccion }
    if (indice >= r.inicio && indice < r.fin) {
      const opcion = [...r.opciones.values()].some((o) => indice >= o.inicio && indice <= o.fin)
      return { reactivo: r, seccion: opcion ? 'opcion' : 'enunciado' }
    }
  }
  return { reactivo: null, seccion: reactivos.length && indice < reactivos[0].inicio ? 'encabezado' : 'texto' }
}


// Partes del texto que pertenecen a un reactivo (su bloque y su renglón de clave).
export const tramosDe = (r: Reactivo): [number, number][] => [[r.inicio, r.fin], ...r.claves.filter((c) => c.seccion === 'clave').map((c): [number, number] => [c.inicio, c.fin])]

// opciones_equivalentes: dos o más opciones con el mismo valor (sin afirmar que
// sean correctas: se registra aunque el enunciado no dé un resultado calculable).
// Integridad estructural (antes de cualquier cálculo): un reactivo con alguna
// de estas anomalías no se evalúa por valores hasta repararla; nunca queda
// como «no verificable» en silencio.
export type DefectoIntegridad = 'bloque_duplicado' | 'opciones_duplicadas' | 'letras_repetidas' | 'opcion_vacia' | 'denominador_cero' | 'opcion_autocorregida' | 'clave_sin_opcion' | 'numeracion_duplicada' | 'cantidad_opciones'
export const DEFECTOS_INTEGRIDAD: readonly DefectoIntegridad[] = ['bloque_duplicado', 'letras_repetidas', 'opcion_vacia', 'denominador_cero', 'opcion_autocorregida', 'clave_sin_opcion', 'numeracion_duplicada', 'cantidad_opciones']
export const DENOMINADOR_CERO = /\b\d+\s*\/\s*0+\b(?![.,]\d)/
// Autocorrección del generador dentro de una opción («4/16 no, mejor: 3/16»).
export const AUTOCORRECCION = /^(.*?)[\s,;—–-]*\b(?:no,?\s+mejor|mejor\s+dicho|quise\s+decir|perd[oó]n|corrijo|digo|en\s+realidad)\b[\s,:;—–-]*(.+)$/i
// Bloques de opciones: cada vez que la secuencia vuelve a la letra «a».
export function bloquesDe(r: Reactivo): NonNullable<Reactivo['apariciones']>[] {
  const bloques: NonNullable<Reactivo['apariciones']>[] = []
  for (const a of r.apariciones ?? []) { if (a.letra === 'a' || !bloques.length) bloques.push([]); bloques[bloques.length - 1].push(a) }
  return bloques
}
const textoComparable = (t: string) => plano(t).normalize('NFC').toLowerCase().replace(/\s+/g, ' ').replace(/\s*([/*÷+-])\s*/g, '$1').replace(/[\s.;,]+$/, '').trim()
// Numeración repetida DENTRO de un ámbito (un reinicio entre secciones es
// legítimo): claves «ámbito.número» que aparecen más de una vez.
export const claveDeNumeracion = (r: Pick<Reactivo, 'numero' | 'ambito'>) => `${r.ambito ?? 1}.${r.numero}`
export function numeracionRepetida(reactivos: readonly Reactivo[]): Set<string> {
  const vistos = new Set<string>()
  return new Set(reactivos.map(claveDeNumeracion).filter((k) => vistos.has(k) || !vistos.add(k)))
}
export function integridadDe(r: Reactivo, o: { opcionesEsperadas?: number | null; repetidos?: ReadonlySet<string> } = {}): DefectoIntegridad[] {
  const defectos = new Set<DefectoIntegridad>()
  const apariciones = r.apariciones ?? []
  const bloques = bloquesDe(r)
  const letras = apariciones.map((a) => a.letra)
  if (bloques.length > 1 && bloques.filter((b) => b.length >= 2).length > 1) defectos.add('bloque_duplicado')
  else if (new Set(letras).size !== letras.length) defectos.add('letras_repetidas')
  // Espacios de respuesta de incisos abiertos: no son opciones vacías.
  const incisos = new Set(bloques.filter((b) => esBloqueDeIncisos(r, b)).flat())
  for (const a of apariciones) {
    if (VACIO.test(a.texto) && !incisos.has(a)) defectos.add('opcion_vacia')
    if (DENOMINADOR_CERO.test(a.texto)) defectos.add('denominador_cero')
    if (AUTOCORRECCION.test(a.texto)) defectos.add('opcion_autocorregida')
  }
  if (r.opciones.size && r.claves.some((c) => c.letra && !r.opciones.has(c.letra))) defectos.add('clave_sin_opcion')
  // Duplicación LITERAL (texto idéntico tras normalización conservadora:
  // espacios, mayúsculas, signos finales y variantes de −/×), distinta de la
  // equivalencia matemática entre opciones diferentes. Independiente de la
  // polaridad; con letras repetidas o bloques duplicados ya hay otro defecto.
  if (!defectos.has('bloque_duplicado') && !defectos.has('letras_repetidas') && !sonIncisosAbiertos(r)) {
    const textos = [...r.opciones.values()].map((x) => textoComparable(x.texto)).filter(Boolean)
    if (new Set(textos).size !== textos.length) defectos.add('opciones_duplicadas')
  }
  if (o.repetidos?.has(claveDeNumeracion(r))) defectos.add('numeracion_duplicada')
  if (o.opcionesEsperadas && r.opciones.size >= 2 && !sonIncisosAbiertos(r) && !defectos.has('bloque_duplicado') && new Set(letras).size !== o.opcionesEsperadas) defectos.add('cantidad_opciones')
  return [...defectos]
}

// Zona de cada reactivo: su bloque y, si existe, su explicación en la
// sección de claves (desde su renglón de clave hasta la clave siguiente).
// Sirve para ubicar un fragmento en su reactivo.
// Cada zona lleva la identidad de su reactivo (id interno y ámbito), además
// de su número visible.
export type ZonaReactivo = { numero: number; id: string; ambito: number; inicio: number; fin: number }
export function zonasDeReactivos(texto: string): ZonaReactivo[] {
  const { reactivos, secciones } = estructuraDe(texto)
  const zonas: ZonaReactivo[] = reactivos.map((r) => ({ numero: r.numero, id: r.id!, ambito: r.ambito!, inicio: r.inicio, fin: r.fin }))
  const claves = reactivos.flatMap((r) => r.claves.filter((c) => c.seccion === 'clave').map((c) => ({ numero: r.numero, id: r.id!, ambito: r.ambito!, inicio: c.inicio }))).sort((a, b) => a.inicio - b.inicio)
  // La explicación de una clave llega hasta la clave siguiente o el fin de su
  // sección de claves (nunca abarca el puntaje u otra sección posterior).
  // Un subtítulo interno («PARTE 2») tampoco pertenece a la explicación anterior.
  const finDeSeccion = (pos: number) => { const s = secciones.find((x) => x.tipo === 'claves' && pos >= x.inicio && pos < x.fin); return Math.min(s?.fin ?? texto.length, ...(s?.subtitulos.filter((p) => p > pos) ?? [])) }
  claves.forEach((c, i) => zonas.push({ numero: c.numero, id: c.id, ambito: c.ambito, inicio: c.inicio, fin: Math.min(claves[i + 1]?.inicio ?? texto.length, finDeSeccion(c.inicio)) }))
  return zonas
}
// Tramo COMPLETO de cada reactivo (fuente común de paginación y edición): el
// tramo leído (r.fin) termina en la primera línea en blanco cuando lo que
// sigue no son opciones, pero tablas, renglones de respuesta, incisos,
// recuadros y columnas para relacionar también son parte del ejercicio. Un
// reactivo abarca hasta el siguiente reactivo o el fin de su sección; un
// título visible posterior a su tramo leído (la sección que sigue) lo cierra.
//   - fin: fin del contenido del tramo (sin renglones vacíos finales).
//   - cierre: en el ÚLTIMO reactivo de su sección, inicio de los bloques de
//     prosa finales posteriores a su tramo leído (un cierre o una indicación
//     general sin título); null si no hay. La edición no los toma como parte
//     del reactivo (se conservan); la paginación los mantiene juntos.
export type TramoReactivo = { numero: number; id: string; ambito: number; inicio: number; fin: number; cierre: number | null }
const TITULO_VISIBLE = /^\s*(?:#{1,6}\s|[\p{Extended_Pictographic}])/u
export const esTituloVisible = (l: string) => TITULO_VISIBLE.test(l) || (/[A-ZÁÉÍÓÚÑ]{4}/.test(l) && l.trim() === l.trim().toUpperCase() && !/[?¿]/.test(l) && l.trim().length < 70)
// Bloque con espacio o material del ejercicio (no prosa de cierre): renglones
// para responder, tablas, recuadros, casillas, incisos, viñetas, rótulos que
// terminan en dos puntos o un renglón de respuesta.
const MATERIAL_DE_EJERCICIO = /_{3,}|\.{4,}|\||\[[^\]]*\]|\(\s*\)|^\s*(?:[a-zA-Z]|\d{1,2})\s*[).]\s|^\s*[-•*]\s|:\s*$|^\s*(?:respuesta|r)\s*:/im
export function tramosDeReactivos(texto: string, estructura: Pick<ReturnType<typeof estructuraDe>, 'reactivos' | 'secciones'> = estructuraDe(texto)): TramoReactivo[] {
  const ordenados = [...estructura.reactivos].sort((a, b) => a.inicio - b.inicio)
  return ordenados.map((r, k) => {
    const seccion = estructura.secciones.find((x) => x.inicio <= r.inicio && r.inicio < x.fin)
    const limite = Math.max(r.fin, Math.min(ordenados[k + 1]?.inicio ?? texto.length, seccion?.fin ?? texto.length))
    const leido = r.inicio + texto.slice(r.inicio, r.fin).trimEnd().length
    // Renglones posteriores al tramo leído, en bloques separados por renglones vacíos.
    const bloques: { inicio: number; fin: number }[] = []
    let pos = r.fin, abierto: { inicio: number; fin: number } | null = null
    for (const l of texto.slice(r.fin, limite).split('\n')) {
      const ini = pos
      pos += l.length + 1
      if (!l.trim()) { abierto = null; continue }
      if (esTituloVisible(l)) break
      if (abierto) abierto.fin = ini + l.length
      else { abierto = { inicio: ini, fin: ini + l.length }; bloques.push(abierto) }
    }
    const fin = Math.max(leido, bloques.at(-1)?.fin ?? leido)
    // Cierre: solo en el último reactivo de su sección (antes del siguiente
    // reactivo, todo lo intermedio es del ejercicio anterior).
    let cierre: number | null = null
    const ultimo = !ordenados[k + 1] || (!!seccion && ordenados[k + 1].inicio >= seccion.fin)
    if (ultimo) for (let i = bloques.length - 1; i >= 0 && !MATERIAL_DE_EJERCICIO.test(texto.slice(bloques[i].inicio, bloques[i].fin)); i--) cierre = bloques[i].inicio
    return { numero: r.numero, id: r.id ?? `${r.ambito ?? 1}.${r.numero}`, ambito: r.ambito ?? 1, inicio: r.inicio, fin, cierre }
  })
}
// Recursos visuales que un reactivo afirma INCLUIR en el material y que su
// tramo no contiene (sin IA; categorías de recurso, nunca temas). Distingue:
//   - afirma incluir: el enunciado se refiere al recurso como parte del
//     material («observa las siguientes imágenes», «en la figura», «el mapa
//     de abajo»);
//   - presente: SOLO una imagen insertada (Markdown o HTML); un marcador
//     textual («[imagen: un cubo de hielo]») no muestra nada al alumno;
//   - espacio intencional para dibujar: el alumno lo produce («dibuja…»,
//     «[espacio para dibujar]»): no es un recurso referido;
//   - recurso externo: libro, página, revista, periódico, internet, pizarrón,
//     cartel, pantalla, lo que muestra el maestro: no se exige en el material;
//   - observación del entorno («observa a tu alrededor», «el cielo») sin
//     nombrar un recurso del material: no es una referencia.
const RECURSO_VISUAL = String.raw`(?:im[aá]gen(?:es)?|figuras?|ilustraci[oó]n(?:es)?|fotograf[ií]as?|fotos?|gr[aá]ficas?|mapas?|esquemas?|diagramas?|dibujos?|l[aá]minas?)(?![\p{L}])`
const DEICTICO = String.raw`(?:siguientes?|de\s+abajo|a\s+continuaci[oó]n|que\s+se\s+muestran?|mostrad[ao]s?|anteriores?|de\s+arriba)`
// Solo afirmaciones FUERTES de inclusión: un deíctico del material o la orden
// de observar el recurso. Una mención narrativa («la distancia en el mapa» de
// un problema, «el perímetro de la figura») no afirma que el material lo traiga.
const AFIRMA_INCLUIR = new RegExp(String.raw`(?<![\p{L}])(?:(?:l[ao]s?|el|est[ae]s?|cada)\s+${RECURSO_VISUAL}\s+${DEICTICO}|(?:l[ao]s?|est[ae]s?)\s+siguientes?\s+${RECURSO_VISUAL}|(?:observa|observen|mira|miren|analiza|analicen|f[ií]jate\s+en)\s+(?:con\s+atenci[oó]n\s+)?(?:l[ao]s?|el|est[ae]s?)\s+${RECURSO_VISUAL})`, 'iu')
const RECURSO_EXTERNO = /\b(?:libros?|p[aá]ginas?|revistas?|peri[oó]dicos?|internet|pizarr[oó]n|pizarra|carteles?|pantalla|proyect\w*|tu\s+maestr[oa]|el\s+maestr[oa]|la\s+maestra|tu\s+cuaderno|tu\s+entorno|a\s+tu\s+alrededor)\b/iu
const PRODUCE_EL_ALUMNO = /\b(?:dibuja|dibujen|dibujar|traza|trazar|ilustra|ilustren|colorea|representa\s+con\s+un\s+dibujo)\b/iu
const PRESENTE = /!\[[^\]]*\]\([^)]+\)|<img\b/i
export function recursosReferidosAusentes(texto: string, estructura: Pick<ReturnType<typeof estructuraDe>, 'reactivos' | 'secciones'> = estructuraDe(texto)): { reactivo: number; ambito: number; referencia: string }[] {
  const ausentes: { reactivo: number; ambito: number; referencia: string }[] = []
  for (const t of tramosDeReactivos(texto, estructura)) {
    const tramo = texto.slice(t.inicio, t.fin)
    if (PRESENTE.test(tramo)) continue
    // Cada oración por separado: lo externo o lo que produce el alumno solo
    // exime a la oración que lo dice.
    let desde = 0
    for (const oracion of tramo.split(/(?<=[.:;!?])\s+|\n/)) {
      const posicion = tramo.indexOf(oracion, desde)
      desde = posicion + oracion.length
      const m = oracion.match(AFIRMA_INCLUIR)
      if (!m || RECURSO_EXTERNO.test(oracion) || PRODUCE_EL_ALUMNO.test(oracion)) continue
      // Recurso descrito en el propio material: los elementos que siguen a la
      // referencia (opciones, incisos, lista o casillas) tienen contenido; si
      // solo son espacios para responder, el recurso falta.
      const elementos = clasificarRenglones(tramo.slice(desde)).filter((x) => x.clase === 'letra' || x.clase === 'numerado' || x.clase === 'casilla')
      const descritos = elementos.filter((x) => x.contenido.replace(/^\(?[a-eA-E][).]\s*|^\(\s*\)\s*|_{2,}|\.{3,}/g, ' ').trim().split(/\s+/).filter((w) => /\p{L}/u.test(w)).length >= 3)
      if (descritos.length >= 2) continue
      ausentes.push({ reactivo: t.numero, ambito: t.ambito, referencia: m[0].trim() })
      break
    }
  }
  return ausentes
}
// Fin EDITABLE del reactivo: su tramo completo sin el cierre final.
export const finEditable = (texto: string, t: TramoReactivo) => t.cierre === null ? t.fin : t.inicio + texto.slice(t.inicio, t.cierre).trimEnd().length
// Patrones de las opciones (observación, nunca defecto ni advertencia): reparto
// de las claves por letra, racha más larga de la misma letra y reactivos cuya
// correcta es claramente la opción más larga (pista involuntaria).
export function patronesDeOpciones(texto: string): { claves: Record<string, number>; racha: number; correctaMasLarga: number; total: number } {
  const claves: Record<string, number> = {}
  let racha = 0, actual = 0, previa: string | null = null, correctaMasLarga = 0, total = 0
  for (const r of reactivosDe(texto)) {
    const letra = r.claves.find((c) => c.letra)?.letra
    if (!letra || r.opciones.size < 3 || !r.opciones.has(letra)) continue
    total++
    claves[letra] = (claves[letra] ?? 0) + 1
    actual = letra === previa ? actual + 1 : 1; previa = letra; racha = Math.max(racha, actual)
    const largo = r.opciones.get(letra)!.texto.trim().length
    const otras = [...r.opciones].filter(([l]) => l !== letra).map(([, o]) => o.texto.trim().length)
    if (otras.length && largo > Math.max(...otras) * 1.2) correctaMasLarga++
  }
  return { claves, racha, correctaMasLarga, total }
}
export const reactivoEnPosicion = (zonas: ReturnType<typeof zonasDeReactivos>, pos: number) => zonas.find((z) => pos >= z.inicio && pos < z.fin)?.numero ?? null
export const zonaEnPosicion = (zonas: ReturnType<typeof zonasDeReactivos>, pos: number) => zonas.find((z) => pos >= z.inicio && pos < z.fin) ?? null

// Palabras con letras latinas mezcladas con letras de otro alfabeto
// (cirílico, griego, armenio): «subliман», «αgua». Exige al menos 3 letras
// latinas, así que no marca fórmulas ni unidades («2πr», «Δt», «μm») ni
// palabras escritas por completo en otro alfabeto. Solo DETECTA: nunca se
// translitera (la coincidencia con una tabla no prueba la palabra correcta).
const MEZCLA = /(?=(?:[^\s]*?\p{Script=Latin}){3})(?=\S*[\p{Script=Cyrillic}\p{Script=Greek}\p{Script=Armenian}])[\p{L}\p{M}]+/gu
export function palabrasMezcladas(texto: string): { palabra: string; posicion: number }[] {
  return [...texto.matchAll(MEZCLA)].map((m) => ({ palabra: m[0], posicion: m.index! }))
}

// Igualdades EXPLÍCITAS escritas en cualquier parte de un texto (enunciado,
// explicación, procedimiento), sin depender de encabezados: cadenas
// «expr = expr (= expr…)» con enteros, fracciones, paréntesis, signos y
// + − × ÷, evaluadas con aritmética racional exacta (precedencia incluida).
// Se comprueban solo las inequívocas: al menos un lado con operación; nunca
// decimales, porcentajes, unidades, variables o letras pegadas, ni
// expresiones precedidas por una palabra que las modifica («1/2 de 8 = 4»,
// «por», «entre», «veces»). «≈» o «aproximadamente» no son «=». Lo que no se
// interpreta con certeza no se juzga.
const NUM_IG = String.raw`\d+(?:\s*\/\s*\d+)?`
const TERM_IG = String.raw`(?:\(\s*)*-?\s*${NUM_IG}(?:\s*\))*`
const EXPR_IG = String.raw`${TERM_IG}(?:\s*[-+*÷]\s*${TERM_IG})*`
const CADENA_IG = new RegExp(String.raw`(?<![\p{L}\d.,/%°)])(?<!\b(?:de|del|por|entre|veces|aprox(?:imadamente)?)\s+)(${EXPR_IG})((?:\s*=\s*${EXPR_IG})+)(?![\p{L}\d%°(/]|\s*\/|[.,]\d)`, 'giu')
// Una cadena se juzga solo COMPLETA: si lo que la rodea continúa la expresión
// (un operador o un paréntesis abierto antes, un operador, «=» o un paréntesis
// cerrado después) es el fragmento de una expresión que no se interpretó entera
// («(descuento ÷ precio) × 100 = (90 ÷ 600) × 100 = 15 %»): no comprobable,
// nunca incorrecta. Antes de un «=» solo se admite un rótulo sin operaciones ni
// números («Porcentaje = (90 ÷ 600) × 100 = 15»).
export function igualdadesDe(texto: string): { verificadas: number; incorrectas: string[]; noComprobables: number } {
  let verificadas = 0
  let noComprobables = 0
  const incorrectas: string[] = []
  const t = plano(texto).replace(/([\d)])\s+x\s+([\d(])/gi, '$1 * $2')
  for (const m of t.matchAll(CADENA_IG)) {
    const antes = t.slice(0, m.index), despues = t.slice(m.index! + m[0].length)
    const rotulo = /=\s*$/.test(antes) ? antes.replace(/=\s*$/, '').split(/[=.;:\n]/).pop() ?? '' : null
    if (/[-+*÷×(]\s*$/.test(antes) || (rotulo !== null && /[\d+*÷×/()-]/.test(rotulo)) || /^\s*(?:[-+*÷×=)]|\/)/.test(despues)) { noComprobables++; continue }
    const partes = m[0].split('=').map((x) => x.trim())
    if (!partes.some((x) => /\d\s*[-+*÷]\s*[\d(-]|\)\s*[-+*÷]/.test(x))) continue
    const valores = partes.map((x) => evaluar(x) ?? racional(x.replace(/[()\s]/g, '')))
    if (valores.some((v) => !v)) continue
    verificadas++
    if (valores.some((v, i) => i > 0 && !iguales(v, valores[i - 1]))) incorrectas.push(m[0].trim())
  }
  return { verificadas, incorrectas, noComprobables }
}

// Distractores condicionados: una opción que NO es la clave formada por un
// contenido + una cláusula restrictiva («— pero solo si…», «siempre que…»).
// Nunca es un defecto comprobado por sí solo: la condición puede cambiar la
// validez de la proposición completa y su irrelevancia no se demuestra con
// marcadores léxicos. Son SEÑALES para la revisión semántica:
// - valor_correcto: el contenido es un valor (fracción, decimal o porcentaje)
//   igual a la respuesta correcta según el comparador de valores;
// - misma_respuesta: repite literalmente la respuesta correcta o su misma
//   respuesta polar («Sí, pero solo si…» frente a «Sí, porque…»).
// La clave nunca se juzga; solo se evalúa en enunciados afirmativos (en los
// de excepción las equivalencias son intencionales).
const CONDICION_RESTRICTIVA = /^(.*?)[\s,;:—–-]*(?:\bpero\s+)?(?:\b(?:s[oó]lo|solamente|[uú]nicamente)\s+(?:si|cuando)\b|\bsiempre\s+(?:y\s+)?(?:que|cuando)\b|\ba\s+menos\s+que\b)/iu
// Valor puro con el comparador existente (racional); el porcentaje es el
// mismo valor entre 100 («50 %» = 1/2).
const valorPuro = (t: string): Q | null => {
  const m = t.trim().match(/^([-−]?\d+(?:[.,]\d+)?(?:\s*\/\s*\d+)?)\s*(%)?$/u)
  if (!m) return null
  const v = racional(m[1].replace('−', '-'))
  return v && m[2] ? racional(`${v[0]}/${v[1] * 100}`) : v
}
const polarDe = (t: string) => /^(si|no)\b/.exec(t.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().trim())?.[1] ?? null
export type SenalCondicionada = { letra: string; tipo: 'valor_correcto' | 'misma_respuesta' }
export function distractoresCondicionados(r: Reactivo): SenalCondicionada[] {
  const letraClave = r.claves.find((c) => c.letra)?.letra
  const correcta = letraClave ? r.opciones.get(letraClave)?.texto.trim() : undefined
  if (!letraClave || !correcta) return []
  const vCorrecta = valorPuro(correcta)
  const salida: SenalCondicionada[] = []
  for (const [letra, o] of r.opciones) {
    if (letra === letraClave) continue
    const previo = o.texto.trim().match(CONDICION_RESTRICTIVA)?.[1]?.trim().replace(/[\s,;:—–-]+$/u, '')
    if (!previo) continue
    if (vCorrecta && iguales(valorPuro(previo), vCorrecta)) salida.push({ letra, tipo: 'valor_correcto' })
    else if (previo.toLowerCase() === correcta.toLowerCase().replace(/[.;,]\s*$/, '') || (polarDe(previo) && polarDe(previo) === polarDe(correcta))) salida.push({ letra, tipo: 'misma_respuesta' })
  }
  return salida
}
// Señales semánticas deterministas del material (NO son defectos comprobados
// ni se muestran como advertencia): solo en enunciados afirmativos.
export function senalesSemanticas(texto: string): { reactivo: number; ambito: number; senal: 'distractor_condicionado'; tipo: SenalCondicionada['tipo'] }[] {
  return reactivosDe(texto).filter((r) => polaridadDe(r.enunciado) === 'afirmativa').flatMap((r) => distractoresCondicionados(r).map((x) => ({ reactivo: r.numero, ambito: r.ambito ?? 1, senal: 'distractor_condicionado' as const, tipo: x.tipo })))
}

export type Problema = DefectoIntegridad | 'clave_incorrecta' | 'multiples_correctas' | 'sin_opcion_correcta' | 'opciones_equivalentes' | 'respuesta_incorrecta' | 'procedimiento_incorrecto' | 'operacion_incorrecta' | 'respuesta_inconsistente_con_operacion'
export type EstadoReactivo = {
  numero: number
  // La respuesta se comprueba contra el enunciado (directo o inverso).
  verificable: boolean
  tipo: 'directo' | 'inverso' | 'comparacion' | 'igualdad' | null
  // Polaridad del enunciado (polaridadDe): con «ambigua» no hay conclusión.
  polaridad: Polaridad
  correctas: string[]
  letraClave: string | null
  // Aritmética explícita de la solución (no prueba el planteamiento).
  operaciones: { verificadas: number; incorrectas: number }
  problemas: Problema[]
}

// Procedimiento encadenado de una respuesta abierta: cada igualdad entre
// partes numéricas debe cumplirse; devuelve el valor final o null.
function procedimiento(valor: string): { final: Q | null; correcto: boolean; igualdades: number } {
  let correcto = true
  let final: Q | null = null
  let igualdades = 0
  for (const tramo of plano(valor).split(/[,;]|\b(?:entonces|luego|por lo tanto|y)\b/i)) {
    // Unidades junto a los números («20 m + 10 m») no cambian la aritmética.
    // Con prosa alrededor («…y luego se suma: 2/4 + 1/4 = 3/4»), cuenta la
    // expresión pegada a cada «=»: el final del primer lado y el inicio del último.
    const crudas = sinAclaraciones(tramo).split('=').map((p) => p.replace(/(\d)\s*[\p{L}²³]+\.?/gu, '$1').trim()).filter(Boolean)
    const EXPR = String.raw`[\d(][\d\s.,/+*÷()-]*[\d)]|\d`
    const partes = crudas.length > 1 ? crudas.map((p, i) => (i === 0 ? p.match(new RegExp(`(?:${EXPR})\\s*$`))?.[0] : i === crudas.length - 1 ? p.match(new RegExp(`^\\s*(?:${EXPR})`))?.[0] : p)?.trim() ?? p) : crudas
    const valores = partes.map((p) => evaluar(p) ?? racional(p))
    if (valores.some((v) => !v)) {
      // Tramo en prosa sin igualdades («el resultado es 3/8»): cuenta su
      // número final; con igualdades no interpretables, no se juzga.
      const ultimo = partes.length === 1 ? partes[0].match(/(\d+\s*\/\s*\d+|\d+(?:[.,]\d+)?)\s*\.?$/) : null
      if (ultimo) final = racional(ultimo[1])
      continue
    }
    if (valores.length > 1) { igualdades++; if (valores.some((v) => !iguales(v, valores[0]))) correcto = false }
    if (valores.length) final = valores[valores.length - 1]
  }
  return { final, correcto, igualdades }
}

// Resultados finales escritos en las explicaciones y procedimientos de un
// reactivo (para comprobar que una clave corregida no los contradiga).
export function resultadosEscritos(r: Reactivo): Q[] {
  return r.operaciones.map((op) => procedimiento(op).final).filter((v): v is Q => !!v)
}

// Número final de una respuesta redactada («El perímetro es de 60 metros.»).
function numeroFinal(valor: string): Q | null {
  const m = plano(valor.replace(/\([^)]*\)/g, ' ')).match(/(\d+\s*\/\s*\d+|\d+(?:[.,]\d+)?)(?!.*\d)/)
  return m ? racional(m[1]) : null
}

export function evaluarReactivo(r: Reactivo): EstadoReactivo {
  const letraClave = r.claves.find((c) => c.letra)?.letra ?? null
  const problemas: Problema[] = []
  // Operaciones explícitas (soluciones y explicaciones): aritmética interna.
  const operaciones = { verificadas: 0, incorrectas: 0 }
  let resultadoEscrito: Q | null = null
  const directo = operacionDe(r.enunciado)
  // Problema redactado (sin operación en el enunciado): también cuentan las
  // operaciones escritas en sus líneas de respuesta o solución.
  const escritas = directo ? r.operaciones : [...r.operaciones, ...(r.opciones.size ? [] : r.claves.map((c) => c.valor))]
  for (const op of escritas) {
    const p = procedimiento(op)
    if (!p.igualdades) continue
    operaciones.verificadas += p.igualdades
    if (!p.correcto) { operaciones.incorrectas++; problemas.push('operacion_incorrecta') }
    resultadoEscrito = p.final
  }
  const polaridad = polaridadDe(r.enunciado)
  const base: EstadoReactivo = { numero: r.numero, verificable: false, tipo: null, polaridad, correctas: [], letraClave, operaciones, problemas }
  // Integridad primero: con anomalías estructurales no hay conclusión por
  // valores (la vista por letra no es confiable), pero el defecto queda.
  // Las opciones duplicadas no impiden evaluar por valores (cada letra sigue
  // siendo única), pero el defecto se conserva en cualquier polaridad.
  const integridadTotal = integridadDe(r)
  const integridad = integridadTotal.filter((d) => d !== 'cantidad_opciones' && d !== 'numeracion_duplicada' && d !== 'opciones_duplicadas')
  if (integridad.length) return { ...base, problemas: [...new Set([...problemas, ...integridad])] }
  if (integridadTotal.includes('opciones_duplicadas')) problemas.push('opciones_duplicadas')
  // Incisos abiertos (clasificación única): espacios para responder, no
  // opciones de selección; no hay respuesta correcta ni equivalencias que evaluar.
  if (sonIncisosAbiertos(r)) return { ...base, problemas: [...new Set(problemas)] }
  // Polaridad ambigua: ninguna conclusión sobre la respuesta (ni clave, ni
  // correctas, ni opciones equivalentes); la aritmética explícita y la
  // estructura siguen comprobándose.
  if (polaridad === 'ambigua') return { ...base, problemas: [...new Set(problemas)] }
  // Condición exacta sobre cada opción («mayor que ambos factores»): se
  // comprueba aunque la pregunta no pida un valor.
  const comparacion = comparacionDe(r.enunciado)
  const operaciones_ = comparacion && r.opciones.size >= 2 ? [...r.opciones].map(([l, o]) => [l, operacionBinaria(o.texto)] as const) : []
  if (comparacion && operaciones_.length && operaciones_.every(([, o]) => o)) {
    const correctas = segunPolaridad(operaciones_.map(([l]) => l), operaciones_.filter(([, o]) => cumpleComparacion(o!, comparacion)).map(([l]) => l), polaridad)
    if (!correctas.length) problemas.push('sin_opcion_correcta')
    if (correctas.length > 1) problemas.push('multiples_correctas')
    for (const c of r.claves) if (c.letra && !correctas.includes(c.letra)) problemas.push('clave_incorrecta')
    return { ...base, verificable: true, tipo: 'comparacion', correctas, problemas: [...new Set(problemas)] }
  }
  // Igual a un valor dado: correctas = opciones con ese valor.
  const igualdad = objetivoDeIgualdad(r.enunciado)
  if (igualdad && r.opciones.size >= 2) {
    const unidadI = unidadComun([...r.opciones.values()].map((o) => o.texto))
    const valoresI = [...r.opciones].map(([l, o]) => [l, valorDe(o.texto, unidadI)] as const)
    if (valoresI.every(([, v]) => v)) {
      const correctas = segunPolaridad(valoresI.map(([l]) => l), valoresI.filter(([, v]) => iguales(v, igualdad)).map(([l]) => l), polaridad)
      if (!correctas.length) problemas.push('sin_opcion_correcta')
      if (correctas.length > 1) problemas.push('multiples_correctas')
      for (const c of r.claves) if (c.letra && !correctas.includes(c.letra)) problemas.push('clave_incorrecta')
      // Distractores del mismo valor: defecto solo en afirmativa (en negativa
      // los distractores cumplen el predicado y pueden valer lo mismo).
      const grupos = new Map<string, string[]>()
      for (const [l, v] of valoresI) if (!iguales(v, igualdad)) grupos.set(`${v![0]}/${v![1]}`, [...(grupos.get(`${v![0]}/${v![1]}`) ?? []), l])
      if (polaridad === 'afirmativa' && [...grupos.values()].some((ls) => ls.length > 1)) problemas.push('opciones_equivalentes')
      return { ...base, verificable: true, tipo: 'igualdad', correctas, problemas: [...new Set(problemas)] }
    }
  }
  // Pregunta por una propiedad (no por el valor): no verificable. Dos
  // opciones del mismo valor siguen siendo un defecto, salvo que se pregunte
  // por una forma concreta.
  if (objetivoDelEnunciado(r.enunciado) === 'propiedad') {
    if (polaridad === 'afirmativa' && r.opciones.size >= 2 && !preguntaPorForma(r.enunciado)) {
      const unidadP = unidadComun([...r.opciones.values()].map((o) => o.texto))
      const valoresP = [...r.opciones.values()].map((o) => { const op = operacionBinaria(o.texto); return op ? valorOperacion(op) : valorDe(o.texto, unidadP) })
      if (valoresP.every((v) => v) && new Set(valoresP.map((v) => `${v![0]}/${v![1]}`)).size < valoresP.length) problemas.push('opciones_equivalentes')
    }
    return { ...base, problemas: [...new Set(problemas)] }
  }
  if (r.opciones.size) {
    const textos = [...r.opciones.values()].map((o) => o.texto)
    const unidad = unidadComun(textos)
    const valores = [...r.opciones].map(([letra, o]) => [letra, valorDe(o.texto, unidad)] as const)
    // Inverso: el enunciado da el resultado y las opciones son operaciones.
    const opcionesConOperacion = textos.some((t) => /[\d)]\s*(?:[-+*:−–×·÷]|\sx\s)\s*[\d(]/.test(t))
    const esperado = directo ?? (opcionesConOperacion ? objetivoDe(r.enunciado) : null)
    if (valores.some(([, v]) => !v)) return { ...base, problemas: [...new Set(problemas)] }
    // Clases de equivalencia entre opciones (fuera del grupo de las correctas).
    const grupos = new Map<string, string[]>()
    for (const [letra, v] of valores) { const k = `${v![0]}/${v![1]}`; grupos.set(k, [...(grupos.get(k) ?? []), letra]) }
    const claveEsperada = esperado ? `${esperado[0]}/${esperado[1]}` : null
    if (polaridad === 'afirmativa' && [...grupos].some(([k, ls]) => ls.length > 1 && k !== claveEsperada)) problemas.push('opciones_equivalentes')
    if (!esperado) return { ...base, problemas: [...new Set(problemas)] }
    const correctas = segunPolaridad(valores.map(([l]) => l), valores.filter(([, v]) => iguales(v, esperado)).map(([l]) => l), polaridad)
    if (!correctas.length) problemas.push('sin_opcion_correcta')
    if (correctas.length > 1) problemas.push('multiples_correctas')
    for (const c of r.claves) if (c.letra && !correctas.includes(c.letra)) problemas.push('clave_incorrecta')
    return { ...base, verificable: true, tipo: directo ? 'directo' : 'inverso', correctas, problemas: [...new Set(problemas)] }
  }
  const respuestas = r.claves.filter((c) => c.valor)
  // Respuesta abierta: el complemento no existe; solo se juzga en afirmativa.
  if (polaridad !== 'afirmativa') return { ...base, problemas: [...new Set(problemas)] }
  // Problema redactado: sin operación en el enunciado, solo se comprueba que
  // la respuesta coincida con la operación escrita (no el planteamiento).
  if (!directo) {
    if (resultadoEscrito) for (const c of respuestas) { const n = numeroFinal(c.valor); if (n && !iguales(n, resultadoEscrito)) problemas.push('respuesta_inconsistente_con_operacion') }
    return { ...base, problemas: [...new Set(problemas)] }
  }
  let verificable = false
  for (const c of respuestas) {
    const p = procedimiento(c.valor)
    if (!p.final) continue
    verificable = true
    if (!p.correcto) problemas.push('procedimiento_incorrecto')
    if (!iguales(p.final, directo)) problemas.push('respuesta_incorrecta')
  }
  return { ...base, verificable, tipo: verificable ? 'directo' : null, problemas: [...new Set(problemas)] }
}

// Observaciones de calidad didáctica (no errores matemáticos): distribución
// de las claves de opción múltiple. Criterio estadístico configurable: con n
// claves y k opciones por reactivo, la letra más frecuente (m veces) es
// «sesgada» si la probabilidad de verla m o más veces por azar (binomial con
// p = 1/k, corregida por las k letras) es menor que alfa. Todas iguales con
// al menos 4 claves → «uniformes».
export const CONFIG_CALIDAD = { alfa: 0.05, minimoReactivos: 5 }
const combinaciones = (n: number, r: number) => { let c = 1; for (let i = 1; i <= r; i++) c = (c * (n - r + i)) / i; return c }
const colaBinomial = (n: number, m: number, p: number) => { let t = 0; for (let j = m; j <= n; j++) t += combinaciones(n, j) * p ** j * (1 - p) ** (n - j); return t }
export type Observacion = 'claves_uniformes' | 'claves_sesgadas'
export function observarClaves(estados: EstadoReactivo[], opcionesPorReactivo = 4, cfg = CONFIG_CALIDAD): Observacion[] {
  const letras = estados.map((e) => e.letraClave).filter((l): l is string => !!l)
  if (letras.length < 4) return []
  const m = Math.max(...[...new Set(letras)].map((l) => letras.filter((x) => x === l).length))
  if (m === letras.length) return ['claves_uniformes']
  if (letras.length < cfg.minimoReactivos || opcionesPorReactivo < 2) return []
  const p = Math.min(1, opcionesPorReactivo * colaBinomial(letras.length, m, 1 / opcionesPorReactivo))
  return p < cfg.alfa ? ['claves_sesgadas'] : []
}

// Coherencia del material (estructural): puntaje por reactivo × cantidad =
// total; escalas de rúbricas dentro del rango posible, sin huecos ni traslapes.
export type Incoherencia = 'puntaje_incoherente' | 'escala_fuera_de_rango' | 'escala_con_huecos' | 'escala_traslapada' | 'escala_incompleta'
// ---------- Lectura canónica del puntaje y la escala ----------
// UNA interpretación para la generación (residuales), V3-A (normalización)
// y la ampliación por anexo: valor por reactivo, total (total, puntaje
// máximo, puntos posibles, «sobre N puntos»), escala de desempeño (rangos),
// fórmulas de conversión y ponderaciones por sección. Las cifras que no
// pertenecen a nada de eso quedan en «resto».
// rangos: abierto «inferior» («menos de 5 puntos») llega al mínimo alcanzable;
// abierto «superior» («más de 12») llega al tope. inicio −1: sin cifra escrita.
// calificacion: escala de calificación DISTINTA del puntaje bruto (fórmula
// «× 10 ÷ N» y tabla «N aciertos → calificación»); sus cifras nunca cuentan
// como puntos.
// formulas: conversiones «× E ÷ D» (o «÷ D × E») con su BASE: aciertos (D = cantidad
// de reactivos), puntos obtenidos (D = puntaje bruto) o sin rótulo (null), y la
// posición del divisor en la sección (para actualizarlo de forma determinista).
export type FormulaDeCalificacion = { base: 'aciertos' | 'puntos' | null; escala: string; divisor: string; inicioDivisor: number }
export type LecturaPuntaje = { formulas?: FormulaDeCalificacion[]; calificacion?: { escala: number; escalaTexto?: string; filas: { aciertos: number; valor: string; unidad?: 'aciertos' | 'puntos' }[]; porcentaje?: boolean } | null; equivalencias?: { reactivos: number; puntos: number }[]; valorTexto?: string | null; totalTexto?: string | null; valor: number | null; total: number | null; rangos: { bajo: number; alto: number; aciertos: boolean; inicio: number; abierto?: 'inferior' | 'superior' }[]; denominadores: number[]; ponderaciones: { puntos: number; desde: number | null; hasta: number | null }[]; penalizacion: boolean; resto: number[] }
const numeroDe = (t: string) => Number(t.replace(',', '.'))
// Patrones compartidos (texto normalizado, sin acentos) de valor y total.
const UNIDAD_PUNTAJE = String.raw`(?:pregunta|reactivo|ejercicio|problema|acierto|respuesta)s?(?:\s+correct[oa]s?)?`
// Lectura canónica del valor por reactivo y del total. Además de las
// etiquetas («Total: 10», «Puntaje total: 10 puntos», «sobre 10 puntos»), una
// expresión natural cuenta si la palabra que la marca (total, máximo, sobre;
// «cada» para el valor) está unida a la cifra CON SU UNIDAD solo por un
// puente de vocabulario cerrado (verbos copulativos, artículos y sustantivos
// de calificación): «El puntaje total es de 10 puntos», «un valor total de
// 10 puntos», «La puntuación máxima es de 10 puntos», «En total se pueden
// obtener 10 puntos», «10 puntos en total». Una cifra que solo comparte la
// oración con «total» (o que cuenta reactivos) no lo es.
const PUENTE = String.raw`(?:\s+(?:es|son|sera|seran|de|del|el|la|los|las|un|una|valor|puntaje|puntuacion|calificacion|nota|examen|prueba|evaluacion|instrumento|tiene|cuenta|con|asciende|a|equivale|se|puede|pueden|podra|podran|obtener|alcanzar|lograr|reunir|maximo|maxima|total|posible|que|alcanzable|obtenible)\b){0,6}`
const CIFRA_PUNTAJE = String.raw`(\d+(?:[.,]\d+)?)`
export const VALOR_PUNTAJE = String.raw`cada\s+(?:${UNIDAD_PUNTAJE}|una|uno)\s+(?:vale|valdra|tiene\s+un\s+valor\s+de|equivale\s+a)\s+${CIFRA_PUNTAJE}\s*puntos?|valor\s+(?:por|de\s+cada)\s+${UNIDAD_PUNTAJE}\s*:?\s*${CIFRA_PUNTAJE}\s*puntos?|valor\s*:?\s*${CIFRA_PUNTAJE}\s*puntos?\s+(?:por|cada)\s+${UNIDAD_PUNTAJE}|${CIFRA_PUNTAJE}\s*puntos?\s+(?:por|cada)\s+${UNIDAD_PUNTAJE}|${UNIDAD_PUNTAJE}\s+valen\s+${CIFRA_PUNTAJE}\s*puntos?|${CIFRA_PUNTAJE}\s*puntos?\s+cada\s+(?:una|uno)\b`
// (Un total seguido de un sustantivo de reactivos es una CANTIDAD: «Total:
// 10 preguntas».)
export const TOTAL_PUNTAJE = String.raw`(?:total(?:\s+de\s+puntos)?|puntaje\s+(?:total|maximo)(?:\s+posible)?|puntos\s+posibles|maximo)\s*:?\s*${CIFRA_PUNTAJE}(?![\d.,])(?!\s*(?:preguntas?|reactivos?|ejercicios?|problemas?|items?|cuestiones|planteamientos)\b)\s*(?:puntos?)?|\b(?:total(?:es)?|maxim[oa]s?|sobre)\b${PUENTE}\s*:?\s*${CIFRA_PUNTAJE}\s*puntos?\b|${CIFRA_PUNTAJE}\s*puntos\s+(?:posibles|en\s+total|totales|como\s+(?:maximo|total)|maximos)\b|sobre\s+${CIFRA_PUNTAJE}\s*puntos`
// Cifra capturada (la primera alternativa que coincidió) y su posición.
export const cifraDe = (m: RegExpMatchArray): { valor: number; texto: string; inicio: number } => {
  const g = m.slice(1).find((x) => x !== undefined)!
  const inicio = m.index! + m[0].search(new RegExp(`(?<![\\d.,])${g.replace(/[.]/g, '\\.')}(?![\\d])`))
  return { valor: numeroDe(g), texto: g, inicio }
}
export const textoNormal = (t: string) => normal(t)
export function lecturaPuntaje(seccion: string): LecturaPuntaje {
  // Mismas posiciones que el original (la normalización solo quita acentos).
  let t = normal(seccion)
  const borrar = (re: RegExp, f: (m: RegExpExecArray) => void) => { for (const m of [...t.matchAll(re)]) f(m as RegExpExecArray); t = t.replace(re, (x) => ' '.repeat(x.length)) }
  let valor: number | null = null
  let total: number | null = null
  const rangos: LecturaPuntaje['rangos'] = []
  const denominadores: number[] = []
  const ponderaciones: LecturaPuntaje['ponderaciones'] = []
  borrar(/^[ \t]*(?:seccion|parte|bloque|apartado)\b([^\n:]*):\s*(\d+(?:[.,]\d+)?)\s*puntos?[ \t.]*$/gm, (m) => { const r = m[1].match(/(?:preguntas?|reactivos?|ejercicios?)\s+(\d+)\s*(?:a|al|-|–)\s*(\d+)/); ponderaciones.push({ puntos: numeroDe(m[2]), desde: r ? Number(r[1]) : null, hasta: r ? Number(r[2]) : null }) })
  // Equivalencias del puntaje dentro de su sección («6 reactivos correctos = 10
  // puntos», «3 aciertos = 3 puntos»): una cantidad de reactivos igualada a
  // puntos (nunca una operación de un reactivo: solo se lee esta sección).
  const equivalencias: { reactivos: number; puntos: number }[] = []
  // Escala de calificación: fórmula (× E ÷ N, ÷ N × E) y tabla de conversión
  // (renglones «N aciertos → X», «N puntos → X»: flecha, o «=» con un decimal).
  let escala: number | null = null
  let escalaTexto: string | null = null
  const fijarEscala = (t: string) => { if (escala === null && numeroDe(t) > 0) { escala = numeroDe(t); escalaTexto = t } }
  const filas: { aciertos: number; valor: string; unidad?: 'aciertos' | 'puntos' }[] = []
  const formulas: FormulaDeCalificacion[] = []
  // Base de la fórmula: lo que se multiplica, nombrado antes en su renglón.
  const baseDe = (fin: number): FormulaDeCalificacion['base'] => {
    const previo = t.slice(t.lastIndexOf('\n', fin - 1) + 1, fin)
    const ac = previo.search(/\b(?:aciertos?|respuestas?\s+correctas?|reactivos?\s+correctos?)\b/), pu = previo.search(/\b(?:puntos?(?:\s+obtenidos)?|puntaje(?:\s+obtenido)?)\b/)
    return ac < 0 && pu < 0 ? null : ac > pu ? 'aciertos' : 'puntos'
  }
  borrar(/(?:[×x*]|por)\s*(\d+(?:[.,]\d+)?)\s*\)?\s*(?:÷|\/|entre)\s*(\d+(?:[.,]\d+)?)/g, (m) => { fijarEscala(m[1]); formulas.push({ base: baseDe(m.index!), escala: m[1], divisor: m[2], inicioDivisor: m.index! + m[0].lastIndexOf(m[2]) }) })
  borrar(/^[ \t]*(\d+)\s*(?:aciertos?|puntos?|respuestas?(?:\s+correctas)?|reactivos?(?:\s+correctos)?)\s*(?:→|->|⇒|=\s*(?=\d+[.,]\d))\s*(\d+(?:[.,]\d+)?)\s*%?[ \t]*$/gm, (m) => { filas.push({ aciertos: Number(m[1]), valor: m[2] }) })
  const sobre = normal(seccion).match(/\b(?:calificacion|escala|nota)\s+(?:maxima\s+)?(?:(?:es|sera)\s+)?(?:sobre|de)\s+(\d+(?:[.,]\d+)?)\b(?!\s*(?:a|al|preguntas?|reactivos?|aciertos?|puntos?)\b)/)
  if (sobre) fijarEscala(sobre[1])
  // Calificación porcentual: escala 100.
  const porcentaje = /\b(?:porcentaje|porcentual)\b|\d\s*%/.test(normal(seccion))
  if (porcentaje) fijarEscala('100')
  borrar(/(\d+)\s+(?:reactivos?|preguntas?|aciertos?|respuestas?)(?:\s+correct[oa]s?)?\s*=\s*(\d+(?:[.,]\d+)?)\s*puntos?\b/g, (m) => { equivalencias.push({ reactivos: Number(m[1]), puntos: numeroDe(m[2]) }) })
  let valorTexto: string | null = null
  let totalTexto: string | null = null
  borrar(new RegExp(VALOR_PUNTAJE, 'g'), (m) => { valor = cifraDe(m).valor; valorTexto = cifraDe(m).texto })
  borrar(new RegExp(TOTAL_PUNTAJE, 'g'), (m) => { if (total === null) { total = cifraDe(m).valor; totalTexto = cifraDe(m).texto } })
  borrar(/^([ \t]*)(\d+)\s*(?:-|–|—|a)\s*(\d+)\s*(puntos?|aciertos?|reactivos?|respuestas?(?:\s+correctas)?)?\s*[:=—–-]/gm, (m) => {
    const a = Number(m[2]); const b = Number(m[3])
    // Posición del límite inferior (para una normalización de un solo número).
    const inicio = a <= b ? m.index! + m[1].length : m.index! + m[0].indexOf(m[3], m[1].length + m[2].length)
    rangos.push({ bajo: Math.min(a, b), alto: Math.max(a, b), aciertos: !!m[4] && !/^punto/.test(m[4]), inicio })
  })
  // Intervalos abiertos («Menos de 5 puntos:», «4 o menos:», «Más de 12:»).
  borrar(/^[ \t]*(?:menos\s+de|menor(?:es)?\s+(?:a|que)|por\s+debajo\s+de)\s+(\d+)\s*(puntos?|aciertos?)?\s*[:=—–-]/gm, (m) => { rangos.push({ bajo: 0, alto: Number(m[1]) - 1, aciertos: !!m[2] && !/^punto/.test(m[2]), inicio: -1, abierto: 'inferior' }) })
  borrar(/^[ \t]*(?:hasta\s+(\d+)\s*(puntos?|aciertos?)?|(\d+)\s*(puntos?|aciertos?)?\s+o\s+menos)\s*[:=—–-]/gm, (m) => { const u = m[2] ?? m[4]; rangos.push({ bajo: 0, alto: Number(m[1] ?? m[3]), aciertos: !!u && !/^punto/.test(u), inicio: -1, abierto: 'inferior' }) })
  borrar(/^[ \t]*(?:mas\s+de\s+(\d+)\s*(puntos?|aciertos?)?|(\d+)\s*(puntos?|aciertos?)?\s+o\s+mas)\s*[:=—–-]/gm, (m) => { const u = m[2] ?? m[4]; rangos.push({ bajo: m[1] ? Number(m[1]) + 1 : Number(m[3]), alto: Number.MAX_SAFE_INTEGER, aciertos: !!u && !/^punto/.test(u), inicio: -1, abierto: 'superior' }) })
  borrar(/^[ \t]*(\d+)\s*(puntos?|aciertos?)\s*[:=—–-]/gm, (m) => { const a = Number(m[1]); rangos.push({ bajo: a, alto: a, aciertos: !/^punto/.test(m[2]), inicio: m.index! + m[0].indexOf(m[1]) }) })
  borrar(/(?:÷|\/|entre)\s*(\d+(?:[.,]\d+)?)\s*\)?\s*(?:[×x*]|por)\s*(\d+(?:[.,]\d+)?)\b/g, (m) => { formulas.push({ base: baseDe(m.index!), escala: m[2], divisor: m[1], inicioDivisor: m.index! + m[0].indexOf(m[1]) }); fijarEscala(m[2]) })
  borrar(/(\d+(?:[.,]\d+)?)\s*puntos?\s*=\s*(\d+(?:[.,]\d+)?)\b(?![.,]\d)(?!\s*(?:puntos?|aciertos?|reactivos?|preguntas?|%))/g, (m) => { denominadores.push(numeroDe(m[1])); fijarEscala(m[2]) })
  const penalizacion = /\b(?:resta|restan|penaliz|negativ|descuent)/.test(normal(seccion))
  const resto = [...t.matchAll(/\d+(?:[.,]\d+)?/g)].map((m) => numeroDe(m[0]))
  // Conversión declarada en puntos («16 puntos = 10 (calificación sobre 10)»):
  // un renglón más de la escala (lectura sin borrar: el total sigue leyéndose).
  if (escala !== null) for (const m of normal(seccion).matchAll(/(\d+(?:[.,]\d+)?)\s*puntos?\s*=\s*(\d+(?:[.,]\d+)?)\b(?!\s*(?:puntos?|aciertos?|reactivos?|preguntas?))/g)) filas.push({ aciertos: numeroDe(m[1]), valor: m[2], unidad: 'puntos' })
  const calificacion = escala !== null || filas.length ? { escala: escala ?? 10, ...(escalaTexto ? { escalaTexto } : {}), filas, ...(porcentaje ? { porcentaje: true } : {}) } : null
  return { valor, total, rangos, denominadores, ponderaciones, penalizacion, resto, equivalencias, valorTexto, totalTexto, calificacion, ...(formulas.length ? { formulas } : {}) }
}
// Evaluación de la sección con N reactivos. anterior: la sección y la
// cantidad previas (ampliación): dan el valor implícito y detectan cifras
// anteriores sobrantes. El mínimo alcanzable de un examen es 0 solo si es
// comprobable: valor por reactivo conocido y sin penalizaciones.
// totalQ: total exacto (valor escrito × reactivos, o total escrito); toda
// comparación es exacta: la única tolerancia es el redondeo de presentación
// de cada renglón de la tabla de calificación.
export type EvaluacionPuntaje = { lectura: LecturaPuntaje; verificable: boolean; total: number | null; totalQ?: Q | null; minimo: number | null; problemas: Incoherencia[] }
// Racional de una cifra LEÍDA de un texto decimal (exacta: «1.6» → 8/5).
export const racionalDeLectura = (x: number | null | undefined): Q | null => (x === null || x === undefined || !Number.isFinite(x) ? null : racional(String(x)))
export function evaluarPuntaje(seccion: string, n: number, anterior: { seccion: string; n: number } | null = null): EvaluacionPuntaje {
  const l = lecturaPuntaje(seccion)
  const a = anterior ? lecturaPuntaje(anterior.seccion) : null
  const problemas = new Set<Incoherencia>()
  const hayAlgo = l.total !== null || l.rangos.length > 0 || l.denominadores.length > 0 || !!l.formulas?.length || l.ponderaciones.length > 0 || !!l.equivalencias?.length || !!l.calificacion
  const entre = (t: string | null | undefined, k: number): Q | null => { const x = t ? racional(t) : null; return x && k ? q(x[0], x[1] * k) : null }
  const valorQ: Q | null = (l.valorTexto ? racional(l.valorTexto) : null) ?? (a?.valorTexto ? racional(a.valorTexto) : null) ?? (a && anterior ? entre(a.totalTexto, anterior.n) : null) ?? (!anterior ? entre(l.totalTexto, n) : null)
  const por = (v: Q, k: number): Q => q(v[0] * k, v[1])
  if (!hayAlgo) { const v = l.valorTexto ? racional(l.valorTexto) : null; return { lectura: l, verificable: true, total: v ? valorDeRacional(por(v, n)) : null, totalQ: v ? por(v, n) : null, minimo: null, problemas: [] } }
  if (valorQ === null || !n) return { lectura: l, verificable: false, total: l.total, totalQ: l.totalTexto ? racional(l.totalTexto) : null, minimo: null, problemas: [] }
  const totalQ = por(valorQ, n)
  const total = valorDeRacional(totalQ)
  const minimo = l.penalizacion ? null : 0
  let verificable = true
  if (l.totalTexto && !iguales(racional(l.totalTexto), totalQ)) problemas.add('puntaje_incoherente')
  if (l.rangos.length) {
    if (totalQ[1] !== 1 || new Set(l.rangos.map((r) => r.aciertos)).size > 1) verificable = false
    else {
      const tope = l.rangos[0].aciertos ? n : totalQ[0]
      // Un intervalo abierto llega exactamente al mínimo alcanzable o al tope.
      if (l.rangos.some((r) => r.abierto === 'inferior') && minimo === null) verificable = false
      const orden = l.rangos.map((r) => (r.abierto === 'inferior' ? { ...r, bajo: minimo ?? r.bajo } : r.abierto === 'superior' ? { ...r, alto: tope } : r)).sort((x, y) => x.bajo - y.bajo)
      if (orden.some((r, i) => i > 0 && r.bajo <= orden[i - 1].alto)) problemas.add('escala_traslapada')
      if (orden.some((r, i) => i > 0 && r.bajo > orden[i - 1].alto + 1)) problemas.add('escala_con_huecos')
      if (orden[orden.length - 1].alto > tope || (minimo !== null && orden[0].bajo < minimo)) problemas.add('escala_fuera_de_rango')
      if (orden[orden.length - 1].alto < tope) problemas.add('escala_incompleta')
      if (minimo === null) verificable = false
      else if (orden[0].bajo > minimo) problemas.add('escala_incompleta')
    }
  }
  if (l.denominadores.some((d) => !iguales(racionalDeLectura(d), totalQ))) problemas.add('puntaje_incoherente')
  // Fórmula: por aciertos, el divisor es la cantidad de reactivos; por puntos (o sin rótulo), el puntaje bruto.
  if ((l.formulas ?? []).some((f) => !iguales(racional(f.divisor), f.base === 'aciertos' ? [n, 1] : totalQ))) problemas.add('puntaje_incoherente')
  // Tabla de calificación: cada renglón = aciertos × escala ÷ máximo, con el
  // redondeo de su propia presentación (racional exacto, mitad hacia arriba).
  if (l.calificacion?.filas.length) {
    // Máximo según la unidad del renglón: aciertos → reactivos; puntos → total.
    const maximoDe = (f: { unidad?: 'aciertos' | 'puntos' }): Q => (f.unidad === 'puntos' ? totalQ : [n, 1])
    const escalaQ: Q | null = racional(l.calificacion.escalaTexto ?? String(l.calificacion.escala))
    const excede = l.calificacion.filas.some((f) => { const mx = maximoDe(f); return f.aciertos * mx[1] > mx[0] })
    const correcta = (f: { aciertos: number; valor: string; unidad?: 'aciertos' | 'puntos' }) => {
      const d = f.valor.match(/[.,](\d+)$/)?.[1].length ?? 0
      const base = racional(String(f.aciertos)), tope = maximoDe(f)
      if (!base || !escalaQ || !tope[0]) return false
      const exacto = q(base[0] * tope[1] * escalaQ[0] * 10 ** d, base[1] * tope[0] * escalaQ[1])
      const redondeado = Math.floor((2 * exacto[0] + exacto[1]) / (2 * exacto[1]))
      return iguales(racional(f.valor), q(redondeado, 10 ** d))
    }
    if (excede || !l.calificacion.filas.every(correcta)) problemas.add('puntaje_incoherente')
  }
  // Cada equivalencia vale lo que dice el valor por reactivo («N correctos = T puntos»).
  if ((l.equivalencias ?? []).some((e) => e.reactivos > n || !iguales(racionalDeLectura(e.puntos), por(valorQ, e.reactivos)))) problemas.add('puntaje_incoherente')
  if (l.ponderaciones.length) {
    const suma = l.ponderaciones.reduce<Q | null>((acc, p) => { const x = racionalDeLectura(p.puntos); return acc && x ? q(acc[0] * x[1] + x[0] * acc[1], acc[1] * x[1]) : null }, [0, 1])
    if (!iguales(suma, totalQ)) problemas.add('puntaje_incoherente')
    if (l.ponderaciones.every((p) => p.desde !== null)) {
      const orden = [...l.ponderaciones].sort((x, y) => x.desde! - y.desde!)
      if (orden[0].desde !== 1 || orden[orden.length - 1].hasta !== n || orden.some((p, i) => (i > 0 && p.desde !== orden[i - 1].hasta! + 1) || !iguales(racionalDeLectura(p.puntos), por(valorQ, p.hasta! - p.desde! + 1)))) problemas.add('puntaje_incoherente')
    } else if (l.ponderaciones.some((p) => p.desde !== null)) verificable = false
  }
  // (Una cifra anterior solo es «desactualizada» por su FUNCIÓN identificada:
  // total, valor, equivalencia, fórmula o tabla de calificación, que se validan
  // arriba contra el puntaje vigente; nunca por aparecer en otro renglón.)
  return { lectura: l, verificable, total, totalQ, minimo, problemas: [...problemas] }
}
// Cantidades escritas con palabra (lectura) y su forma escrita (sustitución:
// solo 2–20, sin variación de género; fuera de eso, con cifra).
export const NUMEROS: Record<string, number> = { un: 1, una: 1, uno: 1, dos: 2, tres: 3, cuatro: 4, cinco: 5, seis: 6, siete: 7, ocho: 8, nueve: 9, diez: 10, once: 11, doce: 12, trece: 13, catorce: 14, quince: 15, dieciseis: 16, diecisiete: 17, dieciocho: 18, diecinueve: 19, veinte: 20, veintiun: 21, veintiuno: 21, veintiuna: 21, veintidos: 22, veintitres: 23, veinticuatro: 24, veinticinco: 25, veintiseis: 26, veintisiete: 27, veintiocho: 28, veintinueve: 29, treinta: 30 }
const PALABRAS_ESCRITAS: Record<number, string> = { 2: 'dos', 3: 'tres', 4: 'cuatro', 5: 'cinco', 6: 'seis', 7: 'siete', 8: 'ocho', 9: 'nueve', 10: 'diez', 11: 'once', 12: 'doce', 13: 'trece', 14: 'catorce', 15: 'quince', 16: 'dieciséis', 17: 'diecisiete', 18: 'dieciocho', 19: 'diecinueve', 20: 'veinte' }
export const valorNumero = (t: string) => (/^\d+$/.test(t) ? Number(t) : NUMEROS[t] ?? 0)
// ---------- Puntaje exacto (aritmética racional existente) ----------
// Racional EXACTO desde la cifra escrita («1.6», «1,5», «3/4»): la fuente de
// toda operación de puntaje; nunca se reconstruye desde un Number.
export type Racional = Q
export const racionalDeCifra = (cifra: string): Q | null => racional(cifra.trim())
export const productoRacional = (v: Q, n: number): Q => q(v[0] * n, v[1])
export const cocienteRacional = (t: Q, n: number): Q => q(t[0], t[1] * n)
export const valorDeRacional = (v: Q): number => v[0] / v[1]
// Valor por reactivo: su cifra escrita o, si es implícito, el cociente exacto
// del total escrito entre los reactivos.
export function valorPuntajeRacional(o: { valor?: string | null; total?: string | null; reactivos: number }): Q | null {
  if (o.valor) return racionalDeCifra(o.valor)
  const t = o.total ? racionalDeCifra(o.total) : null
  return t && o.reactivos ? cocienteRacional(t, o.reactivos) : null
}
// Escritura decimal exacta de un racional (denominador con solo 2 y 5), con
// el separador del documento; null si no tiene escritura decimal finita.
export function escribirRacional(v: Q, separador: ',' | '.' = '.'): string | null {
  let d = v[1]
  while (d % 2 === 0) d /= 2
  while (d % 5 === 0) d /= 5
  if (d !== 1) return null
  const den = v[1]
  const signo = v[0] < 0 ? '-' : ''
  const num = Math.abs(v[0])
  let resto = num % den
  let decimales = ''
  while (resto) { resto *= 10; decimales += String(Math.floor(resto / den)); resto %= den }
  return `${signo}${Math.floor(num / den)}${decimales ? `${separador}${decimales}` : ''}`
}
// Total exacto con la forma de la cifra anterior (entero: cifra o palabra).
export function escribirTotalRacional(anterior: string, v: Q, separador: ',' | '.'): string | null {
  return v[1] === 1 ? escribirCifra(anterior, v[0]) : escribirRacional(v, separador)
}
// Separador decimal que usa el documento (su primera cifra decimal); «.» si no hay.
export const separadorDecimal = (texto: string): ',' | '.' => (texto.match(/\d([.,])\d/)?.[1] as ',' | '.' | undefined) ?? '.'
// ---------- Representación CANÓNICA del puntaje y la calificación ----------
// Conceptos distintos que nunca se confunden: cantidad de reactivos, valor
// individual (o ponderaciones), puntaje BRUTO máximo (suma de puntos), ESCALA
// de calificación (máximo de la calificación: 5, 10, 20, 100 o porcentaje),
// fórmula de conversión, tabla de equivalencias y redondeo de presentación.
// Cada cifra dice su origen: solicitada por el docente, heredada del
// documento o derivada por cálculo (racionales exactos, nunca coma flotante).
export type OrigenPuntaje = 'solicitado' | 'documento' | 'derivado'
export type CifraPuntaje = { q: Q; origen: OrigenPuntaje }
export type ModeloPuntaje = {
  reactivos: number
  valor: CifraPuntaje | null
  ponderaciones: { puntos: Q; desde: number | null; hasta: number | null }[]
  bruto: CifraPuntaje | null
  escala: { maximo: CifraPuntaje; porcentaje: boolean } | null
  formula: { factor: Q; divisor: Q } | null
  tabla: { aciertos: number; valor: string; unidad: 'aciertos' | 'puntos' }[]
  decimales: number | null
}
// Modelo del DOCUMENTO (su sección de puntaje, con el lector estructural).
export function modeloDePuntaje(texto: string, reactivos: number): ModeloPuntaje | null {
  const seccion = seccionDePuntaje(texto)
  if (!seccion) return null
  const l = lecturaPuntaje(seccion.texto)
  const ponderaciones = l.ponderaciones.map((p) => ({ puntos: racionalDeCifra(String(p.puntos)) ?? q(0, 1), desde: p.desde, hasta: p.hasta }))
  const valorEscrito = l.valorTexto ? racionalDeCifra(l.valorTexto) : null
  const totalEscrito = l.totalTexto ? racionalDeCifra(l.totalTexto) : null
  const suma = ponderaciones.length ? ponderaciones.reduce<Q>((a, p) => q(a[0] * p.puntos[1] + p.puntos[0] * a[1], a[1] * p.puntos[1]), [0, 1]) : null
  const valor: CifraPuntaje | null = valorEscrito ? { q: valorEscrito, origen: 'documento' } : !ponderaciones.length && totalEscrito && reactivos ? { q: cocienteRacional(totalEscrito, reactivos), origen: 'derivado' } : null
  const bruto: CifraPuntaje | null = totalEscrito ? { q: totalEscrito, origen: 'documento' } : suma ? { q: suma, origen: 'derivado' } : valor ? { q: productoRacional(valor.q, reactivos), origen: 'derivado' } : null
  const c = l.calificacion ?? null
  const decimales = c?.filas.length ? Math.max(...c.filas.map((f) => f.valor.match(/[.,](\d+)$/)?.[1].length ?? 0)) : null
  const divisor = l.formulas?.length ? racionalDeCifra(l.formulas[0].divisor) : l.denominadores.length ? racionalDeCifra(String(l.denominadores[0])) : null
  return {
    reactivos, valor, ponderaciones, bruto,
    escala: c ? { maximo: { q: racional(c.escalaTexto ?? String(c.escala)) ?? [c.escala, 1], origen: 'documento' }, porcentaje: !!c.porcentaje } : null,
    formula: c && divisor ? { factor: racional(c.escalaTexto ?? String(c.escala)) ?? [c.escala, 1], divisor } : null,
    tabla: (c?.filas ?? []).map((f) => ({ aciertos: f.aciertos, valor: f.valor, unidad: f.unidad ?? 'aciertos' })),
    decimales,
  }
}

// Lo que el docente pidió EXPLÍCITAMENTE sobre el puntaje, por concepto:
// - escala: «calificación / escala / nota sobre (o de) N», «calificar sobre
//   N», «del 0 al N»; porcentaje: «en porcentaje», «porcentual»;
// - bruto: «puntaje total de N», «un total de N puntos», «deja el total en N»,
//   «que valga N puntos», «N puntos en total», «un examen de N puntos»;
// - valor: «cada pregunta vale N», «N puntos por pregunta», «preguntas de N puntos»;
// - ambiguo: «sobre N» sin concepto («examen sobre 20 puntos»): puede ser el
//   bruto o la escala; lo resuelve el contexto (resolverSolicitudPuntaje).
// Cifras: enteras, decimales, fracciones o palabras («diez»).
// pedidoExplicito: el total va regido por un verbo de petición («deja el
// total en 10», «ajusta el total a 9», «que quede en 12 puntos»), no citado como origen.
export type SolicitudPuntaje = { valor: Q | null; bruto: Q | null; escala: Q | null; porcentaje: boolean; ambiguo: Q | null; conflicto: boolean; cifras: Q[]; pedidoExplicito?: boolean }
const CIFRA_PEDIDA = String.raw`(\d+(?:[.,]\d+)?(?:\s*\/\s*\d+)?|cien|${Object.keys(NUMEROS).join('|')})`
const cifraPedida = (t: string): Q | null => (t === 'cien' ? [100, 1] : NUMEROS[t] !== undefined ? [NUMEROS[t], 1] : racionalDeCifra(t))
const NO_CANTIDAD = String.raw`(?!\s*(?:preguntas?|reactivos?|ejercicios?|problemas?|opciones|incisos)\b)`
export function solicitudDePuntaje(mensaje: string): SolicitudPuntaje {
  let t = normal(mensaje)
  const pedidoExplicito = /\b(?:deja|dejalo|ajusta|ajustalo|manten|mantenga|conserva|cambia|pon|fija|que\s+(?:quede|sea|valga|sume))\b[^.;]{0,40}?\b(?:total|puntos)\b/.test(t)
  const leer = (patrones: string[]): Q[] => {
    const salida: Q[] = []
    for (const p of patrones) {
      const re = new RegExp(p, 'g')
      for (const m of [...t.matchAll(re)]) { const g = m.slice(1).find((x) => x !== undefined); const v = g ? cifraPedida(g.replace(/\s+/g, '')) : null; if (v && v[0] > 0) salida.push(v) }
      t = t.replace(re, (x) => ' '.repeat(x.length))
    }
    return salida
  }
  const porcentaje = /\b(?:en\s+porcentaje|porcentual(?:es)?|como\s+porcentaje|en\s+por\s+ciento)\b|\bsobre\s+100\s*%/.test(t)
  const escalas = leer([
    String.raw`\b(?:calificacion(?:es)?|escala(?:\s+de\s+calificacion)?|nota|calific(?:ar|a)(?:lo|la|los|las)?|evalu(?:ar|a)(?:lo|la|los|las)?)\s+(?:final\s+)?(?:maxima\s+)?(?:(?:es|sera|debe\s+ser|queda|quedara)\s+)?(?:sobre|de|en\s+base\s+(?:a|de)|del?\s+0\s+(?:a|al))\s+${CIFRA_PEDIDA}\b${NO_CANTIDAD}(?:\s*puntos?)?`,
  ])
  const valores = leer([
    String.raw`\bcada\s+(?:pregunta|reactivo|ejercicio|problema|acierto|respuesta)(?:\s+correcta)?\s+(?:vale|valga|valdra|valdria|con\s+(?:un\s+)?valor\s+de|tenga\s+un\s+valor\s+de|de)\s+${CIFRA_PEDIDA}\b\s*(?:puntos?)?`,
    String.raw`\b${CIFRA_PEDIDA}\s+puntos?\s+(?:por|cada)\s+(?:pregunta|reactivo|ejercicio|problema|acierto)`,
    String.raw`\b(?:preguntas|reactivos|ejercicios|problemas)\s+de\s+${CIFRA_PEDIDA}\s+puntos?\b`,
  ])
  const brutos = leer([
    String.raw`\b(?:puntaje|puntuacion|valor)\s+(?:total|maximo)\s*(?:de|en|a|:|=|es\s+de|sea\s+de)?\s*${CIFRA_PEDIDA}\b${NO_CANTIDAD}(?:\s*puntos?)?`,
    String.raw`\btotal\s*(?:de|en|a|:|=)\s*${CIFRA_PEDIDA}\b${NO_CANTIDAD}(?:\s*puntos?)?`,
    String.raw`\bque\s+(?:valga|sume|valgan|sumen|tenga\s+un\s+valor\s+de)\s+${CIFRA_PEDIDA}\s*puntos?\b`,
    String.raw`\b${CIFRA_PEDIDA}\s+puntos\s+(?:en\s+total|totales|como\s+maximo|maximos?)\b`,
    String.raw`\b(?:examen|evaluacion|prueba|cuestionario|actividad)\s+de\s+${CIFRA_PEDIDA}\s+puntos\b`,
  ])
  const ambiguos = leer([String.raw`\bsobre\s+${CIFRA_PEDIDA}\b${NO_CANTIDAD}(?:\s*puntos?)?`])
  const unico = (xs: Q[]) => xs.filter((x, i) => xs.findIndex((y) => iguales(x, y)) === i)
  const [e, v, b, a] = [unico(escalas), unico(valores), unico(brutos), unico(ambiguos)]
  const escala = e[0] ?? (porcentaje ? ([100, 1] as Q) : null)
  return { valor: v[0] ?? null, bruto: b[0] ?? null, escala, porcentaje, ambiguo: a[0] ?? null, conflicto: e.length > 1 || v.length > 1 || b.length > 1 || a.length > 1, cifras: [...e, ...v, ...b, ...a], ...(pedidoExplicito ? { pedidoExplicito } : {}) }
}

// Puntaje canónico como instrucción para el generador: el bruto y la
// calificación son cifras DISTINTAS; las conversiones se calculan exactas.
export function lineaPuntajeCanonico(o: { reactivos: number | null; valor: Q | null; bruto: Q | null; escala: Q | null; porcentaje: boolean; separador?: ',' | '.' }): string | null {
  const sep = o.separador ?? '.'
  const v = o.valor ? escribirRacional(o.valor, sep) : null
  const b = o.bruto ? escribirRacional(o.bruto, sep) : null
  const e = o.escala ? escribirRacional(o.escala, sep) : null
  if (!b && !v && !e) return null
  const unidad = (x: string) => (x === '1' ? 'punto' : 'puntos')
  // Solo lo explícito o derivable con seguridad (sin valor ni cantidad, el bruto es la suma de los valores).
  const base = b ? `${o.reactivos ? `${o.reactivos} reactivos${v ? ` × ${v} ${unidad(v)}` : ''} = ` : ''}${b} puntos (puntaje bruto máximo).` : v ? `cada reactivo vale ${v} ${unidad(v)}; el puntaje bruto máximo es la suma de esos valores.` : 'el puntaje bruto máximo es la suma de los valores de los reactivos.'
  const conversion = e ? ` Calificación ${o.porcentaje ? 'en porcentaje (sobre 100)' : `sobre ${e}`}: puntos obtenidos × ${e} ÷ ${b ?? 'el puntaje bruto máximo'}${b && v && o.reactivos ? ` (con el mismo valor en cada reactivo equivale a aciertos × ${e} ÷ ${o.reactivos})` : ''}, con el redondeo que use el documento; es una cifra distinta del puntaje bruto: no escribas ${e} como total de puntos salvo que el bruto sea ${e}.` : ''
  return `PUNTAJE CANÓNICO: ${base}${conversion}`
}

// Resolución ÚNICA de la petición contra el contexto (valor y escala del
// documento vigente, reactivos finales y los totales que escribió Nivel0):
// - compatible: objetivos canónicos (bruto, escala) con su origen;
// - contradiccion: SOLO entre restricciones explícitas («cada pregunta vale 1»
//   y «total de 10 puntos» con 8 preguntas);
// - aclaracion: la petición admite resultados materialmente distintos
//   (total pedido con el valor heredado del documento; «sobre N» ambiguo).
// Un número de Nivel0 nunca decide por sí solo: si coincide con la escala
// pedida (o la del documento) es la escala; si no aparece en el mensaje, se
// ignora; si el mensaje no dice qué es, se trata como ambiguo.
export type ResolucionPuntaje =
  | { estado: 'compatible'; valor: CifraPuntaje | null; bruto: CifraPuntaje | null; escala: CifraPuntaje | null; porcentaje: boolean; nivel0Ignorados: number }
  | { estado: 'contradiccion' | 'aclaracion'; motivo: 'valor_y_total' | 'total_con_valor_heredado' | 'sobre_ambiguo' | 'cifras_multiples'; pedido: Q; calculado: Q | null; valor: Q | null; reactivos: number }
export function resolverSolicitudPuntaje(s: SolicitudPuntaje, ctx: { valor: Q | null; escala: Q | null; reactivos: number; nivel0?: number[]; mensaje?: string }): ResolucionPuntaje {
  const m = ctx.reactivos
  const valor: CifraPuntaje | null = s.valor ? { q: s.valor, origen: 'solicitado' } : ctx.valor ? { q: ctx.valor, origen: 'documento' } : null
  const calculado = valor ? productoRacional(valor.q, m) : null
  const escalaConocida = s.escala ?? ctx.escala
  const aclarar = (motivo: Extract<ResolucionPuntaje, { pedido: Q }>['motivo'], pedido: Q): ResolucionPuntaje => ({ estado: motivo === 'valor_y_total' ? 'contradiccion' : 'aclaracion', motivo, pedido, calculado, valor: valor?.q ?? null, reactivos: m })
  if (s.conflicto) return aclarar('cifras_multiples', s.cifras[0])
  // Totales de Nivel0: nunca deciden solos. Solo cuentan (como «sobre N»
  // ambiguo) si el mensaje escribe «N puntos» sin otro concepto ya leído.
  let nivel0Ignorados = 0
  let ambiguo = s.ambiguo
  for (const n0 of ctx.nivel0 ?? []) {
    const t = racionalDeCifra(String(n0))
    const escrito = t && ctx.mensaje ? new RegExp(String.raw`(?<![\d.,])${n0}\s*puntos?\b`).test(normal(ctx.mensaje)) : false
    if (t && escrito && !s.cifras.some((c) => iguales(c, t)) && !s.bruto && !ambiguo) ambiguo = t
    else nivel0Ignorados++
  }
  let bruto: Q | null = s.bruto
  let escala: Q | null = s.escala
  // «sobre N» sin concepto: el contexto lo resuelve si es inequívoco.
  if (ambiguo) {
    if (calculado && iguales(calculado, ambiguo)) bruto ??= ambiguo
    else if (escalaConocida && iguales(escalaConocida, ambiguo)) escala ??= ambiguo
    else if (bruto && iguales(bruto, ambiguo)) { /* ya es el bruto pedido */ }
    else if (calculado) return aclarar('sobre_ambiguo', ambiguo)
    // Material nuevo sin valor conocido: el generador decide; nada se rechaza.
  }
  if (bruto && valor && calculado && !iguales(bruto, calculado)) return aclarar(valor.origen === 'solicitado' ? 'valor_y_total' : 'total_con_valor_heredado', bruto)
  return {
    estado: 'compatible', valor,
    bruto: bruto ? { q: bruto, origen: 'solicitado' } : calculado ? { q: calculado, origen: 'derivado' } : null,
    escala: escala ? { q: escala, origen: 'solicitado' } : ctx.escala ? { q: ctx.escala, origen: 'documento' } : null,
    porcentaje: s.porcentaje, nivel0Ignorados,
  }
}
// Cifra nueva con la MISMA forma que la anterior (cifra o palabra, y sus
// mayúsculas); una palabra sin forma escrita conocida pasa a cifra.
export function escribirCifra(anterior: string, valor: number): string {
  const cifra = Number.isInteger(valor) ? String(valor) : String(valor).replace('.', ',')
  if (/^\d/.test(anterior)) return cifra
  const palabra = PALABRAS_ESCRITAS[valor]
  if (!palabra) return cifra
  if (anterior === anterior.toUpperCase()) return palabra.toUpperCase()
  return /^[A-ZÁÉÍÓÚÑ]/.test(anterior) ? palabra[0].toUpperCase() + palabra.slice(1) : palabra
}
// Sustantivos que cuentan REACTIVOS (plural). «Opciones» e «incisos» cuentan
// opciones por reactivo: nunca son una cantidad de reactivos.
const SUSTANTIVO_CANTIDAD = String.raw`(?:preguntas|reactivos|ejercicios|problemas|items|cuestiones|planteamientos)`
const PALABRA_NUMERO = Object.keys(NUMEROS).filter((k) => NUMEROS[k] >= 2).sort((a, b) => b.length - a.length).join('|')
const CANTIDAD = String.raw`(\d{1,3}|${PALABRA_NUMERO})`
// Números que no cuentan reactivos aunque compartan la oración (tiempo,
// opciones por reactivo, puntos, grado escolar).
const NO_CUENTA = String.raw`\s*(?:minutos?|min\b|horas?|hrs?\b|opciones|incisos|respuestas|puntos?|pts?\b|°|º|grado|ano|fase|de\s+(?:enero|febrero|marzo|abril|mayo|junio|julio|agosto|septiembre|octubre|noviembre|diciembre))`

// Referencias ESTRUCTURALES fuera de los reactivos y de la sección de
// puntaje (encabezado, instrucciones y notas), con la posición exacta de
// cada cifra. Un solo lector para:
//   - puntaje: valor por reactivo, totales y cualquier otra cifra de puntos;
//   - cantidad de reactivos: «consta de 10 preguntas», «diez reactivos»,
//     «Número de preguntas: 10», «Reactivos: 10».
// dudosas: cantidades que no se pueden actualizar con seguridad —
//   parcial (otra cifra en la misma oración: «cinco de comprensión y cinco
//   de cálculo», «responde 8 de las 10»), rango («preguntas 1 a 10») y
//   ejemplo («por ejemplo, 3 ejercicios»).
export type ReferenciaCifra = { valor: number; inicio: number; fin: number }
// condicionado: el puntaje depende de algo más que valor × reactivos
// (penalizaciones, bonos, puntos extra, ponderaciones o porcentajes).
export type ReferenciasEstructurales = { valores: ReferenciaCifra[]; totales: ReferenciaCifra[]; cantidades: ReferenciaCifra[]; dudosas: ('parcial' | 'rango' | 'ejemplo')[]; otras: number; condicionado: boolean }
export function referenciasEstructurales(texto: string): ReferenciasEstructurales | null {
  const e = estructuraDe(texto)
  let t = normal(texto)
  if (t.length !== texto.length) return null
  // Fuera de alcance: los reactivos (con sus claves y explicaciones) y la
  // sección de puntaje (la regenera la edición y la evalúa evaluarPuntaje).
  const excluir: [number, number][] = zonasDeReactivos(texto).map((z) => [z.inicio, z.fin])
  if (e.reactivos.length) excluir.push([e.reactivos[0].inicio, e.reactivos[e.reactivos.length - 1].fin])
  const ultimo = e.reactivos[e.reactivos.length - 1]
  for (const s of e.secciones) if (s.tipo === 'puntaje' && (!ultimo || s.inicio > ultimo.inicio)) excluir.push([s.inicio, s.fin])
  for (const [a, b] of excluir) t = t.slice(0, a) + ' '.repeat(Math.max(0, b - a)) + t.slice(b)
  const condicionado = t.split(/[;!?\n]|\.(?!\d)/).some((o) => /\b(?:punt|calific)/.test(o) && /\b(?:resta\w*|penaliz\w*|descuent\w*|negativ\w*|bono|bonus|extra|adicional(?:es)?|pondera\w*|porcentaje)\b|%/.test(o))
  const valores: ReferenciaCifra[] = []
  const totales: ReferenciaCifra[] = []
  const tomar = (re: RegExp, destino: ReferenciaCifra[]) => { for (const m of t.matchAll(re)) { const c = cifraDe(m); destino.push({ valor: c.valor, inicio: c.inicio, fin: c.inicio + c.texto.length }) } t = t.replace(re, (x) => ' '.repeat(x.length)) }
  tomar(new RegExp(VALOR_PUNTAJE, 'g'), valores)
  tomar(new RegExp(TOTAL_PUNTAJE, 'g'), totales)
  const otras = (t.match(/\d+(?:[.,]\d+)?\s*puntos?\b/g) ?? []).length
  // Cantidades de reactivos: directa («10 preguntas») o con etiqueta
  // («número de preguntas: 10», «Reactivos: 10»).
  const cantidades: ReferenciaCifra[] = []
  const dudosas = new Set<ReferenciasEstructurales['dudosas'][number]>()
  const directa = new RegExp(String.raw`(?<![\w/.,])${CANTIDAD}\s+${SUSTANTIVO_CANTIDAD}\b`, 'g')
  const etiqueta = new RegExp(String.raw`(?:(?:numero|total|cantidad)\s+de\s+${SUSTANTIVO_CANTIDAD}|^[ \t]*${SUSTANTIVO_CANTIDAD})\s*:?\s*(\d{1,3}|${PALABRA_NUMERO})\b(?![.,]\d)`, 'gm')
  const halladas: (ReferenciaCifra & { de: number; a: number })[] = []
  for (const re of [etiqueta, directa]) {
    for (const m of t.matchAll(re)) {
      const g = m[1]
      const inicio = m.index! + m[0].lastIndexOf(g)
      halladas.push({ valor: valorNumero(g), inicio, fin: inicio + g.length, de: m.index!, a: m.index! + m[0].length })
    }
    t = t.replace(re, (x) => ' '.repeat(x.length))
  }
  // Rangos de reactivos («preguntas 1 a 10», «de la 1 a la 10»): no son una
  // cantidad que se pueda reescribir.
  if (/\b(?:preguntas?|reactivos?|ejercicios?|problemas?|items?)\s+(?:del?\s+)?(?:(?:la|el)\s+)?\d+\s*(?:a|al|-|–|y)\s*(?:(?:la|el)\s+)?\d+/.test(t)) dudosas.add('rango')
  // Oración de cada cantidad: otra cifra en ella (salvo tiempo, opciones o
  // puntos) la vuelve parcial; un ejemplo, dudosa.
  const original = normal(texto)
  for (const h of halladas.sort((x, y) => x.inicio - y.inicio)) {
    let a = h.de; while (a > 0 && !/[.;!?\n]/.test(original[a - 1])) a--
    let b = h.a; while (b < original.length && !/[;!?\n]/.test(original[b]) && !(original[b] === '.' && !/\d/.test(original[b + 1] ?? ''))) b++
    const oracion = original.slice(a, b)
    if (/\bejemplo\b/.test(oracion)) dudosas.add('ejemplo')
    // La oración sin las cantidades halladas ni las cifras de puntaje.
    let resto = oracion
    for (const x of [...halladas, ...valores, ...totales]) if (x.inicio >= a && x.fin <= b) resto = resto.slice(0, x.inicio - a) + ' '.repeat(x.fin - x.inicio) + resto.slice(x.fin - a)
    const otra = new RegExp(String.raw`(?<![\w/.,])(?:\d+|${PALABRA_NUMERO})\b(?!${NO_CUENTA})(?![.,]?\d)`)
    if (otra.test(resto.replace(/\d+\s*\/\s*\d+/g, ' '))) dudosas.add('parcial')
    cantidades.push({ valor: h.valor, inicio: h.inicio, fin: h.fin })
  }
  return { valores, totales, cantidades, dudosas: [...dudosas], otras, condicionado }
}
// Sección de puntaje (y escala) del documento según la estructura compartida.
export function seccionDePuntaje(texto: string): { inicio: number; fin: number; texto: string } | null {
  const e = estructuraDe(texto)
  const ultimo = e.reactivos[e.reactivos.length - 1]
  const s = e.secciones.filter((x) => x.tipo === 'puntaje' && (!ultimo || x.inicio > ultimo.inicio))
  if (s.length !== 1) return null
  // Un separador horizontal («---») cierra la sección: lo que sigue ya no es puntaje.
  const cuerpo = texto.slice(s[0].inicio, s[0].fin)
  const separador = cuerpo.search(/\n[ \t]*(?:-{3,}|\*{3,}|_{3,})[ \t]*(?:\n|$)/)
  const fin = (separador >= 0 ? cuerpo.slice(0, separador) : cuerpo).trimEnd().length + s[0].inicio
  return { inicio: s[0].inicio, fin, texto: texto.slice(s[0].inicio, fin) }
}

export function coherenciaDelMaterial(texto: string, reactivos: number): { incoherencias: Incoherencia[]; rubrica: { criterios: number; minimo: number; maximo: number; rangos: number } | null } {
  const incoherencias: Incoherencia[] = []
  const n = normal(texto)
  const valorM = n.match(new RegExp(VALOR_PUNTAJE))
  const valor = valorM ? [valorM[0], cifraDe(valorM).texto] : null
  const totalM = n.match(new RegExp(TOTAL_PUNTAJE))
  const total = totalM ? [totalM[0], cifraDe(totalM).texto] : null
  // Examen con sección de puntaje: lectura canónica (total, escala desde el
  // mínimo alcanzable, conversiones, ponderaciones). Sin sección, la
  // comprobación de siempre (valor × reactivos = total).
  const seccion = reactivos > 0 ? seccionDePuntaje(texto) : null
  if (seccion) {
    const ev = evaluarPuntaje(seccion.texto, reactivos)
    incoherencias.push(...ev.problemas)
    // Un total en las instrucciones debe coincidir con el de la sección.
    const refs = referenciasEstructurales(texto)
    if (ev.totalQ && refs?.totales.some((x) => !iguales(racionalDeLectura(x.valor), ev.totalQ!)) && !incoherencias.includes('puntaje_incoherente')) incoherencias.push('puntaje_incoherente')
  }
  else if (valor && total && reactivos > 0) { const v = racional(valor[1]), t = racional(total[1]); if (v && t && !iguales(q(v[0] * reactivos, v[1]), t)) incoherencias.push('puntaje_incoherente') }
  // Rúbrica: criterios numerados con niveles puntuados «(4)» y una escala de rangos.
  const bloques = texto.split(/^(?=\s*(?:criterio|aspecto|indicador|dimensi[oó]n)\s*\d{1,2}\b)/im).filter((b) => /^\s*(?:criterio|aspecto|indicador|dimensi[oó]n)\s*\d{1,2}\b/i.test(b))
  const niveles = bloques.map((b) => [...b.matchAll(/\((\d+(?:[.,]\d+)?)\s*(?:pts?\.?|puntos?)?\)/gi)].map((m) => Number(m[1].replace(',', '.'))))
  const rangos = [...texto.matchAll(/^\s*(\d+(?:[.,]\d+)?)\s*(?:-|–|—|a)\s*(\d+(?:[.,]\d+)?)\s*(?:puntos?)?\s*[:=—–-]/gim)].map((m) => [Number(m[1].replace(',', '.')), Number(m[2].replace(',', '.'))] as const).map(([a, b]) => [Math.min(a, b), Math.max(a, b)] as const)
  if (bloques.length < 2 || niveles.some((v) => !v.length) || rangos.length < 2) return { incoherencias, rubrica: null }
  const minimo = niveles.reduce((t, v) => t + Math.min(...v), 0)
  const maximo = niveles.reduce((t, v) => t + Math.max(...v), 0)
  const orden = [...rangos].sort((x, y) => x[0] - y[0])
  if (orden.some(([a, b]) => a < minimo || b > maximo)) incoherencias.push('escala_fuera_de_rango')
  if (orden.some(([a], i) => i > 0 && a <= orden[i - 1][1])) incoherencias.push('escala_traslapada')
  if (orden.some(([a], i) => i > 0 && a > orden[i - 1][1] + 1)) incoherencias.push('escala_con_huecos')
  if (orden[0][0] > minimo || orden[orden.length - 1][1] < maximo) incoherencias.push('escala_incompleta')
  return { incoherencias, rubrica: { criterios: bloques.length, minimo, maximo, rangos: rangos.length } }
}

export type Auditoria = {
  reactivos: number
  verificables: number
  // numero: visible; ambito: su sección (la numeración es única dentro de ella).
  problemas: { numero: number; ambito: number; problema: Problema }[]
  operaciones: { verificadas: number; incorrectas: number }
  calidad: Observacion[]
  material: Incoherencia[]
  rubrica: { criterios: number; minimo: number; maximo: number; rangos: number } | null
}
export function auditarReactivos(texto: string, o: { opcionesEsperadas?: number | null } = {}): Auditoria {
  const reactivos = reactivosDe(texto)
  const repetidos = numeracionRepetida(reactivos)
  // Igualdades explícitas en TODA la zona de cada reactivo (bloque y su
  // explicación en la clave): una demostrablemente falsa es operacion_incorrecta.
  const zonas = zonasDeReactivos(texto)
  const igualdades = new Map<string, { verificadas: number; incorrectas: number }>()
  for (const z of zonas) { const g = igualdadesDe(texto.slice(z.inicio, z.fin)); const prev = igualdades.get(z.id) ?? { verificadas: 0, incorrectas: 0 }; igualdades.set(z.id, { verificadas: prev.verificadas + g.verificadas, incorrectas: prev.incorrectas + g.incorrectas.length }) }
  const estados = reactivos.map((r) => {
    const e = evaluarReactivo(r)
    const extra: Problema[] = integridadDe(r, { ...o, repetidos }).filter((d) => d === 'cantidad_opciones' || d === 'numeracion_duplicada')
    if (igualdades.get(r.id!)?.incorrectas) extra.push('operacion_incorrecta')
    return extra.length ? { ...e, problemas: [...new Set([...e.problemas, ...extra])] } : e
  })
  const coherencia = coherenciaDelMaterial(texto, estados.length)
  const conOpciones = reactivos.filter((r) => r.opciones.size >= 2).map((r) => r.opciones.size).sort((x, y) => x - y)
  return {
    reactivos: estados.length,
    verificables: estados.filter((e) => e.verificable).length,
    problemas: estados.flatMap((e, i) => e.problemas.map((problema) => ({ numero: e.numero, ambito: reactivos[i].ambito ?? 1, problema }))),
    operaciones: estados.reduce((t, e) => ({ verificadas: t.verificadas + e.operaciones.verificadas, incorrectas: t.incorrectas + e.operaciones.incorrectas }), { verificadas: 0, incorrectas: 0 }),
    calidad: observarClaves(estados, conOpciones.length ? conOpciones[Math.floor(conOpciones.length / 2)] : 4),
    material: coherencia.incoherencias,
    rubrica: coherencia.rubrica,
  }
}

// Material estructurado (para la observación): reactivos, claves o una
// rúbrica, sin depender del encabezado con que empiece la respuesta.
export function esMaterialEstructurado(texto: string): boolean {
  const reactivos = reactivosDe(texto)
  return reactivos.length >= 2 || reactivos.some((r) => r.claves.length) || coherenciaDelMaterial(texto, 0).rubrica !== null
}

// Compatibilidad: letra correcta de una pregunta con opciones (null si
// ninguna, undefined si no hay operación verificable).
export function claveCalculada(pregunta: string, opciones: ReadonlyMap<string, string>): string | null | undefined {
  const r: Reactivo = { numero: 0, inicio: 0, fin: 0, enunciado: pregunta, opciones: new Map([...opciones].map(([l, t]) => [l, { texto: t, inicio: 0, fin: 0 }])), claves: [], operaciones: [] }
  const e = evaluarReactivo(r)
  if (!e.verificable) return undefined
  return e.correctas[0] ?? null
}
