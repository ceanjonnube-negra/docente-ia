// lib/verificacion/reparacion.ts
//
// V3-B: reparación LOCALIZADA de los defectos objetivos que V3-A no puede
// corregir sin reescribir contenido. Interruptor independiente, apagado por
// defecto (CORRECCION_REPARACION=1). Se ejecuta después de V3-A y antes de
// consolidar el texto definitivo, dentro de la misma retención (latidos).
//
// Defectos elegibles (opción múltiple, con evidencia determinista):
//   - varias opciones correctas;
//   - distractores matemáticamente equivalentes;
//   - ninguna opción correcta (objetivo verificable);
//   - clave y explicación contradictorias.
// UNA sola llamada (Haiku) por material, con TODOS los reactivos afectados:
// solo sus bloques, su diagnóstico estructurado y el contexto canónico; nunca
// el documento completo. La salida es estructurada (opciones por letra, clave
// y, si aplica, procedimiento) y el bloque se RECONSTRUYE en el servidor: el
// enunciado, la numeración, las letras y el resto del documento no se pueden
// modificar, y lo devuelto para reactivos no solicitados se ignora.
// Cada reactivo reparado se vuelve a validar (él y el material completo): si
// no queda con una sola respuesta correcta, distractores no equivalentes,
// clave y procedimiento coherentes y sin problemas nuevos, se conserva SOLO
// ese bloque como estaba. Sin reintentos, sin Sonnet, sin bucles. Si la
// llamada falla, expira o responde algo inválido, queda el texto de V3-A.

import type { ContextoEducativo } from '@/lib/acervo/evidencia'
import { costoEstimadoUsd } from '@/lib/asistente/telemetriaUso'
import { explicacionNombraOtraLetra, PREFIJO_CLAVE, reemplazar, type SolicitudReparacion } from './correccion'
import { auditarReactivos, evaluarReactivo, iguales, objetivoDe, operacionDe, reactivosDe, resultadosEscritos, unidadComun, valorDe, type Reactivo } from './reactivos'

export const reparacionActiva = (env = process.env) => env.CORRECCION_REPARACION === '1'
export const MODELO_REPARACION = 'claude-haiku-5-5'
// Salida con margen para el razonamiento de Haiku (el verificador usó ~1,200
// tokens de razonamiento por material en la ronda del 22-dic-2026).
export const LIMITES_REPARACION = { tiempoMs: 12_000, tokensSalida: 3_000, reactivos: 12, caracteresOpcion: 160, caracteresProcedimiento: 300 }

export type DefectoReparable = 'multiples_correctas' | 'opciones_equivalentes' | 'sin_opcion_correcta' | 'explicacion_contradictoria'
const REPARABLES = new Set<string>(['multiples_correctas', 'opciones_equivalentes', 'sin_opcion_correcta', 'explicacion_contradictoria'])
const OBJETIVOS = new Set(['multiples_correctas', 'opciones_equivalentes', 'sin_opcion_correcta', 'clave_incorrecta', 'operacion_incorrecta', 'procedimiento_incorrecto', 'respuesta_incorrecta', 'respuesta_inconsistente_con_operacion'])

type Q = [number, number]
const fraccion = (v: Q) => (v[1] === 1 ? String(v[0]) : `${v[0]}/${v[1]}`)

export type ReactivoSolicitado = { numero: number; defectos: DefectoReparable[]; bloque: string; claveFinal: string | null; diagnostico: string[] }
export type ResultadoReactivo = { numero: number; resultado: 'aplicada' | 'rechazada' | 'no_reparable' | 'sin_respuesta'; motivo: string }
export type ResultadoReparacion = {
  texto: string
  cambio: boolean
  cambios: { antes: string; despues: string }[]
  estado: 'sin_defectos' | 'reparado' | 'parcial' | 'sin_cambios' | 'error'
  motivoError?: string
  reactivos: ResultadoReactivo[]
  llamadas: number
  uso: { entrada: number; salida: number }
  caracteresSolicitud: number
  costoUsd: number
  ms: number
}

// Valor correcto calculado de un reactivo (directo o inverso), si existe.
function esperadoDe(r: Reactivo): Q | null {
  const directo = operacionDe(r.enunciado)
  if (directo) return directo
  const opcionesConOperacion = [...r.opciones.values()].some((o) => /[\d)]\s*(?:[-+*:−–×·÷]|\sx\s)\s*[\d(]/.test(o.texto))
  return opcionesConOperacion ? objetivoDe(r.enunciado) : null
}

