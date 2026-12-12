-- Pruebas de la migración 20261214000000 (inteligencia central, etapa 3A).
-- Se ejecuta DESPUÉS de verificar-vigilancia.sql y de aplicar la migración
-- sobre esos datos (prueba también el relleno de novedades fuera de tema).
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
create function pg_temp.huella(t text) returns text language sql as $$ select encode(sha256(convert_to(t, 'UTF8')), 'hex') $$;
create function pg_temp.ruta(t text) returns text language sql as $$ select 'sha256/' || substr(pg_temp.huella(t), 1, 2) || '/' || pg_temp.huella(t) $$;
create function pg_temp.pub(identidad text, evid text, prefiltro text, fecha date) returns jsonb language sql as $$
  select jsonb_build_object('identidad', identidad, 'url', 'https://dof.gob.mx/nota_detalle.php?codigo=' || identidad, 'titulo', 'Publicación ' || identidad, 'dependencia', 'SEP',
    'fecha_publicacion', fecha, 'prefiltro', prefiltro, 'prefiltro_version', 1, 'mecanismo', 'rss', 'huella', pg_temp.huella(evid), 'storage_ruta', pg_temp.ruta(evid),
    'bytes', length(evid), 'tipo_contenido', 'application/json', 'procedencia', '{}'::jsonb)
$$;

-- H1. Relleno: todo documento fuera de tema tiene ahora su novedad pendiente de triaje.
select pg_temp.ok(
  (select count(*) from public.documentos_oficiales d where d.prefiltro = 'fuera_de_tema') > 0
  and not exists (select 1 from public.documentos_oficiales d where d.prefiltro = 'fuera_de_tema'
                   and not exists (select 1 from public.novedades_oficiales n where n.documento_id = d.id and n.estado_central = 'pendiente_triaje')),
  'H1. Los documentos que el prefiltro dejó fuera de tema tienen su novedad pendiente de triaje (nada se descarta sin revisión)');

