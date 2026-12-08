-- Step 17: Ops > Accounts. Every login in one list for platform admins: a temporary password (shown once), a reset
-- code by email, access on or off, sign out everywhere. Each needs a reason and is in the audit log. Passwords are
-- never readable: Postgres keeps only the bcrypt hash in auth.users, as Supabase Auth does.

-- ── What Ops controls on each customer, driver and team row (same values on every row of one login) ──
alter table public.riders
  add column access_off_at timestamptz, add column access_off_reason text check (char_length(access_off_reason) <= 300),
  add column must_change_password boolean not null default false, add column temp_password_until timestamptz;
alter table public.drivers
  add column access_off_at timestamptz, add column access_off_reason text check (char_length(access_off_reason) <= 300),
  add column must_change_password boolean not null default false, add column temp_password_until timestamptz;
alter table public.admins
  add column access_off_at timestamptz, add column access_off_reason text check (char_length(access_off_reason) <= 300),
  add column must_change_password boolean not null default false, add column temp_password_until timestamptz;

-- The audit log follows these columns too.
drop trigger audit on public.riders;
create trigger audit after insert or update or delete on public.riders for each row
  execute function app.audit('id', 'name,phone,phone_verified,email,language,company_id,archived_at,suspended_at,access_off_at,access_off_reason,must_change_password,temp_password_until');
drop trigger audit on public.drivers;
create trigger audit after insert or update or delete on public.drivers for each row
  execute function app.audit('id', 'name,phone,phone_verified,firm_id,approval,suspend_after_trip,zone,car_id,tip_momo_number,email,archived_at,access_off_at,access_off_reason,must_change_password,temp_password_until');
drop trigger audit on public.admins;
create trigger audit after insert or update or delete on public.admins for each row
  execute function app.audit('id', 'name,phone,phone_verified,email,role,firm_id,company_id,active,archived_at,access_off_at,access_off_reason,must_change_password,temp_password_until');

/** False when this login's access is off, or it still has to change a temporary password. */
create function app.login_on(p_user uuid) returns boolean language sql stable security definer set search_path = '' as $$
  select not exists (
    select 1 from (
      select access_off_at, must_change_password from public.riders where auth_user_id = p_user
      union all select access_off_at, must_change_password from public.drivers where auth_user_id = p_user
      union all select access_off_at, must_change_password from public.admins where auth_user_id = p_user
    ) r where r.access_off_at is not null or r.must_change_password)
$$;
revoke execute on function app.login_on(uuid) from public, anon, authenticated;

-- Every role helper now also needs the login to be on: switching access off works at once, on every device.
create or replace function app.rider_id() returns text language sql stable security definer set search_path = '' as $$
  select id from public.riders where auth_user_id = auth.uid() and app.session_live() and app.login_on(auth.uid())
$$;
create or replace function app.driver_id() returns text language sql stable security definer set search_path = '' as $$
  select id from public.drivers where auth_user_id = auth.uid() and app.session_live() and app.login_on(auth.uid())
$$;
create or replace function app.is_platform() returns boolean language sql stable security definer set search_path = '' as $$
  select app.aal() = 'aal2' and app.session_live() and app.login_on(auth.uid())
    and exists (select 1 from public.admins where auth_user_id = auth.uid() and role = 'platform_admin' and active)
$$;
create or replace function app.admin_firm() returns text language sql stable security definer set search_path = '' as $$
  select firm_id from public.admins where auth_user_id = auth.uid() and role = 'firm_admin' and active and app.session_live() and app.login_on(auth.uid())
$$;
create or replace function app.admin_company() returns text language sql stable security definer set search_path = '' as $$
  select company_id from public.admins where auth_user_id = auth.uid() and role = 'company_admin' and active and app.session_live() and app.login_on(auth.uid())
$$;
create or replace function app.admin_id() returns text language sql stable security definer set search_path = '' as $$
  select id from public.admins where auth_user_id = auth.uid() and active and app.session_live() and app.login_on(auth.uid())
    and (role <> 'platform_admin' or app.aal() = 'aal2')
  order by case role when 'platform_admin' then 0 when 'firm_admin' then 1 else 2 end limit 1
$$;

/** The login of a customer, driver or team row: its linked auth user, or one with the row's email. */
create function app.account_user(p_kind text, p_id text) returns uuid language plpgsql stable security definer set search_path = '' as $$
declare
  linked uuid;
  mail text;
