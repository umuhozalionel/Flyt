-- Step 10 (approved 2026-12-07): company applications, staff invites by email, company benefits (who pays what),
-- public commute routes behind a switch, seats left, and tax settings (VAT rate, VAT included, VAT registered firms).
-- The same rules are in lib/benefits.ts, lib/tax.ts, lib/invoices.ts and lib/data/mock.ts.

-- ── Companies apply; a platform admin approves, rejects or suspends ──
-- New statuses are used only inside plpgsql bodies here (a new enum value cannot be used in the transaction that adds it).
alter type public.company_status add value if not exists 'applied';
alter type public.company_status add value if not exists 'rejected';
alter type public.company_status add value if not exists 'suspended';

alter table public.companies
  add column tin text check (tin is null or tin ~ '^\d{9}$'),
  add column contact_email text check (contact_email is null or contact_email ~* '^[^@\s]+@[^@\s]+\.[^@\s]+$'),
  add column consent_at timestamptz,
  add column applied_at timestamptz,
  add column decided_at timestamptz,
  add column decision_reason text;

-- ── Benefits: what a company pays, per staff group ──
create table public.company_benefits (
  id text primary key,
  company_id text not null references public.companies (id),
  name text not null check (length(trim(name)) between 1 and 60),
  -- full: the company pays the fare; percent: that % of it; amount: up to that many Rwf per trip.
  kind text not null check (kind in ('full', 'percent', 'amount')),
  value integer not null default 0 check ((kind = 'full' and value = 0) or (kind = 'percent' and value between 1 and 100) or (kind = 'amount' and value between 1 and 1000000)),
  monthly_limit_rwf integer check (monthly_limit_rwf is null or monthly_limit_rwf > 0),
  monthly_limit_trips integer check (monthly_limit_trips is null or monthly_limit_trips > 0),
  -- null: every ride type, every hour, every day. Hours are Kigali time, from (inclusive) to (exclusive); days 1 = Monday ... 7 = Sunday.
  ride_types public.trip_type[],
  hours_from smallint check (hours_from between 0 and 23),
  hours_to smallint check (hours_to between 1 and 24),
  days smallint[] check (days is null or days <@ '{1,2,3,4,5,6,7}'::smallint[]),
  active boolean not null default true,
  created_at timestamptz not null default now(),
  check ((hours_from is null) = (hours_to is null))
);
create index company_benefits_company_idx on public.company_benefits (company_id);
alter table public.company_benefits enable row level security;
create policy "company benefits" on public.company_benefits for select to authenticated using (
  app.is_platform() or company_id = app.admin_company() or company_id = (select company_id from public.riders where id = app.rider_id())
);
create trigger audit after insert or update or delete on public.company_benefits for each row execute function app.audit('id');

alter table public.riders add column benefit_id text references public.company_benefits (id);

-- ── Staff invites by email (replace join codes for new links) ──
create table public.company_invites (
  id uuid primary key default gen_random_uuid(),
  company_id text not null references public.companies (id),
  email text not null check (email ~* '^[^@\s]+@[^@\s]+\.[^@\s]+$'),
  benefit_id text references public.company_benefits (id),
  invited_by text,
  created_at timestamptz not null default now(),
  accepted_at timestamptz,
  declined_at timestamptz,
  revoked_at timestamptz,
  rider_id text references public.riders (id)
);
create unique index company_invites_open_idx on public.company_invites (company_id, lower(email)) where accepted_at is null and declined_at is null and revoked_at is null;
alter table public.company_invites enable row level security;
create policy "company invites" on public.company_invites for select to authenticated using (
  app.is_platform() or company_id = app.admin_company() or lower(email) = lower(coalesce(auth.jwt() ->> 'email', ''))
);
create trigger audit after insert or update or delete on public.company_invites for each row execute function app.audit('id');

-- ── Who pays what, fixed at booking ──
alter table public.trips add column company_pays integer, add column customer_pays integer;
update public.trips set company_pays = case when payment_method = 'company_account' then fare else 0 end,
  customer_pays = case when payment_method = 'company_account' then 0 else fare end;
alter table public.trips alter column company_pays set not null, alter column customer_pays set not null,
  add constraint trips_split_adds_up check (company_pays >= 0 and customer_pays >= 0 and company_pays + customer_pays = fare);

-- ── Tax ──
alter table public.firms add column vat_registered boolean not null default false;
insert into public.app_settings (key, value) values ('vat_rate', '18'), ('vat_included', 'true'), ('public_shared_rides', 'false') on conflict (key) do nothing;

