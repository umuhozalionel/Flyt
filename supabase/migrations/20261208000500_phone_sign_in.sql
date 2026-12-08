-- Step 11: sign in with phone number or email, plus a password, for every account kind.
--  * Phone numbers are kept as +2507XXXXXXXX (no spaces). 0788 123 456, 788123456 and +250 788 123 456 all become +250788123456.
--  * One phone number belongs to one login: customers, drivers and staff rows of different people can't share it.
--  * Every account kind has "phone verified" (with the date). It starts off and goes back off when the phone changes.
--    Nothing sets it yet: SMS verification comes later behind the phoneVerification flag (off).
--  * sign_in_check: the sign-in form sends the phone or email and the password here first. Postgres finds the login
--    (a phone is matched to its account here, never in the browser), checks the password and counts failures:
--    5 wrong tries, then a 15-minute wait. The answer is the same for an unknown phone, an unknown email and a wrong
--    password. Only with the right password does the browser get the login email, to open the session.
--  * The "First time or forgot password?" code for a phone number goes through the account-code function (server side),
--    which finds the email here (login_email_for, service role only) and sends the code to it.

-- ── Phone format ──────────────────────────────────────────────────────────────────────────────
create or replace function app.normal_phone(p_phone text) returns text language plpgsql immutable as $$
declare digits text := regexp_replace(coalesce(p_phone, ''), '\D', '', 'g');
begin
  if digits like '250%' then digits := substr(digits, 4); end if;
  if digits like '0%' then digits := substr(digits, 2); end if;
  if digits !~ '^7[2389]\d{7}$' then raise exception 'Enter a valid Rwandan mobile number'; end if;
  return '+250' || digits;
end $$;

/** The same, or null when it is not a Rwandan mobile number (never raises). */
create function app.try_phone(p_phone text) returns text language plpgsql immutable as $$
begin
  return app.normal_phone(p_phone);
exception when others then
  return null;
end $$;

-- ── Phone verified (every account kind) ──────────────────────────────────────────────────────
alter table public.riders add column phone_verified boolean not null default false, add column phone_verified_at timestamptz,
  add constraint riders_phone_verified_date check (phone_verified = (phone_verified_at is not null));
alter table public.drivers add column phone_verified boolean not null default false, add column phone_verified_at timestamptz,
  add constraint drivers_phone_verified_date check (phone_verified = (phone_verified_at is not null));
alter table public.admins add column phone_verified boolean not null default false, add column phone_verified_at timestamptz,
  add constraint admins_phone_verified_date check (phone_verified = (phone_verified_at is not null));

/** The login a row belongs to: its linked login's email, or (not linked yet) the email on the row. */
create function app.login_of(p_auth uuid, p_email text) returns text language sql stable security definer set search_path = '' as $$
  select coalesce((select lower(email) from auth.users where id = p_auth), lower(nullif(trim(p_email), '')))
$$;

/**
 * Before a customer, driver or team row is saved: the phone in +2507XXXXXXXX form, not used by another login, and
 * "phone verified" back to off when the number changes.
 */
create function app.account_phone() returns trigger language plpgsql security definer set search_path = '' as $$
declare
  mine text;
  clash boolean;
begin
  if new.phone is not null then new.phone := app.normal_phone(new.phone); end if;
  if TG_OP = 'UPDATE' and new.phone is distinct from old.phone then
    new.phone_verified := false;
    new.phone_verified_at := null;
  end if;
  if new.phone is null then return new; end if;
  if TG_OP = 'UPDATE' and new.phone is not distinct from old.phone and new.email is not distinct from old.email
     and new.auth_user_id is not distinct from old.auth_user_id then
    return new;
  end if;
  mine := app.login_of(new.auth_user_id, new.email);
  select exists (
    select 1 from (
      select 'riders' tbl, id, auth_user_id, email from public.riders where phone_key = app.phone_key(new.phone)
      union all select 'drivers', id, auth_user_id, email from public.drivers where phone_key = app.phone_key(new.phone)
      union all select 'admins', id, auth_user_id, email from public.admins where phone_key = app.phone_key(new.phone)
    ) other
    where not (other.tbl = TG_TABLE_NAME and other.id = new.id)
      and (mine is null or app.login_of(other.auth_user_id, other.email) is distinct from mine)
  ) into clash;
  if clash then
    raise exception 'This phone number is already on another account. Use another number, or write to Flyt support.' using errcode = '23505';
  end if;
  return new;
end $$;

