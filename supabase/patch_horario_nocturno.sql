-- ============================================================
-- Horario nocturno en los reportes
-- ============================================================
-- Los reportes guardan llegada y salida como «HH:MM» sin fecha. Regla: si la
-- salida es menor que la llegada (22:30 → 04:00), la salida es del DÍA
-- SIGUIENTE. Es la misma regla de lib/horarioServicio.ts en la app.
--
--   1) detectar_paradas: un reporte nocturno cubre hasta su salida de la
--      madrugada siguiente (antes se ignoraba y la parada pedía justificarse).
--   2) visita_cubierta_por: una visita del rastreo de madrugada queda
--      cubierta por el reporte nocturno del día anterior del mismo cliente.
--      Atajo: cubre todo ese día con ese cliente, no solo la madrugada; si
--      hiciera falta, pasarle la hora de llegada de la visita.
--
-- Ambas funciones se copiaron tal cual de Clave (2026-12-04) y solo cambia
-- el bloque marcado. No toca datos. Idempotente.

-- ---------- 1) detectar_paradas ----------
CREATE OR REPLACE FUNCTION public.detectar_paradas(p_desde date, p_hasta date)
 RETURNS integer
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  v_minimo integer;
  v_inicio date;
  v_desde date;
  v_ahora timestamptz := clock_timestamp();
  r record;
  g_tecnico uuid;
  g_fecha date;
  g_lat double precision;
  g_lng double precision;
  g_ini timestamptz;
  g_fin timestamptz;
  g_suma_lat double precision;
  g_suma_lng double precision;
  g_n integer;
  g_hueco double precision;
  g_primero boolean;
  v_total integer;
begin
  if p_desde is null or p_hasta is null or p_hasta < p_desde or p_hasta - p_desde > 31 then
    raise exception 'Rango de fechas no válido (máximo 31 días).';
  end if;
  select a.parada_min, a.paradas_desde into v_minimo, v_inicio from public.ajustes_operacion a limit 1;
  v_minimo := coalesce(v_minimo, 5);
  v_desde := greatest(p_desde, coalesce(v_inicio, p_desde));
  if v_desde > p_hasta then
    return 0;
  end if;

  create temporary table if not exists paradas_candidatas (
    tecnico_id uuid, fecha date, inicio timestamptz, fin timestamptz, lat double precision, lng double precision, sin_senal integer
  ) on commit drop;
  delete from paradas_candidatas;

  for r in
    select u.tecnico_id, u.registrado_en, u.lat, u.lng, (u.registrado_en at time zone 'America/Mexico_City')::date as fecha
    from public.ubicaciones_tecnicos u
    join public.profiles p on p.id = u.tecnico_id and p.role = 'tecnico'
    where u.registrado_en >= (v_desde::timestamp at time zone 'America/Mexico_City')
      and u.registrado_en < ((p_hasta + 1)::timestamp at time zone 'America/Mexico_City')
    order by u.tecnico_id, u.registrado_en
  loop
    if g_tecnico is not null and r.tecnico_id = g_tecnico and r.fecha = g_fecha
       and 111320 * sqrt(power(r.lat - g_lat, 2) + power((r.lng - g_lng) * cos(radians(g_lat)), 2)) <= 120 then
      -- Sigue en el mismo lugar.
      g_hueco := greatest(g_hueco, extract(epoch from r.registrado_en - g_fin));
      g_fin := r.registrado_en;
      g_suma_lat := g_suma_lat + r.lat;
      g_suma_lng := g_suma_lng + r.lng;
      g_n := g_n + 1;
      continue;
    end if;

    -- Se cierra el grupo anterior. Solo es parada si el teléfono se movió
    -- después (mismo técnico y día) y no fue lo primero del día.
    if g_tecnico is not null and r.tecnico_id = g_tecnico and r.fecha = g_fecha and not g_primero
       and g_fin - g_ini >= make_interval(mins => v_minimo) then
      insert into paradas_candidatas values (g_tecnico, g_fecha, g_ini, g_fin, g_suma_lat / g_n, g_suma_lng / g_n, round(g_hueco / 60));
    end if;

    g_primero := g_tecnico is null or r.tecnico_id <> g_tecnico or r.fecha <> g_fecha;
    g_tecnico := r.tecnico_id;
    g_fecha := r.fecha;
    g_lat := r.lat;
    g_lng := r.lng;
    g_ini := r.registrado_en;
    g_fin := r.registrado_en;
    g_suma_lat := r.lat;
    g_suma_lng := r.lng;
    g_n := 1;
    g_hueco := 0;
  end loop;

  -- Fuera lo que ya tiene explicación.
  delete from paradas_candidatas c
   where exists (
           -- Con un cliente conocido (eso es una visita) o en un lugar de la empresa.
           select 1 from public.lugares_de_clientes() l
            where 111320 * sqrt(power(c.lat - l.lat, 2) + power((c.lng - l.lng) * cos(radians(l.lat)), 2)) <= l.radio
         )
      or exists (
           select 1 from public.lugares_propios lp
            where 111320 * sqrt(power(c.lat - lp.lat, 2) + power((c.lng - lp.lng) * cos(radians(lp.lat)), 2)) <= lp.radio_m
         )
      -- Una actividad de bitácora a esa hora (p. ej. registró la compra en vivo).
      or exists (
           select 1 from public.actividades a
            where a.created_by = c.tecnico_id
              and tstzrange(a.hora_inicio, coalesce(a.hora_fin, v_ahora)) && tstzrange(c.inicio, c.fin)
         )
      -- Un servicio suyo en curso sin ubicación (no se sabe dónde era).
      or exists (
           select 1 from public.servicios_programados sp
             join public.servicio_tecnicos st on st.servicio_id = sp.id and st.tecnico_id = c.tecnico_id
            where sp.fecha = c.fecha
              and jsonb_typeof(sp.ubicacion_programada -> 'lat') is distinct from 'number'
              and coalesce(sp.hora_llegada, sp.hora_inicio) is not null
              and tstzrange(coalesce(sp.hora_llegada, sp.hora_inicio), coalesce(sp.hora_fin, v_ahora)) && tstzrange(c.inicio, c.fin)
         )
      -- El horario de un reporte de ese día en el que aparece.
      or exists (
           select 1 from public.reports rp
             join public.profiles pf on pf.id = c.tecnico_id
            -- El reporte de ese día, o el de la noche anterior que terminó
            -- hoy de madrugada (salida menor que la llegada = día siguiente).
            where rp.fecha in (c.fecha, c.fecha - 1)
              and (rp.created_by = c.tecnico_id or (jsonb_typeof(rp.data -> 'personal') = 'array' and rp.data -> 'personal' ? pf.full_name))
              and (rp.data ->> 'horaLlegada') ~ '^\d{1,2}:\d{2}$'
              and (rp.data ->> 'horaSalida') ~ '^\d{1,2}:\d{2}$'
              and (rp.data ->> 'horaSalida')::time <> (rp.data ->> 'horaLlegada')::time
              and tstzrange(
                    (rp.fecha + (rp.data ->> 'horaLlegada')::time) at time zone 'America/Mexico_City',
                    (rp.fecha
                      + case when (rp.data ->> 'horaSalida')::time < (rp.data ->> 'horaLlegada')::time then 1 else 0 end
                      + (rp.data ->> 'horaSalida')::time) at time zone 'America/Mexico_City'
                  ) && tstzrange(c.inicio, c.fin)
         );

  insert into public.paradas_detectadas (tecnico_id, fecha, inicio, fin, minutos, lat, lng, sin_senal, calculado_en)
  select c.tecnico_id, c.fecha, c.inicio, c.fin, round(extract(epoch from c.fin - c.inicio) / 60)::integer, c.lat, c.lng, c.sin_senal, v_ahora
  from paradas_candidatas c
  on conflict (tecnico_id, inicio) do update
    set fin = excluded.fin, minutos = excluded.minutos, lat = excluded.lat, lng = excluded.lng,
        sin_senal = excluded.sin_senal, calculado_en = excluded.calculado_en;

  -- Las que ya no salen (y nadie justificó) se quitan, mientras haya rastreo de ese día.
  delete from public.paradas_detectadas d
   where d.fecha between v_desde and p_hasta
     and d.calculado_en < v_ahora
     and d.estado is null
     -- Las de después de la firma las mantiene detectar_estancias_tras_firma.
     and d.reporte_id is null
     and exists (
       select 1 from public.ubicaciones_tecnicos u
        where u.tecnico_id = d.tecnico_id
          and u.registrado_en >= (d.fecha::timestamp at time zone 'America/Mexico_City')
          and u.registrado_en < ((d.fecha + 1)::timestamp at time zone 'America/Mexico_City')
     );

  -- El rato con el cliente después de la firma (más allá del cierre).
  perform public.detectar_estancias_tras_firma(v_desde, p_hasta, v_ahora);

  select count(*) into v_total from public.paradas_detectadas d where d.fecha between v_desde and p_hasta;
  return v_total;