-- ── Public commute routes (any customer books a seat), only while public shared rides are on ──
alter table public.commute_routes alter column company_id drop not null, add column is_public boolean not null default false,
  add constraint commute_routes_owner check (is_public or company_id is not null);

create function app.public_rides_on() returns boolean language sql stable security definer set search_path = '' as $$
  select coalesce((select value = 'true'::jsonb from public.app_settings where key = 'public_shared_rides'), false)
$$;

drop policy "commute routes" on public.commute_routes;
create policy "commute routes" on public.commute_routes for select to authenticated using (
  app.is_platform() or company_id = app.admin_company() or company_id = (select company_id from public.riders where id = app.rider_id())
  or (is_public and app.public_rides_on())
);

/**
 * The company's part of a fare (lib/benefits.ts benefitSplit): 0 when the benefit does not cover this ride
 * (ride type, Kigali hour or day, trips used up this month); a % is rounded to the nearest Rwf (halves up);
 * never more than the fare, nor more than what is left of the monthly Rwf limit.
 */
create function app.benefit_split(p_fare integer, b public.company_benefits, p_used_rwf integer, p_used_trips integer, p_type public.trip_type, p_at timestamptz)
returns integer language plpgsql immutable as $$
declare
  local timestamp := p_at at time zone 'Africa/Kigali';
  hour integer := extract(hour from local);
  dow integer := extract(isodow from local);
  part integer;
begin
  if b.id is null or not b.active or p_fare <= 0 then return 0; end if;
  if b.ride_types is not null and not (p_type = any (b.ride_types)) then return 0; end if;
  if b.hours_from is not null and not (hour >= b.hours_from and hour < b.hours_to) then return 0; end if;
  if b.days is not null and not (dow::smallint = any (b.days)) then return 0; end if;
  if b.monthly_limit_trips is not null and p_used_trips >= b.monthly_limit_trips then return 0; end if;
  part := case b.kind when 'full' then p_fare when 'percent' then (p_fare * b.value + 50) / 100 else least(b.value, p_fare) end;
  if b.monthly_limit_rwf is not null then part := least(part, greatest(b.monthly_limit_rwf - p_used_rwf, 0)); end if;
  return least(part, p_fare);
end $$;

/** What the company already paid for this person this Kigali month (trips not cancelled and not void). */
create function app.benefit_used(p_rider text, p_company text, p_at timestamptz) returns integer[] language sql stable security definer set search_path = '' as $$
  select array[coalesce(sum(company_pays), 0)::integer, count(*)::integer] from public.trips
  where rider_id = p_rider and company_id = p_company and company_pays > 0 and voided_at is null
    and status not in ('cancelled_by_rider', 'cancelled_by_driver', 'no_driver_found')
    and app.kigali_month(coalesce(scheduled_for, created_at)) = app.kigali_month(p_at)
$$;

/** The benefit that applies to a person: their staff group, else their company's first active one. None: the company pays in full (as before Step 10). */
create function app.benefit_for(p_rider public.riders) returns public.company_benefits language sql stable security definer set search_path = '' as $$
  select b from public.company_benefits b
  where b.company_id = p_rider.company_id and b.active
  order by (b.id = p_rider.benefit_id) desc, b.created_at, b.id limit 1
$$;

/**
 * Before a trip is saved: work out who pays. Staff of an active company with a benefit get the company's part
 * whichever way they pay; "Company account" is only for rides the company pays in full. A shared commute seat
 * on a company route is paid by the company; a seat on a public route by the customer.
 */
create function app.split_fare() returns trigger language plpgsql security definer set search_path = '' as $$
declare
  r public.riders;
  c public.companies;
  b public.company_benefits;
  used integer[];
  part integer := 0;
  route public.commute_routes;
