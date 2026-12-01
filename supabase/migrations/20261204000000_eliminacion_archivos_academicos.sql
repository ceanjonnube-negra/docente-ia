-- Hito 4d-1 — eliminación autorizada de los artefactos documentales
-- académicos (PDF/Word de fichas y reportes).
--
-- Baja escolar ordinaria (inscripciones.estatus = 'baja', fecha_baja): NO
-- borra nada; los documentos se conservan. Eliminación autorizada de datos
-- personales: DELETE de la inscripción (p. ej. eliminar_alumno_definitivamente,
-- que la borra en cascada) o del grupo. Solo esta dispara la limpieza.
--
-- Mecanismo (Storage y PostgreSQL no comparten transacción):
--   1. En la MISMA transacción que la eliminación: los archivos académicos
--      afectados pasan a 'eliminando' (dejan de entregarse y de
--      reutilizarse: todo el código exige 'activo') y se borran sus
--      registros de historial (documentos_generados).
--   2. El servidor elimina los objetos de Storage por su ruta exacta
--      (idempotente) y llama a finalizar_eliminacion_archivos_academicos,
--      que borra los registros 'eliminando' ya limpiados.
--   3. Una limpieza incompleta se reanuda sola: los registros 'eliminando'
--      quedan como lista de pendientes hasta que se completa.
-- Concurrencia: un archivo en subida solo se confirma con
-- confirmar_archivo_academico, bajo el mismo candado de privacidad que el
-- trigger y solo si su valoración sigue existiendo; si no, queda
-- 'eliminando'. Los registros recién creados se conservan 15 minutos como
-- marca para que la limpieza retire un objeto que termine de subir tarde
-- (límite efectivo: las funciones del servidor duran como máximo 300 s).
-- Protecciones: un archivo 'eliminando' no puede salir de ese estado; un
-- archivo académico solo se activa mediante confirmar_archivo_academico; el
-- historial (documentos_generados) solo puede apuntar a archivos académicos
-- activos, comprobado bajo el mismo candado de privacidad.
--
-- Selección exacta por ruta determinista (sin nombres):
--   {docente}/academicos/{grupo}/{inscripción|grupo}/{tipo}-v{n}-{huella}-{id}.{ext}
--
-- REVERSIÓN:
--   drop trigger documentos_generados_archivo_academico_activo on public.documentos_generados;
--   drop function public.documentos_generados_validar_archivo_academico();
--   drop trigger archivos_generados_proteger_academicos on public.archivos_generados;
--   drop function public.archivos_generados_proteger_academicos();
--   drop trigger valoraciones_pedagogicas_privacidad_grupo on public.grupos;
--   drop function public.valoraciones_pedagogicas_tras_borrar_grupo();
--   drop function public.finalizar_eliminacion_archivos_academicos(uuid, uuid[]);
--   drop function public.confirmar_archivo_academico(uuid, uuid, text, integer);
--   (trigger de inscripciones: restaurar la versión de 20261203000000)
--   drop function public.marcar_archivos_academicos_para_eliminar(uuid, text);
--   drop index public.archivos_generados_academicos;
--   (estado: volver a la restricción sin 'eliminando' cuando no haya filas en ese estado)

begin;

-- ============================================================
-- PRECONDICIONES
-- ============================================================
do $$
begin
  if to_regclass('public.valoraciones_pedagogicas') is null
     or to_regprocedure('public.valoraciones_pedagogicas_tras_borrar_inscripcion()') is null then
    raise exception 'PRECONDICION_FALLIDA: falta la migración 20261203000000_valoraciones_pedagogicas.';
  end if;
  if pg_catalog.pg_get_constraintdef((select oid from pg_catalog.pg_constraint where conrelid = 'public.archivos_generados'::regclass and conname = 'archivos_generados_estado_check'))
     not like '%subiendo%activo%fallido%' then
    raise exception 'PRECONDICION_FALLIDA: la restricción de estado de archivos_generados difiere de la esperada.';
  end if;
  if to_regprocedure('public.confirmar_archivo_academico(uuid, uuid, text, integer)') is not null then
    raise exception 'PRECONDICION_FALLIDA: la migración ya se aplicó.';
  end if;
