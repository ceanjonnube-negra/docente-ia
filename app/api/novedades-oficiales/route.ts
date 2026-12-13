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

  // Entrega ya registrada y persistida que el docente aún no vio: se informa
  // para recuperar EL MISMO mensaje (nunca se vuelve a entregar). Solo
  // estado «entregada»: lo visto o descartado no vuelve a aparecer.
  let pendiente: { mensaje_id: string; conversacion_id: string; mensaje: { texto: string; contenido: unknown; creado_en: string } } | null = null
  const porVer = await sb.from('novedades_docente').select('mensaje_id').eq('docente_id', user.id).eq('estado', 'entregada')
  const e5 = fallo(porVer.error); if (e5) return e5
  const idsPorVer = new Set((porVer.data ?? []).map((x) => x.mensaje_id).filter(Boolean))
  if (idsPorVer.size) {
    const filas = await sb.from('mensajes_chat').select('id, conversacion_id, texto, contenido, creado_en').eq('docente_id', user.id).like('id', '%:novedades-%').order('creado_en', { ascending: false }).limit(20)
    const e6 = fallo(filas.error); if (e6) return e6
    for (const f of filas.data ?? []) {
      const mensajeId = f.id.slice(f.id.indexOf(':') + 1)
      if (!idsPorVer.has(mensajeId)) continue
      const conversacion = await sb.from('conversaciones_chat').select('id').eq('id', f.conversacion_id).is('eliminada_en', null).maybeSingle()
      if (conversacion.data) { pendiente = { mensaje_id: mensajeId, conversacion_id: f.conversacion_id, mensaje: { texto: f.texto, contenido: f.contenido, creado_en: f.creado_en } }; break }
    }
  }
  return json({ perfil: perfilEntrega, ...entrega, pendiente })
}

// Acciones explícitas del docente: entregar (registro + mensaje del Chat en
// una transacción), vista (al verse en pantalla) y descartar. Solo sobre sus filas
// (funciones con auth.uid()); entregar es atómico e idempotente.
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/
export async function POST(request: Request): Promise<Response> {
  if (process.env.VIGILANCIA_ACTIVA !== '1') return json({ error: 'No disponible.' }, 404)
  const auth = await autenticarRequestApi(extraerBearerToken(request))
  if (!auth.ok) return json({ error: auth.mensaje }, auth.status)
  let cuerpo: { accion?: string; novedades?: unknown; mensaje?: Record<string, unknown> }
  try { cuerpo = await request.json() } catch { return json({ error: 'Solicitud inválida.' }, 400) }
  const novedades = Array.isArray(cuerpo.novedades) ? cuerpo.novedades.filter((x): x is string => typeof x === 'string' && UUID.test(x)) : []
  if (!novedades.length || novedades.length > 50) return json({ error: 'Solicitud inválida.' }, 400)
  if (cuerpo.accion === 'entregar') {
    // Entrega y mensaje del Chat en una sola transacción (todo o nada).
    if (!cuerpo.mensaje || typeof cuerpo.mensaje !== 'object') return json({ error: 'Solicitud inválida.' }, 400)
    const r = await auth.supabase.rpc('vigilancia_entregar_novedades', { p_novedades: novedades, p_mensaje: cuerpo.mensaje })
    return r.error ? json({ error: 'No se pudo registrar la entrega.' }, 500) : json(r.data)
  }
  if (cuerpo.accion === 'vista' || cuerpo.accion === 'descartar') {
    const r = await auth.supabase.rpc('vigilancia_marcar_novedades', { p_novedades: novedades, p_estado: cuerpo.accion === 'vista' ? 'vista' : 'descartada' })
    return r.error ? json({ error: 'No se pudo actualizar el estado.' }, 500) : json({ actualizadas: r.data })
  }
  return json({ error: 'Acción no válida.' }, 400)
}
