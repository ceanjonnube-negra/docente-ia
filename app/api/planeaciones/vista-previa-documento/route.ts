import { NextRequest, NextResponse } from 'next/server'
import { gunzipSync } from 'node:zlib'
import { autenticarRequestApi, leerFormularioPost, respuestaErrorNavegacion } from '@/lib/server/authApi'
import { generarPdfBuffer, nombreArchivoPdf } from '@/lib/documentGen/generarPdfServidor'
import { extraerTitulo } from '@/lib/documentGen/parseContenido'
import { perfilConGrupoAcademico } from '@/lib/documentGen/encabezadoDocumento'
import { encabezadoDeIdentidad, identidadHistorica, type IdentidadAcademica } from '@/lib/planeacion/destinoAcademico'
import { anexoDocente, type AnexoDocente } from '@/lib/documentGen/anexoDocente'
import { procedenciaParaContenido } from '@/lib/planeacion/procedenciaPlaneacion'
import { identidadDelTurnoPersistido } from '@/lib/chat/referenteDocumento'

export const runtime = 'nodejs'

const REGEX_UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const IDENTIFICADOR_VISTA_PREVIA = 'VISTA PREVIA — PENDIENTE DE APROBACIÓN'

// Vista previa DESCARGABLE del documento de planeación completo de un
// borrador TODAVÍA NO APROBADO (corrección funcional — "falta mostrar
// y descargar la planeación"), hermana de vista-previa-hoja/route.ts:
// mismo criterio, a propósito NO sube nada a Storage, NO crea ninguna
// fila en base de datos — genera el PDF en memoria a partir del propio
// texto completo que Claude ya redactó (nunca un resumen reducido) y
// lo devuelve directo en la respuesta HTTP. Reutiliza el mismo
// generador ya usado para Word/PDF/PPT/Excel de documentos formales
// (generarPdfBuffer, lib/documentGen/generarPdfServidor.ts) — nunca un
// generador nuevo ni una segunda interpretación del contenido.
//
// GET (no POST) por la misma razón que vista-previa-hoja: el botón
// "Descargar"/"Abrir" del Chat IA hace window.open(url), una
// navegación directa sin cabeceras — la autenticación viaja en la URL
// como query param `token`. El texto completo del borrador (a
// diferencia de los datos compactos de la hoja) puede ser largo — se
// comprime con gzip antes de codificar en base64url para mantener la
// URL dentro de límites seguros, sin depender de ninguna persistencia
// ni de un segundo viaje al servidor para "guardar" el borrador.
// Solo POST: la credencial viaja en el CUERPO del formulario, nunca en la
// URL (historial, logs, enlaces compartidos). GET se rechaza siempre.
export function GET() {
  return respuestaErrorNavegacion('Abre la vista previa desde el Chat.', 405, { Allow: 'POST' })
}

