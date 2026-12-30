// scripts/verificar-identidad-curricular-canonica.ts
//
// Identidad curricular canónica: los contenidos y PDA de una planeación se
// seleccionan por el identificador de su fila del catálogo y conservan sus
// títulos oficiales íntegros, aunque contengan «;» (el separador de las
// líneas «Contenidos:» y «PDA:» del resumen). Catálogo REAL de la Fase 4
// (primaria, 3.º y 4.º; versión en estado 'borrador') exportado de E2E en
// solo lectura, cargado por el mismo cargador de la app
// (cargarCandidatosCatalogo), y el texto real del modelo de la planeación
// «Detectives de sombras» (Tierra-Luna-Sol, iPhone 2026-12-30).
//
// Sin red, sin credenciales, sin IA:
//   npx tsx scripts/verificar-identidad-curricular-canonica.ts

import { readFileSync } from 'node:fs'
import type { SupabaseClient } from '@supabase/supabase-js'
import { cargarCandidatosCatalogo, type CandidatoCurricularPlaneacion, type CargaCurricularGrupo, type ResultadoContextoCurricularPlaneacion } from '../lib/planeacion/resolverCurricularPlaneacion'
import { completarBorradorCurricular, entradasCurricularesDelResumen } from '../lib/planeacion/completarBorradorCurricular'
import { decidirCurricularAprobacion } from '../lib/planeacion/curricularAprobacion'
import { extraerResumenBorrador } from '../lib/planeacion/extraerBorrador'
import { reconocerCandidatosPorTexto, unirFragmentosDelCatalogo } from '../lib/planeacion/validarSeleccionCurricularPlaneacion'
import { ROTULO_PENDIENTE_VALIDACION, ROTULO_OFICIAL_VIGENTE, ROTULO_PROPUESTA_NO_VERIFICADA } from '../lib/planeacion/identidadCurricularVisibleBorrador'
import type { ContextoCurricularGrupo } from '../lib/curriculo/resolverContextoCurricularGrupo'

let fallos = 0
function verificar(condicion: boolean, mensaje: string) {
  console.log(`${condicion ? '✓' : '✗'} ${mensaje}`)
  if (!condicion) fallos++
}

type Grado = { curriculoGradoId: string; campos: { id: string; clave: string; nombre: string }[]; contenidos: { id: string; titulo: string; campoFormativoId: string }[]; pda: { curriculoPdaGradoId: string; curriculoPdaId: string; texto: string; contenidoId: string }[] }
const fixture = JSON.parse(readFileSync(new URL('./fixtures/curriculo/catalogo-fase4-primaria.json', import.meta.url), 'utf8')) as { curriculoVersionId: string; curriculoFaseId: string; grados: Record<'3' | '4', Grado> }
const modeloTierraLunaSol = readFileSync(new URL('./fixtures/curriculo/planeacion-tierra-luna-sol-modelo.txt', import.meta.url), 'utf8')
const TIERRA_LUNA_SOL = '0eccc6fb'

// Tablas del catálogo (ambos grados) tal como las lee la app.
type Fila = Record<string, unknown>
const tablas: Record<string, Fila[]> = { curriculo_contenido: [], curriculo_pda_grado: [], curriculo_pda: [] }
for (const g of Object.values(fixture.grados)) {
  for (const c of g.contenidos) if (!tablas.curriculo_contenido.some((x) => x.id === c.id)) tablas.curriculo_contenido.push({ id: c.id, titulo: c.titulo, campo_formativo_id: c.campoFormativoId, curriculo_version_id: fixture.curriculoVersionId, fase_id: fixture.curriculoFaseId })
  for (const p of g.pda) {
    tablas.curriculo_pda_grado.push({ id: p.curriculoPdaGradoId, curriculo_pda_id: p.curriculoPdaId, contenido_id: p.contenidoId, curriculo_grado_id: g.curriculoGradoId, curriculo_version_id: fixture.curriculoVersionId })
    if (!tablas.curriculo_pda.some((x) => x.id === p.curriculoPdaId)) tablas.curriculo_pda.push({ id: p.curriculoPdaId, texto: p.texto })
  }
}
class Consulta {
  private filtros: ((f: Fila) => boolean)[] = []
  constructor(private tabla: string) {}
  select() { return this }
  eq(col: string, val: unknown) { this.filtros.push((f) => f[col] === val); return this }
  in(col: string, vals: unknown[]) { this.filtros.push((f) => vals.includes(f[col])); return this }
  then<T>(ok: (v: { data: Fila[]; error: null }) => T) { return Promise.resolve({ data: (tablas[this.tabla] ?? []).filter((f) => this.filtros.every((p) => p(f))), error: null }).then(ok) }
}
const sb = { from: (t: string) => new Consulta(t) } as unknown as SupabaseClient

