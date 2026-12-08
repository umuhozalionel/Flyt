-- Step 9: platform-admin edit controls on every Ops record, enforced here so no screen can get round them.
-- * Delete means archive: hidden from lists, kept in the database, restorable by platform admins.
--   Completed trips, and any trip on a receipt or invoice, are never archived.
-- * Every change carries an optional reason (required for money, trips, archive and restore) into the audit log.
-- * Void trip: a completed trip (always on a receipt or an invoice) is marked void with a reason, its fare goes to 0
--   (off totals and payouts, a credit line on the next invoice when it was already invoiced), and Ops is told an EBM
--   credit note is needed. Voided trips are never archived or deleted.
-- * Trips: edit time, pickup, drop-off and a note (live trips notify the customer and driver); end for the driver;
--   mark payment paid or failed; book again. Pricing changes can start at a set time. Routes can be paused.
-- Firm admins keep only what they could do before; every new function here is for platform admins.

-- ── Archive columns ──
alter table public.firms add column archived_at timestamptz, add column archive_reason text;
alter table public.drivers add column archived_at timestamptz, add column archive_reason text;
alter table public.cars add column archived_at timestamptz, add column archive_reason text;
alter table public.riders add column archived_at timestamptz, add column archive_reason text,
  add column suspended_at timestamptz, add column suspend_reason text;
alter table public.companies add column archived_at timestamptz, add column archive_reason text;
alter table public.commute_routes add column archived_at timestamptz, add column archive_reason text,
  add column paused boolean not null default false;
alter table public.places add column archived_at timestamptz, add column archive_reason text;
alter table public.incidents add column archived_at timestamptz, add column archive_reason text;
alter table public.admins add column archived_at timestamptz, add column archive_reason text;
alter table public.trips add column archived_at timestamptz, add column archive_reason text,
  add column ops_note text check (char_length(ops_note) <= 500),
  add column voided_at timestamptz, add column void_reason text,
  add column ebm_credit_note_needed boolean not null default false, add column ebm_credit_note_at timestamptz,
  add constraint trips_void_only_completed check (voided_at is null or status = 'completed'),
  add constraint trips_never_archive_money check (archived_at is null or (status in ('cancelled_by_rider', 'cancelled_by_driver', 'no_driver_found') and receipt_no is null and voided_at is null));

alter table public.notifications drop constraint notifications_type_check;
alter table public.notifications add constraint notifications_type_check check (type in (
  'offer_new', 'trip_cancelled_by_rider', 'trip_cancelled_by_ops', 'scheduled_reminder', 'document_expiring_30', 'document_expiring_7', 'document_approved', 'document_rejected',
  'account_approved', 'account_suspended', 'payment_confirmed',
  'driver_assigned', 'driver_arriving', 'driver_arrived', 'trip_started', 'receipt_ready',
  'invoice_sent', 'incident_opened', 'request_waiting', 'chat_message', 'trip_paused_long', 'trip_changed'));

-- ── The reason for a change, carried into the audit log ──
-- The app sends the reason just before the change (same signed-in person, within 2 minutes); the audit trigger adds it.
create table public.change_reasons (
  auth_user_id uuid primary key,
  reason text not null check (char_length(reason) between 1 and 300),
  at timestamptz not null default now()
);
alter table public.change_reasons enable row level security;
revoke all on public.change_reasons from public, anon, authenticated;

create function public.set_change_reason(p_reason text) returns void language plpgsql security definer set search_path = '' as $$
begin
  if auth.uid() is null then raise exception 'Sign in first' using errcode = '42501'; end if;
  if nullif(trim(p_reason), '') is null then
    delete from public.change_reasons where auth_user_id = auth.uid();
    return;
  end if;
  insert into public.change_reasons (auth_user_id, reason) values (auth.uid(), left(trim(p_reason), 300))
  on conflict (auth_user_id) do update set reason = excluded.reason, at = now();
end $$;

/** The reason for the change being made now: set in this transaction (app.reason), or just before by this person. */
create function app.current_reason() returns text language sql stable security definer set search_path = '' as $$
  select coalesce(nullif(current_setting('app.reason', true), ''),
    (select reason from public.change_reasons where auth_user_id = auth.uid() and at > now() - interval '2 minutes'))
$$;

/** Functions that need a reason take it as an argument and keep it for this transaction's audit rows. */
create function app.need_reason(p_reason text) returns text language plpgsql security definer set search_path = '' as $$
declare r text := left(trim(coalesce(p_reason, '')), 300);
begin
  if r = '' then raise exception 'Give a reason'; end if;
  perform set_config('app.reason', r, true);
  return r;
end $$;

create or replace function app.audit() returns trigger language plpgsql security definer set search_path = '' as $$
declare
  key_col text := TG_ARGV[0];
  watch text[] := case when TG_NARGS > 1 then string_to_array(TG_ARGV[1], ',') else null end;
  old_row jsonb := case when TG_OP <> 'INSERT' then to_jsonb(old) else null end;
  new_row jsonb := case when TG_OP <> 'DELETE' then to_jsonb(new) else null end;
  diff jsonb := '{}';
  col text;
  who record;
  why text := app.current_reason();
