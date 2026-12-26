// lib/documentGen/unidadesDocumento.ts
//
// Unidades estructurales de un documento para paginar sin partirlas
// (compartido por Word y PDF): cada reactivo (enunciado, contexto, opciones,
// espacio de respuesta y su respuesta o explicación intercalada) y cada
// entrada de la clave del docente (respuesta y explicación). Lectura única
// del material: estructuraDe (lib/verificacion/reactivos.ts); sin reglas por
// tema ni por examen. Un documento sin reactivos no tiene unidades y se
// pagina como siempre.
//
// Criterio de paginación (cada generador lo aplica con su mecanismo):
//   - si la unidad no cabe en lo que resta de la página pero sí en una página
//     nueva, empieza en la página siguiente;
//   - si por sí sola supera una página, se divide donde haga falta (nunca se
//     desborda ni se deja una página casi vacía por ella).

import { estructuraDe } from '../verificacion/reactivos'

const TITULO = /^\s*(?:#{1,6}\s|[\p{Extended_Pictographic}])/u
const esTituloVisible = (l: string) => TITULO.test(l) || (/[A-ZÁÉÍÓÚÑ]{4}/.test(l) && l.trim() === l.trim().toUpperCase() && !/[?¿]/.test(l) && l.trim().length < 70)
const ENTRADA_CLAVE = /^\s*\d{1,2}\s*[.):—–-]\s*\S/

// Para cada renglón del texto (texto.split('\n')), el número de la unidad
// estructural a la que pertenece; null fuera de toda unidad (encabezado,
// títulos, instrucciones, puntaje…).
export function unidadesPorRenglon(texto: string): (number | null)[] {
  const renglones = texto.split('\n')
  const unidades: (number | null)[] = renglones.map(() => null)
  let estructura: ReturnType<typeof estructuraDe>
  try { estructura = estructuraDe(texto) } catch { return unidades }
  if (!estructura.reactivos.length) return unidades
  const inicios: number[] = []
  let p = 0
  for (const r of renglones) { inicios.push(p); p += r.length + 1 }
  const renglonDe = (indice: number) => { let i = 0; while (i + 1 < inicios.length && inicios[i + 1] <= indice) i++; return i }
  let siguiente = 0
  const marcar = (desde: number, hasta: number) => {
    const id = siguiente++
    for (let i = desde; i <= hasta && i < renglones.length; i++) {
      // Un título dentro del tramo (la sección que sigue) cierra la unidad.
      if (i > desde && renglones[i].trim() && esTituloVisible(renglones[i])) break
      unidades[i] = id
    }
  }
  for (const r of estructura.reactivos) marcar(renglonDe(r.inicio), renglonDe(Math.max(r.inicio, r.fin - 1)))
  // Entradas de la clave del docente: del número de la entrada a la siguiente.
  for (const s of estructura.secciones.filter((x) => x.tipo === 'claves')) {
    const desde = renglonDe(s.inicio), hasta = renglonDe(Math.max(s.inicio, s.fin - 1))
    let abierta: number | null = null
    for (let i = desde; i <= hasta; i++) {
      if (ENTRADA_CLAVE.test(renglones[i]) && unidades[i] === null) abierta = siguiente++
      else if (renglones[i].trim() && esTituloVisible(renglones[i])) abierta = null
      if (abierta !== null && unidades[i] === null) unidades[i] = abierta
    }
  }
  return unidades
}
