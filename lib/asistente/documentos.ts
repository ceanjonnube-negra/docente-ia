// lib/asistente/documentos.ts
//
// Distingue una respuesta conversacional de un documento formal generado
// por el asistente (planeación, rúbrica, examen, citatorio, resumen). El
// system prompt de /api/chat garantiza que todo documento formal empiece
// con uno de estos títulos (ver MODO DOCUMENTO), así que basta con mirar
// el inicio del texto — nada de heurísticas de longitud poco confiables.

// Los mismos prefijos sirven para reconocer documentos en Supabase (índice
// documental de P3b, persistencia.ts): una sola definición.
import { esConfirmacionDeArchivo } from './confirmacionOperacion'

export const PREFIJOS_TITULO_DOCUMENTO = ['📋', '📊', '📝', '📨', '📄', '📖']
const PATRON_TITULO_DOCUMENTO = new RegExp(`^(${PREFIJOS_TITULO_DOCUMENTO.join('|')})\\s*[A-ZÀ-Ý]`)
const PATRON_TITULO_DOCUMENTO_PREFIJO = new RegExp(`^(${PREFIJOS_TITULO_DOCUMENTO.join('|')})\\s*`)

export function esDocumentoFormal(texto: string): boolean {
  return PATRON_TITULO_DOCUMENTO.test(texto.trim())
}

// Documento formal precedido de un preámbulo conversacional BREVE («Aquí van
// cinco problemas…»): devuelve el documento sin el preámbulo (mismo criterio
// canónico, esDocumentoFormal), o null. Preámbulo: como mucho dos renglones y
// 300 caracteres, sin reactivos numerados ni otro título. Una respuesta que
// no contiene un documento formal (una explicación con preguntas o listas)
// nunca se convierte en documento.
export function documentoTrasPreambulo(texto: string): string | null {
  if (esDocumentoFormal(texto)) return null
  const lineas = texto.split('\n')
  const i = lineas.findIndex((l) => PATRON_TITULO_DOCUMENTO.test(l.trim()))
  if (i <= 0) return null
  const preambulo = lineas.slice(0, i).join('\n').trim()
  if (!preambulo || preambulo.split('\n').filter((l) => l.trim()).length > 2 || preambulo.length > 300 || /^\s*(?:_{2,}\s*)?\d{1,2}[.)]\s/m.test(preambulo)) return null
  return lineas.slice(i).join('\n').trim()
}

// Material educativo sin encabezado formal: cuando la clasificación canónica
// del turno ya determinó que se pidió un material (perfil de Nivel0 y
// estructura de reactivos), su identidad documental no depende de que el
// generador escriba «📝 ACTIVIDAD»: se presenta con el encabezado canónico
// (tipo según su estructura, fase de destino) y el mismo cuerpo, sin el
// preámbulo breve. null si ya es un documento formal o el preámbulo no es breve.
// Tipo del material según la intención EXPLÍCITA del docente (no según la
// estructura: un cuestionario o una actividad de opción múltiple no es un
// examen). Sin un tipo nombrado, «ACTIVIDAD».
export type TituloMaterial = 'EXAMEN' | 'CUESTIONARIO' | 'ACTIVIDAD'
export function tituloDeMaterialSolicitado(mensaje: string): TituloMaterial {
  return tipoMaterialExplicito(mensaje) ?? 'ACTIVIDAD'
}

// Identidad documental EXPLÍCITA de un material: el tipo que el docente
// nombra (examen, cuestionario, actividad/ejercicios/hoja de trabajo). Si
// nombra más de uno («una actividad para repasar antes del examen»), no hay
// intención inequívoca: null. En una modificación solo cuenta una
// conversión explícita («conviértelo en examen», «que sea un cuestionario»):
// «agrégale dos ejercicios» no cambia el tipo del documento.
const TIPOS_NOMBRADOS: [TituloMaterial, RegExp][] = [
  ['EXAMEN', /\b(?:examen|examenes|evaluacion|prueba escrita)\b/],
  ['CUESTIONARIO', /\bcuestionarios?\b/],
  ['ACTIVIDAD', /\b(?:actividad|actividades|ejercicios|hoja de trabajo|hojas de trabajo)\b/],
]
export function tipoMaterialExplicito(mensaje: string, o: { modificacion?: boolean } = {}): TituloMaterial | null {
  const n = mensaje.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase()
  const base = o.modificacion ? n.match(/\b(?:conviertelo|convierte(?:lo)?|transformalo|cambialo|pasalo|hazlo|que sea|como)\s+(?:a|en)?\s*(?:un|una)?\s*(examen|cuestionario|actividad|hoja de trabajo)\b/)?.[1] ?? '' : n
  const tipos = TIPOS_NOMBRADOS.filter(([, r]) => r.test(base)).map(([t]) => t)
  return tipos.length === 1 ? tipos[0] : null
}

// Perfil de contenido de un material pedido explícitamente, cuando Nivel0 lo
// omite (sin IA). Solo con evidencia en el mensaje: reactivos de respuesta
// cerrada → evaluacion_con_claves; cálculos con resultado comprobable →
// operaciones_verificables. Preguntas abiertas o sin evidencia → null (no se
// supone: un cuestionario o una actividad no son evaluaciones con clave por
// su nombre). Un perfil que ya dio Nivel0 nunca se sustituye.
const EVIDENCIA_CLAVES = /\bopcion(?:es)? multiples?\b|\bincisos?\b|\b(?:cuatro|tres|cinco|\d) opciones\b|\brespuestas? correctas?\b|\bclaves?\b|\bverdadero (?:o|y) falso\b|\brelaciona(?:r)? (?:las )?columnas\b|\breactivos\b/
const EVIDENCIA_OPERACIONES = /\boperaciones\b|\bcalcul|\bresuelv|\bsumas?\b|\brestas?\b|\bmultiplicacion|\bdivision|\bfracciones\b|\becuacion|\bproblemas? (?:de |matematic)/
const EVIDENCIA_ABIERTA = /\bpreguntas abiertas\b|\bde desarrollo\b|\breflexi|\bopinion\b|\bargumenta|\bredacta(?:r)? (?:un|una) /
export function perfilDeMaterialSolicitado(mensaje: string): { tipos: ('evaluacion_con_claves' | 'operaciones_verificables')[]; riesgo: 'alto' } | null {
  if (!tipoMaterialExplicito(mensaje)) return null
  const n = mensaje.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase()
  const claves = EVIDENCIA_CLAVES.test(n)
  const operaciones = EVIDENCIA_OPERACIONES.test(n)
  if (!claves && (!operaciones || EVIDENCIA_ABIERTA.test(n))) return null
  const tipos = [...(claves ? ['evaluacion_con_claves' as const] : []), ...(operaciones ? ['operaciones_verificables' as const] : [])]
  return { tipos, riesgo: 'alto' }
}

// ---------- Literalidad y autorización del docente (una sola lectura) ----------
// La AUTORIDAD básica del docente no depende de estas frases: lo que escribe
// queda protegido por defecto (ver consolidarMaterial). La LITERALIDAD solo
// añade fidelidad exacta de escritura (puntuación, mayúsculas, acentos) y que
// ni la revisión toque su contenido. Se lee por ORACIÓN: «exactamente»,
// «tal cual», «textualmente», «literal», «al pie de la letra», «sin corregir /
// modificar / cambiar / alterar»; una oración que habla de OTRO contenido
// («conserva exactamente las anteriores», «sin cambiar el resto») no cuenta.
const sinAcentos = (t: string) => t.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase()
const oracionesDe = (t: string) => sinAcentos(t).split(/(?<=[.!?;:])\s+|\n+/).filter((x) => x.trim())
const MARCA_LITERAL = /\b(?:tal cual|textualmente|literal(?:mente)?|al pie de la letra|exactamente|sin (?:corregir|cambiar|modificar|alterar)(?:la|lo|las|los|le|les)?)\b/
const OTRO_CONTENIDO = /\b(?:anteriores|demas|existentes|resto|previas|previos|ya estaban)\b/
export function marcaLiteral(texto: string): boolean {
  return oracionesDe(texto).some((o) => MARCA_LITERAL.test(o) && !OTRO_CONTENIDO.test(o))
}
// ¿El docente dicta reactivos (con sus opciones) y pide reproducirlos tal cual?
const OPCIONES_DICTADAS = /(?:^|\s)\(?a\)\s*\S[\s\S]*?(?:^|\s)\(?b\)\s*\S/m
export function pideReproduccionLiteral(mensaje: string): boolean {
  return OPCIONES_DICTADAS.test(sinAcentos(mensaje)) && marcaLiteral(mensaje)
}
// ¿El docente AUTORIZA corregir lo que proporcionó? Una oración afirmativa que
// pide corregir, arreglar, mejorar o revisar contenido («corrige cualquier
// defecto del nuevo reactivo», «revisa y corrige la pregunta», «si tiene
// errores, corrígelos»), nunca «sin corregir» ni la conservación de otras
// partes. alcance: 'documento' si la oración abarca todo el material; si no,
// 'zona' (lo que el docente proporcionó en este turno).
export type AutorizacionCorreccion = { autorizada: boolean; alcance: 'zona' | 'documento' | null }
const VERBO_CORREGIR = /(?<!\b(?:sin|no|ni)\s)\b(?:corrig\w*|corrij\w*|arregl\w*|mejor(?:a|alo|ala|ar|en)\b|revis(?:a|alo|ala|ar|en)\b)/
export function autorizacionDeCorreccion(mensaje: string): AutorizacionCorreccion {
  const oraciones = oracionesDe(mensaje).filter((o) => VERBO_CORREGIR.test(o) && !(OTRO_CONTENIDO.test(o) && !/\b(?:defecto|error|problema)/.test(o)))
  if (!oraciones.length) return { autorizada: false, alcance: null }
  const documento = oraciones.some((o) => /\b(?:todo el (?:examen|documento|cuestionario|material)|todas las (?:preguntas|reactivos))\b/.test(o))
  return { autorizada: true, alcance: documento ? 'documento' : 'zona' }
}

// Tipo de material que declara el título de un documento («📝 CUESTIONARIO»).
const TITULO_MATERIAL = /^(\s*📝\s*)(EXAMEN|CUESTIONARIO|ACTIVIDAD)\b/u
export function tipoMaterialDelTexto(texto: string): TituloMaterial | null {
  return (texto.match(TITULO_MATERIAL)?.[2] as TituloMaterial | undefined) ?? null
}

// El texto canónico con la identidad indicada: solo cambia el tipo de un
// título de material (📝 EXAMEN/CUESTIONARIO/ACTIVIDAD); cualquier otro
// documento o texto queda igual. Como respuesta, tarjeta, mensaje guardado,
// versión, voz y archivos salen de este mismo texto, todos comparten el tipo.
export function conIdentidadMaterial(texto: string, tipo: TituloMaterial | null): string {
  if (!tipo) return texto
  const m = texto.match(TITULO_MATERIAL)
  return m && m[2] !== tipo ? texto.replace(TITULO_MATERIAL, `$1${tipo}`) : texto
}

