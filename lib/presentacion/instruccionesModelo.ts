// lib/presentacion/instruccionesModelo.ts
//
// Instrucción visual para el modelo, SOLO en turnos candidatos (seleccion.ts)
// y en la parte dinámica del prompt: el prompt en caché no cambia. Compacta
// (~200 tokens): formato del bloque, límites y reglas. El servidor retira el
// bloque del texto (bloqueModelo.ts), lo valida y lo convierte en una
// presentación «Elaborado por el asistente» o «Ejemplo didáctico».

import type { CandidatoVisual } from './seleccion'
import { FIN_BLOQUE_VISUAL, INICIO_BLOQUE_VISUAL } from './bloqueModelo'

const EJEMPLOS: Record<CandidatoVisual['tipo'], { nombre: string; tipo: string; datos: string; limites: string }> = {
  mapa_conceptual: {
    nombre: 'un mapa conceptual',
    tipo: 'mapa_conceptual',
    datos: '{"central":"c","nodos":[{"clave":"c","etiqueta":"Concepto central"},{"clave":"n1","etiqueta":"Idea","detalle":"Explicación breve"}],"relaciones":[{"desde":"c","hasta":"n1","conector":"incluye"}]}',
    limites: 'entre 4 y 15 nodos conectados al central; máximo 20 relaciones; conector de 1 a 3 palabras',
  },
  linea_tiempo: {
    nombre: 'una línea del tiempo',
    tipo: 'linea_tiempo',
    datos: '{"eventos":[{"clave":"e1","marca":"1810","titulo":"Título breve","detalle":"Qué ocurrió"}]}',
    limites: 'entre 3 y 10 eventos en orden; marca = fecha, periodo o etapa',
  },
  comparacion: {
    nombre: 'un cuadro comparativo',
    tipo: 'tabla',
    datos: '{"columnas":[{"clave":"aspecto","etiqueta":"Aspecto","tipo":"texto"},{"clave":"a","etiqueta":"Opción A","tipo":"texto"}],"filas":[{"clave":"f1","celdas":["Aspecto 1","…"]}]}',
    limites: 'entre 2 y 5 columnas (la primera, el aspecto comparado) y entre 2 y 8 filas; todas las celdas de texto',
  },
}

export function instruccionVisual(c: CandidatoVisual): string {
  const e = EJEMPLOS[c.tipo]
  return [
    `PRESENTACIÓN VISUAL DE ESTE TURNO: el maestro pidió ${e.nombre}. Primero una explicación pedagógica de 3 a 5 oraciones (la idea central, cómo se relacionan sus partes y una sugerencia breve para trabajarlo en clase), sin listas ni repetir todo el visual. Después termina con UN bloque exactamente así, sin nada después ni bloques de código:`,
    INICIO_BLOQUE_VISUAL,
    `{"tipo":"${e.tipo}","titulo":"…","descripcion":"una frase que resume el visual","ejemplo":false,"datos":${e.datos}}`,
    FIN_BLOQUE_VISUAL,
    `Reglas: JSON válido; claves en minúsculas sin espacios; etiquetas de hasta 40 caracteres y detalles de hasta 160; ${e.limites}. Relaciones con dirección real: "desde" es quien realiza la acción del conector y "hasta" quien la recibe (el Sol impulsa la evaporación: desde Sol, hasta evaporación). Precisión: revisa cada fecha, cifra y dato antes de escribirlo; si no tienes certeza de una fecha exacta, usa el periodo o la etapa en lugar de aproximarla; el texto y el bloque deben coincidir. Sin HTML, enlaces, código ni marcadores. Nunca incluyas nombres, cifras ni resultados de alumnos o del grupo: esos datos solo salen de las gráficas oficiales de la aplicación. "ejemplo": true si el contenido es ilustrativo o inventado para la clase. El bloque no se muestra como texto: no lo menciones.`,
  ].join('\n')
}
