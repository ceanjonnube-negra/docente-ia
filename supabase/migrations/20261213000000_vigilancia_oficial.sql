-- ============================================================
-- Vigilancia oficial (etapa 2): memoria normativa, novedades y ejecuciones
-- ============================================================
-- Cinco tablas:
-- - documentos_oficiales: identidad canónica de cada publicación o página
--   oficial (fuente + identidad estable). Conserva también lo que NO pasó
--   el prefiltro temático (nunca se descarta irreversiblemente).
-- - versiones_documento: historial INMUTABLE de evidencia (huella SHA-256,
--   procedencia y referencia a Storage). Una huella distinta es una versión
--   distinta del contenido recuperado, NO una reforma jurídica.
-- - novedades_oficiales: eventos centrales (publicación, actualización de
--   contenido, línea base), con su estado de procesamiento central. La
--   ventana de novedad solo decide si se entrega como novedad.
-- - novedades_docente: estado de entrega/vista/descarte por docente; la fila
--   se crea solo al entregarse (nunca todas las combinaciones).
-- - vigilancia_ejecuciones: una fila por fuente con lease (propietario,
--   generación como token de cercado, vencimiento), marca de agua y la
--   última ejecución.
--
-- Seguridad: lectura de documentos/versiones/novedades para docentes
-- autenticados (información oficial pública); toda escritura solo por las
-- funciones de abajo (service_role). Cada escritura exige el lease vigente
-- con su generación: un proceso cuyo lease expiró o fue tomado por otro no
-- puede registrar nada ni avanzar la marca de agua.
--
-- Storage: bucket privado vigilancia-evidencias, rutas direccionadas por
-- contenido (sha256/aa/<huella>): la misma evidencia se guarda una vez. Una
-- versión solo se registra si su objeto ya existe en el bucket; un objeto
-- subido sin versión (fallo parcial) se reutiliza en el reintento y queda
-- listado por vigilancia_evidencias_huerfanas() para limpieza.
--
-- Rollback: eliminar funciones, tablas y el bucket (sin datos de docentes
-- previos: tablas nuevas).
-- ============================================================

begin;

insert into storage.buckets (id, name, public)
values ('vigilancia-evidencias', 'vigilancia-evidencias', false)
on conflict (id) do nothing;

create table public.vigilancia_ejecuciones (
  fuente text primary key check (fuente ~ '^[a-z0-9-]{3,60}$'),
  marca_agua date,
  lease_propietario uuid,
  lease_generacion bigint not null default 0,
  lease_hasta timestamptz,
  estado text not null default 'inactiva' check (estado in ('inactiva', 'en_curso', 'completada', 'fallida')),
  ultima_inicio timestamptz,
  ultima_fin timestamptz,
  ultimo_error text,
  contadores jsonb not null default '{}'::jsonb,
  actualizado_en timestamptz not null default now()
);

create table public.documentos_oficiales (
  id uuid primary key default gen_random_uuid(),
  fuente text not null check (fuente ~ '^[a-z0-9-]{3,60}$'),
  identidad text not null check (length(identidad) between 3 and 300),
  url text not null check (url ~ '^https://'),
  titulo text not null check (length(titulo) between 1 and 2000),
  dependencia text,
  -- Ámbito de la FUENTE (clave de entidad de 2 letras; null = federal). El
  -- ámbito de APLICACIÓN lo determina la clasificación (etapa 3).
  entidad_fuente text check (entidad_fuente ~ '^[A-Z]{2}$'),
  fecha_publicacion date,
  prefiltro text not null check (prefiltro in ('candidata', 'revisar', 'fuera_de_tema')),
  prefiltro_version int not null check (prefiltro_version > 0),
  -- Clasificación (etapa 3). Vigencia jurídica solo con evidencia.
  estado_clasificacion text not null default 'pendiente' check (estado_clasificacion in ('pendiente', 'clasificada', 'no_relevante')),
  categorias text[] not null default '{}',
  niveles text[] not null default '{}',
  entidades_aplicacion text[],
  funciones text[],
  tipo_acto text,
  vigencia_juridica text not null default 'desconocida' check (vigencia_juridica in ('desconocida', 'vigente', 'por_entrar_en_vigor', 'modificada', 'derogada')),
  fecha_entrada_vigor date,
  fecha_derogacion date,
  evidencia_vigencia text,
  primera_deteccion timestamptz not null default now(),
  ultima_deteccion timestamptz not null default now(),
  unique (fuente, identidad)
);
create index documentos_oficiales_publicacion on public.documentos_oficiales (fecha_publicacion desc);

create table public.versiones_documento (
  id uuid primary key default gen_random_uuid(),
  documento_id uuid not null references public.documentos_oficiales(id) on delete restrict,
  huella text not null check (huella ~ '^[0-9a-f]{64}$'),
  storage_ruta text not null check (storage_ruta ~ '^sha256/[0-9a-f]{2}/[0-9a-f]{64}$'),
  bytes int not null check (bytes > 0),
  tipo_contenido text not null,
  procedencia jsonb not null,
  detectada_en timestamptz not null default now(),
  unique (documento_id, huella)
);

