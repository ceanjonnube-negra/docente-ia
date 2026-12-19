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