begin
  old_row := old_row - 'secret' - 'phone_key' - 'auth_user_id';
  new_row := new_row - 'secret' - 'phone_key' - 'auth_user_id';
  if TG_OP = 'UPDATE' then
    for col in select jsonb_object_keys(new_row) loop
      if (watch is null or col = any (watch)) and (old_row -> col) is distinct from (new_row -> col) then
        diff := diff || jsonb_build_object(col, jsonb_build_object('from', old_row -> col, 'to', new_row -> col));
      end if;
    end loop;
    if diff = '{}' then return null; end if;
  elsif TG_OP = 'INSERT' then
    diff := case when watch is null then new_row else (select coalesce(jsonb_object_agg(k, v), '{}') from jsonb_each(new_row) e(k, v) where k = any (watch) or k = key_col) end;
  else
    diff := case when watch is null then old_row else (select coalesce(jsonb_object_agg(k, v), '{}') from jsonb_each(old_row) e(k, v) where k = any (watch) or k = key_col) end;
  end if;
  if why is not null then diff := diff || jsonb_build_object('_reason', why); end if;
  select * into who from app.actor();
  insert into public.audit_log (actor_auth_id, actor_name, actor_role, action, entity, entity_id, changes)
  values (who.auth_id, who.name, who.role,
    case TG_OP when 'INSERT' then 'added' when 'UPDATE' then 'changed' else 'removed' end,
    TG_TABLE_NAME, coalesce(new_row ->> key_col, old_row ->> key_col, '?'), diff);
  return null;
end $$;

-- What is logged now also covers archive, void, trip edits, customers and incidents.
drop trigger audit on public.trips;
create trigger audit after update on public.trips for each row
  execute function app.audit('id', 'fare,platform_fee,payment_status,payment_method,corrections,archived_at,voided_at,void_reason,ebm_credit_note_at,scheduled_for,pickup,dropoff,pickup_address,dropoff_address,ops_note');
drop trigger audit on public.drivers;
create trigger audit after insert or update or delete on public.drivers for each row
  execute function app.audit('id', 'name,phone,firm_id,approval,suspend_after_trip,zone,car_id,tip_momo_number,email,archived_at');
drop trigger audit on public.cars;
create trigger audit after insert or update or delete on public.cars for each row
  execute function app.audit('id', 'firm_id,plate,make,model,colour,year,seats,power,zone,archived_at');
create trigger audit after insert or update or delete on public.riders for each row
  execute function app.audit('id', 'name,phone,email,language,company_id,archived_at,suspended_at');
create trigger audit after insert or update or delete on public.incidents for each row
  execute function app.audit('id', 'type,status,notes,archived_at');

-- ── Rules every path obeys ──
/** Archived or suspended people, places, routes and companies cannot be used for a new booking. */
create function app.booking_guard() returns trigger language plpgsql security definer set search_path = '' as $$
declare r public.riders;
begin
  select * into r from public.riders where id = new.rider_id;
  if r.archived_at is not null or r.suspended_at is not null then raise exception 'This account cannot book rides. Contact Flyt support'; end if;
  if exists (select 1 from public.places p where p.id in (new.pickup, new.dropoff) and p.archived_at is not null) then
    raise exception 'This place is no longer available';
  end if;
  if new.commute_route_id is not null and exists (select 1 from public.commute_routes c where c.id = new.commute_route_id and (c.archived_at is not null or c.paused)) then
    raise exception 'This route is paused';
  end if;
  if new.payment_method = 'company_account' and exists (select 1 from public.companies c where c.id = new.company_id and (c.archived_at is not null or c.status <> 'active')) then
    raise exception 'Your company account cannot be used right now';
  end if;
  return new;
end $$;
create trigger trips_booking_guard before insert on public.trips for each row execute function app.booking_guard();

/** An archived driver is never given a trip; an archived car never goes on a driver. */
create function app.trip_driver_guard() returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if new.driver_id is distinct from old.driver_id and new.driver_id is not null
     and exists (select 1 from public.drivers d where d.id = new.driver_id and d.archived_at is not null) then
    raise exception 'This driver is archived';
  end if;
  return new;
end $$;
create trigger trips_driver_guard before update of driver_id on public.trips for each row execute function app.trip_driver_guard();

create function app.driver_archive_guard() returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if new.archived_at is not null and new.status <> 'offline' and new.status is distinct from old.status then
    raise exception 'This driver is archived';
  end if;
  if new.archived_at is not null and new.approval = 'approved' and old.approval <> 'approved' then
    raise exception 'Restore the driver before approving them';
  end if;
  if new.car_id is distinct from old.car_id and new.car_id is not null
     and exists (select 1 from public.cars c where c.id = new.car_id and c.archived_at is not null) then
    raise exception 'This car is archived';
  end if;
  return new;
end $$;
create trigger drivers_archive_guard before update on public.drivers for each row execute function app.driver_archive_guard();

-- ── Archive and restore ──
create function app.archive_table(p_kind text) returns text language sql immutable as $$
  select case p_kind
    when 'firm' then 'firms' when 'driver' then 'drivers' when 'car' then 'cars' when 'customer' then 'riders'
    when 'company' then 'companies' when 'route' then 'commute_routes' when 'place' then 'places'
    when 'incident' then 'incidents' when 'trip' then 'trips' when 'admin' then 'admins' end