-- Existing numbers to the new form first (the trigger checks every later change).
update public.riders set phone = app.normal_phone(phone) where app.try_phone(phone) is not null;
update public.drivers set phone = app.normal_phone(phone) where app.try_phone(phone) is not null;
update public.admins set phone = app.normal_phone(phone) where app.try_phone(phone) is not null;
update public.companies set phone = app.normal_phone(phone) where app.try_phone(phone) is not null;

create trigger account_phone before insert or update of phone, email, auth_user_id on public.riders for each row execute function app.account_phone();
create trigger account_phone before insert or update of phone, email, auth_user_id on public.drivers for each row execute function app.account_phone();
create trigger account_phone before insert or update of phone, email, auth_user_id on public.admins for each row execute function app.account_phone();

/** Company phone numbers in the same form (they are contact numbers, not logins). */
create function app.company_phone() returns trigger language plpgsql security definer set search_path = '' as $$
begin
  new.phone := coalesce(app.try_phone(new.phone), new.phone);
  return new;
end $$;
create trigger company_phone before insert or update of phone on public.companies for each row execute function app.company_phone();

-- The audit log follows "phone verified" too (phone changes were already logged).
drop trigger audit on public.riders;
create trigger audit after insert or update or delete on public.riders for each row
  execute function app.audit('id', 'name,phone,phone_verified,email,language,company_id,archived_at,suspended_at');
drop trigger audit on public.drivers;
create trigger audit after insert or update or delete on public.drivers for each row
  execute function app.audit('id', 'name,phone,phone_verified,firm_id,approval,suspend_after_trip,zone,car_id,tip_momo_number,email,archived_at');
drop trigger audit on public.admins;
create trigger audit after insert or update or delete on public.admins for each row
  execute function app.audit('id', 'name,phone,phone_verified,email,role,firm_id,company_id,active,archived_at');

-- ── Failed sign-ins: 5 wrong tries, then a 15-minute wait ────────────────────────────────────
create table app.sign_in_locks (
  login text primary key,
  failures integer not null default 0,
  first_at timestamptz not null default now(),
  locked_until timestamptz
);
revoke all on app.sign_in_locks from public, anon, authenticated;

alter table public.sign_in_history drop constraint sign_in_history_event_check;
alter table public.sign_in_history add constraint sign_in_history_event_check
  check (event in ('sign_in', 'failed_sign_in', 'sign_in_locked', 'reset_requested', 'password_reset', 'sign_out'));
comment on column public.sign_in_history.email is 'The email or phone number typed (Step 11: people can sign in with either).';

/** The login as a lock and history key: a lower-case email, a +2507XXXXXXXX phone, or the text as typed. */
create function app.login_key(p_login text) returns text language sql immutable set search_path = '' as $$
  select case when position('@' in coalesce(p_login, '')) > 0 then lower(trim(p_login))
              else coalesce(app.try_phone(p_login), left(trim(coalesce(p_login, '')), 60)) end
$$;

/** Minutes still to wait, or 0. */
create function app.sign_in_wait(p_key text) returns integer language sql stable security definer set search_path = '' as $$
  select coalesce((select ceil(extract(epoch from (locked_until - now())) / 60)::integer from app.sign_in_locks
                   where login = p_key and locked_until > now()), 0)
$$;

/** Count one failed try (5 in 15 minutes locks the login for 15 minutes). True when this try locked it. */
create function app.sign_in_failed(p_key text) returns boolean language plpgsql security definer set search_path = '' as $$
declare l app.sign_in_locks;
begin
  insert into app.sign_in_locks (login, failures, first_at) values (p_key, 1, now())
  on conflict (login) do update set
    failures = case when app.sign_in_locks.first_at < now() - interval '15 minutes' or app.sign_in_locks.locked_until <= now() then 1 else app.sign_in_locks.failures + 1 end,
    first_at = case when app.sign_in_locks.first_at < now() - interval '15 minutes' or app.sign_in_locks.locked_until <= now() then now() else app.sign_in_locks.first_at end,
    locked_until = case when app.sign_in_locks.locked_until <= now() then null else app.sign_in_locks.locked_until end
  returning * into l;
  if l.failures >= 5 then
    update app.sign_in_locks set locked_until = now() + interval '15 minutes', failures = 0, first_at = now() where login = p_key;
    return true;
  end if;
  return false;
end $$;

/** Sign-in history row (kept within the same 20-per-10-minutes limit as log_auth_event). */
create function app.log_sign_in(p_event text, p_key text, p_user uuid, p_portal text, p_agent text) returns void
language plpgsql security definer set search_path = '' as $$
begin
  if (select count(*) from public.sign_in_history where email = p_key and at > now() - interval '10 minutes') >= 20 then return; end if;
  insert into public.sign_in_history (auth_user_id, email, event, portal, user_agent)
  values (p_user, p_key, p_event, case when p_portal in ('customer', 'driver', 'staff') then p_portal else 'customer' end, left(p_agent, 300));
