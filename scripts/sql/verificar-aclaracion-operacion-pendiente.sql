-- Pruebas de la migración 20261231000004 (operación pendiente de edición en
-- aclaracionDocumento) en PostgreSQL LOCAL, actuando como cada rol real.
\set ON_ERROR_STOP on
\set A 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa'
\set GA 'a1000000-0000-4000-8000-000000000001'
\set CA 'ca000000-0000-4000-8000-000000000001'
\set CA2 'ca000000-0000-4000-8000-000000000002'

create table public.resultados (n serial primary key, nombre text not null, ok boolean not null);
grant all on public.resultados to public;
grant usage on sequence public.resultados_n_seq to public;
create function public.intentar(p_sql text) returns text language plpgsql as $$ begin execute p_sql; return 'ok'; exception when others then return coalesce(nullif(sqlerrm, ''), sqlstate); end $$;
grant execute on function public.intentar(text) to public;
create function public.v(p jsonb) returns text language sql as $$ select coalesce(public.aclaracion_documento_valida(p)::text, 'NULL') $$;
grant execute on function public.v(jsonb) to public;
alter table public.planeaciones add column if not exists version integer not null default 1;

insert into public.perfiles_docentes values (:'A');
insert into public.grupos values (:'GA', :'A');
insert into public.conversaciones_chat (id, docente_id, grupo_id) values (:'CA', :'A', :'GA'), (:'CA2', :'A', :'GA');
insert into public.mensajes_chat (id, conversacion_id, docente_id, rol, texto, contenido) values
  (:'CA' || ':act', :'CA', :'A', 'asistente', '📝 ACTIVIDAD', '{}'),
  (:'CA' || ':u1', :'CA', :'A', 'usuario', 'Modifica el número 2 para que sea más fácil', '{}'),
  (:'CA2' || ':otra', :'CA2', :'A', 'asistente', '📝 OTRA', '{}');

-- Aclaración de edición válida y su base para las variantes inválidas.
\set OK '{"instruccion":"Modifica el número 2 para que sea más fácil","opciones":[{"fuente":"conversacion","id":"act","titulo":"el número 2 de «INSTRUCCIONES»","unidad":"1.2"},{"fuente":"conversacion","id":"act","titulo":"la pregunta 2 de «REFLEXIÓN»","unidad":"2.2"}],"operacion":{"tipo":"edicion","documento":{"id":"act","huella":"1k8-abc12-xyz9"},"cambio":{"operacion":"reformular"},"formato":"word"}}'
insert into resultados (nombre, ok) values ('1a. Aclaración de edición completa (unidades, documento con huella, cambio, formato): válida; la histórica sin unidades sigue válida',
  public.v(:'OK') = 'true'
  and public.v('{"instruccion":"Muéstrala","opciones":[{"fuente":"conversacion","id":"p1","titulo":"a"},{"fuente":"planeacion","id":"da000000-0000-4000-8000-000000000001","titulo":"b"}]}') = 'true');
insert into resultados (nombre, ok) values ('1b. Coherencia: unidades mezcladas, documentos distintos, unidad repetida, operación sin unidades, unidades sin operación, operación de otro documento: false',
  public.v(jsonb_set(:'OK', '{opciones,1}', '{"fuente":"conversacion","id":"act","titulo":"x"}')) = 'false'
  and public.v(jsonb_set(:'OK', '{opciones,1,id}', '"otro"')) = 'false'
  and public.v(jsonb_set(:'OK', '{opciones,1,unidad}', '"1.2"')) = 'false'
  and public.v(jsonb_set(:'OK', '{opciones,1,fuente}', '"planeacion"')) = 'false'
  and public.v('{"instruccion":"x","opciones":[{"fuente":"conversacion","id":"p1","titulo":"a"},{"fuente":"conversacion","id":"p2","titulo":"b"}],"operacion":{"tipo":"edicion","documento":{"id":"p1","huella":"1-a-b"},"cambio":{"operacion":"reformular"}}}') = 'false'
  and public.v((:'OK')::jsonb - 'operacion') = 'false'
  and public.v(jsonb_set(:'OK', '{operacion,documento,id}', '"otro"')) = 'false');