end;
$$;

-- ============================================================
-- 1. Estado 'eliminando' (marca de eliminación pendiente) e índice
-- ============================================================
alter table public.archivos_generados drop constraint archivos_generados_estado_check;
alter table public.archivos_generados add constraint archivos_generados_estado_check
  check (estado in ('subiendo', 'activo', 'fallido', 'eliminando'));

create index archivos_generados_academicos on public.archivos_generados
  (split_part(ruta, '/', 3), split_part(ruta, '/', 4)) where split_part(ruta, '/', 2) = 'academicos';

-- Transiciones protegidas (aplica a todos los roles y funciones genéricas
-- como confirmarArchivo o marcarArchivoFallido).
create function public.archivos_generados_proteger_academicos()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  -- Alta: un archivo académico solo nace en 'subiendo' (se activa después
  -- con confirmar_archivo_academico).
  if tg_op = 'INSERT' then
    if split_part(new.ruta, '/', 2) = 'academicos' and new.estado <> 'subiendo' then
      raise exception 'ARCHIVO_INVALIDO: un archivo académico solo puede registrarse en estado subiendo.';
    end if;
    return new;
  end if;
  if old.estado = 'eliminando' and new.estado is distinct from 'eliminando' then
    raise exception 'ARCHIVO_ELIMINANDO: un archivo en eliminación no puede reactivarse ni cambiar de estado.';
  end if;
  if split_part(old.ruta, '/', 2) = 'academicos' then
    if new.ruta is distinct from old.ruta or new.docente_id is distinct from old.docente_id then
      raise exception 'ARCHIVO_INVALIDO: la ruta de un archivo académico no puede cambiar.';
    end if;
    if new.estado = 'activo' and old.estado <> 'activo'
       and coalesce(current_setting('docente_ia.confirmacion_academica', true), '') <> '1' then
      raise exception 'ARCHIVO_INVALIDO: un archivo académico solo se activa con confirmar_archivo_academico.';
    end if;
  end if;
  return new;
end;
$$;
revoke all on function public.archivos_generados_proteger_academicos() from public, anon, authenticated, service_role;

create trigger archivos_generados_proteger_academicos
  before insert or update on public.archivos_generados
  for each row execute function public.archivos_generados_proteger_academicos();

-- Historial: solo puede apuntar a un archivo académico ACTIVO; se comprueba
-- bajo el candado de privacidad del grupo, de modo que una eliminación
-- concurrente o se aplica antes (y aquí se rechaza) o después (y borra este
-- registro de historial).
create function public.documentos_generados_validar_archivo_academico()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_ruta text;
  v_ciclo uuid;
  v_estado text;
begin
  if new.archivo_id is null then
    return new;
  end if;
  select a.ruta into v_ruta from public.archivos_generados a where a.id = new.archivo_id;
  if v_ruta is null or split_part(v_ruta, '/', 2) <> 'academicos' then
    return new;
  end if;
  select g.ciclo_escolar_id into v_ciclo from public.grupos g where g.id::text = split_part(v_ruta, '/', 3);
  if v_ciclo is not null then
    perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('privacidad:' || split_part(v_ruta, '/', 3) || ':' || v_ciclo::text, 0));
  end if;
  select a.estado into v_estado from public.archivos_generados a where a.id = new.archivo_id;
  if v_ciclo is null or v_estado is distinct from 'activo' then
    raise exception 'ARCHIVO_NO_DISPONIBLE: el documento académico ya no está disponible.';
  end if;
  return new;
end;
$$;
revoke all on function public.documentos_generados_validar_archivo_academico() from public, anon, authenticated, service_role;

create trigger documentos_generados_archivo_academico_activo
  before insert or update of archivo_id on public.documentos_generados
  for each row execute function public.documentos_generados_validar_archivo_academico();

