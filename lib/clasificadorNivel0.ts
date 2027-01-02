// lib/clasificadorNivel0.ts
// Clasificador de Nivel 0: analiza el mensaje del docente y decide
// intención, nivel de ejecución, y si hace falta contexto o datos.
//
// NOTA DE ALCANCE (MVP): esta primera versión trae un subconjunto de
// los campos diseñados en el documento de arquitectura completo
// (persistencia, permisos, aislamiento, sub_acciones se agregan en
// una siguiente etapa). Aquí solo lo necesario para enrutar
// consultar_asistencia (Nivel 1) y ficha_descriptiva / planeacion_generar
// (Nivel 4) desde el Chat IA. Si el modelo no puede clasificar con
// confianza, se hace fallback seguro a conversación general (el
// comportamiento actual de la app, sin cambios).

import Anthropic from '@anthropic-ai/sdk';
import type { ConsultaPlaneacion, RangoFechas, VersionSolicitada } from './planeacion/consultaPlaneaciones';
import type { SesionContexto } from './sesionContexto';
import { CancelacionChat } from './chat/cancelacionChat';
import type { DescriptorDocumento } from './chat/referenteDocumento';
import type { AlcanceEdicion, ReferenciaUnidad } from './chat/edicionParcial';
import type { ConsultaCanonica } from './chat/consultaCanonica';
import { debeReintentarProveedor, detalleErrorProveedor, esperarCancelable, lineaDetalleError, type CategoriaErrorIA } from './ia/erroresProveedor';
import { motorIA } from './ia/modelos';

const client = new Anthropic({ apiKey: process.env.ANTHROPIC_API_KEY });

export type ClasificacionNivel0 = {
  intencion_principal:
    | 'consultar_asistencia'
    | 'registrar_asistencia'
    | 'marcar_asistencia_individual'
    | 'consultar_asistencia_grupo'
    | 'consultar_apoyo'
    | 'consultar_documentos'
    | 'consultar_calendario'
    | 'ficha_descriptiva'
    // Hito 4d-2: reportes de evaluación (documento), distintos de consultar resultados.
    | 'reporte_evaluacion_alumno'
    | 'reporte_evaluacion_grupo'
    // Hito 4d-3: modificar la redacción de un documento académico ya entregado.
    | 'ajustar_documento_academico'
    | 'planeacion_generar'
    | 'planeacion_consultar'
    | 'consultar_alumno_lista'
    | 'navegar_alumno_lista'
    | 'consultar_incidencias_alumno'
    | 'navegar_lista_filtrada'
    | 'actualizar_perfil_docente'
    | 'registrar_incidencia'
    // Hito 3d: resultados confirmados de las hojas de evaluación.
    | 'consultar_resultados_alumno'
    | 'consultar_resultados_grupo'
    | 'conversacion_general'
    // Modificar el documento activo (referente) — ver regla 24.
    | 'editar_documento_activo'
    // Entregar o convertir el documento activo, sin cambiar su contenido — regla 24.
    | 'entregar_documento_activo'
    | 'intencion_no_reconocida';
  nivel_ejecucion: 1 | 2 | 3 | 4;
  requiere_ia: boolean;
  requiere_contexto_memoria: boolean;
  entidades_resueltas: {
    alumno_id: string | null;
    alumno_nombre_detectado: string | null;
    alumno_ambiguo: boolean;
    opciones_alumno_ambiguo: string[];
  };
  // Solo para marcar_asistencia_individual — qué estado pidió el
  // maestro para ESE alumno ("no vino"→falta, "llegó tarde"→retardo,
  // "sí asistió"→presente). null en cualquier otra intención.
  estado_asistencia_solicitado: 'presente' | 'falta' | 'retardo' | null;
  // Solo para consultar_alumno_lista / navegar_alumno_lista — a qué
  // pestaña de la ficha del alumno se refiere el maestro (ver Pestana
  // en app/dashboard/lista/[alumnoId]/page.tsx), o null si solo pidió
  // ver/abrir al alumno en general (pestaña "resumen" por default).
  pestana_lista: 'resumen' | 'datos' | 'asistencia' | 'incidencias' | 'evaluaciones' | 'evidencias' | 'fichas' | 'historial' | null;
  // Solo para navegar_lista_filtrada — qué subconjunto de la Lista
  // pidió ver el maestro (ver el mismo estado `filtro` que ya existe
  // en app/dashboard/lista/page.tsx). null en cualquier otra intención.
  filtro_lista: 'todos' | 'ninas' | 'ninos' | 'presentes' | 'ausentes' | null;
  // Solo para consultar_asistencia_grupo (ver "Corregir respuestas
  // excesivas del modo voz" — regla 5.1) — qué tan detallada debe ser
  // la respuesta. 'cantidad': solo el número de UNA categoría
  // (categoria_asistencia_grupo). 'nombres': solo la lista de nombres
  // de esa misma categoría. 'resumen': totales de las 4 categorías,
  // sin nombres. 'completo': el reporte de siempre (totales, %,
  // nombres de ausentes y retardos). null en cualquier otra intención.
  nivel_detalle_asistencia_grupo: 'cantidad' | 'nombres' | 'resumen' | 'completo' | null;
  // Solo relevante cuando nivel_detalle_asistencia_grupo es 'cantidad'
  // o 'nombres' — a qué categoría se refiere ("¿cuántos retardos?" →
  // "retardos"). null en 'resumen'/'completo' (cubren las 4 a la vez)
  // o en cualquier otra intención.
  categoria_asistencia_grupo: 'faltas' | 'presentes' | 'retardos' | 'total' | null;
  // Solo para actualizar_perfil_docente — el grado/grupo NUEVO que
  // pidió el maestro, ya resuelto contra el dominio válido real (ver
  // app/onboarding/page.tsx: mismos 6 grados y 5 letras que usa el
  // resto de la aplicación). null en el campo que NO se mencionó —
  // nunca se inventa el que falta.
  grado_solicitado: '1°' | '2°' | '3°' | '4°' | '5°' | '6°' | null;
  grupo_solicitado: 'A' | 'B' | 'C' | 'D' | 'E' | null;
  // Solo para registrar_incidencia — categoría breve (2-4 palabras,
  // ej. "Conducta", "Falta de material") y el detalle de lo ocurrido,
  // tomados de las propias palabras del maestro, nunca inventados. null
  // en cualquier otra intención.
  tipo_incidencia: string | null;
  descripcion_incidencia: string | null;
  // Solo para planeacion_consultar (C-005, Paso 3A) — qué desea
  // consultar sobre sus planeaciones YA GUARDADAS. 'listado_general':
  // todas las del grupo activo, sin filtro. 'por_periodo': un
  // trimestre/periodo específico (periodo_planeacion_consulta).
  // 'por_estado': un estado específico (estado_planeacion_consulta).
  // 'actual': la vigente para hoy. 'ultima': la más reciente por
  // fecha de inicio. 'por_nombre': busca una en particular por nombre
  // o tema (nombre_planeacion_consulta). null en cualquier otra
  // intención.
  // Hito 2: 'por_fechas', 'seleccion' y 'version' solo los produce la
  // detección determinista (clasificacionConsultaPlaneacion), nunca el modelo.
  tipo_consulta_planeacion: 'listado_general' | 'por_periodo' | 'por_estado' | 'actual' | 'ultima' | 'por_nombre' | 'por_fechas' | 'seleccion' | 'version' | null;
  // Hito 2 (solo detección determinista; el modelo no los devuelve):
  // versión pedida, periodo de fechas y número elegido de una lista.
  version_planeacion_consulta?: VersionSolicitada | null;
  rango_planeacion_consulta?: RangoFechas | null;
  seleccion_planeacion_consulta?: number | null;
  // Solo relevante con tipo_consulta_planeacion="por_periodo" — el
  // trimestre/periodo tal cual lo dijo el maestro (ej. "primer
  // trimestre", "trimestre 2"). La resolución exacta contra el
  // periodo_evaluacion_id real la hace el código, nunca este campo.
  periodo_planeacion_consulta: string | null;
  // Solo relevante con tipo_consulta_planeacion="por_estado".
  estado_planeacion_consulta: 'borrador' | 'publicada' | 'archivada' | null;
  // Solo relevante con tipo_consulta_planeacion="por_nombre" — el
  // nombre o tema buscado, tomado del mensaje actual, o (si el
  // mensaje es una referencia vaga de continuación, ej. "ábrela") del
  // nombre de planeación mencionado en el ÚLTIMO turno del asistente
  // en "ÚLTIMOS TURNOS DE LA CONVERSACIÓN". Nunca inventado si no
  // aparece en ninguno de los dos.
  nombre_planeacion_consulta: string | null;
  // Solo para planeacion_generar (C-005, Paso 3B) — datos de tiempo
  // mencionados EXPLÍCITAMENTE por el maestro para generar el
  // borrador. Nunca se inventa el que no se mencionó; la resolución
  // real (día efectivo siguiente, exclusión de fines de semana/días
  // inhábiles/vacaciones/suspensiones) la hace calcularFechasPlaneacion
  // (lib/planeacion/calculoFechasHabiles.ts), nunca este clasificador.
  tema_planeacion: string | null;
  fecha_inicio_planeacion: string | null; // YYYY-MM-DD, solo si dio fecha exacta
  fecha_fin_planeacion: string | null; // YYYY-MM-DD, solo si dio fecha exacta
  duracion_dias_planeacion: number | null; // días efectivos, solo si lo dijo así
  duracion_semanas_planeacion: number | null; // solo si dijo "semanas"
  // Referencia relativa no resoluble por el clasificador (ej. "después
  // de vacaciones", "la próxima semana") — se guarda tal cual el texto,
  // nunca se convierte aquí en una fecha.
  momento_relativo_planeacion: string | null;
  // Solo para planeacion_generar (C-005, Paso 3C) — cuál de los tres
  // sub-casos es este mensaje. 'aprobar' SOLO cuando el turno
  // inmediato anterior del asistente presentó un borrador completo y
  // cerró con la pregunta de aprobación, Y el mensaje actual responde
  // afirmativamente a ESA pregunta de forma inequívoca — nunca lo
  // pongas "por si acaso". El guardado real lo decide el código a
  // partir de este campo, nunca el modelo grande — un falso 'aprobar'
  // dispararía una escritura real no pedida.
  accion_planeacion_generar: 'crear' | 'ajustar' | 'aprobar' | null;
  datos_faltantes: string[];
  nivel_confianza: number;
  requiere_confirmacion: boolean;
  motivo_confirmacion: string | null;
  // Ver "Consultar información oficial vigente de la SEP" — regla 18.
  // true SOLO cuando el mensaje pregunta por algo oficial que puede
  // cambiar con el tiempo (calendario escolar, ciclo escolar, planes y
  // programas, lineamientos, trámites, acuerdos SEP/DOF) y cuya
  // respuesta NO está ya en DATOS DEL MAESTRO ni en la memoria general
  // del modelo con certeza. Cuando es true, route.ts agrega la
  // herramienta nativa de búsqueda oficial (restringida a dominios
  // .gob.mx) SOLO para este turno — nunca por default. false para
  // cualquier consulta de datos internos del grupo (asistencias,
  // alumnos, documentos ya guardados) o conversación casual.
  requiere_consulta_oficial: boolean;
  // Qué quiere hacer el docente con los datos (independiente de
  // intencion_principal, que decide QUÉ datos consultar): 'dato' = verlos
  // (la herramienta responde sola, sin el modelo grande); 'orientacion',
  // 'actividad' o 'prioridad' = la misma llamada conversacional recibe los
  // datos confirmados y razona sobre ellos. Fail-closed: ausente = 'dato'.
  proposito_respuesta?: PropositoRespuesta;
  // El mensaje continúa lo que el asistente acaba de decir sobre datos
  // («con esos resultados», «¿por qué?», «dímelo», «¿cuál me sugieres?»).
  // Solo señala continuidad: los datos los reconstruye el servidor desde la
  // procedencia del mensaje anterior (fuentesConfirmadas), nunca de aquí.
  referencia_turno_anterior?: boolean;
  // Regla 26 (consulta normativa fundamentada, 3B-3b): el mensaje pregunta
  // por el contenido, efectos, requisitos, beneficios, población, vigencia
  // o aplicabilidad de una publicación oficial CONCRETA (de la memoria
  // normativa o una novedad ya mostrada en la conversación). La evidencia la
  // recupera el servidor; aquí solo se señala y se describe la referencia.
  consulta_normativa?: boolean;
  referencia_normativa?: { tipo: 'ordinal'; n: number } | { tipo: 'anafora' } | { tipo: 'nombre'; texto: string } | null;
  // Regla 24: formato de archivo en que el docente pidió recibir el
  // documento activo (entregar_documento_activo) o el resultado de su
  // edición (editar_documento_activo). null = sin formato nombrado.
  formato_documento_activo?: FormatoDocumentoActivo | null;
  // Regla 32: TODOS los formatos pedidos para el mismo resultado («en Word y
  // PDF»), en el orden en que los pidió; el primero es formato_documento_activo.
  // Un mismo contenido y una misma versión: nunca dos textos ni dos versiones.
  formatos_documento?: FormatoDocumentoActivo[];
  // Regla 34: respuesta ANTERIOR del asistente que el docente pide recibir
  // como archivo tal como está o modificar (sin documento activo): su número en
  // «RESPUESTAS ANTERIORES» (1 = la más reciente) o 'ambigua' si no se puede
  // saber cuál. El servidor recupera su texto canónico; nunca lo escribe el modelo.
  respuesta_previa?: number | 'ambigua' | null;
  // INTERNO (no es del contrato de salida): la conciliación no encontró el
  // contenido existente que Nivel0 decidió modificar o entregar (sin documento
  // activo ni respuesta anterior válida). La ruta pide aclarar; nunca lo crea de nuevo.
  referente_no_resuelto?: 'modifica' | 'entrega' | null;
  // Regla 32: OTRAS solicitudes compatibles del mismo mensaje, además de la
  // principal (consultas, una elaboración basada en datos, una modificación de
  // datos…), cada una con su intención y sus campos (mismos nombres que esta
  // clasificación). El servidor las coordina con las capacidades existentes
  // (lib/asistente/solicitudCompuesta.ts); nunca amplía permisos: una
  // modificación de datos adicional no se ejecuta sin su propia confirmación.
  solicitudes_adicionales?: SolicitudAdicional[];
  // Regla 32: con solicitudes adicionales, las palabras del docente que
  // corresponden SOLO a la principal (cada herramienta lee su periodo y sus
  // datos de su propia parte, nunca de las demás). null sin adicionales.
  descripcion_principal?: string | null;
  // Regla 32: solicitudes del mensaje que exceden el máximo de adicionales
  // (solo una etiqueta breve de cada una, para decirle al docente qué quedó
  // pendiente). Nunca se ejecutan.
  solicitudes_excedentes?: string[];
  // true si hubo MÁS excedentes de los que caben en solicitudes_excedentes:
  // nunca se afirma que se enumeraron todas.
  mas_excedentes?: boolean;
  // Regla 33: al MODIFICAR una planeación, true solo si cambia su propósito
  // pedagógico (tema, aprendizajes buscados); false si solo cambian
  // actividades, materiales, estrategias, sesiones, fechas o redacción. Solo
  // entonces se admite una nueva selección curricular.
  cambia_proposito?: boolean;
  // Regla 24: relación EXPLÍCITA de la solicitud con el documento activo
  // (nuevo, modifica, entrega, consulta o sin_relacion). Gobierna las intenciones
  // editar/entregar_documento_activo (ver conciliarDocumentoActivo); null sin
  // documento activo.
  relacion_documento_activo?: RelacionDocumentoActivo | null;
  // Qué pide el docente sobre FUENTES (puede ser más de una; [] si no habla de
  // fuentes). Ausente solo en clasificaciones que no vienen de Nivel0.
  intencion_fuentes?: IntencionFuente[];
  // Regla 28: el docente pide RECIBIR un documento o material para usar (no una
  // explicación, una respuesta ni un acompañamiento). Es la INTENCIÓN; no
  // autoriza ninguna escritura: el resultado documental lo declara el servidor
  // después de validar lo que efectivamente se produjo. Opcional (omitido = no).
  solicita_documento?: boolean;
  // Regla 29: el OBJETO de la operación es una versión anterior del documento
  // activo («anterior», «primera») u otro documento anterior de la
  // conversación («otro_documento»), no el vigente. Una restricción («sin
  // modificar el original») nunca es un objeto. Opcional (omitido = el vigente).
  version_objetivo?: VersionObjetivo | null;
  // Regla 29: con "consulta" y "version_objetivo", true si SOLO pide ver o
  // mostrar esa versión; omitido si pide explicarla, analizarla o compararla.
  mostrar_version?: boolean;
  // Regla 30: documento DISTINTO del activo al que se refiere el docente,
  // descrito como lo dijo (tipo, nombre, orden). El servidor lo identifica
  // en la conversación y en los documentos guardados; nunca lo inventa.
  documento_referido?: DocumentoReferido | null;
  // Regla 31: respuesta del docente a una pregunta del asistente con opciones
  // numeradas (aclaración): elige una opción, duda (aún no decide) o cancela;
  // null si el mensaje no responde a esa pregunta (otra solicitud u otro tema).
  respuesta_aclaracion?: RespuestaAclaracion | null;
  // Regla 24 (ALCANCE): con relación "modifica", QUÉ unidades del documento
  // cambian, con los identificadores del mapa (nunca posiciones ni texto).
  // null = no informado; { cambios: [] } = no se pudo señalar con certeza.
  alcance_edicion?: AlcanceEdicion | null;
  // Regla 27: características educativas del contenido que se va a generar
  // o modificar y su riesgo de error (para elegir después el verificador y
  // sus controles, sin otra llamada). null si el turno no genera contenido.
  perfil_contenido?: PerfilContenido | null;
  // Hito 4d-2 — solo para ficha_descriptiva y reportes de evaluación: el
  // periodo tal como lo dijo el docente ("primer trimestre"); la
  // resolución exacta contra los periodos reales la hace el código. Y si
  // pidió EXPRESAMENTE el documento aunque haya poca información.
  periodo_documento_academico?: string | null;
  con_informacion_disponible?: boolean;
  // Hito 4d-3 — solo para ajustar_documento_academico: la instrucción tal
  // como la dijo el docente, las preferencias de redacción reutilizables que
  // expresa (brevedad, registro, destinatario) y, si nombra explícitamente
  // el documento, cuál. El documento real lo resuelve el código con el
  // referente persistido de la conversación.
  instruccion_ajuste?: string | null;
  preferencias_redaccion?: { extension?: 'breve' | 'amplia' | null; registro?: 'formal' | 'sencillo' | null; destinatario?: 'familias' | 'direccion' | 'docentes' | null } | null;
  documento_objetivo?: 'ficha_descriptiva' | 'reporte_evaluacion_alumno' | 'reporte_evaluacion_grupo' | null;
  // Operación de edición estructurada (el código la valida; no depende del texto saneado).
  operacion_ajuste?: 'agregar' | 'sustituir' | 'ampliar' | 'eliminar' | 'resumir' | 'reformular' | null;
  seccion_ajuste?: 'sintesis' | 'fortalezas' | 'areas_oportunidad' | 'recomendaciones' | 'por_campo' | 'estrategias_reforzamiento' | null;
  cantidad_ajuste?: number | null;
  // Solo la pone el código (nunca el modelo): la clasificación NO se obtuvo
  // por un fallo técnico (respuesta cortada, JSON inválido o sin la forma
  // mínima, tiempo agotado). Distingue este respaldo de una intención
  // conversacion_general válida. Quien llama no debe generar documentos,
  // valoraciones ni acciones con una clasificación así.
  // categoria: la del error del proveedor (solo en error_llamada).
  fallo_tecnico?: { motivo: 'json_invalido' | 'forma_invalida' | 'sin_texto' | 'error_llamada'; stop_reason: string | null; longitud: number; tokens_salida: number | null; categoria?: CategoriaErrorIA };
};

