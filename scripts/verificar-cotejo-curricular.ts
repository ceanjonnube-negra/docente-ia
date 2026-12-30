// scripts/verificar-cotejo-curricular.ts
//
// Cotejo documental canónico de contenidos y PDA (lib/planeacion/
// cotejoCurricular.ts y cotejoCurricularServidor.ts): cada elemento resuelto
// por su identificador de catálogo se comprueba contra el texto canónico
// PERSISTIDO del programa oficial de su nivel y fase (sistema de referencias:
// documentos_oficiales + canonico/texto-oficial-3/<versión>.json), sin
// descargas de la web ni acervo educativo. Fixtures reales:
//   - catálogo de la Fase 4 (3.º y 4.º) exportado de E2E;
//   - texto canónico de los Programas Sintéticos de las Fases 3 y 4, construido
//     con el mismo constructor del motor normativo desde los PDF oficiales
//     (huellas 17c27441… y 36e0c3cd…, las de las versiones registradas en E2E),
//     sin la segmentación (el cotejo usa las páginas);
//   - el texto real del modelo de la planeación Tierra-Luna-Sol.
//
// Sin red, sin credenciales, sin IA:
//   npx tsx scripts/verificar-cotejo-curricular.ts

import { readFileSync } from 'node:fs'
import { gunzipSync } from 'node:zlib'
import type { SupabaseClient } from '@supabase/supabase-js'
import { cargarCandidatosCatalogo, type CandidatoCurricularPlaneacion, type CargaCurricularGrupo, type ResultadoContextoCurricularPlaneacion } from '../lib/planeacion/resolverCurricularPlaneacion'
import { completarBorradorCurricular, elementosCotejablesDelBorrador } from '../lib/planeacion/completarBorradorCurricular'
import { conCotejo, decidirCurricularAprobacion, identidadDesdeTrazabilidad } from '../lib/planeacion/curricularAprobacion'
import { cotejoCorresponde, elementosDeCandidatos, fuenteDeCotejo, type CotejoCurricular } from '../lib/planeacion/cotejoCurricular'
import { cotejarSeleccionCurricular, programaDeFase } from '../lib/planeacion/cotejoCurricularServidor'
import { extraerResumenBorrador, extraerTextoCompletoBorrador } from '../lib/planeacion/extraerBorrador'
import { normalizarSeccionCurricular } from '../lib/planeacion/identidadCurricularVisibleBorrador'
import { procedenciaParaContenido } from '../lib/planeacion/procedenciaPlaneacion'
import { leerFuenteConfirmada } from '../lib/asistente/fuentesConfirmadas'
import { anexoDocente } from '../lib/documentGen/anexoDocente'
import { rutaCanonica, type AlmacenCanonico, type TextoCanonico } from '../lib/vigilancia/textoCanonico'
import { reiniciarCacheTextoReferencias, type DocumentoReferencia } from '../lib/vigilancia/referencias/consulta'
import type { ContextoCurricularGrupo } from '../lib/curriculo/resolverContextoCurricularGrupo'

let fallos = 0
function verificar(condicion: boolean, mensaje: string) {
  console.log(`${condicion ? '✓' : '✗'} ${mensaje}`)
  if (!condicion) fallos++
}
const silenciar = () => { const log = console.log; console.log = (...a: unknown[]) => { if (!String(a[0]).startsWith('[COTEJO_CURRICULAR]')) log(...a) } }
silenciar()

// ---------- Fixtures ----------
type Grado = { curriculoGradoId: string; campos: { id: string; clave: string; nombre: string }[]; contenidos: { id: string; titulo: string; campoFormativoId: string }[]; pda: { curriculoPdaGradoId: string; curriculoPdaId: string; texto: string; contenidoId: string }[] }
const fixture = JSON.parse(readFileSync(new URL('./fixtures/curriculo/catalogo-fase4-primaria.json', import.meta.url), 'utf8')) as { curriculoVersionId: string; curriculoFaseId: string; grados: Record<'3' | '4', Grado> }
const modeloTierraLunaSol = readFileSync(new URL('./fixtures/curriculo/planeacion-tierra-luna-sol-modelo.txt', import.meta.url), 'utf8')
const canonico = (fase: 3 | 4) => JSON.parse(gunzipSync(readFileSync(new URL(`./fixtures/curriculo/canonico-programa-fase-${fase}.json.gz`, import.meta.url))).toString('utf8')) as TextoCanonico
const can4 = canonico(4)
const can3 = canonico(3)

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
const contexto = (grado: '3' | '4'): ContextoCurricularGrupo => {
  const g = fixture.grados[grado]
  return { nivelEducativo: 'primaria', gradoClave: grado, curriculoGradoId: g.curriculoGradoId, curriculoFaseId: fixture.curriculoFaseId, curriculoFaseClave: 'fase_4', curriculoVersionId: fixture.curriculoVersionId, fallbackBorrador: true, camposConCobertura: g.campos.map((c) => ({ ...c })) as never, grupoId: 'grupo', cicloEscolarId: 'ciclo', gradoGrupo: grado }
}

