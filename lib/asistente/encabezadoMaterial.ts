// lib/asistente/encabezadoMaterial.ts
//
// Encabezado de un material (examen, cuestionario o actividad): ÚNICA
// interpretación compartida por el chat, la tarjeta, las exportaciones y el
// motor de edición. El tipo canónico vive en el encabezado («📝 EXAMEN») y un
// título personalizado lo acompaña sin reemplazarlo:
//
//   📝 EXAMEN                                  → tipo EXAMEN, sin título propio
//   📝 EXAMEN · Evaluación del ciclo del agua  → tipo EXAMEN, título propio
//
// Así la identidad académica, la clasificación de materiales y los filtros
// existentes (que leen «📝 EXAMEN») no cambian, y los documentos anteriores
// conservan exactamente su comportamiento.

export type TipoDeMaterial = 'EXAMEN' | 'CUESTIONARIO' | 'ACTIVIDAD'
const ENCABEZADO = /^([ \t]*📝[ \t]*)(EXAMEN|CUESTIONARIO|ACTIVIDAD)\b(?:[ \t]*·[ \t]*([^\n]*?))?[ \t]*$/u

// Encabezado de la primera línea no vacía: prefijo («📝 »), tipo, título
// propio (null si no tiene) y la posición de la línea.
export type EncabezadoDeMaterial = { prefijo: string; tipo: TipoDeMaterial; titulo: string | null; inicio: number; fin: number }
export function encabezadoDeMaterial(texto: string): EncabezadoDeMaterial | null {
  const inicio = texto.search(/\S/)
  if (inicio < 0) return null
  const desde = texto.lastIndexOf('\n', inicio) + 1
  const finLinea = texto.indexOf('\n', desde)
  const fin = finLinea < 0 ? texto.length : finLinea
  const m = texto.slice(desde, fin).match(ENCABEZADO)
  if (!m) return null
  const titulo = m[3]?.trim() || null
  return { prefijo: m[1], tipo: m[2] as TipoDeMaterial, titulo, inicio: desde, fin }
}

// Renglón del encabezado con el título indicado (null: el encabezado de siempre).
export function renglonDeEncabezado(e: Pick<EncabezadoDeMaterial, 'prefijo' | 'tipo'>, titulo: string | null): string {
  return titulo ? `${e.prefijo}${e.tipo} · ${titulo}` : `${e.prefijo}${e.tipo}`
}

// El texto con ese título propio en su encabezado (sin encabezado de material: igual).
export function conTituloDeMaterial(texto: string, titulo: string | null): string {
  const e = encabezadoDeMaterial(texto)
  return e ? texto.slice(0, e.inicio) + renglonDeEncabezado(e, titulo) + texto.slice(e.fin) : texto
}

// Primera línea tal como se PRESENTA (tarjeta y exportaciones): con título
// propio, el título en lugar del tipo («📝 Evaluación del ciclo del agua»); sin
// él, la línea de siempre.
export function lineaVisibleDeEncabezado(linea: string): string {
  const m = linea.match(ENCABEZADO)
  return m && m[3]?.trim() ? `${m[1]}${m[3].trim()}` : linea
}
