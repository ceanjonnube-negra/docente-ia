-- Hito 4c — valoraciones pedagógicas versionadas (ValoracionPedagogicaV1),
-- individuales y grupales.
--
-- Agrega dos tablas (valoraciones y versión de privacidad por grupo), una
-- función de registro (solo servidor) y un trigger de privacidad en
-- inscripciones (solo actúa al BORRAR una inscripción; no cambia datos ni
-- otro comportamiento).
--
-- Identidades:
--   identidad_academica → estable: docente, grupo, ciclo, sujeto (inscripción
--                         o grupo), tipo y alcance. Agrupa el historial.
--   clave               → reutilización: identidad + huella de evidencias +
--                         versión de esquema + preferencias.
--   numero              → versión dentro de la clave (la última es la vigente
--                         de esa clave).
--   aplicable           → solo la última versión de la clave calculada con
--                         las evidencias ACTUALES. Ninguna fila es «actual»
--                         por sí misma: las demás son historial.
--
-- REVERSIÓN (no toca datos previos):
--   drop trigger valoraciones_pedagogicas_privacidad on public.inscripciones;
--   drop function public.valoraciones_pedagogicas_tras_borrar_inscripcion();
--   drop function public.registrar_valoracion_pedagogica(uuid, jsonb, uuid, bigint);
--   drop table public.valoraciones_pedagogicas;
--   drop table public.valoraciones_pedagogicas_privacidad;

begin;

-- ============================================================
-- PRECONDICIONES
-- ============================================================
do $$
begin
  if to_regclass('public.valoraciones_pedagogicas') is not null or to_regclass('public.valoraciones_pedagogicas_privacidad') is not null then
    raise exception 'PRECONDICION_FALLIDA: valoraciones_pedagogicas ya existe.';
  end if;
  if to_regclass('public.perfiles_docentes') is null or to_regclass('public.grupos') is null
     or to_regclass('public.ciclos_escolares') is null or to_regclass('public.alumnos') is null
     or to_regclass('public.inscripciones') is null or to_regclass('public.periodos_evaluacion') is null then
    raise exception 'PRECONDICION_FALLIDA: faltan tablas referenciadas.';
  end if;
  if exists (select 1 from pg_catalog.pg_trigger where tgrelid = 'public.inscripciones'::regclass and tgname = 'valoraciones_pedagogicas_privacidad') then
    raise exception 'PRECONDICION_FALLIDA: el trigger de privacidad ya existe.';
  end if;
end;
$$;

