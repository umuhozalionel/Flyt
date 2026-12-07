-- Step 3b: email and password sign-in for everyone (Supabase Auth). No SMS on screen.
--
--  * Customers sign up with name, email, phone (not verified), password and consent: register_rider.
--  * Drivers sign up and pick their firm, or "On my own with Flyt" (sole driver, Flyt Ltd firm, behind the
--    privateOwnerCars flag): register_driver. They stay pending until approved. This replaces the phone match.
--  * Staff are invite only. Their first sign-in (and every password reset) goes through a 6-digit email code, which
--    proves they own the email. Only a proven email links an invite (claim_admin) or a firm-made driver (claim_driver).
--    While "confirm your email" is off, a plain sign-up proves nothing, so it never links anything.
--  * Firm admins approve their own firm's drivers; sole drivers need a platform admin.
--  * Sign-in history: sign-ins, failed sign-ins and password resets.

-- ── Flyt Ltd: its own firm record for sole drivers ────────────────────────────────────────────
-- Pending until Flyt Ltd has its RURA licence: no driver can sign up under it before Ops sets it active.
insert into public.firms (id, name, type, rura_licence_no, licence_expiry, tin, momo_merchant_code, airtel_merchant_code, fee_percent, status)
values ('flyt-ltd', 'Flyt Ltd', 'flyt_direct', 'FLYT-LTD-PENDING', date '2099-12-31', '000000000', 'not set', 'not set', 12, 'pending_licence')
on conflict (id) do nothing;

-- ── Emails on customers and drivers ───────────────────────────────────────────────────────────
alter table public.riders add column email text check (email is null or email ~* '^[^@\s]+@[^@\s]+\.[^@\s]+$');
alter table public.drivers add column email text check (email is null or email ~* '^[^@\s]+@[^@\s]+\.[^@\s]+$');
create unique index drivers_email_key on public.drivers (lower(email)) where email is not null;

/** The signed-in person's email as Supabase Auth holds it (proven or not). */
create function app.auth_email() returns text language sql stable security definer set search_path = '' as $$
  select lower(email) from auth.users where id = auth.uid()
$$;

/**
 * True when this session was opened by a step that only the owner of the email could pass: an email code, a magic
 * link, a reset link, an invite or a confirmed sign-up. A password alone is not proof while "confirm your email" is off.
 */
create function app.email_proven() returns boolean language sql stable set search_path = '' as $$
  select exists (
    select 1 from jsonb_array_elements(coalesce(nullif(current_setting('request.jwt.claims', true), '')::jsonb -> 'amr', '[]'::jsonb)) m
    where m ->> 'method' in ('otp', 'magiclink', 'recovery', 'invite', 'email/signup', 'email_change')
  )
$$;

/** Proven email, or null. Replaces the old "confirmed email" check, which a plain sign-up passes while confirmations are off. */
create or replace function app.my_email() returns text language sql stable security definer set search_path = '' as $$
  select case when app.email_proven() then app.auth_email() end
$$;

/**
 * The session in the token still exists. Tokens always carry session_id; tests that set claims by hand do not.
 * Signing someone out everywhere deletes their sessions, so their rights stop at once, not when the token expires.
 */
create function app.session_live() returns boolean language sql stable security definer set search_path = '' as $$
  select coalesce(
    (select exists (select 1 from auth.sessions s where s.id = c.sid::uuid)
     from (select nullif(current_setting('request.jwt.claims', true), '')::jsonb ->> 'session_id' as sid) c where c.sid is not null),
    true)
$$;

/** After linking an account by proof, end every other session of that login (someone may have signed up with the email first). */
create function app.end_other_sessions() returns void language plpgsql security definer set search_path = '' as $$
declare sid text := nullif(current_setting('request.jwt.claims', true), '')::jsonb ->> 'session_id';
begin
  delete from auth.sessions where user_id = auth.uid() and (sid is null or id <> sid::uuid);
end $$;

-- Role helpers also need a live session.
create or replace function app.is_platform() returns boolean language sql stable security definer set search_path = '' as $$
  select app.aal() = 'aal2' and app.session_live() and exists (select 1 from public.admins where auth_user_id = auth.uid() and role = 'platform_admin' and active)
