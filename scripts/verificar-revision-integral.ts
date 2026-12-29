// scripts/verificar-revision-integral.ts
//
// Contrato de la revisión conceptual INTEGRAL (REVISION_INTEGRAL), sin IA:
// cliente simulado. Cubre cobertura, respuestas incompletas, IDs duplicados,
// omisiones, presupuesto adaptativo, timeout, correcciones inválidas, política
// de severidad y confianza, conservación exacta de las unidades correctas,
// caché de la rúbrica, modelo configurable, tarifas y el modo anterior intacto.
// Reproduce además salidas REALES de Sonnet 5.6 de la evaluación congelada del
// 28-dic (scripts/fixtures/calidad/revision-integral-2026-12-28) convertidas al
// contrato integral (confianza «alta» supuesta: la evaluación no la pedía).
//
// Uso: npx tsx scripts/verificar-revision-integral.ts

import { readFileSync } from 'node:fs'
import { createHash } from 'node:crypto'
import { coberturaIntegral, estadoDeRevision, instruccionesRevisionIntegral, lineasTrazaIntegral, instruccionesRevisionSemantica, lineaRevisionSemantica, revisionSemanticaLocalizada } from '../lib/chat/edicionParcial'
import { zonasDeReactivos } from '../lib/verificacion/reactivos'
import { datosNuevosSinRespaldo, MODELO_REVISION_INTEGRAL, modeloRevisionIntegral, revisionIntegralActiva } from '../lib/verificacion/verificador'
import { costoEstimadoUsd, modeloConTarifa } from '../lib/asistente/telemetriaUso'

let fallos = 0
const verificar = (ok: boolean, nombre: string) => { console.info(`${ok ? '✓' : '✗'} ${nombre}`); if (!ok) fallos++ }
const DIR = 'scripts/fixtures/calidad/revision-integral-2026-12-28'
const material = (f: string) => readFileSync(`${DIR}/materiales/${f}`, 'utf8')

