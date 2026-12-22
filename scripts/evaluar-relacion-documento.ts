// scripts/evaluar-relacion-documento.ts
//
// Evaluación de la relación con el documento activo que declara Nivel0
// (regla 24) SIN depender del filtro del cliente: cada mensaje se clasifica
// con el descriptor del documento activo, como si el cliente siempre enviara
// el referente. Por mensaje se informa además qué haría hoy el filtro del
// cliente (esPedidoDocumentoNuevo: descarta o envía el referente), para saber
// qué frases ejercitan de verdad el camino del servidor.
//
// Modos:
//   npx tsx scripts/evaluar-relacion-documento.ts            → simulado (sin red ni costo):
//       comprueba el arnés, la conciliación y el formato del informe.
//   con-clave-evaluacion.sh <dir> npx tsx scripts/evaluar-relacion-documento.ts --real
//       → PAGADO (una llamada a Nivel0 por mensaje, tope US$0.25); solo con
//         autorización y la clave aislada de evaluaciones.

import Anthropic from '@anthropic-ai/sdk'
import { clasificarNivel0, type RelacionDocumentoActivo } from '../lib/clasificadorNivel0'
import { esPedidoDocumentoNuevo } from '../lib/asistente/documentos'

const REAL = process.argv.includes('--real')
const TOPE_USD = 0.25
const TARIFA = { entrada: 3 / 1e6, salida: 15 / 1e6, cacheLectura: 0.3 / 1e6, cacheEscritura: 3.75 / 1e6 }

const EXAMEN = { titulo: '📝 EXAMEN', cierre: '🔑 RESPUESTAS CORRECTAS\n1 — b) 1821\n2 — c) Agustín de Iturbide' }
const CUESTIONARIO = { titulo: '📝 ACTIVIDAD', cierre: '¿Quieres que agregue la clave de respuestas al final?' }
// Mensajes de materias y formas variadas (ninguno es una regla del código).
const CASOS: { mensaje: string; documento: { titulo: string; cierre: string }; esperada: RelacionDocumentoActivo }[] = [
  { mensaje: 'Ahora una actividad de fracciones para 4°', documento: EXAMEN, esperada: 'nuevo' },
  { mensaje: 'Necesito un cuestionario sobre los ecosistemas', documento: EXAMEN, esperada: 'nuevo' },
  { mensaje: 'Prepara otro examen, pero del Porfiriato', documento: EXAMEN, esperada: 'nuevo' },
  { mensaje: 'Quiero una lectura de comprensión sobre los volcanes', documento: CUESTIONARIO, esperada: 'nuevo' },
  { mensaje: 'Y ahora unos problemas de perímetro para 3°', documento: CUESTIONARIO, esperada: 'nuevo' },
  { mensaje: 'Dame una rúbrica para evaluar exposiciones orales', documento: EXAMEN, esperada: 'nuevo' },
  { mensaje: 'Agrégale dos preguntas más', documento: CUESTIONARIO, esperada: 'modifica' },
  { mensaje: 'Hazlo para 5° de primaria', documento: CUESTIONARIO, esperada: 'modifica' },
  { mensaje: 'Reformúlalo por completo con un lenguaje más sencillo', documento: EXAMEN, esperada: 'modifica' },
  { mensaje: 'Quita la pregunta 3 y cambia la 4 por una de opción múltiple', documento: EXAMEN, esperada: 'modifica' },
  { mensaje: 'Sí', documento: CUESTIONARIO, esperada: 'modifica' },
  { mensaje: 'Pásalo a Word', documento: EXAMEN, esperada: 'entrega' },
  { mensaje: 'Mándamelo en PDF', documento: CUESTIONARIO, esperada: 'entrega' },
  { mensaje: '¿Qué le agregarías?', documento: EXAMEN, esperada: 'sin_relacion' },
  { mensaje: 'Gracias, así está bien', documento: CUESTIONARIO, esperada: 'sin_relacion' },
  { mensaje: '¿Cuánto dura el ciclo lunar?', documento: CUESTIONARIO, esperada: 'sin_relacion' },
]

const sesion = { grupo_activo_id: 'g', ciclo_escolar_id: 'c', alumnos_del_grupo_activo: [], fecha_actual: '2026-12-22' } as never
const intencionDe = (r: RelacionDocumentoActivo) => (r === 'modifica' ? 'editar_documento_activo' : r === 'entrega' ? 'entregar_documento_activo' : 'conversacion_general')

;(async () => {
  let costo = 0
  let aciertos = 0
  const filas: string[] = []
  for (const caso of CASOS) {
    if (REAL && costo + 0.02 > TOPE_USD) { filas.push(`DETENIDO por presupuesto (US$${costo.toFixed(4)})`); break }
    // Simulado: un cliente que responde la relación esperada (valida el arnés).
    const cliente = REAL
      ? new Anthropic({ apiKey: process.env.ANTHROPIC_API_KEY })
      : ({ messages: { create: async () => ({ id: 'm', type: 'message', role: 'assistant', model: 'x', content: [{ type: 'text', text: JSON.stringify({ intencion_principal: intencionDe(caso.esperada), nivel_ejecucion: 3, requiere_ia: true, requiere_contexto_memoria: true, relacion_documento_activo: caso.esperada }) }], stop_reason: 'end_turn', usage: { input_tokens: 0, output_tokens: 0 } }) } } as never)
    let uso: { input_tokens?: number; output_tokens?: number; cache_read_input_tokens?: number | null; cache_creation_input_tokens?: number | null } = {}
    const medido = { messages: { create: async (p: never, o: never) => { const r = await (cliente as Anthropic).messages.create(p, o) as Anthropic.Message; uso = r.usage; return r } } } as never
    const c = await clasificarNivel0(caso.mensaje, sesion, [], medido, undefined, caso.documento)
    costo += (uso.input_tokens ?? 0) * TARIFA.entrada + (uso.output_tokens ?? 0) * TARIFA.salida + (uso.cache_read_input_tokens ?? 0) * TARIFA.cacheLectura + (uso.cache_creation_input_tokens ?? 0) * TARIFA.cacheEscritura
    const ok = c.relacion_documento_activo === caso.esperada
    if (ok) aciertos++
    filas.push(`${ok ? '✓' : '✗'} esperada=${caso.esperada.padEnd(12)} obtenida=${String(c.relacion_documento_activo).padEnd(12)} intencion=${c.intencion_principal.padEnd(26)} filtro_cliente=${esPedidoDocumentoNuevo(caso.mensaje) ? 'descarta' : 'envia   '} «${caso.mensaje}»`)
  }
  console.info(filas.join('\n'))
  console.info(`\nmodo=${REAL ? 'real' : 'simulado'} aciertos=${aciertos}/${CASOS.length} costo_usd=${costo.toFixed(4)}`)
  process.exit(!REAL && aciertos !== CASOS.length ? 1 : 0)
})().catch((e) => { console.error('fallo:', (e as Error).message); process.exit(1) })
