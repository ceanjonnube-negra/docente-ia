// Lectura en voz por TIPO de respuesta — sin red y sin IA. La conversación
// (consulta, orientación, recomendación, prioridad, seguimiento) se dice tal
// cual, con un tope de seguridad que lee hasta la última oración completa y
// avisa del resto; los artefactos (documento formal, borrador de planeación,
// archivos o tarjetas con texto largo, material estructurado) quedan en
// pantalla con una frase breve. Fixtures con los tamaños reales observados.
//   npx tsx scripts/verificar-lectura-por-tipo.ts

import { readFileSync } from 'node:fs'
import { limpiarTextoParaVoz, modoLecturaVoz, textoParaLeerEnVoz, TOPE_LECTURA_CONVERSACION } from '../lib/asistente/lecturaVoz'

let fallos = 0
let total = 0
function verificar(ok: boolean, nombre: string) {
  total++
  if (!ok) fallos++
  console.log(`${ok ? '✓' : '✗'} ${nombre}`)
}
const largo = (t: string) => limpiarTextoParaVoz(t).length
const CIERRE = 'El resto te lo dejé en pantalla.'
const BREVES = /^Listo, te dejé (la|el) .+ en pantalla\.$/

// A. Respuesta factual real (~408).
const A = 'Resultados confirmados de 3° A — 1 proyecto, 2 alumnos:\n• Niveles: 2 Dominio destacado · 3 Logro esperado · 3 En proceso · 2 Requiere apoyo.\n• 2 indicadores confirmados en Requiere apoyo (2 alumnos):\n  – E2E colibrí-turquesa Alumna Dos: 1 indicador\n  – E2E colibrí-turquesa Alumno Uno: 1 indicador\n• 1 proyecto está sin periodo asignado.\nEl detalle por alumno y por proyecto está en Evaluación › Concentrado.'
// B. Prioridad real (453).
const B = 'Yo priorizaría el indicador de Alumno Uno: la escritura y corrección del cuento.\n\nLa razón es práctica: tener el texto escrito y revisado ayuda a organizar la sesión. Si el cuento no está bien estructurado, conviene trabajarlo con calma y con una lista de conectores a la vista.\n\nEntonces, primero escritura y corrección con Alumno Uno, y en otra sesión trabajas la presentación oral con Alumna Dos, cada quien con su propio cuento y a su propio ritmo de trabajo.'
// C. Recomendación real (~1095).
const C = 'Con base en los resultados, los dos alumnos tienen indicadores en Requiere apoyo dentro del proyecto de cuentos.\n\nAlumno Uno necesita reforzar la escritura y corrección de su cuento: conectores, puntuación básica e incorporar sugerencias. Te sugiero una revisión guiada por ti, con una lista de conectores y signos de puntuación como apoyo visual, y que relea su cuento en voz alta para detectar dónde se traba.\n\nAlumna Dos necesita trabajar la presentación oral de su propio cuento: comunicar el personaje, el conflicto y la solución de forma comprensible. Lo más efectivo es practicar en pequeño formato primero, contándolo solo a ti o a un compañero, con tres preguntas guía sencillas: ¿quién es el personaje?, ¿cuál fue el problema?, ¿cómo se resolvió?\n\nCada uno avanza con su propio cuento, así que puedes atenderlos en momentos distintos de la semana. Si quieres, puedo prepararte una planeación de cinco días centrada en eso, con actividades breves para cada uno y una forma sencilla de registrar su avance.'
const oracion = 'Te sugiero practicar con una guía breve de preguntas para que el alumno organice sus ideas antes de hablar frente al grupo. '
const D = oracion.repeat(11).trim()
const E = oracion.repeat(21).trim()

verificar(modoLecturaVoz(A) === 'completa' && textoParaLeerEnVoz(A) === A, `A. Factual (${largo(A)}): completa, idéntica al texto`)
verificar(largo(B) > 450 && modoLecturaVoz(B) === 'completa' && textoParaLeerEnVoz(B) === B, `B. Prioridad real (${largo(B)} > 450): completa`)
verificar(largo(C) > 1000 && modoLecturaVoz(C) === 'completa' && textoParaLeerEnVoz(C) === C, `C. Recomendación real (${largo(C)}): completa`)
verificar(largo(D) <= TOPE_LECTURA_CONVERSACION && largo(D) > 1250 && textoParaLeerEnVoz(D) === D, `D. Conversación de ${largo(D)} (≤ tope ${TOPE_LECTURA_CONVERSACION}): completa`)
const e = textoParaLeerEnVoz(E)
verificar(largo(E) > 2000 && modoLecturaVoz(E) === 'completa' && e.startsWith('Te sugiero practicar') && e.endsWith(CIERRE) && e.length <= TOPE_LECTURA_CONVERSACION + CIERRE.length + 1 && /\.\s+El resto te lo dejé en pantalla\.$/.test(e) && !BREVES.test(e),
  `E. Conversación extraordinaria (${largo(E)}): lee desde el inicio hasta la última oración completa (${e.length}) y avisa del resto; nunca la frase genérica`)

