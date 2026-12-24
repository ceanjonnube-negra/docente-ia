// lib/verificacion/correccion.ts
//
// V3-A: corrección AUTOMÁTICA estrictamente determinista de un material, en
// el servidor, después de generar y antes de consolidar el texto definitivo
// (respuesta final, vista previa, mensaje persistido, versión documental y
// archivos derivados salen de este mismo texto). Interruptor independiente,
// desactivado por defecto (CORRECCION_DETERMINISTA=1).
//
// Solo reparaciones inequívocas y comprobables:
//   - clave: reactivo verificable con EXACTAMENTE una opción correcta y la
//     clave en otra; todas sus claves (en línea y en la sección final) se
//     corrigen juntas o ninguna; si su explicación o procedimiento llega a
//     otro resultado, no se corrige (contradicción → V3-B);
//   - resultado de una operación: respuesta abierta de un reactivo cuyo
//     enunciado ES la operación; solo se reescribe el resultado final y el
//     reactivo debe quedar sin problemas (si hay más de un error, no se toca);
//   - puntaje total: «Cada pregunta vale N puntos» × reactivos numerados 1..R
//     sin huecos ≠ «Total: M puntos» (un solo total);
//   - escala de rúbrica: SOLO sus extremos globales. Con criterios de 1 a 4
//     puntos × 6, el rango posible es 6–24; si el nivel inferior dice «1-8»
//     y los demás niveles son contiguos (sin huecos ni traslapes entre sí),
//     el límite inferior pasa a 6 (igual el superior con el máximo). Nunca se
//     redistribuyen niveles ni se tocan criterios o ponderaciones; si hay
//     huecos o traslapes internos (varias reparaciones posibles), no se toca;
//   - metadatos: el encabezado declara otra fase que la del contexto canónico.
//     DESACTIVADA por configuración (CONFIG_CORRECCION.metadatos): ninguna
//     señal determinista establece que el contenido esté adaptado al grado,
//     así que hay incertidumbre y la discrepancia va a V3-B (adaptar, no
//     reetiquetar). Si se activa: mismo nivel y sin señales de incompatibilidad.
// Cada corrección se aplica sola y se vuelve a auditar el material: si
// aparece un problema nuevo, se revierte SOLO esa corrección. Una pasada, sin
// bucles. Idempotente: corregir un texto ya corregido no cambia nada.
//
// V3-B (contrato, sin llamada todavía): lo que exige reescribir contenido
// (varias correctas, distractores equivalentes, sin opción correcta,
// explicación contradictoria, escala incoherente, contenido incompatible) se
// devuelve como hallazgos agrupados por material para UNA sola llamada
// acotada futura, cuyo resultado deberá pasar otra vez por este motor.

import { compararContexto, type ContextoEducativo } from '@/lib/acervo/evidencia'
import { racionalDeLectura, type SolicitudPuntaje, auditarReactivos, coherenciaDelMaterial, cocienteRacional, escribirRacional, lecturaPuntaje, productoRacional, racionalDeCifra, separadorDecimal, estructuraDe, evaluarPuntaje, evaluarReactivo, cifraDe, seccionDePuntaje, textoNormal, TOTAL_PUNTAJE, VALOR_PUNTAJE, iguales, operacionDe, racional, reactivosDe, resultadosEscritos, type Problema, type Reactivo } from './reactivos'

export const correccionActiva = (env = process.env) => env.CORRECCION_DETERMINISTA === '1'
export const CONFIG_CORRECCION = { metadatos: false }

export type TipoCorreccion = 'clave' | 'resultado_operacion' | 'puntaje_total' | 'escala_rubrica' | 'escala_examen' | 'metadatos_fase'
export type ResultadoCorreccion = 'aplicada' | 'revertida' | 'rechazada'
export type CorreccionDeterminista = { tipo: TipoCorreccion; reactivo: number | null; resultado: ResultadoCorreccion; motivo: string }
export type TipoHallazgoV3B = 'multiples_correctas' | 'opciones_equivalentes' | 'sin_opcion_correcta' | 'explicacion_contradictoria' | 'escala_incoherente' | 'contenido_incompatible' | 'metadatos_incoherentes' | 'operacion_incorrecta'
export type HallazgoV3B = { tipo: TipoHallazgoV3B; reactivo: number | null }
// Contrato de la reparación localizada futura: UNA solicitud por material con
// todos los reactivos afectados; su resultado se acepta solo si el motor
// determinista no encuentra problemas nuevos.
export type SolicitudReparacion = { hallazgos: HallazgoV3B[]; reactivos: number[]; requiereLlamada: boolean }
// cambios: renglones modificados (antes → después), para revalidar las citas
// que los respaldaban con la validación determinista de siempre.
export type ResultadoCorreccionMaterial = { texto: string; cambio: boolean; cambios: { antes: string; despues: string }[]; correcciones: CorreccionDeterminista[]; reparacion: SolicitudReparacion }

