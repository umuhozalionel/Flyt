-- Part 1 (approved 2026-11-21): the trip PIN never changes, and an accepted trip stays with its driver.
--
-- 1. The PIN is made once, when the trip is booked (trips_pin trigger), and can never be changed or removed
--    while the trip exists. Only the wrong-try count may change.
-- 2. Once a driver accepts (driver_arriving or later), only an Ops reassign can give the trip to another driver.
--    Automatic offers only move a trip between drivers while nobody has accepted it.
-- 3. The "driver on the way" notice carries the PIN, so the rider has it even without opening the trip.

-- ── 1. The PIN never changes ─────────────────────────────────────────────────────────────

create function app.trip_pin_guard() returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if tg_op = 'UPDATE' then
    if new.trip_id is distinct from old.trip_id or new.pin is distinct from old.pin then
      raise exception 'A trip PIN never changes';
    end if;
    return new;
  end if;
  -- Removing a PIN is only allowed together with its trip (on delete cascade).
  if exists (select 1 from public.trips where id = old.trip_id) then
    raise exception 'A trip PIN cannot be removed';
  end if;
  return old;
end $$;
create trigger trip_pins_guard before update or delete on public.trip_pins for each row execute function app.trip_pin_guard();

-- ── 2. An accepted trip stays with its driver ────────────────────────────────────────────

/** Accepted statuses: from here only an Ops reassign changes the driver. */
create function app.trip_lock_guard() returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if old.status in ('driver_arriving', 'driver_arrived', 'in_progress', 'completed')
     and (new.driver_id is distinct from old.driver_id or new.status in ('requested', 'assigned'))
     and coalesce(current_setting('app.ops_reassign', true), '') <> new.id then
    raise exception 'This trip is locked to the driver who accepted it. Only Ops can reassign it';
  end if;
  return new;
end $$;
create trigger trips_lock_guard before update on public.trips for each row execute function app.trip_lock_guard();

-- Reassign is the one way to move an accepted trip: it marks itself for the lock guard (this transaction only).
create or replace function public.reassign_driver(p_trip text, p_driver text) returns public.trips language plpgsql security definer set search_path = '' as $$
declare t public.trips;
begin
  perform app.require_dispatch(p_trip, p_driver);
  select * into t from public.trips where id = p_trip for update;
  if not found then raise exception 'Trip not found'; end if;
  if t.status not in ('assigned', 'driver_arriving') then raise exception 'This trip can no longer be reassigned'; end if;
  if t.driver_id = p_driver then raise exception 'This driver already has the trip'; end if;
  perform set_config('app.ops_reassign', p_trip, true);
  update public.job_offers set status = 'expired' where trip_id = t.id and status = 'pending';
  perform app.release(t);
  -- Back to assigned for the new driver, who gets a fresh offer. The PIN stays the same.
  update public.trips set status = 'assigned', accepted_at = null, updated_at = now(), auto_offer_ended = coalesce(auto_offer_ended, 'ops') where id = t.id;
  perform app.attach(p_trip, p_driver);
  perform set_config('app.ops_reassign', '', true);
  select * into t from public.trips where id = p_trip;
  return t;
end $$;

-- An offer can only be accepted while the trip is still waiting for that same driver.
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
  select * into t from public.trips where id = o.trip_id for update;
  if t.status <> 'assigned' or t.driver_id is distinct from o.driver_id then
    update public.job_offers set status = 'expired' where id = o.id;
    raise exception 'This trip has gone to another driver';
  end if;
  if p_accept then
    t := app.move_trip(o.trip_id, 'driver_arriving');
    update public.job_offers set status = 'accepted' where id = o.id;
  else
    update public.job_offers set status = 'declined' where id = o.id;
    perform app.release(t);
    perform app.move_trip(t.id, 'requested');
    update public.trips set driver_id = null, car_id = null, assigned_at = null where id = t.id;
    -- The next driver gets it (the one who declined never sees it again).
    perform app.auto_offer(t.id);
    select * into t from public.trips where id = o.trip_id;
  end if;
  return t;
end $$;

-- ── 3. The PIN in the "driver on the way" notice ─────────────────────────────────────────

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
        perform app.notify((select auth_user_id from public.drivers where id = old.driver_id), 'trip_cancelled_by_rider', 'Trip cancelled', 'The rider cancelled trip ' || new.id || '.', 'trip:' || new.id || ':cancelled', new.id);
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
