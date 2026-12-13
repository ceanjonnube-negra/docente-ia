-- Vigilancia oficial, etapa 3B-2: estados de entrega por docente.
--
-- Consultar no cambia nada (GET /api/novedades-oficiales). Entregar,
-- visualizar y descartar son operaciones explícitas del docente
-- autenticado, solo sobre SUS filas (auth.uid()):
-- - entregar es atómico e idempotente: la clave (docente, novedad) impide
--   entregar dos veces la misma novedad aunque haya recargas, otro
--   dispositivo o sesiones simultáneas; solo devuelve las que se entregaron
--   en ESTA llamada (las demás ya tenían mensaje). Solo lo publicable.
-- - vista no rebaja una descartada; descartar es final.

begin;

create function public.vigilancia_entregar_novedades(p_novedades uuid[], p_mensaje_id text)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare v_docente uuid := auth.uid(); v_nuevas uuid[];
begin
  if v_docente is null then raise exception 'no_autenticado'; end if;
  if p_mensaje_id !~ '^novedades-[a-z0-9]{6,40}$' or coalesce(cardinality(p_novedades), 0) not between 1 and 50 then raise exception 'parametros_invalidos'; end if;
  with nuevas as (
    insert into public.novedades_docente (docente_id, novedad_id, estado, mensaje_id)
    select v_docente, n.id, 'entregada', p_mensaje_id
      from public.novedades_oficiales n
     where n.id = any(p_novedades) and n.estado_central = 'publicable'
    on conflict (docente_id, novedad_id) do nothing
    returning novedad_id)
  select coalesce(array_agg(novedad_id), '{}') into v_nuevas from nuevas;
  return jsonb_build_object('nuevas', to_jsonb(v_nuevas), 'mensaje_id', p_mensaje_id);
end;
$$;

create function public.vigilancia_marcar_novedades(p_novedades uuid[], p_estado text)
returns int language plpgsql security definer set search_path = '' as $$
declare v_docente uuid := auth.uid(); v_n int;
begin
  if v_docente is null then raise exception 'no_autenticado'; end if;
  if p_estado not in ('vista', 'descartada') or coalesce(cardinality(p_novedades), 0) not between 1 and 50 then raise exception 'parametros_invalidos'; end if;
  if p_estado = 'vista' then
    update public.novedades_docente set estado = 'vista', vista_en = coalesce(vista_en, now())
     where docente_id = v_docente and novedad_id = any(p_novedades) and estado = 'entregada';
  else
    update public.novedades_docente set estado = 'descartada', descartada_en = now()
     where docente_id = v_docente and novedad_id = any(p_novedades) and estado <> 'descartada';
  end if;
  get diagnostics v_n = row_count;
  return v_n;
end;
$$;

revoke all on function public.vigilancia_entregar_novedades(uuid[], text) from public, anon;
revoke all on function public.vigilancia_marcar_novedades(uuid[], text) from public, anon;
grant execute on function public.vigilancia_entregar_novedades(uuid[], text) to authenticated;
grant execute on function public.vigilancia_marcar_novedades(uuid[], text) to authenticated;

commit;
