// lib/verificacion/reparacion.ts
//
// V3-B: reparación LOCALIZADA de los defectos objetivos que V3-A no puede
// corregir sin reescribir contenido. Interruptor independiente, apagado por
// defecto (CORRECCION_REPARACION=1). Se ejecuta después de V3-A y antes de
// consolidar el texto definitivo, dentro de la misma retención (latidos).
//
// Defectos elegibles (opción múltiple, con evidencia determinista):
//   - varias opciones correctas (por valor o por una condición exacta como
//     «mayor que ambos factores»);
//   - distractores matemáticamente equivalentes o duplicados;
//   - ninguna opción correcta (objetivo verificable);
//   - clave y explicación contradictorias.
//
// 1. Reparación PROGRAMÁTICA (sin IA), con el motor racional de reactivos.ts:
//    se conserva la opción válida (la de la clave si existe; sin clave, la
//    forma más simple) y las demás opciones correctas o equivalentes se
//    sustituyen por distractores de errores típicos del operador (sumar
//    numeradores y denominadores, multiplicar en cruz, etc.), con el mismo
//    formato y unidad, distintos en valor de todas las opciones y del
//    resultado. Una explicación que nombra una opción sustituida pierde esa
//    oración (plantilla determinista); si no queda explicación, va a IA.
//    En problemas redactados sin valor calculable, quitar la equivalencia es
//    una reparación ESTRUCTURAL: no prueba que la clave sea correcta
//    (verificación semántica pendiente, registrada como tal).
//    Nunca se inventan claves, nunca se agregan a un cuestionario sin claves,
//    nunca se cambia el enunciado; «ninguna opción correcta» y la explicación
//    contradictoria no se resuelven aquí.
// 2. Respaldo con IA: UNA sola llamada (Haiku, esfuerzo bajo) por material
//    con los bloques que el código no resolvió: solo sus bloques, su
//    diagnóstico estructurado y el contexto canónico; nunca el documento
//    completo. La salida es estructurada (opciones por letra, clave y, si
//    aplica, procedimiento) y el bloque se RECONSTRUYE en el servidor: el
//    enunciado, la numeración, las letras y el resto del documento no se
//    pueden modificar, y lo devuelto para reactivos no solicitados se ignora.
// Cada reactivo reparado se vuelve a validar (él y el material completo): si
// no queda con una sola respuesta correcta, distractores no equivalentes,
// clave y procedimiento coherentes y sin problemas nuevos, se conserva SOLO
// ese bloque como estaba. Sin reintentos, sin Sonnet, sin bucles. Si la
// llamada falla, expira o responde algo inválido, queda el texto anterior.

import type { ContextoEducativo } from '@/lib/acervo/evidencia'
import { costoEstimadoUsd } from '@/lib/asistente/telemetriaUso'
import { explicacionNombraOtraLetra, PREFIJO_CLAVE, reemplazar, type SolicitudReparacion } from './correccion'
import { auditarReactivos, comparacionDe, cumpleComparacion, evaluarReactivo, iguales, objetivoDe, operacionBinaria, operacionDe, reactivosDe, resultadosEscritos, unidadComun, valorDe, valorOperacion, type OperacionBinaria, type Operando, type Reactivo } from './reactivos'
import { motivoErrorApi } from './verificador'

export const reparacionActiva = (env = process.env) => env.CORRECCION_REPARACION === '1'
export const MODELO_REPARACION = 'claude-haiku-5-5'
// Haiku 5.5 piensa por omisión (esfuerzo «medium»); la documentación oficial
// recomienda bajar el esfuerzo en lugar de desactivar el razonamiento: con
// «low» razona menos y responde antes. El razonamiento cuenta en max_tokens.
export const LIMITES_REPARACION = { tiempoMs: 20_000, tokensSalida: 3_000, esfuerzo: 'low' as const, reactivos: 12, caracteresOpcion: 160, caracteresProcedimiento: 300 }

export type DefectoReparable = 'multiples_correctas' | 'opciones_equivalentes' | 'sin_opcion_correcta' | 'explicacion_contradictoria'
const REPARABLES = new Set<string>(['multiples_correctas', 'opciones_equivalentes', 'sin_opcion_correcta', 'explicacion_contradictoria'])
const OBJETIVOS = new Set(['multiples_correctas', 'opciones_equivalentes', 'sin_opcion_correcta', 'clave_incorrecta', 'operacion_incorrecta', 'procedimiento_incorrecto', 'respuesta_incorrecta', 'respuesta_inconsistente_con_operacion'])

type Q = [number, number]
const fraccion = (v: Q) => (v[1] === 1 ? String(v[0]) : `${v[0]}/${v[1]}`)
const mcd = (a: number, b: number): number => (b ? mcd(b, a % b) : Math.abs(a) || 1)
const valorDeOperando = (o: Operando): Q => [o.n / mcd(o.n, o.d), o.d / mcd(o.n, o.d)]
const escribir = (o: Operando) => (o.d === 1 ? String(o.n) : `${o.n}/${o.d}`)
const sinAclaraciones = (t: string) => t.replace(/\([^)]*\p{L}[^)]*\)/gu, ' ').replace(/\s+/g, ' ').trim()

