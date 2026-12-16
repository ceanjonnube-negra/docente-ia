// lib/vigilancia/entrega.ts
//
// Entrega personalizada de la inteligencia normativa (etapa 3B-1), sin IA:
// la inteligencia es central y compartida (novedades_oficiales); aquí solo
// se decide, de forma determinista y con datos CONFIRMADOS del docente
// (perfil, instituciones y TODOS sus grupos activos), qué publicaciones le
// aplican, cómo se agrupan y cuáles entran en el resumen (3 a 5 grupos).
//
// - Solo se entrega lo «publicable»; lo que está en revisión nunca.
// - Si falta un dato (p. ej. régimen laboral), la aplicabilidad queda
//   condicional («puede aplicar») y se dice qué falta, sin inventarlo.
// - Agrupar es temático: cada publicación conserva su identidad, fuente,
//   fechas, naturaleza y versión.
// - El resumen diario solo considera la ventana reciente; lo anterior sigue
//   disponible para consulta (no se borra ni se oculta en la base).

import { sinAcentos } from './prefiltro'

// Claves de entidad de RENAPO (las de la CURP): las mismas para las 32.
export const ENTIDADES: { clave: string; nombre: string; alias?: string[] }[] = [
  { clave: 'AS', nombre: 'Aguascalientes' }, { clave: 'BC', nombre: 'Baja California' }, { clave: 'BS', nombre: 'Baja California Sur' },
  { clave: 'CC', nombre: 'Campeche' }, { clave: 'CL', nombre: 'Coahuila', alias: ['coahuila de zaragoza'] }, { clave: 'CM', nombre: 'Colima' },
  { clave: 'CS', nombre: 'Chiapas' }, { clave: 'CH', nombre: 'Chihuahua' }, { clave: 'DF', nombre: 'Ciudad de México', alias: ['cdmx', 'distrito federal'] },
  { clave: 'DG', nombre: 'Durango' }, { clave: 'GT', nombre: 'Guanajuato' }, { clave: 'GR', nombre: 'Guerrero' }, { clave: 'HG', nombre: 'Hidalgo' },
  { clave: 'JC', nombre: 'Jalisco' }, { clave: 'MC', nombre: 'Estado de México', alias: ['mexico', 'edomex', 'estado de mexico'] },
  { clave: 'MN', nombre: 'Michoacán', alias: ['michoacan de ocampo'] }, { clave: 'MS', nombre: 'Morelos' }, { clave: 'NT', nombre: 'Nayarit' },
  { clave: 'NL', nombre: 'Nuevo León' }, { clave: 'OC', nombre: 'Oaxaca' }, { clave: 'PL', nombre: 'Puebla' }, { clave: 'QT', nombre: 'Querétaro' },
  { clave: 'QR', nombre: 'Quintana Roo' }, { clave: 'SP', nombre: 'San Luis Potosí' }, { clave: 'SL', nombre: 'Sinaloa' }, { clave: 'SR', nombre: 'Sonora' },
  { clave: 'TC', nombre: 'Tabasco' }, { clave: 'TS', nombre: 'Tamaulipas' }, { clave: 'TL', nombre: 'Tlaxcala' },
  { clave: 'VZ', nombre: 'Veracruz', alias: ['veracruz de ignacio de la llave'] }, { clave: 'YN', nombre: 'Yucatán' }, { clave: 'ZS', nombre: 'Zacatecas' },
]
const POR_NOMBRE = new Map<string, string>(ENTIDADES.flatMap((e) => [[sinAcentos(e.nombre), e.clave], ...(e.alias ?? []).map((a) => [a, e.clave] as [string, string]), [e.clave.toLowerCase(), e.clave]]))

// Clave de una entidad escrita libremente; null si no se reconoce (no se adivina).
export function claveEntidad(texto: string | null | undefined): string | null {
  if (!texto) return null
  const t = sinAcentos(texto).replace(/^estado (libre y soberano )?de /, '').replace(/[^a-z ]/g, ' ').replace(/\s+/g, ' ').trim()
  return POR_NOMBRE.get(t) ?? null
}

const NIVELES_BASICOS = ['preescolar', 'primaria', 'secundaria'] as const
function nivelBasico(texto: string | null | undefined): string | null {
  const t = sinAcentos(texto ?? '')
  if (/preescolar|inicial|jardin/.test(t)) return 'preescolar'
  if (/primaria/.test(t)) return 'primaria'
  if (/secundaria|telesecundaria/.test(t)) return 'secundaria'
  return null
}
function funcionDeRol(rol: string | null | undefined): string | null {
  const t = sinAcentos(rol ?? '')
  if (/director|subdirector/.test(t)) return 'direccion'
  if (/supervis|inspector/.test(t)) return 'supervision'
  if (/\batp\b|asesor/.test(t)) return 'asesoria_tecnica_pedagogica'
  if (/docente|maestr|profesor|educador/.test(t)) return 'docente_frente_a_grupo'
  return null
}

