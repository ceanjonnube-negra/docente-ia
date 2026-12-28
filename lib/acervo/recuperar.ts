// lib/acervo/recuperar.ts
//
// Recuperación del acervo educativo antes de generar (sin IA): términos de
// la consulta (sin palabras vacías), búsqueda determinista en el índice
// (buscar_acervo) con separación curricular estricta por fase. Devuelve
// fragmentos con su enlace directo a la página oficial. La integración al
// Chat IA (paquete de evidencia y fundamentación) es F2.

import type { SupabaseClient } from '@supabase/supabase-js'
import type { AutoridadAcervo } from './catalogo'

export type FragmentoAcervo = {
  fragmento_id: number; identidad: string; titulo: string; institucion: string; autoridad: AutoridadAcervo
  ciclo: string | null; pagina: number | null; encabezado: string; texto: string; url: string
  niveles: string[]; grados: number[]; fases: number[]; puntaje: number
}

const VACIAS = new Set(('a al algo algun alguna algunos ante antes aqui asi aun bajo bien cada como con contra cual cuales cuando cuanto de del desde donde dos el ella ellas ellos en entre era es esa ese eso esta este esto estos fue ha hay hasta la las le les lo los mas me mi mis muy ni no nos o otra otro para pero poco por porque que quien se ser si sin sobre son su sus tambien tan te tener tiene todo tu tus un una uno unos y ya yo ' +
  'explica explicame dime dame hazme haz cuales cual quiero necesito puedes podrias favor sobre acerca tema clase alumnos alumno grado grupo maestro maestra ' +
  // Palabras de la TAREA (qué producir), no del tema: no recuperan evidencia.
  // («mapa», «línea», «tiempo» o «cuadro» pueden ser el tema: solo se retiran en su frase operativa, ver OPERATIVAS.)
  'compara comparar resumen resume actividad actividades examen examenes cuestionario cuestionarios ' +
  'preguntas pregunta planeacion planea ejercicios ejercicio material materiales ejemplo ejemplos explicacion interactiva interactivo breve corta corto ' +
  'explicalo explicala explicalos describe define funciona funcionan sirve significa ' +
  'primer primero segundo tercer tercero cuarto quinto sexto primaria secundaria preescolar escuela salon grupo nivel docente ninos ninas cuando donde').split(' '))
const normal = (t: string) => t.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase()

// Formas de una palabra para comparar consulta y fragmentos con la MISMA
// normalización: la palabra y su singular regular («humos» → humo, «gases»
// → gas, «luces» → luz). Dos palabras coinciden si comparten una forma. No
// es lematización: «planas» no es «plan» ni «iguales» es «iguala».
export function formas(palabra: string): string[] {
  const w = palabra
  const salida = [w]
  if (w.length > 4 && w.endsWith('ces')) salida.push(`${w.slice(0, -3)}z`)
  else if (w.length > 4 && /[^aeiou]es$/.test(w)) salida.push(w.slice(0, -2))
  else if (w.length > 3 && /[aeiou]s$/.test(w)) salida.push(w.slice(0, -1))
  return salida
}
export const coinciden = (a: string, b: string) => { const fa = formas(a); return formas(b).some((x) => fa.includes(x)) }

// Verbos conversacionales con pronombres pegados («explícamelo», «cuéntame»,
// «muéstrame»): piden la tarea, no nombran el tema. Solo con pronombre:
// «muestra», «cuenta» o «ayuda» solos pueden ser sustantivos y se conservan.
const VERBO_CONVERSACIONAL = /^(?:explica|cuenta|ensena|muestra|ayuda|haz|da|di|pon|lee|resume|describe|aclara|repite|define|platica|detalla|desarrolla|elabora|genera|prepara|crea|redacta|escribe|dibuja|compara|traduce|pasa|manda|envia)(?:(?:me|te|nos|le|les|se)(?:lo|la|los|las)?|lo|la|los|las)$/
export const esVerboConversacional = (p: string) => VERBO_CONVERSACIONAL.test(p)

