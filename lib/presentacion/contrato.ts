// lib/presentacion/contrato.ts
//
// Motor de Presentación Inteligente (MPI) — contrato v1 de una presentación
// del Chat IA: un bloque visual (tabla, gráfica, línea del tiempo…) que
// COMPLEMENTA el texto de una respuesta. Es solo datos JSON: nunca HTML,
// JavaScript, SVG ni URLs. El cliente lo dibuja con componentes propios
// (components/Asistente/presentacion) y, si no puede, queda el texto.
//
// Cuatro capas separadas:
// - datos: lo que se representa. Con procedencia interna son datos
//   canónicos de una herramienta del servidor (procedencia datos_internos);
//   nunca los escribe el modelo.
// - contenido: lo semántico (título, descripción accesible que también es
//   el respaldo textual, nota).
// - vista: configuración de presentación (orden inicial, densidad…),
//   valores cerrados por tipo. Cambiarla nunca toca los datos.
// - estado de interacción (ordenar, filtrar, seleccionar): vive solo en el
//   componente que dibuja; nunca se guarda ni viaja al servidor.
//
// Identidad estable (id) para recuperarla después desde el Chat: el
// historial del modelo lleva solo una referencia compacta (ver
// referencia.ts) y el contenido exacto se lee con la sesión del docente
// (recuperacion.ts).

import type { NivelTextoCanonico } from '@/lib/seguimiento/conversionCalificacion'

export const VERSION_CONTRATO_PRESENTACION = 1 as const

// Interruptor ÚNICO: emitir presentaciones en turnos reales y guardarlas
// (presentaciones_emitidas + presentacionesRef) se activan juntos donde la
// base tiene las migraciones 20261222000000 y 20261223000000: Preview (E2E) y
// Production. Desactivable en cada entorno con MPI_PRESENTACIONES=0, sin
// desplegar. Si una base no las tuviera, el registro del snapshot falla y la
// respuesta queda solo en texto (nunca se pierde el mensaje).
export const presentacionesActivas = (env: Record<string, string | undefined> = process.env) =>
  (env.VERCEL_ENV === 'preview' || env.VERCEL_ENV === 'production') && env.MPI_PRESENTACIONES !== '0'

export type ClaseProcedencia = 'datos_internos' | 'fuente_oficial' | 'contenido_generado' | 'ejemplo_didactico'
export const CLASES_PROCEDENCIA: readonly ClaseProcedencia[] = ['datos_internos', 'fuente_oficial', 'contenido_generado', 'ejemplo_didactico']
// Herramientas del servidor que producen datos internos (intents de
// lib/asistente/herramientasModulo.ts). Lista cerrada: crece con cada tipo.
export type HerramientaDatosInternos =
  | 'consultar_asistencia'
  | 'consultar_asistencia_grupo'
  | 'consultar_incidencias_alumno'
  | 'consultar_apoyo'
  | 'consultar_resultados_alumno'
  | 'consultar_resultados_grupo'
  | 'planeacion_consultar'
export const HERRAMIENTAS_DATOS_INTERNOS: readonly HerramientaDatosInternos[] = ['consultar_asistencia', 'consultar_asistencia_grupo', 'consultar_incidencias_alumno', 'consultar_apoyo', 'consultar_resultados_alumno', 'consultar_resultados_grupo', 'planeacion_consultar']
// fuentes: índices de mensaje.fuentesConfirmadas (procedencia verificada,
// nunca una URL). En datos_internos solo fuentes internas; en fuente_oficial
// solo fuentes oficiales.
export type Procedencia =
  | { clase: 'datos_internos'; herramienta: HerramientaDatosInternos; fuentes?: number[] }
  | { clase: 'fuente_oficial'; fuentes: number[] }
  | { clase: 'contenido_generado' }
  | { clase: 'ejemplo_didactico' }
// Clase de cada FuenteConfirmada (lib/asistente/fuentesConfirmadas.ts).
export const TIPOS_FUENTE_OFICIAL: readonly string[] = ['normativa', 'normativa_opciones', 'oficial_externa', 'referencia_oficial']
export const TIPOS_FUENTE_INTERNA: readonly string[] = ['asistencia', 'resultados_grupo', 'resultados_alumno', 'apoyo', 'incidencias_alumno']

export type ContenidoPresentacion = {
  titulo: string
  // Descripción accesible y respaldo textual: lo que comunica el visual,
  // en una o dos frases (lector de pantalla, voz, fallo al dibujar).
  descripcion: string
  nota?: string
}

// --- Tipo 'tabla' (referencia del registro) ---
export type TipoColumnaTabla = 'texto' | 'numero' | 'porcentaje' | 'fecha' | 'nivel'
export type ColumnaTabla = { clave: string; etiqueta: string; tipo: TipoColumnaTabla }
// Una celda por columna, en el mismo orden. null = sin dato (se muestra «—»,
// nunca un valor aproximado). 'nivel' usa los niveles canónicos.
export type CeldaTabla = string | number | NivelTextoCanonico | null
export type FilaTabla = { clave: string; celdas: CeldaTabla[] }
export type DatosTabla = { columnas: ColumnaTabla[]; filas: FilaTabla[] }
export type VistaTabla = {
  orden?: { columna: string; direccion: 'asc' | 'desc' }
  ordenable?: boolean
  densidad?: 'normal' | 'compacta'
}

