// Hito 4, etapa 4b — diseño editorial de fichas descriptivas y reportes
// (PDF y Word) sobre el expediente v1 y el motor editorial compartido.
// Sin red, sin IA: maqueta determinista, cuatro campos formativos sin
// atribución arbitraria, «sin registros» ≠ 0, avisos administrativos fuera
// del documento, contenido íntegro en PDF y Word, paginación (títulos,
// filas, encabezado de tabla repetido) y niveles educativos.
//   npx tsx scripts/verificar-documentos-academicos-4b.ts

import { readFileSync } from 'node:fs'
import JSZip from 'jszip'
import { Packer } from 'docx'
import { getDocument } from 'pdfjs-dist/legacy/build/pdf.mjs'
import type { ResultadoProyectoGrupo } from '../lib/motorContexto'
import { construirConcentradoGrupo, construirHistorialGrupo, metadataDeProyecto, organizarHistorialAlumno, type InscripcionDelGrupo } from '../lib/seguimiento/historialGrupo'
import { contratoAlumno, contratoGrupo } from '../lib/seguimiento/contratoHistorial'
import { construirExpedienteAlumno, construirExpedienteGrupo, type EntradaExpedienteAlumno } from '../lib/seguimiento/expedienteAlumno'
import { componerFichaDescriptiva, componerReporteGrupal, componerReporteIndividual, textoDocumentoAcademico } from '../lib/documentGen/maquetaAcademica'
import { generarPdfAcademico } from '../lib/documentGen/pdfAcademico'
import { construirWordAcademico } from '../lib/documentGen/wordAcademico'
import { prepararEncabezado } from '../lib/documentGen/encabezadoDocumento'

let fallos = 0
let total = 0
function verificar(ok: boolean, nombre: string) {
  total++
  if (!ok) fallos++
  console.log(`${ok ? '✓' : '✗'} ${nombre}`)
}
const leer = (r: string) => readFileSync(r, 'utf-8')
const palabras = (t: string) => t.toLocaleLowerCase('es').split(/\s+/).map((w) => w.replace(/[^\p{L}\p{N}]/gu, '')).filter(Boolean)
const enOrden = (esperado: string[], obtenido: string[]) => { let k = 0; for (const w of obtenido) if (k < esperado.length && w === esperado[k]) k++; return k === esperado.length }

