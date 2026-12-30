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
import { analizarConsulta, buscarAcervo, coinciden, nucleoDeConsulta, type FragmentoAcervo } from './recuperar'

// complementaria: fragmento de otro grado o fase (referencia, nunca respaldo
// curricular específico del grado de destino).
export type PiezaEvidencia = { clave: string; fragmento: FragmentoAcervo; extracto: string; complementaria?: boolean }
export type ContextoEducativo = { nivel: 'preescolar' | 'primaria' | 'secundaria' | null; grado: number | null; fase: number | null }
// pertinencia: términos distintivos del tema en la recuperación, cuántos se
// exigieron por pieza factual y cuántos fragmentos factuales con términos de la
// consulta quedaron fuera por coincidir solo en términos genéricos.
// faltantes: términos ESPECÍFICOS de la consulta (no genéricos en la
// recuperación, incluidos los que ningún fragmento recuperado contiene) que no
// aparecen en ninguna pieza factual propia del destino: subtemas sin cobertura
// léxica (no es una prueba de cobertura factual; null si no se puede estimar).
export type PertinenciaRecuperacion = { distintivos: string[]; requeridos: number; genericos: number; faltantes: string[] | null; nucleo?: string[]; encuadre?: string[] }
export type EvidenciaAcervo = { piezas: PiezaEvidencia[]; terminos: string[]; fase: number | null; contexto: ContextoEducativo; cicloVigente: string; ms: number; recuperados: number; pertinencia?: PertinenciaRecuperacion }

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

// Lectura ÚNICA del grado escolar del mensaje (la comparten contextoExplicito,
// gradoExplicito y faseExplicita). Primero lleva a una forma canónica «Nº» las
// escrituras habituales, también las del dictado por voz: «5.º», «5.°», «5 º»,
// «5º», «5°», «5.o», «5o», «5to», «5.to», «1.er», «1er», «1ro», «2do»;
// «quinto grado», «quinto año», «grado 5», «tercero de preescolar». Solo con
// contexto inequívoco de grado: la marca ordinal pegada al número (o tras un
// punto o un espacio), la palabra «grado/año» o el nivel. Nunca decimales
// («2.5°»), temperaturas («5 °C»), fracciones («3/4», «un quinto»), fechas
// («1ro de mayo», «el 22 de diciembre»), cantidades («6 o 7 ejercicios»),
// ángulos («5 grados») ni numeración de reactivos («el 2do reactivo»).
const ORDINAL_PALABRA = 'primer|primero|segundo|tercer|tercero|cuarto|quinto|sexto'
const NIVEL_PALABRA = 'primaria|secundaria|preescolar|kinder'
const MESES = 'enero|febrero|marzo|abril|mayo|junio|julio|agosto|septiembre|setiembre|octubre|noviembre|diciembre'
const NO_ES_GRADO = `(?!\\s*(?:\\/|[cf]\\b|de\\s+(?:litro|hora|metro|kilo|taza|pastel|${MESES})|(?:lugar|puesto|parte|vez|reactivo|pregunta|ejercicio|item|inciso|opcion|paso|dia|semana|mes|bimestre|trimestre|periodo|parcial|unidad|tema|sesion|clase|bloque|renglon|parrafo|punto)))`
const SIN_CIFRA_ANTES = '(^|[^\\d.,/])'
export function textoDeGrado(mensaje: string): string {
  return normal(mensaje)
    .replace(new RegExp(`${SIN_CIFRA_ANTES}([1-6])\\s*\\.?\\s*[º°]`, 'g'), '$1$2º')
    .replace(new RegExp(`${SIN_CIFRA_ANTES}([1-6])\\.?(?:o|to|er|ro|do)\\b`, 'g'), '$1$2º')
    .replace(new RegExp(`\\b(${ORDINAL_PALABRA})\\s+(?:grado|ano)\\b`, 'g'), (_m, o: string) => `${ORDINALES[o]}º grado`)
    .replace(new RegExp(`\\b(${ORDINAL_PALABRA})\\s+(?:de\\s+)?(${NIVEL_PALABRA})\\b`, 'g'), (_m, o: string, nivel: string) => `${ORDINALES[o]}º de ${nivel}`)
    .replace(/\bgrado\s*:?\s*([1-6])\b(?![.,]?\d|\s*\/)/g, '$1º grado')
}
export const GRADOS_DEL_NIVEL: Record<'preescolar' | 'primaria' | 'secundaria', number> = { preescolar: 3, primaria: 6, secundaria: 3 }
type LecturaGrado = { nivel: 'preescolar' | 'primaria' | 'secundaria' | null; grado: number | null }
function leerGrado(mensaje: string): LecturaGrado & { conNivel: boolean; preescolar: boolean } {
  const n = textoDeGrado(mensaje)
  const preescolar = /\bpreescolar\b|\bkinder\b|\bjardin de ninos\b/.test(n)
  const m = n.match(new RegExp(`${SIN_CIFRA_ANTES}([1-6])º?\\s*(?:grado\\s*)?(?:de\\s+)?(${NIVEL_PALABRA})\\b`))
  if (m) {
    const nivel = m[3] === 'secundaria' ? 'secundaria' : m[3] === 'primaria' ? 'primaria' : 'preescolar'
    const g = Number(m[2])
    return { nivel, grado: g <= GRADOS_DEL_NIVEL[nivel] ? g : null, conNivel: true, preescolar }
  }
  const s = n.match(new RegExp(`${SIN_CIFRA_ANTES}([1-6])º${NO_ES_GRADO}`)) ?? n.match(new RegExp(`${SIN_CIFRA_ANTES}([1-6])\\s+grado\\b`))
  const p = s ? null : n.match(new RegExp(`\\b(?:para|de|en)\\s+(?:el\\s+|los\\s+de\\s+)?(${ORDINAL_PALABRA})\\b(?!\\s+de\\s)(?!\\s+(?:parte|lugar|litro|hora|metro|dia|semana|mes|periodo|bimestre|trimestre))`))
  return { nivel: null, grado: s ? Number(s[2]) : p ? ORDINALES[p[1]] : null, conNivel: false, preescolar }
}

