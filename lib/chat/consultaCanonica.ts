// lib/chat/consultaCanonica.ts
//
// Consultas canónicas inequívocas que se resuelven sin Nivel 0 ni llamada
// conversacional: la ruta de /api/chat las convierte en una clasificación
// sintética (clasificacionConsultaCanonica) dentro de la MISMA cadena de
// detectores deterministas y las responde la herramienta de módulo de
// siempre (datos reales, sesión del docente con RLS, grupo activo).
//
// Criterio: la frase COMPLETA debe coincidir con una gramática anclada; no
// basta con contener palabras. Cualquier otra cosa sigue a Nivel 0:
// adjuntos, documento activo, edición, una pregunta pendiente del
// asistente, varias oraciones o cláusulas, referencias al turno anterior,
// periodos, otro grupo o un alumno no identificado de forma única.

import type { AlumnoLigero } from '@/lib/sesionContexto'

export type ConsultaCanonica =
  | { tipo: 'total_alumnos' }
  | { tipo: 'incidencias_alumno'; alumnoId: string; nombre: string }

export type CondicionesConsultaCanonica = {
  alumnos: AlumnoLigero[]
  grupoActivo: boolean
  hayAdjuntos: boolean
  hayDocumentoActivo: boolean
  esEdicion: boolean
  ultimoMensajeAsistente: string | null
}

const LONGITUD_MAXIMA = 90

export const normalizarConsulta = (texto: string): string =>
  texto.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/\s+/g, ' ').trim()

// Cantidad de alumnos del grupo activo. «alumnas», «niñas» o «niños» son
// subconjuntos o ambiguos: no entran.
const TOTAL_ALUMNOS = new RegExp(
  '^(?:cuantos (?:alumnos|estudiantes) (?:tengo|hay|son|tiene mi grupo|tiene el grupo)' +
  '(?: (?:en|de) (?:mi|el|la) (?:grupo|salon|clase|lista))?(?: en total)?' +
  '|de cuantos (?:alumnos|estudiantes) es mi grupo' +
  '|cuantos (?:alumnos|estudiantes) son en total)$'
)

// Incidencias (o reportes) de un alumno nombrado: solo la cifra y la más
// reciente, igual que la herramienta consultar_incidencias_alumno.
const INCIDENCIAS = [
  /^cuant(?:as incidencias|os reportes) (?:tiene|lleva)(?: registrad[oa]s)? (.+)$/,
  /^(.+) tiene (?:incidencias|reportes)(?: registrad[oa]s)?$/,
]

// Alumno identificado de forma única: nombre completo exacto o un prefijo
// de palabras completas que solo corresponde a un alumno del grupo activo.
export function alumnoInequivoco(nombre: string, alumnos: AlumnoLigero[]): AlumnoLigero | null {
  const q = normalizarConsulta(nombre)
  if (!q || q.split(' ').length > 6) return null
  const exactos = alumnos.filter((a) => normalizarConsulta(a.nombre_completo) === q)
  if (exactos.length) return exactos.length === 1 ? exactos[0] : null
  const prefijo = alumnos.filter((a) => normalizarConsulta(a.nombre_completo).startsWith(`${q} `))
  return prefijo.length === 1 ? prefijo[0] : null
}

export function detectarConsultaCanonica(mensaje: string, c: CondicionesConsultaCanonica): ConsultaCanonica | null {
  if (!c.grupoActivo || c.hayAdjuntos || c.hayDocumentoActivo || c.esEdicion) return null
  // Una pregunta pendiente del asistente: la respuesta puede depender de ella.
  if (c.ultimoMensajeAsistente && /\?\s*$/.test(c.ultimoMensajeAsistente.trim())) return null
  const crudo = mensaje.trim()
  if (!crudo || crudo.length > LONGITUD_MAXIMA || /\n/.test(crudo)) return null
  // Solo signos de apertura y cierre; cualquier puntuación interna indica
  // varias cláusulas u oraciones.
  const sinSignos = crudo.replace(/^[¿¡]+/, '').replace(/[?!.]+$/, '').trim()
  if (/[¿?¡!.,;:()"«»]/.test(sinSignos)) return null
  const q = normalizarConsulta(sinSignos)
  if (TOTAL_ALUMNOS.test(q)) return { tipo: 'total_alumnos' }
  for (const patron of INCIDENCIAS) {
    const m = q.match(patron)
    if (!m) continue
    const alumno = alumnoInequivoco(m[1], c.alumnos)
    return alumno ? { tipo: 'incidencias_alumno', alumnoId: alumno.alumno_id, nombre: alumno.nombre_completo } : null
  }
  return null
}
