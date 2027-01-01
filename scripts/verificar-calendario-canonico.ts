// scripts/verificar-calendario-canonico.ts
//
// Calendario escolar canónico (lib/calendario/calendarioCanonico.ts) y
// autoridad del servidor sobre las fechas de una planeación
// (lib/planeacion/programacionServidor.ts y prepararContextoGeneracionPlaneacion).
// Sin red ni IA: datos sintéticos y un doble mínimo de Supabase.
//
//   npx tsx scripts/verificar-calendario-canonico.ts

import type { SupabaseClient } from '@supabase/supabase-js'
import { crearCalendarioCanonico, describirEvento, motivoSinClases, procedenciaAceptada, type AmbitoCalendario, type EventoCalendarioFila } from '../lib/calendario/calendarioCanonico'
import { calcularFechasPlaneacion } from '../lib/planeacion/calculoFechasHabiles'
import { escribirProgramacion, programacionParaAprobar, ENCABEZADO_PROGRAMACION } from '../lib/planeacion/programacionServidor'
import { prepararContextoGeneracionPlaneacion, type SolicitudGeneracionPlaneacion } from '../lib/planeacion/generarBorrador'
import { extraerResumenBorrador, ETIQUETA_INICIO_BLOQUE, type ResumenBorrador } from '../lib/planeacion/extraerBorrador'
import type { SesionContexto } from '../lib/sesionContexto'

let fallas = 0
let total = 0
function verificar(cond: boolean, nombre: string, detalle?: unknown) {
  total++
  if (cond) console.log(`  ✓ ${nombre}`)
  else { fallas++; console.log(`  ✗ ${nombre}${detalle !== undefined ? ` — ${JSON.stringify(detalle)}` : ''}`) }
}

const PRUEBA = { tipo: 'prueba_e2e', descripcion: 'Calendario sintético 2026-2027' } as const
const OFICIAL = { tipo: 'oficial', documento: 'ref:sep:calendario-2026-2027', url: 'https://www.gob.mx/sep/calendario' } as const
const AMBITO: AmbitoCalendario = { nivel: 'primaria', entidad: 'Sonora', entorno: 'no_production' }

let n = 0
function ev(fecha: string, tipo: string, titulo: string, extra: Partial<EventoCalendarioFila> = {}): EventoCalendarioFila {
  return { id: `ev-${++n}`, titulo, fecha, tipo, es_sep: true, user_id: null, procedencia: PRUEBA, ciclo: '2026-2027', audiencia: 'todos', ...extra }
}
// Calendario sintético completo del ciclo 2026-2027.
const CICLO = ev('2026-08-31', 'ciclo_escolar', 'Ciclo escolar 2026-2027', { fecha_fin: '2027-07-15' })
const BASE: EventoCalendarioFila[] = [
  CICLO,
  ev('2026-12-21', 'vacaciones', 'Vacaciones de invierno (personal)', { fecha_fin: '2027-01-06', audiencia: 'personal' }),
  ev('2026-12-21', 'vacaciones', 'Vacaciones de invierno (alumnos)', { fecha_fin: '2027-01-08', audiencia: 'alumnos' }),
  ev('2027-01-07', 'regreso_personal', 'Regreso del personal docente', { audiencia: 'personal' }),
  ev('2027-01-11', 'regreso_clases', 'Regreso a clases', { audiencia: 'alumnos' }),
  ev('2027-01-29', 'cte', 'Consejo Técnico Escolar', { audiencia: 'personal' }),
  ev('2027-02-01', 'festivo', 'Día de la Constitución'),
  ev('2027-03-15', 'evento_oficial', 'Feria de ciencias', { audiencia: 'alumnos' }),
]