export type ReactivoSolicitado = { numero: number; defectos: DefectoReparable[]; bloque: string; claveFinal: string | null; diagnostico: string[] }
// via: quién resolvió el reactivo; semantica: 'pendiente' cuando la reparación
// es solo estructural (problema redactado sin valor calculable).
export type ResultadoReactivo = { numero: number; resultado: 'aplicada' | 'rechazada' | 'no_reparable' | 'sin_respuesta' | 'pendiente_ia'; motivo: string; via?: 'programatica' | 'ia'; semantica?: 'pendiente' }
export type ResultadoReparacion = {
  texto: string
  cambio: boolean
  cambios: { antes: string; despues: string }[]
  estado: 'sin_defectos' | 'reparado' | 'parcial' | 'sin_cambios' | 'error'
  motivoError?: string
  reactivos: ResultadoReactivo[]
  programaticas: number
  enviadosIA: number
  residuales: number
  llamadas: number
  uso: { entrada: number; salida: number }
  caracteresSolicitud: number
  // null: la llamada no reportó uso (interrumpida o fallida): costo desconocido.
  costoUsd: number | null
  ms: number
}

// Valor correcto calculado de un reactivo (directo o inverso), si existe.
function esperadoDe(r: Reactivo): Q | null {
  const directo = operacionDe(r.enunciado)
  if (directo) return directo
  const opcionesConOperacion = [...r.opciones.values()].some((o) => /[\d)]\s*(?:[-+*:−–×·÷]|\sx\s)\s*[\d(]/.test(o.texto))
  return opcionesConOperacion ? objetivoDe(r.enunciado) : null
}

// Reactivos reparables: de opción múltiple, sin claves o con todas sus claves
// en forma de letra (la clave se reescribe sin ambigüedad), con algún defecto
// elegible. Sin claves explícitas (cuestionario) también se reparan.
export function reactivosParaReparar(texto: string, reparacion: SolicitudReparacion): ReactivoSolicitado[] {
  const porReactivo = new Map<number, DefectoReparable[]>()
  for (const h of reparacion.hallazgos) if (h.reactivo !== null && REPARABLES.has(h.tipo)) porReactivo.set(h.reactivo, [...(porReactivo.get(h.reactivo) ?? []), h.tipo as DefectoReparable])
  const reactivos = reactivosDe(texto)
  const salida: ReactivoSolicitado[] = []
  for (const [numero, defectos] of porReactivo) {
    const r = reactivos.find((x) => x.numero === numero)
    if (!r || r.opciones.size < 2 || r.claves.some((c) => !c.letra)) continue
    const e = evaluarReactivo(r)
    const unidad = unidadComun([...r.opciones.values()].map((o) => o.texto))
    const valores = [...r.opciones].map(([l, o]) => [l, valorDe(o.texto, unidad)] as const)
    const esperado = esperadoDe(r)
    const comparacion = comparacionDe(r.enunciado)
    const sinClave = !r.claves.length
    const diagnostico: string[] = []
    if (comparacion) diagnostico.push(`Condición exacta: el resultado debe ser ${comparacion === 'mayor_que_ambos' ? 'mayor' : 'menor'} que ambos factores. La cumplen: ${e.correctas.join(', ') || 'ninguna'}.`)
    else if (esperado) diagnostico.push(`Valor correcto calculado: ${fraccion(esperado)}.`)
    if (defectos.includes('multiples_correctas')) diagnostico.push(`Varias opciones son correctas: ${e.correctas.join(', ')}. Debe quedar solo una correcta${sinClave ? '' : ` (la que señala la clave: ${e.letraClave ?? '-'})`}.`)
    if (defectos.includes('sin_opcion_correcta')) diagnostico.push(`Ninguna opción es correcta: cambia una sola opción para que sea la correcta${sinClave ? '' : ` (de preferencia la que señala la clave: ${e.letraClave ?? '-'})`}; no cambies el enunciado.`)
    if (defectos.includes('opciones_equivalentes')) {
      const grupos = new Map<string, string[]>()
      for (const [l, v] of valores) if (v) grupos.set(fraccion(v), [...(grupos.get(fraccion(v)) ?? []), l])
      const repetidos = [...grupos].filter(([k, ls]) => ls.length > 1 && (!esperado || k !== fraccion(esperado)))
      diagnostico.push(`Distractores con el mismo valor: ${repetidos.map(([k, ls]) => `${ls.join(' y ')} (= ${k})`).join('; ')}. Cada distractor debe tener un valor distinto.`)
    }
    if (defectos.includes('explicacion_contradictoria')) diagnostico.push('La explicación o el procedimiento no coincide con la clave: deben quedar coherentes con la respuesta correcta.')
    if (!esperado && !comparacion) diagnostico.push(`No hay un valor calculable: ${sinClave ? 'conserva una de las opciones equivalentes tal como está' : `conserva la clave (${e.letraClave ?? '-'}) y su opción tal como están`}.`)
    if (sinClave) diagnostico.push('El reactivo no tiene clave escrita: no se agregará; en «clave» indica la letra de la opción correcta.')
    salida.push({ numero, defectos, bloque: texto.slice(r.inicio, r.fin).trim(), claveFinal: r.claves.find((c) => c.seccion === 'clave') ? texto.slice(r.claves.find((c) => c.seccion === 'clave')!.inicio, r.claves.find((c) => c.seccion === 'clave')!.fin).trim() : null, diagnostico })
  }
  return salida.slice(0, LIMITES_REPARACION.reactivos)
}

