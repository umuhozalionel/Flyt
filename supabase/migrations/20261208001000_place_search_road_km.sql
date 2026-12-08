-- Step 13: search places by name, road distance, and the RURA taxi tariff in Pricing.

-- ── Search cache (written by the geo function with the service role only) ──
create table public.geo_search_cache (
  query text primary key check (char_length(query) between 2 and 80),
  results jsonb not null default '[]',
  created_at timestamptz not null default now()
);
alter table public.geo_search_cache enable row level security;
revoke all on public.geo_search_cache from public, anon, authenticated;

-- ── Road distance from openrouteservice (written by the geo function only, read by the booking functions) ──
create table public.route_quotes (
  id uuid primary key default gen_random_uuid(),
  from_lat double precision not null,
  from_lng double precision not null,
  to_lat double precision not null,
  to_lng double precision not null,
  km numeric(6, 1) not null check (km > 0 and km < 1000),
  minutes integer not null check (minutes between 0 and 6000),
  created_at timestamptz not null default now()
);
create index route_quotes_recent on public.route_quotes (created_at desc);
alter table public.route_quotes enable row level security;
revoke all on public.route_quotes from public, anon, authenticated;

/** Old search results and route quotes are removed every day (the cron below). */
create function app.clean_geo() returns void language sql security definer set search_path = '' as $$
  delete from public.geo_search_cache where created_at < now() - interval '30 days';
  delete from public.route_quotes where created_at < now() - interval '2 days';
$$;
revoke execute on function app.clean_geo() from public, anon, authenticated;
do $$ begin
  if exists (select 1 from pg_extension where extname = 'pg_cron') then
    perform cron.schedule('flyt-clean-geo', '17 3 * * *', 'select app.clean_geo()');
  end if;
end $$;

/**
 * The road km for a ride: a route quote from the last 30 minutes whose two ends are within 50 m of the picked points.
 * Only the geo function writes route quotes, so the km can't come from the browser.
 */
create function app.road_route(p_from_lat double precision, p_from_lng double precision, p_to_lat double precision, p_to_lng double precision)
returns public.route_quotes language sql stable security definer set search_path = '' as $$
  select * from public.route_quotes
  where created_at > now() - interval '30 minutes'
    and app.straight_km(from_lat, from_lng, p_from_lat, p_from_lng) <= 0.05
    and app.straight_km(to_lat, to_lng, p_to_lat, p_to_lng) <= 0.05
  order by created_at desc limit 1
$$;
revoke execute on function app.road_route(double precision, double precision, double precision, double precision) from public, anon, authenticated;

-- ── The RURA taxi tariff (one row): name and date shown in Pricing, airport rates, waiting rule ──
create table public.pricing_tariff (
  id integer primary key default 1 check (id = 1),
  name text not null default '' check (char_length(name) <= 160),
  decided_on date,
  airport_first_km integer check (airport_first_km >= 0),
  airport_per_km integer check (airport_per_km >= 0),
  waiting_free_minutes integer not null default 15 check (waiting_free_minutes between 0 and 120),
  waiting_block_minutes integer not null default 15 check (waiting_block_minutes between 1 and 60),
  waiting_block_rwf integer not null default 0 check (waiting_block_rwf >= 0),
  updated_at timestamptz not null default now(),
  check ((airport_first_km is null) = (airport_per_km is null))
);
insert into public.pricing_tariff (id) values (1);
alter table public.pricing_tariff enable row level security;
create policy "tariff readable" on public.pricing_tariff for select using (true);
revoke all on public.pricing_tariff from public, anon, authenticated;
grant select on public.pricing_tariff to anon, authenticated;
create trigger audit after insert or update or delete on public.pricing_tariff for each row
  execute function app.audit('id', 'name,decided_on,airport_first_km,airport_per_km,waiting_free_minutes,waiting_block_minutes,waiting_block_rwf');

/** Platform admins: change the tariff (audited). Airport rates are both set or both empty. */
create function public.set_tariff(p_name text, p_decided_on date, p_airport_first_km integer, p_airport_per_km integer,
  p_waiting_free_minutes integer, p_waiting_block_minutes integer, p_waiting_block_rwf integer)
