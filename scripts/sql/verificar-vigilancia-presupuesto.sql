-- Pruebas de la migración 20261215000000 (presupuesto mensual, prioridad y
-- adjuntos). Se ejecuta después de verificar-vigilancia-ia.sql.
\set ON_ERROR_STOP on

create function pg_temp.ok(c boolean, nombre text) returns void language sql as $$ insert into public.resultados (nombre, ok) values (nombre, coalesce(c, false)) $$;
create function pg_temp.rpc(p_sql text) returns jsonb language plpgsql as $$
declare r jsonb;
begin
  set local role service_role;
  execute p_sql into r;
  reset role;
  return r;
exception when others then
  reset role;
  return jsonb_build_object('error', sqlerrm);
end $$;
create function pg_temp.ruta(t text) returns text language sql as $$ select 'sha256/' || substr(encode(sha256(convert_to(t, 'UTF8')), 'hex'), 1, 2) || '/' || encode(sha256(convert_to(t, 'UTF8')), 'hex') $$;

do $$
declare g bigint; n1 uuid; n2 uuid; n3 uuid; r jsonb; gasto numeric;
begin
  g := (pg_temp.rpc($q$select public.vigilancia_adquirir_lease('ia-presupuesto', gen_random_uuid(), 300)$q$)->>'generacion')::bigint;
  -- Tres novedades pendientes de triaje tomadas de los datos existentes.
  update public.novedades_oficiales set estado_central = 'pendiente_triaje', triaje = null, analisis = null
   where id in (select id from public.novedades_oficiales order by id limit 3);
  select id into n1 from public.novedades_oficiales order by id limit 1;
  select id into n2 from public.novedades_oficiales order by id offset 1 limit 1;
  select id into n3 from public.novedades_oficiales order by id offset 2 limit 1;

  perform pg_temp.rpc(format('select to_jsonb(public.vigilancia_ia_guardar_triaje(%L, %s, %L, %L::jsonb))', 'ia-presupuesto', g, n1, '{"relevancia":"media","analizar":false}'));
  perform pg_temp.rpc(format('select to_jsonb(public.vigilancia_ia_guardar_triaje(%L, %s, %L, %L::jsonb))', 'ia-presupuesto', g, n2, '{"relevancia":"media","analizar":true}'));
  perform pg_temp.rpc(format('select to_jsonb(public.vigilancia_ia_guardar_triaje(%L, %s, %L, %L::jsonb))', 'ia-presupuesto', g, n3, '{"relevancia":"alta","analizar":false}'));
  perform pg_temp.ok((select estado_central = 'sin_analisis' and triaje->>'relevancia' = 'media' from public.novedades_oficiales where id = n1)
    and (select estado_central from public.novedades_oficiales where id = n2) = 'pendiente_analisis'
    and (select estado_central from public.novedades_oficiales where id = n3) = 'pendiente_analisis',
    'H14. Prioridad: media no justificada queda «sin análisis» con su triaje; media justificada y alta (siempre) pasan a análisis');

  -- Presupuesto mensual: el gasto del mes es real (cerrado) + reservado (abierto).
  delete from public.vigilancia_consumo_ia;
  insert into public.vigilancia_consumo_ia (proceso, estado, costo_usd) values ('analisis', 'ok', 9.70);
  r := pg_temp.rpc(format('select public.vigilancia_ia_reservar_gasto(%L, %s, %L, %L::uuid[], 0.20, 10)', 'ia-presupuesto', g, 'triaje', array[n1]));
  perform pg_temp.ok(r->>'resultado' = 'reservada' and abs(public.vigilancia_ia_gasto_mes() - 9.90) < 0.000001
    and pg_temp.rpc(format('select public.vigilancia_ia_reservar_gasto(%L, %s, %L, %L::uuid[], 0.20, 10)', 'ia-presupuesto', g, 'verificacion', array[n1]))->>'resultado' = 'presupuesto_agotado'
    and pg_temp.rpc(format('select public.vigilancia_ia_reservar_analisis(%L, %s, %L, 15, 0.20, 10)', 'ia-presupuesto', g, n2))->>'motivo' = 'limite_mensual',
    'H15. Presupuesto mensual: cuenta lo gastado y lo reservado; una reserva que lo excedería se rechaza (también para análisis aunque quede límite diario)');
  perform pg_temp.rpc(format('select to_jsonb(public.vigilancia_ia_registrar_consumo(%L, %s, %L::jsonb))', 'ia-presupuesto', g,
    jsonb_build_object('id', r->>'consumo_id', 'estado', 'ok', 'modelo', 'claude-haiku-5-5', 'tokens_entrada', 1000, 'tokens_salida', 100, 'costo_usd', 0.01)));
  perform pg_temp.ok(abs(public.vigilancia_ia_gasto_mes() - 9.71) < 0.000001
    and pg_temp.rpc(format('select public.vigilancia_ia_reservar_analisis(%L, %s, %L, 15, 0.20, 10)', 'ia-presupuesto', g, n2))->>'resultado' = 'reservada'
    and pg_temp.rpc(format('select public.vigilancia_ia_reservar_gasto(%L, %s, %L, %L::uuid[], -1, 10)', 'ia-presupuesto', g, 'triaje', array[n1]))->>'error' = 'parametros_invalidos',
    'H16. Al cerrar la reserva cuenta el costo real (libera el margen reservado); estimados inválidos se rechazan');

  -- Adjuntos declarados como analizados deben estar en el bucket.
  insert into storage.objects (bucket_id, name) values ('vigilancia-evidencias', pg_temp.ruta('P-texto'));
  r := pg_temp.rpc(format('select to_jsonb(public.vigilancia_ia_guardar_analisis(%L, %s, %L, %L::jsonb, %L, %L, %L::jsonb))', 'ia-presupuesto', g, n3,
    jsonb_build_object('cobertura', jsonb_build_object('adjuntos', jsonb_build_array(jsonb_build_object('estado', 'analizado', 'ruta', pg_temp.ruta('P-adjunto')), jsonb_build_object('estado', 'no_analizado', 'motivo', 'listado nominal')))),
    'publicable', pg_temp.ruta('P-texto'), '{}'));
  perform pg_temp.ok(r->>'error' = 'evidencia_inexistente' and (select estado_central from public.novedades_oficiales where id = n3) = 'pendiente_analisis',
    'H17. Un análisis que declara un adjunto analizado sin su evidencia en el bucket no se guarda');
  insert into storage.objects (bucket_id, name) values ('vigilancia-evidencias', pg_temp.ruta('P-adjunto'));
  r := pg_temp.rpc(format('select to_jsonb(public.vigilancia_ia_guardar_analisis(%L, %s, %L, %L::jsonb, %L, %L, %L::jsonb))', 'ia-presupuesto', g, n3,
    jsonb_build_object('cobertura', jsonb_build_object('adjuntos', jsonb_build_array(jsonb_build_object('estado', 'analizado', 'ruta', pg_temp.ruta('P-adjunto'))))),
    'publicable', pg_temp.ruta('P-texto'), '{}'));
  perform pg_temp.ok(r #>> '{}' = 'publicable' and not exists (select 1 from public.vigilancia_evidencias_huerfanas('-1 minute') where ruta = pg_temp.ruta('P-adjunto')),
    'H18. Con su evidencia se guarda, y el adjunto referenciado no cuenta como huérfano');
end $$;

set role authenticated;
select pg_temp.ok(public.intentar($$select public.vigilancia_ia_reservar_gasto('ia-central', 1, 'triaje', '{}', 0, 10)$$) like '42501%'
  and public.intentar('select public.vigilancia_ia_gasto_mes()') like '42501%',
  'H19. Un docente no puede reservar gasto ni consultar el gasto del mes');
reset role;
