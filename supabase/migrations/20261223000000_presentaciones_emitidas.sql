-- ============================================================
-- Migración: persistencia canónica unificada de las presentaciones del MPI.
--
-- Reemplaza la autorización temporal de 20261222000000 (solo
-- completar_turno_chat podía escribir) por un único camino que cubre TODOS
-- los mensajes del asistente, los guarde el servidor (turno duradero) o el
-- cliente (voz y respuestas con «Abrir en Lista», que no se materializan
-- en el servidor):
--
--   1. Al emitir una presentación, el servidor (service_role) registra su
--      snapshot validado en presentaciones_emitidas, ligado al docente y a
--      la conversación (FK compuesta: solo conversaciones de ese docente).
--      Sin acceso para el cliente.
--   2. Quien guarda el mensaje (completar_turno_chat o la sincronización del
--      cliente) envía solo sus identidades en contenido.presentacionesRef.
--   3. El trigger proteger_presentaciones_mensaje es el ÚNICO escritor de
--      contenido.presentaciones: copia el snapshot del servidor si coinciden
--      docente y conversación y si no está ligado ya a otro mensaje
--      (resolver_presentaciones_emitidas, atómico). Nadie puede escribir
--      presentaciones directamente; las que ya tiene una fila se conservan.
--
-- Snapshot histórico: la presentación guardada es la emitida; nunca se
-- recalcula. Aditiva: los mensajes históricos y las presentaciones ya
-- guardadas no cambian.
-- Rollback: volver a crear proteger_presentaciones_mensaje y
-- completar_turno_chat de 20261222000000; drop trigger
-- mensajes_chat_liberar_presentaciones; drop function
-- public.liberar_presentaciones_mensaje(), public.resolver_presentaciones_emitidas(uuid, uuid, text, jsonb),
-- public.referencias_presentacion_validas(jsonb); drop table public.presentaciones_emitidas.
-- ============================================================

begin;

create table if not exists public.presentaciones_emitidas (
  id text primary key check (id ~ '^pres_[0-9a-f]{32}$'),
  docente_id uuid not null,
  conversacion_id uuid not null,
  presentacion jsonb not null check (presentacion->>'id' = id and public.presentaciones_mensaje_validas(jsonb_build_array(presentacion))),
  mensaje_id text,
  creado_en timestamptz not null default now(),
  constraint presentaciones_emitidas_conversacion_fkey foreign key (conversacion_id, docente_id)
    references public.conversaciones_chat (id, docente_id) on delete cascade
);
create index if not exists presentaciones_emitidas_conversacion_idx on public.presentaciones_emitidas (conversacion_id);
create index if not exists presentaciones_emitidas_mensaje_idx on public.presentaciones_emitidas (mensaje_id) where mensaje_id is not null;
alter table public.presentaciones_emitidas enable row level security;
revoke all on public.presentaciones_emitidas from public, anon, authenticated;
grant select, insert, update, delete on public.presentaciones_emitidas to service_role;