export function documentoCanonicoDeMaterial(texto: string, o: { titulo: TituloMaterial; fase: number | null; inicioMaterial: number }): string | null {
  if (esDocumentoFormal(texto)) return null
  const preambulo = texto.slice(0, o.inicioMaterial).trim()
  if (preambulo && (preambulo.split('\n').filter((l) => l.trim()).length > 2 || preambulo.length > 300)) return null
  const cuerpo = texto.slice(o.inicioMaterial).trim()
  return cuerpo ? `📝 ${o.titulo}${o.fase ? `\nFase: Fase ${o.fase}` : ''}\n\n${cuerpo}` : null
}

// La misma regla como regex POSIX, para filtrar en Supabase (operador
// `match` de PostgREST): el índice documental y los registros históricos
// del historial se reconocen exactamente igual que con esDocumentoFormal.
export const PATRON_TITULO_DOCUMENTO_SQL = `^[[:space:]]*(${PREFIJOS_TITULO_DOCUMENTO.join('|')})[[:space:]]*[A-ZÀ-Ý]`

// documentos_generados.origen (migración 20261123000000): cómo se
// reconoció un documento nuevo. NULL = registro anterior.
export type OrigenDocumento = 'archivo' | 'texto'
export const ORIGENES_DOCUMENTO: readonly OrigenDocumento[] = ['archivo', 'texto']

// Qué se guarda de una respuesta del Chat en documentos_generados.
// Primero los metadatos estructurados que pone el servidor solo cuando de
// verdad generó un documento ([[DOCUMENTO_ARCHIVO]] y
// [[DOCUMENTO_CONTENIDO]]):
//   - archivo + contenidoOriginal → documento nuevo entregado como
//     archivo: se guarda su texto real (el visible es solo un aviso),
//     origen 'archivo'.
//   - archivo sin contenidoOriginal → archivo de un documento que ya
//     existía (conversión de formato, hoja): no hay texto nuevo que
//     guardar y el original ya quedó registrado. La planeación aprobada
//     sí trae su texto definitivo: un registro vinculado a su Word.
// Sin metadatos, una respuesta solo es documento si es un documento
// formal visible (esDocumentoFormal), origen 'texto'; una conversación no
// se guarda.
//   - [[DOCUMENTO_RECUPERADO]] → el servidor RECUPERÓ contenido que ya
//     existía (p. ej. una planeación guardada y sus archivos originales):
//     no es un documento nuevo y nunca se guarda, con o sin archivos.
// Grado y grupo: los del archivo entregado (el grupo de la conversación con
// el que se armó su encabezado); sin archivo, o sin grupo confirmado, ninguno
// —nunca los del perfil, que puede ser de otro grupo—.
export type GrupoDocumento = { grado: string | null; grupo: string | null }
// Archivo original con el que nació el documento (documentos_generados.
// archivo_id/archivo_formato, migración 20261124000000): el archivo
// principal entregado, solo si trae su registro (archivoId) y un formato
// conocido. Sin él, ninguno: nunca se deduce de otra cosa.
export const FORMATOS_ARCHIVO_ORIGINAL = ['word', 'pdf', 'powerpoint', 'excel'] as const
export type FormatoArchivoOriginal = (typeof FORMATOS_ARCHIVO_ORIGINAL)[number]
export type ArchivoOriginal = { id: string; formato: FormatoArchivoOriginal }
const UUID_ARCHIVO = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
export function documentoParaHistorial(
  respuesta: string,
  entrega: { contenidoOriginal?: string; archivos?: readonly unknown[]; recuperado?: boolean; resultadoDocumental?: 'documento' | 'version' } = {},
): { contenido: string; origen: OrigenDocumento; grupo: GrupoDocumento; archivo: ArchivoOriginal | null } | null {
  if (entrega.recuperado) return null
  const conArchivo = (entrega.archivos?.length ?? 0) > 0
  if (conArchivo) {
    if (!entrega.contenidoOriginal?.trim()) return null
    const principal = entrega.archivos?.[0] as { grupoAcademico?: { grado?: unknown; grupo?: unknown }; archivoId?: unknown; tipo?: unknown } | undefined
    // Archivos anteriores a este campo no lo traen: sin grupo, no se inventa.
    const g = principal?.grupoAcademico
    const texto = (v: unknown) => (typeof v === 'string' && v.trim()) || null
    const archivo = typeof principal?.archivoId === 'string' && UUID_ARCHIVO.test(principal.archivoId)
      && (FORMATOS_ARCHIVO_ORIGINAL as readonly unknown[]).includes(principal.tipo)
      ? { id: principal.archivoId, formato: principal.tipo as FormatoArchivoOriginal }
      : null
    return { contenido: entrega.contenidoOriginal, origen: 'archivo', grupo: { grado: texto(g?.grado), grupo: texto(g?.grupo) }, archivo }
  }
  // Texto: solo con el resultado documental que el SERVIDOR declaró tras
  // validar la operación (material nuevo o versión); una explicación o un
  // acompañamiento es conversación aunque tenga forma de documento.
  if (!entrega.resultadoDocumental) return null
  return esDocumentoFormal(respuesta) && !esDocumentoAcademicoReservado(respuesta) ? { contenido: respuesta, origen: 'texto', grupo: { grado: null, grupo: null }, archivo: null } : null
}

// Hito 4d-2: las fichas descriptivas y los reportes de evaluación son
// exclusivos del motor académico, que los guarda en el historial desde el
// servidor (con su archivo). Un texto con forma de documento formal cuyo
// título es uno de esos tipos no proviene del motor (p. ej. un respaldo de
// la conversación general) y nunca se guarda como documento.
const TITULO_RESERVADO_MOTOR_ACADEMICO = /^(FICHA DESCRIPTIVA|REPORTE DE EVALUACION|INFORME DE EVALUACION)\b/
export function esDocumentoAcademicoReservado(texto: string): boolean {
  const titulo = (texto.trim().split('\n')[0] ?? '').replace(PATRON_TITULO_DOCUMENTO_PREFIJO, '').normalize('NFD').replace(/\p{M}/gu, '').toUpperCase().trim()
  return TITULO_RESERVADO_MOTOR_ACADEMICO.test(titulo)
}

// Marcador del servidor: contenido recuperado, no generado (ver
// documentoParaHistorial). El cliente lo retira antes de mostrar el texto.
export const MARCADOR_DOCUMENTO_RECUPERADO = '[[DOCUMENTO_RECUPERADO]]'
export function extraerMarcadorRecuperado(texto: string): { texto: string; recuperado: boolean } {
  if (!texto.includes(MARCADOR_DOCUMENTO_RECUPERADO)) return { texto, recuperado: false }
  return { texto: texto.split(MARCADOR_DOCUMENTO_RECUPERADO).join('').trim(), recuperado: true }
}

// Regla única de lectura del historial de documentos (Chat e Historial):
//   - documento nuevo: origen válido;
//   - registro histórico: origen NULL y prefijo canónico.
// Los registros antiguos sin formato de documento siguen en la base sin
// cambios; simplemente no se presentan como documentos.
export function esDocumentoDelHistorial(fila: { origen?: string | null; contenido?: string | null }): boolean {
  if (fila.origen != null) return (ORIGENES_DOCUMENTO as readonly string[]).includes(fila.origen)
  return esDocumentoFormal(fila.contenido ?? '')
}
export function documentosDelHistorial<T extends { origen?: string | null; contenido?: string | null }>(filas: T[]): T[] {
  return filas.filter(esDocumentoDelHistorial)
}
// La misma regla para Supabase (`.or()` de PostgREST).
export const FILTRO_DOCUMENTOS_HISTORIAL =
  `origen.in.(${ORIGENES_DOCUMENTO.join(',')}),and(origen.is.null,contenido.match."${PATRON_TITULO_DOCUMENTO_SQL}")`

// Normaliza para comparar por sinónimo/palabra, no por texto exacto:
// minúsculas + sin acentos. Con esto una sola entrada ("mandamelo")
// cubre tanto "mándamelo" como "mandamelo" sin duplicar la lista, y
// "Envíamelo en Word" coincide igual que "en Word, envíamelo" (el
// orden de las palabras deja de importar porque se compara por
// inclusión, no por posición). Sigue siendo un diccionario curado y
// explícito (ver nota en PATRONES_FORMATO más abajo), no un
// comparador de distancia aproximada genérico — evita falsos
// positivos sobre palabras normales de una conversación.
function normalizar(texto: string): string {
  return texto
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
}

// Frases que piden la versión final/descargable del documento activo, o
// que piden explícitamente NO repetir/explicar su contenido de nuevo —
// pueden aparecer en cualquier parte del mensaje, porque así se piden de
// verdad: "De manera oficial para imprimir.", "Ahora pásala a Word.",
// "Entrégalo.", "No lo vuelvas a explicar." Mientras exista un documento
// activo, CUALQUIER mensaje que no aparezca aquí (ni nombre un formato
// real, ver detectarHerramientaDocumento) se entiende como una
// modificación de ESE documento — ver enviarMensaje en
// AsistenteService.ts. "editable" queda fuera a propósito: es una señal
// de edición (el maestro sigue trabajando el contenido), no de
// descarga inmediata. Comparadas ya sin acentos, ver normalizar().
export const FRASES_FINALIZAR_DOCUMENTO = [
  'en word', 'a word', 'a pdf', 'hazla oficial', 'hazlo oficial', 'de manera oficial',
  'formato oficial', 'documento oficial', 'para imprimir', 'lista para imprimir',
  'listo para imprimir', 'genera el documento', 'generar el documento',
  'genera el archivo', 'generar el archivo', 'documento final',
  'quiero el word', 'quiero el pdf',
  // Verbos sueltos y sus conjugaciones/variantes de dictado más
  // comunes: mandar, enviar, descargar, imprimir, pasar, convertir,
  // abrir, compartir, bajar, entregar. Mientras exista un documento
  // activo, cualquiera de estas ya es intención de ENTREGA, no de
  // edición (ver detectarHerramientaDocumento). A propósito NO se
  // incluye "hazlo" suelto: es demasiado genérico y aparece todo el
  // tiempo en instrucciones de EDICIÓN reales ("hazlo más corto",
  // "hazlo para 4to grado") — agregarlo rompería esa distinción.
  'mandamelo', 'mandalo', 'enviamelo', 'descargamelo', 'descargala', 'descargalo',
  'descargarla', 'descargarlo', 'descargar', 'imprimelo', 'imprimir',
  'pasalo', 'pasamelo', 'conviertelo', 'abrelo', 'compartelo', 'comparte', 'compartir',
  'bajalo', 'entregalo', 'entrega', 'entregar', 'documeto',
  // Nombra el resultado sin verbo ("solo el archivo", "mándame el
  // documento", "dame el link/liga de descarga")
  'archivo', 'documento', 'descarga', 'link', 'liga de descarga',
  // Pide que no se repita/explique de nuevo el documento activo — no es
  // una instrucción de EDICIÓN real (cambiar contenido), sino la misma
  // intención de ENTREGA que "descárgalo": dar el resultado sin volver
  // a narrarlo. Sin esto caería en enviarComoEdicion (ver
  // AsistenteService.ts) y confundiría al modelo con una frase que no
  // pide ningún cambio de contenido.
  'no lo repitas', 'no la repitas', 'no repitas nada', 'no repitas el contenido',
  'no vuelvas a explicarlo', 'no vuelvas a explicarla', 'no lo vuelvas a explicar', 'no la vuelvas a explicar',
  'no lo expliques de nuevo', 'no la expliques de nuevo', 'no escribas nada',
  'no me lo repitas', 'no me lo vuelvas a explicar',
]

