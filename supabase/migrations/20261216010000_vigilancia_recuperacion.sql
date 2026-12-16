-- Vigilancia oficial: recuperación ante una terminación abrupta (Vercel corta
-- la función al llegar a su duración máxima, sin ejecutar manejadores).
--
-- Al tomar el lease del proceso central, las reservas de corridas anteriores
-- que nunca registraron su consumo se cierran asumiendo el costo máximo
-- reservado (conservador: pudo haber consumo real). Una novedad cuyo análisis
-- quedó abandonado dos veces pasa a revisión: no se reintenta sin fin. Solo
-- toca reservas más antiguas que p_antiguedad_segundos (mayor que la duración
-- del lease), nunca las de la corrida en curso. Los leases de fuentes y del
-- proceso central ya vencen solos (lease_hasta) y la marca de agua solo
-- avanza con días completos.

begin;

create function public.vigilancia_ia_recuperar_reservas(p_fuente text, p_generacion bigint, p_antiguedad_segundos int)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare v_cerradas int; v_revision int;
begin
  perform public.vigilancia_exigir_lease(p_fuente, p_generacion);
  if p_antiguedad_segundos is null or p_antiguedad_segundos not between 600 and 86400 then raise exception 'parametros_invalidos'; end if;
  with cerradas as (
    update public.vigilancia_consumo_ia
       set estado = 'error', costo_usd = costo_reservado_usd,
           detalle = 'reserva abandonada (terminación abrupta): se asume el costo máximo reservado'
     where estado = 'reservada' and creado_en < now() - make_interval(secs => p_antiguedad_segundos)
    returning id)
  select count(*) into v_cerradas from cerradas;
  with repetidas as (
    select n.novedad
      from public.vigilancia_consumo_ia c, unnest(c.novedades) as n(novedad)
     where c.proceso = 'analisis' and c.detalle like 'reserva abandonada%'
     group by n.novedad having count(*) >= 2),
  revision as (
    update public.novedades_oficiales o
       set estado_central = 'pendiente_revision', procesada_en = now(),
           ultimo_error = 'análisis abandonado dos veces por terminación abrupta; requiere revisión'
      from repetidas r
     where o.id = r.novedad and o.estado_central = 'pendiente_analisis'
    returning o.id)
  select count(*) into v_revision from revision;
  return jsonb_build_object('cerradas', v_cerradas, 'a_revision', v_revision);
end;
$$;

revoke all on function public.vigilancia_ia_recuperar_reservas(text, bigint, int) from public, anon, authenticated;
grant execute on function public.vigilancia_ia_recuperar_reservas(text, bigint, int) to service_role;

commit;
