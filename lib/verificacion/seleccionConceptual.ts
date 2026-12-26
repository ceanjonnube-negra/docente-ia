// lib/verificacion/seleccionConceptual.ts
//
// Selección conceptual del motor de calidad (fase 1): QUÉ unidades del
// contenido definitivo conviene que la revisión semántica examine y con QUÉ
// evidencia del turno, sin IA, búsquedas ni descargas. Seleccionar no es un
// veredicto: una unidad elegida no es incorrecta; solo tiene más prioridad.
//
// Unidad: un reactivo completo (enunciado, opciones, clave y explicación, que
// comparten contexto) o un párrafo de prosa con afirmaciones. Su prioridad
// combina factores GENERALES (ninguno indispensable ni específico de una
// materia): perfil y riesgo de Nivel0, papel estructural (lector canónico),
// premisas de los enunciados, respuestas correctas, explicaciones, relaciones
// entre conceptos, estado de la evidencia y señales léxicas (estas solo
// priorizan). El respaldo documental NO reduce el riesgo conceptual: una
// fuente puede respaldar nombres o fechas sin respaldar la interpretación.
//
// Estados de la evidencia de una unidad (la ausencia de evidencia no es
// falsedad):
//   respaldo_comprobado    el verificador aceptó la afirmación contra la fuente
//   posible_contradiccion  la fuente trata lo mismo pero no sostiene sus datos,
//                          su polaridad o todo lo que afirma (sobreinterpretación)
//   evidencia_insuficiente hay evidencia evaluada que no alcanza a respaldarla
//   evidencia_disponible   material recuperado del turno pertinente, no evaluado
//   sin_evidencia          nada del turno la trata
//
// El presupuesto es de tokens (no un número fijo de unidades): las unidades
// críticas (defecto determinista o posible contradicción) entran siempre
// hasta un techo, y el resto por prioridad mientras quepa.

import { normalizarRenglon, renglonesEstructurales, type EvidenciaEvaluada, type Papel, type Procedencia } from '../acervo/anclas'
import { datosVerificables, palabras, raiz } from '../acervo/citas'
import type { PiezaEvidencia } from '../acervo/evidencia'
import { esEstructural, senalesDeRevision } from '../acervo/riesgo'
import { incidenciasSemanticas, mapaDelDocumento } from '../chat/edicionParcial'
import type { PerfilContenido } from '../clasificadorNivel0'

export type Dimension = 'factual' | 'conceptual' | 'didactica'
export type EstadoEvidencia = 'respaldo_comprobado' | 'posible_contradiccion' | 'evidencia_insuficiente' | 'evidencia_disponible' | 'sin_evidencia'
const GRAVEDAD: EstadoEvidencia[] = ['posible_contradiccion', 'respaldo_comprobado', 'evidencia_insuficiente', 'evidencia_disponible', 'sin_evidencia']

export type EvidenciaDeUnidad = { id: string; procedencia: Procedencia | 'acervo_recuperado'; fuente: string; extracto: string; estado: EstadoEvidencia }
export type UnidadConceptual = {
  id: string
  reactivo: number | null
  inicio: number
  fin: number
  papeles: Papel[]
  dimensiones: Dimension[]
  razones: string[]
  prioridad: number
  critica: boolean
  estadoEvidencia: EstadoEvidencia
  evidencias: string[]
  tokens: number
}
export type SeleccionConceptual = { unidades: UnidadConceptual[]; seleccionadas: UnidadConceptual[]; evidencias: EvidenciaDeUnidad[]; presupuesto: number; tokens: number }