-- ============================================================
-- 1. Tabla
-- ============================================================
create table public.valoraciones_pedagogicas (
  id uuid primary key default gen_random_uuid(),
  -- Bajas autorizadas: al eliminar la cuenta, grupo, ciclo, alumno,
  -- inscripción o periodo se eliminan también sus valoraciones.
  docente_id uuid not null references public.perfiles_docentes(id) on delete cascade,
  grupo_id uuid not null references public.grupos(id) on delete cascade,
  ciclo_escolar_id uuid not null references public.ciclos_escolares(id) on delete cascade,
  alumno_id uuid null references public.alumnos(id) on delete cascade,
  inscripcion_id uuid null references public.inscripciones(id) on delete cascade,
  tipo text not null check (tipo in ('ficha_descriptiva', 'reporte_individual', 'reporte_grupal')),
  alcance_tipo text not null check (alcance_tipo in ('ciclo', 'periodo', 'sin_periodo')),
  periodo_id uuid null references public.periodos_evaluacion(id) on delete cascade,
  identidad_academica text not null generated always as (
    docente_id::text || ':' || grupo_id::text || ':' || ciclo_escolar_id::text || ':'
    || coalesce(inscripcion_id::text, 'grupo') || ':' || tipo || ':' || alcance_tipo || ':' || coalesce(periodo_id::text, '-')
  ) stored,
  clave text not null check (clave ~ '^[0-9a-f]{64}$'),
  huella_evidencias text not null check (huella_evidencias ~ '^[0-9a-f]{64}$'),
  version_esquema integer not null check (version_esquema >= 1),
  numero integer not null check (numero >= 1),
  -- Autoría:
  --   generada               → redactada por IA;
  --   ajuste_docente         → redactada por IA siguiendo una indicación del docente;
  --   edicion_docente        → corregida directamente por el docente;
  --   revision_docente       → revisada y aceptada por el docente sin cambios;
  --   evidencia_insuficiente → explicación determinista (sin IA).
  origen text not null check (origen in ('generada', 'ajuste_docente', 'edicion_docente', 'revision_docente', 'evidencia_insuficiente')),
  basada_en_id uuid null references public.valoraciones_pedagogicas(id) on delete set null,
  estado text not null check (estado in ('completa', 'evidencia_insuficiente')),
  -- Solo la valoración (interpretaciones y recomendaciones con referencias
  -- a evidencias). Las evidencias académicas originales no se copian.
  contenido jsonb not null,
  creada_en timestamptz not null default now(),

  constraint valoraciones_sujeto_check check (
    (tipo = 'reporte_grupal' and alumno_id is null and inscripcion_id is null)
    or (tipo <> 'reporte_grupal' and alumno_id is not null and inscripcion_id is not null)
  ),
  constraint valoraciones_periodo_check check ((alcance_tipo = 'periodo') = (periodo_id is not null)),
  constraint valoraciones_estado_check check ((origen = 'evidencia_insuficiente') = (estado = 'evidencia_insuficiente')),
  constraint valoraciones_base_check check (origen not in ('generada', 'evidencia_insuficiente') or basada_en_id is null),
  -- Cada comparación con coalesce(..., false): una propiedad ausente o de
  -- otro tipo hace fallar la restricción (nunca la aprueba por NULL).
  constraint valoraciones_contenido_check check (
    jsonb_typeof(contenido) = 'object'
    and coalesce(contenido->'version' = to_jsonb(version_esquema), false)
    and coalesce(contenido->'clave' = to_jsonb(clave), false)
    and coalesce(contenido->'numero' = to_jsonb(numero), false)
    and coalesce(contenido->'origen' = to_jsonb(origen), false)
    and coalesce(contenido->'estado' = to_jsonb(estado), false)
    and coalesce(contenido->'identidad'->'tipo' = to_jsonb(tipo), false)
    and coalesce(contenido->'identidad'->'huellaEvidencias' = to_jsonb(huella_evidencias), false)
    and coalesce(jsonb_typeof(contenido->'evidencias') = 'array', false)
    and coalesce(jsonb_typeof(contenido->'suficiencia') = 'object', false)
    and coalesce(jsonb_typeof(contenido->'interpretaciones') = 'object', false)
    and coalesce(jsonb_typeof(contenido->'recomendaciones') = 'object', false)
  ),
  -- Una fila por versión; su índice resuelve la valoración aplicable
  -- (docente_id, clave, numero).
  constraint valoraciones_version_unica unique (docente_id, clave, numero)
);

-- Historial de una identidad académica (Chat, seguimiento).
create index valoraciones_pedagogicas_historial on public.valoraciones_pedagogicas (identidad_academica, creada_en desc);
-- Privacidad grupal: borrado por grupo y ciclo.
create index valoraciones_pedagogicas_grupo on public.valoraciones_pedagogicas (grupo_id, ciclo_escolar_id) where tipo = 'reporte_grupal';

-- Versión de privacidad por grupo y ciclo: aumenta cada vez que se borra
-- una inscripción. El servidor la lee ANTES de tomar las evidencias de una
-- valoración grupal y la entrega al registrarla; si cambió durante la
-- generación, el resultado se rechaza (no reintroduce datos de un alumno
-- eliminado). Sin datos personales.
-- Clave primaria propia y UNIQUE(grupo, ciclo): con la clave primaria
-- compuesta por las dos llaves foráneas, PostgREST tomaba esta tabla como
-- intermedia (many-to-many) entre grupos y ciclos_escolares y volvía
-- ambigua la relación canónica grupos → ciclos_escolares (PGRST201). Se
-- conservan ambas llaves foráneas, sus cascadas y el ON CONFLICT.
create table public.valoraciones_pedagogicas_privacidad (
  id uuid primary key default gen_random_uuid(),
  grupo_id uuid not null references public.grupos(id) on delete cascade,
  ciclo_escolar_id uuid not null references public.ciclos_escolares(id) on delete cascade,
  version bigint not null default 0 check (version >= 0),
  actualizada_en timestamptz not null default now(),
  constraint valoraciones_pedagogicas_privacidad_grupo_ciclo_unico unique (grupo_id, ciclo_escolar_id)
);
alter table public.valoraciones_pedagogicas_privacidad enable row level security;
revoke all on public.valoraciones_pedagogicas_privacidad from public, anon, authenticated, service_role;
grant select on public.valoraciones_pedagogicas_privacidad to service_role;

