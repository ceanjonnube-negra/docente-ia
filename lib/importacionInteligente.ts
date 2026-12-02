import type { SupabaseClient } from '@supabase/supabase-js'

// Sin número de lista: no se guarda (posición derivada del roster, ver
// obtenerRosterConPosicion); la tabla de revisión solo numera sus filas.
export type AlumnoPreview = {
  nombre: string
  curp: string | null
  sexo: string | null
  duplicado?: boolean
}

export type Fase = 'analizando' | 'identificando' | 'comparando' | 'preparando'

export const FASES: Fase[] = ['analizando', 'identificando', 'comparando', 'preparando']

export const MENSAJE_FASE: Record<Fase, string> = {
  analizando: 'Analizando archivos...',
  identificando: 'Identificando alumnos...',
  comparando: 'Comparando información...',
  preparando: 'Preparando revisión...',
}

const esperar = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms))

export function necesitaAtencion(a: AlumnoPreview): boolean {
  return !a.nombre.trim() || !a.curp || !a.sexo || !!a.duplicado
}

function esHeic(archivo: File): boolean {
  return /\.hei[cf]$/i.test(archivo.name) || archivo.type === 'image/heic' || archivo.type === 'image/heif'
}

export async function convertirHeicSiNecesario(
  nuevos: FileList | File[],
  onErrorConversion: (mensaje: string) => void
): Promise<File[]> {
  const listos: File[] = []
  for (const archivo of Array.from(nuevos)) {
    if (!esHeic(archivo)) {
      listos.push(archivo)
      continue
    }
    try {
      const heic2any = (await import('heic2any')).default
      const convertido = await heic2any({ blob: archivo, toType: 'image/jpeg', quality: 0.9 })
      const blob = Array.isArray(convertido) ? convertido[0] : convertido
      listos.push(new File([blob], archivo.name.replace(/\.hei[cf]$/i, '.jpg'), { type: 'image/jpeg' }))
    } catch {
      onErrorConversion(`No se pudo convertir "${archivo.name}" (HEIC).`)
    }
  }
  return listos
}

// Analiza todos los archivos en paralelo, los combina como un solo conjunto
// (evitando duplicados por nombre normalizado) y avanza por fases amigables.
export async function analizarArchivos(
  archivos: File[],
  callbacks: {
    onFase: (fase: Fase) => void
    onProgreso: (completados: number, total: number) => void
  },
  sb: SupabaseClient,
  institucionId: string
): Promise<AlumnoPreview[]> {
  callbacks.onFase('analizando')
  let completados = 0
  callbacks.onProgreso(0, archivos.length)

  // FASE 1A — "Protección de endpoints críticos": /api/importar-alumnos
  // ahora exige sesión válida. Un solo access_token para todas las
  // llamadas en paralelo de abajo (misma sesión, no cambia entre
  // archivos de un mismo análisis).
  const { data: { session } } = await sb.auth.getSession()
  if (!session?.access_token) {
    throw new Error('No se encontró una sesión activa. Inicia sesión de nuevo.')
  }

  const resultadosPorArchivo = await Promise.all(
    archivos.map(async (archivo) => {
      const formData = new FormData()
      formData.append('archivo', archivo)
      const res = await fetch('/api/importar-alumnos', {
        method: 'POST',
        headers: { Authorization: `Bearer ${session.access_token}` },
        body: formData,
      })
      const data = await res.json()
      completados += 1
      callbacks.onProgreso(completados, archivos.length)
      if (!res.ok) throw new Error(data.error || `No se pudo analizar "${archivo.name}".`)
      return (data.alumnos || []) as AlumnoPreview[]
    })
  )

  callbacks.onFase('identificando')
  await esperar(400)

  const normalizar = (s: string) =>
    s.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').trim()

  const combinados: AlumnoPreview[] = []
  for (const detectadosEnArchivo of resultadosPorArchivo) {
    for (const detectado of detectadosEnArchivo) {
      if (!detectado.nombre?.trim()) continue
      const yaCombinado = combinados.some((c) => normalizar(c.nombre) === normalizar(detectado.nombre))
      // Solo los datos que se revisan y se guardan (el análisis puede traer
      // un numero_lista del documento; no se conserva).
      if (!yaCombinado) combinados.push({ nombre: detectado.nombre, curp: detectado.curp ?? null, sexo: detectado.sexo ?? null })
    }
  }

  callbacks.onFase('comparando')

  // Compara la CURP detectada contra los alumnos ya registrados en esta
  // institución, para no permitir altas duplicadas de un mismo alumno.
  const { data: alumnosExistentes } = await sb
    .from('alumnos')
    .select('curp')
    .eq('institucion_id', institucionId)
    .not('curp', 'is', null)

  const curpsExistentes = new Set(
    (alumnosExistentes || []).map((a: { curp: string }) => a.curp.trim().toUpperCase())
  )

  const combinadosConDuplicados = combinados.map((c) => ({
    ...c,
    duplicado: !!c.curp && curpsExistentes.has(c.curp.trim().toUpperCase()),
  }))

  await esperar(400)
  callbacks.onFase('preparando')
  await esperar(300)

  return combinadosConDuplicados
}

export type GrupoParaImportar = {
  id: string
  institucion_id: string
  docente_id: string
  ciclo_escolar_id: string
}

// Alumno permanente (solo identidad); su relación con el grupo vive
// únicamente en inscripciones (alumno + grupo + ciclo escolar) — Decisión 11.
// La escritura ocurre por completo en la RPC importar_alumnos_a_grupo
// (SECURITY DEFINER, una sola transacción: todo el lote o nada). Valida que
// el grupo sea del docente autenticado y deriva de él docente, escuela y
// ciclo; del cliente solo toma nombre, CURP y sexo. Las tablas no admiten
// altas directas del cliente (RLS de alumnos e inscripciones).
export async function guardarAlumnosImportados(
  sb: SupabaseClient,
  grupo: GrupoParaImportar,
  alumnosValidos: AlumnoPreview[]
): Promise<{ error: string | null }> {
  const { error } = await sb.rpc('importar_alumnos_a_grupo', {
    p_grupo_id: grupo.id,
    p_alumnos: alumnosValidos.map((a) => ({ nombre: a.nombre.trim(), curp: a.curp, sexo: a.sexo })),
  })

  if (error) {
    // P0001: mensaje propio de la RPC, ya redactado para el docente
    // (CURP repetida, nombre vacío, demasiados alumnos…). 23505: nombre
    // repetido para el mismo docente (alumnos_nombre_docente_id_key).
    if (error.code === 'P0001' && error.message) return { error: `${error.message} No se guardó ningún alumno.` }
    if (error.code === '23505') return { error: 'Ya tienes un alumno registrado con ese nombre. No se guardó ningún alumno.' }
    return { error: 'Ocurrió un error al guardar los alumnos. Intenta de nuevo.' }
  }

  return { error: null }
}
