// lib/asistente/entradaChat.ts
//
// Campo de texto del Chat IA (varias líneas): qué hace Enter y qué texto se
// envía. Sin DOM, para que el comportamiento sea verificable.

// Enter envía salvo con Mayús, durante la composición de un acento o en una
// pantalla táctil (ahí Enter escribe una nueva línea y se envía con el botón).
export function enterEnvia(e: { key: string; shiftKey: boolean; componiendo: boolean; tactil: boolean; modoVoz: boolean }): boolean {
  return e.key === 'Enter' && !e.shiftKey && !e.componiendo && !e.tactil && !e.modoVoz
}

// Texto que se envía: el escrito o pegado, solo sin espacios en los extremos;
// los saltos de línea interiores se conservan hasta el servidor.
export const textoParaEnviar = (entrada: string): string => entrada.trim()

// Pantalla táctil (puntero grueso).
export const esTactil = (): boolean => typeof window !== 'undefined' && !!window.matchMedia?.('(pointer: coarse)').matches

// Altura según el contenido: una línea = la altura de siempre; más líneas
// crecen hasta el máximo del campo (max-h) con desplazamiento interno.
export function ajustarAltura(el: HTMLTextAreaElement | null, unaLinea: boolean): void {
  if (!el) return
  el.style.height = 'auto'
  if (!unaLinea && el.scrollHeight > el.clientHeight) el.style.height = `${el.scrollHeight}px`
}