-- ============================================================
-- 2. Permisos y RLS
--    Lectura: cada docente, solo lo suyo. Escritura: únicamente con la
--    función de registro, que solo ejecuta el servidor (service_role)
--    después de autenticar al docente y validar la valoración.
-- ============================================================
alter table public.valoraciones_pedagogicas enable row level security;

create policy "Docente lee sus valoraciones" on public.valoraciones_pedagogicas
  for select to authenticated using (docente_id = auth.uid());

revoke all on public.valoraciones_pedagogicas from public, anon, authenticated, service_role;
grant select on public.valoraciones_pedagogicas to authenticated;
-- service_role: lectura y eliminación autorizada; nunca inserta ni edita directo.
grant select, delete on public.valoraciones_pedagogicas to service_role;

-- ============================================================
-- 3. Registro controlado (única vía de escritura)
--    p_docente_id: el docente autenticado por el servidor.
--    p_contenido:  ValoracionPedagogicaV1 ya validada por el servidor; las
--                  columnas se derivan de ella (no hay copias que puedan
--                  contradecirse).
--    p_version_privacidad: obligatoria en valoraciones grupales; la versión
--                  de privacidad leída antes de tomar las evidencias.
--    Respuesta: { resultado: registrada | existente | desactualizada, valoracion }.
-- ============================================================
create function public.registrar_valoracion_pedagogica(p_docente_id uuid, p_contenido jsonb, p_basada_en_id uuid default null, p_version_privacidad bigint default null)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_id jsonb := p_contenido->'identidad';
  v_fila public.valoraciones_pedagogicas;
  v_base public.valoraciones_pedagogicas;
  v_existente public.valoraciones_pedagogicas;
  v_ultimo integer;
  v_privacidad bigint;