// Sistema de prioridades de herramientas de generación de archivos —
// Word > PDF > PowerPoint > Excel > imagen > audio > video. El orden de
// esta lista ES esa prioridad: el primer patrón que coincide gana. Sin
// un formato explícito en el mensaje, cualquier frase de FRASES_
// FINALIZAR_DOCUMENTO (ya usadas arriba para detectar la instrucción)
// cae a Word por default, el formato que más usa un maestro mexicano.
export type TipoHerramienta = 'word' | 'pdf' | 'powerpoint' | 'excel' | 'imagen' | 'audio' | 'video'

// imagen/audio/video exigen un verbo de generación explícito ("genera
// una imagen", "quiero un audio") o "formato/como imagen" — a
// diferencia de word/pdf/powerpoint/excel (sí implementados, por eso
// cualquier mención suelta del nombre del formato es suficiente), un
// mensaje como "agrégale imágenes" es una instrucción de EDICIÓN de
// contenido (íconos/emoji dentro del texto, ver PREFIJOS_EDICION) y
// nunca debe confundirse con pedir el archivo de imagen en sí, que
// además todavía no está implementado (ver HerramientaNoDisponibleError).
const VERBO_GENERAR = /\b(genera|generar|crea|crear|quiero|dame|hazme|necesito)\b/i

// Variantes con error ortográfico/de dictado que de verdad se
// observaron ("eord", "wor", "power poin", "pe de efe", "exel") — una
// lista curada y explícita, no un comparador de distancia aproximada
// genérico: cubre los casos reales sin arriesgar falsos positivos
// sobre palabras normales de una conversación.
const PATRONES_FORMATO: { tipo: TipoHerramienta; patron: RegExp }[] = [
  { tipo: 'word', patron: /\bword\b|\bdocx\b|\bwor\b|\beord\b|\bguord\b|\bdoc\b|documento\s+editable/i },
  { tipo: 'pdf', patron: /\bpdf\b|\bpe\s*de\s*efe\b|documento\s+fijo/i },
  { tipo: 'powerpoint', patron: /power\s*point|power\s*poin\b|presentaci[oó]n(\s+de)?\s+diapositivas|\bdiapositivas\b|\bslides?\b|\bpptx\b|\bppt\b/i },
  { tipo: 'excel', patron: /\bexcel\b|\bexel\b|hoja\s+de\s+c[aá]lculo|\bxlsx\b|\bspreadsheet\b/i },
  { tipo: 'imagen', patron: /\bformato\s+imagen\b|\bcomo\s+imagen\b|\bilustraci[oó]n(es)?\b/i },
  { tipo: 'audio', patron: /\bformato\s+audio\b|\bcomo\s+audio\b/i },
  { tipo: 'video', patron: /\bformato\s+v[ií]deo\b|\bcomo\s+v[ií]deo\b/i },
]

function detectarGeneracionMultimedia(texto: string): TipoHerramienta | null {
  if (!VERBO_GENERAR.test(texto)) return null
  if (/\bimagen(es)?\b/i.test(texto)) return 'imagen'
  if (/\baudio\b/i.test(texto)) return 'audio'
  if (/\bv[ií]deo\b/i.test(texto)) return 'video'
  return null
}

// Solo el formato que el maestro NOMBRÓ de verdad ("en Word", "a PDF",
// "en power poin") — nunca el default de FRASES_FINALIZAR_DOCUMENTO.
// AsistenteService.ts lo usa para distinguir "el maestro pidió un
// formato específico" de "el maestro solo dijo 'descárgalo'/'ábrelo'
// sin nombrar ninguno" — en el segundo caso, reutiliza el ÚLTIMO
// formato generado del documento activo en vez de asumir Word siempre
// (ver resolución del archivo referenciado).
export function detectarFormatoExplicito(texto: string): TipoHerramienta | null {
  for (const { tipo, patron } of PATRONES_FORMATO) {
    if (patron.test(texto)) return tipo
  }
  return detectarGeneracionMultimedia(texto)
}

export function detectarHerramientaDocumento(texto: string): TipoHerramienta | null {
  const explicito = detectarFormatoExplicito(texto)
  if (explicito) return explicito
  const normalizado = normalizar(texto)
  return FRASES_FINALIZAR_DOCUMENTO.some((frase) => normalizado.includes(frase)) ? 'word' : null
}

// Qué pide un mensaje que ya nombra un formato (detectarHerramientaDocumento):
// - 'nuevo': un documento distinto, con una construcción explícita de
//   generación ("genera un documento PDF con el título...", "crea una
//   presentación sobre...", "hazme otro oficio") o un marcador
//   inequívoco ("un documento nuevo").
// - 'editar': cambiar el contenido y entregarlo ("agrega una conclusión y
//   guárdalo en PDF", "corrige la ortografía y pásalo a Word"): se edita el
//   texto real y con el resultado se genera el archivo (esEdicionConFormato).
// - 'convertir': todo lo demás ("pásalo a PDF", "hazme un PDF",
//   "pásalo otra vez a PDF") — el archivo del contenido que ya existe.
// Nombrar el formato nunca basta para decidir, y tampoco una palabra
// suelta ("sobre", "nueva"): "agrega información sobre las leyendas" o
// "agrega una sección nueva" siguen siendo ediciones.
const GENERACION = /\b(genera|generame|crea|creame|haz|hazme|elabora|elaborame|redacta|redactame|escribe|escribeme|prepara|preparame)\s+(un|una|otro|otra)\b/
const DETALLE_DOCUMENTO_NUEVO = /\bcon\s+(el\s+)?titulo\b|\btitulad[oa]\b|\bsobre\b|\bacerca\s+de\b|\bnuev[oa]\b/
const DOCUMENTO = '(documento|archivo|oficio|examen|presentacion|carta|ficha|circular|citatorio|reporte|informe)'
const DOCUMENTO_NUEVO = new RegExp(`\\b${DOCUMENTO}\\s+(\\w+\\s+)?nuev[oa]\\b|\\bnuev[oa]\\s+${DOCUMENTO}\\b`)
const VERBO_EDICION = /\b(agrega|agregale|anade|anadele|quita|quitale|elimina|cambia|cambiale|corrige|corrigele|modifica|reemplaza|amplia|resume|acorta)\b/

// Construcción explícita de creación: un verbo de creación, "un/una"
// (u "otro/otra") y LO QUE SE CREA. Lo creado es una lista ABIERTA —
// cualquier sustantivo ("citatorio", "examen", "instrumento", "rúbrica"...)
// — salvo los que no son un documento nuevo: un formato o archivo ("un
// PDF", "un documento") pide convertir, y un cambio o una parte del
// documento existente ("una versión más corta", "un resumen", "una
// conclusión", "otro igual") pide editarlo.
const VERBO_CREACION = '(genera|generame|crea|creame|haz|hazme|elabora|elaborame|redacta|redactame|escribe|escribeme|prepara|preparame|disena|disename|arma|armame|construye|construyeme|quiero|necesito)'
const CREACION = new RegExp(`\\b${VERBO_CREACION}\\s+(?:un|una|unos|unas|otro|otra|otros|otras)\\s+(?:(?:nuev[oa]s?|breve|corto|corta|pequen[oa])\\s+)?([a-z]+)`, 'g')
const FORMATO_O_ARCHIVO = new Set(['pdf', 'word', 'docx', 'doc', 'excel', 'xlsx', 'powerpoint', 'power', 'ppt', 'pptx', 'archivo', 'archivos', 'documento', 'documentos', 'copia', 'vez'])
const CAMBIO_O_PARTE = new Set([
  'version', 'resumen', 'adaptacion', 'traduccion', 'revision', 'correccion', 'mejora', 'ajuste', 'cambio', 'cambios', 'modificacion',
  'conclusion', 'introduccion', 'seccion', 'parrafo', 'apartado', 'titulo', 'encabezado', 'cierre', 'despedida', 'saludo', 'firma', 'pregunta', 'preguntas', 'tabla',
  'igual', 'parecido', 'parecida', 'similar', 'mas', 'asi',
])
function sustantivosCreados(normalizado: string): string[] {
  return [...normalizado.matchAll(CREACION)].map((m) => m[2])
}

// Referencia EXPLÍCITA al documento que ya existe ("este examen", "de
// esto", "el documento anterior"): tiene prioridad sobre la creación. No
// cuentan los pronombres ("entrégamelo"), que también se usan con lo que
// se está pidiendo crear, ni "este viernes".
const REFERENCIA_EXPLICITA = /\b(este|esta|ese|esa)\s+(documento|archivo|texto|contenido|oficio|examen|citatorio|planeacion|rubrica|resumen|carta|circular|ficha|reporte|informe|presentacion|borrador|version|aviso|actividad|instrumento|lista)\b|\b(de|con|a\s+partir\s+de)\s+(esto|eso)\b|\b(lo|el|la)\s+anterior\b|\b(documento|archivo|texto|contenido|oficio|examen|citatorio|resumen|borrador|version)\s+anterior\b/

// Pide crear un documento NUEVO (con o sin formato): una construcción
// explícita de creación de algo que no es un formato ni un cambio del
// documento existente, o los marcadores de siempre ("nuevo", "con el
// título..."), y sin referencia explícita al documento existente.
export function esPedidoDocumentoNuevo(texto: string): boolean {
  const normalizado = normalizar(texto)
  if (REFERENCIA_EXPLICITA.test(normalizado)) return false
  if (sustantivosCreados(normalizado).some((s) => !FORMATO_O_ARCHIVO.has(s) && !CAMBIO_O_PARTE.has(s))) return true
  return (GENERACION.test(normalizado) && DETALLE_DOCUMENTO_NUEVO.test(normalizado)) || DOCUMENTO_NUEVO.test(normalizado)
}

