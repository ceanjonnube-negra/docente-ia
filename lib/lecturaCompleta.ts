// Lectura completa de una consulta de Supabase, sin depender del tope de
// filas por respuesta del servidor (max_rows, 1 000 por defecto): una
// consulta sin paginar se corta en silencio al superarlo. Paginación por
// cursor sobre la clave primaria `id` (orden estable e indexado; una alta
// concurrente no desplaza las páginas como lo haría un offset). La primera
// página trae el conteo exacto y se sigue leyendo hasta alcanzarlo, aunque
// el servidor devuelva páginas más cortas que las pedidas. Nunca entrega un
// resultado parcial: un error, un cursor que no avanza o demasiadas páginas
// lanzan una excepción.

export const FILAS_POR_PAGINA = 1000
export const MAXIMO_PAGINAS = 1000

type RespuestaPagina<T> = { data: T[] | null; error: unknown; count?: number | null }
// Constructor de consultas de supabase-js ya filtrado (from().select().eq()...).
export type ConsultaPaginable<T> = PromiseLike<RespuestaPagina<T>> & {
  gt(columna: 'id', valor: string): ConsultaPaginable<T>
  order(columna: 'id', opciones: { ascending: boolean }): ConsultaPaginable<T>
  limit(filas: number): ConsultaPaginable<T>
}

// consulta(conConteo): la misma consulta filtrada; con conConteo = true debe
// pedir { count: 'exact' } en select() (solo se usa en la primera página).
// La selección debe incluir `id`.
export async function leerTodasLasFilas<T extends { id: string }>(
  consulta: (conConteo: boolean) => ConsultaPaginable<T>,
  filasPorPagina = FILAS_POR_PAGINA
): Promise<T[]> {
  const filas: T[] = []
  let total: number | null = null
  let cursor: string | null = null
  for (let pagina = 0; pagina < MAXIMO_PAGINAS; pagina++) {
    let q = consulta(pagina === 0)
    if (cursor !== null) q = q.gt('id', cursor)
    const { data, error, count } = await q.order('id', { ascending: true }).limit(filasPorPagina)
    if (error) throw error
    if (pagina === 0) {
      if (typeof count !== 'number') throw new Error('LECTURA_INCOMPLETA: la consulta no devolvió el conteo exacto.')
      total = count
    }
    const lote = data ?? []
    if (lote.length === 0) return filas
    const ultimo = lote[lote.length - 1].id
    if (cursor !== null && ultimo <= cursor) throw new Error('LECTURA_INCOMPLETA: el cursor de paginación no avanzó.')
    filas.push(...lote)
    cursor = ultimo
    if (filas.length >= (total ?? 0)) return filas
  }
  throw new Error(`LECTURA_INCOMPLETA: se superó el máximo de ${MAXIMO_PAGINAS} páginas.`)
}
