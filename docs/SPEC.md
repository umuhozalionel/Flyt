# Flyt specification

This is the spec as it stands on 2026-11-20. It started from Lionel's first brief (2026-11-19) and adds every change he approved since. The dated list of decisions is in [DECISIONS.md](DECISIONS.md).

## What Flyt is

Flyt Ltd runs a ride-booking app for Kigali, Rwanda. It links riders with the cars and drivers of RURA-licensed taxi and rental firms.

- Every ride runs under the partner firm's licence. Flyt is the link and charges the firm a platform fee.
- The rider pays the firm directly by MTN MoMo or Airtel Money merchant code, or the trip is billed to the rider's company. Flyt never holds rider money.
- The firm issues the EBM receipt for each fare. Flyt Ltd invoices each firm its fee. The app does no VAT calculation ("Tax: per EBM receipt") until RRA answers.
- Pilot: 8 to 12 weeks in Kigali, 10 to 15 cars from 2 to 3 licensed firms, 5 to 10 company clients, automatic offers for rides booked for now (approved 2026-11-20; Ops can switch them off) and Dispatch by hand for the rest. Weeks 1 to 4 use Baseline prices, weeks 5 to 8 use Test prices.
- Not in version 1 (feature flags off): motos, private owners' cars, public shared rides, cards.
- Web app first. Later it is ported to Vite + React + Capacitor for iOS and Android, so Next.js is used for routing only and all data goes through `lib/api.ts`.

## Locale

- Money in whole Rwandan francs, shown as "Rwf 4,200".
- Phones in +250 format.
- Times, "today" figures and invoice periods use Africa/Kigali time.
- Languages: English, Kinyarwanda, French. English text is written; the other two have their keys ready.
- The 10 places: Kicukiro, Remera, Kimihurura, Kacyiru, Nyamirambo, Gisozi, Nyabugogo, City Centre, Kigali Convention Centre, Kigali International Airport, with a distance table between them.

## Fares

Fares are worked out in Postgres for real trips. `lib/pricing.ts` gives the same numbers for previews, and tests prove the two match.

| Rule | Value |
| --- | --- |
| Baseline plan | Rwf 1,500 for the first km, then Rwf 1,000 per km. 5 km = Rwf 5,500 |
| Test plan | Rwf 1,200 for the first km, then Rwf 750 per km. 5 km = Rwf 4,200 |
| Under 1 km | Pays the first-km price |
| Shared commute seat | 40% of the private fare for the same distance, billed to the company. 5 km on Test = Rwf 1,680 |
| Hourly and daily hire | The firm's own rate times hours or days |
| Airport transfer | Fixed price for the zone at the other end; the private-ride formula where no zone price is set |
| Platform fee | Set per firm: 10%, 12% (default) or 15%, paid by the firm. Rwf 4,200 at 12% = Rwf 504 fee, firm keeps Rwf 3,696 |
| Rounding | Half up, to whole Rwf |

One plan is active at a time. Plans, the shared-seat share, airport zones and fees are edited on Ops > Pricing. The fare is fixed at booking.

## Roles

- **Rider**: books and pays, sees only their own trips.
- **Driver**: belongs to one firm, sees their own offers and trips. Sees the rider's phone only from assigned to completed.
- **Platform admin** (Flyt): sees and manages everything. Only platform admins approve drivers and own the open dispatch queue.
- **Firm admin**: sees their firm's drivers, cars, documents, trips and sent invoices. Can suspend their own drivers, dispatch or reassign only trips already given to their firm, and edit their own hourly and daily rates. Sees their fee % read-only.
- **Company admin**: sees their staff, company-billed trips and shared commute seats. Never sees staff's personal MoMo or Airtel rides.

## Rider app (/rider)

