// lib/calendario/calendarioCanonico.ts
//
// Interpretación ÚNICA del calendario escolar (pura, 0 I/O; también llega al
// cliente por la pantalla Calendario). La usan generación, ajuste y
// aprobación de planeaciones, las consultas del Chat IA y la pantalla.
//
// Conceptos distintos, cada uno como dato (nunca deducido del título):
//   - EFECTO: lo determina el TIPO existente del evento.
//       sin_actividades (vacaciones, festivo, suspensión): nadie trabaja;
//         sin clases salvo que el evento sea solo del personal.
//       sin_clases (CTE, consejo técnico): por definición los alumnos no
//         tienen clase, aunque el personal sí trabaje.
//       informativo (ciclo, inicio/fin, regresos, evento oficial genérico):
//         nunca quita un día de clase.
//   - AUDIENCIA: a quién se dirige ('todos' | 'alumnos' | 'personal'). Unas
//     vacaciones del personal no quitan clases; un evento informativo para
//     alumnos tampoco.
//   - ÁMBITO: nivel educativo y entidad federativa (null = toda la básica /
//     nacional); el del grupo sale de grupos.nivel_educativo e
//     instituciones.estado.
//   - RANGO: fecha y fecha_fin INCLUSIVAS (sin fecha_fin, un solo día).
//   - COBERTURA: un evento 'ciclo_escolar' con procedencia válida declara que
//     ese documento cubre el ciclo completo. Solo dentro de una cobertura un
//     día puede afirmarse como efectivo, y solo con los eventos de ESA misma
//     procedencia: unos cuantos eventos sueltos nunca prueban que el
//     calendario esté completo, y los datos de prueba nunca se mezclan con
//     los oficiales.
//   - PROCEDENCIA: 'oficial' (documento y URL) o 'prueba_e2e' (sintética,
//     solo fuera de Production; nunca se presenta como oficial).
// Las actividades propias del docente se muestran, pero nunca quitan días de
// clase por sí solas.

import type { DiaNoLaborable } from '../planeacion/calculoFechasHabiles'

export type Audiencia = 'todos' | 'alumnos' | 'personal'
export type ProcedenciaCalendario =
  | { tipo: 'oficial'; documento: string; url: string; titulo?: string }
  | { tipo: 'prueba_e2e'; descripcion: string }

export type EventoCalendarioFila = {
  id?: string
  titulo: string
  fecha: string
  fecha_fin?: string | null
  tipo: string | null
  descripcion?: string | null
  audiencia?: Audiencia | string | null
  nivel_educativo?: string | null
  entidad?: string | null
  ciclo?: string | null
  procedencia?: ProcedenciaCalendario | Record<string, unknown> | null
  es_sep: boolean
  user_id?: string | null
}

export type Entorno = 'production' | 'no_production'
export type AmbitoCalendario = { nivel: string | null; entidad: string | null; entorno: Entorno }

export type EfectoEvento = 'sin_actividades' | 'sin_clases' | 'informativo'
export type MotivoSinClases = Exclude<DiaNoLaborable['motivo'], 'sin_calendario'>

type DefinicionTipo = { efecto: EfectoEvento; motivo: MotivoSinClases | null; etiqueta: string }

const quitarAcentos = (t: string) => t.normalize('NFD').replace(/[̀-ͯ]/g, '')
const normalizarTipo = (t: string | null | undefined) => quitarAcentos((t ?? '').toLowerCase()).trim().replace(/[\s-]+/g, '_')
const normalizarEntidad = (t: string) => quitarAcentos(t.toLowerCase()).replace(/[^a-z]+/g, ' ').trim()

