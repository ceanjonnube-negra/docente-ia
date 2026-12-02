// 4C — Defecto 2: importación atómica por RPC y resolución de alumnos por
// inscripción (relación canónica). Sin red ni IA: cliente simulado.
//   npx tsx scripts/verificar-importacion-canonica.ts

import { readFileSync, readdirSync, statSync } from 'node:fs'
import { join } from 'node:path'
import type { SupabaseClient } from '@supabase/supabase-js'

let fallos = 0
let total = 0
function verificar(ok: boolean, nombre: string) {
  total++
  if (!ok) fallos++
  console.log(`${ok ? '✓' : '✗'} ${nombre}`)
}

type Fila = Record<string, unknown>
// Cliente simulado: inscripciones con alumno embebido (RLS ya aplicada), RPC y altas registradas.
function cliente(tablas: Record<string, Fila[]>, rpc?: (nombre: string, args: Record<string, unknown>) => { data: unknown; error: unknown }) {
  const consultas: { tabla: string; filtros: [string, unknown][] }[] = []
  const altas: { tabla: string; filas: Fila[] }[] = []
  const llamadasRpc: { nombre: string; args: Record<string, unknown> }[] = []
  const sb = {
    rpc: async (nombre: string, args: Record<string, unknown>) => { llamadasRpc.push({ nombre, args }); return rpc ? rpc(nombre, args) : { data: null, error: null } },
    from: (tabla: string) => {
      const c = { tabla, filtros: [] as [string, unknown][] }
      consultas.push(c)
      const q: Record<string, unknown> = {
        select: () => q,
        eq: (k: string, v: unknown) => { c.filtros.push([k, v]); return q },
        single: async () => ({ data: (tablas[tabla] ?? []).find((f) => c.filtros.every(([k, v]) => f[k] === v)) ?? null, error: null }),
        insert: async (filas: Fila[]) => { altas.push({ tabla, filas }); return { error: null } },
        then: (ok: (v: unknown) => unknown) => Promise.resolve({ data: (tablas[tabla] ?? []).filter((f) => c.filtros.every(([k, v]) => f[k] === v)), error: null }).then(ok),
      }
      return q
    },
  }
  return { sb: sb as unknown as SupabaseClient, consultas, altas, llamadasRpc }
}

const GA = 'grupo-a', GB = 'grupo-b'
const ins = (id: string, grupo: string, alumno: string, nombre: string, estatus = 'activo') => ({ id, grupo_id: grupo, estatus, alumnos: { id: alumno, nombre, curp: null, sexo: 'H', fecha_nacimiento: null } })
// Ningún alumno tiene grupo_id (como los creados por la RPC); uno está en los dos grupos por historial.
const INSCRIPCIONES = [
  ins('i1', GA, 'a1', 'Ana Hernández García'),
  ins('i2', GA, 'a2', 'Diego López Pérez'),
  ins('i3', GA, 'a3', 'Valeria Cruz Flores'),
  ins('i4', GB, 'b1', 'Santiago Ruiz Díaz'),
  ins('i5', GA, 'a9', 'Mateo Baja Torres', 'baja'),
]

