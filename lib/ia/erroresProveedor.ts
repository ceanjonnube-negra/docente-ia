// lib/ia/erroresProveedor.ts
//
// Diagnóstico de fallas de una llamada a Anthropic (solo servidor). Una
// sola definición para /api/chat (clasificarErrorIA) y para el
// Clasificador de Nivel 0: categoría (decide si vale la pena reintentar) y
// detalle seguro para el registro — estado HTTP, tipo de error y request ID
// del proveedor. Nunca credenciales, prompts ni contenido.

export type CategoriaErrorIA = 'conexion' | 'timeout' | 'creditos' | 'configuracion' | 'proveedor' | 'desconocido'

// eslint-disable-next-line @typescript-eslint/no-explicit-any
export function clasificarErrorProveedor(err: any): CategoriaErrorIA {
  const nombre = String(err?.name || err?.constructor?.name || '')
  const mensaje = String(err?.error?.error?.message || err?.error?.message || err?.message || '')

  // TIMEOUT — se disparó el límite de tiempo de la llamada o el propio SDK
  // reporta timeout de conexión.
  if (nombre === 'AbortError' || /timeout|timed out/i.test(nombre) || /timeout|timed out/i.test(mensaje)) {
    return 'timeout'
  }

  const status: number | undefined = err?.status
  const tipo: string | undefined = err?.error?.error?.type || err?.error?.type || err?.type

  // CONEXIÓN — nunca hubo respuesta HTTP real de Anthropic (DNS, TLS,
  // conexión rechazada/reiniciada a medio camino).
  if (status === undefined && /fetch failed|ECONNRESET|ENOTFOUND|EAI_AGAIN|network|connection error/i.test(mensaje)) {
    return 'conexion'
  }

  // CONFIGURACIÓN — API key ausente/inválida/sin permiso. Reintentar NO
  // ayuda: la petición siguiente falla exactamente igual.
  if (status === 401 || status === 403 || tipo === 'authentication_error' || tipo === 'permission_error') {
    return 'configuracion'
  }

  // CRÉDITOS INSUFICIENTES — un estado de facturación, no un problema
  // técnico: reintentar jamás lo resuelve.
  if ((status === 400 || status === 402) && /credit balance|insufficient|billing/i.test(mensaje)) {
    return 'creditos'
  }

  // PROVEEDOR — límite de tasa (429) o falla del lado de Anthropic
  // (5xx/sobrecarga). Genuinamente transitorio.
  if (status === 429 || tipo === 'rate_limit_error' || tipo === 'overloaded_error' || (status !== undefined && status >= 500)) {
    return 'proveedor'
  }

  // Cualquier otro 4xx (parámetros inválidos, payload mal formado) es un
  // error de CONFIGURACIÓN de la petición: reintentar falla igual.
  if (status !== undefined && status >= 400) return 'configuracion'

  return 'desconocido'
}

// Solo estas categorías son genuinamente transitorias.
const CATEGORIAS_REINTENTABLES: ReadonlySet<CategoriaErrorIA> = new Set(['conexion', 'timeout', 'proveedor'])

// eslint-disable-next-line @typescript-eslint/no-explicit-any
function cabecera(err: any, nombre: string): string | null {
  return typeof err?.headers?.get === 'function' ? err.headers.get(nombre) : null
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
export function debeReintentarProveedor(err: any, categoria: CategoriaErrorIA): boolean {
  // Anthropic indica con esta cabecera si reintentar tiene caso: si dice
  // que no, se respeta sin importar la categoría.
  if (cabecera(err, 'x-should-retry') === 'false') return false
  return CATEGORIAS_REINTENTABLES.has(categoria)
}

export type DetalleErrorProveedor = { categoria: CategoriaErrorIA; status: number | null; tipo: string | null; requestId: string | null; esperaSugeridaMs: number | null }

// Detalle seguro para el registro y para decidir la espera de un reintento
// (Retry-After en segundos o retry-after-ms).
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export function detalleErrorProveedor(err: any): DetalleErrorProveedor {
  const ms = Number(cabecera(err, 'retry-after-ms'))
  const segundos = Number(cabecera(err, 'retry-after'))
  const esperaSugeridaMs = Number.isFinite(ms) && ms > 0 ? ms : Number.isFinite(segundos) && segundos > 0 ? segundos * 1000 : null
  const tipo = err?.error?.error?.type || err?.error?.type || null
  return {
    categoria: clasificarErrorProveedor(err),
    status: typeof err?.status === 'number' ? err.status : null,
    tipo: typeof tipo === 'string' ? tipo : null,
    requestId: (typeof err?.requestID === 'string' && err.requestID) || cabecera(err, 'request-id') || null,
    esperaSugeridaMs,
  }
}

export function lineaDetalleError(d: DetalleErrorProveedor): string {
  return `categoria=${d.categoria} status=${d.status ?? 'n/d'} tipo=${d.tipo ?? 'n/d'} request_id=${d.requestId ?? 'n/d'}`
}

// Espera antes de un reintento, interrumpible por la cancelación de la
// petición. false = se canceló (quien llama decide cómo detenerse).
export function esperarCancelable(ms: number, señal?: AbortSignal): Promise<boolean> {
  return new Promise((resolver) => {
    if (señal?.aborted) return resolver(false)
    const alAbortar = () => { clearTimeout(temporizador); resolver(false) }
    const temporizador = setTimeout(() => { señal?.removeEventListener('abort', alAbortar); resolver(true) }, ms)
    señal?.addEventListener('abort', alAbortar, { once: true })
  })
}