create function public.vigilancia_evidencia_inmutable() returns trigger
language plpgsql set search_path = '' as $$
begin
  raise exception 'evidencia_inmutable';
end;
$$;
create trigger versiones_documento_inmutable before update or delete on public.versiones_documento
for each row execute function public.vigilancia_evidencia_inmutable();

create table public.novedades_oficiales (
  id uuid primary key default gen_random_uuid(),
  documento_id uuid not null references public.documentos_oficiales(id) on delete restrict,
  version_id uuid not null references public.versiones_documento(id) on delete restrict,
  -- publicacion: documento nuevo; actualizacion_contenido: su contenido
  -- recuperado cambió (no implica reforma); linea_base: primera captura de
  -- una página vigilada por huella (nunca se entrega como novedad).
  tipo_evento text not null check (tipo_evento in ('publicacion', 'actualizacion_contenido', 'linea_base')),
  fecha_publicacion date,
  detectada_en timestamptz not null default now(),
  dentro_ventana boolean not null,
  estado_central text not null default 'pendiente_triaje' check (estado_central in ('pendiente_triaje', 'pendiente_analisis', 'publicable', 'descartada')),
  intentos_proceso int not null default 0,
  ultimo_error text,
  unique (documento_id, version_id)
);
create index novedades_oficiales_pendientes on public.novedades_oficiales (estado_central, detectada_en);

create table public.novedades_docente (
  docente_id uuid not null references public.perfiles_docentes(id) on delete cascade,
  novedad_id uuid not null references public.novedades_oficiales(id) on delete cascade,
  estado text not null check (estado in ('entregada', 'vista', 'descartada')),
  entregada_en timestamptz not null default now(),
  vista_en timestamptz,
  descartada_en timestamptz,
  mensaje_id text,
  primary key (docente_id, novedad_id)
);

-- RLS y permisos: lectura pública para docentes; escritura solo por funciones.
alter table public.vigilancia_ejecuciones enable row level security;
alter table public.documentos_oficiales enable row level security;
alter table public.versiones_documento enable row level security;
alter table public.novedades_oficiales enable row level security;
alter table public.novedades_docente enable row level security;

revoke all on public.vigilancia_ejecuciones, public.documentos_oficiales, public.versiones_documento, public.novedades_oficiales, public.novedades_docente from anon, authenticated;
grant select on public.documentos_oficiales, public.versiones_documento, public.novedades_oficiales, public.novedades_docente to authenticated;

create policy documentos_oficiales_lectura on public.documentos_oficiales for select to authenticated using (true);
create policy versiones_documento_lectura on public.versiones_documento for select to authenticated using (true);
create policy novedades_oficiales_lectura on public.novedades_oficiales for select to authenticated using (true);
create policy novedades_docente_propias on public.novedades_docente for select to authenticated using (docente_id = auth.uid());

-- ------------------------------------------------------------
-- Lease
-- ------------------------------------------------------------
create function public.vigilancia_adquirir_lease(p_fuente text, p_propietario uuid, p_segundos int)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  e public.vigilancia_ejecuciones;
begin
  if p_fuente !~ '^[a-z0-9-]{3,60}$' or p_propietario is null or p_segundos not between 30 and 900 then
    raise exception 'parametros_invalidos';
  end if;
  insert into public.vigilancia_ejecuciones (fuente) values (p_fuente) on conflict do nothing;
  select * into e from public.vigilancia_ejecuciones where fuente = p_fuente for update;
  if e.lease_hasta is not null and e.lease_hasta > now() then
    return jsonb_build_object('resultado', 'ocupada', 'hasta', e.lease_hasta);
  end if;
  update public.vigilancia_ejecuciones
     set lease_propietario = p_propietario,
         lease_generacion = e.lease_generacion + 1,
         lease_hasta = now() + make_interval(secs => p_segundos),
         estado = 'en_curso',
         ultima_inicio = now(),
         actualizado_en = now()
   where fuente = p_fuente
   returning * into e;
  return jsonb_build_object('resultado', 'adquirida', 'generacion', e.lease_generacion, 'marca_agua', e.marca_agua);
end;
$$;

-- Exige el lease vigente de ESTA generación (bloquea la fila: serializa con
-- una adquisición concurrente). Sin él: lease_perdido.
create function public.vigilancia_exigir_lease(p_fuente text, p_generacion bigint)
returns void language plpgsql security definer set search_path = '' as $$
begin
  perform 1 from public.vigilancia_ejecuciones
   where fuente = p_fuente and lease_generacion = p_generacion and estado = 'en_curso' and lease_hasta > now()
   for update;
  if not found then raise exception 'lease_perdido'; end if;
end;
$$;

create function public.vigilancia_renovar_lease(p_fuente text, p_generacion bigint, p_segundos int)
returns void language plpgsql security definer set search_path = '' as $$
begin
  if p_segundos not between 30 and 900 then raise exception 'parametros_invalidos'; end if;
  perform public.vigilancia_exigir_lease(p_fuente, p_generacion);
  update public.vigilancia_ejecuciones set lease_hasta = now() + make_interval(secs => p_segundos), actualizado_en = now()
   where fuente = p_fuente;