// Catálogo CERRADO de tipos: los mismos que ya produce la app
// (analisisCalendario.ts) y distingue la pantalla. Un tipo desconocido es
// informativo: nunca quita un día de clase.
const TIPOS: Record<string, DefinicionTipo> = {
  vacaciones: { efecto: 'sin_actividades', motivo: 'vacaciones', etiqueta: 'vacaciones' },
  festivo: { efecto: 'sin_actividades', motivo: 'dia_inhabil', etiqueta: 'día festivo' },
  dia_inhabil: { efecto: 'sin_actividades', motivo: 'dia_inhabil', etiqueta: 'día inhábil' },
  suspension_labores: { efecto: 'sin_actividades', motivo: 'suspension', etiqueta: 'suspensión de labores' },
  suspension: { efecto: 'sin_actividades', motivo: 'suspension', etiqueta: 'suspensión de labores' },
  cte: { efecto: 'sin_clases', motivo: 'evento_sin_clases', etiqueta: 'Consejo Técnico Escolar' },
  consejo_tecnico: { efecto: 'sin_clases', motivo: 'evento_sin_clases', etiqueta: 'Consejo Técnico Escolar' },
  ciclo_escolar: { efecto: 'informativo', motivo: null, etiqueta: 'ciclo escolar' },
  inicio_ciclo: { efecto: 'informativo', motivo: null, etiqueta: 'inicio de ciclo' },
  fin_ciclo: { efecto: 'informativo', motivo: null, etiqueta: 'fin de ciclo' },
  regreso_clases: { efecto: 'informativo', motivo: null, etiqueta: 'regreso a clases' },
  regreso_personal: { efecto: 'informativo', motivo: null, etiqueta: 'regreso del personal' },
  evento_oficial: { efecto: 'informativo', motivo: null, etiqueta: 'evento oficial' },
}
const TIPO_DESCONOCIDO: DefinicionTipo = { efecto: 'informativo', motivo: null, etiqueta: 'evento oficial' }

export function definicionDeTipo(tipo: string | null | undefined): DefinicionTipo {
  return TIPOS[normalizarTipo(tipo)] ?? TIPO_DESCONOCIDO
}

const audienciaDe = (e: EventoCalendarioFila): Audiencia => (e.audiencia === 'alumnos' || e.audiencia === 'personal' ? e.audiencia : 'todos')
const finDe = (e: EventoCalendarioFila) => (e.fecha_fin && e.fecha_fin >= e.fecha ? e.fecha_fin : e.fecha)
export const esOficialCompartido = (e: Pick<EventoCalendarioFila, 'es_sep' | 'user_id'>) => e.es_sep && !e.user_id

// Motivo por el que el evento deja a los alumnos sin clase (null: no lo hace).
export function motivoSinClases(e: EventoCalendarioFila): MotivoSinClases | null {
  const d = definicionDeTipo(e.tipo)
  if (d.efecto === 'sin_clases') return d.motivo
  if (d.efecto === 'sin_actividades' && audienciaDe(e) !== 'personal') return d.motivo
  return null
}

// Un evento de un nivel o una entidad concretos solo aplica a un grupo cuyo
// ámbito se conoce y coincide; uno sin ámbito aplica a toda la básica del país.
export function aplicaAlAmbito(e: EventoCalendarioFila, a: AmbitoCalendario): boolean {
  if (e.nivel_educativo && e.nivel_educativo !== a.nivel) return false
  if (e.entidad && (!a.entidad || normalizarEntidad(e.entidad) !== normalizarEntidad(a.entidad))) return false
  return true
}

export type ProcedenciaAceptada = { tipo: 'oficial' | 'prueba'; clave: string; titulo: string | null; url: string | null }

export function procedenciaAceptada(p: EventoCalendarioFila['procedencia'], entorno: Entorno): ProcedenciaAceptada | null {
  if (!p || typeof p !== 'object') return null
  const r = p as Record<string, unknown>
  if (r.tipo === 'oficial' && typeof r.documento === 'string' && r.documento && typeof r.url === 'string' && r.url.startsWith('https://')) {
    return { tipo: 'oficial', clave: `oficial:${r.documento}`, titulo: typeof r.titulo === 'string' ? r.titulo : null, url: r.url }
  }
  // Datos sintéticos: nunca en Production, nunca como oficiales.
  if (r.tipo === 'prueba_e2e' && typeof r.descripcion === 'string' && r.descripcion && entorno !== 'production') {
    return { tipo: 'prueba', clave: `prueba:${r.descripcion}`, titulo: r.descripcion, url: null }
  }
  return null
}

export type Cobertura = { inicio: string; fin: string; ciclo: string | null; procedencia: ProcedenciaAceptada }

export type MotivoDia = MotivoSinClases | 'fin_de_semana'
export type EstadoDia = {
  fecha: string
  // null: ningún calendario confirmado cubre el día (o lo cubren dos
  // procedencias distintas): no se puede afirmar si hay clase.
  cobertura: Cobertura | null
  clases: boolean | null
  motivo: MotivoDia | null
  // Eventos oficiales de la cobertura que tocan el día (también informativos).
  eventos: EventoCalendarioFila[]
}