begin
  if new.company_pays is not null and new.customer_pays is not null then return new; end if;
  select * into r from public.riders where id = new.rider_id;
  select * into c from public.companies where id = r.company_id;
  if new.type = 'shared_commute' then
    select * into route from public.commute_routes where id = new.commute_route_id;
    if route.is_public then
      if not app.public_rides_on() then raise exception 'Public shared rides are not open yet'; end if;
      if new.payment_method = 'company_account' then new.payment_method := 'momo'; end if;
      part := 0;
    else
      part := new.fare;
    end if;
  elsif c.id is not null and c.status::text = 'active' and c.archived_at is null then
    b := app.benefit_for(r);
    if b.id is null then
      part := case when new.payment_method = 'company_account' then new.fare else 0 end;
    else
      used := app.benefit_used(r.id, c.id, coalesce(new.scheduled_for, now()));
      part := app.benefit_split(new.fare, b, used[1], used[2], new.type, coalesce(new.scheduled_for, now()));
      if new.payment_method = 'company_account' and part = 0 then raise exception 'Your company benefit does not cover this ride. Pick MoMo or Airtel'; end if;
      if new.payment_method = 'company_account' and part < new.fare then
        raise exception 'Your company pays Rwf % of this ride. Pick MoMo or Airtel for your part', part;
      end if;
    end if;
  elsif new.payment_method = 'company_account' then
    raise exception 'Your company account is not active';
  end if;
  new.company_pays := part;
  new.customer_pays := new.fare - part;
  if part > 0 then new.company_id := r.company_id; else new.company_id := null; end if;
  if new.customer_pays = 0 and new.fare > 0 then
    new.payment_method := 'company_account';
    new.payment_status := 'billed_to_company';
  elsif new.payment_method = 'company_account' then
    new.payment_method := 'momo';
    new.payment_status := 'pending';
  end if;
  return new;
end $$;
create trigger trips_split before insert on public.trips for each row execute function app.split_fare();

/** A fare corrected or voided later: a company that paid all keeps paying all; otherwise the company part stays (capped). */
create function app.keep_split() returns trigger language plpgsql as $$
begin
  if new.fare is distinct from old.fare then
    if old.customer_pays = 0 and old.company_pays > 0 then
      new.company_pays := new.fare;
    else
      new.company_pays := least(old.company_pays, new.fare);
    end if;
    new.customer_pays := new.fare - new.company_pays;
  end if;
  return new;
end $$;
create trigger trips_keep_split before update of fare on public.trips for each row execute function app.keep_split();

/** Rule b, Step 10: a company sees the trips it pays for (all or part) and shared commute seats on its routes. */
create or replace function app.is_company_trip(t public.trips, company text) returns boolean language sql immutable as $$
  select company is not null and t.company_id = company and (t.company_pays > 0 or t.payment_method = 'company_account' or t.type = 'shared_commute')
$$;

-- ── Seats: one car per route, day and departure; a full departure is refused ──
/** The route departure closest to a time (lib/commute.ts departureFor). */
create function app.departure_for(p_times text[], p_at timestamptz) returns text language sql immutable as $$
  select slot from unnest(p_times) slot
  order by abs((split_part(slot, ':', 1)::integer * 60 + split_part(slot, ':', 2)::integer)
             - (extract(hour from p_at at time zone 'Africa/Kigali')::integer * 60 + extract(minute from p_at at time zone 'Africa/Kigali')::integer)), slot
  limit 1
$$;

create function app.seats_left(p_route text, p_at timestamptz) returns integer language sql stable security definer set search_path = '' as $$
  select r.seats_per_car - (select count(*)::integer from public.trips t
    where t.commute_route_id = r.id and t.type = 'shared_commute' and t.status not in ('cancelled_by_rider', 'cancelled_by_driver', 'no_driver_found')
      and (coalesce(t.scheduled_for, t.created_at) at time zone 'Africa/Kigali')::date = (p_at at time zone 'Africa/Kigali')::date
      and app.departure_for(r.departure_times, coalesce(t.scheduled_for, t.created_at)) = app.departure_for(r.departure_times, p_at))
  from public.commute_routes r where r.id = p_route
$$;

create function public.seats_left(p_route text, p_at timestamptz default null) returns integer language sql stable security definer set search_path = '' as $$
  select app.seats_left(p_route, coalesce(p_at, now()))
$$;

create function app.seat_guard() returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if new.type = 'shared_commute' and new.commute_route_id is not null and app.seats_left(new.commute_route_id, coalesce(new.scheduled_for, now())) <= 0 then
    raise exception 'This departure is full. Pick another time';
  end if;
  return new;
end $$;
create trigger trips_seat_guard before insert on public.trips for each row execute function app.seat_guard();