$$;
create or replace function app.admin_firm() returns text language sql stable security definer set search_path = '' as $$
  select firm_id from public.admins where auth_user_id = auth.uid() and role = 'firm_admin' and active and app.session_live()
$$;
create or replace function app.admin_company() returns text language sql stable security definer set search_path = '' as $$
  select company_id from public.admins where auth_user_id = auth.uid() and role = 'company_admin' and active and app.session_live()
$$;
create or replace function app.admin_id() returns text language sql stable security definer set search_path = '' as $$
  select id from public.admins where auth_user_id = auth.uid() and active and app.session_live()
    and (role <> 'platform_admin' or app.aal() = 'aal2')
  order by case role when 'platform_admin' then 0 when 'firm_admin' then 1 else 2 end limit 1
$$;
create or replace function app.driver_id() returns text language sql stable security definer set search_path = '' as $$
  select id from public.drivers where auth_user_id = auth.uid() and app.session_live()
$$;

-- ── Staff: link invites only by a proven email ────────────────────────────────────────────────
drop function public.claim_admin(text);
create function public.claim_admin(p_portal text) returns setof public.admins language plpgsql security definer set search_path = '' as $$
declare
  roles public.admin_role[] := case p_portal when 'ops' then array['platform_admin', 'firm_admin']::public.admin_role[] else array['company_admin']::public.admin_role[] end;
  linked integer;
begin
  if auth.uid() is null then raise exception 'Sign in first' using errcode = '42501'; end if;
  update public.admins set auth_user_id = auth.uid()
  where auth_user_id is null and role = any (roles)
    and ((email is not null and lower(email) = app.my_email()) or (phone is not null and phone_key = app.my_phone_key()));
  get diagnostics linked = row_count;
  if linked > 0 then perform app.end_other_sessions(); end if;
  if not exists (select 1 from public.admins where auth_user_id = auth.uid() and role = any (roles)) then
    if not app.email_proven() and exists (select 1 from public.admins where auth_user_id is null and lower(email) = app.auth_email() and role = any (roles)) then
      raise exception 'First time here? Choose "First time or forgot password" to get a code by email.' using errcode = '42501';
    end if;
    raise exception 'This email has no access here. Ask a Flyt platform admin to add you.' using errcode = '42501';
  end if;
  if not exists (select 1 from public.admins where auth_user_id = auth.uid() and role = any (roles) and active) then
    raise exception 'Your access has been turned off. Ask a Flyt platform admin.' using errcode = '42501';
  end if;
  return query select * from public.admins where auth_user_id = auth.uid() and role = any (roles) and active;
end $$;
grant execute on function public.claim_admin(text) to authenticated;

-- invite_admin no longer links an existing login straight away: the person proves the email on first sign-in.
create or replace function public.invite_admin(p_name text, p_email text, p_role public.admin_role, p_firm text default null, p_company text default null)
returns public.admins language plpgsql security definer set search_path = '' as $$
declare
  a public.admins;
  mail text := lower(trim(coalesce(p_email, '')));
begin
  perform app.require_platform();
  if nullif(trim(p_name), '') is null then raise exception 'Enter the person''s name'; end if;
  if mail !~ '^[^@\s]+@[^@\s]+\.[^@\s]+$' then raise exception 'Enter a valid email address'; end if;
  perform app.check_admin_scope(p_role, p_firm, p_company);
  if exists (select 1 from public.admins where lower(email) = mail and role = p_role) then raise exception 'This person already has this role'; end if;
  insert into public.admins (id, name, email, role, firm_id, company_id)
  values (app.new_id('admin'), trim(p_name), mail, p_role, case when p_role = 'firm_admin' then p_firm end, case when p_role = 'company_admin' then p_company end)
  returning * into a;
  return a;
end $$;

-- ── Customers ─────────────────────────────────────────────────────────────────────────────────
drop function public.register_rider(text, boolean, text);
/**
 * Creates the customer account for the signed-in login, or returns it if it exists. Name, phone and consent come from
 * the arguments, or from what was given at sign-up (user metadata) when the account is created on first sign-in.
 * The phone is not verified; one phone per account.
 */