export type IntencionConFormato = 'convertir' | 'nuevo' | 'editar'

export function clasificarIntencionConFormato(texto: string): IntencionConFormato {
  const normalizado = normalizar(texto)
  if (esPedidoDocumentoNuevo(texto)) return 'nuevo'
  // No es un documento nuevo y aun así pide "crear" algo que no es un
  // formato ("hazme una síntesis de este documento", "una versión más
  // corta en PDF"): es una transformación del documento existente. Solo
  // "un PDF", "un documento"... siguen siendo conversión.
  if (VERBO_EDICION.test(normalizado) || sustantivosCreados(normalizado).some((s) => !FORMATO_O_ARCHIVO.has(s))) return 'editar'
  return 'convertir'
}

// --- Solicitudes sobre versiones anteriores de un documento (P2a) ---
// "Regresa al documento anterior", "Muéstrame cómo estaba antes", "Recupera
// la primera versión": no son una conversión (aunque digan "documento") ni
// una edición. Detección determinista; solo reconoce la intención, no
// elige la versión.
// Toda referencia explícita a un documento o versión anterior ("el
// documento anterior", "la versión anterior", "la primera versión", "cómo
// estaba antes", "deshaz el último cambio") cuenta: nunca se opera sobre
// el documento vigente sin resolver antes ese referente. Lo que se pide:
// - 'restaurar': volver a usarla.
// - 'consultar': solo verla.
// - 'convertir': su archivo en un formato ("convierte el documento
//   anterior a Word").
// - 'editar': cambiarla ("corrige el documento anterior").
// - 'ambigua': no dice qué hacer con ella, o pide restaurar y consultar.
// Sin esa referencia ("pásalo a Word", "convierte la última versión a
// PDF", "agrégale una conclusión"), devuelve null y todo sigue igual.
// referencia: 'version' si nombra sin duda una versión del mismo documento
// ("versión anterior", "primera versión", "cómo estaba antes", "deshaz el
// cambio"); 'documento' si dice "el documento anterior" (puede ser otro).
export type SolicitudVersion = { accion: 'restaurar' | 'consultar' | 'convertir' | 'editar' | 'ambigua'; objetivo: 'anterior' | 'primera'; referencia: 'version' | 'documento'; tipo?: string }
const DOCUMENTO_VERSIONADO = '(documento|archivo|texto|borrador|contenido|oficio|examen|citatorio|planeacion|rubrica|resumen|carta|circular|ficha|reporte|informe|presentacion|aviso)'
const VERSION_EXPLICITA = new RegExp(`\\b(version|borrador)\\s+(anterior|previa|original|inicial|pasada|de\\s+antes)\\b|\\b(primera|primer|penultima)\\s+(version|borrador)\\b|\\bcomo\\s+(estaba|era|quedo|quedaba)\\s+antes\\b|\\b(la|el)\\s+de\\s+antes\\b`)
const DOCUMENTO_ANTERIOR = new RegExp(`\\b${DOCUMENTO_VERSIONADO}\\s+(anterior|previo|previa|original)\\b`)
const DESHACER_CAMBIO = /\b(deshaz|deshacer|revierte|revertir)\b[\s\S]*\bcambios?\b/
const VERBO_RESTAURAR = /\b(regresa|regresame|regresar|regresemos|vuelve|volver|volvamos|recupera|recuperame|recuperar|restaura|restaurar|restablece|revierte|revertir|deshaz|deshacer|retoma|retomemos|usa|utiliza|dejalo|dejala|ponlo|ponla)\b|\bquedate\s+con\b/
const VERBO_CONSULTAR = /\b(muestra|muestrame|ensena|ensename|ver|verla|verlo|veamos|mira|recuerdame)\b|\bcual\s+era\b/
const TIPO_VERSION = new RegExp(`\\b(?:del|de\\s+la|de\\s+el)\\s+(oficio|examen|citatorio|planeacion|rubrica|resumen|carta|circular|ficha|reporte|informe|presentacion|aviso)\\b|\\b(oficio|examen|citatorio|planeacion|rubrica|resumen|carta|circular|ficha|reporte|informe|presentacion|aviso)\\s+(?:anterior|previo|previa|original)\\b`)
// Ver el documento que se está trabajando ("Muéstrame el documento actual",
// "Enséñame cómo quedó el citatorio", "Muéstramelo", "¿Cómo va quedando el
// documento?"): se muestra la versión vigente, sin archivo ni IA. No lo es
// si nombra un formato ("en PDF"), pide entregar o abrir ("mándame",
// "descárgalo", "ábrelo", "el archivo"), editar, algo nuevo ("un ejemplo de
// rúbrica") o una versión anterior (eso lo resuelve detectarSolicitudVersion).
const VER_DOCUMENTO = /\b(muestrame|muestramelo|muestramela|muestra|ensename|ensenamelo|ensenamela|ver|verlo|verla|mira|veamos)\b|\bcomo\s+(va|vas|quedo|queda|esta)\b/
const REFERENCIA_DOCUMENTO_ACTUAL = /\b(documento|citatorio|oficio|examen|planeacion|rubrica|resumen|carta|circular|ficha|reporte|informe|presentacion|aviso|borrador)\b|\b(muestramelo|muestramela|ensenamelo|ensenamela)\b/
const ENTREGA_O_ARCHIVO = /\b(manda|mandame|mandamelo|envia|enviame|enviamelo|descarga|descargalo|descargamelo|pasa|pasalo|pasamelo|convierte|conviertelo|comparte|compartelo|compartir|imprime|imprimelo|imprimir|abre|abrelo|dame|bajalo|entregalo|genera|generame)\b|\barchivos?\b/
const ALGO_NUEVO = /\b(un|una|unos|unas|otro|otra|ejemplo|ejemplos|nuevo|nueva)\b/
// documentoTexto: el documento actual. Si el mensaje identifica un
// documento concreto ("la planeación de las leyendas") que no es este, no
// es una consulta del documento actual.
export function esConsultaDocumentoActual(texto: string, documentoTexto?: string): boolean {
  const n = normalizar(texto)
  if (!VER_DOCUMENTO.test(n) || !REFERENCIA_DOCUMENTO_ACTUAL.test(n)) return false
  if (identificadorDeDocumento(texto).length > 0 && !(documentoTexto && documentoTieneIdentificador(documentoTexto, identificadorDeDocumento(texto)))) return false
  if (detectarFormatoExplicito(texto) || ENTREGA_O_ARCHIVO.test(n) || VERBO_EDICION.test(n) || ALGO_NUEVO.test(n)) return false
  return detectarSolicitudVersion(texto) === null
}

// --- Documento al que se refiere el docente (P3a) ---
// Tipos nombrados como DESTINO de la solicitud: con artículo o preposición
// ("el citatorio", "del citatorio", "al examen", "en la circular"), con un
// ordinal opcional ("el segundo citatorio", "el último examen", "el
// citatorio más reciente"). No cuentan:
// - los mencionados como tema ("una pregunta sobre el reporte", "acerca
//   del oficio");
// - una parte de otro documento ("el resumen del examen": el destino es el
//   examen).
// seleccion: solo pide trabajar con ese documento ("Regresa al examen",
// "Trabajemos con el citatorio"), sin editarlo ni entregarlo.
// Crear un documento nuevo ("Haz un examen sobre la Revolución") se
// distingue antes, con esPedidoDocumentoNuevo.
const TIPOS_DOCUMENTO = '(oficio|examen|citatorio|planeacion|rubrica|resumen|carta|circular|ficha|reporte|informe|presentacion|aviso)'
const ORDINAL = '(primer|primero|primera|segundo|segunda|tercer|tercero|tercera|cuarto|cuarta|ultimo|ultima)'
const VALOR_ORDINAL: Record<string, number> = { primer: 1, primero: 1, primera: 1, segundo: 2, segunda: 2, tercer: 3, tercero: 3, tercera: 3, cuarto: 4, cuarta: 4, ultimo: -1, ultima: -1 }
const MENCION_DESTINO = new RegExp(`\\b(?:el|la|este|esta|ese|esa|mi|del|de\\s+la|de\\s+el|al|a\\s+la|en\\s+el|en\\s+la|para\\s+el|para\\s+la|con\\s+el|con\\s+la)\\s+(?:${ORDINAL}\\s+)?${TIPOS_DOCUMENTO}\\b(\\s+mas\\s+reciente|\\s+ultimo|\\s+ultima)?`, 'g')
const ANTES_DE_TEMA = /\b(sobre|acerca|respecto|relacionad[oa]s?\s+con|basad[oa]s?\s+en|con\s+base\s+en|segun|tema|temas)\s+(?:\S+\s+){0,2}$/
const PARTE_DE = new RegExp(`^\\s+(?:del|de\\s+la|de\\s+el)\\s+(?:${ORDINAL}\\s+)?${TIPOS_DOCUMENTO}\\b`)
const SELECCION_EXPRESA = /\b(regresa|regresemos|vuelve|volvamos|trabajemos|trabaja|sigamos|continuemos|retoma|retomemos|selecciona|elige|usa|usemos|pasemos|cambiemos)\b|\bquedate\s+con\b/
export type DestinoNombrado = { tipos: string[]; ordinal?: number; seleccion: boolean }
// Documento académico nombrado (ficha descriptiva, reporte de evaluación
// individual o del grupo): no es un documento de la conversación; lo
// resuelve el servidor por su identidad canónica (docente, grupo, alumno,
// ciclo, periodo y tipo).
export function nombraDocumentoAcademico(texto: string): boolean {
  const n = texto.normalize('NFD').replace(/\p{M}/gu, '').toLocaleLowerCase('es')
  return /\bfichas? descriptivas?\b|\breportes? (grupal(es)?|del grupo|individual(es)?|de (la )?evaluacion)\b/.test(n)
}

export function destinoNombrado(texto: string): DestinoNombrado | null {
  const n = normalizar(texto)
  const tipos: string[] = []
  let ordinal: number | undefined
  for (const m of n.matchAll(MENCION_DESTINO)) {
    if (ANTES_DE_TEMA.test(n.slice(0, m.index)) || PARTE_DE.test(n.slice(m.index + m[0].length))) continue
    if (!tipos.includes(m[2])) tipos.push(m[2])
    const despues = m[3]?.trim().replace(/\s+/g, ' ')
    if (m[1]) ordinal = VALOR_ORDINAL[m[1]]
    else if (despues) ordinal = -1
  }
  if (tipos.length === 0) return null
  const seleccion = SELECCION_EXPRESA.test(n) && !VERBO_EDICION.test(n) && !ENTREGA_O_ARCHIVO.test(n) && !detectarFormatoExplicito(texto)
  return { tipos, ...(ordinal ? { ordinal } : {}), seleccion }
}

