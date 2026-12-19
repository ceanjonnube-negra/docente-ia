// lib/asistente/deteccionFinTurno.ts
//
// Detección inteligente de fin de turno para el modo voz — reemplaza
// "esperar silencio fijo" por "leer la transcripción acumulada y decidir
// qué tan probable es que el maestro ya haya terminado su idea". Es
// heurística y local (regex sobre texto, cero llamadas de red): agregar
// aquí una clasificación con IA sería contradictorio con el objetivo de
// reducir latencia, ya que agregaría exactamente el tipo de viaje redondo
// que se está tratando de eliminar.
//
// Los tres tiempos de silencio (CASO A/B, ver analizarComplecionFrase) y
// el techo de seguridad (CASO D) viven aquí, en un solo lugar, para que
// nunca queden como números mágicos sueltos en motorOpenAIRealtime.ts.

import { esRecuperacionDePregunta } from './aceptacionVoz'

export const CONFIG_FIN_TURNO = {
  // CASO A — la transcripción acumulada tiene toda la forma de una idea
  // ya terminada (termina en . ? !): basta una pausa breve para cerrar
  // el turno y pedir la respuesta.
  //
  // CAUSA RAÍZ de "Gracias" separado como turno aparte (ver "Corregir
  // la conversación de voz — turnos cortados y respuestas excesivas"):
  // con 900ms, una oración corta que ya termina en punto ("...faltas.")
  // programaba el cierre casi de inmediato — más corto que la pausa
  // natural real antes de un cierre tipo "gracias" o una idea
  // relacionada que sigue. 1200ms (dentro del rango 900-1300ms pedido
  // como punto de partida) da más margen sin volver la respuesta
  // perceptiblemente lenta. Validar en dispositivo real y ajustar si
  // hace falta — no hay forma de medir la duración real de una pausa
  // humana sin probarlo.
  //
  // AJUSTE (reporte: "se detiene sola con una pausa breve al hablar, y
  // el texto parcial se envía sin confirmar" — el modo voz sigue siendo
  // conversación continua sin toques por turno, decisión de diseño ya
  // tomada; se mantiene el envío automático, solo se le da más margen a
  // la pausa antes de cerrar): 1200 → 2000ms. Sigue sin sentirse lento
  // (una pausa de "respiro" normal después de un punto cabe en 2s), pero
  // dobla el margen frente al valor anterior. Validar en dispositivo
  // real — no hay forma de medir la pausa humana real sin probarlo.
  //
  // AJUSTE (CORRECCIÓN AISLADA — "evitar envío prematuro y
  // fragmentación del dictado de voz"): 2000 → 2500ms — pequeña
  // ventana de tolerancia adicional, pedida explícitamente para no
  // cerrar el turno con una configuración de endpointing demasiado
  // agresiva. El caso reportado (instrucción con una pausa real de
  // 1-2s a la mitad) ya debería quedar cubierto por CASO B
  // (silencioFraseIncompletaMs, 3500ms, porque la frase corta a la
  // mitad de una idea normalmente termina en un conector colgante —
  // ver CONECTORES_COLGANTES abajo) — este margen extra en CASO A es
  // una capa adicional de tolerancia para el caso borde en que Whisper
  // puntúa el fragmento parcial como si ya hubiera cerrado una idea.
  //
  // AJUSTE (VOZ-L2, latencia medida en dispositivo real): 2500 → 1200ms.
  // Con Nivel0 compacto esta espera fija pasó a ser el tramo más largo de
  // una respuesta simple. Solo aplica a frases completas; CASO B (3500ms)
  // y la espera explícita no cambian. Validar en dispositivo real.
  silencioFraseCompletaMs: 1200,
  // CASO B — no hay señal clara de que la idea haya terminado (sin
  // puntuación de cierre, o termina en una palabra que normalmente
  // introduce algo más). Se espera más antes de cerrar, dándole al
  // maestro tiempo real de continuar sin cortarlo.
  //
  // AJUSTE (mismo reporte que arriba): 2500 → 3500ms — más paciencia
  // todavía cuando no hay ninguna señal de que la idea ya terminó, que
  // es exactamente el caso donde cortar a media frase es más molesto.
  // Validar en dispositivo real.
  silencioFraseIncompletaMs: 3500,
  // CASO D — respaldo final si nada de lo anterior aplicó (por ejemplo,
  // una transcripción vacía que después sí llega). No es el mecanismo
  // principal — ver SILENCIO_MAXIMO_MS en motorOpenAIRealtime.ts, que ya
  // cumplía este rol y se conserva sin cambios.
} as const

