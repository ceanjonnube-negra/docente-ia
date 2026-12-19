#!/usr/bin/env bash
# Pruebas de la migración 20261222000000 (presentaciones del MPI: escritura
# solo por completar_turno_chat y protección de mensajes_chat) en un
# PostgreSQL LOCAL: base de datos temporal, base mínima, migraciones de
# turnos y pruebas por rol. Nunca toca E2E ni Production.
#   TURNOS_PG="postgresql://postgres@127.0.0.1:54329" scripts/verificar-presentaciones-sql.sh
set -euo pipefail
SERVIDOR="${TURNOS_PG:-postgresql://postgres@127.0.0.1:54329}"
case "$SERVIDOR" in
  postgresql://*@127.0.0.1:*|postgresql://*@localhost:*) ;;
  *) echo "DETENIDO: solo se permite un PostgreSQL local (127.0.0.1/localhost)"; exit 1 ;;
esac
RAIZ="$(cd "$(dirname "$0")/.." && pwd)"
BASE="presentaciones_prueba_$$"
URL="$SERVIDOR/$BASE"
psql -X -q "$SERVIDOR/postgres" -c "create database $BASE" >/dev/null
trap 'psql -X -q "$SERVIDOR/postgres" -c "drop database if exists $BASE with (force)" >/dev/null' EXIT
psql -X -q -v ON_ERROR_STOP=1 "$URL" -f "$RAIZ/scripts/sql/base-supabase-turnos.sql" >/dev/null
for m in 20261129000000_turnos_chat_duraderos 20261130000000_turnos_chat_tarjetas 20261211000000_turnos_chat_vinculos_documentales 20261222000000_presentaciones_mensaje 20261223000000_presentaciones_emitidas; do
  psql -X -q -v ON_ERROR_STOP=1 "$URL" -f "$RAIZ/supabase/migrations/$m.sql" >/dev/null 2>&1
done
# Idempotente: aplicarla otra vez no falla ni duplica el trigger.
psql -X -q -v ON_ERROR_STOP=1 "$URL" -f "$RAIZ/supabase/migrations/20261223000000_presentaciones_emitidas.sql" >/dev/null 2>&1
psql -X -q -v ON_ERROR_STOP=1 "$URL" -f "$RAIZ/scripts/sql/verificar-presentaciones-persistencia.sql" >/dev/null
psql -X -q -At "$URL" -c "select case when ok then '✓ ' else '✗ ' end || nombre from public.resultados order by n"
fallos=$(psql -X -q -At "$URL" -c "select count(*) from public.resultados where not ok")
total=$(psql -X -q -At "$URL" -c "select count(*) from public.resultados")
echo
if [ "$fallos" = "0" ]; then echo "Todas las pruebas pasaron ($total)."; else echo "$fallos prueba(s) fallaron."; exit 1; fi
