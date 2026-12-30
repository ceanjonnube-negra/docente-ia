// lib/planeacion/destinoAcademico.ts
//
// Destino académico de una planeación: el nivel, grado y grupo que pidió el
// docente son independientes del grupo activo. Un material para otro destino
// se genera sin pedir confirmación, pero nunca se le atribuyen los alumnos,
// el calendario, las evaluaciones ni el grupo de un grupo que no le
// corresponde, y no se guarda en él. Sin IA: la misma lectura determinista
// del mensaje que ya usa el contexto educativo canónico (lib/acervo/evidencia.ts).
//
// Compatibilidad con evidencia positiva: nivel y grado conocidos y iguales en
// ambos (y la letra, si el docente la indicó). Una fase, un nivel sin grado o
// un grupo sin nivel o grado registrados no la demuestran: «indeterminado»,
// que para vincular o aprobar cuenta como no compatible.

import type { SupabaseClient } from '@supabase/supabase-js'
import { contextoDelDocumento, contextoExplicito, faseDe, GRADOS_DEL_NIVEL, gradoExplicito, grupoExplicito, type ContextoEducativo } from '@/lib/acervo/evidencia'
import { esBorradorPlaneacion } from '@/lib/planeacion/extraerBorrador'

type Turno = { role: string; content: string }
export type DestinoAcademico = ContextoEducativo & { letra?: string | null }
export type IdentidadGrupo = { nivel: ContextoEducativo['nivel']; grado: number | null; letra: string | null }
export type Compatibilidad = 'compatible' | 'incompatible' | 'indeterminado'

const NIVELES = ['preescolar', 'primaria', 'secundaria'] as const
const nivelValido = (v: unknown): ContextoEducativo['nivel'] => (NIVELES as readonly unknown[]).includes(v) ? v as ContextoEducativo['nivel'] : null
const letraNormal = (v: unknown) => (typeof v === 'string' && v.trim() ? v.trim().toUpperCase() : null)

// Nivel, grado y grupo que el docente indicó expresamente en su mensaje (null
// si no indicó ninguno).
export function destinoExplicito(mensaje: string): DestinoAcademico | null {
  const c = contextoExplicito(mensaje)
  const grado = c.grado ?? gradoExplicito(mensaje)
  if (!c.nivel && !c.fase && !grado) return null
  return { ...c, grado, letra: grado ? letraNormal(grupoExplicito(mensaje)) : null }
}

// Grado numérico del grupo («3», «3°») o null.
export const gradoDelGrupo = (grado: string | null | undefined): number | null => Number(String(grado ?? '').match(/[1-6]/)?.[0]) || null

export function compatibilidadDestino(destino: DestinoAcademico | null, grupo: IdentidadGrupo): Compatibilidad {
  if (!destino) return 'compatible'
  const nivel = destino.nivel ?? grupo.nivel
  if (destino.nivel && grupo.nivel && destino.nivel !== grupo.nivel) return 'incompatible'
  if (destino.grado && grupo.grado && destino.grado !== grupo.grado) return 'incompatible'
  const letra = letraNormal(destino.letra)
  if (letra && grupo.letra && letra !== letraNormal(grupo.letra)) return 'incompatible'
  if (!destino.grado || !grupo.grado || !nivel || !grupo.nivel) return 'indeterminado'
  // El docente nombró un grupo (letra) y el grupo registrado no tiene letra:
  // no se puede confirmar que sea el mismo.
  if (letra && !grupo.letra) return 'indeterminado'
  return 'compatible'
}

// Identidad académica REGISTRADA del grupo (nivel educativo, grado y letra),
// leída con el cliente del docente (RLS). null si no se pudo leer.
export async function identidadDelGrupo(sb: SupabaseClient, grupoId: string): Promise<IdentidadGrupo | null> {
  let data: unknown
  try {
    const r = await sb.from('grupos').select('nivel_educativo, grado, grupo').eq('id', grupoId).maybeSingle()
    if (r.error) return null
    data = r.data
  } catch { return null }
  if (!data) return null
  const fila = data as { nivel_educativo?: unknown; grado?: unknown; grupo?: unknown }
  return { nivel: nivelValido(fila.nivel_educativo), grado: gradoDelGrupo(typeof fila.grado === 'string' ? fila.grado : null), letra: letraNormal(fila.grupo) }
}

