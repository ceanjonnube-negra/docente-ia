-- Vigilancia oficial, etapa 3B-2: la entrega vive en la pantalla inicial.
--
-- Fuente de verdad ÚNICA de cada entrega: entregas_novedades guarda el
-- snapshot exacto del mensaje entregado (texto y contenido), su identidad,
-- las novedades y las versiones de las publicaciones. El Chat lo muestra en
-- su pantalla inicial sin crear conversaciones y sin reconstruirlo desde
-- datos mutables. novedades_docente sigue siendo el registro por novedad que
-- impide entregarla dos veces (mensaje_id = identidad de la entrega).
--
-- Estados de la entrega:
--   entregada → vista (2 s visible; NO la oculta)
--   → incorporada (el docente inició una conversación desde la pantalla
--     inicial: el mensaje pasa a esa conversación, una sola vez)
--   → descartada (definitivo) | sustituida (una entrega nueva reemplaza a la
--     que ya fue vista; las no vistas siguen presentes).
-- Las acciones se vinculan a la identidad exacta de la entrega.
-- La ventana de presentación (7 días) es solo de lectura: no borra nada.

begin;

create table public.entregas_novedades (
  id text primary key check (id ~ '^novedades-[a-z0-9]{6,40}$'),
  docente_id uuid not null references public.perfiles_docentes(id) on delete cascade,
  novedades uuid[] not null check (cardinality(novedades) between 1 and 50),
  versiones uuid[] not null check (cardinality(versiones) = cardinality(novedades)),
  texto text not null check (length(texto) between 1 and 20000),
  contenido jsonb not null default '{}'::jsonb check (jsonb_typeof(contenido) = 'object'),
  estado text not null default 'entregada' check (estado in ('entregada', 'vista', 'incorporada', 'descartada', 'sustituida')),
  creada_en timestamptz not null default now(),
  vista_en timestamptz,
  incorporada_en timestamptz,
  descartada_en timestamptz,
  conversacion_id uuid
);
create index entregas_novedades_activas on public.entregas_novedades (docente_id, estado, creada_en desc);
alter table public.entregas_novedades enable row level security;
revoke all on public.entregas_novedades from anon, authenticated;
grant select on public.entregas_novedades to authenticated;
create policy entregas_novedades_propias on public.entregas_novedades for select to authenticated using (docente_id = auth.uid());

-- La entrega ya no escribe en mensajes_chat: el mensaje entra al historial
-- cuando el docente inicia una conversación con él (vigilancia_incorporar).
drop function public.vigilancia_entregar_novedades(uuid[], jsonb);
drop function public.vigilancia_marcar_novedades(uuid[], text);

create function public.vigilancia_entregar_novedades(p_novedades uuid[], p_versiones uuid[], p_texto text, p_contenido jsonb)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  v_docente uuid := auth.uid();
  v_id text;
  v_previas uuid[];
  v_fila public.entregas_novedades;
