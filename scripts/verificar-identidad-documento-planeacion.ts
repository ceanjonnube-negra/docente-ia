// scripts/verificar-identidad-documento-planeacion.ts
//
// Identidad de planeación del documento activo del Chat
// (lib/planeacion/identidadDocumentoPlaneacion.ts, migración 20261231000007):
// vínculo estructurado revalidado al leer, recuperación histórica restringida,
// vínculos manipulados, aislamiento entre grupos, versiones no vigentes;
// intención sobre fuentes del único Nivel0 (intencion_fuentes) y procedencia
// sellada heredada por el ajuste. Caso real: el ajuste de las 16:18 del
// 2026-12-30 (Preview 782de25), exportado de E2E en solo lectura.
//
// Sin red, sin credenciales, sin IA:
//   npx tsx scripts/verificar-identidad-documento-planeacion.ts

import { readFileSync } from 'node:fs'
import type { SupabaseClient } from '@supabase/supabase-js'
import { leerPlaneacionVersionMensaje, mensajeIdentidadNoModificable, mensajeVersionNoVigente, resolverPlaneacionDelReferente, resueltaComoPlaneacion, vinculoDeVersionPorId, vinculoDeVersionPublicada } from '../lib/planeacion/identidadDocumentoPlaneacion'
import { mensajeDeRespuesta } from '../lib/asistente/textoFinalChat'
import { documentoParaHistorial, MARCADOR_DOCUMENTO_RECUPERADO } from '../lib/asistente/documentos'
import { normalizarClasificacion } from '../lib/clasificadorNivel0'
import { pideFuentesNuevas, politicaDeRecuperacion } from '../lib/acervo/politicaFuentes'
import { estadoDeFuentes, avisosDeCalidad } from '../lib/verificacion/avisosCalidad'
import { procedenciaParaContenido, leerProcedenciaSellada, huellaContenido } from '../lib/planeacion/procedenciaPlaneacion'
import { seleccionCurricularCambio } from '../lib/planeacion/aprobarAjuste'
import { extraerResumenBorrador } from '../lib/planeacion/extraerBorrador'
import { renglonesDe } from '../lib/acervo/anclas'
import { ejecutarEnTurno, diferirPlaneacionVersionAlTurno, type ContextoTurno } from '../lib/chat/contextoTurno'

let fallos = 0
function verificar(condicion: boolean, mensaje: string) {
  console.log(`${condicion ? '✓' : '✗'} ${mensaje}`)
  if (!condicion) fallos++
}

type Caso = { conversacionId: string; mensajeAprobacionId: string; planeacionId: string; grupoId: string; nombre: string; version: number; versionId: string; numero: number; borradorClave: string; contenido: string; procedencia: unknown; proyecto: { contenidos: string[]; pda: string[]; campos_formativos: string[] }; instruccion: string; edicion: string }
const caso = JSON.parse(readFileSync(new URL('./fixtures/identidad-academica/ajuste-planeacion-1618.json', import.meta.url), 'utf8')) as Caso
const DOCENTE = '98e734ef-5da6-474e-9192-91331451f35f'
const OTRO = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb'
const OTRO_GRUPO = 'b1000000-0000-4000-8000-000000000001'