-- Booking at a point (Step 4) now also finds public routes while they are open.
create or replace function public.create_booking_at(p_pickup_lat double precision, p_pickup_lng double precision, p_pickup_address text,
  p_dropoff_lat double precision, p_dropoff_lng double precision, p_dropoff_address text,
  p_type public.trip_type, p_payment_method public.payment_method, p_hire_quantity integer default null, p_scheduled_for timestamptz default null)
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
                            distance_km, hire_quantity, scheduled_for, fare, platform_fee, plan_name, status, payment_method, payment_status, commute_route_id)
  values (p_type, r.id, r.company_id, firm.id, q->>'pickupPlace', q->>'dropoffPlace',
          p_pickup_lat, p_pickup_lng, nullif(left(btrim(p_pickup_address), 200), ''), p_dropoff_lat, p_dropoff_lng, nullif(left(btrim(p_dropoff_address), 200), ''),
          (q->>'distanceKm')::numeric, case when hire then coalesce(p_hire_quantity, 1) end, p_scheduled_for, (q->>'fare')::integer,
          public.platform_fee((q->>'fare')::integer, firm.fee_percent), (q->>'planName')::public.plan_name,
          case when p_scheduled_for is null then 'requested' else 'scheduled' end::public.trip_status, pay, 'pending', route)
  returning * into t;
  return t;
end $$;

-- ── Invoices: a company is billed its part only ──
create function app.company_lines_for(p_trip_ids text[], p_period text) returns jsonb language sql stable security definer set search_path = '' as $$
  select coalesce(jsonb_agg(jsonb_build_object('tripId', id, 'fare', company_pays, 'fee', platform_fee) order by completed_at, id), '[]')
  from public.trips where id = any (p_trip_ids) and status = 'completed' and completed_at is not null and app.kigali_month(completed_at) = p_period and company_pays > 0
$$;

create function app.company_adjustments_for(p_trip_ids text[], p_period text, p_others jsonb) returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  t public.trips;
  origin jsonb;
  billed integer;
  result jsonb := '[]';
begin
  for t in select * from public.trips where id = any (p_trip_ids) and status = 'completed' and completed_at is not null and app.kigali_month(completed_at) < p_period order by id loop
    select inv into origin from jsonb_array_elements(p_others) inv
    where inv->>'period' < p_period and inv->>'status' in ('sent', 'paid')
      and exists (select 1 from jsonb_array_elements(inv->'lines') l where l->>'tripId' = t.id)
    order by inv->>'period' limit 1;
    continue when origin is null;
    select coalesce(sum((l->>'fare')::integer), 0) into billed
    from jsonb_array_elements(p_others) inv, jsonb_array_elements((inv->'lines') || (inv->'adjustments')) l where l->>'tripId' = t.id;
    if t.company_pays - billed <> 0 then
      result := result || jsonb_build_array(jsonb_build_object('tripId', t.id, 'fromPeriod', origin->>'period', 'fare', t.company_pays - billed, 'fee', 0,
        'reason', coalesce(t.corrections -> -1 ->> 'reason', 'Fare corrected')));
    end if;
  end loop;
  return result;
end $$;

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
    ids := array(select id from public.trips where company_id = c.id and (company_pays > 0 or payment_method = 'company_account'));
    others := coalesce((select jsonb_agg(jsonb_build_object('period', period, 'status', status, 'lines', company_invoices.lines, 'adjustments', company_invoices.adjustments))
                        from public.company_invoices where company_id = c.id and period <> p_period), '[]');
    v_lines := app.company_lines_for(ids, p_period);
    v_adj := app.company_adjustments_for(ids, p_period, others) || app.credits_for('company', c.id, p_period);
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

-- ── Applications (public page /company/apply; works signed out) ──
create function public.apply_company(p_name text, p_tin text, p_contact text, p_email text, p_phone text, p_staff_count integer, p_consent boolean)
returns text language plpgsql security definer set search_path = '' as $$
declare
  mail text := lower(trim(coalesce(p_email, '')));
  tin text := regexp_replace(coalesce(p_tin, ''), '\s', '', 'g');
  new_id text := app.new_id('co');
  code text;
