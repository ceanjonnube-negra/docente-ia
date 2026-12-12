-- Vigilancia oficial, etapa 3A: inteligencia central.
--
-- La unidad de proceso es la novedad central (una por documento y versión):
-- triaje (Haiku) y análisis (Sonnet) se hacen UNA vez y los reutilizan todos
-- los docentes. Nada aquí es por docente.
--
-- - Toda versión nueva crea su novedad; lo que el prefiltro dejó «fuera de
--   tema» también pasa por el triaje (con menor prioridad). Se crean las
--   novedades de los documentos fuera de tema ya existentes.
-- - estado_central: pendiente_triaje → pendiente_analisis | descartada (con
--   motivo, reevaluable) → publicable | pendiente_revision.
-- - Presupuesto diario de análisis contado en vigilancia_consumo_ia (cada
--   reserva es una fila; la protege el lease del proceso «ia-central»).
-- - Un análisis solo se guarda si su texto oficial está en el bucket privado.
-- - Los costos reales (entrada, salida, caché) se registran por llamada.

begin;

alter table public.novedades_oficiales drop constraint novedades_oficiales_estado_central_check;
alter table public.novedades_oficiales add constraint novedades_oficiales_estado_central_check
  check (estado_central in ('pendiente_triaje', 'pendiente_analisis', 'publicable', 'pendiente_revision', 'descartada'));
alter table public.novedades_oficiales
  add column triaje jsonb check (triaje is null or jsonb_typeof(triaje) = 'object'),
  add column analisis jsonb check (analisis is null or jsonb_typeof(analisis) = 'object'),
  add column texto_ruta text check (texto_ruta ~ '^sha256/[0-9a-f]{2}/[0-9a-f]{64}$'),
  add column procesada_en timestamptz;

-- Novedades de los documentos que el prefiltro dejó fuera de tema (su
-- versión más reciente), para que el triaje los revise.
insert into public.novedades_oficiales (documento_id, version_id, tipo_evento, fecha_publicacion, detectada_en, dentro_ventana)
select d.id, v.id, 'publicacion', d.fecha_publicacion, v.detectada_en, d.fecha_publicacion is not null and d.fecha_publicacion >= current_date - 30
  from public.documentos_oficiales d
  join lateral (select id, detectada_en from public.versiones_documento where documento_id = d.id order by detectada_en desc limit 1) v on true
 where d.prefiltro = 'fuera_de_tema'
on conflict (documento_id, version_id) do nothing;

create table public.vigilancia_consumo_ia (
  id bigserial primary key,
  creado_en timestamptz not null default now(),
  dia date not null default (now() at time zone 'America/Mexico_City')::date,
  proceso text not null check (proceso in ('triaje', 'analisis', 'verificacion')),
  estado text not null default 'reservada' check (estado in ('reservada', 'ok', 'error')),
  modelo text check (modelo ~ '^claude-[a-z0-9-]+$'),
  novedades uuid[] not null default '{}',
  solicitud_id text,
  tokens_entrada int not null default 0 check (tokens_entrada >= 0),
  tokens_salida int not null default 0 check (tokens_salida >= 0),
  tokens_cache_escritura int not null default 0 check (tokens_cache_escritura >= 0),
  tokens_cache_lectura int not null default 0 check (tokens_cache_lectura >= 0),
  costo_usd numeric(12, 6) not null default 0 check (costo_usd >= 0),
  detalle text
);
create index vigilancia_consumo_ia_dia on public.vigilancia_consumo_ia (dia, proceso);
alter table public.vigilancia_consumo_ia enable row level security;
revoke all on public.vigilancia_consumo_ia from anon, authenticated;
revoke all on sequence public.vigilancia_consumo_ia_id_seq from anon, authenticated;

create or replace function public.vigilancia_registrar_publicacion(p_fuente text, p_generacion bigint, p_publicacion jsonb, p_ventana_dias int)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  v_doc_id uuid;
  v_doc_nuevo boolean;
  v_fuente_origen text;
  v_previa text;
  v_version_id uuid;
  v_novedad_id uuid;
  v_huella text := p_publicacion->>'huella';
  v_ruta text := p_publicacion->>'storage_ruta';
  v_fecha date := nullif(p_publicacion->>'fecha_publicacion', '')::date;
  v_prefiltro text := p_publicacion->>'prefiltro';
  v_mecanismo text := p_publicacion->>'mecanismo';
  v_tipo text;
