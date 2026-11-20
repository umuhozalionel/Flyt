-- Phase 9a: admin email sign-in, authenticator app for platform admins, and the team list.
--
-- Admins sign in to Ops and the company portal with an email code (Supabase Auth). The admins row is matched by email
-- on first sign-in. Platform admins must also pass an authenticator-app code (Supabase MFA, TOTP): the database itself
-- refuses platform rights to a session that has not (aal2). Deactivating an admin removes their access at once.

alter table public.admins
  add column email text check (email is null or email ~* '^[^@\s]+@[^@\s]+\.[^@\s]+$'),
  add column active boolean not null default true,
  add column deactivated_at timestamptz,
  add column created_at timestamptz not null default now(),
  alter column phone drop not null;
alter table public.admins add constraint admins_email_or_phone check (email is not null or phone is not null);
create unique index admins_email_role_key on public.admins (lower(email), role) where email is not null;

-- The first platform admin, so a new cloud project can be run without SQL: Flyt's owner signs in with this email.
insert into public.admins (id, name, email, role) values ('admin-owner', 'Lionel Umuhoza', 'Muhozalionel@gmail.com', 'platform_admin')
on conflict (id) do nothing;

/** How strongly this session was signed in: aal2 after an authenticator-app code. */
create function app.aal() returns text language sql stable set search_path = '' as $$
  select coalesce(nullif(current_setting('request.jwt.claims', true), '')::jsonb ->> 'aal', 'aal1')
$$;

-- The role helpers count only active admins. Platform rights also need the authenticator-app step.
create or replace function app.is_platform() returns boolean language sql stable security definer set search_path = '' as $$
  select app.aal() = 'aal2' and exists (select 1 from public.admins where auth_user_id = auth.uid() and role = 'platform_admin' and active)
$$;

create or replace function app.admin_firm() returns text language sql stable security definer set search_path = '' as $$
  select firm_id from public.admins where auth_user_id = auth.uid() and role = 'firm_admin' and active
$$;

create or replace function app.admin_company() returns text language sql stable security definer set search_path = '' as $$
  select company_id from public.admins where auth_user_id = auth.uid() and role = 'company_admin' and active
$$;

create or replace function app.admin_id() returns text language sql stable security definer set search_path = '' as $$
  select id from public.admins where auth_user_id = auth.uid() and active
    and (role <> 'platform_admin' or app.aal() = 'aal2')
  order by case role when 'platform_admin' then 0 when 'firm_admin' then 1 else 2 end limit 1
$$;

/** The signed-in person's email, once Supabase Auth has confirmed it (an email code does that). */
create function app.my_email() returns text language sql stable security definer set search_path = '' as $$
  select lower(email) from auth.users where id = auth.uid() and email_confirmed_at is not null
$$;

/**
 * Link the signed-in person to their team rows (by confirmed email, or by phone for older rows) and return them.
 * Returns deactivated rows too, so the app can say "your access is off". needs_mfa tells the app to ask for the
 * authenticator-app code: platform admins need it before any platform right works.
 */
drop function public.claim_admin(text);
create function public.claim_admin(p_portal text) returns setof public.admins language plpgsql security definer set search_path = '' as $$
declare roles public.admin_role[] := case p_portal when 'ops' then array['platform_admin', 'firm_admin']::public.admin_role[] else array['company_admin']::public.admin_role[] end;
begin
  if auth.uid() is null then raise exception 'Sign in first' using errcode = '42501'; end if;
  update public.admins set auth_user_id = auth.uid()
  where auth_user_id is null and role = any (roles)
    and ((email is not null and lower(email) = app.my_email()) or (phone is not null and phone_key = app.my_phone_key()));
  if not exists (select 1 from public.admins where auth_user_id = auth.uid() and role = any (roles)) then
    raise exception 'This email has no access here. Ask a Flyt platform admin to add you.' using errcode = '42501';
  end if;
  if not exists (select 1 from public.admins where auth_user_id = auth.uid() and role = any (roles) and active) then
    raise exception 'Your access has been turned off. Ask a Flyt platform admin.' using errcode = '42501';
  end if;
  return query select * from public.admins where auth_user_id = auth.uid() and role = any (roles) and active;
end $$;

/** Ops roles of the signed-in person and whether the authenticator step is still needed. */
create function public.my_admin_status() returns jsonb language sql stable security definer set search_path = '' as $$
  select jsonb_build_object(
    'aal', app.aal(),
    'needsMfa', exists (select 1 from public.admins where auth_user_id = auth.uid() and role = 'platform_admin' and active) and app.aal() <> 'aal2',
    'active', exists (select 1 from public.admins where auth_user_id = auth.uid() and active)
  )
$$;

create function app.check_admin_scope(p_role public.admin_role, p_firm text, p_company text) returns void language plpgsql stable security definer set search_path = '' as $$
begin
  if p_role = 'firm_admin' and not exists (select 1 from public.firms where id = p_firm) then raise exception 'Pick the firm'; end if;
  if p_role = 'company_admin' and not exists (select 1 from public.companies where id = p_company) then raise exception 'Pick the company'; end if;
