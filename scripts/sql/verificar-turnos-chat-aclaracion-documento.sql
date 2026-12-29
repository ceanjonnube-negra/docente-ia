-- Pruebas de la migración 20261231000002 (aclaración sobre cuál documento
-- guardada con el mensaje del turno) en PostgreSQL LOCAL, actuando como cada
-- rol real (authenticated con su JWT, service_role).
\set ON_ERROR_STOP on
\set A 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa'
\set B 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb'
\set GA 'a1000000-0000-4000-8000-000000000001'
\set GB 'b1000000-0000-4000-8000-000000000001'
\set CA 'ca000000-0000-4000-8000-000000000001'
\set CA2 'ca000000-0000-4000-8000-000000000002'
\set PA 'da000000-0000-4000-8000-000000000001'
\set PA0 'da000000-0000-4000-8000-000000000000'
\set PB 'db000000-0000-4000-8000-000000000001'

create table public.resultados (n serial primary key, nombre text not null, ok boolean not null);
grant all on public.resultados to public;
grant usage on sequence public.resultados_n_seq to public;
create function public.intentar(p_sql text) returns text language plpgsql as $$ begin execute p_sql; return 'ok'; exception when others then return coalesce(nullif(sqlerrm, ''), sqlstate); end $$;
grant execute on function public.intentar(text) to public;
-- La base local mínima no trae la versión de las planeaciones (centinela 0 = no confirmada).
alter table public.planeaciones add column if not exists version integer not null default 1;

insert into public.perfiles_docentes values (:'A'), (:'B');
insert into public.grupos values (:'GA', :'A'), (:'GB', :'B');
insert into public.conversaciones_chat (id, docente_id, grupo_id) values (:'CA', :'A', :'GA'), (:'CA2', :'A', :'GA');
insert into public.planeaciones (id, docente_id, grupo_id, version) values (:'PA', :'A', :'GA', 1), (:'PA0', :'A', :'GA', 0), (:'PB', :'B', :'GB', 1);
insert into public.mensajes_chat (id, conversacion_id, docente_id, rol, texto, contenido) values
  (:'CA' || ':p1', :'CA', :'A', 'asistente', '📋 PLANEACIÓN DIDÁCTICA Guardianes del agua', '{}'),
  (:'CA' || ':p2', :'CA', :'A', 'asistente', '📋 PLANEACIÓN DIDÁCTICA Guardianes del agua (otra)', '{}'),
  (:'CA' || ':u1', :'CA', :'A', 'usuario', 'Muéstrame la planeación Guardianes del agua', '{}'),
  (:'CA2' || ':x1', :'CA2', :'A', 'asistente', '📋 DE OTRA CONVERSACIÓN', '{}');

set role authenticated;
select set_config('request.jwt.claim.sub', :'A', false) \gset
select public.adquirir_turno_chat('req-acl-doc-0001', :'CA', :'CA' || ':u1', repeat('3', 64), 1::smallint, null, 210) as r1 \gset
reset role;
select :'r1'::jsonb->>'ejecucion_id' as e1, :'r1'::jsonb->'turno'->>'id' as t1 \gset

set role service_role;
\set OK_OPC '[{"fuente":"conversacion","id":"p1","titulo":"Guardianes del agua"},{"fuente":"planeacion","id":"da000000-0000-4000-8000-000000000001","titulo":"Guardianes del agua"}]'
insert into resultados (nombre, ok) values ('1a. Forma inválida (una sola opción, clave extra, fuente desconocida, sin instrucción) o junto a otro vínculo: contenido_invalido; el turno sigue intacto',
  public.intentar(format('select public.completar_turno_chat(%L, %L, %L, %L, true, null, %L)', :'t1', :'e1', 'x', '¿Cuál?', '{"aclaracionDocumento":{"instruccion":"Muéstrala","opciones":[{"fuente":"conversacion","id":"p1","titulo":"a"}]}}')) like '%contenido_invalido%'
  and public.intentar(format('select public.completar_turno_chat(%L, %L, %L, %L, true, null, %L)', :'t1', :'e1', 'x', '¿Cuál?', '{"aclaracionDocumento":{"instruccion":"Muéstrala","opciones":[{"fuente":"conversacion","id":"p1","titulo":"a","extra":1},{"fuente":"conversacion","id":"p2","titulo":"b"}]}}')) like '%contenido_invalido%'
  and public.intentar(format('select public.completar_turno_chat(%L, %L, %L, %L, true, null, %L)', :'t1', :'e1', 'x', '¿Cuál?', '{"aclaracionDocumento":{"instruccion":"Muéstrala","opciones":[{"fuente":"otra","id":"p1","titulo":"a"},{"fuente":"conversacion","id":"p2","titulo":"b"}]}}')) like '%contenido_invalido%'
  and public.intentar(format('select public.completar_turno_chat(%L, %L, %L, %L, true, null, %L)', :'t1', :'e1', 'x', '¿Cuál?', '{"aclaracionDocumento":{"opciones":[{"fuente":"conversacion","id":"p1","titulo":"a"},{"fuente":"conversacion","id":"p2","titulo":"b"}]}}')) like '%contenido_invalido%'
  and public.intentar(format('select public.completar_turno_chat(%L, %L, %L, %L, true, null, %L)', :'t1', :'e1', 'x', '¿Cuál?', jsonb_build_object('restauraVersion', 'p1', 'aclaracionDocumento', jsonb_build_object('instruccion', 'Muéstrala', 'opciones', :'OK_OPC'::jsonb)))) like '%contenido_invalido%'
  and (select estado from public.turnos_chat where id = :'t1') = 'generating' and not exists (select 1 from public.mensajes_chat where id = :'CA' || ':turno-' || :'t1'));