function contexto(grado: '3' | '4', fallbackBorrador = true): ContextoCurricularGrupo {
  const g = fixture.grados[grado]
  return {
    nivelEducativo: 'primaria', gradoClave: grado, curriculoGradoId: g.curriculoGradoId, curriculoFaseId: fixture.curriculoFaseId, curriculoFaseClave: 'fase_4',
    curriculoVersionId: fixture.curriculoVersionId, fallbackBorrador, camposConCobertura: g.campos.map((c) => ({ ...c })) as never,
    grupoId: 'grupo', cicloEscolarId: 'ciclo', gradoGrupo: grado,
  }
}
const carga = (grado: '3' | '4', candidatos: CandidatoCurricularPlaneacion[], fallbackBorrador = true): CargaCurricularGrupo => ({
  ok: true, fuente: 'catalogo_app', estadoVerificacion: fallbackBorrador ? 'pendiente_validacion_oficial' : 'oficial_vigente', contexto: contexto(grado, fallbackBorrador), programaAnalitico: null, programaAnaliticoNoUsado: null, candidatos,
})
const curricular = (candidatos: CandidatoCurricularPlaneacion[]) => ({ candidatosGrupo: candidatos, paraPrompt: { referenciasDocente: [] } }) as unknown as ResultadoContextoCurricularPlaneacion
const borrador = (contenidos: string[], pda: string[]) => [
  '📋 PLANEACIÓN DIDÁCTICA', 'Proyecto Didáctico: Prueba', '', '🎯 PROPÓSITO GENERAL', 'Propósito de prueba.', '', '📅 SESIÓN 1 — Inicio', 'Actividad.', '',
  '📎 RESUMEN PARA GUARDAR', 'Nombre: Prueba', 'Fecha de inicio: pendiente de programación', 'Fecha de fin: pendiente de programación', 'Duración: 1 días efectivos',
  'Campos formativos: Saberes y Pensamiento Científico', `Contenidos: ${contenidos.join('; ')}`, `PDA: ${pda.join('; ')}`,
].join('\n')

// Flujo completo: borrador (Chat) → aprobación con el texto que vio el docente.
function flujo(grado: '3' | '4', candidatos: CandidatoCurricularPlaneacion[], texto: string, fallbackBorrador = true) {
  const completado = completarBorradorCurricular({ textoModelo: texto, curricular: curricular(candidatos), textosDocente: [] })!
  const resumen = extraerResumenBorrador([{ role: 'assistant', content: completado.textoFinal }])!
  const aprobado = decidirCurricularAprobacion(carga(grado, candidatos, fallbackBorrador), 'grupo', completado.textoFinal, resumen, [])
  return { completado, aprobado }
}

