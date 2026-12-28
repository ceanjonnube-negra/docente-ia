// scripts/verificar-presentaciones.ts
//
// Motor de Presentación Inteligente (MPI-1B), sin red ni IA: contrato y
// validación estricta, identidad, integración del marcador [[PRESENTACION]]
// con el protocolo del Chat (stream, mensajeDeRespuesta, turnos duraderos,
// historial del modelo), recuperación por identidad y render accesible con
// respaldo textual.
//   npx tsx scripts/verificar-presentaciones.ts

import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { prerenderToNodeStream } from 'react-dom/static'
import type { SupabaseClient } from '@supabase/supabase-js'
import { LIMITES_PRESENTACION, PATRON_ID_PRESENTACION, presentacionesActivas, crearIdPresentacion, type Presentacion } from '../lib/presentacion/contrato'
import { neutralizarMarcadorPresentacion } from '../lib/presentacion/filtroModelo'
import { presentacionAsistenciaHoy, presentacionAsistenciaPeriodo, presentacionResultadosAlumno, presentacionResultadosGrupo } from '../lib/presentacion/academicas'
import { calcularPorcentajeAsistencia } from '../lib/motorContexto'
import type { AsistenciaPeriodo } from '../lib/asistencia/asistenciaPeriodo'
import type { ConcentradoGrupo, InscripcionEnHistorialAlumno } from '../lib/seguimiento/historialGrupo'
import BarrasPresentacion from '../components/Asistente/presentacion/BarrasPresentacion'
import DistribucionPresentacion from '../components/Asistente/presentacion/DistribucionPresentacion'
import { leerPresentaciones, validarPresentacion } from '../lib/presentacion/validar'
import { crearPresentacionDeDatosInternos, crearPresentacionDelModelo, emitirPresentaciones } from '../lib/presentacion/emision'

// Cliente de servicio simulado: registra los snapshots que el servidor guarda al emitir.
function servicioFalso(fallar = false) {
  const registrados: Record<string, unknown>[] = []
  const sb = { from: (tabla: string) => ({ upsert: async (filas: Record<string, unknown>[], opciones: Record<string, unknown>) => {
    registrados.push(...filas.map((f) => ({ ...f, tabla, opciones })))
    return { error: fallar ? { message: 'fallo simulado' } : null }
  } }) } as unknown as SupabaseClient
  return { sb, registrados }
}
const PROPIETARIO = { docenteId: 'd0000000-0000-4000-8000-000000000001', conversacionId: 'ca000000-0000-4000-8000-000000000001' }
import { FiltroMarcadorPresentacion } from '../lib/presentacion/filtroModelo'
import { idsPresentacionEnTexto, referenciaCompacta } from '../lib/presentacion/referencia'
import { buscarPresentacion } from '../lib/presentacion/recuperacion'
import { extraerMarcadorTurno, extraerPresentaciones, marcadorFuentesConfirmadas, marcadorPresentaciones, marcadorTurno, mensajeDeRespuesta, sinTextoFinalParcial } from '../lib/asistente/textoFinalChat'
import { conTurnoDuradero, type DependenciasTurno } from '../lib/chat/turnosChat'
import type { FuenteConfirmada } from '../lib/asistente/fuentesConfirmadas'
import TablaPresentacion from '../components/Asistente/presentacion/TablaPresentacion'
import BloquePresentacion from '../components/Asistente/presentacion/BloquePresentacion'

let fallos = 0
function verificar(condicion: boolean, nombre: string) {
  if (condicion) console.log(`✓ ${nombre}`)
  else { fallos++; console.log(`✗ ${nombre}`) }
}
const b64 = (s: string) => Buffer.from(s, 'utf8').toString('base64')
const clonar = <T>(v: T): T => JSON.parse(JSON.stringify(v))

const ID = 'pres_' + 'a'.repeat(32)
const FUENTE: FuenteConfirmada = { tipo: 'incidencias_alumno', grupoId: 'a1000000-0000-4000-8000-000000000001', alumnoId: 'b1000000-0000-4000-8000-000000000001', nombre: 'Ana', incidencias: ['c1000000-0000-4000-8000-000000000001'], consultadoEn: '2026-12-19T10:00:00.000Z' }
function tabla(extra: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    v: 1, id: ID, tipo: 'tabla', procedencia: { clase: 'contenido_generado' },
    contenido: { titulo: 'Comparación de estrategias', descripcion: 'Tres estrategias de lectura comparadas por duración y nivel.' },
    datos: {
      columnas: [{ clave: 'estrategia', etiqueta: 'Estrategia', tipo: 'texto' }, { clave: 'minutos', etiqueta: 'Minutos', tipo: 'numero' }, { clave: 'nivel', etiqueta: 'Nivel', tipo: 'nivel' }],
      filas: [
        { clave: 'f1', celdas: ['Lectura en voz alta', 20, 'logrado'] },
        { clave: 'f2', celdas: ['Lectura compartida', 35, 'destacado'] },
        { clave: 'f3', celdas: ['Lectura & análisis', null, null] },
      ],
    },
    ...extra,
  }
}
type Fuentes = { tipo: string }[]
const motivo = (v: unknown, fuentes?: Fuentes) => { const r = validarPresentacion(v, { fuentes }); return r.ok ? 'ok' : r.motivo }
const rechaza = (v: unknown, fragmento: string, fuentes?: Fuentes) => motivo(v, fuentes).includes(fragmento)
const INTERNA: Fuentes = [{ tipo: 'asistencia' }]
const OFICIAL: Fuentes = [{ tipo: 'referencia_oficial' }]
const interna = (extra: Record<string, unknown> = {}) => tabla({ procedencia: { clase: 'datos_internos', herramienta: 'consultar_asistencia_grupo', ...extra } })

