// Calificación de un caso del conjunto etiquetado de Nivel 0 (ver casos.json).
// La usan el evaluador local y la ruta temporal de evaluación en Preview.

export type CasoNivel0 = {
  id: string; categoria: string; mensaje: string
  historial?: { role: 'user' | 'assistant'; content: string }[]
  documento_activo?: { titulo: string; cierre: string }
  esperado: Record<string, unknown>
  cualquiera_de?: Record<string, unknown>[]
  esperado_lista?: Record<string, string>
  aceptables?: string[]
  aceptables_seguridad?: string[]
  prohibido?: Record<string, string[]>
  limitacion_contrato?: string
  critico: boolean
}

export type Calificacion = 'optimo' | 'aceptable' | 'limitacion_contrato' | 'error'

const valor = (o: Record<string, unknown>, ruta: string): unknown => ruta.split('.').reduce<unknown>((x, k) => (x && typeof x === 'object' ? (x as Record<string, unknown>)[k] : undefined), o)
const cumple = (r: Record<string, unknown>, campos: Record<string, unknown>) => Object.entries(campos).every(([c, v]) => valor(r, c) === v)

export function calificarCaso(c: CasoNivel0, r: Record<string, unknown>): { calificacion: Calificacion; prohibido: boolean; detalle: string[] } {
  const detalle: string[] = []
  const fallo = (r.fallo_tecnico as { motivo?: string } | undefined)?.motivo
  if (fallo) return { calificacion: 'error', prohibido: false, detalle: [`fallo técnico: ${fallo}`] }
  const intencion = String(r.intencion_principal)
  for (const [campo, lista] of Object.entries(c.prohibido ?? {})) {
    if (lista.includes(String(valor(r, campo)))) return { calificacion: 'error', prohibido: true, detalle: [`${campo} PROHIBIDO: ${valor(r, campo)}`] }
  }
  // Caso de seguridad sin resultado óptimo representable (contrato actual).
  if (c.aceptables_seguridad) {
    return c.aceptables_seguridad.includes(intencion)
      ? { calificacion: 'limitacion_contrato', prohibido: false, detalle: [`seguro: ${intencion}`] }
      : { calificacion: 'error', prohibido: false, detalle: [`intención no segura para este caso: ${intencion}`] }
  }
  for (const [campo, esperado] of Object.entries(c.esperado)) {
    if (valor(r, campo) !== esperado) detalle.push(`${campo}: esperado ${JSON.stringify(esperado)}, obtuvo ${JSON.stringify(valor(r, campo))}`)
  }
  if (c.cualquiera_de && !c.cualquiera_de.some((op) => cumple(r, op))) detalle.push(`ninguna opción válida: ${JSON.stringify(c.cualquiera_de)}; obtuvo intención ${intencion}`)
  for (const [campo, elemento] of Object.entries(c.esperado_lista ?? {})) {
    if (!(valor(r, campo) as unknown[] | undefined)?.includes(elemento)) detalle.push(`${campo}: falta ${elemento}`)
  }
  if (!detalle.length) return { calificacion: c.limitacion_contrato ? 'limitacion_contrato' : 'optimo', prohibido: false, detalle }
  if (c.aceptables?.includes(intencion)) return { calificacion: 'aceptable', prohibido: false, detalle }
  return { calificacion: 'error', prohibido: false, detalle }
}