end $$;

/** Invite a team member by email. They sign in with a code sent to that email; nothing else is needed. */
create function public.invite_admin(p_name text, p_email text, p_role public.admin_role, p_firm text default null, p_company text default null)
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
  -- Already signed in to Flyt with this email before: link now.
  update public.admins set auth_user_id = (select id from auth.users where lower(email) = mail and email_confirmed_at is not null limit 1)
  where id = a.id and auth_user_id is null returning * into a;
  return a;
end $$;

/** Change a team member's name, role, firm or company. */
create function public.update_admin(p_admin text, p_name text, p_role public.admin_role, p_firm text default null, p_company text default null)
returns public.admins language plpgsql security definer set search_path = '' as $$
declare a public.admins;
begin
  perform app.require_platform();
  select * into a from public.admins where id = p_admin for update;
  if not found then raise exception 'Team member not found'; end if;
  if nullif(trim(p_name), '') is null then raise exception 'Enter the person''s name'; end if;
  perform app.check_admin_scope(p_role, p_firm, p_company);
  if a.role = 'platform_admin' and p_role <> 'platform_admin' then
    if a.auth_user_id = auth.uid() then raise exception 'You cannot change your own role'; end if;
    if (select count(*) from public.admins where role = 'platform_admin' and active) <= 1 then raise exception 'Keep at least one active platform admin'; end if;
  end if;
  if exists (select 1 from public.admins where id <> a.id and lower(email) = lower(a.email) and role = p_role) then raise exception 'This person already has this role'; end if;
  update public.admins set name = trim(p_name), role = p_role,
    firm_id = case when p_role = 'firm_admin' then p_firm end,
    company_id = case when p_role = 'company_admin' then p_company end
  where id = p_admin returning * into a;
  return a;
end $$;

/** Turn a team member's access off (at once, and signed out everywhere) or back on. */
create function public.set_admin_active(p_admin text, p_active boolean) returns public.admins language plpgsql security definer set search_path = '' as $$
declare a public.admins;
begin
  perform app.require_platform();
  select * into a from public.admins where id = p_admin for update;
  if not found then raise exception 'Team member not found'; end if;
  if not p_active then
    if a.auth_user_id = auth.uid() then raise exception 'You cannot turn off your own access'; end if;
    if a.role = 'platform_admin' and a.active and (select count(*) from public.admins where role = 'platform_admin' and active) <= 1 then
      raise exception 'Keep at least one active platform admin';
    end if;
  end if;
  update public.admins set active = p_active, deactivated_at = case when p_active then null else now() end where id = p_admin returning * into a;
  -- Signed out everywhere, unless the same person still has another active team role.
  if not p_active and a.auth_user_id is not null and not exists (select 1 from public.admins where auth_user_id = a.auth_user_id and active) then
    delete from auth.sessions where user_id = a.auth_user_id;
  end if;
  return a;
end $$;

-- Removing keeps at least one active platform admin.
create or replace function public.remove_admin(p_admin text) returns void language plpgsql security definer set search_path = '' as $$
declare a public.admins;
begin
  perform app.require_platform();
  select * into a from public.admins where id = p_admin for update;
  if not found then raise exception 'Team member not found'; end if;
  if a.auth_user_id = auth.uid() then raise exception 'You cannot remove yourself'; end if;
  if a.role = 'platform_admin' and a.active and (select count(*) from public.admins where role = 'platform_admin' and active) <= 1 then raise exception 'Keep at least one active platform admin'; end if;
  delete from public.admins where id = p_admin;
end $$;

-- add_admin (by phone) stays for older callers; it now also takes an email.
drop function public.add_admin(text, text, public.admin_role, text, text);
create function public.add_admin(p_name text, p_phone text, p_role public.admin_role, p_firm text default null, p_company text default null, p_email text default null)
returns public.admins language plpgsql security definer set search_path = '' as $$
declare a public.admins;
begin
  if nullif(trim(coalesce(p_email, '')), '') is not null then
    a := public.invite_admin(p_name, p_email, p_role, p_firm, p_company);
    if nullif(trim(coalesce(p_phone, '')), '') is not null then update public.admins set phone = app.normal_phone(p_phone) where id = a.id returning * into a; end if;
    return a;
  end if;
  perform app.require_platform();
  if nullif(trim(p_name), '') is null then raise exception 'Enter the person''s name'; end if;
  if exists (select 1 from public.admins where phone_key = app.phone_key(app.normal_phone(p_phone)) and role = p_role) then raise exception 'This person already has this role'; end if;
  perform app.check_admin_scope(p_role, p_firm, p_company);
  insert into public.admins (id, name, phone, role, firm_id, company_id)
  values (app.new_id('admin'), trim(p_name), app.normal_phone(p_phone), p_role, case when p_role = 'firm_admin' then p_firm end, case when p_role = 'company_admin' then p_company end)
  returning * into a;
  return a;
end $$;

revoke execute on function app.aal(), app.my_email(), app.check_admin_scope(public.admin_role, text, text) from public, anon, authenticated;
grant execute on function app.aal() to authenticated;
