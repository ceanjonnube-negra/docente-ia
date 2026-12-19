// lib/vigilancia/referencias/curricular.ts
//
// Estructura curricular de los Programas Sintéticos (puro, sin red): a partir
// de las páginas del texto canónico se reconstruyen unidades «campo formativo
// · contenido · procesos de desarrollo de aprendizaje (PDA)» de UNA fase. Las
// tablas del PDF se linealizan con las columnas de grados intercaladas, así
// que los PDA se atribuyen a la fase (con sus grados), nunca a un grado
// específico. También: preguntas curriculares y equivalencias terminológicas.

import { normalizarOficial } from './verificar'

export const CAMPOS_FORMATIVOS = ['Lenguajes', 'Saberes y Pensamiento Científico', 'Ética, Naturaleza y Sociedades', 'De lo Humano y lo Comunitario'] as const
export const GRADOS_DE_FASE: Record<number, string> = { 1: 'educación inicial', 2: '1°, 2° y 3° de preescolar', 3: '1° y 2° de primaria', 4: '3° y 4° de primaria', 5: '5° y 6° de primaria', 6: '1°, 2° y 3° de secundaria' }

// Verbos con que inician los PDA (tercera persona); un contenido es una frase nominal.
const VERBOS_PDA = new Set(('identifica reconoce usa utiliza comprende reflexiona planea infiere establece explica describe analiza compara elabora emplea expresa participa indaga escribe lee distingue propone valora representa resuelve calcula mide construye interpreta clasifica argumenta investiga selecciona formula organiza registra experimenta observa aplica conoce narra dialoga practica realiza relaciona ubica asume respeta reconstruye disena crea produce comunica explora manifiesta muestra favorece convive colabora cuida toma decide genera desarrolla integra aprecia disfruta dibuja escucha juega menciona nombra cuenta agrupa ordena estima suma resta multiplica divide traza localiza argumentan reconocen identifican fortalece promueve modela lleva busca discute evalua revisa corrige redacta sintetiza resume consulta deduce justifica opina debate cuestiona plantea vincula ejerce practican hace indica se es parafrasea determina interactua planifica contrasta improvisa recolecta comparte adapta socializa entrevista ejemplifica distingue propicia emite descubre').split(' '))

export type UnidadCurricular = { id: string; encabezado: string; texto: string; fase: number; campo: string; contenido: string }

const campoEnEncabezado = (linea: string): string | null => {
  const n = normalizarOficial(linea)
  if (!n.includes('programa sintetico')) return null
  return CAMPOS_FORMATIVOS.find((c) => n.includes(normalizarOficial(c))) ?? null
}

// Oraciones: se unen líneas hasta un punto final; una nueva oración empieza
// con mayúscula después de un punto.
function oraciones(lineas: string[]): string[] {
  const salida: string[] = []
  let actual = ''
  for (const l of lineas.map((x) => x.replace(/\s+/g, ' ').trim()).filter(Boolean)) {
    if (actual && /[.]$/.test(actual) && /^[A-ZÁÉÍÓÚÑ¿¡«"]/.test(l)) { salida.push(actual); actual = l }
    else actual = actual ? `${actual} ${l}` : l
  }
  if (actual) salida.push(actual)
  return salida
}

export function unidadesCurriculares(paginas: { texto: string }[], fase: number): UnidadCurricular[] {
  const unidades: UnidadCurricular[] = []
  let campo: string | null = null
  for (const p of paginas) {
    const lineas = p.texto.split('\n')
    const enc = lineas.slice(0, 3).map(campoEnEncabezado).find(Boolean)
    if (enc) campo = enc
    // Solo páginas de la tabla «Contenidos | Procesos de desarrollo de aprendizaje».
    const i = lineas.findIndex((l) => /grado/i.test(l) && /(primer|segundo|tercer|cuarto|quinto|sexto)/i.test(l))
    if (!campo || i < 0 || !lineas.some((l) => /^Contenidos\s*$/i.test(l.trim()))) continue
    let contenido: string | null = null
    let pdas: string[] = []
    const cerrar = () => {
      if (contenido && pdas.length) {
        unidades.push({
          id: `cur-f${fase}-${unidades.length + 1}`, fase, campo: campo!, contenido,
          encabezado: `${campo} · Contenido: ${contenido}`,
          texto: `Fase ${fase} (${GRADOS_DE_FASE[fase]}) · Campo formativo: ${campo}\nContenido: ${contenido}\nProcesos de desarrollo de aprendizaje de la fase: ${pdas.join(' ')}`,
        })
      }
    }
    for (const o of oraciones(lineas.slice(i + 1))) {
      const primera = normalizarOficial(o.split(' ')[0] ?? '').replace(/[^a-zñ]/g, '')
      // Un contenido es una frase nominal breve que empieza con mayúscula; lo
      // que empieza con verbo o en minúscula (continuación) es PDA.
      if (VERBOS_PDA.has(primera) || !/^[A-ZÁÉÍÓÚÑ]/.test(o)) { if (contenido) pdas.push(o) }
      else if (o.length <= 160) { cerrar(); contenido = o.replace(/\.$/, ''); pdas = [] }
      else if (contenido) pdas.push(o)
    }
    cerrar()
  }
  // Un contenido puede continuar en la página siguiente: se fusionan repetidos.
  const fusion = new Map<string, UnidadCurricular>()
  for (const u of unidades) {
    const k = `${u.campo}|${normalizarOficial(u.contenido)}`
    const previa = fusion.get(k)
    if (previa) previa.texto += ` ${u.texto.split('Procesos de desarrollo de aprendizaje de la fase: ')[1] ?? ''}`
    else fusion.set(k, { ...u })
  }
  return [...fusion.values()]
}

// Pregunta curricular: campos, ejes, contenidos, PDA, fases, perfil de egreso.
const CURRICULAR = /\b(campos? formativos?|ejes? articuladores?|contenidos?|pda|procesos? de desarrollo|fase [1-6]|lenguajes|saberes y pensamiento|etica, naturaleza|lo humano y lo comunitario|perfil de egreso|programa sintetico|programas sinteticos|plan de estudio)\b/
export const esPreguntaCurricular = (mensaje: string) => CURRICULAR.test(normalizarOficial(mensaje))
// Fase pedida explícitamente en la pregunta («fase 4»).
export const faseEnPregunta = (mensaje: string): number | null => Number(normalizarOficial(mensaje).match(/\bfase ([1-6])\b/)?.[1]) || null

// Equivalencias terminológicas oficiales (normalizadas) y singular/plural.
const EQUIVALENCIAS: Record<string, string[]> = {
  pda: ['procesos', 'desarrollo', 'aprendizaje'],
  nem: ['nueva', 'escuela', 'mexicana'],
  fin: ['termino', 'termina', 'concluye', 'conclusion', 'concluira', 'terminara', 'finaliza'],
  termina: ['termino', 'concluye', 'conclusion', 'concluira', 'terminara'],
  inicio: ['inicia', 'iniciara', 'comienza', 'comenzara'],
  vacaciones: ['vacacional', 'receso'],
}
export function expandirTerminos(terminos: string[]): string[] {
  return [...new Set(terminos.flatMap((w) => [raiz(w), ...(EQUIVALENCIAS[w] ?? []).map(raiz)]))]
}
// Raíz mínima: singular de plurales regulares (ejes→eje, campos→campo, contenidos→contenido).
export const raiz = (w: string) => (w.length > 4 && w.endsWith('es') && !w.endsWith('ces') ? w.slice(0, -2) : w.length > 3 && w.endsWith('s') ? w.slice(0, -1) : w)
