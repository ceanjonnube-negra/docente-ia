// V3-A: corrección determinista de materiales (sin red ni IA). Fixtures reales
// acumulados y casos mínimos: correcciones inequívocas, rechazo de las
// ambiguas, reversión ante una inconsistencia, idempotencia, materiales
// correctos intactos, coherencia clave–explicación y contrato de V3-B.
//   npx tsx scripts/verificar-correccion.ts

import { readdirSync, readFileSync } from 'node:fs'
import { contextoDelDocumento } from '../lib/acervo/evidencia'
import { ajustarCitas, aplicarConValidacion, CONFIG_CORRECCION, corregirMaterial, lineaCorreccion } from '../lib/verificacion/correccion'
import { validarCitas } from '../lib/acervo/citas'
import { auditarReactivos } from '../lib/verificacion/reactivos'

let fallos = 0
function verificar(ok: boolean, nombre: string) { console.log(`${ok ? '✓' : '✗'} ${nombre}`); if (!ok) fallos++ }
const D = 'scripts/fixtures/materiales-reales/'
const fx = (n: string) => readFileSync(`${D}${n}.txt`, 'utf8')

// 1. Los 39 fixtures reales (destino = el que declara cada material)
const resultados = readdirSync(D).map((f) => { const t = readFileSync(D + f, 'utf8'); const r = corregirMaterial(t, { destino: contextoDelDocumento(t) }); return { f, t, r, r2: corregirMaterial(r.texto, { destino: contextoDelDocumento(t) }) } })
const conCambio = resultados.filter((x) => x.r.cambio).map((x) => x.f)
verificar(resultados.length === 39 && conCambio.join() === 'actividad-suma-fracciones-con-errores.txt,r12-t1-examen-escala-desde-uno-4.txt,r3-rubrica-exposicion.txt,rubrica-exposicion-oral.txt',
  '1a. De 39 materiales reales, solo cambian el de clave inequívocamente incorrecta, el examen cuya escala omite el 0 (ronda 12) y las dos rúbricas con el extremo de escala fuera de rango; los correctos quedan intactos')
const suma = resultados.find((x) => x.f.startsWith('actividad-suma'))!
verificar(suma.r.texto.includes('5 — b) 9/12') && !suma.r.texto.includes('5 — c) 7/12') && suma.r.correcciones.map((c) => `r${c.reactivo}.${c.tipo}.${c.resultado}`).join() === 'r5.clave.aplicada'
  && !auditarReactivos(suma.r.texto).problemas.some((p) => p.problema === 'clave_incorrecta') && suma.r.texto.replace('5 — b) 9/12', '') === suma.t.replace('5 — c) 7/12', ''),
  '1b. Clave corregida a la única opción correcta (letra y valor); el resto del material no cambia')
verificar(resultados.every((x) => !x.r2.cambio), '1c. Idempotencia: corregir un material ya corregido no cambia nada (39/39)')
const t1 = resultados.find((x) => x.f.startsWith('r3-examen-multiplicacion'))!
verificar(!t1.r.cambio && t1.r.reparacion.requiereLlamada && t1.r.reparacion.reactivos.join() === '1,2,4,7,8,9,10' && t1.r.reparacion.hallazgos.every((h) => h.tipo === 'multiples_correctas' || h.tipo === 'opciones_equivalentes'),
  '1d. Varias correctas y opciones equivalentes NO se corrigen: quedan para V3-B, agrupadas en UNA solicitud por material (7 reactivos)')
verificar(resultados.filter((x) => x.f.includes('rubrica') && auditarReactivos(x.t).material.length).length === 2 && resultados.filter((x) => x.f.includes('rubrica') && auditarReactivos(x.t).material.length).every((x) => x.r.correcciones.map((c) => `${c.tipo}.${c.resultado}`).join() === 'escala_rubrica.aplicada' && x.r.cambios.length === 1 && !x.r.reparacion.hallazgos.some((h) => h.tipo === 'escala_incoherente')),
  '1e. Escala de rúbrica con el extremo inferior fuera del rango posible: se corrige SOLO ese límite (un renglón), nada queda para V3-B')

