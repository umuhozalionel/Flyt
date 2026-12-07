# Flyt architecture

## The shape of the app

```
Screens (components/rider, driver, ops, company, shared)
        │  read and write only through
        ▼
lib/api.ts  ── the only data door
        │  forwards to the source picked by NEXT_PUBLIC_DATA_SOURCE
        ├──► lib/data/mock.ts      local data in the browser (default)
        └──► lib/data/supabase.ts  Supabase: Postgres, Auth, Realtime, Storage
```

- **Routes** live in `app/`, in route groups: `(public)` holds the start page and the trip-share page, then `(rider)/rider`, `(driver)/driver`, `(ops)/ops` and `(company)/company`. Groups do not change the URLs.
- **Next.js is used for routing only.** There are no server actions, API routes or middleware, and every page loads its data in the browser. This keeps the screens ready to move to Vite + Capacitor for the phone apps.
- **Light or dark before the first paint**: `app/layout.tsx` runs `themeScript` (from `components/shared/theme.tsx`) through `next/script` with `strategy="beforeInteractive"`, never a raw `<script>` tag (React warns about those). In the Vite/Capacitor port this script moves into `index.html`, in `<head>`.
- **Browser-only values after mount**: anything that reads `localStorage`, `window` or the clock waits for `useMounted()` (`lib/use-mounted.ts`) or `useStored`, so the first browser render matches the server's HTML.
- **Dev overlay**: every phase's check includes `npm run dev` showing 0 issues in the Next.js dev overlay on every route.
- **ESLint enforces the data door.** A screen that imports mock data, `lib/data/*` or `@supabase/*` fails the lint check.
- **Shared code**: `components/shared` holds the map, sheets, chat, notifications, toasts and badges. `components/ui` holds the base controls. `lib/` holds the rules: pricing, ETAs, trip moves, invoices, the report, documents, time and formatting.

## The two data sources

Both follow one interface, `DataSource` in `lib/data/types.ts`, so screens never know which one is running.

### Local data (`mock`)

- Built in the browser from `lib/mock-data.ts` with the same fare engine as real trips.
- Saved to `localStorage` and announced to other open tabs with `BroadcastChannel`. A booking in the rider tab therefore shows at once in Ops and in the driver tab.
- **Ops > Settings > System > Reset data** (platform admins, local data only) puts everything back to the start. `npm run cloud:check` refuses local data with a cloud project.
- There are no demo helpers (removed in Step 2, Dec 2026): staff sign in as with Supabase, and automatic offers run in both modes (`lib/auto-offer.ts` here and `app.auto_offer` in Postgres). The test accounts are in `docs/TEST_ACCOUNTS.md`.

### Supabase (`supabase`)

- **Reads** go through tables protected by Row Level Security (RLS).
- **Writes** go only through RPC functions (Postgres functions called from the app), never by writing tables directly.
- **Realtime** sends changes to trips, job offers, drivers, notifications and chat. The same RLS applies, so each person receives only the rows they may read.
- **Storage**: a private bucket for driver and car documents. Files open through signed links that last 60 seconds.
- **The public anon key** is the only key in the browser. The service-role key never goes in client code.

## How screens stay live

`useLive(load, topics)` in `lib/use-live.ts` loads data through `lib/api.ts` and loads it again when one of its topics changes, such as `trips`, `offers` or `drivers`. In local data mode the change notice comes from the mock store. In Supabase mode it comes from Realtime.

## Sign-in (Step 3b) and the team

- Everyone signs in with email and password (Supabase Auth `signUp` and `signInWithPassword`): customers on `/rider/sign-in`, drivers on `/driver/sign-in`, staff on `/staff/sign-in` (components in `components/auth/`). No SMS: phone sign-in is behind `featureFlags.phoneSignIn` (off).
- "First time or forgot password?" sends a 6-digit email code (`signInWithOtp`, template `supabase/templates/sign-in-code.html`), then `verifyOtp` and `updateUser({ password })`.
- **Proof of email**: while "confirm your email" is off, a sign-up proves nothing. `app.email_proven()` is true only for a session opened by a code, link, reset or confirmed sign-up (JWT `amr`). Only then do `claim_admin(portal)` and `claim_driver()` link a staff invite or a driver a firm added, and linking ends that login's other sessions. Role helpers also need a live session (`app.session_live()`), so ending sessions ends rights at once.
- `register_rider(name, phone, consent)` makes the customer account for the login (from the sign-up details if none are given). `register_driver(firm, name, phone, consent)` makes a pending driver under an active firm (Flyt Ltd for sole drivers, who also need `owner_permission`). `signup_firms()` lists active firms for the sign-up page.
- Platform admins must pass an authenticator app (TOTP) step. `app.is_platform()` is true only when the session's `aal` claim is `aal2`. Until then a platform admin sees only their own team row, and `my_admin_status()` tells the app to ask for the code.
- Turning someone off (`set_admin_active`) sets `active = false` and deletes their sessions. Every role helper counts active rows only, so access ends at once.
- The owner row (`admin-owner`, Muhozalionel@gmail.com) is added by migration, so a new cloud project has its first platform admin.
- `sign_in_history` (platform admins read all, each person their own) is written through `log_auth_event`, limited to 20 events per email in 10 minutes, kept 180 days.
- With local data, accounts live in the browser (`lib/local-accounts.ts`, simple hash, never the password). The local store keeps the same rules; the 6-digit code shows on screen because no email is sent. The signed-in staff member is kept in `flyt-local-staff`; there is no authenticator step.