begin
  if not coalesce(p_consent, false) then raise exception 'Accept the Terms and Privacy notice'; end if;
  if nullif(trim(p_name), '') is null or length(trim(p_name)) > 120 then raise exception 'Enter the company name'; end if;
  if tin !~ '^\d{9}$' then raise exception 'The TIN has 9 digits'; end if;
  if nullif(trim(p_contact), '') is null or length(trim(p_contact)) > 120 then raise exception 'Enter the contact person'; end if;
  if mail !~ '^[^@\s]+@[^@\s]+\.[^@\s]+$' then raise exception 'Enter a valid work email'; end if;
  if app.normal_phone(p_phone) is null then raise exception 'Enter a valid Rwandan phone number'; end if;
  if p_staff_count is null or p_staff_count < 1 or p_staff_count > 100000 then raise exception 'Staff count must be a whole number'; end if;
  if exists (select 1 from public.companies where lower(name) = lower(trim(p_name))) then raise exception 'A company with this name has already applied or is on Flyt'; end if;
  if exists (select 1 from public.companies where lower(contact_email) = mail and status::text = 'applied') then raise exception 'An application from this email is already waiting'; end if;
  -- Join codes are no longer used for new links; the column still needs a unique value.
  code := upper(substr(md5(gen_random_uuid()::text), 1, 8));
  execute 'insert into public.companies (id, name, contact_name, phone, staff_count, status, join_code, tin, contact_email, consent_at, applied_at)
           values ($1, $2, $3, $4, $5, ''applied'', $6, $7, $8, now(), now())'
    using new_id, trim(p_name), trim(p_contact), app.normal_phone(p_phone), p_staff_count, 'APP-' || code, tin, mail;
  return new_id;
end $$;

/** Approve (the contact becomes the company admin, Step 3b sign-in) or reject with a reason. Platform admins only. */
create function public.decide_company(p_company text, p_approve boolean, p_reason text default null) returns public.companies
language plpgsql security definer set search_path = '' as $$
declare c public.companies;
begin
  perform app.require_platform();
  select * into c from public.companies where id = p_company for update;
  if not found then raise exception 'Company not found'; end if;
  if c.status::text <> 'applied' then raise exception 'This company is not waiting for a decision'; end if;
  if not p_approve then perform app.need_reason(p_reason); end if;
  if nullif(trim(coalesce(p_reason, '')), '') is not null then perform public.set_change_reason(p_reason); end if;
  execute 'update public.companies set status = $1::public.company_status, decided_at = now(), decision_reason = nullif(left(trim(coalesce($2, '''')), 300), '''') where id = $3 returning *'
    into c using case when p_approve then 'active' else 'rejected' end, p_reason, p_company;
  if p_approve and c.contact_email is not null and not exists (select 1 from public.admins where lower(email) = lower(c.contact_email) and role = 'company_admin') then
    insert into public.admins (id, name, email, role, company_id) values (app.new_id('admin'), c.contact_name, lower(c.contact_email), 'company_admin', c.id);
    update public.admins set auth_user_id = (select id from auth.users where lower(email) = lower(c.contact_email) and email_confirmed_at is not null limit 1)
    where company_id = c.id and role = 'company_admin' and auth_user_id is null;
  end if;
  return c;
end $$;

/** Suspend an approved company (no new company-paid rides, no invites) or activate it again. Platform admins only. */
create function public.set_company_suspended(p_company text, p_suspended boolean, p_reason text) returns public.companies
language plpgsql security definer set search_path = '' as $$
declare c public.companies;
begin
  perform app.require_platform();
  perform app.need_reason(p_reason);
  select * into c from public.companies where id = p_company for update;
  if not found then raise exception 'Company not found'; end if;
  if p_suspended and c.status::text <> 'active' then raise exception 'Only an active company can be suspended'; end if;
  if not p_suspended and c.status::text <> 'suspended' then raise exception 'This company is not suspended'; end if;
  execute 'update public.companies set status = $1::public.company_status where id = $2 returning *' into c using case when p_suspended then 'suspended' else 'active' end, p_company;
  return c;
end $$;

create function app.require_active_company(p_company text) returns void language plpgsql stable security definer set search_path = '' as $$
begin
  perform app.require_company_access(p_company);
  if not exists (select 1 from public.companies where id = p_company and status::text = 'active' and archived_at is null) then
    raise exception 'Only an approved, active company can do this';
  end if;
end $$;

-- ── Benefits (company admins of an approved company, or platform admins) ──
create function public.save_benefit(p jsonb) returns public.company_benefits language plpgsql security definer set search_path = '' as $$
declare
  b public.company_benefits;
  company text := p->>'companyId';
  kind text := p->>'kind';
  types public.trip_type[] := case when jsonb_typeof(p->'rideTypes') = 'array' and jsonb_array_length(p->'rideTypes') > 0 then array(select jsonb_array_elements_text(p->'rideTypes'))::public.trip_type[] end;
  day_list smallint[] := case when jsonb_typeof(p->'days') = 'array' and jsonb_array_length(p->'days') > 0 then array(select jsonb_array_elements_text(p->'days')::smallint) end;