type Params = { model: string; system: unknown; messages: { content: string }[]; output_config: { format: { schema: { properties: Record<string, unknown> } } } }
// Cliente simulado: responde con una función de la solicitud (o lanza).
const simulado = (responder: (p: Params) => unknown, extra: { stop?: string; lanzar?: Error } = {}) => {
  const llamadas: Params[] = []
  const cliente = { messages: { create: async (p: Params) => { llamadas.push(p); if (extra.lanzar) throw extra.lanzar; const datos = responder(p); return { content: [{ type: 'text', text: typeof datos === 'string' ? datos : JSON.stringify(datos) }], stop_reason: extra.stop ?? 'end_turn', usage: { input_tokens: 4000, output_tokens: 900, cache_creation_input_tokens: 2100, cache_read_input_tokens: 0 } } } } }
  return { cliente, llamadas }
}
const enviados = (p: Params) => [...p.messages[0].content.matchAll(/^### Reactivo (\d+)$/gm)].map((m) => Number(m[1]))
// Zonas de la solicitud (id → contenido actual) para construir correcciones válidas.
const zonasDe = (p: Params) => {
  const z = new Map<string, string>()
  for (const m of p.messages[0].content.matchAll(/^#### Zona (\S+)\n(?:Contexto[\s\S]*?\n)?Contenido actual:\n([\s\S]*?)(?=\n#### Zona |\n### Reactivo |(?![\s\S]))/gm)) z.set(m[1], m[2].replace(/\n+$/, ''))
  return z
}
const hallazgo = (numero: number, h: Partial<Record<string, unknown>> = {}) => ({ numero, veredicto: 'corregir', dimension: 'conceptual', motivo: 'generalizacion_indebida', problema: 'generalización con excepciones conocidas', resolucion: 'completa', impacto: 'aprendizaje', zonas: [], severidad: 'mayor', confianza: 'alta', respaldo: 'sin_evidencia', exactitud: 'impreciso', ...h })
const zonaDe = (t: string, n: number) => zonasDeReactivos(t).filter((z) => z.numero === n).map((z) => t.slice(z.inicio, z.fin)).join('\n')
const resto = (t: string, n: number) => zonasDeReactivos(t).filter((z) => z.numero !== n).map((z) => t.slice(z.inicio, z.fin)).join('\n§\n')

;(async () => {
  const T = material('r58-fotosintesis-t5.txt')
  const todos = (p: Params) => enviados(p)

  // 1. Cobertura integral: todas las unidades, cada una una vez; caché de la rúbrica; esquema integral.
  {
    const s = simulado((p) => ({ correctos: todos(p), reactivos: [] }))
    const r = await revisionSemanticaLocalizada(s.cliente as never, T, { integral: true, modelo: MODELO_REVISION_INTEGRAL })
    const p = s.llamadas[0]
    const sys = p.system as { type: string; text: string; cache_control?: { type: string } }[]
    verificar(s.llamadas.length === 1 && JSON.stringify(enviados(p)) === JSON.stringify([1, 2, 3, 4, 5, 6, 7, 8, 9, 10]) && r.elegibles === 10 && r.seleccionados === 10 && estadoDeRevision(r) === 'completa' && r.texto === T,
      '1a. Una sola llamada con las 10 unidades del material, cada una una vez; todas con veredicto → revisión completa; texto intacto')
    verificar(Array.isArray(sys) && sys[0].cache_control?.type === 'ephemeral' && sys[0].text === instruccionesRevisionIntegral() && 'correctos' in p.output_config.format.schema.properties && p.model === 'claude-sonnet-5-6',
      '1b. Rúbrica estática marcada para caché, esquema integral («correctos» + hallazgos) y modelo preferente claude-sonnet-5-6')
    const linea = lineaRevisionSemantica(r, 'chat')
    verificar(/integral=1 modelo=claude-sonnet-5-6 unidades=10 con_veredicto=10 cobertura_integral=completa unidades_estado=sin_hallazgos:10,reparadas:0,con_pendientes:0,no_revisadas:0 validacion=completa costo_max_usd=0\.\d+ pendientes_presupuesto=0 sin_veredicto=0 hallazgos=critica:0,mayor:0,menor:0 observaciones_internas=0 reparaciones=aceptadas:0,rechazadas:0,confianza_insuficiente:0 cache=lectura:0,escritura:2100$/.test(linea) && r.costoUsd !== null && r.costoUsd > 0,
      '1c. Telemetría: cobertura efectiva, pendientes, hallazgos por severidad, observaciones, reparaciones, caché, tokens y costo (tarifa de Sonnet 5.6)')
    // Sin candidatura propia, una unidad va solo con sus zonas (sin texto de incidencias redundante).
    verificar(!/Incidencias:/.test(p.messages[0].content), '1d. Representación compacta: sin descripciones redundantes para unidades sin señales')
  }

  // 2. Omisión: una unidad que el modelo no devuelve NO es correcta.
  {
    const s = simulado((p) => ({ correctos: todos(p).filter((n) => n !== 3), reactivos: [] }))
    const r = await revisionSemanticaLocalizada(s.cliente as never, T, { integral: true })
    verificar(r.reactivos.find((x) => x.numero === 3)?.detalle === 'sin_respuesta' && estadoDeRevision(r) === 'parcial' && /cobertura_integral=parcial/.test(lineaRevisionSemantica(r, 'chat')) && /sin_veredicto=1/.test(lineaRevisionSemantica(r, 'chat')),
      '2. Omisión del modelo: R3 queda sin veredicto (nunca «correcta»); la revisión se declara parcial')
  }

  // 3. IDs duplicados: en «correctos» y en hallazgos, o dos veces en «correctos».
  {
    const s = simulado((p) => ({ correctos: [...todos(p), 5], reactivos: [hallazgo(2, { veredicto: 'incierto', severidad: 'menor' })] }))
    const r = await revisionSemanticaLocalizada(s.cliente as never, T, { integral: true })
    verificar(r.reactivos.find((x) => x.numero === 2)?.detalle === 'respuesta_duplicada' && r.reactivos.find((x) => x.numero === 5)?.detalle === 'respuesta_duplicada' && estadoDeRevision(r) === 'parcial',
      '3. IDs duplicados (R2 correcto y con hallazgo; R5 dos veces): sin veredicto inequívoco → pendientes y revisión parcial')
  }

  // 4. Respuestas incompletas o inválidas: sin «correctos», truncada, sin severidad.
  {
    const a = await revisionSemanticaLocalizada(simulado(() => ({ reactivos: [] })).cliente as never, T, { integral: true })
    const b = await revisionSemanticaLocalizada(simulado((p) => ({ correctos: todos(p), reactivos: [] }), { stop: 'max_tokens' }).cliente as never, T, { integral: true })
    const c = await revisionSemanticaLocalizada(simulado((p) => ({ correctos: todos(p).filter((n) => n !== 8), reactivos: [{ ...hallazgo(8), severidad: 'grave' }] })).cliente as never, T, { integral: true })
    const d = await revisionSemanticaLocalizada(simulado(() => '{"correctos": [1, 2').cliente as never, T, { integral: true })
    verificar(a.estado === 'error' && a.motivoError === 'json_invalido' && a.texto === T && a.reactivos.every((x) => x.resultado === 'pendiente') && estadoDeRevision(a) === 'no_realizada'
      && b.estado === 'error' && b.motivoError === 'truncado' && b.texto === T
      && c.reactivos.find((x) => x.numero === 8)?.detalle === 'sin_severidad' && estadoDeRevision(c) === 'parcial'
      && d.estado === 'error' && d.texto === T,
      '4. Respuesta incompleta (sin «correctos», truncada, JSON cortado) o hallazgo sin severidad válida: nada se aplica, nunca «revisión completa»')
  }

  // 5. Timeout: material intacto, revisión no realizada, sin reintentos.
  {
    const s = simulado(() => ({}), { lanzar: Object.assign(new Error('Request timed out.'), { name: 'APIConnectionTimeoutError' }) })
    const r = await revisionSemanticaLocalizada(s.cliente as never, T, { integral: true })
    verificar(s.llamadas.length === 1 && r.estado === 'error' && r.texto === T && estadoDeRevision(r) === 'no_realizada' && r.reactivos.every((x) => x.resultado === 'pendiente'),
      '5. Timeout: una sola llamada, material intacto y revisión «no realizada»')
  }

  // 6. Presupuesto adaptativo: un material largo entra por prioridad; el resto queda pendiente y declarado.
  {
    const largo = ['📝 EXAMEN', 'Grado: 5.º', '', ...Array.from({ length: 40 }, (_, i) => `${i + 1}. ¿Cuánto es ${i + 2} + ${i + 3}?\na) ${2 * i + 5}\nb) ${2 * i + 6}\nc) ${2 * i + 7}\nd) ${2 * i + 8}\nRespuesta correcta: a)\n`)].join('\n')
    const s = simulado((p) => ({ correctos: todos(p), reactivos: [] }))
    const r = await revisionSemanticaLocalizada(s.cliente as never, largo, { integral: true })
    const pendientes = r.omitidos.presupuesto + r.omitidos.limite + r.omitidos.tiempo
    verificar(r.elegibles === 40 && r.seleccionados === 30 && pendientes === 10 && estadoDeRevision(r) === 'parcial' && /unidades=40 con_veredicto=30 cobertura_integral=parcial unidades_estado=sin_hallazgos:30,reparadas:0,con_pendientes:0,no_revisadas:10 validacion=parcial costo_max_usd=\S+ pendientes_presupuesto=10/.test(lineaRevisionSemantica(r, 'chat')),
      `6a. Material de 40 reactivos: entran 30 (límite adaptativo), 10 pendientes declarados; revisión parcial, nunca integral`)
    const t = await revisionSemanticaLocalizada(simulado((p) => ({ correctos: todos(p), reactivos: [] })).cliente as never, largo, { integral: true, modelo: MODELO_REVISION_INTEGRAL, limites: { presupuestoUsd: 0.05 } })
    verificar(t.omitidos.presupuesto > 0 && t.seleccionados < 30 && t.seleccionados > 0 && estadoDeRevision(t) === 'parcial',
      `6b. Tope de costo (US$0.05, con la salida esperada más la reserva de razonamiento): entran ${t.seleccionados}; el resto queda pendiente por presupuesto`)
  }

  // 7. Política de reparación por severidad y confianza; conservación exacta.
  {
    // Corrección válida de R8 (explicación): «todos» → «la mayoría».
    const corregir = (h: Partial<Record<string, unknown>>) => simulado((p) => {
      const z = zonasDe(p).get('R8.clave')!
      return { correctos: todos(p).filter((n) => n !== 8), reactivos: [hallazgo(8, { zonas: [{ id: 'R8.clave', contenido: z.replace('de las que dependen todos los seres vivos', 'de las que depende la mayoría de los seres vivos') }], ...h })] }
    })
    const mayor = await revisionSemanticaLocalizada(corregir({}).cliente as never, T, { integral: true })
    verificar(mayor.reactivos.find((x) => x.numero === 8)?.resultado === 'completa' && mayor.texto.includes('depende la mayoría de los seres vivos') && resto(mayor.texto, 8) === resto(T, 8) && mayor.texto.length - T.length === 'depende la mayoría de los'.length - 'dependen todos los'.length,
      '7a. Mayor con confianza alta y corrección válida: se aplica; las otras 9 unidades quedan EXACTAMENTE iguales')
    const menor = await revisionSemanticaLocalizada(corregir({ severidad: 'menor' }).cliente as never, T, { integral: true })
    verificar(menor.texto === T && menor.reactivos.find((x) => x.numero === 8)?.detalle === 'observacion_menor' && menor.integral?.observaciones.length === 1 && menor.integral.observaciones[0].numero === 8 && !menor.residualesSemanticos.length && estadoDeRevision(menor) === 'completa',
      '7b. Menor: observación interna (no se aplica, no genera aviso, queda registrada y sin resolver)')
    const media = await revisionSemanticaLocalizada(corregir({ confianza: 'media' }).cliente as never, T, { integral: true })
    verificar(media.texto === T && media.reactivos.find((x) => x.numero === 8)?.detalle === 'confianza_insuficiente' && media.residualesSemanticos.some((x) => x.reactivo === 8 && x.defecto === 'afirmacion_dudosa'),
      '7c. Mayor sin confianza alta: no se aplica y el material no se presenta como validado (aviso de siempre)')
    // Crítico con corrección que no pasa los guardianes (zona no autorizada / contradicción).
    const noAutorizada = await revisionSemanticaLocalizada(simulado((p) => ({ correctos: todos(p).filter((n) => n !== 7), reactivos: [hallazgo(7, { severidad: 'critica', motivo: 'premisa_incorrecta', zonas: [{ id: 'R9', contenido: '9. Otra cosa' }] })] })).cliente as never, T, { integral: true })
    const contradictoria = await revisionSemanticaLocalizada(simulado((p) => { const z = zonasDe(p).get('R4.clave')!; return { correctos: todos(p).filter((n) => n !== 4), reactivos: [hallazgo(4, { severidad: 'critica', motivo: 'respuesta_incorrecta', zonas: [{ id: 'R4.clave', contenido: z.replace('d) Oxígeno', 'f) Oxígeno') }] })] } }).cliente as never, T, { integral: true })
    verificar(noAutorizada.texto === T && noAutorizada.reactivos.find((x) => x.numero === 7)?.detalle === 'zona_no_autorizada' && noAutorizada.residualesSemanticos.some((x) => x.reactivo === 7)
        && contradictoria.texto === T && contradictoria.reactivos.find((x) => x.numero === 4)?.resultado === 'rechazada' && contradictoria.residualesSemanticos.some((x) => x.reactivo === 4),
      '7d. Reparación crítica que no supera los guardianes (zona ajena; clave a una opción inexistente): no se aplica y queda el aviso (no validado)')
    const simplificacion = await revisionSemanticaLocalizada(simulado((p) => ({ correctos: todos(p).filter((n) => n !== 7), reactivos: [hallazgo(7, { veredicto: 'legitimo', motivo: 'simplificacion_valida', severidad: 'menor', resolucion: 'no_aplica', impacto: 'ninguno' })] })).cliente as never, T, { integral: true })
    verificar(simplificacion.texto === T && simplificacion.reactivos.find((x) => x.numero === 7)?.resultado === 'descartada' && !simplificacion.residualesSemanticos.length && estadoDeRevision(simplificacion) === 'completa',
      '7e. Simplificación válida: constancia sin cambios ni avisos')
  }

  // 7f–7h. Contrato de cobertura: revisada ≠ validada; límites efectivos de costo y tiempo.
  {
    const sinZonas = await revisionSemanticaLocalizada(simulado((p) => ({ correctos: todos(p).filter((n) => n !== 6), reactivos: [hallazgo(6, { severidad: 'critica', motivo: 'imprecision_conceptual', zonas: [] })] })).cliente as never, T, { integral: true })
    const c = coberturaIntegral(sinZonas)
    const limpio = coberturaIntegral(await revisionSemanticaLocalizada(simulado((p) => ({ correctos: todos(p), reactivos: [] })).cliente as never, T, { integral: true }))
    const omitida = coberturaIntegral(await revisionSemanticaLocalizada(simulado((p) => ({ correctos: todos(p).filter((n) => n !== 2), reactivos: [] })).cliente as never, T, { integral: true }))
    verificar(sinZonas.texto === T && sinZonas.residualesSemanticos.some((x) => x.reactivo === 6) && c.validacion === 'con_pendientes' && c.conPendientes === 1 && c.sinHallazgos === 9 && estadoDeRevision(sinZonas) === 'completa'
        && limpio.validacion === 'completa' && limpio.sinHallazgos === 10 && omitida.validacion === 'parcial' && omitida.noRevisadas === 1
        && /unidades_estado=sin_hallazgos:9,reparadas:0,con_pendientes:1,no_revisadas:0 validacion=con_pendientes/.test(lineaRevisionSemantica(sinZonas, 'chat')),
      '7f. Revisada ≠ validada: sin hallazgos / reparada / con pendientes / no revisada; un crítico sin reparar (aquí, sin zonas) deja el aviso y la validación «con_pendientes»')
    const s = simulado((p) => ({ correctos: todos(p), reactivos: [] }))
    const r = await revisionSemanticaLocalizada(s.cliente as never, T, { integral: true, modelo: MODELO_REVISION_INTEGRAL, limites: { presupuestoUsd: 0.06 } })
    const maxTokens = (s.llamadas[0] as unknown as { max_tokens: number }).max_tokens
    verificar(r.integral!.costoMaximoUsd! <= 0.06 && maxTokens < 6_000 && maxTokens >= r.seleccionados * 40 + 4_000 && /costo_max_usd=0\.0[0-6]/.test(lineaRevisionSemantica(r, 'chat')),
      `7g. Límite EFECTIVO de costo: max_tokens (razonamiento incluido) acotado por el presupuesto tras la entrada a la tarifa real; tope ${r.integral!.costoMaximoUsd} ≤ US$0.06 (estimado ≠ máximo)`)
    const sinTiempo = simulado((p) => ({ correctos: todos(p), reactivos: [] }))
    const t = await revisionSemanticaLocalizada(sinTiempo.cliente as never, T, { integral: true, limites: { tiempoMs: 5_000 } })
    verificar(sinTiempo.llamadas.length === 0 && t.estado === 'omitida' && estadoDeRevision(t) === 'no_realizada' && t.omitidos.tiempo + t.omitidos.limite === 10 && /max\(0, Math\.min\(LIMITES_INTEGRAL\.tiempoMs, restanteMs\)\)/.test(readFileSync('app/api/chat/route.ts', 'utf8')),
      '7h. Tiempo: el límite de la ruta (180 s menos lo transcurrido y un margen) acota la revisión; sin tiempo útil no se llama y queda «no realizada»')
    const rubrica = instruccionesRevisionIntegral()
    verificar(/impacto REAL en el aprendizaje, no solo por si cambia la clave/.test(rubrica) && /aunque la clave no cambie/.test(rubrica) && /preferencia de redacción o una simplificación válida para el nivel NO es un hallazgo/.test(rubrica) && /sin consecuencias relevantes/.test(rubrica),
      '7i. Severidad por impacto en el aprendizaje: preferencia de redacción / simplificación válida (no son hallazgos), imprecisión sin consecuencias (menor), concepto equivocado (mayor aunque la clave no cambie)')
  }

  // 8. Modelo configurable, activación controlada y tarifas oficiales.
  {
    verificar(modeloRevisionIntegral({} as never) === 'claude-sonnet-5-6' && modeloRevisionIntegral({ REVISION_INTEGRAL_MODELO: 'claude-haiku-5-5' } as never) === 'claude-haiku-5-5'
        && !revisionIntegralActiva({ REVISION_INTEGRAL: '1' } as never) && !revisionIntegralActiva({ CORRECCION_SEMANTICA: '1' } as never) && revisionIntegralActiva({ CORRECCION_SEMANTICA: '1', REVISION_INTEGRAL: '1' } as never),
      '8a. Activación controlada (REVISION_INTEGRAL=1 con CORRECCION_SEMANTICA=1) y modelo configurable (REVISION_INTEGRAL_MODELO; predeterminado Sonnet 5.6)')
    // 50 K tokens por concepto (Haiku 5.5 tiene otra tarifa sobre 100 K de prompt).
    const u = { entrada: 50_000, salida: 50_000, cacheEscritura: 0, cacheEscritura1h: 0, cacheLectura: 0, busquedas: 0 }, cero = { ...u, entrada: 0, salida: 0 }
    verificar(modeloConTarifa('claude-sonnet-5-6') && costoEstimadoUsd('claude-sonnet-5-6', u) === 0.6 && costoEstimadoUsd('claude-sonnet-5-6', { ...cero, cacheLectura: 50_000 }) === 0.005 && costoEstimadoUsd('claude-sonnet-5-6', { ...cero, cacheEscritura: 50_000 }) === 0.125 && costoEstimadoUsd('claude-haiku-5-5', { ...cero, cacheLectura: 50_000 }) === 0.0005 && costoEstimadoUsd('claude-haiku-5-5', u) === 0.03,
      '8b. Tarifas oficiales del 28-dic por MTok: Sonnet 5.6 $2/$10, caché leída $0.10 y escrita $2.50; Haiku 5.5 $0.10/$0.50, caché leída $0.01')
  }

  // 9. Modo anterior intacto con la integral apagada.
  {
    const s = simulado(() => ({ reactivos: [] }))
    await revisionSemanticaLocalizada(s.cliente as never, material('actividad-suma-fracciones-con-errores.txt'), {})
    const p = s.llamadas[0]
    verificar(!!p && p.system === instruccionesRevisionSemantica() && !('correctos' in p.output_config.format.schema.properties) && p.model === 'claude-haiku-5-5',
      '9. Integral apagada: mismo revisor de siempre (instrucciones, esquema y modelo anteriores; solo unidades con incidencias)')
  }

  // 10. Rúbrica transversal: general, estática y sin temas.
  {
    const rubrica = instruccionesRevisionIntegral()
    const a = simulado((p) => ({ correctos: todos(p), reactivos: [] })), b = simulado((p) => ({ correctos: todos(p), reactivos: [] }))
    await revisionSemanticaLocalizada(a.cliente as never, T, { integral: true })
    await revisionSemanticaLocalizada(b.cliente as never, material('r54-independencia-complemento.txt'), { integral: true })
    verificar(!/fotos[ií]ntesis|independencia|iturbide|c[oó]rdoba|fracci|planeta/i.test(rubrica) && /preescolar, primaria y secundaria/.test(rubrica) && /Nunca des por correcta una afirmación solo porque aparece en una fuente/.test(rubrica)
        && JSON.stringify(a.llamadas[0].system) === JSON.stringify(b.llamadas[0].system),
      '10. Rúbrica transversal (factual, conceptual, matemática, lingüística, didáctica, coherencia; respaldo ≠ exactitud; niveles), sin temas e idéntica entre materiales (caché)')
  }

  // 11. Corpus congelado: huella intacta y reproducción de salidas REALES de Sonnet 5.6.
  {
    const huella = createHash('sha256').update(readFileSync(`${DIR}/corpus.json`)).digest('hex')
    verificar(readFileSync(`${DIR}/corpus.sha256`, 'utf8').startsWith(huella), '11a. Corpus congelado: etiquetas sin cambios (huella 46d22267…)')
    const R = JSON.parse(readFileSync(`${DIR}/resultados.json`, 'utf8')).corridas as { archivo: string; modelo: string; resultado: { hallazgos: { unidad: string; veredicto: string; tipo: string; severidad: string; respaldo: string; exactitud: string; problema: string; correccion: { zona: string; texto_actual: string; texto_nuevo: string }[] }[] } }[]
    const MOTIVO: Record<string, string> = { premisa_falsa: 'premisa_incorrecta', dato_incorrecto: 'imprecision_conceptual', clave_incorrecta: 'respuesta_incorrecta', varias_correctas: 'opciones_equivalentes', explicacion_imprecisa: 'explicacion_incorrecta', error_linguistico: 'imprecision_conceptual', incoherencia: 'contradiccion', otro: 'imprecision_conceptual' }
    // Convierte los hallazgos reales al contrato integral: cada «texto_actual → texto_nuevo» en la zona que lo contiene.
    const reproducir = async (archivo: string) => {
      const real = R.find((c) => c.modelo === 'claude-sonnet-5-6' && c.archivo === archivo)!.resultado.hallazgos
      const texto = material(archivo)
      const s = simulado((p) => {
        const zonas = zonasDe(p)
        const conHallazgo = new Set(real.map((h) => Number(h.unidad.replace(/\D/g, ''))))
        return { correctos: todos(p).filter((n) => !conHallazgo.has(n)), reactivos: real.map((h) => {
          const n = Number(h.unidad.replace(/\D/g, ''))
          const nuevas = new Map<string, string>()
          // (La representación de la evaluación anteponía «Clave: » a la entrada de la clave: se retira si la zona no lo tiene.)
          const sinPrefijo = (t: string) => t.replace(/^Clave:\s*/, '')
          // Cada corrección va a su zona: la clave o la explicación, primero a «R#.clave»; lo demás, primero al reactivo.
          const orden = (zona: string) => [...zonas].sort(([a], [b]) => (/clave|explicaci/i.test(zona) ? Number(b.endsWith('.clave')) - Number(a.endsWith('.clave')) : Number(a.endsWith('.clave')) - Number(b.endsWith('.clave'))))
          for (const c of h.correccion) for (const [id, actual] of orden(c.zona)) { const hoy = nuevas.get(id) ?? actual; const [de, a] = hoy.includes(c.texto_actual) ? [c.texto_actual, c.texto_nuevo] : [sinPrefijo(c.texto_actual), sinPrefijo(c.texto_nuevo)]; if (id.replace(/\..*/, '') === `R${n}` && de && hoy.includes(de)) { nuevas.set(id, hoy.replace(de, a)); break } }
          const veredicto = h.veredicto === 'error' ? (nuevas.size ? 'corregir' : 'no_reparable') : h.veredicto === 'incierto' ? 'incierto' : 'legitimo'
          return hallazgo(n, { veredicto, motivo: veredicto === 'legitimo' ? 'simplificacion_valida' : MOTIVO[h.tipo] ?? h.tipo, severidad: h.severidad, respaldo: h.respaldo, exactitud: h.exactitud, problema: h.problema.slice(0, 120), resolucion: veredicto === 'corregir' ? 'completa' : 'no_aplica', zonas: veredicto === 'corregir' ? [...nuevas].map(([id, contenido]) => ({ id, contenido })) : [] })
        }) }
      })
      return { texto, r: await revisionSemanticaLocalizada(s.cliente as never, texto, { integral: true }) }
    }
    const ind = await reproducir('r54-independencia-complemento.txt')
    const r7 = ind.r.reactivos.find((x) => x.numero === 7)
    verificar(r7?.resultado === 'completa' && !/España reconoció la independencia/.test(zonaDe(ind.r.texto, 7)) && /Agustín de Iturbide, jefe del Ejército Trigarante, y Juan O'Donojú firmaron/.test(ind.r.texto) && resto(ind.r.texto, 7).split('\n§\n').filter((z, i) => z !== resto(ind.texto, 7).split('\n§\n')[i]).length <= 3,
      `11b. Independencia (salida real): el error CRÍTICO de R7 (premisa y atribución) se repara; las demás unidades sin hallazgo mayor intactas (${ind.r.reactivos.filter((x) => x.severidad).map((x) => `R${x.numero}:${x.severidad}:${x.resultado}`).join(' ')})`)
    const fot = await reproducir('r58-fotosintesis-t5.txt')
    const menores = fot.r.reactivos.filter((x) => x.severidad === 'menor' && x.detalle === 'observacion_menor').map((x) => x.numero)
    verificar(menores.includes(8) && menores.includes(10) && /dependen todos los seres vivos/.test(fot.r.texto) && fot.r.integral!.observaciones.length === menores.length && !fot.r.residualesSemanticos.some((x) => menores.includes(x.reactivo!)),
      `11c. Fotosíntesis (salida real): las generalizaciones MENORES de R8 y R10 quedan como observaciones internas, sin cambios ni avisos (R7, frontera, mayor: ${fot.r.reactivos.find((x) => x.numero === 7)?.resultado})`)
    const fr = await reproducir('actividad-suma-fracciones-con-errores.txt')
    verificar(/b\) 9\/12/.test(zonaDe(fr.r.texto, 5)) && !/c\) 7\/12/.test(fr.r.texto.slice(fr.r.texto.indexOf('5 —'))) && fr.r.reactivos.find((x) => x.numero === 5)?.resultado === 'completa' && zonaDe(fr.r.texto, 1) === zonaDe(fr.texto, 1) && zonaDe(fr.r.texto, 3) === zonaDe(fr.texto, 3) && zonaDe(fr.r.texto, 4) === zonaDe(fr.texto, 4),
      `11d. Matemáticas (salida real): la clave crítica de R5 (9/12) se corrige; R1, R3 y R4 correctos quedan idénticos (${fr.r.reactivos.filter((x) => x.severidad).map((x) => `R${x.numero}:${x.resultado}:${x.detalle}`).join(' ')})`)
  }

  // 12. Guardián de evidencia en reparaciones y trazabilidad (prueba real del 29-dic:
  //     el revisor sustituyó una cifra de la fuente por otra sin evidencia).
  {
    const F = JSON.parse(readFileSync('scripts/fixtures/acervo/r57-fotosintesis-recuperacion.json', 'utf8')) as { nuevos: { factual: { identidad: string; pagina: number; encabezado: string; texto: string }[] } }
    const p122 = F.nuevos.factual.filter((f) => f.identidad === 'edu:sep:nuestros-saberes-5' && f.pagina === 122).map((f) => `${f.encabezado} ${f.texto}`)
    const guardian = (evidencia: string[], docente = '') => (antes: string, despues: string) => datosNuevosSinRespaldo(antes, despues, { docente, evidencia })
    const M = ['📝 EXAMEN', 'Grado: 5.º', '', '1. ¿Qué organismos, además de las plantas, son grandes productores de oxígeno?', 'a) Las algas', 'b) Los hongos', 'c) Los insectos', '',
      '2. ¿Qué gas liberan las plantas en la fotosíntesis?', 'a) Nitrógeno', 'b) Oxígeno', 'c) Helio', '', '🔑 CLAVE DE RESPUESTAS', '',
      '1. Respuesta correcta: a) Las algas', 'Las algas producen la mayor parte del oxígeno de la Tierra.', '', '2. Respuesta correcta: b) Oxígeno', 'Las plantas liberan oxígeno durante la fotosíntesis.'].join('\n')
    const reparar = (nueva: string) => simulado((p) => {
      const [id, actual] = [...zonasDe(p)].find(([, z]) => z.includes('Las algas producen la mayor parte'))!
      return { correctos: [2], reactivos: [hallazgo(1, { motivo: 'imprecision_conceptual', zonas: [{ id, contenido: actual.replace('Las algas producen la mayor parte del oxígeno de la Tierra.', nueva) }] })] }
    })
    const correr = (nueva: string, evidencia = p122) => revisionSemanticaLocalizada(reparar(nueva).cliente as never, M, { integral: true, datosSinRespaldo: guardian(evidencia) })
    const introduce = await correr('En el océano, las algas microscópicas producen aproximadamente la mitad del oxígeno generado en el planeta.')
    const elimina = await correr('Las algas son grandes productoras de oxígeno.')
    const respaldada = await correr('En conjunto, las algas producen alrededor de 70% del oxígeno del planeta.')
    const sinEvidencia = await correr('En conjunto, las algas producen alrededor de 70% del oxígeno del planeta.', [])
    const r1 = (r: typeof introduce) => r.reactivos.find((x) => x.numero === 1)
    verificar(introduce.texto === M && r1(introduce)?.detalle === 'dato_sin_evidencia' && introduce.residualesSemanticos.some((x) => x.reactivo === 1) && coberturaIntegral(introduce).validacion === 'con_pendientes',
      '12a. Reparación que INTRODUCE un dato sin respaldo («la mitad»): rechazada; el hallazgo queda pendiente con su aviso y el material no se valida')
    verificar(r1(elimina)?.resultado === 'completa' && elimina.texto.includes('Las algas son grandes productoras de oxígeno.') && zonaDe(elimina.texto, 2) === zonaDe(M, 2),
      '12b. Reparación que ELIMINA el dato cuestionable y reformula el concepto: se aplica; la unidad 2 queda idéntica')
    verificar(r1(respaldada)?.resultado === 'completa' && respaldada.texto.includes('alrededor de 70% del oxígeno') && r1(sinEvidencia)?.detalle === 'dato_sin_evidencia',
      '12c. SUSTITUCIÓN por un dato respaldado en la evidencia del turno (70 %, p. 122): se aplica; el mismo dato sin evidencia del turno se rechaza')
    const t = lineasTrazaIntegral(introduce, 'chat')
    verificar(t.length === 1 && /^\[REVISION_TRAZA\] ruta=chat r1 motivo=imprecision_conceptual severidad=mayor confianza=alta resultado=rechazada guardian=dato_sin_evidencia datos_nuevos=1 zonas=R1\S*:\d+>\d+:[0-9a-z-]{4,8}>[0-9a-z-]{4,8}$/.test(t[0]) && !/algas|oxígeno|mitad/i.test(t[0]),
      `12d. Trazabilidad sin contenido: zona modificada, longitudes y huellas, motivo, severidad, confianza, resultado y guardián («${t.join(' | ')}»)`)
    // Matemáticas: los valores operados de la propia unidad no son datos nuevos (la clave crítica se sigue corrigiendo).
    verificar(datosNuevosSinRespaldo('5. ¿Cuánto es 1/3 + 5/12?\na) 6/15\nb) 9/12\n5 — c) 7/12', '5. ¿Cuánto es 1/3 + 5/12?\na) 6/15\nb) 9/12\n5 — b) 9/12\n1/3 + 5/12 = 4/12 + 5/12 = 9/12.', { evidencia: [] }).length === 0
        && JSON.stringify(datosNuevosSinRespaldo('España firmó el tratado en 1821.', 'España firmó el tratado en 1821 y lo reconoció en 1836.', { evidencia: [] })) === '["1836"]',
      '12e. Distingue cálculo de dato: «4/12 + 5/12 = 9/12» no es un dato nuevo; un año nuevo («1836») sin evidencia sí lo es')
    // Reutilización: un dato de OTRA unidad del material no autoriza su uso en una afirmación distinta;
    // el de la misma unidad (mismo contexto factual) y el que dio el docente, sí.
    const otraUnidad = datosNuevosSinRespaldo('La independencia se consumó con la entrada del ejército.', 'La independencia se consumó con la entrada del ejército en 1821.', { evidencia: [] })
    const mismaUnidad = datosNuevosSinRespaldo('El ejército entró a la ciudad en 1821. La independencia se consumó entonces.', 'La independencia se consumó en 1821, con la entrada del ejército a la ciudad.', { evidencia: [] })
    const delDocente = datosNuevosSinRespaldo('El problema usa los datos del docente.', 'El terreno mide 125 metros de largo.', { docente: 'Haz un problema con un terreno de 125 metros', evidencia: [] })
    const enOtra = await revisionSemanticaLocalizada(reparar('Las algas producen alrededor de la mitad del oxígeno; ese oxígeno llega a la atmósfera.').cliente as never, M.replace('Las plantas liberan oxígeno durante la fotosíntesis.', 'Las plantas liberan oxígeno; cerca de la mitad sale del océano.'), { integral: true, datosSinRespaldo: guardian(p122) })
    verificar(JSON.stringify(otraUnidad) === '["1821"]' && mismaUnidad.length === 0 && delDocente.length === 0 && enOtra.reactivos.find((x) => x.numero === 1)?.detalle === 'dato_sin_evidencia',
      '12g. Reutilización: un dato presente solo en OTRA unidad («la mitad» en R2) no autoriza introducirlo en R1; sí el de la misma unidad y el dado por el docente')
    // Salida real de la evaluación (Córdoba) con el guardián y la evidencia del acervo del turno (pp. 217 y 220).
    const R53 = JSON.parse(readFileSync('scripts/fixtures/acervo/r53-consumacion-quinto.json', 'utf8')) as { factual: { pagina: number; encabezado: string; texto: string }[] }
    const ev53 = R53.factual.filter((f) => [217, 220].includes(f.pagina)).map((f) => `${f.encabezado} ${f.texto}`)
    const R = JSON.parse(readFileSync(`${DIR}/resultados.json`, 'utf8')).corridas as { archivo: string; modelo: string; resultado: { hallazgos: { unidad: string; correccion: { zona: string; texto_actual: string; texto_nuevo: string }[] }[] } }[]
    const h7 = R.find((c) => c.modelo === 'claude-sonnet-5-6' && c.archivo === 'r54-independencia-complemento.txt')!.resultado.hallazgos.find((h) => h.unidad === 'R7')!
    const T54 = material('r54-independencia-complemento.txt')
    const s54 = simulado((p) => { const zonas = zonasDe(p); const nuevas = new Map<string, string>(); for (const c of h7.correccion) for (const [id, z] of zonas) if (id.startsWith('R7') && (nuevas.get(id) ?? z).includes(c.texto_actual)) { nuevas.set(id, (nuevas.get(id) ?? z).replace(c.texto_actual, c.texto_nuevo)); break } return { correctos: todos(p).filter((n) => n !== 7), reactivos: [hallazgo(7, { severidad: 'critica', motivo: 'premisa_incorrecta', zonas: [...nuevas].map(([id, contenido]) => ({ id, contenido })) })] } })
    const c54 = await revisionSemanticaLocalizada(s54.cliente as never, T54, { integral: true, datosSinRespaldo: guardian(ev53) })
    verificar(c54.texto === T54 && c54.reactivos.find((x) => x.numero === 7)?.detalle === 'dato_sin_evidencia' && c54.residualesSemanticos.some((x) => x.reactivo === 7) && /datos_nuevos=[1-9]/.test(lineasTrazaIntegral(c54, 'chat').join('\n')),
      '12f. Córdoba (salida real) con el guardián: la reparación crítica añade un año sin evidencia del turno («1836») → se rechaza y el error queda pendiente con aviso (la rúbrica pide eliminar el dato en vez de sustituirlo)')
  }

  console.info('')
  if (fallos) { console.info(`${fallos} prueba(s) fallaron.`); process.exit(1) }
  console.info('Todas las pruebas pasaron.')
  process.exit(0)
})().catch((e) => { console.info('fallo:', e); process.exit(1) })
