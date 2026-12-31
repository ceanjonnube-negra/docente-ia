// scripts/verificar-encabezado-documentos-grupo.ts
//
// Encabezado de documentos académicos de un grupo (lista de alumnos,
// planeación aprobada, hoja de evaluación y sus vistas previas): grado y
// grupo salen del grupo validado (perfilConGrupoAcademico), nunca de
// perfiles_docentes; el resto del perfil se conserva. Documentos sin grupo
// académico: el perfil sin cambios. Las conversiones del Chat (convertir y
// documento combinado) usan el grupo efectivo de la sesión; sin grupo
// confirmado, grado y grupo vacíos. Genera Word, PDF, PowerPoint y Excel
// REALES con los generadores de la app y lee su texto; sin red, sin
// Supabase, sin IA.
//
// Se ejecuta con `npx tsx scripts/verificar-encabezado-documentos-grupo.ts`.

import { readFileSync } from 'node:fs'
import { inflateSync } from 'node:zlib'
import JSZip from 'jszip'
import { PDFDocument, PDFArray, PDFName, PDFRawStream, type PDFStream } from 'pdf-lib'
import { perfilConGrupoAcademico, prepararEncabezado } from '../lib/documentGen/encabezadoDocumento'
import { contextoDeDestino, declararGradoDelMaterial, grupoDelMaterial } from '../lib/acervo/evidencia'
import { generarWordBuffer } from '../lib/documentGen/generarWordServidor'
import { generarPdfBuffer } from '../lib/documentGen/generarPdfServidor'
import { generarHojaSeguimientoPdfBuffer } from '../lib/documentGen/generarHojaSeguimientoPdf'
import { generarPptxBuffer } from '../lib/documentGen/generarPptxServidor'
import { generarXlsxBuffer } from '../lib/documentGen/generarXlsxServidor'
import { construirTextoListaAlumnos } from '../lib/motorContexto'

let fallos = 0
function verificar(condicion: boolean, mensaje: string) {
  if (condicion) {
    console.log(`✓ ${mensaje}`)
  } else {
    console.error(`✗ ${mensaje}`)
    fallos++
  }
}

// El perfil dice "4° A"; los grupos reales son A y B.
const PERFIL = Object.freeze({ id: 'doc', escuela: 'Escuela Ficticia Benito Juárez', nombre: 'Docente Ficticio', grado: '4°', grupo: 'A', municipio: 'Mexicali', estado: 'Baja California' })
const GRUPO_A = { grado: '4', grupo: 'A' }
const GRUPO_B = { grado: '4', grupo: 'B' }

async function textoWord(buffer: Buffer): Promise<string> {
  // El encabezado institucional vive en word/header*.xml (sección de
  // encabezado de docx), el cuerpo en word/document.xml.
  const zip = await JSZip.loadAsync(buffer)
  const partes = Object.keys(zip.files).filter((n) => /^word\/(document|header\d*)\.xml$/.test(n))
  const xml = (await Promise.all(partes.map((n) => zip.file(n)!.async('string')))).join(' ')
  return xml.replace(/<w:tab\/>/g, ' ').replace(/<\/w:p>/g, ' ').replace(/<[^>]+>/g, '').replace(/&amp;/g, '&')
}
async function textoPdf(buffer: Buffer): Promise<string> {
  const doc = await PDFDocument.load(buffer)
  const partes: string[] = []
  for (const p of doc.getPages()) {
    const c = p.node.Contents()
    const flujos = (c instanceof PDFArray ? c.asArray().map((r) => doc.context.lookup(r)) : [c]) as PDFStream[]
    for (const f of flujos) {
      const crudo = (f as PDFRawStream).contents
      const contenido = Buffer.from(f.dict.get(PDFName.of('Filter')) ? inflateSync(crudo) : crudo).toString('latin1')
      for (const m of contenido.matchAll(/<([0-9A-Fa-f]*)> Tj/g)) partes.push(Buffer.from(m[1], 'hex').toString('latin1'))
    }
  }
  return partes.join(' ')
}
// PowerPoint (ppt/slides/*.xml) y Excel (xl/**/*.xml): mismo lector ZIP.
async function textoZip(buffer: Buffer, partes: RegExp): Promise<string> {
  const zip = await JSZip.loadAsync(buffer)
  const nombres = Object.keys(zip.files).filter((n) => partes.test(n))
  const xml = (await Promise.all(nombres.map((n) => zip.file(n)!.async('string')))).join(' ')
  return xml.replace(/<\/a:p>/g, ' ').replace(/<[^>]+>/g, ' ').replace(/&amp;/g, '&')
}
const textoPptx = (b: Buffer) => textoZip(b, /^ppt\/slides\/slide\d+\.xml$/)
const textoXlsx = (b: Buffer) => textoZip(b, /^xl\/(sharedStrings|worksheets\/sheet\d+)\.xml$/)
const sinEspacios = (t: string) => t.replace(/\s+/g, ' ')
// Encabezado institucional unificado (lineasDelEncabezado): «Grado: 4°   ·   Grupo: B».
const tieneGrupo = (t: string, grado: string, grupo: string) => new RegExp(`Grado: ${grado}(?: +| +· +)Grupo: ${grupo}(\\s|$)`).test(sinEspacios(t))

