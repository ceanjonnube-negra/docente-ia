-- Pruebas de la migración 20261231000003 (residuales con ámbito opcional) en
-- PostgreSQL LOCAL, actuando como cada rol real (authenticated con su JWT,
-- service_role).
\set ON_ERROR_STOP on
\set A 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa'
\set GA 'a1000000-0000-4000-8000-000000000001'
\set CA 'ca000000-0000-4000-8000-000000000001'

create table public.resultados (n serial primary key, nombre text not null, ok boolean not null);
grant all on public.resultados to public;
grant usage on sequence public.resultados_n_seq to public;
create function public.intentar(p_sql text) returns text language plpgsql as $$ begin execute p_sql; return 'ok'; exception when others then return coalesce(nullif(sqlerrm, ''), sqlstate); end $$;
grant execute on function public.intentar(text) to public;
-- Resultado EXACTO (true / false / null): una estructura incompleta nunca da NULL.
create function public.validez(p jsonb) returns text language sql as $$ select coalesce(public.residuales_material_validos(p)::text, 'NULL') $$;
grant execute on function public.validez(jsonb) to public;
-- La base local mínima no trae la versión de las planeaciones (la usa completar_turno_chat desde 20261231000002).
alter table public.planeaciones add column if not exists version integer not null default 1;

insert into public.perfiles_docentes values (:'A');
insert into public.grupos values (:'GA', :'A');
insert into public.conversaciones_chat (id, docente_id, grupo_id) values (:'CA', :'A', :'GA');
insert into public.mensajes_chat (id, conversacion_id, docente_id, rol, texto, contenido) values
  (:'CA' || ':u1', :'CA', :'A', 'usuario', 'Hazme un examen de dos partes', '{}'),
  (:'CA' || ':u2', :'CA', :'A', 'usuario', 'Otro examen', '{}');

insert into resultados (nombre, ok) values ('1a. Con ámbito (1..99, con reactivo numérico) y el contrato anterior sin ámbito: válidos',
  public.validez('[{"reactivo":2,"defecto":"clave_incorrecta","ambito":2}]') = 'true'
  and public.validez('[{"reactivo":2,"defecto":"clave_incorrecta"},{"reactivo":null,"defecto":"puntaje_incoherente"}]') = 'true'
  and public.validez('[{"reactivo":99,"defecto":"recurso_ausente","ambito":99}]') = 'true');
insert into resultados (nombre, ok) values ('1b. Ámbito inválido (0, 100, texto, decimal, null, en un residual del material): false',
  public.validez('[{"reactivo":2,"defecto":"clave_incorrecta","ambito":0}]') = 'false'
  and public.validez('[{"reactivo":2,"defecto":"clave_incorrecta","ambito":100}]') = 'false'
  and public.validez('[{"reactivo":2,"defecto":"clave_incorrecta","ambito":"2"}]') = 'false'
  and public.validez('[{"reactivo":2,"defecto":"clave_incorrecta","ambito":2.5}]') = 'false'
  and public.validez('[{"reactivo":2,"defecto":"clave_incorrecta","ambito":null}]') = 'false'
  and public.validez('[{"reactivo":null,"defecto":"puntaje_incoherente","ambito":1}]') = 'false');
insert into resultados (nombre, ok) values ('1c. Estructuras incompletas o ajenas: false explícito, nunca NULL (sin defecto, sin reactivo, clave extra, defecto desconocido, vacío, no arreglo, null)',
  public.validez('[{"reactivo":2,"ambito":2}]') = 'false'
  and public.validez('[{"defecto":"clave_incorrecta","ambito":2}]') = 'false'
  and public.validez('[{"reactivo":2,"defecto":"clave_incorrecta","ambito":2,"seccion":"S5"}]') = 'false'
  and public.validez('[{"reactivo":2,"defecto":"inventado","ambito":2}]') = 'false'
  and public.validez('[]') = 'false'
  and public.validez('{"reactivo":2,"defecto":"clave_incorrecta"}') = 'false'
  and public.validez('null') = 'false'
  and public.validez('[null]') = 'false');

