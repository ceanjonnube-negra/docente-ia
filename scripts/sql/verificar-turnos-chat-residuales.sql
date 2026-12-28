-- Pruebas de la migración 20261226000000 (residuales del material guardados
-- por el servidor al completar un turno) en PostgreSQL LOCAL, actuando como cada
-- rol real (authenticated con su JWT, service_role).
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
insert into public.mensajes_chat (id, conversacion_id, docente_id, rol, texto) values
  (:'CA' || ':m1', :'CA', :'A', 'usuario', '¿Qué es la fotosíntesis?'),
  (:'CA' || ':m2', :'CA', :'A', 'usuario', 'Otra pregunta'),
  (:'CA' || ':m3', :'CA', :'A', 'usuario', 'Sin fuentes'),
  (:'CA' || ':m4', :'CA', :'A', 'usuario', 'Examen con distractor condicionado');

-- Turnos del docente A (protocolo 1: el servidor materializa el mensaje).
set role authenticated;
select set_config('request.jwt.claim.sub', :'A', false) \gset
select public.adquirir_turno_chat('req-r-0001', :'CA', :'CA' || ':m1', repeat('1', 64), 1::smallint, null, 210) as r1 \gset
select :'r1'::jsonb->>'ejecucion_id' as e1, :'r1'::jsonb->'turno'->>'id' as t1 \gset
reset role;

\set FUENTE '{"tipo":"acervo","identidad":"edu:sep:prueba","autoridad":"factual","titulo":"Libro — SEP","url":"https://ejemplo.invalid","pagina":12,"ciclo":"2025-2026","edicionAnterior":false,"nota":"p. 12","consultadoEn":"2026-12-22T00:00:00Z"}'
\set RES '[{"reactivo":4,"defecto":"sin_opcion_correcta"},{"reactivo":null,"defecto":"escala_incompleta"},{"reactivo":7,"defecto":"cantidad_opciones"}]'

set role service_role;
insert into resultados (nombre, ok) values ('1a. Defecto fuera de la lista cerrada, clave extra o reactivo inválido: contenido_invalido y el turno sigue intacto (atómico)',
  public.intentar(format('select public.completar_turno_chat(%L, %L, %L, %L, true, null, %L)', :'t1', :'e1', 'crudo', 'Texto', '{"residuales":[{"reactivo":1,"defecto":"inventado"}]}')) like '%contenido_invalido%'
  and public.intentar(format('select public.completar_turno_chat(%L, %L, %L, %L, true, null, %L)', :'t1', :'e1', 'crudo', 'Texto', '{"residuales":[{"reactivo":1,"defecto":"denominador_cero","opcion":"3/0"}]}')) like '%contenido_invalido%'
  and public.intentar(format('select public.completar_turno_chat(%L, %L, %L, %L, true, null, %L)', :'t1', :'e1', 'crudo', 'Texto', '{"residuales":[{"reactivo":100,"defecto":"denominador_cero"}]}')) like '%contenido_invalido%'
  and public.intentar(format('select public.completar_turno_chat(%L, %L, %L, %L, true, null, %L)', :'t1', :'e1', 'crudo', 'Texto', '{"residuales":[{"reactivo":"4","defecto":"denominador_cero"}]}')) like '%contenido_invalido%'
  and (select estado from public.turnos_chat where id = :'t1') = 'generating' and not exists (select 1 from public.mensajes_chat where id = :'CA' || ':turno-' || :'t1'));
insert into resultados (nombre, ok) values ('1b. Más de 60, vacío o sin arreglo: contenido_invalido',
  public.intentar(format('select public.completar_turno_chat(%L, %L, %L, %L, true, null, %L)', :'t1', :'e1', 'crudo', 'Texto', jsonb_build_object('residuales', (select jsonb_agg(jsonb_build_object('reactivo', (n % 99) + 1, 'defecto', 'opcion_vacia')) from generate_series(1, 61) n)))) like '%contenido_invalido%'
  and public.intentar(format('select public.completar_turno_chat(%L, %L, %L, %L, true, null, %L)', :'t1', :'e1', 'crudo', 'Texto', '{"residuales":[]}')) like '%contenido_invalido%'
  and public.intentar(format('select public.completar_turno_chat(%L, %L, %L, %L, true, null, %L)', :'t1', :'e1', 'crudo', 'Texto', '{"residuales":{"reactivo":1,"defecto":"opcion_vacia"}}')) like '%contenido_invalido%');