end;
$$;

-- ------------------------------------------------------------
-- Registro atómico de una publicación: documento + versión + novedad
-- ------------------------------------------------------------
create function public.vigilancia_registrar_publicacion(p_fuente text, p_generacion bigint, p_publicacion jsonb, p_ventana_dias int)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  v_doc_id uuid;
  v_doc_nuevo boolean;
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
  -- La versión nunca se registra sin su evidencia en el bucket privado.
  if not exists (select 1 from storage.objects where bucket_id = 'vigilancia-evidencias' and name = v_ruta) then
    raise exception 'evidencia_inexistente';
  end if;

  insert into public.documentos_oficiales (fuente, identidad, url, titulo, dependencia, entidad_fuente, fecha_publicacion, prefiltro, prefiltro_version)
  values (p_fuente, p_publicacion->>'identidad', p_publicacion->>'url', p_publicacion->>'titulo', nullif(p_publicacion->>'dependencia', ''),
          nullif(p_publicacion->>'entidad_fuente', ''), v_fecha, v_prefiltro, (p_publicacion->>'prefiltro_version')::int)
  on conflict (fuente, identidad) do update set ultima_deteccion = now()
  returning id, (xmax = 0) into v_doc_id, v_doc_nuevo;

  insert into public.versiones_documento (documento_id, huella, storage_ruta, bytes, tipo_contenido, procedencia)
  values (v_doc_id, v_huella, v_ruta, (p_publicacion->>'bytes')::int, p_publicacion->>'tipo_contenido', coalesce(p_publicacion->'procedencia', '{}'::jsonb))
  on conflict (documento_id, huella) do nothing
  returning id into v_version_id;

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

-- ------------------------------------------------------------
-- Cierre de la ejecución
-- ------------------------------------------------------------
create function public.vigilancia_completar(p_fuente text, p_generacion bigint, p_marca_agua date, p_contadores jsonb)
returns void language plpgsql security definer set search_path = '' as $$
begin
  perform public.vigilancia_exigir_lease(p_fuente, p_generacion);
  update public.vigilancia_ejecuciones
     set marca_agua = case when p_marca_agua is null then marca_agua else greatest(coalesce(marca_agua, p_marca_agua), p_marca_agua) end,
         estado = 'completada', lease_propietario = null, lease_hasta = null,
         ultima_fin = now(), ultimo_error = null, contadores = coalesce(p_contadores, '{}'::jsonb), actualizado_en = now()
   where fuente = p_fuente;
end;
$$;

-- Falla: libera el lease SIN tocar la marca de agua (una fuente fallida no
-- equivale a «sin novedades»).
create function public.vigilancia_fallar(p_fuente text, p_generacion bigint, p_error text, p_contadores jsonb)
returns void language plpgsql security definer set search_path = '' as $$
begin
  perform public.vigilancia_exigir_lease(p_fuente, p_generacion);
  update public.vigilancia_ejecuciones
     set estado = 'fallida', lease_propietario = null, lease_hasta = null,
         ultima_fin = now(), ultimo_error = left(coalesce(p_error, 'error'), 500), contadores = coalesce(p_contadores, '{}'::jsonb), actualizado_en = now()
   where fuente = p_fuente;
end;
$$;

-- Objetos del bucket sin versión que los referencie (fallos parciales).
create function public.vigilancia_evidencias_huerfanas(p_antiguedad interval)
returns table (ruta text, creado timestamptz) language sql security definer set search_path = '' as $$
  select o.name, o.created_at from storage.objects o
   where o.bucket_id = 'vigilancia-evidencias' and o.created_at < now() - p_antiguedad
     and not exists (select 1 from public.versiones_documento v where v.storage_ruta = o.name);
$$;

revoke all on function public.vigilancia_adquirir_lease(text, uuid, int) from public, anon, authenticated;
revoke all on function public.vigilancia_exigir_lease(text, bigint) from public, anon, authenticated;
revoke all on function public.vigilancia_renovar_lease(text, bigint, int) from public, anon, authenticated;
revoke all on function public.vigilancia_registrar_publicacion(text, bigint, jsonb, int) from public, anon, authenticated;
revoke all on function public.vigilancia_completar(text, bigint, date, jsonb) from public, anon, authenticated;
revoke all on function public.vigilancia_fallar(text, bigint, text, jsonb) from public, anon, authenticated;
revoke all on function public.vigilancia_evidencias_huerfanas(interval) from public, anon, authenticated;
revoke all on function public.vigilancia_evidencia_inmutable() from public, anon, authenticated;
grant execute on function public.vigilancia_adquirir_lease(text, uuid, int) to service_role;
grant execute on function public.vigilancia_renovar_lease(text, bigint, int) to service_role;
grant execute on function public.vigilancia_registrar_publicacion(text, bigint, jsonb, int) to service_role;
grant execute on function public.vigilancia_completar(text, bigint, date, jsonb) to service_role;
grant execute on function public.vigilancia_fallar(text, bigint, text, jsonb) to service_role;
grant execute on function public.vigilancia_evidencias_huerfanas(interval) to service_role;

commit;
