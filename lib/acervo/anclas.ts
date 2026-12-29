// lib/acervo/anclas.ts
//
// Anclas de evidencia de las fuentes del acervo (solo servidor). Un ancla es
// la huella de un RENGLÓN del contenido definitivo que una fuente respalda: el
// renglón donde el verificador aceptó su cita (lib/acervo/citas.ts). Con ellas
// una edición conserva cada fuente mientras quede intacto lo que respalda, en
// lugar de la herencia de todo o nada.
//
// Identidad: «1:» + SHA-256 completo del renglón normalizado de forma
// conservadora: Unicode NFC, espacios y saltos equivalentes, sin marcas de cita
// y sin el número de cabecera de un reactivo o de su clave, reconocido con
// certeza con el mismo criterio del motor de edición (cabezaDe/sinNumero). Se
// conservan acentos, signos, cifras, operadores y negaciones.
//
// Robustez: solo se ancla un renglón con contenido suficiente y ÚNICO en su
// documento; un ancla sobrevive solo si su renglón tiene una correspondencia
// demostrable en el documento nuevo (zonas y mapeo del motor de edición
// parcial cuando existen; si no, el mismo reactivo o la alineación ordenada del
// resto). Ante cualquier ambigüedad se invalida: nunca se traslada un respaldo
// a otro fragmento idéntico.
//
// Contexto: dentro de un reactivo, el significado de un renglón depende de los
// demás (una explicación, del enunciado, las opciones y la respuesta correcta).
// Por eso un ancla de un reactivo sobrevive solo si TODO el reactivo (todas sus
// zonas, sin su número) quedó idéntico; cualquier cambio en él la invalida.

import { createHash } from 'node:crypto'
import { conEvidencia, MAXIMO_ANCLAS_POR_FUENTE, type FuenteConEvidencia, type FuenteConfirmada } from '../asistente/fuentesConfirmadas'
import { cabezaDe, type PlanEdicion } from '../chat/edicionParcial'
import { huellaDe, type Rango } from '../chat/parches'
import { estructuraDe, zonasDeReactivos } from '../verificacion/reactivos'
import { citaEnFuente, citasTextuales, datosVerificables, palabras, respaldoDeDatos, validarCitas, type Cita, type DatosLocalizados } from './citas'
import { normalizarParaPasajes, pasajesComunes } from '../asistente/fuentesExternas'
import type { PiezaEvidencia } from './evidencia'

export const VERSION_ANCLA = 1
// Palabras de contenido mínimas para que un renglón identifique un fragmento.
export const MINIMO_PALABRAS_ANCLA = 3
// Límites de persistencia (fuentes_confirmadas_validas: 1–8 fuentes y 32 000
// caracteres en el texto jsonb, que es más largo que JSON.stringify).
export const MAXIMO_FUENTES = 8
export const PRESUPUESTO_FUENTES = 24_000

const MARCAS_CITA = /\s*\[(?:[EC]\d{1,2})(?:\s*[,;]\s*[EC]\d{1,2})*\]/g
export const normalizarRenglon = (t: string) => t.normalize('NFC').replace(MARCAS_CITA, '').replace(/\s+/g, ' ').trim()
const huellaDeTexto = (normal: string) => `${VERSION_ANCLA}:${createHash('sha256').update(normal, 'utf8').digest('hex')}`

// reactivo: identidad INTERNA del reactivo que contiene el renglón (ámbito y
// número; nunca solo el número visible, que puede repetirse entre secciones);
// numero: su número visible.
type Renglon = Rango & { normal: string; visible: string; huella: string | null; reactivo: string | null; numero: number | null }

// Renglones del documento con su huella (null: sin contenido suficiente) y su
// reactivo (null: fuera de los reactivos).
export function renglonesDe(texto: string): Renglon[] {
  const zonas = zonasDeReactivos(texto)
  const cabezas = zonas.map((z) => cabezaDe(texto, z, z.numero)).filter((c): c is Rango => c !== null)
  let pos = 0
  return texto.split('\n').map((l) => {
    const inicio = pos
    const fin = pos + l.length
    pos = fin + 1
    const c = cabezas.find((x) => x.inicio >= inicio && x.fin <= fin)
    const normal = normalizarRenglon(c ? texto.slice(inicio, c.inicio) + '#' + texto.slice(c.fin, fin) : l)
    const z = zonas.find((x) => inicio >= x.inicio && inicio < x.fin)
    return { inicio, fin, normal, visible: normalizarRenglon(l), huella: palabras(normal).size >= MINIMO_PALABRAS_ANCLA ? huellaDeTexto(normal) : null, reactivo: z?.id ?? null, numero: z?.numero ?? null }
  })
}

const conteoDe = (rs: Renglon[]) => { const m = new Map<string, number>(); for (const r of rs) if (r.huella) m.set(r.huella, (m.get(r.huella) ?? 0) + 1); return m }

// Anclas por clave de cita: SOLO citas aceptadas por el verificador cuyo
// renglón está, una sola vez, en el contenido definitivo consolidado.
export function anclasDeCitas(citas: Cita[], aceptadas: Set<string>, textoFinal: string): Map<string, string[]> {
  const renglones = renglonesDe(textoFinal)
  const conteo = conteoDe(renglones)
  const porClave = new Map<string, string[]>()
  for (const c of citas) {
    if (!aceptadas.has(c.clave)) continue
    const oracion = normalizarRenglon(c.oracion)
    if (!oracion) continue
    const candidatos = renglones.filter((r) => r.visible.includes(oracion))
    if (candidatos.length !== 1) continue
    const h = candidatos[0].huella
    if (!h || conteo.get(h) !== 1) continue
    const lista = porClave.get(c.clave) ?? []
    if (!lista.includes(h)) lista.push(h)
    porClave.set(c.clave, lista)
  }
  return porClave
}

