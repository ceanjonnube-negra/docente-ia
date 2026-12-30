-- Pruebas de 20261231000006 (procedencia sellada de cada versión) por rol real.
\set ON_ERROR_STOP on
\set A 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa'
\set B 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb'
\set GA 'a1000000-0000-4000-8000-000000000001'
\set GB 'b1000000-0000-4000-8000-000000000001'
\set PA 'da000000-0000-4000-8000-000000000001'
\set PB 'db000000-0000-4000-8000-000000000001'
\set CONV 'c0000000-0000-4000-8000-000000000001'
\set V1 'e1000000-0000-4000-8000-000000000001'
\set V2 'e2000000-0000-4000-8000-000000000002'
\set VN 'e9000000-0000-4000-8000-000000000009'
\set VB 'eb000000-0000-4000-8000-000000000001'

create table public.resultados (n serial primary key, nombre text not null, ok boolean not null);
grant all on public.resultados to public;
grant usage on sequence public.resultados_n_seq to public;
create function public.intentar(p_sql text) returns text language plpgsql as $$ begin execute p_sql; return 'ok'; exception when others then return sqlstate; end $$;
grant execute on function public.intentar(text) to public;
create function public.huella(p text) returns text language sql immutable as $$ select encode(sha256(convert_to(p, 'UTF8')), 'hex') $$;
grant execute on function public.huella(text) to public;
create function public.sellar(p_docente uuid, p_version uuid, p_huella text, p_procedencia jsonb) returns text language sql as $$
  select public.sellar_procedencia_version(p_docente, p_version, p_huella, p_procedencia)->>'resultado' $$;
grant execute on function public.sellar(uuid, uuid, text, jsonb) to public;

insert into public.perfiles_docentes values (:'A'), (:'B');
insert into public.grupos values (:'GA', :'A'), (:'GB', :'B');
insert into public.planeaciones values (:'PA', :'A', :'GA'), (:'PB', :'B', :'GB');
insert into public.conversaciones_chat (id, docente_id, grupo_id) values (:'CONV', :'A', :'GA');
insert into public.planeacion_versiones (id, planeacion_id, docente_id, grupo_id, numero, origen, borrador_clave, contenido) values
  (:'V1', :'PA', :'A', :'GA', 1, 'aprobacion', 'msg:' || :'CONV' || ':turno-f0000000-0000-4000-8000-000000000001', E'Planeación v1\nSesión 1: el Sol'),
  (:'V2', :'PA', :'A', :'GA', 2, 'modificacion', null, E'Planeación v2\nSesión 1: el Sol'),
  (:'VN', :'PA', :'A', :'GA', 9, 'derivada', null, null),
  (:'VB', :'PB', :'B', :'GB', 1, 'aprobacion', null, 'texto de B');

\set P '{"fuentes": [{"tipo": "acervo", "titulo": "Libro", "anclas": ["1:abc"]}], "calidad": {"revision": "no_realizada"}}'
\set Q '{"fuentes": [{"tipo": "oficial_externa", "titulo": "Otra", "anclas": []}], "calidad": null}'
select public.huella(E'Planeación v1\nSesión 1: el Sol') as h1, public.huella(E'Planeación v2\nSesión 1: el Sol') as h2 \gset

\echo == 1. Permisos
insert into resultados (nombre, ok) values ('1a. La RPC de sellado solo la ejecuta service_role',
  has_function_privilege('service_role', 'public.sellar_procedencia_version(uuid, uuid, text, jsonb)', 'execute')
  and not has_function_privilege('authenticated', 'public.sellar_procedencia_version(uuid, uuid, text, jsonb)', 'execute')
  and not has_function_privilege('anon', 'public.sellar_procedencia_version(uuid, uuid, text, jsonb)', 'execute')
  and not has_function_privilege('public', 'public.sellar_procedencia_version(uuid, uuid, text, jsonb)', 'execute'));
insert into resultados (nombre, ok) values ('1b. Funciones internas sin permiso para nadie; search_path fijo y security definer en la RPC',
  not has_function_privilege('authenticated', 'public._trg_planeacion_versiones_procedencia_sellada()', 'execute')
  and not has_function_privilege('authenticated', 'public.procedencia_version_valida(jsonb)', 'execute')
  and (select prosecdef and proconfig @> array['search_path=""'] from pg_proc where oid = 'public.sellar_procedencia_version(uuid, uuid, text, jsonb)'::regprocedure)
  and (select proconfig @> array['search_path=""'] from pg_proc where oid = 'public._trg_planeacion_versiones_procedencia_sellada()'::regprocedure));

set role authenticated;
set request.jwt.claim.sub = :'A';
insert into resultados (nombre, ok) values ('1c. El docente autenticado no puede sellar (RPC sin permiso)',
  public.intentar(format('select public.sellar_procedencia_version(%L, %L, %L, %L::jsonb)', :'A', :'V1', :'h1', :'P')) = '42501');
insert into resultados (nombre, ok) values ('1d. Ni escribir la columna directamente',
  public.intentar(format('update public.planeacion_versiones set procedencia = %L::jsonb, procedencia_huella = %L where id = %L', :'P', :'h1', :'V1')) = '42501');
insert into resultados (nombre, ok) values ('1e. El docente lee su versión (RLS) y no ve la de otro',
  (select count(*) from public.planeacion_versiones where id in (:'V1', :'VB')) = 1);
reset request.jwt.claim.sub;
reset role;
set role anon;
insert into resultados (nombre, ok) values ('1f. anon tampoco puede sellar',
  public.intentar(format('select public.sellar_procedencia_version(%L, %L, %L, %L::jsonb)', :'A', :'V1', :'h1', :'P')) = '42501');
