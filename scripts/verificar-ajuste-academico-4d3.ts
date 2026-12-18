// Hito 4, etapa 4d-3 — edición conversacional de documentos académicos y
// convergencia de Lista. Sin red ni IA (clientes y almacenes simulados).
// Clasificación de ajustes, referente inmediato vs. antiguo, documento
// nombrado, ajuste con una sola llamada (versión N+1), sin cambio efectivo
// (sin versión ni archivos), preferencias acumuladas e incompatibles,
// evidencias nuevas (se conservan preferencias, no instrucciones
// puntuales), reenvío sin IA, concurrencia, validador intacto, mensajes,
// alumno en pantalla por id canónico y Lista (consulta canónica, historial
// antiguo conservado, sin segundo generador).
//   npx tsx scripts/verificar-ajuste-academico-4d3.ts

import { existsSync, readFileSync } from 'node:fs'
import type Anthropic from '@anthropic-ai/sdk'
import type { SupabaseClient } from '@supabase/supabase-js'
import type { ResultadoProyectoGrupo } from '../lib/motorContexto'
import { construirHistorialGrupo, metadataDeProyecto, organizarHistorialAlumno } from '../lib/seguimiento/historialGrupo'
import { contratoAlumno } from '../lib/seguimiento/contratoHistorial'
import { construirExpedienteAlumno, type EntradaExpedienteAlumno } from '../lib/seguimiento/expedienteAlumno'
import { combinarPreferencias, elementosNoConservables, mismaIdentidadAcademica, operacionValida, preferenciasDeAjuste, reglaCantidad, reglaDe, resumenErroresValidacion, verificarOperacion, prepararContextoAlumno, sanearTextoLibre, validarSalidaIA, type SalidaIA } from '../lib/seguimiento/valoracionPedagogica'
import { almacenEnMemoria } from '../lib/ia/generarValoracionPedagogica'
import { generarDocumentoAcademico, type ArchivoGuardado, type ArchivosAcademicos, type DependenciasDocumento, type ReferenteDocumental, type SolicitudDocumentoAcademico } from '../lib/documentGen/generarDocumentoAcademico'
import { aclaracionCantidad, atenderDocumentoAcademico, cantidadDeRespuesta, continuacionDeAclaracion, identidadDeAclaracion, referentesDeMensajes, resolverAjusteAcademico, resolverSolicitudAcademica, type ConsultaAlcances } from '../lib/asistente/documentoAcademicoChat'
import { alumnoEnPantallaDelGrupo } from '../lib/seguimiento/consultaHistorial'
import { contextoAplicacionATexto } from '../lib/asistente/perfilDocente'
import { documentosAcademicosDeAlumno } from '../lib/documentGen/documentosAcademicosDeAlumno'

let fallos = 0
let total = 0
function verificar(ok: boolean, nombre: string) {
  total++
  if (!ok) fallos++
  console.log(`${ok ? '✓' : '✗'} ${nombre}`)
}

