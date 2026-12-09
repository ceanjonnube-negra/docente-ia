// lib/asistente/artefactoLectura.ts
//
// «Léemelo» (V1): qué artefacto se lee. Es el último que quedó en pantalla
// en la conversación activa — no documentoActivo, que es el destino de las
// ediciones y puede no coincidir con lo último mostrado. Las respuestas de
// conversación no cuentan: ya se leyeron completas al llegar. Solo lee los
// mensajes; nunca los modifica.

import type { TipoArtefactoLectura } from './deteccionFinTurno'
import { modoLecturaVoz, tipoArtefactoLectura } from './lecturaVoz'
import { contenidoDocumentoDe } from './persistencia'
import type { MensajeConversacion } from './tipos'

// texto vacío: el artefacto existe pero solo como archivo, sin su texto
// guardado (mensajes anteriores a contenidoDocumento).
export type ArtefactoParaLectura = { mensajeId: string; texto: string; tipo: TipoArtefactoLectura | null }

// tipo explícito («léeme el examen»): el último de ese tipo. «documento»
// es genérico: cualquier artefacto.
export function obtenerArtefactoParaLectura(mensajes: readonly MensajeConversacion[], tipo: TipoArtefactoLectura | null = null): ArtefactoParaLectura | null {
  for (let i = mensajes.length - 1; i >= 0; i--) {
    const m = mensajes[i]
    if (m.rol !== 'asistente') continue
    const archivos = m.archivos ?? (m.archivo ? [m.archivo] : [])
    const texto = contenidoDocumentoDe(m) ?? (modoLecturaVoz(m.texto, archivos) === 'breve' ? m.texto : null)
    if (!texto?.trim() && archivos.length === 0) continue
    const tipoDe = tipoArtefactoLectura(texto ?? '', archivos)
    if (tipo && tipo !== 'documento' && tipoDe !== tipo) continue
    return { mensajeId: m.id, texto: texto?.trim() ? texto : '', tipo: tipoDe }
  }
  return null
}
