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
  ciclo: string | null; pagina: number | null; encabezado: string; texto: string; url: string; puntaje: number
}

const VACIAS = new Set(('a al algo algun alguna algunos ante antes aqui asi aun bajo bien cada como con contra cual cuales cuando cuanto de del desde donde dos el ella ellas ellos en entre era es esa ese eso esta este esto estos fue ha hay hasta la las le les lo los mas me mi mis muy ni no nos o otra otro para pero poco por porque que quien se ser si sin sobre son su sus tambien tan te tener tiene todo tu tus un una uno unos y ya yo ' +
  'explica explicame dime dame hazme haz cuales cual quiero necesito puedes podrias favor sobre acerca tema clase alumnos alumno grado grupo maestro maestra ' +
  // Palabras de la TAREA (qué producir), no del tema: no recuperan evidencia.
  'mapa mapas conceptual mental linea lineas tiempo cuadro comparativo comparativa compara comparar resumen resume actividad actividades examen examenes ' +
  'preguntas pregunta planeacion planea ejercicios ejercicio material materiales ejemplo ejemplos explicacion interactiva interactivo breve corta corto ' +
  'explicalo explicala explicalos describe define funciona funcionan sirve significa ' +
  'primer primero segundo tercer tercero cuarto quinto sexto primaria secundaria preescolar escuela salon grupo nivel docente ninos ninas cuando donde').split(' '))
const normal = (t: string) => t.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase()

// Términos en el orden de la consulta (el orden permite las frases: «plan de
// iguala» → plan, iguala). Años y cifras de 3–4 dígitos se conservan.
export function terminosDeConsulta(consulta: string, maximo = 8): string[] {
  const vistos = new Set<string>()
  const salida: string[] = []
  for (const p of normal(consulta).match(/[a-zñ]+|\d{3,4}/g) ?? []) {
    if ((p.length < 3 && !/^\d/.test(p)) || VACIAS.has(p) || vistos.has(p)) continue
    vistos.add(p)
    salida.push(p)
    if (salida.length >= maximo) break
  }
  return salida
}

export async function buscarAcervo(sb: SupabaseClient, consulta: string, opciones: { fase?: number | null; autoridad?: AutoridadAcervo | null; limite?: number } = {}): Promise<FragmentoAcervo[]> {
  const terminos = terminosDeConsulta(consulta)
  if (!terminos.length) return []
  const r = await sb.rpc('buscar_acervo', { p_terminos: terminos, p_fase: opciones.fase ?? null, p_autoridad: opciones.autoridad ?? null, p_limite: opciones.limite ?? 6 })
  if (r.error) throw new Error(`acervo: ${r.error.message}`)
  return (r.data ?? []) as FragmentoAcervo[]
}
