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
import { explicacionNombraOtraLetra, reemplazar, reescribirClave, type SolicitudReparacion } from './correccion'
import { AUTOCORRECCION, estructuraDe, numeracionRepetida, numeroUnicoEnDocumento, zonaEnPosicion, recursosReferidosAusentes, racional, auditarReactivos, bloquesDe, palabrasMezcladas, reactivoEnPosicion, zonasDeReactivos, comparacionDe, polaridadDe, cumpleComparacion, DENOMINADOR_CERO, evaluarReactivo, iguales, integridadDe, objetivoDe, objetivoDeIgualdad, operacionBinaria, operacionDe, reactivosDe, resultadosEscritos, unidadComun, valorDe, valorOperacion, type DefectoIntegridad, type OperacionBinaria, type Operando, type Reactivo } from './reactivos'
import { motivoErrorApi } from './verificador'
import { advertenciaDeResiduales, DEFECTOS_RESIDUALES, MAXIMO_RESIDUALES, mismoResidual, type Residual } from './advertencia'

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
// La reparación solo actúa con polaridad AFIRMATIVA (polaridadDe): en una
// pregunta negativa o ambigua no hay valor «correcto» que fabricar ni
// distractores que sustituir; el defecto, si es real, queda como residual.
const afirmativa = (r: Reactivo) => polaridadDe(r.enunciado) === 'afirmativa'
const comparacionAfirmativa = (r: Reactivo) => (afirmativa(r) ? comparacionDe(r.enunciado) : null)
function esperadoDe(r: Reactivo): Q | null {
  if (!afirmativa(r)) return null
  const directo = operacionDe(r.enunciado)
  if (directo) return directo
  const igualdad = objetivoDeIgualdad(r.enunciado)
  if (igualdad) return igualdad
  const opcionesConOperacion = [...r.opciones.values()].some((o) => /[\d)]\s*(?:[-+*:−–×·÷]|\sx\s)\s*[\d(]/.test(o.texto))
  return opcionesConOperacion ? objetivoDe(r.enunciado) : null
}

