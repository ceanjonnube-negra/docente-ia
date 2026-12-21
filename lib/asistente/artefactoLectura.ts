// lib/asistente/artefactoLectura.ts
//
// «Léemelo» (V1): qué artefacto se lee. Es el último que quedó en pantalla
// en la conversación activa — no documentoActivo, que es el destino de las
// ediciones y puede no coincidir con lo último mostrado. Las respuestas de
// conversación no cuentan: ya se leyeron completas al llegar. Solo lee los
// mensajes; nunca los modifica.

import type { TipoArtefactoLectura } from './deteccionFinTurno'
import { modoLecturaVoz, textoParaLeerEnVoz, tipoArtefactoLectura } from './lecturaVoz'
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

// Resolvedor unificado de «Léemelo», «Léemelo de nuevo», «Vuelve a leerlo»:
// - referente explícito («léeme el examen», «léeme el documento»): el último
//   artefacto de ese tipo, como siempre;
// - genérico: el ÚLTIMO contenido válido del asistente en la conversación. Si
//   es un artefacto, el artefacto; si es una respuesta (datos, conversación),
//   la misma lectura que tuvo al llegar. Un documento anterior nunca desplaza
//   a una respuesta más reciente. Solo lee: nada se envía ni se guarda.
export function contenidoParaLectura(mensajes: readonly MensajeConversacion[], tipo: TipoArtefactoLectura | null = null): ArtefactoParaLectura | null {
  if (tipo) return obtenerArtefactoParaLectura(mensajes, tipo)
  for (let i = mensajes.length - 1; i >= 0; i--) {
    const m = mensajes[i]
    if (m.rol !== 'asistente' || m.errorTecnico) continue
    const archivos = m.archivos ?? (m.archivo ? [m.archivo] : [])
    const artefacto = obtenerArtefactoParaLectura([m], null)
    if (artefacto) return artefacto
    if (!m.texto.trim()) continue
    return { mensajeId: m.id, texto: textoParaLeerEnVoz(m.texto, archivos), tipo: null }
  }
  return null
}
