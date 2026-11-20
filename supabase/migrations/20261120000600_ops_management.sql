-- Phase 9c: run Flyt from Ops, with forms and checks instead of SQL.
-- Edit firms, drivers, cars, companies (and join codes), commute routes, places and the distance table;
-- notification (push) settings; and the system health page. Every change lands in the audit log (Phase 9b).

-- ── Firms ────────────────────────────────────────────────────────────────────────────────────
/** Edit a firm. Platform admins only (fee and status included). Fields left out of p stay as they are. */
create function public.update_firm(p_firm text, p jsonb) returns public.firms language plpgsql security definer set search_path = '' as $$
declare f public.firms;
begin
  perform app.require_platform();
  select * into f from public.firms where id = p_firm for update;
  if not found then raise exception 'Firm not found'; end if;
  if p ? 'name' and nullif(trim(p->>'name'), '') is null then raise exception 'Enter the firm name'; end if;
  if p ? 'ruraLicenceNo' then
    if nullif(trim(p->>'ruraLicenceNo'), '') is null then raise exception 'Enter the RURA licence number'; end if;
    if exists (select 1 from public.firms where id <> p_firm and lower(rura_licence_no) = lower(trim(p->>'ruraLicenceNo'))) then raise exception 'A firm with this licence number already exists'; end if;
  end if;
  if p ? 'tin' and trim(p->>'tin') !~ '^\d{9}$' then raise exception 'TIN must be 9 digits'; end if;
  if (p ? 'momoMerchantCode' and nullif(trim(p->>'momoMerchantCode'), '') is null) or (p ? 'airtelMerchantCode' and nullif(trim(p->>'airtelMerchantCode'), '') is null) then
    raise exception 'Enter both merchant codes';
  end if;
  if p ? 'feePercent' and (p->>'feePercent')::integer not in (10, 12, 15) then raise exception 'Fee must be 10, 12 or 15%%'; end if;
  if (p ? 'hourlyRate' and p->>'hourlyRate' is not null and ((p->>'hourlyRate')::numeric <= 0 or (p->>'hourlyRate')::numeric <> floor((p->>'hourlyRate')::numeric)))
    or (p ? 'dailyRate' and p->>'dailyRate' is not null and ((p->>'dailyRate')::numeric <= 0 or (p->>'dailyRate')::numeric <> floor((p->>'dailyRate')::numeric))) then
    raise exception 'Rates must be whole Rwf amounts above 0';
  end if;
  update public.firms set
    name = case when p ? 'name' then trim(p->>'name') else name end,
    type = case when p ? 'type' then (p->>'type')::public.firm_type else type end,
    rura_licence_no = case when p ? 'ruraLicenceNo' then trim(p->>'ruraLicenceNo') else rura_licence_no end,
    licence_expiry = case when p ? 'licenceExpiry' then (p->>'licenceExpiry')::date else licence_expiry end,
    tin = case when p ? 'tin' then trim(p->>'tin') else tin end,
    momo_merchant_code = case when p ? 'momoMerchantCode' then trim(p->>'momoMerchantCode') else momo_merchant_code end,
    airtel_merchant_code = case when p ? 'airtelMerchantCode' then trim(p->>'airtelMerchantCode') else airtel_merchant_code end,
    fee_percent = case when p ? 'feePercent' then (p->>'feePercent')::integer else fee_percent end,
    hourly_rate = case when p ? 'hourlyRate' then (p->>'hourlyRate')::integer else hourly_rate end,
    daily_rate = case when p ? 'dailyRate' then (p->>'dailyRate')::integer else daily_rate end,
    status = case when p ? 'status' then (p->>'status')::public.firm_status else status end
  where id = p_firm returning * into f;
  return f;
end $$;

-- ── Drivers and cars ─────────────────────────────────────────────────────────────────────────
/** Edit a driver's details. Platform admins, or the driver's own firm admin. Approval has its own action. */
create function public.update_driver(p_driver text, p jsonb) returns public.drivers language plpgsql security definer set search_path = '' as $$
declare
  d public.drivers;
  car public.cars;
  new_phone text;
