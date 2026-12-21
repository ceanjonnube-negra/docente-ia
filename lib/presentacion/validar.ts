// lib/presentacion/validar.ts
//
// Validación estricta del contrato MPI (contrato.ts), la MISMA en servidor y
// cliente: el servidor valida antes de emitir o guardar, y el cliente vuelve
// a validar al dibujar y al reconstruir desde el historial (la copia local y
// mensajes_chat no son de confianza). Nunca lanza: una presentación inválida
// se descarta con su motivo y la respuesta de texto queda intacta.
//
// Estricto: claves desconocidas, tipos incorrectos, tamaños, cantidades y
// profundidad fuera de límite descartan la presentación completa. Ningún
// texto puede traer HTML, URLs, caracteres de control o marcadores internos.

import { ORDEN_NIVELES_CANONICOS } from '@/lib/seguimiento/conversionCalificacion'
import {
  CLASES_PROCEDENCIA,
  HERRAMIENTAS_DATOS_INTERNOS,
  LIMITES_PRESENTACION as L,
  PATRON_ID_PRESENTACION,
  TIPOS_FUENTE_INTERNA,
  TIPOS_FUENTE_OFICIAL,
  TIPOS_PRESENTACION,
  VERSION_CONTRATO_PRESENTACION,
  type CategoriaBarras,
  type ColumnaTabla,
  type ConteoNiveles,
  type DatosBarras,
  type DatosDistribucion,
  type DatosLineaTiempo,
  type DatosMapaConceptual,
  type DatosTabla,
  type FilaDistribucion,
  type Indicador,
  type SerieBarras,
  type TonoSerie,
  type VistaBarras,
  type VistaDistribucion,
  type MapaTiposPresentacion,
  type Presentacion,
  type Procedencia,
  type TipoColumnaTabla,
  type TipoPresentacion,
  type VistaTabla,
} from './contrato'

export type ResultadoValidacion<T> = { ok: true; valor: T } | { ok: false; motivo: string }

class Invalida extends Error {}
function fallar(motivo: string): never {
  throw new Invalida(motivo)
}

// --- Piezas comunes ---
type Objeto = Record<string, unknown>
function objeto(v: unknown, donde: string, permitidas: readonly string[], obligatorias: readonly string[] = []): Objeto {
  if (typeof v !== 'object' || v === null || Array.isArray(v)) fallar(`${donde}: no es un objeto`)
  if (Object.getPrototypeOf(v) !== Object.prototype && Object.getPrototypeOf(v) !== null) fallar(`${donde}: objeto no plano`)
  for (const k of Object.keys(v)) if (!permitidas.includes(k)) fallar(`${donde}: clave no permitida «${k.slice(0, 40)}»`)
  for (const k of obligatorias) if (!(k in v)) fallar(`${donde}: falta «${k}»`)
  return v as Objeto
}