// ---------------------------------------------------------------- fechas
const aFecha = (iso: string) => new Date(`${iso}T12:00:00Z`)
export function sumarDiasISO(iso: string, n: number): string {
  const d = aFecha(iso)
  d.setUTCDate(d.getUTCDate() + n)
  return d.toISOString().slice(0, 10)
}
const diaSemana = (iso: string) => aFecha(iso).getUTCDay()
export function fechaLarga(iso: string, conDia = false): string {
  return aFecha(iso)
    .toLocaleDateString('es-MX', { timeZone: 'UTC', day: 'numeric', month: 'long', year: 'numeric', ...(conDia ? { weekday: 'long' } : {}) })
    .replace(',', '')
}

const PRIORIDAD: MotivoSinClases[] = ['vacaciones', 'dia_inhabil', 'suspension', 'evento_sin_clases']

export type CalendarioCanonico = {
  coberturas: Cobertura[]
  estadoDia(fecha: string): EstadoDia
  // Todos los días del intervalo cubiertos por UNA misma cobertura.
  cubre(desde: string, hasta: string): boolean
  // Días sin clase (y, fuera de cobertura, 'sin_calendario') para la
  // calculadora de fechas; los fines de semana los excluye ella.
  diasNoLaborables(desde: string, hasta: string): DiaNoLaborable[]
  // Eventos que tocan el intervalo, para consultas y la pantalla: los
  // oficiales de las coberturas aplicables y los propios del docente.
  eventosDelPeriodo(desde: string, hasta: string): EventoCalendarioCanonico[]
  // Primer día después de las próximas vacaciones (desde una fecha), si un
  // calendario confirmado las cubre.
  despuesDeVacaciones(desde: string): string | null
}

export type EventoCalendarioCanonico = {
  id: string | null
  titulo: string
  fecha: string
  fechaFin: string
  tipo: string
  etiqueta: string
  efecto: EfectoEvento
  audiencia: Audiencia
  sinClases: boolean
  oficial: boolean
  // 'oficial' | 'prueba' para los eventos compartidos con cobertura;
  // null: propio del docente u oficial sin procedencia confirmada.
  procedencia: ProcedenciaAceptada['tipo'] | null
  descripcion: string | null
}

