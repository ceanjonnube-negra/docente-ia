-- Hito 4 — numeración visible de valoraciones por identidad académica.
--
-- identidad_academica = el mismo documento lógico para el docente (docente,
-- grupo, ciclo, sujeto, tipo y alcance): fuente del número visible.
-- clave (+ huella de evidencias) = compatibilidad y reutilización: decide si
-- una valoración puede reutilizarse o ajustarse. Hasta ahora el número se
-- contaba por clave, así que un cambio de evidencias o de datos del alumno
-- (nueva clave) reiniciaba la versión en 1. Ahora:
--   - candado transaccional por identidad académica (antes por clave); se
--     conserva el orden privacidad → identidad;
--   - número = máximo de la identidad académica + 1, para valoraciones
--     nuevas (clave nueva) y para ajustes;
--   - sin cambios: reutilización idempotente de la misma clave, ajuste solo
--     sobre la misma clave (basada_en_id, ajuste_docente) y protección
--     contra versiones desactualizadas (por clave).
-- Sin índice único nuevo: la atomicidad la da el candado por identidad
-- (hay datos históricos con números repetidos en una identidad).
--
-- REVERSIÓN: volver a crear la función con la definición de
-- 20261203000000_valoraciones_pedagogicas.sql (create or replace) y sus mismos
-- revoke/grant. No toca datos.

begin;

do $$
begin
  if to_regprocedure('public.registrar_valoracion_pedagogica(uuid, jsonb, uuid, bigint)') is null then
    raise exception 'PRECONDICION_FALLIDA: falta registrar_valoracion_pedagogica.';
  end if;
  if (select md5(p.prosrc) from pg_catalog.pg_proc p where p.oid = 'public.registrar_valoracion_pedagogica(uuid, jsonb, uuid, bigint)'::regprocedure) <> '4f451b47a8ac09354a3faffc1f0df9a1' then
    raise exception 'PRECONDICION_FALLIDA: registrar_valoracion_pedagogica difiere de la versión de 20261203000000.';
  end if;
end;
$$;

create or replace function public.registrar_valoracion_pedagogica(p_docente_id uuid, p_contenido jsonb, p_basada_en_id uuid default null, p_version_privacidad bigint default null)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_id jsonb := p_contenido->'identidad';
  v_fila public.valoraciones_pedagogicas;
  v_base public.valoraciones_pedagogicas;
  v_existente public.valoraciones_pedagogicas;
  v_ultimo integer;
  v_privacidad bigint;
  v_identidad text;
  v_max_identidad integer;