// ---------- Cliente falso con RLS del docente ----------
type Fila = Record<string, unknown>
function base() {
  return {
    planeaciones: [{ id: caso.planeacionId, grupo_id: caso.grupoId, version: caso.version, nombre: caso.nombre, docente_id: DOCENTE }] as Fila[],
    planeacion_versiones: [{ id: caso.versionId, planeacion_id: caso.planeacionId, numero: caso.numero, contenido: caso.contenido, borrador_clave: caso.borradorClave, grupo_id: caso.grupoId, docente_id: DOCENTE }] as Fila[],
    mensajes_chat: [{ id: `${caso.conversacionId}:${caso.mensajeAprobacionId}`, rol: 'asistente', docente_id: DOCENTE, contenido: { contenidoDocumento: caso.contenido, archivo: {}, turnoId: 'a496b5d8' } }] as Fila[],
    conversaciones_chat: [{ id: caso.conversacionId, docente_id: DOCENTE, planeacion_activa: null }] as Fila[],
  }
}
function cliente(tablas: Record<string, Fila[]>, docente = DOCENTE): SupabaseClient {
  class Consulta {
    private filtros: ((f: Fila) => boolean)[] = []
    constructor(private tabla: string) {}
    select() { return this }
    eq(c: string, v: unknown) { this.filtros.push((f) => f[c] === v); return this }
    private filas() { return (tablas[this.tabla] ?? []).filter((f) => (f.docente_id === undefined || f.docente_id === docente) && this.filtros.every((p) => p(f))) }
    maybeSingle() { return Promise.resolve({ data: this.filas()[0] ?? null, error: null }) }
    then<T>(ok: (v: { data: Fila[]; error: null }) => T) { return Promise.resolve({ data: this.filas(), error: null }).then(ok) }
  }
  return { from: (t: string) => new Consulta(t) } as unknown as SupabaseClient
}
// La fila canónica del referente ya leída por validarReferente: su documento y su vínculo.
const filaDe = (t: Record<string, Fila[]>) => { const c = t.mensajes_chat[0].contenido as Fila; return { documento: c.contenidoDocumento as string, vinculo: { presente: 'planeacionVersion' in c, valor: c.planeacionVersion ?? null } } }
const resolver = (t: Record<string, Fila[]>, o: { grupo?: string | null; conversacion?: string | null; documento?: string | null; docente?: string; error?: boolean } = {}) =>
  resolverPlaneacionDelReferente(o.error ? clienteConError() : cliente(t, o.docente ?? DOCENTE), { docenteId: o.docente ?? DOCENTE, grupoActivoId: o.grupo === undefined ? caso.grupoId : o.grupo, conversacionId: o.conversacion === undefined ? caso.conversacionId : o.conversacion, documento: o.documento === undefined ? filaDe(t).documento : o.documento, vinculo: filaDe(t).vinculo })
function clienteConError(): SupabaseClient {
  const q = { select: () => q, eq: () => q, maybeSingle: () => Promise.resolve({ data: null, error: { message: 'red' } }), then: <T>(ok: (v: { data: null; error: { message: string } }) => T) => Promise.resolve({ data: null, error: { message: 'red' } }).then(ok) }
  return { from: () => q } as unknown as SupabaseClient
}
const vinculo = { planeacionId: caso.planeacionId, versionId: caso.versionId, numero: caso.numero, operacion: 'aprobacion' as const }
const conVinculo = (v: unknown) => { const t = base(); (t.mensajes_chat[0].contenido as Fila).planeacionVersion = v; return t }

