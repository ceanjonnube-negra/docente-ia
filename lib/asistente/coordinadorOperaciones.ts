// lib/asistente/coordinadorOperaciones.ts
//
// Coordinador de operaciones del Chat (cliente), independiente del motor de
// voz (Realtime hoy, GPT-Live mañana): una solicitud en curso es una
// OPERACIÓN con identidad estable, revisión, naturaleza (respuesta o
// documento, según lo anuncia el servidor con [[OPERACION]]), referente,
// intención, formato, etapa real y un único estado terminal.
//
// Reglas:
// - Un solo estado terminal por operación: el primero gana (completada,
//   fallida, cancelada o sustituida); los demás llegan tarde y se ignoran.
// - Progreso o resultados de una operación que ya no está en curso (o de
//   otra revisión) se ignoran: nunca contaminan la siguiente.
// - Naturaleza: toda operación empieza PENDIENTE de clasificar; el servidor
//   la revela con sus propios eventos — [[OPERACION]] (documento) o el
//   primer texto de la respuesta (conversacional). Nunca se adivina.
// - Intervención nueva con una operación pendiente o DOCUMENTAL: no la
//   cancela; espera en la cola. Si la operación resulta conversacional, lo
//   que esperaba la sustituye en ese momento (corrección, como siempre); si
//   es documental o termina antes, sale cuando la operación termina. Con una
//   respuesta conversacional ya identificada, la intervención la sustituye.
// - Intervención BREVE (una o dos palabras sin corrección explícita, ver
//   lib/asistente/aceptacionVoz.ts): nunca sustituye; espera y sale como
//   seguimiento cuando la operación termina. Así un «No.» ambiguo no descarta
//   una respuesta válida; una corrección intencional sí la sustituye.
// - Cancelación explícita («Alto»): cancela la operación y vacía la cola.
// Sin red, sin IA y sin persistencia propia: quien lo usa decide qué hacer
// en cada transición (lib/asistente/AsistenteService.ts).

import type { TipoDocumentoOperacion } from './confirmacionOperacion'
import type { EventoOperacion, EtapaOperacion, FormatoOperacion, IntencionOperacion } from './progresoOperacion'

export type EstadoOperacion = 'en_curso' | 'completada' | 'fallida' | 'cancelada' | 'sustituida'
export type TerminoOperacion = Exclude<EstadoOperacion, 'en_curso'>
export type Operacion = {
  readonly id: string
  revision: number
  turnId?: string
  // Inicio de la operación (marca de tiempo del cliente): los mensajes del
  // docente creados desde aquí pertenecen a ella.
  readonly inicio: number
  naturaleza: 'pendiente' | 'respuesta' | 'documento'
  etapa: EtapaOperacion | null
  intencion: IntencionOperacion | null
  formato: FormatoOperacion | null
  referenteId: string | null
  documento: TipoDocumentoOperacion | null
  // Ya se dio el aviso inicial (máximo uno por operación).
  avisada: boolean
  estado: EstadoOperacion
}
export type IntervencionEnCola = { texto: string; turnId?: string; breve?: boolean }
export type PoliticaIntervencion = 'enviar' | 'sustituir' | 'encolar'
export type ProcesamientoOperacion = 'ninguno' | 'respondiendo' | 'documento'

export class CoordinadorOperaciones {
  private actual: Operacion | null = null
  private cola: IntervencionEnCola[] = []
  private secuencia = 0
  private oyentes = new Set<() => void>()

  activa(): Operacion | null {
    return this.actual?.estado === 'en_curso' ? this.actual : null
  }

  // Qué hacer con una intervención nueva, según la operación en curso.
  politica(breve = false): PoliticaIntervencion {
    const activa = this.activa()
    if (!activa) return 'enviar'
    if (breve) return 'encolar'
    return activa.naturaleza === 'respuesta' ? 'sustituir' : 'encolar'
  }

