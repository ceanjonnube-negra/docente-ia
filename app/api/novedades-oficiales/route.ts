// app/api/novedades-oficiales/route.ts
//
// Novedades oficiales del docente autenticado (etapas 3B-1 y 3B-2).
// GET = consultar: solo lectura, no marca nada como entregado ni visto. Usa el cliente
// con el token del propio docente, así que las políticas RLS garantizan que
// solo lee SU perfil, SUS grupos y SUS instituciones; la inteligencia
// normativa (central y compartida) solo se lee en su estado «publicable».
// La personalización es determinista (lib/vigilancia/entrega.ts), sin IA.
// Inactiva fuera de la rama de pruebas (VIGILANCIA_ACTIVA).

import { autenticarRequestApi, extraerBearerToken } from '@/lib/server/authApi'
import { hoyEnMexico } from '@/lib/vigilancia/ejecutor'
import { construirPerfil, seleccionarEntrega, type PublicacionCentral } from '@/lib/vigilancia/entrega'

export const runtime = 'nodejs'

const json = (cuerpo: unknown, status = 200) => Response.json(cuerpo, { status, headers: { 'Cache-Control': 'no-store' } })

export async function GET(request: Request): Promise<Response> {
  if (process.env.VIGILANCIA_ACTIVA !== '1') return json({ error: 'No disponible.' }, 404)
  const auth = await autenticarRequestApi(extraerBearerToken(request))
  if (!auth.ok) return json({ error: auth.mensaje }, auth.status)
  const { supabase: sb, user } = auth
  const fallo = (e: { message: string } | null) => e ? json({ error: 'No se pudieron leer las novedades oficiales.' }, 500) : null

  // Datos confirmados del docente (RLS: solo los propios).
  const [perfil, vinculos, grupos] = await Promise.all([
    sb.from('perfiles_docentes').select('estado, nivel, rol, institucion_id').eq('id', user.id).maybeSingle(),
    sb.from('docente_instituciones').select('institucion_id').eq('docente_id', user.id),
    sb.from('grupos').select('institucion_id, nivel_educativo').eq('docente_id', user.id).eq('activo', true),
  ])
  const e1 = fallo(perfil.error ?? vinculos.error ?? grupos.error); if (e1) return e1
  const idsInstituciones = [...new Set([perfil.data?.institucion_id, ...(vinculos.data ?? []).map((v) => v.institucion_id), ...(grupos.data ?? []).map((g) => g.institucion_id)].filter(Boolean))]
  const instituciones = idsInstituciones.length ? await sb.from('instituciones').select('estado').in('id', idsInstituciones) : { data: [], error: null }
  const e2 = fallo(instituciones.error); if (e2) return e2
  const perfilEntrega = construirPerfil({ perfil: perfil.data ?? null, instituciones: instituciones.data ?? [], gruposActivos: grupos.data ?? [] })

  // Inteligencia central: solo lo verificado (publicable).
  const [novedades, entregadas] = await Promise.all([
    sb.from('novedades_oficiales').select('id, documento_id, version_id, estado_central, triaje, analisis, fecha_publicacion').eq('estado_central', 'publicable'),
    sb.from('novedades_docente').select('novedad_id').eq('docente_id', user.id),
  ])
  const e3 = fallo(novedades.error ?? entregadas.error); if (e3) return e3
  const idsDocumentos = [...new Set((novedades.data ?? []).map((n) => n.documento_id))]
  const documentos = idsDocumentos.length ? await sb.from('documentos_oficiales').select('id, identidad, fuente, titulo, dependencia, url, entidad_fuente, vigencia_juridica, fecha_entrada_vigor').in('id', idsDocumentos) : { data: [], error: null }
  const e4 = fallo(documentos.error); if (e4) return e4
  const porDocumento = new Map((documentos.data ?? []).map((d) => [d.id, d]))
  const publicaciones: PublicacionCentral[] = (novedades.data ?? []).flatMap((n) => {
    const d = porDocumento.get(n.documento_id)
    return d ? [{ novedad_id: n.id, documento_id: n.documento_id, version_id: n.version_id, identidad: d.identidad, fuente: d.fuente, titulo: d.titulo, dependencia: d.dependencia, url: d.url, fecha_publicacion: n.fecha_publicacion, entidad_fuente: d.entidad_fuente, estado_central: n.estado_central, triaje: n.triaje, analisis: n.analisis, vigencia_juridica: d.vigencia_juridica, fecha_entrada_vigor: d.fecha_entrada_vigor }] : []
  })
  const entrega = seleccionarEntrega(publicaciones, perfilEntrega, { hoy: hoyEnMexico(), entregadas: new Set((entregadas.data ?? []).map((x) => x.novedad_id)) })

  // Entregas activas para la pantalla inicial: el snapshot guardado (fuente
  // única de verdad), de los últimos 7 días, no descartadas, sustituidas ni
  // incorporadas a una conversación. Es solo presentación: nada se borra.
  const desde = new Date(Date.now() - 7 * 24 * 60 * 60 * 1000).toISOString()
  const activas = await sb.from('entregas_novedades').select('id, texto, contenido, estado, novedades, versiones, creada_en')
    .eq('docente_id', user.id).in('estado', ['entregada', 'vista']).gte('creada_en', desde).order('creada_en', { ascending: true })
  const e5 = fallo(activas.error); if (e5) return e5
  return json({ perfil: perfilEntrega, ...entrega, activas: activas.data ?? [] })
}