$$;

create function public.archive_record(p_kind text, p_id text, p_reason text) returns void language plpgsql security definer set search_path = '' as $$
declare
  tbl text := app.archive_table(p_kind);
  why text;
  done integer;
  t public.trips;
begin
  perform app.require_platform();
  if tbl is null then raise exception 'Unknown record type'; end if;
  why := app.need_reason(p_reason);
  if p_kind = 'trip' then
    select * into t from public.trips where id = p_id;
    if not found then raise exception 'Trip not found'; end if;
    if t.status = 'completed' or t.voided_at is not null or t.receipt_no is not null then
      raise exception 'A completed trip, or a trip on a receipt or invoice, is never archived';
    end if;
    if t.status not in ('cancelled_by_rider', 'cancelled_by_driver', 'no_driver_found') then raise exception 'Only a cancelled trip can be archived'; end if;
    if exists (select 1 from public.fee_invoices i, jsonb_array_elements(i.lines || i.adjustments) l where l->>'tripId' = p_id)
       or exists (select 1 from public.company_invoices i, jsonb_array_elements(i.lines || i.adjustments) l where l->>'tripId' = p_id) then
      raise exception 'A completed trip, or a trip on a receipt or invoice, is never archived';
    end if;
  elsif p_kind = 'driver' then
    if exists (select 1 from public.trips where driver_id = p_id and status in ('assigned', 'driver_arriving', 'driver_arrived', 'in_progress')) then
      raise exception 'This driver has a trip going on. Archive them after it ends';
    end if;
    update public.drivers set status = 'offline' where id = p_id;
  elsif p_kind = 'car' then
    if exists (select 1 from public.trips where car_id = p_id and status in ('assigned', 'driver_arriving', 'driver_arrived', 'in_progress')) then
      raise exception 'This car is on a trip. Archive it after the trip ends';
    end if;
    update public.drivers set car_id = null where car_id = p_id;
    update public.cars set availability = 'out_of_service' where id = p_id;
  elsif p_kind = 'firm' then
    if exists (select 1 from public.drivers where firm_id = p_id and archived_at is null) or exists (select 1 from public.cars where firm_id = p_id and archived_at is null) then
      raise exception 'Archive or move this firm''s drivers and cars first';
    end if;
    if exists (select 1 from public.firms where id = p_id and type = 'flyt_direct') then raise exception 'Flyt Ltd cannot be archived'; end if;
    update public.firms set status = 'suspended' where id = p_id;
  elsif p_kind = 'customer' then
    if exists (select 1 from public.trips where rider_id = p_id and status in ('requested', 'scheduled', 'assigned', 'driver_arriving', 'driver_arrived', 'in_progress')) then
      raise exception 'This customer has a trip booked or going on';
    end if;
  elsif p_kind = 'incident' then
    if exists (select 1 from public.incidents where id = p_id and status <> 'closed') then raise exception 'Close the incident first'; end if;
  elsif p_kind = 'admin' then
    if exists (select 1 from public.admins where id = p_id and auth_user_id = auth.uid()) then raise exception 'You cannot archive yourself'; end if;
    update public.admins set active = false, deactivated_at = coalesce(deactivated_at, now()) where id = p_id;
  end if;
  execute format('update public.%I set archived_at = now(), archive_reason = $1 where id = $2 and archived_at is null', tbl) using why, p_id;
  get diagnostics done = row_count;
  if done = 0 then raise exception 'Not found, or already archived'; end if;
end $$;

/** Restore puts the record back in the lists. Firms stay suspended, cars out of service and team members turned off until an admin switches them on. */
create function public.restore_record(p_kind text, p_id text, p_reason text) returns void language plpgsql security definer set search_path = '' as $$
declare
  tbl text := app.archive_table(p_kind);
  done integer;
begin
  perform app.require_platform();
  if tbl is null then raise exception 'Unknown record type'; end if;
  perform app.need_reason(p_reason);
  execute format('update public.%I set archived_at = null, archive_reason = null where id = $1 and archived_at is not null', tbl) using p_id;
  get diagnostics done = row_count;
  if done = 0 then raise exception 'Not found, or not archived'; end if;
end $$;

-- ── Customers ──
create function public.ops_update_customer(p_rider text, p_name text, p_phone text, p_language public.language, p_reason text default null) returns public.riders
language plpgsql security definer set search_path = '' as $$
declare r public.riders;
begin
  perform app.require_platform();
  if nullif(trim(p_reason), '') is not null then perform app.need_reason(p_reason); end if;
  if nullif(trim(p_name), '') is null then raise exception 'Enter a name'; end if;
  update public.riders set name = left(trim(p_name), 120), phone = nullif(trim(coalesce(p_phone, '')), ''), language = p_language where id = p_rider returning * into r;
  if not found then raise exception 'Customer not found'; end if;
  return r;
end $$;

create function public.set_customer_suspended(p_rider text, p_suspended boolean, p_reason text) returns public.riders language plpgsql security definer set search_path = '' as $$
declare r public.riders;
begin
  perform app.require_platform();
  perform app.need_reason(p_reason);
  update public.riders set suspended_at = case when p_suspended then coalesce(suspended_at, now()) end,
    suspend_reason = case when p_suspended then left(trim(p_reason), 300) end
  where id = p_rider returning * into r;
  if not found then raise exception 'Customer not found'; end if;
  return r;