returns public.pricing_tariff language plpgsql security definer set search_path = '' as $$
declare t public.pricing_tariff;
begin
  perform app.require_platform();
  if char_length(btrim(coalesce(p_name, ''))) < 3 then raise exception 'Give the tariff its name as RURA wrote it'; end if;
  if (p_airport_first_km is null) <> (p_airport_per_km is null) then raise exception 'Set both airport prices, or neither'; end if;
  if p_decided_on is not null and p_decided_on > (now() at time zone 'Africa/Kigali')::date then raise exception 'The tariff date can''t be in the future'; end if;
  update public.pricing_tariff set name = left(btrim(p_name), 160), decided_on = p_decided_on, airport_first_km = p_airport_first_km, airport_per_km = p_airport_per_km,
    waiting_free_minutes = p_waiting_free_minutes, waiting_block_minutes = p_waiting_block_minutes, waiting_block_rwf = p_waiting_block_rwf, updated_at = now()
  where id = 1 returning * into t;
  return t;
end $$;
revoke execute on function public.set_tariff(text, date, integer, integer, integer, integer, integer) from public, anon;
grant execute on function public.set_tariff(text, date, integer, integer, integer, integer, integer) to authenticated;

-- ── Trips keep where the km came from, the road minutes and the picked place names ──
alter table public.trips
  add column distance_source text not null default 'estimated' check (distance_source in ('road', 'estimated')),
  add column route_minutes integer check (route_minutes >= 0),
  add column pickup_name text check (char_length(pickup_name) <= 120),
  add column dropoff_name text check (char_length(dropoff_name) <= 120);

/**
 * Fare between two points (quoteFareAt in lib/pricing.ts). Step 13: road km from a fresh route quote when there is one
 * (distanceSource 'road'), else straight km x the road factor ('estimated'). Airport fallback uses the tariff's
 * airport prices when set. Same signature as before.
 */
create or replace function public.fare_quote_at(p_type public.trip_type, p_pickup_lat double precision, p_pickup_lng double precision,
  p_dropoff_lat double precision, p_dropoff_lng double precision, p_hire_quantity integer default null, p_firm text default null)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  plan public.pricing_plans;
  tariff public.pricing_tariff;
  road public.route_quotes;
  hire boolean := p_type in ('hourly', 'daily');
  km numeric;
  source text := 'estimated';
  from_place text;
  to_place text;
  other_lat double precision;
  other_lng double precision;
  zone_price integer;
  qty integer := coalesce(p_hire_quantity, 1);
  rate integer;
  fare integer;
  rule text;
begin
  if not app.in_rwanda(p_pickup_lat, p_pickup_lng) or not app.in_rwanda(p_dropoff_lat, p_dropoff_lng) then
    raise exception 'Flyt works only inside Rwanda';
  end if;
  select * into plan from public.pricing_plans where is_active;
  if not found then raise exception 'No active price plan'; end if;
  select * into tariff from public.pricing_tariff where id = 1;
  road := app.road_route(p_pickup_lat, p_pickup_lng, p_dropoff_lat, p_dropoff_lng);
  if road.id is not null then km := road.km; source := 'road';
  else km := app.point_km(p_pickup_lat, p_pickup_lng, p_dropoff_lat, p_dropoff_lng); end if;
  if km < 0.2 and not hire then raise exception 'Choose different pickup and drop-off places'; end if;
  from_place := app.nearest_place(p_pickup_lat, p_pickup_lng);
  to_place := app.nearest_place(p_dropoff_lat, p_dropoff_lng);
  case p_type
    when 'private' then fare := public.distance_fare(km, plan.first_km, plan.per_km); rule := 'distance';
    when 'shared_commute' then fare := public.shared_seat_fare(km, plan.first_km, plan.per_km, plan.shared_seat_percent); rule := 'shared_seat';
    when 'airport' then
      if app.near_airport(p_pickup_lat, p_pickup_lng) then other_lat := p_dropoff_lat; other_lng := p_dropoff_lng;
      elsif app.near_airport(p_dropoff_lat, p_dropoff_lng) then other_lat := p_pickup_lat; other_lng := p_pickup_lng;
      else raise exception 'Airport transfers must start or end at Kigali International Airport';
      end if;
      select z.price into zone_price from public.airport_zones z join public.places p on p.id = z.place_id
      where z.place_id = app.nearest_place(other_lat, other_lng) and p.lat is not null and p.lng is not null
        and app.straight_km(p.lat, p.lng, other_lat, other_lng) <= 3;
      if zone_price is not null then fare := zone_price; rule := 'airport_zone';
      else
        fare := public.distance_fare(km, coalesce(tariff.airport_first_km, plan.first_km), coalesce(tariff.airport_per_km, plan.per_km));
        rule := 'airport_fallback';
      end if;
    else
      if qty < 1 then raise exception 'Hire length must be a whole number of hours or days'; end if;
      select case when p_type = 'hourly' then hourly_rate else daily_rate end into rate from public.firms where id = p_firm;
      if rate is null then raise exception 'This firm has no % rate', p_type; end if;
      fare := rate * qty; rule := p_type::text;
  end case;
  return jsonb_build_object('fare', fare, 'distanceKm', km, 'planName', plan.name, 'rule', rule, 'pickupPlace', from_place, 'dropoffPlace', to_place, 'distanceSource', source)
    || case when source = 'road' then jsonb_build_object('routeMinutes', road.minutes) else '{}'::jsonb end;
