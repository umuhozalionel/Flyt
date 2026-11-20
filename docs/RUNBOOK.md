# Pilot runbook

How to run Flyt day to day during the pilot. Everything here is done in Flyt Operations (`/ops`). From Phase 9 on, nothing in this runbook needs SQL or the Supabase console. Until Phase 9 is done, editing a firm after it is added, changing places and some settings still need a developer.

## Before the pilot starts

1. The cloud Supabase project is set up ([CLOUD.md](CLOUD.md)), and `npm run cloud:check` passes.
2. The real emergency number is set (`NEXT_PUBLIC_EMERGENCY_NUMBER`). Until then, the SOS screen shows a sample number with a note.
3. Each partner firm is added under **Firms**, with its RURA licence number and expiry, TIN, MoMo and Airtel merchant codes, and fee (10, 12 or 15%).
4. Each car and driver is added. Their documents are uploaded by the driver and approved under **Drivers** and **Cars**. Approval is refused while any document is expired, missing or rejected.
5. Company clients are added under **Companies**, with their join codes. Shared commute routes go under **Shared commutes**.
6. **Pricing**: the Baseline plan is active for weeks 1 to 4. Check the airport zone prices.

## Every day

| When | Where | What to do |
| --- | --- | --- |
| Start of day | Overview | Check the alerts: documents expiring within 30 days, requests waiting, open incidents |
| All day | Dispatch | Assign each waiting request to a suggested driver. Offers expire after 20 seconds, and a declined or expired offer goes back to the queue. Reassign if a driver is late |
| All day | Dispatch | Check scheduled rides in the next hour have a driver |
| As they come | Incidents | Open each new incident (SOS, complaint, damage, lost item), add notes and set the status. Safety first: call the rider or driver |
| End of day | Trips | Look for trips with payment "pending" or "failed" and follow up with the firm |

Auto-assign does not exist in the real app. The pilot tests manual dispatch.

## Every week

- **Drivers / Cars**: renew documents that are about to expire. Drivers are told at 30 and 7 days.
- **Pilot report**: check trips per car per day, wait times and cancellations.

## Week 5: switch to Test prices

On **Pricing**, make the Test plan active. New bookings use it at once. Trips already booked keep their fixed fare. The Pilot report compares Baseline weeks with Test weeks.

## Every month

1. **Invoices**: the current month is a draft that refreshes until you send it.
2. On the first working day of the new month, check last month's drafts, then send the firm fee invoices and the company invoices.
3. Mark them paid when the money arrives.
4. Sent invoices never change. A correction (for example a fare corrected later) goes into the next month as an adjustment line.

## Suspending a driver

On **Drivers**, choose Suspend and give a reason. If the driver is on a trip, the suspension takes effect when the trip ends, and Ops shows that. A firm admin can suspend only their own drivers, and only platform admins can approve again.

## If something goes wrong

| Problem | What to do |
| --- | --- |
| A rider is in danger (SOS) | Call the emergency number and the driver at once. The SOS incident shows the trip and the driver |
| The map shows a plain map without streets | The map tiles are not loading. Booking still works. Check again later |
| Notifications stop | Check the push settings (from Phase 9, the System health page shows this) |
| A firm's licence expires | Set the firm to "pending licence" or "suspended" under Firms (the edit form arrives in Phase 9). A firm that is not active gets no trips |

## Support

The support and contact email in the app is set once, as `SUPPORT_EMAIL` in `lib/config.ts`.
