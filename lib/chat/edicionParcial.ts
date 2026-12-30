// lib/chat/edicionParcial.ts
//
// Motor transversal de EDICIÓN PARCIAL por parches (fase 1: mapa, plan,
// parches, validación y operaciones deterministas; sin IA ni conexión a la
// ruta). Una edición parcial modifica solo las unidades identificadas del
// documento canónico y sus dependencias estructurales indispensables; todo lo
// demás se conserva byte a byte (conservaFuera).
//
//   - MapaDocumento: unidades con identificadores estables (S1, S3.P2, R7,
//     R7.clave) y posiciones exactas del snapshot. Los identificadores son lo
//     único que el alcance puede nombrar: las posiciones las calcula el
//     servidor, nunca un modelo.
//   - AlcanceEdicion: lo que pide el docente, expresado con identificadores
//     (hoy simulado; en la fase 2 lo dará Nivel0 con el mismo contrato).
//   - PlanEdicion: parches deterministas (solicitados y dependencias) y las
//     zonas que requerirán generación (fase 2).
//
// Decisión: global → edición completa existente; parcial con objetivo válido
// → parches; parcial ambigua o con objetivo inexistente → aclaración (nunca
// edición completa); dependencia no comprobable → documento vigente intacto.

import { aplicarParches, conservaFuera, huellaDe, validarParches, type Parche, type Rango } from './parches'
import { type ResolucionPuntaje, racionalDeLectura, cocienteRacional as cocienteRacionalExacto, type SolicitudPuntaje, lineaPuntajeCanonico, modeloDePuntaje, resolverSolicitudPuntaje, valorDeRacional, cifraDe, coherenciaDelMaterial, escribirRacional, escribirTotalRacional, productoRacional, valorPuntajeRacional, separadorDecimal, type Racional, iguales as iguales_, racional, esTituloDeSeccion, escribirCifra, estructuraDe, evaluarPuntaje, evaluarReactivo, lecturaPuntaje, referenciasEstructurales, seccionDePuntaje, textoNormal, TOTAL_PUNTAJE, zonasDeReactivos, renglonesDeSolucion, sonIncisosAbiertos, tramosDeReactivos, finEditable, idDeReactivo, idEnVista, leerIdReactivo, esIdReactivo, esIdClave, numeroUnicoEnDocumento, corresponderReactivos, mismoTitulo, operacionDe, type Reactivo } from '../verificacion/reactivos'
import { corregirClave, reescribirClave } from '../verificacion/correccion'
import { criterioDeDefecto, JERARQUIA_INSTRUCCIONES } from '../verificacion/criterios'
import { aceptarReparacion, dependenciaDeSustitucion, llamarModeloReparacion, MODELO_REPARACION, opcionesSolicitadas, repararReactivoProgramatico, residualesDe, type DefectoReparable, type ResultadoReparacion } from '../verificacion/reparacion'
import { tablasDelTexto } from '../documentGen/parseContenido'
import { explicacionNombraOtraLetra } from '../verificacion/correccion'
import { distractoresCondicionados, reactivosDe, senalesSemanticas } from '../verificacion/reactivos'
import { costoEstimadoUsd } from '../asistente/telemetriaUso'
import { afirmacionesDe, senalesDeRevision } from '../acervo/riesgo'
import type { ContextoEducativo } from '../acervo/evidencia'
import type { SeleccionConceptual } from '../verificacion/seleccionConceptual'
import { MAXIMO_RESIDUALES, mismoResidual, type Residual } from '../verificacion/advertencia'

// ---------- Mapa del documento ----------

export type TipoUnidad = 'seccion' | 'parrafo' | 'reactivo' | 'clave'
export type RolSeccion = 'encabezado' | 'reactivos' | 'claves' | 'puntaje' | 'otra'
export type Unidad = Rango & {
  id: string
  tipo: TipoUnidad
  padre: string | null
  rotulo: string
  rol?: RolSeccion
  // Reactivo o clave: número VISIBLE y ámbito (sección numerada) que lo
  // contiene; su id es contextual al snapshot (R<n>, o S<k>.R<n> si el número
  // se repite en otra sección).
  numero?: number
  ambito?: number
  // Identidad INTERNA del reactivo en este snapshot (ámbito.número) y su forma
  // visible cuando la estructura la muestra con certeza: pregunta (lleva signo
  // de interrogación) o ejercicio (operación explícita); null si no lo muestra.
  reactivoId?: string
  forma?: 'pregunta' | 'ejercicio' | null
  // Zonas del reactivo (en modo agrupado: el reactivo y su clave al final).
  // La primera es su tramo COMPLETO editable (tramosDeReactivos: tablas,
  // renglones de respuesta, incisos y recuadros incluidos).
  zonas?: Rango[]
  // Tramo leído del reactivo (enunciado, opciones y respuesta en línea): la
  // zona de una edición limitada a aspectos; lo demás del tramo se conserva.
  nucleo?: Rango
}
export type MapaDocumento = {
  huella: string
  unidades: Unidad[]
  // Defectos que la auditoría encuentra en ESTE snapshot (residuales de la
  // versión vigente, recalculados: nunca los de una versión anterior).
  defectos: Residual[]
  reactivos: number
  modoClaves: 'intercalada' | 'agrupada' | 'sin_claves' | 'mixta' | null
  confiable: boolean
  motivo: string | null
}

type Renglon = Rango & { texto: string }
const renglonesDe = (texto: string): Renglon[] => { let pos = 0; return texto.split('\n').map((l) => { const r = { texto: l, inicio: pos, fin: pos + l.length }; pos += l.length + 1; return r }) }
// Fin del contenido (sin espacios ni renglones vacíos finales) del rango.
const finDeContenido = (texto: string, r: Rango) => r.inicio + texto.slice(r.inicio, r.fin).trimEnd().length
const rotuloDe = (t: string) => { const p = t.trim().split(/\s+/).slice(0, 6).join(' '); return p.length > 60 ? `${p.slice(0, 60)}…` : p }

export function mapaDelDocumento(texto: string): MapaDocumento {
  const e = estructuraDe(texto)
  const renglones = renglonesDe(texto)
  const unidades: Unidad[] = []
  // Secciones: un título (esTituloDeSeccion) abre una sección; el contenido
  // previo al primer título, si existe, es una sección sin título.
  const titulos = renglones.filter((l) => l.texto.trim() && esTituloDeSeccion(l.texto))
  const inicios = titulos.map((l) => l.inicio)
  if (!inicios.length || texto.slice(0, inicios[0]).trim()) inicios.unshift(0)
  const reactivoEn = (a: number, b: number) => e.reactivos.some((r) => r.inicio >= a && r.inicio < b)
  inicios.forEach((inicio, i) => {
    const limite = inicios[i + 1] ?? texto.length
    const fin = finDeContenido(texto, { inicio, fin: limite })
    if (fin <= inicio) return
    const conTitulo = titulos.some((t) => t.inicio === inicio)
    const estructural = e.secciones.find((s) => s.tipo !== 'encabezado' && inicio >= s.inicio && inicio < s.fin)
    const rol: RolSeccion = reactivoEn(inicio, limite) ? 'reactivos' : estructural?.tipo === 'claves' ? 'claves' : estructural?.tipo === 'puntaje' ? 'puntaje' : !conTitulo && i === 0 ? 'encabezado' : 'otra'
    const id = `S${unidades.filter((u) => u.tipo === 'seccion').length + 1}`
    const primera = texto.slice(inicio, fin).split('\n')[0]
    unidades.push({ id, tipo: 'seccion', inicio, fin, padre: null, rotulo: conTitulo ? rotuloDe(primera) : `(sin título) ${rotuloDe(primera)}`, rol })
    // Párrafos (bloques separados por renglones vacíos) de las secciones de
    // texto; en reactivos, claves y puntaje la unidad es estructural.
    if (rol !== 'encabezado' && rol !== 'otra') return
    const cuerpo = conTitulo ? Math.min(fin, texto.indexOf('\n', inicio) < 0 ? fin : texto.indexOf('\n', inicio) + 1) : inicio
    let bloque: Rango | null = null
    let k = 0
    const cerrar = () => { if (bloque) { k++; unidades.push({ id: `${id}.P${k}`, tipo: 'parrafo', inicio: bloque.inicio, fin: bloque.fin, padre: id, rotulo: rotuloDe(texto.slice(bloque.inicio, bloque.fin)) }); bloque = null } }
    for (const l of renglones) {
      if (l.inicio < cuerpo || l.inicio >= fin) continue
      if (!l.texto.trim()) { cerrar(); continue }
      if (bloque) bloque.fin = l.fin
      else bloque = { inicio: l.inicio, fin: l.fin }
    }
    cerrar()
  })
  const seccionDe = (pos: number) => [...unidades].reverse().find((u) => u.tipo === 'seccion' && pos >= u.inicio && pos <= u.fin)?.id ?? null
  const zonas = zonasDeReactivos(texto)
  const tramos = tramosDeReactivos(texto, e)
  for (const r of e.reactivos) {
    const zs = zonas.filter((z) => z.id === r.id).map((z) => ({ inicio: z.inicio, fin: finDeContenido(texto, z) }))
    const nucleo = zs[0]
    const tramo = tramos.find((t) => t.id === r.id && t.inicio === r.inicio)
    if (tramo) zs[0] = { inicio: tramo.inicio, fin: Math.max(nucleo.fin, finEditable(texto, tramo)) }
    const seccion = seccionDe(r.inicio)
    const contextual = numeroUnicoEnDocumento(e.reactivos, r.numero) ? null : seccion
    const id = idDeReactivo(r.numero, contextual)
    const forma = /[¿?]/.test(r.enunciado) ? 'pregunta' as const : operacionDe(r.enunciado) ? 'ejercicio' as const : null
    unidades.push({ id, tipo: 'reactivo', inicio: zs[0].inicio, fin: zs[0].fin, padre: seccion, rotulo: rotuloDe(r.enunciado), numero: r.numero, ambito: r.ambito, reactivoId: r.id, forma, zonas: zs, nucleo })
    const claves = r.claves.map((c) => ({ inicio: c.inicio, fin: c.fin }))
    if (claves.length) unidades.push({ id: idDeReactivo(r.numero, contextual, true), tipo: 'clave', inicio: claves[0].inicio, fin: claves[0].fin, padre: id, rotulo: rotuloDe(texto.slice(claves[0].inicio, claves[0].fin)), numero: r.numero, ambito: r.ambito, zonas: claves })
  }
  const rs = e.reactivos
  const enClave = rs.length > 0 && rs.every((r) => r.claves.some((c) => c.seccion === 'clave') && !r.claves.some((c) => c.seccion === 'respuesta'))
  const enLinea = rs.length > 0 && rs.every((r) => r.claves.some((c) => c.seccion === 'respuesta') && !r.claves.some((c) => c.seccion === 'clave'))
  const sinClaves = rs.length > 0 && rs.every((r) => !r.claves.length)
  const consecutivos = rs.every((r, i) => r.numero === i + 1)
  return {
    huella: huellaDe(texto),
    defectos: (() => { try { return residualesDe(texto).filter((x) => x.reactivo !== null) } catch { return [] } })(),
    unidades,
    reactivos: rs.length,
    modoClaves: !rs.length ? null : enClave ? 'agrupada' : enLinea ? 'intercalada' : sinClaves ? 'sin_claves' : 'mixta',
    confiable: e.confiable && consecutivos,
    motivo: !e.confiable ? e.motivo : consecutivos ? null : 'numeracion',
  }
}

// ---------- Alcance, plan y decisión ----------

// actualizar: ajuste estructural como CONSECUENCIA de otra operación (renumerar,
// cantidad, puntaje, escala); nunca un cambio de contenido propio.
export type Operacion = 'sustituir' | 'reformular' | 'ampliar' | 'resumir' | 'corregir' | 'eliminar' | 'mover' | 'agregar' | 'actualizar'
export type Aspecto = 'enunciado' | 'opciones' | 'clave' | 'explicacion'
// total: puntaje total que el docente indicó explícitamente (se comprueba contra
// el canónico: valor × reactivos finales; nunca se impone).
// aspectos: varios aspectos de un mismo reactivo en UNA operación lógica
// (opciones y explicación); lo no incluido se conserva.
// opciones_protegidas: letras de opciones que el docente pidió conservar.
// opcion / valor_anterior / valor_nuevo: valores explícitos que Nivel0 copió
// del mensaje (el servidor los valida contra el mensaje y el documento).
// Referencia semántica del docente a un elemento (Nivel0, cuando no hay un
// identificador inequívoco del mapa): número visible, sección que nombró y tipo
// de elemento. La resuelve el servidor (resolverReferencia).
export type ReferenciaUnidad = { numero: number | null; seccion: string | null; elemento: 'pregunta' | 'ejercicio' | 'paso' | 'opcion' | 'respuesta' | 'explicacion' | null }
export type CambioSolicitado = { referencia?: ReferenciaUnidad | null; operacion: Operacion; objetivo: string[]; aspecto?: Aspecto | null; aspectos?: Aspecto[] | null; opciones_protegidas?: string[] | null; opcion?: string | null; valor_anterior?: string | null; valor_nuevo?: string | null; destino?: { antesDe?: string; despuesDe?: string } | null; cantidad?: number | null; total?: number | null }
// referencia_version_anterior: el pedido se refiere al contenido de una
// versión ANTERIOR (no la vigente): la generación conserva el historial completo.
export type AlcanceEdicion = { cambios: CambioSolicitado[]; referencia_version_anterior?: boolean }

export type ParcheEdicion = Parche & { origen: 'solicitado' | 'dependencia'; unidad: string }
// Modificación EXPLÍCITA del docente sobre un fragmento (palabra, cifra,
// opción, clave, enunciado, explicación o cualquier texto del documento):
// su unidad del mapa, el aspecto que toca, el parche exacto con el valor
// que pidió y un destino estructural para la telemetría (sin contenido).
export type ModificacionDocente = { unidad: string; reactivo: number | null; aspecto: Aspecto | 'texto'; parche: Parche; destino: string }
// contexto: rango de SOLO LECTURA que la generación necesita (enunciado y
// opciones al corregir una clave o una explicación).
// solicitadas: partes de una zona de DEPENDENCIA que el docente pidió
// transformar (solo ahí se liberan las restricciones de la dependencia).
export type ZonaPorGenerar = Rango & { unidad: string; operacion: Operacion; aspecto: Aspecto | null; aspectos?: Aspecto[] | null; motivo: 'solicitada' | 'dependencia'; numero?: number; contexto?: Rango; solicitadas?: (Rango & { operacion: Operacion })[] }
export type PlanEdicion = {
  // Vista de UNA sección del documento (su numeración es única): todas las
  // coordenadas y números del plan son de esa vista; huella: la del
  // documento completo (la del plan es la de la vista).
  vista?: { inicio: number; fin: number; seccion: string; huella: string }
  huella: string
  // Revisión semántica sobre un material parcial (reactivos generados con su
  // número del documento): se conserva su numeración, no se exige 1..n.
  numeracionLibre?: boolean
  cambios: CambioSolicitado[]
  parches: ParcheEdicion[]
  generar: ZonaPorGenerar[]
  dependencias: string[]
  // Reactivos: cantidad final y número final de cada reactivo conservado.
  reactivos: { antes: number; despues: number; mapeo: [number, number][] } | null
  // Valor por reactivo (total final = valor × reactivos), si se conoce.
  valor: number | null
  // Racional exacto del valor por reactivo (desde la cifra escrita).
  valorQ?: Racional | null
  // Reactivos cuya clave se corrigió de forma determinista (alcance propio).
  corregidos: number[]
  // Normalización del alcance (fusiones por inclusión, sin contenido).
  fusiones: string[]
  // Dependencias que el docente mencionó y que el servidor resuelve como
  // consecuencias de la operación principal (sin regenerar esas unidades).
  mencionadas: string[]
  // Aspectos autorizados por reactivo (número FINAL); null = reactivo completo.
  permitidos: Record<number, Aspecto[] | null>
  // Corrección de defectos detectados (número FINAL): los SOLICITADOS (su
  // aspecto principal está autorizado) deben desaparecer; los previos no
  // autorizados se conservan como residuales; ninguno nuevo puede aparecer.
  defectos: { numero: number; solicitados: string[]; previos: string[] }[]
  // Opciones que el docente protegió (número FINAL → letras).
  protegidas: Record<number, string[]>
  // Reactivos con modificaciones explícitas del docente (número FINAL).
  delDocente?: number[]
  // Cambio de formato EXPLÍCITO del docente en la sustitución de UN reactivo
  // (número FINAL → formato pedido): solo ese reactivo puede dejar su formato
  // y la cantidad de opciones, y solo hacia el formato pedido.
  formatos?: Record<number, FormatoSolicitado>
  // El docente pidió expresamente respuestas, soluciones o la clave en esta
  // edición: los reactivos generados pueden incorporarlas aunque no las tuvieran.
  respuestasSolicitadas?: true
}
export type DecisionEdicion =
  | { via: 'completa' }
  | { via: 'anexo'; cantidad: number }
  | { via: 'aclaracion'; motivo: string; objetivos: string[] }
  | { via: 'documento_vigente'; motivo: string; datos?: Record<string, number> }
  | { via: 'parches'; plan: PlanEdicion }

const OPERACIONES: readonly Operacion[] = ['sustituir', 'reformular', 'ampliar', 'resumir', 'corregir', 'eliminar', 'mover', 'agregar', 'actualizar']
// Ajuste de una unidad cuyo contenido queda DETERMINADO por la operación
// principal (renumerar una parte, ajustar puntaje y escala); transformar
// (reformular, ampliar, resumir) es un cambio de contenido independiente.
const AJUSTE: readonly Operacion[] = ['actualizar', 'corregir', 'sustituir']
const TODOS_ASPECTOS: Aspecto[] = ['enunciado', 'opciones', 'clave', 'explicacion']
// Aspectos que necesita corregir cada defecto comprobado (auditoría). Los
// errores de operación dependen de lo que esté mal: si la respuesta también lo
// está, se corrigen respuesta y explicación; si no, solo la explicación.
const DEFECTO_OPCIONES = new Set(['opciones_equivalentes', 'multiples_correctas', 'sin_opcion_correcta', 'letras_repetidas', 'opcion_vacia', 'cantidad_opciones', 'bloque_duplicado', 'opcion_autocorregida', 'clave_sin_opcion'])
const DEFECTO_RESPUESTA = new Set(['clave_incorrecta', 'respuesta_incorrecta', 'respuesta_inconsistente_con_operacion'])
const DEFECTO_EXPLICACION = new Set(['operacion_incorrecta', 'procedimiento_incorrecto'])
// Recurso visual referido y ausente: se corrige en el enunciado (describirlo,
// pedir que se dibuje o remitir a un recurso externo).
const DEFECTO_ENUNCIADO = new Set(['recurso_ausente'])
// Aspectos necesarios para corregir los defectos; null si alguno no tiene
// categoría reconocida (nunca autoriza por sí solo el reactivo completo).
export function aspectosDeDefectos(defectos: string[]): Aspecto[] | null {
  const a = new Set<Aspecto>()
  for (const d of defectos) {
    if (DEFECTO_OPCIONES.has(d)) ['opciones', 'clave', 'explicacion'].forEach((x) => a.add(x as Aspecto))
    else if (DEFECTO_RESPUESTA.has(d)) ['clave', 'explicacion'].forEach((x) => a.add(x as Aspecto))
    else if (DEFECTO_EXPLICACION.has(d)) a.add('explicacion')
    else if (DEFECTO_ENUNCIADO.has(d)) a.add('enunciado')
    else return null
  }
  return TODOS_ASPECTOS.filter((x) => a.has(x))
}
// Aspecto principal de un defecto: si está autorizado, el defecto se considera
// SOLICITADO (debe desaparecer); si no, es previo y se conserva como residual.
const aspectoPrincipal = (d: string): Aspecto | null => (DEFECTO_OPCIONES.has(d) ? 'opciones' : DEFECTO_RESPUESTA.has(d) ? 'clave' : DEFECTO_EXPLICACION.has(d) ? 'explicacion' : DEFECTO_ENUNCIADO.has(d) ? 'enunciado' : null)
const NOMBRE_DEFECTO: Record<string, string> = { recurso_ausente: 'pide observar un recurso visual que el material no incluye', opciones_equivalentes: 'opciones equivalentes', multiples_correctas: 'varias respuestas correctas', sin_opcion_correcta: 'ninguna opción correcta', clave_incorrecta: 'respuesta marcada incorrecta', operacion_incorrecta: 'operación incorrecta en la explicación', procedimiento_incorrecto: 'procedimiento incorrecto', respuesta_incorrecta: 'respuesta incorrecta', respuesta_inconsistente_con_operacion: 'respuesta inconsistente con la operación', letras_repetidas: 'letras de opciones repetidas', opcion_vacia: 'opción vacía', cantidad_opciones: 'cantidad de opciones distinta', bloque_duplicado: 'bloque duplicado', denominador_cero: 'denominador cero', opcion_autocorregida: 'opción autocorregida', clave_sin_opcion: 'respuesta sin opción', texto_mezclado: 'texto con caracteres mezclados' }
export const nombreDefecto = (d: string) => NOMBRE_DEFECTO[d] ?? d.replace(/_/g, ' ')
const ASPECTOS: readonly Aspecto[] = ['enunciado', 'opciones', 'clave', 'explicacion']

// Número de cabecera de una zona de reactivo o de su clave agrupada
// («7.», «Pregunta 7 —», «___ 7)»): posición exacta, o null.
const CABEZA = /^(\s*(?:(?:_{2,}|\.{3,}|\(\s*\)|\[\s*\]|[☐□▢◻⬜])\s*)?(?:(?:pregunta|reactivo|ejercicio|problema)\s+)?)(\d{1,2})(?=\s*[—–\-.):]|\s)/i
export function cabezaDe(texto: string, z: Rango, numero: number): Rango | null {
  const m = texto.slice(z.inicio, z.fin).match(CABEZA)
  if (!m || Number(m[2]) !== numero) return null
  const inicio = z.inicio + m[1].length
  return { inicio, fin: inicio + m[2].length }
}

// Rango a quitar para eliminar una unidad sin dejar separadores sobrantes:
// desde el inicio de su renglón hasta el siguiente renglón con contenido; al
// final del documento, también los renglones vacíos previos.
function rangoEliminable(texto: string, u: Rango): Rango {
  let inicio = texto.lastIndexOf('\n', u.inicio - 1) + 1
  const finContenido = finDeContenido(texto, u)
  const salto = texto.indexOf('\n', finContenido)
  let fin = salto < 0 ? texto.length : salto + 1
  while (fin < texto.length) {
    const s = texto.indexOf('\n', fin)
    if (texto.slice(fin, s < 0 ? texto.length : s).trim()) break
    fin = s < 0 ? texto.length : s + 1
  }
  if (fin >= texto.length) {
    fin = texto.length
    while (inicio > 0 && !texto.slice(texto.lastIndexOf('\n', inicio - 2) + 1, inicio - 1).trim()) inicio = texto.lastIndexOf('\n', inicio - 2) + 1
    inicio = Math.max(0, inicio - 1)
  }
  return { inicio, fin }
}

// Referencias cruzadas a números de reactivo fuera de su cabecera («como en
// la pregunta 5», «preguntas 1 a 5», «(5 preguntas)» en un subtítulo).
function referenciasCruzadas(texto: string, mapa: MapaDocumento): { numeros: Set<number>; rangos: [number, number][]; conteoEnSubtitulo: boolean } {
  let t = textoNormal(texto)
  for (const u of mapa.unidades) for (const z of (u.tipo === 'reactivo' || u.tipo === 'clave') ? u.zonas ?? [] : []) {
    const c = cabezaDe(t, z, u.numero!)
    if (c) t = t.slice(0, z.inicio) + ' '.repeat(c.fin - z.inicio) + t.slice(c.fin)
  }
  const numeros = new Set<number>()
  const rangos: [number, number][] = []
  for (const m of t.matchAll(/\b(?:preguntas?|reactivos?|ejercicios?|problemas?|items?|incisos?)\s+(?:del?\s+)?(?:(?:la|el)\s+)?(\d{1,2})\s*(?:a|al|-|–|y)\s*(?:(?:la|el)\s+)?(\d{1,2})\b/g)) rangos.push([Number(m[1]), Number(m[2])])
  t = t.replace(/\b(?:preguntas?|reactivos?|ejercicios?|problemas?|items?|incisos?)\s+(?:del?\s+)?(?:(?:la|el)\s+)?\d{1,2}\s*(?:a|al|-|–|y)\s*(?:(?:la|el)\s+)?\d{1,2}\b/g, (x) => ' '.repeat(x.length))
  for (const m of t.matchAll(/\b(?:pregunta|reactivo|ejercicio|problema|item|inciso)\s+(?:n(?:o|um(?:ero)?)\.?\s*)?(\d{1,2})\b/g)) numeros.add(Number(m[1]))
  // (Título completo de cada parte, no su rótulo abreviado.)
  const conteoEnSubtitulo = mapa.unidades.some((u) => u.tipo === 'seccion' && u.rol === 'reactivos' && /\b\d{1,2}\s+(?:preguntas|reactivos|ejercicios|problemas|items)\b|\b(?:dos|tres|cuatro|cinco|seis|siete|ocho|nueve|diez|once|doce|trece|catorce|quince)\s+(?:preguntas|reactivos|ejercicios|problemas|items)\b/.test(t.slice(u.inicio, t.indexOf('\n', u.inicio) < 0 ? u.fin : t.indexOf('\n', u.inicio))))
  return { numeros, rangos, conteoEnSubtitulo }
}

const traslapan = (a: Rango, b: Rango) => a.inicio < b.fin && b.inicio < a.fin

