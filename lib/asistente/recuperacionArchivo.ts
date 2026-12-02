// lib/asistente/recuperacionArchivo.ts
//
// Formulario POST nativo con la sesión vigente del docente —el mecanismo de
// las vistas previas de planeación— y recuperación del archivo ORIGINAL
// (Word/PDF) con POST /api/archivos/descargar en modo autenticado, que
// verifica en el servidor que el archivo sea del docente. Funciona en
// iPhone, Android y web. Lo usan las tarjetas del Chat (enlace vencido) y
// Historial; nunca regenera el documento ni llama a la IA.

import type { SupabaseClient } from '@supabase/supabase-js'
import { supabase } from '@/lib/supabaseClient'

export async function tokenSesionVigente(): Promise<string | null> {
  try {
    const { data: { session } } = await supabase.auth.getSession()
    return session?.access_token ?? null
  } catch {
    return null
  }
}

// action = SOLO la ruta: ni los datos ni la credencial forman parte de la
// URL — van como campos ocultos del cuerpo del POST.
export function enviarFormularioPost(ruta: string, campos: [string, string][], token: string, destino?: string) {
  const formulario = document.createElement('form')
  formulario.method = 'POST'
  formulario.action = ruta
  formulario.style.display = 'none'
  if (destino) formulario.target = destino
  for (const [clave, valor] of [...campos, ['token', token] as [string, string]]) {
    const campo = document.createElement('input')
    campo.type = 'hidden'
    campo.name = clave
    campo.value = valor
    formulario.appendChild(campo)
  }
  document.body.appendChild(formulario)
  formulario.submit()
  formulario.remove()
}

// Solo un PDF se puede ver en línea; Word y los demás formatos solo se
// descargan (el navegador no los muestra).
export type ModoRecuperacion = 'ver' | 'descargar'
export function modosRecuperacion(formato: string): ModoRecuperacion[] {
  return formato === 'pdf' ? ['ver', 'descargar'] : ['descargar']
}

// Acciones del archivo original de un documento de Historial
// (documentos_generados.archivo_formato). Sin formato conocido, ninguna.
export type AccionArchivoOriginal = { modo: ModoRecuperacion; etiqueta: string }
export function accionesArchivoOriginal(formato: string | null | undefined): AccionArchivoOriginal[] {
  if (formato !== 'word' && formato !== 'pdf' && formato !== 'powerpoint' && formato !== 'excel') return []
  return modosRecuperacion(formato).map((modo) => ({
    modo,
    etiqueta: modo === 'ver' ? '👁️ Ver PDF' : formato === 'pdf' ? '⬇️ Descargar PDF' : '⬇️ Descargar original',
  }))
}

// Ambos originales de una planeación aprobada (Hito 1, Parte 3). Su único
// registro en Historial está vinculado al Word; el PDF original vive en
// planeacion_proyectos.evaluacion.documento_pdf, junto al Word. Se ubica
// por el archivo_id del Word con el cliente del docente: RLS solo deja
// ver proyectos de SUS planeaciones. Nunca crea registros ni regenera
// nada, y no es autoridad: al recuperar, el servidor vuelve a verificar
// que el archivo sea del docente (recuperarArchivoPropio).
export type ArchivoOriginalDocumento = { archivoId: string; formato: string }
const UUID_ARCHIVO = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

export async function pdfOriginalDePlaneacion(sb: Pick<SupabaseClient, 'from'>, archivoIdWord: string): Promise<ArchivoOriginalDocumento | null> {
  if (!UUID_ARCHIVO.test(archivoIdWord)) return null
  try {
    const { data } = await sb.from('planeacion_proyectos').select('evaluacion').eq('evaluacion->documento_word->>archivo_id', archivoIdWord).limit(1)
    const evaluacion = (data?.[0] as { evaluacion?: { documento_word?: { archivo_id?: unknown }; documento_pdf?: { archivo_id?: unknown } } } | undefined)?.evaluacion
    const pdf = evaluacion?.documento_pdf?.archivo_id
    return evaluacion?.documento_word?.archivo_id === archivoIdWord && typeof pdf === 'string' && UUID_ARCHIVO.test(pdf) && pdf !== archivoIdWord
      ? { archivoId: pdf, formato: 'pdf' }
      : null
  } catch {
    return null
  }
}

