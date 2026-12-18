-- Indicadores de caché de Nivel 0 (solo lectura, sobre uso_ia_chat).
-- Ejecutar dentro de `begin transaction read only` (el pooler ignora
-- PGOPTIONS). Ventana: últimos :dias días (por omisión 14).
--
-- La caché de las instrucciones de Nivel 0 es la misma para todos los
-- docentes de un workspace de Anthropic: lo que decide 5 min vs 1 h es la
-- pausa entre llamadas consecutivas de CUALQUIER docente.
--   pausa ≤ 5 min      → ambas duraciones leen (0.1×)
--   5 min < pausa ≤ 60 → 5 min escribe (1.25×); 1 h lee (0.1×)
--   pausa > 60 min     → ambas escriben (5 min 1.25×; 1 h 2×)
-- 1 h conviene si (pausas de 5–60) / (pausas > 60) > 0.652
-- (ahorro 1.15× por cada una frente a recargo 0.75× por cada otra).
--
-- Excluidas de todo indicador económico (se conservan como evidencia):
-- las filas de la evaluación de Nivel 0 (ruta 'evaluacion_nivel0', docente
-- 00000000-…-000000000000; no son tráfico real). Entre ellas, la corrida
-- 'eval-n0-20261218-haiku' (filas 'eval-n0-20261218-haiku',
-- '…-haiku-S01' y '…-haiku-S02') quedó con modelo claude-sonnet-4-6 y costo
-- de Sonnet aunque la llamada fue a Haiku 5.5 (error de contabilidad ya
-- corregido): su costo registrado NO es real.

with llamadas as (
  select creado_en, docente_id, tokens_cache_escritura, tokens_cache_lectura,
         tokens_cache_escritura + tokens_cache_lectura as prefijo,
         extract(epoch from creado_en - lag(creado_en) over (order by creado_en)) / 60 as pausa_min,
         lag(docente_id) over (order by creado_en) as docente_anterior
    from public.uso_ia_chat
   where tipo = 'clasificacion' and estado = 'ok' and ruta <> 'evaluacion_nivel0'
     and creado_en > now() - make_interval(days => coalesce(nullif(current_setting('indicadores.dias', true), '')::int, 14))
),
simulado as (
  select *,
    case when pausa_min is not null and pausa_min <= 5 then 0.3 else 3.75 end * prefijo / 1e6 as usd_5m,
    case when pausa_min is not null and pausa_min <= 60 then 0.3 else 6.0 end * prefijo / 1e6 as usd_1h
    from llamadas where prefijo > 0
)
select
  count(*) as llamadas,
  count(*) filter (where tokens_cache_escritura > 0) as escrituras_reales,
  count(*) filter (where tokens_cache_lectura > 0) as lecturas_reales,
  count(*) filter (where pausa_min <= 5) as pausas_hasta_5,
  count(*) filter (where pausa_min > 5 and pausa_min <= 60) as pausas_5_a_60,
  count(*) filter (where pausa_min > 60 or pausa_min is null) as pausas_mas_60,
  round(sum(usd_5m)::numeric, 4) as prefijo_usd_5m,
  round(sum(usd_1h)::numeric, 4) as prefijo_usd_1h,
  -- Evidencia de reutilización ENTRE docentes: lectura real cuya llamada
  -- previa (≤ 5 min) fue de otro docente.
  count(*) filter (where tokens_cache_lectura > 0 and pausa_min <= 5 and docente_anterior <> docente_id) as lecturas_tras_otro_docente,
  count(distinct docente_id) as docentes
from simulado;