// ---------- Normalización del alcance por inclusión estructural ----------
// Redundancia estructural ≠ conflicto. Antes de validar superposiciones, un
// cambio GENERATIVO cuyo objetivo está CONTENIDO en otro cambio generativo
// explícito se fusiona en el mayor (R7 + R7.clave → R7; S3 + S3.P1 → S3;
// R7 + R7 con aspecto → R7); los equivalentes se deduplican (R7.clave = R7
// con aspecto clave o explicación). Solo por inclusión en la jerarquía del
// mapa: unidades que comparten un padre (R3 y R5) nunca amplían el alcance.
// Eliminar o mover junto con otra operación sobre la misma unidad no se
// fusiona: sigue siendo un conflicto (aclaración). La instrucción completa
// del docente llega intacta a la generación.
const GENERATIVAS: readonly Operacion[] = ['sustituir', 'reformular', 'ampliar', 'resumir', 'corregir', 'actualizar']
type Pieza = { indice: number; operacion: Operacion; id: string; aspecto: Aspecto | null; aspectos: Aspecto[] | null; protegidas: string[] | null; destino: CambioSolicitado['destino']; cantidad: CambioSolicitado['cantidad'] }
export function normalizarAlcance(cambios: CambioSolicitado[], mapa: MapaDocumento): { cambios: CambioSolicitado[]; fusiones: string[] } {
  const porId = new Map(mapa.unidades.map((u) => [u.id, u]))
  const piezas: Pieza[] = cambios.flatMap((c, indice) => c.objetivo.map((id) => ({ indice, operacion: c.operacion, id, aspecto: c.aspectos?.length ? null : c.aspecto ?? null, aspectos: c.aspectos?.length ? [...c.aspectos] : null, protegidas: c.opciones_protegidas?.length ? [...c.opciones_protegidas] : null, destino: c.destino ?? null, cantidad: c.cantidad ?? null })))
  const ancestros = (id: string) => { const r: string[] = []; let u = porId.get(id); while (u?.padre) { r.push(u.padre); u = porId.get(u.padre) } return r }
  const reactivo = (p: Pieza) => { const u = porId.get(p.id); return u && (u.tipo === 'reactivo' || u.tipo === 'clave') ? u.numero! : null }
  // Zona de respuesta y explicación (Rk.clave, o Rk con aspecto clave/explicación).
  const esClave = (p: Pieza) => porId.get(p.id)?.tipo === 'clave' || (porId.get(p.id)?.tipo === 'reactivo' && (p.aspecto === 'clave' || p.aspecto === 'explicacion'))
  const nombre = (p: Pieza) => `${p.id}${p.aspecto ? `#${p.aspecto}` : p.aspectos ? `#${p.aspectos.join('+')}` : ''}`
  const contiene = (a: Pieza, b: Pieza): boolean => {
    const ua = porId.get(a.id)
    if (!ua) return false
    // Reactivo completo: contiene su clave y cualquier aspecto propio.
    if (ua.tipo === 'reactivo' && a.aspecto === null && !a.aspectos) return reactivo(b) === ua.numero && !(b.id === a.id && b.aspecto === null && !b.aspectos)
    // Zonas equivalentes de respuesta y explicación del mismo reactivo.
    if (esClave(a) && esClave(b)) return reactivo(a) === reactivo(b)
    // Sección o párrafo explícitos: contienen a sus descendientes.
    return a.aspecto === null && ancestros(b.id).includes(a.id)
  }
  const vivas = piezas.map(() => true)
  const fusiones: string[] = []
  for (let j = 0; j < piezas.length; j++) for (let i = 0; i < piezas.length; i++) {
    if (i === j || !vivas[i] || !vivas[j]) continue
    const a = piezas[i], b = piezas[j]
    const duplicada = a.operacion === b.operacion && a.id === b.id && a.aspecto === b.aspecto && i < j
    const fusionable = GENERATIVAS.includes(a.operacion) && GENERATIVAS.includes(b.operacion) && contiene(a, b) && (!contiene(b, a) || i < j)
    if (!duplicada && !fusionable) continue
    vivas[j] = false
    // Respuesta + explicación: la zona fusionada admite cambiar la respuesta.
    if (fusionable && esClave(a) && esClave(b) && (a.aspecto === 'clave' || b.aspecto === 'clave' || porId.get(b.id)?.tipo === 'clave')) a.aspecto = porId.get(a.id)?.tipo === 'reactivo' ? 'clave' : a.aspecto
    fusiones.push(`${nombre(b)}→${nombre(a)}`)
  }
  // Varios aspectos de UN mismo reactivo (o su clave) → una operación
  // lógica con el conjunto de aspectos; lo no incluido se conserva.
  const conjunto = (p: Pieza): Aspecto[] | null => p.aspectos ?? (p.aspecto ? [p.aspecto] : porId.get(p.id)?.tipo === 'clave' ? ['clave', 'explicacion'] : null)
  for (let i = 0; i < piezas.length; i++) for (let j = i + 1; j < piezas.length; j++) {
    const a = piezas[i], b = piezas[j]
    if (!vivas[i] || !vivas[j] || !GENERATIVAS.includes(a.operacion) || !GENERATIVAS.includes(b.operacion)) continue
    const ka = reactivo(a), kb = reactivo(b)
    const ca = conjunto(a), cb = conjunto(b)
    if (ka === null || ka !== kb || !ca || !cb) continue
    vivas[j] = false
    fusiones.push(`${nombre(b)}→${nombre(a)}`)
    if (b.protegidas) a.protegidas = [...new Set([...(a.protegidas ?? []), ...b.protegidas])]
    a.id = `R${ka}`
    a.aspecto = null
    a.aspectos = TODOS_ASPECTOS.filter((x) => ca.includes(x) || cb.includes(x))
    if (a.operacion !== b.operacion && b.operacion === 'corregir') a.operacion = 'corregir'
  }
  // Un cambio por (orden original, operación, aspectos, destino, cantidad).
  const grupos = new Map<string, CambioSolicitado>()
  piezas.forEach((p, k) => {
    if (!vivas[k]) return
    const clave = JSON.stringify([p.indice, p.operacion, p.aspecto, p.aspectos, p.protegidas, p.destino, p.cantidad])
    const g = grupos.get(clave)
    if (g) g.objetivo.push(p.id)
    else grupos.set(clave, { operacion: p.operacion, objetivo: [p.id], aspecto: p.aspecto, ...(p.aspectos ? { aspectos: p.aspectos } : {}), ...(p.protegidas ? { opciones_protegidas: p.protegidas } : {}), destino: p.destino, cantidad: p.cantidad })
  })
  return { cambios: [...grupos.values()], fusiones }
}
// Alcance en telemetría: solo operaciones e identificadores validados.
export const lineaAlcance = (cambios: CambioSolicitado[]) => cambios.map((c) => `${c.operacion}:${c.objetivo.join('+')}${c.aspectos?.length ? `#${c.aspectos.join('+')}` : c.aspecto ? `#${c.aspecto}` : ''}${c.destino?.antesDe ? `<${c.destino.antesDe}` : c.destino?.despuesDe ? `>${c.destino.despuesDe}` : ''}${c.cantidad ? `x${c.cantidad}` : ''}${c.total ? `=${c.total}` : ''}`).join('|') || '-'

// ---------- Operación principal, dependencias y conflictos ----------
// La envolvente de dependencias de cada operación PRINCIPAL (eliminar o mover
// reactivos) se calcula desde el documento canónico: sus claves, la parte que
// los contiene y la sección de claves (renumeración), las secciones de
// puntaje y escala y las que declaran cantidad o total (solo si cambia la
// cantidad). Cada cambio adicional se clasifica:
//   - dependencia mencionada: un AJUSTE (actualizar, corregir, sustituir)
//     sobre una unidad de la envolvente → la resuelve la operación principal;
//   - redundancia: eliminar la clave de un reactivo eliminado;
//   - modificación independiente: transformar (reformular, ampliar, resumir)
//     puntaje o escala, o el resto de una parte de la que se elimina un
//     reactivo → se ejecuta tal cual (sus zonas se combinan con las de la
//     dependencia);
//   - conflicto real: generar sobre un reactivo eliminado o movido, mover y
//     transformar su parte, «actualizar» sin una operación principal.
// «actualizar» es siempre consecuencia. «sustituir» o «corregir» sobre una
// unidad de la envolvente solo se absorbe si el docente pidió conservar
// explícitamente lo demás (entonces la única lectura coherente es el ajuste);
// sin esa señal no se puede distinguir de un cambio real de contenido →
// aclaración específica (dependencia_o_contenido).
function clasificarDependencias(cambios: CambioSolicitado[], mapa: MapaDocumento, texto: string, conservacion: boolean): { cambios: CambioSolicitado[]; mencionadas: string[] } | { motivo: string; objetivos: string[] } {
  const porId = new Map(mapa.unidades.map((u) => [u.id, u]))
  const reactivosDe = (id: string) => { const u = porId.get(id); if (!u) return []; if (u.tipo === 'reactivo') return [u.numero!]; if (u.tipo === 'seccion' && u.rol === 'reactivos') return mapa.unidades.filter((x) => x.tipo === 'reactivo' && x.padre === u.id).map((x) => x.numero!); return [] }
  const esPrincipal = (c: CambioSolicitado) => (c.operacion === 'eliminar' || c.operacion === 'mover') && c.objetivo.some((id) => reactivosDe(id).length)
  const principales = cambios.filter(esPrincipal)
  const eliminados = new Set(principales.filter((c) => c.operacion === 'eliminar').flatMap((c) => c.objetivo.flatMap(reactivosDe)))
  const movidos = new Set(principales.filter((c) => c.operacion === 'mover').flatMap((c) => c.objetivo.flatMap(reactivosDe)))
  const afectados = new Set([...eliminados, ...movidos])
  const contenedores = new Set(mapa.unidades.filter((u) => (u.tipo === 'seccion' && u.rol === 'claves') || (u.tipo === 'seccion' && u.rol === 'reactivos' && mapa.unidades.some((r) => r.tipo === 'reactivo' && r.padre === u.id && afectados.has(r.numero!)))).map((u) => u.id))
  const puntaje = new Set(eliminados.size ? mapa.unidades.filter((u) => u.tipo === 'seccion' && u.rol === 'puntaje').map((u) => u.id) : [])
  const refs = eliminados.size ? referenciasEstructurales(texto) : null
  const conReferencias = new Set(refs ? mapa.unidades.filter((u) => (u.tipo === 'seccion' || u.tipo === 'parrafo') && [...refs.cantidades, ...refs.totales].some((x) => x.inicio >= u.inicio && x.fin <= u.fin)).map((u) => u.id) : [])
  const conflicto = (id: string) => ({ motivo: 'objetivos_superpuestos', objetivos: [principales[0]?.objetivo[0] ?? id, id] })
  const salida: CambioSolicitado[] = []
  const mencionadas: string[] = []
  for (const c of cambios) {
    if (esPrincipal(c)) { salida.push(c); continue }
    const quedan: string[] = []
    for (const id of c.objetivo) {
      const u = porId.get(id)!
      const numero = u.tipo === 'reactivo' || u.tipo === 'clave' ? u.numero! : null
      const ajuste = AJUSTE.includes(c.operacion)
      // Ajuste de contenido ambiguo (sustituir/corregir) sin conservación explícita.
      const ambiguo = ajuste && c.operacion !== 'actualizar' && !conservacion
      if (numero !== null && afectados.has(numero)) {
        if (c.operacion === 'eliminar' && eliminados.has(numero)) { mencionadas.push(`${id}(redundante)`); continue }
        if (c.operacion === 'actualizar') { mencionadas.push(`${id}(renumeracion)`); continue }
        return conflicto(id)
      }
      if (numero !== null && principales.length && c.operacion === 'actualizar') { mencionadas.push(`${id}(renumeracion)`); continue }
      if (u.tipo === 'seccion' && contenedores.has(id) && principales.length) {
        if (ambiguo) return { motivo: 'dependencia_o_contenido', objetivos: [principales[0].objetivo[0], id] }
        if (ajuste) { mencionadas.push(`${id}(renumeracion)`); continue }
        // Transformar la parte de la que se elimina un reactivo: sus demás reactivos.
        if (u.rol === 'reactivos' && !movidos.size) { quedan.push(...mapa.unidades.filter((r) => r.tipo === 'reactivo' && r.padre === u.id && !eliminados.has(r.numero!)).map((r) => r.id)); continue }
        return conflicto(id)
      }
      if (u.tipo === 'seccion' && puntaje.has(id)) {
        if (ambiguo) return { motivo: 'dependencia_o_contenido', objetivos: [principales[0].objetivo[0], id] }
        if (ajuste) { mencionadas.push(`${id}(puntaje)`); continue }
        quedan.push(id)
        continue
      }
      if (conReferencias.has(id) && c.operacion === 'actualizar') { mencionadas.push(`${id}(referencias)`); continue }
      if (c.operacion === 'actualizar') return { motivo: 'actualizar_sin_dependencia', objetivos: [id] }
      quedan.push(id)
    }
    if (quedan.length) salida.push({ ...c, objetivo: [...new Set(quedan)] })
  }
  return { cambios: salida, mencionadas }
}
// Secciones que solo acompañan a una operación sobre el documento completo
// (puntaje, escala, claves, partes o referencias): su ajuste es consecuencia.
const esMencionGlobal = (c: CambioSolicitado, mapa: MapaDocumento, texto: string) => {
  if (!AJUSTE.includes(c.operacion)) return false
  const refs = referenciasEstructurales(texto)
  return c.objetivo.every((id) => { const u = mapa.unidades.find((x) => x.id === id); return !!u && ((u.tipo === 'seccion' && (u.rol === 'puntaje' || u.rol === 'claves' || u.rol === 'reactivos')) || (!!refs && [...refs.cantidades, ...refs.totales].some((x) => x.inicio >= u.inicio && x.fin <= u.fin))) })
}
// Puntaje pedido contra el canónico (valor × reactivos finales), para
// CUALQUIER ruta de ampliación o edición (también el anexo): la petición
// leída por concepto (solicitudDePuntaje) y los totales de Nivel0 solo como
// corroboración (resolverSolicitudPuntaje). Una escala de calificación nunca
// se compara con el puntaje bruto.
export const totalDeAmpliacion = (texto: string, cantidad: number, cambios: CambioSolicitado[], solicitud?: SolicitudPuntaje | null, mensaje?: string) => { const n = mapaDelDocumento(texto).reactivos; return totalIncompatible(texto, cambios, n, n + cantidad, solicitud, mensaje) }
const SIN_SOLICITUD: SolicitudPuntaje = { valor: null, bruto: null, escala: null, porcentaje: false, ambiguo: null, conflicto: false, cifras: [] }
// Resolución de la petición sobre el documento vigente con m reactivos finales.
export function resolucionDePuntaje(texto: string, n: number, m: number, cambios: CambioSolicitado[], solicitud?: SolicitudPuntaje | null, mensaje?: string) {
  const nivel0 = [...new Set(cambios.map((c) => c.total).filter((t): t is number => typeof t === 'number'))]
  const deps = dependenciasDePuntaje(texto, n, m)
  const valorDoc = 'motivo' in deps ? null : deps.valorQ
  const modelo = modeloDePuntaje(texto, n)
  return { nivel0, resolucion: resolverSolicitudPuntaje(solicitud ?? SIN_SOLICITUD, { valor: valorDoc, escala: modelo?.escala?.maximo.q ?? null, reactivos: m, nivel0, mensaje }), porcentaje: !!modelo?.escala?.porcentaje }
}
// Línea canónica del puntaje para el generador de una ampliación.
export function lineaPuntajeDeAmpliacion(texto: string, cantidad: number, cambios: CambioSolicitado[], solicitud?: SolicitudPuntaje | null, mensaje?: string): string | null {
  const n = mapaDelDocumento(texto).reactivos
  const { resolucion: r, porcentaje } = resolucionDePuntaje(texto, n, n + cantidad, cambios, solicitud, mensaje)
  return r.estado === 'compatible' ? lineaPuntajeCanonico({ reactivos: n + cantidad, valor: r.valor?.q ?? null, bruto: r.bruto?.q ?? null, escala: r.escala?.q ?? null, porcentaje: r.porcentaje || porcentaje, separador: separadorDecimal(texto) }) : null
}
function totalIncompatible(texto: string, cambios: CambioSolicitado[], n: number, m: number, solicitud?: SolicitudPuntaje | null, mensaje?: string): DecisionEdicion | null {
  const s = solicitud ?? null
  if (!cambios.some((c) => typeof c.total === 'number') && !s?.bruto && !s?.ambiguo && !s?.valor && !s?.conflicto) return null
  // El total VIGENTE citado como origen («el total de 10 puntos debe bajar»)
  // no es una petición cuando cambia la cantidad de reactivos.
  const depsVigente = dependenciasDePuntaje(texto, n, n)
  const vigente = 'motivo' in depsVigente || !depsVigente.valorQ ? null : productoRacional(depsVigente.valorQ, n)
  const sinOrigen = s && vigente && n !== m && !s.pedidoExplicito ? { ...s, bruto: s.bruto && iguales_(s.bruto, vigente) ? null : s.bruto, ambiguo: s.ambiguo && iguales_(s.ambiguo, vigente) ? null : s.ambiguo } : s
  const { resolucion: r } = resolucionDePuntaje(texto, n, m, cambios, sinOrigen, mensaje)
  return decisionDePuntaje(r, m)
}
// Decisión (aviso o aclaración, sin generar) de una resolución no compatible.
export function decisionDePuntaje(r: ResolucionPuntaje, m: number): DecisionEdicion | null {
  const num = (x: Racional | null) => (x ? valorDeRacional(x) : 0)
  if (r.estado === 'compatible') return null
  // Total pedido sin un valor comprobable en el documento.
  if (r.motivo !== 'cifras_multiples' && !r.valor) return { via: 'documento_vigente', motivo: 'total_no_comprobable', datos: { pedido: num(r.pedido) } }
  const datos = { pedido: num(r.pedido), calculado: num(r.calculado), reactivos: m, valor: num(r.valor) }
  if (r.estado === 'contradiccion') return { via: 'documento_vigente', motivo: 'total_incompatible', datos }
  return { via: 'documento_vigente', motivo: r.motivo === 'sobre_ambiguo' ? 'puntaje_ambiguo' : r.motivo === 'cifras_multiples' ? 'puntaje_cifras_multiples' : 'total_requiere_aclaracion', datos }
}
// Material NUEVO: sin documento, la solicitud del docente da lo explícito
// (valor, bruto, escala) y la cantidad de reactivos pedida (si el lector
// estructural del mensaje encuentra UNA); solo se deriva lo calculable (bruto
// = valor × cantidad). Contradicción o ambigüedad real → decisión antes de
// generar; si no, la línea canónica para el generador.
export function puntajeDeMaterialNuevo(mensaje: string, solicitud: SolicitudPuntaje): { linea: string | null; decision: DecisionEdicion | null; reactivos: number | null } {
  if (!solicitud.cifras.length && !solicitud.porcentaje) return { linea: null, decision: null, reactivos: null }
  const cantidades = [...new Set(referenciasEstructurales(mensaje)?.cantidades.map((c) => c.valor) ?? [])]
  const n = cantidades.length === 1 && cantidades[0] > 0 ? cantidades[0] : null
  if (solicitud.conflicto) return { linea: null, decision: { via: 'documento_vigente', motivo: 'puntaje_cifras_multiples' }, reactivos: n }
  if (n === null) return { linea: lineaPuntajeCanonico({ reactivos: null, valor: solicitud.valor, bruto: solicitud.bruto, escala: solicitud.escala, porcentaje: solicitud.porcentaje }), decision: null, reactivos: null }
  const r = resolverSolicitudPuntaje(solicitud, { valor: null, escala: null, reactivos: n, mensaje })
  if (r.estado !== 'compatible') return { linea: null, decision: decisionDePuntaje(r, n), reactivos: n }
  return { linea: lineaPuntajeCanonico({ reactivos: n, valor: r.valor?.q ?? null, bruto: r.bruto?.q ?? null, escala: r.escala?.q ?? null, porcentaje: r.porcentaje }), decision: null, reactivos: n }
}

// opciones: señales del pedido calculadas por el servidor (sin IA):
// conservación explícita y totales que el lector encuentra en el mensaje.
// porZonas: la revisión semántica (la reparación determinista ya se intentó):
// siempre zonas por generar, sin los atajos deterministas de corrección.
// Edición sobre UNA sección cuya numeración se repite en otra: el mismo
// planificador en la vista de esa sección (allí cada número identifica un solo
// reactivo); el plan conserva la vista y el ensamblado vuelve a coordenadas del
// documento. Falla cerrada si el alcance cruza secciones, si cambia la
// cantidad de preguntas (puntaje y escala del documento quedarían fuera de la
// vista), si las respuestas viven en otra sección o si hay modificaciones
// explícitas del docente fuera de la vista.
function planificarEnVista(texto: string, mapa: MapaDocumento, alcance: AlcanceEdicion, cambios: CambioSolicitado[], ids: string[], opciones: OpcionesPlan): DecisionEdicion {
  const aclarar = (motivo: string, objetivos: string[] = []): DecisionEdicion => ({ via: 'aclaracion', motivo, objetivos })
  const leidos = ids.map((id) => leerIdReactivo(id))
  const secciones = new Set(leidos.map((l) => l?.seccion ?? null))
  if (leidos.some((l) => !l?.seccion) || secciones.size !== 1) return aclarar('alcance_entre_secciones', ids)
  const porId = new Map(mapa.unidades.map((u) => [u.id, u]))
  const inexistentes = [...new Set(ids.filter((id) => !porId.has(id)))]
  if (inexistentes.length) return aclarar('objetivo_inexistente', inexistentes)
  if (cambios.some((c) => c.operacion === 'eliminar' || c.operacion === 'agregar' || c.operacion === 'actualizar')) return aclarar('operacion_por_seccion_no_disponible', ids)
  const seccion = porId.get([...secciones][0]!)
  if (!seccion || seccion.tipo !== 'seccion' || seccion.rol !== 'reactivos') return aclarar('objetivo_inexistente', ids)
  if (mapa.unidades.some((u) => u.tipo === 'reactivo' && u.padre === seccion.id && (u.zonas?.length ?? 1) > 1)) return { via: 'documento_vigente', motivo: 'claves_fuera_de_la_seccion' }
  const vista = { inicio: seccion.inicio, fin: seccion.fin }
  const modificaciones = opciones.modificaciones ?? []
  if (modificaciones.some((m) => m.parche.inicio < vista.inicio || m.parche.fin > vista.fin)) return aclarar('alcance_entre_secciones', ids)
  const parcial = texto.slice(vista.inicio, vista.fin)
  const enVista = (id: string) => idEnVista(id) ?? id
  const traducido: AlcanceEdicion = { ...alcance, cambios: cambios.map((c) => ({ ...c, objetivo: c.objetivo.map(enVista), ...(c.destino ? { destino: { ...c.destino, ...(c.destino.antesDe ? { antesDe: enVista(c.destino.antesDe) } : {}), ...(c.destino.despuesDe ? { despuesDe: enVista(c.destino.despuesDe) } : {}) } } : {}) })) }
  const d = planificarEdicion(parcial, traducido, null, { ...opciones, modificaciones: modificaciones.map((m) => ({ ...m, unidad: enVista(m.unidad), parche: { ...m.parche, inicio: m.parche.inicio - vista.inicio, fin: m.parche.fin - vista.inicio } })) })
  const aDocumento = (id: string) => { const l = leerIdReactivo(id); return l ? idDeReactivo(l.numero, seccion.id, l.clave) : id }
  if (d.via === 'aclaracion') return { ...d, objetivos: d.objetivos.map(aDocumento) }
  if (d.via !== 'parches') return d.via === 'documento_vigente' ? d : aclarar('operacion_por_seccion_no_disponible', ids)
  return { via: 'parches', plan: { ...d.plan, vista: { ...vista, seccion: seccion.id, huella: mapa.huella } } }
}
// Texto sobre el que se planificó (la vista de su sección, o el documento).
export const textoDeVista = (texto: string, plan: Pick<PlanEdicion, 'vista'>): string => plan.vista ? texto.slice(plan.vista.inicio, plan.vista.fin) : texto
export type OpcionesPlan = { conservacionExplicita?: boolean; solicitudPuntaje?: SolicitudPuntaje | null; mensaje?: string; porZonas?: boolean; modificaciones?: ModificacionDocente[] }
export function planificarEdicion(texto: string, alcance: AlcanceEdicion, huellaEsperada: string | null = null, opciones: OpcionesPlan = {}): DecisionEdicion {
  const mapa = mapaDelDocumento(texto)
  const aclarar = (motivo: string, objetivos: string[] = []): DecisionEdicion => ({ via: 'aclaracion', motivo, objetivos })
  const vigente = (motivo: string): DecisionEdicion => ({ via: 'documento_vigente', motivo })
  if (huellaEsperada !== null && huellaEsperada !== mapa.huella) return vigente('snapshot')
  const recibidos = Array.isArray(alcance?.cambios) ? alcance.cambios : []
  if (!recibidos.length || recibidos.some((c) => !c || !OPERACIONES.includes(c.operacion) || !Array.isArray(c.objetivo) || !c.objetivo.length)) return aclarar('sin_objetivo')
  // Identificadores por sección (S<k>.R<n>): el número se repite en otra
  // sección; la edición se planifica en la vista de esa sección.
  const idsDelAlcance = recibidos.flatMap((c) => [...c.objetivo, ...(c.destino?.antesDe ? [c.destino.antesDe] : []), ...(c.destino?.despuesDe ? [c.destino.despuesDe] : [])])
  if (idsDelAlcance.some((id) => leerIdReactivo(id)?.seccion)) return planificarEnVista(texto, mapa, alcance, recibidos, idsDelAlcance, opciones)
  // R<n> cuyo número tiene varias preguntas (una por sección): ambiguo.
  for (const id of idsDelAlcance) {
    const l = leerIdReactivo(id)
    const varias = l && !mapa.unidades.some((u) => u.id === id) ? mapa.unidades.filter((u) => u.tipo === (l.clave ? 'clave' : 'reactivo') && u.numero === l.numero) : []
    if (varias.length > 1) return aclarar('identificador_ambiguo', varias.map((u) => u.id))
  }
  let cambios = recibidos
  let fusiones: string[] = []
  // Global: UN cambio sobre el documento completo; las demás menciones solo
  // pueden ser consecuencias (puntaje, escala, claves, partes o referencias).
  const globales = cambios.filter((c) => c.objetivo.includes('documento'))
  if (globales.length) {
    const g = globales[0]
    const resto = cambios.filter((c) => c !== g)
    if (globales.length !== 1 || g.objetivo.length !== 1 || !resto.every((c) => esMencionGlobal(c, mapa, texto))) return aclarar('alcance_mixto', ['documento'])
    // Agregar preguntas (con cantidad) → anexo; agregar otra cosa al
    // documento (una conclusión, una sección) → edición completa.
    if (g.operacion === 'agregar' && g.cantidad && g.cantidad > 0) return totalIncompatible(texto, cambios, mapa.reactivos, mapa.reactivos + g.cantidad, opciones.solicitudPuntaje, opciones.mensaje) ?? { via: 'anexo', cantidad: g.cantidad }
    return { via: 'completa' }
  }
  const porId = new Map(mapa.unidades.map((u) => [u.id, u]))
  const inexistentes = [...new Set(cambios.flatMap((c) => [...c.objetivo, ...(c.destino?.antesDe ? [c.destino.antesDe] : []), ...(c.destino?.despuesDe ? [c.destino.despuesDe] : [])]))].filter((id) => !porId.has(id))
  if (inexistentes.length) return aclarar('objetivo_inexistente', inexistentes)
  ;({ cambios, fusiones } = normalizarAlcance(recibidos, mapa))
  const clasificados = clasificarDependencias(cambios, mapa, texto, !!opciones.conservacionExplicita)
  if ('motivo' in clasificados) return aclarar(clasificados.motivo, clasificados.objetivos)
  cambios = clasificados.cambios
  const mencionadas = clasificados.mencionadas
  if (!cambios.length) return aclarar('sin_objetivo')
  const objetivos = cambios.flatMap((c) => c.objetivo.map((id) => porId.get(id)!))
  // Cada unidad en un solo cambio y sin superponerse con otra (R7 y R7.clave,
  // S4 y un reactivo de S4): el alcance sería ambiguo.
  for (let i = 0; i < objetivos.length; i++) for (let j = i + 1; j < objetivos.length; j++) {
    const a = objetivos[i], b = objetivos[j]
    const za = a.zonas ?? [a], zb = b.zonas ?? [b]
    if (a.id === b.id || za.some((x) => zb.some((y) => traslapan(x, y))) || (b.padre === a.id) || (a.padre === b.id) || traslapan(a, b)) return aclarar('objetivos_superpuestos', [a.id, b.id])
  }
  for (const c of cambios) {
    if ((c.aspecto != null || c.aspectos?.length) && ((c.aspecto != null && !ASPECTOS.includes(c.aspecto)) || c.aspectos?.some((x) => !ASPECTOS.includes(x)) || c.objetivo.some((id) => porId.get(id)!.tipo !== 'reactivo'))) return aclarar('aspecto_no_aplicable', c.objetivo)
    if (c.operacion === 'mover') {
      const destino = c.destino?.antesDe ?? c.destino?.despuesDe
      if (c.objetivo.length !== 1 || !destino || (c.destino?.antesDe && c.destino?.despuesDe)) return aclarar('destino_no_indicado', c.objetivo)
      const o = porId.get(c.objetivo[0])!, d = porId.get(destino)!
      if (o.tipo !== d.tipo || (o.tipo !== 'reactivo' && o.tipo !== 'parrafo') || o.id === d.id) return aclarar('destino_no_aplicable', [o.id, d.id])
    }
  }
  if (objetivos.some((u) => u.tipo === 'reactivo' || u.tipo === 'clave' || u.rol === 'reactivos') && !mapa.confiable && !(opciones.porZonas && mapa.motivo === 'numeracion')) return vigente(`estructura_no_confiable:${mapa.motivo ?? '-'}`)

  // Rúbricas: criterios, niveles y escala dependen entre sí (fase 3); eliminar
  // o mover partes cambiaría su total sin poder comprobarlo.
  if (cambios.some((c) => c.operacion === 'eliminar' || c.operacion === 'mover') && coherenciaDelMaterial(texto, 0).rubrica) return vigente('rubrica_sin_dependencias')
  const e = estructuraDe(texto)
  const parches: ParcheEdicion[] = []
  const generar: ZonaPorGenerar[] = []
  const dependencias = new Set<string>()
  const eliminar = new Set<number>()
  const corregidos: number[] = []
  // Por número ORIGINAL; se trasladan a la numeración final al terminar.
  const permitidos = new Map<number, Aspecto[] | null>()
  const defectosObjetivo = new Map<number, { solicitados: string[]; previos: string[] }>()
  const protegidas = new Map<number, string[]>()
  const quitarRangos: { rango: Rango; unidad: string }[] = []
  let permutacion: { desde: number; hasta: number; orden: number[]; padre: string } | null = null
  let permutacionParrafos: { slots: Unidad[]; orden: Unidad[] } | null = null
  // Zonas por generar de una unidad (rangos exactos del snapshot). null si
  // la unidad no admite una generación parcial segura.
  const porGenerar = (u: Unidad, c: CambioSolicitado, forzados: Aspecto[] | null = null): string | null => {
    // Conjunto de aspectos autorizados (null = la unidad completa). Transformar
    // el formato del ejercicio abarca la unidad completa, aunque el alcance
    // nombre un solo aspecto (convertirlo en tabla reemplaza también sus renglones).
    const conjunto: Aspecto[] | null = u.tipo === 'reactivo' && u.numero === transformado ? null : forzados ?? (c.aspectos?.length ? c.aspectos : c.aspecto ? [c.aspecto] : null)
    const aspecto: Aspecto | null = conjunto ? (conjunto.every((x) => x === 'clave' || x === 'explicacion') ? (conjunto.includes('clave') ? 'clave' : 'explicacion') : conjunto.length === 1 ? conjunto[0] : null) : null
    const zona = (r: Rango, unidad: string, extra: Partial<ZonaPorGenerar> = {}) => generar.push({ inicio: r.inicio, fin: r.fin, unidad, operacion: c.operacion, aspecto, ...(conjunto ? { aspectos: conjunto } : {}), motivo: 'solicitada', ...extra })
    if (u.tipo === 'clave') return porGenerar(porId.get(`R${u.numero}`)!, c, conjunto ?? ['clave', 'explicacion'])
    if (u.tipo === 'reactivo') {
      const zs = u.zonas!
      // Edición limitada a aspectos: su tramo leído; la unidad completa: su tramo completo.
      const base = conjunto ? u.nucleo ?? zs[0] : zs[0]
      const r = e.reactivos.find((x) => x.numero === u.numero)!
      permitidos.set(u.numero!, conjunto)
      if (c.opciones_protegidas?.length) protegidas.set(u.numero!, c.opciones_protegidas)
      if (conjunto && conjunto.every((x) => x === 'clave' || x === 'explicacion')) {
        // Clave y explicación se generan juntas, con el enunciado y las
        // opciones como contexto de solo lectura.
        if (mapa.modoClaves === 'agrupada' && zs.length === 2) { zona(zs[1], `R${u.numero}.clave`, { numero: u.numero, contexto: zs[0] }); return null }
        const clave = r.claves.find((x) => x.seccion === 'respuesta')
        if (!clave || zs.length !== 1) return 'sin_clave'
        const inicio = texto.lastIndexOf('\n', clave.inicio - 1) + 1
        zona({ inicio, fin: base.fin }, `R${u.numero}.clave`, { numero: u.numero, contexto: { inicio: base.inicio, fin: finDeContenido(texto, { inicio: base.inicio, fin: inicio }) } })
        return null
      }
      zona(base, `R${u.numero}`, { numero: u.numero })
      if (zs.length === 2) zona(zs[1], `R${u.numero}.clave`, { numero: u.numero })
      return null
    }
    if (u.tipo === 'parrafo') { zona(u, u.id); return null }
    // Sección: una parte de reactivos son sus reactivos; claves no admite
    // una generación parcial; las demás, su contenido (el título se conserva).
    if (u.rol === 'reactivos') {
      if (c.operacion === 'agregar') return 'agregar_en_medio'
      for (const x of mapa.unidades.filter((y) => y.tipo === 'reactivo' && y.padre === u.id)) { const m = porGenerar(x, c); if (m) return m }
      return null
    }
    if (u.rol === 'claves') return 'alcance_no_soportado'
    const conTitulo = esTituloDeSeccion(texto.slice(u.inicio, texto.indexOf('\n', u.inicio) < 0 ? u.fin : texto.indexOf('\n', u.inicio)))
    const cuerpo = conTitulo ? texto.indexOf('\n', u.inicio) + 1 : u.inicio
    if (!conTitulo) { zona(u, u.id); return null }
    const inicio = cuerpo + (texto.slice(cuerpo, u.fin).length - texto.slice(cuerpo, u.fin).trimStart().length)
    if (cuerpo <= 0 || inicio >= u.fin) return 'seccion_sin_contenido'
    zona({ inicio, fin: u.fin }, u.id)
    return null
  }

  // Formato pedido de forma explícita para la sustitución o transformación de
  // UN solo reactivo («cambia el ejercicio 2 por uno de completar una tabla»,
  // «convierte el ejercicio 2 en una tabla»): la autorización queda limitada a
  // ese reactivo y a ese formato, y abarca su unidad completa.
  const pedido = opciones.mensaje ? formatoSolicitado(opciones.mensaje) : null
  const sustituidos = [...new Set(cambios.filter((c) => c.operacion === 'sustituir' || c.operacion === 'reformular').flatMap((c) => c.objetivo).filter(esIdReactivo).map((o) => leerIdReactivo(o)!.numero))]
  const transformado = pedido && sustituidos.length === 1 && !(opciones.modificaciones ?? []).some((x) => x.unidad === `R${sustituidos[0]}`) ? sustituidos[0] : null
  const delDocente: number[] = []
  for (const c of cambios) {
    for (const id of c.objetivo) {
      const u = porId.get(id)!
      // Modificación EXPLÍCITA del docente sobre esta unidad: su valor exacto
      // como parche determinista. Prevalece sobre cualquier reparación o
      // generación (no se ejecutan sobre ella); los defectos que deje quedan
      // como residuales visibles del resultado final, nunca como rechazo.
      const propias = (opciones.modificaciones ?? []).filter((x) => x.unidad === id)
      if (propias.length) {
        propias.forEach((x) => parches.push({ ...x.parche, origen: 'solicitado', unidad: id }))
        if (u.tipo === 'reactivo' && u.numero) {
          const aspectos = propias.map((x) => x.aspecto).filter((x): x is Aspecto => x !== 'texto')
          permitidos.set(u.numero, [...new Set([...(permitidos.get(u.numero) ?? []), ...aspectos])])
          delDocente.push(u.numero)
        }
        continue
      }
      if (c.operacion === 'eliminar') {
        if (u.tipo === 'reactivo') eliminar.add(u.numero!)
        else if (u.tipo === 'clave') return vigente('dependencia_no_eliminable')
        else if (u.tipo === 'seccion' && u.rol === 'reactivos') {
          // Una parte completa: sus reactivos (con sus claves) y su título.
          const propios = mapa.unidades.filter((x) => x.tipo === 'reactivo' && x.padre === u.id)
          if (mapa.modoClaves === 'agrupada' && e.secciones.some((s) => s.tipo === 'claves' && s.subtitulos.length)) return vigente('subtitulos_en_claves')
          if (texto.slice(u.inicio, propios[0]?.inicio ?? u.fin).trim().split('\n').length > 1) return vigente('texto_en_seccion')
          propios.forEach((x) => eliminar.add(x.numero!))
          quitarRangos.push({ rango: { inicio: u.inicio, fin: propios[0] ? texto.lastIndexOf('\n', propios[0].inicio - 1) + 1 : u.fin }, unidad: u.id })
        }
        else if (u.tipo === 'seccion' && (u.rol === 'claves' || u.rol === 'puntaje')) return vigente('dependencia_no_eliminable')
        else quitarRangos.push({ rango: rangoEliminable(texto, u), unidad: u.id })
      }
      else if (c.operacion === 'mover') {
        const d = porId.get(c.destino!.antesDe ?? c.destino!.despuesDe!)!
        if (u.padre !== d.padre) return vigente('mover_entre_secciones')
        if (u.tipo === 'reactivo') {
          const k = u.numero!, j = d.numero!
          const antes = !!c.destino!.antesDe
          const pos = antes ? (j > k ? j - 1 : j) : (j > k ? j : j + 1)
          if (pos === k) return vigente('sin_cambios')
          const desde = Math.min(k, pos), hasta = Math.max(k, pos)
          const orden = Array.from({ length: hasta - desde + 1 }, (_, i) => desde + i).filter((x) => x !== k)
          orden.splice(pos - desde, 0, k)
          permutacion = { desde, hasta, orden, padre: u.padre! }
        } else {
          const hermanos = mapa.unidades.filter((x) => x.tipo === 'parrafo' && x.padre === u.padre)
          const ki = hermanos.findIndex((x) => x.id === u.id), ji = hermanos.findIndex((x) => x.id === d.id)
          const pos = c.destino!.antesDe ? (ji > ki ? ji - 1 : ji) : (ji > ki ? ji : ji + 1)
          if (pos === ki) return vigente('sin_cambios')
          const desde = Math.min(ki, pos), hasta = Math.max(ki, pos)
          const slots = hermanos.slice(desde, hasta + 1)
          const orden = slots.filter((x) => x.id !== u.id)
          orden.splice(pos - desde, 0, u)
          permutacionParrafos = { slots, orden }
        }
      }
      else if (c.operacion === 'corregir' && (u.tipo === 'clave' || u.tipo === 'reactivo')) {
        // Corregir un reactivo: los aspectos explícitos del docente mandan;
        // si no los dio, los determina el defecto COMPROBADO en el snapshot
        // vigente (auditoría); sin defecto conocido, la respuesta (como
        // siempre). Primero lo determinista y seguro (V3-A de la clave; V3-B
        // programática de las opciones); si no basta, una zona por generar.
        const k = u.numero!
        const r = e.reactivos.find((x) => x.numero === k)!
        const defectosK = mapa.defectos.filter((x) => x.reactivo === k).map((x) => x.defecto as string)
        const explicitos = c.aspectos?.length ? c.aspectos : c.aspecto ? [c.aspecto] : u.tipo === 'clave' ? ['clave', 'explicacion'] as Aspecto[] : null
        // Sin aspectos explícitos, un defecto sin categoría reconocida no
        // autoriza nada: aclaración (nunca el reactivo completo).
        const derivados = defectosK.length ? aspectosDeDefectos(defectosK) : ['clave'] as Aspecto[]
        if (!explicitos && !derivados) return aclarar('defecto_sin_alcance', [`R${k}`])
        const conjunto: Aspecto[] = explicitos ?? derivados!
        const protegidasK = c.opciones_protegidas ?? []
        if (protegidasK.some((l) => !r.opciones.has(l))) return aclarar('opcion_protegida_inexistente', [`R${k}`])
        if (protegidasK.length) protegidas.set(k, protegidasK)
        // Solicitados: defectos cuyo aspecto principal está autorizado.
        // (Revisión semántica: la completitud la decide su propia clasificación,
        // que admite mejoras parciales; aquí solo se exige que no haya defectos nuevos.)
        const solicitados = opciones.porZonas ? [] : defectosK.filter((d) => { const a = aspectoPrincipal(d); return !!a && conjunto.includes(a) })
        if (defectosK.length) defectosObjetivo.set(k, { solicitados, previos: defectosK })
        // Restricciones incompatibles con el defecto: todas las opciones
        // equivalentes están protegidas (o son la respuesta que no se puede cambiar).
        if (solicitados.includes('opciones_equivalentes')) {
          const fijas = new Set([...protegidasK, ...(conjunto.includes('clave') ? [] : r.claves.map((x) => x.letra).filter((l): l is string => !!l))])
          const grupos = [...r.opciones].map(([l, o]) => ({ l, v: racional(o.texto.trim()) })).filter((x) => x.v)
          const iguales = grupos.filter((x) => grupos.some((y) => y.l !== x.l && iguales_(x.v!, y.v!)))
          if (iguales.length && iguales.every((x) => fijas.has(x.l))) return aclarar('restricciones_incompatibles', [`R${k}`])
        }
        const respetaProtegidas = (candidato: Parche[]) => { if (!protegidasK.length) return true; const t = aplicarParches(texto, candidato); const rn = estructuraDe(t).reactivos.find((x) => x.numero === k); return !!rn && protegidasK.every((l) => rn.opciones.get(l)?.texto.trim() === r.opciones.get(l)!.texto.trim()) }
        const soloRespuesta = conjunto.every((x) => x === 'clave' || x === 'explicacion') && conjunto.includes('clave')
        const propios = soloRespuesta && !opciones.porZonas ? clavesCorregidas(texto, r) : null
        if (propios) { propios.forEach((p) => parches.push({ ...p, origen: 'solicitado', unidad: id })); corregidos.push(k); permitidos.set(k, ['clave']); continue }
        const reparables = solicitados.filter((d): d is DefectoReparable => ['multiples_correctas', 'opciones_equivalentes', 'sin_opcion_correcta'].includes(d))
        const programatica = reparables.length && conjunto.includes('opciones') && !opciones.porZonas ? reparacionProgramatica(texto, k, reparables) : null
        if (programatica && respetaProtegidas(programatica)) { programatica.forEach((p) => parches.push({ ...p, origen: 'solicitado', unidad: id })); permitidos.set(k, conjunto); continue }
        const m = porGenerar(porId.get(`R${k}`)!, c, conjunto)
        if (m) return vigente(m)
      }
      else { const m = porGenerar(u, c); if (m) return vigente(m) }
    }
  }
  if (permutacion && eliminar.size) return aclarar('operaciones_combinadas', cambios.flatMap((c) => c.objetivo))

  // Paragraphs/sections removed directly.
  for (const q of quitarRangos) parches.push({ ...q.rango, texto: '', origen: 'solicitado', unidad: q.unidad })
  if (permutacionParrafos) {
    const { slots, orden } = permutacionParrafos
    slots.forEach((s, i) => parches.push({ inicio: s.inicio, fin: s.fin, texto: texto.slice(orden[i].inicio, orden[i].fin), origen: 'solicitado', unidad: orden[i].id }))
  }

  let reactivos: PlanEdicion['reactivos'] = null
  let valor: number | null = null
  let valorQ: Racional | null = null
  if (eliminar.size || permutacion) {
    const n = mapa.reactivos
    const reactivosMapa = mapa.unidades.filter((u) => u.tipo === 'reactivo')
    const cruzadas = referenciasCruzadas(texto, mapa)
    const afectadoDesde = eliminar.size ? Math.min(...eliminar) : permutacion!.desde
    const afectadoHasta = eliminar.size ? n : permutacion!.hasta
    const afectado = (x: number) => x >= afectadoDesde && x <= afectadoHasta
    if ([...cruzadas.numeros].some(afectado) || cruzadas.rangos.some(([a, b]) => Math.max(a, b) >= afectadoDesde && Math.min(a, b) <= afectadoHasta)) return vigente('referencias_cruzadas')
    let mapeo: [number, number][]
    if (eliminar.size) {
      if (eliminar.size >= n) return vigente('sin_reactivos')
      if (cruzadas.conteoEnSubtitulo) return vigente('cantidad_en_subtitulo')
      // Una sección de reactivos no puede quedar vacía si no se eliminó completa.
      for (const s of mapa.unidades.filter((u) => u.tipo === 'seccion' && u.rol === 'reactivos')) {
        const propios = reactivosMapa.filter((x) => x.padre === s.id)
        if (propios.length && propios.every((x) => eliminar.has(x.numero!)) && !quitarRangos.some((q) => q.unidad === s.id)) return vigente('seccion_vacia')
      }
      mapeo = reactivosMapa.filter((x) => !eliminar.has(x.numero!)).map((x, i) => [x.numero!, i + 1])
      for (const x of reactivosMapa.filter((x) => eliminar.has(x.numero!))) for (const z of x.zonas!) {
        // Un reactivo dentro de una parte eliminada ya está cubierto por su sección.
        const r = rangoEliminable(texto, z)
        parches.push({ ...r, texto: '', origen: 'solicitado', unidad: x.id })
      }
    } else {
      const p = permutacion!
      const enRango = reactivosMapa.filter((x) => x.numero! >= p.desde && x.numero! <= p.hasta)
      if (enRango.some((x) => x.padre !== p.padre)) return vigente('mover_entre_secciones')
      if (new Set(enRango.map((x) => x.zonas!.length)).size !== 1) return vigente('claves_no_ubicables')
      // Claves agrupadas: también deben ser contiguas en una misma subsección.
      if (mapa.modoClaves === 'agrupada') {
        const zonasClave = p.orden.map((num) => reactivosMapa.find((x) => x.numero === num)!.zonas!.slice(1))
        if (zonasClave.some((zs) => zs.length !== 1)) return vigente('claves_no_ubicables')
        const padres = new Set(zonasClave.map((zs) => mapa.unidades.filter((u) => u.tipo === 'seccion' && zs[0].inicio >= u.inicio && zs[0].inicio <= u.fin).pop()?.id))
        if (padres.size !== 1) return vigente('claves_en_varias_secciones')
      }
      mapeo = reactivosMapa.map((x) => [x.numero!, x.numero! >= p.desde && x.numero! <= p.hasta ? p.desde + p.orden.indexOf(x.numero!) : x.numero!])
      // Cada «ranura» (posición de un reactivo y, si aplica, de su clave)
      // recibe el contenido del reactivo que llega a ella, renumerado.
      for (let ranura = p.desde; ranura <= p.hasta; ranura++) {
        const llega = reactivosMapa.find((x) => x.numero === p.orden[ranura - p.desde])!
        const sale = reactivosMapa.find((x) => x.numero === ranura)!
        for (let iz = 0; iz < sale.zonas!.length; iz++) {
          const zl = llega.zonas![iz]
          const contenido = renumerarZona(texto, zl, llega.numero!, ranura)
          if (contenido === null) return vigente('numeracion_no_comprobable')
          parches.push({ ...sale.zonas![iz], texto: contenido, origen: 'solicitado', unidad: llega.id })
        }
      }
    }
    // Renumeración de los reactivos conservados después de una eliminación.
    if (eliminar.size) for (const [antes, despues] of mapeo) {
      if (antes === despues) continue
      const x = reactivosMapa.find((r) => r.numero === antes)!
      for (const z of x.zonas!) {
        const c = cabezaDe(texto, z, antes)
        if (!c) return vigente('numeracion_no_comprobable')
        parches.push({ ...c, texto: String(despues), origen: 'dependencia', unidad: x.id })
        dependencias.add('renumeracion')
      }
    }
    if (permutacion) dependencias.add('renumeracion')
    const despues = n - eliminar.size
    reactivos = { antes: n, despues, mapeo }
    // Cantidad, totales, puntaje y escala: solo cambian con una eliminación.
    if (eliminar.size) {
      const deps = dependenciasDePuntaje(texto, n, despues)
      if ('motivo' in deps) return vigente(deps.motivo)
      valor = deps.valor
      valorQ = deps.valorQ
      deps.parches.forEach((p) => { parches.push({ ...p, origen: 'dependencia', unidad: p.unidad }); dependencias.add(p.dependencia) })
      if (deps.generar) {
        const g = deps.generar
        const ids = mapa.unidades.filter((u) => u.tipo === 'seccion' && traslapan(u, g)).map((u) => u.id).join('+') || g.unidad
        generar.push({ ...g, unidad: ids, motivo: 'dependencia', operacion: 'reformular', aspecto: null })
        dependencias.add('escala')
      }
    }
  }
  // Total explícito del docente: debe coincidir con el canónico.
  const total = totalIncompatible(texto, recibidos, mapa.reactivos, reactivos?.despues ?? mapa.reactivos, opciones.solicitudPuntaje, opciones.mensaje)
  if (total) return total
  // Zonas por generar: una sola por rango. Una zona contenida en otra (la
  // escala solicitada dentro de la dependencia de puntaje y escala) se
  // combina con la mayor; si alguna es solicitada, la combinada también.
  for (let i = 0; i < generar.length; i++) for (let j = i + 1; j < generar.length; j++) {
    const a = generar[i], b = generar[j]
    if (!traslapan(a, b) && !(a.inicio === b.inicio && a.fin === b.fin)) continue
    const mayor = a.inicio <= b.inicio && a.fin >= b.fin ? a : b.inicio <= a.inicio && b.fin >= a.fin ? b : null
    if (!mayor || a.numero !== b.numero && a.numero !== undefined && b.numero !== undefined) return aclarar('operaciones_combinadas', cambios.flatMap((c) => c.objetivo))
    const menor = mayor === a ? b : a
    // Nunca más allá del rango ya autorizado (el de la zona mayor). Una
    // petición dentro de una dependencia libera solo SU parte: el resto
    // conserva las restricciones de la dependencia.
    if (menor.motivo === 'solicitada' && mayor.motivo === 'dependencia') mayor.solicitadas = [...(mayor.solicitadas ?? []), { inicio: menor.inicio, fin: menor.fin, operacion: menor.operacion }, ...(menor.solicitadas ?? [])]
    generar.splice(generar.indexOf(menor), 1)
    i = -1
    break
  }
  // Una zona SOLICITADA que contiene referencias de cantidad o total: la
  // generación las escribe (el documento final se valida contra el canónico).
  for (let i = parches.length - 1; i >= 0; i--) if (parches[i].unidad === 'referencias' && generar.some((g) => g.motivo === 'solicitada' && parches[i].inicio >= g.inicio && parches[i].fin <= g.fin)) parches.splice(i, 1)
  // Un reactivo por generar que además se renumera (otra eliminación en el
  // mismo pedido): la zona generada ya lleva su número final.
  if (reactivos) for (const g of generar) {
    const nuevo = g.numero !== undefined ? reactivos.mapeo.find(([a]) => a === g.numero)?.[1] : undefined
    if (g.numero === undefined || nuevo === undefined) { if (g.numero !== undefined) return aclarar('operaciones_combinadas', cambios.flatMap((c) => c.objetivo)); continue }
    for (let i = parches.length - 1; i >= 0; i--) if (parches[i].origen === 'dependencia' && parches[i].inicio >= g.inicio && parches[i].fin <= g.fin && parches[i].unidad === `R${g.numero}`) parches.splice(i, 1)
    g.numero = nuevo
  }
  // Un parche dentro de un rango ya eliminado (reactivo de una parte
  // eliminada completa) es redundante: el rango mayor lo cubre.
  const finales = parches.filter((p, i) => !parches.some((q, j) => j !== i && q.texto === '' && q.inicio <= p.inicio && p.fin <= q.fin && (q.fin - q.inicio) > (p.fin - p.inicio)))
  // Las zonas por generar no pueden traslaparse con parches deterministas.
  if (generar.some((g) => finales.some((p) => traslapan(g, p) || (p.inicio === p.fin && p.inicio > g.inicio && p.inicio < g.fin)))) return aclarar('operaciones_combinadas', cambios.flatMap((c) => c.objetivo))
  const motivo = validarParches(texto, finales)
  if (motivo) return vigente(`parches_${motivo}`)
  const final = (k: number) => reactivos?.mapeo.find(([a]) => a === k)?.[1] ?? k
  const permitidosFinales: Record<number, Aspecto[] | null> = {}
  for (const [k, a] of permitidos) permitidosFinales[final(k)] = a
  const protegidasFinales: Record<number, string[]> = {}
  for (const [k, l] of protegidas) protegidasFinales[final(k)] = l
  const formatos = pedido && sustituidos.length === 1 && !cambios.some((c) => c.objetivo.includes('documento')) ? { [final(sustituidos[0])]: pedido } : null
  const conRespuestas = !!opciones.mensaje && respuestasSolicitadas(opciones.mensaje)
  return { via: 'parches', plan: { ...(opciones.porZonas && mapa.motivo === 'numeracion' ? { numeracionLibre: true } : {}), huella: mapa.huella, cambios, parches: finales, generar, dependencias: [...dependencias], reactivos, valor, valorQ, corregidos: corregidos.map(final), fusiones, mencionadas, permitidos: permitidosFinales, defectos: [...defectosObjetivo].map(([k, d]) => ({ numero: final(k), ...d })), protegidas: protegidasFinales, ...(delDocente.length ? { delDocente: delDocente.map(final) } : {}), ...(formatos ? { formatos } : {}), ...(conRespuestas ? { respuestasSolicitadas: true as const } : {}) } }
}

// Zona de reactivo con su número de cabecera cambiado (null si no se puede
// comprobar la cabecera).
function renumerarZona(texto: string, z: Rango, antes: number, despues: number): string | null {
  const c = cabezaDe(texto, z, antes)
  if (!c) return null
  return texto.slice(z.inicio, c.inicio) + String(despues) + texto.slice(c.fin, z.fin)
}

// Corrección determinista de la clave de UN reactivo: la misma de V3-A
// (corregirClave), expresada como parches de sus renglones de clave y
// comprobada contra el resultado de V3-A. null si no es inequívoca.
function clavesCorregidas(texto: string, r: Reactivo): Parche[] | null {
  const v = corregirClave(texto, r)
  if (!v.nuevo) return null
  const e = evaluarReactivo(r)
  const letra = e.correctas[0]
  const opcion = r.opciones.get(letra)
  if (!opcion) return null
  const parches: Parche[] = []
  for (const c of r.claves.filter((x) => x.letra)) {
    const linea = reescribirClave(texto.slice(c.inicio, c.fin), letra, opcion.texto)
    if (linea === null) return null
    parches.push({ inicio: c.inicio, fin: c.fin, texto: linea })
  }
  return aplicarParches(texto, parches) === v.nuevo ? parches : null
}

// Reparación programática (V3-B) de UN reactivo expresada como parches de sus
// zonas; solo si la reparación se acepta (aceptarReparacion) y el resultado
// es exactamente el ensamblado de esos parches. null si no es segura.
function reparacionProgramatica(texto: string, numero: number, defectos: DefectoReparable[]): Parche[] | null {
  const p = repararReactivoProgramatico(texto, numero, defectos)
  if (!('texto' in p) || aceptarReparacion(texto, p.texto, numero, { procedimientoRecortado: p.recortada })) return null
  const antes = zonasDeReactivos(texto).filter((z) => z.numero === numero)
  const despues = zonasDeReactivos(p.texto).filter((z) => z.numero === numero)
  if (antes.length !== despues.length) return null
  const parches = antes.map((z, i) => ({ inicio: z.inicio, fin: z.fin, texto: p.texto.slice(despues[i].inicio, despues[i].fin) }))
  return validarParches(texto, parches) === null && aplicarParches(texto, parches) === p.texto ? parches : null
}

// Dependencias del puntaje al cambiar la cantidad de reactivos (n → m):
// cantidad declarada y totales fuera de la sección (lector único), total de
// la sección y escala. La escala solo se transforma si la transformación es
// inequívoca (cortes proporcionales enteros, mismos criterios); si no, queda
// como zona por generar (fase 2). Ponderaciones, penalizaciones, bonos o
// referencias no interpretables: documento vigente.
type ParcheDependencia = Parche & { unidad: string; dependencia: string }
export function dependenciasDePuntaje(texto: string, n: number, m: number): { parches: ParcheDependencia[]; valor: number | null; valorQ: Racional | null; generar: (Rango & { unidad: string }) | null } | { motivo: string } {
  const refs = referenciasEstructurales(texto)
  if (!refs) return { motivo: 'referencias_no_interpretables' }
  if (refs.dudosas.length) return { motivo: `cantidad_${refs.dudosas[0]}` }
  if (refs.condicionado) return { motivo: 'puntaje_condicionado' }
  if (refs.otras) return { motivo: 'puntos_no_reconocidos' }
  if (refs.cantidades.some((c) => c.valor !== n)) return { motivo: 'cantidad_contradictoria' }
  const seccion = seccionDePuntaje(texto)
  const lectura = seccion ? lecturaPuntaje(seccion.texto) : null
  if (lectura && (lectura.ponderaciones.length || lectura.penalizacion)) return { motivo: 'puntaje_condicionado' }
  const valores = [...refs.valores.map((v) => v.valor), ...(lectura?.valor != null ? [lectura.valor] : [])]
  if (new Set(valores).size > 1) return { motivo: 'valor_contradictorio' }
  const totalSeccion = lectura?.total ?? null
  const valor = valores[0] ?? (totalSeccion !== null ? totalSeccion / n : refs.totales.length ? refs.totales[0].valor / n : null)
  const totales = [...refs.totales]
  if (totales.length && valor === null) return { motivo: 'valor_no_comprobable' }
  // Racional exacto desde las cifras escritas (valor o, si es implícito, total ÷ reactivos).
  const cifraDeRef = (x: { inicio: number; fin: number } | undefined) => (x ? texto.slice(x.inicio, x.fin) : null)
  const valorQ = valorPuntajeRacional({ valor: cifraDeRef(refs.valores[0]) ?? lectura?.valorTexto ?? null, total: lectura?.totalTexto ?? cifraDeRef(refs.totales[0]), reactivos: n })
  const totalQ = valorQ ? productoRacional(valorQ, n) : null
  if (totales.some((x) => !totalQ || !iguales_(racionalDeLectura(x.valor), totalQ))) return { motivo: 'total_contradictorio' }
  const parches: ParcheDependencia[] = []
  const unidadSeccion = 'puntaje'
  for (const c of refs.cantidades) parches.push({ inicio: c.inicio, fin: c.fin, texto: escribirCifra(texto.slice(c.inicio, c.fin), m), unidad: 'referencias', dependencia: 'cantidad' })
  const separador = separadorDecimal(texto)
  for (const x of totales) { const cifra = valorQ ? escribirTotalRacional(texto.slice(x.inicio, x.fin), productoRacional(valorQ, m), separador) : null; if (cifra === null) return { motivo: 'total_no_exacto' }; parches.push({ inicio: x.inicio, fin: x.fin, texto: cifra, unidad: 'referencias', dependencia: 'total' }) }
  let generar: (Rango & { unidad: string }) | null = null
  if (seccion && lectura) {
    const ev = evaluarPuntaje(seccion.texto, n)
    if (ev.totalQ && totalQ && !iguales_(ev.totalQ, totalQ)) return { motivo: 'total_contradictorio' }
    // Totales escritos en la sección.
    const normal = textoNormal(seccion.texto)
    if (normal.length !== seccion.texto.length) return { motivo: 'referencias_no_interpretables' }
    let sinTotales = normal
    for (const mt of normal.matchAll(new RegExp(TOTAL_PUNTAJE, 'g'))) {
      const c = cifraDe(mt)
      if (!totalQ || !iguales_(racional(c.texto), totalQ)) return { motivo: 'total_contradictorio' }
      const cifraTotal = valorQ ? escribirTotalRacional(c.texto, productoRacional(valorQ, m), separadorDecimal(texto)) : null
      if (cifraTotal === null) return { motivo: 'total_no_exacto' }
      parches.push({ inicio: seccion.inicio + c.inicio, fin: seccion.inicio + c.inicio + c.texto.length, texto: cifraTotal, unidad: unidadSeccion, dependencia: 'total' })
      sinTotales = sinTotales.slice(0, c.inicio) + ' '.repeat(c.texto.length) + sinTotales.slice(c.inicio + c.texto.length)
    }
    // Cantidad de reactivos rotulada en la sección («Total de reactivos: 5»,
    // «Número de preguntas: 5», «Preguntas: 5»): dependencia determinista.
    let cantidadesSeccion = 0
    for (const mc of sinTotales.matchAll(/\b(?:(?:total|numero|cantidad)\s+de\s+)?(?:reactivos|preguntas|ejercicios|problemas)\s*:\s*(\d+)\b/g)) {
      if (Number(mc[1]) !== n) return { motivo: 'cantidad_contradictoria' }
      const inicioCifra = mc.index! + mc[0].lastIndexOf(mc[1])
      parches.push({ inicio: seccion.inicio + inicioCifra, fin: seccion.inicio + inicioCifra + mc[1].length, texto: escribirCifra(mc[1], m), unidad: unidadSeccion, dependencia: 'cantidad' })
      cantidadesSeccion++
    }
    // Fórmulas de calificación (modeloDePuntaje): el divisor sigue a lo que
    // representa — por aciertos, la cantidad de reactivos (n → m); por puntos (o
    // sin rótulo), el puntaje bruto (valor × m, racional exacto). La escala y el
    // criterio no cambian. Un divisor que no coincide con su concepto: se delega.
    let formulasSinResolver = 0
    for (const f of lectura.formulas ?? []) {
      const d = racional(f.divisor)
      const nuevo = f.base === 'aciertos' ? (iguales_(d, [n, 1]) ? escribirCifra(f.divisor, m) : null)
        : totalQ && valorQ && iguales_(d, totalQ) ? escribirTotalRacional(f.divisor, productoRacional(valorQ, m), separadorDecimal(texto)) : null
      if (nuevo === null) { formulasSinResolver++; continue }
      parches.push({ inicio: seccion.inicio + f.inicioDivisor, fin: seccion.inicio + f.inicioDivisor + f.divisor.length, texto: nuevo, unidad: unidadSeccion, dependencia: 'formula' })
    }
    // Escala: transformación determinista inequívoca o zona por generar.
    const escala = lectura.rangos.length ? escalaTransformada(seccion.texto, lectura, valor, n, m) : { parches: [] as Parche[] }
    let pendientesCantidad = cantidadesSeccion
    const restoSinCantidad = lectura.resto.filter((x) => !(x === n && pendientesCantidad-- > 0))
    // Tablas de conversión (renglones «N aciertos → X»): las recalcula la generación (validada después).
    const otrasCifras = lectura.denominadores.length > 0 || formulasSinResolver > 0 || !!lectura.calificacion?.filas.length || restoSinCantidad.some((x) => x === n || (totalQ !== null && iguales_(racionalDeLectura(x), totalQ)))
    if ('generar' in escala || otrasCifras) generar = { inicio: seccion.inicio, fin: seccion.fin, unidad: unidadSeccion }
    else escala.parches.forEach((p) => parches.push({ inicio: seccion.inicio + p.inicio, fin: seccion.inicio + p.fin, texto: p.texto, unidad: unidadSeccion, dependencia: 'escala' }))
    if (generar) for (let i = parches.length - 1; i >= 0; i--) if (parches[i].unidad === unidadSeccion) parches.splice(i, 1)
  }
  return { parches, valor, valorQ, generar }
}

// Escala proporcional INEQUÍVOCA: cada límite inferior × m/n es entero, el
// orden se conserva y la escala queda completa (0 … total). Los criterios
// (descripciones) no se tocan; solo cambian las cifras de cada renglón.
function escalaTransformada(seccion: string, lectura: ReturnType<typeof lecturaPuntaje>, valor: number | null, n: number, m: number): { parches: Parche[] } | { generar: true } {
  if (lectura.rangos.some((r) => r.abierto || r.inicio < 0) || new Set(lectura.rangos.map((r) => r.aciertos)).size > 1) return { generar: true }
  const enAciertos = lectura.rangos[0].aciertos
  const tope = enAciertos ? n : valor !== null ? valor * n : null
  const topeNuevo = enAciertos ? m : valor !== null ? valor * m : null
  if (tope === null || topeNuevo === null || !Number.isInteger(tope) || !Number.isInteger(topeNuevo)) return { generar: true }
  const orden = [...lectura.rangos].sort((a, b) => a.bajo - b.bajo)
  if (orden[0].bajo !== 0 || orden[orden.length - 1].alto !== tope || orden.some((r, i) => i > 0 && r.bajo !== orden[i - 1].alto + 1)) return { generar: true }
  const bajos = orden.map((r) => (r.bajo * topeNuevo) / tope)
  if (bajos.some((b) => !Number.isInteger(b)) || bajos.some((b, i) => i > 0 && b <= bajos[i - 1]) || bajos[bajos.length - 1] > topeNuevo) return { generar: true }
  const parches: Parche[] = []
  const renglones = renglonesDe(seccion)
  for (const [i, r] of orden.entries()) {
    const linea = renglones.find((l) => r.inicio >= l.inicio && r.inicio < l.fin)
    const mm = linea?.texto.match(/^([ \t]*)(\d+)(\s*(?:-|–|—|a)\s*)(\d+)/)
    if (!linea || !mm) return { generar: true }
    const a = Number(mm[2]), b = Number(mm[4])
    if (Math.min(a, b) !== r.bajo || Math.max(a, b) !== r.alto) return { generar: true }
    const nuevoBajo = bajos[i], nuevoAlto = i + 1 < bajos.length ? bajos[i + 1] - 1 : topeNuevo
    const [x, y] = a <= b ? [nuevoBajo, nuevoAlto] : [nuevoAlto, nuevoBajo]
    const inicio = linea.inicio + mm[1].length
    parches.push({ inicio, fin: inicio + mm[2].length + mm[3].length + mm[4].length, texto: `${x}${mm[3]}${y}` })
  }
  return { parches }
}

// ---------- Fragmentos, ensamblado y validación ----------

// Fragmentos generados: «@@ZONA:<id>@@» seguido del contenido nuevo de esa
// zona. Exactamente las zonas del plan, una vez cada una; lo que haya antes
// del primer marcador se descarta (nunca forma parte del documento).
export const MARCADOR_ZONA = (id: string) => `@@ZONA:${id}@@`
export function separarZonas(generado: string, plan: PlanEdicion): { fragmentos: Record<string, string> } | { motivo: string } {
  const marcas = [...generado.matchAll(/@@ZONA:([^@\s]+)@@/g)].map((m) => ({ id: m[1], inicio: m.index!, fin: m.index! + m[0].length }))
  const esperadas = new Set(plan.generar.map((g) => g.unidad))
  const vistas = new Set<string>()
  const fragmentos: Record<string, string> = {}
  for (const [i, m] of marcas.entries()) {
    if (!esperadas.has(m.id)) return { motivo: 'zona_ajena' }
    if (vistas.has(m.id)) return { motivo: 'zona_duplicada' }
    vistas.add(m.id)
    const contenido = generado.slice(m.fin, marcas[i + 1]?.inicio ?? generado.length).trim()
    if (!contenido) return { motivo: 'zona_vacia' }
    if (contenido.includes('@@')) return { motivo: 'marcador' }
    fragmentos[m.id] = contenido
  }
  if (vistas.size !== esperadas.size) return { motivo: 'zona_faltante' }
  return { fragmentos }
}

export type ResultadoEdicion = { texto: string; parches: Parche[]; residuales: Residual[] } | { motivo: string; detalle?: string }

// Operaciones solo deterministas (sin generación).
export function aplicarEdicion(texto: string, plan: PlanEdicion): ResultadoEdicion {
  if (plan.generar.length) return { motivo: 'requiere_generacion' }
  return ensamblarEdicion(texto, plan, {})
}

// Documento definitivo = ensamblado de los parches autorizados (deterministas
// y fragmentos de las zonas del plan) sobre el MISMO snapshot, validado.
export function ensamblarEdicion(texto: string, plan: PlanEdicion, fragmentos: Record<string, string>): ResultadoEdicion {
  // Plan de una vista: se ensambla y valida en la vista (misma validación) y el
  // resultado vuelve al documento; fuera de la vista nada cambia.
  if (plan.vista) {
    if (huellaDe(texto) !== plan.vista.huella) return { motivo: 'snapshot' }
    const { vista, ...propio } = plan
    const r = ensamblarEdicion(texto.slice(vista.inicio, vista.fin), propio, fragmentos)
    if (!('texto' in r)) return r
    const final = texto.slice(0, vista.inicio) + r.texto + texto.slice(vista.fin)
    let residuales: Residual[] = []
    try { residuales = residualesDe(final) } catch { residuales = [] }
    return { texto: final, parches: r.parches.map((x) => ({ ...x, inicio: x.inicio + vista.inicio, fin: x.fin + vista.inicio })), residuales }
  }
  if (huellaDe(texto) !== plan.huella) return { motivo: 'snapshot' }
  if (plan.generar.some((g) => typeof fragmentos[g.unidad] !== 'string') || Object.keys(fragmentos).some((id) => !plan.generar.some((g) => g.unidad === id))) return { motivo: 'zona_faltante' }
  const parches: Parche[] = [...plan.parches, ...plan.generar.map((g) => ({ inicio: g.inicio, fin: g.fin, texto: fragmentos[g.unidad].trim() }))]
  const motivo = validarParches(texto, parches)
  if (motivo) return { motivo: `parches_${motivo}` }
  const final = aplicarParches(texto, parches)
  if (!conservaFuera(texto, final, parches)) return { motivo: 'conservacion' }
  // Rango FINAL de cada zona generada (desplazamiento de los parches previos).
  const ordenados = [...parches].sort((a, b) => a.inicio - b.inicio)
  const rangos: Record<string, Rango> = {}
  for (const g of plan.generar) {
    const desplazamiento = ordenados.filter((p) => p.fin <= g.inicio && !(p.inicio === g.inicio && p.fin === g.fin)).reduce((d, p) => d + p.texto.length - (p.fin - p.inicio), 0)
    rangos[g.unidad] = { inicio: g.inicio + desplazamiento, fin: g.inicio + desplazamiento + fragmentos[g.unidad].trim().length }
  }
  const v = validarEdicion(texto, final, plan, fragmentos, rangos)
  // «motivo:detalle» → detalle estructural para la telemetría (sin contenido).
  if (v) { const i = v.indexOf(':'); return i < 0 ? { motivo: v } : { motivo: v.slice(0, i), detalle: v.slice(i + 1) } }
  let residuales: Residual[] = []
  try { residuales = residualesDe(final) } catch { residuales = [] }
  return { texto: final, parches, residuales }
}

// Explicación: algún renglón propio del reactivo (ni enunciado, ni opción, ni
// clave) con al menos 5 palabras.
function conExplicacion(texto: string, r: Reactivo): boolean {
  const fijos = new Set([r.inicio, ...[...r.opciones.values()].map((o) => o.inicio), ...r.claves.map((c) => c.inicio)])
  // En el bloque del reactivo, lo que el lector ya reconoce como enunciado
  // (contexto, lista interna, renglones para completar) no es explicación.
  const enunciado = new Set((r.partes ?? []).filter((x) => x.papel === 'enunciado').map((x) => x.inicio))
  return zonasDeReactivos(texto).filter((z) => z.numero === r.numero).some((z) => renglonesDe(texto.slice(z.inicio, z.fin)).some((l) => !fijos.has(z.inicio + l.inicio) && !enunciado.has(z.inicio + l.inicio) && l.texto.trim().split(/\s+/).length >= 5 && !fijos.has(z.inicio + l.inicio + (l.texto.length - l.texto.trimStart().length))))
}
// Explicación DESPUÉS de la clave (donde va siempre): para un formato nuevo sin
// opciones, cuyos renglones de trabajo (tabla, «( ) Verdadero ( ) Falso») no
// son explicación aunque tengan varias palabras.
function explicacionTrasClave(texto: string, r: Reactivo): boolean {
  const desde = Math.min(...r.claves.map((c) => c.inicio))
  if (!Number.isFinite(desde)) return false
  const fijos = new Set(r.claves.map((c) => c.inicio))
  return zonasDeReactivos(texto).filter((z) => z.numero === r.numero).some((z) => renglonesDe(texto.slice(z.inicio, z.fin)).some((l) => {
    const inicio = z.inicio + l.inicio + (l.texto.length - l.texto.trimStart().length)
    return inicio > desde && !fijos.has(inicio) && !fijos.has(z.inicio + l.inicio) && l.texto.trim().split(/\s+/).length >= 5
  }))
}
// Explicación de un reactivo: sus renglones que no son enunciado, opción ni
// clave (para conservarla cuando no se autorizó cambiarla).
function explicacionDe(texto: string, r: Reactivo): string {
  const fijos = new Set([r.inicio, ...[...r.opciones.values()].map((o) => o.inicio), ...r.claves.map((c) => c.inicio)])
  return zonasDeReactivos(texto).filter((z) => z.numero === r.numero).flatMap((z) => renglonesDe(texto.slice(z.inicio, z.fin)).filter((l, i) => i > 0 && l.texto.trim() && !fijos.has(z.inicio + l.inicio) && !fijos.has(z.inicio + l.inicio + (l.texto.length - l.texto.trimStart().length))).map((l) => l.texto.trim())).join('\n')
}
// Renglones de una escala: descripción (sin las cifras del rango) y el resto
// de renglones sin cifras (títulos, valor, total).
function lecturaDeEscala(seccion: string): { descripciones: string[]; resto: string[] } {
  const descripciones: string[] = []
  const resto: string[] = []
  for (const l of seccion.split('\n').map((x) => x.trim()).filter(Boolean)) {
    const m = l.match(/^(?:\d+(?:[.,]\d+)?\s*(?:-|–|—|a)\s*\d+(?:[.,]\d+)?|(?:menos\s+de|m[aá]s\s+de|hasta)\s+\d+|\d+\s+o\s+(?:menos|m[aá]s))\s*(?:puntos?|aciertos?)?\s*[:=—–-]?\s*(.*)$/i)
    if (m) descripciones.push(m[1].trim())
    else resto.push(l.replace(/\d+(?:[.,]\d+)?/g, '#'))
  }
  return { descripciones, resto }
}

// Renglón de una clave (desde su inicio hasta el fin de línea), con el número
// de cabecera del reactivo ajustado si la edición lo renumera.
function renglonDeClave(texto: string, inicio: number, de: number, a: number): string {
  const fin = texto.indexOf('\n', inicio)
  const renglon = texto.slice(inicio, fin < 0 ? texto.length : fin).trimEnd()
  return de === a ? renglon : renglon.replace(new RegExp(`\\b${de}\\b`), String(a))
}
// El docente pide expresamente respuestas, soluciones o la clave en la edición
// («agrégale la respuesta», «con su solución», «incluye la clave»).
export const respuestasSolicitadas = (mensaje: string) => {
  const n = mensaje.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase()
  return /\b(?:con|incluye|incluir|agrega|agregale|agregar|anade|anadele|pon|ponle|escribe|muestra|y)\s+(?:(?:su|sus|la|las|el|los|una|un)\s+)?(?:respuestas?(?:\s+correctas?)?|soluci(?:on|ones)|solucionario|claves?(?:\s+de\s+respuestas?)?)\b/.test(n)
}

// --- Cambio de formato explícito de un reactivo ---
// El docente nombra UN formato de reactivo para la sustitución («por uno de
// completar una tabla», «conviértela en verdadero o falso»). Dos formatos a la
// vez o ninguno: null (sin autorización; rige la conservación de opciones).
export type FormatoReactivo = 'tabla' | 'verdadero_falso' | 'relacion' | 'opcion_multiple' | 'abierta' | 'completar'
export type FormatoSolicitado = { formato: FormatoReactivo; opciones?: number }
const PATRONES_FORMATO: [FormatoReactivo, RegExp][] = [
  ['tabla', /\b(?:tabla|cuadro)\b/],
  ['verdadero_falso', /\bverdadero\s*(?:o|\/|y)\s*falso\b/],
  ['relacion', /\b(?:relacion(?:ar)?|relaciona|relacione|une con lineas|dos columnas)\b/],
  ['opcion_multiple', /\bopcion(?:es)? multiples?\b|\b(?:dos|tres|cuatro|cinco|[2-5])\s+opciones\b/],
  ['abierta', /\b(?:pregunta|respuesta|ejercicio) abiert[oa]\b|\babierta\b/],
  ['completar', /\b(?:completar|completa|espacios? en blanco|llenar los espacios)\b/],
]
export const NOMBRE_FORMATO: Record<FormatoReactivo, string> = { tabla: 'un ejercicio con una tabla para completar', verdadero_falso: 'un ejercicio de verdadero o falso', relacion: 'un ejercicio de relacionar columnas', opcion_multiple: 'una pregunta de opción múltiple', abierta: 'una pregunta abierta', completar: 'un ejercicio de completar' }
const FORMATO_SIN_OPCIONES = new Set<FormatoReactivo>(['tabla', 'verdadero_falso', 'relacion', 'abierta', 'completar'])
export function formatoSolicitado(mensaje: string): FormatoSolicitado | null {
  const n = mensaje.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase()
  // Un formato de destino: «por uno/una de…», «en/a (formato de)…», «conviértelo en…».
  if (!/\b(?:por|en|a|como)\s+(?:un|una|uno|formato)\b|\bconvi[e]rte|\btransforma|\bformato\b/.test(n)) return null
  let hallados = PATRONES_FORMATO.filter(([, p]) => p.test(n)).map(([f]) => f)
  // «completar una tabla» y «una tabla con dos columnas» son una tabla (las
  // columnas describen la tabla); «opción múltiple con cuatro opciones», un solo formato.
  if (hallados.includes('tabla')) hallados = hallados.filter((f) => f !== 'completar' && !(f === 'relacion' && !/\brelacion(?:ar)?\b|\brelaciona|\brelacione|une con lineas/.test(n)))
  if (hallados.length !== 1) return null
  const cantidad = opcionesSolicitadas(mensaje)
  return { formato: hallados[0], ...(hallados[0] === 'opcion_multiple' && cantidad ? { opciones: cantidad } : {}) }
}
// ¿El reactivo nuevo tiene el formato pedido? (evidencia estructural mínima).
function cumpleFormato(f: FormatoSolicitado, r: Reactivo, generado: string): boolean {
  switch (f.formato) {
    case 'opcion_multiple': return r.opciones.size >= 2 && !sonIncisosAbiertos(r) && (!f.opciones || r.opciones.size === f.opciones)
    case 'tabla': return tablasDelTexto(generado).length > 0
    case 'verdadero_falso': return /\bverdadero\b/i.test(generado) && /\bfalso\b/i.test(generado) || (generado.match(/\(\s*[VF]?\s*\)/g) ?? []).length >= 2
    case 'relacion': return (generado.match(/\(\s*\)/g) ?? []).length >= 2 || tablasDelTexto(generado).length > 0
    case 'abierta': return r.opciones.size === 0 || sonIncisosAbiertos(r)
    case 'completar': return /_{3,}/.test(generado)
  }
}

// Duplicación estructural: pares de elementos (renglones o celdas de tabla con
// al menos 4 palabras) iguales o contenidos uno en otro dentro del tramo de un
// reactivo. Una repetición que ya tenía el original no cuenta; solo la que
// introduce la edición (lo que quedó del ejercicio anterior junto al nuevo).
const elementoNormal = (t: string) => t.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim()
export function paresRepetidos(tramo: string): number {
  const elementos = tramo.split('\n').flatMap((l) => l.split('|')).map(elementoNormal).filter((x) => x.split(' ').length >= 4)
  let pares = 0
  for (let i = 0; i < elementos.length; i++) for (let j = i + 1; j < elementos.length; j++) {
    const a = ` ${elementos[i]} `, b = ` ${elementos[j]} `
    if (a.includes(b) || b.includes(a)) pares++
  }
  return pares
}

function validarEdicion(original: string, final: string, plan: PlanEdicion, fragmentos: Record<string, string>, rangos: Record<string, Rango> = {}): string | null {
  // Texto generado para la zona del reactivo (incluye tablas y renglones que el lector no asigna al reactivo).
  const generadoDe = (num: number) => plan.generar.filter((g) => g.numero === num).map((g) => fragmentos[g.unidad] ?? '').join('\n')
  // Texto original de las zonas del reactivo (número ORIGINAL), para compararlo con lo generado.
  // (el tramo completo del reactivo, no solo su tramo leído)
  const tramosOriginal = tramosDeReactivos(original)
  const tramoOriginal = (num: number) => { const t = tramosOriginal.find((x) => x.numero === num); return t ? original.slice(t.inicio, t.fin) : '' }
  const originalDe = (num: number) => { const zs = zonasDeReactivos(original).filter((z) => z.numero === num); return zs.length ? [tramoOriginal(num), ...zs.slice(1).map((z) => original.slice(z.inicio, z.fin))].join('\n') : plan.generar.filter((g) => g.numero !== undefined && mapaNumero(g.numero) === num).map((g) => original.slice(g.inicio, g.fin)).join('\n') }
  const mapaNumero = (final: number) => plan.reactivos?.mapeo.find(([, y]) => y === final)?.[0] ?? final
  const ea = estructuraDe(original)
  const ef = estructuraDe(final)
  const n = ea.reactivos.length
  const m = plan.reactivos?.despues ?? n
  const zonasReactivo = plan.generar.filter((g) => g.numero !== undefined)
  // Zonas genéricas: nunca introducen reactivos ni marcadores.
  for (const g of plan.generar.filter((x) => x.numero === undefined)) {
    const f = fragmentos[g.unidad] ?? ''
    if (estructuraDe(f).reactivos.length > estructuraDe(original.slice(g.inicio, g.fin)).reactivos.length) return 'zona_con_reactivos'
  }
  if (n || ef.reactivos.length) {
    if (!ef.confiable || ef.reactivos.length !== m || (plan.numeracionLibre ? ef.reactivos.some((r, i) => r.numero !== ea.reactivos[i]?.numero) : ef.reactivos.some((r, i) => r.numero !== i + 1))) return 'estructura'
    // Reactivos ajenos al alcance: idénticos salvo su número de cabecera.
    const objetivo = new Set([...zonasReactivo.map((g) => g.numero!), ...plan.corregidos, ...Object.keys(plan.permitidos).map(Number)])
    const mapeo = plan.reactivos?.mapeo ?? ea.reactivos.map((r) => [r.numero, r.numero] as [number, number])
    const za = zonasDeReactivos(original)
    const zf = zonasDeReactivos(final)
    const sinNumero = (t: string, zs: typeof za, k: number) => zs.filter((z) => z.numero === k).map((z) => { const c = cabezaDe(t, z, k); return c ? t.slice(z.inicio, c.inicio) + '#' + t.slice(c.fin, z.fin).trimEnd() : '!' }).join('\n')
    if (mapeo.some(([a, b]) => !objetivo.has(b) && sinNumero(original, za, a) !== sinNumero(final, zf, b))) return 'conservacion_reactivos'
    // Reactivos generados: estructura equivalente a la anterior.
    const tramosFinal = tramosDeReactivos(final, ef)
    for (const b of objetivo) {
      const a = mapeo.find(([, y]) => y === b)?.[0] ?? b
      const ro = ea.reactivos.find((r) => r.numero === a)!
      const rn = ef.reactivos.find((r) => r.numero === b)
      if (!rn) return 'estructura'
      // Alcance de la unidad completa: la zona generada reemplaza todo su tramo
      // editable; nada del ejercicio anterior queda debajo del nuevo.
      const tf = tramosFinal.find((t) => t.numero === b)
      // (la zona del reactivo conserva su identificador original; su número es el FINAL)
      const zonaDelReactivo = plan.generar.find((g) => g.numero === b && esIdReactivo(g.unidad))
      const zonaFinal = zonaDelReactivo ? rangos[zonaDelReactivo.unidad] : undefined
      const completa = !(b in plan.permitidos) || plan.permitidos[b] === null
      if (tf && zonaFinal && completa && finEditable(final, tf) > zonaFinal.fin) return `residuo_de_unidad:reactivo=${b}`
      // Duplicación estructural introducida por la edición (no la que ya tenía el original).
      if (tf && zonaFinal && paresRepetidos(final.slice(tf.inicio, tf.fin)) >= paresRepetidos(tramoOriginal(a)) + 2) return `duplicacion_estructural:reactivo=${b}`
      // Restricciones del CONJUNTO de aspectos autorizados: lo no incluido se
      // conserva (null = reactivo completo, sin restricciones de contenido).
      const permitido = b in plan.permitidos ? plan.permitidos[b] : plan.corregidos.includes(b) ? ['clave'] as Aspecto[] : null
      const libre = (x: Aspecto) => !permitido || permitido.includes(x)
      // Cambio de formato explícito (solo este reactivo): el nuevo debe tener el
      // formato pedido. Sin él, las opciones de SELECCIÓN conservan su cantidad
      // salvo con el aspecto «opciones» explícito; los incisos de un ejercicio
      // abierto (sonIncisosAbiertos) no son opciones de selección.
      const formato = plan.formatos?.[b] ?? null
      if (formato && !cumpleFormato(formato, rn, generadoDe(b))) return `formato:pedido=${formato.formato} reactivo=${b}`
      // Contenido del alumno: un reactivo que no tenía respuestas, soluciones ni
      // explicación no las recibe sin que el docente las pida (las claves docentes
      // de un examen ya existen en el original y se conservan como siempre).
      if (!plan.respuestasSolicitadas && ro.claves.length === 0 && renglonesDeSolucion(originalDe(a)) === 0 && renglonesDeSolucion(generadoDe(b)) > 0) return `respuestas_no_solicitadas:reactivo=${b}`
      if (!formato && ro.opciones.size && !sonIncisosAbiertos(ro) && (rn.opciones.size < 2 || (!permitido?.includes('opciones') && rn.opciones.size !== ro.opciones.size))) return 'opciones'
      if (rn.apariciones && rn.apariciones.length !== rn.opciones.size) return 'opciones'
      if (!libre('enunciado') && rn.enunciado.trim() !== ro.enunciado.trim()) return 'contexto_modificado'
      // Opciones protegidas por el docente: misma letra, texto idéntico.
      if ((plan.protegidas[b] ?? []).some((l) => rn.opciones.get(l)?.texto.trim() !== ro.opciones.get(l)?.texto.trim())) return 'opciones_protegidas'
      if (!libre('opciones') && [...ro.opciones].some(([l, o]) => rn.opciones.get(l)?.texto.trim() !== o.texto.trim())) return 'contexto_modificado'
      const secciones = (r: Reactivo) => [...new Set(r.claves.map((c) => c.seccion))].sort().join()
      // Indicadores estructurales del rechazo (cantidades, secciones y letras; nunca texto).
      const claves = (regla: string) => `claves:regla=${regla} reactivo=${b} claves_antes=${ro.claves.length}@${secciones(ro) || '-'} claves_despues=${rn.claves.length}@${secciones(rn) || '-'} letras_antes=${ro.claves.map((c) => c.letra ?? '?').join('') || '-'} letras_despues=${rn.claves.map((c) => c.letra ?? '?').join('') || '-'} opciones=${[...rn.opciones.keys()].join('') || '-'}`
      if (secciones(ro) !== secciones(rn)) return claves('seccion')
      if (rn.claves.length !== ro.claves.length) return claves('cantidad')
      // Formato nuevo sin opciones: la respuesta se escribe sin letra (una letra
      // sin opciones a las que apunte es incoherente y se rechaza).
      const sinOpciones = !!formato && rn.opciones.size === 0
      if (sinOpciones && rn.claves.some((c) => c.letra)) return claves('letra_sin_opciones')
      if (!sinOpciones && ro.claves.every((c) => c.letra) && rn.claves.some((c) => !c.letra)) return claves('sin_letra')
      if (!sinOpciones && ro.claves.every((c) => c.letra) && rn.claves.some((c) => !rn.opciones.has(c.letra!))) return claves('letra_inexistente')
      // Sin autorización sobre la respuesta: misma letra y la MISMA opción correcta.
      if (!libre('clave') && (rn.claves.map((c) => c.letra).join() !== ro.claves.map((c) => c.letra).join() || ro.claves.some((c) => c.letra && rn.opciones.get(c.letra)?.texto.trim() !== ro.opciones.get(c.letra)?.texto.trim()))) return claves('respuesta_modificada')
      // Sin autorización sobre la respuesta, su renglón se conserva LITERAL
      // (mismo formato del documento vigente: «Respuesta: b» no pasa a «b) 1/3»).
      if (!libre('clave') && ro.claves.some((c, i) => renglonDeClave(original, c.inicio, a, b) !== renglonDeClave(final, rn.claves[i].inicio, b, b))) return claves('renglon_modificado')
      if (!libre('explicacion') && !libre('clave') && explicacionDe(original, ro) !== explicacionDe(final, rn)) return 'contexto_modificado'
      if (conExplicacion(original, ro) && !conExplicacion(final, rn)) return 'explicaciones'
      if (formato && ro.claves.length && conExplicacion(original, ro) && !explicacionTrasClave(final, rn)) return 'explicaciones'
    }
    // Corrección de defectos detectados: en esos reactivos no puede quedar
    // ningún defecto (ni el pedido ni uno nuevo). Los demás residuales del
    // documento siguen en la versión nueva tal como estén.
    // Proporcional al alcance: los solicitados desaparecen; los previos no
    // autorizados pueden seguir (residuales); ninguno nuevo.
    if (plan.defectos.length) {
      let rf: Residual[] = []
      try { rf = residualesDe(final) } catch { rf = [] }
      for (const d of plan.defectos) {
        const quedan = rf.filter((x) => x.reactivo === d.numero).map((x) => x.defecto as string)
        if (quedan.some((x) => d.solicitados.includes(x))) return 'defecto_persistente'
        if (quedan.some((x) => !d.previos.includes(x))) return 'defecto_nuevo'
      }
    }
  }
  // Referencias estructurales: la cantidad y el total declarados siguen al documento.
  const ra = referenciasEstructurales(original)
  const rf = referenciasEstructurales(final)
  if (ra && (!rf || rf.dudosas.length > ra.dudosas.length || (rf.condicionado && !ra.condicionado) || rf.otras > ra.otras)) return 'referencias'
  if (rf && (n || ef.reactivos.length) && rf.cantidades.some((c) => c.valor !== m)) return 'referencias'
  const valorTotalQ = plan.valorQ ?? (ra?.totales.length && n ? (() => { const t = racionalDeLectura(ra.totales[0].valor); return t ? cocienteRacionalExacto(t, n) : null })() : null)
  if (rf && valorTotalQ && rf.totales.some((x) => !iguales_(racionalDeLectura(x.valor), productoRacional(valorTotalQ, m)))) return 'referencias'
  // Puntaje y escala.
  const antes = seccionDePuntaje(original)
  const despues = seccionDePuntaje(final)
  if (!!antes !== !!despues) return 'puntaje'
  if (antes && despues) {
    const previa = evaluarPuntaje(antes.texto, n)
    const nueva = evaluarPuntaje(despues.texto, m)
    const generada = plan.generar.find((g) => traslapan(g, antes))
    if (generada) {
      if (nueva.problemas.length || (previa.verificable && !nueva.verificable)) return 'puntaje'
      // Una escala ajustada como DEPENDENCIA conserva sus criterios: mismos
      // niveles con las mismas descripciones y los mismos renglones.
      if (generada.motivo === 'dependencia' && !generada.solicitadas?.length) {
        const la = lecturaDeEscala(antes.texto), lf = lecturaDeEscala(despues.texto)
        if (la.descripciones.join('\n') !== lf.descripciones.join('\n') || la.resto.join('\n') !== lf.resto.join('\n')) return 'criterios_de_escala'
      } else if (generada.motivo === 'dependencia') {
        // Cada sección de la dependencia que NO se pidió transformar conserva
        // sus criterios (se ubica por su mismo título en el documento final).
        const mf = mapaDelDocumento(final)
        for (const u of mapaDelDocumento(original).unidades.filter((x) => x.tipo === 'seccion' && x.inicio >= generada.inicio && x.fin <= generada.fin)) {
          if (generada.solicitadas!.some((q) => traslapan(u, q))) continue
          const titulo = original.slice(u.inicio, u.fin).split('\n')[0]
          const f = mf.unidades.find((x) => x.tipo === 'seccion' && final.slice(x.inicio, x.fin).split('\n')[0] === titulo)
          if (!f) return 'criterios_de_escala'
          const la = lecturaDeEscala(original.slice(u.inicio, u.fin)), lf = lecturaDeEscala(final.slice(f.inicio, f.fin))
          if (la.descripciones.join('\n') !== lf.descripciones.join('\n') || la.resto.join('\n') !== lf.resto.join('\n')) return 'criterios_de_escala'
        }
      }
    } else {
      const previos = new Set(previa.problemas)
      if (nueva.problemas.some((p) => !previos.has(p))) return 'puntaje'
    }
  }
  return null
}

// ---------- Mensajes al docente (sin modelo) ----------

// ---------- Referencias semánticas y nombres naturales ----------
const tituloDeSeccion = (mapa: MapaDocumento, id: string | null) => (mapa.unidades.find((x) => x.id === id)?.rotulo ?? '').replace(/^\(sin título\)\s*/, '').replace(/^[^\p{L}\p{N}]+/u, '').trim()
// Nombre natural de un reactivo del mapa: su forma (si la estructura la
// muestra), su número y, si el número se repite, su sección. Nunca un id.
export function nombreNaturalDeUnidad(u: Unidad, mapa: MapaDocumento): string {
  const repetido = !!leerIdReactivo(u.id)?.seccion
  const seccion = tituloDeSeccion(mapa, u.padre)
  const base = u.forma === 'pregunta' ? `la pregunta ${u.numero}` : u.forma === 'ejercicio' ? `el ejercicio ${u.numero}` : `el número ${u.numero}`
  return repetido || !u.forma ? `${base}${seccion ? ` de «${seccion}»` : ''}` : base
}
// Resumen de los elementos numerados (nunca «N preguntas» cuando hay pasos,
// ejercicios u otros elementos; por sección si la numeración se reinicia).
export function resumenDeElementos(mapa: MapaDocumento): string {
  const reactivos = mapa.unidades.filter((u) => u.tipo === 'reactivo')
  if (!reactivos.length) return ''
  // Por sección solo cuando la numeración se reinicia (un número en varias secciones).
  const secciones = [...new Set(reactivos.map((u) => u.padre))]
  if (secciones.length > 1 && reactivos.some((u) => leerIdReactivo(u.id)?.seccion)) {
    const partes = secciones.map((s) => { const propios = reactivos.filter((u) => u.padre === s); return `«${tituloDeSeccion(mapa, s)}» (${propios[0].numero}–${propios[propios.length - 1].numero})` })
    return ` El documento tiene ${secciones.length} secciones numeradas: ${partes.slice(0, -1).join(', ')} y ${partes[partes.length - 1]}.`
  }
  const n = reactivos.length
  if (reactivos.every((u) => u.forma === 'pregunta')) return ` El documento tiene ${n} ${n === 1 ? 'pregunta' : 'preguntas'}.`
  if (reactivos.every((u) => u.forma === 'ejercicio')) return ` El documento tiene ${n} ${n === 1 ? 'ejercicio' : 'ejercicios'}.`
  return ` El documento tiene ${n} ${n === 1 ? 'elemento numerado' : 'elementos numerados'}.`
}
// Cantidad de elementos que confirma una operación documental, leída por el
// lector estructural canónico: solo con una lectura confiable y UNA numeración
// principal 1..N (incisos, casillas, tablas, instrucciones sin número,
// secciones y claves de respuestas no son elementos). Con numeración por
// ámbitos (p. ej. instrucciones numeradas y ejercicios) o cualquier duda:
// null, y la confirmación no menciona ninguna cantidad.
export function cantidadDeElementos(texto: string): number | null {
  const e = estructuraDe(texto)
  if (!e.confiable || !e.reactivos.length || e.reactivos.some((r, i) => r.numero !== i + 1)) return null
  return e.reactivos.length
}
// Resolución de una referencia contra el mapa canónico: candidatos con ese
// número visible, acotados por la sección que nombró el docente (comparación de
// títulos del lector) y, solo si deja exactamente uno, por el tipo de elemento.
export type ResolucionReferencia = { tipo: 'unico'; unidad: Unidad } | { tipo: 'ambiguo'; candidatos: Unidad[] } | { tipo: 'ninguno' }
export function resolverReferencia(mapa: MapaDocumento, ref: ReferenciaUnidad): ResolucionReferencia {
  let candidatos = mapa.unidades.filter((u) => u.tipo === 'reactivo' && (ref.numero === null || u.numero === ref.numero))
  if (ref.seccion) candidatos = candidatos.filter((u) => mismoTitulo(ref.seccion!, tituloDeSeccion(mapa, u.padre)))
  if (ref.numero === null && candidatos.length !== 1) return { tipo: 'ninguno' }
  if (candidatos.length > 1 && ref.elemento && ['pregunta', 'ejercicio', 'paso'].includes(ref.elemento)) {
    const porForma = candidatos.filter((u) => (ref.elemento === 'paso' ? u.forma === null : u.forma === ref.elemento))
    if (porForma.length === 1) candidatos = porForma
  }
  return !candidatos.length ? { tipo: 'ninguno' } : candidatos.length === 1 ? { tipo: 'unico', unidad: candidatos[0] } : { tipo: 'ambiguo', candidatos }
}

// Opción de una operación pendiente que señala el alcance que interpretó Nivel0
// sobre una respuesta no inequívoca: sus unidades (por identificador o por la
// referencia: número y sección, sin suponer) intersecadas con los candidatos
// guardados; vale solo si queda exactamente UNA.
export function opcionPendienteDeAlcance<T extends { unidad?: string }>(opciones: T[], alcance: AlcanceEdicion | null, texto: string): T | null {
  if (!alcance || alcance.cambios.length !== 1) return null
  const c = alcance.cambios[0]
  const mapa = mapaDelDocumento(texto)
  const reactivos = mapa.unidades.filter((u) => u.tipo === 'reactivo')
  const unidades = c.objetivo.length
    ? c.objetivo.map((id) => { const l = leerIdReactivo(id); return l ? reactivos.find((u) => u.id === idDeReactivo(l.numero, l.seccion)) : undefined }).filter((u): u is Unidad => !!u)
    : c.referencia ? reactivos.filter((u) => (c.referencia!.numero === null || u.numero === c.referencia!.numero) && (!c.referencia!.seccion || mismoTitulo(c.referencia!.seccion, tituloDeSeccion(mapa, u.padre)))) : []
  const elegidas = opciones.filter((o) => unidades.some((u) => u.reactivoId === o.unidad))
  return elegidas.length === 1 ? elegidas[0] : null
}

const nombreDe = (id: string, mapa: MapaDocumento): string => {
  const r = leerIdReactivo(id)
  if (r) {
    const u = r.seccion ? mapa.unidades.find((x) => x.id === idDeReactivo(r.numero, r.seccion)) : undefined
    if (u) return r.clave ? `la respuesta de ${nombreNaturalDeUnidad(u, mapa)}` : nombreNaturalDeUnidad(u, mapa)
    return r.clave ? `la respuesta de la pregunta ${r.numero}` : `la pregunta ${r.numero}`
  }
  const u = mapa.unidades.find((x) => x.id === id)
  const p = id.match(/^S(\d+)\.P(\d+)$/)
  if (p) { const s = mapa.unidades.find((x) => x.id === `S${p[1]}`); return `el párrafo ${p[2]}${s ? ` de «${s.rotulo.replace(/^\(sin título\)\s*/, '')}»` : ''}` }
  return u ? `«${u.rotulo.replace(/^\(sin título\)\s*/, '')}»` : 'esa parte'
}
export function mensajeDeDecision(d: DecisionEdicion, mapa: MapaDocumento): string | null {
  const resumen = resumenDeElementos(mapa)
  if (d.via === 'aclaracion') {
    switch (d.motivo) {
      case 'alcance_omitido': return `¿Quieres que cambie todo el documento o solo una parte? Si es una parte, dime cuál (por ejemplo, «la pregunta 3» o «las instrucciones»).${resumen}`
      case 'objetivo_inexistente': return `No encontré ${d.objetivos.map((x) => nombreDe(x, mapa)).join(' ni ')} en el documento.${resumen} ¿Cuál quieres cambiar?`
      case 'destino_no_indicado': return '¿A qué posición quieres moverla? Por ejemplo, «antes de la pregunta 3».'
      case 'destino_no_aplicable': return 'Solo puedo mover una pregunta antes o después de otra pregunta, o un párrafo junto a otro párrafo. ¿Dónde la coloco?'
      case 'cantidad_no_indicada': return '¿Cuántas preguntas quieres agregar?'
      case 'dependencia_o_contenido': return `Puedo hacer ese cambio y ajustar automáticamente la numeración, el puntaje y la escala, conservando sus criterios. ¿También quieres cambiar el contenido de ${nombreDe(d.objetivos[1] ?? '', mapa)}? Responde «solo ajústalo» o dime qué cambio quieres.`
      case 'defecto_sin_alcance': return `Detecté un posible error en ${nombreDe(d.objetivos[0] ?? '', mapa)}, pero no puedo determinar con seguridad qué parte corregir. ¿Qué quieres que cambie: el enunciado, las opciones, la respuesta o la explicación?`
      case 'restricciones_incompatibles': return `Para corregir el error de ${nombreDe(d.objetivos[0] ?? '', mapa)} habría que cambiar alguna de las opciones que pediste conservar. ¿Cuál de ellas puedo modificar?`
      case 'opcion_protegida_inexistente': return `${nombreDe(d.objetivos[0] ?? '', mapa).replace(/^l/, 'L')} no tiene alguna de las opciones que pediste conservar. ¿Cuáles quieres conservar?`
      case 'actualizar_sin_dependencia': return `¿Qué cambio quieres hacer en el documento? Puedo ajustar la numeración, el puntaje y la escala cuando eliminas, mueves o agregas preguntas, pero necesito saber cuál es ese cambio.${resumen}`
      case 'identificador_ambiguo': return `Hay más de un elemento con ese número: ${d.objetivos.map((x) => nombreDe(x, mapa)).join(' y ')}. ¿Cuál quieres cambiar?`
      case 'alcance_entre_secciones': return 'Ese cambio toca preguntas de secciones con numeración propia. ¿Lo hacemos por partes? Dime primero qué sección cambio.'
      case 'operacion_por_seccion_no_disponible': return 'En un documento cuya numeración se reinicia en cada sección, por ahora solo puedo corregir, reformular, sustituir o mover preguntas dentro de su sección. ¿Qué cambio de ese tipo quieres hacer?'
      case 'operaciones_combinadas': return 'Ese cambio combina operaciones que se afectan entre sí (por ejemplo, mover y eliminar preguntas a la vez). ¿Lo hacemos en dos pasos? Dime cuál va primero.'
      default: {
        const conDefecto = [...new Set(mapa.defectos.map((x) => x.reactivo!))].sort((a, b) => a - b)
        if (conDefecto.length > 1) return `Detecté posibles errores en las preguntas ${conDefecto.slice(0, -1).join(', ')} y ${conDefecto[conDefecto.length - 1]}. ¿Cuál quieres que corrija, o las corrijo todas?`
        return `¿Qué parte del documento quieres cambiar? Indícame, por ejemplo, el número de la pregunta o el nombre de la sección.${resumen}`
      }
    }
  }
  if (d.via === 'documento_vigente') {
    const base = 'así que dejé el documento como estaba.'
    switch (d.motivo) {
      case 'total_incompatible': { const x = d.datos ?? {}; return `Pediste un total de ${x.pedido} puntos y que cada pregunta valga ${x.valor} ${x.valor === 1 ? 'punto' : 'puntos'}, pero con ${x.reactivos} ${x.reactivos === 1 ? 'pregunta' : 'preguntas'} el total es ${x.calculado}. No hice el cambio porque las dos indicaciones no pueden cumplirse a la vez; dime cuál prefieres conservar.` }
      case 'total_requiere_aclaracion': { const x = d.datos ?? {}; return `Pediste un total de ${x.pedido} puntos, pero con ${x.reactivos} ${x.reactivos === 1 ? 'pregunta' : 'preguntas'} de ${x.valor} ${x.valor === 1 ? 'punto' : 'puntos'} cada una el total es ${x.calculado}. No hice el cambio para no dejar el puntaje incoherente; dime si quieres cambiar el valor de cada pregunta.` }
      case 'puntaje_ambiguo': { const x = d.datos ?? {}; return `¿«Sobre ${x.pedido}» es el puntaje total del examen (cada pregunta valdría otra cantidad) o la calificación sobre ${x.pedido}, con ${x.reactivos} ${x.reactivos === 1 ? 'pregunta' : 'preguntas'} de ${x.valor} ${x.valor === 1 ? 'punto' : 'puntos'} (total ${x.calculado}) convertidas a esa calificación? No hice el cambio todavía.` }
      case 'puntaje_cifras_multiples': return `Tu mensaje indica más de una cifra para el mismo concepto del puntaje; dime cuál debo usar. No hice el cambio todavía.`
      case 'total_no_comprobable': return `No pude comprobar que el total de ${d.datos?.pedido ?? ''} puntos coincida con el valor de cada pregunta, ${base}`
      case 'referencias_cruzadas': return `No hice el cambio porque el documento menciona la numeración de las preguntas en otras partes y quedaría inconsistente; ${base} Si quieres, dime cómo ajustar esas referencias.`
      case 'mover_entre_secciones': return `No moví la pregunta porque quedaría en otra parte del examen y cambiaría su clasificación; ${base}`
      case 'seccion_vacia': return `Si quito esas preguntas, su parte quedaría vacía; ${base} ¿Quieres eliminar la parte completa?`
      case 'sin_reactivos': return `No puedo dejar el documento sin preguntas; ${base}`
      case 'sin_cambios': return 'La pregunta ya está en esa posición; el documento sigue igual.'
      case 'rubrica_sin_dependencias': return `Por ahora no puedo quitar ni mover partes de una rúbrica sin rehacer su escala; ${base}`
      case 'claves_fuera_de_la_seccion': return `Las respuestas de esa sección están en otra parte del documento y no puedo cambiarlas por separado con seguridad; ${base}`
      case 'cantidad_en_subtitulo': return `Un subtítulo indica cuántas preguntas tiene esa parte y quedaría desactualizado; ${base}`
      default: return `No pude hacer ese cambio sin afectar otras partes del documento, ${base}`
    }
  }
  return null
}

// Mapa COMPACTO para el clasificador: identificadores y rótulos breves,
// nunca el contenido completo.
export function mapaCompacto(mapa: MapaDocumento): string {
  const lineas: string[] = []
  const reactivos = mapa.unidades.filter((u) => u.tipo === 'reactivo')
  const conRotulos = reactivos.length <= 40
  for (const s of mapa.unidades.filter((u) => u.tipo === 'seccion')) {
    const parrafos = mapa.unidades.filter((u) => u.tipo === 'parrafo' && u.padre === s.id)
    const propios = reactivos.filter((r) => r.padre === s.id)
    let l = `${s.id} «${s.rotulo}»`
    if (s.rol === 'puntaje') l += ' (puntaje/escala)'
    if (s.rol === 'claves') l += ' (respuestas)'
    if (propios.length) l += ` ${propios[0].id}–${propios[propios.length - 1].id}`
    if (parrafos.length === 1) l += ' (1 párrafo)'
    lineas.push(l)
    if (parrafos.length > 1) parrafos.forEach((p) => lineas.push(`  ${p.id} «${p.rotulo}»`))
    // Defectos del reactivo: por número y, si el número se repite, por ámbito.
    const marca = (u: Unidad) => { const d = mapa.defectos.filter((x) => x.reactivo === u.numero && (x.ambito === undefined ? !leerIdReactivo(u.id)?.seccion : x.ambito === u.ambito)).map((x) => nombreDefecto(x.defecto)); return d.length ? ` ⚠ ${d.join(', ')}` : '' }
    if (conRotulos) propios.forEach((r) => lineas.push(`  ${r.id} «${r.rotulo}»${marca(r)}`))
    else propios.filter((r) => marca(r)).forEach((r) => lineas.push(`  ${r.id}${marca(r)}`))
  }
  if (mapa.unidades.some((u) => u.tipo === 'clave')) lineas.push('Rn = pregunta completa (enunciado, opciones, respuesta y explicación); Rn.clave = SOLO su respuesta y explicación')
  if (reactivos.some((r) => leerIdReactivo(r.id)?.seccion)) lineas.push('Sk.Rn = pregunta n de la sección Sk (la numeración se reinicia en cada sección)')
  if (mapa.defectos.length) lineas.push('⚠ = posible error detectado por la aplicación en esta versión del documento')
  return lineas.join('\n').slice(0, 2400)
}

// Zonas para la generación selectiva: contenido actual, contexto de solo
// lectura y la indicación de cada zona. Encabezado: contexto mínimo (tema,
// grado, fase) del documento.
export type ZonaParaPrompt = { id: string; actual: string; contexto: string | null; indicacion: string }
export function zonasParaPrompt(texto: string, plan: PlanEdicion): { encabezado: string; zonas: ZonaParaPrompt[] } {
  // Vista de una sección: sus zonas, con el contexto mínimo del documento completo.
  if (plan.vista) {
    const { vista, ...propio } = plan
    const primera = mapaDelDocumento(texto).unidades.find((u) => u.tipo === 'seccion')
    const encabezado = primera && primera.rol !== 'reactivos' && primera.inicio < vista.inicio ? texto.slice(primera.inicio, Math.min(primera.fin, primera.inicio + 500)).trim() : ''
    return { encabezado, zonas: zonasParaPrompt(texto.slice(vista.inicio, vista.fin), propio).zonas }
  }
  const mapa = mapaDelDocumento(texto)
  const primera = mapa.unidades.find((u) => u.tipo === 'seccion')
  const encabezado = primera && primera.rol !== 'reactivos' ? texto.slice(primera.inicio, Math.min(primera.fin, primera.inicio + 500)).trim() : ''
  const NOMBRE_ASPECTO: Record<Aspecto, string> = { enunciado: 'el enunciado', opciones: 'las opciones', clave: 'la respuesta correcta', explicacion: 'la explicación' }
  const conjuntoDe = (g: ZonaPorGenerar): Aspecto[] | null => g.aspectos ?? (g.aspecto ? [g.aspecto] : null)
  const accion = (g: ZonaPorGenerar) => { const a = conjuntoDe(g); return `${g.operacion}${a ? ` (solo ${a.map((x) => NOMBRE_ASPECTO[x]).join(' y ')}; conserva exactamente ${TODOS_ASPECTOS.filter((x) => !a.includes(x) && !(x === 'explicacion' && a.includes('clave'))).map((x) => x === 'clave' ? 'la respuesta correcta (su letra y el texto de esa opción)' : NOMBRE_ASPECTO[x]).join(', ') || 'lo demás'})` : ''}` }
  // Defecto detectado (descripción determinista de la auditoría).
  const original = (num: number) => plan.reactivos?.mapeo.find(([, b]) => b === num)?.[0] ?? num
  const defectoDe = (g: ZonaPorGenerar) => {
    const objetivo = plan.defectos.find((d) => d.numero === g.numero)
    if (g.numero === undefined || !objetivo?.solicitados.length) return ''
    const k = original(g.numero)
    const tipos = objetivo.solicitados
    const r = estructuraDe(texto).reactivos.find((x) => x.numero === k)
    const iguales = r && tipos.includes('opciones_equivalentes') ? [...r.opciones].filter(([, o], i, todas) => todas.some(([, p], j) => j !== i && racional(p.texto.trim()) && racional(o.texto.trim()) && iguales_(racional(p.texto.trim())!, racional(o.texto.trim())!))).map(([l]) => `${l})`) : []
    const protegidasG = plan.protegidas[g.numero] ?? []
    return ` Error detectado que debes corregir: ${tipos.map(nombreDefecto).join(', ')}${iguales.length ? ` (las opciones ${iguales.join(' y ')} representan el mismo valor; debe quedar una sola opción correcta y las demás distintas entre sí)` : ''}.${[...new Set(tipos.map((t) => criterioDeDefecto(t)?.texto).filter(Boolean))].map((t) => ` Criterio: ${t}`).join('')}${protegidasG.length ? ` Conserva exactamente las opciones ${protegidasG.map((l) => `${l})`).join(' y ')}.` : ''}`
  }
  const m = plan.reactivos?.despues ?? mapa.reactivos
  // Cantidad final cuando la edición la cambia (zonas que la mencionan).
  const cantidad = plan.reactivos && plan.reactivos.despues !== plan.reactivos.antes ? ` El documento quedará con ${m} preguntas${plan.valorQ && escribirRacional(productoRacional(plan.valorQ, m), separadorDecimal(texto)) ? ` y un total de ${escribirRacional(productoRacional(plan.valorQ, m), separadorDecimal(texto))} puntos` : ''}: cualquier cantidad o total que escribas debe coincidir.` : ''
  // Instrucciones de reactivo y clave derivadas del PLAN (qué zonas del mismo
  // reactivo se generan y con qué aspectos) y de la estructura canónica (el
  // encabezado real de su clave), nunca de un formato supuesto.
  const reactivosCanonicos = estructuraDe(texto).reactivos
  const zonaDe = (num: number, sufijo: string) => plan.generar.find((x) => x.numero === num && x.unidad === `R${num}${sufijo}`)
  // ¿Las opciones del reactivo se escriben de nuevo en este plan? ¿Y su
  // respuesta correcta puede cambiar (aspecto «clave» libre en su zona)?
  const opcionesNuevas = (num: number) => { const z = zonaDe(num, ''); if (!z) return false; const a = conjuntoDe(z); return !a || a.includes('opciones') }
  const claveLibre = (num: number) => { const z = zonaDe(num, '.clave'); if (!z) return false; const a = conjuntoDe(z); return !a || a.includes('clave') }
  // Encabezado real de la clave hasta su letra («PREGUNTA 10 — Respuesta correcta:»).
  // Formato REAL de la clave vigente: su renglón (renumerado si aplica), el
  // encabezado hasta la letra y si después de la letra va el texto de la opción.
  const formatoClave = (g: ZonaPorGenerar): { renglon: string; encabezado: string | null; conTexto: boolean } | null => {
    const k = original(g.numero!)
    const c = reactivosCanonicos.find((r) => r.numero === k)?.claves.find((x) => x.inicio >= g.inicio && x.inicio < g.fin)
    if (!c) return null
    const renglon = renglonDeClave(texto, c.inicio, k, g.numero!)
    if (!c.letra) return { renglon, encabezado: null, conTexto: false }
    const m = renglon.match(new RegExp(`^(.*?)(?:^|[\\s(*])${c.letra}\\s*[).:—–-]?(.*)$`, 'i'))
    return { renglon, encabezado: m?.[1]?.trim() || null, conTexto: !!m?.[2]?.replace(/[\s).:—–-]/g, '') }
  }
  const instruccionClave = (g: ZonaPorGenerar): string => {
    const nuevoFormato = plan.formatos?.[g.numero!]
    if (nuevoFormato && FORMATO_SIN_OPCIONES.has(nuevoFormato.formato) && claveLibre(g.numero!)) return `Escribe la respuesta correcta del reactivo ${g.numero} en su formato nuevo (${NOMBRE_FORMATO[nuevoFormato.formato]}), como texto y sin letra de opción, y su explicación si la clave actual la tiene; empieza con el mismo encabezado de la clave actual.`
    const num = g.numero!
    const a = conjuntoDe(g)
    const f = formatoClave(g)
    // Respuesta no autorizada: su renglón se conserva literal (lo exige el validador).
    if (!claveLibre(num) && f) return `Conserva literalmente su primer renglón «${f.renglon}» y escribe debajo solo lo que pide la acción. ${opcionesNuevas(num) ? `Las opciones de la pregunta ${num} cambian, pero la respuesta correcta se conserva; la explicación debe referirse a las opciones nuevas.` : ''}`.trim()
    const formato = f?.encabezado ? `Empieza exactamente con «${f.encabezado}», seguido ${f.conTexto ? 'de la letra y el texto de la opción correcta' : 'solo de la letra de la opción correcta'}, como la clave actual; no agregues otra numeración.` : 'Usa el mismo formato que su contenido actual, sin agregar otra numeración.'
    const zonaPregunta = zonaDe(num, '')
    const letra = opcionesNuevas(num) && claveLibre(num)
      ? `La pregunta ${num} se escribe de nuevo en la zona R${num}: la letra debe ser una de sus opciones NUEVAS y la explicación debe referirse a esas opciones, no a las del contenido actual.`
      : opcionesNuevas(num) ? `Las opciones de la pregunta ${num} cambian, pero la respuesta correcta se conserva (misma letra y mismo texto de esa opción); la explicación debe referirse a las opciones nuevas.`
      : a && !a.includes('clave') ? 'Conserva exactamente la letra y el texto de la respuesta correcta actual.'
      : `${zonaPregunta ? `Las opciones de la pregunta ${num} no cambian` : `La pregunta ${num} no cambia${g.contexto ? ' (se muestra como contexto)' : ''}`}: la letra debe ser una de sus opciones actuales.`
    return `Escribe la respuesta correcta y su explicación de la pregunta ${num}. ${formato} ${letra}`
  }
  // Reactivo que hoy no tiene respuesta, solución ni explicación (contenido del
  // alumno) y sin petición expresa del docente: no se le agregan.
  const sinRespuestas = (num: number) => !plan.respuestasSolicitadas && !reactivosCanonicos.find((r) => r.numero === original(num))?.claves.length && renglonesDeSolucion(zonasDeReactivos(texto).filter((z) => z.numero === original(num)).map((z) => texto.slice(z.inicio, z.fin)).join('\n')) === 0
  const instruccionReactivo = (g: ZonaPorGenerar, agrupada: boolean): string => {
    const num = g.numero!
    const nuevas = opcionesNuevas(num) && claveLibre(num)
    const respuesta = agrupada
      ? `. SIN su respuesta: la respuesta va en la zona R${num}.clave${zonaDe(num, '.clave') && nuevas ? ' y debe corresponder a las opciones que escribas aquí' : ''}`
      : sinRespuestas(num) ? ', sin respuestas, soluciones ni explicaciones: es contenido para el alumno (conserva o escribe solo sus espacios de respuesta)'
      : `, con su respuesta correcta y su explicación como la actual${nuevas ? ', correspondientes a las opciones que escribas' : ''}`
    const formato = plan.formatos?.[num]
    if (formato) return `Escribe el reactivo ${num} completo con el número ${num}, ahora como ${NOMBRE_FORMATO[formato.formato]}${formato.opciones ? ` con ${formato.opciones} opciones` : ''}, que es el formato que pidió el docente${FORMATO_SIN_OPCIONES.has(formato.formato) ? ', sin opciones con letra' : ''}${respuesta}.`
    return `Escribe la pregunta ${num} completa con el número ${num}, el mismo formato y la misma cantidad de opciones${respuesta}.`
  }
  // Total exacto para las instrucciones (nunca un residuo de coma flotante).
  const totalTexto = plan.valorQ ? escribirRacional(productoRacional(plan.valorQ, m), separadorDecimal(texto)) : null
  const modeloPuntaje = modeloDePuntaje(texto, mapa.reactivos)
  const canonico = plan.valorQ && modeloPuntaje?.escala ? ` ${lineaPuntajeCanonico({ reactivos: m, valor: plan.valorQ, bruto: productoRacional(plan.valorQ, m), escala: modeloPuntaje.escala.maximo.q, porcentaje: modeloPuntaje.escala.porcentaje, separador: separadorDecimal(texto) })}` : ''
  const zonas = plan.generar.map((g): ZonaParaPrompt => {
    const actual = texto.slice(g.inicio, g.fin)
    const contexto = g.contexto ? texto.slice(g.contexto.inicio, g.contexto.fin) : null
    const agrupada = mapa.modoClaves === 'agrupada'
    let indicacion: string
    if (g.motivo === 'dependencia' && g.solicitadas?.length) {
      const pedidas = mapa.unidades.filter((u) => u.tipo === 'seccion' && g.solicitadas!.some((q) => traslapan(u, q)))
      indicacion = `Ajusta estas secciones de puntaje y escala a ${m} reactivos${totalTexto ? ` (total: ${totalTexto} puntos)` : ''}${canonico}, sin huecos ni traslapes y con sus mismos títulos. En ${pedidas.map((u) => `«${u.rotulo}»`).join(' y ')} aplica además la instrucción del maestro (${g.solicitadas.map((q) => q.operacion).join(', ')}); en las demás cambia SOLO las cifras y conserva sus niveles y descripciones.`
    }
    else if (g.motivo === 'dependencia') indicacion = `Ajusta esta sección de puntaje y escala a ${m} reactivos${totalTexto ? ` (total: ${totalTexto} puntos)` : ''}${canonico}: cambia SOLO las cifras para que la escala vaya de 0 al total sin huecos ni traslapes; conserva exactamente sus títulos, sus niveles y las descripciones de cada nivel. No agregues ni quites niveles.`
    else if (esIdClave(g.unidad)) indicacion = `${defectoDe(g).trim() ? defectoDe(g).trim() + ' ' : ''}Acción: ${accion(g)}. ${instruccionClave(g)}`
    else if (esIdReactivo(g.unidad)) indicacion = `${defectoDe(g).trim() ? defectoDe(g).trim() + ' ' : ''}Acción: ${accion(g)}. ${instruccionReactivo(g, agrupada)}`
    else if (/\.P\d+$/.test(g.unidad)) indicacion = `Acción: ${accion(g)}. Escribe el párrafo nuevo.${cantidad}`
    else if (g.unidad.includes('+')) indicacion = `Acción: ${accion(g)}. Escribe estas secciones COMPLETAS, con sus mismos títulos (${g.unidad.split('+').map((id) => `«${mapa.unidades.find((u) => u.id === id)?.rotulo ?? id}»`).join(' y ')}).${cantidad}`
    else indicacion = `Acción: ${accion(g)}. Escribe el contenido nuevo de la sección «${mapa.unidades.find((u) => u.id === g.unidad)?.rotulo ?? g.unidad}», SIN su título (el título se conserva).${cantidad}`
    return { id: g.unidad, actual, contexto, indicacion }
  })
  return { encabezado, zonas }
}

