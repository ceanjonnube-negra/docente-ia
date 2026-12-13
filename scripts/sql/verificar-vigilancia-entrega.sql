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
update public.novedades_oficiales set estado_central = 'publicable' where id in (select id from public.novedades_oficiales order by id limit 2);
update public.novedades_oficiales set estado_central = 'pendiente_revision' where id in (select id from public.novedades_oficiales order by id offset 2 limit 1);
do $$
declare p1 uuid; p2 uuid; rv uuid; r jsonb; r2 jsonb;
begin
  select id into p1 from public.novedades_oficiales order by id limit 1;
  select id into p2 from public.novedades_oficiales order by id offset 1 limit 1;
  select id into rv from public.novedades_oficiales order by id offset 2 limit 1;
  r := pg_temp.como('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', format('select public.vigilancia_entregar_novedades(%L::uuid[], %L)', array[p1, p2, rv], 'novedades-abc123'));
  r2 := pg_temp.como('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', format('select public.vigilancia_entregar_novedades(%L::uuid[], %L)', array[p1, p2], 'novedades-def456'));
  perform pg_temp.ok(jsonb_array_length(r->'nuevas') = 2 and not (r->'nuevas') ? rv::text and jsonb_array_length(r2->'nuevas') = 0
    and (select count(*) from public.novedades_docente where docente_id = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa') = 2
    and (select bool_and(mensaje_id = 'novedades-abc123') from public.novedades_docente),
    'T1. Entregar es idempotente (una segunda entrega no duplica ni cambia el mensaje) y nunca incluye lo que está en revisión');
  r := pg_temp.como('bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb', format('select public.vigilancia_entregar_novedades(%L::uuid[], %L)', array[p1], 'novedades-ghi789'));
  perform pg_temp.ok(jsonb_array_length(r->'nuevas') = 1 and (select count(*) from public.novedades_docente) = 3,
    'T2. Cada docente tiene su propia entrega de la misma novedad central');
  perform pg_temp.como('bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb', format('select to_jsonb(public.vigilancia_marcar_novedades(%L::uuid[], %L))', array[p1, p2], 'descartada'));
  perform pg_temp.ok((select estado from public.novedades_docente where docente_id = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa' and novedad_id = p1) = 'entregada'
    and (select estado from public.novedades_docente where docente_id = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb' and novedad_id = p1) = 'descartada',
    'T3. Un docente solo cambia SUS estados (descartar como B no toca la entrega de A)');
  perform pg_temp.como('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', format('select to_jsonb(public.vigilancia_marcar_novedades(%L::uuid[], %L))', array[p1], 'vista'));
  perform pg_temp.como('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', format('select to_jsonb(public.vigilancia_marcar_novedades(%L::uuid[], %L))', array[p2], 'descartada'));
  perform pg_temp.como('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', format('select to_jsonb(public.vigilancia_marcar_novedades(%L::uuid[], %L))', array[p1, p2], 'vista'));
  perform pg_temp.ok((select estado = 'vista' and vista_en is not null from public.novedades_docente where docente_id = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa' and novedad_id = p1)
    and (select estado = 'descartada' and vista_en is null from public.novedades_docente where docente_id = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa' and novedad_id = p2),
    'T4. Entregada → vista; descartada es final (una «vista» posterior no la rebaja)');
  perform pg_temp.ok(pg_temp.como(null, format('select public.vigilancia_entregar_novedades(%L::uuid[], %L)', array[p1], 'novedades-abc123'))->>'error' = 'no_autenticado'
    and pg_temp.como('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', format('select public.vigilancia_entregar_novedades(%L::uuid[], %L)', array[p1], 'otro-id'))->>'error' = 'parametros_invalidos',
    'T5. Sin sesión no se entrega nada; identificadores de mensaje inválidos se rechazan');
end $$;
set role anon;
select pg_temp.ok(public.intentar($$select public.vigilancia_entregar_novedades(array[gen_random_uuid()], 'novedades-abc123')$$) like '42501%', 'T6. Un usuario anónimo no puede invocar la entrega');
reset role;
