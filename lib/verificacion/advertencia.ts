// lib/verificacion/advertencia.ts
//
// Advertencia de errores RESIDUALES de un material (compartido cliente/
// servidor, sin IA y SIN analizar el texto). La única fuente de verdad es el
// servidor: después de todas las reparaciones (integridad estructural, V3-A,
// V3-B) revalida el material definitivo y guarda sus defectos objetivos que
// quedan como metadata del mensaje (mensajes_chat.contenido.residuales, en la
// misma inserción del turno; migración 20261226000000). El cliente solo los
// presenta, fuera de la tarjeta (no se copian, imprimen ni descargan).
// Solo errores objetivos confirmados que afectan el uso del material; nunca
// observaciones de calidad. La ausencia de residuales NO significa validación
// semántica completa (solo que no quedó ningún defecto objetivo detectable).

export const DEFECTOS_RESIDUALES = [
  'bloque_duplicado', 'letras_repetidas', 'opcion_vacia', 'denominador_cero', 'opcion_autocorregida', 'clave_sin_opcion', 'numeracion_duplicada', 'cantidad_opciones',
  'multiples_correctas', 'sin_opcion_correcta', 'clave_incorrecta', 'opciones_equivalentes', 'respuesta_incorrecta', 'procedimiento_incorrecto', 'operacion_incorrecta', 'respuesta_inconsistente_con_operacion',
  'puntaje_incoherente', 'escala_fuera_de_rango', 'escala_con_huecos', 'escala_traslapada', 'escala_incompleta',
  // Distractor que repite la respuesta correcta con una condición añadida
  // (migración 20261228000000). Solo lo CONFIRMA una verificación semántica:
  // la capa determinista emite señales (senalesSemanticas), nunca el residual.
  'distractor_condicionado',
  // V4 (migración 20261227000000): texto con alfabetos mezclados y afirmaciones
  // que la revisión semántica señaló sin que exista prueba (nunca «error»).
  'texto_mezclado', 'afirmacion_dudosa',
  // Recurso visual que el reactivo afirma incluir y el material no trae
  // (recursosReferidosAusentes, determinista; migración 20261230000000).
  'recurso_ausente',
] as const
export type DefectoResidual = (typeof DEFECTOS_RESIDUALES)[number]
// reactivo: número VISIBLE del reactivo, o null si el defecto es de todo el
// material. ambito (opcional, migración 20261231000003): la sección numerada
// que lo contiene (1 = la primera), solo cuando su número se repite en otra
// sección; sin él, el número identifica al reactivo (contrato anterior).
export type Residual = { reactivo: number | null; defecto: DefectoResidual; ambito?: number }
export const mismoResidual = (a: Residual, b: Residual) => a.reactivo === b.reactivo && a.defecto === b.defecto && (a.ambito ?? null) === (b.ambito ?? null)
export const MAXIMO_RESIDUALES = 60

// Lectura defensiva (misma forma que valida la base): lista cerrada,
// reactivo 1..99 o null, ámbito opcional 1..99 (solo con reactivo), sin
// duplicados, acotada.
export function leerResiduales(valor: unknown): Residual[] {
  if (!Array.isArray(valor)) return []
  const vistos = new Set<string>()
  const salida: Residual[] = []
  for (const r of valor) {
    if (!r || typeof r !== 'object') continue
    const { reactivo, defecto, ambito } = r as { reactivo?: unknown; defecto?: unknown; ambito?: unknown }
    if (!(DEFECTOS_RESIDUALES as readonly string[]).includes(String(defecto))) continue
    if (!(reactivo === null || (Number.isInteger(reactivo) && (reactivo as number) >= 1 && (reactivo as number) <= 99))) continue
    const conAmbito = 'ambito' in (r as object)
    if (conAmbito && (reactivo === null || !Number.isInteger(ambito) || (ambito as number) < 1 || (ambito as number) > 99)) continue
    const clave = `${reactivo}:${conAmbito ? ambito : '-'}:${defecto}`
    if (vistos.has(clave)) continue
    vistos.add(clave)
    salida.push({ reactivo: reactivo as number | null, defecto: defecto as DefectoResidual, ...(conAmbito ? { ambito: ambito as number } : {}) })
    if (salida.length >= MAXIMO_RESIDUALES) break
  }
  return salida
}

