// scripts/verificar-descarga-word-pdf.ts
//
// Prueba aislada (sin credenciales, sin red real hacia Supabase, sin
// escrituras reales) de "AJUSTE AISLADO DE DOCUMENTOS — descarga real
// en Word y PDF, sin botones redundantes": confirma que "Abrir" fue
// retirado, que "Convertir" sigue sin reaparecer, que la tarjeta de
// planeación ofrece Descargar Word + Descargar PDF (agrupados en UNA
// tarjeta, nunca dos), que la hoja de evaluación sigue siendo
// exclusivamente PDF, que Word y PDF se generan de verdad (buffers
// reales, firmas binarias válidas) desde el MISMO texto fuente, que la
// vista previa no persiste nada, que la aprobación guarda ambos
// formatos de forma idempotente (nunca duplicados), y que ningún
// camino nuevo crea mensajes role:user ni usa el modelo pedagógico
// para "convertir".
// Se ejecuta con `npx tsx scripts/verificar-descarga-word-pdf.ts`.

import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { generarWordBuffer } from '../lib/documentGen/generarWordServidor'
import { generarPdfBuffer } from '../lib/documentGen/generarPdfServidor'
import JSZip from 'jszip'
import { anexoDocente } from '../lib/documentGen/anexoDocente'
import { reactivosDe } from '../lib/verificacion/reactivos'
import { getDocument, OPS } from 'pdfjs-dist/legacy/build/pdf.mjs'

let fallos = 0
function verificar(condicion: boolean, mensaje: string) {
  if (condicion) {
    console.log(`✓ ${mensaje}`)
  } else {
    console.error(`✗ ${mensaje}`)
    fallos++
  }
}

const RAIZ = join(__dirname, '..')
const PERFIL_FALSO = { nombre: 'Docente de prueba', escuela: 'Escuela de prueba', grado: '4°', grupo: 'B' }
const TEXTO_PLANEACION = `📋 PLANEACIÓN DIDÁCTICA — Los seres vivos
Propósito
Que el alumnado identifique las características de los seres vivos.
CONTENIDOS
- Clasificación de seres vivos
- Características comunes
DÍA 1 — Introducción
Actividad de inicio: preguntas exploratorias.
Actividad de desarrollo: observación de imágenes.
Actividad de cierre: registro en el cuaderno.
`