export type DatosDocente = {
  perfil: { estado: string | null; nivel: string | null; rol: string | null } | null
  instituciones: { estado: string | null }[]
  gruposActivos: { nivel_educativo: string | null }[]
}
export type PerfilEntrega = { entidades: string[]; niveles: string[]; funciones: string[]; faltantes: string[] }

// Solo datos confirmados; lo que no se reconoce no se supone.
export function construirPerfil(d: DatosDocente): PerfilEntrega {
  const entidades = [...new Set([d.perfil?.estado, ...d.instituciones.map((i) => i.estado)].map(claveEntidad).filter((x): x is string => !!x))]
  const niveles = [...new Set([...d.gruposActivos.map((g) => g.nivel_educativo), d.perfil?.nivel].map(nivelBasico).filter((x): x is string => !!x))]
  const funcion = funcionDeRol(d.perfil?.rol)
  return {
    entidades, niveles, funciones: funcion ? [funcion] : [],
    faltantes: [!entidades.length && 'entidad', !niveles.length && 'nivel educativo', !funcion && 'función'].filter(Boolean) as string[],
  }
}

export type PublicacionCentral = {
  novedad_id: string; documento_id: string; version_id: string; identidad: string; fuente: string
  titulo: string; dependencia: string | null; url: string; fecha_publicacion: string | null; entidad_fuente: string | null
  estado_central: string; triaje: { relevancia?: string; niveles?: string[]; materias?: string[]; ambito?: string } | null
  analisis: {
    naturaleza?: string; resumen?: string; alcance?: string
    fechas?: { tipo: string; fecha: string; descripcion: string; figura?: string }[]
    acciones?: { descripcion: string; fecha_limite: string }[]
    aplicabilidad?: { ambito?: string; entidades?: string[]; niveles?: string[]; funciones?: string[]; regimen_laboral?: string[]; condiciones?: string[]; afirmacion_ids?: string[] }
    afirmaciones?: { id?: string; texto: string; cita: string }[]
    cobertura?: { completa?: boolean; adjuntos?: { estado: string }[] }
  } | null
  vigencia_juridica: string | null; fecha_entrada_vigor: string | null
}

// Vínculo con el docente, acreditado SOLO con las citas verificadas y la
// aplicabilidad analizada (nunca por falta de datos):
// - directo: dirigida a docentes, a funciones o niveles de educación básica;
// - indirecto: efectos acreditados sobre personas en una categoría que
//   puede incluir al docente (derechohabientes, trabajadores del Estado,
//   pensionados…); se entrega como condicional, con esa condición;
// - institucional: dirigida a instituciones o entidades (p. ej. AFORE) sin
//   efecto personal acreditado; no se entrega.
export type Vinculo = 'directo' | 'indirecto' | 'institucional'
export type Aplicabilidad = { resultado: 'aplica' | 'puede_aplicar' | 'no_aplica'; vinculo: Vinculo; motivos: string[]; condiciones: string[]; faltantes: string[]; dirigidaA?: string }

const FUNCIONES_DOCENTES = ['docente_frente_a_grupo', 'direccion', 'supervision', 'asesoria_tecnica_pedagogica']
const DIRECTO = /\b(docentes?|maestr[ao]s?|profesor[ae]s?|personal docente|educadoras?|educaci[oó]n (b[aá]sica|preescolar|primaria|secundaria)|alumn[ao]s?|escuelas?)\b/i
// Población que puede incluir al docente. La condición se toma COMPLETA de
// la cita (desde la población hasta el fin de la oración), sin recortarla.
const PERSONAS = /\b(?:las |los )?(?:personas? )?(?:derechohabientes?|trabajador(?:es|as)? (?:al servicio )?del estado|personas trabajadoras|servidor(?:es|as)? p[uú]blic[oa]s|pensionad[oa]s|jubilad[oa]s|asegurad[oa]s|titulares? de (?:las )?cuentas? individuales?)/i
const SIGLAS = /\b(FOVISSSTE|ISSSTE|PENSIONISSSTE|IMSS|INFONAVIT)\b/
function condicionDeCita(cita: string, titulo: string): string | null {
  const m = PERSONAS.exec(cita)
  if (!m) return null
  const resto = cita.slice(m.index)
  const fin = resto.search(/[.;](?:\s|$)/)
  let frase = (fin >= 0 ? resto.slice(0, fin) : resto).replace(/\s+/g, ' ').trim().replace(/[,:]$/, '')
  // Si la cita no nombra la institución y el título oficial sí, se precisa
  // con ese dato oficial (p. ej. «derechohabientes» → «… del FOVISSSTE»).
  const sigla = titulo.match(SIGLAS)?.[1]
  if (sigla && !SIGLAS.test(frase) && /derechohabientes?$/i.test(frase)) frase = `${frase} del ${sigla}`
  return frase.charAt(0).toLowerCase() + frase.slice(1)
}

