-- Ensayo REVERSIBLE de la confirmación atómica del perfil (M02) contra una
-- base real: todo corre dentro de una transacción que termina en rollback.
-- Uso: begin; <migración 20261220000000 sin begin/commit>; este archivo con
-- __C__ (conversación del docente), __D__ (docente), __H1__ y __H2__ (dos
-- huellas sha256) sustituidos. Escenarios: doble confirmación, sustitución,
-- fallo de escritura (rollback), cancelación y confirmación, mismo texto.
alter table public.perfiles_docentes add constraint ensayo_falla_5 check (grado is distinct from '5°') not valid;
create temp table _r (k text, v text); grant all on _r to authenticated;
select set_config('request.jwt.claims', json_build_object('sub','__D__','role','authenticated')::text, true);
select 'perfil_inicial=' || coalesce(grado,'∅') || ' ' || coalesce(grupo,'∅') from public.perfiles_docentes where id='__D__';
set local role authenticated;
do $$ declare a uuid; b uuid; r1 text; r2 text; g text; begin
  -- 1. Dos confirmaciones de la misma propuesta: una sola aplicación.
  a := public.perfil_proponer_cambio('__C__', '4°', 'B', '__H1__');
  r1 := public.perfil_confirmar_cambio('__C__', a, '__H1__'); r2 := public.perfil_confirmar_cambio('__C__', a, '__H1__');
  select grado||' '||grupo into g from public.perfiles_docentes where id='__D__';
  raise notice '1 doble confirmación: % / % ; perfil=%', r1, r2, g;
  -- 2. Sustitución: una confirmación de la propuesta anterior no aplica ni borra la nueva.
  a := public.perfil_proponer_cambio('__C__', '3°', 'A', '__H2__'); b := public.perfil_proponer_cambio('__C__', '6°', 'E', '__H2__');
  r1 := public.perfil_confirmar_cambio('__C__', a, '__H2__');
  raise notice '2 sustitución: confirmar anterior=% ; pendiente sigue siendo la nueva=%', r1, (select accion_pendiente->>'id' = b::text from public.conversaciones_chat where id='__C__');
  -- 4. Cancelación y luego confirmación de la misma: no aplica.
  r1 := public.perfil_cancelar_cambio('__C__', b, '__H2__'); r2 := public.perfil_confirmar_cambio('__C__', b, '__H2__');
  select grado||' '||grupo into g from public.perfiles_docentes where id='__D__';
  raise notice '4 cancelar→confirmar: % / % ; perfil=% (sigue 4° B)', r1, r2, g;
  -- 5. Propuestas sucesivas con el mismo texto (misma huella): solo la vigente.
  a := public.perfil_proponer_cambio('__C__', '2°', 'C', '__H1__'); b := public.perfil_proponer_cambio('__C__', '2°', 'C', '__H1__');
  r1 := public.perfil_confirmar_cambio('__C__', a, '__H1__'); r2 := public.perfil_confirmar_cambio('__C__', b, '__H1__');
  raise notice '5 mismo texto: anterior=% vigente=% ; ids distintos=%', r1, r2, a <> b;
  -- Cancelación con huella equivocada: no cancela.
  a := public.perfil_proponer_cambio('__C__', '1°', 'A', '__H1__');
  raise notice '   cancelar con otra huella=% ; sigue pendiente=%', public.perfil_cancelar_cambio('__C__', a, '__H2__'), (select accion_pendiente is not null from public.conversaciones_chat where id='__C__');
  perform public.perfil_cancelar_cambio('__C__', a, '__H1__');
end $$;
do $$ declare a uuid; g text; begin
  -- 3. Fallo de escritura: rollback completo, la propuesta sigue pendiente.
  a := public.perfil_proponer_cambio('__C__', '5°', 'A', '__H2__');
  begin
    perform public.perfil_confirmar_cambio('__C__', a, '__H2__');
    raise notice '3 MAL: no falló';
  exception when check_violation then
    select grado||' '||grupo into g from public.perfiles_docentes where id='__D__';
    raise notice '3 fallo de escritura: revertido; perfil=% ; propuesta sigue pendiente=%', g, (select accion_pendiente->>'id' = a::text from public.conversaciones_chat where id='__C__');
  end;
end $$;
do $$ begin perform 1 from public.conversaciones_chat where id='__C__' and accion_pendiente is not null; update public.conversaciones_chat set accion_pendiente = null where id='__C__'; raise notice 'MAL: escritura directa permitida'; exception when insufficient_privilege or raise_exception then raise notice 'escritura directa de la sesión: rechazada'; end $$;
reset role;
set local role anon;
do $$ begin perform public.perfil_confirmar_cambio('__C__', gen_random_uuid(), 'x'); raise notice 'MAL anon'; exception when insufficient_privilege then raise notice 'anon: sin permiso de ejecución'; end $$;
reset role;
select 'otros_datos: inscripciones_activas=' || (select count(*) from public.inscripciones i join public.grupos g on g.id=i.grupo_id where g.docente_id='__D__' and i.estatus='activo') || ' grupos=' || (select count(*) from public.grupos where docente_id='__D__');
rollback;
select 'tras_rollback: funciones=' || (select count(*) from pg_proc where proname like 'perfil_%_cambio') || ' perfil=' || (select coalesce(grado,'∅')||' '||coalesce(grupo,'∅') from public.perfiles_docentes where id='__D__');
