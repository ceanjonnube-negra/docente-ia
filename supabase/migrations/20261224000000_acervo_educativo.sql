-- Acervo educativo (F1): evidencia verificada para el Chat IA, separada de la
-- vigilancia normativa y de las novedades.
--
--   acervo_documentos   registro del acervo: un documento por identidad, con
--                       su autoridad (curricular | factual), institución,
--                       edición, ciclo, nivel, grados, fases, URL oficial,
--                       huella del texto y estado de verificación. Los
--                       documentos curriculares de la SEP ya registrados como
--                       referencia se vinculan (referencia_id), sin copiarlos.
--   fragmentos_acervo   fragmentos con página y enlace directo, indexados con
--                       búsqueda de texto completo en español (sin acentos).
--   buscar_acervo()     recuperación por términos con separación curricular
--                       estricta (un fragmento curricular solo de su fase).
--
-- Solo el servidor (service_role) lee y escribe; ningún documento del acervo
-- genera novedades ni notificaciones (no participa en la vigilancia). Los
-- originales no se almacenan: solo fragmentos y huella (sha256 del texto).

begin;

create table public.acervo_documentos (
  id uuid primary key default gen_random_uuid(),
  identidad text not null unique check (identidad ~ '^(edu|ref):[a-z0-9:._-]{3,120}$'),
  autoridad text not null check (autoridad in ('curricular', 'factual')),
  institucion text not null check (length(institucion) between 2 and 200),
  titulo text not null check (length(titulo) between 3 and 400),
  url text not null check (url ~ '^https://'),
  idioma text not null default 'es' check (idioma in ('es')),
  niveles text[] not null default '{}' check (niveles <@ array['preescolar', 'primaria', 'secundaria']::text[]),
  grados smallint[] not null default '{}' check (grados <@ array[1, 2, 3, 4, 5, 6]::smallint[]),
  fases smallint[] not null default '{}' check (fases <@ array[2, 3, 4, 5, 6]::smallint[]),
  areas text[] not null default '{}',
  edicion text check (edicion is null or length(edicion) <= 200),
  ciclo text check (ciclo is null or ciclo ~ '^20[0-9]{2}-20[0-9]{2}$'),
  -- Condición de uso verificada: el texto se indexa para recuperar extractos
  -- breves que siempre se presentan con su enlace oficial.
  reutilizacion text not null check (reutilizacion in ('extractos_con_enlace')),
  referencia_id uuid references public.documentos_oficiales(id),
  huella text check (huella is null or huella ~ '^[0-9a-f]{64}$'),
  bytes integer check (bytes is null or bytes > 0),
  paginas integer check (paginas is null or paginas > 0),
  fragmentos integer not null default 0 check (fragmentos >= 0),
  estado text not null check (estado in ('indexado', 'rechazado')),
  motivo text check (motivo is null or length(motivo) <= 300),
  verificado_en timestamptz not null default now(),
  check (estado <> 'indexado' or huella is not null),
  check (autoridad <> 'curricular' or referencia_id is not null)
);

create table public.fragmentos_acervo (
  id bigint generated always as identity primary key,
  documento_id uuid not null references public.acervo_documentos(id) on delete cascade,
  orden integer not null check (orden >= 0),
  pagina integer check (pagina is null or pagina > 0),
  encabezado text not null check (length(encabezado) between 1 and 300),
  texto text not null check (length(texto) between 20 and 4000),
  url text not null check (url ~ '^https://'),
  autoridad text not null check (autoridad in ('curricular', 'factual')),
  fases smallint[] not null default '{}',
  grados smallint[] not null default '{}',
  tsv tsvector generated always as (
    setweight(to_tsvector('spanish'::regconfig, translate(lower(encabezado), 'áéíóúüàèìòù', 'aeiouuaeiou')), 'A')
    || setweight(to_tsvector('spanish'::regconfig, translate(lower(texto), 'áéíóúüàèìòù', 'aeiouuaeiou')), 'B')
  ) stored,
  -- Palabras exactas (sin lematizar), solo para ordenar: evita que raíces
  -- comunes («plan»/«planas», «iguala»/«iguales») igualen a la palabra pedida.
  tsv_exacto tsvector generated always as (
    to_tsvector('simple'::regconfig, translate(lower(encabezado || ' ' || texto), 'áéíóúüàèìòù', 'aeiouuaeiou'))
  ) stored,
  unique (documento_id, orden)
);