// HTML o etiquetas, esquemas de URL o dominios web, caracteres de control y
// de dirección bidi, y aperturas de marcadores internos del Chat ("[[X").
const HTML = /<\s*\/?\s*[a-z!?]/i
const URL = /\b(?:https?|ftp|file|javascript|vbscript|data|blob|mailto):|\bwww\.|\b[a-z0-9-]+\.(?:com|mx|org|net|gob|edu|io|app)\b(?:\/|\b)/i
const CONTROL = /[\u0000-\u0008\u000b-\u001f\u007f​-‏‪-‮⁦-⁩]/
const MARCADOR = /\[\[/
function texto(v: unknown, donde: string, max: number, { vacio = false, saltos = false } = {}): string {
  if (typeof v !== 'string') fallar(`${donde}: no es texto`)
  if (!vacio && !v.trim()) fallar(`${donde}: vacío`)
  if (v.length > max) fallar(`${donde}: excede ${max} caracteres`)
  if (!saltos && /[\n\t]/.test(v)) fallar(`${donde}: saltos de línea no permitidos`)
  if (CONTROL.test(v)) fallar(`${donde}: caracteres de control`)
  if (HTML.test(v)) fallar(`${donde}: contiene HTML`)
  if (URL.test(v)) fallar(`${donde}: contiene una URL`)
  if (MARCADOR.test(v)) fallar(`${donde}: contiene un marcador interno`)
  return v
}
function enumerado<T extends string>(v: unknown, donde: string, valores: readonly T[]): T {
  if (typeof v !== 'string' || !(valores as readonly string[]).includes(v)) fallar(`${donde}: valor no permitido`)
  return v as T
}
function lista(v: unknown, donde: string, min: number, max: number): unknown[] {
  if (!Array.isArray(v)) fallar(`${donde}: no es una lista`)
  if (v.length < min || v.length > max) fallar(`${donde}: ${v.length} elementos (permitido ${min}–${max})`)
  return v
}
const CLAVE = /^[a-z0-9][a-z0-9_-]{0,39}$/
function clave(v: unknown, donde: string): string {
  if (typeof v !== 'string' || !CLAVE.test(v)) fallar(`${donde}: clave inválida`)
  return v
}
function sinDuplicados(claves: string[], donde: string) {
  if (new Set(claves).size !== claves.length) fallar(`${donde}: claves repetidas`)
}

// Profundidad máxima del JSON (antes de validar por tipo): evita recorrer
// estructuras anidadas sin fin.
function profundidad(v: unknown, nivel = 0): number {
  if (nivel > L.profundidad + 1) return nivel
  if (typeof v !== 'object' || v === null) return nivel
  let max = nivel
  for (const h of Object.values(v)) max = Math.max(max, profundidad(h, nivel + 1))
  return max
}

function bytesJson(v: unknown): number {
  return new TextEncoder().encode(JSON.stringify(v)).length
}

// --- Tipo 'tabla' ---
const TIPOS_COLUMNA: readonly TipoColumnaTabla[] = ['texto', 'numero', 'porcentaje', 'fecha', 'nivel']
const FECHA = /^\d{4}-(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])$/
function celda(v: unknown, tipo: TipoColumnaTabla, donde: string) {
  if (v === null) return null
  switch (tipo) {
    case 'texto': return texto(v, donde, L.tabla.celdaTexto)
    case 'numero':
      if (typeof v !== 'number' || !Number.isFinite(v)) fallar(`${donde}: no es un número`)
      return v
    case 'porcentaje':
      if (typeof v !== 'number' || !Number.isFinite(v) || v < 0 || v > 100) fallar(`${donde}: porcentaje fuera de 0–100`)
      return v
    case 'fecha':
      if (typeof v !== 'string' || !FECHA.test(v)) fallar(`${donde}: fecha inválida (AAAA-MM-DD)`)
      return v
    case 'nivel': return enumerado(v, donde, ORDEN_NIVELES_CANONICOS)
  }
}
function datosTabla(v: unknown): DatosTabla {
  const d = objeto(v, 'datos', ['columnas', 'filas'], ['columnas', 'filas'])
  const columnas: ColumnaTabla[] = lista(d.columnas, 'datos.columnas', 1, L.tabla.columnas).map((c, i) => {
    const o = objeto(c, `columna ${i}`, ['clave', 'etiqueta', 'tipo'], ['clave', 'etiqueta', 'tipo'])
    return { clave: clave(o.clave, `columna ${i}.clave`), etiqueta: texto(o.etiqueta, `columna ${i}.etiqueta`, L.tabla.etiqueta), tipo: enumerado(o.tipo, `columna ${i}.tipo`, TIPOS_COLUMNA) }
  })
  sinDuplicados(columnas.map((c) => c.clave), 'datos.columnas')
  const filas = lista(d.filas, 'datos.filas', 0, L.tabla.filas).map((f, i) => {
    const o = objeto(f, `fila ${i}`, ['clave', 'celdas'], ['clave', 'celdas'])
    const celdas = lista(o.celdas, `fila ${i}.celdas`, columnas.length, columnas.length).map((x, j) => celda(x, columnas[j].tipo, `fila ${i}, celda ${j}`))
    return { clave: clave(o.clave, `fila ${i}.clave`), celdas }
  })
  sinDuplicados(filas.map((f) => f.clave), 'datos.filas')
  return { columnas, filas }
}
function vistaTabla(v: unknown, datos: DatosTabla): VistaTabla {
  const o = objeto(v, 'vista', ['orden', 'ordenable', 'densidad'])
  const vista: VistaTabla = {}
  if ('orden' in o) {
    const orden = objeto(o.orden, 'vista.orden', ['columna', 'direccion'], ['columna', 'direccion'])
    const columna = clave(orden.columna, 'vista.orden.columna')
    if (!datos.columnas.some((c) => c.clave === columna)) fallar('vista.orden: columna inexistente')
    vista.orden = { columna, direccion: enumerado(orden.direccion, 'vista.orden.direccion', ['asc', 'desc'] as const) }
  }
  if ('ordenable' in o) {
    if (typeof o.ordenable !== 'boolean') fallar('vista.ordenable: no es booleano')
    vista.ordenable = o.ordenable
  }
  if ('densidad' in o) vista.densidad = enumerado(o.densidad, 'vista.densidad', ['normal', 'compacta'] as const)
  return vista
}

// --- Piezas comunes: indicadores, notas, conteos ---
const entero = (v: unknown, donde: string) => {
  if (!Number.isInteger(v) || (v as number) < 0) fallar(`${donde}: no es un entero no negativo`)
  return v as number
}
const cantidad = (v: unknown, donde: string) => {
  if (typeof v !== 'number' || !Number.isFinite(v) || v < 0) fallar(`${donde}: no es una cantidad válida`)
  return v
}
function indicadores(v: unknown): Indicador[] {
  const lista_ = lista(v, 'datos.indicadores', 1, L.indicadores).map((x, i) => {
    const o = objeto(x, `indicador ${i}`, ['clave', 'etiqueta', 'valor', 'formato', 'detalle'], ['clave', 'etiqueta', 'valor', 'formato'])
    const formato = enumerado(o.formato, `indicador ${i}.formato`, ['entero', 'porcentaje'] as const)
    const valor = o.valor === null ? null : formato === 'entero' ? entero(o.valor, `indicador ${i}.valor`) : cantidad(o.valor, `indicador ${i}.valor`)
    if (formato === 'porcentaje' && valor !== null && valor > 100) fallar(`indicador ${i}.valor: porcentaje fuera de 0–100`)
    return { clave: clave(o.clave, `indicador ${i}.clave`), etiqueta: texto(o.etiqueta, `indicador ${i}.etiqueta`, L.etiqueta), valor, formato, ...('detalle' in o ? { detalle: texto(o.detalle, `indicador ${i}.detalle`, L.detalle) } : {}) }
  })
  sinDuplicados(lista_.map((x) => x.clave), 'datos.indicadores')
  return lista_
}
const notas = (v: unknown) => lista(v, 'datos.notas', 1, L.notas).map((n, i) => texto(n, `nota ${i}`, L.nota))
function conteoNiveles(v: unknown, donde: string): ConteoNiveles {
  const o = objeto(v, donde, ORDEN_NIVELES_CANONICOS, ORDEN_NIVELES_CANONICOS)
  return Object.fromEntries(ORDEN_NIVELES_CANONICOS.map((n) => [n, entero(o[n], `${donde}.${n}`)])) as ConteoNiveles
}
const comunes = (d: Objeto) => ({
  ...('indicadores' in d ? { indicadores: indicadores(d.indicadores) } : {}),
  ...('notas' in d ? { notas: notas(d.notas) } : {}),
})
const visibles = (o: Objeto, max: number) => {
  if (!('visibles' in o)) return {}
  const n = entero(o.visibles, 'vista.visibles')
  if (n < 1 || n > max) fallar('vista.visibles: fuera de rango')
  return { visibles: n }
}

// --- Tipo 'barras' ---
const TONOS: readonly TonoSerie[] = ['presente', 'retardo', 'falta', 'justificada', 'sin_registro', 'neutro']
function datosBarras(v: unknown): DatosBarras {
  const d = objeto(v, 'datos', ['unidad', 'series', 'categorias', 'indicadores', 'notas'], ['unidad', 'series', 'categorias'])
  const series: SerieBarras[] = lista(d.series, 'datos.series', 1, L.barras.series).map((x, i) => {
    const o = objeto(x, `serie ${i}`, ['clave', 'etiqueta', 'tono'], ['clave', 'etiqueta', 'tono'])
    return { clave: clave(o.clave, `serie ${i}.clave`), etiqueta: texto(o.etiqueta, `serie ${i}.etiqueta`, L.etiqueta), tono: enumerado(o.tono, `serie ${i}.tono`, TONOS) }
  })
  sinDuplicados(series.map((x) => x.clave), 'datos.series')
  const categorias: CategoriaBarras[] = lista(d.categorias, 'datos.categorias', 1, L.barras.categorias).map((x, i) => {
    const o = objeto(x, `categoría ${i}`, ['clave', 'etiqueta', 'valores', 'nota'], ['clave', 'etiqueta', 'valores'])
    const valores = lista(o.valores, `categoría ${i}.valores`, series.length, series.length).map((n, j) => (n === null ? null : cantidad(n, `categoría ${i}, valor ${j}`)))
    return { clave: clave(o.clave, `categoría ${i}.clave`), etiqueta: texto(o.etiqueta, `categoría ${i}.etiqueta`, L.etiqueta), valores, ...('nota' in o ? { nota: texto(o.nota, `categoría ${i}.nota`, L.detalle) } : {}) }
  })
  sinDuplicados(categorias.map((x) => x.clave), 'datos.categorias')
  return { unidad: texto(d.unidad, 'datos.unidad', 30), series, categorias, ...comunes(d) }
}
function vistaBarras(v: unknown, datos: DatosBarras): VistaBarras {
  const o = objeto(v, 'vista', ['apiladas', 'visibles'])
  if ('apiladas' in o && typeof o.apiladas !== 'boolean') fallar('vista.apiladas: no es booleano')
  return { ...('apiladas' in o ? { apiladas: o.apiladas as boolean } : {}), ...visibles(o, datos.categorias.length) }
}

// --- Tipo 'distribucion' ---
function datosDistribucion(v: unknown): DatosDistribucion {
  const d = objeto(v, 'datos', ['dimension', 'unidad', 'filas', 'total', 'indicadores', 'notas'], ['dimension', 'unidad', 'filas'])
  const filas: FilaDistribucion[] = lista(d.filas, 'datos.filas', 1, L.distribucion.filas).map((x, i) => {
    const o = objeto(x, `fila ${i}`, ['clave', 'etiqueta', 'detalle', 'conteos'], ['clave', 'etiqueta', 'conteos'])
    return { clave: clave(o.clave, `fila ${i}.clave`), etiqueta: texto(o.etiqueta, `fila ${i}.etiqueta`, L.etiqueta), ...('detalle' in o ? { detalle: texto(o.detalle, `fila ${i}.detalle`, L.detalle) } : {}), conteos: o.conteos === null ? null : conteoNiveles(o.conteos, `fila ${i}.conteos`) }
  })
  sinDuplicados(filas.map((x) => x.clave), 'datos.filas')
  return { dimension: texto(d.dimension, 'datos.dimension', 30), unidad: texto(d.unidad, 'datos.unidad', 30), filas, ...('total' in d ? { total: conteoNiveles(d.total, 'datos.total') } : {}), ...comunes(d) }
}
const vistaDistribucion = (v: unknown, datos: DatosDistribucion): VistaDistribucion => visibles(objeto(v, 'vista', ['visibles']), datos.filas.length)

// --- Tipo 'mapa_conceptual' ---
function datosMapa(v: unknown): DatosMapaConceptual {
  const d = objeto(v, 'datos', ['central', 'nodos', 'relaciones'], ['central', 'nodos', 'relaciones'])
  const nodos = lista(d.nodos, 'datos.nodos', 2, L.mapa.nodos).map((x, i) => {
    const o = objeto(x, `nodo ${i}`, ['clave', 'etiqueta', 'detalle'], ['clave', 'etiqueta'])
    return { clave: clave(o.clave, `nodo ${i}.clave`), etiqueta: texto(o.etiqueta, `nodo ${i}.etiqueta`, L.mapa.etiqueta), ...('detalle' in o ? { detalle: texto(o.detalle, `nodo ${i}.detalle`, L.mapa.detalle) } : {}) }
  })
  sinDuplicados(nodos.map((n) => n.clave), 'datos.nodos')
  const existe = new Set(nodos.map((n) => n.clave))
  const central = clave(d.central, 'datos.central')
  if (!existe.has(central)) fallar('datos.central: nodo inexistente')
  const pares = new Set<string>()
  const relaciones = lista(d.relaciones, 'datos.relaciones', 1, L.mapa.relaciones).map((x, i) => {
    const o = objeto(x, `relación ${i}`, ['desde', 'hasta', 'conector'], ['desde', 'hasta', 'conector'])
    const desde = clave(o.desde, `relación ${i}.desde`)
    const hasta = clave(o.hasta, `relación ${i}.hasta`)
    if (!existe.has(desde) || !existe.has(hasta)) fallar(`relación ${i}: nodo inexistente`)
    if (desde === hasta) fallar(`relación ${i}: un nodo no se relaciona consigo mismo`)
    const par = [desde, hasta].sort().join('|')
    if (pares.has(par)) fallar(`relación ${i}: repetida`)
    pares.add(par)
    return { desde, hasta, conector: texto(o.conector, `relación ${i}.conector`, L.mapa.conector) }
  })
  // Conexo desde el concepto central: ningún nodo suelto.
  const vecinos = new Map<string, string[]>()
  for (const r of relaciones) {
    vecinos.set(r.desde, [...(vecinos.get(r.desde) ?? []), r.hasta])
    vecinos.set(r.hasta, [...(vecinos.get(r.hasta) ?? []), r.desde])
  }
  const vistos = new Set([central])
  const cola = [central]
  while (cola.length) for (const w of vecinos.get(cola.shift()!) ?? []) if (!vistos.has(w)) { vistos.add(w); cola.push(w) }
  if (vistos.size !== nodos.length) fallar('datos: hay nodos sin conexión con el concepto central')
  return { central, nodos, relaciones }
}

// Tipos sin opciones de vista: la distribución la decide el renderizador.
const vistaVacia = (v: unknown): Record<string, never> => { objeto(v, 'vista', []); return {} }

// --- Tipo 'linea_tiempo' ---
function datosLinea(v: unknown): DatosLineaTiempo {
  const d = objeto(v, 'datos', ['eventos'], ['eventos'])
  const eventos = lista(d.eventos, 'datos.eventos', 2, L.linea.eventos).map((x, i) => {
    const o = objeto(x, `evento ${i}`, ['clave', 'marca', 'titulo', 'detalle'], ['clave', 'marca', 'titulo'])
    return { clave: clave(o.clave, `evento ${i}.clave`), marca: texto(o.marca, `evento ${i}.marca`, L.linea.marca), titulo: texto(o.titulo, `evento ${i}.titulo`, L.linea.titulo), ...('detalle' in o ? { detalle: texto(o.detalle, `evento ${i}.detalle`, L.linea.detalle) } : {}) }
  })
  sinDuplicados(eventos.map((e) => e.clave), 'datos.eventos')
  return { eventos }
}

// Registro de validadores por tipo (uno por entrada de MapaTiposPresentacion).
type ValidadorTipo<T extends TipoPresentacion> = {
  datos: (v: unknown) => MapaTiposPresentacion[T]['datos']
  vista: (v: unknown, datos: MapaTiposPresentacion[T]['datos']) => MapaTiposPresentacion[T]['vista']
}
const VALIDADORES: { [T in TipoPresentacion]: ValidadorTipo<T> } = {
  tabla: { datos: datosTabla, vista: vistaTabla },
  barras: { datos: datosBarras, vista: vistaBarras },
  distribucion: { datos: datosDistribucion, vista: vistaDistribucion },
  mapa_conceptual: { datos: datosMapa, vista: vistaVacia },
  linea_tiempo: { datos: datosLinea, vista: vistaVacia },
}

// --- Presentación completa ---
export type OpcionesValidacion = {
  // Fuentes confirmadas del MISMO mensaje (mensaje.fuentesConfirmadas): cada
  // índice debe existir y ser de la clase que exige la procedencia. Sin
  // fuentes, ninguna referencia es válida.
  fuentes?: readonly { tipo: string }[]
}

function indicesFuentes(v: unknown, opciones: OpcionesValidacion, clase: readonly string[], donde: string): number[] {
  const fuentes = lista(v, donde, 1, L.fuentes).map((f) => {
    if (!Number.isInteger(f) || (f as number) < 0) fallar(`${donde}: índice inválido`)
    const fuente = opciones.fuentes?.[f as number]
    if (!fuente) fallar(`${donde}: índice sin fuente confirmada en el mensaje`)
    if (!clase.includes(fuente.tipo)) fallar(`${donde}: la fuente no corresponde a la procedencia`)
    return f as number
  })
  if (new Set(fuentes).size !== fuentes.length) fallar(`${donde}: índices repetidos`)
  return fuentes
}

function procedencia(v: unknown, opciones: OpcionesValidacion): Procedencia {
  const base = objeto(v, 'procedencia', ['clase', 'herramienta', 'fuentes'], ['clase'])
  const clase = enumerado(base.clase, 'procedencia.clase', CLASES_PROCEDENCIA)
  switch (clase) {
    case 'datos_internos': {
      const o = objeto(v, 'procedencia', ['clase', 'herramienta', 'fuentes'], ['clase', 'herramienta'])
      const herramienta = enumerado(o.herramienta, 'procedencia.herramienta', HERRAMIENTAS_DATOS_INTERNOS)
      return 'fuentes' in o ? { clase, herramienta, fuentes: indicesFuentes(o.fuentes, opciones, TIPOS_FUENTE_INTERNA, 'procedencia.fuentes') } : { clase, herramienta }
    }
    case 'fuente_oficial': {
      const o = objeto(v, 'procedencia', ['clase', 'fuentes'], ['clase', 'fuentes'])
      return { clase, fuentes: indicesFuentes(o.fuentes, opciones, TIPOS_FUENTE_OFICIAL, 'procedencia.fuentes') }
    }
    default:
      objeto(v, 'procedencia', ['clase'], ['clase'])
      return { clase }
  }
}

function congelar<T>(v: T): T {
  if (typeof v === 'object' && v !== null) {
    for (const h of Object.values(v)) congelar(h)
    Object.freeze(v)
  }
  return v
}

export function validarPresentacion(v: unknown, opciones: OpcionesValidacion = {}): ResultadoValidacion<Presentacion> {
  try {
    if (profundidad(v) > L.profundidad) fallar('profundidad excesiva')
    if (bytesJson(v) > L.bytesPorPresentacion) fallar(`excede ${L.bytesPorPresentacion} bytes`)
    const o = objeto(v, 'presentación', ['v', 'id', 'tipo', 'procedencia', 'contenido', 'datos', 'vista'], ['v', 'id', 'tipo', 'procedencia', 'contenido', 'datos'])
    if (o.v !== VERSION_CONTRATO_PRESENTACION) fallar('versión de contrato desconocida')
    if (typeof o.id !== 'string' || !PATRON_ID_PRESENTACION.test(o.id)) fallar('id inválido')
    const tipo = enumerado(o.tipo, 'tipo', TIPOS_PRESENTACION)
    const proc = procedencia(o.procedencia, opciones)
    const c = objeto(o.contenido, 'contenido', ['titulo', 'descripcion', 'nota'], ['titulo', 'descripcion'])
    const contenido = {
      titulo: texto(c.titulo, 'contenido.titulo', L.titulo),
      descripcion: texto(c.descripcion, 'contenido.descripcion', L.descripcion),
      ...('nota' in c ? { nota: texto(c.nota, 'contenido.nota', L.nota) } : {}),
    }
    const validador = VALIDADORES[tipo] as ValidadorTipo<TipoPresentacion>
    const datos = validador.datos(o.datos)
    const vista = 'vista' in o ? validador.vista(o.vista, datos) : undefined
    const presentacion = { v: VERSION_CONTRATO_PRESENTACION, id: o.id, tipo, procedencia: proc, contenido, datos, ...(vista ? { vista } : {}) } as Presentacion
    return { ok: true, valor: congelar(presentacion) }
  } catch (e) {
    if (e instanceof Invalida) return { ok: false, motivo: e.message }
    return { ok: false, motivo: 'error de validación' }
  }
}

// Lista de un mensaje: se conservan solo las válidas (ids únicos, tope por
// mensaje); las demás se informan con su motivo, nunca rompen el mensaje.
export type LecturaPresentaciones = { validas: Presentacion[]; descartadas: { indice: number; motivo: string }[] }
export function leerPresentaciones(v: unknown, opciones: OpcionesValidacion = {}): LecturaPresentaciones {
  if (v === undefined || v === null) return { validas: [], descartadas: [] }
  if (!Array.isArray(v)) return { validas: [], descartadas: [{ indice: -1, motivo: 'no es una lista' }] }
  const validas: Presentacion[] = []
  const descartadas: LecturaPresentaciones['descartadas'] = []
  v.forEach((p, indice) => {
    if (indice >= L.porMensaje) return descartadas.push({ indice, motivo: `excede ${L.porMensaje} por mensaje` })
    const r = validarPresentacion(p, opciones)
    if (!r.ok) return descartadas.push({ indice, motivo: r.motivo })
    if (validas.some((x) => x.id === r.valor.id)) return descartadas.push({ indice, motivo: 'id repetido' })
    validas.push(r.valor)
  })
  return { validas, descartadas }
}