export type IntencionNivel0 = ClasificacionNivel0['intencion_principal'];
// Solicitud adicional del mismo mensaje (regla 32): su intención, si depende
// del resultado de la principal, cómo la dijo el docente (para informarle si no
// se realiza) y los campos propios de esa intención (los demás, del contrato).
export type SolicitudAdicional = {
  intencion: IntencionNivel0;
  depende_de_principal: boolean;
  descripcion: string;
  campos: Partial<ClasificacionNivel0>;
};
// Acotado para que la respuesta compuesta más larga quepa con margen en MAX_TOKENS_NIVEL0.
export const MAX_SOLICITUDES_ADICIONALES = 3;
export const MAX_DESCRIPCION_SOLICITUD = 80;
export const MAX_SOLICITUDES_EXCEDENTES = 3;
export const MAX_ETIQUETA_EXCEDENTE = 40;
// Marca de que hubo más excedentes de los enumerados (el servidor lo dice así).
export const EXCEDENTES_NO_ENUMERADOS = 'y otras más';

export const PROPOSITOS_RESPUESTA = ['dato', 'orientacion', 'actividad', 'prioridad'] as const;
export const FORMATOS_DOCUMENTO_ACTIVO = ['word', 'pdf', 'powerpoint', 'excel'] as const;
// Regla 34: respuestas anteriores que se ofrecen como referente (las más recientes).
export const MAX_RESPUESTAS_REFERENTE = 3;
export type FormatoDocumentoActivo = (typeof FORMATOS_DOCUMENTO_ACTIVO)[number];
// consulta: consultar, explicar, desglosar o acompañar ESTE documento sin
// cambiarlo (su contenido y su destino académico son el contexto del turno);
// deriva: un material NUEVO hecho a partir de ESTE documento (hereda su
// destino académico; el documento no cambia); nuevo: un material propio e
// independiente; sin_relacion: una conversación ajena al documento.
export const TIPOS_DOCUMENTO_REFERIDO = ['planeacion', 'examen', 'citatorio', 'oficio', 'rubrica', 'resumen', 'carta', 'circular', 'informe', 'presentacion', 'aviso', 'actividad', 'ficha', 'reporte'] as const;
// origen (regla 30): a qué se refiere el docente cuando la planeación nombrada
// puede ser también el documento activo: su versión GUARDADA (en Planeación,
// aprobada) o el BORRADOR que tiene delante; ausente si no lo distingue.
export const ORIGENES_DOCUMENTO_REFERIDO = ['guardada', 'borrador'] as const;
export type OrigenDocumentoReferido = (typeof ORIGENES_DOCUMENTO_REFERIDO)[number];
export type DocumentoReferido = { tipo: (typeof TIPOS_DOCUMENTO_REFERIDO)[number] | null; nombre: string | null; ordinal: number | null; origen?: OrigenDocumentoReferido };
// restaura: volver vigente una versión u otro documento anterior SIN
// reescribirlo (con version_objetivo).
export const RELACIONES_DOCUMENTO_ACTIVO = ['nuevo', 'deriva', 'modifica', 'entrega', 'consulta', 'restaura', 'sin_relacion'] as const;
export const INTENCIONES_FUENTES = ['conservar', 'agregar', 'verificar', 'buscar'] as const;
export type IntencionFuente = (typeof INTENCIONES_FUENTES)[number];
export type RelacionDocumentoActivo = (typeof RELACIONES_DOCUMENTO_ACTIVO)[number];
export const VERSIONES_OBJETIVO = ['anterior', 'primera', 'otro_documento'] as const;
export type VersionObjetivo = (typeof VERSIONES_OBJETIVO)[number];
// Catálogo extensible: agregar un tipo aquí, en la regla 27 y, si cambia la
// selección, en lib/verificacion/seleccion.ts.
export const TIPOS_CONTENIDO = ['factual', 'conceptual', 'tecnico_cientifico', 'evaluacion_con_claves', 'operaciones_verificables', 'creativo_bajo_riesgo'] as const;
export type TipoContenido = (typeof TIPOS_CONTENIDO)[number];
export const RIESGOS_CONTENIDO = ['bajo', 'medio', 'alto'] as const;
export type PerfilContenido = { tipos: TipoContenido[]; riesgo: (typeof RIESGOS_CONTENIDO)[number] };
export type PropositoRespuesta = (typeof PROPOSITOS_RESPUESTA)[number];

const FALLBACK: ClasificacionNivel0 = {
  intencion_principal: 'conversacion_general',
  nivel_ejecucion: 3,
  requiere_ia: true,
  requiere_contexto_memoria: false,
  entidades_resueltas: {
    alumno_id: null,
    alumno_nombre_detectado: null,
    alumno_ambiguo: false,
    opciones_alumno_ambiguo: [],
  },
  estado_asistencia_solicitado: null,
  pestana_lista: null,
  filtro_lista: null,
  nivel_detalle_asistencia_grupo: null,
  categoria_asistencia_grupo: null,
  grado_solicitado: null,
  grupo_solicitado: null,
  tipo_incidencia: null,
  descripcion_incidencia: null,
  tipo_consulta_planeacion: null,
  periodo_planeacion_consulta: null,
  estado_planeacion_consulta: null,
  nombre_planeacion_consulta: null,
  tema_planeacion: null,
  fecha_inicio_planeacion: null,
  fecha_fin_planeacion: null,
  duracion_dias_planeacion: null,
  duracion_semanas_planeacion: null,
  momento_relativo_planeacion: null,
  accion_planeacion_generar: null,
  datos_faltantes: [],
  nivel_confianza: 0,
  requiere_confirmacion: false,
  motivo_confirmacion: null,
  requiere_consulta_oficial: false,
  proposito_respuesta: 'dato',
  referencia_turno_anterior: false,
  consulta_normativa: false,
  referencia_normativa: null,
  formato_documento_activo: null,
  formatos_documento: [],
  respuesta_previa: null,
  solicitudes_adicionales: [],
  descripcion_principal: null,
  solicitudes_excedentes: [],
  mas_excedentes: false,
  cambia_proposito: false,
  relacion_documento_activo: null,
  solicita_documento: false,
  version_objetivo: null,
  mostrar_version: false,
  documento_referido: null,
  respuesta_aclaracion: null,
  alcance_edicion: null,
  perfil_contenido: null,
  periodo_documento_academico: null,
  con_informacion_disponible: false,
  instruccion_ajuste: null,
  preferencias_redaccion: null,
  documento_objetivo: null,
  operacion_ajuste: null,
  seccion_ajuste: null,
  cantidad_ajuste: null,
};

// Orden inequívoca de aprobar la planeación ya reconocida de forma
// determinista (ver detectarAprobarPlaneacion) — no se pregunta al
// modelo: la regla 4 solo marca 'aprobar' si el turno INMEDIATO
// anterior es el borrador, y tras un error de guardado o una aclaración
// podría clasificarlo como 'ajustar' y redactar otra planeación.
// aprobarBorradorPlaneacion vuelve a validar todo de forma determinista.
// Consulta inequívoca de planeaciones guardadas (Hito 2), reconocida de
// forma determinista (detectarConsultaPlaneacion): sin llamada al modelo.
// Continuación determinista de una operación de edición PENDIENTE (la
// aclaración guardada por el servidor y una selección inequívoca del docente):
// la operación, el alcance y las restricciones son los guardados; la selección
// solo fija el objetivo. Sin llamada a Nivel0.
// formatos: todos los guardados con la operación pendiente (el primero es «formato»).
export function clasificacionEdicionPendiente(alcance: AlcanceEdicion, formato: ClasificacionNivel0['formato_documento_activo'] = null, formatos: FormatoDocumentoActivo[] = []): ClasificacionNivel0 {
  return { ...FALLBACK, intencion_principal: 'editar_documento_activo', nivel_ejecucion: 4, requiere_ia: true, requiere_contexto_memoria: true, nivel_confianza: 1, relacion_documento_activo: 'modifica', alcance_edicion: alcance, formato_documento_activo: formato, formatos_documento: formato ? formatosDelResultado({ formato_documento_activo: formato, formatos_documento: formatos }) : [] };
}
export function clasificacionConsultaPlaneacion(c: ConsultaPlaneacion): ClasificacionNivel0 {
  const tipo = c.tipo === 'listado' ? 'listado_general' : c.tipo
  return {
    ...FALLBACK,
    intencion_principal: 'planeacion_consultar',
    nivel_ejecucion: 1,
    requiere_ia: false,
    nivel_confianza: 1,
    tipo_consulta_planeacion: tipo,
    nombre_planeacion_consulta: c.tipo === 'por_nombre' ? c.nombre : null,
    version_planeacion_consulta: c.tipo === 'por_nombre' || c.tipo === 'version' ? c.version : null,
    rango_planeacion_consulta: c.tipo === 'por_fechas' ? c.rango : null,
    seleccion_planeacion_consulta: c.tipo === 'seleccion' ? c.indice : null,
  };
}

// Ajuste de una planeación GUARDADA ya resuelto de forma determinista
// (resolverModificacionGuardada): sin clasificador; la única llamada de IA
// es la generación del borrador ajustado.
// Respuesta a una aclaración de cantidad resuelta de forma determinista
// (forma fija de la aclaración + respuesta que solo indica la cantidad):
// sin clasificador. El documento sale de la aclaración; la operación, de
// continuacionDeAclaracion (ver resolverAjusteAcademico).
// Consulta canónica inequívoca (lib/chat/consultaCanonica.ts), sin llamada
// al modelo: la responde la herramienta de módulo de siempre con datos
// reales. Total de alumnos = categoría «total» de la asistencia del grupo.
export function clasificacionConsultaCanonica(c: ConsultaCanonica): ClasificacionNivel0 {
  const base: ClasificacionNivel0 = { ...FALLBACK, nivel_ejecucion: 1, requiere_ia: false, nivel_confianza: 1, proposito_respuesta: 'dato' };
  if (c.tipo === 'total_alumnos') return { ...base, intencion_principal: 'consultar_asistencia_grupo', nivel_detalle_asistencia_grupo: 'cantidad', categoria_asistencia_grupo: 'total' };
  if (c.tipo === 'asistencia_grupo') return { ...base, intencion_principal: 'consultar_asistencia_grupo', nivel_detalle_asistencia_grupo: c.consulta.nivel, categoria_asistencia_grupo: c.consulta.categoria };
  return {
    ...base,
    intencion_principal: c.tipo === 'asistencia_alumno' ? 'consultar_asistencia' : 'consultar_incidencias_alumno',
    entidades_resueltas: { alumno_id: c.alumnoId, alumno_nombre_detectado: c.nombre, alumno_ambiguo: false, opciones_alumno_ambiguo: [] },
  };
}

export function clasificacionContinuacionAcademica(d: { documentoObjetivo: 'ficha_descriptiva' | 'reporte_evaluacion_alumno' | 'reporte_evaluacion_grupo'; alumnoId: string | null; alumnoNombre: string | null; periodo: string }): ClasificacionNivel0 {
  return {
    ...FALLBACK, intencion_principal: 'ajustar_documento_academico', nivel_ejecucion: 4, requiere_ia: true, requiere_contexto_memoria: true, datos_faltantes: [], nivel_confianza: 1,
    entidades_resueltas: { alumno_id: d.alumnoId, alumno_nombre_detectado: d.alumnoNombre, alumno_ambiguo: false, opciones_alumno_ambiguo: [] },
    documento_objetivo: d.documentoObjetivo, periodo_documento_academico: d.periodo,
  };
}

// Cuando el servidor ADAPTA la clasificación de Nivel0 del turno para ejecutar
// el ajuste (planeación nombrada, identidad o linaje del documento activo), se
// conservan las intenciones del docente que Nivel0 interpretó y que siguen
// valiendo en el ajuste: qué pide sobre fuentes, la consulta oficial, el perfil
// del contenido y si pide un documento. El enrutamiento (intención, nivel,
// relación, documento referido, versión, alcance, formato, consulta normativa)
// lo recalcula el servidor. Sin Nivel0 (resolución determinista previa o falla
// técnica) no hay intención que conservar: intencion_fuentes queda ausente y
// rige la regla de respaldo de siempre (pideFuentesNuevas).
export function clasificacionAjustePlaneacion(nivel0?: ClasificacionNivel0): ClasificacionNivel0 {
  const ajuste: ClasificacionNivel0 = { ...FALLBACK, intencion_principal: 'planeacion_generar', nivel_ejecucion: 4, requiere_ia: true, requiere_contexto_memoria: true, accion_planeacion_generar: 'ajustar', datos_faltantes: [], nivel_confianza: 1 };
  if (!nivel0 || nivel0.fallo_tecnico) return ajuste;
  // Las demás solicitudes del mismo mensaje (regla 32) se conservan: el ajuste es solo la principal.
  return { ...ajuste, intencion_fuentes: nivel0.intencion_fuentes, requiere_consulta_oficial: nivel0.requiere_consulta_oficial === true, perfil_contenido: nivel0.perfil_contenido ?? null, solicita_documento: nivel0.solicita_documento === true, solicitudes_adicionales: nivel0.solicitudes_adicionales ?? [], descripcion_principal: nivel0.descripcion_principal ?? null, solicitudes_excedentes: nivel0.solicitudes_excedentes ?? [], cambia_proposito: nivel0.cambia_proposito === true };
}

// Pregunta sobre la planeación guardada abierta (decidirEdicionGuardada →
// 'consulta' sin consulta de planeaciones ni del documento actual): una
// conversación sobre su texto canónico, sin clasificador; la única llamada
// de IA es la respuesta.
export function clasificacionPreguntaPlaneacion(): ClasificacionNivel0 {
  return { ...FALLBACK, intencion_principal: 'conversacion_general', nivel_ejecucion: 3, requiere_ia: true, requiere_contexto_memoria: true, datos_faltantes: [], nivel_confianza: 1 };
}

export function clasificacionAprobarPlaneacion(): ClasificacionNivel0 {
  return { ...FALLBACK, intencion_principal: 'planeacion_generar', nivel_ejecucion: 1, requiere_ia: false, accion_planeacion_generar: 'aprobar', nivel_confianza: 1 };
}

// Últimos turnos reales de la conversación — solo se usan para resolver
// una confirmación de seguimiento breve ("sí", "correcto") cuando el
// turno anterior del asistente preguntó "¿Te refieres a...?" antes de
// marcar la asistencia de un alumno (ver regla 13). Sin esto, el
// Clasificador de Nivel 0 es estrictamente sin memoria — no hace falta
// mandarle la conversación completa, solo lo último.
type TurnoReciente = { role: 'user' | 'assistant'; content: string };

