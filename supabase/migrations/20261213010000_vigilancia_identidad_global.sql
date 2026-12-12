-- Vigilancia oficial: identidad canónica GLOBAL.
--
-- Una publicación oficial es un solo documento aunque la detecten varias
-- fuentes (p. ej. la misma nota del DOF en el sumario RSS y en el índice por
-- fecha). Los espacios de nombres de la identidad ya son de la autoridad, no
-- de la fuente: dof:<código>, po-na:<id>, gobmx:/<dependencia>/..., etc.
--
-- - documentos_oficiales.identidad pasa a ser única por sí sola; «fuente»
--   queda como la fuente de la PRIMERA detección.
-- - documentos_oficiales.representaciones: { fuente: última huella vista }.
--   Da la trazabilidad de todas las fuentes que lo detectaron y la línea base
--   de cada representación. Cada fuente describe la publicación con campos
--   distintos, así que una huella distinta ENTRE fuentes no es un cambio; solo
--   lo es un cambio dentro de la MISMA representación.
-- - El registro decide antes de exigir la evidencia: sin cambios u otra
--   representación no requieren archivo (el ejecutor sube solo cuando la
--   función responde evidencia_inexistente), así no quedan objetos huérfanos.
-- Conserva todos los documentos, versiones, novedades y marcas de agua.

begin;

alter table public.documentos_oficiales
  add column representaciones jsonb not null default '{}'::jsonb check (jsonb_typeof(representaciones) = 'object');

-- Línea base de lo existente: cada documento tiene versiones de una sola
-- fuente (la de su detección); su representación es la huella más reciente.
update public.documentos_oficiales d
   set representaciones = jsonb_build_object(d.fuente, v.huella)
  from (select distinct on (documento_id) documento_id, huella from public.versiones_documento order by documento_id, detectada_en desc) v
 where v.documento_id = d.id;

-- Falla (y revierte todo) si ya existiera una identidad en dos fuentes.
alter table public.documentos_oficiales drop constraint documentos_oficiales_fuente_identidad_key;
alter table public.documentos_oficiales add constraint documentos_oficiales_identidad_key unique (identidad);
comment on column public.documentos_oficiales.fuente is 'Fuente de la primera detección. Las demás fuentes que lo detectaron están en representaciones.';
comment on column public.documentos_oficiales.representaciones is 'Fuente → última huella vista de su representación (trazabilidad y línea base por fuente).';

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

  -- Evento central (fuera de tema: se conserva el documento y su evidencia,
  -- sin evento; una reclasificación posterior puede crearlo).
  if v_prefiltro <> 'fuera_de_tema' then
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

commit;
