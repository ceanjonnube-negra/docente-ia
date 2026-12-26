// lib/documentGen/textoPdf.ts
//
// Limpieza de texto para las fuentes estándar de pdf-lib (compartida por
// los generadores PDF). Movido sin cambios desde generarPdfServidor.ts.

import type { Color, PDFFont, PDFPage } from 'pdf-lib'

// Igual que en el motor anterior: los emoji del formato MODO DOCUMENTO
// (📋, 🎯, 📅...) no tienen glifo en las fuentes estándar — se quitan
// del texto visible antes de dibujar nada.
export function quitarEmoji(texto: string): string {
  return texto.replace(/\p{Extended_Pictographic}\uFE0F?/gu, '').replace(/\s{2,}/g, ' ').trim()
}

// Las fuentes estándar de pdf-lib codifican con WinAnsi (cp1252), que
// cubre todos los acentos y la ñ del español, pero no cualquier
// símbolo Unicode que el modelo pudiera colar (flechas, viñetas
// exóticas, etc.) — drawText lanzaría una excepción real ante un
// carácter no codificable. Se normalizan los signos tipográficos más
// comunes a su equivalente ASCII y se descarta cualquier otro carácter
// fuera de ASCII imprimible + Latin-1 (acentos/ñ/ü), en vez de arriesgar
// que una comilla rara tumbe la generación completa del documento.
export function sanearParaWinAnsi(texto: string): string {
  return texto
    .replace(/[‘’]/g, "'")
    .replace(/[“”]/g, '"')
    .replace(/[–—]/g, '-')
    .replace(/…/g, '...')
    .replace(/[^\x20-\x7E -ÿ]/g, '')
}

// --- Fidelidad de caracteres científicos y matemáticos ---
// sanearParaWinAnsi descarta lo que WinAnsi no codifica: los subíndices
// (CO₂ → CO), los superíndices (10⁻³ → 10) y los símbolos matemáticos
// (≤, π, √) desaparecían del PDF. Sin fuentes ni dependencias nuevas, cada
// carácter se dibuja con lo que ya ofrecen las fuentes estándar:
//   1. subíndices y superíndices Unicode: su carácter base, más pequeño y
//      desplazado bajo o sobre la línea (también ¹ ² ³, para que «10⁻³» y
//      «m²» se vean iguales);
//   2. lo que la fuente del texto codifica (acentos, ñ, ± × ÷ °…), tal cual;
//   3. letras griegas y símbolos matemáticos: la fuente estándar Symbol;
//   4. otras formas compatibles (ligaduras, letras con diacríticos fuera de
//      Latin-1): su descomposición Unicode, si es dibujable;
//   5. solo lo que ninguna fuente estándar tiene se omite, como antes.
// Genérico: ninguna regla por fórmula. Al copiar el texto del PDF, «CO₂» se
// lee «CO2».
export type PosicionTramo = 'normal' | 'sub' | 'super'
export type TramoPdf = { texto: string; simbolo: boolean; posicion: PosicionTramo }
export type FuentesTexto = { simbolo: PDFFont }

const SUPERINDICES = /[⁰¹²³⁴-⁹⁺⁻⁼⁽⁾ⁱⁿ]/u
const SUBINDICES = /[₀-ₜ]/u
const ESCALA_INDICE = 0.65
const DESPLAZAMIENTO: Record<PosicionTramo, number> = { normal: 0, sub: -0.18, super: 0.38 }

const juegos = new WeakMap<PDFFont, Set<number>>()
function juego(f: PDFFont): Set<number> {
  let j = juegos.get(f)
  if (!j) { j = new Set(f.getCharacterSet()); juegos.set(f, j) }
  return j
}

// Tramos consecutivos con la misma fuente y posición. El texto ya pasó por
// sanearParaWinAnsi sin su último filtro (comillas y guiones tipográficos a
// ASCII, como siempre).
export function tramosPdf(texto: string, base: PDFFont, f: FuentesTexto): TramoPdf[] {
  const enBase = juego(base), enSimbolo = juego(f.simbolo)
  const tramos: TramoPdf[] = []
  const agregar = (c: string, simbolo: boolean, posicion: PosicionTramo) => {
    const u = tramos[tramos.length - 1]
    if (u && u.simbolo === simbolo && u.posicion === posicion) u.texto += c
    else tramos.push({ texto: c, simbolo, posicion })
  }
  const clasificar = (c: string, posicion: PosicionTramo, profundidad: number): void => {
    const cp = c.codePointAt(0)!
    if (c === '\n' || c === '\t') return agregar(' ', false, posicion)
    if (posicion === 'normal' && (SUPERINDICES.test(c) || SUBINDICES.test(c))) {
      const b = c.normalize('NFKC')
      if (b !== c) { for (const x of b) clasificar(x, SUBINDICES.test(c) ? 'sub' : 'super', profundidad + 1); return }
    }
    if (enBase.has(cp)) return agregar(c, false, posicion)
    if (enSimbolo.has(cp)) return agregar(c, true, posicion)
    if (profundidad < 2) {
      const d = c.normalize('NFKD').replace(/\p{M}/gu, '')
      if (d && d !== c) { for (const x of d) clasificar(x, posicion, profundidad + 1); return }
    }
    // Sin glifo en ninguna fuente estándar: se omite.
  }
  for (const c of sanearTipografia(texto)) clasificar(c, 'normal', 0)
  return tramos
}

// Mismos reemplazos tipográficos de sanearParaWinAnsi, sin descartar nada.
function sanearTipografia(texto: string): string {
  return texto.replace(/[‘’]/g, "'").replace(/[“”]/g, '"').replace(/[–—]/g, '-').replace(/…/g, '...')
}

const fuenteDe = (t: TramoPdf, base: PDFFont, f: FuentesTexto) => (t.simbolo ? f.simbolo : base)
const tamanoDe = (t: TramoPdf, tam: number) => (t.posicion === 'normal' ? tam : tam * ESCALA_INDICE)

// Ancho del texto como lo dibuja dibujarTextoPdf. sinKerning: glifo por
// glifo (la medida de las planeaciones, ver pdfBase.ts).
export function anchoTextoPdf(texto: string, base: PDFFont, f: FuentesTexto, tam: number, opciones: { sinKerning?: boolean } = {}): number {
  return tramosPdf(texto, base, f).reduce((w, t) => {
    const fuente = fuenteDe(t, base, f), tt = tamanoDe(t, tam)
    return w + (opciones.sinKerning ? [...t.texto].reduce((a, ch) => a + fuente.widthOfTextAtSize(ch, tt), 0) : fuente.widthOfTextAtSize(t.texto, tt))
  }, 0)
}

export function dibujarTextoPdf(pagina: PDFPage, texto: string, o: { x: number; y: number; size: number; font: PDFFont; color: Color; fuentes: FuentesTexto; sinKerning?: boolean }): number {
  let x = o.x
  for (const t of tramosPdf(texto, o.font, o.fuentes)) {
    const fuente = fuenteDe(t, o.font, o.fuentes), tt = tamanoDe(t, o.size)
    pagina.drawText(t.texto, { x, y: o.y + DESPLAZAMIENTO[t.posicion] * o.size, size: tt, font: fuente, color: o.color })
    x += o.sinKerning ? [...t.texto].reduce((a, ch) => a + fuente.widthOfTextAtSize(ch, tt), 0) : fuente.widthOfTextAtSize(t.texto, tt)
  }
  return x - o.x
}
