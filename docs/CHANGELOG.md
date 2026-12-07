# Changelog

Newest first. Dates are in Kigali time.

## Step 6: 160-second offers with a countdown (2026-12-07)

- **Offer time** is an Ops setting (Settings > Offers), 160 seconds by default (20 to 600). Offers run out on the server, every 5 seconds, whether or not anyone has the app open.
- **Countdown** in m:ss for the customer ("Finding your driver · 2:31"), the driver (ring on the offer card) and Ops Dispatch. The last 30 seconds show in orange.
- **Tries**: each eligible driver is asked once, nearest first, up to 5 (Ops setting, 1 to 20), then the trip goes to the Dispatch queue.
- **Platform admins** can Assign or Cancel any searching trip in Dispatch. Cancel needs a reason; the customer gets "Flyt Operations cancelled trip X: <reason>", the driver is told too; both go into events and the audit log.
- **Online and offline only by tapping.** New Ops switch "Set drivers offline when not seen for 2 minutes", off by default, platform admins only, audited. While off, drivers not seen for 2 minutes are skipped for automatic offers, and Ops shows "Online · not seen for X min". Seen = the app's heartbeat every 30 seconds while online, a GPS point, or going online (new table `driver_seen`).
- **Busy areas** count only requests this driver could be offered now; the rest show "N not for you" with the reason (Dispatch only, firm off, hire firm, ride type, heading home, already offered).
- **Start data**: drivers who are not on a seeded trip start offline.
- Migration `20261207000600_offer_timing.sql`. Tests: `tests/auto-offer.test.ts` (incl. the two-tab case where the offer reaches Beatrice), `supabase/tests/offer_timing_test.sql`; older tests set 3 tries and put their drivers online.

## Fix: staff sign-in loop (2026-12-07)

- **The bug**: after signing out of Ops, the page reloaded at /ops, the gate sent to `/staff/sign-in?next=/ops`, and a company admin who then signed in was sent to /ops, bounced back to sign-in, and looped.
- **After sign-in**, `next` is followed only to a portal the person has a role for (/ops for platform and firm admins, /company for company admins). Otherwise their roles decide: Ops only → /ops, company only → /company, both → the choice screen (`lib/staff-access.ts`).
- **Sign out** from any staff portal goes to `/staff/sign-in` with no `next`.
- **No role for this portal**: a signed-in person sees "You don't have access to this page" with links to the portals they do have and Sign out, never the sign-in page again.
- **Platform admins: "View dashboard"** on each company in Ops > Companies (list and detail). It opens that company's /company dashboard read-only, with the banner "Viewing <company> as Flyt admin" and "Back to Ops". Add staff, Invite, Remove and driver chat are hidden. The view lasts for that browser tab only. Every view is in the audit log as "Viewed" (new RPC `log_company_view`, platform admins only; migration `20261207000500_staff_access.sql`). Company admins still see only their own company.
- Tests: `tests/staff-access.test.ts` (routing, no loop in any sign-out/sign-in order, read-only view) and `supabase/tests/staff_access_test.sql`.

## Step 5: trip PIN only after a driver accepts (2026-12-07)

- The customer sees the trip PIN only from the moment a driver accepts until the trip starts (driver on the way, arrived).
- Hidden while searching, while an offer waits for an answer, while finding another driver, after an Ops reassign until the new driver accepts, and on a scheduled ride not yet accepted.
- The database enforces it: the customer's read of `trip_pins` returns nothing outside those two statuses (migration `20261207000400_pin_after_accept.sql`). The "driver on the way" notice still carries the PIN.
- Unchanged: one PIN per trip, made at booking, never re-made, locked after accept; only an Ops reassign changes the driver.
- Tests: `tests/pin.test.ts`, `supabase/tests/pin_lock_test.sql` and `supabase/tests/rls_test.sql` updated.

## Step 4: pickup and drop-off anywhere in Rwanda (2026-12-07)

