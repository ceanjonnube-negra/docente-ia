-- Telemetría del Chat: intención clasificada del turno y su origen.
--
-- Solo en la fila del turno (tipo 'turno'). Catálogo CERRADO: las mismas
-- intenciones de Nivel 0 (INTENCIONES_TELEMETRIA en
-- lib/asistente/telemetriaUso.ts; agregar una intención exige otra
-- migración). Origen: 'modelo' (Nivel 0), 'determinista' (detectores de la
-- cadena previa, sin llamada de IA) o 'fallback' (respaldo ante un fallo
-- técnico del clasificador). Sin contenido ni datos personales.

begin;

alter table public.uso_ia_chat
  add column intencion text check (intencion is null or intencion in (
    'consultar_asistencia', 'registrar_asistencia', 'marcar_asistencia_individual', 'consultar_asistencia_grupo',
    'consultar_apoyo', 'consultar_documentos', 'consultar_calendario', 'ficha_descriptiva',
    'reporte_evaluacion_alumno', 'reporte_evaluacion_grupo', 'ajustar_documento_academico', 'planeacion_generar',
    'planeacion_consultar', 'consultar_alumno_lista', 'navegar_alumno_lista', 'consultar_incidencias_alumno',
    'navegar_lista_filtrada', 'actualizar_perfil_docente', 'registrar_incidencia', 'consultar_resultados_alumno',
    'consultar_resultados_grupo', 'conversacion_general', 'editar_documento_activo', 'entregar_documento_activo',
    'intencion_no_reconocida')),
  add column origen_clasificacion text check (origen_clasificacion is null or origen_clasificacion in ('modelo', 'determinista', 'fallback')),
  add constraint uso_ia_chat_clasificacion_solo_turno check ((intencion is null and origen_clasificacion is null) or (tipo = 'turno' and intencion is not null and origen_clasificacion is not null));

create index uso_ia_chat_dia_intencion on public.uso_ia_chat (dia, intencion, origen_clasificacion) where tipo = 'turno';

commit;
