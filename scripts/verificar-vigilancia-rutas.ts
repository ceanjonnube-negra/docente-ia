// Rutas definitivas de los crons de vigilancia (sin red, base ni IA):
// recopilacion e inteligencia conservan las protecciones de la ejecución
// existente (VIGILANCIA_ACTIVA, VIGILANCIA_IA_ACTIVA y CRON_SECRET) y
// descartan cualquier parámetro externo; los crons son los aprobados y el de
// limpieza queda igual.
//   npx tsx scripts/verificar-vigilancia-rutas.ts

export {}

process.env.NEXT_PUBLIC_SUPABASE_URL ??= 'https://ficticio.supabase.co'
process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY ??= 'ficticia'
process.env.SUPABASE_SERVICE_ROLE_KEY ??= 'ficticia'

import { existsSync, readFileSync } from 'node:fs'

let fallos = 0
let total = 0
function verificar(ok: boolean, nombre: string) {
  total++
  if (!ok) fallos++
  console.log(`${ok ? '✓' : '✗'} ${nombre}`)
}

;(async () => {
  const { GET: recopilacion } = await import('../app/api/vigilancia/ejecutar/recopilacion/route')
  const { GET: inteligencia } = await import('../app/api/vigilancia/ejecutar/inteligencia/route')
  const pedir = (ruta: typeof recopilacion, nombre: string, sufijo = '', auth?: string) => ruta(new Request(`https://ejemplo.vercel.app/api/vigilancia/ejecutar/${nombre}${sufijo}`, auth ? { headers: { authorization: auth } } : {}))
  const malo = 'Bearer otro-secreto-0123456789xx'
  const bueno = 'Bearer secreto-de-prueba-0123456789'

  delete process.env.VIGILANCIA_ACTIVA
  delete process.env.VIGILANCIA_IA_ACTIVA
  const rApagada = await pedir(recopilacion, 'recopilacion')
  const iApagada = await pedir(inteligencia, 'inteligencia', '', bueno)
  process.env.VIGILANCIA_ACTIVA = '1'
  process.env.VERCEL_ENV = 'production'
  process.env.CRON_SECRET = 'secreto-de-prueba-0123456789'
  const rSinSecreto = await pedir(recopilacion, 'recopilacion', '?etapa=inteligencia&fuente=dof-indice')
  const iSinSecreto = await pedir(inteligencia, 'inteligencia', '?max_analisis=15', malo)
  const iSinIA = await pedir(inteligencia, 'inteligencia', '', bueno)
  verificar(rApagada.status === 404 && iApagada.status === 404 && rSinSecreto.status === 401 && iSinSecreto.status === 401 && iSinIA.status === 404,
    'R1. Protecciones heredadas: sin VIGILANCIA_ACTIVA 404; sin CRON_SECRET válido 401 (también con parámetros externos); inteligencia sin VIGILANCIA_IA_ACTIVA 404')

  const fR = readFileSync('app/api/vigilancia/ejecutar/recopilacion/route.ts', 'utf-8')
  const fI = readFileSync('app/api/vigilancia/ejecutar/inteligencia/route.ts', 'utf-8')
  const base = readFileSync('app/api/vigilancia/ejecutar/route.ts', 'utf-8')
  verificar(/url\.search = ''/.test(fR) && /url\.search = '\?etapa=inteligencia&automatica=1'/.test(fI)
    && /LIMITES_AUTOMATICOS: Partial<ConfigIA> = \{ maxLotesTriaje: 5, maxAnalisisPorEjecucion: 5 \}/.test(base) && /automatica \? LIMITES_AUTOMATICOS : \{\}/.test(base)
    && /ordenarPorAntiguedad\(/.test(base) && /TIEMPO_RECOPILACION_MS = 120_000/.test(base) && !/solo_triaje|un_analisis/.test(base)
    && ['dof-sumario', 'sep-prensa', 'triaje', 'analisis'].every((r) => !existsSync(`app/api/vigilancia/ejecutar/${r}/route.ts`)) && !existsSync('app/api/vigilancia/ejecutar/fuenteFija.ts'),
    'R2. recopilacion descarta todo parámetro (todas las fuentes activas, por antigüedad y con límite de tiempo, nunca inteligencia); inteligencia fija el modo automático (5 lotes y 5 análisis por corrida); las rutas temporales ya no existen')

  const cron = JSON.parse(readFileSync('vercel.json', 'utf-8')).crons as { path: string; schedule: string }[]
  const esperado = [['/api/documentos-academicos/limpieza', '0 10 * * *'], ['/api/vigilancia/ejecutar/recopilacion', '0 2 * * *'], ['/api/vigilancia/ejecutar/recopilacion', '0 14 * * *'], ['/api/vigilancia/ejecutar/inteligencia', '30 2 * * *'], ['/api/vigilancia/ejecutar/inteligencia', '30 14 * * *'], ['/api/vigilancia/ejecutar/inteligencia', '0 20 * * *']]
  const { FUENTES_OFICIALES } = await import('../lib/vigilancia/fuentes')
  const diputados = FUENTES_OFICIALES.find((f) => f.clave === 'diputados-leyes')!
  verificar(cron.length === esperado.length && esperado.every(([p, h], i) => cron[i].path === p && cron[i].schedule === h) && !diputados.activa && /consultas oficiales bajo demanda/.test(diputados.pendiente ?? ''),
    'R3. Crons definitivos: limpieza igual (0 10 * * *); recopilación 02:00 y 14:00 UTC; inteligencia 02:30, 14:30 y 20:00 UTC; sin crons temporales; recopilación de leyes de Diputados deshabilitada (sin afectar las consultas bajo demanda)')

  console.log(`\n${total - fallos}/${total} verificaciones correctas`)
  if (fallos) process.exit(1)
})().catch((e) => { console.error(e); process.exit(1) })
