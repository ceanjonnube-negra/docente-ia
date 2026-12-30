// Doble de prueba del cliente de servidor para sellar_procedencia_version
// (migración 20261231000006), sobre la tabla planeacion_versiones de los
// clientes falsos de las suites. Reproduce la semántica que prueba
// scripts/verificar-procedencia-version-sql.sh: versión del docente, con
// contenido, huella SHA-256 del contenido, una sola escritura e
// idempotencia ante un reintento idéntico. `fallos` simula errores
// transitorios (de red o de la base) antes de responder.
import { createHash } from 'node:crypto'
import type { SupabaseClient } from '@supabase/supabase-js'

type Fila = Record<string, unknown>
const canonico = (v: unknown): string => JSON.stringify(v, (_k, x) => (x && typeof x === 'object' && !Array.isArray(x) ? Object.fromEntries(Object.entries(x as Fila).sort(([a], [b]) => a.localeCompare(b))) : x))

export function servidorDeSellado(versiones: () => Fila[], opciones: { fallos?: number } = {}) {
  let fallos = opciones.fallos ?? 0
  const llamadas: string[] = []
  const rpc = async (nombre: string, a: { p_docente_id: string; p_version_id: string; p_huella: string; p_procedencia: unknown }) => {
    if (nombre !== 'sellar_procedencia_version') return { data: null, error: { message: `rpc desconocida ${nombre}` } }
    if (fallos > 0) { fallos--; llamadas.push('error'); return { data: null, error: { message: 'fallo transitorio' } } }
    const v = versiones().find((x) => x.id === a.p_version_id && x.docente_id === a.p_docente_id)
    const resultado = !v ? 'version_invalida'
      : typeof v.contenido !== 'string' ? 'sin_contenido'
      : createHash('sha256').update(v.contenido, 'utf8').digest('hex') !== a.p_huella ? 'huella_distinta'
      : v.procedencia != null ? (v.procedencia_huella === a.p_huella && canonico(v.procedencia) === canonico(a.p_procedencia) ? 'ya_sellada' : 'sellada_distinta')
      : 'sellada'
    if (resultado === 'sellada') Object.assign(v!, { procedencia: JSON.parse(JSON.stringify(a.p_procedencia)), procedencia_huella: a.p_huella })
    llamadas.push(resultado)
    return { data: { resultado }, error: null }
  }
  return { servidor: { rpc } as unknown as SupabaseClient, llamadas }
}
