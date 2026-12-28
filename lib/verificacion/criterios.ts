// lib/verificacion/criterios.ts
//
// Criterios de CALIDAD VERIFICABLE de los materiales educativos (sin IA).
// Son la misma lista cerrada de defectos que detectan y reparan los motores
// deterministas (DEFECTOS_RESIDUALES: integridad, V3-A/V3-B, reparación,
// puntaje y escala), expresada como restricción de generación: lo que el
// sistema comprueba es exactamente lo que se le pide al modelo. Un criterio
// nuevo nace de un defecto del catálogo, nunca de un caso particular.

import { DEFECTOS_RESIDUALES, type DefectoResidual, type Residual } from './advertencia'

export type CriterioCalidad = { id: string; defectos: readonly DefectoResidual[]; texto: string }

export const CRITERIOS_CALIDAD: readonly CriterioCalidad[] = [
  {
    id: 'opciones_distintas',
    defectos: ['opciones_equivalentes', 'bloque_duplicado', 'letras_repetidas', 'opcion_vacia', 'opcion_autocorregida', 'cantidad_opciones', 'denominador_cero'],
    texto: 'Opciones realmente distintas: ninguna vale lo mismo que otra, tampoco escrita de otra forma (2/4 y 1/2; 0.5, 50 % y 1/2), sin letras repetidas ni opciones vacías, con la cantidad de opciones pedida y sin expresiones indefinidas (denominador cero).',
  },
  {
    id: 'una_correcta',
    defectos: ['multiples_correctas', 'sin_opcion_correcta', 'clave_sin_opcion', 'clave_incorrecta', 'distractor_condicionado'],
    texto: 'Exactamente una opción correcta cuando el reactivo pide elegir una; la clave señala esa opción con su letra y su texto exactos. Cada distractor es plausible e inequívocamente incorrecto; ninguno repite la respuesta correcta con una condición añadida ajena al problema («4/8, pero solo si…»).',
  },
  {
    // Preventivo y de observación (sin defecto residual ni advertencia visible).
    id: 'opciones_comparables',
    defectos: [],
    texto: 'Las respuestas correctas se reparten entre las letras sin un patrón predecible (sin forzar una distribución exacta). Las opciones de un reactivo tienen extensión, estructura y nivel de detalle comparables: la correcta no es la más larga, la única matizada ni la que repite palabras del enunciado.',
  },
  {
    id: 'coherencia',
    defectos: ['respuesta_incorrecta', 'respuesta_inconsistente_con_operacion'],
    texto: 'Enunciado, opciones, respuesta y explicación coherentes: la explicación demuestra la respuesta marcada y nunca descarta como incorrecta una opción que también es válida; si al explicar notas que otra opción también lo es, cambia esa opción, no la justificación.',
  },
  {
    id: 'operaciones',
    defectos: ['operacion_incorrecta', 'procedimiento_incorrecto'],
    texto: 'Cada operación y procedimiento escrito es correcto (compruébalo antes de escribirlo); los distractores son errores plausibles para el grado, no valores absurdos ni equivalentes a la respuesta.',
  },
  {
    id: 'puntaje',
    defectos: ['numeracion_duplicada', 'puntaje_incoherente', 'escala_fuera_de_rango', 'escala_con_huecos', 'escala_traslapada', 'escala_incompleta'],
    texto: 'Numeración consecutiva. Si hay puntaje, usa valores exactos y sencillos (sin indicación del docente, 1 punto por reactivo): el valor por reactivo multiplicado por la cantidad da EXACTAMENTE el total, sin redondeos, y toda equivalencia o escala coincide con él (de 0 al total, sin huecos ni traslapes). Si se pide una calificación sobre 10 y la división no es exacta, conserva el puntaje bruto y agrega aparte la conversión proporcional (aciertos × 10 ÷ reactivos). Nunca cambies una escala que pidió el docente.',
  },
  {
    // Recursos de TODO material educativo (no solo reactivos cerrados); su
    // defecto lo detecta la lectura estructural (recursosReferidosAusentes).
    id: 'recursos_presentes',
    defectos: ['recurso_ausente'],
    texto: 'Son materiales de texto: ningún ejercicio pide observar imágenes, figuras, fotografías, gráficas, mapas ni dibujos que el documento no incluye; si necesita un recurso visual, descríbelo en el texto, pide al alumno que lo dibuje en un espacio indicado o remítelo a un recurso concreto fuera del material (su libro de texto, su entorno).',
  },
  {
    // Contenido de TODO material educativo; su defecto lo señala la revisión conceptual (afirmacion_dudosa).
    id: 'contenido',
    defectos: ['afirmacion_dudosa'],
    texto: 'Cada afirmación es exacta y usa el término preciso; no confundas conceptos ni acontecimientos relacionados ni atribuyas un hecho a quien no lo hizo; las causas son las correctas y ninguna generalización va más allá de lo que se sabe. Distingue hechos de interpretaciones e hipótesis; presenta lo debatido o lo que cambia con el tiempo con la cautela justa, sin sembrar dudas sobre lo bien establecido. La evidencia del turno respalda datos, no su interpretación; que un dato coincida con una fuente o un libro de texto respalda su origen, no su exactitud científica. No cites textualmente (entre comillas) un PDA, un contenido u otro documento oficial salvo que esa redacción esté en la evidencia del turno; si no, refiérete a él sin atribuirle una redacción literal. Prioriza afirmaciones precisas y relevantes para el propósito del material: evita cifras, porcentajes o fechas discutibles o que varían entre fuentes cuando no son necesarias para el aprendizaje y, si lo son, preséntalas como aproximadas. Usa calificadores absolutos (siempre, todos, solo, únicos, nunca) solo cuando sean verdad. Una simplificación para el grado es válida si no enseña algo falso. Cumple las restricciones explícitas del docente: si pide textos o fragmentos originales, no adaptes obras conocidas. Redacción clara y ortografía correcta.',
  },
]

