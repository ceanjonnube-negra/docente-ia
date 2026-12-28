#!/usr/bin/env bash
# Pruebas de las migraciones 20261226000000 (residuales del material guardados
# por el servidor), 20261227000000 (tipos V4) y 20261228000000 (distractor_condicionado) y 20261229000000 (calidad de la entrega) y 20261230000000 (recurso_ausente) en un PostgreSQL LOCAL: base temporal, base mínima tipo Supabase,
# cadena de migraciones de turnos y la nueva; se elimina al terminar.
# Nunca toca E2E ni Production: exige un servidor en 127.0.0.1/localhost.
#   TURNOS_PG="postgresql://postgres@127.0.0.1:54329" scripts/verificar-turnos-chat-residuales-sql.sh
set -euo pipefail
SERVIDOR="${TURNOS_PG:-postgresql://postgres@127.0.0.1:54329}"
case "$SERVIDOR" in
  postgresql://*@127.0.0.1:*|postgresql://*@localhost:*) ;;
  *) echo "DETENIDO: solo se permite un PostgreSQL local (127.0.0.1/localhost)"; exit 1 ;;
esac
RAIZ="$(cd "$(dirname "$0")/.." && pwd)"
BASE="residuales_prueba_$$"
URL="$SERVIDOR/$BASE"
psql -X -q "$SERVIDOR/postgres" -c "create database $BASE" >/dev/null
trap 'psql -X -q "$SERVIDOR/postgres" -c "drop database if exists $BASE with (force)" >/dev/null' EXIT
psql -X -q -v ON_ERROR_STOP=1 "$URL" -f "$RAIZ/scripts/sql/base-supabase-turnos.sql" >/dev/null
for m in 20261129000000_turnos_chat_duraderos 20261130000000_turnos_chat_tarjetas 20261201000000_turnos_chat_realtime 20261211000000_turnos_chat_vinculos_documentales 20261222000000_presentaciones_mensaje 20261223000000_presentaciones_emitidas 20261225000000_turnos_chat_fuentes 20261226000000_turnos_chat_residuales 20261227000000_residuales_v4 20261228000000_residuales_distractor_condicionado 20261229000000_turnos_chat_calidad 20261230000000_residuales_recurso_ausente; do
  psql -X -q -v ON_ERROR_STOP=1 "$URL" -f "$RAIZ/supabase/migrations/$m.sql" >/dev/null
done
# Idempotente: aplicarla otra vez no falla.
psql -X -q -v ON_ERROR_STOP=1 "$URL" -f "$RAIZ/supabase/migrations/20261228000000_residuales_distractor_condicionado.sql" >/dev/null
psql -X -q -v ON_ERROR_STOP=1 "$URL" -f "$RAIZ/supabase/migrations/20261229000000_turnos_chat_calidad.sql" >/dev/null
psql -X -q -v ON_ERROR_STOP=1 "$URL" -f "$RAIZ/supabase/migrations/20261230000000_residuales_recurso_ausente.sql" >/dev/null
psql -X -q -v ON_ERROR_STOP=1 "$URL" -f "$RAIZ/scripts/sql/verificar-turnos-chat-residuales.sql"
