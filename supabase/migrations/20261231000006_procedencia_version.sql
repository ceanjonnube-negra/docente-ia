-- 20261231000006 — Procedencia sellada de cada versión de planeación.
--
-- Una versión aprobada es un snapshot académico autónomo: sus fuentes
-- verificadas y su estado de calidad quedan en la MISMA fila, ligados a la
-- huella SHA-256 de su contenido, y no dependen del historial del Chat.
--
-- Frontera de confianza:
--   - publicar_version_planeacion la ejecuta el docente autenticado y NUNCA
--     escribe estas columnas (no cambia: ni firma, ni permisos, ni cuerpo).
--   - El cliente no tiene UPDATE sobre planeacion_versiones; la única vía de
--     escritura es sellar_procedencia_version, ejecutable SOLO por
--     service_role (el servidor, que calcula la procedencia desde turnos_chat).
--   - Disparador: una versión nace sin procedencia y la recibe una sola vez,
--     solo dentro de la RPC de sellado; una procedencia sellada no cambia.
--
-- Sellado (atómico: la fila se bloquea antes de comprobar y escribir):
--   sellada        → se escribió;
--   ya_sellada     → reintento con la misma huella y la misma procedencia;
--   sellada_distinta → ya tenía otra procedencia (no se sustituye);
--   huella_distinta  → la huella no es la del contenido de la versión;
--   version_invalida / sin_contenido / parametros_invalidos / procedencia_invalida.
--
-- Aditiva e idempotente. Compatible con el código publicado: las columnas
-- nacen nulas y nadie más las lee.
--
-- REVERSIÓN:
--   drop function public.sellar_procedencia_version(uuid, uuid, text, jsonb);
--   drop trigger planeacion_versiones_procedencia_sellada on public.planeacion_versiones;
--   drop function public._trg_planeacion_versiones_procedencia_sellada();
--   drop function public.procedencia_version_valida(jsonb);
--   alter table public.planeacion_versiones drop column procedencia, drop column procedencia_huella;

begin;

do $$
begin
  if to_regclass('public.planeacion_versiones') is null
     or to_regprocedure('public.fuentes_confirmadas_validas(jsonb)') is null
     or to_regprocedure('public.calidad_entrega_valida(jsonb)') is null then
    raise exception 'PRECONDICION_FALLIDA: faltan planeacion_versiones o los validadores de fuentes y calidad.';
  end if;
end;
$$;

alter table public.planeacion_versiones
  add column if not exists procedencia jsonb null,
  add column if not exists procedencia_huella text null;

alter table public.planeacion_versiones drop constraint if exists planeacion_versiones_procedencia_completa;
alter table public.planeacion_versiones add constraint planeacion_versiones_procedencia_completa
  check ((procedencia is null) = (procedencia_huella is null) and (procedencia_huella is null or procedencia_huella ~ '^[0-9a-f]{64}$'));

-- Contrato de procedencia: {fuentes, calidad}; las fuentes con la forma del
-- turno (fuentes_confirmadas_validas) o vacías; la calidad con la del turno
-- (calidad_entrega_valida) o nula; al menos una de las dos.
create or replace function public.procedencia_version_valida(p jsonb)
returns boolean
language sql
immutable
set search_path = ''
as $$
  select coalesce(
    jsonb_typeof(p) = 'object'
    and length(p::text) <= 40000
    and not exists (select 1 from jsonb_object_keys(p) k where k not in ('fuentes', 'calidad'))
    and jsonb_typeof(p->'fuentes') = 'array'
    and (jsonb_array_length(p->'fuentes') = 0 or public.fuentes_confirmadas_validas(p->'fuentes'))
    and (p->'calidad' is null or jsonb_typeof(p->'calidad') = 'null' or public.calidad_entrega_valida(p->'calidad'))
    and (jsonb_array_length(p->'fuentes') > 0 or jsonb_typeof(p->'calidad') = 'object'),
    false);
$$;

create or replace function public._trg_planeacion_versiones_procedencia_sellada() returns trigger
language plpgsql set search_path = '' as $$
begin
  if tg_op = 'INSERT' then
    if new.procedencia is not null or new.procedencia_huella is not null then
      raise exception 'PROCEDENCIA_SELLADA: una versión nace sin procedencia; solo el servidor la sella.' using errcode = 'P0001';
    end if;
  elsif (new.procedencia, new.procedencia_huella) is distinct from (old.procedencia, old.procedencia_huella)
        and (old.procedencia is not null
             or current_setting('docente_ia.sello_procedencia', true) is distinct from old.id::text) then
    raise exception 'PROCEDENCIA_SELLADA: la procedencia de una versión se sella una sola vez, solo por el servidor.' using errcode = 'P0001';
  end if;
  return new;
end;
$$;

drop trigger if exists planeacion_versiones_procedencia_sellada on public.planeacion_versiones;
create trigger planeacion_versiones_procedencia_sellada before insert or update on public.planeacion_versiones
  for each row execute function public._trg_planeacion_versiones_procedencia_sellada();

create or replace function public.sellar_procedencia_version(p_docente_id uuid, p_version_id uuid, p_huella text, p_procedencia jsonb)
returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v record;
begin
  if p_docente_id is null or p_version_id is null or p_huella is null or p_huella !~ '^[0-9a-f]{64}$' or p_procedencia is null then
    return jsonb_build_object('resultado', 'parametros_invalidos');
  end if;
  if not public.procedencia_version_valida(p_procedencia) then
    return jsonb_build_object('resultado', 'procedencia_invalida');
  end if;
  -- Bloqueo de la fila: comprobación y escritura atómicas frente a otro sellado.
  select id, contenido, procedencia, procedencia_huella into v
    from public.planeacion_versiones
   where id = p_version_id and docente_id = p_docente_id
   for update;
  if not found then
    return jsonb_build_object('resultado', 'version_invalida');
  end if;
  if v.contenido is null then
    return jsonb_build_object('resultado', 'sin_contenido');
  end if;
  if encode(sha256(convert_to(v.contenido, 'UTF8')), 'hex') <> p_huella then
    return jsonb_build_object('resultado', 'huella_distinta');
  end if;
  if v.procedencia is not null then
    return jsonb_build_object('resultado',
      case when v.procedencia_huella = p_huella and v.procedencia = p_procedencia then 'ya_sellada' else 'sellada_distinta' end);
  end if;
  perform set_config('docente_ia.sello_procedencia', p_version_id::text, true);
  update public.planeacion_versiones set procedencia = p_procedencia, procedencia_huella = p_huella where id = p_version_id;
  perform set_config('docente_ia.sello_procedencia', '', true);
  return jsonb_build_object('resultado', 'sellada');
end;
$$;

revoke all on function public.procedencia_version_valida(jsonb) from public, anon, authenticated, service_role;
revoke all on function public._trg_planeacion_versiones_procedencia_sellada() from public, anon, authenticated, service_role;
revoke all on function public.sellar_procedencia_version(uuid, uuid, text, jsonb) from public, anon, authenticated, service_role;
grant execute on function public.sellar_procedencia_version(uuid, uuid, text, jsonb) to service_role;

commit;