// Acciones explícitas del docente, solo sobre sus filas (auth.uid()):
// entregar (snapshot atómico), vista y descartar (sobre una entrega exacta)
// e incorporar (al iniciar una conversación desde la pantalla inicial).
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/
export async function POST(request: Request): Promise<Response> {
  if (process.env.VIGILANCIA_ACTIVA !== '1') return json({ error: 'No disponible.' }, 404)
  const auth = await autenticarRequestApi(extraerBearerToken(request))
  if (!auth.ok) return json({ error: auth.mensaje }, auth.status)
  let cuerpo: { accion?: string; novedades?: unknown; versiones?: unknown; texto?: unknown; contenido?: unknown; entrega?: unknown; entregas?: unknown; conversacion?: unknown }
  try { cuerpo = await request.json() } catch { return json({ error: 'Solicitud inválida.' }, 400) }
  const uuids = (x: unknown) => Array.isArray(x) && x.every((y) => typeof y === 'string' && UUID.test(y)) ? x as string[] : null
  const ENTREGA = /^novedades-[a-z0-9]{6,40}$/
  if (cuerpo.accion === 'entregar') {
    const novedades = uuids(cuerpo.novedades), versiones = uuids(cuerpo.versiones)
    if (!novedades?.length || novedades.length > 50 || versiones?.length !== novedades.length || typeof cuerpo.texto !== 'string' || !cuerpo.texto.trim()) return json({ error: 'Solicitud inválida.' }, 400)
    const r = await auth.supabase.rpc('vigilancia_entregar_novedades', { p_novedades: novedades, p_versiones: versiones, p_texto: cuerpo.texto, p_contenido: cuerpo.contenido && typeof cuerpo.contenido === 'object' ? cuerpo.contenido : {} })
    return r.error ? json({ error: 'No se pudo registrar la entrega.' }, 500) : json(r.data)
  }
  if (cuerpo.accion === 'vista' || cuerpo.accion === 'descartar') {
    if (typeof cuerpo.entrega !== 'string' || !ENTREGA.test(cuerpo.entrega)) return json({ error: 'Solicitud inválida.' }, 400)
    const r = await auth.supabase.rpc('vigilancia_marcar_entrega', { p_entrega: cuerpo.entrega, p_estado: cuerpo.accion === 'vista' ? 'vista' : 'descartada' })
    return r.error ? json({ error: 'No se pudo actualizar el estado.' }, 500) : json({ estado: r.data })
  }
  if (cuerpo.accion === 'incorporar') {
    const entregas = Array.isArray(cuerpo.entregas) ? cuerpo.entregas.filter((x): x is string => typeof x === 'string' && ENTREGA.test(x)) : []
    if (!entregas.length || entregas.length > 20 || typeof cuerpo.conversacion !== 'string' || !UUID.test(cuerpo.conversacion)) return json({ error: 'Solicitud inválida.' }, 400)
    const r = await auth.supabase.rpc('vigilancia_incorporar_entregas', { p_entregas: entregas, p_conversacion: cuerpo.conversacion })
    return r.error ? json({ error: 'No se pudo registrar la incorporación.' }, 500) : json(r.data)
  }
  return json({ error: 'Acción no válida.' }, 400)
}
