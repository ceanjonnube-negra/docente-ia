-- Pruebas de la migración 20261231000007 (identidad de planeación del
-- documento del Chat) en PostgreSQL LOCAL, actuando como cada rol real.
\set ON_ERROR_STOP on
\set A 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa'
\set B 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb'
\set GA 'a1000000-0000-4000-8000-000000000001'
\set GA2 'a2000000-0000-4000-8000-000000000002'
\set GB 'b1000000-0000-4000-8000-000000000001'
\set CA 'ca000000-0000-4000-8000-000000000001'
\set PA 'da000000-0000-4000-8000-000000000001'
\set PA2 'da000000-0000-4000-8000-000000000002'
\set PB 'db000000-0000-4000-8000-000000000001'
\set V1 'e1000000-0000-4000-8000-000000000001'
\set V2 'e2000000-0000-4000-8000-000000000002'
\set VG 'e3000000-0000-4000-8000-000000000003'
\set VB 'eb000000-0000-4000-8000-000000000001'

create table public.resultados (n serial primary key, nombre text not null, ok boolean not null);
grant all on public.resultados to public;
grant usage on sequence public.resultados_n_seq to public;
create function public.intentar(p_sql text) returns text language plpgsql as $$ begin execute p_sql; return 'ok'; exception when others then return coalesce(nullif(sqlerrm, ''), sqlstate); end $$;
grant execute on function public.intentar(text) to public;
alter table public.planeaciones add column if not exists version integer not null default 1;
-- Política UPDATE real de mensajes_chat (E2E: mensajes_chat_update_propio): la sincronización del cliente.
drop policy if exists mensajes_chat_update_propio on public.mensajes_chat;
create policy mensajes_chat_update_propio on public.mensajes_chat for update using (docente_id = auth.uid() and public.conversacion_escribible(conversacion_id)) with check (docente_id = auth.uid() and public.conversacion_escribible(conversacion_id));
grant update on public.mensajes_chat to authenticated;


insert into public.perfiles_docentes values (:'A'), (:'B');
insert into public.grupos values (:'GA', :'A'), (:'GA2', :'A'), (:'GB', :'B');
insert into public.planeaciones (id, docente_id, grupo_id, version) values (:'PA', :'A', :'GA', 2), (:'PA2', :'A', :'GA2', 1), (:'PB', :'B', :'GB', 1);
insert into public.planeacion_versiones values
  (:'V1', :'PA', :'A', :'GA', 1, E'📋 PLANEACIÓN v1\nSesión 1'),
  (:'V2', :'PA', :'A', :'GA', 2, E'📋 PLANEACIÓN v2\nSesión 1 ajustada'),
  (:'VG', :'PA2', :'A', :'GA2', 1, E'📋 PLANEACIÓN de otro grupo'),
  (:'VB', :'PB', :'B', :'GB', 1, E'📋 PLANEACIÓN v1\nSesión 1');
insert into public.conversaciones_chat (id, docente_id, grupo_id) values (:'CA', :'A', :'GA');
insert into public.mensajes_chat (id, conversacion_id, docente_id, rol, texto, contenido) values
  (:'CA' || ':u1', :'CA', :'A', 'usuario', 'Apruébala', '{}'),
  (:'CA' || ':u2', :'CA', :'A', 'usuario', 'Aprueba el ajuste', '{}');

\set L1 '{"planeacionId":"da000000-0000-4000-8000-000000000001","versionId":"e1000000-0000-4000-8000-000000000001","numero":1,"operacion":"aprobacion"}'
\set D1 '📋 PLANEACIÓN v1\nSesión 1'

