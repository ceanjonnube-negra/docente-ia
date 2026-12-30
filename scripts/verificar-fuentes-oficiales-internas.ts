// scripts/verificar-fuentes-oficiales-internas.ts
//
// Optimización de fuentes oficiales:
//   1. Política única (lib/acervo/politicaFuentes.ts): una planeación con la
//      referencia curricular oficial de su fase en el acervo no repite la
//      búsqueda externa del mismo programa; sin ella, o con datos vigentes,
//      la búsqueda sigue. Fuera de la planeación, la política no cambia.
//   2. Identidad documental (lib/asistente/fuentesExternas.ts): las URL con
//      el mismo archivo (huella SHA-256) son un solo documento; un avance
//      preliminar no se muestra junto a su edición definitiva. Huellas y
//      extractos reales de los cuatro PDF de la planeación de iPhone del
//      2026-12-30 (dos copias del Programa Sintético de la Fase 4 y dos del
//      Avance), sin los PDF.
//
// Sin red, sin credenciales, sin IA:
//   npx tsx scripts/verificar-fuentes-oficiales-internas.ts

import { readFileSync } from 'node:fs'
import { politicaDeRecuperacion, suficienciaCurricularDelAcervo, suficienciaDelAcervo, type PoliticaRecuperacion, type SuficienciaAcervo } from '../lib/acervo/politicaFuentes'
import { edicionDeDocumento, normalizarParaPasajes, seleccionarFuentesExternas, type Inspeccion } from '../lib/asistente/fuentesExternas'
import { leerFuenteOficialExterna } from '../lib/asistente/fuentesConfirmadas'
import type { EvidenciaAcervo, PiezaEvidencia } from '../lib/acervo/evidencia'

let fallos = 0
function verificar(condicion: boolean, mensaje: string) {
  console.log(`${condicion ? '✓' : '✗'} ${mensaje}`)
  if (!condicion) fallos++
}

const PROGRAMA_ECLIPSES = 'Sistema Tierra-Luna-Sol: interacciones, cambios y regularidades. Indaga la formación de eclipses de Sol y de Luna, y describe las similitudes y diferencias entre ellos.'
const PROGRAMA_GENERICO = 'Programa sintético. Saberes y Pensamiento Científico. Los PDA del programa se organizan por contenido.'
const pieza = (autoridad: 'curricular' | 'factual', complementaria = false, texto = PROGRAMA_ECLIPSES): PiezaEvidencia => ({ clave: autoridad === 'curricular' ? 'C1' : 'E1', fragmento: { identidad: autoridad === 'curricular' ? 'ref:sep:programa-sintetico-fase-4' : 'edu:sep:nuestros-saberes-4', autoridad, encabezado: '', texto } as never, extracto: '', ...(complementaria ? { complementaria: true } : {}) })
// Pertinencia de prueba: núcleo del turno del iPhone (sistema+tierra+luna+sol) y un subtema distintivo.
const pertinenciaIphone = { nucleo: ['sistema', 'tierra', 'luna', 'sol'], distintivos: ['eclipses'], requeridos: 1, genericos: 12, faltantes: null, encuadre: [] }
const evidencia = (piezas: PiezaEvidencia[], fase: number | null = 4, pertinencia: object | undefined = pertinenciaIphone) => ({ piezas, terminos: [], fase, contexto: {} as never, cicloVigente: '2026-2027', ms: 0, recuperados: piezas.length, pertinencia }) as EvidenciaAcervo