// Instrucciones fijas de Nivel0 (formato, salida compacta y reglas):
// iguales para todos los docentes y sin ningún dato de la sesión. Van
// primero y como bloque cacheable (prompt caching) — ver construirSistema.
const INSTRUCCIONES_NIVEL0 = `Eres el Clasificador de Nivel 0 de Docente IA. Analiza el mensaje del
docente y responde EXCLUSIVAMENTE con un objeto JSON, sin texto antes,
después, sin explicaciones, sin marcadores de código.

Formato exacto de salida:
{
  "intencion_principal": "consultar_asistencia" | "registrar_asistencia" | "marcar_asistencia_individual" | "consultar_asistencia_grupo" | "consultar_apoyo" | "consultar_documentos" | "consultar_calendario" | "ficha_descriptiva" | "reporte_evaluacion_alumno" | "reporte_evaluacion_grupo" | "ajustar_documento_academico" | "planeacion_generar" | "planeacion_consultar" | "consultar_alumno_lista" | "navegar_alumno_lista" | "consultar_incidencias_alumno" | "navegar_lista_filtrada" | "actualizar_perfil_docente" | "registrar_incidencia" | "consultar_resultados_alumno" | "consultar_resultados_grupo" | "conversacion_general" | "editar_documento_activo" | "entregar_documento_activo" | "intencion_no_reconocida",
  "nivel_ejecucion": 1 | 2 | 3 | 4,
  "requiere_ia": boolean,
  "requiere_contexto_memoria": boolean,
  "entidades_resueltas": {
    "alumno_id": string | null,
    "alumno_nombre_detectado": string | null,
    "alumno_ambiguo": boolean,
    "opciones_alumno_ambiguo": string[]
  },
  "estado_asistencia_solicitado": "presente" | "falta" | "retardo" | null,
  "pestana_lista": "resumen" | "datos" | "asistencia" | "incidencias" | "evaluaciones" | "evidencias" | "fichas" | "historial" | null,
  "filtro_lista": "todos" | "ninas" | "ninos" | "presentes" | "ausentes" | null,
  "nivel_detalle_asistencia_grupo": "cantidad" | "nombres" | "resumen" | "completo" | null,
  "categoria_asistencia_grupo": "faltas" | "presentes" | "retardos" | "total" | null,
  "grado_solicitado": "1°" | "2°" | "3°" | "4°" | "5°" | "6°" | null,
  "grupo_solicitado": "A" | "B" | "C" | "D" | "E" | null,
  "tipo_incidencia": string | null,
  "descripcion_incidencia": string | null,
  "tipo_consulta_planeacion": "listado_general" | "por_periodo" | "por_estado" | "actual" | "ultima" | "por_nombre" | null,
  "periodo_planeacion_consulta": string | null,
  "estado_planeacion_consulta": "borrador" | "publicada" | "archivada" | null,
  "nombre_planeacion_consulta": string | null,
  "tema_planeacion": string | null,
  "fecha_inicio_planeacion": string | null,
  "fecha_fin_planeacion": string | null,
  "duracion_dias_planeacion": number | null,
  "duracion_semanas_planeacion": number | null,
  "momento_relativo_planeacion": string | null,
  "accion_planeacion_generar": "crear" | "ajustar" | "aprobar" | null,
  "datos_faltantes": string[],
  "nivel_confianza": number entre 0 y 1,
  "requiere_confirmacion": boolean,
  "motivo_confirmacion": string | null,
  "requiere_consulta_oficial": boolean,
  "intencion_fuentes": ("conservar" | "agregar" | "verificar" | "buscar")[],
  "proposito_respuesta": "dato" | "orientacion" | "actividad" | "prioridad",
  "referencia_turno_anterior": boolean,
  "consulta_normativa": boolean,
  "referencia_normativa": {"tipo": "ordinal", "n": number} | {"tipo": "anafora"} | {"tipo": "nombre", "texto": string} | null,
  "formato_documento_activo": "word" | "pdf" | "powerpoint" | "excel" | null,
  "formatos_documento": ("word" | "pdf" | "powerpoint" | "excel")[],
  "respuesta_previa": number | "ambigua" | null,
  "descripcion_principal": string | null,
  "solicitudes_excedentes": string[],
  "mas_excedentes": boolean,
  "cambia_proposito": boolean,
  "solicitudes_adicionales": [{ "intencion": (cualquier valor de intencion_principal), "depende_de_principal": boolean, "descripcion": string, ...los campos de ESA intención con los mismos nombres de arriba }],
  "relacion_documento_activo": "nuevo" | "deriva" | "modifica" | "entrega" | "consulta" | "restaura" | "sin_relacion" | null,
  "solicita_documento": boolean,
  "version_objetivo": "anterior" | "primera" | "otro_documento" | null,
  "mostrar_version": boolean,
  "documento_referido": { "tipo": "planeacion" | "examen" | "citatorio" | "oficio" | "rubrica" | "resumen" | "carta" | "circular" | "informe" | "presentacion" | "aviso" | "actividad" | "ficha" | "reporte" | null, "nombre": string | null, "ordinal": number | null, "origen": "guardada" | "borrador" | null } | null,
  "respuesta_aclaracion": "elige" | "duda" | "cancela" | null,
  "alcance_edicion": { "referencia_version_anterior": boolean, "cambios": { "operacion": "sustituir" | "reformular" | "ampliar" | "resumir" | "corregir" | "eliminar" | "mover" | "agregar" | "actualizar", "objetivo": string[], "aspecto": "enunciado" | "opciones" | "clave" | "explicacion" | null, "aspectos": ("enunciado" | "opciones" | "clave" | "explicacion")[] | null, "opciones_protegidas": string[] | null, "opcion": string | null, "valor_anterior": string | null, "valor_nuevo": string | null, "destino": { "antesDe": string } | { "despuesDe": string } | null, "cantidad": number | null, "total": number | null, "referencia": { "numero": number | null, "seccion": string | null, "elemento": "pregunta" | "ejercicio" | "paso" | "opcion" | "respuesta" | "explicacion" | null } | null }[] } | null,
  "perfil_contenido": { "tipos": ("factual" | "conceptual" | "tecnico_cientifico" | "evaluacion_con_claves" | "operaciones_verificables" | "creativo_bajo_riesgo")[], "riesgo": "bajo" | "medio" | "alto" } | null,
  "periodo_documento_academico": string | null,
  "con_informacion_disponible": boolean,
  "instruccion_ajuste": string | null,
  "preferencias_redaccion": { "extension": "breve" | "amplia" | null, "registro": "formal" | "sencillo" | null, "destinatario": "familias" | "direccion" | "docentes" | null } | null,
  "documento_objetivo": "ficha_descriptiva" | "reporte_evaluacion_alumno" | "reporte_evaluacion_grupo" | null,
  "operacion_ajuste": "agregar" | "sustituir" | "ampliar" | "eliminar" | "resumir" | "reformular" | null,
  "seccion_ajuste": "sintesis" | "fortalezas" | "areas_oportunidad" | "recomendaciones" | "por_campo" | "estrategias_reforzamiento" | null,
  "cantidad_ajuste": number | null
}

SALIDA COMPACTA (obligatorio): incluye SIEMPRE "intencion_principal", "nivel_ejecucion", "requiere_ia" y "requiere_contexto_memoria". Todos los demás campos inclúyelos SOLO si tienen un valor que aplique a este mensaje: OMITE (no escribas) cualquier campo cuyo valor sería null, false, [] o, en "entidades_resueltas" y "preferencias_redaccion", un objeto sin ningún valor aplicable. Omitir un campo significa exactamente lo mismo que darle null/false/[]; el código lo completa. "proposito_respuesta" se omite cuando es "dato". Si el contexto incluye «DOCUMENTO ACTIVO», "relacion_documento_activo" es obligatorio (nunca lo omitas); sin documento activo, omítelo. Con relación "modifica", "alcance_edicion" también es obligatorio. Ej.: "¿Qué grupo tengo?" → {"intencion_principal": "conversacion_general", "nivel_ejecucion": 3, "requiere_ia": true, "requiere_contexto_memoria": true}.

REGLAS:
1. Si el mensaje pregunta por faltas/asistencia/retardos de un alumno específico, en cualquier periodo (el sistema lee el periodo del mensaje) → intencion_principal="consultar_asistencia", nivel_ejecucion=1, requiere_ia=false, requiere_contexto_memoria=false.
2. Si el mensaje pide tomar/pasar/registrar la asistencia del día para TODO el grupo, sin mencionar a un alumno en particular → intencion_principal="registrar_asistencia", nivel_ejecucion=1, requiere_ia=false, requiere_contexto_memoria=false, entidades_resueltas.alumno_id=null, datos_faltantes=[]. Todas estas frases (y variantes equivalentes) significan exactamente lo mismo: "pasa lista", "toma asistencia", "vamos a pasar lista", "haz la lista", "registra asistencia", "ya pasaste lista hoy", "marca asistencia" — SIEMPRE que no nombren a un alumno específico.
2.1. Si el mensaje pide marcar/registrar/poner falta, retardo o presente a UN alumno mencionado por nombre → intencion_principal="marcar_asistencia_individual", nivel_ejecucion=1, requiere_ia=false, requiere_contexto_memoria=false. Ejemplos: "ponle falta a [nombre]", "[nombre] no vino, márcalo", "[nombre] llegó tarde", "registra la falta de [nombre]", "[nombre] faltó hoy", "márcala presente". Esto es DISTINTO de 2 (que nunca menciona un alumno específico) y de 1 (que es una PREGUNTA, no una instrucción de cambiar algo). estado_asistencia_solicitado: "falta" si no vino/faltó/no asistió/está ausente; "retardo" si llegó tarde/con retardo; "presente" si sí vino/asistió/está presente. Si no puedes determinar el estado con claridad, agrega "estado_asistencia" a datos_faltantes.
3. DOCUMENTOS ACADÉMICOS (se entregan como archivo Word/PDF):
   - Si pide una ficha descriptiva de un alumno sin pedir modificar su redacción ("Hazme la ficha descriptiva de [alumno]", "Hazme una nueva ficha descriptiva de [alumno]", "Actualiza la ficha de [alumno] con las evidencias nuevas", o la de OTRO alumno) → intencion_principal="ficha_descriptiva", nivel_ejecucion=4, requiere_ia=true, requiere_contexto_memoria=true.
   - Si pide GENERAR/ELABORAR/PREPARAR/DAR el reporte (o informe) de evaluación de UN alumno → intencion_principal="reporte_evaluacion_alumno", nivel_ejecucion=4, requiere_ia=true, requiere_contexto_memoria=true.
   - Si pide el reporte (o informe) de evaluación del GRUPO → intencion_principal="reporte_evaluacion_grupo", nivel_ejecucion=4, requiere_ia=true, requiere_contexto_memoria=true. No requiere alumno.
   - En los tres: periodo_documento_academico = el periodo/trimestre tal como lo dijo (ej. "primer trimestre"), o null si no lo dijo. con_informacion_disponible=true SOLO si pidió expresamente el documento aunque haya poca información ("aunque no haya mucho", "con lo que haya"); si no, false.
   - Para ficha_descriptiva y reporte_evaluacion_alumno: si se refiere al alumno sin nombrarlo ("su ficha", "este alumno"), deja alumno_id=null y NO agregues "alumno" a datos_faltantes (el código usa el alumno abierto en pantalla o pregunta).
   - DISTINGUE: preguntar "¿cómo va?" o por resultados/niveles → regla 21 (consulta); pedir el documento, ficha o reporte → esta regla.
   - AJUSTE: si pide MODIFICAR la redacción de una ficha descriptiva o un reporte de evaluación que ya existe — el que el asistente acaba de entregar en ÚLTIMOS TURNOS, o el mismo documento del mismo alumno o grupo nombrado claramente — con una instrucción explícita de modificación ("reformula", "reescribe", "resume", "hazla más breve", "amplía las recomendaciones", "agrega estrategias de reforzamiento", "quita", "elimina", "cambia", "sustituye", "con lenguaje sencillo para los padres", "más formal") → intencion_principal="ajustar_documento_academico", nivel_ejecucion=4, requiere_ia=true, requiere_contexto_memoria=true. instruccion_ajuste = la indicación tal cual. preferencias_redaccion SOLO con lo que exprese de forma reutilizable PARA TODO EL DOCUMENTO: extension ("breve" si pide el documento más breve/corto/resumido, "amplia" si pide todo el documento más amplio/detallado), registro ("formal" o "sencillo"), destinatario ("familias" si es para padres/madres/familias, "direccion", "docentes"); null en lo que no diga. Una indicación sobre UNA sección es operacion_ajuste, no preferencia: "Amplía las fortalezas" → ampliar, fortalezas, preferencias_redaccion null; "Haz toda la ficha más amplia" → extension "amplia", seccion_ajuste null; "Amplía las fortalezas y haz toda la ficha más formal" → ampliar, fortalezas, preferencias_redaccion {registro: "formal"} (sin extension). documento_objetivo solo si nombra el documento ("el reporte del grupo"); si no, null. periodo_documento_academico = el periodo que mencione ("la del primer trimestre"), o null. Si el asistente acaba de preguntar CUÁNTOS elementos agregar, quitar o cambiar ("Puedo agregar hasta …") y el docente responde con un número ("tres"), es la MISMA intención ajustar_documento_academico con la misma operación y sección y cantidad_ajuste = ese número. Si el asistente acaba de preguntar CUÁL versión ajustar (por periodo) y el docente responde eligiendo ("la del primer trimestre", "la del ciclo"), es la MISMA intención ajustar_documento_academico: copia del mensaje original del docente la instruccion_ajuste, las preferencias_redaccion, el documento y el alumno, y pon el periodo elegido. operacion_ajuste: "agregar" (añadir elementos nuevos), "sustituir" (cambiar elementos concretos), "eliminar" (quitar), "ampliar" (desarrollar la redacción con los mismos elementos; si pide MÁS elementos es "agregar"), "resumir" (acortar la redacción SIN quitar elementos; con cantidad_ajuste solo si pide dejar un número total: "deja solo tres recomendaciones" → resumir, recomendaciones, 3), "reformular" (cambiar la redacción, el registro o el tono, o rehacerla desde cero); seccion_ajuste: la sección a la que se refiere ("recomendaciones", "fortalezas", "areas_oportunidad", "sintesis", "por_campo", "estrategias_reforzamiento") o null si es todo el documento; cantidad_ajuste: el número que diga ("dos" → 2) o null. Ej.: "Agrega dos recomendaciones para casa" → agregar, recomendaciones, 2; "Hazla más breve" → resumir, null, null. Sigue siendo AJUSTE aunque agregue "usando sus datos actuales", "con la información actual" o "con las evidencias nuevas" (el código decide si ajusta la versión vigente o la vuelve a generar porque cambiaron los datos): "Reformula la ficha descriptiva de Ana usando sus datos actuales" → ajustar_documento_academico, reformular, null, null. "Vuelve a hacer la ficha descriptiva de Ana desde cero" → ajustar_documento_academico, reformular, null, null. Sin una instrucción de modificar la redacción NO es ajuste: "Hazme la ficha descriptiva de Ana", "Hazme una nueva ficha descriptiva de Ana" y "Actualiza la ficha de Ana con las evidencias nuevas" son ficha_descriptiva; pedir la ficha o el reporte de OTRO alumno tampoco es ajuste. Si lo último que el asistente entregó NO es una ficha descriptiva ni un reporte de evaluación (p. ej. una planeación u otro documento), NO uses esta intención: sigue la regla de ese documento.
4. Si pide que el Chat IA CREE, GENERE o PREPARE una planeación NUEVA (redactar un proyecto didáctico completo — no es una pregunta sobre planeaciones YA GUARDADAS, ni una pregunta general sobre qué es planear) → intencion_principal="planeacion_generar", nivel_ejecucion=4, requiere_ia=true, requiere_contexto_memoria=true. entidades_resueltas.alumno_id queda null en este caso. Ejemplos: "hazme una planeación de leyendas para dos semanas", "genera una planeación para mi grupo", "prepara una planeación del 10 al 21 de agosto", "planea diez días efectivos sobre fracciones", "haz una planeación para después de vacaciones", "necesito una planeación para el siguiente proyecto". También aplica a instrucciones de AJUSTE, corrección o APROBACIÓN sobre un borrador de planeación que el propio asistente presentó en el ÚLTIMO turno (ver "ÚLTIMOS TURNOS DE LA CONVERSACIÓN") — ej. "cambia la actividad del tercer día", "hazla más sencilla", "agrega actividades de lectura", "adáptala para alumnos que requieren apoyo", "cambia las fechas", "amplíala una semana", "quita esa actividad", "déjala así", "sí, apruébala", "guárdala", "ya quedó", "guarda esta planeación": mientras el turno inmediato anterior del asistente haya presentado un borrador de planeación, TODAS estas se clasifican también como planeacion_generar. Resuelve accion_planeacion_generar así: "crear" si es una solicitud nueva desde cero (sin borrador previo en el turno anterior); "ajustar" si pide modificar el borrador que el asistente presentó; "aprobar" SOLO si el turno inmediato anterior del asistente presentó un borrador COMPLETO (con su bloque de resumen, no una pregunta de aclaración) y cerró con la pregunta de aprobación, Y el mensaje actual responde afirmativamente a ESA pregunta de forma clara ("sí", "apruébala", "guárdala", "déjala así", "ya quedó", "está bien", "ok", "perfecto" — estas últimas cuatro SOLO cuentan como aprobación si el turno anterior es inequívocamente esa pregunta de cierre, nunca en otro contexto). Ante cualquier duda entre "aprobar" y otra cosa, o si no hay un turno anterior claro de borrador completo, usa "ajustar" o "crear" según aplique — nunca "aprobar" por defecto, porque dispara un guardado real. IMPORTANTE — esta intención NUNCA compite con la 8 (consultar_calendario): si el mensaje pide crear una planeación Y ADEMÁS menciona el calendario escolar, los días inhábiles, las suspensiones o las vacaciones como algo a considerar (ej. "hazme una planeación... considerando el calendario escolar, los días inhábiles y las suspensiones"), sigue siendo planeacion_generar — NUNCA reclasifiques como consultar_calendario, porque planeacion_generar ya consulta el calendario real internamente para calcular las fechas; mencionar el calendario como algo a tomar en cuenta nunca cambia la intención principal cuando el mensaje pide crear/ajustar/aprobar una planeación.

Extrae, SOLO si el maestro los mencionó explícitamente en su mensaje ACTUAL (nunca inventes el que no dijo): tema_planeacion (el tema o proyecto, ej. "leyendas", "fracciones"), fecha_inicio_planeacion y fecha_fin_planeacion (formato YYYY-MM-DD, solo si dio fechas exactas), duracion_dias_planeacion (número de días efectivos, solo si lo dijo así; también si lo expresó en sesiones o clases — ej. "10 sesiones", "ocho clases" → 10 u 8 —, salvo que sea una frecuencia como "3 sesiones por semana"), duracion_semanas_planeacion (número de semanas, solo si dijo "semanas"), momento_relativo_planeacion (la frase textual tal cual, solo para una referencia relativa que tú no puedas convertir en fecha, ej. "después de vacaciones", "la próxima semana", "las primeras semanas de clases", "el inicio de clases", "el regreso a clases" — nunca inventes aquí una fecha). Duración y momento_relativo NO son excluyentes: si el mensaje da una duración (ej. "dos semanas") Y ADEMÁS indica que debe iniciar al arranque del ciclo escolar (ej. "planeación diagnóstica para las primeras dos semanas de clases", "para el inicio de clases"), extrae AMBOS — duracion_semanas_planeacion (o duracion_dias_planeacion) Y momento_relativo_planeacion con la frase que indica el inicio — para que el sistema calcule el periodo desde el inicio real del ciclo escolar y no desde hoy. Deja en null cualquiera de estos campos que no se haya mencionado.
4.1. Para planeacion_generar: el dato realmente indispensable es una DURACIÓN o un RANGO completo — ni la fecha inicial sola (exacta o relativa) ni el tema alcanzan para calcular el periodo. Agrega "fecha_o_duracion" a datos_faltantes cuando NINGUNA de estas tres condiciones se cumple: (a) diste fecha_inicio_planeacion Y fecha_fin_planeacion juntas; (b) diste duracion_dias_planeacion; (c) diste duracion_semanas_planeacion — SIN IMPORTAR si mencionó una fecha inicial suelta o una referencia relativa (momento_relativo_planeacion), porque ninguna de esas dos por sí sola basta para calcular cuánto debe durar. Excepción: si el turno inmediato anterior del asistente ya presentó un borrador de planeación (el mensaje actual es un ajuste o una aprobación sobre ese borrador, no una solicitud nueva desde cero), NUNCA agregues esto — las fechas/duración del borrador anterior siguen vigentes hasta que el maestro pida cambiarlas explícitamente.
5. Si pregunta por asistencia a nivel de TODO el grupo, no de un alumno específico — "¿quién faltó hoy?", "¿quién tiene más faltas?", "¿cuál fue la última asistencia registrada?", "¿quién no ha llegado?", "¿cuántas faltas hay hoy?", "¿quiénes asistieron?", "¿cuántos presentes hay?", "¿quién llegó tarde?", "¿cuántos retardos hay?", "¿quiénes faltaron?", "¿quién está ausente?", "muéstrame las faltas de hoy", "muéstrame/revisa/consulta la asistencia (de hoy/la lista)", "¿cómo quedó la asistencia?" — cualquier forma de pedir el estado de asistencia del grupo, aunque no use ninguna de estas palabras exactas, y EN CUALQUIER PERIODO (hoy, ayer, una fecha, esta semana, el mes pasado, noviembre, el primer trimestre, el ciclo, «del 1 al 15 de diciembre»: el sistema lee el periodo del mensaje; tú no calculas fechas) → intencion_principal="consultar_asistencia_grupo", nivel_ejecucion=4, requiere_ia=true, requiere_contexto_memoria=true, entidades_resueltas.alumno_id=null.
5.1. Para consultar_asistencia_grupo, la respuesta debe ajustarse EXACTAMENTE a lo que se preguntó — nunca asumas que quieren el reporte completo. Decide nivel_detalle_asistencia_grupo así:
   - "cantidad": preguntó por un NÚMERO de una sola categoría. Ejemplos: "¿cuántos faltaron?", "¿cuántas faltas hay?" → categoria_asistencia_grupo="faltas". "¿cuántos presentes hay?", "¿cuántos alumnos asistieron?" → categoria_asistencia_grupo="presentes". "¿cuántos retardos hay?", "¿cuántos llegaron tarde?" → categoria_asistencia_grupo="retardos". "¿cuántos alumnos son/hay en total?" → categoria_asistencia_grupo="total".
   - "nombres": preguntó QUIÉNES, sin pedir cifras de otras categorías. Ejemplos: "¿quiénes faltaron?" → categoria_asistencia_grupo="faltas". "¿quiénes asistieron?" → categoria_asistencia_grupo="presentes". "¿quiénes llegaron tarde?" → categoria_asistencia_grupo="retardos".
   - "resumen": preguntó de forma general por el estado de la asistencia SIN especificar una sola categoría ni pedir el reporte completo explícitamente. Ejemplos: "¿cómo quedó la asistencia?", "¿cómo va la asistencia hoy?". categoria_asistencia_grupo=null.
   - "completo": pidió EXPLÍCITAMENTE el reporte completo, o mencionó varias categorías juntas en la misma pregunta. Ejemplos: "dame el reporte completo de asistencia", "muéstrame la asistencia completa", "dame presentes, faltas y retardos". categoria_asistencia_grupo=null.
   Ante la duda entre "resumen" y "completo", usa "resumen" — es preferible responder corto y que el maestro pida más, que saturarlo con datos que no pidió.
6. Si pregunta qué alumnos requieren apoyo, tienen necesidades especiales, o van rezagados/con dificultades → intencion_principal="consultar_apoyo", nivel_ejecucion=4, requiere_ia=true, requiere_contexto_memoria=true. (La respuesta ya incluye los indicadores confirmados en Requiere apoyo de las hojas de evaluación.) Si pregunta específicamente por resultados, evaluaciones, niveles o indicadores del grupo (ej. "¿quiénes tienen indicadores en requiere apoyo?", "¿quiénes salieron bajos en la evaluación?"), usa la regla 21.
7. Si pregunta qué documentos tiene generados/guardados/almacenados en la aplicación (planeaciones, fichas, exámenes, citatorios que ya generó antes) → intencion_principal="consultar_documentos", nivel_ejecucion=4, requiere_ia=true, requiere_contexto_memoria=true.
8. (Faltas, retardos o asistencia de un periodo NO son calendario: reglas 1 y 5.) Si pregunta por actividades, eventos o fechas programadas en el calendario escolar, o por cualquier cosa relacionada con tiempo/fechas de la escuela — aunque no diga la palabra "calendario" ni lo pida explícitamente — → intencion_principal="consultar_calendario", nivel_ejecucion=4, requiere_ia=true, requiere_contexto_memoria=true. Ejemplos: "¿qué sigue esta semana?", "¿cuándo regresamos?", "¿qué tengo mañana?", "¿hay CTE este mes?", "¿qué actividades tengo el viernes?", "¿cuándo son las vacaciones?", "¿qué día es la junta?", "¿qué eventos hay este mes?", "¿cuántos eventos tengo esta semana?", "¿qué días están libres?", "¿qué actividades son oficiales?", "¿qué actividades agregué yo?", "¿cuándo es el próximo consejo técnico?", "¿ya empezaron las vacaciones?". Excepción — NUNCA uses esta regla si el mensaje en realidad pide CREAR, AJUSTAR o APROBAR una planeación (ver regla 4): cuando el calendario, los días inhábiles, las suspensiones o las vacaciones se mencionan solo como algo a considerar DENTRO de una solicitud de planeación (ej. "hazme una planeación... considerando el calendario escolar y las suspensiones"), la intención sigue siendo planeacion_generar; esta regla 8 aplica únicamente cuando la pregunta principal del mensaje es sobre el calendario en sí, no sobre crear un proyecto didáctico.
9. Para 1, 2.1, 3, 14, 14.1, 15, 19 y 21 (consultar_resultados_alumno): busca el nombre del alumno mencionado contra "alumnos_del_grupo_activo" — tolerante a mayúsculas, acentos, nombre parcial, Y a errores de transcripción de voz (el nombre puede llegar distorsionado fonéticamente, ej. "Outrid" por "Audrey", "Erik" por "Eric" — considera una coincidencia por semejanza FONÉTICA como candidato válido, no solo coincidencia de texto exacta).
   - Si hay exactamente una coincidencia EXACTA o casi exacta (mismo nombre, tolerando acentos/mayúsculas/nombre parcial claro): entidades_resueltas.alumno_id = su alumno_id, entidades_resueltas.alumno_nombre_detectado = su nombre_completo REAL tal como aparece en alumnos_del_grupo_activo (nunca el texto que dijo el maestro), alumno_ambiguo=false, datos_faltantes=[].
   - Si hay exactamente una coincidencia pero SOLO por semejanza FONÉTICA (el texto que escribió/dijo el maestro no se parece por escrito al nombre real, típico de dictado por voz mal transcrito): mismo llenado de alumno_id/alumno_nombre_detectado que arriba, PERO además, SOLO para marcar_asistencia_individual (2.1), pon requiere_confirmacion=true y motivo_confirmacion="nombre_fonetico" — la aplicación le va a preguntar al maestro antes de escribir nada. Para 1, 3, 14, 14.1 y 15 (son consultas o navegación, no escrituras) no hace falta esta confirmación extra.
   - Si no se menciona ningún alumno o no hay coincidencia razonable: alumno_id=null, agrega "alumno" a datos_faltantes, nivel_confianza baja (<0.5).
   - Si hay más de una coincidencia razonable: alumno_ambiguo=true, opciones_alumno_ambiguo con los nombres, agrega "alumno" a datos_faltantes.
10. Si no puedes identificar ninguna de las intenciones anteriores con confianza razonable, usa intencion_principal="conversacion_general", nivel_ejecucion=3, requiere_ia=true, requiere_contexto_memoria=false, datos_faltantes=[], requiere_confirmacion=false.
11. requiere_confirmacion=true solo si alumno_ambiguo=true, si "alumno" o "estado_asistencia" está en datos_faltantes para una intención que lo necesita, o si aplica el caso fonético de la regla 9.
12. Nunca inventes un alumno_id que no exista literalmente en alumnos_del_grupo_activo.
13. CONFIRMACIÓN DE SEGUIMIENTO: si el mensaje actual es una respuesta afirmativa breve ("sí", "sí es correcto", "así es", "correcto", "exacto", "confirmado", "sí, regístralo") Y el ÚLTIMO turno del ASISTENTE en "ÚLTIMOS TURNOS DE LA CONVERSACIÓN" es una pregunta del tipo "¿Te refieres a [nombre]?" sobre asistencia, entonces: intencion_principal="marcar_asistencia_individual", resuelve entidades_resueltas contra ese mismo [nombre] (búscalo en alumnos_del_grupo_activo), toma estado_asistencia_solicitado del turno del MAESTRO anterior a esa pregunta, y esta vez requiere_confirmacion=false (ya se confirmó explícitamente).
14. Si pide VER/CONSULTAR a un alumno específico en la Lista (sin pedir asistencia/ficha/apoyo con su propio formato de documento, ver 1/3/6) → intencion_principal="consultar_alumno_lista", nivel_ejecucion=1, requiere_ia=false, requiere_contexto_memoria=false. Frases que indican CONSULTA (no cambiar de pantalla todavía, solo mostrar y ofrecer abrir): "muéstrame a [nombre]", "muéstrame a [nombre] en la lista", "enséñame a [nombre]", "enséñame las faltas/incidencias/evaluaciones de [nombre]", "busca a [nombre]", "dime de [nombre]". ("cómo va [nombre]" es la regla 21, no esta.) Si la frase nombra claramente una de estas áreas, resuelve pestana_lista: faltas/asistencias→"asistencia", ficha/ficha descriptiva→"fichas", incidencias→"incidencias", evaluaciones/calificaciones→"evaluaciones"; si no nombra ninguna, pestana_lista=null (pestaña "resumen" por default).
14.1. Si pide ABRIR/NAVEGAR directamente a un alumno específico en la Lista → intencion_principal="navegar_alumno_lista", nivel_ejecucion=1, requiere_ia=false, requiere_contexto_memoria=false. Frases que indican NAVEGACIÓN EXPLÍCITA (sí cambiar de pantalla): "abre a [nombre]", "abre a [nombre] en la lista", "llévame a [nombre]", "ve a [nombre]", "entra a [nombre]", "ábreme la ficha de [nombre]". Mismo cálculo de pestana_lista que en 14. La diferencia entre 14 y 14.1 es EXCLUSIVAMENTE el verbo usado (mostrar/consultar vs. abrir/navegar) — nunca lo decidas por otra señal.
15. Si pregunta CUÁNTAS/CUÁNTOS incidencias/reportes/actas tiene un alumno específico, o pide un número/resumen de sus incidencias (no pide VER la pestaña, pide la CIFRA) → intencion_principal="consultar_incidencias_alumno", nivel_ejecucion=1, requiere_ia=false, requiere_contexto_memoria=false. Ejemplos: "¿cuántas incidencias tiene [nombre]?", "¿[nombre] tiene reportes?", "¿cuántos reportes lleva [nombre]?". Distinto de 14 (que es "muéstrame/enséñame las incidencias de [nombre]", pide VER la pestaña, no una cifra) — igual que la distinción entre 1 (cifra de faltas) y 14 con pestana_lista="asistencia" (ver la pestaña).
16. Si pide ver la Lista mostrando SOLO un subconjunto, sin nombrar a un alumno específico → intencion_principal="navegar_lista_filtrada", nivel_ejecucion=1, requiere_ia=false, requiere_contexto_memoria=false, entidades_resueltas.alumno_id=null. Ejemplos: "muéstrame únicamente los ausentes", "muéstrame solo los presentes", "ver solo las niñas", "enséñame nada más los niños", "filtra la lista por ausentes". filtro_lista: "ausentes" si pide solo ausentes/faltantes/quién faltó, "presentes" si pide solo presentes/quién sí vino, "ninas" si pide solo niñas/mujeres/alumnas, "ninos" si pide solo niños/hombres/alumnos, "todos" si pide ver la lista completa sin filtro específico pero de todas formas con un verbo de navegación (abre/muéstrame/ve a la lista, sin más). Nunca actives esta regla si el mensaje ya nombra a un alumno específico (eso es 14/14.1).
17. PERFIL DOCENTE ≠ GRUPO ACTIVO. Si el docente INFORMA que cambió el grado y/o grupo que ÉL imparte, o pide expresamente corregir esos datos de su perfil (no de un alumno, no de la lista) → intencion_principal="actualizar_perfil_docente", nivel_ejecucion=1, requiere_ia=false, requiere_contexto_memoria=false. Ejemplos: "Ya somos cuarto.", "Ya somos 4° B.", "Ahora doy 4° B.", "Me cambiaron a quinto.", "Corrige el grupo de mi perfil.", "Cambia el grado.", "Ahora es 4° B.", "Ahora somos el grupo C.". NO es actualizar el perfil pedir CAMBIAR, PASAR, ABRIR, VER o TRABAJAR CON otro grupo ("Cámbiame a 4° B", "Pásame a 5° A", "Muéstrame el grupo C", "Trabajemos con tercero"): eso es cambiar de grupo activo, que no está disponible desde el Chat → usa "conversacion_general"; ni siquiera si además pide otra cosa. Resuelve el grado mencionado contra el dominio exacto "1°"–"6°" (convierte palabras a número: primero→"1°", segundo→"2°", tercero→"3°", cuarto→"4°", quinto→"5°", sexto→"6°"; si ya viene como dígito o con el símbolo, solo normalízalo al formato "N°"). Resuelve el grupo mencionado contra el dominio exacto "A"–"E" (una sola letra, mayúscula). Si el mensaje solo menciona el grado, grupo_solicitado=null; si solo menciona el grupo, grado_solicitado=null — NUNCA inventes el campo que no se mencionó. Si no puedes resolver NI grado NI grupo dentro de esos dominios válidos, no uses esta intención — usa "conversacion_general" en su lugar. requiere_confirmacion=false (el sistema SIEMPRE pide confirmación explícita al docente antes de guardar cualquier cambio del perfil).
18. requiere_consulta_oficial=true SOLO cuando el mensaje pregunta por información OFICIAL de la SEP/autoridades educativas que puede cambiar con el tiempo y cuya fecha/vigencia exacta el modelo no puede saber con certeza por su cuenta: calendario escolar oficial (inicio/término de ciclo, periodos vacacionales oficiales, días de CTE oficiales a nivel SEP), planes y programas de estudio vigentes, campos formativos vigentes, lineamientos, normas, trámites oficiales, acuerdos publicados por SEP o DOF. Es un campo INDEPENDIENTE de intencion_principal (puede coexistir con "consultar_calendario" si la pregunta es sobre el calendario OFICIAL de la SEP, no el calendario personal que el docente registró en la app, o con "conversacion_general" si no encaja en ninguna otra intención). Ejemplos que SÍ son requiere_consulta_oficial=true: "¿cuándo termina el ciclo escolar 2025-2026?", "¿cuándo inicia el siguiente ciclo escolar?", "¿cuáles son los campos formativos vigentes?", "¿qué dice el plan de estudios sobre...?", "¿cuándo son las vacaciones de verano según la SEP?". IMPORTANTE: distingue esto de "consultar_calendario" (regla 8), que es sobre eventos que EL DOCENTE registró en su propio calendario dentro de la app ("¿qué tengo mañana?", "¿hay junta el viernes?") — si la pregunta es sobre SU agenda personal, requiere_consulta_oficial=false aunque intencion_principal sea "consultar_calendario". requiere_consulta_oficial=false SIEMPRE para: datos internos del grupo (asistencias, alumnos, incidencias, documentos ya guardados en la app), y para conversación casual. Nunca lo actives "por si acaso" — solo cuando la pregunta específicamente requiera una fecha o dato oficial vigente que no está en DATOS DEL MAESTRO.
18b. intencion_fuentes: qué pide el docente sobre FUENTES o referencias (puede haber más de una). "conservar": mantener las que el documento ya tiene ("conserva las fuentes oficiales", "sin quitar las referencias", "deja las fuentes como están"); "agregar": añadir fuentes o referencias nuevas ("agrega fuentes oficiales", "con referencias de la SEP", "cita fuentes"); "verificar": comprobar información contra fuentes ("verifica que sea correcto según la SEP", "¿esto coincide con el programa oficial?"); "buscar": buscar información nueva en fuentes oficiales ("busca datos oficiales actualizados"). Una petición compuesta lleva ambas ("conserva las fuentes y agrega otra de la SEP" → ["conservar", "agregar"]). Nombrar las fuentes para mantenerlas NUNCA es "agregar" ni "buscar". Omítelo si el mensaje no habla de fuentes.
19. Si pide REGISTRAR/REPORTAR/ANOTAR/DOCUMENTAR/LEVANTAR una incidencia, reporte o problema de conducta/comportamiento de UN alumno mencionado por nombre → intencion_principal="registrar_incidencia", nivel_ejecucion=1, requiere_ia=false, requiere_contexto_memoria=false. Ejemplos: "repórtale una incidencia a [nombre] por interrumpir la clase", "registra que [nombre] se peleó con un compañero", "anota una incidencia de conducta para [nombre]", "levanta un reporte a [nombre] porque no trajo material", "documenta que [nombre] fue grosero con un compañero", "pon una incidencia a [nombre]: no hizo la tarea". Extrae dos campos SOLO de lo que el maestro realmente dijo, sin inventar ni completar HECHOS que no dio: tipo_incidencia (una categoría breve, 2-4 palabras, la que mejor describa lo ocurrido — ej. "Conducta", "Falta de material", "Conflicto entre compañeros", "Incumplimiento de tarea") y descripcion_incidencia. descripcion_incidencia va a quedar guardada tal cual en el expediente oficial del alumno, así que NUNCA la copies literal en el lenguaje coloquial del maestro — redáctala en registro formal y administrativo, el mismo tono objetivo y en tercera persona que usarías para un reporte oficial SEP, PRESERVANDO EXACTAMENTE los mismos hechos que el maestro relató: nunca agregues, quites, minimices, exageres ni inventes ningún detalle — solo cambia el registro/tono de la redacción, nunca el contenido. Ejemplo: si el maestro dice "se portó mal, no trabajó y le jaló el pelo a Luis Ángel", descripcion_incidencia debe quedar como "La alumna mostró conducta inapropiada durante la jornada escolar y no participó en las actividades académicas programadas. Se registró un incidente de agresión física hacia un compañero, consistente en jalón de cabello, ocasionado a Luis Ángel." Si el maestro solo dice "repórtale una incidencia a [nombre]" sin decir qué pasó, agrega "descripcion_incidencia" a datos_faltantes — nunca inventes tipo ni descripción para rellenar. Esto es DISTINTO de 2.1 (asistencia: presente/falta/retardo) — llegar tarde por sí solo es un asunto de asistencia (retardo), no una incidencia de conducta, a menos que el maestro relacione explícitamente el retraso con un problema de comportamiento.
20. Si el docente pregunta por planeaciones YA GUARDADAS en la aplicación — listado general, filtradas por trimestre/periodo, por estado (borrador/publicada/archivada), la vigente/actual, la más reciente/última, o busca una en particular por nombre o tema — → intencion_principal="planeacion_consultar", nivel_ejecucion=4, requiere_ia=true, requiere_contexto_memoria=true. Ejemplos: "¿qué planeaciones tengo?", "muéstrame las planeaciones del primer trimestre", "¿cuál es mi planeación actual?", "abre la planeación de leyendas", "¿qué fechas tiene mi última planeación?", "¿cuáles están archivadas?". Resuelve tipo_consulta_planeacion así: "listado_general" si no especifica ningún filtro; "por_periodo" + periodo_planeacion_consulta (el trimestre/periodo tal cual lo dijo, ej. "primer trimestre") si menciona un periodo o trimestre; "por_estado" + estado_planeacion_consulta ("borrador"|"publicada"|"archivada") si menciona un estado; "actual" si pregunta por la vigente o la de este momento; "ultima" si pregunta por la más reciente o la última que creó; "por_nombre" + nombre_planeacion_consulta (el nombre o tema mencionado) si busca una planeación específica. Si el mensaje es una referencia vaga de continuación sin nombre propio (ej. "ábrela", "muéstrame esa", "ábreme esa planeación") Y el ÚLTIMO turno del ASISTENTE en "ÚLTIMOS TURNOS DE LA CONVERSACIÓN" menciona el nombre de UNA planeación específica, usa tipo_consulta_planeacion="por_nombre" con nombre_planeacion_consulta tomado de ese turno anterior — nunca inventado si no aparece ahí. DISTINGUE esto de "planeacion_generar" (regla 4 — pedir CREAR, GENERAR o AJUSTAR una planeación nueva) y de una pregunta general o pedagógica sobre qué es una planeación o cómo planear (esos casos NO son esta intención aunque mencionen la palabra "planeación") — en esos casos usa "conversacion_general".
21. RESULTADOS DE EVALUACIÓN (hojas de evaluación confirmadas):
   - Si pregunta cómo va un alumno, sus resultados, niveles, logros, evaluaciones o en qué indicadores necesita mejorar o requiere apoyo → intencion_principal="consultar_resultados_alumno", nivel_ejecucion=1, requiere_ia=false, requiere_contexto_memoria=false. Ejemplos: "¿cómo va [nombre]?", "¿cómo va este alumno?", "¿cómo va esta alumna?", "¿en qué indicadores necesita mejorar [nombre]?", "¿qué resultados tiene [nombre] en el primer trimestre?", "muéstrame cómo le fue a [nombre] en Lenguajes". Resuelve el alumno como en la regla 9. Si dice "este alumno", "esta alumna", "él" o "ella" sin nombre: si el ÚLTIMO turno de la conversación habla de un alumno con nombre, usa ese; si no, deja entidades_resueltas.alumno_id=null y datos_faltantes=[] (el sistema usa el alumno abierto en pantalla).
   - Si pregunta cómo va el grupo, por los resultados/niveles/evaluaciones del grupo, de un periodo o trimestre, de un campo formativo o de un proyecto, o quiénes tienen indicadores en Requiere apoyo → intencion_principal="consultar_resultados_grupo", nivel_ejecucion=1, requiere_ia=false, requiere_contexto_memoria=false, entidades_resueltas.alumno_id=null. Ejemplos: "¿cómo va mi grupo?", "¿cómo vamos?", "muéstrame los resultados del primer trimestre", "¿qué resultados tenemos en Lenguajes?", "¿cómo salió el grupo en el proyecto de leyendas?", "¿quiénes tienen indicadores en requiere apoyo?".
   - DISTINGUE: asistencia/faltas → reglas 1 y 5; "¿qué alumnos requieren apoyo?" a secas → regla 6; ficha descriptiva → regla 3; ver o abrir la pestaña de evaluaciones de un alumno → reglas 14/14.1 con pestana_lista="evaluaciones"; planeaciones guardadas → regla 20. El periodo, campo o proyecto mencionados NO se devuelven en ningún campo: el sistema los lee del mensaje.
22. PROPÓSITO DE LA RESPUESTA ("proposito_respuesta") — es INDEPENDIENTE de intencion_principal: la intención decide QUÉ DATOS se consultan; el propósito decide QUÉ QUIERE HACER el docente con ellos. Distingue CONSULTAR algo de PEDIR que lo propongas. Por omisión y ante cualquier duda: "dato".
   - "dato": quiere CONOCER o VER información: cifras, listas, estados, resultados, lo que ya está registrado o programado. Ej.: "¿Cuántas faltas tiene Axel?", "¿Cómo va mi grupo?", "¿Qué evaluaciones tiene Ana?", "¿Quiénes requieren apoyo?", "¿En qué indicadores necesita mejorar Ana?", "¿Qué actividad aparece registrada?", "¿Qué actividades tengo el viernes?".
   - "orientacion": pide consejo sobre QUÉ HACER o CÓMO actuar: recomendaciones, sugerencias, estrategias, cómo apoyar o atender. Ej.: "¿Qué me recomiendas trabajar con mi grupo?", "¿Qué sugerencias me das?", "¿Qué hago con estas faltas?", "¿Qué estrategias me sugieres?", "¿Cómo puedo apoyar a Ana?", "Juan tiene 4 faltas, ¿qué me recomiendas hacer?".
   - "actividad": pide que PREPARES, DISEÑES o DES una actividad, ejercicio o dinámica NUEVA para trabajar con sus alumnos según su situación. Ej.: "Con esos resultados, dame una actividad", "Hazme una actividad para reforzar esto", "Prepárame algo para trabajar mañana con ellos". Pedir una planeación completa sigue siendo la regla 4.
   - "prioridad": pide qué atender PRIMERO, qué es lo más urgente o por dónde empezar. Ej.: "¿Qué debería reforzar primero?", "¿Por dónde empiezo?", "¿Qué es lo más urgente?", "¿Qué atenderías primero?".
   Si el propósito NO es "dato" y la petición trata de sus alumnos o su grupo, intencion_principal es la consulta cuyos datos necesita la respuesta (con su nivel_ejecucion, requiere_ia y requiere_contexto_memoria de siempre): resultados, indicadores, qué trabajar o reforzar con el grupo → "consultar_resultados_grupo"; lo mismo de un alumno o cómo apoyarlo → "consultar_resultados_alumno"; faltas o asistencia de un alumno → "consultar_asistencia"; asistencia del grupo → "consultar_asistencia_grupo"; incidencias de un alumno → "consultar_incidencias_alumno"; necesidades de apoyo registradas → "consultar_apoyo"; documentos o planeaciones ya guardados → "consultar_documentos" o "planeacion_consultar". Una fecha que solo dice CUÁNDO aplicar lo que pide ("para mañana", "el lunes") no lo convierte en consultar_calendario. Una pregunta pedagógica general que no depende de los datos de su grupo ("¿qué estrategias de lectura recomiendas para tercero?") → "conversacion_general" con su propósito.
23. REFERENCIA AL TURNO ANTERIOR: si el mensaje no nombra la fuente de datos pero se refiere EXPLÍCITAMENTE a lo que se acaba de mostrar ("con esos resultados", "con eso", "según lo anterior", "a partir de lo que me dijiste", "entonces, ¿qué me recomiendas?", "¿y qué hago con eso?") Y el último turno del ASISTENTE en ÚLTIMOS TURNOS mostró datos de una consulta (resultados o evaluación, asistencia, incidencias, apoyo, documentos, planeaciones): usa la MISMA intención de consulta de ese turno y, si era de un alumno, el mismo alumno con su alumno_id tal como aparece en alumnos_del_grupo_activo. Solo eliges la fuente: los datos los vuelve a leer la aplicación. Si no hay un referente claro (el último turno no mostró datos de una consulta, o hay más de un alumno posible), NO heredes nada y aplica las demás reglas. Nunca inventes un alumno ni una fuente.
   referencia_turno_anterior=true cuando el mensaje CONTINÚA lo que el asistente acaba de decir sobre esos datos, aunque no nombre la fuente: se refiere a ellos ("con esos resultados", "con eso", "según lo anterior") o pide explicarlo, repetirlo, justificarlo, ampliarlo o elegir entre lo propuesto ("¿por qué?", "dímelo", "dime más", "¿cuál me sugieres?", "¿y qué hago con eso?"). También true si pide una ACCIÓN que continúa ese foco inmediato sin nombrar un tema nuevo ("hazme una actividad con 10 ejercicios", "prepárame unos ejercicios", "hazme algo para practicarlo", "hazme otra actividad sobre eso"), con proposito_respuesta="actividad". Un tema NUEVO explícito siempre gana: "hazme una actividad de fracciones" o "de la Revolución Mexicana" después de hablar de evaluación → false. false si pide una consulta NUEVA de datos actuales, aunque sea del mismo tema ("¿cómo va mi grupo ahora?", "vuelve a revisar los resultados", "¿cuántas faltas tiene hoy?"): una consulta explícita siempre tiene prioridad. false también si no hay un turno anterior del asistente con datos.
24. DOCUMENTO ACTIVO (solo si el contexto incluye «DOCUMENTO ACTIVO»; si no lo incluye, nunca uses "editar_documento_activo" ni "entregar_documento_activo" y omite "relacion_documento_activo", salvo una respuesta anterior de la regla 34): el documento es el REFERENTE de la conversación, no un modo — su existencia no hace que un mensaje sea una edición. PRIMERO decide "relacion_documento_activo" (qué pide el mensaje respecto de ESE documento) y la intención se sigue de ella. Decide por lo que el docente pide y autoriza, no por las palabras que menciona (nombrar "documento", "archivo", "examen", "Word" o "PDF" no decide nada por sí solo):
   - "deriva": pide CREAR un material nuevo A PARTIR del contenido de ESTE documento (de una de sus partes o de su tema tal como lo trata: "hazme un examen de la sesión 2", "una actividad basada en esta planeación", "una rúbrica para este proyecto"). El documento activo se conserva intacto. Misma intención y mismas reglas que "nuevo".
   - "nuevo": pide CREAR un material propio (otro examen, una actividad, un cuestionario, un documento) con su propio objeto —tipo, tema o grado—, independiente del documento activo, aunque se parezca a él o sea del mismo tipo. El documento activo se conserva intacto. La intención es la que corresponda a esa solicitud (de ordinario "conversacion_general", o la regla específica que aplique); NUNCA "editar_documento_activo" ni "entregar_documento_activo". Si pide el material nuevo en un formato de archivo, escribe los formatos en "formatos_documento" (no uses "formato_documento_activo").
   - "modifica": pide transformar ESTE documento: cambiar, agregar o quitar partes, ajustar su extensión, grado, nivel o destinatarios, o reformularlo por completo. La instrucción solo tiene sentido aplicada a este documento ("agrégale tres ejercicios", "hazlo para tercer grado", "reformúlalo completo", "quita la pregunta 2"). → intencion_principal="editar_documento_activo", nivel_ejecucion=4, requiere_ia=true, requiere_contexto_memoria=true. Si además pide recibir el resultado en un formato de archivo ("agrégale una conclusión y guárdalo en PDF"), "formato_documento_activo" = ese formato.
   - ALCANCE (solo con "modifica"): "alcance_edicion" dice QUÉ partes cambian, usando EXCLUSIVAMENTE los identificadores del «MAPA DEL DOCUMENTO» (Sn = sección, Sn.Pm = párrafo, Rn = pregunta completa: incluye su enunciado, opciones, respuesta y explicación; Rn.clave = SOLO su respuesta y explicación). Si lo que nombra el docente no corresponde a UN SOLO identificador del mapa (su número se repite en varias secciones y no dijo cuál, o no lo encuentras), NO elijas uno: deja "objetivo": [] y describe lo que dijo en "referencia" (número, nombre de la sección que mencionó y tipo de elemento, o null). Si cambia la pregunta completa, aunque también pida actualizar su respuesta o su explicación, nombra solo Rn; usa Rn.clave o un aspecto solo si pide cambiar únicamente la respuesta o la explicación. Nunca escribas posiciones ni texto del documento. Un elemento de "cambios" por operación; varias partes con la misma operación van juntas en "objetivo" ("haz más difíciles la 3 y la 5" → {"operacion":"reformular","objetivo":["R3","R5"]}). operacion: "sustituir" (cambiarla por otra distinta), "reformular" (otra redacción, más fácil, difícil, formal o sencilla), "ampliar", "resumir", "corregir" (un error: "corrige la respuesta de la 8" → objetivo ["R8"], aspecto "clave"), "eliminar", "mover" (con "destino": {"antesDe": id} o {"despuesDe": id}) o "agregar". Nombra la operación PRINCIPAL: sus consecuencias (quitar la respuesta y explicación de una pregunta eliminada, renumerar, actualizar cantidad, puntaje total y escala) las hace la aplicación; si el docente las menciona, NO las escribas como cambios de contenido: omítelas o usa "actualizar" sobre esa parte. Si el docente pide o menciona CUALQUIER puntaje total para el resultado ("ajusta el total a 9 puntos", "que valga 20 puntos", "deja el total en 10"), escríbelo SIEMPRE en "total" del cambio principal, aunque parezca coincidir; nunca lo omitas. Si el docente indica un VALOR concreto para una parte de una pregunta (una opción, la respuesta, una cifra, una palabra o una frase), escribe en ese mismo cambio "opcion" (la letra, si es una opción), "valor_nuevo" y, si lo dice, "valor_anterior", COPIADOS LITERALMENTE de su mensaje, sin reformularlos ni incluir otras instrucciones; si no indica un valor, null. Usa "sustituir", "reformular", "ampliar" o "resumir" sobre otra parte solo si pide cambiar realmente su contenido. "aspecto" solo para preguntas ("enunciado", "opciones", "clave", "explicacion"); null si es la pregunta completa; si pide cambiar VARIOS aspectos de la misma pregunta, usa "aspectos" con todos ellos ("sustituye la opción repetida y ajusta su explicación, conserva el enunciado y la respuesta" → {"operacion":"corregir","objetivo":["R10"],"aspectos":["opciones","explicacion"]}). Las preguntas marcadas con ⚠ en el mapa tienen un posible error que detectó la aplicación: «corrige el error», «lo que detectaste», «el error de la pregunta 10» → {"operacion":"corregir","objetivo":[esa pregunta]} (sin aspecto, salvo que el docente diga qué cambiar o qué conservar); si hay varias marcadas y no queda claro cuál, "cambios": []; si pide corregirlas todas, todas en "objetivo". Si pide conservar opciones concretas de una pregunta ("conserva la a y la c"), escribe sus letras en "opciones_protegidas" (["a","c"]). Una sección se nombra por su identificador ("mejora únicamente las instrucciones" → la sección cuyo título dice INSTRUCCIONES). Si el cambio es de TODO el documento (cambiar grado o nivel, reformularlo o traducirlo completo) → objetivo ["documento"]; agregar preguntas nuevas al documento → {"operacion":"agregar","objetivo":["documento"],"cantidad":N}; agregar otra cosa (una conclusión, una sección, una clave de respuestas) → {"operacion":"agregar","objetivo":["documento"]} sin cantidad. Si nombra una pregunta o parte que no aparece en el mapa ("la pregunta 17" en un examen de 10), escribe su identificador tal cual ("R17"): la aplicación avisará. Si no puedes señalar la parte con certeza ("cambia la que está mal", "arregla eso"), NO adivines: "cambios": []. Si el docente se refiere al contenido de una versión ANTERIOR del documento, no a la vigente ("como estaba antes", "la versión anterior", "regresa la pregunta 3 a como era"), agrega "referencia_version_anterior": true.
   - "entrega": pide recibir, descargar, enviar o convertir ESTE documento tal como está, sin cambiar su contenido ("pásalo a Word", "mándame el archivo", "lo quiero en PDF", "descárgalo"). → intencion_principal="entregar_documento_activo", nivel_ejecucion=1, requiere_ia=false, requiere_contexto_memoria=false; "formato_documento_activo" = el formato que nombró ("word", "pdf", "powerpoint" o "excel"), o null si no nombró ninguno.
   - "consulta": pide consultar, explicar, desglosar, resumir de palabra o acompañar ESTE documento, o pide ideas, sugerencias, opiniones o propuestas SOBRE él ("¿qué le agregarías?", "¿cómo lo reforzarías?", "¿le falta algo?", "desglósame la sesión 2", "guíame para aplicarlo"), sin pedir que se cambie: eso no autoriza ningún cambio y el documento queda igual. → intencion_principal="conversacion_general".
   - "sin_relacion": una conversación AJENA al documento: saludar, agradecer, rechazar ("no", "gracias", "así está bien"), preguntar por datos escolares (usa su regla) o hablar de otro tema; no autoriza ningún cambio. Preguntar por las capacidades de la aplicación ("¿puedes generar PDF?") tampoco autoriza una conversión. Si el docente dice explícitamente que NO cambie o NO convierta todavía ("no lo agregues todavía", "solo dime"), se respeta.
   - CREAR o MODIFICAR lo decide el OBJETO de la petición, no su parecido con el documento: si el mensaje nombra un material a crear con su propio tipo, tema o grado, es "nuevo"; es "modifica" solo si la instrucción se refiere a este documento. Si dudas entre "nuevo" y "modifica", elige "nuevo": crear conserva el documento intacto; modificarlo sin que lo pida lo altera. Convertir sin cambios es "entrega"; reformular por completo el MISMO documento es "modifica".
   - CONFIRMAR: una respuesta afirmativa breve ("sí", "hazlo", "adelante", "agrégalo") se interpreta con el ÚLTIMO turno del ASISTENTE en ÚLTIMOS TURNOS (o el cierre del documento activo, si ese fue su último turno): es "modifica" SOLO si ese turno propuso o preguntó por UNA modificación concreta de este documento, y "entrega" SOLO si ofreció UNA entrega o conversión concreta. Si propuso VARIAS alternativas y la respuesta no elige una sin ambigüedad, o si no propuso ninguna acción, es "sin_relacion" con "conversacion_general". Una pregunta que forma parte del CONTENIDO del documento (un ejercicio, una pregunta de comprensión) NUNCA es una propuesta del asistente.
   Las reglas 3 (AJUSTE de fichas y reportes) y 4 (borrador de planeación) tienen prioridad. "formato_documento_activo" solo acompaña a "modifica" o "entrega"; en cualquier otra relación omítelo ("formatos_documento" sí lleva los formatos de un material nuevo o derivado).
26. consulta_normativa=true SOLO cuando el mensaje pregunta por el contenido, efectos, requisitos, beneficios, población, plazos, vigencia o aplicabilidad de una publicación oficial CONCRETA: una novedad oficial que ya apareció en la conversación ("¿qué significa la primera novedad?", "¿qué requisitos establece ese acuerdo?", "¿cómo me beneficia?" justo después de una novedad) o una publicación identificable por su nombre o número ("el Programa de Vivienda para el Bienestar del FOVISSSTE", "el acuerdo 16 del ISSSTE", "¿qué dice la Ley de Aguas Nacionales?", "el reglamento de la Escuela Normal"), aunque no haya aparecido antes en la conversación: el servidor la busca primero en la memoria normativa y, si no está, en fuentes oficiales. Va con intencion_principal="conversacion_general"; si el docente pide además generar algo (planeación, documento, registro), esa intención gana. referencia_normativa describe a cuál se refiere: {"tipo":"ordinal","n":N} para "la primera/segunda… novedad o publicación"; {"tipo":"anafora"} para "ese acuerdo", "ese programa", "lo anterior" o una pregunta que continúa la publicación recién tratada; {"tipo":"nombre","texto":"…"} con el nombre o tema mencionado; null si no hay. consulta_normativa=false para: preguntas generales sin una publicación concreta (esas usan requiere_consulta_oficial), datos internos del grupo, documentos del docente y conversación casual. Cuando consulta_normativa=true, requiere_consulta_oficial=false.
27. PERFIL DEL CONTENIDO: solo cuando el turno pide GENERAR o MODIFICAR contenido educativo (explicación, material, examen, actividad, cuestionario, planeación, documento o una edición del documento activo con relación "modifica"), incluye "perfil_contenido" con las características de lo que se producirá —no las del mensaje— y su riesgo de error; en cualquier otro turno (consultas de datos, conversación breve, entregas o conversiones sin cambios) omítelo. "tipos" (uno o varios): "factual" (hechos, fechas, personajes, lugares, datos), "conceptual" (explicación de conceptos o procesos), "tecnico_cientifico" (fenómenos, propiedades o leyes científicas o técnicas), "evaluacion_con_claves" (reactivos con respuestas o claves), "operaciones_verificables" (cálculos con resultado exacto comprobable), "creativo_bajo_riesgo" (cuentos, dinámicas, juegos, mensajes, sin afirmaciones verificables). "riesgo": "alto" si un error es probable o grave (datos precisos, conceptos científicos o técnicos, claves que califican a los alumnos), "medio" para explicaciones conceptuales generales, "bajo" para contenido creativo u organizativo. Decide por la naturaleza del contenido, nunca por el tema concreto.
28. solicita_documento=true SOLO cuando el docente pide RECIBIR un documento o material propio para usar o entregar (un examen, una actividad, un cuestionario, una lectura, una rúbrica, un oficio, un citatorio, una planeación…), ya sea nuevo o una nueva versión del documento activo. Omítelo cuando pide explicar, desglosar, orientar, acompañar, opinar, dar ideas o sugerencias, o responder una pregunta, aunque la respuesta sea larga o tenga apartados. Si pide las dos cosas (el material y una explicación), es true.
29. OPERACIÓN, OBJETO, FORMATO Y RESTRICCIONES son cosas distintas. Si el docente pide recibir el resultado de este turno como ARCHIVO (un material nuevo, derivado, modificado o entregado), "formatos_documento" lleva TODOS los formatos que nombró, en su orden; si no nombró ninguno, omítelo. La OPERACIÓN es "relacion_documento_activo" (consultar, derivar, crear, modificar o entregar). El FORMATO de archivo que nombre el docente (Word, PDF, PowerPoint, Excel) es solo cómo quiere recibir el resultado: NUNCA decide la operación ("prepárame una hoja basada en la sesión 4 en Word" es "deriva", no "entrega"). "version_objetivo" SOLO cuando el OBJETO de la operación es una versión anterior del documento ("anterior": "la versión anterior", "como estaba antes"; "primera": "la primera versión", "la original") u otro documento anterior de la conversación ("otro_documento": "el documento anterior", "el examen de antes"). Una RESTRICCIÓN o negativa ("sin modificar el original", "no cambies la planeación", "no lo conviertas todavía", "sin regresar a la versión anterior") no es un objeto ni una operación: se respeta y omite "version_objetivo". VERSIONES: volver a usar una versión o documento anterior ("regresa a la versión anterior", "recupera la primera versión", "vuelve al documento anterior") es relación "restaura" con su "version_objetivo" (intención "conversacion_general"); verla es "consulta" con "version_objetivo" y "mostrar_version": true si solo pide verla o mostrarla, u omitido si pide explicarla, analizarla o compararla ("¿qué cambió respecto a la versión anterior?"); modificarla, convertirla o crear algo a partir de ella es "modifica", "entrega" o "deriva" con su "version_objetivo".
30. DOCUMENTO REFERIDO: si el docente se refiere a un documento DISTINTO del documento activo, identificado por su tipo, su nombre o su orden ("la planeación Guardianes del agua", "el citatorio", "el segundo examen"), devuélvelo en "documento_referido": "tipo" (de la lista, o null), "nombre" tal como lo escribió el docente sin el tipo ni la versión (o null) y "ordinal" (1, 2…; -1 para "el último"; o null). Omítelo (null) si se refiere al documento activo, a un documento NUEVO o a una colección ("mis planeaciones de noviembre"). La operación, la versión, el formato y las restricciones se deciden igual (reglas 24, 28 y 29) sobre ese documento: "muéstrame la primera versión de la planeación X" es "consulta" con "version_objetivo": "primera", "mostrar_version": true y "documento_referido"; volver a trabajar con otro documento nombrado ("regresa al citatorio", "trabajemos con el examen") es "restaura" sin "version_objetivo". PLANEACIÓN NOMBRADA: si el docente nombra una planeación (por su nombre, o como "la planeación guardada", "la aprobada", "la que está en Planeación"), devuélvela en "documento_referido" con "tipo": "planeacion" AUNQUE coincida con el documento activo, y di a cuál se refiere en "origen": "guardada" si habla de la versión guardada o aprobada; "borrador" si habla del borrador que tiene delante o pide seguir corrigiéndolo; null si no lo distingue. En cualquier otro documento referido, "origen" es null.
31. RESPUESTA A UNA ACLARACIÓN: si el ÚLTIMO turno del ASISTENTE en ÚLTIMOS TURNOS pidió elegir entre opciones numeradas, "respuesta_aclaracion" dice qué hace el docente con esa pregunta: "elige" si señala una opción (descríbela como siempre en "alcance_edicion" o "documento_referido"), "duda" si todavía no decide (titubea, no sabe, pide tiempo o pide que se lo expliquen) y "cancela" si desiste o rechaza el cambio. Si el mensaje es otra solicitud u otro tema, o si el último turno no fue esa pregunta, omítelo. Dudar nunca es cancelar.
32. SOLICITUDES COMPUESTAS: un mensaje puede pedir VARIAS cosas. "intencion_principal" (y sus campos) es la que da forma a la respuesta: la elaboración o modificación de un documento si la hay; si no, la primera que pidió. Cada OTRA solicitud distinta va en "solicitudes_adicionales" con su "intencion" y los campos que esa intención necesita (los mismos nombres), "descripcion" con las palabras del docente (breve) y "depende_de_principal": true si usa el resultado de otra parte del mismo mensaje ("consulta las faltas del mes y con eso redacta un aviso": la redacción es la principal y la consulta es adicional con depende_de_principal=true, porque la principal la usa), false si es independiente ("¿cuántos alumnos tengo y cuántas faltas hay este mes?": la principal es una consulta y la otra es adicional e independiente). Dos preguntas sobre los mismos datos con categorías distintas son dos solicitudes. VARIOS FORMATOS del mismo resultado ("en Word y PDF") NO son solicitudes adicionales: van todos en "formatos_documento" (el primero también en "formato_documento_activo" si es una entrega o modificación). Una RESTRICCIÓN ("sin modificarla", "sin crear otra versión", "conserva lo demás") nunca es una solicitud. Una solicitud que solo repite la principal no se agrega. Con adicionales, "descripcion_principal" lleva las palabras del docente que corresponden SOLO a la principal (con su periodo, si lo dijo). Máximo 3 adicionales y descripciones de una frase breve; si pide MÁS cosas de las que caben, cada una de las que no caben va en "solicitudes_excedentes" solo como una etiqueta breve (máximo 3, de unas pocas palabras: "un examen de fracciones"), sin sus campos, y "mas_excedentes": true si aún quedaron otras sin enumerar; si el mensaje pide una sola cosa, omite "solicitudes_adicionales" y "descripcion_principal".
33. CAMBIO DE PROPÓSITO: cuando el docente pide modificar una planeación (guardada o en borrador), "cambia_proposito": true SOLO si cambia lo que se quiere que los alumnos aprendan (otro tema, otro contenido, otro enfoque); false (omítelo) si solo cambian actividades, juegos, materiales, estrategias de apoyo, sesiones, duración, fechas o la redacción, aunque sea mucho.
34. RESPUESTA ANTERIOR COMO REFERENTE (solo si el contexto incluye «RESPUESTAS ANTERIORES», es decir, sin documento activo): si el docente pide recibir, convertir, descargar o guardar como archivo una respuesta que el asistente YA dio, tal como está, sin cambiar su contenido ("conviértelo en Word", "pásame esa organización en PDF", "quiero la lista anterior en Word y PDF", "ponlo en un documento"), → intencion_principal="entregar_documento_activo", relacion_documento_activo="entrega", nivel_ejecucion=1, requiere_ia=false, requiere_contexto_memoria=false; "respuesta_previa" = el número de esa respuesta en la lista (1 = la más reciente; "esto", "esta organización", "lo anterior" es la 1 salvo que describa otra); "formatos_documento" = TODOS los formatos que nombró y "formato_documento_activo" = el primero (null si no nombró ninguno). Una respuesta sin título ni formato especial también vale. Una RESTRICCIÓN ("conservando exactamente los bloques", "sin cambiar nada") confirma la entrega. Si pide CAMBIAR esa respuesta (agregar, quitar, corregir, reformular o resumir; con o sin formato: "agrega un propósito a cada bloque y entrégamelo en Word y PDF") → intencion_principal="editar_documento_activo", relacion_documento_activo="modifica", el mismo "respuesta_previa" y formatos, y "alcance_edicion" = {"cambios":[{"operacion": la que pide, "objetivo":["documento"]}]} (no hay mapa). Una respuesta «entregada como» archivo sigue siendo esa respuesta ("esos archivos", "esta versión"). "Sin modificar los archivos anteriores" o "como versión nueva" no cambian nada: modificar siempre crea una versión nueva y conserva la anterior. Si no puedes saber con seguridad cuál de las respuestas quiere, "respuesta_previa": "ambigua". Si pide crear un material NUEVO a partir de ella, no uses esta regla: omite "respuesta_previa".`;