// Instrucciones OPERATIVAS de una solicitud de material (qué producir, cuánto y
// cómo), reconocidas como FRASES en su contexto y nunca como palabras sueltas:
// «opción», «respuesta», «evaluación», «plan», «fuentes de energía» o «el tiempo
// atmosférico» siguen siendo tema. Solo se retiran si el mensaje PIDE producir
// algo (en una consulta, «reactivos de opción múltiple» puede ser el tema).
const NUMERO = '(?:\\d{1,3}|un|una|dos|tres|cuatro|cinco|seis|siete|ocho|nueve|diez|once|doce|quince|veinte|treinta)'
const OPERATIVAS: RegExp[] = [
  new RegExp(`\\b${NUMERO}\\s+(?:reactivos?|preguntas?|ejercicios?|items?|incisos?)\\b`, 'g'),
  /\b(?:de\s+)?opcion(?:es)?\s+multiples?\b/g,
  /\bverdadero\s+(?:o|y)\s+falso\b/g,
  /\b(?:claves?|hojas?)\s+de\s+respuestas?\b/g,
  /\b(?:mapas?\s+(?:conceptual(?:es)?|mental(?:es)?)|lineas?\s+del?\s+tiempo|cuadros?\s+(?:comparativos?|sinopticos?))\b/g,
  // Procedencia pedida: «utiliza fuentes históricas verificadas», «con fuentes oficiales».
  /\b(?:utiliza|usa|cita|consulta|con|incluye|agrega)\s+(?:las\s+|sus\s+)?fuentes(?:\s+(?:historicas|oficiales|verificadas|confiables|bibliograficas|primarias|secundarias))*\b/g,
  /\bfuentes(?:\s+(?:historicas|oficiales|bibliograficas))?\s+(?:verificadas|confiables)\b/g,
  // La misma procedencia cuando el verbo de petición ya se retiró («Utiliza
  // fuentes oficiales.» al inicio de una oración): exige un calificador de
  // procedencia («fuentes de energía» es un tema, no una petición).
  /\b(?:las\s+|sus\s+)?(?:fuentes|referencias)(?:\s+(?:historicas|oficiales|verificadas|confiables|bibliograficas|primarias|secundarias))+(?:\s+de\s+la\s+sep)?\b/g,
]
// Verbo de petición al inicio de una cláusula («Elabora…», «… e incluye…»).
const PETICION = /(^|[.;:,¡!¿?]|\s[ye]\s)(\s*)(elabora|incluye|agrega|anade|utiliza|usa|genera|haz|hazme|crea|prepara|redacta|escribe|disena|arma|organiza|incorpora|considera|realiza|dame|da|dime)\b/g
// Límite temático explícito de la solicitud: lo que sigue a «sobre», «acerca de»
// o «tema», hasta el fin de su cláusula, ES el tema; una expresión operativa
// dentro de él («una guía sobre cómo usar la opción múltiple») se conserva.
const MARCA_TEMA = /\b(?:sobre|acerca\s+de|tema(?:\s+de)?:?)\s/g
const FIN_DE_CLAUSULA = new RegExp(`[.;!?]|,\\s*(?:con|y|e|para)\\b|\\s[ye]\\s+(?:${PETICION.source.match(/\((elabora[^)]*)\)\\b/)![1]})\\b`)
// Conectores dentro de un nombre propio compuesto («Plan de Iguala»).
const CONECTORES = new Set(['de', 'del', 'la', 'las', 'los', 'el', 'y', 'e'])

// Términos del TEMA en el orden de la consulta (el orden permite las frases:
// «plan de iguala» → plan, iguala). Años y cifras de 3–4 dígitos se conservan.
// El límite se aplica DESPUÉS de retirar lo operativo, con prioridad para los
// nombres propios y compuestos (palabras con mayúscula fuera del inicio de una
// oración, o unidas por conectores a otra con mayúscula); se devuelven en su
// orden original.
export function terminosDeConsulta(consulta: string, maximo = 8): string[] {
  return analizarConsulta(consulta, maximo).terminos
}

// Expresiones de ENCUADRE de la solicitud, reconocidas por su función en la
// frase (nunca por una lista de palabras): el verbo de una cláusula relativa o
// pasiva que describe el tema («los elementos que NECESITAN», «los productos
// que se GENERAN») y el infinitivo con pronombre pegado («para REALIZARLA»).
// La misma palabra fuera de esa función sigue siendo un término del tema.
const VERBO_PLURAL = /(?:an|en|amos|emos|imos|aron|ieron|aban|ian)$/
const INFINITIVO_CON_PRONOMBRE = /^[a-zñ]{3,}(?:ar|er|ir)(?:la|las|lo|los|le|les|se)$/
function esEncuadre(palabras: string[], i: number): boolean {
  const p = palabras[i], a = palabras[i - 1], b = palabras[i - 2]
  if (INFINITIVO_CON_PRONOMBRE.test(p)) return true
  // Solo en una cláusula relativa («que se generan»); en una pregunta directa
  // («¿Cuándo se firmó…?») el verbo es lo que se pregunta.
  if (a === 'se' && b === 'que') return true
  return a === 'que' && VERBO_PLURAL.test(p) && p.length > 4
}

