import type { SupabaseClient } from '@supabase/supabase-js'
import { obtenerRosterConPosicion } from './rosterGrupo'

// Chat IA — Registro escolar: Claude lee nombres de una imagen (no
// conoce los alumno_id reales de tu base). Esta funcion resuelve cada
// nombre leido contra los alumnos REALES del grupo activo (regla exacta
// por palabras, ver resolverAlumnosPorNombre) — nunca inventa un
// alumno_id, y nunca asume una coincidencia dudosa (mejor reportar
// "no resuelto" que guardar en el alumno equivocado). normalizarNombre y
// calcularSimilitud también los usa la lista oficial.

export function normalizarNombre(nombre: string): string {
  return nombre
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z\s]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
}

function distanciaLevenshtein(a: string, b: string): number {
  const filas = a.length + 1
  const columnas = b.length + 1
  const matriz: number[][] = Array.from({ length: filas }, () => new Array(columnas).fill(0))

  for (let i = 0; i < filas; i++) matriz[i][0] = i
  for (let j = 0; j < columnas; j++) matriz[0][j] = j

  for (let i = 1; i < filas; i++) {
    for (let j = 1; j < columnas; j++) {
      const costo = a[i - 1] === b[j - 1] ? 0 : 1
      matriz[i][j] = Math.min(
        matriz[i - 1][j] + 1,
        matriz[i][j - 1] + 1,
        matriz[i - 1][j - 1] + costo
      )
    }
  }
  return matriz[filas - 1][columnas - 1]
}

export function calcularSimilitud(a: string, b: string): number {
  if (!a || !b) return 0

  const distancia = distanciaLevenshtein(a, b)
  const maxLen = Math.max(a.length, b.length)
  const similitudDirecta = maxLen === 0 ? 1 : 1 - distancia / maxLen

  const palabrasA = new Set(a.split(' ').filter(Boolean))
  const palabrasB = new Set(b.split(' ').filter(Boolean))
  const interseccion = [...palabrasA].filter((p) => palabrasB.has(p)).length
  const union = new Set([...palabrasA, ...palabrasB]).size
  const similitudPalabras = union === 0 ? 0 : interseccion / union

  return Math.max(similitudDirecta, similitudPalabras)
}

export type AlumnoResuelto = {
  nombreOriginal: string
  alumnoId: string | null
  nombreEmparejado: string | null
  confianza: number
}

// Regla de asociación segura (fail closed): un nombre leído se asocia a un
// alumno solo si tiene las MISMAS palabras normalizadas (sin acentos,
// mayúsculas ni espacios extra), en cualquier orden — «Hernández García
// Ana» = «Ana Hernández García» — y exactamente UN alumno del grupo cumple.
// Sin tolerancia por letra ni por similitud global: «Mario»/«María»,
// «Luis»/«Luisa» o un apellido distinto con prefijo común son personas
// distintas. Nombres parciales, con errores de lectura, empates o nombres
// repetidos quedan sin resolver para revisión del docente: es preferible
// no registrar que registrar en el alumno equivocado.
const clavePalabras = (normalizado: string) => normalizado.split(' ').filter(Boolean).sort().join(' ')

export async function resolverAlumnosPorNombre(
  sb: SupabaseClient,
  grupoId: string,
  nombres: string[]
): Promise<AlumnoResuelto[]> {
  // Alumnos del grupo = inscripciones activas del grupo (relación canónica
  // alumno ↔ grupo/ciclo; mismo roster que Lista). alumnos.grupo_id es un
  // campo legado que no se mantiene y no se consulta.
  const { data: alumnos, error } = await obtenerRosterConPosicion(sb, grupoId)

  if (error) {
    console.error('[EMPAREJAR_ALUMNO] No se pudo leer la lista de alumnos del grupo:', error)
    return nombres.map((n) => ({ nombreOriginal: n, alumnoId: null, nombreEmparejado: null, confianza: 0 }))
  }

  const alumnosNormalizados = alumnos.map((a) => {
    const nombreNormalizado = normalizarNombre(a.nombre)
    return { id: a.id, nombreOriginal: a.nombre, nombreNormalizado, clave: clavePalabras(nombreNormalizado) }
  })

  return nombres.map((nombreLeido) => {
    const normalizado = normalizarNombre(nombreLeido)
    const clave = clavePalabras(normalizado)
    const coincidentes = clave ? alumnosNormalizados.filter((a) => a.clave === clave) : []
    if (coincidentes.length === 1) {
      const [alumno] = coincidentes
      return { nombreOriginal: nombreLeido, alumnoId: alumno.id, nombreEmparejado: alumno.nombreOriginal, confianza: 1 }
    }
    // Sin resolver (ninguno o varios): la confianza solo informa qué tan
    // cerca estuvo el mejor candidato; nunca decide.
    const mejor = alumnosNormalizados.reduce((m, a) => Math.max(m, calcularSimilitud(normalizado, a.nombreNormalizado)), 0)
    return { nombreOriginal: nombreLeido, alumnoId: null, nombreEmparejado: null, confianza: mejor }
  })
}
