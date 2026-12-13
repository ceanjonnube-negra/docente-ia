-- Pruebas de la migración 20261215030000 (entrega en la pantalla inicial con
-- snapshot como fuente única de verdad).
\set ON_ERROR_STOP on
\set A 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa'
\set B 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb'
create function pg_temp.ok(c boolean, nombre text) returns void language sql as $$ insert into public.resultados (nombre, ok) values (nombre, coalesce(c, false)) $$;
create function pg_temp.como(docente uuid, p_sql text) returns jsonb language plpgsql as $$
declare r jsonb;
begin
  perform set_config('request.jwt.claims', json_build_object('sub', docente, 'role', 'authenticated')::text, true);
  perform set_config('request.jwt.claim.sub', docente::text, true);
  set local role authenticated;
  execute p_sql into r;
  reset role;
  return r;
exception when others then
  reset role;
  return jsonb_build_object('error', sqlerrm);
end $$;
create function pg_temp.entregar(docente uuid, novedades uuid[], texto text) returns jsonb language sql as $$
  select pg_temp.como(docente, format('select public.vigilancia_entregar_novedades(%L::uuid[], %L::uuid[], %L, %L::jsonb)', novedades,
    (select array_agg(n.version_id order by array_position(novedades, n.id)) from public.novedades_oficiales n where n.id = any(novedades)), texto, '{"novedadesOficiales": {}}'))
$$;