// Destino de un borrador de planeación: el más reciente que el DOCENTE indicó
// en la cadena de solicitudes que lo produjo (la creación y sus ajustes),
// nunca el texto que escribió el modelo. La cadena termina en la primera
// respuesta del asistente que no es un borrador.
// indice: posición del borrador en el historial (el último si se omite).
export function destinoDelBorrador(historial: Turno[], indice?: number): DestinoAcademico | null {
  let i = indice ?? historial.findLastIndex((h) => h.role === 'assistant' && esBorradorPlaneacion(h.content))
  if (i < 0) return null
  for (; i >= 0; i--) {
    const h = historial[i]
    if (h.role === 'assistant') { if (!esBorradorPlaneacion(h.content)) return null; continue }
    const d = destinoExplicito(h.content)
    if (d) return d
  }
  return null
}

// Destino de un documento por su LINAJE canónico en la conversación
// (mensajes_chat): de la versión indicada hacia su raíz por contenido.versionDe,
// el grado o nivel que pidió el docente en el mensaje que originó cada versión
// (el más reciente primero). Las conversaciones intermedias no lo interrumpen
// y nunca se lee el texto que escribió el modelo.
// documento: id del mensaje (el del cliente o el persistido) o su texto exacto.
// Resultado:
//   - leido: el linaje se recorrió; destino null = el docente no indicó otro
//     (ausencia LEGÍTIMA: el del grupo);
//   - no_encontrado: el mensaje aún no está persistido (la identidad canónica
//     del borrador decide después; quien llama puede usar destinoDelBorrador);
//   - falla: no se pudo leer — el destino es DESCONOCIDO, nunca el del grupo.
type FilaMensaje = { id: string; rol: string; texto: string | null; contenido: { versionDe?: unknown } | null }
export type LinajeDestino = { estado: 'leido'; destino: DestinoAcademico | null } | { estado: 'no_encontrado' } | { estado: 'falla' }
// Mensajes del DOCENTE que originaron cada versión del linaje (el más
// reciente primero), o el estado si no se pudo recorrer.
export type MensajesDelLinaje = { estado: 'leido'; mensajes: string[] } | { estado: 'no_encontrado' } | { estado: 'falla' }
export async function mensajesDelLinaje(sb: SupabaseClient, conversacionId: string | null, documento: { id?: string | null; texto?: string | null }): Promise<MensajesDelLinaje> {
  if (!conversacionId || (!documento.id && !documento.texto)) return { estado: 'no_encontrado' }
  let data: unknown
  try {
    const r = await sb.from('mensajes_chat').select('id, rol, texto, contenido').eq('conversacion_id', conversacionId).order('creado_en', { ascending: true }).limit(500)
    if (r.error) return { estado: 'falla' }
    data = r.data
  } catch { return { estado: 'falla' } }
  if (!Array.isArray(data)) return { estado: 'falla' }
  // Solo filas con la forma esperada (nunca se interrumpe el turno por una fila rara).
  const filas = (data as Partial<FilaMensaje>[]).filter((f): f is FilaMensaje => typeof f?.id === 'string' && typeof f.rol === 'string')
  // Id persistido «<conversación>:<mensaje>»; versionDe guarda el del mensaje.
  const propio = (f: FilaMensaje) => (f.id.startsWith(`${conversacionId}:`) ? f.id.slice(conversacionId.length + 1) : f.id)
  let i = documento.id ? filas.findLastIndex((f) => f.rol === 'asistente' && (f.id === documento.id || propio(f) === documento.id)) : -1
  if (i < 0 && documento.texto) i = filas.findLastIndex((f) => f.rol === 'asistente' && f.texto === documento.texto)
  if (i < 0) return { estado: 'no_encontrado' }
  const mensajes: string[] = []
  for (let pasos = 0; i >= 0 && pasos < 50; pasos++) {
    // Mensaje del docente que originó esta versión.
    for (let j = i - 1; j >= 0; j--) {
      if (filas[j].rol === 'asistente') continue
      mensajes.push(filas[j].texto ?? '')
      break
    }
    const origen = filas[i].contenido?.versionDe
    if (typeof origen !== 'string' || !origen) break
    i = filas.findLastIndex((f, k) => k < i && f.rol === 'asistente' && propio(f) === origen)
  }
  return { estado: 'leido', mensajes }
}
export async function destinoDelLinaje(sb: SupabaseClient, conversacionId: string | null, documento: { id?: string | null; texto?: string | null }): Promise<LinajeDestino> {
  const m = await mensajesDelLinaje(sb, conversacionId, documento)
  if (m.estado !== 'leido') return m
  for (const texto of m.mensajes) { const d = destinoExplicito(texto); if (d) return { estado: 'leido', destino: d } }
  return { estado: 'leido', destino: null }
}

