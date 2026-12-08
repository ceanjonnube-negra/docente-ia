// Contexto de orientación estructurado por alumno — sin red y sin IA real.
// El bloque factual que recibe el cerebro para orientar (contextoOrientacionGrupo
// / lineasEvidenciaPorAlumno) agrupa la evidencia por alumno y calcula de forma
// determinista las necesidades compartidas (identidad canónica: proyecto +
// número de indicador) y la comparación observable. La respuesta directa de
// «¿Cómo va mi grupo?» (textoResultadosGrupo) no cambia.
//   npx tsx scripts/verificar-contexto-por-alumno.ts

import { readFileSync } from 'node:fs'
import { construirConcentradoGrupo, construirHistorialGrupo } from '../lib/seguimiento/historialGrupo'
import { contextoOrientacionGrupo, textoResultadosGrupo } from '../lib/seguimiento/consultaHistorial'
import { instruccionesOrientacion } from '../lib/asistente/orientacionDatos'

let fallos = 0
let total = 0
function verificar(ok: boolean, nombre: string) {
  total++
  if (!ok) fallos++
  console.log(`${ok ? '✓' : '✗'} ${nombre}`)
}

const proyecto = (id: string, nombre: string) => ({ _id: id, nombre, docente_id: 'd', grupo_id: 'g', ciclo_escolar_id: 'c', periodo_evaluacion_id: null, campos_formativos: ['Lenguajes'], fecha_inicio: '2026-11-10', fecha_fin: '2026-11-20', origen_resultados: 'fotografia', confirmado_en: `2026-11-2${id.length}T01:00:00+00:00` })
type Proy = ReturnType<typeof proyecto>
const fila = (p: Proy, alumno: string, n: number, texto: string, nivel: string) => ({ proyecto_id: p._id, alumno_id: alumno, inscripcion_id: `i-${alumno}`, indicador_numero: n, indicador_especifico: texto, aspecto_general: 'logro_aprendizaje', nivel, confianza: 1, corregido_manualmente: false, observacion: null, proyectos_seguimiento: p })
const ins = (alumno: string, nombre: string) => ({ inscripcionId: `i-${alumno}`, alumnoId: alumno, nombre, estatus: 'activo' })
const contexto = (filas: ReturnType<typeof fila>[], inscripciones: ReturnType<typeof ins>[]) => {
  const c = construirConcentradoGrupo(construirHistorialGrupo(filas as never, []), inscripciones as never, {})
  return { c, texto: contextoOrientacionGrupo(c, '3° A', '') }
}
const bloqueDe = (texto: string, nombre: string) => {
  const lineas = texto.split('\n'); const i = lineas.findIndex((l) => l === `• ${nombre}`)
  if (i === -1) return ''
  const fin = lineas.findIndex((l, k) => k > i && (l.startsWith('• ') || l === 'GRUPO'))
  return lineas.slice(i, fin === -1 ? undefined : fin).join('\n')
}

const CUENTOS = proyecto('pA', '¡A contar historias!')
const ESCRIBE = 'Escribe y corrige su cuento incorporando conectores y puntuación.'
const PRESENTA = 'Presenta oralmente su cuento comunicando personaje, conflicto y solución.'

// 1. Caso real.
const real = contexto([
  fila(CUENTOS, 'uno', 4, ESCRIBE, 'requiere_apoyo'), fila(CUENTOS, 'uno', 5, PRESENTA, 'en_proceso'),
  fila(CUENTOS, 'dos', 4, ESCRIBE, 'logrado'), fila(CUENTOS, 'dos', 5, PRESENTA, 'requiere_apoyo'),
], [ins('dos', 'Alumna Dos'), ins('uno', 'Alumno Uno')])
const bUno = bloqueDe(real.texto, 'Alumno Uno'), bDos = bloqueDe(real.texto, 'Alumna Dos')
verificar(real.texto.includes('EVIDENCIA POR ALUMNO (cada alumno trabaja sobre su propio producto; sus registros son independientes') && bUno.includes(ESCRIBE) && !bUno.includes(PRESENTA) && bDos.includes(PRESENTA) && !bDos.includes(ESCRIBE),
  '1a. Caso real: dos bloques de alumno independientes, cada uno solo con SU indicador en Requiere apoyo')
verificar(bUno.includes('Proyecto «¡A contar historias!» — Requiere apoyo (su propio trabajo):') && !/\b[45]\. /.test(real.texto.split('GRUPO')[0].split('\n').slice(1).join('\n')),
  '1b. Cada bloque nombra su proyecto y su propio trabajo; sin los números de indicador que sugieren una secuencia 4 → 5')
verificar(real.texto.includes('• Necesidades compartidas: ninguna entre los indicadores en Requiere apoyo') && real.texto.includes('cada uno de estos 2 alumnos tiene 1 indicador en Requiere apoyo; los datos no establecen cuál necesita atención primero.'),
  '1c. GRUPO: ninguna necesidad compartida; los datos no establecen cuál requiere atención primero')
verificar(!/en_proceso|En proceso:|Logro esperado:/.test(real.texto.split('GRUPO')[0]) && real.texto.split('\n').length === 2 + 3 * 2 + 3,
  '1d. Contexto pequeño: cabecera + 3 líneas por alumno con apoyo + 3 de grupo (11); sin niveles por alumno ni matriz')