end $$;

/**
 * The login (auth user) behind a phone number or an email. A phone is matched through the customer, driver and team
 * rows: their linked login, or a login with the email on the row.
 */
create function app.login_for(p_login text) returns uuid language plpgsql stable security definer set search_path = '' as $$
declare
  k text := app.login_key(p_login);
  found uuid;
begin
  if position('@' in k) > 0 then
    return (select id from auth.users where lower(email) = k and deleted_at is null limit 1);
  end if;
  if app.try_phone(k) is null then return null; end if;
  select coalesce(r.auth_user_id, u.id) into found
  from (
    select auth_user_id, email from public.riders where phone_key = app.phone_key(k)
    union all select auth_user_id, email from public.drivers where phone_key = app.phone_key(k)
    union all select auth_user_id, email from public.admins where phone_key = app.phone_key(k)
  ) r
  left join auth.users u on r.auth_user_id is null and lower(u.email) = lower(r.email) and u.deleted_at is null
  where coalesce(r.auth_user_id, u.id) is not null
  order by r.auth_user_id is null
  limit 1;
  return found;
end $$;

/**
 * Step 1 of signing in, for every app. Returns the login email when the password is right; null otherwise (the app
 * then says "Wrong phone number, email or password" whatever the reason). Raises "Too many tries" while locked.
 */
create function public.sign_in_check(p_login text, p_password text, p_portal text, p_agent text default null) returns text
language plpgsql volatile security definer set search_path = '' as $$
declare
  k text := app.login_key(p_login);
  wait integer;
  who uuid;
  u record;
  ok boolean := false;
begin
  if k = '' or coalesce(p_password, '') = '' then return null; end if;
  wait := app.sign_in_wait(k);
  if wait > 0 then
    raise exception 'Too many tries. Wait % minutes and try again', wait using errcode = 'P0429';
  end if;
  who := app.login_for(k);
  select id, lower(email) as email, encrypted_password, banned_until into u from auth.users where id = who;
  if u.id is not null and u.encrypted_password is not null and u.encrypted_password <> '' then
    ok := u.encrypted_password = extensions.crypt(p_password, u.encrypted_password)
          and (u.banned_until is null or u.banned_until < now());
  else
    -- Same work for an unknown login, so the time taken doesn't tell whether it exists.
    perform extensions.crypt(p_password, '$2a$10$abcdefghijklmnopqrstuu');
  end if;
  if ok then
    delete from app.sign_in_locks where login = k;
    return u.email;
  end if;
  perform app.log_sign_in('failed_sign_in', k, u.id, p_portal, p_agent);
  if app.sign_in_failed(k) then
    perform app.log_sign_in('sign_in_locked', k, u.id, p_portal, p_agent);
  end if;
  return null;
end $$;
revoke execute on function public.sign_in_check(text, text, text, text) from public;
grant execute on function public.sign_in_check(text, text, text, text) to anon, authenticated;

/**
 * For the account-code function only (service role): the email a "First time or forgot password?" code goes to,
 * for a phone number or an email. A login's own email, or (not signed in yet: invited staff, a driver a firm added)
 * the email on the row. Null when none. Locked logins get null too.
 */
create function public.login_email_for(p_login text) returns text language plpgsql stable security definer set search_path = '' as $$
declare
  k text := app.login_key(p_login);
  mail text;
begin
  if app.sign_in_wait(k) > 0 then return null; end if;
  if position('@' in k) > 0 then return k; end if;
  if app.try_phone(k) is null then return null; end if;
  mail := (select lower(email) from auth.users where id = app.login_for(k));
  if mail is null then
    select lower(email) into mail from (
      select email from public.riders where phone_key = app.phone_key(k) and email is not null
      union all select email from public.drivers where phone_key = app.phone_key(k) and email is not null
      union all select email from public.admins where phone_key = app.phone_key(k) and email is not null
    ) r limit 1;
  end if;
  return mail;
end $$;

/** For the account-code function only: record a code request, or a wrong code (which counts towards the lock). */
create function public.note_code_attempt(p_login text, p_event text, p_portal text, p_agent text default null) returns integer
language plpgsql security definer set search_path = '' as $$
declare k text := app.login_key(p_login);
begin
  if p_event not in ('reset_requested', 'failed_sign_in', 'password_reset') then raise exception 'Unknown event'; end if;
  if p_event = 'password_reset' then
    delete from app.sign_in_locks where login = k;
  else
    perform app.log_sign_in(p_event, k, app.login_for(k), p_portal, p_agent);
    if p_event = 'failed_sign_in' and app.sign_in_failed(k) then perform app.log_sign_in('sign_in_locked', k, app.login_for(k), p_portal, p_agent); end if;
  end if;
  return app.sign_in_wait(k);