export async function POST(req: NextRequest) {
  try {
    const parametros = await leerFormularioPost(req)
    if (!parametros) return respuestaErrorNavegacion('Solicitud de vista previa inválida.', 400)
    const token = parametros.get('token')
    const datosComprimidos = parametros.get('datos')
    // Validación explícita del tipo de documento (corrección "el
    // adjunto de planeación abre la hoja de evaluación") — esta ruta
    // SOLO genera la planeación completa; nunca decide qué generar
    // solo por a qué endpoint llegó la petición ni por el nombre del
    // archivo. Un tipoDocumento ausente o distinto de "planeacion" es
    // un error controlado, nunca un valor por defecto silencioso.
    const tipoDocumento = parametros.get('tipoDocumento')
    if (tipoDocumento !== 'planeacion') {
      return respuestaErrorNavegacion('Tipo de documento inválido para esta vista previa.', 400)
    }
    if (!token || !datosComprimidos) {
      return respuestaErrorNavegacion('Faltan parámetros para generar la vista previa.', 400)
    }
    // modo (CORRECCIÓN AISLADA — "separar 'Ver PDF' de 'Descargar
    // PDF'"): 'ver' sirve el MISMO pdf en línea (para abrir en una
    // pestaña nueva sin forzar descarga); 'descargar' (default,
    // comportamiento previo) fuerza la descarga con
    // application/octet-stream — Safari en iPhone trata ese
    // Content-Type como binario genérico en vez de intentar mostrarlo
    // en su visor integrado. Nunca cambia el buffer generado, solo las
    // cabeceras de la respuesta.
    const modo = parametros.get('modo') === 'ver' ? 'ver' : 'descargar'

    const auth = await autenticarRequestApi(token)
    if (!auth.ok) {
      return respuestaErrorNavegacion(auth.mensaje, auth.status)
    }
    const docenteId = auth.user.id
    const supabase = auth.supabase

    let texto: string
    let zonaHoraria: string | null
    // Referencia al turno del borrador (la pone el servidor en el enlace). Los
    // campos grupoId/gradoDestino de enlaces anteriores se ignoran: nunca son
    // fuente de la identidad académica ni autorización.
    let turno: { conversacionId: string; turnoId: string } | null
    try {
      const json = gunzipSync(Buffer.from(datosComprimidos, 'base64url')).toString('utf-8')
      const datos = JSON.parse(json) as { texto?: string; zonaHoraria?: string | null; conversacionId?: string | null; turnoId?: string | null }
      if (!datos.texto?.trim()) throw new Error('texto vacío')
      if ((datos.conversacionId != null || datos.turnoId != null) && !(REGEX_UUID.test(datos.conversacionId ?? '') && REGEX_UUID.test(datos.turnoId ?? ''))) throw new Error('referencia inválida')
      texto = datos.texto
      zonaHoraria = datos.zonaHoraria ?? null
      turno = datos.conversacionId && datos.turnoId ? { conversacionId: datos.conversacionId, turnoId: datos.turnoId } : null
    } catch {
      return respuestaErrorNavegacion('Datos de la vista previa inválidos.', 400)
    }

    // Identidad académica: la MISMA fuente que el archivo definitivo — la copia
    // autoritativa del turno del borrador (turnos_chat, RLS del docente). Turno
    // aún sin guardar, fallido o ajeno: falla cerrada con un mensaje claro.
    // Enlaces anteriores sin referencia: solo lo que el texto declara
    // explícitamente (nunca el grupo activo ni el perfil).
    let identidad: IdentidadAcademica
    // Procedencia del MISMO turno (fuentes y calidad que guardó el servidor),
    // solo la que corresponde al texto de esta vista previa: el anexo de
    // fuentes y avisos, igual que en los demás documentos.
    let anexo: AnexoDocente | null = null
    if (turno) {
      const r = await identidadDelTurnoPersistido(supabase, docenteId, turno.conversacionId, turno.turnoId)
      if (r.estado !== 'ok') {
        return r.estado === 'ajeno' ? respuestaErrorNavegacion('No tienes acceso a este documento.', 403)
          : r.estado === 'pendiente' ? respuestaErrorNavegacion('La planeación todavía se está guardando. Vuelve a intentarlo en unos segundos.', 409)
          : r.estado === 'fallido' ? respuestaErrorNavegacion('Esta planeación no se guardó. Vuelve a generarla desde el Chat.', 409)
          : respuestaErrorNavegacion('No se pudo verificar el documento.', 500)
      }
      identidad = r.identidad
      anexo = anexoDocente(procedenciaParaContenido([{ procedencia: r.procedencia, texto: r.texto, delTurno: true }], texto))
    } else {
      identidad = identidadHistorica(null, texto)
    }
    const { data: perfilDocente } = await supabase.from('perfiles_docentes').select('*').eq('id', docenteId).single()
    const perfil = perfilConGrupoAcademico(perfilDocente, encabezadoDeIdentidad(identidad))

    // Marca discreta de "todavía no aprobado" — mismo criterio que
    // IDENTIFICADOR_VISTA_PREVIA en la hoja de evaluación, como una
    // línea más del documento (analizarContenido la trata como un
    // párrafo corto, sin alterar el resto del formato).
    const textoConMarca = `${texto}\n\n${IDENTIFICADOR_VISTA_PREVIA}`

    const bufferPdf = await generarPdfBuffer(textoConMarca, perfil, zonaHoraria, { anexo })
    // Nombre real del proyecto (no un nombre técnico genérico) — mismo
    // criterio que la hermana Word, ver vista-previa-documento-word/route.ts.
    const nombreSugerido = nombreArchivoPdf(extraerTitulo(texto))

    return new NextResponse(new Uint8Array(bufferPdf), {
      status: 200,
      headers: modo === 'ver'
        ? {
            'Content-Type': 'application/pdf',
            'Content-Disposition': `inline; filename="${nombreSugerido}"`,
            'Cache-Control': 'no-store',
          }
        : {
            'Content-Type': 'application/octet-stream',
            'Content-Disposition': `attachment; filename="${nombreSugerido}"`,
            'Cache-Control': 'private, no-store, max-age=0',
            'X-Content-Type-Options': 'nosniff',
          },
    })
  } catch (err) {
    console.error('Error en POST /api/planeaciones/vista-previa-documento:', err instanceof Error ? err.message : 'desconocido')
    return respuestaErrorNavegacion('No fue posible generar la vista previa.', 500)
  }
}
