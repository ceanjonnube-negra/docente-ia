-- Pruebas de la migración 20261213000000 (vigilancia oficial) en PostgreSQL
-- local, actuando como cada rol. Ejecutor: scripts/verificar-vigilancia-sql.sh
\set ON_ERROR_STOP on
\set A 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa'
\set B 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb'

create table public.resultados (n serial primary key, nombre text not null, ok boolean not null);
grant all on public.resultados to public;
grant usage on sequence public.resultados_n_seq to public;
-- Devuelve el SQLSTATE y el mensaje (el SQLSTATE no depende del idioma del servidor).
create function public.intentar(p_sql text) returns text language plpgsql as $$ begin execute p_sql; return 'ok'; exception when others then return sqlstate || ' ' || sqlerrm; end $$;
grant execute on function public.intentar(text) to public;
create function pg_temp.ok(c boolean, nombre text) returns void language sql as $$ insert into public.resultados (nombre, ok) values (nombre, coalesce(c, false)) $$;
insert into public.perfiles_docentes values (:'A'), (:'B');

-- Evidencia simulada en el bucket (como la sube el ejecutor).
create function pg_temp.huella(t text) returns text language sql as $$ select encode(sha256(convert_to(t, 'UTF8')), 'hex') $$;
create function pg_temp.ruta(t text) returns text language sql as $$ select 'sha256/' || substr(pg_temp.huella(t), 1, 2) || '/' || pg_temp.huella(t) $$;
create function pg_temp.subir(t text) returns void language sql as $$ insert into storage.objects (bucket_id, name) values ('vigilancia-evidencias', pg_temp.ruta(t)) on conflict do nothing $$;
create function pg_temp.pub(identidad text, evid text, fecha date, prefiltro text default 'candidata', mecanismo text default 'rss') returns jsonb language sql as $$
  select jsonb_build_object('identidad', identidad, 'url', 'https://dof.gob.mx/nota_detalle.php?codigo=' || identidad, 'titulo', 'Acuerdo ' || identidad, 'dependencia', 'SEP',
    'fecha_publicacion', fecha, 'prefiltro', prefiltro, 'prefiltro_version', 1, 'mecanismo', mecanismo, 'huella', pg_temp.huella(evid), 'storage_ruta', pg_temp.ruta(evid),
    'bytes', length(evid), 'tipo_contenido', 'application/json', 'procedencia', jsonb_build_object('url', 'https://dof.gob.mx/sumario.xml'))
$$;
-- Como el servidor real: service_role.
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