// Nivel, grado y fase que el docente indica en el mensaje (prioridad sobre
// el grupo activo). Campos null si no los menciona.
export function contextoExplicito(mensaje: string): ContextoEducativo {
  const l = leerGrado(mensaje)
  if (l.preescolar) return { nivel: 'preescolar', grado: l.nivel === 'preescolar' ? l.grado : null, fase: 2 }
  if (l.conNivel && l.nivel === 'secundaria') return { nivel: 'secundaria', grado: l.grado, fase: 6 }
  if (l.conNivel && l.nivel === 'primaria' && l.grado) return { nivel: 'primaria', grado: l.grado, fase: faseDe('primaria', l.grado) }
  const n = normal(mensaje)
  return /\bsecundaria\b/.test(n) ? { nivel: 'secundaria', grado: null, fase: 6 } : /\bprimaria\b/.test(n) ? { nivel: 'primaria', grado: null, fase: null } : { nivel: null, grado: null, fase: null }
}

// Grado que el docente indica SIN nivel («para 6°», «para 5.º grado», «para
// sexto», «de 4to», «quinto grado», «grado 5»). Misma lectura que
// contextoExplicito.
export const gradoExplicito = (mensaje: string): number | null => leerGrado(mensaje).grado

// Grupo que el docente indica junto al grado explícito («para 5.º B», «de
// quinto A», «5° grado grupo C»). Solo con grado explícito y letra mayúscula
// pegada al grado (una «a» minúscula es una preposición: «para 5.º a partir
// de…»); con la palabra «grupo», en cualquier caso. null si no lo indica.
export function grupoExplicito(mensaje: string): string | null {
  const g = gradoExplicito(mensaje)
  if (!g) return null
  const palabras = Object.keys(ORDINALES).filter((p) => ORDINALES[p] === g).map((p) => `[${p[0]}${p[0].toUpperCase()}]${p.slice(1)}`).join('|')
  const grado = `(?:^|[^\\d.,/])(?:${g}\\s*(?:\\.?\\s*[º°]|\\.?(?:o|to|er|ro|do)\\b)?|(?:${palabras})\\b)\\s*(?:[Gg]rado\\s+)?(?:(?:de\\s+)?(?:[Pp]rimaria|[Ss]ecundaria|[Pp]reescolar)\\s+)?`
  const letra = mensaje.match(new RegExp(`${grado}(?:[Gg]rupo\\s+)?["“«]?([A-H])(?![\\p{L}\\d])`, 'u'))?.[1]
    ?? mensaje.match(new RegExp(`${grado}[Gg]rupo\\s+["“«]?([a-h])(?![\\p{L}\\d])`, 'u'))?.[1]
  return letra ? letra.toUpperCase() : null
}
export const faseDe = (nivel: 'preescolar' | 'primaria' | 'secundaria', g: number) => (nivel === 'preescolar' ? 2 : nivel === 'secundaria' ? 6 : g <= 2 ? 3 : g <= 4 ? 4 : 5)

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

