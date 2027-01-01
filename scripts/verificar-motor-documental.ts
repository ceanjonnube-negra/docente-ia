// scripts/verificar-motor-documental.ts
//
// Motor documental de versión (etapa 3): un solo servicio para entregar,
// recuperar, convertir y aprobar (lib/planeacion/archivosVersion.ts). Lo que
// las suites de siempre no cubren: el contrato del servicio común, su uso en
// ambas aprobaciones y la conservación del aviso de fuentes entre versiones.
// Las garantías con datos (mismo snapshot, reutilización, fallo parcial,
// versión anterior intacta) viven en verificar-archivos-version (6g–6i, 11) y
// verificar-identidad-academica (8a2–8a3), por la ruta real.
// Sin red ni IA.
//   npx tsx scripts/verificar-motor-documental.ts

import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { FORMATOS_DE_VERSION, formatosDeAprobacion, respuestaArchivosVersion, type ResultadoArchivoVersion } from '../lib/planeacion/archivosVersion'
import { avisosDeCalidad, estadoDeFuentes } from '../lib/verificacion/avisosCalidad'

let fallos = 0
let total = 0
function verificar(ok: boolean, nombre: string) {
  total++
  if (!ok) fallos++
  console.log(`${ok ? '✓' : '✗'} ${nombre}`)
}

const leer = (r: string) => readFileSync(join(__dirname, '..', r), 'utf-8')
const ruta = leer('app/api/chat/route.ts')
const servicio = leer('lib/planeacion/archivosVersion.ts')

// 1. Contrato del servicio común.
{
  verificar(FORMATOS_DE_VERSION.join() === 'word,pdf' && formatosDeAprobacion(['pdf', 'pdf']).join() === 'pdf,word' && formatosDeAprobacion([null, 'excel' as never]).join() === 'word,pdf',
    '1a. Una versión aprobada se entrega en Word y PDF (formatos de una planeación); el pedido va primero y nada se repite ni se inventa')
  const archivo = (formato: 'word' | 'pdf'): ResultadoArchivoVersion => ({ tipo: 'archivo', formato, numero: 3, generado: false, archivo: { nombre: `P.${formato}`, url: 'https://x', urlVer: 'https://v', archivoId: formato } })
  const solo = respuestaArchivosVersion([archivo('word'), archivo('pdf')], { soloTarjetas: true })
  verificar(!/Aquí est/.test(solo) && (solo.match(/DOCUMENTO_ARCHIVO/g) ?? []).length === 2 && respuestaArchivosVersion([archivo('word')], { soloTarjetas: true }).startsWith('[[DOCUMENTO_ARCHIVO:'),
    '1b. En una aprobación, solo las tarjetas (la aprobación ya confirma con su propio mensaje)')
  verificar(!/anthropic|motorTexto|generateText|streamText|openai/i.test(servicio) && /export async function obtenerArchivosDeVersion/.test(servicio) && /for \(const formato of \[\.\.\.new Set\(formatos\)\]\) r\.push\(await obtenerArchivoDeVersion\(deps/.test(servicio),
    '1c. El servicio común recorre cada formato con el MISMO orquestador por versión (reserva, reutilización, procedencia sellada), sin IA')
}

// 2. Ambas aprobaciones comparten la responsabilidad documental.
{
  verificar(ruta.includes('${await documentosDeVersionAprobada({ ...aprobacionAjuste, formatosSolicitados: aprobacionAjuste.formatosSolicitados ?? [aprobacionAjuste.formatoSolicitado] }'),
    '2a. Aprobar un ajuste entrega los documentos de la versión nueva con el servicio común (antes: solo la hoja)')
  verificar(ruta.includes('if (!resultado.documentoPlaneacion && resultado.versionId) {') && ruta.includes("documentosDeVersionAprobada({ codigo: 'VERSION_PUBLICADA', numero: p.version, versionId: resultado.versionId }"),
    '2b. Primera aprobación: si su Word o PDF no quedó, el servicio común lo recupera de la versión 1 (sin repetir la aprobación)')
  verificar(!/archivoPedidoConAjuste/.test(ruta + servicio) && (ruta.match(/obtenerArchivosDeVersion\(dependenciasArchivoVersion\(supabaseRAG\)/g) ?? []).length === 1,
    '2c. Un solo camino de archivos de versión: sin el entregador de un solo formato y con un único punto de entrada en la ruta')
}

// 3. Avisos de calidad entre versiones: el de fuentes se conserva; ningún respaldo se hereda.
{
  const referencia = [{ tipo: 'oficial_externa', anclas: [] as string[] }]
  verificar(estadoDeFuentes({ fuentes: referencia, solicitadas: false, heredado: 'solo_referencias', reactivos: [] }) === 'solo_referencias' && estadoDeFuentes({ fuentes: referencia, solicitadas: false, heredado: null, reactivos: [] }) === null,
    '3a. Ajuste de una planeación (sin reactivos): el aviso «solo referencias» de su versión base se conserva aunque el docente no vuelva a pedir fuentes')
  verificar(avisosDeCalidad({ fuentes: 'solo_referencias' }).length === 1, '3b. El aviso conservado se presenta igual que en la versión base')
  verificar(ruta.includes('avisoFuentesDeLaBase = deLaBase?.calidad?.fuentes ?? null') && ruta.includes(': avisoFuentesDeLaBase') && !/avisoFuentesDeLaBase = deLaBase\?\.calidad\b(?!\?\.fuentes)/.test(ruta),
    '3c. Solo se hereda el aviso de FUENTES sellado en la versión base (nunca su revisión conceptual, que era de otro contenido)')
}

console.log(`\n${total - fallos}/${total} verificaciones correctas`)
process.exit(fallos ? 1 : 0)
