// lib/vigilancia/ejecutor.ts
//
// Ejecución de UNA fuente (sin IA): lease → recuperación determinista →
// evidencia en Storage (direccionada por contenido) → registro atómico por
// publicación → marca de agua. Garantías:
// - Idempotencia: identidad + huella; repetir una ejecución no duplica nada.
// - Cercado: cada escritura exige el lease vigente de su generación; un
//   proceso que perdió el lease se detiene sin confirmar ni avanzar la marca.
// - Presupuestos: al alcanzarlos se detiene y la marca de agua queda en el
//   último día COMPLETO; lo pendiente se recupera en la siguiente ejecución.
// - Fallo: libera el lease sin avanzar la marca (fallar ≠ «sin novedades»).
// - Evidencia: se sube antes de registrar la versión (la función SQL exige
//   que exista); si el registro falla, el objeto se reutiliza al reintentar.

import { createHash, randomUUID } from 'node:crypto'
import { analizarDofIndice, analizarDofSumario, analizarListadoGobMx, analizarPaginaHuella, analizarPeriodicoNayarit, analizarRss, type PublicacionAnalizada } from './analizadores'
import { descargarSeguro, ErrorDescarga, type ResultadoDescarga } from './descargaSegura'
import { CONFIG_VIGILANCIA, HOSTS_PERMITIDOS, type FuenteOficial } from './fuentes'
import { PREFILTRO_VERSION, prefiltrar } from './prefiltro'

export type DependenciasVigilancia = {
  rpc: (nombre: string, args: Record<string, unknown>) => Promise<{ data: unknown; error: { message: string } | null }>
  subirEvidencia: (ruta: string, contenido: Buffer, tipo: string) => Promise<void>
  descargar: (url: string, f: FuenteOficial, extra?: { metodo?: 'GET' | 'POST'; cuerpoFormulario?: Record<string, string> }) => Promise<ResultadoDescarga>
  hoy: () => string // AAAA-MM-DD en hora del centro de México
  ahora?: () => number // reloj (pruebas); por omisión Date.now
  propietario?: string
  config?: Partial<typeof CONFIG_VIGILANCIA>
}

// Estado de la RECUPERACIÓN (distinto del resultado de la ejecución):
// - con_publicaciones / sin_publicaciones: la fuente respondió completa;
// - inaccesible: no se pudo descargar nada (red, TLS, HTTP, tiempo…);
// - incompleta: se procesó una parte (presupuesto o falla a mitad); la marca
//   de agua queda en el último día COMPLETO y lo demás se recupera después;
// - error_analisis: respondió, pero con una forma que no se pudo interpretar.
export type EstadoRecuperacion = 'con_publicaciones' | 'sin_publicaciones' | 'inaccesible' | 'incompleta' | 'error_analisis'

export type ResultadoEjecucion = {
  fuente: string
  resultado: 'completada' | 'ocupada' | 'fallida' | 'lease_perdido'
  recuperacion?: EstadoRecuperacion
  marcaAgua?: string | null
  contadores: { publicaciones: number; nuevos: number; versiones: number; sin_cambios: number; otra_fuente: number; novedades: number; pendientes: number; descargas: number }
  error?: string
}

export function descargaReal(url: string, f: FuenteOficial, extra?: { metodo?: 'GET' | 'POST'; cuerpoFormulario?: Record<string, string> }, config = CONFIG_VIGILANCIA) {
  return descargarSeguro(url, { hosts: HOSTS_PERMITIDOS, tiposPermitidos: f.tiposPermitidos, maxBytes: config.maxBytesDescarga, tiempoMs: config.tiempoDescargaMs, ...extra })
}

export function hoyEnMexico(ahora = new Date()): string {
  return new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Mexico_City', year: 'numeric', month: '2-digit', day: '2-digit' }).format(ahora)
}
const sumarDias = (fecha: string, dias: number) => { const d = new Date(`${fecha}T12:00:00Z`); d.setUTCDate(d.getUTCDate() + dias); return d.toISOString().slice(0, 10) }
const diasEntre = (desde: string, hasta: string) => { const r: string[] = []; for (let d = desde; d <= hasta; d = sumarDias(d, 1)) r.push(d); return r }

