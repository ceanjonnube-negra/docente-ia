// scripts/verificar-documento-nombrado.ts
//
// P3a: con varios documentos en la conversación, el que nombra el docente
// ("Cambia la fecha del citatorio" con el examen activo) es el destino —
// nunca el más reciente por ser el activo. Se reconoce por la estructura
// de la frase (destino, no tema ni documento nuevo) y el título de la
// versión vigente de cada documento (también una restaurada); varios
// candidatos o un historial posiblemente incompleto piden aclaración. La
// selección viaja en el mensaje del docente (documentoDestinoId), no es una
// restauración y se sincroniza como cualquier mensaje.
//
// Se ejecuta con `npx tsx scripts/verificar-documento-nombrado.ts`.

// Módulo (no script global): sus nombres no chocan con otros scripts.
import { readFileSync } from 'node:fs'
import { esPedidoDocumentoNuevo as esPedidoDocumentoNuevoTexto } from '../lib/asistente/documentos'
export {}

const PATRON_DOCUMENTO = /^\s*(📋|📊|📝|📨|📄|📖)\s*[A-ZÀ-Ý]/
function esEventoDocumental(f: Record<string, unknown>): boolean {
  const k = (f.contenido ?? {}) as Record<string, unknown>
  if (f.rol === 'usuario') return k.documentoDestinoId != null
  return PATRON_DOCUMENTO.test(String(f.texto)) || (k.contenidoDocumento != null && (k.archivo != null || k.archivos != null)) || k.restauraVersion != null
}

let fallos = 0
function verificar(condicion: boolean, mensaje: string) {
  console.log(`${condicion ? '✓' : '✗'} ${mensaje}`)
  if (!condicion) fallos++
}

process.env.NEXT_PUBLIC_SUPABASE_URL ??= 'http://supabase.invalid'
process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY ??= 'clave-ficticia'
const DISPOSITIVO_A = new Map<string, string>()
let almacen = DISPOSITIVO_A
const g = globalThis as unknown as Record<string, unknown>
// Oyentes reales de la página: document (visibilitychange) y window (pageshow).
const oyentes: Record<string, ((e: unknown) => void)[]> = {}
const escuchar = (tipo: string, f: (e: unknown) => void) => { (oyentes[tipo] ??= []).push(f) }
g.window = { localStorage: { getItem: (k: string) => almacen.get(k) ?? null, setItem: (k: string, v: string) => { almacen.set(k, v) }, removeItem: (k: string) => { almacen.delete(k) } }, addEventListener: escuchar, removeEventListener() {} }
g.localStorage = (g.window as { localStorage: unknown }).localStorage
const documento = { hidden: false, addEventListener: escuchar }
g.document = documento

type Fila = Record<string, unknown>
type Mensaje = { id: string; rol: 'usuario' | 'asistente'; texto: string; creadoEn: number; [k: string]: unknown }
const DOCENTE_A = '11111111-1111-4111-8111-111111111111'
const esperar = (ms = 50) => new Promise((r) => setTimeout(r, ms))

