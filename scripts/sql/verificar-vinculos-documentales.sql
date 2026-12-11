-- Pruebas de la migración 20261211000000 (vínculos documentales del mensaje
-- del asistente en completar_turno_chat) en PostgreSQL local, sobre la base
-- mínima (scripts/sql/base-supabase-turnos.sql) y las migraciones de turnos.
-- Ejecutor: scripts/verificar-vinculos-documentales-sql.sh
\set ON_ERROR_STOP on
\set A 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa'
\set B 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb'
\set CA 'ca000000-0000-4000-8000-000000000001'
\set CB 'cb000000-0000-4000-8000-000000000001'

create table public.resultados (n serial primary key, nombre text not null, ok boolean not null);

-- Docente A con la cadena V1 → V2 (V2 versión de V1) en su conversación;
-- docente B con otra conversación y un mensaje propio.
insert into public.perfiles_docentes values (:'A'), (:'B');
insert into public.conversaciones_chat (id, docente_id) values (:'CA', :'A'), (:'CB', :'B');
insert into public.mensajes_chat (id, conversacion_id, docente_id, rol, texto, contenido) values
  (:'CA' || ':msg-v1', :'CA', :'A', 'asistente', '📝 ACTIVIDAD v1', '{}'),
  (:'CA' || ':msg-v2', :'CA', :'A', 'asistente', '📝 ACTIVIDAD v2', '{"versionDe":"msg-v1","documentoRaizId":"msg-v1"}'),
  (:'CA' || ':msg-u1', :'CA', :'A', 'usuario', 'Agrégale tres', '{}'),
  (:'CA' || ':msg-huerfano', :'CA', :'A', 'asistente', '📝 HUÉRFANO', '{"versionDe":"msg-x","documentoRaizId":"msg-inexistente"}'),
  (:'CB' || ':msg-ajeno', :'CB', :'B', 'asistente', '📝 AJENO', '{}');

create function pg_temp.turno(p_req text) returns public.turnos_chat language sql as $$
  insert into public.turnos_chat (docente_id, conversacion_id, request_id, estado, huella_solicitud, protocolo, ejecucion_id, vence_en)
  values ('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', 'ca000000-0000-4000-8000-000000000001', p_req, 'generating', repeat('a', 64), 1, gen_random_uuid(), now() + interval '5 minutes') returning *
$$;
-- Como el servidor real: service_role.
create function pg_temp.completar(t public.turnos_chat, p_contenido jsonb, p_texto text default '📝 ACTIVIDAD nueva') returns jsonb language plpgsql as $$
declare r jsonb;
begin
  set local role service_role;
  r := public.completar_turno_chat(t.id, t.ejecucion_id, p_texto || ' crudo', p_texto, true, null, p_contenido);
  reset role;
  return r;
end $$;
create function pg_temp.mensaje(t_id uuid) returns jsonb language sql as $$
  select m.contenido from public.mensajes_chat m join public.turnos_chat t on m.id = t.mensaje_asistente_id where t.id = t_id
$$;
create function pg_temp.cerrar(t_id uuid) returns void language sql as $$ update public.turnos_chat set estado = 'failed', codigo_error = 'interrumpido' where id = t_id $$;
create function pg_temp.ok(c boolean, nombre text) returns void language sql as $$ insert into public.resultados (nombre, ok) values (nombre, coalesce(c, false)) $$;