// Reactivos reparables: de opción múltiple, con todas sus claves en forma de
// letra (la clave se reescribe sin ambigüedad) y algún defecto elegible.
export function reactivosParaReparar(texto: string, reparacion: SolicitudReparacion): ReactivoSolicitado[] {
  const porReactivo = new Map<number, DefectoReparable[]>()
  for (const h of reparacion.hallazgos) if (h.reactivo !== null && REPARABLES.has(h.tipo)) porReactivo.set(h.reactivo, [...(porReactivo.get(h.reactivo) ?? []), h.tipo as DefectoReparable])
  const reactivos = reactivosDe(texto)
  const salida: ReactivoSolicitado[] = []
  for (const [numero, defectos] of porReactivo) {
    const r = reactivos.find((x) => x.numero === numero)
    if (!r || r.opciones.size < 2 || !r.claves.length || r.claves.some((c) => !c.letra)) continue
    const e = evaluarReactivo(r)
    const unidad = unidadComun([...r.opciones.values()].map((o) => o.texto))
    const valores = [...r.opciones].map(([l, o]) => [l, valorDe(o.texto, unidad)] as const)
    const esperado = esperadoDe(r)
    const diagnostico: string[] = []
    if (esperado) diagnostico.push(`Valor correcto calculado: ${fraccion(esperado)}.`)
    if (defectos.includes('multiples_correctas')) diagnostico.push(`Varias opciones tienen el valor correcto: ${e.correctas.join(', ')}. Debe quedar solo una correcta (de preferencia la que señala la clave: ${e.letraClave ?? '-'}).`)
    if (defectos.includes('sin_opcion_correcta')) diagnostico.push('Ninguna opción tiene el valor correcto: una opción debe pasar a ser la correcta y la clave debe señalarla.')
    if (defectos.includes('opciones_equivalentes')) {
      const grupos = new Map<string, string[]>()
      for (const [l, v] of valores) if (v) grupos.set(fraccion(v), [...(grupos.get(fraccion(v)) ?? []), l])
      const repetidos = [...grupos].filter(([k, ls]) => ls.length > 1 && (!esperado || k !== fraccion(esperado)))
      diagnostico.push(`Distractores con el mismo valor: ${repetidos.map(([k, ls]) => `${ls.join(' y ')} (= ${k})`).join('; ')}. Cada distractor debe tener un valor distinto.`)
    }
    if (defectos.includes('explicacion_contradictoria')) diagnostico.push('La explicación o el procedimiento no coincide con la clave: deben quedar coherentes con la respuesta correcta.')
    if (!esperado) diagnostico.push(`No hay un valor calculable: conserva la clave (${e.letraClave ?? '-'}) y su opción tal como están.`)
    salida.push({ numero, defectos, bloque: texto.slice(r.inicio, r.fin).trim(), claveFinal: r.claves.find((c) => c.seccion === 'clave') ? texto.slice(r.claves.find((c) => c.seccion === 'clave')!.inicio, r.claves.find((c) => c.seccion === 'clave')!.fin).trim() : null, diagnostico })
  }
  return salida.slice(0, LIMITES_REPARACION.reactivos)
}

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
    'Para cada reactivo: conserva el enunciado, los números, el objetivo, la dificultad, la cantidad de opciones y sus letras. Cambia lo mínimo: sustituye solo los distractores defectuosos por distractores plausibles (errores típicos del tema) que no tengan el valor correcto ni el valor de otra opción.',
    'Debe quedar exactamente una opción correcta y la clave debe señalarla; si el reactivo tiene procedimiento, debe llegar al mismo resultado que la clave. No cambies las opciones que no tienen defecto.',
    'Si la única forma de reparar un reactivo es cambiar su enunciado, no lo repares: inclúyelo en no_reparables.',
    'Responde únicamente con el JSON del esquema.',
  ].join('\n')
}

export function solicitudReparacion(reactivos: ReactivoSolicitado[], destino: ContextoEducativo | null): string {
  const contexto = destino && (destino.nivel || destino.fase) ? `CONTEXTO EDUCATIVO: ${[destino.nivel, destino.grado ? `${destino.grado}°` : '', destino.fase ? `fase ${destino.fase}` : ''].filter(Boolean).join(' · ')}\n\n` : ''
  return `${contexto}${reactivos.map((r) => `REACTIVO ${r.numero}\n<<<\n${r.bloque}\n>>>\nDIAGNÓSTICO:\n${r.diagnostico.map((d) => `- ${d}`).join('\n')}`).join('\n\n')}`
}

