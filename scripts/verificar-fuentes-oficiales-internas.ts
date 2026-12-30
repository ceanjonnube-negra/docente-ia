// scripts/verificar-fuentes-oficiales-internas.ts
//
// Optimización de fuentes oficiales:
//   1. Política única (lib/acervo/politicaFuentes.ts): sin cambios; ninguna
//      referencia curricular suprime la búsqueda (el respaldo curricular lo da
//      el cotejo documental, scripts/verificar-cotejo-curricular.ts).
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
import { politicaDeRecuperacion, type PoliticaRecuperacion, type SuficienciaAcervo } from '../lib/acervo/politicaFuentes'
import { edicionDeDocumento, normalizarParaPasajes, seleccionarFuentesExternas, type Inspeccion } from '../lib/asistente/fuentesExternas'
import { leerFuenteOficialExterna } from '../lib/asistente/fuentesConfirmadas'

let fallos = 0
function verificar(condicion: boolean, mensaje: string) {
  console.log(`${condicion ? '✓' : '✗'} ${mensaje}`)
  if (!condicion) fallos++
}

// Copia literal de la política anterior: fuera de la planeación nada cambia.
function politicaAnterior(o: { material: boolean; explicita: boolean; vigencia: boolean; normativa: boolean; nivel0: boolean; acervo: SuficienciaAcervo | 'no_consultado' }): PoliticaRecuperacion {
  if (o.normativa) return { externa: o.nivel0, motivo: 'normativa' }
  if (o.vigencia) return { externa: true, motivo: 'vigencia' }
  if (o.explicita) return o.acervo === 'suficiente' ? { externa: false, motivo: 'acervo_suficiente' } : o.acervo === 'parcial' ? { externa: true, motivo: 'acervo_parcial' } : { externa: true, motivo: 'acervo_insuficiente' }
  if (!o.material && o.nivel0) return { externa: true, motivo: 'nivel0' }
  return { externa: false, motivo: 'sin_solicitud' }
}

console.log('\n== 3. Política de fuentes: la anterior, sin cambios')
let iguales = 0
let total = 0
for (const material of [false, true]) for (const explicita of [false, true]) for (const vigencia of [false, true]) for (const normativa of [false, true]) for (const nivel0 of [false, true]) for (const acervo of ['suficiente', 'parcial', 'insuficiente', 'no_consultado'] as const) {
  const o = { material, explicita, vigencia, normativa, nivel0, acervo }
  total++
  if (JSON.stringify(politicaDeRecuperacion(o)) === JSON.stringify(politicaAnterior(o)) ) iguales++
}
verificar(iguales === total, `3a. ${iguales}/${total} combinaciones idénticas a la política anterior (factuales, normativas y vigentes intactas)`)
const politica = readFileSync(new URL('../lib/acervo/politicaFuentes.ts', import.meta.url), 'utf8')
const ruta = readFileSync(new URL('../app/api/chat/route.ts', import.meta.url), 'utf8')
verificar(!politica.includes('suficienciaCurricularDelAcervo') && !politica.includes('planeacion') && !ruta.includes('suficienciaCurricularDelAcervo') && !ruta.includes("acervoConsultado && clasificacion.intencion_principal === 'planeacion_generar'"), '3b. Sin criterio de suficiencia curricular: una referencia canónica no suprime la búsqueda de una planeación')
verificar(ruta.includes('c.url = seleccion.equivalentes.get(c.url) ?? c.url'), '3c. Las citas de una URL repetida respaldan a la fuente que se muestra')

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