- **Customers pick exact points.** Pickup and drop-off are now points on the map anywhere in Rwanda, not one of the 10 Kigali places. "Where to?" rows open a map with a pin in the middle: move the map, the address appears, "Confirm pickup" or "Confirm drop-off". "Use my location" (GPS) and quick picks (saved places and our places) move the map. Shared location now sets the pickup to that exact spot.
- **Outside Rwanda**: the pin turns red, "Flyt works only inside Rwanda", and Confirm is off. Location shared from outside Rwanda is ignored.
- **Address**: looked up once when the map stops, from OpenStreetMap Nominatim (at most 1 a second, cached in the browser, credit shown). If it fails: "Near <place>" (our nearest place, or the nearest district town far from Kigali). The trip keeps the address the customer saw.
- **Fare** (approved): straight-line km between the points x the road factor (Ops setting, 1.3), to one decimal, then the same first-km and per-km prices. Fixed at booking; a later road factor change does not touch booked fares. The road factor setting text now says so.
- **Airport transfers**: offered when one end is within 1.5 km of the airport. A zone price applies only when the other end is within 3 km of that zone's place; otherwise the distance fare.
- **Everywhere a trip shows** (customer, driver, Ops, company, share page, CSV export) the address is shown and maps draw the exact points. The driver's "Navigate" link goes to the exact point. Older trips keep their places.
- **Drivers measured from the real pickup**: automatic offers, Dispatch suggestions (now with live GPS too), pickup times and the driver's offer card. Without GPS, from the driver's zone place to the point.
- **Driver GPS** uses the real border instead of a rough box (Goma, next to Rubavu, is refused).
- **Rwanda border**: OpenStreetMap country border (outer rings, lakes inside count as Rwanda, islands in Lake Kivu included), simplified to about 55 m, 1,691 points, in `lib/rwanda-border.ts` and in the database (`app.in_rwanda`). A test checks both copies match.
- **Database** (`20261207000300_points_in_rwanda.sql`): trips get `pickup_lat`, `pickup_lng`, `pickup_address` and the same for drop-off; the table refuses a point outside Rwanda. New `create_booking_at`, `quote_trip_at`, `fare_quote_at`, `pickup_etas_at`, `road_factor` (readable before sign-in). The old place-based functions stay for older screens and tests.
- **Fix found while building**: the book screen map did not fit both ends after the map had been moved with a sheet open (MapLibre adds its stored padding); fixed. Fares ending in exactly .5 now round the same way in the app as in Postgres.
- **Tests**: `tests/points.test.ts` (32), `supabase/tests/points_test.sql` (24), and a point fare parity test: 528 cases, Postgres = app.

## Step 3b: email and password sign-in, no SMS (2026-12-07)

- **Everyone signs in with email and password** (Supabase Auth; local data keeps accounts in the browser). Show/hide password, at least 8 characters, "First time or forgot password?" with a 6-digit email code.
- **New pages**: `/rider/sign-in`, `/rider/sign-up`, `/driver/sign-in`, `/driver/sign-up`, `/staff/sign-in` (one page for Ops and the company portal, invite only; platform admins still need the authenticator app). Signed out, `/ops` and `/company` go to the staff page. Booking while signed out goes to sign-in and comes back to the booking with the same choices.
- **Customer sign-up**: name, email, phone (not verified, one account per phone), password, consent. No company field.
- **Driver sign-up**: "How do you drive?" lists active firms; "On my own with Flyt" (Flyt Ltd, sole drivers) appears only when `privateOwnerCars` is on and Flyt Ltd is active. New drivers are pending, offline, every document missing, and see "Waiting for approval". This replaces the old phone match (`claim_driver`).
- **Approval**: a firm admin now approves their own firm's drivers (documents must be valid); sole drivers need a platform admin, a car with valid documents and the owner's written permission (new document type).
- **Flyt Ltd firm record** (`flyt_direct`, pending its RURA licence) and one sole driver (driver-13, own car car-13) in the start data. Hidden in Ops while `privateOwnerCars` is off.
- **Drivers a firm adds** can have a sign-in email (Add/Edit driver). They set their password with an email code, which links them.
- **Sign-in history**: Ops > Audit log > Sign-in history (platform admins): sign-ins, failed sign-ins, codes asked for, passwords set, sign-outs. Kept 180 days.
- **Phone sign-in** is kept in the code behind the new `phoneSignIn` flag (off); nothing on screen offers it. Dev sign-in (`NEXT_PUBLIC_DEV_SIGNIN`) is removed: test accounts now use the normal pages.
- **Security fixes found while building**:
  - With "confirm your email" off, anyone can sign up with any email. A plain password sign-up now never links a staff invite or a firm-made driver: only a session opened with an email code does (`app.email_proven`). Linking ends any other session of that login, and rights stop at once when a session ends.
  - Three access checks let any signed-in person through because of a null in the check (`require_firm_access`, `require_company_access`, `confirm_payment`): for example a customer login could suspend a driver. Fixed and tested.
  - `add_driver` failed in Supabase mode (ambiguous column); fixed.
