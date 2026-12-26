// scripts/verificar-semantica.ts
//
// Verificación posterior a la entrega (V4 como observación), igualdades
// explícitas en explicaciones, alfabetos mezclados y continuidad de fuentes,
// con respuestas SIMULADAS del verificador (tomadas de la evaluación real del
// 22-dic-2026), sin red ni costo:
//   npx tsx scripts/verificar-semantica.ts

import { APIConnectionTimeoutError } from '@anthropic-ai/sdk'
import { readFileSync, readdirSync } from 'node:fs'
import { INSTRUCCION_PRECISION_EDUCATIVA } from '../lib/acervo/evidencia'
import { senalesDeRevision } from '../lib/acervo/riesgo'
import { leerFuentesConfirmadas } from '../lib/asistente/fuentesConfirmadas'
import { contenidoConservado } from '../lib/chat/referenteDocumento'
import { advertenciaDeResiduales } from '../lib/verificacion/advertencia'
import { observarVerificacion } from '../lib/verificacion/observacion'
import { auditarReactivos, igualdadesDe, palabrasMezcladas, reactivoEnPosicion, zonasDeReactivos } from '../lib/verificacion/reactivos'
import { nivelesDeValidacion, residualesDe } from '../lib/verificacion/reparacion'
import { alcanceDeRevision, semanticaActiva } from '../lib/verificacion/verificador'
import { seleccionConceptual } from '../lib/verificacion/seleccionConceptual'

let fallos = 0
const verificar = (ok: boolean, nombre: string) => { console.info(`${ok ? '✓' : '✗'} ${nombre}`); if (!ok) fallos++ }
const D = 'scripts/fixtures/materiales-reales/'
const F = (n: string) => readFileSync(`${D}${n}`, 'utf8')
const R7 = F('r7-t5-examen-estados-materia-6.txt')
const T3R8 = F('r8-t3-examen-fracciones-equivalentes-4.txt')
const T4R8 = F('r8-t4-examen-fracciones-ampliado.txt')

type Llamada = { params: { model: string; max_tokens: number; system: string; output_config: { effort: string; format: { type: string } }; messages: { content: string }[] }; opciones: { timeout: number; maxRetries: number } }