// Artefactos.
const relleno = (n: number) => 'Los alumnos resolverán problemas de suma y resta con números de tres cifras. '.repeat(Math.ceil(n / 77)).slice(0, n)
const F = `📋 PLANEACIÓN DIDÁCTICA\n${relleno(3000)}`
const G = `📝 EXAMEN\n${relleno(1200)}`
const H = 'Aquí tienes los problemas:\n' + Array.from({ length: 10 }, (_, k) => `${k + 1}. Si tienes ${k + 3} manzanas y regalas 2, ¿cuántas te quedan?`).join('\n')
const I = `Listo. Te dejé el documento.\n${relleno(900)}`
const BORRADOR = `Te propongo este borrador.\n${relleno(400)}\n📎 RESUMEN PARA GUARDAR\nNombre: Leyendas`
verificar(modoLecturaVoz(F) === 'breve' && textoParaLeerEnVoz(F) === 'Listo, te dejé la planeación completa en pantalla.', 'F. Planeación larga: breve (frase de planeación)')
verificar(modoLecturaVoz(G) === 'breve' && textoParaLeerEnVoz(G) === 'Listo, te dejé el examen completo en pantalla.', 'G. Examen largo: breve (frase de examen)')
verificar(modoLecturaVoz(H) === 'breve' && textoParaLeerEnVoz(H) === 'Listo, te dejé el contenido completo en pantalla.', 'H. 10 problemas numerados sin título formal: breve (material estructurado)')
verificar(modoLecturaVoz(I, [{ tipoDocumento: 'hoja_evaluacion' }]) === 'breve' && textoParaLeerEnVoz(I, [{ tipoDocumento: 'hoja_evaluacion' }]) === 'Listo, te dejé el documento completo en pantalla.'
  && textoParaLeerEnVoz('Listo. Generé la ficha (versión 2).', [{}]) === 'Listo. Generé la ficha (versión 2).',
  'I. Archivo/documento con texto largo: breve; el aviso corto de una tarjeta se dice tal cual')
verificar(modoLecturaVoz(BORRADOR) === 'breve' && textoParaLeerEnVoz(BORRADOR) === 'Listo, te dejé la planeación completa en pantalla.', 'I2. Borrador de planeación (sin título formal): breve')
const J = 'Para trabajar la lectura en voz alta te sugiero tres cosas sencillas que puedes aplicar desde mañana con todo el grupo y sin materiales especiales:\n- Lectura en eco: tú lees una oración con buena entonación y ellos la repiten imitando el ritmo y las pausas.\n- Lectura en parejas: uno lee y el otro sigue el texto con el dedo, luego intercambian los papeles.\n- Lectura con propósito: antes de leer, plantea una pregunta para que busquen la respuesta en el texto.\nCon diez minutos diarios notarás avance en fluidez y comprensión en pocas semanas.'
verificar(largo(J) > 450 && modoLecturaVoz(J) === 'completa' && textoParaLeerEnVoz(J) === J, `J. Explicación con 3 viñetas (${largo(J)}): conversación, completa (no es artefacto)`)
const K = 'Tienes activo el grupo de 3° A.'
verificar(textoParaLeerEnVoz(K) === K && modoLecturaVoz(K) === 'completa', 'K. Respuesta corta normal: idéntica al comportamiento actual')

// Solo decide lo que se reproduce.
const copia = String(C)
textoParaLeerEnVoz(C); textoParaLeerEnVoz(E); textoParaLeerEnVoz(F)
const servicio = readFileSync('lib/asistente/AsistenteService.ts', 'utf-8')
verificar(copia === C && (servicio.match(/textoParaLeerEnVoz\(/g) ?? []).length === 1 && servicio.includes('this.motorVoz?.reproducirRespuestaEnVoz(textoParaLeerEnVoz(evento.texto,'),
  'L. Función pura: no modifica el texto; su único uso decide lo que se reproduce (el mensaje visible y guardado sigue con evento.texto)')

console.log(`\n${total - fallos}/${total} verificaciones correctas`)
process.exit(fallos ? 1 : 0)
