// scripts/verificar-linaje-documental.ts
//
// Linaje documental de la planeación en el Chat: un borrador sin identidad
// propia que deriva (versionDe) de una versión guardada; precedencia de la
// planeación GUARDADA nombrada sobre un borrador homónimo activo (regla 30,
// «origen»); reconciliación del borrador con su versión base; procedencia y
// calidad del ajuste. Caso real: la cadena 18:40 → 16:18 → aprobación → v1 del
// 2026-12-30 (Preview 8581339), exportada de E2E en solo lectura.
//
// Sin red, sin credenciales, sin IA:
//   npx tsx scripts/verificar-linaje-documental.ts

import { readFileSync } from 'node:fs'
import type { SupabaseClient } from '@supabase/supabase-js'
import { MAX_SALTOS_LINAJE, mensajeBaseNoVigente, mensajeDerivadoNoReconciliable, mensajeIdentidadNoModificable, resolverLinajeDelReferente, resueltaComoPlaneacion, type NodoDocumental } from '../lib/planeacion/identidadDocumentoPlaneacion'
import { nodoDocumentalDeFila } from '../lib/chat/referenteDocumento'
import { construirBorradorAjustado, contextoParaAjuste, huellaBorrador, referenciaDesdeDerivado, type BaseAjuste, type EstructuraVersion } from '../lib/planeacion/modificarPlaneacion'
import { ETIQUETA_AJUSTE, ETIQUETA_INICIO_BLOQUE } from '../lib/planeacion/extraerBorrador'
import { normalizarClasificacion } from '../lib/clasificadorNivel0'
import { pideFuentesNuevas } from '../lib/acervo/politicaFuentes'
import { estadoDeFuentes } from '../lib/verificacion/avisosCalidad'
import { procedenciaParaContenido } from '../lib/planeacion/procedenciaPlaneacion'
import { conEvidencia, type FuenteConfirmada } from '../lib/asistente/fuentesConfirmadas'
import type { MensajeConversacion } from '../lib/asistente/tipos'
import type { Planeacion } from '../lib/planeacion/tipos'

process.env.NEXT_PUBLIC_SUPABASE_URL ??= 'https://prueba.supabase.co'
process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY ??= 'anon-prueba'

let fallos = 0
function verificar(condicion: boolean, mensaje: string) {
  console.log(`${condicion ? '✓' : '✗'} ${mensaje}`)
  if (!condicion) fallos++
}

type Caso = { conversacionId: string; mensajeAprobacionId: string; planeacionId: string; grupoId: string; nombre: string; version: number; versionId: string; numero: number; borradorClave: string; contenido: string; procedencia: { fuentes: FuenteConfirmada[]; calidad: null }; instruccion: string; edicion: string; borrador1618Id: string; borrador1840Id: string; edicion1840: string; instruccion1840: string; estructura: EstructuraVersion }
const caso = JSON.parse(readFileSync(new URL('./fixtures/identidad-academica/ajuste-planeacion-1618.json', import.meta.url), 'utf8')) as Caso
const DOCENTE = '98e734ef-5da6-474e-9192-91331451f35f'
const OTRO_GRUPO = 'b1000000-0000-4000-8000-000000000001'
const V2 = 'e2222222-0000-4000-8000-000000000002'
const RUTA = readFileSync(new URL('../app/api/chat/route.ts', import.meta.url), 'utf8')