// Telemetría sin contenido.
export function lineaEdicion(d: DecisionEdicion): string {
  if (d.via !== 'parches') return `[EDICION] via=${d.via}${'motivo' in d ? ` motivo=${d.motivo}` : ''}${d.via === 'aclaracion' && d.objetivos.length ? ` objetivos=${d.objetivos.join(',')}` : ''}`
  const p = d.plan
  return `[EDICION] via=parches cambios=${p.cambios.map((c) => `${c.operacion}:${c.objetivo.join('+')}`).join(',')}${p.fusiones.length ? ` fusionados=${p.fusiones.join(',')}` : ''}${p.mencionadas.length ? ` dependencias_mencionadas=${p.mencionadas.join(',')}` : ''}${p.defectos.length ? ` defectos=${p.defectos.map((d) => `${d.numero}:${d.solicitados.join('+') || '-'}`).join(',')}` : ''} parches=${p.parches.length} generar=${p.generar.map((g) => g.unidad).join(',') || '-'} dependencias=${p.dependencias.join('+') || '-'} reactivos=${p.reactivos ? `${p.reactivos.antes}->${p.reactivos.despues}` : '-'}`
}


// ---------- Revisión semántica localizada (CORRECCION_SEMANTICA) ----------
//
// Última etapa del motor único de calidad, después de la validación
// determinista y la reparación programática. UNA llamada como máximo (la
// misma de la reparación: llamarModeloReparacion) y solo si hay incidencias:
// defectos comprobados sin reparar, dependencias semánticas pendientes o
// señales semánticas. Cada reactivo se planifica como una edición parcial
// (corregir:Rn con los aspectos que su incidencia requiere, intersecados con
// el alcance autorizado), el modelo devuelve un veredicto y, si corrige, el
// contenido de esas zonas; cada corrección se ensambla y se valida sola con
// los controles deterministas. Un defecto comprobado solo desaparece si la
// validación determinista lo confirma; un veredicto «legitimo» descarta una
// señal sin afirmar exactitud.