const ALUMNOS_A = [{ alumno_id: 'a1', nombre_completo: 'Ana Grupo A', numero_lista: 1 }]
const ALUMNOS_B = [{ alumno_id: 'b1', nombre_completo: 'Beto Grupo B', numero_lista: 1 }]
const PLANEACION = '📋 PLANEACIÓN DIDÁCTICA\n\nProyecto: Leyendas de mi comunidad\n\nPropósito: que los alumnos investiguen leyendas.\n\nSecuencia didáctica\nDía 1: introducción.\nDía 2: investigación.'

async function main() {
  // 1. Función pura.
  const pB = perfilConGrupoAcademico(PERFIL, GRUPO_B)
  verificar(pB.grado === '4°' && pB.grupo === 'B', '1a. Grupo validado B → grado 4° y grupo B (no el "A" del perfil)')
  verificar(pB.escuela === PERFIL.escuela && pB.nombre === PERFIL.nombre && pB.municipio === PERFIL.municipio && pB.estado === PERFIL.estado, '1b. Se conservan escuela, docente, municipio y estado del perfil')
  verificar(PERFIL.grupo === 'A' && pB !== PERFIL, '1c. El perfil original no se modifica (copia)')
  verificar(perfilConGrupoAcademico(PERFIL, null) === PERFIL, '1d. Documento sin grupo académico: el mismo perfil, sin cambios')
  verificar(perfilConGrupoAcademico(PERFIL, { grado: '5°', grupo: 'C' }).grado === '5°', '1e. Grado que ya trae "°": no se duplica')
  const incompletoLetra = perfilConGrupoAcademico(PERFIL, { grado: '3', grupo: null })
  const incompletoGrado = perfilConGrupoAcademico(PERFIL, { grado: null, grupo: 'B' })
  const vacio = perfilConGrupoAcademico(PERFIL, { grado: null, grupo: null })
  verificar(incompletoLetra.grado === '3°' && incompletoLetra.grupo === '', '1f. Grupo sin letra: letra vacía, nunca la "A" del perfil')
  verificar(incompletoGrado.grado === '' && incompletoGrado.grupo === 'B', '1g. Grupo sin grado: grado vacío, nunca el "4°" del perfil')
  verificar(vacio.grado === '' && vacio.grupo === '' && vacio.escuela === PERFIL.escuela, '1h. Grupo sin grado ni letra: ambos vacíos; el resto del perfil intacto')
  verificar(prepararEncabezado(pB, 'America/Mexico_City').grupo === 'B', '1i. prepararEncabezado (sin cambios) lee el grupo efectivo')

  // 2. Lista de alumnos A y B, Word y PDF reales: aislamiento entre grupos.
  for (const [nombre, grupo, alumnos, otra] of [['A', GRUPO_A, ALUMNOS_A, 'B'], ['B', GRUPO_B, ALUMNOS_B, 'A']] as const) {
    const texto = construirTextoListaAlumnos([...alumnos], `${grupo.grado}°`, grupo.grupo)
    const perfil = perfilConGrupoAcademico(PERFIL, grupo)
    const word = await textoWord(await generarWordBuffer(texto, perfil, 'America/Mexico_City'))
    const pdf = await textoPdf(await generarPdfBuffer(texto, perfil, 'America/Mexico_City'))
    verificar(tieneGrupo(word, '4°', nombre) && !tieneGrupo(word, '4°', otra), `2. Lista ${nombre} en Word: encabezado "Grado: 4° Grupo: ${nombre}", nunca ${otra}`)
    verificar(tieneGrupo(pdf, '4°', nombre) && !tieneGrupo(pdf, '4°', otra), `2. Lista ${nombre} en PDF: encabezado "Grado: 4° Grupo: ${nombre}", nunca ${otra}`)
    verificar(word.includes(PERFIL.escuela) && pdf.includes(PERFIL.escuela), `2. Lista ${nombre}: conserva la escuela del perfil`)
  }

  // 3. Planeación aprobada del grupo B, Word y PDF reales.
  const perfilB = perfilConGrupoAcademico(PERFIL, GRUPO_B)
  const wordPl = await textoWord(await generarWordBuffer(PLANEACION, perfilB, null))
  const pdfPl = await textoPdf(await generarPdfBuffer(PLANEACION, perfilB, null))
  verificar(tieneGrupo(wordPl, '4°', 'B') && !tieneGrupo(wordPl, '4°', 'A'), '3. Planeación B en Word: "Grado: 4° Grupo: B"')
  verificar(tieneGrupo(pdfPl, '4°', 'B') && !tieneGrupo(pdfPl, '4°', 'A'), '3. Planeación B en PDF: "Grado: 4° Grupo: B"')

  // 4. Hoja de evaluación del grupo B (PDF real del generador de hojas).
  const hojaB = await textoPdf(await generarHojaSeguimientoPdfBuffer(
    { nombreProyecto: 'Leyendas', camposFormativos: ['Lenguajes'], trimestreNombre: null, fechaInicio: '2026-11-16', fechaFin: '2026-11-27', identificadorVisible: 'SG-PRUE', indicadores: [{ indicador_especifico: 'Narra una leyenda', aspecto_general: 'logro_aprendizaje' }], alumnos: [{ nombre: 'Beto Grupo B', posicion: 1 }] },
    perfilB, null))
  verificar(tieneGrupo(hojaB, '4°', 'B') && !tieneGrupo(hojaB, '4°', 'A') && hojaB.includes('SG-PRUE'), '4. Hoja de evaluación B: "Grado: 4° Grupo: B" y su código SG intacto')

  // 5. Grupo con datos incompletos y documento general sin grupo.
  const pdfIncompleto = await textoPdf(await generarPdfBuffer(PLANEACION, perfilConGrupoAcademico(PERFIL, { grado: '4', grupo: null }), null))
  verificar(/Grado: 4°(\s|$)/.test(sinEspacios(pdfIncompleto)) && !/Grupo:/.test(pdfIncompleto) && !tieneGrupo(pdfIncompleto, '4°', 'A'), '5a. Grupo sin letra: sin rótulo «Grupo:» vacío, nunca la "A" del perfil')
  const pdfGeneral = await textoPdf(await generarPdfBuffer('Oficio de prueba\n\nTexto del oficio.', perfilConGrupoAcademico(PERFIL, null), null))
  verificar(tieneGrupo(pdfGeneral, '4°', 'A'), '5b. Documento general sin grupo: encabezado del perfil, igual que antes')

  // 7. Conversión del Chat en los 4 formatos: perfil 4° A, grupo efectivo 4 B.
  const OFICIO = 'OFICIO DE PRUEBA\n\nSección 1\nTexto del oficio.\n\nSección 2\nMás texto.'
  const lectores = { Word: [generarWordBuffer, textoWord], PDF: [generarPdfBuffer, textoPdf], PowerPoint: [generarPptxBuffer, textoPptx], Excel: [generarXlsxBuffer, textoXlsx] } as const
  for (const [formato, [generar, leer]] of Object.entries(lectores)) {
    const conGrupo = sinEspacios(await leer(await generar(OFICIO, perfilConGrupoAcademico(PERFIL, GRUPO_B), null)))
    const conB = formato === 'Word' || formato === 'PDF' ? tieneGrupo(conGrupo, '4°', 'B') : /Grado 4° Grupo B(\s|$)/.test(conGrupo)
    const conA = /Grupo:? A(\s|$)/.test(conGrupo)
    verificar(conGrupo.trim().length > 0 && conB && !conA, `7a. ${formato}: grado 4° y grupo B del grupo efectivo, nunca la "A" del perfil`)
    verificar(!conGrupo.includes('°°'), `7b. ${formato}: sin grado duplicado ("4°°")`)
    verificar(conGrupo.includes(PERFIL.escuela), `7c. ${formato}: conserva la escuela del perfil`)
    // Sin grupo confirmado: el documento se genera, sin grado ni grupo del perfil.
    const sinGrupo = sinEspacios(await leer(await generar(OFICIO, perfilConGrupoAcademico(PERFIL, { grado: null, grupo: null }), null)))
    verificar(sinGrupo.trim().length > 0 && !sinGrupo.includes('4°') && !/Grupo:? A(\s|$)/.test(sinGrupo) && sinGrupo.includes(PERFIL.escuela), `7d. ${formato} sin grupo confirmado: se genera, sin el grado ni el grupo del perfil, con la escuela`)
  }
  // PowerPoint y Excel: escuela y docente solo con datos reales del perfil.
  const SIN_DATOS_INSTITUCIONALES = { ...PERFIL, escuela: null, nombre: null }
  for (const [formato, [generar, leer]] of [['PowerPoint', lectores.PowerPoint], ['Excel', lectores.Excel]] as const) {
    const conDatos = sinEspacios(await leer(await generar(OFICIO, perfilConGrupoAcademico(PERFIL, GRUPO_B), null)))
    verificar(conDatos.includes(`Docente: ${PERFIL.nombre}`), `7e. ${formato}: muestra el nombre real del docente`)
    const sinDatos = sinEspacios(await leer(await generar(OFICIO, perfilConGrupoAcademico(SIN_DATOS_INSTITUCIONALES, GRUPO_B), null)))
    verificar(sinDatos.trim().length > 0 && !sinDatos.includes('Escuela') && !sinDatos.includes('Docente: Docente') && /Grado 4° Grupo B(\s|$)/.test(sinDatos) && !sinDatos.includes('°°'), `7f. ${formato} sin escuela ni nombre: sin textos genéricos ("Escuela", "Docente: Docente"), con grado y grupo correctos`)
  }

  // 6. Integración en los recorridos (estructura del código).
  const ruta = readFileSync('app/api/chat/route.ts', 'utf8')
  verificar(/ejecutarHerramientaDocumento\(tipoHerramientaSolicitado, textoLista, perfilConGrupoAcademico\(perfilLista, sesion\.grupo_activo_datos \?\? \{ grado: null, grupo: null \}\)/.test(ruta), '6a. Lista en Word/PDF: grupo efectivo de la sesión (incompleto → vacío, nunca el perfil)')
  // Convertir, entregar el referente y el combinado: el perfil documental (perfilConGrupoAcademico de la identidad del documento).
  verificar((ruta.match(/ejecutarHerramientaDocumento\((?:tipoHerramientaSolicitado, documentoTexto|formato, textoEntrega|tipoCaso3, texto), perfil,/g) ?? []).length === 3 && (ruta.match(/const perfil = perfilConGrupoAcademico\(perfilDocente, encabezadoDeIdentidad\(/g) ?? []).length === 3, '6b. Convertir y combinado generan con el perfil documental')
  verificar(/const perfil = perfilConGrupoAcademico\(perfilDocente, encabezadoDeIdentidad\(identidadHistorica\(null, documentoTexto\)\)\)/.test(ruta), '6b1. Convertir contenido sin documento canónico: solo lo que su encabezado declara explícitamente (nunca el grupo activo ni el perfil; identidad académica, 20261231000005)')
  verificar(/const perfil = perfilConGrupoAcademico\(perfilDocente, encabezadoDeIdentidad\(identidadAcademicaDelTurno \?\? identidadHistorica\(null, texto\)\)\)/.test(ruta) && /perfilConGrupoAcademico\(perfilDocente, encabezadoDeIdentidad\(await identidadDelReferente\(\)\)\)/.test(ruta), '6b2. Documento combinado y entrega del referente: la identidad académica del documento (nunca el grupo activo)')
  verificar(!/ejecutarHerramientaDocumento\(tipoHerramientaSolicitado, \w+, perfil(Docente|Lista),/.test(ruta), '6b3. Ningún documento del Chat se genera con el perfil sin resolver el grupo')
  verificar(/conversacionId: conversacionIdSolicitada, turnoId: identidadTurno\.turnoId/.test(ruta) && !/gradoDestino/.test(ruta) && /const datosDocumento = \{ texto: textoCompleto, zonaHoraria: zonaHoraria \?\? null, \.\.\./.test(ruta), '6c. El enlace de vista previa lleva la referencia al turno del borrador, nunca un grupo o grado (identidad académica, 20261231000005)')
  const aprobar = readFileSync('lib/planeacion/aprobarBorrador.ts', 'utf8')
  verificar(/const perfil = perfilConGrupoAcademico\(perfilDocente, sesion\.grupo_activo_datos \?\? \{ grado: null, grupo: null \}\)/.test(aprobar) && /ejecutarHerramientaDocumento\('word', textoCompleto, perfil,/.test(aprobar) && /ejecutarHerramientaDocumento\('pdf', textoCompleto, perfil,/.test(aprobar), '6d. Aprobación: hoja, Word y PDF con el grupo de la sesión')
  const hoja = readFileSync('app/api/proyectos-seguimiento/[id]/hoja/route.ts', 'utf8')
  verificar(/confirmado_en, grupos\(grado, grupo\)'/.test(hoja) && /perfilConGrupoAcademico\(perfilDocente, grupoProyecto \?\? \{ grado: null, grupo: null \}\)/.test(hoja), '6e. POST /hoja: grupo del proyecto, en la misma consulta del proyecto')
  const vpHoja = readFileSync('app/api/planeaciones/vista-previa-hoja/route.ts', 'utf8')
  verificar(/select\('id, docente_id, grado, grupo'\)/.test(vpHoja) && /perfilConGrupoAcademico\(perfil, \{ grado: grupo\.grado, grupo: grupo\.grupo \}\)/.test(vpHoja), '6f. Vista previa de la hoja: grupo ya verificado, sin consulta adicional')
  for (const f of ['app/api/planeaciones/vista-previa-documento/route.ts', 'app/api/planeaciones/vista-previa-documento-word/route.ts']) {
    const c = readFileSync(f, 'utf8')
    verificar(/identidadDelTurnoPersistido\(supabase, docenteId, turno\.conversacionId, turno\.turnoId\)/.test(c) && /perfilConGrupoAcademico\(perfilDocente, encabezadoDeIdentidad\(identidad\)\)/.test(c) && !/grupoId|gradoDestino\s*=|leerGrupoDelDocente/.test(c.replace(/\/\/.*$/gm, '')), `6g. ${f.split('/').at(-2)}: identidad autoritativa del turno (nunca el grupo del enlace); ajeno → 403, sin guardar → 409`)
  }

  // 8. Contexto canónico del material (grupoDelMaterial): el examen real R31
  // («para 5.º grado», grupo activo 3.º A) declara su grado y los archivos lo
  // respetan sin inventar grupo; los datos institucionales del docente no cambian.
  const R31 = readFileSync('scripts/fixtures/estructura/r31-t1-examen-fotosintesis-formulas-5.txt', 'utf8')
  const A3 = { grado: '3', grupo: 'A' }
  const PERFIL_INST = { ...PERFIL, escuela: 'Escuela Benito Juárez', nombre: 'Mtra. Prueba' }
  const destino = (mensaje: string) => contextoDeDestino({ mensaje, documentoEditado: null, grupo: { nivel: 'primaria', grado: 3, fase: 4 } })
  const r31Grado = declararGradoDelMaterial(R31, destino('Hazme un examen de 5 preguntas de opción múltiple sobre la fotosíntesis para 5.º grado, con fuentes oficiales.'))
  verificar(r31Grado.split('\n')[2] === 'Grado: 5.º' && r31Grado.split('\n').filter((l) => l !== 'Grado: 5.º').join('\n') === R31, '8a. Grado explícito: el material declara «Grado: 5.º» tras la fase y nada más cambia')
  verificar(declararGradoDelMaterial(R31, destino('Hazme un examen sobre la fotosíntesis')) === R31 && declararGradoDelMaterial(r31Grado, destino('para 6.º grado')) === r31Grado, '8b. Sin grado explícito (grupo activo) o con grado ya declarado: el material no cambia')
  const r31GradoGrupo = declararGradoDelMaterial(R31, destino('examen de fotosíntesis para 5.º B'))
  verificar(r31GradoGrupo.split('\n')[2] === 'Grado y grupo: 5.º B', '8c. Grado y grupo explícitos: «Grado y grupo: 5.º B»')
  for (const [formato, gen, leer] of [['Word', generarWordBuffer, textoWord], ['PDF', generarPdfBuffer, textoPdf]] as const) {
    const t5 = sinEspacios(await leer(await gen(r31Grado, perfilConGrupoAcademico(PERFIL_INST, grupoDelMaterial(r31Grado, A3)), null)))
    verificar(/Grado: 5°(\s|$)/.test(t5) && !/Grupo: *[A-Z]/.test(t5) && !tieneGrupo(t5, '5°', 'A') && !tieneGrupo(t5, '3°', 'A') && t5.includes('Escuela Benito Juárez') && t5.includes('Mtra. Prueba'), `8d. ${formato}: grado explícito 5.º con grupo activo 3.º A → «Grado: 5°», sin grupo inventado (solo el espacio en blanco para el alumno); escuela y docente intactos`)
    const t5b = sinEspacios(await leer(await gen(r31GradoGrupo, perfilConGrupoAcademico(PERFIL_INST, grupoDelMaterial(r31GradoGrupo, A3)), null)))
    verificar(tieneGrupo(t5b, '5°', 'B') && !tieneGrupo(t5b, '3°', 'A'), `8e. ${formato}: grado y grupo explícitos → «Grado: 5° Grupo: B»`)
  }
  verificar(JSON.stringify(grupoDelMaterial('📝 EXAMEN\nFase: Fase 4\nTema: x', A3)) === JSON.stringify(A3) && JSON.stringify(grupoDelMaterial('Oficio de prueba\n\nTexto.', A3)) === JSON.stringify(A3), '8f. Sin grado explícito (fase compatible o documento general): el grado y grupo activos, como siempre')
  verificar(JSON.stringify(grupoDelMaterial(declararGradoDelMaterial('📝 EXAMEN\nFase: Fase 4\nTema: x', destino('para 3.º grado')), A3)) === JSON.stringify(A3), '8g. Grado declarado igual al del grupo activo: se conserva su letra')
  verificar(JSON.stringify(grupoDelMaterial(R31, A3)) === JSON.stringify({ grado: null, grupo: null }), '8h. Material anterior sin «Grado:» con fase incompatible (Fase 5 frente a 3.º): sin grado ni grupo, nunca 3.º A')
  // Conversiones, ediciones y ampliaciones: el contexto viaja en el encabezado.
  const ampliado = r31Grado.replace('📋 INSTRUCCIONES', '📋 INSTRUCCIONES\nResponde con lápiz.')
  verificar(JSON.stringify(grupoDelMaterial(ampliado, A3)) === JSON.stringify({ grado: '5', grupo: null }) && JSON.stringify(grupoDelMaterial(r31GradoGrupo, { grado: '5', grupo: 'C' })) === JSON.stringify({ grado: '5', grupo: 'B' }), '8i. Ediciones y conversiones conservan el contexto declarado, aunque cambie el grupo activo')
  verificar(PERFIL.grado === '4°' && PERFIL.grupo === 'A' && A3.grado === '3' && A3.grupo === 'A', '8j. El perfil y el grupo activo no se modifican')

  if (fallos > 0) {
    console.error(`${fallos} prueba(s) fallaron.`)
    process.exit(1)
  } else {
    console.log('Todas las pruebas pasaron.')
    process.exit(0)
  }
}

main()