create function public.register_rider(p_name text default null, p_phone text default null, p_consent boolean default false)
returns public.riders language plpgsql security definer set search_path = '' as $$
declare
  r public.riders;
  meta jsonb := (select raw_user_meta_data from auth.users where id = auth.uid());
  nm text := coalesce(nullif(trim(p_name), ''), nullif(trim(meta ->> 'name'), ''));
  ph text := coalesce(nullif(trim(p_phone), ''), nullif(trim(meta ->> 'phone'), ''));
  ok boolean := p_consent or coalesce((meta ->> 'consent')::boolean, false);
begin
  if auth.uid() is null then raise exception 'Sign in first' using errcode = '42501'; end if;
  select * into r from public.riders where auth_user_id = auth.uid();
  if found then return r; end if;
  if nm is null then raise exception 'No customer account for this email yet. Sign up first.'; end if;
  if ph is null then raise exception 'Enter your phone number'; end if;
  ph := app.normal_phone(ph);
  if not ok then raise exception 'Accept the Terms and Privacy Policy to continue'; end if;
  if exists (select 1 from public.riders where phone_key = app.phone_key(ph)) then
    raise exception 'This phone number is already on another account. Use another number, or write to Flyt support.';
  end if;
  insert into public.riders (id, auth_user_id, name, phone, email, consent_at)
  values (app.new_id('rider'), auth.uid(), nm, ph, app.auth_email(), now())
  returning * into r;
  return r;
end $$;
grant execute on function public.register_rider(text, text, boolean) to authenticated;

-- ── Drivers ───────────────────────────────────────────────────────────────────────────────────
/** Firms a new driver can pick at sign-up: active firms only (Flyt Ltd appears once it is active). */
create function public.signup_firms() returns table (id text, name text, type public.firm_type) language sql stable security definer set search_path = '' as $$
  select f.id, f.name, f.type from public.firms f where f.status = 'active' order by f.type = 'flyt_direct', f.name
$$;
grant execute on function public.signup_firms() to anon, authenticated;

/**
 * A driver signs up: the account is created as pending under the firm they picked, with every document missing.
 * Their firm admin (or a platform admin) approves them. A sole driver ("On my own with Flyt") goes under Flyt Ltd,
 * also needs the car owner's permission, and only a platform admin approves them.
 */
create function public.register_driver(p_firm text, p_name text, p_phone text, p_consent boolean default false)
returns public.drivers language plpgsql security definer set search_path = '' as $$
declare
  d public.drivers;
  f public.firms;
  ph text;
  new_id text := app.new_id('driver');
begin
  if auth.uid() is null then raise exception 'Sign in first' using errcode = '42501'; end if;
  select * into d from public.drivers where auth_user_id = auth.uid();
  if found then return d; end if;
  select * into f from public.firms where id = p_firm;
  if not found or f.status <> 'active' then raise exception 'Pick a firm from the list'; end if;
  if nullif(trim(p_name), '') is null then raise exception 'Enter your name'; end if;
  ph := app.normal_phone(p_phone);
  if not p_consent then raise exception 'Accept the Terms and Privacy Policy to continue'; end if;
  if exists (select 1 from public.drivers where phone_key = app.phone_key(ph)) then
    raise exception 'This phone number is already on another driver account. Ask your firm, or write to Flyt support.';
  end if;
  if exists (select 1 from public.drivers where lower(email) = app.auth_email()) then
    raise exception 'Your firm already added you. Choose "First time or forgot password" on the sign-in page to get a code by email.';
  end if;
  insert into public.drivers (id, auth_user_id, firm_id, name, phone, email, zone, approval, status)
  values (new_id, auth.uid(), f.id, trim(p_name), ph, app.auth_email(), 'city-centre', 'pending', 'offline')
  returning * into d;
  perform app.add_documents(new_id, 'driver', '{}');
  if f.type = 'flyt_direct' then
    insert into public.documents (id, driver_id, type, review) values (new_id || '-owner_permission', new_id, 'owner_permission', 'missing');
  end if;
  return d;
end $$;
grant execute on function public.register_driver(text, text, text, boolean) to authenticated;