function main1() {
  console.log('1. Interpretación canónica')
  const cal = crearCalendarioCanonico(BASE, AMBITO)
  verificar(cal.coberturas.length === 1 && cal.coberturas[0].inicio === '2026-08-31', '1a. La cobertura la declara el evento de ciclo escolar con procedencia')
  verificar(cal.estadoDia('2027-01-07').clases === false && cal.estadoDia('2027-01-08').clases === false, '1b. Regreso diferenciado: el 7 y 8 de enero el personal regresa, los alumnos siguen sin clases')
  verificar(cal.estadoDia('2027-01-11').clases === true, '1c. El día de regreso a clases NO se excluye (informativo, rango inclusivo)')
  verificar(cal.estadoDia('2027-01-06').motivo === 'vacaciones' && cal.estadoDia('2026-12-21').motivo === 'vacaciones', '1d. Rango inclusivo en sus dos extremos')
  verificar(cal.estadoDia('2027-01-29').clases === false && cal.estadoDia('2027-01-29').motivo === 'evento_sin_clases', '1e. CTE (aunque su audiencia sea el personal) deja sin clases a los alumnos')
  verificar(cal.estadoDia('2027-03-15').clases === true, '1f. Un evento informativo para alumnos NO suspende clases')
  verificar(cal.estadoDia('2027-01-02').motivo === 'vacaciones' && cal.estadoDia('2027-01-09').motivo === 'fin_de_semana', '1g. Fines de semana: dentro del rango cuentan como vacaciones; fuera, como fin de semana')
  const personalSolo = crearCalendarioCanonico([CICLO, ev('2027-02-08', 'vacaciones', 'Descanso del personal', { audiencia: 'personal', fecha_fin: '2027-02-09' })], AMBITO)
  verificar(personalSolo.estadoDia('2027-02-08').clases === true, '1h. Vacaciones solo del personal no quitan días de clase')
  const superpuestos = crearCalendarioCanonico([CICLO, ev('2027-04-01', 'vacaciones', 'Semana Santa', { fecha_fin: '2027-04-09' }), ev('2027-04-02', 'festivo', 'Viernes Santo'), ev('2027-04-05', 'cte', 'CTE')], AMBITO)
  const dias = superpuestos.diasNoLaborables('2027-04-01', '2027-04-09')
  verificar(dias.length === 9 && dias.every((d) => d.motivo === 'vacaciones') && new Set(dias.map((d) => d.fecha)).size === 9, '1i. Rangos superpuestos: un solo registro por día, con la prioridad canónica', dias.map((d) => d.motivo))
  verificar(motivoSinClases(ev('2027-01-01', 'Vacaciones', 'x')) === 'vacaciones' && motivoSinClases(ev('2027-01-01', 'reunión', 'x')) === null, '1j. Tipo por catálogo cerrado (normalizado); uno desconocido es informativo')
}

