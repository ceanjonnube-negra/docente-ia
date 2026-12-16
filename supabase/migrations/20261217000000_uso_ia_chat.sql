-- Telemetría de uso de IA del Chat (E0 de la optimización de costos).
--
-- Una fila por turno (secuencia 0, tipo 'turno', con sus tiempos por etapa)
-- y una por llamada al modelo dentro del turno (clasificación, respuesta,
-- continuación o herramienta). SIN contenido: nunca prompts, respuestas,
-- nombres, imágenes ni datos de alumnos; solo ruta, canal, modelo, tokens,
-- caché, búsquedas, costo estimado (precio de lista), duración y estado.
--
-- Idempotente por (request_id, ejecucion, secuencia): un envío repetido no
-- duplica; un reintento del turno es otra ejecución (otras llamadas reales).
-- Solo service_role lee y escribe (RLS sin políticas). Retención: 90 días,
-- purgada de forma ocasional y acotada (uso_ia_chat_purgar).

begin;

create table public.uso_ia_chat (
  id bigserial primary key,
  creado_en timestamptz not null default now(),
  dia date not null default (now() at time zone 'America/Mexico_City')::date,
  request_id text not null check (length(request_id) between 1 and 100),
  ejecucion text not null check (length(ejecucion) between 1 and 100),
  secuencia smallint not null check (secuencia between 0 and 200),
  turno_id uuid,
  docente_id uuid not null,
  canal text not null check (canal in ('texto', 'voz')),
  ruta text not null check (ruta ~ '^[a-z0-9_]{1,40}$'),
  tipo text not null check (tipo in ('turno', 'clasificacion', 'respuesta', 'continuacion', 'herramienta')),
  intento smallint not null default 1 check (intento between 1 and 50),
  modelo text check (modelo is null or modelo ~ '^claude-[a-z0-9-]+$'),
  estado text not null check (estado in ('ok', 'error', 'cancelada')),
  tokens_entrada int not null default 0 check (tokens_entrada >= 0),
  tokens_salida int not null default 0 check (tokens_salida >= 0),
  tokens_cache_escritura int not null default 0 check (tokens_cache_escritura >= 0),
  tokens_cache_lectura int not null default 0 check (tokens_cache_lectura >= 0),
  busquedas int not null default 0 check (busquedas >= 0),
  costo_estimado_usd numeric(12, 6) not null default 0 check (costo_estimado_usd >= 0),
  ms int check (ms is null or ms >= 0),
  ms_primer_token int check (ms_primer_token is null or ms_primer_token >= 0),
  etapas jsonb check (etapas is null or (jsonb_typeof(etapas) = 'object' and pg_column_size(etapas) < 4096)),
  unique (request_id, ejecucion, secuencia)
);
create index uso_ia_chat_creado on public.uso_ia_chat (creado_en);
create index uso_ia_chat_dia_ruta on public.uso_ia_chat (dia, ruta, tipo);
create index uso_ia_chat_docente_dia on public.uso_ia_chat (docente_id, dia);

alter table public.uso_ia_chat enable row level security;
revoke all on table public.uso_ia_chat from public, anon, authenticated;
grant select, insert, delete on table public.uso_ia_chat to service_role;
grant usage on sequence public.uso_ia_chat_id_seq to service_role;

-- Retención: borra en lotes acotados lo anterior a p_dias (mínimo 30).
create function public.uso_ia_chat_purgar(p_dias int default 90)
returns int language plpgsql security definer set search_path = '' as $$
declare v int;
begin
  if p_dias is null or p_dias < 30 then raise exception 'parametros_invalidos'; end if;
  with borradas as (
    delete from public.uso_ia_chat
     where id in (select id from public.uso_ia_chat where creado_en < now() - make_interval(days => p_dias) order by id limit 5000)
    returning 1)
  select count(*) into v from borradas;
  return v;
end;
$$;
revoke all on function public.uso_ia_chat_purgar(int) from public, anon, authenticated;
grant execute on function public.uso_ia_chat_purgar(int) to service_role;

commit;
