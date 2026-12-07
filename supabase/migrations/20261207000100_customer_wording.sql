-- Step 3 (2026-12-07): people who book are called "Customer" on screen. Only text people can see changes here:
-- the driver's "trip cancelled" notice and one error message. No table, column, enum value, function name or id is
-- renamed (rider_id, 'rider', /rider all stay). Function bodies are copied from their latest version, text changed only.

-- From 20261121000100_trip_pin_lock.sql: "The rider cancelled trip" becomes "The customer cancelled trip".
create or replace function app.on_trip_change() returns trigger language plpgsql security definer set search_path = '' as $$
declare
  rider_user uuid := (select auth_user_id from public.riders where id = new.rider_id);
  driver_user uuid := (select auth_user_id from public.drivers where id = new.driver_id);
  first_name text := (select split_part(name, ' ', 1) from public.drivers where id = new.driver_id);
  trip_pin text := (select pin from public.trip_pins where trip_id = new.id);
  points_rate integer;
begin
  if new.status is distinct from old.status then
    case new.status
      when 'driver_arriving' then
        perform app.notify(rider_user, 'driver_assigned', 'Driver on the way',
          coalesce(first_name, 'Your driver') || ' accepted your ride.' || coalesce(' Your trip PIN is ' || trip_pin || '.', ''),
          'trip:' || new.id || ':assigned', new.id);
      when 'driver_arrived' then
        perform app.notify(rider_user, 'driver_arrived', 'Your driver is here', coalesce(first_name, 'Your driver') || ' has arrived at the pickup.', 'trip:' || new.id || ':arrived', new.id);
      when 'in_progress' then
        perform app.notify(rider_user, 'trip_started', 'Trip started', 'Have a good ride.', 'trip:' || new.id || ':started', new.id);
      when 'completed' then
        perform app.notify(rider_user, 'receipt_ready', 'Receipt ready', 'Your receipt for trip ' || new.id || ' is ready.', 'trip:' || new.id || ':receipt', new.id);
        -- 11. Reward points: tracking only.
        points_rate := (select value::text::integer from public.app_settings where key = 'points_per_1000_rwf');
        if new.fare >= 1000 and points_rate > 0 then
          insert into public.reward_points (rider_id, trip_id, points, reason) values (new.rider_id, new.id, (new.fare / 1000) * points_rate, 'Completed trip')
          on conflict (trip_id) do nothing;
        end if;
      when 'cancelled_by_rider' then
        perform app.notify((select auth_user_id from public.drivers where id = old.driver_id), 'trip_cancelled_by_rider', 'Trip cancelled', 'The customer cancelled trip ' || new.id || '.', 'trip:' || new.id || ':cancelled', new.id);
      else null;
    end case;
    -- Trip ended: sharing links stop working.
    if new.status in ('completed', 'cancelled_by_rider', 'cancelled_by_driver', 'no_driver_found') then
      update public.trip_shares set revoked_at = now() where trip_id = new.id and revoked_at is null;
    end if;
  end if;
  if new.payment_status = 'paid' and old.payment_status is distinct from 'paid' then
    perform app.notify(driver_user, 'payment_confirmed', 'Payment confirmed', 'Payment for trip ' || new.id || ' is confirmed.', 'trip:' || new.id || ':paid', new.id);
  end if;
  return new;
end $$;


-- From 20261120000600_ops_management.sql: "Riders on a route" becomes "Customers on a route".
create or replace function public.save_commute_route(p jsonb) returns public.commute_routes language plpgsql security definer set search_path = '' as $$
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
    raise exception 'Customers on a route must be staff of that company';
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