begin
  if p_docente_id is null or jsonb_typeof(p_contenido) is distinct from 'object' or jsonb_typeof(v_id) is distinct from 'object' then
    raise exception 'VALORACION_INVALIDA: contenido o identidad ausentes.';
  end if;
  if (v_id->>'docenteId') is distinct from p_docente_id::text then
    raise exception 'VALORACION_INVALIDA: la valoración no pertenece al docente.';
  end if;

  v_fila.docente_id := p_docente_id;
  v_fila.grupo_id := (v_id->>'grupoId')::uuid;
  v_fila.ciclo_escolar_id := (v_id->>'cicloEscolarId')::uuid;
  v_fila.tipo := v_id->>'tipo';
  v_fila.alcance_tipo := v_id->'alcance'->>'tipo';
  v_fila.periodo_id := case when v_fila.alcance_tipo = 'periodo' then (v_id->'alcance'->>'id')::uuid end;
  if v_id->'sujeto'->>'tipo' = 'alumno' then
    v_fila.alumno_id := (v_id->'sujeto'->>'alumnoId')::uuid;
    v_fila.inscripcion_id := (v_id->'sujeto'->>'inscripcionId')::uuid;
  elsif (v_id->'sujeto'->>'tipo') is distinct from 'grupo' then
    raise exception 'VALORACION_INVALIDA: sujeto desconocido.';
  end if;
  v_fila.clave := p_contenido->>'clave';
  v_fila.huella_evidencias := v_id->>'huellaEvidencias';
  v_fila.version_esquema := (p_contenido->>'version')::integer;
  v_fila.origen := p_contenido->>'origen';
  v_fila.estado := p_contenido->>'estado';

  -- Integridad cruzada del contexto académico.
  if not exists (select 1 from public.grupos g where g.id = v_fila.grupo_id and g.docente_id = p_docente_id and g.ciclo_escolar_id = v_fila.ciclo_escolar_id) then
    raise exception 'VALORACION_INVALIDA: el grupo no pertenece al docente o al ciclo.';
  end if;
  if v_fila.inscripcion_id is not null and not exists (
    select 1 from public.inscripciones i where i.id = v_fila.inscripcion_id and i.grupo_id = v_fila.grupo_id and i.alumno_id = v_fila.alumno_id and i.ciclo_escolar_id = v_fila.ciclo_escolar_id) then
    raise exception 'VALORACION_INVALIDA: la inscripción no corresponde al alumno, grupo y ciclo.';
  end if;
  if v_fila.periodo_id is not null and not exists (
    select 1 from public.periodos_evaluacion p where p.id = v_fila.periodo_id and p.ciclo_escolar_id = v_fila.ciclo_escolar_id and p.docente_id = p_docente_id) then
    raise exception 'VALORACION_INVALIDA: el periodo no pertenece al docente o al ciclo.';
  end if;

  -- Privacidad grupal: mismo candado que el trigger de borrado de
  -- inscripciones, de modo que un borrado concurrente o se aplica antes (y
  -- aquí se detecta el cambio de versión) o después (y elimina esta fila).
  if v_fila.tipo = 'reporte_grupal' then
    if p_version_privacidad is null then
      raise exception 'VALORACION_INVALIDA: falta la versión de privacidad del grupo.';
    end if;
    perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('privacidad:' || v_fila.grupo_id::text || ':' || v_fila.ciclo_escolar_id::text, 0));
    select pv.version into v_privacidad from public.valoraciones_pedagogicas_privacidad pv
     where pv.grupo_id = v_fila.grupo_id and pv.ciclo_escolar_id = v_fila.ciclo_escolar_id;
    if coalesce(v_privacidad, 0) <> p_version_privacidad then
      raise exception using errcode = 'serialization_failure', message = 'VALORACION_PRIVACIDAD_CAMBIO: se eliminaron datos del grupo durante la generación.';
    end if;
  end if;

  -- Serializa la misma clave (transacción breve: la IA ya terminó).
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(p_docente_id::text || ':' || v_fila.clave, 0));
  select * into v_existente from public.valoraciones_pedagogicas v
   where v.docente_id = p_docente_id and v.clave = v_fila.clave order by v.numero desc limit 1;
  v_ultimo := v_existente.numero;

  if v_fila.origen in ('generada', 'evidencia_insuficiente') then
    if p_basada_en_id is not null then
      raise exception 'VALORACION_INVALIDA: una valoración inicial no tiene base.';
    end if;
    -- Otra solicitud la registró primero: se devuelve la existente
    -- (idempotente), solo si es del mismo contexto académico completo.
    if v_ultimo is not null then
      if v_existente.grupo_id <> v_fila.grupo_id or v_existente.ciclo_escolar_id <> v_fila.ciclo_escolar_id
         or v_existente.inscripcion_id is distinct from v_fila.inscripcion_id or v_existente.alumno_id is distinct from v_fila.alumno_id
         or v_existente.tipo <> v_fila.tipo or v_existente.alcance_tipo <> v_fila.alcance_tipo
         or v_existente.periodo_id is distinct from v_fila.periodo_id or v_existente.huella_evidencias <> v_fila.huella_evidencias
         or v_existente.version_esquema <> v_fila.version_esquema then
        raise exception 'VALORACION_INVALIDA: la clave corresponde a otro contexto académico.';
      end if;
      return jsonb_build_object('resultado', 'existente', 'valoracion', v_existente.contenido);
    end if;
    v_fila.numero := 1;
  else
    select * into v_base from public.valoraciones_pedagogicas v where v.id = p_basada_en_id;
    -- La base debe compartir el contexto académico completo y las mismas
    -- evidencias, esquema y preferencias (misma clave).
    if v_base.id is null or v_base.docente_id <> p_docente_id or v_base.grupo_id <> v_fila.grupo_id
       or v_base.ciclo_escolar_id <> v_fila.ciclo_escolar_id or v_base.inscripcion_id is distinct from v_fila.inscripcion_id
       or v_base.alumno_id is distinct from v_fila.alumno_id or v_base.tipo <> v_fila.tipo
       or v_base.alcance_tipo <> v_fila.alcance_tipo or v_base.periodo_id is distinct from v_fila.periodo_id
       or v_base.clave <> v_fila.clave or v_base.huella_evidencias <> v_fila.huella_evidencias
       or v_base.version_esquema <> v_fila.version_esquema then
      raise exception 'VALORACION_INVALIDA: la versión base no corresponde al mismo contexto académico.';
    end if;
    if v_base.estado <> 'completa' or v_fila.estado <> 'completa' then
      raise exception 'VALORACION_INVALIDA: solo se ajustan valoraciones completas.';
    end if;
    if v_base.numero <> v_ultimo then
      return jsonb_build_object('resultado', 'desactualizada', 'valoracion', v_existente.contenido);
    end if;
    -- Aceptación sin cambios: el texto debe ser idéntico al de la base.
    if v_fila.origen = 'revision_docente' and (
         (p_contenido->'interpretaciones') is distinct from (v_base.contenido->'interpretaciones')
      or (p_contenido->'recomendaciones') is distinct from (v_base.contenido->'recomendaciones')) then
      raise exception 'VALORACION_INVALIDA: una revisión sin cambios no puede modificar el texto.';
    end if;
    v_fila.numero := v_ultimo + 1;
    v_fila.basada_en_id := v_base.id;
  end if;

  v_fila.contenido := p_contenido
    || jsonb_build_object('numero', v_fila.numero,
                          'basadaEn', case when v_fila.basada_en_id is null then 'null'::jsonb
                                           else jsonb_build_object('clave', v_base.clave, 'numero', v_base.numero) end);

  insert into public.valoraciones_pedagogicas
    (docente_id, grupo_id, ciclo_escolar_id, alumno_id, inscripcion_id, tipo, alcance_tipo, periodo_id,
     clave, huella_evidencias, version_esquema, numero, origen, basada_en_id, estado, contenido)
  values
    (v_fila.docente_id, v_fila.grupo_id, v_fila.ciclo_escolar_id, v_fila.alumno_id, v_fila.inscripcion_id, v_fila.tipo, v_fila.alcance_tipo, v_fila.periodo_id,
     v_fila.clave, v_fila.huella_evidencias, v_fila.version_esquema, v_fila.numero, v_fila.origen, v_fila.basada_en_id, v_fila.estado, v_fila.contenido)
  returning * into v_fila;

  return jsonb_build_object('resultado', 'registrada', 'valoracion', v_fila.contenido);
