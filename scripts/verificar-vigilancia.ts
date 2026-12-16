// Vigilancia oficial (etapa 2, sin IA ni red): analizadores con capturas
// reales de cada fuente (scripts/fixtures/vigilancia), prefiltro, seguridad
// de la descarga (transporte y DNS simulados) y el ejecutor ante
// idempotencia, lease perdido, presupuestos, marcas de agua y fallos
// parciales (RPC y Storage en memoria con la semántica de la migración).
//   npx tsx scripts/verificar-vigilancia.ts

export {}

import { readFileSync } from 'node:fs'
import { analizarDofIndice, analizarDofSumario, analizarListadoGobMx, analizarPaginaHuella, analizarPeriodicoNayarit, analizarRss } from '../lib/vigilancia/analizadores'
import { descargarSeguro, ErrorDescarga, esIpNoPublica, lookupSeguro, type Transporte } from '../lib/vigilancia/descargaSegura'
import { ejecutarFuente, ordenarPorAntiguedad, type DependenciasVigilancia } from '../lib/vigilancia/ejecutor'
import { FUENTES_OFICIALES, HOSTS_PERMITIDOS, type FuenteOficial } from '../lib/vigilancia/fuentes'
import { prefiltrar } from '../lib/vigilancia/prefiltro'

let fallos = 0
let total = 0
function verificar(ok: boolean, nombre: string) {
  total++
  if (!ok) fallos++
  console.log(`${ok ? '✓' : '✗'} ${nombre}`)
}
const fixture = (n: string) => readFileSync(`scripts/fixtures/vigilancia/${n}`)
const fuente = (clave: string) => FUENTES_OFICIALES.find((f) => f.clave === clave)!