\echo == 1. Forma cerrada
insert into resultados (nombre, ok) values ('1a. Forma válida; clave extra o ausente, ids mal formados, número no entero o fuera de rango, operación ajena, null y arreglo: false',
  public.planeacion_version_mensaje_valida(:'L1') and public.planeacion_version_mensaje_valida(jsonb_set(:'L1', '{operacion}', '"publicacion"'))
  and not public.planeacion_version_mensaje_valida(jsonb_set(:'L1', '{grupoId}', '"x"'))
  and not public.planeacion_version_mensaje_valida((:'L1')::jsonb - 'versionId')
  and not public.planeacion_version_mensaje_valida(jsonb_set(:'L1', '{versionId}', '"x"'))
  and not public.planeacion_version_mensaje_valida(jsonb_set(:'L1', '{numero}', '"1"'))
  and not public.planeacion_version_mensaje_valida(jsonb_set(:'L1', '{numero}', '0'))
  and not public.planeacion_version_mensaje_valida(jsonb_set(:'L1', '{operacion}', '"consulta"'))
  and not coalesce(public.planeacion_version_mensaje_valida('null'), true) and not public.planeacion_version_mensaje_valida('[]'));

\echo == 2. completar_turno_chat: solo una operación legítima sobre la versión canónica
set role authenticated;
select set_config('request.jwt.claim.sub', :'A', false) \gset
select public.adquirir_turno_chat('req-vinculo-00001', :'CA', :'CA' || ':u1', repeat('1', 64), 1::smallint, null, 210) as r1 \gset
reset role;
select :'r1'::jsonb->>'ejecucion_id' as e1, :'r1'::jsonb->'turno'->>'id' as t1 \gset
set role service_role;
create temp table intentos as select
  public.intentar(format('select public.completar_turno_chat(%L, %L, %L, %L, true, null, %L)', :'t1', :'e1', 'x', 'Listo', jsonb_build_object('contenidoDocumento', E'📋 PLANEACIÓN v1\nSesión 1', 'planeacionVersion', jsonb_set(:'L1', '{versionId}', '"eb000000-0000-4000-8000-000000000001"') || '{"planeacionId":"db000000-0000-4000-8000-000000000001"}'))) as de_otro_docente,
  public.intentar(format('select public.completar_turno_chat(%L, %L, %L, %L, true, null, %L)', :'t1', :'e1', 'x', 'Listo', jsonb_build_object('contenidoDocumento', E'📋 PLANEACIÓN de otro grupo', 'planeacionVersion', '{"planeacionId":"da000000-0000-4000-8000-000000000002","versionId":"e3000000-0000-4000-8000-000000000003","numero":1,"operacion":"aprobacion"}'::jsonb))) as de_otro_grupo,
  public.intentar(format('select public.completar_turno_chat(%L, %L, %L, %L, true, null, %L)', :'t1', :'e1', 'x', 'Listo', jsonb_build_object('contenidoDocumento', E'📋 PLANEACIÓN v1\nSesión 1 (editada)', 'planeacionVersion', :'L1'::jsonb))) as contenido_distinto,
  public.intentar(format('select public.completar_turno_chat(%L, %L, %L, %L, true, null, %L)', :'t1', :'e1', 'x', 'Listo', jsonb_build_object('contenidoDocumento', E'📋 PLANEACIÓN v1\nSesión 1', 'planeacionVersion', jsonb_set(:'L1', '{numero}', '2')))) as numero_ajeno,
  public.intentar(format('select public.completar_turno_chat(%L, %L, %L, %L, true, null, %L)', :'t1', :'e1', 'x', 'Listo', jsonb_build_object('planeacionVersion', :'L1'::jsonb))) as sin_documento,
  public.intentar(format('select public.completar_turno_chat(%L, %L, %L, %L, true, null, %L)', :'t1', :'e1', 'x', 'Listo', jsonb_build_object('contenidoDocumento', E'📋 PLANEACIÓN v1\nSesión 1', 'versionDe', 'u1', 'planeacionVersion', :'L1'::jsonb))) as con_otro_vinculo,
  public.intentar(format('select public.completar_turno_chat(%L, %L, %L, %L, false, null, %L)', :'t1', :'e1', 'x', 'Listo', jsonb_build_object('contenidoDocumento', E'📋 PLANEACIÓN v1\nSesión 1', 'planeacionVersion', :'L1'::jsonb))) as sin_mensaje;
reset role;
insert into resultados (nombre, ok) values ('2a. Versión de otro docente, de otro grupo del mismo docente, con contenido distinto o número ajeno → planeacion_version_invalida',
  (select de_otro_docente like '%planeacion_version_invalida%' and de_otro_grupo like '%planeacion_version_invalida%' and contenido_distinto like '%planeacion_version_invalida%' and numero_ajeno like '%planeacion_version_invalida%' from intentos));