/**
 * Links the signed-in login to its driver record: the one it created, or one a firm added with this email
 * (only once the email is proven by a code), or (phone sign-in, off for now) one with this verified phone.
 */
create or replace function public.claim_driver() returns public.drivers language plpgsql security definer set search_path = '' as $$
declare d public.drivers;
begin
  if auth.uid() is null then raise exception 'Sign in first' using errcode = '42501'; end if;
  select * into d from public.drivers where auth_user_id = auth.uid();
  if found then return d; end if;
  if app.my_email() is not null then
    select * into d from public.drivers where lower(email) = app.my_email() and auth_user_id is null for update;
  end if;
  if not found and app.my_phone_key() <> '' then
    select * into d from public.drivers where phone_key = app.my_phone_key() and auth_user_id is null for update;
  end if;
  if d.id is null then
    if exists (select 1 from public.drivers where lower(email) = app.auth_email() and auth_user_id is null) then
      raise exception 'First time here? Choose "First time or forgot password" to get a code by email.' using errcode = '42501';
    end if;
    raise exception 'No driver account for this email yet. Sign up as a driver first.' using errcode = 'P0002';
  end if;
  update public.drivers set auth_user_id = auth.uid() where id = d.id returning * into d;
  perform app.end_other_sessions();
  return d;
end $$;

-- Firms can record a driver's email so the driver can sign in. Same rules as before otherwise.
create or replace function public.add_driver(p jsonb) returns public.drivers language plpgsql security definer set search_path = '' as $$
declare
  d public.drivers;
  v_phone text := app.normal_phone(p->>'phone');
  mail text := lower(nullif(trim(coalesce(p->>'email', '')), ''));
  car public.cars;
  new_id text := app.new_id('driver');
begin
  perform app.require_firm_access(p->>'firmId');
  if nullif(trim(p->>'name'), '') is null then raise exception 'Enter the driver''s name'; end if;
  if exists (select 1 from public.drivers dr where dr.phone_key = app.phone_key(v_phone)) then raise exception 'A driver with this phone number already exists'; end if;
  if mail is not null and mail !~ '^[^@\s]+@[^@\s]+\.[^@\s]+$' then raise exception 'Enter a valid email address'; end if;
  if mail is not null and exists (select 1 from public.drivers where lower(email) = mail) then raise exception 'A driver with this email already exists'; end if;
  if nullif(p->>'carId', '') is not null then
    select * into car from public.cars where id = p->>'carId';
    if not found or car.firm_id <> p->>'firmId' then raise exception 'Pick a car from the same firm'; end if;
    if exists (select 1 from public.drivers where car_id = car.id) then raise exception 'This car already has a driver'; end if;
  end if;
  insert into public.drivers (id, firm_id, name, phone, email, zone, car_id, approval, status)
  values (new_id, p->>'firmId', trim(p->>'name'), v_phone, mail, p->>'zone', nullif(p->>'carId', ''), 'pending', 'offline')
  returning * into d;
  perform app.add_documents(new_id, 'driver', coalesce(p->'documents', '{}'));
  return d;
end $$;

create or replace function public.update_driver(p_driver text, p jsonb) returns public.drivers language plpgsql security definer set search_path = '' as $$
declare
  d public.drivers;
  car public.cars;
  new_phone text;
  mail text := lower(nullif(trim(coalesce(p->>'email', '')), ''));
begin
  select * into d from public.drivers where id = p_driver for update;
  if not found then raise exception 'Driver not found'; end if;
  perform app.require_firm_access(d.firm_id);
  if p ? 'name' and nullif(trim(p->>'name'), '') is null then raise exception 'Enter the driver''s name'; end if;
  if p ? 'phone' then
    new_phone := app.normal_phone(p->>'phone');
    if exists (select 1 from public.drivers where id <> p_driver and phone_key = app.phone_key(new_phone)) then raise exception 'A driver with this phone number already exists'; end if;
  end if;
  if p ? 'email' then
    if d.auth_user_id is not null and mail is distinct from lower(d.email) then raise exception 'The driver changes their own sign-in email'; end if;
    if mail is not null and mail !~ '^[^@\s]+@[^@\s]+\.[^@\s]+$' then raise exception 'Enter a valid email address'; end if;
    if mail is not null and exists (select 1 from public.drivers where id <> p_driver and lower(email) = mail) then raise exception 'A driver with this email already exists'; end if;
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
    email = case when p ? 'email' then mail else drivers.email end,
    zone = case when p ? 'zone' then p->>'zone' else zone end,
    car_id = case when p ? 'carId' then nullif(p->>'carId', '') else car_id end
  where id = p_driver returning * into d;
  return d;