do $$
declare t public.turnos_chat; r jsonb; c jsonb; err text;
begin
  t := pg_temp.turno('req-conversacion-1');
  r := pg_temp.completar(t, null, 'Con gusto.');
  c := pg_temp.mensaje(t.id);
  perform pg_temp.ok(r->>'resultado' = 'completado' and not (c ? 'versionDe') and not (c ? 'documentoOrigenId') and not (c ? 'documentoRaizId') and c ? 'turnoId', '1. Conversación: se completa como siempre, sin vínculos documentales');

  t := pg_temp.turno('req-edicion-0002');
  r := pg_temp.completar(t, '{"versionDe":"msg-v2"}');
  c := pg_temp.mensaje(t.id);
  perform pg_temp.ok(r->>'resultado' = 'completado' and c->>'versionDe' = 'msg-v2' and c->>'documentoRaizId' = 'msg-v1', '2. Edición real: versionDe = V2 y documentoRaizId = V1 (fila canónica de V2), persistidos con el mensaje');

  t := pg_temp.turno('req-edicion-0003');
  r := pg_temp.completar(t, '{"versionDe":"msg-v1"}');
  c := pg_temp.mensaje(t.id);
  perform pg_temp.ok(c->>'versionDe' = 'msg-v1' and c->>'documentoRaizId' = 'msg-v1', '3. Edición de la primera versión: raíz = el propio referente');

  t := pg_temp.turno('req-entrega-0004');
  r := pg_temp.completar(t, '{"archivo":{"tipo":"word","archivoId":"00000000-0000-4000-8000-0000000000f1"},"documentoOrigenId":"msg-v2"}', 'Documento generado correctamente.');
  c := pg_temp.mensaje(t.id);
  perform pg_temp.ok(c->>'documentoOrigenId' = 'msg-v2' and c->'archivo'->>'tipo' = 'word' and not (c ? 'versionDe') and not (c ? 'documentoRaizId'), '4. Conversión pura: documentoOrigenId = V2 y su tarjeta; sin versión');

  t := pg_temp.turno('req-edicionpdf-05');
  r := pg_temp.completar(t, '{"archivo":{"tipo":"pdf","archivoId":"00000000-0000-4000-8000-0000000000f2"},"contenidoDocumento":"📝 ACTIVIDAD v3","versionDe":"msg-v2"}', 'Documento generado correctamente.');
  c := pg_temp.mensaje(t.id);
  perform pg_temp.ok(c->>'versionDe' = 'msg-v2' and c->>'documentoRaizId' = 'msg-v1' and c->'archivo'->>'tipo' = 'pdf' and c->>'contenidoDocumento' = '📝 ACTIVIDAD v3', '5. Edición más conversión: versión nueva de V2 (raíz V1) con su PDF y su contenido, atómicamente');

  r := pg_temp.completar(t, '{"versionDe":"msg-v1"}', 'Otro texto');
  perform pg_temp.ok(r->>'resultado' = 'rechazado' and (select count(*) from public.mensajes_chat where id = t.conversacion_id::text || ':turno-' || t.id::text) = 1 and pg_temp.mensaje(t.id)->>'versionDe' = 'msg-v2', '6. Repetir la finalización del mismo turno: rechazada, sin duplicar ni cambiar el vínculo');

  t := pg_temp.turno('req-ajeno-00007');
  begin r := pg_temp.completar(t, '{"versionDe":"msg-ajeno"}'); err := 'sin error'; exception when others then err := sqlerrm; end;
  perform pg_temp.ok(err = 'referente_invalido' and (select estado from public.turnos_chat where id = t.id) = 'generating' and pg_temp.mensaje(t.id) is null, '7a. Referente de otro docente/conversación: referente_invalido; rollback (turno sigue en curso, sin mensaje)');
  perform pg_temp.cerrar(t.id);
  t := pg_temp.turno('req-usuario-00007');
  begin r := pg_temp.completar(t, '{"documentoOrigenId":"msg-u1"}'); err := 'sin error'; exception when others then err := sqlerrm; end;
  perform pg_temp.ok(err = 'referente_invalido', '7b. Referente que no es mensaje del asistente: referente_invalido');
  perform pg_temp.cerrar(t.id);
  t := pg_temp.turno('req-inexist-00007');
  begin r := pg_temp.completar(t, '{"versionDe":"msg-nadie"}'); err := 'sin error'; exception when others then err := sqlerrm; end;
  perform pg_temp.ok(err = 'referente_invalido', '7c. Referente inexistente: referente_invalido');
  perform pg_temp.cerrar(t.id);
  t := pg_temp.turno('req-raiz-000007');
  begin r := pg_temp.completar(t, '{"versionDe":"msg-huerfano"}'); err := 'sin error'; exception when others then err := sqlerrm; end;
  perform pg_temp.ok(err = 'raiz_invalida' and pg_temp.mensaje(t.id) is null, '7d. Raíz persistida inconsistente (no existe en la conversación): raiz_invalida; rollback');
  perform pg_temp.cerrar(t.id);
  t := pg_temp.turno('req-doble-000007');
  begin r := pg_temp.completar(t, '{"versionDe":"msg-v2","documentoOrigenId":"msg-v2"}'); err := 'sin error'; exception when others then err := sqlerrm; end;
  perform pg_temp.ok(err = 'contenido_invalido', '7e. Dos vínculos a la vez: contenido_invalido');
  begin r := pg_temp.completar(t, '{"versionDe":"msg-v2","documentoRaizId":"msg-otra"}'); err := 'sin error'; exception when others then err := sqlerrm; end;
  perform pg_temp.ok(err = 'contenido_invalido', '7f. documentoRaizId enviado por quien llama: rechazado (solo lo calcula la función)');
  begin r := pg_temp.completar(t, '{"versionDe":"x y; drop"}'); err := 'sin error'; exception when others then err := sqlerrm; end;
  perform pg_temp.ok(err = 'contenido_invalido', '7g. Id con formato inválido: contenido_invalido');
  perform pg_temp.ok((select estado from public.turnos_chat where id = t.id) = 'generating' and pg_temp.mensaje(t.id) is null, '7h. Tras los rechazos el turno sigue en curso, sin mensaje ni vínculo parcial');
  perform pg_temp.cerrar(t.id);

  perform pg_temp.ok(exists (
    select 1 from public.mensajes_chat m join public.turnos_chat t2 on m.id = t2.mensaje_asistente_id
     where t2.request_id = 'req-edicion-0002' and t2.estado = 'completed' and m.contenido->>'versionDe' = 'msg-v2' and m.contenido->>'documentoRaizId' = 'msg-v1'
  ), '8. Otro dispositivo lee el mensaje canónico del turno con versionDe y documentoRaizId, sin que el cliente original los haya completado');
end $$;

select pg_temp.ok((select count(*) from pg_proc where proname = 'completar_turno_chat') = 1
  and has_function_privilege('service_role', 'public.completar_turno_chat(uuid, uuid, text, text, boolean, jsonb, jsonb)', 'execute')
  and not has_function_privilege('authenticated', 'public.completar_turno_chat(uuid, uuid, text, text, boolean, jsonb, jsonb)', 'execute')
  and not has_function_privilege('anon', 'public.completar_turno_chat(uuid, uuid, text, text, boolean, jsonb, jsonb)', 'execute')
  and (select prosecdef from pg_proc where proname = 'completar_turno_chat')
  and (select proconfig::text from pg_proc where proname = 'completar_turno_chat') like '%search_path=%', '9. Misma firma (una sola función), SECURITY DEFINER, search_path fijo y EXECUTE solo para service_role');
