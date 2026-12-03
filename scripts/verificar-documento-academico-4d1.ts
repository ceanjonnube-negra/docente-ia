// Hito 4, etapa 4d-1 — orquestador generarDocumentoAcademico, almacén
// permanente (RPC) y archivos. Sin red, sin IA y sin base real: clientes y
// almacenes simulados. Contexto verificado antes de usar service_role,
// reutilización de valoraciones y archivos, ajustes, evidencia
// insuficiente, privacidad grupal, fallos parciales recuperables sin IA y
// adaptadores Supabase (parámetros de la RPC, errores, marcado de fallidos).
//   npx tsx scripts/verificar-documento-academico-4d1.ts

import { readFileSync } from 'node:fs'
import type Anthropic from '@anthropic-ai/sdk'
import type { SupabaseClient } from '@supabase/supabase-js'
import type { ResultadoProyectoGrupo } from '../lib/motorContexto'
import { construirConcentradoGrupo, construirHistorialGrupo, metadataDeProyecto, organizarHistorialAlumno, type InscripcionDelGrupo } from '../lib/seguimiento/historialGrupo'
import { contratoAlumno, contratoGrupo } from '../lib/seguimiento/contratoHistorial'
import { construirExpedienteAlumno, construirExpedienteGrupo, type EntradaExpedienteAlumno, type ExpedienteGrupoV1 } from '../lib/seguimiento/expedienteAlumno'
import { ErrorPrivacidadValoracion, type SalidaIA, type ValoracionPedagogicaV1 } from '../lib/seguimiento/valoracionPedagogica'
import { almacenEnMemoria } from '../lib/ia/generarValoracionPedagogica'
import { almacenValoracionesSupabase } from '../lib/ia/almacenValoracionesSupabase'
import { limpiarArchivosAcademicosPendientes } from '../lib/documentGen/limpiezaArchivosAcademicos'
import { archivosAcademicosSupabase, generarDocumentoAcademico, type ArchivoGuardado, type ArchivosAcademicos, type DependenciasDocumento } from '../lib/documentGen/generarDocumentoAcademico'
import { configurarClienteRegistroArchivos } from '../lib/documentGen/registroArchivos'

let fallos = 0
let total = 0
function verificar(ok: boolean, nombre: string) {
  total++
  if (!ok) fallos++
  console.log(`${ok ? '✓' : '✗'} ${nombre}`)
}

