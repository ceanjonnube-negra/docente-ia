// lib/ia/almacenValoracionesSupabase.ts
//
// Hito 4d-1 — almacén permanente de valoraciones pedagógicas sobre
// public.valoraciones_pedagogicas (migración 20261203000000). Solo
// servidor, con el cliente de servicio, y SIEMPRE después de que quien
// llama autenticó al docente y verificó su contexto académico con el
// cliente del docente (ver generarDocumentoAcademico). La única escritura
// es la RPC registrar_valoracion_pedagogica: la base asigna el número de
// versión, valida el contexto completo y la versión de privacidad.

import type { SupabaseClient } from '@supabase/supabase-js'
import { ErrorPrivacidadValoracion, type AlmacenValoraciones, type ResultadoGuardado, type ValoracionPedagogicaV1 } from '../seguimiento/valoracionPedagogica'

type ErrorBD = { code?: string; message?: string } | null

// Fallos transitorios (red, conexión, sobrecarga): se reintenta la misma
// escritura; la RPC es idempotente para la versión inicial.
const transitorio = (e: ErrorBD) => !!e && (!e.code || /^(08|53|57P)/.test(e.code))

async function conReintentos<T>(fn: () => Promise<{ data: T; error: ErrorBD }>, intentos = 3): Promise<T> {
  let ultimo: ErrorBD = null
  for (let i = 0; i < intentos; i++) {
    const { data, error } = await fn()
    if (!error) return data
    ultimo = error
    if (!transitorio(error)) break
    await new Promise((r) => setTimeout(r, 200 * (i + 1)))
  }
  throw Object.assign(new Error(ultimo?.message ?? 'Error del almacén de valoraciones'), { code: ultimo?.code })
}

export function almacenValoracionesSupabase(sb: SupabaseClient): AlmacenValoraciones {
  return {
    async listar(f) {
      const filas = await conReintentos(async () => (await sb.from('valoraciones_pedagogicas')
        .select('contenido')
        .eq('docente_id', f.docenteId).eq('grupo_id', f.grupoId).eq('clave', f.clave)
        .order('numero', { ascending: false })) as { data: { contenido: ValoracionPedagogicaV1 }[] | null; error: ErrorBD })
      return (filas ?? []).map((x) => x.contenido)
    },

    async versionPrivacidad(grupoId, cicloEscolarId) {
      const fila = await conReintentos(async () => (await sb.from('valoraciones_pedagogicas_privacidad')
        .select('version').eq('grupo_id', grupoId).eq('ciclo_escolar_id', cicloEscolarId).maybeSingle()) as { data: { version: number } | null; error: ErrorBD })
      return Number(fila?.version ?? 0)
    },

    // Por las columnas canónicas de la identidad académica (índice historial).
    async ultimaDeIdentidad(i) {
      let q = sb.from('valoraciones_pedagogicas').select('contenido')
        .eq('docente_id', i.docenteId).eq('grupo_id', i.grupoId).eq('ciclo_escolar_id', i.cicloEscolarId)
        .eq('tipo', i.tipo).eq('alcance_tipo', i.alcance.tipo)
      q = i.sujeto.tipo === 'alumno' ? q.eq('inscripcion_id', i.sujeto.inscripcionId) : q.is('inscripcion_id', null)
      q = i.alcance.tipo === 'periodo' ? q.eq('periodo_id', i.alcance.id) : q.is('periodo_id', null)
      const fila = await conReintentos(async () => (await q.order('creada_en', { ascending: false }).limit(1).maybeSingle()) as { data: { contenido: ValoracionPedagogicaV1 } | null; error: ErrorBD })
      return fila?.contenido ?? null
    },

    async guardar(v, extra) {
      // La base necesita el id de la versión base; se resuelve aquí por
      // docente, clave y número (la RPC vuelve a validar el contexto completo).
      let basadaEnId: string | null = null
      if (v.basadaEn) {
        const base = await conReintentos(async () => (await sb.from('valoraciones_pedagogicas').select('id')
          .eq('docente_id', v.identidad.docenteId).eq('clave', v.basadaEn!.clave).eq('numero', v.basadaEn!.numero).maybeSingle()) as { data: { id: string } | null; error: ErrorBD })
        if (!base) throw new Error('La versión base ya no existe.')
        basadaEnId = base.id
      }
      try {
        const r = await conReintentos(async () => (await sb.rpc('registrar_valoracion_pedagogica', {
          p_docente_id: v.identidad.docenteId,
          p_contenido: v,
          p_basada_en_id: basadaEnId,
          p_version_privacidad: extra?.versionPrivacidad ?? null,
        })) as { data: { resultado: ResultadoGuardado['resultado']; valoracion: ValoracionPedagogicaV1 } | null; error: ErrorBD })
        if (!r || !r.valoracion) throw new Error('La base no devolvió la valoración registrada.')
        return { resultado: r.resultado, valoracion: r.valoracion }
      } catch (e) {
        if (e instanceof Error && e.message.includes('VALORACION_PRIVACIDAD_CAMBIO')) throw new ErrorPrivacidadValoracion(e.message)
        throw e
      }
    },
  }
}