async function main() {
  const { supabase } = await import('../lib/supabaseClient')
  const p = await import('../lib/asistente/persistencia')

  // ---- Doble de Supabase con RLS por docente ----
  const sesion = DOCENTE_A
  const tablas: Record<string, Fila[]> = { conversaciones_chat: [], mensajes_chat: [] }
  const escrituras: { tabla: string; op: string; ids?: string[] }[] = []
  const lecturas: { tabla: string; columnas: string; ids?: string[] }[] = []
  // Índice documental no disponible (P3b falla → P3a), igual que en verificar-documento-remoto.ts.
  const alLeer: ((tabla: string, columnas: string) => void) | null = null
  const retrasoLecturas = 0
  const fallarLecturas = false
  class Consulta {
    private filtros: ((f: Fila) => boolean)[] = [(f) => f.docente_id === sesion]
    private op = 'select'
    private datos: unknown = null
    private columnas = ''
    private unica = false
    private orden: { c: string; asc: boolean } | null = null
    private tope = Infinity
    private porId = false
    private idsPedidos: string[] = []
    private opciones: { ignoreDuplicates?: boolean } = {}
    constructor(private tabla: string) {}
    select(c = '') { if (this.op === 'select') this.columnas = c; return this }
    maybeSingle() { this.unica = true; return this }
    order(c: string, o: { ascending: boolean }) { this.orden = { c, asc: o.ascending }; return this }
    limit(n: number) { this.tope = n; return this }
    in(c: string, v: unknown[]) { this.porId = true; this.idsPedidos = v as string[]; this.filtros.push((f) => v.includes(f[c])); return this }
    eq(c: string, v: unknown) { this.filtros.push((f) => f[c] === v); return this }
    gt(c: string, v: string) { this.filtros.push((f) => String(f[c]) > v); return this }
    is(c: string, v: null) { this.filtros.push((f) => f[c] === v || f[c] === undefined); return this }
    not(c: string) { this.filtros.push((f) => f[c] != null); return this }
    // Índice documental (P3b): misma semántica que el filtro de PostgREST (igual
    // que en verificar-documento-remoto.ts, verificada contra Supabase E2E).
    or(expr: string) { if (!expr.includes('texto.match')) throw new Error('filtro desconocido'); this.filtros.push(esEventoDocumental); return this }
    lt(c: string, v: string) { this.filtros.push((f) => Date.parse(String(f[c])) < Date.parse(v)); return this }
    update(c: Fila) { this.op = 'update'; this.datos = c; return this }
    insert(d: Fila) { this.op = 'insert'; this.datos = d; return this }
    upsert(d: Fila[], o: { ignoreDuplicates?: boolean }) { this.op = 'upsert'; this.datos = d; this.opciones = o ?? {}; return this }
    then(ok: (r: unknown) => unknown, ko?: (e: unknown) => unknown) {
      const retraso = this.op === 'select' ? retrasoLecturas : 0
      return new Promise((r) => setTimeout(r, retraso)).then(() => this.ejecutar()).then(ok, ko)
    }
    private ejecutar() {
      const filas = tablas[this.tabla]
      const coinciden = () => filas.filter((f) => this.filtros.every((x) => x(f)))
      if (this.op === 'select') {
        lecturas.push({ tabla: this.tabla, columnas: this.columnas, ids: this.idsPedidos })
        if (fallarLecturas) return { data: null, error: { message: 'fallo simulado de red' } }
        let datos = coinciden().map((f) => JSON.parse(JSON.stringify(f))) as Fila[]
        if (this.orden) { const { c, asc } = this.orden; datos.sort((a, b) => (String(a[c]) < String(b[c]) ? -1 : 1) * (asc ? 1 : -1)) }
        datos = datos.slice(0, this.tope)
        alLeer?.(this.tabla, this.columnas)
        return { data: this.unica ? (datos[0] ?? null) : datos, error: null }
      }
      if (this.op === 'update') {
        const afectadas = coinciden()
        for (const f of afectadas) Object.assign(f, this.datos as Fila)
        escrituras.push({ tabla: this.tabla, op: 'update', ids: afectadas.map((f) => String(f.id)) })
        return { data: afectadas.map((f) => ({ id: f.id })), error: null }
      }
      if (this.op === 'insert') {
        const d = this.datos as Fila
        if (filas.some((f) => f.id === d.id)) return { data: null, error: { code: '23505', message: 'duplicado' } }
        filas.push({ titulo: 'Nueva conversación', documento_activo: null, actualizado_en: new Date().toISOString(), eliminada_en: null, ...d })
        escrituras.push({ tabla: this.tabla, op: 'insert', ids: [String(d.id)] })
        return { data: null, error: null }
      }
      const ids: string[] = []
      for (const f of this.datos as Fila[]) {
        const existente = filas.find((x) => x.id === f.id)
        if (existente && this.opciones.ignoreDuplicates) continue
        if (existente) Object.assign(existente, f)
        else filas.push({ ...f })
        ids.push(String(f.id))
      }
      escrituras.push({ tabla: this.tabla, op: 'upsert', ids })
      return { data: ids.map((id) => ({ id })), error: null }
    }
  }
  const s = supabase as unknown as Record<string, unknown>
  const sesionVigente = true
  ;(s.auth as Record<string, unknown>).getSession = async () => ({ data: { session: sesionVigente ? { user: { id: sesion } } : null }, error: null })
  s.rpc = async () => ({ data: null, error: null })
  s.from = (tabla: string) => new Consulta(tabla)
  // Aislamiento por docente: la sesión simulada abre la puerta de las copias locales.
  p.establecerPropietarioLocal(sesion)

  const CITATORIO = (n: number, motivo = 'A REUNIÓN DE PADRES') => `📨 CITATORIO ${motivo}\n\nTexto ficticio sin datos de alumnos. Fecha: ${n} de mayo.`
  const EXAMEN = (n: number) => `📝 EXAMEN DE FRACCIONES\n\nPregunta ficticia ${n}.`
  const d = await import('../lib/asistente/documentos')

  // ---- 1. Detector: destino, tema y documento nuevo ----
  const casos: [string, string | null][] = [
    ['Cambia la fecha del citatorio', 'citatorio'], ['Convierte el citatorio a PDF', 'citatorio'], ['Agrega al examen una pregunta sobre el reporte', 'examen'],
    ['Cambia el resumen del examen', 'examen'], ['Corrige el segundo citatorio', 'citatorio#2'], ['Corrige el citatorio más reciente', 'citatorio#-1'],
    ['Regresa al examen', 'examen!'], ['Trabajemos con el citatorio', 'citatorio!'], ['Cambia la fecha', null], ['Haz un examen sobre la Revolución', null],
  ]
  const errores = casos.filter(([f, esperado]) => {
    const r = d.esPedidoDocumentoNuevo(f) ? null : d.destinoNombrado(f)
    const obtenido = r ? `${r.tipos.join('+')}${r.ordinal ? `#${r.ordinal}` : ''}${r.seleccion ? '!' : ''}` : null
    if (obtenido !== esperado) console.log('   detector:', f, obtenido)
    return obtenido !== esperado
  })
  verificar(errores.length === 0 && d.esPedidoDocumentoNuevo('Haz un examen sobre la Revolución'), '1a. Destino, tema ("sobre el reporte"), parte ("el resumen del examen"), ordinal, selección y documento nuevo')
  const t = ['📨 CITATORIO A REUNIÓN', '📨 CITATORIO POR CONDUCTA']
  verificar(d.respuestaAclaracionDocumento('El segundo', t) === 1 && d.respuestaAclaracionDocumento('2', t) === 1 && d.respuestaAclaracionDocumento('el más reciente', t) === 1 && d.respuestaAclaracionDocumento('El de la reunión', t) === 0
    && d.respuestaAclaracionDocumento('el primero o el segundo', t) === 'imprecisa' && d.respuestaAclaracionDocumento('sí', t) === null && d.respuestaAclaracionDocumento('Sí', [t[0]]) === 0 && d.respuestaAclaracionDocumento('el tercero', t) === 'imprecisa', '1b. Respuestas a la aclaración: número, ordinal, "el más reciente", palabra del título, "sí" con un candidato; varias o inexistentes: imprecisa')

  // ---- Servicio ----
  almacen = DISPOSITIVO_A
  await p.guardarMensajesRemotos('conv-base-a', DOCENTE_A, [])
  const { AsistenteService } = await import('../lib/asistente/AsistenteService')
  type Doc = { id: string; texto: string; archivosGenerados?: Record<string, unknown>; noRecuperado?: true } | null
  const chat = AsistenteService as unknown as {
    conversacionActivaId: string | null; mensajes: Mensaje[]; documentoActivo: Doc; archivoReutilizadoId: string | null; avisoGeneracion: string | null
    sincronizadaEn: Map<string, number>; abrirConversacion(id: string): void; nuevaConversacion(): void; enviarMensaje(texto: string): Promise<string>; manejarEventoMotor(e: unknown): void; guardarInmediatamente(): void
  }
  const interno = chat as unknown as Record<string, unknown>
  let respuesta: { texto: string } | null = null
  const llamadas: { texto: string; finalizar?: { tipo: string; documentoTexto: string }; edicion?: boolean; referente?: { id: string; texto: string } }[] = []
  // Servidor con el contrato de PRODUCCIÓN para un turno duradero (completar_turno_chat):
  // guarda el mensaje canónico «conv:turno-<id>» (texto, tarjetas y el vínculo
  // documental que validó con el referente, en la MISMA inserción) y confirma su
  // identidad en el final; el cliente adopta ese id y nunca escribe otra copia.
  let turnosDelServidor = 0
  const confirmacionDelServidor = async (local: string | null, turno: { requestId: string } | undefined, texto: string, tarjetas: Record<string, unknown> = {}) => {
    if (!turno || !local) return {}
    const remoto = await p.idRemotoDe(DOCENTE_A, local)
    const turnoId = `sim-${++turnosDelServidor}`
    tablas.mensajes_chat.push(p.mensajeAFilaRemota(remoto, DOCENTE_A, { id: `turno-${turnoId}`, rol: 'asistente', texto, creadoEn: Date.now(), ...tarjetas } as never) as unknown as Fila)
    return { turno: { estado: 'completado' as const, requestId: turno.requestId, turnoId, mensajeAsistenteId: `${remoto}:turno-${turnoId}` }, ...(typeof tarjetas.versionDe === 'string' ? { versionDe: tarjetas.versionDe } : {}) }
  }
  let fallarRestauracion = false
  // Resultado que el SERVIDOR ya decidió para el próximo envío (resolución
  // documental unificada): se confirma con el mismo completar_turno_chat.
  let siguienteServidor: { texto: string; consultaVersion?: string; versionDe?: string; restauraVersion?: string; documentoRaizId?: string } | null = null
  const motor = {
    establecerHistorial: () => {},
    establecerFuentesReferidas: () => {},
    establecerReferentesNormativos: () => {},
    establecerConversacion: () => {},
    // enviarTexto(texto, adjunto, finalizar, esEdicion, adjuntos, canal, turnId, voiceDebug, formato, turno, documentoReferente)
    enviarTexto: async (texto: string, _adj: unknown, finalizar?: { tipo: string; documentoTexto: string }, edicion?: boolean, ...resto: unknown[]) => {
      llamadas.push({ texto, finalizar, edicion, ...(resto[6] ? { referente: resto[6] as { id: string; texto: string } } : {}) })
      if (finalizar) return
      if (siguienteServidor) {
        const { texto: t, consultaVersion, ...tarjetas } = siguienteServidor
        siguienteServidor = null
        const confirmacion = await confirmacionDelServidor(chat.conversacionActivaId, resto[5] as { requestId: string } | undefined, t, tarjetas)
        chat.manejarEventoMotor({ tipo: 'respuesta-parcial', texto: t })
        chat.manejarEventoMotor({ tipo: 'respuesta-final', texto: t, ...confirmacion, ...(consultaVersion ? { consultaVersion } : {}), ...(tarjetas.restauraVersion ? { restauraVersion: tarjetas.restauraVersion, documentoRaizId: tarjetas.documentoRaizId } : {}) })
        return
      }
      // Restauración decidida por el SERVIDOR (simulación de Nivel0 «restaura»
      // + selector compartido sobre el historial canónico): sin IA; el
      // vínculo se guarda con el mensaje del turno y el cliente lo aplica solo
      // con el turno confirmado.
      if (/^Regresa (a la versión|al documento) anterior/.test(texto)) {
        const v = await import('../lib/asistente/versiones')
        const ref = resto[6] as { id: string; texto: string } | undefined
        const sel = ref ? v.seleccionarVersionHistorica(chat.mensajes as never, ref.id, ref.texto, { accion: 'restaurar', objetivo: 'anterior', referencia: /documento/.test(texto) ? 'documento' : 'version' }, true) : null
        // Aclaración con opciones cerradas: guardada con el mensaje del turno
        // (o el turno falla y no queda nada que continuar).
        if (sel && 'aviso' in sel && sel.aclaracion) {
          const turnoA = resto[5] as { requestId: string } | undefined
          const confirmacion = fallarRestauracion ? { turno: { estado: 'fallido' as const, requestId: turnoA?.requestId ?? 'x', codigoError: 'error_persistencia' } } : await confirmacionDelServidor(chat.conversacionActivaId, turnoA, sel.aviso, { aclaracionVersion: sel.aclaracion })
          chat.manejarEventoMotor({ tipo: 'respuesta-parcial', texto: sel.aviso })
          chat.manejarEventoMotor({ tipo: 'respuesta-final', texto: sel.aviso, ...confirmacion, aclaracionVersion: sel.aclaracion })
          return
        }
        if (sel && 'id' in sel) {
          const raiz = p.documentoRaizDe(chat.mensajes.find((m) => m.id === sel.id) as never)
          const textoR = v.confirmacionHistorica('restaurar', 'anterior', sel.distinto)
          const turnoR = resto[5] as { requestId: string } | undefined
          // Falla de persistencia: el servidor no guardó el turno (fail-closed).
          const confirmacion = fallarRestauracion ? { turno: { estado: 'fallido' as const, requestId: turnoR?.requestId ?? 'x', codigoError: 'error_persistencia' } } : await confirmacionDelServidor(chat.conversacionActivaId, turnoR, textoR, { restauraVersion: sel.id, documentoRaizId: raiz })
          chat.manejarEventoMotor({ tipo: 'respuesta-parcial', texto: textoR })
          chat.manejarEventoMotor({ tipo: 'respuesta-final', texto: textoR, ...confirmacion, restauraVersion: sel.id, documentoRaizId: raiz })
          return
        }
      }
      if (!respuesta) return
      const r = respuesta
      // Edición del referente: el servidor la vincula como versión ([[VERSION_DE]]).
      // El referente viaja siempre (contrato documental): la versión solo
      // existe si el servidor decidió MODIFICARLO; un documento nuevo
      // (simulación de la decisión de Nivel0 «nuevo») no versiona nada.
      const referente = esPedidoDocumentoNuevoTexto(texto) ? undefined : resto[6] as { id: string } | undefined
      const confirmacion = await confirmacionDelServidor(chat.conversacionActivaId, resto[5] as { requestId: string } | undefined, r.texto, referente ? { versionDe: referente.id } : {})
      chat.manejarEventoMotor({ tipo: 'respuesta-parcial', texto: r.texto })
      chat.manejarEventoMotor({ tipo: 'respuesta-final', texto: r.texto, ...confirmacion })
    },
  }
  interno.motorTexto = motor
  interno.motor = motor
  interno.asegurarMotor = async () => {}
  interno.asegurarMotorTexto = async () => motor
  const ultimo = () => chat.mensajes[chat.mensajes.length - 1]
  const docente = () => [...chat.mensajes].reverse().find((m) => m.rol === 'usuario')!
  const pedir = async (texto: string, r: { texto: string } | null = null) => {
    respuesta = r
    llamadas.length = 0
    interno.editandoDocumentoId = null
    interno.documentoFinalizandoId = null
    chat.archivoReutilizadoId = null
    chat.avisoGeneracion = null
    chat.sincronizadaEn.set(chat.conversacionActivaId ?? '', Date.now())
    const resultado = await chat.enviarMensaje(texto)
    interno.editandoDocumentoId = null
    interno.documentoFinalizandoId = null
    return { resultado, m: ultimo() }
  }
  // Edición del documento correcto, por cualquiera de los dos caminos del contrato:
  // la decide el cliente (documento nombrado: edición con su texto en el mensaje) o
  // viaja como referente y la decide el servidor (documento activo implícito).
  const editoCon = (texto: string) => llamadas.length === 1 && (llamadas[0].edicion === true ? llamadas[0].texto.includes(texto) : !!llamadas[0].referente?.texto.includes(texto))

  // Secciones 2–5 y 7–10 anteriores (P3a en el CLIENTE: destino por tipo,
  // nombre u orden, aclaraciones, índice incompleto, fallo de recuperación y
  // avisos locales) retiradas: la resolución es del SERVIDOR (ver
  // scripts/verificar-resolucion-documental.ts). Aquí queda lo del cliente:
  // transportar la solicitud y aplicar solo resultados confirmados.

  // ---- 2. Documentos nombrados: el cliente TRANSPORTA ----
  chat.nuevaConversacion()
  const conv = chat.conversacionActivaId!
  const c1 = (await pedir('Haz un citatorio para padres', { texto: CITATORIO(10) })).m
  const c2 = (await pedir('Agrégale la hora', { texto: CITATORIO(11) })).m
  const ex = (await pedir('Hazme un examen de fracciones', { texto: EXAMEN(1) })).m
  verificar(c2.versionDe === c1.id && chat.documentoActivo?.id === ex.id, '2a. Preparación: citatorio (V1→V2) y después un examen, que queda activo')
  const nombradas = ['Cambia la fecha del citatorio', 'Convierte el citatorio a PDF', 'Muéstrame el citatorio', 'Regresa al citatorio', 'Corrige el primer citatorio', 'Cambia la fecha del oficio']
  const viajan: string[] = []
  for (const f of nombradas) {
    const r = await pedir(f)
    if (r.resultado === 'enviado' && llamadas.length === 1 && llamadas[0].texto === f && !llamadas[0].finalizar && !llamadas[0].edicion && llamadas[0].referente?.id === ex.id && chat.documentoActivo?.id === ex.id && !chat.mensajes.some((m) => m.documentoDestinoId)) viajan.push(f)
    else console.log('   no viajó al servidor:', f, JSON.stringify(llamadas))
  }
  verificar(viajan.length === nombradas.length, `2b. ${nombradas.length} solicitudes que nombran otro documento (editar, convertir, ver, elegir, ordinal, tipo inexistente) viajan al servidor tal cual, con el examen activo como referente; el cliente no edita, convierte, elige ni responde por su cuenta`)

  // ---- 3. Resultados CONFIRMADOS del servidor sobre un documento nombrado ----
  siguienteServidor = { texto: 'Este es el documento que mencionas; lo resalté más arriba. No cambié el documento actual.', consultaVersion: c2.id }
  await pedir('Muéstrame el citatorio')
  verificar(chat.archivoReutilizadoId === c2.id && chat.documentoActivo?.id === ex.id && !ultimo().restauraVersion, '3a. Consulta del nombrado: se resalta el citatorio que identificó el servidor; el examen sigue activo')
  siguienteServidor = { texto: 'Listo: ahora trabajo con «CITATORIO A REUNIÓN DE PADRES». Los siguientes cambios y archivos partirán de él.', restauraVersion: c2.id, documentoRaizId: c1.id }
  await pedir('Regresa al citatorio')
  verificar(ultimo().restauraVersion === c2.id && chat.documentoActivo?.id === c2.id && !docente().documentoDestinoId, '3b. Selección del nombrado: con el turno confirmado queda vigente por su vínculo canónico (restauraVersion del servidor), sin una selección escrita por el cliente')
  siguienteServidor = { texto: CITATORIO(12), versionDe: c2.id }
  await pedir('Cambia la fecha del citatorio al 12')
  const c3 = ultimo()
  verificar(c3.versionDe === c2.id && chat.documentoActivo?.id === c3.id && p.resolverDocumentoVigente(chat.mensajes as never)?.documento.id === c3.id, '3c. Edición del nombrado: la versión nueva desciende del citatorio y queda vigente; el examen no cambia')
  await pedir('Agrégale una nota', { texto: CITATORIO(13) })
  const c4 = ultimo()
  verificar(editoCon('Fecha: 12 de mayo') && c4.versionDe === c3.id, '3d. Después, una edición sin nombrar documento trabaja sobre el citatorio vigente')

  // ---- 4. Versiones (P2, decididas por el servidor) y su recuperación ----
  await pedir('Regresa a la versión anterior')
  const restauradaP2 = ultimo()
  verificar(llamadas.length === 1 && restauradaP2.restauraVersion === c3.id && chat.documentoActivo?.id === c3.id, '4f. "Regresa a la versión anterior": restaura la versión anterior del citatorio (no el examen), confirmada con el turno')
  fallarRestauracion = true
  await pedir('Regresa a la versión anterior')
  fallarRestauracion = false
  verificar(chat.documentoActivo?.id === c3.id && !ultimo().restauraVersion && /no cambié el documento actual/.test(ultimo().texto) && p.resolverDocumentoVigente(chat.mensajes as never)?.documento.id === c3.id,
    '4f-2. Restauración que el servidor no guardó: el cliente no la aplica y la respuesta no afirma un cambio (el documento vigente sigue igual)')
  {
    // Recuperación de ese turno fallido (con el marcador en su texto crudo, el
    // peor caso): solo se ofrece reintentar; nunca se aplica ni se muestra.
    const fallida = ultimo()
    const pedidoFallido = docente()
    const requestId = (pedidoFallido.turno as { requestId?: string } | undefined)?.requestId
    const crudo = `Volví a la versión anterior del documento.\n\n[[RESTAURA_VERSION:${c2.id}|${c1.id}]]`
    const consultarOriginal = interno.consultarTurno
    interno.consultarTurno = async () => ({ estado: 'failed', request_id: requestId, texto_parcial: crudo, texto_crudo: crudo, mensaje_asistente_id: null, codigo_error: 'error_persistencia' })
    await (interno.consultarTurnoPendiente as (r: string) => Promise<void>).call(chat, requestId!)
    interno.consultarTurno = consultarOriginal
    const vigenteLocal = p.resolverDocumentoVigente(chat.mensajes as never)?.documento.id
    chat.guardarInmediatamente()
    await esperar(2300)
    const remotosA = (await p.leerMensajesRemotosPorId(DOCENTE_A, await p.idRemotoDe(DOCENTE_A, conv), chat.mensajes.map((m) => m.id))).sort((x, y) => x.creadoEn - y.creadoEn)
    const posteriores = (m: { id: string; creadoEn: number }) => m.creadoEn >= restauradaP2.creadoEn && m.id !== restauradaP2.id
    verificar(!!requestId && chat.documentoActivo?.id === c3.id && vigenteLocal === c3.id && !chat.mensajes.some((m) => posteriores(m) && m.restauraVersion) && !/^Volví/.test(chat.mensajes.find((m) => m.id === fallida.id)?.texto ?? '')
      && !remotosA.some((m) => posteriores(m) && m.restauraVersion) && p.resolverDocumentoVigente(remotosA as never)?.documento.id === c3.id,
      '4f-3. Recuperar o reabrir el turno fallido: ni restauración exitosa ni cambio del documento vigente (local ni en Supabase); el marcador del texto crudo se ignora')
  }

  // ---- 6. Sincronización y reapertura ----
  chat.guardarInmediatamente()
  await esperar(2300)
  const remoto = await p.idRemotoDe(DOCENTE_A, conv)
  const remotos = await p.leerMensajesRemotosPorId(DOCENTE_A, remoto, chat.mensajes.map((m) => m.id))
  remotos.sort((a, b) => a.creadoEn - b.creadoEn)
  verificar(p.documentoVigente(remotos)?.id === chat.documentoActivo?.id, '6b. Otro dispositivo, con los mensajes de Supabase, resuelve el mismo documento vigente')
  const activoAntes = chat.documentoActivo?.id
  // Compatibilidad: una selección HISTÓRICA (documentoDestinoId que escribía el
  // cliente) que llega tarde de otro dispositivo no reemplaza el vigente.
  const antigua = { id: 'msg-seleccion-antigua', rol: 'usuario' as const, texto: 'Regresa al examen', creadoEn: c2.creadoEn + 1, documentoDestinoId: ex.id }
  tablas.mensajes_chat.push(p.mensajeAFilaRemota(remoto, DOCENTE_A, antigua as never) as unknown as Fila)
  await pedir('Muéstrame el documento actual')
  verificar(chat.mensajes.some((m) => m.id === antigua.id) && chat.documentoActivo?.id === activoAntes && chat.archivoReutilizadoId === activoAntes, '6c. Una selección histórica que llega tarde de otro dispositivo no reemplaza el documento vigente más reciente')
  chat.nuevaConversacion()
  chat.abrirConversacion(conv)
  await esperar(300)
  verificar(chat.documentoActivo?.id === activoAntes, '6d. Al reabrir la conversación, el documento activo es el mismo')

  // ---- 10. Lo implícito y lo nuevo siguen su camino ----
  chat.nuevaConversacion()
  const unico = (await pedir('Hazme un examen de fracciones', { texto: EXAMEN(1) })).m
  await pedir('Agrégale una pregunta', { texto: EXAMEN(2) })
  verificar(editoCon('EXAMEN DE FRACCIONES') && ultimo().versionDe === unico.id, '10d. Lo implícito sigue editando el examen activo')
  await pedir('Hazme un citatorio para padres', { texto: CITATORIO(41) })
  verificar(llamadas.length === 1 && !llamadas[0].edicion && !llamadas[0].finalizar && !docente().documentoDestinoId && chat.documentoActivo?.texto === CITATORIO(41), '10e. Crear un citatorio nuevo sigue el camino normal')

  console.log('')
  // ---- 13. Documentos académicos: los resuelve el servidor (regresión 4B) ----
  const tarjetaAcademica = (id: string, tipoDocumento: string) => ({ id, rol: 'asistente' as const, texto: 'Listo. Ficha descriptiva de Alumno Uno — ciclo escolar.', creadoEn: Date.now(),
    archivo: { tipo: 'pdf', nombre: 'ficha.pdf', url: '', archivoId: '22222222-2222-4222-8222-222222222222', tipoDocumento, referente: { version: 1, tipo: tipoDocumento, clave: 'a'.repeat(64), numero: 4 } },
    archivos: [{ tipo: 'pdf', nombre: 'ficha.pdf', url: '', archivoId: '22222222-2222-4222-8222-222222222222', tipoDocumento, referente: { version: 1, tipo: tipoDocumento, clave: 'a'.repeat(64), numero: 4 } }] })
  chat.nuevaConversacion()
  const fichaActiva = tarjetaAcademica('ficha-academica-1', 'ficha_descriptiva')
  chat.mensajes.push(fichaActiva as unknown as Mensaje)
  chat.documentoActivo = { id: fichaActiva.id, texto: fichaActiva.texto }
  const reporteGrupal = await pedir('Reformula el reporte grupal de 3° A.')
  verificar(reporteGrupal.resultado === 'enviado' && llamadas.length === 1 && !/No encuentro/.test(ultimo().texto), '13a. Ficha académica activa + «Reformula el reporte grupal de 3° A.»: no responde localmente; la solicitud llega al servidor')
  chat.documentoActivo = { id: fichaActiva.id, texto: fichaActiva.texto }
  const mismaFicha = await pedir('Haz toda la ficha más breve.')
  verificar(mismaFicha.resultado === 'enviado' && llamadas.length === 1 && !/No encuentro/.test(ultimo().texto), '13b. Ficha académica activa + «Haz toda la ficha más breve.»: sigue llegando al servidor como hasta ahora')
  chat.nuevaConversacion()
  const examenActivo = (await pedir('Hazme un examen de fracciones', { texto: EXAMEN(9) })).m
  const sinOficio = await pedir('Cambia la fecha del oficio')
  verificar(chat.documentoActivo?.id === examenActivo.id && sinOficio.resultado === 'enviado' && llamadas.length === 1 && !llamadas[0].edicion && llamadas[0].referente?.id === examenActivo.id, '13c. Documento ordinario activo + otro tipo nombrado: viaja al servidor con el activo como referente (el servidor responde si no existe); el examen no se edita')
  chat.nuevaConversacion()
  const sinActivo = await pedir('Reformula el reporte grupal de 3° A.')
  verificar(chat.documentoActivo === null && sinActivo.resultado === 'enviado' && llamadas.length === 1 && !/No encuentro/.test(ultimo().texto), '13d. Sin documento activo + documento académico nombrado: llega al servidor')
  chat.nuevaConversacion()
  const citatorioOrd = (await pedir('Haz un citatorio para padres', { texto: CITATORIO(20) })).m
  const fichaConCitatorio = tarjetaAcademica('ficha-academica-2', 'ficha_descriptiva')
  chat.mensajes.push(fichaConCitatorio as unknown as Mensaje)
  chat.documentoActivo = { id: fichaConCitatorio.id, texto: fichaConCitatorio.texto }
  await pedir('Convierte el citatorio a PDF')
  verificar(llamadas.length === 1 && !llamadas[0].finalizar && !llamadas[0].edicion && chat.documentoActivo?.id === fichaConCitatorio.id && !docente().documentoDestinoId && !!citatorioOrd, '13g. Ficha académica activa + «Convierte el citatorio a PDF»: nunca convierte la ficha en el cliente; viaja al servidor, que identifica el citatorio')
  verificar(d.nombraDocumentoAcademico('Reformula el reporte grupal de 3° A.') && d.nombraDocumentoAcademico('la ficha descriptiva de Ana') && d.nombraDocumentoAcademico('el reporte de evaluación de Luis') && !d.nombraDocumentoAcademico('Cambia la fecha del citatorio') && !d.nombraDocumentoAcademico('Hazme un reporte de lectura') && !d.nombraDocumentoAcademico('Corrige la ficha de trabajo'), '13e. Detector: ficha descriptiva y reportes de evaluación (individual o del grupo); no fichas de trabajo, reportes de lectura ni otros documentos')
  const fuenteServicio = readFileSync('lib/asistente/AsistenteService.ts', 'utf-8')
  verificar(!/atenderDocumentoNombrado|responderAclaracionDocumento|documentosCompletos|leerIndiceDocumental|ejecutarConDestino/.test(fuenteServicio), '13f. El cliente ya no interpreta documentos nombrados ni lee el índice documental: una sola autoridad (servidor)')

  // ---- 14. Continuación de una aclaración ofrecida por el SERVIDOR ----
  chat.nuevaConversacion()
  const conv14 = chat.conversacionActivaId!
  const ex14 = (await pedir('Hazme un examen de fracciones', { texto: EXAMEN(1) })).m
  const ci14a = (await pedir('Haz un citatorio para padres', { texto: CITATORIO(10) })).m
  const ci14b = (await pedir('Agrégale la hora', { texto: CITATORIO(11) })).m
  verificar(ci14b.versionDe === ci14a.id && chat.documentoActivo?.id === ci14b.id && !!ex14, '14a. Preparación: citatorio v1 → v2 activo y un examen aparte')
  // (1) Aclaración que el servidor NO guardó: no hay opciones que continuar.
  fallarRestauracion = true
  await pedir('Regresa al documento anterior')
  fallarRestauracion = false
  const sinGuardar = ultimo()
  await pedir('La versión anterior')
  verificar(!sinGuardar.aclaracionVersion && llamadas.length === 1 && chat.documentoActivo?.id === ci14b.id && !chat.mensajes.some((m) => m.restauraVersion),
    '14b. Aclaración sin confirmar: no se guarda en la burbuja; la respuesta va al servidor como mensaje normal y nada se restaura')
  // (2) Aclaración guardada pero alterada (versión de OTRO linaje): se rechaza.
  await pedir('Regresa al documento anterior')
  const guardada = ultimo()
  const remotoConv14 = await p.idRemotoDe(DOCENTE_A, conv14)
  const fila14 = tablas.mensajes_chat.find((f) => f.id === `${remotoConv14}:${guardada.id}`)
  const original = guardada.aclaracionVersion as { version?: string; otroDocumento?: string; origenId: string } | undefined
  verificar(!!original && original.version === ci14a.id && original.otroDocumento === ex14.id && JSON.stringify((fila14?.contenido as Record<string, unknown> | undefined)?.aclaracionVersion) === JSON.stringify(original),
    '14c. Aclaración confirmada: guardada en el mensaje canónico del turno (versión v1 y el otro documento), con sus opciones cerradas')
  guardada.aclaracionVersion = { ...original!, version: ex14.id }
  await pedir('La versión anterior')
  verificar(llamadas.length === 0 && !chat.mensajes.some((m) => m.restauraVersion) && chat.documentoActivo?.id === ci14b.id,
    '14d. Opción alterada que apunta fuera del linaje del documento: el destino se revalida y se rechaza; nada cambia')
  // (3) Continuación válida: identidad, linaje y persistencia.
  await pedir('Regresa al documento anterior')
  await pedir('La versión anterior')
  const restaurada = ultimo()
  verificar(llamadas.length === 0 && restaurada.restauraVersion === ci14a.id && restaurada.documentoRaizId === ci14a.id && chat.documentoActivo?.id === ci14a.id,
    '14e. Elegir «la versión anterior»: restaura v1 del MISMO documento (raíz y linaje), sin IA ni otro documento')
  chat.guardarInmediatamente()
  await esperar(2300)
  const remotos14 = (await p.leerMensajesRemotosPorId(DOCENTE_A, remotoConv14, chat.mensajes.map((m) => m.id))).sort((a, b) => a.creadoEn - b.creadoEn)
  verificar(remotos14.some((m) => m.id === restaurada.id && m.restauraVersion === ci14a.id) && p.resolverDocumentoVigente(remotos14 as never)?.documento.id === ci14a.id,
    '14f. Persistencia: al reabrir (mensajes de Supabase) el documento vigente es la versión restaurada')

  if (fallos > 0) {
    console.error(`${fallos} prueba(s) fallaron.`)
    process.exit(1)
  }
  console.log('Todas las pruebas pasaron.')
  process.exit(0)
}

main().catch((err) => {
  console.error(err)
  process.exit(1)
})