end $$;

/**
 * Approve: the driver's own firm admin or a platform admin, never with an expired, missing or rejected document.
 * Sole drivers (Flyt Ltd): platform admins only, and their car and its documents must be in order too.
 * Suspend: platform admins, or the driver's own firm admin. A driver on a trip is suspended when the trip ends.
 */
create or replace function public.set_driver_approval(p_driver text, p_approval public.driver_approval) returns public.drivers language plpgsql security definer set search_path = '' as $$
declare
  d public.drivers;
  sole boolean;
begin
  select * into d from public.drivers where id = p_driver for update;
  if not found then raise exception 'Driver not found'; end if;
  sole := (select type = 'flyt_direct' from public.firms where id = d.firm_id);
  if p_approval = 'approved' then
    if sole then perform app.require_platform(); else perform app.require_firm_access(d.firm_id); end if;
    if exists (select 1 from public.documents doc where doc.driver_id = d.id and app.document_blocks(doc)) then
      raise exception 'Expired, missing or rejected documents must be fixed before approval';
    end if;
    if sole then
      if d.car_id is null then raise exception 'Add the driver''s car before approval'; end if;
      if exists (select 1 from public.documents doc where doc.car_id = d.car_id and app.document_blocks(doc)) then
        raise exception 'The car''s documents must be in order before approval';
      end if;
    end if;
    update public.drivers set approval = 'approved' where id = d.id returning * into d;
  elsif p_approval = 'suspended' then
    perform app.require_firm_access(d.firm_id);
    if d.status = 'on_trip' then
      update public.drivers set suspend_after_trip = true where id = d.id returning * into d;
    else
      update public.drivers set approval = 'suspended', status = 'offline' where id = d.id returning * into d;
    end if;
  else
    raise exception 'Approve or suspend';
  end if;
  return d;
end $$;

-- Sole drivers send the owner's permission like any other document.
create or replace function app.add_documents(p_owner text, p_kind text, p_expiries jsonb) returns void language plpgsql security definer set search_path = '' as $$
declare
  types public.document_type[] := case when p_kind = 'driver'
    then array['driving_licence', 'national_id', 'criminal_record', 'professional_certificate']::public.document_type[]
    else array['registration', 'inspection', 'insurance']::public.document_type[] end;
  ty public.document_type;
  expiry text;
begin
  foreach ty in array types loop
    expiry := nullif(trim(coalesce(p_expiries ->> ty::text, '')), '');
    if expiry is not null and expiry !~ '^\d{4}-\d{2}-\d{2}$' then raise exception 'Document dates must be real dates'; end if;
    insert into public.documents (id, driver_id, car_id, type, expiry_date, review)
    values (p_owner || '-' || ty, case when p_kind = 'driver' then p_owner end, case when p_kind = 'car' then p_owner end, ty,
            case when ty = 'national_id' then null else expiry::date end,
            case when expiry is null then 'missing' else 'on_file' end::public.document_review);
  end loop;
end $$;

-- ── Sign-in history ───────────────────────────────────────────────────────────────────────────
create table public.sign_in_history (
  id bigint generated always as identity primary key,
  at timestamptz not null default now(),
  auth_user_id uuid references auth.users (id) on delete set null,
  email text not null,
  event text not null check (event in ('sign_in', 'failed_sign_in', 'reset_requested', 'password_reset', 'sign_out')),
  portal text not null check (portal in ('customer', 'driver', 'staff')),
  user_agent text check (char_length(user_agent) <= 300)
);
create index sign_in_history_at_idx on public.sign_in_history (at desc);
create index sign_in_history_user_idx on public.sign_in_history (auth_user_id, at desc);
alter table public.sign_in_history enable row level security;
revoke all on public.sign_in_history from public, anon, authenticated;
grant select on public.sign_in_history to authenticated;
create policy "sign-in history: platform admins, or own" on public.sign_in_history for select to authenticated
  using (app.is_platform() or auth_user_id = auth.uid());
