// lib/planeacion/curricularAprobacion.ts
//
// Hito 1, Parte 3 — identidad curricular y trazabilidad de una planeación
// al APROBARLA. Misma regla que la Parte 2 (completarBorradorCurricular),
// aplicada al texto del borrador vigente con el catálogo del grupo
// RECARGADO de la base de datos con la sesión del docente (RLS):
//   - un contenido cuenta como del catálogo solo si su texto coincide
//     exactamente con el de un contenido del catálogo del grupo (su grado,
//     fase, versión curricular o Programa Analítico vigente): se selecciona
//     por el identificador de esa fila, sin depender de su puntuación;
//   - de sus PDA, solo cuentan los que el docente REVISÓ en el borrador
//     (la línea "PDA de referencia" de la sección del servidor, o la línea
//     "PDA:" del resumen en borradores anteriores): nunca se añade ni se
//     sustituye en silencio un PDA que no vio, aunque el catálogo haya
//     cambiado;
//   - lo no reconocido se conserva literal: indicado por el docente (está
//     en sus mensajes) o propuesta no verificada.
// Ninguna etiqueta escrita por el modelo o el cliente cuenta como
// verificación. Sin IA; una sola carga curricular. Si la carga falla, la
// aprobación sigue: nada se marca como verificado.

import type { SupabaseClient } from '@supabase/supabase-js'
import { extraerTextoCompletoBorrador, type ResumenBorrador } from './extraerBorrador'
import { cargarCandidatosCurricularesGrupo, normalizarTexto, type CandidatoCurricularPlaneacion, type CargaCurricularGrupo, type ReferenciaDocente } from './resolverCurricularPlaneacion'
import { reconocerCandidatosPorTexto, type EntradaCurricular } from './validarSeleccionCurricularPlaneacion'
import { construirIdentidadCurricularVisible, elementosDeGrupoEnSeccion, normalizarSeccionCurricular, ETIQUETA_PDA_DE_REFERENCIA, ETIQUETA_PDA_SELECCIONADOS, type IdentidadCurricularVisible } from './identidadCurricularVisibleBorrador'
import { clasificarNoReconocidas, entradasCurricularesDelResumen } from './completarBorradorCurricular'
import { elementosDeCandidatos, registroDeCotejo, type Cotejador, type CotejoCurricular, type ElementoCurricular } from './cotejoCurricular'

// Trazabilidad guardada en planeacion_proyectos.evaluacion.trazabilidad_curricular.
// Conserva los nombres de los registros anteriores (programaAnaliticoId,
// programaAnaliticoVersionId, items[].programaAnaliticoItemId, pda[]) y
// añade el contexto completo; `esquema` distingue esta forma.
export type TrazabilidadCurricularAprobada = {
  esquema: 'planeacion-curricular-v1'
  grupoId: string
  nivelEducativo: string | null
  gradoClave: string | null
  curriculoGradoId: string | null
  curriculoFaseId: string | null
  curriculoFaseClave: string | null
  curriculoVersionId: string | null
  fuente: 'programa_analitico' | 'catalogo_app' | null
  estadoVerificacion: 'oficial_vigente' | 'pendiente_validacion_oficial' | null
  programaAnaliticoId: string | null
  programaAnaliticoVersionId: string | null
  // Por qué no hubo catálogo (sin cobertura, carga fallida…), si aplica.
  motivoSinCatalogo: string | null
  items: {
    id: string
    programaAnaliticoItemId: string | null
    fuente: 'programa_analitico' | 'catalogo_app'
    decision: 'sin_ajuste' | 'contextualizado' | 'local' | null
    estadoVerificacion: 'oficial_vigente' | 'pendiente_validacion_oficial' | 'local_del_docente'
    curriculoContenidoId: string | null
    campoFormativo: { id: string; nombre: string } | null
    texto: string
    // Aditivos (2026-12-31): el título del catálogo curricular (lo que se
    // coteja) y, aparte, la adaptación del Programa Analítico. Ausentes en
    // trazabilidades anteriores: nunca se reconstruyen ni se infieren.
    textoCatalogo?: string | null
    adaptacionAnalitico?: string | null
    // Solo los PDA SELECCIONADOS para la planeación (texto canónico completo).
    pda: { id: string; curriculoPdaGradoId: string; curriculoPdaId: string; texto: string }[]
  }[]
  delDocente: ReferenciaDocente[]
  propuestasNoVerificadas: ReferenciaDocente[]
  // Constancia del cotejo documental hecho al aprobar (registroDeCotejo). No es
  // prueba de autenticidad: esta fila la puede modificar el docente, así que
  // nunca se vuelve a presentar desde aquí (se coteja de nuevo).
  cotejo?: ReturnType<typeof registroDeCotejo>
}

