// lib/acervo/evidencia.ts
//
// Evidencia del acervo educativo para el Chat IA (F2), sin IA:
//   - fase del turno: la que el docente dice explícitamente («para 5° de
//     primaria») o, si no, la de su grupo activo.
//   - recuperación selectiva: solo con términos de TEMA (las palabras de la
//     tarea —mapa, examen, actividad…— no cuentan); factual y, con fase,
//     curricular (contenidos, PDA, campos formativos de ESA fase).
//   - pertinencia: un fragmento entra solo si contiene al menos dos términos
//     de la consulta como palabras completas (misma normalización que la
//     consulta: singular y plural regulares; nunca raíces parciales); una consulta de un solo término
//     solo recupera si es un concepto específico (8 letras o más:
//     «fotosíntesis»), nunca con palabras cortas («hola»).
//   - paquete con claves: [E1…] factual, [C1…] curricular; extracto
//     centrado en lo pertinente, con institución, edición y ciclo. Una
//     edición anterior al ciclo vigente se rotula como tal.

import type { SupabaseClient } from '@supabase/supabase-js'
import { buscarAcervo, coinciden, terminosDeConsulta, type FragmentoAcervo } from './recuperar'

export type PiezaEvidencia = { clave: string; fragmento: FragmentoAcervo; extracto: string }
export type ContextoEducativo = { nivel: 'preescolar' | 'primaria' | 'secundaria' | null; grado: number | null; fase: number | null }
export type EvidenciaAcervo = { piezas: PiezaEvidencia[]; terminos: string[]; fase: number | null; contexto: ContextoEducativo; cicloVigente: string; ms: number; recuperados: number }

// Generación educativa del turno (por lo que GENERA, no por quién la pidió):
// conversación o material nuevo, planeación (no su aprobación), documento
// solicitado o una edición del documento activo que cambia su contenido.
// Una entrega o conversión sin cambios no genera nada: no se repite la
// recuperación, la generación ni la verificación.
export function generaContenidoEducativo(t: { intencion: string; accionPlaneacion?: string | null; accionDocumental?: boolean; edicionDelReferente?: boolean }): boolean {
  if (t.intencion === 'conversacion_general') return true
  if (t.intencion === 'planeacion_generar') return t.accionPlaneacion !== 'aprobar'
  if (t.intencion === 'consultar_documentos') return !!t.accionDocumental
  if (t.intencion === 'editar_documento_activo') return !!t.edicionDelReferente
  return false
}

// Activo en Preview (E2E, donde existe el acervo) o con ACERVO_EDUCATIVO=1;
// ACERVO_EDUCATIVO=0 lo apaga. Production no lo tiene hasta su promoción.
export const acervoActivo = (env = process.env) => env.ACERVO_EDUCATIVO !== '0' && (env.VERCEL_ENV === 'preview' || env.ACERVO_EDUCATIVO === '1')

const normal = (t: string) => t.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase()
const ORDINALES: Record<string, number> = { primer: 1, primero: 1, segundo: 2, tercer: 3, tercero: 3, cuarto: 4, quinto: 5, sexto: 6 }

// Nivel, grado y fase que el docente indica en el mensaje (prioridad sobre
// el grupo activo). Campos null si no los menciona.
export function contextoExplicito(mensaje: string): ContextoEducativo {
  const n = normal(mensaje)
  if (/\bpreescolar\b|\bkinder\b|\bjardin de ninos\b/.test(n)) {
    const g = n.match(/\b([1-3])\s*(?:°|º|o|er|ro|do)?\s*(?:grado\s*)?(?:de\s+)?preescolar\b/)
    return { nivel: 'preescolar', grado: g ? Number(g[1]) : null, fase: 2 }
  }
  const m = n.match(/\b([1-6])\s*(?:°|º|o|er|ro|do|to)?\s*(?:grado\s*)?(?:de\s+)?(primaria|secundaria)\b/) ?? n.match(/\b(primer|primero|segundo|tercer|tercero|cuarto|quinto|sexto)\s+(?:grado\s+)?(?:de\s+)?(primaria|secundaria)\b/)
  if (!m) return /\bsecundaria\b/.test(n) ? { nivel: 'secundaria', grado: null, fase: 6 } : /\bprimaria\b/.test(n) ? { nivel: 'primaria', grado: null, fase: null } : { nivel: null, grado: null, fase: null }
  const g = /^\d$/.test(m[1]) ? Number(m[1]) : ORDINALES[m[1]]
  if (m[2] === 'secundaria') return { nivel: 'secundaria', grado: g <= 3 ? g : null, fase: 6 }
  return { nivel: 'primaria', grado: g, fase: g <= 2 ? 3 : g <= 4 ? 4 : 5 }
}