const DEL_REACTIVO: Partial<Record<DefectoResidual, string>> = {
  multiples_correctas: 'tiene más de una opción correcta',
  sin_opcion_correcta: 'no tiene ninguna opción correcta',
  clave_incorrecta: 'tiene la clave incorrecta',
  opciones_equivalentes: 'tiene opciones con el mismo valor',
  distractor_condicionado: 'tiene una opción que repite la respuesta correcta con una condición añadida',
  respuesta_incorrecta: 'tiene una respuesta incorrecta',
  procedimiento_incorrecto: 'tiene un procedimiento incorrecto',
  operacion_incorrecta: 'tiene una operación incorrecta',
  respuesta_inconsistente_con_operacion: 'tiene una respuesta que no coincide con su operación',
  bloque_duplicado: 'tiene dos bloques de opciones',
  letras_repetidas: 'tiene letras de opción repetidas',
  opcion_vacia: 'tiene una opción vacía',
  denominador_cero: 'tiene una fracción con denominador cero',
  opcion_autocorregida: 'tiene una opción con una corrección a medias',
  clave_sin_opcion: 'tiene una clave que no corresponde a ninguna opción',
  numeracion_duplicada: 'tiene la numeración repetida',
  cantidad_opciones: 'no tiene la cantidad de opciones que pediste',
  texto_mezclado: 'tiene una palabra con caracteres de otro alfabeto',
  afirmacion_dudosa: 'tiene una afirmación que conviene revisar',
  recurso_ausente: 'pide observar un recurso visual que el material no incluye',
}
const DEL_MATERIAL: Partial<Record<DefectoResidual, string>> = {
  puntaje_incoherente: 'el puntaje total no coincide con el valor por reactivo',
  escala_fuera_de_rango: 'la escala de la rúbrica sale del puntaje posible',
  escala_con_huecos: 'la escala de la rúbrica tiene huecos',
  escala_traslapada: 'la escala de la rúbrica tiene rangos traslapados',
  escala_incompleta: 'la escala de la rúbrica no cubre todo el puntaje posible',
  texto_mezclado: 'hay una palabra con caracteres de otro alfabeto',
  afirmacion_dudosa: 'hay una afirmación que conviene revisar',
}

const ORDINALES = ['primera', 'segunda', 'tercera', 'cuarta', 'quinta', 'sexta', 'séptima', 'octava', 'novena', 'décima']
const ordinalDeSeccion = (k: number) => k <= ORDINALES.length ? `${ORDINALES[k - 1]} sección numerada` : `sección numerada ${k}`
// Texto de la advertencia a partir de los residuales del servidor (null si
// no hay ninguno).
export function advertenciaDeResiduales(residuales: readonly Residual[] | null | undefined): string | null {
  const lista = leerResiduales(residuales ?? [])
  // Por reactivo: número visible y, si se repite entre secciones, su ámbito
  // (se nombra por su orden entre las secciones numeradas, sin leer el texto).
  const porReactivo = new Map<string, string[]>()
  const etiqueta = new Map<string, { n: number; ambito: number; texto: string }>()
  const material: string[] = []
  for (const r of lista) {
    // La clave incorrecta de un reactivo sin opción correcta ya está dicha.
    if (r.defecto === 'clave_incorrecta' && lista.some((x) => x.reactivo === r.reactivo && (x.ambito ?? null) === (r.ambito ?? null) && x.defecto === 'sin_opcion_correcta')) continue
    if (r.reactivo === null) { const d = DEL_MATERIAL[r.defecto]; if (d && !material.includes(d)) material.push(d); continue }
    const d = DEL_REACTIVO[r.defecto]
    const k = `${r.ambito ?? 0}:${r.reactivo}`
    if (!etiqueta.has(k)) etiqueta.set(k, { n: r.reactivo, ambito: r.ambito ?? 0, texto: r.ambito ? `${r.reactivo} de la ${ordinalDeSeccion(r.ambito)}` : String(r.reactivo) })
    if (d) porReactivo.set(k, [...new Set([...(porReactivo.get(k) ?? []), d])])
  }
  // Una afirmación que conviene verificar es una INCERTIDUMBRE relevante, no un
  // defecto confirmado: va aparte, sin «Revisa antes de usar».
  const DUDOSA_R = DEL_REACTIVO.afirmacion_dudosa!, DUDOSA_M = DEL_MATERIAL.afirmacion_dudosa!
  const orden = (a: string, b: string) => etiqueta.get(a)!.ambito - etiqueta.get(b)!.ambito || etiqueta.get(a)!.n - etiqueta.get(b)!.n
  const dudosas = [...porReactivo].filter(([, ds]) => ds.includes(DUDOSA_R)).map(([k]) => k).sort(orden).map((k) => etiqueta.get(k)!.texto)
  const defectos = [...porReactivo].map(([k, ds]) => [k, ds.filter((d) => d !== DUDOSA_R)] as const).filter(([, ds]) => ds.length).sort(([a], [b]) => orden(a, b))
  const partes = [...defectos.map(([k, ds]) => `el reactivo ${etiqueta.get(k)!.texto} ${ds.join(' y ')}`), ...material.filter((d) => d !== DUDOSA_M)]
  const duda = dudosas.length ? `Conviene verificar ${dudosas.length === 1 ? `una afirmación del reactivo ${dudosas[0]}` : `afirmaciones de los reactivos ${dudosas.slice(0, -1).join(', ')} y ${dudosas[dudosas.length - 1]}`}: no pude confirmar su exactitud.`
    : material.includes(DUDOSA_M) ? 'Conviene verificar una afirmación del material: no pude confirmar su exactitud.' : ''
  const defecto = partes.length ? `Revisa antes de usar: ${partes.join('; ')}. Puedes pedirme que lo corrija.` : ''
  return [defecto, duda].filter(Boolean).join(' ') || null
}