// 2. Clave: coherencia con explicación y procedimiento
const REACTIVO = (clave: string, explicacion = '') => ['1. ¿Cuánto es 1/3 + 5/12?', 'a) 6/15', 'b) 9/12', 'c) 7/12', `Respuesta correcta: ${clave}`, ...(explicacion ? [explicacion] : []), '', '🔑 RESPUESTAS', `1 — ${clave}`].join('\n')
const coherente = corregirMaterial(REACTIVO('c) 7/12', 'Procedimiento: 1/3 = 4/12, entonces 4/12 + 5/12 = 9/12'))
verificar(coherente.cambio && coherente.texto.includes('Respuesta correcta: b) 9/12') && coherente.texto.includes('1 — b) 9/12') && !/Respuesta correcta: c\)|1 — c\)/.test(coherente.texto) && coherente.texto.includes('c) 7/12') && coherente.correcciones[0]?.resultado === 'aplicada',
  '2a. Explicación ya correcta y clave en otra letra: se corrigen JUNTAS la clave en línea y la de la sección final')
const contradictoria = corregirMaterial(REACTIVO('c) 7/12', 'Procedimiento: 4/12 + 3/12 = 7/12'))
verificar(!contradictoria.cambio && contradictoria.correcciones[0]?.motivo === 'explicacion_contradictoria' && contradictoria.reparacion.hallazgos.some((h) => h.tipo === 'explicacion_contradictoria'),
  '2b. Si el procedimiento llega a otro resultado, la clave NO se corrige a medias (contradicción → V3-B)')
const conLetra = corregirMaterial(REACTIVO('c) 7/12', 'Explicación: la respuesta es la c porque suma los numeradores.'))
verificar(!conLetra.cambio && conLetra.correcciones[0]?.motivo === 'explicacion_contradictoria' && corregirMaterial(REACTIVO('c) 7/12', 'Explicación: la opción b) es la correcta porque 4/12 + 5/12 = 9/12.')).cambio,
  '2d. Una explicación que nombra otra letra bloquea la corrección; una que nombra la correcta la permite')
const ambigua = corregirMaterial(['1. ¿Cuánto es 1/3 + 1/6?', 'a) 2/9', 'b) 3/6', 'c) 1/2', 'Respuesta correcta: a)'].join('\n'))
verificar(!ambigua.cambio && ambigua.correcciones[0]?.motivo === 'ambigua' && ambigua.reparacion.hallazgos.some((h) => h.tipo === 'multiples_correctas'),
  '2c. Clave incorrecta con DOS opciones correctas: ambigua, no se corrige')

// 3. Resultado de una operación explícita
const OPERACION = (respuesta: string) => ['1. 3/4 − 1/8 = ________', '', `Respuesta: ${respuesta}`].join('\n')
const unError = corregirMaterial(OPERACION('3/4 = 6/8, entonces 6/8 − 1/8 = 4/8'))
verificar(unError.cambio && unError.texto.endsWith('Respuesta: 3/4 = 6/8, entonces 6/8 − 1/8 = 5/8') && auditarReactivos(unError.texto).problemas.length === 0,
  '3a. Un solo resultado erróneo de la operación del enunciado: se corrige (5/8, mismo denominador) y el reactivo queda sin problemas')
const dosErrores = corregirMaterial(OPERACION('3/4 = 5/8, entonces 5/8 − 1/8 = 3/8'))
verificar(!dosErrores.cambio && dosErrores.correcciones[0]?.resultado === 'revertida',
  '3b. Más de un error en el procedimiento: la corrección no lo resuelve → se revierte (sin reparaciones parciales)')
const redactado = corregirMaterial(['1. Ana tiene 3 cajas con 4 lápices. ¿Cuántos lápices tiene?', 'Respuesta: 3 × 4 = 11 lápices.'].join('\n'))
verificar(!redactado.cambio && redactado.reparacion.hallazgos.some((h) => h.tipo === 'operacion_incorrecta'),
  '3c. Problema redactado: el planteamiento no se puede comprobar → no se corrige automáticamente (V3-B)')

// 4. Puntaje total
const PUNTAJE = (numeros: number[]) => [...numeros.flatMap((n) => [`${n}. ¿Cuánto es ${n} + ${n}?`, `a) ${2 * n}`, `b) ${2 * n + 1}`, 'Respuesta correcta: a)', '']), 'Cada pregunta vale 2 puntos.', 'Total: 12 puntos'].join('\n')
const puntaje = corregirMaterial(PUNTAJE([1, 2, 3, 4, 5]))
verificar(puntaje.cambio && puntaje.texto.endsWith('Total: 10 puntos') && puntaje.correcciones.some((c) => c.tipo === 'puntaje_total' && c.resultado === 'aplicada'),
  '4a. Puntaje total: 5 reactivos × 2 puntos → «Total: 10 puntos»')
verificar(!corregirMaterial(PUNTAJE([1, 2, 4, 5, 6])).cambio, '4b. Numeración con huecos: el total no se corrige (no es inequívoco)')

