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
import { cifraDe, coherenciaDelMaterial, esTituloDeSeccion, escribirCifra, estructuraDe, evaluarPuntaje, evaluarReactivo, lecturaPuntaje, referenciasEstructurales, seccionDePuntaje, textoNormal, TOTAL_PUNTAJE, zonasDeReactivos, type Reactivo } from '../verificacion/reactivos'
import { corregirClave, reescribirClave } from '../verificacion/correccion'
import { residualesDe } from '../verificacion/reparacion'
import type { Residual } from '../verificacion/advertencia'

// ---------- Mapa del documento ----------

export type TipoUnidad = 'seccion' | 'parrafo' | 'reactivo' | 'clave'
export type RolSeccion = 'encabezado' | 'reactivos' | 'claves' | 'puntaje' | 'otra'
export type Unidad = Rango & {
  id: string
  tipo: TipoUnidad
  padre: string | null
  rotulo: string
  rol?: RolSeccion
  numero?: number
  // Zonas del reactivo (en modo agrupado: el reactivo y su clave al final).
  zonas?: Rango[]
}
export type MapaDocumento = {
  huella: string
  unidades: Unidad[]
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
  for (const r of e.reactivos) {
    const zs = zonas.filter((z) => z.numero === r.numero).map((z) => ({ inicio: z.inicio, fin: finDeContenido(texto, z) }))
    unidades.push({ id: `R${r.numero}`, tipo: 'reactivo', inicio: zs[0].inicio, fin: zs[0].fin, padre: seccionDe(r.inicio), rotulo: rotuloDe(r.enunciado), numero: r.numero, zonas: zs })
    const claves = r.claves.map((c) => ({ inicio: c.inicio, fin: c.fin }))
    if (claves.length) unidades.push({ id: `R${r.numero}.clave`, tipo: 'clave', inicio: claves[0].inicio, fin: claves[0].fin, padre: `R${r.numero}`, rotulo: rotuloDe(texto.slice(claves[0].inicio, claves[0].fin)), numero: r.numero, zonas: claves })
  }
  const rs = e.reactivos
  const enClave = rs.length > 0 && rs.every((r) => r.claves.some((c) => c.seccion === 'clave') && !r.claves.some((c) => c.seccion === 'respuesta'))
  const enLinea = rs.length > 0 && rs.every((r) => r.claves.some((c) => c.seccion === 'respuesta') && !r.claves.some((c) => c.seccion === 'clave'))
  const sinClaves = rs.length > 0 && rs.every((r) => !r.claves.length)
  const consecutivos = rs.every((r, i) => r.numero === i + 1)
  return {
    huella: huellaDe(texto),
    unidades,
    reactivos: rs.length,
    modoClaves: !rs.length ? null : enClave ? 'agrupada' : enLinea ? 'intercalada' : sinClaves ? 'sin_claves' : 'mixta',
    confiable: e.confiable && consecutivos,
    motivo: !e.confiable ? e.motivo : consecutivos ? null : 'numeracion',
  }
}

// ---------- Alcance, plan y decisión ----------

export type Operacion = 'sustituir' | 'reformular' | 'ampliar' | 'resumir' | 'corregir' | 'eliminar' | 'mover' | 'agregar'
export type Aspecto = 'enunciado' | 'opciones' | 'clave' | 'explicacion'
export type CambioSolicitado = { operacion: Operacion; objetivo: string[]; aspecto?: Aspecto | null; destino?: { antesDe?: string; despuesDe?: string } | null; cantidad?: number | null }
export type AlcanceEdicion = { cambios: CambioSolicitado[] }