export type CurricularAprobado = {
  identidad: IdentidadCurricularVisible | null
  trazabilidad: TrazabilidadCurricularAprobada
  // Texto definitivo para Word/PDF: el borrador aprobado con UNA sola
  // sección de contenidos y PDA (la validada), sin resumen ni pregunta.
  textoDefinitivo: string
  // Ciclo escolar del grupo (para el periodo de evaluación), si se resolvió.
  cicloEscolarGrupo: string | null
  // Elementos del catálogo aprobados (con sus identificadores), los títulos de
  // su catálogo y su contexto: lo que se coteja contra el programa oficial.
  cotejable?: { elementos: ElementoCurricular[]; titulosCatalogo: string[]; contexto: { nivelEducativo: string | null; curriculoFaseClave: string | null } | null }
}

// PDA que el docente vio en la última sección curricular del borrador
// (en lista o en el formato anterior de una línea). null si el borrador
// no tiene sección (borradores anteriores).
export function pdaRevisadosEnSeccion(contenido: string): string[] | null {
  // La etiqueta vigente (PDA seleccionados) o la de borradores anteriores.
  const vigentes = elementosDeGrupoEnSeccion(contenido, ETIQUETA_PDA_SELECCIONADOS)
  return vigentes?.length ? vigentes : elementosDeGrupoEnSeccion(contenido, ETIQUETA_PDA_DE_REFERENCIA)
}

function textoDeCandidato(c: CandidatoCurricularPlaneacion): string {
  if (c.decision === 'local') return c.textoLocal ?? ''
  if (c.decision === 'contextualizado') return c.textoContextualizado ?? c.tituloContenido ?? ''
  return c.tituloContenido ?? ''
}

