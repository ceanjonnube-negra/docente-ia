// Mencionar un documento o formato no es pedir un archivo — sin red, base
// ni IA. La detección léxica distingue solicitud, mención e implícita; Nivel0
// complementa (nunca la contradice una coincidencia aislada); el CASO 3 que
// termina en respuesta conversacional conserva las fuentes verificadas.
//   npx tsx scripts/verificar-solicitud-vs-mencion.ts

export {}

import { readFileSync } from 'node:fs'
import { evidenciaSolicitudArchivo, tipoArchivoSolicitado, pideProducirDocumento } from '../lib/asistente/documentos'

let fallos = 0
let total = 0
function verificar(ok: boolean, nombre: string) {
  total++
  if (!ok) fallos++
  console.log(`${ok ? '✓' : '✗'} ${nombre}`)
}
const tipo = (mensaje: string) => tipoArchivoSolicitado({ mensaje, esEdicionDocumento: false, formatoEntrega: undefined, finalizarArchivo: undefined })

// 1. Consultas y análisis: ningún archivo.
const consultas = [
  '¿En qué documento oficial se establecen los ejes?',
  '¿Qué documento regula la evaluación?',
  '¿Puedes generar archivos PDF?',
  'Explícame este documento Word.',
  '¿Qué establece el Acuerdo 10/09/23?',
  '¿Cuáles son los siete ejes articuladores de la Nueva Escuela Mexicana y en qué documento oficial se establecen?',
  'en que documento se establecen los campos formativos',
  '¿Cuál es el documento que regula la promoción?',
  '¿Sabes leer documentos de Word?',
  'Analiza este PDF y dime qué propone',
]
for (const c of consultas) verificar(tipo(c) === null && evidenciaSolicitudArchivo(c) !== 'solicitud', `1. Consulta o análisis, sin archivo: «${c}»`)

// 2. Solicitudes reales de generación o conversión: archivo con su formato.
const solicitudes: [string, string][] = [
  ['Elabora un documento sobre los ejes articuladores.', 'word'],
  ['Hazme un Word con esta información.', 'word'],
  ['Pásalo a PDF.', 'pdf'],
  ['Guárdalo en Word.', 'word'],
  ['Hazme una planeación en PDF.', 'pdf'],
  ['¿Me lo pasas a PDF?', 'pdf'],
  ['Genera un documento PDF con el título Reunión de padres', 'pdf'],
  ['Hazme un PDF', 'pdf'],
  ['Lo quiero en PDF', 'pdf'],
  ['Ahora pásala a Word.', 'word'],
  ['descárgalo', 'word'],
  ['mándame el documento', 'word'],
  ['agrégale una conclusión y guárdalo en PDF', 'pdf'],
  ['Hazme una presentación de diapositivas sobre el agua', 'powerpoint'],
  ['Pásalo a Excel', 'excel'],
]
for (const [c, t] of solicitudes) verificar(tipo(c) === t && evidenciaSolicitudArchivo(c) === 'solicitud', `2. Solicitud real → ${t}: «${c}»`)

// 3. Solicitudes libres sin señal clara: se conserva el comportamiento de siempre.
for (const c of ['solo el archivo', 'De manera oficial para imprimir.', '¿Me mandas el documento?', '¿Puedes hacerme un Word con esto?'])
  verificar(tipo(c) === 'word', `3. Solicitud libre conservada (Word): «${c}»`)

// 3b. Compartir el enlace de una fuente no es pedir un archivo; un enlace de descarga sí.
for (const c of ['¿En qué documento oficial se establece lo que me acabas de explicar? Compárteme el enlace directo y dime en qué apartado puedo consultarlo.', 'Compárteme el enlace directo', 'Dame el link oficial del plan', 'Comparte la fuente oficial', 'Pásame el enlace de la fuente para consultarla'])
  verificar(tipo(c) === null, `3b. Enlace de una fuente, sin archivo: «${c}»`)
for (const [c, t] of [['dame el link de descarga', 'word'], ['Dame el enlace para descargar el Word', 'word'], ['Compártemelo en PDF', 'pdf'], ['mándame el archivo', 'word'], ['dame el link', 'word']] as const)
  verificar(tipo(c) === t, `3b. Descarga o archivo real conservado → ${t}: «${c}»`)

// 4. Consultas de documentos guardados y conversiones de lo existente, sin cambios.
verificar(pideProducirDocumento('Hazme un PDF de este documento') === 'convertir' && pideProducirDocumento('¿Cuántos documentos de Word tengo?') === null
  && pideProducirDocumento('Redacta un aviso para padres en Word') === 'crear',
  '4. pideProducirDocumento sin cambios: conversión de lo existente, consulta de guardados y creación')

// 5. Cableado en /api/chat.
const ruta = readFileSync('app/api/chat/route.ts', 'utf-8')
const docs = readFileSync('lib/asistente/documentos.ts', 'utf-8')
verificar(/if \(tipo && evidenciaSolicitudArchivo\(e\.mensaje\) === 'mencion'\) return null/.test(docs),
  '5a. tipoArchivoSolicitado: una mención (pregunta, capacidad o análisis) nunca pide archivo, antes de conversión, lista o CASO 3')
verificar(/clasificacion\.intencion_principal === 'conversacion_general'\s+&& \(requiereConsultaOficial \|\| clasificacion\.consulta_normativa === true\) && evidenciaSolicitudArchivo\(String\(mensaje \?\? ''\)\) === 'implicita'\) \{[\s\S]{0,200}tipoHerramientaEfectivo = null/.test(ruta)
  && ruta.indexOf("evidenciaSolicitudArchivo(String(mensaje ?? '')) === 'implicita'") < ruta.indexOf('const tipoCaso3 = tipoHerramientaEfectivo'),
  '5b. Nivel0 complementa: evidencia implícita + consulta oficial o normativa conversacional → sin archivo; una solicitud clara se conserva')
verificar(/turnoConReferencias = !tipoHerramientaEfectivo && !esEdicionDocumento/.test(ruta),
  '5c. La recuperación de referencias usa el formato efectivo (después de Nivel0), no la sola detección léxica')
const caso3 = ruta.slice(ruta.indexOf('no produjo un documento formal'), ruta.indexOf('} catch (err) {', ruta.indexOf('no produjo un documento formal')))
verificar(/registrarResultadosBusqueda\(b\.content\)/.test(caso3) && /citadasOficiales\.add\(c\.url\)/.test(caso3) && /await cerrarFuentesExternas\(texto\)/.test(caso3)
  && /agregarReferenciasMencionadas\(visible\)/.test(caso3) && /desenlazarNoVerificadas\(visible/.test(caso3) && /new FiltroBloqueFuentes\(\)/.test(caso3)
  && /marcadorFuentesConfirmadas\(fuentesDelTurno\)/.test(caso3),
  '5d. CASO 3 con respuesta conversacional: evidencia local recibida, resultados oficiales citados y documentos mencionados como fuentes; sin bloques ni enlaces no verificados del modelo')
verificar(/content_block\.type === 'web_search_tool_result' && Array\.isArray\(event\.content_block\.content\)\) registrarResultadosBusqueda/.test(ruta)
  && /const avisoVersion = await cerrarFuentesExternas\(textoDelModelo\)/.test(ruta) && (ruta.match(/seleccionarFuentesExternas\(\{/g) ?? []).length === 1
  && (ruta.match(/inspeccionarFuente\(url/g) ?? []).length === 1,
  '5e. Streaming y CASO 3 comparten la misma selección de fuentes externas (una sola implementación)')

console.log(`\n${total - fallos}/${total} verificaciones correctas`)
if (fallos) process.exit(1)