do $$
declare l1 jsonb; l2 jsonb; r jsonb; r2 jsonb; g1 bigint; g2 bigint; dueno1 uuid := gen_random_uuid(); dueno2 uuid := gen_random_uuid();
begin
  -- Lease
  l1 := pg_temp.rpc($q$select public.vigilancia_adquirir_lease('dof-sumario', '$q$ || dueno1 || $q$', 120)$q$);
  g1 := (l1->>'generacion')::bigint;
  l2 := pg_temp.rpc($q$select public.vigilancia_adquirir_lease('dof-sumario', '$q$ || dueno2 || $q$', 120)$q$);
  perform pg_temp.ok(l1->>'resultado' = 'adquirida' and g1 = 1 and l2->>'resultado' = 'ocupada', 'L1. Un solo proceso obtiene el lease de la fuente; el segundo la encuentra ocupada');

  -- Integridad documental
  r := pg_temp.rpc(format('select public.vigilancia_registrar_publicacion(%L, %s, %L::jsonb, 30)', 'dof-sumario', g1, pg_temp.pub('5800001', 'v1', current_date - 2)));
  perform pg_temp.ok(r->>'error' = 'evidencia_inexistente' and not exists (select 1 from public.documentos_oficiales), 'I1. Sin la evidencia en el bucket no se registra nada (ni documento ni versión)');
  r := pg_temp.rpc(format('select public.vigilancia_registrar_publicacion(%L, %s, %L::jsonb, 30)', 'dof-sumario', g1, pg_temp.pub('5800001', 'v1', current_date - 2) || '{"storage_ruta":"sha256/00/otra"}'));
  perform pg_temp.ok(r->>'error' = 'evidencia_invalida', 'I2. Una ruta que no corresponde a la huella se rechaza');
  perform pg_temp.subir('v1');
  r := pg_temp.rpc(format('select public.vigilancia_registrar_publicacion(%L, %s, %L::jsonb, 30)', 'dof-sumario', g1, pg_temp.pub('5800001', 'v1', current_date - 2)));
  perform pg_temp.ok(r->>'resultado' = 'nuevo' and r->>'novedad_id' is not null
    and (select tipo_evento = 'publicacion' and dentro_ventana and estado_central = 'pendiente_triaje' from public.novedades_oficiales where id = (r->>'novedad_id')::uuid),
    'I3. Publicación reciente: documento, versión con evidencia y novedad central pendiente, dentro de la ventana');
  r2 := pg_temp.rpc(format('select public.vigilancia_registrar_publicacion(%L, %s, %L::jsonb, 30)', 'dof-sumario', g1, pg_temp.pub('5800001', 'v1', current_date - 2)));
  perform pg_temp.ok(r2->>'resultado' = 'sin_cambios' and (select count(*) from public.versiones_documento) = 1 and (select count(*) from public.novedades_oficiales) = 1,
    'D1. Deduplicación: la misma identidad y huella no crean versión ni novedad');
  perform pg_temp.subir('v2');
  r2 := pg_temp.rpc(format('select public.vigilancia_registrar_publicacion(%L, %s, %L::jsonb, 30)', 'dof-sumario', g1, pg_temp.pub('5800001', 'v2', current_date - 2)));
  perform pg_temp.ok(r2->>'resultado' = 'nueva_version' and (select count(*) from public.versiones_documento where documento_id = (r->>'documento_id')::uuid) = 2
    and (select tipo_evento from public.novedades_oficiales where id = (r2->>'novedad_id')::uuid) = 'actualizacion_contenido'
    and (select vigencia_juridica from public.documentos_oficiales where id = (r->>'documento_id')::uuid) = 'desconocida',
    'V1. Contenido distinto: versión nueva SIN sobrescribir la anterior; evento «actualización de contenido», sin atribuir vigencia ni reforma');
  perform pg_temp.subir('viejo');
  r := pg_temp.rpc(format('select public.vigilancia_registrar_publicacion(%L, %s, %L::jsonb, 30)', 'dof-sumario', g1, pg_temp.pub('5700001', 'viejo', current_date - 200)));
  perform pg_temp.ok((select dentro_ventana from public.novedades_oficiales where id = (r->>'novedad_id')::uuid) = false and exists (select 1 from public.versiones_documento where documento_id = (r->>'documento_id')::uuid),
    'V2. Publicación antigua: se conserva en la memoria normativa, pero no se entrega como novedad');
  perform pg_temp.subir('pagina');
  r := pg_temp.rpc(format('select public.vigilancia_registrar_publicacion(%L, %s, %L::jsonb, 30)', 'dof-sumario', g1, pg_temp.pub('pagina:calendario', 'pagina', null, 'candidata', 'pagina_huella')));
  perform pg_temp.ok((select tipo_evento = 'linea_base' and not dentro_ventana from public.novedades_oficiales where id = (r->>'novedad_id')::uuid), 'V3. Primera captura de una página vigilada: línea base, nunca novedad');
  perform pg_temp.subir('otro tema');
  r := pg_temp.rpc(format('select public.vigilancia_registrar_publicacion(%L, %s, %L::jsonb, 30)', 'dof-sumario', g1, pg_temp.pub('5800099', 'otro tema', current_date, 'fuera_de_tema')));
  perform pg_temp.ok(r->>'resultado' = 'nuevo' and r->>'novedad_id' is null and exists (select 1 from public.documentos_oficiales where id = (r->>'documento_id')::uuid and prefiltro = 'fuera_de_tema'),
    'V4. Fuera de tema: documento y evidencia conservados (reevaluables), sin evento');

  -- Inmutabilidad
  perform pg_temp.ok(public.intentar('update public.versiones_documento set bytes = 1') like '%evidencia_inmutable%' and public.intentar('delete from public.versiones_documento') like '%evidencia_inmutable%',
    'V5. La evidencia es inmutable: ni UPDATE ni DELETE (ni siquiera con privilegios de servidor)');

  -- Lease expirado y cercado
  update public.vigilancia_ejecuciones set lease_hasta = now() - interval '1 second' where fuente = 'dof-sumario';
  l2 := pg_temp.rpc($q$select public.vigilancia_adquirir_lease('dof-sumario', '$q$ || dueno2 || $q$', 120)$q$);
  g2 := (l2->>'generacion')::bigint;
  perform pg_temp.subir('tardio');
  r := pg_temp.rpc(format('select public.vigilancia_registrar_publicacion(%L, %s, %L::jsonb, 30)', 'dof-sumario', g1, pg_temp.pub('5800050', 'tardio', current_date)));
  r2 := pg_temp.rpc(format('select public.vigilancia_completar(%L, %s, %L::date, %L::jsonb)', 'dof-sumario', g1, current_date, '{}'));
  perform pg_temp.ok(l2->>'resultado' = 'adquirida' and g2 = 2 and r->>'error' = 'lease_perdido' and r2->>'error' = 'lease_perdido'
    and not exists (select 1 from public.documentos_oficiales where identidad = '5800050') and (select marca_agua from public.vigilancia_ejecuciones where fuente = 'dof-sumario') is null,
    'L2. Lease expirado y tomado por otro: el proceso anterior no registra nada ni avanza la marca de agua');
  perform pg_temp.ok(exists (select 1 from public.vigilancia_evidencias_huerfanas(interval '-1 minute') h where h.ruta = pg_temp.ruta('tardio')),
    'L3. La evidencia que subió el proceso cercado queda detectada como huérfana (para limpieza)');

  -- Marcas de agua
  r := pg_temp.rpc(format('select to_jsonb(true) from public.vigilancia_fallar(%L, %s, %L, %L::jsonb)', 'dof-sumario', g2, 'red', '{}'));
  perform pg_temp.ok((select estado = 'fallida' and marca_agua is null and lease_hasta is null from public.vigilancia_ejecuciones where fuente = 'dof-sumario'),
    'W1. Fuente fallida: libera el lease y NO avanza la marca de agua');
  l1 := pg_temp.rpc($q$select public.vigilancia_adquirir_lease('dof-sumario', '$q$ || dueno1 || $q$', 120)$q$);
  r := pg_temp.rpc(format('select to_jsonb(true) from public.vigilancia_completar(%L, %s, %L::date, %L::jsonb)', 'dof-sumario', (l1->>'generacion')::bigint, '2026-12-10', '{"nuevos":1}'));
  l1 := pg_temp.rpc($q$select public.vigilancia_adquirir_lease('dof-sumario', '$q$ || dueno1 || $q$', 120)$q$);
  r := pg_temp.rpc(format('select to_jsonb(true) from public.vigilancia_completar(%L, %s, %L::date, %L::jsonb)', 'dof-sumario', (l1->>'generacion')::bigint, '2026-12-01', '{}'));
  l1 := pg_temp.rpc($q$select public.vigilancia_adquirir_lease('dof-sumario', '$q$ || dueno1 || $q$', 120)$q$);
  r := pg_temp.rpc(format('select to_jsonb(true) from public.vigilancia_completar(%L, %s, null, %L::jsonb)', 'dof-sumario', (l1->>'generacion')::bigint, '{}'));
  perform pg_temp.ok((select marca_agua = '2026-12-10' and estado = 'completada' from public.vigilancia_ejecuciones where fuente = 'dof-sumario'),
    'W2. La marca de agua solo avanza: una fecha anterior o nula no la retrocede');
