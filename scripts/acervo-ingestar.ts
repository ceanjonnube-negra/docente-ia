// scripts/acervo-ingestar.ts
//
// Corrida de ingestión del acervo educativo (F1). Lee el estado actual
// (JSON exportado de acervo_documentos), procesa solo lo pendiente y escribe
// un lote SQL transaccional y un reporte. La escritura la aplica el
// procedimiento de base de datos del entorno (E2E), nunca este script.
//
// Uso: npx tsx scripts/acervo-ingestar.ts --estado estado.json --salida lote.sql --reporte reporte.json [--forzar] [--identidades a,b]

import { readFileSync, writeFileSync } from 'node:fs'
import { CATALOGO_ACERVO } from '../lib/acervo/catalogo'
import { planificar, procesar, sqlDelLote, type EstadoAcervo, type ResultadoEntrada } from '../lib/acervo/ingestar'

const arg = (n: string) => { const i = process.argv.indexOf(`--${n}`); return i > 0 ? process.argv[i + 1] : undefined }
const estado = JSON.parse(readFileSync(arg('estado')!, 'utf8') || '[]') as EstadoAcervo
const pendientes = planificar(CATALOGO_ACERVO, estado, { forzar: process.argv.includes('--forzar'), identidades: arg('identidades')?.split(',') })
console.log(`catálogo=${CATALOGO_ACERVO.length} pendientes=${pendientes.length}`)
;(async () => {
  const resultados: ResultadoEntrada[] = []
  const tiempos: Record<string, number> = {}
  // Por lotes de 3 descargas simultáneas.
  for (let i = 0; i < pendientes.length; i += 3) {
    const lote = pendientes.slice(i, i + 3)
    const r = await Promise.all(lote.map(async (e) => { const t0 = Date.now(); const x = await procesar(e); tiempos[e.identidad] = Date.now() - t0; return x }))
    resultados.push(...r)
    for (const x of r) console.log(x.tipo === 'indexado' ? `  ✓ ${x.fila.identidad} fragmentos=${x.fragmentos.length} paginas=${x.fila.paginas} ciclo=${x.fila.ciclo ?? '-'} ms=${tiempos[x.fila.identidad]}` : `  ✗ ${x.entrada.identidad}: ${x.motivo}`)
  }
  const { sql, resumen } = sqlDelLote(resultados, estado)
  writeFileSync(arg('salida')!, sql)
  writeFileSync(arg('reporte')!, JSON.stringify({ resumen, tiempos, bytesSql: sql.length, filas: resultados.filter((r) => r.tipo === 'indexado').map((r) => r.tipo === 'indexado' ? { ...r.fila, fragmentos: r.fragmentos.length, caracteres: r.fragmentos.reduce((a, f) => a + f.texto.length, 0) } : null) }, null, 2))
  console.log(`sql=${sql.length} bytes`)
})()