- **Migrations**: `20261207000150_sole_driver_types.sql`, `20261207000200_email_sign_in.sql`. `supabase/config.toml`: minimum password 8; "confirm your email" stays a setting (off now, on once Brevo SMTP is set).
- **Tests**: new `tests/sign-in.test.ts`, `tests/db/sign-in.test.ts`, `supabase/tests/sign_in_test.sql` (35 checks); seed and report tests updated for Flyt Ltd and driver-13.

## Step 3: "Customer" and "Flyt App" on screen (2026-12-07)

- Every English screen text says **customer** instead of rider (46 strings), for example Ops menu "Customers", "Customer's trip PIN", "Wait for the customer", "Customer says paid", "Driver rated customer".
- Also changed: error messages from the local store and Supabase, CSV export headings, incident "reported by customer", the two seeded incident texts, and the driver's "The customer cancelled trip" notice (new migration `20261207000100_customer_wording.sql`, function bodies copied with the text changed only).
- **Flyt App**: page title, installed app name (manifest `name` and `short_name`), iPhone home-screen title.
- Not renamed: code, types, tables, columns, enum values, ids and URLs (`/rider`, `rider_id`). Docs keep "rider" until a full rename step. Kinyarwanda and French have no text yet.
- Test: no English screen string says "rider"; the app name is Flyt App.

## Step 2: no more demo or sample (2026-12-07)

- **Removed from screens**: the "Sample data" badge and its "Reset demo" panel (rider, driver, Ops, company, share, start page); "Demo: accept for the driver"; the demo auto-assign switch and its note in Dispatch; the driver's "Driver arrived / Start trip / End trip" demo buttons on the rider trip screen; the Ops "Viewing as" and company "Signed in as" pickers over every team member; "Any 6-digit code" hints; every demo or sample string.
- **Files removed**: `components/shared/sample-badge.tsx`, `lib/use-demo.ts`. Removed from `lib/config.ts`: `demoRiderId`, `demoAutoDispatch`, `emergencyNumberIsPlaceholder`.
- **Staff sign-in with local data**: Ops and the company portal show the normal sign-in screen (email or phone, test codes in `docs/TEST_ACCOUNTS.md`). A person with more than one role picks among their own roles only. New sign-out button in Ops and the company portal (Supabase too).
- **Customers start signed out** with local data, as with Supabase.
- **Reset data**: Ops > Settings > System, platform admins, local data only. `npm run cloud:check` refuses local data with a cloud project.
- **SOS**: no made-up number. With no `NEXT_PUBLIC_EMERGENCY_NUMBER`, SOS offers only "Notify Flyt operations" (customer and driver), and Ops > Health shows a warning card.
- **Receipt "Download"** opens the print dialog (save as PDF) instead of a demo message.
- **Start page**: Book a ride, Drive with Flyt, How Flyt works, Install the app; Flyt Operations, Company portal and Contact in the footer.
- **New**: `docs/TEST_ACCOUNTS.md`, `npm run start:local`, a test that fails if any English screen text says "demo" or "sample".
- `netlify.toml` unchanged; NETLIFY.md now says not to deploy until the pilot site is set up.

## Part 1: the trip PIN never gets lost (2026-11-21)