// Acciones de los originales de un documento: con un solo archivo, las de
// siempre (accionesArchivoOriginal); con Word y PDF, las del PDF (Ver y
// Descargar) y "Descargar Word".
export type AccionArchivoDocumento = AccionArchivoOriginal & { archivoId: string }
export function accionesArchivosOriginales(archivos: ArchivoOriginalDocumento[]): AccionArchivoDocumento[] {
  const validos = archivos.filter((a, i) => UUID_ARCHIVO.test(a.archivoId) && accionesArchivoOriginal(a.formato).length > 0 && archivos.findIndex((b) => b.archivoId === a.archivoId) === i)
  if (validos.length <= 1) return validos.flatMap((a) => accionesArchivoOriginal(a.formato).map((x) => ({ ...x, archivoId: a.archivoId })))
  const orden = (f: string) => (f === 'pdf' ? 0 : 1)
  return [...validos].sort((a, b) => orden(a.formato) - orden(b.formato)).flatMap((a) =>
    accionesArchivoOriginal(a.formato).map((x) => ({ ...x, archivoId: a.archivoId, etiqueta: a.formato === 'word' ? '⬇️ Descargar Word' : x.etiqueta })))
}

// El archivo se identifica por archivoId (registro en archivos_generados)
// o, en tarjetas antiguas, por su URL firmada persistida.
export type ReferenciaArchivoOriginal = { archivoId?: string | null; url?: string | null }

function enviarRecuperacion(referencia: ReferenciaArchivoOriginal, modo: ModoRecuperacion, token: string, destino?: string) {
  const archivo: [string, string] = referencia.archivoId ? ['archivoId', referencia.archivoId] : ['u', referencia.url ?? '']
  enviarFormularioPost('/api/archivos/descargar', [['modo', modo], archivo], token, destino)
}

export function recuperarArchivo(referencia: ReferenciaArchivoOriginal, modo: ModoRecuperacion, alFallar: () => void) {
  if (!referencia.archivoId && !referencia.url) { alFallar(); return }
  if (modo === 'ver') {
    // La ventana se abre en el mismo toque (Safari en iPhone bloquea
    // window.open después de un await).
    const nombreVentana = `archivo-${Date.now()}`
    const ventana = window.open('', nombreVentana)
    if (!ventana) { alFallar(); return }
    void tokenSesionVigente().then((token) => {
      if (!token) { ventana.close(); alFallar(); return }
      enviarRecuperacion(referencia, modo, token, nombreVentana)
    })
    return
  }
  void tokenSesionVigente().then((token) => {
    if (!token) { alFallar(); return }
    enviarRecuperacion(referencia, modo, token)
  })
}

// ------------------------------------------------------------------
// Word/PDF de una versión de planeación (pestaña Planeación, Hito 2 5b).
// La ruta resuelve el archivo EXACTO de la versión (o lo genera una sola
// vez si se pidió generar) y el original se entrega por la misma
// recuperación autenticada de arriba. Sin IA.
// ------------------------------------------------------------------
export type FormatoVersionArchivo = 'word' | 'pdf'
export type ResultadoArchivoVersionCliente =
  | { estado: 'archivo'; archivoId: string; generado: boolean }
  | { estado: 'en_proceso' | 'inexistente' | 'sin_archivo' | 'error' | 'sesion' | 'no_disponible' }

const ESTADOS_CLIENTE = new Set(['en_proceso', 'inexistente', 'sin_archivo', 'error', 'sesion', 'no_disponible'])