// Destino académico CANÓNICO de un referente (documento activo validado), una
// sola resolución para consultar, modificar, derivar o entregar:
//   1. su linaje: lo que pidió el docente para él y sus versiones (si el linaje
//      no se pudo leer, la cadena de solicitudes del historial de un borrador);
//   2. si el docente no indicó ningún destino, lo que el propio documento
//      declara en su encabezado (el material declara su grado y nivel);
//   3. sin nada de eso: el del grupo si el linaje se leyó o el documento aún no
//      está guardado; DESCONOCIDO si la lectura falló (nunca se presume el del
//      grupo ante una falla).
// La aprobación de un borrador NO usa el encabezado: solo el linaje
// (aprobarBorrador.ts).
export type DestinoDelReferente = { destino: DestinoAcademico | null; origen: 'canonico' | 'linaje' | 'documento' | 'grupo' | 'desconocido' }
// 0. La identidad CANÓNICA guardada del documento (si existe) manda sobre todo
// lo demás: no se vuelve a inferir del linaje ni del encabezado.
export async function resolverDestinoDelReferente(sb: SupabaseClient, conversacionId: string | null, referente: { id: string; texto: string }, historial: Turno[] = [], almacenada: IdentidadAcademica | null = null): Promise<DestinoDelReferente> {
  if (almacenada) return { destino: almacenada.procedencia === 'desconocida' ? null : destinoDeIdentidad(almacenada), origen: almacenada.procedencia === 'desconocida' ? 'grupo' : 'canonico' }
  const linaje = await destinoDelLinaje(sb, conversacionId, { id: referente.id })
  if (linaje.estado === 'leido' && linaje.destino) return { destino: linaje.destino, origen: 'linaje' }
  const cadena = linaje.estado !== 'leido' && esBorradorPlaneacion(referente.texto) ? destinoDelBorrador(historial) : null
  if (cadena) return { destino: cadena, origen: 'linaje' }
  const declarado = contextoDelDocumento(referente.texto)
  if (declarado && (declarado.grado || declarado.nivel)) return { destino: { ...declarado, letra: null }, origen: 'documento' }
  return linaje.estado === 'falla' ? { destino: null, origen: 'desconocido' } : { destino: null, origen: 'grupo' }
}

// Indicación para el generador cuando el destino del turno no es el grupo
// activo (o no se pudo confirmar): ningún dato académico de ese grupo se
// atribuye al documento.
export function instruccionDestinoAjeno(destino: DestinoAcademico | null): string {
  const para = destino && (destino.grado || destino.nivel || destino.fase) ? `es para ${rotuloDestino(destino)}, no para el grupo activo` : 'no se pudo confirmar que corresponda al grupo activo'
  return `DESTINO ACADÉMICO DEL TURNO: el documento o material de este turno ${para}. Trabaja para ese destino; no lo atribuyas al grupo activo ni a sus alumnos, y no uses su calendario, sus evaluaciones ni sus registros.`
}

// Rótulo breve («4.º B de primaria», «fase 4»).
export function rotuloDestino(d: DestinoAcademico): string {
  const nivel = nivelValido(d.nivel)
  if (d.grado) return `${d.grado}.º${d.letra ? ` ${d.letra}` : ''}${nivel ? ` de ${nivel}` : ''}`
  return d.fase ? `fase ${d.fase}${nivel ? ` (${nivel})` : ''}` : nivel ?? 'otro destino'
}
export const rotuloGrupoIdentidad = (g: IdentidadGrupo | null): string | null =>
  g?.grado ? `${g.grado}.º${g.letra ? ` ${g.letra}` : ''}${g.nivel ? ` de ${g.nivel}` : ''}` : null

// Aviso de aprobación: guardar exige un destino demostradamente compatible.
export function mensajeDestinoNoVinculable(destino: DestinoAcademico, grupo: IdentidadGrupo | null, c: Exclude<Compatibilidad, 'compatible'>): string {
  const rotulo = rotuloGrupoIdentidad(grupo) ?? 'tu grupo activo'
  return c === 'incompatible'
    ? `Esta planeación es para ${rotuloDestino(destino)} y tu grupo activo es ${rotulo}, así que no la guardo en ese grupo. Para guardarla, cambia al grupo correspondiente y vuelve a aprobarla, o pídeme que la adapte a tu grupo activo.`
    : `Esta planeación se pidió para ${rotuloDestino(destino)} y no puedo confirmar que corresponda a ${rotulo}, así que todavía no la guardo. Dime para qué nivel, grado y grupo es, o cambia al grupo correspondiente y vuelve a aprobarla.`
}

