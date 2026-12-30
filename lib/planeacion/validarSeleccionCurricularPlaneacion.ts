// lib/planeacion/validarSeleccionCurricularPlaneacion.ts
//
// Validación server-side OBLIGATORIA de los identificadores curriculares
// que propone el modelo, ANTES de tratarlos como reales. Recuperado de
// test/images-v1 (PLN-1C §8) y generalizado a las dos fuentes (Programa
// Analítico y catálogo de la app). Pura, 0 I/O.
//
// Fail-closed: se rechaza todo id que no aparezca EXACTAMENTE en
// `candidatosOfrecidos` — nunca se aproxima al "más parecido". Como esos
// candidatos salen de la carga del grupo (cargarCandidatosCurricularesGrupo:
// su grado, su fase, su versión curricular y su PA vigente), un id
// inventado, de otro grupo, de otro grado o de otra versión nunca puede
// aceptarse.
//
// Responsabilidad del llamador: pasar el conjunto EXACTO que se ofreció
// al modelo (ResultadoContextoCurricularPlaneacion.candidatosOfrecidos),
// nunca uno más amplio.

import { normalizarTexto, type CandidatoCurricularPlaneacion, type PdaCandidatoPlaneacion } from './resolverCurricularPlaneacion'

export type MotivoRechazoItemCurricular = 'UUID_INVALIDO' | 'NO_OFRECIDO'

export type ItemCurricularRechazado = { idPropuesto: string; motivo: MotivoRechazoItemCurricular }

export type ResultadoValidacionSeleccionCurricular = {
  aceptados: CandidatoCurricularPlaneacion[]
  rechazados: ItemCurricularRechazado[]
}

const REGEX_UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

export function validarSeleccionCurricular(candidatosOfrecidos: CandidatoCurricularPlaneacion[], idsPropuestos: string[]): ResultadoValidacionSeleccionCurricular {
  const porId = new Map(candidatosOfrecidos.map((c) => [c.id.toLowerCase(), c]))
  const aceptados: CandidatoCurricularPlaneacion[] = []
  const rechazados: ItemCurricularRechazado[] = []
  const vistos = new Set<string>()

  for (const idCrudo of idsPropuestos) {
    const id = idCrudo.trim().toLowerCase()
    if (!id || vistos.has(id)) continue // vacío o repetido: no es un rechazo
    vistos.add(id)
    if (!REGEX_UUID.test(id)) {
      rechazados.push({ idPropuesto: idCrudo, motivo: 'UUID_INVALIDO' })
      continue
    }
    const candidato = porId.get(id)
    if (!candidato) {
      rechazados.push({ idPropuesto: idCrudo, motivo: 'NO_OFRECIDO' })
      continue
    }
    aceptados.push(candidato)
  }
  return { aceptados, rechazados }
}

// PDA propuestos contra los PDA REALES de un contenido ya aceptado. Un
// PDA inventado o de otro contenido nunca aparece en item.pda.
export function validarPdaDeItemCurricular(item: CandidatoCurricularPlaneacion, idsPdaPropuestos: string[]): { aceptados: PdaCandidatoPlaneacion[]; rechazados: string[] } {
  const porId = new Map(item.pda.map((p) => [p.id.toLowerCase(), p]))
  const aceptados: PdaCandidatoPlaneacion[] = []
  const rechazados: string[] = []
  const vistos = new Set<string>()
  for (const idCrudo of idsPdaPropuestos) {
    const id = idCrudo.trim().toLowerCase()
    if (!id || vistos.has(id)) continue
    vistos.add(id)
    const pda = porId.get(id)
    if (pda) aceptados.push(pda)
    else rechazados.push(idCrudo)
  }
  return { aceptados, rechazados }
}

