// scripts/verificar-semantica.ts
//
// Verificación posterior a la entrega (V4 como observación), igualdades
// explícitas en explicaciones, alfabetos mezclados y continuidad de fuentes,
// con respuestas SIMULADAS del verificador (tomadas de la evaluación real del
// 22-dic-2026), sin red ni costo:
//   npx tsx scripts/verificar-semantica.ts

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
  verificar(heredada.length === 1 && (heredada[0] as { heredada?: boolean }).heredada === true && /heredarFuentesDeEdicion\(referente\.texto, consolidadoEdicion\.texto, 'edicion'\)/.test(ruta) && ruta.includes("conversacionPropia() : null, referente, fuentesDelReferente, residualesDelReferente)"),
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

  console.info('')
  if (fallos) { console.info(`${fallos} prueba(s) fallaron.`); process.exit(1) }
  console.info('Todas las pruebas pasaron.')
  process.exit(0)
})().catch((e) => { console.info('fallo:', e); process.exit(1) })