begin
  if p_docente_id is null or jsonb_typeof(p_contenido) is distinct from 'object' or jsonb_typeof(v_id) is distinct from 'object' then
    raise exception 'VALORACION_INVALIDA: contenido o identidad ausentes.';
  end if;
  if (v_id->>'docenteId') is distinct from p_docente_id::text then
    raise exception 'VALORACION_INVALIDA: la valoración no pertenece al docente.';
  end if;

  v_fila.docente_id := p_docente_id;
  v_fila.grupo_id := (v_id->>'grupoId')::uuid;
  v_fila.ciclo_escolar_id := (v_id->>'cicloEscolarId')::uuid;
  v_fila.tipo := v_id->>'tipo';
  v_fila.alcance_tipo := v_id->'alcance'->>'tipo';
  v_fila.periodo_id := case when v_fila.alcance_tipo = 'periodo' then (v_id->'alcance'->>'id')::uuid end;
  if v_id->'sujeto'->>'tipo' = 'alumno' then
    v_fila.alumno_id := (v_id->'sujeto'->>'alumnoId')::uuid;
    v_fila.inscripcion_id := (v_id->'sujeto'->>'inscripcionId')::uuid;
  elsif (v_id->'sujeto'->>'tipo') is distinct from 'grupo' then
    raise exception 'VALORACION_INVALIDA: sujeto desconocido.';
  end if;
  v_fila.clave := p_contenido->>'clave';
  v_fila.huella_evidencias := v_id->>'huellaEvidencias';
  v_fila.version_esquema := (p_contenido->>'version')::integer;
  v_fila.origen := p_contenido->>'origen';
  v_fila.estado := p_contenido->>'estado';

  -- Integridad cruzada del contexto académico.
  if not exists (select 1 from public.grupos g where g.id = v_fila.grupo_id and g.docente_id = p_docente_id and g.ciclo_escolar_id = v_fila.ciclo_escolar_id) then
    raise exception 'VALORACION_INVALIDA: el grupo no pertenece al docente o al ciclo.';
  end if;
  if v_fila.inscripcion_id is not null and not exists (
    select 1 from public.inscripciones i where i.id = v_fila.inscripcion_id and i.grupo_id = v_fila.grupo_id and i.alumno_id = v_fila.alumno_id and i.ciclo_escolar_id = v_fila.ciclo_escolar_id) then
    raise exception 'VALORACION_INVALIDA: la inscripción no corresponde al alumno, grupo y ciclo.';
  end if;
  if v_fila.periodo_id is not null and not exists (
    select 1 from public.periodos_evaluacion p where p.id = v_fila.periodo_id and p.ciclo_escolar_id = v_fila.ciclo_escolar_id and p.docente_id = p_docente_id) then
    raise exception 'VALORACION_INVALIDA: el periodo no pertenece al docente o al ciclo.';
  end if;

  -- Privacidad grupal: mismo candado que el trigger de borrado de
  -- inscripciones, de modo que un borrado concurrente o se aplica antes (y
  -- aquí se detecta el cambio de versión) o después (y elimina esta fila).
  if v_fila.tipo = 'reporte_grupal' then
    if p_version_privacidad is null then
      raise exception 'VALORACION_INVALIDA: falta la versión de privacidad del grupo.';
    end if;
    perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('privacidad:' || v_fila.grupo_id::text || ':' || v_fila.ciclo_escolar_id::text, 0));
    select pv.version into v_privacidad from public.valoraciones_pedagogicas_privacidad pv
     where pv.grupo_id = v_fila.grupo_id and pv.ciclo_escolar_id = v_fila.ciclo_escolar_id;
    if coalesce(v_privacidad, 0) <> p_version_privacidad then
      raise exception using errcode = 'serialization_failure', message = 'VALORACION_PRIVACIDAD_CAMBIO: se eliminaron datos del grupo durante la generación.';
    end if;
  end if;

  -- Serializa la identidad académica (el mismo documento lógico para el
  -- docente; transacción breve: la IA ya terminó). Mismo texto que la
  -- columna generada identidad_academica. Una clave pertenece a una sola
  -- identidad, así que también serializa la misma clave. Orden de candados:
  -- privacidad (arriba) → identidad académica.
  v_identidad := v_fila.docente_id::text || ':' || v_fila.grupo_id::text || ':' || v_fila.ciclo_escolar_id::text || ':'
    || coalesce(v_fila.inscripcion_id::text, 'grupo') || ':' || v_fila.tipo || ':' || v_fila.alcance_tipo || ':' || coalesce(v_fila.periodo_id::text, '-');
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('valoracion:' || v_identidad, 0));
  -- Compatibilidad y reutilización: por clave (evidencias, esquema y
  -- preferencias). Numeración visible: por identidad académica, aunque la
  -- clave cambie (evidencias o datos nuevos no reinician la secuencia).
  select * into v_existente from public.valoraciones_pedagogicas v
   where v.docente_id = p_docente_id and v.clave = v_fila.clave order by v.numero desc limit 1;
  v_ultimo := v_existente.numero;
  select max(v.numero) into v_max_identidad from public.valoraciones_pedagogicas v
   where v.identidad_academica = v_identidad;

  if v_fila.origen in ('generada', 'evidencia_insuficiente') then
    if p_basada_en_id is not null then
      raise exception 'VALORACION_INVALIDA: una valoración inicial no tiene base.';
    end if;
    -- Otra solicitud la registró primero: se devuelve la existente
    -- (idempotente), solo si es del mismo contexto académico completo.
    if v_ultimo is not null then
      if v_existente.grupo_id <> v_fila.grupo_id or v_existente.ciclo_escolar_id <> v_fila.ciclo_escolar_id
         or v_existente.inscripcion_id is distinct from v_fila.inscripcion_id or v_existente.alumno_id is distinct from v_fila.alumno_id
         or v_existente.tipo <> v_fila.tipo or v_existente.alcance_tipo <> v_fila.alcance_tipo
         or v_existente.periodo_id is distinct from v_fila.periodo_id or v_existente.huella_evidencias <> v_fila.huella_evidencias
         or v_existente.version_esquema <> v_fila.version_esquema then
        raise exception 'VALORACION_INVALIDA: la clave corresponde a otro contexto académico.';
      end if;
      return jsonb_build_object('resultado', 'existente', 'valoracion', v_existente.contenido);
    end if;
    v_fila.numero := coalesce(v_max_identidad, 0) + 1;
  else
    select * into v_base from public.valoraciones_pedagogicas v where v.id = p_basada_en_id;
    -- La base debe compartir el contexto académico completo y las mismas
    -- evidencias, esquema y preferencias (misma clave).
    if v_base.id is null or v_base.docente_id <> p_docente_id or v_base.grupo_id <> v_fila.grupo_id
       or v_base.ciclo_escolar_id <> v_fila.ciclo_escolar_id or v_base.inscripcion_id is distinct from v_fila.inscripcion_id
       or v_base.alumno_id is distinct from v_fila.alumno_id or v_base.tipo <> v_fila.tipo
       or v_base.alcance_tipo <> v_fila.alcance_tipo or v_base.periodo_id is distinct from v_fila.periodo_id
       or v_base.clave <> v_fila.clave or v_base.huella_evidencias <> v_fila.huella_evidencias
       or v_base.version_esquema <> v_fila.version_esquema then
      raise exception 'VALORACION_INVALIDA: la versión base no corresponde al mismo contexto académico.';
    end if;
    if v_base.estado <> 'completa' or v_fila.estado <> 'completa' then
      raise exception 'VALORACION_INVALIDA: solo se ajustan valoraciones completas.';
    end if;
    if v_base.numero <> v_ultimo then
      return jsonb_build_object('resultado', 'desactualizada', 'valoracion', v_existente.contenido);
    end if;
    -- Aceptación sin cambios: el texto debe ser idéntico al de la base.
    if v_fila.origen = 'revision_docente' and (
         (p_contenido->'interpretaciones') is distinct from (v_base.contenido->'interpretaciones')
      or (p_contenido->'recomendaciones') is distinct from (v_base.contenido->'recomendaciones')) then
      raise exception 'VALORACION_INVALIDA: una revisión sin cambios no puede modificar el texto.';
    end if;
    v_fila.numero := coalesce(v_max_identidad, 0) + 1;
    v_fila.basada_en_id := v_base.id;
  end if;

  v_fila.contenido := p_contenido
    || jsonb_build_object('numero', v_fila.numero,
                          'basadaEn', case when v_fila.basada_en_id is null then 'null'::jsonb
                                           else jsonb_build_object('clave', v_base.clave, 'numero', v_base.numero) end);

  insert into public.valoraciones_pedagogicas
    (docente_id, grupo_id, ciclo_escolar_id, alumno_id, inscripcion_id, tipo, alcance_tipo, periodo_id,
     clave, huella_evidencias, version_esquema, numero, origen, basada_en_id, estado, contenido)
  values
    (v_fila.docente_id, v_fila.grupo_id, v_fila.ciclo_escolar_id, v_fila.alumno_id, v_fila.inscripcion_id, v_fila.tipo, v_fila.alcance_tipo, v_fila.periodo_id,
     v_fila.clave, v_fila.huella_evidencias, v_fila.version_esquema, v_fila.numero, v_fila.origen, v_fila.basada_en_id, v_fila.estado, v_fila.contenido)
  returning * into v_fila;

  return jsonb_build_object('resultado', 'registrada', 'valoracion', v_fila.contenido);
end;
$$;

revoke all on function public.registrar_valoracion_pedagogica(uuid, jsonb, uuid, bigint) from public, anon, authenticated;
grant execute on function public.registrar_valoracion_pedagogica(uuid, jsonb, uuid, bigint) to service_role;

commit;
