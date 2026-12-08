// lib/asistente/orientacionDatos.ts
//
// Orientación pedagógica sobre datos confirmados. Cuando el docente no
// pide solo el dato («¿qué me recomiendas?», «dame una actividad», «¿qué
// refuerzo primero?»), la herramienta del módulo consulta los registros
// como siempre y su resultado completo entra a la MISMA llamada
// conversacional de /api/chat como fuente factual. Aquí viven el bloque de
// datos y las instrucciones; no hay otra llamada de IA ni otra consulta.

import type { PropositoRespuesta } from '../clasificadorNivel0'

export type PropositoOrientacion = Exclude<PropositoRespuesta, 'dato'>

export function bloqueDatosConfirmados(texto: string): string {
  return `DATOS CONFIRMADOS DE LA APLICACIÓN (recuperados en este turno de los registros reales del grupo; son la fuente factual: no los modifiques ni les agregues hechos):\n${texto}`
}

const QUE_PIDIO: Record<PropositoOrientacion, string> = {
  orientacion: 'una recomendación: di qué trabajar o qué hacer y cómo, de forma concreta y accionable, no una lista genérica',
  actividad: 'una actividad: propónla completa y lista para usar (propósito, desarrollo breve paso a paso, materiales si hacen falta y cómo observar el avance), dirigida a lo que muestran los datos; no vuelvas a pedir información que ya está en los datos',
  prioridad: 'qué atender primero: di qué priorizarías y por qué, con base en los datos; si no permiten establecer una prioridad real, dilo y propón un criterio razonable. Nunca inventes urgencia, gravedad ni diagnósticos',
}

export function instruccionesOrientacion(proposito: PropositoOrientacion): string {
  return `ORIENTACIÓN SOBRE DATOS CONFIRMADOS — en este turno el maestro no pidió solo el dato: pidió ${QUE_PIDIO[proposito]}. Sus registros están en DATOS CONFIRMADOS DE LA APLICACIÓN (dentro de DATOS DEL MAESTRO).
- Hechos: nombres, cantidades, fechas, estados, niveles, indicadores, faltas, incidencias y cualquier otro registro salen SOLO de ese bloque y se citan tal cual. No agregues hechos que no estén ahí (causas, diagnósticos, necesidades, conductas, gravedad) ni cambies los que sí están.
- Orientación: sí razona pedagógicamente sobre esos datos — relaciónalos, sugiere estrategias, prioriza, diseña actividades adecuadas al grado y explica brevemente por qué pueden ayudar. Exprésalo como propuesta tuya ("Te sugiero…", "Una opción sería…", "Yo priorizaría…", "Con esos resultados, podrías…"), nunca como si fuera un registro existente.
- Suena natural: no hacen falta encabezados como "Datos" y "Recomendación"; basta con que se entienda qué viene de sus registros y qué es tu propuesta. No repitas el concentrado completo: menciona solo los datos que sustentan lo que propones.
- Si los datos no alcanzan para lo que pidió (no hay registros o no muestran nada que atender), dilo con claridad y propone un siguiente paso razonable, sin inventar.`
}