type Q = [number, number]
// Formato de un valor con el denominador del texto original si es posible.
function formatear(v: Q, original: string): string {
  const d = Number(original.match(/\/\s*(\d+)/)?.[1])
  if (d && (v[0] * d) % v[1] === 0) return `${(v[0] * d) / v[1]}/${d}`
  return v[1] === 1 ? String(v[0]) : `${v[0]}/${v[1]}`
}

// Prefijo de un renglón de clave: número («5 — », «7. »), etiqueta
// («Respuesta correcta: ») o ambos («7. Respuesta correcta: »).
export const PREFIJO_CLAVE = /^((?:\s*(?:(?:_{2,}|\.{3,}|\(\s*\)|\[\s*\]|[☐□▢◻⬜])\s*)?(?:(?:pregunta|reactivo|ejercicio|problema)\s+)?\d{1,2}\s*(?:[—–\-.):]\s*|\s+))(?:\s*(?:[✅✔️☑️]\s*)?(?:respuesta|clave|soluci[oó]n)(?:\s+(?:correcta|esperada))?\s*:\s*)?|\s*(?:[✅✔️☑️]\s*)?(?:respuesta|clave|soluci[oó]n)(?:\s+(?:correcta|esperada))?\s*:\s*)/i
// Renglón de clave reescrito con otra letra y su valor, CONSERVANDO el
// prefijo y el separador del original («c — 4/8» → «b — 3/8», «(c) 4/8» →
// «(b) 3/8»); sin valor escrito, la forma de siempre «b) 3/8». null si el
// renglón no tiene un prefijo de clave reconocible.
export function reescribirClave(linea: string, letra: string, valor: string): string | null {
  const prefijo = linea.match(PREFIJO_CLAVE)?.[0]
  if (!prefijo) return null
  const m = linea.slice(prefijo.length).match(/^(\(?)([a-eA-E])(\)\s*|\s*[—–-]\s*|[.:]\s+)(.*)$/)
  if (m && m[4].trim()) return `${prefijo}${m[1]}${m[2] === m[2].toUpperCase() ? letra.toUpperCase() : letra}${m[3]}${valor}`
  return `${prefijo}${letra}) ${valor}`
}
export const reemplazar = (texto: string, inicio: number, fin: number, nuevo: string) => texto.slice(0, inicio) + nuevo + texto.slice(fin)

// Problemas del material (claves comparables entre auditorías).
const firma = (texto: string) => new Set([...auditarReactivos(texto).problemas.map((p) => `r${p.numero}.${p.problema}`), ...auditarReactivos(texto).material])

// Aplica UNA corrección y vuelve a auditar: sin problemas nuevos y con el
// objetivo resuelto, se conserva; si no, se revierte solo esa.
export function aplicarConValidacion(texto: string, nuevo: string, resuelto: (t: string) => boolean): { texto: string; resultado: ResultadoCorreccion } {
  const antes = firma(texto)
  const despues = firma(nuevo)
  const nuevos = [...despues].filter((p) => !antes.has(p))
  return nuevos.length || !resuelto(nuevo) ? { texto, resultado: 'revertida' } : { texto: nuevo, resultado: 'aplicada' }
}

