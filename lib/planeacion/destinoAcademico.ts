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
import { contextoExplicito, gradoExplicito, grupoExplicito, type ContextoEducativo } from '@/lib/acervo/evidencia'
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
export async function destinoDelLinaje(sb: SupabaseClient, conversacionId: string | null, documento: { id?: string | null; texto?: string | null }): Promise<LinajeDestino> {
  if (!conversacionId || (!documento.id && !documento.texto)) return { estado: 'no_encontrado' }
  let data: unknown
  try {
    const r = await sb.from('mensajes_chat').select('id, rol, texto, contenido').eq('conversacion_id', conversacionId).order('creado_en', { ascending: true }).limit(500)
    if (r.error) return { estado: 'falla' }
    data = r.data
  } catch { return { estado: 'falla' } }
  if (!Array.isArray(data)) return { estado: 'falla' }
  const filas = data as FilaMensaje[]
  // Id persistido «<conversación>:<mensaje>»; versionDe guarda el del mensaje.
  const propio = (f: FilaMensaje) => (f.id.startsWith(`${conversacionId}:`) ? f.id.slice(conversacionId.length + 1) : f.id)
  let i = documento.id ? filas.findLastIndex((f) => f.rol === 'asistente' && (f.id === documento.id || propio(f) === documento.id)) : -1
  if (i < 0 && documento.texto) i = filas.findLastIndex((f) => f.rol === 'asistente' && f.texto === documento.texto)
  if (i < 0) return { estado: 'no_encontrado' }
  for (let pasos = 0; i >= 0 && pasos < 50; pasos++) {
    // Mensaje del docente que originó esta versión.
    for (let j = i - 1; j >= 0; j--) {
      if (filas[j].rol === 'asistente') continue
      const d = destinoExplicito(filas[j].texto ?? '')
      if (d) return { estado: 'leido', destino: d }
      break
    }
    const origen = filas[i].contenido?.versionDe
    if (typeof origen !== 'string' || !origen) return { estado: 'leido', destino: null }
    i = filas.findLastIndex((f, k) => k < i && f.rol === 'asistente' && propio(f) === origen)
  }
  return { estado: 'leido', destino: null }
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