// --- Datos sintéticos (mismo patrón que 4b/4c), con UUID reales ---
const u = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`
const D = u(1), G = u(2), C = u(3), ANA = u(4), INS = u(5), P1 = u(6), OTRO = u(7), HOY = '2026-11-30'
const PER = [{ id: P1, nombre: 'Primer Trimestre', numero_periodo: 1, fecha_inicio: '2026-08-31', fecha_fin: '2026-11-30', ciclo_escolar_id: C }]
type Proy = { id: string; nombre: string; campos: string[]; ini: string; fin: string; conf: string }
const ps = (p: Proy) => ({ nombre: p.nombre, docente_id: D, grupo_id: G, ciclo_escolar_id: C, periodo_evaluacion_id: null, campos_formativos: p.campos, fecha_inicio: p.ini, fecha_fin: p.fin, origen_resultados: 'fotografia', confirmado_en: p.conf })
const A: Proy = { id: u(10), nombre: 'Cuentos de mi comunidad', campos: ['Lenguajes'], ini: '2026-09-07', fin: '2026-09-18', conf: '2026-09-19T10:00:00Z' }
const fila = (ins: string, alu: string, n: number, nivel: string): ResultadoProyectoGrupo => ({ proyecto_id: A.id, alumno_id: alu, inscripcion_id: ins, indicador_numero: n, indicador_especifico: `Indicador ${n} del proyecto ${A.nombre}`, aspecto_general: 'logro_aprendizaje', nivel: nivel as ResultadoProyectoGrupo['nivel'], confianza: 1, corregido_manualmente: false, observacion: null, proyectos_seguimiento: ps(A) })
const NIVELES = ['destacado', 'logrado', 'en_proceso', 'requiere_apoyo']
const filasAna = (extra = 0) => [1, 2, 3, 4, ...Array.from({ length: extra }, (_, k) => 5 + k)].map((n) => fila(INS, ANA, n, NIVELES[(n - 1) % 4]))
const INSC = [{ inscripcionId: INS, grupoId: G, cicloEscolarId: C, estatus: 'activo', fechaInscripcion: '2026-08-20', grupoNombre: '3° A', cicloNombre: '2026-2027' }]
const expediente = (filas: ResultadoProyectoGrupo[]) => construirExpedienteAlumno({
  historial: contratoAlumno(organizarHistorialAlumno(construirHistorialGrupo(filas, PER), INSC, [metadataDeProyecto(A.id, ps(A), PER)]), ANA, G, C)!,
  alumno: { nombre: 'Ana López Pérez', sexo: 'M', fechaNacimiento: '2018-08-04', curp: null },
  grupo: { nivelEducativo: 'primaria', grado: '3', grupo: 'A' },
  inscripcion: { observaciones: null, fechaInscripcion: '2026-08-20', fechaBaja: null },
  periodos: PER, asistencia: [{ fecha: '2026-09-01', estatus: 'presente' }], incidencias: [], notas: [], hoy: HOY,
} as EntradaExpedienteAlumno)
const insG: InscripcionDelGrupo[] = Array.from({ length: 6 }, (_, k) => ({ inscripcionId: u(100 + k), alumnoId: u(200 + k), nombre: `Alumno ${k + 1}`, estatus: 'activo' }))
const expedienteGrupo = (): ExpedienteGrupoV1 => construirExpedienteGrupo({ historial: contratoGrupo(construirConcentradoGrupo(construirHistorialGrupo(insG.flatMap((i, k) => [1, 2, 3].map((n) => fila(i.inscripcionId, i.alumnoId, n, NIVELES[(k + n) % 4]))), PER), insG), { grupoId: G, grupoNombre: '3° A', cicloEscolarId: C, filtro: {} }), periodos: PER, vigencias: [], asistencia: [], incidencias: [], hoy: HOY })

const SALIDA: SalidaIA = {
  sintesis: { texto: 'Muestra un desempeño favorable en la narración de historias de su comunidad, con la escritura todavía en consolidación.', evidencias: ['P1.1', 'P1.3'] },
  fortalezas: [{ texto: 'Narra con claridad y detalle las historias de su comunidad y mantiene la atención de quien escucha.', evidencias: ['P1.1', 'P1.2'] }],
  areasOportunidad: [{ texto: 'Necesita acompañamiento para organizar sus ideas por escrito y revisar sus producciones.', evidencias: ['P1.3', 'P1.4'] }],
  recomendaciones: [{ texto: 'Proponer escritura en parejas con una lista breve para revisar el inicio, el desarrollo y el cierre.', evidencias: ['P1.4'] }],
  porCampo: [], estrategiasReforzamiento: [],
}
const GRUPAL: SalidaIA = {
  sintesis: { texto: 'Buena parte del grupo alcanza los indicadores del proyecto de narración, con algunos estudiantes que requieren apoyo.', evidencias: ['P1.1'] },
  fortalezas: [{ texto: 'Buena parte del grupo narra historias de su comunidad con claridad y orden.', evidencias: ['P1.1'] }],
  areasOportunidad: [{ texto: 'Algunos estudiantes requieren apoyo para estructurar por escrito lo que narran.', evidencias: ['P1.2'] }],
  recomendaciones: [{ texto: 'Organizar equipos con roles para planear, escribir y revisar relatos de la comunidad.', evidencias: ['P1.2'] }],
  porCampo: [], estrategiasReforzamiento: [{ texto: 'Abrir un espacio semanal de reescritura guiada con listas de verificación compartidas.', evidencias: ['P1.2'] }],
}

function clienteSimulado(cola: SalidaIA[]) {
  const llamadas: Anthropic.MessageCreateParamsNonStreaming[] = []
  return { llamadas, messages: { create: async (p: Anthropic.MessageCreateParamsNonStreaming) => {
    llamadas.push(structuredClone(p))
    const r = cola.shift()
    if (!r) throw new Error('llamada de IA inesperada')
    return { content: [{ type: 'text', text: JSON.stringify(r) }], stop_reason: 'end_turn', usage: { input_tokens: 1000, output_tokens: 500, cache_read_input_tokens: 0, cache_creation_input_tokens: 0 } } as unknown as Anthropic.Message
  } } }
}
function archivosEnMemoria() {
  const filas: (ArchivoGuardado & { estado: 'activo' | 'fallido' })[] = []
  let fallar: string | null = null
  const a: ArchivosAcademicos & { filas: typeof filas; fallarCon(ext: string | null): void; subidas: number } = {
    filas, subidas: 0,
    fallarCon(ext) { fallar = ext },
    async buscarActivo(_d, prefijo, ext) { return [...filas].reverse().find((f) => f.estado === 'activo' && f.ruta.startsWith(`${prefijo}-`) && f.ruta.endsWith(`.${ext}`)) ?? null },
    async guardar(x) {
      a.subidas++
      const f = { archivoId: `arch-${filas.length + 1}`, ruta: x.ruta, nombre: x.nombre, tamanoBytes: x.contenido.length, estado: 'activo' as const }
      if (fallar && x.ruta.endsWith(`.${fallar}`)) { filas.push({ ...f, estado: 'fallido' }); throw new Error('Storage no disponible') }
      filas.push(f)
      return f
    },
  }
  return a
}
function dependencias(o: { cliente: ReturnType<typeof clienteSimulado>; almacen?: ReturnType<typeof almacenEnMemoria>; archivos?: ReturnType<typeof archivosEnMemoria>; filas?: ResultadoProyectoGrupo[]; escuela?: string; orden?: string[]; alExpedienteGrupo?: () => void }) {
  const orden = o.orden ?? []
  const d: DependenciasDocumento = {
    contexto: {
      async grupo(grupoId, docenteId) { orden.push('grupo'); return grupoId === G && docenteId === D ? { cicloEscolarId: C, cicloNombre: '2026-2027', nivelEducativo: 'primaria', grado: '3', grupo: 'A', nombre: '3° A' } : null },
      async expedienteAlumno(alumnoId) { orden.push('expediente'); return alumnoId === ANA ? expediente(o.filas ?? filasAna()) : null },
      async expedienteGrupo() { orden.push('expediente'); o.alExpedienteGrupo?.(); return expedienteGrupo() },
      async perfil() { return { nombre: 'Docente Prueba', escuela: o.escuela ?? 'Escuela Primaria Prueba' } },
    },
    almacen: o.almacen ?? almacenEnMemoria(),
    cliente: o.cliente,
    archivos: o.archivos ?? archivosEnMemoria(),
    hoy: HOY, zonaHoraria: 'America/Hermosillo', ahora: () => '2026-11-30T12:00:00Z',
  }
  const original = d.almacen.versionPrivacidad.bind(d.almacen)
  d.almacen = { ...d.almacen, listar: d.almacen.listar.bind(d.almacen), guardar: d.almacen.guardar.bind(d.almacen), versionPrivacidad: async (g, c) => { orden.push('privacidad'); return original(g, c) } }
  return d
}
const FICHA = { docenteId: D, tipo: 'ficha_descriptiva' as const, grupoId: G, alumnoId: ANA, alcance: { tipo: 'ciclo' } as const }

// Supabase simulado para los adaptadores (registra cada operación).
type Op = { tabla: string; accion: string; filtros: [string, string, unknown][]; valores?: unknown }
function sbFalso(responder: (op: Op) => { data?: unknown; error?: { code?: string; message: string } | null }) {
  const ops: Op[] = []
  const desde = (tabla: string) => {
    const op: Op = { tabla, accion: 'select', filtros: [] }
    const fin = () => { ops.push(op); const r = responder(op); return Promise.resolve({ data: r.data ?? null, error: r.error ?? null }) }
    const q: Record<string, unknown> = {
      select: () => q, insert: (v: unknown) => { op.accion = 'insert'; op.valores = v; return q }, update: (v: unknown) => { op.accion = 'update'; op.valores = v; return q },
      eq: (k: string, v: unknown) => { op.filtros.push(['eq', k, v]); return q }, like: (k: string, v: unknown) => { op.filtros.push(['like', k, v]); return q },
      order: () => q, limit: () => q, maybeSingle: fin, single: fin, then: (a: (x: unknown) => unknown, b: (x: unknown) => unknown) => fin().then(a, b),
    }
    return q
  }
  const sb = {
    from: desde,
    rpc: async (n: string, args: unknown) => { const op: Op = { tabla: `rpc:${n}`, accion: 'rpc', filtros: [], valores: args }; ops.push(op); const r = responder(op); return { data: r.data ?? null, error: r.error ?? null } },
    storage: {
      getBucket: async () => ({ data: { id: 'documentos-generados-ia' }, error: null }),
      from: () => ({
        upload: async (ruta: string) => { const op: Op = { tabla: 'storage', accion: 'upload', filtros: [], valores: ruta }; ops.push(op); const r = responder(op); return { data: null, error: r.error ?? null } },
        createSignedUrl: async (ruta: string, segundos: number, o?: { download?: string }) => { ops.push({ tabla: 'storage', accion: 'firmar', filtros: [], valores: segundos }); return { data: { signedUrl: `https://firmada/${ruta}${o?.download ? '?download' : ''}` }, error: null } },
        remove: async (rutas: string[]) => { const op: Op = { tabla: 'storage', accion: 'remove', filtros: [], valores: rutas[0] }; ops.push(op); const r = responder(op); return { data: [], error: r.error ?? null } },
      }),
    },
  }
  return { sb: sb as unknown as SupabaseClient, ops }
}