// ---------- Reparación programática ----------

// Errores típicos de cada operador con los números tal como se escribieron
// (los distractores que un alumno produciría). Solo se usan los que quedan
// con un valor distinto de todas las opciones y del resultado.
function erroresTipicos(o: OperacionBinaria): Operando[] {
  const { n: n1, d: d1 } = o.a
  const { n: n2, d: d2 } = o.b
  if (o.op === '*') return [{ n: n1 + n2, d: d1 + d2 }, { n: n1 * d2, d: d1 * n2 }, { n: n1 * n2, d: d1 + d2 }, { n: n1 + n2, d: d1 * d2 }, { n: n1 * n2, d: d1 }, { n: n1 * n2, d: d2 }]
  if (o.op === '+') return [{ n: n1 + n2, d: d1 + d2 }, { n: n1 * n2, d: d1 * d2 }, { n: n1 + n2, d: Math.max(d1, d2) }, { n: n1 + n2, d: d1 * d2 }]
  if (o.op === '-') return [{ n: n1 - n2, d: d1 - d2 }, { n: n1 - n2, d: Math.max(d1, d2) }, { n: n1 - n2, d: d1 * d2 }, { n: n1 + n2, d: d1 + d2 }]
  return [{ n: n1 * n2, d: d1 * d2 }, { n: d1 * n2, d: n1 * d2 }, { n: n1, d: d1 * n2 }, { n: n1 + n2, d: d1 + d2 }]
}
// Variaciones cercanas de un número escrito (respaldo).
const variaciones = (o: Operando): Operando[] => [{ n: o.n + 1, d: o.d }, { n: o.n, d: o.d + 1 }, { n: o.n + 2, d: o.d }, { n: o.n, d: o.d + 2 }, { n: o.n - 1, d: o.d }, { n: o.n * 2, d: o.d }]
// Operación binaria del enunciado cuyo valor es el esperado.
function operacionDelEnunciado(enunciado: string, esperado: Q): OperacionBinaria | null {
  const sin = sinAclaraciones(enunciado.replace(/^\s*\d{1,2}\s*[.)]\s*/, ''))
  for (const m of sin.matchAll(/\d+(?:\s*\/\s*\d+)?\s*[+\-−–×·*÷:x]\s*\d+(?:\s*\/\s*\d+)?/gi)) {
    const o = operacionBinaria(m[0])
    if (o && iguales(valorOperacion(o), esperado)) return o
  }
  return null
}
// Número escrito al inicio de una opción y su sufijo (unidad), sin aclaraciones.
function numeroEscrito(texto: string): { valor: Operando; sufijo: string } | null {
  const m = sinAclaraciones(texto).replace(/[.;,]$/, '').match(/^(\d+)(?:\s*\/\s*(\d+))?((?:\s+[^\d\s][^\d]*)?)$/)
  return m && Number(m[2] ?? 1) ? { valor: { n: Number(m[1]), d: Number(m[2] ?? 1) }, sufijo: m[3] } : null
}
// Forma más simple de un grupo de opciones (fracción irreducible y menor
// denominador); empate: la primera.
function masSimple(letras: string[], r: Reactivo): string {
  const peso = (l: string) => { const v = numeroEscrito(r.opciones.get(l)!.texto)?.valor; return v ? (mcd(v.n, v.d) === 1 ? 0 : 1000) + v.d : 2000 }
  return [...letras].sort((a, b) => peso(a) - peso(b) || a.localeCompare(b))[0]
}

type Plan = { conservar: Set<string>; reemplazar: string[]; semantica: 'verificada' | 'pendiente' }
// Qué opciones se conservan y cuáles se sustituyen; null si no hay una
// decisión inequívoca (va a IA o queda pendiente).
function planDe(r: Reactivo, defectos: DefectoReparable[]): Plan | null {
  if (defectos.includes('sin_opcion_correcta') || defectos.includes('explicacion_contradictoria')) return null
  const e = evaluarReactivo(r)
  const clave = r.claves.length ? e.letraClave : null
  if (r.claves.length && !clave) return null
  const reemplazar = new Set<string>()
  const conservar = new Set<string>()
  if (defectos.includes('multiples_correctas')) {
    if (!e.verificable || e.correctas.length < 2) return null
    const queda = clave ? (e.correctas.includes(clave) ? clave : null) : masSimple(e.correctas, r)
    if (!queda) return null
    conservar.add(queda)
    for (const l of e.correctas) if (l !== queda) reemplazar.add(l)
  }
  if (defectos.includes('opciones_equivalentes')) {
    const unidad = unidadComun([...r.opciones.values()].map((o) => o.texto))
    const grupos = new Map<string, string[]>()
    for (const [l, o] of r.opciones) {
      if (reemplazar.has(l)) continue
      const op = operacionBinaria(o.texto)
      const v = op ? valorOperacion(op) : valorDe(o.texto, unidad)
      if (!v) return null
      grupos.set(fraccion(v), [...(grupos.get(fraccion(v)) ?? []), l])
    }
    for (const ls of grupos.values()) {
      if (ls.length < 2) continue
      const queda = clave && ls.includes(clave) ? clave : ls.find((l) => conservar.has(l)) ?? masSimple(ls, r)
      conservar.add(queda)
      for (const l of ls) if (l !== queda) reemplazar.add(l)
    }
  }
  if (!reemplazar.size) return null
  return { conservar, reemplazar: [...reemplazar].sort(), semantica: e.verificable ? 'verificada' : 'pendiente' }
}