## Audit log

- `audit_log` is written by triggers (`app.audit`) on firms, drivers, cars, documents, admins, companies, commute routes, places, distances, pricing plans, airport zones, invoices, settings, bonus targets and trip money fields. Each row has who, their role, when, the record and the before and after values. Secrets are left out.
- Triggers refuse every update, delete and truncate, so the log cannot be edited. Only platform admins can read it.
- The local store records the same changes by comparing each record before and after a write.

## Places

Places and the distance table live in the database (`places`, `place_distances`) and in the sample store. `lib/places.ts` holds the current list. `PlacesSync` (in the app providers) loads it from the data source and redraws the screens when Ops changes it. Fares read distances from it, so a new place works once it has distances.

## Exports and health

- `lib/exports.ts` builds the CSV files (trips, fee invoices, company invoices, pilot report), and `lib/csv.ts` writes them safely (quotes, no spreadsheet formulas, a byte-order mark for accents).
- `system_health()` reports the database version, pg_cron jobs and their last run, push set-up and recent errors. The map tiles status comes from the browser (`lib/map-status.ts`).

## Live driver GPS (Phase 10)

- While a driver is online or on a trip, the driver app (`components/driver/gps-sharing.tsx`) sends the phone's position about every 10 seconds through `report_position()`. In the browser this works only while Flyt is open and the screen is on, and the driver app says so.
- Stored: `driver_positions` (one row per driver, the last position) and `trip_route_points` (points on a trip from setting off to drop-off, for incidents). Route points are deleted after 30 days, by the daily `flyt-gps-cleanup` job.
- Who sees a position (RLS): the driver; a rider only the driver of their own active trip; firm admins only their own drivers; platform admins every online driver. Going offline deletes the last position, so nobody sees an offline driver. Riders never read route points.
- Distance to a pickup (`lib/gps.ts`, `app.driver_km_to()`): with GPS from the last 2 minutes, straight-line km times the **road factor**, an Ops setting (Settings, 1.0 to 2.0, 1.3 to start). Without it, the zone table, as before. Dispatch suggestions, pickup times and the rider's "arriving in" use it.
- Fares never use GPS: they still come from the place distance table.

## Design and accessibility (Phase 11)

- **Colour tokens** live in `app/globals.css` (`:root` for light, `.dark` for dark) and are used through Tailwind names (`bg-primary`, `text-muted-foreground`, `text-success`, `bg-warning-soft`, …). Never hard-code a colour in a screen.
  - Flyt green `--primary` is `oklch(0.5 0.14 159)` in light (white text on it: 5.3:1) and `oklch(0.7 0.14 158)` in dark.
  - `--muted-foreground`, `--destructive`, `--success` and `--warning*` are all at least 4.5:1 on the page and on their own tint.
- **Tap targets** are at least 44 by 44 px: `min-h-11` on buttons, inputs and selects; links inside text get `py-3 -my-3` so the hit area grows without moving the text. Tick boxes sit in a 44 px label.
- **Dialogs** (`components/ui/dialog.tsx`) move focus in, keep Tab inside, close on Escape and give focus back on close.
- **Ops tables** use `components/ops/table-tools.tsx`: `useTable` (filters, saved filters per browser, sort, pages of 25, ticked rows), `SortTh`, `SelectCell`, `SelectAllTh`, `Pager`, `SavedFilters` and `BulkBar`. Bulk actions: CSV of the ticked rows on every table, and "Suspend selected" on Drivers (with a confirm step). Rider CSVs have no names or phone numbers.
- **Dispatch shortcuts**: j / k move between trips, 1 2 3 assign a suggested driver, r reassign, o open, c cancel (asks for a reason), ? shows the list. Off while typing or in a dialog.
- **Longer labels**: layouts wrap rather than clip. Checked at 360 px with every text made 40% longer.
- **Checks**: `axe-core` (WCAG 2.2 AA rules) on 24 screens, and Lighthouse mobile. The map library loads after the first paint.

## Events and AI-ready foundations (Phase 13)

No AI calls are made. This phase only prepares the ground.

- **Events log** (`public.events`, migration `20261120000800_events_ai_ready.sql`): one row per thing that happened. Kinds:
  - `trip_status`: every booking and status change, with type, places, km and fare;
  - `offer_expired`;
  - `incident_reported`: the type only, never the description;
  - `document_reviewed`: approved or rejected;
  - `driver_approval`.
- Events hold ids, statuses, places and whole Rwf only: no names, phone numbers, free text or GPS. Database triggers write them; nobody can insert directly.
- **Who reads them**: platform admins all; firm admins their own firm's; riders and drivers none.
- **Retention**: the Ops setting `events_keep_days` (365 by default, 30 to 730). The nightly job `flyt-events-cleanup` (01:30 UTC) deletes older rows.
- **Anonymised export**: `events_export(from, to)`, platform admins only, from Ops Settings as CSV.
  - People and trips become codes (a keyed HMAC); the same person always gets the same code. The key is in `app.export_key`, which no app role can read.
  - Firms keep their ids. Times are rounded to the minute. At most 50,000 rows.