export type ParcheEdicion = Parche & { origen: 'solicitado' | 'dependencia'; unidad: string }
export type ZonaPorGenerar = Rango & { unidad: string; operacion: Operacion; aspecto: Aspecto | null; motivo: 'solicitada' | 'dependencia' }
export type PlanEdicion = {
  huella: string
  cambios: CambioSolicitado[]
  parches: ParcheEdicion[]
  generar: ZonaPorGenerar[]
  dependencias: string[]
  // Reactivos: cantidad final y número final de cada reactivo conservado.
  reactivos: { antes: number; despues: number; mapeo: [number, number][] } | null
  // Valor por reactivo (total final = valor × reactivos), si se conoce.
  valor: number | null
}
export type DecisionEdicion =
  | { via: 'completa' }
  | { via: 'anexo'; cantidad: number }
  | { via: 'aclaracion'; motivo: string; objetivos: string[] }
  | { via: 'documento_vigente'; motivo: string }
  | { via: 'parches'; plan: PlanEdicion }

const OPERACIONES: readonly Operacion[] = ['sustituir', 'reformular', 'ampliar', 'resumir', 'corregir', 'eliminar', 'mover', 'agregar']
const ASPECTOS: readonly Aspecto[] = ['enunciado', 'opciones', 'clave', 'explicacion']