export type EstadoComplecionFrase = 'completa' | 'incompleta' | 'espera_explicita'

// Frases que indican explícitamente que el maestro va a seguir hablando
// — mientras la transcripción acumulada termine en una de estas, nunca
// se cierra el turno automáticamente (solo el botón manual o el techo de
// silencio prolongado lo harán).
const FRASES_ESPERA_EXPLICITA = [
  'espera', 'déjame pensar', 'dejame pensar', 'a ver', 'este',
  'y también', 'y tambien', 'otra cosa', 'además', 'ademas', 'pero',
  'quiero que',
]

// Última palabra típica de una frase que se quedó a medias (preposición,
// conjunción, artículo) — señal de que sigue algo después.
const CONECTORES_COLGANTES = new Set([
  'sobre', 'que', 'para', 'con', 'de', 'del', 'al', 'el', 'la', 'los', 'las',
  'un', 'una', 'y', 'o', 'pero', 'porque', 'cuando', 'donde', 'si', 'aunque',
  'también', 'tambien', 'además', 'ademas', 'a', 'en', 'su', 'sus', 'mi',
  'mis', 'como', 'es', 'son',
])

// Analiza la transcripción ACUMULADA de todo el turno hasta ahora (no
// solo el último fragmento) y decide qué tan probable es que el maestro
// ya haya terminado. El criterio por defecto, a propósito, es
// conservador: sin una señal clara de cierre (. ? !), se trata como
// incompleta — es preferible esperar un poco más (CASO B, 2-3s) que
// cortar una instrucción de varias partes a la mitad (ej. "Hazme cinco
// problemas de resta" + pausa + "para tercer grado" nunca debe cerrarse
// después del primer fragmento).
export function analizarComplecionFrase(textoAcumulado: string): EstadoComplecionFrase {
  const texto = textoAcumulado.trim()
  if (!texto) return 'incompleta'
  const textoLower = texto.toLowerCase()

  const terminaEnEspera = FRASES_ESPERA_EXPLICITA.some(
    frase => textoLower.endsWith(frase) || textoLower.endsWith(`${frase}...`) || textoLower.endsWith(`${frase},`)
  )
  if (terminaEnEspera) return 'espera_explicita'

  const ultimaPalabra = textoLower.match(/[a-záéíóúñ]+$/)?.[0] || ''
  if (CONECTORES_COLGANTES.has(ultimaPalabra)) return 'incompleta'
  if (/[,]$|\.\.\.$|…$/.test(texto)) return 'incompleta'

  // Señal fuerte de idea terminada: signo de cierre real al final, sin
  // nada colgando después. Whisper normalmente sí puntúa el final de una
  // idea completa — se confía en esa señal en vez de adivinar por
  // longitud o estructura de la frase.
  if (/[.?!]$/.test(texto)) return 'completa'

  return 'incompleta'
}

// Comandos locales de voz para detener la lectura: solo cuando son el
// turno COMPLETO (sin mayúsculas, espacios ni puntuación). «para» queda
// fuera a propósito: es ambiguo («para cuarto grado»).
export const COMANDOS_PARADA_VOZ = ['alto', 'detente', 'silencio', 'basta', 'ya'] as const
function normalizarComando(texto: string): string {
  return texto.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^a-zñ\s]/g, ' ').replace(/\s+/g, ' ').trim()
}

export function esComandoDeParada(texto: string): boolean {
  return (COMANDOS_PARADA_VOZ as readonly string[]).includes(normalizarComando(texto))
}

