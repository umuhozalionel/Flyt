-- Search fix follow-up (2026-12-09): on Lionel's PC one place search took 0.5-0.9 s on 30,000 places, because
-- Postgres chose to read the whole table instead of the trigram index (its cost guess is wrong for these
-- operators). Inside this one function it now always uses the index: about 10 ms a search.
alter function public.search_osm_places(text, integer) set enable_seqscan = off;
