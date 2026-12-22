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

type Q = [number, number]
const mcd = (a: number, b: number): number => (b ? mcd(b, a % b) : Math.abs(a) || 1)
const q = (n: number, d: number): Q => { const g = mcd(n, d) * Math.sign(d); return [n / g, d / g] }
export const iguales = (a: Q | null, b: Q | null) => !!a && !!b && a[0] === b[0] && a[1] === b[1]

// Notación tipográfica → operadores simples (− × · ÷ y espacios finos).
const plano = (t: string) => t.replace(/[−–]/g, '-').replace(/[×·]/g, '*').replace(/÷/g, ':').replace(/ | /g, ' ')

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

// Expresión aritmética con precedencia (× ÷ antes que + −). null si no es
// una expresión completa de números y operadores.
export function evaluar(expr: string): Q | null {
  const t = plano(expr)
  if (!/^[\d\s.,/+*x:-]+$/.test(t)) return null
  const fichas = t.match(/\d+\s*\/\s*\d+|\d+(?:[.,]\d+)?|[-+*x:]/g)
  if (!fichas || fichas.length < 3 || fichas.length % 2 === 0 || fichas.join('').replace(/\s/g, '') !== t.replace(/\s/g, '')) return null
  const sumandos: Q[] = []
  const signos: number[] = [1]
  let actual = racional(fichas[0])
  for (let i = 1; i < fichas.length; i += 2) {
    const op = fichas[i]
    const v = racional(fichas[i + 1])
    if (!actual || !v || !/^[-+*x:]$/.test(op)) return null
    if (op === '*' || op === 'x') actual = q(actual[0] * v[0], actual[1] * v[1])
    else if (op === ':') { if (!v[0]) return null; actual = q(actual[0] * v[1], actual[1] * v[0]) }
    else { sumandos.push(actual); signos.push(op === '-' ? -1 : 1); actual = v }
  }
  if (!actual) return null
  sumandos.push(actual)
  return sumandos.reduce<Q>((a, v, i) => q(a[0] * v[1] + signos[i] * v[0] * a[1], a[1] * v[1]), [0, 1])
}

// Operación del enunciado (la más larga), sin la numeración del reactivo.
const OPERACION = /\d+(?:\s*\/\s*\d+|[.,]\d+)?(?:\s*(?:[-+*:−–×·÷]|\sx\s)\s*\d+(?:\s*\/\s*\d+|[.,]\d+)?)+/g
export function operacionDe(enunciado: string): Q | null {
  const sin = enunciado.replace(/^\s*\d{1,2}\s*[.)]\s*/, '')
  const candidatas = (sin.match(OPERACION) ?? []).sort((a, b) => b.length - a.length)
  for (const c of candidatas) { const v = evaluar(c); if (v) return v }
  return null
}

// Valor de una opción o respuesta: el número que la forma (sin aclaraciones
// entre paréntesis ni signos finales). null si no es solo un número.
export function valorDe(texto: string): Q | null {
  const t = texto.replace(/\([^)]*\)/g, ' ').replace(/[.;,]\s*$/, '').trim()
  return racional(t)
}

export type Clave = { letra: string | null; valor: string; inicio: number; fin: number; seccion: 'respuesta' | 'clave' }
export type Reactivo = {
  numero: number
  inicio: number
  fin: number
  enunciado: string
  opciones: Map<string, { texto: string; inicio: number; fin: number }>
  claves: Clave[]
}
export type Seccion = 'encabezado' | 'enunciado' | 'opcion' | 'respuesta' | 'clave' | 'texto'