select public.completar_turno_chat(:'t1', :'e1', 'crudo', 'Examen…', true, null, jsonb_build_object('fuentesConfirmadas', jsonb_build_array(:'FUENTE'::jsonb), 'residuales', :'RES'::jsonb)) as c1 \gset
insert into resultados (nombre, ok) values ('1c. Residuales válidos JUNTO con fuentesConfirmadas: ambos en la MISMA inserción del mensaje, con sus metadatos de turno',
  (:'c1'::jsonb->>'resultado') = 'completado'
  and (select jsonb_array_length(contenido->'residuales') from public.mensajes_chat where id = :'CA' || ':turno-' || :'t1') = 3
  and (select contenido->'residuales'->1->'reactivo' from public.mensajes_chat where id = :'CA' || ':turno-' || :'t1') = 'null'::jsonb
  and (select contenido->'fuentesConfirmadas'->0->>'identidad' from public.mensajes_chat where id = :'CA' || ':turno-' || :'t1') = 'edu:sep:prueba'
  and (select contenido->>'turnoId' from public.mensajes_chat where id = :'CA' || ':turno-' || :'t1') = :'t1');
select public.completar_turno_chat(:'t1', :'e1', 'otra vez', 'Otro texto', true, null, jsonb_build_object('residuales', '[{"reactivo":1,"defecto":"opcion_vacia"}]'::jsonb)) as c1b \gset
insert into resultados (nombre, ok) values ('1d. Idempotencia: completar otra vez se rechaza; ni el mensaje ni sus residuales cambian (sin duplicados)',
  (:'c1b'::jsonb->>'resultado') = 'rechazado'
  and (select count(*) from public.mensajes_chat where id = :'CA' || ':turno-' || :'t1') = 1
  and (select jsonb_array_length(contenido->'residuales') from public.mensajes_chat where id = :'CA' || ':turno-' || :'t1') = 3);
reset role;

set role authenticated;
select set_config('request.jwt.claim.sub', :'A', false) \gset
select public.adquirir_turno_chat('req-r-0003', :'CA', :'CA' || ':m3', repeat('3', 64), 1::smallint, null, 210) as r3 \gset
select :'r3'::jsonb->>'ejecucion_id' as e3, :'r3'::jsonb->'turno'->>'id' as t3 \gset
insert into resultados (nombre, ok) values ('2a. El docente NO puede completar un turno con residuales (solo service_role)',
  public.intentar(format('select public.completar_turno_chat(%L, %L, %L, %L, true, null, %L)', :'t3', :'e3', 'crudo', 'Texto', jsonb_build_object('residuales', :'RES'::jsonb))) <> 'ok');
insert into resultados (nombre, ok) values ('2b. RLS: el docente lee los residuales de su mensaje',
  (select contenido->'residuales'->0->>'defecto' from public.mensajes_chat where id = :'CA' || ':turno-' || :'t1') = 'sin_opcion_correcta');
reset role;

set role authenticated;
select set_config('request.jwt.claim.sub', :'B', false) \gset
insert into resultados (nombre, ok) values ('2c. RLS: otro docente no ve el mensaje ni sus residuales',
  not exists (select 1 from public.mensajes_chat where id = :'CA' || ':turno-' || :'t1'));
reset role;

set role service_role;
select public.completar_turno_chat(:'t3', :'e3', 'crudo', 'Material sin residuales', true, null, jsonb_build_object('fuentesConfirmadas', jsonb_build_array(:'FUENTE'::jsonb))) as c3 \gset
insert into resultados (nombre, ok) values ('3a. Compatibilidad: sin la clave se guarda como antes (fuentesConfirmadas intactas, sin residuales)',
  (:'c3'::jsonb->>'resultado') = 'completado' and not ((select contenido from public.mensajes_chat where id = :'CA' || ':turno-' || :'t3') ? 'residuales')
  and (select contenido->'fuentesConfirmadas'->0->>'tipo' from public.mensajes_chat where id = :'CA' || ':turno-' || :'t3') = 'acervo');
