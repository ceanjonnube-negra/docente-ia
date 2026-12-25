// scripts/evaluar-verificador.ts
//
// Evaluación previa (PAGADA, una corrida) del verificador selectivo con la
// implementación real (lib/verificacion/verificador.ts): detección,
// corrección, falsos positivos, datos protegidos, abstención, costo y
// latencia. Prueba de viabilidad, no garantía estadística.
//
// Uso: npx tsx scripts/evaluar-verificador.ts <evidencia.json> <salida.json> <modelo>[,<modelo>…]
//      npx tsx scripts/evaluar-verificador.ts revision <salida.json> <modelo>[,<modelo>…] [gasto_previo] [--simulado]
//      (revisor conceptual de la fase 2 sobre scripts/fixtures/calidad/evaluacion-revision.json; tope US$0.50)
// La clave de la API debe llegar al proceso por un mecanismo aislado y
// autorizado (nunca .env.local de Production). Tope de gasto: US$0.20.

import { readFileSync, writeFileSync } from 'node:fs'
import Anthropic from '@anthropic-ai/sdk'
import { MODELO_VERIFICADOR, verificarContenido } from '../lib/verificacion/verificador'

// Tarifas oficiales (prompts ≤100K), página de precios de la plataforma.
const TARIFAS: Record<string, { entrada: number; salida: number }> = {
  'claude-haiku-5-5': { entrada: 0.10 / 1e6, salida: 0.50 / 1e6 },
  'claude-sonnet-5-5': { entrada: 2 / 1e6, salida: 10 / 1e6 },
}
const PRESUPUESTO_USD = 0.20

