// lib/presentacion/emision.ts
//
// Creación y emisión de presentaciones en el servidor. La identidad y la
// PROCEDENCIA las fija el servidor según quién produjo los datos, nunca el
// modelo: hay un constructor por procedencia y el del modelo solo admite
// contenido generado o ejemplo didáctico.
//
// Emisión: [[PRESENTACION:base64(json)]] al cierre del stream, después de
// [[FUENTES_CONFIRMADAS]] (sus índices apuntan a ellas). Las presentaciones
// emitidas se difieren al turno duradero: son las únicas que se guardan.
// Solo donde la base ya admite presentaciones (presentacionesActivas).

import { crearIdPresentacion, LIMITES_PRESENTACION, presentacionesActivas, type HerramientaDatosInternos, type Presentacion, type PresentacionDe, type TipoPresentacion } from './contrato'
import { validarPresentacion, type ResultadoValidacion } from './validar'
import { marcadorPresentaciones } from '@/lib/asistente/textoFinalChat'
import { diferirPresentacionesAlTurno } from '@/lib/chat/contextoTurno'

// Lo que aporta quien crea la presentación: sin identidad ni procedencia.
export type ContenidoNuevaPresentacion<T extends TipoPresentacion> = Omit<PresentacionDe<T>, 'v' | 'id' | 'procedencia'>
export type NuevaPresentacion = { [T in TipoPresentacion]: ContenidoNuevaPresentacion<T> }[TipoPresentacion]
type Fuentes = readonly { tipo: string }[]

function crear(entrada: object, procedencia: unknown, fuentes: Fuentes): ResultadoValidacion<Presentacion> {
  return validarPresentacion({ ...entrada, v: 1, id: crearIdPresentacion(), procedencia }, { fuentes })
}

// Datos académicos internos confirmados, leídos por una herramienta del
// servidor. fuenteInterna: índice de su fuente confirmada en el mensaje, si
// la herramienta la dio.
export function crearPresentacionDeDatosInternos<T extends TipoPresentacion>(herramienta: HerramientaDatosInternos, entrada: ContenidoNuevaPresentacion<T>, fuentes: Fuentes, fuenteInterna?: number) {
  return crear(entrada, { clase: 'datos_internos', herramienta, ...(fuenteInterna !== undefined ? { fuentes: [fuenteInterna] } : {}) }, fuentes)
}

// Contenido respaldado por fuentes oficiales que el servidor ya verificó en
// este mensaje (índices de fuentesConfirmadas).
export function crearPresentacionOficial<T extends TipoPresentacion>(entrada: ContenidoNuevaPresentacion<T>, fuentes: Fuentes, indicesOficiales: number[]) {
  return crear(entrada, { clase: 'fuente_oficial', fuentes: indicesOficiales }, fuentes)
}

// Bloque elaborado por el modelo: cualquier procedencia que declare se
// ignora; solo puede ser contenido generado o ejemplo didáctico.
export function crearPresentacionDelModelo<T extends TipoPresentacion>(entrada: ContenidoNuevaPresentacion<T>, clase: 'contenido_generado' | 'ejemplo_didactico', fuentes: Fuentes) {
  const { tipo, contenido, datos, vista } = entrada as ContenidoNuevaPresentacion<T> & Record<string, unknown>
  return crear({ tipo, contenido, datos, ...(vista !== undefined ? { vista } : {}) }, { clase }, fuentes)
}

// Marcador del turno: solo presentaciones válidas, dentro de los límites;
// '' si no hay ninguna o si la emisión no está activa. Nunca lanza.
export function marcadorPresentacionesDelTurno(presentaciones: Presentacion[], fuentes: Fuentes, activas: boolean = presentacionesActivas()): string {
  if (!activas || !presentaciones.length) return ''
  const validas = presentaciones.slice(0, LIMITES_PRESENTACION.porMensaje).filter((p) => validarPresentacion(p, { fuentes }).ok)
  if (!validas.length) return ''
  const marcador = marcadorPresentaciones(validas)
  if (marcador.length > LIMITES_PRESENTACION.caracteresMarcador) return ''
  diferirPresentacionesAlTurno(validas)
  return marcador
}