delete from public.novedades_docente; delete from public.mensajes_chat where id like '%novedades-%';
update public.novedades_oficiales set estado_central = 'publicable' where id in (select id from public.novedades_oficiales order by id limit 4);
update public.novedades_oficiales set estado_central = 'pendiente_revision' where id in (select id from public.novedades_oficiales order by id offset 4 limit 1);
do $$
declare p1 uuid; p2 uuid; p3 uuid; p4 uuid; rv uuid; r jsonb; e1 text; e2 text; e3 text; conv uuid := 'cccccccc-cccc-4ccc-8ccc-cccccccccccc';
begin
  select id into p1 from public.novedades_oficiales order by id limit 1;
  select id into p2 from public.novedades_oficiales order by id offset 1 limit 1;
  select id into p3 from public.novedades_oficiales order by id offset 2 limit 1;
  select id into p4 from public.novedades_oficiales order by id offset 3 limit 1;
  select id into rv from public.novedades_oficiales order by id offset 4 limit 1;

  r := pg_temp.entregar('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', array[p1, p2], 'Hay 2 novedades oficiales');
  e1 := r#>>'{entrega,id}';
  perform pg_temp.ok(r->>'resultado' = 'entregada' and e1 ~ '^novedades-[a-z0-9]{16}$'
    and (select texto = 'Hay 2 novedades oficiales' and contenido->>'entrega' = e1 and cardinality(versiones) = 2 and estado = 'entregada' from public.entregas_novedades where id = e1)
    and (select count(*) from public.novedades_docente where mensaje_id = e1) = 2
    and not exists (select 1 from public.mensajes_chat where id like '%novedades-%')
    and (select count(*) from public.conversaciones_chat where id not in ('cccccccc-cccc-4ccc-8ccc-cccccccccccc', 'dddddddd-dddd-4ddd-8ddd-dddddddddddd', 'eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee', 'ffffffff-ffff-4fff-8fff-ffffffffffff')) = 0,
    'S1. Entrega con snapshot exacto (texto, identidad, versiones) como fuente única; no crea conversaciones ni mensajes de chat');
  perform pg_temp.ok(pg_temp.entregar('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', array[rv], 'x')->>'resultado' = 'no_publicables'
    and pg_temp.como('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', format('select public.vigilancia_entregar_novedades(%L::uuid[], %L::uuid[], %L, %L::jsonb)', array[p3], array[gen_random_uuid()], 'x', '{}'))->>'resultado' = 'no_publicables'
    and pg_temp.entregar('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', array[p1], 'x')->>'resultado' = 'parcial',
    'S2. No se entrega lo que está en revisión, una versión distinta a la vigente ni lo ya entregado');

  -- Vista no oculta; una entrega nueva sustituye solo a la ya vista.
  perform pg_temp.como('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', format('select to_jsonb(public.vigilancia_marcar_entrega(%L, %L))', e1, 'vista'));
  e2 := pg_temp.entregar('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', array[p3], 'Hay una novedad')#>>'{entrega,id}';
  e3 := pg_temp.entregar('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', array[p4], 'Otra novedad')#>>'{entrega,id}';
  perform pg_temp.ok((select estado from public.entregas_novedades where id = e1) = 'sustituida' and (select estado from public.entregas_novedades where id = e2) = 'entregada'
    and (select estado from public.entregas_novedades where id = e3) = 'entregada',
    'S3. «Vista» no oculta; una entrega nueva sustituye a la ya vista y conserva las anteriores no vistas');

  -- Acciones vinculadas a la entrega exacta.
  perform pg_temp.como('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', format('select to_jsonb(public.vigilancia_marcar_entrega(%L, %L))', 'novedades-05ckfeh2', 'descartada'));
  perform pg_temp.ok((select count(*) from public.entregas_novedades where estado = 'descartada') = 0 and (select count(*) from public.novedades_docente where estado = 'descartada') = 0,
    'S4. Las acciones de un mensaje antiguo (otra identidad) no modifican entregas nuevas');
  perform pg_temp.ok(pg_temp.como('bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb', format('select to_jsonb(public.vigilancia_marcar_entrega(%L, %L))', e2, 'descartada')) #>> '{}' = 'sin_cambios'
    and (select estado from public.entregas_novedades where id = e2) = 'entregada'
    and pg_temp.como('bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb', 'select coalesce(jsonb_agg(id), ''[]'') from public.entregas_novedades') = '[]'::jsonb,
    'S5. Aislamiento: otro docente no ve ni modifica las entregas ajenas');

  -- Inicio de conversación: incorporación una sola vez.
  insert into public.conversaciones_chat (id, docente_id) values (conv, 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa') on conflict do nothing;
  r := pg_temp.como('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', format('select public.vigilancia_incorporar_entregas(%L::text[], %L::uuid)', array[e2, e3], conv));
  perform pg_temp.ok(jsonb_array_length(r->'incorporadas') = 2
    and jsonb_array_length(pg_temp.como('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', format('select public.vigilancia_incorporar_entregas(%L::text[], %L::uuid)', array[e2, e3], conv))->'incorporadas') = 0
    and (select bool_and(estado = 'incorporada' and conversacion_id = conv) from public.entregas_novedades where id in (e2, e3)),
    'S6. Al iniciar una conversación, las entregas se incorporan una sola vez');
  perform pg_temp.como('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', format('select to_jsonb(public.vigilancia_marcar_entrega(%L, %L))', e2, 'descartada'));
  perform pg_temp.como('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', format('select to_jsonb(public.vigilancia_marcar_entrega(%L, %L))', e2, 'vista'));
  perform pg_temp.ok((select estado = 'descartada' from public.entregas_novedades where id = e2) and (select bool_and(estado = 'descartada') from public.novedades_docente where mensaje_id = e2),
    'S7. Descartar es definitivo (una «vista» posterior no lo revierte)');
  perform pg_temp.ok(pg_temp.como(null, format('select public.vigilancia_marcar_entrega(%L, %L)', e3, 'vista'))->>'error' = 'no_autenticado'
    and pg_temp.como('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', format('select public.vigilancia_incorporar_entregas(%L::text[], %L::uuid)', array[e3], 'dddddddd-dddd-4ddd-8ddd-dddddddddddd'))->>'error' = 'parametros_invalidos',
    'S8. Sin sesión no se marca nada; no se incorpora en una conversación ajena');
end $$;
set role anon;
select pg_temp.ok(public.intentar('select count(*) from public.entregas_novedades') like '42501%', 'S9. Un usuario anónimo no lee entregas');
reset role;