;(async () => {
  process.env.NEXT_PUBLIC_SUPABASE_URL ??= 'https://ejemplo.supabase.co'
  process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY ??= 'x'
  const { guardarAlumnosImportados } = await import('../lib/importacionInteligente')
  const { resolverAlumnosPorNombre } = await import('../lib/emparejarAlumno')
  const { ejecutarRegistroEscolar } = await import('../lib/motorContexto')
  const grupo = { id: GA, institucion_id: 'inst', docente_id: 'doc', ciclo_escolar_id: 'ciclo' }

  // 1. Importación: una sola llamada a la RPC, sin altas directas; solo nombre, CURP y sexo.
  const ok = cliente({}, () => ({ data: 2, error: null }))
  const r1 = await guardarAlumnosImportados(ok.sb, grupo, [
    { nombre: '  Ana Hernández García ', curp: 'HEGA170101MSRRRNA1', sexo: 'M', duplicado: false },
    { nombre: 'Diego López Pérez', curp: null, sexo: 'H' },
  ])
  const args = ok.llamadasRpc[0]?.args as { p_grupo_id: string; p_alumnos: Fila[] } | undefined
  verificar(r1.error === null && ok.llamadasRpc.length === 1 && ok.llamadasRpc[0].nombre === 'importar_alumnos_a_grupo' && ok.consultas.length === 0 && ok.altas.length === 0, '1a. Importación: una sola llamada atómica a importar_alumnos_a_grupo; ninguna alta directa en alumnos ni inscripciones')
  verificar(args?.p_grupo_id === GA && JSON.stringify(args.p_alumnos) === JSON.stringify([{ nombre: 'Ana Hernández García', curp: 'HEGA170101MSRRRNA1', sexo: 'M' }, { nombre: 'Diego López Pérez', curp: null, sexo: 'H' }]), '1b. Envía solo el grupo y nombre (recortado), CURP y sexo; docente, escuela y ciclo los deriva la RPC')

  // 2. Errores claros y explícitos de que no se guardó nada.
  const err = async (e: { code: string; message: string }) => (await guardarAlumnosImportados(cliente({}, () => ({ data: null, error: e })).sb, grupo, [{ nombre: 'X', curp: null, sexo: 'H' }])).error
  verificar((await err({ code: 'P0001', message: 'Ya tienes un alumno registrado con esa CURP.' })) === 'Ya tienes un alumno registrado con esa CURP. No se guardó ningún alumno.', '2a. Error de la RPC (P0001): se muestra su mensaje y que no se guardó ningún alumno')
  verificar((await err({ code: '23505', message: 'duplicate key value violates unique constraint "alumnos_nombre_docente_id_key"' })) === 'Ya tienes un alumno registrado con ese nombre. No se guardó ningún alumno.', '2b. Nombre repetido (23505): mensaje claro, sin texto técnico')
  verificar((await err({ code: '42501', message: 'permission denied' })) === 'Ocurrió un error al guardar los alumnos. Intenta de nuevo.', '2c. Otro error: mensaje genérico (sin texto técnico)')

  // 3. Resolución por nombre: roster canónico (inscripciones activas del grupo), nunca alumnos.grupo_id.
  const c3 = cliente({ inscripciones: INSCRIPCIONES })
  const r3 = await resolverAlumnosPorNombre(c3.sb, GA, ['ana hernandez garcia', 'DIEGO LOPEZ PEREZ', 'Valeria  Cruz Flores', 'Santiago Ruiz Díaz', 'Mateo Baja Torres', 'Nombre Inexistente Zzz'])
  verificar(c3.consultas.length === 1 && c3.consultas[0].tabla === 'inscripciones' && JSON.stringify(c3.consultas[0].filtros) === JSON.stringify([['grupo_id', GA], ['estatus', 'activo']]), '3a. Lee inscripciones activas del grupo (no consulta alumnos por grupo_id)')
  verificar(r3[0].alumnoId === 'a1' && r3[1].alumnoId === 'a2' && r3[2].alumnoId === 'a3', '3b. Resuelve alumnos únicos y varios nombres a la vez (tolera acentos, mayúsculas y espacios)')
  verificar(r3[3].alumnoId === null && r3[4].alumnoId === null && r3[5].alumnoId === null, '3c. No devuelve alumnos de otro grupo, dados de baja ni inexistentes')

  // 3d–3l. Regla segura (fail closed): mismas palabras normalizadas, en cualquier orden, y un solo candidato.
  const GC = 'grupo-c'
  const ROSTER_C = [
    ins('c1', GC, 'ana-lopez', 'Ana Hernández López'),
    ins('c2', GC, 'gemelo-1', 'Luis Ramírez Torres'),
    ins('c3', GC, 'gemelo-2', 'Luis Ramirez Torres'),
    ins('c4', GC, 'maria', 'María Ruiz Díaz'),
    ins('c5', GC, 'luisa', 'Luisa Pérez Díaz'),
    ins('c6', GC, 'jose-luis', 'José Luis Ramírez Ruiz'),
    ins('c7', GC, 'valeria', 'Valeria Cruz Flores'),
    ins('c8', GC, 'diego', 'Diego López Pérez'),
    ins('c9', GC, 'diego-2', 'Diego López Peres'),
    ins('d1', GA, 'otro-grupo', 'Santiago Ruiz Díaz'),
  ]
  const resolver = async (nombres: string[]) => resolverAlumnosPorNombre(cliente({ inscripciones: ROSTER_C }).sb, GC, nombres)
  const id = async (nombre: string) => (await resolver([nombre]))[0].alumnoId
  verificar((await id('Ana Hernández López')) === 'ana-lopez' && (await id('ANA  HERNANDEZ lopez')) === 'ana-lopez' && (await id('López Hernández Ana')) === 'ana-lopez', '3d. Exacto, mayúsculas/acentos/espacios y orden de apellidos distinto: resuelto')
  verificar((await id('Ana Hernandez Garcia')) === null, '3e. «Ana Hernandez Garcia» frente a «Ana Hernández López» (apellido distinto): NO resuelto')
  verificar((await id('Luis Ramirez Torres')) === null, '3f. Dos alumnos con el mismo nombre normalizado: NO resuelto (nunca el primero por orden)')
  verificar((await id('Diego Lopez Perez')) === 'diego' && (await id('Diego Lopez Pere')) === null, '3g. Dos candidatos muy parecidos («Pérez»/«Peres»): solo el exacto; una lectura intermedia queda sin resolver')
  verificar((await id('Mario Ruiz Diaz')) === null && (await id('Luis Perez Diaz')) === null, '3h. «Mario»→«María» y «Luis»→«Luisa» (antes aceptados con 0.93 y 0.94): NO resueltos')
  verificar((await id('Jose Luis Ramirez')) === null && (await id('Valeria Cruz')) === null && (await id('Ana')) === null, '3i. Nombre parcial (falta un apellido o solo el nombre): NO resuelto')
  verificar((await id('Nombre Inexistente')) === null && (await id('')) === null, '3j. Nombre inexistente o vacío: NO resuelto')
  verificar((await id('Santiago Ruiz Díaz')) === null, '3k. Alumno idéntico de otro grupo (mismo docente): NO resuelto')
  verificar((await resolver(['Valeria Cruz Flores', 'Ana Hernandez Garcia', 'María Ruiz Díaz'])).map((r) => r.alumnoId).join() === 'valeria,,maria', '3l. Varios nombres a la vez: cada uno con su propia decisión')

  // 4. Registro escolar (paso determinista tras la extracción): alumno_id del roster canónico.
  const c4 = cliente({ inscripciones: INSCRIPCIONES, chat_ia_mapeos: [{ tipo: 'incidencia', activo: true, tabla_destino: 'incidencias', columnas: { grupo_id: true }, columnas_requeridas: ['alumno_id', 'tipo'] }] })
  const r4 = await ejecutarRegistroEscolar(c4.sb, 'doc', GA, 'incidencia', [{ nombre_alumno: 'valeria cruz flores', tipo: 'Conducta' }, { nombre_alumno: 'Santiago Ruiz Díaz', tipo: 'Conducta' }])
  const alta = c4.altas[0]
  verificar(r4.exito && r4.guardados === 1 && JSON.stringify(r4.noResueltos) === JSON.stringify(['Santiago Ruiz Díaz']) && alta?.tabla === 'incidencias' && alta.filas[0].alumno_id === 'a3' && alta.filas[0].grupo_id === GA && !('nombre_alumno' in alta.filas[0]), '4a. Registro escolar: guarda con el alumno_id del grupo activo y reporta como no resuelto al alumno de otro grupo')
  const mapeoEval = [{ tipo: 'calificacion', activo: true, tabla_destino: 'evaluaciones', columnas: {}, columnas_requeridas: ['alumno_id'] }]
  const c4b = cliente({ inscripciones: ROSTER_C, chat_ia_mapeos: mapeoEval })
  const r4b = await ejecutarRegistroEscolar(c4b.sb, 'doc', GC, 'calificacion', [{ nombre_alumno: 'Ana Hernandez Garcia', calificacion: 9 }, { nombre_alumno: 'Luis Ramirez Torres', calificacion: 8 }, { nombre_alumno: 'Mario Ruiz Diaz', calificacion: 7 }])
  verificar(!r4b.exito && r4b.guardados === 0 && c4b.altas.length === 0 && r4b.noResueltos?.length === 3, '4b. Registro escolar con nombres dudosos, ambiguos o de otra persona: no se guarda nada y se reportan los 3 como no resueltos')
  const c4c = cliente({ inscripciones: ROSTER_C, chat_ia_mapeos: mapeoEval })
  const r4c = await ejecutarRegistroEscolar(c4c.sb, 'doc', GC, 'calificacion', [{ nombre_alumno: 'maria ruiz diaz', calificacion: 10 }, { nombre_alumno: 'Luis Ramirez Torres', calificacion: 8 }])
  verificar(r4c.exito && r4c.guardados === 1 && c4c.altas[0]?.filas.length === 1 && c4c.altas[0].filas[0].alumno_id === 'maria' && JSON.stringify(r4c.noResueltos) === JSON.stringify(['Luis Ramirez Torres']), '4c. Mezcla: el alumno seguro se vincula y el ambiguo queda sin resolver (no se guarda en ninguno de los dos homónimos)')

  // 5. Ningún consumidor vuelve a leer alumnos por grupo_id ni a dar altas directas en alumnos o inscripciones.
  const archivos: string[] = []
  const recorrer = (d: string) => { for (const n of readdirSync(d)) { const p = join(d, n); if (statSync(p).isDirectory()) { if (n !== 'node_modules') recorrer(p) } else if (/\.(ts|tsx)$/.test(n)) archivos.push(p) } }
  for (const d of ['app', 'lib', 'components']) recorrer(d)
  // Cada consulta a alumnos: desde from('alumnos') hasta el siguiente from( o ;.
  const porGrupo = archivos.filter((f) => readFileSync(f, 'utf-8').split("from('alumnos')").slice(1).some((resto) => resto.split(/from\(|;/)[0].includes(".eq('grupo_id'")))
  const altasDirectas = archivos.filter((f) => /from\('(alumnos|inscripciones)'\)\s*\.(insert|upsert)\(/.test(readFileSync(f, 'utf-8')))
  verificar(porGrupo.length === 0, `5a. Ninguna consulta de alumnos filtra por alumnos.grupo_id (${porGrupo.join(', ') || 'ninguna'})`)
  verificar(altasDirectas.length === 0, `5b. Ninguna alta directa en alumnos o inscripciones desde la app (${altasDirectas.join(', ') || 'ninguna'})`)

  // 6. numero_lista no es canónico: ni la importación ni el Chat lo usan.
  const comp = readFileSync('components/ImportacionInteligente.tsx', 'utf-8')
  const imp = readFileSync('lib/importacionInteligente.ts', 'utf-8')
  const ruta = readFileSync('app/api/chat/route.ts', 'utf-8')
  const ses = readFileSync('lib/sesionContexto.ts', 'utf-8')
  verificar(!comp.includes('numero_lista') && comp.includes('{i + 1}</td>') && !/^\s*numero_lista/m.test(imp.slice(imp.indexOf('export type AlumnoPreview'), imp.indexOf('export type Fase'))), '6a. Importación: sin campo editable de número de lista; la tabla solo numera sus filas (1, 2, 3…)')
  verificar(!ruta.includes('numero_lista') && !ses.includes(".select('alumno_id, numero_lista") && ruta.includes('${a.posicion_lista}.') && ruta.includes('posición actual en orden alfabético, igual que la pantalla Lista'), '6b. Chat: lista con la posición actual de Lista (posicion_lista), nunca inscripciones.numero_lista')
  // La posición en el contexto del Chat frente a Lista se valida en E2E (base real).

  console.log(`\n${total - fallos}/${total} verificaciones correctas`)
  if (fallos) process.exit(1)
})()