// Fuentes por antigüedad de su última corrida (las nunca ejecutadas primero):
// la recopilación de todas las fuentes empieza por ellas, sin inanición.
export function ordenarPorAntiguedad<T extends { clave: string }>(fuentes: T[], ultimas: Map<string, string>): T[] {
  return [...fuentes].sort((a, b) => (ultimas.get(a.clave) ?? '').localeCompare(ultimas.get(b.clave) ?? ''))
}

class LeasePerdido extends Error {}
class PresupuestoAgotado extends Error {}

// Recupera las publicaciones de la fuente agrupadas por «día lógico»: la
// marca de agua solo avanza hasta el último grupo procesado completo.
type Grupo = { dia: string; publicaciones: PublicacionAnalizada[] }
// Falla de recuperación con los grupos ya completos (días anteriores al error).
class RecuperacionParcial extends Error {
  constructor(readonly grupos: Grupo[], readonly causa: unknown) { super(causa instanceof Error ? causa.message : String(causa)) }
}

async function recuperar(f: FuenteOficial, deps: DependenciasVigilancia, marca: string | null, cfg: typeof CONFIG_VIGILANCIA, cuenta: { descargas: number }, inicioMs: number): Promise<{ grupos: Grupo[] }> {
  const hoy = deps.hoy()
  const desc = async (url: string, extra?: Parameters<DependenciasVigilancia['descargar']>[2]) => { cuenta.descargas++; return deps.descargar(url, f, extra) }
  switch (f.analizador) {
    case 'dof_sumario':
      return { grupos: [{ dia: hoy, publicaciones: analizarDofSumario((await desc(f.url)).cuerpo) }] }
    case 'rss':
      return { grupos: [{ dia: hoy, publicaciones: analizarRss((await desc(f.url)).cuerpo, `rss-${f.clave}`, f.nombre) }] }
    case 'pagina':
      return { grupos: [{ dia: hoy, publicaciones: analizarPaginaHuella((await desc(f.url)).cuerpo, f.url) }] }
    case 'gobmx_listado': {
      const publicaciones: PublicacionAnalizada[] = []
      for (let pagina = 1; pagina <= cfg.maxPaginasListado; pagina++) {
        const lote = analizarListadoGobMx((await desc(pagina === 1 ? f.url : `${f.url}?order=DESC&page=${pagina}`)).cuerpo, f.nombre)
        publicaciones.push(...lote)
        // Sigue paginando solo mientras la página entera sea posterior a la marca.
        if (!lote.length || !marca || lote.some((p) => !p.fechaPublicacion || p.fechaPublicacion <= marca)) break
      }
      return { grupos: [{ dia: hoy, publicaciones }] }
    }
    case 'dof_indice':
    case 'periodico_na': {
      // Días desde la marca (o la línea base inicial), acotados por el presupuesto.
      const inicio = marca ? sumarDias(marca, 1) : sumarDias(hoy, -cfg.diasLineaBaseInicial)
      const dias = diasEntre(inicio < sumarDias(hoy, -cfg.diasLineaBaseInicial) ? sumarDias(hoy, -cfg.diasLineaBaseInicial) : inicio, hoy).slice(0, cfg.maxDiasRecuperacion)
      const grupos: Grupo[] = []
      for (const dia of dias) {
        // Tiempo de la fuente agotado (tras al menos un día completo): la
        // marca queda en el último día completo y el resto se retoma después.
        if (grupos.length && (deps.ahora ?? Date.now)() - inicioMs > cfg.tiempoMaxMs) throw new RecuperacionParcial(grupos, new Error('tiempo de la fuente agotado'))
        const publicaciones: PublicacionAnalizada[] = []
        try {
          if (f.analizador === 'dof_indice') {
            // Recorre todas las ediciones que anuncia la fecha (MAT, VES y
            // cualquier extraordinaria con código propio).
            const [a, m, d] = dia.split('-')
            const base = `${f.url}?year=${a}&month=${m}&day=${d}`
            const primera = await desc(`${base}&edicion=MAT`)
            publicaciones.push(...analizarDofIndice(primera.cuerpo, 'MAT'))
            const otras = [...new Set((primera.cuerpo.toString('utf-8').match(/edicion=([A-Z]{2,5})/g) ?? []).map((x) => x.slice(8)))].filter((e) => e !== 'MAT')
            for (const edicion of otras) publicaciones.push(...analizarDofIndice((await desc(`${base}&edicion=${edicion}`)).cuerpo, edicion))
          } else {
            for (let pagina = 1; pagina <= 20; pagina++) {
              const r = analizarPeriodicoNayarit((await desc(f.url, { metodo: 'POST', cuerpoFormulario: { tipo: 'fecha', datos: `fecha=${dia}`, pagina: String(pagina) } })).cuerpo)
              publicaciones.push(...r.publicaciones)
              if (pagina * r.porPagina >= r.total) break
            }
          }
        } catch (e) {
          // Los días anteriores ya están completos; este y los siguientes, no.
          throw new RecuperacionParcial(grupos, e)
        }
        grupos.push({ dia, publicaciones })
      }
      return { grupos }
    }
  }
}

