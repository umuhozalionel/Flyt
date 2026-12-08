-- Search fix: Rwanda's named places from OpenStreetMap in our own database, so search answers at once without
-- depending on Photon. Loaded by `npm run places:import` (scripts/osm-places.mjs) from the free Geofabrik Rwanda
-- extract; places a customer picked from Photon or Nominatim are kept here too. Read and written by the geo function
-- (service role) only. Data © OpenStreetMap contributors (ODbL), shown under the search results.

create extension if not exists pg_trgm with schema extensions;
create extension if not exists unaccent with schema extensions;

/** The text as compared: no accents, lower case, letters and digits only, single spaces. */
create or replace function app.place_key(p_text text) returns text
language sql immutable parallel safe set search_path = '' as $$
  select btrim(regexp_replace(lower(extensions.unaccent('extensions.unaccent'::regdictionary, coalesce(p_text, ''))), '[^a-z0-9]+', ' ', 'g'))
$$;
revoke execute on function app.place_key(text) from public, anon, authenticated;

create table public.osm_places (
  -- n123 / w123 / r123 for OpenStreetMap nodes, ways and relations; p:<...> for a place picked from Photon or Nominatim.
  id text primary key check (char_length(id) between 2 and 120),
  name text not null check (char_length(name) between 1 and 120),
  name_key text not null default '',
  kind text not null check (char_length(kind) between 1 and 30),
  area text check (char_length(area) <= 80),
  district text check (char_length(district) <= 80),
  lat double precision not null check (lat between -2.85 and -1.04),
  lng double precision not null check (lng between 28.85 and 30.9),
  rank smallint not null default 1 check (rank between 0 and 20),
  source text not null default 'osm' check (source in ('osm', 'photon', 'nominatim')),
  picks integer not null default 0 check (picks >= 0),
  updated_at timestamptz not null default now()
);
alter table public.osm_places enable row level security;
revoke all on public.osm_places from public, anon, authenticated;
create index osm_places_name_trgm on public.osm_places using gin (name_key extensions.gin_trgm_ops);

create or replace function app.osm_place_key() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  new.name_key := app.place_key(new.name);
  return new;
end $$;
revoke execute on function app.osm_place_key() from public, anon, authenticated;
create trigger osm_places_key before insert or update of name on public.osm_places for each row execute function app.osm_place_key();

/**
 * Places whose name matches, best first: names starting with the text, then names holding it, then close spellings
 * (typos), then by importance and how often customers picked them. One row per name and district.
 */
create or replace function public.search_osm_places(p_query text, p_limit integer default 6) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  q text := app.place_key(p_query);
  n integer := least(greatest(coalesce(p_limit, 6), 1), 20);
begin
  if char_length(q) < 2 then return '[]'::jsonb; end if;
  perform set_config('pg_trgm.similarity_threshold', '0.3', true);
  perform set_config('pg_trgm.word_similarity_threshold', '0.55', true);
  return coalesce((
    select jsonb_agg(jsonb_strip_nulls(jsonb_build_object('id', id, 'name', name, 'kind', kind, 'area', area, 'district', district, 'lat', lat, 'lng', lng)) order by score desc, rank desc, picks desc, name)
    from (select * from (
      select distinct on (lower(name), coalesce(district, '')) *
      from (
        select p.*,
          (case when p.name_key = q then 4 when p.name_key like q || '%' then 3 when p.name_key like '% ' || q || '%' then 2 when p.name_key like '%' || q || '%' then 1 else 0 end)
            + extensions.similarity(p.name_key, q) + extensions.word_similarity(q, p.name_key) / 2 as score
        from public.osm_places p
        where p.name_key like '%' || q || '%' or p.name_key operator(extensions.%) q or q operator(extensions.<%) p.name_key
      ) hits
      order by lower(name), coalesce(district, ''), score desc, rank desc
    ) best
    order by score desc, rank desc, picks desc, name
    limit n) top
  ), '[]'::jsonb);
end $$;
revoke execute on function public.search_osm_places(text, integer) from public, anon, authenticated;
grant execute on function public.search_osm_places(text, integer) to service_role;

/** A customer picked this place: count it (our places), or keep it (from Photon or Nominatim) for the next search. */
create or replace function public.note_place_pick(p_place jsonb) returns void
language plpgsql security definer set search_path = '' as $$
declare
  v_id text := p_place ->> 'id';
  v_name text := left(btrim(p_place ->> 'name'), 120);
  v_lat double precision := (p_place ->> 'lat')::double precision;
  v_lng double precision := (p_place ->> 'lng')::double precision;
  v_source text := coalesce(p_place ->> 'source', 'photon');
begin
  if v_id is not null and v_id !~ '^p:' then
    update public.osm_places set picks = picks + 1 where id = v_id;
    return;
  end if;
  if v_name is null or v_name = '' or v_lat is null or v_lng is null or v_source not in ('photon', 'nominatim') then return; end if;
  if not app.in_rwanda(v_lat, v_lng) then return; end if;
  insert into public.osm_places (id, name, kind, area, district, lat, lng, rank, source, picks)
  values (
    left('p:' || round(v_lat::numeric, 5) || ',' || round(v_lng::numeric, 5) || ':' || app.place_key(v_name), 120),
    v_name, 'picked', left(p_place ->> 'area', 80), left(p_place ->> 'district', 80), v_lat, v_lng, 4, v_source, 1
  )
  on conflict (id) do update set picks = public.osm_places.picks + 1, updated_at = now();
end $$;
revoke execute on function public.note_place_pick(jsonb) from public, anon, authenticated;
grant execute on function public.note_place_pick(jsonb) to service_role;
