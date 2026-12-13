-- Pruebas de la migración 20261215010000 (estados de entrega por docente).
\set ON_ERROR_STOP on
\set A 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa'
\set B 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb'
create function pg_temp.ok(c boolean, nombre text) returns void language sql as $$ insert into public.resultados (nombre, ok) values (nombre, coalesce(c, false)) $$;
-- Como un docente autenticado (mismo mecanismo que usa auth.uid()).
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

delete from public.novedades_docente;
insert into public.conversaciones_chat (id, docente_id) values ('cccccccc-cccc-4ccc-8ccc-cccccccccccc', :'A'), ('dddddddd-dddd-4ddd-8ddd-dddddddddddd', :'B') on conflict do nothing;
update public.novedades_oficiales set estado_central = 'publicable' where id in (select id from public.novedades_oficiales order by id limit 2);
update public.novedades_oficiales set estado_central = 'pendiente_revision' where id in (select id from public.novedades_oficiales order by id offset 2 limit 1);
create function pg_temp.msj(conv text, mid text) returns jsonb language sql as $$ select jsonb_build_object('conversacion_id', conv, 'id', conv || ':' || mid, 'mensaje_id', mid, 'texto', 'Novedades oficiales', 'contenido', '{"novedadesOficiales": {"estado": "entregada"}}'::jsonb) $$;
do $$
declare p1 uuid; p2 uuid; rv uuid; r jsonb; r2 jsonb; ca text := 'cccccccc-cccc-4ccc-8ccc-cccccccccccc'; cb text := 'dddddddd-dddd-4ddd-8ddd-dddddddddddd';
begin
  select id into p1 from public.novedades_oficiales order by id limit 1;
  select id into p2 from public.novedades_oficiales order by id offset 1 limit 1;
  select id into rv from public.novedades_oficiales order by id offset 2 limit 1;
  r := pg_temp.como('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', format('select public.vigilancia_entregar_novedades(%L::uuid[], %L::jsonb)', array[p1, p2, rv], pg_temp.msj(ca, 'novedades-abc1234')));
  perform pg_temp.ok(r->>'resultado' = 'no_publicables' and not exists (select 1 from public.novedades_docente) and not exists (select 1 from public.mensajes_chat where id like '%novedades-%'),
    'T1. Nunca se entrega lo que está en revisión (ni se guarda mensaje)');
  r := pg_temp.como('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', format('select public.vigilancia_entregar_novedades(%L::uuid[], %L::jsonb)', array[p1, p2], pg_temp.msj(ca, 'novedades-abc1234')));
  r2 := pg_temp.como('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', format('select public.vigilancia_entregar_novedades(%L::uuid[], %L::jsonb)', array[p1, p2], pg_temp.msj(ca, 'novedades-abc1234')));
  perform pg_temp.ok(r->>'resultado' = 'entregada' and r2->>'resultado' = 'entregada' and (r2->>'repetida')::boolean
    and (select count(*) from public.novedades_docente) = 2 and (select count(*) from public.mensajes_chat where id = ca || ':novedades-abc1234') = 1,
    'T2. Entrega y mensaje se guardan juntos; repetir la misma entrega (respuesta perdida) es idempotente: un solo mensaje');
  r := pg_temp.como('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', format('select public.vigilancia_entregar_novedades(%L::uuid[], %L::jsonb)', array[p1], pg_temp.msj(ca, 'novedades-otra999')));
  perform pg_temp.ok(r->>'resultado' = 'parcial' and (r->'ya_entregadas') ? p1::text and not exists (select 1 from public.mensajes_chat where id like '%novedades-otra999'),
    'T3. Otra sesión o dispositivo: lo ya entregado no se repite y no se guarda un segundo mensaje');
  r := pg_temp.como('bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb', format('select public.vigilancia_entregar_novedades(%L::uuid[], %L::jsonb)', array[p1], pg_temp.msj(ca, 'novedades-ajena12')));
  perform pg_temp.ok(r->>'error' = 'conversacion_no_escribible' and not exists (select 1 from public.novedades_docente where docente_id = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb'),
    'T4. Un docente no puede entregar en la conversación de otro (todo o nada: tampoco queda su entrega)');
  r := pg_temp.como('bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb', format('select public.vigilancia_entregar_novedades(%L::uuid[], %L::jsonb)', array[p1], pg_temp.msj(cb, 'novedades-ghi7890')));
  perform pg_temp.como('bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb', format('select to_jsonb(public.vigilancia_marcar_novedades(%L::uuid[], %L))', array[p1, p2], 'descartada'));
  perform pg_temp.ok(r->>'resultado' = 'entregada' and (select estado from public.novedades_docente where docente_id = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa' and novedad_id = p1) = 'entregada'
    and (select estado from public.novedades_docente where docente_id = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb' and novedad_id = p1) = 'descartada',
    'T5. Cada docente tiene su propia entrega y solo cambia SUS estados');
  perform pg_temp.como('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', format('select to_jsonb(public.vigilancia_marcar_novedades(%L::uuid[], %L))', array[p1], 'vista'));
  perform pg_temp.como('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', format('select to_jsonb(public.vigilancia_marcar_novedades(%L::uuid[], %L))', array[p2], 'descartada'));
  perform pg_temp.como('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', format('select to_jsonb(public.vigilancia_marcar_novedades(%L::uuid[], %L))', array[p1, p2], 'vista'));
  perform pg_temp.ok((select estado = 'vista' and vista_en is not null from public.novedades_docente where docente_id = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa' and novedad_id = p1)
    and (select estado = 'descartada' and vista_en is null from public.novedades_docente where docente_id = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa' and novedad_id = p2),
    'T6. Entregada → vista; descartada es final');
  perform pg_temp.ok(pg_temp.como(null, format('select public.vigilancia_entregar_novedades(%L::uuid[], %L::jsonb)', array[p1], pg_temp.msj(ca, 'novedades-abc1234')))->>'error' = 'no_autenticado'
    and pg_temp.como('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', format('select public.vigilancia_entregar_novedades(%L::uuid[], %L::jsonb)', array[p1], jsonb_build_object('conversacion_id', ca, 'id', 'otro', 'mensaje_id', 'novedades-abc1234', 'texto', 'x')))->>'error' = 'parametros_invalidos',
    'T7. Sin sesión no se entrega nada; la fila del mensaje debe corresponder a su conversación e identidad');
end $$;
set role anon;
select pg_temp.ok(public.intentar($$select public.vigilancia_entregar_novedades(array[gen_random_uuid()], '{}'::jsonb)$$) like '42501%', 'T8. Un usuario anónimo no puede invocar la entrega');
reset role;