begin
  if nullif(p->>'id', '') is not null then select company_id into company from public.company_benefits where id = p->>'id'; end if;
  perform app.require_active_company(company);
  if kind not in ('full', 'percent', 'amount') then raise exception 'Pick what the company pays'; end if;
  if kind = 'percent' and coalesce((p->>'value')::integer, 0) not between 1 and 100 then raise exception 'The share is 1 to 100%%'; end if;
  if kind = 'amount' and coalesce((p->>'value')::integer, 0) < 1 then raise exception 'Enter an amount in whole Rwf'; end if;
  if (p->>'hoursFrom') is not null and (p->>'hoursFrom')::integer >= (p->>'hoursTo')::integer then raise exception 'The hours must end after they start'; end if;
  if nullif(p->>'id', '') is null then
    insert into public.company_benefits (id, company_id, name, kind, value, monthly_limit_rwf, monthly_limit_trips, ride_types, hours_from, hours_to, days)
    values (app.new_id('benefit'), company, trim(p->>'name'), kind, case when kind = 'full' then 0 else (p->>'value')::integer end,
            (p->>'monthlyLimitRwf')::integer, (p->>'monthlyLimitTrips')::integer, types, (p->>'hoursFrom')::smallint, (p->>'hoursTo')::smallint, day_list)
    returning * into b;
  else
    update public.company_benefits set name = trim(p->>'name'), kind = save_benefit.kind, value = case when save_benefit.kind = 'full' then 0 else (p->>'value')::integer end,
      monthly_limit_rwf = (p->>'monthlyLimitRwf')::integer, monthly_limit_trips = (p->>'monthlyLimitTrips')::integer, ride_types = types,
      hours_from = (p->>'hoursFrom')::smallint, hours_to = (p->>'hoursTo')::smallint, days = day_list,
      active = coalesce((p->>'active')::boolean, active)
    where id = p->>'id' returning * into b;
  end if;
  return b;
end $$;

/** Put a staff member in a group (or none: the company's first group applies). */
create function public.set_staff_benefit(p_rider text, p_benefit text) returns public.riders language plpgsql security definer set search_path = '' as $$
declare r public.riders;
begin
  select * into r from public.riders where id = p_rider;
  if not found then raise exception 'Customer not found'; end if;
  perform app.require_company_access(r.company_id);
  if p_benefit is not null and not exists (select 1 from public.company_benefits where id = p_benefit and company_id = r.company_id) then raise exception 'Pick one of your company''s groups'; end if;
  update public.riders set benefit_id = p_benefit where id = p_rider returning * into r;
  return r;
end $$;

-- ── Invites ──
create function public.invite_staff(p_company text, p_emails text[], p_benefit text default null) returns integer language plpgsql security definer set search_path = '' as $$
declare
  mail text;
  added integer := 0;
begin
  perform app.require_active_company(p_company);
  if p_benefit is not null and not exists (select 1 from public.company_benefits where id = p_benefit and company_id = p_company) then raise exception 'Pick one of your company''s groups'; end if;
  if coalesce(cardinality(p_emails), 0) = 0 or cardinality(p_emails) > 200 then raise exception 'Enter 1 to 200 email addresses'; end if;
  foreach mail in array p_emails loop
    mail := lower(trim(mail));
    continue when mail = '';
    if mail !~ '^[^@\s]+@[^@\s]+\.[^@\s]+$' then raise exception 'Not an email address: %', mail; end if;
    continue when exists (select 1 from public.riders where lower(email) = mail and company_id = p_company);
    continue when exists (select 1 from public.company_invites where company_id = p_company and lower(email) = mail and accepted_at is null and declined_at is null and revoked_at is null);
    insert into public.company_invites (company_id, email, benefit_id, invited_by) values (p_company, mail, p_benefit, app.admin_id());
    added := added + 1;
  end loop;
  return added;
end $$;

create function public.revoke_invite(p_invite uuid) returns void language plpgsql security definer set search_path = '' as $$
declare company text;
begin
  select company_id into company from public.company_invites where id = p_invite;
  if not found then raise exception 'Invite not found'; end if;
  perform app.require_company_access(company);
  update public.company_invites set revoked_at = now() where id = p_invite and accepted_at is null and declined_at is null and revoked_at is null;
  if not found then raise exception 'This invite is no longer open'; end if;
end $$;