begin
  perform public.vigilancia_exigir_lease(p_fuente, p_generacion);
  if p_ventana_dias not between 1 and 365 then raise exception 'parametros_invalidos'; end if;
  if v_huella !~ '^[0-9a-f]{64}$' or v_ruta is distinct from 'sha256/' || substr(v_huella, 1, 2) || '/' || v_huella then
    raise exception 'evidencia_invalida';
  end if;

  -- El upsert bloquea la fila del documento: dos detecciones simultáneas de
  -- la misma identidad (desde cualquier fuente) se serializan aquí.
  insert into public.documentos_oficiales (fuente, identidad, url, titulo, dependencia, entidad_fuente, fecha_publicacion, prefiltro, prefiltro_version)
  values (p_fuente, p_publicacion->>'identidad', p_publicacion->>'url', p_publicacion->>'titulo', nullif(p_publicacion->>'dependencia', ''),
          nullif(p_publicacion->>'entidad_fuente', ''), v_fecha, v_prefiltro, (p_publicacion->>'prefiltro_version')::int)
  on conflict (identidad) do update set ultima_deteccion = now()
  returning id, (xmax = 0), fuente, representaciones->>p_fuente into v_doc_id, v_doc_nuevo, v_fuente_origen, v_previa;

  -- Misma huella ya registrada (por cualquier fuente) o igual a la última
  -- representación de esta fuente: sin cambios.
  if v_previa = v_huella or exists (select 1 from public.versiones_documento where documento_id = v_doc_id and huella = v_huella) then
    update public.documentos_oficiales set representaciones = representaciones || jsonb_build_object(p_fuente, v_huella) where id = v_doc_id;
    return jsonb_build_object('resultado', 'sin_cambios', 'documento_id', v_doc_id);
  end if;

  -- Primera vez que ESTA fuente ve un documento ya conocido por otra: es otra
  -- representación, no un cambio. Se registra su línea base, sin versión.
  if not v_doc_nuevo and v_previa is null and v_fuente_origen <> p_fuente then
    update public.documentos_oficiales set representaciones = representaciones || jsonb_build_object(p_fuente, v_huella) where id = v_doc_id;
    return jsonb_build_object('resultado', 'otra_fuente', 'documento_id', v_doc_id);
  end if;

  -- Documento nuevo o cambio real dentro de la misma representación: la
  -- versión nunca se registra sin su evidencia en el bucket privado (la
  -- excepción revierte también el upsert).
  if not exists (select 1 from storage.objects where bucket_id = 'vigilancia-evidencias' and name = v_ruta) then
    raise exception 'evidencia_inexistente';
  end if;

  insert into public.versiones_documento (documento_id, huella, storage_ruta, bytes, tipo_contenido, procedencia)
  values (v_doc_id, v_huella, v_ruta, (p_publicacion->>'bytes')::int, p_publicacion->>'tipo_contenido',
          coalesce(p_publicacion->'procedencia', '{}'::jsonb) || jsonb_build_object('fuente', p_fuente))
  on conflict (documento_id, huella) do nothing
  returning id into v_version_id;
  update public.documentos_oficiales set representaciones = representaciones || jsonb_build_object(p_fuente, v_huella) where id = v_doc_id;

  if v_version_id is null then
    return jsonb_build_object('resultado', 'sin_cambios', 'documento_id', v_doc_id);
  end if;

  -- Evento central para TODA versión nueva: el prefiltro determinista solo
  -- ordena la prioridad del triaje; nunca decide por sí solo (etapa 3A).
  if true then
    v_tipo := case when v_doc_nuevo and v_mecanismo = 'pagina_huella' then 'linea_base'
                   when v_doc_nuevo then 'publicacion'
                   else 'actualizacion_contenido' end;
    insert into public.novedades_oficiales (documento_id, version_id, tipo_evento, fecha_publicacion, dentro_ventana)
    values (v_doc_id, v_version_id, v_tipo, v_fecha,
            case when v_tipo = 'linea_base' then false
                 when v_tipo = 'actualizacion_contenido' then true
                 else v_fecha is not null and v_fecha >= current_date - p_ventana_dias end)
    on conflict (documento_id, version_id) do nothing
    returning id into v_novedad_id;
  end if;

  return jsonb_build_object('resultado', case when v_doc_nuevo then 'nuevo' else 'nueva_version' end,
                            'documento_id', v_doc_id, 'version_id', v_version_id, 'novedad_id', v_novedad_id);
end;
$$;

