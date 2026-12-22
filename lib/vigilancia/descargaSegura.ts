// lib/vigilancia/descargaSegura.ts
//
// Descarga de fuentes oficiales con defensa en profundidad (solo servidor):
// - solo https, con TLS estricto (validación por defecto de Node, nunca
//   desactivada) y servername del host;
// - lista blanca EXACTA de hosts (lib/vigilancia/fuentes.ts);
// - protección SSRF: la resolución DNS se valida en el momento de conectar
//   (lookup propio del socket, así no hay ventana de DNS rebinding): ninguna
//   dirección privada, local, reservada o de enlace;
// - cada redirección se valida igual (protocolo, host, DNS), con un máximo;
// - límites de tiempo total y de bytes, y validación del tipo de contenido.

import dns from 'node:dns'
import https from 'node:https'
import net from 'node:net'
import { AUTORIDADES_TLS } from './intermediosTls'

export type CodigoErrorDescarga = 'url_invalida' | 'protocolo' | 'host_no_permitido' | 'ip_privada' | 'redireccion' | 'tamano' | 'tiempo' | 'tipo_contenido' | 'http' | 'red' | 'tls'
export class ErrorDescarga extends Error {
  constructor(readonly codigo: CodigoErrorDescarga, mensaje: string) {
    super(`${codigo}: ${mensaje}`)
    this.name = 'ErrorDescarga'
  }
}

export type ResultadoDescarga = { url: string; estado: number; tipoContenido: string; cuerpo: Buffer; consultadoEn: string }

export type OpcionesDescarga = {
  hosts: ReadonlySet<string>
  tiposPermitidos: RegExp
  maxBytes?: number
  tiempoMs?: number
  maxRedirecciones?: number
  metodo?: 'GET' | 'POST'
  cuerpoFormulario?: Record<string, string>
}

export type RespuestaCruda = { estado: number; encabezados: Record<string, string | string[] | undefined>; cuerpo: AsyncIterable<Buffer> | Buffer[]; cancelar: () => void }
// Transporte inyectable (pruebas); el real usa https con lookup seguro.
export type Transporte = (url: URL, init: { metodo: 'GET' | 'POST'; cuerpo?: string; senal: AbortSignal }) => Promise<RespuestaCruda>

const MAX_BYTES = 5 * 1024 * 1024
const TIEMPO_MS = 20_000
const AGENTE = 'DocenteIA-Vigilancia/1.0 (+https://docente-ia-gules.vercel.app)'

// Direcciones que nunca se consultan (privadas, locales, reservadas, enlace,
// multidifusión), en IPv4, IPv6 y IPv4 mapeada en IPv6.
export function esIpNoPublica(ip: string): boolean {
  const v4 = ip.startsWith('::ffff:') && net.isIPv4(ip.slice(7)) ? ip.slice(7) : ip
  if (net.isIPv4(v4)) {
    const [a, b, c] = v4.split('.').map(Number)
    return a === 0 || a === 10 || a === 127 || a >= 224
      || (a === 100 && b >= 64 && b <= 127) || (a === 169 && b === 254) || (a === 172 && b >= 16 && b <= 31)
      || (a === 192 && b === 168) || (a === 192 && b === 0 && (c === 0 || c === 2)) || (a === 198 && (b === 18 || b === 19))
  }
  if (net.isIPv6(v4)) {
    const s = v4.toLowerCase()
    return s === '::' || s === '::1' || s.startsWith('fc') || s.startsWith('fd') || s.startsWith('fe8') || s.startsWith('fe9') || s.startsWith('fea') || s.startsWith('feb') || s.startsWith('ff') || s.startsWith('64:ff9b:') || s.startsWith('2001:db8')
  }
  return true
}

type Resolutor = (host: string, cb: (err: NodeJS.ErrnoException | null, direcciones: { address: string; family: number }[]) => void) => void
const resolutorDns: Resolutor = (host, cb) => dns.lookup(host, { all: true, verbatim: true }, cb)

// lookup del socket: rechaza el host completo si cualquier dirección no es pública.
export function lookupSeguro(resolver: Resolutor = resolutorDns) {
  return (host: string, opciones: { all?: boolean }, cb: (err: NodeJS.ErrnoException | null, direccion: string | { address: string; family: number }[], familia?: number) => void) => {
    resolver(host, (err, direcciones) => {
      if (err) return cb(err, '')
      if (!direcciones.length || direcciones.some((d) => esIpNoPublica(d.address))) {
        return cb(Object.assign(new Error(`el host ${host} resuelve a una dirección no pública`), { code: 'ESSRF' }) as NodeJS.ErrnoException, '')
      }
      if (opciones?.all) return cb(null, direcciones)
      cb(null, direcciones[0].address, direcciones[0].family)
    })
  }
}