end $$;

-- Identidad canónica global (migración 20261213010000): la misma nota del DOF
-- detectada por el sumario y por el índice es UN documento.
create function pg_temp.reg(fuente text, g bigint, pub jsonb) returns jsonb language sql as $$
  select pg_temp.rpc(format('select public.vigilancia_registrar_publicacion(%L, %s, %L::jsonb, 30)', fuente, g, pub))
$$;
create function pg_temp.objeto(t text) returns boolean language sql as $$ select exists (select 1 from storage.objects where bucket_id = 'vigilancia-evidencias' and name = pg_temp.ruta(t)) $$;
do $$
declare gs bigint; gi bigint; r jsonb; d uuid;
begin
  gs := (pg_temp.rpc($q$select public.vigilancia_adquirir_lease('dof-sumario', gen_random_uuid(), 300)$q$)->>'generacion')::bigint;
  gi := (pg_temp.rpc($q$select public.vigilancia_adquirir_lease('dof-indice', gen_random_uuid(), 300)$q$)->>'generacion')::bigint;
  perform pg_temp.subir('G-sumario-v1');
  r := pg_temp.reg('dof-sumario', gs, pg_temp.pub('dof:5900001', 'G-sumario-v1', current_date - 1));
  d := (r->>'documento_id')::uuid;
  -- El índice describe la misma nota con otros campos (otra huella), sin subir archivo.
  r := pg_temp.reg('dof-indice', gi, pg_temp.pub('dof:5900001', 'G-indice-v1', current_date - 1));
  perform pg_temp.ok(r->>'resultado' = 'otra_fuente' and (r->>'documento_id')::uuid = d
    and (select count(*) from public.documentos_oficiales where identidad = 'dof:5900001') = 1
    and (select count(*) from public.versiones_documento where documento_id = d) = 1
    and (select count(*) from public.novedades_oficiales where documento_id = d) = 1
    and not pg_temp.objeto('G-indice-v1')
    and (select fuente = 'dof-sumario' and representaciones ? 'dof-sumario' and representaciones ? 'dof-indice' from public.documentos_oficiales where id = d),
    'G1. Otra fuente con otra representación de la misma identidad: mismo documento, sin versión, novedad ni archivo; conserva la fuente original y registra la nueva');
  r := pg_temp.reg('dof-indice', gi, pg_temp.pub('dof:5900001', 'G-indice-v1', current_date - 1));
  perform pg_temp.ok(r->>'resultado' = 'sin_cambios' and pg_temp.reg('dof-sumario', gs, pg_temp.pub('dof:5900001', 'G-sumario-v1', current_date - 1))->>'resultado' = 'sin_cambios'
    and (select count(*) from public.versiones_documento where documento_id = d) = 1,
    'G2. Misma identidad y misma huella, desde cualquiera de las fuentes: sin cambios');
  r := pg_temp.reg('dof-indice', gi, pg_temp.pub('dof:5900001', 'G-indice-v2', current_date - 1));
  perform pg_temp.ok(r->>'error' = 'evidencia_inexistente' and (select count(*) from public.versiones_documento where documento_id = d) = 1, 'G3a. Un cambio real exige la evidencia antes de registrar nada');
  perform pg_temp.subir('G-indice-v2');
  r := pg_temp.reg('dof-indice', gi, pg_temp.pub('dof:5900001', 'G-indice-v2', current_date - 1));
  perform pg_temp.ok(r->>'resultado' = 'nueva_version' and (r->>'documento_id')::uuid = d
    and (select procedencia->>'fuente' = 'dof-indice' from public.versiones_documento where id = (r->>'version_id')::uuid)
    and (select tipo_evento = 'actualizacion_contenido' from public.novedades_oficiales where id = (r->>'novedad_id')::uuid)
    and (select count(*) from public.documentos_oficiales where identidad = 'dof:5900001') = 1,
    'G3b. Misma identidad y cambio real dentro de la misma representación: nueva versión del documento existente');
  r := pg_temp.reg('dof-sumario', gs, pg_temp.pub('dof:5900001', 'G-indice-v2', current_date - 1));
  perform pg_temp.ok(r->>'resultado' = 'sin_cambios' and (select count(*) from public.novedades_oficiales where documento_id = d) = 2,
    'G4. Una huella ya registrada por otra fuente no crea otra versión ni otra novedad');
  perform pg_temp.subir('G-po-na');
  r := pg_temp.reg('dof-indice', gi, pg_temp.pub('po-na:5900001', 'G-po-na', current_date - 1));
  perform pg_temp.ok(r->>'resultado' = 'nuevo' and (r->>'documento_id')::uuid <> d, 'G5. El mismo número en otra autoridad (po-na: frente a dof:) es otro documento');