end $$;

create function public.unlink_customer_company(p_rider text, p_reason text) returns public.riders language plpgsql security definer set search_path = '' as $$
declare r public.riders;
begin
  perform app.require_platform();
  perform app.need_reason(p_reason);
  update public.riders set company_id = null where id = p_rider and company_id is not null returning * into r;
  if not found then raise exception 'This customer is not linked to a company'; end if;
  return r;
end $$;

-- ── Trips ──
/** Edit a trip: time (scheduled rides), pickup (until the driver arrives), drop-off (until it ends), and an Ops note. Fare stays as booked. */
create function public.ops_edit_trip(p_trip text, p jsonb, p_reason text) returns public.trips language plpgsql security definer set search_path = '' as $$
declare
  t public.trips;
  pl public.places;
  live boolean;
  what text[] := '{}';
  rider_user uuid;
  driver_user uuid;
begin
  perform app.require_platform();
  perform app.need_reason(p_reason);
  select * into t from public.trips where id = p_trip for update;
  if not found then raise exception 'Trip not found'; end if;
  if p ? 'scheduledFor' then
    if t.status <> 'scheduled' then raise exception 'Only a scheduled ride''s time can change'; end if;
    if (p->>'scheduledFor')::timestamptz < now() then raise exception 'Pick a time in the future'; end if;
    update public.trips set scheduled_for = (p->>'scheduledFor')::timestamptz where id = p_trip;
    what := array_append(what, 'time');
  end if;
  if p ? 'pickup' then
    if t.status not in ('requested', 'scheduled', 'assigned', 'driver_arriving') then raise exception 'The pickup can change only until the driver arrives'; end if;
    select * into pl from public.places where id = p->>'pickup' and archived_at is null;
    if not found then raise exception 'Choose a place from the list'; end if;
    if pl.id = t.dropoff and t.dropoff_lat is null then raise exception 'Choose different pickup and drop-off places'; end if;
    update public.trips set pickup = pl.id, pickup_lat = pl.lat, pickup_lng = pl.lng, pickup_address = null where id = p_trip;
    what := array_append(what, 'pickup');
  end if;
  if p ? 'dropoff' then
    if t.status not in ('requested', 'scheduled', 'assigned', 'driver_arriving', 'driver_arrived', 'in_progress') then raise exception 'The drop-off can change only until the trip ends'; end if;
    select * into pl from public.places where id = p->>'dropoff' and archived_at is null;
    if not found then raise exception 'Choose a place from the list'; end if;
    update public.trips set dropoff = pl.id, dropoff_lat = pl.lat, dropoff_lng = pl.lng, dropoff_address = null where id = p_trip;
    what := array_append(what, 'drop-off');
  end if;
  if p ? 'opsNote' then
    update public.trips set ops_note = nullif(left(trim(p->>'opsNote'), 500), '') where id = p_trip;
  end if;
  update public.trips set updated_at = now() where id = p_trip returning * into t;
  live := t.status in ('requested', 'scheduled', 'assigned', 'driver_arriving', 'driver_arrived', 'in_progress');
  if live and array_length(what, 1) > 0 then
    select auth_user_id into rider_user from public.riders where id = t.rider_id;
    perform app.notify(rider_user, 'trip_changed', 'Trip changed', 'Flyt changed your trip ' || t.id || ' (' || array_to_string(what, ', ') || ').',
      'trip:' || t.id || ':changed:' || extract(epoch from clock_timestamp())::bigint, t.id);
    if t.driver_id is not null then
      select auth_user_id into driver_user from public.drivers where id = t.driver_id;
      perform app.notify(driver_user, 'trip_changed', 'Trip changed', 'Flyt changed trip ' || t.id || ' (' || array_to_string(what, ', ') || ').',
        'trip:' || t.id || ':changed:' || extract(epoch from clock_timestamp())::bigint, t.id);
    end if;
  end if;
  return t;
end $$;

/** End a trip for the driver (for example their phone died). The fare stays as booked. */
create function public.ops_end_trip(p_trip text, p_reason text) returns public.trips language plpgsql security definer set search_path = '' as $$
declare t public.trips;
begin
  perform app.require_platform();
  perform app.need_reason(p_reason);
  select * into t from public.trips where id = p_trip for update;
  if not found then raise exception 'Trip not found'; end if;
  if t.status <> 'in_progress' then raise exception 'Only a trip in progress can be ended'; end if;
  t := app.move_trip(p_trip, 'completed');
  update public.trips set receipt_no = 'EBM-' || to_char(now() at time zone 'Africa/Kigali', 'YYYY') || '-' || (10000 + floor(random() * 89999))::integer,
    ops_note = left(concat_ws(' · ', ops_note, 'Ended by Ops: ' || trim(p_reason)), 500)
  where id = p_trip returning * into t;
  perform app.release(t);
  return t;
end $$;