;(async () => {
  // 1. Contexto verificado antes de usar el almacén y los archivos.
  const cli0 = clienteSimulado([])
  const orden0: string[] = []
  const r0 = await generarDocumentoAcademico({ ...FICHA, grupoId: OTRO }, dependencias({ cliente: cli0, orden: orden0 }))
  const r0b = await generarDocumentoAcademico({ ...FICHA, alumnoId: OTRO }, dependencias({ cliente: cli0 }))
  const r0c = await generarDocumentoAcademico({ ...FICHA, alcance: { tipo: 'periodo', id: OTRO } }, dependencias({ cliente: cli0 }))
  const r0d = await generarDocumentoAcademico({ ...FICHA, alumnoId: 'no-es-uuid' }, dependencias({ cliente: cli0 }))
  verificar(r0.estado === 'error' && r0.etapa === 'contexto' && orden0.join() === 'grupo' && r0b.estado === 'error' && r0c.estado === 'error' && r0d.estado === 'error' && cli0.llamadas.length === 0, '1. Grupo ajeno, alumno no inscrito, periodo ajeno o id inválido: error de contexto, sin IA ni almacén')

  // 2. Generación completa: una llamada, PDF y Word, texto, referente, historial.
  const almacen = almacenEnMemoria()
  const archivos = archivosEnMemoria()
  const cli = clienteSimulado([SALIDA])
  const r1 = await generarDocumentoAcademico(FICHA, dependencias({ cliente: cli, almacen, archivos }))
  verificar(r1.estado === 'listo' && cli.llamadas.length === 1 && archivos.subidas === 2 && !('url' in r1.archivos.pdf) && !('url' in r1.archivos.word) && !r1.archivos.pdf.reutilizado, '2a. Genera valoración y archivos PDF y Word, sin enlaces firmados (solo archivoId)')
  verificar(r1.estado === 'listo' && r1.texto.includes(SALIDA.fortalezas[0].texto) && r1.texto.includes('Comprende las evidencias registradas hasta el 30 de noviembre de 2026.') && r1.historial.archivoId === r1.archivos.pdf.archivoId && r1.referente.inscripcionId === INS && r1.referente.numero === 1, '2b. Texto para Copiar idéntico al documento, nota de fecha de corte, referente persistible e historial')
  verificar(r1.estado === 'listo' && r1.archivos.pdf.ruta.startsWith(`${D}/academicos/${G}/${INS}/ficha-descriptiva-v1-`) && !r1.archivos.pdf.ruta.includes('Ana') && r1.archivos.pdf.nombre === 'Ficha descriptiva - Ana López Pérez.pdf', '2c. Ruta por docente/grupo/inscripción (sin nombres) y nombre de descarga legible')

  // 3. Reutilización: misma valoración y mismos archivos (sin IA ni subidas).
  const r2 = await generarDocumentoAcademico(FICHA, dependencias({ cliente: cli, almacen, archivos }))
  verificar(r2.estado === 'listo' && r2.valoracion.reutilizada && cli.llamadas.length === 1 && archivos.subidas === 2 && r2.archivos.pdf.reutilizado && r2.archivos.word.archivoId === (r1.estado === 'listo' ? r1.archivos.word.archivoId : ''), '3a. Misma solicitud: reutiliza valoración y archivos idénticos')
  const r3 = await generarDocumentoAcademico(FICHA, dependencias({ cliente: cli, almacen, archivos, escuela: 'Escuela Primaria Benito Juárez' }))
  verificar(r3.estado === 'listo' && r3.valoracion.reutilizada && cli.llamadas.length === 1 && archivos.subidas === 4, '3b. Cambian los datos institucionales: reutiliza la valoración y regenera solo los archivos')

  // 4. Ajuste del docente sobre la vigente: versión 2, archivos nuevos.
  const cliAj = clienteSimulado([{ ...SALIDA, recomendaciones: [{ texto: 'Leer en voz alta en pequeños grupos y reescribir los relatos con apoyo de una guía sencilla.', evidencias: ['P1.4'] }] }])
  const r4 = await generarDocumentoAcademico({ ...FICHA, instruccionDocente: 'Enfatiza la lectura en voz alta' }, dependencias({ cliente: cliAj, almacen, archivos }))
  verificar(r4.estado === 'listo' && r4.valoracion.origen === 'ajuste_docente' && r4.valoracion.numero === 2 && r4.archivos.pdf.ruta.includes('-v2-') && String(cliAj.llamadas[0].messages[0].content).includes('<valoracion_vigente>'), '4a. Ajuste: versión 2 basada en la vigente y archivos de esa versión')
  const r4b = await generarDocumentoAcademico(FICHA, dependencias({ cliente: clienteSimulado([]), almacen, archivos }))
  verificar(r4b.estado === 'listo' && r4b.valoracion.numero === 2 && r4b.valoracion.reutilizada, '4b. Después del ajuste, la vigente es la versión ajustada')
  // Evidencias nuevas + instrucción: nueva generación que conserva la instrucción.
  const cliN = clienteSimulado([SALIDA])
  const r5 = await generarDocumentoAcademico({ ...FICHA, instruccionDocente: 'Enfatiza la lectura en voz alta' }, dependencias({ cliente: cliN, almacen, archivos, filas: filasAna(2) }))
  const v5 = almacen.todas[almacen.todas.length - 1]
  verificar(r5.estado === 'listo' && r5.valoracion.origen === 'generada' && r5.valoracion.numero === 3 && v5.basadaEn === null && v5.instruccionDocente === 'Enfatiza la lectura en voz alta' && String(cliN.llamadas[0].messages[0].content).includes('<ajuste_solicitado_por_el_docente>') && !String(cliN.llamadas[0].messages[0].content).includes('<valoracion_vigente>'), '4c. Cambiaron las evidencias: nueva valoración que conserva la instrucción del docente')

  // 5. Evidencia insuficiente: explicación sin documento; con solicitud expresa, documento.
  const cliI = clienteSimulado([])
  const arcI = archivosEnMemoria()
  const r6 = await generarDocumentoAcademico(FICHA, dependencias({ cliente: cliI, archivos: arcI, filas: [] }))
  verificar(r6.estado === 'sin_evidencia' && r6.faltantes.includes('resultados confirmados de algún proyecto') && r6.explicacion.includes('no indica un desempeño bajo') && arcI.subidas === 0 && cliI.llamadas.length === 0, '5a. Sin evidencia: explica qué falta, sin documento vacío y sin IA')
  const r7 = await generarDocumentoAcademico({ ...FICHA, conDocumentoAunSinEvidencia: true }, dependencias({ cliente: cliI, archivos: arcI, filas: [] }))
  verificar(r7.estado === 'listo' && r7.texto.includes('Todavía no hay indicadores evaluados') && cliI.llamadas.length === 0, '5b. Solicitud expresa: documento con la información disponible y la explicación, sin inventar')

  // 6. Privacidad grupal: versión leída antes de las evidencias; cambio durante la generación.
  const GRUPO = { docenteId: D, tipo: 'reporte_grupal' as const, grupoId: G, alcance: { tipo: 'periodo', id: P1 } as const }
  const ordenG: string[] = []
  const almG = almacenEnMemoria()
  const r8 = await generarDocumentoAcademico(GRUPO, dependencias({ cliente: clienteSimulado([GRUPAL]), almacen: almG, orden: ordenG }))
  verificar(r8.estado === 'listo' && ordenG.join() === 'grupo,privacidad,expediente' && r8.referente.inscripcionId === null && r8.archivos.pdf.ruta.includes(`/${G}/grupo/reporte-grupal-v1-`), '6a. Grupal: versión de privacidad antes de las evidencias; archivos bajo el grupo')
  const almP = almacenEnMemoria()
  const arcP = archivosEnMemoria()
  const r9 = await generarDocumentoAcademico(GRUPO, dependencias({ cliente: clienteSimulado([GRUPAL]), almacen: almP, archivos: arcP, alExpedienteGrupo: () => { almP.privacidad[`${G}:${C}`] = 1 } }))
  verificar(r9.estado === 'error' && r9.etapa === 'valoracion' && r9.recuperable && r9.mensaje.includes('Se eliminaron datos del grupo') && almP.todas.length === 0 && arcP.subidas === 0, '6b. Se eliminan datos del grupo durante la generación: no se guarda ni se entrega')

  // 7. Fallo parcial de archivos: valoración guardada; el reintento no llama a la IA.
  const almF = almacenEnMemoria()
  const arcF = archivosEnMemoria()
  arcF.fallarCon('docx')
  const cliF = clienteSimulado([SALIDA])
  const r10 = await generarDocumentoAcademico(FICHA, dependencias({ cliente: cliF, almacen: almF, archivos: arcF }))
  verificar(r10.estado === 'error' && r10.etapa === 'archivos' && r10.recuperable && r10.referente?.numero === 1 && almF.todas.length === 1 && arcF.filas.some((f) => f.estado === 'fallido'), '7a. Falla el Word: error recuperable, nada se entrega como listo y la valoración queda guardada')
  arcF.fallarCon(null)
  const r11 = await generarDocumentoAcademico(FICHA, dependencias({ cliente: cliF, almacen: almF, archivos: arcF }))
  verificar(r11.estado === 'listo' && cliF.llamadas.length === 1 && r11.archivos.pdf.reutilizado && !r11.archivos.word.reutilizado && arcF.subidas === 3, '7b. Reintento: sin nueva llamada de IA; reutiliza el PDF y solo genera el Word')

  // 8. Registro concurrente: si otra solicitud registró primero, se usa esa.
  const almC = almacenEnMemoria()
  const dC = dependencias({ cliente: clienteSimulado([SALIDA]), almacen: almC })
  const guardarOriginal = dC.almacen.guardar
  dC.almacen.guardar = async (v, extra) => { almC.todas.push({ ...v, numero: 1, interpretaciones: { ...v.interpretaciones, sintesis: { texto: 'Síntesis registrada por otra solicitud simultánea.', evidencias: ['P1.1'] } } }); return guardarOriginal(v, extra) }
  const r12 = await generarDocumentoAcademico(FICHA, dC)
  verificar(r12.estado === 'listo' && r12.valoracion.reutilizada && almC.todas.length === 1 && r12.texto.includes('Síntesis registrada por otra solicitud simultánea.'), '8. Dos solicitudes simultáneas: una sola valoración registrada; la segunda usa la existente')

  // 9. Adaptador Supabase del almacén: parámetros de la RPC y errores.
  const vBase = almacen.todas.find((x) => x.numero === 1 && x.origen === 'generada')!
  const { sb, ops } = sbFalso((op) => {
    if (op.tabla === 'valoraciones_pedagogicas' && op.filtros.some(([, k]) => k === 'numero')) return { data: { id: u(900) } }
    if (op.tabla === 'valoraciones_pedagogicas') return { data: [{ contenido: vBase }] }
    if (op.tabla === 'valoraciones_pedagogicas_privacidad') return { data: { version: 4 } }
    if (op.tabla === 'rpc:registrar_valoracion_pedagogica') return { data: { resultado: 'registrada', valoracion: { ...(op.valores as { p_contenido: ValoracionPedagogicaV1 }).p_contenido, numero: 3 } } }
    return {}
  })
  const almS = almacenValoracionesSupabase(sb)
  const listadas = await almS.listar({ docenteId: D, grupoId: G, clave: vBase.clave })
  const ver = await almS.versionPrivacidad(G, C)
  const g1 = await almS.guardar({ ...vBase, origen: 'ajuste_docente', basadaEn: { clave: vBase.clave, numero: 1 } }, { versionPrivacidad: 4 })
  const rpc = ops.find((o) => o.accion === 'rpc')!.valores as Record<string, unknown>
  verificar(listadas.length === 1 && ver === 4 && g1.valoracion.numero === 3 && rpc.p_docente_id === D && rpc.p_basada_en_id === u(900) && rpc.p_version_privacidad === 4 && ops.filter((o) => o.tabla === 'valoraciones_pedagogicas').every((o) => o.filtros.some(([, k, v]) => k === 'docente_id' && v === D)), '9a. Almacén Supabase: filtra por docente, resuelve la base y llama a la RPC con la versión de privacidad')
  let errorPrivacidad = false
  try { await almacenValoracionesSupabase(sbFalso((op) => (op.accion === 'rpc' ? { error: { code: '40001', message: 'VALORACION_PRIVACIDAD_CAMBIO: se eliminaron datos del grupo durante la generación.' } } : {})).sb).guardar(vBase) } catch (e) { errorPrivacidad = e instanceof ErrorPrivacidadValoracion }
  let intentosRpc = 0
  const transitorio = await almacenValoracionesSupabase(sbFalso((op) => { if (op.accion !== 'rpc') return {}; intentosRpc++; return intentosRpc < 2 ? { error: { message: 'fetch failed' } } : { data: { resultado: 'existente', valoracion: vBase } } }).sb).guardar(vBase)
  verificar(errorPrivacidad && transitorio.resultado === 'existente' && intentosRpc === 2, '9b. Cambio de privacidad tipificado; fallo transitorio reintentado (la RPC es idempotente)')

  // 10. Adaptador de archivos: registra → sube → confirma contra la valoración exacta.
  const confirmar = (r: string | null) => (op: Op) => (op.accion === 'rpc' ? (r ? { data: r } : { error: { message: 'ARCHIVO_INVALIDO: el registro del archivo ya no existe.' } }) : op.tabla === 'storage' && op.accion === 'upload' && String(op.valores).endsWith('.docx') ? { error: { message: 'upload failed' } } : {})
  const reg = sbFalso(confirmar('activo'))
  configurarClienteRegistroArchivos(reg.sb)
  const arcS = archivosAcademicosSupabase(reg.sb)
  const okPdf = await arcS.guardar({ docenteId: D, ruta: `${D}/academicos/x.pdf`, nombre: 'x.pdf', tipoMime: 'application/pdf', contenido: Buffer.from('%PDF'), clave: 'c', numero: 1 })
  const rpcConf = reg.ops.find((o) => o.tabla === 'rpc:confirmar_archivo_academico')?.valores as Record<string, unknown>
  let fallo = false
  try { await arcS.guardar({ docenteId: D, ruta: `${D}/academicos/x.docx`, nombre: 'x.docx', tipoMime: 'application/msword', contenido: Buffer.from('PK'), clave: 'c', numero: 1 }) } catch { fallo = true }
  const updates = reg.ops.filter((o) => o.tabla === 'archivos_generados' && o.accion === 'update').map((o) => (o.valores as { estado: string }).estado)
  verificar(!!okPdf.archivoId && rpcConf.p_clave === 'c' && rpcConf.p_numero === 1 && fallo && updates.join() === 'fallido' && reg.ops.some((o) => o.accion === 'remove' && String(o.valores).endsWith('x.docx')), '10a. PDF confirmado con confirmar_archivo_academico (nunca con la activación genérica); el Word fallido se marca y se retira su objeto')
  const busqueda = sbFalso(() => ({ data: null }))
  await archivosAcademicosSupabase(busqueda.sb).buscarActivo(D, `${D}/academicos/${G}/${INS}/ficha-descriptiva-v1-abc`, 'pdf')
  verificar(busqueda.ops[0].filtros.some(([op, k, v]) => op === 'eq' && k === 'estado' && v === 'activo') && busqueda.ops[0].filtros.some(([op, , v]) => op === 'like' && v === `${D}/academicos/${G}/${INS}/ficha-descriptiva-v1-abc-%.pdf`), '10b. Solo se reutilizan archivos activos de la ruta exacta')

  // 11. Subida concurrente con una eliminación: nunca se entrega; el objeto se retira.
  for (const [respuesta, nombre] of [['eliminado', 'la valoración dejó de existir'], [null, 'el registro desapareció']] as const) {
    const c = sbFalso(confirmar(respuesta))
    configurarClienteRegistroArchivos(c.sb)
    let rechazado = false
    try { await archivosAcademicosSupabase(c.sb).guardar({ docenteId: D, ruta: `${D}/academicos/y.pdf`, nombre: 'y.pdf', tipoMime: 'application/pdf', contenido: Buffer.from('%PDF'), clave: 'c', numero: 1 }) } catch { rechazado = true }
    verificar(rechazado && c.ops.some((o) => o.accion === 'remove' && String(o.valores).endsWith('y.pdf')), `11. Eliminación durante la subida (${nombre}): no se entrega y se retira el objeto subido`)
  }
  configurarClienteRegistroArchivos(null)
  const rutaNueva = r1.estado === 'listo' ? r1.archivos.pdf.ruta : ''
  const motor = readFileSync('lib/documentGen/generarDocumentoAcademico.ts', 'utf-8')
  verificar(!/crearUrlFirmada|createSignedUrl|enlaces\(/.test(motor) && /-[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\.pdf$/.test(rutaNueva), '11c. Documentos académicos sin enlaces firmados (la CDN los conserva tras eliminar); ruta con UUID que nunca se reutiliza')

  // 12. Limpieza recuperable por lotes: fallo parcial de Storage y reanudación.
  const D2 = u(8)
  const pend = [
    { id: u(501), docente_id: D, ruta: `${D}/academicos/${G}/${INS}/ficha-descriptiva-v1-a-1.pdf` },
    { id: u(502), docente_id: D, ruta: `${D}/academicos/${G}/grupo/reporte-grupal-v1-a-2.pdf` },
    { id: u(503), docente_id: D2, ruta: `${D2}/academicos/${u(9)}/${u(11)}/ficha-descriptiva-v1-a-3.pdf` },
    { id: u(504), docente_id: D, ruta: `${D}/1700-planeacion-academicos.pdf` },
  ]
  let storageCaido = true
  const finalizados: string[] = []
  const lim = sbFalso((op) => {
    if (op.tabla === 'archivos_generados') return { data: pend.filter((f) => !finalizados.includes(f.id) && op.filtros.every(([o, k, v]) => o !== 'eq' || k !== 'docente_id' || f.docente_id === v)) }
    if (op.accion === 'remove') return String(op.valores).includes('grupo/reporte') && storageCaido ? { error: { message: 'Storage no disponible' } } : {}
    if (op.tabla === 'rpc:finalizar_eliminacion_archivos_academicos') { const ids = (op.valores as { p_ids: string[] }).p_ids; finalizados.push(...ids); return { data: ids } }
    return {}
  })
  const l1 = await limpiarArchivosAcademicosPendientes(lim.sb)
  const fin1 = lim.ops.filter((o) => o.tabla === 'rpc:finalizar_eliminacion_archivos_academicos').map((o) => o.valores as { p_docente_id: string; p_ids: string[] })
  verificar(l1.revisados === 3 && l1.errores === 1 && l1.registrosFinalizados === 2 && !lim.ops.some((o) => o.accion === 'remove' && String(o.valores).includes('planeacion')) && fin1.every((f) => f.p_ids.every((id) => pend.find((x) => x.id === id)!.docente_id === f.p_docente_id)) && !finalizados.includes(u(502)), '12a. Limpieza: solo rutas académicas exactas, finaliza por docente lo ya retirado y conserva lo que falló en Storage')
  storageCaido = false
  const l2 = await limpiarArchivosAcademicosPendientes(lim.sb)
  const l3 = await limpiarArchivosAcademicosPendientes(lim.sb)
  verificar(l2.registrosFinalizados === 1 && l2.errores === 0 && finalizados.includes(u(502)) && l3.revisados === 0, '12b. Reanudación: la siguiente pasada completa lo pendiente; una tercera no encuentra nada (idempotente)')
  const solo = sbFalso(() => ({ data: [] }))
  await limpiarArchivosAcademicosPendientes(solo.sb, { docenteId: D, limite: 10000 })
  verificar(solo.ops[0].filtros.some(([o, k, v]) => o === 'eq' && k === 'docente_id' && v === D) && solo.ops[0].filtros.some(([o, k, v]) => o === 'eq' && k === 'estado' && v === 'eliminando'), '12c. Limpieza inmediata del docente: solo sus archivos en eliminando')

  // Etapa 3 — reutilización entre conversaciones y días: sin cambios de
  // evidencias, versión, preferencias ni configuración, los mismos archivos.
  const almR = almacenEnMemoria(), archR = archivosEnMemoria(), cliR = clienteSimulado([SALIDA])
  const dia1 = await generarDocumentoAcademico(FICHA, dependencias({ cliente: cliR, almacen: almR, archivos: archR }))
  const dia2 = await generarDocumentoAcademico(FICHA, { ...dependencias({ cliente: cliR, almacen: almR, archivos: archR }), hoy: '2026-12-15' })
  verificar(dia1.estado === 'listo' && dia2.estado === 'listo' && dia2.archivos.pdf.archivoId === dia1.archivos.pdf.archivoId && dia2.archivos.word.archivoId === dia1.archivos.word.archivoId && dia2.archivos.pdf.reutilizado && archR.subidas === 2 && cliR.llamadas.length === 1 && dia2.valoracion.reutilizada,
    'E3a. Otro día (y cualquier conversación): misma valoración y mismos PDF/Word, sin IA ni archivos nuevos')
  const otraEscuela = await generarDocumentoAcademico(FICHA, dependencias({ cliente: cliR, almacen: almR, archivos: archR, escuela: 'Escuela Primaria Renombrada' }))
  verificar(otraEscuela.estado === 'listo' && dia1.estado === 'listo' && otraEscuela.archivos.pdf.archivoId !== dia1.archivos.pdf.archivoId && archR.subidas === 4 && cliR.llamadas.length === 1, 'E3b. Si cambia la configuración documental (encabezado institucional), se generan archivos nuevos sin volver a llamar a la IA')
  // Fechas originales: el texto de un documento reutilizado conserva su fecha de
  // corte (de la fecha de creación registrada), aunque se pida otro día.
  for (const f of archR.filas) (f as { creadoEn?: string }).creadoEn = '2026-12-01T05:30:00Z' // 30 nov en Hermosillo
  const dia3 = await generarDocumentoAcademico(FICHA, { ...dependencias({ cliente: cliR, almacen: almR, archivos: archR }), hoy: '2027-01-20' })
  const nuevoDia = await generarDocumentoAcademico(FICHA, { ...dependencias({ cliente: cliR, almacen: almR, archivos: archivosEnMemoria() }), hoy: '2027-01-20' })
  verificar(dia3.estado === 'listo' && dia3.archivos.pdf.reutilizado && dia3.texto.includes('Comprende las evidencias registradas hasta el 30 de noviembre de 2026.') && !dia3.texto.includes('20 de enero de 2027') && nuevoDia.estado === 'listo' && nuevoDia.texto.includes('hasta el 20 de enero de 2027'),
    'E3d. Texto de un documento reutilizado: fecha de corte original (creación registrada, zona del docente), nunca la de hoy; un documento nuevo usa la fecha de hoy')
  const rutas = ['app/api/documentos-academicos/texto/route.ts', 'app/api/documentos-academicos/del-alumno/route.ts', 'app/api/archivos/descargar/route.ts'].map((r) => readFileSync(r, 'utf-8'))
  verificar(rutas.every((r) => r.includes("'Cache-Control': 'private, no-store'") && !/'Cache-Control': 'no-store'/.test(r)), 'E3e. Copiar, Lista y Ver/Descargar (también sus errores): Cache-Control: private, no-store')
  const fuente = readFileSync('lib/documentGen/generarDocumentoAcademico.ts', 'utf-8')
  verificar(/huellaDoc = sha\(\[VERSION_DOCUMENTO_ACADEMICO, v\.clave, v\.numero, [^\]]*\{ \.\.\.enc, fecha: '' \}, s\.alcance, s\.tipo\]\)/.test(fuente) && !/crearUrlFirmada/.test(fuente), 'E3c. La huella del documento no depende de la fecha del día; sin enlaces firmados para documentos académicos')

  console.log(`\n${total - fallos}/${total} verificaciones correctas`)
  if (fallos) process.exit(1)
})()
