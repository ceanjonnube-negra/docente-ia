// lib/verificacion/avisosCalidad.ts
//
// Estado de calidad de una entrega que NO es un defecto del material
// (compartido cliente/servidor, sin IA). Distinto de los residuales
// (advertencia.ts: defectos objetivos y afirmaciones que conviene verificar):
//   - revision: «no_realizada» solo cuando la revisión conceptual que el
//     material necesitaba (había unidades elegibles) no pudo completarse por
//     tiempo agotado, error u otra interrupción. La selección proporcional de
//     riesgos (revisar solo lo prioritario) es el comportamiento normal y no
//     se comunica.
//   - fuentes: solo cuando el docente pidió expresamente fuentes oficiales y
//     ninguna respalda un dato concreto del contenido: «sin_respaldo» (no hay
//     ninguna fuente) o «solo_referencias» (las que aparecen son de consulta).
// Lista cerrada, sin contadores, porcentajes ni estados técnicos. El servidor
// la calcula y la guarda con el mensaje (mensajes_chat.contenido.calidad, en la
// misma inserción del turno); el cliente solo la presenta. Una revisión no
// realizada NUNCA significa que el material tenga errores.

export type CalidadEntrega = { revision?: 'no_realizada'; fuentes?: 'sin_respaldo' | 'solo_referencias' }

// Lectura defensiva (misma forma que valida la base): solo los valores cerrados.
export function leerCalidad(valor: unknown): CalidadEntrega | null {
  if (!valor || typeof valor !== 'object' || Array.isArray(valor)) return null
  const v = valor as Record<string, unknown>
  if (Object.keys(v).some((k) => k !== 'revision' && k !== 'fuentes')) return null
  const c: CalidadEntrega = {
    ...(v.revision === 'no_realizada' ? { revision: 'no_realizada' as const } : {}),
    ...(v.fuentes === 'sin_respaldo' || v.fuentes === 'solo_referencias' ? { fuentes: v.fuentes } : {}),
  }
  return c.revision || c.fuentes ? c : null
}

// Estado de fuentes de una entrega (lógica pura, la usa el servidor).
// - Sin documento previo con aviso: respaldada si alguna fuente demuestra un
//   dato concreto (o es normativa / referencia oficial canónica); si no y el
//   docente pidió fuentes oficiales, «solo_referencias» o «sin_respaldo».
// - Edición de un documento que YA tenía aviso de fuentes (heredado): el aviso
//   se conserva (el docente ya pidió fuentes para ese documento) salvo que la
//   evidencia cubra REALMENTE el documento: cada reactivo con un dato
//   localizado. Un respaldo parcial no vuelve respaldado todo el documento.
export type FuenteParaCalidad = { tipo: string; respaldo?: 'datos'; anclas?: string[]; datosEn?: number[] }
export function estadoDeFuentes(p: { fuentes: readonly FuenteParaCalidad[]; solicitadas: boolean; heredado?: CalidadEntrega['fuentes'] | null; reactivos?: readonly number[] }): CalidadEntrega['fuentes'] | null {
  const conEvidencia = (f: FuenteParaCalidad) => f.tipo === 'acervo' || f.tipo === 'oficial_externa'
  const respaldada = p.fuentes.some((f) => (conEvidencia(f) ? f.respaldo === 'datos' && (f.anclas?.length ?? 0) > 0 : f.tipo === 'normativa' || f.tipo === 'referencia_oficial'))
  const referencias = p.fuentes.some(conEvidencia)
  const cubiertos = new Set(p.fuentes.flatMap((f) => (conEvidencia(f) && f.respaldo === 'datos' && (f.anclas?.length ?? 0) > 0 ? f.datosEn ?? [] : [])))
  const reactivos = p.reactivos ?? []
  const cubierto = p.heredado ? reactivos.length > 0 && reactivos.every((n) => cubiertos.has(n)) : respaldada
  if (!(p.solicitadas || p.heredado) || cubierto) return null
  return referencias ? 'solo_referencias' : 'sin_respaldo'
}

// Avisos discretos para el docente (sin texto técnico).
export function avisosDeCalidad(c: CalidadEntrega | null | undefined): string[] {
  const l = leerCalidad(c)
  if (!l) return []
  return [
    ...(l.revision ? ['No pude completar la revisión conceptual automática de este material. Esto no significa que tenga errores, pero conviene revisarlo antes de usarlo.'] : []),
    ...(l.fuentes === 'sin_respaldo' ? ['Pediste fuentes oficiales, pero no encontré ninguna que respalde este contenido, así que no incluí referencias.'] : []),
    ...(l.fuentes === 'solo_referencias' ? ['Las fuentes que aparecen no respaldan todo el contenido de este material: donde no se indica un dato localizado, son solo de consulta.'] : []),
  ]
}