create function public.ops_set_payment(p_trip text, p_status public.payment_status, p_reason text) returns public.trips language plpgsql security definer set search_path = '' as $$
declare t public.trips;
begin
  perform app.require_platform();
  perform app.need_reason(p_reason);
  if p_status not in ('paid', 'failed') then raise exception 'Mark the payment paid or failed'; end if;
  select * into t from public.trips where id = p_trip for update;
  if not found then raise exception 'Trip not found'; end if;
  if t.status <> 'completed' then raise exception 'Only a completed trip''s payment can be marked'; end if;
  if t.payment_method = 'company_account' then raise exception 'Company trips are paid on the company invoice'; end if;
  if t.payment_status = p_status then raise exception 'The payment is already marked this way'; end if;
  update public.trips set payment_status = p_status, updated_at = now() where id = p_trip returning * into t;
  return t;
end $$;

/** Book again: a new trip for the same customer with the same places, type, payment and fare, waiting for a driver. */
create function public.ops_book_again(p_trip text, p_reason text) returns public.trips language plpgsql security definer set search_path = '' as $$
declare
  t public.trips;
  n public.trips;
begin
  perform app.require_platform();
  perform app.need_reason(p_reason);
  select * into t from public.trips where id = p_trip;
  if not found then raise exception 'Trip not found'; end if;
  if t.status not in ('cancelled_by_rider', 'cancelled_by_driver', 'no_driver_found') then raise exception 'Only a cancelled trip can be booked again'; end if;
  insert into public.trips (type, rider_id, company_id, firm_id, pickup, dropoff, pickup_lat, pickup_lng, pickup_address, dropoff_lat, dropoff_lng, dropoff_address,
    distance_km, hire_quantity, fare, platform_fee, plan_name, status, payment_method, payment_status, commute_route_id, ops_note)
  values (t.type, t.rider_id, t.company_id, t.firm_id, t.pickup, t.dropoff, t.pickup_lat, t.pickup_lng, t.pickup_address, t.dropoff_lat, t.dropoff_lng, t.dropoff_address,
    t.distance_km, t.hire_quantity, t.fare, t.platform_fee, t.plan_name, 'requested', t.payment_method,
    case when t.payment_method = 'company_account' then 'billed_to_company' else 'pending' end::public.payment_status, t.commute_route_id,
    'Booked again by Ops from ' || t.id)
  returning * into n;
  return n;
end $$;

-- Reassign: platform admins may also move a trip whose driver has arrived (the customer is still waiting).
create or replace function public.reassign_driver(p_trip text, p_driver text) returns public.trips language plpgsql security definer set search_path = '' as $$
declare t public.trips;
begin
  perform app.require_dispatch(p_trip, p_driver);
  select * into t from public.trips where id = p_trip for update;
  if not found then raise exception 'Trip not found'; end if;
  if t.status not in ('assigned', 'driver_arriving') and not (t.status = 'driver_arrived' and app.is_platform()) then raise exception 'This trip can no longer be reassigned'; end if;
  if t.driver_id = p_driver then raise exception 'This driver already has the trip'; end if;
  perform set_config('app.ops_reassign', p_trip, true);
  update public.job_offers set status = 'expired' where trip_id = t.id and status = 'pending';
  perform app.release(t);
  update public.trips set status = 'assigned', accepted_at = null, arrived_at = null, updated_at = now(), auto_offer_ended = coalesce(auto_offer_ended, 'ops') where id = t.id;
  perform app.attach(p_trip, p_driver);
  perform set_config('app.ops_reassign', '', true);
  select * into t from public.trips where id = p_trip;
  return t;
end $$;

-- ── Void trip ──
create function public.void_trip(p_trip text, p_reason text) returns public.trips language plpgsql security definer set search_path = '' as $$
declare
  t public.trips;
  why text;
  pct integer;
begin
  perform app.require_platform();
  why := app.need_reason(p_reason);
  select * into t from public.trips where id = p_trip for update;
  if not found then raise exception 'Trip not found'; end if;
  if t.voided_at is not null then raise exception 'This trip is already void'; end if;
  if t.status <> 'completed' then raise exception 'Only a completed trip can be voided. Cancel a trip that has not ended'; end if;
  pct := coalesce((t.corrections -> 0 ->> 'feePercent')::integer, case when t.fare > 0 then round(t.platform_fee * 100.0 / t.fare)::integer else 0 end);
  update public.trips set
    corrections = corrections || jsonb_build_array(jsonb_build_object('at', now(), 'byAdminId', app.admin_id(), 'fromFare', t.fare, 'toFare', 0,
      'reason', left('Void: ' || why, 200), 'feePercent', pct, 'void', true)),
    fare = 0, platform_fee = 0, voided_at = now(), void_reason = why,
    ebm_credit_note_needed = t.receipt_no is not null, updated_at = now()
  where id = p_trip returning * into t;
  return t;
end $$;

create function public.mark_credit_note_issued(p_trip text, p_reason text default null) returns public.trips language plpgsql security definer set search_path = '' as $$
declare t public.trips;
begin
  perform app.require_platform();
  if nullif(trim(p_reason), '') is not null then perform app.need_reason(p_reason); end if;
  update public.trips set ebm_credit_note_needed = false, ebm_credit_note_at = now() where id = p_trip and ebm_credit_note_needed returning * into t;
  if not found then raise exception 'No EBM credit note is waiting for this trip'; end if;
  return t;
