-- Vigilancia oficial, etapa 3A: presupuesto monetario y prioridad.
--
-- - Presupuesto MENSUAL (zona de México) controlado en la base: cada llamada
--   reserva antes su costo máximo estimado (tokens contados × tarifa, con la
--   salida máxima); la reserva cuenta hasta que se registra el costo real.
--   El límite diario de análisis se conserva, pero no sustituye al monetario.
-- - estado_central «sin_analisis»: relevancia media no prioritaria; queda
--   clasificada (triaje conservado) para consulta posterior, sin análisis.
-- - El análisis exige en el bucket su texto y los adjuntos que declara
--   analizados.

begin;

alter table public.novedades_oficiales drop constraint novedades_oficiales_estado_central_check;
alter table public.novedades_oficiales add constraint novedades_oficiales_estado_central_check
  check (estado_central in ('pendiente_triaje', 'pendiente_analisis', 'publicable', 'pendiente_revision', 'sin_analisis', 'descartada'));

alter table public.vigilancia_consumo_ia add column costo_reservado_usd numeric(12, 6) not null default 0 check (costo_reservado_usd >= 0);

-- Gasto del mes en curso: real de lo cerrado + reservado de lo abierto.
create function public.vigilancia_ia_gasto_mes()
returns numeric language sql stable security definer set search_path = '' as $$
  select coalesce(sum(case when estado = 'reservada' then costo_reservado_usd else costo_usd end), 0)
    from public.vigilancia_consumo_ia
   where date_trunc('month', dia) = date_trunc('month', (now() at time zone 'America/Mexico_City')::date);
$$;

-- Reserva de gasto para una llamada (triaje o verificación).
create function public.vigilancia_ia_reservar_gasto(p_fuente text, p_generacion bigint, p_proceso text, p_novedades uuid[], p_estimado_usd numeric, p_limite_mensual_usd numeric)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare v_gasto numeric; v_id bigint;
begin
  perform public.vigilancia_exigir_lease(p_fuente, p_generacion);
  if p_proceso not in ('triaje', 'verificacion') or p_estimado_usd is null or p_estimado_usd < 0 or p_limite_mensual_usd is null or p_limite_mensual_usd < 0 then
    raise exception 'parametros_invalidos';
  end if;
  v_gasto := public.vigilancia_ia_gasto_mes();
  if v_gasto + p_estimado_usd > p_limite_mensual_usd then
    return jsonb_build_object('resultado', 'presupuesto_agotado', 'gasto_mes', v_gasto);
  end if;
  insert into public.vigilancia_consumo_ia (proceso, novedades, costo_reservado_usd) values (p_proceso, coalesce(p_novedades, '{}'), p_estimado_usd) returning id into v_id;
  return jsonb_build_object('resultado', 'reservada', 'consumo_id', v_id, 'gasto_mes', v_gasto + p_estimado_usd);
end;
$$;

-- Reserva de un análisis: límite diario de análisis Y presupuesto mensual.
drop function public.vigilancia_ia_reservar_analisis(text, bigint, uuid, int);
create function public.vigilancia_ia_reservar_analisis(p_fuente text, p_generacion bigint, p_novedad uuid, p_limite_diario int, p_estimado_usd numeric, p_limite_mensual_usd numeric)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare v_usados int; v_gasto numeric; v_id bigint;
begin
  perform public.vigilancia_exigir_lease(p_fuente, p_generacion);
  if p_limite_diario not between 0 and 1000 or p_estimado_usd is null or p_estimado_usd < 0 or p_limite_mensual_usd is null or p_limite_mensual_usd < 0 then
    raise exception 'parametros_invalidos';
  end if;
  if not exists (select 1 from public.novedades_oficiales where id = p_novedad and estado_central = 'pendiente_analisis') then
    return jsonb_build_object('resultado', 'no_pendiente');
  end if;
  select count(*) into v_usados from public.vigilancia_consumo_ia
   where proceso = 'analisis' and dia = (now() at time zone 'America/Mexico_City')::date;
  if v_usados >= p_limite_diario then
    return jsonb_build_object('resultado', 'presupuesto_agotado', 'motivo', 'limite_diario', 'usados', v_usados);
  end if;
  v_gasto := public.vigilancia_ia_gasto_mes();
  if v_gasto + p_estimado_usd > p_limite_mensual_usd then
    return jsonb_build_object('resultado', 'presupuesto_agotado', 'motivo', 'limite_mensual', 'gasto_mes', v_gasto);
  end if;
  insert into public.vigilancia_consumo_ia (proceso, novedades, costo_reservado_usd) values ('analisis', array[p_novedad], p_estimado_usd) returning id into v_id;
  return jsonb_build_object('resultado', 'reservada', 'consumo_id', v_id, 'usados', v_usados + 1, 'gasto_mes', v_gasto + p_estimado_usd);
end;
$$;

