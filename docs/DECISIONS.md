# Decisions

Every decision Lionel has approved, newest last. Times are Kigali time. "Rule b" and "rule c" are referred to across the code and tests.

## 2026-11-19

**Working rules (18:54)**
- Lionel decides what comes next.
- An audit comes before any fixes.
- His approval is needed for any new build, data model change, crucial system change or paid service.
- Touch only what he names, and never remove a feature on our own judgement.
- Every money figure is double-checked by running the math.

**Full build approved (19:08)**
- All 20 audit fixes.
- Data model changes:
  - driver approval state, separate from online status;
  - a driver-to-car link and car availability;
  - a zone on drivers and cars;
  - trip timeline times, cancel reason and who cancelled;
  - hire quantity, rating tags and comment;
  - admin users with roles;
  - the Test plan and active-plan selection;
  - the distance table.
- `Document` renamed to `ComplianceDocument`.
- @vercel/analytics removed. ESLint and Vitest added.
- Supabase as the backend, free tier only.
- `lib/api.ts` is the only data door, with a mock source and a Supabase source chosen by `NEXT_PUBLIC_DATA_SOURCE` (mock by default).
- RLS on every table.
- Money is worked out in Postgres functions, with parity tests against `lib/pricing.ts`.
- Every status change goes through an RPC.
- Phone OTP sign-in. Until an SMS provider is approved, a dev-only sign-in is used.

**Plan for Phase 0 approved (19:15)**
- Local Supabase CLI now, a cloud project before the pilot.
- The dev email and password sign-in is off by default and never enabled in production.
- Status moves: scheduled → assigned is allowed. A declined or expired offer sends the trip back to requested. Reassign is allowed from assigned and driver_arriving.
- **Rule b:** company admins see only trips billed to the company and shared commute trips, never staff's personal MoMo or Airtel rides.
- **Rule c:** a driver sees the rider's phone only while the trip is active (assigned to completed).
- The platform fee is set per firm (10, 12 or 15%) and edited on Ops > Pricing.
- Money is stored as whole Rwf integers. Africa/Kigali time is used for "today" and for invoice periods. The seed holds both Baseline and Test trips.

**Driver rules**
- Only platform admins approve drivers, and never while a document is expired, missing or rejected.
- Platform admins and firm admins (own drivers only) can suspend.
- Suspending a driver who is on a trip takes effect when that trip ends.
- Auto-assign is off by default. It is a sample-mode demo toggle only and never runs with Supabase. (Replaced on 2026-11-20 by automatic offers, below.)

**Phase 4 answers (22:31)**
- A driver cannot go online with an expired or missing document.
- Platform admins approve or reject documents with a reason that the driver sees. Firm admins see the status only.
- Document files are kept in a private storage bucket. Only the driver, their firm admin and platform admins can open them, through short-lived signed links.
- Driver earnings are labelled "Fares", with the note that pay comes from the firm.

**Phase 5 answers (23:24)**
- A rejected document blocks the driver like a missing one.
- Company staff are invited by copy text or an SMS link sent from the admin's own phone.
- Invoices for the current month are drafts that refresh until sent.
- Pilot report: repeat riders are counted within each plan period.
- Firm admins don't see Riders, Companies, Shared commutes or Settings. On Pricing they see a firm-only view: their own fee % read-only, and they can edit their own hourly and daily rates.
- Invoices:
  - Firm and company admins never see draft invoices.
  - Sent invoices never change.
  - A later change goes into the next month's invoice as an adjustment line.
- Seed wait times vary.

**13 additions approved (23:44), all free and code-only**
1. Notification centre and browser push, with mute per type.
2. Trip PIN.
3. Rider-driver chat (active trip only, no phone numbers).
4. Company admin-driver chat.
5. Favourite driver.
6. Driver preferences.
7. Busy areas.
8. Live trip-share link.
9. Lost and found.
10. Driver bonuses (tracking only, off by default).
11. Reward points (no redemption).
12. MoMo tips straight to the driver (per firm, off by default).
13. Verified badge for company riders.

