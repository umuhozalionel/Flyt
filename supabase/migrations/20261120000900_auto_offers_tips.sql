-- Driver dashboard and automatic offers (approved by Lionel 2026-11-20).
--
-- Automatic offers replace manual-only dispatch for rides booked "now":
--   * the system offers the trip to the best driver: nearest by GPS (zone when there is no GPS), respecting ride-type
--     preferences and heading home; a rider's favourite driver goes first when no more than 2 km farther than the nearest;
--   * each offer lasts 20 seconds; on decline or expiry the next driver gets it (never the same driver twice);
--   * after 3 tries the trip stays in the Ops queue for a person to assign;
--   * Ops can watch (Dispatch), take over a trip, or switch automatic offers off globally or per firm (Settings);
--   * scheduled rides still go through Dispatch.
-- Tips: the driver marks a tip "Received". Ops and firm admins read tips per driver (the existing tips policy).

-- ── Settings and switches ──
insert into public.app_settings values ('auto_offer_enabled', 'true');
alter table public.firms add column auto_offer boolean not null default true;

-- tries: how many drivers the system has offered the trip to. ended: 'tries' after 3 tries, 'ops' when a person took over.
alter table public.trips add column auto_offer_tries integer not null default 0 check (auto_offer_tries between 0 and 3);
alter table public.trips add column auto_offer_ended text check (auto_offer_ended in ('tries', 'ops'));
alter table public.job_offers add column auto boolean not null default false;