begin
  select * into d from public.drivers where id = p_driver for update;
  if not found then raise exception 'Driver not found'; end if;
  perform app.require_firm_access(d.firm_id);
  if p ? 'name' and nullif(trim(p->>'name'), '') is null then raise exception 'Enter the driver''s name'; end if;
  if p ? 'phone' then
    new_phone := app.normal_phone(p->>'phone');
    if exists (select 1 from public.drivers where id <> p_driver and phone_key = app.phone_key(new_phone)) then raise exception 'A driver with this phone number already exists'; end if;
  end if;
  if p ? 'zone' and not exists (select 1 from public.places where id = p->>'zone') then raise exception 'Pick a place'; end if;
  if p ? 'carId' and nullif(p->>'carId', '') is not null then
    select * into car from public.cars where id = p->>'carId';
    if not found or car.firm_id <> d.firm_id then raise exception 'Pick a car from the same firm'; end if;
    if exists (select 1 from public.drivers where car_id = car.id and id <> p_driver) then raise exception 'This car already has a driver'; end if;
  end if;
  if p ? 'carId' and d.status = 'on_trip' and nullif(p->>'carId', '') is distinct from d.car_id then raise exception 'Change the car after the current trip'; end if;
  update public.drivers set
    name = case when p ? 'name' then trim(p->>'name') else name end,
    phone = case when p ? 'phone' then new_phone else drivers.phone end,
    zone = case when p ? 'zone' then p->>'zone' else zone end,
    car_id = case when p ? 'carId' then nullif(p->>'carId', '') else car_id end
  where id = p_driver returning * into d;
  return d;
end $$;

/** Edit a car. Platform admins, or the car's own firm admin. */
create function public.update_car(p_car text, p jsonb) returns public.cars language plpgsql security definer set search_path = '' as $$
declare
  c public.cars;
  plate text;
begin
  select * into c from public.cars where id = p_car for update;
  if not found then raise exception 'Car not found'; end if;
  perform app.require_firm_access(c.firm_id);
  if p ? 'plate' then
    plate := upper(regexp_replace(coalesce(p->>'plate', ''), '\s', '', 'g'));
    if plate !~ '^R[A-Z]{2}\d{3}[A-Z]$' then raise exception 'Plate must look like RAB 123 C'; end if;
    plate := substr(plate, 1, 3) || ' ' || substr(plate, 4, 3) || ' ' || substr(plate, 7, 1);
    if exists (select 1 from public.cars where cars.plate = update_car.plate and id <> p_car) then raise exception 'A car with this plate already exists'; end if;
  end if;
  if (p ? 'make' and nullif(trim(p->>'make'), '') is null) or (p ? 'model' and nullif(trim(p->>'model'), '') is null) or (p ? 'colour' and nullif(trim(p->>'colour'), '') is null) then
    raise exception 'Enter the make, model and colour';
  end if;
  if p ? 'year' and ((p->>'year')::integer < 2000 or (p->>'year')::integer > extract(year from now())::integer + 1) then raise exception 'Year must be between 2000 and %', extract(year from now())::integer + 1; end if;
  if p ? 'seats' and (p->>'seats')::integer not between 1 and 8 then raise exception 'Seats must be 1 to 8'; end if;
  if p ? 'zone' and not exists (select 1 from public.places where id = p->>'zone') then raise exception 'Pick a place'; end if;
  if p ? 'availability' and c.availability = 'in_use' and p->>'availability' <> 'in_use' then raise exception 'This car is on a trip. Change it after the trip'; end if;
  if p ? 'availability' and p->>'availability' = 'in_use' and c.availability <> 'in_use' then raise exception 'A car is set in use by a trip, not by hand'; end if;
  update public.cars set
    plate = case when p ? 'plate' then update_car.plate else cars.plate end,
    make = case when p ? 'make' then trim(p->>'make') else make end,
    model = case when p ? 'model' then trim(p->>'model') else model end,
    colour = case when p ? 'colour' then trim(p->>'colour') else colour end,
    year = case when p ? 'year' then (p->>'year')::integer else year end,
    seats = case when p ? 'seats' then (p->>'seats')::integer else seats end,
    power = case when p ? 'power' then (p->>'power')::public.car_power else power end,
    zone = case when p ? 'zone' then p->>'zone' else zone end,
    availability = case when p ? 'availability' then (p->>'availability')::public.car_availability else availability end
  where id = p_car returning * into c;
  return c;