// Texto sustituto de UNA opción: mismo formato (número o operación) y unidad,
// valor distinto de las demás opciones (ya actualizadas) y del resultado, y
// que no cumpla la condición exacta del enunciado. null si no hay candidato.
function sustituto(r: Reactivo, letra: string, textos: Map<string, string>): string | null {
  const original = r.opciones.get(letra)!.texto
  const otros = [...textos].filter(([l]) => l !== letra).map(([, t]) => t)
  const unidad = unidadComun([...textos.values()])
  const valorTexto = (t: string): Q | null => { const op = operacionBinaria(t); return op ? valorOperacion(op) : valorDe(t, unidad) }
  const valoresOtros = otros.map(valorTexto)
  const esperado = esperadoDe(r)
  const comparacion = comparacionDe(r.enunciado)
  const distinto = (v: Q | null) => !!v && v[0] > 0 && !valoresOtros.some((w) => iguales(w, v)) && !(esperado && iguales(esperado, v))
  const opOriginal = operacionBinaria(original)
  if (opOriginal) {
    // Opción que es una operación: se cambia un solo operando.
    const candidatos = [...variaciones(opOriginal.b).map((b) => ({ ...opOriginal, b })), ...variaciones(opOriginal.a).map((a) => ({ ...opOriginal, a }))]
    for (const c of candidatos) {
      // Operandos absurdos: no positivos, enormes o fracciones que valen 1 («2/2»).
      if ([c.a, c.b].some((o) => o.n <= 0 || o.d <= 0 || o.n > 99 || o.d > 99 || (o.d !== 1 && o.n === o.d))) continue
      if (comparacion && cumpleComparacion(c, comparacion)) continue
      const texto = `${escribir(c.a)} ${opOriginal.simbolo} ${escribir(c.b)}`
      if (distinto(valorOperacion(c)) && !otros.includes(texto)) return texto
    }
    return null
  }
  const escrito = numeroEscrito(original)
  if (!escrito) return null
  const fracciones = otros.map((t) => numeroEscrito(t)?.valor).filter((v): v is Operando => !!v)
  const todasEnteras = fracciones.length > 0 && fracciones.every((v) => v.d === 1)
  const todasFraccion = fracciones.length > 0 && fracciones.every((v) => v.d !== 1)
  const maximo = Math.max(...valoresOtros.filter((v): v is Q => !!v).map((v) => v[0] / v[1]), esperado ? esperado[0] / esperado[1] : 0)
  const opEnunciado = esperado ? operacionDelEnunciado(r.enunciado, esperado) : null
  const candidatos = [...(opEnunciado ? erroresTipicos(opEnunciado) : []), ...(esperado ? variaciones({ n: esperado[0], d: esperado[1] }) : []), ...variaciones(escrito.valor)]
  for (const c of candidatos) {
    if (c.n <= 0 || c.d <= 0 || c.n > 200 || c.d > 200 || (c.d !== 1 && c.n === c.d)) continue
    if ((todasFraccion && c.d === 1) || (todasEnteras && c.d !== 1)) continue
    const v = valorDeOperando(c)
    if (maximo && v[0] / v[1] > maximo * 4 + 1) continue
    const texto = `${escribir(c)}${escrito.sufijo}`
    if (distinto(v) && !otros.includes(texto)) return texto
  }
  return null
}

const OPCION_PREFIJO = /^(\s*(?:\([a-eA-E]\)|[a-e][).]|[A-E]\))\s*)/
// Oración que nombra una opción sustituida («Las opciones c) y d) son…»).
const nombraLetra = (oracion: string, letras: string[]) => letras.some((l) => new RegExp(`(?:^|[\\s(,])${l}\\)|\\bopci[oó]n(?:es)?\\s+(?:[a-e]\\)?\\s*(?:,|y)\\s*)*\\(?${l}\\b`, 'i').test(oracion))
// Comentario del generador sobre el propio defecto («¡también es correcta!»,
// «se recomienda al docente revisar esta equivalencia»): deja de ser cierto
// al reparar y se quita con la misma plantilla.
const COMENTA_DEFECTO = /tambi[eé]n (?:es|son|ser[ií]a) correct|tambi[eé]n da|solo una opci[oó]n sea v[aá]lida|se recomienda al docente|revis(?:ar|e) (?:esta|la) equivalencia|ajustar las opciones|son equivalentes entre s[ií]/i
const sobraTrasReparar = (oracion: string, letras: string[]) => nombraLetra(oracion, letras) || COMENTA_DEFECTO.test(oracion)

