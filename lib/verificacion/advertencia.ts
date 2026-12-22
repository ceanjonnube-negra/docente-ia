// lib/verificacion/advertencia.ts
//
// Advertencia de errores RESIDUALES de un material (compartido cliente/
// servidor, sin IA): se deriva del mismo texto definitivo que ven la tarjeta,
// el mensaje guardado y la recuperación, así que siempre coincide con él (y
// desaparece si el docente lo corrige). Solo errores objetivos confirmados
// por cálculo que afectan el uso del material; nunca observaciones de
// calidad, cobertura incompleta ni falta de verificación semántica.
// Se muestra fuera de la tarjeta (no se copia, imprime ni descarga).
// Activa con el mismo interruptor de V3-B (CORRECCION_REPARACION), que
// next.config.ts expone al cliente en el build.

import { auditarReactivos, type Incoherencia, type Problema } from './reactivos'

export const advertenciaActiva = () => process.env.CORRECCION_REPARACION === '1'

const PROBLEMAS: Partial<Record<Problema, string>> = {
  multiples_correctas: 'tiene más de una opción correcta',
  sin_opcion_correcta: 'no tiene ninguna opción correcta',
  clave_incorrecta: 'tiene la clave incorrecta',
  opciones_equivalentes: 'tiene opciones con el mismo valor',
  respuesta_incorrecta: 'tiene una respuesta incorrecta',
  procedimiento_incorrecto: 'tiene un procedimiento incorrecto',
  operacion_incorrecta: 'tiene una operación incorrecta',
  respuesta_inconsistente_con_operacion: 'tiene una respuesta que no coincide con su operación',
}
const MATERIAL: Partial<Record<Incoherencia, string>> = {
  puntaje_incoherente: 'el puntaje total no coincide con el valor por reactivo',
  escala_fuera_de_rango: 'la escala de la rúbrica sale del puntaje posible',
  escala_con_huecos: 'la escala de la rúbrica tiene huecos',
  escala_traslapada: 'la escala de la rúbrica tiene rangos traslapados',
  escala_incompleta: 'la escala de la rúbrica no cubre todo el puntaje posible',
}

// El panel la consulta en cada render: se recuerda por texto (tope acotado).
const memoria = new Map<string, string | null>()
export function advertenciaMaterial(texto: string): string | null {
  if (memoria.has(texto)) return memoria.get(texto)!
  if (memoria.size >= 50) memoria.clear()
  const advertencia = calcularAdvertencia(texto)
  memoria.set(texto, advertencia)
  return advertencia
}

function calcularAdvertencia(texto: string): string | null {
  const a = auditarReactivos(texto)
  const porReactivo = new Map<number, string[]>()
  for (const p of a.problemas) {
    const d = PROBLEMAS[p.problema]
    // La clave incorrecta de un reactivo sin opción correcta ya está dicha.
    if (!d || (p.problema === 'clave_incorrecta' && a.problemas.some((x) => x.numero === p.numero && x.problema === 'sin_opcion_correcta'))) continue
    porReactivo.set(p.numero, [...new Set([...(porReactivo.get(p.numero) ?? []), d])])
  }
  const partes = [
    ...[...porReactivo].map(([n, ds]) => `el reactivo ${n} ${ds.join(' y ')}`),
    ...a.material.flatMap((m) => (MATERIAL[m] ? [MATERIAL[m]!] : [])),
  ]
  if (!partes.length) return null
  return `Revisa antes de usar: ${partes.join('; ')}. Puedes pedirme que lo corrija.`
}