-- ============================================================
-- 2. Marcado (interno: solo lo usan los triggers)
--    p_sujeto: id de la inscripción, 'grupo', o null (todo el grupo).
-- ============================================================
create function public.marcar_archivos_academicos_para_eliminar(p_grupo_id uuid, p_sujeto text)
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_marcados integer;
begin
  with marcados as (
    update public.archivos_generados a
       set estado = 'eliminando', activado_en = null, ultimo_error = 'eliminación autorizada de datos'
     where split_part(a.ruta, '/', 2) = 'academicos'
       and split_part(a.ruta, '/', 3) = p_grupo_id::text
       and (p_sujeto is null or split_part(a.ruta, '/', 4) = p_sujeto)
       and a.estado <> 'eliminando'
    returning a.id, a.docente_id
  ), historial as (
    delete from public.documentos_generados d using marcados m
     where d.archivo_id = m.id and d.user_id = m.docente_id
  )
  select count(*) into v_marcados from marcados;
  return v_marcados;
end;
$$;
revoke all on function public.marcar_archivos_academicos_para_eliminar(uuid, text) from public, anon, authenticated, service_role;

-- ============================================================
-- 3. Trigger de inscripciones (reemplaza el de 20261203000000):
--    misma versión de privacidad y borrado de valoraciones grupales, y
--    además marca los archivos individuales de la inscripción y los
--    grupales del grupo.
-- ============================================================
create or replace function public.valoraciones_pedagogicas_tras_borrar_inscripcion()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('privacidad:' || old.grupo_id::text || ':' || old.ciclo_escolar_id::text, 0));
  if exists (select 1 from public.grupos g where g.id = old.grupo_id)
     and exists (select 1 from public.ciclos_escolares c where c.id = old.ciclo_escolar_id) then
    insert into public.valoraciones_pedagogicas_privacidad as pv (grupo_id, ciclo_escolar_id, version)
    values (old.grupo_id, old.ciclo_escolar_id, 1)
    on conflict (grupo_id, ciclo_escolar_id) do update set version = pv.version + 1, actualizada_en = now();
  end if;
  delete from public.valoraciones_pedagogicas v
   where v.tipo = 'reporte_grupal' and v.grupo_id = old.grupo_id and v.ciclo_escolar_id = old.ciclo_escolar_id;
  perform public.marcar_archivos_academicos_para_eliminar(old.grupo_id, old.id::text);
  perform public.marcar_archivos_academicos_para_eliminar(old.grupo_id, 'grupo');
  return null;
end;
$$;

-- Eliminación de un grupo completo (incluye documentos grupales aunque el
-- grupo ya no tenga inscripciones).
create function public.valoraciones_pedagogicas_tras_borrar_grupo()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  perform public.marcar_archivos_academicos_para_eliminar(old.id, null);
  return null;
end;
$$;
revoke all on function public.valoraciones_pedagogicas_tras_borrar_grupo() from public, anon, authenticated, service_role;

create trigger valoraciones_pedagogicas_privacidad_grupo
  after delete on public.grupos
  for each row execute function public.valoraciones_pedagogicas_tras_borrar_grupo();

-- ============================================================
-- 4. Confirmación de un archivo académico (sustituye a confirmarArchivo
--    para estos archivos). Solo servidor. Bajo el candado de privacidad:
--    se activa únicamente si su valoración sigue existiendo en el mismo
--    grupo e inscripción; si no, queda 'eliminando'.
--    Respuesta: 'activo' | 'eliminado' | estado actual (idempotente).
-- ============================================================
create function public.confirmar_archivo_academico(p_docente_id uuid, p_archivo_id uuid, p_clave text, p_numero integer)
returns text
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_archivo public.archivos_generados;
  v_grupo uuid;
  v_sujeto text;
  v_ciclo uuid;
  v_partes text[];
  v_tipo text;