insert into resultados (nombre, ok) values ('3b. Los mensajes históricos no cambian (la migración no toca datos)',
  (select texto from public.mensajes_chat where id = :'CA' || ':m2') = 'Otra pregunta' and not ((select contenido from public.mensajes_chat where id = :'CA' || ':m2') ? 'residuales'));
reset role;

-- V4 (20261227000000): los dos tipos nuevos se aceptan; otros siguen rechazados.
set role authenticated;
select set_config('request.jwt.claim.sub', :'A', false) \gset
select public.adquirir_turno_chat('req-r-0002', :'CA', :'CA' || ':m2', repeat('2', 64), 1::smallint, null, 210) as r2 \gset
select :'r2'::jsonb->>'ejecucion_id' as e2, :'r2'::jsonb->'turno'->>'id' as t2 \gset
reset role;
set role service_role;
insert into resultados (nombre, ok) values ('4a. V4: un tipo fuera de la lista ampliada sigue rechazado (atómico)',
  public.intentar(format('select public.completar_turno_chat(%L, %L, %L, %L, true, null, %L)', :'t2', :'e2', 'crudo', 'Texto', '{"residuales":[{"reactivo":3,"defecto":"error_semantico"}]}')) like '%contenido_invalido%'
  and (select estado from public.turnos_chat where id = :'t2') = 'generating');
select public.completar_turno_chat(:'t2', :'e2', 'crudo', 'Examen de ciencias…', true, null, jsonb_build_object('fuentesConfirmadas', jsonb_build_array(:'FUENTE'::jsonb), 'residuales', '[{"reactivo":7,"defecto":"texto_mezclado"},{"reactivo":9,"defecto":"afirmacion_dudosa"},{"reactivo":null,"defecto":"afirmacion_dudosa"}]'::jsonb)) as c2 \gset
insert into resultados (nombre, ok) values ('4b. V4: texto_mezclado y afirmacion_dudosa se guardan en la MISMA inserción, con fuentes y metadatos del turno',
  (:'c2'::jsonb->>'resultado') = 'completado'
  and (select contenido->'residuales'->0->>'defecto' from public.mensajes_chat where id = :'CA' || ':turno-' || :'t2') = 'texto_mezclado'
  and (select jsonb_array_length(contenido->'residuales') from public.mensajes_chat where id = :'CA' || ':turno-' || :'t2') = 3
  and (select contenido->'fuentesConfirmadas'->0->>'tipo' from public.mensajes_chat where id = :'CA' || ':turno-' || :'t2') = 'acervo');
insert into resultados (nombre, ok) values ('4c. V4: permisos de completar_turno_chat intactos (solo service_role) y los mensajes anteriores no cambian',
  not has_function_privilege('authenticated', 'public.completar_turno_chat(uuid,uuid,text,text,boolean,jsonb,jsonb)', 'execute')
  and has_function_privilege('service_role', 'public.completar_turno_chat(uuid,uuid,text,text,boolean,jsonb,jsonb)', 'execute')
  and (select jsonb_array_length(contenido->'residuales') from public.mensajes_chat where id = :'CA' || ':turno-' || :'t1') = 3);
reset role;

-- 20261228000000: distractor_condicionado se acepta; la lista sigue cerrada.
set role authenticated;
select set_config('request.jwt.claim.sub', :'A', false) \gset
select public.adquirir_turno_chat('req-r-0004', :'CA', :'CA' || ':m4', repeat('4', 64), 1::smallint, null, 210) as r4 \gset
select :'r4'::jsonb->>'ejecucion_id' as e4, :'r4'::jsonb->'turno'->>'id' as t4 \gset
reset role;
set role service_role;
select public.completar_turno_chat(:'t4', :'e4', 'crudo', 'Examen…', true, null, jsonb_build_object('residuales', '[{"reactivo":2,"defecto":"distractor_condicionado"},{"reactivo":5,"defecto":"opciones_equivalentes"}]'::jsonb)) as c4 \gset
insert into resultados (nombre, ok) values ('5a. 20261228: distractor_condicionado se guarda junto a un residual anterior, en la MISMA inserción',
  (:'c4'::jsonb->>'resultado') = 'completado'
  and (select contenido->'residuales'->0->>'defecto' from public.mensajes_chat where id = :'CA' || ':turno-' || :'t4') = 'distractor_condicionado'
  and (select jsonb_array_length(contenido->'residuales') from public.mensajes_chat where id = :'CA' || ':turno-' || :'t4') = 2);