// 2. Mismo indicador en dos alumnos.
const comun = contexto([fila(CUENTOS, 'a', 4, ESCRIBE, 'requiere_apoyo'), fila(CUENTOS, 'b', 4, ESCRIBE, 'requiere_apoyo')], [ins('a', 'Ana'), ins('b', 'Beto')])
verificar(comun.texto.includes(`• Necesidad compartida: «${ESCRIBE}» (proyecto «¡A contar historias!») — 2 alumnos: Ana, Beto.`), '2. Mismo indicador (proyecto + número) en dos alumnos: GRUPO reconoce la necesidad compartida')
const parecido = contexto([fila(CUENTOS, 'a', 4, ESCRIBE, 'requiere_apoyo'), fila(proyecto('pBB', 'Otro'), 'b', 4, ESCRIBE, 'requiere_apoyo')], [ins('a', 'Ana'), ins('b', 'Beto')])
verificar(parecido.texto.includes('Necesidades compartidas: ninguna'), '2b. Mismo texto en otro proyecto: NO se considera compartida (identidad canónica, no parecido de texto)')

// 3. Mismo alumno, dos indicadores: un solo bloque.
const uno = contexto([fila(CUENTOS, 'u', 4, ESCRIBE, 'requiere_apoyo'), fila(CUENTOS, 'u', 5, PRESENTA, 'requiere_apoyo')], [ins('u', 'Ulises')])
const bU = bloqueDe(uno.texto, 'Ulises')
verificar(bU.includes(ESCRIBE) && bU.includes(PRESENTA) && (uno.texto.match(/^• Ulises$/gm) ?? []).length === 1 && uno.texto.includes('solo Ulises tiene indicadores en Requiere apoyo (2 indicadores)'),
  '3. Un alumno con escritura y presentación: ambos dentro de SU bloque (su secuencia individual)')

// 4. Proyectos distintos.
const OTRO = proyecto('pCC', 'Las leyendas de nuestra comunidad')
const distintos = contexto([fila(CUENTOS, 'a', 4, ESCRIBE, 'requiere_apoyo'), fila(OTRO, 'b', 2, 'Narra una leyenda local.', 'requiere_apoyo')], [ins('a', 'Ana'), ins('b', 'Beto')])
verificar(bloqueDe(distintos.texto, 'Ana').includes('«¡A contar historias!»') && !bloqueDe(distintos.texto, 'Ana').includes('leyenda') && bloqueDe(distintos.texto, 'Beto').includes('«Las leyendas de nuestra comunidad»') && distintos.texto.includes('Necesidades compartidas: ninguna'),
  '4. Proyectos distintos: cada alumno con su proyecto, sin mezclar en una secuencia')

// 5. Grupo grande: solo alumnos e indicadores relevantes.
const muchos = Array.from({ length: 35 }, (_, k) => `al${k}`)
const filasGrandes = muchos.flatMap((a, k) => [1, 2, 3, 4, 5].map((n) => fila(CUENTOS, a, n, `Indicador ${n}`, k < 3 && n === 4 ? 'requiere_apoyo' : 'logrado')))
const grande = contexto(filasGrandes, muchos.map((a) => ins(a, `Alumno ${a}`)))
verificar((grande.texto.match(/^• Alumno /gm) ?? []).length === 3 && grande.texto.split('\n').length <= 14 && grande.texto.includes('— 3 alumnos: Alumno al0, Alumno al1, Alumno al2.'),
  `5. Grupo de 35 alumnos y 175 resultados: solo los 3 alumnos con apoyo, sin matriz (${grande.texto.split('\n').length} líneas)`)

// 6. Respuesta directa de «¿Cómo va mi grupo?»: exactamente igual.
const esperado = 'Resultados confirmados de 3° A — 1 proyecto, 2 alumnos:\n• Niveles: 1 Logro esperado · 1 En proceso · 2 Requiere apoyo.\n• 2 indicadores confirmados en Requiere apoyo (2 alumnos):\n  – Alumna Dos: 5. ' + PRESENTA + '\n  – Alumno Uno: 4. ' + ESCRIBE + '\n• 1 proyecto está sin periodo asignado.\nEl detalle por alumno y por proyecto está en Evaluación › Concentrado.'
verificar(textoResultadosGrupo(real.c, '3° A', '', false) === esperado, '6. «¿Cómo va mi grupo?»: el texto determinista visible no cambia')

// 7. Integración: el contexto (no la respuesta) se usa al orientar y al reconstruir.
const herr = readFileSync('lib/asistente/herramientasModulo.ts', 'utf-8')
verificar(herr.includes("formatearContexto: (datos: DatosResultadosGrupo, _clasificacion, ctx) =>") && herr.includes('const textoContexto = definicion.formatearContexto ?')
  && herr.includes("texto: contextoOrientacionGrupo(academico!, nombreGrupo(ctxTexto), etiquetasFiltro), fuente }") && herr.includes("texto: contextoApoyo({ necesidades, academico }), fuente }"),
  '7. Orientación y reconstrucción (continuidad) usan la representación por alumno; la respuesta directa sigue con textoResultadosGrupo')
verificar(instruccionesOrientacion('prioridad').includes('Toma de los datos solo lo observable (en GRUPO: necesidades compartidas y la comparación)'), '8. Prioridad se apoya en los hechos observables de GRUPO')

console.log(`\n${total - fallos}/${total} verificaciones correctas`)
process.exit(fallos ? 1 : 0)
