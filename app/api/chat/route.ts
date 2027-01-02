import { after, NextRequest, NextResponse } from 'next/server'
import { randomUUID } from 'node:crypto'
import { gzipSync } from 'node:zlib'
import Anthropic from '@anthropic-ai/sdk'
import { createClient } from '@supabase/supabase-js'
import { clasificacionEdicionPendiente, clasificacionAjustePlaneacion, clasificacionAprobarPlaneacion, clasificacionConsultaCanonica, clasificacionConsultaPlaneacion, clasificacionContinuacionAcademica, clasificacionPreguntaPlaneacion, clasificarNivel0, respuestaAnteFalloTecnico, RESPUESTA_SERVICIO_NO_DISPONIBLE, formatosDelResultado, formatosPedidos, MAX_RESPUESTAS_REFERENTE, type ClasificacionNivel0, type PerfilContenido } from '@/lib/clasificadorNivel0'
import { aprobarAjusteSiCorresponde, avisoAjustePublicado, cicloDelAjuste, mensajeAjusteObsoleto, ordenAprobarDesdeEdicion, seleccionCurricularCambio } from '@/lib/planeacion/aprobarAjuste'
import { ajusteDesdeConsultada, anotarFormatoPendiente, decidirEdicionGuardada, guardarReferenciaPlaneacion, resolverAjustePendiente, resolverVersionPedida, type ResolucionAjuste } from '@/lib/planeacion/consultaPlaneaciones'
import { ajustePublicable, anotarFormatoDelAjuste, baseDeVersion, estructuraDesdeResumen, referenciaDesdeDerivado, sinPeticionDeFormato, soloPideFormato, type AjusteRegistrado, type FormatoAjuste, type ReferenciaAjuste } from '@/lib/planeacion/modificarPlaneacion'
import { MENSAJE_AJUSTE_SIN_IDENTIDAD } from '@/lib/planeacion/aprobarAjuste'
import { alcanceDeInstruccion, mencionaCurricular, baseVigente, construirBorradorAjustado, contextoParaAjuste, continuarAjuste, huellaBorrador, registrarAjuste, ETIQUETA_AJUSTE, type BaseAjuste } from '@/lib/planeacion/modificarPlaneacion'
import { mensajeBaseNoVigente, mensajeDerivadoNoReconciliable, mensajeIdentidadNoModificable, mensajeVersionNoVigente, resolverLinajeDelReferente, resolverPlaneacionDelReferente, resueltaComoPlaneacion, versionVigenteDelGrupo, vinculoDeVersionPorId, vinculoDeVersionPublicada, type IdentidadPlaneacionReferente, type NodoDocumental } from '@/lib/planeacion/identidadDocumentoPlaneacion'
import { contieneContenidoConsultado, detectarConsultaPlaneacion, leerReferenciaPlaneacion, pideModificar, resolverModificacionGuardada, ultimaRespuestaEsPregunta, versionConsultada } from '@/lib/planeacion/consultaPlaneaciones'
import { autorizacionDeCorreccion, pideReproduccionLiteral, perfilDeMaterialSolicitado, detectarSolicitudVersion, referenciaDocumento, MARCADOR_DOCUMENTO_RECUPERADO, conIdentidadMaterial, documentoCanonicoDeMaterial, documentoDeEdicion, documentoTrasPreambulo, tipoMaterialDelTexto, tipoMaterialExplicito, tituloDeMaterialSolicitado, esConsultaDocumentoActual, evidenciaSolicitudArchivo } from '@/lib/asistente/documentos'
import { resolverConsultaContextual } from '@/lib/planeacion/consultaContextual'
import { conTurnoDuradero } from '@/lib/chat/turnosChat'
import { ErrorOperacion, respuestaDeOperacion } from '@/lib/chat/operacionChat'
import { confirmacionFinalOperacion, tipoDelDocumento } from '@/lib/asistente/confirmacionOperacion'
import { detectarConsultaCanonica } from '@/lib/chat/consultaCanonica'
import { cancelarCambioPerfil, confirmarCambioPerfil, leerPropuestaPerfil, pideCambiarGrupoActivo, proponerCambioPerfil, respondeALaPropuesta, respuestaAPropuesta, TEXTO_PERFIL_CANCELADO, TEXTO_PERFIL_ERROR, TEXTO_PERFIL_SIN_CONVERSACION, TEXTO_PROPUESTA_NO_VIGENTE, TEXTO_PROPUESTA_VENCIDA, textoLimitacionGrupoActivo, textoPerfilActualizado, textoPropuestaPerfil } from '@/lib/chat/perfilDocenteChat'
import { diferirDestinoAlTurno, diferirPrecondicionAlTurno, diferirAclaracionDocumentoAlTurno, diferirAclaracionVersionAlTurno, diferirPlaneacionVersionAlTurno, diferirCalidadAlTurno, diferirComentarioAlTurno, diferirFuentesAlTurno, diferirResidualesAlTurno, diferirVinculoAlTurno, enTurnoDuradero, identidadDelTurno, type VinculoDocumental } from '@/lib/chat/contextoTurno'
import { FiltroMarcadorPresentacion, NeutralizadorProtocolo, neutralizarMarcadoresProtocolo, neutralizarMarcadorPresentacion } from '@/lib/presentacion/filtroModelo'
import { INSTRUCCION_COMENTARIO, SeparadorComentario, separarComentario } from '@/lib/chat/comentarioDocumento'
import { textoObservacionVoz } from '@/lib/asistente/aceptacionVoz'
import { emitirPresentaciones, type PropietarioPresentacion } from '@/lib/presentacion/emision'
import { FiltroBloqueVisual, presentacionDeBloqueModelo } from '@/lib/presentacion/bloqueModelo'
import { candidatoVisualDelTurno } from '@/lib/presentacion/seleccion'
import { instruccionVisual } from '@/lib/presentacion/instruccionesModelo'
import { acervoActivo, bloqueEvidenciaAcervo, contextoDeDestino, contextoDelGrupo, declararGradoDelMaterial, generaContenidoEducativo, textoContextoDestino, INSTRUCCION_PRECISION_EDUCATIVA, prepararEvidenciaAcervo, type ContextoDestino, type ContextoEducativo, type EvidenciaAcervo } from '@/lib/acervo/evidencia'
import { FiltroCitasAcervo, FiltroMarcasCitaWeb, fuentesDeCitas, quitarCitasAcervo, quitarMarcasCitaWeb, respaldoDeDatos, type Cita, type MarcasCitaWeb } from '@/lib/acervo/citas'
import { anclasPorFuente, combinarFuentes, datosLocalizados, evaluarEvidencias, evidenciasDeInspeccion, evidenciasWeb, heredarFuentes, limitarFuentes, resumenDeEvidencias, type BloqueCitado, type EvidenciaCitada } from '@/lib/acervo/anclas'
import { procedenciaDeVersion, procedenciaParaContenido } from '@/lib/planeacion/procedenciaPlaneacion'
import { lineaSeleccionConceptual, seleccionConceptual } from '@/lib/verificacion/seleccionConceptual'
import { analizarRiesgo, lineaPrecision, metricasPrecision } from '@/lib/acervo/riesgo'
import { observacionActiva, observarVerificacion, type SolicitudObservacion } from '@/lib/verificacion/observacion'
import { datosNuevosSinRespaldo, modeloRevisionIntegral, revisionIntegralActiva, semanticaActiva } from '@/lib/verificacion/verificador'
import { esIdReactivo, leerIdReactivo, lecturaPuntaje, modeloDePuntaje, patronesDeOpciones, reactivosDe, seccionDePuntaje, senalesSemanticas, solicitudDePuntaje, tramosDeReactivos, zonasDeReactivos } from '@/lib/verificacion/reactivos'
import { conTituloDeMaterial, encabezadoDeMaterial } from '@/lib/asistente/encabezadoMaterial'
import { aplicarParches as aplicarParchesTexto, huellaDe, validarParches as validarParchesTexto } from '@/lib/chat/parches'
import { ajustarCitas, correccionActiva, corregirEscalaExamen, corregirMaterial, corregirPuntaje, lineaCorreccion } from '@/lib/verificacion/correccion'
import { marcadorLatido } from '@/lib/asistente/progresoOperacion'
import { parametrosGeneracion } from '@/lib/ia/modelos'
import { cambiosPorRenglon, LIMITES_REPARACION, lineaIntegridad, lineaReparacion, nivelesDeValidacion, opcionesSolicitadas, repararIntegridad, repararMaterial, reparacionActiva, residualesDe } from '@/lib/verificacion/reparacion'
import { leerResiduales, type Residual } from '@/lib/verificacion/advertencia'
import { estadoDeFuentes, type CalidadEntrega } from '@/lib/verificacion/avisosCalidad'
import { presentacionesActivas, type Presentacion } from '@/lib/presentacion/contrato'
import { enviarTelemetria, medirCliente, TelemetriaTurno } from '@/lib/asistente/telemetriaUso'
import { crearControlCancelacion, CancelacionChat, esCancelacionChat, respuestaCancelada, type ControlCancelacion } from '@/lib/chat/cancelacionChat'
import { dependenciasArchivoVersion, documentosDeVersionAprobada, obtenerArchivoDeVersion, obtenerArchivosDeVersion, respuestaArchivosVersion, type FormatoVersion } from '@/lib/planeacion/archivosVersion'
import { pedidoArchivoPlaneacion, rangoDeFechasEnTexto } from '@/lib/planeacion/detectarConsultaPlaneacion'
import { mensajeGrupoNoDisponible, obtenerSesionContexto, textoGrupoAcademico } from '@/lib/sesionContexto'
import { leerVinculoConversacion, MENSAJE_CONVERSACION_ELIMINADA, type VinculoConversacion } from '@/lib/vinculoConversacion'
import { autenticarRequestApi } from '@/lib/server/authApi'
import {
  construirTextoListaAlumnos,
  escribirAsistencia,
  registrarAsistenciaMasiva,
  registrarIncidencia,
  ejecutarRegistroEscolar,
  periodosEvaluacionDelCiclo,
} from '@/lib/motorContexto'
import { partesAdicionales, resolverAdicionales, textoDeAdicionales, bloqueAdicionalesParaModelo, type ResultadoAdicionales } from '@/lib/asistente/solicitudCompuesta'
import { esIntencionDeModulo, reconstruirFuenteConfirmada, referenteCompatibleConIntencion, resolverHerramientaDeModulo, type ContextoEjecucionHerramienta } from '@/lib/asistente/herramientasModulo'
import { bloqueDatosConfirmados, instruccionesOrientacion, reglaProcedenciaConfirmada, type PropositoOrientacion } from '@/lib/asistente/orientacionDatos'
import { avisoEnlacesVerificados, desenlazarNoVerificadas, esDominioOficial, esFuenteDeModulo, FiltroBloqueFuentes, leerFuentesConfirmadas, seRefiereAlTurnoAnterior, conEvidencia, type FuenteAcervo, type FuenteConEvidencia, type FuenteConfirmada, type FuenteOficialExterna, type FuenteDeModulo, type FuenteReferenciaOficial } from '@/lib/asistente/fuentesConfirmadas'
import { referenciaOficialMasReciente } from '@/lib/asistente/referentesNormativos'
import { inspeccionarFuente, pideHistorico, rangoDeFuente, seleccionarFuentesExternas, type Inspeccion } from '@/lib/asistente/fuentesExternas'
import { almacenServidor } from '@/lib/vigilancia/canonicoServidor'
import { CONTRATO_FUNDAMENTACION, diagnosticoNormativoActivo, FiltroNormativo, fuenteNormativaDe, paqueteParaModelo, type Paquete } from '@/lib/vigilancia/consultaNormativa'
import { cargarPerfilEntrega, prepararConsultaNormativa } from '@/lib/vigilancia/consultaNormativaServidor'
import { bloqueEvidencia, catalogoReferencias, enlaceDeReferente, evidenciaDeReferente, evidenciaLocalSuficiente, faseDelGrupo, refiereFuenteAnterior, fuenteMencionada, fuentesDeFragmentos, necesitaFundamentacion, recuperarEvidencia, resolverMenciones, soloPideEnlace, textoEnlaceOficial, type DocumentoReferencia } from '@/lib/vigilancia/referencias/consulta'
import { clienteServidorArchivos } from '@/lib/documentGen/registroArchivos'
import { marcadorAclaracionDocumento, marcadorAclaracionVersion, marcadorCalidad, marcadorComentario, marcadorConsultaVersion, marcadorDerivadoDe, marcadorFuentesConfirmadas, marcadorResiduales, marcadorRestauraVersion, marcadorResultadoDocumental, marcadorVersionDe, type ResultadoDocumental } from '@/lib/asistente/textoFinalChat'
import { ACLARAR_DOCUMENTO_NOMBRADO, MENSAJE_ACLARACION_CANCELADA, MENSAJE_OPERACION_NO_RECUPERABLE, MENSAJE_OPERACION_NO_VIGENTE, PREFIJOS_ACLARACION_SERVIDOR, MAX_OPCIONES_DOCUMENTO, opcionesParaAclarar, candidatosNombrados, cargarHistorialCanonico, confirmacionHistorica, MENSAJE_DOCUMENTO_NOMBRADO_MOSTRADO, MENSAJE_FUENTES_INCOMPLETAS, MENSAJE_HISTORIAL_INCOMPLETO, MENSAJE_VERSION_NO_DISPONIBLE, seleccionarVersionHistorica, sinDocumentoNombrado, textoAclaracionDocumento, tituloVisibleDe, versionNumeroDe, type MencionDocumento, type OpcionDocumento, type ResolucionNombrada } from '@/lib/asistente/versiones'
import { contenidoDocumentoDe, documentoRaizDe, documentosDeConversacion } from '@/lib/asistente/persistencia'
import { contratoAclaracion, estadoAclaracionPendiente, documentoVigenteEs, FORMATOS_PENDIENTES, resolverDocumentoNombrado, type AclaracionDocumentoTurno, type AclaracionPendiente, type CambioPendiente } from '@/lib/chat/resolucionDocumental'
import { detectarFormatoExplicito, destinoNombrado, identificadorDeDocumento, nombraDocumentoAcademico, nombraOtroDocumento, pideOperacionDocumento, respuestaAclaracionDocumento, tituloNombraTipo } from '@/lib/asistente/documentos'
import type { MensajeConversacion } from '@/lib/asistente/tipos'
import type { VersionSolicitada } from '@/lib/planeacion/detectarConsultaPlaneacion'
import { clasificarErrorProveedor, debeReintentarProveedor, detalleErrorProveedor, esperarCancelable, lineaDetalleError, type CategoriaErrorIA } from '@/lib/ia/erroresProveedor'
import { BLOQUE_CALIDAD_VERIFICABLE, conteoPorCriterio } from '@/lib/verificacion/criterios'
import { instruccionComplementoOficial, lineaPoliticaFuentes, pideFuentesNuevas, politicaDeRecuperacion, requiereVigencia, solicitaFuentesOficiales, suficienciaDelAcervo } from '@/lib/acervo/politicaFuentes'
import { agruparClavesDelExamen, documentoRepresentado, pideClavesIntercaladas, archivosDerivadosCanonicos, compactarHistorialConReferente, historialParaGeneracion, contenidoConservado, conservacionExplicita, conservacionSolicitada, reactivosConservados, describirDocumento, actualizarReferenciasDelAnexo, diagnosticoDeAnexo, restaurarConservados, ensamblarAnexo, leerReferente, puntajeDelAnexo, separarAnexo, reactivosDelMensaje, aplicarContenidoDelDocente, acotadaPorNivel0, modificacionesDelMensaje, modificacionesDeNivel0, modificacionesPresentes, contieneValor, type ValorPorVerificar, type LecturaModificaciones, causaFormatoAnexo, normalizarAnexo, solicitudDeAnexo, validarAnexo, type PlanAnexo, referentePermiteEditar, resultadoEdicionReferente, temaDelDocumento, validarReferente, lectorDeNodos, respuestasAnterioresCanonicas } from '@/lib/chat/referenteDocumento'
import { alumnoEnPantallaDelGrupo } from '@/lib/seguimiento/consultaHistorial'
import { LIMITES_INTEGRAL, cantidadDeElementos, lineasTrazaIntegral, ensamblarEdicion, textoDeVista, nombreNaturalDeUnidad, opcionPendienteDeAlcance, resolverReferencia, resumenDeElementos, type Unidad, estadoDeRevision, lineaAlcance, lineaEdicion, lineaRevisionSemantica, residualesDeEdicion, mapaDelDocumento, revisionSemanticaLocalizada, type Aspecto, type CambioSolicitado, type ModificacionDocente, type ResultadoRevisionSemantica, totalDeAmpliacion, lineaPuntajeDeAmpliacion, dependenciasDePuntaje, puntajeDeMaterialNuevo, mensajeDeDecision, planificarEdicion, separarZonas, zonasParaPrompt, type PlanEdicion } from '@/lib/chat/edicionParcial'
import { atenderDocumentoAcademico, consultaAlcancesCanonicos, continuacionDeAclaracion, esIntencionAcademica, identidadDeAclaracion, referentesDeConversacion, resolverAjusteAcademico, resolverSolicitudAcademica, type IntencionAcademica } from '@/lib/asistente/documentoAcademicoChat'
import { dependenciasDocumentoReales, generarDocumentoAcademico } from '@/lib/documentGen/generarDocumentoAcademico'
import { fechaISOHoy, obtenerFechaHora } from '@/lib/tiempo/TimeService'
import { separarDatosDocente, sistemaPorCapas, textoFechaHora } from '@/lib/asistente/sistemaChat'
import { INSTRUCCIONES_PLANEACION_GENERAR } from '@/lib/asistente/instruccionesPlaneacionGenerar'
import { instruccionesPresentacion, seccionesDePresentacion, tieneCantidadExplicita } from '@/lib/asistente/instruccionesPresentacion'
import { duracionSolicitadaEnMensaje, prepararContextoGeneracionPlaneacion, type ProgramacionServidor } from '@/lib/planeacion/generarBorrador'
import { escribirProgramacion } from '@/lib/planeacion/programacionServidor'
import { describirEvento, fechaLarga } from '@/lib/calendario/calendarioCanonico'
import { cargarCalendarioCanonico } from '@/lib/calendario/calendarioServidor'
import { compatibilidadDestino, construirIdentidad, destinoDelLinaje, encabezadoDeIdentidad, heredarIdentidad, identidadDelGrupo, identidadHistorica, instruccionDestinoAjeno, mensajesDelLinaje, resolverDestinoDelReferente, type Compatibilidad, type IdentidadAcademica } from '@/lib/planeacion/destinoAcademico'
import { ROTULO_PENDIENTE_VALIDACION } from '@/lib/planeacion/identidadCurricularVisibleBorrador'
import { aprobarBorradorPlaneacion, type HojaAprobacion } from '@/lib/planeacion/aprobarBorrador'
import { completarBorradorCurricular, elementosCotejablesDelBorrador } from '@/lib/planeacion/completarBorradorCurricular'
import type { CotejoCurricular } from '@/lib/planeacion/cotejoCurricular'
import { cotejarSeleccionCurricular, fuenteDeCotejo, precargarTextoDelPrograma } from '@/lib/planeacion/cotejoCurricularServidor'
import type { ResultadoContextoCurricularPlaneacion } from '@/lib/planeacion/resolverCurricularPlaneacion'
import { esBorradorDeAjuste as esTextoDeAjuste, esBorradorPlaneacion, esConfirmacionDePlaneacionGuardada, esVersionGuardadaMostrada, extraerResumenBorrador, extraerTextoCompletoBorrador, PREFIJO_CONFIRMACION_APROBACION } from '@/lib/planeacion/extraerBorrador'
import { detectarAprobarPlaneacion } from '@/lib/planeacion/detectarAprobarPlaneacion'
import { construirHerramientaConsultaOficial, MAX_USOS_MATERIAL } from '@/lib/fuentesOficiales'
import { construirHerramientaRegistroEscolar } from '@/lib/registroEscolarTool'
import { archivoSinSesion, construirPromptAnexo, construirPromptEdicion, construirPromptParcial, contenidoParaArchivo, esDocumentoFormal, esDocumentoNuevoConFormatoExplicito, esDocumentoNuevoEntregable, esDocumentoRedactado, esEdicionConFormato, finalizarArchivoExcedeLimite, instruccionDeEdicion, LIMITE_CARACTERES_DOCUMENTO, MENSAJE_ARCHIVO_SIN_SESION, MENSAJE_DOCUMENTO_DEMASIADO_LARGO, pideProducirDocumento, tipoArchivoSolicitado } from '@/lib/asistente/documentos'
import type { AccionNavegacion } from '@/lib/asistente/tipos'
import { ejecutarHerramientaDocumento, ErrorHerramientaDocumento, HerramientaNoDisponibleError, ETIQUETA_MODULO } from '@/lib/documentGen/herramientas'
import { formatoEditorialVigente, versionEditorialDeRuta } from '@/lib/documentGen/versionEditorial'
import { perfilConGrupoAcademico } from '@/lib/documentGen/encabezadoDocumento'
import { enlacesArchivoPropio } from '@/lib/documentGen/registroArchivos'
import { clasificarTipoDocumento, extraerTextoDocumento } from '@/lib/documentGen/extraerTextoDocumento'
import { esSolicitudListaOficial, mencionaListaOficial, responderListaOficialConPropuesta } from '@/lib/listaOficial/flujoChatListaOficial'
import { prepararPropuestaParaCliente } from '@/lib/listaOficial/sobreCifrado'
import { nombreArchivoWordServidor } from '@/lib/documentGen/generarWordServidor'
import { extraerTitulo } from '@/lib/documentGen/parseContenido'

// Intenciones de asistencia (lib/asistencia): se consultan siempre con su periodo.
const esConsultaAsistencia = (i: string) => i === 'consultar_asistencia' || i === 'consultar_asistencia_grupo'

// Límite explícito de duración de la función — sin esto, Vercel aplica
// el límite implícito del plan/proyecto, que puede ser más corto que
// el nuevo TIMEOUT_ANTHROPIC_MS (120s) más el resto del trabajo de la
// petición (clasificador, lecturas de Supabase, construcción de los
// descriptores). 180s da margen real por encima de eso sin acercarse
// al límite máximo del runtime Node.js de Vercel (ver "corrección —
// Error al conectar con la IA después de mostrar parte de la
// planeación").
export const maxDuration = 180

const supabaseRAG = createClient(
  process.env.NEXT_PUBLIC_SUPABASE_URL!,
  process.env.SUPABASE_SERVICE_ROLE_KEY!
)
const client = new Anthropic({ apiKey: process.env.ANTHROPIC_API_KEY })

const UUID_CONVERSACION = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

// ARQUITECTURA — REGLA OBLIGATORIA: si existe una herramienta capaz de
// responder la intención del maestro, el modelo NUNCA responde
// directamente sin haberla consultado primero. El Clasificador de
// Nivel 0 (ver lib/clasificadorNivel0.ts) es lo único que decide eso,
// así que se llama SIEMPRE que hay sesión real — nunca detrás de un
// filtro de palabras clave.
//
// Antes existía aquí un filtro local (REQUIERE_CLASIFICADOR_NIVEL0,
// una regex) que decidía si valía la pena la llamada extra a Claude
// antes de gastarla — pura optimización de latencia. Se retiró por
// completo, no se amplió una vez más: es estructuralmente imposible
// que una lista de palabras clave cubra cada forma real en que un
// maestro pregunta algo en español ("¿quién faltó?" vs "¿quién está
// ausente?" vs cualquier otra frase no anticipada) — cada vez que el
// mensaje no matcheaba, clasificarNivel0() JAMÁS se llamaba y el
// mensaje caía directo al modelo grande sin ningún dato real, que
// entonces respondía (con razón, dado lo que recibía) que no tenía
// acceso. Esto ya causó dos rondas de "parchar la regex" con el mismo
// bug reapareciendo con una frase distinta cada vez — la causa raíz
// real era la existencia misma del filtro, no las palabras que le
// faltaban.
//
// Por qué es seguro llamarlo siempre: es una llamada compacta
// (max_tokens: 500, JSON de clasificación, no generación de
// contenido), con timeout propio (TIMEOUT_NIVEL0_MS) y ya envuelta en
// try/catch — si falla o tarda, cae exactamente al mismo flujo normal
// de conversación que ya existía, nunca a un error nuevo. El costo real
// es un poco más de latencia en mensajes que de todos modos van a
// "conversacion_general" (un cuento, un saludo) — se acepta ese costo
// a cambio de la garantía estructural de que ninguna consulta real a
// un módulo se pierda jamás por una palabra que no estaba en una
// lista.

// LISTA DE ALUMNOS — detección 100% determinista (expresión regular),
// nunca un juicio de la IA: los nombres de los alumnos son un dato
// oficial y jamás deben pasar por Claude para ser redactados (ver
// construirTextoListaAlumnos en lib/motorContexto.ts). "de alumnos"/
// "del grupo" son obligatorios para no confundirse con "pasar lista"
// (tomar asistencia, ver el Clasificador de Nivel 0 más abajo) cuando
// el mensaje no pide ningún archivo. Cuando SÍ se pidió un formato
// real (tipoHerramientaSolicitado ya resuelto, ver más abajo) no hace
// falta esa precisión — "pasar lista" nunca coincide con un formato de
// archivo, así que ahí basta con "lista"/"listado"/"padrón" a secas.
const SOLICITA_LISTA_ALUMNOS = /\b(lista(do)?|padr[oó]n)\s+(de\s+)?(mis\s+|los\s+)?alumnos\b|\blista(do)?\s+del\s+grupo\b/i

// Envuelve un texto ya resuelto (sin pasar por el modelo grande) en el
// mismo formato de streaming de texto plano que el cliente ya espera,
// para no tener que tocar app/dashboard/chat/page.tsx.
// El texto puede reutilizar contenido no confiable (modelo, documentos,
// historial): nunca abre un marcador de presentación. La única presentación
// posible es la que el servidor creó y pasa aparte (marcadorPresentacion).
// Marcador de procedencia de una respuesta y, dentro de un turno duradero, la
// misma procedencia diferida para que completar_turno_chat la guarde con el
// mensaje (fuente de verdad: lo que la ruta validó, no el texto).
function marcarFuentesDelTurno(fuentes: FuenteConfirmada[]): string {
  // Límites deterministas de persistencia (cantidad y tamaño); sin contenido en el registro.
  const limite = limitarFuentes(fuentes)
  if (limite.recorteFuentes || limite.recorteAnclas) console.log(`[FUENTES] recorte fuentes=${limite.recorteFuentes} anclas=${limite.recorteAnclas} total=${limite.fuentes.length}`)
  if (limite.fuentes.length) diferirFuentesAlTurno(limite.fuentes)
  return marcadorFuentesConfirmadas(limite.fuentes)
}

function respuestaTexto(texto: string, marcadorPresentacion = ''): Response {
  const encoder = new TextEncoder()
  const readable = new ReadableStream({
    start(controller) {
      controller.enqueue(encoder.encode(`${neutralizarMarcadorPresentacion(texto)}${marcadorPresentacion}`))
      controller.close()
    },
  })
  return new Response(readable, { headers: { 'Content-Type': 'text/plain; charset=utf-8' } })
}

// El maestro nunca debe ver detalle técnico (HTTP, JSON, mensajes crudos
// de la API de Anthropic/OpenAI, stack traces) — ver ARQUITECTURA
// MAESTRA, principio de ERRORES. El detalle real siempre se registra con
// console.error para diagnóstico; esto es lo único que llega al chat.
const MENSAJE_ERROR_GENERICO = 'No fue posible completar la solicitud en este momento. Intenta de nuevo en unos segundos.'
const MENSAJE_ERROR_DOCUMENTO = 'No fue posible generar el documento en este momento. Toca para intentar de nuevo.'
// Créditos del proveedor agotados (categoría confirmada): no se invita a
// repetir una solicitud que seguirá fallando; el detalle queda en el registro.
// eslint-disable-next-line @typescript-eslint/no-explicit-any
const mensajeDeFalla = (err: any, porDefecto: string) => (clasificarErrorIA(err) === 'creditos' ? RESPUESTA_SERVICIO_NO_DISPONIBLE : porDefecto)
// Editar y entregar un documento del que no queda texto en esta conversación:
// se dice con claridad en vez de convertir una versión anterior o inventarlo.
// Editar y entregar cuando no se sabe con seguridad qué documento es (nombra
// otro documento, no corresponde al último o no se refiere a ninguno).
const MENSAJE_EDICION_AMBIGUA = 'No tengo claro a qué documento te refieres, así que no modifiqué nada ni generé un archivo. Si es el último que preparamos, dime "edita el documento anterior"; si es otro, pégame su texto y aplico el cambio.'
// Edición pedida sobre un documento que no se pudo verificar (sin
// conversación remota, conversación no confirmada o lectura fallida).
// Edición cuyo resultado es idéntico al documento vigente: no hay versión nueva.
const MENSAJE_EDICION_SIN_CAMBIOS = 'El documento ya incluía eso, así que lo dejé igual.'
// Ampliación por anexo que no se pudo ensamblar con seguridad: el documento
// vigente se conserva (sin versión nueva y sin reintento automático).
const MENSAJE_ANEXO_NO_SEGURO = 'No pude agregar los reactivos sin arriesgar el contenido anterior, así que dejé el documento como estaba. Puedes pedírmelo de nuevo.'
// Edición completa que no conservó lo que el docente pidió conservar y no se
// pudo restaurar con seguridad: mismo trato (documento vigente intacto).
// Edición parcial que no superó la validación: documento vigente intacto.
const MENSAJE_PARCIAL_NO_SEGURA = 'No pude aplicar ese cambio sin arriesgar el resto del documento, así que lo dejé como estaba. Puedes pedírmelo de nuevo.'
// Corrección de un defecto detectado que no quedó resuelta: no se crea una
// versión que aparente corregirlo.
const MENSAJE_DEFECTO_PERSISTENTE = 'No logré corregir ese error sin modificar otras partes del documento, así que lo dejé como estaba. Puedes indicarme con más detalle cómo corregirlo.'
const mensajeDeRechazo = (motivo: string) => (motivo === 'defecto_persistente' || motivo === 'defecto_nuevo' ? MENSAJE_DEFECTO_PERSISTENTE : motivo === 'modificacion_no_presente' ? MENSAJE_MODIFICACION_NO_APLICADA : motivo === 'contenido_docente_no_aplicable' ? MENSAJE_CONTENIDO_DOCENTE_NO_APLICADO : MENSAJE_PARCIAL_NO_SEGURA)
// Contenido escrito por el docente que no se pudo incorporar con seguridad.
// Modificación explícita cuyo destino o valor no es inequívoco.
const MENSAJE_MODIFICACION_AMBIGUA = 'No pude identificar con seguridad qué parte quieres cambiar o cuál es el valor nuevo, así que no modifiqué el documento. Dime la pregunta y la parte exacta (la opción, la respuesta correcta, el enunciado o la explicación) y el valor que debe quedar.'
// Modificación explícita que no quedó en el resultado.
const MENSAJE_MODIFICACION_NO_APLICADA = 'No pude aplicar con seguridad el cambio que indicaste tal como lo pediste, así que dejé el documento como estaba. Puedes pedírmelo de nuevo.'
const MENSAJE_CONTENIDO_DOCENTE_NO_APLICADO = 'No pude incorporar con seguridad el reactivo que escribiste tal como lo diste, así que dejé el documento como estaba. Puedes pedírmelo de nuevo.'
const MENSAJE_CONTENIDO_DOCENTE_NO_INCLUIDO = 'No te entrego el material porque no pude incluir con seguridad el reactivo que escribiste tal como lo diste. No generé otro en su lugar; puedes pedírmelo de nuevo.'
// Pedido que requiere contenido de una versión ANTERIOR: no se reconstruye
// lo que no se puede verificar (mismo texto que la respuesta segura P2a del
// cliente para «editar»).
const MENSAJE_VERSION_ANTERIOR = 'Necesito identificar con seguridad qué documento o versión anterior quieres modificar. No modifiqué ningún documento.'
// Huella de los criterios de calidad vigentes (telemetría [CALIDAD]).
const HUELLA_CRITERIOS = huellaDe(BLOQUE_CALIDAD_VERIFICABLE).split('-').pop()
const MENSAJE_CONSERVACION_NO_SEGURA = 'No pude aplicar el cambio sin modificar el contenido que pediste conservar, así que dejé el documento como estaba. Puedes pedírmelo de nuevo.'
// Contexto del cliente sin los datos de un alumno del grupo activo (el alumno
// seleccionado en pantalla): para un turno cuyo destino académico no es ese
// grupo. El perfil del docente y la pantalla se conservan.
function contextoSinGrupoActivo(contexto: string): string {
  return contexto.split('\n').filter((l) => !/^Alumno seleccionado( id)?:/.test(l)).join('\n').trim()
}

// Consulta o acompañamiento sobre una planeación GUARDADA: se responde con
// base en el texto canónico de la versión consultada, sin reescribirla.
function mensajeSobreVersion(pregunta: string, numero: number, contenido: string | null): string {
  return contenido?.trim()
    ? `${pregunta}\n\n[Pregunta sobre la planeación guardada que está abierta en esta conversación (versión ${numero}). Responde lo que pide (una pregunta, una explicación, un desglose o un acompañamiento) con base en su texto canónico; no la reescribas completa ni la modifiques. Si la respuesta no está en el texto, dilo.]\n${contenido}`
    : `${pregunta}\n\n[Pregunta sobre la planeación guardada que está abierta en esta conversación (versión ${numero}), de la que no hay texto completo guardado. Respóndela con lo que muestra la conversación, sin inventar ni modificar la planeación.]`
}
// P2a (regla 29): la operación pide una versión anterior u otro documento
// anterior que aún no se identifica con seguridad.
function mensajeVersionNoIdentificada(operacion: 'modificar' | 'convertir' | 'usar como base' | 'ver' | 'recuperar'): string {
  if (operacion === 'modificar') return MENSAJE_VERSION_ANTERIOR
  if (operacion === 'recuperar') return 'Necesito identificar con seguridad qué documento o versión anterior quieres recuperar. No cambié el documento actual ni generé ningún archivo.'
  if (operacion === 'convertir') return 'Necesito identificar con seguridad qué documento o versión anterior quieres convertir. No generé ningún archivo ni cambié el documento actual.'
  if (operacion === 'ver') return 'Necesito identificar con seguridad qué documento o versión anterior quieres ver. Sigue más arriba en esta conversación; no cambié el documento actual.'
  return 'Necesito identificar con seguridad qué documento o versión anterior quieres usar como base. No generé ningún documento ni cambié el documento actual.'
}
// Una restauración solo existe guardada con el mensaje de un turno duradero.
const MENSAJE_RESTAURACION_NO_DURADERA = 'No pude dejar registrada la restauración en este momento, así que no cambié el documento actual. Intenta de nuevo.'
const MENSAJE_REFERENTE_NO_VERIFICADO = 'No pude verificar ese documento en este momento, así que no lo modifiqué. Intenta de nuevo en unos segundos.'
// Regla 34 de Nivel0: el docente pidió una respuesta anterior como archivo,
// pero no se sabe con seguridad cuál (misma aclaración conversacional que
// MENSAJE_EDICION_AMBIGUA: nada se genera hasta que lo precise).
const MENSAJE_RESPUESTA_AMBIGUA = 'No tengo claro cuál de mis respuestas anteriores quieres como archivo, así que no generé ninguno. Dime cuál (por ejemplo, «la organización de enero en Word») y te la preparo tal como está.'
const MENSAJE_RESPUESTA_AMBIGUA_EDICION = 'No tengo claro cuál de mis respuestas anteriores quieres modificar, así que no cambié nada. Dime cuál (por ejemplo, «la organización de enero») y aplico el cambio.'
const esIntencionDeReferente = (i: string) => i === 'entregar_documento_activo' || i === 'editar_documento_activo'
const MENSAJE_EDICION_SIN_DOCUMENTO = 'No encuentro el contenido de ese documento en esta conversación, así que no lo modifiqué ni generé un archivo con una versión anterior. Pégame el texto o pídeme generarlo de nuevo y aplico el cambio.'

// Tiempo máximo que se espera la respuesta de Anthropic antes de darla
// por colgada — sin esto, una llamada que nunca resuelve (no rechaza, no
// responde) deja al maestro viendo "Generando..." indefinidamente, sin
// que ningún catch se dispare nunca.
//
// CORRECCIÓN ("Error al conectar con la IA" después de mostrar parte de
// la planeación) — causa real confirmada por código: a diferencia de lo
// que decía este comentario antes, el `timeout` del SDK de Anthropic NO
// es "tiempo al primer byte" — cubre la petición HTTP completa,
// streaming incluido, exactamente el mismo problema que ya se había
// diagnosticado y corregido abajo para TIMEOUT_ANTHROPIC_DOCUMENTO_MS
// (stream:false). planeacion_generar es la primera intención de la app
// que produce respuestas realmente largas en streaming (una secuencia
// didáctica completa de hasta 10 días, cerca del límite de max_tokens)
// — con 25s, el SDK abortaba la conexión A MITAD del streaming en
// cuanto la respuesta era larga de verdad, cortando el texto ya
// transmitido sin ningún error de la aplicación que registrar (el
// aborto ocurre dentro de la librería HTTP, no como una excepción de
// negocio). 120s da margen real para los mismos ~8000 tokens de
// max_tokens que ya usa el resto de la app, sin penalizar respuestas
// cortas (un timeout más alto nunca alarga una respuesta que ya
// terminó antes).
const TIMEOUT_ANTHROPIC_MS = 120_000
// CASO 3 de FINALIZAR ARCHIVO (más abajo) llama a Claude con
// stream:false — a diferencia del streaming normal, esa llamada no
// devuelve NADA hasta que termina de redactar el documento COMPLETO
// (hasta 8000 tokens: una planeación de varios días, un examen largo).
// Usar el mismo límite de "tiempo al primer byte" (25s) para una
// respuesta que necesita completarse entera antes de responder algo
// era la causa real de "Tardó demasiado en responder" en documentos
// grandes que en realidad iban bien, solo tardados — nunca colgados.
const TIMEOUT_ANTHROPIC_DOCUMENTO_MS = 55_000
// Mismo criterio para las dos llamadas externas que corren ANTES de
// llegar siquiera a Claude — la búsqueda RAG (OpenAI) y la sesión de
// contexto (Supabase). Ninguna de las dos tenía límite: si cualquiera
// se quedaba esperando, /api/chat entero nunca respondía nada, sin
// importar qué tan bien protegida estuviera la llamada principal a
// Claude más abajo.
const TIMEOUT_RAG_MS = 10_000
const TIMEOUT_SESION_MS = 10_000
const MENSAJE_CHAT_SIN_SESION = 'Inicia sesión para usar el asistente.'

class ErrorLimiteDeTiempo extends Error {}

async function conLimiteDeTiempo<T>(promesa: Promise<T>, ms: number, mensaje: string): Promise<T> {
  let temporizador!: ReturnType<typeof setTimeout>
  const limite = new Promise<never>((_, reject) => {
    temporizador = setTimeout(() => reject(new ErrorLimiteDeTiempo(mensaje)), ms)
  })
  try {
    return await Promise.race([promesa, limite])
  } finally {
    clearTimeout(temporizador)
  }
}

// DIAGNÓSTICO DE FALLAS DEL MODELO — la clasificación de errores del
// proveedor vive en lib/ia/erroresProveedor.ts (compartida con Nivel0);
// aquí solo se agregan los dos errores propios del pipeline de documentos.
// Nunca se expone al maestro — ver MENSAJE_ERROR_*.
// eslint-disable-next-line @typescript-eslint/no-explicit-any
function clasificarErrorIA(err: any): CategoriaErrorIA {
  // HerramientaNoDisponibleError (imagen/audio/video sin proveedor) es
  // un límite real y permanente: jamás es transitorio.
  if (err instanceof HerramientaNoDisponibleError) return 'configuracion'
  // ErrorHerramientaDocumento (conversión/subida/URL del pipeline de
  // documentos): falla transitoria de infraestructura, como 'proveedor'.
  if (err instanceof ErrorHerramientaDocumento) return 'proveedor'
  return clasificarErrorProveedor(err)
}

const debeReintentar = debeReintentarProveedor

// Reintenta SOLO cuando la falla es de una categoría transitoria (ver
// clasificarErrorIA/debeReintentar) — nunca contra créditos insuficientes
// ni problemas de configuración, que fallan garantizado otra vez y en el
// caso de créditos desperdician una llamada más. `etiqueta` identifica el
// sitio de la llamada en los logs (hay 3: conversación normal, CASO 3 de
// documento combinado, generación/subida del archivo). Con `señal`
// cancelada, la falla es la cancelación de la petición: nunca se reintenta
// ni se registra como falla del proveedor (ver lib/chat/cancelacionChat.ts).
// Es el ÚNICO control de reintentos de las llamadas a Claude de esta ruta:
// el SDK no reintenta por su cuenta (maxRetries: 0 en cada llamada), así
// que hay como máximo un reintento, tras la espera que pida el proveedor
// (Retry-After) dentro de un tope, e interrumpible por la cancelación.
const ESPERA_REINTENTO_DEFECTO_MS = 500
const ESPERA_REINTENTO_MAXIMA_MS = 10_000
async function conReintento<T>(fn: () => Promise<T>, etiqueta: string, señal?: AbortSignal): Promise<T> {
  try {
    return await fn()
  } catch (primerError) {
    if (señal?.aborted) throw new CancelacionChat(etiqueta)
    const categoria = clasificarErrorIA(primerError)
    const detalle = detalleErrorProveedor(primerError)
    console.error(`[IA:${etiqueta}] Falla (${lineaDetalleError({ ...detalle, categoria })}):`, primerError)
    if (!debeReintentar(primerError, categoria)) throw primerError
    const espera = detalle.esperaSugeridaMs ?? ESPERA_REINTENTO_DEFECTO_MS
    if (espera > ESPERA_REINTENTO_MAXIMA_MS) {
      console.error(`[IA:${etiqueta}] Sin reintento: la espera pedida (${espera}ms) excede el tope`)
      throw primerError
    }
    console.error(`[IA:${etiqueta}] Categoría transitoria (${categoria}) — reintentando una vez en ${espera}ms...`)
    if (!(await esperarCancelable(espera, señal))) throw new CancelacionChat(etiqueta)
    try {
      return await fn()
    } catch (segundoError) {
      if (señal?.aborted) throw new CancelacionChat(etiqueta)
      const categoria2 = clasificarErrorIA(segundoError)
      console.error(`[IA:${etiqueta}] Reintento también falló (categoría=${categoria2}):`, segundoError)
      throw segundoError
    }
  }
}

// Tarjeta de la hoja de evaluación (mismo protocolo [[DOCUMENTO_ARCHIVO]]
// para la primera aprobación y para una versión N+1). EVAL-1G:
// proyectoSeguimientoId viaja en la tarjeta para que "Subir foto ya
// contestada" (CapturaHoja.tsx) sepa a qué proyecto pertenece. Una hoja
// reemplazada por una versión posterior es solo de consulta (sin
// proyecto, sin captura) y lleva un aviso discreto.
function marcadorHoja(hoja: HojaAprobacion): string {
  const archivoHoja = { tipo: 'pdf', nombre: `hoja-evaluacion-${hoja.identificadorVisible}${hoja.reemplazada ? '-reemplazada' : ''}.pdf`, url: hoja.url, urlVer: hoja.urlVer, tipoDocumento: 'hoja_evaluacion' as const, ...(hoja.proyectoSeguimientoId ? { proyectoSeguimientoId: hoja.proyectoSeguimientoId } : {}) }
  return `[[DOCUMENTO_ARCHIVO:${Buffer.from(JSON.stringify(archivoHoja), 'utf-8').toString('base64')}]]`
}
function avisoHojaReemplazada(hoja: HojaAprobacion | null | undefined): string {
  return hoja?.reemplazada ? ` La hoja de evaluación ${hoja.identificadorVisible} de esta versión ya fue reemplazada; captura solo sobre la vigente.` : ''
}

// Turnos duraderos (lib/chat/turnosChat.ts): cada envío de texto es un turno
// con identidad persistente; su respuesta queda guardada en el servidor
// aunque el dispositivo se desconecte, y un turno terminado se recupera sin
// volver a llamar a la IA. El manejador de abajo no cambia.
export async function POST(req: NextRequest) {
  return conTurnoDuradero(req, (r) => atenderChat(r as NextRequest))
}

// Controlador del stream de /api/chat que tolera la cancelación: tras ella
// ya nadie lee, así que enqueue/close no envían ni lanzan — el
// post-proceso de una generación ya completa (escrituras incluidas)
// termina igual.
function controladorTolerante(c: ReadableStreamDefaultController<Uint8Array>, cancelacion: ControlCancelacion) {
  return {
    enqueue(bytes: Uint8Array) {
      if (cancelacion.cancelada) return
      try { c.enqueue(bytes) } catch { /* el cliente dejó de leer */ }
    },
    error(e: unknown) { c.error(e) },
    // Fin de una generación cancelada: su propio error, distinto de
    // RESPUESTA_INTERRUMPIDA (falla real) y de un cierre completo.
    terminarCancelado(e: CancelacionChat) { c.error(e) },
    close() {
      try { c.close() } catch { /* stream ya cancelado */ }
    },
  }
}

// Cancelación real (ver lib/chat/cancelacionChat.ts): fuera de un turno
// duradero, el abort del cliente detiene el trabajo de IA restante. Una
// CancelacionChat lanzada antes del stream termina aquí, sin mensaje de
// error ni respaldo.
async function atenderChat(req: NextRequest) {
  const cancelacion = crearControlCancelacion(enTurnoDuradero() ? null : req.signal)
  try {
    return await atenderChatCancelable(req, cancelacion)
  } catch (e) {
    if (!esCancelacionChat(e)) throw e
    cancelacion.observada(e.etapa)
    return respuestaCancelada()
  }
}

async function atenderChatCancelable(req: NextRequest, cancelacion: ControlCancelacion) {
  // Telemetría segura del ciclo de vida de la petición ("Error al
  // conectar con la IA" después de mostrar parte de la planeación) —
  // solo indicadores booleanos/duraciones/nombres de error, nunca
  // tokens, cookies, contenido de documentos ni datos de alumnos (ver
  // diagnóstico). inicioRequestMs vive en este scope y lo captura el
  // closure del ReadableStream de más abajo.
  const inicioRequestMs = Date.now()
  console.log('[STREAM][chat] chatRequestIniciado=true')
  const { mensaje: mensajeRecibido, historial, contexto, imagenBase64, imagenTipo, nombreArchivo, imagenesBase64, userId: userIdCliente, accessToken, zonaHoraria, finalizarArchivo, esEdicionDocumento, formatoEntrega, channel, turnId, voiceDebug, vozObservacion, conversacionId, fuentesReferidas, documentoReferente, referentesNormativos } = await req.json()
  // Mensaje que se atiende: el del docente o, al continuar una aclaración
  // sobre cuál documento, su instrucción original (resolución documental).
  let mensaje = mensajeRecibido

  // Cliente con la sesión real del docente (necesario para que
  // auth.uid() funcione dentro de las RPC del Motor de Contexto).
  // supabaseRAG (service role) se sigue usando solo para RAG y
  // procesos_activos, sin cambios.
  //
  // Identidad autoritativa resuelta EN EL SERVIDOR contra el propio
  // accessToken (mismo patrón ya sancionado de lib/server/authApi.ts
  // que usan los endpoints nuevos de C-005) — CAUSA RAÍZ real
  // confirmada ("CORRECCIÓN CRÍTICA C-005 — contexto real del
  // docente"): antes, supabaseUser se autenticaba con accessToken pero
  // userId se tomaba tal cual del cuerpo de la petición, resuelto en
  // el cliente con una llamada APARTE a supabase.auth.getUser()
  // (validación de red independiente de session.access_token — ver
  // lib/asistente/perfilDocente.ts). Si esa llamada del cliente fallaba
  // o se demoraba (blip de red, típico justo después de un refresh de
  // token), el cliente mandaba userId=null aunque accessToken siguiera
  // siendo válido, y toda la sesión de contexto (grupo activo,
  // calendario, alumnos) se perdía en el servidor sin ningún error
  // visible — el Chat IA respondía como si no tuviera acceso a nada.
  // Resolver aquí, contra el mismo accessToken que ya se usa para las
  // consultas, elimina esa dependencia innecesaria y evita confiar en
  // un userId no verificado que manda el cliente.
  //
  // AUTENTICACIÓN TEMPRANA (fail-closed): una sola validación por turno,
  // antes de extraer adjuntos, consultar datos, clasificar (Nivel0),
  // llamar a cualquier modelo o abrir el stream. Sin token, con token
  // inválido o si la validación no responde a tiempo: 401 JSON y nada más
  // (ya no existe un asistente anónimo).
  const autenticacion = await conLimiteDeTiempo(autenticarRequestApi(accessToken), TIMEOUT_SESION_MS, 'Tiempo de espera agotado validando la sesión').catch(
    () => ({ ok: false as const, status: 401 as const, mensaje: 'Tiempo de espera agotado validando la sesión' })
  )
  const supabaseUser = autenticacion.ok ? autenticacion.supabase : null
  const userId = autenticacion.ok ? autenticacion.user.id : null

  // Indicadores seguros de diagnóstico (nunca tokens, claves ni cookies
  // completas) — permite confirmar en los logs de producción, sin
  // exponer nada sensible, en qué punto se pierde el contexto si vuelve
  // a pasar (ver "DIAGNÓSTICO OBLIGATORIO" en la corrección crítica).
  console.log(
    `[AUTH][chat] accessTokenPresente=${!!accessToken} usuarioPresente=${autenticacion.ok} docenteIdPresente=${!!userId}${userIdCliente && userId && userIdCliente !== userId ? ' userIdClienteNoCoincide=true' : ''}`
  )

  // Sin sesión válida (sin token, expirado, inválido o sin respuesta de
  // auth.getUser()): nunca se responde como si se conociera al docente ni
  // se llega al modelo. El cliente muestra el campo `error`.
  if (!autenticacion.ok || !supabaseUser || !userId) {
    return NextResponse.json({ error: MENSAJE_CHAT_SIN_SESION }, { status: 401 })
  }

  // TELEMETRÍA TEMPORAL de latencia del modo voz (ver "Medir con
  // precisión el pipeline de voz antes de optimizar" — no cambia
  // NINGÚN comportamiento, solo mide). Bandera de diagnóstico explícita
  // (voiceDebug, la misma que ya usa ?voiceDebug=1 en el cliente):
  // apagada en uso normal, nunca corre este console.log de más. Nunca
  // registra API keys, tokens, ni contenido de mensajes/documentos —
  // solo nombres de etapa y milisegundos.
  const telemetriaVozActiva = channel === 'voice' && voiceDebug === true
  // Intervención de voz (lib/asistente/aceptacionVoz.ts): aceptación,
  // sustitución, recuperación y descartes previos, solo valores acotados.
  if (channel === 'voice') console.log(`[VOZ_INTERVENCION] ${textoObservacionVoz(vozObservacion, turnId)}`)
  const marcasServidor: Record<string, number> = {}
  // Telemetría de uso de IA (lib/asistente/telemetriaUso.ts): tokens, caché,
  // costo y tiempos por etapa, sin contenido; se guarda DESPUÉS de la
  // respuesta y un fallo nunca afecta al docente.
  const identidadTurno = identidadDelTurno()
  const telemetriaUso = new TelemetriaTurno({ requestId: identidadTurno?.requestId ?? `srv-${randomUUID()}`, ejecucion: identidadTurno?.ejecucionId ?? randomUUID(), turnoId: identidadTurno?.turnoId ?? null, docenteId: userId, canal: channel === 'voice' ? 'voz' : 'texto' }, inicioRequestMs)
  // Fuera del alcance de una solicitud de Next (pruebas que llaman a la ruta
  // directamente) after no existe: entonces no se registra telemetría.
  try { after(() => enviarTelemetria(supabaseRAG, telemetriaUso)) } catch { /* sin alcance de solicitud */ }
  function marcarTelemetria(etapa: string) {
    telemetriaUso.marcar(etapa)
    if (!telemetriaVozActiva) return
    const ahora = Date.now()
    const previas = Object.values(marcasServidor)
    const anterior = previas.length > 0 ? Math.max(...previas) : null
    marcasServidor[etapa] = ahora
    console.log(`[VOZ-TELEMETRIA][${turnId || 'sin-turnId'}] ${etapa} · +${anterior !== null ? ahora - anterior : 0}ms`)
  }
  marcarTelemetria('chat:request_received')

  // [IMAGEN][API] — log temporal de auditoría del pipeline de imágenes
  // (ver "Revisar pipeline completo de imágenes del Chat IA"): confirma
  // que lo que salió del cliente de verdad llegó aquí, con tamaño real
  // en KB para detectar payloads truncados o vacíos silenciosamente.
  if (imagenBase64 || (Array.isArray(imagenesBase64) && imagenesBase64.length > 0)) {
    if (imagenBase64) {
      console.log(`[IMAGEN][API] imagen recibida — tipo=${imagenTipo || 'desconocido'} tamañoBase64=${Math.round((imagenBase64.length * 3) / 4 / 1024)}KB extension=${nombreArchivo ? nombreArchivo.split('.').pop() : '(sin nombre)'}`)
    }
    if (Array.isArray(imagenesBase64) && imagenesBase64.length > 0) {
      console.log(
        `[IMAGEN][API] ${imagenesBase64.length} imágenes recibidas — ${imagenesBase64.map((img: { tipo?: string; base64?: string }, i: number) => `#${i + 1}:${img.tipo || '?'}(${Math.round(((img.base64?.length || 0) * 3) / 4 / 1024)}KB)`).join(', ')}`
      )
    }
  }

  // Varias fotos en un mismo mensaje (ver "Implementar soporte
  // completo para múltiples fotografías") — arreglo de {base64, tipo},
  // siempre imágenes (el cliente solo llena esto desde el flujo de
  // varias fotos, nunca junto con imagenBase64/imagenTipo). Validación
  // mínima de forma: nunca se confía a ciegas en un payload del
  // cliente para construir bloques de contenido hacia Claude.
  // Tope defensivo del lado del servidor (20) independiente del límite
  // que ya aplica el cliente (MAXIMO_IMAGENES_POR_MENSAJE en
  // lib/asistente/comprimirImagen.ts) — nunca se confía únicamente en
  // una validación hecha en el navegador.
  const imagenesValidas: { base64: string; tipo: string }[] = Array.isArray(imagenesBase64)
    ? imagenesBase64
        .filter((img: unknown): img is { base64: string; tipo: string } => {
          if (typeof img !== 'object' || img === null) return false
          const { base64, tipo } = img as Record<string, unknown>
          return typeof base64 === 'string' && typeof tipo === 'string' && tipo.startsWith('image/')
        })
        .slice(0, 20)
    : []

  // Adjunto de documento (Word/Excel/PowerPoint) del menú de adjuntos
  // del Chat IA — RFC-CHAT-ADJUNTOS-003. Claude no puede leer estos
  // formatos directamente (a diferencia de imagen/PDF, que sí se le
  // pasan como bloque nativo más abajo), así que el texto se extrae
  // aquí, ANTES de construir el mensaje para Claude, y se agrega como
  // contexto de texto plano. Si la extracción falla (archivo dañado o
  // protegido), se responde de inmediato con un error claro — nunca se
  // sigue adelante fingiendo que no había adjunto.
  const tipoDocumentoAdjunto = clasificarTipoDocumento(imagenTipo)
  let mensajeConDocumento: string = mensaje
  if (tipoDocumentoAdjunto && tipoDocumentoAdjunto !== 'pdf' && imagenBase64) {
    try {
      const buffer = Buffer.from(imagenBase64, 'base64')
      let texto = await extraerTextoDocumento(buffer, tipoDocumentoAdjunto)
      if (!texto.trim()) {
        return NextResponse.json({ error: `No encontré texto legible en "${nombreArchivo || 'el archivo'}". Verifica que no esté vacío o sea solo imágenes escaneadas.` }, { status: 502 })
      }
      let truncado = false
      if (texto.length > LIMITE_CARACTERES_DOCUMENTO) {
        texto = texto.slice(0, LIMITE_CARACTERES_DOCUMENTO)
        truncado = true
      }
      mensajeConDocumento = `${mensaje}\n\n[Contenido del archivo adjunto "${nombreArchivo || 'documento'}"${truncado ? ' — se muestran solo los primeros caracteres, el archivo es más largo' : ''}]\n${texto}`
    } catch (err) {
      console.error('[CHAT:adjunto-documento] Falló la extracción de texto:', err)
      return NextResponse.json({ error: `No pude leer "${nombreArchivo || 'el archivo adjunto'}". Verifica que no esté dañado o protegido con contraseña.` }, { status: 502 })
    }
  }

  // Turnos previos reales de la conversación (ver MotorTextoClaude.
  // establecerHistorial) — sin esto Claude solo ve el mensaje suelto de
  // ahora mismo y "olvida" de qué se habló un turno antes.
  const historialMensajes: { role: 'user' | 'assistant'; content: string }[] = Array.isArray(historial)
    ? historial.filter((h: unknown): h is { role: 'user' | 'assistant'; content: string } =>
        typeof h === 'object' && h !== null &&
        typeof (h as { content?: unknown }).content === 'string' &&
        ((h as { role?: unknown }).role === 'user' || (h as { role?: unknown }).role === 'assistant')
      )
    : []

  // CONVERSACIÓN REMOTA (LISTA-P5, etapa 1) — la fila canónica de
  // conversaciones_chat que el cliente crea con RLS (ver
  // asegurarConversacionRemota en lib/asistente/persistencia.ts). Nunca
  // se crea aquí ni se acepta un grupo del cliente: solo se lee con la
  // sesión del docente (RLS decide si es suya) y, si su grupo aún no está
  // fijado, se pide a fijar_grupo_conversacion, que lo fija una sola vez
  // y nunca lo cambia. Perezosa y memoizada: solo la usan los flujos que
  // la necesitan. null = sin conversación autorizada (legacy, ajena,
  // inexistente o error); grupoId null = conversación sin grupo fijado.
  const conversacionIdSolicitada = typeof conversacionId === 'string' && UUID_CONVERSACION.test(conversacionId) ? conversacionId.toLowerCase() : null
  // Vínculo conversación → grupo, leído UNA vez por turno y de solo
  // lectura (lib/vinculoConversacion.ts): lo usan la sesión (grupo
  // efectivo de todas las herramientas) y Lista Oficial, sin releerlo.
  const vinculoConversacionPromise: Promise<VinculoConversacion> = supabaseUser
    ? leerVinculoConversacion(supabaseUser, conversacionIdSolicitada)
    : Promise.resolve({ estado: 'sin_conversacion' })
  let conversacionAutorizadaPromise: Promise<{ id: string; grupoId: string | null } | null> | null = null
  // Propietario de las presentaciones del turno (MPI): el docente y SU
  // conversación (texto o voz), leída con su sesión. Sin conversación propia,
  // no se emiten presentaciones (no podrían reconstruirse).
  const propietarioDePresentaciones = async (docenteId: string): Promise<PropietarioPresentacion | null> => {
    if (!conversacionIdSolicitada) return null
    const vinculo = await vinculoConversacionPromise
    return vinculo.estado === 'con_grupo' || vinculo.estado === 'sin_grupo' || vinculo.estado === 'antigua' ? { docenteId, conversacionId: vinculo.id } : null
  }
  const obtenerConversacionAutorizada = () => {
    if (!conversacionAutorizadaPromise) {
      conversacionAutorizadaPromise = (async () => {
        if (!conversacionIdSolicitada || !supabaseUser) return null
        const vinculo = await vinculoConversacionPromise
        if (vinculo.estado === 'con_grupo') return { id: vinculo.id, grupoId: vinculo.grupoId }
        // Antigua (anterior a los snapshots de grupo: no se le fija),
        // ajena, inexistente o error: sin conversación autorizada.
        if (vinculo.estado !== 'sin_grupo') return null
        // Sin grupo fijado: Lista Oficial pide fijarlo (mismo flujo de siempre).
        const { error: errorRpc } = await supabaseUser.rpc('fijar_grupo_conversacion', { p_conversacion_id: conversacionIdSolicitada })
        if (errorRpc) return { id: vinculo.id, grupoId: null }
        const { data, error } = await supabaseUser
          .from('conversaciones_chat')
          .select('id, grupo_id')
          .eq('id', conversacionIdSolicitada)
          .maybeSingle()
        if (error || !data) return null
        return { id: data.id as string, grupoId: (data.grupo_id as string | null) ?? null }
      })().catch(() => null)
    }
    return conversacionAutorizadaPromise
  }


  // FINALIZAR ARCHIVO — cuando el maestro pide el documento activo en un
  // formato real (Word/PDF/PowerPoint/Excel), se genera y sube el
  // archivo directo, SIN pasar por Claude: es una acción mecánica (el
  // contenido ya se acordó en la conversación), no una decisión que el
  // modelo deba tomar. Así se garantiza que la herramienta SIEMPRE se
  // ejecute — nunca depende de que una llamada al modelo grande decida
  // responder con texto en vez de generar el archivo (la falla real que
  // se venía reportando), ni de que la API de Anthropic esté disponible.
  //
  // Dos caminos llegan aquí:
  // 1. El cliente ya detectó la intención (ver detectarHerramientaDocumento
  //    en lib/asistente/documentos.ts) y manda el texto del documento
  //    activo directo — ver `finalizarArchivo` en el cuerpo.
  // 2. Red de seguridad: el cliente NO mandó finalizarArchivo (por
  //    ejemplo, perdió el rastro del documento activo tras recargar la
  //    página — documentoActivo vive solo en memoria del navegador), pero
  //    el mensaje de todos modos nombra un formato real Y el historial
  //    real de la conversación trae un documento recuperable. Nunca debe
  //    depender solo de la memoria del cliente.
  // Formato real que el maestro pidió (o null si no pidió ninguno) —
  // calculado una sola vez aquí porque lo necesitan TANTO el camino
  // rápido de abajo (documento recuperable) COMO el CASO 3 más adelante
  // (nada que recuperar, Claude tiene que redactarlo primero).
  //
  // esEdicionDocumento=true (ver enviarComoEdicion en AsistenteService.ts)
  // — CAUSA RAÍZ real confirmada con logs de producción (tipo=imagen,
  // fuenteContenido=historial, 502 "Herramienta solicitada... falta
  // proveedor" en solicitudes que el maestro nunca pidió como imagen):
  // cuando el maestro edita un documento activo ("hay errores en el
  // orden alfabético", cualquier instrucción que no nombre un formato),
  // el `mensaje` que llega aquí NO es su texto suelto — es el prompt
  // envuelto por construirPromptEdicion(), que incluye instrucciones
  // fijas para Claude sobre cómo tratar íconos/ilustraciones dentro del
  // documento. Ese texto de plantilla (ajeno al maestro) coincidía con
  // el patrón de detección de "imagen" (PATRONES_FORMATO en
  // lib/asistente/documentos.ts), así que la red de seguridad de abajo
  // (pensada solo para mensajes sueltos reales del maestro, ver
  // comentario "2." arriba) reclasificaba CUALQUIER edición como una
  // solicitud de imagen. Una edición nunca debe pasar por
  // detectarHerramientaDocumento — de por sí ya sabemos que no es un
  // pedido de archivo, es exactamente lo contrario (seguir editando el
  // mismo documento).
  //
  // Edición que además pide el archivo (formatoEntrega, ver
  // enviarComoEdicion): el formato llega explícito del cliente y solo se
  // acepta si está en FORMATOS_ENTREGA — nunca se detecta dentro del
  // prompt de edición. Esa edición va directo al CASO 3 (el modelo aplica
  // el cambio sobre el texto real y con su resultado se genera el archivo).
  // El documento activo a convertir llega del navegador: más allá del
  // límite no se convierte ni se redacta nada en su lugar.
  if (finalizarArchivoExcedeLimite(finalizarArchivo)) {
    console.log(`[PIPELINE] finalizarArchivo rechazado — documentoTexto supera ${LIMITE_CARACTERES_DOCUMENTO} caracteres`)
    return respuestaTexto(MENSAJE_DOCUMENTO_DEMASIADO_LARGO)
  }
  // Documento activo como REFERENTE (lib/chat/referenteDocumento.ts): el
  // mensaje llega tal cual y Nivel0 decide si se edita, se entrega o se
  // conversa. Solo fuera de una edición explícita o de una entrega de
  // archivo identificada por la interfaz (finalizarArchivo/formatoEntrega).
  // Referente del turno; una solicitud sobre una versión histórica puede
  // redirigirlo (después de Nivel0) a esa versión canónica, revalidada.
  let referente = !esEdicionDocumento && !finalizarArchivo && !formatoEntrega ? leerReferente(documentoReferente) : null
  // Con referente, ningún detector de palabras decide un archivo («documento»,
  // «Word»…): lo decide Nivel0 (regla 24) después de clasificar.
  const tipoHerramientaSolicitado = referente ? null : tipoArchivoSolicitado({ mensaje: mensaje || '', esEdicionDocumento: Boolean(esEdicionDocumento), formatoEntrega, finalizarArchivo })

  // Conversación eliminada (etapa 3B-1): nunca se continúa, ni se llama
  // al modelo. El vínculo ya se pidió arriba en paralelo.
  if (conversacionIdSolicitada && (await vinculoConversacionPromise).estado === 'eliminada') {
    return respuestaTexto(MENSAJE_CONVERSACION_ELIMINADA)
  }

  // Conversación propia validada (RLS), para la referencia contextual de
  // las planeaciones consultadas (conversaciones_chat.planeacion_activa).
  const conversacionPropia = async (): Promise<string | null> => {
    const v = await vinculoConversacionPromise
    return v.estado === 'con_grupo' || v.estado === 'sin_grupo' || v.estado === 'antigua' ? v.id : null
  }

  // Un referente que no trae un documento (la TARJETA de un archivo que un
  // cliente adoptó como documento activo) se resuelve a su documento canónico
  // con evidencia del servidor; sin uno verificable, el turno sigue sin
  // documento activo (lib/chat/referenteDocumento.ts → documentoRepresentado).
  if (referente && supabaseUser && conversacionIdSolicitada && !esDocumentoFormal(referente.texto)) {
    const conversacion = await conversacionPropia()
    const representado = conversacion ? await documentoRepresentado(supabaseUser, conversacion, referente.id) : null
    if (representado?.tipo === 'canonico') {
      console.log(`[REFERENTE] tarjeta de archivo como referente: se usa su documento canónico (via=${representado.via})`)
      referente = representado.referente
    } else if (representado?.tipo === 'sin_documento') {
      console.log('[REFERENTE] tarjeta de archivo como referente sin documento canónico verificable: el turno sigue sin documento activo')
      referente = null
    }
  }

  // Validación del referente contra su copia canónica (mensajes_chat, con
  // RLS), en paralelo.
  // Fuentes del acervo de la fila canónica del referente (misma lectura).
  const fuentesDelReferente: FuenteConEvidencia[] = []
  // Residuales persistidos del documento vigente (misma lectura de validarReferente).
  const residualesDelReferente: Residual[] = []
  // Todas sus fuentes confirmadas y su estado de calidad (anexo de sus archivos).
  const procedenciaDelReferente: { identidad?: IdentidadAcademica | null; fuentes: FuenteConfirmada[]; calidad: CalidadEntrega | null; documento?: string | null; planeacionVersion?: { presente: boolean; valor: unknown }; nodo?: NodoDocumental } = { fuentes: [], calidad: null }
  let estadoReferentePromise = referente && supabaseUser
    ? (async () => validarReferente(supabaseUser, conversacionIdSolicitada, conversacionIdSolicitada ? await conversacionPropia() : null, referente, fuentesDelReferente, residualesDelReferente, procedenciaDelReferente))()
    : Promise.resolve(null)
  // IDENTIDAD ACADÉMICA del referente (una resolución por turno): la canónica
  // guardada (copia del turno del servidor, leída por validarReferente); si no
  // existe (histórico), solo evidencia verificable — lo que el docente pidió en
  // su linaje o lo que el encabezado declara explícitamente —, nunca el grupo
  // actual. null si el referente no es válido o el linaje no se pudo leer.
  let identidadReferentePromise: Promise<IdentidadAcademica | null> | null = null
  // Identidad académica del documento que produce ESTE turno (si lo produce).
  let identidadAcademicaDelTurno: IdentidadAcademica | null = null
  const identidadDelReferente = (): Promise<IdentidadAcademica | null> => identidadReferentePromise ??= (async () => {
    if (!referente || !supabaseUser || (await estadoReferentePromise) !== 'valido') return null
    if (procedenciaDelReferente.identidad) return procedenciaDelReferente.identidad
    const linaje = await destinoDelLinaje(supabaseUser, await conversacionPropia(), { id: referente.id })
    if (linaje.estado === 'falla') return null
    return identidadHistorica(linaje.estado === 'leido' ? linaje.destino : null, referente.texto)
  })()
  // IDENTIDAD DE PLANEACIÓN del referente (una por referente y turno), sobre su
  // fila canónica ya validada: el vínculo de la 0007 o la igualdad exacta
  // histórica y, si el documento no tiene identidad propia, su LINAJE
  // (versionDe) hasta la versión guardada de la que deriva
  // (lib/planeacion/identidadDocumentoPlaneacion.ts). Solo lecturas con RLS;
  // empieza en paralelo con Nivel0. null: sin referente válido.
  let identidadDelActivoMemo: { id: string; valor: Promise<IdentidadPlaneacionReferente | null> } | null = null
  const identidadDelActivo = (): Promise<IdentidadPlaneacionReferente | null> => {
    const r = referente
    if (!r || !supabaseUser || !userId) return Promise.resolve(null)
    if (identidadDelActivoMemo?.id === r.id) return identidadDelActivoMemo.valor
    const valor = (async () => {
      if ((await estadoReferentePromise) !== 'valido') return null
      const conversacion = await conversacionPropia()
      const grupoActivoId = sesion?.grupo_activo_id ?? null
      const directa = await resolverPlaneacionDelReferente(supabaseUser, { docenteId: userId, grupoActivoId, conversacionId: conversacion, documento: procedenciaDelReferente.documento ?? null, vinculo: procedenciaDelReferente.planeacionVersion ?? null })
      if (directa.estado !== 'sin_identidad' || !conversacion || !procedenciaDelReferente.nodo) return directa
      return resolverLinajeDelReferente(supabaseUser, { docenteId: userId, grupoActivoId, conversacionId: conversacion, inicio: procedenciaDelReferente.nodo, leerNodo: lectorDeNodos(supabaseUser, conversacion) })
    })().catch(() => ({ estado: 'no_verificable' as const }))
    identidadDelActivoMemo = { id: r.id, valor }
    return valor
  }
  // Edición del referente decidida por Nivel0: id del documento del que la
  // respuesta es versión ([[VERSION_DE]] al terminar bien).
  let edicionDelReferente: string | null = null
  // El referente del turno es una respuesta anterior elegida por Nivel0 (regla 34).
  let referentePorRespuesta = false
  // Ampliación por anexo (planDeAnexo + solicitudDeAnexo): el generador
  // escribe solo lo nuevo y el servidor ensambla el documento completo.
  let anexoDelTurno: { plan: PlanAnexo; cantidad: number } | null = null
  // Edición PARCIAL por parches (lib/chat/edicionParcial.ts): plan del turno.
  let parcialDelTurno: PlanEdicion | null = null
  // Modificaciones EXPLÍCITAS del docente de este turno (valores de su mensaje).
  let modificacionesDelTurno: ModificacionDocente[] = []
  // Documento base de un anexo combinado con modificaciones explícitas.
  let documentoBaseDelTurno: string | null = null
  // Valores explícitos con destino descriptivo: se verifican en el resultado.
  let valoresPorVerificar: ValorPorVerificar[] = []
  // El pedido necesita contenido HISTÓRICO: lo detectan los mismos detectores
  // deterministas del cliente (detectarSolicitudVersion: «la versión
  // anterior», «como estaba», «deshaz el cambio»; referenciaDocumento →
  // 'otro': «el primer examen») o lo marca Nivel0 (referencia_version_anterior).
  // La generación conserva entonces el historial completo, como siempre. Solo
  // una referencia explícita a una VERSIÓN (no un «ayer» o «el lunes», que
  // pueden ser parte del pedido) impide reconstruir zonas (abajo).
  let versionAnteriorDelTurno = detectarSolicitudVersion(String(mensaje ?? '')) !== null
  let conservarVersionesDelTurno = versionAnteriorDelTurno || referenciaDocumento(String(mensaje ?? '')) === 'otro'
  // Vínculo del resultado con el referente, para guardarlo con el mensaje en
  // un turno duradero: solo con un referente válido (con copia canónica que
  // completar_turno_chat pueda comprobar); el cliente sigue reconciliando.
  let estadoReferenteDecidido: Awaited<typeof estadoReferentePromise> = null
  // RESPUESTAS ANTERIORES del asistente como referente (regla 34 de Nivel0):
  // sin documento activo, las más recientes de la conversación propia, con su
  // texto canónico del servidor (turnos_chat), en paralelo. Nivel0 solo recibe
  // su descriptor y decide si el docente pide alguna como archivo.
  const respuestasAnterioresPromise = !referente && supabaseUser && conversacionIdSolicitada && !esEdicionDocumento && !finalizarArchivo && !formatoEntrega
    ? (async () => respuestasAnterioresCanonicas(supabaseUser, await conversacionPropia(), MAX_RESPUESTAS_REFERENTE))()
    : Promise.resolve([] as Awaited<ReturnType<typeof respuestasAnterioresCanonicas>>)
  const vincularResultado = (vinculo: VinculoDocumental) => {
    if (estadoReferenteDecidido === 'valido') diferirVinculoAlTurno(typeof conversacionId === 'string' ? conversacionId : null, vinculo)
  }
  // ARCHIVO DE UNA VERSIÓN de planeación (Word o PDF; original, generado o
  // reutilizado): una representación de su documento canónico, nunca un
  // documento propio. Si el referente válido del turno ES esa versión (su
  // identidad canónica, o la versión mostrada que el servidor ya cotejó), el
  // archivo se declara derivado de él con el contrato de siempre
  // (documentoOrigenId + [[DERIVADO_DE]]) y el documento activo no cambia. Si no
  // lo es (pedida por nombre, otra versión, sin documento activo), no se asocia.
  // Varios formatos (regla 32): los archivos de la MISMA versión, en una sola
  // respuesta; «extra», lo que el mismo mensaje pidió además (o no se hizo).
  const respuestaArchivoDeVersion = async (resultado: Awaited<ReturnType<typeof obtenerArchivoDeVersion>> | Awaited<ReturnType<typeof obtenerArchivoDeVersion>>[], versionId: string, mostradaEnReferente = false, extra = ''): Promise<Response> => {
    const archivos = Array.isArray(resultado) ? resultado : [resultado]
    let derivado = ''
    if (referente && archivos.some((a) => a.tipo === 'archivo')) {
      const estado = await estadoReferentePromise
      const identidad = estado === 'valido' && !mostradaEnReferente ? await identidadDelActivo() : null
      if (estado === 'valido' && (mostradaEnReferente || (resueltaComoPlaneacion(identidad) && identidad.versionId === versionId))) {
        estadoReferenteDecidido = estado
        vincularResultado({ documentoOrigenId: referente.id })
        derivado = marcadorDerivadoDe(referente.id)
      }
    }
    console.log(`[ARCHIVO_VERSION] representación de la versión: ${derivado ? 'derivada del documento activo' : 'sin asociar al documento activo'}`)
    return respuestaTexto(`${respuestaArchivosVersion(archivos)}${extra ? `\n\n${extra}` : ''}\n${MARCADOR_DOCUMENTO_RECUPERADO}${derivado}`)
  }

  // Planeación GUARDADA mostrada en esta conversación (Hito 2): su texto
  // puede llegar como documento activo. Pedir solo su Word/PDF entrega el
  // ORIGINAL de esa versión (nunca se regenera); pedir un cambio —aunque
  // venga con un formato— es un ajuste sobre la versión del servidor.
  const formatoOriginal = tipoHerramientaSolicitado === 'word' || tipoHerramientaSolicitado === 'pdf' ? tipoHerramientaSolicitado : null
  // Una consulta de planeaciones que el cliente envió como edición de la
  // planeación consultada (p. ej. un cliente anterior): se atiende como
  // consulta, sin editar ni pasar por el clasificador.
  let consultaDesdeEdicion: string | null = null
  // Pregunta sobre la planeación guardada abierta: se responde sobre el texto
  // canónico de la versión consultada, nunca como edición ni ajuste.
  let preguntaSobreVersion: { pregunta: string; numero: number; contenido: string | null } | null = null
  // Modificar la planeación consultada desde su documento activo (Hito 2,
  // etapa 3a): ajuste sobre su versión vigente, resuelto más abajo.
  let ajusteDesdeEdicion: { planeacionId: string; instruccion: string } | null = null
  // Hito 2, etapa 3c — solicitud compuesta ("cámbiale la sesión 2 y dámela
  // en Word"): prevalece el cambio. El formato queda como metadata del
  // ajuste y en este turno NO se genera ningún archivo (ni del texto del
  // cliente ni del borrador): primero se aprueba el ajuste.
  let formatoDelAjuste: FormatoAjuste | null = null
  // Seguir corrigiendo un borrador de AJUSTE (documento activo o, con un
  // formato, el del historial): ajuste determinista con el último borrador
  // confiable como referencia (identidad por metadata del servidor).
  let continuacionAjuste: { previo: string; origen: AjusteRegistrado; instruccion: string } | null = null
  // Aviso del ciclo de vida para el borrador de este turno (p. ej. el
  // documento activo era un borrador ya publicado): va en avisoBase.
  let avisoCicloAjuste: string | null = null
  // Orden inequívoca de aprobar enviada como edición del documento activo:
  // es la orden, no una edición (ver ordenAprobarDesdeEdicion). Sin IA.
  // Ciclo de vida de un borrador de AJUSTE de una planeación guardada (Hito 2):
  // identidad por la metadata del servidor (planeacion_activa) y la versión
  // canónica vigente. Un solo ejecutor para la vía anterior (edición enviada
  // por el cliente) y para la decisión de Nivel0 sobre el referente.
  type CicloDeAjuste = { tipo: 'respuesta'; texto: string } | { tipo: 'publicado'; planeacionId: string; instruccion: string; aviso: string | null } | { tipo: 'continuar'; continuacion: { previo: string; origen: AjusteRegistrado; instruccion: string } } | { tipo: 'nada' }
  const cicloDeAjusteDesde = async (previoAjuste: string, instruccion: string, pideCambio: boolean, formato: FormatoAjuste | null): Promise<CicloDeAjuste> => {
    const conversacion = await conversacionPropia()
    const { data: conv } = conversacion ? await supabaseUser!.from('conversaciones_chat').select('planeacion_activa').eq('id', conversacion).maybeSingle() : { data: null }
    const origen = ajustePublicable(previoAjuste, (conv as { planeacion_activa?: unknown } | null)?.planeacion_activa ?? null)
    if (!origen) return { tipo: 'respuesta', texto: MENSAJE_AJUSTE_SIN_IDENTIDAD }
    // La versión canónica prevalece sobre el borrador local: uno ya
    // publicado no se continúa (el cambio parte de la versión vigente) y
    // uno pendiente con la base obsoleta se informa, sin combinar ni
    // descartar sus cambios.
    const ciclo = await cicloDelAjuste(supabaseUser!, userId!, origen)
    console.log(`[PLANEACION_AJUSTE] borrador previo: ${ciclo.estado}${ciclo.estado === 'sin_planeacion' ? '' : ` (base ${origen.versionBase}, vigente ${ciclo.vigente})`}`)
    if (ciclo.estado === 'sin_planeacion') return { tipo: 'respuesta', texto: MENSAJE_AJUSTE_SIN_IDENTIDAD }
    if (ciclo.estado === 'obsoleto') return { tipo: 'respuesta', texto: mensajeAjusteObsoleto(ciclo.nombre, origen.versionBase, ciclo.vigente) }
    // Publicado: pedir un cambio es un ajuste nuevo sobre la versión vigente;
    // pedir solo el archivo lo atiende la planeación consultada (su original).
    if (ciclo.estado === 'publicado') return pideCambio ? { tipo: 'publicado', planeacionId: origen.planeacionId, instruccion, aviso: avisoAjustePublicado(ciclo.numero, ciclo.vigente) } : { tipo: 'nada' }
    if (!pideCambio) {
      // Solo pidió el archivo de un ajuste aún no aprobado: se anota el formato.
      if (formato) await anotarFormatoDelAjuste(supabaseUser!, conversacion, origen.huella, formato)
      return { tipo: 'respuesta', texto: `Este ajuste todavía no está guardado. Revísalo y, si está bien, dime «apruébala» para guardarlo como versión ${origen.versionBase + 1}${formato ? `; tomé nota de que lo quieres en ${formato === 'word' ? 'Word' : 'PDF'}` : ''}.` }
    }
    return { tipo: 'continuar', continuacion: { previo: previoAjuste, origen, instruccion } }
  }
  const ordenAprobarEnEdicion = !!esEdicionDocumento && ordenAprobarDesdeEdicion(String(mensaje ?? ''), historialMensajes)
  if (!ordenAprobarEnEdicion && supabaseUser && userId && (esEdicionDocumento || formatoOriginal)) {
    const instruccionCompuesta = esEdicionDocumento ? instruccionDeEdicion(String(mensaje ?? '')) ?? '' : String(mensaje ?? '')
    const previoAjuste = esEdicionDocumento
      ? documentoDeEdicion(String(mensaje ?? ''))
      : [typeof finalizarArchivo?.documentoTexto === 'string' ? finalizarArchivo.documentoTexto : null, [...historialMensajes].reverse().find((h) => h.role === 'assistant' && h.content.includes('📎 RESUMEN PARA GUARDAR'))?.content ?? null]
          .find((t) => !!t && new RegExp(`^${ETIQUETA_AJUSTE}:`, 'mi').test(t)) ?? null
    const pideCambio = pideModificar(sinPeticionDeFormato(instruccionCompuesta)) || (esEdicionDocumento && !soloPideFormato(instruccionCompuesta))
    if (previoAjuste && new RegExp(`^${ETIQUETA_AJUSTE}:`, 'mi').test(previoAjuste) && (pideCambio || soloPideFormato(instruccionCompuesta))) {
      const ciclo = await cicloDeAjusteDesde(previoAjuste, sinPeticionDeFormato(instruccionCompuesta) || instruccionCompuesta, pideCambio, formatoOriginal)
      if (ciclo.tipo === 'respuesta') return respuestaTexto(ciclo.texto)
      if (ciclo.tipo === 'publicado') { ajusteDesdeEdicion = { planeacionId: ciclo.planeacionId, instruccion: ciclo.instruccion }; formatoDelAjuste = formatoOriginal; avisoCicloAjuste = ciclo.aviso }
      if (ciclo.tipo === 'continuar') { continuacionAjuste = ciclo.continuacion; formatoDelAjuste = formatoOriginal }
    }
  }
  if (!ordenAprobarEnEdicion && !continuacionAjuste && !ajusteDesdeEdicion && supabaseUser && userId && (esEdicionDocumento || formatoOriginal)) {
    const textoDocumento = typeof finalizarArchivo?.documentoTexto === 'string' ? `${String(mensaje ?? '')}\n${finalizarArchivo.documentoTexto}` : String(mensaje ?? '')
    const consultada = await versionConsultada(supabaseUser, await conversacionPropia())
    if (consultada && contieneContenidoConsultado(textoDocumento, consultada)) {
      const instruccion = esEdicionDocumento ? instruccionDeEdicion(String(mensaje ?? '')) ?? '' : String(mensaje ?? '')
      // Edición de una planeación guardada confirmada por el servidor: manda
      // el contexto, no la lista de verbos (decidirEdicionGuardada). Nunca cae
      // en la edición convencional del texto del cliente.
      const decision = esEdicionDocumento
        ? decidirEdicionGuardada(sinPeticionDeFormato(instruccion), { hoy: fechaISOHoy(zonaHoraria), soloArchivo: soloPideFormato(instruccion) })
        : formatoOriginal && pideModificar(sinPeticionDeFormato(instruccion)) ? 'ajuste' : 'archivo'
      console.log(`[PLANEACION_CONSULTA] edición sobre la versión ${consultada.numero}: ${decision}`)
      if (decision === 'ajuste') {
        ajusteDesdeEdicion = { planeacionId: consultada.planeacion_id, instruccion: sinPeticionDeFormato(instruccion) || instruccion }
        formatoDelAjuste = formatoOriginal
      } else if (decision === 'consulta' && !formatoOriginal) {
        consultaDesdeEdicion = instruccion
        preguntaSobreVersion = { pregunta: instruccion, numero: consultada.numero, contenido: consultada.contenido }
      }
      else if (decision === 'negativa') return respuestaTexto('De acuerdo, la planeación queda como está.')
      else if (decision === 'nuevo') return respuestaTexto('Tienes abierta una planeación guardada. Si quieres un documento nuevo, pídemelo como algo nuevo (por ejemplo: «Haz una planeación nueva de…»); si es un cambio para esta planeación, dime qué cambiar.')
      else if (decision === 'otro_tema' || (decision === 'archivo' && !formatoOriginal)) return respuestaTexto('No me queda claro si es un cambio para la planeación que tienes abierta. Si quieres modificarla, dime qué cambiar (por ejemplo: «Haz más dinámica la sesión 2»).')
      if (formatoOriginal && !ajusteDesdeEdicion) {
        // Word/PDF de ESTA versión (etapa 4): su original si existe; si no,
        // se genera una sola vez desde su snapshot canónico. Sin IA.
        const archivo = await obtenerArchivoDeVersion(dependenciasArchivoVersion(supabaseRAG), { sb: supabaseUser, docenteId: userId, versionId: consultada.id, formato: formatoOriginal, zonaHoraria: zonaHoraria ?? null })
        console.log(`[PLANEACION_CONSULTA] ${formatoOriginal} de la versión ${consultada.numero}: ${archivo.tipo}${archivo.tipo === 'archivo' ? (archivo.generado ? ' (generado)' : ' (original)') : ''} — sin IA`)
        return respuestaArchivoDeVersion(archivo, consultada.id)
      }
    }
  }

  // Solicitud compuesta sin documento activo, sobre una planeación GUARDADA
  // (la nombra o es la mostrada aquí, y no hay un borrador nuevo en curso):
  // no se convierte ni se genera archivo; el referente se resuelve abajo,
  // antes del clasificador, como cualquier ajuste.
  if (!continuacionAjuste && !ajusteDesdeEdicion && formatoOriginal && !esEdicionDocumento && supabaseUser && userId && pideModificar(sinPeticionDeFormato(String(mensaje ?? '')))) {
    const ultimoDocumento = [...historialMensajes].reverse().find((h) => h.role === 'assistant' && (esBorradorPlaneacion(h.content) || esDocumentoFormal(h.content)))
    const borradorNuevo = !!ultimoDocumento && esBorradorPlaneacion(ultimoDocumento.content) && !new RegExp(`^${ETIQUETA_AJUSTE}:`, 'mi').test(ultimoDocumento.content)
    const consultada = borradorNuevo ? null : await versionConsultada(supabaseUser, await conversacionPropia())
    const mostrada = !!consultada && !!ultimoDocumento && contieneContenidoConsultado(ultimoDocumento.content, consultada)
    if (!borradorNuevo && (mostrada || /\bplaneaci[oó]n(es)?\b/i.test(String(mensaje ?? '')))) formatoDelAjuste = formatoOriginal
  }

  // Archivo de documento (nuevo, conversión o edición con formato) sin
  // docente autenticado: se avisa aquí, antes de Nivel 0 y de cualquier
  // llamada al modelo — nunca texto alternativo en lugar del archivo.
  if (archivoSinSesion(tipoHerramientaSolicitado, userId)) {
    console.log(`[PIPELINE ${ETIQUETA_MODULO[tipoHerramientaSolicitado!]}:deteccion] archivo solicitado sin sesión — no se llama al modelo`)
    return respuestaTexto(MENSAJE_ARCHIVO_SIN_SESION)
  }

  // Word/PDF de una planeación GUARDADA pedido directamente ("Dame en PDF la
  // planeación de cuentos propios", "…la versión 2"): la versión vigente o
  // la pedida, desde su snapshot canónico, antes del camino de archivos
  // (que redactaría o convertiría otro texto). Sin IA.
  if (supabaseUser && userId && formatoOriginal && !esEdicionDocumento && !formatoDelAjuste && !continuacionAjuste && !ajusteDesdeEdicion && !ordenAprobarEnEdicion) {
    const pedido = pedidoArchivoPlaneacion(String(mensaje ?? ''))
    if (pedido) {
      const vinculo = await vinculoConversacionPromise
      const conversacion = vinculo.estado === 'con_grupo' || vinculo.estado === 'sin_grupo' || vinculo.estado === 'antigua' ? vinculo.id : null
      const resuelta = await resolverVersionPedida(supabaseUser, { grupoId: vinculo.estado === 'con_grupo' ? vinculo.grupoId : null, conversacionId: conversacion, nombre: pedido.nombre, version: pedido.version })
      if (resuelta?.tipo === 'texto') return respuestaTexto(resuelta.texto)
      if (resuelta?.tipo === 'version') {
        const archivo = await obtenerArchivoDeVersion(dependenciasArchivoVersion(supabaseRAG), { sb: supabaseUser, docenteId: userId, versionId: resuelta.version.id, formato: formatoOriginal, zonaHoraria: zonaHoraria ?? null })
        console.log(`[PLANEACION_ARCHIVO] ${formatoOriginal} de la versión ${resuelta.version.numero}: ${archivo.tipo}${archivo.tipo === 'archivo' ? (archivo.generado ? ' (generado)' : ' (original)') : ''} — sin IA`)
        return respuestaArchivoDeVersion(archivo, resuelta.version.id)
      }
    }
  }

  if (supabaseUser && userId && tipoHerramientaSolicitado && !esEdicionDocumento && !formatoDelAjuste) {
    // Un documento NUEVO nunca se resuelve convirtiendo el último del
    // historial, y editar+entregar tampoco: los dos siguen al CASO 3. Si
    // se pide editar un documento que ya no está disponible, se dice en
    // vez de convertir una versión anterior o inventarlo.
    const adjuntoPresente = Boolean(imagenBase64) || (Array.isArray(imagenesBase64) && imagenesBase64.length > 0) || mensajeConDocumento !== mensaje
    const contenido = contenidoParaArchivo({ mensaje: mensaje || '', finalizarArchivo, historial: historialMensajes, adjuntoPresente })
    // Con conversación propia y respuestas canónicas en el servidor, qué
    // respuesta se convierte o se modifica lo decide Nivel0 (regla 34): ningún
    // detector del historial del cliente la rechaza ni la elige antes. Las
    // conversaciones sin turnos del servidor conservan el camino anterior.
    const decideRespuestaNivel0 = (contenido.fuente === 'historial' || contenido.fuente === 'edicion-historial' || contenido.fuente === 'sin-documento' || contenido.fuente === 'aclarar') && (await respuestasAnterioresPromise).length > 0
    if ((contenido.fuente === 'sin-documento' || contenido.fuente === 'aclarar') && !decideRespuestaNivel0) {
      console.log(`[PIPELINE ${ETIQUETA_MODULO[tipoHerramientaSolicitado]}:deteccion] edicion+formato ${contenido.fuente} — no se convierte ni se redacta`)
      return respuestaTexto(contenido.fuente === 'aclarar' ? MENSAJE_EDICION_AMBIGUA : MENSAJE_EDICION_SIN_DOCUMENTO)
    }
    if (contenido.fuente === 'edicion-historial' && !decideRespuestaNivel0) {
      // El texto del documento recuperado va explícito en el prompt de
      // edición (el mismo que usa el cliente con el documento activo):
      // el CASO 3 aplica el cambio sobre ESE texto y entrega el archivo.
      mensajeConDocumento = construirPromptEdicion(contenido.texto, mensaje || '')
    }
    // Una respuesta anterior de la conversación propia la elige Nivel0 (regla
    // 34) y se convierte con su texto canónico del servidor, nunca con la copia
    // del historial que envía el cliente.
    const historialPorNivel0 = contenido.fuente === 'historial' && decideRespuestaNivel0
    const documentoTexto = contenido.fuente === 'cliente' || (contenido.fuente === 'historial' && !historialPorNivel0) ? contenido.texto : ''
    const fuenteContenido = decideRespuestaNivel0 ? 'respuesta-anterior (Nivel0)' : contenido.fuente

    // ETAPA 1 (detección de la intención): ya se resolvió arriba —
    // tipoHerramientaSolicitado. ETAPA 2 (obtención del contenido): el
    // texto no se redacta aquí, se recupera ya hecho — de dónde exactamente
    // es lo único que varía.
    console.log(`[PIPELINE ${ETIQUETA_MODULO[tipoHerramientaSolicitado]}:deteccion] tipo=${tipoHerramientaSolicitado} fuenteContenido=${fuenteContenido}`)

    // 'cliente' = el documento activo que el cliente pide convertir: ya es
    // un referente documental confirmado (documento formal o entregado como
    // archivo con su contenido, ver contenidoDocumentoDe), así que no
    // depende del emoji de su título. Lo buscado en el historial
    // ('historial') sí se reconoce por el prefijo canónico.
    const esDocumentoConvertible = fuenteContenido === 'cliente' ? documentoTexto.trim() !== '' : esDocumentoFormal(documentoTexto)
    if (documentoTexto && esDocumentoConvertible) {
      console.log(`[PIPELINE ${ETIQUETA_MODULO[tipoHerramientaSolicitado]}:contenido] OK — ${documentoTexto.length} caracteres (fuente=${fuenteContenido})`)
      try {
        // Grado, grupo y ciclo del encabezado: contenido sin documento canónico
        // identificado (del cliente o del historial) → solo lo que su
        // encabezado declara EXPLÍCITAMENTE; nunca el grupo activo ni el perfil.
        const { data: perfilDocente } = await supabaseUser.from('perfiles_docentes').select('*').eq('id', userId).single()
        const perfil = perfilConGrupoAcademico(perfilDocente, encabezadoDeIdentidad(identidadHistorica(null, documentoTexto)))
        // Storage necesita el cliente de service role: el bucket
        // documentos-generados-ia se creó sin políticas RLS explícitas
        // (no hay acceso a SQL/migraciones desde este proyecto — ver
        // lib/documentGen/almacenamiento.ts), así que el cliente
        // autenticado como el docente (supabaseUser) no tiene permiso
        // para escribir ahí. supabaseRAG (service role) sí — causa raíz
        // real confirmada en producción: "new row violates row-level
        // security policy" en la etapa de subida.
        // Fuentes y avisos: solo los canónicos del referente validado, y solo si
        // es ESTE mismo documento (nunca procedencia del cliente).
        const mismoDocumento = !!referente && referente.texto.replace(/\r/g, '').trim() === documentoTexto.replace(/\r/g, '').trim()
        const procedencia = mismoDocumento && (await estadoReferentePromise) === 'valido' ? { fuentes: procedenciaDelReferente.fuentes, residuales: residualesDelReferente, calidad: procedenciaDelReferente.calidad } : null
        const archivo = await conReintento(() => ejecutarHerramientaDocumento(tipoHerramientaSolicitado, documentoTexto, perfil, zonaHoraria, supabaseRAG, userId, { procedencia }), 'generar-archivo')
        const marcador = `[[DOCUMENTO_ARCHIVO:${Buffer.from(JSON.stringify(archivo), 'utf-8').toString('base64')}]]`
        console.log(`[PIPELINE ${ETIQUETA_MODULO[tipoHerramientaSolicitado]}:entrega] OK — formato=${archivo.nombre.split('.').pop()}`)
        return respuestaTexto(`Documento generado correctamente.\n${marcador}`)
      } catch (err) {
        if (err instanceof HerramientaNoDisponibleError) {
          // No es una falla real — el maestro pidió algo que a propósito
          // todavía no está implementado (imagen/audio/video). Un mensaje
          // honesto y en español simple no viola ERRORES: no expone
          // nada técnico, solo el límite real de la app.
          return NextResponse.json({ error: err.message }, { status: 502 })
        }
        const codigo = err instanceof ErrorHerramientaDocumento ? err.codigo : `${ETIQUETA_MODULO[tipoHerramientaSolicitado]}-GEN`
        console.error(`Error ejecutando herramienta de documento [${codigo}]:`, err)
        return NextResponse.json({ error: mensajeDeFalla(err, MENSAJE_ERROR_DOCUMENTO) }, { status: 502 })
      }
    }
    // No había documento recuperable (ni mandado por el cliente ni en el
    // historial) — cae al flujo normal de abajo. Si tipoHerramientaSolicitado
    // sigue puesto, el CASO 3 (justo antes de "let stream") intercepta la
    // respuesta de Claude en vez de dejarla pasar como texto normal.
  }

  // RAG y "proceso activo" no dependen del Clasificador de Nivel 0 ni de
  // su resultado — se disparan de inmediato en paralelo con él en vez de
  // esperar a que termine para empezar recién ahí (eran ~2 llamadas de
  // red seguidas antes de llegar siquiera a Claude).
  // RAG antiguo desactivado: con service_role, buscar_chunks_similares
  // (auth.uid()) nunca devuelve filas — evita embeddings inútiles.
  const contextoRAGPromise: Promise<string> = Promise.resolve('')
  const procesoActivoPromise = userId
    ? Promise.resolve(
        supabaseRAG
          .from('procesos_activos')
          .select('*')
          .eq('user_id', userId)
          .eq('estado', 'activo')
          .order('updated_at', { ascending: false })
          .limit(1)
          .maybeSingle()
      )
        .then(({ data }) => data)
        .catch(() => null)
    : Promise.resolve(null)

  // La sesión real (grupo activo + lista de alumnos con nombre e ID) se
  // obtiene SIEMPRE que haya un docente autenticado — no solo cuando el
  // mensaje parece pedir una acción concreta. Son 2 consultas indexadas
  // y corren en paralelo con el resto (RAG, proceso activo), así que no
  // agregan una vuelta de red extra. Esto es lo que le permite al Chat
  // IA responder "sí, ya tengo acceso a tu lista, hay 28 alumnos" en vez
  // de fingir que no sabe — ver CONCIENCIA DE DATOS REALES abajo.
  const sesion = (supabaseUser && userId)
    ? await conLimiteDeTiempo((async () => obtenerSesionContexto(supabaseUser, userId, zonaHoraria, await vinculoConversacionPromise))(), TIMEOUT_SESION_MS, 'Tiempo de espera agotado obteniendo la sesión de contexto').catch((e) => {
        console.error('Error obteniendo sesión de contexto:', e)
        return null
      })
    : null

  // Indicadores seguros de diagnóstico — mismo criterio que el log
  // [AUTH][chat] de arriba, nunca datos sensibles (ver "DIAGNÓSTICO
  // OBLIGATORIO" en la corrección crítica de contexto).
  console.log(
    `[SESION][chat] sesionPresente=${!!sesion} grupoIdPresente=${!!sesion?.grupo_activo_id} cicloEscolarPresente=${!!sesion?.ciclo_escolar_id} cantidadAlumnos=${sesion?.alumnos_del_grupo_activo.length ?? 0}`
  )

  // Resumen SIEMPRE disponible del grupo activo y su lista de alumnos —
  // se inyecta en DATOS DEL MAESTRO más abajo pase lo que pase, sin
  // depender del clasificador. Es lo que hace posible responder "sí,
  // tengo acceso a la lista del grupo 3°B, hay 28 alumnos" en vez de
  // "no tengo acceso directo a tu lista". Incluye el grado y grupo del
  // grupo efectivo (textoGrupoAcademico): única fuente para el cuerpo de
  // lo que redacta el modelo, igual que para los encabezados. Sin sesión
  // (error o tiempo agotado) solo va la prohibición de escribirlos.
  const detalleGrupoTexto = (() => {
    if (!sesion) return null
    if (sesion.grupo_activo_id) {
      const alumnos = sesion.alumnos_del_grupo_activo
      const ninas = alumnos.filter((a) => a.sexo === 'M').length
      const ninos = alumnos.filter((a) => a.sexo === 'H').length
      // Ya vienen en el orden de Lista; el número es la posición actual en
      // Lista (posicion_lista), no un dato guardado.
      const listaConNumero = alumnos
        .map((a) => `${a.posicion_lista}. ${a.nombre_completo} (${a.sexo === 'M' ? 'niña' : a.sexo === 'H' ? 'niño' : 'sexo no registrado'})`)
        .join('\n')
      return `Grupo activo: sí hay un grupo configurado (ID interno ${sesion.grupo_activo_id}).\nAlumnos inscritos activos: ${alumnos.length} (${ninas} niñas, ${ninos} niños${alumnos.length - ninas - ninos > 0 ? `, ${alumnos.length - ninas - ninos} sin sexo registrado` : ''}).${
        alumnos.length > 0 ? `\nLista de alumnos con su número en Lista (posición actual en orden alfabético, igual que la pantalla Lista; úsalo tal cual, nunca inventes uno distinto):\n${listaConNumero}` : ''
      }`
    }
    const noDisponible = mensajeGrupoNoDisponible(sesion)
    if (noDisponible) return `Grupo activo: NO disponible en esta conversación. Si el maestro pide algo de sus alumnos o de su grupo, no uses datos de ningún otro grupo y responde solo esto: ${noDisponible}`
    return 'Grupo activo: el maestro todavía no tiene un grupo configurado como activo.'
  })()
  const resumenGrupoTexto = [textoGrupoAcademico(sesion), detalleGrupoTexto].filter(Boolean).join('\n')

  // LISTA OFICIAL (intención actualizar_lista_oficial, solo lectura):
  // reconocida de forma determinista, antes de LISTA DE ALUMNOS y del
  // Clasificador de Nivel 0, para no cambiar su prompt ni gastar esa
  // llamada. Con foto adjunta compara la lista contra el grupo del docente;
  // sin foto solo pide las fotos si nombra la lista oficial. No guarda nada.
  // Ver lib/listaOficial/flujoChatListaOficial.ts.
  const hayFotoAdjunta = Boolean(imagenBase64) || imagenesValidas.length > 0
  const esPdfAdjunto = tipoDocumentoAdjunto === 'pdf' && Boolean(imagenBase64)
  if (
    supabaseUser && userId && !esEdicionDocumento && esSolicitudListaOficial(mensaje) &&
    (hayFotoAdjunta || esPdfAdjunto || mencionaListaOficial(mensaje))
  ) {
    const conversacion = await obtenerConversacionAutorizada()
    console.log(`[LISTA_OFICIAL] conversacion_autorizada=${!!conversacion} grupo_fijado=${!!conversacion?.grupoId}`)
    const fotos = imagenesValidas.length > 0
      ? imagenesValidas
      : imagenBase64 && typeof imagenTipo === 'string' && imagenTipo.startsWith('image/') ? [{ base64: imagenBase64, tipo: imagenTipo }] : []
    // Con grupo fijado, la comparación usa solo ese grupo (LISTA-P5). Si
    // se registró una propuesta, viaja como marcador técnico (mismo
    // patrón que [[NAVEGACION:...]]): el motor de texto lo quita del texto
    // y AsistentePanel la muestra como tarjeta de confirmación.
    const resultado = await responderListaOficialConPropuesta({ anthropic: medirCliente(client, telemetriaUso, 'herramienta'), sb: supabaseUser, docenteId: userId, mensaje: mensaje || '', fotos, esPdf: esPdfAdjunto, conversacion, grupoActivoSesion: sesion?.grupo_activo_id ?? null, sbServicio: supabaseRAG })
    // Al navegador solo llega el token cifrado y la vista mínima (ver
    // lib/listaOficial/sobreCifrado.ts), nunca el sobre firmado.
    const paraCliente = resultado.sobre ? prepararPropuestaParaCliente(resultado.sobre) : null
    const marcador = paraCliente ? `\n[[PROPUESTA_LISTA:${Buffer.from(JSON.stringify(paraCliente), 'utf-8').toString('base64')}]]` : ''
    return respuestaTexto(`${resultado.texto}${marcador}`)
  }

  // LISTA DE ALUMNOS — igual principio que FINALIZAR ARCHIVO más arriba
  // (y con la misma prioridad: antes del Clasificador de Nivel 0 y
  // antes de CASO 3, para que Claude nunca llegue a redactar esto). Se
  // excluye esEdicionDocumento por la misma razón que tipoHerramientaSolicitado
  // más arriba: `mensaje` sería el prompt interno de construirPromptEdicion
  // (AsistenteService.ts), que puede traer el contenido del documento
  // activo — incluida una lista de alumnos ya generada — y coincidir
  // con SOLICITA_LISTA_ALUMNOS sin que el maestro haya pedido nada de
  // eso en su instrucción real.
  // CAUSA RAÍZ real de "consultar_asistencia_grupo no devuelve el
  // resumen de asistencia" (ver "Depuración de la herramienta de
  // asistencia — único origen de verdad"): esta detección corre ANTES
  // del Clasificador de Nivel 0, así que un mensaje como "revisa la
  // lista del grupo" o "consulta la lista de asistencia" — frases que
  // la propia regla 5 de clasificadorNivel0.ts ya reconoce como
  // consultar_asistencia_grupo — nunca llegaba a esa herramienta: se
  // interceptaba aquí primero y se devolvía la lista de NOMBRES en vez
  // del resumen de presentes/faltas/retardos. Si el mensaje ya suena a
  // consulta de estado de asistencia (no de nombres), nunca se
  // intercepta aquí — se deja pasar al Clasificador de Nivel 0, que sí
  // sabe enrutarlo a la Herramienta real (ver
  // lib/asistente/herramientasModulo.ts).
  const PARECE_CONSULTA_DE_ASISTENCIA = /asistenc|\bfalt(a|as|ó|aron)\b|retardo|presente(s)?|ausente(s)?/i
  const pideListaAlumnos =
    !esEdicionDocumento && !formatoDelAjuste && !continuacionAjuste &&
    !PARECE_CONSULTA_DE_ASISTENCIA.test(mensaje || '') &&
    (SOLICITA_LISTA_ALUMNOS.test(mensaje || '') ||
      (Boolean(tipoHerramientaSolicitado) && /\blista(do)?\b|\bpadr[oó]n\b/i.test(mensaje || '')))

  if (supabaseUser && userId && sesion?.grupo_activo_id && pideListaAlumnos) {
    console.log(`[LISTA_ALUMNOS] detección determinista — tipoHerramientaSolicitado=${tipoHerramientaSolicitado ?? 'ninguno'} alumnos=${sesion.alumnos_del_grupo_activo.length}`)
    if (sesion.alumnos_del_grupo_activo.length === 0) {
      return respuestaTexto('No encontré alumnos inscritos activos en tu grupo actual. Si acabas de dar de alta al grupo, revisa que la importación o el alta de alumnos haya quedado guardada en Lista.')
    }

    const { data: perfilLista } = await supabaseUser.from('perfiles_docentes').select('*').eq('id', userId).single()
    // Grado y grupo del grupo efectivo de la sesión (conversación o
    // contexto), no del perfil: con varios grupos el perfil no dice cuál es.
    const textoLista = construirTextoListaAlumnos(sesion.alumnos_del_grupo_activo, sesion.grupo_activo_grado, sesion.grupo_activo_letra)

    if (tipoHerramientaSolicitado) {
      try {
        const archivo = await conReintento(
          () => ejecutarHerramientaDocumento(tipoHerramientaSolicitado, textoLista, perfilConGrupoAcademico(perfilLista, sesion.grupo_activo_datos ?? { grado: null, grupo: null }), zonaHoraria, supabaseRAG, userId),
          'generar-lista-alumnos'
        )
        const marcador = `[[DOCUMENTO_ARCHIVO:${Buffer.from(JSON.stringify(archivo), 'utf-8').toString('base64')}]]`
        console.log(`[LISTA_ALUMNOS] entrega OK — formato=${archivo.nombre.split('.').pop()}`)
        return respuestaTexto(`Documento generado correctamente.\n${marcador}`)
      } catch (err) {
        if (err instanceof HerramientaNoDisponibleError) {
          return NextResponse.json({ error: err.message }, { status: 502 })
        }
        const codigo = err instanceof ErrorHerramientaDocumento ? err.codigo : `${ETIQUETA_MODULO[tipoHerramientaSolicitado]}-GEN`
        console.error(`[LISTA_ALUMNOS] Error generando el archivo [${codigo}]:`, err)
        return NextResponse.json({ error: MENSAJE_ERROR_DOCUMENTO }, { status: 502 })
      }
    }

    return respuestaTexto(textoLista)
  }

  // CAUSA RAÍZ de "el Chat responde como si nunca hubiera recibido la
  // imagen" (ver "Revisar pipeline completo de imágenes del Chat IA"):
  // calculado aquí, ANTES del Clasificador de Nivel 0, para poder
  // usarse como guardia de ejecutarHerramientaDeModulo más abajo — ver
  // esa nota junto al dispatcher. También alimenta el bloque FUENTES
  // DISPONIBLES más adelante (una sola fuente de verdad para "¿hay
  // imagen este turno?", nunca calculado dos veces).
  const tieneImagenAdjunta = Boolean(imagenBase64) || (Array.isArray(imagenesBase64) && imagenesBase64.length > 0)
  // Chat IA — Registro escolar: la tool solo se agrega cuando hay
  // imagen adjunta este turno (ver lib/registroEscolarTool.ts). En
  // texto plano ya lo cubre el Clasificador de Nivel 0.
  const requiereRegistroEscolar = tieneImagenAdjunta
  const cantidadImagenesAdjuntas = Array.isArray(imagenesBase64) ? imagenesBase64.length : (imagenBase64 ? 1 : 0)

  // --- Clasificador de Nivel 0 — se llama SIEMPRE que hay sesión real,
  // sin ningún filtro de palabras clave delante (ver la nota de
  // arquitectura junto a los imports: ningún filtro local puede
  // garantizar que cubre cada forma de preguntar algo). Si el mensaje
  // no tiene nada que clasificar, el propio clasificador devuelve
  // "conversacion_general" y el flujo sigue exactamente igual. ---
  let contextoEnriquecido = [contexto || '', resumenGrupoTexto || ''].filter(Boolean).join('\n\n')
  // Base semiestática (perfil y grupo): lo que el turno agrega después va en la capa dinámica (lib/asistente/sistemaChat.ts).
  const contextoDocenteBase = contextoEnriquecido
  // Propósito de orientación del turno (recomendar, actividad, priorizar)
  // cuando una herramienta de módulo entregó datos confirmados como
  // contexto: la llamada conversacional de siempre responde sobre ellos.
  let orientacionDelTurno: PropositoOrientacion | null = null
  // Procedencia (lib/asistente/fuentesConfirmadas.ts). fuentesReferidas es la
  // del último mensaje del asistente, enviada por el cliente: solo un
  // referente, nunca autorización ni hechos (se reconstruye con RLS).
  // fuentesDelTurno: la procedencia de ESTA respuesta (marcador al final).
  // procedenciaAnterior: el mensaje anterior tenía procedencia confirmada
  // (regla de integridad) y si su evidencia se volvió a cargar.
  // Las fuentes de módulo y la normativa siguen caminos distintos: el
  // referente de módulo nunca recibe una fuente normativa (no tiene grupo).
  const fuentesReferidasLeidas = leerFuentesConfirmadas(fuentesReferidas)
  const referenteAnterior: FuenteDeModulo | null = fuentesReferidasLeidas.find(esFuenteDeModulo) ?? null
  let fuentesDelTurno: FuenteConfirmada[] = []
  // Acervo educativo (F2): evidencia del turno y presentación de sus fuentes
  // citadas (solo las que pasan las comprobaciones deterministas).
  let evidenciaAcervo: EvidenciaAcervo | null = null
  // Revisión conceptual necesaria que no pudo completarse en este turno (tiempo
  // agotado, error u otra interrupción): estado de calidad, nunca un defecto.
  let revisionNoRealizadaDelTurno = false
  // Estado de calidad de la entrega (lib/verificacion/avisosCalidad.ts): marcador
  // del stream y, en un turno duradero, la misma información diferida para que
  // completar_turno_chat la guarde con el mensaje. Fuentes «sin_respaldo» solo si
  // el docente pidió fuentes oficiales y ninguna quedó asociada al contenido
  // (con anclas); una referencia consultada o complementaria no es respaldo.
  // Estado de calidad del turno (null si no hay nada que avisar): el mismo
  // para el marcador del Chat y para el anexo de un archivo del turno.
  // texto: el documento entregado (para medir la cobertura real del respaldo en
  // una edición de un documento que ya tenía aviso de fuentes).
  // Ajuste de una planeación guardada: el aviso de fuentes SELLADO en su versión
  // base (no un respaldo): se conserva mientras no haya cobertura real demostrada.
  let avisoFuentesDeLaBase: CalidadEntrega['fuentes'] | null = null
  const calidadDelTurno = (fuentes: FuenteConfirmada[], texto?: string): CalidadEntrega | null => {
    // Respaldo: un dato concreto demostrado (no una coincidencia léxica) o una
    // referencia normativa u oficial canónica; si solo hay referencias de consulta,
    // se dice así (sin inventar fuentes).
    // Continuidad (estadoDeFuentes): la edición de un documento con aviso de
    // fuentes lo conserva salvo cobertura REAL de cada reactivo con un dato
    // localizado; sin aviso previo, la regla de siempre.
    const heredado = edicionDelReferente && referente ? procedenciaDelReferente.calidad?.fuentes ?? null : avisoFuentesDeLaBase
    const reactivos = heredado && texto ? reactivosDe(texto).map((r) => r.numero) : []
    const estado = estadoDeFuentes({ fuentes, solicitadas: pideFuentesNuevas(intencionFuentesDelTurno, String(mensaje ?? '')), heredado, reactivos })
    const calidad = { ...(revisionNoRealizadaDelTurno ? { revision: 'no_realizada' as const } : {}), ...(estado ? { fuentes: estado } : {}) }
    if (heredado) console.log(`[CALIDAD_ENTREGA] continuidad referente=${heredado} reactivos=${reactivos.length} resultado=${estado ?? 'respaldado'}`)
    return calidad.revision || calidad.fuentes ? calidad : null
  }
  const marcarCalidadDelTurno = (fuentes: FuenteConfirmada[], texto?: string): string => {
    const calidad = calidadDelTurno(fuentes, texto)
    if (!calidad) return ''
    console.log(`[CALIDAD_ENTREGA] revision=${calidad.revision ?? '-'} fuentes=${calidad.fuentes ?? '-'}`)
    diferirCalidadAlTurno(calidad)
    return marcadorCalidad(calidad)
  }
  // Tamaño de la evidencia agregada al contexto (telemetría de la generación).
  let caracteresEvidencia = 0
  // Generación educativa elegible (por lo que el turno GENERA, no por una
  // etiqueta): material o explicación nuevos, planeación, documento o una
  // edición que cambia contenido; nunca una entrega o conversión sin cambios.
  // Con ella: evidencia (si la hay), precisión y observación del verificador.
  let contextoEducativoDelTurno: ContextoDestino | null = null
  // Contexto educativo del grupo activo (el mismo de contextoDeDestino), para
  // comparar el destino académico de una planeación con el grupo.
  let contextoGrupoDelTurno: ContextoEducativo | null = null
  // Ajuste del borrador de planeación que es el documento activo (regla 4):
  // al terminar bien, el servidor lo declara versión nueva del borrador.
  let ajusteDeBorradorActivo: string | null = null
  // Ajuste desde un borrador DERIVADO de una versión guardada (su linaje): id
  // del borrador, del que el ajuste es versión nueva ([[VERSION_DE]]).
  let ajusteDesdeDerivado: string | null = null
  // Destino académico incompatible con el grupo activo (planeación de otro
  // grado o nivel): sus archivos no llevan el grupo ni su hoja de evaluación.
  let destinoAjenoDelTurno: ContextoEducativo | null = null
  // El linaje del borrador que se ajusta no se pudo recuperar: su destino es
  // desconocido y no se presume el del grupo activo.
  let destinoDesconocidoDelTurno = false
  let compatibilidadDelTurno: Compatibilidad = 'compatible'
  // Correcciones del SERVIDOR sobre el documento por una inconsistencia
  // comprobada (programación sin respaldo, sección curricular de un grupo
  // incompatible): se informan en el comentario conversacional del turno.
  const avisosDelServidor: string[] = []
  // Intención documental declarada por Nivel0 (regla 28) y relación con el
  // documento activo: el servidor la contrasta con lo que efectivamente se
  // produjo antes de declarar un resultado documental (nunca la sola etiqueta).
  let solicitaDocumentoDelTurno = false
  // Regla 32: solicitudes adicionales de un turno que sigue a una elaboración
  // (resueltas una vez) y los formatos extra del mismo resultado.
  let adicionalesGenerativos: Promise<ResultadoAdicionales> | null = null
  let formatosAdicionalesDelTurno: string[] = []
  // Lo adicional que se informa al cerrar un documento (fuera de su texto).
  let adicionalesDelCierre = ''
  let relacionDocumentoDelTurno: string | null = null
  // Perfil semántico del contenido declarado por Nivel0 (regla 27).
  let perfilContenidoDelTurno: PerfilContenido | null = null
  // Intención del docente sobre fuentes (Nivel0, intencion_fuentes): undefined
  // si la clasificación no vino de Nivel0 (regla de respaldo).
  let intencionFuentesDelTurno: readonly string[] | undefined = undefined
  let origenPerfilDelTurno: 'modelo' | 'inferido' | '-' = '-'
  // Fuentes con evidencia del turno (acervo y búsqueda web oficial) fusionadas
  // sin duplicar (misma identidad exacta): `primero` conserva su lugar y
  // absorbe las anclas de su equivalente (lib/acervo/anclas.ts).
  const incorporarEvidencia = (primero: FuenteConEvidencia[], despues: FuenteConEvidencia[]) => {
    const c = combinarFuentes(primero, despues)
    fuentesDelTurno = [...fuentesDelTurno.filter((f) => !conEvidencia(f)), ...c.fuentes]
    return c
  }
  const evidenciaDelTurno = () => fuentesDelTurno.filter(conEvidencia)
  // textoFinal: el contenido DEFINITIVO consolidado; las anclas salen solo de
  // citas aceptadas cuyo renglón está en él. Contrato de evidencia único
  // (evaluarEvidencias): mismas reglas del verificador para el acervo y la web.
  // Evidencias del turno en el contrato único: citas del acervo (con su
  // fragmento) y web oficial (citas declaradas + páginas ya inspeccionadas, en
  // memoria). Reutilizadas por la presentación de fuentes, las anclas y la
  // selección conceptual de la revisión.
  const evidenciasDelAcervo = (citas: Cita[]): EvidenciaCitada[] => {
    if (!evidenciaAcervo?.piezas.length) return []
    const piezas = new Map(evidenciaAcervo.piezas.map((p) => [p.clave, p]))
    return citas.map((c) => { const p = piezas.get(c.clave); return { clave: c.clave, fuente: p ? `${p.fragmento.identidad}@${p.fragmento.pagina ?? ''}` : c.clave, procedencia: 'acervo' as const, oracion: c.oracion, respaldo: p ? `${p.fragmento.encabezado} ${p.fragmento.texto}` : '' } })
  }
  const evidenciasWebDelTurno = (urls: ReadonlySet<string>, texto: string): EvidenciaCitada[] => {
    const paginas = [...urls].flatMap((url) => { const i = inspecciones.get(url); return i?.legible ? [{ url, legible: i.legible }] : [] })
    return [...evidenciasWeb([...bloquesWeb.values()].filter((b) => b.citas.length), urls), ...evidenciasDeInspeccion(paginas, texto)]
  }
  const presentarCitasAcervo = (citas: Cita[], textoFinal: string): Set<string> => {
    if (!evidenciaAcervo?.piezas.length) return new Set()
    const piezas = new Map(evidenciaAcervo.piezas.map((p) => [p.clave, p]))
    const { evaluadas, anclasPorClave: anclas } = evaluarEvidencias(evidenciasDelAcervo(citas), textoFinal)
    const validas = new Map([...new Set(evaluadas.filter((e) => e.valida).map((e) => e.clave))].map((k) => [k, piezas.get(k)!]))
    const descartadas = [...new Map(evaluadas.filter((e) => !e.valida).map((e) => [e.clave, e.motivo ?? 'sin_respaldo'])).entries()].map(([clave, motivo]) => ({ clave, motivo }))
    const fuentes = fuentesDeCitas(validas, evidenciaAcervo.cicloVigente, new Date().toISOString(), anclas, datosLocalizados(evaluadas, 'clave'))
    const c = incorporarEvidencia(fuentes, evidenciaDelTurno())
    // Transparencia (registro): el docente pidió fuentes oficiales y cuántas quedaron como respaldo con anclas.
    const pidioFuentes = pideFuentesNuevas(intencionFuentesDelTurno, String(mensaje ?? ''))
    console.log(`[ACERVO] citas=${citas.length} claves_validas=${[...validas.keys()].join(',') || '-'} fuentes=${fuentes.length} descartadas=${descartadas.map((d) => `${d.clave}:${d.motivo}`).join(' | ') || '-'} anclas=${fuentes.reduce((t, f) => t + (f.anclas?.length ?? 0), 0)} sin_ancla=${fuentes.filter((f) => !f.anclas?.length).length}${c.fusionadas ? ` fusionadas=${c.fusionadas}` : ''} ${resumenDeEvidencias(evaluadas)} fuentes_solicitadas=${pidioFuentes ? 'si' : 'no'} respaldo_anclado=${fuentes.filter((f) => f.anclas?.length).length} referencias=${fuentes.filter((f) => !f.anclas?.length).length}`)
    return new Set(validas.keys())
  }
  // Citas web (web_search_result_location): el bloque de la respuesta que cada
  // una respalda, con su URL y su cited_text (solo en memoria del turno).
  const bloquesWeb = new Map<string, BloqueCitado>()
  const bloqueWeb = (k: string) => { let b = bloquesWeb.get(k); if (!b) { b = { texto: '', citas: [] }; bloquesWeb.set(k, b) } return b }
  // Anclas de las fuentes externas del turno sobre el contenido DEFINITIVO: solo
  // las asociaciones de su cita que el verificador comprueba renglón por
  // renglón; una fuente sin ninguna queda sin derecho de herencia (anclas: []).
  // Citas web por separado: nativas recibidas, marcas textuales detectadas y
  // retiradas, evidencias válidas y anclas. Sin citas nativas la cobertura
  // documental es parcial (solo la lectura de las páginas), nunca completa.
  const lineaCitasWeb = (validas: number, anclas: number) => { if (requiereConsultaOficial) console.log(`[CITAS_WEB] nativas=${citasNativas} marcas_detectadas=${marcasWeb.detectadas} marcas_retiradas=${marcasWeb.retiradas} evidencias_validas=${validas} anclas=${anclas} cobertura=${citasNativas ? 'con_citas_nativas' : 'sin_citas_nativas'}`) }
  const anclarFuentesWeb = (textoFinal: string) => {
    const urls = new Set(fuentesDelTurno.flatMap((f) => (f.tipo === 'oficial_externa' && !f.heredada ? [f.url] : [])))
    if (!urls.size) { lineaCitasWeb(0, 0); return }
    // Citas declaradas por la API y pasajes de las páginas que la inspección ya
    // descargó (en memoria): el mismo contrato de evidencia y el mismo verificador.
    const paginas = [...urls].filter((url) => !!inspecciones.get(url)?.legible)
    const { evaluadas, anclasPorClave } = evaluarEvidencias(evidenciasWebDelTurno(urls, textoFinal), textoFinal)
    const porFuente = anclasPorFuente(evaluadas, anclasPorClave)
    const conDatos = datosLocalizados(evaluadas, 'fuente')
    const externas = fuentesDelTurno.filter((f): f is FuenteOficialExterna => f.tipo === 'oficial_externa' && !f.heredada).map((f) => ({ ...f, anclas: porFuente.get(f.url) ?? [], ...respaldoDeDatos(conDatos.get(f.url), porFuente.get(f.url) ?? []) }))
    const c = incorporarEvidencia(externas, evidenciaDelTurno().filter((f) => !(f.tipo === 'oficial_externa' && !f.heredada)))
    console.log(`[FUENTES_EXTERNAS] evidencias=${evaluadas.length} validas=${evaluadas.filter((e) => e.valida).length} anclas=${externas.reduce((t, f) => t + (f.anclas?.length ?? 0), 0)} sin_ancla=${externas.filter((f) => !f.anclas?.length).length}${c.fusionadas ? ` fusionadas=${c.fusionadas}` : ''} paginas=${paginas.length} ${resumenDeEvidencias(evaluadas)}`)
    lineaCitasWeb(evaluadas.filter((e) => e.valida).length, externas.reduce((t, f) => t + (f.anclas?.length ?? 0), 0))
  }
  // Detector de riesgo factual (observación): solo métricas, sin cambiar la respuesta.
  // Verificación selectiva (V2, solo observación en Preview con bandera): el
  // material final del turno se verifica DESPUÉS de la respuesta (after),
  // nunca cambia lo entregado y solo deja una línea [VERIFICACION].
  // V4 (CORRECCION_SEMANTICA) usa este mismo mecanismo y SUSTITUYE a la
  // observación anterior: una sola llamada, después de la entrega, que nunca
  // modifica el mensaje, el documento, la versión, las fuentes ni los residuales.
  let observacionDelTurno: SolicitudObservacion | null = null
  if (observacionActiva()) {
    try {
      after(async () => {
        if (!observacionDelTurno) return
        const linea = await observarVerificacion(client, supabaseRAG, observacionDelTurno)
        if (linea) console.log(linea)
      })
    } catch { /* sin alcance de solicitud */ }
  }
  // Consolidación ÚNICA del material antes del texto definitivo (respuesta,
  // tarjeta, mensaje guardado, recuperación, versión y archivos salen de aquí):
  //   1. identidad documental: el tipo que el docente nombró (o, en una
  //      modificación, el del documento) prevalece sobre el título generado;
  //   2. V3-A (CORRECCION_DETERMINISTA): correcciones deterministas;
  //   3. V3-B (CORRECCION_REPARACION): UNA llamada de reparación localizada,
  //      solo si quedan defectos elegibles y el material no se mostró
  //      provisional (reparar), con latidos mientras se espera (latir).
  // Solo en generaciones educativas con contexto canónico. Cualquier falla
  // conserva el texto del paso anterior.
  // residuales: false → no calcula ni difiere los residuales (los del documento
  // completo los calcula quien ensambla; p. ej. el anexo).
  // Contenido del docente del turno: reactivos completos de su MENSAJE (lector
  // compartido) y si pidió conservarlos literalmente. Una sola lectura.
  const reactivosDelDocente = reactivosDelMensaje(String(mensaje ?? ''))
  // Puntaje pedido por el docente, leído por concepto (escala, bruto, valor,
  // «sobre N» ambiguo): la misma lectura para corrección, anexo y edición.
  const solicitudPuntajeDelTurno = solicitudDePuntaje(String(mensaje ?? ''))
  const literalDelTurno = !!reactivosDelDocente && pideReproduccionLiteral(String(mensaje ?? ''))
  // ¿El docente autorizó corregir lo que proporcionó? Sin autorización, su
  // contenido queda PROTEGIDO por defecto (no hace falta pedirlo «tal cual»).
  const autorizacionDelTurno = autorizacionDeCorreccion(String(mensaje ?? ''))
  const consolidarMaterial = async (texto: string, ruta: 'chat' | 'documento' | 'edicion' | 'anexo' | 'parcial', o: { tipo: ReturnType<typeof tipoMaterialExplicito>; reparar: boolean; latir?: () => void; antesDeReparar?: () => void; residuales?: boolean; permitidos?: (numero: number) => Aspecto[] | null; docente?: number[] | 'buscar'; citas?: Cita[] }): Promise<{ texto: string; cambio: boolean; cambios: { antes: string; despues: string }[]; residuales: Residual[] ; residualesSemanticos?: Residual[]; docenteSinAplicar?: number }> => {
    const original = texto
    // Contenido del docente (fuente de verdad, COMÚN a todas las rutas): sus
    // reactivos, leídos de su mensaje, se aplican sobre este material en su
    // formato de destino ANTES de cualquier corrección; o.docente dice a qué
    // número va cada uno (o 'buscar' por su enunciado en un material nuevo).
    const aplicacion = o.docente && reactivosDelDocente ? aplicarContenidoDelDocente(texto, reactivosDelDocente, o.docente) : null
    if (aplicacion) console.log(`[DOCENTE] ruta=${ruta} reactivos=${reactivosDelDocente!.length} aplicados=${aplicacion.aplicados.join(',') || '-'} incompatibles=${aplicacion.incompatibles.join(',') || '-'} sin_aplicar=${aplicacion.sinAplicar} literal=${literalDelTurno ? 'si' : 'no'}`)
    let conDocente = aplicacion?.texto ?? texto
    // Título propio del material vigente («📝 EXAMEN · …»): una edición que no
    // pidió cambiarlo lo conserva aunque el generador reescriba el encabezado.
    const tituloVigente = ruta === 'edicion' && referente ? encabezadoDeMaterial(referente.texto)?.titulo ?? null : null
    const pidioTitulo = modificacionesDelTurno.some((x) => x.destino === 'titulo') || valoresPorVerificar.length > 0
    if (tituloVigente && !pidioTitulo && encabezadoDeMaterial(conDocente) && encabezadoDeMaterial(conDocente)!.titulo !== tituloVigente) { conDocente = conTituloDeMaterial(conDocente, tituloVigente); console.log(`[DOCUMENTO] titulo_propio conservado ruta=${ruta}`) }
    // Material NUEVO con título pedido desde el primer mensaje («…y titúlalo
    // “El viaje de una gota”»): el mismo lector, sobre el encabezado canónico del
    // material generado; el título se escribe tal cual y el tipo se conserva.
    const lecturaCreacion = (ruta === 'chat' || ruta === 'documento') && encabezadoDeMaterial(conDocente) ? modificacionesDelMensaje(String(mensaje ?? ''), conDocente, {}) : null
    const tituloCreacion = lecturaCreacion && 'modificaciones' in lecturaCreacion ? lecturaCreacion.modificaciones.find((x) => x.destino === 'titulo') : undefined
    const tituloPedido = ruta === 'edicion' ? modificacionesDelTurno.find((x) => x.destino === 'titulo') : tituloCreacion
    if (tituloPedido && encabezadoDeMaterial(conDocente)) { conDocente = conTituloDeMaterial(conDocente, encabezadoDeMaterial(tituloPedido.parche.texto)?.titulo ?? null); console.log(`[DOCUMENTO] titulo_propio aplicado ruta=${ruta}`) }
    const docenteSinAplicar = aplicacion?.sinAplicar ?? 0
    if (!contextoEducativoDelTurno) return { texto: conDocente, cambio: conDocente !== original, cambios: cambiosPorRenglon(original, conDocente), residuales: [], docenteSinAplicar }
    // AUTORIDAD POR DEFECTO: los reactivos del docente aplicados quedan
    // protegidos (no se corrigen, no se reparan ni se revisan, salvo una
    // explicación GENERADA incompatible) mientras no autorice corregirlos; sus
    // defectos quedan como avisos. La literalidad solo añade fidelidad exacta.
    const dictados = !autorizacionDelTurno.autorizada || literalDelTurno ? aplicacion?.aplicados ?? [] : []
    if (aplicacion) console.log(`[DOCENTE] proteccion ruta=${ruta} protegidos=${dictados.join(',') || '-'} autorizacion=${autorizacionDelTurno.autorizada ? autorizacionDelTurno.alcance : 'no'} literal=${literalDelTurno ? 'si' : 'no'}`)
    const incompatibles = aplicacion?.incompatibles ?? []
    let actual = conIdentidadMaterial(conDocente, o.tipo)
    if (actual !== conDocente) console.log(`[DOCUMENTO] identidad explícita · ${tipoMaterialDelTexto(texto)} → ${o.tipo} · ruta=${ruta}`)
    let reparacion: ReturnType<typeof corregirMaterial>['reparacion'] | null = null
    // Integridad estructural ANTES de cualquier cálculo: lectura completa,
    // reparación inequívoca por código y, si no, residual explícito.
    const t0Integridad = Date.now()
    let integridad: ReturnType<typeof repararIntegridad>['resultados'] = []
    let semanticaPendiente = 0
    let resultadoReparacion: Awaited<ReturnType<typeof repararMaterial>> | null = null
    let revision: ResultadoRevisionSemantica | null = null
    if (correccionActiva() || reparacionActiva()) {
      try {
        const r = repararIntegridad(actual, { opcionesEsperadas: opcionesSolicitadas(String(mensaje ?? '')), fase: contextoEducativoDelTurno.fase, protegidos: dictados })
        actual = r.texto
        integridad = r.resultados
      } catch (e) {
        console.error(`[INTEGRIDAD] sin reparación estructural (${(e as Error).name})`)
      }
    }
    const msIntegridad = Date.now() - t0Integridad
    if (correccionActiva()) {
      try {
        const r = corregirMaterial(actual, { destino: contextoEducativoDelTurno, solicitud: solicitudPuntajeDelTurno, protegidos: dictados })
        if (r.correcciones.length || r.reparacion.hallazgos.length) console.log(lineaCorreccion(r, ruta))
        actual = r.texto
        reparacion = r.reparacion
      } catch (e) {
        console.error(`[CORRECCION] sin corrección (${(e as Error).name}); se entrega el texto generado`)
      }
    }
    if (reparacionActiva() && o.reparar) {
      if (!reparacion) { try { reparacion = corregirMaterial(actual, { destino: contextoEducativoDelTurno, solicitud: solicitudPuntajeDelTurno, protegidos: dictados }).reparacion } catch { reparacion = null } }
      if (reparacion?.requiereLlamada) {
        o.antesDeReparar?.()
        const latido = o.latir ? setInterval(o.latir, 5_000) : null
        try {
          // Con la revisión semántica activa, la etapa antigua de IA no se ejecuta (máximo una llamada adicional).
          const r = await repararMaterial(medirCliente(client, telemetriaUso, 'herramienta'), actual, reparacion, { destino: contextoEducativoDelTurno, senal: cancelacion.señal, sinIA: semanticaActiva() && ruta !== 'edicion' })
          if (r.reactivos.length) console.log(lineaReparacion(r, ruta))
          actual = r.texto
          resultadoReparacion = r
          semanticaPendiente = r.reactivos.filter((x) => x.semantica).length
        } catch (e) {
          console.error(`[REPARACION] sin reparación (${(e as Error).name}); se entrega el texto de V3-A`)
        } finally {
          if (latido) clearInterval(latido)
        }
      }
    }
    // Estructura canónica de un examen NUEVO: la clave del docente en su sección
    // final. Después de las reparaciones deterministas (que actúan sobre el
    // formato generado) y ANTES de la revisión semántica, los residuales, las
    // anclas y la persistencia: todo lo que se valida y se guarda es lo entregado.
    // Se respeta la petición expresa de respuestas intercaladas, el contenido
    // literal del docente y el formato de un documento que se edita.
    if ((ruta === 'chat' || (ruta === 'documento' && !edicionDelReferente)) && tipoMaterialDelTexto(actual) === 'EXAMEN' && !literalDelTurno && !pideClavesIntercaladas(String(mensaje ?? ''))) {
      const agrupado = agruparClavesDelExamen(actual)
      if (agrupado) { actual = agrupado; console.log(`[EXAMEN] claves agrupadas en la sección del docente · ruta=${ruta} reactivos=${reactivosDe(agrupado).length}`) }
    }
    // Material NUEVO para un grado pedido explícitamente: su encabezado declara
    // ese grado (y grupo, si lo indicó), para que los archivos, las ediciones y
    // las conversiones conserven su contexto sin tomar el del grupo activo.
    if ((ruta === 'chat' || (ruta === 'documento' && !edicionDelReferente)) && !literalDelTurno) {
      const declarado = declararGradoDelMaterial(actual, contextoEducativoDelTurno)
      if (declarado !== actual) { actual = declarado; console.log(`[CONTEXTO_EDUCATIVO] grado declarado en el material · ruta=${ruta} grado=${contextoEducativoDelTurno.grado}${contextoEducativoDelTurno.grupo ? ` grupo=${contextoEducativoDelTurno.grupo}` : ''}`) }
    }
    // Revisión semántica localizada (CORRECCION_SEMANTICA): UNA llamada como
    // máximo, solo con incidencias (defectos sin reparar, dependencias
    // pendientes o señales), sobre las zonas que su alcance permite. Una edición
    // completa no se revisa aquí (su alcance lo protege la conservación). Un
    // fallo de la revisión entrega el resultado determinista; una cancelación
    // real del turno sigue el contrato de cancelación.
    if (semanticaActiva() && o.reparar && ruta !== 'edicion') {
      cancelacion.verificar('revision_semantica')
      const latido = o.latir ? setInterval(o.latir, 5_000) : null
      try {
        // Permisos del contenido del docente (validados en el servidor): literal →
        // nada (salvo su explicación generada incompatible); no literal → nunca el
        // enunciado (su propósito), solo correcciones de opciones, clave o explicación.
        const delDocenteAplicados = aplicacion?.aplicados ?? []
        const permitidos = dictados.length || delDocenteAplicados.length ? (n: number): Aspecto[] | null => (dictados.includes(n) ? (incompatibles.includes(n) ? ['explicacion'] : []) : delDocenteAplicados.includes(n) ? (o.permitidos?.(n) ?? ['opciones', 'clave', 'explicacion']).filter((a) => a !== 'enunciado') : o.permitidos ? o.permitidos(n) : null) : o.permitidos
        // Precisión: afirmaciones de riesgo factual o conceptual, si el perfil del turno las tiene.
        // Selección conceptual (sin IA): unidades por riesgo con SU evidencia del turno
        // (acervo citado o recuperado, web citada o inspeccionada; aceptada o no).
        // La prosa no se corrige en el flujo operativo (solo reactivos).
        let evaluadasRevision: ReturnType<typeof evaluarEvidencias>['evaluadas'] = []
        try { evaluadasRevision = evaluarEvidencias([...evidenciasDelAcervo(o.citas ?? []), ...evidenciasWebDelTurno(new Set(resultadosOficiales.keys()), actual)], actual).evaluadas } catch { /* sin evidencia evaluada: la selección sigue */ }
        const seleccionTurno = seleccionConceptual(actual, { perfil: perfilContenidoDelTurno, evaluadas: evaluadasRevision, piezas: evidenciaAcervo?.piezas, soloReactivos: true })
        console.log(lineaSeleccionConceptual(seleccionTurno, ruta))
        const seleccion = { ...seleccionTurno, seleccionadas: seleccionTurno.seleccionadas.filter((u) => u.reactivo !== null) }
        // Explicaciones generadas para otro enunciado (contenido del docente insertado): dependencias para la revisión.
        const reparacionRevision = incompatibles.length ? { reactivos: [...(resultadoReparacion?.reactivos ?? []), ...incompatibles.map((numero) => ({ numero, resultado: 'aplicada' as const, motivo: 'contenido_docente', semantica: 'pendiente' as const }))] } : resultadoReparacion
        // Revisión INTEGRAL (REVISION_INTEGRAL=1): todas las unidades, modelo configurable; apagada, la de siempre.
        // Su tiempo nunca excede lo que resta de la ruta (maxDuration 180 s) menos
        // un margen para validar, guardar y entregar; si no queda tiempo útil, entra
        // menos material (cobertura parcial declarada) o no se revisa.
        const restanteMs = 180_000 - (Date.now() - inicioRequestMs) - 25_000
        // Guardián de evidencia: la evidencia del turno (fragmentos del acervo y
        // páginas oficiales ya inspeccionadas, en memoria); sin búsquedas ni llamadas.
        const evidenciaDatos = [...(evidenciaAcervo?.piezas ?? []).map((p) => `${p.fragmento.encabezado} ${p.fragmento.texto}`), ...[...inspecciones.values()].flatMap((i) => (i.legible ? [i.legible] : []))]
        const integral = revisionIntegralActiva() ? { integral: true, modelo: modeloRevisionIntegral(), limites: { tiempoMs: Math.max(0, Math.min(LIMITES_INTEGRAL.tiempoMs, restanteMs)) }, datosSinRespaldo: (antes: string, despues: string) => datosNuevosSinRespaldo(antes, despues, { docente: String(mensaje ?? ''), evidencia: evidenciaDatos }) } : {}
        revision = await revisionSemanticaLocalizada(medirCliente(client, telemetriaUso, 'herramienta'), actual, { reparacion: reparacionRevision, destino: contextoEducativoDelTurno, permitidos, seleccion, peticion: String(mensaje ?? ''), senal: cancelacion.señal, ...integral })
        if (revision.estado === 'error' && revision.elegibles > 0) revisionNoRealizadaDelTurno = true
        if (revision.estado !== 'sin_incidencias') console.log(lineaRevisionSemantica(revision, ruta))
        for (const l of lineasTrazaIntegral(revision, ruta)) console.log(l)
        actual = revision.texto
        // Las dependencias revisadas (corregidas o descartadas) dejan de estar pendientes.
        semanticaPendiente = Math.max(0, semanticaPendiente - revision.reactivos.filter((x) => x.motivo === 'dependencia' && (x.resultado === 'completa' || x.resultado === 'parcial' || x.resultado === 'descartada')).length)
      } catch (e) {
        if (cancelacion.cancelada) cancelacion.verificar('revision_semantica')
        console.error(`[REPARACION] via=semantica sin revisión (${(e as Error).name}); se entrega el resultado determinista`)
        revision = null
      } finally {
        if (latido) clearInterval(latido)
      }
    }
    // Reactivos dictados literales: si alguna corrección determinista los tocó, vuelven a su texto dictado.
    if (dictados.length && reactivosDelDocente && o.docente) {
      const reaplicado = aplicarContenidoDelDocente(actual, reactivosDelDocente, o.docente)
      if (reaplicado.texto !== actual) console.log(`[CALIDAD] dictado_literal restaurados=${dictados.length} ruta=${ruta}`)
      actual = reaplicado.texto
    }
    // Explicación generada para OTRO contenido que la revisión no resolvió: no se
    // da por válida en silencio — aviso visible del reactivo (contenido del docente intacto).
    const resueltas = new Set((revision?.reactivos ?? []).filter((x) => x.motivo === 'dependencia' && (x.resultado === 'completa' || x.resultado === 'parcial')).map((x) => x.numero))
    const explicacionesPendientes: Residual[] = incompatibles.filter((n) => !resueltas.has(n)).map((n) => ({ reactivo: n, defecto: 'afirmacion_dudosa' as const }))
    if (explicacionesPendientes.length) console.log(`[CALIDAD] explicacion_incompatible pendientes=${explicacionesPendientes.map((x) => x.reactivo).join(',')} ruta=${ruta}`)
    // Revalidación final y niveles (estructura, cálculo, semántica pendiente).
    if (integridad.length || semanticaPendiente) { try { console.log(lineaIntegridad(integridad, ruta, nivelesDeValidacion(actual, semanticaPendiente, revision?.estado === 'revisada' ? 'revisada' : null), msIntegridad)) } catch { /* solo registro */ } }
    // Residuales del material DEFINITIVO (única fuente de la advertencia): se
    // guardan con el mensaje del turno y viajan en [[RESIDUALES]].
    let residuales: Residual[] = []
    // Solo defectos DETERMINISTAS (estructura, cálculo, igualdades explícitas,
    // alfabetos mezclados): ningún aviso nace solo del juicio de un modelo.
    if ((correccionActiva() || reparacionActiva()) && o.residuales !== false) {
      try { residuales = residualesDe(actual, { opcionesEsperadas: opcionesSolicitadas(String(mensaje ?? '')), textoMezclado: true, semantica: [...(revision?.residualesSemanticos ?? []), ...explicacionesPendientes] }) } catch { residuales = [] }
      diferirResidualesAlTurno(residuales)
    }
    // Calidad verificable (sin contenido): defectos del catálogo por criterio
    // en lo GENERADO y en lo ENTREGADO, con la huella de los criterios vigentes
    // (compara la frecuencia antes y después de la prevención).
    try {
      const reactivos = reactivosDe(actual).length
      if (reactivos) {
        // Medido DESPUÉS de incorporar el contenido canónico del docente: una
        // sustitución por su contenido nunca cuenta como reparación.
        const generacion = residualesDe(conDocente, { opcionesEsperadas: opcionesSolicitadas(String(mensaje ?? '')), textoMezclado: true })
        const entrega = o.residuales !== false && (correccionActiva() || reparacionActiva()) ? residuales : residualesDe(actual, { opcionesEsperadas: opcionesSolicitadas(String(mensaje ?? '')), textoMezclado: true })
        // comprobados: defectos deterministas de lo generado; reparados: los que
        // ya no están en lo entregado; pendientes: dependencias o señales que
        // solo una revisión semántica puede juzgar; residuales: lo entregado.
        // Cero comprobados NO es garantía semántica (semantica=no_verificada).
        const clave = (r: { reactivo: number | null; defecto: string }) => `${r.reactivo}:${r.defecto}`
        const reparados = generacion.filter((r) => !entrega.some((x) => clave(x) === clave(r))).length
        const senales = senalesSemanticas(actual).length
        const rv = (res: string) => revision?.reactivos.filter((x) => x.resultado === res).length ?? 0
        // Correcciones: propuestas por el modelo (confirmadas), aceptadas por el
        // servidor y realmente PRESENTES en el resultado final (una restauración
        // literal posterior podría retirarlas).
        const zonaFinal = (t: string, n: number) => zonasDeReactivos(t).filter((z) => z.numero === n).map((z) => t.slice(z.inicio, z.fin)).join('\n')
        const aceptadas = (revision?.reactivos ?? []).filter((x) => x.resultado === 'completa' || x.resultado === 'parcial').map((x) => x.numero)
        const propuestas = (revision?.reactivos ?? []).filter((x) => x.confirmadoPorModelo && (x.resultado === 'completa' || x.resultado === 'parcial' || x.resultado === 'rechazada')).length
        const presentes = revision ? aceptadas.filter((n) => zonaFinal(revision!.texto, n) === zonaFinal(actual, n)).length : 0
        const revisionTxt = revision && revision.estado !== 'sin_incidencias' ? ` revision=seleccionados:${revision.seleccionados},descartadas:${rv('descartada')},confirmados_modelo:${revision.reactivos.filter((x) => x.confirmadoPorModelo).length},completas:${rv('completa')},parciales:${rv('parcial')},rechazadas:${rv('rechazada')},pendientes:${rv('pendiente')},omitidas:${rv('omitida')},propuestas:${propuestas},aceptadas:${aceptadas.length},presentes:${presentes}` : ''
        console.log(`[CALIDAD] ruta=${ruta} criterios=${HUELLA_CRITERIOS} reactivos=${reactivos} comprobados=${conteoPorCriterio(generacion)} reparados=${reparados} pendientes=reparacion:${semanticaPendiente},senales:${senales} residuales=${conteoPorCriterio(entrega)} defectos=${generacion.length}->${entrega.length}${aplicacion ? ` docente=sustituidos:${aplicacion.sustituidos.length},aplicados:${aplicacion.aplicados.length},sin_aplicar:${aplicacion.sinAplicar}` : ''}${revisionTxt}${dictados.length ? ` dictados_literales=${dictados.length}` : ''} semantica=${revision?.estado === 'revisada' ? 'revisada' : 'no_verificada'} revision_estado=${estadoDeRevision(revision)}${(() => { const p = patronesDeOpciones(actual); return p.total ? ` opciones=claves:${Object.entries(p.claves).sort().map(([l, n]) => `${l}${n}`).join('')},racha:${p.racha},mas_larga:${p.correctaMasLarga}/${p.total}` : '' })()}`)
      }
    } catch { /* solo registro */ }
    // Cambios por renglón (también si una reparación quitó renglones), para
    // revalidar las citas sobre el texto definitivo.
    return { texto: actual, cambio: actual !== original, cambios: cambiosPorRenglon(original, actual), residuales, residualesSemanticos: [...(revision?.residualesSemanticos ?? []), ...explicacionesPendientes], docenteSinAplicar }
  }
  // Ampliación por anexo: integridad, V3-A y V3-B SOLO sobre lo nuevo (los
  // reactivos conservados no se corrigen ni se reparan); ensamblado en el
  // documento canónico; validación (cantidad, numeración, conservación exacta,
  // claves, explicaciones); puntaje coherente; residuales del documento
  // COMPLETO revalidados con el analizador vigente (nunca heredados).
  // Ampliación + modificaciones EXPLÍCITAS en la misma petición («agrega dos
  // preguntas y cambia la opción c de la 3 por 15»): las modificaciones se
  // aplican como parches deterministas sobre el documento vigente (base del
  // anexo, con su plan recalculado) y el anexo solo genera lo nuevo: una
  // operación, una consolidación, una versión. Lo que no se pueda resolver por
  // fragmentos (destino descriptivo) no se combina en silencio.
  // Modificaciones explícitas del turno: primero las operaciones de Nivel0
  // respaldadas por el mensaje (interpretación semántica, ejecución
  // determinista); el lector propio solo RESPALDA lo que Nivel0 no cubrió. Una
  // ambigüedad del respaldo sobre una operación que Nivel0 ya resolvió no
  // invalida la petición; una contradicción real (el valor anterior no está en
  // el documento) sí pide aclaración.
  const leerModificacionesDelTurno = (texto: string, cambios: CambioSolicitado[], objetivo: { reactivo?: number | null; formato?: string | null }): LecturaModificaciones => {
    const deNivel0 = modificacionesDeNivel0(String(mensaje ?? ''), texto, cambios)
    if (deNivel0 && 'contradiccion' in deNivel0) { console.log(`[DOCENTE] origen=nivel0 contradiccion=${deNivel0.contradiccion}`); return { ambigua: deNivel0.contradiccion } }
    // El respaldo no sustituye lo que Nivel0 ya decidió (formato de entrega; objetivo con su alcance).
    const respaldo = acotadaPorNivel0(modificacionesDelMensaje(String(mensaje ?? ''), texto, { reactivo: objetivo.reactivo }), { cambios, formato: objetivo.formato ?? null })
    if (!deNivel0) return respaldo
    const extra = respaldo && 'modificaciones' in respaldo ? respaldo.modificaciones.filter((x) => !deNivel0.unidades.has(x.unidad)) : []
    console.log(`[DOCENTE] origen=nivel0 modificaciones=${deNivel0.modificaciones.length} respaldo=${respaldo ? ('ambigua' in respaldo ? `ambigua_ignorada:${respaldo.ambigua}` : `extra:${extra.length}`) : '-'}`)
    return { modificaciones: [...deNivel0.modificaciones, ...extra], verificar: respaldo && 'verificar' in respaldo ? respaldo.verificar : [] }
  }
  const combinarConAnexo = (texto: string, plan: NonNullable<ReturnType<typeof diagnosticoDeAnexo>['plan']>, cambios: CambioSolicitado[], formato: string | null): { base: string; plan: typeof plan } | { respuesta: Response } => {
    const l = leerModificacionesDelTurno(texto, cambios, { formato })
    if (!l) return { base: texto, plan }
    if ('ambigua' in l) { console.log(`[DOCENTE] ruta=anexo modificaciones rechazadas=1 motivo=${l.ambigua}`); return { respuesta: respuestaTexto(MENSAJE_MODIFICACION_AMBIGUA) } }
    const parches = l.modificaciones.map((x) => x.parche)
    const base = l.verificar.length || validarParchesTexto(texto, parches) ? null : aplicarParchesTexto(texto, parches)
    const nuevoPlan = base ? diagnosticoDeAnexo(base).plan : null
    if (!base || !nuevoPlan || nuevoPlan.existentes !== plan.existentes || nuevoPlan.modo !== plan.modo) { console.log(`[DOCENTE] ruta=anexo modificaciones solicitadas=${l.modificaciones.length + l.verificar.length} rechazadas=${l.modificaciones.length + l.verificar.length} motivo=${l.verificar.length ? 'destino_descriptivo' : 'base'}`); return { respuesta: respuestaTexto(MENSAJE_MODIFICACION_NO_APLICADA) } }
    modificacionesDelTurno = l.modificaciones
    documentoBaseDelTurno = base
    console.log(`[DOCENTE] ruta=anexo modificaciones solicitadas=${l.modificaciones.length} destinos=${l.modificaciones.map((x) => x.destino).join(',')} combinada=si`)
    return { base, plan: nuevoPlan }
  }
  const ampliarPorAnexo = async (generado: string, o: { reparar: boolean; latir?: () => void }): Promise<{ texto: string; cambios: { antes: string; despues: string }[]; residuales: Residual[] } | { motivo: string }> => {
    const { plan, cantidad } = anexoDelTurno!
    const documento = documentoBaseDelTurno ?? referente!.texto
    const t0 = Date.now()
    // Fragmento canónico o, si no, su normalización inequívoca (claves intercaladas
    // trasladadas a la sección de claves). Si tampoco: la causa exacta (sin contenido).
    const separadas = separarAnexo(generado, plan)
    const leidas = separadas ?? normalizarAnexo(generado, plan, documento)
    const partes = leidas
    // Reactivos del docente: van, en orden, en los lugares nuevos del anexo
    // (la aplicación común ocurre en consolidarMaterial).
    const destinoDocente = reactivosDelDocente?.length === cantidad ? reactivosDelDocente.map((_, i) => plan.existentes + i + 1) : undefined
    if (!partes) return { motivo: `formato:${causaFormatoAnexo(generado, plan) ?? 'desconocida'}` }
    if (!separadas) console.log(`[ANEXO] normalizado causa=${causaFormatoAnexo(generado, plan)} reactivos=${cantidad}`)
    const titulo = plan.claves?.titulo ?? null
    const material = titulo ? `${partes.reactivos}

${titulo}

${partes.claves}` : partes.reactivos
    const consolidado = await consolidarMaterial(material, 'anexo', { tipo: null, reparar: o.reparar, latir: o.latir, residuales: false, docente: destinoDocente })
    // Si el docente dio el contenido y no pudo aplicarse con seguridad, no se afirma que se preservó: rechazo seguro.
    if (consolidado.docenteSinAplicar) return { motivo: 'contenido_docente_no_aplicable' }
    const corte = titulo ? consolidado.texto.indexOf(`\n${titulo}\n`) : -1
    if (titulo && corte < 0) return { motivo: 'consolidacion' }
    const nuevas = titulo ? { ...partes, reactivos: consolidado.texto.slice(0, corte).trim(), claves: consolidado.texto.slice(corte + titulo.length + 2).trim() } : { ...partes, reactivos: consolidado.texto.trim() }
    let texto = ensamblarAnexo(documento, plan, nuevas)
    // Defectos CRÍTICOS (conservación, cantidad, numeración, claves,
    // explicaciones, estructura): rechazo seguro, documento vigente intacto.
    const motivo = validarAnexo(documento, texto, plan, cantidad)
    if (motivo) return { motivo }
    // Modificaciones explícitas combinadas: siguen en su destino del resultado.
    if (modificacionesDelTurno.length) {
      const presentes = modificacionesPresentes(texto, modificacionesDelTurno)
      console.log(`[DOCENTE] ruta=anexo modificaciones solicitadas=${modificacionesDelTurno.length} aplicadas=${presentes.filter(Boolean).length} rechazadas=${presentes.filter((x) => !x).length}`)
      if (presentes.some((x) => !x)) return { motivo: 'modificacion_no_presente' }
    }
    // MODELO DE PUNTAJE CONSERVADO (modeloDePuntaje): la ampliación solo
    // actualiza sus dependencias. Con actualización determinista posible (y sin
    // un concepto nuevo pedido) se usa esa, no la sección regenerada; si la
    // sección exige recalcular escalas o tablas, la generada debe conservar los
    // mismos conceptos (valor, ponderaciones, bruto, escala, fórmula, tabla),
    // salvo los que el docente pidió; si no, rechazo seguro.
    if (plan.puntaje) {
      const n = plan.existentes, m = n + cantidad
      const secBase = seccionDePuntaje(documento), secNueva = seccionDePuntaje(texto)
      const pidioConcepto = !!solicitudPuntajeDelTurno.escala || solicitudPuntajeDelTurno.porcentaje || !!solicitudPuntajeDelTurno.ambiguo
      const deps = dependenciasDePuntaje(documento, n, m)
      // Lo que el generador escribió como puntaje (completo: también lo que siga a un separador).
      const generadoPuntaje = (nuevas.puntaje ?? '').trim()
      const posGenerado = generadoPuntaje ? texto.indexOf(generadoPuntaje) : -1
      if (secBase && secNueva && !pidioConcepto && !('motivo' in deps) && !deps.generar) {
        const dentro = deps.parches.filter((x) => x.inicio >= secBase.inicio && x.fin <= secBase.fin).map((x) => ({ inicio: x.inicio - secBase.inicio, fin: x.fin - secBase.inicio, texto: x.texto }))
        const determinista = aplicarParchesTexto(secBase.texto, dentro)
        const [ini, fin] = posGenerado >= 0 && texto.indexOf(generadoPuntaje, posGenerado + 1) < 0 ? [posGenerado, posGenerado + generadoPuntaje.length] : [secNueva.inicio, secNueva.fin]
        if (texto.slice(ini, fin) !== determinista) { texto = texto.slice(0, ini) + determinista + texto.slice(fin); console.log(`[ANEXO] puntaje determinista parches=${dentro.length} generado_descartado=si`) }
      } else if (secBase && secNueva) {
        // Solo MATERIAL de puntaje: cada renglón generado corresponde (con sus
        // cifras abstraídas) a un renglón del puntaje vigente; cualquier otro
        // (separadores, notas o preguntas al maestro) invalida la sección.
        const esqueleto = (l: string) => l.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/\d+(?:[.,]\d+)?/g, '#').replace(/\bacierto\b/g, 'aciertos').replace(/\s+/g, ' ').trim()
        const vigentes = new Set(secBase.texto.split('\n').map(esqueleto).filter(Boolean))
        // (O un elemento de puntaje que el mismo lector reconoce: ponderación, rango,
        // valor, total, fórmula, fila de tabla o equivalencia; los conceptos nuevos
        // ya los impide la comprobación de conceptos de abajo.)
        const esElementoDePuntaje = (l: string) => { const x = lecturaPuntaje(l); return x.ponderaciones.length > 0 || x.rangos.length > 0 || x.valor !== null || x.total !== null || !!x.formulas?.length || !!x.calificacion?.filas.length || !!x.equivalencias?.length || x.denominadores.length > 0 }
        const ajenos = (generadoPuntaje || secNueva.texto).split('\n').filter((l) => { const e = esqueleto(l); return e && !vigentes.has(e) && !/^📊/u.test(l.trim()) && !esElementoDePuntaje(l) })
        if (ajenos.length && !pidioConcepto) { console.log(`[ANEXO] puntaje_contenido_ajeno renglones=${ajenos.length}`); return { motivo: 'puntaje_contenido_ajeno' } }
        const conceptos = (t: string, k: number) => { const x = modeloDePuntaje(t, k); return x ? { valor: x.valor?.origen === 'documento', ponderaciones: x.ponderaciones.length > 0, bruto: x.bruto?.origen === 'documento', escala: !!x.escala, formula: !!x.formula, tabla: x.tabla.length > 0 } : null }
        const a = conceptos(documento, n), b = conceptos(texto, m)
        const cambiados = a && b ? (Object.keys(a) as (keyof typeof a)[]).filter((k) => a[k] !== b[k] && !(pidioConcepto && (k === 'escala' || k === 'formula' || k === 'tabla' || k === 'bruto'))) : []
        if (cambiados.length) { console.log(`[ANEXO] puntaje_modelo_no_conservado conceptos=${cambiados.join(',')}`); return { motivo: 'puntaje_modelo_no_conservado' } }
      }
    }
    // Defectos SECUNDARIOS del puntaje y la escala (únicas secciones que el
    // docente autorizó modificar): resolución determinista con evidencia
    // suficiente (total = reactivos × valor; escala de examen desde 0 si el
    // mínimo alcanzable es comprobable); si no, se entrega con su residual.
    const normalizaciones: string[] = []
    // Referencias estructurales registradas en el plan (cantidad de
    // reactivos y totales fuera de la sección): actualizadas y releídas.
    const referencias = actualizarReferenciasDelAnexo(texto, plan, reactivosDe(texto).length)
    if ('motivo' in referencias) return { motivo: referencias.motivo }
    texto = referencias.texto
    const total = corregirPuntaje(texto, reactivosDe(texto))
    if (total.nuevo) { texto = total.nuevo; normalizaciones.push('total') }
    const escala = corregirEscalaExamen(texto, reactivosDe(texto).length)
    if (escala.nuevo) { texto = escala.nuevo; normalizaciones.push('escala_desde_cero') }
    if (validarAnexo(documento, texto, plan, cantidad)) return { motivo: 'normalizacion' }
    const evaluacion = puntajeDelAnexo(documento, texto, plan)
    // Residuales del documento COMPLETO (siempre en el anexo) más los
    // secundarios que solo se ven contra la sección anterior.
    let residuales: Residual[] = []
    try { residuales = residualesDe(texto, { opcionesEsperadas: opcionesSolicitadas(String(mensaje ?? '')), textoMezclado: true }) } catch { residuales = [] }
    // + semánticos anteriores vigentes (los reactivos anteriores no cambian) y
    // los que la revisión confirmó en los nuevos (ya con su número final).
    residuales = residualesDeEdicion(documento, texto, { reactivos: null }, residuales, residualesDelReferente, consolidado.residualesSemanticos ?? [])
    residuales = leerResiduales([...residuales, ...(evaluacion?.problemas ?? []).map((defecto) => ({ reactivo: null, defecto }))])
    diferirResidualesAlTurno(residuales)
    // Telemetría solo numérica: límites interpretados, normalización, residuales y decisión.
    const l = evaluacion?.lectura
    const lectura = l ? `total=${l.total ?? '-'} valor=${l.valor ?? '-'} esperado=${evaluacion!.total ?? '-'} minimo=${evaluacion!.minimo ?? '-'} escala=${[...l.rangos].sort((x, y) => x.bajo - y.bajo).map((r) => `${r.bajo}-${r.alto}`).join(',') || '-'} conversion=${l.denominadores.join(',') || '-'} ponderaciones=${l.ponderaciones.map((x) => x.puntos).join(',') || '-'} comprobado=${evaluacion!.verificable ? 'si' : 'no'}` : 'sin_seccion'
    const secundarios = (evaluacion?.problemas ?? []).length || (evaluacion && !evaluacion.verificable)
    console.log(`[ANEXO] ensamblado modo=${plan.modo} existentes=${plan.existentes} nuevos=${cantidad} puntaje=${partes.puntaje ? 'sustituido' : 'sin_cambio'} ${lectura} referencias_total=${plan.referencias.filter((r) => r.tipo === 'total').length} referencias_cantidad=${plan.referencias.filter((r) => r.tipo === 'cantidad').length} actualizadas=${referencias.actualizadas} normalizacion=${normalizaciones.join('+') || '-'} residuales=${residuales.map((x) => `${x.reactivo ?? 'm'}.${x.defecto}`).join(',') || '-'} decision=${secundarios ? 'ensamblado_con_advertencia' : 'ensamblado'} ms=${Date.now() - t0}`)
    return { texto, cambios: consolidado.cambios, residuales }
  }
  // Edición parcial: fragmentos de las zonas autorizadas (si las hay); V3-A y
  // V3-B SOLO sobre los reactivos generados; ensamblado en el documento
  // canónico y validación (conservación exacta, estructura, claves,
  // referencias, puntaje y escala). Cualquier falla: motivo, sin entrega.
  const editarPorParches = async (generado: string, o: { reparar: boolean; latir?: () => void }): Promise<{ texto: string; residuales: Residual[] } | { motivo: string }> => {
    const plan = parcialDelTurno!
    const documento = referente!.texto
    const t0 = Date.now()
    let fragmentos: Record<string, string> = {}
    let semanticos: Residual[] = []
    if (plan.generar.length) {
      const separados = separarZonas(generado, plan)
      if ('motivo' in separados) { console.log(`[EDICION] rechazado zonas=${plan.generar.map((g) => g.unidad).join(',')} motivo=${separados.motivo} salida=${usoDelTurno.salida} ms=${Date.now() - t0}`); return separados }
      // Plan de una sección (vista): los reactivos generados se consolidan con
      // la numeración de esa vista; el ensamblado vuelve al documento completo.
      const consolidados = await consolidarReactivosGenerados(textoDeVista(documento, plan), plan, separados.fragmentos, o)
      if ('motivo' in consolidados) return consolidados
      fragmentos = consolidados.fragmentos
      semanticos = consolidados.residualesSemanticos ?? []
    }
    const ensamblado = ensamblarEdicion(documento, plan, fragmentos)
    // Las modificaciones explícitas del docente quedaron en su destino (si no:
    // rechazo transparente, sin versión; nunca otro valor en su lugar).
    const presentes = 'texto' in ensamblado && modificacionesDelTurno.length ? modificacionesPresentes(ensamblado.texto, modificacionesDelTurno) : []
    if (modificacionesDelTurno.length || valoresPorVerificar.length) console.log(`[DOCENTE] modificaciones solicitadas=${modificacionesDelTurno.length} verificar=${valoresPorVerificar.length} ausentes=${'texto' in ensamblado ? valoresPorVerificar.filter((v) => !contieneValor(ensamblado.texto, v)).length : '-'} aplicadas=${presentes.filter(Boolean).length} rechazadas=${modificacionesDelTurno.length - presentes.filter(Boolean).length} reparaciones_automaticas=${plan.parches.filter((p) => !modificacionesDelTurno.some((x) => x.parche.inicio === p.inicio && x.parche.fin === p.fin)).length}`)
    const ausente = 'texto' in ensamblado && valoresPorVerificar.some((v) => !contieneValor(ensamblado.texto, v))
    const r: typeof ensamblado = presentes.some((x) => !x) || ausente ? { motivo: 'modificacion_no_presente' } : ensamblado
    // Residuales canónicos del resultado: deterministas del documento final +
    // semánticos anteriores vigentes + los confirmados en este turno.
    const finales = 'texto' in r ? residualesDeEdicion(documento, r.texto, plan, r.residuales, residualesDelReferente, semanticos) : []
    console.log(`[EDICION] ${'texto' in r ? 'ensamblado' : 'rechazado'} zonas=${plan.generar.map((g) => g.unidad).join(',') || '-'} parches=${'texto' in r ? r.parches.length : '-'} residuales=${'texto' in r ? finales.map((x) => `${x.reactivo ?? 'm'}.${x.defecto}`).join(',') || '-' : '-'}${'motivo' in r ? ` motivo=${r.motivo}${r.detalle ? ` ${r.detalle}` : ''}` : ''} salida=${usoDelTurno.salida} ms=${Date.now() - t0}`)
    return 'texto' in r ? { texto: r.texto, residuales: finales } : r
  }
  // V3-A/V3-B sobre los reactivos GENERADOS únicamente: cada reactivo se
  // arma con sus zonas nuevas (y, en modo agrupado, su clave bajo el título
  // de claves), se consolida como un material aparte y se vuelve a separar
  // por zonas. Los reactivos ajenos nunca pasan por la corrección.
  const consolidarReactivosGenerados = async (documento: string, plan: PlanEdicion, fragmentos: Record<string, string>, o: { reparar: boolean; latir?: () => void }): Promise<{ fragmentos: Record<string, string>; residualesSemanticos?: Residual[] } | { motivo: string }> => {
    const zonas = plan.generar.filter((g) => g.numero !== undefined)
    if (!zonas.length) return { fragmentos }
    const mapa = mapaDelDocumento(documento)
    const numeros = [...new Set(zonas.map((g) => g.numero!))].sort((a, b) => a - b)
    const original = (num: number) => { const a = plan.reactivos?.mapeo.find(([, b]) => b === num)?.[0] ?? num; return mapa.unidades.find((u) => u.id === `R${a}`)! }
    // Zonas completas de cada reactivo con sus fragmentos aplicados.
    const completas = numeros.map((num) => original(num).zonas!.map((z) => {
      const propias = zonas.filter((g) => g.numero === num && g.inicio >= z.inicio && g.fin <= z.fin).sort((a, b) => b.inicio - a.inicio)
      return propias.reduce((t, g) => t.slice(0, g.inicio - z.inicio) + fragmentos[g.unidad] + t.slice(g.fin - z.inicio), documento.slice(z.inicio, z.fin))
    }))
    const agrupada = completas.some((zs) => zs.length === 2)
    const titulo = agrupada ? documento.slice(mapa.unidades.find((u) => u.tipo === 'seccion' && u.rol === 'claves')?.inicio ?? 0).split('\n')[0].trim() : ''
    if (agrupada && !titulo) return { motivo: 'consolidacion' }
    const material = `${completas.map((zs) => zs[0].trim()).join('\n\n')}${agrupada ? `\n\n${titulo}\n\n${completas.map((zs) => (zs[1] ?? '').trim()).join('\n\n')}` : ''}`
    // Alcance de la revisión semántica por reactivo: lo que autorizó el docente
    // (plan.permitidos) ∩ las zonas que se generan; nunca lo que se conserva.
    const permitidos = (n: number): Aspecto[] | null => {
      const propias = zonas.filter((g) => g.numero === n)
      if (!propias.length) return []
      const base: Aspecto[] | null = n in plan.permitidos ? plan.permitidos[n] : plan.corregidos.includes(n) ? ['clave'] : null
      const porZonas = new Set<Aspecto>()
      if (propias.some((g) => g.unidad === `R${n}`)) { porZonas.add('enunciado'); porZonas.add('opciones'); if (!agrupada) { porZonas.add('clave'); porZonas.add('explicacion') } }
      if (propias.some((g) => g.unidad === `R${n}.clave`)) { porZonas.add('clave'); porZonas.add('explicacion') }
      return [...porZonas].filter((a) => !base || base.includes(a))
    }
    // Reactivo del docente en una sustitución de UN reactivo: va en ese lugar.
    const sustituido = plan.cambios.length === 1 && plan.cambios[0].operacion === 'sustituir' && plan.cambios[0].objetivo.length === 1 ? (esIdReactivo(plan.cambios[0].objetivo[0]) ? leerIdReactivo(plan.cambios[0].objetivo[0])!.numero : NaN) : NaN
    const destinoDocente = reactivosDelDocente?.length === 1 && Number.isInteger(sustituido) ? [sustituido] : undefined
    const consolidado = await consolidarMaterial(material, 'parcial', { tipo: null, reparar: o.reparar, latir: o.latir, residuales: false, permitidos, docente: destinoDocente })
    if (consolidado.docenteSinAplicar) return { motivo: 'contenido_docente_no_aplicable' }
    // Residuales que la revisión confirmó en el submaterial, con su número FINAL
    // (el de la zona generada; si no, el de la renumeración del plan).
    const aFinal = (n: number) => (zonas.some((g) => g.numero === n) ? n : plan.reactivos?.mapeo.find(([a]) => a === n)?.[1] ?? n)
    const residualesSemanticos = (consolidado.residualesSemanticos ?? []).map((r) => ({ ...r, reactivo: r.reactivo === null ? null : aFinal(r.reactivo) }))
    if (!consolidado.cambio) return { fragmentos, residualesSemanticos }
    // Re-separación por número: cada zona generada toma su texto consolidado.
    // Primera zona de cada reactivo: su tramo completo (tablas, renglones de
    // respuesta e incisos), la misma fuente que el mapa de la edición.
    const tc = tramosDeReactivos(consolidado.texto)
    const zc = zonasDeReactivos(consolidado.texto)
    const nuevos: Record<string, string> = { ...fragmentos }
    for (const g of zonas) {
      const zs = zc.filter((z) => z.numero === g.numero)
      const tramo = tc.find((t) => t.numero === g.numero)
      if (tramo && zs[0]) zs[0] = { ...zs[0], fin: Math.max(zs[0].fin, tramo.fin) }
      const u = original(g.numero!)
      const indice = u.zonas!.findIndex((z) => g.inicio >= z.inicio && g.fin <= z.fin)
      const z = zs[indice]
      if (!z) return { motivo: 'consolidacion' }
      const nuevo = consolidado.texto.slice(z.inicio, z.fin).trim()
      // Zona parcial (clave y explicación en línea): el contexto previo sigue igual.
      const zonaOriginal = u.zonas![indice]
      const previo = documento.slice(zonaOriginal.inicio, g.inicio)
      if (previo.trim()) {
        if (!nuevo.startsWith(previo.trim())) return { motivo: 'consolidacion' }
        nuevos[g.unidad] = nuevo.slice(previo.trim().length).trim()
      } else nuevos[g.unidad] = nuevo
    }
    return { fragmentos: nuevos, residualesSemanticos }
  }
  // Renglones que cambió la corrección: las citas que los respaldaban se
  // vuelven a validar sobre el texto definitivo (validación determinista).
  let cambiosDefinitivos: { antes: string; despues: string }[] = []
  const citasDefinitivas = (citas: Cita[]) => ajustarCitas(citas, cambiosDefinitivos)
  // Continuidad de fuentes en una edición: las fuentes del acervo de la versión
  // anterior (fila canónica, RLS) se conservan mientras quede intacto lo que
  // respaldan (lib/acervo/anclas.ts): con anclas, solo las anclas con
  // correspondencia demostrable (plan: el de la edición parcial, con sus zonas y
  // su mapeo); sin anclas (históricas), la política de siempre: contenido
  // conservado o reordenado («mover» de la edición parcial). Nunca se inventa
  // una asociación ni se traslada a otro fragmento idéntico.
  // OPERACIÓN DE EDICIÓN PENDIENTE (contrato aclaracionDocumento ampliado).
  // Antes de ejecutar, en el servidor: el documento de la operación es el
  // referente de la petición, su copia canónica es válida, es el VIGENTE de la
  // conversación con la MISMA huella y la unidad elegida existe en su mapa.
  // Antes de persistir (precondición del turno duradero): la aclaración sigue
  // siendo la última del servidor y el documento sigue vigente. Devuelve el
  // identificador contextual actual de la unidad, o el mensaje para el
  // docente (nada se ejecuta). Sin turno duradero no se continúa (fail-closed).
  const prepararEdicionPendiente = async (a: AclaracionPendiente, opcion: OpcionDocumento): Promise<{ objetivo: string } | string> => {
    const op = a.contrato.operacion
    const sb = supabaseUser
    const rechazo = (motivo: string) => { console.log(`[EDICION] operación pendiente no vigente motivo=${motivo}`); return MENSAJE_OPERACION_NO_VIGENTE }
    if (!op || !opcion.unidad || !referente || !sb) return rechazo('sin_operacion_o_referente')
    if (referente.id !== op.documento.id) return rechazo('otro_documento')
    if (huellaDe(referente.texto) !== op.documento.huella) return rechazo('documento_modificado')
    if ((await estadoReferentePromise) !== 'valido') return rechazo('referente_no_valido')
    const conv = await conversacionPropia()
    if (!conv || !(await documentoVigenteEs(sb, conv, op.documento))) return rechazo('no_es_el_vigente')
    const unidad = mapaDelDocumento(referente.texto).unidades.find((u) => u.tipo === 'reactivo' && u.reactivoId === opcion.unidad)
    if (!unidad) return rechazo('unidad_inexistente')
    const registrada = diferirPrecondicionAlTurno(async () => {
      const vigente = await estadoAclaracionPendiente(sb, conv)
      return vigente.estado === 'pendiente' && vigente.mensajeId === a.mensajeId && await documentoVigenteEs(sb, conv, op.documento)
    })
    return registrada ? { objetivo: unidad.id } : rechazo('sin_turno_duradero')
  }
  // ÚNICA salida de una aclaración del servidor (crear, repetir o conservar):
  // el contrato persistible se construye y valida en contratoAclaracion (solo
  // campos autorizados, nunca metadatos de lectura) y se guarda con el turno;
  // el marcador se serializa del MISMO contrato. Sin turno duradero: la
  // pregunta sin opciones que continuar (fail-closed). Un contrato inválido no
  // se ofrece: no hay opciones que no puedan guardarse.
  const ofrecerAclaracion = (entrada: Parameters<typeof contratoAclaracion>[0], textoSinTurno?: (texto: string) => string): Response => {
    const contrato = contratoAclaracion(entrada)
    if (!contrato) { console.error('[ACLARACION] contrato inválido — no se ofrece'); return respuestaTexto(MENSAJE_OPERACION_NO_RECUPERABLE) }
    const texto = textoAclaracionDocumento(contrato.opciones)
    if (diferirAclaracionDocumentoAlTurno(contrato)) return respuestaTexto(`${texto}${marcadorAclaracionDocumento(contrato)}`)
    return respuestaTexto(textoSinTurno ? textoSinTurno(texto) : texto)
  }
  // Aclaración ESTRUCTURADA sobre cuál parte editar: solo los candidatos reales
  // (nombre natural y sección), guardada con el turno con la instrucción
  // original completa, el documento exacto, el cambio (alcance y restricciones)
  // y el formato pedido. Sin turno duradero: la misma pregunta sin opciones que
  // continuar (fail-closed). null si el cambio no admite una operación pendiente.
  // formatosNivel0: todos los formatos pedidos del mismo resultado (regla 32); se guardan con la operación.
  const aclararEdicion = (candidatos: Unidad[], cambio: CambioSolicitado, mapa: ReturnType<typeof mapaDelDocumento>, instruccion: string, formatoNivel0: string | null, formatosNivel0: readonly string[] = []): Response | null => {
    const doc = referente
    if (!doc || cambio.destino || candidatos.length < 2 || candidatos.length > 100 || candidatos.some((u) => !u.reactivoId)) return null
    const formato = formatoNivel0 ?? detectarFormatoExplicito(instruccion)
    const formatoPendiente = formato && (FORMATOS_PENDIENTES as readonly string[]).includes(formato) ? formato as (typeof FORMATOS_PENDIENTES)[number] : undefined
    const formatosPendientes = formatoPendiente ? [...new Set([formatoPendiente, ...formatosNivel0.filter((f): f is (typeof FORMATOS_PENDIENTES)[number] => (FORMATOS_PENDIENTES as readonly string[]).includes(f))])] : []
    console.log(`[EDICION] via=aclaracion motivo=objetivo_ambiguo candidatos=${candidatos.length} operacion=${cambio.operacion} formato=${formatoPendiente ?? '-'}`)
    return ofrecerAclaracion({
      instruccion: instruccion.slice(0, 2000),
      opciones: candidatos.map((u) => ({ fuente: 'conversacion' as const, id: doc.id, titulo: `${nombreNaturalDeUnidad(u, mapa)}: «${u.rotulo}»`.slice(0, 300), unidad: u.reactivoId! })),
      operacion: { tipo: 'edicion', documento: { id: doc.id, huella: huellaDe(doc.texto) }, cambio: cambio as CambioPendiente, ...(formatoPendiente ? { formato: formatoPendiente } : {}), ...(formatosPendientes.length > 1 ? { formatos: formatosPendientes.slice(0, 4) } : {}) },
    }, (t) => t.replace('Responde con el número de la opción o el nombre de la sección.', 'Dime cuál, con su sección.'))
  }
  const heredarFuentesDeEdicion = async (anterior: string, nuevo: string, ruta: string, plan: PlanEdicion | null = null) => {
    if (!edicionDelReferente || !referente) return
    try {
      const historica = plan ? plan.cambios.every((c) => c.operacion === 'mover') : contenidoConservado(anterior, nuevo, contextoEducativoDelTurno)
      const soloHistoricas = fuentesDelReferente.every((f) => f.anclas === undefined)
      // Sin fuentes con anclas: exactamente la política (y la telemetría) de siempre.
      if (soloHistoricas && !historica) { console.log(plan ? `[FUENTES] ruta=${ruta} herencia=no motivo=contenido_modificado` : `[FUENTES] ruta=${ruta} herencia=no motivo=contenido_no_conservado`); return }
      if ((await estadoReferentePromise) !== 'valido') { console.log(`[FUENTES] ruta=${ruta} herencia=no motivo=referente_no_valido`); return }
      const nuevas = evidenciaDelTurno().length
      const pertinentes = new Set((evidenciaAcervo?.piezas ?? []).map((p) => `${p.fragmento.identidad}@${p.fragmento.pagina ?? ''}`))
      const { heredadas, resumen: r } = heredarFuentes(fuentesDelReferente, anterior, nuevo, plan, historica, pertinentes)
      const c = incorporarEvidencia(evidenciaDelTurno(), heredadas)
      const agregadas = c.fuentes.filter((f) => f.heredada).length
      if (soloHistoricas) console.log(`[FUENTES] ruta=${ruta} herencia=si heredadas=${agregadas} nuevas=${nuevas}`)
      else console.log(`[FUENTES] ruta=${ruta} herencia=anclas previas=${r.previas} con_ancla=${r.conAncla} conservadas=${r.conservadas} retiradas=${r.retiradas} anclas_conservadas=${r.anclasConservadas} anclas_invalidadas=${r.anclasInvalidadas} ambiguas=${r.anclasAmbiguas} historicas=${r.historicas} historicas_heredadas=${r.historicasHeredadas} sin_ancla=${r.sinAncla} nuevas=${nuevas} fusionadas=${c.fusionadas} heredadas=${agregadas} web=${heredadas.filter((f) => f.tipo === 'oficial_externa').length}`)
    } catch {
      console.log(`[FUENTES] ruta=${ruta} herencia=no motivo=error`)
    }
  }
  // Conservación EXPLÍCITA en una edición completa (alternativa al anexo): si
  // el docente pidió conservar intactos los reactivos existentes sin pedir
  // modificarlos, la edición no los cambia en silencio. Cada reactivo
  // anterior alterado se restaura desde el documento canónico cuando la
  // correspondencia es demostrable; si no, null: se conserva el documento
  // vigente (sin versión, sin reintento automático).
  // (Se evalúa al usarse: la edición del referente se decide más adelante.)
  const conservacionDelTurno = () => !!edicionDelReferente && !!referente && conservacionSolicitada(String(mensaje ?? '')) && reactivosDe(referente.texto).length > 0
  const protegerConservacion = (texto: string, ruta: string, etapa: 'generado' | 'consolidado'): string | null => {
    if (!referente || !conservacionDelTurno()) return texto
    if (reactivosConservados(referente.texto, texto)) {
      if (etapa === 'generado') console.log(`[CONSERVACION] ruta=${ruta} etapa=${etapa} conservado=si`)
      return texto
    }
    const r = restaurarConservados(referente.texto, texto)
    console.log(`[CONSERVACION] ruta=${ruta} etapa=${etapa} conservado=no restaurados=${r ? r.restaurados.join(',') || '-' : '-'} decision=${r ? 'restaurado' : 'documento_vigente'}`)
    return r ? r.texto : null
  }
  // anterior: snapshot del documento editado (revisión semántica incremental).
  const observarPrecision = (texto: string, citas: Cita[], aceptadas: Set<string>, ruta: 'documento' | 'chat', anterior: string | null = null) => {
    if (evidenciaAcervo) {
      try { console.log(lineaPrecision(metricasPrecision(analizarRiesgo(texto, citas, aceptadas)), { ruta, evidencia: evidenciaAcervo.piezas.length })) } catch { /* observación: nunca afecta el turno */ }
    }
    // Una sola observación por material, con la MISMA evidencia evaluada que el modo operativo.
    if (observacionActiva() && !observacionDelTurno) observacionDelTurno = { texto, ruta, contexto: contextoEducativoDelTurno, evidencia: evidenciaAcervo, perfil: perfilContenidoDelTurno, citas, aceptadas, evaluadas: (() => { try { return evaluarEvidencias([...evidenciasDelAcervo(citas), ...evidenciasWebDelTurno(new Set(resultadosOficiales.keys()), texto)], texto).evaluadas } catch { return [] } })(), turno: identidadTurno ? { turnoId: identidadTurno.turnoId, ejecucionId: identidadTurno.ejecucionId } : null, anterior }
  }
  // Presentación de la evidencia canónica en que se basa una respuesta del
  // modelo (continuidad u orientación): se emite al cierre, tras las fuentes.
  let presentacionDelTurno: Presentacion | null = null
  // Consulta normativa fundamentada (3B-3b): evidencia del turno y filtro
  // del streaming. null en cualquier otro turno (sin costo adicional).
  let normativaDelTurno: { paquete: Paquete; filtro: FiltroNormativo; via: string; recuperacionMs: number } | null = null
  // Instrumentación de TODO turno con modelo (ruta, llamadas, tokens, caché,
  // búsquedas) y fuentes oficiales externas confirmadas por la búsqueda.
  let rutaDelTurno = 'general'
  const usoDelTurno = { llamadas: 0, entrada: 0, salida: 0, cacheLectura: 0, cacheEscritura: 0, busquedas: 0 }
  let salidaPrevia = 0
  const registrarUso = (event: { type: string; message?: { usage: { input_tokens: number; output_tokens: number; cache_read_input_tokens?: number | null; cache_creation_input_tokens?: number | null } }; usage?: { output_tokens: number; server_tool_use?: { web_search_requests?: number } | null } }) => {
    if (event.type === 'message_start' && event.message) {
      const u = event.message.usage
      usoDelTurno.llamadas++
      usoDelTurno.entrada += u.input_tokens
      usoDelTurno.cacheLectura += u.cache_read_input_tokens ?? 0
      usoDelTurno.cacheEscritura += u.cache_creation_input_tokens ?? 0
      salidaPrevia = usoDelTurno.salida
    }
    if (event.type === 'message_delta' && event.usage) {
      usoDelTurno.salida = salidaPrevia + event.usage.output_tokens
      usoDelTurno.busquedas += event.usage.server_tool_use?.web_search_requests ?? 0
    }
  }
  const resultadosOficiales = new Map<string, string>()
  const citadasOficiales = new Set<string>()
  // Citas web del turno: nativas (web_search_result_location) y marcas que el
  // modelo escribió como texto en su lugar (no resolubles: solo se retiran).
  let resultadosBusqueda = 0
  let citasNativas = 0
  const marcasWeb: MarcasCitaWeb = { detectadas: 0, retiradas: 0 }
  const sinMarcasWeb = (t: string, resultados = resultadosBusqueda) => { if (!resultados) return t; const r = quitarMarcasCitaWeb(t, resultados); marcasWeb.detectadas += r.detectadas; marcasWeb.retiradas += r.retiradas; return r.texto }
  // Verificación determinista de las fuentes de la búsqueda (sin IA): se
  // inicia al llegar los resultados, en paralelo con la respuesta.
  const inspecciones = new Map<string, Inspeccion>()
  const inspeccionesEnCurso: Promise<void>[] = []
  const MAX_INSPECCIONES = 6
  // Resultados reales de una búsqueda (dominio oficial): se registran y, en
  // consulta oficial, se inicia su verificación. Mismo criterio para el
  // streaming y para la respuesta completa del CASO 3.
  const registrarResultadosBusqueda = (resultados: { url: string; title: string }[]) => {
    resultadosBusqueda += resultados.length
    for (const r of resultados) if (esDominioOficial(r.url)) resultadosOficiales.set(r.url, r.title)
    if (!requiereConsultaOficial) return
    const nuevas = resultados.map((r) => r.url).filter((u) => esDominioOficial(u)).sort((a, b) => rangoDeFuente(b) - rangoDeFuente(a)).slice(0, Math.max(0, MAX_INSPECCIONES - inspeccionesEnCurso.length))
    for (const url of nuevas) inspeccionesEnCurso.push(inspeccionarFuente(url, AbortSignal.timeout(12_000)).then((i) => { inspecciones.set(url, i) }, (e) => console.log(`[FUENTES_EXTERNAS] inspeccion_fallida host=${new URL(url).hostname} motivo=${e instanceof Error ? e.message.slice(0, 60) : 'desconocido'}`)))
  }
  // Consulta oficial externa: fuentes verificadas = resultados oficiales
  // reales que la respuesta cita (nunca URLs escritas por el modelo).
  // Devuelve el aviso de versión, si lo hay.
  const cerrarFuentesExternas = async (respuesta: string): Promise<string | null> => {
    if (!requiereConsultaOficial) return null
    const consultadoEn = new Date().toISOString()
    // Espera acotada a las verificaciones en curso; lo no verificado a
    // tiempo no se presenta como verificado.
    const inicioEspera = Date.now()
    if (inspeccionesEnCurso.length) await Promise.race([Promise.allSettled(inspeccionesEnCurso), new Promise((r) => setTimeout(r, 4_000))])
    const seleccion = seleccionarFuentesExternas({ resultados: resultadosOficiales, citadas: citadasOficiales, inspecciones, respuesta, historico: pideHistorico(String(mensaje ?? '')), consultadoEn })
    console.log(`[FUENTES_EXTERNAS] resultados=${resultadosOficiales.size} citadas=${citadasOficiales.size} inspeccionadas=${inspecciones.size}/${inspeccionesEnCurso.length} espera_ms=${Date.now() - inicioEspera} mostradas=${seleccion.fuentes.length} version_fuente=${seleccion.versionFuente ?? '-'} version_respuesta=${seleccion.versionRespuesta ?? '-'} descartadas=${seleccion.descartadas.map((d) => `${d.motivo}:${d.host}`).join(',') || '-'}`)
    // Las citas de una URL con el mismo archivo que otra respaldan a la que se muestra.
    for (const b of bloquesWeb.values()) for (const c of b.citas) c.url = seleccion.equivalentes.get(c.url) ?? c.url
    fuentesDelTurno = [...fuentesDelTurno, ...seleccion.fuentes]
    return seleccion.aviso
  }
  // Documentos de referencia nombrados en la respuesta y no consultados:
  // identificados y verificados, presentados como mencionados (no como fundamento).
  const agregarReferenciasMencionadas = (respuesta: string) => {
    if (!turnoConReferencias || !catalogoDelTurno?.length || !respuesta) return
    const consultados = new Set(fuentesDelTurno.flatMap((f) => (f.tipo === 'referencia_oficial' ? [f.documentoId] : [])))
    const mencionados = resolverMenciones(respuesta, catalogoDelTurno).filter((d) => !consultados.has(d.id))
    if (mencionados.length) fuentesDelTurno = [...fuentesDelTurno, ...mencionados.map((d) => fuenteMencionada(d, new Date().toISOString()))]
  }
  let textoDelModelo = ''
  let procedenciaAnterior: 'cargada' | 'no_cargada' | 'vigente' | null = null
  // Ver "Consultar información oficial vigente de la SEP" — true solo si
  // el Clasificador de Nivel 0 (regla 18) autorizó este turno específico
  // para usar la herramienta de búsqueda oficial. Declarado en este
  // scope (antes del try) para que parametrosClaude, más abajo, pueda
  // leerlo sin importar qué pasó dentro del bloque del clasificador.
  let requiereConsultaOficial = false
  // Subtemas que la consulta oficial debe complementar (cobertura parcial del acervo).
  let complementoOficial = ''
  // Generación de material educativo en este turno (política de fuentes).
  let materialDelTurnoFuentes = false
  // Documentos oficiales de referencia (lib/vigilancia/referencias): turno
  // conversacional que puede citarlos (no un documento generado) y el
  // catálogo cargado para resolver sus menciones al terminar.
  let turnoConReferencias = false
  let catalogoDelTurno: DocumentoReferencia[] | null = null
  // Documento oficial de referencia al que se refiere una anáfora resuelta
  // por la consulta normativa (fuente de una consulta ordinaria anterior).
  let referenteOficialDelTurno: FuenteReferenciaOficial | null = null
  // Formato de archivo del turno: el pedido por la interfaz o, con referente,
  // el que decida Nivel0 para el resultado de una edición (CASO 3).
  let tipoHerramientaEfectivo = tipoHerramientaSolicitado
  // El archivo de un documento nuevo lo decidió Nivel0 (formatos_documento,
  // regla 29): la entrega del CASO 3 ya no depende del título que elija el
  // modelo, solo de la integridad de lo redactado (esDocumentoNuevoEntregable).
  let archivoDecididoPorNivel0 = false
  // Corrección funcional de C-005 — vista previa descargable de la
  // hoja de evaluación mientras el borrador de planeación TODAVÍA NO
  // se aprueba. Declarado aquí (antes del try del clasificador) para
  // que el bloque de streaming, mucho más abajo, pueda leerlo sin
  // importar qué pasó dentro de ese try — mismo criterio ya usado por
  // requiereConsultaOficial.
  let esTurnoDeBorradorPlaneacion = false
  // Ajuste de una planeación guardada en este turno (Hito 2, etapa 3a).
  type AjusteDelTurno = { base: BaseAjuste; instruccion: string; avisoBase: string | null; conversacionId: string | null; referencia?: ReferenciaAjuste; formato: FormatoAjuste | null; formatoHeredado?: FormatoAjuste | null }
  // Se asigna también desde los ejecutores de ajuste (cierres): sin estrechar a null.
  let ajusteDelTurno = null as AjusteDelTurno | null
  // Regla 33 de Nivel 0: el ajuste cambia el propósito pedagógico (admite nueva selección curricular).
  let cambiaPropositoDelTurno = false
  // Contexto curricular cargado en este turno (solo servidor): con él se
  // validan, al terminar el streaming, las referencias que citó el modelo.
  let curricularDelTurno: ResultadoContextoCurricularPlaneacion | null = null
  // Programación que decidió el servidor (única autoridad sobre las fechas).
  let programacionDelTurno: ProgramacionServidor | null = null
  // Cotejo documental de los contenidos y PDA del borrador contra el programa
  // oficial de su nivel y fase (lib/planeacion/cotejoCurricularServidor.ts).
  let fuenteCotejoDelTurno: FuenteAcervo | null = null
  const cotejarBorrador = async (textoModelo: string): Promise<CotejoCurricular | null> => {
    if (!curricularDelTurno) return null
    try {
      return await cotejarSeleccionCurricular(supabaseRAG, curricularDelTurno.contextoCurricular, elementosCotejablesDelBorrador({ textoModelo, curricular: curricularDelTurno }), curricularDelTurno.candidatosGrupo.flatMap((c) => (c.tituloContenido ? [c.tituloContenido] : [])))
    } catch (e) {
      console.error('[COTEJO_CURRICULAR] falla (sin cotejo):', (e as Error).message)
      return null
    }
  }
  // Ajuste de una planeación guardada sin sesión resuelta: se dice; nunca
  // cae en la edición convencional del texto del cliente.
  if (!sesion && (ajusteDesdeEdicion || continuacionAjuste || formatoDelAjuste)) {
    return respuestaTexto('No pude preparar el ajuste de la planeación en este momento. Intenta de nuevo en unos segundos.')
  }
  if (supabaseUser && userId && sesion) {
    try {
      // Últimos turnos reales — solo para que el clasificador pueda
      // resolver una confirmación breve ("sí") como continuación de su
      // propia pregunta "¿Te refieres a...?" del turno anterior (ver
      // regla 13 en clasificadorNivel0.ts). No es historial "de
      // edición" (esEdicionDocumento), así que no aplica ese riesgo.
      // Orden inequívoca de aprobar con un borrador de planeación en ESTA
      // conversación: mismo detector que el cliente (ver
      // detectarAprobarPlaneacion) y sin pasar por el modelo — ver
      // clasificacionAprobarPlaneacion.
      // Desde el documento activo, la orden ya se decidió arriba (ordenAprobarEnEdicion).
      const ordenAprobarPlaneacion = esEdicionDocumento ? ordenAprobarEnEdicion : detectarAprobarPlaneacion(String(mensaje ?? ''), {
        hayBorradorPlaneacion: historialMensajes.some((h) => h.role === 'assistant' && esBorradorPlaneacion(h.content)),
      })
      if (ordenAprobarEnEdicion) console.log('[PLANEACION_APROBAR] orden de aprobación desde el documento activo — sin clasificador')
      // Ajuste de una planeación GUARDADA (Hito 2, etapa 3a): el referente
      // se resuelve aquí, sin clasificador — instrucción pendiente de una
      // aclaración ("la 2", "sí"), edición de la planeación consultada o
      // "cambia…/modifica…" (nombre, último documento, referencia
      // persistida; docente y grupo activo). Nunca cae en crear una
      // planeación nueva. Un borrador en curso conserva su edición normal.
      // Ejecutores del ajuste de una planeación guardada (Hito 2): los usan la
      // vía anterior (antes del clasificador) y la decisión de Nivel0 sobre el
      // referente (después). Devuelven la respuesta a entregar, o null si el
      // ajuste quedó listo en ajusteDelTurno.
      const aplicarContinuacionAjuste = async (continuacion: { previo: string; origen: AjusteRegistrado; instruccion: string }, conversacionAjuste: string | null): Promise<Response | null> => {
        const { origen, previo } = continuacion
        const base = origen.grupoId === sesion.grupo_activo_id ? await baseDeVersion(supabaseUser, origen.planeacionId, origen.grupoId, origen.versionBase) : null
        const resumenPrevio = extraerResumenBorrador([{ role: 'assistant', content: previo }])
        if (!base || !resumenPrevio) return respuestaTexto(MENSAJE_AJUSTE_SIN_IDENTIDAD)
        ajusteDelTurno = { base, instruccion: continuacion.instruccion, avisoBase: null, conversacionId: conversacionAjuste, referencia: { contenido: previo, estructura: estructuraDesdeResumen(resumenPrevio) }, formato: formatoDelAjuste, formatoHeredado: origen.formatoSolicitado ?? null }
        mensajeConDocumento = continuacion.instruccion
        console.log(`[PLANEACION_AJUSTE] continuación del ajuste de la versión ${base.numero}`)
        return null
      }
      const aplicarResolucionAjuste = async (resolucion: ResolucionAjuste | null, conversacionAjuste: string | null): Promise<Response | null> => {
        // Con aclaración pendiente, el formato pedido queda con la instrucción.
        if (resolucion?.tipo === 'texto' && formatoDelAjuste) await anotarFormatoPendiente(supabaseUser, conversacionAjuste, formatoDelAjuste)
        if (resolucion?.tipo === 'texto') return respuestaTexto(resolucion.texto)
        if (resolucion?.tipo !== 'ajuste') return null
        const base = await baseVigente(supabaseUser, resolucion.planeacion)
        if (!base) return respuestaTexto(`«${resolucion.planeacion.nombre}» es una planeación anterior y no tengo su texto completo guardado, así que no puedo ajustarla con seguridad.`)
        const avisoBase = avisoCicloAjuste ?? (resolucion.numeroConsultado !== null && resolucion.numeroConsultado !== base.numero ? `Estabas viendo la versión ${resolucion.numeroConsultado}; el ajuste parte de la versión vigente (${base.numero}).` : null)
        ajusteDelTurno = { base, instruccion: resolucion.instruccion, avisoBase, conversacionId: conversacionAjuste, formato: formatoDelAjuste ?? resolucion.formato ?? null }
        await guardarReferenciaPlaneacion(supabaseUser, conversacionAjuste, { planeacionId: base.planeacion.id, numero: base.numero, opciones: [] })
        // El modelo recibe SOLO la instrucción; la base va en el contexto (nunca el texto del cliente).
        mensajeConDocumento = resolucion.instruccion
        console.log(`[PLANEACION_AJUSTE] ajuste de la versión ${base.numero}`)
        return null
      }
      // Con un referente (documento activo enviado tal cual), la intención la
      // decide Nivel0: aquí solo se continúa una tarea pendiente (una
      // aclaración ya abierta); el detector de verbos queda para la vía
      // anterior y para los turnos sin documento activo.
      const decideNivel0 = !!referente && !esEdicionDocumento
      // Solicitud LIBRE de modificar una planeación guardada sin documento activo:
      // aquí solo se resuelve su IDENTIDAD (solo lectura; si hay que aclarar cuál,
      // se pregunta sin IA). La instrucción la interpreta Nivel0 con esa versión
      // vigente como documento activo, y el ajuste se ejecuta después.
      let ajusteCandidato = null as { resolucion: Extract<ResolucionAjuste, { tipo: 'ajuste' }>; base: BaseAjuste } | null
      if (sesion.grupo_activo_id && !ordenAprobarPlaneacion) {
        const conversacionAjuste = await conversacionPropia()
        let resolucion: ResolucionAjuste | null = null
        if (continuacionAjuste) {
          const r = await aplicarContinuacionAjuste(continuacionAjuste, conversacionAjuste)
          if (r) return r
        } else if (ajusteDesdeEdicion) resolucion = await ajusteDesdeConsultada(supabaseUser, sesion.grupo_activo_id, conversacionAjuste, ajusteDesdeEdicion.planeacionId, ajusteDesdeEdicion.instruccion)
        else if (!esEdicionDocumento) {
          resolucion = await resolverAjustePendiente({ sb: supabaseUser, grupoId: sesion.grupo_activo_id, conversacionId: conversacionAjuste, mensaje: String(mensaje ?? ''), historial: historialMensajes, hoy: fechaISOHoy(zonaHoraria) })
          const libre = !resolucion && !decideNivel0 && pideModificar(String(mensaje ?? '')) ? await resolverModificacionGuardada({ sb: supabaseUser, grupoId: sesion.grupo_activo_id, conversacionId: conversacionAjuste, historial: historialMensajes, mensaje: formatoDelAjuste ? sinPeticionDeFormato(String(mensaje ?? '')) : String(mensaje ?? ''), voz: channel === 'voice', zonaHoraria }) : null
          const baseLibre = libre?.tipo === 'ajuste' ? await baseVigente(supabaseUser, libre.planeacion) : null
          if (libre?.tipo === 'ajuste' && baseLibre) ajusteCandidato = { resolucion: libre, base: baseLibre }
          else resolucion = resolucion ?? libre
        }
        const r = await aplicarResolucionAjuste(resolucion, conversacionAjuste)
        if (r) return r
      }
      // Solicitud compuesta o continuación de un ajuste que no se pudo
      // resolver (p. ej. sin grupo activo): se dice, nunca se cae en
      // convertir el texto del cliente ni en generar un archivo.
      if ((formatoDelAjuste || continuacionAjuste || ajusteDesdeEdicion) && !ajusteDelTurno && !ajusteCandidato) {
        return respuestaTexto(mensajeGrupoNoDisponible(sesion) ?? (continuacionAjuste || ajusteDesdeEdicion ? 'No pude preparar el ajuste de la planeación en este momento. Intenta de nuevo en unos segundos.' : 'No encontré esa planeación guardada en tu grupo activo. Dime su nombre como aparece en Planeación.'))
      }

      // RESOLUCIÓN DOCUMENTAL — continuación de una aclaración sobre cuál
      // documento que el servidor guardó con su ÚLTIMO mensaje (opciones
      // cerradas validadas por completar_turno_chat): la elección se toma de
      // esa copia canónica y se atiende la instrucción ORIGINAL sobre el
      // documento elegido. Una solicitud nueva y completa no es la respuesta.
      let documentoElegido: OpcionDocumento | null = null
      // Operación de EDICIÓN pendiente (mismo contrato, ampliado): la elección
      // solo fija el objetivo; la instrucción, el alcance, las restricciones y
      // el formato son los guardados. «aclaracionSinElegir»: la respuesta no
      // elige de forma inequívoca; la interpreta Nivel0 (sin otro clasificador).
      let edicionElegida: { aclaracion: AclaracionPendiente; opcion: OpcionDocumento; objetivo: string } | null = null
      let aclaracionSinElegir: AclaracionPendiente | null = null
      // Solo se lee el estado autoritativo si el último mensaje del ASISTENTE que
      // trae el cliente es esa pregunta (aunque después haya mensajes del docente
      // de turnos fallidos); evita lecturas por mensaje. La autoridad es la base.
      const ultimoDelAsistente = [...historialMensajes].reverse().find((h) => h.role === 'assistant')
      const respondeAclaracion = !!ultimoDelAsistente && PREFIJOS_ACLARACION_SERVIDOR.some((p) => String(ultimoDelAsistente.content ?? '').includes(p))
      if (respondeAclaracion && !esEdicionDocumento && !finalizarArchivo && !formatoEntrega && supabaseUser && String(mensaje ?? '').trim().split(/\s+/).length <= 12 && !pideOperacionDocumento(String(mensaje ?? ''))) {
        const conversacionAclaracion = await conversacionPropia()
        // Estado AUTORITATIVO (turnos_chat), no un conteo de mensajes: una falla
        // técnica de un turno no consume ni cancela la operación; si el estado no
        // se puede recuperar con certeza, no se modifica nada ni se reconstruye
        // la operación por inferencia.
        const estado = conversacionAclaracion ? await estadoAclaracionPendiente(supabaseUser, conversacionAclaracion) : { estado: 'incierta' as const, motivo: 'sin_conversacion' }
        if (estado.estado === 'incierta') {
          console.log(`[ACLARACION] estado no recuperable motivo=${estado.motivo} — sin cambios ni inferencia`)
          return respuestaTexto(MENSAJE_OPERACION_NO_RECUPERABLE)
        }
        const pendiente: AclaracionPendiente | null = estado.estado === 'pendiente' ? { contrato: estado.contrato, mensajeId: estado.mensajeId, turnoId: estado.turnoId } : null
        const contrato = pendiente?.contrato
        const eleccion = contrato ? respuestaAclaracionDocumento(String(mensaje ?? ''), contrato.opciones.map((o) => o.titulo)) : null
        if (pendiente && contrato && typeof eleccion === 'number') {
          if (contrato.operacion) {
            const preparada = await prepararEdicionPendiente(pendiente, contrato.opciones[eleccion])
            if (typeof preparada === 'string') return respuestaTexto(preparada)
            edicionElegida = { aclaracion: pendiente, opcion: contrato.opciones[eleccion], objetivo: preparada.objetivo }
            mensajeConDocumento = contrato.instruccion
            console.log(`[EDICION] operación pendiente continuada · via=eleccion opcion=${eleccion + 1}/${contrato.opciones.length} operacion=${contrato.operacion.cambio.operacion}`)
          } else {
            const elegido = contrato.opciones[eleccion]
            documentoElegido = elegido
            console.log(`[DOCUMENTO] aclaración continuada · fuente=${elegido.fuente} opcion=${eleccion + 1}/${contrato.opciones.length}`)
          }
          mensaje = contrato.instruccion
        } else if (contrato && eleccion === 'imprecisa') {
          // Elige más de una opción: se repite la misma pregunta (mismo contrato).
          console.log(`[${contrato.operacion ? 'EDICION' : 'DOCUMENTO'}] aclaración sin elección (imprecisa) — se repite la pregunta`)
          return ofrecerAclaracion(contrato)
        } else if (contrato && respuestaAPropuesta(String(mensaje ?? '')) === 'cancelar') {
          // Cancelación explícita (la misma lectura de las propuestas pendientes):
          // nada cambia y la aclaración deja de estar vigente con este mensaje.
          console.log(`[${contrato.operacion ? 'EDICION' : 'DOCUMENTO'}] aclaración cancelada por el docente`)
          return respuestaTexto(MENSAJE_ACLARACION_CANCELADA)
        } else if (pendiente) aclaracionSinElegir = pendiente
      }

      // Consulta inequívoca de planeaciones guardadas (Hito 2): sin
      // modelo. Elegir de una lista ("la 2") solo si la última respuesta
      // fue esa pregunta; pedir otra versión, solo con una planeación en
      // contexto en esta conversación.
      const textoConsulta = consultaDesdeEdicion ?? (!esEdicionDocumento ? String(mensaje ?? '') : null)
      let consultaPlaneacion = textoConsulta !== null && !ordenAprobarPlaneacion && !ajusteDelTurno && !ajusteCandidato ? detectarConsultaPlaneacion(textoConsulta, sesion.fecha_actual) : null
      if (consultaPlaneacion?.tipo === 'seleccion' && !ultimaRespuestaEsPregunta(historialMensajes)) consultaPlaneacion = null
      if (consultaPlaneacion?.tipo === 'seleccion' || consultaPlaneacion?.tipo === 'version') {
        const referencia = await leerReferenciaPlaneacion(supabaseUser, await conversacionPropia())
        const aplica = consultaPlaneacion.tipo === 'seleccion' ? (referencia?.opciones.length ?? 0) > 0 : !!referencia?.planeacionId
        if (!aplica) consultaPlaneacion = null
      }
      // Sin nombrarla ("Muéstrame la planeación", "Enséñamela"): la planeación
      // guardada de esta conversación (planeacion_activa), en su versión
      // vigente; con un ajuste realmente pendiente, se aclara. Sin IA.
      if (!consultaPlaneacion && textoConsulta !== null && !ordenAprobarPlaneacion && !ajusteDelTurno && !ajusteCandidato && esConsultaDocumentoActual(textoConsulta)) {
        const contextual = await resolverConsultaContextual(supabaseUser, userId, await conversacionPropia(), historialMensajes)
        if (contextual?.tipo === 'aclaracion') return respuestaTexto(contextual.texto)
        if (contextual?.tipo === 'vigente') consultaPlaneacion = { tipo: 'version', version: 'vigente' }
      }
      // PRECEDENCIA: una petición por NOMBRE nunca la decide el detector (que
      // falte en la conversación no prueba que sea consultar lo guardado: puede
      // pedir una versión, restringir, convertir o derivar). El detector solo
      // aporta el nombre y la versión; decide Nivel0 y la resolución documental
      // busca en la conversación y en las planeaciones aprobadas. Las consultas
      // de colección (listado, periodo, actual, última) siguen deterministas.
      let historialDocumental: { mensajes: MensajeConversacion[]; completo: boolean } | null = null
      let candidatoPorNombre: { nombre: string; version: VersionSolicitada | null } | null = null
      if (documentoElegido || edicionElegida) consultaPlaneacion = null
      if (consultaPlaneacion?.tipo === 'por_nombre' && supabaseUser) {
        candidatoPorNombre = { nombre: consultaPlaneacion.nombre, version: consultaPlaneacion.version }
        console.log('[PLANEACION_CONSULTA] por_nombre — parámetros al resolutor; decide Nivel0')
        consultaPlaneacion = null
      }
      // Pregunta sobre el contenido de la planeación abierta (no es consulta
      // de planeaciones ni pide volver a mostrarla): el modelo recibe la
      // pregunta y el texto canónico de la versión, nunca el prompt de edición.
      const preguntaContenido = !consultaPlaneacion && !ajusteDelTurno && !ajusteCandidato && !ordenAprobarPlaneacion ? preguntaSobreVersion : null
      if (preguntaContenido) {
        mensajeConDocumento = mensajeSobreVersion(preguntaContenido.pregunta, preguntaContenido.numero, preguntaContenido.contenido)
        console.log(`[PLANEACION_CONSULTA] pregunta sobre la versión ${preguntaContenido.numero} — sin clasificador`)
      }
      // Respuesta a una aclaración de cantidad pendiente («tres»): si la
      // aclaración identifica el documento sin ambigüedad y el mensaje solo
      // indica la cantidad, se resuelve sin clasificador (misma continuación
      // existente). Cualquier otra respuesta sigue el flujo normal.
      const continuacionAcademica = continuacionDeAclaracion(historialMensajes, esEdicionDocumento ? instruccionDeEdicion(String(mensaje ?? '')) ?? '' : String(mensaje ?? ''))
      const identidadContinuacion = continuacionAcademica?.operacion && !ajusteDelTurno && !ajusteCandidato && !ordenAprobarPlaneacion && !consultaPlaneacion && !preguntaContenido
        ? identidadDeAclaracion(historialMensajes[historialMensajes.length - 1]?.content ?? '', sesion.alumnos_del_grupo_activo)
        : null
      // Consulta canónica inequívoca (total de alumnos, incidencias de un
      // alumno identificado): sin clasificador ni llamada conversacional; la
      // responde la herramienta de módulo de siempre (lib/chat/consultaCanonica.ts).
      const ultimoTurno = historialMensajes[historialMensajes.length - 1]
      // Asistencia de la respuesta anterior (procedencia confirmada), solo si
      // es del grupo activo: base de las continuaciones («¿y el mes pasado?»).
      const referenteAsistencia = referenteAnterior?.tipo === 'asistencia' && referenteAnterior.grupoId === sesion.grupo_activo_id ? referenteAnterior : null
      const consultaCanonica = !ajusteDelTurno && !ajusteCandidato && !ordenAprobarPlaneacion && !consultaPlaneacion && !preguntaContenido && !identidadContinuacion
        ? detectarConsultaCanonica(String(mensaje ?? ''), {
            alumnos: sesion.alumnos_del_grupo_activo,
            grupoActivo: Boolean(sesion.grupo_activo_id) && !sesion.grupo_no_disponible,
            hayAdjuntos: tieneImagenAdjunta || Boolean(tipoDocumentoAdjunto),
            hayDocumentoActivo: Boolean(referente || finalizarArchivo || formatoEntrega),
            esEdicion: Boolean(esEdicionDocumento),
            ultimoMensajeAsistente: ultimoTurno?.role === 'assistant' ? String(ultimoTurno.content ?? '') : null,
            hoy: sesion.fecha_actual,
            referenteAsistencia,
          })
        : null
      // Perfil docente (lib/chat/perfilDocenteChat.ts), sin IA: la respuesta
      // inmediata a una propuesta de cambio de perfil se valida en el
      // servidor (acción pendiente de ESTA conversación, misma propuesta,
      // vigente); pedir otro grupo activo recibe la limitación sin cambiar datos.
      const otroFlujo = ajusteDelTurno || ordenAprobarPlaneacion || consultaPlaneacion || preguntaContenido || identidadContinuacion || consultaCanonica || esEdicionDocumento
      const respuestaPropuesta = !otroFlujo && ultimoTurno?.role === 'assistant' ? respuestaAPropuesta(String(mensaje ?? '')) : null
      if (respuestaPropuesta) {
        const conversacion = await conversacionPropia()
        const pendiente = conversacion ? await leerPropuestaPerfil(supabaseRAG, conversacion, userId) : null
        if (conversacion && pendiente && respondeALaPropuesta(pendiente, String(ultimoTurno?.content ?? ''))) {
          telemetriaUso.fijarClasificacion('actualizar_perfil_docente', 'determinista')
          if (respuestaPropuesta === 'cancelar') {
            const r = await cancelarCambioPerfil(supabaseUser, conversacion, pendiente)
            return respuestaTexto(r === 'cancelada' ? TEXTO_PERFIL_CANCELADO : r === 'no_vigente' ? TEXTO_PROPUESTA_NO_VIGENTE : TEXTO_PERFIL_ERROR)
          }
          // Transacción única en la base: consumo de ESTA propuesta (id) y
          // actualización del perfil; si la escritura falla, nada cambia.
          const r = await confirmarCambioPerfil(supabaseUser, conversacion, pendiente)
          if (r === 'vencida') return respuestaTexto(TEXTO_PROPUESTA_VENCIDA)
          if (r === 'no_vigente') return respuestaTexto(TEXTO_PROPUESTA_NO_VIGENTE)
          if (r === 'error') {
            console.error('[PERFIL] la confirmación no se aplicó (transacción revertida)')
            return respuestaTexto('No fue posible actualizar tu perfil en este momento. No se guardó ningún cambio y la propuesta sigue pendiente; vuelve a responder «sí» en unos segundos.')
          }
          const perfilNuevo = { grado: pendiente.grado, grupo: pendiente.grupo }
          console.log(`[PERFIL] actualizado tras confirmación explícita — grado=${perfilNuevo.grado ?? '(sin cambio)'} grupo=${perfilNuevo.grupo ?? '(sin cambio)'}`)
          // [[PERFIL_ACTUALIZADO]]: el cliente vuelve a leer perfiles_docentes.
          return respuestaTexto(`${textoPerfilActualizado(perfilNuevo)}\n[[PERFIL_ACTUALIZADO]]`)
        }
      }
      if (!otroFlujo && !tieneImagenAdjunta && !tipoDocumentoAdjunto && pideCambiarGrupoActivo(String(mensaje ?? ''))) {
        telemetriaUso.fijarClasificacion('conversacion_general', 'determinista')
        console.log('[PERFIL] petición de cambiar el grupo activo — limitación informada, sin cambios')
        const grupoActivo = [sesion.grupo_activo_grado, sesion.grupo_activo_letra].filter(Boolean).join(' ') || null
        return respuestaTexto(textoLimitacionGrupoActivo(grupoActivo))
      }
      // Candidato del documento que el mensaje parece NOMBRAR (parámetros
      // deterministas: tipo, nombre u orden; nunca la decisión): su mapa va a
      // Nivel0 en la MISMA llamada para que el alcance de una edición use los
      // identificadores de ese documento y no los del activo.
      let candidatoMencionado: { id: string; texto: string } | null = null
      if (!esEdicionDocumento && !finalizarArchivo && !formatoEntrega && supabaseUser && !nombraDocumentoAcademico(String(mensaje ?? ''))) {
        const texto = String(mensaje ?? '')
        const destino = destinoNombrado(texto)
        const nombre = candidatoPorNombre?.nombre ?? (identificadorDeDocumento(texto).join(' ') || null)
        const nombraOtro = !referente || !!candidatoPorNombre || !!documentoElegido || !!destino?.ordinal || nombraOtroDocumento(texto, referente.texto) || (!!destino && destino.tipos.length === 1 && !tituloNombraTipo(referente.texto, destino.tipos[0]))
        if ((destino || candidatoPorNombre || documentoElegido?.fuente === 'conversacion') && nombraOtro) {
          const conversacionCandidato = await conversacionPropia()
          if (conversacionCandidato) {
            historialDocumental = historialDocumental ?? await cargarHistorialCanonico(supabaseUser, conversacionCandidato)
            const mensajesCandidato = historialDocumental.mensajes
            const lista = !historialDocumental.completo ? []
              : documentoElegido?.fuente === 'conversacion' ? documentosDeConversacion(mensajesCandidato).filter((d) => d.id === documentoElegido!.id || d.raiz === documentoElegido!.id).map((d) => ({ id: d.id }))
              : candidatosNombrados(mensajesCandidato, { tipo: candidatoPorNombre ? 'planeacion' : destino && destino.tipos.length === 1 ? destino.tipos[0] : null, nombre, ordinal: destino?.ordinal ?? null })
            const unico = lista.length === 1 && lista[0].id !== referente?.id ? mensajesCandidato.find((m) => m.id === lista[0].id) : undefined
            const textoCandidato = unico ? contenidoDocumentoDe(unico) : null
            if (unico && textoCandidato) candidatoMencionado = { id: unico.id, texto: textoCandidato }
          }
        }
      }
      // La identidad del documento activo (lecturas con RLS) se resuelve en
      // paralelo con Nivel0; la usan la precedencia del referente y la ruta.
      if (referente && !esEdicionDocumento) void identidadDelActivo()
      cancelacion.etapa('clasificacion')
      // Nivel0 clasifica lo que dijo el docente, nunca el prompt de
      // generación: en una edición, el mensaje es el prompt de edición
      // (documento completo + «Devuelve el documento COMPLETO…»), que el
      // clasificador obedecía en vez de responder su JSON. El documento ya
      // está en los últimos turnos; la generación sigue usando el mensaje.
      const mensajeParaNivel0 = esEdicionDocumento ? instruccionDeEdicion(String(mensaje ?? '')) ?? String(mensaje ?? '') : mensaje
      const clasificacionDelTurno = edicionElegida
        ? clasificacionEdicionPendiente({ cambios: [{ ...edicionElegida.aclaracion.contrato.operacion!.cambio, objetivo: [edicionElegida.objetivo] }] }, edicionElegida.aclaracion.contrato.operacion!.formato ?? null, edicionElegida.aclaracion.contrato.operacion!.formatos ?? [])
        : ajusteDelTurno
        ? clasificacionAjustePlaneacion()
        : ordenAprobarPlaneacion
        ? clasificacionAprobarPlaneacion()
        : consultaPlaneacion
          ? clasificacionConsultaPlaneacion(consultaPlaneacion)
          : preguntaContenido
            ? clasificacionPreguntaPlaneacion()
            : identidadContinuacion
              ? clasificacionContinuacionAcademica(identidadContinuacion)
              : consultaCanonica
                ? clasificacionConsultaCanonica(consultaCanonica)
                : await clasificarNivel0(mensajeParaNivel0, sesion, compactarHistorialConReferente(historialMensajes.slice(-4), referente), medirCliente(client, telemetriaUso, 'clasificacion'), cancelacion.señal, referente ? describirDocumento(referente.texto) : ajusteCandidato ? describirDocumento(ajusteCandidato.base.contenido) : undefined, candidatoMencionado ? describirDocumento(candidatoMencionado.texto) : undefined, referente || ajusteCandidato ? [] : (await respuestasAnterioresPromise).map((r) => ({ ...describirDocumento(r.texto), ...(r.formatos.length ? { archivos: r.formatos } : {}) })))
      // RESOLUCIÓN CONTEXTUAL del referente (documento activo autorizado):
      // Nivel0 ya decidió la relación (regla 24, con la prioridad de la regla
      // 4); el servidor elige el EJECUTOR especializado del tipo de documento.
      // La comprensión es una sola; cambian la persistencia, la aprobación y
      // el versionado de cada tipo:
      // - borrador de planeación: modificar = ajustar el borrador (versión del
      //   borrador al terminar); consultarlo o acompañarlo no lo toca;
      // - planeación GUARDADA mostrada (o su confirmación): modificar = ajuste
      //   de Hito 2 sobre la versión vigente; entregar = el original de esa
      //   versión; consultar = respuesta sobre su texto canónico;
      // - borrador de AJUSTE de una guardada: su ciclo de vida de Hito 2
      //   (publicado, pendiente u obsoleto).
      let clasificacion = clasificacionDelTurno
      // Solicitudes ADICIONALES del mismo mensaje (regla 32, lib/asistente/
      // solicitudCompuesta.ts): se resuelven UNA vez, al cerrar la respuesta
      // (después de una escritura principal, las consultas ya ven su efecto).
      // Cada consulta lee su periodo de sus propias palabras, no de la principal.
      let adicionalesDelTurno: Promise<ResultadoAdicionales> | null = null
      const hayAdicionales = () => !clasificacion.fallo_tecnico && ((clasificacion.solicitudes_adicionales?.length ?? 0) > 0 || (clasificacion.solicitudes_excedentes?.length ?? 0) > 0)
      const resolverAdicionalesDelTurno = () => adicionalesDelTurno ??= resolverAdicionales(partesAdicionales(clasificacion), async (c, parte) => {
        const r = await resolverHerramientaDeModulo(c, {
          sb: supabaseUser, sesion, userId, zonaHoraria, canal: channel === 'voice' ? 'voice' : 'text',
          conversacionId: c.intencion_principal === 'planeacion_consultar' ? await conversacionPropia() : null,
          mensaje: parte.descripcion || String(mensaje ?? ''),
          alumnoEnPantalla: alumnoEnPantallaDelGrupo(contexto, sesion.alumnos_del_grupo_activo),
          periodoReferido: null,
        })
        return r ? { texto: r.texto, ...(r.fuente ? { fuente: r.fuente } : {}) } : null
      }, clasificacion.solicitudes_excedentes ?? [])
      // Texto de cierre con lo adicional (respuestas y lo que no se hizo).
      const extraDeAdicionales = async () => (hayAdicionales() ? textoDeAdicionales(await resolverAdicionalesDelTurno()) : '')
      const conAdicionales = async (texto: string) => { const extra = await extraDeAdicionales(); return extra ? `${texto}\n\n${extra}` : texto }
      // Formatos de la MISMA versión de planeación (Word y/o PDF), sin IA.
      const formatosDeVersion = (c: ClasificacionNivel0): FormatoVersion[] => {
        const f = formatosDelResultado(c).filter((x): x is FormatoVersion => x === 'word' || x === 'pdf')
        return f.length ? f : ['word']
      }
      // Motor documental de versión (archivosVersion.ts): el mismo snapshot, sin IA.
      const archivosDeVersion = (versionId: string, formatos: FormatoVersion[]) =>
        obtenerArchivosDeVersion(dependenciasArchivoVersion(supabaseRAG), { sb: supabaseUser, docenteId: userId, versionId, formatos, zonaHoraria: zonaHoraria ?? null })
      // Respuesta a una aclaración guardada que no eligió de forma inequívoca:
      // la interpretó Nivel0 en su llamada de siempre (regla 31):
      // - señala UNO de los candidatos de la operación pendiente → se continúa
      //   esa operación (instrucción, alcance y formato guardados);
      // - «cancela» → nada cambia y la aclaración se cierra;
      // - «duda» o «elige» sin señalar uno solo → la misma pregunta (sigue vigente);
      // - sin respuesta a la aclaración y sin otra relación con el documento →
      //   la misma pregunta (dudar o no contestar NUNCA cancela);
      // - cualquier otra solicitud sigue su camino (nunca queda atrapada).
      if (aclaracionSinElegir && !clasificacion.fallo_tecnico) {
        const c = clasificacion
        const contrato = aclaracionSinElegir.contrato
        const etiqueta = contrato.operacion ? 'EDICION' : 'DOCUMENTO'
        const repetir = (motivo: string) => {
          console.log(`[${etiqueta}] aclaración sin elección (${motivo}) — se repite la pregunta`)
          return ofrecerAclaracion(contrato)
        }
        const elegida = c.respuesta_aclaracion !== 'cancela' && c.respuesta_aclaracion !== 'duda' && contrato.operacion && referente && c.relacion_documento_activo === 'modifica' ? opcionPendienteDeAlcance(contrato.opciones, c.alcance_edicion ?? null, referente.texto) : null
        if (elegida) {
          const preparada = await prepararEdicionPendiente(aclaracionSinElegir, elegida)
          if (typeof preparada === 'string') return respuestaTexto(preparada)
          edicionElegida = { aclaracion: aclaracionSinElegir, opcion: elegida, objetivo: preparada.objetivo }
          mensaje = mensajeConDocumento = contrato.instruccion
          clasificacion = clasificacionEdicionPendiente({ cambios: [{ ...contrato.operacion!.cambio, objetivo: [preparada.objetivo] }] }, contrato.operacion!.formato ?? null, contrato.operacion!.formatos ?? [])
          console.log(`[EDICION] operación pendiente continuada · via=nivel0 operacion=${contrato.operacion!.cambio.operacion}`)
        } else if (c.respuesta_aclaracion === 'cancela') {
          console.log(`[${etiqueta}] aclaración cancelada (Nivel0)`)
          return respuestaTexto(MENSAJE_ACLARACION_CANCELADA)
        } else if (c.respuesta_aclaracion === 'duda') return repetir('duda')
        else if (c.respuesta_aclaracion === 'elige' && contrato.operacion) return repetir('eleccion_no_inequivoca')
        else if (!c.respuesta_aclaracion && c.intencion_principal === 'conversacion_general' && (!c.relacion_documento_activo || c.relacion_documento_activo === 'sin_relacion') && !c.documento_referido && String(mensaje ?? '').trim().split(/\s+/).length <= 6) return repetir('sin_respuesta')
      }
      let ajustePorNivel0 = false
      // RESOLUCIÓN DOCUMENTAL UNIFICADA (regla 30): el documento al que se
      // refiere el docente cuando no es el activo, con una sola autoridad
      // (lib/chat/resolucionDocumental.ts). Nivel0 describe la mención; el
      // servidor la identifica en la conversación y en las planeaciones
      // aprobadas (identidad canónica, nunca título) y fija el ANCLA del
      // despachador de versiones. Los documentos académicos (fichas,
      // reportes) siguen su resolución canónica de siempre.
      let anclaNombrada: { id: string; texto: string } | null = null
      let versionNombrada: string | null = null
      // Planeación GUARDADA nombrada por el docente como objeto de la operación
      // (modificarla, descargarla o usarla de base): prevalece sobre un borrador
      // homónimo activo. aviso: la base elegida, solo cuando aporta (había un
      // borrador con cambios sin aprobar).
      let planeacionNombrada: { id: string; nombre: string; operacion: 'modifica' | 'entrega' | 'deriva'; aviso: string | null } | null = null
      {
        const c = clasificacion
        const referido = c.documento_referido && c.documento_referido.tipo !== 'ficha' && c.documento_referido.tipo !== 'reporte' ? c.documento_referido : null
        const mencion: MencionDocumento | null = documentoElegido ? null
          : referido ?? (c.intencion_principal === 'planeacion_consultar' && c.tipo_consulta_planeacion === 'por_nombre' && c.nombre_planeacion_consulta ? { tipo: 'planeacion', nombre: c.nombre_planeacion_consulta, ordinal: null } : null)
          ?? (candidatoPorNombre ? { tipo: 'planeacion', nombre: candidatoPorNombre.nombre, ordinal: null } : null)
        if ((mencion || documentoElegido) && !c.fallo_tecnico && supabaseUser && !nombraDocumentoAcademico(String(mensaje ?? ''))) {
          const conversacionNombrada = await conversacionPropia()
          // Sin conversación remota no hay fuente conversacional (vacía y
          // completa); un vínculo que no se pudo leer la deja incompleta.
          const sinConversacion = !conversacionNombrada && (await vinculoConversacionPromise).estado === 'sin_conversacion'
          historialDocumental = historialDocumental ?? (sinConversacion ? { mensajes: [], completo: true } : await cargarHistorialCanonico(supabaseUser, conversacionNombrada))
          let resolucion: ResolucionNombrada | 'incompleta'
          let buscoGuardadas = false
          if (documentoElegido) {
            const doc = historialDocumental.completo ? documentosDeConversacion(historialDocumental.mensajes).find((d) => d.id === documentoElegido!.id || d.raiz === documentoElegido!.id) : undefined
            resolucion = !historialDocumental.completo ? 'incompleta'
              : documentoElegido.fuente === 'planeacion' ? { tipo: 'planeacion', planeacion: { id: documentoElegido.id, nombre: documentoElegido.titulo, claves: [] } }
              : doc ? { tipo: 'conversacion', documento: { raiz: doc.raiz, id: doc.id, titulo: doc.titulo ?? '' } } : { tipo: 'ninguno' }
          } else {
            const r = conversacionNombrada || sinConversacion ? await resolverDocumentoNombrado(supabaseUser, { conversacionId: conversacionNombrada ?? '', grupoId: sesion.grupo_activo_id ?? null, mencion: mencion!, historial: historialDocumental }) : { completo: false as const }
            resolucion = r.completo ? r.resultado : 'incompleta'
            buscoGuardadas = r.completo && r.buscoGuardadas
          }
          console.log(`[DOCUMENTO] resolución ${resolucion === 'incompleta' ? 'incompleta' : resolucion.tipo}${mencion ? ` tipo=${mencion.tipo ?? '-'} nombre=${mencion.nombre ? 'si' : 'no'} ordinal=${mencion.ordinal ?? '-'}` : ' (elegido)'} relacion=${c.relacion_documento_activo ?? '-'} intencion=${c.intencion_principal}`)
          if (resolucion === 'incompleta') return respuestaTexto(MENSAJE_FUENTES_INCOMPLETAS)
          // PLANEACIÓN NOMBRADA que es la entidad del documento activo (regla 30,
          // «origen»): la misma planeación (por identidad canónica o linaje) y, si
          // aparece, el propio documento activo. Idéntico a su versión: es el
          // activo. Borrador derivado con cambios sin aprobar: la versión GUARDADA
          // si la pidió, el borrador si lo pidió y, si no lo distingue, se aclara
          // con el mecanismo de siempre (nunca se elige una base en silencio).
          let avisoDeBase: string | null = null
          let mencionDelActivo = false
          if (referido?.tipo === 'planeacion' && !referido.ordinal && referente && !documentoElegido && c.intencion_principal !== 'planeacion_consultar') {
            const conversacionEntidad = await conversacionPropia()
            // Entidad de planeación de un documento de la conversación: un borrador
            // de AJUSTE, la de su registro del servidor (su huella; publicado, ya es
            // la versión); cualquier otro, su identidad canónica o su linaje.
            let registroAjustes: unknown
            const ajusteDe = async (texto: string) => {
              if (!esTextoDeAjuste(texto) || !conversacionEntidad) return null
              registroAjustes ??= ((await supabaseUser.from('conversaciones_chat').select('planeacion_activa').eq('id', conversacionEntidad).maybeSingle()).data as { planeacion_activa?: unknown } | null)?.planeacion_activa ?? null
              return ajustePublicable(texto, registroAjustes)
            }
            type Entidad = { planeacionId: string; conCambios: boolean; derivada: boolean; numero: number }
            const entidadDe = (i: IdentidadPlaneacionReferente | null): Entidad | null => i && (i.estado === 'vinculada' || i.estado === 'historica' || i.estado === 'derivada') ? { planeacionId: i.planeacionId, conCambios: i.estado === 'derivada', derivada: i.estado === 'derivada', numero: i.numero } : null
            const registradoActivo = await ajusteDe(referente.texto)
            const delActivo: Entidad | null = registradoActivo ? { planeacionId: registradoActivo.planeacionId, conCambios: !registradoActivo.publicadoComo, derivada: false, numero: registradoActivo.versionBase } : esTextoDeAjuste(referente.texto) ? null : entidadDe(await identidadDelActivo())
            const entidadDeMensaje = async (id: string): Promise<Entidad | null> => {
              if (id === referente!.id) return delActivo
              if (!conversacionEntidad || !userId) return null
              const leer = lectorDeNodos(supabaseUser, conversacionEntidad)
              const nodo = await leer(id)
              if (!nodo || nodo === 'error' || !nodo.documento) return null
              const registrado = await ajusteDe(nodo.documento)
              if (registrado) return { planeacionId: registrado.planeacionId, conCambios: !registrado.publicadoComo, derivada: false, numero: registrado.versionBase }
              const grupoActivoId = sesion.grupo_activo_id ?? null
              const directa = await resolverPlaneacionDelReferente(supabaseUser, { docenteId: userId, grupoActivoId, conversacionId: conversacionEntidad, documento: nodo.documento, vinculo: nodo.vinculo })
              return entidadDe(directa.estado === 'sin_identidad' ? await resolverLinajeDelReferente(supabaseUser, { docenteId: userId, grupoActivoId, conversacionId: conversacionEntidad, inicio: nodo, leerNodo: leer }) : directa)
            }
            const opciones: { fuente: string; id: string; titulo?: string }[] = resolucion.tipo === 'ambiguo' ? resolucion.opciones : resolucion.tipo === 'conversacion' ? [{ fuente: 'conversacion', id: resolucion.documento.id }] : resolucion.tipo === 'planeacion' ? [{ fuente: 'planeacion', id: resolucion.planeacion.id, titulo: resolucion.planeacion.nombre }] : []
            const entidades = await Promise.all(opciones.map((o) => (o.fuente === 'planeacion' ? Promise.resolve({ planeacionId: o.id, conCambios: false, derivada: false, numero: 0 }) : entidadDeMensaje(o.id))))
            const guardada = opciones.find((o) => o.fuente === 'planeacion')
            // Todas las coincidencias son la MISMA planeación (sus versiones y sus
            // borradores en la conversación, por identidad canónica o linaje).
            const una = entidades.length > 0 && entidades.every((e) => !!e && e.planeacionId === entidades[0]!.planeacionId) ? entidades[0]!.planeacionId : null
            const delPedido = delActivo && (una ? una === delActivo.planeacionId : !opciones.length && !referido.nombre && referido.origen === 'guardada') ? delActivo : null
            const productiva = c.intencion_principal === 'editar_documento_activo' || c.intencion_principal === 'entregar_documento_activo' || (c.intencion_principal === 'planeacion_generar' && c.accion_planeacion_generar === 'ajustar') || ['modifica', 'entrega', 'deriva', 'nuevo'].includes(c.relacion_documento_activo ?? '')
            const vigenteDe = async (planeacionId: string) => (sesion.grupo_activo_id && userId ? await versionVigenteDelGrupo(supabaseUser, userId, sesion.grupo_activo_id, planeacionId) : null)
            if (delPedido) {
              console.log(`[DOCUMENTO] planeación nombrada = documento activo cambios=${delPedido.conCambios ? 'si' : 'no'} origen=${referido.origen ?? '-'}`)
              if (delPedido.conCambios && referido.origen === 'guardada') {
                const vigente = await vigenteDe(delPedido.planeacionId)
                if (!vigente) return respuestaTexto(sinDocumentoNombrado(mencion ?? { tipo: null, nombre: null, ordinal: null }, true))
                resolucion = { tipo: 'planeacion', planeacion: { id: delPedido.planeacionId, nombre: vigente.nombre, claves: [] } }
                avisoDeBase = `Partí de la versión ${vigente.numero} guardada; los cambios del borrador sin aprobar no se incluyen.`
              } else if (delPedido.derivada && !referido.origen && productiva) {
                // Ambigüedad MATERIAL: un borrador con cambios sin aprobar que nunca
                // se registró como ajuste, y el docente no distingue la base.
                const vigente = await vigenteDe(delPedido.planeacionId)
                if (!vigente) return respuestaTexto(sinDocumentoNombrado(mencion ?? { tipo: null, nombre: null, ordinal: null }, true))
                return ofrecerAclaracion({ instruccion: String(mensaje ?? '').slice(0, 2000), opciones: [
                  { fuente: 'planeacion', id: delPedido.planeacionId, titulo: `«${vigente.nombre}», versión ${vigente.numero} guardada`.slice(0, 300) },
                  { fuente: 'conversacion', id: referente.id, titulo: `El borrador con tus cambios sin aprobar sobre la versión ${delPedido.numero}`.slice(0, 300) },
                ] }, (t) => t.replace('Responde con el número.', 'Dime cuál.'))
              } else mencionDelActivo = true
            } else if (una && guardada && referido.origen !== 'borrador') {
              // El activo es otro documento: la planeación nombrada (sus borradores
              // en la conversación son la misma entidad) en su versión guardada.
              console.log('[DOCUMENTO] planeación nombrada: sus coincidencias son la misma planeación guardada')
              resolucion = { tipo: 'planeacion', planeacion: { id: una, nombre: guardada.titulo ?? '', claves: [] } }
            }
          }
          if (mencionDelActivo) clasificacion = { ...c, documento_referido: null }
          else {
          if (resolucion.tipo === 'ninguno') return respuestaTexto(sinDocumentoNombrado(mencion ?? { tipo: null, nombre: null, ordinal: null }, buscoGuardadas))
          if (resolucion.tipo === 'ambiguo') {
            // Todas las coincidencias (P3b); demasiadas no caben en una pregunta cerrada.
            if (resolucion.opciones.length > MAX_OPCIONES_DOCUMENTO) return respuestaTexto(`Encontré ${resolucion.opciones.length} documentos que coinciden. Dime su nombre completo para ubicarlo. No cambié nada.`)
            // Las opciones solo valen guardadas con el mensaje (fail-closed).
            return ofrecerAclaracion({ instruccion: String(mensaje ?? '').slice(0, 2000), opciones: opcionesParaAclarar(resolucion.opciones, typeof zonaHoraria === 'string' ? zonaHoraria : undefined) }, (t) => t.replace('Responde con el número.', 'Dime su nombre completo.'))
          }
          const versionPedida = c.version_planeacion_consulta ?? candidatoPorNombre?.version ?? null
          const comoConsulta = c.intencion_principal === 'planeacion_consultar' || (!referido && !!candidatoPorNombre)
          if (resolucion.tipo === 'planeacion') {
            // Planeación APROBADA: su herramienta de siempre (versión vigente o
            // pedida, garantías académicas). Modificarla, entregarla o derivar
            // de ella siguen sus flujos especializados.
            const nombre = resolucion.planeacion.nombre
            const rel = c.relacion_documento_activo
            if (comoConsulta) clasificacion = { ...c, nombre_planeacion_consulta: nombre }
            else if (rel === 'consulta' || !rel) clasificacion = clasificacionConsultaPlaneacion({ tipo: 'por_nombre', nombre, version: versionPedida ?? (c.version_objetivo === 'primera' ? 'original' : c.version_objetivo === 'anterior' ? 'anterior' : null) })
            // Modificar (su ajuste), descargar o usar de base su versión VIGENTE:
            // la guardada nombrada, nunca el documento activo en su lugar.
            else if (versionPedida === null && !c.version_objetivo && rel !== 'restaura') {
              const operacion = c.intencion_principal === 'editar_documento_activo' || rel === 'modifica' || (c.intencion_principal === 'planeacion_generar' && c.accion_planeacion_generar === 'ajustar') ? 'modifica' as const
                : c.intencion_principal === 'entregar_documento_activo' || rel === 'entrega' ? 'entrega' as const
                : rel === 'deriva' || rel === 'nuevo' ? 'deriva' as const : null
              if (operacion) planeacionNombrada = { id: resolucion.planeacion.id, nombre, operacion, aviso: operacion === 'modifica' ? avisoDeBase : null }
            }
          } else {
            const mensajeAncla = historialDocumental.mensajes.find((m) => m.id === resolucion.documento.id)
            const textoAncla = mensajeAncla ? contenidoDocumentoDe(mensajeAncla) : null
            if (!textoAncla) return respuestaTexto(MENSAJE_FUENTES_INCOMPLETAS)
            // El nombrado ES el activo y no se pide otra versión: su flujo de siempre.
            const esElActivo = resolucion.documento.id === referente?.id && !comoConsulta && versionPedida === null && !c.version_objetivo && c.relacion_documento_activo !== 'restaura' && !c.mostrar_version
            if (!esElActivo) anclaNombrada = { id: resolucion.documento.id, texto: textoAncla }
            if (typeof versionPedida === 'number' && versionPedida > 1) {
              versionNombrada = versionNumeroDe(historialDocumental.mensajes, resolucion.documento.raiz, versionPedida)
              if (!versionNombrada) return respuestaTexto(MENSAJE_VERSION_NO_DISPONIBLE)
            }
            // Una consulta de planeación por nombre que resultó ser de la
            // conversación: ver (o la versión pedida), sin la herramienta.
            if (comoConsulta) {
              const vo = versionPedida === 'original' || versionPedida === 1 ? 'primera' as const : versionPedida === 'anterior' ? 'anterior' as const : null
              clasificacion = { ...c, intencion_principal: 'conversacion_general', nivel_ejecucion: 3, requiere_ia: true, relacion_documento_activo: 'consulta', mostrar_version: true, version_objetivo: versionNombrada ? null : vo, tipo_consulta_planeacion: null, nombre_planeacion_consulta: null, version_planeacion_consulta: null }
            }
          }
          }
        }
      }
      // VERSIONES HISTÓRICAS (regla 29): Nivel0 decide la operación y el objeto;
      // el servidor resuelve la versión con el selector compartido sobre el
      // historial CANÓNICO (RLS) y le asigna su papel:
      // - restaurar: sin IA; solo existe si queda persistida con el mensaje
      //   (turno duradero; si no, fail-closed sin cambiar el documento vigente);
      // - mostrar: sin IA; la versión se resalta;
      // - explicar o comparar: la llamada conversacional, con ambas versiones;
      // - modificar, convertir o derivar: la versión histórica pasa a ser el
      //   referente operativo (revalidado) de los ejecutores de siempre; derivar
      //   la usa solo como fuente.
      // P2a solo si la versión no se identifica con seguridad o no se autoriza.
      if ((clasificacion.version_objetivo || anclaNombrada) && !clasificacion.fallo_tecnico) {
        const c = clasificacion
        const rel = c.relacion_documento_activo
        const operacion = rel === 'restaura' ? 'restaurar'
          : c.intencion_principal === 'editar_documento_activo' || rel === 'modifica' ? 'modificar'
          : c.intencion_principal === 'entregar_documento_activo' || rel === 'entrega' ? 'convertir'
          : rel === 'deriva' || rel === 'nuevo' ? 'derivar'
          : rel === 'consulta' ? (c.mostrar_version ? 'mostrar' : 'explicar')
          // Documento nombrado sin una relación reconocible: se conversa sobre él.
          : anclaNombrada ? 'explicar' : null
        if (operacion) {
          const objetivo = c.version_objetivo === 'primera' ? 'primera' as const : 'anterior' as const
          const solicitud = { accion: operacion === 'restaurar' ? 'restaurar' as const : 'consultar' as const, objetivo, referencia: c.version_objetivo === 'otro_documento' ? 'documento' as const : 'version' as const }
          const p2a = operacion === 'modificar' ? 'modificar' : operacion === 'convertir' ? 'convertir' : operacion === 'derivar' ? 'usar como base' : operacion === 'restaurar' ? 'recuperar' : 'ver'
          // Ancla: el documento nombrado (ya identificado sobre el historial
          // canónico) o el activo, autorizado contra su copia canónica.
          const estado = !anclaNombrada && referente ? await estadoReferentePromise : null
          if (!anclaNombrada && (!referente || !referentePermiteEditar(estado))) { console.log(`[VERSION] operacion=${operacion} sin referente autorizado (P2a)`); return respuestaTexto(mensajeVersionNoIdentificada(p2a)) }
          const ancla = anclaNombrada ?? referente!
          const conversacionHistorica = await conversacionPropia()
          const historial = historialDocumental ?? await cargarHistorialCanonico(supabaseUser, conversacionHistorica)
          if (!historial.completo) { console.log(`[VERSION] operacion=${operacion} historial incompleto (${historial.mensajes.length}) — no se aproxima`); return respuestaTexto(MENSAJE_HISTORIAL_INCOMPLETO) }
          // Sin versión pedida, el objeto es el documento nombrado mismo.
          const sobreElNombrado = !!anclaNombrada && !versionNombrada && !c.version_objetivo
          const seleccion = versionNombrada ? { id: versionNombrada, distinto: false }
            : sobreElNombrado ? { id: ancla.id, distinto: true }
            : seleccionarVersionHistorica(historial.mensajes, ancla.id, ancla.texto, solicitud, true)
          if ('aviso' in seleccion) {
            console.log(`[VERSION] operacion=${operacion} objetivo=${c.version_objetivo} sin destino seguro${seleccion.aclaracion ? ' — aclaración' : ''}`)
            // La aclaración (opciones cerradas) solo vale guardada con el mensaje.
            if (seleccion.aclaracion && (operacion === 'restaurar' || operacion === 'mostrar') && diferirAclaracionVersionAlTurno(seleccion.aclaracion)) return respuestaTexto(`${seleccion.aviso}${marcadorAclaracionVersion(seleccion.aclaracion)}`)
            return respuestaTexto(seleccion.aclaracion ? mensajeVersionNoIdentificada(p2a) : seleccion.aviso)
          }
          const destino = historial.mensajes.find((m) => m.id === seleccion.id)!
          const textoDestino = contenidoDocumentoDe(destino)!
          console.log(`[VERSION] operacion=${operacion} objetivo=${c.version_objetivo ?? (versionNombrada ? 'numero' : '-')} destino=${sobreElNombrado ? 'documento_nombrado' : seleccion.distinto ? 'otro_documento' : 'version'}`)
          const tituloDestino = tituloVisibleDe(textoDestino)
          if (operacion === 'restaurar') {
            // Volver a trabajar con el documento nombrado que ya es el vigente: nada que registrar.
            if (sobreElNombrado && seleccion.id === referente?.id) return respuestaTexto(`Ya estamos trabajando con «${tituloDestino}».`)
            if (!enTurnoDuradero() || !diferirVinculoAlTurno(conversacionHistorica, { restauraVersion: seleccion.id })) return respuestaTexto(MENSAJE_RESTAURACION_NO_DURADERA)
            const confirmacion = sobreElNombrado ? `Listo: ahora trabajo con «${tituloDestino}». Los siguientes cambios y archivos partirán de él.` : confirmacionHistorica('restaurar', objetivo, seleccion.distinto)
            return respuestaTexto(`${confirmacion}${marcadorRestauraVersion(seleccion.id, documentoRaizDe(destino))}`)
          }
          if (operacion === 'mostrar') return respuestaTexto(`${sobreElNombrado ? MENSAJE_DOCUMENTO_NOMBRADO_MOSTRADO : versionNombrada ? 'Esta es la versión que pides; la resalté más arriba. No cambié el documento actual.' : confirmacionHistorica('consultar', objetivo, seleccion.distinto)}${marcadorConsultaVersion(seleccion.id)}`)
          if (operacion === 'explicar') {
            mensajeConDocumento = sobreElNombrado
              ? `${String(mensaje ?? '')}\n\n[Documento que menciona el docente, solo de consulta:]\n${textoDestino}\n\n[Responde lo que pide sobre ese documento con base en su texto; no lo reescribas ni lo modifiques.]`
              : `${String(mensaje ?? '')}\n\n[Versión indicada por el docente (${versionNombrada ? 'versión pedida' : seleccion.distinto ? 'otro documento anterior' : objetivo === 'primera' ? 'primera versión' : 'versión anterior'}), solo de consulta:]\n${textoDestino}\n\n[Versión vigente, solo de consulta:]\n${ancla.texto}\n\n[Responde lo que pide sobre esas versiones (explicar, analizar o comparar) con base en sus textos; no las reescribas ni las modifiques.]`
            clasificacion = { ...c, version_objetivo: null, documento_referido: null }
          } else {
            // Referente OPERATIVO: la versión histórica, revalidada contra su copia
            // canónica (identidad, conversación y docente) con su procedencia.
            referente = { id: seleccion.id, texto: textoDestino }
            fuentesDelReferente.length = 0
            residualesDelReferente.length = 0
            procedenciaDelReferente.fuentes = []
            procedenciaDelReferente.calidad = null
            procedenciaDelReferente.documento = null
            procedenciaDelReferente.planeacionVersion = undefined
            estadoReferenteDecidido = null
            const operativo = referente
            estadoReferentePromise = supabaseUser ? validarReferente(supabaseUser, conversacionIdSolicitada, conversacionHistorica, operativo, fuentesDelReferente, residualesDelReferente, procedenciaDelReferente) : Promise.resolve(null)
            versionAnteriorDelTurno = false
            if (operacion === 'derivar') mensajeConDocumento = `${String(mensaje ?? '')}\n\n[Documento base indicado por el docente (solo como fuente; no se modifica):]\n${textoDestino}`
            // El alcance de Nivel0 usa los identificadores del mapa que vio: el
            // del activo o el del candidato mencionado. Sobre OTRO documento
            // nombrado no es fiable y se descarta (la edición pide precisarlo).
            const alcanceFiable = !anclaNombrada || anclaNombrada.id === candidatoMencionado?.id
            clasificacion = { ...c, version_objetivo: null, documento_referido: null, ...(c.alcance_edicion ? { alcance_edicion: alcanceFiable ? { ...c.alcance_edicion, referencia_version_anterior: undefined } : null } : {}) }
          }
        }
      }
      // Regla 34: sin documento activo, Nivel0 eligió una RESPUESTA anterior
      // (un contenido con su identidad exacta: la respuesta, su versión más
      // reciente o el origen de unos archivos entregados) para ENTREGARLA tal
      // como está o MODIFICARLA. Es el referente del turno con el mismo camino
      // que el documento activo: su texto canónico del servidor (turnos_chat de
      // la conversación propia), revalidado contra su copia; la entrega sale de
      // ese texto y la modificación es una versión nueva (el original y sus
      // archivos no se tocan). Sin saber cuál, se pregunta (nada se genera).
      if (esIntencionDeReferente(clasificacion.intencion_principal) && !referente && clasificacion.respuesta_previa && !clasificacion.documento_referido && !ajusteCandidato && !planeacionNombrada && supabaseUser && !clasificacion.fallo_tecnico) {
        const modifica = clasificacion.intencion_principal === 'editar_documento_activo'
        const respuestas = await respuestasAnterioresPromise
        if (clasificacion.respuesta_previa === 'ambigua') {
          console.log(`[REFERENTE] respuesta anterior ambigua (candidatas=${respuestas.length}) — se pide precisarla`)
          return respuestaTexto(modifica ? MENSAJE_RESPUESTA_AMBIGUA_EDICION : MENSAJE_RESPUESTA_AMBIGUA)
        }
        const elegida = respuestas[clasificacion.respuesta_previa - 1]
        if (!elegida) return respuestaTexto(MENSAJE_EDICION_SIN_DOCUMENTO)
        referente = { id: elegida.id, texto: elegida.texto }
        referentePorRespuesta = true
        fuentesDelReferente.length = 0
        residualesDelReferente.length = 0
        procedenciaDelReferente.fuentes = []
        procedenciaDelReferente.calidad = null
        procedenciaDelReferente.documento = null
        procedenciaDelReferente.planeacionVersion = undefined
        identidadReferentePromise = null
        estadoReferenteDecidido = null
        estadoReferentePromise = validarReferente(supabaseUser, conversacionIdSolicitada, await conversacionPropia(), referente, fuentesDelReferente, residualesDelReferente, procedenciaDelReferente, { respuestaTextual: true })
        console.log(`[REFERENTE] respuesta anterior ${clasificacion.respuesta_previa} de ${respuestas.length} como referente de la ${modifica ? 'modificación' : 'entrega'} · formatos=${formatosPedidos(clasificacion).join('+') || '-'}`)
      }
      // Nivel0 decidió modificar o entregar un contenido EXISTENTE que no se pudo
      // resolver (sin documento activo ni respuesta anterior válida): la
      // aclaración de siempre, nunca un contenido nuevo en su lugar. Un documento
      // o una planeación nombrados siguen sus propias resoluciones, y una edición
      // explícita del cliente (su documento viaja en el mensaje), sus flujos.
      if (clasificacion.referente_no_resuelto && !referente && !esEdicionDocumento && !finalizarArchivo && !formatoEntrega && !clasificacion.documento_referido && !planeacionNombrada && !ajusteCandidato && !ajusteDelTurno) {
        const candidatas = (await respuestasAnterioresPromise).length
        console.log(`[REFERENTE] ${clasificacion.referente_no_resuelto} sin referente resuelto (candidatas=${candidatas}) — se pide aclarar, no se crea contenido`)
        return respuestaTexto(!candidatas ? MENSAJE_EDICION_SIN_DOCUMENTO : clasificacion.referente_no_resuelto === 'modifica' ? MENSAJE_RESPUESTA_AMBIGUA_EDICION : MENSAJE_RESPUESTA_AMBIGUA)
      }
      // Identidad CANÓNICA del referente (vínculo estructurado del mensaje o,
      // en mensajes históricos, igualdad exacta con evidencia de origen):
      // lib/planeacion/identidadDocumentoPlaneacion.ts. Nunca el formato del texto.
      // Sobre la fila canónica ya validada (validarReferente: una sola lectura).
      // Con su LINAJE (versionDe) si el documento no tiene identidad propia.
      const identidadReferente = (decideNivel0 || referentePorRespuesta) && referente && !planeacionNombrada ? await identidadDelActivo() : null
      if (identidadReferente && identidadReferente.estado !== 'sin_identidad') console.log(`[IDENTIDAD_PLANEACION] estado=${identidadReferente.estado}${'numero' in identidadReferente ? ` numero=${identidadReferente.numero}` : ''}${'vigente' in identidadReferente ? ` vigente=${identidadReferente.vigente ? 'si' : 'no'}` : ''}${identidadReferente.estado === 'derivada' ? ` saltos=${identidadReferente.saltos}` : ''}${identidadReferente.estado === 'invalida' ? ` motivo=${identidadReferente.motivo}` : ''}`)
      // Planeación GUARDADA nombrada por el docente (prevalece sobre el
      // documento activo): ajuste de su versión vigente, su archivo original o
      // su texto canónico como base de un recurso nuevo. Nunca el activo.
      // Solicitud libre sin documento activo (ajusteCandidato): lo decide Nivel0.
      // Modificarla → su ajuste, con la clasificación semántica conservada;
      // descargarla o usarla de base → los flujos de la planeación nombrada;
      // cualquier otra cosa → lo que decidió Nivel0, sin documento activo.
      if (ajusteCandidato && !ajusteDelTurno && !planeacionNombrada && !clasificacion.fallo_tecnico) {
        const c = clasificacion
        const p = ajusteCandidato.resolucion.planeacion
        const rel = c.relacion_documento_activo
        const operacion = c.intencion_principal === 'editar_documento_activo' || rel === 'modifica' || (c.intencion_principal === 'planeacion_generar' && c.accion_planeacion_generar === 'ajustar') ? 'modifica' as const
          : c.intencion_principal === 'entregar_documento_activo' || rel === 'entrega' ? 'entrega' as const
          : rel === 'deriva' ? 'deriva' as const : null
        console.log(`[PLANEACION_AJUSTE] solicitud sin documento activo: Nivel0 decidió ${operacion ?? `${c.intencion_principal} (sin ajuste)`}`)
        if (operacion === 'modifica') {
          const pendiente = await aplicarResolucionAjuste(ajusteCandidato.resolucion, await conversacionPropia())
          if (pendiente) return pendiente
          if (!ajusteDelTurno) return respuestaTexto('No encontré esa planeación guardada en tu grupo activo. Dime su nombre como aparece en Planeación.')
          clasificacion = clasificacionAjustePlaneacion(c)
          ajustePorNivel0 = true
        } else {
          formatoDelAjuste = null
          if (operacion) planeacionNombrada = { id: p.id, nombre: p.nombre, operacion, aviso: null }
          else clasificacion = { ...c, relacion_documento_activo: null, ...(c.intencion_principal === 'editar_documento_activo' || c.intencion_principal === 'entregar_documento_activo' ? { intencion_principal: 'conversacion_general' as const } : {}) }
        }
      }
      if (planeacionNombrada && !clasificacion.fallo_tecnico && supabaseUser && userId && !ajusteDelTurno) {
        const nombrada = planeacionNombrada
        const noEncontrada = 'No encontré esa planeación guardada en tu grupo activo. Dime su nombre como aparece en Planeación.'
        if (!sesion.grupo_activo_id) return respuestaTexto(mensajeGrupoNoDisponible(sesion) ?? noEncontrada)
        const formato = clasificacion.formato_documento_activo === 'word' || clasificacion.formato_documento_activo === 'pdf' ? clasificacion.formato_documento_activo : null
        console.log(`[PLANEACION_NOMBRADA] operacion=${nombrada.operacion} aviso_base=${nombrada.aviso ? 'si' : 'no'}`)
        if (nombrada.operacion === 'modifica') {
          const conversacionAjuste = await conversacionPropia()
          formatoDelAjuste = formato
          avisoCicloAjuste = nombrada.aviso
          const pendiente = await aplicarResolucionAjuste(await ajusteDesdeConsultada(supabaseUser, sesion.grupo_activo_id, conversacionAjuste, nombrada.id, String(mensaje ?? '')), conversacionAjuste)
          if (pendiente) return pendiente
          if (!ajusteDelTurno) return respuestaTexto(noEncontrada)
          clasificacion = clasificacionAjustePlaneacion(clasificacion)
          ajustePorNivel0 = true
        } else {
          const vigente = await versionVigenteDelGrupo(supabaseUser, userId, sesion.grupo_activo_id, nombrada.id)
          if (!vigente) return respuestaTexto(noEncontrada)
          if (nombrada.operacion === 'entrega') {
            const formatos = formatosDeVersion(clasificacion)
            const archivos = await archivosDeVersion(vigente.versionId, formatos)
            console.log(`[PLANEACION_CONSULTA] ${formatos.join('+')} de la versión ${vigente.numero}: ${archivos.map((a) => a.tipo).join('+')} — planeación nombrada, sin IA`)
            return respuestaArchivoDeVersion(archivos, vigente.versionId, false, await extraDeAdicionales())
          }
          // Recurso independiente: la versión guardada es solo su fuente.
          mensajeConDocumento = `${String(mensaje ?? '')}\n\n[Documento base indicado por el docente (versión ${vigente.numero} guardada de «${vigente.nombre}», solo como fuente; no se modifica):]\n${vigente.contenido}`
        }
      }
      // Un documento de planeación que no se puede resolver con certeza nunca se
      // modifica como documento genérico: se dice por qué (sin IA).
      {
        const modificaReferente = !clasificacion.fallo_tecnico && (clasificacion.intencion_principal === 'editar_documento_activo' || (clasificacion.intencion_principal === 'planeacion_generar' && clasificacion.accion_planeacion_generar === 'ajustar'))
        // Un borrador de AJUSTE tiene su identidad registrada (su ciclo decide).
        const noModificable = modificaReferente && identidadReferente && !planeacionNombrada && !(referente && esTextoDeAjuste(referente.texto)) ? mensajeIdentidadNoModificable(identidadReferente) : null
        if (noModificable) return respuestaTexto(noModificable)
      }
      const tipoReferente = (decideNivel0 || referentePorRespuesta) && referente && !planeacionNombrada
        ? resueltaComoPlaneacion(identidadReferente) ? 'guardada' as const
          : esTextoDeAjuste(referente.texto) ? 'ajuste_guardada' as const
          : esVersionGuardadaMostrada(referente.texto) || esConfirmacionDePlaneacionGuardada(referente.texto) ? 'guardada' as const
          // Borrador DERIVADO de una versión guardada (su linaje): sus cambios se
          // atienden como ajuste de esa versión, nunca como edición genérica.
          : identidadReferente?.estado === 'derivada' ? 'derivada' as const
          : esBorradorPlaneacion(referente.texto) ? 'borrador' as const : null
        : null
      if (tipoReferente && !clasificacion.fallo_tecnico) {
        const c = clasificacion
        const modifica = c.intencion_principal === 'editar_documento_activo' || (c.intencion_principal === 'planeacion_generar' && c.accion_planeacion_generar === 'ajustar')
        const entrega = c.intencion_principal === 'entregar_documento_activo'
        const formato = c.formato_documento_activo === 'word' || c.formato_documento_activo === 'pdf' ? c.formato_documento_activo : null
        console.log(`[REFERENTE] resolución contextual tipo=${tipoReferente} relacion=${c.relacion_documento_activo ?? '-'} intencion=${c.intencion_principal}`)
        if (tipoReferente === 'derivada' && identidadReferente?.estado === 'derivada') {
          // Seguir corrigiendo el borrador: ajuste de su versión BASE que conserva
          // sus cambios (referencia reconciliada con la base; si no se puede,
          // falla cerrado). Entregarlo, consultarlo o derivar de él: el documento
          // tal como está, por sus flujos de siempre.
          if (modifica) {
            const d = identidadReferente
            if (!sesion.grupo_activo_id) return respuestaTexto(mensajeGrupoNoDisponible(sesion) ?? mensajeDerivadoNoReconciliable(d))
            if (!d.vigente) return respuestaTexto(mensajeBaseNoVigente(d))
            const base = await baseDeVersion(supabaseUser, d.planeacionId, sesion.grupo_activo_id, d.numero)
            if (!base) return respuestaTexto(MENSAJE_AJUSTE_SIN_IDENTIDAD)
            const referencia = referenciaDesdeDerivado(base, referente!.texto)
            if (!referencia) { console.log(`[PLANEACION_AJUSTE] borrador derivado de la versión ${d.numero} no reconciliable con su base — sin cambios`); return respuestaTexto(mensajeDerivadoNoReconciliable(d)) }
            const conversacionAjuste = await conversacionPropia()
            estadoReferenteDecidido = await estadoReferentePromise
            formatoDelAjuste = formato
            ajusteDelTurno = { base, instruccion: String(mensaje ?? ''), avisoBase: `Partí del borrador que estabas editando, con sus cambios aún sin aprobar sobre la versión ${d.numero}.`, conversacionId: conversacionAjuste, referencia, formato }
            await guardarReferenciaPlaneacion(supabaseUser, conversacionAjuste, { planeacionId: d.planeacionId, numero: d.numero, opciones: [] })
            mensajeConDocumento = String(mensaje ?? '')
            ajusteDesdeDerivado = referente!.id
            clasificacion = clasificacionAjustePlaneacion(c)
            ajustePorNivel0 = true
            console.log(`[PLANEACION_AJUSTE] borrador derivado (${d.saltos} saltos): ajuste de la versión ${d.numero} que conserva sus cambios`)
          }
        } else if (tipoReferente === 'borrador' && modifica) {
          const estado = await estadoReferentePromise
          estadoReferenteDecidido = estado
          if (!referentePermiteEditar(estado)) return respuestaTexto(estado === 'invalido' ? MENSAJE_EDICION_SIN_DOCUMENTO : MENSAJE_REFERENTE_NO_VERIFICADO)
          clasificacion = { ...c, intencion_principal: 'planeacion_generar', accion_planeacion_generar: 'ajustar', nivel_ejecucion: 4, requiere_ia: true, requiere_contexto_memoria: true, formato_documento_activo: null }
          ajusteDeBorradorActivo = referente!.id
          console.log('[REFERENTE] borrador de planeación: la modificación se atiende como ajuste del borrador')
        } else if (tipoReferente !== 'borrador' && tipoReferente !== 'derivada' && (modifica || entrega)) {
          if (!sesion.grupo_activo_id) return respuestaTexto(mensajeGrupoNoDisponible(sesion) ?? 'No encontré esa planeación guardada en tu grupo activo. Dime su nombre como aparece en Planeación.')
          const conversacionAjuste = await conversacionPropia()
          const instruccion = String(mensaje ?? '')
          if (modifica) formatoDelAjuste = formato
          let resolucion: ResolucionAjuste | null = null
          let pendiente: Response | null = null
          let resuelto = false
          if (tipoReferente === 'ajuste_guardada') {
            const ciclo = await cicloDeAjusteDesde(referente!.texto, instruccion, modifica, formato)
            if (ciclo.tipo === 'respuesta') return respuestaTexto(ciclo.texto)
            if (ciclo.tipo === 'continuar') { pendiente = await aplicarContinuacionAjuste(ciclo.continuacion, conversacionAjuste); resuelto = true }
            if (ciclo.tipo === 'publicado') { avisoCicloAjuste = ciclo.aviso; resolucion = await ajusteDesdeConsultada(supabaseUser, sesion.grupo_activo_id, conversacionAjuste, ciclo.planeacionId, ciclo.instruccion); resuelto = true }
          }
          // Identidad canónica del documento: su planeación y versión exactas.
          if (!resuelto && resueltaComoPlaneacion(identidadReferente)) {
            if (entrega) {
              const formatos = formatosDeVersion(c)
              const archivos = await archivosDeVersion(identidadReferente.versionId, formatos)
              console.log(`[PLANEACION_CONSULTA] ${formatos.join('+')} de la versión ${identidadReferente.numero}: ${archivos.map((a) => a.tipo).join('+')} — identidad ${identidadReferente.estado}, sin IA`)
              return respuestaArchivoDeVersion(archivos, identidadReferente.versionId, false, await extraDeAdicionales())
            }
            if (modifica) {
              if (!identidadReferente.vigente) return respuestaTexto(mensajeVersionNoVigente(identidadReferente))
              resolucion = await ajusteDesdeConsultada(supabaseUser, sesion.grupo_activo_id, conversacionAjuste, identidadReferente.planeacionId, instruccion)
              console.log(`[PLANEACION_AJUSTE] referente con identidad ${identidadReferente.estado}: ajuste de la versión ${identidadReferente.numero}`)
            }
            resuelto = true
          }
          if (!resuelto) {
            // La versión guardada que se está mostrando, validada contra la
            // referencia persistida de la conversación (nunca ids del cliente).
            const consultada = await versionConsultada(supabaseUser, conversacionAjuste)
            const mostrada = !!consultada && contieneContenidoConsultado(referente!.texto, consultada)
            if (entrega && mostrada) {
              const formatos = formatosDeVersion(c)
              const archivos = await archivosDeVersion(consultada!.id, formatos)
              console.log(`[PLANEACION_CONSULTA] ${formatos.join('+')} de la versión ${consultada!.numero}: ${archivos.map((a) => a.tipo).join('+')} — decidido por Nivel0, sin IA`)
              return respuestaArchivoDeVersion(archivos, consultada!.id, true, await extraDeAdicionales())
            }
            if (modifica) resolucion = mostrada
              ? await ajusteDesdeConsultada(supabaseUser, sesion.grupo_activo_id, conversacionAjuste, consultada!.planeacion_id, instruccion)
              : await resolverModificacionGuardada({ sb: supabaseUser, grupoId: sesion.grupo_activo_id, conversacionId: conversacionAjuste, historial: historialMensajes, mensaje: instruccion, voz: channel === 'voice', zonaHoraria })
          }
          if (modifica) {
            pendiente = pendiente ?? await aplicarResolucionAjuste(resolucion, conversacionAjuste)
            if (pendiente) return pendiente
            if (!ajusteDelTurno) return respuestaTexto('No encontré esa planeación guardada en tu grupo activo. Dime su nombre como aparece en Planeación.')
            clasificacion = clasificacionAjustePlaneacion(c)
            ajustePorNivel0 = true
          }
        } else if (tipoReferente === 'guardada' && c.relacion_documento_activo === 'consulta') {
          // Consultar o acompañar una planeación guardada: sobre su texto
          // canónico (la versión del documento o la consultada), sin reescribirla.
          const consultada = resueltaComoPlaneacion(identidadReferente) ? { numero: identidadReferente.numero, contenido: identidadReferente.contenido } : await versionConsultada(supabaseUser, await conversacionPropia())
          if (consultada && (resueltaComoPlaneacion(identidadReferente) || contieneContenidoConsultado(referente!.texto, consultada as Parameters<typeof contieneContenidoConsultado>[1]))) {
            mensajeConDocumento = mensajeSobreVersion(String(mensaje ?? ''), consultada.numero, consultada.contenido)
            console.log(`[PLANEACION_CONSULTA] consulta sobre la versión ${consultada.numero} — decidida por Nivel0`)
          }
        }
      }
      solicitaDocumentoDelTurno = clasificacion.solicita_documento === true
      relacionDocumentoDelTurno = clasificacion.relacion_documento_activo ?? null
      if (consultaPlaneacion) console.log(`[PLANEACION_CONSULTA] determinista tipo=${consultaPlaneacion.tipo} — sin clasificador`)
      if (identidadContinuacion) console.log('[NIVEL0] continuación de aclaración de cantidad — sin clasificador')
      if (consultaCanonica) console.log(`[CONSULTA_CANONICA] ${consultaCanonica.tipo} — sin clasificador`)
      marcarTelemetria('intent:classification_finished')
      perfilContenidoDelTurno = clasificacion.perfil_contenido ?? null
      // Perfil omitido por Nivel0 en un pedido de material: se infiere del
      // mensaje solo con evidencia suficiente (sin IA); el del modelo manda.
      origenPerfilDelTurno = perfilContenidoDelTurno ? 'modelo' : '-'
      if (!perfilContenidoDelTurno && !clasificacion.fallo_tecnico && (clasificacion.intencion_principal === 'conversacion_general' || clasificacion.relacion_documento_activo === 'modifica')) {
        const inferido = perfilDeMaterialSolicitado(String(mensaje ?? ''))
        if (inferido) { perfilContenidoDelTurno = inferido; origenPerfilDelTurno = 'inferido' }
      }
      telemetriaUso.fijarClasificacion(clasificacion.intencion_principal,
        clasificacion.fallo_tecnico ? 'fallback' : ajustePorNivel0 ? 'modelo' : ajusteDelTurno || ordenAprobarPlaneacion || consultaPlaneacion || preguntaContenido || identidadContinuacion || consultaCanonica ? 'determinista' : 'modelo')
      // Fallo técnico del clasificador (no una conversación general válida):
      // el respaldo nunca genera ni guarda documentos, valoraciones ni
      // acciones; respuesta breve de recuperación, sin el modelo grande.
      const recuperacionClasificador = respuestaAnteFalloTecnico(clasificacion)
      if (recuperacionClasificador) {
        marcarTelemetria('intent:classification_failed')
        return respuestaTexto(recuperacionClasificador)
      }
      // Nivel0 decidió modificar el documento activo: el prompt de edición se
      // arma AQUÍ, después de clasificar, con el referente validado. Un
      // referente que no coincide con su copia canónica nunca se edita.
      if (clasificacion.intencion_principal === 'editar_documento_activo' && referente) {
        const estado = await estadoReferentePromise
        estadoReferenteDecidido = estado
        console.log(`[REFERENTE] edición decidida por Nivel0 · referente=${estado}`)
        // Solo un referente válido o legítimamente nuevo se edita; un fallo
        // de verificación nunca recurre al texto del cliente.
        if (!referentePermiteEditar(estado)) return respuestaTexto(estado === 'invalido' ? MENSAJE_EDICION_SIN_DOCUMENTO : MENSAJE_REFERENTE_NO_VERIFICADO)
        mensajeConDocumento = construirPromptEdicion(referente.texto, String(mensaje ?? ''))
        edicionDelReferente = referente.id
        // Agregar reactivos conservando los anteriores (pedido inequívoco y
        // documento con ensamblado seguro): solo se genera lo nuevo. Con un
        // formato de entrega se usa el flujo completo de siempre.
        const diagnosticoAnexo = !clasificacion.formato_documento_activo && !tipoHerramientaEfectivo ? diagnosticoDeAnexo(referente.texto) : null
        const planAnexo = diagnosticoAnexo?.plan ?? null
        const pedidoAnexo = diagnosticoAnexo ? solicitudDeAnexo(String(mensaje ?? ''), planAnexo?.existentes ?? reactivosDe(referente.texto).length) : null
        // Pedido de anexo que el documento no admite: motivo (sin contenido).
        if (pedidoAnexo && !planAnexo) console.log(`[ANEXO] sin_plan motivo=${diagnosticoAnexo?.motivo ?? '-'} solicitados=${pedidoAnexo.cantidad}`)
        if (planAnexo && pedidoAnexo) {
          // Total explícito (alcance de Nivel0 o mensaje) contra el canónico
          // antes de confirmar la ampliación: contradicción → documento vigente.
          const contradiccion = totalDeAmpliacion(referente.texto, pedidoAnexo.cantidad, clasificacion.alcance_edicion?.cambios ?? [], solicitudPuntajeDelTurno, String(mensaje ?? ''))
          if (contradiccion) { console.log(lineaEdicion(contradiccion)); return respuestaTexto(mensajeDeDecision(contradiccion, mapaDelDocumento(referente.texto)) ?? MENSAJE_ANEXO_NO_SEGURO) }
          const combinada = combinarConAnexo(referente.texto, planAnexo, clasificacion.alcance_edicion?.cambios ?? [], clasificacion.formato_documento_activo ?? null)
          if ('respuesta' in combinada) return combinada.respuesta
          anexoDelTurno = { plan: combinada.plan, cantidad: pedidoAnexo.cantidad }
          mensajeConDocumento = construirPromptAnexo(combinada.base, String(mensaje ?? ''), { existentes: planAnexo.existentes, cantidad: pedidoAnexo.cantidad, modo: planAnexo.modo, tituloClaves: planAnexo.claves?.titulo ?? null, puntajeCanonico: planAnexo.puntaje ? lineaPuntajeDeAmpliacion(referente.texto, pedidoAnexo.cantidad, clasificacion.alcance_edicion?.cambios ?? [], solicitudPuntajeDelTurno, String(mensaje ?? '')) : null, tituloPuntaje: planAnexo.puntaje?.titulo ?? null })
          console.log(`[ANEXO] plan modo=${planAnexo.modo} existentes=${planAnexo.existentes} solicitados=${pedidoAnexo.cantidad} puntaje=${planAnexo.puntaje ? 'si' : 'no'} referencias_total=${planAnexo.referencias.filter((r) => r.tipo === 'total').length} referencias_cantidad=${planAnexo.referencias.filter((r) => r.tipo === 'cantidad').length}`)
        }
        // Edición PARCIAL (alcance de Nivel0 con identificadores del mapa):
        // global → edición completa de siempre; parcial válida → parches
        // (deterministas sin generación o zonas generadas en UNA llamada);
        // ambigua o inexistente → aclaración; dependencia no comprobable →
        // documento vigente. Nunca cae a una edición completa. Nivel0 está
        // obligado a dar el alcance con relación «modifica» (regla 24): si lo
        // omite, se pide la aclaración indispensable (todo o una parte); una
        // edición global siempre llega como objetivo «documento». Con un
        // formato de entrega, la edición parcial se ensambla igual y el archivo
        // sale del documento ensamblado (CASO 3).
        if (!anexoDelTurno && !tipoHerramientaEfectivo) {
          // Alcance recibido (solo operaciones e identificadores validados).
          console.log(`[NIVEL0] alcance=${clasificacion.alcance_edicion ? lineaAlcance(clasificacion.alcance_edicion.cambios) : 'omitido'}${clasificacion.alcance_edicion?.referencia_version_anterior ? ' version_anterior=si' : ''}`)
          if (clasificacion.alcance_edicion?.referencia_version_anterior) versionAnteriorDelTurno = conservarVersionesDelTurno = true
          // REFERENCIA SEMÁNTICA (Nivel0 no encontró un identificador inequívoco):
          // el servidor la resuelve contra el mapa canónico — inequívoca: se
          // ejecuta; ambigua: aclaración con los candidatos reales (operación
          // pendiente guardada); no encontrada: lo que hay, sin cambios.
          const instruccionDelTurno = String(mensajeParaNivel0 ?? mensaje ?? '')
          if (clasificacion.alcance_edicion?.cambios.some((c) => !c.objetivo.length && c.referencia)) {
            const mapaReferencia = mapaDelDocumento(referente.texto)
            const resueltos: CambioSolicitado[] = []
            for (const c of clasificacion.alcance_edicion.cambios) {
              if (c.objetivo.length || !c.referencia) { resueltos.push(c); continue }
              const r = resolverReferencia(mapaReferencia, c.referencia)
              console.log(`[EDICION] referencia numero=${c.referencia.numero ?? '-'} seccion=${c.referencia.seccion ? 'si' : 'no'} elemento=${c.referencia.elemento ?? '-'} resultado=${r.tipo}${r.tipo === 'ambiguo' ? `:${r.candidatos.length}` : ''}`)
              if (r.tipo === 'unico') { const { referencia: _r, ...sinReferencia } = c; resueltos.push({ ...sinReferencia, objetivo: [r.unidad.id] }); continue }
              if (r.tipo === 'ambiguo' && clasificacion.alcance_edicion.cambios.length === 1) { const aclaracion = aclararEdicion(r.candidatos, c, mapaReferencia, instruccionDelTurno, clasificacion.formato_documento_activo ?? null, formatosDelResultado(clasificacion)); if (aclaracion) return aclaracion }
              return respuestaTexto(`No encontré ese elemento en el documento.${resumenDeElementos(mapaReferencia)} ¿Cuál quieres cambiar? No cambié nada.`)
            }
            clasificacion = { ...clasificacion, alcance_edicion: { ...clasificacion.alcance_edicion, cambios: resueltos } }
          }
          // Modificaciones EXPLÍCITAS del docente (valores respaldados por su
          // mensaje): prevalecen sobre cualquier reparación automática; Nivel0
          // solo corrobora el destino. Ambigüedad real → aclaración indispensable.
          const reactivosNivel0 = [...new Set((clasificacion.alcance_edicion?.cambios ?? []).flatMap((c) => c.objetivo).map((id) => Number(id.match(/^R(\d+)/)?.[1])).filter((x) => Number.isInteger(x)))]
          const lecturaMods = leerModificacionesDelTurno(referente.texto, clasificacion.alcance_edicion?.cambios ?? [], { reactivo: reactivosNivel0.length === 1 ? reactivosNivel0[0] : null, formato: clasificacion.formato_documento_activo ?? null })
          if (lecturaMods && 'ambigua' in lecturaMods) { console.log(`[DOCENTE] modificaciones solicitadas=1 aplicadas=0 rechazadas=1 motivo=${lecturaMods.ambigua}`); return respuestaTexto(MENSAJE_MODIFICACION_AMBIGUA) }
          modificacionesDelTurno = lecturaMods?.modificaciones ?? []
          valoresPorVerificar = lecturaMods?.verificar ?? []
          const unidadesMods = new Set(modificacionesDelTurno.map((x) => x.unidad))
          const otrosCambios = (clasificacion.alcance_edicion?.cambios ?? []).filter((c) => !c.objetivo.some((id) => unidadesMods.has(id.replace(/\.clave$/, ''))))
          // Un cambio GLOBAL de Nivel0 junto a modificaciones explícitas: si es la misma
          // corrección (corregir / sustituir / actualizar) mandan las del docente; si es
          // otra transformación del documento, no se combinan en silencio.
          const agregarGlobal = otrosCambios.find((c) => c.objetivo.includes('documento') && c.operacion === 'agregar' && !!c.cantidad)
          // Otra transformación GLOBAL (reformular el documento, …): va por la edición
          // completa de siempre, que aplica el título pedido y VERIFICA las demás
          // modificaciones explícitas en el resultado (nunca se descartan en silencio).
          const globalCompleta = !agregarGlobal && otrosCambios.some((c) => c.objetivo.includes('documento') && !['corregir', 'sustituir', 'actualizar'].includes(c.operacion))
          // Con «agregar»: el planificador decide la ampliación y las modificaciones viajan con ella.
          if (agregarGlobal && modificacionesDelTurno.length) modificacionesDelTurno = []
          const alcanceDelTurno = !clasificacion.alcance_edicion || globalCompleta ? clasificacion.alcance_edicion : agregarGlobal && lecturaMods && !('ambigua' in lecturaMods) ? { ...clasificacion.alcance_edicion, cambios: [agregarGlobal] } : modificacionesDelTurno.length ? { ...(clasificacion.alcance_edicion ?? {}), cambios: [...[...unidadesMods].map((u) => { const as = [...new Set(modificacionesDelTurno.filter((x) => x.unidad === u).map((x) => x.aspecto).filter((x): x is Aspecto => x !== 'texto'))]; return { operacion: 'corregir' as const, objetivo: [u], ...(/^R\d+$/.test(u) && as.length ? { aspectos: as } : {}) } }), ...otrosCambios.filter((c) => !c.objetivo.includes('documento'))] } : clasificacion.alcance_edicion
          if (modificacionesDelTurno.length) console.log(`[DOCENTE] modificaciones solicitadas=${modificacionesDelTurno.length} destinos=${modificacionesDelTurno.map((x) => x.destino).join(',')} otros_cambios=${otrosCambios.filter((c) => !c.objetivo.includes('documento')).length}`)
          const decision: ReturnType<typeof planificarEdicion> = alcanceDelTurno ? planificarEdicion(referente.texto, alcanceDelTurno, null, { conservacionExplicita: conservacionExplicita(String(mensaje ?? '')), solicitudPuntaje: solicitudPuntajeDelTurno, mensaje: String(mensaje ?? ''), modificaciones: modificacionesDelTurno }) : { via: 'aclaracion', motivo: 'alcance_omitido', objetivos: [] }
          console.log(lineaEdicion(decision))
          // «R2» con un 2 en varias secciones: la misma aclaración estructurada.
          if (decision.via === 'aclaracion' && decision.motivo === 'identificador_ambiguo' && alcanceDelTurno?.cambios.length === 1) {
            const mapaAmbiguo = mapaDelDocumento(referente.texto)
            const aclaracion = aclararEdicion(decision.objetivos.map((id) => mapaAmbiguo.unidades.find((u) => u.id === id)).filter((u): u is Unidad => !!u), alcanceDelTurno.cambios[0], mapaAmbiguo, String(mensajeParaNivel0 ?? mensaje ?? ''), clasificacion.formato_documento_activo ?? null, formatosDelResultado(clasificacion))
            if (aclaracion) return aclaracion
          }
          const aviso = mensajeDeDecision(decision, mapaDelDocumento(referente.texto))
          if (aviso) return respuestaTexto(aviso)
          if (decision.via === 'anexo' && planAnexo) {
            const combinada = combinarConAnexo(referente.texto, planAnexo, clasificacion.alcance_edicion?.cambios ?? [], clasificacion.formato_documento_activo ?? null)
            if ('respuesta' in combinada) return combinada.respuesta
            anexoDelTurno = { plan: combinada.plan, cantidad: decision.cantidad }
            mensajeConDocumento = construirPromptAnexo(combinada.base, String(mensaje ?? ''), { existentes: planAnexo.existentes, cantidad: decision.cantidad, modo: planAnexo.modo, tituloClaves: planAnexo.claves?.titulo ?? null, puntajeCanonico: planAnexo.puntaje ? lineaPuntajeDeAmpliacion(referente.texto, decision.cantidad, clasificacion.alcance_edicion?.cambios ?? [], solicitudPuntajeDelTurno, String(mensaje ?? '')) : null, tituloPuntaje: planAnexo.puntaje?.titulo ?? null })
            console.log(`[ANEXO] plan modo=${planAnexo.modo} existentes=${planAnexo.existentes} solicitados=${decision.cantidad} puntaje=${planAnexo.puntaje ? 'si' : 'no'} referencias_total=${planAnexo.referencias.filter((r) => r.tipo === 'total').length} referencias_cantidad=${planAnexo.referencias.filter((r) => r.tipo === 'cantidad').length} origen=alcance`)
          }
          // Una edición parcial que tendría que GENERAR contenido de una
          // versión anterior no puede comprobar que reproduce el original:
          // no se reconstruye; aclaración (las operaciones deterministas sí siguen).
          if (decision.via === 'parches' && decision.plan.generar.some((g) => g.motivo === 'solicitada') && versionAnteriorDelTurno) {
            console.log('[EDICION] via=aclaracion motivo=version_anterior_no_verificable')
            return respuestaTexto(MENSAJE_VERSION_ANTERIOR)
          }
          if (decision.via === 'parches') {
            parcialDelTurno = decision.plan
            if (decision.plan.generar.length) mensajeConDocumento = construirPromptParcial(String(mensaje ?? ''), zonasParaPrompt(referente.texto, decision.plan))
          }
        }
        // Edición y entrega en un formato: la edición se genera una sola vez
        // y el archivo sale del resultado (CASO 3, más abajo). El formato lo
        // decidió Nivel0: la entrega depende de la integridad de lo redactado
        // (esDocumentoNuevoEntregable), nunca del título o emoji que elija el modelo.
        if (clasificacion.formato_documento_activo) { tipoHerramientaEfectivo = clasificacion.formato_documento_activo; archivoDecididoPorNivel0 = true }
      }
      // Material NUEVO con un documento activo (relación explícita de Nivel0):
      // se genera por el flujo de siempre y el documento activo queda intacto.
      // Su formato de archivo, si lo pidió («…en Word»), lo detecta el mismo
      // detector que sin documento activo (con referente estaba apagado para
      // que ninguna palabra convirtiera el documento activo).
      if (referente && (clasificacion.relacion_documento_activo === 'nuevo' || clasificacion.relacion_documento_activo === 'deriva') && !tipoHerramientaEfectivo) {
        const deNivel0 = formatosPedidos(clasificacion)[0] ?? null
        archivoDecididoPorNivel0 = !!deNivel0
        tipoHerramientaEfectivo = deNivel0 ?? tipoArchivoSolicitado({ mensaje: mensaje || '', esEdicionDocumento: false, formatoEntrega: null, finalizarArchivo: null })
        console.log(`[REFERENTE] material nuevo con documento activo · formato=${tipoHerramientaEfectivo ?? 'vista_previa'}`)
      }
      // Nivel0 decidió ENTREGAR o CONVERTIR el documento tal como está: el
      // archivo sale de su contenido canónico, sin el modelo grande y sin
      // versión nueva (archivo derivado, [[DERIVADO_DE]]). Un archivo ya
      // generado de esta versión se reutiliza (se vuelve a firmar).
      if (clasificacion.intencion_principal === 'entregar_documento_activo' && referente) {
        const estado = await estadoReferentePromise
        estadoReferenteDecidido = estado
        // El archivo derivado conserva la identidad académica del documento.
        if (estado === 'valido') { const i = await identidadDelReferente(); const h = i ? heredarIdentidad(i, referente.id) : null; if (h) diferirDestinoAlTurno(h) }
        // Archivos ya generados de esta versión y su formato habitual: solo
        // con evidencia canónica (referente válido, conversación propia),
        // nunca con ids del cliente. Un referente aún no guardado no tiene.
        const derivados = estado === 'valido' ? await archivosDerivadosCanonicos(supabaseUser, await conversacionPropia(), referente.id) : []
        const formato = clasificacion.formato_documento_activo ?? derivados[0]?.tipo ?? 'word'
        // Todos los formatos pedidos (regla 32), del MISMO contenido canónico.
        const formatosEntrega = formatosPedidos(clasificacion).length ? formatosPedidos(clasificacion) : [formato]
        if (!referentePermiteEditar(estado)) {
          console.log(`[REFERENTE] entrega decidida por Nivel0 · referente=${estado} — no se entrega`)
          return respuestaTexto(estado === 'invalido' ? MENSAJE_EDICION_SIN_DOCUMENTO : MENSAJE_REFERENTE_NO_VERIFICADO)
        }
        // Operación documental: respuesta abierta y etapa anunciada (lib/chat/operacionChat.ts).
        // Ya cancelada, ni se abre.
        cancelacion.verificar('antes_de_archivo')
        // El referente operativo de esta entrega (puede ser una versión histórica).
        const referenteEntrega = referente
        return respuestaDeOperacion(cancelacion, MENSAJE_ERROR_DOCUMENTO, async (progreso) => {
          const referente = referenteEntrega
          cancelacion.etapa('archivo')
          progreso('archivo', null)
          try {
            // Mismo documento, misma versión y mismo formato (evidencia canónica)
            // y archivo propio, activo y firmable (enlacesArchivoPropio).
            // Solo se reutiliza con la versión editorial vigente; un archivo con
            // formato anterior se regenera desde el mismo contenido (sin IA) y el
            // anterior se conserva tal cual (versionEditorial.ts).
            // Varios formatos: cada uno del MISMO texto canónico; un formato que
            // falla no deshace ni repite los que ya quedaron listos.
            // La fila del perfil del docente se lee una sola vez para todos los formatos.
            let filaPerfilDocente: Promise<unknown> | null = null
            const archivoDe = async (formato: (typeof formatosEntrega)[number]) => {
              const f = formato
              const existente = derivados.find((d) => d.tipo === f)?.archivoId
              const enlacesPrevios = existente ? await enlacesArchivoPropio(userId, existente) : null
              const enlaces = enlacesPrevios && formatoEditorialVigente(enlacesPrevios.ruta) ? enlacesPrevios : null
              if (enlacesPrevios && !enlaces) console.log(`[REFERENTE] archivo ${f} con formato editorial anterior (v${versionEditorialDeRuta(enlacesPrevios.ruta) ?? '-'}) — se regenera`)
              if (existente && enlaces) return { archivo: { tipo: f, nombre: enlaces.nombre, url: enlaces.url, urlVer: enlaces.urlVer, archivoId: existente } as { tipo: string; nombre: string; url: string; urlVer?: string; archivoId?: string }, reutilizado: true }
              filaPerfilDocente ??= Promise.resolve(supabaseUser.from('perfiles_docentes').select('*').eq('id', userId).single()).then((r) => r.data)
              const perfilDocente = await filaPerfilDocente as Parameters<typeof perfilConGrupoAcademico>[0]
              // La identidad académica del documento (canónica o histórica verificable).
              const perfil = perfilConGrupoAcademico(perfilDocente, encabezadoDeIdentidad(await identidadDelReferente()))
              // Fuentes y avisos canónicos del documento (validarReferente), en su anexo.
              const procedencia = estado === 'valido' ? { fuentes: procedenciaDelReferente.fuentes, residuales: residualesDelReferente, calidad: procedenciaDelReferente.calidad } : null
              // Borrador de planeación: el mismo texto de su vista previa, sin el
              // bloque interno «RESUMEN PARA GUARDAR» ni la pregunta de cierre.
              const textoEntrega = esBorradorPlaneacion(referente.texto) ? extraerTextoCompletoBorrador(referente.texto) : referente.texto
              return { archivo: await conReintento(() => ejecutarHerramientaDocumento(formato, textoEntrega, perfil, zonaHoraria, supabaseRAG, userId, { procedencia }), 'generar-archivo-referente', cancelacion.señal), reutilizado: false }
            }
            const listos: { tipo: string; nombre: string; url: string; urlVer?: string; archivoId?: string }[] = []
            const fallidos: string[] = []
            for (const f of formatosEntrega) {
              try {
                const { archivo, reutilizado } = await archivoDe(f)
                listos.push(archivo)
                console.log(`[REFERENTE] entrega decidida por Nivel0 · formato=${f} · referente=${estado} · reutilizado=${reutilizado}`)
              } catch (err) {
                // Sin ningún archivo listo, el error es el de la operación completa.
                if (esCancelacionChat(err) || !listos.length && f === formatosEntrega[formatosEntrega.length - 1]) throw err
                console.error(`[REFERENTE] no se pudo preparar el ${f} (los demás formatos se conservan):`, err)
                fallidos.push(f)
              }
            }
            if (!listos.length) throw new ErrorOperacion(MENSAJE_ERROR_DOCUMENTO)
            const marcadores = listos.map((a) => `[[DOCUMENTO_ARCHIVO:${Buffer.from(JSON.stringify(a), 'utf-8').toString('base64')}]]`).join('\n')
            vincularResultado({ documentoOrigenId: referente.id })
            const noListos = fallidos.length ? `\n\nNo pude preparar ${fallidos.map((f) => `el ${f === 'word' ? 'Word' : f === 'pdf' ? 'PDF' : f === 'powerpoint' ? 'PowerPoint' : 'Excel'}`).join(' ni ')} en este momento; pídemelo de nuevo y lo preparo con el mismo contenido.` : ''
            const extra = await extraDeAdicionales()
            return `${confirmacionFinalOperacion({ resultado: 'entrega', formato: listos[0].tipo, formatos: listos.map((a) => a.tipo), documento: tipoDelDocumento(referente.texto) })}${noListos}${extra ? `\n\n${extra}` : ''}\n${marcadores}${marcadorDerivadoDe(referente.id)}`
          } catch (err) {
            if (esCancelacionChat(err)) throw err
            if (err instanceof HerramientaNoDisponibleError) throw new ErrorOperacion(err.message)
            console.error(`Error entregando el documento referente [${err instanceof ErrorHerramientaDocumento ? err.codigo : formato}]:`, err)
            throw new ErrorOperacion(MENSAJE_ERROR_DOCUMENTO)
          }
        }, { intencion: 'entregar', formato, referenteId: referente.id, documento: tipoDelDocumento(referente.texto) })
      }
      // Duración de una planeación expresada en sesiones, clases, días o
      // semanas (determinista): completa lo que el clasificador no tomó y
      // evita preguntar algo que el docente ya dijo. Ver
      // duracionSolicitadaEnMensaje.
      let unidadDuracionDelTurno: 'sesiones' | 'clases' | null = null
      if (clasificacion.intencion_principal === 'planeacion_generar' && clasificacion.accion_planeacion_generar !== 'aprobar') {
        const duracion = duracionSolicitadaEnMensaje(esEdicionDocumento ? instruccionDeEdicion(String(mensaje ?? '')) : String(mensaje ?? ''))
        const sinDuracion = !clasificacion.duracion_dias_planeacion && !clasificacion.duracion_semanas_planeacion && !(clasificacion.fecha_inicio_planeacion && clasificacion.fecha_fin_planeacion)
        if (duracion && sinDuracion) {
          clasificacion.duracion_dias_planeacion = duracion.duracionDias
          clasificacion.duracion_semanas_planeacion = duracion.duracionSemanas
          clasificacion.datos_faltantes = clasificacion.datos_faltantes.filter((d) => d !== 'fecha_o_duracion')
        }
        if (duracion && (duracion.unidad === 'sesiones' || duracion.unidad === 'clases') && duracion.duracionDias === clasificacion.duracion_dias_planeacion) unidadDuracionDelTurno = duracion.unidad
      }
      requiereConsultaOficial = clasificacion.requiere_consulta_oficial === true
      intencionFuentesDelTurno = clasificacion.fallo_tecnico ? undefined : clasificacion.intencion_fuentes
      // Política única de recuperación (lib/acervo/politicaFuentes.ts), fase de
      // intención: en una generación de material educativo la marca de Nivel0 por
      // sí sola no decide (solicitudes equivalentes, mismo camino); la suficiencia
      // del acervo se resuelve después de recuperarlo.
      materialDelTurnoFuentes = clasificacion.intencion_principal === 'conversacion_general' && (tipoMaterialExplicito(String(mensaje ?? '')) !== null || (clasificacion.perfil_contenido?.tipos ?? []).includes('evaluacion_con_claves'))
      {
        const entrada = { material: materialDelTurnoFuentes, explicita: !materialDelTurnoFuentes && pideFuentesNuevas(intencionFuentesDelTurno, String(mensaje ?? '')), vigencia: requiereVigencia(String(mensaje ?? '')), normativa: clasificacion.consulta_normativa === true, nivel0: requiereConsultaOficial, acervo: 'no_consultado' as const }
        const p = politicaDeRecuperacion(entrada)
        requiereConsultaOficial = p.externa
        console.log(lineaPoliticaFuentes(p, entrada, 'intencion'))
      }
      if (requiereConsultaOficial) {
        console.log(`[CONSULTA_OFICIAL] activada — intencion=${clasificacion.intencion_principal}`)
      }
      // Documento NUEVO sin documento activo: los formatos que decidió Nivel0
      // (regla 29) prevalecen sobre la detección de palabras, que solo queda
      // como respaldo cuando Nivel0 no nombró ninguno.
      if (!referente && !esEdicionDocumento && !clasificacion.fallo_tecnico && clasificacion.intencion_principal === 'conversacion_general') {
        const deNivel0 = formatosPedidos(clasificacion)[0] ?? null
        if (deNivel0) {
          if (deNivel0 !== tipoHerramientaEfectivo) console.log(`[PIPELINE] formato del documento nuevo decidido por Nivel0: ${deNivel0} (detección léxica: ${tipoHerramientaEfectivo ?? 'ninguno'})`)
          tipoHerramientaEfectivo = deNivel0
          archivoDecididoPorNivel0 = true
        }
      }
      // Nivel0 complementa la detección léxica de archivo: una evidencia solo
      // implícita (sin formato de destino, creación ni entrega) no convierte
      // en documento una consulta oficial o normativa que Nivel0 identificó
      // como conversación. Una solicitud clara siempre se conserva.
      if (tipoHerramientaEfectivo && !archivoDecididoPorNivel0 && !esEdicionDocumento && !edicionDelReferente && clasificacion.intencion_principal === 'conversacion_general'
        && (requiereConsultaOficial || clasificacion.consulta_normativa === true) && evidenciaSolicitudArchivo(String(mensaje ?? '')) === 'implicita') {
        console.log(`[PIPELINE ${ETIQUETA_MODULO[tipoHerramientaEfectivo]}:deteccion] evidencia implícita y Nivel0 conversacional (consulta oficial) — sin archivo`)
        tipoHerramientaEfectivo = null
      }
      // Diagnóstico — nunca visible al maestro. Con esto se puede ver en
      // vercel logs EXACTAMENTE por qué una consulta como "¿cuántas
      // faltas tiene Audrey?" no llegó a responder con el dato real: si
      // el clasificador no resolvió al alumno, si sesion.ciclo_escolar_id
      // viene null (el contexto activo del docente no tiene ciclo
      // escolar configurado), o si consultarAsistenciaAlumno falló.
      console.log(
        `[NIVEL0] intencion=${clasificacion.intencion_principal} nivel=${clasificacion.nivel_ejecucion} perfil=${perfilContenidoDelTurno ? `${perfilContenidoDelTurno.tipos.join('+')}:${perfilContenidoDelTurno.riesgo}` : '-'} perfil_origen=${origenPerfilDelTurno} alumno_resuelto=${!!clasificacion.entidades_resueltas.alumno_id} alumno_mencionado=${!!clasificacion.entidades_resueltas.alumno_nombre_detectado} alumno_ambiguo=${clasificacion.entidades_resueltas.alumno_ambiguo} datos_faltantes=${clasificacion.datos_faltantes.length} ciclo_activo=${!!sesion.ciclo_escolar_id}`
      )

      // Hito 4d-2 — fichas descriptivas y reportes de evaluación: los
      // produce el motor académico (expediente + valoración validada +
      // maqueta); el modelo conversacional no redacta ni reescribe su
      // contenido. Alumno, grupo, ciclo y periodo salen de datos canónicos;
      // si algo es ambiguo o falta, se pregunta.
      if ((esIntencionAcademica(clasificacion.intencion_principal) || clasificacion.intencion_principal === 'ajustar_documento_academico' || continuacionAcademica?.operacion) && userId) {
        let respuestaAcademica: Response | null = null
        try {
          const conversacionAcademica = await conversacionPropia()
          const [periodosAcademicos, referentesAcademicos] = await Promise.all([
            sesion.ciclo_escolar_id ? periodosEvaluacionDelCiclo(supabaseUser, sesion.ciclo_escolar_id) : Promise.resolve([]),
            referentesDeConversacion(supabaseUser, conversacionAcademica),
          ])
          const base = {
            clasificacion,
            grupoId: sesion.grupo_activo_id,
            cicloEscolarId: sesion.ciclo_escolar_id,
            alumnos: sesion.alumnos_del_grupo_activo,
            alumnoEnPantalla: alumnoEnPantallaDelGrupo(contexto, sesion.alumnos_del_grupo_activo),
            periodos: periodosAcademicos,
          }
          // Hito 4d-3: un ajuste apunta al documento real (nombrado o el
          // inmediato); una generación solo toma el referente inmediato.
          const resolucion = clasificacion.intencion_principal === 'ajustar_documento_academico' || continuacionAcademica?.operacion
            ? await resolverAjusteAcademico({
              ...base,
              referentes: referentesAcademicos,
              // Documentos guardados de la identidad canónica (sin IA), del
              // grupo y ciclo activos, con la sesión del docente.
              consultarAlcances: sesion.grupo_activo_id && sesion.ciclo_escolar_id
                ? consultaAlcancesCanonicos(supabaseUser, userId, sesion.grupo_activo_id, sesion.ciclo_escolar_id)
                : async () => ({ ok: false as const }),
              continuacion: continuacionAcademica,
            })
            : resolverSolicitudAcademica({ ...base, intencion: clasificacion.intencion_principal as IntencionAcademica, referente: referentesAcademicos.inmediato })
          // Operación estructurada, sin texto libre ni datos personales.
          const op = resolucion.tipo === 'solicitud' ? resolucion.solicitud.operacion : null
          console.log(`[NIVEL0] ${clasificacion.intencion_principal} — ${resolucion.tipo}${op ? ` op=${op.tipo} seccion=${op.seccion ?? 'documento'} cantidad=${op.cantidad ?? 'ninguna'} confirmada=${!!op.confirmada}` : ''}${continuacionAcademica?.operacion ? ' continuacion=cantidad' : ''}`)
          if (resolucion.tipo === 'pregunta') respuestaAcademica = respuestaTexto(resolucion.texto)
          else if (resolucion.tipo === 'solicitud') {
            const depsDocumento = dependenciasDocumentoReales({ sbDocente: supabaseUser, sbServidor: supabaseRAG, cliente: medirCliente(client, telemetriaUso, 'herramienta'), hoy: fechaISOHoy(zonaHoraria), zonaHoraria: zonaHoraria || 'America/Mexico_City' })
            respuestaAcademica = respuestaTexto(await atenderDocumentoAcademico(resolucion, { sbDocente: supabaseUser, docenteId: userId, generar: (s) => generarDocumentoAcademico(s, depsDocumento) }))
          }
          // 'no_academico': el documento más reciente es de otro tipo; sigue su flujo.
        } catch (e) {
          console.error('[NIVEL0] documento académico — excepción:', e)
          respuestaAcademica = respuestaTexto('No pude preparar el documento en este momento. Intenta de nuevo en unos minutos.')
        }
        if (respuestaAcademica) return respuestaAcademica
      }

      // Caso: falta un dato esencial o hay ambigüedad → no se ejecuta
      // nada todavía, se le pide al docente que aclare.
      if (clasificacion.datos_faltantes.length > 0 || clasificacion.entidades_resueltas.alumno_ambiguo) {
        if (clasificacion.entidades_resueltas.alumno_ambiguo) {
          const opciones = clasificacion.entidades_resueltas.opciones_alumno_ambiguo.join(', ')
          return respuestaTexto(`Tengo más de un alumno que coincide con ese nombre: ${opciones}. ¿A cuál te refieres?`)
        }
        if (clasificacion.datos_faltantes.includes('alumno')) {
          return respuestaTexto('¿De qué alumno se trata?')
        }
        if (clasificacion.datos_faltantes.includes('descripcion_incidencia')) {
          return respuestaTexto('¿Qué fue lo que pasó exactamente?')
        }
        if (clasificacion.datos_faltantes.includes('fecha_o_duracion')) {
          return respuestaTexto('¿Para cuántos días o qué fechas te gustaría esta planeación?')
        }
      }

      // Separación estricta entre conversación libre y consultas de
      // módulos internos (ver lib/asistente/herramientasModulo.ts): si
      // la intención clasificada pertenece a un módulo con Herramienta
      // registrada (Asistencias, Incidencias, Apoyo, Documentos, y
      // cualquier futura que se registre ahí), la respuesta sale
      // ÚNICAMENTE de esa Herramienta — nunca del modelo grande. Único
      // punto de entrada para todas ellas; ver ese archivo para la
      // lista completa y por qué ficha_descriptiva/planeacion_generar/
      // consultar_calendario NO están ahí (generación/razonamiento
      // real, no una cifra fija).
      // La consulta de documentos guardados nunca intercepta una petición
      // explícita de producir uno (crear uno nuevo o convertir uno
      // existente), aunque el clasificador haya devuelto
      // consultar_documentos: esa petición sigue el flujo de generación de
      // siempre, sin otra llamada al modelo.
      const accionDocumental = clasificacion.intencion_principal === 'consultar_documentos' ? pideProducirDocumento(String(mensaje ?? '')) : null
      if (accionDocumental) {
        console.log(`[NIVEL0] consultar_documentos no aplica — el mensaje pide ${accionDocumental} un documento; sigue el flujo de generación`)
      }
      marcarTelemetria('tool:execution_started')
      const ctxHerramienta: ContextoEjecucionHerramienta = {
        sb: supabaseUser,
        sesion,
        userId,
        zonaHoraria,
        canal: channel === 'voice' ? 'voice' : 'text',
        conversacionId: clasificacion.intencion_principal === 'planeacion_consultar' ? await conversacionPropia() : null,
        // Hito 3d: periodo/campo/proyecto se leen del texto; «este alumno»
        // = el abierto en pantalla, solo si es del grupo activo. Con
        // solicitudes adicionales (regla 32), solo las palabras de la principal.
        mensaje: hayAdicionales() && clasificacion.descripcion_principal ? clasificacion.descripcion_principal : String(mensaje ?? ''),
        alumnoEnPantalla: alumnoEnPantallaDelGrupo(contexto, sesion.alumnos_del_grupo_activo),
        // Asistencia: una continuación sin periodo propio hereda el de la
        // respuesta anterior (mismo grupo); una consulta nueva, nunca.
        periodoReferido: referenteAsistencia && esConsultaAsistencia(clasificacion.intencion_principal)
          && ((consultaCanonica && 'heredaPeriodo' in consultaCanonica && consultaCanonica.heredaPeriodo) || (!consultaCanonica && (clasificacion.referencia_turno_anterior === true || /^\s*[¿¡]?\s*y\b/i.test(String(mensaje ?? '')))))
          ? referenteAsistencia.periodo : null,
      }
      // Continuidad: el mensaje se refiere a lo que se respondió antes con
      // datos confirmados («con esos resultados», «¿por qué?», «dímelo»). La
      // evidencia de ESE mensaje se reconstruye por sus referencias (no se
      // consultan datos actuales distintos, ni se usa el texto anterior como
      // fuente). Una consulta nueva explícita (referencia_turno_anterior
      // false) siempre consulta datos actuales.
      // Consulta normativa fundamentada: memoria normativa PRIMERO.
      // - consulta_normativa: publicación concreta (conversación o nombre).
      // - requiere_consulta_oficial: pregunta oficial general; solo una
      //   coincidencia exacta o fuerte en la memoria la atiende (sin IA extra).
      // La evidencia entra a la MISMA llamada conversacional. Una referencia
      // ambigua o inexistente en la conversación se responde de forma
      // determinista; una publicación que no está en la memoria pasa a la
      // consulta oficial externa (nunca a una disposición sustituta). Cualquier
      // otra intención (planeación, registro, documentos) conserva su camino.
      const turnoOficial = (clasificacion.consulta_normativa === true || requiereConsultaOficial) && clasificacion.intencion_principal === 'conversacion_general'
      if (turnoOficial && !edicionDelReferente && !accionDocumental && !tieneImagenAdjunta && supabaseUser && userId) {
        const modo = clasificacion.consulta_normativa === true ? 'consulta' as const : 'memoria_primero' as const
        const preparacion = await prepararConsultaNormativa({
          sb: supabaseUser, docenteId: userId, mensaje: String(mensaje ?? ''), referencia: clasificacion.referencia_normativa ?? null, referentes: referentesNormativos, modo,
          almacen: almacenServidor(clienteServidorArchivos(), true),
        }).catch((e) => {
          console.error('[CONSULTA_NORMATIVA] error', e instanceof Error ? e.message : e)
          return modo === 'consulta'
            ? { tipo: 'respuesta' as const, texto: 'No pude consultar la memoria normativa en este momento. Intenta de nuevo en unos segundos.', motivo: 'error', fuentes: [] }
            : { tipo: 'sin_memoria' as const, motivo: 'error' }
        })
        rutaDelTurno = preparacion.tipo === 'evidencia' ? 'normativa' : preparacion.tipo === 'respuesta' ? 'normativa_determinista' : preparacion.tipo === 'referencia' ? 'referencia_anterior' : 'consulta_oficial'
        telemetriaUso.fijarRuta(rutaDelTurno)
        console.log(`[RUTA_CHAT] ruta=${rutaDelTurno} modo=${modo} nivel0_referencia=${JSON.stringify(clasificacion.referencia_normativa ?? null)} resultado=${preparacion.tipo === 'evidencia' ? `resuelta via=${preparacion.via}` : preparacion.motivo}`)
        if (preparacion.tipo === 'respuesta') {
          // Determinista: sin modelo ni filtro; las alternativas viajan como
          // referente persistente (sin enlace: aún no hay documento elegido).
          return respuestaTexto(`${preparacion.texto}${preparacion.fuentes.length ? marcarFuentesDelTurno(preparacion.fuentes) : ''}`)
        }
        // Anáfora a un documento oficial de referencia: su evidencia la
        // reconstruye la recuperación de referencias (más abajo).
        if (preparacion.tipo === 'referencia') referenteOficialDelTurno = preparacion.referencia
        else if (preparacion.tipo === 'sin_memoria') requiereConsultaOficial = true
        else {
          const pq = preparacion.paquete
          normativaDelTurno = { paquete: pq, filtro: new FiltroNormativo(pq), via: preparacion.via, recuperacionMs: preparacion.recuperacionMs }
          contextoEnriquecido += `\n\n${CONTRATO_FUNDAMENTACION}\n\n${paqueteParaModelo(pq)}`
          requiereConsultaOficial = false
          console.log(`[CONSULTA_NORMATIVA] evidencia via=${preparacion.via} canonico=${preparacion.canonico.origen} cobertura=${preparacion.canonico.cobertura} caracteres=${preparacion.canonico.caracteres} analisis=${pq.metadatos.estadoAnalisis} version_vigente=${pq.version.esVigente} afirmaciones=${pq.afirmaciones.length} fragmentos=${pq.fragmentos.length} tokens_estimados=${pq.presupuesto.tokensEstimados} ampliado=${pq.presupuesto.ampliado} instrumentos=${pq.estructura.length || 1} roles=${[...new Set([...pq.fragmentos, ...pq.afirmaciones].map((x) => x.rol))].join(',') || '-'} listas=${pq.listas.length} ausencias=${pq.ausencias.enDocumento.length}/${pq.ausencias.relacionados.length} recuperacion_ms=${preparacion.recuperacionMs}`)
        }
      }
      // Referencias oficiales: si la solicitud pide fundamentación, se
      // recuperan ANTES de generar los fragmentos pertinentes del texto
      // canónico del catálogo (evidencia consultada), sin IA; una pregunta
      // conceptual sencilla no consulta nada.
      if (!normativaDelTurno && !accionDocumental && !tieneImagenAdjunta && (clasificacion.intencion_principal === 'conversacion_general' || clasificacion.intencion_principal === 'consultar_calendario')) {
        turnoConReferencias = !tipoHerramientaEfectivo && !esEdicionDocumento && !pideProducirDocumento(String(mensaje ?? ''))
        try {
          const catalogo = await catalogoReferencias(supabaseRAG)
          catalogoDelTurno = catalogo
          const mencionadosEnMensaje = resolverMenciones(String(mensaje ?? ''), catalogo)
          // Solicitud exclusiva del enlace de un referente oficial inequívoco:
          // respuesta directa con su metadata confirmada, sin llamada principal.
          // Varios referentes o cualquier otra petición siguen su flujo.
          if (turnoConReferencias && catalogo.length && soloPideEnlace(String(mensaje ?? ''), mencionadosEnMensaje)) {
            const directa = await enlaceDeReferente(supabaseRAG, String(mensaje ?? ''), { mencionados: mencionadosEnMensaje, ultimoMensaje: fuentesReferidasLeidas, referentes: referentesNormativos, delTurno: referenteOficialDelTurno }, catalogo, new Date().toISOString())
            console.log(`[REFERENCIAS] solicitud de enlace: ${directa ? `respuesta directa documento=${directa.fuente.documentoId} version=${directa.fuente.versionId} consultada=${directa.fuente.consultada}` : 'sin referente inequívoco; flujo ordinario'}`)
            if (directa) {
              rutaDelTurno = 'enlace_directo'
              telemetriaUso.fijarRuta(rutaDelTurno)
              return respuestaTexto(`${textoEnlaceOficial(directa.fuente, directa.versionPosterior)}${marcarFuentesDelTurno([directa.fuente])}`)
            }
          }
          // Referente de una continuación: el que resolvió la anáfora o, si el
          // mensaje continúa el turno anterior, la fuente oficial más reciente
          // de la conversación. Un documento nombrado en el mensaje manda.
          const continua = clasificacion.referencia_turno_anterior === true || clasificacion.referencia_normativa?.tipo === 'anafora' || refiereFuenteAnterior(String(mensaje ?? '')) || seRefiereAlTurnoAnterior(String(mensaje ?? ''))
          const referente = mencionadosEnMensaje.length ? null : referenteOficialDelTurno ?? (continua ? referenciaOficialMasReciente(referentesNormativos) : null)
          if (turnoConReferencias && catalogo.length && (referente || necesitaFundamentacion(String(mensaje ?? ''), requiereConsultaOficial, mencionadosEnMensaje))) {
            // Evidencia exacta de la fuente citada (identidad, versión y unidades validadas en el servidor).
            const delReferente = referente ? await evidenciaDeReferente(supabaseRAG, String(mensaje ?? ''), referente, catalogo) : null
            if (referente) console.log(`[REFERENCIAS] referente anterior: ${delReferente ? `valido exactas=${delReferente.exactas} descartadas=${delReferente.descartadas} fragmentos=${delReferente.fragmentos.length} version_posterior=${delReferente.versionPosterior} suficiente=${delReferente.suficiente}` : 'no_valido'}`)
            let fragmentos = delReferente?.fragmentos ?? []
            let suficiente = !!delReferente?.suficiente
            if (!suficiente) {
              // Sin evidencia suficiente de la fuente citada: recuperación de siempre.
              const perfilPertinencia = await cargarPerfilEntrega(supabaseUser, userId)
              const recuperados = await recuperarEvidencia(supabaseRAG, String(mensaje ?? ''), catalogo, mencionadosEnMensaje, { entidades: perfilPertinencia.entidades, fase: faseDelGrupo(perfilPertinencia.niveles, sesion.grupo_activo_grado) })
              fragmentos = [...fragmentos, ...recuperados.filter((r) => !fragmentos.some((f) => f.documento.id === r.documento.id && f.unidad.id === r.unidad.id))].slice(0, 6)
              suficiente = !referente && evidenciaLocalSuficiente(String(mensaje ?? ''), fragmentos, mencionadosEnMensaje)
            }
            if (fragmentos.length) {
              const nota = delReferente?.versionPosterior ? '\nNota: es la versión del documento citada en esta conversación; existe una versión posterior registrada del mismo documento (no se sustituyó). Dilo si es pertinente.' : ''
              contextoEnriquecido += `\n\n${bloqueEvidencia(fragmentos)}${nota}`
              fuentesDelTurno = [...fuentesDelTurno, ...fuentesDeFragmentos(fragmentos, new Date().toISOString())]
            }
            // Memoria oficial primero: si basta, no hace falta la búsqueda
            // externa; si una fuente citada no alcanza, se consulta la oficial.
            if (suficiente) requiereConsultaOficial = false
            else if (referente) requiereConsultaOficial = true
            console.log(`[REFERENCIAS] fundamentación: documentos=${new Set(fragmentos.map((f) => f.documento.id)).size} fragmentos=${fragmentos.length} suficiente=${suficiente} busqueda_externa=${requiereConsultaOficial}`)
          }
        } catch (e) {
          console.error('[REFERENCIAS] no se pudo consultar el catálogo:', (e as Error).message)
        }
      }
      // Acervo educativo (F2): ANTES de generar, evidencia verificada para una
      // respuesta educativa (conversación, planeación o material) con tema.
      // Fase: la explícita del mensaje o la del grupo activo. Sin IA; una
      // consulta sin términos de tema o sin fragmentos pertinentes no añade
      // evidencia y el asistente responde con su conocimiento general, con la
      // instrucción de precisión educativa de todo turno educativo con tema.
      // Una edición del documento activo que cambia su contenido también es
      // educativa: su tema sale del título del documento más la instrucción.
      // Contexto educativo CANÓNICO (contextoDeDestino): el grado o nivel que
      // pida el docente; si no, el del documento SOLO cuando se modifica; si
      // no, el del grupo activo. El mismo para el generador, la evidencia y el
      // verificador; nunca se hereda el grado de un documento ajeno.
      if (userId && !normativaDelTurno && !tieneImagenAdjunta && !esEdicionDocumento
        && generaContenidoEducativo({ intencion: clasificacion.intencion_principal, accionPlaneacion: clasificacion.accion_planeacion_generar, accionDocumental: !!accionDocumental, edicionDelReferente: !!edicionDelReferente })) {
        const edicionConContenido = edicionDelReferente && referente ? referente : null
        try {
          const perfilAcervo = await cargarPerfilEntrega(supabaseUser, userId)
          const faseGrupoAcervo = faseDelGrupo(perfilAcervo.niveles, sesion.grupo_activo_grado)
          contextoGrupoDelTurno = contextoDelGrupo(perfilAcervo.niveles, sesion.grupo_activo_grado, faseGrupoAcervo)
          // CONTEXTO ACADÉMICO UNIFICADO: una sola resolución por turno, que
          // consumen el acervo, la indicación al generador, la planeación y el
          // verificador. Lo explícito del docente manda (un material nuevo para
          // otro grado); si no, con un referente que se consulta, modifica,
          // deriva o entrega, el destino canónico del referente (su linaje);
          // una conversación ajena usa el del grupo.
          const destinoMensaje = contextoDeDestino({ mensaje: String(mensaje ?? ''), documentoEditado: null, grupo: contextoGrupoDelTurno })
          const relacionTurno = clasificacion.relacion_documento_activo
          // Un material nuevo e independiente («nuevo») usa el grupo; uno DERIVADO, el del referente.
          const usaReferente = !!referente && (relacionTurno === 'consulta' || relacionTurno === 'modifica' || relacionTurno === 'deriva' || relacionTurno === 'entrega' || !!ajusteDeBorradorActivo || !!edicionDelReferente)
          let destino: ContextoDestino = destinoMensaje
          let origenDelDestino: string | null = null
          if (destinoMensaje.origen === 'grupo' && usaReferente) {
            const delReferente = await resolverDestinoDelReferente(supabaseUser, await conversacionPropia(), referente!, historialMensajes, (await estadoReferentePromise) === 'valido' ? procedenciaDelReferente.identidad ?? null : null)
            if (delReferente.origen === 'desconocido') destinoDesconocidoDelTurno = true
            origenDelDestino = delReferente.origen
            const d = delReferente.destino
            if (d) destino = { nivel: d.nivel ?? contextoGrupoDelTurno.nivel, grado: d.grado, fase: d.fase ?? (d.grado === contextoGrupoDelTurno.grado ? contextoGrupoDelTurno.fase : null), origen: 'documento', ...(d.letra ? { grupo: d.letra } : {}) }
            console.log(`[DESTINO] referente origen=${delReferente.origen} relacion=${relacionTurno ?? '-'}`)
          }
          // Compatibilidad con la identidad REGISTRADA del grupo, una vez: sin
          // compatibilidad demostrada, nada académico del grupo entra al turno.
          if (destino.origen !== 'grupo' || destinoDesconocidoDelTurno) {
            const identidad = sesion.grupo_activo_id ? await identidadDelGrupo(supabaseUser, sesion.grupo_activo_id) : null
            const pedido = destinoDesconocidoDelTurno ? null : { ...destino, letra: destino.grupo ?? null }
            compatibilidadDelTurno = !pedido || !identidad ? 'indeterminado' : compatibilidadDestino(pedido, identidad)
            // Lo que el documento declara en su encabezado (lo escribió el modelo)
            // puede demostrar una diferencia, pero sus vacíos no excluyen al grupo:
            // indeterminado por falta de grado en el encabezado = el del grupo.
            if (origenDelDestino === 'documento' && compatibilidadDelTurno === 'indeterminado' && identidad) compatibilidadDelTurno = 'compatible'
            if (compatibilidadDelTurno !== 'compatible') {
              destinoAjenoDelTurno = pedido ?? { nivel: null, grado: null, fase: null }
              contextoEnriquecido += `\n\n${instruccionDestinoAjeno(pedido)}`
              console.log(`[DESTINO] destino=${pedido?.nivel ?? '-'}:${pedido?.grado ?? '-'}${pedido?.letra ? `:${pedido.letra}` : ''} grupo=${identidad?.nivel ?? '-'}:${identidad?.grado ?? '-'}:${identidad?.letra ?? '-'} ${compatibilidadDelTurno} — sin datos académicos del grupo`)
            }
          }
          contextoEducativoDelTurno = destino
          // IDENTIDAD ACADÉMICA del documento que produzca este turno (la guarda el
          // turno duradero solo si el mensaje lleva un documento): lo que pidió el
          // docente (con la letra solo si la indicó); si no, la del referente
          // (canónica o histórica verificable, su procedencia intacta); si no, el
          // grupo CONFIRMADO de la conversación al crear el material. Nunca el
          // encabezado que escriba la IA.
          const cicloDelTurno = obtenerFechaHora(zonaHoraria).cicloEscolar
          if (destinoMensaje.origen === 'explicito') identidadAcademicaDelTurno = construirIdentidad({ nivel: destinoMensaje.nivel, grado: destinoMensaje.grado, fase: destinoMensaje.fase, grupo: destinoMensaje.grupo ?? null, ciclo: cicloDelTurno, procedencia: 'solicitud', desde: usaReferente ? referente!.id : null })
          else if (usaReferente) { const base = await identidadDelReferente(); identidadAcademicaDelTurno = base ? heredarIdentidad(base, referente!.id) : null }
          else {
            const grupoCreacion = sesion.grupo_activo_id && !sesion.grupo_no_disponible ? await identidadDelGrupo(supabaseUser, sesion.grupo_activo_id) : null
            identidadAcademicaDelTurno = grupoCreacion?.nivel && grupoCreacion.grado ? construirIdentidad({ nivel: grupoCreacion.nivel, grado: grupoCreacion.grado, grupo: grupoCreacion.letra, ciclo: cicloDelTurno, procedencia: 'grupo' }) : { nivel: null, grado: null, fase: null, grupo: null, ciclo: cicloDelTurno, procedencia: 'desconocida' }
          }
          if (identidadAcademicaDelTurno) diferirDestinoAlTurno(identidadAcademicaDelTurno)
          console.log(`[IDENTIDAD] procedencia=${identidadAcademicaDelTurno?.procedencia ?? '-'} nivel=${identidadAcademicaDelTurno?.nivel ?? '-'} grado=${identidadAcademicaDelTurno?.grado ?? '-'} grupo=${identidadAcademicaDelTurno?.grupo ? 'si' : 'no'} heredada=${identidadAcademicaDelTurno?.desde ? 'si' : 'no'}`)
          const indicacion = textoContextoDestino(destino)
          if (indicacion) contextoEnriquecido += `\n\n${indicacion}`
          // Precisión en TODA generación educativa (con o sin acervo).
          contextoEnriquecido += `\n\n${INSTRUCCION_PRECISION_EDUCATIVA}`
          console.log(`[CONTEXTO_EDUCATIVO] origen=${destino.origen} nivel=${destino.nivel ?? '-'} grado=${destino.grado ?? '-'} fase=${destino.fase ?? '-'}`)
        } catch (e) {
          console.error('[CONTEXTO_EDUCATIVO] sin contexto del grupo:', (e as Error).message)
        }
        // Acervo educativo (F2): ANTES de generar, evidencia verificada con el
        // mismo contexto canónico. Edición: tema real del documento (campo
        // «Tema:» o título y términos de su contenido) + la instrucción; sus
        // fuentes anteriores solo se prefieren y se presentan únicamente si se
        // vuelven a citar. Sin IA; sin términos de tema o sin fragmentos
        // pertinentes no hay evidencia (precisión educativa igual).
        // Edición parcial puramente estructural (sin zonas de contenido por
        // generar): no hace falta evidencia curricular.
        const soloEstructural = !!parcialDelTurno && parcialDelTurno.generar.every((g) => g.motivo === 'dependencia')
        if (soloEstructural) console.log('[ACERVO] omitido motivo=edicion_estructural')
        let acervoConsultado = false
        if (acervoActivo() && contextoEducativoDelTurno && !soloEstructural) {
          try {
            const temaEdicion = edicionConContenido ? temaDelDocumento(edicionConContenido.texto) : null
            // Tema que Nivel0 ya extrajo en su llamada (solo si el docente lo dijo): primero, con prioridad.
            const temaNivel0 = typeof clasificacion.tema_planeacion === 'string' && clasificacion.tema_planeacion.trim() ? `${clasificacion.tema_planeacion.trim()} ` : ''
            const consultaAcervo = temaEdicion ? `${temaEdicion.tema} ${String(mensaje ?? '')} ${temaEdicion.frecuentes}` : `${temaNivel0}${String(mensaje ?? '')}`
            const preferidas = edicionConContenido ? new Set(fuentesReferidasLeidas.filter((f) => f.tipo === 'acervo').map((f) => `${f.identidad}@${f.pagina ?? ''}`)) : undefined
            evidenciaAcervo = await prepararEvidenciaAcervo(supabaseRAG, consultaAcervo, { faseGrupo: contextoEducativoDelTurno.fase, contextoGrupo: contextoEducativoDelTurno, contextoFijo: contextoEducativoDelTurno, curricular: true, preferidas, tema: temaEdicion ? temaEdicion.tema : temaNivel0.trim() || null })
            const bloqueAcervo = evidenciaAcervo ? bloqueEvidenciaAcervo(evidenciaAcervo) : ''
            // La precisión ya va en todo turno educativo (arriba); aquí solo la evidencia.
            if (bloqueAcervo) contextoEnriquecido += `\n\n${bloqueAcervo}`
            caracteresEvidencia = bloqueAcervo.length
            console.log(`[ACERVO] intencion=${clasificacion.intencion_principal} fase=${evidenciaAcervo?.fase ?? '-'} terminos=${evidenciaAcervo?.terminos.join(',') ?? '-'} recuperados=${evidenciaAcervo?.recuperados ?? 0} piezas=${evidenciaAcervo?.piezas.map((x) => `${x.clave}:${x.fragmento.identidad}${x.fragmento.pagina ? `@${x.fragmento.pagina}` : ''}${x.complementaria ? '(complementaria)' : ''}`).join(',') || '-'} caracteres=${bloqueAcervo.length} ms=${evidenciaAcervo?.ms ?? 0} pertinencia=nucleo:${evidenciaAcervo?.pertinencia?.nucleo?.join('+') || '-'},encuadre:${evidenciaAcervo?.pertinencia?.encuadre?.join('+') || '-'},distintivos:${evidenciaAcervo?.pertinencia?.distintivos.join('+') || '-'},requeridos:${evidenciaAcervo?.pertinencia?.requeridos ?? 0},genericos_descartados:${evidenciaAcervo?.pertinencia?.genericos ?? 0}`)
          } catch (e) {
            evidenciaAcervo = null
            console.error('[ACERVO] sin evidencia (falla de recuperación):', (e as Error).message)
          }
          acervoConsultado = true
        }
        // Política única, fase de evidencia (independiente de ACERVO_EDUCATIVO):
        // el acervo primero si está activo; la consulta oficial externa si el
        // docente la pidió y el acervo no cubre el contenido (o no se consultó:
        // acervo apagado = cero consultas al acervo), o si se requieren datos
        // actuales. Solo fija la habilitación de la búsqueda (una por turno).
        if (materialDelTurnoFuentes && clasificacion.consulta_normativa !== true && !soloEstructural) {
          const entrada = { material: true, explicita: pideFuentesNuevas(intencionFuentesDelTurno, String(mensaje ?? '')), vigencia: requiereVigencia(String(mensaje ?? '')), normativa: false, nivel0: clasificacion.requiere_consulta_oficial === true, acervo: acervoConsultado ? suficienciaDelAcervo(evidenciaAcervo) : 'no_consultado' as const }
          const p = politicaDeRecuperacion(entrada)
          requiereConsultaOficial = p.externa
          // Cobertura parcial: la consulta oficial complementa solo los subtemas que faltan.
          if (p.motivo === 'acervo_parcial') complementoOficial = instruccionComplementoOficial(evidenciaAcervo?.pertinencia?.faltantes ?? [])
          console.log(`${lineaPoliticaFuentes(p, entrada, 'acervo')}${p.motivo === 'acervo_parcial' ? ` faltantes=${evidenciaAcervo?.pertinencia?.faltantes?.join('+') || '-'}` : ''}`)
        }
      }
      // La asistencia siempre se vuelve a consultar con su periodo (nuevo o
      // heredado): nunca se responde con la evidencia del periodo anterior.
      // Prioridad de la intención explícita: la continuidad nunca desplaza una
      // intención de otro tema (referenteCompatibleConIntencion).
      const referenteCompatible = !!referenteAnterior && referenteCompatibleConIntencion(referenteAnterior, clasificacion)
      if (referenteAnterior && !referenteCompatible && clasificacion.referencia_turno_anterior === true) console.log(`[FUENTES] referente anterior de otro tema (${referenteAnterior.tipo}) para ${clasificacion.intencion_principal} — responde la herramienta de la intención explícita`)
      const continuaTurnoAnterior = !normativaDelTurno && !!referenteAnterior && referenteCompatible && !accionDocumental && !tieneImagenAdjunta
        && !esConsultaAsistencia(clasificacion.intencion_principal)
        && (esIntencionDeModulo(clasificacion.intencion_principal) || clasificacion.intencion_principal === 'conversacion_general')
        && (clasificacion.referencia_turno_anterior === true
          || (clasificacion.intencion_principal === 'conversacion_general' && seRefiereAlTurnoAnterior(String(mensaje ?? ''))))
      // 'vigente': el mensaje anterior tenía procedencia; este turno no necesitó
      // reconstruirla (consulta nueva o tema distinto). La advertencia de «no se
      // pudo cargar» solo cuando se intentó reconstruir y falló.
      if (referenteAnterior) procedenciaAnterior = 'vigente'
      if (continuaTurnoAnterior) {
        const evidencia = await reconstruirFuenteConfirmada(referenteAnterior!, { ...ctxHerramienta, canal: 'text' })
        procedenciaAnterior = evidencia.ok ? 'cargada' : 'no_cargada'
        if (evidencia.ok) {
          fuentesDelTurno = [evidencia.fuente]
          // Continuidad de presentaciones: el visual de la misma evidencia.
          if (evidencia.presentacion) presentacionDelTurno = evidencia.presentacion
          const proposito = clasificacion.proposito_respuesta ?? 'dato'
          orientacionDelTurno = proposito === 'dato' ? 'continuacion' : proposito
          contextoEnriquecido += `\n\n${bloqueDatosConfirmados(evidencia.texto)}`
        }
        console.log(`[FUENTES] continuidad ${referenteAnterior!.tipo} — ${evidencia.ok ? 'evidencia reconstruida' : `no reconstruida (${evidencia.motivo})`}; responde la llamada conversacional`)
      }
      const resultadoDeModulo = accionDocumental || continuaTurnoAnterior || normativaDelTurno ? null : await resolverHerramientaDeModulo(clasificacion, ctxHerramienta)
      marcarTelemetria('tool:execution_finished')
      if (resultadoDeModulo !== null) {
        if (tieneImagenAdjunta) {
          // CAUSA RAÍZ real del bug de imágenes: este dispatcher no
          // sabe nada de imágenes (clasificarNivel0 solo recibe texto)
          // y antes regresaba su respuesta de inmediato sin importar
          // si el maestro había adjuntado una foto — el modelo grande
          // (el único que puede ver imágenes) nunca llegaba a
          // ejecutarse ese turno. Con imagen adjunta, los datos reales
          // ya obtenidos se inyectan como contexto en vez de
          // devolverse como respuesta final, para que el modelo grande
          // SIEMPRE vea la imagen (ver punto 6: nunca debe requerir
          // que el maestro la vuelva a describir) sin perder la
          // garantía de que la parte de datos del módulo sigue viniendo
          // de la Herramienta real, nunca inventada.
          console.log(`[IMAGEN][DISPATCHER] ${clasificacion.intencion_principal} coincidió con una Herramienta, pero hay ${cantidadImagenesAdjuntas} imagen(es) este turno — se inyecta como contexto real y se deja pasar al modelo grande en vez de responder directo`)
          contextoEnriquecido += `\n\nDATOS REALES YA CONSULTADOS PARA ESTE TURNO (usa esto junto con la imagen adjunta — nunca inventes ni ignores ninguno de los dos):\n${resultadoDeModulo.texto}`
        } else if (resultadoDeModulo.modo === 'contexto') {
          // Orientación sobre datos confirmados: la herramienta ya consultó
          // (una sola vez); sus datos completos entran como fuente factual
          // a la MISMA llamada conversacional de abajo, que recomienda,
          // propone una actividad o prioriza. No se vuelve a consultar.
          orientacionDelTurno = clasificacion.proposito_respuesta as PropositoOrientacion
          if (resultadoDeModulo.fuente) fuentesDelTurno = [resultadoDeModulo.fuente]
          if (resultadoDeModulo.presentacion) presentacionDelTurno = resultadoDeModulo.presentacion
          contextoEnriquecido += `\n\n${bloqueDatosConfirmados(resultadoDeModulo.texto)}`
          console.log(`[ORIENTACION] ${clasificacion.intencion_principal} proposito=${orientacionDelTurno} — datos confirmados inyectados; responde la llamada conversacional`)
        } else {
          // Consulta de planeaciones: contenido RECUPERADO, no generado —
          // nunca se guarda otra vez en Historial (ver documentoParaHistorial).
          // Solicitudes adicionales (regla 32): sus respuestas y fuentes en el
          // mismo mensaje, y lo que no se hizo, dicho (nunca en silencio).
          const adicionales = hayAdicionales() ? await resolverAdicionalesDelTurno() : null
          const fuentesRespuesta = [...(resultadoDeModulo.fuente ? [resultadoDeModulo.fuente] : []), ...(adicionales?.fuentes ?? [])]
          const marcaFuentes = fuentesRespuesta.length ? marcarFuentesDelTurno(fuentesRespuesta) : ''
          const textoAdicional = adicionales ? textoDeAdicionales(adicionales) : ''
          const textoPrincipal = textoAdicional ? `${resultadoDeModulo.texto}\n\n${textoAdicional}` : resultadoDeModulo.texto
          // Visual de los mismos datos (MPI), con la procedencia que fijó el
          // servidor; va después de las fuentes, cuyos índices referencia.
          const marcaPresentacion = resultadoDeModulo.presentacion && userId
            ? await emitirPresentaciones(supabaseRAG, await propietarioDePresentaciones(userId), [resultadoDeModulo.presentacion], resultadoDeModulo.fuente ? [resultadoDeModulo.fuente] : [])
            : ''
          return respuestaTexto(clasificacion.intencion_principal === 'planeacion_consultar' ? `${textoPrincipal}\n${MARCADOR_DOCUMENTO_RECUPERADO}` : `${textoPrincipal}${marcaFuentes}`, marcaPresentacion)
        }
      }

      // Nivel 1: registrar_asistencia ("pasa lista", "toma asistencia", etc.
      // — todas la misma acción real) — marca a todo el grupo activo como
      // presente por default, sin pasar por el modelo grande.
      if (
        clasificacion.intencion_principal === 'registrar_asistencia' &&
        clasificacion.nivel_ejecucion === 1 &&
        sesion.grupo_activo_id
      ) {
        try {
          await registrarAsistenciaMasiva(supabaseUser, sesion.grupo_activo_id, sesion.fecha_actual, [])

          // La tabla legada `asistencias` (alumno_id, no inscripcion_id) no
          // la toca la RPC — se sincroniza aquí para que los contadores de
          // Lista no queden desfasados con lo registrado desde el chat.
          if (sesion.alumnos_del_grupo_activo.length > 0) {
            const filasLegadas = sesion.alumnos_del_grupo_activo.map((a) => ({
              alumno_id: a.alumno_id,
              fecha: sesion.fecha_actual,
              presente: true,
            }))
            const { error: errorLegado } = await supabaseUser
              .from('asistencias')
              .upsert(filasLegadas, { onConflict: 'alumno_id,fecha' })
            if (errorLegado) console.error('Error sincronizando asistencias (legado) desde el chat:', errorLegado)
          }

          return respuestaTexto(await conAdicionales('Listo. Ya pasé lista — todos tus alumnos quedaron como presentes por default. Si alguien faltó o llegó tarde, dime su nombre y lo corrijo.'))
        } catch (e) {
          // NUNCA dejar caer esto al flujo normal: si la escritura real
          // falló, Claude no debe tener oportunidad de responder algo
          // conversacional que suene a éxito ("listo, ya pasé lista")
          // sin que haya pasado de verdad (ver CORRECCIÓN — nunca
          // confirmar una operación antes de verificarla).
          console.error('[NIVEL0] registrar_asistencia — la escritura falló, respondiendo con honestidad:', e)
          return respuestaTexto(await conAdicionales('No fue posible pasar lista en este momento. Intenta de nuevo en unos segundos.'))
        }
      }

      // Nivel 1: marcar_asistencia_individual — un alumno específico,
      // por nombre. Nunca responde éxito sin que Supabase confirme la
      // escritura real (ver escribirAsistencia en lib/motorContexto.ts)
      // y, si el nombre solo coincidió por semejanza fonética (típico
      // de dictado por voz, ej. "Outrid" por "Audrey"), pide
      // confirmación explícita ANTES de escribir nada.
      if (clasificacion.intencion_principal === 'marcar_asistencia_individual' && clasificacion.nivel_ejecucion === 1) {
        const alumnoId = clasificacion.entidades_resueltas.alumno_id
        const estado = clasificacion.estado_asistencia_solicitado
        const nombreReal = clasificacion.entidades_resueltas.alumno_nombre_detectado || 'ese alumno'

        if (!alumnoId || !estado) {
          console.log(`[NIVEL0] marcar_asistencia_individual sin alumno (${!!alumnoId}) o estado (${!!estado}) resuelto — cae al flujo normal`)
        } else if (clasificacion.requiere_confirmacion) {
          console.log(`[NIVEL0] marcar_asistencia_individual requiere confirmación (motivo=${clasificacion.motivo_confirmacion}) — todavía NO se escribió nada`)
          return respuestaTexto(await conAdicionales(`¿Te refieres a ${nombreReal}? Confírmamelo y registro la asistencia.`))
        } else {
          try {
            const resultado = await escribirAsistencia(supabaseUser, [{ alumno_id: alumnoId, estado }], sesion.fecha_actual, sesion.grupo_activo_id)
            if (!resultado.exito) {
              console.error('[NIVEL0] marcar_asistencia_individual — Supabase rechazó la escritura:', resultado.error)
              return respuestaTexto(await conAdicionales('No fue posible guardar la asistencia. Intenta de nuevo en unos segundos.'))
            }
            const etiqueta = estado === 'presente' ? 'presente' : estado === 'falta' ? 'con falta' : 'con retardo'
            console.log(`[NIVEL0] marcar_asistencia_individual OK — estado=${estado}`)
            return respuestaTexto(await conAdicionales(`Listo, ${nombreReal} quedó registrado ${etiqueta} el día de hoy.`))
          } catch (e) {
            console.error('[NIVEL0] marcar_asistencia_individual — excepción escribiendo:', e instanceof Error ? e.name : 'error')
            return respuestaTexto(await conAdicionales('No fue posible guardar la asistencia. Intenta de nuevo en unos segundos.'))
          }
        }
      }

      // Nivel 1: registrar_incidencia — un alumno específico, por
      // nombre. Nivel 2 de riesgo (aditivo, reversible: un registro de
      // más se corrige o se borra después sin perder ningún otro dato),
      // por eso NO pide confirmación explícita antes de escribir —
      // única diferencia real frente a marcar_asistencia_individual.
      // tipo_incidencia/descripcion_incidencia ya vienen extraídos por
      // el Clasificador de Nivel 0 (regla 19) directo de las palabras
      // del maestro, nunca inventados aquí.
      if (clasificacion.intencion_principal === 'registrar_incidencia' && clasificacion.nivel_ejecucion === 1) {
        const alumnoId = clasificacion.entidades_resueltas.alumno_id
        const descripcion = clasificacion.descripcion_incidencia
        const tipo = clasificacion.tipo_incidencia || 'Incidencia'
        const nombreReal = clasificacion.entidades_resueltas.alumno_nombre_detectado || 'ese alumno'
        const grupoId = sesion.grupo_activo_id

        if (!alumnoId || !descripcion || !grupoId) {
          console.log(`[NIVEL0] registrar_incidencia sin alumno (${!!alumnoId}), descripcion (${!!descripcion}) o grupo (${!!grupoId}) resuelto — cae al flujo normal`)
        } else {
          try {
            const resultado = await registrarIncidencia(supabaseUser, alumnoId, grupoId, userId, sesion.fecha_actual, tipo, descripcion)
            if (!resultado.exito) {
              console.error('[NIVEL0] registrar_incidencia — Supabase rechazó la escritura:', resultado.error)
              return respuestaTexto(await conAdicionales('No fue posible registrar la incidencia. Intenta de nuevo en unos segundos.'))
            }
            console.log(`[NIVEL0] registrar_incidencia OK — tipo=${tipo}`)
            return respuestaTexto(await conAdicionales(`Listo. Registré la incidencia de ${nombreReal} (${tipo}).`))
          } catch (e) {
            console.error('[NIVEL0] registrar_incidencia — excepción escribiendo:', e instanceof Error ? e.name : 'error')
            return respuestaTexto(await conAdicionales('No fue posible registrar la incidencia. Intenta de nuevo en unos segundos.'))
          }
        }
      }

      // planeacion_generar, aprobación (C-005, Paso 3C) — la ÚNICA
      // escritura real de este intent, y a propósito NUNCA pasa por
      // Claude: el guardado se decide y se confirma 100% en código,
      // igual que registrar_asistencia/marcar_asistencia_individual/
      // registrar_incidencia arriba. accion_planeacion_generar==='aprobar'
      // ya viene acotado por el clasificador (ver regla 4) a que el
      // turno anterior presentó un borrador completo y este mensaje lo
      // confirma sin ambigüedad — aun así, aprobarBorradorPlaneacion
      // vuelve a extraer y validar el borrador de forma determinista,
      // nunca confía ciegamente en la clasificación.
      if (clasificacion.intencion_principal === 'planeacion_generar' && clasificacion.accion_planeacion_generar === 'aprobar') {
        try {
          // Conversación propia validada (RLS): identidad del borrador.
          const vinculoAprobacion = await vinculoConversacionPromise
          const conversacionAprobacion = vinculoAprobacion.estado === 'con_grupo' || vinculoAprobacion.estado === 'sin_grupo' || vinculoAprobacion.estado === 'antigua' ? vinculoAprobacion.id : null
          // Hito 2 (3b): un borrador de ajuste se publica como versión N+1.
          const aprobacionAjuste = await aprobarAjusteSiCorresponde(supabaseUser, sesion, historialMensajes, esEdicionDocumento ? '' : String(mensaje ?? ''), conversacionAprobacion, undefined, zonaHoraria, supabaseRAG)
          if (aprobacionAjuste) {
            // Versión publicada: el mensaje la entrega como documento activo del
            // Chat con su identidad canónica (mismo contrato que la primera
            // aprobación; la base valida el vínculo). Ya vive en Planeación:
            // no crea otro registro en Historial.
            const publicada = (aprobacionAjuste.codigo === 'VERSION_PUBLICADA' || aprobacionAjuste.codigo === 'VERSION_YA_PUBLICADA') && aprobacionAjuste.versionId && userId
              ? await vinculoDeVersionPorId(supabaseUser, userId, aprobacionAjuste.versionId, 'publicacion')
              : null
            if (publicada) diferirPlaneacionVersionAlTurno(publicada.vinculo)
            if (publicada) await guardarReferenciaPlaneacion(supabaseUser, conversacionAprobacion, { planeacionId: publicada.vinculo.planeacionId, numero: publicada.vinculo.numero, opciones: [] })
            console.log(`[IDENTIDAD_PLANEACION] publicación codigo=${aprobacionAjuste.codigo} version=${aprobacionAjuste.numero ?? '-'} vinculo=${publicada ? 'si' : 'no'}`)
            const documentoPublicado = publicada ? `\n[[DOCUMENTO_CONTENIDO:${Buffer.from(publicada.contenido, 'utf-8').toString('base64')}]]\n${MARCADOR_DOCUMENTO_RECUPERADO}` : ''
            const extraAprobacion = await extraDeAdicionales()
            return respuestaTexto(`${aprobacionAjuste.mensaje}${avisoHojaReemplazada(aprobacionAjuste.hoja)}${aprobacionAjuste.hoja ? `\n${marcadorHoja(aprobacionAjuste.hoja)}` : ''}${await documentosDeVersionAprobada({ ...aprobacionAjuste, formatosSolicitados: aprobacionAjuste.formatosSolicitados ?? [aprobacionAjuste.formatoSolicitado] }, { servidor: supabaseRAG, sb: supabaseUser, docenteId: userId, zonaHoraria: zonaHoraria ?? null })}${documentoPublicado}${extraAprobacion ? `\n\n${extraAprobacion}` : ''}`)
          }
          const resultado = await aprobarBorradorPlaneacion(supabaseUser, sesion, historialMensajes, esEdicionDocumento ? '' : String(mensaje ?? ''), conversacionAprobacion, supabaseRAG)
          if (!resultado.ok) {
            console.log(`[NIVEL0] planeacion_generar — aprobación no completada (${resultado.codigo}): ${resultado.mensaje}`)
            return respuestaTexto(resultado.mensaje)
          }
          const p = resultado.planeacion
          const fechas = p.fecha_inicio && p.fecha_fin ? `, del ${fechaLarga(p.fecha_inicio)} al ${fechaLarga(p.fecha_fin)}` : ''
          const duracion = resultado.duracionDias ? ` para ${resultado.duracionDias} días efectivos` : ''
          console.log(`[NIVEL0] planeacion_generar — aprobación OK, planeacion_id=${p.id}, hoja=${resultado.hoja?.identificadorVisible ?? 'ninguna'}`)
          // Contexto de la conversación (no sustituye la identidad del documento).
          await guardarReferenciaPlaneacion(supabaseUser, conversacionAprobacion, { planeacionId: p.id, numero: p.version, opciones: [] })
          // Si el servidor corrigió las fechas con el calendario, se explica (voz y texto).
          const mensajeVoz = `${PREFIJO_CONFIRMACION_APROBACION}${p.nombre}${duracion}${fechas}.${resultado.avisoProgramacion ? ` ${resultado.avisoProgramacion}` : ''}`
          const mensajeTexto = `${mensajeVoz} Ya aparece en Planeación, queda disponible para consulta, y la hoja de evaluación se utilizará al finalizar el proyecto.`
          // Documento(s) DEFINITIVO(s) — mismo marcador [[DOCUMENTO_ARCHIVO:...]]
          // que la vista previa, ahora con URLs firmadas reales de
          // Storage (nunca tokens de vista previa). AJUSTE AISLADO —
          // "descarga real en Word y PDF": si Fase 4.5 de
          // aprobarBorradorPlaneacion logró generar ambos formatos de
          // la planeación, se adjuntan los DOS con tipoDocumento='planeacion'
          // (TarjetaDescarga los agrupa en una sola tarjeta); si no
          // (mejor esfuerzo, ver esa función), se omiten sin bloquear
          // nada — el docente puede pedirlos después escribiendo en el
          // chat. La hoja de evaluación sigue siendo solo PDF.
          const marcadores: string[] = []
          if (resultado.documentoPlaneacion) {
            // Hito 1, Parte 3 — archivoId y grupoAcademico: la tarjeta
            // recupera cada original aunque su URL caduque (B1), y el
            // historial guarda UN registro de la planeación aprobada
            // vinculado a su archivo principal, el Word (B2), con el texto
            // definitivo de [[DOCUMENTO_CONTENIDO]]. El PDF queda
            // recuperable por su archivoId en la tarjeta y en
            // planeacion_proyectos.evaluacion.documento_pdf.
            const { word, pdf, contenidoDefinitivo } = resultado.documentoPlaneacion // cada original por separado
            if (word) {
              const archivoWord = { tipo: 'word', nombre: word.nombre, url: word.url, archivoId: word.archivoId, grupoAcademico: word.grupoAcademico, tipoDocumento: 'planeacion' as const }
              marcadores.push(`[[DOCUMENTO_ARCHIVO:${Buffer.from(JSON.stringify(archivoWord), 'utf-8').toString('base64')}]]`)
            }
            if (pdf) {
              const archivoPdfPlaneacion = { tipo: 'pdf', nombre: pdf.nombre, url: pdf.url, urlVer: pdf.urlVer, archivoId: pdf.archivoId, grupoAcademico: pdf.grupoAcademico, tipoDocumento: 'planeacion' as const }
              marcadores.push(`[[DOCUMENTO_ARCHIVO:${Buffer.from(JSON.stringify(archivoPdfPlaneacion), 'utf-8').toString('base64')}]]`)
            }
            if (word?.archivoId && contenidoDefinitivo) {
              marcadores.push(`[[DOCUMENTO_CONTENIDO:${Buffer.from(contenidoDefinitivo, 'utf-8').toString('base64')}]]`)
              // Identidad del documento: la versión canónica que se acaba de
              // aprobar (la base lo valida contra planeacion_versiones).
              const vinculo = userId ? await vinculoDeVersionPublicada(supabaseUser, userId, p.id, p.version, contenidoDefinitivo, 'aprobacion') : null
              if (vinculo) diferirPlaneacionVersionAlTurno(vinculo)
              console.log(`[IDENTIDAD_PLANEACION] aprobación planeacion_id=${p.id} version=${p.version} vinculo=${vinculo ? 'si' : 'no'}`)
            }
          }
          // Motor documental de versión: si la aprobación no dejó su Word y su PDF
          // (generación de mejor esfuerzo que falló), salen aquí del snapshot de la
          // versión 1 — reutilizando el que sí quedó ligado —, sin repetir la
          // aprobación, sin otra versión y sin IA.
          if (!resultado.documentoPlaneacion && resultado.versionId) {
            const tarjetas = await documentosDeVersionAprobada({ codigo: 'VERSION_PUBLICADA', numero: p.version, versionId: resultado.versionId }, { servidor: supabaseRAG, sb: supabaseUser, docenteId: userId, zonaHoraria: zonaHoraria ?? null })
            if (tarjetas.trim()) marcadores.push(tarjetas.trim())
          }
          // Tarjeta de la hoja de evaluación (ver marcadorHoja).
          const hoja = resultado.hoja
          if (hoja) marcadores.push(marcadorHoja(hoja))
          const avisoHoja = avisoHojaReemplazada(hoja)
          const extraAprobacion = await extraDeAdicionales()
          return respuestaTexto(`${channel === 'voice' ? mensajeVoz : mensajeTexto}${avisoHoja}${extraAprobacion ? `\n\n${extraAprobacion}` : ''}\n${marcadores.join('\n')}`)
        } catch (e) {
          console.error('[NIVEL0] planeacion_generar — excepción aprobando el borrador:', e)
          return respuestaTexto('No fue posible guardar la planeación en este momento. Intenta de nuevo en unos segundos.')
        }
      }

      // Nivel 1: actualizar_perfil_docente — el grado y grupo que IMPARTE el
      // docente (perfiles_docentes: base de encabezados, PDA y planeaciones),
      // no el grupo activo de Lista. Nunca se escribe aquí: se propone y se
      // guarda la acción pendiente (solo servidor); el cambio se aplica
      // únicamente con la confirmación explícita del turno siguiente (ver
      // respuestaAPropuesta arriba y lib/chat/perfilDocenteChat.ts).
      if (clasificacion.intencion_principal === 'actualizar_perfil_docente' && clasificacion.nivel_ejecucion === 1) {
        const perfilSolicitado = { grado: clasificacion.grado_solicitado, grupo: clasificacion.grupo_solicitado }
        if (!perfilSolicitado.grado && !perfilSolicitado.grupo) {
          console.log('[NIVEL0] actualizar_perfil_docente sin grado ni grupo resuelto — cae al flujo normal')
        } else {
          const conversacion = await conversacionPropia()
          if (!conversacion) return respuestaTexto(await conAdicionales(TEXTO_PERFIL_SIN_CONVERSACION))
          const propuesta = textoPropuestaPerfil(perfilSolicitado)
          const propuestaId = await proponerCambioPerfil(supabaseUser, conversacion, perfilSolicitado, propuesta).catch(() => null)
          if (!propuestaId) {
            console.error('[PERFIL] no se pudo guardar la propuesta pendiente — sin cambios')
            return respuestaTexto(await conAdicionales(TEXTO_PERFIL_ERROR))
          }
          console.log(`[PERFIL] propuesta pendiente de confirmación — grado=${perfilSolicitado.grado ?? '(sin cambio)'} grupo=${perfilSolicitado.grupo ?? '(sin cambio)'}`)
          return respuestaTexto(await conAdicionales(propuesta))
        }
      }

      // Nivel 1: consultar_alumno_lista / navegar_alumno_lista — "no
      // debe cambiar automáticamente de pantalla" vs. "sí debe
      // navegar" (ver DIFERENCIA ENTRE CONSULTAR Y NAVEGAR del RFC de
      // navegación). Ninguna de las dos escribe nada — un mensaje de
      // texto real + un marcador técnico con la AccionNavegacion, que
      // el cliente (motorTextoClaude.ts) extrae y AsistentePanel
      // ejecuta con router.push. `automatica` es lo único que decide
      // si el docente ve un botón "Abrir en Lista" o si ya navegó.
      if (
        (clasificacion.intencion_principal === 'consultar_alumno_lista' || clasificacion.intencion_principal === 'navegar_alumno_lista') &&
        clasificacion.nivel_ejecucion === 1
      ) {
        const alumnoId = clasificacion.entidades_resueltas.alumno_id
        const nombreReal = clasificacion.entidades_resueltas.alumno_nombre_detectado

        if (clasificacion.entidades_resueltas.alumno_ambiguo && clasificacion.entidades_resueltas.opciones_alumno_ambiguo.length > 0) {
          console.log(`[NIVEL0] ${clasificacion.intencion_principal} — alumno ambiguo: ${clasificacion.entidades_resueltas.opciones_alumno_ambiguo.length} opciones`)
          return respuestaTexto(`¿Te refieres a ${clasificacion.entidades_resueltas.opciones_alumno_ambiguo.join(' o a ')}?`)
        }

        if (!alumnoId || !nombreReal) {
          console.log(`[NIVEL0] ${clasificacion.intencion_principal} sin alumno_id resuelto — cae al flujo normal`)
        } else {
          const esNavegar = clasificacion.intencion_principal === 'navegar_alumno_lista'
          const accionNavegacion: AccionNavegacion = {
            modulo: 'lista',
            accion: 'abrir_registro',
            alumnoId,
            pestana: clasificacion.pestana_lista ?? undefined,
            automatica: esNavegar,
          }
          const marcador = `[[NAVEGACION:${Buffer.from(JSON.stringify(accionNavegacion), 'utf-8').toString('base64')}]]`
          const texto = esNavegar
            ? `Abriendo a ${nombreReal} en Lista.`
            : `${nombreReal} está en tu grupo activo.`
          console.log(`[NIVEL0] ${clasificacion.intencion_principal} OK — pestana=${clasificacion.pestana_lista ?? '(ninguna)'}`)
          return respuestaTexto(`${texto}\n${marcador}`)
        }
      }

      // consultar_incidencias_alumno ya se resolvió arriba, en
      // ejecutarHerramientaDeModulo — ver lib/asistente/herramientasModulo.ts.

      // Nivel 1: navegar_lista_filtrada — igual que navegar_alumno_lista
      // pero a nivel de módulo completo (sin alumnoId), con un filtro
      // ya aplicado (ver AccionNavegacion.filtros — declarado desde la
      // etapa de navegación pero sin ningún productor real hasta ahora).
      if (clasificacion.intencion_principal === 'navegar_lista_filtrada' && clasificacion.nivel_ejecucion === 1) {
        const filtro = clasificacion.filtro_lista ?? 'todos'
        const accionNavegacion: AccionNavegacion = {
          modulo: 'lista',
          accion: 'abrir_modulo',
          filtros: { filtro },
          automatica: true,
        }
        const marcador = `[[NAVEGACION:${Buffer.from(JSON.stringify(accionNavegacion), 'utf-8').toString('base64')}]]`
        const etiquetaFiltro: Record<string, string> = { ausentes: 'los ausentes', presentes: 'los presentes', ninas: 'las niñas', ninos: 'los niños', todos: 'toda la lista' }
        console.log(`[NIVEL0] navegar_lista_filtrada OK — filtro=${filtro}`)
        return respuestaTexto(`Mostrando ${etiquetaFiltro[filtro] ?? 'la lista'}.\n${marcador}`)
      }

      // Nivel 4: ficha_descriptiva / planeacion_generar / consultar_calendario
      // — estos tres siguen pasando por Claude a propósito (generación
      // real de un documento, o razonamiento sobre un rango de fechas
      // en lenguaje natural), pero SIEMPRE con datos reales ya
      // inyectados, nunca a ciegas. Las consultas de cifra fija
      // (asistencia, incidencias, apoyo, documentos) ya NO viven aquí
      // — se resuelven arriba, en ejecutarHerramientaDeModulo, sin
      // pasar nunca por el modelo grande (ver
      // lib/asistente/herramientasModulo.ts).
      if (clasificacion.nivel_ejecucion === 4 && clasificacion.requiere_contexto_memoria) {
        try {
          // Hito 4d-3: ficha_descriptiva ya no pasa por aquí (la atiende el
          // motor académico arriba); se retiró la inyección de contexto para
          // que el modelo grande redactara la ficha.
          if (clasificacion.intencion_principal === 'planeacion_generar' && sesion.grupo_activo_id) {
            // C-005, Paso 3B — reemplaza lo que antes era planeacion_nueva
            // (solo inyectaba contextoGrupo). Ahora también calcula fechas
            // reales (calcularFechasPlaneacion, única autoridad — ver
            // lib/planeacion/generarBorrador.ts), resuelve el periodo de
            // evaluación vigente y trae un resumen de planeaciones previas
            // para evitar repetir tema — todo de solo lectura, sin
            // persistir nada en este paso.
            // Ajuste de una planeación guardada: tema, fechas y duración de
            // su versión vigente, salvo que la instrucción cambie fechas o
            // duración (alcance global: se calculan como siempre).
            const ajusteGlobal = ajusteDelTurno ? alcanceDeInstruccion(ajusteDelTurno.instruccion) === 'global' : false
            const datosBase = (ajusteDelTurno?.referencia?.estructura ?? ajusteDelTurno?.base.estructura)?.planeacion
            // Destino académico: la resolución única del turno (arriba); su
            // currículo, con la identidad académica canónica del documento.
            const destinoDePlaneacion = destinoAjenoDelTurno ? { contexto: destinoAjenoDelTurno, compatible: false, identidad: identidadAcademicaDelTurno ? { nivel: identidadAcademicaDelTurno.nivel, grado: identidadAcademicaDelTurno.grado } : null } : null
            // Ajuste del borrador activo (no guardado): su programación anterior,
            // con el mismo contrato de fechas que una generación. Sus fechas solo
            // cuentan como del docente si él las indicó en el linaje.
            const resumenReferente = ajusteDeBorradorActivo && referente ? extraerResumenBorrador([{ role: 'assistant', content: referente.texto }]) : null
            const linajeFechas = resumenReferente?.fechaInicio ? await mensajesDelLinaje(supabaseUser, await conversacionPropia(), { id: ajusteDeBorradorActivo }) : null
            // Ajuste de una planeación guardada (sin cambiar fechas): su programación
            // es HEREDADA con su duración — se conserva si se sostiene con el
            // calendario confirmado (o si ninguno la cubre, como antes); si no, se
            // recalcula desde su misma fecha de inicio y se avisa.
            const estructuraBase = ajusteDelTurno?.referencia?.estructura ?? ajusteDelTurno?.base.estructura
            const heredadoDeGuardada = ajusteDelTurno && !ajusteGlobal
              ? { fechaInicio: datosBase?.fecha_inicio ?? ajusteDelTurno.base.planeacion.fecha_inicio, fechaFin: datosBase?.fecha_fin ?? ajusteDelTurno.base.planeacion.fecha_fin, duracionDias: estructuraBase?.proyecto?.duracion_dias ?? null, fechasDelDocente: true }
              : null
            const heredado = heredadoDeGuardada ?? (resumenReferente ? { fechaInicio: resumenReferente.fechaInicio, fechaFin: resumenReferente.fechaFin, duracionDias: resumenReferente.duracionDias, fechasDelDocente: linajeFechas?.estado === 'leido' && linajeFechas.mensajes.some((m) => rangoDeFechasEnTexto(m, sesion.fecha_actual) !== null) } : null)
            const { paraPrompt: resultadoGeneracion, curricularServidor, cambioProgramacion, programacionServidor } = await prepararContextoGeneracionPlaneacion(supabaseUser, sesion, {
              tema: ajusteDelTurno ? ajusteDelTurno.base.planeacion.nombre : clasificacion.tema_planeacion,
              fechaInicio: heredadoDeGuardada ? null : clasificacion.fecha_inicio_planeacion,
              fechaFin: heredadoDeGuardada ? null : clasificacion.fecha_fin_planeacion,
              duracionDias: clasificacion.duracion_dias_planeacion,
              duracionSemanas: clasificacion.duracion_semanas_planeacion,
              momentoRelativo: clasificacion.momento_relativo_planeacion,
              unidadDuracion: unidadDuracionDelTurno,
              mensajeDocente: esEdicionDocumento ? instruccionDeEdicion(String(mensaje ?? '')) : String(mensaje ?? ''),
              destino: destinoDePlaneacion,
              heredado,
            })
            curricularDelTurno = curricularServidor
            programacionDelTurno = programacionServidor
            precargarTextoDelPrograma(supabaseRAG, curricularServidor.contextoCurricular)
            // Transparencia: solo si el servidor corrige algo del borrador que se
            // ajusta por una inconsistencia comprobada (no en cada turno).
            if (cambioProgramacion === 'fechas_sin_respaldo') avisosDelServidor.push(resultadoGeneracion.programacion === 'pendiente'
              ? 'Ajusté la programación: las fechas anteriores eran estimadas y no hay un calendario escolar confirmado, así que las sesiones quedan numeradas con fechas pendientes de programación.'
              : 'Ajusté las fechas: las anteriores no se sostenían con el calendario escolar registrado, así que las recalculé.')
            // Borrador anterior con sección del catálogo para un destino de otro grado que
            // ahora no tiene catálogo propio: su sección queda como propuesta (se informa).
            if (resumenReferente && destinoDePlaneacion && referente!.texto.includes(ROTULO_PENDIENTE_VALIDACION) && curricularServidor.paraPrompt.disponible === false)
              avisosDelServidor.push('Actualicé la sección de contenidos y PDA: la anterior tomaba el catálogo del grupo activo, que no corresponde al grado de esta planeación, así que ahora queda como propuesta no verificada.')
            contextoEnriquecido += `\n\nCONTEXTO REAL PARA GENERAR LA PLANEACIÓN (usa estos datos, no inventes otros):\n${JSON.stringify(resultadoGeneracion)}`
            contextoEnriquecido += `\n\n${INSTRUCCIONES_PLANEACION_GENERAR}`
            // La base canónica y las reglas del ajuste van al final: tienen prioridad.
            if (ajusteDelTurno) contextoEnriquecido += `\n\n${contextoParaAjuste(ajusteDelTurno.base, ajusteDelTurno.instruccion, ajusteDelTurno.referencia)}`
            esTurnoDeBorradorPlaneacion = true
            console.log(
              `[NIVEL4][planeacion_generar] calendarioConsultado=true diasExcluidosPorCalendario=${resultadoGeneracion.eventosCalendarioDelPeriodo.length} cicloEscolarPresente=${!!sesion.ciclo_escolar_id} periodoEvaluacionPresente=${!!resultadoGeneracion.periodoEvaluacionActual} conflicto=${resultadoGeneracion.fechas.conflicto} totalDiasEfectivos=${resultadoGeneracion.fechas.totalDiasEfectivos}`
            )
          } else if (clasificacion.intencion_principal === 'planeacion_generar' && !sesion.grupo_activo_id) {
            // Docente autenticado (auth.getUser() sí devolvió usuario)
            // pero sin grupo activo asociado — ver "CORRECCIÓN CRÍTICA
            // — DOCENTE NO IDENTIFICADO": error controlado y
            // determinista, nunca se le pide al docente grado/grupo
            // por chat (esos datos no se inventan aquí, se resuelven
            // solos cuando existan) y nunca se deja que Claude
            // improvise una respuesta genérica como si tuviera acceso.
            console.log(`[NIVEL4][planeacion_generar] sin grupo activo — docenteIdPresente=true grupoIdPresente=false`)
            return respuestaTexto(mensajeGrupoNoDisponible(sesion) ?? 'No encontré un grupo activo asociado a tu cuenta. Verifica que tengas un grupo configurado en la aplicación.')
          } else if (clasificacion.intencion_principal === 'consultar_calendario' && userId) {
            // Ciclo completo (no solo "próximos 10") para que el Chat IA
            // pueda responder cualquier pregunta natural sobre el
            // calendario — de esta semana, de este mes, ya pasada, o de
            // más adelante en el ciclo — sin depender de que el docente
            // diga explícitamente "revisa el calendario". Mismo cálculo
            // de ciclo escolar (agosto→julio) que ya usa
            // app/api/calendario/analizar/route.ts.
            const { anio, mes } = obtenerFechaHora(zonaHoraria)
            const inicioAnioCiclo = mes >= 8 ? anio : anio - 1
            const inicioCiclo = `${inicioAnioCiclo}-08-01`
            const finCiclo = `${inicioAnioCiclo + 1}-07-31`
            // Interpretación CANÓNICA (calendarioCanonico.ts): rangos inclusivos,
            // efecto, audiencia, ámbito del grupo y procedencia. Lo que no cubre un
            // calendario confirmado se dice así, nunca como día de clase.
            const { calendario } = await cargarCalendarioCanonico(supabaseUser, { grupoId: sesion.grupo_activo_id ?? null, desde: inicioCiclo, hasta: finCiclo })
            const eventosDelCiclo = calendario.eventosDelPeriodo(inicioCiclo, finCiclo).map(describirEvento)
            const coberturaHoy = calendario.estadoDia(sesion.fecha_actual).cobertura
            const cobertura = coberturaHoy
              ? `Calendario escolar ${coberturaHoy.procedencia.tipo === 'prueba' ? 'de PRUEBA (datos sintéticos, NO oficiales: dilo así)' : 'oficial confirmado'} del ${fechaLarga(coberturaHoy.inicio)} al ${fechaLarga(coberturaHoy.fin)}; solo dentro de ese periodo puedes afirmar qué días hay o no clases.`
              : 'No hay un calendario escolar confirmado que cubra hoy: no afirmes qué días hay clases; puedes mencionar los eventos registrados como tales.'
            contextoEnriquecido += `\n\nCALENDARIO ESCOLAR DEL CICLO ${inicioAnioCiclo}-${inicioAnioCiclo + 1} (usa estos datos reales para responder cualquier pregunta sobre fechas, actividades o eventos escolares — de hoy (${sesion.fecha_actual}), de esta semana, de este mes, ya pasados, o de más adelante en el ciclo; no inventes otros; si no hay eventos en el rango que se pregunta, dilo con honestidad; los rangos son inclusivos; distingue siempre entre eventos oficiales y actividades propias que el maestro agregó, y entre lo que es para alumnos y lo que es solo para el personal):\n${cobertura}\n${eventosDelCiclo.length ? eventosDelCiclo.map((e) => `- ${e}`).join('\n') : '(sin eventos registrados)'}`
          } else if (!orientacionDelTurno) {
            // Diagnóstico obligatorio (ver "Corrección de arquitectura —
            // lectura real del módulo de Asistencias"): antes, si la
            // intención se clasificaba bien pero la condición extra de
            // la rama (sesion.grupo_activo_id, sesion.ciclo_escolar_id,
            // userId, alumno_id) venía falsa, ninguna rama del if/else-if
            // de arriba coincidía y el enriquecimiento se saltaba EN
            // SILENCIO — nada en los logs distinguía "no era este
            // intent" de "era este intent pero faltó un dato". Con esto,
            // cualquier caso futuro similar (Incidencias, Evaluaciones,
            // Fichas, Historial, lo que sea) queda diagnosticable de
            // inmediato en vercel logs en vez de otra ronda de reportar
            // "el Chat dice que no tiene acceso" a ciegas.
            console.log(
              `[NIVEL4] ${clasificacion.intencion_principal} clasificado pero SIN enriquecer — grupo_activo_id=${sesion.grupo_activo_id ?? 'null'} ciclo_escolar_id=${sesion.ciclo_escolar_id ?? 'null'} userId=${userId ? 'presente' : 'null'} alumno_id=${clasificacion.entidades_resueltas.alumno_id ?? 'null'}`
            )
          }
        } catch (e) {
          console.error('Error ensamblando contexto Nivel 4:', e)
          // Si falla, seguimos sin el contexto enriquecido en vez de romper la respuesta.
        }
      }
      // El turno continúa hacia una elaboración: sus solicitudes adicionales se
      // resuelven aquí (una vez) y sus formatos extra salen del MISMO resultado.
      if (hayAdicionales()) adicionalesGenerativos = resolverAdicionalesDelTurno()
      formatosAdicionalesDelTurno = tipoHerramientaEfectivo ? formatosPedidos(clasificacion).filter((f) => f !== tipoHerramientaEfectivo) : []
      cambiaPropositoDelTurno = clasificacion.cambia_proposito === true
    } catch (e) {
      // Cancelación: no se continúa con el flujo normal (ver atenderChat).
      if (esCancelacionChat(e)) throw e
      console.error('Error en Clasificador de Nivel 0, continuando con flujo normal:', e)
    }
  }
  // --- Fin Clasificador de Nivel 0 ---

  // Solicitudes adicionales junto a una elaboración (regla 32): sin otra
  // llamada de IA. Los datos de los que depende la elaboración entran como
  // fuente factual a la MISMA llamada; una consulta independiente se responde
  // dentro de una respuesta conversacional, o aparte (comentario del mismo
  // mensaje) si el turno produce un documento, nunca dentro de su texto.
  if (adicionalesGenerativos) {
    const r = await adicionalesGenerativos
    const produceDocumento = esTurnoDeBorradorPlaneacion || !!tipoHerramientaEfectivo || !!edicionDelReferente || solicitaDocumentoDelTurno
    const alModelo = { ...r, respuestas: r.respuestas.filter((x) => x.depende || !produceDocumento) }
    if (alModelo.respuestas.length) contextoEnriquecido += `\n\n${bloqueAdicionalesParaModelo(alModelo)}`
    if (!produceDocumento && r.fuentes.length) fuentesDelTurno = [...fuentesDelTurno, ...r.fuentes]
    adicionalesDelCierre = textoDeAdicionales({ ...r, respuestas: r.respuestas.filter((x) => !x.depende && produceDocumento) })
    // Respuesta transmitida: lo adicional va como comentario del mismo mensaje.
    if (adicionalesDelCierre && !tipoHerramientaEfectivo) avisosDelServidor.push(adicionalesDelCierre)
  }

  // RESTRICCIÓN ESTRUCTURAL DE FUENTES (ver "Prohibir afirmaciones de
  // capacidades inexistentes — arquitectura, no filtro de texto"): en
  // vez de una lista de frases prohibidas, se calculan aquí — a partir
  // del estado REAL de esta petición, no de palabras — qué fuentes de
  // información existen de verdad en este turno, y se declaran como
  // hecho, en positivo y en negativo. Nunca se revisa el texto que
  // Claude genera después; esto se decide ANTES de que genere nada.
  // Las fuentes que jamás han existido en esta aplicación (cámara,
  // pantalla, sensores) se declaran una sola vez, siempre, como un
  // hecho permanente de la aplicación — no como una lista de frases a
  // evitar que hay que seguir ampliando cada vez que aparece una
  // nueva forma de decirlo. tieneImagenAdjunta/cantidadImagenesAdjuntas
  // ya se calcularon arriba, antes del Clasificador de Nivel 0 (los
  // necesita como guardia de ejecutarHerramientaDeModulo) — una sola
  // fuente de verdad, no se vuelven a calcular aquí.
  const tieneDatosDeModuloInyectados = Boolean(contextoEnriquecido && contextoEnriquecido.trim())
  const fuentesDisponiblesTexto = `
FUENTES REALES DE INFORMACIÓN EN ESTE TURNO — declaración exacta del estado real de esta conversación, no una sugerencia de estilo. Cualquier afirmación que hagas sobre lo que "ves", "observas", "detectas" o "tienes acceso a" debe corresponder EXACTAMENTE a una fuente marcada como disponible abajo. Si algo no aparece aquí como disponible, no existe para ti en este turno — no lo asumas, no lo actúes, no lo insinúes.
- Conversación del maestro en este chat: disponible (siempre).
- Conocimiento general/pedagógico propio: disponible (siempre).
- ${avisoEnlacesVerificados(normativaDelTurno ? [fuenteNormativaDe(normativaDelTurno.paquete, [])] : fuentesDelTurno, requiereConsultaOficial)}
- Imagen(es) adjunta(s) a ESTE mensaje: ${tieneImagenAdjunta ? `disponible — ${cantidadImagenesAdjuntas} imagen(es) real(es) que el maestro adjuntó en este mensaje` : 'NO disponible — el maestro no adjuntó ninguna imagen en este mensaje; nunca digas que estás viendo o analizando una imagen'}.
- Datos reales de un módulo interno ya consultados para responder este turno (asistencia, alumnos, calendario, documentos, etc.): ${tieneDatosDeModuloInyectados ? 'disponible — ver DATOS DEL MAESTRO' : 'NO disponible — ningún módulo interno se consultó para este turno; si la pregunta necesitaba ese dato y no aparece abajo, dilo con honestidad en vez de inventar una cifra'}.

FUENTES QUE NO EXISTEN EN ESTA APLICACIÓN — no son "no disponibles ahora", son funcionalidades que Docente IA nunca ha tenido, en ningún punto, bajo ninguna circunstancia: cámara del dispositivo, transmisión de video o audio en vivo, lectura de la pantalla del maestro, sensores del salón, reconocimiento visual del aula en tiempo real. Nunca actúes, ni por un instante, como si alguna de estas existiera — sin importar cómo esté redactada la pregunta del maestro.
`

  // Red de seguridad adicional: buscarContextoRAG ya protege su propia
  // llamada a OpenAI con timeout, pero la consulta RPC a Supabase que
  // sigue después (buscar_chunks_similares) no tiene uno propio — este
  // límite cubre esa parte también sin tener que tocar la función.
  const contextoRAG = await conLimiteDeTiempo(contextoRAGPromise, TIMEOUT_RAG_MS + 5_000, 'Tiempo de espera agotado en la búsqueda de contexto RAG').catch(() => '')

  // Fecha, hora y ciclo escolar reales — SIEMPRE en la zona horaria real
  // del dispositivo del maestro (mandada por el cliente, ver
  // motorTextoClaude.ts / motorOpenAIRealtime.ts), nunca una zona fija.
  // Un valor fijo como "America/Mexico_City" producía desfases de hasta
  // 2 horas para un maestro en cualquier otra zona de México (Mazatlán,
  // Tijuana, Cancún) — ver lib/tiempo/TimeService.ts, único lugar del
  // proyecto que calcula esto.
  const infoFechaHora = obtenerFechaHora(zonaHoraria)

  let contextoProceso = `

INSTRUCCION SOBRE TAREAS LARGAS DE VARIOS ELEMENTOS: esto SOLO aplica cuando el maestro pide explícitamente varios documentos SEPARADOS en la misma solicitud (ejemplo: "hazme las fichas descriptivas de estos 5 alumnos", "hazme examenes de 3 temas distintos", "planeaciones de las próximas 4 semanas") — cada elemento sería, por sí solo, un documento completo. NO aplica a un solo documento que internamente tenga varias partes (un examen con varios reactivos, una planeación con varios días, una lectura con varias preguntas de comprensión) — eso es UN solo documento y se entrega completo en una sola respuesta, sin marcador. Solo cuando de verdad se pidieron varios documentos separados: identifica cuántos se piden en total y genera SOLO el elemento actual en tu respuesta (no todos de golpe, salvo que el maestro pida explícitamente todos juntos). Al final de tu respuesta, en su propia línea, incluye exactamente este marcador técnico que el maestro nunca verá en pantalla: [[PROCESO:tipo=NOMBRE_CORTO_DE_LA_TAREA;actual=NUMERO_DEL_ELEMENTO_QUE_ACABAS_DE_GENERAR;total=TOTAL_DE_ELEMENTOS;estado=activo_si_faltan_mas_o_completado_si_es_el_ultimo]]. Si la tarea no es de varios documentos separados en serie, NO incluyas ningún marcador.`

  if (userId) {
    const proceso = await conLimiteDeTiempo(procesoActivoPromise, TIMEOUT_SESION_MS, 'Tiempo de espera agotado consultando el proceso activo').catch(() => null)

    if (proceso) {
      contextoProceso = `\n\nPROCESO ACTIVO EN CURSO (el maestro ya empezo esta tarea, NO la reinicies, continua exactamente donde se quedo salvo que el maestro pida algo distinto):
Tipo: ${proceso.tipo_proceso}
Contexto guardado: ${JSON.stringify(proceso.contexto)}
Si el mensaje del maestro es una instruccion para continuar (ej: continua, sigue, el siguiente, haz el que sigue), retoma exactamente desde el punto guardado usando el mismo formato y estilo. Al terminar cada elemento de una tarea larga, incluye al final de tu respuesta, en su propia linea, exactamente este marcador (el maestro nunca vera esta linea): [[PROCESO:tipo=${proceso.tipo_proceso};actual=NUMERO;total=TOTAL;estado=activo_o_completado]]`
    }
  }

  // FASE 1 — "Diagnóstico y Plan de Optimización del Pipeline de Voz":
  // instrucciones ADICIONALES, solo para el turno actual, cuando viene
  // del modo voz (channel==="voice", mandado por
  // MotorOpenAIRealtime.finalizarTurno() vía enviarComoMensaje). El
  // prompt general de arriba NO se modifica ni se reordena — esto se
  // concatena al final, así que nunca cambia el comportamiento del chat
  // escrito (channel ausente/"text").
  // Una EDICIÓN pedida por voz (esEdicionDocumento) produce el documento
  // completo: su redacción no cambia con el canal — el canal solo decide el
  // transporte (/api/chat/voz) y cómo se dice la respuesta.
  const bloqueVoz = channel === 'voice' && !esEdicionDocumento && !edicionDelReferente ? `

MODO VOZ ACTIVO — este turno viene de una conversación hablada, no escrita (el maestro habló, la app transcribió, y tu respuesta se va a leer en voz alta automáticamente). Ajusta el estilo SOLO para este turno:
- Responde de forma directa y conversacional, como lo dirías en voz alta, no como un documento.
- Usa normalmente entre una y tres frases.
- Da primero el dato concreto que se pidió, sin preámbulo.
- Evita listas extensas salvo que el maestro las haya pedido explícitamente.
- No repitas el nombre del maestro en cada turno.
- No agregues saludos ni despedidas si el turno no es puramente social.
- No cierres la respuesta con "¿en qué más te ayudo?" ni frases equivalentes de cierre genérico.
- No expliques detalles técnicos internos de la aplicación (voz, transcripción, TTS, conexión).
- Nunca inventes ni sugieras causas técnicas del dispositivo del maestro (volumen, permisos, configuración, batería, conexión) — no tienes esa información real; si algo de voz falló, eso lo maneja la aplicación, no tu respuesta.
- Amplía la respuesta únicamente cuando la tarea en sí lo requiera (una planeación, un documento, una explicación pedida) o el maestro pida explícitamente más detalle.
Ejemplos: "¿Cuántos faltaron?" → "Faltaron cinco alumnos." "¿Cuántas niñas y niños tengo?" → "Tienes doce niñas y dieciséis niños." "¿Quiénes faltaron?" → solo los nombres. "Dame el reporte completo." → ahí sí, el reporte completo.` : ''

  // "Consultar información oficial vigente de la SEP" — instrucciones
  // ADICIONALES, solo para el turno actual, cuando el Clasificador de
  // Nivel 0 (regla 18) autorizó el uso de la herramienta de búsqueda
  // oficial. El prompt general NO se modifica — esto se concatena al
  // final, igual que bloqueVoz, así que un turno sin
  // requiereConsultaOficial nunca ve este texto ni la herramienta.
  const bloqueConsultaOficial = requiereConsultaOficial ? `

CONSULTA DE INFORMACIÓN OFICIAL VIGENTE — este turno SÍ tiene acceso a la herramienta web_search, restringida por la propia plataforma a fuentes oficiales (gob.mx, sep.gob.mx, dof.gob.mx). Tienes terminantemente PROHIBIDO decir "no tengo acceso a internet" o cualquier frase equivalente — si la pregunta es sobre calendario escolar oficial, ciclo escolar, planes y programas, campos formativos, lineamientos, normas, trámites o acuerdos SEP/DOF, USA la herramienta antes de responder. Nunca respondas una fecha o dato oficial solo por tu conocimiento general ("normalmente termina a finales de julio") — usa siempre el resultado real de la búsqueda. Prioriza: 1) el documento oficial vigente más reciente, 2) su fecha de publicación o actualización, 3) la autoridad responsable (SEP federal vs. autoridad educativa estatal), 4) el ciclo escolar exacto que preguntó el maestro. Si el calendario federal y el estatal difieren, explica ambos con claridad e indica cuál aplica. En tu respuesta de chat escrito, cita la fuente y autoridad (ej. "Fuente: calendario oficial SEP, publicado el [fecha]"). Si la búsqueda no encuentra el dato o falla, dilo con honestidad ("No pude consultar la fuente oficial en este momento. No quiero darte una fecha sin verificar.") — nunca inventes una fecha para no dejar la pregunta sin respuesta.${complementoOficial}` : ''

  // Parámetros de la llamada a Claude, compartidos por el streaming
  // normal (abajo) y por el CASO 3 de FINALIZAR ARCHIVO (crear+entregar
  // el archivo en un solo mensaje, ver más abajo) — el único que cambia
  // entre ambos es `stream`.
  // Prompt de sistema por capas (lib/asistente/sistemaChat.ts): estática
  // global (caché compartida), semiestática del docente y grupo (caché
  // propia) y dinámica del turno. Mismo texto de siempre, reordenado.
  // AISLAMIENTO del grupo activo: con un destino académico incompatible o
  // indeterminado (resolución única del turno), el generador no recibe los
  // datos académicos de ese grupo —su rótulo, su lista de alumnos ni el alumno
  // seleccionado en pantalla—; sí la identidad del docente, el contexto de la
  // aplicación y lo que el turno agregó para la tarea. Nada persistido cambia.
  const baseDelTurno = destinoAjenoDelTurno ? contextoSinGrupoActivo(String(contexto || '')) : contextoDocenteBase
  const completoDelTurno = destinoAjenoDelTurno ? `${baseDelTurno}${contextoEnriquecido.slice(contextoDocenteBase.length)}` : contextoEnriquecido
  if (destinoAjenoDelTurno) console.log(`[DESTINO] contexto del generador sin datos del grupo activo (alumnos=${sesion?.alumnos_del_grupo_activo.length ?? 0} omitidos)`)
  const datosDocente = separarDatosDocente(baseDelTurno, completoDelTurno)
  // Presentación visual elaborada por el asistente (MPI-1D): solo en una
  // respuesta conversacional que la pide, sin datos académicos canónicos en
  // el turno (esos se presentan con las gráficas del servidor). La
  // instrucción va en la capa dinámica: el prompt en caché no cambia.
  const candidatoVisual = presentacionesActivas() && userId
    ? candidatoVisualDelTurno(String(mensaje ?? ''), Boolean(presentacionDelTurno || normativaDelTurno || requiereConsultaOficial || esTurnoDeBorradorPlaneacion || edicionDelReferente || tipoHerramientaEfectivo || tieneImagenAdjunta || finalizarArchivo || esEdicionDocumento || nombreArchivo))
    : null
  const sistemaChat = sistemaPorCapas({
    semiestatico: datosDocente.semiestatico,
    dinamico: [
      fuentesDisponiblesTexto,
      procedenciaAnterior ? reglaProcedenciaConfirmada(procedenciaAnterior) : '',
      orientacionDelTurno ? instruccionesOrientacion(orientacionDelTurno) : '',
      textoFechaHora(infoFechaHora),
      datosDocente.delTurno, contextoRAG, contextoProceso, bloqueVoz, bloqueConsultaOficial,
      candidatoVisual ? instruccionVisual(candidatoVisual) : '',
      // Operación documental (material nuevo, versión o borrador; no parches ni
      // anexos, que tienen su formato propio): contrato documento + comentario.
      (esTurnoDeBorradorPlaneacion || (edicionDelReferente && !parcialDelTurno && !anexoDelTurno) || solicitaDocumentoDelTurno) && !normativaDelTurno ? INSTRUCCION_COMENTARIO : '',
    ],
  })
  // Material NUEVO con puntaje pedido: indicaciones canónicas desde el
  // principio (la corrección posterior queda como respaldo); una
  // contradicción o ambigüedad real se responde antes de generar. Sin llamadas.
  if (!edicionDelReferente && !anexoDelTurno && !parcialDelTurno && contextoEducativoDelTurno && mensajeConDocumento === mensaje && tipoMaterialExplicito(String(mensaje ?? ''))) {
    const puntajeNuevo = puntajeDeMaterialNuevo(String(mensaje ?? ''), solicitudPuntajeDelTurno)
    if (puntajeNuevo.decision) { console.log(`[PUNTAJE] ruta=chat decision=${puntajeNuevo.decision.via === 'documento_vigente' ? puntajeNuevo.decision.motivo : '-'}`); return respuestaTexto(mensajeDeDecision(puntajeNuevo.decision, mapaDelDocumento('')) ?? MENSAJE_PARCIAL_NO_SEGURA) }
    if (puntajeNuevo.linea) { mensajeConDocumento = `${mensaje}\n\n${puntajeNuevo.linea}`; console.log(`[PUNTAJE] ruta=chat canonico=si reactivos=${puntajeNuevo.reactivos ?? '-'}`) }
  }
  // Operaciones sobre el documento activo: historial sin versiones completas
  // redundantes (el snapshot canónico va en la instrucción del turno).
  const compactacion = edicionDelReferente && referente ? historialParaGeneracion(historialMensajes, referente, { conservarVersiones: conservarVersionesDelTurno }) : null
  const historialGeneracion = compactacion?.historial ?? historialMensajes
  const parametrosClaude = {
    // Modelo, límite y razonamiento del motor vigente (lib/ia/modelos.ts,
    // MOTOR_IA). El límite nunca baja de 8000 de texto visible: un documento
    // largo real (una planeación de 10 días con propósito, PDAs, actividades
    // de inicio/desarrollo/cierre y evaluación POR DÍA) pasa de 3000, y un
    // corte a media respuesta era un camino real a la "burbuja vacía".
    ...parametrosGeneracion(),
    system: sistemaChat,
    // "Consultar información oficial vigente de la SEP": la herramienta
    // nativa web_search SOLO se agrega cuando el Clasificador de Nivel 0
    // autorizó este turno específico (requiereConsultaOficial) — nunca
    // está disponible por default. Realtime/voz nunca la ve: no existe
    // en app/api/realtime-token/route.ts, así que estructuralmente
    // tampoco puede buscar nada por su cuenta (ver
    // MotorOpenAIRealtime — cero tools registradas ahí, sin cambios).
    ...(requiereConsultaOficial || requiereRegistroEscolar
      ? {
          tools: [
            ...(requiereConsultaOficial ? [construirHerramientaConsultaOficial(materialDelTurnoFuentes ? MAX_USOS_MATERIAL : undefined)] : []),
            ...(requiereRegistroEscolar ? [construirHerramientaRegistroEscolar()] : []),
          ],
        }
      : {}),
    messages: [
      ...historialGeneracion,
      {
        role: 'user' as const,
        // varias imágenes: un bloque 'image' por foto (Claude las lee
        // todas juntas, en el mismo turno) + un solo bloque de texto al
        // final con una instrucción explícita de analizarlas EN
        // CONJUNTO — sin esa instrucción, el modelo tiende a
        // responder "imagen 1... imagen 2..." una por una. pdf: Claude
        // lo lee de forma nativa como bloque binario (mejor que
        // extraer texto — también ve tablas/diseño). imagen (una
        // sola): sin cambios, comportamiento previo. docx/xlsx/pptx:
        // su texto ya se extrajo arriba y quedó embebido en
        // mensajeConDocumento (nunca se manda el binario — Claude no
        // lo puede leer).
        content: imagenesValidas.length > 0
          ? [
              ...imagenesValidas.map((img) => ({
                type: 'image' as const,
                source: { type: 'base64' as const, media_type: img.tipo as 'image/jpeg' | 'image/png' | 'image/gif' | 'image/webp', data: img.base64 },
              })),
              {
                type: 'text' as const,
                text: `${mensaje}\n\n[El maestro adjuntó ${imagenesValidas.length} fotografías en este mismo mensaje — analízalas EN CONJUNTO, como un solo contexto. Nunca respondas "imagen 1... imagen 2..." por separado salvo que el maestro pida explícitamente comentarios individuales.]`,
              },
            ]
          : tipoDocumentoAdjunto === 'pdf' && imagenBase64
            ? [
                { type: 'document' as const, source: { type: 'base64' as const, media_type: 'application/pdf' as const, data: imagenBase64 } },
                { type: 'text' as const, text: mensaje }
              ]
            : imagenBase64 && typeof imagenTipo === 'string' && imagenTipo.startsWith('image/')
              ? [
                  { type: 'image' as const, source: { type: 'base64' as const, media_type: imagenTipo as 'image/jpeg' | 'image/png' | 'image/gif' | 'image/webp', data: imagenBase64 } },
                  { type: 'text' as const, text: mensaje }
                ]
              : mensajeConDocumento
      },
    ],
  }

  // Contexto de la generación por componente (tokens ESTIMADOS ≈ caracteres/4;
  // los reales y la caché los da [USO_CHAT]). Sin contenido.
  if (compactacion) {
    const est = (n: number) => Math.round(n / 4)
    const dinamico = parametrosClaude.system.filter((b) => !('cache_control' in b && b.cache_control)).reduce((t, b) => t + b.text.length, 0)
    const instruccion = typeof mensajeConDocumento === 'string' ? mensajeConDocumento.length : 0
    const antes = est(compactacion.caracteresAntes + dinamico + instruccion)
    const despues = est(compactacion.caracteresDespues + dinamico + instruccion)
    console.log(`[CONTEXTO_GENERACION] ruta=${parcialDelTurno ? 'parcial' : anexoDelTurno ? 'anexo' : 'edicion'} historial_original=${est(compactacion.caracteresAntes)} historial_compacto=${est(compactacion.caracteresDespues)} instruccion=${est(instruccion)} zonas=${parcialDelTurno?.generar.length ?? '-'} evidencia=${est(caracteresEvidencia)} sistema_no_cacheado=${est(dinamico)} estimado_antes=${antes} estimado_despues=${despues} reduccion=${antes ? Math.round((1 - despues / antes) * 100) : 0}% historico=${conservarVersionesDelTurno ? 'si' : 'no'} (tokens estimados; reales en [USO_CHAT])`)
  }
  // [IMAGEN][MODELO] — log temporal de auditoría del pipeline de
  // imágenes: cuántos bloques 'image' de verdad quedaron en el mensaje
  // que se le manda a Claude, justo antes de cualquiera de las
  // llamadas reales a client.messages.create() que reutilizan
  // parametrosClaude — el punto final para confirmar que la imagen
  // sobrevivió las etapas anteriores.
  {
    const bloqueUsuario = parametrosClaude.messages[parametrosClaude.messages.length - 1]
    const contenido = Array.isArray(bloqueUsuario?.content) ? bloqueUsuario.content : []
    const cantidadImagenesEnMensaje = contenido.filter((b: { type?: string }) => b?.type === 'image').length
    if (cantidadImagenesEnMensaje > 0 || tieneImagenAdjunta) {
      console.log(`[IMAGEN][MODELO] ${cantidadImagenesEnMensaje} bloque(s) de imagen incluido(s) en el mensaje enviado a Claude (tieneImagenAdjunta=${tieneImagenAdjunta})`)
    }
  }

  // CASO 3 de FINALIZAR ARCHIVO — el maestro pidió el archivo real
  // (Word/PDF/PowerPoint/Excel) pero no había ningún documento previo
  // que recuperar (ver arriba): "redáctalo Y entrégamelo como archivo"
  // en un solo mensaje. Claude sigue redactando el contenido (lo
  // necesita), pero la respuesta NUNCA se transmite como texto al chat
  // — se recibe completa aquí (sin streaming) y, si es un documento
  // formal válido, se convierte directo en el archivo real. El maestro
  // nunca ve el contenido en prosa en este caso.
  // Un ajuste de planeación guardada nunca entrega archivo en su turno.
  const tipoCaso3 = tipoHerramientaEfectivo
  if (supabaseUser && userId && tipoCaso3 && !ajusteDelTurno && !formatoDelAjuste && !continuacionAjuste) {
    const etiquetaCaso3 = ETIQUETA_MODULO[tipoCaso3]
    console.log(`[PIPELINE ${etiquetaCaso3}:deteccion] tipo=${tipoCaso3} fuenteContenido=claude-directo (sin documento previo que recuperar)`)
    // Operación documental decidida: la respuesta se abre ya y el trabajo
    // anuncia sus etapas reales (lib/chat/operacionChat.ts). Ya cancelada, ni se abre.
    cancelacion.verificar('antes_de_claude_documento')
    return respuestaDeOperacion(cancelacion, MENSAJE_ERROR_DOCUMENTO, async (progreso) => {
      try {
        const inicioContenido = Date.now()
        // Solo PowerPoint: formato de presentación (portada + N secciones)
        // en la misma llamada; Word, PDF y Excel no cambian.
        // En una edición la plantilla solo aplica si el docente dijo
        // cuántas diapositivas quiere; la cantidad se calcula sobre SU
        // instrucción, nunca sobre el texto del documento. Sin cantidad,
        // se conserva la estructura del documento (como una conversión).
        const instruccionDocente = esEdicionDocumento ? instruccionDeEdicion(mensaje || '') : (mensaje || '')
        const esEdicion = esEdicionDocumento || esEdicionConFormato(mensaje || '')
        // (Una edición parcial nunca recibe la plantilla de presentación: su
        // generación es solo de zonas.)
        const plantillaPresentacion = !parcialDelTurno && tipoCaso3 === 'powerpoint' && instruccionDocente !== null && (!esEdicion || tieneCantidadExplicita(instruccionDocente))
        const systemCaso3 = plantillaPresentacion
          ? [...parametrosClaude.system, { type: 'text' as const, text: instruccionesPresentacion(instruccionDocente ?? '') }]
          : parametrosClaude.system
        cancelacion.etapa('claude_documento')
        // Edición parcial solo determinista: sin llamada de generación.
        const sinGeneracion = !!parcialDelTurno && !parcialDelTurno.generar.length
        const respuestaCompleta: Pick<Anthropic.Message, 'content' | 'stop_reason'> = sinGeneracion ? { content: [], stop_reason: 'end_turn' } : await conReintento(() => {
          // Cada intento es una etapa con su propio límite (un reintento es progreso real).
          progreso('redaccion', TIMEOUT_ANTHROPIC_DOCUMENTO_MS)
          return medirCliente(client, telemetriaUso, 'respuesta').messages.create({ ...parametrosClaude, system: systemCaso3, stream: false }, { timeout: TIMEOUT_ANTHROPIC_DOCUMENTO_MS, signal: cancelacion.señal, maxRetries: 0 })
        }, 'claude-documento-combinado', cancelacion.señal)
        const resultadosDocumento = respuestaCompleta.content.reduce((t, b) => t + (b.type === 'web_search_tool_result' && Array.isArray(b.content) ? b.content.length : 0), 0)
        // Mismo punto único del texto del modelo que en streaming: marcadores
        // de protocolo neutralizados y comentario de una respuesta compuesta
        // aparte (nunca entra al archivo ni a la versión).
        const separadoCaso3 = separarComentario(neutralizarMarcadoresProtocolo(respuestaCompleta.content.map((b) => (b.type === 'text' ? b.text : '')).join('')))
        const textoModelo = sinMarcasWeb(separadoCaso3.documento, resultadosDocumento)
        const marcaComentarioCaso3 = separadoCaso3.comentario ? (diferirComentarioAlTurno(separadoCaso3.comentario), marcadorComentario(separadoCaso3.comentario)) : ''
        // Edición PARCIAL con archivo: el documento se ensambla con los
        // parches autorizados (V3 solo sobre lo generado) y el archivo sale de
        // ESE documento. Si falla, ni versión ni archivo: documento vigente.
        let parcialCaso3: { texto: string; residuales: Residual[] } | null = null
        if (parcialDelTurno && edicionDelReferente && referente) {
          const editado = await editarPorParches(quitarCitasAcervo(textoModelo).texto, { reparar: true })
          if ('motivo' in editado) { diferirResidualesAlTurno([]); return mensajeDeRechazo(editado.motivo) }
          diferirResidualesAlTurno(editado.residuales)
          parcialCaso3 = editado
        }
        // Acervo: claves retiradas del documento; fuentes citadas validadas.
        const citasDocumento = evidenciaAcervo?.piezas.length ? quitarCitasAcervo(textoModelo) : null
        // V3-A: el archivo, su contenido guardado y la confirmación salen del
        // texto ya corregido (una sola fuente de verdad).
        const baseDocumento = parcialCaso3 ? parcialCaso3.texto : citasDocumento ? citasDocumento.texto : textoModelo
        const textoGenerado = parcialCaso3 ? baseDocumento : protegerConservacion(baseDocumento, 'documento', 'generado')
        if (textoGenerado === null) return MENSAJE_CONSERVACION_NO_SEGURA
        // (La edición parcial ya pasó por su consolidación de zonas: el
        // documento completo nunca se corrige ni se repara aquí.)
        const consolidadoDocumento = parcialCaso3 ? { texto: parcialCaso3.texto, cambio: false, cambios: [], residuales: parcialCaso3.residuales } : await consolidarMaterial(textoGenerado, 'documento', { tipo: edicionDelReferente && referente ? tipoMaterialExplicito(String(mensaje ?? ''), { modificacion: true }) ?? tipoMaterialDelTexto(referente.texto) : tipoMaterialExplicito(String(mensaje ?? '')), reparar: true, antesDeReparar: () => progreso('redaccion', LIMITES_REPARACION.tiempoMs), citas: citasDocumento?.citas })
        cambiosDefinitivos = consolidadoDocumento.cambios
        const texto = parcialCaso3 ? parcialCaso3.texto : protegerConservacion(consolidadoDocumento.texto, 'documento', 'consolidado')
        if (texto === null) { diferirResidualesAlTurno([]); return MENSAJE_CONSERVACION_NO_SEGURA }
        if (texto !== consolidadoDocumento.texto || textoGenerado !== baseDocumento) cambiosDefinitivos = cambiosPorRenglon(baseDocumento, texto)
        if (texto !== consolidadoDocumento.texto && (correccionActiva() || reparacionActiva())) {
          try { consolidadoDocumento.residuales = residualesDe(texto, { opcionesEsperadas: opcionesSolicitadas(String(mensaje ?? '')), textoMezclado: true }) } catch { consolidadoDocumento.residuales = [] }
          diferirResidualesAlTurno(consolidadoDocumento.residuales)
        }
        observarPrecision(texto, citasDefinitivas(citasDocumento?.citas ?? []), citasDocumento ? presentarCitasAcervo(citasDefinitivas(citasDocumento.citas), texto) : new Set(), 'documento', edicionDelReferente && referente ? referente.texto : null)
        // Misma política que la edición parcial en el chat (anclas con el plan).
        if (edicionDelReferente && referente && parcialDelTurno) await heredarFuentesDeEdicion(referente.texto, texto, 'parcial', parcialDelTurno)
        else if (edicionDelReferente && referente) await heredarFuentesDeEdicion(referente.texto, texto, 'documento')
        const marcaFuentesAcervo = fuentesDelTurno.some(conEvidencia) ? marcarFuentesDelTurno(fuentesDelTurno.filter(conEvidencia)) : ''
        // Documento nuevo con formato explícito, confirmado de forma
        // determinista: la entrega no depende del emoji ni del estilo del
        // título que eligió el modelo (p. ej. "📢 AVISO…"), solo de que haya
        // redactado un documento completo: el modelo terminó su respuesta
        // (stop_reason 'end_turn', no cortada por max_tokens ni rechazada) y
        // tiene estructura de documento. En los demás casos, la regla de siempre.
        const documentoNuevoConfirmado = !esEdicionDocumento && (archivoDecididoPorNivel0 || esDocumentoNuevoConFormatoExplicito(mensaje || ''))
        const esDocumento = parcialCaso3 ? true : documentoNuevoConfirmado
          ? esDocumentoNuevoEntregable(texto, respuestaCompleta.stop_reason)
          : esDocumentoFormal(texto)

        if (texto && esDocumento) {
          console.log(`[PIPELINE ${etiquetaCaso3}:contenido] OK — ${texto.length} caracteres redactados por Claude — ${Date.now() - inicioContenido}ms`)
          const { data: perfilDocente } = await supabaseUser.from('perfiles_docentes').select('*').eq('id', userId).single()
          // Grado, grupo y ciclo: la identidad académica del documento que produce
          // este turno (la misma que se guarda con él); sin ella, solo lo que el
          // encabezado declara explícitamente — nunca el grupo activo.
          const perfil = perfilConGrupoAcademico(perfilDocente, encabezadoDeIdentidad(identidadAcademicaDelTurno ?? identidadHistorica(null, texto)))
          // Ver nota en el CASO 1/2 arriba: Storage necesita service role.
          // PowerPoint nuevo: la cantidad pedida también la respeta el
          // generador (secciones de más se integran en la última).
          const opcionesArchivo = plantillaPresentacion ? { seccionesEsperadas: seccionesDePresentacion(instruccionDocente ?? '') } : undefined
          // Un archivo ya en generación termina (subida y registro); solo no
          // se empieza ni se reintenta si la petición ya se canceló.
          cancelacion.verificar('antes_de_archivo')
          cancelacion.etapa('archivo')
          // Sin límite propio: la generación y la subida no se interrumpen a
          // medias; las acota el límite global de la operación.
          progreso('archivo', null)
          // Fuentes con evidencia, residuales y calidad de ESTE turno (los mismos que se guardan con el mensaje).
          const procedencia = { fuentes: fuentesDelTurno.filter(conEvidencia), residuales: consolidadoDocumento.residuales ?? [], calidad: calidadDelTurno(fuentesDelTurno.filter(conEvidencia), texto) }
          const archivo = await conReintento(() => ejecutarHerramientaDocumento(tipoCaso3, texto, perfil, zonaHoraria, supabaseRAG, userId, { ...opcionesArchivo, procedencia }), 'generar-archivo-combinado', cancelacion.señal)
          // Formatos extra pedidos (regla 32): del MISMO texto ya redactado, sin
          // otra llamada al modelo ni otra versión; uno que falla no deshace los demás.
          const extras: { tipo: string }[] = []
          const extrasFallidos: string[] = []
          for (const f of formatosAdicionalesDelTurno) {
            try { extras.push(await conReintento(() => ejecutarHerramientaDocumento(f as NonNullable<typeof tipoCaso3>, texto, perfil, zonaHoraria, supabaseRAG, userId, { ...opcionesArchivo, procedencia }), 'generar-archivo-formato-extra', cancelacion.señal)) }
            catch (e) { if (esCancelacionChat(e)) throw e; console.error(`[PIPELINE ${etiquetaCaso3}:entrega] formato extra ${f} no preparado (el principal se conserva):`, e); extrasFallidos.push(f) }
          }
          const marcador = [archivo, ...extras].map((a) => `[[DOCUMENTO_ARCHIVO:${Buffer.from(JSON.stringify(a), 'utf-8').toString('base64')}]]`).join('\n')
          const formatosEntregados = [tipoCaso3 as string, ...extras.map((a) => a.tipo)]
          // Lo que el mismo mensaje pidió además, o no se pudo, va después de la confirmación.
          const cierreCompuesto = [extrasFallidos.length ? `No pude preparar ${extrasFallidos.map((f) => `el ${f === 'word' ? 'Word' : f === 'pdf' ? 'PDF' : f === 'powerpoint' ? 'PowerPoint' : 'Excel'}`).join(' ni ')} en este momento; pídemelo de nuevo y lo preparo con el mismo contenido.` : '', adicionalesDelCierre].filter(Boolean).join('\n\n')
          const conCierre = (t: string) => (cierreCompuesto ? `${t}\n\n${cierreCompuesto}` : t)
          // El CASO 3 nunca manda el contenido redactado como texto plano
          // al chat (el maestro nunca lo ve en prosa) — pero sin él, el
          // cliente no tiene NINGÚN contenido real que reutilizar si
          // después pide "ahora en PDF"/"conviértelo a PowerPoint": no
          // hay documentoActivo con texto real que mandar, y la única red
          // de seguridad del servidor (buscar el último documento formal
          // en el historial) tampoco lo encuentra, porque en el chat solo
          // quedó "Documento generado correctamente." — nunca el
          // documento. Este marcador es SOLO para eso: se decodifica en
          // el cliente para poblar documentoActivo.texto (fuente real
          // para conversiones futuras), nunca se muestra en pantalla.
          const marcadorContenido = `[[DOCUMENTO_CONTENIDO:${Buffer.from(texto, 'utf-8').toString('base64')}]]`
          console.log(`[PIPELINE ${etiquetaCaso3}:entrega] OK — formato=${archivo.nombre.split('.').pop()}`)
          // Confirmación contextual (lib/asistente/confirmacionOperacion.ts):
          // el archivo ya existe; tipo y cantidad salen del documento redactado.
          const formatoFinal = tipoCaso3
          // Edición del referente con entrega: un documento distinto es versión
          // nueva y el archivo sale de ella; idéntico, el archivo es un derivado
          // de la versión vigente (sin versión redundante ni documento nuevo).
          // Un documento de otro tema ('documento_distinto') es un documento
          // NUEVO: sin vínculo con el referente (su historial no se toca).
          const resultadoEdicion = edicionDelReferente && referente ? resultadoEdicionReferente(texto, referente, archivoDecididoPorNivel0 ? esDocumento : undefined) : null
          if (resultadoEdicion) console.log(`[REFERENTE] resultado de la edición: ${resultadoEdicion} · formato=${tipoCaso3}`)
          if (edicionDelReferente && resultadoEdicion === 'sin_cambios') {
            vincularResultado({ documentoOrigenId: edicionDelReferente })
            return `${conCierre(confirmacionFinalOperacion({ resultado: 'sin_cambios', formato: formatoFinal, formatos: formatosEntregados, documento: tipoDelDocumento(texto) }))}\n${marcador}${marcadorDerivadoDe(edicionDelReferente)}`
          }
          if (edicionDelReferente && resultadoEdicion === 'version') {
            vincularResultado({ versionDe: edicionDelReferente })
            return `${conCierre(confirmacionFinalOperacion({ resultado: 'version', formato: formatoFinal, formatos: formatosEntregados, documento: tipoDelDocumento(texto), cantidad: cantidadDeElementos(texto) }))}\n${marcador}\n${marcadorContenido}${marcadorVersionDe(edicionDelReferente)}${marcaFuentesAcervo}${marcadorResiduales(consolidadoDocumento.residuales)}${marcarCalidadDelTurno(fuentesDelTurno.filter(conEvidencia), texto)}${marcaComentarioCaso3}`
          }
          return `${conCierre(confirmacionFinalOperacion({ resultado: 'nuevo', formato: formatoFinal, formatos: formatosEntregados, documento: tipoDelDocumento(texto), cantidad: cantidadDeElementos(texto) }))}\n${marcador}\n${marcadorContenido}${marcaFuentesAcervo}${marcadorResiduales(consolidadoDocumento.residuales)}${marcarCalidadDelTurno(fuentesDelTurno.filter(conEvidencia), texto)}${marcaComentarioCaso3}`
        }
        console.log(`[PIPELINE ${etiquetaCaso3}:contenido] Claude no produjo un documento formal — se entrega como respuesta normal`)
        // Claude no produjo un documento formal (era más bien una consulta
        // o le faltó información) — se entrega tal cual, como respuesta
        // normal, en vez de perder la respuesta.
        if (!texto) return 'No entendí bien qué documento necesitas. ¿Puedes darme más detalles?'
        // Mismas fuentes que una respuesta conversacional transmitida: la
        // evidencia local que el modelo recibió (ya en fuentesDelTurno), los
        // resultados oficiales reales de su búsqueda que la respuesta cita y
        // los documentos del catálogo que nombra (como mencionados). Sin
        // bloques de fuentes ni enlaces no verificados escritos por el modelo.
        for (const b of respuestaCompleta.content) {
          if (b.type === 'web_search_tool_result' && Array.isArray(b.content)) registrarResultadosBusqueda(b.content)
          if (b.type === 'text') for (const c of b.citations ?? []) if (c.type === 'web_search_result_location') { citadasOficiales.add(c.url); citasNativas++ }
          if (b.type === 'text' && requiereConsultaOficial && b.citations?.length) { const bw = bloqueWeb(`c${bloquesWeb.size}`); bw.texto = sinMarcasWeb(b.text, resultadosDocumento); for (const c of b.citations) if (c.type === 'web_search_result_location') bw.citas.push({ url: c.url, citado: c.cited_text ?? '' }) }
        }
        const filtro = normativaDelTurno || requiereConsultaOficial || turnoConReferencias ? new FiltroBloqueFuentes() : null
        const visible = filtro ? filtro.agregar(texto) + filtro.cerrar() : texto
        const aviso = await cerrarFuentesExternas(texto)
        agregarReferenciasMencionadas(visible)
        const desenlazado = desenlazarNoVerificadas(visible, new Set(resultadosOficiales.keys()))
        const respuesta = requiereConsultaOficial ? `${desenlazado.replace(/\s+$/, '')}${aviso ? `\n\n${aviso}` : ''}` : desenlazado
        // Anclas sobre el texto DEFINITIVO que se entrega y se guarda.
        anclarFuentesWeb(respuesta)
        console.log(`[PIPELINE ${etiquetaCaso3}:contenido] respuesta conversacional con ${fuentesDelTurno.length} fuente(s) verificada(s)`)
        return `${respuesta}${fuentesDelTurno.length ? marcarFuentesDelTurno(fuentesDelTurno) : ''}${marcarCalidadDelTurno(fuentesDelTurno)}`
      } catch (err) {
        if (esCancelacionChat(err)) throw err
        if (err instanceof HerramientaNoDisponibleError) {
          console.error('Herramienta no disponible:', err)
          throw new ErrorOperacion(err.message)
        }
        const codigo = err instanceof ErrorHerramientaDocumento ? err.codigo : `${ETIQUETA_MODULO[tipoCaso3]}-GEN`
        console.error(`Error generando y finalizando documento en un solo paso [${codigo}]:`, err)
        throw new ErrorOperacion(mensajeDeFalla(err, MENSAJE_ERROR_DOCUMENTO))
      }
}, { intencion: edicionDelReferente ? 'editar' : 'crear', ...(edicionDelReferente && referente ? { documento: tipoDelDocumento(referente.texto) } : {}), ...(tipoCaso3 === 'word' || tipoCaso3 === 'pdf' || tipoCaso3 === 'powerpoint' || tipoCaso3 === 'excel' ? { formato: tipoCaso3 } : {}), ...(edicionDelReferente ? { referenteId: edicionDelReferente } : {}) })
  }

  cancelacion.verificar('antes_de_sonnet')
  cancelacion.etapa('claude_stream')
  marcarTelemetria('claude:request_started')
  let stream
  try {
    // Edición parcial solo determinista: ninguna llamada de generación; el
    // turno recorre el mismo cierre (versión, residuales, persistencia).
    if (parcialDelTurno && !parcialDelTurno.generar.length) stream = (async function* () { yield { type: 'message_stop' as const } })() as unknown as Awaited<ReturnType<typeof client.messages.create>> & AsyncIterable<never>
    else stream = await conReintento(() => medirCliente(client, telemetriaUso, 'respuesta').messages.create({ ...parametrosClaude, stream: true }, { timeout: TIMEOUT_ANTHROPIC_MS, signal: cancelacion.señal, maxRetries: 0 }), 'conversacion', cancelacion.señal)
    console.log('[STREAM][chat] modeloRespondio=true')
  } catch (err) {
    if (esCancelacionChat(err)) throw err
    // Antes esto no estaba envuelto en try/catch: cualquier falla real
    // de Claude (límite de crédito, rate limit, error de red, petición
    // inválida) tronaba la ruta entera sin responder nada — el cliente
    // (MotorTextoClaude) leía un cuerpo vacío y lo trataba como una
    // respuesta válida, produciendo la burbuja vacía reportada. El
    // detalle real (que puede incluir mensajes crudos de la API de
    // Anthropic) se queda SOLO en el log — el maestro nunca debe verlo,
    // ver ARQUITECTURA MAESTRA, principio de ERRORES.
    console.error(`[IA:conversacion] Falla definitiva (categoría=${clasificarErrorIA(err)}):`, err)
    console.log(`[STREAM][chat] errorEtapa=antes_de_stream nombreError=${err instanceof Error ? err.name : 'desconocido'} duracionTotalMs=${Date.now() - inicioRequestMs}`)
    return NextResponse.json({ error: mensajeDeFalla(err, MENSAJE_ERROR_GENERICO) }, { status: 502 })
  }

  const encoder = new TextEncoder()
  let primerDeltaTelemetria = false
  // Chat IA — Registro escolar: acumula el tool_use mientras Claude lo
  // transmite en fragmentos (content_block_start -> delta -> stop) antes
  // de ejecutar el guardado real (ver lib/motorContexto.ts).
  let toolUseActivo: { id: string; name: string; inputJson: string } | null = null
  // Razonamiento adaptativo (MOTOR_IA): la continuación de una herramienta
  // debe devolver, tal cual y en orden, los bloques de razonamiento firmados
  // que precedieron a la llamada; nunca se muestran al docente.
  const bloquesRazonamiento = new Map<number, Anthropic.ThinkingBlockParam | Anthropic.RedactedThinkingBlockParam>()
  // Corrección funcional de C-005 — acumula el texto completo del
  // borrador mientras se transmite, para poder extraer su bloque de
  // resumen EN CUANTO termine el streaming, dentro del mismo turno
  // (ver más abajo, después del for-await).
  let textoBorradorAcumulado = ''
  // Texto generado de una edición del referente (para decidir su versión).
  let textoEdicionReferente = ''
  // Turnos con fuentes verificadas (consulta normativa u oficial): los
  // bloques de fuentes que escribe el modelo se quitan YA en el streaming
  // (mismo filtro para lo transmitido, lo guardado y lo recargado); la
  // presentación de las fuentes es solo la del servidor.
  // Bloques de fuentes escritos por el modelo: se quitan donde el servidor
  // presenta las verificadas (normativa, consulta oficial y turnos con referencias).
  const filtroFuentes = normativaDelTurno || requiereConsultaOficial || turnoConReferencias ? new FiltroBloqueFuentes() : null
  let textoVisible = ''
  // El modelo nunca abre un marcador de presentación (MPI): solo el servidor
  // emite presentaciones, con la procedencia que él establece.
  const filtroPresentacion = new FiltroMarcadorPresentacion()
  // Marcadores de protocolo escritos por el modelo (todos, no solo el de
  // presentación) y comentario de una respuesta compuesta (comentarioDocumento.ts).
  const neutralizadorModelo = new NeutralizadorProtocolo()
  const separadorComentario = new SeparadorComentario()
  let comentarioDelTurno: string | null = null
  const pasarFiltrado = (delta: string) => {
    const sinFuentes = filtroFuentes ? filtroFuentes.agregar(delta) : delta
    const visible = normativaDelTurno ? normativaDelTurno.filtro.agregar(sinFuentes) : sinFuentes
    textoVisible += visible
    return visible
  }
  // Bloque visual del modelo (MPI-1D): se retira SIEMPRE del texto (completo,
  // parcial, inválido o truncado); solo en un turno candidato se convierte
  // en presentación al final.
  const filtroVisual = new FiltroBloqueVisual()
  // Claves del acervo ([E1], [C2]): retiradas del texto, registradas con su oración.
  const filtroCitas = evidenciaAcervo?.piezas.length ? new FiltroCitasAcervo() : null
  const sinCitas = (t: string) => (filtroCitas ? filtroCitas.agregar(t) : t)
  // Marcas de cita web simuladas: retiradas ANTES de registrar las claves del
  // acervo (sus renglones quedan iguales al contenido definitivo).
  const filtroMarcas = requiereConsultaOficial ? new FiltroMarcasCitaWeb(() => resultadosBusqueda) : null
  const sinMarcas = (t: string) => (filtroMarcas ? filtroMarcas.agregar(t) : t)
  const pasarTexto = (delta: string) => pasarFiltrado(filtroPresentacion.agregar(sinCitas(sinMarcas(filtroVisual.agregar(delta)))))
  // V3-A: un material educativo sujeto a corrección (interruptor activo,
  // generación educativa y perfil de material) NO se muestra provisional: su
  // texto se retiene (la conexión sigue viva con [[LATIDO]] al ritmo de la
  // generación) y se entrega una sola vez, ya corregido y validado. Las
  // respuestas conversacionales se transmiten como siempre.
  // El anexo siempre se retiene: el docente nunca ve el fragmento, solo el
  // documento completo ensamblado.
  const retenerMaterial = !!anexoDelTurno || !!parcialDelTurno?.generar.length || (correccionActiva() || reparacionActiva()) && !!contextoEducativoDelTurno && !normativaDelTurno && !esTurnoDeBorradorPlaneacion
    && !!perfilContenidoDelTurno?.tipos.some((t) => t === 'evaluacion_con_claves' || t === 'operaciones_verificables')
  const readable = new ReadableStream({
    async start(controladorStream) {
      const controller = controladorTolerante(controladorStream, cancelacion)
      let retenido = false
      let definitivoEmitido = false
      let ultimoLatido = 0
      const emitirVisible = (t: string) => {
        if (!t) return
        if (!retenerMaterial) { controller.enqueue(encoder.encode(t)); return }
        retenido = true
        if (Date.now() - ultimoLatido > 5_000) { ultimoLatido = Date.now(); controller.enqueue(encoder.encode(marcadorLatido())) }
      }
      // Espera de la reparación (sin texto que transmitir): la conexión sigue
      // viva con los mismos latidos.
      const latirRetenido = () => { ultimoLatido = Date.now(); controller.enqueue(encoder.encode(marcadorLatido())) }
      // El SDK termina el for-await SIN error cuando su señal se aborta: solo
      // message_stop distingue una generación completa de una cortada.
      let generacionCompleta = false
      // Texto del modelo, en un solo punto: primero se neutralizan los
      // marcadores de protocolo que haya escrito (solo el servidor los emite) y
      // se separa el comentario de una respuesta compuesta; todo lo que se
      // acumula, transmite, versiona o guarda es solo el DOCUMENTO.
      let ultimoIndiceTexto = 0
      const recibirTextoModelo = (index: number, crudo: string, yaProcesado = false) => {
        const texto = yaProcesado ? crudo : separadorComentario.agregar(neutralizadorModelo.agregar(crudo))
        ultimoIndiceTexto = index
        if (!texto) return
        if (requiereConsultaOficial) bloqueWeb(`s${index}`).texto += texto
        textoDelModelo += texto
        // Turno normativo: solo se transmiten unidades completas ya
        // validadas (lib/vigilancia/consultaNormativa.ts → FiltroNormativo).
        emitirVisible(pasarTexto(texto))
        if (esTurnoDeBorradorPlaneacion) textoBorradorAcumulado += texto
        if (edicionDelReferente) textoEdicionReferente += texto
      }
      try {
        console.log('[STREAM][chat] streamInicio=true')
        for await (const event of stream) {
          if (event.type === 'message_stop') generacionCompleta = true
          registrarUso(event)
          // Razonamiento: se conserva para la continuación y mantiene viva la
          // conexión (latido) mientras aún no hay texto visible.
          if (event.type === 'content_block_start' && event.content_block.type === 'thinking') bloquesRazonamiento.set(event.index, { type: 'thinking', thinking: event.content_block.thinking, signature: event.content_block.signature })
          if (event.type === 'content_block_start' && event.content_block.type === 'redacted_thinking') bloquesRazonamiento.set(event.index, { type: 'redacted_thinking', data: event.content_block.data })
          if (event.type === 'content_block_delta' && (event.delta.type === 'thinking_delta' || event.delta.type === 'signature_delta')) {
            const b = bloquesRazonamiento.get(event.index)
            if (b?.type === 'thinking') { if (event.delta.type === 'thinking_delta') b.thinking += event.delta.thinking; else b.signature += event.delta.signature }
            if (Date.now() - ultimoLatido > 5_000) latirRetenido()
          }
          // Fuentes oficiales externas: solo resultados reales de la búsqueda
          // (dominio oficial) que la respuesta cita.
          if (event.type === 'content_block_start' && event.content_block.type === 'web_search_tool_result' && Array.isArray(event.content_block.content)) registrarResultadosBusqueda(event.content_block.content)
          if (event.type === 'content_block_delta' && event.delta.type === 'citations_delta' && event.delta.citation.type === 'web_search_result_location') {
            citadasOficiales.add(event.delta.citation.url)
            citasNativas++
            if (requiereConsultaOficial) bloqueWeb(`s${event.index}`).citas.push({ url: event.delta.citation.url, citado: event.delta.citation.cited_text ?? '' })
          }
          if (event.type === 'content_block_delta' && event.delta.type === 'text_delta') {
            if (!primerDeltaTelemetria) {
              primerDeltaTelemetria = true
              marcarTelemetria('claude:first_text_received')
            }
            recibirTextoModelo(event.index, event.delta.text)
          }

          // Chat IA — Registro escolar: a diferencia de web_search
          // (server-side, Anthropic la ejecuta sola), esta tool es
          // client-side — nuestro backend tiene que ejecutar el guardado
          // real en Supabase y devolver un tool_result antes de que la
          // conversación pueda continuar. Se captura el JSON parcial
          // mientras llega y se ejecuta solo cuando el bloque cierra.
          if (event.type === 'content_block_start' && event.content_block.type === 'tool_use' && event.content_block.name === 'registrar_dato_escolar') {
            toolUseActivo = { id: event.content_block.id, name: event.content_block.name, inputJson: '' }
            console.log('[REGISTRO_ESCOLAR] Claude invocó registrar_dato_escolar para este turno')
          }
          if (toolUseActivo && event.type === 'content_block_delta' && event.delta.type === 'input_json_delta') {
            toolUseActivo.inputJson += event.delta.partial_json
          }
          if (toolUseActivo && event.type === 'content_block_stop') {
            try {
              const input = JSON.parse(toolUseActivo.inputJson)
              console.log(`[REGISTRO_ESCOLAR] tipo=${input.tipo} registros=${input.registros?.length}`)

              // Sin grupo en la sesión (p. ej. grupo de la conversación ya
              // no válido) no se registra nada en ningún otro grupo.
              const resultadoGuardado = sesion?.grupo_activo_id
                ? await ejecutarRegistroEscolar(supabaseUser!, userId!, sesion.grupo_activo_id, input.tipo, input.registros)
                : { exito: false, guardados: 0, error: mensajeGrupoNoDisponible(sesion) ?? 'No hay un grupo activo para registrar estos datos.' }

              cancelacion.verificar('antes_de_continuacion')
              cancelacion.etapa('continuacion')
              const streamContinuacion = await conReintento(
                () => medirCliente(client, telemetriaUso, 'continuacion').messages.create({
                  ...parametrosClaude,
                  messages: [
                    ...parametrosClaude.messages,
                    { role: 'assistant' as const, content: [...[...bloquesRazonamiento.entries()].sort(([a], [b]) => a - b).map(([, b]) => b), { type: 'tool_use' as const, id: toolUseActivo!.id, name: toolUseActivo!.name, input }] },
                    { role: 'user' as const, content: [{ type: 'tool_result' as const, tool_use_id: toolUseActivo!.id, content: JSON.stringify(resultadoGuardado) }] },
                  ],
                  stream: true,
                }, { timeout: TIMEOUT_ANTHROPIC_MS, signal: cancelacion.señal, maxRetries: 0 }),
                'registro_escolar_continuacion',
                cancelacion.señal
              )
              let continuacionCompleta = false
              for await (const eventoContinuacion of streamContinuacion) {
                if (eventoContinuacion.type === 'message_stop') continuacionCompleta = true
                registrarUso(eventoContinuacion)
                if (eventoContinuacion.type === 'content_block_delta' && eventoContinuacion.delta.type === 'text_delta') {
                  const texto = separadorComentario.agregar(neutralizadorModelo.agregar(eventoContinuacion.delta.text))
                  textoDelModelo += texto
                  emitirVisible(pasarTexto(texto))
                }
              }
              if (!continuacionCompleta && cancelacion.cancelada) throw new CancelacionChat('continuacion')
              cancelacion.etapa('claude_stream')
              toolUseActivo = null
            } catch (e) {
              // Cancelación: el registro ya guardado se conserva; sin aviso de error.
              if (esCancelacionChat(e)) throw e
              console.error('[REGISTRO_ESCOLAR] error ejecutando o continuando:', e)
              controller.enqueue(encoder.encode('\n\nHubo un problema guardando los datos. Intenta de nuevo en unos segundos.'))
              toolUseActivo = null
            }
          }

          // "Consultar información oficial vigente de la SEP" — SEGURIDAD:
          // registro interno de qué pasó con la búsqueda (nunca expuesto
          // al maestro) — nunca el contenido recuperado de las páginas,
          // solo si Claude la invocó y si tuvo éxito o falló, para poder
          // diagnosticar sin exponer errores técnicos en el chat.
          if (requiereConsultaOficial && event.type === 'content_block_start') {
            if (event.content_block.type === 'server_tool_use' && event.content_block.name === 'web_search') {
              console.log('[CONSULTA_OFICIAL] Claude invocó web_search para este turno')
            }
            if (event.content_block.type === 'web_search_tool_result') {
              const contenido = event.content_block.content
              if (Array.isArray(contenido)) {
                console.log(`[CONSULTA_OFICIAL] resultado ok — ${contenido.length} fuente(s): ${contenido.map((r) => new URL(r.url).hostname).join(', ')}`)
              } else {
                console.log(`[CONSULTA_OFICIAL] resultado con error — error_code=${contenido.error_code}`)
              }
            }
          }
        }
        // Cortada por la cancelación: lo generado es parcial — no se
        // procesa, guarda ni entrega como definitivo.
        if (!generacionCompleta && cancelacion.cancelada) throw new CancelacionChat('claude_stream')
        // Lo retenido por el separador que no era separador es documento; el
        // comentario queda aparte para el cierre del turno.
        const finalNeutralizado = separadorComentario.agregar(neutralizadorModelo.cerrar())
        const cierreComentario = separadorComentario.cerrar()
        if (finalNeutralizado + cierreComentario.resto) recibirTextoModelo(ultimoIndiceTexto, finalNeutralizado + cierreComentario.resto, true)
        comentarioDelTurno = cierreComentario.comentario
        // Final retenido por el filtro de presentación (nunca una apertura completa).
        const restoModelo = pasarFiltrado(filtroPresentacion.agregar(sinCitas(sinMarcas(filtroVisual.cerrar()) + (filtroMarcas ? filtroMarcas.cerrar() : '')) + (filtroCitas ? filtroCitas.cerrar() : '')) + filtroPresentacion.cerrar())
        if (filtroMarcas) { marcasWeb.detectadas += filtroMarcas.cuenta.detectadas; marcasWeb.retiradas += filtroMarcas.cuenta.retiradas }
        // Texto de la edición del referente y bloques con cita nativa: mismas marcas retiradas.
        if (filtroMarcas && resultadosBusqueda) { textoEdicionReferente = quitarMarcasCitaWeb(textoEdicionReferente, resultadosBusqueda).texto; for (const b of bloquesWeb.values()) b.texto = quitarMarcasCitaWeb(b.texto, resultadosBusqueda).texto }
        // Borrador de planeación: su texto final, vista previa, Word y PDF se
        // materializan con el MISMO contenido que el sistema de citas procesó
        // en el stream (marcas web y claves del acervo retiradas; las claves ya
        // quedaron registradas en filtroCitas y sus fuentes viajan aparte).
        if (esTurnoDeBorradorPlaneacion) {
          if (filtroMarcas && resultadosBusqueda) textoBorradorAcumulado = quitarMarcasCitaWeb(textoBorradorAcumulado, resultadosBusqueda).texto
          if (filtroCitas) textoBorradorAcumulado = quitarCitasAcervo(textoBorradorAcumulado).texto
        }
        emitirVisible(restoModelo)
        // Última línea retenida por el filtro de fuentes.
        const restoFuentes = filtroFuentes ? filtroFuentes.cerrar() : ''
        if (restoFuentes && !normativaDelTurno) { textoVisible += restoFuentes; emitirVisible(restoFuentes) }
        if (normativaDelTurno) {
          // Cierre: última unidad validada, aviso de omisiones y fuente oficial.
          const n = normativaDelTurno
          controller.enqueue(encoder.encode(n.filtro.agregar(restoFuentes) + n.filtro.cerrar()))
          fuentesDelTurno = [fuenteNormativaDe(n.paquete, [...n.filtro.clavesUsadas])]
          // Diagnóstico de bloqueos (oraciones y motivos), solo en Preview.
          if (diagnosticoNormativoActivo()) n.filtro.bloqueos.forEach((b, i) => console.log(`[CONSULTA_NORMATIVA][DIAGNOSTICO] bloqueo=${i + 1} motivo=${b.motivo} detalle=${JSON.stringify(b.detalle)} oracion=${JSON.stringify(b.oracion)}`))
          console.log(`[CONSULTA_NORMATIVA] respuesta oraciones=${n.filtro.estadisticas.oraciones} emitidas=${n.filtro.estadisticas.emitidas} bloqueadas=${n.filtro.estadisticas.bloqueadas} motivos=${[...new Set(n.filtro.estadisticas.motivos)].join(',') || '-'} listas_oficiales=${n.filtro.estadisticas.listasOficiales} pasajes=${n.filtro.estadisticas.pasajes} categorias=${n.filtro.estadisticas.categorias} claves=${n.filtro.clavesUsadas.size} duracion_ms=${Date.now() - inicioRequestMs}`)
        }
        cancelacion.etapa('cierre')
        marcarTelemetria('claude:response_finished')
        console.log(`[STREAM][chat] streamFinalizado=true duracionStreamMs=${Date.now() - inicioRequestMs}`)
        // Telemetría segura — cuenta cuántos adjuntos quedaron
        // realmente construidos en este turno (0, 1 o 2), nunca su
        // contenido.
        let cantidadAdjuntos = 0

        // Hito 1, Parte 2 — sección de contenidos y PDA del borrador: la
        // construye el servidor (completarBorradorCurricular), reconociendo
        // por texto exacto, contra el catálogo del grupo ya cargado en este
        // turno, lo que el modelo copió en el resumen, con los PDA reales.
        // Se añade al final del turno con la pregunta de cierre, y las
        // vistas previas usan el texto con la sección ya insertada. Sin IA
        // ni consultas adicionales; si algo falla, el borrador queda igual.
        // Hito 2, etapa 3a — borrador de AJUSTE de una planeación guardada:
        // la sección curricular solo se recalcula si la instrucción la toca
        // (si no, se conserva la de la base); después se restauran las
        // secciones no pedidas, se calcula el resumen de cambios real y se
        // registra la identidad del ajuste (metadata del servidor). Nada de
        // la planeación aprobada, su proyecto ni su evaluación cambia.
        // Borrador de AJUSTE (o su continuación): solo texto, con su resumen
        // de cambios y la invitación a «apruébala». Sin vistas previas de
        // Word, PDF ni hoja: los archivos reales llegan al aprobar.
        let borradorDeAjuste = !!ajusteDelTurno
        if (esTurnoDeBorradorPlaneacion && ajusteDelTurno) {
          try {
            const alcance = alcanceDeInstruccion(ajusteDelTurno.instruccion)
            let textoModelo = textoBorradorAcumulado
            let cotejoAjuste: CotejoCurricular | null = null
            // La sección curricular (y su cotejo) se recalcula si la instrucción la
            // toca o si el ajuste cambió de verdad la selección de su versión base.
            const resumenModelo = extraerResumenBorrador([{ role: 'assistant', content: textoModelo }])
            // Sin cambio de propósito ni mención curricular, construirBorradorAjustado conserva la selección de la base.
            if (curricularDelTurno && (mencionaCurricular(ajusteDelTurno.instruccion) || cambiaPropositoDelTurno || (!!resumenModelo && seleccionCurricularCambio(resumenModelo, ajusteDelTurno.base)))) {
              cotejoAjuste = await cotejarBorrador(textoModelo)
              const completado = completarBorradorCurricular({ textoModelo, curricular: curricularDelTurno, textosDocente: [ajusteDelTurno.instruccion], cotejo: cotejoAjuste })
              if (completado) textoModelo = completado.textoParaVistaPrevia
            }
            const formatoAjuste = ajusteDelTurno.formato ?? ajusteDelTurno.formatoHeredado ?? null
            const ajustado = construirBorradorAjustado({ textoModelo, cambiaProposito: cambiaPropositoDelTurno, base: ajusteDelTurno.base, instruccion: ajusteDelTurno.instruccion, avisoBase: ajusteDelTurno.avisoBase, referencia: ajusteDelTurno.referencia, formato: ajusteDelTurno.formato })
            if (ajustado) {
              // Fechas: las del servidor, nunca las del modelo.
              if (programacionDelTurno) ajustado.textoFinal = escribirProgramacion(ajustado.textoFinal, programacionDelTurno)
              controller.enqueue(encoder.encode(`\n\n[[TEXTO_FINAL:${Buffer.from(ajustado.textoFinal, 'utf-8').toString('base64')}]]`))
              textoBorradorAcumulado = ajustado.textoFinal
              if (cotejoAjuste) fuenteCotejoDelTurno = fuenteDeCotejo(cotejoAjuste, ajustado.textoFinal, new Date().toISOString())
              await registrarAjuste(supabaseUser!, ajusteDelTurno.conversacionId, { planeacionId: ajusteDelTurno.base.planeacion.id, versionBase: ajusteDelTurno.base.numero, grupoId: ajusteDelTurno.base.planeacion.grupo_id, huella: huellaBorrador(ajustado.textoFinal), formatoSolicitado: formatoAjuste })
              // Ajuste desde un borrador derivado: versión nueva de ESE borrador
              // (su linaje continúa), declarada por el servidor.
              if (ajusteDesdeDerivado) {
                vincularResultado({ versionDe: ajusteDesdeDerivado })
                controller.enqueue(encoder.encode(marcadorVersionDe(ajusteDesdeDerivado)))
              }
              console.log(`[PLANEACION_AJUSTE] cambios=${ajustado.cambios.length} restauradas=${ajustado.restauradas.length} verificado=${ajustado.verificado}`)
            }
          } catch (e) {
            console.error('[PLANEACION_AJUSTE] no se pudo completar el borrador ajustado:', e)
          }
        } else if (esTurnoDeBorradorPlaneacion && sesion?.grupo_activo_id && curricularDelTurno) {
          try {
            const cotejo = await cotejarBorrador(textoBorradorAcumulado)
            const completado = completarBorradorCurricular({
              textoModelo: textoBorradorAcumulado,
              curricular: curricularDelTurno,
              cotejo,
              textosDocente: [...historialMensajes.filter((h) => h.role === 'user').map((h) => h.content), esEdicionDocumento ? instruccionDeEdicion(String(mensaje ?? '')) ?? '' : String(mensaje ?? '')],
            })
            if (completado) {
              // El texto final del mensaje (ver textoFinalChat.ts): el
              // cliente lo adopta en lugar del transmitido por el modelo.
              // Seguir corrigiendo un borrador de ajuste: hereda su identidad.
              // Al editar desde el documento activo, el previo es el documento EXACTO reenviado.
              const previo = esEdicionDocumento ? documentoDeEdicion(String(mensaje ?? '')) ?? '' : [...historialMensajes].reverse().find((h) => h.role === 'assistant' && h.content.includes('📎 RESUMEN PARA GUARDAR'))?.content ?? ''
              const heredado = new RegExp(`^${ETIQUETA_AJUSTE}:`, 'mi').test(previo) && supabaseUser
                ? await continuarAjuste(supabaseUser, await conversacionPropia(), previo, completado.textoFinal, esEdicionDocumento ? instruccionDeEdicion(String(mensaje ?? '')) ?? '' : String(mensaje ?? ''))
                : null
              if (heredado) borradorDeAjuste = true
              // Fechas: las del servidor, nunca las del modelo (también en la vista previa).
              const conProgramacion = (t: string) => (programacionDelTurno ? escribirProgramacion(t, programacionDelTurno) : t)
              const textoFinalTurno = conProgramacion(heredado ?? completado.textoFinal)
              controller.enqueue(encoder.encode(`\n\n[[TEXTO_FINAL:${Buffer.from(textoFinalTurno, 'utf-8').toString('base64')}]]`))
              textoBorradorAcumulado = conProgramacion(completado.textoParaVistaPrevia)
              // Referencia curricular comprobada por el servidor, anclada en el texto final del turno.
              if (cotejo) fuenteCotejoDelTurno = fuenteDeCotejo(cotejo, textoFinalTurno, new Date().toISOString())
              console.log(`[PLANEACION_GENERAR] seccionCurricular=${!!completado.identidad} contenidosDelCatalogo=${completado.identidad?.contenidos.length ?? 0}`)
            }
          } catch (e) {
            console.error('[PLANEACION_GENERAR] no se pudo completar la sección curricular del borrador:', e)
          }
        }

        // Corrección funcional — "falta mostrar y descargar la
        // planeación": el borrador completo (no solo su hoja de
        // evaluación) también se adjunta como documento descargable en
        // el MISMO turno, sin persistir nada (no sube a Storage, no
        // crea filas en ninguna tabla) — reutiliza generarPdfBuffer/
        // generarWordBuffer (los mismos generadores ya usados para
        // Word/PDF/PPT/Excel de cualquier documento formal), nunca un
        // generador nuevo. Va PRIMERO (planeación, luego hoja) para
        // que la tarjeta de la planeación aparezca antes en pantalla,
        // tal como se pidió.
        //
        // AJUSTE AISLADO — "descarga real en Word y PDF, sin botones
        // redundantes": se emiten DOS marcadores (Word y PDF) con el
        // MISMO tipoDocumento='planeacion' — TarjetaDescarga los agrupa
        // en una sola tarjeta con un botón por formato (nunca dos
        // tarjetas separadas para el mismo documento lógico). Ninguno
        // de los dos pasa por un botón de conversión ni por el modelo:
        // ambos se generan aquí, directo desde el mismo texto completo
        // del borrador, en el mismo turno en que Claude lo redactó.
        if (esTurnoDeBorradorPlaneacion && sesion?.grupo_activo_id && !borradorDeAjuste) {
          try {
            const textoCompleto = extraerTextoCompletoBorrador(textoBorradorAcumulado)
            console.log(`[STREAM][chat] borradorExtraido=${!!textoCompleto}`)
            if (textoCompleto) {
              const resumenParaTitulo = extraerResumenBorrador([{ role: 'assistant', content: textoBorradorAcumulado }])
              // Identidad académica del encabezado: la vista previa la lee de la
              // copia AUTORITATIVA de este turno (turnos_chat), la misma que usa
              // el archivo definitivo; nunca un grupo o grado del enlace.
              const datosDocumento = { texto: textoCompleto, zonaHoraria: zonaHoraria ?? null, ...(identidadTurno && conversacionIdSolicitada ? { conversacionId: conversacionIdSolicitada, turnoId: identidadTurno.turnoId } : {}) }
              const datosComprimidos = gzipSync(Buffer.from(JSON.stringify(datosDocumento), 'utf-8')).toString('base64url')
              const descripcionPlaneacion = resumenParaTitulo
                ? `${resumenParaTitulo.periodoTexto || 'Sin periodo asignado'} · ${resumenParaTitulo.duracionDias ?? '—'} ${resumenParaTitulo.fechaInicio ? 'días efectivos' : 'sesiones, fechas pendientes'}`
                : undefined
              // tipoDocumento viaja EXPLÍCITO en la URL (corrección "el
              // adjunto de planeación abre la hoja de evaluación") — la
              // ruta de vista previa lo exige y lo valida antes de
              // generar nada, nunca lo infiere solo de a qué endpoint
              // llegó la petición.
              // Sin credenciales: la URL es solo una REFERENCIA que se guarda
              // en el mensaje (mensajes_chat, localStorage). La tarjeta la
              // abre con un POST que lleva el token de la sesión VIGENTE en
              // el cuerpo, nunca en la URL (rutas vista-previa-documento,
              // vista-previa-documento-word y vista-previa-hoja, y
              // TarjetaDescarga en AsistentePanel.tsx).
              const urlWord = `/api/planeaciones/vista-previa-documento-word?tipoDocumento=planeacion&datos=${datosComprimidos}`
              // AJUSTE AISLADO — "corregir únicamente el nombre del
              // archivo Word de la planeación": antes este nombre venía
              // hardcodeado ('vista-previa-planeacion.docx'), sin
              // ninguna relación con el nombre real que
              // vista-previa-documento-word/route.ts calcula y manda en
              // su propio Content-Disposition (nombreArchivoWordServidor
              // (extraerTitulo(texto)), la MISMA fuente que ya usa esa
              // ruta) — como descargarArchivo() en AsistentePanel.tsx
              // trae el Word por blob (a diferencia del PDF, que ya
              // descarga por enlace directo), el nombre visible al
              // guardar sale del atributo `download` del propio
              // navegador, es decir de este campo `nombre`, NUNCA del
              // Content-Disposition del fetch original — por eso el
              // desajuste era 100% visible aunque el servidor ya
              // mandara el nombre correcto. Se computa aquí con la
              // MISMA función (nombreArchivoWordServidor) sobre el
              // MISMO texto (textoCompleto) que ya usa esa ruta —
              // fuente única, nunca puede desalinearse.
              const archivoWord = {
                tipo: 'word',
                nombre: nombreArchivoWordServidor(extraerTitulo(textoCompleto)),
                url: urlWord,
                tipoDocumento: 'planeacion' as const,
                descripcion: descripcionPlaneacion,
              }
              const marcadorWord = `[[DOCUMENTO_ARCHIVO:${Buffer.from(JSON.stringify(archivoWord), 'utf-8').toString('base64')}]]`
              controller.enqueue(encoder.encode(`\n\n${marcadorWord}`))
              cantidadAdjuntos++

              // modo=ver / modo=descargar (CORRECCIÓN AISLADA — "separar
              // 'Ver PDF' de 'Descargar PDF'"): misma ruta, mismo
              // `datos` comprimido (nunca se regenera contenido
              // distinto) — solo cambian las cabeceras de respuesta
              // según el modo, ver vista-previa-documento/route.ts.
              const urlDocumento = `/api/planeaciones/vista-previa-documento?tipoDocumento=planeacion&datos=${datosComprimidos}&modo=descargar`
              const urlVerDocumento = `/api/planeaciones/vista-previa-documento?tipoDocumento=planeacion&datos=${datosComprimidos}&modo=ver`
              const archivoDocumento = {
                tipo: 'pdf',
                nombre: 'vista-previa-planeacion.pdf',
                url: urlDocumento,
                urlVer: urlVerDocumento,
                tipoDocumento: 'planeacion' as const,
                descripcion: descripcionPlaneacion,
              }
              const marcadorDocumento = `[[DOCUMENTO_ARCHIVO:${Buffer.from(JSON.stringify(archivoDocumento), 'utf-8').toString('base64')}]]`
              controller.enqueue(encoder.encode(`\n\n${marcadorDocumento}`))
              cantidadAdjuntos++
              console.log('[STREAM][chat] planeacionPdfGenerado=true planeacionWordGenerado=true')
              // Ajuste del borrador activo terminado: versión nueva de ESE
              // borrador, declarada por el servidor (nunca por la forma del texto).
              if (ajusteDeBorradorActivo) {
                vincularResultado({ versionDe: ajusteDeBorradorActivo })
                controller.enqueue(encoder.encode(marcadorVersionDe(ajusteDeBorradorActivo)))
                console.log('[REFERENTE] ajuste del borrador activo: versión nueva declarada por el servidor')
              }
            }
          } catch (e) {
            // Nunca rompe la respuesta del borrador por esto — el
            // docente ya tiene el texto completo en pantalla; el
            // documento descargable es un extra, no una condición
            // para poder seguir.
            console.error('[PLANEACION_GENERAR] fallo preparando la vista previa del documento de planeación:', e)
            console.log(`[STREAM][chat] errorEtapa=planeacion_pdf nombreError=${e instanceof Error ? e.name : 'desconocido'}`)
          }
        }

        // Corrección funcional de C-005 — vista previa descargable de
        // la hoja de evaluación, adjunta en el MISMO turno en que se
        // presentó/corrigió el borrador, sin persistir nada (no sube a
        // Storage, no crea filas en ninguna tabla): reutiliza el mismo
        // marcador [[DOCUMENTO_ARCHIVO:...]] que ya usan Word/PDF/PPT,
        // así que la tarjeta compacta de descarga aparece sin ningún
        // cambio en la interfaz. Si el borrador no quedó completo
        // (Claude no incluyó el bloque de resumen porque hubo
        // conflicto de fechas), extraerResumenBorrador devuelve null y
        // no se adjunta nada.
        // La hoja de evaluación es del grupo activo: no se adjunta a una
        // planeación para otro grado.
        if (esTurnoDeBorradorPlaneacion && sesion?.grupo_activo_id && !borradorDeAjuste && !destinoAjenoDelTurno) {
          try {
            const resumenBorrador = extraerResumenBorrador([{ role: 'assistant', content: textoBorradorAcumulado }])
            if (resumenBorrador) {
              const datosVistaPrevia = {
                grupoId: sesion.grupo_activo_id,
                nombreProyecto: resumenBorrador.nombre,
                camposFormativos: resumenBorrador.camposFormativos,
                trimestreNombre: resumenBorrador.periodoTexto,
                fechaInicio: resumenBorrador.fechaInicio,
                fechaFin: resumenBorrador.fechaFin,
                indicadores: resumenBorrador.indicadores,
                zonaHoraria: zonaHoraria ?? null,
              }
              const datosCodificados = Buffer.from(JSON.stringify(datosVistaPrevia), 'utf-8').toString('base64')
              // tipoDocumento explícito en la URL, igual que en el
              // adjunto de la planeación — la ruta lo exige y lo valida
              // antes de generar nada (ver corrección "el adjunto de
              // planeación abre la hoja de evaluación").
              // modo=ver / modo=descargar — mismo criterio que la
              // planeación arriba, ver vista-previa-hoja/route.ts.
              const url = `/api/planeaciones/vista-previa-hoja?tipoDocumento=hoja_evaluacion&datos=${encodeURIComponent(datosCodificados)}&modo=descargar`
              const urlVer = `/api/planeaciones/vista-previa-hoja?tipoDocumento=hoja_evaluacion&datos=${encodeURIComponent(datosCodificados)}&modo=ver`
              const archivo = {
                tipo: 'pdf',
                nombre: 'vista-previa-hoja-evaluacion.pdf',
                url,
                urlVer,
                tipoDocumento: 'hoja_evaluacion' as const,
                descripcion: `${sesion.alumnos_del_grupo_activo.length} alumno${sesion.alumnos_del_grupo_activo.length === 1 ? '' : 's'} · ${resumenBorrador.indicadores.length} indicador${resumenBorrador.indicadores.length === 1 ? '' : 'es'}`,
              }
              const marcador = `[[DOCUMENTO_ARCHIVO:${Buffer.from(JSON.stringify(archivo), 'utf-8').toString('base64')}]]`
              controller.enqueue(encoder.encode(`\n\n${marcador}`))
              cantidadAdjuntos++
              console.log('[STREAM][chat] evaluacionPdfGenerada=true')
            }
          } catch (e) {
            // Nunca rompe la respuesta del borrador por esto — el
            // docente ya tiene el texto completo; la vista previa es
            // un extra, no una condición para poder seguir.
            console.error('[PLANEACION_GENERAR] fallo preparando la vista previa de la hoja:', e)
            console.log(`[STREAM][chat] errorEtapa=hoja_pdf nombreError=${e instanceof Error ? e.name : 'desconocido'}`)
          }
        }
        // Consulta oficial externa (ya verificada en paralelo con la respuesta).
        const avisoVersion = await cerrarFuentesExternas(textoDelModelo)
        // Texto que realmente se entrega y se guarda (el final, si cambia): el
        // mismo que observa el verificador.
        let textoEntregado = textoVisible
        // Enlaces escritos por el modelo en un turno conversacional: solo
        // quedan clicables los verificados; los demás pasan a texto.
        if (!normativaDelTurno && !esTurnoDeBorradorPlaneacion && !edicionDelReferente && cantidadAdjuntos === 0 && textoDelModelo) {
          // Sin bloques de fuentes escritos por el modelo (ya quitados en el
          // streaming): las verificadas se presentan como enlaces
          // (FuentesVerificadas). El texto final parte de lo transmitido.
          // Material educativo con un preámbulo breve antes del documento
          // formal: se presenta como ese documento (tarjeta de vista previa).
          const documentoSinPreambulo = contextoEducativoDelTurno ? documentoTrasPreambulo(textoVisible) : null
          if (documentoSinPreambulo) console.log(`[DOCUMENTO] preámbulo conversacional retirado · caracteres=${textoVisible.length - documentoSinPreambulo.length}`)
          // Material pedido (perfil de Nivel0) y estructurado (reactivos) sin
          // encabezado formal: identidad documental canónica, no la del texto.
          const reactivosVisibles = !documentoSinPreambulo && contextoEducativoDelTurno && perfilContenidoDelTurno?.tipos.some((t) => t === 'evaluacion_con_claves' || t === 'operaciones_verificables') ? reactivosDe(textoVisible) : []
          // Tipo: la intención explícita del docente (no la estructura).
          const materialCanonico = reactivosVisibles.length >= 3 ? documentoCanonicoDeMaterial(textoVisible, { titulo: tituloDeMaterialSolicitado(String(mensaje ?? '')), fase: contextoEducativoDelTurno?.fase ?? null, inicioMaterial: reactivosVisibles[0].inicio }) : null
          if (materialCanonico) console.log(`[DOCUMENTO] material sin encabezado formal · identidad canónica (${reactivosVisibles.length} reactivos)`)
          // V3-A: corrección determinista ANTES de consolidar el texto
          // definitivo (texto final → vista previa, mensaje del turno,
          // recuperación y archivos posteriores salen de aquí).
          const baseDefinitiva = documentoSinPreambulo ?? materialCanonico ?? textoVisible
          const materialPedido = tipoMaterialExplicito(String(mensaje ?? ''))
          const consolidado = await consolidarMaterial(baseDefinitiva, 'chat', { tipo: materialPedido, reparar: retenido, latir: latirRetenido, docente: reactivosDelDocente && materialPedido ? 'buscar' : undefined, citas: filtroCitas?.citas })
          // El docente escribió reactivos completos y el material generado no los
          // contiene con seguridad (omitido o distinto): no se entrega un material
          // que incumple su petición; aviso transparente, sin regenerar ni más llamadas.
          if (consolidado.docenteSinAplicar) {
            console.log(`[DOCENTE] ruta=chat rechazado sin_aplicar=${consolidado.docenteSinAplicar}`)
            consolidado.texto = MENSAJE_CONTENIDO_DOCENTE_NO_INCLUIDO; consolidado.residuales = []; consolidado.cambios = []
          }
          cambiosDefinitivos = consolidado.cambios
          const desenlazado = desenlazarNoVerificadas(consolidado.texto, new Set(resultadosOficiales.keys()))
          const saneado = requiereConsultaOficial ? `${desenlazado.replace(/\s+$/, '')}${avisoVersion ? `\n\n${avisoVersion}` : ''}` : desenlazado
          // Retenido: el definitivo se entrega una sola vez, como el texto del
          // mensaje. Transmitido: el texto final reemplaza al provisional.
          if (retenido) { textoEntregado = saneado; definitivoEmitido = true; controller.enqueue(encoder.encode(saneado)) }
          else if (saneado !== textoVisible) { textoEntregado = saneado; controller.enqueue(encoder.encode(`\n\n[[TEXTO_FINAL:${Buffer.from(saneado, 'utf-8').toString('base64')}]]`)) }
          if (consolidado.residuales.length) controller.enqueue(encoder.encode(marcadorResiduales(consolidado.residuales)))
        }
        telemetriaUso.fijarRuta(rutaDelTurno === 'general' && requiereConsultaOficial ? 'consulta_oficial' : rutaDelTurno)
        console.log(`[USO_CHAT] ruta=${rutaDelTurno === 'general' && requiereConsultaOficial ? 'consulta_oficial' : rutaDelTurno} llamadas=${usoDelTurno.llamadas} entrada=${usoDelTurno.entrada} salida=${usoDelTurno.salida} cache_lectura=${usoDelTurno.cacheLectura} cache_escritura=${usoDelTurno.cacheEscritura} busquedas=${usoDelTurno.busquedas} fuentes_externas=${fuentesDelTurno.filter((f) => f.tipo === 'oficial_externa').length} duracion_ms=${Date.now() - inicioRequestMs}`)
        // V3-A en una edición: la corrección queda DENTRO de la misma versión
        // (texto final corregido; nunca una versión adicional).
        let textoEdicionDefinitivo: string | null = null
        let edicionDescartada = false
        if (edicionDelReferente && referente && parcialDelTurno) {
          // Edición PARCIAL: nunca se entrega ni se guarda el fragmento; solo
          // el documento completo ensamblado (o el vigente si falla).
          const plan = parcialDelTurno
          const editado = await editarPorParches(quitarCitasAcervo(textoEdicionReferente).texto, { reparar: true, latir: latirRetenido })
          if ('texto' in editado) {
            textoEdicionDefinitivo = textoEntregado = editado.texto
            diferirResidualesAlTurno(editado.residuales)
          } else {
            edicionDescartada = true
            textoEntregado = mensajeDeRechazo(editado.motivo)
            diferirResidualesAlTurno([])
          }
          // Sin generación no se transmitió nada: el documento se entrega tal cual.
          if (retenido || !plan.generar.length) { definitivoEmitido = true; controller.enqueue(encoder.encode(textoEntregado)) }
          else controller.enqueue(encoder.encode(`\n\n[[TEXTO_FINAL:${Buffer.from(textoEntregado, 'utf-8').toString('base64')}]]`))
          if ('texto' in editado && editado.residuales.length) controller.enqueue(encoder.encode(marcadorResiduales(editado.residuales)))
          // Fuentes: con anclas, se conserva lo que respalda contenido intacto
          // según las zonas y el mapeo del plan; sin anclas, solo un
          // reordenamiento (contenido idéntico) las conserva.
          if ('texto' in editado) await heredarFuentesDeEdicion(referente.texto, textoEntregado, 'parcial', plan)
        } else if (edicionDelReferente && referente && anexoDelTurno) {
          // Ampliación por anexo: el fragmento NUNCA se entrega ni se guarda
          // como documento; solo el documento completo ensamblado.
          const fragmento = quitarCitasAcervo(textoEdicionReferente).texto
          const ampliado = await ampliarPorAnexo(fragmento, { reparar: true, latir: latirRetenido })
          if ('texto' in ampliado) {
            cambiosDefinitivos = ampliado.cambios
            textoEdicionDefinitivo = textoEntregado = ampliado.texto
            if (ampliado.residuales.length) diferirResidualesAlTurno(ampliado.residuales)
          } else {
            edicionDescartada = true
            // El contenido del docente que no se pudo incorporar se dice tal cual (transparente).
            textoEntregado = ampliado.motivo === 'contenido_docente_no_aplicable' ? MENSAJE_CONTENIDO_DOCENTE_NO_APLICADO : ampliado.motivo === 'modificacion_no_presente' ? MENSAJE_MODIFICACION_NO_APLICADA : MENSAJE_ANEXO_NO_SEGURO
            diferirResidualesAlTurno([])
            console.log(`[ANEXO] rechazado motivo=${ampliado.motivo} existentes=${anexoDelTurno.plan.existentes} solicitados=${anexoDelTurno.cantidad} salida=${usoDelTurno.salida}`)
          }
          if (retenido) { definitivoEmitido = true; controller.enqueue(encoder.encode(textoEntregado)) }
          else controller.enqueue(encoder.encode(`\n\n[[TEXTO_FINAL:${Buffer.from(textoEntregado, 'utf-8').toString('base64')}]]`))
          if (!edicionDescartada && 'texto' in ampliado && ampliado.residuales.length) controller.enqueue(encoder.encode(marcadorResiduales(ampliado.residuales)))
          if (!edicionDescartada) await heredarFuentesDeEdicion(referente.texto, textoEntregado, 'edicion')
        } else if (edicionDelReferente && referente) {
          const generado = quitarCitasAcervo(textoEdicionReferente).texto
          const editado = protegerConservacion(generado, 'edicion', 'generado')
          // La modificación conserva la identidad del documento salvo una
          // conversión explícita («conviértelo en examen»).
          const consolidadoEdicion = editado === null ? null : await consolidarMaterial(editado, 'edicion', { tipo: tipoMaterialExplicito(String(mensaje ?? ''), { modificacion: true }) ?? tipoMaterialDelTexto(referente.texto), reparar: retenido, latir: latirRetenido })
          const definitivo = consolidadoEdicion === null ? null : protegerConservacion(consolidadoEdicion.texto, 'edicion', 'consolidado')
          // Un valor explícito del docente que no quedó en el resultado: nunca se
          // entrega otro en su lugar (rechazo transparente, sin versión).
          const valorAusente = definitivo !== null && (valoresPorVerificar.some((v) => !contieneValor(definitivo, v)) || (modificacionesDelTurno.length > 0 && modificacionesPresentes(definitivo, modificacionesDelTurno).some((x) => !x)))
          if (valoresPorVerificar.length) console.log(`[DOCENTE] valores_por_verificar=${valoresPorVerificar.length} presentes=${definitivo === null ? 0 : valoresPorVerificar.filter((v) => contieneValor(definitivo, v)).length} ruta=edicion`)
          if (consolidadoEdicion === null || definitivo === null || valorAusente) {
            // Sin conservación garantizable: documento vigente intacto.
            edicionDescartada = true
            textoEntregado = valorAusente ? MENSAJE_MODIFICACION_NO_APLICADA : MENSAJE_CONSERVACION_NO_SEGURA
            diferirResidualesAlTurno([])
            if (retenido) { definitivoEmitido = true; controller.enqueue(encoder.encode(textoEntregado)) }
            else controller.enqueue(encoder.encode(`\n\n[[TEXTO_FINAL:${Buffer.from(textoEntregado, 'utf-8').toString('base64')}]]`))
          } else {
            if (definitivo !== consolidadoEdicion.texto || editado !== generado) {
              // Restaurado: cambios contra lo generado y residuales del texto definitivo.
              if (definitivo !== consolidadoEdicion.texto && (correccionActiva() || reparacionActiva())) {
                try { consolidadoEdicion.residuales = residualesDe(definitivo, { opcionesEsperadas: opcionesSolicitadas(String(mensaje ?? '')), textoMezclado: true }) } catch { consolidadoEdicion.residuales = [] }
                diferirResidualesAlTurno(consolidadoEdicion.residuales)
              }
              consolidadoEdicion.texto = definitivo
              consolidadoEdicion.cambio = true
              consolidadoEdicion.cambios = cambiosPorRenglon(generado, definitivo)
            }
            cambiosDefinitivos = consolidadoEdicion.cambios
            if (retenido) {
              textoEdicionDefinitivo = textoEntregado = consolidadoEdicion.texto
              definitivoEmitido = true
              controller.enqueue(encoder.encode(textoEntregado))
            } else if (consolidadoEdicion.cambio) {
              textoEdicionDefinitivo = textoEntregado = consolidadoEdicion.texto
              controller.enqueue(encoder.encode(`\n\n[[TEXTO_FINAL:${Buffer.from(consolidadoEdicion.texto, 'utf-8').toString('base64')}]]`))
            }
            if (consolidadoEdicion.residuales.length) controller.enqueue(encoder.encode(marcadorResiduales(consolidadoEdicion.residuales)))
            await heredarFuentesDeEdicion(referente.texto, consolidadoEdicion.texto, 'edicion')
          }
        }
        // Retenido sin paso por la consolidación anterior: se entrega lo generado
        // (nunca un mensaje vacío).
        if (retenido && !definitivoEmitido) { definitivoEmitido = true; controller.enqueue(encoder.encode(textoEntregado)) }
        // Entrega atómica: un contenido DESCARTADO (edición parcial, anexo o
        // edición completa rechazados) no aporta fuentes, menciones, precisión
        // ni observación; el turno es solo el aviso y el documento vigente y
        // sus metadatos quedan como estaban (sin versión ni residuales: arriba).
        if (edicionDescartada) {
          if (fuentesDelTurno.length || filtroCitas?.citas.length) console.log(`[FUENTES] descartadas motivo=contenido_rechazado fuentes=${fuentesDelTurno.length} citas=${filtroCitas?.citas.length ?? 0}`)
          fuentesDelTurno = []
        } else {
        agregarReferenciasMencionadas(textoVisible)
        // Procedencia de esta respuesta (metadata del mensaje, nunca visible).
        anclarFuentesWeb(textoEntregado)
        observarPrecision(textoEntregado, citasDefinitivas(filtroCitas?.citas ?? []), filtroCitas ? presentarCitasAcervo(citasDefinitivas(filtroCitas.citas), textoEntregado) : new Set(), 'chat', edicionDelReferente && referente ? referente.texto : null)
        }
        // Borrador de ajuste de una planeación guardada: también las fuentes
        // SELLADAS de su versión base que siguen correspondiendo al contenido
        // nuevo (mismo contrato que al publicarla; las demás no se heredan).
        if (!edicionDescartada && ajusteDelTurno && esTurnoDeBorradorPlaneacion) {
          const deLaBase = supabaseUser && userId ? await procedenciaDeVersion(supabaseUser, userId, { planeacionId: ajusteDelTurno.base.planeacion.id, numero: ajusteDelTurno.base.numero }) : null
          avisoFuentesDeLaBase = deLaBase?.calidad?.fuentes ?? null
          // Desde un borrador derivado, también las fuentes del borrador (con sus
          // anclas) que siguen correspondiendo: solo por pertinencia, nunca su aviso.
          const delBorrador = ajusteDesdeDerivado && referente ? [{ procedencia: { fuentes: procedenciaDelReferente.fuentes, calidad: null }, texto: referente.texto, delTurno: false }] : []
          const heredadas = deLaBase || delBorrador.length ? (procedenciaParaContenido([...(deLaBase ? [{ procedencia: deLaBase, texto: ajusteDelTurno.base.contenido, delTurno: false }] : []), ...delBorrador], textoBorradorAcumulado)?.fuentes ?? []).filter(conEvidencia) : []
          if (heredadas.length) fuentesDelTurno = [...fuentesDelTurno.filter((f) => !conEvidencia(f)), ...combinarFuentes(fuentesDelTurno.filter(conEvidencia), heredadas).fuentes]
        }
        // Cotejo documental del borrador (servidor): no depende de una cita del modelo.
        if (!edicionDescartada && fuenteCotejoDelTurno) incorporarEvidencia([fuenteCotejoDelTurno], evidenciaDelTurno())
        if (fuentesDelTurno.length) controller.enqueue(encoder.encode(marcarFuentesDelTurno(fuentesDelTurno)))
        if (!edicionDescartada) { const marcaCalidad = marcarCalidadDelTurno(fuentesDelTurno, textoEntregado); if (marcaCalidad) controller.enqueue(encoder.encode(marcaCalidad)) }
        if (presentacionDelTurno && userId) {
          const marca = await emitirPresentaciones(supabaseRAG, await propietarioDePresentaciones(userId), [presentacionDelTurno], fuentesDelTurno)
          if (marca) controller.enqueue(encoder.encode(marca))
        }
        else if (candidatoVisual) {
          const bloque = filtroVisual.bloqueCompleto()
          // Las claves del acervo nunca forman parte de un visual.
          const resultado = bloque ? presentacionDeBloqueModelo(bloque.replace(/\s*\[[EC]\d{1,2}(?:\s*[,;]\s*[EC]\d{1,2})*\]/g, ''), fuentesDelTurno) : null
          const marca = resultado?.ok ? await emitirPresentaciones(supabaseRAG, await propietarioDePresentaciones(userId!), [resultado.presentacion], fuentesDelTurno) : ''
          if (marca) controller.enqueue(encoder.encode(marca))
          console.log(`[MPI_MODELO] candidato=${candidatoVisual.tipo} motivo=${candidatoVisual.motivo} bloque=${bloque ? 'si' : 'no'} resultado=${!bloque ? 'sin_bloque' : resultado!.ok ? (marca ? 'emitida' : 'no_registrada') : `invalido:${resultado!.motivo}`} bytes=${bloque?.length ?? 0} salida=${usoDelTurno.salida} id=${resultado?.ok && marca ? resultado.presentacion.id : '-'}`)
        }
        // Edición del referente terminada (generación completa): solo un
        // documento distinto es versión nueva. Idéntico: la versión vigente se
        // conserva y el turno queda como aviso breve (texto final). Una
        // respuesta que no es documento no versiona nada.
        // Resultado documental del turno: lo DECLARA el servidor después de
        // validar la operación y lo que efectivamente se produjo (una
        // generación completa con estructura de documento), nunca por la sola
        // clasificación ni por el texto del modelo. Sin él, el cliente no
        // registra el texto como documento (lib/asistente/documentos.ts).
        let resultadoDocumental: ResultadoDocumental | null = null
        if (edicionDelReferente && referente && !edicionDescartada) {
          const generadoEdicion = textoEdicionDefinitivo ?? quitarCitasAcervo(textoEdicionReferente).texto
          const resultado = resultadoEdicionReferente(generadoEdicion, referente, referentePorRespuesta ? esDocumentoRedactado(generadoEdicion) : undefined)
          console.log(`[REFERENTE] resultado de la edición: ${resultado}`)
          // 'documento_distinto': se queda como documento nuevo, sin versión.
          if (resultado === 'version') {
            vincularResultado({ versionDe: edicionDelReferente })
            controller.enqueue(encoder.encode(marcadorVersionDe(edicionDelReferente)))
            resultadoDocumental = 'version'
          }
          else if (resultado === 'documento_distinto') resultadoDocumental = 'documento'
          else if (resultado === 'sin_cambios') controller.enqueue(encoder.encode(`\n\n[[TEXTO_FINAL:${Buffer.from(MENSAJE_EDICION_SIN_CAMBIOS, 'utf-8').toString('base64')}]]`))
        } else if (!edicionDescartada && !esTurnoDeBorradorPlaneacion && !normativaDelTurno && (solicitaDocumentoDelTurno || relacionDocumentoDelTurno === 'nuevo' || relacionDocumentoDelTurno === 'deriva') && esDocumentoFormal(textoEntregado)) {
          resultadoDocumental = 'documento'
        }
        if (resultadoDocumental) {
          controller.enqueue(encoder.encode(marcadorResultadoDocumental(resultadoDocumental)))
          console.log(`[DOCUMENTO] resultado=${resultadoDocumental} intencion=${solicitaDocumentoDelTurno ? 'documento' : relacionDocumentoDelTurno ?? '-'}`)
        }
        // Comentario de una respuesta compuesta: aparte del documento y ligado
        // al mismo mensaje (metadata del turno), nunca dentro de su texto.
        if (avisosDelServidor.length && !edicionDescartada) comentarioDelTurno = [comentarioDelTurno, ...avisosDelServidor].filter(Boolean).join('\n\n')
        if (comentarioDelTurno && !edicionDescartada) {
          diferirComentarioAlTurno(comentarioDelTurno)
          controller.enqueue(encoder.encode(marcadorComentario(comentarioDelTurno)))
          console.log(`[COMENTARIO] separado del documento caracteres=${comentarioDelTurno.length}`)
        }
        console.log(`[STREAM][chat] eventoFinalEnviado=true cantidadAdjuntos=${cantidadAdjuntos} duracionTotalMs=${Date.now() - inicioRequestMs}`)
      } catch (err) {
        // Ya se había empezado a mandar texto plano — no se puede
        // convertir esto en un JSON de error a estas alturas.
        //
        // CORRECCIÓN ("Error al conectar con la IA" después de mostrar
        // parte de la planeación) — antes esto solo registraba el error
        // y llamaba a controller.close() (cierre NORMAL): el docente se
        // quedaba con texto cortado a medias sin ningún aviso, o —si la
        // conexión ya estaba rota por el mismo motivo que causó este
        // catch (ver TIMEOUT_ANTHROPIC_MS)— el navegador lo interpretaba
        // como una respuesta de red trunca ("Error al conectar con la
        // IA", el catch-all genérico de motorTextoClaude.ts). Con
        // controller.error() el cliente SIEMPRE recibe una señal
        // explícita y distinguible (ver motorTextoClaude.ts,
        // RESPUESTA_INTERRUMPIDA) en vez de dejarlo adivinar entre "se
        // cortó la red" y "ya terminó".
        // Cancelación (señal o stream cancelado): sin registro de falla ni
        // mensaje genérico; el stream termina con su propio error, nunca como
        // respuesta completa.
        const cancelada = esCancelacionChat(err) ? err : cancelacion.cancelada ? new CancelacionChat('claude_stream') : null
        if (cancelada) {
          cancelacion.observada(cancelada.etapa)
          controller.terminarCancelado(cancelada)
          return
        }
        console.error('Error durante el streaming de Claude:', err)
        console.log(`[STREAM][chat] errorEtapa=claude_streaming nombreError=${err instanceof Error ? err.name : 'desconocido'} duracionTotalMs=${Date.now() - inicioRequestMs}`)
        controller.error(new Error('RESPUESTA_INTERRUMPIDA'))
        return
      }
      controller.close()
    },
    // El cliente dejó de leer (abort del fetch o desconexión): se cancela la
    // generación en curso. Un turno duradero nunca llega aquí (su puente
    // consume el stream completo desde el servidor).
    cancel() {
      cancelacion.cancelar('stream')
    },
  })

  return new Response(readable, {
    headers: { 'Content-Type': 'text/plain; charset=utf-8' },
  })
}