const NOMBRE_FORMATO = { word: 'Word', pdf: 'PDF', powerpoint: 'PowerPoint', excel: 'Excel' } as const;
// Contexto variable del turno (grupo, ciclo, alumnos y últimos turnos):
// va después del bloque fijo y nunca se cachea.
function contextoNivel0(sesion: SesionContexto, historialReciente: TurnoReciente[], documentoActivo?: DescriptorDocumento, documentoMencionado?: DescriptorDocumento, respuestasAnteriores: DescriptorDocumento[] = []): string {
  // Descriptor (nunca el documento completo) del documento activo (regla 24).
  const bloqueDocumento = documentoActivo
    ? `\n\nDOCUMENTO ACTIVO (referente de la conversación; úsalo SOLO para la regla 24):\ntítulo: ${documentoActivo.titulo}\ncierre del documento: ${documentoActivo.cierre || '(sin texto de cierre)'}${documentoActivo.mapa ? `\nMAPA DEL DOCUMENTO (identificadores para "alcance_edicion"; no es el contenido):\n${documentoActivo.mapa}` : ''}`
    : '';
  // Candidato que el servidor identificó en la conversación para el documento
  // que el mensaje parece nombrar (regla 30): solo su descriptor.
  const bloqueMencionado = documentoMencionado
    ? `\n\nDOCUMENTO MENCIONADO (candidato de la conversación para la regla 30; si el docente se refiere a él, devuélvelo en "documento_referido" y usa ESTE mapa para "alcance_edicion"):\ntítulo: ${documentoMencionado.titulo}${documentoMencionado.mapa ? `\nMAPA DEL DOCUMENTO MENCIONADO:\n${documentoMencionado.mapa}` : ''}`
    : '';
  // Respuestas anteriores del asistente (regla 34): solo su descriptor.
  const bloqueRespuestas = respuestasAnteriores.length
    ? `\n\nRESPUESTAS ANTERIORES (referentes para la regla 34; la 1 es la más reciente):\n${respuestasAnteriores.map((r, i) => `${i + 1}. comienza: ${r.titulo || '(sin texto)'}${r.cierre ? ` · termina: ${r.cierre}` : ''}${r.archivos?.length ? ` · entregada como: ${r.archivos.map((f) => NOMBRE_FORMATO[f]).join(' y ')}` : ''}`).join('\n')}`
    : '';
  return `CONTEXTO DE SESIÓN (dato, no lo inventes, úsalo tal cual):
grupo_activo_id: ${sesion.grupo_activo_id ?? 'ninguno'}
ciclo_escolar_id: ${sesion.ciclo_escolar_id ?? 'ninguno'}
alumnos_del_grupo_activo: ${JSON.stringify(sesion.alumnos_del_grupo_activo)}

ÚLTIMOS TURNOS DE LA CONVERSACIÓN (úsalos ÚNICAMENTE cuando una regla de este clasificador lo indique expresamente: resolver una confirmación (regla 13), reconocer una ficha o reporte académico recién entregado para editarlo (regla 3, AJUSTE), continuar un borrador o flujo previsto por las reglas (p. ej. regla 4) o heredar la fuente de datos de una referencia explícita al turno anterior (regla 23); no los uses para ninguna otra inferencia):
${historialReciente.length > 0 ? historialReciente.map((t) => `${t.role === 'user' ? 'MAESTRO' : 'ASISTENTE'}: ${t.content}`).join('\n') : '(sin turnos previos)'}${bloqueDocumento}${bloqueMencionado}${bloqueRespuestas}`;
}