**Not approved**
- Phone push, SMS or WhatsApp.
- Masked calls.
- Email receipts.
- Paid maps.
- ID verification.
- Audio recording.
- Surge pricing.
- AI assistant.

## 2026-11-20

**Phase 6 decisions (00:27)**
- Points: 1 per Rwf 1,000, redemption off.
- Tips:
  - Drivers opt in.
  - The rider sees the driver's MoMo number only on the tip screen of a completed trip, for 24 hours.
  - Tips are capped at Rwf 10,000, with a confirm step.
- pg_cron runs every minute.
- Firm admins dispatch or reassign only trips already given to their firm. The open queue stays with platform admins.
- The test code 123456 works in local mode only and can never be switched on in a cloud project.
- The start page contact link uses Muhozalionel@gmail.com.

**Overnight run (00:27)**
- Phase 6C approved:
  - map first with MapLibre + OpenFreeMap;
  - a dark map at night;
  - a fallback map;
  - sign-in only at booking;
  - motion, sheets and haptics;
  - an installable app with an offline page.
- Approved libraries: maplibre-gl, motion, vaul, sonner, react-hook-form, zod, @fontsource, and Serwist or a hand-written service worker. Used: maplibre-gl, motion, vaul, @fontsource-variable/inter, and a hand-written service worker.

**Phone working mode (13:37)**
- Claude commits and pushes after each phase, with Lionel's git identity.
- Reports stay short.
- If a push fails because of Git login, stop and tell Lionel.

**Phase 8 brief (13:37 and 15:20)**
- npm only.
- One `SUPPORT_EMAIL` (Muhozalionel@gmail.com) everywhere, replacing hello@flyt.rw.
- Route groups.
- Unused code removed. This means unused code only: never a feature or screen, and every removed file is listed.
- A docs folder.
- A Netlify sample in sample mode, with a "Sample data" badge and "Reset demo".

**Phases 8 to 13 approved (15:23)**
- Admin sign-in:
  - an email 6-digit code;
  - platform admins must also use an authenticator app;
  - locally, codes show in the local mail inbox, so no SMTP is needed.
- The GPS road factor starts at 1.3. It is an Ops setting, not a constant, to be tuned from real GPS trails after the pilot.
- Live driver GPS (a data model change) is approved, as described for Phase 10.
- OpenFreeMap:
  - cleared: no request limits, and commercial use is allowed;
  - attribution is required;
  - never bulk-download or prefetch tiles; cache only the tiles a person views;
  - keep the backup map.
- MoMo tips keep "copy the number" for the pilot.
- Phase 13 added: AI-ready foundations, with no AI calls yet.

**Commit only (15:47)**
- From Phase 9 on, Claude commits each phase on Lionel's PC and never pushes, not at the end either.

**Phase 9 choices (Claude, within the approved plan)**
- Invites need no edge function or invite email: the person is added to the team list, and their first email code signs them in. Anyone not on the list is refused, even though Supabase lets them request a code.
- The first platform admin (Lionel, Muhozalionel@gmail.com) is added by migration, so a new cloud project is never locked out.
- Turning someone off also ends their open sessions, so access stops at once, not when their session expires.
- The audit log is written by the database, not by the app, so no change can skip it. It leaves out secrets.
- Feature flags stay read-only in Ops. Turning one on is a code change and Lionel's decision.
- CSV exports leave out rider names and phone numbers.

**Phase 10 choices (Claude, within the approved plan)**
- A position counts as live for 2 minutes. Older than that, the driver counts as being at their zone.
- The phone sends about every 10 seconds; the server ignores a second reading within 5 seconds, and refuses readings outside Rwanda.
- Route points start when the driver sets off to the pickup and end at drop-off. A last position not updated for a day is also deleted.
- Riders see the driver's live position from assignment to drop-off of their own trip (the same window as the driver card).
- The road factor is rounded to two decimals and must be 1.0 to 2.0. Fares never use GPS.