end;
$function$;

-- ---------- 2) visita_cubierta_por ----------
CREATE OR REPLACE FUNCTION public.visita_cubierta_por(p_cliente uuid, p_fecha date)
 RETURNS text
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  with c as (select public.normalizar_nombre(nombre) as nombre from public.clientes where id = p_cliente)
  select case
    when exists (
      select 1 from public.reports r
      -- El reporte de ese día, o uno nocturno del día anterior que terminó
      -- este día de madrugada (salida menor que la llegada).
      where (r.fecha = p_fecha
             or (r.fecha = p_fecha - 1
                 -- «case» para no convertir a hora un texto que no lo es.
                 and case
                       when coalesce(r.data ->> 'horaLlegada', '') ~ '^\d{1,2}:\d{2}$'
                        and coalesce(r.data ->> 'horaSalida', '') ~ '^\d{1,2}:\d{2}$'
                       then (r.data ->> 'horaSalida')::time < (r.data ->> 'horaLlegada')::time
                       else false
                     end))
        and (r.cliente_id = p_cliente
             or (r.cliente_id is null and public.normalizar_nombre(r.empresa_cliente) = (select nombre from c)))
    ) then 'reporte'
    when exists (
      select 1 from public.levantamientos l
      where l.fecha = p_fecha
        and (l.cliente_id = p_cliente
             or (l.cliente_id is null and public.normalizar_nombre(l.empresa) = (select nombre from c)))
    ) then 'levantamiento'
    when exists (
      select 1 from public.servicios_programados sp
      where sp.fecha = p_fecha and sp.cliente_id = p_cliente
        and sp.estado <> 'cancelado'
        and sp.visita_estado in ('pendiente', 'liberado')
    ) then 'visita_sin_trabajo'
  end;
$function$;