export function analizarConsulta(consulta: string, maximo = 8): { terminos: string[]; encuadre: string[] } {
  const original = consulta.normalize('NFC')
  // Misma longitud que el original (carácter por carácter) para conservar posiciones.
  let texto = [...original].map((c) => { const n = normal(c); return n.length === 1 ? n : ' ' }).join('')
  const blanco = (m: string) => ' '.repeat(m.length)
  const pide = new RegExp(PETICION.source).test(texto) || /^\s*[¡¿]?\s*[a-z]+(?:me|nos|selo|melo|mela)\b/.test(texto)
  // Segmentos temáticos explícitos, antes de retirar los verbos que cierran su
  // cláusula (ante la duda, se conserva el término).
  const temas = [...texto.matchAll(MARCA_TEMA)].map((m) => { const inicio = m.index! + m[0].length; const fin = texto.slice(inicio).search(FIN_DE_CLAUSULA); return { inicio, fin: fin < 0 ? texto.length : inicio + fin } })
  texto = texto.replace(PETICION, (_m, a: string, b: string, v: string) => a + b + blanco(v))
  const enTema = (i: number, n: number) => temas.some((t) => i < t.fin && i + n > t.inicio)
  if (pide) for (const r of OPERATIVAS) texto = texto.replace(r, (m: string, ...a: unknown[]) => (enTema(a[a.length - 2] as number, m.length) ? m : blanco(m)))
  const vistos = new Set<string>()
  const candidatos: { termino: string; orden: number; propio: boolean }[] = []
  const tokens = [...texto.matchAll(/[a-zñ]+|\d{3,4}/g)]
  const palabras = tokens.map((m) => m[0])
  const encuadre = new Set<string>()
  const mayuscula = (i: number) => { const c = original[tokens[i].index!]; return c !== c.toLowerCase() }
  const inicioDeOracion = (i: number) => /(^|[.!?¿¡:]\s*)$/.test(original.slice(0, tokens[i].index!).trimEnd() + (tokens[i].index ? ' ' : ''))
  // Palabra con mayúscula y vecina (salvando conectores) de otra con mayúscula.
  const enCompuesto = (i: number) => {
    for (const paso of [-1, 1]) {
      let j = i + paso
      while (tokens[j] && CONECTORES.has(tokens[j][0])) j += paso
      if (tokens[j] && mayuscula(j) && !inicioDeOracion(j)) return true
    }
    return false
  }
  tokens.forEach((m, i) => {
    const p = m[0]
    if ((p.length < 3 && !/^\d/.test(p)) || VACIAS.has(p) || esVerboConversacional(p) || vistos.has(p)) return
    if (esEncuadre(palabras, i)) { encuadre.add(p); return }
    vistos.add(p)
    candidatos.push({ termino: p, orden: i, propio: mayuscula(i) && (!inicioDeOracion(i) || enCompuesto(i)) })
  })
  const terminos = candidatos
    .map((c, k) => ({ ...c, k }))
    .sort((a, b) => Number(b.propio) - Number(a.propio) || a.k - b.k)
    .slice(0, maximo)
    .sort((a, b) => a.k - b.k)
    .map((c) => c.termino)
  // Una palabra que en otra parte del mensaje SÍ es tema no es encuadre.
  return { terminos, encuadre: [...encuadre].filter((e) => !terminos.includes(e)) }
}

// Términos NUCLEARES del tema: el tema que Nivel0 ya extrajo (si el docente lo
// dijo) o, sin él, el primer segmento tras la marca temática («sobre…»,
// «acerca de…», «tema:») hasta su primera enumeración o cláusula («, los
// elementos…», «: el Plan de Iguala…», «que…»). Son los conceptos que
// originaron la búsqueda: su frecuencia en lo recuperado nunca los vuelve
// genéricos. Sin tema ni marca temática: ninguno (la regla de siempre).
export function nucleoDeConsulta(consulta: string, tema?: string | null): string[] {
  const corte = (t: string) => t.split(/[,:;.()]|\s(?:y|e|que|con|para|incluye|utiliza)\s/i)[0]
  const temaLimpio = tema?.trim()
  if (temaLimpio) return analizarConsulta(corte(temaLimpio), 4).terminos
  const plano = consulta.normalize('NFC')
  const m = plano.match(/\b(?:sobre|acerca\s+de|tema(?:\s+de)?:?)\s/i)
  if (!m) return []
  return analizarConsulta(`sobre ${corte(plano.slice(m.index! + m[0].length))}`, 4).terminos
}

export async function buscarAcervo(sb: SupabaseClient, consulta: string, opciones: { fase?: number | null; autoridad?: AutoridadAcervo | null; limite?: number; terminos?: string[] } = {}): Promise<FragmentoAcervo[]> {
  const terminos = opciones.terminos ?? terminosDeConsulta(consulta)
  if (!terminos.length) return []
  const r = await sb.rpc('buscar_acervo', { p_terminos: terminos, p_fase: opciones.fase ?? null, p_autoridad: opciones.autoridad ?? null, p_limite: opciones.limite ?? 6 })
  if (r.error) throw new Error(`acervo: ${r.error.message}`)
  return (r.data ?? []) as FragmentoAcervo[]
}