;(async () => {
  // 1. Prevención desde el generador
  verificar(/una sola respuesta defendible/.test(INSTRUCCION_PRECISION_EDUCATIVA) && /no presentes como sinónimos términos cercanos/.test(INSTRUCCION_PRECISION_EDUCATIVA) && /condiciones necesarias/.test(INSTRUCCION_PRECISION_EDUCATIVA)
    && !/(fotos[ií]ntesis|planeta|fracci|evapora)/i.test(INSTRUCCION_PRECISION_EDUCATIVA) && /Precisión en TODA generación educativa/.test(readFileSync('app/api/chat/route.ts', 'utf8')),
    '1a. Precisión del generador en TODA generación educativa (con o sin acervo), transversal')

  // 2. Igualdades explícitas en toda la zona del reactivo (motor racional)
  const z4 = zonasDeReactivos(T4R8)
  const ig = (n: number) => z4.filter((z) => z.numero === n).map((z) => igualdadesDe(T4R8.slice(z.inicio, z.fin)))[0]
  verificar(JSON.stringify(ig(14).incorrectas) === JSON.stringify(['3/9 ÷ 3 = 1/3', '5/15 ÷ 5 = 1/3', '1/3 * 3 = 3/9', '1/3 * 5 = 5/15']) && ig(10).verificadas === 4 && !ig(10).incorrectas.length
    && auditarReactivos(T4R8).problemas.filter((p) => p.problema === 'operacion_incorrecta').map((p) => p.numero).join() === '14',
    '2a. Ronda 8 R14: las 4 igualdades falsas detectadas (sin encabezado «Procedimiento»); R10 (control negativo): 4 comprobadas, ninguna falsa')
  let total = 0
  const marcadas: string[] = []
  for (const f of readdirSync(D).filter((x) => !x.startsWith('r8-t4'))) { const t = F(f); for (const z of zonasDeReactivos(t)) { const g = igualdadesDe(t.slice(z.inicio, z.fin)); total += g.verificadas; marcadas.push(...g.incorrectas.map((x) => `${f} r${z.numero}: ${x}`)) } }
  verificar(total >= 119 && marcadas.length === 0, `2b. Regresión: ${total} igualdades con operación en los demás fixtures, ninguna marcada${marcadas.length ? ` (${marcadas.join(' | ')})` : ''}`)
  const caso = (t: string) => igualdadesDe(t)
  verificar(caso('3 + 4 × 2 = 11').incorrectas.length === 0 && caso('3 + 4 × 2 = 14').incorrectas.length === 1 && caso('(3 + 4) × 2 = 14').incorrectas.length === 0 && caso('-3 + 5 = 2').incorrectas.length === 0
    && caso('1/2 + 1/4 = 3/4 = 6/8').incorrectas.length === 0 && caso('1/2 + 1/4 = 3/4 = 5/8').incorrectas.length === 1,
    '2c. Precedencia, paréntesis, signos, fracciones y cadenas de igualdades')
  verificar(['1/2 de 8 = 4', '20 m + 10 m = 30 m', '0.5 + 0.5 = 1', '50% de 20 = 10', 'x + 2 = 5', 'aproximadamente 3 + 3 = 7', '2 + 2 ≈ 4', '2/4 = 1/2'].every((c) => caso(c).verificadas === 0)
    && caso('6/8 - 1/8 = 5/8 de metro').incorrectas.length === 0,
    '2d. No se juzga lo ambiguo: «de», unidades pegadas, decimales, porcentajes, variables, aproximaciones e igualdades sin operación')
  verificar(advertenciaDeResiduales(residualesDe(T4R8))!.includes('el reactivo 14 tiene una operación incorrecta') && !advertenciaDeResiduales(residualesDe(T4R8))!.includes('reactivo 10'),
    '2e. Advertencia determinista solo para R14 (residual existente operacion_incorrecta, sin migración)')

  // 3. Alfabetos mezclados: control estructural, sin transliterar
  const mezcla = palabrasMezcladas(R7)
  verificar(mezcla.length === 1 && reactivoEnPosicion(zonasDeReactivos(R7), mezcla[0].posicion) === 7 && JSON.stringify(residualesDe(R7, { textoMezclado: true })) === JSON.stringify([{ reactivo: 7, defecto: 'texto_mezclado' }]) && R7.includes('subliман')
    && ['2πr', 'Δt = 5 s', 'μm', 'Москва'].every((t) => !palabrasMezcladas(t).length),
    '3a. texto_mezclado determinista (fórmulas y palabras en otro alfabeto excluidas); el texto no se translitera')
  const ruta = readFileSync('app/api/chat/route.ts', 'utf8')
  verificar(/if \(\(correccionActiva\(\) \|\| reparacionActiva\(\)\) && o\.residuales !== false\) \{\s*try \{ residuales = residualesDe\(actual, \{ opcionesEsperadas: opcionesSolicitadas\(String\(mensaje \?\? ''\)\), textoMezclado: true, semantica: \[\.\.\.\(revision\?\.residualesSemanticos \?\? \[\]\), \.\.\.explicacionesPendientes\] \}\)/.test(ruta) && !/semantica: semantico/.test(ruta)
    && (ruta.match(/afirmacion_dudosa/g) ?? []).length === 1 && /const explicacionesPendientes: Residual\[\] = incompatibles\.filter\(\(n\) => !resueltas\.has\(n\)\)\.map\(\(n\) => \(\{ reactivo: n, defecto: 'afirmacion_dudosa' as const \}\)\)/.test(ruta),
    '3b. En la ruta los residuales son deterministas, salvo los que la revisión semántica localizada confirma con justificación y quedan sin resolver (residualesSemanticos) y la explicación generada para OTRO contenido del docente que la revisión no resolvió (único origen de afirmacion_dudosa en la ruta); V4 nunca los crea')

  // 4. Motor único en modo OBSERVACIÓN: mismas decisiones que el operativo (selección, instrucciones,
  // esquema, veredictos y validadores), ningún cambio entregado; telemetría sin contenido.
  const zonasDe = (c: string) => Object.fromEntries([...c.matchAll(/#### Zona (\S+)\n(?:Contexto \(solo lectura\):\n[\s\S]*?\n)?Contenido actual:\n([\s\S]*?)(?=\n\n#### Zona |\n\n### Reactivo |$)/g)].map((m) => [m[1], m[2]]))
  {
    const { revisionSemanticaLocalizada, lineaRevisionSemantica, instruccionesRevisionSemantica } = await import('../lib/chat/edicionParcial')
    const IND = readFileSync('scripts/fixtures/ediciones/r27-t1-independencia.txt', 'utf8')
    const X7 = IND.split('\n').find((l) => l.startsWith("Iturbide e Juan O'Donojú"))!
    const sel = seleccionConceptual(IND, { perfil: { tipos: ['factual', 'evaluacion_con_claves'], riesgo: 'alto' } as never, evaluadas: [] })
    const seleccion = { ...sel, seleccionadas: sel.seleccionadas.filter((u) => u.reactivo !== null) }
    const corrige = (pr: { messages: { content: string }[] }) => ({ reactivos: [{ numero: 7, veredicto: 'corregir', dimension: 'factual', motivo: 'premisa_incorrecta', problema: 'atribuye a España un reconocimiento que no dio', resolucion: 'completa', impacto: 'aprendizaje', zonas: [{ id: 'R7.clave', contenido: zonasDe(pr.messages[0].content)['R7.clave'].replace(X7, "Iturbide y Juan O'Donojú firmaron en Córdoba los tratados que ratificaron el Plan de Iguala; España los rechazó y reconoció la independencia hasta 1836.") }] }] })
    const ejecutar = async (modo: 'operativo' | 'observacion') => {
      const llamadas: Llamada[] = []
      const cliente = { messages: { create: async (params: Llamada['params'], opciones: Llamada['opciones']) => { llamadas.push({ params, opciones }); return { content: [{ type: 'text', text: JSON.stringify(corrige(params)) }], stop_reason: 'end_turn', usage: { input_tokens: 4000, output_tokens: 900 } } } } } as never
      const r = await revisionSemanticaLocalizada(cliente, IND, { modo, seleccion, destino: { nivel: 'primaria', grado: 4, fase: 4 } })
      return { r, llamadas }
    }
    const op = await ejecutar('operativo'), ob = await ejecutar('observacion')
    const decision = (r: typeof op.r) => JSON.stringify(r.reactivos.map((x) => [x.numero, x.resultado, x.detalle]))
    const linea = lineaRevisionSemantica(ob.r, 'chat')
    verificar(op.r.texto !== IND && ob.r.texto === IND && decision(op.r) === decision(ob.r) && op.r.reactivos.some((x) => x.numero === 7 && x.resultado === 'completa')
        && ob.llamadas.length === 1 && ob.llamadas[0].params.model === 'claude-haiku-5-5' && ob.llamadas[0].params.system === instruccionesRevisionSemantica() && op.llamadas[0].params.messages[0].content === ob.llamadas[0].params.messages[0].content
        && /modo=observacion defectos=1 inciertos=0/.test(linea) && /completas=1/.test(linea) && !/Iturbide|Córdoba|España/.test(linea),
      '4a. Mismo motor, dos modos: idéntica solicitud (Haiku, instrucciones, selección) e idénticas decisiones; el operativo aplica la corrección validada y la observación devuelve el texto intacto; telemetría con modo, defectos e incertidumbre, sin contenido')
  }

  // 5. Ediciones incrementales
  const hasta10 = (n: number) => n <= 10
  const alc = alcanceDeRevision(T3R8, T4R8, hasta10)
  verificar(alc.modo === 'incremental' && JSON.stringify(alc.reactivos) === '[11,12,13,14,15]' && alcanceDeRevision(T3R8, T4R8).modo === 'completo' && alcanceDeRevision(T4R8, T4R8).modo === 'completo'
    && alcanceDeRevision(T4R8, T4R8, () => true).modo === 'sin_cambios' && alcanceDeRevision(null, T4R8, () => true).modo === 'completo',
    '5a. Ronda 8 (T3 → T4): con constancia de 1–10 solo los 5 nuevos; SIN constancia, completa aunque sean idénticos; sin cambios solo con constancia de todos')
  const otroGrado = T4R8.replace(/Fase:\s*Fase 4/i, 'Fase: Fase 5')
  const quitado = T4R8.replace(/\n2\. [\s\S]*?(?=\n3\. )/, '\n')
  verificar(alcanceDeRevision(T3R8, otroGrado, () => true).modo === 'completo' && alcanceDeRevision(T3R8, quitado, () => true).modo === 'completo',
    '5b. Si cambia el encabezado (grado o fase) o se quita un reactivo anterior, la revisión vuelve a ser completa')

  // 6. Observación posterior a la entrega sobre el motor único: alcance incremental con
  // constancia, nunca una segunda revisión pagada y cero llamadas sin unidades seleccionadas.
  const CTX4 = { nivel: 'primaria' as const, grado: 4, fase: 4 }
  const PREVIEW = { VERIFICACION_OBSERVACION: '1', VERCEL_ENV: 'preview' }
  let turno = 0
  const observar = async (texto: string, anterior: string | null, env: Record<string, string> = PREVIEW, contexto: typeof CTX4 = CTX4, perfil: unknown = { tipos: ['conceptual', 'evaluacion_con_claves'], riesgo: 'alto' }) => {
    const llamadas: Llamada[] = []
    // Responde «legitimo» a todo reactivo recibido (constancia de revisión).
    const cliente = { messages: { create: async (params: Llamada['params'], opciones: Llamada['opciones']) => { llamadas.push({ params, opciones }); const ns = [...params.messages[0].content.matchAll(/### Reactivo (\d+)\n/g)].map((m) => Number(m[1])); return { content: [{ type: 'text', text: JSON.stringify({ reactivos: ns.map((numero) => ({ numero, veredicto: 'legitimo', dimension: 'conceptual', motivo: 'sin_defecto', problema: '', resolucion: 'no_aplica', impacto: 'ninguno', zonas: [] })) }) }], stop_reason: 'end_turn', usage: { input_tokens: 3000, output_tokens: 400 } } } } } as never
    const linea = await observarVerificacion(cliente, {} as never, { texto, ruta: 'chat', contexto, evidencia: null, perfil: perfil as never, citas: [], aceptadas: new Set<string>(), turno: { turnoId: `t-${++turno}`, ejecucionId: 'e' }, anterior }, env as never)
    const enviados = llamadas.flatMap((l) => [...l.params.messages[0].content.matchAll(/### Reactivo (\d+)\n/g)].map((m) => Number(m[1])))
    return { linea, llamadas, enviados }
  }
  const o1 = await observar(T3R8, null)
  verificar(o1.llamadas.length === 1 && /alcance=completo/.test(o1.linea) && /modo=observacion/.test(o1.linea) && o1.llamadas[0].params.model === 'claude-haiku-5-5' && o1.llamadas[0].params.system.startsWith('Revisión semántica localizada')
      && /^\[SELECCION_CONCEPTUAL\] ruta=chat /.test(o1.linea) && !/¿|fracci/i.test(o1.linea),
    '6a. Sin snapshot: observación COMPLETA en una sola llamada del motor único (Haiku, sus instrucciones); telemetría de selección y revisión sin contenido')
  const o2 = await observar(T4R8, T3R8)
  const constancia = new Set(o1.enviados)
  verificar(/alcance=incremental:/.test(o2.linea) && o2.enviados.every((n) => !constancia.has(n)) && o2.llamadas.length <= 1,
    '6b. Edición (T3 → T4): solo se observan reactivos sin constancia de revisión; los ya revisados e idénticos no se vuelven a pagar')
  const o3 = await observar(T4R8, T4R8)
  const o4 = await observar(T4R8, T4R8, PREVIEW, { nivel: 'primaria', grado: 5, fase: 5 })
  verificar(o3.enviados.every((n) => !o2.enviados.includes(n) && !constancia.has(n)) && /alcance=completo/.test(o4.linea),
    '6c. Lo que ya tiene constancia no se repite; otro contexto canónico invalida la constancia (revisión completa)')
  const o5 = await observar(T4R8, null, { ...PREVIEW, CORRECCION_SEMANTICA: '1' })
  const puro = '1. ¿Cuánto es 2/5 + 1/5?\na) 3/5\nb) 3/10\nRespuesta correcta: a) 3/5\n\n2. ¿Cuánto es 3/4 − 1/4?\na) 2/4\nb) 1/4\nRespuesta correcta: a) 2/4'
  const o6 = await observar(puro, null, PREVIEW, CTX4, { tipos: ['operaciones_verificables', 'evaluacion_con_claves'], riesgo: 'alto' })
  const o7 = await observar(T4R8, null, { VERIFICACION_OBSERVACION: '1', VERCEL_ENV: 'production' })
  verificar(o5.llamadas.length === 0 && /omitido=revision_operativa llamadas=0/.test(o5.linea) && o6.llamadas.length === 0 && /seleccionadas=0/.test(o6.linea) && o7.llamadas.length === 0 && o7.linea === '',
    '6d. Nunca una segunda revisión pagada: con el modo operativo activo la observación se omite (cero llamadas); material cubierto por el cálculo sin contenido conceptual: cero llamadas; fuera de Preview no corre')
  verificar(/after\(async \(\) => \{\s*if \(!observacionDelTurno\) return\s*const linea = await observarVerificacion/.test(ruta) && /if \(observacionActiva\(\)\) \{/.test(ruta) && !/verificarSemantico|verificarContenido|verificarMaterial/.test(ruta),
    '6e. La ruta no espera a la observación: solo se programa en after(), después de la entrega, con su propia bandera; ni V2 ni V4 en el recorrido')

  // 7. Continuidad de fuentes en ediciones
  verificar(contenidoConservado(T3R8, T4R8) && !contenidoConservado(T3R8, quitado) && !contenidoConservado(T3R8, otroGrado) && !contenidoConservado(T3R8, T4R8.replace(/^Tema:.*$/m, 'Tema: Otro tema')),
    '7a. Herencia de fuentes solo si TODO el contenido anterior se conserva carácter por carácter, con el mismo grado, fase y tema')
  verificar(contenidoConservado(T3R8, T4R8, CTX4) && !contenidoConservado(T3R8, T4R8, { nivel: 'primaria', grado: 5, fase: 5 }) && !contenidoConservado(T3R8, T4R8, { nivel: null, grado: 6, fase: null })
    && !contenidoConservado(T3R8.replace(/^Fase:.*\n/m, ''), T4R8.replace(/^Fase:.*\n/m, ''), CTX4),
    '7c. Texto idéntico NO basta: si el contexto canónico del turno cambió, o no se puede demostrar que coincide con el del documento, no se hereda')
  const heredada = leerFuentesConfirmadas([{ tipo: 'acervo', identidad: 'ref:sep:programa-sintetico-fase-4', autoridad: 'curricular', titulo: 'Programa sintético', url: 'https://www.gob.mx/sep', pagina: 12, ciclo: null, edicionAnterior: false, nota: null, consultadoEn: '2026-12-22T00:00:00Z', heredada: true }])
  verificar(heredada.length === 1 && (heredada[0] as { heredada?: boolean }).heredada === true && /heredarFuentesDeEdicion\(referente\.texto, consolidadoEdicion\.texto, 'edicion'\)/.test(ruta) && ruta.includes("conversacionPropia() : null, referente, fuentesDelReferente, residualesDelReferente, procedenciaDelReferente)"),
    '7b. La fuente heredada (y los residuales vigentes) se leen de la fila canónica del servidor (RLS) en la misma lectura, nunca del cliente')

  // 8. Niveles de la entrega (sin semántica declarada)
  verificar(nivelesDeValidacion(T4R8, 0, 'diferida').endsWith('semantica_respaldada=0 semantica_validada=0 verificacion_semantica=diferida') && nivelesDeValidacion(T4R8, 0).endsWith('verificacion_semantica=no_aplica')
    && senalesDeRevision('La Independencia se debe a una sola causa.').includes('causal') && semanticaActiva({ CORRECCION_SEMANTICA: '1' } as never) && !semanticaActiva({} as never),
    '8a. La entrega declara la semántica «diferida» o «no aplica», nunca revisada ni validada; interruptor apagado por defecto')

  // 9. Selección conceptual por unidad (fase 1 del motor de calidad): sin IA, sin veredicto.
  {
    const { seleccionConceptual, lineaSeleccionConceptual, PRESUPUESTO_SELECCION } = await import('../lib/verificacion/seleccionConceptual')
    const { evaluarEvidencias, evidenciasDeInspeccion } = await import('../lib/acervo/anclas')
    const { incidenciasSemanticas, conSeleccionConceptual } = await import('../lib/chat/edicionParcial')
    const B = 'scripts/fixtures/'
    const C = JSON.parse(readFileSync(`${B}calidad/casos-conceptuales.json`, 'utf8')) as { perfiles: Record<string, never>; casos: { id: string; archivo: string; perfil: string; objetivo: { reactivo?: number; renglon?: string }; esperado: 'error' | 'control'; origen: string }[] }
    const paginas = readFileSync(`${B}fuentes/sep-consumacion-independencia.txt`, 'utf8').split(/^### /m).filter(Boolean).map((b) => { const [url, ...r] = b.split('\n'); return { url: url.trim(), legible: r.join('\n') } })
    const archivos = [...new Set(C.casos.map((c) => c.archivo))]
    const res = { errores: 0, nuevo: 0, anterior: 0, operativa: 0, controles: 0, controlesNuevo: 0, controlesAnterior: 0, controlesOperativa: 0, criticasRubrica: 0, determinista: 0, deterministaNuevo: 0 }
    let invariantes = true
    for (const archivo of archivos) {
      const texto = readFileSync(`${B}${archivo}`, 'utf8')
      const casos = C.casos.filter((c) => c.archivo === archivo)
      const perfil = C.perfiles[casos[0].perfil]
      const evaluadas = archivo.includes('independencia') ? evaluarEvidencias(evidenciasDeInspeccion(paginas, texto), texto).evaluadas : []
      const precision = (perfil as { tipos: string[] }).tipos.some((t) => ['factual', 'conceptual', 'tecnico_cientifico'].includes(t))
      const anterior = new Set(incidenciasSemanticas(texto, null, { precision }).slice(0, 12).map((x) => x.numero))
      const sel = seleccionConceptual(texto, { perfil, evaluadas })
      // Lo que REALMENTE recibe la revisión: incidencias deterministas ∪ unidades de reactivo seleccionadas (la prosa no se corrige en el flujo).
      const operativa = new Set(conSeleccionConceptual(incidenciasSemanticas(texto, null, { precision: false }), sel).map((x) => x.numero))
      // Invariantes: dentro del presupuesto (críticas hasta el techo), sin texto en la telemetría, sin veredicto.
      // Lo no crítico cabe en el presupuesto; lo crítico tiene su propio techo.
      invariantes &&= sel.seleccionadas.filter((u) => !u.critica).reduce((t, u) => t + u.tokens, 0) <= sel.presupuesto && sel.tokens <= Math.max(sel.presupuesto * PRESUPUESTO_SELECCION.techoCriticas, PRESUPUESTO_SELECCION.tope.alto) && !/[áéíóúñ¿]/i.test(lineaSeleccionConceptual(sel, 'prueba').replace(/^\[SELECCION_CONCEPTUAL\]/, '')) && sel.unidades.every((u) => !('veredicto' in u))
      for (const c of casos) {
        const u = c.objetivo.reactivo !== undefined ? sel.unidades.find((x) => x.reactivo === c.objetivo.reactivo) : sel.unidades.find((x) => !!c.objetivo.renglon && texto.slice(x.inicio, x.fin).includes(c.objetivo.renglon))
        const enNuevo = !!u && sel.seleccionadas.includes(u)
        const enAnterior = c.objetivo.reactivo !== undefined && anterior.has(c.objetivo.reactivo)
        const enOperativa = c.objetivo.reactivo !== undefined && operativa.has(c.objetivo.reactivo)
        if (c.id === 'L-rubrica-control') { res.criticasRubrica = sel.seleccionadas.filter((x) => x.critica).length; continue }
        if (c.esperado === 'error') { res.errores++; res.nuevo += +enNuevo; res.anterior += +enAnterior; res.operativa += +enOperativa; if (c.origen === 'determinista') { res.determinista++; res.deterministaNuevo += +enOperativa } }
        else { res.controles++; res.controlesNuevo += +enNuevo; res.controlesAnterior += +enAnterior; res.controlesOperativa += +enOperativa }
      }
    }
    console.info(`   corpus: selector ${res.nuevo}/${res.errores} · revisión operativa (reactivos) ${res.operativa}/${res.errores} · anterior ${res.anterior}/${res.errores}; controles: selector ${res.controlesNuevo}/${res.controles} · operativa ${res.controlesOperativa}/${res.controles} · anterior ${res.controlesAnterior}/${res.controles}`)
    verificar(invariantes && res.operativa >= res.anterior && res.operativa >= 7 && res.deterministaNuevo === res.determinista && res.controlesOperativa < res.controles / 2 && res.criticasRubrica === 0,
      '9a. Corpus real: lo que recibe la revisión (deterministas ∪ selección conceptual de reactivos) cubre al menos los errores del selector anterior (7/10 contra 4/10; la prosa no se corrige aún en el flujo), nunca pierde un defecto determinista, menos de la mitad de los controles y ninguna unidad crítica en una rúbrica correcta; dentro del presupuesto y sin texto en la telemetría')
    // Evidencia acotada: a lo sumo 3 extractos por unidad (los más graves primero), de 300 caracteres como máximo.
    {
      const ex = `📝 EXAMEN\nTema: Prueba\n\n1. ¿Qué afirma el texto sobre el río?\n\na) Uno\nb) Dos\nc) Tres\nd) Cuatro\n\n📋 CLAVE DE RESPUESTAS\n\n1. Respuesta correcta: b) Dos\n` + Array.from({ length: 6 }, (_, i) => `El río principal de la región número ${i + 1} nace en la sierra alta y desemboca en el golfo cercano.`).join('\n') + '\n'
      const lineas = ex.split('\n').filter((l) => l.startsWith('El río principal'))
      const evaluadas = lineas.map((oracion, i) => ({ clave: `I${i + 1}`, fuente: `https://ejemplo.gob.mx/p${i}`, procedencia: 'web_inspeccion', oracion, respaldo: `${oracion} ${'Texto adicional de la página oficial sobre la región. '.repeat(20)}`, valida: true, motivo: '', ancla: null, papel: 'explicacion' }))
      const s = seleccionConceptual(ex, { perfil: { tipos: ['factual'], riesgo: 'alto' } as never, evaluadas: evaluadas as never })
      const u = s.unidades.find((x) => x.reactivo === 1)!
      verificar(u.evidencias.length === PRESUPUESTO_SELECCION.evidenciasPorUnidad && u.evidencias.every((id) => (s.evidencias.find((e) => e.id === id)?.extracto.length ?? 0) <= PRESUPUESTO_SELECCION.extracto),
        '9e. Evidencia de páginas inspeccionadas acotada: como máximo 3 extractos pertinentes por unidad, de 300 caracteres o menos')
    }
    // Fase 2B: premisa estructural (frases propias de la prueba, no del corpus de evaluación).
    {
      const ex = (enunciado: string) => `📝 EXAMEN\nTema: Prueba\n\n1. ${enunciado}\n\na) Uno\nb) Dos\nc) Tres\nd) Cuatro\n\n📋 CLAVE DE RESPUESTAS\n\n1. Respuesta correcta: b) Dos\nLa respuesta es dos porque así lo indica el texto leído en clase durante la semana.\n`
      const premisa = (e: string) => seleccionConceptual(ex(e), { perfil: { tipos: ['factual'], riesgo: 'alto' } as never, evaluadas: [] }).unidades.find((u) => u.reactivo === 1)?.razones.includes('premisa') ?? false
      verificar(premisa('Los ríos de montaña siempre nacen en glaciares. ¿Qué río estudiamos en clase?')
          && !premisa('¿Cuántos lados tiene un hexágono regular dibujado en clase?') && !premisa('¿Cuáles son los colores en que se divide la luz blanca al pasar por un prisma?'),
        '9d. Premisa estructural: una afirmación completa antes de la pregunta abre la revisión del enunciado; una pregunta directa o una relativa común («en que») no')
    }
    // Estados de la evidencia (la ausencia no es falsedad; el respaldo no reduce la prioridad).
    const MAT = '📝 EXAMEN\n\n✏️ REACTIVOS\n\n1. ¿Qué proceso del ciclo del agua ocurre cuando el vapor se enfría en el cielo?\n\na) Evaporación\nb) Condensación\nc) Infiltración\n\n📋 CLAVE\n\n1. Respuesta: b) Condensación\nCuando el vapor de agua se enfría en la atmósfera se condensa en gotitas que forman las nubes, en 1850 según los registros.\n'
    const linea = MAT.split('\n').find((l) => l.startsWith('Cuando el vapor'))!
    const ev = (valida: boolean, motivo: string | null, respaldo: string) => [{ clave: 'E1', fuente: 'edu:x@1', procedencia: 'acervo' as const, oracion: linea, respaldo, valida, motivo, ancla: null, papel: 'explicacion' as const }]
    const FUENTE = 'Cuando el vapor de agua se enfría en la atmósfera se condensa en gotitas que forman las nubes, en 1950 según los registros.'
    const P = { tipos: ['conceptual'], riesgo: 'medio' } as never
    const base = seleccionConceptual(MAT, { perfil: P })
    const respaldada = seleccionConceptual(MAT, { perfil: P, evaluadas: ev(true, null, FUENTE) })
    const contradiccion = seleccionConceptual(MAT, { perfil: P, evaluadas: ev(false, 'dato sin respaldo en una misma oración del fragmento: 1850', FUENTE) })
    const insuficiente = seleccionConceptual(MAT, { perfil: P, evaluadas: ev(false, 'oración sin relación con el fragmento', 'La Secretaría publica materiales para todas las escuelas del país.') })
    const disponible = seleccionConceptual(MAT, { perfil: P, piezas: [{ clave: 'E1', extracto: '', fragmento: { identidad: 'edu:x', pagina: 3, encabezado: 'El ciclo del agua', texto: 'El vapor de agua se enfría y se condensa en gotitas que forman las nubes del cielo.' } } as never] })
    const u = (x: typeof base) => x.unidades.find((y) => y.reactivo === 1)!
    verificar(u(base).estadoEvidencia === 'sin_evidencia' && u(respaldada).estadoEvidencia === 'respaldo_comprobado' && u(contradiccion).estadoEvidencia === 'posible_contradiccion' && u(contradiccion).critica
        && u(insuficiente).estadoEvidencia === 'evidencia_insuficiente' && u(disponible).estadoEvidencia === 'evidencia_disponible' && u(respaldada).prioridad >= u(base).prioridad
        && contradiccion.evidencias.length === 1 && contradiccion.evidencias[0].extracto.includes('1950') && !u(base).critica,
      '9b. Evidencia por unidad desde el material real del turno, con su estado: sin evidencia (no es falsedad), respaldo comprobado (no reduce la prioridad), posible contradicción (crítica, con el extracto que la muestra), insuficiente y disponible (recuperada sin evaluar)')
    // Distractor que coincide con la fuente: posible segunda respuesta (calidad didáctica), nunca respaldo factual.
    const dis = seleccionConceptual(MAT, { perfil: P, evaluadas: [{ ...ev(false, 'distractor', 'La infiltración del agua de lluvia en el suelo alimenta los mantos acuíferos del cielo.')[0], oracion: 'c) Infiltración', papel: 'distractor' as const }] })
    verificar(u(dis).razones.includes('distractor_con_evidencia') === false && u(dis).estadoEvidencia === 'sin_evidencia',
      '9c. Un distractor sin coincidencia sustancial con la fuente no se trata como evidencia (no se atribuye respaldo a distractores)')
  }

  // 10. Fuente estructural canónica y fortalecimiento del motor (materiales reales del 25-dic y sintéticos)
  {
    const { estructuraDe, patronesDeOpciones, residualesDeTexto } = { ...(await import('../lib/verificacion/reactivos')), residualesDeTexto: residualesDe }
    const { renglonesEstructurales, evaluarEvidencias } = await import('../lib/acervo/anclas')
    const { fuentesDeCitas } = await import('../lib/acervo/citas')
    const { seleccionConceptual: sel } = await import('../lib/verificacion/seleccionConceptual')
    const { revisionSemanticaLocalizada, lineaRevisionSemantica, estadoDeRevision } = await import('../lib/chat/edicionParcial')
    const { CRITERIOS_CALIDAD, BLOQUE_CALIDAD_VERIFICABLE } = await import('../lib/verificacion/criterios')
    const E = (n: string) => readFileSync(`scripts/fixtures/estructura/${n}.txt`, 'utf8')
    const T1 = E('r28-t1-ciencias-fotosintesis-5'), T2 = E('r28-t2-matematicas-proporcionalidad-6'), T3 = E('r28-t3-lenguajes-narrativos-4'), T4 = E('r28-t4-historia-revolucion-5')
    const papeles = (t: string) => renglonesEstructurales(t).filter((r) => t.slice(r.inicio, r.fin).trim())
    // Completo: enunciado, 4 opciones, clave con letra existente y explicación (en línea o en la sección de claves).
    const completo = (t: string, n: number) => { const rs = estructuraDe(t).reactivos; const ex = renglonesEstructurales(t).filter((x) => x.papel === 'explicacion' && t.slice(x.inicio, x.fin).trim()); return rs.length === n && rs.every((r) => r.opciones.size === 4 && r.claves.some((c) => c.letra && r.opciones.has(c.letra)) && ex.some((x) => x.reactivo === r.numero)) }
    const lineasDe = (t: string, papel: string) => papeles(t).filter((r) => r.papel === papel).map((r) => t.slice(r.inicio, r.fin))
    verificar(completo(T1, 10) && lineasDe(T1, 'explicacion').length === 10 && lineasDe(T1, 'explicacion').every((l) => l.startsWith('Explicación:')) && !lineasDe(T1, 'enunciado').some((l) => l.startsWith('Explicación:')),
      '10a. T1 (Ciencias): los 10 reactivos completos (enunciado, 4 opciones, clave y explicación); las explicaciones en línea son «explicacion», nunca enunciado')
    const fragmentos3 = papeles(T3).filter((r) => r.papel === 'enunciado' && r.motivo === 'fragmento')
    verificar(completo(T3, 10) && fragmentos3.length >= 15 && papeles(T3).filter((r) => r.papel === 'enunciado' && /:\s*$/.test(T3.slice(r.inicio, r.fin))).every((r) => r.proposicion === null) && fragmentos3.every((r) => r.proposicion === null) && lineasDe(T3, 'enunciado').filter((l) => /^¿/.test(l)).length === 10 && !papeles(T3).some((r) => r.papel === 'fuera' && estructuraDe(T3).reactivos.some((x) => r.inicio >= x.inicio && r.inicio < x.fin)),
      '10b. T3 (Lenguajes): los 10 reactivos con fragmento, pregunta separada por líneas en blanco, opciones, clave de una sola letra y explicación; los fragmentos e instrucciones no son afirmaciones del material')
    const s4 = sel(T4, { perfil: { tipos: ['evaluacion_con_claves', 'factual', 'conceptual'], riesgo: 'alto' } as never, evaluadas: [], soloReactivos: true })
    verificar(completo(T4, 10) && s4.seleccionadas.length > 0 && s4.seleccionadas.every((u) => u.reactivo !== null && u.tokens > 40) && s4.unidades.filter((u) => u.reactivo !== null).length === 10,
      '10c. T4 (Historia): los 10 reactivos completos; la selección solo toma reactivos completos y la prosa no consume su presupuesto')
    verificar(!residualesDeTexto(T2).some((r) => r.reactivo === 9) && !auditarReactivos(T2).problemas.some((p) => p.numero === 9) && completo(T2, 12),
      '10d. T2 (Matemáticas): desaparece el falso positivo de R9 «(descuento ÷ precio original) × 100 = (90 ÷ 600) × 100 = 15 %»; los 12 reactivos completos')
    // Sintéticos independientes: formatos equivalentes y casos ambiguos.
    const multilinea = '✏️ REACTIVOS\n\n1. Observa la tabla:\n\n| Kilos | Precio |\n| 2 | 30 |\n| 4 | 60 |\n\n¿Cuánto cuestan 6 kilos?\n\na) 80\nb) 90\nc) 100\nd) 120\n\n2. ¿Qué describe mejor un ecosistema?\na) Un lugar donde viven\n   seres vivos que se relacionan entre sí y con su entorno\nb) Un grupo de animales\nc) Un tipo de clima\nd) Una montaña\n\n🔑 CLAVE\n\n1. b\nPorque 6 kilos cuestan 15 por kilo × 6 = 90.\n2. a'
    const m = estructuraDe(multilinea).reactivos
    verificar(m.length === 2 && m[0].opciones.size === 4 && m[0].enunciado.includes('¿Cuánto cuestan 6 kilos?') && m[0].enunciado.includes('| 2 | 30 |') && m[0].claves.some((c) => c.letra === 'b')
        && m[1].opciones.get('a')!.texto.includes('se relacionan entre sí') && multilinea.slice(m[1].opciones.get('a')!.inicio, m[1].opciones.get('a')!.fin).endsWith('con su entorno') && m[1].claves.some((c) => c.letra === 'a'),
      '10e. Sintéticos: tabla y pregunta en párrafos separados dentro del enunciado, opción de varias líneas (con su posición exacta), claves agrupadas de una sola letra')
    const ambiguo = '✏️ REACTIVOS\n\n1. Explica con tus palabras qué es la fotosíntesis.\n\nEsta actividad se califica con la rúbrica de la página siguiente y se entrega el viernes.\n\n2. ¿Cuál es la capital de Nayarit?\na) Tepic\nb) Guadalajara\nc) Colima\nRespuesta: a\nExplicación: Tepic es la capital del estado.\n\nRecuerda revisar tu ortografía antes de entregar.'
    const g = estructuraDe(ambiguo).reactivos
    verificar(g.length === 2 && !g[0].enunciado.includes('rúbrica') && g[0].fin < ambiguo.indexOf('Esta actividad') && g[1].claves.some((c) => c.letra === 'a') && (g[1].partes ?? []).some((p) => p.papel === 'explicacion') && g[1].fin < ambiguo.indexOf('Recuerda revisar'),
      '10f. Casos ambiguos: una pregunta abierta no absorbe la prosa que la sigue (no llegan opciones antes del siguiente reactivo) ni la explicación absorbe una indicación final separada')
    // Conservación: la lectura no altera el texto ni las posiciones.
    const zonasOk = [T1, T2, T3, T4].every((t) => zonasDeReactivos(t).every((z) => z.inicio >= 0 && z.fin <= t.length && z.inicio < z.fin) && estructuraDe(t).reactivos.every((r) => [...r.opciones.values()].every((o) => t.slice(o.inicio, o.fin).includes(o.texto.split(' ')[0]))))
    verificar(zonasOk, '10g. Posiciones exactas: zonas dentro del texto y cada opción ubicada en su renglón real (la lectura no altera el contenido)')
    // Igualdades: completas o no comprobables.
    const ig1 = igualdadesDe('Porcentaje = (90 ÷ 600) × 100 = 15'), ig2 = igualdadesDe('Total = 3 × 4 = 13'), ig3 = igualdadesDe('(precio ÷ 2) × 100 = 50 × 100 = 5000 %')
    verificar(ig1.verificadas === 1 && !ig1.incorrectas.length && ig2.incorrectas.length === 1 && !ig3.incorrectas.length && ig3.noComprobables >= 1,
      '10h. Igualdades: con un rótulo verbal se comprueba la cadena numérica completa (correcta o incorrecta); una cadena truncada por una expresión no interpretada es «no comprobable», nunca incorrecta')
    // Evidencia: ausencia ≠ contradicción; datos del ejercicio; complementaria sin anclas.
    const MAT = '✏️ REACTIVOS\n\n1. ¿Qué proceso ocurre cuando el vapor de agua se enfría en las nubes?\na) Evaporación\nb) Condensación\nc) Fusión\nRespuesta: b\nExplicación: Cuando el vapor de agua se enfría en las nubes se condensa en gotas y no regresa al suelo sin lluvia.'
    const linea = MAT.split('\n').find((l) => l.startsWith('Explicación:'))!
    const ev = (motivo: string, respaldo: string) => [{ clave: 'E1', fuente: 'x@1', procedencia: 'acervo' as const, oracion: linea, respaldo, valida: false, motivo, ancla: null, papel: 'explicacion' as const }]
    const u1 = (x: ReturnType<typeof sel>) => x.unidades.find((y) => y.reactivo === 1)!
    const P = { tipos: ['conceptual'], riesgo: 'alto' } as never
    const sinDato = sel(MAT, { perfil: P, evaluadas: ev('dato sin respaldo en una misma oración del fragmento: 1950', 'Los libros del ciclo escolar explican el ciclo del agua para todos los grados.') as never })
    const negacionDebil = sel(MAT, { perfil: P, evaluadas: ev('polaridad', 'El agua cambia de estado con la temperatura en muchos lugares del planeta y del país.') as never })
    verificar(u1(sinDato).estadoEvidencia === 'evidencia_insuficiente' && !u1(sinDato).critica && u1(negacionDebil).estadoEvidencia === 'evidencia_insuficiente' && !u1(negacionDebil).critica,
      '10i. Una cita rechazada no es contradicción: dato ausente del fragmento o negación que la fuente no trata → evidencia insuficiente, no crítica')
    const MAT2 = '✏️ REACTIVOS\n\n1. Si 3 cuadernos cuestan $24, ¿cuánto cuestan 7 cuadernos?\na) $48\nb) $56\nc) $63\nRespuesta: b\nExplicación: El precio unitario es $24 ÷ 3 = $8; entonces 7 × $8 = $56, porque la relación entre cantidad y precio es proporcional.'
    const l2 = MAT2.split('\n').find((l) => l.startsWith('Explicación:'))!
    const ev2 = evaluarEvidencias([{ clave: 'E1', fuente: 'x@1', procedencia: 'acervo', oracion: l2, respaldo: 'Cuando dos cantidades son proporcionales, la relación entre cantidad y precio se conserva: si una aumenta, la otra aumenta en la misma razón y el precio unitario no cambia.' }], MAT2).evaluadas
    verificar(ev2.length === 1 && !/dato sin respaldo/.test(ev2[0].motivo ?? ''),
      '10j. Los valores de un problema inventado (operan dentro del reactivo) no se exigen en la fuente: su fundamento curricular puede respaldarse')
    const pieza = (complementaria: boolean) => new Map([['E1', { clave: 'E1', extracto: '', complementaria, fragmento: { identidad: 'edu:sep:x', titulo: 'Libro', institucion: 'SEP', url: 'https://conocetuslibros.sep.gob.mx/x.pdf', pagina: 5, ciclo: '2026-2027', autoridad: 'factual', encabezado: '', texto: '' } }]]) as never
    const anclas = new Map([['E1', ['1:abc']]])
    const [comp] = fuentesDeCitas(pieza(true), '2026-2027', 'hoy', anclas), [prop] = fuentesDeCitas(pieza(false), '2026-2027', 'hoy', anclas)
    verificar(JSON.stringify(comp.anclas) === '[]' && /no respalda afirmaciones concretas/.test(comp.nota ?? '') && JSON.stringify(prop.anclas) === '["1:abc"]',
      '10k. Una fuente complementaria de otro grado se presenta como referencia, sin anclas (nunca respaldo específico ni herencia); la del grado conserva su respaldo')
    // Admisión realista y cobertura (una sola llamada, sin reintentos).
    const s1 = sel(T1, { perfil: { tipos: ['evaluacion_con_claves', 'tecnico_cientifico', 'conceptual'], riesgo: 'alto' } as never, evaluadas: [], soloReactivos: true })
    const responde = (omitir: number | null) => { const llamadas: number[][] = []; const cliente = { messages: { create: async (p: { messages: { content: string }[] }) => { const ns = [...p.messages[0].content.matchAll(/### Reactivo (\d+)\n/g)].map((x) => Number(x[1])); llamadas.push(ns); return { content: [{ type: 'text', text: JSON.stringify({ reactivos: ns.filter((n) => n !== omitir).map((numero) => ({ numero, veredicto: 'legitimo', dimension: 'conceptual', motivo: 'sin_defecto', problema: '', resolucion: 'no_aplica', impacto: 'ninguno', zonas: [] })) }) }], stop_reason: 'end_turn', usage: { input_tokens: 1, output_tokens: 1 } } } } } as never; return { cliente, llamadas } }
    const todo = { ...s1, seleccionadas: s1.unidades.filter((u) => u.reactivo !== null) }
    const a = responde(null)
    const ra = await revisionSemanticaLocalizada(a.cliente, T1, { seleccion: todo })
    const b = responde(s1.seleccionadas[0].reactivo)
    const rb = await revisionSemanticaLocalizada(b.cliente, T1, { seleccion: s1 })
    const tiempo = { messages: { create: async () => { throw new APIConnectionTimeoutError() } } } as never
    const rc = await revisionSemanticaLocalizada(tiempo, T1, { seleccion: s1 })
    const la = lineaRevisionSemantica(ra, 'chat'), lb = lineaRevisionSemantica(rb, 'chat'), lc = lineaRevisionSemantica(rc, 'chat')
    verificar(a.llamadas.length === 1 && a.llamadas[0].length < 10 && ra.tiempoEstimadoMs <= 14_000 && ra.omitidos.limite > 0 && /elegibles=10 enviadas=\d+ no_revisadas=0/.test(la) && estadoDeRevision(ra) === 'parcial'
        && b.llamadas.length === 1 && /no_revisadas=1/.test(lb) && estadoDeRevision(rb) === 'parcial' && !/cobertura=100/.test(lb)
        && /timeout=1/.test(lc) && /revisadas=0/.test(lc) && estadoDeRevision(rc) === 'no_realizada',
      '10l. Admisión por tiempo estimado (tokens, complejidad y rendimiento observado): los 10 reactivos de T1 no se envían juntos; una sola llamada; una unidad sin veredicto nunca cuenta como revisada (cobertura parcial); tiempo agotado → revisión no realizada, nada revisado')
    // Calidad pedagógica preventiva (observación, sin advertencias).
    const comparables = CRITERIOS_CALIDAD.find((c) => c.id === 'opciones_comparables')
    const p4 = patronesDeOpciones(T4)
    verificar(!!comparables && !comparables.defectos.length && BLOQUE_CALIDAD_VERIFICABLE.includes(comparables.texto) && /sin forzar una distribución exacta/.test(comparables.texto) && /calificadores absolutos/.test(BLOQUE_CALIDAD_VERIFICABLE) && /fragmentos originales, no adaptes obras conocidas/.test(BLOQUE_CALIDAD_VERIFICABLE)
        && p4.total === 10 && p4.correctaMasLarga >= 7 && !residualesDeTexto(T4).length,
      '10m. Criterios preventivos en el catálogo único (reparto de claves sin distribución rígida, opciones comparables, calificadores, originalidad); la pista de la opción más larga se mide (T4: correcta más larga en la mayoría) sin advertencia ni residual')
  }

  console.info('')
  if (fallos) { console.info(`${fallos} prueba(s) fallaron.`); process.exit(1) }
  console.info('Todas las pruebas pasaron.')
  process.exit(0)
})().catch((e) => { console.info('fallo:', e); process.exit(1) })