export function corregirClave(texto: string, r: Reactivo): { nuevo: string | null; motivo: string } {
  const e = evaluarReactivo(r)
  if (!e.verificable || !e.problemas.includes('clave_incorrecta')) return { nuevo: null, motivo: 'no_aplica' }
  // La clave solo se reescribe con polaridad afirmativa: en negativa el
  // defecto se detecta (complemento exacto) pero queda como residual.
  if (e.polaridad !== 'afirmativa') return { nuevo: null, motivo: 'polaridad_no_afirmativa' }
  if (e.correctas.length !== 1 || e.problemas.some((p) => p === 'multiples_correctas' || p === 'sin_opcion_correcta' || p === 'opciones_equivalentes' || p === 'opciones_duplicadas')) return { nuevo: null, motivo: 'ambigua' }
  const letra = e.correctas[0]
  const opcion = r.opciones.get(letra)!
  const esperado = racional(opcion.texto.replace(/\([^)]*\p{L}[^)]*\)/gu, '').trim()) ?? null
  // La explicación o el procedimiento no pueden contradecir la clave corregida.
  const escritos = resultadosEscritos(r)
  if (escritos.length && esperado && escritos.some((v) => !iguales(v, esperado))) return { nuevo: null, motivo: 'explicacion_contradictoria' }
  // Una explicación que nombra otra letra («la respuesta es la c») tampoco
  // se puede dejar contradiciendo la clave corregida: no se corrige a medias.
  if (explicacionNombraOtraLetra(texto, r, letra)) return { nuevo: null, motivo: 'explicacion_contradictoria' }
  let nuevo = texto
  for (const c of [...r.claves].filter((x) => x.letra).sort((a, b) => b.inicio - a.inicio)) {
    const linea = reescribirClave(nuevo.slice(c.inicio, c.fin), letra, opcion.texto)
    if (linea === null) return { nuevo: null, motivo: 'formato_no_reconocido' }
    nuevo = reemplazar(nuevo, c.inicio, c.fin, linea)
  }
  return { nuevo, motivo: 'unica_correcta' }
}

// Renglones de explicación de un reactivo (ni enunciado, ni opción, ni clave)
// que nombran una letra distinta de la indicada.
export function explicacionNombraOtraLetra(texto: string, r: Reactivo, letra: string): boolean {
  const renglonesClave = new Set(r.claves.map((c) => c.inicio))
  const renglonesOpcion = new Set([...r.opciones.values()].map((o) => o.inicio))
  let pos = r.inicio
  for (const linea of texto.slice(r.inicio, r.fin).split('\n')) {
    const esExplicacion = pos !== r.inicio && !renglonesClave.has(pos) && !renglonesOpcion.has(pos)
    pos += linea.length + 1
    if (!esExplicacion) continue
    const n = linea.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase()
    const letras = [...n.matchAll(/\b(?:opcion|inciso|letra)\s*\(?([a-e])\)?(?![a-z])|\b(?:respuesta|clave)(?:\s+correcta)?\s+es\s+(?:la\s+)?(?:opcion\s+|inciso\s+|letra\s+)?\(?([a-e])\)?(?![a-z])|(?:^|[\s(])([a-e])\)\s+es\s+(?:la\s+)?(?:correcta|respuesta)/g)].map((m) => m[1] ?? m[2] ?? m[3])
    if (letras.some((l) => l !== letra)) return true
  }
  return false
}

function corregirResultado(texto: string, r: Reactivo): { nuevo: string | null; motivo: string } {
  const e = evaluarReactivo(r)
  const esperado = operacionDe(r.enunciado)
  if (r.opciones.size || !esperado || !e.verificable || !e.problemas.includes('respuesta_incorrecta')) return { nuevo: null, motivo: 'no_aplica' }
  const respuestas = r.claves.filter((c) => c.valor)
  if (respuestas.length !== 1) return { nuevo: null, motivo: 'ambigua' }
  const c = respuestas[0]
  const linea = texto.slice(c.inicio, c.fin)
  const ultimo = [...linea.matchAll(/\d+\s*\/\s*\d+|\d+(?:[.,]\d+)?/g)].pop()
  if (!ultimo || ultimo.index === undefined) return { nuevo: null, motivo: 'formato_no_reconocido' }
  const inicio = c.inicio + ultimo.index
  return { nuevo: reemplazar(texto, inicio, inicio + ultimo[0].length, formatear(esperado, ultimo[0])), motivo: 'resultado_de_la_operacion' }
}

