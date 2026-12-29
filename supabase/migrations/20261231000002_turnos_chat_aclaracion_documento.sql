-- ============================================================
-- Migración: ACLARACIÓN sobre cuál documento (resolución documental
-- unificada del servidor) guardada con el mensaje de un turno duradero
-- (mensajes_chat.contenido.aclaracionDocumento).
--
-- Cuando el docente nombra un documento y hay varios candidatos realmente
-- distintos (de esta conversación o planeaciones aprobadas), el servidor
-- pregunta con opciones CERRADAS y las guarda atómicamente con el mensaje; la
-- respuesta del docente se continúa en el servidor contra esa copia canónica.
-- Sin la aclaración persistida no hay opciones que continuar (fail-closed).
--
-- Cambio mínimo y aditivo (mismo patrón que 20261231000001):
--   1. public.aclaracion_documento_valida(jsonb): { instruccion, opciones }
--      con claves CERRADAS; de 2 a 100 opciones { fuente, id, titulo } con
--      fuente en ('conversacion', 'planeacion'), id con forma de id y título
--      acotado.
--   2. Corrige public.aclaracion_version_valida (20261231000001): con una
--      clave obligatoria ausente devolvía NULL y el turno la aceptaba; ahora
--      devuelve false. Mismo cierre en la validación nueva.
--   3. completar_turno_chat acepta aclaracionDocumento (sin ningún otro
--      vínculo ni aclaración); cada opción se autoriza: un mensaje del
--      asistente de la misma conversación y docente, o una planeación
--      confirmada del mismo docente. Firma, autenticación (solo
--      service_role), pertenencia, idempotencia, atomicidad y los demás
--      controles no cambian.
-- Compatibilidad: los mensajes históricos (también las aclaraciones que
-- guardó el cliente) no cambian; un servidor que no envía la clave se
-- comporta igual que antes.
-- Rollback: volver a crear completar_turno_chat de 20261231000001 y
-- drop function public.aclaracion_documento_valida(jsonb).
-- Requiere 20261231000001.
-- Alcance: desarrollo local y validación en E2E. NO Production sin autorización.
-- ============================================================

begin;

-- Corrección de 20261231000001: una clave obligatoria AUSENTE daba NULL (no
-- false) y completar_turno_chat no lo rechazaba; el resultado se cierra en false.
create or replace function public.aclaracion_version_valida(p jsonb)
returns boolean
language sql
immutable
set search_path = ''
as $$
  select coalesce(jsonb_typeof(p) = 'object'
     and not exists (select 1 from jsonb_object_keys(p) k where k not in ('accion', 'objetivo', 'origenId', 'version', 'otroDocumento', 'previa', 'varios'))
     and p->>'accion' in ('consultar', 'restaurar')
     and p->>'objetivo' in ('anterior', 'primera')
     and coalesce(p->>'origenId', '') ~ '^[A-Za-z0-9:_-]{1,200}$'
     and (not p ? 'version' or coalesce(p->>'version', '') ~ '^[A-Za-z0-9:_-]{1,200}$')
     and (not p ? 'otroDocumento' or coalesce(p->>'otroDocumento', '') ~ '^[A-Za-z0-9:_-]{1,200}$')
     and (not p ? 'previa' or coalesce(p->>'previa', '') ~ '^[A-Za-z0-9:_-]{1,200}$')
     and (not p ? 'varios' or jsonb_typeof(p->'varios') = 'boolean'), false)
$$;

revoke all on function public.aclaracion_version_valida(jsonb) from public, anon;
grant execute on function public.aclaracion_version_valida(jsonb) to authenticated, service_role;

create or replace function public.aclaracion_documento_valida(p jsonb)
returns boolean
language sql
immutable
set search_path = ''
as $$
  select coalesce(jsonb_typeof(p) = 'object'
     and not exists (select 1 from jsonb_object_keys(p) k where k not in ('instruccion', 'opciones'))
     and jsonb_typeof(p->'instruccion') = 'string'
     and char_length(p->>'instruccion') between 1 and 2000
     and jsonb_typeof(p->'opciones') = 'array'
     and jsonb_array_length(p->'opciones') between 2 and 100
     and not exists (
       select 1 from jsonb_array_elements(p->'opciones') o
        where jsonb_typeof(o) <> 'object'
           or exists (select 1 from jsonb_object_keys(o) k where k not in ('fuente', 'id', 'titulo'))
           or coalesce(o->>'fuente', '') not in ('conversacion', 'planeacion')
           or coalesce(o->>'id', '') !~ '^[A-Za-z0-9:_-]{1,200}$'
           or jsonb_typeof(o->'titulo') <> 'string'
           or char_length(o->>'titulo') > 300), false)
$$;

