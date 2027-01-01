// lib/planeacion/programacionServidor.ts
//
// El SERVIDOR es la única autoridad sobre las fechas efectivas de clase de una
// planeación. La IA puede explicar la programación, pero nunca sustituirla:
//   - escribirProgramacion: escribe en el borrador la sección de programación
//     y las fechas del resumen que guarda la aprobación, con lo que decidió
//     prepararContextoGeneracionPlaneacion (generación y ajustes);
//   - programacionParaAprobar: al aprobar (planeación nueva o ajuste), vuelve
//     a comprobar las fechas contra el calendario canónico. Si un calendario
//     confirmado las cubre y no se sostienen, las resuelve con él o las deja
//     pendientes de confirmación, y lo explica. Nunca toca versiones ya
//     aprobadas: solo el texto que se está por guardar.

import type { SupabaseClient } from '@supabase/supabase-js'
import { fechaLarga, sumarDiasISO } from '../calendario/calendarioCanonico'
import { cargarCalendarioCanonico } from '../calendario/calendarioServidor'
import { calcularFechasPlaneacion } from './calculoFechasHabiles'
import { ETIQUETA_INICIO_BLOQUE, type ResumenBorrador } from './extraerBorrador'
import type { ProgramacionServidor } from './generarBorrador'
import { ENCABEZADO_IDENTIDAD_VISIBLE } from './identidadCurricularVisibleBorrador'

export const ENCABEZADO_PROGRAMACION = '📅 PROGRAMACIÓN DE LAS SESIONES'
const PENDIENTE = 'pendiente de programación'

function seccionProgramacion(p: ProgramacionServidor): string {
  const lineas = [ENCABEZADO_PROGRAMACION]
  if (p.estado === 'pendiente' || p.diasEfectivos.length === 0) {
    lineas.push(`${p.totalDiasEfectivos} ${p.totalDiasEfectivos === 1 ? 'sesión numerada' : 'sesiones numeradas'}, sin fechas asignadas.`)
  } else {
    p.diasEfectivos.forEach((f, i) => lineas.push(`Día ${i + 1}: ${fechaLarga(f, true)}`))
  }
  if (p.estado === 'calendario') {
    lineas.push(p.procedencia === 'prueba'
      ? 'Fechas calculadas con un calendario escolar de PRUEBA (datos sintéticos, no oficiales).'
      : 'Fechas calculadas por la aplicación con el calendario escolar oficial confirmado.')
  }
  if (p.aviso) lineas.push(p.aviso)
  return lineas.join('\n')
}

// Quita una sección de programación previa (idempotente: el borrador ajustado
// o recalculado nunca acumula dos).
function sinSeccionPrevia(texto: string): string {
  const inicio = texto.indexOf(ENCABEZADO_PROGRAMACION)
  if (inicio === -1) return texto
  const fin = texto.indexOf('\n\n', inicio)
  return (texto.slice(0, inicio) + (fin === -1 ? '' : texto.slice(fin + 2))).replace(/\n{3,}/g, '\n\n')
}

export function escribirProgramacion(texto: string, p: ProgramacionServidor): string {
  let t = sinSeccionPrevia(texto)
  // Resumen que guarda la aprobación: las fechas del servidor, nunca las del modelo.
  const indice = t.indexOf(ETIQUETA_INICIO_BLOQUE)
  if (indice !== -1) {
    let bloque = t.slice(indice)
    const inicio = p.estado === 'pendiente' ? PENDIENTE : p.fechaInicio ?? PENDIENTE
    const fin = p.estado === 'pendiente' ? PENDIENTE : p.fechaFin ?? PENDIENTE
    bloque = bloque.replace(/^Fecha de inicio:.*$/m, () => `Fecha de inicio: ${inicio}`)
    bloque = bloque.replace(/^Fecha de fin:.*$/m, () => `Fecha de fin: ${fin}`)
    if (p.totalDiasEfectivos > 0) bloque = bloque.replace(/^Duración:.*$/m, () => `Duración: ${p.totalDiasEfectivos} días efectivos`)
    t = t.slice(0, indice) + bloque
  }
  // Punto determinista: antes de la sección curricular del servidor; si no
  // hay, antes del resumen; si tampoco (texto de una versión), al final.
  const seccion = seccionProgramacion(p)
  const ancla = [t.indexOf(ENCABEZADO_IDENTIDAD_VISIBLE), t.indexOf(ETIQUETA_INICIO_BLOQUE)].find((i) => i !== -1)
  if (ancla === undefined) return `${t.trimEnd()}\n\n${seccion}\n`
  return `${t.slice(0, ancla).trimEnd()}\n\n${seccion}\n\n${t.slice(ancla)}`
}