end $$;

-- A voided trip's fare can never be corrected again.
create or replace function public.correct_trip_fare(p_trip text, p_fare integer, p_reason text) returns public.trips language plpgsql security definer set search_path = '' as $$
declare
  t public.trips;
  pct integer;
begin
  perform app.require_platform();
  select * into t from public.trips where id = p_trip for update;
  if not found then raise exception 'Trip not found'; end if;
  if t.voided_at is not null then raise exception 'This trip is void. Its fare cannot change'; end if;
  if t.status <> 'completed' then raise exception 'Only a completed trip''s fare can be corrected'; end if;
  if p_fare is null or p_fare < 0 then raise exception 'The fare must be a whole Rwf amount (0 voids the trip)'; end if;
  if p_fare = t.fare then raise exception 'The fare is already this amount'; end if;
  perform app.need_reason(p_reason);
  pct := coalesce((t.corrections -> 0 ->> 'feePercent')::integer, case when t.fare > 0 then round(t.platform_fee * 100.0 / t.fare)::integer else 0 end);
  update public.trips set
    corrections = corrections || jsonb_build_array(jsonb_build_object('at', now(), 'byAdminId', app.admin_id(), 'fromFare', t.fare, 'toFare', p_fare, 'reason', left(trim(p_reason), 200), 'feePercent', pct)),
    fare = p_fare, platform_fee = public.platform_fee(p_fare, pct), updated_at = now()
  where id = p_trip returning * into t;
  return t;
end $$;

-- ── Invoice credit lines ──
-- A credit (or charge) line added by a platform admin. It goes on the firm's or company's invoice for this month,
-- or next month when this month's is already sent. Sent invoices never change.
create table public.invoice_credits (
  id uuid primary key default gen_random_uuid(),
  kind text not null check (kind in ('fee', 'company')),
  target_id text not null,
  period text not null check (period ~ '^\d{4}-(0[1-9]|1[0-2])$'),
  fare integer not null,
  fee integer not null default 0,
  reason text not null check (char_length(reason) between 1 and 200),
  created_at timestamptz not null default now(),
  created_by text
);
alter table public.invoice_credits enable row level security;
revoke all on public.invoice_credits from public, anon, authenticated;
grant select on public.invoice_credits to authenticated;
create policy "invoice credits: platform admins" on public.invoice_credits for select to authenticated using (app.is_platform());
create trigger audit after insert or update or delete on public.invoice_credits for each row execute function app.audit('id');

create function public.add_invoice_credit(p_kind text, p_target text, p_fare integer, p_fee integer, p_reason text) returns public.invoice_credits
language plpgsql security definer set search_path = '' as $$
declare
  month text := app.kigali_month(now());
  c public.invoice_credits;
begin
  perform app.require_platform();
  perform app.need_reason(p_reason);
  if p_kind not in ('fee', 'company') then raise exception 'Pick a firm fee invoice or a company invoice'; end if;
  if p_fare is null or p_fare = 0 then raise exception 'Enter an amount in whole Rwf'; end if;
  if p_kind = 'fee' and not exists (select 1 from public.firms where id = p_target) then raise exception 'Firm not found'; end if;
  if p_kind = 'company' and not exists (select 1 from public.companies where id = p_target) then raise exception 'Company not found'; end if;
  if (p_kind = 'fee' and exists (select 1 from public.fee_invoices where firm_id = p_target and period = month and status <> 'draft'))
     or (p_kind = 'company' and exists (select 1 from public.company_invoices where company_id = p_target and period = month and status <> 'draft')) then
    month := to_char((to_date(month || '-01', 'YYYY-MM-DD') + interval '1 month'), 'YYYY-MM');
  end if;
  insert into public.invoice_credits (kind, target_id, period, fare, fee, reason, created_by)
  values (p_kind, p_target, month, p_fare, case when p_kind = 'fee' then coalesce(p_fee, 0) else 0 end, left(trim(p_reason), 200), app.admin_id())
  returning * into c;
  return c;
end $$;

create function app.credits_for(p_kind text, p_target text, p_period text) returns jsonb language sql stable security definer set search_path = '' as $$
  select coalesce(jsonb_agg(jsonb_build_object('creditId', id::text, 'fare', fare, 'fee', fee, 'reason', reason) order by created_at), '[]')
  from public.invoice_credits where kind = p_kind and target_id = p_target and period = p_period
$$;

-- Invoices: voided trips drop off (fare 0) and get a credit line when they were already invoiced (adjustments_for);
-- manual credit lines are added to the adjustments.
create or replace function app.build_invoices(p_period text) returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  f public.firms;
  c public.companies;
  existing record;
  ids text[];
  others jsonb;
  v_lines jsonb;
  v_adj jsonb;
  created integer := 0;
  refreshed integer := 0;
