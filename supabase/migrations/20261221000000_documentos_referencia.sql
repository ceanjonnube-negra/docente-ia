-- Documentos oficiales de REFERENCIA (planes, programas, acuerdos, leyes y
-- calendarios vigentes) en la misma memoria documental de la vigilancia:
-- documentos_oficiales, versiones_documento y el texto canónico existente.
--
--   clase       'novedad' (lo que detecta la vigilancia, como siempre) o
--               'referencia' (catálogo permanente). Un documento de referencia
--               nunca genera una novedad: su carga no produce notificaciones
--               ni entregas proactivas.
--   nombres     nombres oficiales precisos con que se le reconoce en un texto
--               (acuerdo, título oficial, siglas inequívocas).
--   fases       fases de aprendizaje aplicables (1 a 6); vacío = todas.
--   sucesor_id  documento que lo sustituye o abroga, solo con evidencia
--               oficial confirmada (evidencia_vigencia).
-- La identidad y la vigencia las verifica la carga del catálogo (contenido
-- recuperado, no solo HTTP 200); entidad_fuente admite las 32 entidades.

begin;

alter table public.documentos_oficiales
  add column clase text not null default 'novedad' check (clase in ('novedad', 'referencia')),
  add column nombres text[] not null default '{}' check (cardinality(nombres) <= 20),
  add column fases smallint[] not null default '{}' check (fases <@ array[1, 2, 3, 4, 5, 6]::smallint[]),
  add column sucesor_id uuid references public.documentos_oficiales(id),
  add constraint documentos_oficiales_sucesor_distinto check (sucesor_id is null or sucesor_id <> id);

create index documentos_oficiales_referencia on public.documentos_oficiales (clase) where clase = 'referencia';

create function public.novedad_no_de_referencia()
returns trigger language plpgsql set search_path = '' as $$
begin
  if exists (select 1 from public.documentos_oficiales d where d.id = new.documento_id and d.clase = 'referencia') then
    raise exception 'documento_de_referencia_sin_novedades';
  end if;
  return new;
end;
$$;

create trigger novedades_oficiales_no_de_referencia
  before insert on public.novedades_oficiales
  for each row execute function public.novedad_no_de_referencia();

commit;