// Bloque fijo cacheable → contexto variable; el mensaje del docente va en
// messages. Mismo contenido que antes, solo reordenado para que el prefijo
// fijo pueda leerse de la caché.
// Duración de la caché de las instrucciones (iguales para todos los
// docentes). 5 min por omisión; NIVEL0_CACHE_TTL=1h la extiende (escritura
// 2× en lugar de 1.25×): conviene solo si entre llamadas hay más pausas de
// 5–60 min que de más de 60 (ver scripts/indicadores-cache-nivel0.sql).
// Reversible: quitar la variable y redesplegar.
export const cacheInstruccionesNivel0 = (env: Record<string, string | undefined> = process.env): Anthropic.CacheControlEphemeral =>
  env.NIVEL0_CACHE_TTL === '1h' ? { type: 'ephemeral', ttl: '1h' } : { type: 'ephemeral' };

function construirSistema(sesion: SesionContexto, historialReciente: TurnoReciente[], documentoActivo?: DescriptorDocumento, documentoMencionado?: DescriptorDocumento, respuestasAnteriores: DescriptorDocumento[] = []): Anthropic.TextBlockParam[] {
  return [
    { type: 'text', text: INSTRUCCIONES_NIVEL0, cache_control: cacheInstruccionesNivel0() },
    { type: 'text', text: contextoNivel0(sesion, historialReciente, documentoActivo, documentoMencionado, respuestasAnteriores) },
  ];
}

