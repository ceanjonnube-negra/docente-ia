-- Indicadores operativos de la vigilancia oficial (SOLO LECTURA, sin IA).
-- Ejecutar dentro de una transacción de solo lectura, p. ej.:
--   psql … -c "begin transaction read only" -f scripts/vigilancia/indicadores.sql -c "rollback"
-- No muestra contenido de docentes: solo estados, conteos y costos centrales.

-- 1. Fuentes: última corrida, estado, marca de agua y error.
select 'fuente' as indicador, fuente, estado, marca_agua, ultima_inicio, ultima_fin,
       (lease_hasta is not null and lease_hasta > now()) as lease_vigente, left(coalesce(ultimo_error, ''), 120) as ultimo_error, contadores
  from public.vigilancia_ejecuciones order by fuente;

-- 2. Novedades por estado central (cola de triaje, análisis y revisión).
select 'novedades' as indicador, estado_central, count(*) as total,
       count(*) filter (where detectada_en > now() - interval '24 hours') as ultimas_24h
  from public.novedades_oficiales group by estado_central order by estado_central;

-- 3. Consumo de IA del mes (zona de México): gasto, reservas abiertas y llamadas por proceso y modelo.
select 'consumo_mes' as indicador, proceso, modelo, estado, count(*) as llamadas, round(sum(costo_usd), 6) as costo_usd,
       round(sum(costo_reservado_usd) filter (where estado = 'reservada'), 6) as reservado_abierto_usd
  from public.vigilancia_consumo_ia
 where date_trunc('month', dia) = date_trunc('month', (now() at time zone 'America/Mexico_City')::date)
 group by proceso, modelo, estado order by proceso, modelo, estado;
select 'gasto_mes' as indicador, round(public.vigilancia_ia_gasto_mes(), 6) as gasto_usd, 10 as presupuesto_usd,
       (select count(*) from public.vigilancia_consumo_ia where estado = 'reservada') as reservas_abiertas,
       (select count(*) from public.vigilancia_consumo_ia where proceso = 'analisis' and dia = (now() at time zone 'America/Mexico_City')::date) as analisis_hoy;

-- 4. Reservas cerradas por terminación abrupta y novedades en revisión.
select 'recuperacion' as indicador,
       (select count(*) from public.vigilancia_consumo_ia where detalle like 'reserva abandonada%') as reservas_abandonadas,
       (select count(*) from public.novedades_oficiales where estado_central = 'pendiente_revision') as en_revision;

-- 5. Entregas a docentes (centrales; sin contenido personal).
select 'entregas' as indicador, (select count(*) from public.entregas_novedades) as entregas, (select count(*) from public.novedades_docente) as novedades_entregadas,
       (select count(*) from public.entregas_novedades where creada_en > now() - interval '24 hours') as entregas_24h;
