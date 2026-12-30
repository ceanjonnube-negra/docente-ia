-- Pruebas de la migración 20261231000005 (identidad académica canónica del
-- documento) en PostgreSQL LOCAL, actuando como cada rol real.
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
create function public.v(p jsonb) returns text language sql as $$ select coalesce(public.destino_academico_valido(p)::text, 'NULL') $$;
grant execute on function public.v(jsonb) to public;
alter table public.planeaciones add column if not exists version integer not null default 1;

insert into public.perfiles_docentes values (:'A');
insert into public.grupos values (:'GA', :'A');
insert into public.conversaciones_chat (id, docente_id, grupo_id) values (:'CA', :'A', :'GA'), (:'CA2', :'A', :'GA');
insert into public.mensajes_chat (id, conversacion_id, docente_id, rol, texto, contenido) values
  (:'CA' || ':plan', :'CA', :'A', 'asistente', '📋 PLANEACIÓN', '{}'),
  (:'CA' || ':u1', :'CA', :'A', 'usuario', 'Prepárame una hoja de actividades', '{}'),
  (:'CA' || ':u2', :'CA', :'A', 'usuario', 'Pásala a Word', '{}'),
  (:'CA2' || ':otra', :'CA2', :'A', 'asistente', '📝 OTRA', '{}');

\set P4 '{"nivel":"primaria","grado":4,"fase":4,"grupo":null,"ciclo":"2026-2027","procedencia":"linaje","desde":"plan"}'
insert into resultados (nombre, ok) values ('1a. Válidas en los tres niveles (preescolar 2.º fase 2, primaria 4.º fase 4 con letra, secundaria 3.º fase 6) y desconocida con nulos',
  public.v('{"nivel":"preescolar","grado":2,"fase":2,"grupo":null,"ciclo":null,"procedencia":"solicitud"}') = 'true'
  and public.v('{"nivel":"primaria","grado":4,"fase":4,"grupo":"B","ciclo":"2026-2027","procedencia":"grupo"}') = 'true'
  and public.v('{"nivel":"secundaria","grado":3,"fase":6,"grupo":null,"ciclo":"2026-2027","procedencia":"solicitud"}') = 'true'
  and public.v('{"nivel":"primaria","grado":null,"fase":4,"grupo":null,"ciclo":null,"procedencia":"desconocida"}') = 'true'
  and public.v(:'P4') = 'true');
insert into resultados (nombre, ok) values ('1b. Coherencia: grado fuera de su nivel, fase contradictoria, letra sin grado, ciclo no consecutivo: false',
  public.v('{"nivel":"secundaria","grado":4,"fase":6,"grupo":null,"ciclo":null,"procedencia":"solicitud"}') = 'false'
  and public.v('{"nivel":"preescolar","grado":5,"fase":2,"grupo":null,"ciclo":null,"procedencia":"solicitud"}') = 'false'
  and public.v('{"nivel":"primaria","grado":4,"fase":3,"grupo":null,"ciclo":null,"procedencia":"solicitud"}') = 'false'
  and public.v('{"nivel":"primaria","grado":null,"fase":4,"grupo":"A","ciclo":null,"procedencia":"solicitud"}') = 'false'
  and public.v('{"nivel":"primaria","grado":4,"fase":4,"grupo":null,"ciclo":"2026-2028","procedencia":"solicitud"}') = 'false');
insert into resultados (nombre, ok) values ('1c. Procedencia: desconocida con grado o letra, grupo sin nivel o grado, valor fuera de la lista: false',
  public.v('{"nivel":"primaria","grado":3,"fase":4,"grupo":null,"ciclo":null,"procedencia":"desconocida"}') = 'false'
  and public.v('{"nivel":null,"grado":3,"fase":null,"grupo":null,"ciclo":null,"procedencia":"grupo"}') = 'false'
  and public.v('{"nivel":"primaria","grado":4,"fase":4,"grupo":null,"ciclo":null,"procedencia":"ia"}') = 'false');
insert into resultados (nombre, ok) values ('1d. Forma estricta y sin NULL: clave extra o ausente, tipos erróneos (texto en grado o fase, letra en minúscula, desde inválido), null, arreglo',
  public.v(jsonb_set(:'P4', '{grupo_id}', '"x"')) = 'false'
  and public.v((:'P4')::jsonb - 'fase') = 'false'
  and public.v(jsonb_set(:'P4', '{grado}', '"4"')) = 'false'
  and public.v(jsonb_set(:'P4', '{fase}', '"4"')) = 'false'
  and public.v(jsonb_set(:'P4', '{grupo}', '"b"')) = 'false'
  and public.v(jsonb_set(:'P4', '{desde}', '"a b;"')) = 'false'
  and public.v('null') = 'false' and public.v('[]') = 'false');

