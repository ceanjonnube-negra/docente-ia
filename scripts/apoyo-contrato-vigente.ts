// Contratos VIGENTES para los dobles de las suites (sin red ni IA): los dobles
// emulan la base y Storage con lo que el código de hoy exige, no con una
// migración o un formato de archivo que ya quedaron atrás.
//   - clavesContenidoVigentes: la lista cerrada de claves de p_contenido de la
//     ÚLTIMA definición de completar_turno_chat en supabase/migrations.
//   - rutaArchivoVigente: la ruta en Storage de un archivo generado con la versión
//     editorial vigente (lib/documentGen/versionEditorial.ts).

import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { nombreConVersionEditorial } from '../lib/documentGen/versionEditorial'

const PATRON_CLAVES = /jsonb_object_keys\(p_contenido\) k where k not in \(([^)]*)\)/

export function clavesContenidoVigentes(raiz: string): string[] {
  const dir = join(raiz, 'supabase/migrations')
  const definiciones = readdirSync(dir).filter((f) => f.endsWith('.sql')).sort()
    .map((f) => readFileSync(join(dir, f), 'utf8'))
    .filter((sql) => sql.includes('create or replace function public.completar_turno_chat') && PATRON_CLAVES.test(sql))
  const vigente = definiciones[definiciones.length - 1]
  if (!vigente) throw new Error('sin definición de completar_turno_chat en las migraciones')
  return [...(vigente.match(PATRON_CLAVES)?.[1] ?? '').matchAll(/'([A-Za-z]+)'/g)].map((m) => m[1])
}

export const rutaArchivoVigente = (docenteId: string, nombre: string) => `${docenteId}/1798000000000-${nombreConVersionEditorial(nombre)}`
