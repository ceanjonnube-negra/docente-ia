-- Vigilancia oficial, etapa 3A: corridas controladas únicas.
--
-- Una corrida identificada (p. ej. una prueba autorizada) se ejecuta UNA vez
-- aunque la petición se repita: el registro de la corrida y la adquisición
-- del lease ocurren en la misma transacción, con la fila del proceso
-- bloqueada. El registro es persistente (no depende del lease ni de que la
-- ejecución termine bien).

begin;

alter table public.vigilancia_ejecuciones add column corridas text[] not null default '{}';

create function public.vigilancia_iniciar_corrida(p_fuente text, p_corrida text, p_propietario uuid, p_segundos int)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  e public.vigilancia_ejecuciones;
  r jsonb;
begin
  if p_corrida !~ '^[a-z0-9-]{3,40}$' then raise exception 'parametros_invalidos'; end if;
  insert into public.vigilancia_ejecuciones (fuente) values (p_fuente) on conflict do nothing;
  select * into e from public.vigilancia_ejecuciones where fuente = p_fuente for update;
  if p_corrida = any(e.corridas) then return jsonb_build_object('resultado', 'ya_ejecutada', 'corrida', p_corrida); end if;
  r := public.vigilancia_adquirir_lease(p_fuente, p_propietario, p_segundos);
  if r->>'resultado' = 'adquirida' then
    update public.vigilancia_ejecuciones set corridas = corridas || p_corrida where fuente = p_fuente;
  end if;
  return r;
end;
$$;
revoke all on function public.vigilancia_iniciar_corrida(text, text, uuid, int) from public, anon, authenticated;
grant execute on function public.vigilancia_iniciar_corrida(text, text, uuid, int) to service_role;

commit;