// Total del puntaje = reactivos × valor por reactivo, con la lectura canónica
// (VALOR_PUNTAJE, TOTAL_PUNTAJE): solo se reescribe la cifra del total.
// Solo se reescribe el total cuando la dirección es segura: con un total
// pedido por el docente, con un valor por reactivo que parece un redondeo de
// total ÷ reactivos, o con una equivalencia que confirma el total escrito, no
// se corrige (queda el residual). La cifra se escribe EXACTA y con el
// separador del documento; si no tiene escritura exacta, tampoco.
export function corregirPuntaje(texto: string, reactivos: Reactivo[], o: { solicitud?: SolicitudPuntaje | null } = {}): { nuevo: string | null; motivo: string } {
  if (!coherenciaDelMaterial(texto, reactivos.length).incoherencias.includes('puntaje_incoherente')) return { nuevo: null, motivo: 'no_aplica' }
  if (reactivos.some((r, i) => r.numero !== i + 1)) return { nuevo: null, motivo: 'numeracion_con_huecos' }
  const n = textoNormal(texto)
  const valores = [...n.matchAll(new RegExp(VALOR_PUNTAJE, 'g'))]
  const totales = [...n.matchAll(new RegExp(TOTAL_PUNTAJE, 'g'))]
  // Varias referencias (instrucciones y sección) solo si todas dicen lo mismo.
  const vs = valores.map(cifraDe)
  const ts = totales.map(cifraDe)
  if (!vs.length || !ts.length || new Set(vs.map((v) => v.valor)).size !== 1 || new Set(ts.map((t) => t.valor)).size !== 1 || n.length !== texto.length) return { nuevo: null, motivo: 'ambigua' }
  // Racionales desde las cifras escritas: ninguna operación usa coma flotante.
  const valorQ = racionalDeCifra(vs[0].texto), totalQ = racionalDeCifra(ts[0].texto)
  if (!valorQ || !totalQ) return { nuevo: null, motivo: 'ambigua' }
  const correctoQ = productoRacional(valorQ, reactivos.length)
  if (iguales(correctoQ, totalQ)) return { nuevo: null, motivo: 'no_aplica' }
  // Puntaje BRUTO pedido (o un «sobre N» ambiguo): si es el total escrito, lo
  // incoherente es el valor y no se corrige el total. Una ESCALA de
  // calificación pedida nunca es un total: no protege un total incoherente.
  const pedido = o.solicitud?.bruto ?? o.solicitud?.ambiguo ?? null
  if (pedido && iguales(pedido, totalQ)) return { nuevo: null, motivo: 'total_solicitado' }
  // ¿El valor por reactivo es un redondeo de total ÷ reactivos? |valor − cociente| < 10^-d (exacto).
  const decimales = vs[0].texto.match(/[.,](\d+)$/)?.[1].length ?? 0
  const cociente = cocienteRacional(totalQ, reactivos.length)
  const diferencia = Math.abs(valorQ[0] * cociente[1] - cociente[0] * valorQ[1])
  if (decimales && diferencia * 10 ** decimales < valorQ[1] * cociente[1]) return { nuevo: null, motivo: 'direccion_ambigua' }
  const seccion = seccionDePuntaje(texto)
  if (seccion && (lecturaPuntaje(seccion.texto).equivalencias ?? []).some((e) => e.reactivos === reactivos.length && iguales(racionalDeLectura(e.puntos), totalQ))) return { nuevo: null, motivo: 'direccion_ambigua' }
  const cifra = escribirRacional(correctoQ, separadorDecimal(vs[0].texto))
  if (cifra === null) return { nuevo: null, motivo: 'no_exacto' }
  return { nuevo: [...ts].sort((a, b) => b.inicio - a.inicio).reduce((t, c) => reemplazar(t, c.inicio, c.inicio + c.texto.length, cifra), texto), motivo: 'valor_por_reactivo' }
}

