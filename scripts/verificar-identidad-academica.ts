// Identidad académica CANÓNICA del documento (contenido.destinoAcademico,
// migración 20261231000005) — sin red y sin IA real.
//   1. Contrato: construcción coherente por nivel, validación TypeScript ↔ SQL
//      real (función de la migración en un PostgreSQL local), historia sin
//      evidencia, encabezado.
//   2. Recorridos reales de /api/chat dentro de un turno duradero (Supabase
//      CON ESTADO, completar_turno_chat con las restricciones reales del
//      contrato): la identidad que se guarda y el encabezado del Word generado.
//   TURNOS_PG="postgresql://postgres@127.0.0.1:54329" npx tsx scripts/verificar-identidad-academica.ts

export {}

process.env.NEXT_PUBLIC_SUPABASE_URL = 'https://prueba.supabase.co'
process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY = 'anon-prueba'
process.env.SUPABASE_SERVICE_ROLE_KEY = 'servicio-prueba'
process.env.ANTHROPIC_API_KEY = 'prueba-sin-red'
process.env.OPENAI_API_KEY = 'prueba-sin-red'

import { servidorDeSellado } from './apoyo-sellado-procedencia'
import { clavesContenidoVigentes } from './apoyo-contrato-vigente'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { spawnSync } from 'node:child_process'

let fallos = 0
let total = 0
function verificar(ok: boolean, nombre: string) { total++; if (!ok) fallos++; console.info(`${ok ? '✓' : '✗'} ${nombre}`) }
let registro: string[] = []
console.log = (...a: unknown[]) => { registro.push(a.map(String).join(' ')) }
console.error = (...a: unknown[]) => { registro.push(a.map(String).join(' ')) }
console.warn = (...a: unknown[]) => { registro.push(a.map(String).join(' ')) }

// ---------- Contrato SQL real ----------
const SERVIDOR = process.env.TURNOS_PG ?? 'postgresql://postgres@127.0.0.1:54329'
if (!/^postgresql:\/\/[^@]+@(127\.0\.0\.1|localhost):/.test(SERVIDOR)) { console.info('DETENIDO: solo un PostgreSQL local'); process.exit(1) }
const BASE_SQL = `identidad_academica_ruta_${process.pid}`
const psql = (url: string, sql: string) => spawnSync('psql', ['-X', '-q', '-At', '-v', 'ON_ERROR_STOP=1', url], { input: sql, encoding: 'utf-8' })
const RAIZ = join(__dirname, '..')
const MIGRACION = readFileSync(join(RAIZ, 'supabase/migrations/20261231000005_identidad_academica_documento.sql'), 'utf8')
{
  const c = psql(`${SERVIDOR}/postgres`, `create database ${BASE_SQL};`)
  if (c.status !== 0) { console.info(`DETENIDO: sin PostgreSQL local (${c.stderr.trim()})`); process.exit(1) }
  // Solo los validadores (puros); completar_turno_chat se emula con su lista cerrada de claves.
  const roles = `do $$ begin if not exists (select from pg_roles where rolname = 'anon') then create role anon nologin; end if; if not exists (select from pg_roles where rolname = 'authenticated') then create role authenticated nologin; end if; if not exists (select from pg_roles where rolname = 'service_role') then create role service_role nologin; end if; end $$;`
  const validador = MIGRACION.slice(MIGRACION.indexOf('create or replace function public.destino_academico_valido'), MIGRACION.indexOf('revoke all on function public.destino_academico_valido'))
  const r = psql(`${SERVIDOR}/${BASE_SQL}`, roles + readFileSync(join(RAIZ, 'supabase/migrations/20261231000003_residuales_ambito.sql'), 'utf8') + readFileSync(join(RAIZ, 'supabase/migrations/20261231000004_aclaracion_operacion_pendiente.sql'), 'utf8') + validador)
  if (r.status !== 0) { console.info(`DETENIDO: no se cargó el contrato SQL (${r.stderr.trim()})`); process.exit(1) }
}
const cerrarBase = () => { psql(`${SERVIDOR}/postgres`, `drop database if exists ${BASE_SQL} with (force);`) }
const DEF = MIGRACION.slice(MIGRACION.indexOf('create or replace function public.completar_turno_chat'))
// La lista cerrada vigente (la última definición de completar_turno_chat).
const CLAVES_CONTENIDO = clavesContenidoVigentes(RAIZ)
const sqlVale = (fn: string, valor: unknown) => psql(`${SERVIDOR}/${BASE_SQL}`, `select coalesce(public.${fn}('${JSON.stringify(valor).replace(/'/g, "''")}'::jsonb)::text, 'NULL');`).stdout.trim() === 'true'

const USUARIO = '00000000-0000-4000-8000-00000000000a'
const CONV = '00000000-0000-4000-8000-0000000000c1'
const GRUPO = '00000000-0000-4000-8000-0000000000a1'
const CICLO = '00000000-0000-4000-8000-0000000000e1'
// Actividad cuyo encabezado NO declara el grado (como la derivación real de las 16:13).
const ACT = readFileSync(join(__dirname, 'fixtures/estructura/r44-actividad-guardianes-agua-4.txt'), 'utf8').replace(/\n$/, '').replace('Fase: 4, 4° de primaria', 'Fase: 4')
const PREGUNTA_2 = '2. ¿A dónde pudo irse el agua que no salió por abajo ni quedó en el charco?'
const PREGUNTA_2_NUEVA = '2. ¿Hacia dónde se fue el agua que no salió por abajo ni se quedó en el charco?'
// Lo que «escribe la IA»: un encabezado con un grado EQUIVOCADO (nunca es la fuente).
const ACT_GENERADA = ACT.replace('Fase: 4', 'Fase: 4, 3° de primaria')
const PLANEACION = '📋 PLANEACIÓN DIDÁCTICA\n\nProyecto: Guardianes del agua\nGrado: 4° de primaria, fase 4\n\nSesión 1. El agua que tenemos.\nSesión 2. Filtramos agua.\n\nYa preparé la planeación. ¿Deseas corregir algo o aprobarla para guardarla?'

const json = (c: unknown, s = 200) => new Response(JSON.stringify(c), { status: s, headers: { 'content-type': 'application/json' } })
const sse = (e: { type: string }) => `event: ${e.type}\ndata: ${JSON.stringify(e)}\n\n`
type Cuerpo = { stream?: boolean; messages: { role: string; content: unknown }[]; system?: unknown }
type Fila = { id: string; rol: string; texto: string; contenido: Record<string, unknown>; creado_en: string }
type Turno = { id: string; estado: string; texto_crudo: string | null; creado_en: string; mensaje_usuario_id: string | null; mensaje_asistente_id?: string | null }
let reloj = 0
const ahora = () => new Date(Date.UTC(2026, 11, 29, 10, 0, reloj++)).toISOString()
let mensajes: Fila[] = []
let turnos: Turno[] = []
let grupo = { grado: '3', grupo: 'A' }
let nivel0: string[] = []
let generado = ''
let llamadas: Cuerpo[] = []
let rpc: { nombre: string; args: Record<string, unknown> }[] = []
let subidos: Buffer[] = []
let siguienteTurno = 0
// Base que rechaza la clave destinoAcademico (identidad inválida o sin 0005: contenido_invalido).
let rechazarDestino = false
let completados: Record<string, unknown>[] = []
// Fragmentos que devuelve buscar_acervo (vacío salvo en la planeación real, §5).
let filasAcervo: unknown[] = []
// Archivos registrados por el servidor para una versión (archivos_generados.version_id).
let archivosVersion: Record<string, string> = {}
let registrados = 0
const clasif = (o: Record<string, unknown>) => JSON.stringify({ nivel_ejecucion: 3, requiere_ia: true, requiere_contexto_memoria: true, ...o })
function contenidoAceptado(c: Record<string, unknown> | null): boolean {
  if (!c) return true
  if (Object.keys(c).some((k) => !CLAVES_CONTENIDO.includes(k))) return false
  if ('destinoAcademico' in c && (['restauraVersion', 'aclaracionVersion', 'aclaracionDocumento'].some((k) => k in c) || !sqlVale('destino_academico_valido', c.destinoAcademico))) return false
  if ('aclaracionDocumento' in c && !sqlVale('aclaracion_documento_valida', c.aclaracionDocumento)) return false
  return true
}
// Documento del asistente «guardado por un turno del servidor» (con su copia en turnos_chat).
function documentoDelServidor(id: string, texto: string, contenido: Record<string, unknown>, identidad: Record<string, unknown> | null) {
  const turno = id.replace(/^turno-/, '')
  const marcador = identidad ? `\n\n[[DESTINO_ACADEMICO:${Buffer.from(JSON.stringify(identidad), 'utf-8').toString('base64')}]]` : ''
  const creado = ahora()
  turnos.push({ id: turno, estado: 'completed', texto_crudo: `${texto}${marcador}`, creado_en: creado, mensaje_usuario_id: null, mensaje_asistente_id: `${CONV}:${id}` })
  mensajes.push({ id: `${CONV}:${id}`, rol: 'asistente', texto, contenido: { ...contenido, ...(identidad ? { destinoAcademico: identidad } : {}) }, creado_en: creado })
}
const usuario = (id: string, texto: string) => mensajes.push({ id: `${CONV}:${id}`, rol: 'usuario', texto, contenido: {}, creado_en: ahora() })
// Planeaciones guardadas y referencia de la conversación (§6; vacías por omisión).
let planeacionActiva: unknown = null
let tablasPlaneacion: Record<'planeaciones' | 'planeacion_versiones', Record<string, unknown>[]> = { planeaciones: [], planeacion_versiones: [] }
const reiniciar = () => { reloj = 0; turnos = []; mensajes = []; subidos = []; siguienteTurno = 0; planeacionActiva = null; tablasPlaneacion = { planeaciones: [], planeacion_versiones: [] }; archivosVersion = {} }

