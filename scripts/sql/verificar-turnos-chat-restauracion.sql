-- Pruebas de la migración 20261231000001 (restauración y aclaración de
-- versiones guardadas con el mensaje del turno) en PostgreSQL LOCAL, actuando
-- como cada rol real (authenticated con su JWT, service_role).
\set ON_ERROR_STOP on
\set A 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa'
\set B 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb'
\set GA 'a1000000-0000-4000-8000-000000000001'
\set GB 'b1000000-0000-4000-8000-000000000001'
\set CA 'ca000000-0000-4000-8000-000000000001'
\set CB 'cb000000-0000-4000-8000-000000000001'

create table public.resultados (n serial primary key, nombre text not null, ok boolean not null);
grant all on public.resultados to public;
grant usage on sequence public.resultados_n_seq to public;
create function public.intentar(p_sql text) returns text language plpgsql as $$ begin execute p_sql; return 'ok'; exception when others then return coalesce(nullif(sqlerrm, ''), sqlstate); end $$;
grant execute on function public.intentar(text) to public;

insert into public.perfiles_docentes values (:'A'), (:'B');
insert into public.grupos values (:'GA', :'A'), (:'GB', :'B');
insert into public.conversaciones_chat (id, docente_id, grupo_id) values (:'CA', :'A', :'GA'), (:'CB', :'B', :'GB');
-- Grafo de versiones del docente A: v1 (raíz) → v2 (versionDe v1); otro documento d1; y un documento del docente B.
insert into public.mensajes_chat (id, conversacion_id, docente_id, rol, texto, contenido) values
  (:'CA' || ':u1', :'CA', :'A', 'usuario', 'Hazme un examen', '{}'),
  (:'CA' || ':v1', :'CA', :'A', 'asistente', '📝 EXAMEN v1', '{}'),
  (:'CA' || ':v2', :'CA', :'A', 'asistente', '📝 EXAMEN v2', '{"versionDe":"v1","documentoRaizId":"v1"}'),
  (:'CA' || ':d1', :'CA', :'A', 'asistente', '📄 CITATORIO', '{}'),
  (:'CA' || ':u2', :'CA', :'A', 'usuario', 'Regresa a la versión anterior', '{}'),
  (:'CA' || ':u3', :'CA', :'A', 'usuario', '¿La anterior o el otro?', '{}'),
  (:'CA' || ':u4', :'CA', :'A', 'usuario', 'Otra', '{}'),
  -- Restauración HISTÓRICA guardada por el cliente (compatibilidad).
  (:'CA' || ':r0', :'CA', :'A', 'asistente', 'Volví a la versión anterior del documento.', '{"restauraVersion":"v1","documentoRaizId":"v1"}'),
  (:'CB' || ':x1', :'CB', :'B', 'asistente', '📝 DE OTRO DOCENTE', '{}');

set role authenticated;
select set_config('request.jwt.claim.sub', :'A', false) \gset
select public.adquirir_turno_chat('req-rest-0001', :'CA', :'CA' || ':u2', repeat('1', 64), 1::smallint, null, 210) as r1 \gset
select :'r1'::jsonb->>'ejecucion_id' as e1, :'r1'::jsonb->'turno'->>'id' as t1 \gset
reset role;

set role service_role;
-- 1. Forma y exclusividad: nada se escribe ante un contenido inválido (atómico).
insert into resultados (nombre, ok) values ('1a. restauraVersion con versionDe o documentoOrigenId, con forma inválida o junto a una aclaración: contenido_invalido; el turno sigue intacto',
  public.intentar(format('select public.completar_turno_chat(%L, %L, %L, %L, true, null, %L)', :'t1', :'e1', 'crudo', 'Volví', '{"restauraVersion":"v1","versionDe":"v2"}')) like '%contenido_invalido%'
  and public.intentar(format('select public.completar_turno_chat(%L, %L, %L, %L, true, null, %L)', :'t1', :'e1', 'crudo', 'Volví', '{"restauraVersion":"v1","documentoOrigenId":"v2"}')) like '%contenido_invalido%'
  and public.intentar(format('select public.completar_turno_chat(%L, %L, %L, %L, true, null, %L)', :'t1', :'e1', 'crudo', 'Volví', '{"restauraVersion":"v1; drop"}')) like '%contenido_invalido%'
  and public.intentar(format('select public.completar_turno_chat(%L, %L, %L, %L, true, null, %L)', :'t1', :'e1', 'crudo', 'Volví', '{"restauraVersion":"v1","aclaracionVersion":{"accion":"restaurar","objetivo":"anterior","origenId":"v2"}}')) like '%contenido_invalido%'
  and (select estado from public.turnos_chat where id = :'t1') = 'generating' and not exists (select 1 from public.mensajes_chat where id = :'CA' || ':turno-' || :'t1'));
