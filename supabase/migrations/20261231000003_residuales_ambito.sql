-- ============================================================
-- Migración: residuales con ÁMBITO opcional (lector estructural por ámbitos).
--
-- La numeración visible es única DENTRO de cada sección numerada (ámbito);
-- un reinicio entre secciones es legítimo («INSTRUCCIONES 1–4», «PREGUNTAS
-- 1–4»). Cuando el número de un reactivo se repite en otra sección, su
-- residual lleva el ámbito que lo contiene para seguir siendo inequívoco:
--   { "reactivo": 2, "defecto": "...", "ambito": 2 }
-- Sin «ambito» el contrato es el anterior (el número identifica al reactivo).
--
-- Cambio mínimo y aditivo: solo se vuelve a crear
-- public.residuales_material_validos (completar_turno_chat ya la invoca):
--   - claves CERRADAS: reactivo, defecto y, opcional, ambito;
--   - ambito: entero 1..99 y solo con un reactivo numérico (nunca en un
--     residual de todo el material);
--   - misma lista cerrada de defectos (ninguno nuevo);
--   - el resultado se cierra en false (coalesce): una estructura incompleta
--     nunca da NULL ni se acepta (mismo cierre que 20261231000002).
-- Firma, autenticación (solo service_role), pertenencia, idempotencia,
-- atomicidad y los demás controles de completar_turno_chat no cambian. Los
-- datos existentes no se tocan: todo residual válido antes sigue siéndolo.
-- Rollback: volver a crear residuales_material_validos de 20261230000000.
-- Requiere 20261230000000.
-- Alcance autorizado: PostgreSQL local. NO E2E ni Production todavía.
-- ============================================================

begin;

create or replace function public.residuales_material_validos(p jsonb)
returns boolean
language sql
immutable
set search_path = ''
as $$
  select coalesce(jsonb_typeof(p) = 'array'
     and jsonb_array_length(p) between 1 and 60
     and length(p::text) <= 4000
     and not exists (
       select 1 from jsonb_array_elements(p) r
        where jsonb_typeof(r) <> 'object'
           or exists (select 1 from jsonb_object_keys(r) k where k not in ('reactivo', 'defecto', 'ambito'))
           or not (r ? 'reactivo' and r ? 'defecto')
           or not (jsonb_typeof(r->'reactivo') = 'null' or (jsonb_typeof(r->'reactivo') = 'number' and (r->>'reactivo') ~ '^[1-9][0-9]?$'))
           or (r ? 'ambito' and not (jsonb_typeof(r->'ambito') = 'number' and coalesce(r->>'ambito', '') ~ '^[1-9][0-9]?$' and jsonb_typeof(r->'reactivo') = 'number'))
           or coalesce(r->>'defecto', '') not in (
                'bloque_duplicado', 'letras_repetidas', 'opcion_vacia', 'denominador_cero', 'opcion_autocorregida', 'clave_sin_opcion', 'numeracion_duplicada', 'cantidad_opciones',
                'multiples_correctas', 'sin_opcion_correcta', 'clave_incorrecta', 'opciones_equivalentes', 'respuesta_incorrecta', 'procedimiento_incorrecto', 'operacion_incorrecta', 'respuesta_inconsistente_con_operacion',
                'puntaje_incoherente', 'escala_fuera_de_rango', 'escala_con_huecos', 'escala_traslapada', 'escala_incompleta',
                'texto_mezclado', 'afirmacion_dudosa',
                'distractor_condicionado',
                'recurso_ausente')
     ), false);
$$;

revoke all on function public.residuales_material_validos(jsonb) from public, anon;
grant execute on function public.residuales_material_validos(jsonb) to authenticated, service_role;

commit;
