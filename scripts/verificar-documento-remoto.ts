// scripts/verificar-documento-remoto.ts
//
// Regla canónica del documento vigente: los eventos documentales sin texto
// (versiones, restauraciones y selecciones históricas) reconstruyen el mismo
// vigente que los mensajes completos. La resolución de documentos nombrados
// (antes P3a/P3b en el cliente) es del servidor: ver
// scripts/verificar-resolucion-documental.ts.
//
// Se ejecuta con `npx tsx scripts/verificar-documento-remoto.ts`.

// Módulo (no script global): sus nombres no chocan con otros scripts.
export {}

let fallos = 0
function verificar(condicion: boolean, mensaje: string) {
  console.log(`${condicion ? '✓' : '✗'} ${mensaje}`)
  if (!condicion) fallos++
}

process.env.NEXT_PUBLIC_SUPABASE_URL ??= 'http://supabase.invalid'
process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY ??= 'clave-ficticia'

type Mensaje = { id: string; rol: 'usuario' | 'asistente'; texto: string; creadoEn: number; [k: string]: unknown }

async function main() {
  const p = await import('../lib/asistente/persistencia')
  const CITATORIO = (n: number, motivo = 'A PADRES') => `📨 CITATORIO ${motivo}\n\nTexto ficticio sin datos de alumnos. Fecha: ${n} de mayo.`
  const EXAMEN = (n: number) => `📝 EXAMEN DE FRACCIONES\n\nPregunta ficticia ${n}.`
  const REPORTE = (n: number) => `📊 REPORTE DE LECTURA\n\nVersión ficticia ${n}.`
  let base = Date.now() - 10 * 86400000
  const doc = (id: string, texto: string, extra: Record<string, unknown> = {}): Mensaje => ({ id, rol: 'asistente', texto, creadoEn: base++, ...extra })

  // ---- 1. Regla canónica: el índice reconstruye lo mismo que los mensajes completos ----
  {
    const a1 = doc('eq-a1', CITATORIO(1)); const a2 = doc('eq-a2', CITATORIO(2), { versionDe: 'eq-a1', documentoRaizId: 'eq-a1' })
    const r1 = doc('eq-r1', 'Volví a la versión anterior del documento.', { restauraVersion: 'eq-a1', documentoRaizId: 'eq-a1' })
    const b1 = doc('eq-b1', REPORTE(1)); const s1: Mensaje = { id: 'eq-s1', rol: 'usuario', texto: 'Regresa al reporte', creadoEn: base++, documentoDestinoId: 'eq-b1' }
    const x1 = doc('eq-x1', 'Volví a la versión anterior del documento.', { restauraVersion: 'eq-perdida', documentoRaizId: 'eq-b1' })
    const e1 = doc('eq-e1', EXAMEN(1))
    const todos = [a1, a2, r1, b1, s1, x1, e1] as never[]
    const completo = p.documentosDeConversacion(todos).map((d) => [d.raiz, d.id, !!d.noRecuperado])
    const indice = todos.slice(0, 5).flatMap((m) => p.eventoDocumentalDe(m) ?? [])
    const parcial = p.documentosDeConversacion(todos.slice(5), indice).map((d) => [d.raiz, d.id, !!d.noRecuperado])
    const vigentes = [todos.slice(0, 3), todos.slice(0, 5), todos.slice(0, 6), todos].map((ms) => JSON.stringify(p.resolverDocumentoVigente(ms)?.documento.id) + JSON.stringify(p.vigenteDeEventos((ms as Mensaje[]).flatMap((m) => p.eventoDocumentalDe(m as never) ?? []))?.id))
    verificar(JSON.stringify(completo) === JSON.stringify([['eq-a1', 'eq-a1', false], ['eq-b1', 'eq-perdida', true], ['eq-e1', 'eq-e1', false]]) && JSON.stringify(parcial) === JSON.stringify(completo)
      && vigentes.every((v) => { const [x, y] = v.split('"').filter((t) => t.startsWith('eq-')); return x === y }), '1a. Una sola regla: con eventos del índice (sin texto) se obtiene el mismo vigente por documento que con los mensajes completos (restauración, selección y versión perdida)')
  }

  // Secciones 2–8 (P3b en el CLIENTE: índice documental, ordinales, más de 30
  // candidatos, títulos repetidos, fallos del índice) retiradas: la
  // resolución de documentos nombrados es del SERVIDOR sobre el historial
  // canónico paginado. Sus equivalentes están en
  // scripts/verificar-resolucion-documental.ts (J–M) y la paginación en
  // scripts/verificar-contrato-documental.ts (K).

  console.log('')
  if (fallos > 0) {
    console.error(`${fallos} prueba(s) fallaron.`)
    process.exit(1)
  }
  console.log('Todas las pruebas pasaron.')
  process.exit(0)
}

main().catch((err) => {
  console.error(err)
  process.exit(1)
})