do $$
declare g bigint; gv bigint; r jsonb; n_cand uuid; n_rev uuid; n_fuera uuid; lista jsonb; c1 jsonb; c2 jsonb; c3 jsonb;
begin
  -- Datos propios con un lease de vigilancia.
  g := (pg_temp.rpc($q$select public.vigilancia_adquirir_lease('nay-congreso', gen_random_uuid(), 300)$q$)->>'generacion')::bigint;
  insert into storage.objects (bucket_id, name) values ('vigilancia-evidencias', pg_temp.ruta('H-cand')), ('vigilancia-evidencias', pg_temp.ruta('H-rev')), ('vigilancia-evidencias', pg_temp.ruta('H-fuera'));
  n_cand := (pg_temp.rpc(format('select public.vigilancia_registrar_publicacion(%L, %s, %L::jsonb, 30)', 'nay-congreso', g, pg_temp.pub('h:1', 'H-cand', 'candidata', current_date - 40)))->>'novedad_id')::uuid;
  n_rev := (pg_temp.rpc(format('select public.vigilancia_registrar_publicacion(%L, %s, %L::jsonb, 30)', 'nay-congreso', g, pg_temp.pub('h:2', 'H-rev', 'revisar', current_date - 1)))->>'novedad_id')::uuid;
  n_fuera := (pg_temp.rpc(format('select public.vigilancia_registrar_publicacion(%L, %s, %L::jsonb, 30)', 'nay-congreso', g, pg_temp.pub('h:3', 'H-fuera', 'fuera_de_tema', current_date - 1)))->>'novedad_id')::uuid;
  perform pg_temp.ok(n_fuera is not null and (select estado_central = 'pendiente_triaje' from public.novedades_oficiales where id = n_fuera),
    'H2. Una publicación nueva fuera de tema también crea su novedad central pendiente de triaje');
  perform pg_temp.rpc(format('select to_jsonb(true) from public.vigilancia_completar(%L, %s, null, %L::jsonb)', 'nay-congreso', g, '{}'));

  -- Proceso central con su propio lease.
  gv := (pg_temp.rpc($q$select public.vigilancia_adquirir_lease('ia-central', gen_random_uuid(), 300)$q$)->>'generacion')::bigint;
  -- Deja solo estas tres pendientes de triaje para comprobar el orden.
  update public.novedades_oficiales set estado_central = 'descartada' where estado_central = 'pendiente_triaje' and id not in (n_cand, n_rev, n_fuera);
  lista := pg_temp.rpc(format('select public.vigilancia_ia_pendientes(%L, %s, %L, 10)', 'ia-central', gv, 'triaje'));
  perform pg_temp.ok((select array_agg((x->>'novedad_id')::uuid order by o) from jsonb_array_elements(lista) with ordinality t(x, o)) = array[n_cand, n_rev, n_fuera],
    'H3. Prioridad del triaje: candidata → revisar → fuera de tema (lo descartado por el prefiltro se revisa al final, no se pierde)');

  r := pg_temp.rpc(format('select to_jsonb(public.vigilancia_ia_guardar_triaje(%L, %s, %L, %L::jsonb))', 'ia-central', gv, n_cand, '{"relevancia":"media"}'));
  perform pg_temp.rpc(format('select to_jsonb(public.vigilancia_ia_guardar_triaje(%L, %s, %L, %L::jsonb))', 'ia-central', gv, n_rev, '{"relevancia":"alta"}'));
  perform pg_temp.rpc(format('select to_jsonb(public.vigilancia_ia_guardar_triaje(%L, %s, %L, %L::jsonb))', 'ia-central', gv, n_fuera, '{"relevancia":"ninguna","motivo":"aviso de deslinde"}'));
  perform pg_temp.ok(r #>> '{}' = 'pendiente_analisis'
    and (select estado_central from public.novedades_oficiales where id = n_fuera) = 'descartada'
    and (select triaje->>'motivo' from public.novedades_oficiales where id = n_fuera) = 'aviso de deslinde'
    and pg_temp.rpc(format('select to_jsonb(public.vigilancia_ia_guardar_triaje(%L, %s, %L, %L::jsonb))', 'ia-central', gv, n_cand, '{"relevancia":"ninguna"}')) #>> '{}' = 'sin_cambios'
    and pg_temp.rpc(format('select to_jsonb(public.vigilancia_ia_guardar_triaje(%L, %s, %L, %L::jsonb))', 'ia-central', gv, n_rev, '{"relevancia":"quizas"}'))->>'error' = 'triaje_invalido',
    'H4. Triaje: relevante pasa a análisis; irrelevante queda descartado con su motivo; es idempotente y rechaza valores inválidos');

  lista := pg_temp.rpc(format('select public.vigilancia_ia_pendientes(%L, %s, %L, 10)', 'ia-central', gv, 'analisis'));
  perform pg_temp.ok((lista->0->>'novedad_id')::uuid = n_rev and (lista->1->>'novedad_id')::uuid = n_cand,
    'H5. Prioridad del análisis: relevancia alta antes que media');

  -- Presupuesto diario 2: la tercera reserva se rechaza.
  c1 := pg_temp.rpc(format('select public.vigilancia_ia_reservar_analisis(%L, %s, %L, 2)', 'ia-central', gv, n_rev));
  c2 := pg_temp.rpc(format('select public.vigilancia_ia_reservar_analisis(%L, %s, %L, 2)', 'ia-central', gv, n_cand));
  c3 := pg_temp.rpc(format('select public.vigilancia_ia_reservar_analisis(%L, %s, %L, 2)', 'ia-central', gv, n_cand));
  perform pg_temp.ok(c1->>'resultado' = 'reservada' and c2->>'resultado' = 'reservada' and c3->>'resultado' = 'presupuesto_agotado'
    and pg_temp.rpc(format('select public.vigilancia_ia_reservar_analisis(%L, %s, %L, 9)', 'ia-central', gv, n_fuera))->>'resultado' = 'no_pendiente'
    and (select count(*) from public.vigilancia_consumo_ia where proceso = 'analisis') = 2,
    'H6. Presupuesto diario: cada reserva cuenta; al llegar al límite se rechaza y lo pendiente queda en la cola');

  perform pg_temp.rpc(format('select to_jsonb(public.vigilancia_ia_registrar_consumo(%L, %s, %L::jsonb))', 'ia-central', gv,
    jsonb_build_object('id', c1->>'consumo_id', 'estado', 'ok', 'modelo', 'claude-sonnet-5-5', 'tokens_entrada', 1000, 'tokens_salida', 200, 'tokens_cache_lectura', 500, 'costo_usd', 0.0041)));
  perform pg_temp.rpc(format('select to_jsonb(public.vigilancia_ia_registrar_consumo(%L, %s, %L::jsonb))', 'ia-central', gv,
    jsonb_build_object('proceso', 'verificacion', 'estado', 'ok', 'modelo', 'claude-haiku-5-5', 'novedades', jsonb_build_array(n_rev), 'tokens_entrada', 300, 'tokens_salida', 50, 'costo_usd', 0.000055)));
  perform pg_temp.ok((select estado = 'ok' and tokens_entrada = 1000 and tokens_cache_lectura = 500 and costo_usd = 0.0041 from public.vigilancia_consumo_ia where id = (c1->>'consumo_id')::bigint)
    and (select count(*) from public.vigilancia_consumo_ia where proceso = 'verificacion' and novedades = array[n_rev]) = 1
    and (select count(*) from public.vigilancia_consumo_ia where proceso = 'analisis') = 2,
    'H7. Costos reales por llamada (entrada, salida, caché); la verificación no consume presupuesto de análisis');

  -- Análisis sin texto oficial en el bucket: no se guarda nada.
  r := pg_temp.rpc(format('select to_jsonb(public.vigilancia_ia_guardar_analisis(%L, %s, %L, %L::jsonb, %L, %L, %L::jsonb))', 'ia-central', gv, n_rev, '{"resumen":"x"}', 'publicable', pg_temp.ruta('H-texto'),
    '{"tipo_acto":"reforma","vigencia_juridica":"por_entrar_en_vigor","fecha_entrada_vigor":"2027-01-01","evidencia_vigencia":"entrará en vigor el 1 de enero de 2027"}'));
  perform pg_temp.ok(r->>'error' = 'evidencia_inexistente' and (select estado_central = 'pendiente_analisis' and analisis is null from public.novedades_oficiales where id = n_rev),
    'H8. Sin el texto oficial en el bucket privado no se guarda el análisis');
  insert into storage.objects (bucket_id, name) values ('vigilancia-evidencias', pg_temp.ruta('H-texto'));
  r := pg_temp.rpc(format('select to_jsonb(public.vigilancia_ia_guardar_analisis(%L, %s, %L, %L::jsonb, %L, %L, %L::jsonb))', 'ia-central', gv, n_rev, '{"resumen":"x"}', 'publicable', pg_temp.ruta('H-texto'),
    '{"tipo_acto":"reforma","categorias":["condiciones_laborales"],"niveles":["primaria"],"vigencia_juridica":"por_entrar_en_vigor","fecha_entrada_vigor":"2027-01-01","evidencia_vigencia":"entrará en vigor el 1 de enero de 2027"}'));
  perform pg_temp.ok(r #>> '{}' = 'publicable'
    and (select estado_central = 'publicable' and texto_ruta = pg_temp.ruta('H-texto') from public.novedades_oficiales where id = n_rev)
    and (select tipo_acto = 'reforma' and vigencia_juridica = 'por_entrar_en_vigor' and fecha_entrada_vigor = '2027-01-01' and estado_clasificacion = 'clasificada' and niveles = array['primaria']
           from public.documentos_oficiales d join public.novedades_oficiales n on n.documento_id = d.id where n.id = n_rev)
    and pg_temp.rpc(format('select to_jsonb(public.vigilancia_ia_guardar_analisis(%L, %s, %L, %L::jsonb, %L, %L, %L::jsonb))', 'ia-central', gv, n_rev, '{}', 'pendiente_revision', null, '{}')) #>> '{}' = 'sin_cambios'
    and not exists (select 1 from public.vigilancia_evidencias_huerfanas('-1 minute') where ruta = pg_temp.ruta('H-texto')),
    'H9. Con su texto, el análisis se guarda una sola vez y llena la clasificación del documento; su texto no cuenta como huérfano');

  -- Fallas: tras 3 intentos, a revisión (nunca se pierde).
  perform pg_temp.rpc(format('select to_jsonb(public.vigilancia_ia_fallar_novedad(%L, %s, %L, %L))', 'ia-central', gv, n_cand, 'x'));
  perform pg_temp.rpc(format('select to_jsonb(public.vigilancia_ia_fallar_novedad(%L, %s, %L, %L))', 'ia-central', gv, n_cand, 'x'));
  perform pg_temp.ok((select estado_central = 'pendiente_analisis' and intentos_proceso = 2 from public.novedades_oficiales where id = n_cand)
    and pg_temp.rpc(format('select to_jsonb(public.vigilancia_ia_fallar_novedad(%L, %s, %L, %L))', 'ia-central', gv, n_cand, 'tercera')) #>> '{}' = 'pendiente_revision',
    'H10. Una novedad que falla conserva su estado y, al tercer intento, pasa a revisión');

  -- Lease vencido: no reserva ni guarda.
  update public.vigilancia_ejecuciones set lease_hasta = now() - interval '1 second' where fuente = 'ia-central';
  perform pg_temp.ok(pg_temp.rpc(format('select public.vigilancia_ia_reservar_analisis(%L, %s, %L, 99)', 'ia-central', gv, n_cand))->>'error' = 'lease_perdido'
    and pg_temp.rpc(format('select to_jsonb(public.vigilancia_ia_guardar_triaje(%L, %s, %L, %L::jsonb))', 'ia-central', gv, n_cand, '{"relevancia":"alta"}'))->>'error' = 'lease_perdido',
    'H11. Con el lease vencido no se reserva presupuesto ni se guarda nada');