export function crearCalendarioCanonico(eventos: EventoCalendarioFila[], ambito: AmbitoCalendario): CalendarioCanonico {
  const oficiales = eventos.filter((e) => esOficialCompartido(e) && aplicaAlAmbito(e, ambito))
  const conProcedencia = oficiales
    .map((e) => ({ e, p: procedenciaAceptada(e.procedencia, ambito.entorno) }))
    .filter((x): x is { e: EventoCalendarioFila; p: ProcedenciaAceptada } => !!x.p)

  const coberturas: Cobertura[] = conProcedencia
    .filter(({ e }) => normalizarTipo(e.tipo) === 'ciclo_escolar' && !!e.fecha_fin && e.fecha_fin >= e.fecha)
    .map(({ e, p }) => ({ inicio: e.fecha, fin: e.fecha_fin!, ciclo: e.ciclo ?? null, procedencia: p }))
    .sort((a, b) => (a.inicio < b.inicio ? -1 : 1))

  const coberturaDe = (fecha: string): Cobertura | null => {
    const c = coberturas.filter((x) => x.inicio <= fecha && fecha <= x.fin)
    if (c.length === 0) return null
    // Dos documentos distintos sobre el mismo día: ambiguo, no se afirma nada.
    return c.every((x) => x.procedencia.clave === c[0].procedencia.clave) ? c[0] : null
  }
  const deLaCobertura = (c: Cobertura) => conProcedencia
    .filter(({ e, p }) => p.clave === c.procedencia.clave && (!e.ciclo || !c.ciclo || e.ciclo === c.ciclo))
    .map(({ e }) => e)

  function estadoDia(fecha: string): EstadoDia {
    const cobertura = coberturaDe(fecha)
    if (!cobertura) return { fecha, cobertura: null, clases: null, motivo: null, eventos: [] }
    const delDia = deLaCobertura(cobertura).filter((e) => e.fecha <= fecha && fecha <= finDe(e))
    const motivos = delDia.map(motivoSinClases).filter((m): m is MotivoSinClases => !!m)
    const motivo = PRIORIDAD.find((m) => motivos.includes(m)) ?? null
    const finDeSemana = diaSemana(fecha) === 0 || diaSemana(fecha) === 6
    return { fecha, cobertura, clases: !motivo && !finDeSemana, motivo: motivo ?? (finDeSemana ? 'fin_de_semana' : null), eventos: delDia }
  }

  function cubre(desde: string, hasta: string): boolean {
    const c = coberturaDe(desde)
    if (!c || hasta < desde) return false
    for (let f = desde; f <= hasta; f = sumarDiasISO(f, 1)) {
      const cf = coberturaDe(f)
      if (!cf || cf.procedencia.clave !== c.procedencia.clave) return false
    }
    return true
  }

  function diasNoLaborables(desde: string, hasta: string): DiaNoLaborable[] {
    const dias: DiaNoLaborable[] = []
    for (let f = desde; f <= hasta; f = sumarDiasISO(f, 1)) {
      const s = estadoDia(f)
      if (!s.cobertura) { dias.push({ fecha: f, motivo: 'sin_calendario', descripcion: 'sin calendario escolar confirmado' }); continue }
      if (s.motivo && s.motivo !== 'fin_de_semana') {
        const causa = s.eventos.find((e) => motivoSinClases(e) === s.motivo)
        dias.push({ fecha: f, motivo: s.motivo, descripcion: causa?.titulo })
      }
    }
    return dias
  }

  const canonico = (e: EventoCalendarioFila): EventoCalendarioCanonico => {
    const d = definicionDeTipo(e.tipo)
    const p = esOficialCompartido(e) ? procedenciaAceptada(e.procedencia, ambito.entorno) : null
    return {
      id: e.id ?? null, titulo: e.titulo, fecha: e.fecha, fechaFin: finDe(e), tipo: normalizarTipo(e.tipo) || 'evento_oficial',
      etiqueta: esOficialCompartido(e) ? d.etiqueta : 'actividad propia', efecto: esOficialCompartido(e) ? d.efecto : 'informativo',
      audiencia: audienciaDe(e), sinClases: esOficialCompartido(e) && !!p && !!motivoSinClases(e), oficial: esOficialCompartido(e),
      procedencia: p?.tipo ?? null, descripcion: e.descripcion ?? null,
    }
  }

  function eventosDelPeriodo(desde: string, hasta: string): EventoCalendarioCanonico[] {
    const toca = (e: EventoCalendarioFila) => e.fecha <= hasta && finDe(e) >= desde
    const deCoberturas = coberturas.flatMap((c) => deLaCobertura(c))
    const unicos = new Map<EventoCalendarioFila, true>()
    for (const e of deCoberturas) if (toca(e)) unicos.set(e, true)
    // Oficiales sin procedencia confirmada: se muestran (sin quitar días) para
    // que el docente vea que existen, rotulados como no confirmados.
    for (const e of oficiales) if (toca(e) && !procedenciaAceptada(e.procedencia, ambito.entorno)) unicos.set(e, true)
    for (const e of eventos) if (!esOficialCompartido(e) && toca(e)) unicos.set(e, true)
    return [...unicos.keys()].map(canonico).sort((a, b) => (a.fecha < b.fecha ? -1 : a.fecha > b.fecha ? 1 : 0))
  }

  function despuesDeVacaciones(desde: string): string | null {
    for (let f = desde, i = 0; i < 400; f = sumarDiasISO(f, 1), i++) {
      const s = estadoDia(f)
      if (!s.cobertura) return null
      if (s.motivo === 'vacaciones') {
        let g = f
        while (estadoDia(g).motivo === 'vacaciones' || estadoDia(g).motivo === 'fin_de_semana') g = sumarDiasISO(g, 1)
        return estadoDia(g).cobertura ? g : null
      }
    }
    return null
  }

  return { coberturas, estadoDia, cubre, diasNoLaborables, eventosDelPeriodo, despuesDeVacaciones }
}

// Texto de un evento para el docente (consultas del Chat IA).
export function describirEvento(e: EventoCalendarioCanonico): string {
  const cuando = e.fechaFin !== e.fecha ? `del ${fechaLarga(e.fecha)} al ${fechaLarga(e.fechaFin)}` : `el ${fechaLarga(e.fecha, true)}`
  const para = e.audiencia === 'alumnos' ? ' (alumnos)' : e.audiencia === 'personal' ? ' (personal docente)' : ''
  const efecto = !e.oficial ? 'actividad propia, no quita días de clase' : !e.procedencia ? 'oficial sin calendario confirmado' : e.sinClases ? 'sin clases' : 'no quita días de clase'
  const origen = e.procedencia === 'prueba' ? '; calendario de PRUEBA, no oficial' : ''
  return `${e.titulo}: ${cuando}${para} — ${e.etiqueta}, ${efecto}${origen}`
}

export const entornoActual = (env: Record<string, string | undefined> = process.env): Entorno =>
  (env.VERCEL_ENV ?? env.NEXT_PUBLIC_VERCEL_ENV) === 'production' ? 'production' : 'no_production'
