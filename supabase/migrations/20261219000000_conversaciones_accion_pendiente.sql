-- Acción pendiente de confirmación en una conversación del Chat IA.
--
-- Hoy solo 'actualizar_perfil': el Chat nunca modifica el perfil docente sin
-- confirmación explícita (lib/chat/perfilDocenteChat.ts). La propuesta se
-- guarda aquí con su huella y vencimiento; solo un «sí» que responde de
-- inmediato a ESA propuesta, en ESTA conversación y dentro del plazo, la
-- aplica. Solo el servidor (service_role) escribe esta columna: el
-- disparador rechaza cualquier cambio hecho con la sesión del docente o
-- anónima (no basta un permiso de columna, porque authenticated tiene UPDATE
-- sobre la tabla). Sin contenido libre: tipo, grado, grupo, huella y
-- vencimiento.

begin;

alter table public.conversaciones_chat
  add column accion_pendiente jsonb check (
    accion_pendiente is null or (
      jsonb_typeof(accion_pendiente) = 'object'
      and accion_pendiente->>'tipo' = 'actualizar_perfil'
      and (accion_pendiente->>'grado' is null or accion_pendiente->>'grado' in ('1°', '2°', '3°', '4°', '5°', '6°'))
      and (accion_pendiente->>'grupo' is null or accion_pendiente->>'grupo' in ('A', 'B', 'C', 'D', 'E'))
      and coalesce(accion_pendiente->>'huella', '') ~ '^[0-9a-f]{64}$'
      and (accion_pendiente->>'expira_en') is not null
      and pg_column_size(accion_pendiente) < 1024
    )
  );

create function public.conversaciones_accion_pendiente_solo_servidor()
returns trigger language plpgsql set search_path = '' as $$
begin
  if current_user in ('authenticated', 'anon') and (
       (tg_op = 'INSERT' and new.accion_pendiente is not null)
    or (tg_op = 'UPDATE' and new.accion_pendiente is distinct from old.accion_pendiente)
  ) then
    raise exception 'accion_pendiente_solo_servidor';
  end if;
  return new;
end;
$$;

create trigger conversaciones_accion_pendiente_solo_servidor
  before insert or update of accion_pendiente on public.conversaciones_chat
  for each row execute function public.conversaciones_accion_pendiente_solo_servidor();

commit;
