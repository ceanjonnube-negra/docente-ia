// lib/vigilancia/referencias/verificar.ts
//
// Verificación PURA de un documento de referencia contra su contenido
// recuperado (sin red ni base): identidad (marcas obligatorias y título
// oficial extraído del propio texto), fecha de publicación y vigencia con
// evidencia oficial. Una URL que responde pero no contiene lo registrado se
// rechaza; la vigencia nunca se infiere solo de la fecha.

import type { AnexoCatalogo, EntradaCatalogo, ReglaVigencia } from './catalogo'

export const normalizarOficial = (t: string) =>
  t.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/[‐-―]/g, '-').replace(/\s+/g, ' ')

const MESES = ['enero', 'febrero', 'marzo', 'abril', 'mayo', 'junio', 'julio', 'agosto', 'septiembre', 'octubre', 'noviembre', 'diciembre']
const iso = (a: number, m: number, d: number) => `${a}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`

export type Identificacion = { ok: true; titulo: string; fechaPublicacion: string | null } | { ok: false; motivo: string }

// Título oficial tal como aparece en el documento (con su ortografía).
function tituloDeAcuerdo(texto: string, numero: string): string | null {
  const n = numero.replace(/\//g, '\\/')
  const m = texto.match(new RegExp(`ACUERDO\\s+n[uú]mero\\s+${n}\\s+por\\s+el\\s+que[^.]{10,400}`, 'i'))
  return m ? m[0].replace(/\s+/g, ' ').trim().replace(/^acuerdo/i, 'Acuerdo') : null
}

function fechaDeUrlDof(url: string): string | null {
  const m = decodeURIComponent(url).match(/fecha=(\d{2})\/(\d{2})\/(\d{4})/)
  return m ? iso(Number(m[3]), Number(m[2]), Number(m[1])) : null
}

// «publicada en el Diario Oficial de la Federación el 30 de septiembre de 2019»
export function fechaPublicacionEnTexto(normalizado: string): string | null {
  const m = normalizado.match(new RegExp(`publicad[ao] en el (?:diario oficial de la federacion|periodico oficial[^,.]{0,60}) el (?:dia )?(\\d{1,2}) de (${MESES.join('|')}) de (\\d{4})`))
  return m ? iso(Number(m[3]), MESES.indexOf(m[2]) + 1, Number(m[1])) : null
}

export function identificar(texto: string, e: Pick<EntradaCatalogo, 'marcas' | 'titulo' | 'fechaPublicacion' | 'url'>): Identificacion {
  const t = normalizarOficial(texto)
  if (t.length < 500) return { ok: false, motivo: 'contenido insuficiente' }
  const faltantes = e.marcas.filter((m) => !t.includes(normalizarOficial(m)))
  if (faltantes.length) return { ok: false, motivo: `no contiene: ${faltantes.join(' | ')}` }
  const titulo = e.titulo.tipo === 'fijo' ? e.titulo.valor : tituloDeAcuerdo(texto, e.titulo.numero)
  if (!titulo) return { ok: false, motivo: 'título oficial no encontrado en el documento' }
  if (e.fechaPublicacion) {
    const fechaUrl = fechaDeUrlDof(e.url)
    if (fechaUrl && fechaUrl !== e.fechaPublicacion) return { ok: false, motivo: `fecha registrada ${e.fechaPublicacion} distinta de la oficial ${fechaUrl}` }
    return { ok: true, titulo, fechaPublicacion: e.fechaPublicacion }
  }
  return { ok: true, titulo, fechaPublicacion: fechaPublicacionEnTexto(t) }
}

// Un anexo forma parte de la versión solo si su contenido corresponde.
export function identificarAnexo(texto: string, a: AnexoCatalogo): { ok: true } | { ok: false; motivo: string } {
  const t = normalizarOficial(texto)
  const faltantes = a.marcas.filter((m) => !t.includes(normalizarOficial(m)))
  return faltantes.length ? { ok: false, motivo: `anexo «${a.nombre}» no contiene: ${faltantes.join(' | ')}` } : { ok: true }
}

// 'en_uso': reconocido como aplicable por un documento oficial posterior; NO
// confirma la vigencia integral (en la base: desconocida + evidencia).
export type Vigencia = 'vigente' | 'en_uso' | 'modificada' | 'derogada' | 'desconocida'
export const PREFIJO_RECONOCIMIENTO = 'Reconocimiento oficial:'
// Reglas que dependen del texto de otro documento del catálogo.
export const dependenciaDe = (r: ReglaVigencia): string | null => (r.tipo === 'abrogado_por' || r.tipo === 'modificado_por' || r.tipo === 'derogado_parcialmente_por' ? r.identidad : null)
export type ResultadoVigencia = { vigencia: Vigencia; evidencia: string | null; sucesor: string | null; ultimaReforma?: string | null }

// textoDe: texto normalizado de otro documento del catálogo ya verificado.
// evidenciaExterna: texto normalizado del documento citado por la regla.
export function evaluarVigencia(regla: ReglaVigencia, ctx: { textoPropio: string; textoDe: (identidad: string) => string | null; evidenciaExterna: string | null; hoy: string }): ResultadoVigencia {
  const propio = ctx.textoPropio
  switch (regla.tipo) {
    case 'compilacion_oficial': {
      if (!propio.includes(regla.marcaReforma)) return { vigencia: 'desconocida', evidencia: null, sucesor: null }
      const m = propio.match(/ultima reforma publicada[^0-9a-z]{0,20}(?:dof|p\.?\s?o\.?|en el periodico oficial)?[^0-9]{0,20}(\d{1,2}[-/ ](?:\d{1,2}|[a-z]{3,10})[-/ ](?:de )?\d{4})/)
      return { vigencia: 'vigente', evidencia: `Texto vigente compilado por el órgano legislativo${m ? `; última reforma publicada ${m[1]}` : ''}`, sucesor: null, ultimaReforma: m?.[1] ?? null }
    }
    case 'reconocido_por':
      return ctx.evidenciaExterna && ctx.evidenciaExterna.includes(regla.marca)
        ? { vigencia: 'en_uso', evidencia: `${PREFIJO_RECONOCIMIENTO} ${regla.descripcion} (${regla.url}); no confirma por sí sola la vigencia integral`, sucesor: null }
        : { vigencia: 'desconocida', evidencia: null, sucesor: null }
    case 'edicion_oficial':
      return { vigencia: 'desconocida', evidencia: `Edición oficial: ${regla.descripcion}`, sucesor: null }
    case 'derogado_parcialmente_por': {
      const otro = ctx.textoDe(regla.identidad)
      return otro && otro.includes(regla.marca)
        ? { vigencia: 'modificada', evidencia: `Derogación parcial según el texto oficial de ${regla.identidad}: «${regla.marca}»`, sucesor: null }
        : { vigencia: 'desconocida', evidencia: null, sucesor: null }
    }
    case 'ciclo_propio':
      if (!propio.includes(regla.marcaInicio) || !propio.includes(regla.marcaFin)) return { vigencia: 'desconocida', evidencia: null, sucesor: null }
      return ctx.hoy >= regla.inicio && ctx.hoy <= regla.fin
        ? { vigencia: 'vigente', evidencia: `Rige el ciclo del ${regla.marcaInicio} al ${regla.marcaFin} (texto del propio acuerdo)`, sucesor: null }
        : { vigencia: 'desconocida', evidencia: `Ciclo del ${regla.marcaInicio} al ${regla.marcaFin}: fuera de su periodo`, sucesor: null }
    case 'abrogado_por': {
      const otro = ctx.textoDe(regla.identidad)
      return otro && otro.includes(regla.marca)
        ? { vigencia: 'derogada', evidencia: `Abrogado (abrogación total) según el texto oficial de ${regla.identidad}: «${regla.marca}»`, sucesor: regla.identidad }
        : { vigencia: 'desconocida', evidencia: null, sucesor: null }
    }
    case 'modificado_por': {
      const otro = ctx.textoDe(regla.identidad)
      return otro && otro.includes(regla.marca)
        ? { vigencia: 'modificada', evidencia: `Modificado según el texto oficial de ${regla.identidad}: «${regla.marca}»`, sucesor: null }
        : { vigencia: 'desconocida', evidencia: null, sucesor: null }
    }
    default:
      return { vigencia: 'desconocida', evidencia: null, sucesor: null }
  }
}
