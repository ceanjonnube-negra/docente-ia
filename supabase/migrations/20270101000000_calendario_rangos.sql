-- ============================================================
-- Migración: calendario escolar canónico por RANGOS, con ámbito y procedencia.
--
-- Hasta ahora cada evento tenía una sola fecha: unas vacaciones solo podían
-- registrarse como días sueltos (inicio y regreso) y no había forma de
-- distinguir a quién se dirigen, a qué nivel o entidad aplican, de qué ciclo
-- son ni de qué documento oficial provienen. El cálculo canónico de días
-- efectivos (lib/calendario/calendarioCanonico.ts) lo necesita como DATO,
-- nunca deducido del título.
--
-- Columnas nuevas (todas opcionales o con valor por omisión; aditiva):
--   fecha_fin        fin INCLUSIVO del evento; null = un solo día (fecha).
--   audiencia        a quién se dirige: 'todos' | 'alumnos' | 'personal'.
--                    Distinta del EFECTO, que se deriva del tipo existente
--                    (vacaciones, festivo, suspension_labores, cte…).
--   nivel_educativo  null = toda la educación básica; si no, el mismo valor
--                    de grupos.nivel_educativo.
--   entidad          ámbito territorial: null = nacional; si no, la entidad
--                    federativa (como instituciones.estado).
--   ciclo            ciclo escolar 'AAAA-AAAA' al que pertenece el evento.
--   procedencia      solo eventos oficiales compartidos (es_sep y sin
--                    user_id): { tipo: 'oficial', documento, url[, titulo] }
--                    o { tipo: 'prueba_e2e', descripcion } para datos
--                    sintéticos de pruebas, que el código nunca acepta en
--                    Production ni presenta como oficiales.
--
-- La COBERTURA de un ciclo se declara con un evento de tipo 'ciclo_escolar'
-- (rango completo del ciclo) de la misma procedencia: la existencia de otros
-- eventos sueltos nunca demuestra que el calendario esté completo.
--
-- Seguridad: RLS y políticas sin cambios (los docentes siguen sin poder crear
-- ni editar eventos oficiales: su INSERT/UPDATE exige es_sep = false, y la
-- restricción de procedencia la reserva a eventos oficiales compartidos).
-- Compatible con f40b152: el código publicado no lee estas columnas y los
-- valores por omisión conservan su comportamiento. Ningún dato existente se
-- modifica.
--
-- Rollback:
--   alter table public.calendario_eventos
--     drop constraint if exists calendario_eventos_rango_valido,
--     drop constraint if exists calendario_eventos_audiencia_valida,
--     drop constraint if exists calendario_eventos_nivel_valido,
--     drop constraint if exists calendario_eventos_entidad_valida,
--     drop constraint if exists calendario_eventos_ciclo_valido,
--     drop constraint if exists calendario_eventos_procedencia_valida,
--     drop column if exists fecha_fin, drop column if exists audiencia,
--     drop column if exists nivel_educativo, drop column if exists entidad,
--     drop column if exists ciclo, drop column if exists procedencia;
--   drop index if exists public.calendario_eventos_oficiales_rango;
--   drop function if exists public.procedencia_calendario_valida(jsonb);
-- Alcance autorizado: E2E. NO Production todavía.
-- ============================================================

begin;

do $$
begin
  if to_regclass('public.calendario_eventos') is null then
    raise exception 'PRECONDICION_FALLIDA: falta public.calendario_eventos.';
  end if;
end;
$$;

alter table public.calendario_eventos
  add column if not exists fecha_fin date null,
  add column if not exists audiencia text not null default 'todos',
  add column if not exists nivel_educativo text null,
  add column if not exists entidad text null,
  add column if not exists ciclo text null,
  add column if not exists procedencia jsonb null;

alter table public.calendario_eventos drop constraint if exists calendario_eventos_rango_valido;
alter table public.calendario_eventos add constraint calendario_eventos_rango_valido
  check (fecha_fin is null or fecha_fin >= fecha);

alter table public.calendario_eventos drop constraint if exists calendario_eventos_audiencia_valida;
alter table public.calendario_eventos add constraint calendario_eventos_audiencia_valida
  check (audiencia in ('todos', 'alumnos', 'personal'));

alter table public.calendario_eventos drop constraint if exists calendario_eventos_nivel_valido;
alter table public.calendario_eventos add constraint calendario_eventos_nivel_valido
  check (nivel_educativo is null or nivel_educativo in ('preescolar', 'primaria', 'secundaria'));

alter table public.calendario_eventos drop constraint if exists calendario_eventos_entidad_valida;
alter table public.calendario_eventos add constraint calendario_eventos_entidad_valida
  check (entidad is null or length(btrim(entidad)) between 2 and 80);

alter table public.calendario_eventos drop constraint if exists calendario_eventos_ciclo_valido;
alter table public.calendario_eventos add constraint calendario_eventos_ciclo_valido
  check (ciclo is null or (ciclo ~ '^[0-9]{4}-[0-9]{4}$' and right(ciclo, 4)::int = left(ciclo, 4)::int + 1));

-- Procedencia: forma cerrada (una restricción CHECK no admite subconsultas,
-- así que la forma la valida una función inmutable, como los demás validadores).
create or replace function public.procedencia_calendario_valida(p jsonb)
returns boolean
language sql
immutable
set search_path = ''
as $$
  select coalesce(
    jsonb_typeof(p) = 'object'
    and length(p::text) <= 2000
    and (
      (p->>'tipo' = 'oficial'
        and not exists (select 1 from jsonb_object_keys(p) k where k not in ('tipo', 'documento', 'url', 'titulo'))
        and coalesce(p->>'documento', '') <> ''
        and coalesce(p->>'url', '') ~ '^https://')
      or (p->>'tipo' = 'prueba_e2e'
        and not exists (select 1 from jsonb_object_keys(p) k where k not in ('tipo', 'descripcion'))
        and coalesce(p->>'descripcion', '') <> '')
    ),
    false);
$$;
revoke all on function public.procedencia_calendario_valida(jsonb) from public, anon;
grant execute on function public.procedencia_calendario_valida(jsonb) to authenticated, service_role;

-- Solo eventos oficiales compartidos llevan procedencia.
alter table public.calendario_eventos drop constraint if exists calendario_eventos_procedencia_valida;
alter table public.calendario_eventos add constraint calendario_eventos_procedencia_valida
  check (procedencia is null or (es_sep and user_id is null and public.procedencia_calendario_valida(procedencia)));

create index if not exists calendario_eventos_oficiales_rango
  on public.calendario_eventos (fecha, fecha_fin) where es_sep;

commit;