// tokensSalida incluye el razonamiento adaptativo (con effort medium, Haiku 5.5
// razonó 1 600–2 600 tokens en la evaluación real): reservaRazonamiento se
// descuenta antes de admitir reactivos por el tamaño estimado de su respuesta.
export const LIMITES_SEMANTICA = { tiempoMs: 20_000, tokensSalida: 8_000, reservaRazonamiento: 4_000, esfuerzo: 'medium' as const, reactivos: 12, zonas: 24, presupuestoUsd: 0.01, evidencia: 1_500 }
// Rendimiento OBSERVADO de Haiku 5.5 en la revisión (evaluaciones de las fases 2
// y 2B y Preview del 25-dic, 8 llamadas): ≈ 600 ms fijos + 3.8 ms por token de
// salida (razonamiento incluido); la entrada pesa poco. Salida probable por
// reactivo según su complejidad (tokens de sus zonas), no un número fijo de
// reactivos. Se admite lo que cabe en el 70 % del tiempo, por prioridad: mejor
// revisar bien lo prioritario que perderlo todo por tiempo agotado.
export const RENDIMIENTO_REVISION = { fijoMs: 600, msPorTokenSalida: 3.8, msPorTokenEntrada: 0.02, salidaBase: 150, salidaPorTokenZona: 2, margen: 0.7 }
// Revisión INTEGRAL (REVISION_INTEGRAL): todas las unidades del material en UNA
// llamada, salida solo de hallazgos. Presupuesto adaptativo: entran todas si
// caben en estos límites; si no, por prioridad (la selección de riesgo ordena)
// y la cobertura queda declarada como parcial. Rendimiento OBSERVADO de Sonnet
// 5.6 en la evaluación del 28-dic (13 materiales): 3.6–21.6 s con 0.5–3.8 K
// tokens de salida (razonamiento incluido) ≈ 1.5 s fijos + 5.5 ms por token.
export const LIMITES_INTEGRAL = { tiempoMs: 45_000, tokensSalida: 12_000, reservaRazonamiento: 4_000, esfuerzo: 'medium' as const, reactivos: 30, zonas: 140, presupuestoUsd: 0.2, evidencia: 1_500, entradaTokens: 12_000 }
export const MINIMO_INTEGRAL_MS = 8_000
export const RENDIMIENTO_INTEGRAL = { fijoMs: 1_500, msPorTokenSalida: 5.5, msPorTokenEntrada: 0.02, salidaPorUnidad: 40, fraccionConHallazgo: 0.3, margen: 0.7 }
// Prioridad: defectos comprobados → contradicciones (dependencias de una
// sustitución) → afirmaciones de riesgo factual o conceptual (precisión) →
// señales de posible deterioro pedagógico (distractores condicionados).
export type MotivoSeleccion = 'defecto' | 'dependencia' | 'conceptual' | 'precision' | 'senal'
const PRIORIDAD: Record<MotivoSeleccion, number> = { defecto: 0, dependencia: 1, conceptual: 2, precision: 3, senal: 4 }
// conceptual: unidad elegida por la selección conceptual (lib/verificacion/
// seleccionConceptual.ts) con sus razones y SU evidencia del turno (estado y
// extracto); una candidatura, nunca un veredicto.
// sintetica: unidad incluida solo por la revisión integral (sin candidatura propia).
type IncidenciaConceptual = { razones: string[]; estado: string; evidencias: { id: string; estado: string; extracto: string; procedencia: string }[]; premisa: boolean; sintetica?: boolean }
type Incidencia = { numero: number; motivo: MotivoSeleccion; defectos: string[]; senales: { letra: string; tipo: string }[]; dependencia: boolean; precision: { senales: string[]; oraciones: string[] } | null; conceptual?: IncidenciaConceptual | null }
// Señales del analizador de precisión (riesgo.ts) que proponen un reactivo a
// revisión: definiciones o equivalencias, condiciones necesarias, absolutos y
// generalizaciones de clase (marcadores del idioma, sin temas). Una señal es
// una CANDIDATURA, nunca un defecto; como máximo LIMITE_PRECISION por material.
const SENALES_PRECISION = new Set(['equivalencia_o_definicion', 'condicion_necesaria', 'absoluto', 'generalizacion_de_clase'])
const LIMITE_PRECISION = 4
function candidatosDePrecision(texto: string): { numero: number; senales: string[]; oraciones: string[] }[] {
  const zonas = zonasDeReactivos(texto)
  return reactivosDe(texto).map((r) => {
    const propio = zonas.filter((z) => z.numero === r.numero).map((z) => texto.slice(z.inicio, z.fin)).join('\n')
    const marcadas = afirmacionesDe(propio).filter((x) => x.length > 25).map((x) => ({ x, s: senalesDeRevision(x).filter((y) => SENALES_PRECISION.has(y)) })).filter((y) => y.s.length)
    return { numero: r.numero, senales: [...new Set(marcadas.flatMap((y) => y.s))], oraciones: marcadas.slice(0, 3).map((y) => y.x.slice(0, 180)) }
  }).filter((x) => x.senales.length).sort((a, b) => b.senales.length - a.senales.length || a.numero - b.numero).slice(0, LIMITE_PRECISION)
}
// validacion: qué respalda una corrección aceptada. «determinista»: los
// defectos comprobados desaparecieron según los validadores; «modelo»: solo
// el criterio del modelo (señales o dependencias: que una señal léxica ya no
// aparezca NO es una corrección comprobada).
export type SeveridadHallazgo = 'critica' | 'mayor' | 'menor'
export type ResultadoRevisionReactivo = { numero: number; motivo: MotivoSeleccion; resultado: 'completa' | 'parcial' | 'descartada' | 'rechazada' | 'pendiente' | 'omitida'; detalle: string; dimension?: string; resolucion?: string; confirmadoPorModelo?: boolean; validacion?: 'determinista' | 'modelo'; severidad?: SeveridadHallazgo; confianza?: string }
// Hallazgo menor de la revisión integral: observación INTERNA (no se aplica, no
// genera aviso, nunca se da por resuelto). Sin contenido del material.
// LIMITACIÓN: solo viaja en el resultado y en la telemetría (conteos por número,
// severidad y motivo); el contenido individual (problema, propuesta) no se
// conserva para análisis posterior (requeriría una migración).
export type ObservacionInterna = { numero: number; severidad: SeveridadHallazgo; motivo: string; dimension: string | null }
// Trazabilidad de un hallazgo (sin contenido): zonas propuestas y, si se
// ensamblaron, su longitud y huella antes/después; motivo, severidad,
// confianza, resultado, guardián que decidió y datos nuevos sin respaldo (conteo).
export type TrazaHallazgo = { numero: number; motivo: string; severidad: SeveridadHallazgo | null; confianza: string | null; resultado: string; guardian: string; zonas: { id: string; antes?: number; despues?: number; huellaAntes?: string; huellaDespues?: string }[]; datosNuevos: number }
export type ResultadoRevisionSemantica = {
  texto: string
  modo: 'operativo' | 'observacion'
  estado: 'sin_incidencias' | 'revisada' | 'omitida' | 'error'
  motivoError?: string
  seleccionados: number
  // Unidades elegibles (incidencias deterministas ∪ selección conceptual, en su alcance)
  // y tiempo estimado de la llamada admitida.
  elegibles: number
  tiempoEstimadoMs: number
  omitidos: { presupuesto: number; alcance: number; limite: number; tiempo: number }
  reactivos: ResultadoRevisionReactivo[]
  // Defectos que la revisión confirmó con justificación y siguen sin resolver.
  residualesSemanticos: Residual[]
  llamadas: number
  uso: { entrada: number; salida: number; cacheEscritura?: number; cacheLectura?: number }
  costoUsd: number | null
  ms: number
  // Solo en la revisión integral: modelo, unidades del material y observaciones internas.
  // costoMaximoUsd: tope efectivo de la llamada (entrada estimada + max_tokens a la tarifa real); costoUsd es el real.
  integral?: { modelo: string; unidades: number; observaciones: ObservacionInterna[]; costoMaximoUsd?: number; trazas: TrazaHallazgo[] }
}