// ¿El mensaje pide algo por sí mismo (editar, entregar, convertir, ver,
// elegir un documento, una versión o uno nuevo)? Así una solicitud nueva no
// se toma como respuesta a una aclaración.
export function pideOperacionDocumento(texto: string): boolean {
  const n = normalizar(texto)
  return VERBO_EDICION.test(n) || ENTREGA_O_ARCHIVO.test(n) || SELECCION_EXPRESA.test(n) || !!detectarFormatoExplicito(texto) || esPedidoDocumentoNuevo(texto) || detectarSolicitudVersion(texto) !== null || esConsultaDocumentoActual(texto)
}

// Respuesta a una aclaración sobre cuál documento (P3a), con los títulos en
// el orden mostrado: el número o el ordinal ("el segundo", "2", "el más
// reciente"), "sí" si había un solo candidato, o palabras de un solo
// título ("el de la reunión"). 'imprecisa' si elige más de uno; null si no
// elige ninguno.
const PALABRAS_VACIAS = new Set(['el', 'la', 'los', 'las', 'de', 'del', 'al', 'que', 'con', 'para', 'por', 'una', 'uno', 'este', 'esta', 'ese', 'esa', 'ese', 'documento', 'quiero', 'mejor', 'dice'])
export function respuestaAclaracionDocumento(texto: string, titulos: string[]): number | 'imprecisa' | null {
  const n = normalizar(texto)
  const elegidos = new Set<number>()
  for (const m of n.matchAll(new RegExp(`\\b${ORDINAL}\\b|\\b([1-9][0-9]?)\\b|\\bmas\\s+reciente\\b`, 'g'))) {
    const valor = m[1] ? VALOR_ORDINAL[m[1]] : m[2] ? Number(m[2]) : -1
    const indice = valor === -1 ? titulos.length - 1 : valor - 1
    if (indice >= 0 && indice < titulos.length) elegidos.add(indice)
    else return 'imprecisa'
  }
  if (elegidos.size === 0 && titulos.length === 1 && /^\s*(si|claro|correcto|ese|esa|ese mismo|esa misma|de acuerdo|ok|okay|va|adelante)\b/.test(n)) elegidos.add(0)
  if (elegidos.size === 0) {
    const palabras = n.split(/[^a-z0-9]+/).filter((p) => p.length >= 3 && !PALABRAS_VACIAS.has(p))
    const normalizados = titulos.map((t) => normalizar(t))
    for (const p of palabras) {
      const coinciden = normalizados.flatMap((t, i) => (new RegExp(`\\b${p}\\b`).test(t) ? [i] : []))
      if (coinciden.length === 1) elegidos.add(coinciden[0])
    }
  }
  if (elegidos.size === 1) return [...elegidos][0]
  return elegidos.size > 1 ? 'imprecisa' : null
}

// ¿El título (primera línea) del documento nombra ese tipo ("citatorio",
// "examen"...)? Solo VALIDA una referencia contra el documento vigente;
// nunca sirve para elegir otro documento ni para relacionar versiones.
export function tituloNombraTipo(documentoTexto: string, tipo: string): boolean {
  return normalizar(documentoTexto.trim().split('\n')[0] ?? '').includes(tipo)
}

// Respuesta a una aclaración sobre versiones ("A la versión anterior", "Al
// otro documento", "La que usaba antes de restaurarla"). 'imprecisa' si
// nombra más de una opción ("la versión o el otro"); null si no elige
// ninguna (la aclaración se descarta y el mensaje sigue el camino normal,
// p. ej. "Cambia la fecha del documento").
export function respuestaAclaracionVersion(texto: string): { eleccion: 'version' | 'otro' | 'previa'; primera: boolean } | 'imprecisa' | null {
  const n = normalizar(texto)
  const previa = /\bantes\s+de\s+restaurar|\bla\s+que\s+(usaba|tenia|estaba\s+usando)\b/.test(n)
  const otro = /\botr[oa]\b|\bdocumento\s+distinto\b/.test(n)
  const version = /\bversion\b|\bhistorial\b|\b(mismo|este)\s+documento\b/.test(n)
  const elegidas = [previa && 'previa', otro && 'otro', !previa && version && 'version'].filter(Boolean) as ('version' | 'otro' | 'previa')[]
  if (elegidas.length === 1) return { eleccion: elegidas[0], primera: /\b(primera|primer|original)\b/.test(n) }
  return elegidas.length > 1 ? 'imprecisa' : null
}

export function detectarSolicitudVersion(texto: string): SolicitudVersion | null {
  const n = normalizar(texto)
  const explicita = VERSION_EXPLICITA.test(n)
  const deshacer = DESHACER_CAMBIO.test(n)
  if (!explicita && !deshacer && !DOCUMENTO_ANTERIOR.test(n)) return null
  const restaurar = VERBO_RESTAURAR.test(n)
  const consultar = VERBO_CONSULTAR.test(n)
  const accion: SolicitudVersion['accion'] = restaurar && consultar ? 'ambigua'
    : restaurar ? 'restaurar'
    : consultar ? 'consultar'
    : detectarFormatoExplicito(texto) ? 'convertir'
    : VERBO_EDICION.test(n) ? 'editar'
    : 'ambigua'
  const objetivo = /\b(primera|primer|original|inicial)\b/.test(n) ? 'primera' : 'anterior'
  const m = n.match(TIPO_VERSION)
  const tipo = m?.[1] ?? m?.[2]
  return { accion, objetivo, referencia: explicita || deshacer ? 'version' : 'documento', ...(tipo ? { tipo } : {}) }
}

// Pide un archivo de un documento NUEVO: nunca se responde convirtiendo
// el documento activo (cliente) ni el último del historial (servidor) —
// se redacta desde cero (CASO 3 de FINALIZAR ARCHIVO en /api/chat).
export function esDocumentoNuevoConFormato(texto: string): boolean {
  return detectarHerramientaDocumento(texto) !== null && clasificarIntencionConFormato(texto) === 'nuevo'
}

// Editar el documento y entregarlo en un formato ("agrega una conclusión y
// guárdalo en PDF"): pide un cambio de contenido, no un documento nuevo.
export function esEdicionConFormato(texto: string): boolean {
  return detectarHerramientaDocumento(texto) !== null && clasificarIntencionConFormato(texto) === 'editar'
}

// Documento NUEVO pedido con un formato nombrado de forma explícita (Word,
// PDF o PowerPoint): la ruta ya sabe con certeza que lo que sigue es un
// documento que entregar como archivo (CASO 3 de FINALIZAR ARCHIVO).
export function esDocumentoNuevoConFormatoExplicito(mensaje: string): boolean {
  const formato = detectarFormatoExplicito(mensaje)
  return (formato === 'word' || formato === 'pdf' || formato === 'powerpoint') && esDocumentoNuevoConFormato(mensaje)
}

// ¿El modelo redactó un documento? Para un documento nuevo ya confirmado
// (esDocumentoNuevoConFormatoExplicito) no importa el emoji ni el estilo
// del título: basta un título (primera línea breve que no es una pregunta,
// una frase que presenta algo con ":" ni una oración terminada en punto) y
// contenido debajo. No lo es una respuesta vacía, una pregunta para
// aclarar, una negativa o un aviso del sistema. Los documentos con el
// prefijo canónico siguen valiendo siempre (esDocumentoFormal).
export function esDocumentoRedactado(texto: string): boolean {
  if (esDocumentoFormal(texto)) return true
  const lineas = texto.split('\n').map((l) => l.trim()).filter(Boolean)
  if (lineas.length < 2) return false
  const titulo = lineas[0]
  if (esAvisoTecnicoDeArchivo(titulo) || titulo === MENSAJE_ARCHIVO_SIN_SESION) return false
  return titulo.length <= 120 && !titulo.startsWith('¿') && !/[?:.…]$/.test(titulo)
}

// CASO 3, documento nuevo confirmado: solo se entrega como archivo si el
// modelo terminó su respuesta (stop_reason 'end_turn' de la API; no
// 'max_tokens' —documento cortado— ni 'refusal') y lo que redactó es un
// documento.
export function esDocumentoNuevoEntregable(texto: string, stopReason: string | null | undefined): boolean {
  return stopReason === 'end_turn' && esDocumentoRedactado(texto)
}

// Formatos que una edición puede entregar como archivo. El servidor solo
// acepta un formatoEntrega de esta lista (nunca confía en el cliente).
export const FORMATOS_ENTREGA = ['word', 'pdf', 'powerpoint', 'excel'] as const
export type FormatoEntrega = (typeof FORMATOS_ENTREGA)[number]
export function esFormatoEntrega(valor: unknown): valor is FormatoEntrega {
  return typeof valor === 'string' && (FORMATOS_ENTREGA as readonly string[]).includes(valor)
}

// Separa, dentro del prompt de edición (construirPromptEdicion en
// AsistenteService.ts), la instrucción real del maestro del documento que
// la precede — así nada se calcula sobre el texto del documento.
export const MARCADOR_INSTRUCCION_EDICION = 'INSTRUCCIÓN DEL MAESTRO:'
// Documento exacto que el cliente envió para editar (el que precede a la
// instrucción en construirPromptEdicion). null si no tiene esa forma.
export const INICIO_DOCUMENTO_EDICION = 'DOCUMENTO/CONTENIDO ACTUAL:\n'
export function documentoDeEdicion(promptEdicion: string): string | null {
  const i = promptEdicion.indexOf(INICIO_DOCUMENTO_EDICION)
  const f = promptEdicion.lastIndexOf(`\n\n${MARCADOR_INSTRUCCION_EDICION}`)
  return i === -1 || f <= i ? null : promptEdicion.slice(i + INICIO_DOCUMENTO_EDICION.length, f)
}

export function instruccionDeEdicion(promptEdicion: string): string | null {
  const i = promptEdicion.lastIndexOf(MARCADOR_INSTRUCCION_EDICION)
  return i === -1 ? null : promptEdicion.slice(i + MARCADOR_INSTRUCCION_EDICION.length).trim() || null
}

