-- Phase 10: live driver GPS (approved 2026-11-20).
-- The driver app sends its position about every 10 seconds, only while the driver is online or on a trip.
-- Stored: each driver's last position only, plus the route points of a trip (for incidents), deleted after 30 days.
-- Who sees a position: the driver; riders only for the driver of their own active trip; firm admins only
-- their own drivers; platform admins every online driver. Nobody sees an offline driver: going offline deletes it.

create table public.driver_positions (
  driver_id text primary key references public.drivers (id) on delete cascade,
  lat double precision not null,
  lng double precision not null,
  accuracy_m real,
  heading real,
  speed_mps real,
  at timestamptz not null default now()
);
alter table public.driver_positions enable row level security;

create table public.trip_route_points (
  id bigint generated always as identity primary key,
  trip_id text not null references public.trips (id) on delete cascade,
  driver_id text not null references public.drivers (id) on delete cascade,
  lat double precision not null,
  lng double precision not null,
  at timestamptz not null default now()
);
create index trip_route_points_trip on public.trip_route_points (trip_id, at);
create index trip_route_points_at on public.trip_route_points (at);
alter table public.trip_route_points enable row level security;

/** Trip statuses where the rider may see their driver on the map. */
create function app.trip_live(s public.trip_status) returns boolean language sql immutable as $$
  select s in ('assigned', 'driver_arriving', 'driver_arrived', 'in_progress')
$$;

create policy "positions: own, own active trip's driver, firm's or all online drivers" on public.driver_positions for select to authenticated using (
  driver_id = app.driver_id()
  or exists (
    select 1 from public.drivers d
    where d.id = driver_positions.driver_id and d.status <> 'offline'
      and (app.is_platform() or (app.admin_firm() is not null and d.firm_id = app.admin_firm()))
  )
  or exists (
    select 1 from public.trips t
    where t.driver_id = driver_positions.driver_id and t.rider_id = app.rider_id() and app.trip_live(t.status)
  )
);

create policy "route points: platform, or the trip's firm" on public.trip_route_points for select to authenticated using (
  app.is_platform()
  or exists (select 1 from public.trips t where t.id = trip_route_points.trip_id and app.admin_firm() is not null and t.firm_id = app.admin_firm())
);

-- No direct writes: positions come only through report_position().
revoke insert, update, delete on public.driver_positions, public.trip_route_points from anon, authenticated;

/** The signed-in driver's position. Refused while offline. Ignored when sent again within 5 seconds. */
create function public.report_position(p_lat double precision, p_lng double precision, p_accuracy real default null, p_heading real default null, p_speed real default null)
returns void language plpgsql security definer set search_path = '' as $$
declare
  d public.drivers;
  last_at timestamptz;
  live_trip text;
begin
  select * into d from public.drivers where id = app.driver_id();
  if not found then raise exception 'Sign in first'; end if;
  if d.status = 'offline' then raise exception 'Go online to share your location'; end if;
  -- Rwanda, with a margin. Anything else is a bad reading.
  if p_lat is null or p_lng is null or p_lat not between -2.95 and -1.0 or p_lng not between 28.8 and 31.0 then
    raise exception 'This location is outside Rwanda';
  end if;
  select at into last_at from public.driver_positions where driver_id = d.id;
  if last_at is not null and last_at > now() - interval '5 seconds' then return; end if;
  insert into public.driver_positions (driver_id, lat, lng, accuracy_m, heading, speed_mps, at)
  values (d.id, p_lat, p_lng, p_accuracy, p_heading, p_speed, now())
  on conflict (driver_id) do update set lat = excluded.lat, lng = excluded.lng, accuracy_m = excluded.accuracy_m, heading = excluded.heading, speed_mps = excluded.speed_mps, at = excluded.at;
  if d.status = 'on_trip' then
    select id into live_trip from public.trips where driver_id = d.id and status in ('driver_arriving', 'driver_arrived', 'in_progress') order by updated_at desc limit 1;
    if live_trip is not null then
      insert into public.trip_route_points (trip_id, driver_id, lat, lng) values (live_trip, d.id, p_lat, p_lng);
    end if;
  end if;
end $$;
grant execute on function public.report_position(double precision, double precision, real, real, real) to authenticated;