insert into resultados (nombre, ok) values ('1c. Forma estricta: unidad mal formada, clave extra, tipo, huella, formato, operación, aspecto(s), opción, valores, destino, cantidad y total fuera de forma: false',
  public.v(jsonb_set(:'OK', '{opciones,0,unidad}', '"S4.R2"')) = 'false'
  and public.v(jsonb_set(:'OK', '{opciones,0,unidad}', '12')) = 'false'
  and public.v(jsonb_set(:'OK', '{opciones,0,extra}', '1')) = 'false'
  and public.v(jsonb_set(:'OK', '{extra}', '1')) = 'false'
  and public.v(jsonb_set(:'OK', '{operacion,extra}', '1')) = 'false'
  and public.v(jsonb_set(:'OK', '{operacion,tipo}', '"consulta"')) = 'false'
  and public.v(jsonb_set(:'OK', '{operacion,documento,huella}', '"no es huella"')) = 'false'
  and public.v((:'OK')::jsonb #- '{operacion,documento,huella}') = 'false'
  and public.v(jsonb_set(:'OK', '{operacion,formato}', '"zip"')) = 'false'
  and public.v(jsonb_set(:'OK', '{operacion,cambio,operacion}', '"borrar_todo"')) = 'false'
  and public.v(jsonb_set(:'OK', '{operacion,cambio,objetivo}', '["R2"]')) = 'false'
  and public.v(jsonb_set(:'OK', '{operacion,cambio,aspecto}', '"titulo"')) = 'false'
  and public.v(jsonb_set(:'OK', '{operacion,cambio,aspectos}', '["enunciado","opciones","clave","explicacion","enunciado"]')) = 'false'
  and public.v(jsonb_set(:'OK', '{operacion,cambio,opcion}', '"z"')) = 'false'
  and public.v(jsonb_set(:'OK', '{operacion,cambio,valor_nuevo}', to_jsonb(repeat('x', 301)))) = 'false'
  and public.v(jsonb_set(:'OK', '{operacion,cambio,destino}', '{"antesDe":"R1"}')) = 'false'
  and public.v(jsonb_set(:'OK', '{operacion,cambio,cantidad}', '0')) = 'false'
  and public.v(jsonb_set(:'OK', '{operacion,cambio,cantidad}', '"3"')) = 'false'
  and public.v(jsonb_set(:'OK', '{operacion,cambio,cantidad}', '2.5')) = 'false'
  and public.v(jsonb_set(:'OK', '{operacion,cambio,total}', '-1')) = 'false'
  and public.v(jsonb_set(:'OK', '{operacion,cambio,total}', '"5"')) = 'false'
  and public.v(jsonb_set(:'OK', '{operacion,cambio,aspectos}', '["clave","explicacion"]')) = 'true'
  and public.v(jsonb_set(:'OK', '{operacion,cambio,cantidad}', '3')) = 'true');
insert into resultados (nombre, ok) values ('1d. Entradas incompletas o ajenas: false explícito, nunca NULL',
  public.v('{}') = 'false' and public.v('null') = 'false' and public.v('[]') = 'false'
  and public.v((:'OK')::jsonb #- '{operacion,cambio}') = 'false' and public.v((:'OK')::jsonb #- '{operacion,documento}') = 'false'
  and public.v(jsonb_set(:'OK', '{operacion}', 'null')) = 'false' and public.v(jsonb_set(:'OK', '{operacion,cambio}', '[]')) = 'false');

set role authenticated;
select set_config('request.jwt.claim.sub', :'A', false) \gset
select public.adquirir_turno_chat('req-op-pend-0001', :'CA', :'CA' || ':u1', repeat('6', 64), 1::smallint, null, 210) as r1 \gset
reset role;
select :'r1'::jsonb->>'ejecucion_id' as e1, :'r1'::jsonb->'turno'->>'id' as t1 \gset
set role service_role;
insert into resultados (nombre, ok) values ('2a. completar_turno_chat: documento de OTRA conversación → aclaracion_invalida; forma inválida → contenido_invalido; junto a versionDe → contenido_invalido; sin mensaje y el turno intacto',
  public.intentar(format('select public.completar_turno_chat(%L, %L, %L, %L, true, null, %L)', :'t1', :'e1', 'x', '¿Cuál?', jsonb_build_object('aclaracionDocumento', jsonb_set(jsonb_set(jsonb_set(:'OK', '{opciones,0,id}', '"otra"'), '{opciones,1,id}', '"otra"'), '{operacion,documento,id}', '"otra"')))) like '%aclaracion_invalida%'
  and public.intentar(format('select public.completar_turno_chat(%L, %L, %L, %L, true, null, %L)', :'t1', :'e1', 'x', '¿Cuál?', jsonb_build_object('aclaracionDocumento', (:'OK')::jsonb - 'operacion'))) like '%contenido_invalido%'
  and public.intentar(format('select public.completar_turno_chat(%L, %L, %L, %L, true, null, %L)', :'t1', :'e1', 'x', '¿Cuál?', jsonb_build_object('aclaracionDocumento', (:'OK')::jsonb, 'versionDe', 'act'))) like '%contenido_invalido%'
  and (select estado from public.turnos_chat where id = :'t1') = 'generating' and not exists (select 1 from public.mensajes_chat where id = :'CA' || ':turno-' || :'t1'));
select public.completar_turno_chat(:'t1', :'e1', '¿Cuál? [[ACLARACION_DOCUMENTO:x]]', '¿Cuál?', true, null, jsonb_build_object('aclaracionDocumento', (:'OK')::jsonb)) as c1 \gset
insert into resultados (nombre, ok) values ('2b. Aclaración de edición válida: completado y guardada tal cual con el mensaje; el texto crudo del turno queda en turnos_chat',
  (:'c1'::jsonb->>'resultado') = 'completado'
  and (select contenido->'aclaracionDocumento' from public.mensajes_chat where id = :'CA' || ':turno-' || :'t1') = (:'OK')::jsonb
  and (select texto_crudo from public.turnos_chat where id = :'t1') like '%ACLARACION_DOCUMENTO%');
select public.completar_turno_chat(:'t1', :'e1', 'otra', 'otra', true, null, jsonb_build_object('aclaracionDocumento', (:'OK')::jsonb)) as c2 \gset
insert into resultados (nombre, ok) values ('2c. Idempotencia: un segundo completar se rechaza; un solo mensaje',
  (:'c2'::jsonb->>'resultado') = 'rechazado' and (select count(*) from public.mensajes_chat where id = :'CA' || ':turno-' || :'t1') = 1);
reset role;
set role authenticated;
select set_config('request.jwt.claim.sub', :'A', false) \gset
insert into public.mensajes_chat (id, conversacion_id, docente_id, rol, texto, contenido) values (:'CA' || ':u2', :'CA', :'A', 'usuario', 'La de reflexión', '{}');
select public.adquirir_turno_chat('req-op-pend-0002', :'CA', :'CA' || ':u1', repeat('7', 64), 1::smallint, null, 210) as dup \gset
select public.adquirir_turno_chat('req-op-pend-0003', :'CA', :'CA' || ':u2', repeat('8', 64), 1::smallint, null, 210) as r3 \gset
select public.adquirir_turno_chat('req-op-pend-0004', :'CA', :'CA' || ':u2', repeat('9', 64), 1::smallint, null, 210) as r4 \gset
reset role;
insert into resultados (nombre, ok) values ('3a. Concurrencia (garantía existente): con un turno activo en la conversación, una segunda continuación con otro request_id se rechaza (ocupada / mensaje_en_curso)',
  (:'r3'::jsonb->>'resultado') = 'adquirido' and (:'r4'::jsonb->>'resultado') in ('ocupada', 'mensaje_en_curso')
  and (select count(*) from public.turnos_chat where conversacion_id = :'CA' and estado in ('queued', 'generating')) = 1);
insert into resultados (nombre, ok) values ('3b. Permisos: los validadores solo para authenticated y service_role; completar_turno_chat solo service_role',
  has_function_privilege('authenticated', 'public.operacion_pendiente_valida(jsonb)', 'execute') and has_function_privilege('service_role', 'public.operacion_pendiente_valida(jsonb)', 'execute')
  and not has_function_privilege('anon', 'public.operacion_pendiente_valida(jsonb)', 'execute') and not has_function_privilege('anon', 'public.aclaracion_documento_valida(jsonb)', 'execute')
  and not has_function_privilege('authenticated', 'public.completar_turno_chat(uuid, uuid, text, text, boolean, jsonb, jsonb)', 'execute'));

\echo == Resultados
select n, case when ok then '✓' else '✗' end as r, nombre from public.resultados order by n;
select count(*) filter (where not ok) as fallidas from public.resultados \gset
\if :fallidas
  \echo FALLARON :fallidas
  select 1/0;
\endif