1. Map-first home: full-screen live map of Kigali (MapLibre + OpenFreeMap), the rider's location if shared, free cars nearby, and a "Where to?" bottom sheet. Signed-out riders can browse cars and prices; sign-in is asked only at booking.
2. Sign-in (Step 3b): email and password on /rider/sign-in; sign-up asks name, email, phone (not verified), password and consent. No SMS.
3. Book: pickup and drop-off as exact points anywhere in Rwanda (map pin, GPS or quick picks; address from OpenStreetMap or "Near <place>"), ride types with the upfront fixed price and ETA (Private, Airport, Hourly, Daily, and Shared commute for company riders), Now or Schedule, payment (MoMo, Airtel Money, Company account).
4. Finding a car, then the driver card: name, rating, car, plate, firm name and RURA licence, ETA, Call, Cancel with a reason.
5. Live trip: status steps, map, trip PIN (shown only from driver accepted until the trip starts), share-trip link, chat, SOS (emergency number and "Notify Flyt operations").
6. Trip complete: fare summary, the firm's merchant codes with copy buttons and "I have paid", or "Billed to [company]"; rating with tags and comment; optional MoMo tip.
7. Receipt issued by the firm: firm name and TIN, receipt number, date, route, distance, amount, "Tax: per EBM receipt".
8. Trips: upcoming, past, cancelled, and trip detail.
9. Account: profile, saved places, payment methods, company account, verified badge, language, emergency contacts, notifications, help, terms and privacy, sign out.
10. Empty, loading and error states on every screen, and an offline page.

## Driver app (/driver)

1. Sign-in by phone code; firm name shown after.
2. Home: map with a big Go online button, today's fares and trips, busy areas, bonus progress, document warnings, and the note to keep Flyt open while online.
3. Job offer: full-screen card with pickup, drop-off, distance, fare, ride type, rider rating; Accept or Decline with a countdown set in Ops > Settings (2:40 by default, shown as m:ss), sound and vibration.
4. Trip flow: navigate to pickup (Google Maps link), I've arrived, enter the rider's PIN to start, end trip; rider first name, Call (only while active), chat, SOS.
5. After the trip: payment status and confirmation; rate the rider.
6. Earnings: today, this week, this month, labelled "Fares", with the note that pay comes from the firm.
7. Documents: each required document with expiry and status; upload to private storage.
8. Profile and settings: details, car, firm, preferences (ride types, heading-home area), tips opt-in and MoMo number, language, notifications, help.

A driver cannot go online with an expired, missing or rejected document.

## Flyt Operations (/ops)

Overview, Dispatch, Trips, Firms, Drivers, Cars, Riders, Companies, Shared commutes, Pricing, Invoices, Pilot report, Incidents, Settings, and a live fleet map. Dispatch is the main pilot screen: waiting and scheduled requests with suggested drivers, Assign, Reassign, Cancel. Trip detail shows the timeline, map, fare split (fare, Flyt fee, firm keeps), payment, receipt, ratings and incidents.

## Company portal (/company)

Overview (trips and spend this month), staff (add, remove, invite by phone or join code), trips, monthly invoices, shared commute routes and who rides each, chat with drivers on company-billed trips.

## Extras (approved 2026-11-19)

Notification centre and browser notifications (each type can be muted), trip PIN, rider-driver chat (active trip only, no phone numbers), company admin-driver chat, favourite driver, driver preferences, busy areas, live trip-sharing link (expires at trip end), lost and found (reopens chat for 24 hours), driver bonuses (tracking only, off by default), reward points (1 per Rwf 1,000, no redemption), opt-in MoMo tips straight to the driver (cap Rwf 10,000, number shown for 24 hours), verified badge for company riders.

## Invoices

- Flyt Ltd fee invoices to firms and monthly company invoices, by Kigali calendar month.
- The current month is a draft that refreshes until it is sent. Sent invoices never change.
- A change after an invoice is sent goes into the next month's invoice as an adjustment line.

## Pilot report

Trips per car per day, fares per car per day, riders who book again within 30 days, seats filled per shared trip, average wait, cancellation rate, receipts issued, incidents, Baseline weeks against Test weeks.

## Hosting

Not deployed yet. `netlify.toml` still builds on local data, which has no badge since Step 2, so nothing is deployed until the pilot site is set up with Supabase (see NETLIFY.md and CLOUD.md).

## Coming next (approved 2026-11-20)

- Phase 9: admin email sign-in with a 6-digit code (authenticator app required for platform admins), team management, every setting managed from Ops, audit log, system health page, CSV exports.
- Phase 10: live driver GPS while online or on a trip.
- Phase 11: design system, UX and accessibility pass.
- Phase 12: cloud readiness and the final check.
- Phase 13: AI-ready foundations (events, anonymised export, AI interface switched off).
