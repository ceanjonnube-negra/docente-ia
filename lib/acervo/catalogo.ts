// lib/acervo/catalogo.ts
//
// Catálogo del ACERVO EDUCATIVO (F1). Solo datos; agregar una fuente no
// requiere cambios de estructura. Dos autoridades que nunca se mezclan:
//   - curricular: documentos de la SEP ya registrados como referencia (Plan y
//     Programas Sintéticos): contenidos, PDA, campos formativos y fases. Se
//     vinculan por su identidad de referencia; nunca los sustituye una fuente
//     complementaria.
//   - factual: libros de texto de la SEP y fuentes institucionales
//     complementarias con condiciones de reutilización verificadas.
// La identidad se comprueba contra el contenido recuperado (marcas
// obligatorias); la edición y el ciclo se extraen del propio documento.
// Una fuente sin texto confiable o sin condiciones de uso compatibles no se
// incorpora (ver LIMITACIONES_ACERVO).

export type AutoridadAcervo = 'curricular' | 'factual'
export type Nivel = 'preescolar' | 'primaria' | 'secundaria'

type Base = { identidad: string; niveles: Nivel[]; grados: number[]; fases: number[]; areas: string[] }
export type EntradaFactual = Base & {
  autoridad: 'factual'
  institucion: string
  url: string
  hosts: string[]
  titulo: string
  tituloCorto: string
  marcas: string[]
  reutilizacion: 'extractos_con_enlace'
  // Condición de uso verificada (texto del propio documento o del sitio).
  condicion: string
}
export type EntradaCurricular = Base & { autoridad: 'curricular'; referencia: string; tituloCorto: string }
export type EntradaAcervo = EntradaFactual | EntradaCurricular

// Grado → fase (Plan de Estudio 2022).
export function faseDeGrado(nivel: Nivel, grado: number): number {
  if (nivel === 'preescolar') return 2
  if (nivel === 'secundaria') return 6
  return grado <= 2 ? 3 : grado <= 4 ? 4 : 5
}

const SEP = 'Secretaría de Educación Pública (Dirección General de Materiales Educativos)'
const CONOCE = ['conocetuslibros.sep.gob.mx']
const LTG = 'Libro de texto gratuito de la SEP: «Distribución gratuita, prohibida su venta» (declarado en el propio libro). Se indexa para recuperar extractos breves, siempre con enlace a la página oficial.'
const AREAS_NS = ['lenguaje', 'ciencias', 'matematicas', 'historia', 'geografia', 'civica', 'salud']
const AREAS_SPC = ['ciencias', 'matematicas', 'biologia', 'fisica', 'quimica', 'salud']
const ORDINAL = ['', 'primer', 'segundo', 'tercer', 'cuarto', 'quinto', 'sexto']

const nuestrosSaberes = (grado: number, url: string): EntradaFactual => ({
  identidad: `edu:sep:nuestros-saberes-${grado}`, autoridad: 'factual', institucion: SEP, url, hosts: CONOCE,
  titulo: `Nuestros saberes: Libro para alumnos, maestros y familia. ${ORDINAL[grado][0].toUpperCase()}${ORDINAL[grado].slice(1)} grado`,
  tituloCorto: `Nuestros saberes ${grado}°`,
  marcas: ['nuestros saberes: libro para alumnos, maestros y familia', `${ORDINAL[grado]} grado`, 'secretaria de educacion publica', 'direccion general de materiales educativos'],
  niveles: ['primaria'], grados: [grado], fases: [faseDeGrado('primaria', grado)], areas: AREAS_NS, reutilizacion: 'extractos_con_enlace', condicion: LTG,
})
const saberesCientificos = (grado: number, coleccion: string, url: string): EntradaFactual => ({
  identidad: `edu:sep:saberes-pensamiento-cientifico-sec-${grado}`, autoridad: 'factual', institucion: SEP, url, hosts: CONOCE,
  titulo: `Colección ${coleccion}. Saberes y pensamiento científico. ${ORDINAL[grado][0].toUpperCase()}${ORDINAL[grado].slice(1)} grado de secundaria`,
  tituloCorto: `Saberes y pensamiento científico ${grado}° secundaria`,
  marcas: [`coleccion ${coleccion.toLowerCase()}`, 'saberes y pensamiento cientifico', `${ORDINAL[grado]} grado`, 'secundaria', 'secretaria de educacion publica'],
  niveles: ['secundaria'], grados: [grado], fases: [6], areas: AREAS_SPC, reutilizacion: 'extractos_con_enlace', condicion: LTG,
})