// Selección determinista (sin IA) por reactivo, con su prioridad.
export function incidenciasSemanticas(texto: string, reparacion: Pick<ResultadoReparacion, 'reactivos'> | null = null, o: { precision?: boolean } = {}): Incidencia[] {
  const porNumero = new Map<number, Incidencia>()
  const de = (n: number, motivo: MotivoSeleccion) => {
    const x = porNumero.get(n) ?? { numero: n, motivo, defectos: [], senales: [], dependencia: false, precision: null }
    if (PRIORIDAD[motivo] < PRIORIDAD[x.motivo]) x.motivo = motivo
    porNumero.set(n, x)
    return x
  }
  for (const r of residualesDe(texto)) if (r.reactivo !== null && aspectosDeDefectos([r.defecto])) de(r.reactivo, 'defecto').defectos.push(r.defecto)
  for (const x of reparacion?.reactivos ?? []) if (x.resultado === 'aplicada' && x.semantica === 'pendiente') de(x.numero, 'dependencia').dependencia = true
  if (o.precision) for (const c of candidatosDePrecision(texto)) de(c.numero, 'precision').precision = { senales: c.senales, oraciones: c.oraciones }
  const reactivos = reactivosDe(texto)
  for (const sl of senalesSemanticas(texto)) {
    const r = reactivos.find((y) => y.numero === sl.reactivo)
    for (const d of r ? distractoresDe(r) : []) if (!de(sl.reactivo, 'senal').senales.some((z) => z.letra === d.letra)) de(sl.reactivo, 'senal').senales.push(d)
  }
  return [...porNumero.values()].sort((a, b) => PRIORIDAD[a.motivo] - PRIORIDAD[b.motivo] || a.numero - b.numero)
}
const distractoresDe = (r: Reactivo) => distractoresCondicionados(r)