begin
  select * into v_archivo from public.archivos_generados a
   where a.id = p_archivo_id and a.docente_id = p_docente_id
     and split_part(a.ruta, '/', 1) = p_docente_id::text and split_part(a.ruta, '/', 2) = 'academicos';
  if v_archivo.id is null then
    raise exception 'ARCHIVO_INVALIDO: no es un archivo académico del docente.';
  end if;
  -- {tipo}-v{n}-{huella}-{uuid}.{ext}: tipo y versión deben coincidir.
  v_partes := regexp_match(split_part(v_archivo.ruta, '/', 5), '^(ficha-descriptiva|reporte-individual|reporte-grupal)-v([0-9]+)-[0-9a-f]{24}-[0-9a-f-]{36}\.(pdf|docx)$');
  if v_partes is null or v_partes[2]::integer <> p_numero then
    raise exception 'ARCHIVO_INVALIDO: el archivo no corresponde a esa versión de la valoración.';
  end if;
  v_tipo := replace(v_partes[1], '-', '_');
  v_grupo := split_part(v_archivo.ruta, '/', 3)::uuid;
  v_sujeto := split_part(v_archivo.ruta, '/', 4);
  select g.ciclo_escolar_id into v_ciclo from public.grupos g where g.id = v_grupo and g.docente_id = p_docente_id;

  if v_ciclo is not null then
    perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('privacidad:' || v_grupo::text || ':' || v_ciclo::text, 0));
  end if;
  -- Releer bajo el candado.
  select * into v_archivo from public.archivos_generados a where a.id = p_archivo_id for update;
  if v_archivo.id is null then
    raise exception 'ARCHIVO_INVALIDO: el registro del archivo ya no existe.';
  end if;
  if v_archivo.estado <> 'subiendo' then
    return v_archivo.estado;
  end if;

  if v_ciclo is not null and exists (
    select 1 from public.valoraciones_pedagogicas v
     where v.docente_id = p_docente_id and v.clave = p_clave and v.numero = p_numero and v.tipo = v_tipo
       and v.grupo_id = v_grupo and coalesce(v.inscripcion_id::text, 'grupo') = v_sujeto) then
    perform set_config('docente_ia.confirmacion_academica', '1', true);
    update public.archivos_generados set estado = 'activo', activado_en = now() where id = p_archivo_id;
    perform set_config('docente_ia.confirmacion_academica', '', true);
    return 'activo';
  end if;
  update public.archivos_generados
     set estado = 'eliminando', activado_en = null, ultimo_error = 'la valoración ya no existe (eliminación durante la generación)'
   where id = p_archivo_id;
  return 'eliminado';
end;
$$;
revoke all on function public.confirmar_archivo_academico(uuid, uuid, text, integer) from public, anon, authenticated;
grant execute on function public.confirmar_archivo_academico(uuid, uuid, text, integer) to service_role;

-- ============================================================
-- 5. Finalización (solo servidor, DESPUÉS de borrar los objetos de
--    Storage). Borra el historial que aún los referencie y los registros
--    'eliminando' académicos del docente; los creados hace menos de 15
--    minutos se conservan como marca (una subida tardía se retira en la
--    siguiente limpieza). Devuelve los ids eliminados. Idempotente.
-- ============================================================
create function public.finalizar_eliminacion_archivos_academicos(p_docente_id uuid, p_ids uuid[])
returns uuid[]
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_ids uuid[];
begin
  select coalesce(array_agg(a.id), '{}') into v_ids from public.archivos_generados a
   where a.id = any (p_ids) and a.docente_id = p_docente_id and a.estado = 'eliminando'
     and split_part(a.ruta, '/', 1) = p_docente_id::text and split_part(a.ruta, '/', 2) = 'academicos'
     and a.creado_en < now() - interval '15 minutes';
  delete from public.documentos_generados d where d.archivo_id = any (v_ids) and d.user_id = p_docente_id;
  delete from public.archivos_generados a where a.id = any (v_ids);
  return v_ids;
end;
$$;
revoke all on function public.finalizar_eliminacion_archivos_academicos(uuid, uuid[]) from public, anon, authenticated;
grant execute on function public.finalizar_eliminacion_archivos_academicos(uuid, uuid[]) to service_role;

commit;