- **Sample store**: the same kinds, logged by the same snapshot wrapper as the audit log. It starts with one booking event per seeded trip at its booking time. In Supabase, `db reset` logs the seeded trips at reset time.
- **`lib/ai/`**: the provider interface (`summarise`, `extractDocumentFields`, `answerHelpQuestion`) and the `none` provider, the only one.
  - `suggest()` returns "unavailable" while a feature's flag is off, with `none`, or when a provider fails. It never throws.
  - `redactPersonalData()` takes names, phone numbers and emails out of text before it could reach a provider.
- **Flags** in `lib/config.ts`: `aiOpsCopilot`, `aiDocAssist` and `aiHelpAssistant`, all off. Ops Settings shows them read-only.
- **Ops placeholder spots** (`components/ops/ai-suggestion.tsx`), hidden while the flags are off:
  - an incident summary on each incident, which fills the note box and still needs Save;
  - document fields on a document waiting for review, compared with the typed expiry, never approving by itself.
  - Each needs a click to ask, and another to use.
- **A real provider later** must run on the server (an edge function), keep its key out of the app, get only redacted text, and needs Lionel's yes plus a legal check.

## Who may see what (RLS)

Roles come from `riders`, `drivers` and `admins` (platform_admin, firm_admin, company_admin). One person can hold several roles. The helpers in schema `app` (`app.rider_id()`, `app.driver_id()`, `app.is_platform()`, `app.admin_firm()`, `app.admin_company()`) are used by every policy.

| Who | Sees |
| --- | --- |
| Rider | Their own profile and trips, the driver card and live position of their active trip |
| Driver | Their own offers, trips, documents and earnings. The rider's first name, plus the phone only from assigned to completed (rule c) |
| Firm admin | Their firm's drivers, cars, documents, trips, offers and sent fee invoices |
| Company admin | Their staff, company-billed trips and shared commute seats only, never staff's own MoMo or Airtel rides (rule b) |
| Platform admin | Everything, after the authenticator app step |
| Signed out | Free cars and prices only, through `free_cars()` and `quote_firms()` |

Chat and trip sharing follow rules b and c. The tests in `supabase/tests/rls_test.sql` check every rule.

## Money and trip moves run in Postgres

- **Fares, platform fees and invoice totals** are worked out by RPC functions: `quote_trip`, `create_booking`, `distance_fare`, `shared_seat_fare`, `platform_fee` and `generate_invoices`. The browser never sends a price.
- **Previews** use `lib/pricing.ts`, which gives the same results. `tests/db/fare-parity.test.ts` proves it.
- **Every status change** goes through an RPC that checks the move is allowed and writes the timeline time. Those RPCs are `assign_driver`, `respond_offer`, `driver_arrived`, `start_trip` (needs the trip PIN), `end_trip`, `cancel_trip`, `reassign_driver`, `rider_mark_paid`, `confirm_payment` and `mark_no_driver_found`. The allowed moves are in `lib/trip-rules.ts` and in the database.
- **Amounts** are whole Rwf integers. Times are stored in UTC and shown in Africa/Kigali time.

## Scheduled work

`pg_cron` runs `app.run_reminders()` every minute. It sends scheduled-ride reminders and document-expiry notices, and it expires offers that were not answered.

## Notifications

1. Saving a notification row fires a trigger.
2. The trigger calls the `push` edge function through `pg_net`.
3. The function sends a Web Push message (free, VAPID keys) to the person's saved browsers.
4. `public/sw.js` shows it.

The in-app notification centre reads the same rows, and each type can be muted.

## Map

- `components/shared/map-view.tsx` wraps MapLibre with OpenFreeMap styles. The style URLs come from config, and there is a dark style at night in Kigali.
- If the style or tiles fail, the map switches to a plain built-in map of our 10 places. Without WebGL, it shows a static map.
- Routes are straight lines. Distances come from the distance table.
- A car with GPS from the last 2 minutes is drawn where it is. A car without it is drawn moving around its zone.
- Tiles are never prefetched or bulk-downloaded. The browser caches only the tiles a person views.

## Installable app

- `app/manifest.ts` is the web app manifest.
- The icons are in `public/icons`.
- `public/sw.js` is the one service worker, used for notifications, cached app files and the offline page (`public/offline.html`). It is registered in production builds only.
- MapLibre's worker file is copied to `public/vendor` on install, dev and build.

## Tests

| Command | What it checks |
| --- | --- |
| `npm test` | Fare engine, seed data, the mock store, driver and Ops rules, the map helpers, the cloud guard, housekeeping |
| `npm run test:db` | The local Supabase: fare parity with Postgres, storage rules, then pgTAP tests for RLS and the full trip flow |
| `npm run cloud:check` | Refuses settings that must never reach a cloud project (the test SMS codes, local data with a cloud URL) |
