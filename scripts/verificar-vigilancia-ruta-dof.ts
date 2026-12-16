// Ruta fija del cron dof-sumario (sin red ni base): conserva las
// protecciones de la ejecución existente (VIGILANCIA_ACTIVA y CRON_SECRET) y
// descarta cualquier parámetro, incluida la etapa de inteligencia.
//   npx tsx scripts/verificar-vigilancia-ruta-dof.ts

export {}

process.env.NEXT_PUBLIC_SUPABASE_URL ??= 'https://ficticio.supabase.co'
process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY ??= 'ficticia'
process.env.SUPABASE_SERVICE_ROLE_KEY ??= 'ficticia'

import { readFileSync } from 'node:fs'

let fallos = 0
let total = 0
function verificar(ok: boolean, nombre: string) {
  total++
  if (!ok) fallos++
  console.log(`${ok ? '✓' : '✗'} ${nombre}`)
}

;(async () => {
  const { GET } = await import('../app/api/vigilancia/ejecutar/dof-sumario/route')
  const base = 'https://ejemplo.vercel.app/api/vigilancia/ejecutar/dof-sumario'
  const pedir = (sufijo = '', auth?: string) => GET(new Request(`${base}${sufijo}`, auth ? { headers: { authorization: auth } } : {}))

  delete process.env.VIGILANCIA_ACTIVA
  const apagada = await pedir()
  process.env.VIGILANCIA_ACTIVA = '1'
  process.env.VERCEL_ENV = 'production'
  process.env.CRON_SECRET = 'secreto-de-prueba-0123456789'
  const sinSecreto = await pedir()
  const secretoMal = await pedir('', 'Bearer otro-secreto-0123456789xx')
  const inteligencia = await pedir('?etapa=inteligencia&fuente=sep-prensa', 'Bearer otro-secreto-0123456789xx')
  verificar(apagada.status === 404 && sinSecreto.status === 401 && secretoMal.status === 401 && inteligencia.status === 401,
    'D1. Protecciones heredadas: sin VIGILANCIA_ACTIVA responde 404; sin CRON_SECRET válido responde 401 (también si se pide la etapa de inteligencia u otra fuente)')

  const fija = readFileSync('app/api/vigilancia/ejecutar/fuenteFija.ts', 'utf-8')
  const dof = readFileSync('app/api/vigilancia/ejecutar/dof-sumario/route.ts', 'utf-8')
  const sepPrensa = readFileSync('app/api/vigilancia/ejecutar/sep-prensa/route.ts', 'utf-8')
  const cron = JSON.parse(readFileSync('vercel.json', 'utf-8')).crons as { path: string; schedule: string }[]
  const { GET: sep } = await import('../app/api/vigilancia/ejecutar/sep-prensa/route')
  const sepSinSecreto = await sep(new Request('https://ejemplo.vercel.app/api/vigilancia/ejecutar/sep-prensa?etapa=inteligencia&fuente=dof-indice'))
  verificar(/url\.search = `\?fuente=\$\{encodeURIComponent\(clave\)\}`/.test(fija) && /url\.pathname = '\/api\/vigilancia\/ejecutar'/.test(fija) && !/etapa/.test(fija.split('\n').filter((l) => !l.startsWith('//')).join('\n'))
    && /ejecutarFuenteFija\(request, 'dof-sumario'\)/.test(dof) && /ejecutarFuenteFija\(request, 'sep-prensa'\)/.test(sepPrensa) && sepSinSecreto.status === 401
    && cron.length === 5 && cron[0].path === '/api/documentos-academicos/limpieza' && cron[0].schedule === '0 10 * * *'
    && ['dof-sumario', 'triaje', 'sep-prensa'].every((r) => cron.some((x) => x.path === `/api/vigilancia/ejecutar/${r}` && x.schedule === '0 10 29 2 *')),
    'D2. Rutas fijas de una fuente (dof-sumario, sep-prensa): reemplazan todos los parámetros por ?fuente=<su clave> (nunca la etapa de inteligencia ni otra fuente) y exigen CRON_SECRET; el cron de limpieza queda igual y los de vigilancia solo coinciden el 29 de febrero')

  // Ruta fija de solo triaje: mismas protecciones (también VIGILANCIA_IA_ACTIVA).
  const { GET: triaje } = await import('../app/api/vigilancia/ejecutar/triaje/route')
  const pedirTriaje = (sufijo = '', auth?: string) => triaje(new Request(`https://ejemplo.vercel.app/api/vigilancia/ejecutar/triaje${sufijo}`, auth ? { headers: { authorization: auth } } : {}))
  delete process.env.VIGILANCIA_IA_ACTIVA
  const tSinSecreto = await pedirTriaje('?max_analisis=15&fuente=sep-prensa')
  delete process.env.VIGILANCIA_ACTIVA
  const tApagada = await pedirTriaje()
  process.env.VIGILANCIA_ACTIVA = '1'
  const tSinIA = await pedirTriaje('', 'Bearer secreto-de-prueba-0123456789')
  const fuenteT = readFileSync('app/api/vigilancia/ejecutar/triaje/route.ts', 'utf-8')
  const rutaBase = readFileSync('app/api/vigilancia/ejecutar/route.ts', 'utf-8')
  verificar(tSinSecreto.status === 401 && tApagada.status === 404 && tSinIA.status === 404
    && /url\.search = '\?etapa=inteligencia&solo_triaje=1'/.test(fuenteT) && /soloTriaje \? \{ maxAnalisisPorEjecucion: 0, maxLotesTriaje: 1 \}/.test(rutaBase)
    && cron.some((x) => x.path === '/api/vigilancia/ejecutar/triaje' && x.schedule === '0 10 29 2 *'),
    'D3. Ruta fija de solo triaje: sin VIGILANCIA_ACTIVA 404, sin secreto 401, sin VIGILANCIA_IA_ACTIVA 404; descarta parámetros externos y fija análisis 0 y un lote; cron de uso manual')

  // Ruta fija de un análisis por corrida: mismas protecciones; nunca triaje ni más de uno.
  const { GET: analisis } = await import('../app/api/vigilancia/ejecutar/analisis/route')
  const pedirAnalisis = (sufijo = '', auth?: string) => analisis(new Request(`https://ejemplo.vercel.app/api/vigilancia/ejecutar/analisis${sufijo}`, auth ? { headers: { authorization: auth } } : {}))
  const aSinSecreto = await pedirAnalisis('?max_analisis=15&solo_triaje=0')
  const aSinIA = await pedirAnalisis('', 'Bearer secreto-de-prueba-0123456789')
  delete process.env.VIGILANCIA_ACTIVA
  const aApagada = await pedirAnalisis()
  process.env.VIGILANCIA_ACTIVA = '1'
  const fuenteA = readFileSync('app/api/vigilancia/ejecutar/analisis/route.ts', 'utf-8')
  verificar(aSinSecreto.status === 401 && aSinIA.status === 404 && aApagada.status === 404
    && /url\.search = '\?etapa=inteligencia&un_analisis=1'/.test(fuenteA) && /unAnalisis \? \{ maxAnalisisPorEjecucion: 1, maxLotesTriaje: 0 \}/.test(rutaBase) && /const unAnalisis = !soloTriaje &&/.test(rutaBase)
    && cron.some((x) => x.path === '/api/vigilancia/ejecutar/analisis' && x.schedule === '0 10 29 2 *'),
    'D4. Ruta fija de un análisis: sin VIGILANCIA_ACTIVA o VIGILANCIA_IA_ACTIVA 404, sin secreto 401; descarta parámetros externos; como máximo un análisis y ningún triaje; cron de uso manual')

  console.log(`\n${total - fallos}/${total} verificaciones correctas`)
  if (fallos) process.exit(1)
})().catch((e) => { console.error(e); process.exit(1) })