-- ------------------------------------------------------------
-- Trabajo pendiente, en orden de prioridad
-- ------------------------------------------------------------
-- triaje: candidata → revisar → fuera de tema; dentro de la ventana primero;
-- más reciente primero. analisis: relevancia alta → media; ventana; reciente.
create function public.vigilancia_ia_pendientes(p_fuente text, p_generacion bigint, p_etapa text, p_limite int)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare r jsonb;
begin
  perform public.vigilancia_exigir_lease(p_fuente, p_generacion);
  if p_etapa not in ('triaje', 'analisis') or p_limite not between 1 and 200 then raise exception 'parametros_invalidos'; end if;
  select coalesce(jsonb_agg(x order by x.orden), '[]'::jsonb) into r from (
    select row_number() over (order by
             case when p_etapa = 'triaje' then case d.prefiltro when 'candidata' then 0 when 'revisar' then 1 else 2 end
                  else case n.triaje->>'relevancia' when 'alta' then 0 else 1 end end,
             n.dentro_ventana desc, n.fecha_publicacion desc nulls last, n.detectada_en) as orden,
           n.id as novedad_id, n.tipo_evento, n.fecha_publicacion, n.dentro_ventana, n.intentos_proceso, n.triaje,
           d.id as documento_id, d.identidad, d.fuente, d.url, d.titulo, d.dependencia, d.entidad_fuente, d.prefiltro,
           v.storage_ruta, v.tipo_contenido
      from public.novedades_oficiales n
      join public.documentos_oficiales d on d.id = n.documento_id
      join public.versiones_documento v on v.id = n.version_id
     where n.estado_central = case p_etapa when 'triaje' then 'pendiente_triaje' else 'pendiente_analisis' end
     order by 1
     limit p_limite
  ) x;
  return r;
end;
$$;

-- ------------------------------------------------------------
-- Triaje: idempotente (solo desde pendiente_triaje)
-- ------------------------------------------------------------
create function public.vigilancia_ia_guardar_triaje(p_fuente text, p_generacion bigint, p_novedad uuid, p_triaje jsonb)
returns text language plpgsql security definer set search_path = '' as $$
declare v_estado text;
begin
  perform public.vigilancia_exigir_lease(p_fuente, p_generacion);
  if coalesce(p_triaje->>'relevancia', '') not in ('alta', 'media', 'baja', 'ninguna') then raise exception 'triaje_invalido'; end if;
  update public.novedades_oficiales
     set triaje = p_triaje,
         estado_central = case when p_triaje->>'relevancia' in ('alta', 'media') then 'pendiente_analisis' else 'descartada' end,
         procesada_en = case when p_triaje->>'relevancia' in ('alta', 'media') then null else now() end,
         ultimo_error = null
   where id = p_novedad and estado_central = 'pendiente_triaje'
  returning estado_central into v_estado;
  return coalesce(v_estado, 'sin_cambios');
end;
$$;

-- ------------------------------------------------------------
-- Presupuesto: reserva un análisis del día (zona de México). Cada reserva es
-- una fila; si el proceso cae después de reservar, la reserva cuenta (pudo
-- haber consumo). El lease impide que dos procesos lo excedan a la vez.
-- ------------------------------------------------------------
create function public.vigilancia_ia_reservar_analisis(p_fuente text, p_generacion bigint, p_novedad uuid, p_limite_diario int)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare v_usados int; v_id bigint;
begin
  perform public.vigilancia_exigir_lease(p_fuente, p_generacion);
  if p_limite_diario not between 0 and 1000 then raise exception 'parametros_invalidos'; end if;
  if not exists (select 1 from public.novedades_oficiales where id = p_novedad and estado_central = 'pendiente_analisis') then
    return jsonb_build_object('resultado', 'no_pendiente');
  end if;
  select count(*) into v_usados from public.vigilancia_consumo_ia
   where proceso = 'analisis' and dia = (now() at time zone 'America/Mexico_City')::date;
  if v_usados >= p_limite_diario then
    return jsonb_build_object('resultado', 'presupuesto_agotado', 'usados', v_usados);
  end if;
  insert into public.vigilancia_consumo_ia (proceso, novedades) values ('analisis', array[p_novedad]) returning id into v_id;
  return jsonb_build_object('resultado', 'reservada', 'consumo_id', v_id, 'usados', v_usados + 1);
end;
$$;

-- Consumo real de una llamada (nuevo registro o cierre de una reserva).
create function public.vigilancia_ia_registrar_consumo(p_fuente text, p_generacion bigint, p_consumo jsonb)
returns bigint language plpgsql security definer set search_path = '' as $$
declare v_id bigint := nullif(p_consumo->>'id', '')::bigint;
begin
  perform public.vigilancia_exigir_lease(p_fuente, p_generacion);
  if v_id is null then
    insert into public.vigilancia_consumo_ia (proceso, novedades) values (p_consumo->>'proceso',
      coalesce((select array_agg(x::uuid) from jsonb_array_elements_text(p_consumo->'novedades') x), '{}')) returning id into v_id;
  end if;
  update public.vigilancia_consumo_ia
     set estado = p_consumo->>'estado', modelo = p_consumo->>'modelo', solicitud_id = p_consumo->>'solicitud_id',
         tokens_entrada = coalesce((p_consumo->>'tokens_entrada')::int, 0), tokens_salida = coalesce((p_consumo->>'tokens_salida')::int, 0),
         tokens_cache_escritura = coalesce((p_consumo->>'tokens_cache_escritura')::int, 0), tokens_cache_lectura = coalesce((p_consumo->>'tokens_cache_lectura')::int, 0),
         costo_usd = coalesce((p_consumo->>'costo_usd')::numeric, 0), detalle = left(p_consumo->>'detalle', 500)
   where id = v_id and (estado = 'reservada' or p_consumo->>'id' is null);
  return v_id;
