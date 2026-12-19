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

// Interruptor ÚNICO de MPI-1C: emitir presentaciones en turnos reales y
// guardarlas en el servidor (completar_turno_chat) se activan juntos, y solo
// con la migración que agrega `presentaciones` a la lista de campos del
// mensaje. Mientras sea false, el servidor nunca emite el marcador y
// turnosChat nunca manda el campo (la función actual abortaría el turno).
export const PRESENTACIONES_ACTIVAS = false

// Procedencia: de dónde salen los datos, siempre establecida por el
// servidor (emision.ts), nunca por afirmación del modelo.
// - datos_internos: registros académicos confirmados de la aplicación
//   (asistencia, evaluación…), leídos por una herramienta del servidor con la
//   sesión del docente. Válidos por sí mismos: no requieren fuente oficial;
//   si la herramienta dio su fuente confirmada interna, se referencia.
// - fuente_oficial: contenido respaldado por fuentes oficiales externas ya
//   verificadas por el servidor en este mismo mensaje (al menos una).
// - contenido_generado: redactado por el modelo (mapa conceptual…).
// - ejemplo_didactico: material ilustrativo; nunca son datos del grupo.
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

// Registro de tipos: cada tipo nuevo agrega aquí sus datos y su vista, su
// validador (validar.ts) y su componente (registroRenderizadores.ts); el
// compilador exige los tres.
export type MapaTiposPresentacion = {
  tabla: { datos: DatosTabla; vista: VistaTabla }
}
export type TipoPresentacion = keyof MapaTiposPresentacion
export const TIPOS_PRESENTACION: readonly TipoPresentacion[] = ['tabla']
export const NOMBRE_TIPO_PRESENTACION: Record<TipoPresentacion, string> = { tabla: 'tabla' }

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
} as const