insert into resultados (nombre, ok) values ('5b. 20261228: la lista sigue cerrada (tipo inventado rechazado) y los permisos no cambian',
  not public.residuales_material_validos('[{"reactivo":1,"defecto":"error_semantico"}]'::jsonb)
  and public.residuales_material_validos('[{"reactivo":7,"defecto":"texto_mezclado"},{"reactivo":null,"defecto":"puntaje_incoherente"}]'::jsonb)
  and has_function_privilege('service_role', 'public.completar_turno_chat(uuid,uuid,text,text,boolean,jsonb,jsonb)', 'execute')
  and not has_function_privilege('authenticated', 'public.completar_turno_chat(uuid,uuid,text,text,boolean,jsonb,jsonb)', 'execute'));
reset role;

-- 20261229000000: estado de calidad de la entrega (no es un defecto).
insert into public.mensajes_chat (id, conversacion_id, docente_id, rol, texto) values (:'CA' || ':m5', :'CA', :'A', 'usuario', 'Examen con fuentes oficiales');
set role authenticated;
select set_config('request.jwt.claim.sub', :'A', false) \gset
select public.adquirir_turno_chat('req-r-0005', :'CA', :'CA' || ':m5', repeat('5', 64), 1::smallint, null, 210) as r5 \gset
select :'r5'::jsonb->>'ejecucion_id' as e5, :'r5'::jsonb->'turno'->>'id' as t5 \gset
insert into resultados (nombre, ok) values ('6a. 20261229: el docente NO puede completar un turno con calidad (solo service_role)',
  public.intentar(format('select public.completar_turno_chat(%L, %L, %L, %L, true, null, %L)', :'t5', :'e5', 'crudo', 'Texto', '{"calidad":{"revision":"no_realizada"}}')) <> 'ok');
reset role;
set role service_role;
insert into resultados (nombre, ok) values ('6b. 20261229: calidad fuera de la lista cerrada (valor inventado, clave extra, vacía, no objeto, número, texto largo): contenido_invalido y el turno sigue intacto (atómico)',
  public.intentar(format('select public.completar_turno_chat(%L, %L, %L, %L, true, null, %L)', :'t5', :'e5', 'crudo', 'Texto', '{"calidad":{"revision":"parcial"}}')) like '%contenido_invalido%'
  and public.intentar(format('select public.completar_turno_chat(%L, %L, %L, %L, true, null, %L)', :'t5', :'e5', 'crudo', 'Texto', '{"calidad":{"fuentes":"verificadas"}}')) like '%contenido_invalido%'
  and public.intentar(format('select public.completar_turno_chat(%L, %L, %L, %L, true, null, %L)', :'t5', :'e5', 'crudo', 'Texto', '{"calidad":{"revision":"no_realizada","cobertura":0.4}}')) like '%contenido_invalido%'
  and public.intentar(format('select public.completar_turno_chat(%L, %L, %L, %L, true, null, %L)', :'t5', :'e5', 'crudo', 'Texto', '{"calidad":{}}')) like '%contenido_invalido%'
  and public.intentar(format('select public.completar_turno_chat(%L, %L, %L, %L, true, null, %L)', :'t5', :'e5', 'crudo', 'Texto', '{"calidad":["no_realizada"]}')) like '%contenido_invalido%'
  and public.intentar(format('select public.completar_turno_chat(%L, %L, %L, %L, true, null, %L)', :'t5', :'e5', 'crudo', 'Texto', '{"calidad":{"revision":1}}')) like '%contenido_invalido%'
  and public.intentar(format('select public.completar_turno_chat(%L, %L, %L, %L, true, null, %L)', :'t5', :'e5', 'crudo', 'Texto', jsonb_build_object('calidad', jsonb_build_object('revision', repeat('x', 300))))) like '%contenido_invalido%'
  and (select estado from public.turnos_chat where id = :'t5') = 'generating' and not exists (select 1 from public.mensajes_chat where id = :'CA' || ':turno-' || :'t5'));
