// Hito 4, refinamiento final — etapa 2: precisión pedagógica, calidad de la
// redacción y presentación de PDF/Word académicos. Sin red ni IA:
// expedientes sintéticos, valoraciones simuladas y validador determinista.
//   npx tsx scripts/verificar-refinamiento-etapa2.ts

import { readFileSync } from 'node:fs'
import { execFileSync } from 'node:child_process'
import JSZip from 'jszip'
import { Packer } from 'docx'
import type { SupabaseClient } from '@supabase/supabase-js'
import type { ResultadoProyectoGrupo } from '../lib/motorContexto'
import { construirConcentradoGrupo, construirHistorialGrupo, metadataDeProyecto, organizarHistorialAlumno, type InscripcionDelGrupo } from '../lib/seguimiento/historialGrupo'
import { contratoAlumno, contratoGrupo } from '../lib/seguimiento/contratoHistorial'
import { construirExpedienteAlumno, construirExpedienteGrupo, type EntradaExpedienteAlumno } from '../lib/seguimiento/expedienteAlumno'
import { casiIguales, prepararContextoAlumno, validarSalidaIA, type SalidaIA } from '../lib/seguimiento/valoracionPedagogica'
import { componerFichaDescriptiva, componerReporteGrupal, componerReporteIndividual, textoDocumentoAcademico, type DocumentoAcademico } from '../lib/documentGen/maquetaAcademica'
import { generarPdfAcademico } from '../lib/documentGen/pdfAcademico'
import { construirWordAcademico } from '../lib/documentGen/wordAcademico'
import { prepararEncabezado } from '../lib/documentGen/encabezadoDocumento'
import { atenderDocumentoAcademico } from '../lib/asistente/documentoAcademicoChat'

let fallos = 0
let total = 0
function verificar(ok: boolean, nombre: string) {
  total++
  if (!ok) fallos++
  console.log(`${ok ? '✓' : '✗'} ${nombre}`)
}