export function vinculoConDocente(p: PublicacionCentral): { vinculo: Vinculo; dirigidaA?: string } {
  const ap = p.analisis?.aplicabilidad ?? {}
  const citas = (p.analisis?.afirmaciones ?? []).map((a) => a.cita)
  if ((ap.funciones ?? []).some((f) => FUNCIONES_DOCENTES.includes(f)) || (ap.niveles ?? []).some((n) => [...NIVELES_BASICOS, 'educacion_basica_general'].includes(n)) || citas.some((c) => DIRECTO.test(c))) return { vinculo: 'directo' }
  // La población la definen, en su orden, las afirmaciones verificadas en
  // que se basó la aplicabilidad; solo si ninguna la nombra, las demás.
  const afirmaciones = p.analisis?.afirmaciones ?? []
  const base = (ap.afirmacion_ids ?? []).map((id) => afirmaciones.find((a) => a.id === id)).filter((a): a is { texto: string; cita: string } => !!a)
  for (const a of [...base, ...afirmaciones.filter((x) => !base.includes(x))]) {
    const condicion = condicionDeCita(a.cita, p.titulo)
    if (condicion) return { vinculo: 'indirecto', dirigidaA: condicion }
  }
  return { vinculo: 'institucional' }
}

const ESPECIFICO = (xs: string[] | undefined, excluir: string[]) => (xs ?? []).filter((x) => !excluir.includes(x))
// Materias laborales transversales del triaje: su aplicabilidad no se acota por nivel.
const MATERIAS_TRANSVERSALES_ENTREGA = ['condiciones_laborales', 'seguridad_social_pensiones', 'vivienda']