// Contexto educativo CANÓNICO de destino del turno: el mismo para el
// generador, la recuperación de evidencia y el verificador. Prioridad: lo que
// el docente pide explícitamente (nivel, grado o fase); el documento SOLO si
// el turno lo está modificando; el grupo activo para un material
// independiente. Nunca se hereda el grado de un documento ajeno.
// Grado explícito sin nivel: se completa con el nivel confirmado del grupo
// activo solo si el grado existe en ese nivel (6° no existe en secundaria);
// sin nivel del grupo, 4° a 6° solo pueden ser de primaria. Si no es
// compatible, no se adivina: sigue la prioridad (documento, grupo).
// grupo: la letra que el docente indica junto al grado («para 5.º B»); solo
// con origen explícito y si la indica.
export type ContextoDestino = ContextoEducativo & { origen: 'explicito' | 'documento' | 'grupo'; grupo?: string }
export function contextoDeDestino(t: { mensaje: string; documentoEditado: string | null; grupo: ContextoEducativo }): ContextoDestino {
  const explicito = contextoExplicito(t.mensaje)
  const letra = grupoExplicito(t.mensaje)
  const conGrupo = letra ? { grupo: letra } : {}
  if (explicito.nivel || explicito.fase) return { ...explicito, origen: 'explicito', ...(explicito.grado ? conGrupo : {}) }
  const grado = gradoExplicito(t.mensaje)
  const nivel = grado ? (t.grupo.nivel ? (grado <= GRADOS_DEL_NIVEL[t.grupo.nivel] ? t.grupo.nivel : null) : grado >= 4 ? 'primaria' : null) : null
  if (grado && nivel) return { nivel, grado, fase: faseDe(nivel, grado), origen: 'explicito', ...conGrupo }
  const documento = t.documentoEditado ? contextoDelDocumento(t.documentoEditado) : null
  if (documento) return { ...documento, origen: 'documento' }
  return { ...t.grupo, origen: 'grupo' }
}

// --- Grado y grupo declarados por el material ---
// El material declara su propio contexto en su encabezado: así lo conservan
// sin depender de la conversación las conversiones a Word, PDF o PowerPoint,
// las ediciones y ampliaciones (heredan el encabezado), las recargas y otros
// dispositivos. Misma lectura del grado que el mensaje del docente.
const LINEA_GRADO = /^\s*(?:\*\*)?\s*grado(?:\s+y\s+grupo)?\s*(?:\*\*)?\s*:\s*(.+)$/i
const LINEA_FASE = /^\s*(?:\*\*)?\s*fase\s*(?:\*\*)?\s*:/i
export function gradoDelDocumento(texto: string): { grado: number; grupo: string | null } | null {
  const valor = texto.split('\n').slice(0, 15).map((l) => l.match(LINEA_GRADO)?.[1]).find(Boolean)?.replace(/\*\*/g, '').trim()
  const grado = valor ? gradoExplicito(`${valor} grado`) : null
  return grado ? { grado, grupo: grupoExplicito(valor!) } : null
}