// Presupuesto de entrada (tokens estimados) por riesgo del perfil: una fracción
// del material (para priorizar y no enviarlo completo) con un tope; las
// unidades críticas entran hasta el doble.
// piso: un material pequeño se revisa completo (cuesta poco; la proporción no debe excluirlo).
// Sin perfil o con riesgo bajo no se abre una revisión por defecto: solo entran
// las unidades críticas (defecto determinista o posible contradicción).
export const PRESUPUESTO_SELECCION = { fraccion: { alto: 0.6, medio: 0.45, bajo: 0, sinPerfil: 0 }, tope: { alto: 3_000, medio: 1_800, bajo: 600, sinPerfil: 600 }, piso: { alto: 600, medio: 600, bajo: 0, sinPerfil: 0 }, techoCriticas: 2, extracto: 300, evidenciasPorUnidad: 3 }
const tokensDe = (t: string) => Math.ceil(t.length / 3.5)
const raices = (t: string) => new Set([...palabras(t)].map(raiz))
const comunes = (a: Set<string>, b: Set<string>) => [...a].filter((x) => b.has(x)).length
// Relaciones entre conceptos (definición, diferencia, causa, condición, pertenencia):
// estructura del enunciado, no un tema.
const RELACION = /\b(?:es|son|era|fue|fueron|se llama|se llaman|se conoce|se denomina|significa|equivale|consiste|se diferencia|a diferencia de|mientras que|provoca|causa|produce|permite|depende|se debe|ocurre cuando|forma parte|pertenece|se clasifica|representa|simboliza|reconoci[oó]|estableci[oó]|origin[oó])\b/i
// Identidad terminológica (nombrar, equiparar o alternar términos): donde se
// concentra la confusión entre conceptos relacionados, en cualquier disciplina.
const IDENTIDAD = /\b(?:se llaman?|se denominan?|se conocen? (?:tambi[eé]n )?como|tambi[eé]n (?:se )?(?:llamad[oa]s?|conocid[oa]s?|denominad[oa]s?)|conocid[oa]s? (?:tambi[eé]n )?como|es decir|o sea|sin[oó]nimo|es lo mismo que|equivale a)\b/i
// Premisa dentro de una pregunta: una cláusula que afirma algo (relativa o subordinada con verbo).
const PREMISA = /\b(?:en (?:el|la|los|las) que|del que|de la que|de los que|de las que|por (?:el|la) que|donde|cuando|porque|ya que|si)\s+\p{L}+/iu

// Extracto de la evidencia más pertinente para la unidad (oraciones con más
// raíces en común, acotado): material real del turno, nunca inventado.
function extractoPertinente(respaldo: string, unidad: Set<string>, maximo: number): { texto: string; comunes: number } {
  const oraciones = respaldo.split(/(?<=[.!?;])\s+|\n+/).map((o) => o.trim()).filter((o) => o.length > 15)
  const puntuadas = oraciones.map((o) => ({ o, n: comunes(raices(o), unidad) })).sort((a, b) => b.n - a.n)
  let texto = ''
  let n = 0
  for (const x of puntuadas) {
    if (!x.n || texto.length + x.o.length + 1 > maximo) continue
    texto = texto ? `${texto} ${x.o}` : x.o
    n = Math.max(n, x.n)
  }
  return { texto: texto || (puntuadas[0]?.o ?? '').slice(0, maximo), comunes: n }
}