function main2() {
  console.log('2. Cobertura, ámbito y procedencia')
  const sinCobertura = crearCalendarioCanonico(BASE.filter((e) => e !== CICLO), AMBITO)
  verificar(sinCobertura.coberturas.length === 0 && sinCobertura.estadoDia('2027-02-02').clases === null, '2a. Eventos sueltos sin cobertura: no se afirma ningún día de clase')
  verificar(sinCobertura.diasNoLaborables('2027-02-02', '2027-02-03').every((d) => d.motivo === 'sin_calendario'), '2b. Fuera de cobertura los días son «sin calendario»')
  const enProduccion = crearCalendarioCanonico(BASE, { ...AMBITO, entorno: 'production' })
  verificar(enProduccion.coberturas.length === 0, '2c. Los datos de PRUEBA nunca se aceptan en Production')
  verificar(procedenciaAceptada(OFICIAL, 'production')?.tipo === 'oficial' && procedenciaAceptada({ tipo: 'oficial', documento: 'x', url: 'http://inseguro' }, 'production') === null, '2d. Procedencia oficial: documento y URL https')
  const mezcla = crearCalendarioCanonico([CICLO, ev('2026-08-31', 'ciclo_escolar', 'Ciclo oficial', { fecha_fin: '2027-07-15', procedencia: OFICIAL }), ev('2027-02-02', 'vacaciones', 'x', { procedencia: OFICIAL })], AMBITO)
  verificar(mezcla.estadoDia('2027-02-02').cobertura === null, '2e. Dos procedencias distintas sobre el mismo día: ambiguo, sin afirmar')
  const otroNivel = crearCalendarioCanonico([CICLO, ev('2027-02-03', 'suspension_labores', 'Solo secundaria', { nivel_educativo: 'secundaria' }), ev('2027-02-04', 'suspension_labores', 'Solo Jalisco', { entidad: 'Jalisco' }), ev('2027-02-05', 'suspension_labores', 'Sonora', { entidad: 'SONORA' })], AMBITO)
  verificar(otroNivel.estadoDia('2027-02-03').clases === true && otroNivel.estadoDia('2027-02-04').clases === true && otroNivel.estadoDia('2027-02-05').clases === false, '2f. Ámbito: nivel y entidad (normalizada) del grupo')
  const propio = crearCalendarioCanonico([CICLO, { titulo: 'Junta de padres', fecha: '2027-02-10', tipo: 'vacaciones', es_sep: false, user_id: 'docente-1' }], AMBITO)
  verificar(propio.estadoDia('2027-02-10').clases === true && propio.eventosDelPeriodo('2027-02-10', '2027-02-10').some((e) => !e.oficial), '2g. Una actividad propia se muestra pero nunca quita días de clase')
  const cambioCiclo = crearCalendarioCanonico(BASE, AMBITO)
  verificar(cambioCiclo.cubre('2027-07-12', '2027-07-15') && !cambioCiclo.cubre('2027-07-12', '2027-07-16') && cambioCiclo.estadoDia('2027-08-30').cobertura === null, '2h. Cambio de ciclo: lo que rebasa el fin del ciclo no está cubierto')
  const dosCiclos = crearCalendarioCanonico([...BASE, ev('2027-08-30', 'ciclo_escolar', 'Ciclo 2027-2028', { fecha_fin: '2028-07-14', ciclo: '2027-2028' }), ev('2027-09-16', 'festivo', 'Independencia', { ciclo: '2027-2028' }), ev('2027-09-16', 'festivo', 'Independencia (ciclo anterior mal etiquetado)', { ciclo: '2026-2027', fecha: '2027-09-15' })], AMBITO)
  verificar(dosCiclos.estadoDia('2027-09-16').clases === false && dosCiclos.estadoDia('2027-09-15').clases === true, '2i. Cada evento cuenta solo en la cobertura de su ciclo')
  const texto = describirEvento(cambioCiclo.eventosDelPeriodo('2026-12-21', '2026-12-21').find((e) => e.audiencia === 'alumnos')!)
  verificar(/del 21 de diciembre de 2026 al 8 de enero de 2027 \(alumnos\)/.test(texto) && /PRUEBA, no oficial/.test(texto), '2j. Consulta: rango legible, audiencia y procedencia de prueba', texto)
}

function main3() {
  console.log('3. Cálculo de fechas con el calendario canónico')
  const cal = crearCalendarioCanonico(BASE, AMBITO)
  const dias = cal.diasNoLaborables('2026-12-31', '2028-09-01')
  const r = calcularFechasPlaneacion({ duracionDiasEfectivos: 3, diasNoLaborables: dias, fechaReferencia: '2026-12-31' })
  verificar(r.diasEfectivos.join() === '2027-01-11,2027-01-12,2027-01-13', '3a. Pedida el 31 de diciembre: 11, 12 y 13 de enero (regreso de alumnos)', r.diasEfectivos)
  const r2 = calcularFechasPlaneacion({ duracionDiasEfectivos: 5, diasNoLaborables: dias, fechaReferencia: '2027-01-27' })
  verificar(r2.diasEfectivos.join() === '2027-01-27,2027-01-28,2027-02-02,2027-02-03,2027-02-04', '3b. CTE, fin de semana y festivo excluidos', r2.diasEfectivos)
  const r3 = calcularFechasPlaneacion({ duracionDiasEfectivos: 5, diasNoLaborables: dias, fechaReferencia: '2027-07-12' })
  verificar(r3.conflicto, '3c. Más allá del fin del ciclo sin cobertura: conflicto (no se inventan días)', r3.explicacion)
}