create or replace function public.set_setting(p_key text, p_value jsonb) returns void language plpgsql security definer set search_path = '' as $$
begin
  perform app.require_platform();
  if p_key = 'gps_road_factor' and (jsonb_typeof(p_value) <> 'number' or (p_value #>> '{}')::numeric not between 1 and 2) then
    raise exception 'The road factor must be between 1.0 and 2.0';
  end if;
  if p_key = 'events_keep_days' and (jsonb_typeof(p_value) <> 'number' or (p_value #>> '{}')::numeric not between 30 and 730 or (p_value #>> '{}')::numeric % 1 <> 0) then
    raise exception 'Keep events between 30 and 730 days';
  end if;
  if p_key = 'auto_offer_enabled' and jsonb_typeof(p_value) <> 'boolean' then raise exception 'Automatic offers are on or off'; end if;
  update public.app_settings set value = p_value where key = p_key;
  if not found then raise exception 'Unknown setting'; end if;
end $$;

/** Platform admins switch automatic offers on or off for one firm's drivers. */
create function public.set_firm_auto_offer(p_firm text, p_on boolean) returns public.firms language plpgsql security definer set search_path = '' as $$
declare f public.firms;
begin
  perform app.require_platform();
  update public.firms set auto_offer = coalesce(p_on, true) where id = p_firm returning * into f;
  if not found then raise exception 'Firm not found'; end if;
  return f;
end $$;

-- ── Choosing the driver ──

/**
 * Drivers the system may offer a trip to, best first. The same checks as a manual assignment (approved, online, free car,
 * active firm, hire trips stay with the booked firm), plus: the firm has automatic offers on, the driver accepts the ride type,
 * a driver heading home only gets trips to their home area, and nobody gets the same trip twice.
 * Order: a favourite of the rider within 2 km of the nearest, then nearest, then heading home, then best rated.
 */
create function app.auto_candidates(p_trip text) returns table (driver_id text, km numeric, favourite boolean, heading_home boolean)
language sql stable security definer set search_path = '' as $$
  with t as (select * from public.trips where id = p_trip),
  c as (
    select d.id, d.rating, app.driver_km_to(d.id, t.pickup) as km,
           exists (select 1 from public.favourite_drivers f where f.rider_id = t.rider_id and f.driver_id = d.id) as favourite,
           (p.heading_home_until > now()) is true as heading_home
    from t
    join public.drivers d on d.approval = 'approved' and d.status = 'online'
    join public.cars car on car.id = d.car_id and car.availability = 'available'
    join public.firms fm on fm.id = d.firm_id and fm.status = 'active' and fm.auto_offer
    left join public.driver_preferences p on p.driver_id = d.id
    where (t.type not in ('hourly', 'daily') or d.firm_id = t.firm_id)
      and (p.driver_id is null or t.type = any (p.ride_types))
      and (p.heading_home_until is null or p.heading_home_until <= now() or p.heading_home_zone = t.dropoff)
      and not exists (select 1 from public.job_offers o where o.trip_id = t.id and o.driver_id = d.id)
  )
  select c.id, c.km, c.favourite, c.heading_home from c
  order by (c.favourite and c.km <= (select min(km) from c) + 2) desc, c.km, c.heading_home desc, c.rating desc, c.id
$$;
revoke execute on function app.auto_candidates(text) from public, anon, authenticated;

/**
 * Offer a waiting "now" trip to the best driver, if automatic offers apply. Returns true when an offer went out.
 * After 3 tries the trip is marked and stays in the Ops queue; platform admins get a notice.
 */
create function app.auto_offer(p_trip text) returns boolean language plpgsql security definer set search_path = '' as $$
declare
  t public.trips;
  best text;
  a public.admins;
begin
  select * into t from public.trips where id = p_trip for update;
  if not found or t.status <> 'requested' or t.scheduled_for is not null or t.driver_id is not null or t.auto_offer_ended is not null then return false; end if;
  if (select value from public.app_settings where key = 'auto_offer_enabled') is distinct from 'true'::jsonb then return false; end if;
  if t.auto_offer_tries >= 3 then
    update public.trips set auto_offer_ended = 'tries' where id = t.id;
    for a in select * from public.admins where role = 'platform_admin' and active loop
      perform app.notify(a.auth_user_id, 'request_waiting', 'Needs a driver', 'No driver took trip ' || t.id || ' after 3 automatic offers. It is in the Dispatch queue.', 'trip:' || t.id || ':auto-ended', t.id);
    end loop;
    return false;
  end if;
  select c.driver_id into best from app.auto_candidates(t.id) c limit 1;
  if best is null then return false; end if;
  perform app.attach(t.id, best);
  update public.job_offers set auto = true where trip_id = t.id and driver_id = best and status = 'pending';
  update public.trips set auto_offer_tries = auto_offer_tries + 1 where id = t.id;
  perform app.move_trip(t.id, 'assigned');
  return true;
end $$;
revoke execute on function app.auto_offer(text) from public, anon, authenticated;

-- A new "now" booking gets its first offer straight away.
create function app.auto_offer_new_trip() returns trigger language plpgsql security definer set search_path = '' as $$
begin
  perform app.auto_offer(new.id);
  return null;
end $$;
create trigger trips_auto_offer after insert on public.trips for each row when (new.status = 'requested' and new.scheduled_for is null) execute function app.auto_offer_new_trip();

/** Expire pending offers whose 20 seconds have passed. Their trips go back to the queue, and the next driver gets an automatic offer. */
create or replace function public.expire_offers() returns integer language plpgsql security definer set search_path = '' as $$
declare
  o public.job_offers;
  t public.trips;
  n integer := 0;
begin
  for o in select * from public.job_offers where status = 'pending' and expires_at <= now() for update skip locked loop
    update public.job_offers set status = 'expired' where id = o.id;
    select * into t from public.trips where id = o.trip_id for update;
    if t.status = 'assigned' and t.driver_id = o.driver_id then
      perform app.release(t);
      perform app.move_trip(t.id, 'requested');
      update public.trips set driver_id = null, car_id = null, assigned_at = null where id = t.id;
      perform app.auto_offer(t.id);
    end if;
    n := n + 1;
  end loop;
  return n;
end $$;

create or replace function public.respond_offer(p_offer text, p_accept boolean) returns public.trips language plpgsql security definer set search_path = '' as $$
declare
  o public.job_offers;
  t public.trips;
begin
  select * into o from public.job_offers where id = p_offer for update;
  if not found or o.driver_id is distinct from app.driver_id() then raise exception 'Offer not found'; end if;
  if o.status <> 'pending' or o.expires_at <= now() then
    perform public.expire_offers();
    raise exception 'This offer has expired';
  end if;
  if p_accept then
    t := app.move_trip(o.trip_id, 'driver_arriving');
    update public.job_offers set status = 'accepted' where id = o.id;
  else
    update public.job_offers set status = 'declined' where id = o.id;
    select * into t from public.trips where id = o.trip_id;
    perform app.release(t);
    perform app.move_trip(t.id, 'requested');
    update public.trips set driver_id = null, car_id = null, assigned_at = null where id = t.id;
    -- The next driver gets it (the one who declined never sees it again).
    perform app.auto_offer(t.id);
    select * into t from public.trips where id = o.trip_id;
  end if;
  return t;
end $$;

-- A person assigning or reassigning takes the trip over: no more automatic offers for it.
create or replace function public.assign_driver(p_trip text, p_driver text) returns public.trips language plpgsql security definer set search_path = '' as $$
declare t public.trips;
begin
  perform public.expire_offers();
  perform app.require_dispatch(p_trip, p_driver);
  select * into t from public.trips where id = p_trip;
  if not found then raise exception 'Trip not found'; end if;
  if not exists (select 1 from app.trip_transitions where from_status = t.status and to_status = 'assigned') then
    raise exception 'A trip cannot move from % to assigned', t.status;
  end if;
  update public.trips set auto_offer_ended = 'ops' where id = p_trip and auto_offer_ended is null;
  perform app.attach(p_trip, p_driver);
  return app.move_trip(p_trip, 'assigned');
end $$;

create or replace function public.reassign_driver(p_trip text, p_driver text) returns public.trips language plpgsql security definer set search_path = '' as $$
declare t public.trips;
begin
  perform app.require_dispatch(p_trip, p_driver);
  select * into t from public.trips where id = p_trip for update;
  if not found then raise exception 'Trip not found'; end if;
  if t.status not in ('assigned', 'driver_arriving') then raise exception 'This trip can no longer be reassigned'; end if;
  if t.driver_id = p_driver then raise exception 'This driver already has the trip'; end if;
  update public.job_offers set status = 'expired' where trip_id = t.id and status = 'pending';
  perform app.release(t);
  -- Back to assigned for the new driver, who gets a fresh offer.
  update public.trips set status = 'assigned', accepted_at = null, updated_at = now(), auto_offer_ended = coalesce(auto_offer_ended, 'ops') where id = t.id;
  perform app.attach(p_trip, p_driver);
  select * into t from public.trips where id = p_trip;
  return t;
end $$;

/** Ops takes a trip over: the system stops offering it. A pending offer stays open; Ops can reassign it. */
create function public.stop_auto_offer(p_trip text) returns public.trips language plpgsql security definer set search_path = '' as $$
declare t public.trips;
begin
  perform app.require_platform();
  update public.trips set auto_offer_ended = 'ops' where id = p_trip and auto_offer_ended is null returning * into t;
  if not found then
    select * into t from public.trips where id = p_trip;
    if not found then raise exception 'Trip not found'; end if;
  end if;
  return t;
end $$;

-- Every 5 seconds: expire offers past their 20 seconds (the next driver gets the trip), and offer waiting trips
-- to drivers who have come online since. pg_cron 1.5+ takes seconds.
create function app.run_auto_offers() returns void language plpgsql security definer set search_path = '' as $$
declare id text;
begin
  perform public.expire_offers();
  for id in select t.id from public.trips t where t.status = 'requested' and t.scheduled_for is null and t.auto_offer_ended is null order by t.created_at loop
    perform app.auto_offer(id);
  end loop;
end $$;
select cron.schedule('flyt-auto-offers', '5 seconds', 'select app.run_auto_offers()');

-- ── Tips: the driver marks a tip received ──
alter table public.tips add column driver_received_at timestamptz;

/** The driver says the MoMo tip reached them. Only the tip's own driver; Flyt never sees the money. */
create function public.mark_tip_received(p_tip uuid) returns public.tips language plpgsql security definer set search_path = '' as $$
declare x public.tips;
begin
  if app.driver_id() is null then raise exception 'Sign in first'; end if;
  update public.tips set driver_received_at = coalesce(driver_received_at, now()) where id = p_tip and driver_id = app.driver_id() returning * into x;
  if not found then raise exception 'Tip not found'; end if;
  return x;
end $$;

revoke execute on function public.set_firm_auto_offer(text, boolean), public.stop_auto_offer(text), public.mark_tip_received(uuid) from public, anon;
grant execute on function public.set_firm_auto_offer(text, boolean), public.stop_auto_offer(text), public.mark_tip_received(uuid) to authenticated;