// Reactivos reparables: de opción múltiple, sin claves o con todas sus claves
// en forma de letra (la clave se reescribe sin ambigüedad), con algún defecto
// elegible. Sin claves explícitas (cuestionario) también se reparan.
export function reactivosParaReparar(texto: string, reparacion: SolicitudReparacion): ReactivoSolicitado[] {
  // Sin una asociación confiable reactivo–clave–explicación no se repara nada.
  if (!estructuraDe(texto).confiable) return []
  const porReactivo = new Map<number, DefectoReparable[]>()
  for (const h of reparacion.hallazgos) if (h.reactivo !== null && REPARABLES.has(h.tipo)) porReactivo.set(h.reactivo, [...(porReactivo.get(h.reactivo) ?? []), h.tipo as DefectoReparable])
  const reactivos = reactivosDe(texto)
  const salida: ReactivoSolicitado[] = []
  for (const [numero, defectos] of porReactivo) {
    const r = reactivos.find((x) => x.numero === numero)
    if (!r || r.opciones.size < 2 || r.claves.some((c) => !c.letra) || !afirmativa(r)) continue
    const e = evaluarReactivo(r)
    const unidad = unidadComun([...r.opciones.values()].map((o) => o.texto))
    const valores = [...r.opciones].map(([l, o]) => [l, valorDe(o.texto, unidad)] as const)
    const esperado = esperadoDe(r)
    const comparacion = comparacionAfirmativa(r)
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
  if (defectos.includes('sin_opcion_correcta') || defectos.includes('explicacion_contradictoria') || !afirmativa(r)) return null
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
// Alcance pedagógico por fase: denominador máximo esperable (si el reactivo
// no trabaja ya con uno mayor).
const DENOMINADOR_MAXIMO_FASE: Record<number, number> = { 2: 4, 3: 10, 4: 12, 5: 20 }
const denominadoresDe = (textos: string[]) => new Set(textos.flatMap((t) => [...t.matchAll(/\d+\s*\/\s*(\d+)/g)].map((m) => Number(m[1]))).filter((d) => d > 0))
// Orden de preferencia (estable): denominadores que el reactivo ya trabaja,
// dentro del alcance de la fase y de magnitud cercana a las demás opciones.
function ordenarPorAlcance<T>(candidatos: T[], denominador: (c: T) => number[], magnitud: (c: T) => number, trabajados: Set<number>, maximo: number, fase: number | null): T[] {
  const tope = Math.max(fase ? DENOMINADOR_MAXIMO_FASE[fase] ?? Infinity : Infinity, ...trabajados)
  // Si todas las opciones y el resultado son fracciones propias (≤ 1), un
  // distractor mayor que la unidad sale del sentido del problema.
  const propias = maximo > 0 && maximo <= 1
  const peso = (c: T) => { const ds = denominador(c).filter((d) => d !== 1); return (ds.every((d) => trabajados.has(d)) ? 0 : 2) + (propias && magnitud(c) > 1 ? 3 : 0) + (ds.some((d) => d > tope) ? 10 : 0) + (maximo && magnitud(c) > maximo * 2 ? 1 : 0) }
  return candidatos.map((c, i) => ({ c, i, p: peso(c) })).filter((x) => x.p < 10).sort((x, y) => x.p - y.p || x.i - y.i).map((x) => x.c)
}

// Texto sustituto de UNA opción: mismo formato (número o operación) y unidad,
// valor distinto de las demás opciones (ya actualizadas) y del resultado, que
// no cumpla la condición exacta del enunciado y dentro del alcance
// pedagógico (denominadores trabajados, fase, magnitud). La opción original
// puede ser inválida (denominador cero, vacía): el formato se toma de las
// demás. null si no hay candidato.
function sustituto(r: Reactivo, letra: string, textos: Map<string, string>, fase: number | null = null): string | null {
  const original = r.opciones.get(letra)?.texto ?? ''
  const otros = [...textos].filter(([l]) => l !== letra).map(([, t]) => t)
  const unidad = unidadComun(otros)
  const valorTexto = (t: string): Q | null => { const op = operacionBinaria(t); return op ? valorOperacion(op) : valorDe(t, unidad) }
  const valoresOtros = otros.map(valorTexto)
  const esperado = esperadoDe(r)
  const comparacion = comparacionAfirmativa(r)
  const distinto = (v: Q | null) => !!v && v[0] > 0 && !valoresOtros.some((w) => iguales(w, v)) && !(esperado && iguales(esperado, v))
  const trabajados = denominadoresDe([r.enunciado, ...otros])
  const maximo = Math.max(...valoresOtros.filter((v): v is Q => !!v).map((v) => v[0] / v[1]), esperado ? esperado[0] / esperado[1] : 0)
  const opOriginal = operacionBinaria(original) ?? (otros.map((t) => operacionBinaria(t)).find((o) => o) ?? null)
  if (opOriginal && (operacionBinaria(original) || otros.every((t) => operacionBinaria(t)))) {
    // Opción que es una operación: se cambia un solo operando.
    const crudos = [...variaciones(opOriginal.b).map((b) => ({ ...opOriginal, b })), ...variaciones(opOriginal.a).map((a) => ({ ...opOriginal, a }))]
      // Operandos absurdos: no positivos, enormes o fracciones que valen 1 («2/2»).
      .filter((c) => ![c.a, c.b].some((o) => o.n <= 0 || o.d <= 0 || o.n > 99 || o.d > 99 || (o.d !== 1 && o.n === o.d)))
    for (const c of ordenarPorAlcance(crudos, (x) => [x.a.d, x.b.d], (x) => { const v = valorOperacion(x); return v ? v[0] / v[1] : 0 }, trabajados, maximo, fase)) {
      if (comparacion && cumpleComparacion(c, comparacion)) continue
      const texto = `${escribir(c.a)} ${opOriginal.simbolo} ${escribir(c.b)}`
      if (distinto(valorOperacion(c)) && !otros.includes(texto)) return texto
    }
    return null
  }
  const modelo = numeroEscrito(original) ?? otros.map((t) => numeroEscrito(t)).find((x) => x) ?? null
  if (!modelo) return null
  const fracciones = otros.map((t) => numeroEscrito(t)?.valor).filter((v): v is Operando => !!v)
  const todasEnteras = fracciones.length > 0 && fracciones.every((v) => v.d === 1)
  const todasFraccion = fracciones.length > 0 && fracciones.every((v) => v.d !== 1)
  const opEnunciado = esperado ? operacionDelEnunciado(r.enunciado, esperado) : null
  const propio = numeroEscrito(original)?.valor
  const crudos = [...(opEnunciado ? erroresTipicos(opEnunciado) : []), ...(esperado ? variaciones({ n: esperado[0], d: esperado[1] }) : []), ...(propio ? variaciones(propio) : []), ...fracciones.flatMap(variaciones)]
    .filter((c) => !(c.n <= 0 || c.d <= 0 || c.n > 200 || c.d > 200 || (c.d !== 1 && c.n === c.d)))
    .filter((c) => !((todasFraccion && c.d === 1) || (todasEnteras && c.d !== 1)))
    .filter((c) => { const v = valorDeOperando(c); return !maximo || v[0] / v[1] <= maximo * 4 + 1 })
  for (const c of ordenarPorAlcance(crudos, (x) => [x.d], (x) => x.n / x.d, trabajados, maximo, fase)) {
    const texto = `${escribir(c)}${modelo.sufijo}`
    if (distinto(valorDeOperando(c)) && !otros.includes(texto)) return texto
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
export function repararReactivoProgramatico(texto: string, numero: number, defectos: DefectoReparable[], fase: number | null = null): { texto: string; semantica: 'verificada' | 'pendiente'; recortada: boolean } | { motivo: string } {
  const r = reactivosDe(texto).find((x) => x.numero === numero)
  if (!r) return { motivo: 'estructura' }
  const plan = planDe(r, defectos)
  if (!plan) return { motivo: 'sin_decision_inequivoca' }
  const textos = new Map([...r.opciones].map(([l, o]) => [l, o.texto]))
  const cambios: { inicio: number; fin: number; nuevo: string }[] = []
  for (const letra of plan.reemplazar) {
    const nuevo = sustituto(r, letra, textos, fase)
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

// ---------- Integridad estructural (antes del cálculo) ----------

// Cambios por renglón entre dos versiones (alineación por subsecuencia común):
// renglón modificado → {antes, despues}; renglón eliminado → {antes, despues: ''}.
// Sirve para revalidar citas aunque una reparación quite renglones.
export function cambiosPorRenglon(antes: string, despues: string): { antes: string; despues: string }[] {
  const a = antes.split('\n')
  const b = despues.split('\n')
  if (a.length === b.length) return a.flatMap((l, i) => (l !== b[i] ? [{ antes: l, despues: b[i] }] : []))
  const n = a.length
  const m = b.length
  const t: number[][] = Array.from({ length: n + 1 }, () => new Array(m + 1).fill(0))
  for (let i = n - 1; i >= 0; i--) for (let j = m - 1; j >= 0; j--) t[i][j] = a[i] === b[j] ? t[i + 1][j + 1] + 1 : Math.max(t[i + 1][j], t[i][j + 1])
  const cambios: { antes: string; despues: string }[] = []
  let i = 0
  let j = 0
  while (i < n && j < m) {
    if (a[i] === b[j]) { i++; j++ } else if (t[i + 1][j + 1] === t[i][j]) { cambios.push({ antes: a[i], despues: b[j] }); i++; j++ } else if (t[i + 1][j] >= t[i][j + 1]) { cambios.push({ antes: a[i], despues: '' }); i++ } else j++
  }
  for (; i < n; i++) cambios.push({ antes: a[i], despues: '' })
  return cambios.filter((c) => c.antes.trim())
}

export type ResultadoIntegridad = { numero: number; ambito: number; defecto: DefectoIntegridad; resultado: 'reparada' | 'residual'; motivo: string }

// Reactivo «virtual» con un bloque de opciones dado (para evaluarlo sin
// tocar el texto).
const conOpciones = (r: Reactivo, opciones: { letra: string; texto: string; inicio: number; fin: number }[]): Reactivo => ({ ...r, opciones: new Map(opciones.map((o) => [o.letra, { texto: o.texto, inicio: o.inicio, fin: o.fin }])), apariciones: opciones })
const valorFinalAutocorregido = (texto: string): string | null => {
  const m = texto.match(AUTOCORRECCION)
  if (!m) return null
  const final = m[2].trim().replace(/[.;,]$/, '')
  return !AUTOCORRECCION.test(final) && (numeroEscrito(final) || operacionBinaria(final)) ? final : null
}
const quitarRenglones = (texto: string, renglones: { inicio: number; fin: number }[]) => {
  let t = texto
  for (const x of [...renglones].sort((p, q) => q.inicio - p.inicio)) t = t.slice(0, x.inicio) + t.slice(Math.min(t.length, x.fin + 1))
  return t
}
// Coherencia de una reparación que sustituye opciones: ninguna referencia
// explícita a la letra sustituida con su texto ANTERIOR puede quedar en la
// zona del reactivo (su bloque y su explicación agrupada en la clave final),
// excluidos los propios renglones de opción. Solo ese reactivo.
const escapar = (t: string) => t.trim().replace(/[.*+?^${}()|[\]\\]/g, '\\$&').replace(/\s*\\?\/\s*/g, '\\s*\\/\\s*').replace(/\s+/g, '\\s+')
export function referenciaObsoleta(antes: string, despues: string, numero: number): boolean {
  return dependenciaDeSustitucion(antes, despues, numero) === 'obsoleta'
}
// Dependencia de la explicación respecto de las opciones SUSTITUIDAS:
// - 'obsoleta' (comprobada): la explicación cita el contenido anterior de una
//   opción sustituida como opción —con su letra, o en una oración que habla
//   de las opciones («las otras opciones (3/4, 4/6, 2/3)…», «1/2 equivaldría
//   a 8/16, 3/6 a 1/2» junto a «la única opción»)— o, sin clave escrita, cita
//   su valor. La reparación crearía una incoherencia: se rechaza.
// - 'dependiente' (revisión semántica): el contenido anterior aparece en la
//   explicación sin hablar de las opciones; puede ser un resultado
//   intermedio, un ejemplo o una conversión válidos. La reparación se acepta,
//   pero el reactivo NO queda como completamente validado.
// - null: la explicación no depende de lo sustituido.
// Un valor que sigue en el enunciado o en otra opción vigente no cuenta.
const HABLA_DE_OPCIONES = /\bopci[oó]n(?:es)?\b|\blas\s+(?:dem[aá]s|otras|restantes)\b|\bincorrect[ao]s?\b|\bdistractor(?:es)?\b|\bentre\s+las\s+presentadas\b/iu
const oracionesDe = (linea: string) => linea.split(/(?<=[.!?])\s+(?=[¿¡A-ZÁÉÍÓÚÑ])/u)
export function dependenciaDeSustitucion(antes: string, despues: string, numero: number): 'obsoleta' | 'dependiente' | null {
  const a = reactivosDe(antes).find((x) => x.numero === numero)
  const d = reactivosDe(despues).find((x) => x.numero === numero)
  if (!a || !d) return null
  const sustituidas = [...a.opciones].filter(([l, o]) => d.opciones.has(l) && d.opciones.get(l)!.texto.trim() !== o.texto.trim() && o.texto.trim())
  if (!sustituidas.length) return null
  const renglonesOpcion = new Set((d.apariciones ?? [...d.opciones.values()]).map((o) => o.inicio))
  const sinClave = !a.claves.some((c) => c.letra)
  const vigentes = new Set([...d.opciones.values()].map((o) => o.texto.trim().toLowerCase()))
  const zonas = zonasDeReactivos(despues).filter((z) => z.numero === numero)
  let dependiente = false
  for (const z of zonas) {
    let pos = z.inicio
    for (const linea of despues.slice(z.inicio, z.fin).split('\n')) {
      const esOpcion = renglonesOpcion.has(pos)
      pos += linea.length + 1
      if (esOpcion) continue
      // El enunciado no es explicación.
      if (pos - linea.length - 1 === d.inicio) continue
      for (const [letra, o] of sustituidas) {
        const viejo = escapar(o.texto)
        // Sin clave escrita, la explicación es la única evidencia de la
        // respuesta: si cita el valor de la opción sustituida («… obteniendo
        // 8/12»), aunque no nombre su letra, sustituirla podría quitar la
        // respuesta correcta. (Con clave, la opción de la clave nunca se toca
        // y un valor intermedio del procedimiento no la respalda.)
        if (sinClave && racional(o.texto.trim()) && new RegExp(`(?<![\\d/.,])${viejo}(?![\\d/]|[.,]\\d)`, 'u').test(linea)) return 'obsoleta'
        if (new RegExp(`(?<![\\p{L}\\d])\\(?${letra}\\)\\s*[:=—–-]?\\s*${viejo}(?![\\d/])|\\bopci[oó]n\\s+\\(?${letra}\\)?[\\s:,—–-]{0,4}${viejo}(?![\\d/])`, 'iu').test(linea)) return 'obsoleta'
        // Contenido anterior sin letra: comprobado solo si la oración habla
        // de las opciones; si no, dependencia para revisión semántica.
        const cita = new RegExp(`(?<![\\p{L}\\d/.,])${viejo}(?![\\p{L}\\d/]|[.,]\\d)`, 'iu')
        if (!cita.test(linea) || cita.test(d.enunciado) || vigentes.has(o.texto.trim().toLowerCase())) continue
        if (oracionesDe(linea).some((x) => cita.test(x) && HABLA_DE_OPCIONES.test(x))) return 'obsoleta'
        dependiente = true
      }
    }
  }
  return dependiente ? 'dependiente' : null
}

// Una reparación estructural se acepta si resuelve su defecto, no crea
// anomalías nuevas en ningún reactivo, no cambia enunciados ni claves, y el
// resto del material conserva sus problemas.
function aceptarEstructural(antes: string, despues: string, numero: number, defecto: DefectoIntegridad): string | null {
  const ra = reactivosDe(antes)
  const rd = reactivosDe(despues)
  const a = ra.find((x) => x.numero === numero)
  const d = rd.find((x) => x.numero === numero)
  if (!a || !d || ra.length !== rd.length) return 'estructura'
  if (a.enunciado !== d.enunciado || a.claves.map((c) => `${c.letra}`).join() !== d.claves.map((c) => `${c.letra}`).join()) return 'enunciado_o_clave'
  if (integridadDe(d).includes(defecto)) return 'persiste'
  const firma = (rs: Reactivo[], t: string) => new Set([...rs.flatMap((r) => integridadDe(r).map((x) => `r${r.numero}.${x}`)), ...auditarReactivos(t).problemas.filter((p) => p.numero !== numero).map((p) => `r${p.numero}.${p.problema}`)])
  const previos = firma(ra, antes)
  const nuevos = [...firma(rd, despues)].filter((x) => !previos.has(x) && !x.startsWith(`r${numero}.`))
  if (nuevos.length) return 'problema_nuevo'
  if (integridadDe(d).some((x) => !integridadDe(a).includes(x))) return 'problema_nuevo'
  if (referenciaObsoleta(antes, despues, numero)) return 'explicacion_desactualizada'
  return null
}

// Reparación estructural inequívoca de UN defecto de UN reactivo (código).
function repararDefecto(texto: string, r: Reactivo, defecto: DefectoIntegridad, fase: number | null): { texto: string } | { motivo: string } {
  if (defecto === 'bloque_duplicado') {
    // Solo con evidencia matemática: el ÚNICO bloque completo y válido cuyo
    // cálculo da exactamente una opción correcta (y coincide con la clave,
    // si la hay). La clave sola no prueba nada.
    const bloques = bloquesDe(r)
    const validos = bloques.filter((b) => new Set(b.map((x) => x.letra)).size === b.length && b.length >= 2).filter((b) => {
      const opciones = b.map((x) => ({ ...x, texto: valorFinalAutocorregido(x.texto) ?? x.texto }))
      if (opciones.some((x) => DENOMINADOR_CERO.test(x.texto) || !x.texto.trim() || AUTOCORRECCION.test(x.texto))) return false
      const e = evaluarReactivo(conOpciones(r, opciones))
      return e.verificable && e.polaridad === 'afirmativa' && e.correctas.length === 1 && (!e.letraClave || e.letraClave === e.correctas[0])
    })
    if (validos.length !== 1) return { motivo: validos.length ? 'varios_bloques_validos' : 'sin_bloque_comprobable' }
    return { texto: quitarRenglones(texto, bloques.filter((b) => b !== validos[0]).flat()) }
  }
  if (defecto === 'opcion_autocorregida') {
    const cambios: { inicio: number; fin: number; nuevo: string }[] = []
    for (const a of r.apariciones ?? []) {
      if (!AUTOCORRECCION.test(a.texto)) continue
      const final = valorFinalAutocorregido(a.texto)
      const prefijo = texto.slice(a.inicio, a.fin).match(OPCION_PREFIJO)?.[1]
      if (!final || !prefijo) return { motivo: 'valor_final_ambiguo' }
      cambios.push({ inicio: a.inicio, fin: a.fin, nuevo: `${prefijo}${final}` })
    }
    return { texto: cambios.sort((p, q) => q.inicio - p.inicio).reduce((t, c) => reemplazar(t, c.inicio, c.fin, c.nuevo), texto) }
  }
  if (defecto === 'letras_repetidas') {
    // Letras en orden (a, b, c…) solo si ninguna clave ni explicación se
    // refiere a una letra que cambia de opción.
    const apariciones = r.apariciones ?? []
    const nuevas = apariciones.map((a, i) => ({ ...a, nueva: 'abcde'[i] }))
    if (nuevas.some((x) => !x.nueva)) return { motivo: 'demasiadas_opciones' }
    const cambian = nuevas.filter((x) => x.letra !== x.nueva || apariciones.filter((y) => y.letra === x.letra).length > 1).map((x) => x.letra)
    if (r.claves.some((c) => c.letra && cambian.includes(c.letra))) return { motivo: 'clave_comprometida' }
    const fijos = new Set([r.inicio, ...apariciones.map((a) => a.inicio), ...r.claves.map((c) => c.inicio)])
    let pos = r.inicio
    for (const linea of texto.slice(r.inicio, r.fin).split('\n')) { if (!fijos.has(pos) && nombraLetra(linea, cambian)) return { motivo: 'explicacion_comprometida' }; pos += linea.length + 1 }
    const cambios = nuevas.filter((x) => x.letra !== x.nueva).map((x) => { const linea = texto.slice(x.inicio, x.fin); return { inicio: x.inicio, fin: x.fin, nuevo: linea.replace(/^(\s*\(?)([a-eA-E])(\)|\.)/, (_, p1, l, p3) => `${p1}${l === l.toUpperCase() ? x.nueva.toUpperCase() : x.nueva}${p3}`) } })
    return { texto: cambios.sort((p, q) => q.inicio - p.inicio).reduce((t, c) => reemplazar(t, c.inicio, c.fin, c.nuevo), texto) }
  }
  if (defecto === 'denominador_cero' || defecto === 'opcion_vacia') {
    // Una opción sin valor nunca es la correcta: se sustituye por un
    // distractor válido SOLO si el resultado es calculable (prueba de que no
    // se quita ni se agrega otra respuesta correcta) y la clave no la señala.
    const invalidas = [...r.opciones].filter(([, o]) => (defecto === 'denominador_cero' ? DENOMINADOR_CERO.test(o.texto) : !o.texto.trim() || /^[\s_.\-–—]*$/.test(o.texto)))
    if (r.claves.some((c) => c.letra && invalidas.some(([l]) => l === c.letra))) return { motivo: 'clave_en_opcion_invalida' }
    const sinInvalidas = conOpciones(r, [...r.opciones].filter(([l]) => !invalidas.some(([x]) => x === l)).map(([letra, o]) => ({ letra, ...o })))
    if (!esperadoDe(sinInvalidas) && !comparacionAfirmativa(r)) return { motivo: 'resultado_no_calculable' }
    const textos = new Map([...r.opciones].map(([l, o]) => [l, o.texto]))
    const cambios: { inicio: number; fin: number; nuevo: string }[] = []
    for (const [letra, o] of invalidas) {
      textos.delete(letra)
      const nuevo = sustituto(r, letra, textos, fase)
      const prefijo = texto.slice(o.inicio, o.fin).match(OPCION_PREFIJO)?.[1]
      if (!nuevo || !prefijo) return { motivo: 'sin_distractor' }
      textos.set(letra, nuevo)
      cambios.push({ inicio: o.inicio, fin: o.fin, nuevo: `${prefijo}${nuevo}` })
    }
    return { texto: cambios.sort((p, q) => q.inicio - p.inicio).reduce((t, c) => reemplazar(t, c.inicio, c.fin, c.nuevo), texto) }
  }
  // Clave sin opción, numeración duplicada o cantidad de opciones distinta de
  // la pedida: no hay una reparación inequívoca por código.
  return { motivo: 'sin_reparacion_inequivoca' }
}

// Orden: bloques duplicados (quitar el bloque inválido elimina también sus
// autocorrecciones), autocorrecciones, letras repetidas, opciones sin valor.
const ORDEN_INTEGRIDAD: DefectoIntegridad[] = ['bloque_duplicado', 'opcion_autocorregida', 'letras_repetidas', 'denominador_cero', 'opcion_vacia', 'clave_sin_opcion', 'numeracion_duplicada', 'cantidad_opciones']

// Integridad estructural del material: cada defecto se repara por código si
// es inequívoco (y se valida) o queda como residual explícito. Una pasada.
export function repararIntegridad(texto: string, o: { opcionesEsperadas?: number | null; fase?: number | null; protegidos?: number[] } = {}): { texto: string; resultados: ResultadoIntegridad[] } {
  let actual = texto
  const resultados: ResultadoIntegridad[] = []
  // Contenido protegido del docente: su estructura no se repara (queda como
  // aviso). Cada reactivo por su identidad interna (ámbito.número): con la
  // numeración reiniciada entre secciones, ninguno queda sin revisar.
  const ids = reactivosDe(actual).filter((r) => !(o.protegidos ?? []).includes(r.numero)).map((r) => r.id!)
  // Estructura no confiable (también con números repetidos entre ámbitos): los
  // defectos se registran, nada se modifica.
  const confiable = estructuraDe(actual).confiable
  for (const id of ids) {
    for (const defecto of ORDEN_INTEGRIDAD) {
      const r = reactivosDe(actual).find((x) => x.id === id)
      const numero = r?.numero ?? 0
      if (!r || !integridadDe(r, { opcionesEsperadas: o.opcionesEsperadas, repetidos: numeracionRepetida(reactivosDe(actual)) }).includes(defecto)) continue
      const intento = !confiable ? { motivo: 'estructura_no_confiable' } : defecto === 'numeracion_duplicada' || defecto === 'cantidad_opciones' || defecto === 'opciones_duplicadas' ? { motivo: 'sin_reparacion_inequivoca' } : repararDefecto(actual, r, defecto, o.fase ?? null)
      const motivo = 'texto' in intento ? aceptarEstructural(actual, intento.texto, numero, defecto) : intento.motivo
      if ('texto' in intento && !motivo) { actual = intento.texto; resultados.push({ numero, ambito: r.ambito ?? 1, defecto, resultado: 'reparada', motivo: 'validada' }) } else resultados.push({ numero, ambito: r.ambito ?? 1, defecto, resultado: 'residual', motivo: motivo! })
    }
  }
  // Renglones vacíos consecutivos que dejó una eliminación: uno solo.
  if (resultados.some((x) => x.defecto === 'bloque_duplicado' && x.resultado === 'reparada') && !/\n{3,}/.test(texto)) actual = actual.replace(/\n{3,}/g, '\n\n')
  return { texto: actual, resultados }
}

// Niveles de validación del texto definitivo (nunca se declara una
// validación semántica que no ocurrió).
// semantica: 'diferida' si V4 revisará después de la entrega (su resultado
// va en su propia línea [SEMANTICA]); la entrega nunca declara semántica
// revisada, respaldada ni validada.
export function nivelesDeValidacion(texto: string, semanticaPendiente: number, semantica: 'diferida' | 'revisada' | null = null): string {
  const reactivos = reactivosDe(texto)
  const estados = reactivos.map(evaluarReactivo)
  const estructura = reactivos.filter((r) => !integridadDe(r).length).length
  const calculo = estados.filter((e) => e.verificable && !e.problemas.length).length
  return `estructura_ok=${estructura}/${reactivos.length} calculo_ok=${calculo} semantica_pendiente=${semanticaPendiente} semantica_respaldada=0 semantica_validada=0 verificacion_semantica=${semantica ?? 'no_aplica'}`
}

export function lineaIntegridad(resultados: ResultadoIntegridad[], ruta: string, niveles: string, ms: number): string {
  const detalle = resultados.map((x) => `r${x.numero}.${x.defecto}.${x.resultado}.${x.motivo}`).join(';') || '-'
  return `[INTEGRIDAD] ruta=${ruta} reparadas=${resultados.filter((x) => x.resultado === 'reparada').length} residuales=${resultados.filter((x) => x.resultado === 'residual').length} detalle=${detalle} ${niveles} ms=${ms}`
}

// Defectos objetivos que el material DEFINITIVO conserva (después de todas
// las reparaciones): la única fuente de verdad de la advertencia del docente.
// Incluye requisitos del pedido que el cliente no conoce (cantidad de opciones).
// V4 (con su interruptor; requiere la migración 20261227000000): palabras con
// alfabetos mezclados (detección determinista, sin transliterar) y las
// afirmaciones dudosas que la revisión semántica ubicó (nunca «errores»).
export function residualesDe(texto: string, o: { opcionesEsperadas?: number | null; textoMezclado?: boolean; semantica?: Residual[] } = {}): Residual[] {
  const a = auditarReactivos(texto, o)
  const validos = new Set<string>(DEFECTOS_RESIDUALES)
  const zonas = o.textoMezclado ? zonasDeReactivos(texto) : []
  // Con el número visible repetido entre secciones, el residual lleva su
  // ámbito (si no, el contrato de siempre: solo el número).
  const reactivos = reactivosDe(texto)
  const deReactivo = (numero: number, ambito: number): Pick<Residual, 'reactivo' | 'ambito'> => numeroUnicoEnDocumento(reactivos, numero) ? { reactivo: numero } : { reactivo: numero, ambito }
  const lista: Residual[] = [
    // Opciones literalmente duplicadas: diagnóstico interno propio, residual
    // existente «opciones_equivalentes» (sin cambio de esquema).
    ...a.problemas.map((p) => (p.problema === 'opciones_duplicadas' ? { ...p, problema: 'opciones_equivalentes' as const } : p)).filter((p) => validos.has(p.problema) && p.numero >= 1 && p.numero <= 99).map((p) => ({ ...deReactivo(p.numero, p.ambito), defecto: p.problema as Residual['defecto'] })),
    ...a.material.filter((m) => validos.has(m)).map((m) => ({ reactivo: null, defecto: m as Residual['defecto'] })),
    ...(o.textoMezclado ? palabrasMezcladas(texto).map((p) => { const z = zonaEnPosicion(zonas, p.posicion); return { ...(z && z.numero >= 1 && z.numero <= 99 ? deReactivo(z.numero, z.ambito) : { reactivo: null }), defecto: 'texto_mezclado' as const } }) : []),
    // Defectos que solo confirma una revisión semántica (nunca un marcador léxico).
    ...(o.semantica ?? []).filter((r) => r.defecto === 'afirmacion_dudosa' || r.defecto === 'distractor_condicionado'),
    // Recursos visuales referidos que el material no incluye (estructural).
    ...recursosReferidosAusentes(texto).filter((x) => x.reactivo >= 1 && x.reactivo <= 99).map((x) => ({ ...deReactivo(x.reactivo, x.ambito), defecto: 'recurso_ausente' as const })),
  ]
  return lista.filter((r, i) => lista.findIndex((x) => mismoResidual(x, r)) === i).slice(0, MAXIMO_RESIDUALES)
}
// Advertencia del texto (servidor y pruebas): misma fuente que la del cliente.
export const advertenciaMaterial = (texto: string, o: { opcionesEsperadas?: number | null } = {}) => advertenciaDeResiduales(residualesDe(texto, o))

// Requisito explícito de opciones en el pedido del docente («con cuatro opciones»).
export function opcionesSolicitadas(mensaje: string): number | null {
  const m = mensaje.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().match(/\b(dos|tres|cuatro|cinco|[2-5])\s+opciones\b/)
  return m ? ({ dos: 2, tres: 3, cuatro: 4, cinco: 5 } as Record<string, number>)[m[1]] ?? Number(m[1]) : null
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
        const linea = reescribirClave(texto.slice(c.inicio, c.fin), clave, textoClave)
        if (linea === null) return null
        cambios.push({ inicio: c.inicio, fin: c.fin, nuevo: linea })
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
  if (!afirmativa(a)) return 'polaridad_no_afirmativa'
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
  // Programática o IA: una explicación que sigue citando la opción sustituida
  // con su valor anterior deja el reactivo incoherente.
  if (referenciaObsoleta(antes, despues, numero)) return 'explicacion_desactualizada'
  // Ningún problema nuevo en el resto del material.
  const firma = (t: string) => new Set([...auditarReactivos(t).problemas.filter((p) => p.numero !== numero).map((p) => `r${p.numero}.${p.problema}`), ...auditarReactivos(t).material])
  const previos = firma(antes)
  if ([...firma(despues)].some((x) => !previos.has(x))) return 'problema_nuevo'
  return null
}

type ClienteMensajes = { messages: { create: (p: never, o?: never) => Promise<unknown> } }

export async function repararMaterial(cliente: ClienteMensajes, texto: string, reparacion: SolicitudReparacion, opciones: { destino?: ContextoEducativo | null; senal?: AbortSignal; sinIA?: boolean } = {}): Promise<ResultadoReparacion> {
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
    const p = repararReactivoProgramatico(actual, s.numero, s.defectos, opciones.destino?.fase ?? null)
    const motivo = 'texto' in p ? aceptarReparacion(actual, p.texto, s.numero, { procedimientoRecortado: p.recortada }) : p.motivo
    if ('texto' in p && !motivo) {
      // Una explicación que depende de lo sustituido sin poder comprobarlo
      // deja el reactivo con revisión semántica pendiente (nunca «validado»).
      const pendiente = p.semantica === 'pendiente' || dependenciaDeSustitucion(actual, p.texto, s.numero) === 'dependiente'
      actual = p.texto
      reactivos.push({ numero: s.numero, resultado: 'aplicada', motivo: 'validada', via: 'programatica', ...(pendiente ? { semantica: 'pendiente' as const } : {}) })
    } else if (motivo === 'explicacion_desactualizada') {
      // Sin reescribir explicaciones con otra llamada: se conserva el original
      // y el defecto queda como residual.
      reactivos.push({ numero: s.numero, resultado: 'rechazada', motivo, via: 'programatica' })
    } else paraIA.push(s.numero)
  }
  const programaticas = reactivos.length
  // 2. IA: solo los bloques pendientes, una llamada. Un reactivo sin clave ni
  // valor calculable no tiene ancla verificable: no se envía.
  const pendientes = reactivosParaReparar(actual, { ...reparacion, hallazgos: reparacion.hallazgos.filter((h) => h.reactivo !== null && paraIA.includes(h.reactivo)) })
    .filter((s) => { const r = reactivosDe(actual).find((x) => x.numero === s.numero)!; return r.claves.length || esperadoDe(r) || comparacionAfirmativa(r) })
  for (const n of paraIA) if (!pendientes.some((s) => s.numero === n)) reactivos.push({ numero: n, resultado: 'no_reparable', motivo: 'sin_ancla_verificable' })
  const cierre = (extra: Partial<ResultadoReparacion> = {}): ResultadoReparacion => {
    const cambios = cambiosPorRenglon(texto, actual)
    const aplicadas = reactivos.filter((x) => x.resultado === 'aplicada').length
    const orden = reactivos.sort((x, y) => x.numero - y.numero)
    return { ...base, texto: actual, cambio: actual !== texto, cambios, reactivos: orden, programaticas, enviadosIA: pendientes.length, residuales: objetivos(actual), estado: aplicadas === solicitados.length ? 'reparado' : aplicadas ? 'parcial' : 'sin_cambios', ms: Date.now() - t0, ...extra }
  }
  if (!pendientes.length) return cierre()
  // Con la revisión semántica localizada activa, ESTA llamada no se hace: los
  // pendientes siguen como defectos y los atiende la revisión (una sola llamada
  // adicional por turno, nunca dos).
  if (opciones.sinIA) { for (const p of pendientes) reactivos.push({ numero: p.numero, resultado: 'pendiente_ia', motivo: 'revision_semantica', via: 'ia' }); return cierre({ enviadosIA: 0 }) }
  const contenido = solicitudReparacion(pendientes, opciones.destino ?? null)
  const sinRespuesta = (motivo: string) => { for (const s of pendientes) reactivos.push({ numero: s.numero, resultado: 'sin_respuesta', motivo, via: 'ia' }) }
  const r = await llamarModeloReparacion(cliente, { system: instruccionesReparacion(), contenido, esquema: ESQUEMA, esfuerzo: LIMITES_REPARACION.esfuerzo, tokensSalida: LIMITES_REPARACION.tokensSalida, tiempoMs: LIMITES_REPARACION.tiempoMs, senal: opciones.senal })
  // Sin uso reportado: la facturación de una llamada interrumpida es desconocida.
  if ('excepcion' in r) { sinRespuesta(r.excepcion); return cierre({ estado: programaticas ? 'parcial' : 'error', motivoError: r.excepcion, llamadas: 1, caracteresSolicitud: contenido.length, costoUsd: null }) }
  const comun = { llamadas: 1, uso: r.uso, caracteresSolicitud: contenido.length, costoUsd: r.costoUsd }
  const fallo = (motivo: string) => { sinRespuesta(motivo); return cierre({ ...comun, estado: programaticas ? 'parcial' : 'error', motivoError: motivo }) }
  if ('fallo' in r) return fallo(r.fallo)
  const datos = r.datos as { reparaciones?: unknown; no_reparables?: unknown }
  if (!Array.isArray(datos.reparaciones) || !Array.isArray(datos.no_reparables)) return fallo('json_invalido')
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

// La ÚNICA llamada de reparación con IA (programática fallida y revisión
// semántica localizada): un modelo, salida JSON con esquema, sin reintentos,
// con tiempo límite propio y la señal de cancelación del turno.
type RespuestaModelo = { content?: { type: string; text?: string }[]; stop_reason?: string; usage?: { input_tokens?: number; output_tokens?: number; cache_creation_input_tokens?: number | null; cache_read_input_tokens?: number | null } }
export type LlamadaReparacion =
  | { datos: Record<string, unknown>; uso: UsoReparacion; costoUsd: number | null }
  | { fallo: string; uso: UsoReparacion; costoUsd: number | null }
  | { excepcion: string; cancelada: boolean }
// modelo: solo para evaluación controlada; el flujo operativo usa MODELO_REPARACION.
// Tokens de caché solo si la llamada los tuvo (instrucciones estáticas reutilizables).
export type UsoReparacion = { entrada: number; salida: number; cacheEscritura?: number; cacheLectura?: number }
// cacheSistema: las instrucciones (estáticas) se marcan para reutilizarse en caché.
export async function llamarModeloReparacion(cliente: ClienteMensajes, p: { system: string; contenido: string; esquema: unknown; esfuerzo: 'low' | 'medium'; tokensSalida: number; tiempoMs: number; senal?: AbortSignal; modelo?: string; cacheSistema?: boolean }): Promise<LlamadaReparacion> {
  let respuesta: RespuestaModelo
  try {
    respuesta = await cliente.messages.create({
      model: p.modelo ?? MODELO_REPARACION,
      max_tokens: p.tokensSalida,
      system: p.cacheSistema ? [{ type: 'text', text: p.system, cache_control: { type: 'ephemeral' } }] : p.system,
      output_config: { effort: p.esfuerzo, format: { type: 'json_schema', schema: p.esquema } },
      messages: [{ role: 'user', content: p.contenido }],
    } as never, { timeout: p.tiempoMs, maxRetries: 0, ...(p.senal ? { signal: p.senal } : {}) } as never) as RespuestaModelo
  } catch (e) {
    return { excepcion: motivoErrorApi(e), cancelada: !!p.senal?.aborted }
  }
  const escritura = respuesta.usage?.cache_creation_input_tokens ?? 0, lectura = respuesta.usage?.cache_read_input_tokens ?? 0
  const uso: UsoReparacion = { entrada: respuesta.usage?.input_tokens ?? 0, salida: respuesta.usage?.output_tokens ?? 0, ...(escritura || lectura ? { cacheEscritura: escritura, cacheLectura: lectura } : {}) }
  const costoUsd = respuesta.usage ? costoEstimadoUsd(p.modelo ?? MODELO_REPARACION, { entrada: uso.entrada, salida: uso.salida, cacheEscritura: escritura, cacheEscritura1h: 0, cacheLectura: lectura, busquedas: 0 }) : null
  if (respuesta.stop_reason === 'max_tokens') return { fallo: 'truncado', uso, costoUsd }
  if (respuesta.stop_reason === 'refusal') return { fallo: 'negativa', uso, costoUsd }
  let datos: unknown
  try { datos = JSON.parse(respuesta.content?.find((b) => b.type === 'text')?.text ?? '') } catch { datos = undefined }
  if (!datos || typeof datos !== 'object' || Array.isArray(datos)) return { fallo: 'json_invalido', uso, costoUsd }
  return { datos: datos as Record<string, unknown>, uso, costoUsd }
}

// Telemetría sin contenido.
export function lineaReparacion(r: ResultadoReparacion, ruta: string): string {
  const detalle = r.reactivos.map((x) => `r${x.numero}.${x.via ?? '-'}.${x.resultado}.${x.motivo}${x.semantica ? '.semantica_pendiente' : ''}`).join(';') || '-'
  return `[REPARACION] ruta=${ruta} estado=${r.estado}${r.motivoError ? ` motivo=${r.motivoError}` : ''} programaticas=${r.programaticas} enviados_ia=${r.enviadosIA} aplicadas=${r.reactivos.filter((x) => x.resultado === 'aplicada').length} rechazadas=${r.reactivos.filter((x) => x.resultado === 'rechazada').length} semantica_pendiente=${r.reactivos.filter((x) => x.semantica).length} residuales=${r.residuales} llamadas=${r.llamadas} detalle=${detalle} caracteres=${r.caracteresSolicitud} entrada=${r.uso.entrada} salida=${r.uso.salida} ms=${r.ms} costo_usd=${r.costoUsd ?? 'desconocido'} cambio=${r.cambio ? 'si' : 'no'}`
}
