// lib/acervo/evidencia.ts
//
// Evidencia del acervo educativo para el Chat IA (F2), sin IA:
//   - fase del turno: la que el docente dice explícitamente («para 5° de
//     primaria») o, si no, la de su grupo activo.
//   - recuperación selectiva: solo con términos de TEMA (las palabras de la
//     tarea —mapa, examen, actividad…— no cuentan); factual y, con fase,
//     curricular (contenidos, PDA, campos formativos de ESA fase).
//   - pertinencia: un fragmento entra solo si contiene al menos dos términos
//     de la consulta como palabras exactas; una consulta de un solo término
//     solo recupera si es un concepto específico (8 letras o más:
//     «fotosíntesis»), nunca con palabras cortas («hola»).
//   - paquete con claves: [E1…] factual, [C1…] curricular; extracto
//     centrado en lo pertinente, con institución, edición y ciclo. Una
//     edición anterior al ciclo vigente se rotula como tal.

import type { SupabaseClient } from '@supabase/supabase-js'
import { buscarAcervo, terminosDeConsulta, type FragmentoAcervo } from './recuperar'

export type PiezaEvidencia = { clave: string; fragmento: FragmentoAcervo; extracto: string }
export type EvidenciaAcervo = { piezas: PiezaEvidencia[]; terminos: string[]; fase: number | null; cicloVigente: string; ms: number; recuperados: number }

// Activo en Preview (E2E, donde existe el acervo) o con ACERVO_EDUCATIVO=1;
// ACERVO_EDUCATIVO=0 lo apaga. Production no lo tiene hasta su promoción.
export const acervoActivo = (env = process.env) => env.ACERVO_EDUCATIVO !== '0' && (env.VERCEL_ENV === 'preview' || env.ACERVO_EDUCATIVO === '1')

const normal = (t: string) => t.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase()
const ORDINALES: Record<string, number> = { primer: 1, primero: 1, segundo: 2, tercer: 3, tercero: 3, cuarto: 4, quinto: 5, sexto: 6 }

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

const contiene = (texto: string, termino: string) => new RegExp(`(^|[^a-zñ0-9])${termino}([^a-zñ0-9]|$)`).test(texto)
export function terminosPresentes(fragmento: string, terminos: string[]): string[] {
  const t = normal(fragmento)
  return terminos.filter((x) => contiene(t, x))
}

// Extracto de hasta 900 caracteres alrededor del primer término pertinente.
export function extracto(texto: string, terminos: string[], maximo = 900): string {
  const plano = texto.replace(/\s+/g, ' ').trim()
  if (plano.length <= maximo) return plano
  const n = normal(plano)
  const pos = Math.min(...terminos.map((x) => n.search(new RegExp(`(^|[^a-zñ0-9])${x}`))).filter((i) => i >= 0), plano.length)
  const inicio = Math.max(0, Math.min(pos - 250, plano.length - maximo))
  return `${inicio > 0 ? '…' : ''}${plano.slice(inicio, inicio + maximo).trim()}${inicio + maximo < plano.length ? '…' : ''}`
}

export async function prepararEvidenciaAcervo(sb: SupabaseClient, mensaje: string, opciones: { faseGrupo: number | null; curricular: boolean; ahora?: Date }): Promise<EvidenciaAcervo | null> {
  const t0 = Date.now()
  const terminos = terminosDeConsulta(mensaje)
  if (!terminos.length || (terminos.length === 1 && terminos[0].length < 8)) return null
  const fase = faseExplicita(mensaje) ?? opciones.faseGrupo
  const [factual, curricular] = await Promise.all([
    buscarAcervo(sb, mensaje, { fase, autoridad: 'factual', limite: 8 }),
    opciones.curricular && fase ? buscarAcervo(sb, mensaje, { fase, autoridad: 'curricular', limite: 4 }) : Promise.resolve([] as FragmentoAcervo[]),
  ])
  const minimo = Math.min(2, terminos.length)
  const pertinentes = (lista: FragmentoAcervo[], n: number) => lista.filter((f) => terminosPresentes(`${f.encabezado} ${f.texto}`, terminos).length >= minimo).slice(0, n)
  const piezas: PiezaEvidencia[] = [
    ...pertinentes(factual, 4).map((f, i) => ({ clave: `E${i + 1}`, fragmento: f, extracto: extracto(f.texto, terminosPresentes(f.texto, terminos)) })),
    ...pertinentes(curricular, 2).map((f, i) => ({ clave: `C${i + 1}`, fragmento: f, extracto: extracto(f.texto, terminosPresentes(f.texto, terminos), 1200) })),
  ]
  const recuperados = factual.length + curricular.length
  return { piezas, terminos, fase, cicloVigente: cicloEscolarVigente(opciones.ahora), ms: Date.now() - t0, recuperados }
}

const anterior = (ciclo: string | null, vigente: string) => !!ciclo && ciclo < vigente
export function rotuloEdicion(ciclo: string | null, vigente: string): string {
  if (!ciclo) return ''
  return anterior(ciclo, vigente) ? `edición del ciclo ${ciclo} (anterior al ciclo vigente ${vigente})` : `edición del ciclo ${ciclo}`
}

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
    '1. Escribe la clave ([E1], [C2]…) inmediatamente después de una afirmación SOLO si ese fragmento dice lo mismo que afirmas (no basta con que comparta palabras).',
    '2. Fechas, cifras, nombres y clasificaciones que acompañes de una clave deben estar en ese fragmento. Si el fragmento no lo dice, no pongas la clave.',
    '3. Lo que no esté en los fragmentos es conocimiento general: puedes usarlo sin clave, con precisión; si no tienes certeza de un dato, no lo afirmes o dilo.',
    '4. Los ejemplos, aunque sean ilustrativos, deben ser correctos: un ejemplo didáctico nunca justifica un error.',
    '5. Contenidos, PDA, campos formativos y fase: de los datos del docente y de los fragmentos curriculares [C…]; una fuente factual nunca los sustituye.',
    '6. Una edición anterior al ciclo vigente es referencia, no la edición vigente: no la presentes como vigente.',
    '7. No menciones el acervo, las claves como tales ni enlaces: el sistema presenta las fuentes debajo de tu respuesta.',
  ].join('\n')
}