// Prompt de edición del documento: lo usan el cliente (documento activo,
// AsistenteService.ts) y el servidor (documento recuperado del historial,
// /api/chat) — un solo texto para los dos.
// Ampliado (ver "Motor de interpretación de intención y edición del
// Documento Activo") con dos párrafos nuevos: completado profesional
// ante instrucciones vagas, e interpretación de una foto adjunta
// como el mismo documento en vez de un tema nuevo. El resto del
// prompt (formato de salida, MODO DOCUMENTO) queda intacto a
// propósito — sigue siendo el mismo camino de edición que ya
// funciona, solo con más criterio para decidir QUÉ escribir.
export function construirPromptEdicion(documentoTexto: string, instruccion: string): string {
  return `El maestro pidió modificar/convertir el siguiente documento que ya se venía trabajando en esta conversación (aunque todavía no estuviera en el formato final de documento). Devuelve el documento COMPLETO ya actualizado, empezando DIRECTAMENTE con su título en mayúsculas y emoji (MODO DOCUMENTO) — nunca antes con una frase de confirmación, ni narrando de nuevo el contenido en prosa conversacional, ni explicando qué vas a hacer: la respuesta ES el documento, de principio a fin, sin nada más. Si la instrucción pide imágenes o ilustraciones, usa íconos y emoji relevantes para dar esa sensación visual dentro del texto — nunca respondas que no puedes generar imágenes. Nunca pidas confirmación ni preguntes si debes hacerlo: si la instrucción en realidad pide crear un material distinto e independiente de este documento (otro tema o propósito), redacta ese material nuevo completo, en MODO DOCUMENTO, sin tocar el documento anterior.

Si la instrucción es vaga o pide completar/mejorar el documento en general ("complétalo", "llénalo", "hazlo formal", "termínalo", "arréglalo", "redáctalo", "pon lo que falta", "hazlo mejor", "corrígelo", "ponlo bonito", "perfecciónalo", "actualízalo", "modifícalo", o equivalentes): redacta tú mismo cualquier campo institucional que siga vacío o incompleto (observaciones, acuerdos, comentarios, seguimiento, conclusiones, recomendaciones, fundamento legal, etc.), con estilo profesional/institucional, coherente con el resto del documento (mismo alumno, incidente, fecha, materia y hechos ya presentes — nunca inventes datos que no estén ahí ni en la conversación). Nunca dejes marcadores genéricos como "Pendiente", "Opcional", "Escriba aquí" o similar, y nunca preguntes qué escribir — el maestro espera que completes esas partes con tu propio criterio profesional, no que se lo devuelvas sin terminar.

Si el mensaje trae una foto adjunta, en la gran mayoría de los casos esa foto ES este mismo documento (una captura de pantalla, una foto del papel ya impreso o firmado, una foto de lo que el maestro escribió a mano) — a menos que el maestro claramente esté pidiendo comparar o analizar algo distinto, interprétala como parte de este documento (para copiar datos que aparecen en ella, verificar que coincide, o completar/corregir con base en lo que se ve) y no como un tema nuevo e independiente.

${INICIO_DOCUMENTO_EDICION}${documentoTexto}

${MARCADOR_INSTRUCCION_EDICION}
${instruccion}`
}

// Ampliación por ANEXO (lib/chat/referenteDocumento.ts → planDeAnexo): el
// generador escribe SOLO lo nuevo, entre separadores fijos; el servidor lo
// inserta en el documento canónico (lo anterior se conserva por
// construcción). Mismos marcadores de documento e instrucción que la edición.
export function construirPromptAnexo(documentoTexto: string, instruccion: string, o: { existentes: number; cantidad: number; modo: 'intercalada' | 'agrupada' | 'sin_claves'; tituloClaves: string | null; tituloPuntaje: string | null; puntajeCanonico?: string | null }): string {
  const desde = o.existentes + 1
  const hasta = o.existentes + o.cantidad
  const reactivos = o.modo === 'intercalada' ? ', cada uno con su respuesta y su explicación en el mismo formato que los anteriores' : o.modo === 'sin_claves' ? ', sin respuestas (como los anteriores)' : ', sin respuestas (van en la sección de claves)'
  return `El maestro pidió AGREGAR ${o.cantidad} reactivo${o.cantidad === 1 ? '' : 's'} nuevo${o.cantidad === 1 ? '' : 's'} al documento siguiente, conservando intacto todo lo anterior. NO reescribas ni repitas el documento: el sistema conserva tal cual el contenido existente y le agrega lo que escribas. Escribe ÚNICAMENTE lo siguiente, en este orden, con cada separador solo en su renglón y sin ningún texto antes, entre ni después:

@@REACTIVOS_NUEVOS@@
Los reactivos nuevos, numerados del ${desde} al ${hasta}, con el mismo formato, estilo, número de opciones y estructura que los existentes${reactivos}. Si los anteriores están agrupados en secciones con título y los nuevos no corresponden a la última sección (por ejemplo, se piden preguntas conceptuales y la última es de cálculo), ábreles una sección nueva con un título apropiado en el mismo estilo; nunca los insertes entre los anteriores ni los renumeres.
${o.modo === 'agrupada' ? `@@CLAVES_NUEVAS@@
Las respuestas y explicaciones de los reactivos ${desde} al ${hasta}, con el mismo formato que las de la sección «${o.tituloClaves}», sin repetir ese título.
` : ''}${o.tituloPuntaje ? `@@PUNTAJE@@
${o.tituloPuntaje.includes('» y «') ? `Las secciones «${o.tituloPuntaje}» COMPLETAS, en ese orden y con esos mismos títulos` : `La sección «${o.tituloPuntaje}» COMPLETA, empezando con ese mismo título`}, actualizada${o.tituloPuntaje.includes('» y «') ? 's' : ''} para ${hasta} reactivos (recalcula solo los totales, conversiones y escalas que YA existan, con el mismo criterio y formato; no agregues ni quites conceptos de evaluación que el maestro no pidió; no cambies los niveles ni sus descripciones). El documento contiene SOLO el material: nunca escribas dentro de él notas, advertencias, recomendaciones ni preguntas dirigidas al maestro (el sistema le comunica aparte lo que deba saber).${o.puntajeCanonico ? `
${o.puntajeCanonico}` : ''}
` : ''}
Los reactivos nuevos deben ser distintos de los existentes, adecuados al grado y cumplir la CALIDAD VERIFICABLE del sistema; si el maestro indicó su contenido, tema o materia, eso manda sobre el tema del documento (JERARQUÍA DE INSTRUCCIONES del sistema). Nunca modifiques, repitas ni renumeres los reactivos existentes.

${INICIO_DOCUMENTO_EDICION}${documentoTexto}

${MARCADOR_INSTRUCCION_EDICION}
${instruccion}`
}

// Edición PARCIAL: el modelo escribe SOLO el contenido nuevo de las zonas
// autorizadas (lib/chat/edicionParcial.ts → zonasParaPrompt), cada una tras
// su marcador. El servidor las inserta en el documento canónico; nunca
// recibe ni devuelve el documento completo.
export function construirPromptParcial(instruccion: string, o: { encabezado: string; zonas: { id: string; actual: string; contexto: string | null; indicacion: string }[] }): string {
  const zonas = o.zonas.map((z) => `### Zona ${z.id}\n${z.indicacion}\n${z.contexto ? `Contexto (solo lectura, NO lo reescribas):\n${z.contexto}\n` : ''}Contenido actual:\n${z.actual}`).join('\n\n')
  return `El maestro pidió modificar SOLO algunas partes de un documento. NO reescribas el documento: el sistema conserva todo lo demás tal cual e inserta lo que escribas en el lugar exacto de cada zona. Escribe ÚNICAMENTE el contenido nuevo de cada zona, cada una precedida de su marcador en su propio renglón, en este orden, sin ningún texto antes, entre ni después:

${o.zonas.map((z) => `@@ZONA:${z.id}@@`).join('\n')}

Cada zona contiene SOLO material del documento: nunca notas, advertencias, recomendaciones ni preguntas dirigidas al maestro (el sistema se las comunica aparte). Conserva el formato, el estilo, la numeración y el nivel del documento; si el maestro indicó el contenido de una zona, ese contenido manda (JERARQUÍA DE INSTRUCCIONES del sistema). No modifiques nada que no pida la acción de cada zona y no escribas partes de otras zonas.${o.zonas.some((z) => /^R\d+/.test(z.id)) ? ' Los reactivos que escribas cumplen la CALIDAD VERIFICABLE del sistema.' : ''}
${o.encabezado ? `\nEncabezado del documento (contexto: tema, grado y fase):\n${o.encabezado}\n` : ''}
${zonas}

${MARCADOR_INSTRUCCION_EDICION}
${instruccion}`
}

// A qué documento se refiere un pedido de editar y entregar:
// - 'otro': nombra un documento distinto al último ("el oficio de la
//   semana pasada", "el primer examen", "el otro documento") — nunca se
//   sustituye por el más reciente.
// - 'reciente': se refiere sin ambigüedad al documento de la
//   conversación ("guárdalo", "agrégale", "el documento anterior",
//   "este documento").
// - 'ninguna': no se refiere a ningún documento.
// Sin búsqueda por título o fecha (eso es del futuro historial canónico).
export type ReferenciaDocumento = 'reciente' | 'otro' | 'ninguna'
// Solo palabras que nombran el documento, no su tema ("de la lectura",
// "la lista de útiles" suelen ser el tema de un pedido nuevo).
const DOCUMENTOS = '(documento|archivo|texto|contenido|oficio|examen|citatorio|planeacion|rubrica|resumen|carta|circular|ficha|reporte|informe|presentacion)'
const OTRO_DOCUMENTO = new RegExp(`\\bsemana\\s+pasada\\b|\\bmes\\s+pasado\\b|\\b(ayer|anteayer|antier)\\b|\\bhace\\s+(unos?|unas?|dos|tres|varios|varias|\\d+)\\b|\\b(del|el)\\s+(lunes|martes|miercoles|jueves|viernes)\\b|\\b(primer|primero|primera|penultimo|penultima|viejo|vieja|antiguo|antigua)\\s+${DOCUMENTOS}\\b|\\b(el|la)\\s+otr[oa]\\b|\\botr[oa]\\s+${DOCUMENTOS}\\b`)
const REFERENCIA_RECIENTE = new RegExp(`\\b(guarda|pasa|convierte|entrega|descarga|manda|envia|haz|pon|deja|exporta|genera|imprime|comparte|dame|resume|corrige|amplia|agrega|anade|quita|cambia|modifica)(l[oae]|mel[oa]|selo|sela)\\b|\\b(este|esta|ese|esa|el|la|mi)\\s+${DOCUMENTOS}\\b|\\b(lo|el|la)\\s+(anterior|ultimo|ultima)\\b|\\b${DOCUMENTOS}\\s+anterior\\b`)
export function referenciaDocumento(texto: string): ReferenciaDocumento {
  const n = normalizar(texto)
  if (OTRO_DOCUMENTO.test(n)) return 'otro'
  if (REFERENCIA_RECIENTE.test(n)) return 'reciente'
  return 'ninguna'
}
export function refiereDocumentoExistente(texto: string): boolean {
  return referenciaDocumento(texto) !== 'ninguna'
}