// Reparación programática de UN reactivo: texto nuevo o motivo para IA.
export function repararReactivoProgramatico(texto: string, numero: number, defectos: DefectoReparable[]): { texto: string; semantica: 'verificada' | 'pendiente'; recortada: boolean } | { motivo: string } {
  const r = reactivosDe(texto).find((x) => x.numero === numero)
  if (!r) return { motivo: 'estructura' }
  const plan = planDe(r, defectos)
  if (!plan) return { motivo: 'sin_decision_inequivoca' }
  const textos = new Map([...r.opciones].map(([l, o]) => [l, o.texto]))
  const cambios: { inicio: number; fin: number; nuevo: string }[] = []
  for (const letra of plan.reemplazar) {
    const nuevo = sustituto(r, letra, textos)
    const o = r.opciones.get(letra)!
    const prefijo = texto.slice(o.inicio, o.fin).match(OPCION_PREFIJO)?.[1]
    if (!nuevo || !prefijo) return { motivo: 'sin_distractor' }
    textos.set(letra, nuevo)
    cambios.push({ inicio: o.inicio, fin: o.fin, nuevo: `${prefijo}${nuevo}` })
  }
  // Explicaciones: se quita la oración que nombra una opción sustituida o que
  // comenta el defecto reparado.
  let recortada = false
  const renglonesFijos = new Set([r.inicio, ...r.claves.map((c) => c.inicio), ...[...r.opciones.values()].map((o) => o.inicio)])
  let pos = r.inicio
  for (const linea of texto.slice(r.inicio, r.fin).split('\n')) {
    const inicio = pos
    pos += linea.length + 1
    if (renglonesFijos.has(inicio) || !sobraTrasReparar(linea, plan.reemplazar)) continue
    const prefijo = linea.match(/^\s*(?:[\p{L} ]{3,25}:\s*)?/u)?.[0] ?? ''
    const oraciones = linea.slice(prefijo.length).split(/(?<=[.!?])\s+/)
    const quedan = oraciones.filter((o) => !sobraTrasReparar(o, plan.reemplazar))
    if (!quedan.join(' ').trim()) return { motivo: 'explicacion_requiere_ia' }
    recortada = true
    cambios.push({ inicio, fin: inicio + linea.length, nuevo: `${prefijo}${quedan.join(' ')}` })
  }
  return { texto: cambios.sort((a, b) => b.inicio - a.inicio).reduce((t, c) => reemplazar(t, c.inicio, c.fin, c.nuevo), texto), semantica: plan.semantica, recortada }
}

// ---------- Respaldo con IA ----------

const ESQUEMA = {
  type: 'object',
  properties: {
    reparaciones: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          reactivo: { type: 'integer', description: 'Número del reactivo reparado (uno de los solicitados).' },
          opciones: { type: 'array', items: { type: 'object', properties: { letra: { type: 'string' }, texto: { type: 'string', description: 'Texto de la opción, sin la letra.' } }, required: ['letra', 'texto'], additionalProperties: false }, description: 'TODAS las opciones del reactivo, con las mismas letras y en el mismo orden.' },
          clave: { type: 'string', description: 'Letra de la única opción correcta.' },
          procedimiento: { type: 'string', description: 'Procedimiento corregido si el reactivo tenía uno; si no, cadena vacía.' },
        },
        required: ['reactivo', 'opciones', 'clave', 'procedimiento'],
        additionalProperties: false,
      },
    },
    no_reparables: { type: 'array', items: { type: 'integer' }, description: 'Reactivos que solo se podrían reparar cambiando el enunciado.' },
  },
  required: ['reparaciones', 'no_reparables'],
  additionalProperties: false,
}

export function instruccionesReparacion(): string {
  return [
    'Reparas reactivos de opción múltiple de materiales educativos para docentes de educación básica en México. Recibes SOLO los reactivos con un defecto objetivo ya diagnosticado por cálculo exacto.',
    'Para cada reactivo: conserva el enunciado, los números, el objetivo, la dificultad, la cantidad de opciones y sus letras. Cambia lo mínimo: sustituye solo las opciones defectuosas por distractores plausibles (errores típicos del tema) que no sean correctos ni tengan el valor de otra opción.',
    'Debe quedar exactamente una opción correcta y la clave debe señalarla; si el reactivo tiene procedimiento, debe llegar al mismo resultado que la clave. No cambies las opciones que no tienen defecto.',
    'Si la única forma de reparar un reactivo es cambiar su enunciado, no lo repares: inclúyelo en no_reparables.',
    'Responde únicamente con el JSON del esquema, sin explicaciones.',
  ].join('\n')
}

export function solicitudReparacion(reactivos: ReactivoSolicitado[], destino: ContextoEducativo | null): string {
  const contexto = destino && (destino.nivel || destino.fase) ? `CONTEXTO EDUCATIVO: ${[destino.nivel, destino.grado ? `${destino.grado}°` : '', destino.fase ? `fase ${destino.fase}` : ''].filter(Boolean).join(' · ')}\n\n` : ''
  return `${contexto}${reactivos.map((r) => `REACTIVO ${r.numero}\n<<<\n${r.bloque}\n>>>\nDIAGNÓSTICO:\n${r.diagnostico.map((d) => `- ${d}`).join('\n')}`).join('\n\n')}`
}

