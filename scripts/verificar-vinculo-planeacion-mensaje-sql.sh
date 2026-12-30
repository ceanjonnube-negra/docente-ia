#!/usr/bin/env bash
# Pruebas de la migración 20261231000007 (identidad de planeación del documento
# del Chat) en un PostgreSQL LOCAL: base temporal con la cadena de migraciones
# de turnos hasta 20261231000007; se elimina al terminar. Además, la suite de
# 20261231000005 sobre la cadena con 0007 (sin regresiones del contrato).
# Nunca toca E2E ni Production: exige un servidor en 127.0.0.1/localhost.
#   TURNOS_PG="postgresql://postgres@127.0.0.1:54329" scripts/verificar-vinculo-planeacion-mensaje-sql.sh
set -euo pipefail
SERVIDOR="${TURNOS_PG:-postgresql://postgres@127.0.0.1:54329}"
case "$SERVIDOR" in
  postgresql://*@127.0.0.1:*|postgresql://*@localhost:*) ;;
  *) echo "DETENIDO: solo se permite un PostgreSQL local (127.0.0.1/localhost)"; exit 1 ;;
esac
RAIZ="$(cd "$(dirname "$0")/.." && pwd)"
CADENA="20261129000000_turnos_chat_duraderos 20261130000000_turnos_chat_tarjetas 20261201000000_turnos_chat_realtime 20261211000000_turnos_chat_vinculos_documentales 20261222000000_presentaciones_mensaje 20261223000000_presentaciones_emitidas 20261225000000_turnos_chat_fuentes 20261226000000_turnos_chat_residuales 20261227000000_residuales_v4 20261228000000_residuales_distractor_condicionado 20261229000000_turnos_chat_calidad 20261230000000_residuales_recurso_ausente 20261231000000_turnos_chat_comentario 20261231000001_turnos_chat_restauracion 20261231000002_turnos_chat_aclaracion_documento 20261231000003_residuales_ambito 20261231000004_aclaracion_operacion_pendiente 20261231000005_identidad_academica_documento 20261231000007_vinculo_planeacion_mensaje"
BASES=()
trap 'for b in "${BASES[@]}"; do psql -X -q "$SERVIDOR/postgres" -c "drop database if exists $b with (force)" >/dev/null; done' EXIT
correr() {
  local base="vinculo_planeacion_$1_$$"
  BASES+=("$base")
  psql -X -q "$SERVIDOR/postgres" -c "create database $base" >/dev/null
  psql -X -q -v ON_ERROR_STOP=1 "$SERVIDOR/$base" -f "$RAIZ/scripts/sql/base-supabase-turnos.sql" >/dev/null
  # planeacion_versiones mínima (la referencia completar_turno_chat desde 0007).
  psql -X -q -v ON_ERROR_STOP=1 "$SERVIDOR/$base" -c "create table public.planeacion_versiones (id uuid primary key, planeacion_id uuid not null references public.planeaciones(id), docente_id uuid not null, grupo_id uuid not null, numero integer not null, contenido text)" >/dev/null
  for m in $CADENA; do psql -X -q -v ON_ERROR_STOP=1 "$SERVIDOR/$base" -f "$RAIZ/supabase/migrations/$m.sql" >/dev/null; done
  # Idempotente: aplicarla otra vez no falla.
  psql -X -q -v ON_ERROR_STOP=1 "$SERVIDOR/$base" -f "$RAIZ/supabase/migrations/20261231000007_vinculo_planeacion_mensaje.sql" >/dev/null
  psql -X -q -v ON_ERROR_STOP=1 "$SERVIDOR/$base" -f "$RAIZ/scripts/sql/$2"
}
echo "### 0007"
correr nuevo verificar-vinculo-planeacion-mensaje.sql
echo "### 0005 sobre la cadena con 0007 (regresión)"
correr regresion verificar-identidad-academica.sql