**Phase 11 choices (Claude, within the approved plan)**
- Flyt green is a little darker (`oklch(0.5 0.14 159)`) so white text on buttons passes WCAG AA. Dark mode keeps the lighter green.
- Saved filters are kept per browser, not in the database (no data model change).
- Bulk actions are only CSV of the ticked rows, and on Drivers "Suspend selected" with a confirm step. Approving in bulk is left out: each approval needs its documents checked.
- Dispatch shortcuts act only on the trip that has focus, so one key never acts on a trip nobody looked at.
- Lighthouse was run locally on sample data. The rider page's score is held back by the app's own JavaScript; a big gain needs data loaded on the server, which the planned Vite + Capacitor port rules out. Left as is.

**Phase 12 choices (Claude, within the approved plan)**
- `cloud:check` no longer looks at the local test codes (they only reach the cloud through `config push`, which still refuses them). It now also refuses a secret key in the app's settings.
- The pilot site on Netlify needs `NEXT_PUBLIC_DATA_SOURCE` out of `netlify.toml` (file settings win over the dashboard). Not changed: it is Lionel's call (listed in CLOUD.md).
- A signed-out visitor calling `report_position` gets "Sign in first" from the function. Its execute right was left as is: no migration change in this phase.

**Phase 13 choices (Claude, within the approved plan)**
- Events keep ids, statuses, places and Rwf, never names, phone numbers, incident text or GPS. Kept 365 days by default (an Ops setting, 30 to 730).
- The export replaces riders, drivers and trips with keyed codes, so patterns survive but nobody can be named from the file. Firms keep their ids (they are businesses). Platform admins only.
- AI suggestions only ever fill a box or show a comparison. A person clicks to ask and clicks again to use, and still saves or approves themselves.
- The help assistant has an interface but no screen spot yet: riders and drivers have no help screen to put it on.

**Driver dashboard and automatic offers (Lionel, 2026-11-20 19:15)**
- Driver app gets a Trips tab: Incoming (open offers and scheduled rides given to the driver), Current, Past (completed and cancelled, with fare, rating and tip).
- Earnings shows Fares and Tips apart, for today, this week and this month, with a tip history. The driver marks a tip "Received".
- Ops and firm admins see tips per driver, read-only.
- Automatic offers replace manual-only dispatch, in Supabase mode too: a "now" booking goes to the best driver (nearest by GPS, zone as fallback, preferences, heading home, favourites), 20 seconds each, the next driver after a decline or expiry, the Ops queue after 3 tries.
- Ops can watch, take over, or switch automatic offers off per firm or for everyone in Settings. Scheduled rides still go through Dispatch.
- Every offer notifies the driver with sound.

**Automatic offer choices (Claude, within that approval)**
- A rider's favourite goes first only when no more than 2 km farther than the nearest driver, so a favourite far away never slows a pickup.
- A driver never gets the same trip twice. When no driver is free, the trip waits and is offered as soon as one comes online (checked every 5 seconds); waiting does not use up a try.
- When a person assigns, reassigns or taps "Take over", automatic offers stop for that trip. Switches and "Take over" are for platform admins.
- After 3 tries, platform admins get a "Needs a driver" notice and the card says so.
- The sample trips already in the data were dispatched by people, so automatic offers leave them alone.

## 2026-11-21

**Part 1, trip PIN (approved by Lionel 2026-11-21)**
- One PIN per trip, made at booking, never re-made; the database blocks any change. It shows from booking until the trip starts, in Trips and in the "Driver on the way" notice.
- Automatic offers move a trip only while nobody has accepted. After accept, only an Ops reassign changes the driver; the database refuses anything else.

**Choices (Claude, within that approval)**
- While a new driver is being asked, the rider still sees that driver's card, with the heading "Finding another driver", so nothing jumps when they accept.
- The PIN is also in the push text of "Driver on the way", as asked. It can show on a locked phone screen.
- After a refresh or app restart, the rider app opens the trip that is still going, instead of the home screen.