const D = 'doc-1', G = 'g-1', C = 'c-1', HOY = '2026-12-01'
const PER = [{ id: 'p1', nombre: 'Primer Trimestre', numero_periodo: 1, fecha_inicio: '2026-08-31', fecha_fin: '2026-11-30', ciclo_escolar_id: C }]
type Proy = { id: string; nombre: string; campos: string[]; conf: string }
const ps = (p: Proy) => ({ nombre: p.nombre, docente_id: D, grupo_id: G, ciclo_escolar_id: C, periodo_evaluacion_id: null, campos_formativos: p.campos, fecha_inicio: '2026-09-07', fecha_fin: '2026-09-18', origen_resultados: 'fotografia', confirmado_en: p.conf })
const A: Proy = { id: 'A', nombre: 'Cuentos de mi comunidad', campos: ['Lenguajes'], conf: '2026-09-19T10:00:00Z' }
const B: Proy = { id: 'B', nombre: 'El agua en mi entorno', campos: ['Saberes y Pensamiento Científico', 'Ética, Naturaleza y Sociedades'], conf: '2026-10-17T10:00:00Z' }
const NIV = ['destacado', 'logrado', 'en_proceso', 'requiere_apoyo']
const fila = (p: Proy, ins: string, alu: string, n: number, nivel: string): ResultadoProyectoGrupo => ({ proyecto_id: p.id, alumno_id: alu, inscripcion_id: ins, indicador_numero: n, indicador_especifico: `${p.id}${n}: describe y explica con ejemplos las actividades ${n} del proyecto ${p.nombre} en su entorno cercano`, aspecto_general: 'logro_aprendizaje', nivel: nivel as ResultadoProyectoGrupo['nivel'], confianza: 1, corregido_manualmente: false, observacion: null, proyectos_seguimiento: ps(p) })
const META = [A, B].map((p) => metadataDeProyecto(p.id, ps(p), PER))
const filasAna = (n: number) => [...Array.from({ length: n }, (_, k) => fila(A, 'i-ana', 'ana', k + 1, NIV[k % 4])), ...[1, 2, 3].map((k) => fila(B, 'i-ana', 'ana', k, 'logrado'))]
const INS = [{ inscripcionId: 'i-ana', grupoId: G, cicloEscolarId: C, estatus: 'activo', fechaInscripcion: '2026-08-20', grupoNombre: '3° A', cicloNombre: '2026-2027' }]
const dias = (n: number) => Array.from({ length: n }, (_, k) => ({ fecha: `2026-09-${String(k + 1).padStart(2, '0')}`, estatus: 'presente' }))
const expediente = (o: { indicadores?: number; asistencia?: number } = {}) => construirExpedienteAlumno({
  historial: contratoAlumno(organizarHistorialAlumno(construirHistorialGrupo(filasAna(o.indicadores ?? 4), PER), INS, META), 'ana', G, C)!,
  alumno: { nombre: 'Ana López Pérez', sexo: null, fechaNacimiento: '2018-04-04', curp: null }, grupo: { nivelEducativo: 'primaria', grado: '3', grupo: 'A' },
  inscripcion: { observaciones: null, fechaInscripcion: '2026-08-20', fechaBaja: null }, periodos: PER, asistencia: dias(o.asistencia ?? 1),
  incidencias: [], notas: [], hoy: HOY,
} as EntradaExpedienteAlumno)
const enc = prepararEncabezado({ escuela: 'Escuela Primaria Prueba', nombre: 'Docente Prueba', grado: '3°', grupo: 'A' }, 'America/Hermosillo')
const motivos = (salida: SalidaIA, asistencia = 1) => validarSalidaIA(salida, prepararContextoAlumno(expediente({ asistencia }), 'ficha_descriptiva', { tipo: 'ciclo' })).map((e) => e.motivo)
const base: SalidaIA = {
  sintesis: { texto: 'En los proyectos confirmados muestra avances al narrar y explicar sus ideas con ejemplos de su entorno cercano.', evidencias: ['P1.1'] },
  fortalezas: [{ texto: 'Narra con orden las historias de su comunidad y retoma detalles importantes.', evidencias: ['P1.1'] }],
  areasOportunidad: [{ texto: 'Requiere acompañamiento para organizar sus ideas al escribir textos breves.', evidencias: ['P1.4'] }],
  recomendaciones: [{ texto: 'Leer en familia un cuento corto y conversar sobre lo que sucedió en la historia.', evidencias: ['P1.4'] }],
  porCampo: [], estrategiasReforzamiento: [],
}
const con = (o: Partial<SalidaIA>): SalidaIA => ({ ...base, ...o })
const conTexto = (texto: string) => con({ fortalezas: [{ texto, evidencias: ['P1.1'] }] })