// --- doble mínimo de Supabase -------------------------------------------
type Fila = Record<string, unknown>
function dobleSupabase(tablas: Record<string, Fila[]>): SupabaseClient {
  const consulta = (tabla: string) => {
    let filas = [...(tablas[tabla] ?? [])]
    const q = {
      select: () => q,
      eq: (c: string, v: unknown) => { filas = filas.filter((f) => f[c] === v); return q },
      in: (c: string, v: unknown[]) => { filas = filas.filter((f) => v.includes(f[c])); return q },
      lte: (c: string, v: string) => { filas = filas.filter((f) => String(f[c]) <= v); return q },
      gte: (c: string, v: string) => { filas = filas.filter((f) => String(f[c]) >= v); return q },
      gt: (c: string, v: unknown) => { filas = filas.filter((f) => Number(f[c]) > Number(v)); return q },
      neq: (c: string, v: unknown) => { filas = filas.filter((f) => f[c] !== v); return q },
      is: (c: string, v: unknown) => { filas = filas.filter((f) => (f[c] ?? null) === v); return q },
      or: (cl: string) => {
        filas = filas.filter((f) => cl.split(',').some((x) => { const [c, op, v] = x.split('.'); return op === 'gte' ? f[c] != null && String(f[c]) >= v : op === 'eq' ? String(f[c]) === v : op === 'is' ? f[c] == null : false }))
        return q
      },
      order: () => q,
      limit: () => q,
      maybeSingle: async () => ({ data: filas[0] ?? null, error: null }),
      then: (ok: (r: { data: Fila[]; error: null }) => unknown) => Promise.resolve({ data: filas, error: null }).then(ok),
    }
    return q
  }
  return { from: consulta, rpc: async () => ({ data: {}, error: null }), auth: { getUser: async () => ({ data: { user: { id: 'docente-1' } }, error: null }) } } as unknown as SupabaseClient
}
const GRUPOS = { grupos: [{ id: 'grupo-1', nivel_educativo: 'primaria', institucion_id: 'inst-1' }], instituciones: [{ id: 'inst-1', estado: 'Sonora' }] }

function sesion(hoy: string): SesionContexto {
  return { docente_id: 'docente-1', institucion_id: 'inst-1', ciclo_escolar_id: null, grupo_activo_id: 'grupo-1', fecha_actual: hoy, alumnos_del_grupo_activo: [] } as SesionContexto
}
function solicitud(o: Partial<SolicitudGeneracionPlaneacion> = {}): SolicitudGeneracionPlaneacion {
  return { tema: 'fracciones', fechaInicio: null, fechaFin: null, duracionDias: 3, duracionSemanas: null, momentoRelativo: null, ...o }
}
const BORRADOR = (inicio: string, fin: string, duracion = 3) => `📋 PLANEACIÓN DIDÁCTICA\nProyecto Didáctico: La fonda\n\n📅 AJUSTE DE CALENDARIO\nProgramé la secuencia para el 7, 8 y 11 de enero.\n\n📅 DÍA 1: Inicio\nActividad.\n\n${ETIQUETA_INICIO_BLOQUE}\nNombre: La fonda\nFecha de inicio: ${inicio}\nFecha de fin: ${fin}\nDuración: ${duracion} días efectivos\nCampos formativos: Saberes y Pensamiento Científico\n`