end;
$$;

-- ------------------------------------------------------------
-- Análisis: solo con el texto oficial en el bucket; idempotente. Llena la
-- clasificación del documento si es su versión más reciente.
-- ------------------------------------------------------------
create function public.vigilancia_ia_guardar_analisis(p_fuente text, p_generacion bigint, p_novedad uuid, p_analisis jsonb, p_estado text, p_texto_ruta text, p_documento jsonb)
returns text language plpgsql security definer set search_path = '' as $$
declare v_doc uuid; v_version uuid;
begin
  perform public.vigilancia_exigir_lease(p_fuente, p_generacion);
  if p_estado not in ('publicable', 'pendiente_revision') then raise exception 'parametros_invalidos'; end if;
  if p_texto_ruta is not null and not exists (select 1 from storage.objects where bucket_id = 'vigilancia-evidencias' and name = p_texto_ruta) then
    raise exception 'evidencia_inexistente';
  end if;
  if p_estado = 'publicable' and p_texto_ruta is null then raise exception 'evidencia_inexistente'; end if;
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

-- Falla de una novedad: se conserva pendiente; tras 3 intentos, a revisión.
create function public.vigilancia_ia_fallar_novedad(p_fuente text, p_generacion bigint, p_novedad uuid, p_error text)
returns text language plpgsql security definer set search_path = '' as $$
declare v_estado text;
begin
  perform public.vigilancia_exigir_lease(p_fuente, p_generacion);
  update public.novedades_oficiales
     set intentos_proceso = intentos_proceso + 1, ultimo_error = left(p_error, 500),
         estado_central = case when intentos_proceso + 1 >= 3 then 'pendiente_revision' else estado_central end
   where id = p_novedad and estado_central in ('pendiente_triaje', 'pendiente_analisis')
  returning estado_central into v_estado;
  return coalesce(v_estado, 'sin_cambios');
end;
$$;

-- Huérfanas: objetos sin versión ni análisis que los referencie (p. ej. un
-- texto subido cuyo análisis falló; el reintento reutiliza la misma ruta).
create or replace function public.vigilancia_evidencias_huerfanas(p_antiguedad interval)
returns table (ruta text, creado timestamptz) language sql security definer set search_path = '' as $$
  select o.name, o.created_at from storage.objects o
   where o.bucket_id = 'vigilancia-evidencias' and o.created_at < now() - p_antiguedad
     and not exists (select 1 from public.versiones_documento v where v.storage_ruta = o.name)
     and not exists (select 1 from public.novedades_oficiales n where n.texto_ruta = o.name);
$$;

revoke all on function public.vigilancia_ia_pendientes(text, bigint, text, int) from public, anon, authenticated;
revoke all on function public.vigilancia_ia_guardar_triaje(text, bigint, uuid, jsonb) from public, anon, authenticated;
revoke all on function public.vigilancia_ia_reservar_analisis(text, bigint, uuid, int) from public, anon, authenticated;
revoke all on function public.vigilancia_ia_registrar_consumo(text, bigint, jsonb) from public, anon, authenticated;
revoke all on function public.vigilancia_ia_guardar_analisis(text, bigint, uuid, jsonb, text, text, jsonb) from public, anon, authenticated;
revoke all on function public.vigilancia_ia_fallar_novedad(text, bigint, uuid, text) from public, anon, authenticated;
grant execute on function public.vigilancia_ia_pendientes(text, bigint, text, int) to service_role;
grant execute on function public.vigilancia_ia_guardar_triaje(text, bigint, uuid, jsonb) to service_role;
grant execute on function public.vigilancia_ia_reservar_analisis(text, bigint, uuid, int) to service_role;
grant execute on function public.vigilancia_ia_registrar_consumo(text, bigint, jsonb) to service_role;
grant execute on function public.vigilancia_ia_guardar_analisis(text, bigint, uuid, jsonb, text, text, jsonb) to service_role;
grant execute on function public.vigilancia_ia_fallar_novedad(text, bigint, uuid, text) to service_role;

commit;
