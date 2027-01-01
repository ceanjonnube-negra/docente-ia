// lib/asistente/confirmacionOperacion.ts
//
// Avisos y confirmaciones de una operación documental (compartido cliente/
// servidor), armados solo con lo que la operación ya confirmó — sin IA:
// - el tipo de documento sale de su propio título canónico (📝 EXAMEN,
//   📝 ACTIVIDAD…), nunca de lo que el docente dijo;
// - una cantidad (reactivos, ejercicios) solo se menciona si el servidor la
//   confirmó con el lector estructural (cantidadDeElementos, en
//   lib/chat/edicionParcial.ts) y el tipo la admite; si no, se omite;
// - la confirmación final solo existe cuando el archivo ya está disponible
//   (la arma el servidor después de generarlo).

import type { FormatoOperacion, IntencionOperacion } from './progresoOperacion'

export type TipoDocumentoOperacion = 'actividad' | 'examen' | 'cuestionario' | 'planeacion' | 'rubrica' | 'citatorio' | 'documento'
export const TIPOS_DOCUMENTO_OPERACION: readonly TipoDocumentoOperacion[] = ['actividad', 'examen', 'cuestionario', 'planeacion', 'rubrica', 'citatorio', 'documento']

const NOMBRE_TIPO: Record<TipoDocumentoOperacion, string> = {
  actividad: 'actividad', examen: 'examen', cuestionario: 'cuestionario', planeacion: 'planeación', rubrica: 'rúbrica', citatorio: 'citatorio', documento: 'documento',
}
const NOMBRE_FORMATO: Record<FormatoOperacion, string> = { word: 'Word', pdf: 'PDF', powerpoint: 'PowerPoint', excel: 'Excel' }
const ETIQUETA_PREPARANDO: Record<TipoDocumentoOperacion, string> = {
  actividad: 'Preparando la actividad', examen: 'Preparando el examen', cuestionario: 'Preparando el cuestionario', planeacion: 'Preparando la planeación',
  rubrica: 'Preparando la rúbrica', citatorio: 'Preparando el citatorio', documento: 'Preparando el documento',
}

const quitarAcentos = (s: string) => s.normalize('NFD').replace(/[̀-ͯ]/g, '')

// Tipo según el título del documento (su primera línea con texto).
export function tipoDelDocumento(texto: string): TipoDocumentoOperacion {
  const titulo = texto.split('\n').map((l) => l.trim()).find((l) => /[A-Za-zÁÉÍÓÚÑáéíóúñ]/.test(l)) ?? ''
  const t = quitarAcentos(titulo.replace(/^[^A-Za-zÁÉÍÓÚÑáéíóúñ]+/u, '')).toUpperCase()
  if (t.startsWith('EXAMEN')) return 'examen'
  if (t.startsWith('ACTIVIDAD')) return 'actividad'
  if (t.startsWith('CUESTIONARIO')) return 'cuestionario'
  if (t.startsWith('PLANEACION')) return 'planeacion'
  if (t.startsWith('RUBRICA')) return 'rubrica'
  if (t.startsWith('CITATORIO')) return 'citatorio'
  return 'documento'
}

const tu = (tipo: TipoDocumentoOperacion) => `tu ${NOMBRE_TIPO[tipo]}`
const CON_CANTIDAD: readonly TipoDocumentoOperacion[] = ['examen', 'actividad', 'cuestionario']
const unidad = (tipo: TipoDocumentoOperacion, n: number) => tipo === 'examen' ? (n === 1 ? 'reactivo' : 'reactivos') : tipo === 'cuestionario' ? (n === 1 ? 'pregunta' : 'preguntas') : (n === 1 ? 'ejercicio' : 'ejercicios')

// Aviso al comenzar una operación larga (redacción + archivo). Solo con lo
// que el servidor ya decidió: intención, formato y, si edita, el tipo del
// documento referente.
export function avisoInicioOperacion(e: { intencion?: IntencionOperacion; formato?: FormatoOperacion; documento?: TipoDocumentoOperacion }): string | null {
  if (!e.formato) return null
  const f = NOMBRE_FORMATO[e.formato]
  if (e.intencion === 'editar') return `Claro, voy a hacer los cambios a ${tu(e.documento ?? 'documento')} y a preparar el ${f}.`
  if (e.intencion === 'crear') return `Claro, voy a prepararte el ${f}.`
  return null
}

export type ResultadoOperacion = 'version' | 'sin_cambios' | 'nuevo' | 'entrega'
// Confirmación final, cuando el archivo ya está disponible.
// Un formato que no es de documento (imagen, audio…) conserva el aviso de siempre.
// formatos: todos los entregados del MISMO contenido (regla 32), en orden;
// sin él, solo «formato».
export function confirmacionFinalOperacion(r: { resultado: ResultadoOperacion; formato: string; formatos?: string[]; documento: TipoDocumentoOperacion; cantidad?: number | null }): string {
  const nombres = (r.formatos?.length ? r.formatos : [r.formato]).map((x) => (NOMBRE_FORMATO as Record<string, string | undefined>)[x]).filter((x): x is string => !!x)
  if (!nombres.length) return 'Documento generado correctamente.'
  const lista = (articulo: string) => nombres.length === 1 ? `${articulo}${nombres[0]}` : `${nombres.slice(0, -1).map((x) => `${articulo}${x}`).join(', ')} y ${articulo}${nombres[nombres.length - 1]}`
  const f = lista('')
  const elF = lista('el ')
  const n = CON_CANTIDAD.includes(r.documento) ? r.cantidad ?? null : null
  switch (r.resultado) {
    case 'version':
      return n ? `Listo, actualicé ${tu(r.documento)}: ahora tiene ${n} ${unidad(r.documento, n)}. Te dejé ${elF}.` : `Listo, actualicé ${tu(r.documento)} y te dejé ${elF}.`
    case 'sin_cambios':
      return `Tu ${NOMBRE_TIPO[r.documento]} ya incluía eso; te dejé ${elF}.`
    case 'nuevo':
      return n ? `Listo, preparé ${tu(r.documento)} de ${n} ${unidad(r.documento, n)} en ${f}.` : `Listo, preparé ${tu(r.documento)} en ${f}.`
    case 'entrega':
      return `Ya tienes ${tu(r.documento)} en ${f}.`
  }
}

// Mensaje que acompaña a un archivo generado (el aviso técnico de siempre o
// una confirmación contextual de arriba): no es contenido del documento.
const CONFIRMACION_DE_ARCHIVO = /^(Documento generado correctamente\.|Listo, (actualicé|preparé) tu |Ya tienes tu |Tu [^.;\n]+ ya incluía eso;)/
export function esConfirmacionDeArchivo(texto: string): boolean {
  return CONFIRMACION_DE_ARCHIVO.test(texto.trim())
}

export function etiquetaPreparando(tipo: TipoDocumentoOperacion | null | undefined): string {
  return ETIQUETA_PREPARANDO[tipo ?? 'documento']
}