select public.completar_turno_chat(:'t5', :'e5', 'crudo', 'Examen…', true, null, jsonb_build_object('fuentesConfirmadas', jsonb_build_array(:'FUENTE'::jsonb), 'residuales', '[{"reactivo":3,"defecto":"afirmacion_dudosa"}]'::jsonb, 'calidad', '{"revision":"no_realizada","fuentes":"solo_referencias"}'::jsonb)) as c5 \gset
insert into resultados (nombre, ok) values ('6c. 20261229: calidad válida JUNTO con fuentes y residuales, en la MISMA inserción del mensaje y con sus metadatos de turno',
  (:'c5'::jsonb->>'resultado') = 'completado'
  and (select contenido->'calidad' from public.mensajes_chat where id = :'CA' || ':turno-' || :'t5') = '{"revision":"no_realizada","fuentes":"solo_referencias"}'::jsonb
  and (select contenido->'residuales'->0->>'defecto' from public.mensajes_chat where id = :'CA' || ':turno-' || :'t5') = 'afirmacion_dudosa'
  and (select contenido->'fuentesConfirmadas'->0->>'tipo' from public.mensajes_chat where id = :'CA' || ':turno-' || :'t5') = 'acervo'
  and (select contenido->>'turnoId' from public.mensajes_chat where id = :'CA' || ':turno-' || :'t5') = :'t5');
insert into resultados (nombre, ok) values ('6d. 20261229: cada valor por separado es válido; los mensajes anteriores no cambian; permisos intactos',
  public.calidad_entrega_valida('{"revision":"no_realizada"}') and public.calidad_entrega_valida('{"fuentes":"sin_respaldo"}') and public.calidad_entrega_valida('{"fuentes":"solo_referencias"}')
  and not ((select contenido from public.mensajes_chat where id = :'CA' || ':turno-' || :'t1') ? 'calidad')
  and (select jsonb_array_length(contenido->'residuales') from public.mensajes_chat where id = :'CA' || ':turno-' || :'t1') = 3
  and not has_function_privilege('anon', 'public.calidad_entrega_valida(jsonb)', 'execute')
  and has_function_privilege('service_role', 'public.completar_turno_chat(uuid,uuid,text,text,boolean,jsonb,jsonb)', 'execute')
  and not has_function_privilege('authenticated', 'public.completar_turno_chat(uuid,uuid,text,text,boolean,jsonb,jsonb)', 'execute'));
reset role;
set role authenticated;
select set_config('request.jwt.claim.sub', :'A', false) \gset
insert into resultados (nombre, ok) values ('6e. 20261229: RLS: el docente lee la calidad de su mensaje (recarga)',
  (select contenido->'calidad'->>'revision' from public.mensajes_chat where id = :'CA' || ':turno-' || :'t5') = 'no_realizada');
reset role;
set role authenticated;
select set_config('request.jwt.claim.sub', :'B', false) \gset
insert into resultados (nombre, ok) values ('6f. 20261229: RLS: otro docente no ve el mensaje ni su calidad',
  not exists (select 1 from public.mensajes_chat where id = :'CA' || ':turno-' || :'t5'));
reset role;


