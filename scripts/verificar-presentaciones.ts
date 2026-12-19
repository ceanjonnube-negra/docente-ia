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
import { LIMITES_PRESENTACION, PATRON_ID_PRESENTACION, PRESENTACIONES_ACTIVAS, crearIdPresentacion, type Presentacion } from '../lib/presentacion/contrato'
import { leerPresentaciones, validarPresentacion } from '../lib/presentacion/validar'
import { crearPresentacionDeDatosInternos, crearPresentacionDelModelo, marcadorPresentacionesDelTurno } from '../lib/presentacion/emision'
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
    verificar(PRESENTACIONES_ACTIVAS === false && marcadorPresentacionesDelTurno(lista, []) === '', '3c. Emisión deshabilitada hasta MPI-1C: el servidor no emite el marcador')
    const activo = marcadorPresentacionesDelTurno(lista, [], true)
    verificar(extraerPresentaciones(`x${activo}`).presentaciones?.[0].id === lista[0]?.id, '3d. Con la emisión activa, el marcador es el mismo que lee el cliente')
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
    verificar(buscarPresentacion(contenidos, ID)?.datos.filas.length === 3 && buscarPresentacion(contenidos, 'pres_' + 'c'.repeat(32)) === null && buscarPresentacion(contenidos, 'x') === null,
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
    verificar(!('presentaciones' in fila.contenido) && fila.texto === 'Respuesta' && Array.isArray(fila.contenido.fuentesConfirmadas), '6a. La fila que sube el cliente excluye las presentaciones y conserva texto y fuentes')
    verificar(mensaje.presentaciones.length === 1, '6b. La copia local conserva la presentación para reconstruir la interfaz')
  }

  console.log('')
  if (fallos > 0) { console.error(`${fallos} prueba(s) fallaron.`); process.exit(1) }
  console.log('Todas las pruebas pasaron.')
  process.exit(0)
}

main().catch((e) => { console.error(e); process.exit(1) })