begin
  if p_period !~ '^\d{4}-(0[1-9]|1[0-2])$' or p_period > app.kigali_month(now()) then raise exception 'Pick this month or an earlier month'; end if;
  for f in select * from public.firms order by id loop
    select id, status into existing from public.fee_invoices where firm_id = f.id and period = p_period for update;
    continue when found and existing.status <> 'draft';
    ids := array(select id from public.trips where firm_id = f.id);
    others := coalesce((select jsonb_agg(jsonb_build_object('period', period, 'status', status, 'lines', fee_invoices.lines, 'adjustments', fee_invoices.adjustments))
                        from public.fee_invoices where firm_id = f.id and period <> p_period), '[]');
    v_lines := app.lines_for(ids, p_period);
    v_adj := app.adjustments_for(ids, p_period, others) || app.credits_for('fee', f.id, p_period);
    if existing.id is not null then
      update public.fee_invoices set trip_count = jsonb_array_length(v_lines),
        fares_total = app.sum_of(v_lines, 'fare') + app.sum_of(v_adj, 'fare'), fee_total = app.sum_of(v_lines, 'fee') + app.sum_of(v_adj, 'fee'),
        lines = v_lines, adjustments = v_adj
      where id = existing.id;
      refreshed := refreshed + 1;
    elsif f.status = 'active' and (jsonb_array_length(v_lines) > 0 or jsonb_array_length(v_adj) > 0) then
      insert into public.fee_invoices (id, firm_id, period, trip_count, fares_total, fee_total, status, lines, adjustments)
      values ('FI-' || p_period || '-' || f.id, f.id, p_period, jsonb_array_length(v_lines), app.sum_of(v_lines, 'fare') + app.sum_of(v_adj, 'fare'),
              app.sum_of(v_lines, 'fee') + app.sum_of(v_adj, 'fee'), 'draft', v_lines, v_adj);
      created := created + 1;
    end if;
    existing := null;
  end loop;
  for c in select * from public.companies order by id loop
    select id, status into existing from public.company_invoices where company_id = c.id and period = p_period for update;
    continue when found and existing.status <> 'draft';
    ids := array(select id from public.trips where company_id = c.id and payment_method = 'company_account');
    others := coalesce((select jsonb_agg(jsonb_build_object('period', period, 'status', status, 'lines', company_invoices.lines, 'adjustments', company_invoices.adjustments))
                        from public.company_invoices where company_id = c.id and period <> p_period), '[]');
    v_lines := app.lines_for(ids, p_period);
    v_adj := app.adjustments_for(ids, p_period, others) || app.credits_for('company', c.id, p_period);
    if existing.id is not null then
      update public.company_invoices set trip_count = jsonb_array_length(v_lines), total = app.sum_of(v_lines, 'fare') + app.sum_of(v_adj, 'fare'),
        lines = v_lines, adjustments = v_adj
      where id = existing.id;
      refreshed := refreshed + 1;
    elsif jsonb_array_length(v_lines) > 0 or jsonb_array_length(v_adj) > 0 then
      insert into public.company_invoices (id, company_id, period, trip_count, total, status, lines, adjustments)
      values ('CI-' || p_period || '-' || c.id, c.id, p_period, jsonb_array_length(v_lines), app.sum_of(v_lines, 'fare') + app.sum_of(v_adj, 'fare'), 'draft', v_lines, v_adj);
      created := created + 1;
    end if;
    existing := null;
  end loop;
  return jsonb_build_object('period', p_period, 'created', created, 'refreshed', refreshed);
end $$;

-- ── Pricing changes that start later ──
create table public.pricing_changes (
  id uuid primary key default gen_random_uuid(),
  plan_name public.plan_name not null,
  first_km integer not null check (first_km > 0),
  per_km integer not null check (per_km > 0),
  shared_seat_percent integer not null check (shared_seat_percent between 1 and 100),
  starts_at timestamptz not null,
  reason text not null,
  created_at timestamptz not null default now(),
  created_by text,
  applied_at timestamptz,
  cancelled_at timestamptz
);
alter table public.pricing_changes enable row level security;
revoke all on public.pricing_changes from public, anon, authenticated;
grant select on public.pricing_changes to authenticated;
create policy "pricing changes: platform admins" on public.pricing_changes for select to authenticated using (app.is_platform());
create trigger audit after insert or update or delete on public.pricing_changes for each row execute function app.audit('id');

/** Apply due price changes. Trips already booked keep their fare (it is fixed at booking). */
create function app.apply_pricing_changes() returns integer language plpgsql security definer set search_path = '' as $$
declare
  c public.pricing_changes;
  n integer := 0;
begin
  for c in select * from public.pricing_changes where applied_at is null and cancelled_at is null and starts_at <= now() order by starts_at for update loop
    perform set_config('app.reason', c.reason, true);
    update public.pricing_plans set first_km = c.first_km, per_km = c.per_km, shared_seat_percent = c.shared_seat_percent where name = c.plan_name;
    update public.pricing_changes set applied_at = now() where id = c.id;
    n := n + 1;
  end loop;
  return n;
end $$;
revoke execute on function app.apply_pricing_changes() from public, anon, authenticated;
select cron.schedule('flyt-pricing-changes', '* * * * *', 'select app.apply_pricing_changes()');