insert into resultados (nombre, ok) values ('2b. Sin el documento, con otro vínculo documental o sin mensaje → rechazado; el turno sigue intacto',
  (select sin_documento like '%contenido_invalido%' and con_otro_vinculo like '%contenido_invalido%' and sin_mensaje like '%contenido_sin_mensaje%' from intentos)
  and (select estado from public.turnos_chat where id = :'t1') = 'generating' and not exists (select 1 from public.mensajes_chat where id = :'CA' || ':turno-' || :'t1'));
update public.planeaciones set version = 0 where id = :'PA';
set role service_role;
insert into resultados (nombre, ok) values ('2c. Planeación todavía sin publicar esa versión (número > versión) → planeacion_version_invalida',
  public.intentar(format('select public.completar_turno_chat(%L, %L, %L, %L, true, null, %L)', :'t1', :'e1', 'x', 'Listo', jsonb_build_object('contenidoDocumento', E'📋 PLANEACIÓN v1\nSesión 1', 'planeacionVersion', :'L1'::jsonb))) like '%planeacion_version_invalida%');
reset role;
update public.planeaciones set version = 2 where id = :'PA';
set role service_role;
select public.completar_turno_chat(:'t1', :'e1', 'x', 'Listo, guardé la planeación', true, null, jsonb_build_object('contenidoDocumento', E'📋 PLANEACIÓN v1\nSesión 1', 'planeacionVersion', :'L1'::jsonb)) as c1 \gset
reset role;
insert into resultados (nombre, ok) values ('2d. Aprobación legítima: completado y el vínculo queda con el mensaje, tal cual',
  (:'c1'::jsonb->>'resultado') = 'completado' and (select contenido->'planeacionVersion' from public.mensajes_chat where id = :'CA' || ':turno-' || :'t1') = :'L1'::jsonb);
set role service_role;
select public.completar_turno_chat(:'t1', :'e1', 'x', 'otra', true, null, jsonb_build_object('contenidoDocumento', E'📋 PLANEACIÓN v1\nSesión 1', 'planeacionVersion', :'L1'::jsonb)) as c2 \gset
reset role;
insert into resultados (nombre, ok) values ('2e. Idempotencia: un segundo completar se rechaza; un solo mensaje con su vínculo',
  (:'c2'::jsonb->>'resultado') = 'rechazado' and (select count(*) from public.mensajes_chat where id = :'CA' || ':turno-' || :'t1') = 1);
-- Publicación de un ajuste (versión 2) en otro turno.
set role authenticated;
select set_config('request.jwt.claim.sub', :'A', false) \gset
select public.adquirir_turno_chat('req-vinculo-00002', :'CA', :'CA' || ':u2', repeat('2', 64), 1::smallint, null, 210) as r2 \gset
reset role;
select :'r2'::jsonb->>'ejecucion_id' as e2, :'r2'::jsonb->'turno'->>'id' as t2 \gset
set role service_role;
select public.completar_turno_chat(:'t2', :'e2', 'x', 'Publiqué la versión 2', true, null, jsonb_build_object('contenidoDocumento', E'📋 PLANEACIÓN v2\nSesión 1 ajustada', 'planeacionVersion', '{"planeacionId":"da000000-0000-4000-8000-000000000001","versionId":"e2000000-0000-4000-8000-000000000002","numero":2,"operacion":"publicacion"}'::jsonb)) as c3 \gset
reset role;
insert into resultados (nombre, ok) values ('2f. Publicación de la versión 2: su propio vínculo; el de la versión 1 sigue en su mensaje',
  (:'c3'::jsonb->>'resultado') = 'completado' and (select contenido->'planeacionVersion'->>'numero' from public.mensajes_chat where id = :'CA' || ':turno-' || :'t2') = '2'
  and (select contenido->'planeacionVersion'->>'numero' from public.mensajes_chat where id = :'CA' || ':turno-' || :'t1') = '1');

