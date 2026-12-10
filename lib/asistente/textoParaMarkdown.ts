// lib/asistente/textoParaMarkdown.ts
//
// Ajuste SOLO de presentación antes de pasar una respuesta del Chat a
// ReactMarkdown. Una línea que es únicamente un marcador de lista («40.»,
// «1)», «-», «*», «+») abre en Markdown una lista con un elemento vacío: el
// número o el signo solo existiría como marcador y la burbuja se vería
// vacía. Aquí ese marcador se escapa («40\.») para que se dibuje como texto
// literal. El texto original (m.texto: Copiar, persistencia, exportación,
// voz) nunca pasa por aquí.
//
// No se toca:
//   - listas legítimas (un elemento con contenido, o un marcador vacío
//     junto a otros elementos de lista);
//   - bloques de código cercados (``` o ~~~) ni líneas con sangría de
//     código (4+ espacios o tabulador);
//   - un «-» justo debajo de un párrafo (subrayado de encabezado setext).

const MARCADOR_SOLO = /^( {0,3})(\d{1,9})([.)])\s*$/
const VINETA_SOLA = /^( {0,3})([-*+])\s*$/
const ELEMENTO_LISTA = /^\s*(\d{1,9}[.)]|[-*+])\s+\S/
const CERCA = /^ {0,3}(`{3,}|~{3,})/

export function textoParaMarkdown(texto: string): string {
  const lineas = texto.split('\n')
  const enCodigo: boolean[] = []
  let cerca: string | null = null
  for (const linea of lineas) {
    const m = linea.match(CERCA)
    if (cerca) {
      enCodigo.push(true)
      if (m && m[1][0] === cerca[0] && m[1].length >= cerca.length) cerca = null
    } else if (m) {
      enCodigo.push(true)
      cerca = m[1]
    } else enCodigo.push(false)
  }

  const vecinoEsLista = (i: number, paso: 1 | -1): boolean => {
    for (let j = i + paso; j >= 0 && j < lineas.length; j += paso) {
      if (enCodigo[j]) return false
      if (!lineas[j].trim()) continue
      return ELEMENTO_LISTA.test(lineas[j])
    }
    return false
  }

  return lineas.map((linea, i) => {
    if (enCodigo[i]) return linea
    const numero = linea.match(MARCADOR_SOLO)
    const vineta = numero ? null : linea.match(VINETA_SOLA)
    if (!numero && !vineta) return linea
    if (vecinoEsLista(i, -1) || vecinoEsLista(i, 1)) return linea
    if (numero) return `${numero[1]}${numero[2]}\\${numero[3]}`
    const anterior = i > 0 ? lineas[i - 1] : ''
    if (vineta![2] === '-' && anterior.trim()) return linea
    return `${vineta![1]}\\${vineta![2]}`
  }).join('\n')
}