export async function ejecutarFuente(f: FuenteOficial, deps: DependenciasVigilancia): Promise<ResultadoEjecucion> {
  const cfg = { ...CONFIG_VIGILANCIA, ...deps.config }
  const contadores = { publicaciones: 0, nuevos: 0, versiones: 0, sin_cambios: 0, otra_fuente: 0, novedades: 0, pendientes: 0, descargas: 0 }
  const llamar = async (nombre: string, args: Record<string, unknown>) => {
    const r = await deps.rpc(nombre, args)
    if (r.error) {
      if (/lease_perdido/.test(r.error.message)) throw new LeasePerdido(r.error.message)
      throw new Error(`${nombre}: ${r.error.message}`)
    }
    return r.data as Record<string, unknown>
  }

  const inicio = (deps.ahora ?? Date.now)()
  const lease = await llamar('vigilancia_adquirir_lease', { p_fuente: f.clave, p_propietario: deps.propietario ?? randomUUID(), p_segundos: cfg.leaseSegundos })
  if (lease.resultado !== 'adquirida') return { fuente: f.clave, resultado: 'ocupada', contadores }
  const generacion = Number(lease.generacion)
  const marca = (lease.marca_agua as string | null) ?? null
  let renovadoEn = Date.now()
  let marcaNueva: string | null = null

  let recuperacion: EstadoRecuperacion = 'sin_publicaciones'
  let detalle: string | null = null
  try {
    let grupos: Grupo[]
    try {
      grupos = (await recuperar(f, deps, marca, cfg, contadores, inicio)).grupos
    } catch (e) {
      if (e instanceof RecuperacionParcial && e.grupos.length) {
        grupos = e.grupos
        recuperacion = 'incompleta'
        detalle = e.message
      } else {
        const causa = e instanceof RecuperacionParcial ? e.causa : e
        recuperacion = causa instanceof ErrorDescarga ? 'inaccesible' : 'error_analisis'
        throw causa
      }
    }
    if (recuperacion !== 'incompleta' && grupos.some((g) => g.publicaciones.length)) recuperacion = 'con_publicaciones'
    let restantes = cfg.maxPublicacionesPorFuente
    for (const grupo of grupos) {
      if (grupo.publicaciones.length > restantes) {
        contadores.pendientes += grupos.slice(grupos.indexOf(grupo)).reduce((n, g) => n + g.publicaciones.length, 0)
        recuperacion = 'incompleta'
        detalle = 'presupuesto de publicaciones alcanzado'
        throw new PresupuestoAgotado()
      }
      for (const p of grupo.publicaciones) {
        if (Date.now() - renovadoEn > (cfg.leaseSegundos * 1000) / 3) {
          await llamar('vigilancia_renovar_lease', { p_fuente: f.clave, p_generacion: generacion, p_segundos: cfg.leaseSegundos })
          renovadoEn = Date.now()
        }
        const contenido = Buffer.from(p.evidencia, 'utf-8')
        const huella = createHash('sha256').update(contenido).digest('hex')
        const ruta = `sha256/${huella.slice(0, 2)}/${huella}`
        // Primero se registra sin subir: sin cambios u otra fuente del mismo
        // documento no necesitan archivo. Solo si la función pide la evidencia
        // (documento nuevo o cambio real) se sube y se reintenta.
        const registrar = () => llamar('vigilancia_registrar_publicacion', {
          p_fuente: f.clave,
          p_generacion: generacion,
          p_ventana_dias: cfg.ventanaNovedadDias,
          p_publicacion: {
            identidad: p.identidad, url: p.url, titulo: p.titulo, dependencia: p.dependencia, entidad_fuente: f.entidad,
            fecha_publicacion: p.fechaPublicacion, mecanismo: f.mecanismo,
            prefiltro: prefiltrar(`${p.titulo} ${p.dependencia ?? ''}`, !f.prefiltroTematico), prefiltro_version: PREFILTRO_VERSION,
            huella, storage_ruta: ruta, bytes: contenido.length, tipo_contenido: p.tipoContenido,
            procedencia: { url_fuente: f.url, url: p.url, mecanismo: f.mecanismo, consultado_en: new Date().toISOString() },
          },
        })
        let r: Record<string, unknown>
        try {
          r = await registrar()
        } catch (e) {
          if (!(e instanceof Error) || !/evidencia_inexistente/.test(e.message)) throw e
          await deps.subirEvidencia(ruta, contenido, `${p.tipoContenido}; charset=utf-8`)
          r = await registrar()
        }
        contadores.publicaciones++
        restantes--
        if (r.resultado === 'nuevo') contadores.nuevos++
        else if (r.resultado === 'nueva_version') contadores.versiones++
        else if (r.resultado === 'otra_fuente') contadores.otra_fuente++
        else contadores.sin_cambios++
        if (r.novedad_id) contadores.novedades++
      }
      marcaNueva = grupo.dia
    }
  } catch (e) {
    if (e instanceof LeasePerdido) return { fuente: f.clave, resultado: 'lease_perdido', contadores, error: e.message }
    if (!(e instanceof PresupuestoAgotado)) {
      const mensaje = e instanceof Error ? e.message : String(e)
      // Fallida sin marca de agua. «recuperacion» dice qué pasó con la fuente
      // (inaccesible, error de análisis o recuperación completa con una falla
      // posterior al guardar); el error dice la causa.
      try { await llamar('vigilancia_fallar', { p_fuente: f.clave, p_generacion: generacion, p_error: `${recuperacion}: ${mensaje}`, p_contadores: { ...contadores, recuperacion } }) } catch (e2) {
        if (e2 instanceof LeasePerdido) return { fuente: f.clave, resultado: 'lease_perdido', recuperacion, contadores, error: mensaje }
      }
      return { fuente: f.clave, resultado: 'fallida', recuperacion, contadores, error: mensaje }
    }
  }
  try {
    await llamar('vigilancia_completar', { p_fuente: f.clave, p_generacion: generacion, p_marca_agua: marcaNueva, p_contadores: { ...contadores, recuperacion, ...(detalle ? { detalle } : {}) } })
  } catch (e) {
    if (e instanceof LeasePerdido) return { fuente: f.clave, resultado: 'lease_perdido', contadores, error: e.message }
    throw e
  }
  return { fuente: f.clave, resultado: 'completada', recuperacion, marcaAgua: marcaNueva, contadores, ...(detalle ? { error: detalle } : {}) }
}