-- 2. Autorización del destino: otra conversación, otro docente, inexistente o un mensaje del docente.
insert into resultados (nombre, ok) values ('2a. Destino de otra conversación o docente, inexistente o del docente (no del asistente): referente_invalido, sin mensaje',
  public.intentar(format('select public.completar_turno_chat(%L, %L, %L, %L, true, null, %L)', :'t1', :'e1', 'crudo', 'Volví', '{"restauraVersion":"x1"}')) like '%referente_invalido%'
  and public.intentar(format('select public.completar_turno_chat(%L, %L, %L, %L, true, null, %L)', :'t1', :'e1', 'crudo', 'Volví', '{"restauraVersion":"no-existe"}')) like '%referente_invalido%'
  and public.intentar(format('select public.completar_turno_chat(%L, %L, %L, %L, true, null, %L)', :'t1', :'e1', 'crudo', 'Volví', '{"restauraVersion":"u1"}')) like '%referente_invalido%'
  and not exists (select 1 from public.mensajes_chat where id = :'CA' || ':turno-' || :'t1'));
-- 3. Restauración válida: atómica con el mensaje, raíz del destino.
select public.completar_turno_chat(:'t1', :'e1', 'crudo [[RESTAURA_VERSION:v1]]', 'Volví a la versión anterior del documento.', true, null, '{"restauraVersion":"v1"}') as c1 \gset
insert into resultados (nombre, ok) values ('3a. Restauración válida: completado; el mensaje del turno guarda restauraVersion y la raíz del destino, con sus metadatos de turno',
  (:'c1'::jsonb->>'resultado') = 'completado'
  and (select contenido->>'restauraVersion' from public.mensajes_chat where id = :'CA' || ':turno-' || :'t1') = 'v1'
  and (select contenido->>'documentoRaizId' from public.mensajes_chat where id = :'CA' || ':turno-' || :'t1') = 'v1'
  and (select contenido->>'turnoId' from public.mensajes_chat where id = :'CA' || ':turno-' || :'t1') = :'t1');
insert into resultados (nombre, ok) values ('3b. Restaurar no reescribe ni elimina versiones: v1, v2 y su vínculo siguen intactos',
  (select texto from public.mensajes_chat where id = :'CA' || ':v1') = '📝 EXAMEN v1'
  and (select contenido->>'versionDe' from public.mensajes_chat where id = :'CA' || ':v2') = 'v1'
  and (select count(*) from public.mensajes_chat where conversacion_id = :'CA' and rol = 'asistente' and texto like '📝 EXAMEN%') = 2);
-- 4. Idempotencia y reintento: completar otra vez se rechaza sin duplicar.
select public.completar_turno_chat(:'t1', :'e1', 'otra vez', 'Volví otra vez', true, null, '{"restauraVersion":"v2"}') as c1b \gset
insert into resultados (nombre, ok) values ('4a. Reintento o finalización tardía: rechazado; un solo mensaje y su restauración original (sin duplicados)',
  (:'c1b'::jsonb->>'resultado') = 'rechazado'
  and (select count(*) from public.mensajes_chat where id = :'CA' || ':turno-' || :'t1') = 1
  and (select contenido->>'restauraVersion' from public.mensajes_chat where id = :'CA' || ':turno-' || :'t1') = 'v1');
reset role;