export const CATALOGO_ACERVO: EntradaAcervo[] = [
  // ---- Autoridad curricular (referencias SEP ya verificadas) ----
  { identidad: 'ref:sep:plan-de-estudio-2022', autoridad: 'curricular', referencia: 'ref:sep:plan-de-estudio-2022', tituloCorto: 'Plan de Estudio 2022', niveles: ['preescolar', 'primaria', 'secundaria'], grados: [], fases: [2, 3, 4, 5, 6], areas: [] },
  ...[2, 3, 4, 5, 6].map((f): EntradaCurricular => ({
    identidad: `ref:sep:programa-sintetico-fase-${f}`, autoridad: 'curricular', referencia: `ref:sep:programa-sintetico-fase-${f}`, tituloCorto: `Programa Sintético de la Fase ${f}`,
    niveles: [f === 2 ? 'preescolar' : f === 6 ? 'secundaria' : 'primaria'], grados: [], fases: [f], areas: [],
  })),
  // ---- Autoridad factual: libros de texto de la SEP (conocetuslibros.sep.gob.mx) ----
  nuestrosSaberes(1, 'https://conocetuslibros.sep.gob.mx/storage/recursos/formato_accesible/KwrSGk3Tgm-primaria_1g_fa_nuestrossaberes.pdf'),
  nuestrosSaberes(2, 'https://conocetuslibros.sep.gob.mx/storage/recursos/Recursos_FA_2026/YQGBsyYbcl-FA_N2_G2_Nuestros_Saberes.pdf'),
  nuestrosSaberes(3, 'https://conocetuslibros.sep.gob.mx/storage/recursos/Recursos_FA_2026/3fIaM7JSPe-FA_N2_G3_Nuestros_Saberes.pdf'),
  nuestrosSaberes(5, 'https://conocetuslibros.sep.gob.mx/storage/recursos/braile-primaria_2/bxSzuZHPex-5to%20grado_Nuestros%20Saberes_Formato%20accesible.pdf'),
  nuestrosSaberes(6, 'https://conocetuslibros.sep.gob.mx/storage/recursos/Recursos_FA_2026/8VFoT2SgWk-FA_N2_G6_Nuestros_Saberes.pdf'),
  saberesCientificos(1, 'Ximhai', 'https://conocetuslibros.sep.gob.mx/storage/recursos/Recursos_FA_2026/kfGNBMILi0-Formato%20Accesible_Saberes%20y%20pensamiento%20cientifico_Primer%20Grado%20Secundaria.pdf'),
  saberesCientificos(2, 'Sk’asolil', 'https://conocetuslibros.sep.gob.mx/storage/recursos/Recursos_FA_2026/qhSMTjPdR1-Formato%20accesible_Saberes%20y%20Pensamiento%20Cientifico_Segundo%20Grado%20Secundaria.pdf'),
  saberesCientificos(3, 'Nanahuatzin', 'https://conocetuslibros.sep.gob.mx/storage/recursos/Recursos_FA_2026/kTCDKQIkb3-Formato%20Accesible_Saberes%20y%20pensamiento%20cientifico_Tercer%20grado_Secundaria.pdf'),
  // ---- Autoridad factual: fuentes institucionales complementarias ----
  {
    identidad: 'edu:nasa:calendario-ciencia-2027', autoridad: 'factual', institucion: 'NASA (Administración Nacional de Aeronáutica y el Espacio)',
    url: 'https://assets.science.nasa.gov/content/dam/science/cds/ciencia/multimedia/2026/2027%20NASA%20Science%20Planning%20Guide%20(low%20resolution,%20508%20compliant)%20-%20Spanish.pdf',
    hosts: ['assets.science.nasa.gov'], titulo: 'Ciencia de la NASA 2027 (guía de planeación en español)', tituloCorto: 'Ciencia de la NASA 2027',
    marcas: ['administracion nacional de aeronautica y el espacio', 'ciencia de la nasa', 'ciencia.nasa.gov'],
    niveles: ['primaria', 'secundaria'], grados: [], fases: [], areas: ['ciencias', 'astronomia', 'geografia'], reutilizacion: 'extractos_con_enlace',
    condicion: 'Material del Gobierno de EE. UU. (NASA): por regla general no sujeto a derechos de autor; uso con atribución y sin implicar respaldo de la NASA (lineamientos de uso de medios de la NASA).',
  },
  {
    identidad: 'edu:nasa:ciclo-del-agua', autoridad: 'factual', institucion: 'NASA (Administración Nacional de Aeronáutica y el Espacio)',
    url: 'https://spaceplace.nasa.gov/coloring-pages/sp/Water_Cycle_Espanol.pdf', hosts: ['spaceplace.nasa.gov'],
    titulo: 'El ciclo del agua (NASA Space Place, en español)', tituloCorto: 'El ciclo del agua (NASA)',
    marcas: ['condensacion', 'precipitacion', 'evaporacion'],
    niveles: ['primaria', 'secundaria'], grados: [], fases: [], areas: ['ciencias', 'geografia'], reutilizacion: 'extractos_con_enlace',
    condicion: 'Material del Gobierno de EE. UU. (NASA): por regla general no sujeto a derechos de autor; uso con atribución y sin implicar respaldo de la NASA.',
  },
]

