-- Vigilancia oficial, etapa 3B-2: entrega y mensaje en una sola transacción.
--
-- El registro de la entrega (novedades_docente) y el mensaje del Chat
-- (mensajes_chat, en la conversación del docente) se guardan juntos o no se
-- guardan: una pérdida de conexión nunca deja una entrega sin mensaje ni un
-- mensaje sin entrega. Todo o nada también frente a otra sesión: si alguna
-- novedad ya se entregó, no se inserta nada y se informa cuáles, para que el
-- cliente rehaga el mensaje solo con las restantes. Repetir la misma entrega
-- (misma identidad de mensaje) es idempotente.

begin;

drop function public.vigilancia_entregar_novedades(uuid[], text);

create function public.vigilancia_entregar_novedades(p_novedades uuid[], p_mensaje jsonb)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  v_docente uuid := auth.uid();
  v_mensaje_id text := p_mensaje->>'mensaje_id';
  v_conversacion uuid;
  v_fila text := p_mensaje->>'id';
  v_previas uuid[];
  v_mensajes text[];
begin
  if v_docente is null then raise exception 'no_autenticado'; end if;
  if coalesce(v_mensaje_id, '') !~ '^novedades-[a-z0-9]{6,40}$' or coalesce(cardinality(p_novedades), 0) not between 1 and 50
     or coalesce(p_mensaje->>'conversacion_id', '') !~ '^[0-9a-f-]{36}$' or coalesce(p_mensaje->>'texto', '') = '' then
    raise exception 'parametros_invalidos';
  end if;
  v_conversacion := (p_mensaje->>'conversacion_id')::uuid;
  if v_fila is distinct from v_conversacion::text || ':' || v_mensaje_id then raise exception 'parametros_invalidos'; end if;
  if not public.conversacion_escribible(v_conversacion) then raise exception 'conversacion_no_escribible'; end if;
  if (select count(*) from public.novedades_oficiales where id = any(p_novedades) and estado_central = 'publicable') <> cardinality(p_novedades) then
    return jsonb_build_object('resultado', 'no_publicables');
  end if;
  select coalesce(array_agg(novedad_id), '{}'), coalesce(array_agg(distinct mensaje_id), '{}') into v_previas, v_mensajes
    from public.novedades_docente where docente_id = v_docente and novedad_id = any(p_novedades);
  if cardinality(v_previas) > 0 then
    -- Misma entrega ya registrada (p. ej. se perdió la respuesta): idempotente.
    if cardinality(v_previas) = cardinality(p_novedades) and v_mensajes = array[v_mensaje_id] then
      return jsonb_build_object('resultado', 'entregada', 'nuevas', to_jsonb(p_novedades), 'mensaje_id', v_mensaje_id, 'repetida', true);
    end if;
    return jsonb_build_object('resultado', 'parcial', 'ya_entregadas', to_jsonb(v_previas));
  end if;
  begin
    insert into public.novedades_docente (docente_id, novedad_id, estado, mensaje_id)
    select v_docente, x, 'entregada', v_mensaje_id from unnest(p_novedades) x;
    insert into public.mensajes_chat (id, conversacion_id, docente_id, rol, texto, contenido, creado_en)
    values (v_fila, v_conversacion, v_docente, 'asistente', p_mensaje->>'texto', coalesce(p_mensaje->'contenido', '{}'::jsonb), coalesce((p_mensaje->>'creado_en')::timestamptz, now()));
  exception when unique_violation then
    -- Otra sesión entregó al mismo tiempo: nada de esta llamada queda guardado.
    return jsonb_build_object('resultado', 'parcial', 'ya_entregadas',
      (select coalesce(to_jsonb(array_agg(novedad_id)), '[]'::jsonb) from public.novedades_docente where docente_id = v_docente and novedad_id = any(p_novedades)));
  end;
  return jsonb_build_object('resultado', 'entregada', 'nuevas', to_jsonb(p_novedades), 'mensaje_id', v_mensaje_id);
end;
$$;

revoke all on function public.vigilancia_entregar_novedades(uuid[], jsonb) from public, anon;
grant execute on function public.vigilancia_entregar_novedades(uuid[], jsonb) to authenticated;

commit;