begin
  case p_kind
    when 'customer' then select auth_user_id, email into linked, mail from public.riders where id = p_id;
    when 'driver' then select auth_user_id, email into linked, mail from public.drivers where id = p_id;
    when 'staff' then select auth_user_id, email into linked, mail from public.admins where id = p_id;
    else raise exception 'Unknown account';
  end case;
  if not found then raise exception 'Account not found'; end if;
  return coalesce(linked, (select id from auth.users where lower(email) = lower(mail) and deleted_at is null limit 1));
end $$;
revoke execute on function app.account_user(text, text) from public, anon, authenticated;

/** Set the Ops controls on the row and on every other row of the same login. */
create function app.set_account_rows(p_kind text, p_id text, p_user uuid, p_values jsonb) returns void language plpgsql security definer set search_path = '' as $$
begin
  update public.riders set
    access_off_at = case when p_values ? 'off' then (p_values->>'off')::timestamptz else access_off_at end,
    access_off_reason = case when p_values ? 'off' then p_values->>'reason' else access_off_reason end,
    must_change_password = coalesce((p_values->>'must')::boolean, must_change_password),
    temp_password_until = case when p_values ? 'until' then (p_values->>'until')::timestamptz else temp_password_until end
  where (p_kind = 'customer' and id = p_id) or (p_user is not null and auth_user_id = p_user);
  update public.drivers set
    access_off_at = case when p_values ? 'off' then (p_values->>'off')::timestamptz else access_off_at end,
    access_off_reason = case when p_values ? 'off' then p_values->>'reason' else access_off_reason end,
    must_change_password = coalesce((p_values->>'must')::boolean, must_change_password),
    temp_password_until = case when p_values ? 'until' then (p_values->>'until')::timestamptz else temp_password_until end
  where (p_kind = 'driver' and id = p_id) or (p_user is not null and auth_user_id = p_user);
  update public.admins set
    access_off_at = case when p_values ? 'off' then (p_values->>'off')::timestamptz else access_off_at end,
    access_off_reason = case when p_values ? 'off' then p_values->>'reason' else access_off_reason end,
    must_change_password = coalesce((p_values->>'must')::boolean, must_change_password),
    temp_password_until = case when p_values ? 'until' then (p_values->>'until')::timestamptz else temp_password_until end
  where (p_kind = 'staff' and id = p_id) or (p_user is not null and auth_user_id = p_user);
end $$;
revoke execute on function app.set_account_rows(text, text, uuid, jsonb) from public, anon, authenticated;

/** An audit row for an action that changes no column (sign out everywhere, reset code sent). */
create function app.audit_action(p_kind text, p_id text, p_action text) returns void language plpgsql security definer set search_path = '' as $$
declare who record;
begin
  select * into who from app.actor();
  insert into public.audit_log (actor_auth_id, actor_name, actor_role, action, entity, entity_id, changes)
  values (who.auth_id, who.name, who.role, 'changed', case p_kind when 'customer' then 'riders' when 'driver' then 'drivers' else 'admins' end, p_id,
    jsonb_build_object('_action', p_action, '_reason', app.current_reason()));
end $$;
revoke execute on function app.audit_action(text, text, text) from public, anon, authenticated;

/** Platform admins only, never on their own login (use Account for your own password). */
create function app.account_target(p_kind text, p_id text, p_reason text) returns uuid language plpgsql security definer set search_path = '' as $$
declare u uuid;
begin
  perform app.require_platform();
  perform app.need_reason(p_reason);
  u := app.account_user(p_kind, p_id);
  if u is not null and u = auth.uid() then raise exception 'You can''t do this to your own login'; end if;
  return u;
end $$;
revoke execute on function app.account_target(text, text, text) from public, anon, authenticated;

-- ── The list ──
/** Platform admins: every customer, driver and team member, with their login state. Never a password. */
create function public.ops_accounts() returns jsonb language plpgsql stable security definer set search_path = '' as $$
begin
  perform app.require_platform();
  return coalesce((select jsonb_agg(row_to_json(a)::jsonb order by a.kind, a.name) from (
    select 'customer' as kind, r.id, r.name, coalesce(u.email, r.email) as email, r.phone, null as detail,
      u.id is not null as "hasLogin", u.last_sign_in_at as "lastSignInAt", r.access_off_at as "accessOffAt", r.access_off_reason as "accessOffReason",
      r.must_change_password as "mustChangePassword", r.temp_password_until as "tempPasswordUntil", r.archived_at as "archivedAt"
    from public.riders r left join auth.users u on u.id = coalesce(r.auth_user_id, (select x.id from auth.users x where lower(x.email) = lower(r.email) and x.deleted_at is null limit 1))
    union all
    select 'driver', d.id, d.name, coalesce(u.email, d.email), d.phone, f.name,
      u.id is not null, u.last_sign_in_at, d.access_off_at, d.access_off_reason, d.must_change_password, d.temp_password_until, d.archived_at
    from public.drivers d left join public.firms f on f.id = d.firm_id
      left join auth.users u on u.id = coalesce(d.auth_user_id, (select x.id from auth.users x where lower(x.email) = lower(d.email) and x.deleted_at is null limit 1))
    union all
    select 'staff', m.id, m.name, coalesce(u.email, m.email), m.phone, m.role::text,
      u.id is not null, u.last_sign_in_at, m.access_off_at, m.access_off_reason, m.must_change_password, m.temp_password_until, m.archived_at
    from public.admins m left join auth.users u on u.id = coalesce(m.auth_user_id, (select x.id from auth.users x where lower(x.email) = lower(m.email) and x.deleted_at is null limit 1))
  ) a), '[]');
