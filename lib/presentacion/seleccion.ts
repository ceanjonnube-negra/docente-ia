// lib/presentacion/seleccion.ts
//
// Selección de la representación visual que el ASISTENTE puede elaborar en un
// turno (MPI-1D). Sin IA y sin coste fuera de los turnos candidatos: solo un
// turno candidato recibe instrucciones visuales (en la parte dinámica del
// prompt, fuera de la caché).
//
// D1: solo solicitudes explícitas («mapa conceptual», «línea del tiempo»,
// «cuadro comparativo», «compara…»). El contrato admite otros motivos: una
// selección pedagógica automática futura se agrega aquí como un motivo más,
// sin cambiar el resto del flujo.

export type TipoVisualDelModelo = 'mapa_conceptual' | 'linea_tiempo' | 'comparacion'
export type MotivoVisual = 'explicito'
export type CandidatoVisual = { tipo: TipoVisualDelModelo; motivo: MotivoVisual }

const normal = (t: string) => t.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/\s+/g, ' ')
const PEDIDOS: [TipoVisualDelModelo, RegExp][] = [
  ['mapa_conceptual', /\bmapas? (?:conceptual(?:es)?|mental(?:es)?)\b|\borganizador(?:es)? grafico|\besquema de (?:conceptos|ideas)\b/],
  ['linea_tiempo', /\blineas? (?:del|de) tiempo\b|\blinea temporal\b|\bcronologia\b|\bsecuencia (?:historica|cronologica)\b/],
  ['comparacion', /\b(?:cuadro|tabla)s? comparativ[ao]s?\b|\bcompara(?:r|me|cion)?\b|\bdiferencias (?:entre|y semejanzas)\b|\bsemejanzas y diferencias\b|\bventajas y desventajas\b/],
]

export function representacionSolicitada(mensaje: string): CandidatoVisual | null {
  const n = normal(mensaje)
  for (const [tipo, patron] of PEDIDOS) if (patron.test(n)) return { tipo, motivo: 'explicito' }
  return null
}

// Turno candidato: hay un pedido explícito y el turno es una respuesta
// conversacional (no un documento, una edición, una planeación ni una imagen).
export function candidatoVisualDelTurno(mensaje: string, excluido: boolean): CandidatoVisual | null {
  return excluido ? null : representacionSolicitada(mensaje)
}
