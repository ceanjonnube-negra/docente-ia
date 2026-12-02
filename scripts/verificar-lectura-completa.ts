// 4C — lectura completa de asistencia de grupo (lib/lecturaCompleta.ts).
// Sin red ni IA: constructor de consultas simulado con tope de filas por
// respuesta (como max_rows de Supabase). Verifica que nunca se entregue una
// muestra truncada.
//   npx tsx scripts/verificar-lectura-completa.ts

import { readFileSync } from 'node:fs'
import { leerTodasLasFilas, FILAS_POR_PAGINA, type ConsultaPaginable } from '../lib/lecturaCompleta'

let fallos = 0
let total = 0
function verificar(ok: boolean, nombre: string) {
  total++
  if (!ok) fallos++
  console.log(`${ok ? '✓' : '✗'} ${nombre}`)
}

type Fila = { id: string; n: number }
const filas = (n: number): Fila[] => Array.from({ length: n }, (_, i) => ({ id: `id-${String(i).padStart(6, '0')}`, n: i })).sort(() => Math.random() - 0.5)

// Simula PostgREST: orden por id, gt, limit y un tope de filas por respuesta.
function tabla(datos: Fila[], opciones: { tope?: number; error?: unknown; sinConteo?: boolean; cursorFijo?: boolean } = {}) {
  const llamadas: { gt: string | null; limit: number | null; conteo: boolean }[] = []
  const consulta = (conConteo: boolean): ConsultaPaginable<Fila> => {
    const estado = { gt: null as string | null, limit: null as number | null }
    const q: ConsultaPaginable<Fila> = {
      gt: (_c, v) => { estado.gt = v; return q },
      order: () => q,
      limit: (n) => { estado.limit = n; return q },
      then: (ok, mal) => {
        llamadas.push({ ...estado, conteo: conConteo })
        if (opciones.error) return Promise.resolve({ data: null, error: opciones.error, count: null }).then(ok, mal)
        let r = [...datos].sort((a, b) => (a.id < b.id ? -1 : 1))
        if (estado.gt && !opciones.cursorFijo) r = r.filter((f) => f.id > estado.gt!)
        r = r.slice(0, Math.min(estado.limit ?? Infinity, opciones.tope ?? 1000))
        return Promise.resolve({ data: r, error: null, count: conConteo && !opciones.sinConteo ? datos.length : null }).then(ok, mal)
      },
    }
    return q
  }
  return { consulta, llamadas }
}

;(async () => {
  // 1. Casos de tamaño (incluye el escenario real: 1 300 y 13 000).
  for (const [n, paginas] of [[0, 1], [2, 1], [999, 1], [1000, 1], [1001, 2], [1300, 2], [13000, 13]] as const) {
    const t = tabla(filas(n))
    const r = await leerTodasLasFilas(t.consulta)
    const ids = new Set(r.map((f) => f.id))
    verificar(r.length === n && ids.size === n && t.llamadas.length === paginas && t.llamadas[0].conteo && t.llamadas.slice(1).every((l) => !l.conteo && l.gt) && t.llamadas.every((l) => l.limit === FILAS_POR_PAGINA), `1. ${n} filas → ${r.length} completas, sin duplicados, en ${t.llamadas.length} consulta(s) (conteo solo en la primera)`)
  }

  // 2. Servidor con tope menor que la página pedida: sigue hasta el conteo exacto.
  const corto = tabla(filas(1300), { tope: 250 })
  const rc = await leerTodasLasFilas(corto.consulta)
  verificar(rc.length === 1300 && corto.llamadas.length === 6, `2. Tope del servidor de 250 filas: 1300 completas en ${corto.llamadas.length} consultas (no se detiene en la primera página corta)`)

  // 3. Sin pérdida silenciosa: error, conteo ausente, cursor que no avanza, demasiadas páginas.
  const falla = async (t: ReturnType<typeof tabla>, porPagina?: number) => { try { await leerTodasLasFilas(t.consulta, porPagina); return null } catch (e) { return e } }
  const eRed = await falla(tabla(filas(10), { error: new Error('red') }))
  const eConteo = await falla(tabla(filas(10), { sinConteo: true }))
  const eCursor = await falla(tabla(filas(1300), { cursorFijo: true }))
  const ePaginas = await falla(tabla(filas(1200)), 1)
  verificar(eRed instanceof Error && eRed.message === 'red', '3a. Un error de la consulta se propaga (nunca devuelve lo leído hasta ahí)')
  verificar(eConteo instanceof Error && /LECTURA_INCOMPLETA: .*conteo/.test(eConteo.message), '3b. Sin conteo exacto: error (no puede comprobar que esté completa)')
  verificar(eCursor instanceof Error && /cursor/.test(eCursor.message), '3c. Cursor que no avanza: error (protección contra ciclos)')
  verificar(ePaginas instanceof Error && /máximo de 1000 páginas/.test(ePaginas.message), '3d. Más del máximo de páginas: error (nunca un resultado parcial)')

  // 4. Los tres consumidores usan el lector compartido; el resumen diario sigue filtrando por fecha.
  const lista = readFileSync('app/dashboard/lista/page.tsx', 'utf-8')
  const motor = readFileSync('lib/motorContexto.ts', 'utf-8')
  const expediente = readFileSync('lib/seguimiento/expedienteAlumno.ts', 'utf-8')
  const sinPaginar = (src: string) => [...src.matchAll(/from\('asistencia_registro'\)\s*\.select\('[^']*'[^)]*\)\s*\.(in|eq)\('(inscripcion_id|inscripciones\.grupo_id)'[^\n]*\n(?![^\n]*\.eq\('fecha')/g)].filter((m) => !src.slice(Math.max(0, m.index! - 200), m.index).includes('leerTodasLasFilas'))
  verificar(lista.includes("leerTodasLasFilas<RegistroAsistencia>") && motor.includes('leerTodasLasFilas<{ id: string; inscripcion_id: string; estatus: string; fecha: string }>') && expediente.includes("leerTodasLasFilas<{ id: string; inscripcion_id: string; fecha: string; estatus: string | null }>"), '4a. Lista, ranking del Chat y expediente grupal leen la asistencia con el lector compartido')
  verificar(/\.eq\('fecha', fecha\)\s*\.in\('inscripcion_id', inscripcionIds\)/.test(motor), '4b. El resumen diario del Chat conserva su consulta filtrada por fecha (un registro por alumno)')
  verificar(lista.includes("setMensaje('No se pudo cargar la asistencia del grupo.')"), '4c. Lista muestra un error claro si la lectura completa falla (no cifras parciales)')
  verificar(sinPaginar(lista).length === 0 && sinPaginar(motor).length === 0 && sinPaginar(expediente).length === 0, '4d. No queda ninguna lectura de asistencia de grupo completa sin paginar en los tres archivos')

  console.log(`\n${total - fallos}/${total} verificaciones correctas`)
  if (fallos) process.exit(1)
})()