export function evaluarAplicabilidad(p: PublicacionCentral, perfil: PerfilEntrega): Aplicabilidad {
  const ap = p.analisis?.aplicabilidad ?? {}
  const { vinculo, dirigidaA } = vinculoConDocente(p)
  // Sin efecto personal acreditado no hay relevancia para el docente,
  // aunque falten datos en su perfil.
  if (vinculo === 'institucional') return { resultado: 'no_aplica', vinculo, motivos: ['disposición institucional sin efecto personal acreditado'], condiciones: [], faltantes: [] }
  const motivos: string[] = []
  const faltantes: string[] = []
  const condiciones = [...(ap.condiciones ?? [])]
  let noAplica = false
  let condicional = false

  // Respaldo explícito del triaje (sin IA) cuando el análisis no precisa:
  // sus niveles BÁSICOS concretos y su ámbito estatal (con la entidad de la
  // fuente). Lo indeterminado nunca se convierte en restricción, y lo
  // laboral transversal conserva su aplicabilidad.
  const transversal = (p.triaje?.materias ?? []).some((m) => MATERIAS_TRANSVERSALES_ENTREGA.includes(m))
  const ambito = ap.ambito && ap.ambito !== 'indeterminado' ? ap.ambito : p.triaje?.ambito === 'estatal' && p.entidad_fuente ? 'estatal' : ap.ambito
  const deTriaje = (x: string) => `${x} (según el triaje)`

  // Entidad: lo estatal solo aplica en su entidad.
  const entidadesPub = [...new Set([...(ap.entidades ?? []).map(claveEntidad), ambito === 'estatal' ? claveEntidad(p.entidad_fuente) ?? p.entidad_fuente : null].filter((x): x is string => !!x))]
  if (ambito === 'estatal' || entidadesPub.length) {
    if (!perfil.entidades.length) { condicional = true; faltantes.push('entidad') }
    else if (entidadesPub.length && !entidadesPub.some((e) => perfil.entidades.includes(e))) { noAplica = true; motivos.push(ap.ambito === ambito || ap.entidades?.length ? `dirigida a ${entidadesPub.join(', ')}` : deTriaje(`dirigida a ${entidadesPub.join(', ')}`)) }
    else motivos.push('misma entidad')
  }
  // Nivel: si la publicación precisa niveles, deben coincidir con los de sus grupos.
  const nivelesAnalisis = ESPECIFICO(ap.niveles, ['indeterminado'])
  const nivelesTriaje = nivelesAnalisis.length || transversal ? [] : (p.triaje?.niveles ?? []).filter((n) => [...NIVELES_BASICOS, 'educacion_basica_general'].includes(n))
  const nivelesPub = nivelesAnalisis.length ? nivelesAnalisis : nivelesTriaje
  if (nivelesPub.length) {
    const basicos = nivelesPub.includes('educacion_basica_general') ? [...NIVELES_BASICOS] : nivelesPub.filter((n) => (NIVELES_BASICOS as readonly string[]).includes(n))
    if (!basicos.length) { noAplica = true; motivos.push('solo otros niveles educativos') }
    else if (!perfil.niveles.length) { condicional = true; faltantes.push('nivel educativo') }
    else if (!basicos.some((n) => perfil.niveles.includes(n))) { noAplica = true; motivos.push(nivelesAnalisis.length ? `dirigida a ${basicos.join(', ')}` : deTriaje(`dirigida a ${basicos.join(', ')}`)) }
    else motivos.push(nivelesAnalisis.length ? 'coincide con el nivel de sus grupos' : deTriaje('coincide con el nivel de sus grupos'))
  } else condicional = true
  // Función: dirigida a otra población (p. ej. personal de apoyo) no
  // aplica a un docente, aunque su perfil no tenga la función.
  const funcionesPub = ESPECIFICO(ap.funciones, ['indeterminado', 'trabajadores_en_general'])
  if (funcionesPub.length && !funcionesPub.some((f) => FUNCIONES_DOCENTES.includes(f))) { noAplica = true; motivos.push(`dirigida a ${funcionesPub.join(', ').replace(/_/g, ' ')}`) }
  else if (funcionesPub.length) {
    if (!perfil.funciones.length) { condicional = true; faltantes.push('función') }
    else if (!funcionesPub.some((f) => perfil.funciones.includes(f))) { noAplica = true; motivos.push(`dirigida a ${funcionesPub.join(', ').replace(/_/g, ' ')}`) }
    else motivos.push('coincide con su función')
  }
  // Régimen laboral: el perfil no lo tiene; si la publicación lo precisa, es condicional.
  const regimenes = ESPECIFICO(ap.regimen_laboral, ['indeterminado', 'cualquiera'])
  if (regimenes.length) { condicional = true; faltantes.push('régimen laboral'); condiciones.push(`Aplica según el régimen laboral: ${regimenes.join(', ')}.`) }

  // Un vínculo indirecto nunca es «aplica»: depende de la condición acreditada.
  if (vinculo === 'indirecto') { condicional = true; if (dirigidaA) condiciones.unshift(`Dirigida a ${dirigidaA}.`) }
  return { resultado: noAplica ? 'no_aplica' : condicional ? 'puede_aplicar' : 'aplica', vinculo, motivos, condiciones, faltantes: [...new Set(faltantes)], ...(dirigidaA ? { dirigidaA } : {}) }
}

// Agrupación temática determinista: misma dependencia y objeto equivalente
// (títulos sin la autoridad emisora, números ni palabras vacías).
const VACIAS = new Set('a al ante bajo con contra de del desde el en entre hacia hasta la las lo los mediante para por que se sus su un una y o e cual el la diverso diversa diversas diversos'.split(' '))
const AUTORIDAD = /(junta directiva|instituto|secretar[ií]a|comisi[oó]n|consejo|direcci[oó]n general|gobierno|poder ejecutivo|de seguridad y servicios sociales de los trabajadores del estado|aprob[oó]|acuerdo|aviso|decreto|n[uú]mero)/g
function terminos(p: PublicacionCentral): Set<string> {
  const t = sinAcentos(p.titulo).replace(AUTORIDAD, ' ').replace(/[\d.]+/g, ' ').split(/[^a-z]+/).filter((w) => w.length > 3 && !VACIAS.has(w))
  return new Set(t)
}
function familiaDependencia(p: PublicacionCentral): string {
  const t = sinAcentos(`${p.dependencia ?? ''} ${p.titulo}`)
  const siglas = t.match(/\b(issste|fovissste|pensionissste|imss|infonavit|sep|consar|usicamm|conapo)\b/)
  return siglas?.[1] ?? sinAcentos(p.dependencia ?? p.fuente)
}
export function similares(a: PublicacionCentral, b: PublicacionCentral): boolean {
  if (familiaDependencia(a) !== familiaDependencia(b)) return false
  const ta = terminos(a); const tb = terminos(b)
  const comunes = [...ta].filter((x) => tb.has(x)).length
  return comunes / (ta.size + tb.size - comunes || 1) >= 0.5
}