-- Triaje: la decisión de analizar la toma el servidor (p_triaje.analizar);
-- relevancia alta siempre se analiza.
create or replace function public.vigilancia_ia_guardar_triaje(p_fuente text, p_generacion bigint, p_novedad uuid, p_triaje jsonb)
returns text language plpgsql security definer set search_path = '' as $$
declare v_estado text; v_rel text := p_triaje->>'relevancia';
begin
  perform public.vigilancia_exigir_lease(p_fuente, p_generacion);
  if coalesce(v_rel, '') not in ('alta', 'media', 'baja', 'ninguna') then raise exception 'triaje_invalido'; end if;
  update public.novedades_oficiales
     set triaje = p_triaje,
         estado_central = case when v_rel = 'alta' or (v_rel = 'media' and coalesce((p_triaje->>'analizar')::boolean, false)) then 'pendiente_analisis'
                               when v_rel = 'media' then 'sin_analisis'
                               else 'descartada' end,
         procesada_en = case when v_rel = 'alta' or (v_rel = 'media' and coalesce((p_triaje->>'analizar')::boolean, false)) then null else now() end,
         ultimo_error = null
   where id = p_novedad and estado_central = 'pendiente_triaje'
  returning estado_central into v_estado;
  return coalesce(v_estado, 'sin_cambios');
end;
$$;

-- Análisis: exige el texto oficial y cada adjunto declarado como analizado.
create or replace function public.vigilancia_ia_guardar_analisis(p_fuente text, p_generacion bigint, p_novedad uuid, p_analisis jsonb, p_estado text, p_texto_ruta text, p_documento jsonb)
returns text language plpgsql security definer set search_path = '' as $$
declare v_doc uuid; v_version uuid;
begin
  perform public.vigilancia_exigir_lease(p_fuente, p_generacion);
  if p_estado not in ('publicable', 'pendiente_revision') then raise exception 'parametros_invalidos'; end if;
  if p_texto_ruta is not null and not exists (select 1 from storage.objects where bucket_id = 'vigilancia-evidencias' and name = p_texto_ruta) then
    raise exception 'evidencia_inexistente';
  end if;
  if p_estado = 'publicable' and p_texto_ruta is null then raise exception 'evidencia_inexistente'; end if;
  if exists (
    select 1 from jsonb_array_elements(coalesce(p_analisis#>'{cobertura,adjuntos}', '[]'::jsonb)) a
     where a->>'estado' = 'analizado'
       and (coalesce(a->>'ruta', '') !~ '^sha256/[0-9a-f]{2}/[0-9a-f]{64}$'
            or not exists (select 1 from storage.objects o where o.bucket_id = 'vigilancia-evidencias' and o.name = a->>'ruta'))
  ) then
    raise exception 'evidencia_inexistente';
  end if;
  update public.novedades_oficiales
     set analisis = p_analisis, estado_central = p_estado, texto_ruta = p_texto_ruta, procesada_en = now(), ultimo_error = null
   where id = p_novedad and estado_central = 'pendiente_analisis'
  returning documento_id, version_id into v_doc, v_version;
  if v_doc is null then return 'sin_cambios'; end if;
  if p_estado = 'publicable' and v_version = (select id from public.versiones_documento where documento_id = v_doc order by detectada_en desc limit 1) then
    update public.documentos_oficiales
       set estado_clasificacion = 'clasificada',
           categorias = coalesce((select array_agg(x) from jsonb_array_elements_text(p_documento->'categorias') x), '{}'),
           niveles = coalesce((select array_agg(x) from jsonb_array_elements_text(p_documento->'niveles') x), '{}'),
           entidades_aplicacion = (select array_agg(x) from jsonb_array_elements_text(p_documento->'entidades_aplicacion') x),
           funciones = (select array_agg(x) from jsonb_array_elements_text(p_documento->'funciones') x),
           tipo_acto = p_documento->>'tipo_acto',
           vigencia_juridica = coalesce(p_documento->>'vigencia_juridica', 'desconocida'),
           fecha_entrada_vigor = nullif(p_documento->>'fecha_entrada_vigor', '')::date,
           evidencia_vigencia = nullif(p_documento->>'evidencia_vigencia', '')
     where id = v_doc;
  end if;
  return p_estado;
end;
$$;

-- Huérfanas: tampoco lo son los adjuntos que un análisis referencia.
create or replace function public.vigilancia_evidencias_huerfanas(p_antiguedad interval)
returns table (ruta text, creado timestamptz) language sql security definer set search_path = '' as $$
  select o.name, o.created_at from storage.objects o
   where o.bucket_id = 'vigilancia-evidencias' and o.created_at < now() - p_antiguedad
     and not exists (select 1 from public.versiones_documento v where v.storage_ruta = o.name)
     and not exists (select 1 from public.novedades_oficiales n where n.texto_ruta = o.name)
     and not exists (select 1 from public.novedades_oficiales n, jsonb_array_elements(coalesce(n.analisis#>'{cobertura,adjuntos}', '[]'::jsonb)) a where a->>'ruta' = o.name);
$$;

revoke all on function public.vigilancia_ia_gasto_mes() from public, anon, authenticated;
revoke all on function public.vigilancia_ia_reservar_gasto(text, bigint, text, uuid[], numeric, numeric) from public, anon, authenticated;
revoke all on function public.vigilancia_ia_reservar_analisis(text, bigint, uuid, int, numeric, numeric) from public, anon, authenticated;
grant execute on function public.vigilancia_ia_gasto_mes() to service_role;
grant execute on function public.vigilancia_ia_reservar_gasto(text, bigint, text, uuid[], numeric, numeric) to service_role;
grant execute on function public.vigilancia_ia_reservar_analisis(text, bigint, uuid, int, numeric, numeric) to service_role;

commit;
