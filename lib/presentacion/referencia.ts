// lib/presentacion/referencia.ts
//
// Referencia compacta de las presentaciones de un mensaje para el historial
// que se envía al modelo: tipo, título e identidad, nunca el JSON. Así el
// modelo sabe qué se mostró sin cargar todos los bloques en cada turno; si
// una petición necesita el contenido exacto, el servidor lo recupera por su
// id con la sesión del docente (recuperacion.ts). Es estable: el mismo
// mensaje produce siempre la misma referencia (no rompe la caché).

import { NOMBRE_TIPO_PRESENTACION, PATRON_ID_PRESENTACION } from './contrato'
import { leerPresentaciones } from './validar'

export function referenciaCompacta(presentaciones: unknown, fuentes: readonly { tipo: string }[] = []): string {
  const { validas } = leerPresentaciones(presentaciones, { fuentes })
  if (!validas.length) return ''
  const lista = validas.map((p) => `${NOMBRE_TIPO_PRESENTACION[p.tipo]} «${p.contenido.titulo}» (${p.id})`).join('; ')
  return `\n\n(Visual mostrado al docente con esta respuesta: ${lista})`
}

// Ids de presentación citados en un texto (p. ej. el historial), únicos.
export function idsPresentacionEnTexto(texto: string): string[] {
  const patron = new RegExp(PATRON_ID_PRESENTACION.source.slice(1, -1), 'g')
  return [...new Set(texto.match(patron) ?? [])]
}