// Copia literal de la política anterior: fuera de la planeación nada cambia.
function politicaAnterior(o: { material: boolean; explicita: boolean; vigencia: boolean; normativa: boolean; nivel0: boolean; acervo: SuficienciaAcervo | 'no_consultado' }): PoliticaRecuperacion {
  if (o.normativa) return { externa: o.nivel0, motivo: 'normativa' }
  if (o.vigencia) return { externa: true, motivo: 'vigencia' }
  if (o.explicita) return o.acervo === 'suficiente' ? { externa: false, motivo: 'acervo_suficiente' } : o.acervo === 'parcial' ? { externa: true, motivo: 'acervo_parcial' } : { externa: true, motivo: 'acervo_insuficiente' }
  if (!o.material && o.nivel0) return { externa: true, motivo: 'nivel0' }
  return { externa: false, motivo: 'sin_solicitud' }
}

console.log('\n== 1. Suficiencia curricular del acervo (planeación)')
verificar(suficienciaCurricularDelAcervo(evidencia([pieza('curricular')])) === 'suficiente', '1a. Fragmento propio del programa de la fase que trata el tema y su subtema distintivo → suficiente')
verificar(suficienciaCurricularDelAcervo(evidencia([pieza('curricular', false, PROGRAMA_GENERICO)])) === 'insuficiente', '1a2. Fragmento del programa que solo coincide en términos genéricos (programa, PDA, campo) → insuficiente: la búsqueda sigue')
verificar(suficienciaCurricularDelAcervo(evidencia([pieza('curricular', false, 'Sistema Tierra-Luna-Sol: movimientos de rotación y traslación.')])) === 'insuficiente', '1a3. Trata el tema central pero no el subtema distintivo requerido → insuficiente')
verificar(suficienciaCurricularDelAcervo(evidencia([pieza('curricular')], 4, { nucleo: [], distintivos: [], requeridos: 0, genericos: 0, faltantes: null })) === 'insuficiente' && suficienciaCurricularDelAcervo({ ...evidencia([pieza('curricular')]), pertinencia: undefined }) === 'insuficiente', '1a4. Sin criterios de pertinencia (sin núcleo ni distintivos) → insuficiente')
verificar(suficienciaCurricularDelAcervo(evidencia([pieza('curricular', true)])) === 'insuficiente', '1b. Solo referencia complementaria (otro grado o fase) → insuficiente')
verificar(suficienciaCurricularDelAcervo(evidencia([pieza('factual')])) === 'insuficiente' && suficienciaCurricularDelAcervo(null) === 'insuficiente' && suficienciaCurricularDelAcervo(evidencia([pieza('curricular')], null)) === 'insuficiente', '1c. Sin referencia curricular, sin evidencia o sin fase → insuficiente')
verificar(suficienciaDelAcervo(evidencia([pieza('curricular')])) === 'insuficiente', '1d. Para un material, el programa solo sigue sin respaldar contenido factual (regla sin cambios)')

console.log('\n== 2. Política: planeación')
const base = { material: false, planeacion: true, explicita: false, vigencia: false, normativa: false, nivel0: true }
const sin = politicaDeRecuperacion({ ...base, acervo: 'suficiente' })
verificar(!sin.externa && sin.motivo === 'acervo_suficiente', '2a. Nivel0 pide la consulta oficial y el acervo trae el programa: no se repite la búsqueda externa')
verificar(!politicaDeRecuperacion({ ...base, explicita: true, acervo: 'suficiente' }).externa, '2b. También si el docente pidió fuentes oficiales: el acervo las atiende')
verificar(politicaDeRecuperacion({ ...base, acervo: 'insuficiente' }).externa && politicaDeRecuperacion({ ...base, nivel0: false, explicita: true, acervo: 'insuficiente' }).externa, '2c. Sin la referencia en el acervo: la búsqueda sigue (Nivel0 o pedido explícito)')
verificar(!politicaDeRecuperacion({ ...base, nivel0: false, acervo: 'insuficiente' }).externa, '2d. Sin pedido ni intención: sin búsqueda (como antes)')
verificar(politicaDeRecuperacion({ ...base, vigencia: true, acervo: 'suficiente' }).externa, '2e. Datos vigentes o recientes: la búsqueda sigue aunque el acervo traiga el programa')
verificar(politicaDeRecuperacion({ ...base, normativa: true, acervo: 'suficiente' }).motivo === 'normativa', '2f. Consulta normativa: conserva su camino')