// Escala de un EXAMEN que empieza en 1 cuando el mínimo alcanzable es 0
// (comprobable: valor por reactivo conocido, sin penalizaciones) y todo lo
// demás es coherente: solo el límite inferior pasa a 0. Niveles,
// descripciones y demás límites intactos. Nunca en rúbricas (otro mínimo).
export function corregirEscalaExamen(texto: string, cantidad: number): { nuevo: string | null; motivo: string } {
  const s = seccionDePuntaje(texto)
  if (!s || !cantidad) return { nuevo: null, motivo: 'no_aplica' }
  const ev = evaluarPuntaje(s.texto, cantidad)
  if (!ev.problemas.includes('escala_incompleta')) return { nuevo: null, motivo: 'no_aplica' }
  if (ev.minimo !== 0 || !ev.verificable) return { nuevo: null, motivo: 'minimo_no_comprobable' }
  const inferior = [...ev.lectura.rangos].sort((x, y) => x.bajo - y.bajo)[0]
  const pos = s.inicio + inferior.inicio
  if (inferior.bajo !== 1 || texto[pos] !== '1' || /\d/.test(texto[pos + 1] ?? '')) return { nuevo: null, motivo: 'ambigua' }
  const nuevo = reemplazar(texto, pos, pos + 1, '0')
  const despues = seccionDePuntaje(nuevo)
  if (!despues || evaluarPuntaje(despues.texto, cantidad).problemas.length) return { nuevo: null, motivo: 'ambigua' }
  return { nuevo, motivo: 'escala_desde_cero' }
}

const RANGO_ESCALA = /^(\s*)(\d+)(\s*(?:-|–|—|a)\s*)(\d+)(?=\s*(?:puntos?)?\s*[:=—–-])/gim
function corregirEscala(texto: string): { nuevo: string | null; motivo: string } {
  const { incoherencias, rubrica } = coherenciaDelMaterial(texto, 0)
  if (!rubrica || !incoherencias.some((i) => i.startsWith('escala_'))) return { nuevo: null, motivo: 'no_aplica' }
  if (!Number.isInteger(rubrica.minimo) || !Number.isInteger(rubrica.maximo)) return { nuevo: null, motivo: 'ambigua' }
  // Rangos con la posición de cada límite (escritos «a-b» o «b-a»).
  const rangos = [...texto.matchAll(RANGO_ESCALA)].map((m) => {
    const p1 = m.index! + m[1].length
    const p2 = p1 + m[2].length + m[3].length
    const a = { valor: Number(m[2]), inicio: p1, fin: p1 + m[2].length }
    const b = { valor: Number(m[4]), inicio: p2, fin: p2 + m[4].length }
    return a.valor <= b.valor ? { bajo: a, alto: b } : { bajo: b, alto: a }
  }).sort((x, y) => x.bajo.valor - y.bajo.valor)
  if (rangos.length !== rubrica.rangos || rangos.length < 2) return { nuevo: null, motivo: 'formato_no_reconocido' }
  // Niveles internos contiguos: si no, hay más de una reparación posible.
  if (rangos.some((r, i) => i > 0 && r.bajo.valor !== rangos[i - 1].alto.valor + 1)) return { nuevo: null, motivo: 'ambigua' }
  const primero = rangos[0]
  const ultimo = rangos[rangos.length - 1]
  if (primero.alto.valor < rubrica.minimo || ultimo.bajo.valor > rubrica.maximo) return { nuevo: null, motivo: 'ambigua' }
  const cambios = [
    ...(primero.bajo.valor !== rubrica.minimo ? [{ ...primero.bajo, nuevo: String(rubrica.minimo) }] : []),
    ...(ultimo.alto.valor !== rubrica.maximo ? [{ ...ultimo.alto, nuevo: String(rubrica.maximo) }] : []),
  ].sort((x, y) => y.inicio - x.inicio)
  if (!cambios.length) return { nuevo: null, motivo: 'ambigua' }
  return { nuevo: cambios.reduce((t, c) => reemplazar(t, c.inicio, c.fin, c.nuevo), texto), motivo: 'extremos_del_rango_posible' }
}