async function main4() {
  console.log('4. El servidor decide la programación (generación y ajuste)')
  const conCalendario = dobleSupabase({ ...GRUPOS, calendario_eventos: BASE as unknown as Fila[] })
  const g = await prepararContextoGeneracionPlaneacion(conCalendario, sesion('2026-12-31'), solicitud())
  verificar(g.programacionServidor.estado === 'calendario' && g.programacionServidor.fechaInicio === '2027-01-11' && g.programacionServidor.fechaFin === '2027-01-13', '4a. Generación el 31 de diciembre: del 11 al 13 de enero', g.programacionServidor)
  verificar(g.paraPrompt.calendarioDePrueba === true && g.programacionServidor.procedencia === 'prueba', '4b. Se informa que el calendario es de PRUEBA')
  const texto = escribirProgramacion(BORRADOR('2027-01-07', '2027-01-11'), g.programacionServidor)
  const resumen = extraerResumenBorrador([{ role: 'assistant', content: texto }])
  verificar(resumen?.fechaInicio === '2027-01-11' && resumen?.fechaFin === '2027-01-13', '4c. El resumen que se guarda lleva las fechas del servidor, no las del modelo', resumen)
  verificar(texto.includes(`${ENCABEZADO_PROGRAMACION}\nDía 1: lunes 11 de enero de 2027`) && /PRUEBA/.test(texto), '4d. Sección de programación del servidor con cada día y su procedencia')
  verificar(escribirProgramacion(texto, g.programacionServidor) === texto, '4e. Escribir la programación es idempotente (una sola sección)')

  const sinCobertura = dobleSupabase({ ...GRUPOS, calendario_eventos: BASE.filter((e) => e !== CICLO) as unknown as Fila[] })
  const p = await prepararContextoGeneracionPlaneacion(sinCobertura, sesion('2026-12-31'), solicitud())
  verificar(p.programacionServidor.estado === 'pendiente' && p.programacionServidor.totalDiasEfectivos === 3 && /no hay un calendario escolar confirmado/.test(p.programacionServidor.aviso ?? ''), '4f. Calendario incompleto: 3 sesiones numeradas y fechas pendientes, con su motivo', p.programacionServidor)
  const tp = escribirProgramacion(BORRADOR('2027-01-07', '2027-01-11'), p.programacionServidor)
  verificar(extraerResumenBorrador([{ role: 'assistant', content: tp }])?.fechaInicio === null && tp.includes('3 sesiones numeradas'), '4g. Pendientes: el resumen queda «pendiente de programación»')

  const delDocente = await prepararContextoGeneracionPlaneacion(sinCobertura, sesion('2026-12-31'), solicitud({ fechaInicio: '2027-02-15', fechaFin: '2027-02-17', duracionDias: null }))
  verificar(delDocente.programacionServidor.estado === 'fechas_del_docente' && delDocente.programacionServidor.fechaInicio === '2027-02-15' && /estimadas/i.test(delDocente.programacionServidor.aviso ?? ''), '4h. Fechas del docente sin calendario confirmado: se respetan como estimadas')

  const finDeCiclo = await prepararContextoGeneracionPlaneacion(conCalendario, sesion('2027-07-12'), solicitud({ duracionDias: 5 }))
  verificar(finDeCiclo.programacionServidor.estado === 'pendiente' && /no cubre todo el periodo/.test(finDeCiclo.programacionServidor.aviso ?? ''), '4i. Cambio de ciclo sin el siguiente calendario: pendientes, explicando que no lo cubre', finDeCiclo.programacionServidor)

  // Ajuste de una planeación guardada con fechas que el calendario ya no sostiene.
  const ajuste = await prepararContextoGeneracionPlaneacion(conCalendario, sesion('2026-12-31'), solicitud({ duracionDias: null, heredado: { fechaInicio: '2027-01-07', fechaFin: '2027-01-11', duracionDias: 3, fechasDelDocente: true } }))
  verificar(ajuste.cambioProgramacion === 'fechas_sin_respaldo' && ajuste.programacionServidor.fechaInicio === '2027-01-11' && ajuste.programacionServidor.totalDiasEfectivos === 3, '4j. Ajuste: fechas heredadas inválidas se recalculan desde su inicio con la misma duración, y se avisa', ajuste.programacionServidor)
  const ajusteValido = await prepararContextoGeneracionPlaneacion(conCalendario, sesion('2026-12-31'), solicitud({ duracionDias: null, heredado: { fechaInicio: '2027-01-12', fechaFin: '2027-01-14', duracionDias: 3, fechasDelDocente: true } }))
  verificar(ajusteValido.cambioProgramacion === null && ajusteValido.programacionServidor.fechaInicio === '2027-01-12', '4k. Ajuste: fechas heredadas válidas se conservan')
  const ajusteSinCobertura = await prepararContextoGeneracionPlaneacion(sinCobertura, sesion('2026-12-31'), solicitud({ duracionDias: null, heredado: { fechaInicio: '2027-01-07', fechaFin: '2027-01-11', duracionDias: 3, fechasDelDocente: true } }))
  verificar(ajusteSinCobertura.programacionServidor.estado === 'fechas_del_docente' && ajusteSinCobertura.programacionServidor.fechaInicio === '2027-01-07', '4l. Sin calendario confirmado, una planeación guardada conserva sus fechas (estimadas): nada histórico se reescribe')
  const ajeno = await prepararContextoGeneracionPlaneacion(conCalendario, sesion('2026-12-31'), solicitud({ destino: { contexto: { nivel: 'secundaria', grado: 2 } as never, compatible: false } }))
  verificar(ajeno.programacionServidor.estado === 'pendiente', '4m. Destino de otro grado: nunca el calendario del grupo')
}