// ---------- Identidad académica CANÓNICA de un documento ----------
// El destino académico con que el SERVIDOR generó el documento (el contexto
// realmente resuelto en su turno, nunca lo que la IA escribió en el
// encabezado), persistido con el mensaje del documento
// (contenido.destinoAcademico, migración 20261231000005) y con la copia de su
// turno (autoridad: turnos_chat). Es IDENTIDAD del material, no autorización:
// no contiene grupo_id ni alumnos, y no concede acceso a datos de ningún grupo
// (la autorización sigue siendo compatibilidadDestino frente al grupo, cada turno).
//   grupo: rótulo del material (letra), solo de la identidad guardada, de lo
//          que pidió el docente o del grupo CONFIRMADO al crear el documento;
//   ciclo: ciclo escolar en que se creó o se fijó su destino («2026-2027»);
//   procedencia: de dónde sale la identidad del documento RAÍZ de la que se
//          hereda (una nueva versión no la mejora): 'solicitud' (lo pidió el
//          docente), 'grupo' (creado con el grupo confirmado de su
//          conversación), 'linaje' (histórico: lo pidió el docente en el
//          linaje), 'documento' (histórico: su encabezado lo declara
//          explícitamente), 'desconocida' (histórico sin evidencia: nulos);
//   desde: documento del que se heredó (versión, derivación o conversión).
export const PROCEDENCIAS_DESTINO = ['solicitud', 'grupo', 'linaje', 'documento', 'desconocida'] as const
export type ProcedenciaDestino = (typeof PROCEDENCIAS_DESTINO)[number]
export type IdentidadAcademica = { nivel: ContextoEducativo['nivel']; grado: number | null; fase: number | null; grupo: string | null; ciclo: string | null; procedencia: ProcedenciaDestino; desde?: string }
const ID_DOCUMENTO = /^[A-Za-z0-9:_-]{1,200}$/
const CICLO = /^(\d{4})-(\d{4})$/
const LETRA = /^[A-Z]$/
// Validación estricta (misma forma que destino_academico_valido en SQL): claves
// cerradas, nivel cerrado, grado dentro de su nivel, fase coherente con nivel y
// grado, letra solo con grado, ciclo de años consecutivos, procedencia cerrada,
// 'grupo' con nivel y grado conocidos, 'desconocida' sin datos de grado ni grupo.
export function identidadAcademicaValida(v: unknown): IdentidadAcademica | null {
  if (!v || typeof v !== 'object' || Array.isArray(v)) return null
  const o = v as Record<string, unknown>
  if (!Object.keys(o).every((k) => ['nivel', 'grado', 'fase', 'grupo', 'ciclo', 'procedencia', 'desde'].includes(k))) return null
  if (!['nivel', 'grado', 'fase', 'grupo', 'ciclo', 'procedencia'].every((k) => k in o)) return null
  const nivel = o.nivel === null ? null : (NIVELES as readonly unknown[]).includes(o.nivel) ? o.nivel as ContextoEducativo['nivel'] : undefined
  if (nivel === undefined) return null
  if (!(o.grado === null || (Number.isInteger(o.grado) && (o.grado as number) >= 1 && (o.grado as number) <= (nivel ? GRADOS_DEL_NIVEL[nivel] : 6)))) return null
  if (!(o.fase === null || (Number.isInteger(o.fase) && (o.fase as number) >= 1 && (o.fase as number) <= 6))) return null
  if (nivel && o.grado !== null && o.fase !== null && faseDe(nivel, o.grado as number) !== o.fase) return null
  if (!(o.grupo === null || (typeof o.grupo === 'string' && LETRA.test(o.grupo) && o.grado !== null))) return null
  const ciclo = typeof o.ciclo === 'string' ? CICLO.exec(o.ciclo) : null
  if (!(o.ciclo === null || (ciclo && Number(ciclo[2]) === Number(ciclo[1]) + 1))) return null
  if (!(PROCEDENCIAS_DESTINO as readonly unknown[]).includes(o.procedencia)) return null
  if (o.procedencia === 'grupo' && (!nivel || o.grado === null)) return null
  if (o.procedencia === 'desconocida' && (o.grado !== null || o.grupo !== null)) return null
  if ('desde' in o && (typeof o.desde !== 'string' || !ID_DOCUMENTO.test(o.desde))) return null
  return { nivel, grado: o.grado as number | null, fase: o.fase as number | null, grupo: o.grupo as string | null, ciclo: o.ciclo as string | null, procedencia: o.procedencia as ProcedenciaDestino, ...(typeof o.desde === 'string' ? { desde: o.desde } : {}) }
}
// Construcción coherente de una identidad: la fase se DERIVA de nivel y grado
// cuando ambos se conocen (una fase contradictoria se descarta por la derivada);
// un grado fuera de su nivel se descarta; la letra solo acompaña a un grado y
// nunca se arrastra a otro grado distinto del que la trajo. null si no cumple.
export function construirIdentidad(e: { nivel: ContextoEducativo['nivel']; grado: number | null; fase?: number | null; grupo?: string | null; ciclo?: string | null; procedencia: ProcedenciaDestino; desde?: string | null }): IdentidadAcademica | null {
  const nivel = nivelValido(e.nivel)
  const grado = e.grado && Number.isInteger(e.grado) && e.grado >= 1 && e.grado <= (nivel ? GRADOS_DEL_NIVEL[nivel] : 6) ? e.grado : null
  const fase = nivel && grado ? faseDe(nivel, grado) : e.fase && e.fase >= 1 && e.fase <= 6 ? e.fase : null
  const grupo = grado ? letraNormal(e.grupo) : null
  return identidadAcademicaValida({ nivel, grado, fase, grupo: grupo && LETRA.test(grupo) ? grupo : null, ciclo: e.ciclo && CICLO.test(e.ciclo) ? e.ciclo : null, procedencia: e.procedencia, ...(e.desde ? { desde: e.desde } : {}) })
}
// Herencia: la MISMA identidad (su procedencia de origen intacta: heredar no
// confirma una inferencia), con el documento del que se hereda.
export function heredarIdentidad(i: IdentidadAcademica, desde: string): IdentidadAcademica | null {
  return identidadAcademicaValida({ ...i, desde })
}
// Identidad de un documento HISTÓRICO sin identidad guardada, solo con
// evidencia verificable: lo que el docente pidió en su linaje; si no, lo que su
// encabezado declara EXPLÍCITAMENTE (nivel y grado); si no, desconocida (nulos).
// Nunca el grupo actual de la conversación.
export function identidadHistorica(linaje: DestinoAcademico | null, texto: string): IdentidadAcademica {
  if (linaje && (linaje.grado || linaje.nivel)) {
    const i = construirIdentidad({ nivel: linaje.nivel, grado: linaje.grado, fase: linaje.fase, grupo: linaje.letra ?? null, procedencia: 'linaje' })
    if (i) return i
  }
  const declarado = contextoDelDocumento(texto)
  // Encabezado con nivel y el grado en su rótulo («Grado: 4° de primaria»):
  // el grado se acepta solo si existe en ese nivel (construirIdentidad).
  const grado = declarado?.grado ?? (declarado?.nivel ? gradoExplicito(texto.split('\n').slice(0, 15).join('\n')) : null)
  if (declarado?.nivel && grado) {
    const i = construirIdentidad({ nivel: declarado.nivel, grado, procedencia: 'documento' })
    if (i) return i
  }
  return { nivel: declarado?.nivel ?? null, grado: null, fase: declarado?.fase ?? null, grupo: null, ciclo: null, procedencia: 'desconocida' }
}
// Destino de generación equivalente a una identidad (para el contexto del
// generador, el acervo y el verificador).
export const destinoDeIdentidad = (i: IdentidadAcademica): DestinoAcademico => ({ nivel: i.nivel, grado: i.grado, fase: i.fase, letra: i.grupo })
// Grado, grupo y ciclo del ENCABEZADO de un archivo (Word, PDF, PowerPoint):
// exactamente los de la identidad; lo desconocido se omite (nunca el grupo activo).
export function encabezadoDeIdentidad(i: IdentidadAcademica | null): { grado: string | null; grupo: string | null; ciclo: string | null } {
  return { grado: i?.grado ? String(i.grado) : null, grupo: i?.grado && i.grupo ? i.grupo : null, ciclo: i?.ciclo ?? null }
}
