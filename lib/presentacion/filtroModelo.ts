// lib/presentacion/filtroModelo.ts
//
// El texto del modelo nunca puede abrir un marcador de presentación: si
// escribe «[[PRESENTACION» (por imitación o por una instrucción inyectada en
// un documento), se neutraliza con un separador invisible antes de
// transmitirse. Así solo el servidor emite presentaciones, con la procedencia
// que él establece. Funciona por fragmentos del stream: retiene el final de
// un fragmento que podría ser el inicio de la apertura.

const APERTURA = '[[PRESENTACION'
const NEUTRA = '[⁠[PRESENTACION'

export function neutralizarMarcadorPresentacion(texto: string): string {
  return texto.includes(APERTURA) ? texto.split(APERTURA).join(NEUTRA) : texto
}

export class FiltroMarcadorPresentacion {
  private pendiente = ''

  agregar(fragmento: string): string {
    const texto = this.pendiente + fragmento
    let retenido = 0
    for (let n = Math.min(APERTURA.length - 1, texto.length); n > 0; n--) {
      if (APERTURA.startsWith(texto.slice(-n))) { retenido = n; break }
    }
    this.pendiente = retenido ? texto.slice(-retenido) : ''
    return neutralizarMarcadorPresentacion(retenido ? texto.slice(0, -retenido) : texto)
  }

  cerrar(): string {
    const resto = this.pendiente
    this.pendiente = ''
    return resto
  }
}

// Generalización a TODOS los marcadores de protocolo («[[NOMBRE…»: versión,
// texto final, fuentes, archivos, comentario, resultado documental…): solo
// el servidor los emite. Un «[[» seguido de una MAYÚSCULA en el texto del
// modelo (la forma de un marcador) se neutraliza con el mismo separador
// invisible antes de acumularse, transmitirse o guardarse, así que nada
// escrito por el modelo autoriza una escritura. Cualquier otro «[[» (p. ej.
// arreglos anidados de un JSON) queda intacto. Por fragmentos del stream:
// retiene un «[» o «[[» final hasta ver el carácter siguiente.
const SEPARADOR = '⁠'
export function neutralizarMarcadoresProtocolo(texto: string): string {
  return texto.replace(/\[(?=\[[A-Z])/g, `[${SEPARADOR}`)
}
export class NeutralizadorProtocolo {
  private pendiente = ''

  agregar(fragmento: string): string {
    const texto = this.pendiente + fragmento
    const retenido = texto.endsWith('[[') ? 2 : texto.endsWith('[') ? 1 : 0
    this.pendiente = retenido ? texto.slice(-retenido) : ''
    return neutralizarMarcadoresProtocolo(retenido ? texto.slice(0, -retenido) : texto)
  }

  // Lo retenido al final (un «[» sin carácter siguiente no abre un marcador).
  cerrar(): string {
    const resto = this.pendiente
    this.pendiente = ''
    return resto
  }
}