async function main5() {
  console.log('5. Aprobación: el servidor valida las fechas')
  const sb = dobleSupabase({ ...GRUPOS, calendario_eventos: BASE as unknown as Fila[] })
  const resumen = (inicio: string | null, fin: string | null, duracion = 3) => ({ ...(extraerResumenBorrador([{ role: 'assistant', content: BORRADOR('2027-01-12', '2027-01-14') }]) as ResumenBorrador), fechaInicio: inicio, fechaFin: fin, duracionDias: duracion })
  const valida = await programacionParaAprobar(sb, 'grupo-1', resumen('2027-01-12', '2027-01-14'))
  verificar(valida.correccion === null && valida.aviso === null, '5a. Fechas válidas: se guardan sin cambios')
  const invalida = await programacionParaAprobar(sb, 'grupo-1', resumen('2027-01-07', '2027-01-11'))
  verificar(invalida.resumen.fechaInicio === '2027-01-11' && invalida.resumen.fechaFin === '2027-01-13' && /Ajusté las fechas/.test(invalida.aviso ?? ''), '5b. El caso del 7 de enero: se resuelve con el calendario confirmado y se explica', invalida)
  const conTexto = escribirProgramacion('📋 PLANEACIÓN\n\n📅 DÍA 1: Inicio\nActividad.', invalida.correccion!)
  verificar(conTexto.endsWith('Día 3: miércoles 13 de enero de 2027\nFechas calculadas con un calendario escolar de PRUEBA (datos sintéticos, no oficiales).\n'), '5c. El texto definitivo de la versión lleva la programación corregida', conTexto.slice(-160))
  const fueraDeCiclo = await programacionParaAprobar(sb, 'grupo-1', resumen('2027-07-13', '2027-07-19', 5))
  verificar(fueraDeCiclo.correccion === null, '5d. Fechas fuera de toda cobertura: no hay contra qué invalidarlas (se conservan como se avisaron)')
  const imposible = await programacionParaAprobar(sb, 'grupo-1', resumen('2027-07-12', '2027-07-15', 5))
  verificar(imposible.resumen.fechaInicio === null && /pendientes de confirmación/.test(imposible.aviso ?? ''), '5e. Sin días suficientes en el ciclo confirmado: pendientes de confirmación, explicado', imposible)
  const pendiente = await programacionParaAprobar(sb, 'grupo-1', resumen(null, null))
  verificar(pendiente.correccion === null, '5f. Planeación con fechas pendientes: se conserva así')
}

async function main() {
  main1(); main2(); main3()
  await main4(); await main5()
  console.log(`\n${total - fallas}/${total} verificaciones correctas`)
  if (fallas) process.exit(1)
}
main().catch((e) => { console.error(e); process.exit(1) })
