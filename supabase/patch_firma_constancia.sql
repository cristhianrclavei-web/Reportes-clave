-- ============================================================
-- Constancia de la firma a distancia (enlace por WhatsApp)
-- ============================================================
-- Para que el cliente firme con confianza y para que Clave pueda demostrar
-- qué se firmó, al guardar la firma ahora se registra también:
--   * la dirección IP y el dispositivo desde donde se firmó;
--   * una «huella» SHA-256 de lo que el cliente vio en la página (cliente,
--     folio, fecha, trabajo, equipos, formatos, observaciones) junto con su
--     nombre, su firma y la hora exacta.
-- Si después alguien cambia el reporte o la firma, la huella ya no coincide
-- y el PDF lo dice en la hoja «Constancia de firma».
--
-- La firma ya no se guarda con la llave pública (anon): la IP la pone el
-- servidor (/api/firmar), así que la función solo la puede llamar el
-- servidor con la llave secreta (service_role). Así nadie puede firmar
-- saltándose la constancia.
--
-- Requiere patch_firma_remota.sql. Ejecutar completo. Idempotente.

-- ---------- 1) Huella de lo firmado ----------
-- Se arma con lo mismo que muestra firma_remota_info() (lo que el cliente
-- leyó antes de firmar), quitando lo que cambia solo con el tiempo (estado,
-- vencimiento, quién firmó), más el nombre, la firma y la hora de la firma.
-- jsonb guarda las llaves en orden fijo, así que el mismo contenido siempre
-- da el mismo texto y la misma huella.
create or replace function public.firma_remota_huella_de(p_info jsonb, p_nombre text, p_firma text, p_firmado_en text)
returns text
language sql
immutable
set search_path = public
as $$
  select encode(sha256(convert_to((
    (p_info - 'estado' - 'venceEn' - 'firmadoPor')
    || jsonb_build_object('firmaNombre', p_nombre, 'firma', p_firma, 'firmadoEn', p_firmado_en)
  )::text, 'UTF8')), 'hex');
$$;

revoke all on function public.firma_remota_huella_de(jsonb, text, text, text) from public;

-- ---------- 2) Guardar la firma con su constancia ----------
-- Mismas reglas que antes (una sola vez, enlace vigente, nombre y firma
-- válidos) más IP, dispositivo y huella.
drop function if exists public.firma_remota_guardar(text, text, text);

create or replace function public.firma_remota_guardar(p_token text, p_nombre text, p_firma text, p_ip text, p_dispositivo text)
returns jsonb
language plpgsql
volatile
security definer
set search_path = public
as $$
declare
  r record;
  v_nombre text := trim(coalesce(p_nombre, ''));
  v_ahora timestamptz := now();
  v_firmado_en text;
  v_info jsonb;
  v_huella text;
begin
  if p_token is null
     or p_token !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' then
    raise exception 'Enlace inválido';
  end if;
  if length(v_nombre) < 3 or length(v_nombre) > 120 then
    raise exception 'Escribe tu nombre completo';
  end if;
  if p_firma is null or p_firma not like 'data:image/png;base64,%' or length(p_firma) > 400000 then
    raise exception 'Firma inválida';
  end if;

  select id, created_by, empresa_cliente, data into r
  from public.reports
  where data -> 'firmaRemota' ->> 'token' = lower(p_token)
  limit 1
  for update;

  if r.id is null then
    raise exception 'Este enlace ya no es válido';
  end if;
  if coalesce(r.data ->> 'firmaClienteData', '') <> '' then
    raise exception 'Este reporte ya fue firmado';
  end if;
  if (r.data -> 'firmaRemota' ->> 'venceEn')::timestamptz < v_ahora then
    raise exception 'Este enlace ya venció; pide uno nuevo';
  end if;

  -- La hora se guarda como texto fijo: la huella se vuelve a calcular con
  -- este mismo texto, sin depender de la zona horaria de quien lo revise.
  v_firmado_en := to_jsonb(v_ahora) #>> '{}';
  v_info := public.firma_remota_info(lower(p_token));
  v_huella := public.firma_remota_huella_de(v_info, v_nombre, p_firma, v_firmado_en);

  update public.reports
  set data = coalesce(data, '{}'::jsonb) || jsonb_build_object(
    'firmaClienteData', p_firma,
    'firmaClienteNombre', v_nombre,
    'firmaClienteFecha', to_char(v_ahora at time zone 'America/Mexico_City', 'DD/MM/YYYY HH24:MI'),
    'firmaPendiente', false,
    -- El token se conserva para que el enlace, si se vuelve a abrir, muestre
    -- «ya firmado» y deje descargar la copia; ya no acepta otra firma.
    'firmaRemota', coalesce(data -> 'firmaRemota', '{}'::jsonb) || jsonb_build_object(
      'firmadoEn', v_firmado_en,
      'ip', left(coalesce(nullif(trim(p_ip), ''), 'desconocida'), 64),
      'dispositivo', left(coalesce(nullif(trim(p_dispositivo), ''), 'desconocido'), 300),
      'huella', v_huella
    )
  )
  where id = r.id;

  return jsonb_build_object(
    'reportId', r.id,
    'createdBy', r.created_by,
    'cliente', r.empresa_cliente,
    'folio', upper(left(r.id::text, 8))
  );
end;
$$;

revoke all on function public.firma_remota_guardar(text, text, text, text, text) from public, anon, authenticated;
grant execute on function public.firma_remota_guardar(text, text, text, text, text) to service_role;

-- ---------- 3) ¿El reporte sigue igual que cuando se firmó? ----------
-- Vuelve a calcular la huella con el reporte como está hoy y la compara con
-- la guardada. Devuelve null si el reporte no se firmó con constancia.
-- Solo regresa sí/no, nada del contenido.
create or replace function public.firma_remota_verificar(p_report_id uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_data jsonb;
  v_info jsonb;
  v_actual text;
begin
  select data into v_data from public.reports where id = p_report_id;
  if v_data is null or coalesce(v_data -> 'firmaRemota' ->> 'huella', '') = '' then
    return null;
  end if;

  v_info := public.firma_remota_info(v_data -> 'firmaRemota' ->> 'token');
  if v_info is null then
    return jsonb_build_object('coincide', false);
  end if;
  v_actual := public.firma_remota_huella_de(
    v_info,
    v_data ->> 'firmaClienteNombre',
    v_data ->> 'firmaClienteData',
    v_data -> 'firmaRemota' ->> 'firmadoEn'
  );
  return jsonb_build_object('coincide', v_actual = v_data -> 'firmaRemota' ->> 'huella');
end;
$$;

revoke all on function public.firma_remota_verificar(uuid) from public, anon;
grant execute on function public.firma_remota_verificar(uuid) to authenticated, service_role;

-- Verificación: un reporte inexistente da null.
select public.firma_remota_verificar('00000000-0000-4000-8000-000000000000') as debe_ser_null;
