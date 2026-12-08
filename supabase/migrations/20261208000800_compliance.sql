-- Step 20 (2026-12-08): Ops > Settings > Compliance. One row per regulatory question to RURA, RRA and NCSA, with its
-- status, date asked, the authority's reference, a note and the authority's letter. Features that need an answer stay
-- off until their question is Approved; switching one on is a platform admin's choice, confirmed and audited.
-- The same rows and rules as lib/compliance.ts.

create type public.compliance_status as enum ('not_asked', 'asked', 'answer_received', 'approved', 'refused');

create table public.compliance_items (
  id text primary key,
  authority text not null check (authority in ('RURA', 'RRA', 'NCSA')),
  question text not null,
  status public.compliance_status not null default 'not_asked',
  asked_on date,
  reference text check (char_length(reference) <= 120),
  note text check (char_length(note) <= 2000),
  letter_path text,
  letter_name text,
  sort integer not null,
  updated_at timestamptz not null default now(),
  constraint compliance_asked_date check (status = 'not_asked' or asked_on is not null)
);

insert into public.compliance_items (id, authority, question, sort) values
  ('rura-tariff', 'RURA', 'Which taxi tariff applies to rides booked in the app, and to distance measured by the app?', 1),
  ('rura-platform-licence', 'RURA', 'Does Flyt Ltd need a licence to run an online ride platform, and which one?', 2),
  ('rura-sole-drivers', 'RURA', 'Can sole drivers (own or permitted car) work under Flyt Ltd, given the fleet rule of 5 vehicles up to 5 years old or 15 up to 10 years?', 3),
  ('rura-meter', 'RURA', 'Does an app-based fare meter need an ICFM licence?', 4),
  ('rura-rented-cars', 'RURA', 'May rented cars carry paying passengers (youth driver programme with rental firms)?', 5),
  ('rura-bus-licences', 'RURA', 'Which licences are needed for minibus, bus and school-bus services?', 6),
  ('rura-platform-registration', 'RURA', 'Can RURA issue a registration certificate for an online platform (RRA asks for it for VAT)?', 7),
  ('rra-transport-vat', 'RRA', 'Is passenger transport by taxi VAT exempt, or charged at 18%?', 8),
  ('rra-platform-fee-vat', 'RRA', 'Is VAT due on the platform fee under the April 2026 online services order, and from when?', 9),
  ('rra-ebm-issuer', 'RRA', 'Who issues the EBM receipt: for a firm driver, a sole driver, and a ride a company pays for?', 10),
  ('rra-company-coupon', 'RRA', 'Is a company coupon a discount or a part payment for VAT and the EBM receipt?', 11),
  ('ncsa-controller', 'NCSA', 'Does Flyt Ltd need to register as a data controller, and how?', 12),
  ('ncsa-data-abroad', 'NCSA', 'May personal data be stored outside Rwanda (Supabase, Brevo, Netlify)?', 13),
  ('ncsa-children', 'NCSA', 'What rules apply to children''s data (school runs)?', 14);

create table public.feature_switches (
  feature text primary key,
  item_id text not null references public.compliance_items (id),
  enabled boolean not null default false,
  changed_at timestamptz not null default now()
);

insert into public.feature_switches (feature, item_id) values
  ('liveMeter', 'rura-meter'),
  ('privateOwnerCars', 'rura-sole-drivers'),
  ('publicSharedRides', 'rura-platform-licence'),
  ('receiptVat', 'rra-transport-vat'),
  ('youthRental', 'rura-rented-cars'),
  ('schoolServices', 'rura-bus-licences');

alter table public.compliance_items enable row level security;
alter table public.feature_switches enable row level security;
revoke all on public.compliance_items, public.feature_switches from public, anon, authenticated;
grant select on public.compliance_items, public.feature_switches to authenticated;
create policy "compliance: platform admins" on public.compliance_items for select to authenticated using (app.is_platform());
create policy "feature switches: platform admins" on public.feature_switches for select to authenticated using (app.is_platform());

create trigger audit after insert or update or delete on public.compliance_items for each row
  execute function app.audit('id', 'status,asked_on,reference,note,letter_path,letter_name');
create trigger audit after insert or update or delete on public.feature_switches for each row
  execute function app.audit('feature', 'enabled');

/** A regulated feature is on: switched on AND its question Approved. */
create function app.feature_on(p_feature text) returns boolean language sql stable security definer set search_path = '' as $$
  select coalesce((select f.enabled and i.status = 'approved' from public.feature_switches f join public.compliance_items i on i.id = f.item_id where f.feature = p_feature), false)