end $$;

-- ── Companies and commute routes ─────────────────────────────────────────────────────────────
/** Edit a company, including its status and join code. Platform admins only. */
create function public.update_company(p_company text, p jsonb) returns public.companies language plpgsql security definer set search_path = '' as $$
declare
  c public.companies;
  code text := upper(nullif(trim(p->>'joinCode'), ''));
begin
  perform app.require_platform();
  select * into c from public.companies where id = p_company for update;
  if not found then raise exception 'Company not found'; end if;
  if p ? 'name' then
    if nullif(trim(p->>'name'), '') is null then raise exception 'Enter the company name'; end if;
    if exists (select 1 from public.companies where id <> p_company and lower(name) = lower(trim(p->>'name'))) then raise exception 'A company with this name already exists'; end if;
  end if;
  if p ? 'contactName' and nullif(trim(p->>'contactName'), '') is null then raise exception 'Enter the contact person'; end if;
  if p ? 'staffCount' and ((p->>'staffCount')::numeric < 1 or (p->>'staffCount')::numeric <> floor((p->>'staffCount')::numeric)) then raise exception 'Staff count must be a whole number'; end if;
  if p ? 'joinCode' then
    if code is null or code !~ '^[A-Z0-9-]{4,20}$' then raise exception 'Join code: 4 to 20 letters, digits or dashes'; end if;
    if exists (select 1 from public.companies where id <> p_company and lower(join_code) = lower(code)) then raise exception 'This join code is already used'; end if;
  end if;
  update public.companies set
    name = case when p ? 'name' then trim(p->>'name') else name end,
    contact_name = case when p ? 'contactName' then trim(p->>'contactName') else contact_name end,
    phone = case when p ? 'phone' then app.normal_phone(p->>'phone') else phone end,
    staff_count = case when p ? 'staffCount' then (p->>'staffCount')::integer else staff_count end,
    status = case when p ? 'status' then (p->>'status')::public.company_status else status end,
    join_code = case when p ? 'joinCode' then code else join_code end
  where id = p_company returning * into c;
  return c;
end $$;

/** Add (no id) or edit a shared commute route. Platform admins only. Stops are our places, times are HH:MM. */
create function public.save_commute_route(p jsonb) returns public.commute_routes language plpgsql security definer set search_path = '' as $$
declare
  r public.commute_routes;
  stops text[] := array(select jsonb_array_elements_text(coalesce(p->'stops', '[]')));
  times text[] := array(select jsonb_array_elements_text(coalesce(p->'departureTimes', '[]')));
  riders text[] := array(select jsonb_array_elements_text(coalesce(p->'riderIds', '[]')));
  stop text;
  slot text;
