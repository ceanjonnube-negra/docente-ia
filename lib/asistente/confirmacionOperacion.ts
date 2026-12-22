// lib/asistente/confirmacionOperacion.ts
//
// Avisos y confirmaciones de una operación documental (compartido cliente/
// servidor), armados solo con lo que la operación ya confirmó — sin IA:
// - el tipo de documento sale de su propio título canónico (📝 EXAMEN,
//   📝 ACTIVIDAD…), nunca de lo que el docente dijo;
// - una cantidad (reactivos, ejercicios) solo se menciona si la numeración
//   del resultado es inequívoca (1..N sin saltos); si no, se omite;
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

// Reactivos de un examen o ejercicios de una actividad, solo si su
// numeración es 1..N sin saltos ni reinicios (la clave de respuestas no
// cuenta). Cualquier duda: null (no se menciona ninguna cantidad).
export function cantidadConfirmada(texto: string, tipo: TipoDocumentoOperacion): number | null {
  if (tipo !== 'examen' && tipo !== 'actividad' && tipo !== 'cuestionario') return null
  let lineas = texto.split('\n')
  if (tipo === 'actividad') {
    const inicio = lineas.findIndex((l) => /EJERCICIOS/i.test(l))
    if (inicio === -1) return null
    const resto = lineas.slice(inicio + 1)
    const fin = resto.findIndex((l) => /^\s*[^\s\w¿¡(]/u.test(l) && !/^\s*\d/.test(l))
    lineas = fin === -1 ? resto : resto.slice(0, fin)
  }
  const numeros: number[] = []
  for (const linea of lineas) {
    if (/\b(CLAVE|RESPUESTAS)\b/i.test(linea) && !/^\s*\d/.test(linea)) break
    const m = linea.match(/^\s*(\d{1,3})[.)]\s+\S/)
    if (m) numeros.push(Number(m[1]))
  }
  if (!numeros.length || numeros.some((n, i) => n !== i + 1)) return null
  return numeros.length
}

const tu = (tipo: TipoDocumentoOperacion) => `tu ${NOMBRE_TIPO[tipo]}`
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
export function confirmacionFinalOperacion(r: { resultado: ResultadoOperacion; formato: string; documento: TipoDocumentoOperacion; cantidad?: number | null }): string {
  const f = (NOMBRE_FORMATO as Record<string, string | undefined>)[r.formato]
  if (!f) return 'Documento generado correctamente.'
  const n = r.cantidad ?? null
  switch (r.resultado) {
    case 'version':
      return n ? `Listo, actualicé ${tu(r.documento)}: ahora tiene ${n} ${unidad(r.documento, n)}. Te dejé el ${f}.` : `Listo, actualicé ${tu(r.documento)} y te dejé el ${f}.`
    case 'sin_cambios':
      return `Tu ${NOMBRE_TIPO[r.documento]} ya incluía eso; te dejé el ${f}.`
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