// Material NUEVO para un grado que el docente pidió explícitamente: si su
// encabezado (con «Fase:», el de las plantillas de material) no declara el
// grado, se agrega «Grado: 5.º» (o «Grado y grupo: 5.º B») después de la
// fase. Determinista; no cambia nada más. Sin grado explícito, el material
// es del grupo activo y no se agrega nada.
export function declararGradoDelMaterial(texto: string, destino: ContextoDestino | null): string {
  if (!destino || destino.origen !== 'explicito' || !destino.grado) return texto
  const lineas = texto.split('\n')
  const encabezado = lineas.slice(0, 15)
  if (encabezado.some((l) => LINEA_GRADO.test(l))) return texto
  const fase = encabezado.findIndex((l) => LINEA_FASE.test(l))
  if (fase < 0) return texto
  lineas.splice(fase + 1, 0, destino.grupo ? `Grado y grupo: ${destino.grado}.º ${destino.grupo}` : `Grado: ${destino.grado}.º`)
  return lineas.join('\n')
}

// Grado y grupo del ENCABEZADO INSTITUCIONAL de un archivo (Word, PDF…) del
// material: el contexto que el propio material declara, con los datos
// institucionales del docente intactos (los pone perfilConGrupoAcademico):
//   - declara un grado: el grupo activo si es ese mismo grado (y letra, si
//     la declara); si no, el grado declarado con su letra o sin grupo (nunca
//     se inventa uno);
//   - declara solo nivel o fase incompatible con el grado del grupo activo:
//     sin grado ni grupo (no se atribuye a un grupo ajeno);
//   - no declara nada (o es compatible): el grupo activo, como siempre.
// No modifica el perfil, el grupo activo ni el historial de nadie.
type GradoGrupo = { grado: string | null; grupo: string | null }
export function grupoDelMaterial(texto: string, grupo: GradoGrupo): GradoGrupo {
  const declarado = gradoDelDocumento(texto)
  const documento = contextoDelDocumento(texto)
  const grado = declarado?.grado ?? documento?.grado ?? null
  const activo = Number(String(grupo.grado ?? '').match(/[1-6]/)?.[0]) || null
  if (grado) {
    const letra = declarado?.grupo ?? null
    if (activo === grado && (!letra || letra === (grupo.grupo ?? '').trim().toUpperCase())) return grupo
    return { grado: String(grado), grupo: letra }
  }
  if (documento?.fase && documento.nivel && activo && faseDe(documento.nivel, activo) !== documento.fase) return { grado: null, grupo: null }
  return grupo
}

// Comprobación determinista del contexto generado contra el canónico de
// destino (fuente de verdad), sin corregir nada:
//   - encabezado_incorrecto: el encabezado declara otro nivel o fase (o otro
//     grado, si tiene un campo «Grado:» propio);
//   - contenido_posiblemente_incompatible: el cuerpo menciona explícitamente
//     otro nivel o fase (señal, no juicio pedagógico);
//   - metadatos_ausentes: el material no declara nivel ni fase.
// Un encabezado correcto NO prueba que el contenido esté adaptado al nivel.
export type DiscrepanciaContexto = 'encabezado_incorrecto' | 'contenido_posiblemente_incompatible' | 'metadatos_ausentes'
export function compararContexto(texto: string, destino: ContextoEducativo): { declarado: ContextoEducativo | null; discrepancias: DiscrepanciaContexto[] } {
  const discrepancias: DiscrepanciaContexto[] = []
  const lineas = texto.split('\n')
  const encabezado = lineas.slice(0, 15).join('\n')
  const declarado = contextoDelDocumento(texto)
  const difiere = (c: ContextoEducativo, conGrado: boolean) => (!!destino.fase && !!c.fase && c.fase !== destino.fase) || (!!destino.nivel && !!c.nivel && c.nivel !== destino.nivel) || (conGrado && !!destino.grado && !!c.grado && c.grado !== destino.grado)
  if (!declarado) discrepancias.push('metadatos_ausentes')
  else if (difiere(declarado, /^\s*grado\s*:/im.test(encabezado))) discrepancias.push('encabezado_incorrecto')
  const cuerpo = contextoExplicito(lineas.slice(15).join('\n'))
  if ((cuerpo.nivel || cuerpo.fase) && difiere(cuerpo, false)) discrepancias.push('contenido_posiblemente_incompatible')
  return { declarado, discrepancias }
}