// Incidencias deterministas + unidades de reactivo elegidas por la selección
// conceptual (la prosa no se corrige en el flujo operativo). Orden: prioridad
// del motivo y, entre conceptuales, la prioridad de la selección.
export function conSeleccionConceptual(incidencias: Incidencia[], seleccion: Pick<SeleccionConceptual, 'seleccionadas' | 'evidencias'>): Incidencia[] {
  const porNumero = new Map(incidencias.map((x) => [x.numero, { ...x }]))
  const prioridad = new Map<number, number>()
  for (const u of seleccion.seleccionadas) {
    if (u.reactivo === null) continue
    const x = porNumero.get(u.reactivo) ?? { numero: u.reactivo, motivo: 'conceptual' as MotivoSeleccion, defectos: [], senales: [], dependencia: false, precision: null }
    // Una incidencia determinista conserva su motivo (es más específica); la selección le agrega su contexto.
    x.conceptual = { razones: u.razones, estado: u.estadoEvidencia, premisa: u.razones.includes('premisa'), evidencias: u.evidencias.flatMap((id) => { const e = seleccion.evidencias.find((y) => y.id === id); return e ? [{ id, estado: u.estadosEvidencia?.[id] ?? e.estado, extracto: e.extracto, procedencia: e.procedencia }] : [] }) }
    porNumero.set(u.reactivo, x)
    prioridad.set(u.reactivo, u.prioridad)
  }
  return [...porNumero.values()].sort((a, b) => PRIORIDAD[a.motivo] - PRIORIDAD[b.motivo] || (prioridad.get(b.numero) ?? 0) - (prioridad.get(a.numero) ?? 0) || a.numero - b.numero)
}
const RAZON: Record<string, string> = { premisa: 'el enunciado afirma una premisa', respuesta: 'respuesta correcta', explicacion: 'explicación', relacion_conceptual: 'relación entre conceptos', identidad_terminologica: 'equivalencia o nombre de términos', dato_cuantitativo: 'datos cuantitativos o fechas', posible_contradiccion: 'la evidencia trata lo mismo y no sostiene todo lo afirmado', distractor_con_evidencia: 'un distractor coincide con la evidencia' }
const ESTADO: Record<string, string> = { respaldo_comprobado: 'respalda los datos (no necesariamente la interpretación)', posible_contradiccion: 'trata lo mismo y NO sostiene todo lo afirmado', evidencia_insuficiente: 'relacionada, insuficiente para respaldar', evidencia_disponible: 'material del turno pertinente, sin evaluar', sin_evidencia: 'sin evidencia del turno (no significa que sea falso)' }
// Estado breve de una evidencia compartida para la afirmación que la referencia.
const ESTADO_BREVE: Record<string, string> = { respaldo_comprobado: 'respalda los datos, no necesariamente la interpretación', posible_contradiccion: 'trata lo mismo y no lo sostiene todo', evidencia_insuficiente: 'insuficiente', evidencia_disponible: 'pertinente, sin evaluar' }

// Aspectos que requiere cada incidencia (catálogo → aspectos).
function aspectosDeIncidencia(x: Incidencia): Aspecto[] | null {
  const a = new Set<Aspecto>()
  if (x.defectos.length) { const d = aspectosDeDefectos(x.defectos); if (!d) return null; d.forEach((y) => a.add(y)) }
  if (x.dependencia) a.add('explicacion')
  if (x.senales.length) { a.add('opciones'); a.add('explicacion') }
  // Precisión (candidatura): intervención mínima — explicación, opciones y
  // clave; NUNCA el enunciado (su objeto y su tema son del docente o del
  // material). El enunciado solo cambia si un alcance autorizado lo incluye.
  if (x.precision) (['explicacion', 'opciones', 'clave'] as Aspecto[]).forEach((y) => a.add(y))
  // Conceptual: el reactivo como unidad coherente; el enunciado solo si afirma una
  // premisa (y siempre sujeto a los permisos del contenido del docente).
  if (x.conceptual) { (['explicacion', 'opciones', 'clave'] as Aspecto[]).forEach((y) => a.add(y)); if (x.conceptual.premisa) a.add('enunciado') }
  return TODOS_ASPECTOS.filter((y) => a.has(y))
}

const ESQUEMA_REVISION = {
  type: 'object',
  properties: {
    reactivos: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          numero: { type: 'integer' },
          veredicto: { type: 'string', enum: ['corregir', 'legitimo', 'no_reparable', 'incierto'] },
          dimension: { type: 'string', enum: ['factual', 'conceptual', 'didactica', 'coherencia', 'distractores', 'evidencia'] },
          motivo: { type: 'string', enum: ['condicion_irrelevante', 'condicion_pertinente', 'opciones_equivalentes', 'explicacion_desactualizada', 'explicacion_incorrecta', 'imprecision_conceptual', 'contradiccion', 'respuesta_incorrecta', 'sin_defecto', 'requiere_enunciado', 'ambiguedad', 'premisa_incorrecta', 'generalizacion_indebida', 'confusion_conceptos', 'causalidad_incorrecta', 'certeza_injustificada', 'posible_desactualizacion', 'problema_didactico', 'simplificacion_valida'] },
          problema: { type: 'string' },
          resolucion: { type: 'string', enum: ['completa', 'parcial', 'no_aplica'] },
          impacto: { type: 'string', enum: ['respuesta', 'aprendizaje', 'ninguno'] },
          zonas: { type: 'array', items: { type: 'object', properties: { id: { type: 'string' }, contenido: { type: 'string' } }, required: ['id', 'contenido'], additionalProperties: false } },
        },
        required: ['numero', 'veredicto', 'dimension', 'motivo', 'problema', 'resolucion', 'impacto', 'zonas'],
        additionalProperties: false,
      },
    },
  },
  required: ['reactivos'],
  additionalProperties: false,
}
// Revisión integral: las unidades correctas solo por número; los hallazgos con
// severidad, confianza, impacto, respaldo y exactitud (separados) y la reparación.
const ESQUEMA_INTEGRAL = {
  type: 'object',
  properties: {
    correctos: { type: 'array', items: { type: 'integer' } },
    reactivos: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          ...ESQUEMA_REVISION.properties.reactivos.items.properties,
          severidad: { type: 'string', enum: ['critica', 'mayor', 'menor'] },
          confianza: { type: 'string', enum: ['alta', 'media', 'baja'] },
          respaldo: { type: 'string', enum: ['respaldado', 'contradicho', 'sin_evidencia'] },
          exactitud: { type: 'string', enum: ['exacto', 'impreciso', 'incorrecto'] },
        },
        required: [...ESQUEMA_REVISION.properties.reactivos.items.required, 'severidad', 'confianza', 'respaldo', 'exactitud'],
        additionalProperties: false,
      },
    },
  },
  required: ['correctos', 'reactivos'],
  additionalProperties: false,
}
// Motivos que confirman un defecto (justificación concreta del modelo).
const MOTIVOS_DEFECTO = new Set(['imprecision_conceptual', 'condicion_irrelevante', 'opciones_equivalentes', 'explicacion_desactualizada', 'explicacion_incorrecta', 'contradiccion', 'respuesta_incorrecta', 'ambiguedad', 'premisa_incorrecta', 'generalizacion_indebida', 'confusion_conceptos', 'causalidad_incorrecta', 'certeza_injustificada', 'posible_desactualizacion', 'problema_didactico'])