## 2026-12-07

**Steps 2 to 10 (approved by Lionel 2026-12-07)**
- Flyt is no longer a demo. Every demo helper and demo or sample word leaves the screens; features stay. Local data mode stays for running Flyt on a PC.
- The 25 to 27 Nov edits on his PC are stashed ("edits 25-27 Nov, not kept"), not kept.

**Choices (Claude, within that approval)**
- With local data, a staff sign-in code is any 6 digits (as the customer and driver codes were) until Step 3b brings passwords. Platform admins have no authenticator step with local data, because it needs Supabase Auth.
- Receipt "Download" opens the browser's print dialog, where the customer can save a PDF. No new service.
- Unplayed sample drivers going offline, and start data for every test account, come with Steps 3b and 6, where sign-in and offers change.


**Steps 3b, 9 and 10 plan approved (Lionel, 2026-12-07)**, all 9 decisions as recommended, plus:
- Email: Supabase's built-in sender now, "confirm your email" off. It is a setting, not code: on again once Brevo SMTP (free) is set. Staff invites, company approval emails and password resets need Brevo before the pilot.
- Step 9: "Void trip" for platform admins (completed trips and any trip on a receipt or invoice): reason, record kept and marked void, off totals and payouts, credit line on the next invoice, Ops flag "EBM credit note needed". Never archived or deleted.
- Step 10: Flyt Ltd (flyt_direct) has its own "VAT registered" setting; sole drivers' receipts show Flyt Ltd as the issuer.

**Step 3b choices (Claude, within that approval)**
- Phone numbers stay one per account although they are not verified. Someone could type another person's number; that person then writes to support. Checked by phone later if SMS is ever turned on.
- Only a session opened with an email code links a staff invite or a driver a firm added. This closes the gap "confirm your email off" opens.
- Company join codes are no longer offered at sign-up ("no company field"); company links come with Step 10's email invites.
- Firm admins approve their own drivers (the business model: "approved by firm admin or platform admin"); before, only platform admins could.
- Local data shows the 6-digit code in the on-screen message, because it sends no email. Supabase always emails it.

**Step 4 choices (Claude, within the approved decisions)**
- Border source: geoBoundaries could not be downloaded from the build machine, so the border is the OpenStreetMap one (ODbL, credit already on the map), via the npm package @geo-maps/countries-land-10m. Simplified to about 55 m: 1,691 points instead of "a few hundred", for accuracy at Rubavu/Goma. Lakes inside Rwanda count as inside; Lake Kivu does not.
- Every trip still stores the nearest of our places (zones, busy areas, commute routes keep working).
- A ride shorter than 0.2 road km is refused ("Choose different pickup and drop-off places"), except hourly and daily hire.
- Airport: one end within 1.5 km of the airport. Zone prices only within 3 km of the zone's place, so a far trip cannot get a cheap zone price.
- If the address lookup fails, "Near <place>" uses our nearest place within 6 km, else the nearest district town.
- The address text is stored as the customer saw it (English, up to 200 characters).

**Step 6 choices (Claude, within the approved decisions)**
- "Seen" means: the driver app's heartbeat every 30 seconds while online, a GPS point, or going (back) online. It lives in its own table `driver_seen`, so a heartbeat does not touch the driver record or its audit history.
- A driver who has never been seen counts as unseen; going online counts as seen.
- When the offline switch turns drivers offline, the audit log shows actor "System" and reason "Not seen for 2 minutes".
- Busy-area reasons, in this order: Dispatch only (scheduled), firm off, hire firm, ride type, heading home, already offered.
- An Ops cancel tells the customer the reason; the driver (if any) is told only that Ops cancelled.
- Local data: one open Flyt tab runs the 5-second offer timer (a lock stops two tabs doing it twice). That is the most a browser-only mode can do.
- Older tests that assumed 3 tries now set 3 tries themselves; the default is 5.
