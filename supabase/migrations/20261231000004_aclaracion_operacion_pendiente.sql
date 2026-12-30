-- ============================================================
-- Migración: OPERACIÓN PENDIENTE de edición en el contrato existente
-- aclaracionDocumento (mensajes_chat.contenido.aclaracionDocumento).
--
-- Cuando el docente pide editar un elemento que no se identifica sin
-- ambigüedad («el número 2» con un 2 en dos secciones), el servidor pregunta
-- con los candidatos reales y guarda, con el mensaje del turno, la operación
-- pendiente: la instrucción original completa, el documento exacto (mensaje y
-- huella del snapshot), el cambio con su alcance y restricciones (sin
-- objetivo) y el formato pedido. La respuesta del docente solo fija el
-- objetivo; el servidor revalida todo antes de ejecutar y antes de persistir.
--
-- Cambio mínimo y aditivo: se crea public.operacion_pendiente_valida (nueva,
-- solo para este contrato) y se vuelve a crear
-- public.aclaracion_documento_valida (completar_turno_chat ya la invoca y ya
-- autoriza cada opción «conversacion» como un mensaje del asistente de la
-- misma conversación y docente):
--   - claves CERRADAS: instruccion, opciones y, opcional, operacion;
--   - opción: fuente, id, titulo y, opcional, unidad (identidad interna
--     «ámbito.número» del elemento del documento);
--   - coherencia: con unidades, TODAS las opciones las llevan, son de fuente
--     conversacion, apuntan al MISMO documento, son distintas, y la operación
--     existe y es de ese documento; una operación exige opciones con unidad;
--   - operacion: { tipo 'edicion', documento { id, huella }, cambio, formato? }
--     con claves cerradas, tipos estrictos y límites;
--   - el resultado se cierra en false (coalesce): nunca NULL.
-- Las aclaraciones existentes (sin unidad ni operación) siguen siendo válidas.
-- Firma, autenticación, autorización, exclusividad, idempotencia, atomicidad,
-- permisos y políticas de completar_turno_chat no cambian.
-- Rollback: volver a crear aclaracion_documento_valida de 20261231000002 y
-- drop function public.operacion_pendiente_valida(jsonb).
-- Requiere 20261231000002.
-- Alcance autorizado: PostgreSQL local. NO E2E ni Production todavía.
-- ============================================================

begin;

-- Operación pendiente de edición: claves cerradas, tipos estrictos y límites.
create or replace function public.operacion_pendiente_valida(p jsonb)
returns boolean
language sql
immutable
set search_path = ''
as $$
  select coalesce(jsonb_typeof(p) = 'object'
     and not exists (select 1 from jsonb_object_keys(p) k where k not in ('tipo', 'documento', 'cambio', 'formato'))
     and p->>'tipo' = 'edicion'
     and jsonb_typeof(p->'documento') = 'object'
     and not exists (select 1 from jsonb_object_keys(p->'documento') k where k not in ('id', 'huella'))
     and coalesce(p->'documento'->>'id', '') ~ '^[A-Za-z0-9:_-]{1,200}$'
     and jsonb_typeof(p->'documento'->'huella') = 'string'
     and coalesce(p->'documento'->>'huella', '') ~ '^[0-9a-z]{1,10}-[0-9a-z]{1,8}-[0-9a-z]{1,8}$'
     and (not p ? 'formato' or p->>'formato' in ('word', 'pdf', 'powerpoint', 'excel'))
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

create or replace function public.aclaracion_documento_valida(p jsonb)
returns boolean
language sql
immutable
set search_path = ''
as $$
  select coalesce(jsonb_typeof(p) = 'object'
     and not exists (select 1 from jsonb_object_keys(p) k where k not in ('instruccion', 'opciones', 'operacion'))
     and jsonb_typeof(p->'instruccion') = 'string'
     and char_length(p->>'instruccion') between 1 and 2000
     and jsonb_typeof(p->'opciones') = 'array'
     and jsonb_array_length(p->'opciones') between 2 and 100
     and not exists (
       select 1 from jsonb_array_elements(p->'opciones') o
        where jsonb_typeof(o) <> 'object'
           or exists (select 1 from jsonb_object_keys(o) k where k not in ('fuente', 'id', 'titulo', 'unidad'))
           or coalesce(o->>'fuente', '') not in ('conversacion', 'planeacion')
           or coalesce(o->>'id', '') !~ '^[A-Za-z0-9:_-]{1,200}$'
           or jsonb_typeof(o->'titulo') is distinct from 'string'
           or char_length(o->>'titulo') > 300
           or (o ? 'unidad' and (jsonb_typeof(o->'unidad') <> 'string' or coalesce(o->>'unidad', '') !~ '^[0-9]{1,2}\.[0-9]{1,2}(\.[0-9]{1,2})?$')))
     -- Coherencia de una operación pendiente.
     and (
       case
         when not exists (select 1 from jsonb_array_elements(p->'opciones') o where o ? 'unidad') then not p ? 'operacion'
         else not exists (select 1 from jsonb_array_elements(p->'opciones') o where not o ? 'unidad' or o->>'fuente' <> 'conversacion' or o->>'id' is distinct from p->'opciones'->0->>'id')
          and (select count(distinct o->>'unidad') from jsonb_array_elements(p->'opciones') o) = jsonb_array_length(p->'opciones')
          and p ? 'operacion'
          and public.operacion_pendiente_valida(p->'operacion')
          and p->'operacion'->'documento'->>'id' = p->'opciones'->0->>'id'
       end), false)
$$;

revoke all on function public.operacion_pendiente_valida(jsonb) from public, anon;
grant execute on function public.operacion_pendiente_valida(jsonb) to authenticated, service_role;
revoke all on function public.aclaracion_documento_valida(jsonb) from public, anon;
grant execute on function public.aclaracion_documento_valida(jsonb) to authenticated, service_role;

commit;