const transporteHttps: Transporte = (url, init) => new Promise((resolver, rechazar) => {
  const req = https.request({
    protocol: 'https:', hostname: url.hostname, port: url.port || 443, path: `${url.pathname}${url.search}`,
    method: init.metodo, servername: url.hostname, lookup: lookupSeguro() as never, signal: init.senal, ca: AUTORIDADES_TLS as string[],
    headers: {
      'user-agent': AGENTE, accept: '*/*',
      ...(init.cuerpo !== undefined ? { 'content-type': 'application/x-www-form-urlencoded', 'content-length': Buffer.byteLength(init.cuerpo) } : {}),
    },
  }, (res) => resolver({ estado: res.statusCode ?? 0, encabezados: res.headers, cuerpo: res, cancelar: () => res.destroy() }))
  req.on('error', rechazar)
  if (init.cuerpo !== undefined) req.write(init.cuerpo)
  req.end()
})

function validarUrl(texto: string, hosts: ReadonlySet<string>): URL {
  let url: URL
  try { url = new URL(texto) } catch { throw new ErrorDescarga('url_invalida', texto) }
  if (url.protocol !== 'https:') throw new ErrorDescarga('protocolo', url.protocol)
  if (url.username || url.password) throw new ErrorDescarga('url_invalida', 'credenciales en la URL')
  if (!hosts.has(url.hostname.toLowerCase())) throw new ErrorDescarga('host_no_permitido', url.hostname)
  if (url.port && url.port !== '443') throw new ErrorDescarga('url_invalida', `puerto ${url.port}`)
  return url
}

function clasificarErrorRed(e: unknown): ErrorDescarga {
  if (e instanceof ErrorDescarga) return e
  const err = e as NodeJS.ErrnoException & { name?: string }
  if (err?.name === 'AbortError') return new ErrorDescarga('tiempo', 'se agotó el tiempo')
  if (err?.code === 'ESSRF') return new ErrorDescarga('ip_privada', err.message)
  if (typeof err?.code === 'string' && /CERT|SSL|TLS|SIGNATURE|ISSUER/.test(err.code)) return new ErrorDescarga('tls', err.code)
  return new ErrorDescarga('red', err?.code ?? String(err?.message ?? e))
}

export async function descargarSeguro(urlInicial: string, opciones: OpcionesDescarga, transporte: Transporte = transporteHttps): Promise<ResultadoDescarga> {
  const maxBytes = opciones.maxBytes ?? MAX_BYTES
  const maxRedirecciones = opciones.maxRedirecciones ?? 3
  const control = new AbortController()
  const reloj = setTimeout(() => control.abort(), opciones.tiempoMs ?? TIEMPO_MS)
  let url = validarUrl(urlInicial, opciones.hosts)
  let metodo = opciones.metodo ?? 'GET'
  let cuerpo = opciones.cuerpoFormulario ? new URLSearchParams(opciones.cuerpoFormulario).toString() : undefined
  try {
    for (let salto = 0; ; salto++) {
      let res: RespuestaCruda
      try { res = await transporte(url, { metodo, cuerpo, senal: control.signal }) } catch (e) { throw clasificarErrorRed(e) }
      if (res.estado >= 300 && res.estado < 400) {
        res.cancelar()
        const destino = res.encabezados.location
        if (typeof destino !== 'string' || salto >= maxRedirecciones) throw new ErrorDescarga('redireccion', `redirección no permitida (${res.estado})`)
        url = validarUrl(new URL(destino, url).toString(), opciones.hosts)
        metodo = 'GET'
        cuerpo = undefined
        continue
      }
      if (res.estado < 200 || res.estado >= 300) { res.cancelar(); throw new ErrorDescarga('http', `estado ${res.estado}`) }
      const tipo = String(res.encabezados['content-type'] ?? '')
      if (!opciones.tiposPermitidos.test(tipo)) { res.cancelar(); throw new ErrorDescarga('tipo_contenido', tipo || 'sin tipo') }
      const declarado = Number(res.encabezados['content-length'] ?? NaN)
      if (Number.isFinite(declarado) && declarado > maxBytes) { res.cancelar(); throw new ErrorDescarga('tamano', `${declarado} bytes`) }
      const partes: Buffer[] = []
      let total = 0
      try {
        for await (const parte of res.cuerpo) {
          total += parte.length
          if (total > maxBytes) { res.cancelar(); throw new ErrorDescarga('tamano', `más de ${maxBytes} bytes`) }
          partes.push(parte)
        }
      } catch (e) { throw clasificarErrorRed(e) }
      if (total === 0) throw new ErrorDescarga('http', 'respuesta vacía')
      return { url: url.toString(), estado: res.estado, tipoContenido: tipo, cuerpo: Buffer.concat(partes), consultadoEn: new Date().toISOString() }
    }
  } finally {
    clearTimeout(reloj)
  }
}