  // Una operación nueva. Si quedaba otra en curso, termina como sustituida
  // (nunca dos en curso a la vez).
  iniciar(datos: { turnId?: string; inicio: number }): Operacion {
    if (this.actual?.estado === 'en_curso') this.terminar(this.actual.id, 'sustituida')
    this.actual = {
      id: `op-${datos.inicio.toString(36)}-${++this.secuencia}`,
      revision: 1,
      turnId: datos.turnId,
      inicio: datos.inicio,
      naturaleza: 'pendiente',
      etapa: null,
      intencion: null,
      formato: null,
      referenteId: null,
      documento: null,
      avisada: false,
      estado: 'en_curso',
    }
    this.avisar()
    return this.actual
  }

  esVigente(id: string, revision?: number): boolean {
    const a = this.activa()
    return !!a && a.id === id && (revision === undefined || a.revision === revision)
  }

  // Cambio de la solicitud de la misma operación (p. ej. una ampliación
  // futura): resultados de la revisión anterior dejan de ser vigentes.
  revisar(id: string): number | null {
    const a = this.activa()
    if (!a || a.id !== id) return null
    a.revision++
    this.avisar()
    return a.revision
  }

  // Progreso real anunciado por el servidor. Solo para la operación en curso.
  progreso(id: string, evento: EventoOperacion): boolean {
    const a = this.activa()
    if (!a || a.id !== id) return false
    a.naturaleza = 'documento'
    a.etapa = evento.etapa
    if (evento.intencion) a.intencion = evento.intencion
    if (evento.formato) a.formato = evento.formato
    if (evento.referenteId) a.referenteId = evento.referenteId
    if (evento.documento) a.documento = evento.documento
    this.avisar()
    return true
  }

  // El servidor empezó a responder con texto conversacional: true solo si la
  // operación seguía pendiente de clasificar (quien llama decide si lo que
  // esperaba en la cola la sustituye ahora).
  clasificarRespuesta(id: string): boolean {
    const a = this.activa()
    if (!a || a.id !== id || a.naturaleza !== 'pendiente') return false
    a.naturaleza = 'respuesta'
    this.avisar()
    return true
  }

  // Aviso inicial de la operación en curso: true solo la primera vez (nunca
  // se repite por reintentos ni cambios de etapa).
  marcarAviso(id: string): boolean {
    const a = this.activa()
    if (!a || a.id !== id || a.avisada) return false
    a.avisada = true
    return true
  }

  // Único estado terminal: true solo para la transición que gana.
  terminar(id: string, termino: TerminoOperacion): boolean {
    const a = this.actual
    if (!a || a.id !== id || a.estado !== 'en_curso') return false
    a.estado = termino
    // La cancelación explícita también descarta lo que esperaba turno.
    if (termino === 'cancelada') this.cola = []
    this.avisar()
    return true
  }

  encolar(intervencion: IntervencionEnCola) {
    this.cola.push(intervencion)
    this.avisar()
  }

  // Siguiente intervención en espera, solo cuando no hay operación en curso.
  extraerSiguiente(): IntervencionEnCola | null {
    if (this.activa()) return null
    const siguiente = this.cola.shift() ?? null
    if (siguiente) this.avisar()
    return siguiente
  }

  enCola(): number {
    return this.cola.length
  }

  // Hay en espera al menos una intervención que puede sustituir (no breve).
  esperaSustitucion(): boolean {
    return this.cola.some((i) => !i.breve)
  }

  // Corrección de una respuesta conversacional: las intervenciones que
  // esperaban se sustituyen entre sí; solo sale la más nueva que puede
  // sustituir (una breve posterior a ella no la desplaza).
  conservarUltima() {
    if (this.cola.length <= 1) return
    const ultimaSustancial = [...this.cola].reverse().find((i) => !i.breve)
    this.cola = ultimaSustancial ? [ultimaSustancial] : this.cola.slice(-1)
    this.avisar()
  }

  vaciarCola() {
    if (!this.cola.length) return
    this.cola = []
    this.avisar()
  }

  // Estado de procesamiento para la interfaz (independiente de la captura y
  // de la reproducción de audio).
  procesamiento(): ProcesamientoOperacion {
    const a = this.activa()
    if (a) return a.naturaleza === 'documento' ? 'documento' : 'respondiendo'
    return this.cola.length ? 'respondiendo' : 'ninguno'
  }

  suscribir(fn: () => void): () => void {
    this.oyentes.add(fn)
    return () => this.oyentes.delete(fn)
  }

  private avisar() {
    this.oyentes.forEach((fn) => fn())
  }
}
