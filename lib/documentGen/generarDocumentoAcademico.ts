// lib/documentGen/generarDocumentoAcademico.ts
//
// Hito 4d-1 — orquestador común de fichas descriptivas, reportes
// individuales y reportes grupales. Reutiliza el expediente (4a), la
// maqueta y los generadores PDF/Word (4b) y la valoración pedagógica (4c).
// Solo servidor. Aún no está conectado al Chat (4d-2).
//
// Orden y garantías:
//   1. Contexto verificado con el cliente DEL DOCENTE (RLS): el grupo es
//      suyo, el alumno está inscrito en ese grupo y ciclo, el periodo es del
//      ciclo. Ningún identificador del cliente se usa sin esta verificación;
//      solo después se usa service_role (almacén y archivos).
//   2. Reporte grupal: la versión de privacidad se lee ANTES de las
//      evidencias y se entrega al registrar la valoración.
//   3. Valoración: reutiliza la vigente de la misma identidad; si no hay,
//      una sola generación. Una instrucción del docente produce un ajuste (o
//      se conserva en la nueva generación si cambiaron las evidencias).
//   4. Sin evidencia: explicación natural, sin documento (salvo que el
//      docente lo pida expresamente).
//   5. Archivos: se reutilizan los PDF/Word activos que corresponden
//      exactamente a la misma valoración, versión, encabezado institucional
//      y versión de documento; si no, se registran → suben → confirman con el
//      registro existente (archivos_generados). Un archivo que falla nunca se
//      entrega; reintentar no vuelve a llamar a la IA.
// Separación: las evidencias siguen en sus tablas, la valoración en
// valoraciones_pedagogicas y los artefactos en archivos_generados/Storage.
// Rutas: {docente}/academicos/{grupo}/{inscripción|grupo}/… para que una
// baja autorizada pueda localizar los archivos derivados por prefijo.

import { createHash, randomUUID } from 'node:crypto'
import type { SupabaseClient } from '@supabase/supabase-js'
import { Packer } from 'docx'
import { obtenerExpedienteAlumno, obtenerExpedienteGrupo, type ExpedienteAlumnoV1, type ExpedienteGrupoV1 } from '../seguimiento/expedienteAlumno'
import {
  PREFERENCIAS_DEFECTO,
  VERSION_VALORACION,
  claveDe,
  combinarPreferencias,
  describirPreferencias,
  hayPreferencias,
  prepararContextoAlumno,
  prepararContextoGrupo,
  valoracionVigente,
  type AlmacenValoraciones,
  type IdentidadValoracion,
  type Preferencias,
  type CapacidadOperacion,
  type OperacionAjuste,
  type PreferenciasRedaccion,
  type TipoValoracion,
  type ValoracionPedagogicaV1,
} from '../seguimiento/valoracionPedagogica'
import { ajustarValoracion, obtenerValoracion, type ClienteMensajes, type ResultadoValoracion, type UsoIA } from '../ia/generarValoracionPedagogica'
import { almacenValoracionesSupabase } from '../ia/almacenValoracionesSupabase'
import { componerFichaDescriptiva, componerReporteGrupal, componerReporteIndividual, textoDocumentoAcademico, type AlcancePeriodo, type DocumentoAcademico } from './maquetaAcademica'
import { generarPdfAcademico } from './pdfAcademico'
import { construirWordAcademico } from './wordAcademico'
import { perfilConGrupoAcademico, prepararEncabezado } from './encabezadoDocumento'
import { clienteServidorArchivos, marcarArchivoFallido, registrarArchivo } from './registroArchivos'
import { BUCKET_DOCUMENTOS_GENERADOS, eliminarArchivo, subirBuffer } from './almacenamiento'