export type ProgramacionAprobada = {
  resumen: ResumenBorrador
  // Programación corregida por el servidor (null: las fechas se sostienen).
  correccion: ProgramacionServidor | null
  aviso: string | null
}

export async function programacionParaAprobar(sb: SupabaseClient, grupoId: string, resumen: ResumenBorrador): Promise<ProgramacionAprobada> {
  const sinCambio: ProgramacionAprobada = { resumen, correccion: null, aviso: null }
  if (!resumen.fechaInicio || !resumen.fechaFin) return sinCambio
  const { calendario } = await cargarCalendarioCanonico(sb, { grupoId, desde: resumen.fechaInicio, hasta: sumarDiasISO(resumen.fechaFin, 400) })
  // Sin un calendario confirmado que cubra las fechas, no hay contra qué
  // invalidarlas: son las del docente o las estimadas que ya se avisaron.
  if (!calendario.cubre(resumen.fechaInicio, resumen.fechaFin)) return sinCambio
  // Ventana: todo lo que la calculadora puede recorrer desde la fecha de inicio.
  const dias = calendario.diasNoLaborables(resumen.fechaInicio, sumarDiasISO(resumen.fechaFin > resumen.fechaInicio ? resumen.fechaFin : resumen.fechaInicio, 401))
  const enRango = calcularFechasPlaneacion({ fechaInicio: resumen.fechaInicio, fechaFin: resumen.fechaFin, diasNoLaborables: dias, fechaReferencia: resumen.fechaInicio })
  const extremosEfectivos = enRango.diasEfectivos[0] === resumen.fechaInicio && enRango.diasEfectivos[enRango.diasEfectivos.length - 1] === resumen.fechaFin
  const duracion = resumen.duracionDias ?? enRango.totalDiasEfectivos
  if (!enRango.conflicto && extremosEfectivos && enRango.totalDiasEfectivos === duracion) return sinCambio

  // No se sostienen: la misma duración desde el primer día efectivo a partir
  // de la fecha de inicio, si el calendario confirmado la cubre completa.
  const recalculo = duracion > 0 ? calcularFechasPlaneacion({ fechaInicio: resumen.fechaInicio, duracionDiasEfectivos: duracion, diasNoLaborables: dias, fechaReferencia: resumen.fechaInicio }) : null
  const resuelta = !!recalculo && !recalculo.conflicto && !!recalculo.fechaInicioResuelta && !!recalculo.fechaFinResuelta && calendario.cubre(recalculo.fechaInicioResuelta, recalculo.fechaFinResuelta)
  const procedencia = calendario.estadoDia(resumen.fechaInicio).cobertura?.procedencia.tipo ?? null
  if (resuelta) {
    const aviso = `Ajusté las fechas al calendario escolar confirmado: las del borrador incluían días sin clase o no coincidían con ${duracion} días efectivos, así que la planeación queda del ${fechaLarga(recalculo!.fechaInicioResuelta!)} al ${fechaLarga(recalculo!.fechaFinResuelta!)}.`
    return {
      resumen: { ...resumen, fechaInicio: recalculo!.fechaInicioResuelta, fechaFin: recalculo!.fechaFinResuelta, duracionDias: duracion },
      correccion: { estado: 'calendario', fechaInicio: recalculo!.fechaInicioResuelta, fechaFin: recalculo!.fechaFinResuelta, diasEfectivos: recalculo!.diasEfectivos, totalDiasEfectivos: duracion, procedencia, aviso: null },
      aviso,
    }
  }
  const aviso = 'Las fechas del borrador no se sostienen con el calendario escolar confirmado, así que guardé la planeación con sus sesiones numeradas y las fechas pendientes de confirmación.'
  return {
    resumen: { ...resumen, fechaInicio: null, fechaFin: null },
    correccion: { estado: 'pendiente', fechaInicio: null, fechaFin: null, diasEfectivos: [], totalDiasEfectivos: duracion, procedencia: null, aviso: 'Fechas pendientes de confirmación con el calendario escolar.' },
    aviso,
  }
}