insert into public.app_settings values ('sign_in_history_keep_days', '180') on conflict (key) do nothing;

/**
 * Record a sign-in event. Anyone may record a failed sign-in or a reset request (they are not signed in yet);
 * a sign-in, password reset or sign-out is recorded for the signed-in login only. Limited to 20 events per email
 * in 10 minutes so the log cannot be flooded.
 */
create function public.log_auth_event(p_event text, p_email text, p_portal text, p_agent text default null) returns void
language plpgsql security definer set search_path = '' as $$
declare
  mail text := lower(trim(coalesce(p_email, '')));
  who uuid;
begin
  if p_event in ('sign_in', 'password_reset', 'sign_out') then
    if auth.uid() is null then raise exception 'Sign in first' using errcode = '42501'; end if;
    who := auth.uid();
    mail := coalesce(app.auth_email(), mail);
  elsif p_event in ('failed_sign_in', 'reset_requested') then
    who := (select id from auth.users where lower(email) = mail limit 1);
  else
    raise exception 'Unknown event';
  end if;
  if mail !~ '^[^@\s]+@[^@\s]+\.[^@\s]+$' then return; end if;
  if (select count(*) from public.sign_in_history where email = mail and at > now() - interval '10 minutes') >= 20 then return; end if;
  insert into public.sign_in_history (auth_user_id, email, event, portal, user_agent)
  values (who, mail, p_event, case when p_portal in ('customer', 'driver', 'staff') then p_portal else 'customer' end, left(p_agent, 300));
  delete from public.sign_in_history
  where at < now() - make_interval(days => coalesce((select (value #>> '{}')::integer from public.app_settings where key = 'sign_in_history_keep_days'), 180));
end $$;
grant execute on function public.log_auth_event(text, text, text, text) to anon, authenticated;

-- The audit log also follows a driver's sign-in email.
drop trigger audit on public.drivers;
create trigger audit after insert or update or delete on public.drivers for each row
  execute function app.audit('id', 'name,phone,email,firm_id,approval,suspend_after_trip,zone,car_id,tip_momo_number');

revoke execute on function app.end_other_sessions(), app.auth_email(), app.email_proven(), app.session_live() from public, anon, authenticated;
revoke execute on function public.register_driver(text, text, text, boolean), public.register_rider(text, text, boolean) from public, anon;

-- ── Fix: three access checks let any signed-in person through ─────────────────────────────────
-- "not (false or null = firm)" is null, and plpgsql skips the raise on null. With open sign-up anyone can have a login,
-- so these must say no unless the person really is a platform admin, that firm's or company's admin, or the driver.
create or replace function app.require_firm_access(firm text) returns void language plpgsql stable security definer set search_path = '' as $$
begin
  if not coalesce(app.is_platform() or app.admin_firm() = firm, false) then raise exception 'You can only manage your own firm' using errcode = '42501'; end if;
end $$;

create or replace function app.require_company_access(company text) returns void language plpgsql stable security definer set search_path = '' as $$
begin
  if not coalesce(app.is_platform() or app.admin_company() = company, false) then raise exception 'You can only manage your own company' using errcode = '42501'; end if;
end $$;

create or replace function public.confirm_payment(p_trip text, p_received boolean) returns public.trips language plpgsql security definer set search_path = '' as $$
declare t public.trips;
begin
  select * into t from public.trips where id = p_trip for update;
  if not found then raise exception 'Trip not found'; end if;
  if not coalesce(t.driver_id = app.driver_id() or app.is_platform() or t.firm_id = app.admin_firm(), false) then raise exception 'This is not your trip' using errcode = '42501'; end if;
  if t.status <> 'completed' or t.payment_method = 'company_account' then raise exception 'Nothing to confirm for this trip'; end if;
  update public.trips set payment_status = case when p_received then 'paid' else 'failed' end::public.payment_status,
    paid_at = case when p_received then now() end, updated_at = now()
  where id = p_trip returning * into t;
  return t;
end $$;
