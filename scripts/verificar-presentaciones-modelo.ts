// scripts/verificar-presentaciones-modelo.ts
//
// MPI-1D (D1): presentaciones elaboradas por el asistente en la misma llamada
// del modelo. Selección del turno candidato, filtro del bloque en el stream
// (cortado en cualquier punto), validación de mapa conceptual, línea del
// tiempo y comparación, procedencia fijada por el servidor, renderizado en
// servidor y conexión en la ruta (capa dinámica, filtro en todo turno).
// Sin red ni IA. Uso: npx tsx scripts/verificar-presentaciones-modelo.ts

import { readFileSync } from 'node:fs'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { representacionSolicitada, candidatoVisualDelTurno } from '../lib/presentacion/seleccion'
import { FiltroBloqueVisual, presentacionDeBloqueModelo, INICIO_BLOQUE_VISUAL, FIN_BLOQUE_VISUAL } from '../lib/presentacion/bloqueModelo'
import { instruccionVisual } from '../lib/presentacion/instruccionesModelo'
import { validarPresentacion } from '../lib/presentacion/validar'
import type { Presentacion } from '../lib/presentacion/contrato'
import MapaConceptualPresentacion from '../components/Asistente/presentacion/MapaConceptualPresentacion'
import LineaTiempoPresentacion from '../components/Asistente/presentacion/LineaTiempoPresentacion'
import TablaPresentacion from '../components/Asistente/presentacion/TablaPresentacion'

let fallos = 0
function verificar(ok: boolean, nombre: string) {
  console.log(`${ok ? '✓' : '✗'} ${nombre}`)
  if (!ok) fallos++
}

const MAPA = {
  tipo: 'mapa_conceptual', titulo: 'El ciclo del agua', descripcion: 'Etapas del ciclo del agua y cómo se relacionan.', ejemplo: false,
  datos: {
    central: 'ciclo',
    nodos: [
      { clave: 'ciclo', etiqueta: 'Ciclo del agua' },
      { clave: 'evap', etiqueta: 'Evaporación', detalle: 'El calor del Sol convierte el agua en vapor.' },
      { clave: 'cond', etiqueta: 'Condensación', detalle: 'El vapor se enfría y forma nubes.' },
      { clave: 'prec', etiqueta: 'Precipitación' },
      { clave: 'sol', etiqueta: 'Energía solar' },
    ],
    relaciones: [
      { desde: 'ciclo', hasta: 'evap', conector: 'inicia con' },
      { desde: 'ciclo', hasta: 'cond', conector: 'incluye' },
      { desde: 'ciclo', hasta: 'prec', conector: 'incluye' },
      { desde: 'evap', hasta: 'sol', conector: 'requiere' },
      { desde: 'cond', hasta: 'prec', conector: 'produce' },
    ],
  },
}
const LINEA = {
  tipo: 'linea_tiempo', titulo: 'Independencia de México', descripcion: 'Momentos principales.', ejemplo: false,
  datos: { eventos: [
    { clave: 'e1', marca: '1810', titulo: 'Grito de Dolores', detalle: 'Inicio del movimiento.' },
    { clave: 'e2', marca: '1815', titulo: 'Muerte de Morelos' },
    { clave: 'e3', marca: '1821', titulo: 'Consumación', detalle: 'Entrada del Ejército Trigarante.' },
  ] },
}
const COMPARACION = {
  tipo: 'tabla', titulo: 'Sólidos y líquidos', descripcion: 'Diferencias principales.', ejemplo: true,
  datos: {
    columnas: [{ clave: 'aspecto', etiqueta: 'Aspecto', tipo: 'texto' }, { clave: 's', etiqueta: 'Sólido', tipo: 'texto' }, { clave: 'l', etiqueta: 'Líquido', tipo: 'texto' }],
    filas: [{ clave: 'f1', celdas: ['Forma', 'Propia', 'La del recipiente'] }, { clave: 'f2', celdas: ['Volumen', 'Fijo', 'Fijo'] }],
  },
}
const bloque = (o: unknown) => JSON.stringify(o)
const conDatos = (o: typeof MAPA, datos: unknown) => ({ ...o, datos })