globalThis.fetch = (async (entrada: RequestInfo | URL, init?: RequestInit) => {
  const url = typeof entrada === 'string' ? entrada : entrada instanceof URL ? entrada.href : entrada.url
  const objeto = new Headers(init?.headers).get('accept')?.includes('vnd.pgrst.object') ?? false
  const metodo = (init?.method ?? 'GET').toUpperCase()
  if (url.includes('/auth/v1/user')) return json({ id: USUARIO, aud: 'authenticated', role: 'authenticated', email: 'a@prueba.mx', app_metadata: {}, user_metadata: {}, created_at: '2026-01-01T00:00:00Z' })
  if (url.includes('api.anthropic.com')) {
    const cuerpo = JSON.parse(String(init?.body)) as Cuerpo
    llamadas.push(cuerpo)
    if (!cuerpo.stream) {
      const texto = nivel0.length ? nivel0.shift()! : generado
      return json({ id: 'm', type: 'message', role: 'assistant', model: 'claude-sonnet-5-6', content: [{ type: 'text', text: texto }], stop_reason: 'end_turn', usage: { input_tokens: 1, output_tokens: 1 } })
    }
    const eventos = [
      { type: 'message_start', message: { id: 'm', type: 'message', role: 'assistant', model: 'claude-sonnet-5-6', content: [], stop_reason: null, stop_sequence: null, usage: { input_tokens: 1, output_tokens: 1 } } },
      { type: 'content_block_start', index: 0, content_block: { type: 'text', text: '' } },
      { type: 'content_block_delta', index: 0, delta: { type: 'text_delta', text: generado } },
      { type: 'content_block_stop', index: 0 },
      { type: 'message_delta', delta: { stop_reason: 'end_turn', stop_sequence: null }, usage: { output_tokens: 3 } },
      { type: 'message_stop' },
    ]
    return new Response(eventos.map(sse).join(''), { headers: { 'content-type': 'text/event-stream' } })
  }
  if (url.includes('api.openai.com')) return json({ error: { message: 'sin red' } }, 400)
  if (url.includes('prueba.supabase.co/storage/v1/object/sign/')) return json({ signedURL: `/object/sign/${url.split('/object/sign/')[1]}?token=firma` })
  if (url.includes('prueba.supabase.co/storage/v1/object/')) {
    const cuerpo = init?.body
    const bytes = cuerpo instanceof Uint8Array ? Buffer.from(cuerpo) : cuerpo instanceof ArrayBuffer ? Buffer.from(new Uint8Array(cuerpo)) : cuerpo instanceof Blob ? Buffer.from(await cuerpo.arrayBuffer()) : Buffer.from(String(cuerpo ?? ''))
    if (metodo !== 'GET' && /\.docx(\?|$)/.test(url)) subidos.push(bytes)
    return json({ Key: url.split('/storage/v1/object/')[1] })
  }
  if (url.includes('prueba.supabase.co')) {
    const tabla = url.match(/\/rest\/v1\/(?:rpc\/)?([a-z_]+)/)?.[1] ?? '-'
    const u = new URL(url)
    const eq = (k: string) => u.searchParams.get(k)?.replace(/^eq\./, '')
    if (url.includes('/rpc/')) {
      const args = init?.body ? JSON.parse(String(init.body)) as Record<string, unknown> : {}
      rpc.push({ nombre: tabla, args })
      if (tabla === 'adquirir_turno_chat') {
        const t: Turno = { id: `00000000-0000-4000-8000-${String(++siguienteTurno).padStart(12, '0')}`, estado: 'generating', texto_crudo: null, creado_en: ahora(), mensaje_usuario_id: String(args.p_mensaje_usuario_id ?? '') }
        turnos.push(t)
        return json({ resultado: 'adquirido', turno: { id: t.id, estado: 'generating' }, ejecucion_id: '00000000-0000-4000-8000-0000000000e9' })
      }
      if (tabla === 'completar_turno_chat') {
        const t = turnos.find((x) => x.id === args.p_turno_id)
        const contenido = (args.p_contenido ?? null) as Record<string, unknown> | null
        if (!t || t.estado !== 'generating') return json({ resultado: 'rechazado' })
        completados.push(contenido ?? {})
        if (rechazarDestino && contenido && 'destinoAcademico' in contenido) return json({ code: 'P0001', message: 'contenido_invalido', details: null, hint: null }, 400)
        if (!contenidoAceptado(contenido)) return json({ code: 'P0001', message: 'contenido_invalido', details: null, hint: null }, 400)
        // Autorización de «desde» (la misma regla del SQL de la migración).
        const d = contenido?.destinoAcademico as { desde?: string } | undefined
        const vinculo = (contenido?.versionDe ?? contenido?.documentoOrigenId) as string | undefined
        if (d?.desde && ((vinculo && d.desde !== vinculo) || !mensajes.some((m) => m.id === `${CONV}:${d.desde}` && m.rol === 'asistente'))) return json({ code: 'P0001', message: 'destino_invalido', details: null, hint: null }, 400)
        t.estado = 'completed'; t.texto_crudo = String(args.p_texto_crudo ?? ''); t.mensaje_asistente_id = `${CONV}:turno-${t.id}`
        if (args.p_materializar) mensajes.push({ id: `${CONV}:turno-${t.id}`, rol: 'asistente', texto: String(args.p_texto_final ?? ''), contenido: contenido ?? {}, creado_en: ahora() })
        // Registro del ajuste en la misma transacción (como la RPC real): la referencia de la conversación.
        const aj = args.p_ajuste as Record<string, unknown> | null | undefined
        if (aj && planeacionActiva && typeof planeacionActiva === 'object') {
          const ref = planeacionActiva as { ajustes?: Record<string, unknown>[] }
          planeacionActiva = { ...ref, ajustes: [...(ref.ajustes ?? []).filter((a) => a.huella !== aj.huella), { ...aj, creadoEn: ahora(), turnoId: t.id, mensajeId: `${CONV}:turno-${t.id}` }] }
        }
        return json({ resultado: 'completado', turno: { id: t.id, estado: 'completed', mensaje_asistente_id: `${CONV}:turno-${t.id}` } })
      }
      if (tabla === 'buscar_acervo') return json(filasAcervo)
      if (tabla === 'publicar_version_planeacion') {
        const pl = tablasPlaneacion.planeaciones.find((x) => x.id === args.p_planeacion_id)
        if (!pl || pl.version !== args.p_version_base) return json({ estado: 'conflicto', numero: pl?.version })
        const numero = Number(pl.version) + 1
        // Identificador con la forma real (uuid): el vínculo de la 0007 lo valida.
        const idVersion = `00000000-0000-4000-8000-${String(900 + numero).padStart(12, '0')}`
        tablasPlaneacion.planeacion_versiones.push({ id: idVersion, planeacion_id: pl.id, docente_id: USUARIO, grupo_id: pl.grupo_id, numero, origen: 'modificacion', borrador_clave: args.p_borrador_clave, contenido: args.p_contenido, estructura: args.p_estructura, trazabilidad_curricular: args.p_trazabilidad, hoja_id: null })
        pl.version = numero
        return json({ estado: 'publicada', numero, version_id: idVersion, hoja: { estado: 'sin_hoja', id: null } })
      }
      // Motor documental de versión (migración 20261202000000): reserva, vínculo y falla, con la regla del SQL.
      if (tabla === 'reservar_archivo_version') {
        const v = tablasPlaneacion.planeacion_versiones.find((x) => x.id === args.p_version_id)
        const ligado = v ? (args.p_formato === 'word' ? v.documento_word_archivo_id : v.documento_pdf_archivo_id) : null
        return json(ligado ? { resultado: 'existente', archivo_id: ligado } : v ? { resultado: 'reservado', ejecucion_id: `00000000-0000-4000-8000-${String(Math.floor(Math.random() * 1e12)).padStart(12, '0')}` } : { resultado: 'no_encontrada' })
      }
      if (tabla === 'vincular_archivo_version') {
        const v = tablasPlaneacion.planeacion_versiones.find((x) => x.id === args.p_version_id)
        if (!v) return json({ resultado: 'rechazado' })
        v[args.p_formato === 'word' ? 'documento_word_archivo_id' : 'documento_pdf_archivo_id'] = args.p_archivo_id
        archivosVersion[String(args.p_archivo_id)] = String(v.id)
        return json({ resultado: 'vinculado' })
      }
      if (tabla === 'fallar_archivo_version') return json({ resultado: 'fallido' })
      if (tabla === 'sellar_procedencia_version') return json((await servidorDeSellado(() => tablasPlaneacion.planeacion_versiones).servidor.rpc('sellar_procedencia_version', args as never)).data)
      if (tabla === 'fallar_turno_chat') { const t = turnos.find((x) => x.id === args.p_turno_id); if (t) t.estado = 'failed'; return json({ resultado: 'fallido' }) }
      return json(null)
    }
    if (tabla === 'conversaciones_chat') {
      if (metodo === 'PATCH') { const cambios = JSON.parse(String(init?.body ?? '{}')) as { planeacion_activa?: unknown }; if ('planeacion_activa' in cambios) planeacionActiva = cambios.planeacion_activa; return json([{ id: CONV }]) }
      const f = { id: CONV, docente_id: USUARIO, grupo_contexto_version: 0, grupo_id: GRUPO, eliminada_en: null, documento_activo: null, planeacion_activa: planeacionActiva, accion_pendiente: null }; return json(objeto ? f : [f])
    }
    if (tabla === 'planeaciones' || tabla === 'planeacion_versiones') {
      const filas = tablasPlaneacion[tabla].filter((f) => [...u.searchParams].every(([c, v]) => !v.startsWith('eq.') || String(f[c]) === v.slice(3)))
      if (metodo === 'PATCH') { const cambios = JSON.parse(String(init?.body ?? '{}')); filas.forEach((f) => Object.assign(f, cambios)); return json(filas) }
      if (metodo === 'HEAD') return new Response(null, { status: 200, headers: { 'content-range': `*/${filas.length}` } })
      const orden = u.searchParams.get('order')?.split('.')[0]
      const lista = orden ? [...filas].sort((a, b) => Number(a[orden] ?? 0) - Number(b[orden] ?? 0)) : filas
      return json(objeto ? lista[0] ?? null : lista)
    }
    if (tabla === 'grupos') { const f = { id: GRUPO, nombre_grupo: `${grupo.grado}° ${grupo.grupo}`, institucion_id: null, docente_id: USUARIO, ciclo_escolar_id: CICLO, creado_en: '2026-08-01T00:00:00Z', grado: grupo.grado, grupo: grupo.grupo, nivel_educativo: 'primaria', ciclos_escolares: { activo: true } }; return json(objeto ? f : [f]) }
    if (tabla === 'turnos_chat' && metodo === 'GET') {
      const id = eq('id'), asistente = eq('mensaje_asistente_id')
      if (id || asistente) { const t = turnos.find((x) => (id ? x.id === id : x.mensaje_asistente_id === asistente)); return json(objeto ? t ?? null : t ? [t] : []) }
      const desde = u.searchParams.get('creado_en')?.replace(/^gt\./, '')
      return json(turnos.filter((x) => !desde || x.creado_en > desde))
    }
    if (tabla === 'mensajes_chat' && metodo === 'GET') {
      const orden = [...mensajes].sort((a, b) => a.creado_en.localeCompare(b.creado_en))
      if (u.searchParams.get('order')?.startsWith('creado_en.asc') && eq('conversacion_id')) {
        const desde = Number(u.searchParams.get('offset') ?? 0)
        return json(orden.slice(desde, desde + Number(u.searchParams.get('limit') ?? orden.length)))
      }
      const vinculoVersion = u.searchParams.get('contenido->planeacionVersion->>versionId')?.replace(/^eq\./, '')
      if (vinculoVersion) return json(orden.filter((x) => (x.contenido.planeacionVersion as { versionId?: string } | undefined)?.versionId === vinculoVersion).reverse().slice(0, 1))
      if (u.searchParams.get('order')?.startsWith('creado_en.desc')) { const rol = eq('rol'); return json(orden.filter((x) => !rol || x.rol === rol).reverse().slice(0, Number(u.searchParams.get('limit') ?? 3))) }
      const id = eq('id')
      const porId = id ? mensajes.find((x) => x.id === id) : undefined
      return json(objeto ? porId ?? null : porId ? [porId] : [])
    }
    if (tabla === 'archivos_generados' && u.searchParams.get('id')?.startsWith('in.')) return json(u.searchParams.get('id')!.slice(4, -1).split(',').flatMap((id) => (archivosVersion[id] ? [{ version_id: archivosVersion[id] }] : [])))
    if (tabla === 'archivos_generados' && eq('id') && archivosVersion[eq('id')!]) { const f = { id: eq('id'), docente_id: USUARIO, bucket: 'documentos-generados-ia', ruta: `${USUARIO}/planeacion-v2.docx`, nombre: 'PLANEACION_DIDACTICA_version_2.docx', estado: 'activo', clase: 'conservar' }; return json(objeto ? f : [f]) }
    // Cada registro nuevo con su propio id (Word y PDF de una versión son archivos distintos).
    if (tabla === 'archivos_generados' && metodo === 'POST') { const f = { id: `00000000-0000-4000-8000-${String(500 + Object.keys(archivosVersion).length + (registrados++)).padStart(12, '0')}`, clase: 'conservar', estado: 'activo' }; return json(objeto ? f : [f]) }
    if (tabla === 'archivos_generados') { const f = { id: 'archivo', clase: 'conservar', estado: 'activo' }; return json(objeto ? f : [f]) }
    if (tabla === 'perfiles_docentes') { const f = { id: USUARIO, nombre: 'Docente Prueba', escuela: 'Escuela Prueba', niveles: ['primaria'], nivel: 'primaria', grado: '3', grupo: 'A' }; return json(objeto ? f : [f]) }
    return json(objeto ? null : [])
  }
  return json({}, 404)
}) as typeof fetch

