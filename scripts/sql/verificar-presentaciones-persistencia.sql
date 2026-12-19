-- Pruebas de la persistencia canónica unificada de presentaciones del MPI
-- (migraciones 20261222000000 y 20261223000000) en PostgreSQL local, sobre
-- la base mínima y las migraciones de turnos.
-- Ejecutor: scripts/verificar-presentaciones-sql.sh
\set ON_ERROR_STOP on
\set A 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa'
\set B 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb'
\set CA 'ca000000-0000-4000-8000-000000000001'
\set CA2 'ca000000-0000-4000-8000-000000000002'
\set CB 'cb000000-0000-4000-8000-000000000001'

-- Política de actualización idéntica a E2E/Production (la base mínima no la trae).
create policy mensajes_chat_update_propio on public.mensajes_chat for update
  using (docente_id = auth.uid() and public.conversacion_escribible(conversacion_id))
  with check (docente_id = auth.uid() and public.conversacion_escribible(conversacion_id));

create table public.resultados (n serial primary key, nombre text not null, ok boolean not null);
grant all on public.resultados to authenticated, service_role;
grant usage on sequence public.resultados_n_seq to authenticated, service_role;

insert into public.perfiles_docentes values (:'A'), (:'B');
insert into public.conversaciones_chat (id, docente_id) values (:'CA', :'A'), (:'CA2', :'A'), (:'CB', :'B');
insert into public.mensajes_chat (id, conversacion_id, docente_id, rol, texto, contenido) values
  (:'CA' || ':msg-historico', :'CA', :'A', 'asistente', 'Respuesta histórica', '{"fuentesConfirmadas":[{"tipo":"asistencia"}],"archivo":{"nombre":"a.pdf"}}');

create function pg_temp.ok(c boolean, nombre text) returns void language sql as $$ insert into public.resultados (nombre, ok) values (nombre, coalesce(c, false)) $$;
create function pg_temp.pres(p_id text) returns jsonb language sql as $$
  select jsonb_build_object('v', 1, 'id', p_id, 'tipo', 'barras',
    'procedencia', jsonb_build_object('clase', 'datos_internos', 'herramienta', 'consultar_asistencia_grupo'),
    'contenido', jsonb_build_object('titulo', 'Asistencia', 'descripcion', 'Faltas por alumno'),
    'datos', jsonb_build_object('categorias', jsonb_build_array()))
$$;
-- Como el servidor real al emitir: service_role registra el snapshot.
create function pg_temp.emitir(p_id text, p_docente uuid, p_conversacion uuid) returns text language plpgsql as $$
begin
  set local role service_role;
  insert into public.presentaciones_emitidas (id, docente_id, conversacion_id, presentacion) values (p_id, p_docente, p_conversacion, pg_temp.pres(p_id));
  reset role;
  return 'ok';
exception when others then return sqlstate;
end $$;
create function pg_temp.turno(p_req text) returns public.turnos_chat language sql as $$
  insert into public.turnos_chat (docente_id, conversacion_id, request_id, estado, huella_solicitud, protocolo, ejecucion_id, vence_en)
  values ('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', 'ca000000-0000-4000-8000-000000000001', p_req, 'generating', repeat('a', 64), 1, gen_random_uuid(), now() + interval '5 minutes') returning *
$$;
create function pg_temp.completar(t public.turnos_chat, p_contenido jsonb) returns jsonb language plpgsql as $$
declare r jsonb;
begin
  set local role service_role;
  r := public.completar_turno_chat(t.id, t.ejecucion_id, 'Texto crudo', 'Texto del turno', true, null, p_contenido);
  reset role;
  return r;
end $$;
-- Como un cliente con su sesión (RLS): 'ok:<filas>' o el error.
create function pg_temp.como(p_docente uuid, p_sql text) returns text language plpgsql as $$
declare filas int;
begin
  perform set_config('request.jwt.claim.sub', p_docente::text, true);
  set local role authenticated;
  execute p_sql;
  get diagnostics filas = row_count;
  reset role;
  perform set_config('request.jwt.claim.sub', '', true);
  return 'ok:' || filas;
exception when others then
  return sqlerrm;
end $$;
create function pg_temp.contenido(p_id text) returns jsonb language sql as $$ select contenido from public.mensajes_chat where id = p_id $$;
create function pg_temp.ids(p_id text) returns text language sql as $$ select coalesce(string_agg(p->>'id', ',' order by n), '') from jsonb_array_elements(coalesce(pg_temp.contenido(p_id)->'presentaciones', '[]')) with ordinality as x(p, n) $$;
create function pg_temp.insertar(p_docente uuid, p_conv text, p_msg text, p_contenido jsonb) returns text language sql as $$
  select pg_temp.como(p_docente, format($q$insert into public.mensajes_chat (id, conversacion_id, docente_id, rol, texto, contenido) values (%L, %L, %L, 'asistente', 'Respuesta', %L::jsonb)
    on conflict (id) do update set contenido = excluded.contenido, texto = excluded.texto$q$, p_conv || ':' || p_msg, p_conv, p_docente, p_contenido))