// Estado de una evidencia evaluada respecto de la afirmación de su renglón.
// Ausencia de respaldo, evidencia insuficiente y contradicción son distintas:
// una cita rechazada (dato que el fragmento no contiene, oración sin relación)
// NO contradice nada; solo una polaridad opuesta sobre una AFIRMACIÓN del
// material (con proposición: no una pregunta, una instrucción ni un fragmento
// citado) que comparte contenido con la fuente es una posible contradicción.
// Un dato propio del ejercicio (aparece en su enunciado u opciones: valores de un
// problema inventado) no es una cifra atribuida a la realidad: no se contradice.
const NUMERO = /\d+(?:[.,]\d+)?/g
function estadoDe(e: EvidenciaEvaluada, extracto: { texto: string; comunes: number }, afirmativa: boolean, propios: string): EstadoEvidencia {
  const afirmacion = raices(e.oracion)
  if (e.valida) {
    // Sobreinterpretación: la afirmación dice bastante más de lo que su respaldo contiene.
    const fuera = [...afirmacion].filter((r) => !raices(extracto.texto).has(r)).length
    return afirmacion.size >= 6 && fuera / afirmacion.size >= 0.5 ? 'evidencia_insuficiente' : 'respaldo_comprobado'
  }
  const motivo = e.motivo ?? ''
  if (!afirmativa || extracto.comunes < 3) return 'evidencia_insuficiente'
  // Polaridad opuesta: contradicción solo si la oración pertinente de la fuente
  // trata lo MISMO (comparte la mayor parte del contenido de la afirmación); una
  // negación que el fragmento no menciona no lo contradice.
  if (/polaridad/.test(motivo)) return extracto.comunes >= 4 && extracto.comunes / Math.max(afirmacion.size, 1) >= 0.6 ? 'posible_contradiccion' : 'evidencia_insuficiente'
  // Dato sin respaldo: contradicción solo si la MISMA oración de la fuente da otro
  // dato del mismo tipo (1850 frente a 1950); si solo le falta, es insuficiencia.
  const dato = motivo.match(/^dato sin respaldo[^:]*:\s*(.+)$/)?.[1]?.trim()
  if (dato && !propios.includes(dato) && /\d/.test(dato) && (extracto.texto.match(NUMERO) ?? []).some((n) => n !== dato && n.length === (dato.match(NUMERO)?.[0] ?? '').length)) return 'posible_contradiccion'
  return 'evidencia_insuficiente'
}

