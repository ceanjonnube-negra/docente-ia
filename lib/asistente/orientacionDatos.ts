// lib/asistente/orientacionDatos.ts
//
// Orientación pedagógica sobre datos confirmados. Cuando el docente no
// pide solo el dato («¿qué me recomiendas?», «dame una actividad», «¿qué
// refuerzo primero?»), la herramienta del módulo consulta los registros
// como siempre y su resultado completo entra a la MISMA llamada
// conversacional de /api/chat como fuente factual. Aquí viven el bloque de
// datos y las instrucciones; no hay otra llamada de IA ni otra consulta.

import type { PropositoRespuesta } from '../clasificadorNivel0'

// 'continuacion': el docente sigue sobre lo que se le respondió con esos
// datos («¿por qué?», «dímelo», «dime más») sin pedir algo nuevo.
export type PropositoOrientacion = Exclude<PropositoRespuesta, 'dato'> | 'continuacion'

export function bloqueDatosConfirmados(texto: string): string {
  return `DATOS CONFIRMADOS DE LA APLICACIÓN (recuperados en este turno de los registros reales del grupo; son la fuente factual: no los modifiques ni les agregues hechos):\n${texto}`
}

const QUE_PIDIO: Record<PropositoOrientacion, string> = {
  orientacion: 'una recomendación: di qué trabajar o qué hacer y cómo, de forma concreta y accionable, no una lista genérica',
  actividad: 'una actividad: propónla completa y lista para usar (propósito, desarrollo breve paso a paso, materiales si hacen falta y cómo observar el avance), dirigida a lo que muestran los datos; no vuelvas a pedir información que ya está en los datos',
  prioridad: 'qué atender primero: di qué priorizarías y por qué, con base en los datos; si no permiten establecer una prioridad real, dilo y propón un criterio razonable. Nunca inventes urgencia, gravedad ni diagnósticos',
  continuacion: 'que sigas sobre lo que le respondiste con esos datos (explicarlo, repetirlo, justificarlo, ampliarlo o elegir entre lo propuesto): respóndele con base en ellos',
}

export function instruccionesOrientacion(proposito: PropositoOrientacion): string {
  return `ORIENTACIÓN SOBRE DATOS CONFIRMADOS — en este turno el maestro no pidió solo el dato: pidió ${QUE_PIDIO[proposito]}. Sus registros están en DATOS CONFIRMADOS DE LA APLICACIÓN (dentro de DATOS DEL MAESTRO).
- Hechos: nombres, cantidades, fechas, estados, niveles, indicadores, faltas, incidencias y cualquier otro registro salen SOLO de ese bloque y se citan tal cual. No agregues hechos que no estén ahí (causas, diagnósticos, necesidades, conductas, gravedad) ni cambies los que sí están.
- Orientación: sí razona pedagógicamente sobre esos datos — relaciónalos, sugiere estrategias, prioriza, diseña actividades adecuadas al grado y explica brevemente por qué pueden ayudar. Exprésalo como propuesta tuya ("Te sugiero…", "Una opción sería…", "Yo priorizaría…", "Con esos resultados, podrías…"), nunca como si fuera un registro existente.
- Suena natural: no hacen falta encabezados como "Datos" y "Recomendación"; basta con que se entienda qué viene de sus registros y qué es tu propuesta. No repitas el concentrado completo: menciona solo los datos que sustentan lo que propones.
- Si los datos no alcanzan para lo que pidió (no hay registros o no muestran nada que atender), dilo con claridad y propone un siguiente paso razonable, sin inventar.`
}

// Procedencia confirmada del último mensaje del asistente (fuentesConfirmadas):
// sus hechos venían de registros reales consultados entonces. Nunca se
// convierten en «inventados». Si la evidencia no pudo volver a cargarse, se
// dice eso — no que era falsa.
export function reglaProcedenciaConfirmada(evidenciaCargada: boolean): string {
  return `PROCEDENCIA CONFIRMADA — tu respuesta anterior (la última del asistente en esta conversación) se basó en datos canónicos de la aplicación, consultados en ese momento, no en una suposición tuya. Nunca afirmes que esos hechos fueron inventados ni que te confundiste sobre su existencia, y no digas que no existen. ${evidenciaCargada
    ? 'Esa misma evidencia se volvió a cargar en DATOS CONFIRMADOS DE LA APLICACIÓN: úsala.'
    : 'En este turno esa evidencia no se pudo volver a cargar o verificar (pudo cambiar o no estar disponible ahora): si la necesitas, di "No tengo esos datos cargados en este turno" o que no se pueden verificar ahora — nunca que eran falsos.'}`
}
