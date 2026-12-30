#!/usr/bin/env bash
# Pruebas de la migración 20261231000005 (identidad académica del documento) en
# un PostgreSQL LOCAL: base temporal con la cadena de migraciones de turnos
# hasta 20261231000004 y la nueva; se elimina al terminar.
# Nunca toca E2E ni Production: exige un servidor en 127.0.0.1/localhost.
#   TURNOS_PG="postgresql://postgres@127.0.0.1:54329" scripts/verificar-identidad-academica-sql.sh
set -euo pipefail
SERVIDOR="${TURNOS_PG:-postgresql://postgres@127.0.0.1:54329}"
case "$SERVIDOR" in
  postgresql://*@127.0.0.1:*|postgresql://*@localhost:*) ;;
  *) echo "DETENIDO: solo se permite un PostgreSQL local (127.0.0.1/localhost)"; exit 1 ;;
esac
RAIZ="$(cd "$(dirname "$0")/.." && pwd)"
BASE="identidad_academica_prueba_$$"
URL="$SERVIDOR/$BASE"
psql -X -q "$SERVIDOR/postgres" -c "create database $BASE" >/dev/null
trap 'psql -X -q "$SERVIDOR/postgres" -c "drop database if exists $BASE with (force)" >/dev/null' EXIT
psql -X -q -v ON_ERROR_STOP=1 "$URL" -f "$RAIZ/scripts/sql/base-supabase-turnos.sql" >/dev/null
for m in 20261129000000_turnos_chat_duraderos 20261130000000_turnos_chat_tarjetas 20261201000000_turnos_chat_realtime 20261211000000_turnos_chat_vinculos_documentales 20261222000000_presentaciones_mensaje 20261223000000_presentaciones_emitidas 20261225000000_turnos_chat_fuentes 20261226000000_turnos_chat_residuales 20261227000000_residuales_v4 20261228000000_residuales_distractor_condicionado 20261229000000_turnos_chat_calidad 20261230000000_residuales_recurso_ausente 20261231000000_turnos_chat_comentario 20261231000001_turnos_chat_restauracion 20261231000002_turnos_chat_aclaracion_documento 20261231000003_residuales_ambito 20261231000004_aclaracion_operacion_pendiente 20261231000005_identidad_academica_documento; do
  psql -X -q -v ON_ERROR_STOP=1 "$URL" -f "$RAIZ/supabase/migrations/$m.sql" >/dev/null
done
# Idempotente: aplicarla otra vez no falla.
psql -X -q -v ON_ERROR_STOP=1 "$URL" -f "$RAIZ/supabase/migrations/20261231000005_identidad_academica_documento.sql" >/dev/null
psql -X -q -v ON_ERROR_STOP=1 "$URL" -f "$RAIZ/scripts/sql/verificar-identidad-academica.sql"