const GRADOS_FASE: Record<number, string> = { 2: 'preescolar', 3: '1° y 2° de primaria', 4: '3° y 4° de primaria', 5: '5° y 6° de primaria', 6: 'secundaria' }
function corregirMetadatos(texto: string, destino: ContextoEducativo | null): { nuevo: string | null; motivo: string } {
  if (!destino?.fase || !destino.nivel || !CONFIG_CORRECCION.metadatos) return { nuevo: null, motivo: 'no_aplica' }
  const { declarado, discrepancias } = compararContexto(texto, destino)
  if (!discrepancias.includes('encabezado_incorrecto')) return { nuevo: null, motivo: 'no_aplica' }
  if (discrepancias.includes('contenido_posiblemente_incompatible') || !declarado || (declarado.nivel && declarado.nivel !== destino.nivel)) return { nuevo: null, motivo: 'contenido_posiblemente_incompatible' }
  const lineas = texto.split('\n')
  const indices = lineas.slice(0, 15).map((l, i) => (/^\s*fase\s*:/i.test(l) ? i : -1)).filter((i) => i >= 0)
  if (indices.length !== 1) return { nuevo: null, motivo: 'ambigua' }
  const i = indices[0]
  lineas[i] = lineas[i].replace(/^(\s*fase\s*:\s*).*$/i, `$1Fase ${destino.fase} (${GRADOS_FASE[destino.fase]})`)
  const nuevo = lineas.join('\n')
  return { nuevo, motivo: 'contexto_canonico' }
}

const HALLAZGOS_V3B: Partial<Record<Problema, TipoHallazgoV3B>> = { multiples_correctas: 'multiples_correctas', opciones_equivalentes: 'opciones_equivalentes', sin_opcion_correcta: 'sin_opcion_correcta', operacion_incorrecta: 'operacion_incorrecta', respuesta_inconsistente_con_operacion: 'operacion_incorrecta' }

// protegidos: reactivos con contenido del docente que no autorizó corregir: no
// se corrigen ni se proponen a reparación (sus defectos quedan como avisos).
export function corregirMaterial(texto: string, opciones: { destino?: ContextoEducativo | null; solicitud?: SolicitudPuntaje | null; protegidos?: number[] } = {}): ResultadoCorreccionMaterial {
  const correcciones: CorreccionDeterminista[] = []
  const pendientesExtra: HallazgoV3B[] = []
  let actual = texto
  const registrar = (tipo: TipoCorreccion, reactivo: number | null, intento: { nuevo: string | null; motivo: string }, resuelto: (t: string) => boolean) => {
    if (intento.motivo === 'no_aplica') return
    if (!intento.nuevo) {
      correcciones.push({ tipo, reactivo, resultado: 'rechazada', motivo: intento.motivo })
      if (intento.motivo === 'explicacion_contradictoria') pendientesExtra.push({ tipo: 'explicacion_contradictoria', reactivo })
      return
    }
    const r = aplicarConValidacion(actual, intento.nuevo, resuelto)
    actual = r.texto
    correcciones.push({ tipo, reactivo, resultado: r.resultado, motivo: r.resultado === 'aplicada' ? intento.motivo : 'introduce_inconsistencia' })
  }
  const sinProblema = (n: number, problema: Problema) => (t: string) => !auditarReactivos(t).problemas.some((p) => p.numero === n && p.problema === problema)
  // Estructura no confiable (numeración repetida, claves sin reactivo o
  // reactivos sin su clave): ninguna corrección que dependa de la asociación
  // reactivo–clave ni del número de reactivos; la detección sigue.
  const estructura = estructuraDe(actual)
  if (!estructura.confiable) correcciones.push({ tipo: 'clave', reactivo: null, resultado: 'rechazada', motivo: `estructura_no_confiable:${estructura.motivo}` })
  // Una pasada por reactivo (las posiciones se recalculan tras cada cambio).
  for (const numero of estructura.confiable ? reactivosDe(actual).map((r) => r.numero).filter((n) => !(opciones.protegidos ?? []).includes(n)) : []) {
    const r = reactivosDe(actual).find((x) => x.numero === numero)
    if (r) registrar('clave', numero, corregirClave(actual, r), sinProblema(numero, 'clave_incorrecta'))
    const r2 = reactivosDe(actual).find((x) => x.numero === numero)
    if (r2) registrar('resultado_operacion', numero, corregirResultado(actual, r2), (t) => { const x = reactivosDe(t).find((y) => y.numero === numero); return !!x && evaluarReactivo(x).problemas.length === 0 })
  }
  if (estructura.confiable) registrar('puntaje_total', null, corregirPuntaje(actual, reactivosDe(actual), { solicitud: opciones.solicitud }), (t) => !coherenciaDelMaterial(t, reactivosDe(t).length).incoherencias.includes('puntaje_incoherente'))
  registrar('escala_rubrica', null, corregirEscala(actual), (t) => !coherenciaDelMaterial(t, 0).incoherencias.some((i) => i.startsWith('escala_')))
  if (estructura.confiable) registrar('escala_examen', null, corregirEscalaExamen(actual, reactivosDe(actual).length), (t) => !coherenciaDelMaterial(t, reactivosDe(t).length).incoherencias.includes('escala_incompleta'))
  registrar('metadatos_fase', null, corregirMetadatos(actual, opciones.destino ?? null), (t) => !compararContexto(t, opciones.destino!).discrepancias.includes('encabezado_incorrecto'))
  // V3-B: lo que exige reescribir contenido, agrupado por material.
  const auditoria = auditarReactivos(actual)
  const hallazgos: HallazgoV3B[] = [
    ...auditoria.problemas.flatMap((p) => (HALLAZGOS_V3B[p.problema] ? [{ tipo: HALLAZGOS_V3B[p.problema]!, reactivo: p.numero }] : [])),
    ...pendientesExtra,
    ...(auditoria.material.some((m) => m.startsWith('escala_')) ? [{ tipo: 'escala_incoherente' as const, reactivo: null }] : []),
    ...(opciones.destino && compararContexto(actual, opciones.destino).discrepancias.includes('contenido_posiblemente_incompatible') ? [{ tipo: 'contenido_incompatible' as const, reactivo: null }] : []),
    ...(opciones.destino && compararContexto(actual, opciones.destino).discrepancias.includes('encabezado_incorrecto') ? [{ tipo: 'metadatos_incoherentes' as const, reactivo: null }] : []),
  ].filter((h, i, todos) => todos.findIndex((x) => x.tipo === h.tipo && x.reactivo === h.reactivo) === i && (h.reactivo === null || !(opciones.protegidos ?? []).includes(h.reactivo)))
  const reactivos = [...new Set(hallazgos.map((h) => h.reactivo).filter((n): n is number => n !== null))]
  // Renglones cambiados (las correcciones nunca agregan ni quitan renglones).
  const a = texto.split('\n')
  const b = actual.split('\n')
  const cambios = a.length === b.length ? a.flatMap((l, i) => (l !== b[i] ? [{ antes: l, despues: b[i] }] : [])) : []
  return { texto: actual, cambio: actual !== texto, cambios, correcciones, reparacion: { hallazgos, reactivos, requiereLlamada: hallazgos.length > 0 } }
}