// Pura: decide con el catálogo ya cargado. Exportada para las pruebas.
export function decidirCurricularAprobacion(
  carga: CargaCurricularGrupo | { ok: false; motivo: string },
  grupoId: string,
  contenidoBorrador: string,
  resumen: Pick<ResumenBorrador, 'contenidos' | 'pda'>,
  textosDocente: string[]
): CurricularAprobado {
  const revisados = pdaRevisadosEnSeccion(contenidoBorrador)
  const candidatos = carga.ok ? carga.candidatos : []
  const entradasResumen = entradasCurricularesDelResumen(resumen.contenidos, resumen.pda, candidatos)
  const entradasPda: EntradaCurricular[] = revisados === null ? [] : revisados.map((texto) => ({ tipo: 'pda' as const, texto }))
  const entradas = [...entradasResumen, ...entradasPda.filter((e) => !entradasResumen.some((r) => r.tipo === 'pda' && normalizarTexto(r.texto) === normalizarTexto(e.texto)))]

  const { aceptados, pdaElegidos, noReconocidas } = reconocerCandidatosPorTexto(candidatos, entradas)
  // Solo los PDA del catálogo que el docente revisó, por su identificador.
  const validados = aceptados.map((c) => ({ ...c, pda: pdaElegidos.get(c.id) ?? [] }))
  const { delDocente, propuestas } = clasificarNoReconocidas(noReconocidas, textosDocente)
  const identidad = construirIdentidadCurricularVisible(validados, delDocente, propuestas)

  const contexto = carga.ok ? carga.contexto : null
  const trazabilidad: TrazabilidadCurricularAprobada = {
    esquema: 'planeacion-curricular-v1',
    grupoId,
    nivelEducativo: contexto?.nivelEducativo ?? null,
    gradoClave: contexto?.gradoGrupo ?? null,
    curriculoGradoId: contexto?.curriculoGradoId ?? null,
    curriculoFaseId: contexto?.curriculoFaseId ?? null,
    curriculoFaseClave: contexto?.curriculoFaseClave ?? null,
    curriculoVersionId: contexto?.curriculoVersionId ?? null,
    fuente: carga.ok ? carga.fuente : null,
    estadoVerificacion: carga.ok ? carga.estadoVerificacion : null,
    programaAnaliticoId: carga.ok ? carga.programaAnalitico?.id ?? null : null,
    programaAnaliticoVersionId: carga.ok ? carga.programaAnalitico?.versionId ?? null : null,
    motivoSinCatalogo: carga.ok ? null : carga.motivo,
    items: validados.map((c) => ({
      id: c.id,
      programaAnaliticoItemId: c.fuente === 'programa_analitico' ? c.id : null,
      fuente: c.fuente,
      decision: c.decision,
      estadoVerificacion: c.estadoVerificacion,
      curriculoContenidoId: c.curriculoContenidoId,
      campoFormativo: c.campoFormativo ? { id: c.campoFormativo.id, nombre: c.campoFormativo.nombre } : null,
      texto: textoDeCandidato(c),
      ...(c.decision !== 'local' && c.tituloContenido ? { textoCatalogo: c.tituloContenido, adaptacionAnalitico: c.decision === 'contextualizado' && c.textoContextualizado && c.textoContextualizado !== c.tituloContenido ? c.textoContextualizado : null } : {}),
      pda: c.pda.map((p) => ({ id: p.id, curriculoPdaGradoId: p.curriculoPdaGradoId, curriculoPdaId: p.curriculoPdaId, texto: p.texto })),
    })),
    delDocente: identidad?.delDocente ?? [],
    propuestasNoVerificadas: identidad?.propuestas ?? [],
  }

  const cotejable = { elementos: elementosDeCandidatos(validados), titulosCatalogo: candidatos.flatMap((c) => (c.tituloContenido ? [c.tituloContenido] : [])), contexto: contexto ? { nivelEducativo: contexto.nivelEducativo, curriculoFaseClave: contexto.curriculoFaseClave } : null }
  return { identidad, trazabilidad, textoDefinitivo: textoDefinitivoConIdentidad(contenidoBorrador, identidad), cicloEscolarGrupo: contexto?.cicloEscolarId ?? null, cotejable }
}

// El cotejo (calculado por el servidor) en la identidad, el texto definitivo y
// la constancia de la trazabilidad.
export function conCotejo(c: CurricularAprobado, contenidoBorrador: string, cotejo: CotejoCurricular): CurricularAprobado {
  if (!c.identidad) return c
  const identidad = { ...c.identidad, cotejo }
  const textoDefinitivo = textoDefinitivoConIdentidad(contenidoBorrador, identidad)
  return { ...c, identidad, textoDefinitivo, trazabilidad: { ...c.trazabilidad, cotejo: registroDeCotejo(cotejo) } }
}

export async function resolverCurricularAprobacion(
  sb: SupabaseClient,
  grupoId: string,
  contenidoBorrador: string,
  resumen: Pick<ResumenBorrador, 'contenidos' | 'pda'>,
  textosDocente: string[],
  // Cotejador del servidor (cotejadorDeServidor): coteja contenidos y PDA con el programa oficial.
  cotejar: Cotejador | null = null
): Promise<CurricularAprobado> {
  let carga: CargaCurricularGrupo | { ok: false; motivo: string }
  try {
    carga = await cargarCandidatosCurricularesGrupo(sb, grupoId)
  } catch (e) {
    console.error('[PLANEACION_GENERAR][aprobar] fallo cargando el catálogo curricular (nada se marca como verificado):', e)
    carga = { ok: false, motivo: 'CARGA_FALLIDA' }
  }
  const decidido = decidirCurricularAprobacion(carga, grupoId, contenidoBorrador, resumen, textosDocente)
  if (!cotejar || !decidido.identidad || !decidido.cotejable?.elementos.length) return decidido
  const { elementos, titulosCatalogo, contexto } = decidido.cotejable
  return conCotejo(decidido, contenidoBorrador, await cotejar(contexto, elementos, titulosCatalogo))
}

