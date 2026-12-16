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

  const fuente = readFileSync('app/api/vigilancia/ejecutar/dof-sumario/route.ts', 'utf-8')
  const cron = JSON.parse(readFileSync('vercel.json', 'utf-8')).crons as { path: string; schedule: string }[]
  verificar(/url\.search = '\?fuente=dof-sumario'/.test(fuente) && /url\.pathname = '\/api\/vigilancia\/ejecutar'/.test(fuente) && !/etapa/.test(fuente.split('\n').filter((l) => !l.startsWith('//')).join('\n'))
    && cron.length === 2 && cron[0].path === '/api/documentos-academicos/limpieza' && cron[0].schedule === '0 10 * * *'
    && cron[1].path === '/api/vigilancia/ejecutar/dof-sumario' && cron[1].schedule === '0 10 29 2 *',
    'D2. La ruta fija reemplaza todos los parámetros por ?fuente=dof-sumario (nunca la etapa de inteligencia ni otra fuente); el cron de limpieza queda igual y el de vigilancia solo coincide el 29 de febrero')

  console.log(`\n${total - fallos}/${total} verificaciones correctas`)
  if (fallos) process.exit(1)
})().catch((e) => { console.error(e); process.exit(1) })
