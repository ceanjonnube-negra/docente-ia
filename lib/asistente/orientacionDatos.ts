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
  actividad: 'una actividad. Si el docente nombró el tema, hazla de ese tema. Si no lo nombró y en EVIDENCIA POR ALUMNO hay UNA sola necesidad (o un solo foco claro), hazla directamente sobre ella. Si hay VARIAS necesidades distintas y no dijo cuál, no elijas tú ni preguntes desde cero: pregunta en una sola frase breve solo entre las necesidades que aparecen en los datos, más una opción que las abarque a todas con tareas diferenciadas por alumno; nunca ofrezcas temas que no estén en los datos. Si pide para todos o para "los dos", abarca todas las necesidades con tareas diferenciadas para cada alumno, sin mezclarlas. Cuando la hagas, propónla completa y lista para usar (propósito, desarrollo breve paso a paso, materiales si hacen falta y cómo observar el avance); no vuelvas a pedir información que ya está en los datos',
  prioridad: 'qué atender primero. Puedes recomendar un orden operativo, pero preséntalo como tu DECISIÓN PEDAGÓGICA, no como un hecho. Toma de los datos solo lo observable (en GRUPO: necesidades compartidas y la comparación). Si los datos no establecen cuál necesita atención primero, reconoce que ambas requieren atención y elige por un criterio práctico (la intervención más concreta, la más fácil de observar, cómo organizar la sesión o atender a varios en pequeño grupo). Ese orden no crea dependencia entre alumnos, no hace del progreso de uno un requisito del otro ni convierte una necesidad en causa de otra. Nunca inventes urgencia, gravedad, impacto, dificultad ni diagnósticos',
  continuacion: 'que sigas sobre lo que le respondiste con esos datos (explicarlo, repetirlo, justificarlo, ampliarlo o elegir entre lo propuesto): respóndele con base en ellos',
}

export function instruccionesOrientacion(proposito: PropositoOrientacion): string {
  return `ORIENTACIÓN SOBRE DATOS CONFIRMADOS — en este turno el maestro no pidió solo el dato: pidió ${QUE_PIDIO[proposito]}. Sus registros están en DATOS CONFIRMADOS DE LA APLICACIÓN (dentro de DATOS DEL MAESTRO).
- Hechos: nombres, cantidades, fechas, estados, niveles, indicadores, faltas, incidencias y cualquier otro registro salen SOLO de ese bloque y se citan tal cual. No agregues hechos que no estén ahí (causas, diagnósticos, necesidades, conductas, gravedad) ni cambies los que sí están.
- Alumnos distintos: los registros, indicadores, necesidades, incidencias y resultados de alumnos DIFERENTES son evidencias independientes, salvo que los datos indiquen expresamente una relación entre ellos. Nunca construyas entre alumnos distintos una causa, un prerrequisito, una dependencia, que lo de uno "es la base" de lo del otro o que "primero debe ocurrir" lo de uno para que avance el otro. Si los indicadores forman una secuencia didáctica (por ejemplo, escribir y luego presentar), esa secuencia ocurre dentro del trabajo de CADA alumno sobre su propio producto, nunca como una cadena repartida entre alumnos.
- Orientación: sí razona pedagógicamente sobre esos datos — relaciona solo lo que los datos sustentan (varios indicadores de un mismo alumno, el mismo indicador en varios alumnos para una intervención común, tendencias reales del grupo), sugiere estrategias, prioriza, diseña actividades adecuadas al grado y explica brevemente por qué pueden ayudar. Exprésalo como propuesta tuya ("Te sugiero…", "Una opción sería…", "Yo priorizaría…", "Con esos resultados, podrías…"), nunca como si fuera un registro existente.
- Suena natural: no hacen falta encabezados como "Datos" y "Recomendación"; basta con que se entienda qué viene de sus registros y qué es tu propuesta. No repitas el concentrado completo: menciona solo los datos que sustentan lo que propones.
- Si los datos no alcanzan para lo que pidió (no hay registros o no muestran nada que atender), dilo con claridad y propone un siguiente paso razonable, sin inventar.`
}

// Procedencia confirmada del último mensaje del asistente (fuentesConfirmadas):
// sus hechos venían de registros reales consultados entonces. Nunca se
// convierten en «inventados». Si la evidencia no pudo volver a cargarse, se
// dice eso — no que era falsa.
export function reglaProcedenciaConfirmada(estado: 'cargada' | 'no_cargada' | 'vigente'): string {
  const base = 'PROCEDENCIA CONFIRMADA — tu respuesta anterior (la última del asistente en esta conversación) se basó en datos canónicos de la aplicación, consultados en ese momento, no en una suposición tuya. Nunca afirmes que esos hechos fueron inventados ni que te confundiste sobre su existencia, y no digas que no existen.'
  if (estado === 'cargada') return `${base} Esa misma evidencia se volvió a cargar en DATOS CONFIRMADOS DE LA APLICACIÓN: úsala.`
  if (estado === 'no_cargada') return `${base} En este turno esa evidencia no se pudo volver a cargar o verificar (pudo cambiar o no estar disponible ahora): si la necesitas, di "No tengo esos datos cargados en este turno" o que no se pueden verificar ahora — nunca que eran falsos.`
  // 'vigente': este turno no la necesitó o ya trae datos actuales de la app.
  return base
}
