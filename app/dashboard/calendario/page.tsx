'use client'

import { useState, useEffect, useRef } from 'react'
import { useRouter } from 'next/navigation'
import { createClient } from '@supabase/supabase-js'
import { formatearFecha, obtenerFechaHora, obtenerZonaHorariaDispositivo } from '@/lib/tiempo/TimeService'
import { useAsistente } from '@/lib/asistente/hooks'
import { definicionDeTipo, esOficialCompartido, procedenciaAceptada, entornoActual, type ProcedenciaCalendario } from '@/lib/calendario/calendarioCanonico'

// Perfeccionamiento visual/interactivo del Calendario — RFC-CALENDAR-001,
// etapa 1. Usa EXCLUSIVAMENTE la tabla calendario_eventos ya existente
// (id, user_id, titulo, fecha, tipo, color, descripcion, es_sep) — no se
// agregó ninguna columna ni tabla nueva. El Chat IA sigue en modo
// SOLO LECTURA sobre este mismo calendario (ver calendarioProximo() en
// lib/motorContexto.ts, ya existente, sin cambios) — crear/editar/
// eliminar eventos por chat, recordatorios, documentos adjuntos y
// repetición quedan para una etapa 2 que sí amplía la base de datos.
//
// La única escritura NUEVA que se agregó aquí es Editar/Eliminar de una
// actividad propia (es_sep=false) — reutiliza la misma tabla que ya
// recibía INSERT, ahora también UPDATE/DELETE; no es una tabla nueva.

const supabase = createClient(process.env.NEXT_PUBLIC_SUPABASE_URL!, process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!)
const MESES = ['Enero', 'Febrero', 'Marzo', 'Abril', 'Mayo', 'Junio', 'Julio', 'Agosto', 'Septiembre', 'Octubre', 'Noviembre', 'Diciembre']
const DIAS = ['D', 'L', 'M', 'M', 'J', 'V', 'S']

type Evento = { id: string; titulo: string; fecha: string; fecha_fin?: string | null; tipo: string; color: string; descripcion: string; es_sep: boolean; user_id: string | null; audiencia?: string | null; procedencia?: ProcedenciaCalendario | null }
// Entorno para la procedencia (los datos de prueba nunca se presentan como oficiales).
const ENTORNO = entornoActual({ NEXT_PUBLIC_VERCEL_ENV: process.env.NEXT_PUBLIC_VERCEL_ENV })
type FormActividad = { titulo: string; fecha: string; descripcion: string }
const FORM_VACIO: FormActividad = { titulo: '', fecha: '', descripcion: '' }

// Categoría legible + ícono con la interpretación CANÓNICA del tipo
// (lib/calendario/calendarioCanonico.ts), la misma del Chat IA y de las
// planeaciones. Coincide con la paleta que ya usaba el calendario.
const ICONOS: Record<string, string> = {
  vacaciones: '🏖️', 'día festivo': '🎉', 'día inhábil': '🎉', 'suspensión de labores': '⛔', 'Consejo Técnico Escolar': '📚',
  'ciclo escolar': '🎓', 'inicio de ciclo': '🎓', 'fin de ciclo': '🎓', 'regreso a clases': '🎒', 'regreso del personal': '🧑‍🏫',
}
function categoriaDe(e: Pick<Evento, 'tipo' | 'es_sep' | 'user_id'>): { etiqueta: string; icono: string } {
  if (!esOficialCompartido(e)) return { etiqueta: 'Actividad propia', icono: '👤' }
  const { etiqueta } = definicionDeTipo(e.tipo)
  const legible = etiqueta.charAt(0).toUpperCase() + etiqueta.slice(1)
  return { etiqueta: legible, icono: ICONOS[etiqueta] ?? '📌' }
}
// Rango inclusivo del evento (sin fecha_fin, un solo día).
const finDeEvento = (e: Evento) => (e.fecha_fin && e.fecha_fin >= e.fecha ? e.fecha_fin.slice(0, 10) : e.fecha.slice(0, 10))

// Deslizar hacia abajo para cerrar cualquiera de las hojas inferiores
// (formulario, lista de actividades, tarjeta de detalle) — igual que
// un Bottom Sheet de iPhone. Un solo hook, tres usos abajo: nunca se
// duplica la lógica de arrastre entre los 3 modales.
function useArrastreCerrar(cerrar: () => void) {
  const [arrastreY, setArrastreY] = useState(0)
  const inicioRef = useRef<number | null>(null)
  const iniciar = (e: React.PointerEvent) => { inicioRef.current = e.clientY }
  const mover = (e: React.PointerEvent) => {
    if (inicioRef.current === null) return
    const delta = e.clientY - inicioRef.current
    if (delta > 0) setArrastreY(delta)
  }
  const terminar = () => {
    if (arrastreY > 80) cerrar()
    setArrastreY(0)
    inicioRef.current = null
  }
  return { arrastreY, onPointerDown: iniciar, onPointerMove: mover, onPointerUp: terminar, onPointerCancel: terminar }
}