insert into resultados (nombre, ok) values ('1b. Corrección de 20261231000001: aclaracionVersion sin accion u objetivo (antes NULL y aceptada): contenido_invalido',
  public.intentar(format('select public.completar_turno_chat(%L, %L, %L, %L, true, null, %L)', :'t1', :'e1', 'x', 'y', '{"aclaracionVersion":{"objetivo":"anterior","origenId":"p1"}}')) like '%contenido_invalido%'
  and public.intentar(format('select public.completar_turno_chat(%L, %L, %L, %L, true, null, %L)', :'t1', :'e1', 'x', 'y', '{"aclaracionVersion":{"accion":"restaurar","origenId":"p1"}}')) like '%contenido_invalido%'
  and (select estado from public.turnos_chat where id = :'t1') = 'generating');
insert into resultados (nombre, ok) values ('2a. Opción no autorizada (mensaje de otra conversación, planeación de otro docente o no confirmada, mensaje inexistente): aclaracion_invalida, sin mensaje',
  public.intentar(format('select public.completar_turno_chat(%L, %L, %L, %L, true, null, %L)', :'t1', :'e1', 'x', '¿Cuál?', '{"aclaracionDocumento":{"instruccion":"Muéstrala","opciones":[{"fuente":"conversacion","id":"p1","titulo":"a"},{"fuente":"conversacion","id":"x1","titulo":"b"}]}}')) like '%aclaracion_invalida%'
  and public.intentar(format('select public.completar_turno_chat(%L, %L, %L, %L, true, null, %L)', :'t1', :'e1', 'x', '¿Cuál?', '{"aclaracionDocumento":{"instruccion":"Muéstrala","opciones":[{"fuente":"conversacion","id":"p1","titulo":"a"},{"fuente":"planeacion","id":"db000000-0000-4000-8000-000000000001","titulo":"b"}]}}')) like '%aclaracion_invalida%'
  and public.intentar(format('select public.completar_turno_chat(%L, %L, %L, %L, true, null, %L)', :'t1', :'e1', 'x', '¿Cuál?', '{"aclaracionDocumento":{"instruccion":"Muéstrala","opciones":[{"fuente":"conversacion","id":"p1","titulo":"a"},{"fuente":"planeacion","id":"da000000-0000-4000-8000-000000000000","titulo":"b"}]}}')) like '%aclaracion_invalida%'
  and public.intentar(format('select public.completar_turno_chat(%L, %L, %L, %L, true, null, %L)', :'t1', :'e1', 'x', '¿Cuál?', '{"aclaracionDocumento":{"instruccion":"Muéstrala","opciones":[{"fuente":"conversacion","id":"no-existe","titulo":"a"},{"fuente":"conversacion","id":"p2","titulo":"b"}]}}')) like '%aclaracion_invalida%'
  and not exists (select 1 from public.mensajes_chat where id = :'CA' || ':turno-' || :'t1'));
select public.completar_turno_chat(:'t1', :'e1', 'crudo', 'Encontré más de un documento que coincide.', true, null, jsonb_build_object('aclaracionDocumento', jsonb_build_object('instruccion', 'Muéstrame la planeación Guardianes del agua', 'opciones', :'OK_OPC'::jsonb))) as c1 \gset
insert into resultados (nombre, ok) values ('3a. Aclaración válida (documento de la conversación + planeación aprobada): completado, guardada con el mensaje del turno y sin vínculo documental',
  (:'c1'::jsonb->>'resultado') = 'completado'
  and jsonb_array_length((select contenido->'aclaracionDocumento'->'opciones' from public.mensajes_chat where id = :'CA' || ':turno-' || :'t1')) = 2
  and not (select contenido ?| array['versionDe', 'documentoOrigenId', 'restauraVersion'] from public.mensajes_chat where id = :'CA' || ':turno-' || :'t1'));
select public.completar_turno_chat(:'t1', :'e1', 'otra', 'otra', true, null, jsonb_build_object('aclaracionDocumento', jsonb_build_object('instruccion', 'x', 'opciones', :'OK_OPC'::jsonb))) as c2 \gset
insert into resultados (nombre, ok) values ('4a. Reintento o finalización tardía: rechazado, un solo mensaje',
  (:'c2'::jsonb->>'resultado') = 'rechazado' and (select count(*) from public.mensajes_chat where id = :'CA' || ':turno-' || :'t1') = 1);
reset role;

set role authenticated;
select set_config('request.jwt.claim.sub', :'A', false) \gset
insert into resultados (nombre, ok) values ('5a. authenticated no puede completar el turno (solo service_role)',
  public.intentar(format('select public.completar_turno_chat(%L, %L, %L, %L, true, null, %L)', :'t1', :'e1', 'x', 'x', '{}')) similar to '%(permission denied|permiso denegado)%');
select set_config('request.jwt.claim.sub', :'B', false) \gset
insert into resultados (nombre, ok) values ('5b. RLS: otro docente no ve la aclaración',
  not exists (select 1 from public.mensajes_chat where id = :'CA' || ':turno-' || :'t1'));
reset role;

\echo == Resultados
select n, case when ok then '✓' else '✗' end as r, nombre from public.resultados order by n;
select count(*) filter (where not ok) as fallidas from public.resultados \gset
\if :fallidas
  \echo FALLARON :fallidas
  select 1/0;
\endif
