#!/usr/bin/env bash
# Pruebas de las migraciones de la vigilancia oficial (20261213000000,
# 20261213010000 y 20261214000000) en un
# PostgreSQL LOCAL: base temporal, base mínima, migración, pruebas por rol y
# concurrencia real del lease con dos sesiones. Nunca toca E2E ni Production.
#   TURNOS_PG="postgresql://postgres@127.0.0.1:54329" scripts/verificar-vigilancia-sql.sh
set -euo pipefail
SERVIDOR="${TURNOS_PG:-postgresql://postgres@127.0.0.1:54329}"
case "$SERVIDOR" in
  postgresql://*@127.0.0.1:*|postgresql://*@localhost:*) ;;
  *) echo "DETENIDO: solo se permite un PostgreSQL local (127.0.0.1/localhost)"; exit 1 ;;
esac
RAIZ="$(cd "$(dirname "$0")/.." && pwd)"
BASE="vigilancia_prueba_$$"
URL="$SERVIDOR/$BASE"
psql -X -q "$SERVIDOR/postgres" -c "create database $BASE" >/dev/null
trap 'psql -X -q "$SERVIDOR/postgres" -c "drop database if exists $BASE with (force)" >/dev/null' EXIT
psql -X -q -v ON_ERROR_STOP=1 "$URL" -f "$RAIZ/scripts/sql/base-supabase-turnos.sql" >/dev/null 2>&1
psql -X -q -v ON_ERROR_STOP=1 "$URL" -f "$RAIZ/scripts/sql/base-vigilancia.sql" >/dev/null
psql -X -q -v ON_ERROR_STOP=1 "$URL" -f "$RAIZ/supabase/migrations/20261213000000_vigilancia_oficial.sql" >/dev/null
psql -X -q -v ON_ERROR_STOP=1 "$URL" -f "$RAIZ/supabase/migrations/20261213010000_vigilancia_identidad_global.sql" >/dev/null
psql -X -q -v ON_ERROR_STOP=1 "$URL" -f "$RAIZ/scripts/sql/verificar-vigilancia.sql" >/dev/null

# Concurrencia real: dos procesos piden el lease de la misma fuente a la vez.
sesion() { psql -X -q -At "$URL" <<SQL
set role service_role;
begin;
select public.vigilancia_adquirir_lease('nay-periodico-oficial', gen_random_uuid(), 120)->>'resultado';
select pg_sleep($1);
commit;
SQL
}
uno=$(mktemp); dos=$(mktemp)
sesion 2 >"$uno" & sleep 0.5; sesion 0 >"$dos"; wait
r1=$(grep -E '^[a-z_]+$' "$uno" | head -1); r2=$(grep -E '^[a-z_]+$' "$dos" | head -1)
psql -X -q "$URL" -c "insert into public.resultados (nombre, ok) values ('C1. Concurrencia real: un proceso obtiene el lease ($r1) y el otro espera y la encuentra ocupada ($r2)', '$r1' = 'adquirida' and '$r2' = 'ocupada')" >/dev/null
: > "$uno"; : > "$dos"

# Concurrencia real: el sumario y el índice detectan a la vez la misma nota
# nueva (con leases vigentes de la prueba G). Debe quedar un solo documento.
psql -X -q "$URL" >/dev/null <<'SQL'
insert into storage.objects (bucket_id, name) select 'vigilancia-evidencias', 'sha256/' || substr(h, 1, 2) || '/' || h from (values (encode(sha256('C2-s'::bytea), 'hex')), (encode(sha256('C2-i'::bytea), 'hex'))) v(h);
SQL
registro() { g=$(psql -X -q -At "$URL" -c "select lease_generacion from public.vigilancia_ejecuciones where fuente = '$1'"); psql -X -q -At "$URL" <<SQL
set role service_role;
begin;
select public.vigilancia_registrar_publicacion('$1', $g,
  jsonb_build_object('identidad', 'dof:5900099', 'url', 'https://dof.gob.mx/nota_detalle.php?codigo=5900099', 'titulo', 'Acuerdo', 'fecha_publicacion', current_date,
    'prefiltro', 'candidata', 'prefiltro_version', 1, 'mecanismo', 'rss', 'huella', encode(sha256('$2'::bytea), 'hex'),
    'storage_ruta', 'sha256/' || substr(encode(sha256('$2'::bytea), 'hex'), 1, 2) || '/' || encode(sha256('$2'::bytea), 'hex'), 'bytes', 4, 'tipo_contenido', 'application/json'), 30)->>'resultado';
select pg_sleep($3);
commit;
SQL
}
registro dof-sumario C2-s 2 >"$uno" & sleep 0.5; registro dof-indice C2-i 0 >"$dos"; wait
r1=$(grep -E '^[a-z_]+$' "$uno" | head -1); r2=$(grep -E '^[a-z_]+$' "$dos" | head -1)
docs=$(psql -X -q -At "$URL" -c "select count(*) || '/' || (select count(*) from public.versiones_documento v join public.documentos_oficiales d on d.id = v.documento_id where d.identidad = 'dof:5900099') || '/' || (select count(*) from public.novedades_oficiales n join public.documentos_oficiales d on d.id = n.documento_id where d.identidad = 'dof:5900099') from public.documentos_oficiales where identidad = 'dof:5900099'")
psql -X -q "$URL" -c "insert into public.resultados (nombre, ok) values ('C2. Detección concurrente de la misma identidad desde dos fuentes: $r1 y $r2; documentos/versiones/novedades = $docs', '$r1' = 'nuevo' and '$r2' = 'otra_fuente' and '$docs' = '1/1/1')" >/dev/null
: > "$uno"; : > "$dos"
# Etapa 3A: migración aplicada sobre los datos anteriores y sus pruebas.
psql -X -q -v ON_ERROR_STOP=1 "$URL" -f "$RAIZ/supabase/migrations/20261214000000_vigilancia_inteligencia.sql" >/dev/null
psql -X -q -v ON_ERROR_STOP=1 "$URL" -f "$RAIZ/supabase/migrations/20261214010000_vigilancia_corridas.sql" >/dev/null
psql -X -q -v ON_ERROR_STOP=1 "$URL" -f "$RAIZ/scripts/sql/verificar-vigilancia-ia.sql" >/dev/null
psql -X -q -v ON_ERROR_STOP=1 "$URL" -f "$RAIZ/supabase/migrations/20261215000000_vigilancia_presupuesto.sql" >/dev/null
psql -X -q -v ON_ERROR_STOP=1 "$URL" -f "$RAIZ/scripts/sql/verificar-vigilancia-presupuesto.sql" >/dev/null
psql -X -q -v ON_ERROR_STOP=1 "$URL" -f "$RAIZ/supabase/migrations/20261215010000_vigilancia_entrega.sql" >/dev/null
psql -X -q -v ON_ERROR_STOP=1 "$URL" -f "$RAIZ/supabase/migrations/20261215020000_vigilancia_entrega_atomica.sql" >/dev/null
psql -X -q -v ON_ERROR_STOP=1 "$URL" -f "$RAIZ/scripts/sql/verificar-vigilancia-entrega.sql" >/dev/null
psql -X -q -v ON_ERROR_STOP=1 "$URL" -f "$RAIZ/supabase/migrations/20261215030000_vigilancia_entregas_inicio.sql" >/dev/null
psql -X -q -v ON_ERROR_STOP=1 "$URL" -f "$RAIZ/scripts/sql/verificar-vigilancia-entregas-inicio.sql" >/dev/null

