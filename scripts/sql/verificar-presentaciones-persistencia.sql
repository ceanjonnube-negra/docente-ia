-- Pruebas de la migración 20261222000000 (presentaciones del MPI: escritura
-- solo por completar_turno_chat y protección en mensajes_chat) en PostgreSQL
-- local, sobre la base mínima y las migraciones de turnos.
-- Ejecutor: scripts/verificar-presentaciones-sql.sh
\set ON_ERROR_STOP on
\set A 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa'
\set B 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb'
\set CA 'ca000000-0000-4000-8000-000000000001'
\set CB 'cb000000-0000-4000-8000-000000000001'

-- Política de actualización idéntica a E2E/Production (la base mínima no la trae).
create policy mensajes_chat_update_propio on public.mensajes_chat for update
  using (docente_id = auth.uid() and public.conversacion_escribible(conversacion_id))
  with check (docente_id = auth.uid() and public.conversacion_escribible(conversacion_id));

create table public.resultados (n serial primary key, nombre text not null, ok boolean not null);
grant all on public.resultados to authenticated, service_role;
grant usage on sequence public.resultados_n_seq to authenticated, service_role;

insert into public.perfiles_docentes values (:'A'), (:'B');
insert into public.conversaciones_chat (id, docente_id) values (:'CA', :'A'), (:'CB', :'B');
-- Mensajes históricos (sin presentaciones), con fuentes y archivo.
insert into public.mensajes_chat (id, conversacion_id, docente_id, rol, texto, contenido) values
  (:'CA' || ':msg-historico', :'CA', :'A', 'asistente', 'Respuesta histórica', '{"fuentesConfirmadas":[{"tipo":"asistencia"}],"archivo":{"nombre":"a.pdf"}}'),
  (:'CB' || ':msg-ajeno', :'CB', :'B', 'asistente', 'De otro docente', '{}');

create function pg_temp.ok(c boolean, nombre text) returns void language sql as $$ insert into public.resultados (nombre, ok) values (nombre, coalesce(c, false)) $$;
create function pg_temp.pres(p_id text, p_clase text default 'datos_internos') returns jsonb language sql as $$
  select jsonb_build_object('v', 1, 'id', p_id, 'tipo', 'barras',
    'procedencia', case when p_clase = 'datos_internos' then jsonb_build_object('clase', p_clase, 'herramienta', 'consultar_asistencia_grupo') else jsonb_build_object('clase', p_clase) end,
    'contenido', jsonb_build_object('titulo', 'Asistencia', 'descripcion', 'Faltas por alumno'),
    'datos', jsonb_build_object('categorias', jsonb_build_array()))
$$;
create function pg_temp.turno(p_req text) returns public.turnos_chat language sql as $$
  insert into public.turnos_chat (docente_id, conversacion_id, request_id, estado, huella_solicitud, protocolo, ejecucion_id, vence_en)
  values ('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', 'ca000000-0000-4000-8000-000000000001', p_req, 'generating', repeat('a', 64), 1, gen_random_uuid(), now() + interval '5 minutes') returning *
$$;
-- Como el servidor real: service_role llama a completar_turno_chat.
create function pg_temp.completar(t public.turnos_chat, p_contenido jsonb) returns jsonb language plpgsql as $$
declare r jsonb;
begin
  set local role service_role;
  r := public.completar_turno_chat(t.id, t.ejecucion_id, 'Texto crudo', 'Texto del turno', true, null, p_contenido);
  reset role;
  return r;
end $$;
-- Como un cliente con su sesión (RLS): devuelve 'ok:<filas>' o el error.
create function pg_temp.como(p_docente uuid, p_rol text, p_sql text) returns text language plpgsql as $$
declare filas int;
begin
  perform set_config('request.jwt.claim.sub', p_docente::text, true);
  execute format('set local role %I', p_rol);
  execute p_sql;
  get diagnostics filas = row_count;
  reset role;
  return 'ok:' || filas;
exception when others then
  return sqlerrm;
end $$;
create function pg_temp.contenido(p_id text) returns jsonb language sql as $$ select contenido from public.mensajes_chat where id = p_id $$;
create function pg_temp.cerrar(t_id uuid) returns void language sql as $$ update public.turnos_chat set estado = 'failed', codigo_error = 'interrumpido' where id = t_id $$;

do $$
declare
  t public.turnos_chat; r jsonb; c jsonb; err text; m text; antes jsonb;
  A uuid := 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa'; B uuid := 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
  P1 jsonb := pg_temp.pres('pres_' || repeat('a', 32));
  P2 jsonb := pg_temp.pres('pres_' || repeat('b', 32));