end $$;
revoke execute on function public.login_email_for(text), public.note_code_attempt(text, text, text, text) from public, anon, authenticated;
grant execute on function public.login_email_for(text), public.note_code_attempt(text, text, text, text) to service_role;

-- ── Changing a phone number ───────────────────────────────────────────────────────────────────
/** The signed-in person changes their own phone number (on every account of theirs: customer, driver, team). */
create function public.change_my_phone(p_phone text) returns text language plpgsql security definer set search_path = '' as $$
declare
  ph text := app.normal_phone(p_phone);
  n integer := 0;
  c integer;
begin
  if auth.uid() is null then raise exception 'Sign in first' using errcode = '42501'; end if;
  update public.riders set phone = ph where auth_user_id = auth.uid() and phone is distinct from ph;
  get diagnostics c = row_count; n := n + c;
  update public.drivers set phone = ph where auth_user_id = auth.uid() and phone is distinct from ph;
  get diagnostics c = row_count; n := n + c;
  update public.admins set phone = ph where auth_user_id = auth.uid() and phone is distinct from ph;
  get diagnostics c = row_count; n := n + c;
  if n = 0 and not exists (
    select 1 from public.riders where auth_user_id = auth.uid() union all select 1 from public.drivers where auth_user_id = auth.uid()
    union all select 1 from public.admins where auth_user_id = auth.uid()
  ) then raise exception 'No account to change'; end if;
  return ph;
end $$;
revoke execute on function public.change_my_phone(text) from public, anon;
grant execute on function public.change_my_phone(text) to authenticated;

/** Team members: platform admins can now record or change a phone number (invite and edit). */
drop function public.invite_admin(text, text, public.admin_role, text, text);
create function public.invite_admin(p_name text, p_email text, p_role public.admin_role, p_firm text default null, p_company text default null, p_phone text default null)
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
  insert into public.admins (id, name, email, phone, role, firm_id, company_id)
  values (app.new_id('admin'), trim(p_name), mail, case when nullif(trim(coalesce(p_phone, '')), '') is not null then app.normal_phone(p_phone) end,
          p_role, case when p_role = 'firm_admin' then p_firm end, case when p_role = 'company_admin' then p_company end)
  returning * into a;
  return a;
end $$;
revoke execute on function public.invite_admin(text, text, public.admin_role, text, text, text) from public, anon;
grant execute on function public.invite_admin(text, text, public.admin_role, text, text, text) to authenticated;

create function public.set_admin_phone(p_admin text, p_phone text, p_reason text default null) returns public.admins
language plpgsql security definer set search_path = '' as $$
declare a public.admins;
begin
  perform app.require_platform();
  if nullif(trim(p_reason), '') is not null then perform app.need_reason(p_reason); end if;
  update public.admins set phone = case when nullif(trim(coalesce(p_phone, '')), '') is not null then app.normal_phone(p_phone) end
  where id = p_admin returning * into a;
  if not found then raise exception 'Team member not found'; end if;
  return a;
end $$;
revoke execute on function public.set_admin_phone(text, text, text) from public, anon;
grant execute on function public.set_admin_phone(text, text, text) to authenticated;

/** Ops edits a customer's phone: a valid Rwandan mobile number now (the trigger checks it is free). */
create or replace function public.ops_update_customer(p_rider text, p_name text, p_phone text, p_language public.language, p_reason text default null) returns public.riders
language plpgsql security definer set search_path = '' as $$
declare r public.riders;
begin
  perform app.require_platform();
  if nullif(trim(p_reason), '') is not null then perform app.need_reason(p_reason); end if;
  if nullif(trim(p_name), '') is null then raise exception 'Enter a name'; end if;
  update public.riders set name = left(trim(p_name), 120), phone = app.normal_phone(p_phone), language = p_language where id = p_rider returning * into r;
  if not found then raise exception 'Customer not found'; end if;
  return r;
end $$;

-- Step 6b rule: new helpers are not open to anyone; only the functions above (running as their owner) use them.
revoke execute on function app.try_phone(text), app.login_of(uuid, text), app.account_phone(), app.company_phone(), app.login_key(text),
  app.sign_in_wait(text), app.sign_in_failed(text), app.log_sign_in(text, text, uuid, text, text), app.login_for(text) from public, anon, authenticated;