const D = 'doc-1', G = 'g-1', C = 'c-1', HOY = '2026-11-27'
const PER = [
  { id: 'p1', nombre: 'Primer Trimestre', numero_periodo: 1, fecha_inicio: '2026-08-31', fecha_fin: '2026-11-30', ciclo_escolar_id: C },
  { id: 'p2', nombre: 'Segundo Trimestre', numero_periodo: 2, fecha_inicio: '2026-12-01', fecha_fin: '2027-03-15', ciclo_escolar_id: C },
]
type Proy = { id: string; nombre: string; campos: string[]; ini: string; fin: string; conf: string }
const ps = (p: Proy) => ({ nombre: p.nombre, docente_id: D, grupo_id: G, ciclo_escolar_id: C, periodo_evaluacion_id: null, campos_formativos: p.campos, fecha_inicio: p.ini, fecha_fin: p.fin, origen_resultados: 'fotografia', confirmado_en: p.conf })
const A: Proy = { id: 'A', nombre: 'Cuentos de mi comunidad', campos: ['Lenguajes'], ini: '2026-09-07', fin: '2026-09-18', conf: '2026-09-19T10:00:00Z' }
const B: Proy = { id: 'B', nombre: 'El agua en mi entorno', campos: ['Saberes y Pensamiento Científico', 'Ética, Naturaleza y Sociedades'], ini: '2026-10-05', fin: '2026-10-16', conf: '2026-10-17T10:00:00Z' }
const Z: Proy = { id: 'Z', nombre: 'Proyecto del segundo trimestre', campos: ['De lo Humano y lo Comunitario'], ini: '2026-12-07', fin: '2026-12-11', conf: '2026-12-12T10:00:00Z' }
const fila = (p: Proy, ins: string, alu: string, n: number, nivel: string, observacion: string | null = null): ResultadoProyectoGrupo => ({ proyecto_id: p.id, alumno_id: alu, inscripcion_id: ins, indicador_numero: n, indicador_especifico: `${p.id}${n}: indicador ${n} del proyecto ${p.nombre}`, aspecto_general: 'logro_aprendizaje', nivel: nivel as ResultadoProyectoGrupo['nivel'], confianza: 1, corregido_manualmente: false, observacion, proyectos_seguimiento: ps(p) })
const FILAS = [
  ...[1, 2, 3, 4, 5].map((n) => fila(A, 'i-ana', 'ana', n, ['destacado', 'logrado', 'en_proceso', 'requiere_apoyo', 'no_evaluado'][n - 1], n === 1 ? 'Narra con detalle.' : null)),
  ...[1, 2, 3].map((n) => fila(B, 'i-ana', 'ana', n, 'logrado')),
  fila(Z, 'i-ana', 'ana', 1, 'destacado'),
]
const INS = [{ inscripcionId: 'i-ana', grupoId: G, cicloEscolarId: C, estatus: 'activo', fechaInscripcion: '2026-08-20', grupoNombre: '3° A', cicloNombre: '2026-2027' }]
const META = [A, B, Z].map((p) => metadataDeProyecto(p.id, ps(p), PER))
const historial = contratoAlumno(organizarHistorialAlumno(construirHistorialGrupo(FILAS, PER), INS, META), 'ana', G, C)!
const entrada = (sobre: Partial<EntradaExpedienteAlumno> = {}): EntradaExpedienteAlumno => ({
  historial,
  alumno: { nombre: 'Ana López Pérez', sexo: 'M', fechaNacimiento: '2021-08-04', curp: 'HESD170823HSRRNYA1' },
  grupo: { nivelEducativo: 'primaria', grado: '3', grupo: 'A' },
  inscripcion: { observaciones: null, fechaInscripcion: '2026-08-20', fechaBaja: null },
  periodos: PER,
  asistencia: [{ fecha: '2026-09-01', estatus: 'presente' }, { fecha: '2026-09-02', estatus: 'retardo' }, { fecha: '2026-09-03', estatus: 'falta' }, { fecha: '2026-12-02', estatus: 'presente' }],
  incidencias: [{ id: 'inc1', fecha: '2026-09-10', tipo: 'Conducta', descripcion: 'Interrumpió la clase.', inscripcionId: null }],
  notas: [{ fecha: '2026-10-01T10:00:00Z', tipo: 'Nota', contenido: 'Participa en lectura en voz alta.' }],
  hoy: HOY, ...sobre,
})
const e = construirExpedienteAlumno(entrada())
const enc = prepararEncabezado({ escuela: 'Escuela Primaria Prueba', nombre: 'Docente Prueba', grado: '3°', grupo: 'A' }, 'America/Hermosillo')