// Fuentes evaluadas y NO incorporadas en esta corrida (registro de la verificación).
export const LIMITACIONES_ACERVO: { fuente: string; motivo: string }[] = [
  { fuente: 'INEHRM · inehrm.gob.mx', motivo: 'Servidor fuera de servicio al verificar (HTTP 503/404); sus condiciones de uso no se pudieron comprobar. Reintentar en una corrida posterior.' },
  { fuente: 'CONALITEG · libros 2026-2027 (pdf-reader)', motivo: 'PDF cifrados con contraseña del visor; no se elude la protección. Pendiente de acceso autorizado.' },
  { fuente: 'CONALITEG · libros 2025-2026 y anteriores', motivo: 'Páginas en imagen JPG sin capa de texto (requeriría OCR).' },
  { fuente: 'SEP · Nuestros saberes 4° grado', motivo: 'No se localizó un PDF oficial disponible en conocetuslibros.sep.gob.mx.' },
  { fuente: 'SEP · libros de preescolar', motivo: 'Sin libro factual equivalente localizado; preescolar queda cubierto por el Programa Sintético de la Fase 2 (curricular).' },
  { fuente: 'UNAM · UAPA B@UNAM (estados de agregación)', motivo: 'Licencia CC BY-NC-ND 4.0 («fines no lucrativos»): incompatible con un servicio comercial; posible solo como enlace (F3).' },
  { fuente: 'CONABIO · biodiversidad.gob.mx', motivo: 'Solo «©» sin permiso de reutilización explícito; posible solo como enlace.' },
  { fuente: 'INEGI · Cuéntame de México', motivo: 'Protección contra acceso automatizado (redirección a validate.perfdrive.com); no se descarga.' },
  { fuente: 'UNESCO · UNESDOC', motivo: 'El repositorio solo entrega una página de verificación por JavaScript a clientes automatizados.' },
  { fuente: 'NASA · The Science of Smoke Illustrated (inglés)', motivo: 'Afirmación explícita sobre el humo, pero en inglés: el índice F1 es en español.' },
  { fuente: 'gob.mx · fascículo «La Consumación de la Independencia»', motivo: 'Contiene «24 de febrero de 1821», pero la institución que lo publica no se puede verificar en el propio documento.' },
]