// Periodo de evaluación de la planeación: el ÚNICO periodo del ciclo del
// grupo que contiene su fecha de inicio. Sin periodos, sin coincidencia o
// con más de una (solapados) → null: nunca se elige uno arbitrario.
export function resolverPeriodoPorFechaInicio<T extends { id: string; fecha_inicio: string | null; fecha_fin: string | null }>(periodos: T[], fechaInicio: string): T | null {
  const coinciden = periodos.filter((p) => p.fecha_inicio && p.fecha_fin && p.fecha_inicio <= fechaInicio && fechaInicio <= p.fecha_fin)
  return coinciden.length === 1 ? coinciden[0] : null
}

// ------------------------------------------------------------------
// Fuente canónica en reintentos: si un intento anterior ya consolidó la
// trazabilidad, la identidad se reconstruye EXCLUSIVAMENTE desde ella
// (nunca desde el catálogo actual, que pudo cambiar). Una trazabilidad
// con otra forma (registros anteriores) no se interpreta: null.
// ------------------------------------------------------------------
export function esTrazabilidadCanonica(valor: unknown): valor is TrazabilidadCurricularAprobada {
  const t = valor as Partial<TrazabilidadCurricularAprobada> | null
  return !!t && typeof t === 'object' && t.esquema === 'planeacion-curricular-v1'
    && Array.isArray(t.items) && Array.isArray(t.delDocente) && Array.isArray(t.propuestasNoVerificadas)
    && t.items.every((i) => !!i && typeof i.texto === 'string' && Array.isArray(i.pda) && i.pda.every((p) => !!p && typeof p.texto === 'string'))
}

export function identidadDesdeTrazabilidad(t: TrazabilidadCurricularAprobada): IdentidadCurricularVisible | null {
  const unicos = (lista: string[]) => [...new Set(lista.map((x) => x.trim()).filter(Boolean))]
  const contenidos = unicos(t.items.filter((i) => i.decision !== 'local').map((i) => i.texto))
  const contenidosLocales = unicos(t.items.filter((i) => i.decision === 'local').map((i) => i.texto))
  const pda = unicos(t.items.flatMap((i) => i.pda.map((p) => p.texto)))
  if (contenidos.length + contenidosLocales.length + pda.length + t.delDocente.length + t.propuestasNoVerificadas.length === 0) return null
  // Solo si la trazabilidad TRAE la distinción (aprobaciones posteriores al
  // 2026-12-31); una histórica se presenta como se aprobó.
  const conCatalogo = t.items.filter((i) => i.decision !== 'local' && i.textoCatalogo)
  const catalogo = conCatalogo.length && conCatalogo.length === t.items.filter((i) => i.decision !== 'local').length
    ? conCatalogo.map((i) => ({ titulo: i.textoCatalogo!, adaptacion: i.adaptacionAnalitico ?? null })) : null
  return {
    fuente: t.items.length > 0 ? t.fuente : null,
    estadoVerificacion: contenidos.length > 0 || pda.length > 0 ? t.estadoVerificacion : null,
    contenidos,
    pda,
    ...(catalogo ? { catalogo } : {}),
    contenidosLocales,
    delDocente: t.delDocente,
    propuestas: t.propuestasNoVerificadas,
  }
}

// Texto definitivo para Word/PDF a partir de una identidad ya decidida.
// Misma normalización que el Chat y las vistas previas.
export function textoDefinitivoConIdentidad(contenidoBorrador: string, identidad: IdentidadCurricularVisible | null): string {
  return extraerTextoCompletoBorrador(normalizarSeccionCurricular(contenidoBorrador, identidad))
}