// soloReactivos: la prosa no es elegible (ni consume presupuesto) cuando el
// consumidor solo revisa reactivos (modos operativo y observación).
export function seleccionConceptual(texto: string, o: { perfil?: PerfilContenido | null; evaluadas?: EvidenciaEvaluada[]; piezas?: PiezaEvidencia[]; presupuestoTokens?: number; soloReactivos?: boolean } = {}): SeleccionConceptual {
  const renglones = renglonesEstructurales(texto)
  const lineas = texto.split('\n')
  const perfil = o.perfil ?? null
  const tipos = new Set(perfil?.tipos ?? [])
  // Defectos y señales deterministas ya conocidos (selección existente, reutilizada).
  const deterministas = new Map(incidenciasSemanticas(texto).map((x) => [x.numero, x]))

  // Papel de las secciones (mapa del motor de edición): el encabezado (propósito,
  // instrucciones) y el puntaje no son afirmaciones del contenido.
  const secciones = mapaDelDocumento(texto).unidades.filter((u) => u.tipo === 'seccion')
  const rolEn = (pos: number) => secciones.filter((x) => pos >= x.inicio && pos < x.fin).pop()?.rol ?? null
  // Unidades: reactivos completos y párrafos de prosa con afirmaciones.
  type Grupo = { id: string; reactivo: number | null; indices: number[] }
  const grupos: Grupo[] = []
  let parrafo: Grupo | null = null
  renglones.forEach((r, i) => {
    const linea = lineas[i]
    if (r.reactivo !== null) {
      parrafo = null
      const g = grupos.find((x) => x.reactivo === r.reactivo) ?? (grupos.push({ id: `R${r.reactivo}`, reactivo: r.reactivo, indices: [] }), grupos[grupos.length - 1])
      if (linea.trim()) g.indices.push(i)
      return
    }
    if (!linea.trim() || esEstructural(linea) || rolEn(r.inicio) === 'puntaje') { parrafo = null; return }
    if (!parrafo) { parrafo = { id: `P${grupos.filter((x) => x.reactivo === null).length + 1}`, reactivo: null, indices: [] }; grupos.push(parrafo) }
    parrafo.indices.push(i)
  })

  const pool: EvidenciaDeUnidad[] = []
  const enPool = (procedencia: EvidenciaDeUnidad['procedencia'], fuente: string, extracto: string, estado: EstadoEvidencia) => {
    const clave = normalizarRenglon(extracto)
    const previa = pool.find((x) => normalizarRenglon(x.extracto) === clave && x.fuente === fuente)
    if (previa) { if (GRAVEDAD.indexOf(estado) < GRAVEDAD.indexOf(previa.estado)) previa.estado = estado; return previa.id }
    const id = `V${pool.length + 1}`
    pool.push({ id, procedencia, fuente, extracto, estado })
    return id
  }

  const unidades: UnidadConceptual[] = []
  for (const g of grupos) {
    const rs = g.indices.map((i) => ({ r: renglones[i], linea: lineas[i] }))
    const papeles = [...new Set(rs.map((x) => x.r.papel))]
    const afirmativos = rs.filter((x) => x.r.papel !== 'distractor' && x.r.papel !== 'opcion')
    const textoUnidad = rs.map((x) => x.linea).join('\n')
    const raicesUnidad = raices(afirmativos.map((x) => x.linea).join(' '))
    const det = g.reactivo !== null ? deterministas.get(g.reactivo) : undefined
    // Un reactivo con defecto determinista nunca se descarta; la prosa necesita contenido.
    if (!det && (!afirmativos.length || (g.reactivo === null ? raicesUnidad.size < 4 : raicesUnidad.size < 2))) continue
    const razones: string[] = []
    let prioridad = 1
    // Propósito, instrucciones y demás metadatos: importancia pedagógica baja (no son contenido).
    const metadatos = g.reactivo === null && rolEn(renglones[g.indices[0]].inicio) === 'encabezado'
    if (metadatos) { prioridad -= 0.5; razones.push('metadatos') }
    if (!metadatos && perfil?.riesgo === 'alto') { prioridad += 2; razones.push('riesgo_alto') } else if (!metadatos && perfil?.riesgo === 'medio') { prioridad += 1; razones.push('riesgo_medio') }
    // Premisa del enunciado: afirma algo dentro de la pregunta.
    // Premisa del enunciado: afirma algo dentro de la pregunta, en cualquiera de sus
    // renglones propios (no en un fragmento citado ni en una instrucción).
    const enunciados = rs.filter((x) => x.r.papel === 'enunciado' && x.r.motivo !== 'fragmento' && x.linea.trim())
    const conPremisa = (l: string) => {
      const previa = l.split('¿')[0].replace(/^\s*\d+[.)]\s*/, '')
      return palabras(l).size >= 5 && (PREMISA.test(l) || !/[¿?]/.test(l) || (/[.:;]\s*$/.test(previa) && palabras(previa).size >= 4))
    }
    if (enunciados.some((x) => conPremisa(x.linea))) { prioridad += 2; razones.push('premisa') }
    if (rs.some((x) => (x.r.papel === 'correcta' || x.r.papel === 'clave') && x.r.proposicion)) { prioridad += 1; razones.push('respuesta') }
    const explicacion = rs.filter((x) => x.r.papel === 'explicacion' || x.r.papel === 'fuera').map((x) => x.linea).join(' ')
    if (explicacion) { prioridad += 1 + Math.min(1, palabras(explicacion).size / 25); razones.push(g.reactivo === null ? 'prosa' : 'explicacion') }
    if (afirmativos.some((x) => RELACION.test(x.linea))) { prioridad += 1; razones.push('relacion_conceptual') }
    if (afirmativos.some((x) => IDENTIDAD.test(x.linea))) { prioridad += 1.5; razones.push('identidad_terminologica') }
    // Cantidades y fechas en contenido factual: verificables y susceptibles de desactualizarse.
    if (tipos.has('factual') || tipos.has('tecnico_cientifico')) { if (afirmativos.some((x) => datosVerificables(x.linea).length)) { prioridad += 1; razones.push('dato_cuantitativo') } }
    const senales = [...new Set(afirmativos.flatMap((x) => senalesDeRevision(x.linea)))]
    if (senales.length) { prioridad += Math.min(1.5, 0.5 * senales.length); razones.push(...senales.map((s) => `senal:${s}`)) }
    if (det?.defectos.length) { prioridad += 3; razones.push('defecto_determinista') }
    if (det?.senales.length) { prioridad += 1; razones.push('distractor_senalado') }

    // Evidencia del turno: evaluada (aceptada o rechazada) y recuperada pertinente.
    const estados: EstadoEvidencia[] = []
    const ids: string[] = []
    const visibles = rs.map((x) => x.r.visible)
    for (const e of o.evaluadas ?? []) {
      const oracion = normalizarRenglon(e.oracion)
      const idx = visibles.findIndex((v) => v === oracion || (oracion.length > 15 && v.includes(oracion)))
      if (idx < 0 || !e.respaldo) continue
      const papel = rs[idx].r.papel
      const extracto = extractoPertinente(e.respaldo, raices(e.oracion), PRESUPUESTO_SELECCION.extracto)
      // Un distractor que coincide con la fuente puede ser otra respuesta correcta (calidad didáctica).
      if (papel === 'distractor' || papel === 'opcion') { if (extracto.comunes >= 3) { prioridad += 2; razones.push('distractor_con_evidencia'); ids.push(enPool(e.procedencia, e.fuente, extracto.texto, 'posible_contradiccion')); estados.push('posible_contradiccion') } continue }
      // Afirmación del material: con proposición y, en el enunciado, solo su parte
      // declarativa (una pregunta no afirma; su premisa previa sí).
      const linea = rs[idx].linea
      const afirmativa = rs[idx].r.proposicion !== null && (papel !== 'enunciado' || !/[¿?]/.test(linea) || palabras(linea.split('¿')[0].replace(/^\s*\d+[.)]\s*/, '')).size >= 4)
      const propios = rs.filter((x) => ['enunciado', 'distractor', 'correcta', 'opcion'].includes(x.r.papel)).map((x) => x.linea).join(' ')
      const estado = estadoDe(e, extracto, afirmativa, propios)
      estados.push(estado)
      ids.push(enPool(e.procedencia, e.fuente, extracto.texto, estado))
    }
    for (const p of o.piezas ?? []) {
      const respaldo = `${p.fragmento.encabezado ?? ''} ${p.fragmento.texto}`
      const extracto = extractoPertinente(respaldo, raicesUnidad, PRESUPUESTO_SELECCION.extracto)
      if (extracto.comunes < 3) continue
      const fuente = `${p.fragmento.identidad}@${p.fragmento.pagina ?? ''}`
      if (pool.some((x) => x.fuente === fuente && ids.includes(x.id))) continue
      estados.push('evidencia_disponible')
      ids.push(enPool('acervo_recuperado', fuente, extracto.texto, 'evidencia_disponible'))
    }
    const estadoEvidencia = estados.length ? GRAVEDAD.find((s) => estados.includes(s))! : 'sin_evidencia'
    if (estadoEvidencia === 'posible_contradiccion') { prioridad += 3; razones.push('posible_contradiccion') }
    else if (estadoEvidencia === 'evidencia_insuficiente' || estadoEvidencia === 'evidencia_disponible') { prioridad += 0.5; razones.push(estadoEvidencia) }
    else if (estadoEvidencia === 'sin_evidencia' && tipos.has('factual') && perfil?.riesgo === 'alto') { prioridad += 0.5; razones.push('sin_evidencia') }

    const dimensiones = new Set<Dimension>()
    if (tipos.has('factual')) dimensiones.add('factual')
    if (tipos.has('conceptual') || tipos.has('tecnico_cientifico') || razones.includes('relacion_conceptual')) dimensiones.add('conceptual')
    if (g.reactivo !== null || tipos.has('evaluacion_con_claves')) dimensiones.add('didactica')
    if (!dimensiones.size) dimensiones.add('conceptual')
    const critica = razones.includes('defecto_determinista') || razones.includes('posible_contradiccion')
    const primero = renglones[g.indices[0]]
    const ultimo = renglones[g.indices[g.indices.length - 1]]
    unidades.push({ id: g.id, reactivo: g.reactivo, inicio: primero.inicio, fin: ultimo.fin, papeles, dimensiones: [...dimensiones], razones, prioridad: Math.round(prioridad * 100) / 100, critica, estadoEvidencia, evidencias: [...new Set(ids)].sort((a, b) => GRAVEDAD.indexOf(pool.find((x) => x.id === a)!.estado) - GRAVEDAD.indexOf(pool.find((x) => x.id === b)!.estado)).slice(0, PRESUPUESTO_SELECCION.evidenciasPorUnidad), tokens: tokensDe(textoUnidad) })
  }

  const riesgo = perfil?.riesgo ?? 'sinPerfil'
  const elegibles = o.soloReactivos ? unidades.filter((u) => u.reactivo !== null) : unidades
  const total = elegibles.reduce((t, u) => t + u.tokens, 0)
  // Solo un perfil con contenido factual, conceptual o científico abre la revisión de
  // unidades no críticas: «evaluacion_con_claves» u «operaciones_verificables» son
  // estructura que ya cubren los mecanismos deterministas (no se delegan a la IA).
  const contenidoConceptual = tipos.has('factual') || tipos.has('conceptual') || tipos.has('tecnico_cientifico')
  const presupuesto = o.presupuestoTokens ?? (contenidoConceptual ? Math.min(PRESUPUESTO_SELECCION.tope[riesgo], Math.max(Math.ceil(total * PRESUPUESTO_SELECCION.fraccion[riesgo]), Math.min(total, PRESUPUESTO_SELECCION.piso[riesgo]))) : 0)
  // Presupuesto: críticas primero, por prioridad (un defecto determinista o una
  // contradicción que invalida la pregunta o la respuesta va antes), con un
  // techo GLOBAL que también las incluye; después el resto mientras quepa. La
  // evidencia compartida se cuenta una sola vez.
  const limiteCriticas = Math.min(PRESUPUESTO_SELECCION.tope[riesgo], Math.max(presupuesto * PRESUPUESTO_SELECCION.techoCriticas, PRESUPUESTO_SELECCION.tope.bajo))
  const orden = [...elegibles].sort((a, b) => Number(b.critica) - Number(a.critica) || b.prioridad - a.prioridad || a.inicio - b.inicio)
  const contadas = new Set<string>()
  const costo = (u: UnidadConceptual) => u.tokens + u.evidencias.filter((id) => !contadas.has(id)).reduce((t, id) => t + tokensDe(pool.find((x) => x.id === id)!.extracto), 0)
  const seleccionadas: UnidadConceptual[] = []
  let usados = 0
  for (const u of orden) {
    const c = costo(u)
    const limite = u.critica ? limiteCriticas : presupuesto
    if (usados + c > limite) continue
    seleccionadas.push(u)
    usados += c
    u.evidencias.forEach((id) => contadas.add(id))
  }
  const ids = new Set(seleccionadas.flatMap((u) => u.evidencias))
  return { unidades, seleccionadas: seleccionadas.sort((a, b) => a.inicio - b.inicio), evidencias: pool.filter((x) => ids.has(x.id)), presupuesto, tokens: usados }
}

// Telemetría estructural (solo conteos, sin texto).
export function lineaSeleccionConceptual(s: SeleccionConceptual, ruta: string): string {
  const cuenta = (xs: string[]) => { const m = new Map<string, number>(); for (const x of xs) m.set(x, (m.get(x) ?? 0) + 1); return [...m].map(([k, v]) => `${k}:${v}`).join(',') || '-' }
  return `[SELECCION_CONCEPTUAL] ruta=${ruta} unidades=${s.unidades.length} seleccionadas=${s.seleccionadas.length} criticas=${s.seleccionadas.filter((u) => u.critica).length} tokens=${s.tokens}/${s.presupuesto} evidencia=${s.evidencias.length} estados=${cuenta(s.seleccionadas.map((u) => u.estadoEvidencia))} dimensiones=${cuenta(s.seleccionadas.flatMap((u) => u.dimensiones))} papeles=${cuenta(s.seleccionadas.flatMap((u) => u.papeles))}`
}