;(async () => {
  // ======================= A. Analizadores (capturas reales) =======================
  {
    const dof = analizarDofSumario(fixture('dof-sumario.xml'))
    verificar(dof.length === 26 && dof.every((p) => /^dof:\d+$/.test(p.identidad) && p.fechaPublicacion === '2026-12-11' && p.url.startsWith('https://dof.gob.mx/nota_detalle.php?codigo=')) && dof.some((p) => /SECRETARIA DE HACIENDA/.test(p.dependencia ?? '')) && dof.every((p) => !/�/.test(p.titulo)),
      `A1. DOF sumario: ${dof.length} notas con identidad, fecha, URL oficial, dependencia y acentos correctos (ISO-8859-1)`)
    const mat = analizarDofIndice(fixture('dof-indice-mat.html'), 'MAT')
    const ves = analizarDofIndice(fixture('dof-indice-ves.html'), 'VES')
    verificar(mat.length >= 25 && mat[0].dependencia === 'SECRETARIA DE GOBERNACION' && mat.every((p) => p.fechaPublicacion === '2026-12-10') && ves.length >= 1 && !mat.some((p) => ves.some((q) => q.identidad === p.identidad)),
      `A2. DOF índice por fecha: matutina ${mat.length} y vespertina ${ves.length} notas, con su dependencia y sin cruzarse`)
    const sep = analizarListadoGobMx(fixture('gobmx-sep-prensa.js'), 'SEP')
    verificar(sep.length === 9 && sep.every((p) => p.identidad.startsWith('gobmx:/sep/prensa/') && /^\d{4}-\d{2}-\d{2}$/.test(p.fechaPublicacion ?? '')) && sep[0].fechaPublicacion === '2026-12-11',
      `A3. gob.mx (SEP): ${sep.length} comunicados con ruta estable y fecha`)
    const edu = analizarRss(fixture('wp-educacion-nayarit.xml'), 'rss-nay-educacion', 'SE Nayarit')
    const congreso = analizarRss(fixture('wp-congreso-nayarit.xml'), 'rss-nay-congreso', 'Congreso Nayarit')
    verificar(edu.length === 20 && congreso.length === 10 && [...edu, ...congreso].every((p) => /^\d{4}-\d{2}-\d{2}$/.test(p.fechaPublicacion ?? '') && p.url.startsWith('https://')),
      `A4. RSS estatales: Secretaría de Educación ${edu.length} y Congreso ${congreso.length}, con fecha`)
    const po = analizarPeriodicoNayarit(fixture('po-nayarit.json'))
    verificar(po.total === 4 && po.publicaciones.length === 4 && po.publicaciones.every((p) => /^po-na:\d+$/.test(p.identidad) && p.url.startsWith('https://periodicooficial.nayarit.gob.mx/descargar_pdf.php?archivo=') && p.url.endsWith('.pdf')),
      'A5. Periódico Oficial de Nayarit: identidad oficial, fecha y enlace verificable al PDF')
    let rechazo = ''
    try { analizarPeriodicoNayarit(Buffer.from('{"error":"x"}')) } catch (e) { rechazo = (e as Error).message }
    verificar(/forma inesperada/.test(rechazo), 'A6. Una respuesta con forma inesperada se rechaza (no se interpreta como «sin publicaciones»)')
    const html = fixture('sep-calendario.html').toString('utf-8')
    const p1 = analizarPaginaHuella(Buffer.from(html), 'https://calendarioescolar.sep.gob.mx/')
    const p2 = analizarPaginaHuella(Buffer.from(html.replace('</body>', '<script>var t=Date.now()</script><!-- 123 --></body>')), 'https://calendarioescolar.sep.gob.mx/')
    verificar(p1[0].evidencia === p2[0].evidencia && /Calendario Escolar 2026-2027/.test(p1[0].titulo), 'A7. Página por huella: un cambio de scripts o comentarios no cambia la evidencia')
  }

  // ======================= B. Prefiltro =======================
  {
    verificar(prefiltrar('Acuerdo por el que se modifica el calendario escolar 2026-2027', false) === 'candidata'
      && prefiltrar('Decreto que reforma la Ley del ISSSTE en materia de pensiones', false) === 'candidata'
      && prefiltrar('Lineamientos de las condiciones generales de trabajo de los servidores públicos', false) === 'candidata'
      && prefiltrar('Decreto por el que se reforma la Ley Federal de Derechos', false) === 'revisar'
      && prefiltrar('Aviso de deslinde de terrenos nacionales', false) === 'fuera_de_tema'
      && prefiltrar('Convocatoria Ligas Deportivas', true) === 'candidata',
      'B1. Prefiltro temático: educación y condiciones laborales → candidata; actos normativos amplios → revisar; lo demás se conserva como fuera de tema; fuentes educativas → candidata')
  }

  // ======================= C. Seguridad de la descarga =======================
  const hosts = new Set(['dof.gob.mx', 'periodicooficial.nayarit.gob.mx'])
  const opciones = { hosts, tiposPermitidos: /^text\/html/i, maxBytes: 1000, tiempoMs: 300 }
  const respuesta = (estado: number, encabezados: Record<string, string>, cuerpo = 'contenido html suficiente') => ({ estado, encabezados, cuerpo: [Buffer.from(cuerpo)], cancelar: () => {} })
  const codigo = async (f: () => Promise<unknown>) => { try { await f(); return 'ok' } catch (e) { return e instanceof ErrorDescarga ? e.codigo : `otro:${(e as Error).message}` } }
  {
    const nunca: Transporte = async () => { throw new Error('no debía conectar') }
    verificar(await codigo(() => descargarSeguro('https://evil.example.com/', opciones, nunca)) === 'host_no_permitido'
      && await codigo(() => descargarSeguro('http://dof.gob.mx/', opciones, nunca)) === 'protocolo'
      && await codigo(() => descargarSeguro('https://user:pw@dof.gob.mx/', opciones, nunca)) === 'url_invalida'
      && await codigo(() => descargarSeguro('https://dof.gob.mx:8443/', opciones, nunca)) === 'url_invalida'
      && await codigo(() => descargarSeguro('https://www.dof.gob.mx/', opciones, nunca)) === 'host_no_permitido',
      'C1. Lista blanca exacta: otro host, http, credenciales, otro puerto o un subdominio no listado se rechazan sin conectar')
    const aOtroHost: Transporte = async () => respuesta(302, { location: 'https://169.254.169.254/latest/meta-data' })
    const aOtroHostRelativo: Transporte = async (u) => u.hostname === 'dof.gob.mx' ? respuesta(301, { location: '//internal.local/x' }) : respuesta(200, { 'content-type': 'text/html' })
    let saltos = 0
    const bucle: Transporte = async () => { saltos++; return respuesta(302, { location: '/otra' }) }
    const valida: Transporte = async (u) => u.pathname === '/a' ? respuesta(302, { location: 'https://periodicooficial.nayarit.gob.mx/b' }) : respuesta(200, { 'content-type': 'text/html' })
    verificar(await codigo(() => descargarSeguro('https://dof.gob.mx/', opciones, aOtroHost)) === 'host_no_permitido'
      && await codigo(() => descargarSeguro('https://dof.gob.mx/', opciones, aOtroHostRelativo)) === 'host_no_permitido'
      && await codigo(() => descargarSeguro('https://dof.gob.mx/', opciones, bucle)) === 'redireccion' && saltos === 4
      && await codigo(() => descargarSeguro('https://dof.gob.mx/a', opciones, valida)) === 'ok',
      'C2. Cada redirección se valida (metadatos de nube, host relativo de protocolo, bucles); una redirección dentro de la lista se sigue')
    verificar(await codigo(() => descargarSeguro('https://dof.gob.mx/', opciones, async () => respuesta(200, { 'content-type': 'text/html', 'content-length': '5000' }))) === 'tamano'
      && await codigo(() => descargarSeguro('https://dof.gob.mx/', opciones, async () => respuesta(200, { 'content-type': 'text/html' }, 'x'.repeat(1500)))) === 'tamano'
      && await codigo(() => descargarSeguro('https://dof.gob.mx/', opciones, async () => respuesta(200, { 'content-type': 'application/octet-stream' }))) === 'tipo_contenido'
      && await codigo(() => descargarSeguro('https://dof.gob.mx/', opciones, async () => respuesta(500, { 'content-type': 'text/html' }))) === 'http'
      && await codigo(() => descargarSeguro('https://dof.gob.mx/', opciones, (_u, init) => new Promise((_r, rechazar) => init.senal.addEventListener('abort', () => rechazar(Object.assign(new Error('abort'), { name: 'AbortError' })))))) === 'tiempo',
      'C3. Límites: tamaño declarado y real, tipo de contenido, estado HTTP y tiempo total')
    const conTls: Transporte = async () => { throw Object.assign(new Error('unable to verify'), { code: 'UNABLE_TO_VERIFY_LEAF_SIGNATURE' }) }
    verificar(await codigo(() => descargarSeguro('https://dof.gob.mx/', opciones, conTls)) === 'tls', 'C4. Un error de certificado se reporta como TLS (nunca se reintenta sin validar)')
    verificar(['10.0.0.1', '127.0.0.1', '169.254.169.254', '172.16.5.4', '192.168.1.1', '100.64.0.1', '0.0.0.0', '::1', 'fd00::1', 'fe80::1', '::ffff:127.0.0.1', '224.0.0.1'].every(esIpNoPublica)
      && !['200.38.71.10', '8.8.8.8', '2606:4700::1111'].some(esIpNoPublica),
      'C5. Direcciones privadas, locales, de enlace, reservadas y mapeadas se bloquean; las públicas no')
    const resultado = (direcciones: string[]) => new Promise<string>((ok) => lookupSeguro((_h, cb) => cb(null, direcciones.map((a) => ({ address: a, family: a.includes(':') ? 6 : 4 }))))('dof.gob.mx', { all: true }, (err) => ok(err ? (err as NodeJS.ErrnoException).code ?? 'error' : 'ok')))
    verificar(await resultado(['200.38.71.10']) === 'ok' && await resultado(['200.38.71.10', '10.0.0.5']) === 'ESSRF' && await resultado(['127.0.0.1']) === 'ESSRF',
      'C6. SSRF en el momento de conectar: si cualquier dirección resuelta no es pública, el host completo se rechaza (sin ventana de DNS rebinding)')
    verificar([...HOSTS_PERMITIDOS].every((h) => FUENTES_OFICIALES.some((f) => f.activa && f.host === h)) && !['sepen.gob.mx', 'pensiones.nayarit.gob.mx', 'calendarioescolar.sep.gob.mx', 'www.sep.gob.mx'].some((h) => HOSTS_PERMITIDOS.has(h)),
      'C7. La lista blanca solo contiene hosts de fuentes activas (SEPEN, Pensiones y las dos páginas SEP inaccesibles desde Vercel quedan fuera)')
  }

  // ======================= D. Ejecutor (RPC y Storage en memoria) =======================
  type Doc = { id: string; fuente: string; huellas: Set<string>; representaciones: Map<string, string> }
  const crearServidor = () => {
    const estado = { generacion: 0, propietario: '', hasta: 0, marca: null as string | null, enCurso: false, estadoFinal: '' }
    const docs = new Map<string, Doc>()
    const objetos = new Set<string>()
    const llamadas: string[] = []
    let fallarRegistro: ((args: Record<string, unknown>) => boolean) | null = null
    let ahora = 1_000_000
    const exigir = (g: unknown) => estado.enCurso && estado.generacion === g && estado.hasta > ahora
    const rpc: DependenciasVigilancia['rpc'] = async (nombre, args) => {
      llamadas.push(nombre)
      if (nombre === 'vigilancia_adquirir_lease') {
        if (estado.enCurso && estado.hasta > ahora) return { data: { resultado: 'ocupada' }, error: null }
        estado.generacion++; estado.propietario = String(args.p_propietario); estado.hasta = ahora + Number(args.p_segundos) * 1000; estado.enCurso = true
        return { data: { resultado: 'adquirida', generacion: estado.generacion, marca_agua: estado.marca }, error: null }
      }
      if (!exigir(args.p_generacion)) return { data: null, error: { message: 'lease_perdido' } }
      if (nombre === 'vigilancia_renovar_lease') { estado.hasta = ahora + Number(args.p_segundos) * 1000; return { data: null, error: null } }
      if (nombre === 'vigilancia_registrar_publicacion') {
        if (fallarRegistro?.(args)) return { data: null, error: { message: 'fallo simulado de base de datos' } }
        // Semántica de 20261213010000: identidad global, línea base por fuente.
        const p = args.p_publicacion as Record<string, string>
        const fuenteRpc = String(args.p_fuente)
        const existente = docs.get(p.identidad); const nuevo = !existente
        const previa = existente?.representaciones.get(fuenteRpc)
        if (existente && (previa === p.huella || existente.huellas.has(p.huella))) { existente.representaciones.set(fuenteRpc, p.huella); return { data: { resultado: 'sin_cambios', documento_id: existente.id }, error: null } }
        if (existente && previa === undefined && existente.fuente !== fuenteRpc) { existente.representaciones.set(fuenteRpc, p.huella); return { data: { resultado: 'otra_fuente', documento_id: existente.id }, error: null } }
        if (!objetos.has(p.storage_ruta)) return { data: null, error: { message: 'evidencia_inexistente' } }
        const d = existente ?? { id: `doc-${docs.size + 1}`, fuente: fuenteRpc, huellas: new Set<string>(), representaciones: new Map<string, string>() }
        docs.set(p.identidad, d)
        d.huellas.add(p.huella); d.representaciones.set(fuenteRpc, p.huella)
        return { data: { resultado: nuevo ? 'nuevo' : 'nueva_version', documento_id: d.id, novedad_id: p.prefiltro === 'fuera_de_tema' ? null : `nov-${d.id}-${d.huellas.size}` }, error: null }
      }
      if (nombre === 'vigilancia_completar') {
        const m = args.p_marca_agua as string | null
        if (m && (!estado.marca || m > estado.marca)) estado.marca = m
        estado.enCurso = false; estado.estadoFinal = 'completada'
        return { data: null, error: null }
      }
      if (nombre === 'vigilancia_fallar') { estado.enCurso = false; estado.estadoFinal = 'fallida'; return { data: null, error: null } }
      return { data: null, error: { message: `rpc desconocida ${nombre}` } }
    }
    return { estado, docs, objetos, llamadas, rpc, avanzar: (ms: number) => { ahora += ms }, fallarRegistroCuando: (f: typeof fallarRegistro) => { fallarRegistro = f } }
  }
  const depsCon = (srv: ReturnType<typeof crearServidor>, extra: Partial<DependenciasVigilancia> = {}): DependenciasVigilancia => ({
    rpc: srv.rpc,
    subirEvidencia: async (ruta) => { srv.objetos.add(ruta) },
    descargar: async (url) => {
      if (url.includes('sumario.xml')) return { url, estado: 200, tipoContenido: 'text/xml', cuerpo: fixture('dof-sumario.xml'), consultadoEn: '' }
      if (url.includes('PublicacionesController')) return { url, estado: 200, tipoContenido: 'application/json', cuerpo: fixture('po-nayarit.json'), consultadoEn: '' }
      throw new Error(`url inesperada ${url}`)
    },
    hoy: () => '2026-12-12',
    ...extra,
  })
  {
    const srv = crearServidor()
    const r1 = await ejecutarFuente(fuente('dof-sumario'), depsCon(srv))
    const r2 = await ejecutarFuente(fuente('dof-sumario'), depsCon(srv))
    verificar(r1.resultado === 'completada' && r1.contadores.nuevos === 26 && r1.marcaAgua === '2026-12-12' && r2.resultado === 'completada' && r2.contadores.sin_cambios === 26 && r2.contadores.nuevos === 0 && srv.docs.size === 26,
      `D1. Idempotencia: la segunda ejecución no crea documentos ni versiones (${r2.contadores.sin_cambios} sin cambios)`)
    const prefiltros = r1.contadores.novedades
    verificar(prefiltros < 26, `D2. Lo que el prefiltro deja fuera de tema se conserva sin evento (${prefiltros} eventos de 26 documentos)`)
  }
  {
    const srv = crearServidor()
    let n = 0
    srv.fallarRegistroCuando(() => { n++; if (n === 5) srv.avanzar(10 * 60 * 1000); return false })
    const r = await ejecutarFuente(fuente('dof-sumario'), depsCon(srv))
    verificar(r.resultado === 'lease_perdido' && srv.estado.marca === null && !srv.llamadas.includes('vigilancia_completar'),
      'D3. Lease vencido a mitad de la ejecución: se detiene sin confirmar ni avanzar la marca de agua')
  }
  {
    const srv = crearServidor()
    const r = await ejecutarFuente(fuente('dof-sumario'), depsCon(srv, { descargar: async () => { throw new ErrorDescarga('red', 'ECONNRESET') } }))
    verificar(r.resultado === 'fallida' && r.recuperacion === 'inaccesible' && srv.estado.estadoFinal === 'fallida' && srv.estado.marca === null && srv.docs.size === 0,
      'D4. Fuente inaccesible: queda fallida como «inaccesible», sin marca de agua (inaccesible ≠ «sin publicaciones»)')
  }
  {
    const srv = crearServidor()
    let subidas = 0
    const r = await ejecutarFuente(fuente('dof-sumario'), depsCon(srv, { subirEvidencia: async (ruta) => { subidas++; if (subidas === 3) throw new Error('storage caído'); srv.objetos.add(ruta) } }))
    verificar(r.resultado === 'fallida' && srv.docs.size === 2 && srv.estado.marca === null,
      'D5. Storage falla: no se registra la versión sin evidencia y la fuente queda fallida para reintentarse')
  }
  {
    const srv = crearServidor()
    let fallo = true
    srv.fallarRegistroCuando((a) => { if (fallo && srv.objetos.has((a.p_publicacion as Record<string, string>).storage_ruta)) { fallo = false; return true } return false })
    const r1 = await ejecutarFuente(fuente('dof-sumario'), depsCon(srv))
    const objetosTrasFallo = srv.objetos.size
    const r2 = await ejecutarFuente(fuente('dof-sumario'), depsCon(srv))
    verificar(r1.resultado === 'fallida' && objetosTrasFallo === 1 && r2.resultado === 'completada' && srv.docs.size === 26 && srv.objetos.size === 26,
      'D6. Fallo parcial (evidencia subida, registro fallido): el reintento reutiliza la misma evidencia sin duplicarla')
  }
  {
    const srv = crearServidor()
    srv.estado.marca = '2026-12-01'
    const dias: string[] = []
    const r = await ejecutarFuente(fuente('nay-periodico-oficial'), depsCon(srv, {
      config: { maxPublicacionesPorFuente: 10 },
      descargar: async (url, _f, extra) => { dias.push(String(extra?.cuerpoFormulario?.datos)); return { url, estado: 200, tipoContenido: 'application/json', consultadoEn: '', cuerpo: Buffer.from(JSON.stringify({ total: 3, pagina: 1, resultadosPorPagina: 10, resultados: [1, 2, 3].map((k) => ({ id: Number(String(extra?.cuerpoFormulario?.datos).replace(/\D/g, '')) * 10 + k, fecha_publicacion: String(extra?.cuerpoFormulario?.datos).slice(6), sumario: `Publicación ${k}`, nombre_pdf: `x${k}` })) })) } },
    }))
    verificar(dias[0] === 'fecha=2026-12-02' && dias.length === 11 && r.resultado === 'completada' && r.contadores.publicaciones === 9 && r.contadores.pendientes === 24 && srv.estado.marca === '2026-12-04',
      `D7. Presupuesto: procesa días completos (${r.contadores.publicaciones}), conserva ${r.contadores.pendientes} pendientes y la marca queda en el último día completo (${srv.estado.marca}); recupera desde la marca`)
    const r2 = await ejecutarFuente(fuente('nay-periodico-oficial'), depsCon(srv, { config: { maxPublicacionesPorFuente: 100 }, descargar: async (url, _f, extra) => ({ url, estado: 200, tipoContenido: 'application/json', consultadoEn: '', cuerpo: Buffer.from(JSON.stringify({ total: 3, pagina: 1, resultadosPorPagina: 10, resultados: [1, 2, 3].map((k) => ({ id: Number(String(extra?.cuerpoFormulario?.datos).replace(/\D/g, '')) * 10 + k, fecha_publicacion: String(extra?.cuerpoFormulario?.datos).slice(6), sumario: `Publicación ${k}`, nombre_pdf: `x${k}` })) })) }) }))
    verificar(r2.resultado === 'completada' && srv.estado.marca === '2026-12-12' && r2.contadores.nuevos === 24,
      'D8. La siguiente ejecución recupera lo pendiente (días perdidos) y alcanza hoy')
  }
  {
    // Tiempo por fuente: con 40 s por día, el límite de 100 s corta tras 3
    // días completos; la marca queda en el último completo y la siguiente
    // corrida retoma desde ahí, sin pérdidas ni duplicados.
    const srv = crearServidor()
    srv.estado.marca = '2026-12-01'
    let reloj = 0
    const pagina = (extra?: { cuerpoFormulario?: Record<string, string> }) => Buffer.from(JSON.stringify({ total: 2, pagina: 1, resultadosPorPagina: 10, resultados: [1, 2].map((k) => ({ id: Number(String(extra?.cuerpoFormulario?.datos).replace(/\D/g, '')) * 10 + k, fecha_publicacion: String(extra?.cuerpoFormulario?.datos).slice(6), sumario: `Publicación ${k}`, nombre_pdf: `x${k}` })) }))
    const r1 = await ejecutarFuente(fuente('nay-periodico-oficial'), depsCon(srv, { ahora: () => reloj, descargar: async (url, _f, extra) => { reloj += 40_000; return { url, estado: 200, tipoContenido: 'application/json', consultadoEn: '', cuerpo: pagina(extra) } } }))
    const marca1 = srv.estado.marca
    reloj = 0
    const r2 = await ejecutarFuente(fuente('nay-periodico-oficial'), depsCon(srv, { ahora: () => reloj, descargar: async (url, _f, extra) => ({ url, estado: 200, tipoContenido: 'application/json', consultadoEn: '', cuerpo: pagina(extra) }) }))
    // Terminación abrupta de una fuente (lease vencido, sin confirmar): la siguiente corrida lo toma y recupera desde la marca.
    srv.estado.enCurso = true; srv.estado.hasta = 0
    const r3 = await ejecutarFuente(fuente('nay-periodico-oficial'), depsCon(srv, { descargar: async (url, _f, extra) => ({ url, estado: 200, tipoContenido: 'application/json', consultadoEn: '', cuerpo: pagina(extra) }) }))
    const orden = ordenarPorAntiguedad([{ clave: 'a' }, { clave: 'b' }, { clave: 'c' }], new Map([['a', '2026-12-16T02:00:00Z'], ['b', '2026-12-15T14:00:00Z']])).map((x) => x.clave).join()
    verificar(r1.resultado === 'completada' && r1.recuperacion === 'incompleta' && marca1 === '2026-12-04' && r1.contadores.nuevos === 6
      && r2.resultado === 'completada' && srv.estado.marca === '2026-12-12' && r2.contadores.nuevos === 16 && r2.contadores.sin_cambios === 0
      && r3.resultado === 'completada' && r3.contadores.nuevos === 0 && orden === 'c,b,a',
      'D8b. Tiempo por fuente y recuperación: el límite corta tras días completos (marca en el último completo), la siguiente corrida retoma sin pérdidas ni duplicados; tras una terminación abrupta el lease vencido se retoma; la recopilación empieza por las fuentes de corrida más antigua (sin inanición)')
  }
  {
    const srv = crearServidor()
    srv.estado.enCurso = true; srv.estado.generacion = 7; srv.estado.hasta = Number.MAX_SAFE_INTEGER
    const r = await ejecutarFuente(fuente('dof-sumario'), depsCon(srv))
    verificar(r.resultado === 'ocupada' && srv.docs.size === 0, 'D9. Con otro proceso vigente en la fuente, la ejecución no hace nada')
  }

  // E. Estados de recuperación y ediciones del DOF.
  {
    const srv = crearServidor()
    srv.estado.marca = '2026-12-11'
    const vacio = await ejecutarFuente(fuente('nay-periodico-oficial'), depsCon(srv, { descargar: async (url) => ({ url, estado: 200, tipoContenido: 'application/json', consultadoEn: '', cuerpo: Buffer.from('{"total":0,"pagina":1,"resultadosPorPagina":10,"resultados":[]}') }) }))
    verificar(vacio.resultado === 'completada' && vacio.recuperacion === 'sin_publicaciones' && srv.estado.marca === '2026-12-12',
      'E1. Fuente que respondió sin publicaciones: completada como «sin publicaciones» y la marca avanza (respuesta completa)')
  }
  {
    const srv = crearServidor()
    srv.estado.marca = '2026-12-08'
    const r = await ejecutarFuente(fuente('nay-periodico-oficial'), depsCon(srv, {
      descargar: async (url, _f, extra) => {
        const dia = String(extra?.cuerpoFormulario?.datos).slice(6)
        if (dia === '2026-12-11') throw new ErrorDescarga('tiempo', 'se agotó el tiempo')
        return { url, estado: 200, tipoContenido: 'application/json', consultadoEn: '', cuerpo: Buffer.from(JSON.stringify({ total: 1, pagina: 1, resultadosPorPagina: 10, resultados: [{ id: Number(dia.replace(/\D/g, '')), fecha_publicacion: dia, sumario: 'Acuerdo de pensiones', nombre_pdf: 'p' }] })) }
      },
    }))
    verificar(r.resultado === 'completada' && r.recuperacion === 'incompleta' && r.contadores.nuevos === 2 && srv.estado.marca === '2026-12-10',
      `E2. Recuperación incompleta (falla el día 11): se guardan los días completos y la marca queda en ${srv.estado.marca}; el resto se recupera después`)
  }
  {
    const srv = crearServidor()
    srv.estado.marca = '2026-12-09'
    const pedidas: string[] = []
    const mat = fixture('dof-indice-mat.html').toString('utf-8').replace('edicion=VES', 'edicion=EXT')
    const r = await ejecutarFuente(fuente('dof-indice'), depsCon(srv, {
      hoy: () => '2026-12-10',
      descargar: async (url) => {
        pedidas.push(url.split('edicion=')[1])
        const cuerpo = url.endsWith('edicion=MAT') ? Buffer.from(mat) : url.endsWith('edicion=EXT') ? fixture('dof-indice-ves.html') : Buffer.from('')
        return { url, estado: 200, tipoContenido: 'text/html', consultadoEn: '', cuerpo }
      },
    }))
    verificar(pedidas.join(',') === 'MAT,EXT' && r.resultado === 'completada' && r.contadores.nuevos === 32 && srv.estado.marca === '2026-12-10',
      'E3. DOF: se recorren las ediciones que anuncia la fecha (incluida una con código propio, p. ej. extraordinaria), sin fijarlas en el código')
  }

  // F. Identidad canónica global: la misma nota del DOF por sumario e índice.
  {
    const srv = crearServidor()
    let subidas = 0
    const sumario = fixture('dof-sumario.xml')
    const codigos = analizarDofSumario(sumario).map((p) => p.identidad.slice(4))
    // Índice del mismo día con las mismas notas (otra representación: título y dependencia distintos).
    const indice = Buffer.from(`<td class="subtitle_azul">SECRETARIA DE EDUCACION PUBLICA</td>${codigos.map((c) => `<a href="/nota_detalle.php?codigo=${c}&amp;fecha=11/12/2026" class="enlaces">ACUERDO ${c}</a>`).join('')}`)
    const deps = (hoy: string) => depsCon(srv, {
      hoy: () => hoy,
      subirEvidencia: async (ruta) => { subidas++; srv.objetos.add(ruta) },
      descargar: async (url) => ({ url, estado: 200, tipoContenido: 'text/html', consultadoEn: '', cuerpo: url.includes('sumario.xml') ? sumario : url.endsWith('edicion=MAT') ? indice : Buffer.from('') }),
    })
    srv.estado.marca = null
    const rs = await ejecutarFuente(fuente('dof-sumario'), deps('2026-12-11'))
    const subidasSumario = subidas
    // El índice tiene su propia fila de ejecución en el servidor real; aquí se
    // simula con una marca previa al día de la nota.
    srv.estado.marca = '2026-12-10'
    const ri = await ejecutarFuente(fuente('dof-indice'), deps('2026-12-11'))
    verificar(rs.contadores.nuevos === 26 && subidasSumario === 26 && ri.contadores.otra_fuente === 26 && ri.contadores.nuevos === 0 && ri.contadores.novedades === 0 && subidas === 26 && srv.docs.size === 26,
      `F1. La misma nota por sumario e índice: ${srv.docs.size} documentos, ${ri.contadores.otra_fuente} detecciones de otra fuente sin versión, novedad ni archivo adicional`)
    srv.estado.marca = '2026-12-10'
    const ri2 = await ejecutarFuente(fuente('dof-indice'), deps('2026-12-11'))
    const rs2 = await ejecutarFuente(fuente('dof-sumario'), deps('2026-12-11'))
    verificar(ri2.contadores.sin_cambios === 26 && rs2.contadores.sin_cambios === 26 && subidas === 26 && [...srv.docs.values()].every((d) => d.huellas.size === 1 && d.fuente === 'dof-sumario' && d.representaciones.size === 2),
      'F2. Reejecuciones de ambas fuentes: sin cambios, sin subir archivos; cada documento conserva su fuente original y las dos representaciones')
  }

  console.log(`\n${total - fallos}/${total} verificaciones correctas`)
  process.exit(fallos ? 1 : 0)
})()

export type { FuenteOficial }