async function main() {
  const rutaPanel = readFileSync(join(RAIZ, 'components', 'Asistente', 'AsistentePanel.tsx'), 'utf-8')
  const rutaRouteChat = readFileSync(join(RAIZ, 'app', 'api', 'chat', 'route.ts'), 'utf-8')
  const rutaAprobar = readFileSync(join(RAIZ, 'lib', 'planeacion', 'aprobarBorrador.ts'), 'utf-8')
  const rutaVistaPreviaPdf = readFileSync(join(RAIZ, 'app', 'api', 'planeaciones', 'vista-previa-documento', 'route.ts'), 'utf-8')
  const rutaVistaPreviaWord = readFileSync(join(RAIZ, 'app', 'api', 'planeaciones', 'vista-previa-documento-word', 'route.ts'), 'utf-8')

  const iTarjeta = rutaPanel.indexOf('function TarjetaDescarga(')
  const iFinTarjeta = rutaPanel.indexOf('\n// Vista previa de solo lectura del documento activo', iTarjeta)
  const cuerpoTarjeta = rutaPanel.slice(iTarjeta, iFinTarjeta)
  const codigoRealTarjeta = cuerpoTarjeta.split('\n').filter(l => !l.trim().startsWith('//')).join('\n')

  // ============================================================
  // 1. "Abrir" ya no aparece en ninguna tarjeta.
  // ============================================================
  {
    verificar(!codigoRealTarjeta.includes('🔗 Abrir'), '1. TarjetaDescarga ya no muestra el botón "Abrir"')
  }

  // ============================================================
  // 2. "Convertir" no reaparece.
  // ============================================================
  {
    verificar(!codigoRealTarjeta.includes('Convertir'), '2a. TarjetaDescarga sigue sin mostrar "Convertir" (fuera de comentarios explicativos)')
    verificar(!rutaPanel.includes('onConvertir') && !rutaPanel.includes('convertirDocumento'), '2b. No existe ningún callback de conversión (onConvertir/convertirDocumento) en todo el panel')
  }

  // ============================================================
  // 3-5. La planeación ofrece Word + PDF agrupados; la hoja de
  //      evaluación ofrece solamente PDF.
  // ============================================================
  {
    verificar(cuerpoTarjeta.includes('const acciones = accionesDescargaArchivo(archivo)') && cuerpoTarjeta.includes('{a.etiqueta}') && rutaPanel.includes('etiqueta: `⬇️ ${etiquetaDescargar(archivo.tipo)}`'), '3-4. El botón "Descargar" usa el nombre real del formato (Word/PDF) por cada archivo del grupo — no un botón fijo único')
    // AJUSTE DE NOMENCLATURA (diagnóstico real en iPhone Safari): el
    // PDF se abre en el visor de Safari en vez de descargarse directo
    // (comportamiento propio de WebKit, no un error de la app) — la
    // etiqueta del botón ahora lo refleja ("Ver / Descargar PDF"),
    // aunque el comportamiento real (descargarArchivo) no cambió.
    verificar(rutaPanel.includes("etiqueta: '⬇️ Descargar PDF'") && rutaPanel.includes("etiqueta: '👁️ Ver PDF'") && !rutaPanel.includes("'Ver / Descargar PDF'") && rutaPanel.includes('return `Descargar ${NOMBRE_FORMATO[tipo] || tipo.toUpperCase()}`'), '3-4b. El PDF tiene "Ver PDF" y "Descargar PDF" por separado (ya no "Ver / Descargar PDF") — Word conserva "Descargar Word"')
    verificar(rutaPanel.includes('function agruparArchivosPorDocumento'), '3b. Existe la función que agrupa Word+PDF de la planeación en UNA sola tarjeta (nunca dos tarjetas separadas para el mismo documento)')
    verificar(rutaPanel.includes('archivo.tipoDocumento) {') && rutaPanel.includes('grupos[indiceExistente].push(archivo)'), '3c. El agrupamiento realmente junta archivos que comparten tipoDocumento, en vez de crear un grupo por archivo')
    // La hoja de evaluación solo emite un marcador 'pdf' — nunca 'word' — en las 2 rutas donde se adjunta (aprobación y vista previa).
    const seccionAprobacionHoja = rutaRouteChat.slice(rutaRouteChat.indexOf('archivoHoja ='), rutaRouteChat.indexOf('archivoHoja =') + 300)
    verificar(seccionAprobacionHoja.includes("tipo: 'pdf'") && !seccionAprobacionHoja.includes("tipo: 'word'"), "5. La hoja de evaluación definitiva se adjunta exclusivamente como 'pdf', nunca como 'word'")
  }

  // ============================================================
  // 6-9. El Word y el PDF se generan REALMENTE (no simulados) desde
  //      el MISMO texto fuente, con firmas binarias válidas.
  // ============================================================
  {
    const bufferWord = await generarWordBuffer(TEXTO_PLANEACION, PERFIL_FALSO, 'America/Mexico_City')
    const bufferPdf = await generarPdfBuffer(TEXTO_PLANEACION, PERFIL_FALSO, 'America/Mexico_City')
    verificar(bufferWord.length > 0 && bufferWord.subarray(0, 2).toString('latin1') === 'PK', '6. El Word generado es un archivo .docx real (firma ZIP "PK" — un docx es internamente un ZIP con XML de OOXML válido)')
    verificar(bufferWord.length > 1000, '7. El Word generado tiene un tamaño real y sustancial (no un archivo vacío o truncado) — consistente con un .docx abrible en Word/Pages/Google Docs')
    verificar(bufferPdf.length > 0 && bufferPdf.subarray(0, 4).toString('latin1') === '%PDF', '8. El PDF generado sigue siendo un .pdf real y válido (firma "%PDF")')
    // Ambos se generaron con el MISMO texto de entrada (TEXTO_PLANEACION) — la prueba en sí misma demuestra que "misma fuente" es posible; en producción, tanto el marcador Word como el PDF de la vista previa parten de la MISMA variable `datosDocumento`/`textoCompleto` (verificado a nivel de código en el punto 9b).
    const seccionMarcadores = rutaRouteChat.slice(rutaRouteChat.indexOf('const textoCompleto = extraerTextoCompletoBorrador'), rutaRouteChat.indexOf('planeacionPdfGenerado=true planeacionWordGenerado=true'))
    verificar(
      (seccionMarcadores.match(/datosComprimidos/g) ?? []).length >= 2,
      '9a. La URL de Word y la URL de PDF en la vista previa reutilizan el MISMO payload comprimido (datosComprimidos) — nunca dos extracciones de texto distintas'
    )
    verificar(rutaAprobar.includes("const textoCompleto = canonico?.textoDefinitivo ?? ''") && (rutaAprobar.match(/const textoCompleto = /g) ?? []).length === 1 && (rutaAprobar.match(/ejecutarHerramientaDocumento\('(word|pdf)', textoCompleto,/g) ?? []).length === 2, '9b. La generación definitiva (aprobación) usa UN solo texto (el definitivo canónico) para ambos formatos')
    verificar(
      /await ejecutarHerramientaDocumento\('word', textoCompleto,/.test(rutaAprobar) && /await ejecutarHerramientaDocumento\('pdf', textoCompleto,/.test(rutaAprobar),
      '9c. Word y PDF definitivos se generan a partir de la MISMA variable textoCompleto — nunca una segunda interpretación del contenido'
    )
  }

  // ============================================================
  // 10-12. Ningún camino nuevo crea mensajes role:user, modifica el
  //        input del Chat IA, ni llama al modelo pedagógico para
  //        "convertir".
  // ============================================================
  {
    verificar(!codigoRealTarjeta.includes("rol: 'usuario'"), '10. TarjetaDescarga no construye ningún mensaje con rol "usuario"')
    verificar(!codigoRealTarjeta.includes('setInput') && !codigoRealTarjeta.includes('sendMessage') && !codigoRealTarjeta.includes('handleSend') && !codigoRealTarjeta.includes('enviarMensaje'), '11. TarjetaDescarga no modifica el input del Chat IA ni llama a sendMessage/handleSend/enviarMensaje')
    const rutaHerramientas = readFileSync(join(RAIZ, 'lib', 'documentGen', 'herramientas.ts'), 'utf-8')
    verificar(!rutaHerramientas.includes('Anthropic') && !rutaHerramientas.includes('claude') && !rutaHerramientas.includes('messages.create'), '12. ejecutarHerramientaDocumento (usado tanto por la vista previa como por la aprobación) nunca llama al modelo pedagógico — genera el archivo de forma mecánica')
  }

  // ============================================================
  // 13-14. Descargar un formato nunca elimina el otro.
  // ============================================================
  {
    verificar(!rutaPanel.includes('agregarArchivoATarjeta'), '13a. No existe ninguna función que reescriba/reemplace el arreglo de archivos al descargar (el menú de conversión que hacía eso fue retirado por completo)')
    verificar(codigoRealTarjeta.includes('archivos.map((archivo)'), '13b. Cada botón "Descargar" es de solo lectura sobre el arreglo `archivos` ya recibido — nunca lo modifica ni quita entradas')
    verificar(!rutaAprobar.includes('.delete(') && !rutaVistaPreviaPdf.includes('.delete(') && !rutaVistaPreviaWord.includes('.delete('), '14. Ninguno de los caminos de generación (aprobación, vista previa Word, vista previa PDF) ejecuta DELETE sobre ninguna tabla')
  }

  // ============================================================
  // 15. No se generan archivos duplicados — Fase 4.5 es idempotente.
  // ============================================================
  {
    verificar(rutaAprobar.includes('evaluacionPrevia?.documento_word ?? null'), '15a. Si un intento anterior de la MISMA huella ya generó el Word definitivo, se reutiliza tal cual (nunca se regenera)')
    verificar(rutaAprobar.includes('evaluacionPrevia?.documento_pdf ?? null'), '15b. Lo mismo para el PDF definitivo')
    verificar(rutaAprobar.includes('if (!documentoWord) {') && rutaAprobar.includes('if (!documentoPdf) {'), '15c. La generación real (ejecutarHerramientaDocumento) solo se dispara si el formato correspondiente TODAVÍA no existe')
  }

  // ============================================================
  // 16. La vista previa (Word y PDF) no persiste datos definitivos —
  //     sigue sin subir nada a Storage ni crear filas.
  // ============================================================
  {
    for (const [nombre, contenido] of [['vista-previa-documento', rutaVistaPreviaPdf], ['vista-previa-documento-word', rutaVistaPreviaWord]] as const) {
      verificar(!contenido.includes('.insert(') && !contenido.includes('.upsert(') && !contenido.includes('subirBuffer'), `16. ${nombre}/route.ts no sube nada a Storage ni crea filas en ninguna tabla`)
      verificar(contenido.includes("'Cache-Control': 'no-store'"), `16b. ${nombre}/route.ts marca la respuesta como no-store — nunca se cachea como si fuera definitiva`)
    }
  }

  // ============================================================
  // 17. La aprobación guarda correctamente ambos formatos, vinculados
  //     al mismo registro de planeación (planeacion_proyectos.evaluacion).
  // ============================================================
  {
    verificar(rutaAprobar.includes('...(documentoWord ? { documento_word: documentoWord } : {})'), '17a. El Word definitivo se guarda dentro de evaluacion.documento_word cuando se logró generar')
    verificar(rutaAprobar.includes('...(documentoPdf ? { documento_pdf: documentoPdf } : {})'), '17b. El PDF definitivo se guarda dentro de evaluacion.documento_pdf cuando se logró generar')
    verificar(rutaAprobar.includes(".eq('planeacion_id', planeacionId)"), '17c. Ambos quedan vinculados al MISMO registro de planeación (mismo planeacion_id), sin tabla nueva')
    verificar(rutaAprobar.includes('documentoPlaneacion: documentoWord && documentoPdf'), '17d. El resultado de la aprobación expone ambos formatos juntos cuando los dos existen — nunca uno sin el otro')
  }

  // ============================================================
  // 18. La hoja de evaluación conserva su maquetación (28 alumnos, 5
  //     indicadores, escala 1-4, Nivel final, una sola hoja) — este
  //     bloque no tocó lib/documentGen/generarHojaSeguimientoPdf.ts en
  //     absoluto (ver también scripts/verificar-maquetacion-hoja-evaluacion.ts).
  // ============================================================
  {
    const rutaHoja = readFileSync(join(RAIZ, 'lib', 'documentGen', 'generarHojaSeguimientoPdf.ts'), 'utf-8')
    verificar(rutaHoja.includes('CANTIDAD_INDICADORES_HOJA') && rutaHoja.includes("'Nivel final'"), '18. generarHojaSeguimientoPdf.ts sigue intacto (5 indicadores, columna Nivel final) — no se tocó en este ajuste')
  }

  // ============================================================
  // 19. Descarga robusta en Safari de iPhone — no se puede probar en
  //     un dispositivo real desde este entorno; se verifica que el
  //     mecanismo usado (blob + <a download> con object URL) es la
  //     técnica más confiable conocida, en vez de depender solo de
  //     window.open o del atributo `download` sobre una URL remota.
  // ============================================================
  {
    verificar(rutaPanel.includes('async function descargarArchivo(url: string, nombreSugerido: string)'), '19a. Existe una función dedicada de descarga (no un window.open directo en cada botón)')
    verificar(rutaPanel.includes('URL.createObjectURL(blob)') && rutaPanel.includes('enlace.download = nombreSugerido'), '19b. La descarga se dispara desde un blob local con un <a download> — la técnica más robusta conocida contra el comportamiento de "abrir en vez de descargar" de Safari/iOS')
    verificar(rutaVistaPreviaPdf.includes('attachment; filename=') && rutaVistaPreviaWord.includes('attachment; filename='), '19c. El servidor también manda Content-Disposition:attachment como primera línea de defensa (no se depende ÚNICAMENTE del blob del lado del cliente)')
  }

  // ============================================================
  // 20. Compartir no escribe mensajes en nombre del docente.
  // ============================================================
  {
    const iCompartir = rutaPanel.indexOf('async function compartirArchivo(')
    const iFinCompartir = rutaPanel.indexOf('\n// AJUSTE AISLADO', iCompartir)
    const cuerpoCompartir = rutaPanel.slice(iCompartir, iFinCompartir === -1 ? iCompartir + 1500 : iFinCompartir)
    verificar(!cuerpoCompartir.includes('AsistenteService') && !cuerpoCompartir.includes('enviarMensaje') && !cuerpoCompartir.includes("rol: 'usuario'"), '20. compartirArchivo no toca AsistenteService, enviarMensaje ni crea mensajes role:user en ninguna forma')
  }

  // ============================================================
  // 21. Fidelidad de caracteres científicos y matemáticos (examen real R31,
  //     sin generación nueva): Word conserva el texto Unicode tal cual; el
  //     PDF dibuja subíndices y superíndices como caracteres reducidos bajo o
  //     sobre la línea y los símbolos con la fuente estándar Symbol. Ninguna
  //     regla por fórmula.
  // ============================================================
  {
    const R31 = readFileSync(join(RAIZ, 'scripts/fixtures/estructura/r31-t1-examen-fotosintesis-formulas-5.txt'), 'utf8')
    const SIMBOLOS = 'Si x ≤ 3 y y ≥ 1, x ≠ y; π r²; 10⁻³; √2; Δt → ∞; α + β = 90°; ±5 %; H⁺ y x₁; ﬁn'
    const material = `${R31}\n${SIMBOLOS}`
    const zip = await JSZip.loadAsync(await generarWordBuffer(material, PERFIL_FALSO, null))
    const xml = await zip.file('word/document.xml')!.async('string')
    verificar(['CO₂', 'O₂', 'N₂', 'H₂O', 'C₆H₁₂O₆', SIMBOLOS].every((f) => xml.includes(f)), '21a. Word: CO₂, O₂, N₂, H₂O, C₆H₁₂O₆ y los símbolos (≤ ≥ ≠ π ² ⁻³ √ Δ → ∞ α β ° ± ⁺ ₁) se conservan exactos')
    const items = async (buffer: Buffer) => {
      const doc = await getDocument({ data: new Uint8Array(buffer), useSystemFonts: false, verbosity: 0 }).promise
      const todos: { str: string; tam: number; y: number }[] = []
      for (let i = 1; i <= doc.numPages; i++) for (const it of (await (await doc.getPage(i)).getTextContent()).items) if ('str' in it && it.str) todos.push({ str: it.str, tam: it.transform[0], y: it.transform[5] })
      return todos
    }
    const pdf = await items(await generarPdfBuffer(material, PERFIL_FALSO, null))
    const plano = pdf.map((i) => i.str).join('')
    verificar(['(CO2)', '(O2)', '(N2)', '(C6H12O6)', 'CO2, H2O y luz solar', 'el CO2 y el agua en glucosa y O2'].every((f) => plano.includes(f)), '21b. PDF: ninguna fórmula pierde sus subíndices (antes CO₂ → CO, C₆H₁₂O₆ → CHO)')
    const i6 = pdf.findIndex((x, k) => x.str.endsWith('(C') && pdf[k + 1]?.str === '6')
    verificar(i6 >= 0 && pdf[i6 + 1].tam < pdf[i6].tam && pdf[i6 + 1].y < pdf[i6].y && pdf[i6 + 2].str === 'H' && pdf[i6 + 3].str === '12' && pdf[i6 + 3].y < pdf[i6 + 2].y, '21c. PDF: los subíndices se dibujan reducidos y bajo la línea (C₆H₁₂O₆)')
    const i3 = pdf.findIndex((x, k) => x.str.endsWith('10') && pdf[k + 1]?.str === '−' && pdf[k + 2]?.str === '3')
    verificar(i3 >= 0 && pdf[i3 + 2].y > pdf[i3].y && pdf[i3 + 2].tam < pdf[i3].tam, '21d. PDF: los superíndices se dibujan reducidos y sobre la línea (10⁻³)')
    verificar(['≤', '≥', '≠', 'π', '√', '∆', '→', '∞', 'α', 'β', '°', '±'].every((c) => plano.includes(c)) && plano.includes('fin'), '21e. PDF: símbolos matemáticos y letras griegas con la fuente estándar Symbol; ligaduras por su forma compatible')
    const plan = await items(await generarPdfBuffer(TEXTO_PLANEACION.replace('Características comunes', 'Características comunes: respiran O₂ y liberan CO₂ (x ≤ 2)'), PERFIL_FALSO, null))
    verificar(plan.map((i) => i.str).join('').includes('respiran O2 y liberan CO2 (x ≤ 2)'), '21f. PDF de planeación (motor editorial): misma fidelidad')
  }

  // ============================================================
  // 22. Exportación del examen real de las 13:02 (R32, sin generación nueva):
  //     paginación por unidades estructurales, anexo del docente con fuentes y
  //     avisos canónicos, y encabezado institucional unificado en Word y PDF.
  // ============================================================
  {
    const R32 = readFileSync(join(RAIZ, 'scripts/fixtures/estructura/r32-t1-examen-fotosintesis-5-clave.txt'), 'utf8')
    const PROC = JSON.parse(readFileSync(join(RAIZ, 'scripts/fixtures/estructura/r32-t1-procedencia.json'), 'utf8'))
    const URL_P122 = PROC.fuentesConfirmadas[0].url as string
    const anexo = anexoDocente({ fuentes: PROC.fuentesConfirmadas, residuales: PROC.residuales })
    const PERFIL_R32 = { nombre: 'Docente de prueba', escuela: 'Escuela de prueba', grado: '5°', grupo: '', municipio: 'Hermosillo', estado: 'Sonora' }
    const paginasPdf = async (buffer: Buffer) => {
      const doc = await getDocument({ data: new Uint8Array(buffer), useSystemFonts: false, verbosity: 0 }).promise
      const r: { texto: string; enlaces: string[] }[] = []
      for (let i = 1; i <= doc.numPages; i++) {
        const pg = await doc.getPage(i)
        r.push({ texto: (await pg.getTextContent()).items.map((it) => ('str' in it ? it.str : '')).join(''), enlaces: (await pg.getAnnotations()).map((x: { url?: string }) => x.url ?? '').filter(Boolean) })
      }
      return r
    }
    const pdf = await paginasPdf(await generarPdfBuffer(R32, PERFIL_R32, null, { anexo }))
    const paginaDe = (frag: string) => pdf.findIndex((p) => p.texto.includes(frag))
    const reactivos = reactivosDe(R32)
    const alumno = pdf.slice(0, paginaDe('CLAVE DE RESPUESTAS')).map((p) => p.texto)
    const enteros = reactivos.every((r) => { const ini = alumno.findIndex((t) => t.includes(r.enunciado.slice(0, 40))); return ini >= 0 && [...r.opciones].every(([l, o]) => alumno[ini].includes(`${l}) ${o.texto}`)) && alumno[ini].slice(alumno[ini].indexOf(r.enunciado.slice(0, 40))).includes('( ___ )') })
    verificar(reactivos.length === 5 && enteros && pdf.length >= 2, '22a. PDF: ningún reactivo queda dividido (enunciado, opciones y espacio de respuesta en la misma página)')
    // Reactivo más largo que una página: división controlada, sin desbordes ni páginas vacías.
    const largo = R32.replace('5. ¿Qué función cumple', `5. ${'Contexto de lectura muy extenso para el reactivo. '.repeat(260)}¿Qué función cumple`)
    const pdfLargo = await paginasPdf(await generarPdfBuffer(largo, PERFIL_R32, null))
    verificar(pdfLargo.length >= 4 && pdfLargo.every((p) => p.texto.replace(/Página \d+ de \d+|Examen|Escuela de prueba · 5°/g, '').trim().length > 40), '22b. PDF: un reactivo que supera una página se divide sin páginas vacías ni desbordes')
    const iClave = paginaDe('CLAVE DE RESPUESTAS')
    verificar(iClave > paginaDe('Total: 10 puntos') && !pdf[iClave].texto.includes('Total: 10 puntos'), '22c. PDF: la clave del docente conserva su página propia')
    const iAnexo = paginaDe('FUENTES Y AVISOS (PARA EL DOCENTE)')
    const tAnexo = pdf.slice(iClave).map((p) => p.texto).join('')
    verificar(iAnexo >= iClave && tAnexo.indexOf('FUENTES Y AVISOS') > tAnexo.indexOf('5. Respuesta correcta')
        && ['Nuestros saberes: Libro para alumnos, maestros y familia. Quinto grado', 'edición del ciclo 2023-2024 (anterior al ciclo vigente 2026-2027)', 'p. 122', 'el dato del reactivo 4 aparece en esta fuente', 'no certifica la exactitud científica', 'Conviene verificar una afirmación del reactivo 4: no pude confirmar su exactitud.'].every((f) => tAnexo.includes(f))
        && !tAnexo.includes('Puedes pedirme'),
      '22d. PDF: después de la clave, fuentes con título oficial, edición y ciclo, página, reactivo cuyo dato aparece y avisos pendientes; la coincidencia no se presenta como certificación')
    verificar(pdf.flatMap((p) => p.enlaces).includes(URL_P122), '22e. PDF: el enlace directo a la página de la fuente es clicable (anotación URI)')
    const zipR = await JSZip.loadAsync(await generarWordBuffer(R32, PERFIL_R32, null, { anexo }))
    const docR = await zipR.file('word/document.xml')!.async('string')
    const rels = await zipR.file('word/_rels/document.xml.rels')!.async('string')
    const textoW = docR.replace(/<\/w:p>/g, '\n').replace(/<[^>]+>/g, '').replace(/&amp;/g, '&')
    verificar(rels.includes(`Target="${URL_P122.replace(/&/g, '&amp;')}"`) && /<w:hyperlink [^>]*r:id=/.test(docR) && textoW.indexOf('FUENTES Y AVISOS') > textoW.indexOf('5. Respuesta correcta')
        && ['edición del ciclo 2023-2024', 'p. 122', 'el dato del reactivo 4 aparece en esta fuente', 'Conviene verificar una afirmación del reactivo 4'].every((f) => textoW.includes(f)),
      '22f. Word: el mismo anexo después de la clave, con el enlace directo clicable')
    // Unidades en Word: cada renglón de un reactivo (salvo el último) se mantiene con el siguiente.
    const parrafos = docR.split('</w:p>')
    const conTexto = (f: string) => parrafos.find((x) => x.replace(/<[^>]+>/g, '').includes(f)) ?? ''
    verificar(/<w:keepNext\/>/.test(conTexto('1. ¿Cuáles son los dos')) && /<w:keepNext\/>/.test(conTexto('d) Oxígeno y vapor de agua')) && /<w:keepLines\/>/.test(conTexto('d) Oxígeno y vapor de agua'))
        && /<w:keepNext\/>/.test(conTexto('4. Respuesta correcta')) && (docR.match(/<w:pageBreakBefore\/>/g) ?? []).length === 1,
      '22g. Word: cada reactivo y cada entrada de la clave se mantienen juntos (keepNext/keepLines); la clave conserva su página propia')
    const partes = await Promise.all(Object.keys(zipR.files).filter((n) => /^word\/header\d*\.xml$/.test(n)).map((n) => zipR.file(n)!.async('string')))
    const encs = partes.map((x) => x.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' '))
    verificar(/<w:titlePg\/>/.test(docR) && encs.some((t) => t.includes('Docente: Docente de prueba') && t.includes('Grado: 5°')) && encs.some((t) => !t.includes('Docente:') && t.includes('Escuela de prueba · 5°'))
        && !encs.some((t) => /Grupo:\s*$|Grupo: ·/.test(t)) && pdf[0].texto.includes('Docente: Docente de prueba') && !pdf[1].texto.includes('Docente:') && pdf[1].texto.includes('Escuela de prueba · 5°') && pdf.every((p, i) => p.texto.includes(`Página ${i + 1} de ${pdf.length}`)),
      '22h. Encabezado unificado en Word y PDF: completo solo en la primera página, compacto en las demás, pie numerado; sin rótulos vacíos')
    verificar(anexoDocente(null) === null && anexoDocente({ fuentes: [], residuales: [] }) === null && !(await zipR.file('word/document.xml')!.async('string')).includes('Puedes pedirme')
        && !(await JSZip.loadAsync(await generarWordBuffer(R32, PERFIL_R32, null)).then((z) => z.file('word/document.xml')!.async('string'))).includes('FUENTES Y AVISOS'),
      '22i. Sin procedencia canónica no se inventa ningún anexo; el texto del material no cambia')
  }

  // ============================================================
  // 23. Refinamiento editorial general (sin reglas por examen): distribución
  //     vertical, datos del alumno, anexo en planeaciones, versión editorial y
  //     criterio estático de contenido.
  // ============================================================
  {
    const R32 = readFileSync(join(RAIZ, 'scripts/fixtures/estructura/r32-t1-examen-fotosintesis-5-clave.txt'), 'utf8')
    const PROC = JSON.parse(readFileSync(join(RAIZ, 'scripts/fixtures/estructura/r32-t1-procedencia.json'), 'utf8'))
    const anexo = anexoDocente({ fuentes: PROC.fuentesConfirmadas, residuales: PROC.residuales, calidad: { revision: 'no_realizada' } })
    const PERFIL_5 = { nombre: 'Docente de prueba', escuela: 'Escuela de prueba', grado: '5°', grupo: '' }
    const PERFIL_5B = { ...PERFIL_5, grupo: 'B' }
    const textos = async (buffer: Buffer) => {
      const doc = await getDocument({ data: new Uint8Array(buffer), useSystemFonts: false, verbosity: 0 }).promise
      const r: { texto: string; enlaces: string[] }[] = []
      for (let i = 1; i <= doc.numPages; i++) { const pg = await doc.getPage(i); r.push({ texto: (await pg.getTextContent()).items.map((it) => ('str' in it ? it.str : '')).join(''), enlaces: (await pg.getAnnotations()).map((x: { url?: string }) => x.url ?? '').filter(Boolean) }) }
      return r
    }
    const pdf = await textos(await generarPdfBuffer(R32, PERFIL_5, null, { anexo }))
    verificar(pdf[0].texto.includes('3. ¿Cuál de los siguientes es un producto') && pdf[0].texto.includes('d) Glucosa') && pdf.length === 3, '23a. Distribución vertical: con interlineado tipográfico en las unidades y datos compactos, el reactivo 3 completo cabe en la primera página (sin reducir la letra ni agregar páginas)')
    const titulos = ['PROPÓSITO', 'INSTRUCCIONES', 'REACTIVOS', 'PUNTAJE', 'CLAVE DE RESPUESTAS']
    verificar(titulos.every((t) => { const p = pdf.find((x) => x.texto.includes(t)); return !!p && !p.texto.trimEnd().replace(/(Examen)?Página \d+ de \d+$/, '').trimEnd().endsWith(t) }), '23b. Ningún título de sección queda solo al pie de una página')
    const unaVez = (t: string, f: string) => t.split(f).length === 2
    const todo = pdf.map((p) => p.texto).join('')
    verificar(unaVez(todo, 'Nombre del alumno:') && unaVez(todo, 'Grupo: ____') && unaVez(todo, 'Fecha: _') && pdf[0].texto.indexOf('Nombre del alumno:') < pdf[0].texto.indexOf('Fase: Fase 5'), '23c. PDF: espacio para el nombre del alumno bajo el título; «Grupo» en blanco porque el grado canónico (5.º) no trae grupo; la «Fecha» del material no se duplica')
    const conGrupo = (await textos(await generarPdfBuffer(R32, PERFIL_5B, null))).map((p) => p.texto).join('')
    const sinFecha = (await textos(await generarPdfBuffer(R32.replace(/^Fecha:.*\n/m, ''), PERFIL_5B, null))).map((p) => p.texto).join('')
    const citatorio = (await textos(await generarPdfBuffer('CITATORIO\nSe solicita su presencia el lunes.', PERFIL_5, null))).map((p) => p.texto).join('')
    verificar(unaVez(conGrupo, 'Nombre del alumno:') && !conGrupo.includes('Grupo: ____') && conGrupo.includes('Grupo: B') && sinFecha.includes('Fecha: ____') && !citatorio.includes('Nombre del alumno'), '23d. Con grupo conocido no se pide (ya está en el encabezado); sin «Fecha» en el material se agrega; un documento que no responde el alumno no lleva estos campos')
    const docx = await (await JSZip.loadAsync(await generarWordBuffer(R32, PERFIL_5, null, { anexo }))).file('word/document.xml')!.async('string')
    const tw = docx.replace(/<\/w:p>/g, '\n').replace(/<[^>]+>/g, '')
    verificar(unaVez(tw, 'Nombre del alumno:') && unaVez(tw, 'Fecha: _') && tw.indexOf('Nombre del alumno:') < tw.indexOf('Fase: Fase 5') && /<w:keepNext\/>[^]*?REACTIVOS/.test(docx.slice(docx.indexOf('REACTIVOS') - 400, docx.indexOf('REACTIVOS') + 20)), '23e. Word: los mismos campos del alumno y títulos de sección unidos a lo que les sigue (keepNext)')
    verificar(todo.includes('No pude completar la revisión conceptual automática') && tw.includes('No pude completar la revisión conceptual automática'), '23f. Avisos de calidad en el anexo de Word y PDF (misma lectura que el Chat)')
    const PLAN = TEXTO_PLANEACION
    const planPdf = await textos(await generarPdfBuffer(PLAN, PERFIL_FALSO, null, { anexo }))
    const planDoc = await JSZip.loadAsync(await generarWordBuffer(PLAN, PERFIL_FALSO, null, { anexo }))
    const planXml = await planDoc.file('word/document.xml')!.async('string')
    const planRels = await planDoc.file('word/_rels/document.xml.rels')!.async('string')
    const URL_P = PROC.fuentesConfirmadas[0].url as string
    verificar(planPdf.map((p) => p.texto).join('').includes('el dato del reactivo 4 aparece en esta fuente') && planPdf.flatMap((p) => p.enlaces).includes(URL_P) && planRels.includes(URL_P) && planXml.includes('FUENTES Y AVISOS') && !planPdf.map((p) => p.texto).join('').includes('Nombre del alumno'), '23g. Planeación con procedencia canónica: el mismo anexo de fuentes y avisos, con enlace clicable, en su motor editorial (Word y PDF)')
    const ve = await import('../lib/documentGen/versionEditorial')
    const ruta = `doc/${1798316927326}-${ve.nombreConVersionEditorial('EXAMEN.pdf')}`
    const herr = readFileSync(join(RAIZ, 'lib/documentGen/herramientas.ts'), 'utf8')
    const ruta2 = readFileSync(join(RAIZ, 'app/api/chat/route.ts'), 'utf8')
    verificar(ve.formatoEditorialVigente(ruta) && !ve.formatoEditorialVigente('doc/1798316927326-EXAMEN.pdf') && ve.versionEditorialDeRuta('doc/1-e2-EXAMEN.pdf') === 2 && !ve.formatoEditorialVigente('doc/1-e2-EXAMEN.pdf')
        && /rutaArchivo\(userId, nombreConVersionEditorial\(nombre\)\)/.test(herr) && /formatoEditorialVigente\(enlacesPrevios\.ruta\)/.test(ruta2),
      '23h. Versión editorial: un archivo con formato anterior (o sin versión) no se reutiliza y se regenera del mismo contenido, sin IA; los anteriores se conservan')
    verificar(/procedencia = \{ fuentes: fuentesDelTurno\.filter\(conEvidencia\), residuales: consolidadoDocumento\.residuales \?\? \[\], calidad: calidadDelTurno\(/.test(ruta2), '23i. Documento pedido directamente como archivo: fuentes, residuales y calidad del turno en su anexo')
    const { CRITERIOS_CALIDAD } = await import('../lib/verificacion/criterios')
    const contenido = CRITERIOS_CALIDAD.find((c) => c.id === 'contenido')!.texto
    verificar(/respalda su origen, no su exactitud científica/.test(contenido) && /evita cifras, porcentajes o fechas discutibles/.test(contenido) && !/fotos[ií]ntesis|ox[ií]geno|alga/i.test(contenido), '23j. Criterio estático de contenido: precisión y relevancia, sin cifras discutibles innecesarias; respaldo textual ≠ exactitud científica; sin reglas por tema')
  }

  // ============================================================
  // 24. Actividad real de las 14:27 (R35, sin generación nueva): tablas reales,
  //     unidades pedagógicas completas, firma, fechas y títulos de fuentes.
  // ============================================================
  {
    const R35 = readFileSync(join(RAIZ, 'scripts/fixtures/estructura/r35-t1-actividad-estados-agua-4.txt'), 'utf8')
    const PROC = JSON.parse(readFileSync(join(RAIZ, 'scripts/fixtures/estructura/r35-t1-procedencia.json'), 'utf8'))
    const anexo = anexoDocente({ fuentes: PROC.fuentesConfirmadas, calidad: PROC.calidad })
    const PERFIL_4 = { nombre: 'Docente de prueba', escuela: 'Escuela de prueba', grado: '4°', grupo: '', municipio: 'Hermosillo', estado: 'Sonora' }
    const { tablasDelTexto } = await import('../lib/documentGen/parseContenido')
    const t1 = tablasDelTexto(R35)
    const md = tablasDelTexto('Texto\n| Concepto | Ejemplo |\n|---|---|\n| Sólido | |\n| Líquido | agua |\nFin')
    const aisladas = tablasDelTexto('Elige: sólido | líquido | gaseoso\n\nOtra línea | con barra\n\na) uno | b) dos')
    verificar(t1.length === 1 && t1[0].filas.length === 4 && t1[0].filas.every((f) => f.length === 3) && t1[0].filas[1].join('|') === 'Sólido||' && md.length === 1 && md[0].filas.length === 3 && md[0].filas[1].join('|') === 'Sólido|' && aisladas.length === 0,
      '24a. Lector de tablas compartido: con o sin separador Markdown, con o sin bordes y con celdas vacías; un renglón aislado con barras no es tabla')
    const doc = await getDocument({ data: new Uint8Array(await generarPdfBuffer(R35, PERFIL_4, null, { anexo })), useSystemFonts: false, verbosity: 0 }).promise
    const paginas: { items: { str: string; x: number; y: number }[]; texto: string; rect: number }[] = []
    for (let i = 1; i <= doc.numPages; i++) {
      const pg = await doc.getPage(i)
      const items = (await pg.getTextContent()).items.filter((it) => 'str' in it && it.str).map((it) => ({ str: (it as { str: string }).str, x: (it as { transform: number[] }).transform[4], y: (it as { transform: number[] }).transform[5] }))
      const ops = await pg.getOperatorList()
      paginas.push({ items, texto: items.map((x) => x.str).join(''), rect: ops.fnArray.filter((f: number) => f === OPS.constructPath).length })
    }
    const fila = (t: string) => paginas[0].items.find((x) => x.str === t)
    const enc = ['Estado del agua', 'Característica principal', 'Ejemplo en la naturaleza'].map(fila)
    verificar(enc.every(Boolean) && new Set(enc.map((x) => Math.round(x!.y))).size === 1 && enc[0]!.x < enc[1]!.x && enc[1]!.x < enc[2]!.x && fila('Sólido')!.y < enc[0]!.y && !paginas.map((p) => p.texto).join('').includes('|') && paginas[0].rect >= 12,
      '24b. PDF: tabla real (encabezado en una fila con columnas proporcionadas, celdas dibujadas, sin barras de texto)')
    const ejercicios = [/^1\. Completa/, /^2\. Observa/, /^3\. Los estados/, /^4\. El agua fluye/, /^5\. Relaciona/]
    const ultimos = ['Gaseoso', 'c) El vapor de agua', 'Estado gaseoso:', 'Si sube mucho:', '( ) El vapor de agua']
    const pag = (f: (t: string) => boolean) => paginas.findIndex((p) => p.items.some((x) => f(x.str)))
    verificar(ejercicios.every((e, k) => pag((t) => e.test(t)) === pag((t) => t.startsWith(ultimos[k]))) && paginas.length === 2,
      '24c. PDF: cada ejercicio (tabla, incisos, renglones de respuesta y relación de columnas) completo en una página; sin página residual')
    const todo = paginas.map((p) => p.texto).join('')
    verificar(!todo.includes('Docente de grupo') && !todo.includes('Fecha: 27 de') && !/Fecha: \d/.test(todo) && todo.split('Fecha: _').length === 2 && todo.includes('Hermosillo, Sonora'),
      '24d. Material del alumno: sin firma automática del docente y sin la fecha de generación impresa (solo la fecha que completa el alumno); el lugar se conserva')
    const oficio = await getDocument({ data: new Uint8Array(await generarPdfBuffer(`📢 AVISO\n\n${'Texto del aviso para las familias del grupo. '.repeat(118)}\n\nGracias.`, PERFIL_4, null)), useSystemFonts: false, verbosity: 0 }).promise
    const textosOficio: string[] = []
    for (let i = 1; i <= oficio.numPages; i++) textosOficio.push((await (await oficio.getPage(i)).getTextContent()).items.map((it) => ('str' in it ? it.str : '')).join(''))
    const conFirma = textosOficio.findIndex((t) => t.includes('Docente de grupo'))
    verificar(conFirma >= 0 && textosOficio[conFirma].includes('______________________________') && textosOficio[conFirma].includes('Docente de prueba') && textosOficio.some((t) => /Fecha: \d/.test(t)),
      '24e. Documento administrativo: conserva firma (línea, nombre y cargo en la misma página) y su fecha de generación')
    const zip = await JSZip.loadAsync(await generarWordBuffer(R35, PERFIL_4, null, { anexo }))
    const xml = await zip.file('word/document.xml')!.async('string')
    const tabla = xml.slice(xml.indexOf('<w:tbl>'), xml.indexOf('</w:tbl>'))
    const encabezados = (await Promise.all(Object.keys(zip.files).filter((n) => /^word\/header\d*\.xml$/.test(n)).map((n) => zip.file(n)!.async('string')))).join(' ')
    verificar((tabla.match(/<w:tr>/g) ?? []).length === 4 && (tabla.match(/<w:gridCol /g) ?? []).length === 3 && /<w:tblHeader\/>/.test(tabla) && /<w:cantSplit\/>/.test(tabla) && /w:hRule="atLeast"/.test(tabla) && tabla.includes('Característica principal') && !xml.replace(/<[^>]+>/g, '').includes('Estado del agua | '),
      '24f. Word: tabla nativa editable (4 renglones × 3 columnas, encabezado repetible, renglones que no se parten, altura para responder)')
    const parr = xml.split('</w:p>')
    const junto = (f: string) => /<w:keepNext\/>/.test(parr.find((x) => x.replace(/<[^>]+>/g, '').includes(f)) ?? '')
    verificar(['4. El agua fluye', '¿Qué crees que pasaría', '3. Los estados del agua', 'Estado sólido:', 'Procesos:', 'Descripciones:'].every(junto) && !/Fecha: \d/.test(encabezados.replace(/<[^>]+>/g, '')) && !xml.includes('Docente de grupo'),
      '24g. Word: ejercicios abiertos completos (keepNext hasta su último renglón), sin fecha de generación ni firma automática en el material del alumno')
    const { fuentesConEnlace } = await import('../lib/asistente/fuentesConfirmadas')
    const titulos = fuentesConEnlace(PROC.fuentesConfirmadas).map((e) => e.titulo)
    verificar(titulos.some((t) => t.startsWith('Programa de Estudio para la Educación Primaria: Programa Sintético de la Fase 4 — ')) && !titulos.some((t) => /^Programa de —/.test(t)) && PROC.fuentesConfirmadas[1].titulo.startsWith('Programa de —'),
      '24h. Título incompleto guardado («Programa de»): se presenta con el título oficial del catálogo canónico (mismo URL), sin reescribir el dato')
    const { citasTextuales, citaEnFuente } = await import('../lib/acervo/citas')
    const PDA = 'Describe y representa los cambios físicos del ciclo del agua: evaporación, condensación, solidificación, y su relación con la variación de la temperatura.'
    const proposito = R35.split('\n').find((l) => l.includes('PDA del Programa'))!
    const fragmento = `utilizan en su comunidad para medir la masa y la longitud. ${PDA} Indaga y describe los cambios de estado físico`
    verificar(citasTextuales(proposito).length === 1 && citaEnFuente(citasTextuales(proposito)[0], fragmento) && !citaEnFuente(citasTextuales(proposito)[0], 'Describe los cambios del agua y su temperatura.') && citasTextuales('Se dice "hola" aquí.').length === 0,
      '24i. Cita textual oficial: cuenta como dato localizado solo si aparece literalmente en el texto de la fuente (el PDA citado sí está en el Programa Sintético de la Fase 4)')
    const { CRITERIOS_CALIDAD } = await import('../lib/verificacion/criterios')
    const ve = await import('../lib/documentGen/versionEditorial')
    verificar(/No cites textualmente \(entre comillas\) un PDA/.test(CRITERIOS_CALIDAD.find((c) => c.id === 'contenido')!.texto) && ve.VERSION_EDITORIAL === 4 && !ve.formatoEditorialVigente('d/1798406906496-e3-ACTIVIDAD.docx'),
      '24j. Criterio estático contra citas oficiales sin evidencia; versión editorial 4: los archivos e3 de las 14:22–14:29 se regenerarán bajo demanda')
  }

  console.log('')
  if (fallos > 0) {
    console.error(`${fallos} prueba(s) fallaron.`)
    process.exit(1)
  } else {
    console.log('Todas las pruebas pasaron.')
  }
}

main()