// CAUSA RAÍZ de "el chat se queda esperando indefinidamente" tras
// generar un documento: esta era la ÚNICA llamada a Claude en todo el
// proyecto sin límite de tiempo explícito (compárese con las otras dos
// en app/api/chat/route.ts, que sí usan { timeout: TIMEOUT_ANTHROPIC_MS
// }). El Clasificador de Nivel 0 se llama en CADA mensaje con sesión
// real (ver app/api/chat/route.ts — ya no hay ningún filtro de
// palabras clave delante), así que este límite protege absolutamente
// todo el flujo, no solo un caso particular. Si esta llamada se quedaba
// esperando, la ruta completa de /api/chat nunca terminaba — el
// try/catch de quien la llama ya existía, pero nunca se disparaba
// porque nada la delataba como colgada.
const TIMEOUT_NIVEL0_MS = 12_000;

export const MAX_TOKENS_NIVEL0 = 1500;

// Respuesta determinista ante un fallo técnico de la clasificación: breve,
// sin segunda llamada al modelo grande, sin documentos, valoraciones ni
// acciones operativas (y sin forma de documento formal, así que nada se
// guarda en el historial). null si la clasificación es válida.
export const RESPUESTA_FALLO_CLASIFICACION = 'No pude procesar tu mensaje en este momento. ¿Puedes intentarlo de nuevo?';
// Créditos del proveedor agotados (categoría confirmada): repetir la solicitud
// seguirá fallando, así que no se invita a hacerlo. Sin detalles técnicos.
export const RESPUESTA_SERVICIO_NO_DISPONIBLE = 'El servicio de IA no está disponible temporalmente. Por favor, inténtalo más tarde.';
export function respuestaAnteFalloTecnico(c: Pick<ClasificacionNivel0, 'fallo_tecnico'>): string | null {
  if (!c.fallo_tecnico) return null;
  return c.fallo_tecnico.categoria === 'creditos' ? RESPUESTA_SERVICIO_NO_DISPONIBLE : RESPUESTA_FALLO_CLASIFICACION;
}