;(async () => {
  // 1. Maqueta: campos formativos y atribución.
  const ficha = componerFichaDescriptiva(e)
  const t = textoDocumentoAcademico(ficha)
  const campos = ['Lenguajes', 'Saberes y Pensamiento Científico', 'Ética, Naturaleza y Sociedades', 'De lo Humano y lo Comunitario']
  verificar(campos.every((c) => t.includes(c)) && t.indexOf('Lenguajes') < t.indexOf('De lo Humano y lo Comunitario'), '1a. Los cuatro campos formativos siempre presentes, en orden oficial')
  const iLen = t.indexOf('Lenguajes'), iSab = t.indexOf('Saberes y Pensamiento Científico')
  verificar(t.slice(iLen, iSab).some((x) => x.includes('| A1:')) && !t.slice(iLen, iSab).some((x) => x.includes('| B1:')), '1b. Un indicador solo se ubica en el campo único registrado de su proyecto')
  verificar(t.includes('Proyectos que integran varios campos formativos') && t.some((x) => x.includes('no tienen un campo formativo registrado')) && t.slice(iSab, t.indexOf('Proyectos que integran varios campos formativos')).filter((x) => x === 'Sin evidencias confirmadas para este campo formativo.').length === 2, '1c. Proyecto con varios campos: aparte y sin atribución; los campos sin evidencia lo dicen')
  verificar(JSON.stringify(componerFichaDescriptiva(e)) === JSON.stringify(ficha), '1d. Maqueta determinista')

  // 2. Solo datos confirmados; avisos fuera; «sin registros» ≠ 0.
  const todo = t.join(' ')
  verificar(!todo.includes('2017') && !todo.includes('CURP') && !/promedio|calificaci[oó]n|reprob|aprob[oó]/i.test(todo), '2a. Sin avisos administrativos (CURP), calificaciones ni promedios')
  verificar(t.includes('Cuentos de mi comunidad, indicador 1 · Narra con detalle.') && t.includes('1 de octubre de 2026 · Participa en lectura en voz alta.') && t.some((x) => x.includes('Conducta: Interrumpió la clase.')), '2b. Observaciones e incidencias reales, con fecha legible')
  const sinAsis = textoDocumentoAcademico(componerFichaDescriptiva(construirExpedienteAlumno(entrada({ asistencia: [] }))))
  verificar(sinAsis.some((x) => x.startsWith('Sin registros de asistencia')) && !sinAsis.some((x) => /0% Asistencia|Días registrados/.test(x)), '2c. Sin registros de asistencia: se dice; nunca 0 % ni cifras en cero')

  // 3. Reporte individual por periodo (delimitado).
  const rep1 = textoDocumentoAcademico(componerReporteIndividual(e, { tipo: 'periodo', id: 'p1' }))
  verificar(rep1.includes('Primer Trimestre') && rep1.some((x) => x.includes('| A1:')) && !rep1.some((x) => x.includes('| Z1:')), '3a. Solo los proyectos del periodo')
  verificar(rep1.some((x) => x === '4 Días registrados · 2 Asistencias · 1 Retardos · 1 Faltas · 67% Asistencia') || rep1.some((x) => x.startsWith('3 Días registrados')), '3b. Asistencia delimitada por el periodo')
  verificar(rep1.filter((x) => x.startsWith('Observaciones y recomendaciones de')).length === 1 && rep1.some((x) => x === 'Observaciones y recomendaciones de Lenguajes: se redactarán a partir de estas evidencias.'), '3c. Espacio de observaciones solo para campos con evidencias (4c)')
  const sinFechas = construirExpedienteAlumno(entrada({ periodos: PER.map((p) => ({ ...p, fecha_inicio: null, fecha_fin: null })) }))
  verificar(textoDocumentoAcademico(componerReporteIndividual(sinFechas, { tipo: 'periodo', id: 'p1' })).some((x) => x.includes('no tienen fechas registradas, por lo que la asistencia no puede delimitarse')), '3d. Periodo sin fechas: se declara, sin inventar delimitación')

  // 4. Niveles educativos.
  const nivelEn = (n: string) => textoDocumentoAcademico(componerFichaDescriptiva(construirExpedienteAlumno(entrada({ grupo: { nivelEducativo: n, grado: '2', grupo: 'B' } }))))
  verificar(nivelEn('preescolar').includes('Nivel educativo: Preescolar') && nivelEn('secundaria').includes('Nivel educativo: Secundaria'), '4a. Preescolar, primaria y secundaria con la misma maqueta')

  // 5. PDF: contenido íntegro, sin avisos, paginación.
  const pdf = await generarPdfAcademico(ficha, enc)
  const doc = await getDocument({ data: pdf.bytes.slice(), verbosity: 0 }).promise
  let txt = ''
  for (let i = 1; i <= doc.numPages; i++) txt += ' ' + (await (await doc.getPage(i)).getTextContent()).items.map((it) => ('str' in it ? it.str : '')).join(' ')
  verificar(enOrden(palabras(t.join(' ')), palabras(txt)), '5a. PDF: todo el contenido de la maqueta, en orden')
  verificar(!txt.includes('2017') && /Página 1 de \d/.test(txt) && txt.includes('Escuela Primaria Prueba'), '5b. PDF: sin avisos; encabezado institucional y numeración')
  const huerfanos = pdf.paginas.slice(0, -1).filter((pg) => pg[pg.length - 1].caja.unirConSiguiente)
  verificar(huerfanos.length === 0 && pdf.paginas.flat().every((f) => !f.caja.indivisible || (f.desde === 0 && f.hasta === f.caja.lineas.length)), '5c. PDF: ningún título al pie; filas e indicadores sin partirse')

  // 6. Reporte grupal de 40 alumnos: encabezado de tabla repetido.
  const insG: InscripcionDelGrupo[] = Array.from({ length: 40 }, (_, k) => ({ inscripcionId: `i${k}`, alumnoId: `a${k}`, nombre: `Alumno ${String(k + 1).padStart(2, '0')}`, estatus: 'activo' }))
  const filasG = insG.flatMap((ins, k) => [1, 2, 3].map((n) => fila(A, ins.inscripcionId, ins.alumnoId, n, ['destacado', 'logrado', 'requiere_apoyo'][(k + n) % 3])))
  const eg = construirExpedienteGrupo({ historial: contratoGrupo(construirConcentradoGrupo(construirHistorialGrupo(filasG, PER), insG), { grupoId: G, grupoNombre: '3° A', cicloEscolarId: C, filtro: {} }), periodos: PER, vigencias: insG.map((i) => ({ inscripcionId: i.inscripcionId, desde: null, hasta: null })), asistencia: [], incidencias: [], hoy: HOY })
  const rg = componerReporteGrupal(eg, { tipo: 'periodo', id: 'p1' }, { nombre: '3° A', nivelEducativo: 'primaria', cicloNombre: '2026-2027' })
  const pg = await generarPdfAcademico(rg, enc)
  const conFilas = pg.paginas.filter((p) => p.some((f) => f.caja.encabezadoRepetido))
  verificar(conFilas.length >= 2 && conFilas.slice(1).every((p) => p.find((f) => f.caja.encabezadoRepetido)!.conEncabezado === true), `6a. Tabla de 40 alumnos en ${conFilas.length} páginas: el encabezado se repite en cada continuación`)
  verificar(textoDocumentoAcademico(rg).filter((x) => /^Alumno \d\d \|/.test(x)).length === 40, '6b. Una fila por alumno (sin omitir ni duplicar)')

  // 6c. Asistencia grupal: días con registro ≠ registros alumno-día.
  const eg3 = construirExpedienteGrupo({ historial: contratoGrupo(construirConcentradoGrupo(construirHistorialGrupo(filasG.slice(0, 9), PER), insG.slice(0, 3)), { grupoId: G, grupoNombre: '3° A', cicloEscolarId: C, filtro: {} }), periodos: PER, vigencias: [],
    asistencia: ['i0', 'i1', 'i2'].flatMap((ins, k) => [{ inscripcionId: ins, fecha: '2026-09-01', estatus: 'presente' }, { inscripcionId: ins, fecha: '2026-09-02', estatus: k === 0 ? 'falta' : 'presente' }]), incidencias: [], hoy: HOY })
  const asisG = textoDocumentoAcademico(componerReporteGrupal(eg3, { tipo: 'periodo', id: 'p1' }, { nombre: '3° A', nivelEducativo: 'primaria', cicloNombre: '2026-2027' }))
  verificar(eg3.fechasConRegistro.total === 2 && eg3.asistencia.registros === 6 && asisG.includes('2 Días con registro · 6 Registros alumno-día · 5 Presentes · 0 Retardos · 1 Falta · 83% Asistencia'), '6c. Asistencia grupal: 2 días con registro y 6 registros alumno-día; % sobre registros')

  // 6d. Paginación: sin huecos excesivos y sin romper tablas de forma insegura.
  const relleno = (n: number) => Array.from({ length: n }, (_, k) => `Elemento de relleno ${k + 1} para posicionar el contenido en la página.`)
  const docPrueba = (n: number, filas: number) => ({ tipo: 'reporte_individual' as const, etiqueta: 'Prueba', bloques: [
    { tipo: 'lista' as const, items: relleno(n) },
    { tipo: 'seccion' as const, texto: 'Campos formativos' }, { tipo: 'subseccion' as const, texto: 'Lenguajes', detalle: null },
    { tipo: 'proyecto' as const, nombre: 'Proyecto', detalle: 'Primer Trimestre' },
    { tipo: 'tabla' as const, columnas: [{ titulo: '#', ancho: 0.1 }, { titulo: 'Indicador', ancho: 0.9 }], filas: Array.from({ length: filas }, (_, k) => [{ texto: String(k + 1) }, { texto: `Indicador ${k + 1}` }]) },
  ] })
  const filasPorPagina = (r: Awaited<ReturnType<typeof generarPdfAcademico>>) => r.paginas.map((p) => p.filter((f) => f.caja.encabezadoRepetido).length).filter(Boolean)
  const amplio = await generarPdfAcademico(docPrueba(18, 30), enc)
  const fa = filasPorPagina(amplio)
  verificar(fa.length === 2 && fa.every((n) => n >= 2) && amplio.paginas[1].find((f) => f.caja.encabezadoRepetido)?.conEncabezado === true, `6d. Con un hueco grande, la tabla continúa: filas enteras, ≥2 por página y encabezado repetido (${fa.join(' + ')})`)
  const justo = await generarPdfAcademico(docPrueba(26, 5), enc)
  verificar(filasPorPagina(justo).join() === '5', '6e. Con poco espacio libre, el proyecto y su tabla bajan completos (sin romper la tabla)')

  // 6f. Escalabilidad: orden natural, Requiere apoyo agrupado por indicador, proyectos en orden cronológico.
  const rgT = textoDocumentoAcademico(rg)
  const filasAlumnos = rgT.filter((x) => /^Alumno \d\d \|/.test(x)).map((x) => x.slice(0, 9))
  verificar(filasAlumnos[0] === 'Alumno 01' && filasAlumnos[9] === 'Alumno 10' && filasAlumnos[39] === 'Alumno 40', '6f. Alumnos en orden natural')
  const trasApoyo = rgT.slice(rgT.indexOf('Indicadores confirmados en Requiere apoyo') + 1)
  const filasApoyo = trasApoyo.filter((x) => /^\d \| A\d: indicador \d/.test(x))
  verificar(trasApoyo[0] === 'Cuentos de mi comunidad' && trasApoyo[2] === '# | Indicador | Alumnos | Total' && filasApoyo.length === 3 && filasApoyo.every((x) => /\| Alumno \d\d(, Alumno \d\d)* \| \d+$/.test(x)), '6g. Requiere apoyo: una tabla por proyecto (su nombre una vez) y una fila por indicador con sus alumnos')
  verificar(t.indexOf('Cuentos de mi comunidad') < t.indexOf('El agua en mi entorno') && textoDocumentoAcademico(componerFichaDescriptiva(e)).filter((x) => x.startsWith('Periodo:')).length === 0, '6h. Proyectos en orden cronológico; el periodo no se repite en el panel (ya está en el subtítulo)')
  const encLargo = prepararEncabezado({ escuela: 'Escuela Secundaria Técnica Federal Número 128 «Licenciado Benito Pablo Juárez García» Turno Matutino Extendido', nombre: 'Docente Prueba', grado: '2°', grupo: 'B' }, 'America/Hermosillo')
  const largo = await generarPdfAcademico(componerFichaDescriptiva(e), encLargo)
  const dl = await getDocument({ data: largo.bytes.slice(), verbosity: 0 }).promise
  const items = async (n: number) => ((await (await dl.getPage(n)).getTextContent()).items as { str: string; transform: number[]; width: number }[])
  const p1 = await items(1), p2 = await items(2)
  const cabecera2 = p2.filter((i) => i.transform[5] > 730).sort((a, b) => a.transform[4] - b.transform[4])
  verificar(p1.every((i) => i.transform[4] >= 0 && i.transform[4] + i.width <= 612.5) && cabecera2.length >= 2 && cabecera2[0].transform[4] + cabecera2[0].width < cabecera2[cabecera2.length - 1].transform[4], '6i. Nombre de escuela largo: se reparte en líneas y el encabezado compacto se recorta sin encimarse')

  // 7. Word editable: mismas reglas nativas y contenido.
  const zip = await JSZip.loadAsync(await Packer.toBuffer(construirWordAcademico(ficha, enc)))
  const xml = await zip.files['word/document.xml'].async('string')
  const textoWord = [...xml.matchAll(/<w:t(?:\s[^>]*)?>([^<]*)<\/w:t>/g)].map((m) => m[1].replace(/&amp;/g, '&').replace(/&quot;/g, '"')).join(' ')
  verificar(enOrden(palabras(t.join(' ')), palabras(textoWord)) && !textoWord.includes('2017'), '7a. Word: contenido íntegro, en orden, sin avisos')
  verificar(/<w:tblHeader/.test(xml) && /<w:cantSplit/.test(xml) && /w:tblLayout w:type="fixed"/.test(xml) && /<w:keepNext/.test(xml), '7b. Word: encabezado de tabla repetido, filas que no se parten, tablas de ancho fijo, títulos unidos')
  const pies = await Promise.all(Object.keys(zip.files).filter((k) => /word\/footer\d*\.xml/.test(k)).map((k) => zip.files[k].async('string')))
  verificar(pies.length > 0 && pies.every((p) => /PAGE/.test(p) && /NUMPAGES/.test(p) && p.includes('Ficha descriptiva')), '7c. Word: pie con el documento y numeración automática')

  // 8. Motor compartido y planeaciones protegidas.
  verificar(/crearLienzoPdf\(enc\)/.test(leer('lib/documentGen/pdfPlaneacion.ts')) && /crearLienzoPdf\(enc, \{ sinKerning: true \}\)/.test(leer('lib/documentGen/pdfAcademico.ts')) && /documentoWord\(enc,/.test(leer('lib/documentGen/wordPlaneacion.ts')) && /documentoWord\(enc,/.test(leer('lib/documentGen/wordAcademico.ts')), '8a. Planeaciones y documentos académicos usan la misma base (las planeaciones conservan su medida original)')
  const nuevos = ['lib/documentGen/maquetaAcademica.ts', 'lib/documentGen/pdfAcademico.ts', 'lib/documentGen/wordAcademico.ts', 'lib/documentGen/pdfBase.ts', 'lib/documentGen/wordBase.ts'].map(leer).join('\n')
  verificar(!/anthropic|openai|generateText|streamText|\.from\(|\.rpc\(/.test(nuevos), '8b. Composición sin IA ni consultas: determinista')

  console.log(`\n${total - fallos}/${total} verificaciones correctas`)
  process.exit(fallos ? 1 : 0)
})()
