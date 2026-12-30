#!/usr/bin/env bash
# Pruebas de la migración 20261231000006 (procedencia sellada de cada versión)
# en un PostgreSQL LOCAL: base temporal con los validadores de fuentes y
# calidad (cadena de turnos), planeacion_versiones con su inmutabilidad real
# (base-archivos-version.sql) y la migración; pruebas por rol y concurrencia
# real con dos sesiones. Nunca toca E2E ni Production.
#   TURNOS_PG="postgresql://postgres@127.0.0.1:54329" scripts/verificar-procedencia-version-sql.sh
set -euo pipefail
SERVIDOR="${TURNOS_PG:-postgresql://postgres@127.0.0.1:54329}"
case "$SERVIDOR" in
  postgresql://*@127.0.0.1:*|postgresql://*@localhost:*) ;;
  *) echo "DETENIDO: solo se permite un PostgreSQL local (127.0.0.1/localhost)"; exit 1 ;;
esac
RAIZ="$(cd "$(dirname "$0")/.." && pwd)"
BASE="procedencia_version_prueba_$$"
URL="$SERVIDOR/$BASE"
psql -X -q "$SERVIDOR/postgres" -c "create database $BASE" >/dev/null
trap 'psql -X -q "$SERVIDOR/postgres" -c "drop database if exists $BASE with (force)" >/dev/null' EXIT
psql -X -q -v ON_ERROR_STOP=1 "$URL" -f "$RAIZ/scripts/sql/base-supabase-turnos.sql" >/dev/null
for m in 20261129000000_turnos_chat_duraderos 20261130000000_turnos_chat_tarjetas 20261201000000_turnos_chat_realtime 20261211000000_turnos_chat_vinculos_documentales 20261222000000_presentaciones_mensaje 20261223000000_presentaciones_emitidas 20261225000000_turnos_chat_fuentes 20261226000000_turnos_chat_residuales 20261227000000_residuales_v4 20261228000000_residuales_distractor_condicionado 20261229000000_turnos_chat_calidad; do
  psql -X -q -v ON_ERROR_STOP=1 "$URL" -f "$RAIZ/supabase/migrations/$m.sql" >/dev/null
done
psql -X -q -v ON_ERROR_STOP=1 "$URL" -f "$RAIZ/scripts/sql/base-archivos-version.sql" >/dev/null
MIGRACION="$RAIZ/supabase/migrations/20261231000006_procedencia_version.sql"
psql -X -q -v ON_ERROR_STOP=1 "$URL" -f "$MIGRACION" >/dev/null
psql -X -q -v ON_ERROR_STOP=1 "$URL" -f "$RAIZ/scripts/sql/verificar-procedencia-version.sql" >/dev/null

# Idempotencia: reaplicarla no falla y conserva lo sellado.
psql -X -q -v ON_ERROR_STOP=1 "$URL" -f "$MIGRACION" >/dev/null
psql -X -q "$URL" -c "insert into public.resultados (nombre, ok) values ('5a. Tras reaplicar la migración la v1 sigue sellada y la RPC solo para service_role', (select procedencia is not null and procedencia_huella = public.huella(contenido) from public.planeacion_versiones where id = 'e1000000-0000-4000-8000-000000000001') and not has_function_privilege('authenticated', 'public.sellar_procedencia_version(uuid, uuid, text, jsonb)', 'execute'))" >/dev/null

# Concurrencia real: dos sellados de la misma versión a la vez con
# procedencias distintas; el segundo espera el bloqueo y no sustituye.
A=aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa
V=e2000000-0000-4000-8000-000000000002
P='{"fuentes": [{"tipo": "acervo", "titulo": "Libro", "anclas": ["1:abc"]}], "calidad": null}'
Q='{"fuentes": [{"tipo": "oficial_externa", "titulo": "Otra", "anclas": []}], "calidad": null}'
sesion() { psql -X -q -At "$URL" <<SQL
set role service_role;
begin;
select public.sellar('$A', '$V', public.huella(E'Planeación v2\nSesión 1: el Sol'), '$1'::jsonb);
select pg_sleep($2);
commit;
SQL
}
uno=$(mktemp); dos=$(mktemp); tres=$(mktemp)
sesion "$P" 2 >"$uno" & sleep 0.5; sesion "$Q" 0 >"$dos"; wait
sesion "$P" 0 >"$tres"
r1=$(grep -E '^[a-z_]+$' "$uno" | head -1); r2=$(grep -E '^[a-z_]+$' "$dos" | head -1); r3=$(grep -E '^[a-z_]+$' "$tres" | head -1)
psql -X -q "$URL" -c "insert into public.resultados (nombre, ok) values ('6a. Concurrencia real: uno sella ($r1), el simultáneo distinto espera y es rechazado ($r2), el reintento idéntico se reconoce ($r3)', '$r1' = 'sellada' and '$r2' = 'sellada_distinta' and '$r3' = 'ya_sellada' and (select procedencia = '$P'::jsonb from public.planeacion_versiones where id = '$V'))" >/dev/null
: > "$uno"; : > "$dos"; : > "$tres"
psql -X -q -At "$URL" -c "select case when ok then '✓ ' else '✗ ' end || nombre from public.resultados order by n"
fallos=$(psql -X -q -At "$URL" -c "select count(*) from public.resultados where not ok")
total=$(psql -X -q -At "$URL" -c "select count(*) from public.resultados")
echo
if [ "$fallos" = "0" ]; then echo "Todas las pruebas pasaron ($total)."; else echo "$fallos prueba(s) fallaron."; exit 1; fi