async function main() {
  // ============================================================
  // 1. Selección del turno candidato (D1: solo pedidos explícitos)
  // ============================================================
  const pedidos: [string, string][] = [
    ['Hazme un mapa conceptual del ciclo del agua', 'mapa_conceptual'],
    ['¿Me haces un mapa mental sobre los ecosistemas?', 'mapa_conceptual'],
    ['Necesito una línea del tiempo de la Independencia', 'linea_tiempo'],
    ['Dame la cronología de la Revolución', 'linea_tiempo'],
    ['Haz un cuadro comparativo entre sólidos y líquidos', 'comparacion'],
    ['Compara la fotosíntesis con la respiración', 'comparacion'],
    ['¿Cuáles son las diferencias entre mamíferos y reptiles?', 'comparacion'],
  ]
  verificar(pedidos.every(([t, tipo]) => representacionSolicitada(t)?.tipo === tipo), '1a. Pedidos explícitos: mapa conceptual, línea del tiempo y comparación')
  const otros = ['Explícame el ciclo del agua', '¿Cuáles son los resultados de evaluación de mi grupo?', 'Hazme una planeación de fracciones', 'Léeme el último reporte', 'Comparte el documento con mi director', 'Mapa de México para colorear']
  verificar(otros.every((t) => representacionSolicitada(t) === null), '1b. Sin pedido explícito (o «comparte», «mapa de México»): sin candidato')
  verificar(candidatoVisualDelTurno('Hazme un mapa conceptual del agua', true) === null && candidatoVisualDelTurno('Hazme un mapa conceptual del agua', false)?.motivo === 'explicito',
    '1c. Turno excluido (documento, edición, planeación, imagen o datos académicos canónicos): sin candidato')

  // ============================================================
  // 2. Instrucción solo para el candidato, compacta
  // ============================================================
  const instr = instruccionVisual({ tipo: 'mapa_conceptual', motivo: 'explicito' })
  verificar(instr.includes(INICIO_BLOQUE_VISUAL) && instr.includes(FIN_BLOQUE_VISUAL) && instr.length < 2200 && /alumnos/.test(instr) && /desde" es quien realiza/.test(instr) && /si no tienes certeza de una fecha exacta/.test(instr) && /3 a 5 oraciones/.test(instr),
    `2a. Instrucción visual compacta (${instr.length} caracteres) con el formato del bloque, la prohibición de datos de alumnos, la dirección de las relaciones, la precisión de fechas y una explicación pedagógica`)

  // ============================================================
  // 3. Filtro del stream: el bloque nunca se ve (cualquier corte)
  // ============================================================
  const correr = (txt: string, paso: number) => {
    const f = new FiltroBloqueVisual()
    let s = ''
    for (let i = 0; i < txt.length; i += paso) s += f.agregar(txt.slice(i, i + paso))
    return { s: s + f.cerrar(), b: f.bloqueCompleto() }
  }
  const cuerpo = bloque(MAPA)
  const casos: { nombre: string; txt: string; visible: string; bloque: string | null }[] = [
    { nombre: 'completo', txt: `Aquí está el mapa.\n${INICIO_BLOQUE_VISUAL}\n${cuerpo}\n${FIN_BLOQUE_VISUAL}`, visible: 'Aquí está el mapa.\n', bloque: cuerpo },
    { nombre: 'con cercas de código', txt: `Listo.\n\`\`\`json\n${INICIO_BLOQUE_VISUAL}\n${cuerpo}\n${FIN_BLOQUE_VISUAL}\n\`\`\`\nFin.`, visible: 'Listo.\nFin.', bloque: cuerpo },
    { nombre: 'truncado', txt: `Texto.\n${INICIO_BLOQUE_VISUAL}\n{"tipo":"mapa_conceptual","datos":{"nod`, visible: 'Texto.\n', bloque: null },
    { nombre: 'inicio parcial al final', txt: 'Texto final <<<VIS', visible: 'Texto final <<<VIS', bloque: null },
    { nombre: 'texto normal con código', txt: 'Ejemplo:\n```python\nprint(1)\n```\nListo.', visible: 'Ejemplo:\n```python\nprint(1)\n```\nListo.', bloque: null },
    { nombre: 'dos bloques (solo cuenta el primero)', txt: `A\n${INICIO_BLOQUE_VISUAL}{"x":1}${FIN_BLOQUE_VISUAL}\nB\n${INICIO_BLOQUE_VISUAL}{"y":2}${FIN_BLOQUE_VISUAL}`, visible: 'A\nB\n', bloque: '{"x":1}' },
  ]
  const norm = (t: string) => t.replace(/\n+/g, '\n')
  const malos: string[] = []
  for (const c of casos) for (const paso of [1, 2, 3, 4, 5, 7, 9, 13, 64, 100000]) {
    const r = correr(c.txt, paso)
    if (norm(r.s) !== norm(c.visible) || r.b !== c.bloque) malos.push(`${c.nombre}/${paso}`)
  }
  verificar(malos.length === 0, `3a. Bloque completo, con cercas, truncado, parcial y doble: nunca visible, en cortes de 1 a 100000 caracteres${malos.length ? ` (${malos.slice(0, 4).join(', ')})` : ''}`)
  const enorme = correr(`Hola\n${INICIO_BLOQUE_VISUAL}${'x'.repeat(80000)}${FIN_BLOQUE_VISUAL}\nAdiós`, 500)
  verificar(enorme.b === null && norm(enorme.s) === 'Hola\nAdiós', '3b. Un bloque desmedido se descarta sin mostrarse ni guardarse')

  // ============================================================
  // 4. Validación y procedencia (servidor)
  // ============================================================
  const mapa = presentacionDeBloqueModelo(bloque(MAPA), [])
  const linea = presentacionDeBloqueModelo(bloque(LINEA), [])
  const comp = presentacionDeBloqueModelo(bloque(COMPARACION), [])
  verificar(mapa.ok && mapa.presentacion.tipo === 'mapa_conceptual' && mapa.presentacion.procedencia.clase === 'contenido_generado', '4a. Mapa conceptual válido → «Elaborado por el asistente»')
  verificar(linea.ok && linea.presentacion.tipo === 'linea_tiempo', '4b. Línea del tiempo válida')
  verificar(comp.ok && comp.presentacion.tipo === 'tabla' && comp.presentacion.procedencia.clase === 'ejemplo_didactico', '4c. Comparación con la tabla existente; «ejemplo»: true → «Ejemplo didáctico»')
  const nodos = MAPA.datos.nodos, rel = MAPA.datos.relaciones
  const invalidos: [string, unknown][] = [
    ['JSON inválido', '{"tipo":'],
    ['tipo académico (barras)', bloque({ ...MAPA, tipo: 'barras' })],
    ['nodo suelto', bloque(conDatos(MAPA, { ...MAPA.datos, nodos: [...nodos, { clave: 'suelto', etiqueta: 'Suelto' }] }))],
    ['relación a nodo inexistente', bloque(conDatos(MAPA, { ...MAPA.datos, relaciones: [...rel, { desde: 'ciclo', hasta: 'nada', conector: 'x' }] }))],
    ['relación consigo mismo', bloque(conDatos(MAPA, { ...MAPA.datos, relaciones: [...rel, { desde: 'evap', hasta: 'evap', conector: 'x' }] }))],
    ['relación repetida', bloque(conDatos(MAPA, { ...MAPA.datos, relaciones: [...rel, { desde: 'evap', hasta: 'ciclo', conector: 'x' }] }))],
    ['central inexistente', bloque(conDatos(MAPA, { ...MAPA.datos, central: 'otro' }))],
    ['HTML en etiqueta', bloque(conDatos(MAPA, { ...MAPA.datos, nodos: nodos.map((n, i) => (i === 1 ? { ...n, etiqueta: '<script>x</script>' } : n)) }))],
    ['URL en detalle', bloque(conDatos(MAPA, { ...MAPA.datos, nodos: nodos.map((n, i) => (i === 1 ? { ...n, detalle: 'ver https://x.com' } : n)) }))],
    ['marcador interno', bloque(conDatos(MAPA, { ...MAPA.datos, nodos: nodos.map((n, i) => (i === 1 ? { ...n, etiqueta: '[[PRESENTACION:x]]' } : n)) }))],
    ['más de 20 nodos', bloque(conDatos(MAPA, { central: 'n0', nodos: Array.from({ length: 21 }, (_, i) => ({ clave: `n${i}`, etiqueta: `N${i}` })), relaciones: Array.from({ length: 20 }, (_, i) => ({ desde: 'n0', hasta: `n${i + 1}`, conector: 'a' })) }))],
    ['etiqueta demasiado larga', bloque(conDatos(MAPA, { ...MAPA.datos, nodos: nodos.map((n, i) => (i === 1 ? { ...n, etiqueta: 'x'.repeat(41) } : n)) }))],
    ['campo desconocido', bloque(conDatos(MAPA, { ...MAPA.datos, x: 1 }))],
    ['línea con un solo evento', bloque({ ...LINEA, datos: { eventos: LINEA.datos.eventos.slice(0, 1) } })],
    ['línea con más de 12 eventos', bloque({ ...LINEA, datos: { eventos: Array.from({ length: 13 }, (_, i) => ({ clave: `e${i}`, marca: `${i}`, titulo: 'T' })) } })],
  ]
  const aceptados = invalidos.filter(([, b]) => presentacionDeBloqueModelo(b as string, []).ok).map(([n]) => n)
  verificar(aceptados.length === 0, `4d. Rechazados (queda solo el texto): ${invalidos.length} casos inválidos${aceptados.length ? ` — aceptados: ${aceptados.join(', ')}` : ''}`)
  const inyectada = presentacionDeBloqueModelo(bloque({ ...MAPA, id: 'pres_' + 'a'.repeat(32), procedencia: { clase: 'datos_internos' } }), [])
  verificar(!inyectada.ok || (inyectada.presentacion.id !== 'pres_' + 'a'.repeat(32) && inyectada.presentacion.procedencia.clase === 'contenido_generado'),
    '4e. El modelo no fija identidad ni procedencia: las asigna el servidor')
  verificar(mapa.ok && validarPresentacion(JSON.parse(JSON.stringify(mapa.presentacion))).ok && linea.ok && validarPresentacion(JSON.parse(JSON.stringify(linea.presentacion))).ok,
    '4f. Se reconstruyen desde su snapshot persistido (JSON) con el mismo validador')

  // ============================================================
  // 5. Renderizado (servidor, sin red)
  // ============================================================
  const html = (c: unknown, p: Presentacion) => renderToStaticMarkup(createElement(c as never, { presentacion: p } as never))
  if (mapa.ok && linea.ok && comp.ok) {
    const hMapa = html(MapaConceptualPresentacion, mapa.presentacion)
    verificar(['Ciclo del agua', 'Evaporación', 'Energía solar', 'inicia con', 'requiere'].every((t) => hMapa.includes(t)) && !hMapa.includes('<svg') && !/overflow-x/.test(hMapa) && (hMapa.match(/min-h-11/g) ?? []).length === 5,
      '5a. Mapa: jerarquía desde el central, conectores visibles, 5 nodos seleccionables de 44 px, sin desplazamiento horizontal')
    const cruzado = presentacionDeBloqueModelo(bloque(conDatos(MAPA, { ...MAPA.datos, relaciones: [...rel, { desde: 'sol', hasta: 'prec', conector: 'influye en' }] })), [])
    verificar(cruzado.ok && (html(MapaConceptualPresentacion, cruzado.presentacion).match(/min-w-0">Precipitación</g) ?? []).length === 1,
      '5b. Mapa con una relación cruzada: cada nodo se dibuja una sola vez (la relación queda en su detalle)')
    // Prueba real de1d794: «Energía solar impulsa Evaporación» se leía al revés.
    const inverso = presentacionDeBloqueModelo(bloque(conDatos(MAPA, { ...MAPA.datos, relaciones: rel.map((r) => (r.hasta === 'sol' ? { desde: 'sol', hasta: 'evap', conector: 'impulsa' } : r)) })), [])
    const hInv = inverso.ok ? html(MapaConceptualPresentacion, inverso.presentacion) : ''
    verificar(hInv.includes('↑ impulsa') && hInv.includes('Energía solar impulsa Evaporación') && hInv.includes('incluye ↓') && hInv.includes('Ciclo del agua incluye Condensación'),
      '5b2. Dirección del conector: una relación hacia el padre se muestra «↑ impulsa» y se anuncia «Energía solar impulsa Evaporación»')
    const bloquePres = readFileSync('components/Asistente/presentacion/BloquePresentacion.tsx', 'utf8')
    verificar(bloquePres.includes('[&_ol]:list-none! [&_ol]:pl-0! [&_ul]:list-none! [&_ul]:pl-0!'), '5b3. Sin viñetas ni numeración heredadas del mensaje dentro de los visuales')
    const hLinea = html(LineaTiempoPresentacion, linea.presentacion)
    verificar(['1810', 'Grito de Dolores', '1821'].every((t) => hLinea.includes(t)) && (hLinea.match(/aria-expanded="false"/g) ?? []).length === 3 && !hLinea.includes('Inicio del movimiento'),
      '5c. Línea del tiempo: etapas en orden, desplegables (2 etapas + «Ver todos») con el detalle cerrado')
    const hComp = html(TablaPresentacion, comp.presentacion)
    verificar(hComp.includes('sm:hidden') && hComp.includes('table-fixed') && !hComp.includes('min-w-max') && !hComp.includes('aria-sort'),
      '5d. Comparación: tabla ajustable en pantallas anchas y tarjetas en angostas, sin desplazamiento horizontal ni orden')
  } else verificar(false, '5. Renderizado (las presentaciones no se crearon)')

  // ============================================================
  // 6. Conexión en la ruta del Chat
  // ============================================================
  const ruta = readFileSync('app/api/chat/route.ts', 'utf8')
  const capaDinamica = ruta.slice(ruta.indexOf('const sistemaChat = sistemaPorCapas'), ruta.indexOf('const parametrosClaude'))
  verificar(capaDinamica.includes("candidatoVisual ? instruccionVisual(candidatoVisual) : ''") && !ruta.slice(ruta.indexOf('semiestatico:'), ruta.indexOf('dinamico:')).includes('Visual'),
    '6a. La instrucción visual va solo en la capa dinámica (el prompt en caché no cambia)')
  verificar(/pasarTexto = \(delta: string\) => pasarFiltrado\(filtroPresentacion\.agregar\(sinCitas\(sinMarcas\(filtroVisual\.agregar\(delta\)\)\)\)\)/.test(ruta) && ruta.includes('filtroVisual.cerrar()'),
    '6b. El filtro del bloque se aplica a todo turno del modelo, antes del filtro de marcadores')
  verificar(/presentacionDelTurno \|\| normativaDelTurno \|\| requiereConsultaOficial \|\| esTurnoDeBorradorPlaneacion \|\| edicionDelReferente \|\| tipoHerramientaEfectivo/.test(ruta) && /else if \(candidatoVisual\)/.test(ruta),
    '6c. Datos académicos canónicos, normativa, consulta oficial, planeación, edición y documentos excluyen el visual; la presentación canónica tiene prioridad')

  console.log('')
  if (fallos > 0) { console.error(`${fallos} prueba(s) fallaron.`); process.exit(1) }
  console.log('Todas las pruebas pasaron.')
}

main().catch((e) => { console.error(e); process.exit(1) })