end $$;

-- ── Actions ──
/** Access off: the login is blocked at once (every role check, sign-in and session refresh); every session ends. */
create function public.set_account_access(p_kind text, p_id text, p_on boolean, p_reason text) returns void language plpgsql security definer set search_path = '' as $$
declare u uuid := app.account_target(p_kind, p_id, p_reason);
begin
  if p_on then
    perform app.set_account_rows(p_kind, p_id, u, jsonb_build_object('off', null, 'reason', null));
    if u is not null then update auth.users set banned_until = null where id = u; end if;
  else
    perform app.set_account_rows(p_kind, p_id, u, jsonb_build_object('off', now(), 'reason', app.current_reason()));
    if u is not null then
      update auth.users set banned_until = 'infinity' where id = u;
      delete from auth.sessions where user_id = u;
    end if;
  end if;
end $$;

/**
 * A temporary password: 12 random characters, returned once and never stored as text. It must be changed at the next
 * sign-in and stops working after 24 hours. Every session of the login ends.
 */
create function public.give_temp_password(p_kind text, p_id text, p_reason text) returns text language plpgsql security definer set search_path = '' as $$
declare
  u uuid := app.account_target(p_kind, p_id, p_reason);
  letters constant text := 'ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnpqrstuvwxyz23456789';
  bytes bytea := extensions.gen_random_bytes(12);
  pw text := '';
  i integer;
begin
  if u is null then raise exception 'This person has no login yet. Send a reset code instead: it makes their login'; end if;
  for i in 0..11 loop pw := pw || substr(letters, 1 + (get_byte(bytes, i) % char_length(letters)), 1); end loop;
  update auth.users set encrypted_password = extensions.crypt(pw, extensions.gen_salt('bf')), updated_at = now() where id = u;
  delete from auth.sessions where user_id = u;
  perform app.set_account_rows(p_kind, p_id, u, jsonb_build_object('must', true, 'until', now() + interval '24 hours'));
  return pw;
end $$;

/** Sign out everywhere: every session of the login ends (their apps ask them to sign in again). */
create function public.sign_out_everywhere(p_kind text, p_id text, p_reason text) returns void language plpgsql security definer set search_path = '' as $$
declare u uuid := app.account_target(p_kind, p_id, p_reason);
begin
  if u is null then raise exception 'This person has no login yet'; end if;
  delete from auth.sessions where user_id = u;
  perform app.audit_action(p_kind, p_id, 'signed_out_everywhere');
end $$;

/** Reset code: noted in the audit log; returns where the account-code function sends it (the login's email). */
create function public.note_reset_code(p_kind text, p_id text, p_reason text) returns text language plpgsql security definer set search_path = '' as $$
declare
  u uuid := app.account_target(p_kind, p_id, p_reason);
  mail text;
begin
  mail := coalesce((select email from auth.users where id = u),
    case p_kind when 'customer' then (select email from public.riders where id = p_id) when 'driver' then (select email from public.drivers where id = p_id) else (select email from public.admins where id = p_id) end);
  if mail is null then raise exception 'This person has no email to send a code to'; end if;
  perform app.audit_action(p_kind, p_id, 'reset_code_sent');
  return lower(mail);
end $$;

/** The signed-in person: must they change their password first? (Readable while every role check still says no.) */
create function public.my_login_state() returns jsonb language sql stable security definer set search_path = '' as $$
  select jsonb_build_object('mustChangePassword', exists (
    select 1 from (
      select must_change_password from public.riders where auth_user_id = auth.uid()
      union all select must_change_password from public.drivers where auth_user_id = auth.uid()
      union all select must_change_password from public.admins where auth_user_id = auth.uid()
    ) r where r.must_change_password))
$$;