// Si otra solicitud (otro dispositivo o un toque repetido) ya lo está
// preparando, espera y vuelve a preguntar: nunca genera en paralelo.
export async function pedirArchivoDeVersion(
  versionId: string,
  formato: FormatoVersionArchivo,
  opciones: { token: string; soloExistente: boolean; solicitar?: typeof fetch; esperar?: (ms: number) => Promise<void>; intentos?: number }
): Promise<ResultadoArchivoVersionCliente> {
  const solicitar = opciones.solicitar ?? fetch
  const esperar = opciones.esperar ?? ((ms: number) => new Promise<void>((r) => setTimeout(r, ms)))
  const intentos = opciones.intentos ?? 8
  let zonaHoraria: string | undefined
  try { zonaHoraria = Intl.DateTimeFormat().resolvedOptions().timeZone } catch { zonaHoraria = undefined }
  for (let i = 0; i < intentos; i++) {
    let json: { estado?: string; archivoId?: string; generado?: boolean }
    try {
      const res = await solicitar(`/api/planeaciones/versiones/${encodeURIComponent(versionId)}/archivo`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${opciones.token}` },
        body: JSON.stringify({ formato, soloExistente: opciones.soloExistente, zonaHoraria }),
      })
      json = await res.json()
    } catch {
      return { estado: 'error' }
    }
    if (json.estado === 'archivo' && json.archivoId) return { estado: 'archivo', archivoId: json.archivoId, generado: json.generado === true }
    if (json.estado === 'en_proceso' && i < intentos - 1) { await esperar(2500); continue }
    return { estado: ESTADOS_CLIENTE.has(json.estado ?? '') ? (json.estado as Exclude<ResultadoArchivoVersionCliente['estado'], 'archivo'>) : 'error' }
  }
  return { estado: 'en_proceso' }
}

// Ver o Descargar el original de la versión (nunca genera). La ventana de
// "Ver" se abre en el mismo toque (Safari en iPhone bloquea window.open
// después de un await) y se cierra si no hay archivo que mostrar.
export function recuperarArchivoDeVersion(versionId: string, formato: FormatoVersionArchivo, modo: ModoRecuperacion, alTerminar: (r: ResultadoArchivoVersionCliente) => void) {
  const nombreVentana = modo === 'ver' ? `archivo-${Date.now()}` : undefined
  const ventana = nombreVentana ? window.open('', nombreVentana) : null
  if (nombreVentana && !ventana) { alTerminar({ estado: 'error' }); return }
  void (async () => {
    const token = await tokenSesionVigente()
    if (!token) { ventana?.close(); alTerminar({ estado: 'sesion' }); return }
    const r = await pedirArchivoDeVersion(versionId, formato, { token, soloExistente: true })
    if (r.estado !== 'archivo') { ventana?.close(); alTerminar(r); return }
    enviarRecuperacion({ archivoId: r.archivoId }, modo, token, nombreVentana)
    alTerminar(r)
  })()
}

// Generar el Word/PDF que le falta a la versión (una sola vez, desde su
// snapshot canónico, con la infraestructura de la etapa 4).
export async function generarArchivoDeVersion(versionId: string, formato: FormatoVersionArchivo): Promise<ResultadoArchivoVersionCliente> {
  const token = await tokenSesionVigente()
  if (!token) return { estado: 'sesion' }
  return pedirArchivoDeVersion(versionId, formato, { token, soloExistente: false })
}

// Texto completo de un documento académico (Copiar), desde su fuente
// autorizada en el servidor.
// null: el documento ya no está disponible (eliminado o inexistente).
// Rechaza ante un fallo pasajero (sesión, red, servidor): se puede reintentar.
export async function obtenerTextoAcademico(archivoId: string): Promise<string | null> {
  if (!UUID_ARCHIVO.test(archivoId)) return null
  const token = await tokenSesionVigente()
  if (!token) throw new Error('sesion')
  const r = await fetch('/api/documentos-academicos/texto', { method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` }, body: JSON.stringify({ archivoId }), cache: 'no-store' })
  if (r.status === 404 || r.status === 410) return null
  if (!r.ok) throw new Error(`estado ${r.status}`)
  const datos = (await r.json()) as { texto?: unknown }
  return typeof datos.texto === 'string' && datos.texto.trim() ? datos.texto : null
}