// --- Piezas comunes de las representaciones académicas ---
// Indicador destacado: una cifra TAL COMO la produjo la herramienta (conteo
// directo o el porcentaje oficial que ya da el texto); null = sin dato.
// detalle: denominador, periodo o criterio cuando importa.
export type Indicador = { clave: string; etiqueta: string; valor: number | null; formato: 'entero' | 'porcentaje'; detalle?: string }
// Tonos semánticos cerrados (el renderizador decide el color; nunca colores
// libres en el contrato).
export type TonoSerie = 'presente' | 'retardo' | 'falta' | 'justificada' | 'sin_registro' | 'neutro'

// --- Tipo 'barras': cantidades por categoría (alumno, día…) ---
// valores: uno por serie; null = SIN REGISTRO (nunca cero). Con varias
// series y vista.apiladas, se apilan.
export type SerieBarras = { clave: string; etiqueta: string; tono: TonoSerie }
export type CategoriaBarras = { clave: string; etiqueta: string; valores: (number | null)[]; nota?: string }
export type DatosBarras = { unidad: string; series: SerieBarras[]; categorias: CategoriaBarras[]; indicadores?: Indicador[]; notas?: string[] }
export type VistaBarras = { apiladas?: boolean; visibles?: number }

// --- Tipo 'distribucion': niveles canónicos por fila (proyecto, alumno) ---
// conteos null = SIN REGISTRO en esa fila (distinto de «Sin evaluar», que es
// un conteo del nivel no_evaluado). total: la distribución de todo lo incluido.
export type ConteoNiveles = Record<NivelTextoCanonico, number>
export type FilaDistribucion = { clave: string; etiqueta: string; detalle?: string; conteos: ConteoNiveles | null }
export type DatosDistribucion = { dimension: string; unidad: string; filas: FilaDistribucion[]; total?: ConteoNiveles; indicadores?: Indicador[]; notas?: string[] }
export type VistaDistribucion = { visibles?: number }

// --- Tipo 'mapa_conceptual' (elaborado por el asistente, MPI-1D) ---
// Un concepto central y sus relaciones con conector («incluye», «causa»…).
// El grafo es conexo desde el central; la distribución visual la calcula el
// cliente de forma determinista (nunca coordenadas del modelo).
export type NodoMapa = { clave: string; etiqueta: string; detalle?: string }
export type RelacionMapa = { desde: string; hasta: string; conector: string }
export type DatosMapaConceptual = { central: string; nodos: NodoMapa[]; relaciones: RelacionMapa[] }
export type VistaMapaConceptual = Record<string, never>

// --- Tipo 'linea_tiempo' (elaborado por el asistente, MPI-1D) ---
// Etapas en el orden dado; marca: fecha, periodo o etapa («1810», «Inicio»).
export type EventoLinea = { clave: string; marca: string; titulo: string; detalle?: string }
export type DatosLineaTiempo = { eventos: EventoLinea[] }
export type VistaLineaTiempo = Record<string, never>

// Registro de tipos: cada tipo nuevo agrega aquí sus datos y su vista, su
// validador (validar.ts) y su componente (registroRenderizadores.ts); el
// compilador exige los tres.
export type MapaTiposPresentacion = {
  tabla: { datos: DatosTabla; vista: VistaTabla }
  barras: { datos: DatosBarras; vista: VistaBarras }
  distribucion: { datos: DatosDistribucion; vista: VistaDistribucion }
  mapa_conceptual: { datos: DatosMapaConceptual; vista: VistaMapaConceptual }
  linea_tiempo: { datos: DatosLineaTiempo; vista: VistaLineaTiempo }
}
export type TipoPresentacion = keyof MapaTiposPresentacion
export const TIPOS_PRESENTACION: readonly TipoPresentacion[] = ['tabla', 'barras', 'distribucion', 'mapa_conceptual', 'linea_tiempo']
export const NOMBRE_TIPO_PRESENTACION: Record<TipoPresentacion, string> = { tabla: 'tabla', barras: 'gráfica de barras', distribucion: 'distribución de niveles', mapa_conceptual: 'mapa conceptual', linea_tiempo: 'línea del tiempo' }

export type PresentacionDe<T extends TipoPresentacion> = {
  v: typeof VERSION_CONTRATO_PRESENTACION
  id: string
  tipo: T
  procedencia: Procedencia
  contenido: ContenidoPresentacion
  datos: MapaTiposPresentacion[T]['datos']
  vista?: MapaTiposPresentacion[T]['vista']
}
export type Presentacion = { [T in TipoPresentacion]: PresentacionDe<T> }[TipoPresentacion]

// Identidad: la asigna el servidor al crear la presentación.
export const PATRON_ID_PRESENTACION = /^pres_[0-9a-f]{32}$/
export function crearIdPresentacion(): string {
  return `pres_${globalThis.crypto.randomUUID().replace(/-/g, '')}`
}

// Límites del contrato (validados en servidor y cliente).
export const LIMITES_PRESENTACION = {
  porMensaje: 4,
  bytesPorPresentacion: 24 * 1024,
  // Marcador completo en base64 (4 presentaciones al máximo + margen).
  caracteresMarcador: 140 * 1024,
  profundidad: 6,
  titulo: 120,
  descripcion: 600,
  nota: 300,
  fuentes: 8,
  tabla: { columnas: 8, filas: 60, etiqueta: 60, celdaTexto: 200 },
  etiqueta: 80,
  detalle: 160,
  indicadores: 4,
  notas: 3,
  barras: { series: 4, categorias: 40 },
  distribucion: { filas: 40 },
  mapa: { nodos: 20, relaciones: 30, etiqueta: 40, detalle: 200, conector: 30 },
  linea: { eventos: 12, marca: 30, titulo: 60, detalle: 240 },
} as const