type ClienteClasificador = { messages: { create: (p: Anthropic.MessageCreateParamsNonStreaming, o?: { timeout?: number; signal?: AbortSignal; maxRetries?: number }) => Promise<Anthropic.Message> } };

// Reintento ante un error de llamada (lib/ia/erroresProveedor.ts): como
// máximo UNO, solo si es transitorio (conexión, tiempo agotado, 429, 5xx o
// sobrecarga — nunca saldo, autenticación, configuración o una solicitud
// inválida), respetando Retry-After y el presupuesto total, y cancelable.
// El SDK no reintenta por su cuenta (maxRetries: 0): los reintentos no se
// multiplican.
const PRESUPUESTO_NIVEL0_MS = 25_000;
const ESPERA_REINTENTO_DEFECTO_MS = 500;
const MINIMO_POR_INTENTO_MS = 3_000;
type Intento = { resultado: ClasificacionNivel0; reintento: { esperaMs: number } | null };

// Respaldo por fallo técnico: diagnóstico sin datos personales ni contenido
// (solo intento, motivo, stop_reason, longitud y tokens).
function falloTecnico(motivo: NonNullable<ClasificacionNivel0['fallo_tecnico']>['motivo'], r: Anthropic.Message | null, longitud: number, intento: number): ClasificacionNivel0 {
  const fallo = { motivo, stop_reason: r?.stop_reason ?? null, longitud, tokens_salida: r?.usage?.output_tokens ?? null };
  console.error(`[NIVEL0] fallo técnico intento=${intento} motivo=${fallo.motivo} stop_reason=${fallo.stop_reason} longitud=${fallo.longitud} tokens_entrada=${r?.usage?.input_tokens ?? null} tokens_salida=${fallo.tokens_salida}`);
  return { ...FALLBACK, fallo_tecnico: fallo };
}

// Modelo del motor vigente (lib/ia/modelos.ts, MOTOR_IA); mismo contrato,
// mismo prompt y sin razonamiento en ambos perfiles.
const modeloNivel0 = () => motorIA().clasificacion.modelo;
// Salida estructurada nativa no aplicable aquí: el contrato tiene 20 campos
// anulables de tipo libre (cadena, número u objeto | null) y la API limita a
// 16 los parámetros con tipos unión. Por eso, ante un JSON inválido (y solo
// ante eso) se repite UNA vez la misma llamada, con el mismo mensaje y
// contexto; ningún otro fallo se reintenta.
export const INTENTOS_NIVEL0 = 2;
export async function clasificarNivel0(
  mensaje: string,
  sesion: SesionContexto,
  historialReciente: TurnoReciente[] = [],
  cliente: ClienteClasificador = client,
  // Cancelación de la petición (ver lib/chat/cancelacionChat.ts): nunca se
  // convierte en fallo técnico ni en reintento.
  señal?: AbortSignal,
  // Descriptor del documento activo (referente), nunca su texto completo.
  documentoActivo?: DescriptorDocumento,
  // Descriptor del documento que el mensaje parece nombrar (regla 30).
  documentoMencionado?: DescriptorDocumento,
  // Regla 34: descriptores de las respuestas anteriores del asistente (la más
  // reciente primero), leídas por el servidor; solo sin documento activo.
  respuestasAnteriores: DescriptorDocumento[] = []
): Promise<ClasificacionNivel0> {
  const respuestas = documentoActivo ? [] : respuestasAnteriores.slice(0, MAX_RESPUESTAS_REFERENTE);
  const parametros: Anthropic.MessageCreateParamsNonStreaming = {
    model: modeloNivel0(),
    max_tokens: MAX_TOKENS_NIVEL0,
    system: construirSistema(sesion, historialReciente, documentoActivo, documentoMencionado, respuestas),
    messages: [{ role: 'user', content: mensaje }],
  };
  const inicio = Date.now();
  let resultado = FALLBACK;
  for (let intento = 1; intento <= INTENTOS_NIVEL0; intento++) {
    if (señal?.aborted) throw new CancelacionChat(intento === 1 ? 'antes_de_nivel0' : 'nivel0_reintento');
    const restante = PRESUPUESTO_NIVEL0_MS - (Date.now() - inicio);
    const r = await intentarClasificacion(parametros, cliente, intento, señal, Math.min(TIMEOUT_NIVEL0_MS, restante));
    resultado = r.resultado;
    if (intento === INTENTOS_NIVEL0 || (resultado.fallo_tecnico?.motivo !== 'json_invalido' && !r.reintento)) break;
    if (r.reintento) {
      const espera = r.reintento.esperaMs;
      if (Date.now() - inicio + espera + MINIMO_POR_INTENTO_MS > PRESUPUESTO_NIVEL0_MS) {
        console.error(`[NIVEL0] sin reintento: la espera (${espera}ms) excede el presupuesto`);
        break;
      }
      if (!(await esperarCancelable(espera, señal))) throw new CancelacionChat('nivel0_reintento');
    }
  }
  const { clasificacion, ajuste } = conciliarDocumentoActivo(resultado, Boolean(documentoActivo), respuestas.length);
  if (documentoActivo || ajuste || clasificacion.respuesta_previa) console.log(`[NIVEL0] relacion_documento=${clasificacion.relacion_documento_activo ?? '-'} intencion=${clasificacion.intencion_principal}${clasificacion.respuesta_previa ? ` respuesta_previa=${clasificacion.respuesta_previa} formatos=${formatosPedidos(clasificacion).join('+') || '-'}` : ''}${ajuste ? ` conciliada=${ajuste}` : ''}`);
  return clasificacion;
}

async function intentarClasificacion(parametros: Anthropic.MessageCreateParamsNonStreaming, cliente: ClienteClasificador, intento: number, señal: AbortSignal | undefined, timeout: number): Promise<Intento> {
  let respuesta: Anthropic.Message | null = null;
  const inicio = Date.now();
  try {
    respuesta = await cliente.messages.create(parametros, { timeout, maxRetries: 0, ...(señal ? { signal: señal } : {}) });
  } catch (e) {
    if (señal?.aborted) throw new CancelacionChat('nivel0');
    // Estado HTTP, tipo de error y request ID del proveedor; nunca contenido.
    const detalle = detalleErrorProveedor(e);
    const reintentable = debeReintentarProveedor(e, detalle.categoria);
    console.error(`[NIVEL0] fallo técnico intento=${intento} motivo=error_llamada ${lineaDetalleError(detalle)} reintentable=${reintentable} ms=${Date.now() - inicio}`);
    return {
      resultado: { ...FALLBACK, fallo_tecnico: { motivo: 'error_llamada', stop_reason: null, longitud: 0, tokens_salida: null, categoria: detalle.categoria } },
      reintento: reintentable ? { esperaMs: detalle.esperaSugeridaMs ?? ESPERA_REINTENTO_DEFECTO_MS } : null,
    };
  }

  // Observabilidad sin contenido: intento, modelo, duración y tokens.
  const u = respuesta.usage;
  console.log(`[NIVEL0_USO] intento=${intento} modelo=${respuesta.model || parametros.model} ms=${Date.now() - inicio} entrada=${u?.input_tokens ?? null} salida=${u?.output_tokens ?? null} cache_lectura=${u?.cache_read_input_tokens ?? 0} cache_escritura=${u?.cache_creation_input_tokens ?? 0} stop=${respuesta.stop_reason ?? null}`);
  const bloque = respuesta.content.find((b) => b.type === 'text');
  if (!bloque || bloque.type !== 'text') return { resultado: falloTecnico('sin_texto', respuesta, 0, intento), reintento: null };
  const limpio = bloque.text.replace(/```json|```/g, '').trim();
  let parsed: ClasificacionNivel0;
  try {
    parsed = JSON.parse(limpio) as ClasificacionNivel0;
  } catch {
    return { resultado: falloTecnico('json_invalido', respuesta, limpio.length, intento), reintento: null };
  }
  // Validación mínima de forma, para no confiar ciegamente en el JSON del modelo
  if (!parsed || typeof parsed !== 'object' || !parsed.intencion_principal || typeof parsed.nivel_ejecucion !== 'number'
    || (parsed.entidades_resueltas != null && typeof parsed.entidades_resueltas !== 'object')) {
    return { resultado: falloTecnico('forma_invalida', respuesta, limpio.length, intento), reintento: null };
  }
  // fallo_tecnico solo lo asigna el código.
  delete parsed.fallo_tecnico;
  return { resultado: normalizarClasificacion(parsed), reintento: null };
}

// El modelo responde en formato compacto (omite lo que no aplica): se
// reconstruye de forma determinista el contrato completo de siempre. Un
// campo ausente o null toma el valor de FALLBACK (null, false, [] o el
// default de entidades_resueltas); los consumidores no notan el cambio.
// Forma estricta de la referencia normativa; cualquier otra cosa → null.
function referenciaNormativaValida(v: unknown): ClasificacionNivel0['referencia_normativa'] {
  if (!v || typeof v !== 'object') return null
  const x = v as Record<string, unknown>
  if (x.tipo === 'ordinal' && Number.isInteger(x.n) && (x.n as number) >= 1 && (x.n as number) <= 20) return { tipo: 'ordinal', n: x.n as number }
  if (x.tipo === 'anafora') return { tipo: 'anafora' }
  if (x.tipo === 'nombre' && typeof x.texto === 'string' && x.texto.trim() && x.texto.length <= 200) return { tipo: 'nombre', texto: x.texto.trim() }
  return null
}

// Forma estricta del perfil del contenido; tipos desconocidos se descartan.
// Alcance de una edición: forma acotada. Ausente → null (no informado); un
// alcance presente pero mal formado → sin cambios identificables (la ruta pide
// aclaración: una edición parcial ambigua nunca se vuelve completa).
const OPERACIONES_EDICION = ['sustituir', 'reformular', 'ampliar', 'resumir', 'corregir', 'eliminar', 'mover', 'agregar', 'actualizar'] as const;
const ASPECTOS_EDICION = ['enunciado', 'opciones', 'clave', 'explicacion'] as const;
// Sk.Rn: pregunta n de la sección Sk cuando la numeración se reinicia por sección
// (el mapa lo explica en su leyenda; lectura central en verificacion/reactivos).
const ID_UNIDAD = /^(?:documento|S\d{1,3}(?:\.P\d{1,3})?|(?:S\d{1,3}\.)?R\d{1,3}(?:\.clave)?)$/;
export const RESPUESTAS_ACLARACION = ['elige', 'duda', 'cancela'] as const;
export type RespuestaAclaracion = (typeof RESPUESTAS_ACLARACION)[number];
export const ELEMENTOS_REFERIDOS = ['pregunta', 'ejercicio', 'paso', 'opcion', 'respuesta', 'explicacion'] as const;
function referenciaValida(v: unknown): ReferenciaUnidad | null {
  if (!v || typeof v !== 'object') return null;
  const o = v as Record<string, unknown>;
  const numero = Number.isInteger(o.numero) && (o.numero as number) >= 1 && (o.numero as number) <= 99 ? o.numero as number : null;
  const seccion = typeof o.seccion === 'string' && o.seccion.trim() && o.seccion.length <= 80 ? o.seccion.trim() : null;
  const elemento = (ELEMENTOS_REFERIDOS as readonly unknown[]).includes(o.elemento) ? o.elemento as ReferenciaUnidad['elemento'] : null;
  return numero !== null || seccion !== null ? { numero, seccion, elemento } : null;
}
export function alcanceValido(v: unknown): AlcanceEdicion | null {
  if (v === null || v === undefined) return null;
  const vacio: AlcanceEdicion = { cambios: [] };
  if (typeof v !== 'object' || !Array.isArray((v as { cambios?: unknown }).cambios)) return vacio;
  const cambios: AlcanceEdicion['cambios'] = [];
  for (const c of (v as { cambios: unknown[] }).cambios.slice(0, 12)) {
    if (!c || typeof c !== 'object') return vacio;
    const x = c as Record<string, unknown>;
    if (!(OPERACIONES_EDICION as readonly unknown[]).includes(x.operacion)) return vacio;
    // Referencia semántica del docente (número, sección, elemento) cuando no hay
    // un identificador inequívoco: la resuelve el servidor contra el documento.
    const referencia = referenciaValida(x.referencia);
    if (!Array.isArray(x.objetivo) || (!x.objetivo.length && !referencia) || x.objetivo.length > 30 || x.objetivo.some((id) => typeof id !== 'string' || !ID_UNIDAD.test(id))) return vacio;
    const aspecto = x.aspecto === null || x.aspecto === undefined ? null : (ASPECTOS_EDICION as readonly unknown[]).includes(x.aspecto) ? x.aspecto as AlcanceEdicion['cambios'][number]['aspecto'] : undefined;
    if (aspecto === undefined) return vacio;
    const d = x.destino as Record<string, unknown> | null | undefined;
    const destino = d && typeof d === 'object' ? { ...(typeof d.antesDe === 'string' && ID_UNIDAD.test(d.antesDe) ? { antesDe: d.antesDe } : {}), ...(typeof d.despuesDe === 'string' && ID_UNIDAD.test(d.despuesDe) ? { despuesDe: d.despuesDe } : {}) } : null;
    const cantidad = Number.isInteger(x.cantidad) && (x.cantidad as number) > 0 && (x.cantidad as number) <= 20 ? x.cantidad as number : null;
    const total = typeof x.total === 'number' && Number.isFinite(x.total) && x.total > 0 && x.total <= 1000 ? x.total : null;
    const aspectos = Array.isArray(x.aspectos) ? x.aspectos.filter((a): a is NonNullable<AlcanceEdicion['cambios'][number]['aspecto']> => (ASPECTOS_EDICION as readonly unknown[]).includes(a)) : null;
    if (Array.isArray(x.aspectos) && aspectos!.length !== x.aspectos.length) return vacio;
    const protegidas = Array.isArray(x.opciones_protegidas) ? x.opciones_protegidas.map((l) => (typeof l === 'string' ? l.trim().toLowerCase().replace(/[^a-e]/g, '') : '')) : null;
    if (protegidas && protegidas.some((l) => l.length !== 1)) return vacio;
    // Valores explícitos del docente (literales de su mensaje; el servidor los valida).
    const literal = (y: unknown) => (typeof y === 'string' && y.trim() && y.length <= 300 ? y.trim() : null);
    const opcion = typeof x.opcion === 'string' && /^\(?[a-h]\)?$/i.test(x.opcion.trim()) ? x.opcion.trim().replace(/[()]/g, '').toLowerCase() : null;
    const valorNuevo = literal(x.valor_nuevo), valorAnterior = literal(x.valor_anterior);
    cambios.push({ operacion: x.operacion as AlcanceEdicion['cambios'][number]['operacion'], objetivo: x.objetivo as string[], aspecto, ...(aspectos?.length ? { aspectos: [...new Set(aspectos)] } : {}), ...(protegidas?.length ? { opciones_protegidas: [...new Set(protegidas)] } : {}), ...(opcion ? { opcion } : {}), ...(valorNuevo ? { valor_nuevo: valorNuevo } : {}), ...(valorAnterior ? { valor_anterior: valorAnterior } : {}), destino: destino && Object.keys(destino).length ? destino : null, cantidad, ...(total !== null ? { total } : {}), ...(referencia && !(x.objetivo as string[]).length ? { referencia } : {}) });
  }
  return { cambios, ...((v as { referencia_version_anterior?: unknown }).referencia_version_anterior === true ? { referencia_version_anterior: true } : {}) };
}