async function main() {
  console.log('\n== 1. Caso real de las 16:18: mensaje de aprobación sin vínculo (histórico)')
  const r1 = await resolver(base())
  verificar(resueltaComoPlaneacion(r1) && r1.estado === 'historica' && r1.planeacionId === caso.planeacionId && r1.numero === 1 && r1.vigente, '1a. Igualdad exacta y única en el grupo + aprobada desde ESTA conversación → planeación «Exploradores del cielo», versión 1 vigente')
  verificar((await resolver(base(), { conversacion: null })).estado === 'sin_identidad' && (await resolver(base(), { documento: null })).estado === 'sin_identidad', '1b. Sin conversación propia o sin documento canónico: sin identidad')
  const otraConv = base(); otraConv.mensajes_chat[0].id = `cccccccc-cccc-4ccc-8ccc-cccccccccccc:${caso.mensajeAprobacionId}`; otraConv.conversaciones_chat[0].id = 'cccccccc-cccc-4ccc-8ccc-cccccccccccc'
  const r1c = await resolver(otraConv, { conversacion: 'cccccccc-cccc-4ccc-8ccc-cccccccccccc' })
  verificar(r1c.estado === 'incierta' && !!mensajeIdentidadNoModificable(r1c), '1c. Mismo contenido en una conversación donde NO se aprobó ni consultó: incierta (no se vincula; para modificar, se pide aclarar)')
  otraConv.conversaciones_chat[0].planeacion_activa = { esquema: 'referencia-planeacion-v1', planeacionId: caso.planeacionId, numero: 1, opciones: [] }
  verificar((await resolver(otraConv, { conversacion: 'cccccccc-cccc-4ccc-8ccc-cccccccccccc' })).estado === 'historica', '1d. Con evidencia de consulta en esa conversación (planeacion_activa de esa versión): histórica')
  const dobles = base(); dobles.planeacion_versiones.push({ ...dobles.planeacion_versiones[0], id: 'e9999999-0000-4000-8000-000000000009', numero: 2 })
  verificar((await resolver(dobles)).estado === 'incierta', '1e. Dos versiones con contenido idéntico: incierta')
  verificar((await resolver(base(), { documento: `${caso.contenido}\nUna línea más` })).estado === 'sin_identidad', '1f. Un documento genérico distinto: sin identidad (la edición genérica sigue igual)')
  verificar((await resolver(base(), { grupo: OTRO_GRUPO })).estado === 'sin_identidad', '1g. Histórico solo dentro del grupo activo')

  console.log('\n== 2. Vínculo estructurado (revalidado al leer)')
  const r2 = await resolver(conVinculo(vinculo))
  verificar(r2.estado === 'vinculada' && resueltaComoPlaneacion(r2) && r2.versionId === caso.versionId, '2a. Vínculo válido: vinculada, versión exacta')
  verificar((await resolver(conVinculo({ ...vinculo, versionId: 'e8888888-0000-4000-8000-000000000008' }))).estado === 'invalida', '2b. Manipulado: versión inexistente o de otro docente → inválida')
  verificar((await resolver(conVinculo({ ...vinculo, numero: 2 }))).estado === 'invalida', '2c. Manipulado: número que no es el de la versión → inválida')
  verificar((await resolver(conVinculo({ ...vinculo, extra: 1 }))).estado === 'invalida' && (await resolver(conVinculo('x'))).estado === 'invalida', '2d. Forma inválida → inválida (nunca se cae a histórico ni a edición genérica)')
  verificar((await resolver(conVinculo(vinculo), { documento: `${caso.contenido} (editado)` })).estado === 'invalida', '2e. El documento del mensaje ya no es la versión → inválida')
  const ajena = conVinculo(vinculo); ajena.planeacion_versiones[0].docente_id = OTRO; ajena.planeaciones[0].docente_id = OTRO
  verificar((await resolver(ajena)).estado === 'invalida', '2f. Versión de otro docente (RLS) → inválida')
  const r2g = await resolver(conVinculo(vinculo), { grupo: OTRO_GRUPO })
  verificar(r2g.estado === 'otro_grupo' && /otro grupo/.test(mensajeIdentidadNoModificable(r2g) ?? ''), '2g. Aislamiento entre grupos: con otro grupo activo, no se modifica desde aquí (mensaje claro)')
  const v2 = conVinculo(vinculo); v2.planeaciones[0].version = 2
  const r2h = await resolver(v2)
  verificar(resueltaComoPlaneacion(r2h) && !r2h.vigente && /vigente es la 2/.test(mensajeVersionNoVigente(r2h)), '2h. Versión histórica (no vigente): identificada; un ajuste se rechaza con la versión vigente indicada')
  const sinVinculo = await resolver(base(), { error: true })
  const conVinculoError = await resolver(conVinculo(vinculo), { error: true })
  verificar(sinVinculo.estado === 'no_verificable' && conVinculoError.estado === 'no_verificable' && /no lo modifico/.test(mensajeIdentidadNoModificable(conVinculoError) ?? ''), '2i. Lectura fallida (red, RLS): no verificable; para modificar, falla cerrada sin atribuirlo a otra planeación')
  verificar(mensajeIdentidadNoModificable({ estado: 'invalida', motivo: 'x' })!.includes('no lo modifico'), '2j. Inválida + modificar: falla cerrada, sin edición genérica')

  console.log('\n== 3. Origen servidor del vínculo')
  verificar(JSON.stringify(await vinculoDeVersionPublicada(cliente(base()), DOCENTE, caso.planeacionId, 1, caso.contenido, 'aprobacion')) === JSON.stringify(vinculo), '3a. Al aprobar: vínculo de la versión exacta (contenido idéntico)')
  verificar(await vinculoDeVersionPublicada(cliente(base()), DOCENTE, caso.planeacionId, 1, `${caso.contenido}x`, 'aprobacion') === null && await vinculoDeVersionPublicada(cliente(base(), OTRO), OTRO, caso.planeacionId, 1, caso.contenido, 'aprobacion') === null, '3b. Contenido distinto u otro docente: sin vínculo')
  const ctx: ContextoTurno = { conversacionId: caso.conversacionId, ajuste: null }
  const aceptado = ejecutarEnTurno(ctx, () => diferirPlaneacionVersionAlTurno(vinculo))
  const rechazado = ejecutarEnTurno({ conversacionId: caso.conversacionId, ajuste: null }, () => diferirPlaneacionVersionAlTurno({ ...vinculo, numero: 0 }))
  verificar(aceptado && JSON.stringify(ctx.planeacionVersion) === JSON.stringify(vinculo) && !rechazado && !diferirPlaneacionVersionAlTurno(vinculo), '3c. Se difiere al turno solo con forma válida y solo dentro de un turno duradero')
  verificar(leerPlaneacionVersionMensaje({ ...vinculo, operacion: 'consulta' }) === null, '3d. Operaciones cerradas: aprobación o publicación')

  console.log('\n== 4. Intención sobre fuentes (único Nivel0)')
  const n = (x: unknown) => normalizarClasificacion({ intencion_principal: 'editar_documento_activo', intencion_fuentes: x } as never).intencion_fuentes
  verificar(JSON.stringify(n(['conservar', 'agregar', 'conservar', 'inventada'])) === '["conservar","agregar"]' && JSON.stringify(n(undefined)) === '[]' && JSON.stringify(n('buscar')) === '[]', '4a. Normalización: lista cerrada, sin repetidos; omitido = []')
  verificar(!pideFuentesNuevas(['conservar'], caso.instruccion), '4b. Caso 16:18 («Conserva intactos … las fuentes oficiales»): conservar no pide fuentes nuevas')
  verificar(pideFuentesNuevas(['conservar', 'agregar'], 'conserva las fuentes y agrega otra de la SEP') && pideFuentesNuevas(['verificar'], '') && pideFuentesNuevas(['buscar'], ''), '4c. Compuesta (conservar + agregar), verificar y buscar: siguen pidiendo fuentes')
  verificar(!pideFuentesNuevas([], 'Conserva las fuentes oficiales') && !pideFuentesNuevas(['conservar'], 'agrega fuentes oficiales') && pideFuentesNuevas(undefined, 'Hazlo con fuentes oficiales') && !pideFuentesNuevas(undefined, 'Mejora la sesión 1'), '4d. La decisión de Nivel0 (incluida la lista vacía) nunca la contradice la regla léxica; esta solo actúa sin Nivel0 (determinista o falla técnica)')
  verificar(normalizarClasificacion({ intencion_principal: 'conversacion_general' } as never).intencion_fuentes !== undefined, '4g. Toda respuesta de Nivel0 trae la lista (omitida = []); solo una clasificación sin Nivel0 queda sin ella')
  const pol = (explicita: boolean) => politicaDeRecuperacion({ material: false, explicita, vigencia: false, normativa: false, nivel0: false, acervo: 'no_consultado' })
  verificar(!pol(pideFuentesNuevas(['conservar'], caso.instruccion)).externa && pol(pideFuentesNuevas(['conservar', 'agregar'], '')).externa, '4e. Política: conservar no activa la búsqueda; conservar + agregar sí')
  const estado = estadoDeFuentes({ fuentes: [], solicitadas: pideFuentesNuevas(['conservar'], caso.instruccion) })
  verificar(estado === null && avisosDeCalidad(estado ? { fuentes: estado } : null).length === 0, '4f. Sin el aviso falso «Pediste fuentes oficiales, pero no encontré ninguna…»')

  console.log('\n== 5. Procedencia sellada en el ajuste')
  const sellada = leerProcedenciaSellada({ contenido: caso.contenido, procedencia: caso.procedencia, procedencia_huella: huellaContenido(caso.contenido) })!
  verificar(sellada.fuentes.length === 4, '5a. La procedencia sellada de la versión 1 se lee de su fila (4 fuentes)')
  const heredada = procedenciaParaContenido([{ procedencia: sellada, texto: caso.contenido, delTurno: false }], caso.edicion)!
  const curricular = heredada.fuentes.find((f) => f.tipo === 'acervo') as { anclas?: string[] } | undefined
  verificar(curricular?.anclas?.length === 4, '5b. Ajuste real de la sesión 1: la referencia curricular conserva sus 4 anclas (sus renglones no cambiaron)')
  const web = heredada.fuentes.filter((f) => f.tipo === 'oficial_externa') as { anclas?: string[] }[]
  const originales = (sellada.fuentes.filter((f) => f.tipo === 'oficial_externa') as { anclas?: string[] }[])
  verificar(web.every((f) => (f.anclas?.length ?? 0) > 0) && web.reduce((t, f) => t + (f.anclas?.length ?? 0), 0) <= originales.reduce((t, f) => t + (f.anclas?.length ?? 0), 0), `5c. Las fuentes web solo conservan anclas en renglones intactos (${web.length} de ${originales.length} fuentes)`)
  const previos = new Set(renglonesDe(caso.contenido).map((r) => r.huella).filter(Boolean))
  const huellasNuevas = renglonesDe(caso.edicion).map((r) => r.huella).filter((h): h is string => !!h && !previos.has(h))
  const todasLasAnclas = new Set(heredada.fuentes.flatMap((f) => (f as { anclas?: string[] }).anclas ?? []))
  verificar(huellasNuevas.length > 0 && huellasNuevas.every((h) => !todasLasAnclas.has(h)), `5d. Ninguno de los ${huellasNuevas.length} renglones nuevos de la sesión 1 recibe un ancla (no se extiende el respaldo a contenido nuevo)`)
  verificar(procedenciaParaContenido([{ procedencia: sellada, texto: caso.contenido, delTurno: false }], caso.edicion)!.calidad === null, '5e. El estado de calidad del turno original no se hereda')

  console.log('\n== 6. Nuevo cotejo cuando cambia la selección curricular')
  const baseAjuste = { estructura: { proyecto: caso.proyecto } } as never
  const resumen = (contenidos: string[], pda: string[]) => ({ contenidos, pda, camposFormativos: caso.proyecto.campos_formativos })
  verificar(!seleccionCurricularCambio(resumen(caso.proyecto.contenidos, caso.proyecto.pda), baseAjuste), '6a. Misma selección (aunque el título lleve «;»): no se vuelve a cotejar')
  verificar(seleccionCurricularCambio(resumen(caso.proyecto.contenidos, caso.proyecto.pda.slice(1)), baseAjuste) && seleccionCurricularCambio(resumen(['Otro contenido'], caso.proyecto.pda), baseAjuste), '6b. Quitar un PDA o cambiar el contenido: se vuelve a cotejar')
  verificar(extraerResumenBorrador([{ role: 'assistant', content: caso.edicion }]) === null, '6c. El resultado de la edición genérica de las 16:18 no tenía resumen: no era un borrador de ajuste aprobable')

  console.log('\n== 7. Ruta: resolución canónica antes que cualquier detector de texto')
  const ruta = readFileSync(new URL('../app/api/chat/route.ts', import.meta.url), 'utf8')
  const i = ruta.indexOf('const identidadReferente = decideNivel0')
  const t = ruta.indexOf('const tipoReferente = decideNivel0 && referente')
  verificar(i > 0 && i < t && ruta.slice(t, t + 200).includes("resueltaComoPlaneacion(identidadReferente) ? 'guardada'"), '7a. El tipo de referente sale primero de la identidad canónica')
  verificar(ruta.slice(i, t).includes('mensajeIdentidadNoModificable(identidadReferente)') && ruta.slice(i, t).includes("intencion_principal === 'editar_documento_activo'"), '7b. Una identidad no resoluble con certeza nunca se modifica como documento genérico')
  verificar(ruta.includes('resolucion = await ajusteDesdeConsultada(supabaseUser, sesion.grupo_activo_id, conversacionAjuste, identidadReferente.planeacionId, instruccion)') && ruta.includes('archivosDeVersion(identidadReferente.versionId, formatos)'), '7c. Ajuste por el flujo existente de planeaciones (borrador hasta aprobar) y entrega de Word/PDF de esa versión')
  verificar(ruta.includes("vinculoDeVersionPublicada(supabaseUser, userId, p.id, p.version, contenidoDefinitivo, 'aprobacion')") && ruta.includes('diferirPlaneacionVersionAlTurno(vinculo)') && ruta.includes('guardarReferenciaPlaneacion(supabaseUser, conversacionAprobacion'), '7d. La aprobación vincula su documento con la versión canónica y fija el contexto de la conversación')

  console.log('\n== 8. Después de publicar la versión 2')
  const V2 = 'e2000000-0000-4000-8000-000000000002'
  const contenidoV2 = caso.edicion.replace(/\n+$/, '')
  const conV2 = () => {
    const t = base()
    t.planeaciones[0].version = 2
    t.planeacion_versiones.push({ id: V2, planeacion_id: caso.planeacionId, numero: 2, contenido: contenidoV2, borrador_clave: `msg:${caso.conversacionId}:turno-ajuste`, grupo_id: caso.grupoId, docente_id: DOCENTE })
    ;(t.mensajes_chat[0].contenido as Fila).planeacionVersion = vinculo
    t.mensajes_chat.push({ id: `${caso.conversacionId}:turno-publicacion`, rol: 'asistente', docente_id: DOCENTE, contenido: { contenidoDocumento: contenidoV2, planeacionVersion: { planeacionId: caso.planeacionId, versionId: V2, numero: 2, operacion: 'publicacion' } } })
    return t
  }
  const t8 = conV2()
  const publicada = await vinculoDeVersionPorId(cliente(t8), DOCENTE, V2, 'publicacion')
  verificar(publicada?.vinculo.numero === 2 && publicada.vinculo.versionId === V2 && publicada.contenido === contenidoV2 && await vinculoDeVersionPorId(cliente(t8, OTRO), OTRO, V2, 'publicacion') === null, '8a. La publicación obtiene el vínculo y el contenido canónico de la versión 2 (solo del docente)')
  const crudo = `Publiqué la versión 2 de «${caso.nombre}».\n[[DOCUMENTO_CONTENIDO:${Buffer.from(contenidoV2, 'utf-8').toString('base64')}]]\n${MARCADOR_DOCUMENTO_RECUPERADO}`
  const m = mensajeDeRespuesta(crudo)
  verificar(m?.contenidoDocumento === contenidoV2 && !m.texto.includes('[['), '8b. El mensaje de la publicación lleva la versión 2 como su documento (el turno la guarda con el vínculo)')
  verificar(documentoParaHistorial(m!.texto, { contenidoOriginal: contenidoV2, archivos: [{ tipo: 'word', archivoId: '11111111-1111-4111-8111-111111111111' }], recuperado: true }) === null, '8c. No crea otro registro en Historial (la versión ya vive en Planeación)')
  const filaV2 = { documento: contenidoV2, vinculo: { presente: true, valor: (t8.mensajes_chat[1].contenido as Fila).planeacionVersion } }
  const r8 = await resolverPlaneacionDelReferente(cliente(t8), { docenteId: DOCENTE, grupoActivoId: caso.grupoId, conversacionId: caso.conversacionId, ...filaV2 })
  verificar(resueltaComoPlaneacion(r8) && r8.estado === 'vinculada' && r8.numero === 2 && r8.versionId === V2 && r8.vigente && r8.contenido === contenidoV2, '8d. El documento activo tras publicar resuelve la versión 2, vigente: modificar parte de ella (ajuste de la v2), descargar usa su versionId, consultar y derivar usan su contenido')
  const r8v1 = await resolver(t8)
  verificar(resueltaComoPlaneacion(r8v1) && r8v1.numero === 1 && !r8v1.vigente && /vigente es la 2/.test(mensajeVersionNoVigente(r8v1)), '8e. El mensaje antiguo de la v1 sigue identificado como v1 (no vigente): un ajuste sobre él se rechaza y remite a la versión 2; nunca se ajusta la v1 sobre la v2')
  const sinVinculoV2 = conV2(); delete (sinVinculoV2.mensajes_chat[1].contenido as Fila).planeacionVersion
  const r8h = await resolverPlaneacionDelReferente(cliente(sinVinculoV2), { docenteId: DOCENTE, grupoActivoId: caso.grupoId, conversacionId: caso.conversacionId, documento: contenidoV2, vinculo: { presente: false, valor: null } })
  verificar(r8h.estado === 'historica' && 'numero' in r8h && r8h.numero === 2, '8f. Incluso sin vínculo (mensaje anterior a este cambio), la v2 aprobada en esta conversación se reconoce por evidencia, no por el registro de ajustes')
  const ruta8 = readFileSync(new URL('../app/api/chat/route.ts', import.meta.url), 'utf8')
  const iPub = ruta8.indexOf("vinculoDeVersionPorId(supabaseUser, userId, aprobacionAjuste.versionId, 'publicacion')")
  verificar(iPub > 0 && ruta8.slice(iPub, iPub + 1400).includes('diferirPlaneacionVersionAlTurno(publicada.vinculo)') && ruta8.slice(iPub, iPub + 1400).includes('[[DOCUMENTO_CONTENIDO:') && ruta8.slice(iPub, iPub + 1400).includes('MARCADOR_DOCUMENTO_RECUPERADO') && ruta8.slice(iPub, iPub + 1400).includes('guardarReferenciaPlaneacion'), '8g. Ruta: la publicación difiere el vínculo, entrega el documento canónico (sin Historial) y actualiza el contexto')

  console.log(`\n${fallos === 0 ? 'Todas las verificaciones pasaron.' : `${fallos} verificación(es) fallaron.`}`)
  process.exit(fallos === 0 ? 0 : 1)
}
void main()