// Reconocimiento de lo que un borrador tomó del catálogo: el modelo nunca
// escribe identificadores; copia los textos. Cada texto se resuelve al
// IDENTIFICADOR de la fila del catálogo cuyo texto normalizado (sin acentos,
// mayúsculas ni puntuación) es IGUAL — nunca por parecido — y la selección
// se hace por identificador (los PDA con validarPdaDeItemCurricular): un PDA
// cuenta solo si es un PDA real del contenido aceptado. Lo visible sale de esas filas (títulos oficiales
// íntegros). Puro, 0 I/O; `candidatos` siempre sale de la base de datos
// (cargarCandidatosCurricularesGrupo / cargarCandidatosCurricularesIdentidad:
// un solo nivel, grado, fase y versión curricular), nunca del texto ni del
// cliente.
export type EntradaCurricular = { tipo: 'contenido' | 'pda'; texto: string }

export function textosDeContenido(c: CandidatoCurricularPlaneacion): string[] {
  return [c.tituloContenido, c.textoContextualizado, c.textoLocal].filter((t): t is string => !!t)
}

// Textos normalizados del catálogo, por tipo (para unir fragmentos).
export function textosConocidos(candidatos: CandidatoCurricularPlaneacion[]): { contenido: Set<string>; pda: Set<string> } {
  return {
    contenido: new Set(candidatos.flatMap(textosDeContenido).map(normalizarTexto).filter(Boolean)),
    pda: new Set(candidatos.flatMap((c) => c.pda.map((p) => normalizarTexto(p.texto))).filter(Boolean)),
  }
}

// Elementos de una lista escrita con separador («;»): un texto oficial que
// contiene el separador llega partido, así que los fragmentos consecutivos
// se vuelven a unir cuando, juntos, son EXACTAMENTE un texto del catálogo
// (la unión más larga). La puntuación no decide la identidad: lo que no es
// del catálogo conserva sus elementos tal como se escribieron.
export function unirFragmentosDelCatalogo(fragmentos: string[], conocidos: ReadonlySet<string>): string[] {
  const salida: string[] = []
  for (let i = 0; i < fragmentos.length; ) {
    let fin = i
    for (let j = fragmentos.length - 1; j > i; j--) {
      if (conocidos.has(normalizarTexto(fragmentos.slice(i, j + 1).join(' ')))) { fin = j; break }
    }
    salida.push(fragmentos.slice(i, fin + 1).join('; '))
    i = fin + 1
  }
  return salida
}

export type ReconocimientoCurricular = {
  aceptados: CandidatoCurricularPlaneacion[]
  // PDA elegidos de cada contenido aceptado (por su id), validados contra sus PDA reales.
  pdaElegidos: Map<string, PdaCandidatoPlaneacion[]>
  noReconocidas: EntradaCurricular[]
}

export function reconocerCandidatosPorTexto(candidatos: CandidatoCurricularPlaneacion[], entradas: EntradaCurricular[]): ReconocimientoCurricular {
  const idPorTexto = new Map<string, string>()
  for (const c of candidatos) {
    for (const n of textosDeContenido(c).map(normalizarTexto)) if (n && !idPorTexto.has(n)) idPorTexto.set(n, c.id)
  }
  // Selección por identificador, en el orden escrito y sin repetidos.
  const porId = new Map(candidatos.map((c) => [c.id, c]))
  const ids = [...new Set(entradas.flatMap((e) => (e.tipo === 'contenido' ? [idPorTexto.get(normalizarTexto(e.texto)) ?? ''] : [])).filter(Boolean))]
  const aceptados = ids.map((id) => porId.get(id)!)
  const pdaEscritos = new Set(entradas.filter((e) => e.tipo === 'pda').map((e) => normalizarTexto(e.texto)))
  const pdaElegidos = new Map(aceptados.map((c) => [c.id, validarPdaDeItemCurricular(c, c.pda.filter((p) => pdaEscritos.has(normalizarTexto(p.texto))).map((p) => p.id)).aceptados]))
  const pdaReconocidos = new Set([...pdaElegidos.values()].flat().map((p) => normalizarTexto(p.texto)))
  const noReconocidas = entradas.filter((e) => (e.tipo === 'contenido' ? !idPorTexto.has(normalizarTexto(e.texto)) : !pdaReconocidos.has(normalizarTexto(e.texto))))
  return { aceptados, pdaElegidos, noReconocidas }
}