- **One PIN per trip**: made at booking and never re-made. The database refuses any change to it, and refuses to remove it while the trip exists. Decline, expiry, 3 tries to the queue, Ops assign, "Take over" and reassign all keep it.
- **Rider**: the PIN is pinned to the bottom of the trip sheet from booking until the trip starts (finding, offer moving, assigned, arriving, arrived). It is also on the current trip in Trips and in the "Driver on the way" notice.
- **Refresh and app restart**: a trip that is still going opens again by itself, with the same PIN.
- **Offer moving**: when a driver declines or does not answer, the rider sees "Finding another driver" with the same PIN.
- **Accept lock**: once a driver accepts, the database refuses any change of driver except an Ops reassign. An old offer can no longer be accepted after the trip moved on.
- **Driver**: the offer and trip screens show "Trip FLT-… · rider's first name".
- **Tests**: `supabase/tests/pin_lock_test.sql` (31) and `tests/pin.test.ts` (5).

## Driver dashboard and automatic offers (2026-11-20)

- **Driver Trips tab**: Incoming, Current and Past. Past shows fare, the rider's rating and any tip.
- **Earnings**: Fares and Tips apart for today, this week and this month, a tip history, and "Mark received".
- **Tips in Ops**: a read-only Tips card on each driver (Ops and the driver's firm admin).
- **Automatic offers**: rides booked for now go to the best driver for 20 seconds, then the next, then the Dispatch queue after 3 tries. A database job checks every 5 seconds.
- **Ops**: Dispatch shows "try 2 of 3" and a "Take over" button; Settings has the main switch and one per firm.
- **Offer sound**: the first tap on the driver app turns sound on, so every offer chimes; push notifications alert again for each offer.
- **Phase 8 fix**: theme script through `next/script`, sample badge drawn after mount.
- **Dev overlay check**: now runs on `localhost` with a direct connection. It reproduces both dev errors on the old code and shows 0 issues on all 35 routes with the fix.
- **Old test fixed**: the events export test could fail by chance when a code was all digits; it now compares with the real ids.
- **Tests**: 43 new database tests (`supabase/tests/auto_offer_test.sql`) and 9 new unit tests (`tests/auto-offer.test.ts`).

## Phase 13: AI-ready foundations, no AI calls (2026-11-20)

- **Events log**: trip steps, expired offers, incidents (type only), document reviews and driver approvals. No names, phones, free text or GPS.
  - Platform admins see all events; firm admins see their own firm's.
  - Kept 365 days by default, set in Ops Settings (30 to 730), and deleted nightly.
- **Anonymised export** (Ops Settings, CSV, platform admins only): people and trips become codes, the same person always the same code.
- **`lib/ai/`**: one interface for summaries, document fields and help answers, plus a "none" provider. It strips names, phone numbers and emails before any text could leave.
- **Flags** `aiOpsCopilot`, `aiDocAssist` and `aiHelpAssistant`, all off and shown read-only in Settings.
- **Ops suggestion spots** on incidents and on documents waiting for review. They are hidden while the flags are off. Each needs a click to ask and a click to use.
- **Phase 11 follow-up**: 7 buttons still at 36 px are now 44 px, and the "Sample data" badge has a 44 px tap area.
- **Old test fixed**: the document storage test predated the Phase 9 authenticator rule. It now checks both cases: a platform admin is refused without the authenticator and allowed with it.
- **Tests**: 26 new database tests (`supabase/tests/events_test.sql`) and 8 new unit tests (`tests/phase13.test.ts`).

## Phase 12: cloud guide and final check (2026-11-20)

- **CLOUD.md is complete**: create the project, push the database, sign-in settings, first Ops sign-in, push notifications with a real test, SMS sign-in, the pilot site, a final checklist, and keeping it safe. Every local step was run.
- **Cloud guard fixed**: `npm run cloud:check` blocked step 2 every time, because of the local test codes, which only matter for `config push`. Now `cloud:check` checks the app settings (and `.env.local`), and also refuses a service_role key in any `NEXT_PUBLIC_` setting. `npm run cloud:config-push` still refuses while test codes are present.
- **Flaky database test fixed**: the seeded 20-second job offer expired after `db reset`, so one RLS test only passed straight after a reset. The test now restores that trip first.
- **New RLS tests** (5): every table has row-level security on, and a signed-out visitor reads no positions, route points, riders, drivers, trips, admins, audit log, notifications, chat, tips, documents or incidents, and cannot send a position.
- **Final check in both modes**: 194 unit tests, 185 database tests, lint, typecheck, both builds; browser walks on sample data (booking to cancel, Ops forms, firm admin limits) and on local Supabase (email code and authenticator, tables, bulk suspend, Dispatch keys).
- **Money**: every fare, shared seat, platform fee, firm share and points figure re-worked by hand, in the app and in the database. All match.
- The Ops push setting now names the right secret (`PUSH_WEBHOOK_SECRET`).

## Phase 11: look, feel and accessibility (2026-11-20)

- **Brand colours** in light and dark are now design tokens, with a darker Flyt green so white text on it passes WCAG AA (was 4.1:1, now 5.3:1). Grey text, red and new success and warning colours pass too.
- **Tap targets** of 44 px everywhere (buttons, fields, links in text, tick boxes, dialog close).
- **Accessibility**: the axe scan (WCAG 2.2 AA) found 4 kinds of issue on 24 screens before; it finds none now. Dialogs keep focus inside and return it when they close.
- **Ops tables** (Trips, Drivers, Cars, Riders, Firms, Companies): sort by any column, pages of 25, search and filters on every table, saved filters, tick rows for a CSV of just those rows, and "Suspend selected" for drivers.
- **Dispatch keyboard shortcuts** (j, k, 1 2 3, r, o, c, ?), with a visible focus ring and a help window.
- **Longer French and Kinyarwanda labels**: no screen overflows at 360 px with all text 40% longer.
- **Speed**: the map library now loads after the screen has painted. Lighthouse mobile: start page 94, driver 95, Ops 72 to 75, rider 64 to 67 (most of the rider time is the app's own code and in-browser sample data). Accessibility 100 and SEO 100 on every page checked.
- **Screenshots**: before and after of every main screen, with the scan reports.
- **Tests**: 6 new unit tests (`tests/phase11.test.ts`): sorting, and the CSV of selected rows (riders' names and phones never in it).

## Phase 10: live driver GPS (2026-11-20)

- **Driver app** shares the phone's position about every 10 seconds while online or on a trip, and says that in the browser sharing needs Flyt open. Going offline stops it and deletes the last position.
- **Stored**: each driver's last position, and a trip's route points for incidents, deleted after 30 days.
- **Who sees it**: riders only their own active trip's driver; firm admins only their drivers; platform admins all online drivers; nobody an offline driver.
- **Distances**: dispatch suggestions (with a "GPS" tag), pickup times and the rider's "arriving in" use live GPS times the road factor, zones otherwise. Fares unchanged.
- **Ops**: the live map draws cars where they are; Settings has the GPS road factor (1.3); a trip shows the driver's route with CSV.
- **Tests**: 28 new database tests (`supabase/tests/gps_test.sql`), 6 new unit tests (`tests/gps.test.ts`).

## Phase 9: run Flyt from the dashboard (2026-11-20)

- **Admin sign-in by email.** Ops and the company portal send a 6-digit code by email. Locally, codes show in the local mail inbox (Mailpit). Phone sign-in stays for older team rows.
- **Authenticator app for platform admins.** A QR code links the app once; then each sign-in asks for its code. Without it a platform admin sees nothing.
- **Team.** Settings: invite by email, set the role and firm or company, edit, turn off (access ends at once, sessions end) and turn on, remove. The owner row is added by migration.
- **Edit forms.** Firms (all details, fee, rates, status), drivers (name, phone, zone, car), cars (details, in service), companies (details, status, join code), commute routes (add and edit), places and the distance table, notification set-up. Feature flags are shown read-only.
- **Audit log.** A new Ops page, filterable by record type, person, dates and text, with CSV download. Written by the database; it cannot be edited or deleted.
- **System health.** A new Ops page: database, database version, scheduled jobs and their last run, notifications, map tiles, recent errors.
- **CSV exports.** Trips, fee invoices, company invoices and the pilot report, with whole Rwf amounts and Kigali times.
- **Tests.** 40 new database tests (`supabase/tests/admin_test.sql`): authenticator step, invite and first sign-in, strangers refused, turn off, audit log, management forms. 11 new unit tests (`tests/phase9.test.ts`).

## Phase 8: housekeeping and the hosted sample (2026-11-20)

- **npm only.** Removed `pnpm-lock.yaml`, `pnpm-workspace.yaml` and the `packageManager` field. `package-lock.json` is the only lockfile, and all scripts and docs use `npm run`.
- **One support email.** `SUPPORT_EMAIL` in `lib/config.ts` (Muhozalionel@gmail.com) is used on the start page, in the rider and driver help, and as the push sender contact. It replaces hello@flyt.rw and the separate contact email.
- **Route groups.** `app/(public)` holds the start page and the trip-share page, then `(rider)`, `(driver)`, `(ops)` and `(company)`. The URLs did not change.
- **Unused code removed.** Only code nothing used was removed, and no feature or screen. Removed:
  - the file `components/shared/money.tsx`;
  - `CompanyData` in `components/company/company-data.ts`;
  - `waitingStatuses` and `finishedStatuses` in `lib/trip-rules.ts`;
  - `isPlaceId` in `lib/places.ts`.
- **Demo text only in sample mode.**
  - The start page's "Demo experience" note shows in sample mode only.
  - The SOS number is a setting (`NEXT_PUBLIC_EMERGENCY_NUMBER`), and its "sample number" note shows only while it is not set.
- **Hosted sample.**
  - `netlify.toml` runs the site on sample data.
  - A "Sample data" badge sits next to the logo in every app. Tapping it explains the sample and offers "Reset demo".
- **Docs.** `docs/` holds SPEC, ARCHITECTURE, DECISIONS, RUNBOOK, NETLIFY, CLOUD and this changelog. The README is short and links to them.
- **Tests.** Added `tests/housekeeping.test.ts`: npm only, one support email, demo helpers off with Supabase, sample mode on Netlify.

## Phases 6B, 6C and 7 (2026-11-20, commit ea0f4a7)

**6B: the 13 approved additions**
- Notification centre and browser push.
- Trip PIN.
- Rider-driver chat and company-driver chat.
- Favourite driver and driver preferences.
- Busy areas.
- Live trip-share link.
- Lost and found.
- Driver bonuses and reward points (tracking only).
- Opt-in MoMo tips.
- Verified badge.

**6C: map first and an installable app**
- MapLibre + OpenFreeMap, with a dark style at night and a backup map.
- Signed-out riders can browse cars and prices.
- Draggable sheets, motion and haptics.
- Web app manifest, service worker, offline page and install hint.

**7: final check in both modes**
- 163 unit tests, 112 database tests and the fare parity tests.
- Both builds pass.
- Full walks done.

## Phase 6: Supabase backend (2026-11-19)

- Local Supabase CLI, with migrations, seed and RLS on every table.
- RPC functions for money and every trip move, plus Realtime.
- Private document storage with signed links.
- Phone sign-in: test codes locally, dev sign-in off by default.
- The cloud guard.

## Phase 5: Ops 2B and the company portal (2026-11-19)

- Riders, Companies, Shared commutes, Pricing, Invoices, Pilot report, Incidents and Settings.
- Document review.
- Company portal: overview, staff, trips, invoices and routes.

## Phase 4: driver app (2026-11-19)

- Sign-in, online switch, job offers with a 20-second countdown, the trip flow, after-trip payment and rating, earnings, documents and profile.
- Connected to Dispatch and the rider's live trip.

## Phase 3: Ops 2A (2026-11-19)

Overview, Dispatch, Trips, Firms, Drivers and Cars, plus the demo role switcher.

## Phase 2: rider app fixes (2026-11-19)

- Finding a car, cancel reasons and trip steps.
- SOS incident and payment states.
- Trip tabs and detail.
- Saved places and emergency contacts.
- Language, join code and offline.

## Phase 1: foundation (2026-11-19)

- Live mock store shared across tabs.
- The approved data model changes.
- Seed rebuilt from the fare engine.
- ESLint and Vitest.