// ---------- Contrato canónico de evidencia (acervo y búsqueda web oficial) ----------
// Una evidencia citada es una afirmación de la respuesta (renglón o parte de
// él) con la fuente que dice respaldarla y la evidencia ORIGINAL disponible: el
// fragmento del acervo o el cited_text de una cita web_search_result_location.
// Solo vive en memoria del turno (nunca se persiste el texto citado). La
// identidad y la procedencia oficial de la fuente las decide su propio canal
// (catálogo del acervo, inspección de la búsqueda); aquí solo se comprueba el
// RESPALDO de la afirmación, con las mismas reglas deterministas del
// verificador (validarCitas), y se ancla el renglón definitivo.
// Extensible a otros proveedores con evidencia localizada (p. ej. referencias
// oficiales por fragmento); los que no la tienen no producen evidencias.
export type Procedencia = 'acervo' | 'web_oficial' | 'web_inspeccion'
// clave: misma clave para las afirmaciones que el verificador evalúa juntas
// (todas deben respaldarse; una que falle invalida la clave).
export type EvidenciaCitada = { clave: string; fuente: string; procedencia: Procedencia; oracion: string; respaldo: string }
// Papel estructural del renglón citado (lector canónico de reactivos).
export type Papel = 'enunciado' | 'correcta' | 'distractor' | 'opcion' | 'clave' | 'explicacion' | 'fuera'
// datos: la cita aceptada contiene un dato verificable (fecha, cifra, nombre con
// número) que no es del ejercicio y que la fuente contiene en la misma oración:
// única evidencia que RESPALDA una afirmación concreta (una coincidencia léxica no).
// alcance: «proposicion» (la oración pertinente cubre la afirmación) o «datos»
// (solo sus fechas, años o cifras tienen respaldo en la fuente).
export type EvidenciaEvaluada = EvidenciaCitada & { valida: boolean; motivo: string | null; ancla: string | null; papel: Papel | null; datos?: boolean; reactivo?: number | null; alcance?: 'proposicion' | 'parcial' | 'datos' }

// Negaciones y preguntas que invierten o niegan lo afirmado: con ellas no hay
// proposición verificable de forma determinista (se conserva lo conservador).
const NEGACION = /\b(?:no|nunca|jam[aá]s|tampoco|ningun[oa]?|ning[uú]n|nadie|nada)\b/i
// «no sólo / no solamente / no únicamente» no niegan lo afirmado.
const niega = (t: string) => NEGACION.test(t.replace(/\bno\s+(?:s[oó]lo|solamente|[uú]nicamente)\b/gi, ''))
const ENUNCIADO_NEGADO = /\b(?:no|nunca|jam[aá]s|excepto|salvo|incorrect[ao]s?|fals[ao]s?)\b/i
const PREFIJO_ESTRUCTURAL = /^\s*(?:_{2,}\s*)?(?:(?:pregunta|reactivo)\s+)?\d{1,2}\s*(?:[—–.:)-]\s*)?/i
const PREFIJO_RESPUESTA = /^\s*(?:respuesta(?:\s+correcta)?|clave|soluci[oó]n)\s*[:—–-]?\s*/i
const ETIQUETA = /^\s*[a-ei]\)\s*/i
const sinPrefijos = (t: string) => t.replace(PREFIJO_ESTRUCTURAL, '').replace(PREFIJO_RESPUESTA, '').replace(ETIQUETA, '').trim()
// Una sola oración (la proposición se valida completa, nunca por partes).
const unaOracion = (t: string) => t.replace(/[¿¡]/g, '').replace(/[.!?;…]+(?=\s)/g, ',').replace(/[.!?;…]+$/, '').trim()