;(async () => {
  // 1. Precisión pedagógica.
  const habito = conTexto('Asiste de forma regular y participa con entusiasmo en las actividades del proyecto.')
  verificar(motivos(habito, 1).includes('concluye sobre hábitos de asistencia sin registros suficientes') && !motivos(habito, 8).includes('concluye sobre hábitos de asistencia sin registros suficientes'), '1a. Hábitos de asistencia: se rechazan con 1 registro; con registros suficientes se permiten')
  const pAna1 = prepararContextoAlumno(expediente({ asistencia: 1 }), 'ficha_descriptiva', { tipo: 'ciclo' })
  const pAna8 = prepararContextoAlumno(expediente({ asistencia: 8 }), 'ficha_descriptiva', { tipo: 'ciclo' })
  verificar(pAna1.evidencias.find((x) => x.id === 'A1')?.polaridad === 'contexto' && pAna8.evidencias.find((x) => x.id === 'A1')?.polaridad === 'favorable' && pAna1.huella === prepararContextoAlumno(expediente({ asistencia: 1 }), 'ficha_descriptiva', { tipo: 'ciclo' }).huella, '1b. Con pocos registros la asistencia es solo contexto (no sustenta fortalezas ni áreas); la huella de evidencias no cambia')
  const malas: [string, string][] = [
    ['Narra mejor que sus compañeros las historias de su comunidad y de su familia.', 'comparaciones'],
    ['Cada vez más logra explicar sus ideas con ejemplos de su entorno cercano.', 'comparaciones'],
    ['Su mayor dificultad es organizar sus ideas al escribir textos breves en clase.', 'comparaciones'],
    ['Con apoyo de la maestra logra narrar con orden las historias de su comunidad.', 'docente con género'],
    ['Es tímida al exponer, aunque narra con orden las historias de su comunidad.', 'rasgos personales'],
    ['Tiene baja autoestima, pero narra con orden las historias de su comunidad.', 'rasgos personales'],
  ]
  verificar(malas.every(([t, m]) => motivos(conTexto(t), 8).some((x) => x.includes(m))), '1c. Comparaciones, tendencias, jerarquías, género del docente y rasgos personales sin respaldo se rechazan')
  const naturales = ['Narra con orden y seguridad las historias de su comunidad durante las actividades.', 'Con acompañamiento docente logra explicar sus ideas con ejemplos de su entorno.', 'Participa con interés en la lectura en voz alta y retoma las ideas del grupo.', 'Muestra mayor claridad al narrar cuando cuenta con un ejemplo previo.']
  verificar(naturales.every((t) => !motivos(conTexto(t), 8).some((x) => /comparaciones|género|rasgos|hábitos/.test(x))), '1d. La redacción natural (incluso «mayor claridad», «acompañamiento docente») no se rechaza')
  const prompt = readFileSync('lib/ia/generarValoracionPedagogica.ts', 'utf-8')
  verificar(['Distingue hechos de interpretación', 'no concluyas hábitos', 'No compares con compañeros', 'No atribuyas rasgos de personalidad', 'formas neutrales'].every((x) => prompt.includes(x)), '1e. Instrucciones del modelo: hechos vs. interpretación, asistencia, comparaciones, rasgos y docente neutral')

  // 2. Calidad de la redacción.
  const r1 = 'Leer en familia un cuento corto cada noche y conversar sobre lo que sucedió.'
  const r2 = 'Cada noche leer en familia un cuento breve y conversar sobre lo que pasó en él.'
  const r3 = 'Medir objetos de la casa con la cuarta y registrar los resultados en una tabla.'
  verificar(casiIguales(r1, r2) && !casiIguales(r1, r3), '2a. Detecta recomendaciones que proponen prácticamente la misma actividad; distingue actividades distintas')
  const dup = motivos(con({ recomendaciones: [{ texto: r1, evidencias: ['P1.4'] }, { texto: r2, evidencias: ['P1.4'] }, { texto: r3, evidencias: ['P1.4'] }] }), 8)
  verificar(dup.some((x) => x.includes('prácticamente la misma actividad') && x.includes('no la elimines')) && !motivos(con({ recomendaciones: [{ texto: r1, evidencias: ['P1.4'] }, { texto: r3, evidencias: ['P1.4'] }] }), 8).some((x) => x.includes('misma actividad')), '2b. Redundancia: se pide reformular con otra actividad (nunca eliminar); recomendaciones variadas pasan')
  const pVal = prepararContextoAlumno(expediente({ asistencia: 8 }), 'ficha_descriptiva', { tipo: 'ciclo' })
  const previos = new Set([r1, r2].map((t) => t.normalize('NFD').replace(/\p{M}/gu, '').toLocaleLowerCase('es')))
  verificar(!validarSalidaIA(con({ recomendaciones: [{ texto: r1, evidencias: ['P1.4'] }, { texto: r2, evidencias: ['P1.4'] }, { texto: r3, evidencias: ['P1.4'] }] }), pVal, undefined, undefined, undefined, previos).some((x) => x.motivo.includes('misma actividad')), '2c. En un ajuste, los elementos que ya estaban se conservan tal cual (no se les reexige la diferencia)')
  verificar(['propone una actividad distinta', 'Respeta la cantidad pedida: diversifica en lugar de quitar elementos', 'Adapta el registro al destinatario'].every((x) => prompt.includes(x)), '2d. Instrucciones: recomendaciones variadas, realizables y vinculadas; cantidades respetadas; registro según el destinatario')
  const res = { estado: 'listo', referente: { version: 1, tipo: 'reporte_grupal', grupoId: G, cicloEscolarId: C, alumnoId: null, inscripcionId: null, alcance: { tipo: 'periodo', id: 'p1' }, clave: 'c'.repeat(64), numero: 1 }, valoracion: { estado: 'completa', origen: 'generada', numero: 1, reutilizada: false, suficiencia: 'suficiente' }, texto: 't', archivos: { pdf: { archivoId: 'x', nombre: 'r.pdf', tamanoBytes: 1 }, word: { archivoId: 'y', nombre: 'r.docx', tamanoBytes: 1 } }, historial: { tipo: 'reporte_evaluacion', titulo: 'Reporte', grado: '3', grupo: 'A', archivoId: 'x', archivoFormato: 'pdf' }, costo: null }
  const msg = await atenderDocumentoAcademico({ tipo: 'solicitud', solicitud: { tipo: 'reporte_grupal', grupoId: G, alumnoId: null, alcance: { tipo: 'periodo', id: 'p1' } } as never, sujeto: null, etiquetaAlcance: 'Primer Trimestre' }, { sbDocente: { from: () => ({ insert: async () => ({ error: null }) }) } as unknown as SupabaseClient, docenteId: D, generar: async () => res as never })
  verificar(msg.startsWith('Listo. Reporte de evaluación del grupo 3° A — Primer Trimestre.'), '2e. El Chat nombra el grupo al entregar el reporte grupal')

  // 3. Presentación de PDF y Word.
  const e1 = expediente({ asistencia: 1 })
  const tFicha = textoDocumentoAcademico(componerFichaDescriptiva(e1))
  verificar(tFicha.includes('1 Día registrado · 1 Presente · 0 Retardos · 0 Faltas · 100% Asistencia'), '3a. Singular y plural correctos en las cifras de asistencia')
  const insG: InscripcionDelGrupo[] = Array.from({ length: 12 }, (_, k) => ({ inscripcionId: `i${k}`, alumnoId: `a${k}`, nombre: `Alumno ${String(k + 1).padStart(2, '0')}`, estatus: 'activo' }))
  const filasG = insG.flatMap((ins, k) => [A, B].flatMap((p) => [1, 2, 3, 4].map((n) => fila(p, ins.inscripcionId, ins.alumnoId, n, NIV[(k + n) % 4]))))
  const eg = construirExpedienteGrupo({ historial: contratoGrupo(construirConcentradoGrupo(construirHistorialGrupo(filasG, PER), insG), { grupoId: G, grupoNombre: '3° A', cicloEscolarId: C, filtro: {} }), periodos: PER, vigencias: [],
    asistencia: insG.flatMap((i) => dias(6).map((d) => ({ inscripcionId: i.inscripcionId, ...d }))), incidencias: [], hoy: HOY } as never)
  const rg = componerReporteGrupal(eg, { tipo: 'periodo', id: 'p1' }, { nombre: '3° A', nivelEducativo: 'primaria', cicloNombre: '2026-2027' })
  const tg = textoDocumentoAcademico(rg)
  const iApoyo = tg.indexOf('Indicadores confirmados en Requiere apoyo')
  const proyectosApoyo = rg.bloques.slice(rg.bloques.findIndex((b) => b.tipo === 'seccion' && b.texto === 'Indicadores confirmados en Requiere apoyo')).filter((b) => b.tipo === 'proyecto').map((b) => (b as { nombre: string }).nombre)
  verificar(iApoyo > 0 && proyectosApoyo.join('|') === 'Cuentos de mi comunidad|El agua en mi entorno' && !tg.slice(iApoyo).some((x) => x.includes('Cuentos de mi comunidad · ')), '3b. «Requiere apoyo» agrupado por proyecto: su nombre una vez, no en cada fila')
  const pdfG = await generarPdfAcademico(rg, enc)
  const cifras = pdfG.paginas.flat().find((f) => f.caja.meta.tipo === 'cifras')!.caja.meta as unknown as { etiquetas: unknown[][]; alto: number }
  verificar(cifras.etiquetas.some((l) => l.length === 2) && cifras.alto > 40, '3c. Etiquetas de cifras que no caben pasan a dos líneas dentro de su recuadro')
  // Tabla larga que continúa: el proyecto se repite con el encabezado.
  const eLarga = expediente({ indicadores: 28, asistencia: 8 })
  const fichaL = componerFichaDescriptiva(eLarga)
  const pdfL = await generarPdfAcademico(fichaL, enc)
  const continuaciones = pdfL.paginas.flat().filter((f) => f.conEncabezado && f.caja.meta.tipo === 'fila')
  verificar(continuaciones.length >= 1 && continuaciones.every((f) => (f.caja.meta as { contexto?: { nombre: { texto: string }[][] } }).contexto?.nombre.flat().map((t) => t.texto).join(' ') === 'Cuentos de mi comunidad'), '3d. PDF: cuando la tabla continúa, se repite el proyecto junto con el encabezado de columnas')
  const xml = await (await JSZip.loadAsync(await Packer.toBuffer(construirWordAcademico(fichaL, enc)))).file('word/document.xml')!.async('string')
  const tablaCuentos = xml.slice(xml.lastIndexOf('<w:tbl>', xml.indexOf('Cuentos de mi comunidad')), xml.indexOf('</w:tbl>', xml.indexOf('Cuentos de mi comunidad')))
  verificar((tablaCuentos.match(/<w:tblHeader\/>/g) ?? []).length === 2 && /<w:gridSpan w:val="3"\/>/.test(tablaCuentos) && tablaCuentos.indexOf('Cuentos de mi comunidad') < tablaCuentos.indexOf('INDICADOR'), '3e. Word: el proyecto es la primera fila de encabezado repetida de su tabla (mismo criterio que el PDF)')
  const sinOrfanos = (d: DocumentoAcademico, p: Awaited<ReturnType<typeof generarPdfAcademico>>) => p.paginas.slice(0, -1).every((pg) => !pg[pg.length - 1].caja.unirConSiguiente) && p.paginas.every((pg) => { const u = pg[pg.length - 1]; const t = (u.caja.lineas[0] ?? []).map((x) => x.texto).join(' '); return !/^Proyectos que integran|^Los indicadores de estos proyectos/.test(t) || pg === p.paginas[p.paginas.length - 1] }) && d.bloques.length > 0
  const rep = componerReporteIndividual(eLarga, { tipo: 'periodo', id: 'p1' })
  const pdfRep = await generarPdfAcademico(rep, enc)
  verificar(sinOrfanos(fichaL, pdfL) && sinOrfanos(rep, pdfRep) && sinOrfanos(rg, pdfG), '3f. Ningún título ni nota aclaratoria queda al pie separado de su proyecto')
  // Planeaciones y motor compartido intactos.
  const cambiados = execFileSync('git', ['diff', '--name-only', 'HEAD'], { encoding: 'utf-8' }).split('\n')
  verificar(!cambiados.some((f) => /pdfPlaneacion|wordPlaneacion|paginacion\.ts|pdfBase|wordBase|estiloDocumento/.test(f)), '3g. Planeaciones, paginador, bases y estilo compartidos sin cambios (solo la capa académica)')

  console.log(`\n${total - fallos}/${total} verificaciones correctas`)
  process.exit(fallos ? 1 : 0)
})()