begin
  perform app.require_platform();
  if not exists (select 1 from public.companies where id = p->>'companyId') then raise exception 'Pick the company'; end if;
  if nullif(trim(p->>'name'), '') is null then raise exception 'Enter the route name'; end if;
  if cardinality(stops) < 2 then raise exception 'A route needs at least two stops'; end if;
  foreach stop in array stops loop
    if not exists (select 1 from public.places where id = stop) then raise exception 'Unknown stop: %', stop; end if;
  end loop;
  if cardinality(times) < 1 then raise exception 'Add at least one departure time'; end if;
  foreach slot in array times loop
    if slot !~ '^([01]\d|2[0-3]):[0-5]\d$' then raise exception 'Times must look like 07:30'; end if;
  end loop;
  if (p->>'seatsPerCar')::integer not between 1 and 8 then raise exception 'Seats per car must be 1 to 8'; end if;
  if exists (select 1 from unnest(riders) rid where not exists (select 1 from public.riders x where x.id = rid and x.company_id = p->>'companyId')) then
    raise exception 'Riders on a route must be staff of that company';
  end if;
  if nullif(p->>'id', '') is null then
    insert into public.commute_routes (id, company_id, name, stops, departure_times, seats_per_car, rider_ids)
    values (app.new_id('route'), p->>'companyId', trim(p->>'name'), stops, times, (p->>'seatsPerCar')::integer, riders)
    returning * into r;
  else
    update public.commute_routes set company_id = p->>'companyId', name = trim(p->>'name'), stops = save_commute_route.stops,
      departure_times = times, seats_per_car = (p->>'seatsPerCar')::integer, rider_ids = riders
    where id = p->>'id' returning * into r;
    if not found then raise exception 'Route not found'; end if;
  end if;
  return r;
end $$;

-- ── Places and the distance table ───────────────────────────────────────────────────────────
/** Add (no id) or rename and move a place. Places are never deleted: trips and cars refer to them. */
create function public.save_place(p_id text, p_name text, p_lat double precision, p_lng double precision) returns public.places language plpgsql security definer set search_path = '' as $$
declare
  pl public.places;
  new_id text;
begin
  perform app.require_platform();
  if nullif(trim(p_name), '') is null then raise exception 'Enter the place name'; end if;
  if p_lat is null or p_lng is null or p_lat not between -2.2 and -1.7 or p_lng not between 29.9 and 30.4 then raise exception 'The map position must be in Kigali'; end if;
  if exists (select 1 from public.places where lower(name) = lower(trim(p_name)) and id is distinct from p_id) then raise exception 'A place with this name already exists'; end if;
  if nullif(p_id, '') is null then
    new_id := trim(both '-' from regexp_replace(lower(trim(p_name)), '[^a-z0-9]+', '-', 'g'));
    if new_id = '' or exists (select 1 from public.places where id = new_id) then new_id := app.new_id('place'); end if;
    insert into public.places (id, name, lat, lng) values (new_id, trim(p_name), p_lat, p_lng) returning * into pl;
  else
    update public.places set name = trim(p_name), lat = p_lat, lng = p_lng where id = p_id returning * into pl;
    if not found then raise exception 'Place not found'; end if;
  end if;
  return pl;
end $$;

/** Set the road distance between two places (one row per pair; it works both ways). Fares use it from the next booking. */
create function public.set_distance(p_from text, p_to text, p_km numeric) returns void language plpgsql security definer set search_path = '' as $$
declare
  a text := least(p_from, p_to);
  b text := greatest(p_from, p_to);
begin
  perform app.require_platform();
  if p_from = p_to then raise exception 'Pick two different places'; end if;
  if not exists (select 1 from public.places where id = p_from) or not exists (select 1 from public.places where id = p_to) then raise exception 'Unknown place'; end if;
  if p_km is null or p_km <= 0 or p_km > 100 or p_km * 10 <> floor(p_km * 10) then raise exception 'Distance must be above 0 and at most 100 km, with one decimal'; end if;
  -- The table has one row per pair in either order; keep the existing row if there is one.
  update public.place_distances set km = p_km where (from_place = p_from and to_place = p_to) or (from_place = p_to and to_place = p_from);
  if not found then insert into public.place_distances (from_place, to_place, km) values (a, b, p_km); end if;
end $$;