// Contexto declarado por un documento (su encabezado: «Fase: Fase 4»,
// «5° de primaria»), para una edición que no indica otro grado. null si el
// documento no declara nivel ni fase.
export function contextoDelDocumento(texto: string): ContextoEducativo | null {
  const encabezado = texto.split('\n').slice(0, 15).join('\n')
  const explicito = contextoExplicito(encabezado)
  if (explicito.nivel) return explicito
  const fase = Number(normal(encabezado).match(/\bfase\s*:?\s*(?:fase\s*)?([2-6])\b/)?.[1]) || null
  if (!fase) return null
  const grado = Number(normal(encabezado).match(/\bgrado\s*:?\s*([1-6])/)?.[1]) || null
  return { nivel: fase === 2 ? 'preescolar' : fase === 6 ? 'secundaria' : 'primaria', grado, fase }
}

// Contexto del grupo activo: nivel único del docente y grado de la sesión.
export function contextoDelGrupo(niveles: string[], grado: string | null | undefined, fase: number | null): ContextoEducativo {
  const n = [...new Set(niveles)].filter((x) => x === 'preescolar' || x === 'primaria' || x === 'secundaria')
  const g = Number(String(grado ?? '').match(/[1-6]/)?.[0]) || null
  return { nivel: n.length === 1 ? n[0] as ContextoEducativo['nivel'] : null, grado: n.length === 1 ? g : null, fase }
}

// Fase que el docente indica en el mensaje (prioridad sobre la del grupo).
export function faseExplicita(mensaje: string): number | null {
  const n = normal(mensaje)
  if (/\bpreescolar\b|\bkinder\b|\bjardin de ninos\b/.test(n)) return 2
  const m = n.match(/\b([1-6])\s*(?:°|º|o|er|ro|do|to)?\s*(?:grado\s*)?(?:de\s+)?(primaria|secundaria)\b/) ?? n.match(/\b(primer|primero|segundo|tercer|tercero|cuarto|quinto|sexto)\s+(?:grado\s+)?(?:de\s+)?(primaria|secundaria)\b/)
  if (!m) return /\bsecundaria\b/.test(n) ? 6 : null
  if (m[2] === 'secundaria') return 6
  const g = /^\d$/.test(m[1]) ? Number(m[1]) : ORDINALES[m[1]]
  return g <= 2 ? 3 : g <= 4 ? 4 : 5
}

// Ciclo escolar vigente (agosto a julio).
export function cicloEscolarVigente(fecha = new Date()): string {
  const a = fecha.getUTCFullYear()
  return fecha.getUTCMonth() >= 7 ? `${a}-${a + 1}` : `${a - 1}-${a}`
}

export function terminosPresentes(fragmento: string, terminos: string[]): string[] {
  const palabras = new Set(normal(fragmento).match(/[a-zñ]+|\d+/g) ?? [])
  return terminos.filter((x) => palabras.has(x) || [...palabras].some((p) => coinciden(x, p)))
}