async function main() {
  // ============================================================
  // 1. Contrato y validación estricta
  // ============================================================
  {
    const r = validarPresentacion(tabla())
    verificar(r.ok && r.valor.tipo === 'tabla' && r.valor.datos.filas.length === 3, '1a. Una tabla válida pasa la validación')
    const id = crearIdPresentacion()
    verificar(PATRON_ID_PRESENTACION.test(id) && id !== crearIdPresentacion(), '1b. Identidad: pres_ + 32 hex, única por presentación')
    verificar(rechaza(tabla({ v: 2 }), 'versión') && rechaza(tabla({ tipo: 'grafica' }), 'tipo') && rechaza(tabla({ id: 'pres_x' }), 'id'), '1c. Versión, tipo o id desconocidos se rechazan')
    verificar(rechaza(tabla({ extra: 1 }), 'clave no permitida') && rechaza(JSON.parse(JSON.stringify(tabla()).replace('"tipo":"tabla"', '"tipo":"tabla","__proto__":{"x":1}')), 'clave no permitida'), '1d. Claves desconocidas (también __proto__) se rechazan')
    const conCelda = (celda: unknown, col = 0) => { const t = tabla(); (t.datos as { filas: { celdas: unknown[] }[] }).filas[0].celdas[col] = celda; return t }
    verificar(rechaza(conCelda('<b>hola</b>'), 'HTML') && rechaza(conCelda('<img src=x onerror=alert(1)>'), 'HTML') && rechaza(conCelda('<svg onload=x>'), 'HTML'), '1e. HTML o SVG en cualquier texto se rechaza')
    verificar(['https://sep.gob.mx', 'ver www.sep.gob.mx', 'javascript:alert(1)', 'data:text/html,x', 'consulta sep.gob.mx/plan'].every((u) => rechaza(conCelda(u), 'URL')), '1f. URLs, dominios y esquemas peligrosos se rechazan')
    verificar(rechaza(conCelda('a\u0000b'), 'control') && rechaza(conCelda('a‮b'), 'control') && rechaza(conCelda('ver [[TURNO:x]]'), 'marcador'), '1g. Caracteres de control, bidi y marcadores internos se rechazan')
    verificar(rechaza(conCelda('veinte', 1), 'número') && rechaza(conCelda('excelente', 2), 'valor no permitido') && rechaza(conCelda(Infinity, 1), 'número'), '1h. Cada celda respeta el tipo de su columna')
    const t = tabla(); (t.datos as { columnas: unknown[] }).columnas.push({ clave: 'pct', etiqueta: '%', tipo: 'porcentaje' })
    ;(t.datos as { filas: { celdas: unknown[] }[] }).filas.forEach((f, i) => f.celdas.push(i === 0 ? 120 : 50))
    verificar(rechaza(t, 'porcentaje') && rechaza(conCelda(1), 'no es texto'), '1i. Porcentaje fuera de 0–100 y texto con número se rechazan')
    const corta = tabla(); (corta.datos as { filas: { celdas: unknown[] }[] }).filas[1].celdas.pop()
    verificar(rechaza(corta, 'elementos'), '1j. Una fila con celdas de menos se rechaza')
    const filas = Array.from({ length: LIMITES_PRESENTACION.tabla.filas + 1 }, (_, i) => ({ clave: `f${i}`, celdas: ['x', 1, null] }))
    verificar(rechaza(tabla({ datos: { ...(tabla().datos as object), filas } }), 'elementos'), '1k. Más filas que el límite se rechaza')
    const dup = tabla(); (dup.datos as { filas: { clave: string }[] }).filas[1].clave = 'f1'
    verificar(rechaza(dup, 'repetidas'), '1l. Claves de fila repetidas se rechazan')
    verificar(rechaza(tabla({ contenido: { titulo: 'x'.repeat(121), descripcion: 'd' } }), 'excede') && rechaza(tabla({ contenido: { titulo: 'T', descripcion: '  ' } }), 'vacío'), '1m. Títulos demasiado largos o descripción vacía se rechazan')
    let anidado: unknown = 'x'; for (let i = 0; i < 12; i++) anidado = { a: anidado }
    verificar(rechaza(tabla({ datos: anidado }), 'profundidad'), '1n. Profundidad excesiva se rechaza antes de recorrer el tipo')
    const grande = tabla(); (grande.datos as { filas: { celdas: unknown[] }[] }).filas.forEach((f) => { f.celdas[0] = 'á'.repeat(200) })
    const enorme = { ...grande, datos: { ...(grande.datos as object), filas: Array.from({ length: 60 }, (_, i) => ({ clave: `f${i}`, celdas: ['ñ'.repeat(200), 1, null] })) } }
    verificar(rechaza(enorme, 'bytes'), '1o. Una presentación de más de 24 KB se rechaza')
    verificar(rechaza(tabla({ vista: { orden: { columna: 'inexistente', direccion: 'asc' } } }), 'columna inexistente') && rechaza(tabla({ vista: { colores: ['#f00'] } }), 'clave no permitida'), '1p. La vista solo admite configuración cerrada y coherente con los datos')
    verificar(motivo(interna()) === 'ok' && motivo(interna({ fuentes: [0] }), INTERNA) === 'ok',
      '1q. Datos internos confirmados (asistencia, evaluación) son válidos sin fuente oficial externa; su fuente interna es opcional')
    verificar(rechaza(interna({ fuentes: [0] }), 'no corresponde', OFICIAL) && rechaza(interna({ fuentes: [1] }), 'sin fuente confirmada', INTERNA) && rechaza(tabla({ procedencia: { clase: 'datos_internos' } }), 'herramienta') && rechaza(interna({ herramienta: 'inventada' }), 'herramienta'),
      '1r. Datos internos: herramienta del servidor de una lista cerrada; solo referencian fuentes internas existentes')
    verificar(motivo(tabla({ procedencia: { clase: 'fuente_oficial', fuentes: [0] } }), OFICIAL) === 'ok' && rechaza(tabla({ procedencia: { clase: 'fuente_oficial' } }), 'fuentes') && rechaza(tabla({ procedencia: { clase: 'fuente_oficial', fuentes: [0] } }), 'no corresponde', INTERNA),
      '1s. Fuente oficial: exige al menos una fuente oficial verificada del mismo mensaje')
    verificar(motivo(tabla({ procedencia: { clase: 'ejemplo_didactico' } })) === 'ok' && rechaza(tabla({ procedencia: { clase: 'contenido_generado', herramienta: 'consultar_apoyo' } }), 'clave no permitida') && rechaza(tabla({ procedencia: { clase: 'datos_reales' } }), 'clase') && rechaza(tabla({ procedencia: undefined }), 'procedencia'),
      '1t. Contenido generado y ejemplo didáctico no pueden declarar herramienta ni fuentes; clase desconocida se rechaza')
    const valida = validarPresentacion(tabla())
    let mutable = true
    try { (valida as { valor: { datos: { filas: { celdas: unknown[] }[] } } }).valor.datos.filas[0].celdas[1] = 99 } catch { mutable = false }
    verificar(!mutable, '1u. Los datos validados quedan congelados: la vista no puede modificarlos')
    const cinco = Array.from({ length: 5 }, (_, i) => tabla({ id: `pres_${String(i).repeat(32)}` }))
    const lectura = leerPresentaciones([...cinco.slice(0, 2), tabla({ id: `pres_${'0'.repeat(32)}` }), { basura: true }, ...cinco.slice(2)])
    verificar(lectura.validas.length === 2 && lectura.descartadas.length === 5 && lectura.descartadas.some((d) => d.motivo === 'id repetido') && lectura.descartadas.some((d) => d.motivo.includes('por mensaje')),
      '1v. Por mensaje: máximo 4, ids únicos; las inválidas se descartan sin afectar a las válidas')
    verificar(leerPresentaciones('no lista').validas.length === 0 && leerPresentaciones(undefined).descartadas.length === 0, '1w. Un valor que no es lista nunca lanza')
  }

  // ============================================================
  // 2. Marcador [[PRESENTACION]] en el protocolo del Chat
  // ============================================================
  {
    const p = validarPresentacion(tabla())
    const pres = p.ok ? [p.valor] : []
    const TEXTO = 'Aquí tienes la comparación de las tres estrategias.'
    const crudo = `${TEXTO}${marcadorFuentesConfirmadas([FUENTE])}${marcadorPresentaciones(pres)}`
    const m = mensajeDeRespuesta(crudo)
    verificar(m?.texto === TEXTO && m.presentaciones?.length === 1 && m.presentaciones[0].id === ID, '2a. mensajeDeRespuesta: texto limpio y presentación validada')
    const invalida = clonar(pres[0]) as unknown as Record<string, unknown>; (invalida.contenido as { titulo: string }).titulo = '<script>x</script>'
    const mi = mensajeDeRespuesta(`${TEXTO}${marcadorPresentaciones([invalida as unknown as Presentacion])}`)
    verificar(mi?.texto === TEXTO && !mi.presentaciones, '2b. Presentación inválida: el mensaje conserva su texto (no queda null) y no trae visual')
    const desconocida = mensajeDeRespuesta(`${TEXTO}\n\n[[PRESENTACION:${b64(JSON.stringify([{ v: 9, tipo: 'holograma' }]))}]]`)
    verificar(desconocida?.texto === TEXTO && !desconocida.presentaciones, '2c. Versión o tipo desconocidos: solo texto')
    const corrupto = mensajeDeRespuesta(`${TEXTO}\n\n[[PRESENTACION:%%%no-base64]]`)
    verificar(corrupto?.texto?.startsWith(TEXTO) === true && !corrupto.presentaciones && !/PRESENTACION/.test(corrupto.texto), '2d. Base64 o JSON corrupto: solo texto, sin marcador visible')
    const cortado = `${TEXTO}\n\n[[PRESENTACION:${b64(JSON.stringify(pres)).slice(0, 80)}`
    const mc = mensajeDeRespuesta(cortado)
    verificar(mc?.texto === TEXTO && !mc.presentaciones && sinTextoFinalParcial(cortado) === TEXTO, '2e. Marcador incompleto (stream cortado): texto intacto, nada visible')
    verificar(['[[PRES', '[[PRESENTACION', '[[PRESENTACION:QUJD'].every((x) => sinTextoFinalParcial(`${TEXTO}${x}`).trimEnd() === TEXTO), '2f. Streaming: ni un fragmento del marcador se ve')
    const conTurno = `${cortado}${marcadorTurno({ estado: 'completado', requestId: 'r1' })}`
    const ext = extraerPresentaciones(conTurno)
    verificar(extraerMarcadorTurno(ext.texto).turno?.requestId === 'r1', '2g. Un marcador de presentación cortado nunca se come el cierre [[TURNO]] posterior')
    const enorme = `${TEXTO}\n\n[[PRESENTACION:${'A'.repeat(LIMITES_PRESENTACION.caracteresMarcador + 4)}]]`
    const me = mensajeDeRespuesta(enorme)
    verificar(me?.texto === TEXTO && !me.presentaciones, '2h. Marcador excesivo: se descarta sin decodificar; el texto queda')
    const doble = mensajeDeRespuesta(`${TEXTO}${marcadorPresentaciones(pres)}${marcadorPresentaciones(pres)}`)
    verificar(doble?.texto === TEXTO && !doble.presentaciones, '2i. Dos marcadores en un mensaje: ninguno se interpreta y ninguno se ve')
    const real = validarPresentacion(interna({ fuentes: [0] }), { fuentes: [FUENTE] })
    const sinFuente = mensajeDeRespuesta(`${TEXTO}${marcadorPresentaciones(real.ok ? [real.valor] : [])}`)
    const conFuente = mensajeDeRespuesta(`${TEXTO}${marcadorFuentesConfirmadas([FUENTE])}${marcadorPresentaciones(real.ok ? [real.valor] : [])}`)
    verificar(real.ok && !sinFuente?.presentaciones && conFuente?.presentaciones?.length === 1, '2j. Una referencia a fuente solo vale con la fuente confirmada del mismo mensaje')
    const unicode = Array.from({ length: 40 }, (_, i) => ({ clave: `f${i}`, celdas: [`Niño ${i} — evaluación «ñ» 📘`, i, 'en_proceso'] }))
    const u = validarPresentacion(tabla({ datos: { ...(tabla().datos as object), filas: unicode } }))
    const vuelta = u.ok ? mensajeDeRespuesta(`${TEXTO}${marcadorPresentaciones([u.valor])}`) : null
    verificar(!!vuelta?.presentaciones && JSON.stringify(vuelta.presentaciones[0]) === JSON.stringify(u.ok && u.valor), '2k. Ida y vuelta exacta con acentos y emojis (base64 por tramos)')
    verificar(mensajeDeRespuesta(`${TEXTO}${marcadorFuentesConfirmadas([FUENTE])}`)?.presentaciones === undefined && mensajeDeRespuesta(TEXTO)?.texto === TEXTO, '2l. Respuestas sin presentación: idénticas a hoy')
  }

  // ============================================================
  // 3. Emisión y persistencia en el servidor (preparadas, inactivas)
  // ============================================================
  {
    const entrada = { tipo: 'tabla' as const, contenido: { titulo: 'Asistencia', descripcion: 'Faltas por alumno.' }, datos: { columnas: [{ clave: 'a', etiqueta: 'Alumno', tipo: 'texto' as const }], filas: [{ clave: 'f', celdas: ['Ana'] }] } }
    const c = crearPresentacionDeDatosInternos('consultar_asistencia_grupo', entrada, [])
    verificar(c.ok && PATRON_ID_PRESENTACION.test(c.valor.id) && c.valor.procedencia.clase === 'datos_internos', '3a. El servidor asigna identidad y procedencia interna (sin fuente oficial)')
    const fingida = crearPresentacionDelModelo({ ...entrada, procedencia: { clase: 'datos_internos', herramienta: 'consultar_asistencia_grupo' } } as typeof entrada, 'contenido_generado', [])
    verificar(fingida.ok && fingida.valor.procedencia.clase === 'contenido_generado', '3b. Un bloque del modelo nunca obtiene procedencia interna aunque la declare')
    const lista = c.ok ? [c.valor] : []
    const E2E_URL = 'https://wxmnnielzngutntdpect.supabase.co'
    verificar(await emitirPresentaciones(servicioFalso().sb, PROPIETARIO, lista, []) === '' && !presentacionesActivas({}) && !presentacionesActivas({ VERCEL_ENV: 'development' })
      && presentacionesActivas({ VERCEL_ENV: 'preview', NEXT_PUBLIC_SUPABASE_URL: E2E_URL }) && presentacionesActivas({ VERCEL_ENV: 'production' })
      && !presentacionesActivas({ VERCEL_ENV: 'production', MPI_PRESENTACIONES: '0' }) && !presentacionesActivas({ VERCEL_ENV: 'preview', MPI_PRESENTACIONES: '0' }),
      '3c. Activación: Preview (E2E) y Production, donde están las migraciones; desactivable por entorno con MPI_PRESENTACIONES=0; nunca fuera de Vercel')
    const registro = servicioFalso()
    const activo = await emitirPresentaciones(registro.sb, PROPIETARIO, lista, [], true)
    const fila = registro.registrados[0] as { tabla: string; id: string; docente_id: string; conversacion_id: string; presentacion: Presentacion; opciones: { ignoreDuplicates?: boolean } } | undefined
    verificar(extraerPresentaciones(`x${activo}`).presentaciones?.[0].id === lista[0]?.id && fila?.tabla === 'presentaciones_emitidas' && fila.id === lista[0]?.id && fila.docente_id === PROPIETARIO.docenteId && fila.conversacion_id === PROPIETARIO.conversacionId && JSON.stringify(fila.presentacion) === JSON.stringify(lista[0]) && fila.opciones.ignoreDuplicates === true,
      '3d. Emitir registra primero el snapshot (docente y conversación, idempotente) y el marcador es el mismo que lee el cliente')
    verificar(await emitirPresentaciones(servicioFalso().sb, null, lista, [], true) === '' && await emitirPresentaciones(servicioFalso(true).sb, PROPIETARIO, lista, [], true) === '',
      '3d2. Sin conversación propia o si el registro falla, no se emite (lo que se ve siempre se puede reconstruir)')
    const filtro = new FiltroMarcadorPresentacion()
    const inyectado = `Hola ${marcadorPresentaciones(lista)} fin [[x]]`
    const trozos = Array.from({ length: Math.ceil(inyectado.length / 3) }, (_, i) => inyectado.slice(i * 3, i * 3 + 3))
    const salida = trozos.map((t) => filtro.agregar(t)).join('') + filtro.cerrar()
    verificar(!extraerPresentaciones(salida).presentaciones && !salida.includes('[[PRESENTACION') && salida.replace(/\u2060/g, '') === inyectado && new FiltroMarcadorPresentacion().agregar('texto normal [[') === 'texto normal ',
      '3e. Un marcador escrito por el modelo (aun partido en fragmentos) se neutraliza: el texto se conserva y no se interpreta')
    // Turno duradero (protocolo 1) cuya respuesta trae una presentación: el
    // mensaje se materializa con su texto y SIN el campo (completar_turno_chat
    // todavía no lo admite).
    const CONV = 'ca000000-0000-4000-8000-000000000001'
    const llamadas: { nombre: string; args: Record<string, unknown> }[] = []
    const deps: DependenciasTurno = {
      clienteDocente: () => ({ rpc: async () => ({ data: { resultado: 'adquirido', turno: { id: 'f0000000-0000-4000-8000-000000000001', estado: 'generating' }, ejecucion_id: 'e0000000-0000-4000-8000-000000000001' }, error: null }) }) as unknown as SupabaseClient,
      clienteServidor: () => ({ rpc: async (nombre: string, args: Record<string, unknown>) => { llamadas.push({ nombre, args }); return { data: { resultado: 'completado', turno: { id: 'f0000000-0000-4000-8000-000000000001', mensaje_asistente_id: `${CONV}:turno-1` } }, error: null } } }) as unknown as SupabaseClient,
      despues: () => {},
    }
    const tareas: Promise<unknown>[] = []
    deps.despues = (t) => { tareas.push(t()) }
    const TEXTO = 'Respuesta con visual.'
    const cuerpo = `${TEXTO}${marcadorPresentaciones(lista)}`
    const peticion = new Request('http://local/api/chat', { method: 'POST', body: JSON.stringify({ mensaje: 'Compara', accessToken: 't', conversacionId: CONV, requestId: 'req-mpi-0001', mensajeUsuarioId: `${CONV}:msg-1`, protocoloTurno: 1 }) })
    const r = await conTurnoDuradero(peticion, async () => new Response(cuerpo), deps)
    const recibido = await r.text()
    await Promise.all(tareas)
    const completar = llamadas.find((l) => l.nombre === 'completar_turno_chat')?.args
    verificar(completar?.p_materializar === true && completar.p_texto_final === TEXTO && completar.p_contenido === null && String(completar.p_texto_crudo).includes('[[PRESENTACION:'),
      '3f. Turno duradero: se guarda el texto; ni las presentaciones del texto ni ningún campo nuevo se envían a completar_turno_chat')
    verificar(extraerMarcadorTurno(recibido).turno?.estado === 'completado', '3g. El turno se cierra completado (la presentación no lo interrumpe)')
  }

  // ============================================================
  // 4. Contexto: referencia compacta y recuperación por identidad
  // ============================================================
  {
    const p = validarPresentacion(tabla())
    const lista = p.ok ? [p.valor] : []
    const ref = referenciaCompacta(lista)
    verificar(ref.includes('tabla «Comparación de estrategias»') && ref.includes(ID) && !ref.includes('Lectura compartida') && ref.length < 160, '4a. Historial: referencia compacta (tipo, título, id), nunca el JSON')
    verificar(referenciaCompacta(lista) === ref && referenciaCompacta(undefined) === '' && referenciaCompacta([{ basura: 1 }]) === '', '4b. Referencia estable y vacía si no hay presentaciones válidas')
    verificar(idsPresentacionEnTexto(`a ${ref} b ${ID}`).join() === ID, '4c. Ids citados en un texto, sin duplicados')
    const otra = validarPresentacion(tabla({ id: 'pres_' + 'b'.repeat(32) }))
    const contenidos = [{ presentaciones: lista }, { presentaciones: otra.ok ? [otra.valor] : [] }, null, { presentaciones: [{ v: 1, id: ID, tipo: 'tabla' }] }]
    verificar((buscarPresentacion(contenidos, ID)?.datos as { filas: unknown[] } | undefined)?.filas.length === 3 && buscarPresentacion(contenidos, 'pres_' + 'c'.repeat(32)) === null && buscarPresentacion(contenidos, 'x') === null,
      '4d. Recuperación exacta por id; inexistente o mal formado: null')
    verificar(buscarPresentacion([{ presentaciones: lista }, { presentaciones: lista }], ID) === null, '4e. Ambigüedad (mismo id en dos mensajes): no se adivina')
  }

  // ============================================================
  // 5. Render accesible y respaldo
  // ============================================================
  {
    const p = validarPresentacion(tabla({ vista: { orden: { columna: 'minutos', direccion: 'desc' } } }))
    if (!p.ok || p.valor.tipo !== 'tabla') throw new Error('fixture')
    const html = renderToStaticMarkup(createElement(TablaPresentacion, { presentacion: p.valor }))
    const orden = ['Lectura compartida', 'Lectura en voz alta', 'Lectura &amp; análisis'].map((t) => html.indexOf(t))
    verificar(html.includes('<table') && html.includes('<caption class="sr-only">Comparación de estrategias</caption>') && html.includes('scope="col"') && html.includes('scope="row"') && html.includes('aria-sort="descending"'),
      '5a. Tabla real: título accesible, encabezados con alcance y orden anunciado')
    verificar((html.match(/min-h-11 min-w-11/g) ?? []).length === 3, '5h. Cada control de orden mide al menos 44 × 44 px')
    verificar(orden.every((i) => i > 0) && orden[0] < orden[1] && orden[1] < orden[2], '5b. Orden inicial de la vista aplicado; «sin dato» al final')
    verificar(html.includes('aria-label="Sin dato">—') && !html.includes('<script'), '5c. Celdas sin dato como «—»; texto siempre escapado')
    const prerender = async (el: ReturnType<typeof createElement>) => {
      const { prelude } = await prerenderToNodeStream(el)
      let s = ''
      for await (const t of prelude) s += t
      return s
    }
    const bloque = await prerender(createElement(BloquePresentacion, { presentaciones: [p.valor], fuentes: [] }))
    verificar(bloque.includes('<figure') && bloque.includes('data-tema="claro"') && bloque.includes('Elaborado por el asistente') && bloque.includes('<table') && bloque.includes('class="sr-only">Tres estrategias'),
      '5d. BloquePresentacion: figura con título, origen explícito, descripción accesible y renderizador del registro')
    const invalido = await prerender(createElement(BloquePresentacion, { presentaciones: [tabla({ v: 7 })], fuentes: [] }))
    verificar(!invalido.includes('<figure') && invalido.includes('la respuesta en texto está completa'), '5e. Bloque inválido: aviso sobrio, sin datos crudos')
    const vacio = await prerender(createElement(BloquePresentacion, { presentaciones: [], fuentes: [] }))
    verificar(vacio === '', '5f. Sin presentaciones: no dibuja nada')
    const oscuro = await prerender(createElement(BloquePresentacion, { presentaciones: [p.valor], fuentes: [], tema: 'oscuro' }))
    verificar(oscuro.includes('data-tema="oscuro"'), '5g. Tema explícito (claro, oscuro o del sistema) por tokens propios')
    const pi = validarPresentacion(interna())
    const etiquetaInterna = pi.ok ? await prerender(createElement(BloquePresentacion, { presentaciones: [pi.valor], fuentes: [] })) : ''
    verificar(etiquetaInterna.includes('Datos de tu grupo'), '5i. La procedencia se muestra explícita (datos internos, fuente oficial, generado o ejemplo)')
  }

  // ============================================================
  // 6. Persistencia canónica: el cliente nunca escribe presentaciones
  // ============================================================
  {
    process.env.NEXT_PUBLIC_SUPABASE_URL ??= 'http://supabase.invalid'
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY ??= 'clave-ficticia'
    const { mensajeAFilaRemota } = await import('../lib/asistente/persistencia')
    const p = validarPresentacion(tabla())
    const mensaje = { id: 'm1', rol: 'asistente' as const, texto: 'Respuesta', creadoEn: 1, fuentesConfirmadas: [FUENTE], presentaciones: p.ok ? [p.valor] : [] }
    const fila = mensajeAFilaRemota('ca000000-0000-4000-8000-000000000001', 'd0000000-0000-4000-8000-000000000001', mensaje)
    verificar(!('presentaciones' in fila.contenido) && JSON.stringify(fila.contenido.presentacionesRef) === JSON.stringify([ID]) && fila.texto === 'Respuesta' && Array.isArray(fila.contenido.fuentesConfirmadas), '6a. La fila que sube el cliente lleva solo las identidades (nunca el contenido) y conserva texto y fuentes')
    const leida = mensajeAFilaRemota('ca000000-0000-4000-8000-000000000001', 'd0000000-0000-4000-8000-000000000001', { id: 'm2', rol: 'asistente' as const, texto: 'R', creadoEn: 1, presentacionesRef: [ID] })
    verificar(JSON.stringify(leida.contenido.presentacionesRef) === JSON.stringify([ID]), '6c. Un mensaje leído del servidor conserva sus referencias al resincronizarse')
    verificar(mensaje.presentaciones.length === 1, '6b. La copia local conserva la presentación para reconstruir la interfaz')
  }

  // ============================================================
  // 7. Representaciones académicas (mismos datos de la herramienta)
  // ============================================================
  const FUENTE_ASISTENCIA = [{ tipo: 'asistencia' }]
  const valida = (n: ReturnType<typeof presentacionAsistenciaHoy>, herramienta: 'consultar_asistencia_grupo' | 'consultar_resultados_grupo' | 'consultar_resultados_alumno' = 'consultar_asistencia_grupo') =>
    n ? crearPresentacionDeDatosInternos(herramienta, n, FUENTE_ASISTENCIA, 0) : null
  {
    const periodo = { tipo: 'mes' as const, desde: '2026-11-01', hasta: '2026-11-30', etiqueta: 'noviembre' }
    const alumno = (nombre: string, faltas: number, retardos: number, dias: number) => ({ alumnoId: nombre, inscripcionId: nombre, nombre, presentes: dias - faltas - retardos, faltas, retardos, justificadas: 0, dias, vigencia: 'activo' as const, bajaRegistrada: null, esperados: 10 })
    const d: AsistenciaPeriodo = { periodo: periodo as AsistenciaPeriodo['periodo'], alumnos: [alumno('Luis', 0, 1, 10), alumno('Ana', 3, 0, 10), alumno('Sofía', 0, 0, 0), alumno('Beto', 1, 0, 8)], fechasConRegistro: Array.from({ length: 10 }, (_, i) => `2026-11-${String(i + 2).padStart(2, '0')}`), cobertura: 'parcial', alumnosIncompletos: 2, diasHabiles: 19, ultimoRegistro: '2026-11-13', porDia: null }
    const consulta = { categoria: null, nivel: 'completo' as const, ranking: false }
    const n = presentacionAsistenciaPeriodo(d, consulta)
    const r = valida(n)
    const datos = r?.ok && r.valor.tipo === 'barras' ? r.valor.datos : null
    verificar(!!datos && datos.categorias.map((c) => c.etiqueta).join() === 'Ana,Beto,Luis,Sofía' && datos.categorias[0].valores[0] === 3 && datos.categorias[2].valores[0] === 0 && datos.categorias[3].valores.every((v) => v === null),
      '7a. Asistencia del periodo: barras por alumno con sus cifras exactas; cero faltas es 0 y sin registro es null (al final)')
    verificar(!!datos && datos.categorias[3].nota === 'Sin registros en el periodo' && datos.categorias[1].nota === 'Registro en 8 de 10 días' && datos.indicadores?.find((i) => i.clave === 'dias')?.detalle === 'de 19 días hábiles del periodo' && datos.indicadores?.find((i) => i.clave === 'faltas')?.valor === 4,
      '7b. Cobertura explícita: días con registro sobre hábiles, registros incompletos por alumno y totales directos')
    verificar(!!datos && !!datos.notas?.some((x) => x.includes('incompletos')) && !!datos.notas?.some((x) => x.includes('no equivale a cero')), '7c. Notas de criterio y de cobertura parcial')
    verificar(presentacionAsistenciaPeriodo(d, { ...consulta, nivel: 'cantidad' }) === null && presentacionAsistenciaPeriodo(d, { categoria: 'total', nivel: null, ranking: false }) === null
      && presentacionAsistenciaPeriodo({ ...d, cobertura: 'sin_registros' }, consulta) === null && presentacionAsistenciaPeriodo(d, { categoria: 'faltas', nivel: 'nombres', ranking: false }) === null
      && presentacionAsistenciaPeriodo(d, { categoria: 'faltas', nivel: 'nombres', ranking: true }) !== null,
      '7d. Sin visual para una cifra, el total, una lista de nombres o sin registros; con visual para «quién faltó más»')
    const hoy = { presentes: ['A', 'B', 'C'], retardos: ['D'], faltas: ['E'], sinRegistrarHoy: ['F'] }
    const h = valida(presentacionAsistenciaHoy(hoy, 'completo', null))
    const pct = h?.ok && h.valor.tipo === 'barras' ? h.valor.datos.indicadores?.find((i) => i.clave === 'asistencia') : undefined
    verificar(!!pct && pct.valor === Math.round(calcularPorcentajeAsistencia({ presentes: 3, retardos: 1, faltas: 1, sinRegistrar: 1, total: 6 }) * 10) / 10 && pct.detalle?.includes('incluidos 1 sin registro') === true,
      '7e. Asistencia de hoy: el mismo porcentaje oficial del texto, con su denominador explícito')
    verificar(presentacionAsistenciaHoy(hoy, 'cantidad', 'faltas') === null && presentacionAsistenciaHoy({ presentes: [], retardos: [], faltas: [], sinRegistrarHoy: ['A', 'B'] }, 'completo', null) === null,
      '7f. Hoy: sin visual para una cifra ni cuando todavía no hay registros')
  }
  {
    const niveles = (destacado: number, logrado: number, en_proceso: number, requiere_apoyo: number, no_evaluado: number) => ({ destacado, logrado, en_proceso, requiere_apoyo, no_evaluado })
    const proyecto = (nombre: string) => ({ nombre, periodo: { nombre: '1er trimestre' }, camposFormativos: [], campoFormativo: null, periodoEvaluacionId: null })
    const c = {
      proyectos: [
        { proyecto: proyecto('Cuentos'), distribucion: niveles(2, 3, 1, 1, 1), alumnosConResultados: 2, sinRegistro: 1, indicadoresRequierenApoyo: 1 },
        { proyecto: proyecto('Huerto'), distribucion: niveles(0, 0, 0, 0, 0), alumnosConResultados: 0, sinRegistro: 3, indicadoresRequierenApoyo: 0 },
      ],
      alumnos: [
        { inscripcion: { nombre: 'Ana', estatus: 'activo' }, proyectos: [{ estado: 'con_resultados', distribucion: niveles(2, 1, 0, 0, 1) }], sinRegistro: 1 },
        { inscripcion: { nombre: 'Luis', estatus: 'activo' }, proyectos: [{ estado: 'con_resultados', distribucion: niveles(0, 2, 1, 1, 0) }], sinRegistro: 1 },
        { inscripcion: { nombre: 'Sofía', estatus: 'activo' }, proyectos: [{ estado: 'sin_registro' }], sinRegistro: 2 },
      ],
      distribucion: niveles(2, 3, 1, 1, 1), indicadoresRequierenApoyo: 1, alumnosConIndicadoresEnApoyo: 1,
    } as unknown as ConcentradoGrupo
    const g = valida(presentacionResultadosGrupo(c, '3° A', ' del 1er trimestre'), 'consultar_resultados_grupo')
    const dg = g?.ok && g.valor.tipo === 'distribucion' ? g.valor.datos : null
    verificar(!!dg && dg.dimension === 'Proyecto' && dg.filas[0].conteos?.logrado === 3 && dg.filas[1].conteos === null && dg.total?.no_evaluado === 1 && dg.indicadores?.find((i) => i.clave === 'apoyo')?.valor === 1,
      '7g. Resultados del grupo: distribución por proyecto con los conteos confirmados; proyecto sin resultados = sin registro (no ceros)')
    const uno = valida(presentacionResultadosGrupo({ ...c, proyectos: [c.proyectos[0]] } as ConcentradoGrupo, null, ''), 'consultar_resultados_grupo')
    const du = uno?.ok && uno.valor.tipo === 'distribucion' ? uno.valor.datos : null
    verificar(!!du && du.dimension === 'Alumno' && du.filas.length === 3 && du.filas[2].conteos === null && du.filas[2].detalle === 'Sin registro en el proyecto', '7h. Un solo proyecto: distribución por alumno; sin registro explícito')
    verificar(presentacionResultadosGrupo({ ...c, proyectos: [] } as unknown as ConcentradoGrupo, null, '') === null, '7i. Sin proyectos confirmados: solo texto')
    const ins = { periodos: [{ periodo: null, proyectos: [
      { estado: 'con_resultados', proyecto: proyecto('Cuentos'), distribucion: niveles(1, 2, 0, 1, 0) },
      { estado: 'con_resultados', proyecto: proyecto('Lectura'), distribucion: niveles(0, 1, 2, 0, 1) },
      { estado: 'sin_registro', proyecto: proyecto('Huerto') },
    ] }] } as unknown as InscripcionEnHistorialAlumno
    const a = valida(presentacionResultadosAlumno('Ana', ins, {}, ''), 'consultar_resultados_alumno')
    const da = a?.ok && a.valor.tipo === 'distribucion' ? a.valor.datos : null
    verificar(!!da && da.total?.logrado === 3 && da.total?.requiere_apoyo === 1 && da.filas[2].conteos === null && da.indicadores?.[0].detalle === '1 sin registro', '7j. Resultados del alumno: total = suma directa de sus proyectos; proyecto sin registro suyo, explícito')
    verificar(presentacionResultadosAlumno('Ana', { periodos: [{ periodo: null, proyectos: [{ estado: 'sin_registro', proyecto: proyecto('Huerto') }] }] } as unknown as InscripcionEnHistorialAlumno, {}, '') === null && presentacionResultadosAlumno('Ana', null, {}, '') === null,
      '7k. Alumno sin resultados confirmados: solo texto')
    verificar(!!g?.ok && g.valor.procedencia.clase === 'datos_internos' && (g.valor.procedencia as { herramienta: string }).herramienta === 'consultar_resultados_grupo', '7l. Procedencia interna fijada por el servidor con la herramienta que leyó los datos')

    // Alumnos activos y de baja con resultados históricos: misma semántica en texto, contexto y gráfica.
    {
      const { textoResultadosGrupo, contextoOrientacionGrupo } = await import('../lib/seguimiento/consultaHistorial')
      const conBaja = { ...c, proyectos: [c.proyectos[0]], alumnos: [...(c as unknown as { alumnos: unknown[] }).alumnos, { inscripcion: { nombre: 'Beto', estatus: 'baja' }, proyectos: [{ estado: 'con_resultados', distribucion: niveles(1, 0, 0, 0, 0) }], sinRegistro: 0, apoyo: [] }].map((a) => ({ apoyo: [], ...(a as object) })) } as unknown as ConcentradoGrupo
      const esperado = '3 alumnos activos y 1 con baja que conserva resultados confirmados'
      const texto = textoResultadosGrupo(conBaja, '4° B', '')
      const contexto = contextoOrientacionGrupo(conBaja, '4° B', '')
      const r = valida(presentacionResultadosGrupo(conBaja, '4° B', ''), 'consultar_resultados_grupo')
      const dg = r?.ok && r.valor.tipo === 'distribucion' ? r.valor.datos : null
      const ind = dg?.indicadores?.find((i) => i.clave === 'alumnos')
      verificar(texto.includes(esperado) && contexto.includes(esperado) && !!r?.ok && r.valor.contenido.descripcion.includes(esperado) && ind?.valor === 4 && ind.detalle === '3 activos · 1 con baja',
        '7o. Activos y bajas con resultados históricos: el texto, el contexto del modelo y la gráfica comparten la misma distinción')
      verificar(!!dg && dg.filas.find((f) => f.etiqueta === 'Beto')?.detalle === 'Baja · resultados históricos' && JSON.stringify(dg.total) === JSON.stringify(c.distribucion),
        '7p. La baja conserva sus resultados (fila marcada como histórica) y los totales de indicadores no cambian')
    }

    // Render: barras y distribución
    const barras = valida(presentacionAsistenciaPeriodo({ periodo: { tipo: 'mes', desde: '2026-11-01', hasta: '2026-11-30', etiqueta: 'noviembre' } as AsistenciaPeriodo['periodo'], alumnos: Array.from({ length: 14 }, (_, i) => ({ alumnoId: `x${i}`, inscripcionId: `x${i}`, nombre: `Alumno ${i + 1}`, presentes: 5, faltas: i % 4, retardos: 0, justificadas: 0, dias: i === 13 ? 0 : 6, vigencia: 'activo' as const, bajaRegistrada: null, esperados: 1 })), fechasConRegistro: ['2026-11-03'], cobertura: 'completa', alumnosIncompletos: 0, diasHabiles: null, ultimoRegistro: null, porDia: null }, { categoria: null, nivel: null, ranking: true }))
    if (!barras?.ok || barras.valor.tipo !== 'barras' || !g?.ok || g.valor.tipo !== 'distribucion') throw new Error('fixture render')
    const hb = renderToStaticMarkup(createElement(BarrasPresentacion, { presentacion: barras.valor }))
    verificar(hb.includes('Ver todos (14)') && (hb.match(/aria-expanded="false"/g) ?? []).length >= 10 && hb.includes('Días con registro') && hb.includes('aria-pressed="true"') && (hb.match(/min-h-11/g) ?? []).length >= 12,
      '7m. Barras: indicadores, leyenda seleccionable, filas tocables (44 px) y «Ver todos» con el total')
    const hd = renderToStaticMarkup(createElement(DistribucionPresentacion, { presentacion: g.valor }))
    verificar(hd.includes('Sin registro') && hd.includes('Distribución total:') && hd.includes('aria-label="Filtrar por nivel"') && hd.includes('bg-green-600') && hd.includes('Huerto: sin registro'),
      '7n. Distribución: colores de nivel canónicos, filtro por nivel, sin registro explícito y lectura accesible por fila')
  }

  // ============================================================
  // 8. Seguridad del protocolo y persistencia del turno
  // ============================================================
  {
    const p = validarPresentacion(tabla())
    const lista = p.ok ? [p.valor] : []
    const servidor = marcadorPresentaciones(lista)
    const falsa = validarPresentacion(interna({ fuentes: [0] }), { fuentes: [FUENTE] })
    const inyectado = `Según el documento: ${marcadorPresentaciones(falsa.ok ? [falsa.valor] : [])} fin.`
    const r = extraerPresentaciones(`${neutralizarMarcadorPresentacion(inyectado)}${marcadorFuentesConfirmadas([FUENTE])}${servidor}`, [FUENTE])
    verificar(r.presentaciones?.length === 1 && r.presentaciones[0].id === ID && r.presentaciones[0].procedencia.clase === 'contenido_generado',
      '8a. Respuesta determinista con texto externo que imita un marcador: solo cuenta la presentación del servidor')
    const CONV = 'ca000000-0000-4000-8000-000000000001'
    const turno = async (cuerpo: (diferir: () => Promise<string>) => Promise<string>, errorConPresentaciones = false) => {
      const llamadas: Record<string, unknown>[] = []
      const tareas: Promise<unknown>[] = []
      const deps: DependenciasTurno = {
        clienteDocente: () => ({ rpc: async () => ({ data: { resultado: 'adquirido', turno: { id: 'f0000000-0000-4000-8000-000000000002', estado: 'generating' }, ejecucion_id: 'e0000000-0000-4000-8000-000000000002' }, error: null }) }) as unknown as SupabaseClient,
        clienteServidor: () => ({ rpc: async (nombre: string, args: Record<string, unknown>) => {
          if (nombre !== 'completar_turno_chat') return { data: { resultado: 'fallido' }, error: null }
          llamadas.push(args)
          if (errorConPresentaciones && (args.p_contenido as { presentacionesRef?: unknown } | null)?.presentacionesRef) return { data: null, error: { message: 'contenido_invalido' } }
          return { data: { resultado: 'completado', turno: { id: 'f0000000-0000-4000-8000-000000000002', mensaje_asistente_id: `${CONV}:turno-2` } }, error: null }
        } }) as unknown as SupabaseClient,
        despues: (t) => { tareas.push(t()) },
      }
      const peticion = new Request('http://local/api/chat', { method: 'POST', body: JSON.stringify({ mensaje: 'Asistencia', accessToken: 't', conversacionId: CONV, requestId: `req-mpi-${Math.random().toString(36).slice(2, 10)}`, mensajeUsuarioId: `${CONV}:msg-2`, protocoloTurno: 1 }) })
      const respuesta = await conTurnoDuradero(peticion, async () => new Response(await cuerpo(() => emitirPresentaciones(servicioFalso().sb, PROPIETARIO, lista, [], true))), deps)
      const texto = await respuesta.text()
      await Promise.all(tareas)
      return { llamadas, texto }
    }
    const entorno = { VERCEL_ENV: process.env.VERCEL_ENV, URL: process.env.NEXT_PUBLIC_SUPABASE_URL }
    process.env.VERCEL_ENV = 'preview'
    process.env.NEXT_PUBLIC_SUPABASE_URL = 'https://wxmnnielzngutntdpect.supabase.co'
    const ok = await turno(async (diferir) => `Asistencia del grupo.${await diferir()}`)
    verificar(JSON.stringify((ok.llamadas[0]?.p_contenido as { presentacionesRef?: string[] } | null)?.presentacionesRef) === JSON.stringify([ID]) && !JSON.stringify(ok.llamadas[0]?.p_contenido).includes('"datos"') && ok.llamadas[0]?.p_texto_final === 'Asistencia del grupo.',
      '8b. Activas: el turno guarda el mensaje con la identidad de la presentación que el servidor registró (nunca sus datos)')
    const injertada = await turno(async () => `Asistencia del grupo.${marcadorPresentaciones(lista)}`)
    verificar(injertada.llamadas[0]?.p_contenido === null && injertada.llamadas[0]?.p_texto_final === 'Asistencia del grupo.', '8c. Un marcador presente en el texto pero no emitido por el servidor nunca se guarda')
    const rechazo = await turno(async (diferir) => `Asistencia del grupo.${await diferir()}`, true)
    verificar(rechazo.llamadas.length === 2 && rechazo.llamadas[1].p_contenido === null && rechazo.llamadas[1].p_texto_final === 'Asistencia del grupo.' && extraerMarcadorTurno(rechazo.texto).turno?.estado === 'completado',
      '8d. Si la base rechaza el visual, el turno se guarda con su texto (sin presentaciones) y se cierra completado')
    for (const [k, v] of [['VERCEL_ENV', entorno.VERCEL_ENV], ['NEXT_PUBLIC_SUPABASE_URL', entorno.URL]] as const) {
      if (v === undefined) delete process.env[k]
      else process.env[k] = v
    }
  }

  console.log('')
  if (fallos > 0) { console.error(`${fallos} prueba(s) fallaron.`); process.exit(1) }
  console.log('Todas las pruebas pasaron.')
  process.exit(0)
}

main().catch((e) => { console.error(e); process.exit(1) })
