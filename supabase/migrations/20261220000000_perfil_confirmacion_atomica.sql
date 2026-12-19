-- Confirmación atómica de cambios del perfil docente desde el Chat IA (M02).
--
-- Cada propuesta tiene un identificador único e inmutable (además de la
-- huella del texto mostrado). Proponer, confirmar y cancelar son funciones
-- transaccionales que se ejecutan con la sesión del docente (auth.uid(); no
-- reciben su identidad como parámetro):
--   perfil_proponer_cambio  — guarda la propuesta (nuevo id) en SU conversación.
--   perfil_confirmar_cambio — bloquea la conversación (FOR UPDATE), valida
--     propiedad, conversación, id, huella y vencimiento, actualiza el perfil y
--     consume la propuesta en la MISMA transacción; si la actualización falla,
--     se revierte todo y la propuesta sigue pendiente.
--   perfil_cancelar_cambio  — consume la propuesta solo si es exactamente esa.
-- Una confirmación o cancelación de una propuesta anterior nunca toca una
-- posterior (otro id). No tocan grupos, alumnos ni inscripciones.

begin;

-- La acción pendiente exige ahora su identificador (uuid).
alter table public.conversaciones_chat drop constraint conversaciones_chat_accion_pendiente_check;
alter table public.conversaciones_chat add constraint conversaciones_chat_accion_pendiente_check check (
  accion_pendiente is null or (
    jsonb_typeof(accion_pendiente) = 'object'
    and accion_pendiente->>'tipo' = 'actualizar_perfil'
    and coalesce(accion_pendiente->>'id', '') ~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
    and (accion_pendiente->>'grado' is null or accion_pendiente->>'grado' in ('1°', '2°', '3°', '4°', '5°', '6°'))
    and (accion_pendiente->>'grupo' is null or accion_pendiente->>'grupo' in ('A', 'B', 'C', 'D', 'E'))
    and (accion_pendiente->>'grado' is not null or accion_pendiente->>'grupo' is not null)
    and coalesce(accion_pendiente->>'huella', '') ~ '^[0-9a-f]{64}$'
    and (accion_pendiente->>'expira_en') is not null
    and pg_column_size(accion_pendiente) < 1024
  )
);

create function public.perfil_proponer_cambio(p_conversacion uuid, p_grado text, p_grupo text, p_huella text, p_vigencia_segundos int default 600)
returns uuid language plpgsql security definer set search_path = '' as $$
declare v_docente uuid := auth.uid(); v_id uuid := gen_random_uuid(); v_filas int;
begin
  if v_docente is null then raise exception 'sin_sesion'; end if;
  if p_vigencia_segundos is null or p_vigencia_segundos not between 60 and 3600 then raise exception 'parametros_invalidos'; end if;
  update public.conversaciones_chat
     set accion_pendiente = jsonb_build_object('tipo', 'actualizar_perfil', 'id', v_id, 'grado', p_grado, 'grupo', p_grupo, 'huella', p_huella,
                                               'expira_en', now() + make_interval(secs => p_vigencia_segundos))
   where id = p_conversacion and docente_id = v_docente and eliminada_en is null;
  get diagnostics v_filas = row_count;
  return case when v_filas = 1 then v_id else null end;
end;
$$;

-- 'aplicada' | 'vencida' | 'no_vigente'. Un error (perfil inexistente o
-- rechazado) revierte la transacción completa: la propuesta sigue pendiente.
create function public.perfil_confirmar_cambio(p_conversacion uuid, p_id uuid, p_huella text)
returns text language plpgsql security definer set search_path = '' as $$
declare v_docente uuid := auth.uid(); v_accion jsonb; v_filas int;
begin
  if v_docente is null then raise exception 'sin_sesion'; end if;
  select accion_pendiente into v_accion from public.conversaciones_chat
   where id = p_conversacion and docente_id = v_docente and eliminada_en is null
   for update;
  if v_accion is null or v_accion->>'id' is distinct from p_id::text or v_accion->>'huella' is distinct from p_huella then
    return 'no_vigente';
  end if;
  if (v_accion->>'expira_en')::timestamptz <= now() then
    update public.conversaciones_chat set accion_pendiente = null
     where id = p_conversacion and docente_id = v_docente and accion_pendiente->>'id' = p_id::text;
    return 'vencida';
  end if;
  update public.perfiles_docentes
     set grado = coalesce(v_accion->>'grado', grado), grupo = coalesce(v_accion->>'grupo', grupo)
   where id = v_docente;
  get diagnostics v_filas = row_count;
  if v_filas <> 1 then raise exception 'perfil_no_actualizado'; end if;
  update public.conversaciones_chat set accion_pendiente = null
   where id = p_conversacion and docente_id = v_docente and accion_pendiente->>'id' = p_id::text;
  return 'aplicada';
end;
$$;

-- 'cancelada' | 'no_vigente'.
create function public.perfil_cancelar_cambio(p_conversacion uuid, p_id uuid, p_huella text)
returns text language plpgsql security definer set search_path = '' as $$
declare v_docente uuid := auth.uid(); v_filas int;
begin
  if v_docente is null then raise exception 'sin_sesion'; end if;
  update public.conversaciones_chat set accion_pendiente = null
   where id = p_conversacion and docente_id = v_docente and eliminada_en is null
     and accion_pendiente->>'id' = p_id::text and accion_pendiente->>'huella' = p_huella;
  get diagnostics v_filas = row_count;
  return case when v_filas = 1 then 'cancelada' else 'no_vigente' end;
end;
$$;

revoke all on function public.perfil_proponer_cambio(uuid, text, text, text, int) from public, anon;
revoke all on function public.perfil_confirmar_cambio(uuid, uuid, text) from public, anon;
revoke all on function public.perfil_cancelar_cambio(uuid, uuid, text) from public, anon;
grant execute on function public.perfil_proponer_cambio(uuid, text, text, text, int) to authenticated;
grant execute on function public.perfil_confirmar_cambio(uuid, uuid, text) to authenticated;
grant execute on function public.perfil_cancelar_cambio(uuid, uuid, text) to authenticated;

commit;