begin
  if v_docente is null then raise exception 'no_autenticado'; end if;
  if coalesce(cardinality(p_novedades), 0) not between 1 and 50 or cardinality(p_versiones) is distinct from cardinality(p_novedades)
     or coalesce(length(p_texto), 0) not between 1 and 20000 or jsonb_typeof(coalesce(p_contenido, '{}'::jsonb)) <> 'object' then
    raise exception 'parametros_invalidos';
  end if;
  -- Cada novedad, publicable y en la versión exacta que se presenta.
  if (select count(*) from unnest(p_novedades, p_versiones) as x(novedad, version)
        join public.novedades_oficiales n on n.id = x.novedad and n.version_id = x.version and n.estado_central = 'publicable') <> cardinality(p_novedades) then
    return jsonb_build_object('resultado', 'no_publicables');
  end if;
  select coalesce(array_agg(novedad_id), '{}') into v_previas from public.novedades_docente where docente_id = v_docente and novedad_id = any(p_novedades);
  if cardinality(v_previas) > 0 then return jsonb_build_object('resultado', 'parcial', 'ya_entregadas', to_jsonb(v_previas)); end if;
  v_id := 'novedades-' || substr(md5(v_docente::text || array_to_string(p_novedades, ',') || clock_timestamp()::text), 1, 16);
  begin
    insert into public.novedades_docente (docente_id, novedad_id, estado, mensaje_id)
    select v_docente, x, 'entregada', v_id from unnest(p_novedades) x;
    -- Una entrega nueva sustituye a las ya vistas; las no vistas se conservan.
    update public.entregas_novedades set estado = 'sustituida' where docente_id = v_docente and estado = 'vista';
    insert into public.entregas_novedades (id, docente_id, novedades, versiones, texto, contenido)
    values (v_id, v_docente, p_novedades, p_versiones, p_texto, coalesce(p_contenido, '{}'::jsonb) || jsonb_build_object('entrega', v_id))
    returning * into v_fila;
  exception when unique_violation then
    return jsonb_build_object('resultado', 'parcial', 'ya_entregadas',
      (select coalesce(to_jsonb(array_agg(novedad_id)), '[]'::jsonb) from public.novedades_docente where docente_id = v_docente and novedad_id = any(p_novedades)));
  end;
  return jsonb_build_object('resultado', 'entregada', 'entrega', to_jsonb(v_fila));
end;
$$;

-- Vista / descartada sobre UNA entrega exacta del docente (y sus novedades).
create function public.vigilancia_marcar_entrega(p_entrega text, p_estado text)
returns text language plpgsql security definer set search_path = '' as $$
declare v_docente uuid := auth.uid(); v_estado text;
begin
  if v_docente is null then raise exception 'no_autenticado'; end if;
  if p_estado not in ('vista', 'descartada') then raise exception 'parametros_invalidos'; end if;
  if p_estado = 'vista' then
    update public.entregas_novedades set estado = 'vista', vista_en = coalesce(vista_en, now())
     where id = p_entrega and docente_id = v_docente and estado = 'entregada' returning estado into v_estado;
    update public.novedades_docente set estado = 'vista', vista_en = coalesce(vista_en, now())
     where docente_id = v_docente and mensaje_id = p_entrega and estado = 'entregada';
  else
    update public.entregas_novedades set estado = 'descartada', descartada_en = now()
     where id = p_entrega and docente_id = v_docente and estado in ('entregada', 'vista', 'incorporada') returning estado into v_estado;
    update public.novedades_docente set estado = 'descartada', descartada_en = now()
     where docente_id = v_docente and mensaje_id = p_entrega and estado <> 'descartada';
  end if;
  return coalesce(v_estado, 'sin_cambios');
end;
$$;

-- El docente inició una conversación con estas entregas: pasan a ella una
-- sola vez (la primera conversación gana; las demás reciben «sin_cambios»).
create function public.vigilancia_incorporar_entregas(p_entregas text[], p_conversacion uuid)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare v_docente uuid := auth.uid(); v_ids text[];
begin
  if v_docente is null then raise exception 'no_autenticado'; end if;
  if coalesce(cardinality(p_entregas), 0) not between 1 and 20 or not public.conversacion_escribible(p_conversacion) then raise exception 'parametros_invalidos'; end if;
  with x as (
    update public.entregas_novedades set estado = 'incorporada', incorporada_en = now(), conversacion_id = p_conversacion
     where docente_id = v_docente and id = any(p_entregas) and estado in ('entregada', 'vista')
    returning id)
  select coalesce(array_agg(id), '{}') into v_ids from x;
  return jsonb_build_object('incorporadas', to_jsonb(v_ids));
end;
$$;

revoke all on function public.vigilancia_entregar_novedades(uuid[], uuid[], text, jsonb) from public, anon;
revoke all on function public.vigilancia_marcar_entrega(text, text) from public, anon;
revoke all on function public.vigilancia_incorporar_entregas(text[], uuid) from public, anon;
grant execute on function public.vigilancia_entregar_novedades(uuid[], uuid[], text, jsonb) to authenticated;
grant execute on function public.vigilancia_marcar_entrega(text, text) to authenticated;
grant execute on function public.vigilancia_incorporar_entregas(text[], uuid) to authenticated;

commit;
