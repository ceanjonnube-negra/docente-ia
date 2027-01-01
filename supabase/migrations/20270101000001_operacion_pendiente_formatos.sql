-- ============================================================
-- Migración: OPERACIÓN PENDIENTE con VARIOS FORMATOS (regla 32 de Nivel 0).
--
-- Una edición ambigua que pide el resultado «en Word y PDF» se guarda como
-- operación pendiente mientras el docente aclara; al continuar deben
-- entregarse TODOS los formatos pedidos. El contrato (20261231000004) solo
-- admitía «formato». Cambio mínimo y aditivo: se vuelve a crear SOLO
-- public.operacion_pendiente_valida con una clave opcional «formatos»:
--   - de 2 a 4 formatos conocidos (word, pdf, powerpoint, excel), sin repetir;
--   - exige «formato» y que sea el primero de la lista (los lectores de un
--     solo formato siguen funcionando);
--   - sin «formatos», exactamente el contrato anterior: toda operación
--     pendiente ya guardada sigue siendo válida.
-- aclaracion_documento_valida (que la invoca) y completar_turno_chat no
-- cambian: firma, autenticación, autorización, idempotencia, atomicidad,
-- permisos, RLS y datos existentes quedan intactos.
-- Rollback: volver a crear operacion_pendiente_valida de 20261231000004.
-- Requiere 20261231000004.
-- Alcance autorizado: E2E. NO Production todavía.
-- ============================================================

begin;

do $$
begin
  if to_regprocedure('public.operacion_pendiente_valida(jsonb)') is null or to_regprocedure('public.aclaracion_documento_valida(jsonb)') is null then
    raise exception 'PRECONDICION_FALLIDA: falta el contrato de operación pendiente (20261231000004).';
  end if;
end;
$$;

create or replace function public.operacion_pendiente_valida(p jsonb)
returns boolean
language sql
immutable
set search_path = ''
as $$
  select coalesce(jsonb_typeof(p) = 'object'
     and not exists (select 1 from jsonb_object_keys(p) k where k not in ('tipo', 'documento', 'cambio', 'formato', 'formatos'))
     and p->>'tipo' = 'edicion'
     and jsonb_typeof(p->'documento') = 'object'
     and not exists (select 1 from jsonb_object_keys(p->'documento') k where k not in ('id', 'huella'))
     and coalesce(p->'documento'->>'id', '') ~ '^[A-Za-z0-9:_-]{1,200}$'
     and jsonb_typeof(p->'documento'->'huella') = 'string'
     and coalesce(p->'documento'->>'huella', '') ~ '^[0-9a-z]{1,10}-[0-9a-z]{1,8}-[0-9a-z]{1,8}$'
     and (not p ? 'formato' or p->>'formato' in ('word', 'pdf', 'powerpoint', 'excel'))
     -- Varios formatos del MISMO resultado (regla 32): 2 a 4, conocidos, sin
     -- repetir y con «formato» igual al primero (compatibilidad con lectores de
     -- un solo formato). Sin «formatos», el contrato de siempre.
     and (not p ? 'formatos' or (
          p ? 'formato'
          and jsonb_typeof(p->'formatos') = 'array'
          and jsonb_array_length(p->'formatos') between 2 and 4
          and not exists (select 1 from jsonb_array_elements(p->'formatos') f where jsonb_typeof(f) <> 'string' or f #>> '{}' not in ('word', 'pdf', 'powerpoint', 'excel'))
          and (select count(distinct f #>> '{}') from jsonb_array_elements(p->'formatos') f) = jsonb_array_length(p->'formatos')
          and p->'formatos'->>0 = p->>'formato'))
     and jsonb_typeof(p->'cambio') = 'object'
     and not exists (select 1 from jsonb_object_keys(p->'cambio') k where k not in ('operacion', 'aspecto', 'aspectos', 'opciones_protegidas', 'opcion', 'valor_anterior', 'valor_nuevo', 'destino', 'cantidad', 'total'))
     and p->'cambio'->>'operacion' in ('sustituir', 'reformular', 'ampliar', 'resumir', 'corregir', 'eliminar', 'mover', 'agregar', 'actualizar')
     and (coalesce(jsonb_typeof(p->'cambio'->'aspecto'), 'null') = 'null' or p->'cambio'->>'aspecto' in ('enunciado', 'opciones', 'clave', 'explicacion'))
     and (coalesce(jsonb_typeof(p->'cambio'->'aspectos'), 'null') = 'null' or (jsonb_typeof(p->'cambio'->'aspectos') = 'array' and jsonb_array_length(p->'cambio'->'aspectos') <= 4
          and not exists (select 1 from jsonb_array_elements(p->'cambio'->'aspectos') a where jsonb_typeof(a) <> 'string' or a #>> '{}' not in ('enunciado', 'opciones', 'clave', 'explicacion'))))
     and (coalesce(jsonb_typeof(p->'cambio'->'opciones_protegidas'), 'null') = 'null' or (jsonb_typeof(p->'cambio'->'opciones_protegidas') = 'array' and jsonb_array_length(p->'cambio'->'opciones_protegidas') <= 8
          and not exists (select 1 from jsonb_array_elements(p->'cambio'->'opciones_protegidas') a where jsonb_typeof(a) <> 'string' or a #>> '{}' !~ '^[a-h]$')))
     and (coalesce(jsonb_typeof(p->'cambio'->'opcion'), 'null') = 'null' or (jsonb_typeof(p->'cambio'->'opcion') = 'string' and p->'cambio'->>'opcion' ~ '^[a-h]$'))
     and (coalesce(jsonb_typeof(p->'cambio'->'valor_anterior'), 'null') = 'null' or (jsonb_typeof(p->'cambio'->'valor_anterior') = 'string' and char_length(p->'cambio'->>'valor_anterior') between 1 and 300))
     and (coalesce(jsonb_typeof(p->'cambio'->'valor_nuevo'), 'null') = 'null' or (jsonb_typeof(p->'cambio'->'valor_nuevo') = 'string' and char_length(p->'cambio'->>'valor_nuevo') between 1 and 300))
     and coalesce(jsonb_typeof(p->'cambio'->'destino'), 'null') = 'null'
     and (case coalesce(jsonb_typeof(p->'cambio'->'cantidad'), 'null') when 'null' then true
            when 'number' then p->'cambio'->>'cantidad' ~ '^[0-9]{1,2}$' and (case when p->'cambio'->>'cantidad' ~ '^[0-9]{1,2}$' then (p->'cambio'->>'cantidad')::int between 1 and 20 else false end)
            else false end)
     and (case coalesce(jsonb_typeof(p->'cambio'->'total'), 'null') when 'null' then true
            when 'number' then (p->'cambio'->>'total')::numeric > 0 and (p->'cambio'->>'total')::numeric <= 1000
            else false end), false)
$$;

revoke all on function public.operacion_pendiente_valida(jsonb) from public, anon;
grant execute on function public.operacion_pendiente_valida(jsonb) to authenticated, service_role;

commit;
