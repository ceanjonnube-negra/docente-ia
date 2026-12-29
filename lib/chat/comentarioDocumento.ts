// lib/chat/comentarioDocumento.ts
//
// Respuesta compuesta: DOCUMENTO + COMENTARIO conversacional en una sola
// generación. Contrato transversal (planeaciones, exámenes, actividades y
// cualquier documento): el generador escribe primero el documento completo y,
// solo si el docente pidió además una explicación o un comentario, una línea
// con el separador y después el comentario.
//
// El separador SOLO separa: no autoriza nada. La operación (crear, modificar,
// versionar) ya la decidió y validó el servidor antes de generar; el
// comentario nunca entra al documento canónico, a sus versiones ni a su
// exportación, y viaja aparte ([[COMENTARIO:…]], emitido por el servidor)
// ligado al mismo mensaje del turno (mensajes_chat.contenido.comentario).

export const SEPARADOR_COMENTARIO = '@@COMENTARIO@@'
// Límite del comentario guardado (la base lo valida igual).
export const MAX_COMENTARIO = 8000

export const INSTRUCCION_COMENTARIO = `RESPUESTA COMPUESTA: si, además del documento, el docente pidió en este mensaje una explicación, una justificación, una opinión o un comentario dirigido a él, escribe PRIMERO el documento completo (solo el documento, sin explicaciones dentro) y DESPUÉS, en una línea sola, exactamente ${SEPARADOR_COMENTARIO} seguido de esa explicación o comentario. Si no lo pidió, no escribas esa línea ni ningún comentario aparte.`

// Separa el texto completo: el documento antes del PRIMER separador y el
// comentario después (null si no hay o queda vacío).
export function separarComentario(texto: string): { documento: string; comentario: string | null } {
  const i = texto.indexOf(SEPARADOR_COMENTARIO)
  if (i === -1) return { documento: texto, comentario: null }
  const comentario = texto.slice(i + SEPARADOR_COMENTARIO.length).trim().slice(0, MAX_COMENTARIO)
  return { documento: texto.slice(0, i).replace(/\s+$/, ''), comentario: comentario || null }
}

// Por fragmentos del stream: devuelve solo la parte del DOCUMENTO; retiene el
// final de un fragmento que podría ser el inicio del separador y, desde el
// separador, acumula el comentario sin transmitirlo.
export class SeparadorComentario {
  private pendiente = ''
  private enComentario = false
  private comentario = ''

  agregar(fragmento: string): string {
    if (this.enComentario) { this.comentario += fragmento; return '' }
    const texto = this.pendiente + fragmento
    const i = texto.indexOf(SEPARADOR_COMENTARIO)
    if (i !== -1) {
      this.enComentario = true
      this.pendiente = ''
      this.comentario += texto.slice(i + SEPARADOR_COMENTARIO.length)
      return texto.slice(0, i).replace(/[ \t]*\n?$/, '')
    }
    let retenido = 0
    for (let n = Math.min(SEPARADOR_COMENTARIO.length - 1, texto.length); n > 0; n--) {
      if (SEPARADOR_COMENTARIO.startsWith(texto.slice(-n))) { retenido = n; break }
    }
    this.pendiente = retenido ? texto.slice(-retenido) : ''
    return retenido ? texto.slice(0, -retenido) : texto
  }

  // Lo retenido que no resultó ser el separador (parte del documento) y el
  // comentario completo.
  cerrar(): { resto: string; comentario: string | null } {
    const resto = this.pendiente
    this.pendiente = ''
    const comentario = this.comentario.trim().slice(0, MAX_COMENTARIO)
    return { resto, comentario: comentario || null }
  }
}