end;
$$;

revoke all on function public.registrar_valoracion_pedagogica(uuid, jsonb, uuid, bigint) from public, anon, authenticated;
grant execute on function public.registrar_valoracion_pedagogica(uuid, jsonb, uuid, bigint) to service_role;

-- ============================================================
-- 4. Privacidad grupal
--    Una valoración grupal no guarda alumnos, pero se deriva de sus datos.
--    Al BORRAR una inscripción (baja de datos personales; la baja escolar
--    ordinaria solo registra fecha_baja y no borra), se eliminan las
--    valoraciones grupales de ese grupo y ciclo y aumenta su versión de
--    privacidad (rechaza generaciones en curso). Se regeneran desde las
--    evidencias actuales cuando se necesiten. Las individuales se eliminan
--    por cascada.
-- ============================================================
create function public.valoraciones_pedagogicas_tras_borrar_inscripcion()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('privacidad:' || old.grupo_id::text || ':' || old.ciclo_escolar_id::text, 0));
  -- Si el grupo o el ciclo se están borrando en esta misma operación, no hay
  -- versión que registrar (sus filas se eliminan por cascada).
  if exists (select 1 from public.grupos g where g.id = old.grupo_id)
     and exists (select 1 from public.ciclos_escolares c where c.id = old.ciclo_escolar_id) then
    insert into public.valoraciones_pedagogicas_privacidad as pv (grupo_id, ciclo_escolar_id, version)
    values (old.grupo_id, old.ciclo_escolar_id, 1)
    on conflict (grupo_id, ciclo_escolar_id) do update set version = pv.version + 1, actualizada_en = now();
  end if;
  delete from public.valoraciones_pedagogicas v
   where v.tipo = 'reporte_grupal' and v.grupo_id = old.grupo_id and v.ciclo_escolar_id = old.ciclo_escolar_id;
  return null;
end;
$$;

revoke all on function public.valoraciones_pedagogicas_tras_borrar_inscripcion() from public, anon, authenticated, service_role;

create trigger valoraciones_pedagogicas_privacidad
  after delete on public.inscripciones
  for each row execute function public.valoraciones_pedagogicas_tras_borrar_inscripcion();

commit;