revoke all on function public.aclaracion_documento_valida(jsonb) from public, anon;
grant execute on function public.aclaracion_documento_valida(jsonb) to authenticated, service_role;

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
  -- fuentesConfirmadas: procedencia que la ruta ya validó (acervo, módulos,
  -- normativa, fuentes oficiales); se guarda en la MISMA inserción del mensaje
  -- (atómica con el turno). Forma acotada (fuentes_confirmadas_validas).
  -- residuales: defectos objetivos que el material definitivo conserva
  -- después de todas las reparaciones (metadata para la advertencia del
  -- docente; nunca texto de reactivos). Forma acotada y lista cerrada
  -- (residuales_material_validos).
  -- calidad: estado de la entrega que NO es un defecto (revisión no
  -- realizada, fuentes pedidas sin respaldo). Lista cerrada, sin texto ni
  -- contadores (calidad_entrega_valida).
  if p_contenido is not null and (
       jsonb_typeof(p_contenido) <> 'object'
       or exists (select 1 from jsonb_object_keys(p_contenido) k where k not in ('archivo', 'archivos', 'contenidoDocumento', 'versionDe', 'documentoOrigenId', 'restauraVersion', 'aclaracionVersion', 'aclaracionDocumento', 'presentacionesRef', 'fuentesConfirmadas', 'residuales', 'calidad', 'comentario'))
       or (p_contenido ? 'archivo' and jsonb_typeof(p_contenido->'archivo') <> 'object')
       or (p_contenido ? 'archivos' and jsonb_typeof(p_contenido->'archivos') <> 'array')
       or (p_contenido ? 'contenidoDocumento' and jsonb_typeof(p_contenido->'contenidoDocumento') <> 'string')
       or (p_contenido ? 'versionDe' and p_contenido ? 'documentoOrigenId')
       -- Un solo vínculo documental: versión nueva, archivo derivado o restauración.
       or (p_contenido ? 'restauraVersion' and (p_contenido ? 'versionDe' or p_contenido ? 'documentoOrigenId'))
       or (p_contenido ? 'restauraVersion' and coalesce(p_contenido->>'restauraVersion', '') !~ '^[A-Za-z0-9:_-]{1,200}$')
       -- Una aclaración no versiona ni deriva nada.
       or (p_contenido ? 'aclaracionVersion' and (p_contenido ? 'versionDe' or p_contenido ? 'documentoOrigenId' or p_contenido ? 'restauraVersion' or not public.aclaracion_version_valida(p_contenido->'aclaracionVersion')))
       or (p_contenido ? 'aclaracionDocumento' and (p_contenido ? 'versionDe' or p_contenido ? 'documentoOrigenId' or p_contenido ? 'restauraVersion' or p_contenido ? 'aclaracionVersion' or not public.aclaracion_documento_valida(p_contenido->'aclaracionDocumento')))
       or (p_contenido ? 'versionDe' and coalesce(p_contenido->>'versionDe', '') !~ '^[A-Za-z0-9:_-]{1,200}$')
       or (p_contenido ? 'documentoOrigenId' and coalesce(p_contenido->>'documentoOrigenId', '') !~ '^[A-Za-z0-9:_-]{1,200}$')
       or (p_contenido ? 'presentacionesRef' and not public.referencias_presentacion_validas(p_contenido->'presentacionesRef'))
       or (p_contenido ? 'fuentesConfirmadas' and not public.fuentes_confirmadas_validas(p_contenido->'fuentesConfirmadas'))
       or (p_contenido ? 'residuales' and not public.residuales_material_validos(p_contenido->'residuales'))
       or (p_contenido ? 'calidad' and not public.calidad_entrega_valida(p_contenido->'calidad'))
       or (p_contenido ? 'comentario' and (jsonb_typeof(p_contenido->'comentario') <> 'string' or char_length(p_contenido->>'comentario') not between 1 and 8000))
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
    -- Restauración (P2c): el destino es una versión o documento anterior de ESTA
    -- conversación y de ESTE docente; la raíz es la del destino (no se
    -- reescribe ni se borra ninguna versión: el mensaje solo la vuelve vigente).
    v_vinculo := coalesce(p_contenido->>'versionDe', p_contenido->>'documentoOrigenId', p_contenido->>'restauraVersion');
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
      if p_contenido ? 'versionDe' or p_contenido ? 'restauraVersion' then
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
    -- Aclaración: todos sus identificadores son mensajes del asistente de ESTA
    -- conversación y de ESTE docente.
    if p_contenido ? 'aclaracionVersion' and exists (
      select 1 from jsonb_each_text(p_contenido->'aclaracionVersion') e
       where e.key in ('origenId', 'version', 'otroDocumento', 'previa')
         and not exists (
           select 1 from public.mensajes_chat m
            where m.id = t.conversacion_id::text || ':' || e.value
              and m.conversacion_id = t.conversacion_id
              and m.docente_id = t.docente_id
              and m.rol = 'asistente')
    ) then
      raise exception 'aclaracion_invalida';
    end if;
    -- Aclaración sobre cuál documento: cada opción es un mensaje del asistente
    -- de ESTA conversación y docente, o una planeación confirmada (visible)
    -- de ESTE docente.
    if p_contenido ? 'aclaracionDocumento' and exists (
      select 1 from jsonb_array_elements(p_contenido->'aclaracionDocumento'->'opciones') o
       where not (case o->>'fuente'
         when 'conversacion' then exists (
           select 1 from public.mensajes_chat m
            where m.id = t.conversacion_id::text || ':' || (o->>'id')
              and m.conversacion_id = t.conversacion_id
              and m.docente_id = t.docente_id
              and m.rol = 'asistente')
         when 'planeacion' then exists (
           select 1 from public.planeaciones p
            where p.id::text = o->>'id'
              and p.docente_id = t.docente_id
              and p.version > 0)
         else false end)
    ) then
      raise exception 'aclaracion_invalida';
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