type Propuesta = { reactivo: number; opciones: { letra: string; texto: string }[]; clave: string; procedimiento: string }
const PROCEDIMIENTO = /^(\s*(?:operaci[oó]n|procedimiento|c[aá]lculo|desarrollo)\s*:\s*)(.+?)\s*$/i

// Bloque reconstruido con la propuesta: solo renglones de opciones, claves y
// (si hay uno solo) procedimiento del reactivo; null si la forma no coincide.
// Un reactivo sin claves escritas no recibe ninguna.
export function aplicarPropuesta(texto: string, r: Reactivo, p: Propuesta): string | null {
  const letras = [...r.opciones.keys()]
  const nuevas = new Map(p.opciones.map((o) => [o.letra.trim().toLowerCase().replace(/[^a-e]/g, ''), o.texto.replace(/\s+/g, ' ').trim()]))
  const clave = p.clave.trim().toLowerCase().replace(/[^a-e]/g, '')
  if (nuevas.size !== letras.length || letras.some((l) => !nuevas.get(l)) || !letras.includes(clave)) return null
  if ([...nuevas.values()].some((t) => t.length > LIMITES_REPARACION.caracteresOpcion || /^\(?[a-e][).]\s/i.test(t))) return null
  const cambios: { inicio: number; fin: number; nuevo: string }[] = []
  for (const [l, o] of r.opciones) {
    const linea = texto.slice(o.inicio, o.fin)
    const prefijo = linea.match(OPCION_PREFIJO)?.[1]
    if (!prefijo) return null
    if (nuevas.get(l) !== o.texto.trim()) cambios.push({ inicio: o.inicio, fin: o.fin, nuevo: `${prefijo}${nuevas.get(l)}` })
  }
  if (r.claves.length) {
    const letraActual = r.claves[0].letra
    const textoClave = nuevas.get(clave)!
    if (clave !== letraActual || textoClave !== r.opciones.get(clave)!.texto.trim()) {
      for (const c of r.claves) {
        const prefijo = texto.slice(c.inicio, c.fin).match(PREFIJO_CLAVE)?.[0]
        if (!prefijo) return null
        cambios.push({ inicio: c.inicio, fin: c.fin, nuevo: `${prefijo}${clave}) ${textoClave}` })
      }
    }
  }
  const procedimiento = p.procedimiento.replace(/\s+/g, ' ').trim()
  if (procedimiento && procedimiento.length <= LIMITES_REPARACION.caracteresProcedimiento) {
    let pos = r.inicio
    const renglones: { inicio: number; fin: number; prefijo: string }[] = []
    for (const linea of texto.slice(r.inicio, r.fin).split('\n')) {
      const m = linea.match(PROCEDIMIENTO)
      if (m) renglones.push({ inicio: pos, fin: pos + linea.length, prefijo: m[1] })
      pos += linea.length + 1
    }
    if (renglones.length === 1) cambios.push({ inicio: renglones[0].inicio, fin: renglones[0].fin, nuevo: `${renglones[0].prefijo}${procedimiento}` })
  }
  return cambios.sort((a, b) => b.inicio - a.inicio).reduce((t, c) => reemplazar(t, c.inicio, c.fin, c.nuevo), texto)
}

// Aceptación determinista de UN reactivo reparado (él y el material).
// procedimientoRecortado: la reparación solo quitó oraciones de la
// explicación (no agrega afirmaciones nuevas que juzgar).
export function aceptarReparacion(antes: string, despues: string, numero: number, o: { procedimientoRecortado?: boolean } = {}): string | null {
  const ra = reactivosDe(antes)
  const rd = reactivosDe(despues)
  const a = ra.find((x) => x.numero === numero)
  const d = rd.find((x) => x.numero === numero)
  if (!a || !d || ra.length !== rd.length) return 'estructura'
  if (d.enunciado !== a.enunciado) return 'enunciado_modificado'
  if ([...d.opciones.keys()].join() !== [...a.opciones.keys()].join()) return 'opciones_modificadas'
  if (d.claves.length !== a.claves.length) return 'claves_modificadas'
  const ea = evaluarReactivo(a)
  const ed = evaluarReactivo(d)
  if (ed.problemas.some((p) => OBJETIVOS.has(p))) return `persiste:${ed.problemas.filter((p) => OBJETIVOS.has(p)).join('+')}`
  if (ea.verificable) {
    if (!ed.verificable || ed.correctas.length !== 1 || (d.claves.length && ed.letraClave !== ed.correctas[0])) return 'clave_no_unica'
    // El procedimiento solo se juzga si la reparación lo cambió (uno previo
    // que no se tocó no es un error introducido).
    const esperado = esperadoDe(d)
    const escritos = resultadosEscritos(d)
    const cambiado = !o.procedimientoRecortado && JSON.stringify(escritos) !== JSON.stringify(resultadosEscritos(a))
    if (esperado && cambiado && escritos.some((v) => !iguales(v, esperado))) return 'procedimiento_incoherente'
  } else if (a.claves.length) {
    // Sin valor calculable no se puede comprobar otra clave: no debe cambiar.
    if (ed.letraClave !== ea.letraClave || d.opciones.get(ea.letraClave ?? '')?.texto.trim() !== a.opciones.get(ea.letraClave ?? '')?.texto.trim()) return 'clave_no_verificable'
  } else {
    // Sin clave ni valor calculable: al menos una opción original de cada
    // grupo equivalente debe seguir igual (nunca se sustituye todo el grupo).
    const iguales_ = [...d.opciones].filter(([l, o]) => a.opciones.get(l)?.texto.trim() === o.texto.trim()).length
    if (iguales_ < a.opciones.size - Math.floor(a.opciones.size / 2)) return 'sin_ancla_verificable'
  }
  if (ed.letraClave && explicacionNombraOtraLetra(despues, d, ed.letraClave)) return 'explicacion_contradictoria'
  // Ningún problema nuevo en el resto del material.
  const firma = (t: string) => new Set([...auditarReactivos(t).problemas.filter((p) => p.numero !== numero).map((p) => `r${p.numero}.${p.problema}`), ...auditarReactivos(t).material])
  const previos = firma(antes)
  if ([...firma(despues)].some((x) => !previos.has(x))) return 'problema_nuevo'
  return null
}