// Número de cabecera de una zona de reactivo o de su clave agrupada
// («7.», «Pregunta 7 —», «___ 7)»): posición exacta, o null.
const CABEZA = /^(\s*(?:(?:_{2,}|\.{3,}|\(\s*\)|\[\s*\]|[☐□▢◻⬜])\s*)?(?:(?:pregunta|reactivo|ejercicio|problema)\s+)?)(\d{1,2})(?=\s*[—–\-.):]|\s)/i
function cabezaDe(texto: string, z: Rango, numero: number): Rango | null {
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

export function planificarEdicion(texto: string, alcance: AlcanceEdicion, huellaEsperada: string | null = null): DecisionEdicion {
  const mapa = mapaDelDocumento(texto)
  const aclarar = (motivo: string, objetivos: string[] = []): DecisionEdicion => ({ via: 'aclaracion', motivo, objetivos })
  const vigente = (motivo: string): DecisionEdicion => ({ via: 'documento_vigente', motivo })
  if (huellaEsperada !== null && huellaEsperada !== mapa.huella) return vigente('snapshot')
  const cambios = Array.isArray(alcance?.cambios) ? alcance.cambios : []
  if (!cambios.length || cambios.some((c) => !c || !OPERACIONES.includes(c.operacion) || !Array.isArray(c.objetivo) || !c.objetivo.length)) return aclarar('sin_objetivo')
  // Global: SOLO un cambio sobre el documento completo.
  if (cambios.some((c) => c.objetivo.includes('documento'))) {
    if (cambios.length !== 1 || cambios[0].objetivo.length !== 1) return aclarar('alcance_mixto', ['documento'])
    if (cambios[0].operacion === 'agregar') return cambios[0].cantidad && cambios[0].cantidad > 0 ? { via: 'anexo', cantidad: cambios[0].cantidad } : aclarar('cantidad_no_indicada', ['documento'])
    return { via: 'completa' }
  }
  const porId = new Map(mapa.unidades.map((u) => [u.id, u]))
  const inexistentes = [...new Set(cambios.flatMap((c) => [...c.objetivo, ...(c.destino?.antesDe ? [c.destino.antesDe] : []), ...(c.destino?.despuesDe ? [c.destino.despuesDe] : [])]))].filter((id) => !porId.has(id))
  if (inexistentes.length) return aclarar('objetivo_inexistente', inexistentes)
  const objetivos = cambios.flatMap((c) => c.objetivo.map((id) => porId.get(id)!))
  // Cada unidad en un solo cambio y sin superponerse con otra (R7 y R7.clave,
  // S4 y un reactivo de S4): el alcance sería ambiguo.
  for (let i = 0; i < objetivos.length; i++) for (let j = i + 1; j < objetivos.length; j++) {
    const a = objetivos[i], b = objetivos[j]
    const za = a.zonas ?? [a], zb = b.zonas ?? [b]
    if (a.id === b.id || za.some((x) => zb.some((y) => traslapan(x, y))) || (b.padre === a.id) || (a.padre === b.id) || traslapan(a, b)) return aclarar('objetivos_superpuestos', [a.id, b.id])
  }
  for (const c of cambios) {
    if (c.aspecto != null && (!ASPECTOS.includes(c.aspecto) || c.objetivo.some((id) => porId.get(id)!.tipo !== 'reactivo'))) return aclarar('aspecto_no_aplicable', c.objetivo)
    if (c.operacion === 'mover') {
      const destino = c.destino?.antesDe ?? c.destino?.despuesDe
      if (c.objetivo.length !== 1 || !destino || (c.destino?.antesDe && c.destino?.despuesDe)) return aclarar('destino_no_indicado', c.objetivo)
      const o = porId.get(c.objetivo[0])!, d = porId.get(destino)!
      if (o.tipo !== d.tipo || (o.tipo !== 'reactivo' && o.tipo !== 'parrafo') || o.id === d.id) return aclarar('destino_no_aplicable', [o.id, d.id])
    }
  }
  if (objetivos.some((u) => u.tipo === 'reactivo' || u.tipo === 'clave' || u.rol === 'reactivos') && !mapa.confiable) return vigente(`estructura_no_confiable:${mapa.motivo ?? '-'}`)

  // Rúbricas: criterios, niveles y escala dependen entre sí (fase 3); eliminar
  // o mover partes cambiaría su total sin poder comprobarlo.
  if (cambios.some((c) => c.operacion === 'eliminar' || c.operacion === 'mover') && coherenciaDelMaterial(texto, 0).rubrica) return vigente('rubrica_sin_dependencias')
  const e = estructuraDe(texto)
  const parches: ParcheEdicion[] = []
  const generar: ZonaPorGenerar[] = []
  const dependencias = new Set<string>()
  const eliminar = new Set<number>()
  const quitarRangos: { rango: Rango; unidad: string }[] = []
  let permutacion: { desde: number; hasta: number; orden: number[]; padre: string } | null = null
  let permutacionParrafos: { slots: Unidad[]; orden: Unidad[] } | null = null
  const porGenerar = (u: Unidad, c: CambioSolicitado, motivo: ZonaPorGenerar['motivo'] = 'solicitada') => generar.push({ inicio: u.inicio, fin: u.fin, unidad: u.id, operacion: c.operacion, aspecto: c.aspecto ?? null, motivo })

  for (const c of cambios) {
    for (const id of c.objetivo) {
      const u = porId.get(id)!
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
      else if (c.operacion === 'corregir' && (u.tipo === 'clave' || (u.tipo === 'reactivo' && (c.aspecto ?? 'clave') === 'clave'))) {
        // Determinista SOLO si el reactivo es calculable y la clave es
        // inequívocamente incorrecta (V3-A sobre ESE reactivo); si no,
        // requiere juicio: zona por generar (fase 2).
        const r = e.reactivos.find((x) => x.numero === u.numero)!
        const propios = clavesCorregidas(texto, r)
        if (propios) { propios.forEach((p) => parches.push({ ...p, origen: 'solicitado', unidad: id })) }
        else porGenerar(porId.get(`R${u.numero}.clave`) ?? porId.get(`R${u.numero}`)!, c)
      }
      else porGenerar(u, c)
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
      deps.parches.forEach((p) => { parches.push({ ...p, origen: 'dependencia', unidad: p.unidad }); dependencias.add(p.dependencia) })
      if (deps.generar) {
        const g = deps.generar
        const ids = mapa.unidades.filter((u) => u.tipo === 'seccion' && traslapan(u, g)).map((u) => u.id).join('+') || g.unidad
        generar.push({ ...g, unidad: ids, motivo: 'dependencia', operacion: 'reformular', aspecto: null })
        dependencias.add('escala')
      }
    }
  }
  // Un parche dentro de un rango ya eliminado (reactivo de una parte
  // eliminada completa) es redundante: el rango mayor lo cubre.
  const finales = parches.filter((p, i) => !parches.some((q, j) => j !== i && q.texto === '' && q.inicio <= p.inicio && p.fin <= q.fin && (q.fin - q.inicio) > (p.fin - p.inicio)))
  // Las zonas por generar no pueden traslaparse con parches deterministas.
  if (generar.some((g) => finales.some((p) => traslapan(g, p) || (p.inicio === p.fin && p.inicio > g.inicio && p.inicio < g.fin)))) return aclarar('operaciones_combinadas', cambios.flatMap((c) => c.objetivo))
  const motivo = validarParches(texto, finales)
  if (motivo) return vigente(`parches_${motivo}`)
  return { via: 'parches', plan: { huella: mapa.huella, cambios, parches: finales, generar, dependencias: [...dependencias], reactivos, valor } }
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

// Dependencias del puntaje al cambiar la cantidad de reactivos (n → m):
// cantidad declarada y totales fuera de la sección (lector único), total de
// la sección y escala. La escala solo se transforma si la transformación es
// inequívoca (cortes proporcionales enteros, mismos criterios); si no, queda
// como zona por generar (fase 2). Ponderaciones, penalizaciones, bonos o
// referencias no interpretables: documento vigente.
type ParcheDependencia = Parche & { unidad: string; dependencia: string }
function dependenciasDePuntaje(texto: string, n: number, m: number): { parches: ParcheDependencia[]; valor: number | null; generar: (Rango & { unidad: string }) | null } | { motivo: string } {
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
  const total = valor !== null ? valor * n : null
  if (totales.some((x) => Math.abs(x.valor - total!) > 1e-9)) return { motivo: 'total_contradictorio' }
  const parches: ParcheDependencia[] = []
  const unidadSeccion = 'puntaje'
  for (const c of refs.cantidades) parches.push({ inicio: c.inicio, fin: c.fin, texto: escribirCifra(texto.slice(c.inicio, c.fin), m), unidad: 'referencias', dependencia: 'cantidad' })
  for (const x of totales) parches.push({ inicio: x.inicio, fin: x.fin, texto: escribirCifra(texto.slice(x.inicio, x.fin), valor! * m), unidad: 'referencias', dependencia: 'total' })
  let generar: (Rango & { unidad: string }) | null = null
  if (seccion && lectura) {
    const ev = evaluarPuntaje(seccion.texto, n)
    if (ev.total !== null && valor !== null && Math.abs(ev.total - valor * n) > 1e-9) return { motivo: 'total_contradictorio' }
    // Totales escritos en la sección.
    const normal = textoNormal(seccion.texto)
    if (normal.length !== seccion.texto.length) return { motivo: 'referencias_no_interpretables' }
    let sinTotales = normal
    for (const mt of normal.matchAll(new RegExp(TOTAL_PUNTAJE, 'g'))) {
      const c = cifraDe(mt)
      if (valor === null || Math.abs(c.valor - valor * n) > 1e-9) return { motivo: 'total_contradictorio' }
      parches.push({ inicio: seccion.inicio + c.inicio, fin: seccion.inicio + c.inicio + c.texto.length, texto: escribirCifra(c.texto, valor * m), unidad: unidadSeccion, dependencia: 'total' })
      sinTotales = sinTotales.slice(0, c.inicio) + ' '.repeat(c.texto.length) + sinTotales.slice(c.inicio + c.texto.length)
    }
    // Escala: transformación determinista inequívoca o zona por generar.
    const escala = lectura.rangos.length ? escalaTransformada(seccion.texto, lectura, valor, n, m) : { parches: [] as Parche[] }
    const otrasCifras = lectura.denominadores.length > 0 || lectura.resto.some((x) => x === n || (total !== null && x === total))
    if ('generar' in escala || otrasCifras) generar = { inicio: seccion.inicio, fin: seccion.fin, unidad: unidadSeccion }
    else escala.parches.forEach((p) => parches.push({ inicio: seccion.inicio + p.inicio, fin: seccion.inicio + p.fin, texto: p.texto, unidad: unidadSeccion, dependencia: 'escala' }))
    if (generar) for (let i = parches.length - 1; i >= 0; i--) if (parches[i].unidad === unidadSeccion) parches.splice(i, 1)
  }
  return { parches, valor, generar }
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

// ---------- Aplicación y validación ----------

export type ResultadoEdicion = { texto: string; residuales: Residual[] } | { motivo: string }

export function aplicarEdicion(texto: string, plan: PlanEdicion): ResultadoEdicion {
  if (huellaDe(texto) !== plan.huella) return { motivo: 'snapshot' }
  if (plan.generar.length) return { motivo: 'requiere_generacion' }
  const motivo = validarParches(texto, plan.parches)
  if (motivo) return { motivo: `parches_${motivo}` }
  const final = aplicarParches(texto, plan.parches)
  // Invariante: fuera del alcance y de sus dependencias, idéntico.
  if (!conservaFuera(texto, final, plan.parches)) return { motivo: 'conservacion' }
  if (plan.reactivos) {
    const e = estructuraDe(final)
    if (!e.confiable || e.reactivos.length !== plan.reactivos.despues || e.reactivos.some((r, i) => r.numero !== i + 1)) return { motivo: 'estructura' }
    // Cada reactivo conservado: idéntico salvo su número de cabecera.
    const za = zonasDeReactivos(texto)
    const zf = zonasDeReactivos(final)
    const sinNumero = (t: string, zs: typeof za, k: number) => zs.filter((z) => z.numero === k).map((z) => { const c = cabezaDe(t, z, k); return c ? t.slice(z.inicio, c.inicio) + '#' + t.slice(c.fin, z.fin).trimEnd() : '!' }).join('\n')
    if (plan.reactivos.mapeo.some(([a, b]) => sinNumero(texto, za, a) !== sinNumero(final, zf, b))) return { motivo: 'conservacion_reactivos' }
    const refs = referenciasEstructurales(final)
    const m = plan.reactivos.despues
    if (!refs || refs.cantidades.some((c) => c.valor !== m) || (plan.valor !== null && refs.totales.some((x) => Math.abs(x.valor - plan.valor! * m) > 1e-9))) return { motivo: 'referencias' }
    const antes = seccionDePuntaje(texto)
    const despues = seccionDePuntaje(final)
    if (!!antes !== !!despues) return { motivo: 'puntaje' }
    if (antes && despues) {
      const previos = new Set(evaluarPuntaje(antes.texto, plan.reactivos.antes).problemas)
      if (evaluarPuntaje(despues.texto, m).problemas.some((p) => !previos.has(p))) return { motivo: 'puntaje' }
    }
  }
  // Residuales del documento COMPLETO: los defectos preexistentes de
  // reactivos ajenos al alcance se registran, nunca se corrigen.
  let residuales: Residual[] = []
  try { residuales = residualesDe(final) } catch { residuales = [] }
  return { texto: final, residuales }
}

// Telemetría sin contenido.
export function lineaEdicion(d: DecisionEdicion): string {
  if (d.via !== 'parches') return `[EDICION] via=${d.via}${'motivo' in d ? ` motivo=${d.motivo}` : ''}${d.via === 'aclaracion' && d.objetivos.length ? ` objetivos=${d.objetivos.join(',')}` : ''}`
  const p = d.plan
  return `[EDICION] via=parches cambios=${p.cambios.map((c) => `${c.operacion}:${c.objetivo.join('+')}`).join(',')} parches=${p.parches.length} generar=${p.generar.map((g) => g.unidad).join(',') || '-'} dependencias=${p.dependencias.join('+') || '-'} reactivos=${p.reactivos ? `${p.reactivos.antes}->${p.reactivos.despues}` : '-'}`
}
