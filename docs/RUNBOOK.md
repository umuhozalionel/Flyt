# Pilot runbook

How to run Flyt day to day during the pilot. Everything here is done in Flyt Operations (`/ops`). Nothing in this runbook needs SQL or the Supabase console.

## Before the pilot starts

1. The cloud Supabase project is set up ([CLOUD.md](CLOUD.md)), and `npm run cloud:check` passes.
2. The real emergency number is set (`NEXT_PUBLIC_EMERGENCY_NUMBER`). Until then, the SOS screen shows a sample number with a note.
3. Each partner firm is added under **Firms**, with its RURA licence number and expiry, TIN, MoMo and Airtel merchant codes, and fee (10, 12 or 15%).
4. Each car and driver is added. Their documents are uploaded by the driver and approved under **Drivers** and **Cars**. Approval is refused while any document is expired, missing or rejected.
5. Company clients are added under **Companies**, with their join codes. Shared commute routes go under **Shared commutes**.
6. **Pricing**: the Baseline plan is active for weeks 1 to 4. Check the airport zone prices.

## Signing in and the team

- Sign in at `/ops` with your work email and the 6-digit code it receives. Platform admins also enter the code from their authenticator app.
- **Settings** (platform admins): invite a team member by email, choose their role (platform admin, firm admin or company admin) and their firm or company, or edit them later.
- **Turn off** ends a person's access at once and signs them out. Their history stays. **Turn on** gives it back. Nobody can turn off their own access, and Flyt always keeps at least one active platform admin.

## Changing things in Ops

| What | Where |
| --- | --- |
| A firm's details, fee, rates or status | Firms, open the firm, **Edit firm** (platform admins) |
| A driver's name, phone, zone or car | Drivers, open the driver, **Edit**. A driver on a trip keeps their car until it ends |
| A car's details, or taking it out of service | Cars, open the car, **Edit** |
| A company's details, status or join code | Companies, open the company, **Edit**. A new join code stops the old one at once |
| Commute routes | Shared commutes, **Add route** or **Edit** |
| Places riders can pick, and distances between them | **Places**. A changed distance affects new trips only |
| Notifications set-up | Settings, **Notifications** |
| Who changed what | **Audit log**: money, prices, roles, approvals and suspensions, with who and when. Nobody can edit it |
| GPS road factor | Settings, **GPS road factor** (1.0 to 2.0). Straight-line km to a pickup times this = road km. Start at 1.3; after the pilot, compare with real trips and adjust |
| A driver's route on a trip | Trips, open the trip, **Driver's route** (CSV). Kept 30 days, for incidents |
| Is everything running | **System health**: database, database version, scheduled jobs, notifications, map tiles and recent errors |

## Every day

| When | Where | What to do |
| --- | --- | --- |
| Start of day | Overview | Check the alerts: documents expiring within 30 days, requests waiting, open incidents |
| All day | Dispatch | Rides booked for now are offered automatically (try 1 to 3 shows on the card). Assign by hand what waits in the queue: scheduled rides, and trips no driver took after 3 automatic offers. "Take over" stops automatic offers for one trip. Reassign if a driver is late |
| All day | Dispatch | Check scheduled rides in the next hour have a driver |
| As they come | Incidents | Open each new incident (SOS, complaint, damage, lost item), add notes and set the status. Safety first: call the rider or driver |
| End of day | Trips | Look for trips with payment "pending" or "failed" and follow up with the firm |

Automatic offers (approved 2026-11-20) can be switched off for everyone or per firm in **Settings**, then **Automatic offers**. Off means every trip is assigned by hand. The sample-mode demo toggle ("accept for the driver") still exists only with sample data.

## Every week

- **Drivers / Cars**: renew documents that are about to expire. Drivers are told at 30 and 7 days.
- **Pilot report**: check trips per car per day, wait times and cancellations. **Download CSV** saves the figures.
- **Audit log**: skim the week's changes to fees, prices and roles.

## Week 5: switch to Test prices

On **Pricing**, make the Test plan active. New bookings use it at once. Trips already booked keep their fixed fare. The Pilot report compares Baseline weeks with Test weeks.

## Every month

1. **Invoices**: the current month is a draft that refreshes until you send it.
2. On the first working day of the new month, check last month's drafts, then send the firm fee invoices and the company invoices.
3. Mark them paid when the money arrives.
4. For RRA and RURA: on **Invoices**, **Fee invoices CSV** and **Company invoices CSV**; on **Trips**, **Download CSV** (filter by day first if needed). Files have whole Rwf amounts and Kigali times, and leave out rider names and phone numbers.
5. Sent invoices never change. A correction (for example a fare corrected later) goes into the next month as an adjustment line.

## Suspending a driver

On **Drivers**, choose Suspend and give a reason. If the driver is on a trip, the suspension takes effect when the trip ends, and Ops shows that. A firm admin can suspend only their own drivers, and only platform admins can approve again.

## If something goes wrong

| Problem | What to do |
| --- | --- |
| A rider is in danger (SOS) | Call the emergency number and the driver at once. The SOS incident shows the trip and the driver |
| The map shows a plain map without streets | The map tiles are not loading. Booking still works. Check again later |
| Notifications stop | Check **System health**, then Settings, **Notifications** |
| A firm's licence expires | Open the firm, **Edit firm**, and set it to "pending licence" or "suspended". A firm that is not active gets no trips |
| A driver shows in the wrong place, or not at all | Their phone shares GPS only while Flyt is open and online. Ask them to keep Flyt open and allow location. Without GPS, Flyt uses their zone |
| Someone leaves the team | Settings, **Turn off** next to their name. Their access ends at once |
| A scheduled job failed | **System health** shows the job, its last run and the error |

## Support

The support and contact email in the app is set once, as `SUPPORT_EMAIL` in `lib/config.ts`.