-- completar_turno_chat: derivación (desde sin vínculo) y archivo derivado (desde = documentoOrigenId).
set role authenticated;
select set_config('request.jwt.claim.sub', :'A', false) \gset
select public.adquirir_turno_chat('req-identidad-0001', :'CA', :'CA' || ':u1', repeat('1', 64), 1::smallint, null, 210) as r1 \gset
reset role;
select :'r1'::jsonb->>'ejecucion_id' as e1, :'r1'::jsonb->'turno'->>'id' as t1 \gset
set role service_role;
insert into resultados (nombre, ok) values ('2a. «desde» de OTRA conversación → destino_invalido; identidad inválida → contenido_invalido; con restauración o aclaración → contenido_invalido; turno intacto',
  public.intentar(format('select public.completar_turno_chat(%L, %L, %L, %L, true, null, %L)', :'t1', :'e1', 'x', '📝 ACTIVIDAD', jsonb_build_object('contenidoDocumento', '📝 ACTIVIDAD', 'destinoAcademico', jsonb_set(:'P4', '{desde}', '"otra"')))) like '%destino_invalido%'
  and public.intentar(format('select public.completar_turno_chat(%L, %L, %L, %L, true, null, %L)', :'t1', :'e1', 'x', '📝 ACTIVIDAD', jsonb_build_object('contenidoDocumento', '📝 ACTIVIDAD', 'destinoAcademico', jsonb_set(:'P4', '{fase}', '3')))) like '%contenido_invalido%'
  and public.intentar(format('select public.completar_turno_chat(%L, %L, %L, %L, true, null, %L)', :'t1', :'e1', 'x', 'Volví', jsonb_build_object('restauraVersion', 'plan', 'destinoAcademico', :'P4'::jsonb))) like '%contenido_invalido%'
  and (select estado from public.turnos_chat where id = :'t1') = 'generating' and not exists (select 1 from public.mensajes_chat where id = :'CA' || ':turno-' || :'t1'));
select public.completar_turno_chat(:'t1', :'e1', '📝 ACTIVIDAD [[DESTINO_ACADEMICO:x]]', '📝 ACTIVIDAD', true, null, jsonb_build_object('contenidoDocumento', '📝 ACTIVIDAD', 'destinoAcademico', :'P4'::jsonb)) as c1 \gset
insert into resultados (nombre, ok) values ('2b. Derivación con identidad heredada válida: completado; guardada tal cual con el mensaje',
  (:'c1'::jsonb->>'resultado') = 'completado' and (select contenido->'destinoAcademico' from public.mensajes_chat where id = :'CA' || ':turno-' || :'t1') = :'P4'::jsonb);
select public.completar_turno_chat(:'t1', :'e1', 'otra', 'otra', true, null, jsonb_build_object('destinoAcademico', :'P4'::jsonb)) as c2 \gset
insert into resultados (nombre, ok) values ('2c. Idempotencia: un segundo completar se rechaza; un solo mensaje',
  (:'c2'::jsonb->>'resultado') = 'rechazado' and (select count(*) from public.mensajes_chat where id = :'CA' || ':turno-' || :'t1') = 1);
reset role;
set role authenticated;
select set_config('request.jwt.claim.sub', :'A', false) \gset
select public.adquirir_turno_chat('req-identidad-0002', :'CA', :'CA' || ':u2', repeat('2', 64), 1::smallint, null, 210) as r2 \gset
reset role;
select :'r2'::jsonb->>'ejecucion_id' as e2, :'r2'::jsonb->'turno'->>'id' as t2 \gset
set role service_role;
insert into resultados (nombre, ok) values ('2d. Archivo derivado: «desde» distinto de documentoOrigenId → destino_invalido',
  public.intentar(format('select public.completar_turno_chat(%L, %L, %L, %L, true, null, %L)', :'t2', :'e2', 'x', 'Tu Word', jsonb_build_object('documentoOrigenId', 'turno-' || :'t1', 'destinoAcademico', :'P4'::jsonb))) like '%destino_invalido%');
select public.completar_turno_chat(:'t2', :'e2', 'Tu Word', 'Ya tienes tu actividad en Word.', true, null, jsonb_build_object('documentoOrigenId', 'turno-' || :'t1', 'archivo', '{"tipo":"word"}'::jsonb, 'destinoAcademico', jsonb_set(:'P4', '{desde}', to_jsonb('turno-' || :'t1')))) as c3 \gset
insert into resultados (nombre, ok) values ('2e. Archivo derivado con desde = documentoOrigenId: completado; los contratos anteriores (vínculo, archivo) siguen igual',
  (:'c3'::jsonb->>'resultado') = 'completado' and (select contenido->>'documentoOrigenId' from public.mensajes_chat where id = :'CA' || ':turno-' || :'t2') = 'turno-' || :'t1');
reset role;
insert into resultados (nombre, ok) values ('3a. Permisos: destino_academico_valido para authenticated y service_role (no anon); completar_turno_chat solo service_role; misma firma',
  has_function_privilege('authenticated', 'public.destino_academico_valido(jsonb)', 'execute') and has_function_privilege('service_role', 'public.destino_academico_valido(jsonb)', 'execute')
  and not has_function_privilege('anon', 'public.destino_academico_valido(jsonb)', 'execute')
  and has_function_privilege('service_role', 'public.completar_turno_chat(uuid, uuid, text, text, boolean, jsonb, jsonb)', 'execute')
  and not has_function_privilege('authenticated', 'public.completar_turno_chat(uuid, uuid, text, text, boolean, jsonb, jsonb)', 'execute'));

\echo == Resultados
select n, case when ok then '✓' else '✗' end as r, nombre from public.resultados order by n;
select count(*) filter (where not ok) as fallidas from public.resultados \gset
\if :fallidas
  \echo FALLARON :fallidas
  select 1/0;
\endif