/** The signed-in customer accepts an invite sent to their own email. Links once; an open invite only. */
create function public.accept_invite(p_invite uuid) returns public.riders language plpgsql security definer set search_path = '' as $$
declare
  i public.company_invites;
  r public.riders;
begin
  select * into r from public.riders where id = app.rider_id() for update;
  if not found then raise exception 'Sign in first'; end if;
  select * into i from public.company_invites where id = p_invite and lower(email) = lower(coalesce(auth.jwt() ->> 'email', '')) for update;
  if not found then raise exception 'Invite not found'; end if;
  if i.accepted_at is not null or i.declined_at is not null or i.revoked_at is not null then raise exception 'This invite is no longer open'; end if;
  if r.company_id is not null and r.company_id <> i.company_id then raise exception 'Leave your current company first'; end if;
  if not exists (select 1 from public.companies where id = i.company_id and status::text = 'active' and archived_at is null) then raise exception 'This company is not active on Flyt'; end if;
  update public.company_invites set accepted_at = now(), rider_id = r.id where id = p_invite;
  update public.riders set company_id = i.company_id, benefit_id = i.benefit_id where id = r.id returning * into r;
  return r;
end $$;

create function public.decline_invite(p_invite uuid) returns void language plpgsql security definer set search_path = '' as $$
begin
  update public.company_invites set declined_at = now()
  where id = p_invite and lower(email) = lower(coalesce(auth.jwt() ->> 'email', '')) and accepted_at is null and declined_at is null and revoked_at is null;
  if not found then raise exception 'This invite is no longer open'; end if;
end $$;

/** A customer leaves their company. Their account and past trips stay; new rides are theirs to pay. */
create function public.leave_company() returns public.riders language plpgsql security definer set search_path = '' as $$
declare r public.riders;
begin
  update public.riders set company_id = null, benefit_id = null where id = app.rider_id() and company_id is not null returning * into r;
  if not found then raise exception 'You are not linked to a company'; end if;
  update public.commute_routes set rider_ids = array_remove(rider_ids, r.id) where r.id = any (rider_ids);
  return r;
end $$;

/** Step 10: staff are invited by email and accept themselves; adding by phone is no longer possible. */
create or replace function public.add_staff(p_company text, p_name text, p_phone text) returns public.riders language plpgsql security definer set search_path = '' as $$
begin
  raise exception 'Invite staff by email. They accept the invite in the Flyt App';
end $$;

-- ── Routes: public routes are made by platform admins ──
create or replace function public.save_commute_route(p jsonb) returns public.commute_routes language plpgsql security definer set search_path = '' as $$
declare
  r public.commute_routes;
  stops text[] := array(select jsonb_array_elements_text(coalesce(p->'stops', '[]')));
  times text[] := array(select jsonb_array_elements_text(coalesce(p->'departureTimes', '[]')));
  riders text[] := array(select jsonb_array_elements_text(coalesce(p->'riderIds', '[]')));
  public_route boolean := coalesce((p->>'isPublic')::boolean, false);
  company text := case when public_route then nullif(p->>'companyId', '') else p->>'companyId' end;
  stop text;
  slot text;
begin
  perform app.require_platform();
  if not public_route and not exists (select 1 from public.companies where id = company) then raise exception 'Pick the company'; end if;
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
  if public_route then riders := '{}'; company := null; end if;
  if exists (select 1 from unnest(riders) rid where not exists (select 1 from public.riders x where x.id = rid and x.company_id = company)) then
    raise exception 'Customers on a route must be staff of that company';
  end if;
  if nullif(p->>'id', '') is null then
    insert into public.commute_routes (id, company_id, name, stops, departure_times, seats_per_car, rider_ids, is_public)
    values (app.new_id('route'), company, trim(p->>'name'), stops, times, (p->>'seatsPerCar')::integer, riders, public_route)
    returning * into r;
  else
    update public.commute_routes set company_id = company, name = trim(p->>'name'), stops = save_commute_route.stops,
      departure_times = times, seats_per_car = (p->>'seatsPerCar')::integer, rider_ids = riders, is_public = public_route
    where id = p->>'id' returning * into r;
    if not found then raise exception 'Route not found'; end if;
  end if;
  return r;
end $$;