$$;

do $$
declare
  t public.turnos_chat; r jsonb; m text; err text; c jsonb;
  A uuid := 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa'; B uuid := 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
  CA text := 'ca000000-0000-4000-8000-000000000001'; CA2 text := 'ca000000-0000-4000-8000-000000000002';
  P1 text := 'pres_' || repeat('1', 32); P2 text := 'pres_' || repeat('2', 32); P3 text := 'pres_' || repeat('3', 32); P4 text := 'pres_' || repeat('4', 32); P5 text := 'pres_' || repeat('5', 32);
begin
  -- 1. Registro del servidor
  perform pg_temp.ok(pg_temp.emitir(P1, A, CA::uuid) = 'ok' and pg_temp.emitir(P2, A, CA::uuid) = 'ok' and pg_temp.emitir(P3, A, CA::uuid) = 'ok' and pg_temp.emitir(P4, A, CA::uuid) = 'ok', '1a. El servidor registra el snapshot de cada presentación emitida');
  perform pg_temp.ok(pg_temp.emitir(P5, B, CA::uuid) = '23503', '1b. Solo en conversaciones del mismo docente (FK compuesta)');
  perform pg_temp.ok(pg_temp.como(A, 'select count(*) from public.presentaciones_emitidas') not like 'ok:%', '1c. El cliente no puede leer el registro del servidor');

  -- 2. Mensaje guardado por el CLIENTE (voz, «Abrir en Lista»): solo referencias
  err := pg_temp.insertar(A, CA, 'msg-voz', jsonb_build_object('presentacionesRef', jsonb_build_array(P1), 'fuentesConfirmadas', '[{"tipo":"resultados_grupo"}]'::jsonb, 'acciones', '[{"id":"abrir_en_lista"}]'::jsonb, 'datosAccionNavegacion', '{"modulo":"lista"}'::jsonb));
  c := pg_temp.contenido(CA || ':msg-voz');
  perform pg_temp.ok(err = 'ok:1' and pg_temp.ids(CA || ':msg-voz') = P1 and c->'presentaciones'->0 = pg_temp.pres(P1) and c ? 'acciones' and c ? 'datosAccionNavegacion' and c ? 'fuentesConfirmadas' and c->'presentacionesRef' = jsonb_build_array(P1),
    '2a. Mensaje del cliente con referencias: recibe el snapshot canónico y conserva fuentes, acciones y navegación');
  err := pg_temp.insertar(A, CA, 'msg-voz', jsonb_build_object('presentacionesRef', jsonb_build_array(P1), 'fuentesConfirmadas', '[{"tipo":"resultados_grupo"}]'::jsonb, 'nota', 'resincronizado'));
  perform pg_temp.ok(err = 'ok:1' and pg_temp.ids(CA || ':msg-voz') = P1 and jsonb_array_length(pg_temp.contenido(CA || ':msg-voz')->'presentaciones') = 1, '2b. Idempotente: resincronizar el mismo mensaje no duplica la presentación');
  err := pg_temp.insertar(A, CA, 'msg-otro', jsonb_build_object('presentacionesRef', jsonb_build_array(P1)));
  perform pg_temp.ok(err = 'ok:1' and pg_temp.ids(CA || ':msg-otro') = '', '2c. Una presentación ligada a un mensaje nunca se copia a otro');
  err := pg_temp.insertar(A, CA2, 'msg-x', jsonb_build_object('presentacionesRef', jsonb_build_array(P2)));
  perform pg_temp.ok(err = 'ok:1' and pg_temp.ids(CA2 || ':msg-x') = '', '2d. Otra conversación del mismo docente no puede tomarla');
  err := pg_temp.insertar(A, CA, 'msg-inventada', jsonb_build_object('presentacionesRef', jsonb_build_array('pres_' || repeat('9', 32))));
  perform pg_temp.ok(err = 'ok:1' and pg_temp.ids(CA || ':msg-inventada') = '', '2e. Una referencia sin registro del servidor no produce presentación');
  err := pg_temp.insertar(A, CA, 'msg-forjado', jsonb_build_object('presentaciones', jsonb_build_array(pg_temp.pres(P2))));
  perform pg_temp.ok(err = 'presentaciones_solo_servidor' and pg_temp.contenido(CA || ':msg-forjado') is null, '2f. Escribir presentaciones directamente se rechaza');
  err := pg_temp.como(A, format($q$update public.mensajes_chat set contenido = jsonb_set(contenido, '{presentaciones}', '[]'::jsonb) where id = %L$q$, CA || ':msg-voz'));
  perform pg_temp.ok(err = 'presentaciones_solo_servidor' and pg_temp.ids(CA || ':msg-voz') = P1, '2g. Vaciarlas o cambiarlas se rechaza; la fila no cambia');
  err := pg_temp.como(A, format($q$update public.mensajes_chat set contenido = contenido - 'presentaciones' - 'presentacionesRef' || '{"x":1}' where id = %L$q$, CA || ':msg-voz'));
  perform pg_temp.ok(err = 'ok:1' and pg_temp.ids(CA || ':msg-voz') = P1, '2h. Reemplazar contenido sin el campo conserva las presentaciones guardadas');

  -- 3. Aislamiento entre docentes
  err := pg_temp.como(B, format($q$select public.resolver_presentaciones_emitidas(%L, %L, 'x', %L::jsonb)$q$, A, CA, jsonb_build_array(P2)));
  perform pg_temp.ok((select mensaje_id from public.presentaciones_emitidas where id = P2) is null, '3a. Otro docente no puede resolver ni ligar presentaciones ajenas');
  err := pg_temp.como(B, format($q$update public.mensajes_chat set contenido = '{}'::jsonb where id = %L$q$, CA || ':msg-voz'));
  perform pg_temp.ok(err = 'ok:0' and pg_temp.ids(CA || ':msg-voz') = P1, '3b. Otro docente no puede tocar el mensaje (RLS)');

  -- 4. Mensaje guardado por el SERVIDOR (turno duradero)
  t := pg_temp.turno('req-ref-0001');
  r := pg_temp.completar(t, jsonb_build_object('presentacionesRef', jsonb_build_array(P2, P3)));
  m := (select mensaje_asistente_id from public.turnos_chat where id = t.id);
  perform pg_temp.ok(r->>'resultado' = 'completado' and pg_temp.ids(m) = P2 || ',' || P3 and (select texto from public.mensajes_chat where id = m) = 'Texto del turno', '4a. completar_turno_chat con referencias: el mensaje del servidor recibe los snapshots, en orden');
  err := pg_temp.como(A, format($q$insert into public.mensajes_chat (id, conversacion_id, docente_id, rol, texto, contenido) values (%L, %L, %L, 'asistente', 'Texto del turno', %L::jsonb)
    on conflict (id) do update set contenido = excluded.contenido$q$, m, CA, A, jsonb_build_object('presentacionesRef', jsonb_build_array(P2, P3), 'fuentesConfirmadas', '[{"tipo":"asistencia"}]'::jsonb)));
  perform pg_temp.ok(err = 'ok:1' and pg_temp.ids(m) = P2 || ',' || P3 and pg_temp.contenido(m) ? 'fuentesConfirmadas', '4b. La sincronización posterior del cliente no duplica ni borra; agrega sus fuentes');
  t := pg_temp.turno('req-ref-0002');
  begin r := pg_temp.completar(t, jsonb_build_object('presentaciones', jsonb_build_array(pg_temp.pres(P4)))); err := 'sin error'; exception when others then err := sqlerrm; end;
  perform pg_temp.ok(err = 'contenido_invalido', '4c. completar_turno_chat ya no acepta datos de presentación, solo referencias');
  begin r := pg_temp.completar(t, jsonb_build_object('presentacionesRef', jsonb_build_array('pres_x'))); err := 'sin error'; exception when others then err := sqlerrm; end;
  perform pg_temp.ok(err = 'contenido_invalido', '4d. Referencias mal formadas: contenido_invalido');
  update public.turnos_chat set estado = 'failed', codigo_error = 'interrumpido' where id = t.id;

  -- 5. Compatibilidad, borrado y estructura
  c := pg_temp.contenido(CA || ':msg-historico');
  err := pg_temp.como(A, format($q$update public.mensajes_chat set contenido = contenido || '{"nota":"x"}' where id = %L$q$, CA || ':msg-historico'));
  perform pg_temp.ok(err = 'ok:1' and pg_temp.contenido(CA || ':msg-historico') - 'nota' = c and not (pg_temp.contenido(CA || ':msg-historico') ? 'presentaciones'), '5a. Mensajes históricos sin presentación: intactos');
  delete from public.mensajes_chat where id = CA || ':msg-voz';
  perform pg_temp.ok(not exists (select 1 from public.presentaciones_emitidas where id = P1), '5b. Al borrar el mensaje, su snapshot también se borra');
end $$;

select pg_temp.ok((select count(*) from pg_proc where proname = 'completar_turno_chat') = 1
  and not has_function_privilege('authenticated', 'public.completar_turno_chat(uuid, uuid, text, text, boolean, jsonb, jsonb)', 'execute')
  and not has_table_privilege('authenticated', 'public.presentaciones_emitidas', 'select')
  and exists (select 1 from pg_trigger where tgname = 'mensajes_chat_proteger_presentaciones' and tgenabled = 'O')
  and exists (select 1 from pg_trigger where tgname = 'mensajes_chat_liberar_presentaciones' and tgenabled = 'O'),
  '5c. completar_turno_chat solo para service_role; registro sin acceso del cliente; triggers activos');
