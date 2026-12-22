// Actividad y examen separados semánticamente — sin red y sin IA real.
// Antes, una sola plantilla histórica del prompt conversacional
// («EXÁMENES Y ACTIVIDADES … 📝 EXAMEN / ACTIVIDAD … 📊 PUNTAJE») hacía que
// toda actividad saliera con título combinado y puntaje. Verifica las dos
// plantillas tipadas del prompt real y que los consumidores (documento
// formal, lectura breve por tipo, historial) reconocen cada título.
//   npx tsx scripts/verificar-actividad-examen.ts

import { readFileSync } from 'node:fs'
import { esDocumentoFormal, camposDeHistorial } from '../lib/asistente/documentos'
import { textoParaLeerEnVoz } from '../lib/asistente/lecturaVoz'

let fallos = 0
let total = 0
function verificar(ok: boolean, nombre: string) {
  total++
  if (!ok) fallos++
  console.log(`${ok ? '✓' : '✗'} ${nombre}`)
}

const ruta = readFileSync('app/api/chat/route.ts', 'utf-8') + readFileSync('lib/asistente/sistemaChat.ts', 'utf-8')
const inicio = ruta.indexOf('EXÁMENES, CUESTIONARIOS Y ACTIVIDADES —')
const bloque = ruta.slice(inicio, ruta.indexOf('CITATORIOS —', inicio))
const examen = bloque.slice(bloque.indexOf('EXAMEN (pidió'), bloque.indexOf('ACTIVIDAD (pidió'))
const actividad = bloque.slice(bloque.indexOf('ACTIVIDAD (pidió'))

// D/E. Nunca un título combinado.
verificar(!ruta.includes('EXAMEN / ACTIVIDAD') && bloque.includes('el título es uno solo (EXAMEN, CUESTIONARIO o ACTIVIDAD), nunca uno que combine dos') && bloque.includes('con el título 📝 CUESTIONARIO'),
  'D/E. El prompt ya no contiene el título combinado y ordena un solo título según lo pedido')

// A. Actividad.
verificar(actividad.includes('\n📝 ACTIVIDAD\n') && actividad.includes('✏️ EJERCICIOS') && actividad.includes('(exactamente el número de ejercicios que pidió el docente'),
  'A1. «Hazme una actividad de fracciones con 10 ejercicios»: plantilla 📝 ACTIVIDAD con exactamente los ejercicios pedidos')
verificar(!/\n📊 PUNTAJE\n/.test(actividad) && actividad.includes('No es un examen: no lleva puntaje, calificación, valor por reactivo ni total de puntos'),
  'A2. La actividad no trae puntaje automático (sin sección de puntaje en su plantilla)')
verificar(actividad.includes('🎯 PROPÓSITO') && actividad.includes('📋 INSTRUCCIONES') && actividad.includes('🧰 MATERIALES (solo si aplica)') && actividad.includes('💬 CIERRE (opcional, solo si aporta valor)'),
  'A3. La actividad incluye propósito, instrucciones, ejercicios, materiales y cierre opcionales')

// B. Examen.
verificar(examen.includes('\n📝 EXAMEN\n') && examen.includes('✏️ REACTIVOS') && examen.includes('\n📊 PUNTAJE\n') && !examen.includes('📝 ACTIVIDAD'),
  'B/E. «Hazme un examen…»: plantilla 📝 EXAMEN con reactivos y puntaje; nunca título de actividad')

// C. Actividad evaluable solo si se pide.
verificar(actividad.includes('salvo que el maestro pida expresamente que sea evaluable o con puntaje (entonces agrega al final 📊 CRITERIOS DE EVALUACIÓN'),
  'C. «Actividad evaluable»: criterios/puntaje solo si el docente lo pide expresamente')

// Consumidores del título.
const ACT = '📝 ACTIVIDAD\nFase: Fase 4\nCampo Formativo: Saberes y Pensamiento Científico\nTema: Fracciones\n\n✏️ EJERCICIOS\n' + Array.from({ length: 10 }, (_, k) => `${k + 1}. Colorea ${k + 1}/10 de la figura.`).join('\n')
const EX = '📝 EXAMEN\nFase: Fase 4\nTema: Fracciones\n\n✏️ REACTIVOS\n' + Array.from({ length: 10 }, (_, k) => `${k + 1}. ¿Cuánto es ${k + 1}/10 + 1/10?`).join('\n') + '\n\n📊 PUNTAJE\nCada reactivo vale 1 punto.'
verificar(esDocumentoFormal(ACT) && esDocumentoFormal(EX), 'F1. Ambos títulos se reconocen como documento formal (tarjeta, documento activo)')
verificar(textoParaLeerEnVoz(ACT) === 'Listo, te dejé la actividad completa en pantalla.' && textoParaLeerEnVoz(EX) === 'Listo, te dejé el examen completo en pantalla.',
  'F2. Lectura por tipo: frase breve de actividad o de examen según el título (ya no la genérica del título combinado)')
verificar(camposDeHistorial(ACT).titulo === 'ACTIVIDAD' && camposDeHistorial(EX).titulo === 'EXAMEN' && camposDeHistorial(ACT).campoFormativo === 'Saberes y Pensamiento Científico',
  'F3. Historial: título ACTIVIDAD o EXAMEN y campo formativo, sin cambios de registro')

console.log(`\n${total - fallos}/${total} verificaciones correctas`)
process.exit(fallos ? 1 : 0)