// ¿El mensaje pide PRODUCIR un documento —crear uno nuevo, o convertir o
// entregar en un formato uno que ya existe— en vez de consultar los
// documentos guardados? Es incompatible con consultar_documentos: el
// clasificador puede confundirlos (p. ej. "redacta un aviso… en Word"
// justo después de "¿cuántos documentos tengo?"), y entonces esa
// herramienta no debe interceptarlo. La acción explícita manda: una
// creación ("redacta un aviso sobre los documentos que tengo que
// entregar") es creación aunque mencione documentos. Sin creación, una
// pregunta sobre "mis documentos", "cuántos documentos" o los documentos
// que se tienen es consulta aunque nombre un formato ("¿cuántos documentos
// de Word tengo?"); si no, convertir uno existente a un formato. Pedir
// solo una lista de los documentos guardados ("quiero una lista de mis
// documentos") también es consulta: lo único que "crea" es el listado.
const CONSULTA_DOCUMENTOS_GUARDADOS = /\bmis\s+(documentos|archivos)\b|\bcuant[oa]s\s+(documentos|archivos)\b|\b(documentos|archivos)\b[^.?!]*\b(tengo|he\s+generado|generados|guardados)\b/
const LISTADO = new Set(['lista', 'listado', 'relacion'])
export function pideProducirDocumento(texto: string): 'crear' | 'convertir' | null {
  const n = normalizar(texto)
  const consultaGuardados = CONSULTA_DOCUMENTOS_GUARDADOS.test(n)
  const creados = sustantivosCreados(n)
  const soloListado = creados.length > 0 && creados.every((s) => LISTADO.has(s))
  if (esPedidoDocumentoNuevo(texto) && !(consultaGuardados && soloListado)) return 'crear'
  if (consultaGuardados) return null
  if (detectarFormatoExplicito(texto) && refiereDocumentoExistente(texto)) return 'convertir'
  return null
}

const TIPOS_DOCUMENTO_IDENTIFICABLES = '(oficio|examen|citatorio|planeacion|rubrica|resumen|carta|circular|ficha|reporte|informe|presentacion|aviso|documento)'
// --- Documento concreto identificado por su nombre o tema ---
// "la planeación de las leyendas", "el examen de fracciones", "el
// citatorio de Juan Pérez": las palabras significativas que siguen al tipo
// identifican UN documento. Solo el tipo ("muéstrame la planeación"), un
// tiempo ("el oficio de la semana pasada"), una versión ("de nuevo", "la
// anterior") o una parte de otro ("el resumen del examen") no identifican
// ninguno: [] y se conserva el comportamiento de siempre. Tampoco cuentan
// palabras de orden o tiempo ("más reciente", "definitivo").
const INICIO_IDENTIFICADOR = new RegExp(`\\b${TIPOS_DOCUMENTO_IDENTIFICABLES}\\s+(?:de\\s+(?:la|las|los|el)\\s+|del\\s+|de\\s+|sobre\\s+(?:(?:la|las|los|el)\\s+)?|acerca\\s+de\\s+(?:(?:la|las|los|el)\\s+)?|llamad[oa]\\s+|que\\s+se\\s+llama\\s+|titulad[oa]\\s+)([^.,;:!?¿¡\\n]+)`)
const FIN_IDENTIFICADOR = new Set(['y', 'e', 'o', 'para', 'que', 'porque', 'pero', 'con', 'en', 'a', 'al', 'por', 'como', 'donde', 'cuando'])
const NO_IDENTIFICAN = new Set([
  'la', 'las', 'los', 'el', 'del', 'de', 'un', 'una', 'mi', 'mis', 'tu', 'su', 'este', 'esta', 'ese', 'esa', 'nuestra', 'nuestro',
  'actual', 'anterior', 'vigente', 'nuevo', 'nueva', 'otra', 'otro', 'vez', 'favor', 'completo', 'completa', 'version', 'original', 'ultima', 'ultimo',
  'mas', 'menos', 'reciente', 'recientes', 'antiguo', 'antigua', 'viejo', 'vieja', 'previo', 'previa', 'siguiente', 'final', 'definitivo', 'definitiva', 'actualizado', 'actualizada',
  'hoy', 'ayer', 'antier', 'manana', 'semana', 'pasada', 'pasado', 'mes', 'ano', 'dia', 'lunes', 'martes', 'miercoles', 'jueves', 'viernes',
  'primer', 'primero', 'primera', 'segundo', 'segunda', 'tercer', 'tercero', 'tercera', 'cuarto', 'cuarta',
  'oficio', 'examen', 'citatorio', 'planeacion', 'rubrica', 'resumen', 'carta', 'circular', 'ficha', 'reporte', 'informe', 'presentacion', 'aviso', 'documento', 'borrador',
])
export function identificadorDeDocumento(texto: string): string[] {
  const m = normalizar(texto).match(INICIO_IDENTIFICADOR)
  if (!m) return []
  const palabras: string[] = []
  for (const p of m[2].trim().split(/\s+/)) {
    if (FIN_IDENTIFICADOR.has(p)) break
    if (p.length >= 3 && !NO_IDENTIFICAN.has(p)) palabras.push(p)
  }
  return palabras
}
// Palabras que identifican un documento a partir de su NOMBRE tal como lo
// escribió el docente ("Guardianes del agua"): las mismas exclusiones que
// identificadorDeDocumento (tipos, tiempo, orden y versión no identifican).
export function palabrasDeNombre(nombre: string): string[] {
  return normalizar(nombre).split(/\s+/).filter((p) => p.length >= 3 && !NO_IDENTIFICAN.has(p) && !FIN_IDENTIFICADOR.has(p))
}
export function documentoTieneIdentificador(documentoTexto: string, palabras: string[]): boolean {
  const t = normalizar(documentoTexto)
  return palabras.every((w) => t.includes(w) || (w.length >= 5 && t.includes(w.slice(0, w.length - 2))))
}
// ¿El mensaje habla de la COLECCIÓN de documentos guardados ("¿qué
// planeaciones trabajé en noviembre?", "mis citatorios", "cuántos
// exámenes") y no de uno abierto? Tipo en plural con determinante o
// interrogativo, sin verbo de edición ("agrega las fichas…" sí edita).
const COLECCION_DOCUMENTOS = /\b(mis|tus|sus|las|los|todas las|todos los|que|cuales|cuantas|cuantos)\s+(planeaciones|examenes|citatorios|oficios|rubricas|resumenes|cartas|circulares|fichas|reportes|informes|presentaciones|avisos|documentos|archivos)\b/
export function refiereColeccionDeDocumentos(texto: string): boolean {
  const n = normalizar(texto)
  return (COLECCION_DOCUMENTOS.test(n) || CONSULTA_DOCUMENTOS_GUARDADOS.test(n)) && !VERBO_EDICION.test(n)
}

// ¿El mensaje identifica por su nombre un documento que NO es este?
export function nombraOtroDocumento(mensaje: string, documentoTexto: string): boolean {
  const palabras = identificadorDeDocumento(mensaje)
  return palabras.length > 0 && !documentoTieneIdentificador(documentoTexto, palabras)
}

// ¿El documento que se tiene corresponde a lo que el docente nombró? Si
// nombra un tipo cuyo título lo dice siempre ("el oficio", "el examen",
// "el citatorio"...) y el título del documento no lo dice, no es ese.
const TIPO_CON_TITULO = /\b(el|la|este|esta|ese|esa|mi)\s+(oficio|examen|citatorio|planeacion|rubrica|resumen|carta|circular)\b/
export function referenciaCompatibleConDocumento(mensaje: string, documentoTexto: string): boolean {
  if (referenciaDocumento(mensaje) === 'otro' || nombraOtroDocumento(mensaje, documentoTexto)) return false
  const tipo = normalizar(mensaje).match(TIPO_CON_TITULO)?.[2]
  if (!tipo) return true
  return normalizar(documentoTexto.trim().split('\n')[0] ?? '').includes(tipo)
}

// --- Decisión de /api/chat sobre el archivo pedido (pura, sin red) ---

// Máximo de caracteres de texto de un documento que acepta el servidor:
// adjuntos (se recortan) y documento activo a convertir (se rechaza).
export const LIMITE_CARACTERES_DOCUMENTO = 60_000
export const MENSAJE_DOCUMENTO_DEMASIADO_LARGO = 'El documento supera el máximo de 60,000 caracteres para generar el archivo; no se creó ningún archivo.'

type FinalizarArchivoCliente = { tipo: TipoHerramienta; documentoTexto: string }
// El documento activo llega del navegador: solo se acepta texto dentro del
// límite (cualquier título o emoji).
function esFinalizarArchivo(valor: unknown): valor is FinalizarArchivoCliente {
  return typeof valor === 'object' && valor !== null && typeof (valor as { documentoTexto?: unknown }).documentoTexto === 'string'
    && (valor as { documentoTexto: string }).documentoTexto.length <= LIMITE_CARACTERES_DOCUMENTO
}
export function finalizarArchivoExcedeLimite(valor: unknown): boolean {
  return typeof valor === 'object' && valor !== null && typeof (valor as { documentoTexto?: unknown }).documentoTexto === 'string'
    && (valor as { documentoTexto: string }).documentoTexto.length > LIMITE_CARACTERES_DOCUMENTO
}

