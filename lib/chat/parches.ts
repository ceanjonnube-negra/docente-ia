// lib/chat/parches.ts
//
// Primitivas comunes de ensamblado por parches sobre un documento canónico
// (ampliación por anexo y edición parcial). Un parche sustituye el rango
// [inicio, fin) del documento ORIGINAL por un texto; una inserción es un
// rango vacío. Las posiciones las calcula siempre el servidor a partir de la
// interpretación estructural: nunca un modelo.

export type Rango = { inicio: number; fin: number }
export type Parche = Rango & { texto: string }

// Huella del snapshot (FNV-1a de 32 bits, en dos pasadas, más la longitud):
// un plan solo se aplica al MISMO documento sobre el que se calculó.
export function huellaDe(texto: string): string {
  let a = 0x811c9dc5
  let b = 0x01000193
  for (let i = 0; i < texto.length; i++) {
    const c = texto.charCodeAt(i)
    a = Math.imul(a ^ c, 0x01000193) >>> 0
    b = Math.imul(b ^ ((c * 31 + i) & 0xffff), 0x811c9dc5) >>> 0
  }
  return `${texto.length.toString(36)}-${a.toString(36)}-${b.toString(36)}`
}

// Rangos válidos: enteros dentro del documento, sin traslapes y sin dos
// inserciones en la misma posición (orden ambiguo). null si son válidos.
export function validarParches(texto: string, parches: readonly Parche[]): string | null {
  const orden = [...parches].sort((x, y) => x.inicio - y.inicio || x.fin - y.fin)
  for (const p of orden) {
    if (!Number.isInteger(p.inicio) || !Number.isInteger(p.fin) || p.inicio < 0 || p.fin < p.inicio || p.fin > texto.length) return 'rango_invalido'
    if (typeof p.texto !== 'string') return 'rango_invalido'
  }
  for (let i = 1; i < orden.length; i++) {
    const a = orden[i - 1]
    const b = orden[i]
    if (b.inicio < a.fin) return 'traslape'
    if (a.inicio === a.fin && b.inicio === b.fin && a.inicio === b.inicio) return 'insercion_ambigua'
    if (b.inicio === b.fin && b.inicio > a.inicio && b.inicio < a.fin) return 'traslape'
  }
  return null
}

// Aplica los parches de la posición mayor a la menor (las posiciones de los
// anteriores no se desplazan). Supone rangos válidos.
export function aplicarParches(texto: string, parches: readonly Parche[]): string {
  return [...parches].sort((a, b) => b.inicio - a.inicio || b.fin - a.fin).reduce((t, p) => t.slice(0, p.inicio) + p.texto + t.slice(p.fin), texto)
}

// Invariante de conservación ESTRICTO: el resultado definitivo es
// exactamente el ensamblado de los parches autorizados (alcance y
// dependencias) sobre el snapshot original. No busca segmentos en el texto
// final, así que una alteración no puede pasar por coincidir con un
// fragmento repetido del documento.
export function conservaFuera(original: string, final: string, autorizados: readonly Parche[]): boolean {
  return validarParches(original, autorizados) === null && aplicarParches(original, autorizados) === final
}