$$;
revoke execute on function app.feature_on(text) from public, anon, authenticated;

/** What is on now, for every app (sign-up pages too, so signed out as well). Only true/false, nothing else. */
create function public.feature_switches() returns jsonb language sql stable security definer set search_path = '' as $$
  select coalesce(jsonb_object_agg(f.feature, f.enabled and i.status = 'approved'), '{}'::jsonb)
  from public.feature_switches f join public.compliance_items i on i.id = f.item_id
$$;
revoke execute on function public.feature_switches() from public;
grant execute on function public.feature_switches() to anon, authenticated;

-- Public shared rides now follow their compliance switch (Step 10 kept them behind a code flag).
create or replace function app.public_rides_on() returns boolean language sql stable security definer set search_path = '' as $$
  select app.feature_on('publicSharedRides')
$$;

/** A question's status, date asked, reference and note. Leaving "Approved" switches off every feature waiting on it. */
create function public.update_compliance_item(p_id text, p_status public.compliance_status, p_asked_on date, p_reference text, p_note text)
returns public.compliance_items language plpgsql security definer set search_path = '' as $$
declare c public.compliance_items;
begin
  perform app.require_platform();
  if p_status <> 'not_asked' and p_asked_on is null then raise exception 'Give the date the question was asked'; end if;
  if char_length(coalesce(p_reference, '')) > 120 then raise exception 'The reference is up to 120 characters'; end if;
  if char_length(coalesce(p_note, '')) > 2000 then raise exception 'The note is up to 2,000 characters'; end if;
  update public.compliance_items set status = p_status, asked_on = p_asked_on, reference = nullif(trim(p_reference), ''),
    note = nullif(trim(p_note), ''), updated_at = now()
  where id = p_id returning * into c;
  if not found then raise exception 'Question not found'; end if;
  if p_status <> 'approved' then
    update public.feature_switches set enabled = false, changed_at = now() where item_id = p_id and enabled;
  end if;
  return c;
end $$;

/** Links an uploaded letter (already in the private compliance bucket, under the question's folder) to its question. */
create function public.set_compliance_letter(p_id text, p_path text, p_name text) returns public.compliance_items
language plpgsql security definer set search_path = '' as $$
declare c public.compliance_items;
begin
  perform app.require_platform();
  if split_part(coalesce(p_path, ''), '/', 1) <> p_id then raise exception 'The letter must be in the question''s folder'; end if;
  update public.compliance_items set letter_path = p_path, letter_name = left(trim(p_name), 200), updated_at = now()
  where id = p_id returning * into c;
  if not found then raise exception 'Question not found'; end if;
  return c;
end $$;

/** Switches a regulated feature on or off. On only while its question is Approved. */
create function public.set_feature_switch(p_feature text, p_on boolean) returns setof public.feature_switches
language plpgsql security definer set search_path = '' as $$
begin
  perform app.require_platform();
  if not exists (select 1 from public.feature_switches where feature = p_feature) then raise exception 'Unknown feature'; end if;
  if p_on and not exists (select 1 from public.feature_switches f join public.compliance_items i on i.id = f.item_id where f.feature = p_feature and i.status = 'approved') then
    raise exception 'This feature stays off until its compliance question is Approved';
  end if;
  update public.feature_switches set enabled = p_on, changed_at = now() where feature = p_feature and enabled is distinct from p_on;
  return query select * from public.feature_switches order by feature;
end $$;

revoke execute on function public.update_compliance_item(text, public.compliance_status, date, text, text) from public, anon;
revoke execute on function public.set_compliance_letter(text, text, text) from public, anon;
revoke execute on function public.set_feature_switch(text, boolean) from public, anon;
grant execute on function public.update_compliance_item(text, public.compliance_status, date, text, text) to authenticated;
grant execute on function public.set_compliance_letter(text, text, text) to authenticated;
grant execute on function public.set_feature_switch(text, boolean) to authenticated;

-- Letters: a private bucket only platform admins can read and write. Path: <question id>/<time>.<ext>.
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('compliance', 'compliance', false, 5242880, array['image/jpeg', 'image/png', 'image/webp', 'application/pdf'])
on conflict (id) do update set public = false, file_size_limit = excluded.file_size_limit, allowed_mime_types = excluded.allowed_mime_types;
create policy "compliance letters: platform admins read" on storage.objects for select to authenticated
  using (bucket_id = 'compliance' and app.is_platform());
create policy "compliance letters: platform admins upload" on storage.objects for insert to authenticated
  with check (bucket_id = 'compliance' and app.is_platform());

alter publication supabase_realtime add table public.compliance_items, public.feature_switches;