async function main() {
  const c4 = await cargarCandidatosCatalogo(sb, contexto('4'))
  const c3 = await cargarCandidatosCatalogo(sb, contexto('3'))

  console.log('\n== 1. Catálogo real cargado por el cargador de la app')
  const todos = new Set([...c3, ...c4].map((c) => c.id))
  const conPuntoYComa = [...new Map([...c3, ...c4].filter((c) => c.tituloContenido!.includes(';')).map((c) => [c.id, c])).values()]
  verificar(c4.length === 83 && c3.length === 84 && todos.size === 85, `1a. 4.º: ${c4.length} contenidos, 3.º: ${c3.length}; 85 distintos en la Fase 4 (${todos.size})`)
  verificar(conPuntoYComa.length === 8, `1b. ${conPuntoYComa.length} títulos oficiales contienen «;»`)
  verificar(c4.every((c) => c.curriculoVersionId === fixture.curriculoVersionId && c.pda.length > 0 && c.estadoVerificacion === 'pendiente_validacion_oficial'), '1c. Todos de la versión y fase del contexto, con PDA del grado y pendientes de validación (versión en borrador)')

  console.log('\n== 2. Fixture real: Tierra-Luna-Sol (4.º)')
  const tls = c4.find((c) => c.id.startsWith(TIERRA_LUNA_SOL))!
  const { completado, aprobado } = flujo('4', c4, modeloTierraLunaSol)
  const i = completado.identidad!
  verificar(i.contenidos.length === 1 && i.contenidos[0] === tls.tituloContenido, '2a. Un solo contenido, con el título oficial íntegro (incluido su «;»)')
  verificar(i.pda.length === 3 && i.pda.every((p) => tls.pda.some((x) => x.texto === p)), '2b. Sus 3 PDA reales de 4.º')
  verificar(i.propuestas.length === 0 && !completado.textoFinal.includes(ROTULO_PROPUESTA_NO_VERIFICADA), '2c. Nada queda como «Propuesta — no verificada»')
  verificar(completado.textoFinal.includes(`Fuente: ${ROTULO_PENDIENTE_VALIDACION}`) && completado.textoFinal.includes(`- ${tls.tituloContenido}\n`), '2d. Rotulado con el estado real del catálogo (pendiente de validación) y el título en un solo renglón')
  const t = aprobado.trazabilidad
  verificar(t.items.length === 1 && t.items[0].curriculoContenidoId === tls.id && t.items[0].texto === tls.tituloContenido, '2e. Aprobación: el contenido se guarda por su identificador, con el título íntegro')
  verificar(t.items[0].pda.length === 3 && t.items[0].pda.every((p) => tls.pda.some((x) => x.id === p.id && x.curriculoPdaId === p.curriculoPdaId && x.texto === p.texto)), '2f. Aprobación: los 3 PDA por su identificador real del contenido')
  verificar(t.propuestasNoVerificadas.length === 0 && t.estadoVerificacion === 'pendiente_validacion_oficial' && t.curriculoVersionId === fixture.curriculoVersionId && t.curriculoFaseId === fixture.curriculoFaseId && t.curriculoGradoId === fixture.grados['4'].curriculoGradoId, '2g. Trazabilidad: versión, fase y grado del contexto; estado real (pendiente); sin propuestas')
  verificar(!aprobado.textoDefinitivo.includes(ROTULO_PROPUESTA_NO_VERIFICADA) && aprobado.textoDefinitivo.includes(tls.tituloContenido!), '2h. Word/PDF: el texto definitivo lleva el título íntegro y ninguna propuesta')
  const c4Vigente = await cargarCandidatosCatalogo(sb, contexto('4', false))
  const vigente = flujo('4', c4Vigente, modeloTierraLunaSol, false)
  verificar(vigente.aprobado.trazabilidad.estadoVerificacion === 'oficial_vigente' && vigente.completado.textoFinal.includes(`Fuente: ${ROTULO_OFICIAL_VIGENTE}`) && !completado.textoFinal.includes(ROTULO_OFICIAL_VIGENTE), '2i. El rótulo sigue al estado de la versión: solo una versión vigente se rotula oficial')

  console.log('\n== 3. Los 85 contenidos, uno por uno, con todos sus PDA')
  for (const [grado, candidatos] of [['4', c4], ['3', c3]] as const) {
    let correctos = 0
    const fallidos: string[] = []
    for (const c of candidatos) {
      const r = flujo(grado, candidatos, borrador([c.tituloContenido!], c.pda.map((p) => p.texto)))
      const item = r.aprobado.trazabilidad.items
      const ok = r.completado.identidad?.propuestas.length === 0 && r.completado.identidad.contenidos[0] === c.tituloContenido
        && item.length === 1 && item[0].curriculoContenidoId === c.id && item[0].texto === c.tituloContenido
        && item[0].pda.length === c.pda.length && c.pda.every((p) => item[0].pda.some((x) => x.id === p.id))
        && r.aprobado.trazabilidad.propuestasNoVerificadas.length === 0
      if (ok) correctos++
      else fallidos.push(c.id.slice(0, 8))
    }
    verificar(correctos === candidatos.length, `3${grado === '4' ? 'a' : 'b'}. ${grado}.º: ${correctos}/${candidatos.length} reconocidos por identificador con todos sus PDA${fallidos.length ? ` (fallan: ${fallidos.join(', ')})` : ''}`)
  }
  const ocho = conPuntoYComa.every((c) => {
    const grado = c4.some((x) => x.id === c.id) ? '4' : '3'
    const cand = grado === '4' ? c4 : c3
    const propio = cand.find((x) => x.id === c.id)!
    return flujo(grado, cand, borrador([propio.tituloContenido!], propio.pda.map((p) => p.texto))).aprobado.trazabilidad.items[0]?.texto === propio.tituloContenido
  })
  verificar(ocho, '3c. Los 8 títulos con «;» conservan su título íntegro')

  console.log('\n== 4. Varios contenidos en una misma línea')
  for (const [grado, candidatos] of [['4', c4], ['3', c3]] as const) {
    const porCampo = new Map<string, CandidatoCurricularPlaneacion[]>()
    for (const c of candidatos) porCampo.set(c.campoFormativo!.id, [...(porCampo.get(c.campoFormativo!.id) ?? []), c])
    const ok = [...porCampo.values()].every((lista) => {
      const r = flujo(grado, candidatos, borrador(lista.map((c) => c.tituloContenido!), lista.flatMap((c) => c.pda.map((p) => p.texto))))
      return r.aprobado.trazabilidad.items.length === lista.length && lista.every((c, k) => r.aprobado.trazabilidad.items[k]?.curriculoContenidoId === c.id) && r.aprobado.trazabilidad.propuestasNoVerificadas.length === 0
    })
    verificar(ok, `4${grado === '4' ? 'a' : 'b'}. ${grado}.º: cada campo formativo completo en una línea (títulos con «;» contiguos) → todos, en orden, sin propuestas`)
  }

  console.log('\n== 5. Correspondencia con el grado y el contenido')
  const solo3 = c3.find((c) => !c4.some((x) => x.id === c.id))!
  const r5 = reconocerCandidatosPorTexto(c4, entradasCurricularesDelResumen([solo3.tituloContenido!], solo3.pda.map((p) => p.texto), c4))
  verificar(r5.aceptados.length === 0 && r5.noReconocidas.some((e) => e.tipo === 'contenido'), '5a. Un contenido que en la Fase 4 solo tiene PDA de 3.º no se acepta en un catálogo de 4.º')
  const comun = c4.find((c) => { const en3 = c3.find((x) => x.id === c.id); return en3 && en3.pda.some((p) => !c.pda.some((q) => q.texto === p.texto)) })!
  const pda3 = c3.find((x) => x.id === comun.id)!.pda.find((p) => !comun.pda.some((q) => q.texto === p.texto))!
  const r5b = reconocerCandidatosPorTexto(c4, entradasCurricularesDelResumen([comun.tituloContenido!], [pda3.texto], c4))
  verificar(r5b.aceptados.length === 1 && (r5b.pdaElegidos.get(comun.id) ?? []).length === 0 && r5b.noReconocidas.some((e) => e.tipo === 'pda'), '5b. Un PDA de 3.º del mismo contenido no se acepta en 4.º (queda como propuesta)')
  const otro = c4.find((c) => c.id !== tls.id)!
  const r5c = reconocerCandidatosPorTexto(c4, entradasCurricularesDelResumen([tls.tituloContenido!], [otro.pda[0].texto], c4))
  verificar((r5c.pdaElegidos.get(tls.id) ?? []).length === 0 && r5c.noReconocidas.some((e) => e.tipo === 'pda'), '5c. Un PDA de otro contenido no se acepta para el contenido elegido')
  const r5d = reconocerCandidatosPorTexto(c4, entradasCurricularesDelResumen([], tls.pda.map((p) => p.texto), c4))
  verificar(r5d.aceptados.length === 0 && r5d.noReconocidas.length === 3, '5d. PDA sin su contenido: no se aceptan (dependen del contenido aceptado)')

  console.log('\n== 6. Compatibilidad y lo que no es del catálogo')
  const propios = reconocerCandidatosPorTexto(c4, entradasCurricularesDelResumen(['Tema propio del docente', 'Otro tema', 'con punto y coma'], [], c4))
  verificar(propios.aceptados.length === 0 && propios.noReconocidas.map((e) => e.texto).join('|') === 'Tema propio del docente|Otro tema|con punto y coma', '6a. Lo que no es del catálogo conserva sus elementos tal como se escribieron')
  verificar(unirFragmentosDelCatalogo(['a', 'b'], new Set()).join('|') === 'a|b' && unirFragmentosDelCatalogo(['x', 'y', 'z'], new Set(['x y z'])).join('|') === 'x; y; z', '6b. Unión: solo cuando los fragmentos juntos son exactamente un texto del catálogo')
  const sinPunto = c4.find((c) => !c.tituloContenido!.includes(';'))!
  const historico = reconocerCandidatosPorTexto(c4, entradasCurricularesDelResumen([sinPunto.tituloContenido!], sinPunto.pda.map((p) => p.texto)))
  verificar(historico.aceptados[0]?.id === sinPunto.id && (historico.pdaElegidos.get(sinPunto.id) ?? []).length === sinPunto.pda.length, '6c. Llamada anterior (sin catálogo para unir): un título sin «;» se reconoce igual que antes')
  const ya = flujo('4', c4, modeloTierraLunaSol)
  const otraVez = flujo('4', c4, ya.completado.textoFinal)
  verificar(otraVez.completado.textoFinal === ya.completado.textoFinal && otraVez.aprobado.trazabilidad.items[0]?.curriculoContenidoId === tls.id, '6d. Idempotente: normalizar de nuevo el texto ya normalizado no cambia nada')
  const textoFinalIphone = ya.completado.textoFinal
  verificar(!/^- diversas explicaciones/m.test(textoFinalIphone), '6e. El contenido ya no aparece dividido en dos renglones')

  console.log(`\n${fallos === 0 ? 'Todas las verificaciones pasaron.' : `${fallos} verificación(es) fallaron.`}`)
  process.exit(fallos === 0 ? 0 : 1)
}
void main()