-- ── Tax settings (Ops > Settings > Tax). public_shared_rides follows the code flag and is not set from the screen. ──
create or replace function public.set_setting(p_key text, p_value jsonb) returns void language plpgsql security definer set search_path = '' as $$
begin
  perform app.require_platform();
  if p_key = 'gps_road_factor' and (jsonb_typeof(p_value) <> 'number' or (p_value #>> '{}')::numeric not between 1 and 2) then
    raise exception 'The road factor must be between 1.0 and 2.0';
  end if;
  if p_key = 'events_keep_days' and (jsonb_typeof(p_value) <> 'number' or (p_value #>> '{}')::numeric not between 30 and 730 or (p_value #>> '{}')::numeric % 1 <> 0) then
    raise exception 'Keep events between 30 and 730 days';
  end if;
  if p_key = 'offer_seconds' and (jsonb_typeof(p_value) <> 'number' or (p_value #>> '{}')::numeric not between 20 and 600 or (p_value #>> '{}')::numeric % 1 <> 0) then
    raise exception 'Offer time is 20 to 600 seconds';
  end if;
  if p_key = 'auto_offer_max_tries' and (jsonb_typeof(p_value) <> 'number' or (p_value #>> '{}')::numeric not between 1 and 20 or (p_value #>> '{}')::numeric % 1 <> 0) then
    raise exception 'Tries are 1 to 20';
  end if;
  if p_key = 'auto_offer_enabled' and jsonb_typeof(p_value) <> 'boolean' then raise exception 'Automatic offers are on or off'; end if;
  if p_key = 'offline_when_unseen' and jsonb_typeof(p_value) <> 'boolean' then raise exception 'This switch is on or off'; end if;
  if p_key = 'vat_rate' and (jsonb_typeof(p_value) <> 'number' or (p_value #>> '{}')::numeric not between 0 and 50 or (p_value #>> '{}')::numeric % 1 <> 0) then
    raise exception 'The VAT rate is a whole number from 0 to 50%%';
  end if;
  if p_key = 'vat_included' and jsonb_typeof(p_value) <> 'boolean' then raise exception 'VAT included is on or off'; end if;
  if p_key = 'public_shared_rides' then raise exception 'Public shared rides are switched on in the app code (feature flag), not here'; end if;
  -- Every change is written to the audit log by the trigger on app_settings (old and new value).
  update public.app_settings set value = p_value where key = p_key;
  if not found then raise exception 'Unknown setting'; end if;
end $$;

/** VAT registered: per firm, including Flyt Ltd's own firm (sole drivers' receipts). Platform admins only. */
create function public.set_firm_vat(p_firm text, p_registered boolean) returns public.firms language plpgsql security definer set search_path = '' as $$
declare f public.firms;
begin
  perform app.require_platform();
  update public.firms set vat_registered = p_registered where id = p_firm returning * into f;
  if not found then raise exception 'Firm not found'; end if;
  return f;
end $$;
drop trigger if exists audit on public.firms;
create trigger audit after insert or update or delete on public.firms for each row execute function app.audit('id');

-- ── Who may call these ──
revoke execute on function public.apply_company(text, text, text, text, text, integer, boolean), public.decide_company(text, boolean, text),
  public.set_company_suspended(text, boolean, text), public.save_benefit(jsonb), public.set_staff_benefit(text, text),
  public.invite_staff(text, text[], text), public.revoke_invite(uuid), public.accept_invite(uuid), public.decline_invite(uuid), public.leave_company(),
  public.seats_left(text, timestamptz), public.set_firm_vat(text, boolean)
  from public, anon;
grant execute on function public.decide_company(text, boolean, text),
  public.set_company_suspended(text, boolean, text), public.save_benefit(jsonb), public.set_staff_benefit(text, text),
  public.invite_staff(text, text[], text), public.revoke_invite(uuid), public.accept_invite(uuid), public.decline_invite(uuid), public.leave_company(),
  public.seats_left(text, timestamptz), public.set_firm_vat(text, boolean)
  to authenticated;
-- The application form is public (Step 6b list): signed out or in.
grant execute on function public.apply_company(text, text, text, text, text, integer, boolean) to anon, authenticated;
revoke execute on function app.benefit_split(integer, public.company_benefits, integer, integer, public.trip_type, timestamptz), app.benefit_used(text, text, timestamptz),
  app.benefit_for(public.riders), app.split_fare(), app.keep_split(), app.departure_for(text[], timestamptz), app.seats_left(text, timestamptz), app.seat_guard(),
  app.company_lines_for(text[], text), app.company_adjustments_for(text[], text, jsonb), app.require_active_company(text), app.public_rides_on()
  from public, anon;
-- Used by the commute routes read policy, so signed-in people need it.
grant execute on function app.public_rides_on() to authenticated;