# Concurrencia real: la misma corrida pedida dos veces a la vez.
corrida() { psql -X -q -At "$URL" <<SQL
set role service_role;
begin;
select public.vigilancia_iniciar_corrida('ia-concurrente', 'c-1', gen_random_uuid(), 60)->>'resultado';
select pg_sleep($1);
commit;
SQL
}
corrida 2 >"$uno" & sleep 0.5; corrida 0 >"$dos"; wait
r1=$(grep -E '^[a-z_]+$' "$uno" | head -1); r2=$(grep -E '^[a-z_]+$' "$dos" | head -1)
n=$(psql -X -q -At "$URL" -c "select lease_generacion || '/' || cardinality(corridas) from public.vigilancia_ejecuciones where fuente = 'ia-concurrente'")
psql -X -q "$URL" -c "insert into public.resultados (nombre, ok) values ('C3. Misma corrida pedida a la vez: $r1 y $r2; una sola adquisición registrada ($n)', '$r1' = 'adquirida' and '$r2' = 'ya_ejecutada' and '$n' = '1/1')" >/dev/null
: > "$uno"; : > "$dos"
# Concurrencia real: el mismo docente entrega las mismas novedades desde dos
# sesiones a la vez (conversaciones distintas). Debe quedar UN mensaje.
psql -X -q "$URL" >/dev/null <<'SQL'
delete from public.mensajes_chat where id like '%novedades-%'; delete from public.novedades_docente; delete from public.entregas_novedades;
insert into public.conversaciones_chat (id, docente_id) values ('eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee', 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa'), ('ffffffff-ffff-4fff-8fff-ffffffffffff', 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa') on conflict do nothing;
SQL
p1=$(psql -X -q -At "$URL" -c "select id from public.novedades_oficiales where estado_central = 'publicable' order by id limit 1")
entrega() { psql -X -q -At "$URL" <<SQL
begin;
select set_config('request.jwt.claim.sub', 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', true) is not null as x \gset
set local role authenticated;
select public.vigilancia_entregar_novedades(array['$p1']::uuid[], array[(select version_id from public.novedades_oficiales where id = '$p1')]::uuid[], 'Novedades $2', '{}'::jsonb)->>'resultado';
select pg_sleep($3);
commit;
SQL
}
entrega eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee novedades-sesion01 2 >"$uno" & sleep 0.5; entrega ffffffff-ffff-4fff-8fff-ffffffffffff novedades-sesion02 0 >"$dos"; wait
r1=$(grep -E '^[a-z_]+$' "$uno" | head -1); r2=$(grep -E '^[a-z_]+$' "$dos" | head -1)
n=$(psql -X -q -At "$URL" -c "select (select count(*) from public.entregas_novedades where novedades @> array['$p1']::uuid[]) || '/' || (select count(*) from public.novedades_docente where novedad_id = '$p1')")
psql -X -q "$URL" -c "insert into public.resultados (nombre, ok) values ('C4. Dos sesiones simultáneas del mismo docente: $r1 y $r2; entregas/registros = $n', '$r1' = 'entregada' and '$r2' = 'parcial' and '$n' = '1/1')" >/dev/null
: > "$uno"; : > "$dos"
psql -X -q -At "$URL" -c "select case when ok then '✓ ' else '✗ ' end || nombre from public.resultados order by n"
fallos=$(psql -X -q -At "$URL" -c "select count(*) from public.resultados where not ok")
total=$(psql -X -q -At "$URL" -c "select count(*) from public.resultados")
echo
if [ "$fallos" = "0" ]; then echo "Todas las pruebas pasaron ($total)."; else echo "$fallos prueba(s) fallaron."; exit 1; fi
