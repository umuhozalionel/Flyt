-- Step 18: failed sign-ins lock a login on ONE device only, so nobody can keep someone else out by typing wrong
-- passwords for their phone or email. Failures are still logged in the sign-in history as before.
--
-- 1. Device lock: 5 wrong tries in 15 minutes from one device (the browser's random id, lib/device-id.ts) make that
--    device wait 15 minutes for that login. Other devices are not affected.
-- 2. Guard against someone changing device ids to keep guessing: 20 wrong tries in 15 minutes for one login, from any
--    devices, make NEW devices wait 15 minutes for that login. A device that has signed in to it before (a known
--    device) is never held up by this, so the real person can still sign in on their own phone.

-- Old locks were per login only: they no longer apply.
delete from app.sign_in_locks;

create table app.known_devices (
  login text not null,
  device text not null,
  last_ok timestamptz not null default now(),
  primary key (login, device)
);
revoke all on app.known_devices from public, anon, authenticated;

/** The device id as sent by the app: letters, digits and dashes, at most 64; "unknown" when missing. */
create function app.clean_device(p_device text) returns text language sql immutable set search_path = '' as $$
  select coalesce(nullif(left(regexp_replace(coalesce(p_device, ''), '[^A-Za-z0-9-]', '', 'g'), 64), ''), 'unknown')
$$;

/** Count one failed try on a lock slot: p_limit tries within 15 minutes lock the slot for 15 minutes. */
create function app.count_failure(p_slot text, p_limit integer) returns boolean language plpgsql security definer set search_path = '' as $$
declare l app.sign_in_locks;
begin
  insert into app.sign_in_locks (login, failures, first_at) values (p_slot, 1, now())
  on conflict (login) do update set
    failures = case when app.sign_in_locks.first_at < now() - interval '15 minutes' or app.sign_in_locks.locked_until <= now() then 1 else app.sign_in_locks.failures + 1 end,
    first_at = case when app.sign_in_locks.first_at < now() - interval '15 minutes' or app.sign_in_locks.locked_until <= now() then now() else app.sign_in_locks.first_at end,
    locked_until = case when app.sign_in_locks.locked_until <= now() then null else app.sign_in_locks.locked_until end
  returning * into l;
  if l.failures >= p_limit then
    update app.sign_in_locks set locked_until = now() + interval '15 minutes', failures = 0, first_at = now() where login = p_slot;
    return true;
  end if;
  return false;
end $$;

/** Minutes this device must still wait for this login, or 0 (its own lock, or the guard when it is a new device). */
create function app.device_wait(p_key text, p_device text) returns integer language sql stable security definer set search_path = '' as $$
  select greatest(
    app.sign_in_wait(p_key || '|' || app.clean_device(p_device)),
    case when exists (select 1 from app.known_devices where login = p_key and device = app.clean_device(p_device)) then 0
         else app.sign_in_wait(p_key || '|new-devices') end)
$$;

/** One wrong try from this device. True when it locked this device. */
create function app.device_failed(p_key text, p_device text) returns boolean language plpgsql security definer set search_path = '' as $$
declare locked boolean;
begin
  locked := app.count_failure(p_key || '|' || app.clean_device(p_device), 5);
  perform app.count_failure(p_key || '|new-devices', 20);
  return locked;
end $$;

/** A right password or code: this device's count is cleared and the device becomes known for this login. */
create function app.device_ok(p_key text, p_device text) returns void language plpgsql security definer set search_path = '' as $$
begin
  delete from app.sign_in_locks where login = p_key || '|' || app.clean_device(p_device);
  insert into app.known_devices (login, device) values (p_key, app.clean_device(p_device))
  on conflict (login, device) do update set last_ok = now();
end $$;

revoke execute on function app.clean_device(text), app.count_failure(text, integer), app.device_wait(text, text),
  app.device_failed(text, text), app.device_ok(text, text) from public, anon, authenticated;

-- ── Sign-in check, now per device ──
drop function public.sign_in_check(text, text, text, text);
create function public.sign_in_check(p_login text, p_password text, p_portal text, p_agent text default null, p_device text default null) returns text
language plpgsql volatile security definer set search_path = '' as $$
declare
  k text := app.login_key(p_login);
  wait integer;
  who uuid;
  u record;
  ok boolean := false;
begin
  if k = '' or coalesce(p_password, '') = '' then return null; end if;
  wait := app.device_wait(k, p_device);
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
    perform app.device_ok(k, p_device);
    return u.email;
  end if;
  perform app.log_sign_in('failed_sign_in', k, u.id, p_portal, p_agent);
  if app.device_failed(k, p_device) then
    perform app.log_sign_in('sign_in_locked', k, u.id, p_portal, p_agent);
  end if;
  return null;
end $$;
revoke execute on function public.sign_in_check(text, text, text, text, text) from public;
grant execute on function public.sign_in_check(text, text, text, text, text) to anon, authenticated;

-- ── Codes ("First time or forgot password?"), per device too ──
drop function public.login_email_for(text);
create function public.login_email_for(p_login text, p_device text default null) returns text language plpgsql stable security definer set search_path = '' as $$
declare
  k text := app.login_key(p_login);
  mail text;
begin
  if app.device_wait(k, p_device) > 0 then return null; end if;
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

drop function public.note_code_attempt(text, text, text, text);
create function public.note_code_attempt(p_login text, p_event text, p_portal text, p_agent text default null, p_device text default null) returns integer
language plpgsql security definer set search_path = '' as $$
declare k text := app.login_key(p_login);
begin
  if p_event not in ('reset_requested', 'failed_sign_in', 'password_reset') then raise exception 'Unknown event'; end if;
  if p_event = 'password_reset' then
    perform app.device_ok(k, p_device);
  else
    perform app.log_sign_in(p_event, k, app.login_for(k), p_portal, p_agent);
    if p_event = 'failed_sign_in' and app.device_failed(k, p_device) then perform app.log_sign_in('sign_in_locked', k, app.login_for(k), p_portal, p_agent); end if;
  end if;
  return app.device_wait(k, p_device);
end $$;
revoke execute on function public.login_email_for(text, text), public.note_code_attempt(text, text, text, text, text) from public, anon, authenticated;
grant execute on function public.login_email_for(text, text), public.note_code_attempt(text, text, text, text, text) to service_role;

-- Known devices are kept 180 days after their last sign-in.
create function app.forget_old_devices() returns void language sql security definer set search_path = '' as $$
  delete from app.known_devices where last_ok < now() - interval '180 days';
$$;
revoke execute on function app.forget_old_devices() from public, anon, authenticated;
select cron.schedule('flyt-forget-old-devices', '17 3 * * *', 'select app.forget_old_devices()');