// Indicación al generador con el contexto canónico (vacía si no se conoce).
export function textoContextoDestino(c: ContextoDestino): string {
  if (!c.nivel && !c.fase) return ''
  const destino = [c.nivel, c.grado ? `${c.grado}°` : '', c.fase ? `fase ${c.fase}` : ''].filter(Boolean).join(' · ')
  return `CONTEXTO EDUCATIVO DE DESTINO: ${destino}. Si generas o modificas un material educativo, usa este nivel, grado y fase en su encabezado y en la dificultad del contenido; no tomes el grado ni la fase de otros documentos de la conversación salvo que el docente lo pida.`
}

// Contexto del grupo activo: nivel único del docente y grado de la sesión.
export function contextoDelGrupo(niveles: string[], grado: string | null | undefined, fase: number | null): ContextoEducativo {
  const n = [...new Set(niveles)].filter((x) => x === 'preescolar' || x === 'primaria' || x === 'secundaria')
  const g = Number(String(grado ?? '').match(/[1-6]/)?.[0]) || null
  return { nivel: n.length === 1 ? n[0] as ContextoEducativo['nivel'] : null, grado: n.length === 1 ? g : null, fase }
}

// Fase que el docente indica en el mensaje (prioridad sobre la del grupo):
// la misma lectura que contextoExplicito.
export const faseExplicita = (mensaje: string): number | null => contextoExplicito(mensaje).fase

// Ciclo escolar vigente (agosto a julio).
export function cicloEscolarVigente(fecha = new Date()): string {
  const a = fecha.getUTCFullYear()
  return fecha.getUTCMonth() >= 7 ? `${a}-${a + 1}` : `${a - 1}-${a}`
}

export function terminosPresentes(fragmento: string, terminos: string[]): string[] {
  const palabras = new Set(normal(fragmento).match(/[a-zñ]+|\d+/g) ?? [])
  return terminos.filter((x) => palabras.has(x) || [...palabras].some((p) => coinciden(x, p)))
}