;(async () => {
  const turnosChat = await import('../lib/chat/turnosChat')
  turnosChat.dependenciasReales.despues = (tarea) => { void tarea() }
  const JSZip = (await import('jszip')).default
  const d = await import('../lib/planeacion/destinoAcademico')
  const { perfilConGrupoAcademico, prepararEncabezado, lineasDelEncabezado } = await import('../lib/documentGen/encabezadoDocumento')
  const { mapaDelDocumento, planificarEdicion, zonasParaPrompt } = await import('../lib/chat/edicionParcial')
  const chat = await import('../app/api/chat/route')
  const CICLO_ACTUAL = (await import('../lib/tiempo/TimeService')).obtenerFechaHora('America/Mexico_City').cicloEscolar

  // ---------- 1. Contrato ----------
  {
    const pre = d.construirIdentidad({ nivel: 'preescolar', grado: 2, procedencia: 'solicitud' })
    const pri = d.construirIdentidad({ nivel: 'primaria', grado: 4, fase: 3, grupo: 'b', procedencia: 'grupo', ciclo: '2026-2027' })
    const sec = d.construirIdentidad({ nivel: 'secundaria', grado: 3, procedencia: 'solicitud' })
    verificar(pre?.fase === 2 && pri?.fase === 4 && pri.grupo === 'B' && sec?.fase === 6 && d.construirIdentidad({ nivel: 'secundaria', grado: 5, procedencia: 'solicitud' })?.grado === null,
      '1a. Preescolar, primaria y secundaria: la fase se deriva de nivel y grado (una contradictoria se corrige); un grado fuera de su nivel se descarta')
    const casos: unknown[] = [pre, pri, sec, { nivel: 'primaria', grado: 4, fase: 3, grupo: null, ciclo: null, procedencia: 'solicitud' }, { nivel: 'primaria', grado: null, fase: 4, grupo: 'A', ciclo: null, procedencia: 'solicitud' },
      { nivel: null, grado: null, fase: null, grupo: null, ciclo: null, procedencia: 'desconocida' }, { nivel: 'primaria', grado: 4, fase: 4, grupo: null, ciclo: null, procedencia: 'desconocida' },
      { nivel: null, grado: 3, fase: null, grupo: null, ciclo: null, procedencia: 'grupo' }, { ...pri, grupo_id: 'x' }, { ...pri, ciclo: '2026-2028' }, { ...pri, desde: 'a b' }]
    verificar(casos.every((c) => !!d.identidadAcademicaValida(c) === sqlVale('destino_academico_valido', c)), '1b. Mismo contrato en TypeScript y en el SQL real (válidos e inválidos, sin NULL)')
    const h1 = d.identidadHistorica(null, ACT)
    const h2 = d.identidadHistorica({ nivel: 'primaria', grado: 4, fase: 4, letra: null }, ACT)
    const h3 = d.identidadHistorica(null, PLANEACION)
    verificar(h1.procedencia === 'desconocida' && h1.grado === null && h1.grupo === null && h2.procedencia === 'linaje' && h2.grado === 4 && h3.procedencia === 'documento' && h3.grado === 4 && h3.grupo === null,
      '1c. Histórico: linaje (lo que pidió el docente) o encabezado EXPLÍCITO; sin evidencia, grado y grupo nulos (nunca el grupo actual)')
    const heredada = d.heredarIdentidad(h1, 'doc-1')
    verificar(heredada?.procedencia === 'desconocida' && heredada.desde === 'doc-1', '1d. Heredar no convierte una inferencia incierta en confirmada (la procedencia de origen se conserva)')
    const explicita = d.construirIdentidad({ nivel: 'primaria', grado: 5, grupo: null, procedencia: 'solicitud', desde: 'doc-1' })
    verificar(explicita?.grupo === null && explicita.fase === 5, '1e. Cambio explícito de grado: fase recalculada; la letra anterior no se arrastra')
    const enc = lineasDelEncabezado(prepararEncabezado(perfilConGrupoAcademico({ nombre: 'D', escuela: 'E' }, d.encabezadoDeIdentidad(pri)), 'America/Mexico_City')).datos.join(' | ')
    const encDesconocida = lineasDelEncabezado(prepararEncabezado(perfilConGrupoAcademico({ nombre: 'D', escuela: 'E' }, d.encabezadoDeIdentidad(h1)), 'America/Mexico_City')).datos.join(' | ')
    verificar(/Grado: 4°/.test(enc) && /Grupo: B/.test(enc) && /Ciclo escolar: 2026-2027/.test(enc) && !/Grado:|Grupo:/.test(encDesconocida), '1f. Encabezado: exactamente la identidad (grado, grupo y ciclo del documento); lo desconocido se omite')
  }

  // ---------- 2. Recorridos reales de la ruta ----------
  let n = 0
  async function enviar(mensaje: string, referente: { id: string; texto: string } | null) {
    llamadas = []; registro = []; rpc = []; subidos = []
    n++
    const idUsuario = `${CONV}:u-${n}`
    const previo = [...mensajes].sort((a, b) => a.creado_en.localeCompare(b.creado_en)).slice(-4)
    mensajes.push({ id: idUsuario, rol: 'usuario', texto: mensaje, contenido: {}, creado_en: ahora() })
    const r = await chat.POST(new Request('http://localhost/api/chat', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({
      historial: previo.map((f) => ({ role: f.rol === 'usuario' ? 'user' : 'assistant', content: f.texto })), accessToken: 'valido', userId: USUARIO, conversacionId: CONV, mensaje, zonaHoraria: 'America/Mexico_City',
      requestId: `req-ident-${String(n).padStart(4, '0')}`, mensajeUsuarioId: idUsuario, protocoloTurno: 1, ...(referente ? { documentoReferente: referente } : {}),
    }) }) as never)
    const crudo = await r.text()
    const t = turnos[turnos.length - 1]
    const guardado = mensajes.find((m) => m.id === `${CONV}:turno-${t?.id}`)
    const encabezados = await Promise.all(subidos.map(async (b) => { try { const z = await JSZip.loadAsync(b); const xs = await Promise.all(Object.keys(z.files).filter((f) => /^word\/.*\.xml$/.test(f)).map((f) => z.file(f)!.async('string'))); return xs.join(' ').replace(/<[^>]+>/g, '') } catch { return '' } }))
    return { crudo, guardado, identidad: d.identidadAcademicaValida(guardado?.contenido.destinoAcademico), autoritativa: d.identidadAcademicaValida((await import('../lib/asistente/textoFinalChat')).extraerDestinoAcademico(t?.texto_crudo ?? '').destinoAcademico), word: encabezados.join(' '), fallido: rpc.some((x) => x.nombre === 'fallar_turno_chat') }
  }
  const NUEVO = clasif({ intencion_principal: 'conversacion_general', solicita_documento: true })
  const DERIVA = clasif({ intencion_principal: 'conversacion_general', relacion_documento_activo: 'deriva', solicita_documento: true })
  const ENTREGA_WORD = clasif({ intencion_principal: 'entregar_documento_activo', nivel_ejecucion: 1, requiere_ia: false, relacion_documento_activo: 'entrega', formato_documento_activo: 'word' })

  // 2a. Material para cuarto con grupo activo de tercero (la IA escribe «3°»).
  reiniciar(); grupo = { grado: '3', grupo: 'A' }
  nivel0 = [NUEVO]; generado = ACT_GENERADA
  const a = await enviar('Prepárame una hoja de actividades sobre el agua para cuarto grado de primaria en Word.', null)
  verificar(a.identidad?.nivel === 'primaria' && a.identidad.grado === 4 && a.identidad.fase === 4 && a.identidad.grupo === null && a.identidad.procedencia === 'solicitud' && a.identidad.ciclo === CICLO_ACTUAL && JSON.stringify(a.autoritativa) === JSON.stringify(a.identidad),
    '2a. Material para 4.º con grupo activo 3.º A: se guarda 4.º (solicitud), sin letra, con su copia autoritativa en el turno — nunca el «3°» que escribió la IA')
  verificar(/Grado: 4°/.test(a.word) && !/Grupo: A/.test(a.word) && !/Grado: 3°/.test(a.word), '2b. El Word dice «Grado: 4°», sin el grupo 3.º A')
  verificar(registro.some((l) => l.includes('[DESTINO] contexto del generador sin datos del grupo activo')), '2c. Identidad ≠ autorización: ningún dato académico del grupo 3.º A entra al material de 4.º')

  // 2d. Derivación desde una planeación de cuarto (histórica, sin identidad guardada).
  reiniciar(); grupo = { grado: '3', grupo: 'A' }
  usuario('p0', 'Elabórame una planeación de cinco sesiones sobre el cuidado del agua para cuarto grado de primaria.')
  documentoDelServidor('turno-00000000-0000-4000-8000-00000000aa01', PLANEACION, {}, null)
  nivel0 = [DERIVA]; generado = ACT_GENERADA
  const b = await enviar('Prepárame una hoja de actividades para los alumnos basada en esta planeación, en Word.', { id: 'turno-00000000-0000-4000-8000-00000000aa01', texto: PLANEACION })
  verificar(b.identidad?.grado === 4 && b.identidad.procedencia === 'linaje' && b.identidad.desde === 'turno-00000000-0000-4000-8000-00000000aa01' && b.identidad.grupo === null && /Grado: 4°/.test(b.word) && !/Grupo: A/.test(b.word),
    '2d. Derivación desde la planeación de 4.º: hereda 4.º (procedencia linaje, desde la planeación) y su Word dice 4.º — aunque la actividad no declare el grado')

  // 2e. Conversión del derivado: conserva la identidad (encabezado del texto sin grado).
  const derivado = b.guardado!
  const idDerivado = derivado.id.slice(CONV.length + 1)
  const textoDerivado = String(derivado.contenido.contenidoDocumento ?? derivado.texto)
  nivel0 = [clasif({ intencion_principal: 'entregar_documento_activo', nivel_ejecucion: 1, requiere_ia: false, relacion_documento_activo: 'entrega', formato_documento_activo: 'pdf' })]
  const c = await enviar('Pásala a PDF.', { id: idDerivado, texto: textoDerivado })
  verificar(c.identidad?.grado === 4 && c.identidad.procedencia === 'linaje' && c.identidad.desde === idDerivado && c.guardado?.contenido.documentoOrigenId === idDerivado, '2e. Conversión: el archivo derivado conserva la identidad (desde = el documento convertido)')

  // 2f. Edición localizada del derivado con entrega en Word: conserva la identidad.
  {
    const mapa = mapaDelDocumento(textoDerivado)
    const reflexion = mapa.unidades.find((u) => u.tipo === 'seccion' && u.rotulo.includes('REFLEXIÓN'))!
    const plan = planificarEdicion(textoDerivado, { cambios: [{ operacion: 'reformular', objetivo: [`${reflexion.id}.R2`] }] })
    const zona = plan.via === 'parches' ? zonasParaPrompt(textoDerivado, plan.plan).zonas[0] : null
    nivel0 = [clasif({ intencion_principal: 'editar_documento_activo', nivel_ejecucion: 4, relacion_documento_activo: 'modifica', formato_documento_activo: 'word', alcance_edicion: { cambios: [{ operacion: 'reformular', objetivo: [`${reflexion.id}.R2`] }] } })]
    generado = `@@ZONA:R2@@\n${(zona?.actual ?? '').replace(PREGUNTA_2, PREGUNTA_2_NUEVA)}`
    const e = await enviar('Reformula la pregunta 2 de reflexión y entrégamela en Word.', { id: idDerivado, texto: textoDerivado })
    verificar(e.guardado?.contenido.versionDe === idDerivado && e.identidad?.grado === 4 && e.identidad.procedencia === 'linaje' && e.identidad.desde === idDerivado && /Grado: 4°/.test(e.word) && !/Grupo: A/.test(e.word),
      '2f. Edición: la nueva versión conserva 4.º (misma procedencia, desde la versión editada) y su Word lo dice')
  }

  // 2g. Cambio posterior del grupo activo: la identidad guardada manda.
  grupo = { grado: '5', grupo: 'B' }
  nivel0 = [ENTREGA_WORD]
  const g = await enviar('Pásala a Word.', { id: idDerivado, texto: textoDerivado })
  verificar(g.identidad?.grado === 4 && /Grado: 4°/.test(g.word) && !/Grado: 5°|Grupo: B/.test(g.word), '2g. Con el grupo activo cambiado a 5.º B, el documento sigue siendo de 4.º (sin la letra B)')

  // 2h. Cambio explícito de destino en una edición; la letra anterior no se arrastra.
  reiniciar(); grupo = { grado: '4', grupo: 'B' }
  usuario('x0', 'Prepárame una hoja de actividades sobre el suelo.')
  documentoDelServidor('turno-00000000-0000-4000-8000-00000000bb01', ACT, {}, { nivel: 'primaria', grado: 4, fase: 4, grupo: 'B', ciclo: '2026-2027', procedencia: 'grupo' })
  {
    const mapa = mapaDelDocumento(ACT)
    const reflexion = mapa.unidades.find((u) => u.tipo === 'seccion' && u.rotulo.includes('REFLEXIÓN'))!
    const plan = planificarEdicion(ACT, { cambios: [{ operacion: 'reformular', objetivo: [`${reflexion.id}.R2`] }] })
    const zona = plan.via === 'parches' ? zonasParaPrompt(ACT, plan.plan).zonas[0] : null
    nivel0 = [clasif({ intencion_principal: 'editar_documento_activo', nivel_ejecucion: 4, relacion_documento_activo: 'modifica', formato_documento_activo: 'word', alcance_edicion: { cambios: [{ operacion: 'reformular', objetivo: [`${reflexion.id}.R2`] }] } })]
    generado = `@@ZONA:R2@@\n${(zona?.actual ?? '').replace(PREGUNTA_2, PREGUNTA_2_NUEVA)}`
    const x = await enviar('Reformula la pregunta 2 de reflexión para quinto grado de primaria y entrégamela en Word.', { id: 'turno-00000000-0000-4000-8000-00000000bb01', texto: ACT })
    verificar(x.identidad?.grado === 5 && x.identidad.fase === 5 && x.identidad.grupo === null && x.identidad.procedencia === 'solicitud' && x.identidad.desde === 'turno-00000000-0000-4000-8000-00000000bb01' && /Grado: 5°/.test(x.word) && !/Grupo: B/.test(x.word),
      '2h. Cambio explícito a 5.º: fase 5, procedencia solicitud, sin arrastrar la letra B del 4.º')
  }

  // 2i. Dos grupos del mismo grado: el documento creado en 4.º B se exporta con el activo 4.º A.
  reiniciar(); grupo = { grado: '4', grupo: 'A' }
  documentoDelServidor('turno-00000000-0000-4000-8000-00000000cc01', ACT, {}, { nivel: 'primaria', grado: 4, fase: 4, grupo: 'B', ciclo: '2026-2027', procedencia: 'grupo' })
  nivel0 = [ENTREGA_WORD]
  const i = await enviar('Pásala a Word.', { id: 'turno-00000000-0000-4000-8000-00000000cc01', texto: ACT })
  verificar(/Grado: 4°/.test(i.word) && /Grupo: B/.test(i.word) && !/Grupo: A/.test(i.word), '2i. Mismo grado, otra letra: conserva 4.º B; la coincidencia de grado no agrega la letra A del grupo activo')

  // 2j. Restauración: se exporta la identidad de la versión vigente restaurada.
  reiniciar(); grupo = { grado: '3', grupo: 'A' }
  documentoDelServidor('turno-00000000-0000-4000-8000-00000000dd01', ACT, {}, { nivel: 'primaria', grado: 4, fase: 4, grupo: null, ciclo: '2026-2027', procedencia: 'solicitud' })
  const ACT_V2 = ACT.replace(PREGUNTA_2, PREGUNTA_2_NUEVA)
  documentoDelServidor('turno-00000000-0000-4000-8000-00000000dd02', ACT_V2, { versionDe: 'turno-00000000-0000-4000-8000-00000000dd01', documentoRaizId: 'turno-00000000-0000-4000-8000-00000000dd01' }, { nivel: 'primaria', grado: 5, fase: 5, grupo: null, ciclo: '2026-2027', procedencia: 'solicitud', desde: 'turno-00000000-0000-4000-8000-00000000dd01' })
  documentoDelServidor('turno-00000000-0000-4000-8000-00000000dd03', 'Volví a la primera versión del documento.', { restauraVersion: 'turno-00000000-0000-4000-8000-00000000dd01', documentoRaizId: 'turno-00000000-0000-4000-8000-00000000dd01' }, null)
  nivel0 = [ENTREGA_WORD]
  const j = await enviar('Pásala a Word.', { id: 'turno-00000000-0000-4000-8000-00000000dd01', texto: ACT })
  verificar(/Grado: 4°/.test(j.word) && !/Grado: 5°/.test(j.word) && j.identidad?.grado === 4, '2j. Restauración: la versión restaurada conserva su propia identidad (4.º), no la de la versión descartada (5.º)')

  // 2k. Histórico sin evidencia suficiente: grado y grupo desconocidos (nunca el grupo actual).
  reiniciar(); grupo = { grado: '3', grupo: 'A' }
  usuario('h0', 'Prepárame una hoja de actividades sobre el suelo.')
  documentoDelServidor('turno-00000000-0000-4000-8000-00000000ee01', ACT, {}, null)
  nivel0 = [ENTREGA_WORD]
  const k = await enviar('Pásala a Word.', { id: 'turno-00000000-0000-4000-8000-00000000ee01', texto: ACT })
  verificar(!/Grado:|Grupo:/.test(k.word) && k.identidad?.procedencia === 'desconocida' && k.identidad.grado === null && k.identidad.grupo === null, '2k. Histórico sin evidencia: el Word omite grado y grupo (no «3° A»); el archivo derivado guarda la identidad desconocida, sin inventarla')

  // 2l. Copia del cliente alterada: manda la copia autoritativa del turno.
  reiniciar(); grupo = { grado: '3', grupo: 'A' }
  documentoDelServidor('turno-00000000-0000-4000-8000-00000000ff01', ACT, {}, { nivel: 'primaria', grado: 4, fase: 4, grupo: null, ciclo: '2026-2027', procedencia: 'solicitud' })
  mensajes.find((m) => m.id === `${CONV}:turno-00000000-0000-4000-8000-00000000ff01`)!.contenido.destinoAcademico = { nivel: 'primaria', grado: 6, fase: 5, grupo: 'Z', ciclo: '2026-2027', procedencia: 'solicitud' }
  nivel0 = [ENTREGA_WORD]
  const l = await enviar('Pásala a Word.', { id: 'turno-00000000-0000-4000-8000-00000000ff01', texto: ACT })
  verificar(/Grado: 4°/.test(l.word) && !/Grado: 6°|Grupo: Z/.test(l.word), '2l. Identidad alterada en la fila por el cliente: se usa la copia autoritativa del turno (4.º)')

  // 2m. Material nuevo sin grado explícito: el grupo CONFIRMADO al crearlo (con su letra).
  reiniciar(); grupo = { grado: '3', grupo: 'A' }
  nivel0 = [NUEVO]; generado = ACT
  const m = await enviar('Prepárame una hoja de actividades sobre el suelo en Word.', null)
  verificar(m.identidad?.procedencia === 'grupo' && m.identidad.grado === 3 && m.identidad.grupo === 'A' && /Grado: 3°/.test(m.word) && /Grupo: A/.test(m.word), '2m. Material nuevo sin destino explícito: la identidad es el grupo confirmado de su creación (3.º A)')

  // ---------- 3. Vistas previas (PDF y Word) del borrador ----------
  {
    const { gzipSync } = await import('node:zlib')
    const { PDFParse } = await import('pdf-parse')
    const vpPdf = await import('../app/api/planeaciones/vista-previa-documento/route')
    const vpWord = await import('../app/api/planeaciones/vista-previa-documento-word/route')
    const { mensajeDeRespuesta } = await import('../lib/asistente/textoFinalChat')
    const enc = (texto: string) => (texto.match(/Grado: [^\n·<]*|Grupo: [^\n·<]*|Ciclo escolar: [0-9-]+/g) ?? []).map((x) => x.trim()).join(' | ')
    async function vistaPrevia(formato: 'pdf' | 'word', datos: Record<string, unknown>) {
      const f = new FormData()
      f.set('token', 'valido'); f.set('tipoDocumento', 'planeacion'); f.set('datos', gzipSync(Buffer.from(JSON.stringify(datos), 'utf-8')).toString('base64url'))
      const r = await (formato === 'pdf' ? vpPdf : vpWord).POST(new Request('http://localhost/api/planeaciones/vista-previa', { method: 'POST', body: f }) as never)
      const b = Buffer.from(await r.arrayBuffer())
      if (r.status !== 200) return { status: r.status, texto: b.toString('utf-8') }
      const texto = formato === 'pdf' ? (await new PDFParse({ data: new Uint8Array(b) }).getText()).text : await (async () => { const z = await JSZip.loadAsync(b); return (await Promise.all(Object.keys(z.files).filter((n) => /^word\/.*\.xml$/.test(n)).map((n) => z.file(n)!.async('string')))).join('\n').replace(/<\/w:p>/g, '\n').replace(/<[^>]+>/g, '') })()
      return { status: 200, texto }
    }
    const TURNO_P = '00000000-0000-4000-8000-00000000ab01'
    const PLAN_SIN_GRADO = PLANEACION.replace('Grado: 4° de primaria, fase 4\n', '')
    reiniciar(); grupo = { grado: '3', grupo: 'A' }
    documentoDelServidor(`turno-${TURNO_P}`, PLAN_SIN_GRADO, {}, { nivel: 'primaria', grado: 4, fase: 4, grupo: null, ciclo: '2026-2027', procedencia: 'solicitud' })
    const ref = { conversacionId: CONV, turnoId: TURNO_P }
    const pPdf = await vistaPrevia('pdf', { texto: PLAN_SIN_GRADO, zonaHoraria: 'America/Mexico_City', ...ref })
    const pWord = await vistaPrevia('word', { texto: PLAN_SIN_GRADO, zonaHoraria: 'America/Mexico_City', ...ref })
    nivel0 = [ENTREGA_WORD]
    const definitivo = await enviar('Pásala a Word.', { id: `turno-${TURNO_P}`, texto: PLAN_SIN_GRADO })
    verificar(pPdf.status === 200 && pWord.status === 200 && enc(pPdf.texto) === 'Grado: 4° | Ciclo escolar: 2026-2027' && enc(pWord.texto) === enc(pPdf.texto) && enc(definitivo.word.replace(/Ciclo escolar:/g, '\nCiclo escolar:')).includes('Grado: 4°') && !/Grupo: A|Grado: 3°/.test(pPdf.texto + pWord.texto + definitivo.word) && /Ciclo escolar: 2026-2027/.test(definitivo.word),
      '3a. Cuarto grado con grupo activo 3.º A: vista previa PDF, vista previa Word y Word definitivo coinciden (4.º, sin grupo, ciclo 2026-2027)')
    grupo = { grado: '5', grupo: 'B' }
    const pCambio = await vistaPrevia('word', { texto: PLAN_SIN_GRADO, zonaHoraria: 'America/Mexico_City', ...ref })
    verificar(enc(pCambio.texto) === enc(pWord.texto), '3b. Cambio del grupo activo a 5.º B: la vista previa sigue en 4.º')
    const alterado = await vistaPrevia('pdf', { texto: PLAN_SIN_GRADO, zonaHoraria: 'America/Mexico_City', ...ref, grupoId: GRUPO, gradoDestino: '6' })
    const sinRef = await vistaPrevia('word', { texto: PLAN_SIN_GRADO, zonaHoraria: 'America/Mexico_City', grupoId: GRUPO })
    verificar(enc(alterado.texto) === enc(pPdf.texto) && sinRef.status === 200 && !/Grado:|Grupo:/.test(sinRef.texto), '3c. El grupo o grado del enlace nunca cuentan: alterados → la identidad del turno; enlace anterior sin referencia → solo lo que el texto declara (aquí nada)')
    const ajeno = await vistaPrevia('pdf', { texto: PLAN_SIN_GRADO, zonaHoraria: 'America/Mexico_City', conversacionId: CONV, turnoId: '00000000-0000-4000-8000-00000000ab99' })
    turnos.push({ id: '00000000-0000-4000-8000-00000000ab02', estado: 'generating', texto_crudo: null, creado_en: ahora(), mensaje_usuario_id: null })
    turnos.push({ id: '00000000-0000-4000-8000-00000000ab03', estado: 'failed', texto_crudo: null, creado_en: ahora(), mensaje_usuario_id: null })
    const pendiente = await vistaPrevia('word', { texto: PLAN_SIN_GRADO, zonaHoraria: 'America/Mexico_City', conversacionId: CONV, turnoId: '00000000-0000-4000-8000-00000000ab02' })
    const fallido = await vistaPrevia('pdf', { texto: PLAN_SIN_GRADO, zonaHoraria: 'America/Mexico_City', conversacionId: CONV, turnoId: '00000000-0000-4000-8000-00000000ab03' })
    verificar(ajeno.status === 403 && pendiente.status === 409 && /se está guardando/.test(pendiente.texto) && fallido.status === 409 && /no se guardó/.test(fallido.texto), '3d. Turno ajeno → 403; borrador aún sin guardar o fallido → 409 con mensaje claro (falla cerrada)')
    reiniciar(); grupo = { grado: '3', grupo: 'A' }
    documentoDelServidor('turno-00000000-0000-4000-8000-00000000ab04', ACT, {}, null)
    const historica = await vistaPrevia('word', { texto: ACT, zonaHoraria: 'America/Mexico_City', conversacionId: CONV, turnoId: '00000000-0000-4000-8000-00000000ab04' })
    verificar(historica.status === 200 && !/Grado:|Grupo:/.test(historica.texto), '3e. Turno histórico sin identidad ni grado explícito: la vista previa omite grado y grupo (nunca 3.º A)')
    const tarjeta = `[[DOCUMENTO_ARCHIVO:${Buffer.from(JSON.stringify({ tipo: 'word', nombre: 'p.docx', url: '/api/planeaciones/vista-previa-documento-word?tipoDocumento=planeacion&datos=x', tipoDocumento: 'planeacion' }), 'utf-8').toString('base64')}]]`
    const ruta = readFileSync(join(RAIZ, 'app/api/chat/route.ts'), 'utf8')
    verificar(!!mensajeDeRespuesta(`Aquí está tu planeación.\n\n${PLANEACION}\n\n${tarjeta}`)?.archivo && /const datosDocumento = \{ texto: textoCompleto, zonaHoraria: zonaHoraria \?\? null, \.\.\.\(identidadTurno && conversacionIdSolicitada \? \{ conversacionId: conversacionIdSolicitada, turnoId: identidadTurno\.turnoId \} : \{\}\) \}/.test(ruta),
      '3f. El turno del borrador guarda su identidad (lleva tarjeta de archivo) y el enlace de la vista previa referencia ese turno')

    // 3g–3j. Procedencia: la planeación real del sistema solar (E2E 2026-12-29 22:37).
    const { marcadorFuentesConfirmadas, marcadorCalidad } = await import('../lib/asistente/textoFinalChat')
    const { procedenciaParaContenido, correspondeAlEvaluado } = await import('../lib/planeacion/procedenciaPlaneacion')
    const SOLAR = JSON.parse(readFileSync(join(__dirname, 'fixtures/identidad-academica/planeacion-sistema-solar-procedencia.json'), 'utf8')) as { textoTurno: string; textoVistaPrevia: string; fuentes: { url: string; titulo: string; anclas: string[] }[] }
    const TURNO_S = '00000000-0000-4000-8000-00000000ab05'
    reiniciar(); grupo = { grado: '3', grupo: 'A' }
    turnos.push({ id: TURNO_S, estado: 'completed', texto_crudo: `${SOLAR.textoTurno}${marcadorFuentesConfirmadas(SOLAR.fuentes as never)}\n\n[[DESTINO_ACADEMICO:${Buffer.from(JSON.stringify({ nivel: 'primaria', grado: 4, fase: 4, grupo: null, ciclo: '2026-2027', procedencia: 'solicitud' })).toString('base64')}]]`, creado_en: ahora(), mensaje_usuario_id: null, mensaje_asistente_id: `${CONV}:turno-${TURNO_S}` })
    const refS = { conversacionId: CONV, turnoId: TURNO_S }
    const sPdf = await vistaPrevia('pdf', { texto: SOLAR.textoVistaPrevia, zonaHoraria: 'America/Mexico_City', ...refS })
    const sWord = await vistaPrevia('word', { texto: SOLAR.textoVistaPrevia, zonaHoraria: 'America/Mexico_City', ...refS })
    const titulos = SOLAR.fuentes.map((f) => f.titulo.split(' — ')[0].slice(0, 25))
    const conAnexo = (t: string) => /FUENTES Y AVISOS/.test(t) && /Fuentes consultadas/.test(t)
    verificar(sPdf.status === 200 && sWord.status === 200 && conAnexo(sPdf.texto) && conAnexo(sWord.texto) && titulos.every((t) => sWord.texto.includes(t)),
      '3g. Vista previa Word y PDF de la planeación real: el anexo «Fuentes y avisos» con las 4 fuentes verificadas que guardó el turno (las mismas del Chat)')
    const inyectada = await vistaPrevia('word', { texto: SOLAR.textoVistaPrevia, zonaHoraria: 'America/Mexico_City', ...refS, fuentes: [{ tipo: 'oficial_externa', titulo: 'Fuente INYECTADA', url: 'https://malicioso.example/x', consultadoEn: '2026-12-29T00:00:00Z', anclas: [] }] })
    const sinTurno = await vistaPrevia('word', { texto: SOLAR.textoVistaPrevia, zonaHoraria: 'America/Mexico_City' })
    turnos.push({ id: '00000000-0000-4000-8000-00000000ab06', estado: 'completed', texto_crudo: SOLAR.textoTurno, creado_en: ahora(), mensaje_usuario_id: null })
    const turnoSinFuentes = await vistaPrevia('word', { texto: SOLAR.textoVistaPrevia, zonaHoraria: 'America/Mexico_City', conversacionId: CONV, turnoId: '00000000-0000-4000-8000-00000000ab06' })
    verificar(inyectada.status === 200 && !inyectada.texto.includes('INYECTADA') && conAnexo(inyectada.texto) && sinTurno.status === 200 && !conAnexo(sinTurno.texto) && turnoSinFuentes.status === 200 && !conAnexo(turnoSinFuentes.texto),
      '3h. Las fuentes salen solo del turno autoritativo: las que envíe el cliente se ignoran; un enlace sin turno o un turno sin fuentes no lleva anexo')
    const enVista = procedenciaParaContenido([{ procedencia: { fuentes: SOLAR.fuentes as never, calidad: null }, texto: SOLAR.textoTurno, delTurno: true }], SOLAR.textoVistaPrevia)
    const entreVersiones = procedenciaParaContenido([{ procedencia: { fuentes: SOLAR.fuentes as never, calidad: { revision: 'no_realizada' } }, texto: SOLAR.textoTurno, delTurno: false }], 'Planeación distinta sobre fracciones equivalentes y repartos.\nSesión 1. Repartimos tortillas en partes iguales.')
    const mismaBase = procedenciaParaContenido([{ procedencia: { fuentes: SOLAR.fuentes as never, calidad: null }, texto: SOLAR.textoTurno, delTurno: false }], SOLAR.textoTurno)
    verificar(enVista?.fuentes.length === 4 && enVista.fuentes.every((f) => !(f as { heredada?: true }).heredada) && entreVersiones === null && mismaBase?.fuentes.length === 4 && mismaBase.fuentes.every((f) => (f as { heredada?: true }).heredada),
      '3i. La procedencia corresponde al contenido: el mismo turno conserva sus 4 fuentes; otra versión con contenido distinto no hereda ninguna (ni el estado de calidad); con el mismo contenido se heredan marcadas como heredadas')
    // 3j. Calidad: solo del contenido que se evaluó (normalización de las anclas).
    const conCalidad = { procedencia: { fuentes: SOLAR.fuentes as never, calidad: { revision: 'no_realizada' as const } }, texto: SOLAR.textoTurno, delTurno: true }
    const formato = SOLAR.textoVistaPrevia.split('\n').map((l) => `  ${l.replace(/ /g, '  ')}  `).join('\n')
    const textoAlterado = SOLAR.textoVistaPrevia.replace('Duración: 3 sesiones', 'Duración: 3 sesiones\nIncluye además una visita al planetario con evaluación sumativa.')
    const pFormato = procedenciaParaContenido([conCalidad], formato)
    const pAlterado = procedenciaParaContenido([conCalidad], textoAlterado)
    verificar(correspondeAlEvaluado(SOLAR.textoTurno, SOLAR.textoVistaPrevia) && JSON.stringify(procedenciaParaContenido([conCalidad], SOLAR.textoVistaPrevia)?.calidad) === JSON.stringify({ revision: 'no_realizada' }) && JSON.stringify(pFormato?.calidad) === JSON.stringify({ revision: 'no_realizada' })
      && !correspondeAlEvaluado(SOLAR.textoTurno, textoAlterado) && pAlterado?.calidad === null && (pAlterado?.fuentes ?? []).every((f) => ((f as { anclas?: string[] }).anclas ?? []).length > 0) && (pAlterado?.fuentes.length ?? 0) > 0,
      '3j. Calidad del turno solo para el contenido evaluado: omitir el resumen o cambiar espacios la conserva; un renglón agregado la retira (y las referencias sin anclas), conservando solo las fuentes con anclas vigentes')
    // 3l. Eliminar o reordenar contenido pedagógico no es formato: sin calidad.
    const renglonesVista = SOLAR.textoVistaPrevia.split('\n')
    const conTexto = renglonesVista.map((l, i) => ({ l, i })).filter((x) => x.l.trim().split(/\s+/).length >= 4)
    const sinUno = renglonesVista.filter((_, i) => i !== conTexto[Math.floor(conTexto.length / 2)].i).join('\n')
    const [x1, x2] = [conTexto[conTexto.length - 3].i, conTexto[conTexto.length - 2].i]
    const reordenado = renglonesVista.map((l, i) => (i === x1 ? renglonesVista[x2] : i === x2 ? renglonesVista[x1] : l)).join('\n')
    const pSinUno = procedenciaParaContenido([conCalidad], sinUno)
    const pReordenado = procedenciaParaContenido([conCalidad], reordenado)
    verificar(!correspondeAlEvaluado(SOLAR.textoTurno, sinUno) && pSinUno?.calidad === null && !correspondeAlEvaluado(SOLAR.textoTurno, reordenado) && pReordenado?.calidad === null
      && (pReordenado?.fuentes ?? []).every((f) => ((f as { anclas?: string[] }).anclas ?? []).length > 0),
      '3l. Eliminar un renglón o reordenar dos del documento evaluado no es un cambio de formato: se retira la calidad (y las referencias sin anclas); las fuentes conservan solo sus anclas intactas')
    turnos.push({ id: '00000000-0000-4000-8000-00000000ab07', estado: 'completed', texto_crudo: `${SOLAR.textoTurno}${marcadorFuentesConfirmadas(SOLAR.fuentes as never)}${marcadorCalidad({ revision: 'no_realizada' })}`, creado_en: ahora(), mensaje_usuario_id: null })
    const refC = { conversacionId: CONV, turnoId: '00000000-0000-4000-8000-00000000ab07' }
    const vpIntacta = await vistaPrevia('word', { texto: SOLAR.textoVistaPrevia, zonaHoraria: 'America/Mexico_City', ...refC })
    const vpAlterada = await vistaPrevia('word', { texto: textoAlterado, zonaHoraria: 'America/Mexico_City', ...refC })
    verificar(/Avisos de exactitud pendientes/.test(vpIntacta.texto) && conAnexo(vpAlterada.texto) && !/Avisos de exactitud pendientes/.test(vpAlterada.texto),
      '3k. Vista previa: con el texto evaluado lleva el aviso de calidad del turno; con un renglón alterado por el cliente, el aviso ya no se presenta')
  }

  // ---------- 4. Persistencia: un rechazo de la identidad nunca se evade ----------
  {
    reiniciar(); grupo = { grado: '3', grupo: 'A' }
    rechazarDestino = true; completados = []
    nivel0 = [NUEVO]; generado = ACT_GENERADA
    const r = await enviar('Prepárame una hoja de actividades sobre el agua para cuarto grado de primaria en Word.', null)
    rechazarDestino = false
    const t = turnos[turnos.length - 1]
    verificar(completados.length >= 1 && completados.every((c) => 'destinoAcademico' in c) && !r.guardado && t.estado === 'failed' && r.fallido,
      '4a. Identidad rechazada (contenido_invalido): ningún reintento sin ella; el turno falla y no se guarda ningún mensaje')
  }

  // ---------- 5. Documentos reales del iPhone (E2E 2026-12-29) ----------
  {
    const { cantidadDeElementos } = await import('../lib/chat/edicionParcial')
    const { confirmacionFinalOperacion } = await import('../lib/asistente/confirmacionOperacion')
    const { extraerFuentesConfirmadas } = await import('../lib/asistente/textoFinalChat')
    const { gunzipSync } = await import('node:zlib')
    const REAL = (f: string) => readFileSync(join(__dirname, 'fixtures/identidad-academica', f), 'utf8')
    const ACTIVIDAD_REAL = REAL('actividad-ciclo-agua.txt').replace(/\n$/, '')
    const EDITADA_REAL = REAL('actividad-ciclo-agua-ejercicio5.txt').replace(/\n$/, '')
    const EXAMEN_REAL = REAL('examen-ciclo-agua.txt').replace(/\n$/, '')
    verificar(cantidadDeElementos(ACTIVIDAD_REAL) === 5 && cantidadDeElementos(EDITADA_REAL) === 5 && cantidadDeElementos(EXAMEN_REAL) === 5,
      '5a. Lector estructural: la actividad real (con recuadro de palabras, casillas y tabla), su versión editada y el examen real tienen 5 elementos (la clave de respuestas no cuenta)')
    const INCISOS = '📝 ACTIVIDAD\n\n✏️ EJERCICIOS\n\n1. RESUELVE\nContesta:\na) 2 + 2 = ____\nb) 3 + 3 = ____\nc) 4 + 4 = ____\n\n2. ESCRIBE\nEscribe tres oraciones sobre el agua.\n____________________\n\n3. DIBUJA\n[espacio para dibujar]\n'
    const AMBITOS = '📝 EXAMEN\n\nPARTE 1: LECTURA\n1. ¿Qué es el ciclo del agua?\na) Un río\nb) Un proceso\n2. ¿Qué forma las nubes?\na) El vapor\nb) La arena\n\nPARTE 2: CÁLCULO\n1. ¿Cuánto es 2 + 2?\na) 3\nb) 4\n2. ¿Cuánto es 3 + 3?\na) 6\nb) 5\n'
    const INSTRUCCIONES = '📝 ACTIVIDAD\n\n📋 INSTRUCCIONES\n1. Lee con atención.\n2. Trabaja en silencio.\n\n✏️ EJERCICIOS\n1. Uno\n2. Dos\n3. Tres\n'
    const sinCantidad = (t: string, d: 'actividad' | 'examen') => confirmacionFinalOperacion({ resultado: 'nuevo', formato: 'word', documento: d, cantidad: cantidadDeElementos(t) })
    verificar(cantidadDeElementos(INCISOS) === 3 && cantidadDeElementos(AMBITOS) === null && cantidadDeElementos(INSTRUCCIONES) === null
      && sinCantidad(AMBITOS, 'examen') === 'Listo, preparé tu examen en Word.' && sinCantidad(INSTRUCCIONES, 'actividad') === 'Listo, preparé tu actividad en Word.',
      '5b. Incisos, renglones y recuadros no son ejercicios (3); numeración por ámbitos o instrucciones numeradas: sin conteo fiable → confirmación natural sin cantidad')

    // 5c. Ruta real: actividad nueva para 4.º con grupo activo 3.º A.
    reiniciar(); grupo = { grado: '3', grupo: 'A' }
    nivel0 = [NUEVO]; generado = ACTIVIDAD_REAL
    const act = await enviar('Elabórame una hoja de actividades para cuarto grado de primaria sobre el ciclo del agua. Incluye cinco ejercicios variados, una tabla de observación y una actividad creativa. Entrégamela en Word.', null)
    verificar(act.guardado?.texto === 'Listo, preparé tu actividad de 5 ejercicios en Word.' && act.identidad?.grado === 4 && act.identidad.grupo === null && JSON.stringify(act.autoritativa) === JSON.stringify(act.identidad),
      `5c. La actividad real confirma «5 ejercicios» (antes «2») y guarda 4.º con su copia autoritativa («${act.guardado?.texto ?? '-'}»)`)
    const idAct = act.guardado!.id.slice(CONV.length + 1)
    nivel0 = [DERIVA]; generado = EXAMEN_REAL
    const ex = await enviar('Crea un examen de cinco preguntas de opción múltiple basado en esta actividad del ciclo del agua, con cuatro opciones y clave de respuestas, en Word.', { id: idAct, texto: ACTIVIDAD_REAL })
    verificar(ex.guardado?.texto === 'Listo, preparé tu examen de 5 reactivos en Word.' && ex.identidad?.grado === 4 && ex.identidad.desde === idAct && ex.identidad.procedencia === 'solicitud' && JSON.stringify(ex.autoritativa) === JSON.stringify(ex.identidad),
      `5d. El examen derivado conserva sus 5 reactivos y hereda la identidad con su linaje (desde la actividad, procedencia intacta) («${ex.guardado?.texto ?? '-'}»)`)

    // 5e. Planeación real con la cita [C1] del acervo curricular.
    reiniciar(); grupo = { grado: '3', grupo: 'A' }
    filasAcervo = [JSON.parse(REAL('fragmento-c1-programa-fase-4.json')).fila]
    nivel0 = [clasif({ intencion_principal: 'planeacion_generar', nivel_ejecucion: 4, tema_planeacion: 'El ciclo del agua', duracion_dias_planeacion: 3 })]
    generado = REAL('planeacion-ciclo-agua-modelo.txt').replace(/\n$/, '')
    process.env.ACERVO_EDUCATIVO = '1'
    const plan = await enviar('Elabórame una planeación de tres sesiones para cuarto grado de primaria, del campo formativo Saberes y Pensamiento Científico, sobre el ciclo del agua.', null)
    delete process.env.ACERVO_EDUCATIVO
    filasAcervo = []
    const final = plan.crudo.match(/\[\[TEXTO_FINAL:([^\]]*)\]\]/)?.[1]
    const textoFinal = final ? Buffer.from(final, 'base64').toString('utf-8') : ''
    // Lo transmitido que ve el docente: el stream sin los marcadores del protocolo.
    const visible = plan.crudo.replace(/\[\[[A-Z_]+(?::[^\]]*)?\]\]/g, '')
    const tarjetas = [...plan.crudo.matchAll(/\[\[DOCUMENTO_ARCHIVO:([^\]]*)\]\]/g)].map((m) => JSON.parse(Buffer.from(m[1], 'base64').toString('utf-8')) as { url: string })
    const datos = tarjetas.map((t) => JSON.parse(gunzipSync(Buffer.from(new URL(t.url, 'http://x').searchParams.get('datos') ?? '', 'base64url')).toString('utf-8')) as { texto: string; turnoId?: string })
    const huerfana = /\[(?:[EC]\d{1,2})(?:\s*[,;]\s*[EC]\d{1,2})*\]/
    const fuentes = extraerFuentesConfirmadas(plan.crudo).fuentesConfirmadas ?? []
    const PROPOSITO = 'Que las niñas y los niños expliquen y representen el ciclo del agua a partir de experimentos, relacionando la evaporación, la condensación y la solidificación con los cambios de temperatura.'
    verificar(!!textoFinal && !huerfana.test(textoFinal) && visible.includes(PROPOSITO) && !huerfana.test(visible) && tarjetas.length === 2 && datos.every((x) => !huerfana.test(x.texto) && x.texto.includes(PROPOSITO)) && !huerfana.test(plan.guardado?.texto ?? 'x'),
      '5e. Planeación real: el texto visible, el texto final, el mensaje guardado y la vista previa Word/PDF no contienen la clave [C1] (el propósito queda íntegro)')
    verificar(fuentes.some((f) => (f as { identidad?: string }).identidad === 'ref:sep:programa-sintetico-fase-4' && (f as { url?: string }).url === 'https://educacionbasica.sep.gob.mx/wp-content/uploads/2024/06/Programa_Sintetico_Fase_4.pdf')
      && registro.some((l) => /\[ACERVO\] citas=1 claves_validas=C1/.test(l)),
      '5f. La fuente verificada se conserva: la cita C1 se valida y el Programa Sintético de la Fase 4 viaja con su enlace oficial')
    verificar(plan.identidad?.grado === 4 && plan.identidad.grupo === null && JSON.stringify(plan.autoritativa) === JSON.stringify(plan.identidad) && datos.every((x) => x.turnoId === turnos[turnos.length - 1].id),
      '5g. La identidad de la planeación (4.º, sin grupo) y su copia autoritativa siguen intactas; la vista previa referencia ese turno')
  }

  // ---------- 6. Ajuste de una planeación guardada desde la ruta real del Chat ----------
  // La versión 1 (aprobada) tiene su procedencia SELLADA (sin turno de origen en
  // el Chat): una fuente de un renglón que el ajuste NO toca, otra de un renglón
  // de la sesión 2 que el ajuste cambia, una referencia sin anclas y un aviso de
  // calidad. El docente pide cambiar la sesión 2 (IA simulada) y la aprueba.
  {
    const { renglonesDe } = await import('../lib/acervo/anclas')
    const { createHash } = await import('node:crypto')
    const { extraerFuentesConfirmadas, extraerCalidad } = await import('../lib/asistente/textoFinalChat')
    const { procedenciaDeVersion } = await import('../lib/planeacion/procedenciaPlaneacion')
    const { createClient } = await import('@supabase/supabase-js')
    const PL = '00000000-0000-4000-8000-0000000000p1'.replace('p1', 'f1')
    const TB = '00000000-0000-4000-8000-0000000000b1'
    const SESION_2 = 'Construimos un modelo a escala con pelotas de distintos tamaños para comparar planetas.'
    const SESION_2_NUEVA = 'Construimos maquetas del sistema solar en equipos con material reciclado y las presentamos.'
    const BASE = ['📋 PLANEACIÓN DIDÁCTICA', 'Fase: 4', 'Campo Formativo: Saberes y Pensamiento Científico', 'Proyecto Didáctico: Exploradores del sistema solar', 'Duración: 3 días', '',
      '🎯 PROPÓSITO GENERAL', 'Que las niñas y los niños ubiquen la Tierra en el sistema solar y expliquen el día y la noche.', '',
      '📅 DÍA 1 — Nuestro lugar en el espacio', '🔹 Inicio (15 min)', 'Observamos imágenes del Sol y los planetas y comentamos lo que sabemos.', '📌 Evaluación: dibujo inicial del sistema solar.', '',
      '📅 DÍA 2 — Tamaños y distancias', '🔹 Inicio (15 min)', SESION_2, '📌 Evaluación: registro de comparaciones.', '',
      '📅 DÍA 3 — El día y la noche', '🔹 Inicio (15 min)', 'Simulamos la rotación de la Tierra con una lámpara y un globo terráqueo.', '📌 Evaluación: explicación oral del día y la noche.', '',
      '🎓 PRODUCTO FINAL', 'Cartel del sistema solar con explicaciones.'].join('\n')
    const RESUMEN = ['📎 RESUMEN PARA GUARDAR', 'Nombre: Exploradores del sistema solar', 'Fecha de inicio: 2027-01-11', 'Fecha de fin: 2027-01-13', 'Duración: 3 días',
      'Propósito: Que las niñas y los niños ubiquen la Tierra en el sistema solar y expliquen el día y la noche.', 'Campos formativos: Saberes y Pensamiento Científico', 'Contenidos: Sistema Tierra-Luna-Sol', 'PDA: Describe el movimiento de rotación',
      'Ejes articuladores: Pensamiento Crítico', 'Metodología: Indagación', 'Producto final: Cartel del sistema solar con explicaciones.', 'Secuencia didáctica: Día 1: Nuestro lugar; Día 2: Tamaños; Día 3: Día y noche',
      'Recursos: lámpara; globo terráqueo', 'Evidencias: dibujo; registro; explicación', 'Indicadores de evaluación: Ubica la Tierra; Compara tamaños; Explica el día y la noche'].join('\n')
    const huella = (t: string, l: string) => renglonesDe(t).find((r) => r.normal === l)?.huella ?? null
    const fuente = (nombre: string, anclas: (string | null)[]) => ({ tipo: 'oficial_externa', titulo: `Fuente ${nombre} — SEP`, url: `https://educacionbasica.sep.gob.mx/${nombre}.pdf`, consultadoEn: '2026-12-29T00:00:00Z', anclas, ...(anclas.length ? { respaldo: 'datos' } : {}) })
    const FI = fuente('intacta', [huella(BASE, 'Simulamos la rotación de la Tierra con una lámpara y un globo terráqueo.')])
    const FO = fuente('obsoleta', [huella(BASE, SESION_2)])
    const FR = fuente('consultada', [])
    // La versión 1 sellada (y su referencia en la conversación), como al iniciar §6.
    const sembrarVersion1 = () => {
    reiniciar(); grupo = { grado: '3', grupo: 'A' }
    tablasPlaneacion.planeaciones.push({ id: PL, docente_id: USUARIO, grupo_id: GRUPO, ciclo_escolar_id: CICLO, nombre: 'Exploradores del sistema solar', proposito: null, fecha_inicio: '2027-01-11', fecha_fin: '2027-01-13', estado: 'publicada', version: 1, creado_en: '2026-12-20T00:00:00Z', actualizado_en: '2026-12-20T00:00:00Z' })
    tablasPlaneacion.planeacion_versiones.push({ id: 'version-1', planeacion_id: PL, docente_id: USUARIO, grupo_id: GRUPO, numero: 1, origen: 'aprobacion', borrador_clave: `msg:${CONV}:turno-${TB}`, contenido: BASE,
      estructura: { planeacion: { nombre: 'Exploradores del sistema solar', proposito: null, fecha_inicio: '2027-01-11', fecha_fin: '2027-01-13', campo_formativo: 'Saberes y Pensamiento Científico' }, proyecto: { indicadores: ['Ubica la Tierra', 'Compara tamaños', 'Explica el día y la noche'], duracion_dias: 3 } }, trazabilidad_curricular: null, hoja_id: null, creada_en: '2026-12-20T00:00:00Z' })
    Object.assign(tablasPlaneacion.planeacion_versiones[tablasPlaneacion.planeacion_versiones.length - 1], { procedencia: { fuentes: [FI, FO, FR], calidad: { revision: 'no_realizada' } }, procedencia_huella: createHash('sha256').update(BASE, 'utf8').digest('hex') })
    planeacionActiva = { esquema: 'referencia-planeacion-v1', planeacionId: PL, numero: 1, opciones: [] }
    }
    sembrarVersion1()
    const sb = createClient('https://prueba.supabase.co', 'anon-prueba', { global: { headers: { Authorization: 'Bearer valido' } } })
    const deLaV1 = await procedenciaDeVersion(sb, USUARIO, { planeacionId: PL, numero: 1 })
    const urls = (fs: unknown[] | undefined) => (fs ?? []).map((f) => (f as { url: string }).url.split('/').pop()).sort().join(',')

    // 6a. Borrador del ajuste (ruta real): fuentes del Chat.
    nivel0 = [clasif({ intencion_principal: 'editar_documento_activo', relacion_documento_activo: 'modifica' })]
    generado = `${BASE.replace(SESION_2, SESION_2_NUEVA)}\n\n${RESUMEN}`
    const vista = `${BASE}\n\n_Versión 1 de 1 (vigente) · guardada el 20 de diciembre de 2026_`
    const ajuste = await enviar('Cambia la sesión 2 para que construyan maquetas del sistema solar en equipos.', { id: 'contexto-version-1', texto: vista })
    const fuentesBorrador = extraerFuentesConfirmadas(ajuste.crudo).fuentesConfirmadas ?? []
    const turnoAjuste = turnos[turnos.length - 1]
    const crudoAjuste = turnoAjuste.texto_crudo ?? ''
    const fi = fuentesBorrador.find((f) => (f as { url: string }).url.endsWith('/intacta.pdf')) as { anclas?: string[]; heredada?: true } | undefined
    verificar(urls(deLaV1?.fuentes) === 'consultada.pdf,intacta.pdf,obsoleta.pdf' && JSON.stringify(deLaV1?.calidad) === JSON.stringify({ revision: 'no_realizada' })
      && registro.some((l) => l.includes('[PLANEACION_AJUSTE]')) && turnoAjuste.estado === 'completed' && !!ajuste.guardado?.texto.includes(SESION_2_NUEVA)
      && urls(fuentesBorrador) === 'intacta.pdf' && fi?.heredada === true && JSON.stringify(fi.anclas) === JSON.stringify(FI.anclas) && !extraerCalidad(crudoAjuste).calidad,
      `6a. Borrador del ajuste por la ruta real: en el Chat solo la fuente del renglón intacto (heredada, con su ancla); ni la del renglón cambiado, ni la referencia sin anclas, ni el aviso de calidad de la versión 1 (${urls(fuentesBorrador) || '-'})`)

    // 6b. Aprobación por la ruta real: versión 2 publicada con su procedencia SELLADA.
    nivel0 = []
    const aprobada = await enviar('Apruébala', null)
    const v2 = tablasPlaneacion.planeacion_versiones.find((v) => v.numero === 2)
    const deLaV2 = await procedenciaDeVersion(sb, USUARIO, { planeacionId: PL, numero: 2 })
    const clave = (fs: unknown[] | undefined) => JSON.stringify((fs ?? []).map((f) => [(f as { url: string }).url, (f as { anclas?: string[] }).anclas, !!(f as { heredada?: true }).heredada]))
    verificar(!!v2 && v2.borrador_clave === `msg:${CONV}:turno-${turnoAjuste.id}` && String(v2.contenido).includes(SESION_2_NUEVA) && !String(v2.contenido).includes(SESION_2) && !('procedencia' in (v2.estructura as object))
      && v2.procedencia_huella === createHash('sha256').update(String(v2.contenido), 'utf8').digest('hex') && JSON.stringify(deLaV2) === JSON.stringify(v2.procedencia)
      && clave(deLaV2?.fuentes) === clave(fuentesBorrador) && deLaV2?.calidad === null,
      `6b. Aprobación por la ruta real: la versión 2 SELLA exactamente las fuentes del borrador (mismo contrato: URL, anclas, heredada), sin respaldos obsoletos ni la calidad de la versión 1 (${aprobada.guardado?.texto.slice(0, 50) ?? '-'})`)

    // 6c. Lo que un cliente escriba en la estructura de la versión no se presenta.
    ;(v2!.estructura as Record<string, unknown>).procedencia = { fuentes: [fuente('INVENTADA', FO.anclas)], calidad: { revision: 'no_realizada' } }
    const forzada = await procedenciaDeVersion(sb, USUARIO, { planeacionId: PL, numero: 2 })
    verificar(clave(forzada?.fuentes) === clave(fuentesBorrador) && forzada?.calidad === null, '6c. La procedencia escrita por un cliente en la estructura de la versión se ignora: se presenta solo el sello del servidor')

    // 6d. Eliminada la conversación (sus turnos), ambas versiones conservan su snapshot.
    turnos.length = 0
    const v1Sin = await procedenciaDeVersion(sb, USUARIO, { planeacionId: PL, numero: 1 })
    const v2Sin = await procedenciaDeVersion(sb, USUARIO, { planeacionId: PL, numero: 2 })
    verificar(JSON.stringify(v1Sin) === JSON.stringify(deLaV1) && JSON.stringify(v2Sin) === JSON.stringify(deLaV2), '6d. Sin los turnos de la conversación de origen, la versión 1 y la 2 presentan la misma procedencia sellada')

    // ---------- 7. Intención sobre fuentes: de Nivel0 a la política, por la ruta real ----------
    // El servidor ADAPTA la clasificación de Nivel0 para ejecutar el ajuste
    // (clasificacionAjustePlaneacion) por la identidad del documento, la planeación
    // nombrada y el linaje: la intención del docente sobre fuentes llega intacta a
    // la política de recuperación. El mensaje dice «las fuentes oficiales» (lo que
    // la regla léxica de respaldo tomaría como pedido de fuentes nuevas, 19:41).
    const INSTRUCCION = 'Cambia la sesión 2 para que construyan maquetas del sistema solar en equipos. Conserva el propósito y las fuentes oficiales.'
    const politica = () => registro.find((l) => l.startsWith('[FUENTES_POLITICA] fase=intencion')) ?? '-'
    const busca = () => llamadas.some((c) => c.stream && JSON.stringify((c as { tools?: unknown }).tools ?? []).includes('web_search'))
    const v1Intacta = () => tablasPlaneacion.planeacion_versiones.length === 1 && tablasPlaneacion.planeaciones[0].version === 1 && JSON.stringify(tablasPlaneacion.planeacion_versiones[0].procedencia) === JSON.stringify({ fuentes: [FI, FO, FR], calidad: { revision: 'no_realizada' } })
    const MODIFICA = (o: Record<string, unknown>) => clasif({ intencion_principal: 'editar_documento_activo', relacion_documento_activo: 'modifica', ...o })
    // Ajuste por la identidad del documento mostrado (la versión 1 en la vista).
    async function porIdentidad(intencion: string[] | undefined) {
      sembrarVersion1()
      nivel0 = [MODIFICA(intencion ? { intencion_fuentes: intencion } : {})]
      generado = `${BASE.replace(SESION_2, SESION_2_NUEVA)}\n\n${RESUMEN}`
      const r = await enviar(INSTRUCCION, { id: 'contexto-version-1', texto: vista })
      return { r, politica: politica(), busca: busca(), calidad: extraerCalidad(turnos[turnos.length - 1]?.texto_crudo ?? '').calidad?.fuentes ?? null, ajuste: registro.some((l) => l.includes('[PLANEACION_AJUSTE]')) }
    }
    const conservar = await porIdentidad(['conservar'])
    const porIdentidadLlamadas = llamadas.length
    verificar(conservar.ajuste && /explicita=no/.test(conservar.politica) && /externa=no/.test(conservar.politica) && !conservar.busca && conservar.calidad === null && v1Intacta(),
      `7a. «Conserva … las fuentes oficiales» (conservar): sin búsqueda nueva, sin aviso de calidad y la versión 1 intacta (${conservar.politica.replace('[FUENTES_POLITICA] ', '')})`)
    const vacia = await porIdentidad(undefined)
    verificar(vacia.ajuste && /explicita=no/.test(vacia.politica) && !vacia.busca && vacia.calidad === null, `7b. Intención vacía válida de Nivel0 (no habla de fuentes): no reactiva la regla léxica (${vacia.politica.replace('[FUENTES_POLITICA] ', '')})`)
    const agrega = await porIdentidad(['conservar', 'agregar'])
    verificar(agrega.ajuste && /explicita=si/.test(agrega.politica) && /externa=si/.test(agrega.politica) && agrega.busca && v1Intacta(),
      `7c. Conservar y agregar: habilita la búsqueda (${agrega.politica.replace('[FUENTES_POLITICA] ', '')})`)
    const verifica = await porIdentidad(['verificar'])
    const buscaNueva = await porIdentidad(['buscar'])
    verificar(/explicita=si/.test(verifica.politica) && verifica.busca && /explicita=si/.test(buscaNueva.politica) && buscaNueva.busca, '7d. Verificar y buscar fuentes conservan su camino (consulta oficial habilitada)')

    // Ajuste de la planeación NOMBRADA (origen guardada) con OTRO documento activo:
    // Nivel0 la nombra y el servidor resuelve su versión vigente.
    sembrarVersion1()
    documentoDelServidor('turno-00000000-0000-4000-8000-0000000000a7', ACT, {}, null)
    nivel0 = [MODIFICA({ intencion_fuentes: ['conservar'], documento_referido: { tipo: 'planeacion', nombre: 'Exploradores del sistema solar', ordinal: null, origen: 'guardada' } })]
    generado = `${BASE.replace(SESION_2, SESION_2_NUEVA)}\n\n${RESUMEN}`
    await enviar(`En la planeación Exploradores del sistema solar: ${INSTRUCCION}`, { id: 'turno-00000000-0000-4000-8000-0000000000a7', texto: ACT })
    verificar(registro.some((l) => l.includes('[PLANEACION_NOMBRADA] operacion=modifica')) && /explicita=no/.test(politica()) && !busca() && !extraerCalidad(turnos[turnos.length - 1]?.texto_crudo ?? '').calidad && v1Intacta(),
      `7e. Planeación nombrada (el caso de las 19:41): la intención «conservar» sobrevive a la adaptación (${politica().replace('[FUENTES_POLITICA] ', '')})`)

    // Ajuste por LINAJE: borrador derivado de la versión 1 (aprobación ← borrador), sin registrar como ajuste.
    async function porLinaje(intencion: string[]) {
      sembrarVersion1()
      documentoDelServidor(`turno-${TB}`, 'Listo: guardé «Exploradores del sistema solar» como planeación aprobada.', { contenidoDocumento: BASE, archivo: {} }, null)
      const DERIVADO = 'turno-00000000-0000-4000-8000-0000000000d1'
      const textoDerivado = BASE.replace('Observamos imágenes del Sol y los planetas y comentamos lo que sabemos.', 'Observamos un video corto del Sol y los planetas y comentamos lo que sabemos.')
      documentoDelServidor(DERIVADO, textoDerivado, { versionDe: `turno-${TB}`, documentoRaizId: `turno-${TB}` }, null)
      nivel0 = [MODIFICA({ intencion_fuentes: intencion })]
      generado = `${textoDerivado.replace(SESION_2, SESION_2_NUEVA)}\n\n${RESUMEN}`
      await enviar(INSTRUCCION, { id: DERIVADO, texto: textoDerivado })
      return { derivado: registro.some((l) => l.includes('[PLANEACION_AJUSTE] borrador derivado')), politica: politica(), busca: busca() }
    }
    const linajeConserva = await porLinaje(['conservar'])
    const linajeAgrega = await porLinaje(['agregar'])
    verificar(linajeConserva.derivado && /explicita=no/.test(linajeConserva.politica) && !linajeConserva.busca && linajeAgrega.derivado && /explicita=si/.test(linajeAgrega.politica) && linajeAgrega.busca && v1Intacta(),
      `7f. Borrador derivado (linaje): conservar no busca; agregar sí (${linajeConserva.derivado ? linajeConserva.politica.replace('[FUENTES_POLITICA] ', '') : 'sin ruta de linaje'})`)

    // Sin documento activo: la solicitud LIBRE de modificar una planeación guardada
    // la interpreta el mismo Nivel0 (una sola llamada), con la versión vigente
    // resuelta por el servidor como documento activo.
    const LIBRE = `En la planeación Exploradores del sistema solar, cambia la sesión 2 para que construyan maquetas del sistema solar en equipos. Conserva el propósito y las fuentes oficiales.`
    const PROPOSITO = 'Que las niñas y los niños ubiquen la Tierra en el sistema solar y expliquen el día y la noche.'
    async function sinActivo(o: Record<string, unknown>) {
      sembrarVersion1()
      planeacionActiva = null
      nivel0 = [clasif(o)]
      generado = `${BASE.replace(SESION_2, SESION_2_NUEVA)}\n\n${RESUMEN}`
      const r = await enviar(LIBRE, null)
      const clasificaciones = llamadas.filter((c) => !c.stream)
      const ajustes = ((planeacionActiva as { ajustes?: { versionBase?: number; planeacionId?: string }[] } | null)?.ajustes ?? [])
      return { r, politica: politica(), busca: busca(), nivel0: clasificaciones.length, generaciones: llamadas.filter((c) => c.stream).length, describeVersion: clasificaciones.some((c) => JSON.stringify(c.system).includes('DOCUMENTO ACTIVO') && JSON.stringify(c.system).includes('PLANEACIÓN DIDÁCTICA')), ajustes, decidio: registro.find((l) => l.includes('solicitud sin documento activo')) ?? '-', calidad: extraerCalidad(turnos[turnos.length - 1]?.texto_crudo ?? '').calidad?.fuentes ?? null }
    }
    const libre = await sinActivo({ intencion_principal: 'editar_documento_activo', relacion_documento_activo: 'modifica', intencion_fuentes: ['conservar'] })
    verificar(libre.nivel0 === 1 && libre.generaciones === 1 && libre.describeVersion && /decidió modifica/.test(libre.decidio) && /explicita=no/.test(libre.politica) && !libre.busca && libre.calidad === null,
      `7h. Sin documento activo: la solicitud libre pasa por el MISMO Nivel0 (1 clasificación + 1 generación, con la versión vigente como documento activo); «conservar» no busca (${libre.politica.replace('[FUENTES_POLITICA] ', '')})`)
    verificar(libre.ajustes.length === 1 && libre.ajustes[0].versionBase === 1 && libre.ajustes[0].planeacionId === PL && !!libre.r.guardado?.texto.includes(SESION_2_NUEVA) && !!libre.r.guardado?.texto.includes(PROPOSITO) && v1Intacta(),
      '7i. El borrador de ajuste queda registrado (versión base 1, su planeación), cambia la sesión 2, conserva el propósito pedido y la versión 1 publicada sigue intacta')
    const libreAgrega = await sinActivo({ intencion_principal: 'editar_documento_activo', relacion_documento_activo: 'modifica', intencion_fuentes: ['conservar', 'agregar'] })
    const libreVerifica = await sinActivo({ intencion_principal: 'planeacion_generar', accion_planeacion_generar: 'ajustar', nivel_ejecucion: 4, intencion_fuentes: ['verificar'] })
    verificar(/explicita=si/.test(libreAgrega.politica) && libreAgrega.busca && libreAgrega.ajustes.length === 1 && /explicita=si/.test(libreVerifica.politica) && libreVerifica.busca && libreVerifica.ajustes.length === 1,
      '7j. Sin documento activo: agregar o verificar fuentes habilita la búsqueda (también si Nivel0 lo expresa como ajuste de planeación)')
    const noModifica = await sinActivo({ intencion_principal: 'conversacion_general', relacion_documento_activo: 'consulta' })
    verificar(noModifica.nivel0 === 1 && /conversacion_general \(sin ajuste\)/.test(noModifica.decidio) && noModifica.ajustes.length === 0 && !registro.some((l) => l.includes('[PLANEACION_AJUSTE] ajuste de la versión')) && v1Intacta(),
      '7k. Si Nivel0 no lo interpreta como modificación, no hay ajuste ni registro: decide la interpretación, no el verbo')

    // Operaciones deterministas protegidas: aprobar el ajuste y descargar la planeación siguen sin IA.
    await sinActivo({ intencion_principal: 'editar_documento_activo', relacion_documento_activo: 'modifica', intencion_fuentes: ['conservar'] })
    nivel0 = []
    await enviar('Apruébala', null)
    const aprobacionSinIA = llamadas.length === 0 && tablasPlaneacion.planeacion_versiones.some((v) => v.numero === 2 && String(v.contenido).includes(SESION_2_NUEVA))
    sembrarVersion1()
    const descarga = await enviar('Dame en PDF la planeación Exploradores del sistema solar', null)
    // Pedido inequívoco de archivo: se atiende antes de Nivel0 (el doble no modela su grupo; basta que no llame a la IA ni ajuste).
    const descargaSinIA = llamadas.length === 0 && !registro.some((l) => l.includes('[PLANEACION_AJUSTE]')) && !descarga.guardado?.texto.includes(SESION_2_NUEVA)
    verificar(aprobacionSinIA && descargaSinIA && porIdentidadLlamadas === 2, `7l. Sin llamadas nuevas: aprobar y descargar siguen sin IA; un ajuste que ya pasaba por Nivel0 conserva sus 2 llamadas (aprobación=${aprobacionSinIA} descarga=${descargaSinIA} identidad=${porIdentidadLlamadas})`)

    // ---------- 8. Continuidad tras publicar: consultar, descargar y modificar la versión 2 ----------
    // Un archivo descargable es una representación de su documento canónico: la
    // entrega del Word de la versión 2 nunca sustituye a la versión 2 como referente.
    const SESION_3 = 'Simulamos la rotación de la Tierra con una lámpara y un globo terráqueo.'
    const SESION_3_NUEVA = 'Representamos la rotación de la Tierra con un teatro de sombras por equipos.'
    sembrarVersion1()
    nivel0 = [MODIFICA({ intencion_fuentes: ['conservar'] })]
    generado = `${BASE.replace(SESION_2, SESION_2_NUEVA)}\n\n${RESUMEN}`
    await enviar(INSTRUCCION, { id: 'contexto-version-1', texto: vista })
    nivel0 = []
    const v1AntesDeAprobar = JSON.stringify(tablasPlaneacion.planeacion_versiones[0])
    const publicacion = await enviar('Apruébala', null)
    const v2Fila = tablasPlaneacion.planeacion_versiones.find((v) => v.numero === 2)!
    const idPublicacion = publicacion.guardado!.id.slice(CONV.length + 1)
    const P = { id: idPublicacion, texto: String(publicacion.guardado!.contenido.contenidoDocumento ?? '') }
    const v2Intacta = () => tablasPlaneacion.planeacion_versiones.length === 2 && tablasPlaneacion.planeaciones[0].version === 2 && String(v2Fila.contenido).includes(SESION_2_NUEVA) && v1Intacta2()
    const v1Original = JSON.stringify(tablasPlaneacion.planeacion_versiones[0])
    const v1Intacta2 = () => JSON.stringify(tablasPlaneacion.planeacion_versiones[0]) === v1Original
    verificar(!!v2Fila && P.texto === String(v2Fila.contenido) && (publicacion.guardado!.contenido.planeacionVersion as { versionId?: string } | undefined)?.versionId === v2Fila.id,
      '8a. Publicación de la versión 2: su mensaje lleva el texto canónico y el vínculo de la 0007')
    // Motor documental (etapa 3): aprobar un ajuste entrega Word y PDF de la versión NUEVA, como la primera aprobación.
    const tarjetasV2 = [...publicacion.crudo.matchAll(/\[\[DOCUMENTO_ARCHIVO:([^\]]+)\]\]/g)].map((m) => JSON.parse(Buffer.from(m[1], 'base64').toString('utf-8')) as { tipo: string; tipoDocumento?: string; archivoId?: string })
    const docxV2 = subidos.length ? await (await (await import('jszip')).default.loadAsync(subidos[subidos.length - 1])).file('word/document.xml')?.async('string') ?? '' : ''
    verificar(tarjetasV2.map((t) => t.tipo).join() === 'word,pdf' && tarjetasV2.every((t) => t.tipoDocumento === 'planeacion') && !!v2Fila.documento_word_archivo_id && !!v2Fila.documento_pdf_archivo_id
      && v2Fila.documento_word_archivo_id !== v2Fila.documento_pdf_archivo_id && tarjetasV2[0].archivoId === v2Fila.documento_word_archivo_id && docxV2.includes(SESION_2_NUEVA.slice(0, 30)) && !/No pude preparar/.test(publicacion.crudo) && llamadas.filter((c) => c.stream).length === 0,
      '8a2. Aprobar la versión 2 entrega su Word y su PDF (de SU snapshot: la sesión 2 nueva), ligados a ella, sin IA')
    verificar(JSON.stringify(tablasPlaneacion.planeacion_versiones[0]) === v1AntesDeAprobar, '8a3. La versión 1 y sus archivos quedan intactos (idéntica a antes de aprobar la 2)')
    nivel0 = [clasif({ intencion_principal: 'conversacion_general', relacion_documento_activo: 'consulta' })]
    generado = 'La sesión 2 se desarrolla en equipos con dos misiones.'
    await enviar('Desglósame la sesión 2 sin modificar la planeación.', P)
    verificar(registro.some((l) => l.includes('[PLANEACION_CONSULTA] consulta sobre la versión 2')) && v2Intacta(), '8b. Consultar la versión 2: sobre su texto canónico, sin escrituras')
    // Word ya ligado a la versión (archivo reutilizado; el generado sigue el mismo contrato).
    const ARCH_V2 = '00000000-0000-4000-8000-0000000000f7'
    archivosVersion[ARCH_V2] = String(v2Fila.id)
    v2Fila.documento_word_archivo_id = ARCH_V2
    nivel0 = [ENTREGA_WORD]
    const descargaV2 = await enviar('Entrégame la planeación actualizada en Word.', P)
    const idDescarga = descargaV2.guardado!.id.slice(CONV.length + 1)
    verificar(descargaV2.crudo.includes(`[[DERIVADO_DE:${P.id}]]`) && descargaV2.guardado!.contenido.documentoOrigenId === P.id && !('contenidoDocumento' in descargaV2.guardado!.contenido) && llamadas.filter((c) => c.stream).length === 0 && v2Intacta(),
      '8c. Descargar el Word de la versión 2: el archivo se declara DERIVADO de su documento (documentoOrigenId + [[DERIVADO_DE]]), sin redacción de IA ni versión nueva')
    const ARCH_PDF = '00000000-0000-4000-8000-0000000000f8'
    archivosVersion[ARCH_PDF] = String(v2Fila.id)
    v2Fila.documento_pdf_archivo_id = ARCH_PDF
    nivel0 = [clasif({ intencion_principal: 'entregar_documento_activo', nivel_ejecucion: 1, requiere_ia: false, relacion_documento_activo: 'entrega', formato_documento_activo: 'pdf' })]
    const pdfV2 = await enviar('Ahora dámela en PDF.', P)
    verificar(pdfV2.crudo.includes(`[[DERIVADO_DE:${P.id}]]`) && pdfV2.guardado?.contenido.documentoOrigenId === P.id && llamadas.filter((c) => c.stream).length === 0, '8c2. El PDF de la versión 2 sigue el MISMO contrato que el Word (derivado del documento, sin IA)')
    const modificarSesion3 = async (referente: { id: string; texto: string } | null) => {
      nivel0 = [MODIFICA({ intencion_fuentes: ['conservar'] })]
      generado = `${String(v2Fila.contenido).replace(SESION_3, SESION_3_NUEVA)}\n\n${RESUMEN}`
      const r = await enviar('Modifica únicamente la sesión 3 para que sea más creativa. Conserva intactas las demás sesiones y las fuentes oficiales.', referente)
      const ajustes = ((planeacionActiva as { ajustes?: { versionBase?: number }[] } | null)?.ajustes ?? [])
      return { r, sobreV2: registro.some((l) => l.includes('[PLANEACION_AJUSTE]') && l.includes('versión 2')) && ajustes.some((a) => a.versionBase === 2), sinDocumento: r.crudo.includes('No encuentro el contenido de ese documento'), via: registro.find((l) => l.includes('tarjeta de archivo como referente')) ?? '-' }
    }
    const tras = await modificarSesion3(P)
    verificar(tras.sobreV2 && !tras.sinDocumento && !!tras.r.guardado?.texto.includes(SESION_3_NUEVA) && v2Intacta(), '8d. Modificar tras la descarga (el documento activo sigue siendo la versión 2): borrador de ajuste sobre la versión 2; la versión publicada queda intacta')
    const contaminado = await modificarSesion3({ id: idDescarga, texto: 'Aquí está el Word de la versión 2.' })
    verificar(contaminado.sobreV2 && !contaminado.sinDocumento && /via=origen/.test(contaminado.via), `8e. Cliente contaminado (envía la tarjeta del Word como referente): se recupera la versión 2 por el origen declarado del archivo (${contaminado.via})`)
    // Descarga anterior a esta corrección (21:36): sin documentoOrigenId; su archivo está registrado para la versión 2.
    const LEGADO = 'turno-00000000-0000-4000-8000-0000000000e2'
    const marcadorArchivo = (archivoId: string) => `[[DOCUMENTO_ARCHIVO:${Buffer.from(JSON.stringify({ tipo: 'word', nombre: 'PLANEACION.docx', url: 'https://prueba/a.docx', archivoId, tipoDocumento: 'planeacion' }), 'utf-8').toString('base64')}]]`
    const tarjetaLegada = (id: string, archivoId: string) => {
      const creado = ahora()
      turnos.push({ id: id.slice(6), estado: 'completed', texto_crudo: `Aquí está el Word de la versión 2.\n${marcadorArchivo(archivoId)}`, creado_en: creado, mensaje_usuario_id: null, mensaje_asistente_id: `${CONV}:${id}` })
      mensajes.push({ id: `${CONV}:${id}`, rol: 'asistente', texto: 'Aquí está el Word de la versión 2.', contenido: { archivo: { tipo: 'word', archivoId } }, creado_en: creado })
    }
    archivosVersion[ARCH_V2] = String(v2Fila.id)
    tarjetaLegada(LEGADO, ARCH_V2)
    const legado = await modificarSesion3({ id: LEGADO, texto: 'Aquí está el Word de la versión 2.' })
    verificar(legado.sobreV2 && !legado.sinDocumento && /via=version/.test(legado.via), `8f. Descarga anterior sin vínculo: se recupera la versión 2 por el registro del servidor de su archivo y el vínculo canónico de la 0007 (${legado.via})`)
    const SIN = 'turno-00000000-0000-4000-8000-0000000000e3'
    tarjetaLegada(SIN, 'arch-desconocido')
    nivel0 = [clasif({ intencion_principal: 'conversacion_general' })]
    generado = 'Claro.'
    const sinDoc = await enviar('¿Qué me recomiendas para la sesión 3?', { id: SIN, texto: 'Aquí está el Word de la versión 2.' })
    verificar(registro.some((l) => l.includes('sin documento canónico verificable')) && !sinDoc.crudo.includes('No encuentro el contenido') && !registro.some((l) => l.startsWith('[NIVEL0] relacion_documento=')),
      '8g. Tarjeta sin documento verificable: el turno sigue SIN documento activo (nunca la tarjeta como documento ni una asociación falsa)')
    // Otro documento activo y la planeación pedida por nombre: el archivo no se asocia al activo.
    documentoDelServidor('turno-00000000-0000-4000-8000-0000000000a8', ACT, {}, null)
    nivel0 = [clasif({ intencion_principal: 'entregar_documento_activo', nivel_ejecucion: 1, requiere_ia: false, relacion_documento_activo: 'entrega', formato_documento_activo: 'word', documento_referido: { tipo: 'planeacion', nombre: 'Exploradores del sistema solar', ordinal: null, origen: 'guardada' } })]
    const porNombre = await enviar('Dame en Word la planeación Exploradores del sistema solar.', { id: 'turno-00000000-0000-4000-8000-0000000000a8', texto: ACT })
    verificar(registro.some((l) => l.includes('[ARCHIVO_VERSION] representación de la versión: sin asociar')) && !porNombre.crudo.includes('[[DERIVADO_DE:') && !('documentoOrigenId' in (porNombre.guardado?.contenido ?? {})),
      '8h. Descarga por nombre con OTRO documento activo: el Word de la versión no se declara derivado del activo (sin asociaciones falsas)')

    // Contrato de la adaptación: conserva las intenciones del docente; el enrutamiento lo recalcula el servidor.
    const { clasificacionAjustePlaneacion } = await import('../lib/clasificadorNivel0')
    const deNivel0 = JSON.parse(MODIFICA({ intencion_fuentes: ['conservar'], requiere_consulta_oficial: true, solicita_documento: true, perfil_contenido: { tipos: ['planeacion'], riesgo: 'medio' }, documento_referido: { tipo: 'planeacion', nombre: 'X', ordinal: null, origen: 'guardada' }, version_objetivo: 'anterior', formato_documento_activo: 'pdf', consulta_normativa: true, alcance_edicion: { cambios: [] } }))
    const adaptada = clasificacionAjustePlaneacion(deNivel0)
    const sinNivel0 = clasificacionAjustePlaneacion()
    const conFalla = clasificacionAjustePlaneacion({ ...deNivel0, fallo_tecnico: true })
    verificar(JSON.stringify(adaptada.intencion_fuentes) === '["conservar"]' && adaptada.requiere_consulta_oficial && adaptada.solicita_documento === true && adaptada.perfil_contenido?.riesgo === 'medio'
      && adaptada.intencion_principal === 'planeacion_generar' && adaptada.accion_planeacion_generar === 'ajustar' && adaptada.documento_referido === null && adaptada.version_objetivo === null && adaptada.formato_documento_activo === null && adaptada.consulta_normativa === false && adaptada.alcance_edicion === null && adaptada.relacion_documento_activo === null
      && sinNivel0.intencion_fuentes === undefined && conFalla.intencion_fuentes === undefined,
      '7g. Adaptación: conserva fuentes, consulta oficial, perfil y solicitud de documento; recalcula intención, documento referido, versión, formato, normativa y alcance; sin Nivel0 (o con falla técnica), la regla de respaldo de siempre')
  }

  cerrarBase()
  console.info(`\n${total - fallos}/${total} verificaciones correctas`)
  if (fallos) { console.info(`${fallos} prueba(s) fallaron.`); process.exit(1) }
  console.info('Todas las pruebas pasaron.')
  process.exit(0)
})().catch((e) => { cerrarBase(); console.info(String(e?.stack ?? e)); process.exit(1) })