// Cambia si cambia la maqueta o los generadores: invalida la reutilización
// de archivos (no la de valoraciones).
export const VERSION_DOCUMENTO_ACADEMICO = 2
// Privacidad (etapa 3): los documentos académicos NO tienen enlaces firmados.
// La CDN de Storage conserva la respuesta de un enlace firmado y la sigue
// entregando aunque el objeto se elimine (comprobado en E2E, incluso con
// cacheControl 0). Ver, Descargar y Copiar se recuperan siempre por archivoId
// con la sesión del docente (recuperarArchivoPropio), que exige que el
// registro siga activo antes de leer el objeto.

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
// Fecha (AAAA-MM-DD) de un instante en la zona horaria indicada.
const fechaLocal = (instante: string, zonaHoraria: string) => new Intl.DateTimeFormat('en-CA', { timeZone: zonaHoraria, year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date(instante))
const MIME = { pdf: 'application/pdf', word: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document' } as const
const EXT = { pdf: 'pdf', word: 'docx' } as const
const ETIQUETA: Record<TipoValoracion, string> = { ficha_descriptiva: 'Ficha descriptiva', reporte_individual: 'Reporte de evaluación', reporte_grupal: 'Reporte de evaluación del grupo' }
const SLUG: Record<TipoValoracion, string> = { ficha_descriptiva: 'ficha-descriptiva', reporte_individual: 'reporte-individual', reporte_grupal: 'reporte-grupal' }
const FALTANTE: Record<string, string> = {
  sin_resultados_confirmados: 'resultados confirmados de algún proyecto',
  sin_registros_asistencia: 'registros de asistencia',
  periodos_sin_fechas: 'fechas de los periodos de evaluación',
  sin_periodos_registrados: 'periodos de evaluación registrados',
}

export type SolicitudDocumentoAcademico = {
  docenteId: string // autenticado por quien llama (nunca del cuerpo de la solicitud)
  tipo: TipoValoracion
  grupoId: string
  alumnoId?: string | null
  alcance: AlcancePeriodo
  instruccionDocente?: string | null
  // El docente pidió expresamente el documento con la información disponible.
  conDocumentoAunSinEvidencia?: boolean
  preferencias?: Preferencias
  // Hito 4d-3: preferencias de redacción pedidas en esta solicitud (se
  // acumulan con las del documento) y si se trata de un ajuste del docente.
  preferenciasRedaccion?: PreferenciasRedaccion
  // Operación de edición estructurada (agregar, sustituir, eliminar…).
  operacion?: OperacionAjuste | null
}

// Referente documental persistible (p. ej. en el mensaje del Chat) y
// recuperable: identifica la valoración sin depender del cliente.
export type ReferenteDocumental = {
  version: 1
  tipo: TipoValoracion
  grupoId: string
  cicloEscolarId: string
  alumnoId: string | null
  inscripcionId: string | null
  alcance: AlcancePeriodo
  clave: string
  numero: number
}

// creadoEn: fecha de creación registrada (archivos_generados.creado_en).
export type ArchivoGuardado = { archivoId: string; ruta: string; nombre: string; tamanoBytes: number; creadoEn?: string }
export type ArchivoEntregable = ArchivoGuardado & { formato: 'pdf' | 'word'; reutilizado: boolean }

export type ResultadoDocumentoAcademico =
  | {
      estado: 'listo'
      referente: ReferenteDocumental
      valoracion: { estado: ValoracionPedagogicaV1['estado']; origen: ValoracionPedagogicaV1['origen']; numero: number; reutilizada: boolean; suficiencia: ValoracionPedagogicaV1['suficiencia']['general']
        // Ajuste pedido: aplicado (versión nueva) o sin cambio efectivo.
        ajuste?: 'aplicado' | 'sin_cambios' | 'no_aplicable'
        // Preferencias heredadas de la versión anterior al cambiar las evidencias.
        preferenciasConservadas?: string[] }
      archivos: { pdf: ArchivoEntregable; word: ArchivoEntregable }
      texto: string // para Copiar: el mismo contenido que PDF y Word
      historial: { tipo: string; titulo: string; grado: string | null; grupo: string | null; archivoId: string; archivoFormato: 'pdf' }
      costo: UsoIA | null
    }
  | { estado: 'sin_evidencia'; referente: ReferenteDocumental; explicacion: string; faltantes: string[]; costo: null }
  | { estado: 'error'; etapa: 'contexto' | 'valoracion' | 'archivos'; mensaje: string; recuperable: boolean; referente: ReferenteDocumental | null; costo: UsoIA | null; desactualizada?: true
      // La cantidad pedida no cabe: datos para aclarar (sin versión ni IA).
      capacidad?: CapacidadOperacion }

export type GrupoVerificado = { cicloEscolarId: string; cicloNombre: string | null; nivelEducativo: string | null; grado: string | null; grupo: string | null; nombre: string | null }

export interface ArchivosAcademicos {
  buscarActivo(docenteId: string, prefijo: string, ext: string): Promise<ArchivoGuardado | null>
  // Se confirma contra la valoración exacta (clave y número): si se eliminó
  // durante la subida, el archivo no se entrega y su objeto se retira.
  guardar(datos: { docenteId: string; ruta: string; nombre: string; tipoMime: string; contenido: Buffer; clave: string; numero: number }): Promise<ArchivoGuardado>
}

export type DependenciasDocumento = {
  contexto: {
    grupo(grupoId: string, docenteId: string): Promise<GrupoVerificado | null>
    expedienteAlumno(alumnoId: string, docenteId: string, grupoId: string, cicloEscolarId: string, hoy: string): Promise<ExpedienteAlumnoV1 | null>
    expedienteGrupo(grupoId: string, grupoNombre: string | null, cicloEscolarId: string, hoy: string): Promise<ExpedienteGrupoV1>
    perfil(docenteId: string): Promise<Record<string, unknown> | null>
  }
  almacen: AlmacenValoraciones
  cliente: ClienteMensajes
  archivos: ArchivosAcademicos
  hoy: string
  zonaHoraria: string
  ahora?: () => string
}

const sha = (x: unknown) => createHash('sha256').update(typeof x === 'string' ? x : JSON.stringify(x)).digest('hex')
const nombreSeguro = (t: string) => t.replace(/[\\/:*?"<>|\u0000-\u001f]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 120)
const recuperableValoracion = (r: Extract<ResultadoValoracion, { estado: 'error' }>) => r.tipo !== 'rechazo' && r.tipo !== 'capacidad'

export async function generarDocumentoAcademico(s: SolicitudDocumentoAcademico, d: DependenciasDocumento): Promise<ResultadoDocumentoAcademico> {
  const errorContexto = (mensaje: string): ResultadoDocumentoAcademico => ({ estado: 'error', etapa: 'contexto', mensaje, recuperable: false, referente: null, costo: null })
  const individual = s.tipo !== 'reporte_grupal'
  if (!UUID.test(s.docenteId) || !UUID.test(s.grupoId) || (individual ? !s.alumnoId || !UUID.test(s.alumnoId) : !!s.alumnoId) || (s.alcance.tipo === 'periodo' && !UUID.test(s.alcance.id))) {
    return errorContexto('La solicitud no identifica correctamente el grupo, el alumno o el periodo.')
  }

  // 1. Contexto verificado con el cliente del docente.
  const grupo = await d.contexto.grupo(s.grupoId, s.docenteId)
  if (!grupo) return errorContexto('No encontré ese grupo entre tus grupos.')
  // 2. Privacidad grupal: antes de leer evidencias.
  const versionPrivacidad = individual ? null : await d.almacen.versionPrivacidad(s.grupoId, grupo.cicloEscolarId)

  const preferencias = s.preferencias ?? PREFERENCIAS_DEFECTO
  let e: ExpedienteAlumnoV1 | null = null
  let eg: ExpedienteGrupoV1 | null = null
  if (individual) {
    e = await d.contexto.expedienteAlumno(s.alumnoId!, s.docenteId, s.grupoId, grupo.cicloEscolarId, d.hoy)
    if (!e) return errorContexto('No encontré a ese alumno inscrito en el grupo y ciclo activos.')
  } else {
    eg = await d.contexto.expedienteGrupo(s.grupoId, grupo.nombre, grupo.cicloEscolarId, d.hoy)
  }
  const periodos = (e ?? eg)!.periodos
  if (s.alcance.tipo === 'periodo' && !periodos.some((p) => p.id === (s.alcance as { id: string }).id)) return errorContexto('Ese periodo no pertenece al ciclo escolar del grupo.')

  const p = e ? prepararContextoAlumno(e, s.tipo as 'ficha_descriptiva' | 'reporte_individual', s.alcance, preferencias) : prepararContextoGrupo(eg!, s.alcance, { nivelEducativo: grupo.nivelEducativo, grado: grupo.grado }, preferencias)
  const identidadBase: Omit<IdentidadValoracion, 'huellaEvidencias' | 'versionEsquema' | 'preferencias'> = {
    docenteId: s.docenteId, grupoId: s.grupoId, cicloEscolarId: grupo.cicloEscolarId,
    sujeto: e ? { tipo: 'alumno', alumnoId: s.alumnoId!, inscripcionId: e.historial.alcance.inscripcionId } : { tipo: 'grupo' },
    tipo: s.tipo, alcance: s.alcance,
  }
  const identidad: IdentidadValoracion = { ...identidadBase, huellaEvidencias: p.huella, versionEsquema: VERSION_VALORACION, preferencias: p.contexto.preferencias }
  const referenteDe = (v: { clave: string; numero: number }): ReferenteDocumental => ({
    version: 1, tipo: s.tipo, grupoId: s.grupoId, cicloEscolarId: grupo.cicloEscolarId,
    alumnoId: e ? s.alumnoId! : null, inscripcionId: e ? e.historial.alcance.inscripcionId : null, alcance: s.alcance, clave: v.clave, numero: v.numero,
  })

  // 3. Valoración (almacén permanente con service_role, ya verificado el contexto).
  const deps = { cliente: d.cliente, almacen: d.almacen, ahora: d.ahora }
  let r: ResultadoValoracion
  let ajuste: 'aplicado' | 'sin_cambios' | 'no_aplicable' | undefined
  let conservadas: string[] = []
  try {
    const instruccion = s.instruccionDocente?.trim() || null
    const pideAjuste = !!instruccion || hayPreferencias(s.preferenciasRedaccion)
    const vigente = valoracionVigente(await d.almacen.listar({ docenteId: s.docenteId, grupoId: s.grupoId, clave: claveDe(identidad) }), identidad)
    if (vigente) {
      // Mismas evidencias: ajuste (1 llamada) solo si se pidió; si no, se reutiliza sin IA.
      if (pideAjuste && vigente.estado === 'completa') {
        r = await ajustarValoracion(p, vigente, instruccion ?? 'Aplica las preferencias de redacción indicadas.', deps, { versionPrivacidad, preferenciasRedaccion: s.preferenciasRedaccion, operacion: s.operacion })
        ajuste = r.estado === 'reutilizada' && r.sinCambios ? 'sin_cambios' : r.estado === 'generada' ? 'aplicado' : undefined
      } else {
        r = { estado: 'reutilizada', valoracion: vigente, costo: null }
        if (pideAjuste) ajuste = 'no_aplicable'
      }
    } else {
      // Evidencias nuevas (o primera vez): se heredan las preferencias de
      // redacción acumuladas del mismo documento (identidad académica); las
      // instrucciones puntuales anteriores no, porque dependían de otras evidencias.
      const anterior = await d.almacen.ultimaDeIdentidad(identidadBase)
      const heredadas = combinarPreferencias(null, anterior?.preferenciasRedaccion)
      const nuevas = combinarPreferencias(null, s.preferenciasRedaccion)
      conservadas = describirPreferencias(Object.fromEntries(Object.entries(heredadas).filter(([k]) => !(k in nuevas))))
      r = await obtenerValoracion(p, identidadBase, deps, { versionPrivacidad, instruccionDocente: instruccion, preferenciasRedaccion: combinarPreferencias(heredadas, nuevas) })
      if (pideAjuste && r.estado === 'generada') ajuste = 'aplicado'
    }
  } catch (err) {
    return { estado: 'error', etapa: 'valoracion', mensaje: `No se pudo consultar las valoraciones guardadas: ${err instanceof Error ? err.message : String(err)}`, recuperable: true, referente: null, costo: null }
  }
  if (r.estado === 'error') return { estado: 'error', etapa: 'valoracion', mensaje: r.mensaje, recuperable: recuperableValoracion(r), referente: r.tipo === 'desactualizada' ? referenteDe(r.vigente) : null, costo: r.costo, ...(r.tipo === 'desactualizada' ? { desactualizada: true as const } : {}), ...(r.tipo === 'capacidad' ? { capacidad: r.capacidad } : {}) }
  const v = r.valoracion
  const referente = referenteDe(v)

  // 4. Sin evidencia: explicación natural, sin documento vacío.
  if (v.estado === 'evidencia_insuficiente' && !s.conDocumentoAunSinEvidencia) {
    const faltantes = e ? e.faltantes.map((f) => FALTANTE[f.codigo]).filter(Boolean) : ['resultados confirmados del grupo']
    return { estado: 'sin_evidencia', referente, explicacion: v.explicacion ?? 'Todavía no hay evidencia suficiente para una valoración.', faltantes, costo: null }
  }

  // 5. Documento y archivos.
  const perfil = await d.contexto.perfil(s.docenteId)
  const enc = prepararEncabezado(perfilConGrupoAcademico(perfil ?? {}, { grado: grupo.grado, grupo: grupo.grupo }), d.zonaHoraria)
  const opciones = { fechaCorte: d.hoy }
  const componer = (o: typeof opciones): DocumentoAcademico => s.tipo === 'ficha_descriptiva' ? componerFichaDescriptiva(e!, s.alcance, v, o)
    : s.tipo === 'reporte_individual' ? componerReporteIndividual(e!, s.alcance, v, o)
    : componerReporteGrupal(eg!, s.alcance, { nombre: grupo.nombre, nivelEducativo: grupo.nivelEducativo, cicloNombre: grupo.cicloNombre }, v, o)
  const doc = componer(opciones)
  // Huella del documento SIN la fecha del día (encabezado ni fecha de corte):
  // mientras no cambien la valoración (evidencias, versión, preferencias), la
  // configuración documental ni el diseño, se reutilizan los mismos archivos
  // en cualquier conversación y cualquier día (sin duplicar archivos,
  // objetos ni historial). El archivo conserva la fecha en que se creó.
  const huellaDoc = sha([VERSION_DOCUMENTO_ACADEMICO, v.clave, v.numero, sha({ i: v.interpretaciones, r: v.recomendaciones, x: v.explicacion }), { ...enc, fecha: '' }, s.alcance, s.tipo])
  // Segmento de 24 hex: 12 de la clave de la valoración (alcance, sujeto y
  // evidencias) + 12 de la huella del documento. Así la identidad y el
  // alcance quedan inequívocos en la ruta (Lista los resuelve por la clave).
  const prefijo = `${s.docenteId}/academicos/${s.grupoId}/${e ? e.historial.alcance.inscripcionId : 'grupo'}/${SLUG[s.tipo]}-v${v.numero}-${v.clave.slice(0, 12)}${huellaDoc.slice(0, 12)}`
  const sujeto = e ? e.alumno.nombre : grupo.nombre ?? [grupo.grado, grupo.grupo].filter(Boolean).join(' ')
  const nombreBase = nombreSeguro(`${ETIQUETA[s.tipo]} - ${sujeto}`)

  const entregables: Partial<Record<'pdf' | 'word', ArchivoEntregable>> = {}
  try {
    for (const formato of ['pdf', 'word'] as const) {
      const nombre = `${nombreBase}.${EXT[formato]}`
      let guardado = await d.archivos.buscarActivo(s.docenteId, prefijo, EXT[formato])
      const reutilizado = !!guardado
      if (!guardado) {
        const contenido = formato === 'pdf' ? Buffer.from((await generarPdfAcademico(doc, enc)).bytes) : await Packer.toBuffer(construirWordAcademico(doc, enc))
        // Sufijo UUID completo: una ruta eliminada nunca se reutiliza (un
        // enlace anterior jamás apunta a un objeto nuevo).
        guardado = await d.archivos.guardar({ docenteId: s.docenteId, ruta: `${prefijo}-${randomUUID()}.${EXT[formato]}`, nombre, tipoMime: MIME[formato], contenido, clave: v.clave, numero: v.numero })
      }
      entregables[formato] = { ...guardado, formato, reutilizado }
    }
  } catch (err) {
    // La valoración ya quedó guardada: reintentar regenera los archivos sin IA.
    return { estado: 'error', etapa: 'archivos', mensaje: `La valoración está guardada, pero no se pudo preparar el archivo: ${err instanceof Error ? err.message : String(err)}`, recuperable: true, referente, costo: r.costo }
  }

  // Archivos reutilizados: su texto (Copiar, historial) conserva la fecha de
  // corte con la que se emitieron, derivada de su fecha de creación
  // registrada en la zona horaria del docente; nunca la del día de hoy.
  const emitido = entregables.pdf!.reutilizado ? entregables.pdf!.creadoEn : undefined
  const docTexto = emitido ? componer({ ...opciones, fechaCorte: fechaLocal(emitido, d.zonaHoraria) }) : doc

  return {
    estado: 'listo',
    referente,
    valoracion: { estado: v.estado, origen: v.origen, numero: v.numero, reutilizada: r.estado === 'reutilizada', suficiencia: v.suficiencia.general,
      ...(ajuste ? { ajuste } : {}), ...(conservadas.length && r.estado === 'generada' ? { preferenciasConservadas: conservadas } : {}) },
    archivos: { pdf: entregables.pdf!, word: entregables.word! },
    texto: textoDocumentoAcademico(docTexto).join('\n'),
    historial: { tipo: ETIQUETA[s.tipo], titulo: nombreBase, grado: grupo.grado, grupo: grupo.grupo, archivoId: entregables.pdf!.archivoId, archivoFormato: 'pdf' },
    costo: r.costo,
  }
}

// ---------------------------------------------------------------------------
// Dependencias reales.
// ---------------------------------------------------------------------------
export function archivosAcademicosSupabase(sb: SupabaseClient = clienteServidorArchivos()): ArchivosAcademicos {
  return {
    async buscarActivo(docenteId, prefijo, ext) {
      // El prefijo solo contiene identificadores, hexadecimales y guiones (sin comodines).
      const { data, error } = await sb.from('archivos_generados').select('id, ruta, nombre, tamano_bytes, creado_en')
        .eq('docente_id', docenteId).eq('estado', 'activo').like('ruta', `${prefijo}-%.${ext}`)
        .order('creado_en', { ascending: false }).limit(1).maybeSingle()
      if (error) throw new Error(`No se pudo consultar los archivos: ${error.message}`)
      return data ? { archivoId: data.id, ruta: data.ruta, nombre: data.nombre, tamanoBytes: Number(data.tamano_bytes), ...(data.creado_en ? { creadoEn: data.creado_en } : {}) } : null
    },
    async guardar(x) {
      const { id } = await registrarArchivo({ docenteId: x.docenteId, ruta: x.ruta, nombre: x.nombre, tipoMime: x.tipoMime, tamanoBytes: x.contenido.length, clase: 'conservar', conversacionId: null })
      try {
        await subirBuffer(sb, x.ruta, x.contenido, x.tipoMime)
      } catch (err) {
        await marcarArchivoFallido(id, err)
        await eliminarArchivo(sb, x.ruta, BUCKET_DOCUMENTOS_GENERADOS)
        throw err
      }
      // Confirmación académica: solo se activa si la valoración (clave y
      // versión) sigue existiendo en el mismo contexto. Si no, o si el
      // registro desapareció, el objeto recién subido se retira y no se entrega.
      const { data: estado, error } = await sb.rpc('confirmar_archivo_academico', { p_docente_id: x.docenteId, p_archivo_id: id, p_clave: x.clave, p_numero: x.numero })
      if (error || estado !== 'activo') {
        await eliminarArchivo(sb, x.ruta, BUCKET_DOCUMENTOS_GENERADOS)
        throw new Error(error ? `No se pudo confirmar el archivo: ${error.message}` : 'El documento dejó de estar disponible durante su preparación (se eliminaron datos).')
      }
      return { archivoId: id, ruta: x.ruta, nombre: x.nombre, tamanoBytes: x.contenido.length }
    },
  }
}

// sbDocente: cliente con la sesión del docente (RLS). sbServidor: service
// role, solo para el almacén y los archivos tras verificar el contexto.
export function dependenciasDocumentoReales(o: { sbDocente: SupabaseClient; sbServidor: SupabaseClient; cliente: ClienteMensajes; hoy: string; zonaHoraria: string }): DependenciasDocumento {
  return {
    contexto: {
      async grupo(grupoId, docenteId) {
        const { data, error } = await o.sbDocente.from('grupos')
          .select('id, docente_id, ciclo_escolar_id, grado, grupo, nombre_grupo, nivel_educativo, ciclos_escolares(nombre)')
          .eq('id', grupoId).eq('docente_id', docenteId).maybeSingle()
        if (error) throw error
        if (!data || data.docente_id !== docenteId || !data.ciclo_escolar_id) return null
        const ciclo = data.ciclos_escolares as { nombre: string | null } | { nombre: string | null }[] | null
        const gradoGrupo = [data.grado ? `${data.grado}°` : null, data.grupo].filter(Boolean).join(' ') || null
        return { cicloEscolarId: data.ciclo_escolar_id, cicloNombre: (Array.isArray(ciclo) ? ciclo[0]?.nombre : ciclo?.nombre) ?? null, nivelEducativo: data.nivel_educativo, grado: data.grado, grupo: data.grupo, nombre: data.nombre_grupo || gradoGrupo }
      },
      expedienteAlumno: (alumnoId, docenteId, grupoId, cicloEscolarId, hoy) => obtenerExpedienteAlumno(o.sbDocente, alumnoId, docenteId, grupoId, cicloEscolarId, hoy),
      expedienteGrupo: (grupoId, grupoNombre, cicloEscolarId, hoy) => obtenerExpedienteGrupo(o.sbDocente, { grupoId, grupoNombre, cicloEscolarId }, hoy),
      async perfil(docenteId) {
        const { data, error } = await o.sbDocente.from('perfiles_docentes').select('*').eq('id', docenteId).maybeSingle()
        if (error) throw error
        return data
      },
    },
    almacen: almacenValoracionesSupabase(o.sbServidor),
    cliente: o.cliente,
    archivos: archivosAcademicosSupabase(o.sbServidor),
    hoy: o.hoy,
    zonaHoraria: o.zonaHoraria,
  }
}