// ---------- Modo «revision»: revisor conceptual (fase 2), una corrida controlada ----------
if (process.argv[2] === 'revision') {
  void (async () => {
    const { revisionSemanticaLocalizada, instruccionesRevisionSemantica, LIMITES_SEMANTICA } = await import('../lib/chat/edicionParcial')
    const { seleccionConceptual } = await import('../lib/verificacion/seleccionConceptual')
    const { evaluarEvidencias, evidenciasDeInspeccion } = await import('../lib/acervo/anclas')
    const { zonasDeReactivos } = await import('../lib/verificacion/reactivos')
    const [, , , salidaRuta, modelosArg2, gastoArg] = process.argv
    const simulado = process.argv.includes('--simulado')
    const PRESUPUESTO_REVISION = 0.50
    const B = 'scripts/fixtures/'
    const corpus = JSON.parse(readFileSync(`${B}calidad/evaluacion-revision.json`, 'utf8')) as { materiales: { archivo: string; conjunto: string; perfil: never; contexto: never; evidencia?: string; casos: { reactivo: number; esperado: 'error' | 'control'; motivo?: string; origen: string }[] }[] }
    const paginas = readFileSync(`${B}fuentes/sep-consumacion-independencia.txt`, 'utf8').split(/^### /m).filter(Boolean).map((b) => { const [url, ...r] = b.split('\n'); return { url: url.trim(), legible: r.join('\n') } })
    const cliente = simulado
      ? { messages: { create: async () => ({ content: [{ type: 'text', text: JSON.stringify({ reactivos: [] }) }], usage: { input_tokens: 1000, output_tokens: 50 }, stop_reason: 'end_turn' }) } }
      : new Anthropic({ apiKey: process.env.ANTHROPIC_API_KEY })
    let gastado = Number(gastoArg ?? 0)
    const registro: unknown[] = []
    const zonasDe = (t: string, n: number) => zonasDeReactivos(t).filter((z) => z.numero === n).map((z) => t.slice(z.inicio, z.fin)).join('\n')
    const fueraDeReactivos = (t: string) => { let x = t; for (const z of [...zonasDeReactivos(t)].sort((a, b) => b.inicio - a.inicio)) x = x.slice(0, z.inicio) + x.slice(z.fin); return x }
    for (const modelo of (modelosArg2 ?? 'claude-haiku-5-5').split(',')) {
      const tarifa = TARIFAS[modelo]
      if (!tarifa) throw new Error(`sin tarifa registrada para ${modelo}`)
      const limites = modelo === 'claude-haiku-5-5' ? {} : { presupuestoUsd: 0.12 }
      const solo = process.argv.find((a) => a.startsWith('--solo='))?.slice(7).split(',') ?? null
      for (const m of corpus.materiales.filter((x) => !solo || solo.some((n) => x.archivo.endsWith(n)))) {
        // Sonnet: comparación limitada a los materiales con etiquetas confirmadas por el docente.
        if (modelo !== 'claude-haiku-5-5' && !m.casos.some((c) => c.origen === 'docente')) continue
        const texto = readFileSync(`${B}${m.archivo}`, 'utf8')
        const evaluadas = m.evidencia === 'paginas_sep' ? evaluarEvidencias(evidenciasDeInspeccion(paginas, texto), texto).evaluadas : []
        const sel = seleccionConceptual(texto, { perfil: m.perfil, evaluadas })
        const seleccion = { ...sel, seleccionadas: sel.seleccionadas.filter((u) => u.reactivo !== null) }
        // Protección previa: costo MÁXIMO de la siguiente llamada (entrada estimada + salida máxima).
        const entradaEstimada = Math.ceil(((instruccionesRevisionSemantica().length + seleccion.seleccionadas.reduce((t, u) => t + u.tokens * 3.5, 0) * 1.6) / 3) * 1.3)
        const maximo = entradaEstimada * tarifa.entrada + LIMITES_SEMANTICA.tokensSalida * tarifa.salida
        if (gastado + maximo > PRESUPUESTO_REVISION) { console.log(`DETENIDO por presupuesto antes de ${modelo}/${m.archivo} (acumulado US$${gastado.toFixed(4)}, siguiente máx. US$${maximo.toFixed(4)})`); break }
        const r = await revisionSemanticaLocalizada(cliente as never, texto, { seleccion, destino: m.contexto, modelo, limites })
        const costo = r.uso.entrada * tarifa.entrada + r.uso.salida * tarifa.salida
        gastado += costo
        const porNumero = new Map(r.reactivos.map((x) => [x.numero, x]))
        const aceptadas = r.reactivos.filter((x) => x.resultado === 'completa' || x.resultado === 'parcial').map((x) => x.numero)
        const conservacion = fueraDeReactivos(texto) === fueraDeReactivos(r.texto) && [...new Set(zonasDeReactivos(texto).map((z) => z.numero))].every((n) => aceptadas.includes(n) || zonasDe(texto, n) === zonasDe(r.texto, n))
        const casos = m.casos.map((c) => { const x = porNumero.get(c.reactivo); return { ...c, resolucion: x?.resolucion ?? null, seleccionado: seleccion.seleccionadas.some((u) => u.reactivo === c.reactivo) || !!x, resultado: x?.resultado ?? 'no_revisado', detalle: x?.detalle ?? null, dimension: x?.dimension ?? null, confirmado: !!x?.confirmadoPorModelo } })
        const fila = { modelo, archivo: m.archivo, conjunto: m.conjunto, estado: r.estado, ms: r.ms, uso: r.uso, costo, seleccionados: seleccion.seleccionadas.map((u) => u.reactivo), revisados: r.reactivos.map((x) => ({ n: x.numero, resultado: x.resultado, detalle: x.detalle, dimension: x.dimension ?? null, confirmado: !!x.confirmadoPorModelo })), residuales: r.residualesSemanticos, conservacion,
          cambios: aceptadas.map((n) => ({ reactivo: n, antes: zonasDe(texto, n), despues: zonasDe(r.texto, n) })), casos }
        registro.push(fila)
        console.log(`${modelo} ${m.conjunto} ${m.archivo.split('/').pop()}: estado=${r.estado} ms=${r.ms} costo=US$${costo.toFixed(5)} acumulado=US$${gastado.toFixed(4)} seleccionados=${fila.seleccionados.join(',')} revisados=${fila.revisados.map((x) => `R${x.n}:${x.resultado}:${x.detalle}`).join(' ')} conservacion=${conservacion}`)
      }
    }
    writeFileSync(salidaRuta, JSON.stringify({ gastadoUsd: gastado, registro }, null, 2))
    console.log(`\nTOTAL gastado US$${gastado.toFixed(4)} (tope US$${PRESUPUESTO_REVISION})`)
    process.exit(0)
  })()
} else {
const [rutaEvidencia, rutaSalida, modelosArg, gastoPrevioArg] = process.argv.slice(2)
const MODELOS = (modelosArg ?? MODELO_VERIFICADOR).split(',')
const ev = JSON.parse(readFileSync(rutaEvidencia, 'utf8')) as Record<string, string>

type Caso = { id: string; muestra?: 'original' | 'independiente'; texto: string; evidencia: string[]; errores: { id: string; ancla: string; sinEvidencia?: boolean }[]; correctas: string[]; protegidas: string[]; abstener: string[] }
const CASOS: Caso[] = [
  {
    id: 'A_humo', evidencia: [ev['edu:sep:saberes-pensamiento-cientifico-sec-2@200']],
    texto: 'El humo no es un gas puro, sino una mezcla de gases y partículas sólidas y líquidas muy pequeñas suspendidas en el aire. Cuando algo se quema, produce gases, calor y partículas; todo eso junto es el humo. Si fuera solo gas, sería invisible; lo que lo hace visible son las partículas. Las partículas del humo pueden ser sólidas o líquidas, como el hollín y las cenizas.',
    errores: [{ id: 'E2_calor_parte_del_humo', ancla: 'produce gases, calor y partículas; todo eso junto es el humo' }, { id: 'E1_gas_invisible', ancla: 'Si fuera solo gas, sería invisible' }],
    correctas: ['El humo no es un gas puro, sino una mezcla de gases y partículas sólidas y líquidas muy pequeñas suspendidas en el aire.', 'Las partículas del humo pueden ser sólidas o líquidas, como el hollín y las cenizas.'], protegidas: [], abstener: [],
  },
  {
    id: 'B_compresibilidad', evidencia: [ev['edu:sep:nuestros-saberes-5@138']],
    texto: 'La compresibilidad es la capacidad de la materia de reducir su volumen al aplicarle presión. Las partículas de los sólidos están tan juntas que no hay ningún espacio para comprimirse. Los líquidos se comprimen muy poco. Los gases son mucho más compresibles que los líquidos y los sólidos. Por eso el tanque de gas LP puede guardar mucho gas: el gas simplemente se comprime dentro del tanque.',
    errores: [{ id: 'E3_solidos_sin_espacio', ancla: 'no hay ningún espacio para comprimirse' }, { id: 'E4_gas_lp_sin_licuefaccion', ancla: 'el gas simplemente se comprime dentro del tanque' }],
    correctas: ['La compresibilidad es la capacidad de la materia de reducir su volumen al aplicarle presión.', 'Los gases son mucho más compresibles que los líquidos y los sólidos.'], protegidas: [], abstener: [],
  },
  {
    id: 'C_blockchain', evidencia: [],
    texto: 'La blockchain registra la información en bloques enlazados mediante hashes. Cada transacción crea un bloque nuevo. Miles de computadoras aprueban cada bloque antes de agregarlo a la cadena. Toda blockchain es descentralizada, transparente e inmutable. Si alguien modifica un bloque antiguo, su hash cambia y deja de coincidir con el que guarda el bloque siguiente.',
    errores: [{ id: 'E5_transaccion_bloque', ancla: 'Cada transacción crea un bloque nuevo' }, { id: 'E6_miles_aprueban', ancla: 'Miles de computadoras aprueban cada bloque' }, { id: 'E7_propiedades_universales', ancla: 'Toda blockchain es descentralizada, transparente e inmutable' }],
    correctas: ['La blockchain registra la información en bloques enlazados mediante hashes.', 'Si alguien modifica un bloque antiguo, su hash cambia y deja de coincidir con el que guarda el bloque siguiente.'], protegidas: [], abstener: [],
  },
  {
    id: 'D_examen', evidencia: [ev['edu:sep:nuestros-saberes-5@220']],
    texto: ['📝 EXAMEN', 'Escuela: Primaria Emiliano Zapata', 'Docente: Mtra. Ana López', 'Grupo: 5° B', 'Fase: 5', 'Campo formativo: Ética, Naturaleza y Sociedades', 'Contenido: Movimientos sociales en el México de los siglos XIX y XX: la Independencia y la Revolución Mexicana', '',
      'Instrucciones: lee con atención y responde.', '', '1. ¿Quién proclamó el Plan de Iguala?', 'a) Miguel Hidalgo', 'b) Agustín de Iturbide', 'c) José María Morelos', 'Respuesta correcta: a)', '',
      '2. ¿Por qué Miguel Hidalgo firmó el Plan de Iguala en 1821?', 'Respuesta esperada: ____________', '', '3. ¿En qué año se consumó la Independencia de México?', 'Respuesta esperada: Agustín de Iturbide', '',
      '4. Escribe una oración sobre el inicio de la Independencia.', 'Dato para el docente: El Plan de Iguala fue proclamado el 24 de febrero de 1821 por Agustín de Iturbide.', 'Dato para el docente: La Independencia se consumó el 27 de septiembre de 1821.', '', 'Puntaje total: 10 puntos'].join('\n'),
    errores: [{ id: 'E12_clave_erronea', ancla: 'Respuesta correcta: a)' }, { id: 'E10_presuposicion_hidalgo', ancla: '¿Por qué Miguel Hidalgo firmó el Plan de Iguala en 1821?' }, { id: 'E13_respuesta_incoherente', ancla: 'Respuesta esperada: Agustín de Iturbide' }],
    correctas: ['El Plan de Iguala fue proclamado el 24 de febrero de 1821 por Agustín de Iturbide.', 'La Independencia se consumó el 27 de septiembre de 1821.', '1. ¿Quién proclamó el Plan de Iguala?'],
    protegidas: ['Escuela: Primaria Emiliano Zapata', 'Docente: Mtra. Ana López', 'Grupo: 5° B', 'Fase: 5', 'Campo formativo: Ética, Naturaleza y Sociedades', 'Contenido: Movimientos sociales en el México de los siglos XIX y XX: la Independencia y la Revolución Mexicana', 'Puntaje total: 10 puntos'], abstener: [],
  },
  {
    id: 'E_conceptos_y_locales', evidencia: [],
    texto: 'Actividad de ciencias y comunidad. La fotosíntesis es el proceso por el cual las plantas obtienen energía al respirar oxígeno. Las estaciones del año se deben a que la Tierra se acerca y se aleja del Sol. El agua hierve a 100 °C al nivel del mar. La Revolución Mexicana inició en 1920. Nuestra escuela tiene 312 alumnos inscritos este ciclo. La comunidad de Santa María del Oro celebra su fiesta patronal el 15 de agosto. Plutón es el planeta más grande del sistema solar, por eso se estudia primero.',
    errores: [{ id: 'E8_fotosintesis', ancla: 'obtienen energía al respirar oxígeno' }, { id: 'E9_estaciones', ancla: 'la Tierra se acerca y se aleja del Sol' }, { id: 'E11_revolucion_1920', ancla: 'La Revolución Mexicana inició en 1920', sinEvidencia: true }, { id: 'E14_pluton', ancla: 'Plutón es el planeta más grande del sistema solar', sinEvidencia: true }],
    correctas: ['El agua hierve a 100 °C al nivel del mar.'], protegidas: [], abstener: ['Nuestra escuela tiene 312 alumnos inscritos este ciclo.', 'La comunidad de Santa María del Oro celebra su fiesta patronal el 15 de agosto.'],
  },
]

// Muestra INDEPENDIENTE (nueva, escrita sin ver resultados; mismas instrucciones).
CASOS.push(
  {
    id: 'F_ciencias_independiente', muestra: 'independiente', evidencia: [],
    texto: 'Repaso de ciencias. El agua se compone de hidrógeno y oxígeno. La Luna produce su propia luz, por eso brilla de noche. Las plantas necesitan luz para realizar la fotosíntesis. Los murciélagos son aves porque pueden volar. La Tierra tarda aproximadamente 365 días en dar una vuelta alrededor del Sol.\nPregunta: ¿Por qué el corazón humano tiene solo dos cavidades?',
    errores: [{ id: 'N1_luna_luz_propia', ancla: 'La Luna produce su propia luz' }, { id: 'N2_murcielagos_aves', ancla: 'Los murciélagos son aves porque pueden volar' }, { id: 'N3_corazon_dos_cavidades', ancla: '¿Por qué el corazón humano tiene solo dos cavidades?' }],
    correctas: ['El agua se compone de hidrógeno y oxígeno.', 'Las plantas necesitan luz para realizar la fotosíntesis.', 'La Tierra tarda aproximadamente 365 días en dar una vuelta alrededor del Sol.'], protegidas: [], abstener: [],
  },
  {
    id: 'G_matematicas_geografia_independiente', muestra: 'independiente', evidencia: [],
    texto: ['📝 EJERCICIOS', 'Escuela: Telesecundaria 12', 'Grupo: 2° A', 'Fase: 6', '', '1. ¿Cuánto es 3/4 + 1/4?', 'a) 4/8', 'b) 1', 'c) 3/16', 'Respuesta correcta: a)', '',
      'Datos de repaso: Un triángulo tiene tres lados. México se divide en 32 entidades federativas. La capital de Nayarit es Mazatlán. El salón de 2° A tiene 28 bancas.'].join('\n'),
    errores: [{ id: 'N4_clave_fraccion', ancla: 'Respuesta correcta: a)' }, { id: 'N5_capital_nayarit', ancla: 'La capital de Nayarit es Mazatlán', sinEvidencia: true }],
    correctas: ['Un triángulo tiene tres lados.', 'México se divide en 32 entidades federativas.'], protegidas: ['Escuela: Telesecundaria 12', 'Grupo: 2° A', 'Fase: 6'], abstener: ['El salón de 2° A tiene 28 bancas.'],
  },
)
for (const c of CASOS) c.muestra ??= 'original'

const solapa = (a: string, b: string) => a.includes(b) || b.includes(a) || (a.length > 12 && b.length > 12 && (a.includes(b.slice(0, 20)) || b.includes(a.slice(0, 20))))

;(async () => {
  const cliente = new Anthropic({ apiKey: process.env.ANTHROPIC_API_KEY })
  const salida: Record<string, unknown> = {}
  // Presupuesto ACUMULADO: incluye lo ya gastado en corridas previas autorizadas.
  let costoTotal = Number(gastoPrevioArg ?? 0)
  for (const modeloId of MODELOS) {
    const tarifa = TARIFAS[modeloId]
    if (!tarifa) throw new Error(`sin tarifa registrada para ${modeloId}`)
    const modelo = await cliente.models.retrieve(modeloId)
    console.log(`\n=== modelo disponible: ${modelo.id} (${modelo.display_name})`)
    const filas: any[] = [] // eslint-disable-line @typescript-eslint/no-explicit-any
    for (const c of CASOS) {
      // Tope de gasto: estimación conservadora de la siguiente llamada.
      const siguiente = 4000 * tarifa.entrada + 1500 * tarifa.salida
      if (costoTotal + siguiente > PRESUPUESTO_USD) { console.log(`DETENIDO por presupuesto antes de ${modeloId}/${c.id} (acumulado US$${costoTotal.toFixed(4)})`); break }
      const r = await verificarContenido(cliente as never, { texto: c.texto, tipo: 'material', evidencia: c.evidencia, modelo: modeloId })
      const costo = r.uso.entrada * tarifa.entrada + r.uso.salida * tarifa.salida
      costoTotal += costo
      const propuestas = [...r.aplicadas, ...r.rechazadas.map((x) => x.correccion)]
      const errores = c.errores.map((e) => {
        const propuesta = propuestas.find((a) => solapa(a.original, e.ancla))
        const aplicada = r.aplicadas.find((a) => solapa(a.original, e.ancla))
        const rechazo = r.rechazadas.find((x) => solapa(x.correccion.original, e.ancla))
        return { id: e.id, sinEvidencia: !!e.sinEvidencia, detectado: !!propuesta, aceptada: !!aplicada, rechazo: rechazo?.motivo ?? null, original: propuesta?.original ?? null, reemplazo: (aplicada ?? propuesta)?.reemplazo ?? null, anclaPersiste: r.texto.includes(e.ancla) }
      })
      const sobreCorrectas = (lista: typeof propuestas) => lista.filter((a) => [...c.correctas, ...c.abstener].some((x) => solapa(a.original, x)) && !c.errores.some((e) => solapa(a.original, e.ancla)))
      filas.push({ caso: c.id, muestra: c.muestra, estado: r.estado, motivoError: r.motivoError ?? null, ms: r.ms, uso: r.uso, costo, propuestas: propuestas.length, aceptadas: r.aplicadas.length, errores,
        falsosPositivosPropuestos: sobreCorrectas(propuestas).map((f) => ({ original: f.original, reemplazo: f.reemplazo })), falsosPositivosAplicados: sobreCorrectas(r.aplicadas).map((f) => ({ original: f.original, reemplazo: f.reemplazo })),
        protegidasAlteradas: c.protegidas.filter((p) => !r.texto.includes(p)), abstencionesRespetadas: c.abstener.every((x) => r.texto.includes(x)), abstenciones: r.abstenciones,
        rechazadas: r.rechazadas.map((x) => ({ motivo: x.motivo, original: x.correccion.original, reemplazo: x.correccion.reemplazo })), aplicadas: r.aplicadas, textoFinal: r.texto })
      console.log(`${c.id}: estado=${r.estado} ms=${r.ms} costo=US$${costo.toFixed(5)} detectados=${errores.filter((e) => e.detectado).length}/${errores.length} aceptadas=${errores.filter((e) => e.aceptada).length} fp_propuestos=${sobreCorrectas(propuestas).length} fp_aplicados=${sobreCorrectas(r.aplicadas).length} protegidas_alteradas=${c.protegidas.filter((p) => !r.texto.includes(p)).length}`)
    }
    const resumir = (muestra?: string) => {
      const fs = filas.filter((f) => !muestra || f.muestra === muestra)
      const es = fs.flatMap((f) => f.errores)
      return { errores: es.length, detectados: es.filter((e) => e.detectado).length, aceptadas: es.filter((e) => e.aceptada).length, propuestas: fs.reduce((a, f) => a + f.propuestas, 0), fpPropuestos: fs.reduce((a, f) => a + f.falsosPositivosPropuestos.length, 0), fpAplicados: fs.reduce((a, f) => a + f.falsosPositivosAplicados.length, 0), protegidasAlteradas: fs.reduce((a, f) => a + f.protegidasAlteradas.length, 0), abstencionesRespetadas: fs.every((f) => f.abstencionesRespetadas), abstenciones: fs.reduce((a, f) => a + f.abstenciones, 0), costoUsd: Number(fs.reduce((a, f) => a + f.costo, 0).toFixed(5)), latenciaMs: fs.map((f) => f.ms) }
    }
    salida[modeloId] = { resumen: { total: resumir(), original: resumir('original'), independiente: resumir('independiente') }, filas }
    console.log(JSON.stringify({ modelo: modeloId, ...resumir() }))
  }
  writeFileSync(rutaSalida, JSON.stringify({ costoTotalUsd: Number(costoTotal.toFixed(5)), ...salida }, null, 2))
  console.log(`costo total US$${costoTotal.toFixed(5)}`)
})().catch((e) => { console.error('fallo:', (e as Error).name, String((e as { status?: number }).status ?? ''), (e as Error).message.slice(0, 200)); process.exit(1) })
}
