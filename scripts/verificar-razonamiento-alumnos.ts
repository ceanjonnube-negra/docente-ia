// Razonamiento entre alumnos en la orientación sobre datos confirmados — sin
// red y sin IA real. Verifica que las instrucciones que recibe la llamada
// conversacional (orientacionDatos.ts, insertadas por /api/chat) separan las
// evidencias de alumnos distintos: nunca causa, prerrequisito ni dependencia
// entre ellos sin datos que lo digan; sí relaciones legítimas (mismo alumno,
// mismo indicador en varios, tendencias del grupo); prioridad como decisión
// pedagógica con criterio práctico. El texto determinista de «¿Cómo va mi
// grupo?» no cambia.
//   npx tsx scripts/verificar-razonamiento-alumnos.ts

import { readFileSync } from 'node:fs'
import { instruccionesOrientacion, type PropositoOrientacion } from '../lib/asistente/orientacionDatos'
import { construirConcentradoGrupo, construirHistorialGrupo } from '../lib/seguimiento/historialGrupo'
import { textoResultadosGrupo } from '../lib/seguimiento/consultaHistorial'

let fallos = 0
let total = 0
function verificar(ok: boolean, nombre: string) {
  total++
  if (!ok) fallos++
  console.log(`${ok ? '✓' : '✗'} ${nombre}`)
}

const PROPOSITOS: PropositoOrientacion[] = ['orientacion', 'actividad', 'prioridad', 'continuacion']
const todas = PROPOSITOS.map((p) => instruccionesOrientacion(p))

// Regla general, en todos los propósitos.
verificar(todas.every((t) => t.includes('evidencias independientes, salvo que los datos indiquen expresamente una relación entre ellos')),
  '0. Regla general en orientación, actividad, prioridad y continuación: alumnos distintos = evidencias independientes salvo relación expresa')

// A. Alumno A → indicador 4; Alumno B → indicador 5; sin relación confirmada.
verificar(todas.every((t) => t.includes('Nunca construyas entre alumnos distintos una causa, un prerrequisito, una dependencia') && t.includes('"es la base"') && t.includes('"primero debe ocurrir"')),
  'A. Indicadores distintos de alumnos distintos: prohíbe causa, prerrequisito, dependencia, «es la base» y «primero debe ocurrir»')
verificar(todas.every((t) => t.includes('esa secuencia ocurre dentro del trabajo de CADA alumno sobre su propio producto, nunca como una cadena repartida entre alumnos')),
  'A2. Una secuencia didáctica (escribir → presentar) se interpreta dentro de cada alumno, no repartida entre alumnos (caso real 4 → 5)')

// B. Mismo alumno con indicadores 4 y 5: relación legítima.
verificar(todas.every((t) => t.includes('relaciona solo lo que los datos sustentan (varios indicadores de un mismo alumno')),
  'B. Varios indicadores de un mismo alumno sí pueden relacionarse pedagógicamente')

// C. Mismo indicador en dos alumnos: intervención común.
verificar(todas.every((t) => t.includes('el mismo indicador en varios alumnos para una intervención común') && t.includes('tendencias reales del grupo')),
  'C. El mismo indicador en varios alumnos (intervención común) y las tendencias reales del grupo sí se permiten')

// D. Necesidades distintas: prioridad por criterio práctico, sin causalidad.
const prioridad = instruccionesOrientacion('prioridad')
verificar(prioridad.includes('Puedes recomendar un orden operativo, pero preséntalo como tu DECISIÓN PEDAGÓGICA, no como un hecho'), 'D1. Prioridad: orden operativo presentado como decisión pedagógica, no como hecho')
verificar(prioridad.includes('Si los datos no establecen cuál necesita atención primero, reconoce que ambas requieren atención y elige por un criterio práctico') && prioridad.includes('la intervención más concreta, la más fácil de observar'),
  'D2. Sin evidencia objetiva: reconoce que ambas requieren atención y elige por criterio práctico (concreta, observable, organización)')
verificar(prioridad.includes('Ese orden no crea dependencia entre alumnos, no hace del progreso de uno un requisito del otro ni convierte una necesidad en causa de otra'),
  'D3. El orden no crea dependencia, requisito ni causa entre alumnos o necesidades')
verificar(!/Ambas necesidades requieren atención\. Si necesitas comenzar por una, priorizaría/.test(todas.join('\n')) && !/^(DATOS|RECOMENDACIÓN):/m.test(todas.join('\n')),
  'D4. Sin frases fijas ni encabezados obligatorios (la semántica, no un texto hardcodeado)')

// Integración: /api/chat inserta estas instrucciones en la llamada conversacional.
const ruta = readFileSync('app/api/chat/route.ts', 'utf-8')
verificar(ruta.includes('${orientacionDelTurno ? `${instruccionesOrientacion(orientacionDelTurno)}'), 'E. /api/chat inserta las instrucciones en el prompt conversacional existente (sin otra llamada)')

// El texto determinista de «¿Cómo va mi grupo?» no cambia.
const P = { nombre: 'Proyecto', docente_id: 'd', grupo_id: 'g', ciclo_escolar_id: 'c', periodo_evaluacion_id: null, campos_formativos: ['Lenguajes'], fecha_inicio: '2026-11-10', fecha_fin: '2026-11-20', origen_resultados: 'fotografia', confirmado_en: '2026-11-26T01:58:30+00:00' }
const fila = (ins: string, alu: string, n: number, texto: string, nivel: string) => ({ proyecto_id: 'p', alumno_id: alu, inscripcion_id: ins, indicador_numero: n, indicador_especifico: texto, aspecto_general: 'logro_aprendizaje', nivel, confianza: 1, corregido_manualmente: false, observacion: null, proyectos_seguimiento: P })
const filas = [fila('i2', 'a2', 4, 'Escribe y corrige su cuento.', 'logrado'), fila('i1', 'a1', 4, 'Escribe y corrige su cuento.', 'requiere_apoyo'), fila('i2', 'a2', 5, 'Presenta oralmente su cuento.', 'requiere_apoyo'), fila('i1', 'a1', 5, 'Presenta oralmente su cuento.', 'en_proceso')]
const c = construirConcentradoGrupo(construirHistorialGrupo(filas as never, []), [{ inscripcionId: 'i2', alumnoId: 'a2', nombre: 'Alumna Dos', estatus: 'activo' }, { inscripcionId: 'i1', alumnoId: 'a1', nombre: 'Alumno Uno', estatus: 'activo' }] as never, {})
const esperado = 'Resultados confirmados de 3° A — 1 proyecto, 2 alumnos:\n• Niveles: 1 Logro esperado · 1 En proceso · 2 Requiere apoyo.\n• 2 indicadores confirmados en Requiere apoyo (2 alumnos):\n  – Alumna Dos: 5. Presenta oralmente su cuento.\n  – Alumno Uno: 4. Escribe y corrige su cuento.\n• 1 proyecto está sin periodo asignado.\nEl detalle por alumno y por proyecto está en Evaluación › Concentrado.'
verificar(textoResultadosGrupo(c, '3° A', '', false) === esperado, 'F. «¿Cómo va mi grupo?»: el texto determinista no cambia (sin niveles adicionales por alumno)')

console.log(`\n${total - fallos}/${total} verificaciones correctas`)
process.exit(fallos ? 1 : 0)