type RenglonEstructural = Renglon & { papel: Papel; proposicion: string | null; motivo: string | null }
// Papel y proposición verificable de cada renglón del contenido definitivo.
export function renglonesEstructurales(texto: string): RenglonEstructural[] {
  const base = renglonesDe(texto)
  const { reactivos } = estructuraDe(texto)
  const zonas = zonasDeReactivos(texto)
  const salida: RenglonEstructural[] = []
  for (const r of base) {
    const linea = texto.slice(r.inicio, r.fin)
    const rx = reactivos.find((x) => r.inicio >= x.inicio && r.inicio < x.fin) ?? null
    const z = rx ? null : zonas.find((x) => r.inicio >= x.inicio && r.inicio < x.fin && reactivos.find((k) => k.id === x.id)?.inicio !== x.inicio) ?? null
    const delReactivo = rx ?? (z ? reactivos.find((k) => k.id === z.id) ?? null : null)
    const enunciado = delReactivo ? unaOracion(sinPrefijos(delReactivo.enunciado)) : ''
    const correcta = delReactivo?.claves.find((c) => c.letra)?.letra?.toLowerCase() ?? null
    const negado = ENUNCIADO_NEGADO.test(enunciado)
    let papel: Papel = 'fuera'
    let proposicion: string | null = linea
    let motivo: string | null = null
    if (rx) {
      const op = (rx.apariciones ?? []).find((o) => o.inicio >= r.inicio && o.inicio <= r.fin) ?? [...rx.opciones.values()].map((o, k) => ({ ...o, letra: [...rx.opciones.keys()][k] })).find((o) => o.inicio >= r.inicio && o.inicio <= r.fin)
      const clave = rx.claves.find((c) => c.inicio >= r.inicio && c.inicio <= r.fin)
      if (r.inicio <= rx.inicio && rx.inicio <= r.fin) { papel = 'enunciado'; proposicion = sinPrefijos(linea); if (/:\s*$/.test(linea)) { proposicion = null; motivo = 'fragmento' } }
      else if (op) {
        papel = correcta === null ? 'opcion' : op.letra.toLowerCase() === correcta ? 'correcta' : 'distractor'
        proposicion = papel === 'correcta' ? `${enunciado}: ${sinPrefijos(linea)}` : null
        if (papel !== 'correcta') motivo = papel
      } else if (clave) { papel = 'clave'; proposicion = `${enunciado}: ${sinPrefijos(linea)}` }
      else {
        // Papel según la lectura canónica del reactivo (estructuraDe): parte del
        // enunciado (contexto, fragmento, pregunta) o explicación; un renglón
        // vacío toma el papel de su lugar, sin proposición.
        const parte = rx.partes?.find((p) => r.inicio >= p.inicio && r.inicio <= p.fin)
        const primeraOpcion = Math.min(...[...rx.opciones.values()].map((o) => o.inicio), rx.fin)
        papel = parte ? parte.papel : r.inicio < primeraOpcion ? 'enunciado' : 'explicacion'
        proposicion = linea.trim() ? sinPrefijos(linea) : null
        // Instrucción («Lee el siguiente fragmento:») o fragmento citado: no es
        // una afirmación del material (contenido narrativo o hipotético).
        if (papel === 'enunciado' && (/:\s*$/.test(linea) || /^\s*[«"“'‘]/.test(linea))) { proposicion = null; motivo = 'fragmento' }
      }
    } else if (z && delReactivo) {
      if (r.inicio <= z.inicio && z.inicio <= r.fin) { papel = 'clave'; proposicion = `${enunciado}: ${sinPrefijos(linea)}` }
      else papel = 'explicacion'
    }
    // Pregunta sin datos: nada que verificar; enunciado negado: sin proposición segura.
    if (papel === 'enunciado' && /[¿?]/.test(linea) && !datosVerificables(linea).length) { proposicion = null; motivo = 'sin_afirmacion' }
    if ((papel === 'correcta' || papel === 'clave') && negado) { proposicion = null; motivo = 'negacion' }
    if (proposicion !== null && (papel === 'correcta' || papel === 'clave')) proposicion = unaOracion(proposicion)
    salida.push({ ...r, papel, proposicion, motivo })
  }
  return salida
}

// Evaluación ÚNICA de evidencias (acervo, citas web declaradas y pasajes de una
// página inspeccionada): renglón definitivo único que la contiene → papel →
// proposición verificable → reglas del verificador (validarCitas) → misma
// polaridad → ancla de ese renglón. Una evidencia declarada (acervo o cita web)
// que no se pudo ubicar sin ambigüedad conserva la validación de siempre sobre su
// oración, pero no recibe ancla. Una candidata de inspección (que el modelo no
// declaró) solo cuenta si se ubica y se valida.
export function evaluarEvidencias(evidencias: EvidenciaCitada[], textoFinal: string): { evaluadas: EvidenciaEvaluada[]; anclasPorClave: Map<string, string[]> } {
  const renglones = renglonesEstructurales(textoFinal)
  const conteo = conteoDe(renglones)
  // Renglón idéntico único; si no, el único que la contiene (nunca uno de varios).
  const ubicar = (e: EvidenciaCitada) => { const o = normalizarRenglon(e.oracion); if (!o) return null; const iguales = renglones.filter((r) => r.visible === o); if (iguales.length) return iguales.length === 1 ? iguales[0] : null; const c = renglones.filter((r) => r.visible.includes(o)); return c.length === 1 ? c[0] : null }
  const piezas = new Map<string, PiezaEvidencia>()
  // Sin evidencia original (clave inexistente): el verificador la descarta como siempre.
  for (const e of evidencias) if (!piezas.has(e.clave) && e.respaldo) piezas.set(e.clave, { clave: e.clave, extracto: '', fragmento: { encabezado: '', texto: e.respaldo } as PiezaEvidencia['fragmento'] })
  const previo = evidencias.map((e) => { const r = ubicar(e); return { e, r, motivo: r && r.proposicion === null ? r.motivo ?? 'sin_afirmacion' : null } })
  // Candidatas de inspección sin proposición: no son evidencia (no invalidan nada).
  const evaluables = previo.filter((x) => !(x.e.procedencia === 'web_inspeccion' && (!x.r || x.motivo)))
  // La proposición construida solo reemplaza a la respuesta correcta o la clave;
  // en los demás papeles se valida la oración citada misma (nunca el renglón entero).
  const unidad = (x: { e: EvidenciaCitada; r: RenglonEstructural | null }) => (x.r && (x.r.papel === 'correcta' || x.r.papel === 'clave') && x.r.proposicion ? x.r.proposicion : x.e.oracion)
  // Valores propios del ejercicio: los que operan dentro del mismo reactivo
  // («$24 ÷ 3 = $8», «40 × 30 ÷ 100 = 12»). Un dato factual (una fecha, una cifra
  // atribuida a la realidad) no opera y se sigue exigiendo en la fuente.
  const propiosDe = new Map<string, string[]>()
  for (const r of renglones) {
    if (r.reactivo === null) continue
    const l = textoFinal.slice(r.inicio, r.fin)
    const operados = [...l.matchAll(/(\d+(?:[.,]\d+)?)\s*%?\s*(?=[+\-−×x*÷/=])|(?<=[+\-−×x*÷/=]\s*\$?\s*)(\d+(?:[.,]\d+)?)/g)].map((m) => m[1] ?? m[2])
    if (operados.length) propiosDe.set(r.reactivo, [...(propiosDe.get(r.reactivo) ?? []), ...operados])
  }
  const citas: Cita[] = evaluables.map((x) => ({ clave: x.e.clave, oracion: unidad(x), ...(x.r?.reactivo != null && propiosDe.has(x.r.reactivo) ? { datosPropios: propiosDe.get(x.r.reactivo) } : {}) }))
  const { porCita } = validarCitas(citas, [...piezas.values()])
  const validezDe = new Map(evaluables.map((x, i) => [x.e, porCita[i]]))
  // Papel sin respaldo posible (distractor, negación, renglón sin afirmación
  // evaluable, fragmento) o polaridad distinta: la fuente se está usando contra
  // lo que dice en ESA cita, que se rechaza. En el acervo cada cita es
  // independiente: su rechazo no anula otras citas legítimas de la misma fuente.
  // En la web la unidad es la asociación del renglón citado (clave W…): falla entera.
  const fallidas = new Set<string>()
  const citaFallida = new Set<EvidenciaCitada>()
  for (const x of evaluables) {
    const falla = !!x.motivo || (niega(unidad(x)) && !niega(x.e.respaldo))
    if (!falla) continue
    citaFallida.add(x.e)
    if (x.e.procedencia !== 'acervo') fallidas.add(x.e.clave)
  }
  // La cita corresponde al contenido FINAL: una oración citada que ya no está en
  // él (p. ej. reemplazada por una reparación) no respalda nada.
  const planoFinal = normalizarRenglon(textoFinal.replace(/\s+/g, ' '))
  const enFinal = (e: EvidenciaCitada) => { const o = normalizarRenglon(e.oracion.replace(/\s+/g, ' ')); return !o || planoFinal.includes(o) }
  // Una ASOCIACIÓN citada (lo que el modelo atribuyó a una fuente) se respalda
  // completa o no se respalda: en la web, cada renglón del bloque citado tiene
  // su clave (W…) y todas sus oraciones deben pasar; en el acervo, cada cita es
  // su propia unidad. Asociaciones distintas de una misma clave del acervo son
  // independientes: una cita fallida no anula las demás ni se respalda.
  const asociacionConFalla = new Set(evaluables.filter((x) => x.e.procedencia !== 'acervo' && !validezDe.get(x.e)?.valida).map((x) => x.e.clave))
  const anclasPorClave = new Map<string, string[]>()
  const evaluadas: EvidenciaEvaluada[] = previo.map(({ e, r, motivo }) => {
    const evaluable = evaluables.some((x) => x.e === e)
    const v = validezDe.get(e)
    const asociacionFallida = !!v?.valida && asociacionConFalla.has(e.clave)
    const fueraDelFinal = e.procedencia === 'acervo' && !r && !enFinal(e)
    const anulada = citaFallida.has(e) || fallidas.has(e.clave)
    const valida = evaluable && !!v?.valida && !anulada && !asociacionFallida && !fueraDelFinal
    const polaridad = evaluable && !motivo && anulada && !!v?.valida
    const ancla = valida && r?.huella && conteo.get(r.huella) === 1 ? r.huella : null
    if (ancla) { const l = anclasPorClave.get(e.clave) ?? []; if (!l.includes(ancla)) l.push(ancla); anclasPorClave.set(e.clave, l) }
    const razon = valida ? null : motivo ?? (fueraDelFinal && v?.valida ? 'fuera_del_contenido_final' : null) ?? (!r && e.procedencia === 'web_inspeccion' ? 'sin_renglon' : polaridad ? 'polaridad' : asociacionFallida ? 'asociacion_con_afirmacion_sin_respaldo' : v?.motivo ?? (fallidas.has(e.clave) ? 'clave_con_cita_sin_respaldo' : 'sin_respaldo'))
    // Dato concreto: una cifra o fecha factual, o una cita textual que aparece
    // literalmente en el texto de la fuente (p. ej. un PDA citado entre comillas).
    const textoFuente = piezas.get(e.clave)?.fragmento.texto ?? e.respaldo ?? ''
    const conDatos = valida && (datosVerificables(unidad({ e, r })).some((d) => !(r?.reactivo != null && propiosDe.get(r.reactivo)?.includes(d))) || citasTextuales(unidad({ e, r })).some((c) => citaEnFuente(c, textoFuente)))
    return { ...e, valida, motivo: razon, ancla, papel: r?.papel ?? null, reactivo: r?.numero ?? null, ...(conDatos ? { datos: true } : {}), ...(valida && v?.alcance ? { alcance: v.alcance } : {}) }
  })
  // Una clave con alguna afirmación sin respaldo no se presenta (sin anclas).
  for (const k of fallidas) anclasPorClave.delete(k)
  return { evaluadas, anclasPorClave }
}

// Anclas por fuente de las evidencias válidas (una fuente reúne las de todas sus claves).
// Claves (acervo) o fuentes (web) con respaldo de DATOS demostrado y ancla.
// Datos LOCALIZADOS por clave o fuente: solo las anclas cuyo renglón tiene el
// dato y sus reactivos (las demás anclas de la misma fuente siguen siendo
// referencia consultada; un dato no eleva a toda la fuente).
export function datosLocalizados(evaluadas: EvidenciaEvaluada[], por: 'clave' | 'fuente'): Map<string, DatosLocalizados> {
  const m = new Map<string, DatosLocalizados>()
  for (const e of evaluadas) {
    if (!e.valida || !e.datos || !e.ancla) continue
    const k = por === 'clave' ? e.clave : e.fuente
    const d = m.get(k) ?? { anclas: [], reactivos: [] }
    if (!d.anclas.includes(e.ancla)) d.anclas.push(e.ancla)
    if (e.reactivo != null && !d.reactivos.includes(e.reactivo)) d.reactivos.push(e.reactivo)
    m.set(k, d)
  }
  return m
}
export const conRespaldoDeDatos = (evaluadas: EvidenciaEvaluada[], por: 'clave' | 'fuente') => new Set(datosLocalizados(evaluadas, por).keys())
export function anclasPorFuente(evaluadas: EvidenciaEvaluada[], anclasPorClave: Map<string, string[]>): Map<string, string[]> {
  const m = new Map<string, string[]>()
  for (const e of evaluadas) {
    if (!e.valida) continue
    const lista = m.get(e.fuente) ?? []
    for (const a of anclasPorClave.get(e.clave) ?? []) if (!lista.includes(a)) lista.push(a)
    m.set(e.fuente, lista)
  }
  return m
}

// Telemetría estructural (solo conteos, sin texto): por procedencia, papel y motivo.
export function resumenDeEvidencias(evaluadas: EvidenciaEvaluada[]): string {
  const cuenta = (f: (e: EvidenciaEvaluada) => string | null) => { const m = new Map<string, number>(); for (const e of evaluadas) { const k = f(e); if (k) m.set(k, (m.get(k) ?? 0) + 1) } return [...m].map(([k, v]) => `${k}:${v}`).join(',') || '-' }
  const motivo = (e: EvidenciaEvaluada) => (e.valida ? null : (e.motivo ?? 'sin_respaldo').replace(/:.*$/, '').replace(/^dato sin respaldo.*/, 'dato_sin_respaldo').replace(/^oraci[oó]n sin relaci[oó]n.*/, 'sin_relacion').replace(/^clave inexistente$/, 'clave_inexistente'))
  // Métricas separadas (sin presentar como comprobado lo que no se puede
  // determinar): precisión de citas = asociaciones aceptadas / declaradas;
  // alcance de lo aceptado (proposición completa o solo sus datos); cobertura
  // factual MÍNIMA = afirmaciones con un dato localizado y anclado en la fuente
  // (cota inferior: lo que el sistema no localiza no se da por cubierto ni por
  // no cubierto). La pertinencia de la recuperación va en la línea [ACERVO] intencion.
  const declaradas = evaluadas.filter((e) => e.procedencia !== 'web_inspeccion')
  return `candidatas=${cuenta((e) => e.procedencia)} validas=${cuenta((e) => (e.valida ? e.procedencia : null))} papeles=${cuenta((e) => e.papel ?? 'sin_ubicar')} rechazos=${cuenta(motivo)} anclas=${evaluadas.filter((e) => e.ancla).length} precision_citas=${declaradas.filter((e) => e.valida).length}/${declaradas.length} alcance=${cuenta((e) => (e.valida ? e.alcance ?? 'proposicion' : null))} cobertura_factual_minima=${evaluadas.filter((e) => e.valida && e.datos && e.ancla).length}`
}

// Bloque de texto de la respuesta con sus citas web (asociación real de la API).
export type BloqueCitado = { texto: string; citas: { url: string; citado: string }[] }
// Evidencias de las citas web: cada cita de un bloque se evalúa contra CADA
// renglón del bloque por separado (nunca se atribuye a todo el bloque).
export function evidenciasWeb(bloques: BloqueCitado[], urls: ReadonlySet<string>): EvidenciaCitada[] {
  const salida: EvidenciaCitada[] = []
  let n = 0
  for (const b of bloques) for (const c of b.citas) {
    if (!urls.has(c.url) || !c.citado.trim()) continue
    for (const renglon of b.texto.split('\n').map((x) => x.trim()).filter(Boolean)) {
      const clave = `W${++n}`
      for (const oracion of renglon.split(/(?<=[.!?;…])\s+/).filter((x) => x.trim())) salida.push({ clave, fuente: c.url, procedencia: 'web_oficial', oracion, respaldo: c.citado })
    }
  }
  return salida
}

// Evidencia CANDIDATA de una página oficial inspeccionada (texto ya descargado
// por la inspección, en memoria): cada renglón del contenido definitivo que
// comparte un pasaje literal con la página, con las oraciones de la página que
// lo contienen como respaldo. La coincidencia solo LOCALIZA: el respaldo lo
// decide evaluarEvidencias con las reglas del verificador.
export function evidenciasDeInspeccion(paginas: { url: string; legible: string }[], textoFinal: string): EvidenciaCitada[] {
  const salida: EvidenciaCitada[] = []
  let n = 0
  for (const p of paginas) {
    const oraciones = p.legible.split(/(?<=[.!?;])\s+|\n+/).map((t) => t.trim()).filter((t) => t.length > 20).map((t) => ({ texto: t, norm: normalizarParaPasajes(t) }))
    const pagina = normalizarParaPasajes(p.legible)
    for (const renglon of textoFinal.split('\n')) {
      if (!renglon.trim()) continue
      const pasajes = pasajesComunes(renglon, pagina)
      if (!pasajes.length) continue
      const respaldo = oraciones.filter((o) => pasajes.some((x) => o.norm.includes(x))).map((o) => o.texto)
      if (respaldo.length) salida.push({ clave: `I${++n}`, fuente: p.url, procedencia: 'web_inspeccion', oracion: renglon.trim(), respaldo: respaldo.join(' ') })
    }
  }
  return salida
}

// Correspondencia de renglones del documento anterior en el nuevo.
type PlanCorrespondencia = Pick<PlanEdicion, 'huella' | 'parches' | 'generar' | 'reactivos' | 'vista'>
const toca = (r: Rango, l: Rango) => (r.fin > r.inicio ? r.inicio < l.fin && r.fin > l.inicio : r.inicio > l.inicio && r.inicio < l.fin)

// Alineación ordenada (subsecuencia común más larga) de los renglones fuera de
// reactivos: índice anterior → índice nuevo. Sin alineación si es demasiado grande.
function alineacion(o: Renglon[], n: Renglon[]): Map<number, number> {
  const io = o.map((r, i) => [r, i] as const).filter(([r]) => r.reactivo === null && r.normal)
  const jn = n.map((r, j) => [r, j] as const).filter(([r]) => r.reactivo === null && r.normal)
  const res = new Map<number, number>()
  if (io.length * jn.length > 250_000) return res
  const L = Array.from({ length: io.length + 1 }, () => new Uint16Array(jn.length + 1))
  for (let a = io.length - 1; a >= 0; a--) for (let b = jn.length - 1; b >= 0; b--) L[a][b] = io[a][0].normal === jn[b][0].normal ? L[a + 1][b + 1] + 1 : Math.max(L[a + 1][b], L[a][b + 1])
  for (let a = 0, b = 0; a < io.length && b < jn.length;) {
    if (io[a][0].normal === jn[b][0].normal) { res.set(io[a][1], jn[b][1]); a++; b++ }
    else if (L[a + 1][b] >= L[a][b + 1]) a++
    else b++
  }
  return res
}

export type ResultadoAnclas = { vigentes: string[]; invalidadas: number; ambiguas: number }

// Anclas de una fuente que siguen respaldando un renglón intacto del documento
// nuevo. plan: el de la edición parcial que produjo `nuevo` desde `anterior`.
export function anclasVigentes(anclas: string[], anterior: string, nuevo: string, plan: PlanCorrespondencia | null): ResultadoAnclas {
  if (!anclas.length) return { vigentes: [], invalidadas: 0, ambiguas: 0 }
  // Plan de UNA sección (vista): las anclas de la vista se evalúan en ella con
  // el mismo criterio; fuera de la vista el texto queda idéntico, así que un
  // ancla sobrevive si identifica un solo renglón antes y después, fuera de la
  // vista en ambos.
  if (plan?.vista) {
    if (huellaDe(anterior) !== plan.vista.huella) return { vigentes: [], invalidadas: anclas.length, ambiguas: 0 }
    const { vista, ...propio } = plan
    const finNuevo = vista.fin + (nuevo.length - anterior.length)
    const o = renglonesDe(anterior), n = renglonesDe(nuevo)
    const co = conteoDe(o), cn = conteoDe(n)
    const dentro = (h: string) => o.some((r) => r.huella === h && r.inicio >= vista.inicio && r.inicio < vista.fin)
    const interior = anclasVigentes(anclas.filter(dentro), anterior.slice(vista.inicio, vista.fin), nuevo.slice(vista.inicio, finNuevo), propio)
    const salida: ResultadoAnclas = { vigentes: [...interior.vigentes], invalidadas: interior.invalidadas, ambiguas: interior.ambiguas }
    for (const h of anclas.filter((x) => !dentro(x))) {
      if ((co.get(h) ?? 0) > 1 || (cn.get(h) ?? 0) > 1) { salida.ambiguas++; continue }
      const j = n.find((r) => r.huella === h)
      if (j && o.some((r) => r.huella === h) && (j.inicio < vista.inicio || j.inicio >= finNuevo)) salida.vigentes.push(h)
      else salida.invalidadas++
    }
    return salida
  }
  // Plan de otro snapshot: sin correspondencia demostrable.
  if (plan && huellaDe(anterior) !== plan.huella) return { vigentes: [], invalidadas: anclas.length, ambiguas: 0 }
  const o = renglonesDe(anterior)
  const n = renglonesDe(nuevo)
  const co = conteoDe(o)
  const cn = conteoDe(n)
  // Con plan la numeración es única en lo planificado (mapeo por número visible).
  const mapeo = new Map<number, number>(plan?.reactivos?.mapeo ?? [...new Set(o.flatMap((r) => (r.numero === null ? [] : [r.numero])))].map((k) => [k, k] as [number, number]))
  // Parche estructural: renumeración de una cabecera o traslado de un reactivo
  // completo (mover) con su mismo contenido; cualquier otro cambia contenido.
  const zonasO = zonasDeReactivos(anterior)
  const conMarca = (t: string, k: number) => { const c = cabezaDe(t, { inicio: 0, fin: t.length }, k); return normalizarRenglon(c ? t.slice(0, c.inicio) + '#' + t.slice(c.fin) : t) }
  const estructural = (p: PlanEdicion['parches'][number]) => {
    if (/^\d{1,2}$/.test(p.texto) && /^\d{1,2}$/.test(anterior.slice(p.inicio, p.fin))) return true
    const llega = Number(p.unidad.match(/^R(\d+)$/)?.[1])
    const ranura = mapeo.get(llega)
    return Number.isInteger(llega) && ranura !== undefined && zonasO.some((z) => z.numero === llega && conMarca(anterior.slice(z.inicio, z.fin), llega) === conMarca(p.texto, ranura))
  }
  // Enunciado (primer renglón del reactivo, sin su número) para la correspondencia sin plan.
  // Contenido completo de cada reactivo (todas sus zonas, sin su número): el
  // contexto del que dependen sus renglones.
  const contenidos = (rs: Renglon[]) => { const m = new Map<string, string[]>(); for (const r of rs) if (r.reactivo !== null && r.normal) m.set(r.reactivo, [...(m.get(r.reactivo) ?? []), r.normal]); return new Map([...m].map(([k, v]) => [k, v.join('\n')])) }
  const ko = contenidos(o)
  const kn = contenidos(n)
  const mismoContexto = (a: string, b: string | null) => b !== null && ko.get(a) !== undefined && ko.get(a) === kn.get(b)
  const repetido = (m: Map<string, string>, e: string) => [...m.values()].filter((x) => x === e).length !== 1
  const alineados = plan ? null : alineacion(o, n)
  let invalidadas = 0
  let ambiguas = 0
  const vigentes: string[] = []
  for (const h of anclas) {
    // Un ancla debe identificar UN renglón antes y después (nunca uno de varios iguales).
    if ((co.get(h) ?? 0) > 1 || (cn.get(h) ?? 0) > 1) { ambiguas++; continue }
    const i = o.findIndex((r) => r.huella === h)
    const j = n.findIndex((r) => r.huella === h)
    if (i < 0 || j < 0) { invalidadas++; continue }
    const l = o[i]
    const q = n[j]
    let sobrevive: boolean
    if (plan) {
      if (plan.generar.some((g) => toca(g, l))) sobrevive = false
      else if (l.reactivo !== null) sobrevive = plan.parches.filter((p) => toca(p, l)).every(estructural) && mapeo.get(l.numero!) !== undefined && q.numero === mapeo.get(l.numero!) && mismoContexto(l.reactivo, q.reactivo)
      else sobrevive = !plan.parches.some((p) => toca(p, l)) && q.reactivo === null
    } else if (l.reactivo !== null) {
      // El mismo reactivo (contenido completo idéntico y único), en cualquier posición.
      const k = ko.get(l.reactivo)
      sobrevive = mismoContexto(l.reactivo, q.reactivo) && !!k && !repetido(ko, k) && !repetido(kn, k)
    } else sobrevive = q.reactivo === null && alineados!.get(i) === j
    if (sobrevive) vigentes.push(h)
    else invalidadas++
  }
  return { vigentes, invalidadas, ambiguas }
}

export type ResumenHerencia = { previas: number; conAncla: number; historicas: number; historicasHeredadas: number; sinAncla: number; conservadas: number; retiradas: number; anclasConservadas: number; anclasInvalidadas: number; anclasAmbiguas: number }

// Herencia de las fuentes de la versión anterior (fila canónica del referente).
// historica: la política de siempre para las fuentes SIN anclas (contenido
// conservado o reordenado); nunca se les inventa una asociación.
// pertinentes: «identidad@página» de las piezas que la recuperación de ESTE turno
// volvió a encontrar pertinentes para el contenido (la edición prefiere las
// fuentes anteriores): una referencia sin anclas (consultada o complementaria)
// sigue mientras sea pertinente, siempre sin anclas ni respaldo atribuido.
export function heredarFuentes(previas: FuenteConEvidencia[], anterior: string, nuevo: string, plan: PlanCorrespondencia | null, historica: boolean, pertinentes?: ReadonlySet<string>): { heredadas: FuenteConEvidencia[]; resumen: ResumenHerencia } {
  const resumen: ResumenHerencia = { previas: previas.length, conAncla: 0, historicas: 0, historicasHeredadas: 0, sinAncla: 0, conservadas: 0, retiradas: 0, anclasConservadas: 0, anclasInvalidadas: 0, anclasAmbiguas: 0 }
  const heredadas: FuenteConEvidencia[] = []
  for (const f of previas) {
    if (f.anclas === undefined) {
      resumen.historicas++
      if (historica) { heredadas.push({ ...f, heredada: true }); resumen.historicasHeredadas++ }
      continue
    }
    // Fuente nueva que no pudo recibir un ancla válida: sin derechos de herencia.
    if (!f.anclas.length) {
      resumen.sinAncla++
      if (f.tipo === 'acervo' && pertinentes?.has(`${f.identidad}@${f.pagina ?? ''}`)) { const referencia = { ...f, anclas: [], heredada: true as const }; delete referencia.respaldo; delete referencia.anclasConDato; delete referencia.datosEn; heredadas.push(referencia); resumen.conservadas++ } else resumen.retiradas++
      continue
    }
    resumen.conAncla++
    const r = anclasVigentes(f.anclas, anterior, nuevo, plan)
    resumen.anclasConservadas += r.vigentes.length
    resumen.anclasInvalidadas += r.invalidadas
    resumen.anclasAmbiguas += r.ambiguas
    // El respaldo de datos sigue SOLO con las anclas que lo demostraban y siguen
    // vigentes (renumeradas a su reactivo en el texto nuevo); una fuente histórica
    // con respaldo sin ubicar lo conserva solo si TODAS sus anclas siguen vigentes.
    // Sin anclas, una fuente pertinente queda como referencia.
    const { respaldo, anclasConDato, datosEn: _datosEn, ...sinRespaldo } = f
    void _datosEn
    const conDato = anclasConDato ? anclasConDato.filter((a) => r.vigentes.includes(a)) : null
    const datos = !respaldo ? {} : conDato ? respaldoDeDatos({ anclas: conDato, reactivos: [...new Set(renglonesDe(nuevo).filter((x) => x.huella && conDato.includes(x.huella) && x.numero !== null).map((x) => x.numero!))] }, r.vigentes) : r.vigentes.length === f.anclas.length ? { respaldo } : {}
    if (r.vigentes.length) { heredadas.push({ ...sinRespaldo, ...datos, heredada: true, anclas: r.vigentes }); resumen.conservadas++ }
    else if (f.tipo === 'acervo' && pertinentes?.has(`${f.identidad}@${f.pagina ?? ''}`)) { heredadas.push({ ...sinRespaldo, heredada: true, anclas: [] }); resumen.conservadas++ }
    else resumen.retiradas++
  }
  return { heredadas, resumen }
}

// Identidad EXACTA de la fuente: documento y página del acervo, o la URL completa
// (sin normalizarla: dos páginas con el mismo título son fuentes distintas).
export const claveDeFuente = (f: FuenteConEvidencia) => (f.tipo === 'acervo' ? `acervo:${f.identidad}|${f.pagina ?? ''}` : `web:${f.url}`)
const claveDe = claveDeFuente
const unir = (a: string[] | undefined, b: string[] | undefined) => (a === undefined && b === undefined ? undefined : [...new Set([...(a ?? []), ...(b ?? [])])])

// Fusión determinista: las de `primero` conservan su lugar y absorben las
// anclas de su equivalente (misma identidad exacta) en `despues`; de lo
// restante, lo no heredado sigue en orden y lo heredado va al final (más anclas
// primero; las históricas al último). Anclas acotadas por fuente.
export function combinarFuentes(primero: FuenteConEvidencia[], despues: FuenteConEvidencia[]): { fuentes: FuenteConEvidencia[]; fusionadas: number; recorteAnclas: number } {
  let fusionadas = 0
  let recorteAnclas = 0
  const salida = primero.map((f) => ({ ...f }))
  const restantes: FuenteConEvidencia[] = []
  for (const d of despues) {
    const igual = salida.find((f) => claveDe(f) === claveDe(d))
    if (!igual) { if (!restantes.some((f) => claveDe(f) === claveDe(d))) restantes.push(d); continue }
    fusionadas++
    const anclas = unir(igual.anclas, d.anclas)
    if (anclas !== undefined) igual.anclas = anclas
    if (d.respaldo === 'datos') {
      // Datos localizados de ambas (sin ubicar si alguna es histórica sin ubicación).
      const ubicados = (igual.respaldo !== 'datos' || igual.anclasConDato) && d.anclasConDato
      igual.respaldo = 'datos'
      if (ubicados) { igual.anclasConDato = [...new Set([...(igual.anclasConDato ?? []), ...d.anclasConDato!])]; const rs = [...new Set([...(igual.datosEn ?? []), ...(d.datosEn ?? [])])].sort((a, b) => a - b); if (rs.length) igual.datosEn = rs } else { delete igual.anclasConDato; delete igual.datosEn }
    }
  }
  const heredadas = restantes.filter((f) => f.heredada).map((f, i) => ({ f, i })).sort((a, b) => (b.f.anclas?.length ?? -1) - (a.f.anclas?.length ?? -1) || a.i - b.i).map((x) => x.f)
  const fuentes = [...salida, ...restantes.filter((f) => !f.heredada), ...heredadas].map((f) => {
    if (!f.anclas || f.anclas.length <= MAXIMO_ANCLAS_POR_FUENTE) return f
    recorteAnclas += f.anclas.length - MAXIMO_ANCLAS_POR_FUENTE
    const anclas = f.anclas.slice(0, MAXIMO_ANCLAS_POR_FUENTE)
    // El dato localizado sigue solo con sus anclas conservadas.
    if (!f.anclasConDato) return { ...f, anclas }
    const { respaldo: _r, anclasConDato: _a, datosEn: _d, ...resto } = f
    void _r; void _a; void _d
    const conDato = f.anclasConDato.filter((a) => anclas.includes(a))
    return conDato.length ? { ...resto, anclas, respaldo: 'datos' as const, anclasConDato: conDato, ...(f.datosEn && conDato.length === f.anclasConDato.length ? { datosEn: f.datosEn } : {}) } : { ...resto, anclas }
  })
  return { fuentes, fusionadas, recorteAnclas }
}

// Límites de persistencia: a lo más 8 fuentes (primero se retiran las
// heredadas del final) y un tamaño acotado (se retiran anclas desde la última
// fuente). Una fuente que pierde todas sus anclas por tamaño queda como nueva
// sin ancla (sin derechos de herencia), nunca como histórica.
export function limitarFuentes(fuentes: FuenteConfirmada[]): { fuentes: FuenteConfirmada[]; recorteFuentes: number; recorteAnclas: number } {
  let lista = [...fuentes]
  let recorteFuentes = 0
  while (lista.length > MAXIMO_FUENTES) {
    const k = lista.map((f, i) => ({ f, i })).reverse().find((x) => conEvidencia(x.f) && x.f.heredada)?.i ?? lista.length - 1
    lista = lista.filter((_, i) => i !== k)
    recorteFuentes++
  }
  let recorteAnclas = 0
  for (let i = lista.length - 1; i >= 0 && JSON.stringify(lista).length > PRESUPUESTO_FUENTES; i--) {
    const f = lista[i]
    if (!conEvidencia(f) || !f.anclas?.length) continue
    recorteAnclas += f.anclas.length
    lista[i] = { ...f, anclas: [] }
  }
  return { fuentes: lista, recorteFuentes, recorteAnclas }
}
