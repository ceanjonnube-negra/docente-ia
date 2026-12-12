// app/api/vigilancia/diagnostico/route.ts
//
// Diagnóstico TEMPORAL de recuperación desde el runtime real de Vercel
// (etapa 2): descarga y analiza cada fuente con la capa segura, sin base de
// datos ni Storage, y reporta estado, tiempo, tamaño y número de
// publicaciones (nunca contenido ni secretos). Solo en Preview: en
// Production y en local responde 404. El acceso al Preview ya exige la
// sesión de Vercel del equipo (protección de despliegues).

import { analizarDofIndice, analizarDofSumario, analizarListadoGobMx, analizarPaginaHuella, analizarPeriodicoNayarit, analizarRss } from '@/lib/vigilancia/analizadores'
import { descargarSeguro, ErrorDescarga } from '@/lib/vigilancia/descargaSegura'
import { FUENTES_OFICIALES } from '@/lib/vigilancia/fuentes'
import Anthropic from '@anthropic-ai/sdk'
import { MODELOS_VIGILANCIA } from '@/lib/vigilancia/modelos'
import { CONFIG_IA } from '@/lib/vigilancia/procesadorIA'
import { extraerPaginas, segmentar } from '@/lib/vigilancia/textoOficial'

// ?modelos=1 (etapa 3A): disponibilidad real de los modelos con la API de
// modelos (no genera tokens) usando SOLO la clave propia de la vigilancia,
// y los límites efectivos. Nunca muestra la clave.
// ?pdf=1: extracción de un PDF oficial real en el runtime (sin base ni IA).
async function diagnosticoPdf(): Promise<Response> {
  const url = 'https://periodicooficial.nayarit.gob.mx/descargar_pdf.php?archivo=' + encodeURIComponent('D 061126 (04)') + '.pdf'
  const t0 = Date.now()
  try {
    const r = await descargarSeguro(url, { hosts: new Set(['periodicooficial.nayarit.gob.mx']), tiposPermitidos: /^application\/pdf/i, maxBytes: 5 * 1024 * 1024, tiempoMs: 20_000 })
    const { paginas } = await extraerPaginas(r.cuerpo, r.tipoContenido, url)
    const unidades = segmentar(paginas)
    const cuerpo = { ok: true, ms: Date.now() - t0, paginas: paginas.length, unidades: unidades.length, encabezados: unidades.map((u) => u.encabezado).filter(Boolean) }
    console.log(`[VIGILANCIA_PDF] ${JSON.stringify(cuerpo)}`)
    return Response.json(cuerpo, { headers: { 'Cache-Control': 'no-store' } })
  } catch (e) {
    const cuerpo = { ok: false, ms: Date.now() - t0, error: (e as Error).message.slice(0, 200) }
    console.log(`[VIGILANCIA_PDF] ${JSON.stringify(cuerpo)}`)
    return Response.json(cuerpo, { status: 500, headers: { 'Cache-Control': 'no-store' } })
  }
}

async function diagnosticoModelos(): Promise<Response> {
  const clave = process.env.VIGILANCIA_ANTHROPIC_API_KEY
  const entorno = { vercel_env: process.env.VERCEL_ENV, rama: process.env.VERCEL_GIT_COMMIT_REF, commit: process.env.VERCEL_GIT_COMMIT_SHA?.slice(0, 7), ia_activa: process.env.VIGILANCIA_IA_ACTIVA === '1', clave_vigilancia_presente: !!clave, supabase_proyecto: (process.env.NEXT_PUBLIC_SUPABASE_URL ?? '').match(/^https:\/\/([a-z0-9]+)\.supabase\.co/)?.[1] ?? null }
  const modelos = clave
    ? await Promise.all([...new Set(Object.values(MODELOS_VIGILANCIA))].map(async (id) => {
        try { const m = await new Anthropic({ apiKey: clave, maxRetries: 1, timeout: 20_000 }).models.retrieve(id); return { id, disponible: m.id === id, nombre: m.display_name } }
        catch (e) { return { id, disponible: false, error: `${(e as { status?: number }).status ?? ''} ${(e as Error).message.slice(0, 120)}` } }
      }))
    : []
  const cuerpo = { entorno, modelos, limites: CONFIG_IA }
  console.log(`[VIGILANCIA_MODELOS] ${JSON.stringify(cuerpo)}`)
  return Response.json(cuerpo, { headers: { 'Cache-Control': 'no-store' } })
}

export const runtime = 'nodejs'
export const maxDuration = 120

export async function GET(request: Request): Promise<Response> {
  if (process.env.VERCEL_ENV !== 'preview') return new Response('No disponible.', { status: 404 })
  if (new URL(request.url).searchParams.get('modelos') === '1') return diagnosticoModelos()
  if (new URL(request.url).searchParams.get('pdf') === '1') return diagnosticoPdf()
  const hoy = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Mexico_City' }).format(new Date())
  const [a, m, d] = hoy.split('-')
  const resultados = await Promise.all(FUENTES_OFICIALES.map(async (f) => {
    const t0 = Date.now()
    // Las fuentes inactivas también se prueban (p. ej. TLS de SEPEN), sin activarlas.
    const hosts = new Set([f.host])
    try {
      const url = f.analizador === 'dof_indice' ? `${f.url}?year=${a}&month=${m}&day=${d}&edicion=MAT` : f.url
      const extra = f.analizador === 'periodico_na' ? { metodo: 'POST' as const, cuerpoFormulario: { tipo: 'fecha', datos: `fecha=${hoy}`, pagina: '1' } } : {}
      const r = await descargarSeguro(url, { hosts, tiposPermitidos: f.tiposPermitidos, maxBytes: 5 * 1024 * 1024, tiempoMs: 20_000, ...extra })
      const n = f.analizador === 'dof_sumario' ? analizarDofSumario(r.cuerpo).length
        : f.analizador === 'dof_indice' ? analizarDofIndice(r.cuerpo, 'MAT').length
        : f.analizador === 'gobmx_listado' ? analizarListadoGobMx(r.cuerpo, f.nombre).length
        : f.analizador === 'rss' ? analizarRss(r.cuerpo, f.clave, f.nombre).length
        : f.analizador === 'periodico_na' ? analizarPeriodicoNayarit(r.cuerpo).total
        : analizarPaginaHuella(r.cuerpo, f.url).length
      return { fuente: f.clave, activa: f.activa, ok: true, estado: r.estado, ms: Date.now() - t0, bytes: r.cuerpo.length, publicaciones: n }
    } catch (e) {
      return { fuente: f.clave, activa: f.activa, ok: false, ms: Date.now() - t0, error: e instanceof ErrorDescarga ? e.codigo : 'analisis', detalle: (e instanceof Error ? e.message : String(e)).slice(0, 160) }
    }
  }))
  console.log(`[VIGILANCIA_DIAGNOSTICO] node=${process.version} region=${process.env.VERCEL_REGION ?? '-'} ${JSON.stringify(resultados)}`)
  return Response.json({ node: process.version, region: process.env.VERCEL_REGION ?? null, fecha: hoy, resultados }, { headers: { 'Cache-Control': 'no-store' } })
}