end $$;

-- Corridas controladas: una sola ejecución por identificador, persistente.
do $$
declare a jsonb; b jsonb; x jsonb; c jsonb;
begin
  a := pg_temp.rpc($q$select public.vigilancia_iniciar_corrida('ia-prueba', 'nay-3a', gen_random_uuid(), 60)$q$);
  b := pg_temp.rpc($q$select public.vigilancia_iniciar_corrida('ia-prueba', 'nay-3a', gen_random_uuid(), 60)$q$);
  x := pg_temp.rpc($q$select public.vigilancia_iniciar_corrida('ia-prueba', 'nay-3b', gen_random_uuid(), 60)$q$);
  perform pg_temp.rpc(format('select to_jsonb(true) from public.vigilancia_completar(%L, %s, null, %L::jsonb)', 'ia-prueba', a->>'generacion', '{}'));
  c := pg_temp.rpc($q$select public.vigilancia_iniciar_corrida('ia-prueba', 'nay-3a', gen_random_uuid(), 60)$q$);
  perform pg_temp.ok(a->>'resultado' = 'adquirida' and b->>'resultado' = 'ya_ejecutada' and x->>'resultado' = 'ocupada' and c->>'resultado' = 'ya_ejecutada'
    and (select lease_hasta is null and lease_generacion = 1 and corridas = array['nay-3a'] from public.vigilancia_ejecuciones where fuente = 'ia-prueba')
    and pg_temp.rpc($q$select public.vigilancia_iniciar_corrida('ia-prueba', 'nay-3b', gen_random_uuid(), 60)$q$)->>'resultado' = 'adquirida'
    and pg_temp.rpc($q$select public.vigilancia_iniciar_corrida('ia-prueba', 'X; drop', gen_random_uuid(), 60)$q$)->>'error' = 'parametros_invalidos',
    'H13. Corrida: una sola ejecución; repetida durante o después de la ejecución → ya ejecutada (persistente tras liberar el lease); otra corrida con el lease ocupado no se consume y corre después');
end $$;

set role authenticated;
select pg_temp.ok(public.intentar('select count(*) from public.vigilancia_consumo_ia') like '42501%'
  and public.intentar($$select public.vigilancia_ia_reservar_analisis('ia-central', 1, gen_random_uuid(), 99)$$) like '42501%'
  and public.intentar($$select public.vigilancia_ia_guardar_analisis('ia-central', 1, gen_random_uuid(), '{}', 'publicable', null, '{}')$$) like '42501%',
  'H12. Un docente no ve los costos ni puede invocar las funciones de la inteligencia central');
reset role;