export default function CalendarioPage() {
  const router = useRouter()
  // Las consultas esperan a confirmar la sesión (mismo patrón que Lista e
  // Inicio): sin sesión se va a /login en vez de consultar como anónimo
  // y mostrar un error de conexión que no lo es. getUser() renueva un
  // token vencido si el refresh sigue siendo válido.
  const [sesionConfirmada, setSesionConfirmada] = useState(false)
  const hoy = new Date()
  const [mes, setMes] = useState(hoy.getMonth())
  const [anio, setAnio] = useState(hoy.getFullYear())
  const [eventos, setEventos] = useState<Evento[]>([])
  const [cargando, setCargando] = useState(true)
  const [transicion, setTransicion] = useState(false)

  // Ventana amplia (ciclo escolar completo) solo para poblar filtros y
  // búsqueda con categorías/eventos reales, sin importar el mes que se
  // esté viendo — la grilla del mes sigue usando `eventos` (arriba),
  // sin cambios de comportamiento.
  const [eventosCiclo, setEventosCiclo] = useState<Evento[]>([])

  const [eventoSel, setEventoSel] = useState<Evento | null>(null)
  // Día tocado en la grilla — resalta la celda y controla el pequeño
  // menú contextual de un día CON eventos (ver RFC de rediseño del
  // flujo de interacción). Solo un número de día (1-31) del mes que se
  // está viendo; no es un Evento. Como es un solo valor (no un Set),
  // nunca puede haber más de un día seleccionado a la vez.
  const [diaSeleccionado, setDiaSeleccionado] = useState<number | null>(null)
  // Modal "Ver actividades" de un día con eventos — lista todas las
  // actividades de ESE día (antes solo se abría la primera). Tocar una
  // fila reutiliza la misma tarjeta de detalle de siempre (eventoSel).
  const [diaListaAbierta, setDiaListaAbierta] = useState<number | null>(null)
  const [mostrarForm, setMostrarForm] = useState(false)
  const [actividadEditando, setActividadEditando] = useState<Evento | null>(null)
  const [nuevo, setNuevo] = useState<FormActividad>(FORM_VACIO)
  const [confirmandoEliminar, setConfirmandoEliminar] = useState(false)
  // Errores visibles: uno para la carga del mes y otro para la última
  // operación del formulario o de la tarjeta de detalle (solo una de las
  // dos hojas está abierta a la vez).
  const [errorCarga, setErrorCarga] = useState('')
  const [errorAccion, setErrorAccion] = useState('')

  const [busquedaAbierta, setBusquedaAbierta] = useState(false)
  const [busqueda, setBusqueda] = useState('')
  const [filtrosAbiertos, setFiltrosAbiertos] = useState(false)
  const [categoriasInactivas, setCategoriasInactivas] = useState<Set<string>>(new Set())

  const touchInicioX = useRef<number | null>(null)

  // Calendario es un módulo independiente — nunca debe mostrarse con el
  // Chat IA abierto encima, sin importar cómo se llegó aquí (ver
  // ARQUITECTURA DE NAVEGACIÓN DEL CHAT IA). cerrarPanel() solo afecta
  // la visibilidad del panel, nunca la conversación guardada.
  const asistente = useAsistente()
  useEffect(() => {
    asistente.cerrarPanel()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  const cargarEventos = async () => {
    setCargando(true)
    // Último día real del mes (28–31), con fecha local sin pasar por UTC:
    // un "-31" fijo es una fecha inválida en meses de 30 días y en
    // febrero, y PostgREST rechaza toda la consulta (22008).
    const ultimoDia = new Date(anio, mes + 1, 0).getDate()
    const ini = `${anio}-${String(mes + 1).padStart(2, '0')}-01`
    const fin = `${anio}-${String(mes + 1).padStart(2, '0')}-${String(ultimoDia).padStart(2, '0')}`
    // Un rango que empezó antes del mes también lo toca (fechas inclusivas).
    const { data, error } = await supabase.from('calendario_eventos').select('*').lte('fecha', fin).or(`fecha.gte.${ini},fecha_fin.gte.${ini}`)
    // Si la consulta falla no se dejan en pantalla los eventos de otro mes.
    if (error || !data) {
      setEventos([])
      setErrorCarga('No pudimos cargar los eventos de este mes. Revisa tu conexión e intenta de nuevo.')
    } else {
      setEventos(data)
      setErrorCarga('')
    }
    setCargando(false)
  }

  // Mismo patrón de consulta que cargarEventos(), solo con un rango más
  // amplio (el ciclo escolar completo, mismo cálculo que ya usa
  // lib/tiempo/TimeService.ts en el resto de la app) — para que
  // búsqueda y filtros conozcan categorías/eventos que no están en el
  // mes que se está viendo ahora mismo.
  const cargarCiclo = async () => {
    const { anio: anioBase, mes: mesBase } = obtenerFechaHora(obtenerZonaHorariaDispositivo())
    const inicioCiclo = mesBase >= 8 ? anioBase : anioBase - 1
    const ini = `${inicioCiclo}-08-01`
    const fin = `${inicioCiclo + 1}-07-31`
    const { data } = await supabase.from('calendario_eventos').select('*').lte('fecha', fin).or(`fecha.gte.${ini},fecha_fin.gte.${ini}`)
    if (data) setEventosCiclo(data)
  }

  useEffect(() => {
    const verificarSesion = async () => {
      const { data: { user } } = await supabase.auth.getUser()
      if (!user) { router.push('/login'); return }
      setSesionConfirmada(true)
    }
    verificarSesion()
  }, [router])
  // eslint-disable-next-line react-hooks/exhaustive-deps, react-hooks/set-state-in-effect -- sincroniza con Supabase (sistema externo) al cambiar de mes, no con estado derivado de props.
  useEffect(() => { if (sesionConfirmada) cargarEventos() }, [mes, anio, sesionConfirmada])
  // eslint-disable-next-line react-hooks/set-state-in-effect -- sincroniza con Supabase (sistema externo) una sola vez, al confirmar la sesión.
  useEffect(() => { if (sesionConfirmada) cargarCiclo() }, [sesionConfirmada])

  const diasEnMes = new Date(anio, mes + 1, 0).getDate()
  const primerDia = new Date(anio, mes, 1).getDay()
  // Filas reales de la grilla (incluida la última, aunque no esté
  // completa) — se usa para decidir si el menú contextual de un día
  // en la última fila debe abrirse hacia ARRIBA en vez de hacia abajo,
  // para que nunca quede cortado por el borde de la tarjeta.
  const totalFilas = Math.ceil((primerDia + diasEnMes) / 7)
  const evsDia = (d: number) => {
    const f = `${anio}-${String(mes + 1).padStart(2, '0')}-${String(d).padStart(2, '0')}`
    return eventos.filter(e => e.fecha.slice(0, 10) <= f && f <= finDeEvento(e) && !categoriasInactivas.has(categoriaDe(e).etiqueta))
  }

  const cambiarMes = (delta: number) => {
    setTransicion(true)
    setDiaSeleccionado(null)
    setDiaListaAbierta(null)
    if (mes + delta < 0) { setMes(11); setAnio(a => a - 1) }
    else if (mes + delta > 11) { setMes(0); setAnio(a => a + 1) }
    else setMes(m => m + delta)
    setTimeout(() => setTransicion(false), 180)
  }
  const irAHoy = () => { setDiaSeleccionado(null); setDiaListaAbierta(null); setMes(hoy.getMonth()); setAnio(hoy.getFullYear()) }
  const viendoMesActual = mes === hoy.getMonth() && anio === hoy.getFullYear()

  const fechaDeSeleccion = (d: number) => `${anio}-${String(mes + 1).padStart(2, '0')}-${String(d).padStart(2, '0')}`

  // Mismo formulario de siempre (mostrarForm/nuevo/agregar), solo que
  // ahora nace con la fecha del día que el docente ya tocó, en vez de
  // vacía — un paso menos que escribirla a mano. La fecha llega FIJA
  // (ver el formulario más abajo: ya no es un <input type="date">
  // editable) porque siempre proviene de un día ya seleccionado en el
  // calendario.
  const abrirFormularioConFecha = (fecha: string) => {
    setActividadEditando(null)
    setNuevo({ ...FORM_VACIO, fecha })
    setErrorAccion('')
    setMostrarForm(true)
  }

  // Rediseño del flujo de interacción del calendario — toda la lógica
  // de guardado/lectura/sincronización de abajo (agregar,
  // actualizarActividad, eliminarActividad, cargarEventos, cargarCiclo)
  // sigue exactamente igual; esto solo decide CÓMO se llega a ella:
  //
  // CASO 1 — día sin eventos: directo al formulario, sin menú
  // intermedio ni segundo toque.
  // CASO 2 — día con eventos: solo alterna el menú contextual pequeño
  // (Ver actividades / Agregar otra actividad), anclado a la celda.
  const tocarDia = (d: number) => {
    const evs = evsDia(d)
    if (evs.length === 0) {
      setDiaSeleccionado(d)
      abrirFormularioConFecha(fechaDeSeleccion(d))
      return
    }
    setDiaSeleccionado(prev => (prev === d ? null : d))
  }
  const cerrarSeleccionDia = () => setDiaSeleccionado(null)

  // CASO 3 — "Ver actividades": lista TODAS las actividades del día
  // (antes solo se abría la primera). Tocar una fila reutiliza la
  // misma tarjeta de detalle de siempre (eventoSel, con Editar/
  // Eliminar ya existentes) — no se implementa edición/eliminación
  // nueva aquí, solo la lista para llegar a lo que ya existe.
  const verActividadesDelDia = (d: number) => {
    setDiaListaAbierta(d)
  }
  const cerrarListaDia = () => {
    setDiaListaAbierta(null)
    setDiaSeleccionado(null)
  }
  const abrirDetalleDesdeLista = (e: Evento) => {
    setEventoSel(e)
    setDiaListaAbierta(null)
  }

  const onTouchStart = (e: React.TouchEvent) => { touchInicioX.current = e.touches[0].clientX }
  const onTouchEnd = (e: React.TouchEvent) => {
    if (touchInicioX.current === null) return
    const delta = e.changedTouches[0].clientX - touchInicioX.current
    if (Math.abs(delta) > 55) cambiarMes(delta > 0 ? -1 : 1)
    touchInicioX.current = null
  }

  const agregar = async () => {
    const { data: { user } } = await supabase.auth.getUser()
    if (!nuevo.titulo || !nuevo.fecha) return
    if (!user) { setErrorAccion('Tu sesión no está activa. Inicia sesión de nuevo para guardar la actividad.'); return }
    setErrorAccion('')
    // Rosa (#ec4899), no morado — el morado (#8b5cf6) ya lo usa el
    // análisis de calendario por IA para "evento_oficial"/"consejo
    // técnico" (ver lib/calendario/analisisCalendario.ts); con el mismo
    // color, un punto de actividad propia y uno de un evento oficial
    // en el mismo día eran indistinguibles a simple vista.
    const { error } = await supabase.from('calendario_eventos').insert({ user_id: user.id, titulo: nuevo.titulo, fecha: nuevo.fecha, tipo: 'actividad', color: '#ec4899', descripcion: nuevo.descripcion, es_sep: false })
    // Ante un error el formulario sigue abierto con lo capturado.
    if (error) { setErrorAccion('No pudimos guardar la actividad. Revisa tu conexión e intenta de nuevo.'); return }
    cerrarFormulario()
    cargarEventos()
    cargarCiclo()
  }

  // Único par de operaciones nuevas de escritura de esta etapa — misma
  // tabla, mismos campos, solo UPDATE/DELETE en vez de únicamente
  // INSERT. Nunca toca eventos oficiales (es_sep=true): el botón de
  // Editar/Eliminar solo aparece para actividades propias (ver tarjeta
  // de detalle).
  const actualizarActividad = async () => {
    if (!actividadEditando || !nuevo.titulo || !nuevo.fecha) return
    setErrorAccion('')
    // .select('id') devuelve las filas realmente modificadas: RLS descarta
    // sin error una fila que no se puede editar, y eso no es un éxito.
    const { data, error } = await supabase.from('calendario_eventos')
      .update({ titulo: nuevo.titulo, fecha: nuevo.fecha, descripcion: nuevo.descripcion })
      .eq('id', actividadEditando.id)
      .select('id')
    if (error || data?.length !== 1) { setErrorAccion('No pudimos guardar los cambios. Revisa tu conexión e intenta de nuevo.'); return }
    cerrarFormulario()
    cargarEventos()
    cargarCiclo()
  }

  const eliminarActividad = async () => {
    if (!eventoSel) return
    setErrorAccion('')
    const { error } = await supabase.from('calendario_eventos').delete().eq('id', eventoSel.id)
    if (error) { setErrorAccion('No pudimos eliminar la actividad. Revisa tu conexión e intenta de nuevo.'); setConfirmandoEliminar(false); return }
    setEventoSel(null)
    setConfirmandoEliminar(false)
    cargarEventos()
    cargarCiclo()
  }

  const abrirEdicion = (e: Evento) => {
    setActividadEditando(e)
    setNuevo({ titulo: e.titulo, fecha: e.fecha.slice(0, 10), descripcion: e.descripcion || '' })
    setEventoSel(null)
    setErrorAccion('')
    setMostrarForm(true)
  }
  const cerrarFormulario = () => {
    setMostrarForm(false)
    setActividadEditando(null)
    setNuevo(FORM_VACIO)
    setDiaSeleccionado(null)
    setErrorAccion('')
  }
  const cerrarDetalle = () => {
    setEventoSel(null)
    setConfirmandoEliminar(false)
    setErrorAccion('')
  }

  // Un hook por hoja inferior — mismo componente/lógica de arrastre
  // reutilizada 3 veces (ver useArrastreCerrar arriba).
  const arrastreForm = useArrastreCerrar(cerrarFormulario)
  const arrastreLista = useArrastreCerrar(cerrarListaDia)
  const arrastreDetalle = useArrastreCerrar(cerrarDetalle)

  // Categorías reales, derivadas del ciclo completo (no solo del mes
  // visible) — nunca una lista fija adivinada, siempre lo que de
  // verdad hay en calendario_eventos.
  const categoriasDisponibles = Array.from(
    new Map(eventosCiclo.map(e => { const c = categoriaDe(e); return [c.etiqueta, { ...c, color: e.color }] })).values()
  )
  const toggleCategoria = (etiqueta: string) => {
    setCategoriasInactivas(prev => {
      const copia = new Set(prev)
      if (copia.has(etiqueta)) copia.delete(etiqueta); else copia.add(etiqueta)
      return copia
    })
  }

  const resultadosBusqueda = busqueda.trim().length > 0
    ? eventosCiclo
        .filter(e => `${e.titulo} ${e.descripcion} ${categoriaDe(e).etiqueta}`.toLowerCase().includes(busqueda.trim().toLowerCase()))
        .sort((a, b) => a.fecha.localeCompare(b.fecha))
        .slice(0, 20)
    : []

  const irAEvento = (e: Evento) => {
    // Año y mes directo del texto 'AAAA-MM-DD': new Date() lo leería como
    // UTC y, al oeste de UTC (México), el día 1 caería en el mes anterior.
    const [anioEvento, mesEvento] = e.fecha.split('-').map(Number)
    setMes(mesEvento - 1)
    setAnio(anioEvento)
    setEventoSel(e)
    setBusqueda('')
    setBusquedaAbierta(false)
  }

  const eventosDelMesFiltrados = eventos
    .filter(e => !categoriasInactivas.has(categoriaDe(e).etiqueta))
    .sort((a, b) => a.fecha.localeCompare(b.fecha))

  // Un solo lugar que decide "¿hay un menú contextual de día abierto
  // ahora mismo?" — lo usan tanto la capa transparente de cierre como
  // el botón flotante "Hoy", para que nunca se estorben entre sí (ver
  // más abajo): mientras el menú está abierto, "Hoy" se oculta.
  const menuContextualAbierto = diaSeleccionado !== null && evsDia(diaSeleccionado).length > 0

  return (
    <div className="min-h-screen bg-gray-50 pb-28">
      <div className="max-w-4xl mx-auto p-4">
        {/* Encabezado */}
        <div className="flex items-center justify-between gap-3 mb-5">
          <div className="flex items-center gap-3">
            <a href="/dashboard" className="text-gray-400 text-xl hover:text-gray-600 transition-colors">←</a>
            <div>
              <h1 className="text-xl font-black text-gray-900">📅 Calendario Escolar</h1>
              <p className="text-xs text-gray-400">{obtenerFechaHora(obtenerZonaHorariaDispositivo()).cicloEscolar}</p>
            </div>
          </div>
          <div className="flex items-center gap-2">
            <button
              onClick={() => { setBusquedaAbierta(v => !v); setFiltrosAbiertos(false) }}
              aria-label="Buscar"
              className={`w-10 h-10 rounded-full flex items-center justify-center text-lg transition-colors ${busquedaAbierta ? 'bg-purple-600 text-white' : 'bg-white text-gray-500 shadow-sm hover:bg-gray-100'}`}
            >🔍</button>
            <button
              onClick={() => { setFiltrosAbiertos(v => !v); setBusquedaAbierta(false) }}
              aria-label="Filtros"
              className={`w-10 h-10 rounded-full flex items-center justify-center text-lg transition-colors relative ${filtrosAbiertos ? 'bg-purple-600 text-white' : 'bg-white text-gray-500 shadow-sm hover:bg-gray-100'}`}
            >
              🎚️
              {categoriasInactivas.size > 0 && <span className="absolute -top-0.5 -right-0.5 w-3 h-3 bg-red-500 rounded-full border-2 border-gray-50" />}
            </button>
          </div>
        </div>

        {/* Pregúntale al Chat IA — integración visual, siempre de solo
            lectura (ver calendarioProximo en lib/motorContexto.ts). */}
        <button
          onClick={() => asistente.abrirPanel()}
          className="w-full mb-4 flex items-center gap-2.5 bg-white rounded-2xl shadow-sm px-4 py-3 text-left hover:shadow-md transition-shadow border border-gray-100"
        >
          <div className="w-8 h-8 bg-gradient-to-br from-purple-600 to-blue-500 rounded-xl flex items-center justify-center text-xs flex-shrink-0"><img src="/logo.png" alt="" className="w-full h-full object-contain rounded-xl" /></div>
          <p className="text-sm text-gray-500 flex-1">Pregúntale al Chat IA: <span className="text-gray-700 font-medium">&quot;¿Qué sigue esta semana?&quot;</span></p>
          <span className="text-gray-300">›</span>
        </button>

        {/* Búsqueda */}
        {busquedaAbierta && (
          <div className="bg-white rounded-2xl shadow-sm p-3 mb-4 border border-gray-100 animate-[fadeIn_.15s_ease-out]">
            <input
              autoFocus
              value={busqueda}
              onChange={e => setBusqueda(e.target.value)}
              placeholder="Buscar: CTE, vacaciones, consejo, suspensión..."
              className="w-full text-sm px-3 py-2 rounded-xl border border-gray-200 focus:outline-none focus:ring-2 focus:ring-purple-400"
            />
            {resultadosBusqueda.length > 0 && (
              <div className="mt-2 max-h-64 overflow-y-auto space-y-1">
                {resultadosBusqueda.map(e => {
                  const c = categoriaDe(e)
                  return (
                    <button key={e.id} onClick={() => irAEvento(e)} className="w-full flex items-center gap-2.5 p-2 rounded-xl hover:bg-gray-50 text-left">
                      <span className="text-base">{c.icono}</span>
                      <div className="min-w-0 flex-1">
                        <p className="text-sm font-medium text-gray-800 truncate">{e.titulo}</p>
                        <p className="text-xs text-gray-400">{formatearFecha(e.fecha, obtenerZonaHorariaDispositivo(), { day: 'numeric', month: 'long' })}</p>
                      </div>
                      <div className="w-2.5 h-2.5 rounded-full flex-shrink-0" style={{ backgroundColor: e.color }} />
                    </button>
                  )
                })}
              </div>
            )}
            {busqueda.trim() && resultadosBusqueda.length === 0 && <p className="text-xs text-gray-400 mt-2 px-1">Sin resultados para &quot;{busqueda}&quot;.</p>}
          </div>
        )}

        {/* Filtros — la misma leyenda de colores ahora es interactiva */}
        {filtrosAbiertos && (
          <div className="bg-white rounded-2xl shadow-sm p-3.5 mb-4 border border-gray-100 animate-[fadeIn_.15s_ease-out]">
            <p className="text-xs font-semibold text-gray-400 uppercase tracking-wide mb-2.5">Mostrar en el calendario</p>
            <div className="flex flex-wrap gap-2">
              {categoriasDisponibles.map(c => {
                const activo = !categoriasInactivas.has(c.etiqueta)
                return (
                  <button
                    key={c.etiqueta}
                    onClick={() => toggleCategoria(c.etiqueta)}
                    className={`flex items-center gap-1.5 text-xs font-medium px-3 py-1.5 rounded-full border transition-all ${activo ? 'border-transparent text-white' : 'border-gray-200 text-gray-400 bg-gray-50'}`}
                    style={activo ? { backgroundColor: c.color } : undefined}
                  >
                    <span>{activo ? '✓' : ''}</span>{c.icono} {c.etiqueta}
                  </button>
                )
              })}
              {categoriasDisponibles.length === 0 && <p className="text-xs text-gray-400">Sin eventos registrados todavía.</p>}
            </div>
          </div>
        )}

        {/* Calendario — 20-25% más grande que antes (celdas min-h-14 en
            vez de 40px, tipografía y separación mayores) */}
        <div className="bg-white rounded-3xl shadow-md p-5 mb-4 border border-gray-100">
          <div className="flex items-center justify-between mb-5">
            <button onClick={() => cambiarMes(-1)} aria-label="Mes anterior" className="w-11 h-11 flex items-center justify-center text-2xl text-gray-500 bg-gray-50 rounded-2xl hover:bg-gray-100 active:scale-95 transition-all">‹</button>
            <div className="text-center">
              <h2 className="text-xl font-black text-gray-900">{MESES[mes]}</h2>
              <p className="text-xs text-gray-400 font-medium">{anio}</p>
            </div>
            <button onClick={() => cambiarMes(1)} aria-label="Mes siguiente" className="w-11 h-11 flex items-center justify-center text-2xl text-gray-500 bg-gray-50 rounded-2xl hover:bg-gray-100 active:scale-95 transition-all">›</button>
          </div>

          <div className="grid grid-cols-7 mb-1">
            {DIAS.map((d, i) => <div key={i} className="text-center text-[11px] font-bold text-gray-300 py-1">{d}</div>)}
          </div>

          {/* Capa transparente única para cerrar el menú contextual al
              tocar fuera de la grilla — antes había una por celda con
              fixed inset-0, lo que tapaba las celdas VECINAS y
              evitaba seleccionar otro día de un solo toque. Un solo
              overlay, con menor z-index que la grilla (ver más abajo),
              deja que cualquier otra celda se siga tocando con
              normalidad y solo captura el toque cuando cae fuera del
              calendario. */}
          {menuContextualAbierto && (
            <div className="fixed inset-0 z-20" onClick={cerrarSeleccionDia} />
          )}

          <div
            onTouchStart={onTouchStart}
            onTouchEnd={onTouchEnd}
            className={`relative z-30 grid grid-cols-7 gap-1.5 transition-opacity duration-150 ${transicion ? 'opacity-0' : 'opacity-100'} ${cargando ? 'opacity-40' : ''}`}
          >
            {Array.from({ length: primerDia }).map((_, i) => <div key={`v-${i}`} />)}
            {Array.from({ length: diasEnMes }).map((_, i) => {
              const d = i + 1
              const evs = evsDia(d)
              const esHoy = d === hoy.getDate() && mes === hoy.getMonth() && anio === hoy.getFullYear()
              // El resaltado cubre CUALQUIER día seleccionado (vacío o
              // no — "el día debe resaltarse claramente" sin importar
              // qué se abra a partir de ahí). El menú contextual en
              // cambio solo existe para CASO 2 (día con eventos); un
              // día vacío va directo al formulario (ver tocarDia) y
              // nunca pasa por aquí.
              const diaResaltado = diaSeleccionado === d
              const menuAbierto = diaResaltado && evs.length > 0
              // Columnas 4-6 (jue/vie/sáb, 0-indexado desde domingo):
              // el menú se ancla a la derecha de la celda para no
              // salirse por el borde derecho de la pantalla. Última
              // fila de la grilla: el menú se ancla hacia ARRIBA de la
              // celda en vez de hacia abajo, para que nunca quede
              // cortado por el borde de la tarjeta del calendario ni
              // se dibuje encima de la tarjeta "Eventos del mes" de
              // abajo.
              const columna = (primerDia + i) % 7
              const anclarDerecha = columna >= 4
              const fila = Math.floor((primerDia + i) / 7)
              const anclarArriba = fila === totalFilas - 1
              return (
                <div key={d} className="relative">
                  <button
                    onClick={() => tocarDia(d)}
                    className={`relative w-full min-h-[52px] rounded-2xl flex flex-col items-center justify-start pt-1.5 transition-all active:scale-95 hover:bg-gray-50 cursor-pointer ${diaResaltado ? 'ring-2 ring-purple-400 bg-purple-50/60' : ''}`}
                  >
                    {esHoy ? (
                      <span className="w-8 h-8 rounded-full bg-gradient-to-br from-purple-600 to-blue-500 text-white text-sm font-bold flex items-center justify-center shadow-sm shadow-purple-200">{d}</span>
                    ) : (
                      <span className="text-sm text-gray-700 font-medium w-8 h-8 flex items-center justify-center">{d}</span>
                    )}
                    <div className="flex justify-center gap-0.5 mt-1 h-1.5">
                      {evs.slice(0, 3).map(e => <span key={e.id} className="w-1.5 h-1.5 rounded-full" style={{ backgroundColor: e.color }} />)}
                    </div>
                  </button>

                  {/* Menú contextual anclado a la celda — CASO 2 (día
                      con eventos): solo estas dos opciones, nunca un
                      panel inferior. */}
                  {menuAbierto && (
                    <div
                      className={`absolute z-40 w-52 bg-white rounded-2xl shadow-xl border border-gray-100 overflow-hidden py-1 animate-[fadeIn_.12s_ease-out] ${anclarDerecha ? 'right-0' : 'left-0'} ${anclarArriba ? 'bottom-full mb-1.5' : 'top-full mt-1.5'}`}
                    >
                      <button
                        onClick={() => verActividadesDelDia(d)}
                        className="w-full text-left px-3.5 py-2.5 text-sm font-medium text-gray-700 hover:bg-gray-50 flex items-center gap-2"
                      >
                        📋 Ver actividades
                      </button>
                      <button
                        onClick={() => abrirFormularioConFecha(fechaDeSeleccion(d))}
                        className="w-full text-left px-3.5 py-2.5 text-sm font-medium text-gray-700 hover:bg-gray-50 flex items-center gap-2"
                      >
                        ➕ Agregar otra actividad
                      </button>
                    </div>
                  )}
                </div>
              )
            })}
          </div>
        </div>

        {/* Eventos del mes, como tarjetas */}
        <div className="bg-white rounded-3xl shadow-md p-5 mb-4 border border-gray-100">
          <h3 className="font-bold text-gray-800 mb-3">Eventos de {MESES[mes]}</h3>
          {errorCarga ? (
            <p className="text-red-500 text-sm py-2">{errorCarga}</p>
          ) : eventosDelMesFiltrados.length === 0 ? (
            <p className="text-gray-400 text-sm py-2">Sin eventos que mostrar {categoriasInactivas.size > 0 ? 'con los filtros activos' : 'este mes'}.</p>
          ) : (
            <div className="space-y-2">
              {eventosDelMesFiltrados.map(e => {
                const c = categoriaDe(e)
                return (
                  <button key={e.id} onClick={() => setEventoSel(e)} className="w-full flex items-center gap-3 p-2.5 rounded-2xl hover:bg-gray-50 transition-colors text-left active:scale-[0.99]">
                    <div className="w-10 h-10 rounded-2xl flex items-center justify-center text-base flex-shrink-0" style={{ backgroundColor: `${e.color}1A` }}>{c.icono}</div>
                    <div className="min-w-0 flex-1">
                      <p className="text-sm font-semibold text-gray-800 truncate">{e.titulo}</p>
                      <div className="flex items-center gap-1.5 text-xs text-gray-400">
                        <span>{formatearFecha(e.fecha, obtenerZonaHorariaDispositivo(), { day: 'numeric', month: 'long' })}</span>
                        <span>·</span>
                        <span style={{ color: e.color }} className="font-medium">{c.etiqueta}</span>
                      </div>
                      {e.descripcion && <p className="text-xs text-gray-400 truncate mt-0.5">{e.descripcion}</p>}
                    </div>
                  </button>
                )
              })}
            </div>
          )}
        </div>
      </div>

      {/* Botón flotante "Hoy" — solo cuando no se está viendo el mes
          actual Y no hay un menú contextual de día abierto (mismo
          nivel z-40 que el menú; se oculta mientras el menú está
          activo para que nunca compitan por el mismo espacio ni se
          tapen entre sí). */}
      {!viendoMesActual && !menuContextualAbierto && (
        <button
          onClick={irAHoy}
          className="fixed bottom-24 right-5 z-40 bg-gray-900 text-white text-sm font-bold px-5 py-3 rounded-full shadow-lg hover:bg-gray-800 active:scale-95 transition-all flex items-center gap-1.5"
        >
          📍 Hoy
        </button>
      )}

      {/* CASO 3 — "Ver actividades": lista TODAS las actividades del
          día seleccionado (antes se abría solo la primera). Tocar una
          fila reutiliza la tarjeta de detalle de siempre, con Editar/
          Eliminar ya existentes — no se implementa edición/eliminación
          nueva aquí, "Duplicar" tampoco se agrega todavía. */}
      {diaListaAbierta !== null && (
        <div className="fixed inset-0 bg-black/50 flex items-end sm:items-center justify-center z-50 p-0 sm:p-4" onClick={cerrarListaDia}>
          <div
            onClick={e => e.stopPropagation()}
            onPointerDown={arrastreLista.onPointerDown}
            onPointerMove={arrastreLista.onPointerMove}
            onPointerUp={arrastreLista.onPointerUp}
            onPointerCancel={arrastreLista.onPointerCancel}
            style={{ transform: `translateY(${arrastreLista.arrastreY}px)` }}
            className="bg-white rounded-t-3xl sm:rounded-3xl p-5 pb-[max(1.25rem,env(safe-area-inset-bottom))] w-full max-w-sm shadow-2xl animate-[slideUp_0.32s_cubic-bezier(0.32,0.72,0,1)] max-h-[75vh] overflow-y-auto"
          >
            <div className="w-10 h-1 bg-gray-200 rounded-full mx-auto mb-4 sm:hidden" />
            <h3 className="font-bold text-gray-900 mb-0.5">Actividades del día</h3>
            <p className="text-xs text-gray-400 mb-4">
              {formatearFecha(fechaDeSeleccion(diaListaAbierta), obtenerZonaHorariaDispositivo(), { weekday: 'long', day: 'numeric', month: 'long' })}
            </p>
            <div className="space-y-1.5">
              {evsDia(diaListaAbierta).map(e => {
                const c = categoriaDe(e)
                return (
                  <button
                    key={e.id}
                    onClick={() => abrirDetalleDesdeLista(e)}
                    className="w-full flex items-center gap-3 p-2.5 rounded-2xl hover:bg-gray-50 transition-colors text-left active:scale-[0.99]"
                  >
                    <div className="w-9 h-9 rounded-xl flex items-center justify-center text-base flex-shrink-0" style={{ backgroundColor: `${e.color}1A` }}>{c.icono}</div>
                    <div className="min-w-0 flex-1">
                      <p className="text-sm font-semibold text-gray-800 truncate">{e.titulo}</p>
                      <p className="text-xs font-medium" style={{ color: e.color }}>{c.etiqueta}</p>
                    </div>
                    <span className="text-gray-300">›</span>
                  </button>
                )
              })}
            </div>
            <button onClick={cerrarListaDia} className="mt-4 w-full py-2.5 text-gray-400 text-sm font-medium">Cerrar</button>
          </div>
        </div>
      )}

      {/* Tarjeta de detalle del día */}
      {eventoSel && (
        <div className="fixed inset-0 bg-black/50 flex items-end sm:items-center justify-center z-50 p-0 sm:p-4" onClick={cerrarDetalle}>
          <div
            onClick={e => e.stopPropagation()}
            onPointerDown={arrastreDetalle.onPointerDown}
            onPointerMove={arrastreDetalle.onPointerMove}
            onPointerUp={arrastreDetalle.onPointerUp}
            onPointerCancel={arrastreDetalle.onPointerCancel}
            style={{ transform: `translateY(${arrastreDetalle.arrastreY}px)` }}
            className="bg-white rounded-t-3xl sm:rounded-3xl p-5 pb-[max(1.25rem,env(safe-area-inset-bottom))] w-full max-w-sm shadow-2xl animate-[slideUp_0.32s_cubic-bezier(0.32,0.72,0,1)]"
          >
            <div className="w-10 h-1 bg-gray-200 rounded-full mx-auto mb-4 sm:hidden" />
            {(() => {
              const c = categoriaDe(eventoSel)
              return (
                <>
                  <div className="flex items-start gap-3 mb-1">
                    <div className="w-11 h-11 rounded-2xl flex items-center justify-center text-xl flex-shrink-0" style={{ backgroundColor: `${eventoSel.color}1A` }}>{c.icono}</div>
                    <div className="min-w-0 flex-1 pt-1">
                      <h3 className="font-bold text-gray-900 leading-snug">{eventoSel.titulo}</h3>
                      <p className="text-xs font-semibold mt-0.5" style={{ color: eventoSel.color }}>{c.etiqueta}</p>
                    </div>
                  </div>
                  <p className="text-sm text-gray-500 mt-3">
                    {finDeEvento(eventoSel) !== eventoSel.fecha.slice(0, 10)
                      ? `Del ${formatearFecha(eventoSel.fecha, obtenerZonaHorariaDispositivo(), { day: 'numeric', month: 'long' })} al ${formatearFecha(finDeEvento(eventoSel), obtenerZonaHorariaDispositivo(), { day: 'numeric', month: 'long', year: 'numeric' })}`
                      : formatearFecha(eventoSel.fecha, obtenerZonaHorariaDispositivo(), { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' })}
                    {eventoSel.audiencia === 'alumnos' ? ' · Alumnos' : eventoSel.audiencia === 'personal' ? ' · Solo personal docente' : ''}
                  </p>
                  {esOficialCompartido(eventoSel) && procedenciaAceptada(eventoSel.procedencia, ENTORNO)?.tipo === 'prueba' && (
                    <p className="text-xs font-semibold text-amber-600 mt-1">Calendario de prueba — no es información oficial</p>
                  )}
                  {eventoSel.descripcion && (
                    <div className="mt-3 bg-gray-50 rounded-2xl p-3">
                      <p className="text-[11px] font-semibold text-gray-400 uppercase tracking-wide mb-1">Descripción</p>
                      <p className="text-sm text-gray-600 leading-relaxed">{eventoSel.descripcion}</p>
                    </div>
                  )}
                </>
              )
            })()}

            {!eventoSel.es_sep && (
              confirmandoEliminar ? (
                <div className="mt-5 bg-red-50 rounded-2xl p-3.5">
                  <p className="text-sm text-red-700 font-medium mb-3">¿Eliminar esta actividad? No se puede deshacer.</p>
                  <div className="flex gap-2">
                    <button onClick={() => setConfirmandoEliminar(false)} className="flex-1 py-2 bg-white rounded-xl text-sm font-semibold text-gray-600 border border-gray-200">Cancelar</button>
                    <button onClick={eliminarActividad} className="flex-1 py-2 bg-red-600 text-white rounded-xl text-sm font-semibold">Sí, eliminar</button>
                  </div>
                </div>
              ) : (
                <div className="flex gap-2 mt-5">
                  <button onClick={() => abrirEdicion(eventoSel)} className="flex-1 py-2.5 bg-gray-100 rounded-xl text-sm font-semibold text-gray-700 hover:bg-gray-200 transition-colors">✏️ Editar</button>
                  <button onClick={() => setConfirmandoEliminar(true)} className="flex-1 py-2.5 bg-red-50 rounded-xl text-sm font-semibold text-red-600 hover:bg-red-100 transition-colors">🗑️ Eliminar</button>
                </div>
              )
            )}
            {errorAccion && <p className="text-red-500 text-sm text-center mt-3">{errorAccion}</p>}

            <button onClick={cerrarDetalle} className="mt-3 w-full py-2.5 text-gray-400 text-sm font-medium">Cerrar</button>
          </div>
        </div>
      )}

      {/* Agregar / Editar actividad propia — mismo formulario para ambos */}
      {mostrarForm && (
        <div className="fixed inset-0 bg-black/50 flex items-end sm:items-center justify-center z-50 p-0 sm:p-4" onClick={cerrarFormulario}>
          <div
            onClick={e => e.stopPropagation()}
            onPointerDown={arrastreForm.onPointerDown}
            onPointerMove={arrastreForm.onPointerMove}
            onPointerUp={arrastreForm.onPointerUp}
            onPointerCancel={arrastreForm.onPointerCancel}
            style={{ transform: `translateY(${arrastreForm.arrastreY}px)` }}
            className="bg-white rounded-t-3xl sm:rounded-3xl p-5 pb-[max(1.25rem,env(safe-area-inset-bottom))] w-full max-w-sm shadow-2xl animate-[slideUp_0.32s_cubic-bezier(0.32,0.72,0,1)]"
          >
            <div className="w-10 h-1 bg-gray-200 rounded-full mx-auto mb-3 sm:hidden" />
            <h3 className="font-bold text-gray-900 mb-2.5">{actividadEditando ? 'Editar actividad' : 'Nueva actividad'}</h3>
            {/* La fecha ya viene del día que el docente seleccionó en
                el calendario — no es un campo editable aquí (ver
                tocarDia/abrirFormularioConFecha). Se muestra como
                información contextual, nunca como una caja de input
                deshabilitado. No hay campo de Hora: calendario_eventos
                no tiene esa columna todavía (ni hay acceso a
                migraciones desde este entorno) — se agrega cuando el
                modelo la tenga, tal como pide el RFC ("si aplica"/"si
                existe en el modelo"). */}
            {nuevo.fecha && (
              <p className="text-xs text-gray-400 mb-2.5 flex items-center gap-1.5">
                <span>📅</span>
                {formatearFecha(nuevo.fecha, obtenerZonaHorariaDispositivo(), { day: 'numeric', month: 'long', year: 'numeric' })}
              </p>
            )}
            {/* autoFocus: el teclado debe aparecer solo apenas se abre
                el formulario, sin que el docente tenga que tocar el
                campo — el propio toque en el día es el gesto que abre
                este modal, así que el enfoque automático de React
                ocurre dentro de esa misma interacción del usuario. */}
            <input
              autoFocus
              value={nuevo.titulo}
              onChange={e => setNuevo(p => ({ ...p, titulo: e.target.value }))}
              placeholder="Título"
              className="w-full border border-gray-200 rounded-2xl px-3.5 py-2 mb-2.5 text-sm focus:outline-none focus:ring-2 focus:ring-purple-400"
            />
            <textarea value={nuevo.descripcion} onChange={e => setNuevo(p => ({ ...p, descripcion: e.target.value }))} placeholder="Descripción (opcional)" className="w-full border border-gray-200 rounded-2xl px-3.5 py-2 mb-3 text-sm h-14 focus:outline-none focus:ring-2 focus:ring-purple-400" />
            <div className="flex gap-2">
              <button onClick={cerrarFormulario} className="flex-1 py-2.5 bg-gray-100 rounded-2xl text-sm font-semibold text-gray-600">Cancelar</button>
              <button onClick={actividadEditando ? actualizarActividad : agregar} className="flex-1 py-2.5 bg-purple-600 text-white rounded-2xl text-sm font-bold hover:bg-purple-700 transition-colors">{actividadEditando ? 'Guardar cambios' : 'Guardar'}</button>
            </div>
            {errorAccion && <p className="text-red-500 text-sm text-center mt-3">{errorAccion}</p>}
          </div>
        </div>
      )}

      <style jsx global>{`
        @keyframes fadeIn { from { opacity: 0; transform: translateY(-4px); } to { opacity: 1; transform: translateY(0); } }
        @keyframes slideUp { from { opacity: 0; transform: translateY(16px); } to { opacity: 1; transform: translateY(0); } }
      `}</style>
    </div>
  )
}