// «Léemelo» (V1): pedir que se lea en voz el último artefacto que quedó en
// pantalla. Solo el turno COMPLETO y con forma cerrada — cualquier palabra
// de más («léeme un cuento de dinosaurios», «léeme el examen de
// fracciones», «léelo y corrígelo») es una solicitud y va al Chat. Las
// formas ambiguas («dímelo con tu voz», «quiero escucharte») solo se
// atienden localmente si hay un artefacto que leer (lo decide el motor).
export type TipoArtefactoLectura = 'examen' | 'actividad' | 'planeacion' | 'documento'
export type PeticionLectura = { tipo: TipoArtefactoLectura | null; ambigua: boolean }

const RELLENO = '(?:por favor )?(?:me )?'
const CIERRE = '(?: otra vez| de nuevo)?(?: por favor)?'
const LEEMELO = 'lee ?me ?lo|lee ?lo|lee ?me ?la|lee ?la'
const PETICION_LECTURA_CLARA = new RegExp(`^${RELLENO}(?:(?:${LEEMELO})(?: en voz alta)?|lee ?me (?:eso|esto|el contenido)|lee ?me (?:el|la) (examen|actividad|planeacion|documento)|quiero escucharlo|lee en voz alta)${CIERRE}$`)
const PETICION_LECTURA_AMBIGUA = new RegExp(`^${RELLENO}(?:dimelo con tu voz|quiero escucharte)${CIERRE}$`)

export function detectarPeticionLectura(texto: string): PeticionLectura | null {
  const normal = normalizarComando(texto)
  const clara = PETICION_LECTURA_CLARA.exec(normal)
  if (clara) return { tipo: (clara[1] as TipoArtefactoLectura | undefined) ?? null, ambigua: false }
  return PETICION_LECTURA_AMBIGUA.test(normal) ? { tipo: null, ambigua: true } : null
}

// --- Comandos locales encadenados en un mismo turno ----------------------
// Realtime puede entregar dos instrucciones en una sola transcripción
// («Alto. Contéstame la pregunta.»). El turno se lee por cláusulas (cierres
// de oración) y se separan las cláusulas INICIALES que son, cada una
// completa, un comando local: parada, «Léemelo» o «contéstame la pregunta».
// Una cláusula con cualquier palabra de más (p. ej. «¿Quién tiene el
// promedio más alto?») nunca es un comando, así que una consulta normal no
// se toca. La parada puede preceder a cualquier cosa (la deja como solicitud
// nueva); la lectura y la recuperación solo como última cláusula.
export type ComandoLocal = { tipo: 'parada'; texto: string } | { tipo: 'lectura'; texto: string; peticion: PeticionLectura } | { tipo: 'recuperacion'; texto: string }

function clausulasDe(texto: string): { texto: string; inicio: number }[] {
  const r: { texto: string; inicio: number }[] = []
  const re = /[^.!?;…]+[.!?;…]*/g
  let m: RegExpExecArray | null
  while ((m = re.exec(texto)) !== null) if (m[0].trim()) r.push({ texto: m[0].trim(), inicio: m.index })
  return r
}

export function descomponerComandosLocales(texto: string): { comandos: ComandoLocal[]; resto: string } {
  const cs = clausulasDe(texto)
  const comandos: ComandoLocal[] = []
  for (let i = 0; i < cs.length; i++) {
    const c = cs[i].texto
    const ultima = i === cs.length - 1
    if (esComandoDeParada(c)) { comandos.push({ tipo: 'parada', texto: c }); continue }
    const lectura = ultima ? detectarPeticionLectura(c) : null
    if (lectura) { comandos.push({ tipo: 'lectura', texto: c, peticion: lectura }); continue }
    if (ultima && esRecuperacionDePregunta(c)) { comandos.push({ tipo: 'recuperacion', texto: c }); continue }
    return { comandos, resto: texto.slice(cs[i].inicio).trim() }
  }
  return { comandos, resto: '' }
}

// Texto sin las paradas iniciales (lo que sigue tras «Alto.»).
export function sinParadasIniciales(texto: string): { paradas: number; resto: string } {
  const cs = clausulasDe(texto)
  let i = 0
  while (i < cs.length && esComandoDeParada(cs[i].texto)) i++
  return { paradas: i, resto: i < cs.length ? texto.slice(cs[i].inicio).trim() : '' }
}
