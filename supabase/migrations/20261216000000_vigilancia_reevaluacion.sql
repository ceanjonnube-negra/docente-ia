-- Vigilancia oficial: reevaluación determinista de la elegibilidad para
-- análisis (sin IA).
--
-- Una novedad pendiente de análisis (sin análisis guardado) cuyo triaje, con
-- el criterio vigente del servidor, ya no justifica el análisis pasa a
-- «sin_analisis». El triaje original se conserva íntegro; la transición se
-- agrega en triaje.reevaluaciones con el criterio, el motivo, los estados y
-- la fecha. Exige el lease del proceso central, como el resto de escrituras.

begin;

create function public.vigilancia_ia_reevaluar_elegibilidad(p_fuente text, p_generacion bigint, p_novedad uuid, p_criterio text, p_motivo text)
returns text language plpgsql security definer set search_path = '' as $$
declare v_estado text;
begin
  perform public.vigilancia_exigir_lease(p_fuente, p_generacion);
  if coalesce(p_criterio, '') !~ '^[a-z0-9-]{3,40}$' or coalesce(length(p_motivo), 0) not between 3 and 300 then raise exception 'parametros_invalidos'; end if;
  update public.novedades_oficiales
     set estado_central = 'sin_analisis',
         procesada_en = now(),
         triaje = triaje || jsonb_build_object('reevaluaciones', coalesce(triaje->'reevaluaciones', '[]'::jsonb) || jsonb_build_array(jsonb_build_object(
           'criterio', p_criterio, 'motivo', p_motivo, 'de', 'pendiente_analisis', 'a', 'sin_analisis', 'en', now())))
   where id = p_novedad and estado_central = 'pendiente_analisis' and analisis is null and triaje is not null
  returning estado_central into v_estado;
  return coalesce(v_estado, 'sin_cambios');
end;
$$;

revoke all on function public.vigilancia_ia_reevaluar_elegibilidad(text, bigint, uuid, text, text) from public, anon, authenticated;
grant execute on function public.vigilancia_ia_reevaluar_elegibilidad(text, bigint, uuid, text, text) to service_role;

commit;