console.log('\n== 3. Política: fuera de la planeación, idéntica a la anterior')
let iguales = 0
let total = 0
for (const material of [false, true]) for (const explicita of [false, true]) for (const vigencia of [false, true]) for (const normativa of [false, true]) for (const nivel0 of [false, true]) for (const acervo of ['suficiente', 'parcial', 'insuficiente', 'no_consultado'] as const) {
  const o = { material, explicita, vigencia, normativa, nivel0, acervo }
  total++
  if (JSON.stringify(politicaDeRecuperacion(o)) === JSON.stringify(politicaAnterior(o)) && JSON.stringify(politicaDeRecuperacion({ ...o, planeacion: false })) === JSON.stringify(politicaAnterior(o))) iguales++
}
verificar(iguales === total, `3a. ${iguales}/${total} combinaciones idénticas a la política anterior`)
let planeacionSinAcervo = 0
for (const explicita of [false, true]) for (const vigencia of [false, true]) for (const nivel0 of [false, true]) for (const acervo of ['insuficiente', 'no_consultado'] as const) {
  const o = { material: false, explicita, vigencia, normativa: false, nivel0, acervo }
  if (JSON.stringify(politicaDeRecuperacion({ ...o, planeacion: true })) === JSON.stringify(politicaAnterior(o))) planeacionSinAcervo++
}
verificar(planeacionSinAcervo === 16, `3b. Planeación sin la referencia en el acervo o con el acervo apagado: ${planeacionSinAcervo}/16 como antes`)

console.log('\n== 4. Ruta: activación del acervo y procedencia')
const ruta = readFileSync(new URL('../app/api/chat/route.ts', import.meta.url), 'utf8')
const rama = ruta.indexOf("} else if (acervoConsultado && clasificacion.intencion_principal === 'planeacion_generar'")
verificar(rama > 0 && ruta.slice(rama, rama + 900).includes('suficienciaCurricularDelAcervo(evidenciaAcervo)') && ruta.slice(rama, rama + 900).includes('requiereConsultaOficial = p.externa'), '4a. La planeación decide la búsqueda con el acervo ya recuperado, en la misma política')
verificar(/let acervoConsultado = false\n\s+if \(acervoActivo\(\) && contextoEducativoDelTurno && !soloEstructural\)/.test(ruta) && ruta.indexOf('acervoConsultado = true') < rama, '4b. Solo con el acervo consultado (bandera de activación y contexto educativo intactos)')
verificar(ruta.indexOf(rama > 0 ? 'construirHerramientaConsultaOficial(' : '\u0000') > rama, '4c. La herramienta de búsqueda se arma después: sin búsqueda, no se ofrece')
verificar(ruta.includes('c.url = seleccion.equivalentes.get(c.url) ?? c.url'), '4d. Las citas de una URL repetida respaldan a la fuente que se muestra')