// ---------- Cliente falso con RLS del docente ----------
type Fila = Record<string, unknown>
const idMsg = (id: string) => `${caso.conversacionId}:${id}`
function tablasBase() {
  return {
    planeaciones: [{ id: caso.planeacionId, grupo_id: caso.grupoId, version: caso.version, nombre: caso.nombre, docente_id: DOCENTE, fecha_inicio: null, fecha_fin: null }] as Fila[],
    planeacion_versiones: [{ id: caso.versionId, planeacion_id: caso.planeacionId, numero: 1, contenido: caso.contenido, borrador_clave: caso.borradorClave, grupo_id: caso.grupoId, docente_id: DOCENTE, estructura: caso.estructura, trazabilidad_curricular: null }] as Fila[],
    // La cadena REAL: aprobación (raíz, documento = v1) ← 16:18 ← 18:40.
    mensajes_chat: [
      { id: idMsg(caso.mensajeAprobacionId), rol: 'asistente', texto: 'Listo, guardé la planeación…', docente_id: DOCENTE, contenido: { contenidoDocumento: caso.contenido, archivo: {} } },
      { id: idMsg(caso.borrador1618Id), rol: 'asistente', texto: caso.edicion, docente_id: DOCENTE, contenido: { versionDe: caso.mensajeAprobacionId, documentoRaizId: caso.mensajeAprobacionId, calidad: { fuentes: 'sin_respaldo' } } },
      { id: idMsg(caso.borrador1840Id), rol: 'asistente', texto: caso.edicion1840, docente_id: DOCENTE, contenido: { versionDe: caso.borrador1618Id, documentoRaizId: caso.mensajeAprobacionId, calidad: { fuentes: 'sin_respaldo' } } },
    ] as Fila[],
    conversaciones_chat: [{ id: caso.conversacionId, docente_id: DOCENTE, planeacion_activa: null }] as Fila[],
  }
}
function cliente(tablas: Record<string, Fila[]>, o: { error?: string } = {}): SupabaseClient {
  class Consulta {
    private filtros: ((f: Fila) => boolean)[] = []
    private conteo = false
    constructor(private tabla: string) {}
    select(_c?: string, opciones?: { count?: string; head?: boolean }) { this.conteo = !!opciones?.head; return this }
    eq(c: string, v: unknown) { this.filtros.push((f) => f[c] === v); return this }
    in(c: string, v: unknown[]) { this.filtros.push((f) => v.includes(f[c])); return this }
    gt(c: string, v: number) { this.filtros.push((f) => (f[c] as number) > v); return this }
    order() { return this }
    range() { return this }
    private filas() { return (tablas[this.tabla] ?? []).filter((f) => (f.docente_id === undefined || f.docente_id === DOCENTE) && this.filtros.every((p) => p(f))) }
    private error() { return o.error === this.tabla ? { message: 'red' } : null }
    maybeSingle() { return Promise.resolve(this.error() ? { data: null, error: this.error() } : { data: this.filas()[0] ?? null, error: null }) }
    then<T>(ok: (v: { data: Fila[] | null; count?: number; error: unknown }) => T) {
      const e = this.error()
      return Promise.resolve(e ? { data: null, error: e } : this.conteo ? { data: null, count: this.filas().length, error: null } : { data: this.filas(), error: null }).then(ok)
    }
  }
  return { from: (t: string) => new Consulta(t), auth: { getUser: async () => ({ data: { user: { id: DOCENTE } }, error: null }) } } as unknown as SupabaseClient
}
const nodo = (t: Record<string, Fila[]>, id: string): NodoDocumental => { const f = t.mensajes_chat.find((m) => m.id === idMsg(id))!; return nodoDocumentalDeFila(id, f as never) }
const lector = (t: Record<string, Fila[]>) => async (id: string) => { const f = t.mensajes_chat.find((m) => m.id === idMsg(id)); return f ? nodoDocumentalDeFila(id, f as never) : null }
const linaje = (t: Record<string, Fila[]>, inicio = caso.borrador1840Id, o: { grupo?: string; error?: string; leer?: (id: string) => Promise<NodoDocumental | null | 'error'> } = {}) =>
  resolverLinajeDelReferente(cliente(t, { error: o.error }), { docenteId: DOCENTE, grupoActivoId: o.grupo ?? caso.grupoId, conversacionId: caso.conversacionId, inicio: nodo(t, inicio), leerNodo: o.leer ?? lector(t) })
const contenidoDe = (t: Record<string, Fila[]>, id: string) => t.mensajes_chat.find((m) => m.id === idMsg(id))!.contenido as Fila

const planeacion = { id: caso.planeacionId, nombre: caso.nombre, version: 1, grupo_id: caso.grupoId, fecha_inicio: null, fecha_fin: null } as unknown as Planeacion
const base: BaseAjuste = { planeacion, numero: 1, contenido: caso.contenido, estructura: caso.estructura, trazabilidad: null }
// Respuesta simulada del modelo sobre el borrador (sin IA): el borrador con la
// sesión 1 cambiada y su bloque de resumen.
function respuestaModelo(sobre: string, cambio: string) {
  const resumen = [ETIQUETA_INICIO_BLOQUE, `Nombre: ${caso.nombre}`, `Contenidos: ${caso.estructura.proyecto!.contenidos!.join('; ')}`, `PDA: ${caso.estructura.proyecto!.pda!.join('; ')}`, `Campos formativos: ${caso.estructura.proyecto!.campos_formativos!.join('; ')}`].join('\n')
  return `${sobre.replace(/(📅 SESIÓN 1[^\n]*\n)/, `$1${cambio}\n`)}\n\n${resumen}`
}