-- 5. Aclaración: claves cerradas e identificadores autorizados (un turno a la vez por conversación).
set role authenticated;
select set_config('request.jwt.claim.sub', :'A', false) \gset
select public.adquirir_turno_chat('req-rest-0002', :'CA', :'CA' || ':u3', repeat('2', 64), 1::smallint, null, 210) as r2 \gset
reset role;
select :'r2'::jsonb->>'ejecucion_id' as e2, :'r2'::jsonb->'turno'->>'id' as t2 \gset
set role service_role;
insert into resultados (nombre, ok) values ('5a. aclaracionVersion con claves o valores fuera de la lista cerrada: contenido_invalido',
  public.intentar(format('select public.completar_turno_chat(%L, %L, %L, %L, true, null, %L)', :'t2', :'e2', 'crudo', '¿Cuál?', '{"aclaracionVersion":{"accion":"borrar","objetivo":"anterior","origenId":"v2"}}')) like '%contenido_invalido%'
  and public.intentar(format('select public.completar_turno_chat(%L, %L, %L, %L, true, null, %L)', :'t2', :'e2', 'crudo', '¿Cuál?', '{"aclaracionVersion":{"accion":"restaurar","objetivo":"anterior","origenId":"v2","extra":1}}')) like '%contenido_invalido%'
  and public.intentar(format('select public.completar_turno_chat(%L, %L, %L, %L, true, null, %L)', :'t2', :'e2', 'crudo', '¿Cuál?', '{"aclaracionVersion":{"accion":"restaurar","objetivo":"anterior"}}')) like '%contenido_invalido%'
  and public.intentar(format('select public.completar_turno_chat(%L, %L, %L, %L, true, null, %L)', :'t2', :'e2', 'crudo', '¿Cuál?', '{"aclaracionVersion":{"accion":"restaurar","objetivo":"anterior","origenId":"v2","varios":"si"}}')) like '%contenido_invalido%');
insert into resultados (nombre, ok) values ('5b. aclaracionVersion con un identificador de otro docente o inexistente: aclaracion_invalida, sin mensaje',
  public.intentar(format('select public.completar_turno_chat(%L, %L, %L, %L, true, null, %L)', :'t2', :'e2', 'crudo', '¿Cuál?', '{"aclaracionVersion":{"accion":"restaurar","objetivo":"anterior","origenId":"v2","otroDocumento":"x1"}}')) like '%aclaracion_invalida%'
  and public.intentar(format('select public.completar_turno_chat(%L, %L, %L, %L, true, null, %L)', :'t2', :'e2', 'crudo', '¿Cuál?', '{"aclaracionVersion":{"accion":"consultar","objetivo":"primera","origenId":"no-existe"}}')) like '%aclaracion_invalida%'
  and not exists (select 1 from public.mensajes_chat where id = :'CA' || ':turno-' || :'t2'));
select public.completar_turno_chat(:'t2', :'e2', 'crudo', '¿Te refieres a la versión anterior o al otro documento?', true, null, '{"aclaracionVersion":{"accion":"restaurar","objetivo":"anterior","origenId":"v2","version":"v1","otroDocumento":"d1"}}') as c2 \gset
insert into resultados (nombre, ok) values ('5c. Aclaración válida: guardada con el mensaje del turno, sin vínculo documental',
  (:'c2'::jsonb->>'resultado') = 'completado'
  and (select contenido->'aclaracionVersion'->>'otroDocumento' from public.mensajes_chat where id = :'CA' || ':turno-' || :'t2') = 'd1'
  and not (select contenido ? 'restauraVersion' or contenido ? 'versionDe' from public.mensajes_chat where id = :'CA' || ':turno-' || :'t2'));
reset role;

-- 6. Permisos y RLS: solo service_role completa; otro docente no ve nada.
set role authenticated;
select set_config('request.jwt.claim.sub', :'A', false) \gset
insert into resultados (nombre, ok) values ('6a. authenticated no puede completar el turno (solo service_role)',
  public.intentar(format('select public.completar_turno_chat(%L, %L, %L, %L, true, null, %L)', :'t1', :'e1', 'crudo', 'Volví', '{"restauraVersion":"v1"}')) similar to '%(permission denied|permiso denegado)%');
select set_config('request.jwt.claim.sub', :'B', false) \gset
insert into resultados (nombre, ok) values ('6b. RLS: otro docente no ve la restauración ni la aclaración',
  not exists (select 1 from public.mensajes_chat where id in (:'CA' || ':turno-' || :'t1', :'CA' || ':turno-' || :'t2')));
reset role;

-- 7. Compatibilidad histórica: la restauración que guardó el cliente no cambia.
insert into resultados (nombre, ok) values ('7a. Restauración histórica (guardada por el cliente) intacta',
  (select contenido->>'restauraVersion' from public.mensajes_chat where id = :'CA' || ':r0') = 'v1');

\echo == Resultados
select n, case when ok then '✓' else '✗' end as r, nombre from public.resultados order by n;
select count(*) filter (where not ok) as fallidas from public.resultados \gset
\if :fallidas
  \echo FALLARON :fallidas
  select 1/0;
\endif