export function instruccionesRevisionSemantica(): string {
  return [
    'Revisión semántica localizada: revisas reactivos de materiales educativos de educación básica en México (cualquier campo formativo, asignatura y nivel). Recibes SOLO los reactivos con una incidencia detectada por el sistema y, de cada uno, solo las zonas que puedes cambiar.',
    'Mínima intervención. Una incidencia o señal NO es por sí misma un defecto: es un aviso para que revises. Analiza el significado completo del enunciado, las opciones con sus condiciones, la clave y la explicación. Interviene SOLO si hay un defecto concreto que afecta la exactitud, la coherencia, la unicidad de la respuesta correcta o el propósito pedagógico. Si tienes una duda razonable, conserva el contenido (veredicto «legitimo»).',
    'Evalúa cada distractor por su significado completo, su plausibilidad, su pertinencia pedagógica y su relación con el propósito del reactivo: no lo cambies solo por contener una condición, compartir un valor con la respuesta o repetirla en parte. Una condición legítima se conserva. Una condición artificial justifica corregir cuando, leído completo, el distractor también resulta correcto, introduce ambigüedad, permite adivinar la respuesta sin comprender el contenido o deteriora claramente la calidad del reactivo.',
    'Motivo (exactamente uno): «opciones_equivalentes» solo si dos o más opciones valen lo mismo; «condicion_irrelevante» si una condición ajena convierte en defectuoso un distractor; «condicion_pertinente» si la condición lo vuelve legítimamente incorrecto; «explicacion_incorrecta» si la explicación tiene un error de contenido u operación; «imprecision_conceptual» si un dato, concepto o término del reactivo es inexacto o impreciso (aunque la clave sea la esperada), según la evidencia disponible o el conocimiento establecido; «explicacion_desactualizada» si cita opciones o valores que ya no existen; «contradiccion» si pregunta, opciones, clave y explicación no concuerdan; «respuesta_incorrecta» si la clave no es la respuesta correcta; «sin_defecto» si no hay defecto; «ambiguedad» o «requiere_enunciado» si no se puede corregir con seguridad en las zonas que recibes (veredicto «no_reparable»).',
    'Si corriges (veredicto «corregir»), cambia lo mínimo y escribe el contenido COMPLETO de cada zona que cambies, con el mismo formato, numeración y nivel; omite las zonas que no cambian. Debe quedar exactamente una opción correcta; ningún distractor vale lo mismo que otro ni que la respuesta; la explicación demuestra la respuesta con operaciones correctas, solo menciona opciones que existen y nunca descarta como incorrecta una opción válida.',
    `${JERARQUIA_INSTRUCCIONES} Si recibes la petición del docente, respétala: nunca sustituyas su contenido, su tema ni su intención; corrige solo defectos concretos dentro de las zonas recibidas.`,
    'Revisión conceptual: también recibes reactivos elegidos por su riesgo conceptual (candidatura del sistema, NO un defecto). «dimension»: la principal del juicio (factual, conceptual, didáctica, coherencia, distractores o evidencia). Clasifica: error o imprecisión que confunde al alumno → «corregir»; incertidumbre real → «incierto»; simplificación apropiada para el grado → «legitimo» con «simplificacion_valida»; contenido correcto, estilo o terminología equivalente → «legitimo» con «sin_defecto». No exijas profundidad universitaria ni siembres dudas sobre hechos bien establecidos.',
    'Defectos conceptuales: «premisa_incorrecta» (afirma algo falso o lo atribuye a quien no lo hizo), «generalizacion_indebida», «confusion_conceptos» (también entre acontecimientos relacionados), «causalidad_incorrecta», «certeza_injustificada» (hecho debatido, interpretación, tradición o hipótesis presentados como indiscutibles), «explicacion_incorrecta» (también si no justifica la respuesta), «posible_desactualizacion», «problema_didactico». La evidencia respalda datos, no su interpretación; su ausencia no prueba falsedad. Distingue: simplificar es omitir detalle sin volverse falso; si al simplificar afirma algo incorrecto, es un defecto. Una clase generalizada («todos», «los seres vivos») no es una afirmación universal comprobada si tiene excepciones conocidas. Conceptos relacionados (lo que algo contiene y lo que es, producir y transformar, un proceso y su aproximado opuesto) no son equivalentes. Una fuente oficial respalda que lo dice, no que sea exacto: también simplifica.',
    '«impacto»: «respuesta» si puede cambiar cuál opción es correcta, «aprendizaje» si enseña algo inexacto, «ninguno» si no (una duda genérica). «problema»: el defecto en 15 palabras como máximo, vacío si no hay.',
    'Para «corregir»: identifica el problema exacto y las zonas que dependen de él (enunciado, respuesta, explicación, distractores); cambia lo mínimo suficiente en TODAS; comprueba que lo resuelve sin crear contradicciones, ambigüedad, distractores correctos ni faltas de ortografía, y sin cambiar tema, grado, propósito ni la respuesta salvo que sea el error. La certeza injustificada se resuelve con un matiz mínimo. «resolucion»: «completa» solo si no queda nada del problema, «parcial» si queda algo, «no_aplica» si no corriges.',
    'Conserva el propósito, la dificultad y el contexto curricular del reactivo. No escribas claves de fuentes ni comentarios. Responde únicamente con el JSON del esquema.',
  ].join('\n')
}

// Rúbrica de la revisión INTEGRAL (estática: se reutiliza en caché). Es la
// rúbrica evaluada el 28-dic (corpus congelado de 13 materiales) con las reglas
// de reparación por zonas del revisor; general para cualquier materia y nivel.
export function instruccionesRevisionIntegral(): string {
  return [
    'Revisión conceptual integral: eres el revisor profesional de materiales educativos de educación básica en México (SEP), con el rigor de un especialista de la materia y de un editor de libros de texto. Recibes TODOS los reactivos del material (o los que caben, en orden de prioridad), cada uno con sus zonas: enunciado, opciones, clave y explicación. Revisa cada uno completo y la relación entre sus partes.',
    'Criterios (generales, para cualquier materia):',
    '1. Exactitud: hechos, datos, fechas, atribuciones, definiciones y cálculos correctos. Verifica cada operación y cada clave.',
    '2. Premisas: un enunciado no puede partir de una afirmación falsa o discutible.',
    '3. Generalización: una afirmación universal («todos», «siempre», «los seres vivos», «nunca») es incorrecta si tiene excepciones conocidas relevantes; una simplificación es válida si omite detalle sin volverse falsa. Adecúa la exigencia al nivel: preescolar, primaria y secundaria admiten simplificaciones distintas.',
    '4. Conceptos relacionados no son equivalentes (proceso y producto, parte y todo, producir y transformar, causa y correlación, acontecimientos distintos).',
    '5. Certeza: un hecho discutido, una interpretación o una hipótesis no se presenta como indiscutible.',
    '6. Coherencia: exactamente una opción correcta; la clave señala esa opción; los distractores son inequívocamente incorrectos sin condiciones artificiales; la explicación justifica la respuesta y no contradice el enunciado ni las opciones.',
    '7. Ambigüedad: la pregunta debe tener una sola respuesta defendible.',
    '8. Lengua: ortografía, gramática y caracteres extraños.',
    '9. Respaldo documental ≠ exactitud: la evidencia del turno (si la hay) respalda lo que dice, no que sea exacto; una fuente oficial también simplifica. «respaldo» indica si la evidencia sostiene la afirmación; «exactitud», si la afirmación es exacta. Nunca des por correcta una afirmación solo porque aparece en una fuente. La ausencia de evidencia no prueba falsedad.',
    'No exijas profundidad universitaria ni siembres dudas sobre hechos bien establecidos. Las señales del sistema que acompañan a algunos reactivos (defectos comprobados, riesgos, evidencia) son avisos para revisar, no veredictos.',
    'Respuesta: en «correctos», los números de los reactivos sin hallazgo; en «reactivos», SOLO los que tienen un hallazgo. Cada reactivo recibido aparece exactamente una vez en una de las dos listas; nunca omitas uno.',
    'Por hallazgo: «veredicto» «corregir» (error que corriges), «no_reparable» (error que no se puede corregir con seguridad en las zonas recibidas), «incierto» (duda genuina) o «legitimo» con motivo «simplificacion_valida» (solo si conviene dejar constancia). «severidad» por el impacto REAL en el aprendizaje, no solo por si cambia la clave: «critica» (clave incorrecta, varias opciones correctas, premisa falsa central o dato falso que el alumno aprendería como respuesta); «mayor» (transmite un concepto equivocado o una generalización falsa que el alumno aprendería, aunque la clave no cambie); «menor» (imprecisión sin consecuencias relevantes para lo que se aprende: un término poco preciso, la lengua). Una preferencia de redacción o una simplificación válida para el nivel NO es un hallazgo de error. «confianza»: «alta» solo si estás seguro del error y de que tu corrección lo resuelve sin introducir otro. «impacto»: «respuesta», «aprendizaje» o «ninguno». «problema»: el defecto en 20 palabras como máximo. Motivo: el más preciso del catálogo.',
    'Para «corregir»: cambia lo MÍNIMO y escribe el contenido COMPLETO de cada zona que cambies, con el mismo formato, numeración y nivel; omite las zonas que no cambian. Corrige en TODAS las zonas que dependen del problema (enunciado, respuesta, explicación, distractores) sin crear contradicciones, ambigüedad, distractores correctos ni faltas de ortografía; conserva tema, grado, propósito y dificultad, y no cambies la respuesta salvo que sea el error. Debe quedar exactamente una opción correcta y la explicación solo menciona opciones que existen. Datos: si una cifra, fecha, porcentaje, proporción o nombre es incorrecto, discutible o innecesario y la evidencia del turno no da el correcto, ELIMÍNALO o reformula sin él; nunca lo sustituyas por otro dato que no puedas respaldar con la evidencia recibida (una corrección que introduce un dato específico sin respaldo se rechaza). No conserves una afirmación incorrecta solo porque aparece en una fuente. La certeza injustificada se resuelve con un matiz mínimo. «resolucion»: «completa» solo si no queda nada del problema.',
    `${JERARQUIA_INSTRUCCIONES} Si recibes la petición del docente, respétala: nunca sustituyas su contenido, su tema ni su intención; corrige solo defectos concretos dentro de las zonas recibidas.`,
    'No escribas claves de fuentes ni comentarios. Responde únicamente con el JSON del esquema.',
  ].join('\n')
}

// Validación propia de una corrección (además de ensamblarEdicion): ningún
// defecto nuevo en el material, explicación coherente con las opciones
// vigentes y una sola respuesta correcta cuando es calculable.
const claveResidual = (r: Residual) => `${r.reactivo}:${r.defecto}`
// Efecto de la corrección de un distractor señalado (además de los controles
// deterministas de rechazoDeRevision): enunciado, clave y texto de la
// respuesta correcta intactos; cada opción señalada cambió y ya no contiene la
// respuesta correcta (que la señal léxica desaparezca no basta); la
// explicación no sigue citando la opción retirada. null si se acepta.
const planoRevision = (t: string) => t.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z0-9ñ]+/g, ' ').trim()
function efectoSobreDistractor(antes: string, despues: string, numero: number, senales: { letra: string }[]): string | null {
  const a = reactivosDe(antes).find((y) => y.numero === numero)
  const d = reactivosDe(despues).find((y) => y.numero === numero)
  if (!a || !d) return 'estructura'
  if (planoRevision(a.enunciado) !== planoRevision(d.enunciado)) return 'enunciado_modificado'
  const la = a.claves.find((c) => c.letra)?.letra ?? null, ld = d.claves.find((c) => c.letra)?.letra ?? null
  if (la !== ld) return 'clave_modificada'
  const correcta = la ? planoRevision(d.opciones.get(la)?.texto ?? '') : ''
  if (la && correcta !== planoRevision(a.opciones.get(la)?.texto ?? '')) return 'respuesta_modificada'
  for (const { letra } of senales) {
    const vieja = planoRevision(a.opciones.get(letra)?.texto ?? ''), nueva = planoRevision(d.opciones.get(letra)?.texto ?? '')
    if (!nueva || nueva === vieja) return 'distractor_sin_cambio'
    if (correcta && ` ${nueva} `.includes(` ${correcta} `)) return 'distractor_repite_respuesta'
    const explicacion = zonasDeReactivos(despues).filter((z) => z.numero === numero).map((z) => planoRevision(despues.slice(z.inicio, z.fin))).join(' ')
    if (vieja.split(' ').length >= 3 && ` ${explicacion} `.includes(` ${vieja} `)) return 'explicacion_cita_opcion_retirada'
  }
  return null
}
// Coherencia de una corrección conceptual como UNIDAD: si cambian el enunciado o
// la respuesta correcta, su explicación debe actualizarse (nunca correcciones
// aisladas que se contradigan), y el enunciado conserva su tema (propósito).
function coherenciaDeUnidad(antes: string, despues: string, numero: number): string | null {
  const a = reactivosDe(antes).find((y) => y.numero === numero)
  const d = reactivosDe(despues).find((y) => y.numero === numero)
  if (!a || !d) return 'estructura'
  const la = a.claves.find((c) => c.letra)?.letra ?? null, ld = d.claves.find((c) => c.letra)?.letra ?? null
  const enunciado = planoRevision(a.enunciado) !== planoRevision(d.enunciado)
  const respuesta = la !== ld || (!!la && planoRevision(a.opciones.get(la)?.texto ?? '') !== planoRevision(d.opciones.get(ld ?? la)?.texto ?? ''))
  const explicacion = (t: string) => zonasDeReactivos(t).filter((z) => z.numero === numero).slice(1).map((z) => planoRevision(t.slice(z.inicio, z.fin))).join(' ')
  if ((enunciado || respuesta) && explicacion(antes).split(' ').length > 6 && explicacion(antes) === explicacion(despues)) return 'explicacion_sin_actualizar'
  // Tema conservado: la misma respuesta correcta (se corrigió la premisa, no la pregunta) o el mismo vocabulario.
  if (enunciado && respuesta) {
    const terminos = (t: string) => new Set(planoRevision(t).split(' ').filter((w) => w.length >= 5))
    const ta = terminos(a.enunciado), td = terminos(d.enunciado)
    if (ta.size && [...ta].filter((w) => td.has(w)).length / ta.size < 0.4) return 'tema_cambiado'
  }
  return null
}
function rechazoDeRevision(antes: string, despues: string, numero: number): string | null {
  const previos = new Set(residualesDe(antes, { textoMezclado: true }).map(claveResidual))
  if (residualesDe(despues, { textoMezclado: true }).some((r) => !previos.has(claveResidual(r)))) return 'defecto_nuevo'
  if (dependenciaDeSustitucion(antes, despues, numero) === 'obsoleta') return 'explicacion_desactualizada'
  const d = reactivosDe(despues).find((x) => x.numero === numero)
  if (!d) return 'estructura'
  const ed = evaluarReactivo(d)
  if (ed.verificable && (ed.correctas.length !== 1 || (d.claves.some((c) => c.letra) && ed.letraClave !== ed.correctas[0]))) return 'clave_no_unica'
  if (ed.letraClave && explicacionNombraOtraLetra(despues, d, ed.letraClave)) return 'explicacion_contradictoria'
  // La explicación solo menciona opciones que existen.
  const renglonesOpcion = new Set((d.apariciones ?? [...d.opciones.values()]).map((o) => o.inicio))
  for (const z of zonasDeReactivos(despues).filter((x) => x.numero === numero)) {
    let pos = z.inicio
    for (const linea of despues.slice(z.inicio, z.fin).split('\n')) {
      const esOpcion = renglonesOpcion.has(pos) || pos === d.inicio
      pos += linea.length + 1
      if (esOpcion) continue
      for (const m of linea.matchAll(/(?<![\p{L}\d])([a-hA-H])\)/gu)) if (!d.opciones.has(m[1].toLowerCase()) && !d.opciones.has(m[1])) return 'opcion_inexistente'
    }
  }
  return null
}