// Extracto de hasta 900 caracteres alrededor del primer término pertinente.
export function extracto(texto: string, terminos: string[], maximo = 900): string {
  const plano = texto.replace(/\s+/g, ' ').trim()
  if (plano.length <= maximo) return plano
  const n = normal(plano)
  const pos = Math.min(...terminos.map((x) => n.search(new RegExp(`(^|[^a-zñ0-9])${x.length > 4 ? x.slice(0, -1) : x}`))).filter((i) => i >= 0), plano.length)
  const inicio = Math.max(0, Math.min(pos - 250, plano.length - maximo))
  return `${inicio > 0 ? '…' : ''}${plano.slice(inicio, inicio + maximo).trim()}${inicio + maximo < plano.length ? '…' : ''}`
}

// Orden de la evidencia factual: primero la pertinencia (términos de la
// consulta presentes); a igual pertinencia, el mismo grado, luego la misma
// fase y luego el mismo nivel (un documento de varios niveles, como NASA,
// cuenta como del nivel). Otro nivel solo entra si el propio no tiene al
// menos dos fragmentos con la máxima pertinencia encontrada (nunca se
// descarta un fragmento más pertinente por ser de otro nivel cuando el
// propio no alcanza esa pertinencia).
// preferidas: fuentes que ya respaldaron la versión anterior del documento
// («identidad@página»); a igual pertinencia van primero, pero solo se
// presentan si el modelo vuelve a citarlas y la cita se valida.
export function priorizarPorNivel(fragmentos: FragmentoAcervo[], terminos: string[], c: ContextoEducativo, n: number, preferidas?: ReadonlySet<string>): FragmentoAcervo[] {
  const cobertura = (f: FragmentoAcervo) => terminosPresentes(`${f.encabezado} ${f.texto}`, terminos).length
  const delNivel = (f: FragmentoAcervo) => !c.nivel || !f.niveles?.length || f.niveles.includes(c.nivel)
  const cercania = (f: FragmentoAcervo) => (c.grado && delNivel(f) && f.grados?.includes(c.grado) ? 3 : 0) + (c.fase && f.fases?.includes(c.fase) ? 2 : 0) + (delNivel(f) ? 1 : 0)
  const previa = (f: FragmentoAcervo) => (preferidas?.has(`${f.identidad}@${f.pagina ?? ''}`) ? 1 : 0)
  const ordenados = [...fragmentos].sort((a, b) => cobertura(b) - cobertura(a) || previa(b) - previa(a) || cercania(b) - cercania(a) || b.puntaje - a.puntaje)
  const maxima = ordenados.length ? cobertura(ordenados[0]) : 0
  const propios = ordenados.filter(delNivel)
  return (propios.filter((f) => cobertura(f) === maxima).length >= 2 ? propios : ordenados).slice(0, n)
}

export async function prepararEvidenciaAcervo(sb: SupabaseClient, mensaje: string, opciones: { faseGrupo: number | null; contextoGrupo?: ContextoEducativo; curricular: boolean; ahora?: Date; preferidas?: ReadonlySet<string> }): Promise<EvidenciaAcervo | null> {
  const t0 = Date.now()
  const terminos = terminosDeConsulta(mensaje)
  if (!terminos.length || (terminos.length === 1 && terminos[0].length < 8)) return null
  const explicito = contextoExplicito(mensaje)
  const grupo = opciones.contextoGrupo ?? { nivel: null, grado: null, fase: opciones.faseGrupo }
  const fase = explicito.fase ?? (explicito.nivel ? null : opciones.faseGrupo)
  // Lo que el docente dice manda; si no dice nada, el grupo activo.
  const contexto: ContextoEducativo = explicito.nivel ? { ...explicito, fase } : { ...grupo, fase }
  const [factual, curricular] = await Promise.all([
    buscarAcervo(sb, mensaje, { fase, autoridad: 'factual', limite: 12 }),
    opciones.curricular && fase ? buscarAcervo(sb, mensaje, { fase, autoridad: 'curricular', limite: 4 }) : Promise.resolve([] as FragmentoAcervo[]),
  ])
  const minimo = Math.min(2, terminos.length)
  const pertinentes = (lista: FragmentoAcervo[], n: number) => lista.filter((f) => terminosPresentes(`${f.encabezado} ${f.texto}`, terminos).length >= minimo).slice(0, n)
  const piezas: PiezaEvidencia[] = [
    ...priorizarPorNivel(pertinentes(factual, 12), terminos, contexto, 4, opciones.preferidas).map((f, i) => ({ clave: `E${i + 1}`, fragmento: f, extracto: extracto(f.texto, terminosPresentes(f.texto, terminos)) })),
    ...pertinentes(curricular, 2).map((f, i) => ({ clave: `C${i + 1}`, fragmento: f, extracto: extracto(f.texto, terminosPresentes(f.texto, terminos), 1200) })),
  ]
  const recuperados = factual.length + curricular.length
  return { piezas, terminos, fase, contexto, cicloVigente: cicloEscolarVigente(opciones.ahora), ms: Date.now() - t0, recuperados }
}