-- 20261230000000: recurso_ausente se acepta; la lista sigue cerrada y todo lo
-- válido antes sigue siéndolo (aditiva y retrocompatible).
insert into public.mensajes_chat (id, conversacion_id, docente_id, rol, texto) values (:'CA' || ':m7', :'CA', :'A', 'usuario', 'Actividad que pide observar imágenes');
set role authenticated;
select set_config('request.jwt.claim.sub', :'A', false) \gset
select public.adquirir_turno_chat('req-r-0007', :'CA', :'CA' || ':m7', repeat('7', 64), 1::smallint, null, 210) as r7 \gset
select :'r7'::jsonb->>'ejecucion_id' as e7, :'r7'::jsonb->'turno'->>'id' as t7 \gset
insert into resultados (nombre, ok) values ('7a. 20261230: el docente NO puede completar un turno con residuales (solo service_role)',
  public.intentar(format('select public.completar_turno_chat(%L, %L, %L, %L, true, null, %L)', :'t7', :'e7', 'crudo', 'Texto', '{"residuales":[{"reactivo":1,"defecto":"recurso_ausente"}]}')) <> 'ok');
reset role;
set role service_role;
select public.completar_turno_chat(:'t7', :'e7', 'crudo', 'Actividad…', true, null, jsonb_build_object('residuales', '[{"reactivo":1,"defecto":"recurso_ausente"},{"reactivo":3,"defecto":"opcion_vacia"}]'::jsonb, 'calidad', '{"fuentes":"solo_referencias"}'::jsonb)) as c7 \gset
insert into resultados (nombre, ok) values ('7b. 20261230: recurso_ausente se guarda junto a otro residual y a la calidad, en la MISMA inserción',
  (:'c7'::jsonb->>'resultado') = 'completado'
  and (select contenido->'residuales'->0->>'defecto' from public.mensajes_chat where id = :'CA' || ':turno-' || :'t7') = 'recurso_ausente'
  and (select (contenido->'residuales'->0->>'reactivo')::int from public.mensajes_chat where id = :'CA' || ':turno-' || :'t7') = 1
  and (select contenido->'calidad'->>'fuentes' from public.mensajes_chat where id = :'CA' || ':turno-' || :'t7') = 'solo_referencias');
insert into resultados (nombre, ok) values ('7c. 20261230: retrocompatible (todos los tipos anteriores siguen válidos) y la lista sigue cerrada (tipo inventado rechazado)',
  public.residuales_material_validos('[{"reactivo":7,"defecto":"texto_mezclado"},{"reactivo":null,"defecto":"puntaje_incoherente"},{"reactivo":2,"defecto":"distractor_condicionado"},{"reactivo":9,"defecto":"afirmacion_dudosa"},{"reactivo":1,"defecto":"numeracion_duplicada"}]'::jsonb)
  and public.residuales_material_validos('[{"reactivo":null,"defecto":"recurso_ausente"}]'::jsonb)
  and not public.residuales_material_validos('[{"reactivo":1,"defecto":"recurso_inventado"}]'::jsonb)
  and not public.residuales_material_validos('[{"reactivo":1,"defecto":"recurso_ausente","extra":1}]'::jsonb)
  and has_function_privilege('service_role', 'public.completar_turno_chat(uuid,uuid,text,text,boolean,jsonb,jsonb)', 'execute')
  and not has_function_privilege('authenticated', 'public.completar_turno_chat(uuid,uuid,text,text,boolean,jsonb,jsonb)', 'execute')
  and not has_function_privilege('anon', 'public.residuales_material_validos(jsonb)', 'execute'));
reset role;
set role authenticated;
select set_config('request.jwt.claim.sub', :'A', false) \gset
insert into resultados (nombre, ok) values ('7d. 20261230: RLS: el docente recupera su aviso al recargar; otro docente no lo ve',
  (select contenido->'residuales'->0->>'defecto' from public.mensajes_chat where id = :'CA' || ':turno-' || :'t7') = 'recurso_ausente');
reset role;
set role authenticated;
select set_config('request.jwt.claim.sub', :'B', false) \gset
insert into resultados (nombre, ok) values ('7e. 20261230: RLS: otro docente no ve el mensaje ni su aviso',
  not exists (select 1 from public.mensajes_chat where id = :'CA' || ':turno-' || :'t7'));
reset role;

\echo == Resultados
select n, case when ok then '✓' else '✗' end as r, nombre from public.resultados order by n;
select count(*) filter (where not ok) as fallidas from public.resultados \gset
\if :fallidas
  \echo FALLARON :fallidas
  select 1/0;
\endif