type Propuesta = { reactivo: number; opciones: { letra: string; texto: string }[]; clave: string; procedimiento: string }
const OPCION_PREFIJO = /^(\s*(?:\([a-eA-E]\)|[a-e][).]|[A-E]\))\s*)/
const PROCEDIMIENTO = /^(\s*(?:operaci[oó]n|procedimiento|c[aá]lculo|desarrollo)\s*:\s*)(.+?)\s*$/i

// Bloque reconstruido con la propuesta: solo renglones de opciones, claves y
// (si hay uno solo) procedimiento del reactivo; null si la forma no coincide.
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
  const letraActual = r.claves[0].letra
  const textoClave = nuevas.get(clave)!
  if (clave !== letraActual || textoClave !== r.opciones.get(clave)!.texto.trim()) {
    for (const c of r.claves) {
      const prefijo = texto.slice(c.inicio, c.fin).match(PREFIJO_CLAVE)?.[0]
      if (!prefijo) return null
      cambios.push({ inicio: c.inicio, fin: c.fin, nuevo: `${prefijo}${clave}) ${textoClave}` })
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
export function aceptarReparacion(antes: string, despues: string, numero: number): string | null {
  const ra = reactivosDe(antes)
  const rd = reactivosDe(despues)
  const a = ra.find((x) => x.numero === numero)
  const d = rd.find((x) => x.numero === numero)
  if (!a || !d || ra.length !== rd.length) return 'estructura'
  if (d.enunciado !== a.enunciado) return 'enunciado_modificado'
  if ([...d.opciones.keys()].join() !== [...a.opciones.keys()].join()) return 'opciones_modificadas'
  const ea = evaluarReactivo(a)
  const ed = evaluarReactivo(d)
  if (ed.problemas.some((p) => OBJETIVOS.has(p))) return `persiste:${ed.problemas.filter((p) => OBJETIVOS.has(p)).join('+')}`
  const esperado = esperadoDe(d)
  if (esperado) {
    if (!ed.verificable || ed.correctas.length !== 1 || ed.letraClave !== ed.correctas[0]) return 'clave_no_unica'
    if (resultadosEscritos(d).some((v) => !iguales(v, esperado))) return 'procedimiento_incoherente'
  } else if (ed.letraClave !== ea.letraClave || d.opciones.get(ea.letraClave ?? '')?.texto.trim() !== a.opciones.get(ea.letraClave ?? '')?.texto.trim()) {
    // Sin valor calculable no se puede comprobar otra clave: no debe cambiar.
    return 'clave_no_verificable'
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
  const base: ResultadoReparacion = { texto, cambio: false, cambios: [], estado: 'sin_defectos', reactivos: [], llamadas: 0, uso: { entrada: 0, salida: 0 }, caracteresSolicitud: 0, costoUsd: 0, ms: 0 }
  if (!solicitados.length) return { ...base, ms: Date.now() - t0 }
  const contenido = solicitudReparacion(solicitados, opciones.destino ?? null)
  const sinRespuesta = (motivo: string): ResultadoReactivo[] => solicitados.map((s) => ({ numero: s.numero, resultado: 'sin_respuesta', motivo }))
  type Respuesta = { content?: { type: string; text?: string }[]; stop_reason?: string; usage?: { input_tokens?: number; output_tokens?: number } }
  let respuesta: Respuesta
  try {
    respuesta = await cliente.messages.create({
      model: MODELO_REPARACION,
      max_tokens: LIMITES_REPARACION.tokensSalida,
      system: instruccionesReparacion(),
      output_config: { format: { type: 'json_schema', schema: ESQUEMA } },
      messages: [{ role: 'user', content: contenido }],
    } as never, { timeout: LIMITES_REPARACION.tiempoMs, maxRetries: 0, ...(opciones.senal ? { signal: opciones.senal } : {}) } as never) as Respuesta
  } catch (e) {
    const motivo = (e as Error).name === 'APIConnectionTimeoutError' ? 'timeout' : `api:${String((e as { status?: number }).status ?? (e as Error).name).slice(0, 40)}`
    return { ...base, estado: 'error', motivoError: motivo, reactivos: sinRespuesta(motivo), llamadas: 1, caracteresSolicitud: contenido.length, ms: Date.now() - t0 }
  }
  const uso = { entrada: respuesta.usage?.input_tokens ?? 0, salida: respuesta.usage?.output_tokens ?? 0 }
  const costoUsd = costoEstimadoUsd(MODELO_REPARACION, { entrada: uso.entrada, salida: uso.salida, cacheEscritura: 0, cacheEscritura1h: 0, cacheLectura: 0, busquedas: 0 })
  const comun = { llamadas: 1, uso, caracteresSolicitud: contenido.length, costoUsd }
  const fallo = (motivo: string) => ({ ...base, ...comun, estado: 'error' as const, motivoError: motivo, reactivos: sinRespuesta(motivo), ms: Date.now() - t0 })
  if (respuesta.stop_reason === 'max_tokens') return fallo('truncado')
  if (respuesta.stop_reason === 'refusal') return fallo('negativa')
  let datos: { reparaciones?: unknown; no_reparables?: unknown } | undefined
  try { datos = JSON.parse(respuesta.content?.find((b) => b.type === 'text')?.text ?? '') } catch { datos = undefined }
  if (!datos || !Array.isArray(datos.reparaciones) || !Array.isArray(datos.no_reparables)) return fallo('json_invalido')
  const propuestas = (datos.reparaciones as unknown[]).filter((p): p is Propuesta => !!p && typeof p === 'object' && Number.isInteger((p as Propuesta).reactivo) && Array.isArray((p as Propuesta).opciones) && (p as Propuesta).opciones.every((o) => o && typeof o.letra === 'string' && typeof o.texto === 'string') && typeof (p as Propuesta).clave === 'string' && typeof (p as Propuesta).procedimiento === 'string')
  const noReparables = new Set((datos.no_reparables as unknown[]).filter((n): n is number => Number.isInteger(n)))
  let actual = texto
  const reactivos: ResultadoReactivo[] = []
  // Solo los reactivos SOLICITADOS (lo demás que devuelva el modelo se ignora),
  // una propuesta por reactivo, en orden; cada uno se acepta o se revierte solo.
  for (const s of solicitados) {
    const p = propuestas.find((x) => x.reactivo === s.numero)
    if (!p) { reactivos.push({ numero: s.numero, resultado: noReparables.has(s.numero) ? 'no_reparable' : 'sin_respuesta', motivo: noReparables.has(s.numero) ? 'requiere_cambiar_enunciado' : 'sin_propuesta' }); continue }
    const r = reactivosDe(actual).find((x) => x.numero === s.numero)
    const nuevo = r ? aplicarPropuesta(actual, r, p) : null
    if (!nuevo) { reactivos.push({ numero: s.numero, resultado: 'rechazada', motivo: 'forma_invalida' }); continue }
    const motivo = aceptarReparacion(actual, nuevo, s.numero)
    if (motivo) { reactivos.push({ numero: s.numero, resultado: 'rechazada', motivo }); continue }
    actual = nuevo
    reactivos.push({ numero: s.numero, resultado: 'aplicada', motivo: 'validada' })
  }
  const a = texto.split('\n')
  const b = actual.split('\n')
  const cambios = a.length === b.length ? a.flatMap((l, i) => (l !== b[i] ? [{ antes: l, despues: b[i] }] : [])) : []
  const aplicadas = reactivos.filter((x) => x.resultado === 'aplicada').length
  return { ...base, ...comun, texto: actual, cambio: actual !== texto, cambios, estado: aplicadas === solicitados.length ? 'reparado' : aplicadas ? 'parcial' : 'sin_cambios', reactivos, ms: Date.now() - t0 }
}

// Telemetría sin contenido.
export function lineaReparacion(r: ResultadoReparacion, ruta: string): string {
  const detalle = r.reactivos.map((x) => `r${x.numero}.${x.resultado}.${x.motivo}`).join(';') || '-'
  return `[REPARACION] ruta=${ruta} estado=${r.estado}${r.motivoError ? ` motivo=${r.motivoError}` : ''} llamadas=${r.llamadas} solicitados=${r.reactivos.length} aplicadas=${r.reactivos.filter((x) => x.resultado === 'aplicada').length} detalle=${detalle} caracteres=${r.caracteresSolicitud} entrada=${r.uso.entrada} salida=${r.uso.salida} ms=${r.ms} costo_usd=${r.costoUsd} cambio=${r.cambio ? 'si' : 'no'}`
}