\echo == 3. Protección: solo el servidor
set role authenticated;
select set_config('request.jwt.claim.sub', :'A', false) \gset
insert into resultados (nombre, ok) values ('3a. El cliente no puede insertar un mensaje con vínculo (42501)',
  public.intentar(format('insert into public.mensajes_chat (id, conversacion_id, docente_id, rol, texto, contenido) values (%L, %L, %L, %L, %L, %L)', :'CA' || ':forjado', :'CA', :'A', 'asistente', 'x', jsonb_build_object('contenidoDocumento', 'x', 'planeacionVersion', :'L1'::jsonb))) like '%planeacion_version_solo_servidor%');
insert into resultados (nombre, ok) values ('3b. Ni cambiar el vínculo existente (apuntarlo a la versión 2)',
  public.intentar(format('update public.mensajes_chat set contenido = jsonb_set(contenido, %L, %L) where id = %L', '{planeacionVersion,numero}', '2', :'CA' || ':turno-' || :'t1')) like '%planeacion_version_solo_servidor%');
insert into resultados (nombre, ok) values ('3c. Ni agregarlo a un mensaje que no lo tenía (el del docente)',
  public.intentar(format('update public.mensajes_chat set contenido = contenido || %L where id = %L', jsonb_build_object('planeacionVersion', :'L1'::jsonb), :'CA' || ':u1')) like '%planeacion_version_solo_servidor%');
select public.intentar(format('update public.mensajes_chat set contenido = %L where id = %L', '{"contenidoDocumento":"📋 PLANEACIÓN v1\nSesión 1","sincronizado":true}', :'CA' || ':turno-' || :'t1')) as sync \gset
reset role;
insert into resultados (nombre, ok) values ('3d. Sincronización del cliente que reemplaza contenido sin el campo: se aplica y el vínculo se conserva',
  :'sync' = 'ok' and coalesce((select contenido->'planeacionVersion' = :'L1'::jsonb and contenido->>'sincronizado' = 'true' from public.mensajes_chat where id = :'CA' || ':turno-' || :'t1'), false));
insert into resultados (nombre, ok) values ('3e. Tampoco el propietario de la base fuera de la RPC (sin el ajuste del servidor)',
  public.intentar(format('update public.mensajes_chat set contenido = jsonb_set(contenido, %L, %L) where id = %L', '{planeacionVersion,numero}', '2', :'CA' || ':turno-' || :'t1')) like '%planeacion_version_solo_servidor%');
set role authenticated;
select set_config('docente_ia.persistir_planeacion_version', 'on', false) \gset
insert into resultados (nombre, ok) values ('3f. El cliente no se autoriza fijando el ajuste en su sesión',
  public.intentar(format('update public.mensajes_chat set contenido = jsonb_set(contenido, %L, %L) where id = %L', '{planeacionVersion,numero}', '2', :'CA' || ':turno-' || :'t1')) like '%planeacion_version_solo_servidor%');
select set_config('docente_ia.persistir_planeacion_version', '', false) \gset
reset role;

\echo == 4. Permisos y contratos
insert into resultados (nombre, ok) values ('4a. completar_turno_chat solo para service_role; validador para authenticated y service_role; trigger sin EXECUTE para clientes',
  has_function_privilege('service_role', 'public.completar_turno_chat(uuid, uuid, text, text, boolean, jsonb, jsonb)', 'execute')
  and not has_function_privilege('authenticated', 'public.completar_turno_chat(uuid, uuid, text, text, boolean, jsonb, jsonb)', 'execute')
  and not has_function_privilege('anon', 'public.planeacion_version_mensaje_valida(jsonb)', 'execute')
  and not has_function_privilege('authenticated', 'public.proteger_planeacion_version_mensaje()', 'execute')
  and (select prosecdef and proconfig @> array['search_path=""'] from pg_proc where oid = 'public.completar_turno_chat(uuid, uuid, text, text, boolean, jsonb, jsonb)'::regprocedure));

\echo == Resultados
select n, case when ok then '✓' else '✗' end as r, nombre from public.resultados order by n;
select count(*) filter (where not ok) as fallidas from public.resultados \gset
\if :fallidas
  \echo FALLARON :fallidas
  select 1/0;
\endif