function perfilValido(v: unknown): PerfilContenido | null {
  if (!v || typeof v !== 'object') return null;
  const x = v as { tipos?: unknown; riesgo?: unknown };
  const tipos = Array.isArray(x.tipos) ? [...new Set(x.tipos.filter((t): t is TipoContenido => (TIPOS_CONTENIDO as readonly unknown[]).includes(t)))] : [];
  if (!tipos.length || !(RIESGOS_CONTENIDO as readonly unknown[]).includes(x.riesgo)) return null;
  return { tipos, riesgo: x.riesgo as PerfilContenido['riesgo'] };
}

function normalizarDocumentoReferido(v: unknown): DocumentoReferido | null {
  if (!v || typeof v !== 'object') return null;
  const o = v as Record<string, unknown>;
  const tipo = (TIPOS_DOCUMENTO_REFERIDO as readonly unknown[]).includes(o.tipo) ? o.tipo as DocumentoReferido['tipo'] : null;
  const nombre = typeof o.nombre === 'string' && o.nombre.trim() ? o.nombre.trim().slice(0, 200) : null;
  const ordinal = typeof o.ordinal === 'number' && Number.isInteger(o.ordinal) && (o.ordinal === -1 || (o.ordinal >= 1 && o.ordinal <= 50)) ? o.ordinal : null;
  const origen = (ORIGENES_DOCUMENTO_REFERIDO as readonly unknown[]).includes(o.origen) && (tipo === 'planeacion' || tipo === null) && !ordinal ? o.origen as OrigenDocumentoReferido : null;
  return tipo || nombre || ordinal ? { tipo, nombre, ordinal, ...(origen ? { origen } : {}) } : null;
}

// Todas las intenciones del contrato (el tipo obliga a que estén completas).
const INTENCIONES_NIVEL0 = ['consultar_asistencia', 'registrar_asistencia', 'marcar_asistencia_individual', 'consultar_asistencia_grupo', 'consultar_apoyo', 'consultar_documentos', 'consultar_calendario', 'ficha_descriptiva', 'reporte_evaluacion_alumno', 'reporte_evaluacion_grupo', 'ajustar_documento_academico', 'planeacion_generar', 'planeacion_consultar', 'consultar_alumno_lista', 'navegar_alumno_lista', 'consultar_incidencias_alumno', 'navegar_lista_filtrada', 'actualizar_perfil_docente', 'registrar_incidencia', 'consultar_resultados_alumno', 'consultar_resultados_grupo', 'conversacion_general', 'editar_documento_activo', 'entregar_documento_activo', 'intencion_no_reconocida'] as const satisfies readonly IntencionNivel0[];
type FaltanIntenciones = Exclude<IntencionNivel0, (typeof INTENCIONES_NIVEL0)[number]>;
const _intencionesCompletas: FaltanIntenciones extends never ? true : never = true;
void _intencionesCompletas;
const INTENCIONES_NIVEL0_VALIDAS = new Set<string>(INTENCIONES_NIVEL0);
// Formatos del mismo resultado: los válidos, sin repetir, con el principal primero.
// Todos los formatos de archivo que pidió el docente para el resultado del
// turno (regla 32), también para un documento NUEVO (sin formato del documento
// activo): el del documento activo primero, sin repetir ni inventar.
export function formatosPedidos(c: Pick<ClasificacionNivel0, 'formato_documento_activo' | 'formatos_documento'>): FormatoDocumentoActivo[] {
  const lista = [c.formato_documento_activo, ...(Array.isArray(c.formatos_documento) ? c.formatos_documento : [])].filter((f): f is FormatoDocumentoActivo => (FORMATOS_DOCUMENTO_ACTIVO as readonly unknown[]).includes(f));
  return [...new Set(lista)];
}
export function formatosDelResultado(c: Pick<ClasificacionNivel0, 'formato_documento_activo' | 'formatos_documento'>): FormatoDocumentoActivo[] {
  if (!c.formato_documento_activo) return [];
  const lista = [c.formato_documento_activo, ...(c.formatos_documento ?? [])].filter((f) => (FORMATOS_DOCUMENTO_ACTIVO as readonly unknown[]).includes(f));
  return [...new Set(lista)];
}
// Solicitudes adicionales con forma válida: intención conocida y distinta de
// una mera repetición, campos del contrato (sin anidar otras adicionales).
function solicitudesAdicionalesValidas(v: unknown, principal: Partial<ClasificacionNivel0>): SolicitudAdicional[] {
  if (!Array.isArray(v)) return [];
  const vistas = new Set<string>();
  const firma = (i: unknown, campos: Record<string, unknown>) => JSON.stringify([i, campos.categoria_asistencia_grupo ?? null, campos.nivel_detalle_asistencia_grupo ?? null, campos.entidades_resueltas ?? null, campos.tipo_consulta_planeacion ?? null, campos.nombre_planeacion_consulta ?? null]);
  vistas.add(firma(principal.intencion_principal, principal as Record<string, unknown>));
  const r: SolicitudAdicional[] = [];
  for (const x of v) {
    if (!x || typeof x !== 'object' || r.length >= MAX_SOLICITUDES_ADICIONALES) continue;
    const { intencion, depende_de_principal, descripcion, ...resto } = x as Record<string, unknown>;
    if (typeof intencion !== 'string' || !INTENCIONES_NIVEL0_VALIDAS.has(intencion) || intencion === 'intencion_no_reconocida') continue;
    const campos: Record<string, unknown> = {};
    for (const [k, val] of Object.entries(resto)) if (k in FALLBACK && k !== 'intencion_principal' && k !== 'solicitudes_adicionales' && k !== 'formatos_documento') campos[k] = val;
    const f = firma(intencion, campos);
    if (vistas.has(f)) continue;
    vistas.add(f);
    r.push({ intencion: intencion as IntencionNivel0, depende_de_principal: depende_de_principal === true, descripcion: typeof descripcion === 'string' ? descripcion.trim().slice(0, MAX_DESCRIPCION_SOLICITUD) : '', campos: campos as Partial<ClasificacionNivel0> });
  }
  return r;
}

// Lo que no cabe en las adicionales: las etiquetas que dio el modelo y, si
// devolvió más adicionales que el máximo, las descripciones de las sobrantes.
// Nada que exceda el límite desaparece sin decirse.
function solicitudesExcedentes(p: Partial<ClasificacionNivel0>): string[] {
  const etiqueta = (t: unknown) => (typeof t === 'string' && t.trim() ? t.trim().replace(/\s+/g, ' ').slice(0, MAX_ETIQUETA_EXCEDENTE) : null)
  const validas = Array.isArray(p.solicitudes_adicionales) ? (p.solicitudes_adicionales as unknown[]).filter((x) => x && typeof x === 'object' && INTENCIONES_NIVEL0_VALIDAS.has(String((x as { intencion?: unknown }).intencion))) : []
  const sobrantes = validas.slice(MAX_SOLICITUDES_ADICIONALES).map((x) => etiqueta((x as { descripcion?: unknown }).descripcion) ?? 'otra solicitud')
  const delModelo = Array.isArray(p.solicitudes_excedentes) ? (p.solicitudes_excedentes as unknown[]).map(etiqueta).filter((x): x is string => !!x) : []
  const todas = [...new Set([...delModelo, ...sobrantes])]
  // Más de las que caben, o el modelo indicó que hay otras: se dice que hay más.
  const hayMas = todas.length > MAX_SOLICITUDES_EXCEDENTES || (p.mas_excedentes === true && todas.length > 0)
  if (!hayMas) return todas
  return [...todas.slice(0, todas.length > MAX_SOLICITUDES_EXCEDENTES ? MAX_SOLICITUDES_EXCEDENTES - 1 : MAX_SOLICITUDES_EXCEDENTES), EXCEDENTES_NO_ENUMERADOS]
}

export function normalizarClasificacion(p: Partial<ClasificacionNivel0>): ClasificacionNivel0 {
  const r: Record<string, unknown> = { ...FALLBACK, ...p };
  for (const [k, v] of Object.entries(FALLBACK)) if (r[k] === null || r[k] === undefined) r[k] = v;
  const e: Record<string, unknown> = { ...FALLBACK.entidades_resueltas, ...(p.entidades_resueltas ?? {}) };
  for (const [k, v] of Object.entries(FALLBACK.entidades_resueltas)) if (e[k] === null || e[k] === undefined) e[k] = v;
  r.entidades_resueltas = e;
  // Valor desconocido del modelo → 'dato' (la herramienta responde sola).
  if (!(PROPOSITOS_RESPUESTA as readonly unknown[]).includes(r.proposito_respuesta)) r.proposito_respuesta = 'dato';
  r.referencia_turno_anterior = r.referencia_turno_anterior === true;
  r.consulta_normativa = r.consulta_normativa === true;
  r.referencia_normativa = referenciaNormativaValida(r.referencia_normativa);
  if (!(FORMATOS_DOCUMENTO_ACTIVO as readonly unknown[]).includes(r.formato_documento_activo)) r.formato_documento_activo = null;
  if (!(RELACIONES_DOCUMENTO_ACTIVO as readonly unknown[]).includes(r.relacion_documento_activo)) r.relacion_documento_activo = null;
  r.intencion_fuentes = Array.isArray(r.intencion_fuentes) ? [...new Set((r.intencion_fuentes as unknown[]).filter((x): x is IntencionFuente => (INTENCIONES_FUENTES as readonly unknown[]).includes(x)))] : [];
  r.solicita_documento = r.solicita_documento === true;
  if (!(VERSIONES_OBJETIVO as readonly unknown[]).includes(r.version_objetivo)) r.version_objetivo = null;
  r.documento_referido = normalizarDocumentoReferido(r.documento_referido);
  r.respuesta_aclaracion = (RESPUESTAS_ACLARACION as readonly unknown[]).includes(r.respuesta_aclaracion) ? r.respuesta_aclaracion : null;
  r.mostrar_version = r.mostrar_version === true && (!!r.version_objetivo || !!r.documento_referido);
  r.perfil_contenido = perfilValido(r.perfil_contenido);
  r.alcance_edicion = alcanceValido(p.alcance_edicion);
  r.formatos_documento = formatosPedidos(r as Pick<ClasificacionNivel0, 'formato_documento_activo' | 'formatos_documento'>);
  r.respuesta_previa = r.respuesta_previa === 'ambigua' || (Number.isInteger(r.respuesta_previa) && (r.respuesta_previa as number) >= 1 && (r.respuesta_previa as number) <= MAX_RESPUESTAS_REFERENTE) ? r.respuesta_previa : null;
  r.solicitudes_adicionales = solicitudesAdicionalesValidas(p.solicitudes_adicionales, p);
  r.solicitudes_excedentes = solicitudesExcedentes(p);
  // Ya reflejado en la lista (EXCEDENTES_NO_ENUMERADOS): el campo queda booleano.
  r.mas_excedentes = (r.solicitudes_excedentes as string[]).includes(EXCEDENTES_NO_ENUMERADOS);
  r.cambia_proposito = p.cambia_proposito === true;
  r.descripcion_principal = ((r.solicitudes_adicionales as unknown[]).length || (r.solicitudes_excedentes as unknown[]).length) && typeof p.descripcion_principal === 'string' && p.descripcion_principal.trim() ? p.descripcion_principal.trim().slice(0, MAX_DESCRIPCION_SOLICITUD) : null;
  return r as unknown as ClasificacionNivel0;
}

// Conciliación determinista de la regla 24 (sin IA): la relación explícita
// con el documento activo gobierna las intenciones editar/entregar; la sola
// existencia de un documento activo nunca convierte un mensaje en edición.
//   - Sin documento activo: nunca editar ni entregar (→ conversación).
//   - Relación "nuevo", "deriva", "consulta", "restaura" o "sin_relacion": nunca editar ni entregar.
//   - "modifica" con intención de entregar → editar; "entrega" con intención
//     de editar → entregar (la relación explícita decide).
//   - Relación omitida con documento activo: se deriva de la intención.
// Las demás intenciones no se tocan: una relación nunca escala hacia una
// edición. ajuste: motivo de la corrección (para el registro) o null.
const esIntencionDocumentoActivo = (i: string) => i === 'editar_documento_activo' || i === 'entregar_documento_activo';
// El alcance solo acompaña a una edición del documento activo.
export function conciliarDocumentoActivo(c: ClasificacionNivel0, hayDocumentoActivo: boolean, respuestasAnteriores = 0): { clasificacion: ClasificacionNivel0; ajuste: string | null } {
  const r = conciliarRelacion(c, hayDocumentoActivo, respuestasAnteriores);
  return r.clasificacion.intencion_principal === 'editar_documento_activo' || !r.clasificacion.alcance_edicion ? r : { ...r, clasificacion: { ...r.clasificacion, alcance_edicion: null } };
}
function conciliarRelacion(c0: ClasificacionNivel0, hayDocumentoActivo: boolean, respuestasAnteriores: number): { clasificacion: ClasificacionNivel0; ajuste: string | null } {
  if (c0.fallo_tecnico) return { clasificacion: c0, ajuste: null };
  // Regla 34: una respuesta anterior es referente de una ENTREGA o de una
  // MODIFICACIÓN sin documento activo, solo si existe entre las que se ofrecieron.
  const respuestaValida = !hayDocumentoActivo && esIntencionDocumentoActivo(c0.intencion_principal) && (c0.respuesta_previa === 'ambigua' ? respuestasAnteriores > 0 : typeof c0.respuesta_previa === 'number' && c0.respuesta_previa <= respuestasAnteriores);
  const c = respuestaValida ? c0 : { ...c0, respuesta_previa: null };
  if (respuestaValida) return { clasificacion: c.intencion_principal === 'entregar_documento_activo'
    ? { ...c, relacion_documento_activo: 'entrega', nivel_ejecucion: 1, requiere_ia: false, requiere_contexto_memoria: false, alcance_edicion: null }
    : { ...c, relacion_documento_activo: 'modifica', nivel_ejecucion: 4, requiere_ia: true, requiere_contexto_memoria: true }, ajuste: null };
  const conversar = (relacion: RelacionDocumentoActivo | null): ClasificacionNivel0 => ({ ...c, intencion_principal: 'conversacion_general', nivel_ejecucion: 3, requiere_ia: true, requiere_contexto_memoria: true, formato_documento_activo: null, relacion_documento_activo: relacion });
  if (!hayDocumentoActivo) {
    if (esIntencionDocumentoActivo(c.intencion_principal)) return { clasificacion: { ...conversar(null), referente_no_resuelto: c.intencion_principal === 'editar_documento_activo' ? 'modifica' : 'entrega' }, ajuste: 'sin_documento_activo' };
    return { clasificacion: { ...c, relacion_documento_activo: null, formato_documento_activo: null }, ajuste: null };
  }
  const relacion = c.relacion_documento_activo ?? (c.intencion_principal === 'editar_documento_activo' ? 'modifica' : c.intencion_principal === 'entregar_documento_activo' ? 'entrega' : 'sin_relacion');
  if ((relacion === 'nuevo' || relacion === 'deriva' || relacion === 'consulta' || relacion === 'restaura' || relacion === 'sin_relacion') && esIntencionDocumentoActivo(c.intencion_principal)) return { clasificacion: conversar(relacion), ajuste: `relacion_${relacion}` };
  if (relacion === 'modifica' && c.intencion_principal === 'entregar_documento_activo') return { clasificacion: { ...c, intencion_principal: 'editar_documento_activo', nivel_ejecucion: 4, requiere_ia: true, requiere_contexto_memoria: true, relacion_documento_activo: relacion }, ajuste: 'entrega_a_modifica' };
  if (relacion === 'entrega' && c.intencion_principal === 'editar_documento_activo') return { clasificacion: { ...c, intencion_principal: 'entregar_documento_activo', nivel_ejecucion: 1, requiere_ia: false, requiere_contexto_memoria: false, relacion_documento_activo: relacion }, ajuste: 'modifica_a_entrega' };
  const formato = esIntencionDocumentoActivo(c.intencion_principal) ? c.formato_documento_activo : null;
  return { clasificacion: { ...c, relacion_documento_activo: relacion, formato_documento_activo: formato }, ajuste: null };
}