const anterior = (ciclo: string | null, vigente: string) => !!ciclo && ciclo < vigente
export function rotuloEdicion(ciclo: string | null, vigente: string): string {
  if (!ciclo) return ''
  return anterior(ciclo, vigente) ? `edición del ciclo ${ciclo} (anterior al ciclo vigente ${vigente})` : `edición del ciclo ${ciclo}`
}

// Precisión en todo turno educativo con tema, haya o no evidencia: claridad
// donde el conocimiento está bien establecido; matices solo donde existen.
export const INSTRUCCION_PRECISION_EDUCATIVA = 'PRECISIÓN EDUCATIVA: lo que está bien establecido, dilo con claridad y naturalidad, sin muletillas de duda. Evita reglas absolutas o atajos («si pasa X, siempre es Y») cuando tienen excepciones conocidas; si una generalización tiene una excepción relevante para el tema, menciónala en pocas palabras. No inventes reglas para recordar ni detalles técnicos de los que no estés seguro.'

export function bloqueEvidenciaAcervo(e: EvidenciaAcervo): string {
  if (!e.piezas.length) return ''
  const lineas = e.piezas.map(({ clave, fragmento: f, extracto: x }) => {
    const datos = [f.institucion.replace(/\s*\(.*\)$/, ''), f.titulo, rotuloEdicion(f.ciclo, e.cicloVigente), f.pagina ? `p. ${f.pagina}` : '', f.autoridad === 'curricular' ? `curricular SEP${e.fase ? `, fase ${e.fase}` : ''}` : 'factual'].filter(Boolean).join(' · ')
    return `[${clave}] ${datos}\n«${x}»`
  })
  return [
    'EVIDENCIA EDUCATIVA DEL ACERVO VERIFICADO (fragmentos recuperados para este turno):',
    lineas.join('\n\n'),
    'Cómo usarla:',
    '1. Apóyate en estos fragmentos para lo que afirmes del tema. Cuando uses información de un fragmento, escribe su clave ([E1], [C2]…) al final de la oración, del párrafo o del reactivo que se apoya en él; en exámenes, actividades y otros materiales, en el reactivo o la sección correspondiente. El sistema retira las claves del texto y presenta las fuentes debajo.',
    '2. Cita un fragmento solo donde dice lo mismo que afirmas (no basta con que comparta palabras): las fechas, cifras, nombres y clasificaciones de esa oración, párrafo o reactivo deben estar en él.',
    '3. Si un fragmento pertinente contradice lo que sabes, prevalece el fragmento, dentro de su contexto (tema, grado y edición). En contenidos, PDA, campos formativos y fase manda la autoridad curricular SEP [C…] y los datos del docente; una fuente factual nunca los sustituye.',
    '4. Lo que no esté en los fragmentos es conocimiento general: úsalo sin clave y con la misma precisión. Los ejemplos, aunque sean ilustrativos, deben ser correctos: un ejemplo didáctico nunca justifica un error.',
    '5. Una edición anterior al ciclo vigente es referencia, no la edición vigente: no la presentes como vigente.',
    '6. No menciones el acervo, las claves como tales ni enlaces.',
  ].join('\n')
}