export type Grupo = { clave: string; titulo: string; publicaciones: (PublicacionCentral & { aplicabilidad: Aplicabilidad })[]; prioridad: number; razones: string[] }

const sumar = (fecha: string, dias: number) => { const d = new Date(`${fecha}T12:00:00Z`); d.setUTCDate(d.getUTCDate() + dias); return d.toISOString().slice(0, 10) }

function prioridad(p: PublicacionCentral & { aplicabilidad: Aplicabilidad }, hoy: string): { puntos: number; razones: string[] } {
  const razones: string[] = []
  let puntos = 0
  if (p.triaje?.relevancia === 'alta') { puntos += 3; razones.push('relevancia alta') } else puntos += 1
  if (p.aplicabilidad.resultado === 'aplica') { puntos += 3; razones.push('le aplica') } else puntos += 1
  if (p.aplicabilidad.motivos.includes('coincide con el nivel de sus grupos')) { puntos += 1 }
  const proximas = [...(p.analisis?.fechas ?? []).map((f) => f.fecha), ...(p.analisis?.acciones ?? []).map((a) => a.fecha_limite)].filter((f) => f && f >= hoy && f <= sumar(hoy, 45))
  if (proximas.length) { puntos += 2; razones.push(`fecha próxima: ${proximas.sort()[0]}`) }
  if (p.analisis?.acciones?.length) { puntos += 1; razones.push('implica acciones') }
  return { puntos, razones }
}

export type Entrega = { grupos: Grupo[]; resumen: { candidatas: number; en_revision: number; no_aplica: number; ya_entregadas: number; fuera_de_ventana: number; grupos_disponibles: number } }

export function seleccionarEntrega(publicaciones: PublicacionCentral[], perfil: PerfilEntrega, opciones: { hoy: string; ventanaDias?: number; maxGrupos?: number; entregadas?: Set<string> }): Entrega {
  const desde = sumar(opciones.hoy, -(opciones.ventanaDias ?? 30))
  const maxGrupos = Math.min(Math.max(opciones.maxGrupos ?? 5, 3), 5)
  const resumen = { candidatas: 0, en_revision: 0, no_aplica: 0, ya_entregadas: 0, fuera_de_ventana: 0, grupos_disponibles: 0 }
  const elegibles: (PublicacionCentral & { aplicabilidad: Aplicabilidad })[] = []
  for (const p of publicaciones) {
    // Solo información normativa verificada.
    if (p.estado_central !== 'publicable' || !p.analisis) { if (p.estado_central === 'pendiente_revision') resumen.en_revision++; continue }
    if (opciones.entregadas?.has(p.novedad_id)) { resumen.ya_entregadas++; continue }
    // El resumen diario es reciente; lo anterior queda para consulta.
    if (!p.fecha_publicacion || p.fecha_publicacion < desde) { resumen.fuera_de_ventana++; continue }
    const aplicabilidad = evaluarAplicabilidad(p, perfil)
    if (aplicabilidad.resultado === 'no_aplica') { resumen.no_aplica++; continue }
    resumen.candidatas++
    elegibles.push({ ...p, aplicabilidad })
  }
  // Agrupación (cada publicación conserva su identidad).
  const grupos: Grupo[] = []
  for (const p of elegibles.sort((a, b) => String(b.fecha_publicacion).localeCompare(String(a.fecha_publicacion)))) {
    const g = grupos.find((x) => x.publicaciones.some((q) => similares(p, q)))
    if (g) g.publicaciones.push(p)
    else grupos.push({ clave: p.novedad_id, titulo: p.titulo, publicaciones: [p], prioridad: 0, razones: [] })
  }
  for (const g of grupos) {
    const mejor = g.publicaciones.map((p) => prioridad(p, opciones.hoy)).sort((a, b) => b.puntos - a.puntos)[0]
    g.prioridad = mejor.puntos
    g.razones = mejor.razones
    if (g.publicaciones.length > 1) g.razones.push(`${g.publicaciones.length} publicaciones relacionadas`)
  }
  grupos.sort((a, b) => b.prioridad - a.prioridad || String(b.publicaciones[0].fecha_publicacion).localeCompare(String(a.publicaciones[0].fecha_publicacion)))
  resumen.grupos_disponibles = grupos.length
  return { grupos: grupos.slice(0, maxGrupos), resumen }
}