const NUMERADO = /^\s*(\d{1,2})\s*[.)]\s+(.+)$/
const OPCION = /^\s*(?:\(([a-eA-E])\)|([a-e])[).]|([A-E])\))\s*(.+?)\s*$/
const RESPUESTA = /^\s*(?:[✅✔️☑️]\s*)?(?:respuesta|clave|soluci[oó]n)(?:\s+(?:correcta|esperada))?\s*:\s*(.+?)\s*$/i
const RENGLON_CLAVE = /^\s*(\d{1,2})\s*(?:[—–\-.):]\s*|\s+)(.+?)\s*$/
const esTitulo = (l: string) => /^\s*(?:#{1,6}\s|[\p{Extended_Pictographic}])/u.test(l) || (/[A-ZÁÉÍÓÚÑ]{4}/.test(l) && l.trim() === l.trim().toUpperCase() && !/[?¿]/.test(l) && l.trim().length < 70)
const esTituloDeClaves = (l: string) => esTitulo(l) && /respuestas?|claves?|soluci[oó]n|solucionario/i.test(l)

function claveDe(valor: string, inicio: number, fin: number, seccion: Clave['seccion']): Clave {
  const m = valor.match(/^\(?([a-eA-E])\)\s*(.*)$/) ?? valor.match(/^([a-eA-E])\s*$/) ?? valor.match(/^([a-eA-E])[.:]\s+(.*)$/)
  return { letra: m ? m[1].toLowerCase() : null, valor: m ? (m[2] ?? '').trim() : valor.trim(), inicio, fin, seccion }
}

export function reactivosDe(texto: string): Reactivo[] {
  const reactivos: Reactivo[] = []
  let actual: Reactivo | null = null
  let enClaves = false
  // Tras un renglón vacío, el reactivo sigue solo si continúa con una opción
  // o su respuesta (p. ej. «1. 3/4 − 1/8 = ___» ⏎ ⏎ «Respuesta: …»); otro
  // texto ya no le pertenece.
  let trasVacio = false
  let pos = 0
  for (const linea of texto.split('\n')) {
    const inicio = pos
    const fin = pos + linea.length
    pos = fin + 1
    if (esTitulo(linea) && !NUMERADO.test(linea)) {
      enClaves = esTituloDeClaves(linea)
      if (actual) { actual.fin = inicio; actual = null }
      continue
    }
    if (enClaves) {
      const m = linea.match(RENGLON_CLAVE)
      const destino = m ? reactivos.find((r) => r.numero === Number(m[1])) : undefined
      if (m && destino) destino.claves.push(claveDe(m[2], inicio, fin, 'clave'))
      continue
    }
    const n = linea.match(NUMERADO)
    if (n) {
      trasVacio = false
      if (actual) actual.fin = inicio
      actual = { numero: Number(n[1]), inicio, fin, enunciado: n[2].trim(), opciones: new Map(), claves: [] }
      reactivos.push(actual)
      continue
    }
    if (!actual) continue
    if (!linea.trim()) { trasVacio = true; continue }
    if (trasVacio && !RESPUESTA.test(linea) && !OPCION.test(linea) && !/^\s*_{3,}/.test(linea)) { actual = null; trasVacio = false; continue }
    trasVacio = false
    actual.fin = fin
    const r = linea.match(RESPUESTA)
    if (r) { actual.claves.push(claveDe(r[1], inicio, fin, 'respuesta')); continue }
    const o = linea.match(OPCION)
    if (o) { actual.opciones.set((o[1] ?? o[2] ?? o[3]).toLowerCase(), { texto: o[4], inicio, fin }); continue }
  }
  return reactivos
}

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

export type Problema = 'clave_incorrecta' | 'multiples_correctas' | 'sin_opcion_correcta' | 'respuesta_incorrecta' | 'procedimiento_incorrecto'
export type EstadoReactivo = { numero: number; verificable: boolean; correctas: string[]; problemas: Problema[] }

// Procedimiento encadenado de una respuesta abierta: cada igualdad entre
// partes numéricas debe cumplirse; devuelve el valor final o null.
function procedimiento(valor: string): { final: Q | null; correcto: boolean } {
  let correcto = true
  let final: Q | null = null
  for (const tramo of plano(valor).split(/[,;]|\b(?:entonces|luego|por lo tanto|y)\b/i)) {
    const partes = tramo.split('=').map((p) => p.replace(/\([^)]*\)/g, '').trim()).filter(Boolean)
    const valores = partes.map((p) => evaluar(p) ?? racional(p))
    if (valores.some((v) => !v)) {
      // Tramo en prosa sin igualdades («el resultado es 3/8»): cuenta su
      // número final; con igualdades no interpretables, no se juzga.
      const ultimo = partes.length === 1 ? partes[0].match(/(\d+\s*\/\s*\d+|\d+(?:[.,]\d+)?)\s*\.?$/) : null
      if (ultimo) final = racional(ultimo[1])
      continue
    }
    if (valores.length > 1 && valores.some((v) => !iguales(v, valores[0]))) correcto = false
    if (valores.length) final = valores[valores.length - 1]
  }
  return { final, correcto }
}

export function evaluarReactivo(r: Reactivo): EstadoReactivo {
  const base: EstadoReactivo = { numero: r.numero, verificable: false, correctas: [], problemas: [] }
  const esperado = operacionDe(r.enunciado)
  if (!esperado) return base
  const problemas: Problema[] = []
  if (r.opciones.size) {
    const valores = [...r.opciones].map(([letra, o]) => [letra, valorDe(o.texto)] as const)
    if (valores.some(([, v]) => !v)) return base
    const correctas = valores.filter(([, v]) => iguales(v, esperado)).map(([l]) => l)
    if (!correctas.length) problemas.push('sin_opcion_correcta')
    if (correctas.length > 1) problemas.push('multiples_correctas')
    for (const c of r.claves) if (c.letra && !correctas.includes(c.letra)) problemas.push('clave_incorrecta')
    return { numero: r.numero, verificable: true, correctas, problemas: [...new Set(problemas)] }
  }
  const respuestas = r.claves.filter((c) => c.valor)
  if (!respuestas.length) return base
  let verificable = false
  for (const c of respuestas) {
    const p = procedimiento(c.valor)
    if (!p.final) continue
    verificable = true
    if (!p.correcto) problemas.push('procedimiento_incorrecto')
    if (!iguales(p.final, esperado)) problemas.push('respuesta_incorrecta')
  }
  return { numero: r.numero, verificable, correctas: [], problemas: [...new Set(problemas)] }
}

export type Auditoria = { reactivos: number; verificables: number; problemas: { numero: number; problema: Problema }[] }
export function auditarReactivos(texto: string): Auditoria {
  const estados = reactivosDe(texto).map(evaluarReactivo)
  return { reactivos: estados.length, verificables: estados.filter((e) => e.verificable).length, problemas: estados.flatMap((e) => e.problemas.map((problema) => ({ numero: e.numero, problema }))) }
}

// Compatibilidad: letra correcta de una pregunta con opciones (null si
// ninguna, undefined si no hay operación verificable).
export function claveCalculada(pregunta: string, opciones: ReadonlyMap<string, string>): string | null | undefined {
  const r: Reactivo = { numero: 0, inicio: 0, fin: 0, enunciado: pregunta, opciones: new Map([...opciones].map(([l, t]) => [l, { texto: t, inicio: 0, fin: 0 }])), claves: [] }
  const e = evaluarReactivo(r)
  if (!e.verificable) return undefined
  return e.correctas[0] ?? null
}