-- Referencias de un mensaje: 1 a 4 identidades pres_… sin repetir.
create or replace function public.referencias_presentacion_validas(p jsonb)
returns boolean
language sql
immutable
set search_path = ''
as $$
  select jsonb_typeof(p) = 'array'
     and jsonb_array_length(p) between 1 and 4
     and not exists (select 1 from jsonb_array_elements(p) e where jsonb_typeof(e) <> 'string' or (e #>> '{}') !~ '^pres_[0-9a-f]{32}$')
     and (select count(distinct e #>> '{}') from jsonb_array_elements(p) e) = jsonb_array_length(p)
$$;
grant execute on function public.referencias_presentacion_validas(jsonb) to authenticated, service_role;

-- Snapshot canónico de las presentaciones referidas por un mensaje, y su
-- vínculo con ese mensaje (una vez ligado a un mensaje, ningún otro puede
-- tomarlo). Un cliente solo resuelve lo suyo (auth.uid() = docente); el
-- servidor (sin sesión de docente) resuelve para el mensaje que escribe.
create or replace function public.resolver_presentaciones_emitidas(p_docente uuid, p_conversacion uuid, p_mensaje text, p_ids jsonb)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v jsonb;
begin
  if not public.referencias_presentacion_validas(p_ids) or p_mensaje is null then
    return '[]'::jsonb;
  end if;
  if auth.uid() is not null and auth.uid() is distinct from p_docente then
    return '[]'::jsonb;
  end if;
  with pedidos as (
    select e #>> '{}' as id, n from jsonb_array_elements(p_ids) with ordinality as x(e, n)
  ), tomados as (
    update public.presentaciones_emitidas p
       set mensaje_id = p_mensaje
      from pedidos
     where p.id = pedidos.id
       and p.docente_id = p_docente
       and p.conversacion_id = p_conversacion
       and (p.mensaje_id is null or p.mensaje_id = p_mensaje)
    returning p.presentacion, pedidos.n
  )
  select coalesce(jsonb_agg(presentacion order by n), '[]'::jsonb) into v from tomados;
  return v;
end;
$$;
revoke all on function public.resolver_presentaciones_emitidas(uuid, uuid, text, jsonb) from public, anon;
grant execute on function public.resolver_presentaciones_emitidas(uuid, uuid, text, jsonb) to authenticated, service_role;

-- Único escritor de contenido.presentaciones (todas las escrituras):
-- - nadie las introduce, cambia ni borra directamente (se rechaza);
-- - las que ya tenía la fila se conservan aunque se reemplace contenido;
-- - presentacionesRef agrega el snapshot canónico del servidor (máximo 4).
create or replace function public.proteger_presentaciones_mensaje()
returns trigger
language plpgsql
set search_path = ''
as $$
declare
  previas jsonb := case when tg_op = 'UPDATE' then old.contenido->'presentaciones' end;
  nuevas jsonb := '[]'::jsonb;
  todas jsonb;
begin
  if new.contenido ? 'presentaciones' and new.contenido->'presentaciones' is distinct from previas then
    raise exception 'presentaciones_solo_servidor' using errcode = '42501';
  end if;
  new.contenido := new.contenido - 'presentaciones';
  if new.contenido ? 'presentacionesRef' then
    nuevas := public.resolver_presentaciones_emitidas(new.docente_id, new.conversacion_id, new.id, new.contenido->'presentacionesRef');
  end if;
  todas := coalesce(previas, '[]'::jsonb);
  select todas || coalesce(jsonb_agg(x order by n), '[]'::jsonb) into todas
    from jsonb_array_elements(nuevas) with ordinality as t(x, n)
   where not exists (select 1 from jsonb_array_elements(todas) y where y->>'id' = x->>'id');
  if jsonb_array_length(todas) > 0 then
    new.contenido := new.contenido || jsonb_build_object('presentaciones',
      (select jsonb_agg(x order by n) from jsonb_array_elements(todas) with ordinality as t(x, n) where n <= 4));
  end if;
  return new;
end;
$$;
revoke all on function public.proteger_presentaciones_mensaje() from public, anon, authenticated;

-- Al borrar un mensaje (p. ej. eliminar_conversacion), su snapshot también se borra.
create or replace function public.liberar_presentaciones_mensaje()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  delete from public.presentaciones_emitidas where mensaje_id = old.id;
  return old;
end;
$$;
revoke all on function public.liberar_presentaciones_mensaje() from public, anon, authenticated;
drop trigger if exists mensajes_chat_liberar_presentaciones on public.mensajes_chat;
create trigger mensajes_chat_liberar_presentaciones
  after delete on public.mensajes_chat
  for each row execute function public.liberar_presentaciones_mensaje();

create or replace function public.completar_turno_chat(
  p_turno_id uuid,
  p_ejecucion_id uuid,
  p_texto_crudo text,
  p_texto_final text,
  p_materializar boolean,
  p_ajuste jsonb default null,
  p_contenido jsonb default null
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  t public.turnos_chat;
  v_mensaje text;
  v_referencia jsonb;
  v_ajustes jsonb;
  v_entrada jsonb;
  v_contenido jsonb := p_contenido;
  v_vinculo text;
  v_referente jsonb;
  v_raiz text;
begin
  if p_texto_crudo is null then
    raise exception 'texto_crudo requerido';
  end if;
  -- Tarjetas del mensaje: solo datos puros conocidos. Vínculo documental
  -- (como mucho uno): versionDe (edición real) o documentoOrigenId (archivo
  -- derivado). documentoRaizId NUNCA se recibe: se calcula abajo.
  -- presentacionesRef (MPI): solo identidades de presentaciones que el
  -- servidor registró al emitirlas; el trigger de mensajes_chat copia su
  -- snapshot canónico (nunca llegan datos de presentación por aquí).
  if p_contenido is not null and (
       jsonb_typeof(p_contenido) <> 'object'
       or exists (select 1 from jsonb_object_keys(p_contenido) k where k not in ('archivo', 'archivos', 'contenidoDocumento', 'versionDe', 'documentoOrigenId', 'presentacionesRef'))
       or (p_contenido ? 'archivo' and jsonb_typeof(p_contenido->'archivo') <> 'object')
       or (p_contenido ? 'archivos' and jsonb_typeof(p_contenido->'archivos') <> 'array')
       or (p_contenido ? 'contenidoDocumento' and jsonb_typeof(p_contenido->'contenidoDocumento') <> 'string')
       or (p_contenido ? 'versionDe' and p_contenido ? 'documentoOrigenId')
       or (p_contenido ? 'versionDe' and coalesce(p_contenido->>'versionDe', '') !~ '^[A-Za-z0-9:_-]{1,200}$')
       or (p_contenido ? 'documentoOrigenId' and coalesce(p_contenido->>'documentoOrigenId', '') !~ '^[A-Za-z0-9:_-]{1,200}$')
       or (p_contenido ? 'presentacionesRef' and not public.referencias_presentacion_validas(p_contenido->'presentacionesRef'))
     ) then
    raise exception 'contenido_invalido';
  end if;
  select * into t from public.turnos_chat where id = p_turno_id for update;
  if not found then
    return jsonb_build_object('resultado', 'no_encontrado');
  end if;
  -- Finalización tardía u otra ejecución: nunca sobrescribe.
  if t.estado <> 'generating' or t.ejecucion_id is distinct from p_ejecucion_id then
    return jsonb_build_object('resultado', 'rechazado', 'turno', public.turno_chat_json(t));
  end if;
  if t.vence_en < now() then
    update public.turnos_chat set estado = 'failed', codigo_error = 'interrumpido', actualizado_en = now() where id = t.id returning * into t;
    return jsonb_build_object('resultado', 'vencido', 'turno', public.turno_chat_json(t));
  end if;

  select c.planeacion_activa into v_referencia
    from public.conversaciones_chat c
   where c.id = t.conversacion_id and c.docente_id = t.docente_id and c.eliminada_en is null
   for update;
  if not found then
    raise exception 'conversacion_no_vigente';
  end if;

  if p_materializar then
    if t.protocolo < 1 or p_texto_final is null or btrim(p_texto_final) = '' then
      raise exception 'materializacion_invalida';
    end if;
    -- Vínculo documental: el referente debe ser un mensaje del asistente de
    -- ESTA conversación y de ESTE docente (fila canónica). En una edición, la
    -- raíz es la identidad persistida del referente (su documentoRaizId, o él
    -- mismo si es la primera versión), que también debe ser de esta
    -- conversación. Un vínculo inconsistente aborta todo el turno.
    v_vinculo := coalesce(p_contenido->>'versionDe', p_contenido->>'documentoOrigenId');
    if v_vinculo is not null then
      select m.contenido into v_referente
        from public.mensajes_chat m
       where m.id = t.conversacion_id::text || ':' || v_vinculo
         and m.conversacion_id = t.conversacion_id
         and m.docente_id = t.docente_id
         and m.rol = 'asistente';
      if not found then
        raise exception 'referente_invalido';
      end if;
      if p_contenido ? 'versionDe' then
        v_raiz := coalesce(nullif(v_referente->>'documentoRaizId', ''), v_vinculo);
        if v_raiz <> v_vinculo and not exists (
          select 1 from public.mensajes_chat r
           where r.id = t.conversacion_id::text || ':' || v_raiz
             and r.conversacion_id = t.conversacion_id
             and r.docente_id = t.docente_id
             and r.rol = 'asistente'
        ) then
          raise exception 'raiz_invalida';
        end if;
        v_contenido := v_contenido || jsonb_build_object('documentoRaizId', v_raiz);
      end if;
    end if;
    v_mensaje := t.conversacion_id::text || ':turno-' || t.id::text;
    insert into public.mensajes_chat (id, conversacion_id, docente_id, rol, texto, contenido, creado_en)
    values (v_mensaje, t.conversacion_id, t.docente_id, 'asistente', p_texto_final,
            coalesce(v_contenido, '{}'::jsonb) || jsonb_build_object('turnoId', t.id, 'requestId', t.request_id, 'mensajeUsuarioId', t.mensaje_usuario_id),
            now());
  elsif p_contenido is not null then
    raise exception 'contenido_sin_mensaje';
  end if;

  if p_ajuste is not null then
    if jsonb_typeof(p_ajuste) <> 'object'
       or coalesce(p_ajuste->>'huella', '') !~ '^[0-9a-f]{64}$'
       or coalesce(p_ajuste->>'versionBase', '') !~ '^[1-9][0-9]{0,5}$'
       or coalesce(p_ajuste->>'planeacionId', '') !~ '^[0-9a-f-]{36}$'
       or coalesce(p_ajuste->>'grupoId', '') !~ '^[0-9a-f-]{36}$'
       or (t.grupo_id is not null and (p_ajuste->>'grupoId')::uuid <> t.grupo_id)
       or not exists (
         select 1 from public.planeaciones p
          where p.id = (p_ajuste->>'planeacionId')::uuid
            and p.docente_id = t.docente_id
            and p.grupo_id = (p_ajuste->>'grupoId')::uuid
       ) then
      raise exception 'ajuste_invalido';
    end if;
    v_entrada := jsonb_build_object(
      'planeacionId', p_ajuste->>'planeacionId',
      'versionBase', (p_ajuste->>'versionBase')::int,
      'grupoId', p_ajuste->>'grupoId',
      'huella', p_ajuste->>'huella',
      'formatoSolicitado', case when p_ajuste->>'formatoSolicitado' in ('word', 'pdf') then p_ajuste->>'formatoSolicitado' end,
      'creadoEn', to_char(now() at time zone 'utc', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'),
      'turnoId', t.id,
      'mensajeId', v_mensaje);
    v_referencia := coalesce(v_referencia, '{}'::jsonb);
    select coalesce(jsonb_agg(a order by n), '[]'::jsonb) into v_ajustes
      from jsonb_array_elements(case when jsonb_typeof(v_referencia->'ajustes') = 'array' then v_referencia->'ajustes' else '[]'::jsonb end) with ordinality as x(a, n)
     where a->>'huella' is distinct from p_ajuste->>'huella';
    v_ajustes := v_ajustes || jsonb_build_array(v_entrada);
    select coalesce(jsonb_agg(a order by n), '[]'::jsonb) into v_ajustes
      from jsonb_array_elements(v_ajustes) with ordinality as x(a, n)
     where n > jsonb_array_length(v_ajustes) - 20;
    update public.conversaciones_chat set planeacion_activa = v_referencia || jsonb_build_object('ajustes', v_ajustes)
     where id = t.conversacion_id;
  end if;

  update public.turnos_chat
     set estado = 'completed', texto_crudo = p_texto_crudo, texto_final = p_texto_final,
         mensaje_asistente_id = v_mensaje, codigo_error = null, error = null,
         metadatos = metadatos || case when p_ajuste is null then '{}'::jsonb else jsonb_build_object('ajuste', v_entrada) end,
         completado_en = now(), actualizado_en = now()
   where id = t.id
   returning * into t;
  return jsonb_build_object('resultado', 'completado', 'turno', public.turno_chat_json(t));
end;
$$;


revoke all on function public.completar_turno_chat(uuid, uuid, text, text, boolean, jsonb, jsonb) from public, anon, authenticated;
grant execute on function public.completar_turno_chat(uuid, uuid, text, text, boolean, jsonb, jsonb) to service_role;

commit;