console.log('\n== 5. Identidad documental: los cuatro PDF reales')
type Doc = { url: string; formato: 'pdf'; titulo: string | null; ultimaReforma: string | null; huella: string; extracto: string }
const docs = (JSON.parse(readFileSync(new URL('./fixtures/fuentes/programa-sintetico-fase-4-ediciones.json', import.meta.url), 'utf8')) as { documentos: Doc[] }).documentos
const [def06, def09, av23, av22] = docs
const inspeccion = (d: Doc, huella: string | null = d.huella): Inspeccion => ({ url: d.url, formato: d.formato, titulo: d.titulo, ultimaReforma: d.ultimaReforma, texto: normalizarParaPasajes(d.extracto), legible: d.extracto, ...(huella ? { huella } : {}) })
const respuesta = readFileSync(new URL('./fixtures/curriculo/planeacion-tierra-luna-sol-modelo.txt', import.meta.url), 'utf8')
const seleccionar = (lista: Doc[], o: { historico?: boolean; huellas?: Map<string, string | undefined> } = {}) => seleccionarFuentesExternas({
  resultados: new Map(lista.map((d) => [d.url, 'Programa Sintético Fase 4'])), citadas: new Set(lista.map((d) => d.url)),
  inspecciones: new Map(lista.map((d) => [d.url, inspeccion(d, o.huellas?.has(d.url) ? o.huellas.get(d.url) ?? null : d.huella)])), respuesta, historico: !!o.historico, consultadoEn: '2026-12-30T19:21:00.000Z',
})
verificar(def06.huella === def09.huella && av22.huella === av23.huella && def06.huella !== av22.huella, '5a. Huellas reales: 2024/06 = 2024/09 (mismo archivo) y 2022/12 = 2023/02; programa ≠ avance')
const ed = docs.map((d) => edicionDeDocumento(d.url, inspeccion(d)))
verificar(ed.every((e) => e.referencia === 'ref:sep:programa-sintetico-fase-4') && !ed[0].avance && !ed[1].avance && ed[2].avance && ed[3].avance, '5b. Los cuatro son de la referencia del Programa Sintético de la Fase 4; dos son avances (por su propio inicio)')
const s = seleccionar(docs)
verificar(s.fuentes.length === 1 && s.fuentes[0].url === def06.url && s.fuentes[0].titulo.startsWith('Programa de Estudio para la Educación Primaria: Programa Sintético de la Fase 4'), `5c. Se muestra UNA fuente: la edición definitiva, con el URL y el título canónicos (${s.fuentes.length})`)
verificar(s.descartadas.filter((d) => d.motivo === 'mismo_documento').length === 2 && s.descartadas.filter((d) => d.motivo === 'avance_con_edicion_definitiva').length === 1, '5d. Descartadas: dos por ser el mismo archivo y el avance por existir la edición definitiva')
verificar(s.equivalentes.get(def09.url) === def06.url && s.equivalentes.size === 2, '5e. La copia 2024/09 remite a la 2024/06 (sus citas la respaldan)')
const h = seleccionar(docs, { historico: true })
verificar(h.fuentes.length === 2 && h.fuentes.some((f) => f.titulo.includes('avance preliminar, no es la edición definitiva')) && h.fuentes.some((f) => f.url === def06.url), '5f. Si se pide la comparación: definitiva y UN avance, rotulado como avance preliminar')
const solo = seleccionar([av23, av22])
verificar(solo.fuentes.length === 1 && solo.fuentes[0].titulo.includes('avance preliminar, no es la edición definitiva'), '5g. Solo hay avances: se muestra uno, rotulado (nunca como edición definitiva)')
const distintos = seleccionar([def06, def09], { huellas: new Map([[def09.url, 'f'.repeat(64)]]) })
verificar(distintos.fuentes.length === 2 && distintos.equivalentes.size === 0, '5h. Sin huella común no hay identidad comprobable: dos documentos, nunca fusionados')
const sinHuella = seleccionar([def06, def09], { huellas: new Map([[def06.url, undefined], [def09.url, undefined]]) })
verificar(sinHuella.fuentes.length === 2 && sinHuella.equivalentes.size === 0, '5i. Sin huella (inspección anterior o fallida): no se fusionan')
verificar([...s.fuentes, ...h.fuentes, ...solo.fuentes].every((f) => JSON.stringify(leerFuenteOficialExterna(JSON.parse(JSON.stringify(f)))) === JSON.stringify(f)), '5j. Las fuentes siguen el contrato de fuentes confirmadas (procedencia sellada)')

console.log(`\n${fallos === 0 ? 'Todas las verificaciones pasaron.' : `${fallos} verificación(es) fallaron.`}`)
process.exit(fallos === 0 ? 0 : 1)
