// lib/documentGen/datosAlumno.ts
//
// Espacio para los datos del alumno en los materiales que responde el
// estudiante (examen, cuestionario, actividad: tipoMaterialDelTexto), común a
// Word y PDF. Solo se agrega en el archivo, debajo del título; el texto del
// material no cambia. Sin duplicar ni inventar:
//   - «Nombre del alumno», salvo que el material ya tenga ese campo;
//   - «Fecha», solo si el encabezado del material no la trae;
//   - «Grupo» en blanco solo si el grado canónico se conoce y el grupo no
//     (material para otro grado sin grupo indicado); si el grupo se conoce,
//     ya está en el encabezado institucional.

import { tipoMaterialDelTexto } from '../asistente/documentos'
import type { EncabezadoDocumento } from './encabezadoDocumento'

const ENCABEZADO = 15
const campo = (texto: string, patron: RegExp) => texto.split('\n').slice(0, ENCABEZADO).some((l) => patron.test(l.replace(/\*\*/g, '')))
export const ESPACIO_NOMBRE = '_'.repeat(44)
export const ESPACIO_CORTO = '_'.repeat(14)

// Material que responde el alumno (examen, cuestionario, actividad).
export const esMaterialDelAlumno = (texto: string) => !!tipoMaterialDelTexto(texto)

// Renglones para completar a mano (vacío si el documento no es para el alumno).
export function camposDelAlumno(texto: string, enc: Pick<EncabezadoDocumento, 'grado' | 'grupo'>): string[] {
  if (!esMaterialDelAlumno(texto)) return []
  const nombre = campo(texto, /^\s*nombre(?:\s+(?:completo|del\s+alumno|de\s+la\s+alumna|del\s+estudiante))?\s*:/i) ? null : `Nombre del alumno: ${ESPACIO_NOMBRE}`
  const otros = [
    (enc.grado ?? '').trim() && !(enc.grupo ?? '').trim() && !campo(texto, /^\s*(?:grado\s+y\s+)?grupo\s*:/i) ? `Grupo: ${ESPACIO_CORTO}` : null,
    campo(texto, /^\s*fecha\s*:/i) ? null : `Fecha: ${ESPACIO_CORTO}`,
  ].filter(Boolean).join('      ')
  // En un solo renglón cuando caben (nombre más un dato corto).
  if (nombre && otros && !otros.includes('      ')) return [`${nombre.replace(ESPACIO_NOMBRE, ESPACIO_NOMBRE.slice(0, 32))}      ${otros}`]
  return [nombre, otros].filter((x): x is string => !!x)
}