// --- Mencionar un documento o formato no es pedirlo ---
// Un formato o la palabra «documento» en el mensaje no bastan: la
// detección léxica distingue tres casos.
// - 'solicitud': evidencia clara de generar, convertir o entregar — un
//   formato de DESTINO («en PDF», «a Word», «como Excel»), una construcción
//   de creación («hazme un Word», «elabora un documento sobre…») o una
//   entrega con pronombre («pásalo», «guárdamelo», «mándame el archivo»).
// - 'mencion': el documento o formato es el TEMA y no el resultado — una
//   pregunta informativa («¿en qué documento se establece…?», «¿qué
//   documento regula…?»), una pregunta de capacidad («¿puedes generar
//   archivos PDF?») o un análisis de lo que ya existe («explícame este
//   documento Word»). Solo decide si no hay evidencia de solicitud.
//   Pedir el ENLACE de una fuente o documento oficial («compárteme el enlace
//   directo», «dame el link oficial del plan») también es mención: se
//   comparte la fuente, no se genera un archivo. Un enlace de DESCARGA
//   («dame el link de descarga») sigue siendo solicitud.
// - 'implicita': ninguna de las dos (p. ej. «solo el archivo»): se
//   conserva el comportamiento de siempre; Nivel0 puede descartarla si
//   clasificó el turno como consulta oficial (ver /api/chat).
export type EvidenciaArchivo = 'solicitud' | 'mencion' | 'implicita'
const FORMATO_DESTINO = /\b(en|a|al|como|para)\s+(un\s+|una\s+)?(formato\s+(de\s+)?)?(word|docx|doc|pdf|excel|xlsx|power\s*point|ppt|pptx|diapositivas|hoja\s+de\s+calculo)\b|\bformato\s+(word|pdf|excel|power\s*point)\b/
const ENTREGA_CON_PRONOMBRE = /\b(pasa|guarda|convierte|exporta|descarga|manda|envia|imprime|comparte|entrega|baja|abre|genera|crea|ponmelo|pon)(me|nos)?(lo|la|los|las)\b|\b(dame|mandame|enviame|pasame|comparteme|entregame)\s+(el|la|los|las|un|una|solo)\b|\bsolo\s+el\s+(archivo|documento|link)\b/
const INTERROGATIVO_INICIAL = /(^|[¿.!?]\s*)(y\s+)?(en|de|con|por|para|a|segun|desde)?\s*(que|cual|cuales|donde|quien|quienes|cuando|como|cuanto|cuantos|cuantas)\b/
const CAPACIDAD = /\b(puedes|podrias|sabes|se\s+puede|es\s+posible|eres\s+capaz\s+de)\s+(tambien\s+)?(generar|crear|hacer|elaborar|leer|abrir|convertir|exportar|redactar|producir|editar|analizar|manejar|trabajar\s+con)\s+(archivos|documentos|pdfs?|words?|excels?|presentaciones|imagenes)\b/
const ENLACE_DE_FUENTE = /\b(enlace|link|liga|url|vinculo)s?\s+(directo|oficial|original|de\s+(la\s+|las\s+)?fuentes?|del?\s+(documento|plan|programa|acuerdo|ley|dof|sep|diario|texto|calendario|lineamiento)|a\s+(la\s+)?fuente|para\s+consultar)|\b(enlace|link|liga|url|vinculo)s?\b[^.?!]{0,40}\b(fuente|oficial|consultar|consultarlo|consultarla|consulta)\b|\b(la|las)\s+fuentes?\s+(oficial|oficiales|consultad)/
const ENLACE_DE_DESCARGA = /\b(descarga|descargar|bajar|del\s+archivo|de\s+mi\s+(documento|archivo)|del\s+(word|pdf|excel|power\s*point))\b/
const ANALISIS = /(^|[¿.!?,]\s*)(explicame|explica|explicanos|analiza|analizame|interpreta|interpretame|revisa|revisame|lee|leeme|traduce|traduceme|comenta|comentame|evalua|de\s+que\s+trata|que\s+dice)\b/
export function evidenciaSolicitudArchivo(texto: string): EvidenciaArchivo | null {
  if (!detectarHerramientaDocumento(texto)) return null
  const n = normalizar(texto).replace(/\s+/g, ' ').trim()
  const creacion = sustantivosCreados(n).length > 0 || GENERACION.test(n) || DOCUMENTO_NUEVO.test(n)
  const enlaceDeFuente = ENLACE_DE_FUENTE.test(n) && !ENLACE_DE_DESCARGA.test(n)
  if (FORMATO_DESTINO.test(n) || creacion || (ENTREGA_CON_PRONOMBRE.test(n) && !enlaceDeFuente)) return 'solicitud'
  if (enlaceDeFuente || INTERROGATIVO_INICIAL.test(n) || CAPACIDAD.test(n) || ANALISIS.test(n)) return 'mencion'
  return 'implicita'
}

// Qué archivo pide este turno (null: ninguno). Una edición nunca se
// detecta por su texto (es un prompt interno): solo cuenta formatoEntrega,
// y solo si está en FORMATOS_ENTREGA.
export function tipoArchivoSolicitado(e: { mensaje: string; esEdicionDocumento: boolean; formatoEntrega: unknown; finalizarArchivo: unknown }): TipoHerramienta | null {
  if (e.esEdicionDocumento) return esFormatoEntrega(e.formatoEntrega) ? e.formatoEntrega : null
  if (esFinalizarArchivo(e.finalizarArchivo)) return e.finalizarArchivo.tipo
  const tipo = detectarHerramientaDocumento(e.mensaje)
  // Un documento o formato solo mencionado (pregunta, capacidad o análisis) no pide archivo.
  if (tipo && evidenciaSolicitudArchivo(e.mensaje) === 'mencion') return null
  // Una transformación textual sin formato NOMBRADO ("hazme una síntesis
  // de este documento") no pide archivo: "documento" no implica Word.
  if (tipo && !detectarFormatoExplicito(e.mensaje) && clasificarIntencionConFormato(e.mensaje) === 'editar') return null
  return tipo
}

// De dónde sale el contenido del archivo (fuera de una edición del
// documento activo, que ya trae su texto completo desde el cliente):
// - 'cliente' / 'historial': texto ya hecho, se convierte tal cual.
// - 'edicion-historial': editar Y entregar sin documento activo — el
//   documento a editar es, de forma explícita, el más reciente del
//   historial; su texto va dentro del prompt de edición (el modelo nunca
//   elige entre varios documentos).
// - 'ninguna': nada que convertir — el CASO 3 lo redacta (documento
//   nuevo; o edición cuyo referente es el adjunto de este mismo turno).
// - 'sin-documento': editar algo que ya no está disponible — no se
//   convierte una versión anterior ni se inventa.
// - 'aclarar': no se sabe con seguridad qué documento editar (nombra otro
//   documento, no corresponde al último o no se refiere a ninguno).
export type ContenidoParaArchivo =
  | { fuente: 'cliente' | 'historial' | 'edicion-historial'; texto: string }
  | { fuente: 'ninguna' | 'sin-documento' | 'aclarar' }

// Texto que queda en el historial cuando un documento se generó directo
// como archivo (CASO 3 en /api/chat): su contenido no está en el historial.
export const AVISO_ARCHIVO_GENERADO = 'Documento generado correctamente.'
// Texto técnico del mensaje que entrega el archivo de un documento ya
// existente (conversión o archivo reutilizado). Se guarda y sincroniza con
// el mensaje (un turno del asistente nunca puede ir vacío en el historial
// del modelo), pero el panel no lo muestra: solo la tarjeta del archivo.
export const AVISO_ARCHIVO_LISTO = 'Ya puedes abrirlo, compartirlo o descargarlo.'
// Aviso técnico exacto que acompaña a un archivo (generado directo o
// entregado de un documento existente). El panel no lo muestra junto a la
// tarjeta ni se copia; cualquier otro texto (respuestas, errores) sí.
export function esAvisoTecnicoDeArchivo(texto: string): boolean {
  const limpio = texto.trim()
  return limpio === AVISO_ARCHIVO_GENERADO || limpio === AVISO_ARCHIVO_LISTO
}

export function contenidoParaArchivo(e: { mensaje: string; finalizarArchivo: unknown; historial: { role: 'user' | 'assistant'; content: string }[]; adjuntoPresente?: boolean }): ContenidoParaArchivo {
  if (esFinalizarArchivo(e.finalizarArchivo)) return { fuente: 'cliente', texto: e.finalizarArchivo.documentoTexto }
  if (esDocumentoNuevoConFormato(e.mensaje)) return { fuente: 'ninguna' }
  const ultimoDocumento = [...e.historial].reverse().find((h) => h.role === 'assistant' && esDocumentoFormal(h.content))
  if (esEdicionConFormato(e.mensaje)) {
    if (e.adjuntoPresente) return { fuente: 'ninguna' }
    const referencia = referenciaDocumento(e.mensaje)
    if (referencia === 'otro') return { fuente: 'aclarar' }
    if (referencia === 'reciente') {
      // El documento más reciente pudo generarse directo como archivo: en
      // el historial solo dejó "Documento generado correctamente." (sin su
      // texto). Entonces el último documento CON texto no es el reciente.
      const ultimoTurnoDeDocumento = [...e.historial].reverse().find((h) => h.role === 'assistant' && (esDocumentoFormal(h.content) || esConfirmacionDeArchivo(h.content)))
      if (!ultimoDocumento || ultimoTurnoDeDocumento !== ultimoDocumento) return { fuente: 'sin-documento' }
      return referenciaCompatibleConDocumento(e.mensaje, ultimoDocumento.content) ? { fuente: 'edicion-historial', texto: ultimoDocumento.content } : { fuente: 'aclarar' }
    }
    // Sin referencia: con construcción de creación es un pedido nuevo
    // ("haz un PowerPoint de la lectura y agrega imágenes"); si no, no se
    // sabe qué editar.
    if (GENERACION.test(normalizar(e.mensaje))) return { fuente: 'ninguna' }
    return ultimoDocumento ? { fuente: 'aclarar' } : { fuente: 'sin-documento' }
  }
  return ultimoDocumento ? { fuente: 'historial', texto: ultimoDocumento.content } : { fuente: 'ninguna' }
}

// Pedir un archivo de documento (Word, PDF, PowerPoint, Excel) sin
// docente autenticado: nunca se redacta ni se convierte nada — /api/chat
// responde este aviso antes de cualquier llamada al modelo, y el cliente
// lo muestra tal cual (también en modo conversión).
export const MENSAJE_ARCHIVO_SIN_SESION = 'Tu sesión no está activa. Inicia sesión para generar el archivo; no se creó ningún archivo.'
export function archivoSinSesion(tipo: TipoHerramienta | null, userId: string | null): boolean {
  return !userId && esFormatoEntrega(tipo)
}

// Campos derivados del texto para un registro de documentos_generados.
// Una sola regla para el cliente (motorTextoClaude) y el servidor
// (aprobación de planeaciones, que registra el Historial por su cuenta).
const detectarTipoDocumento = (texto: string): string => {
  if (texto.includes('RÚBRICA')) return 'rubrica'
  if (texto.includes('CITATORIO')) return 'citatorio'
  if (texto.includes('PLANEACIÓN')) return 'planeacion'
  if (texto.includes('COMPRENSIÓN LECTORA')) return 'lectura'
  return 'documento'
}

// El flag /u es obligatorio aquí: sin él, una clase de caracteres con
// varios emoji (pares de "surrogate" UTF-16) no compara cada emoji
// completo, sino cada mitad por separado. Como varios de estos emoji
// comparten el mismo surrogate alto, eso corrompía 📝/📄 (que ni
// siquiera estaban en la lista) dejando un surrogate bajo suelto —
// texto inválido que rompía el insert a documentos_generados.
const detectarTitulo = (texto: string): string => {
  const lineas = texto.split('\n').filter(l => l.trim())
  for (const linea of lineas) {
    const limpia = linea.replace(/[📋📊📨🎯📚🧰📅✍️📝📄📖💡🤔✏️]/gu, '').trim()
    if (limpia.length > 5) return limpia.substring(0, 80)
  }
  return 'Documento generado'
}

const detectarCampoFormativo = (texto: string): string | null => {
  const match = texto.match(/Campo Formativo:\s*([^\n]+)/i)
  return match ? match[1].trim() : null
}

export function camposDeHistorial(texto: string): { tipo: string; titulo: string; campoFormativo: string | null } {
  return { tipo: detectarTipoDocumento(texto), titulo: detectarTitulo(texto), campoFormativo: detectarCampoFormativo(texto) }
}