create function public.schedule_plan_change(p_name public.plan_name, p_first_km integer, p_per_km integer, p_shared_seat_percent integer, p_starts_at timestamptz, p_reason text)
returns public.pricing_changes language plpgsql security definer set search_path = '' as $$
declare c public.pricing_changes;
begin
  perform app.require_platform();
  perform app.need_reason(p_reason);
  if p_starts_at is null or p_starts_at < now() - interval '1 minute' then raise exception 'Pick a start time from now on'; end if;
  insert into public.pricing_changes (plan_name, first_km, per_km, shared_seat_percent, starts_at, reason, created_by)
  values (p_name, p_first_km, p_per_km, p_shared_seat_percent, greatest(p_starts_at, now()), left(trim(p_reason), 300), app.admin_id())
  returning * into c;
  perform app.apply_pricing_changes();
  select * into c from public.pricing_changes where id = c.id;
  return c;
end $$;

create function public.cancel_plan_change(p_id uuid, p_reason text) returns void language plpgsql security definer set search_path = '' as $$
begin
  perform app.require_platform();
  perform app.need_reason(p_reason);
  update public.pricing_changes set cancelled_at = now() where id = p_id and applied_at is null and cancelled_at is null;
  if not found then raise exception 'This change has already started or was cancelled'; end if;
end $$;

-- ── Routes ──
create function public.set_route_paused(p_route text, p_paused boolean, p_reason text) returns void language plpgsql security definer set search_path = '' as $$
begin
  perform app.require_platform();
  perform app.need_reason(p_reason);
  update public.commute_routes set paused = p_paused where id = p_route;
  if not found then raise exception 'Route not found'; end if;
end $$;
drop trigger audit on public.commute_routes;
create trigger audit after insert or update or delete on public.commute_routes for each row execute function app.audit('id');

-- ── Move a driver or a car to another firm ──
/** Platform admins only. Not while on a trip; the driver leaves a car of the old firm, the car leaves drivers of the old firm. */
create function public.move_to_firm(p_kind text, p_id text, p_firm text, p_reason text) returns void language plpgsql security definer set search_path = '' as $$
begin
  perform app.require_platform();
  perform app.need_reason(p_reason);
  if not exists (select 1 from public.firms where id = p_firm and archived_at is null) then raise exception 'Firm not found'; end if;
  if p_kind = 'driver' then
    if exists (select 1 from public.trips where driver_id = p_id and status in ('assigned', 'driver_arriving', 'driver_arrived', 'in_progress')) then
      raise exception 'This driver has a trip going on. Move them after it ends';
    end if;
    update public.drivers d set firm_id = p_firm,
      car_id = case when exists (select 1 from public.cars c where c.id = d.car_id and c.firm_id = p_firm) then d.car_id end
    where d.id = p_id and d.firm_id <> p_firm;
  elsif p_kind = 'car' then
    if exists (select 1 from public.trips where car_id = p_id and status in ('assigned', 'driver_arriving', 'driver_arrived', 'in_progress')) then
      raise exception 'This car is on a trip. Move it after the trip ends';
    end if;
    update public.drivers set car_id = null where car_id = p_id and firm_id <> p_firm;
    update public.cars set firm_id = p_firm where id = p_id and firm_id <> p_firm;
  else
    raise exception 'Unknown record type';
  end if;
  if not found then raise exception 'Not found, or already in that firm'; end if;
end $$;

-- ── Who may call these: signed-in people only (platform checks inside) ──
revoke execute on function public.set_change_reason(text), public.archive_record(text, text, text), public.restore_record(text, text, text),
  public.ops_update_customer(text, text, text, public.language, text), public.set_customer_suspended(text, boolean, text), public.unlink_customer_company(text, text),
  public.ops_edit_trip(text, jsonb, text), public.ops_end_trip(text, text), public.ops_set_payment(text, public.payment_status, text), public.ops_book_again(text, text),
  public.void_trip(text, text), public.mark_credit_note_issued(text, text), public.add_invoice_credit(text, text, integer, integer, text),
  public.schedule_plan_change(public.plan_name, integer, integer, integer, timestamptz, text), public.cancel_plan_change(uuid, text),
  public.set_route_paused(text, boolean, text), public.move_to_firm(text, text, text, text), public.reassign_driver(text, text), public.correct_trip_fare(text, integer, text)
  from public, anon;
grant execute on function public.set_change_reason(text), public.archive_record(text, text, text), public.restore_record(text, text, text),
  public.ops_update_customer(text, text, text, public.language, text), public.set_customer_suspended(text, boolean, text), public.unlink_customer_company(text, text),
  public.ops_edit_trip(text, jsonb, text), public.ops_end_trip(text, text), public.ops_set_payment(text, public.payment_status, text), public.ops_book_again(text, text),
  public.void_trip(text, text), public.mark_credit_note_issued(text, text), public.add_invoice_credit(text, text, integer, integer, text),
  public.schedule_plan_change(public.plan_name, integer, integer, integer, timestamptz, text), public.cancel_plan_change(uuid, text),
  public.set_route_paused(text, boolean, text), public.move_to_firm(text, text, text, text), public.reassign_driver(text, text), public.correct_trip_fare(text, integer, text)
  to authenticated;
revoke execute on function app.current_reason(), app.need_reason(text), app.archive_table(text), app.credits_for(text, text, text),
  app.booking_guard(), app.trip_driver_guard(), app.driver_archive_guard() from public, anon;