-- ── Notification (push) settings ─────────────────────────────────────────────────────────────
/** Where the push function is, and the shared secret. The secret is never read back: only whether it is set. */
create function public.get_push_settings() returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare cfg app.push_settings;
begin
  perform app.require_platform();
  select * into cfg from app.push_settings where id;
  return jsonb_build_object('functionUrl', cfg.function_url, 'secretSet', coalesce(length(cfg.secret) > 0, false),
    'subscriptions', (select count(*) from public.push_subscriptions));
end $$;

create function public.set_push_settings(p_function_url text, p_secret text default null) returns void language plpgsql security definer set search_path = '' as $$
begin
  perform app.require_platform();
  if nullif(trim(p_function_url), '') is null then
    delete from app.push_settings;
    return;
  end if;
  if trim(p_function_url) !~ '^https?://[^\s]+/functions/v1/push$' then raise exception 'The address must end in /functions/v1/push'; end if;
  if p_secret is not null and length(p_secret) < 16 then raise exception 'The secret must be at least 16 characters'; end if;
  if not exists (select 1 from app.push_settings) and p_secret is null then raise exception 'Enter the secret too'; end if;
  insert into app.push_settings (id, function_url, secret) values (true, trim(p_function_url), coalesce(p_secret, ''))
  on conflict (id) do update set function_url = excluded.function_url, secret = coalesce(p_secret, app.push_settings.secret);
  insert into public.audit_log (actor_auth_id, actor_name, actor_role, action, entity, entity_id, changes)
  select a.auth_id, a.name, a.role, 'changed', 'push_settings', 'push', jsonb_build_object('function_url', trim(p_function_url), 'secret_changed', p_secret is not null)
  from app.actor() a;
end $$;

-- ── System health ────────────────────────────────────────────────────────────────────────────
/** One look at what is running: database, migrations, scheduled jobs, push and the last errors. Platform admins only. */
create function public.system_health() returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  result jsonb;
  migration text;
  jobs jsonb := '[]';
  errors jsonb := '[]';
  push jsonb;
begin
  perform app.require_platform();
  begin
    execute 'select max(version) from supabase_migrations.schema_migrations' into migration;
  exception when others then migration := null;
  end;
  begin
    execute $q$
      select coalesce(jsonb_agg(jsonb_build_object('name', j.jobname, 'schedule', j.schedule, 'active', j.active,
        'lastRun', r.start_time, 'lastStatus', r.status, 'lastMessage', left(r.return_message, 200)) order by j.jobname), '[]')
      from cron.job j
      left join lateral (select start_time, status, return_message from cron.job_run_details d where d.jobid = j.jobid order by start_time desc limit 1) r on true
    $q$ into jobs;
    execute $q$
      select coalesce(jsonb_agg(e order by e->>'at' desc), '[]') from (
        select jsonb_build_object('at', d.start_time, 'source', 'Scheduled job: ' || j.jobname, 'message', left(d.return_message, 300)) e
        from cron.job_run_details d join cron.job j on j.jobid = d.jobid
        where d.status = 'failed' and d.start_time > now() - interval '7 days'
        order by d.start_time desc limit 10) x
    $q$ into errors;
  exception when others then null;
  end;
  begin
    execute $q$
      select coalesce(jsonb_agg(e), '[]') from (
        select jsonb_build_object('at', r.created, 'source', 'Push', 'message', coalesce(r.error_msg, 'HTTP ' || r.status_code)) e
        from net._http_response r where (r.error_msg is not null or r.status_code >= 400) and r.created > now() - interval '7 days'
        order by r.created desc limit 10) x
    $q$ into push;
    errors := errors || push;
  exception when others then null;
  end;
  result := jsonb_build_object(
    'database', true,
    'checkedAt', now(),
    'migration', migration,
    'cronJobs', jobs,
    'push', jsonb_build_object('configured', exists (select 1 from app.push_settings where function_url <> '' and secret <> ''),
                               'subscriptions', (select count(*) from public.push_subscriptions)),
    'errors', errors
  );
  return result;
end $$;