// Términos DISTINTIVOS del tema dentro de la propia recuperación: los que
// aparecen en pocos de los fragmentos recuperados (a lo sumo el 35 %). Los que
// aparecen en casi todos («historia», «México», «independencia» en una consulta
// de historia de México) no distinguen el tema. Las variantes legítimas
// (singular/plural, formas de la palabra) cuentan igual (terminosPresentes).
// Con menos de 4 fragmentos no hay base para distinguir: ninguno.
export function terminosDistintivos(fragmentos: FragmentoAcervo[], terminos: string[]): string[] {
  if (fragmentos.length < 4) return []
  const tope = Math.max(1, Math.floor(fragmentos.length * 0.35))
  return terminos.filter((t) => { const n = fragmentos.filter((f) => terminosPresentes(`${f.encabezado} ${f.texto}`, [t]).length).length; return n >= 1 && n <= tope })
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

// Orden de la evidencia factual: primero los fragmentos PROPIOS del destino
// (su grado; sin grado, su fase; sin ambos, su nivel), por pertinencia
// (términos presentes) y preferencia previa. Los de otro grado o fase solo
// entran como COMPLEMENTO si los propios no llegan a dos, y quedan marcados
// (esComplementario) para no presentarlos como respaldo curricular del grado.
// preferidas: fuentes que ya respaldaron la versión anterior del documento
// («identidad@página»); a igual pertinencia van primero, pero solo se
// presentan si el modelo vuelve a citarlas y la cita se valida.
export function esPropio(f: FragmentoAcervo, c: ContextoEducativo): boolean {
  const delNivel = !c.nivel || !f.niveles?.length || f.niveles.includes(c.nivel)
  if (c.grado && f.grados?.length) return delNivel && f.grados.includes(c.grado)
  if (c.fase && f.fases?.length) return f.fases.includes(c.fase)
  return delNivel
}
export function priorizarPorNivel(fragmentos: FragmentoAcervo[], terminos: string[], c: ContextoEducativo, n: number, preferidas?: ReadonlySet<string>): FragmentoAcervo[] {
  const cobertura = (f: FragmentoAcervo) => terminosPresentes(`${f.encabezado} ${f.texto}`, terminos).length
  const previa = (f: FragmentoAcervo) => (preferidas?.has(`${f.identidad}@${f.pagina ?? ''}`) ? 1 : 0)
  const mismaFase = (f: FragmentoAcervo) => (c.fase && f.fases?.includes(c.fase) ? 1 : 0)
  const delNivel = (f: FragmentoAcervo) => !c.nivel || !f.niveles?.length || f.niveles.includes(c.nivel)
  const orden = (a: FragmentoAcervo, b: FragmentoAcervo) => cobertura(b) - cobertura(a) || previa(b) - previa(a) || mismaFase(b) - mismaFase(a) || b.puntaje - a.puntaje
  // La pertinencia es el piso: un fragmento con menos términos de los que pide
  // la consulta nunca desplaza a uno pertinente, sea del grado que sea.
  const minimo = Math.min(2, terminos.length)
  const pertinentes = fragmentos.filter((f) => cobertura(f) >= minimo)
  const resto = fragmentos.filter((f) => cobertura(f) < minimo).sort(orden)
  // Escalones: propios del destino → complementos del mismo nivel → otros niveles.
  const escalones = [pertinentes.filter((f) => esPropio(f, c)), pertinentes.filter((f) => !esPropio(f, c) && delNivel(f)), pertinentes.filter((f) => !esPropio(f, c) && !delNivel(f))]
  const elegidos: FragmentoAcervo[] = []
  for (const escalon of escalones) { if (elegidos.length >= 2) break; elegidos.push(...escalon.sort(orden)) }
  return [...elegidos, ...resto].slice(0, n)
}

// contextoFijo: contexto canónico ya resuelto (contextoDeDestino); sin él se
// deriva del mensaje y del grupo como siempre.
// tema: el que Nivel0 ya extrajo del mensaje (si el docente lo dijo), sin otra llamada.
export async function prepararEvidenciaAcervo(sb: SupabaseClient, mensaje: string, opciones: { faseGrupo: number | null; contextoGrupo?: ContextoEducativo; curricular: boolean; ahora?: Date; preferidas?: ReadonlySet<string>; contextoFijo?: ContextoEducativo; tema?: string | null }): Promise<EvidenciaAcervo | null> {
  const t0 = Date.now()
  // Tema central, subtemas y encuadre: los términos nucleares siempre se buscan
  // (aunque el límite de términos los hubiera dejado fuera); el encuadre no.
  const analisis = analizarConsulta(mensaje)
  const nucleo = nucleoDeConsulta(mensaje, opciones.tema).filter((t) => !analisis.encuadre.includes(t))
  const terminos = [...nucleo.filter((t) => !analisis.terminos.includes(t)), ...analisis.terminos]
  if (!terminos.length || (terminos.length === 1 && terminos[0].length < 8)) return null
  const explicito = contextoExplicito(mensaje)
  const grupo = opciones.contextoGrupo ?? { nivel: null, grado: null, fase: opciones.faseGrupo }
  const fase = opciones.contextoFijo ? opciones.contextoFijo.fase : explicito.fase ?? (explicito.nivel ? null : opciones.faseGrupo)
  // Lo que el docente dice manda; si no dice nada, el grupo activo (o el
  // contexto canónico ya resuelto, si se recibe).
  const contexto: ContextoEducativo = opciones.contextoFijo ? { nivel: opciones.contextoFijo.nivel, grado: opciones.contextoFijo.grado, fase } : explicito.nivel ? { ...explicito, fase } : { ...grupo, fase }
  const [factual, curricular] = await Promise.all([
    buscarAcervo(sb, mensaje, { fase, autoridad: 'factual', limite: 12, terminos }),
    opciones.curricular && fase ? buscarAcervo(sb, mensaje, { fase, autoridad: 'curricular', limite: 4, terminos }) : Promise.resolve([] as FragmentoAcervo[]),
  ])
  const minimo = Math.min(2, terminos.length)
  const pertinentes = (lista: FragmentoAcervo[], n: number) => lista.filter((f) => terminosPresentes(`${f.encabezado} ${f.texto}`, terminos).length >= minimo).slice(0, n)
  // Pertinencia factual: una pieza debe tener términos DISTINTIVOS del tema (al
  // menos dos si la consulta los tiene, o el único que tenga); coincidir solo
  // en términos genéricos no la hace pertinente (la consulta ya lleva primero
  // el tema de Nivel0). Sin términos distintivos, la regla de siempre.
  // Tema central protegido: si algún candidato lo trata, solo cuentan los que lo
  // tratan (un fragmento ajeno no gana por coincidir en subtemas o palabras
  // comunes), y entre ellos los subtemas distintivos se exigen como siempre. La
  // distintividad se mide solo en los subtemas: el núcleo está en casi todo lo
  // recuperado precisamente porque originó la búsqueda.
  const recuperacion = [...factual, ...curricular]
  const texto = (f: FragmentoAcervo) => `${f.encabezado} ${f.texto}`
  const subtemas = terminos.filter((t) => !nucleo.includes(t))
  const distintivos = terminosDistintivos(recuperacion, subtemas)
  const candidatos = pertinentes(factual, 12)
  const conNucleo = nucleo.length ? candidatos.filter((f) => terminosPresentes(texto(f), nucleo).length) : []
  const base = conNucleo.length ? conNucleo : candidatos
  // Con el núcleo hallado, si ninguno reúne dos subtemas distintivos basta uno
  // (el núcleo ya asegura el tema; la cobertura de subtemas se mide aparte).
  const conDistintivos = (n: number) => base.filter((f) => terminosPresentes(texto(f), distintivos).length >= n)
  let requeridos = Math.min(2, distintivos.length)
  if (requeridos === 2 && conNucleo.length && !conDistintivos(2).length) requeridos = 1
  const conTema = requeridos ? conDistintivos(requeridos) : base
  const piezas: PiezaEvidencia[] = [
    ...priorizarPorNivel(conTema, terminos, contexto, 4, opciones.preferidas).map((f, i) => ({ clave: `E${i + 1}`, fragmento: f, extracto: extracto(f.texto, terminosPresentes(f.texto, terminos)), ...(esPropio(f, contexto) ? {} : { complementaria: true }) })),
    ...pertinentes(curricular, 2).map((f, i) => ({ clave: `C${i + 1}`, fragmento: f, extracto: extracto(f.texto, terminosPresentes(f.texto, terminos), 1200) })),
  ]
  const recuperados = factual.length + curricular.length
  // Subtemas sin cobertura en las piezas factuales PROPIAS del destino (las
  // complementarias son referencia, no cobertura). Con menos de 4 fragmentos no
  // hay base para distinguir lo genérico: no se estima (null).
  // Pertinencia ≠ suficiencia: encontrar el tema central no cubre sus subtemas
  // (se miden aparte, como siempre). El núcleo es una unidad: falta si ninguna
  // pieza propia lo trata, aunque sea frecuente en lo recuperado.
  const tope = Math.max(1, Math.floor(recuperacion.length * 0.35))
  const especificos = subtemas.filter((t) => recuperacion.filter((f) => terminosPresentes(texto(f), [t]).length).length <= tope)
  const propias = piezas.filter((p) => !p.complementaria && p.fragmento.autoridad === 'factual').map((p) => `${p.fragmento.encabezado} ${p.fragmento.texto}`)
  const nucleoFaltante = nucleo.length && !propias.some((x) => terminosPresentes(x, nucleo).length) ? nucleo : []
  const faltantes = recuperacion.length >= 4 ? [...nucleoFaltante, ...especificos.filter((t) => !propias.some((x) => terminosPresentes(x, [t]).length))] : null
  return { piezas, terminos, fase, contexto, cicloVigente: cicloEscolarVigente(opciones.ahora), ms: Date.now() - t0, recuperados, pertinencia: { distintivos, requeridos, genericos: candidatos.length - conTema.length, faltantes, nucleo, encuadre: analisis.encuadre } }
}

const anterior = (ciclo: string | null, vigente: string) => !!ciclo && ciclo < vigente
export function rotuloEdicion(ciclo: string | null, vigente: string): string {
  if (!ciclo) return ''
  return anterior(ciclo, vigente) ? `edición del ciclo ${ciclo} (anterior al ciclo vigente ${vigente})` : `edición del ciclo ${ciclo}`
}

// Precisión en todo turno educativo con tema, haya o no evidencia: claridad
// donde el conocimiento está bien establecido; matices solo donde existen.
// Precisión de toda generación educativa (cualquier nivel, campo formativo o
// asignatura), con o sin evidencia del acervo: prevención desde el origen.
export const INSTRUCCION_PRECISION_EDUCATIVA = 'PRECISIÓN EDUCATIVA: lo bien establecido, dilo con claridad y naturalidad, sin muletillas de duda. Evita reglas absolutas o atajos con excepciones conocidas; si hay una excepción relevante para el tema, menciónala en pocas palabras. Incluye solo los datos factuales que el material necesita, sin inventar reglas ni detalles inseguros. Distingue el hecho de su interpretación y sus consecuencias, y atribuye cada acción a quien la realizó. Usa cada término con su significado exacto: no presentes como sinónimos términos cercanos ni afirmes causas o condiciones necesarias que no lo sean. Ningún enunciado parte de una premisa falsa o discutible; cada reactivo tiene una sola respuesta defendible, no anticipada y del tema. Consultar una fuente no verifica lo que no dice.'

export function bloqueEvidenciaAcervo(e: EvidenciaAcervo): string {
  if (!e.piezas.length) return ''
  const lineas = e.piezas.map(({ clave, fragmento: f, extracto: x, complementaria }) => {
    const datos = [f.institucion.replace(/\s*\(.*\)$/, ''), f.titulo, rotuloEdicion(f.ciclo, e.cicloVigente), f.pagina ? `p. ${f.pagina}` : '', f.autoridad === 'curricular' ? `curricular SEP${e.fase ? `, fase ${e.fase}` : ''}` : 'factual', complementaria ? 'material de otro grado: referencia complementaria, no respaldo curricular del grado solicitado' : ''].filter(Boolean).join(' · ')
    return `[${clave}] ${datos}\n«${x}»`
  })
  return [
    'EVIDENCIA EDUCATIVA DEL ACERVO VERIFICADO (fragmentos recuperados para este turno):',
    lineas.join('\n\n'),
    'Cómo usarla:',
    '1. Apóyate en estos fragmentos para lo que afirmes del tema. Cuando un fragmento DICE lo que afirmas, escribe su clave ([E1], [C2]…) al final de la oración o del párrafo que lo afirma. Usa SOLO las claves de esta lista, tal como aparecen: nunca crees otras ni las numeres por reactivo. En exámenes, cuestionarios y actividades, si citas, escribe la clave al final del renglón de la explicación de la respuesta (o del renglón de la respuesta correcta, si no hay explicación); nunca en una opción incorrecta ni en una pregunta. El sistema retira las claves del texto y presenta las fuentes debajo. Estas claves son SOLO de los fragmentos de esta lista: lo que tomes de la búsqueda web se respalda con la cita nativa que la herramienta adjunta a tu texto; nunca la simules con números ni claves entre corchetes.',
    '2. Cita un fragmento solo donde su extracto respalda realmente lo que afirmas (no basta con que comparta palabras o trate el mismo tema): las fechas, cifras, nombres y clasificaciones de esa oración, párrafo o reactivo deben estar en él. No cites para cubrir cada renglón: una afirmación SIN clave es correcta; una clave en una afirmación que el fragmento no dice es un error. Si ningún fragmento dice algo, escríbelo sin clave, con la misma precisión.',
    '3. Si un fragmento pertinente contradice lo que sabes, prevalece el fragmento, dentro de su contexto (tema, grado y edición). En contenidos, PDA, campos formativos y fase manda la autoridad curricular SEP [C…] y los datos del docente; una fuente factual nunca los sustituye.',
    '4. Lo que no esté en los fragmentos es conocimiento general: úsalo sin clave y con la misma precisión. Los ejemplos, aunque sean ilustrativos, deben ser correctos: un ejemplo didáctico nunca justifica un error.',
    '5. Una edición anterior al ciclo vigente es referencia, no la edición vigente: no la presentes como vigente.',
    '6. No menciones el acervo, las claves como tales ni enlaces.',
  ].join('\n')
}
