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
import { zonasDeReactivos } from '../verificacion/reactivos'
import { palabras, validarCitas, type Cita } from './citas'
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

type Renglon = Rango & { normal: string; visible: string; huella: string | null; reactivo: number | null }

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
    return { inicio, fin, normal, visible: normalizarRenglon(l), huella: palabras(normal).size >= MINIMO_PALABRAS_ANCLA ? huellaDeTexto(normal) : null, reactivo: zonas.find((z) => inicio >= z.inicio && inicio < z.fin)?.numero ?? null }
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
export type Procedencia = 'acervo' | 'web_oficial'
// clave: misma clave para las afirmaciones que el verificador evalúa juntas
// (todas deben respaldarse; una que falle invalida la clave).
export type EvidenciaCitada = { clave: string; fuente: string; procedencia: Procedencia; oracion: string; respaldo: string }
export type EvidenciaEvaluada = EvidenciaCitada & { valida: boolean; motivo: string | null; ancla: string | null }

export function evaluarEvidencias(evidencias: EvidenciaCitada[], textoFinal: string): { evaluadas: EvidenciaEvaluada[]; anclasPorClave: Map<string, string[]> } {
  const piezas = new Map<string, PiezaEvidencia>()
  // Sin evidencia original (clave inexistente): el verificador la descarta como siempre.
  for (const e of evidencias) if (!piezas.has(e.clave) && e.respaldo) piezas.set(e.clave, { clave: e.clave, extracto: '', fragmento: { encabezado: '', texto: e.respaldo } as PiezaEvidencia['fragmento'] })
  const citas: Cita[] = evidencias.map((e) => ({ clave: e.clave, oracion: e.oracion }))
  const { validas, descartadas } = validarCitas(citas, [...piezas.values()])
  const anclasPorClave = anclasDeCitas(citas, new Set(validas.keys()), textoFinal)
  const evaluadas = evidencias.map((e) => {
    const valida = validas.has(e.clave)
    return { ...e, valida, motivo: valida ? null : descartadas.find((d) => d.clave === e.clave)?.motivo ?? 'sin_respaldo', ancla: valida ? anclasPorClave.get(e.clave)?.[0] ?? null : null }
  })
  return { evaluadas, anclasPorClave }
}

// Anclas por fuente de las evidencias válidas (una fuente reúne las de todas sus claves).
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

// Bloque de texto de la respuesta con sus citas web (asociación real de la API).
export type BloqueCitado = { texto: string; citas: { url: string; citado: string }[] }
// Evidencias de las citas web: cada cita de un bloque se evalúa contra CADA
// renglón del bloque por separado (nunca se atribuye a todo el bloque), y un
// renglón con varias oraciones exige respaldo de todas (misma clave).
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

// Correspondencia de renglones del documento anterior en el nuevo.
type PlanCorrespondencia = Pick<PlanEdicion, 'huella' | 'parches' | 'generar' | 'reactivos'>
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
  // Plan de otro snapshot: sin correspondencia demostrable.
  if (plan && huellaDe(anterior) !== plan.huella) return { vigentes: [], invalidadas: anclas.length, ambiguas: 0 }
  const o = renglonesDe(anterior)
  const n = renglonesDe(nuevo)
  const co = conteoDe(o)
  const cn = conteoDe(n)
  const mapeo = new Map<number, number>(plan?.reactivos?.mapeo ?? [...new Set(o.flatMap((r) => (r.reactivo === null ? [] : [r.reactivo])))].map((k) => [k, k] as [number, number]))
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
  const contenidos = (rs: Renglon[]) => { const m = new Map<number, string[]>(); for (const r of rs) if (r.reactivo !== null && r.normal) m.set(r.reactivo, [...(m.get(r.reactivo) ?? []), r.normal]); return new Map([...m].map(([k, v]) => [k, v.join('\n')])) }
  const ko = contenidos(o)
  const kn = contenidos(n)
  const mismoContexto = (a: number, b: number | null) => b !== null && ko.get(a) !== undefined && ko.get(a) === kn.get(b)
  const repetido = (m: Map<number, string>, e: string) => [...m.values()].filter((x) => x === e).length !== 1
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
      else if (l.reactivo !== null) sobrevive = plan.parches.filter((p) => toca(p, l)).every(estructural) && mapeo.get(l.reactivo) !== undefined && q.reactivo === mapeo.get(l.reactivo) && mismoContexto(l.reactivo, q.reactivo)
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
export function heredarFuentes(previas: FuenteConEvidencia[], anterior: string, nuevo: string, plan: PlanCorrespondencia | null, historica: boolean): { heredadas: FuenteConEvidencia[]; resumen: ResumenHerencia } {
  const resumen: ResumenHerencia = { previas: previas.length, conAncla: 0, historicas: 0, historicasHeredadas: 0, sinAncla: 0, conservadas: 0, retiradas: 0, anclasConservadas: 0, anclasInvalidadas: 0, anclasAmbiguas: 0 }
  const heredadas: FuenteConEvidencia[] = []
  for (const f of previas) {
    if (f.anclas === undefined) {
      resumen.historicas++
      if (historica) { heredadas.push({ ...f, heredada: true }); resumen.historicasHeredadas++ }
      continue
    }
    // Fuente nueva que no pudo recibir un ancla válida: sin derechos de herencia.
    if (!f.anclas.length) { resumen.sinAncla++; resumen.retiradas++; continue }
    resumen.conAncla++
    const r = anclasVigentes(f.anclas, anterior, nuevo, plan)
    resumen.anclasConservadas += r.vigentes.length
    resumen.anclasInvalidadas += r.invalidadas
    resumen.anclasAmbiguas += r.ambiguas
    if (r.vigentes.length) { heredadas.push({ ...f, heredada: true, anclas: r.vigentes }); resumen.conservadas++ }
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
  }
  const heredadas = restantes.filter((f) => f.heredada).map((f, i) => ({ f, i })).sort((a, b) => (b.f.anclas?.length ?? -1) - (a.f.anclas?.length ?? -1) || a.i - b.i).map((x) => x.f)
  const fuentes = [...salida, ...restantes.filter((f) => !f.heredada), ...heredadas].map((f) => {
    if (!f.anclas || f.anclas.length <= MAXIMO_ANCLAS_POR_FUENTE) return f
    recorteAnclas += f.anclas.length - MAXIMO_ANCLAS_POR_FUENTE
    return { ...f, anclas: f.anclas.slice(0, MAXIMO_ANCLAS_POR_FUENTE) }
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