// Sistema de referencias: catálogo verificado y almacén del texto canónico.
const doc = (fase: number, nivel: string, c: TextoCanonico | null, identidad = `ref:sep:programa-sintetico-fase-${fase}`): DocumentoReferencia => ({
  id: c?.documentoId ?? `00000000-0000-4000-8000-00000000000${fase}`, identidad, versionId: c?.versionId ?? `10000000-0000-4000-8000-00000000000${fase}`, storageRuta: c ? `sha256/${c.documentos[0].original.sha256.slice(0, 2)}/${c.documentos[0].original.sha256}` : 'sha256/00/0',
  titulo: `Programa Sintético de la Fase ${fase}`, url: c?.documentos[0].url ?? `https://educacionbasica.sep.gob.mx/fase${fase}.pdf`, nombres: [], fases: [fase], niveles: [nivel], entidad: null, tipoActo: 'programa', vigencia: 'desconocida', sucesor: null, anexos: [],
})
const documentos = [doc(4, 'primaria', can4), doc(3, 'primaria', can3), doc(2, 'preescolar', null), doc(6, 'secundaria', null)]
const almacenDe = (por: Map<string, TextoCanonico>, o: { falla?: boolean } = {}): AlmacenCanonico & { lecturas: string[] } => {
  const lecturas: string[] = []
  return {
    lecturas,
    descargar: async (ruta) => {
      lecturas.push(ruta)
      if (o.falla) throw new Error('almacén inaccesible')
      const c = [...por.values()].find((x) => rutaCanonica(x.versionId) === ruta)
      return c ? { cuerpo: Buffer.from(JSON.stringify(c)), tipo: 'application/json' } : null
    },
  }
}
const almacen = almacenDe(new Map([['4', can4], ['3', can3]]))
const ctx4 = { nivelEducativo: 'primaria', curriculoFaseClave: 'fase_4' }
const curricular = (candidatos: CandidatoCurricularPlaneacion[]) => ({ candidatosGrupo: candidatos, contextoCurricular: ctx4, paraPrompt: { referenciasDocente: [] } }) as unknown as ResultadoContextoCurricularPlaneacion
const titulosDe = (cs: CandidatoCurricularPlaneacion[]) => cs.map((c) => c.tituloContenido!)
const cotejar = (cs: CandidatoCurricularPlaneacion[], elementos: ReturnType<typeof elementosDeCandidatos>, o: { ctx?: typeof ctx4; docs?: DocumentoReferencia[]; alm?: AlmacenCanonico } = {}) => {
  reiniciarCacheTextoReferencias()
  return cotejarSeleccionCurricular(null, o.ctx ?? ctx4, elementos, titulosDe(cs), { documentos: o.docs ?? documentos, almacen: o.alm ?? almacen })
}