end $$;

-- RLS y permisos (docente A con su JWT)
insert into public.novedades_docente (docente_id, novedad_id, estado) select :'A', id, 'entregada' from public.novedades_oficiales limit 1;
insert into public.novedades_docente (docente_id, novedad_id, estado) select :'B', id, 'entregada' from public.novedades_oficiales limit 1;
set role authenticated;
select set_config('request.jwt.claim.sub', :'A', false);
select pg_temp.ok((select count(*) from public.documentos_oficiales) > 0 and (select count(*) from public.versiones_documento) > 0 and (select count(*) from public.novedades_oficiales) > 0,
  'R1. Un docente autenticado puede leer documentos, versiones y novedades oficiales');
select pg_temp.ok((select count(*) from public.novedades_docente) = 1 and (select docente_id from public.novedades_docente) = :'A', 'R2. Cada docente solo ve su propio estado de entrega/vista/descarte');
select pg_temp.ok(public.intentar('select count(*) from public.vigilancia_ejecuciones') like '42501%'
  and public.intentar($$insert into public.documentos_oficiales (fuente, identidad, url, titulo, prefiltro, prefiltro_version) values ('x-y-z', 'abc', 'https://a.mx', 't', 'candidata', 1)$$) like '42501%'
  and public.intentar('update public.novedades_oficiales set estado_central = ''publicable''') like '42501%'
  and public.intentar('update public.novedades_docente set estado = ''vista''') like '42501%'
  and public.intentar($$select public.vigilancia_adquirir_lease('dof-sumario', gen_random_uuid(), 60)$$) like '42501%',
  'R3. Un docente no escribe nada, no ve las ejecuciones ni puede invocar las funciones de la vigilancia');
reset role;
set role anon;
select pg_temp.ok(public.intentar('select count(*) from public.documentos_oficiales') like '42501%', 'R4. Sin sesión no se lee nada');
reset role;
select pg_temp.ok((select public from storage.buckets where id = 'vigilancia-evidencias') = false, 'R5. El bucket de evidencias es privado');