begin
  -- 1. Flujo autorizado del servidor
  t := pg_temp.turno('req-pres-000001');
  r := pg_temp.completar(t, jsonb_build_object('presentaciones', jsonb_build_array(P1)));
  m := (select mensaje_asistente_id from public.turnos_chat where id = t.id);
  c := pg_temp.contenido(m);
  perform pg_temp.ok(r->>'resultado' = 'completado' and c->'presentaciones' = jsonb_build_array(P1) and (select texto from public.mensajes_chat where id = m) = 'Texto del turno' and c ? 'turnoId',
    '1a. completar_turno_chat guarda la presentación con el texto y la identidad del turno, en la misma transacción');
  perform pg_temp.ok(current_setting('docente_ia.persistir_presentaciones', true) is distinct from 'on', '1b. La autorización se apaga al terminar la inserción');
  t := pg_temp.turno('req-pres-000002');
  r := pg_temp.completar(t, jsonb_build_object('archivo', jsonb_build_object('nombre', 'x.pdf')));
  perform pg_temp.ok(r->>'resultado' = 'completado' and not (pg_temp.contenido((select mensaje_asistente_id from public.turnos_chat where id = t.id)) ? 'presentaciones'), '1c. Mensajes sin presentaciones: exactamente como antes');

  -- 2. Validación esencial en la base
  t := pg_temp.turno('req-pres-000003');
  foreach c in array array[
    jsonb_build_object('presentaciones', '[]'::jsonb),
    jsonb_build_object('presentaciones', jsonb_build_array(P1, P2, pg_temp.pres('pres_' || repeat('c', 32)), pg_temp.pres('pres_' || repeat('d', 32)), pg_temp.pres('pres_' || repeat('e', 32)))),
    jsonb_build_object('presentaciones', jsonb_build_array(P1, P1)),
    jsonb_build_object('presentaciones', jsonb_build_array(P1 || '{"id":"pres_x"}')),
    jsonb_build_object('presentaciones', jsonb_build_array(P1 || '{"v":2}')),
    jsonb_build_object('presentaciones', jsonb_build_array(P1 || '{"procedencia":{"clase":"datos_reales"}}')),
    jsonb_build_object('presentaciones', jsonb_build_array(P1 || jsonb_build_object('datos', jsonb_build_object('x', repeat('z', 120000))))),
    jsonb_build_object('presentaciones', '"texto"'::jsonb)
  ] loop
    begin r := pg_temp.completar(t, c); err := 'sin error'; exception when others then err := sqlerrm; end;
    perform pg_temp.ok(err = 'contenido_invalido', '2. Presentaciones inválidas se rechazan: ' || left(c::text, 70));
  end loop;
  perform pg_temp.ok((select estado from public.turnos_chat where id = t.id) = 'generating' and (select mensaje_asistente_id from public.turnos_chat where id = t.id) is null, '2z. Tras los rechazos el turno sigue en curso, sin mensaje parcial');
  perform pg_temp.cerrar(t.id);

  -- 3. Sincronización del cliente (docente A, RLS)
  antes := pg_temp.contenido(m);
  err := pg_temp.como(A, 'authenticated', format($q$update public.mensajes_chat set contenido = %L::jsonb where id = %L$q$, (antes - 'presentaciones') || '{"fuentesConfirmadas":[{"tipo":"asistencia"}]}', m));
  c := pg_temp.contenido(m);
  perform pg_temp.ok(err = 'ok:1' and c->'presentaciones' = jsonb_build_array(P1) and c->'fuentesConfirmadas' = '[{"tipo":"asistencia"}]' and c ? 'turnoId',
    '3a. El cliente reemplaza contenido sin el campo (agrega fuentes): las presentaciones del servidor se conservan');
  err := pg_temp.como(A, 'authenticated', format($q$update public.mensajes_chat set contenido = contenido - 'presentaciones' where id = %L$q$, m));
  perform pg_temp.ok(err = 'ok:1' and pg_temp.contenido(m)->'presentaciones' = jsonb_build_array(P1), '3b. Quitar el campo explícitamente no lo borra');
  err := pg_temp.como(A, 'authenticated', format($q$update public.mensajes_chat set contenido = jsonb_set(contenido, '{presentaciones}', %L::jsonb) where id = %L$q$, jsonb_build_array(P2), m));
  perform pg_temp.ok(err = 'presentaciones_solo_servidor' and pg_temp.contenido(m)->'presentaciones' = jsonb_build_array(P1), '3c. Sustituirlas desde el cliente se rechaza y la fila no cambia');
  err := pg_temp.como(A, 'authenticated', format($q$update public.mensajes_chat set contenido = jsonb_set(contenido, '{presentaciones}', '[]'::jsonb) where id = %L$q$, m));
  perform pg_temp.ok(err = 'presentaciones_solo_servidor', '3d. Vaciarlas desde el cliente se rechaza');
  err := pg_temp.como(A, 'authenticated', format($q$update public.mensajes_chat set texto = texto where id = %L$q$, m));
  perform pg_temp.ok(err = 'ok:1' and pg_temp.contenido(m)->'presentaciones' = jsonb_build_array(P1), '3e. Una actualización sin tocar contenido (mismas presentaciones) se permite');
  err := pg_temp.como(A, 'authenticated', format($q$insert into public.mensajes_chat (id, conversacion_id, docente_id, rol, texto, contenido) values (%L, %L, %L, 'asistente', 'x', %L::jsonb)$q$,
    'ca000000-0000-4000-8000-000000000001:msg-falso', 'ca000000-0000-4000-8000-000000000001', A, jsonb_build_object('presentaciones', jsonb_build_array(P2))));
  perform pg_temp.ok(err = 'presentaciones_solo_servidor' and pg_temp.contenido('ca000000-0000-4000-8000-000000000001:msg-falso') is null, '3f. Introducir presentaciones en un mensaje nuevo desde el cliente se rechaza');
  err := pg_temp.como(A, 'authenticated', format($q$insert into public.mensajes_chat (id, conversacion_id, docente_id, rol, texto, contenido) values (%L, %L, %L, 'asistente', 'x', %L::jsonb)
    on conflict (id) do update set contenido = excluded.contenido, texto = excluded.texto$q$,
    m, 'ca000000-0000-4000-8000-000000000001', A, (antes - 'presentaciones') || '{"copiado":true}'));
  perform pg_temp.ok(err = 'ok:1' and pg_temp.contenido(m)->'presentaciones' = jsonb_build_array(P1) and (pg_temp.contenido(m)->>'copiado') = 'true', '3g. Upsert del cliente (como la sincronización real): conserva las presentaciones');
  perform set_config('docente_ia.persistir_presentaciones', 'on', true);
  err := pg_temp.como(A, 'authenticated', format($q$update public.mensajes_chat set contenido = jsonb_set(contenido, '{presentaciones}', %L::jsonb) where id = %L$q$, jsonb_build_array(P2), m));
  perform set_config('docente_ia.persistir_presentaciones', 'off', true);
  perform pg_temp.ok(err = 'presentaciones_solo_servidor' and pg_temp.contenido(m)->'presentaciones' = jsonb_build_array(P1), '3h. Aunque un cliente fijara el ajuste de autorización, su rol no lo habilita');

  -- 4. Otros escritores y aislamiento
  err := pg_temp.como(A, 'service_role', format($q$update public.mensajes_chat set contenido = jsonb_set(contenido, '{presentaciones}', %L::jsonb) where id = %L$q$, jsonb_build_array(P2), m));
  perform pg_temp.ok(err = 'presentaciones_solo_servidor', '4a. Ni el rol de servicio fuera de completar_turno_chat puede alterarlas');
  antes := pg_temp.contenido(m);
  err := pg_temp.como(B, 'authenticated', format($q$update public.mensajes_chat set contenido = '{}'::jsonb, texto = 'pisado' where id = %L$q$, m));
  perform pg_temp.ok(err = 'ok:0' and pg_temp.contenido(m) = antes and (select texto from public.mensajes_chat where id = m) <> 'pisado', '4b. Otro docente no puede tocar el mensaje (RLS: 0 filas)');
  perform set_config('request.jwt.claim.sub', B::text, true);
  set local role authenticated;
  perform pg_temp.ok(not exists (select 1 from public.mensajes_chat where id = m), '4c. Otro docente no puede leer el mensaje ni sus presentaciones');
  reset role;
  err := pg_temp.como(A, 'authenticated', format($q$update public.mensajes_chat set contenido = contenido || '{"nota":"x"}' where id = %L$q$, 'ca000000-0000-4000-8000-000000000001:msg-historico'));
  c := pg_temp.contenido('ca000000-0000-4000-8000-000000000001:msg-historico');
  perform pg_temp.ok(err = 'ok:1' and c->'archivo' = '{"nombre":"a.pdf"}' and c ? 'fuentesConfirmadas' and not (c ? 'presentaciones'), '4d. Mensajes históricos: archivos y fuentes intactos, sin presentaciones agregadas');
end $$;

select pg_temp.ok((select count(*) from pg_proc where proname = 'completar_turno_chat') = 1
  and has_function_privilege('service_role', 'public.completar_turno_chat(uuid, uuid, text, text, boolean, jsonb, jsonb)', 'execute')
  and not has_function_privilege('authenticated', 'public.completar_turno_chat(uuid, uuid, text, text, boolean, jsonb, jsonb)', 'execute')
  and not has_function_privilege('authenticated', 'public.presentaciones_mensaje_validas(jsonb)', 'execute')
  and (select prosecdef from pg_proc where proname = 'completar_turno_chat')
  and exists (select 1 from pg_trigger where tgname = 'mensajes_chat_proteger_presentaciones' and tgrelid = 'public.mensajes_chat'::regclass and tgenabled = 'O'),
  '5. Misma firma, SECURITY DEFINER, EXECUTE solo para service_role y trigger activo');