reset role;

\echo == 2. Validaciones
set role service_role;
insert into resultados (nombre, ok) values ('2a. Huella incorrecta: rechazada, nada se escribe',
  public.sellar(:'A', :'V1', :'h2', :'P'::jsonb) = 'huella_distinta' and (select procedencia is null from public.planeacion_versiones where id = :'V1'));
insert into resultados (nombre, ok) values ('2b. Versión de otro docente o inexistente: version_invalida',
  public.sellar(:'A', :'VB', public.huella('texto de B'), :'P'::jsonb) = 'version_invalida'
  and public.sellar(:'A', gen_random_uuid(), :'h1', :'P'::jsonb) = 'version_invalida');
insert into resultados (nombre, ok) values ('2c. Versión sin contenido: sin_contenido',
  public.sellar(:'A', :'VN', :'h1', :'P'::jsonb) = 'sin_contenido');
insert into resultados (nombre, ok) values ('2d. Parámetros inválidos (huella mal formada o nula)',
  public.sellar(:'A', :'V1', 'ABC', :'P'::jsonb) = 'parametros_invalidos' and public.sellar(:'A', :'V1', null, :'P'::jsonb) = 'parametros_invalidos');
insert into resultados (nombre, ok) values ('2e. Contrato de procedencia: claves extra, tipo de fuente ajeno, calidad inválida o vacía → procedencia_invalida',
  public.sellar(:'A', :'V1', :'h1', '{"fuentes": [], "calidad": {"revision": "no_realizada"}, "verificada": true}') = 'procedencia_invalida'
  and public.sellar(:'A', :'V1', :'h1', '{"fuentes": [{"tipo": "inventada"}], "calidad": null}') = 'procedencia_invalida'
  and public.sellar(:'A', :'V1', :'h1', '{"fuentes": [], "calidad": {"revision": "aprobada"}}') = 'procedencia_invalida'
  and public.sellar(:'A', :'V1', :'h1', '{"fuentes": [], "calidad": null}') = 'procedencia_invalida'
  and public.sellar(:'A', :'V1', :'h1', '[]') = 'procedencia_invalida');

\echo == 3. Sellado, reintento y sobrescritura
select public.sellar(:'A', :'V1', :'h1', :'P'::jsonb) as r3a \gset
insert into resultados (nombre, ok) values ('3a. Sellado válido: procedencia y huella del contenido',
  :'r3a' = 'sellada'
  and (select procedencia = :'P'::jsonb and procedencia_huella = :'h1' from public.planeacion_versiones where id = :'V1'));
insert into resultados (nombre, ok) values ('3b. Reintento idéntico (misma huella y procedencia, otro orden de claves): ya_sellada',
  public.sellar(:'A', :'V1', :'h1', '{"calidad": {"revision": "no_realizada"}, "fuentes": [{"anclas": ["1:abc"], "titulo": "Libro", "tipo": "acervo"}]}') = 'ya_sellada');
select public.sellar(:'A', :'V1', :'h1', :'Q'::jsonb) as r3c \gset
insert into resultados (nombre, ok) values ('3c. Otra procedencia sobre la sellada: rechazada y sin cambios',
  :'r3c' = 'sellada_distinta'
  and (select procedencia = :'P'::jsonb from public.planeacion_versiones where id = :'V1'));
reset role;
insert into resultados (nombre, ok) values ('3d. Ni el propietario de la base la sustituye sin la RPC (disparador)',
  public.intentar(format('update public.planeacion_versiones set procedencia = %L::jsonb where id = %L', :'Q', :'V1')) = 'P0001'
  and public.intentar(format('update public.planeacion_versiones set procedencia = null, procedencia_huella = null where id = %L', :'V1')) = 'P0001');
insert into resultados (nombre, ok) values ('3e. Fuera de la RPC tampoco se sella una versión vacía',
  public.intentar(format('update public.planeacion_versiones set procedencia = %L::jsonb, procedencia_huella = %L where id = %L', :'Q', :'h2', :'V2')) = 'P0001');
insert into resultados (nombre, ok) values ('3f. Una versión nace sin procedencia (ni publicada con una)',
  public.intentar(format('insert into public.planeacion_versiones (planeacion_id, docente_id, grupo_id, numero, contenido, procedencia, procedencia_huella) values (%L, %L, %L, 7, %L, %L::jsonb, %L)', :'PA', :'A', :'GA', 'x', :'P', public.huella('x'))) = 'P0001');
insert into resultados (nombre, ok) values ('3g. Huella y procedencia van juntas (restricción)',
  public.intentar(format('alter table public.planeacion_versiones disable trigger planeacion_versiones_procedencia_sellada; update public.planeacion_versiones set procedencia_huella = null where id = %L', :'V1')) = '23514');
alter table public.planeacion_versiones enable trigger planeacion_versiones_procedencia_sellada;
insert into resultados (nombre, ok) values ('3h. El resto de la versión sigue inmutable y la otra versión sin procedencia',
  public.intentar(format('update public.planeacion_versiones set contenido = %L where id = %L', 'cambio', :'V1')) = 'P0001'
  and (select procedencia is null from public.planeacion_versiones where id = :'V2'));

\echo == 4. Independencia del Chat
delete from public.conversaciones_chat where id = :'CONV';
insert into resultados (nombre, ok) values ('4a. Eliminar la conversación de origen no toca la procedencia sellada',
  not exists (select 1 from public.conversaciones_chat where id = :'CONV')
  and (select procedencia = :'P'::jsonb and procedencia_huella = public.huella(contenido) from public.planeacion_versiones where id = :'V1'));

-- 5 (idempotencia) y 6 (concurrencia) se comprueban en el script.
