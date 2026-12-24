-- ============================================================
-- Migración: la lista CERRADA de residuales del material agrega
--   distractor_condicionado (opción que NO es la clave y repite la
--                            respuesta correcta con una condición añadida
--                            ajena al problema, p. ej. «4/8 — pero solo
--                            si…» frente a 1/2). Lo confirma una
--                            verificación semántica; la capa determinista
--                            solo emite señales, nunca este residual.
--
-- Cambio mínimo: solo se vuelve a crear public.residuales_material_validos,
-- que completar_turno_chat ya invoca. La firma, la autenticación (solo
-- service_role), la pertenencia, la idempotencia, fuentesConfirmadas y el
-- contrato atómico de completar_turno_chat no cambian. Los datos existentes
-- no se tocan (la lista solo crece).
-- Rollback: volver a crear residuales_material_validos de 20261227000000.
-- Requiere 20261227000000.
-- Alcance autorizado: PostgreSQL local. NO E2E ni Production todavía.
-- ============================================================

begin;

create or replace function public.residuales_material_validos(p jsonb)
returns boolean
language sql
immutable
set search_path = ''
as $$
  select jsonb_typeof(p) = 'array'
     and jsonb_array_length(p) between 1 and 60
     and length(p::text) <= 4000
     and not exists (
       select 1 from jsonb_array_elements(p) r
        where jsonb_typeof(r) <> 'object'
           or exists (select 1 from jsonb_object_keys(r) k where k not in ('reactivo', 'defecto'))
           or not (r ? 'reactivo' and r ? 'defecto')
           or not (jsonb_typeof(r->'reactivo') = 'null' or (jsonb_typeof(r->'reactivo') = 'number' and (r->>'reactivo') ~ '^[1-9][0-9]?$'))
           or coalesce(r->>'defecto', '') not in (
                'bloque_duplicado', 'letras_repetidas', 'opcion_vacia', 'denominador_cero', 'opcion_autocorregida', 'clave_sin_opcion', 'numeracion_duplicada', 'cantidad_opciones',
                'multiples_correctas', 'sin_opcion_correcta', 'clave_incorrecta', 'opciones_equivalentes', 'respuesta_incorrecta', 'procedimiento_incorrecto', 'operacion_incorrecta', 'respuesta_inconsistente_con_operacion',
                'puntaje_incoherente', 'escala_fuera_de_rango', 'escala_con_huecos', 'escala_traslapada', 'escala_incompleta',
                'texto_mezclado', 'afirmacion_dudosa',
                'distractor_condicionado')
     );
$$;

revoke all on function public.residuales_material_validos(jsonb) from public, anon;
grant execute on function public.residuales_material_validos(jsonb) to authenticated, service_role;

commit;