/** After the person set their own new password: the temporary password rule ends. */
create function public.password_changed() returns void language plpgsql security definer set search_path = '' as $$
begin
  if auth.uid() is null then raise exception 'Sign in first' using errcode = '42501'; end if;
  perform app.set_account_rows('', '', auth.uid(), jsonb_build_object('must', false, 'until', null));
end $$;

revoke execute on function public.ops_accounts(), public.set_account_access(text, text, boolean, text), public.give_temp_password(text, text, text),
  public.sign_out_everywhere(text, text, text), public.note_reset_code(text, text, text), public.my_login_state(), public.password_changed() from public, anon;
grant execute on function public.ops_accounts(), public.set_account_access(text, text, boolean, text), public.give_temp_password(text, text, text),
  public.sign_out_everywhere(text, text, text), public.note_reset_code(text, text, text), public.my_login_state(), public.password_changed() to authenticated;

-- ── Sign-in: access off and expired temporary passwords are refused with their own words ──
create or replace function public.sign_in_check(p_login text, p_password text, p_portal text, p_agent text default null, p_device text default null) returns text
language plpgsql volatile security definer set search_path = '' as $$
declare
  k text := app.login_key(p_login);
  wait integer;
  who uuid;
  u record;
  ok boolean := false;
  off boolean;
  expired boolean;
begin
  if k = '' or coalesce(p_password, '') = '' then return null; end if;
  wait := app.device_wait(k, p_device);
  if wait > 0 then
    raise exception 'Too many tries. Wait % minutes and try again', wait using errcode = 'P0429';
  end if;
  who := app.login_for(k);
  select id, lower(email) as email, encrypted_password, banned_until into u from auth.users where id = who;
  if u.id is not null and u.encrypted_password is not null and u.encrypted_password <> '' then
    ok := u.encrypted_password = extensions.crypt(p_password, u.encrypted_password);
  else
    -- Same work for an unknown login, so the time taken doesn't tell whether it exists.
    perform extensions.crypt(p_password, '$2a$10$abcdefghijklmnopqrstuu');
  end if;
  if ok then
    perform app.device_ok(k, p_device);
    select bool_or(r.access_off_at is not null), bool_or(r.must_change_password and r.temp_password_until < now()) into off, expired from (
      select access_off_at, must_change_password, temp_password_until from public.riders where auth_user_id = u.id
      union all select access_off_at, must_change_password, temp_password_until from public.drivers where auth_user_id = u.id
      union all select access_off_at, must_change_password, temp_password_until from public.admins where auth_user_id = u.id
    ) r;
    if coalesce(off, false) then raise exception 'This account is switched off. Contact Flyt support' using errcode = 'P0403'; end if;
    if u.banned_until is not null and u.banned_until > now() then return null; end if;
    if coalesce(expired, false) then raise exception 'This temporary password has expired. Ask Flyt for a new one, or use "First time or forgot password"' using errcode = 'P0403'; end if;
    return u.email;
  end if;
  perform app.log_sign_in('failed_sign_in', k, u.id, p_portal, p_agent);
  if app.device_failed(k, p_device) then
    perform app.log_sign_in('sign_in_locked', k, u.id, p_portal, p_agent);
  end if;
  return null;
end $$;

-- A reset code is not sent to, or accepted for, a login whose access is off.
create or replace function public.login_email_for(p_login text, p_device text default null) returns text language plpgsql stable security definer set search_path = '' as $$
declare
  k text := app.login_key(p_login);
  mail text;
  who uuid;
begin
  if app.device_wait(k, p_device) > 0 then return null; end if;
  who := app.login_for(k);
  if who is not null and exists (
    select 1 from public.riders where auth_user_id = who and access_off_at is not null
    union all select 1 from public.drivers where auth_user_id = who and access_off_at is not null
    union all select 1 from public.admins where auth_user_id = who and access_off_at is not null) then return null; end if;
  if position('@' in k) > 0 then return k; end if;
  if app.try_phone(k) is null then return null; end if;
  mail := (select lower(email) from auth.users where id = who);
  if mail is null then
    select lower(email) into mail from (
      select email from public.riders where phone_key = app.phone_key(k) and email is not null
      union all select email from public.drivers where phone_key = app.phone_key(k) and email is not null
      union all select email from public.admins where phone_key = app.phone_key(k) and email is not null
    ) r limit 1;
  end if;
  return mail;
end $$;

-- ── Firm admins: their own drivers' sign-in history, read only ──
create policy "sign-in history: a firm admin's own drivers" on public.sign_in_history for select to authenticated
  using (app.admin_firm() is not null and auth_user_id in (select auth_user_id from public.drivers where firm_id = app.admin_firm() and auth_user_id is not null));