create index fragmentos_acervo_tsv on public.fragmentos_acervo using gin (tsv);
create index fragmentos_acervo_documento on public.fragmentos_acervo (documento_id);

alter table public.acervo_documentos enable row level security;
alter table public.fragmentos_acervo enable row level security;
revoke all on public.acervo_documentos, public.fragmentos_acervo from anon, authenticated;

-- Recuperación por términos, determinista: candidatos por OR en el índice
-- (raíces en español); orden por cobertura de palabras exactas y de raíces
-- ponderada por rareza (idf: un término poco frecuente pesa más), frases (términos consecutivos de la consulta, p. ej. «plan ↔ iguala»),
-- densidad (ts_rank_cd normalizado por longitud) y una preferencia leve por
-- la fase pedida. Curricular: solo la fase pedida. Máximo 20 fragmentos.
create function public.buscar_acervo(p_terminos text[], p_fase smallint default null, p_autoridad text default null, p_limite integer default 6)
returns table (fragmento_id bigint, identidad text, titulo text, institucion text, autoridad text, ciclo text, pagina integer, encabezado text, texto text, url text, niveles text[], grados smallint[], fases smallint[], puntaje real)
language sql stable set search_path = '' as $$
  with crudos as (
    select n, regexp_replace(translate(lower(x), 'áéíóúüàèìòù', 'aeiouuaeiou'), '[^a-zñ0-9]', '', 'g') as t
    from unnest(coalesce(p_terminos, '{}'::text[])) with ordinality as u(x, n)
  ), terminos as (
    select n, t, to_tsquery('spanish'::regconfig, t) as q, to_tsquery('simple'::regconfig, t) as qe
    from crudos where length(t) >= 3 and numnode(to_tsquery('spanish'::regconfig, t)) > 0
  ), total as (
    select greatest((select reltuples from pg_class where oid = 'public.fragmentos_acervo'::regclass), 1)::float8 as n
  ), pesos as (
    select t.n, t.qe, t.q, ln(1 + (select n from total) / (1 + (select count(*) from public.fragmentos_acervo f where f.tsv @@ t.q))) as w
    from terminos t
  ), frases as (
    select to_tsquery('spanish'::regconfig, a.t || ' <-> ' || b.t) as q, to_tsquery('simple'::regconfig, a.t || ' <-> ' || b.t) as qe
    from terminos a join terminos b on b.n = a.n + 1
  ), consulta as (
    select string_agg(t, ' | ')::text as texto, (select count(*) from terminos) as total from terminos
  ), candidatos as (
    select f.*, to_tsquery('spanish'::regconfig, c.texto) as q
    from consulta c join public.fragmentos_acervo f on f.tsv @@ to_tsquery('spanish'::regconfig, c.texto)
    where c.texto is not null
      and (p_autoridad is null or f.autoridad = p_autoridad)
      and (f.autoridad <> 'curricular' or p_fase is null or p_fase = any(f.fases))
  )
  select k.id, d.identidad, d.titulo, d.institucion, k.autoridad, d.ciclo, k.pagina, k.encabezado, k.texto, k.url, d.niveles, d.grados, k.fases,
    ((select coalesce(sum(p.w), 0) from pesos p where k.tsv_exacto @@ p.qe)
      + 0.5 * (select coalesce(sum(p.w), 0) from pesos p where k.tsv @@ p.q)
      + 2.0 * (select count(*) from frases fr where k.tsv_exacto @@ fr.qe)
      + 0.5 * (select count(*) from frases fr where k.tsv @@ fr.q)
      + ts_rank_cd(k.tsv, k.q, 1)
      + case when p_fase is not null and p_fase = any(k.fases) then 0.3 else 0 end)::real as puntaje
  from candidatos k
  join public.acervo_documentos d on d.id = k.documento_id and d.estado = 'indexado'
  order by puntaje desc, k.id
  limit least(greatest(coalesce(p_limite, 6), 1), 20)
$$;

revoke all on function public.buscar_acervo(text[], smallint, text, integer) from public, anon, authenticated;
grant execute on function public.buscar_acervo(text[], smallint, text, integer) to service_role;

commit;