async function main() {
  console.log('\n== 1. Cadena real de las 18:40 (sin identidad propia)')
  const t = tablasBase()
  const r1 = await linaje(t)
  verificar(r1.estado === 'derivada' && r1.planeacionId === caso.planeacionId && r1.numero === 1 && r1.vigente && r1.ancestroId === caso.mensajeAprobacionId && r1.saltos === 2, '1a. 18:40 → 16:18 → aprobación: derivada de la versión 1 vigente de «Exploradores del cielo» (2 saltos, raíz con igualdad exacta y aprobada en esta conversación)')
  verificar(r1.estado === 'derivada' && r1.contenido === caso.contenido && !resueltaComoPlaneacion(r1), '1b. La identidad es del ancestro; el contenido de trabajo NO se sustituye (no es «la versión guardada»: entregar o consultar usan el borrador)')
  verificar((await linaje(t, caso.borrador1618Id)).estado === 'derivada', '1c. El borrador de las 16:18 también deriva de la versión 1')
  verificar((await linaje(t, caso.mensajeAprobacionId)).estado === 'sin_identidad', '1d. Sin versionDe no hay linaje (la raíz se resuelve por identidad directa)')
  verificar(mensajeIdentidadNoModificable(r1) === null, '1e. Derivada no es una falla: no bloquea; se atiende como ajuste')

  console.log('\n== 2. Seguridad del linaje (falla cerrada, nunca edición genérica)')
  const ciclo = tablasBase(); contenidoDe(ciclo, caso.mensajeAprobacionId).versionDe = caso.borrador1840Id
  const rc = await linaje(ciclo)
  verificar(rc.estado === 'invalida' && rc.motivo === 'linaje:ciclo' && /historial de este documento/.test(mensajeIdentidadNoModificable(rc) ?? ''), '2a. Ciclo en versionDe: inválida (mensaje neutro, sin modificar)')
  const larga = tablasBase()
  for (let i = 0; i <= MAX_SALTOS_LINAJE + 1; i++) larga.mensajes_chat.push({ id: idMsg(`turno-l${i}`), rol: 'asistente', texto: caso.edicion1840, docente_id: DOCENTE, contenido: { versionDe: i === 0 ? caso.borrador1840Id : `turno-l${i - 1}`, documentoRaizId: caso.mensajeAprobacionId } })
  const rl = await linaje(larga, `turno-l${MAX_SALTOS_LINAJE + 1}`)
  verificar(rl.estado === 'invalida' && rl.motivo === 'linaje:limite', `2b. Más de ${MAX_SALTOS_LINAJE} saltos: inválida (recorrido acotado)`)
  const hueco = tablasBase(); hueco.mensajes_chat.splice(1, 1)
  const rh = await linaje(hueco)
  verificar(rh.estado === 'invalida' && rh.motivo === 'linaje:eslabon', '2c. Eslabón ausente (o de otro docente/conversación, RLS): inválida')
  const raiz = tablasBase(); contenidoDe(raiz, caso.borrador1840Id).documentoRaizId = 'turno-ajeno'
  const rr = await linaje(raiz)
  verificar(rr.estado === 'invalida' && rr.motivo === 'linaje:raiz', '2d. Raíz declarada fuera de la cadena (manipulada): inválida')
  verificar((await linaje(t, caso.borrador1840Id, { leer: async () => 'error' })).estado === 'no_verificable' && (await linaje(t, caso.borrador1840Id, { error: 'planeacion_versiones' })).estado === 'no_verificable', '2e. Lectura fallida de un eslabón o de las versiones: no verificable')
  const forma = tablasBase(); contenidoDe(forma, caso.borrador1618Id).planeacionVersion = { planeacionId: 'x' }
  verificar((await linaje(forma)).estado === 'invalida', '2f. Vínculo de forma inválida en la cadena: inválida')
  const dos = tablasBase()
  contenidoDe(dos, caso.borrador1618Id).planeacionVersion = { planeacionId: 'a0000000-0000-4000-8000-00000000000a', versionId: 'a0000000-0000-4000-8000-00000000000b', numero: 1, operacion: 'aprobacion' }
  verificar(['incierta', 'invalida'].includes((await linaje(dos)).estado), '2g. Vínculo de OTRA planeación en la cadena: nunca se atribuye a esta (incierta o inválida)')
  verificar((await linaje(t, caso.borrador1840Id, { grupo: OTRO_GRUPO })).estado === 'sin_identidad', '2h. Con otro grupo activo, el linaje no llega a la versión (no se modifica desde aquí)')
  const sinVersiones = tablasBase(); sinVersiones.planeacion_versiones = []
  verificar((await linaje(sinVersiones)).estado === 'sin_identidad', '2i. Grupo sin planeaciones guardadas: sin identidad (un documento genérico conserva su edición de siempre)')
  const derivadoDeArchivo = tablasBase(); derivadoDeArchivo.mensajes_chat.push({ id: idMsg('turno-archivo'), rol: 'asistente', texto: caso.edicion1840, docente_id: DOCENTE, contenido: { documentoOrigenId: caso.borrador1840Id } })
  verificar((await linaje(derivadoDeArchivo, 'turno-archivo')).estado === 'derivada', '2j. El archivo (Word/PDF) de un borrador: mismo documento, mismo linaje')
  const archivoAlterado = tablasBase(); archivoAlterado.mensajes_chat.push({ id: idMsg('turno-archivo'), rol: 'asistente', texto: `${caso.edicion1840}\nOtra línea`, docente_id: DOCENTE, contenido: { documentoOrigenId: caso.borrador1840Id } })
  verificar((await linaje(archivoAlterado, 'turno-archivo')).estado === 'invalida', '2k. Archivo cuyo contenido no es el de su versión: inválida (integridad)')
  const recurso = tablasBase(); recurso.mensajes_chat.push({ id: idMsg('turno-examen'), rol: 'asistente', texto: 'EXAMEN — Sistema Tierra-Luna-Sol\n1. ¿Qué causa el día y la noche?', docente_id: DOCENTE, contenido: {} })
  verificar((await linaje(recurso, 'turno-examen')).estado === 'sin_identidad', '2l. Recurso independiente derivado de la planeación (sin versionDe): no es un borrador de ella')
  const v2 = tablasBase(); v2.planeaciones[0].version = 2; v2.planeacion_versiones.push({ ...v2.planeacion_versiones[0], id: V2, numero: 2, contenido: `${caso.contenido}\nVersión 2`, borrador_clave: null })
  const rv = await linaje(v2)
  verificar(rv.estado === 'derivada' && !rv.vigente && /vigente ya es la 2/.test(mensajeBaseNoVigente(rv)), '2m. Borrador que parte de la versión 1 cuando la vigente es la 2: no se mezcla (mensaje claro)')

  console.log('\n== 3. Coherencia del borrador con su versión base')
  const ref = referenciaDesdeDerivado(base, caso.edicion1840)
  verificar(!!ref && ref.contenido === caso.edicion1840, '3a. Cadena real: el borrador de las 18:40 se reconcilia con la versión 1 (mismas secciones, encabezado y selección curricular idénticos)')
  verificar(!!ref && ref.estructura.proyecto?.actividades === null && JSON.stringify(ref.estructura.proyecto?.contenidos) === JSON.stringify(caso.estructura.proyecto!.contenidos) && JSON.stringify(ref.estructura.proyecto?.pda) === JSON.stringify(caso.estructura.proyecto!.pda), '3b. La estructura NO se reutiliza a ciegas: la secuencia de la base se descarta (la sesión 1 cambió); contenidos y PDA, los de la base')
  const sinSesion = caso.edicion1840.replace(/📅 SESIÓN 3[\s\S]*?(?=🎓)/, '')
  verificar(referenciaDesdeDerivado(base, sinSesion) === null, '3c. Estructura incompatible (una sesión menos): no reconciliable → falla cerrada')
  const otroPda = caso.edicion1840.replace(caso.estructura.proyecto!.pda![0].slice(0, 40), 'Explica el ciclo del agua')
  verificar(otroPda !== caso.edicion1840 && referenciaDesdeDerivado(base, otroPda) === null, '3d. Selección curricular distinta de la base: no reconciliable')
  const conResumen = `${caso.edicion1840}\n\n${ETIQUETA_INICIO_BLOQUE}\nNombre: ${caso.nombre}\nContenidos: Otro contenido\nPDA: ${caso.estructura.proyecto!.pda!.join('; ')}`
  verificar(referenciaDesdeDerivado(base, conResumen) === null, '3e. Resumen académico que no corresponde a la base: no reconciliable')
  const d = r1.estado === 'derivada' ? r1 : null
  verificar(!!d && /no lo convierto en un ajuste/.test(mensajeDerivadoNoReconciliable(d)), '3f. Mensaje de falla cerrada breve y sin identificadores internos')
  // Ajuste sobre el borrador (respuesta simulada): se conservan sus cambios y
  // se calcula contra la versión base; es un borrador con identidad de ajuste.
  const modelo = respuestaModelo(caso.edicion1840, 'Dinámica nueva: el carrusel de la Tierra.')
  const ajustado = construirBorradorAjustado({ textoModelo: modelo, base, instruccion: caso.instruccion1840, avisoBase: 'Partí del borrador que estabas editando, con sus cambios aún sin aprobar sobre la versión 1.', referencia: ref! })
  verificar(!!ajustado && ajustado.textoFinal.includes('el carrusel de la Tierra') && new RegExp(`^${ETIQUETA_AJUSTE}: «${caso.nombre}», versión 1$`, 'm').test(ajustado.textoFinal), '3g. El ajuste conserva el cambio pedido sobre el borrador y queda identificado como ajuste de la versión 1')
  verificar(!!ajustado && ajustado.cambios.some((c) => /Día 1/.test(c)) && /Cambios respecto a la versión 1/.test(ajustado.textoFinal) && /aprobar sobre la versión 1/.test(ajustado.textoFinal) && /apruébala/.test(ajustado.textoFinal), '3h. Cambios contra la versión base, aviso breve de la base y solicitud de aprobación')
  verificar(!!ajustado && huellaBorrador(ajustado.textoFinal) === huellaBorrador(ajustado.textoFinal.split('\n\nCambios respecto')[0]), '3i. La huella del borrador (lo que se aprueba) es exactamente el documento mostrado, sin el cierre')
  verificar(contextoParaAjuste(base, caso.instruccion1840, ref!).includes('BORRADOR DE AJUSTE EN CURSO (sobre la versión 1; conserva sus cambios)') && contextoParaAjuste(base, caso.instruccion1840, ref!).includes('carrusel') === false, '3j. La única llamada de IA recibe el borrador como texto de partida (no la versión 1)')

  console.log('\n== 4. Precedencia del referente (regla 30, «origen»)')
  const n = (x: unknown) => normalizarClasificacion({ intencion_principal: 'editar_documento_activo', documento_referido: x } as never).documento_referido
  verificar(n({ tipo: 'planeacion', nombre: 'Exploradores del cielo', ordinal: null, origen: 'guardada' })?.origen === 'guardada' && n({ tipo: 'planeacion', nombre: null, ordinal: null, origen: 'borrador' })?.origen === 'borrador', '4a. «origen» guardada/borrador se conserva en planeaciones')
  verificar(n({ tipo: 'examen', nombre: 'x', ordinal: null, origen: 'guardada' })?.origen === undefined && n({ tipo: 'planeacion', nombre: null, ordinal: 2, origen: 'guardada' })?.origen === undefined && n({ tipo: 'planeacion', nombre: 'x', ordinal: null, origen: 'otra' })?.origen === undefined, '4b. Fuera de planeaciones, con orden o con valor desconocido: sin origen')
  verificar(JSON.stringify(n({ tipo: 'citatorio', nombre: null, ordinal: null })) === '{"tipo":"citatorio","nombre":null,"ordinal":null}', '4c. Sin origen, la forma de siempre (compatibilidad)')
  const { resolverDocumentoNombrado } = await import('../lib/chat/resolucionDocumental')
  const historial: MensajeConversacion[] = tablasBase().mensajes_chat.map((m) => ({ ...(m.contenido as object), id: (m.id as string).slice(caso.conversacionId.length + 1), rol: 'asistente', texto: m.texto as string, creadoEn: 1 } as MensajeConversacion))
  const sbNombrado = cliente({ ...tablasBase(), planeaciones: [{ ...tablasBase().planeaciones[0], estado: 'aprobada' }] })
  const nombrar = (origen?: 'guardada' | 'borrador') => resolverDocumentoNombrado(sbNombrado, { conversacionId: caso.conversacionId, grupoId: caso.grupoId, mencion: { tipo: 'planeacion', nombre: 'Exploradores del cielo', ordinal: null, ...(origen ? { origen } : {}) }, historial: { mensajes: historial, completo: true } })
  const g = await nombrar('guardada')
  verificar(g.completo && g.resultado.tipo === 'planeacion' && g.resultado.planeacion.id === caso.planeacionId, '4d. «La planeación guardada Exploradores del cielo»: solo las aprobadas → la planeación, nunca el borrador homónimo')
  const b = await nombrar('borrador')
  verificar(b.completo && b.resultado.tipo === 'conversacion' && b.resultado.documento.id === caso.borrador1840Id, '4e. «El borrador»: solo la conversación → el borrador vigente')
  const a = await nombrar()
  verificar(a.completo && a.resultado.tipo === 'ambiguo' && a.resultado.opciones.length === 2, '4f. Sin distinguir: ambas (la ruta aclara con el mecanismo de siempre si el activo es un borrador derivado)')
  // Reglas de la ruta (texto): precedencia y ejecutores.
  const i = (t: string) => RUTA.indexOf(t)
  verificar(i('delPedido.derivada && !referido.origen && productiva') > 0 && i('return ofrecerAclaracion({ instruccion: String(mensaje ?? \'\').slice(0, 2000), opciones: [') > 0, '4g. Ambigüedad material (borrador derivado activo, sin distinguir, para modificar/descargar/derivar): aclaración con las dos bases')
  verificar(i("delPedido.conCambios && referido.origen === 'guardada'") > 0 && i('Partí de la versión ${vigente.numero} guardada; los cambios del borrador sin aprobar no se incluyen.') > 0, '4h. Guardada pedida sobre un borrador homónimo (derivado o ajuste pendiente): su versión vigente, con aviso breve de la base')
  verificar(i('una && guardada && referido.origen !== \'borrador\'') > 0 && i('entidades.every((e) => !!e && e.planeacionId === entidades[0]!.planeacionId)') > 0, '4h2. Tras publicar: las raíces de la misma planeación en la conversación (borradores, publicación) se unen por identidad, sin aclaraciones falsas')
  verificar(i('planeacionNombrada && !clasificacion.fallo_tecnico') < i('const tipoReferente = (decideNivel0 || referentePorRespuesta) && referente && !planeacionNombrada') && i('const tipoReferente = (decideNivel0 || referentePorRespuesta) && referente && !planeacionNombrada') > 0, '4i. La planeación nombrada se atiende ANTES que el documento activo (que queda fuera)')
  verificar(i("operacion === 'entrega'") > 0 && i('solo como fuente; no se modifica):]') > 0 && i("rel === 'deriva' || rel === 'nuevo' ? 'deriva' as const") > 0, '4j. Modificar (ajuste), descargar (archivo original) y derivar (fuente de un recurso nuevo) se distinguen; consultar sigue su flujo')
  verificar(i("identidadReferente?.estado === 'derivada' ? 'derivada' as const") > 0 && i("identidadReferente?.estado === 'derivada' ? 'derivada' as const") < i("esBorradorPlaneacion(referente.texto) ? 'borrador' as const") && i("esTextoDeAjuste(referente.texto) ? 'ajuste_guardada' as const") < i("identidadReferente?.estado === 'derivada' ? 'derivada' as const"), '4k. Precedencia del activo: identidad propia > ajuste registrado > derivado por linaje > borrador nuevo > genérico')
  verificar(i("tipoReferente !== 'borrador' && tipoReferente !== 'derivada' && (modifica || entrega)") > 0, '4l. Entregar o consultar un borrador derivado: el documento tal como está (nunca el archivo de la versión 1)')

  console.log('\n== 5. Procedencia y calidad del ajuste')
  const final = ajustado!.textoFinal
  const heredadas = procedenciaParaContenido([{ procedencia: caso.procedencia, texto: caso.contenido, delTurno: false }, { procedencia: { fuentes: [], calidad: { fuentes: 'sin_respaldo' } }, texto: caso.edicion1840, delTurno: false }], final)
  verificar(!!heredadas && heredadas.fuentes.filter(conEvidencia).length > 0 && heredadas.calidad === null, '5a. Se recuperan las fuentes SELLADAS de la versión 1 que siguen en el contenido; el aviso del borrador no se hereda')
  const anclasBase = new Set(caso.procedencia.fuentes.flatMap((f) => (f as { anclas?: string[] }).anclas ?? []))
  verificar(!!heredadas && heredadas.fuentes.every((f) => ((f as { anclas?: string[] }).anclas ?? []).every((a) => anclasBase.has(a))), '5b. Sin respaldo nuevo: solo anclas que ya existían en la versión 1 (nunca a las actividades nuevas)')
  verificar(!pideFuentesNuevas(['conservar'], caso.instruccion1840) && estadoDeFuentes({ fuentes: heredadas!.fuentes, solicitadas: false }) === null, '5c. «Conserva … las fuentes oficiales» (18:40): sin búsqueda nueva y sin el aviso falso de las 16:18')
  verificar(estadoDeFuentes({ fuentes: heredadas!.fuentes, solicitadas: pideFuentesNuevas(['agregar'], '') }) === 'solo_referencias', '5d. Si en el ajuste pide fuentes nuevas y solo hay referencias: aviso legítimo (no se oculta la incertidumbre)')
  verificar(estadoDeFuentes({ fuentes: [], solicitadas: false, heredado: 'sin_respaldo', reactivos: [] }) === 'sin_respaldo', '5e. La continuidad de un aviso en documentos genéricos no cambia (advertencias legítimas)')
  verificar(i('const delBorrador = ajusteDesdeDerivado && referente ? [{ procedencia: { fuentes: procedenciaDelReferente.fuentes, calidad: null }') > 0, '5f. Del borrador derivado: sus fuentes pertinentes con anclas, nunca su estado de calidad')

  console.log('\n== 6. Ciclo de aprobación y continuidad')
  verificar(i('ajusteDesdeDerivado = referente!.id') > 0 && i('vincularResultado({ versionDe: ajusteDesdeDerivado })') > i('await registrarAjuste(supabaseUser!, ajusteDelTurno.conversacionId'), '6a. El ajuste se registra (huella) y continúa el linaje del borrador (versionDe declarado por el servidor)')
  const bloque = RUTA.slice(i("if (tipoReferente === 'derivada' && identidadReferente?.estado === 'derivada') {"), i("} else if (tipoReferente === 'borrador' && modifica) {"))
  verificar(bloque.length > 0 && !/planeacion_versiones|publicarAjuste|aprobarAjuste\(/.test(bloque) && /clasificacionAjustePlaneacion\(c\)/.test(bloque), '6b. La versión 1 no se toca antes de la aprobación: el borrador derivado solo produce un borrador de ajuste')
  const tv2 = tablasBase()
  tv2.planeaciones[0].version = 2
  const contenidoV2 = caso.edicion1840
  tv2.planeacion_versiones.push({ id: V2, planeacion_id: caso.planeacionId, numero: 2, contenido: contenidoV2, borrador_clave: null, grupo_id: caso.grupoId, docente_id: DOCENTE })
  tv2.mensajes_chat.push({ id: idMsg('turno-publicacion'), rol: 'asistente', texto: 'Listo, publiqué la versión 2', docente_id: DOCENTE, contenido: { contenidoDocumento: contenidoV2, archivo: {}, planeacionVersion: { planeacionId: caso.planeacionId, versionId: V2, numero: 2, operacion: 'publicacion' } } })
  tv2.mensajes_chat.push({ id: idMsg('turno-tras-v2'), rol: 'asistente', texto: `${contenidoV2}\nUn cambio más`, docente_id: DOCENTE, contenido: { versionDe: 'turno-publicacion', documentoRaizId: 'turno-publicacion' } })
  const rv2 = await linaje(tv2, 'turno-tras-v2')
  verificar(rv2.estado === 'derivada' && rv2.numero === 2 && rv2.vigente && rv2.ancestroId === 'turno-publicacion', '6c. Tras publicar la versión 2: un borrador derivado de su mensaje (vínculo 0007) es de la versión 2 vigente')

  console.log(`\n${fallos === 0 ? 'TODO OK' : `${fallos} FALLO(S)`}`)
  process.exit(fallos === 0 ? 0 : 1)
}

main().catch((e) => { console.error(e); process.exit(1) })