// 5. Metadatos educativos
const rubrica = corregirMaterial(fx('r3-rubrica-exposicion')).texto
const sinActivar = corregirMaterial(rubrica, { destino: { nivel: 'primaria', grado: 3, fase: 4 } })
verificar(!sinActivar.cambio && sinActivar.reparacion.hallazgos.some((h) => h.tipo === 'metadatos_incoherentes'),
  '5.0. Por defecto los metadatos NO se reetiquetan (incertidumbre sobre la adaptación del contenido): la discrepancia va a V3-B')
CONFIG_CORRECCION.metadatos = true
const fase = corregirMaterial(rubrica, { destino: { nivel: 'primaria', grado: 3, fase: 4 } })
verificar(fase.cambio && fase.texto.split('\n')[1] === 'Fase: Fase 4 (3° y 4° de primaria)' && fase.texto.split('\n').slice(2).join('\n') === rubrica.split('\n').slice(2).join('\n'),
  '5a. Encabezado de otra fase, mismo nivel y sin señales de incompatibilidad: se corrige SOLO la línea de fase al contexto canónico')
const incompatible = `${rubrica}\n\nEsta rúbrica está pensada para tercero de secundaria.`
verificar(!corregirMaterial(incompatible, { destino: { nivel: 'primaria', grado: 3, fase: 4 } }).cambio && corregirMaterial(incompatible, { destino: { nivel: 'primaria', grado: 3, fase: 4 } }).reparacion.hallazgos.some((h) => h.tipo === 'contenido_incompatible')
  && !corregirMaterial(fx('cuestionario-estados-materia-secundaria'), { destino: { nivel: 'primaria', grado: 5, fase: 5 } }).cambio,
  '5b. Con señales de contenido incompatible, o de otro nivel (secundaria → primaria), NO se cambia el encabezado para aparentar adaptación')
CONFIG_CORRECCION.metadatos = false

// 6. Seguridad
const revertida = aplicarConValidacion(PUNTAJE([1, 2]), PUNTAJE([1, 2]).replace('a) 4', 'a) 5'), () => true)
verificar(revertida.resultado === 'revertida' && revertida.texto === PUNTAJE([1, 2]), '6a. Una corrección que introduce un problema nuevo se revierte (solo esa)')
const linea = lineaCorreccion(suma.r, 'chat')
verificar(/^\[CORRECCION\] ruta=chat aplicadas=1 revertidas=0 rechazadas=0 detalle=r5\.clave\.aplicada\.unica_correcta v3b=r2\.multiples_correctas\|r6\.multiples_correctas cambio=si$/.test(linea) && !/9\/12|7\/12|fracciones/i.test(linea),
  '6b. Telemetría: tipo, reactivo, resultado y motivo; pendientes de V3-B; sin contenido')

// 7. Fuentes: la cita del renglón corregido se revalida sobre lo corregido
const pieza = (texto: string) => ({ clave: 'E1', extracto: texto, fragmento: { fragmento_id: 1, identidad: 'edu:prueba', titulo: 't', institucion: 'SEP', autoridad: 'factual', ciclo: null, pagina: 1, encabezado: '', texto, url: 'https://x.gob.mx', niveles: [], grados: [], fases: [], puntaje: 1 } }) as never
const conCita = corregirMaterial(REACTIVO('a) 6/15', 'Procedimiento: 1/3 = 4/12, entonces 4/12 + 5/12 = 9/12'))
const citas = [{ clave: 'E1', oracion: 'Respuesta correcta: a) 6/15' }, { clave: 'E2', oracion: 'Sumar fracciones con denominadores múltiplos.' }]
const ajustadas = ajustarCitas(citas, conCita.cambios)
const respaldada = validarCitas(ajustadas.slice(0, 1), [pieza('La respuesta correcta de 1/3 + 5/12 es 9/12.')])
const yaNoRespaldada = validarCitas(ajustadas.slice(0, 1), [pieza('La respuesta correcta de esa suma es 6/15.')])
verificar(conCita.cambios.length === 2 && ajustadas[0].oracion === 'Respuesta correcta: b) 9/12' && ajustadas[1].oracion === citas[1].oracion && respaldada.validas.has('E1') && !yaNoRespaldada.validas.has('E1'),
  '7a. La cita del renglón corregido se revalida con validarCitas: se conserva si el fragmento respalda lo corregido y se descarta si ya no; las demás no cambian')

console.log('')
if (fallos) { console.log(`${fallos} prueba(s) fallaron.`); process.exit(1) }
console.log('Todas las pruebas pasaron.')
