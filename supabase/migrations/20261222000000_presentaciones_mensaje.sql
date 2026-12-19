-- ============================================================
-- Migración: presentaciones del Motor de Presentación Inteligente (MPI-1C).
--
-- mensajes_chat.contenido.presentaciones guarda los bloques visuales de un
-- mensaje del asistente (lib/presentacion). Su ÚNICA vía de escritura es
-- completar_turno_chat (servidor, service_role), que las recibe ya creadas
-- y validadas por el servidor y las inserta con el mensaje, en la misma
-- transacción del turno.
--
-- Protección en la base (no solo en el cliente): el trigger
-- proteger_presentaciones_mensaje rechaza cualquier otra escritura que
-- introduzca o altere `presentaciones` (cliente con RLS, otras funciones,
-- otros roles) y, cuando una escritura reemplaza `contenido` sin ese campo
-- (la sincronización del cliente sube su copia sin presentaciones), conserva
-- las que ya tenía la fila. La autorización es un ajuste LOCAL a la
-- transacción que solo completar_turno_chat activa alrededor de su
-- inserción, y solo cuenta si el rol vigente no es authenticated/anon (dentro
-- de la función SECURITY DEFINER es su dueño): un cliente no puede fijarlo
-- por PostgREST y, aunque lo fijara en una sesión directa, no le serviría.
--
-- completar_turno_chat: misma firma y contrato de seguridad (SECURITY
-- DEFINER, search_path vacío, EXECUTE solo para service_role); agrega
-- `presentaciones` a la lista cerrada de campos, con validación esencial.
-- Aditiva: sin cambios de datos ni backfill; los mensajes históricos (sin
-- presentaciones) se comportan exactamente igual.
-- Rollback: drop trigger mensajes_chat_proteger_presentaciones; drop function
-- public.proteger_presentaciones_mensaje(); drop function
-- public.presentaciones_mensaje_validas(jsonb); volver a crear
-- completar_turno_chat de 20261211000000.
-- ============================================================

begin;

-- Forma esencial de una lista de presentaciones (la validación completa es
-- la del servidor, lib/presentacion/validar.ts): 1 a 4 objetos de versión 1,
-- id pres_ + 32 hex sin repetir, procedencia de una clase conocida, contenido
-- y datos como objetos, y un tamaño acotado.
create or replace function public.presentaciones_mensaje_validas(p jsonb)
returns boolean
language sql
immutable
set search_path = ''
as $$
  select jsonb_typeof(p) = 'array'
     and jsonb_array_length(p) between 1 and 4
     and octet_length(p::text) <= 110000
     and not exists (
       select 1 from jsonb_array_elements(p) e
        where jsonb_typeof(e) <> 'object'
           or e->'v' is distinct from '1'::jsonb
           or coalesce(e->>'id', '') !~ '^pres_[0-9a-f]{32}$'
           or jsonb_typeof(e->'tipo') is distinct from 'string'
           or jsonb_typeof(e->'procedencia') is distinct from 'object'
           or coalesce(e->'procedencia'->>'clase', '') not in ('datos_internos', 'fuente_oficial', 'contenido_generado', 'ejemplo_didactico')
           or jsonb_typeof(e->'contenido') is distinct from 'object'
           or jsonb_typeof(e->'datos') is distinct from 'object'
     )
     and (select count(distinct e->>'id') from jsonb_array_elements(p) e) = jsonb_array_length(p)
$$;
revoke all on function public.presentaciones_mensaje_validas(jsonb) from public, anon, authenticated;
grant execute on function public.presentaciones_mensaje_validas(jsonb) to service_role;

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
  -- presentaciones (MPI): creadas y validadas por el servidor
  -- (lib/presentacion); aquí se comprueba su forma esencial y su tamaño.
  if p_contenido is not null and (
       jsonb_typeof(p_contenido) <> 'object'
       or exists (select 1 from jsonb_object_keys(p_contenido) k where k not in ('archivo', 'archivos', 'contenidoDocumento', 'versionDe', 'documentoOrigenId', 'presentaciones'))
       or (p_contenido ? 'archivo' and jsonb_typeof(p_contenido->'archivo') <> 'object')
       or (p_contenido ? 'archivos' and jsonb_typeof(p_contenido->'archivos') <> 'array')
       or (p_contenido ? 'contenidoDocumento' and jsonb_typeof(p_contenido->'contenidoDocumento') <> 'string')
       or (p_contenido ? 'versionDe' and p_contenido ? 'documentoOrigenId')
       or (p_contenido ? 'versionDe' and coalesce(p_contenido->>'versionDe', '') !~ '^[A-Za-z0-9:_-]{1,200}$')
       or (p_contenido ? 'documentoOrigenId' and coalesce(p_contenido->>'documentoOrigenId', '') !~ '^[A-Za-z0-9:_-]{1,200}$')
       or (p_contenido ? 'presentaciones' and not public.presentaciones_mensaje_validas(p_contenido->'presentaciones'))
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
    -- Única vía autorizada para escribir presentaciones: solo durante esta
    -- inserción (ver proteger_presentaciones_mensaje).
    perform set_config('docente_ia.persistir_presentaciones', 'on', true);
    insert into public.mensajes_chat (id, conversacion_id, docente_id, rol, texto, contenido, creado_en)
    values (v_mensaje, t.conversacion_id, t.docente_id, 'asistente', p_texto_final,
            coalesce(v_contenido, '{}'::jsonb) || jsonb_build_object('turnoId', t.id, 'requestId', t.request_id, 'mensajeUsuarioId', t.mensaje_usuario_id),
            now());
    perform set_config('docente_ia.persistir_presentaciones', 'off', true);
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

-- Solo completar_turno_chat escribe presentaciones. Cualquier otra escritura:
-- - INSERT con presentaciones → se rechaza;
-- - UPDATE que las cambia o borra explícitamente → se rechaza;
-- - UPDATE que reemplaza contenido SIN el campo → se conservan las de la fila.
create or replace function public.proteger_presentaciones_mensaje()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  -- Autorizada: dentro de completar_turno_chat (SECURITY DEFINER: el rol
  -- vigente es su dueño, nunca authenticated/anon) y con el ajuste activo.
  if current_setting('docente_ia.persistir_presentaciones', true) = 'on'
     and current_user not in ('authenticated', 'anon') then
    return new;
  end if;
  if tg_op = 'INSERT' then
    if new.contenido ? 'presentaciones' then
      raise exception 'presentaciones_solo_servidor' using errcode = '42501';
    end if;
    return new;
  end if;
  if new.contenido ? 'presentaciones' then
    if new.contenido->'presentaciones' is distinct from old.contenido->'presentaciones' then
      raise exception 'presentaciones_solo_servidor' using errcode = '42501';
    end if;
    return new;
  end if;
  if old.contenido ? 'presentaciones' then
    new.contenido := new.contenido || jsonb_build_object('presentaciones', old.contenido->'presentaciones');
  end if;
  return new;
end;
$$;
revoke all on function public.proteger_presentaciones_mensaje() from public, anon, authenticated;

drop trigger if exists mensajes_chat_proteger_presentaciones on public.mensajes_chat;
create trigger mensajes_chat_proteger_presentaciones
  before insert or update on public.mensajes_chat
  for each row execute function public.proteger_presentaciones_mensaje();

commit;