set role authenticated;
select set_config('request.jwt.claim.sub', :'A', false) \gset
select public.adquirir_turno_chat('req-res-ambito-0001', :'CA', :'CA' || ':u1', repeat('4', 64), 1::smallint, null, 210) as r1 \gset
reset role;
select :'r1'::jsonb->>'ejecucion_id' as e1, :'r1'::jsonb->'turno'->>'id' as t1 \gset
set role service_role;
insert into resultados (nombre, ok) values ('2a. completar_turno_chat con un residual de ámbito inválido: contenido_invalido; sin mensaje y el turno sigue intacto',
  public.intentar(format('select public.completar_turno_chat(%L, %L, %L, %L, true, null, %L)', :'t1', :'e1', 'x', 'Examen', '{"contenidoDocumento":"📝 EXAMEN","residuales":[{"reactivo":2,"defecto":"clave_incorrecta","ambito":0}]}')) like '%contenido_invalido%'
  and (select estado from public.turnos_chat where id = :'t1') = 'generating' and not exists (select 1 from public.mensajes_chat where id = :'CA' || ':turno-' || :'t1'));
select public.completar_turno_chat(:'t1', :'e1', 'Examen', 'Examen', true, null, '{"contenidoDocumento":"📝 EXAMEN","residuales":[{"reactivo":2,"defecto":"clave_incorrecta","ambito":2},{"reactivo":2,"defecto":"clave_incorrecta","ambito":1}]}') as c1 \gset
insert into resultados (nombre, ok) values ('2b. Residuales con ámbito válidos: completado; se guardan tal cual con el mensaje (misma inserción)',
  (:'c1'::jsonb->>'resultado') = 'completado'
  and (select contenido->'residuales' from public.mensajes_chat where id = :'CA' || ':turno-' || :'t1') = '[{"reactivo":2,"defecto":"clave_incorrecta","ambito":2},{"reactivo":2,"defecto":"clave_incorrecta","ambito":1}]'::jsonb);
select public.completar_turno_chat(:'t1', :'e1', 'otra', 'otra', true, null, '{"residuales":[{"reactivo":1,"defecto":"clave_incorrecta","ambito":1}]}') as c2 \gset
insert into resultados (nombre, ok) values ('2c. Idempotencia: un segundo completar se rechaza y el mensaje no cambia',
  (:'c2'::jsonb->>'resultado') = 'rechazado' and (select count(*) from public.mensajes_chat where id = :'CA' || ':turno-' || :'t1') = 1
  and (select jsonb_array_length(contenido->'residuales') from public.mensajes_chat where id = :'CA' || ':turno-' || :'t1') = 2);
reset role;
set role authenticated;
select set_config('request.jwt.claim.sub', :'A', false) \gset
select public.adquirir_turno_chat('req-res-ambito-0002', :'CA', :'CA' || ':u2', repeat('5', 64), 1::smallint, null, 210) as r2 \gset
reset role;
select :'r2'::jsonb->>'ejecucion_id' as e2, :'r2'::jsonb->'turno'->>'id' as t2 \gset
set role service_role;
select public.completar_turno_chat(:'t2', :'e2', 'Examen', 'Examen', true, null, '{"contenidoDocumento":"📝 EXAMEN","residuales":[{"reactivo":3,"defecto":"opcion_vacia"}]}') as c3 \gset
insert into resultados (nombre, ok) values ('2d. Compatibilidad: residuales del contrato anterior (sin ámbito) se aceptan igual que antes',
  (:'c3'::jsonb->>'resultado') = 'completado');
reset role;
insert into resultados (nombre, ok) values ('3a. Permisos: solo authenticated y service_role ejecutan el validador; completar_turno_chat solo service_role; firmas sin cambios',
  has_function_privilege('authenticated', 'public.residuales_material_validos(jsonb)', 'execute') and has_function_privilege('service_role', 'public.residuales_material_validos(jsonb)', 'execute')
  and not has_function_privilege('anon', 'public.residuales_material_validos(jsonb)', 'execute')
  and has_function_privilege('service_role', 'public.completar_turno_chat(uuid, uuid, text, text, boolean, jsonb, jsonb)', 'execute')
  and not has_function_privilege('authenticated', 'public.completar_turno_chat(uuid, uuid, text, text, boolean, jsonb, jsonb)', 'execute'));

\echo == Resultados
select n, case when ok then '✓' else '✗' end as r, nombre from public.resultados order by n;
select count(*) filter (where not ok) as fallidas from public.resultados \gset
\if :fallidas
  \echo FALLARON :fallidas
  select 1/0;
\endif