/** Going offline removes the last position at once, so nobody can see an offline driver. */
create function app.forget_offline_position() returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if new.status = 'offline' then delete from public.driver_positions where driver_id = new.id; end if;
  return new;
end $$;
create trigger forget_offline_position after update of status on public.drivers for each row when (new.status = 'offline') execute function app.forget_offline_position();

/** Daily: route points older than 30 days are deleted; last positions older than a day (a phone that went quiet) too. */
create function app.delete_old_gps() returns void language sql security definer set search_path = '' as $$
  delete from public.trip_route_points where at < now() - interval '30 days';
  delete from public.driver_positions where at < now() - interval '1 day';
$$;
select cron.schedule('flyt-gps-cleanup', '15 1 * * *', 'select app.delete_old_gps()');

-- The road factor: GPS gives a straight line; roads are longer. Distance to pickup = straight km x this factor.
-- An Ops setting (not a constant), to be tuned from real trails after the pilot.
insert into public.app_settings values ('gps_road_factor', '1.3');

create or replace function public.set_setting(p_key text, p_value jsonb) returns void language plpgsql security definer set search_path = '' as $$
begin
  perform app.require_platform();
  if p_key = 'gps_road_factor' and (jsonb_typeof(p_value) <> 'number' or (p_value #>> '{}')::numeric not between 1 and 2) then
    raise exception 'The road factor must be between 1.0 and 2.0';
  end if;
  update public.app_settings set value = p_value where key = p_key;
  if not found then raise exception 'Unknown setting'; end if;
end $$;

/** Straight-line km between two points (haversine). */
create function app.straight_km(lat1 double precision, lng1 double precision, lat2 double precision, lng2 double precision) returns numeric language sql immutable as $$
  select (6371 * 2 * asin(sqrt(power(sin(radians(lat2 - lat1) / 2), 2) + cos(radians(lat1)) * cos(radians(lat2)) * power(sin(radians(lng2 - lng1) / 2), 2))))::numeric
$$;

/**
 * Road km from a driver to a place (same rule as lib/gps.ts). With a GPS position from the last 2 minutes:
 * straight km x the road factor, to one decimal. Otherwise (no GPS, or a place without a map position): the zone table.
 */
create function app.driver_km_to(p_driver text, p_place text) returns numeric language sql stable security definer set search_path = '' as $$
  select coalesce(
    (select round(app.straight_km(pos.lat, pos.lng, pl.lat, pl.lng) * coalesce((select (value #>> '{}')::numeric from public.app_settings where key = 'gps_road_factor'), 1.3), 1)
     from public.driver_positions pos, public.places pl
     where pos.driver_id = p_driver and pos.at > now() - interval '2 minutes' and pl.id = p_place and pl.lat is not null and pl.lng is not null),
    (select case when d.zone = p_place then 0 else coalesce(app.distance_km(d.zone, p_place), 0) end from public.drivers d where d.id = p_driver)
  )
$$;

-- Pickup estimates now use live GPS when a driver has it, zones otherwise. Fares are unchanged (they use the place table).
create or replace function public.pickup_etas(p_pickup text, p_types public.trip_type[]) returns jsonb language sql stable security definer set search_path = '' as $$
  select coalesce(jsonb_object_agg(type, minutes), '{}') from (
    select t.type, min(ceil(app.driver_km_to(d.id, p_pickup) * 2.5)::integer + 2) as minutes
    from unnest(p_types) as t(type)
    join public.firms f on f.status = 'active' and (t.type <> 'hourly' or f.hourly_rate is not null) and (t.type <> 'daily' or f.daily_rate is not null)
    join public.drivers d on d.firm_id = f.id and d.approval = 'approved' and d.status = 'online'
    join public.cars c on c.id = d.car_id and c.availability = 'available'
    group by t.type
  ) etas
$$;

create or replace function app.set_pickup_eta() returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if new.status = 'driver_arriving' and old.status is distinct from 'driver_arriving' and new.driver_id is not null then
    new.pickup_eta_minutes := ceil(app.driver_km_to(new.driver_id, new.pickup) * 2.5)::integer + 2;
  end if;
  return new;
end $$;

alter publication supabase_realtime add table public.driver_positions;