async function main() {
  const c4 = await cargarCandidatosCatalogo(sb, contexto('4'))
  const c3 = await cargarCandidatosCatalogo(sb, contexto('3'))
  const tls = c4.find((c) => c.id.startsWith('0eccc6fb'))!

  console.log('\n== 1. Coincidencia literal (fixture real)')
  const elementosTls = elementosCotejablesDelBorrador({ textoModelo: modeloTierraLunaSol, curricular: curricular(c4) })
  verificar(elementosTls.length === 4 && elementosTls[0].id === tls.curriculoContenidoId && elementosTls.slice(1).every((e) => e.tipo === 'pda' && tls.pda.some((p) => p.curriculoPdaId === e.id)), '1a. Los elementos a cotejar salen del catálogo por identificador: el contenido y sus 3 PDA')
  const r1 = await cotejar(c4, elementosTls)
  verificar(r1.estado === 'completo' && r1.elementos.every((e) => e.estado === 'cotejado' && typeof e.pagina === 'number'), `1b. Cotejo completo, cada elemento con su página real (${r1.elementos.map((e) => e.pagina).join(', ')})`)
  verificar(r1.documento?.identidad === 'ref:sep:programa-sintetico-fase-4' && r1.documento.versionId === '6fe07ec8-8234-4411-9efd-54346d41c855' && r1.documento.huella.startsWith('36e0c3cd') && r1.documento.url.endsWith('/2024/06/Programa_Sintetico_Fase_4.pdf'), '1c. Identidad del documento, versión registrada, URL oficial y huella del original')
  verificar(almacen.lecturas.at(-1) === rutaCanonica('6fe07ec8-8234-4411-9efd-54346d41c855') && almacen.lecturas.every((r) => r.startsWith('canonico/')), '1d. Se lee el texto canónico persistido de esa versión (ninguna descarga del original ni de la web)')
  // Títulos del catálogo mal segmentados al cargarlo (el PDF parte la celda de la
  // tabla): tres pares; ninguna de sus mitades es un título completo del documento.
  const SEGMENTADOS = ['Interculturalidad y sustentabilidad', 'el bienestar con respeto', 'Caracterización y localización del territorio', '(ríos, lagos, cenotes', 'La construcción colectiva de la paz', 'y la empatía, para contribuir']
  const incompletos = new Set<string>()
  for (const [g, cs] of [['4', c4], ['3', c3]] as const) {
    const todos = await cotejar(cs, elementosDeCandidatos(cs))
    const cont = todos.elementos.filter((e) => e.tipo === 'contenido')
    for (const e of cont.filter((x) => x.estado === 'titulo_incompleto')) incompletos.add(e.texto)
    const segmentadosDelGrado = cont.filter((e) => SEGMENTADOS.some((x) => e.texto.startsWith(x))).length
    const pda = todos.elementos.filter((e) => e.tipo === 'pda')
    verificar(todos.estado === 'parcial' && cont.filter((e) => e.estado === 'cotejado').length === cont.length - segmentadosDelGrado && cont.every((e) => e.estado === 'cotejado' || e.estado === 'titulo_incompleto') && pda.every((e) => e.estado === 'cotejado'),
      `1${g === '4' ? 'e' : 'f'}. ${g}.º: ${cont.filter((e) => e.estado === 'cotejado').length}/${cont.length} contenidos con título completo (${segmentadosDelGrado} mal segmentados, no certificados) y ${pda.filter((e) => e.estado === 'cotejado').length}/${pda.length} PDA en el apartado de su contenido`)
  }
  verificar(incompletos.size === 6 && [...incompletos].every((t) => SEGMENTADOS.some((x) => t.startsWith(x))), `1g. Los ${incompletos.size} títulos mal segmentados (3 pares) quedan como «título incompleto»; los 79 restantes de la Fase 4, completos`)
  verificar(r1.elementos[0].estado === 'cotejado', '1h. Un título con «;» completo en el documento (Tierra-Luna-Sol) sí se certifica')
  const conSegmentado = await cotejar(c4, elementosDeCandidatos(c4.filter((c) => c.tituloContenido!.startsWith('La construcción colectiva de la paz'))))
  const textoSeg = completarBorradorCurricular({ textoModelo: modeloTierraLunaSol, curricular: curricular(c4), textosDocente: [], cotejo: conSegmentado })!.textoFinal
  verificar(conSegmentado.estado === 'parcial' && textoSeg.includes('Título incompleto respecto del documento oficial:'), '1i. Su planeación lo dice: cotejo parcial, con el título marcado como incompleto')

  console.log('\n== 2. Fragmentos de temas completamente distintos')
  const soloCuerpoHumano: TextoCanonico = { ...can4, documentos: [{ ...can4.documentos[0], paginas: can4.documentos[0].paginas.filter((p) => /cuerpo humano/i.test(p.texto) && !/eclipse/i.test(p.texto)) }] }
  const r2 = await cotejar(c4, elementosTls, { alm: almacenDe(new Map([['4', soloCuerpoHumano]])) })
  verificar(soloCuerpoHumano.documentos[0].paginas.length > 0 && r2.estado === 'sin_coincidencia' && r2.elementos.every((e) => e.estado === 'no_hallado'), `2a. Con solo páginas del cuerpo humano (${soloCuerpoHumano.documentos[0].paginas.length}) del mismo programa: sin coincidencia (compartir «sistema», «programa» o el campo no cuenta)`)
  verificar(fuenteDeCotejo(r2, 'x', '2026-12-30T00:00:00.000Z') === null, '2b. Sin coincidencia no hay fuente de referencia curricular')

  console.log('\n== 3. Cotejo parcial')
  const otro = c4.find((c) => c.id !== tls.id && c.campoFormativo?.id === tls.campoFormativo?.id)!
  const mixtos = [...elementosTls, { tipo: 'pda' as const, id: otro.pda[0].curriculoPdaId, contenidoId: tls.curriculoContenidoId!, texto: otro.pda[0].texto }, { tipo: 'pda' as const, id: 'inventado', contenidoId: tls.curriculoContenidoId!, texto: 'Explica la formación de los anillos de Saturno con modelos.' }]
  const r3 = await cotejar(c4, mixtos)
  verificar(r3.estado === 'parcial' && r3.elementos.filter((e) => e.estado === 'cotejado').length === 4, '3a. 4 de 6: parcial (nunca se declara verificado el conjunto)')
  verificar(r3.elementos[4].estado === 'en_otro_contenido' && r3.elementos[5].estado === 'no_hallado', '3b. Un PDA real atribuido al contenido equivocado: «en otro contenido»; un texto inexistente: «no hallado»')

  console.log('\n== 4. Documento inaccesible y referencia sin texto suficiente')
  const r4 = await cotejar(c4, elementosTls, { alm: almacenDe(new Map(), { falla: true }) })
  const r4b = await cotejar(c4, elementosTls, { alm: almacenDe(new Map()) })
  verificar(r4.estado === 'no_disponible' && r4.motivo === 'documento_inaccesible' && r4b.motivo === 'documento_inaccesible', '4a. Almacén con error o sin texto canónico ni original: no disponible (documento inaccesible)')
  const deficiente: TextoCanonico = { ...can4, documentos: [{ ...can4.documentos[0], calidad: { ...can4.documentos[0].calidad, estado: 'deficiente' } }] }
  const r4c = await cotejar(c4, elementosTls, { alm: almacenDe(new Map([['4', deficiente]])) })
  verificar(r4c.estado === 'no_disponible' && r4c.motivo === 'texto_insuficiente' && r4c.documento?.identidad === 'ref:sep:programa-sintetico-fase-4', '4b. Texto canónico de calidad deficiente: no disponible (texto insuficiente), con la referencia identificada')
  verificar((await cotejarSeleccionCurricular(null, ctx4, elementosTls, titulosDe(c4))).motivo === 'sin_referencia' && (await cotejar(c4, [])).motivo === 'sin_elementos', '4c. Sin cliente de servidor o sin elementos: no disponible')

  console.log('\n== 5. Fase, nivel y grado')
  const r5 = await cotejar(c4, elementosTls, { ctx: { nivelEducativo: 'primaria', curriculoFaseClave: 'fase_3' } })
  verificar(r5.documento?.identidad === 'ref:sep:programa-sintetico-fase-3' && r5.estado === 'sin_coincidencia', '5a. Fase incorrecta: se coteja contra el programa de esa fase y no coincide')
  verificar((await cotejar(c4, elementosTls, { ctx: { nivelEducativo: 'secundaria', curriculoFaseClave: 'fase_4' } })).motivo === 'sin_referencia', '5b. Nivel incorrecto para la fase: sin referencia')
  verificar(programaDeFase(documentos, { nivelEducativo: 'preescolar', curriculoFaseClave: 'fase_2' })?.identidad === 'ref:sep:programa-sintetico-fase-2' && programaDeFase(documentos, { nivelEducativo: 'secundaria', curriculoFaseClave: 'fase_6' })?.identidad === 'ref:sep:programa-sintetico-fase-6' && programaDeFase(documentos, { nivelEducativo: 'inicial', curriculoFaseClave: 'fase_1' }) === null, '5c. Preescolar (Fase 2) y secundaria (Fase 6) resuelven su programa; sin programa registrado (inicial), ninguno')
  verificar(programaDeFase([...documentos, doc(4, 'primaria', can4, 'ref:otro:fase-4')], ctx4) === null, '5d. Dos programas para la misma fase y nivel: ambiguo, ninguno')
  const pda3 = c3.find((c) => c.id === tls.id)?.pda.find((p) => !tls.pda.some((q) => q.texto === p.texto))
  const conPda3 = modeloTierraLunaSol.replace(/^PDA: (.*)$/m, (_m, v) => `PDA: ${v}; ${pda3?.texto ?? 'PDA de tercero'}`)
  verificar(elementosCotejablesDelBorrador({ textoModelo: conPda3, curricular: curricular(c4) }).every((e) => e.texto !== pda3?.texto), '5e. Grado: el programa es por fase; un PDA de 3.º nunca llega al cotejo de 4.º (lo excluye el catálogo por identificador)')

  console.log('\n== 6. Presentación: tres estados distintos')
  const completado = completarBorradorCurricular({ textoModelo: modeloTierraLunaSol, curricular: curricular(c4), textosDocente: [], cotejo: r1 })!
  const t = completado.textoFinal
  verificar(t.includes('Fuente: Catálogo curricular de la app — pendiente de validación oficial'), '6a. Estado administrativo del catálogo: sin cambio (pendiente de validación oficial)')
  verificar(/^Cotejo documental: completo — los 4 contenidos y PDA tienen texto idéntico en «Programa Sintético de la Fase 4», pp?\. [\d, ]+\.$/m.test(t), '6b. Comprobación documental: completo, con documento y páginas')
  verificar(t.includes('Vigencia normativa del documento: no acreditada (vigencia no confirmada).') && t.includes('no respalda las demás afirmaciones de la planeación'), '6c. Vigencia normativa no acreditada (la coincidencia no la certifica) y alcance limitado a contenidos y PDA')
  const parcial = completarBorradorCurricular({ textoModelo: modeloTierraLunaSol, curricular: curricular(c4), textosDocente: [], cotejo: r3 })!.textoFinal
  verificar(/Cotejo documental: parcial — 4 de 6/.test(parcial) && parcial.includes('Sin texto idéntico en ese documento:'), '6d. Parcial: lo dice y enumera lo que no coincide')
  verificar(completarBorradorCurricular({ textoModelo: modeloTierraLunaSol, curricular: curricular(c4), textosDocente: [], cotejo: r4 })!.textoFinal.includes('Cotejo documental: no disponible — no fue posible leer el texto oficial del programa.'), '6e. No disponible: lo dice, con el motivo')
  verificar(completarBorradorCurricular({ textoModelo: t, curricular: curricular(c4), textosDocente: [], cotejo: r1 })!.textoFinal === t, '6f. Idempotente')
  const forjado = t.replace('Cotejo documental: completo', 'Cotejo documental: completo y oficial vigente')
  verificar(!normalizarSeccionCurricular(forjado, completarBorradorCurricular({ textoModelo: modeloTierraLunaSol, curricular: curricular(c4), textosDocente: [] })!.identidad).includes('oficial vigente'), '6g. Un renglón de cotejo escrito en el texto no se conserva: la sección se regenera con lo que calculó el servidor')

  console.log('\n== 7. Ciclo documental: fuente, vista previa, Word/PDF, aprobación, versiones y ajustes')
  const f = fuenteDeCotejo(r1, t, '2026-12-30T22:00:00.000Z')!
  verificar(!!f && f.tipo === 'acervo' && f.autoridad === 'curricular' && f.anclas?.length === 4 && f.identidad === 'ref:sep:programa-sintetico-fase-4' && f.nota!.startsWith('Cotejo documental completo: 4 de 4'), '7a. Fuente de referencia curricular con 4 anclas (los renglones del contenido y sus PDA), sin cita del modelo')
  verificar(JSON.stringify(leerFuenteConfirmada(JSON.parse(JSON.stringify(f)))) === JSON.stringify(f), '7b. Cumple el contrato de fuentes confirmadas (lectura defensiva idéntica)')
  const vista = procedenciaParaContenido([{ procedencia: { fuentes: [f], calidad: null }, texto: t, delTurno: true }], extraerTextoCompletoBorrador(t))
  const anexo = anexoDocente(vista)
  verificar(vista?.fuentes.length === 1 && (vista.fuentes[0] as typeof f).anclas?.length === 4 && !!anexo?.fuentes.some((x) => JSON.stringify(x).includes('Programa Sintético de la Fase 4')), '7c. Vista previa y Word/PDF: la procedencia del turno conserva la fuente y el anexo la presenta')
  const resumen = extraerResumenBorrador([{ role: 'assistant', content: t }])!
  const carga = { ok: true, fuente: 'catalogo_app', estadoVerificacion: 'pendiente_validacion_oficial', contexto: contexto('4'), programaAnalitico: null, programaAnaliticoNoUsado: null, candidatos: c4 } as CargaCurricularGrupo
  const decidido = decidirCurricularAprobacion(carga, 'grupo', t, resumen, [])
  verificar(decidido.cotejable?.elementos.length === 4 && decidido.cotejable.contexto?.curriculoFaseClave === 'fase_4', '7d. Aprobación: los mismos elementos por identificador, con su contexto')
  const aprobado = conCotejo(decidido, t, await cotejar(c4, decidido.cotejable!.elementos))
  verificar(aprobado.textoDefinitivo.includes('Cotejo documental: completo') && aprobado.trazabilidad.cotejo?.estado === 'completo' && !!aprobado.trazabilidad.cotejo.documento?.huella.startsWith('36e0c3cd') && aprobado.trazabilidad.items.length === 1, '7e. Texto definitivo con el cotejo; trazabilidad con su constancia (documento, versión y huella) sin otros cambios')
  const fv = fuenteDeCotejo(aprobado.identidad!.cotejo!, aprobado.textoDefinitivo, '2026-12-30T22:00:00.000Z')!
  const sello = procedenciaParaContenido([{ procedencia: { fuentes: [f], calidad: null }, texto: t, delTurno: true }, { procedencia: { fuentes: [fv], calidad: null }, texto: aprobado.textoDefinitivo, delTurno: false }], aprobado.textoDefinitivo)
  verificar(sello?.fuentes.length === 1 && (sello.fuentes[0] as typeof f).anclas?.length === 4, '7f. Procedencia que se sella en la versión: una sola fuente (la del turno y la del servidor se reúnen), 4 anclas')
  const ajuste = aprobado.textoDefinitivo.replace(/(📅 SESIÓN 1 [^\n]*)/, '$1 (ajustada)')
  const heredada = procedenciaParaContenido([{ procedencia: sello!, texto: aprobado.textoDefinitivo, delTurno: false }], ajuste)
  verificar((heredada?.fuentes[0] as typeof f | undefined)?.anclas?.length === 4, '7g. Ajuste que no toca contenidos ni PDA: la versión nueva hereda la fuente con sus 4 anclas')
  const sinUnPda = aprobado.textoDefinitivo.replace(`- ${tls.pda[0].texto}\n`, '')
  verificar((procedenciaParaContenido([{ procedencia: sello!, texto: aprobado.textoDefinitivo, delTurno: false }], sinUnPda)?.fuentes[0] as typeof f | undefined)?.anclas?.length === 3, '7h. Ajuste que quita un PDA: su ancla deja de heredarse (3)')
  const persistida = identidadDesdeTrazabilidad(aprobado.trazabilidad)!
  verificar(!('cotejo' in persistida) && cotejoCorresponde(aprobado.identidad!.cotejo, [...persistida.contenidos, ...persistida.pda]) && !cotejoCorresponde(aprobado.identidad!.cotejo, [...persistida.contenidos, 'otro PDA']), '7i. Reintento: el cotejo nunca se reconstruye desde la trazabilidad (modificable); solo se usa el recién hecho si corresponde a los mismos textos')
  verificar(procedenciaParaContenido([{ procedencia: { fuentes: [], calidad: null }, texto: t, delTurno: true }], t) === null, '7j. Sin la fuente del servidor, un texto con renglones de cotejo no produce ninguna fuente')
  verificar(fuenteDeCotejo(r3, parcial, '2026-12-30T22:00:00.000Z')?.anclas?.length === 4 && fuenteDeCotejo(r3, parcial, '2026-12-30T22:00:00.000Z')!.nota!.startsWith('Cotejo documental parcial: 4 de 6'), '7k. Parcial: anclas solo de los elementos cotejados y nota «parcial»')

  console.log(`\n${fallos === 0 ? 'Todas las verificaciones pasaron.' : `${fallos} verificación(es) fallaron.`}`)
  process.exit(fallos === 0 ? 0 : 1)
}
void main()