type ClienteRevision = Parameters<typeof llamarModeloReparacion>[0]
export async function revisionSemanticaLocalizada(cliente: ClienteRevision, texto: string, o: {
  reparacion?: Pick<ResultadoReparacion, 'reactivos'> | null
  destino?: ContextoEducativo | null
  evidencia?: string
  // Alcance autorizado por reactivo (edición parcial): null = sin restricción.
  permitidos?: (numero: number) => Aspecto[] | null
  // Proponer a revisión las afirmaciones de riesgo factual o conceptual (perfil del turno).
  precision?: boolean
  // Petición actual del docente (intención relevante; manda sobre el contexto).
  peticion?: string
  // Selección conceptual (unidades con su evidencia por unidad): reemplaza a la
  // candidatura léxica de precisión y al bloque global de evidencia.
  seleccion?: Pick<SeleccionConceptual, 'seleccionadas' | 'evidencias'> | null
  // Solo evaluación controlada: otro modelo (el flujo operativo usa el de siempre).
  modelo?: string
  // Mismo motor, dos modos: «operativo» aplica lo que validan los validadores;
  // «observacion» decide igual (selección, veredictos, validadores) pero
  // devuelve el texto intacto (pruebas, medición y diagnóstico).
  modo?: 'operativo' | 'observacion'
  // Alcance incremental: solo estos reactivos (los demás tienen constancia de revisión).
  reactivos?: readonly number[]
  senal?: AbortSignal
  limites?: Partial<typeof LIMITES_INTEGRAL>
  // Revisión INTEGRAL: todas las unidades del material (la selección de riesgo
  // solo ordena y, si no caben, decide cuáles entran primero), salida solo de
  // hallazgos y reparación según severidad y confianza.
  integral?: boolean
  // Guardián de evidencia (integral): datos factuales específicos que una
  // reparación introduce sin respaldo en la evidencia del turno (lo inyecta la
  // ruta con esa evidencia; sin él no se comprueba).
  datosSinRespaldo?: (antes: string, despues: string) => string[]
} = {}): Promise<ResultadoRevisionSemantica> {
  const t0 = Date.now()
  const integral = !!o.integral
  const L = { ...(integral ? LIMITES_INTEGRAL : { ...LIMITES_SEMANTICA, entradaTokens: Infinity }), ...o.limites }
  const modelo = o.modelo ?? MODELO_REPARACION
  const base: ResultadoRevisionSemantica = { texto, modo: o.modo ?? 'operativo', estado: 'sin_incidencias', seleccionados: 0, elegibles: 0, tiempoEstimadoMs: 0, omitidos: { presupuesto: 0, alcance: 0, limite: 0, tiempo: 0 }, reactivos: [], residualesSemanticos: [], llamadas: 0, uso: { entrada: 0, salida: 0 }, costoUsd: 0, ms: 0, ...(integral ? { integral: { modelo, unidades: 0, observaciones: [], trazas: [] } } : {}) }
  const priorizadas = o.seleccion || integral ? conSeleccionConceptual(incidenciasSemanticas(texto, o.reparacion ?? null, { precision: false }), o.seleccion ?? { seleccionadas: [], evidencias: [] }) : incidenciasSemanticas(texto, o.reparacion ?? null, { precision: o.precision })
  // Integral: cada reactivo es una unidad revisable como un todo (también su
  // enunciado, sujeto a los permisos); las priorizadas van primero, el resto en orden.
  const unidadIntegral = (x: Incidencia): Incidencia => ({ ...x, conceptual: x.conceptual ? { ...x.conceptual, premisa: true } : { razones: [], estado: 'sin_evidencia', evidencias: [], premisa: true, sintetica: true } })
  const todas = integral ? [...priorizadas.map(unidadIntegral), ...reactivosDe(texto).filter((y) => !priorizadas.some((x) => x.numero === y.numero)).map((y) => unidadIntegral({ numero: y.numero, motivo: 'conceptual', defectos: [], senales: [], dependencia: false, precision: null }))] : priorizadas
  if (base.integral) base.integral.unidades = reactivosDe(texto).length
  // Un número visible repetido en otra sección no identifica su reactivo: esa
  // unidad no se revisa (falla cerrada; su detección determinista sigue).
  const delDocumento = reactivosDe(texto)
  const incidencias = (o.reactivos ? todas.filter((x) => o.reactivos!.includes(x.numero)) : todas).filter((x) => numeroUnicoEnDocumento(delDocumento, x.numero))
  base.elegibles = incidencias.length
  if (!incidencias.length) return { ...base, ms: Date.now() - t0 }
  const omitir = (x: Incidencia, por: keyof ResultadoRevisionSemantica['omitidos'], causa = '') => { base.omitidos[por]++; base.reactivos.push({ numero: x.numero, motivo: x.motivo, resultado: 'omitida', detalle: causa ? `${por}:${causa}` : por }) }
  // Planes por reactivo: aspectos de la incidencia ∩ alcance autorizado.
  type Seleccion = { x: Incidencia; aspectos: Aspecto[]; ids: string[]; caracteres: number; salida: number }
  const seleccion: Seleccion[] = []
  let zonas = 0
  let salidaEstimada = 0
  for (const x of incidencias) {
    const propios = aspectosDeIncidencia(x)
    const autorizados = o.permitidos ? o.permitidos(x.numero) : null
    const aspectos = (propios ?? []).filter((a) => !autorizados || autorizados.includes(a))
    const d = aspectos.length ? planificarEdicion(texto, { cambios: [{ operacion: 'corregir', objetivo: [`R${x.numero}`], aspectos }] } as AlcanceEdicion, null, { porZonas: true }) : null
    if (!d || d.via !== 'parches' || !d.plan.generar.length) { omitir(x, 'alcance', !aspectos.length ? 'sin_aspectos' : !d ? 'sin_plan' : d.via !== 'parches' ? `${d.via}${'motivo' in d ? `.${d.motivo}` : ''}` : 'sin_zonas'); continue }
    if (seleccion.length >= L.reactivos || zonas + d.plan.generar.length > L.zonas) { omitir(x, 'limite'); continue }
    // Respuesta estimada (conservadora: contenido de sus zonas reescrito + estructura) dentro de la salida que deja el razonamiento.
    // Integral: la mayoría de las unidades solo devuelve su número; se estima una fracción con hallazgo y reescritura.
    const reescritura = Math.ceil((d.plan.generar.reduce((t, g) => t + g.fin - g.inicio, 0) / 3) * 1.3) + 60
    const salidaReactivo = integral ? Math.ceil(RENDIMIENTO_INTEGRAL.salidaPorUnidad + RENDIMIENTO_INTEGRAL.fraccionConHallazgo * reescritura) : reescritura
    if (salidaEstimada + salidaReactivo > L.tokensSalida - L.reservaRazonamiento) { omitir(x, 'limite', 'salida'); continue }
    salidaEstimada += salidaReactivo
    zonas += d.plan.generar.length
    seleccion.push({ x, aspectos, ids: d.plan.generar.map((g) => g.unidad), caracteres: d.plan.generar.reduce((t, g) => t + g.fin - g.inicio, 0), salida: salidaReactivo })
  }
  const describir = (x: Incidencia, r: Reactivo | undefined) => [
    ...x.defectos.map((d) => `- Defecto comprobado: ${nombreDefecto(d)}.${criterioDeDefecto(d) ? ` Criterio: ${criterioDeDefecto(d)!.texto}` : ''}`),
    ...(x.dependencia ? ['- Se sustituyeron opciones de este reactivo: la explicación puede depender de valores o textos que ya no existen.'] : []),
    ...(x.precision ? [`- Revisión de precisión (candidatura, NO un defecto): afirmaciones con ${x.precision.senales.join(', ')}: ${x.precision.oraciones.map((y) => `«${y}»`).join(' ')}. Verifica la exactitud del dato, concepto o término; si es correcto, «legitimo».`] : []),
    ...x.senales.map((sl) => `- Señal: la opción ${sl.letra}) ${sl.tipo === 'valor_correcto' ? 'repite el valor de la respuesta correcta' : 'repite la respuesta correcta'} con una condición añadida («${r?.opciones.get(sl.letra)?.texto.trim() ?? ''}»). Es solo un aviso: decide si, leída completa, la opción es un distractor legítimo o un defecto.`),
    ...(x.conceptual ? [`- Revisión conceptual (candidatura del sistema, NO un defecto): ${x.conceptual.razones.map((y) => RAZON[y] ?? '').filter(Boolean).join('; ') || 'contenido de riesgo'}.`, ...(x.conceptual.evidencias.length ? x.conceptual.evidencias.map((e) => `  · Evidencia [${e.id}] (${ESTADO_BREVE[e.estado] ?? e.estado})`) : [`  · ${ESTADO.sin_evidencia}`])] : []),
  ].join('\n')
  const solicitud = (sel: Seleccion[]) => {
    const reactivos = reactivosDe(texto)
    const partes = sel.map(({ x, aspectos }) => {
      const d = planificarEdicion(texto, { cambios: [{ operacion: 'corregir', objetivo: [`R${x.numero}`], aspectos }] } as AlcanceEdicion, null, { porZonas: true })
      const zs = d.via === 'parches' ? zonasParaPrompt(texto, d.plan).zonas : []
      // Integral: una unidad sin candidatura propia va sin incidencias (solo sus zonas).
      const incidencias = integral && x.conceptual?.sintetica ? '' : `Incidencias:\n${describir(x, reactivos.find((r) => r.numero === x.numero))}\n`
      return `### Reactivo ${x.numero}\n${incidencias}Zonas que puedes cambiar: ${zs.map((z) => z.id).join(', ')} (aspectos: ${aspectos.join(', ')}).\n${zs.map((z) => `#### Zona ${z.id}\n${z.contexto ? `Contexto (solo lectura):\n${z.contexto}\n` : ''}Contenido actual:\n${z.actual}`).join('\n\n')}`
    })
    const destino = o.destino ? `Nivel: ${o.destino.nivel ?? '-'} · grado: ${o.destino.grado ?? '-'} · fase: ${o.destino.fase ?? '-'}` : ''
    const peticion = o.peticion?.trim() ? `Petición del docente (manda sobre el contexto del documento):\n«${o.peticion.trim().slice(0, 600)}»` : ''
    // Con selección conceptual, la evidencia va UNA vez por fuente (extracto
    // compartido) y cada reactivo la cita por su id con su propio estado; nunca el bloque completo.
    const evidencia = o.evidencia && !o.seleccion ? `Evidencia verificada del turno (referencia, no la cites):\n${o.evidencia.slice(0, L.evidencia)}` : ''
    const compartida = new Map<string, { extracto: string; procedencia: string }>()
    for (const { x } of sel) for (const e of x.conceptual?.evidencias ?? []) if (!compartida.has(e.id)) compartida.set(e.id, { extracto: e.extracto, procedencia: e.procedencia })
    const evidenciaCompartida = compartida.size ? `Evidencia del turno (cada reactivo indica cuál usa y qué tanto la respalda):\n${[...compartida].map(([id, e]) => `[${id}] (${e.procedencia}) «${e.extracto}»`).join('\n')}` : ''
    return [destino, peticion, evidencia, evidenciaCompartida, ...partes].filter(Boolean).join('\n\n')
  }
  const system = integral ? instruccionesRevisionIntegral() : instruccionesRevisionSemantica()
  // Presupuesto con la salida MÁXIMA permitida (no solo la entrada estimada) y
  // la tarifa del modelo que se usa. Conservador: el tokenizador de Haiku 5.5
  // cuenta ~30 % más tokens; la salida máxima incluye el razonamiento adaptativo.
  const tokensEntrada = (contenido: string) => Math.ceil(((system.length + contenido.length) / 3) * 1.3)
  // Integral: la salida esperada de lo seleccionado más la reserva de razonamiento
  // (nunca más que el máximo); la salida máxima fija dejaría fuera todo material.
  // LÍMITE EFECTIVO integral: la salida máxima que se pide al modelo (max_tokens,
  // razonamiento incluido) es la que cabe en el presupuesto después de la entrada
  // (tarifa real del modelo; sin caché, el peor caso): el costo de la llamada nunca
  // supera presupuestoUsd. Se exige que quepa la salida ESPERADA más la reserva
  // de razonamiento; si no, entran menos unidades.
  const usdPorToken = (costoEstimadoUsd(modelo, { entrada: 0, salida: 1_000_000, cacheEscritura: 0, cacheEscritura1h: 0, cacheLectura: 0, busquedas: 0 }) ?? Infinity) / 1_000_000
  const costoEntrada = (c: string) => costoEstimadoUsd(modelo, { entrada: tokensEntrada(c), salida: 0, cacheEscritura: 0, cacheEscritura1h: 0, cacheLectura: 0, busquedas: 0 }) ?? Infinity
  const salidaMaxima = (c: string) => integral ? Math.max(0, Math.min(L.tokensSalida, Math.floor((L.presupuestoUsd - costoEntrada(c)) / usdPorToken))) : L.tokensSalida
  const salidaEsperada = (sel: Seleccion[]) => sel.reduce((t, y) => t + y.salida, 0) + L.reservaRazonamiento
  const costoMaximo = (contenido: string) => costoEstimadoUsd(modelo, { entrada: tokensEntrada(contenido), salida: L.tokensSalida, cacheEscritura: 0, cacheEscritura1h: 0, cacheLectura: 0, busquedas: 0 }) ?? Infinity
  const excede = (c: string) => integral ? salidaMaxima(c) < salidaEsperada(seleccion) || tokensEntrada(c) > L.entradaTokens : costoMaximo(c) > L.presupuestoUsd
  let contenido = solicitud(seleccion)
  while (seleccion.length && excede(contenido)) { const fuera = seleccion.pop()!; omitir(fuera.x, 'presupuesto'); contenido = solicitud(seleccion) }
  // Tiempo estimado (entrada + salida probable): fuera lo de menor prioridad hasta que quepa.
  const R = RENDIMIENTO_REVISION, RI = RENDIMIENTO_INTEGRAL
  const tiempoEstimado = (sel: Seleccion[], c: string) => integral
    ? Math.round(RI.fijoMs + tokensEntrada(c) * RI.msPorTokenEntrada + sel.reduce((t, y) => t + RI.salidaPorUnidad + RI.fraccionConHallazgo * Math.ceil(y.caracteres / 3.5) * 1.3, 0) * RI.msPorTokenSalida)
    : Math.round(R.fijoMs + tokensEntrada(c) * R.msPorTokenEntrada + sel.reduce((t, y) => t + R.salidaBase + R.salidaPorTokenZona * Math.ceil(y.caracteres / 3.5), 0) * R.msPorTokenSalida)
  while (seleccion.length > 1 && tiempoEstimado(seleccion, contenido) > L.tiempoMs * (integral ? RI.margen : R.margen)) { const fuera = seleccion.pop()!; omitir(fuera.x, 'limite', 'tiempo'); contenido = solicitud(seleccion) }
  // Integral sin tiempo útil (lo que resta de la ruta): no se llama; la revisión queda «no realizada».
  if (integral && L.tiempoMs < MINIMO_INTEGRAL_MS) { for (const y of seleccion) omitir(y.x, 'tiempo', 'ruta'); seleccion.length = 0 }
  base.tiempoEstimadoMs = seleccion.length ? tiempoEstimado(seleccion, contenido) : 0
  base.seleccionados = seleccion.length
  if (!seleccion.length) return { ...base, estado: 'omitida', ms: Date.now() - t0 }
  const tokensSalida = salidaMaxima(contenido)
  if (base.integral) base.integral.costoMaximoUsd = Math.round(((costoEntrada(contenido) + tokensSalida * usdPorToken)) * 1e5) / 1e5
  const r = await llamarModeloReparacion(cliente, { system, contenido, esquema: integral ? ESQUEMA_INTEGRAL : ESQUEMA_REVISION, esfuerzo: L.esfuerzo, tokensSalida, tiempoMs: L.tiempoMs, senal: o.senal, ...(o.modelo ? { modelo: o.modelo } : {}), ...(integral ? { cacheSistema: true } : {}) })
  const pendientes = (detalle: string) => { for (const { x } of seleccion) base.reactivos.push({ numero: x.numero, motivo: x.motivo, resultado: 'pendiente', detalle }) }
  // Cancelación real del turno: no se decide aquí (la ruta aplica su contrato).
  if ('excepcion' in r) {
    if (r.cancelada) throw new Error('revision_cancelada')
    if (/timeout|tiempo/i.test(r.excepcion)) base.omitidos.tiempo += seleccion.length
    pendientes(r.excepcion)
    return { ...base, estado: 'error', motivoError: r.excepcion, llamadas: 1, costoUsd: null, ms: Date.now() - t0 }
  }
  const comun = { llamadas: 1, uso: r.uso, costoUsd: r.costoUsd }
  if ('fallo' in r) { pendientes(r.fallo); return { ...base, ...comun, estado: 'error', motivoError: r.fallo, ms: Date.now() - t0 } }
  const lista = Array.isArray(r.datos.reactivos) ? (r.datos.reactivos as Record<string, unknown>[]) : null
  // Integral: «correctos» obligatorio; una unidad omitida nunca equivale a correcta.
  const correctos = integral ? (Array.isArray(r.datos.correctos) ? (r.datos.correctos as unknown[]).filter((n): n is number => Number.isInteger(n)) : null) : []
  if (!lista || !correctos) { pendientes('json_invalido'); return { ...base, ...comun, estado: 'error', motivoError: 'json_invalido', ms: Date.now() - t0 } }
  let actual = texto
  const propuestas = new Map<number, { motivo: string; zonas: TrazaHallazgo['zonas']; datosNuevos: number }>()
  for (const { x, aspectos, ids } of seleccion) {
    const propias = lista.filter((y) => y && y.numero === x.numero)
    const dimension = propias.length === 1 && typeof propias[0].dimension === 'string' ? propias[0].dimension : null
    const severidad = integral && propias.length === 1 && ['critica', 'mayor', 'menor'].includes(propias[0].severidad as string) ? propias[0].severidad as SeveridadHallazgo : null
    const confianza = integral && propias.length === 1 && typeof propias[0].confianza === 'string' ? propias[0].confianza : null
    const anotar = (resultado: ResultadoRevisionReactivo['resultado'], detalle: string, confirmado = false) => base.reactivos.push({ numero: x.numero, motivo: x.motivo, resultado, detalle, ...(confirmado ? { confirmadoPorModelo: true } : {}), ...(dimension ? { dimension } : {}), ...(severidad ? { severidad } : {}), ...(confianza ? { confianza } : {}) })
    // Integral: cada unidad enviada, exactamente UNA vez en «correctos» o en «reactivos».
    const enCorrectos = correctos.filter((n) => n === x.numero).length
    if (integral && propias.length + enCorrectos !== 1) { anotar('pendiente', propias.length + enCorrectos ? 'respuesta_duplicada' : 'sin_respuesta'); continue }
    if (integral && enCorrectos) { anotar(x.defectos.length ? 'pendiente' : 'descartada', x.defectos.length ? 'veredicto_contradictorio' : 'correcto'); continue }
    if (propias.length !== 1) { anotar('pendiente', propias.length ? 'respuesta_duplicada' : 'sin_respuesta'); continue }
    const p = propias[0]
    if (integral && !severidad) { anotar('pendiente', 'sin_severidad'); continue }
    // Política integral para hallazgos SOLO conceptuales (un defecto comprobado,
    // una dependencia o una señal siguen su validación determinista de siempre):
    // menor → observación interna (no se aplica, no avisa, nunca queda resuelta).
    const soloConceptual = integral && !x.defectos.length && !x.dependencia && !x.senales.length
    const observar = () => { base.integral!.observaciones.push({ numero: x.numero, severidad: severidad!, motivo: typeof p.motivo === 'string' ? p.motivo : '', dimension }); anotar('pendiente', `observacion_${severidad}`, true) }
    const veredicto = p.veredicto, motivo = typeof p.motivo === 'string' ? p.motivo : ''
    const zonasModelo = Array.isArray(p.zonas) ? (p.zonas as { id?: unknown; contenido?: unknown }[]) : []
    if (integral) propuestas.set(x.numero, { motivo: typeof p.motivo === 'string' ? p.motivo : '', zonas: zonasModelo.map((z) => ({ id: String(z.id ?? '?') })), datosNuevos: 0 })
    const confirma = MOTIVOS_DEFECTO.has(motivo)
    // Señal de distractor que el modelo CONFIRMA como defecto (con cualquier
    // etiqueta de defecto) y queda sin resolver: observación semántica visible
    // (distractor_condicionado), distinta de un defecto comprobado. Una señal
    // que el modelo no confirma nunca se convierte en aviso.
    const residualModelo = () => { if (x.conceptual && !x.senales.length && confirma && !base.residualesSemanticos.some((y) => y.reactivo === x.numero && y.defecto === 'afirmacion_dudosa')) base.residualesSemanticos.push({ reactivo: x.numero, defecto: 'afirmacion_dudosa' }); if (x.senales.length && confirma && !base.residualesSemanticos.some((y) => y.reactivo === x.numero && y.defecto === 'distractor_condicionado')) base.residualesSemanticos.push({ reactivo: x.numero, defecto: 'distractor_condicionado' }) }
    if (veredicto === 'legitimo') {
      if (zonasModelo.length || confirma) { anotar('rechazada', 'veredicto_contradictorio'); continue }
      // Un defecto comprobado no se descarta por un veredicto del modelo.
      anotar(x.defectos.length ? 'pendiente' : 'descartada', x.defectos.length ? 'veredicto_contradictorio' : motivo || 'legitimo')
      continue
    }
    // Incertidumbre del revisor: sin juicio seguro, no se cambia ni se avisa nada.
    // Una incertidumbre genérica no se avisa; una RELEVANTE (puede cambiar la respuesta o enseñar algo
    // inexacto) con un motivo concreto queda como observación, sin tocar el contenido.
    const relevante = (p.impacto === 'respuesta' || p.impacto === 'aprendizaje') && typeof p.problema === 'string' && p.problema.trim().length >= 8
    if (veredicto === 'incierto') {
      if (zonasModelo.length) { anotar('rechazada', 'veredicto_contradictorio'); continue }
      if (soloConceptual && severidad === 'menor') { observar(); continue }
      if (x.conceptual && !x.senales.length && relevante) { if (!base.residualesSemanticos.some((y) => y.reactivo === x.numero && y.defecto === 'afirmacion_dudosa')) base.residualesSemanticos.push({ reactivo: x.numero, defecto: 'afirmacion_dudosa' }); anotar('pendiente', 'incierto_relevante'); continue }
      anotar(x.defectos.length ? 'pendiente' : 'descartada', 'incierto'); continue
    }
    if (veredicto === 'no_reparable') { if (zonasModelo.length) { anotar('rechazada', 'veredicto_contradictorio'); continue } if (soloConceptual && severidad === 'menor') { observar(); continue } residualModelo(); anotar('pendiente', 'no_reparable', confirma); continue }
    if (veredicto !== 'corregir' || !zonasModelo.length || !confirma) { anotar('rechazada', 'veredicto_contradictorio'); continue }
    // Mayor o crítico: se repara solo con confianza alta (y si supera los guardianes);
    // si no, el material no se presenta como validado (aviso de siempre).
    if (soloConceptual && severidad === 'menor') { observar(); continue }
    if (soloConceptual && confianza !== 'alta') { residualModelo(); anotar('pendiente', 'confianza_insuficiente', true); continue }
    // Candidatura solo conceptual: el propio revisor declara si su cambio resuelve el problema.
    // Una solución que él mismo considera parcial no se aplica (el contenido se conserva y queda la
    // observación). Su «completa» no basta: los validadores deterministas siguen decidiendo.
    if (x.motivo === 'conceptual' && p.resolucion !== 'completa') { residualModelo(); anotar('rechazada', 'resolucion_parcial', true); continue }
    // «opciones_equivalentes» exige que el sistema haya comprobado valores iguales: una opción
    // condicionada no se clasifica así (motivo inconsistente → no se aplica).
    // Con una señal de distractor, la etiqueta no decide: se valida el EFECTO (abajo).
    if (motivo === 'opciones_equivalentes' && !x.senales.length && !x.defectos.some((dd) => dd === 'opciones_equivalentes' || dd === 'multiples_correctas')) { anotar('rechazada', 'motivo_incompatible', true); continue }
    // Zonas: solo las solicitadas, sin duplicados; el modelo no amplía permisos.
    const vistos = new Set<string>()
    if (zonasModelo.some((z) => typeof z.id !== 'string' || typeof z.contenido !== 'string' || !ids.includes(z.id) || vistos.has(z.id) || !vistos.add(z.id))) { residualModelo(); anotar('rechazada', 'zona_no_autorizada', true); continue }
    const d = planificarEdicion(actual, { cambios: [{ operacion: 'corregir', objetivo: [`R${x.numero}`], aspectos }] } as AlcanceEdicion, null, { porZonas: true })
    if (d.via !== 'parches') { anotar('rechazada', 'plan'); continue }
    const fragmentos = Object.fromEntries(d.plan.generar.map((g) => [g.unidad, (zonasModelo.find((z) => z.id === g.unidad)?.contenido as string | undefined) ?? actual.slice(g.inicio, g.fin)]))
    const ensamblado = ensamblarEdicion(actual, d.plan, fragmentos)
    const traza = propuestas.get(x.numero)
    if (traza) traza.zonas = d.plan.generar.filter((g) => zonasModelo.some((z) => z.id === g.unidad)).map((g) => ({ id: g.unidad, antes: g.fin - g.inicio, despues: fragmentos[g.unidad].length, huellaAntes: huellaDe(actual.slice(g.inicio, g.fin)).slice(0, 8), huellaDespues: huellaDe(fragmentos[g.unidad]).slice(0, 8) }))
    if ('motivo' in ensamblado) { residualModelo(); anotar('rechazada', ensamblado.detalle ? `${ensamblado.motivo}:${ensamblado.detalle.match(/regla=(\S+)/)?.[1] ?? ''}` : ensamblado.motivo, true); continue }
    const rechazo = rechazoDeRevision(actual, ensamblado.texto, x.numero) ?? (x.senales.length ? efectoSobreDistractor(actual, ensamblado.texto, x.numero, x.senales) : null) ?? (x.conceptual ? coherenciaDeUnidad(actual, ensamblado.texto, x.numero) : null)
    if (rechazo) { residualModelo(); anotar('rechazada', rechazo, true); continue }
    // Guardián de evidencia: una reparación no introduce cifras, fechas,
    // proporciones ni nombres específicos sin respaldo (corregir el concepto,
    // eliminar el dato o sustituirlo por uno respaldado sí se admiten).
    if (integral && o.datosSinRespaldo) {
      const unidad = (t: string) => zonasDeReactivos(t).filter((z) => z.numero === x.numero).map((z) => t.slice(z.inicio, z.fin)).join('\n')
      const nuevos = o.datosSinRespaldo(unidad(actual), unidad(ensamblado.texto))
      if (traza) traza.datosNuevos = nuevos.length
      if (nuevos.length) { residualModelo(); anotar('rechazada', 'dato_sin_evidencia', true); continue }
    }
    // Completa / parcial / sin mejora, por la validación DETERMINISTA.
    const propiosDe = (t: string) => residualesDe(t).filter((y) => y.reactivo === x.numero).map((y) => y.defecto as string)
    const antesD = propiosDe(actual), despuesD = propiosDe(ensamblado.texto)
    const senalesAntes = senalesSemanticas(actual).filter((y) => y.reactivo === x.numero).length
    const senalesDespues = senalesSemanticas(ensamblado.texto).filter((y) => y.reactivo === x.numero).length
    const mejoraDefectos = antesD.length ? despuesD.length < antesD.length : null
    const mejoraSenales = x.senales.length ? senalesDespues < senalesAntes : null
    if (mejoraDefectos === false || (mejoraDefectos === null && mejoraSenales === false)) { residualModelo(); anotar('rechazada', 'sin_mejora', true); continue }
    actual = ensamblado.texto
    const completa = (antesD.length ? !despuesD.length : true) && (x.senales.length ? !senalesDespues : true)
    anotar(completa ? 'completa' : 'parcial', motivo, true)
    if (typeof p.resolucion === 'string') base.reactivos[base.reactivos.length - 1].resolucion = p.resolucion
    base.reactivos[base.reactivos.length - 1].validacion = antesD.length && despuesD.length < antesD.length ? 'determinista' : 'modelo'
  }
  // Trazas (sin contenido) de cada hallazgo integral con su decisión final.
  if (base.integral) for (const y of base.reactivos) { const pr = propuestas.get(y.numero); if (pr || y.severidad) base.integral.trazas.push({ numero: y.numero, motivo: pr?.motivo ?? '', severidad: y.severidad ?? null, confianza: y.confianza ?? null, resultado: y.resultado, guardian: y.detalle, zonas: pr?.zonas ?? [], datosNuevos: pr?.datosNuevos ?? 0 }) }
  // Integral: todo hallazgo MAYOR o CRÍTICO de contenido que no quedó reparado por
  // completo (rechazado por un guardián, sin zonas, sin confianza, parcial o no
  // reparable) deja el aviso de siempre: el material nunca se presenta como validado.
  if (integral) for (const x of base.reactivos) if ((x.severidad === 'critica' || x.severidad === 'mayor') && x.resultado !== 'completa' && x.resultado !== 'descartada' && !base.residualesSemanticos.some((y) => y.reactivo === x.numero && y.defecto === 'afirmacion_dudosa')) base.residualesSemanticos.push({ reactivo: x.numero, defecto: 'afirmacion_dudosa' })
  // Observación: mismas decisiones, ningún cambio entregado.
  return { ...base, ...comun, texto: base.modo === 'observacion' ? texto : actual, estado: 'revisada', ms: Date.now() - t0 }
}

// Estado de la revisión para la transparencia (sin texto): «no_aplica» sin revisión
// en el turno; «no_realizada» si falló, se agotó el tiempo o se omitió todo;
// «parcial» si quedaron unidades elegibles sin veredicto válido; «completa» si no.
// Una revisión parcial o no realizada NUNCA significa que el material tenga errores.
export function estadoDeRevision(r: ResultadoRevisionSemantica | null | undefined): 'no_aplica' | 'no_realizada' | 'parcial' | 'completa' {
  if (!r || r.estado === 'sin_incidencias') return 'no_aplica'
  if (r.estado !== 'revisada') return 'no_realizada'
  const conVeredicto = r.reactivos.filter((x) => x.resultado !== 'omitida' && !(x.resultado === 'pendiente' && (x.detalle === 'sin_respuesta' || x.detalle === 'respuesta_duplicada' || x.detalle === 'sin_severidad'))).length
  return conVeredicto < r.elegibles ? 'parcial' : 'completa'
}

// Contrato de cobertura integral: revisada ≠ validada. Cada unidad del material
// queda en una sola categoría; la validación es «completa» solo si TODAS fueron
// revisadas y ninguna conserva un hallazgo mayor o crítico sin resolver.
const SIN_VEREDICTO = new Set(['sin_respuesta', 'respuesta_duplicada', 'sin_severidad'])
export function coberturaIntegral(r: ResultadoRevisionSemantica): { sinHallazgos: number; reparadas: number; conPendientes: number; noRevisadas: number; validacion: 'completa' | 'con_pendientes' | 'parcial' | 'no_realizada' } {
  const unidades = r.integral?.unidades ?? r.elegibles
  const revisadas = r.estado === 'revisada' ? r.reactivos.filter((x) => x.resultado !== 'omitida' && !(x.resultado === 'pendiente' && SIN_VEREDICTO.has(x.detalle))) : []
  const reparadas = revisadas.filter((x) => x.resultado === 'completa').length
  const sinHallazgos = revisadas.filter((x) => x.resultado === 'descartada').length
  const conPendientes = revisadas.length - reparadas - sinHallazgos
  const graves = revisadas.some((x) => (x.severidad === 'critica' || x.severidad === 'mayor') && x.resultado !== 'completa' && x.resultado !== 'descartada')
  const noRevisadas = unidades - revisadas.length
  return { sinHallazgos, reparadas, conPendientes, noRevisadas, validacion: r.estado !== 'revisada' ? 'no_realizada' : noRevisadas > 0 ? 'parcial' : graves ? 'con_pendientes' : 'completa' }
}

// Telemetría sin contenido (misma etiqueta [REPARACION]).
export function lineaRevisionSemantica(r: ResultadoRevisionSemantica, ruta: string): string {
  const cuenta = (res: ResultadoRevisionReactivo['resultado']) => r.reactivos.filter((x) => x.resultado === res).length
  // Revisada = recibió un veredicto válido (nunca una unidad sin respuesta, duplicada o perdida por error o tiempo agotado).
  const revisadas = r.reactivos.filter((x) => x.resultado !== 'omitida' && !(x.resultado === 'pendiente' && (r.estado === 'error' || x.detalle === 'sin_respuesta' || x.detalle === 'respuesta_duplicada' || x.detalle === 'sin_severidad'))).length
  const confirmados = r.reactivos.filter((x) => x.confirmadoPorModelo).length
  const deterministas = r.reactivos.filter((x) => x.motivo === 'defecto').length
  const detalle = r.reactivos.map((x) => `r${x.numero}.${x.motivo}.${x.resultado}.${x.detalle}`).join(';') || '-'
  return `[REPARACION] ruta=${ruta} via=semantica estado=${r.estado}${r.motivoError ? ` motivo=${r.motivoError}` : ''} seleccionados=${r.seleccionados} omitidos=presupuesto:${r.omitidos.presupuesto},alcance:${r.omitidos.alcance},limite:${r.omitidos.limite},tiempo:${r.omitidos.tiempo} revisadas=${revisadas} descartadas=${cuenta('descartada')} confirmados=determinista:${deterministas},modelo:${confirmados} completas=${cuenta('completa')} parciales=${cuenta('parcial')} validacion=determinista:${r.reactivos.filter((x) => x.validacion === 'determinista').length},modelo:${r.reactivos.filter((x) => x.validacion === 'modelo').length} rechazadas=${cuenta('rechazada')} pendientes=${cuenta('pendiente')} residuales_semanticos=${r.residualesSemanticos.length} llamadas=${r.llamadas} entrada=${r.uso.entrada} salida=${r.uso.salida} costo_usd=${r.costoUsd === null ? 'desconocido' : r.costoUsd.toFixed(5)} ms=${r.ms} elegibles=${r.elegibles} enviadas=${r.seleccionados} no_revisadas=${r.seleccionados - revisadas} cobertura=${r.elegibles ? Math.round((revisadas / r.elegibles) * 100) : 0} timeout=${r.motivoError && /timeout|tiempo/i.test(r.motivoError) ? 1 : 0} t_estimado_ms=${r.tiempoEstimadoMs} modo=${r.modo} defectos=${r.reactivos.filter((x) => x.motivo === 'defecto' || x.confirmadoPorModelo).length} inciertos=${r.reactivos.filter((x) => x.detalle.startsWith('incierto')).length} detalle=${detalle}${r.integral ? ` ${lineaIntegral(r)}` : ''}`
}
// Trazas de la revisión integral (sin contenido: ids, longitudes y huellas de 8
// caracteres de las zonas, motivo, severidad, confianza, resultado y guardián).
export function lineasTrazaIntegral(r: ResultadoRevisionSemantica, ruta: string): string[] {
  return (r.integral?.trazas ?? []).filter((t) => t.severidad || t.zonas.length).map((t) => `[REVISION_TRAZA] ruta=${ruta} r${t.numero} motivo=${t.motivo || '-'} severidad=${t.severidad ?? '-'} confianza=${t.confianza ?? '-'} resultado=${t.resultado} guardian=${t.guardian} datos_nuevos=${t.datosNuevos} zonas=${t.zonas.map((z) => z.antes === undefined ? z.id : `${z.id}:${z.antes}>${z.despues}:${z.huellaAntes}>${z.huellaDespues}`).join(',') || '-'}`)
}
// Campos de la revisión integral (solo conteos): cobertura efectiva sobre las
// unidades del MATERIAL (no solo las enviadas), unidades pendientes, hallazgos
// por severidad, observaciones internas, reparaciones y caché. Una cobertura
// menor que el total nunca se presenta como revisión integral completa.
function lineaIntegral(r: ResultadoRevisionSemantica): string {
  const i = r.integral!
  const conVeredicto = r.reactivos.filter((x) => x.resultado !== 'omitida' && !(x.resultado === 'pendiente' && (r.estado === 'error' || x.detalle === 'sin_respuesta' || x.detalle === 'respuesta_duplicada' || x.detalle === 'sin_severidad'))).length
  const sev = (s: SeveridadHallazgo) => r.reactivos.filter((x) => x.severidad === s && x.detalle !== 'simplificacion_valida' && x.resultado !== 'descartada').length
  const reparadas = r.reactivos.filter((x) => x.resultado === 'completa' || x.resultado === 'parcial').length
  const c = coberturaIntegral(r)
  return `integral=1 modelo=${i.modelo} unidades=${i.unidades} con_veredicto=${conVeredicto} cobertura_integral=${conVeredicto === i.unidades && i.unidades > 0 ? 'completa' : 'parcial'} unidades_estado=sin_hallazgos:${c.sinHallazgos},reparadas:${c.reparadas},con_pendientes:${c.conPendientes},no_revisadas:${c.noRevisadas} validacion=${c.validacion} costo_max_usd=${i.costoMaximoUsd ?? '-'} pendientes_presupuesto=${r.omitidos.presupuesto + r.omitidos.limite + r.omitidos.tiempo} sin_veredicto=${r.reactivos.filter((x) => x.detalle === 'sin_respuesta' || x.detalle === 'respuesta_duplicada' || x.detalle === 'sin_severidad').length} hallazgos=critica:${sev('critica')},mayor:${sev('mayor')},menor:${sev('menor')} observaciones_internas=${i.observaciones.length} reparaciones=aceptadas:${reparadas},rechazadas:${r.reactivos.filter((x) => x.resultado === 'rechazada').length},confianza_insuficiente:${r.reactivos.filter((x) => x.detalle === 'confianza_insuficiente').length} cache=lectura:${r.uso.cacheLectura ?? 0},escritura:${r.uso.cacheEscritura ?? 0}`
}


// Residuales del resultado de una edición parcial (ensamblado canónico):
// - deterministas: los del documento FINAL (los resueltos desaparecen, los
//   vigentes siguen; ya los calcula ensamblarEdicion);
// - semánticos anteriores (persistidos en el documento vigente): siguen solo
//   si el contenido del que dependen no cambió (distractor_condicionado: las
//   opciones; afirmacion_dudosa: el reactivo entero), con su número final;
//   nunca se recalculan ni se reconfirman;
// - semánticos nuevos: los que la revisión de ESTE turno confirmó y siguen
//   sin resolver, ya con su número final.
// Sin duplicados y acotados al máximo de la lista.
const SEMANTICOS = new Set(['distractor_condicionado', 'afirmacion_dudosa'])
export function residualesDeEdicion(original: string, final: string, plan: Pick<PlanEdicion, 'reactivos' | 'vista'>, deterministas: Residual[], previos: Residual[], nuevos: Residual[]): Residual[] {
  if (plan.vista) return residualesDeEdicionEnVista(original, final, plan as Pick<PlanEdicion, 'reactivos'> & { vista: NonNullable<PlanEdicion['vista']> }, deterministas, previos, nuevos)
  const destino = (a: number) => plan.reactivos ? plan.reactivos.mapeo.find(([x]) => x === a)?.[1] ?? null : a
  const ro = reactivosDe(original), rf = reactivosDe(final)
  const opciones = (r: Reactivo | undefined) => (r ? [...r.opciones].map(([l, o]) => `${l})${o.texto.trim()}`).join('\n') : null)
  const zona = (t: string, n: number) => zonasDeReactivos(t).filter((z) => z.numero === n).map((z) => t.slice(z.inicio, z.fin).replace(new RegExp(`^(\\s*\\D{0,12}?)${n}\\b`), '$1#').trimEnd()).join('\n')
  const vigentes = previos.filter((r) => SEMANTICOS.has(r.defecto)).flatMap((r): Residual[] => {
    if (r.reactivo === null) return [r]
    const b = destino(r.reactivo)
    if (b === null) return []
    const a = ro.find((x) => x.numero === r.reactivo), f = rf.find((x) => x.numero === b)
    if (!a || !f) return []
    const igual = r.defecto === 'distractor_condicionado' ? opciones(a) === opciones(f) : zona(original, r.reactivo) === zona(final, b)
    return igual ? [{ reactivo: b, defecto: r.defecto }] : []
  })
  const lista = [...deterministas, ...vigentes, ...nuevos]
  return lista.filter((r, i) => lista.findIndex((x) => mismoResidual(x, r)) === i).slice(0, MAXIMO_RESIDUALES)
}
// Edición en la vista de una sección: los deterministas son los del documento
// final completo; un semántico previo sigue vigente solo si su reactivo tiene
// correspondencia inequívoca y su zona quedó idéntica; los nuevos (numerados
// en la vista) se ubican en la sección editada del documento final.
function residualesDeEdicionEnVista(original: string, final: string, plan: Pick<PlanEdicion, 'reactivos'> & { vista: NonNullable<PlanEdicion['vista']> }, deterministas: Residual[], previos: Residual[], nuevos: Residual[]): Residual[] {
  const eo = estructuraDe(original), ef = estructuraDe(final)
  const finVista = plan.vista.fin + (final.length - original.length)
  const identidad = (rs: Reactivo[], r: Reactivo): Pick<Residual, 'reactivo' | 'ambito'> => numeroUnicoEnDocumento(rs, r.numero) ? { reactivo: r.numero } : { reactivo: r.numero, ambito: r.ambito ?? 1 }
  const deResidual = (rs: Reactivo[], r: Residual) => rs.find((x) => x.numero === r.reactivo && (r.ambito === undefined ? numeroUnicoEnDocumento(rs, x.numero) : x.ambito === r.ambito))
  const corr = corresponderReactivos(eo, ef)
  const zona = (t: string, id: string) => zonasDeReactivos(t).filter((z) => z.id === id).map((z) => t.slice(z.inicio, z.fin).trimEnd()).join('\n')
  const vigentes = previos.filter((r) => SEMANTICOS.has(r.defecto)).flatMap((r): Residual[] => {
    if (r.reactivo === null) return [r]
    const a = deResidual(eo.reactivos, r)
    const par = a && corr ? corr.pares.find(([x]) => x === a) : undefined
    if (!a || !par || zona(original, a.id!) !== zona(final, par[1].id!)) return []
    return [{ ...identidad(ef.reactivos, par[1]), defecto: r.defecto }]
  })
  const enVista = ef.reactivos.filter((x) => x.inicio >= plan.vista.inicio && x.inicio < finVista)
  const ubicados = nuevos.flatMap((r): Residual[] => {
    if (r.reactivo === null) return [r]
    const f = enVista.find((x) => x.numero === r.reactivo)
    return f ? [{ ...identidad(ef.reactivos, f), defecto: r.defecto }] : []
  })
  const lista = [...deterministas, ...vigentes, ...ubicados]
  return lista.filter((r, i) => lista.findIndex((x) => mismoResidual(x, r)) === i).slice(0, MAXIMO_RESIDUALES)
}