const u = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`
const D = u(1), G = u(2), C = u(3), ANA = u(4), INS = u(5), P1 = u(6), LUIS = u(7), OTRO_G = u(9), HOY = '2026-12-01'
const PER = [{ id: P1, nombre: 'Primer Trimestre', numero_periodo: 1, fecha_inicio: '2026-08-31', fecha_fin: '2026-11-30', ciclo_escolar_id: C }]
const PROY = { id: u(10), nombre: 'Cuentos de mi comunidad' }
const ps = { nombre: PROY.nombre, docente_id: D, grupo_id: G, ciclo_escolar_id: C, periodo_evaluacion_id: null, campos_formativos: ['Lenguajes'], fecha_inicio: '2026-09-07', fecha_fin: '2026-09-18', origen_resultados: 'fotografia', confirmado_en: '2026-09-19T10:00:00Z' }
const NIV = ['destacado', 'logrado', 'en_proceso', 'requiere_apoyo']
const filas = (n: number) => Array.from({ length: n }, (_, k) => ({ proyecto_id: PROY.id, alumno_id: ANA, inscripcion_id: INS, indicador_numero: k + 1, indicador_especifico: `Indicador ${k + 1} del proyecto`, aspecto_general: 'logro_aprendizaje', nivel: NIV[k % 4], confianza: 1, corregido_manualmente: false, observacion: null, proyectos_seguimiento: ps })) as unknown as ResultadoProyectoGrupo[]
const INSC = [{ inscripcionId: INS, grupoId: G, cicloEscolarId: C, estatus: 'activo', fechaInscripcion: '2026-08-20', grupoNombre: '3° A', cicloNombre: '2026-2027' }]
const expediente = (n: number, sexo: 'M' | 'H' = 'M') => construirExpedienteAlumno({
  historial: contratoAlumno(organizarHistorialAlumno(construirHistorialGrupo(filas(n), PER), INSC, [metadataDeProyecto(PROY.id, ps, PER)]), ANA, G, C)!,
  alumno: { nombre: 'Ana López Pérez', sexo, fechaNacimiento: null, curp: null }, grupo: { nivelEducativo: 'primaria', grado: '3', grupo: 'A' },
  inscripcion: { observaciones: null, fechaInscripcion: '2026-08-20', fechaBaja: null }, periodos: PER, asistencia: [{ fecha: '2026-09-01', estatus: 'presente' }], incidencias: [], notas: [], hoy: HOY,
} as EntradaExpedienteAlumno)

const SALIDA = (rec = 'Proponer escritura en parejas con una lista breve para revisar el inicio, el desarrollo y el cierre.'): SalidaIA => ({
  sintesis: { texto: 'Muestra un desempeño favorable en la narración de historias de su comunidad, con la escritura en consolidación.', evidencias: ['P1.1', 'P1.3'] },
  fortalezas: [{ texto: 'Narra con claridad y detalle las historias de su comunidad y mantiene la atención de quien escucha.', evidencias: ['P1.1', 'P1.2'] }],
  areasOportunidad: [{ texto: 'Necesita acompañamiento para organizar sus ideas por escrito y revisar sus producciones.', evidencias: ['P1.3', 'P1.4'] }],
  recomendaciones: [{ texto: rec, evidencias: ['P1.4'] }], porCampo: [], estrategiasReforzamiento: [],
})
function cliente(cola: SalidaIA[]) {
  const llamadas: Anthropic.MessageCreateParamsNonStreaming[] = []
  return { llamadas, messages: { create: async (p: Anthropic.MessageCreateParamsNonStreaming) => {
    llamadas.push(structuredClone(p)); const r = cola.shift(); if (!r) throw new Error('llamada inesperada')
    return { content: [{ type: 'text', text: JSON.stringify(r) }], stop_reason: 'end_turn', usage: { input_tokens: 900, output_tokens: 700 } } as unknown as Anthropic.Message
  } } }
}
function archivos() {
  const filasA: ArchivoGuardado[] = []
  const a: ArchivosAcademicos & { filas: ArchivoGuardado[] } = {
    filas: filasA,
    async buscarActivo(_d, prefijo, ext) { return [...filasA].reverse().find((f) => f.ruta.startsWith(`${prefijo}-`) && f.ruta.endsWith(`.${ext}`)) ?? null },
    async guardar(x) { const f = { archivoId: `arch-${filasA.length + 1}`, ruta: x.ruta, nombre: x.nombre, tamanoBytes: x.contenido.length }; filasA.push(f); return f },
  }
  return a
}
const deps = (c: ReturnType<typeof cliente>, almacen: ReturnType<typeof almacenEnMemoria>, arch: ReturnType<typeof archivos>, n = 4, sexo: 'M' | 'H' = 'M'): DependenciasDocumento => ({
  contexto: {
    async grupo(g, d) { return g === G && d === D ? { cicloEscolarId: C, cicloNombre: '2026-2027', nivelEducativo: 'primaria', grado: '3', grupo: 'A', nombre: '3° A' } : null },
    async expedienteAlumno(a) { return a === ANA ? expediente(n, sexo) : null },
    async expedienteGrupo() { throw new Error('no aplica') },
    async perfil() { return { nombre: 'Docente', escuela: 'Escuela Primaria Prueba' } },
  },
  almacen, cliente: c, archivos: arch, hoy: HOY, zonaHoraria: 'America/Hermosillo', ahora: () => '2026-12-01T12:00:00Z',
})
const FICHA: SolicitudDocumentoAcademico = { docenteId: D, tipo: 'ficha_descriptiva', grupoId: G, alumnoId: ANA, alcance: { tipo: 'ciclo' } }
const REF = (o: Partial<ReferenteDocumental> = {}): ReferenteDocumental => ({ version: 1, tipo: 'ficha_descriptiva', grupoId: G, cicloEscolarId: C, alumnoId: ANA, inscripcionId: INS, alcance: { tipo: 'ciclo' }, clave: 'a'.repeat(64), numero: 1, ...o })
const tarjeta = (r: ReferenteDocumental) => ({ texto: 'Listo.', contenido: { archivos: [{ tipo: 'pdf', referente: r }] } })
const ALUMNOS = [{ alumno_id: ANA, nombre_completo: 'Ana López Pérez' }, { alumno_id: LUIS, nombre_completo: 'Luis Ramírez Soto' }]
const clasif = (o: Record<string, unknown> = {}) => ({ entidades_resueltas: { alumno_id: null, alumno_nombre_detectado: null, alumno_ambiguo: false, opciones_alumno_ambiguo: [] }, periodo_documento_academico: null, con_informacion_disponible: false, instruccion_ajuste: 'Hazla más breve', preferencias_redaccion: { extension: 'breve', registro: null, destinatario: null }, documento_objetivo: null, ...o }) as never
const sinGuardados: ConsultaAlcances = async () => ({ ok: true, items: [] })
const baseAjuste = (referentes: ReturnType<typeof referentesDeMensajes>, c = clasif(), consultarAlcances: ConsultaAlcances = sinGuardados) => ({ clasificacion: c, grupoId: G, cicloEscolarId: C, alumnos: ALUMNOS, alumnoEnPantalla: null, periodos: [{ id: P1, nombre: 'Primer Trimestre', numero_periodo: 1 }], referentes, consultarAlcances })

;(async () => {
  // 1. Clasificador: intención y campos del ajuste en la misma llamada.
  process.env.ANTHROPIC_API_KEY ??= 'prueba-sin-red'
  const { clasificarNivel0 } = await import('../lib/clasificadorNivel0')
  const ejemplos: [string, Record<string, unknown>][] = [
    ['Hazla más breve', { extension: 'breve' }], ['Amplía las recomendaciones', { extension: 'amplia' }], ['Utiliza un lenguaje sencillo para los padres de familia', { registro: 'sencillo', destinatario: 'familias' }],
    ['Hazlo más formal', { registro: 'formal' }], ['Agrega estrategias de reforzamiento', {}],
  ]
  const clasificados = await Promise.all(ejemplos.map(([m, pref]) => clasificarNivel0(m, { grupo_activo_id: G, ciclo_escolar_id: C, alumnos_del_grupo_activo: ALUMNOS, fecha_actual: HOY } as never, [], { messages: { create: async () => ({ content: [{ type: 'text', text: JSON.stringify({ intencion_principal: 'ajustar_documento_academico', nivel_ejecucion: 4, entidades_resueltas: { alumno_id: null, alumno_nombre_detectado: null, alumno_ambiguo: false, opciones_alumno_ambiguo: [] }, instruccion_ajuste: m, preferencias_redaccion: pref, documento_objetivo: null }) }], stop_reason: 'end_turn', usage: { input_tokens: 1, output_tokens: 1 } }) as unknown as Anthropic.Message } })))
  const prompt = readFileSync('lib/clasificadorNivel0.ts', 'utf-8')
  verificar(clasificados.every((c, k) => c.intencion_principal === 'ajustar_documento_academico' && c.instruccion_ajuste === ejemplos[k][0] && !c.fallo_tecnico) && prompt.includes('"ajustar_documento_academico"') && prompt.includes('NO uses esta intención: sigue la regla de ese documento'), '1. Los cinco ajustes se clasifican en la llamada existente, con instrucción y preferencias reutilizables')

  // 2. Referente inmediato vs. antiguo y documento nombrado.
  const soloFicha = referentesDeMensajes([tarjeta(REF())])
  const planeacionDespues = referentesDeMensajes([{ texto: 'Planeación', contenido: { archivos: [{ tipo: 'word' }] } }, tarjeta(REF())])
  verificar(soloFicha.inmediato?.clave === REF().clave && planeacionDespues.inmediato === null && planeacionDespues.otroDocumentoMasReciente && planeacionDespues.todos.length === 1, '2a. Referente inmediato solo si el documento más reciente es académico; uno antiguo no se usa solo porque siga disponible')
  const ajusteOtro = await resolverAjusteAcademico(baseAjuste(planeacionDespues))
  const generaSinPantalla = resolverSolicitudAcademica({ ...baseAjuste(planeacionDespues), intencion: 'ficha_descriptiva', referente: planeacionDespues.inmediato, clasificacion: clasif() })
  verificar(ajusteOtro.tipo === 'no_academico' && generaSinPantalla.tipo === 'pregunta', '2b. Con otro documento más reciente, el ajuste sigue el flujo de ese documento y «su ficha» no toma el referente viejo')
  const conGrupal = referentesDeMensajes([tarjeta(REF({ tipo: 'reporte_grupal', alumnoId: null, inscripcionId: null, clave: 'b'.repeat(64) })), tarjeta(REF())])
  const aInmediato = await resolverAjusteAcademico(baseAjuste(conGrupal))
  const aNombrado = await resolverAjusteAcademico(baseAjuste(conGrupal, clasif({ documento_objetivo: 'ficha_descriptiva' })))
  const aAlumno = await resolverAjusteAcademico(baseAjuste(conGrupal, clasif({ entidades_resueltas: { alumno_id: LUIS, alumno_nombre_detectado: 'Luis', alumno_ambiguo: false, opciones_alumno_ambiguo: [] } })))
  verificar(aInmediato.tipo === 'solicitud' && aInmediato.solicitud.tipo === 'reporte_grupal' && aNombrado.tipo === 'solicitud' && aNombrado.solicitud.tipo === 'ficha_descriptiva' && aNombrado.solicitud.alumnoId === ANA && aAlumno.tipo === 'pregunta', '2c. Ajusta el documento inmediato, o el nombrado; si menciona a otro alumno sin documento en la conversación, pregunta')
  const otroGrupo = await resolverAjusteAcademico(baseAjuste(referentesDeMensajes([tarjeta(REF({ grupoId: OTRO_G }))])))
  const sinCambioPedido = await resolverAjusteAcademico(baseAjuste(soloFicha, clasif({ instruccion_ajuste: null, preferencias_redaccion: null })))
  verificar(otroGrupo.tipo === 'pregunta' && sinCambioPedido.tipo === 'pregunta' && aInmediato.tipo === 'solicitud' && aInmediato.esAjuste === true, '2d. Referente de otro grupo ignorado; sin cambio pedido, solo la aclaración indispensable')

  // 3. Ajuste con una sola llamada: versión 2, archivos de esa versión.
  const almacen = almacenEnMemoria()
  const arch = archivos()
  const c0 = cliente([SALIDA()])
  const v1 = await generarDocumentoAcademico(FICHA, deps(c0, almacen, arch))
  const c1 = cliente([SALIDA('Proponer escritura en parejas.')])
  const ajuste1 = await generarDocumentoAcademico({ ...FICHA, instruccionDocente: 'Hazla más breve', preferenciasRedaccion: { extension: 'breve' } }, deps(c1, almacen, arch))
  const prompt1 = String(c1.llamadas[0]?.messages[0].content)
  verificar(v1.estado === 'listo' && ajuste1.estado === 'listo' && c1.llamadas.length === 1 && ajuste1.valoracion.numero === 2 && ajuste1.valoracion.origen === 'ajuste_docente' && ajuste1.valoracion.ajuste === 'aplicado' && ajuste1.archivos.pdf.ruta.includes('-v2-') && prompt1.includes('<valoracion_vigente>') && prompt1.includes('"extension":"breve"'), '3a. Ajuste: una sola llamada de IA, versión 2 basada en la vigente y archivos nuevos de esa versión')
  verificar(almacen.todas.length === 2 && almacen.todas[0].numero === 1 && almacen.todas[1].basadaEn?.numero === 1 && JSON.stringify(almacen.todas[0].evidencias) === JSON.stringify(almacen.todas[1].evidencias), '3b. Se conserva la versión 1 (historial) y las evidencias canónicas no cambian')

  // 4. Sin modificación efectiva: ni versión ni archivos.
  const subidas = arch.filas.length
  const c2 = cliente([SALIDA('Proponer escritura en parejas.')])
  const igual = await generarDocumentoAcademico({ ...FICHA, instruccionDocente: 'Revísala' }, deps(c2, almacen, arch))
  verificar(igual.estado === 'listo' && igual.valoracion.ajuste === 'sin_cambios' && igual.valoracion.numero === 2 && almacen.todas.length === 2 && arch.filas.length === subidas, '4. Ajuste sin cambio efectivo: se conserva la versión 2, sin nueva versión ni archivos')

  // 5. Preferencias acumuladas e incompatibles.
  await generarDocumentoAcademico({ ...FICHA, instruccionDocente: 'Con lenguaje sencillo para las familias', preferenciasRedaccion: { registro: 'sencillo', destinatario: 'familias' } }, deps(cliente([SALIDA('Leer juntos en casa un cuento corto y platicar qué pasó.')]), almacen, arch))
  const v3 = almacen.todas[almacen.todas.length - 1]
  await generarDocumentoAcademico({ ...FICHA, instruccionDocente: 'Amplía las recomendaciones', preferenciasRedaccion: { extension: 'amplia' } }, deps(cliente([SALIDA('Leer juntos en casa un cuento corto, platicar qué pasó y dibujar la parte favorita.')]), almacen, arch))
  const v4 = almacen.todas[almacen.todas.length - 1]
  verificar(JSON.stringify(v3.preferenciasRedaccion) === JSON.stringify({ extension: 'breve', registro: 'sencillo', destinatario: 'familias' }) && JSON.stringify(v4.preferenciasRedaccion) === JSON.stringify({ extension: 'amplia', registro: 'sencillo', destinatario: 'familias' }) && v4.numero === 4, '5. Preferencias compatibles acumuladas; una nueva incompatible (amplia) sustituye a la anterior (breve) y conserva las demás')

  // 6. Reenvío determinista: sin IA, misma versión y archivos.
  const cR = cliente([])
  const reenvio = await generarDocumentoAcademico(FICHA, deps(cR, almacen, arch))
  verificar(reenvio.estado === 'listo' && cR.llamadas.length === 0 && reenvio.valoracion.numero === 4 && reenvio.valoracion.reutilizada && !reenvio.valoracion.ajuste, '6. Pedir de nuevo el documento: sin IA, versión vigente (4) y sus archivos')

  // 7. Evidencias nuevas: se conservan preferencias, no instrucciones puntuales.
  const cN = cliente([SALIDA('Leer juntos en casa un cuento corto y platicar qué pasó.')])
  const nueva = await generarDocumentoAcademico(FICHA, deps(cN, almacen, arch, 6))
  const promptN = String(cN.llamadas[0]?.messages[0].content)
  const vN = almacen.todas[almacen.todas.length - 1]
  verificar(nueva.estado === 'listo' && cN.llamadas.length === 1 && vN.numero === 5 && vN.basadaEn === null && vN.origen === 'generada' && JSON.stringify(vN.preferenciasRedaccion) === JSON.stringify(v4.preferenciasRedaccion) && promptN.includes('<preferencias_de_redaccion>') && !promptN.includes('Amplía las recomendaciones') && !promptN.includes('<valoracion_vigente>') && nueva.valoracion.preferenciasConservadas?.join() === 'más amplia,lenguaje sencillo,dirigida a las familias', '7. Evidencias nuevas: una llamada que conserva las preferencias acumuladas, sin instrucciones puntuales ni afirmaciones anteriores')

  // 8. Concurrencia y validador intacto.
  const almC = almacenEnMemoria()
  await generarDocumentoAcademico(FICHA, deps(cliente([SALIDA()]), almC, archivos()))
  const dC = deps(cliente([SALIDA('Otra redacción distinta de la recomendación.')]), almC, archivos())
  const guardarOriginal = dC.almacen.guardar.bind(dC.almacen)
  dC.almacen = { ...dC.almacen, listar: dC.almacen.listar.bind(dC.almacen), ultimaDeIdentidad: dC.almacen.ultimaDeIdentidad.bind(dC.almacen), versionPrivacidad: dC.almacen.versionPrivacidad.bind(dC.almacen),
    guardar: async (v, extra) => { almC.todas.push({ ...almC.todas[0], numero: 2, origen: 'ajuste_docente', basadaEn: { clave: almC.todas[0].clave, numero: 1 } }); return guardarOriginal(v, extra) } }
  const conc = await generarDocumentoAcademico({ ...FICHA, instruccionDocente: 'Hazla más formal', preferenciasRedaccion: { registro: 'formal' } }, dC)
  const msgConc = await atenderDocumentoAcademico({ tipo: 'solicitud', solicitud: FICHA, sujeto: 'Ana López Pérez', etiquetaAlcance: 'el ciclo escolar', esAjuste: true }, { sbDocente: {} as SupabaseClient, docenteId: D, generar: async () => conc })
  verificar(conc.estado === 'error' && conc.desactualizada === true && almC.todas.length === 2 && msgConc.includes('no se aplicó') && msgConc.includes('versión 2') && !msgConc.includes('[[DOCUMENTO_ARCHIVO'), '8a. Ajuste concurrente: no se sobrescribe; se informa que la versión cambió y que la solicitud no se aplicó')
  const almV = almacenEnMemoria()
  await generarDocumentoAcademico(FICHA, deps(cliente([SALIDA()]), almV, archivos()))
  const invento = SALIDA('Obtuvo 97 puntos; proponer escritura en parejas.')
  const val = await generarDocumentoAcademico({ ...FICHA, instruccionDocente: 'Agrega su calificación' }, deps(cliente([invento, invento]), almV, archivos()))
  verificar(val.estado === 'error' && almV.todas.length === 1, '8b. El validador sigue activo en los ajustes: una cifra inventada se rechaza y no se crea versión')

  // 9. Mensajes del Chat.
  const sbHist = { from: () => ({ insert: async () => ({ error: null }) }) } as unknown as SupabaseClient
  const res = (r: Awaited<ReturnType<typeof generarDocumentoAcademico>>) => atenderDocumentoAcademico({ tipo: 'solicitud', solicitud: FICHA, sujeto: 'Ana López Pérez', etiquetaAlcance: 'el ciclo escolar', esAjuste: true }, { sbDocente: sbHist, docenteId: D, generar: async () => r })
  const mAjuste = await res(ajuste1), mIgual = await res(igual), mNueva = await res(nueva)
  verificar(mAjuste.startsWith('Listo. Ajusté la ficha descriptiva de Ana López Pérez') && mAjuste.includes('(versión 2)') && mAjuste.includes('[[DOCUMENTO_ARCHIVO') && mIgual.includes('no hubo cambios') && mIgual.includes('versión 2') && mNueva.includes('conservé tus preferencias: más amplia, lenguaje sencillo, dirigida a las familias'), '9. Mensajes: ajuste con su versión y la misma tarjeta; sin cambios; preferencias conservadas')

  // 10. Alumno en pantalla por id canónico.
  const ctx = contextoAplicacionATexto({ pantalla: 'ficha_alumno', alumnoId: LUIS, alumnoNombre: 'Ana López Pérez' })
  verificar(ctx.includes(`Alumno seleccionado id: ${LUIS}`) && alumnoEnPantallaDelGrupo(ctx, ALUMNOS)?.alumno_id === LUIS && alumnoEnPantallaDelGrupo(contextoAplicacionATexto({ pantalla: 'x', alumnoId: u(99), alumnoNombre: 'Ana López Pérez' }), ALUMNOS)?.alumno_id === ANA, '10. Lista transmite el id canónico: tiene prioridad si es del grupo; si no, se usa el nombre')

  // 11. Lista: consulta canónica, historial antiguo conservado, sin segundo generador.
  const consultas: { tabla: string; filtros: unknown[][] }[] = []
  const sbFalso = (datos: Record<string, unknown[]>) => ({ from: (tabla: string) => { const op = { tabla, filtros: [] as unknown[][] }; consultas.push(op); const q: Record<string, unknown> = {}; for (const m of ['select', 'eq', 'in', 'like', 'order']) q[m] = (...a: unknown[]) => { op.filtros.push([m, ...a]); return q }; q.then = (ok: (x: unknown) => unknown) => Promise.resolve({ data: datos[tabla] ?? [], error: null }).then(ok); return q } }) as unknown as SupabaseClient
  const CLAVE_CICLO = 'c'.repeat(64), CLAVE_P1 = 'd'.repeat(64)
  const fila = (tipo: string, numero: number, creada: string, o: Record<string, unknown> = {}) => ({ tipo, numero, clave: CLAVE_CICLO, grupo_id: G, ciclo_escolar_id: C, inscripcion_id: INS, alcance_tipo: 'ciclo', periodo_id: null, creada_en: creada, ...o })
  const docente = sbFalso({ valoraciones_pedagogicas: [fila('ficha_descriptiva', 4, '2026-12-01T12:04'), fila('ficha_descriptiva', 3, '2026-12-01T12:03'), fila('reporte_individual', 1, '2026-12-01T11:00', { inscripcion_id: u(66) })], inscripciones: [{ id: INS, alumno_id: ANA, grupo_id: G, ciclo_escolar_id: C }], periodos_evaluacion: [] })
  const prefijo = `${D}/academicos/${G}/${INS}/ficha-descriptiva-v4-${CLAVE_CICLO.slice(0, 12)}`
  // Mismo tipo, inscripción y número de versión, pero otro alcance (primer trimestre): nunca debe aparecer.
  const otroAlcance = `${D}/academicos/${G}/${INS}/ficha-descriptiva-v4-${CLAVE_P1.slice(0, 12)}`
  const servidor = sbFalso({ archivos_generados: [{ id: 'pdfP1', ruta: `${otroAlcance}eeeeeeeeeeee-1.pdf`, nombre: 'P1.pdf', tamano_bytes: 8 }, { id: 'pdf4', ruta: `${prefijo}eeeeeeeeeeee-1.pdf`, nombre: 'Ficha.pdf', tamano_bytes: 10 }, { id: 'doc4', ruta: `${prefijo}eeeeeeeeeeee-1.docx`, nombre: 'Ficha.docx', tamano_bytes: 9 }] })
  const docs = await documentosAcademicosDeAlumno(docente, servidor, D, ANA)
  const qArchivos = consultas.find((q) => q.tabla === 'archivos_generados')!
  verificar(docs.length === 1 && docs[0].numero === 4 && docs[0].archivos.map((a) => `${a.formato}:${a.archivoId}`).join() === 'pdf:pdf4,word:doc4' && qArchivos.filtros.some((f) => f[0] === 'like' && f[2] === `${prefijo}%`) && qArchivos.filtros.some((f) => f[0] === 'eq' && f[1] === 'estado' && f[2] === 'activo') && consultas.find((q) => q.tabla === 'valoraciones_pedagogicas')!.filtros.some((f) => f[0] === 'eq' && f[1] === 'alumno_id' && f[2] === ANA), '11a. Lista: ficha vigente (v4) resuelta por la identidad canónica (clave); otro alcance con el mismo número de versión no se mezcla; inscripción no verificada descartada; solo archivos activos')
  const pagina = readFileSync('app/dashboard/lista/[alumnoId]/page.tsx', 'utf-8')
  verificar(!existsSync('app/api/generar-ficha-descriptiva/route.ts') && !pagina.includes('generar-ficha-descriptiva') && !pagina.includes(".from('fichas_descriptivas')\n      .insert") && pagina.includes("from('fichas_descriptivas').select") && pagina.includes('Fichas anteriores (solo consulta)') && pagina.includes('asistente.enviarMensaje(`Hazme la ficha descriptiva de ${alumno.nombre}`)') && pagina.includes('recuperarArchivo({ archivoId: a.archivoId }'), '11b. Lista: sin segundo generador; fichas históricas conservadas en consulta; el botón usa el único Chat; las nuevas se abren con la recuperación autenticada')
  verificar(JSON.stringify(combinarPreferencias({ extension: 'breve' }, { extension: 'otra' as never, registro: 'formal' })) === JSON.stringify({ extension: 'breve', registro: 'formal' }), '12. Preferencias: solo valores reconocidos (no se aceptan valores arbitrarios del clasificador)')

  // 13. Identidad canónica: documentos guardados, independientes de la conversación.
  const llamadasConsulta: { tipos: string[]; alumnoId: string | null }[] = []
  const guardados = (items: { tipo: string; alumnoId: string | null; alcance: { tipo: 'ciclo' } | { tipo: 'periodo'; id: string } }[]): ConsultaAlcances => async (f) => { llamadasConsulta.push(f); return { ok: true, items: items as never } }
  const vacia = referentesDeMensajes([])
  const explicitaAna = (o: Record<string, unknown> = {}) => clasif({ documento_objetivo: 'ficha_descriptiva', entidades_resueltas: { alumno_id: ANA, alumno_nombre_detectado: 'Ana', alumno_ambiguo: false, opciones_alumno_ambiguo: [] }, instruccion_ajuste: 'Haz más breve la ficha y usa lenguaje sencillo para los padres', preferencias_redaccion: { extension: 'breve', registro: 'sencillo', destinatario: 'familias' }, ...o })
  const otraConv = await resolverAjusteAcademico(baseAjuste(vacia, explicitaAna(), guardados([{ tipo: 'ficha_descriptiva', alumnoId: ANA, alcance: { tipo: 'ciclo' } }])))
  verificar(otraConv.tipo === 'solicitud' && otraConv.solicitud.tipo === 'ficha_descriptiva' && otraConv.solicitud.alumnoId === ANA && otraConv.solicitud.alcance.tipo === 'ciclo' && JSON.stringify(otraConv.solicitud.preferenciasRedaccion) === JSON.stringify({ extension: 'breve', registro: 'sencillo', destinatario: 'familias' }) && llamadasConsulta.at(-1)?.alumnoId === ANA, '13a. Ajuste explícito desde otra conversación: se resuelve con la identidad canónica (sin IA), con instrucción y preferencias')
  const almO = almacenEnMemoria()
  await generarDocumentoAcademico(FICHA, deps(cliente([SALIDA()]), almO, archivos()))
  const cO = cliente([SALIDA('Leer en casa un cuento corto y platicar qué pasó.')])
  const ajO = otraConv.tipo === 'solicitud' ? await generarDocumentoAcademico({ ...otraConv.solicitud, docenteId: D }, deps(cO, almO, archivos())) : null
  verificar(ajO?.estado === 'listo' && ajO.valoracion.numero === 2 && ajO.valoracion.ajuste === 'aplicado' && cO.llamadas.length === 1 && almO.todas.length === 2, '13b. Ese ajuste versiona la valoración existente (versión 2, una llamada), sin crear un documento duplicado')
  const grupal = await resolverAjusteAcademico(baseAjuste(vacia, clasif({ documento_objetivo: 'reporte_evaluacion_grupo', instruccion_ajuste: 'Hazlo más formal', preferencias_redaccion: { registro: 'formal' } }), guardados([{ tipo: 'reporte_grupal', alumnoId: null, alcance: { tipo: 'ciclo' } }])))
  verificar(grupal.tipo === 'solicitud' && grupal.solicitud.tipo === 'reporte_grupal' && grupal.solicitud.alumnoId === null && llamadasConsulta.at(-1)?.alumnoId === null, '13c. Reporte grupal nombrado: se resuelve por la identidad canónica del grupo activo')
  const conFichaCiclo = referentesDeMensajes([tarjeta(REF())])
  const ambos = guardados([{ tipo: 'ficha_descriptiva', alumnoId: ANA, alcance: { tipo: 'ciclo' } }, { tipo: 'ficha_descriptiva', alumnoId: ANA, alcance: { tipo: 'periodo', id: P1 } }])
  const porPeriodo = await resolverAjusteAcademico(baseAjuste(conFichaCiclo, explicitaAna({ periodo_documento_academico: 'primer trimestre' }), ambos))
  const periodoInexistente = await resolverAjusteAcademico(baseAjuste(conFichaCiclo, explicitaAna({ periodo_documento_academico: 'primer trimestre' }), guardados([{ tipo: 'ficha_descriptiva', alumnoId: ANA, alcance: { tipo: 'ciclo' } }])))
  verificar(porPeriodo.tipo === 'solicitud' && porPeriodo.solicitud.alcance.tipo === 'periodo' && (porPeriodo.solicitud.alcance as { id: string }).id === P1 && porPeriodo.etiquetaAlcance === 'Primer Trimestre' && periodoInexistente.tipo === 'pregunta' && periodoInexistente.texto.includes('Aún no existe') && periodoInexistente.texto.includes('Primer Trimestre'), '13d. Periodo explícito distinto del referente anterior: tiene prioridad; si ese alcance no existe, se dice (sin usar el del ciclo)')
  const varios = await resolverAjusteAcademico(baseAjuste(vacia, explicitaAna(), ambos))
  const hist = [{ role: 'user' as const, content: 'Haz más breve la ficha descriptiva de Ana y usa lenguaje sencillo para los padres' }, { role: 'assistant' as const, content: varios.tipo === 'pregunta' ? varios.texto : '' }]
  const cont = continuacionDeAclaracion(hist)
  const elegida = await resolverAjusteAcademico({ ...baseAjuste(vacia, explicitaAna({ instruccion_ajuste: null, preferencias_redaccion: null, periodo_documento_academico: 'la del primer trimestre' }), ambos), continuacion: cont })
  verificar(varios.tipo === 'pregunta' && varios.texto.includes('la del ciclo escolar o la de Primer Trimestre') && cont?.instruccion === hist[0].content && elegida.tipo === 'solicitud' && (elegida.solicitud.alcance as { id: string }).id === P1 && elegida.solicitud.instruccionDocente === hist[0].content, '13e. Varios alcances: solo se aclara el alcance; la respuesta continúa el ajuste original sin repetirlo')
  const inexistente = await resolverAjusteAcademico(baseAjuste(vacia, explicitaAna(), sinGuardados))
  const fallida = await resolverAjusteAcademico(baseAjuste(vacia, explicitaAna(), async () => ({ ok: false })))
  verificar(inexistente.tipo === 'pregunta' && inexistente.texto.startsWith('Aún no existe la ficha descriptiva de Ana López Pérez') && fallida.tipo === 'pregunta' && fallida.texto.startsWith('No pude consultar') && !fallida.texto.includes('no existe'), '13f. Documento inexistente vs. consulta fallida: nunca se afirma que no existe cuando falló la consulta')
  const consultasSb: unknown[][] = []
  const sbConsulta = (data: unknown[] | null, error: unknown = null) => ({ from: (tabla: string) => { consultasSb.push(['from', tabla]); const q: Record<string, unknown> = {}; for (const m of ['select', 'eq', 'in', 'is']) q[m] = (...a: unknown[]) => { consultasSb.push([m, ...a]); return q }; q.then = (ok: (x: unknown) => unknown) => Promise.resolve({ data, error }).then(ok); return q } }) as unknown as SupabaseClient
  const { consultaAlcancesCanonicos } = await import('../lib/asistente/documentoAcademicoChat')
  const rC = await consultaAlcancesCanonicos(sbConsulta([{ tipo: 'ficha_descriptiva', alumno_id: ANA, alcance_tipo: 'periodo', periodo_id: P1 }, { tipo: 'ficha_descriptiva', alumno_id: ANA, alcance_tipo: 'periodo', periodo_id: P1 }]), D, G, C)({ tipos: ['ficha_descriptiva'], alumnoId: ANA })
  const rE = await consultaAlcancesCanonicos(sbConsulta(null, { message: 'red' }), D, G, C)({ tipos: ['ficha_descriptiva'], alumnoId: ANA })
  const filtro = (k: string) => consultasSb.find((x) => x[0] === 'eq' && x[1] === k)?.[2]
  const otroAlumno = await resolverAjusteAcademico(baseAjuste(vacia, explicitaAna(), guardados([{ tipo: 'ficha_descriptiva', alumnoId: LUIS, alcance: { tipo: 'ciclo' } }])))
  verificar(rC.ok && rC.items.length === 1 && !rE.ok && filtro('docente_id') === D && filtro('grupo_id') === G && filtro('ciclo_escolar_id') === C && filtro('estado') === 'completa' && filtro('alumno_id') === ANA && otroAlumno.tipo === 'pregunta', '13g. Aislamiento: consulta por docente, grupo y ciclo activos y alumno (RLS del docente); documentos de otro alumno no se toman')
  const n0 = llamadasConsulta.length
  const implConRef = await resolverAjusteAcademico(baseAjuste(soloFicha, clasif(), guardados([])))
  const implSinRef = await resolverAjusteAcademico(baseAjuste(vacia, clasif(), guardados([{ tipo: 'ficha_descriptiva', alumnoId: ANA, alcance: { tipo: 'ciclo' } }])))
  verificar(implConRef.tipo === 'solicitud' && implConRef.solicitud.alumnoId === ANA && implSinRef.tipo === 'pregunta' && llamadasConsulta.length === n0, '13h. Ajuste implícito: con referente inmediato procede; sin él pregunta, sin consultar documentos por su cuenta')

  // 14. Privacidad semántica: nombres reales enmascarados, palabras comunes conservadas.
  const N = ['E2E colibrí-turquesa Alumna Dos', 'Ana López Pérez', 'Rosa María Cruz']
  const sz = (x: string) => sanearTextoLibre(x, N)
  verificar(sz('Agrega dos recomendaciones prácticas') === 'Agrega dos recomendaciones prácticas' && sz('una rosa en el jardín y la cruz roja') === 'una rosa en el jardín y la cruz roja' && sz('alumna atenta en la clase') === 'alumna atenta en la clase', '14a. Números, artículos y palabras comunes que coinciden con un nombre se conservan')
  verificar(sz('Haz más breve la ficha de Alumna Dos') === 'Haz más breve la ficha de [dato omitido]' && sz('la ficha de Dos está lista') === 'la ficha de [dato omitido] está lista' && sz('Habló con Rosa y con López') === 'Habló con [dato omitido] y con [dato omitido]' && sz('ana lopez perez participó') === '[dato omitido] participó' && sz('Ana narra con detalle') === '[dato omitido] narra con detalle' && sz('CURP HESD170823HSRRNYA1, correo a@b.mx') === 'CURP [dato omitido], correo [dato omitido]', '14b. Nombres completos, partes del nombre usadas como nombre propio, CURP y correos se enmascaran')
  const pNom = prepararContextoAlumno({ ...expediente(4), alumno: { ...expediente(4).alumno, nombre: 'E2E colibrí-turquesa Alumna Dos' } }, 'ficha_descriptiva', { tipo: 'ciclo' })
  const conDos = SALIDA('Proponer dos actividades breves de escritura en parejas para revisar el inicio y el cierre.')
  const conNombre = SALIDA('Invitar a Alumna Dos a leer en voz alta un cuento corto con su familia en casa.')
  verificar(!validarSalidaIA(conDos, pNom).some((e) => e.motivo.includes('nombre personal')) && validarSalidaIA(conNombre, pNom).some((e) => e.motivo.includes('nombre personal')), '14c. El validador ya no confunde «dos» con un nombre; sí rechaza el nombre real')

  // 15. Operaciones: agregar dos recomendaciones a tres existentes con preferencia breve.
  const REC3 = ['Leer juntos en casa un cuento corto y platicar qué pasó en la historia.', 'Pedirle que cuente con sus palabras un cuento que haya escuchado.', 'Escribir juntos una lista breve de palabras nuevas del cuento.']
  const conRecs = (recs: string[], o: Partial<SalidaIA> = {}): SalidaIA => ({ ...SALIDA(), recomendaciones: recs.map((texto) => ({ texto, evidencias: ['P1.4'] })), ...o })
  const almOp = almacenEnMemoria(), archO = archivos()
  await generarDocumentoAcademico(FICHA, deps(cliente([conRecs(REC3)]), almOp, archO))
  await generarDocumentoAcademico({ ...FICHA, instruccionDocente: 'Hazla breve y sencilla para las familias', preferenciasRedaccion: { extension: 'breve', registro: 'sencillo', destinatario: 'familias' } }, deps(cliente([conRecs(REC3, { fortalezas: [{ texto: 'Narra con claridad las historias de su comunidad.', evidencias: ['P1.1'] }] })]), almOp, archO))
  const v2o = almOp.todas[almOp.todas.length - 1]
  const REC5 = [...REC3, 'Jugar a inventar el final de un cuento conocido durante la cena.', 'Dibujar la parte favorita del cuento y explicarla en voz alta.']
  const cAg = cliente([conRecs(REC5, { fortalezas: v2o.interpretaciones.fortalezas })])
  const op = operacionValida({ tipo: 'agregar', seccion: 'recomendaciones', cantidad: 2 })
  const ag = await generarDocumentoAcademico({ ...FICHA, instruccionDocente: 'Agrega dos recomendaciones prácticas para casa', operacion: op }, deps(cAg, almOp, archO))
  const v3o = almOp.todas[almOp.todas.length - 1]
  const promptAg = String(cAg.llamadas[0]?.messages[0].content)
  verificar(ag.estado === 'listo' && ag.valoracion.numero === 3 && v3o.recomendaciones.generales.length === 5 && REC3.every((x) => v3o.recomendaciones.generales.some((r) => r.texto === x)) && JSON.stringify(v3o.interpretaciones.fortalezas) === JSON.stringify(v2o.interpretaciones.fortalezas) && JSON.stringify(v3o.evidencias) === JSON.stringify(v2o.evidencias) && JSON.stringify(v3o.preferenciasRedaccion) === JSON.stringify({ extension: 'breve', registro: 'sencillo', destinatario: 'familias' }) && promptAg.includes('"tipo":"agregar"') && promptAg.includes('"cantidad":2'), '15a. Agregar dos a tres con «breve» activa: conserva las tres, agrega dos (5), sin tocar otras secciones ni evidencias; la operación viaja como dato')
  const almF = almacenEnMemoria(), archF = archivos()
  await generarDocumentoAcademico(FICHA, deps(cliente([conRecs(REC3)]), almF, archF))
  const reformuladas = conRecs(['Leer en casa un cuento breve y conversar sobre la historia.', 'Contar con sus palabras un cuento que escuchó.', 'Anotar palabras nuevas del cuento.'])
  const cF = cliente([reformuladas, reformuladas])
  const falla = await generarDocumentoAcademico({ ...FICHA, instruccionDocente: 'Agrega dos recomendaciones', operacion: op }, deps(cF, almF, archF))
  const msgFalla = await atenderDocumentoAcademico({ tipo: 'solicitud', solicitud: FICHA, sujeto: 'Ana López Pérez', etiquetaAlcance: 'el ciclo escolar', esAjuste: true }, { sbDocente: {} as SupabaseClient, docenteId: D, generar: async () => falla })
  verificar(falla.estado === 'error' && cF.llamadas.length === 2 && almF.todas.length === 1 && archF.filas.length === 2 && String(cF.llamadas[1].messages[2].content).includes('se pidió agregar 2') && msgFalla.startsWith('No pude aplicar el ajuste') && !msgFalla.includes('[[DOCUMENTO_ARCHIVO'), '15b. Operación incumplida dos veces: un solo reintento, sin versión ni archivos nuevos, y no se afirma que se realizó')
  const cReint = cliente([reformuladas, conRecs(REC5)])
  const recupera = await generarDocumentoAcademico({ ...FICHA, instruccionDocente: 'Agrega dos recomendaciones', operacion: op }, deps(cReint, almF, archF))
  verificar(recupera.estado === 'listo' && cReint.llamadas.length === 2 && almF.todas[almF.todas.length - 1].recomendaciones.generales.length === 5, '15c. Si el reintento cumple la operación, se guarda la versión correcta')
  const elim = await generarDocumentoAcademico({ ...FICHA, instruccionDocente: 'Quita la última recomendación', operacion: operacionValida({ tipo: 'eliminar', seccion: 'recomendaciones', cantidad: 1 }) }, deps(cliente([conRecs(REC5.slice(0, 4))]), almF, archF))
  const toca = await generarDocumentoAcademico({ ...FICHA, instruccionDocente: 'Cambia una recomendación', operacion: operacionValida({ tipo: 'sustituir', seccion: 'recomendaciones', cantidad: 1 }) }, deps(cliente([conRecs([...REC5.slice(0, 3), 'Visitar la biblioteca pública y elegir un cuento juntos.'], { fortalezas: [{ texto: 'Fortaleza reescrita sin que se pidiera en esta ocasión.', evidencias: ['P1.1'] }] }), conRecs([...REC5.slice(0, 3), 'Visitar la biblioteca pública y elegir un cuento juntos.'], { fortalezas: [{ texto: 'Fortaleza reescrita sin que se pidiera en esta ocasión.', evidencias: ['P1.1'] }] })]), almF, archF))
  const resum = await generarDocumentoAcademico({ ...FICHA, instruccionDocente: 'Resume las recomendaciones', operacion: operacionValida({ tipo: 'resumir', seccion: 'recomendaciones', cantidad: null }) }, deps(cliente([conRecs(['Leer juntos un cuento corto en casa cada noche.', 'Contar con sus palabras un cuento escuchado.', 'Anotar juntos las palabras nuevas del cuento.', 'Inventar juntos el final de un cuento conocido.'])]), almF, archF))
  verificar(elim.estado === 'listo' && almF.todas.at(-2)?.recomendaciones.generales.length === 4 && toca.estado === 'error' && resum.estado === 'listo', '15d. Eliminar conserva el resto; cambiar una sección no pedida se rechaza; resumir reduce la extensión')
  verificar(operacionValida({ tipo: 'borrar', seccion: 'x', cantidad: 2 }) === null && operacionValida({ tipo: 'agregar', seccion: 'inventada', cantidad: 2.5 })?.cantidad === null && operacionValida({ tipo: 'agregar', seccion: 'inventada', cantidad: 50 })?.seccion === null, '15e. Operación validada: tipos, secciones y cantidades fuera de rango se descartan')
  const conOp = await resolverAjusteAcademico(baseAjuste(soloFicha, clasif({ instruccion_ajuste: 'Agrega dos recomendaciones', preferencias_redaccion: null, operacion_ajuste: 'agregar', seccion_ajuste: 'recomendaciones', cantidad_ajuste: 2 })))
  verificar(conOp.tipo === 'solicitud' && JSON.stringify(conOp.solicitud.operacion) === JSON.stringify({ tipo: 'agregar', seccion: 'recomendaciones', cantidad: 2 }), '15f. La operación del clasificador llega estructurada a la solicitud (no depende del texto saneado)')

  // 17. Casos límite.
  verificar(sz('Rosa participó mucho hoy') === '[dato omitido] participó mucho hoy' && sz('Dos leyó en voz alta') === '[dato omitido] leyó en voz alta' && sz('la ficha de rosa') === 'la ficha de [dato omitido]' && sz('el reporte de dos') === 'el reporte de [dato omitido]' && sz('habló con rosa en el recreo') === 'habló con [dato omitido] en el recreo' && sz('agrega dos recomendaciones a la ficha de alumna dos') === 'agrega dos recomendaciones a la ficha de [dato omitido]' && sz('agrega dos recomendaciones y una rosa de papel') === 'agrega dos recomendaciones y una rosa de papel', '17a. Privacidad: inicio de oración, minúsculas en referencias explícitas y complemento de persona se enmascaran; cantidades y palabras comunes se conservan')
  const conDosInicio = SALIDA('Dos actividades breves de escritura en parejas ayudan a revisar el inicio y el cierre.')
  const opDos = await resolverAjusteAcademico(baseAjuste(soloFicha, clasif({ instruccion_ajuste: 'Dos recomendaciones más, por favor', preferencias_redaccion: null, operacion_ajuste: 'agregar', seccion_ajuste: 'recomendaciones', cantidad_ajuste: 2 })))
  verificar(sz('Dos recomendaciones más, por favor') === '[dato omitido] recomendaciones más, por favor' && opDos.tipo === 'solicitud' && opDos.solicitud.operacion?.cantidad === 2 && !validarSalidaIA(conDosInicio, pNom).some((e) => e.motivo.includes('nombre personal')), '17b. Si la protección enmascara «Dos» al inicio, la intención se conserva en la operación estructurada (cantidad 2); la redacción generada que empieza con un número no se rechaza')
  // Ediciones sucesivas sobre la v3 de 15a (5 recomendaciones, «breve» activa).
  const FORT2 = [{ texto: 'Narra con claridad y orden las historias de su comunidad.', evidencias: ['P1.1'] }]
  const cSig = cliente([conRecs(REC5, { fortalezas: FORT2 })])
  const sig = await generarDocumentoAcademico({ ...FICHA, instruccionDocente: 'Reformula la fortaleza', operacion: operacionValida({ tipo: 'reformular', seccion: 'fortalezas', cantidad: null }) }, deps(cSig, almOp, archO))
  const v4o = almOp.todas[almOp.todas.length - 1]
  verificar(sig.estado === 'listo' && cSig.llamadas.length === 1 && v4o.numero === 4 && v4o.recomendaciones.generales.length === 5 && REC5.every((x, k) => v4o.recomendaciones.generales[k].texto === x) && JSON.stringify(v4o.preferenciasRedaccion) === JSON.stringify(v3o.preferenciasRedaccion), '17c. Edición posterior de otra sección: no reimpone el máximo de 3 con «breve» y conserva las 5 recomendaciones')
  const cPierde = cliente([conRecs(REC3, { fortalezas: FORT2 }), conRecs(REC3, { fortalezas: FORT2 })])
  const pierde = await generarDocumentoAcademico({ ...FICHA, instruccionDocente: 'Reformula la fortaleza', operacion: operacionValida({ tipo: 'reformular', seccion: 'fortalezas', cantidad: null }) }, deps(cPierde, almOp, archO))
  const cGeneral = cliente([conRecs(REC3), conRecs(REC3)])
  const general = await generarDocumentoAcademico({ ...FICHA, instruccionDocente: 'Hazla más clara' }, deps(cGeneral, almOp, archO))
  verificar(pierde.estado === 'error' && general.estado === 'error' && almOp.todas.length === 4 && cGeneral.llamadas.length === 2 && String(cPierde.llamadas[1].messages[2].content).includes('cambió una sección') , '17d. Si una edición posterior elimina las recomendaciones nuevas (con operación o sin ella), se rechaza y no se guarda versión')
  const invalida = await resolverAjusteAcademico(baseAjuste(soloFicha, clasif({ instruccion_ajuste: 'Agrega cincuenta recomendaciones', preferencias_redaccion: null, operacion_ajuste: 'agregar', seccion_ajuste: 'recomendaciones', cantidad_ajuste: 50 })))
  const cero = await resolverAjusteAcademico(baseAjuste(soloFicha, clasif({ instruccion_ajuste: 'Agrega cero recomendaciones', preferencias_redaccion: null, operacion_ajuste: 'agregar', seccion_ajuste: 'recomendaciones', cantidad_ajuste: 0 })))
  const tipoMalo = await resolverAjusteAcademico(baseAjuste(soloFicha, clasif({ instruccion_ajuste: 'Duplica', preferencias_redaccion: null, operacion_ajuste: 'duplicar' as never, seccion_ajuste: null, cantidad_ajuste: null })))
  const cTope = cliente([])
  const tope = await generarDocumentoAcademico({ ...FICHA, instruccionDocente: 'Agrega diez recomendaciones', operacion: operacionValida({ tipo: 'agregar', seccion: 'recomendaciones', cantidad: 10 }) }, deps(cTope, almOp, archO))
  const msgTope = await atenderDocumentoAcademico({ tipo: 'solicitud', solicitud: FICHA, sujeto: 'Ana López Pérez', etiquetaAlcance: 'el ciclo escolar', esAjuste: true }, { sbDocente: {} as SupabaseClient, docenteId: D, generar: async () => tope })
  verificar(invalida.tipo === 'solicitud' && invalida.solicitud.operacion?.cantidad === 50 && cero.tipo === 'solicitud' && cero.solicitud.operacion?.cantidad === 0 && tipoMalo.tipo === 'pregunta' && tope.estado === 'error' && tope.capacidad?.disponible === 7 && cTope.llamadas.length === 0 && almOp.todas.length === 4 && msgTope === 'La ficha descriptiva de Ana López Pérez del ciclo escolar ya tiene cinco recomendaciones. Puedo agregar hasta siete más. ¿Cuántas quieres agregar?', '17e. Operación inválida o fuera del límite técnico: se aclara o se rechaza sin llamar al modelo; nunca se vuelve una reformulación general')

  // 18. Operaciones locales vs. preferencias globales.
  const pBreveAmplia = { extension: 'amplia' as const }
  const local = preferenciasDeAjuste(pBreveAmplia, operacionValida({ tipo: 'ampliar', seccion: 'fortalezas', cantidad: null }), 'Amplía el apartado de fortalezas con un lenguaje sencillo')
  const global = preferenciasDeAjuste(pBreveAmplia, null, 'Haz toda la ficha más amplia')
  const mixta = preferenciasDeAjuste({ extension: 'amplia', registro: 'formal' }, operacionValida({ tipo: 'ampliar', seccion: 'fortalezas', cantidad: null }), 'Amplía las fortalezas y haz toda la ficha más formal')
  const localGlobal = preferenciasDeAjuste(pBreveAmplia, operacionValida({ tipo: 'ampliar', seccion: 'fortalezas', cantidad: null }), 'Amplía las fortalezas y haz toda la ficha más amplia')
  const reformLocal = preferenciasDeAjuste({ registro: 'formal' }, operacionValida({ tipo: 'reformular', seccion: 'recomendaciones', cantidad: null }), 'Reformula las recomendaciones de forma más formal')
  verificar(local.extension === undefined && global.extension === 'amplia' && mixta.extension === undefined && mixta.registro === 'formal' && localGlobal.extension === 'amplia' && reformLocal.registro === undefined, '18a. «Amplía las fortalezas» es local (no cambia la extensión global); «toda la ficha más amplia» es global; la mixta conserva solo la preferencia global explícita')
  const resLocal = await resolverAjusteAcademico(baseAjuste(soloFicha, clasif({ instruccion_ajuste: 'Amplía el apartado de fortalezas con un lenguaje sencillo para los padres de familia', preferencias_redaccion: { extension: 'amplia', registro: 'sencillo', destinatario: 'familias' }, operacion_ajuste: 'ampliar', seccion_ajuste: 'fortalezas', cantidad_ajuste: null })))
  verificar(resLocal.tipo === 'solicitud' && JSON.stringify(resLocal.solicitud.preferenciasRedaccion) === JSON.stringify({ registro: 'sencillo', destinatario: 'familias' }), '18b. Protección del servidor: aunque el clasificador marque extensión «amplia» al ampliar una sección, no llega a la solicitud; registro y destinatario sí')
  // Preferencias acumuladas: «breve» de la versión vigente se conserva tras ampliar una sección.
  const almP = almacenEnMemoria(), archP = archivos()
  await generarDocumentoAcademico(FICHA, deps(cliente([conRecs(REC3)]), almP, archP))
  await generarDocumentoAcademico({ ...FICHA, instruccionDocente: 'Hazla breve', preferenciasRedaccion: { extension: 'breve', registro: 'sencillo' } }, deps(cliente([conRecs(REC3, { fortalezas: [{ texto: 'Narra historias de su comunidad con orden.', evidencias: ['P1.1'] }] })]), almP, archP))
  // Ampliar desarrolla la redacción con los mismos elementos (aquí, 1).
  const FORT4 = [{ texto: 'Narra historias de su comunidad con orden, recupera los personajes principales y explica con sus palabras lo que sucede al inicio y al final.', evidencias: ['P1.1'] }]
  const ampl = await generarDocumentoAcademico({ ...FICHA, instruccionDocente: 'Amplía las fortalezas', operacion: operacionValida({ tipo: 'ampliar', seccion: 'fortalezas', cantidad: null }), ...(resLocal.tipo === 'solicitud' ? { preferenciasRedaccion: resLocal.solicitud.preferenciasRedaccion } : {}) }, deps(cliente([conRecs(REC3, { fortalezas: FORT4 })]), almP, archP))
  verificar(ampl.estado === 'listo' && JSON.stringify(almP.todas.at(-1)?.preferenciasRedaccion) === JSON.stringify({ extension: 'breve', registro: 'sencillo', destinatario: 'familias' }), '18c. Tras ampliar una sección, la extensión acumulada «breve» se conserva; solo se suman las preferencias pedidas expresamente')

  // 19. Aclaración de cantidad: capacidad real y continuación.
  const cCap = cliente([])
  const cap = await generarDocumentoAcademico({ ...FICHA, instruccionDocente: 'Agrega 50 recomendaciones nuevas a la ficha descriptiva.', operacion: operacionValida({ tipo: 'agregar', seccion: 'recomendaciones', cantidad: 50 }) }, deps(cCap, almOp, archO))
  const versionesAntes = almOp.todas.length, archivosAntes = archO.filas.length
  const msgCap = await atenderDocumentoAcademico({ tipo: 'solicitud', solicitud: FICHA, sujeto: null, etiquetaAlcance: 'el ciclo escolar', esAjuste: true }, { sbDocente: {} as SupabaseClient, docenteId: D, generar: async () => cap })
  verificar(cap.estado === 'error' && cap.capacidad?.existentes === 5 && cap.capacidad.disponible === 7 && cCap.llamadas.length === 0 && msgCap === 'La ficha descriptiva del ciclo escolar ya tiene cinco recomendaciones. Puedo agregar hasta siete más. ¿Cuántas quieres agregar?', '19a. 50 sobre 5 existentes: sin llamar al modelo ni guardar, «ya tiene cinco… Puedo agregar hasta siete más. ¿Cuántas quieres agregar?»')
  const histCant = [{ role: 'user' as const, content: 'Agrega 50 recomendaciones nuevas a la ficha descriptiva.' }, { role: 'assistant' as const, content: msgCap }]
  const contCant = continuacionDeAclaracion(histCant, 'tres')
  const resCont = await resolverAjusteAcademico({ ...baseAjuste(soloFicha, clasif({ instruccion_ajuste: 'tres', preferencias_redaccion: null, operacion_ajuste: null, seccion_ajuste: null, cantidad_ajuste: null })), continuacion: contCant })
  const REC8 = [...REC5, 'Leer juntos las etiquetas de los productos durante las compras.', 'Escribir una nota breve para un familiar sobre el día en la escuela.', 'Escuchar un cuento grabado y comentar el personaje favorito.']
  const cCont = cliente([conRecs(REC8, { fortalezas: almOp.todas.at(-1)!.interpretaciones.fortalezas })])
  const hecho = resCont.tipo === 'solicitud' ? await generarDocumentoAcademico({ ...resCont.solicitud, docenteId: D }, deps(cCont, almOp, archO)) : null
  verificar(JSON.stringify(contCant?.operacion) === JSON.stringify({ tipo: 'agregar', seccion: 'recomendaciones', cantidad: 3, confirmada: true }) && resCont.tipo === 'solicitud' && resCont.solicitud.instruccionDocente === 'Agrega 50 recomendaciones nuevas a la ficha descriptiva.' && hecho?.estado === 'listo' && cCont.llamadas.length === 1 && String(cCont.llamadas[0].messages[0].content).includes('"cantidad":3') && almOp.todas.length === versionesAntes + 1 && archO.filas.length === archivosAntes + 2 && almOp.todas.at(-1)!.recomendaciones.generales.length === 8 && REC5.every((x) => almOp.todas.at(-1)!.recomendaciones.generales.some((r) => r.texto === x)), '19b. «tres»: continúa la misma operación y sección sobre el mismo documento (8 recomendaciones, las 5 anteriores intactas)')
  const histEncadenado = [...histCant, { role: 'user' as const, content: 'diez' }, { role: 'assistant' as const, content: msgCap }]
  const contEnc = continuacionDeAclaracion(histEncadenado, 'dos')
  verificar(contEnc?.operacion?.cantidad === 2 && contEnc.instruccion.startsWith('Agrega 50 recomendaciones') && continuacionDeAclaracion(histCant, '¿qué recomendaciones tiene?') === null && continuacionDeAclaracion(histCant, 'tres o cuatro') === null && cantidadDeRespuesta('agrega 3') === 3 && cantidadDeRespuesta('una') === 1, '19c. Aclaraciones encadenadas conservan la instrucción original; una respuesta sin una cantidad única no se toma como continuación')
  const lleno = aclaracionCantidad('La ficha descriptiva', 'del ciclo escolar', { tipo: 'agregar', seccion: 'recomendaciones', existentes: 12, disponible: 0, pedida: 1 })
  verificar(lleno.includes('el máximo por sección') && continuacionDeAclaracion([histCant[0], { role: 'assistant', content: lleno }], 'dos') === null && aclaracionCantidad('La ficha descriptiva', 'del ciclo escolar', { tipo: 'eliminar', seccion: 'fortalezas', existentes: 2, disponible: 2, pedida: 5 }) === 'La ficha descriptiva del ciclo escolar ya tiene dos fortalezas. Puedo quitar hasta dos. ¿Cuántas quieres quitar?', '19d. Sección llena: se informa sin ofrecer continuación; quitar más de los existentes se aclara con la cantidad real')
  const ruta = readFileSync('app/api/chat/route.ts', 'utf-8')
  verificar(ruta.includes('const continuacionAcademica = continuacionDeAclaracion(historialMensajes,') && ruta.includes("|| continuacionAcademica?.operacion) && userId") && ruta.includes('continuacion: continuacionAcademica,'), '19e. La ruta reutiliza la continuación existente para entrar al ajuste aunque el clasificador no reconozca «tres»')

  // 20. Documento activo al reabrir (referentes estructurados persistidos).
  process.env.NEXT_PUBLIC_SUPABASE_URL ??= 'https://ejemplo.supabase.co'
  process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY ??= 'x'
  const { documentoVigente, elegirDocumentoActivo } = await import('../lib/asistente/persistencia')
  const archivoAcad = (formato: string, ref = true) => ({ tipo: formato, url: '', nombre: `ficha.${formato}`, archivoId: `a-${formato}`, tipoDocumento: 'ficha_descriptiva', ...(ref ? { referente: REF() } : {}) })
  const m = (id: string, creadoEn: number, o: Record<string, unknown>) => ({ id, rol: 'asistente', creadoEn, texto: '', ...o }) as never
  const ordinario = m('doc', 1, { texto: '📄 CITATORIO A PADRES DE FAMILIA\n\nTexto.' })
  const tarjetaV5 = m('v5', 2, { texto: 'Listo. Ajusté la ficha descriptiva (versión 5).', archivo: archivoAcad('pdf'), archivos: [archivoAcad('pdf'), archivoAcad('word')] })
  const aclaracion = m('acl', 3, { texto: msgCap })
  const reabierta = elegirDocumentoActivo({ id: 'v5', texto: 'Listo. Ajusté la ficha descriptiva (versión 5).' }, documentoVigente([ordinario, tarjetaV5, aclaracion]))
  const sinRef = documentoVigente([ordinario, m('v5', 2, { texto: 'x', archivo: archivoAcad('pdf', false) })])
  const otroDespues = documentoVigente([tarjetaV5, aclaracion, m('doc2', 4, { texto: '📄 CITATORIO A PADRES DE FAMILIA\n\nOtro.' })])
  const otraConversacion = documentoVigente([ordinario])
  verificar(reabierta?.id === 'v5' && reabierta.ultimoFormatoGenerado === undefined && documentoVigente([ordinario, tarjetaV5, aclaracion])?.ultimoFormatoGenerado === 'pdf' && sinRef?.id === 'doc' && otroDespues?.id === 'doc2' && otraConversacion?.id === 'doc', '20. Al reabrir, la tarjeta académica con referente persistido vuelve a ser el documento activo; una aclaración posterior no lo desactiva; un documento posterior sí lo releva; sin referente o en otra conversación no aplica')

  // 21. Etapa 1 — conservación del contenido (criterio reutilizable).
  const opR = (tipo: string, seccion: string | null, cantidad: number | null) => operacionValida({ tipo, seccion, cantidad })
  verificar(reglaCantidad(opR('resumir', null, null), 'recomendaciones') === 'igual' && reglaCantidad(opR('reformular', null, null), 'fortalezas') === 'igual' && reglaCantidad(opR('ampliar', null, null), 'recomendaciones') === 'igual' && reglaCantidad(opR('ampliar', 'recomendaciones', null), 'recomendaciones') === 'igual' && reglaCantidad(null, 'recomendaciones') === 'igual' && reglaCantidad(opR('agregar', null, null), 'recomendaciones') === 'no_menos' && reglaCantidad(opR('eliminar', 'recomendaciones', 1), 'recomendaciones') === 'libre' && reglaCantidad(opR('resumir', 'recomendaciones', 3), 'recomendaciones') === 'libre' && reglaCantidad(opR('resumir', 'recomendaciones', 3), 'fortalezas') === 'igual', '21a. Regla única: resumir, ampliar, reformular y ajustes generales conservan la cantidad; solo agregar, eliminar, sustituir o «deja solo N» la cambian')
  const almCons = almacenEnMemoria(), archCons = archivos()
  await generarDocumentoAcademico({ ...FICHA, preferenciasRedaccion: { extension: 'estandar' as never } }, deps(cliente([conRecs(REC5.slice(0, 4))]), almCons, archCons))
  const corta = (xs: string[]) => xs.map((x) => x.split(' ').slice(0, 7).join(' ') + '.')
  const cPierde3 = cliente([conRecs(corta(REC5.slice(0, 2))), conRecs(corta(REC5.slice(0, 2)))])
  const breveGlobal = await generarDocumentoAcademico({ ...FICHA, instruccionDocente: 'Haz toda la ficha más breve', preferenciasRedaccion: { extension: 'breve' }, operacion: opR('resumir', null, null) }, deps(cPierde3, almCons, archCons))
  const cConserva = cliente([conRecs(corta(REC5.slice(0, 4)))])
  const breveOk = await generarDocumentoAcademico({ ...FICHA, instruccionDocente: 'Haz toda la ficha más breve', preferenciasRedaccion: { extension: 'breve' }, operacion: opR('resumir', null, null) }, deps(cConserva, almCons, archCons))
  verificar(breveGlobal.estado === 'error' && cPierde3.llamadas.length === 2 && String(cPierde3.llamadas[1].messages[2].content).includes('conserva exactamente sus 4 elementos') && almCons.todas.length === 2 && breveOk.estado === 'listo' && almCons.todas.at(-1)!.recomendaciones.generales.length === 4 && almCons.todas.at(-1)!.preferenciasRedaccion?.extension === 'breve', '21b. «Haz toda la ficha más breve» con «breve» (tope 3) y 4 recomendaciones: quitar elementos se rechaza tras el único reintento; acortar conservando las 4 se guarda')
  const conR = (recs: string[]) => cliente([conRecs(recs), conRecs(recs)])
  const resSec = await generarDocumentoAcademico({ ...FICHA, instruccionDocente: 'Resume las recomendaciones', operacion: opR('resumir', 'recomendaciones', null) }, deps(conR(['Leer en casa.', 'Contar cuentos.']), almCons, archCons))
  const refSec = await generarDocumentoAcademico({ ...FICHA, instruccionDocente: 'Reformula las recomendaciones', operacion: opR('reformular', 'recomendaciones', null) }, deps(conR(['Lean juntos un cuento en casa cada noche y conversen.', 'Pidan que narre un cuento con sus palabras.', 'Anoten palabras nuevas.']), almCons, archCons))
  const ampSec = await generarDocumentoAcademico({ ...FICHA, instruccionDocente: 'Amplía las recomendaciones', operacion: opR('ampliar', 'recomendaciones', null) }, deps(conR(['Leer juntos en casa un cuento corto cada noche, conversar sobre los personajes, lo que sucedió y lo que más le gustó, y anotar sus ideas.']), almCons, archCons))
  const dejaTres = await generarDocumentoAcademico({ ...FICHA, instruccionDocente: 'Deja solo tres recomendaciones', operacion: opR('resumir', 'recomendaciones', 3) }, deps(cliente([conRecs(corta(REC5.slice(0, 3)))]), almCons, archCons))
  verificar(resSec.estado === 'error' && refSec.estado === 'error' && ampSec.estado === 'error' && dejaTres.estado === 'listo' && almCons.todas.at(-1)!.recomendaciones.generales.length === 3, '21c. Resumir, reformular o ampliar una sección no pueden quitar elementos; «deja solo tres» (cantidad explícita) sí deja 3')
  const cDejar = cliente([])
  const dejarDe = await generarDocumentoAcademico({ ...FICHA, instruccionDocente: 'Deja solo cinco recomendaciones', operacion: opR('resumir', 'recomendaciones', 5) }, deps(cDejar, almCons, archCons))
  const msgDejar = await atenderDocumentoAcademico({ tipo: 'solicitud', solicitud: FICHA, sujeto: null, etiquetaAlcance: 'el ciclo escolar', esAjuste: true }, { sbDocente: {} as SupabaseClient, docenteId: D, generar: async () => dejarDe })
  verificar(dejarDe.estado === 'error' && cDejar.llamadas.length === 0 && msgDejar === 'La ficha descriptiva del ciclo escolar ya tiene tres recomendaciones. Puedo dejar hasta tres. ¿Cuántas quieres dejar?' && JSON.stringify(continuacionDeAclaracion([{ role: 'user', content: 'Deja solo cinco recomendaciones' }, { role: 'assistant', content: msgDejar }], 'dos')?.operacion) === JSON.stringify({ tipo: 'resumir', seccion: 'recomendaciones', cantidad: 2, confirmada: true }), '21d. «Deja solo cinco» con tres existentes: se aclara sin IA y la respuesta continúa la misma operación')

  const masR = (n: number) => [...REC5, 'Visitar la biblioteca y elegir un cuento juntos.'].slice(0, n)
  const ampAgrega = await generarDocumentoAcademico({ ...FICHA, instruccionDocente: 'Amplía las recomendaciones', operacion: opR('ampliar', 'recomendaciones', null) }, deps(conR(masR(4)), almCons, archCons))
  const generalAgrega = await generarDocumentoAcademico({ ...FICHA, instruccionDocente: 'Hazla más clara' }, deps(conR(masR(4)), almCons, archCons))
  const generalAmpliaTodo = await generarDocumentoAcademico({ ...FICHA, instruccionDocente: 'Haz toda la ficha más amplia', preferenciasRedaccion: { extension: 'amplia' }, operacion: opR('ampliar', null, null) }, deps(conR(masR(5)), almCons, archCons))
  verificar(ampAgrega.estado === 'error' && generalAgrega.estado === 'error' && generalAmpliaTodo.estado === 'error' && almCons.todas.at(-1)!.recomendaciones.generales.length === 3, '21e. Ampliar una sección, ampliar todo el documento o una instrucción general no pueden agregar elementos (3 se mantienen)')

  // 22. Etapa 1 — observabilidad y privacidad de los registros.
  const registros: string[] = []
  const logOriginal = console.log, errOriginal = console.error
  console.log = (...x: unknown[]) => { registros.push(x.map(String).join(' ')) }
  console.error = (...x: unknown[]) => { registros.push('ERROR ' + x.map(String).join(' ')) }
  await clasificarNivel0('Agrega dos recomendaciones a la ficha de Ana López Pérez', { grupo_activo_id: G, ciclo_escolar_id: C, alumnos_del_grupo_activo: ALUMNOS, fecha_actual: HOY } as never, [], { messages: { create: async () => ({ content: [{ type: 'text', text: JSON.stringify({ intencion_principal: 'ajustar_documento_academico', nivel_ejecucion: 4, entidades_resueltas: { alumno_id: ANA, alumno_nombre_detectado: 'Ana López Pérez', alumno_ambiguo: false, opciones_alumno_ambiguo: [] } }) }], stop_reason: 'end_turn', usage: { input_tokens: 3100, output_tokens: 410, cache_read_input_tokens: 0, cache_creation_input_tokens: 0 } }) as never } } as never)
  const msgCap2 = await atenderDocumentoAcademico({ tipo: 'solicitud', solicitud: FICHA, sujeto: 'Ana López Pérez', etiquetaAlcance: 'el ciclo escolar', esAjuste: true }, { sbDocente: {} as SupabaseClient, docenteId: D, generar: async () => cap })
  console.log = logOriginal; console.error = errOriginal
  const uso = registros.find((x) => x.startsWith('[NIVEL0_USO]')) ?? ''
  const aclar = registros.find((x) => x.includes('aclaracion=capacidad')) ?? ''
  verificar(/modelo=claude-sonnet-4-6 ms=\d+ entrada=3100 salida=410 cache_lectura=0/.test(uso) && aclar.startsWith('[DOC_ACADEMICO] aclaracion=capacidad tipo=ficha_descriptiva op=agregar seccion=recomendaciones existentes=5 disponible=7 pedida=50') && !registros.some((x) => x.startsWith('ERROR')) && !registros.some((x) => x.includes('Ana') || x.includes(ANA) || x.includes('Agrega')) && msgCap2.includes('Ana López Pérez'), '22a. Clasificador: modelo, duración y tokens; aclaración registrada como información (no error); ningún registro con nombre, id del alumno ni texto libre')
  const v11 = almOp.todas.find((v) => v.recomendaciones.generales.length === 8)
  verificar(v11?.instruccionDocente === 'Agrega 50 recomendaciones nuevas a la ficha descriptiva.' && JSON.stringify(v11.operacion) === JSON.stringify({ tipo: 'agregar', seccion: 'recomendaciones', cantidad: 3, confirmada: true }), '22b. La versión guarda la instrucción original y, aparte, la operación con la cantidad confirmada (sin migración: campo del contenido)')
  verificar(!ruta.includes('alumno_detectado=${') && ruta.includes('alumno_resuelto=${!!clasificacion.entidades_resueltas.alumno_id}') && !/console\.(log|error)\([^\n]*alumno_id=\$\{alumnoId\}/.test(ruta) && !ruta.includes("opciones_alumno_ambiguo.join(', ')}`)") && !ruta.includes('descripcion (${descripcion})') && ruta.includes('op=${op.tipo} seccion=${op.seccion ?? \'documento\'} cantidad=${op.cantidad ?? \'ninguna\'} confirmada=${!!op.confirmada}'), '22c. Ruta: registros del clasificador sin nombres, ids de alumno ni descripciones; la operación se registra como metadatos')

  // 23. Etapa 1 — continuación sin clasificador, solo si es inequívoca.
  const ALUM_DEL = [...ALUMNOS, { alumno_id: u(11), nombre_completo: 'María del Carmen Ruiz' }]
  const idFicha = identidadDeAclaracion('La ficha descriptiva de María del Carmen Ruiz del Primer Trimestre ya tiene cinco recomendaciones. Puedo agregar hasta siete más. ¿Cuántas quieres agregar?', ALUM_DEL)
  const idGrupo = identidadDeAclaracion('El reporte de evaluación del grupo del ciclo escolar ya tiene dos estrategias de reforzamiento. Puedo agregar hasta diez más. ¿Cuántas quieres agregar?', ALUM_DEL)
  const idSinPeriodo = identidadDeAclaracion('La ficha descriptiva de Ana López Pérez de los proyectos sin periodo asignado ya tiene cinco recomendaciones. Puedo agregar hasta siete más. ¿Cuántas quieres agregar?', ALUM_DEL)
  const idDesconocido = identidadDeAclaracion('La ficha descriptiva de Pedro Gómez del ciclo escolar ya tiene cinco recomendaciones. Puedo agregar hasta siete más. ¿Cuántas quieres agregar?', ALUM_DEL)
  verificar(JSON.stringify(idFicha) === JSON.stringify({ documentoObjetivo: 'ficha_descriptiva', alumnoId: u(11), alumnoNombre: 'María del Carmen Ruiz', periodo: 'Primer Trimestre' }) && idGrupo?.documentoObjetivo === 'reporte_evaluacion_grupo' && idGrupo.alumnoId === null && idGrupo.periodo === 'del ciclo escolar' && idSinPeriodo === null && idDesconocido === null, '23a. La aclaración identifica tipo, alumno exacto del grupo y alcance; sin periodo asignado o alumno desconocido → no se omite el clasificador')
  verificar(cantidadDeRespuesta('Tres') === 3 && cantidadDeRespuesta('solo dos, por favor') === 2 && cantidadDeRespuesta('tres pero hazla formal') === null && cantidadDeRespuesta('dame tres ideas para la clase') === null && cantidadDeRespuesta('mejor quita una fortaleza') === null && continuacionDeAclaracion(histCant, 'tres pero hazla formal') === null, '23b. Solo una respuesta que únicamente indica la cantidad es continuación; respuestas ambiguas, otra petición o cambio de intención siguen el flujo normal')
  const { clasificacionContinuacionAcademica } = await import('../lib/clasificadorNivel0')
  const msgAna = 'La ficha descriptiva de Ana López Pérez del ciclo escolar ya tiene cinco recomendaciones. Puedo agregar hasta siete más. ¿Cuántas quieres agregar?'
  const idAna = identidadDeAclaracion(msgAna, ALUMNOS)!
  const refsLuis = referentesDeMensajes([tarjeta(REF({ alumnoId: LUIS, inscripcionId: u(12), clave: 'b'.repeat(64) })), tarjeta(REF())])
  const sinClasif = await resolverAjusteAcademico({ ...baseAjuste(refsLuis, clasificacionContinuacionAcademica(idAna) as never), continuacion: continuacionDeAclaracion([{ role: 'user', content: 'Agrega 50 recomendaciones a la ficha de Ana' }, { role: 'assistant', content: msgAna }], 'tres') })
  verificar(sinClasif.tipo === 'solicitud' && sinClasif.solicitud.alumnoId === ANA && sinClasif.solicitud.alcance.tipo === 'ciclo' && JSON.stringify(sinClasif.solicitud.operacion) === JSON.stringify({ tipo: 'agregar', seccion: 'recomendaciones', cantidad: 3, confirmada: true }) && sinClasif.solicitud.instruccionDocente === 'Agrega 50 recomendaciones a la ficha de Ana', '23c. Sin clasificador: retoma el documento de la aclaración (Ana), no el referente inmediato (Luis), con la misma operación y la cantidad confirmada')
  verificar(/: preguntaContenido\n\s+\? clasificacionPreguntaPlaneacion\(\)\n\s+: identidadContinuacion\n\s+\? clasificacionContinuacionAcademica\(identidadContinuacion\)\n\s+: consultaCanonica\n\s+\? clasificacionConsultaCanonica\(consultaCanonica\)\n\s+: await clasificarNivel0\(/.test(ruta) && ruta.includes('continuacionAcademica?.operacion && !ajusteDelTurno && !ordenAprobarPlaneacion && !consultaPlaneacion && !preguntaContenido'), '23d. La ruta omite el clasificador solo con continuación inequívoca y sin otro flujo determinista activo; si no, clasifica normalmente')

  // Aislamiento: la continuación solo usa alumnos del grupo activo de la sesión,
  // referentes del grupo/ciclo activos de ESTA conversación y el docente autenticado.
  const refsOtroGrupo = referentesDeMensajes([tarjeta(REF({ grupoId: OTRO_G }))])
  const aislada = await resolverAjusteAcademico({ ...baseAjuste(refsOtroGrupo, clasificacionContinuacionAcademica(idAna) as never), continuacion: continuacionDeAclaracion([{ role: 'user', content: 'Agrega 50 recomendaciones' }, { role: 'assistant', content: msgAna }], 'tres') })
  verificar(aislada.tipo === 'pregunta' && identidadDeAclaracion(msgAna, [{ alumno_id: LUIS, nombre_completo: 'Luis Ramírez Soto' }]) === null && ruta.includes('identidadDeAclaracion(historialMensajes[historialMensajes.length - 1]?.content ?? \'\', sesion.alumnos_del_grupo_activo)') && ruta.includes('referentesDeConversacion(supabaseUser, conversacionAcademica)') && ruta.includes('consultaAlcancesCanonicos(supabaseUser, userId, sesion.grupo_activo_id, sesion.ciclo_escolar_id)') && ruta.includes('docenteId: userId, generar:'), '23e. Aislamiento: un referente de otro grupo no se usa, un alumno fuera del grupo activo no se identifica; conversación propia, grupo/ciclo activos y docente autenticado')

  // 24. Etapa 4B — observabilidad del validador y plantilla «al reporte».
  const capturar = async (fn: () => Promise<unknown>) => {
    const lineas: string[] = []
    const original = console.log
    console.log = (...x: unknown[]) => { lineas.push(x.map(String).join(' ')) }
    try { await fn() } finally { console.log = original }
    return lineas.filter((l) => l.startsWith('[VALORACION]'))
  }
  const almObs = almacenEnMemoria(), archObs = archivos()
  await generarDocumentoAcademico(FICHA, deps(cliente([conRecs(REC3)]), almObs, archObs))
  const salidaInvalida = conRecs(['Ana López Pérez debe leer en casa un cuento corto y conversar sobre la historia.', 'Ana López Pérez debe leer en casa un cuento corto y conversar sobre la historia.'])
  const dosRechazos = await capturar(() => generarDocumentoAcademico({ ...FICHA, instruccionDocente: 'Reformula la ficha' }, deps(cliente([salidaInvalida, salidaInvalida]), almObs, archObs)))
  const sinContenido = dosRechazos.every((l) => !/Ana|López|cuento|historia|P1\.|casa/.test(l))
  const reglas = dosRechazos.map((l) => JSON.parse(l.slice(l.indexOf('reglas=') + 7)) as Record<string, number>)
  verificar(dosRechazos.length === 2 && dosRechazos[0].includes('intento=1') && dosRechazos[1].includes('intento=reintento') && dosRechazos.every((l) => /modelo=\S+ stop=\S+ entrada=\d+ salida=\d+ errores=\d+ reglas=\{/.test(l)) && sinContenido && reglas.every((r) => Object.keys(r).every((k) => /^[a-zA-Z]+:[a-z_]+$/.test(k))) && reglas[0]['recomendaciones:nombre_personal'] >= 1 && (reglas[0]['recomendaciones:texto_repetido'] ?? 0) + (reglas[0]['recomendaciones:redundancia'] ?? 0) >= 1 && reglas[0]['recomendaciones:conservacion_cantidad'] === 1,
    '24a. Rechazo: cada intento se registra por separado (intento=1 y reintento) con modelo, stop, tokens y solo «sección:regla → cantidad»; sin texto, nombres ni evidencias')
  const unRechazo = await capturar(() => generarDocumentoAcademico({ ...FICHA, instruccionDocente: 'Reformula la ficha de nuevo' }, deps(cliente([salidaInvalida, conRecs(['Leer en familia un cuento corto y conversar sobre la historia narrada.', 'Contar con sus palabras un cuento que haya escuchado en clase.', 'Escribir juntos una lista breve de palabras nuevas del cuento.'])]), almObs, archObs)))
  const exito = await capturar(() => generarDocumentoAcademico({ ...FICHA, alumnoId: FICHA.alumnoId, instruccionDocente: 'Hazla más formal', preferenciasRedaccion: { registro: 'formal' } }, deps(cliente([conRecs(['Leer en familia un cuento breve y comentar lo que sucedió en la historia.', 'Contar con sus propias palabras un cuento escuchado en el aula.', 'Elaborar juntos una lista de palabras nuevas tomadas del cuento.'])]), almObs, archObs)))
  verificar(unRechazo.length === 1 && unRechazo[0].includes('intento=1') && exito.length === 0, '24b. Reintento exitoso: solo se registra el intento rechazado; una validación exitosa no genera registros')
  verificar(reglaDe({ ruta: 'areasOportunidad[3]', motivo: 'ninguna evidencia citada sustenta este tipo de afirmación' }) === 'evidencia_no_sustenta' && reglaDe({ ruta: 'recomendaciones[1]', motivo: 'propone prácticamente la misma actividad que recomendaciones[0]; reformúlala' }) === 'redundancia' && reglaDe({ ruta: 'sintesis', motivo: 'establece comparaciones, tendencias o jerarquías sin respaldo en los resultados registrados' }) === 'comparacion_no_sustentada' && reglaDe({ ruta: 'x', motivo: 'menciona al docente con género; usa una forma neutral' }) === 'genero_docente' && reglaDe({ ruta: 'x', motivo: 'concluye sobre hábitos de asistencia sin registros suficientes' }) === 'asistencia_limitada' && reglaDe({ ruta: 'x', motivo: 'algo nuevo' }) === 'otra' && JSON.stringify(resumenErroresValidacion([{ ruta: 'areasOportunidad[3]', motivo: 'ninguna evidencia citada sustenta este tipo de afirmación' }, { ruta: 'areasOportunidad', motivo: 'conserva exactamente sus 4 elementos: se pidió cambiar la redacción, no la cantidad' }])) === JSON.stringify({ 'areasOportunidad:evidencia_no_sustenta': 1, 'areasOportunidad:conservacion_cantidad': 1 }),
    '24c. Códigos de regla estables derivados de los errores existentes (evidencia, cantidad, redundancia, comparación, género, asistencia; «otra» si no se reconoce)')
  const fallaGrupal = { estado: 'error', etapa: 'valoracion', mensaje: 'x', recuperable: true, referente: null, costo: null } as never
  const msgGrupal = await atenderDocumentoAcademico({ tipo: 'solicitud', solicitud: { tipo: 'reporte_grupal', grupoId: G, alumnoId: null, alcance: { tipo: 'ciclo' } } as never, sujeto: null, etiquetaAlcance: 'el ciclo escolar', esAjuste: true }, { sbDocente: {} as SupabaseClient, docenteId: D, generar: async () => fallaGrupal })
  const msgFicha = await atenderDocumentoAcademico({ tipo: 'solicitud', solicitud: FICHA, sujeto: 'Ana López Pérez', etiquetaAlcance: 'el ciclo escolar', esAjuste: true }, { sbDocente: {} as SupabaseClient, docenteId: D, generar: async () => fallaGrupal })
  verificar(msgGrupal.startsWith('No pude aplicar el ajuste que pediste al reporte de evaluación del grupo;') && !msgGrupal.includes('a el ') && msgFicha.startsWith('No pude aplicar el ajuste que pediste a la ficha descriptiva de Ana López Pérez;'), '24d. Plantilla: «al reporte de evaluación del grupo» (y «a la ficha…» sin cambio)')

  // 25. Etapa 4B — reformular: elementos base sin sustento vigente pueden retirarse.
  const pNc = prepararContextoAlumno(expediente(4), 'ficha_descriptiva', { tipo: 'ciclo' })
  const idsPol = (pol: string) => pNc.evidencias.filter((x) => x.polaridad === pol).map((x) => x.id)
  const op_ = idsPol('oportunidad')
  const area = (texto: string, evidencias: string[]) => ({ texto, evidencias })
  const AREAS_OK = [area('Requiere acompañamiento para organizar sus ideas al escribir textos breves.', [op_[0]]), area('Está en proceso de revisar y corregir sus producciones escritas con apoyo.', [op_[op_.length - 1]]), area('Necesita práctica guiada para planear la secuencia de sus narraciones.', [op_[0]])]
  const AREA_ASIS = area('La asistencia registrada es baja y conviene dar seguimiento con la familia.', ['A1'])
  const baseNc: SalidaIA = { ...SALIDA(), areasOportunidad: [...AREAS_OK, AREA_ASIS] }
  const nc = elementosNoConservables(baseNc, pNc)
  const reform = operacionValida({ tipo: 'reformular', seccion: null, cantidad: null })
  const conAreas = (areas: ReturnType<typeof area>[]) => ({ ...baseNc, areasOportunidad: areas })
  const erroresAreas = (s: SalidaIA, o = reform, n = nc) => verificarOperacion(baseNc, s, o, n).filter((e) => e.ruta === 'areasOportunidad')
  verificar(pNc.evidencias.find((x) => x.id === 'A1')?.polaridad === 'contexto' && nc.areasOportunidad === 1 && !nc.fortalezas && !nc.recomendaciones && erroresAreas(conAreas(AREAS_OK)).length === 0, `25A. 4 áreas con 1 sin sustento vigente (asistencia de un solo registro): el validador calcula 1 no conservable y acepta 3`)
  const NUEVA = area('Está en proceso de presentar oralmente sus narraciones con claridad.', [op_[1] ?? op_[0]])
  verificar(erroresAreas(conAreas([...AREAS_OK, NUEVA])).length === 0 && verificarOperacion(baseNc, conAreas([...AREAS_OK, NUEVA, NUEVA]), reform, nc).some((e) => e.ruta === 'areasOportunidad'), '25B. Sustituir la inválida por otra área sustentada: 4 se acepta (más de 4 se rechaza)')
  const dos = erroresAreas(conAreas(AREAS_OK.slice(0, 2)))
  verificar(dos.length === 1 && dos[0].motivo.startsWith('debe conservar entre 3 y 4 elementos') && reglaDe(dos[0]) === 'conservacion_cantidad', '25C. Quitar más de los no conservables (2 áreas): rechazado («entre 3 y 4», código conservacion_cantidad)')
  const baseValida: SalidaIA = { ...SALIDA(), areasOportunidad: [...AREAS_OK, NUEVA] }
  const ncValida = elementosNoConservables(baseValida, pNc)
  const tres = verificarOperacion(baseValida, { ...baseValida, areasOportunidad: AREAS_OK }, reform, ncValida).filter((e) => e.ruta === 'areasOportunidad')
  verificar(!ncValida.areasOportunidad && tres.length === 1 && tres[0].motivo.startsWith('conserva exactamente sus 4 elementos'), '25D. Las 4 áreas base válidas: quitar una sigue rechazándose como hoy (cantidad exacta)')
  const REC_OK = (n: number) => ({ texto: `Recomendación concreta número ${['uno', 'dos', 'tres', 'cuatro', 'cinco'][n]} con práctica guiada y materiales del aula.`, evidencias: [op_[0]] })
  const baseRec: SalidaIA = { ...SALIDA(), recomendaciones: [REC_OK(0), REC_OK(1), REC_OK(2), { texto: 'Mantener comunicación con las familias sobre la asistencia registrada.', evidencias: ['A1'] }] }
  const ncRec = elementosNoConservables(baseRec, pNc)
  const recCuatro = verificarOperacion(baseRec, { ...baseRec, recomendaciones: [REC_OK(0), REC_OK(1), REC_OK(2), REC_OK(3)] }, reform, ncRec).filter((e) => e.ruta === 'recomendaciones')
  const recTres = verificarOperacion(baseRec, { ...baseRec, recomendaciones: [REC_OK(0), REC_OK(1), REC_OK(2)] }, reform, ncRec).filter((e) => e.ruta === 'recomendaciones')
  verificar(ncRec.recomendaciones === 1 && recCuatro.length === 0 && recTres.length === 0, '25E. Recomendación base sin sustento sustituida por una válida: la cantidad original (4) se acepta; retirarla (3) también')
  // F. Motor completo: versión base con un área de asistencia limitada; reformular retira esa área.
  const almNc = almacenEnMemoria(), archNc = archivos()
  await generarDocumentoAcademico(FICHA, deps(cliente([{ ...SALIDA(), areasOportunidad: AREAS_OK }]), almNc, archNc))
  almNc.todas[0].interpretaciones.areasOportunidad.push(AREA_ASIS as never)
  const cNc = cliente([{ ...SALIDA(), sintesis: { texto: 'En los proyectos confirmados muestra un desempeño favorable al narrar historias, con la escritura todavía en proceso.', evidencias: ['P1.1', 'P1.3'] }, areasOportunidad: AREAS_OK }])
  const reformulada = await generarDocumentoAcademico({ ...FICHA, instruccionDocente: 'Reformula la ficha', operacion: reform }, deps(cNc, almNc, archNc))
  verificar(reformulada.estado === 'listo' && cNc.llamadas.length === 1 && almNc.todas.at(-1)!.interpretaciones.areasOportunidad.length === 3 && !almNc.todas.at(-1)!.interpretaciones.areasOportunidad.some((x) => x.evidencias.includes('A1')), '25F. Motor: el área sustentada solo en asistencia limitada no obliga a conservarse; reformular la retira en el primer intento')
  // G. Sin relajación para operaciones explícitas.
  const resumirG = verificarOperacion(baseNc, conAreas(AREAS_OK), operacionValida({ tipo: 'resumir', seccion: null, cantidad: null }), nc).filter((e) => e.ruta === 'areasOportunidad')
  const agregarG = verificarOperacion(baseRec, { ...baseRec, recomendaciones: [REC_OK(0), REC_OK(1), REC_OK(2), REC_OK(3), REC_OK(4)] }, operacionValida({ tipo: 'agregar', seccion: 'recomendaciones', cantidad: 2 }), ncRec)
  const eliminarG = verificarOperacion(baseRec, { ...baseRec, recomendaciones: [REC_OK(0), REC_OK(1)] }, operacionValida({ tipo: 'eliminar', seccion: 'recomendaciones', cantidad: 1 }), ncRec)
  verificar(resumirG.length === 1 && resumirG[0].motivo.startsWith('conserva exactamente sus 4') && agregarG.some((e) => e.motivo.startsWith('debe tener 6')) && eliminarG.some((e) => e.motivo.startsWith('debe tener 3')), '25G. Sin relajación para resumir, agregar ni eliminar: mantienen sus cantidades exactas')

  // 26. Etapa 4B — frase_generica: frases autónomas sí, recomendaciones concretas no.
  const generica = (texto: string) => validarSalidaIA(SALIDA(texto), pNc).some((e) => reglaDe(e) === 'frase_generica')
  const rechazar = ['Échale ganas.', 'Sigue así.', 'Debe esforzarse más.', 'Tiene que esforzarse.', 'Puede dar más.', 'Es muy inteligente.', '¡ECHALE GANAS, vas muy bien con la lectura de cuentos!', 'Sigue así y practica la lectura en voz alta con su familia.', 'Con apoyo en el aula puede dar más; conviene acompañar la escritura.', 'En la escritura de cuentos debe esforzarse más, sobre todo en los conectores.', 'Para mejorar la presentación oral tiene que esforzarse…', 'Narra con claridad y es muy inteligente al explicar causas y efectos.', 'Debe esforzarse más en la escritura.', 'Tiene que esforzarse en la presentación oral.', 'Tiene que esforzarse más para usar conectores.']
  const permitir = ['Puede dar más ejemplos de relaciones de causa y efecto.', 'Puede dar más detalles sobre el personaje y el conflicto durante la presentación.', 'El docente puede dar más oportunidades de ensayo en pequeños grupos.', 'PUEDE DAR MÁS EJEMPLOS DE CONECTORES AL REVISAR SU CUENTO EN PAREJAS.', 'Al presentar, puede dar más detalles del escenario usando tres tarjetas de apoyo.']
  const fallanR = rechazar.filter((x) => !generica(x)), fallanP = permitir.filter((x) => generica(x))
  if (fallanR.length || fallanP.length) console.log('   frase_generica:', JSON.stringify({ noRechazadas: fallanR, rechazadasIndebidamente: fallanP }))
  verificar(fallanR.length === 0 && fallanP.length === 0, '26a. frase_generica: «esforzarse» siempre genérica (también con objeto), demás frases motivacionales con mayúsculas, puntuación y texto alrededor; «puede dar más» solo autónoma (permite «puede dar más ejemplos…»)')
  verificar(validarSalidaIA(SALIDA('Puede dar más ejemplos de relaciones de causa y efecto al leer cuentos en parejas.'), pNc).every((e) => reglaDe(e) !== 'frase_generica') && validarSalidaIA(SALIDA('Puede dar más ejemplos de relaciones de causa y efecto; la maestra lo acompaña.'), pNc).some((e) => reglaDe(e) === 'genero_docente'), '26b. Las demás reglas siguen activas (p. ej., género del docente) aunque la frase concreta ya no sea genérica')

  // 27. Numeración visible por identidad académica (misma regla que registrar_valoracion_pedagogica).
  {
    const alm = almacenEnMemoria(), ar = archivos()
    const reformular = operacionValida({ tipo: 'reformular', seccion: null, cantidad: null })
    const historial27: Record<string, unknown>[] = []
    const sbHist = { from: () => ({ insert: async (f: Record<string, unknown>) => { historial27.push(f); return { error: null } } }) } as unknown as SupabaseClient
    const atender = (r: Awaited<ReturnType<typeof generarDocumentoAcademico>>) => atenderDocumentoAcademico({ tipo: 'solicitud', solicitud: FICHA, sujeto: 'Ana López Pérez', etiquetaAlcance: 'el ciclo escolar', esAjuste: true }, { sbDocente: sbHist, docenteId: D, generar: async () => r })
    const ultima = () => alm.todas[alm.todas.length - 1]
    // A. Primera ficha (dato canónico «H»).
    const rA = await generarDocumentoAcademico(FICHA, deps(cliente([SALIDA()]), alm, ar, 4, 'H'))
    const vA = ultima()
    verificar(rA.estado === 'listo' && vA.numero === 1 && vA.origen === 'generada' && ar.filas.slice(-2).every((f) => f.ruta.includes(`/ficha-descriptiva-v1-${vA.clave.slice(0, 12)}`)), '27A. Primera ficha: versión 1, origen generada; archivos «-v1-{clave}»')
    // B–C. Cambia un dato canónico que entra en la huella (sexo) y se pide reformular.
    const cC = cliente([SALIDA('Leer en voz alta un cuento breve y conversar sobre el inicio, el desarrollo y el cierre.')])
    const rC = await generarDocumentoAcademico({ ...FICHA, instruccionDocente: 'Reformula la ficha', operacion: reformular }, deps(cC, alm, ar, 4, 'M'))
    const vC = ultima()
    const msgC = await atender(rC)
    verificar(rC.estado === 'listo' && cC.llamadas.length === 1 && vC.clave !== vA.clave && vC.identidad.huellaEvidencias !== vA.identidad.huellaEvidencias && mismaIdentidadAcademica(vC.identidad, vA.identidad) && vC.origen === 'generada' && vC.basadaEn === null && vC.numero === 2 && !String(cC.llamadas[0].messages[0].content).includes('<valoracion_vigente>'), '27C. Dato canónico cambiado + reformular: clave nueva, misma identidad, generada desde cero (sin base), versión 2')
    verificar(msgC.startsWith('Listo. Generé una nueva ficha descriptiva de Ana López Pérez con los datos actuales — ciclo escolar (evidencias hasta hoy) (versión 2).') && !msgC.includes('Ajusté'), `27C. Mensaje: nueva ficha con los datos actuales, versión 2, sin «Ajusté» («${msgC.split('\n')[0].slice(0, 110)}…»)`)
    verificar(ar.filas.slice(-2).length === 2 && ar.filas.slice(-2).every((f) => f.ruta.includes(`/ficha-descriptiva-v2-${vC.clave.slice(0, 12)}`)) && rC.estado === 'listo' && rC.referente.numero === 2 && rC.referente.clave === vC.clave, '27C. Archivos «-v2-{clave nueva}» y referente de la tarjeta en la versión 2')
    // D. Reformular de nuevo sin cambiar datos: ajuste real sobre la clave nueva.
    const cD = cliente([SALIDA('Escribir en parejas un final alternativo para un cuento y revisar juntos los conectores.')])
    const rD = await generarDocumentoAcademico({ ...FICHA, instruccionDocente: 'Reformula la ficha', operacion: reformular }, deps(cD, alm, ar, 4, 'M'))
    const vD = ultima()
    const msgD = await atender(rD)
    verificar(rD.estado === 'listo' && vD.clave === vC.clave && vD.origen === 'ajuste_docente' && vD.numero === 3 && vD.basadaEn?.numero === 2 && String(cD.llamadas[0].messages[0].content).includes('<valoracion_vigente>') && msgD.startsWith('Listo. Ajusté la ficha descriptiva de Ana López Pérez — ciclo escolar (evidencias hasta hoy) (versión 3).') && ar.filas.slice(-2).every((f) => f.ruta.includes(`/ficha-descriptiva-v3-${vD.clave.slice(0, 12)}`)), '27D. Reformular sin cambiar datos: ajuste_docente sobre la clave nueva, versión 3, base v2, mensaje «Ajusté… (versión 3)», archivos «-v3-»')
    // Reutilización: pedir de nuevo con los mismos datos no crea versión ni llama a la IA.
    const cR = cliente([])
    const rR = await generarDocumentoAcademico(FICHA, deps(cR, alm, ar, 4, 'M'))
    verificar(rR.estado === 'listo' && cR.llamadas.length === 0 && rR.valoracion.reutilizada && rR.valoracion.numero === 3 && alm.todas.length === 3, '27E. Misma clave: reutiliza la versión 3 sin IA y sin versión nueva')
    // Otra identidad (otro tipo) empieza su propia secuencia.
    const rI = await generarDocumentoAcademico({ ...FICHA, alcance: { tipo: 'periodo', id: P1 } }, deps(cliente([SALIDA()]), alm, ar, 4, 'M'))
    verificar(rI.estado === 'listo' && ultima().numero === 1 && ultima().identidad.alcance.tipo === 'periodo' && !mismaIdentidadAcademica(ultima().identidad, vD.identidad), '27F. Otra identidad académica (misma ficha, alcance de periodo): su propia secuencia, versión 1')
  }

  // 16. Coherencia de Lista.
  verificar(!pagina.includes("'No existen evidencias.'") && pagina.includes('historialAcademico?.proyectosConResultados.length ?? 0) === 0') && pagina.includes('if (!errorEvaluaciones) periodosEvaluacion.forEach') && pagina.includes('documentosAcademicos !== null && documentosAcademicos.length === 0 && fichasDescriptivas.length === 0'), '16. Lista: evidencia = resultados confirmados canónicos (sin afirmarlo si falló la carga); «Sin fichas…» solo si no hay nuevas ni anteriores ya cargadas')

  // 28. Contrato del prompt de Nivel0 (estático: valida lo escrito, no el
  // comportamiento probabilístico del modelo, que se prueba en Preview).
  const p28 = readFileSync('lib/clasificadorNivel0.ts', 'utf-8')
  const regla28 = p28.slice(p28.indexOf('   - AJUSTE:'), p28.indexOf('\n4. Si pide que el Chat IA'))
  verificar(['"reformula"', '"reescribe"', '"resume"', '"hazla más breve"', '"amplía las recomendaciones"', '"agrega estrategias de reforzamiento"', '"quita"', '"elimina"', '"cambia"', '"sustituye"'].every((v) => regla28.includes(v))
    && regla28.includes('el mismo documento del mismo alumno o grupo nombrado claramente') && p28.includes('"operacion_ajuste": "agregar" | "sustituir" | "ampliar" | "eliminar" | "resumir" | "reformular" | null'),
  '28a. AJUSTE: instrucción explícita de modificación (reformula, resume, amplía, agrega, elimina, sustituye…) sobre la ficha entregada o nombrada; mismas seis operaciones')
  verificar(regla28.includes('Sigue siendo AJUSTE aunque agregue "usando sus datos actuales"') && regla28.includes('"Reformula la ficha descriptiva de Ana usando sus datos actuales" → ajustar_documento_academico, reformular')
    && regla28.includes('"Vuelve a hacer la ficha descriptiva de Ana desde cero" → ajustar_documento_academico, reformular'), '28b. «Reformula … usando sus datos actuales» y «Vuelve a hacer … desde cero» → ajuste, reformular')
  verificar(regla28.includes('"Hazme la ficha descriptiva de Ana", "Hazme una nueva ficha descriptiva de Ana" y "Actualiza la ficha de Ana con las evidencias nuevas" son ficha_descriptiva')
    && regla28.includes('pedir la ficha o el reporte de OTRO alumno tampoco es ajuste') && p28.includes('sin pedir modificar su redacción ("Hazme la ficha descriptiva de [alumno]"'), '28c. «Hazme la ficha», «una nueva ficha», «Actualiza … con evidencias nuevas» y otro alumno → solicitud normal')
  verificar(!p28.includes('no lo uses para nada más') && p28.includes('ÚLTIMOS TURNOS DE LA CONVERSACIÓN (úsalos ÚNICAMENTE cuando una regla de este clasificador lo indique expresamente') && p28.includes('no los uses para ninguna otra inferencia'),
    '28d. ÚLTIMOS TURNOS: solo cuando una regla lo indique (confirmación, documento recién entregado, borrador), sin la contradicción anterior')

  console.log(`\n${total - fallos}/${total} verificaciones correctas`)
  if (fallos) process.exit(1)
})()