// Defectos del catálogo que NO son criterios de generación: los señala otra
// capa (alfabetos mezclados).
export const DEFECTOS_FUERA_DE_CRITERIOS: readonly DefectoResidual[] = ['texto_mezclado']

// Jerarquía común de instrucciones (generación, anexo, edición parcial y
// revisión): el contexto complementa la petición, nunca la contradice.
export const JERARQUIA_INSTRUCCIONES = 'JERARQUÍA DE INSTRUCCIONES — 1) la instrucción explícita actual del docente; 2) las restricciones de conservación y alcance; 3) el contexto del documento vigente; 4) las preferencias y criterios pedagógicos predeterminados. El contexto anterior complementa la petición, nunca la contradice: si el docente indica el contenido, el tema o la materia de un reactivo, eso manda aunque difiera del resto del documento. Si el docente escribió reactivos completos (enunciado, opciones y respuesta), cópialos tal cual en su lugar y genera solo lo que falte, como su explicación, que debe corresponder a ESE reactivo.'

// Bloque ESTABLE (va en la parte cacheable del sistema). El contenido aplica a
// todo material educativo; la parte comprobable, solo a lo que el sistema
// puede comprobar (las preguntas abiertas, rúbricas, planeaciones y demás
// recursos conservan sus propias reglas).
const CONTENIDO = CRITERIOS_CALIDAD.find((c) => c.id === 'contenido')!
const RECURSOS = CRITERIOS_CALIDAD.find((c) => c.id === 'recursos_presentes')!
export const BLOQUE_CALIDAD_VERIFICABLE = `CALIDAD VERIFICABLE
Contenido — en todo material educativo, de preescolar a secundaria y en cualquier campo formativo: ${CONTENIDO.texto}
Recursos — en todo material educativo: ${RECURSOS.texto}
Reactivos — aplica SOLO a reactivos de respuesta cerrada (opción múltiple, respuesta única, operaciones) y a materiales con puntaje o escala: exámenes, cuestionarios y actividades con respuesta cerrada, también al agregar o modificar reactivos. No la impongas a preguntas abiertas, rúbricas, planeaciones ni otros recursos. El sistema comprueba en lo que entregas:
${CRITERIOS_CALIDAD.filter((c) => c !== CONTENIDO && c !== RECURSOS).map((c) => `- ${c.texto}`).join('\n')}
Siempre con el nivel, grado, fase, propósito y contexto curricular del material.`

// Criterio que corresponde a un defecto (corrección por zona y reparación).
export function criterioDeDefecto(defecto: string): CriterioCalidad | null {
  return CRITERIOS_CALIDAD.find((c) => (c.defectos as readonly string[]).includes(defecto)) ?? null
}

// Todo defecto del catálogo tiene criterio o está excluido explícitamente.
export function catalogoCubierto(): boolean {
  return DEFECTOS_RESIDUALES.every((d) => !!criterioDeDefecto(d) || DEFECTOS_FUERA_DE_CRITERIOS.includes(d))
}

// Telemetría sin contenido: defectos por criterio («opciones_distintas:1»).
export function conteoPorCriterio(residuales: readonly Pick<Residual, 'defecto'>[]): string {
  const conteo = new Map<string, number>()
  for (const r of residuales) { const id = criterioDeDefecto(r.defecto)?.id ?? 'otro'; conteo.set(id, (conteo.get(id) ?? 0) + 1) }
  return [...conteo].map(([k, n]) => `${k}:${n}`).join(',') || '-'
}