end $$;

-- Booking at a point: Step 13 adds the picked place names, and keeps where the km came from.
drop function public.create_booking_at(double precision, double precision, text, double precision, double precision, text, public.trip_type, public.payment_method, integer, timestamptz);
create function public.create_booking_at(p_pickup_lat double precision, p_pickup_lng double precision, p_pickup_address text,
  p_dropoff_lat double precision, p_dropoff_lng double precision, p_dropoff_address text,
  p_type public.trip_type, p_payment_method public.payment_method, p_hire_quantity integer default null, p_scheduled_for timestamptz default null,
  p_pickup_name text default null, p_dropoff_name text default null)
returns public.trips language plpgsql security definer set search_path = '' as $$
declare
  r public.riders;
  q jsonb;
  firm public.firms;
  pay public.payment_method := p_payment_method;
  route text;
  t public.trips;
  hire boolean := p_type in ('hourly', 'daily');
begin
  select * into r from public.riders where id = app.rider_id();
  if not found then raise exception 'Sign in first'; end if;
  if p_payment_method = 'company_account' and p_type <> 'shared_commute' and r.company_id is null then raise exception 'Only company staff can book this'; end if;
  if p_scheduled_for is not null and p_scheduled_for < now() then raise exception 'Pick a time in the future'; end if;
  q := public.quote_trip_at(p_type, p_pickup_lat, p_pickup_lng, p_dropoff_lat, p_dropoff_lng, case when hire then coalesce(p_hire_quantity, 1) end);
  select * into firm from public.firms where id = q->>'firmId';
  if p_type = 'shared_commute' then
    select id into route from public.commute_routes
    where archived_at is null and not paused and (q->>'pickupPlace') = any (stops) and (q->>'dropoffPlace') = any (stops)
      and ((r.company_id is not null and company_id = r.company_id) or (is_public and app.public_rides_on()))
    order by (company_id is not distinct from r.company_id) desc, id limit 1;
    if route is null then raise exception 'No shared route between these stops'; end if;
  end if;
  insert into public.trips (type, rider_id, company_id, firm_id, pickup, dropoff, pickup_lat, pickup_lng, pickup_address, dropoff_lat, dropoff_lng, dropoff_address,
                            pickup_name, dropoff_name, distance_km, distance_source, route_minutes,
                            hire_quantity, scheduled_for, fare, platform_fee, plan_name, status, payment_method, payment_status, commute_route_id)
  values (p_type, r.id, r.company_id, firm.id, q->>'pickupPlace', q->>'dropoffPlace',
          p_pickup_lat, p_pickup_lng, nullif(left(btrim(p_pickup_address), 200), ''), p_dropoff_lat, p_dropoff_lng, nullif(left(btrim(p_dropoff_address), 200), ''),
          nullif(left(btrim(p_pickup_name), 120), ''), nullif(left(btrim(p_dropoff_name), 120), ''),
          (q->>'distanceKm')::numeric, q->>'distanceSource', (q->>'routeMinutes')::integer,
          case when hire then coalesce(p_hire_quantity, 1) end, p_scheduled_for, (q->>'fare')::integer,
          public.platform_fee((q->>'fare')::integer, firm.fee_percent), (q->>'planName')::public.plan_name,
          case when p_scheduled_for is null then 'requested' else 'scheduled' end::public.trip_status, pay, 'pending', route)
  returning * into t;
  return t;
end $$;
revoke execute on function public.create_booking_at(double precision, double precision, text, double precision, double precision, text, public.trip_type, public.payment_method, integer, timestamptz, text, text) from public, anon;
grant execute on function public.create_booking_at(double precision, double precision, text, double precision, double precision, text, public.trip_type, public.payment_method, integer, timestamptz, text, text) to authenticated;