// Citas sobre el texto definitivo: la unidad que respaldaba un renglón
// corregido pasa a decir lo corregido; después se valida con validarCitas
// como siempre (si el fragmento no respalda lo nuevo, la fuente no se
// presenta). Las demás citas no cambian.
export function ajustarCitas<T extends { oracion: string }>(citas: T[], cambios: { antes: string; despues: string }[]): T[] {
  if (!cambios.length) return citas
  return citas.map((c) => ({ ...c, oracion: cambios.reduce((o, x) => (x.antes.trim() && o.includes(x.antes.trim()) ? o.replace(x.antes.trim(), x.despues.trim()) : o), c.oracion) }))
}

// Telemetría sin contenido: tipo, reactivo, resultado y motivo.
export function lineaCorreccion(r: ResultadoCorreccionMaterial, ruta: string): string {
  const c = r.correcciones.map((x) => `${x.reactivo ? `r${x.reactivo}` : '-'}.${x.tipo}.${x.resultado}.${x.motivo}`).join(';') || '-'
  const v3b = r.reparacion.hallazgos.map((h) => `${h.reactivo ? `r${h.reactivo}` : '-'}.${h.tipo}`).join('|') || '-'
  return `[CORRECCION] ruta=${ruta} aplicadas=${r.correcciones.filter((x) => x.resultado === 'aplicada').length} revertidas=${r.correcciones.filter((x) => x.resultado === 'revertida').length} rechazadas=${r.correcciones.filter((x) => x.resultado === 'rechazada').length} detalle=${c} v3b=${v3b} cambio=${r.cambio ? 'si' : 'no'}`
}