type ClienteMensajes = { messages: { create: (p: never, o?: never) => Promise<unknown> } }

export async function repararMaterial(cliente: ClienteMensajes, texto: string, reparacion: SolicitudReparacion, opciones: { destino?: ContextoEducativo | null; senal?: AbortSignal } = {}): Promise<ResultadoReparacion> {
  const t0 = Date.now()
  const solicitados = reactivosParaReparar(texto, reparacion)
  const objetivos = (t: string) => auditarReactivos(t).problemas.filter((p) => OBJETIVOS.has(p.problema)).length
  const base: ResultadoReparacion = { texto, cambio: false, cambios: [], estado: 'sin_defectos', reactivos: [], programaticas: 0, enviadosIA: 0, residuales: objetivos(texto), llamadas: 0, uso: { entrada: 0, salida: 0 }, caracteresSolicitud: 0, costoUsd: 0, ms: 0 }
  if (!solicitados.length) return { ...base, ms: Date.now() - t0 }
  let actual = texto
  const reactivos: ResultadoReactivo[] = []
  // 1. Programática: cada reactivo se acepta o se revierte solo.
  const paraIA: number[] = []
  for (const s of solicitados) {
    const p = repararReactivoProgramatico(actual, s.numero, s.defectos)
    const motivo = 'texto' in p ? aceptarReparacion(actual, p.texto, s.numero, { procedimientoRecortado: p.recortada }) : p.motivo
    if ('texto' in p && !motivo) {
      actual = p.texto
      reactivos.push({ numero: s.numero, resultado: 'aplicada', motivo: 'validada', via: 'programatica', ...(p.semantica === 'pendiente' ? { semantica: 'pendiente' as const } : {}) })
    } else paraIA.push(s.numero)
  }
  const programaticas = reactivos.length
  // 2. IA: solo los bloques pendientes, una llamada. Un reactivo sin clave ni
  // valor calculable no tiene ancla verificable: no se envía.
  const pendientes = reactivosParaReparar(actual, { ...reparacion, hallazgos: reparacion.hallazgos.filter((h) => h.reactivo !== null && paraIA.includes(h.reactivo)) })
    .filter((s) => { const r = reactivosDe(actual).find((x) => x.numero === s.numero)!; return r.claves.length || esperadoDe(r) || comparacionDe(r.enunciado) })
  for (const n of paraIA) if (!pendientes.some((s) => s.numero === n)) reactivos.push({ numero: n, resultado: 'no_reparable', motivo: 'sin_ancla_verificable' })
  const cierre = (extra: Partial<ResultadoReparacion> = {}): ResultadoReparacion => {
    const a = texto.split('\n')
    const b = actual.split('\n')
    const cambios = a.length === b.length ? a.flatMap((l, i) => (l !== b[i] ? [{ antes: l, despues: b[i] }] : [])) : []
    const aplicadas = reactivos.filter((x) => x.resultado === 'aplicada').length
    const orden = reactivos.sort((x, y) => x.numero - y.numero)
    return { ...base, texto: actual, cambio: actual !== texto, cambios, reactivos: orden, programaticas, enviadosIA: pendientes.length, residuales: objetivos(actual), estado: aplicadas === solicitados.length ? 'reparado' : aplicadas ? 'parcial' : 'sin_cambios', ms: Date.now() - t0, ...extra }
  }
  if (!pendientes.length) return cierre()
  const contenido = solicitudReparacion(pendientes, opciones.destino ?? null)
  const sinRespuesta = (motivo: string) => { for (const s of pendientes) reactivos.push({ numero: s.numero, resultado: 'sin_respuesta', motivo, via: 'ia' }) }
  type Respuesta = { content?: { type: string; text?: string }[]; stop_reason?: string; usage?: { input_tokens?: number; output_tokens?: number } }
  let respuesta: Respuesta
  try {
    respuesta = await cliente.messages.create({
      model: MODELO_REPARACION,
      max_tokens: LIMITES_REPARACION.tokensSalida,
      system: instruccionesReparacion(),
      output_config: { effort: LIMITES_REPARACION.esfuerzo, format: { type: 'json_schema', schema: ESQUEMA } },
      messages: [{ role: 'user', content: contenido }],
    } as never, { timeout: LIMITES_REPARACION.tiempoMs, maxRetries: 0, ...(opciones.senal ? { signal: opciones.senal } : {}) } as never) as Respuesta
  } catch (e) {
    const motivo = motivoErrorApi(e)
    sinRespuesta(motivo)
    // Sin uso reportado: la facturación de una llamada interrumpida es desconocida.
    return cierre({ estado: programaticas ? 'parcial' : 'error', motivoError: motivo, llamadas: 1, caracteresSolicitud: contenido.length, costoUsd: null })
  }
  const uso = { entrada: respuesta.usage?.input_tokens ?? 0, salida: respuesta.usage?.output_tokens ?? 0 }
  const costoUsd = respuesta.usage ? costoEstimadoUsd(MODELO_REPARACION, { entrada: uso.entrada, salida: uso.salida, cacheEscritura: 0, cacheEscritura1h: 0, cacheLectura: 0, busquedas: 0 }) : null
  const comun = { llamadas: 1, uso, caracteresSolicitud: contenido.length, costoUsd }
  const fallo = (motivo: string) => { sinRespuesta(motivo); return cierre({ ...comun, estado: programaticas ? 'parcial' : 'error', motivoError: motivo }) }
  if (respuesta.stop_reason === 'max_tokens') return fallo('truncado')
  if (respuesta.stop_reason === 'refusal') return fallo('negativa')
  let datos: { reparaciones?: unknown; no_reparables?: unknown } | undefined
  try { datos = JSON.parse(respuesta.content?.find((b) => b.type === 'text')?.text ?? '') } catch { datos = undefined }
  if (!datos || !Array.isArray(datos.reparaciones) || !Array.isArray(datos.no_reparables)) return fallo('json_invalido')
  const propuestas = (datos.reparaciones as unknown[]).filter((p): p is Propuesta => !!p && typeof p === 'object' && Number.isInteger((p as Propuesta).reactivo) && Array.isArray((p as Propuesta).opciones) && (p as Propuesta).opciones.every((o) => o && typeof o.letra === 'string' && typeof o.texto === 'string') && typeof (p as Propuesta).clave === 'string' && typeof (p as Propuesta).procedimiento === 'string')
  const noReparables = new Set((datos.no_reparables as unknown[]).filter((n): n is number => Number.isInteger(n)))
  // Solo los reactivos SOLICITADOS (lo demás que devuelva el modelo se ignora),
  // una propuesta por reactivo, en orden; cada uno se acepta o se revierte solo.
  for (const s of pendientes) {
    const p = propuestas.find((x) => x.reactivo === s.numero)
    if (!p) { reactivos.push({ numero: s.numero, resultado: noReparables.has(s.numero) ? 'no_reparable' : 'sin_respuesta', motivo: noReparables.has(s.numero) ? 'requiere_cambiar_enunciado' : 'sin_propuesta', via: 'ia' }); continue }
    const r = reactivosDe(actual).find((x) => x.numero === s.numero)
    const nuevo = r ? aplicarPropuesta(actual, r, p) : null
    if (!nuevo) { reactivos.push({ numero: s.numero, resultado: 'rechazada', motivo: 'forma_invalida', via: 'ia' }); continue }
    const motivo = aceptarReparacion(actual, nuevo, s.numero)
    if (motivo) { reactivos.push({ numero: s.numero, resultado: 'rechazada', motivo, via: 'ia' }); continue }
    actual = nuevo
    reactivos.push({ numero: s.numero, resultado: 'aplicada', motivo: 'validada', via: 'ia' })
  }
  return cierre(comun)
}

// Telemetría sin contenido.
export function lineaReparacion(r: ResultadoReparacion, ruta: string): string {
  const detalle = r.reactivos.map((x) => `r${x.numero}.${x.via ?? '-'}.${x.resultado}.${x.motivo}${x.semantica ? '.semantica_pendiente' : ''}`).join(';') || '-'
  return `[REPARACION] ruta=${ruta} estado=${r.estado}${r.motivoError ? ` motivo=${r.motivoError}` : ''} programaticas=${r.programaticas} enviados_ia=${r.enviadosIA} aplicadas=${r.reactivos.filter((x) => x.resultado === 'aplicada').length} rechazadas=${r.reactivos.filter((x) => x.resultado === 'rechazada').length} semantica_pendiente=${r.reactivos.filter((x) => x.semantica).length} residuales=${r.residuales} llamadas=${r.llamadas} detalle=${detalle} caracteres=${r.caracteresSolicitud} entrada=${r.uso.entrada} salida=${r.uso.salida} ms=${r.ms} costo_usd=${r.costoUsd ?? 'desconocido'} cambio=${r.cambio ? 'si' : 'no'}`
}
