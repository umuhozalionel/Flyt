# Test accounts

For testing on your own computer only. These accounts never appear in the app, and none of them exist in a cloud project (the seed is never pushed).

## How to sign in (Step 3b)

Everyone signs in with **email and password**. No SMS.

- **Email**: `<id>@flyt.test`, using the Id column below. For example `rider-1@flyt.test`, `driver-4@flyt.test`, `admin-2@flyt.test`.
- **Password**: `flyt-dev-only` for every test account.

| Who | Page |
| --- | --- |
| Customers | `/rider/sign-in` (new customers: `/rider/sign-up`) |
| Drivers | `/driver/sign-in` (new drivers: `/driver/sign-up`) |
| Staff (Ops and company portal) | `/staff/sign-in` (opening `/ops` or `/company` signed out goes there) |

This works the same with **local data** (`npm run dev` or `npm run start:local` with no `.env.local`) and with **local Supabase** (`npx supabase start`, `.env.local` from `.env.example`).

**First time or forgot password?** gives a 6-digit code by email, then you choose a password. It is how invited staff and drivers a firm added sign in the first time (the code proves the email is theirs).
- Local data sends no email: the code is shown in the message on screen.
- Local Supabase: the code is in the local inbox at http://127.0.0.1:54324.

**Platform admins** (admin-1, admin-owner) also need an authenticator app with Supabase: after the password, scan the QR code once, then type its code. Local data has no authenticator step.

**Lionel's own row** (admin-owner, Muhozalionel@gmail.com) has no password in the start data: use **First time or forgot password?** with that email.

Local data keeps everything in this browser. To start again: sign in to Ops as a platform admin, then **Settings > System > Reset data**. Local data saved before Step 3b is upgraded in place (nothing is lost; accounts are added).

Local data has no server: while any Flyt tab is open in this browser, one of them runs the offer timer every 5 seconds (offers that run out move on, unseen drivers are skipped). With every Flyt tab closed, nothing moves until one is opened again.

Company start data (one pending and one approved company) comes with Step 10.

## Staff

| Name | Role | Email | Phone | Id |
| --- | --- | --- | --- | --- |
| Ange Uwimana | platform admin | admin-1@flyt.test | +250 788 200 001 | admin-1 |
| Jean Paul Mugenzi | firm admin, Kigali City Cabs Cooperative | admin-2@flyt.test | +250 788 200 002 | admin-2 |
| Odette Nyiransabimana | firm admin, Imena Mobility Rentals | admin-3@flyt.test | +250 788 200 003 | admin-3 |
| Solange Mutesi | company admin, Akagera Group | admin-4@flyt.test | +250 788 600 101 | admin-4 |
| Olivier Ndayisaba | company admin, Kivu Health Network | admin-5@flyt.test | +250 788 600 102 | admin-5 |
| Lionel Umuhoza | platform admin | Muhozalionel@gmail.com |  | admin-owner |

## Drivers

Status is how the start data begins. Drivers on a seeded trip start on_trip; every other driver starts offline, so tap **Go online** in the driver app to receive offers.

| Name | Firm | Phone | Approval | Status at start | Id |
| --- | --- | --- | --- | --- | --- |
| Emmanuel Karemera | Kigali City Cabs Cooperative | +250 788 330 110 | approved | on_trip | driver-1 |
| Grace Uwamahoro | Kigali City Cabs Cooperative | +250 788 330 111 | approved | offline | driver-2 |
| David Nkurunziza | Kigali City Cabs Cooperative | +250 788 330 112 | approved | on_trip | driver-3 |
| Beatrice Mukamana | Kigali City Cabs Cooperative | +250 788 330 113 | approved | offline | driver-4 |
| Samuel Bizimana | Kigali City Cabs Cooperative | +250 788 330 114 | approved | on_trip | driver-5 |
| Claudine Nyirahabimana | Kigali City Cabs Cooperative | +250 788 330 115 | pending | offline | driver-6 |
| Joseph Ntwari | Imena Mobility Rentals | +250 788 330 116 | approved | on_trip | driver-7 |
| Florence Mukashyaka | Imena Mobility Rentals | +250 788 330 117 | approved | offline | driver-8 |
| Theogene Sibomana | Imena Mobility Rentals | +250 788 330 118 | approved | on_trip | driver-9 |
| Agnes Uwizeye | Imena Mobility Rentals | +250 788 330 119 | approved | offline | driver-10 |
| Robert Kayitare | Imena Mobility Rentals | +250 788 330 120 | approved | offline | driver-11 |
| Marie Claire Umutesi | Imena Mobility Rentals | +250 788 330 121 | suspended | offline | driver-12 |
| Innocent Habineza | Flyt Ltd (sole driver, own car RAF 512 N) | +250 788 330 122 | pending (owner's permission missing) | offline | driver-13 |

Sole drivers work under **Flyt Ltd**'s own firm record, which stays pending until Flyt Ltd has its RURA licence. While the `privateOwnerCars` flag is off, Flyt Ltd, driver-13 and car-13 are hidden in Ops and on the driver sign-up page. driver-13 can still sign in and sees "Waiting for approval".

## Customers

| Name | Phone | Company | Id |
| --- | --- | --- | --- |
| Aline Mukamana | +250 788 410 301 | Akagera Group | rider-1 |
| Eric Niyonzima | +250 788 410 302 | Akagera Group | rider-2 |
| Diane Uwase | +250 788 410 303 | Akagera Group | rider-3 |
| Patrick Habimana | +250 788 410 304 | Kivu Health Network | rider-4 |
| Jeanine Ingabire | +250 788 410 305 | Kivu Health Network | rider-5 |
| Yves Nshimiyimana | +250 788 410 306 | Kivu Health Network | rider-6 |
| Chantal Uwera | +250 788 410 307 | Imanzi Technologies | rider-7 |
| Jean Bosco Hakizimana | +250 788 410 308 | Imanzi Technologies | rider-8 |
| Grace Iradukunda | +250 788 410 309 | Imanzi Technologies | rider-9 |
| Thierry Mugabo | +250 788 410 310 | Rwanda Creative House | rider-10 |
| Sandrine Umuhire | +250 788 410 311 | Rwanda Creative House | rider-11 |
| Kevin Ishimwe | +250 788 410 312 | Rwanda Creative House | rider-12 |
| Vestine Nyiraneza | +250 788 410 313 |  | rider-13 |
| Alain Rukundo | +250 788 410 314 |  | rider-14 |
| Esther Mukeshimana | +250 788 410 315 |  | rider-15 |
| Innocent Twagirayezu | +250 788 410 316 |  | rider-16 |
| Liliane Uwamariya | +250 788 410 317 |  | rider-17 |
| Emmanuel Gatete | +250 788 410 318 |  | rider-18 |
| Josiane Mukandayisenga | +250 788 410 319 |  | rider-19 |
| Pacifique Niyitegeka | +250 788 410 320 |  | rider-20 |
| Beatrice Uwimana | +250 788 410 321 |  | rider-21 |
| Fiston Irakoze | +250 788 410 322 |  | rider-22 |
| Nadine Umubyeyi | +250 788 410 323 |  | rider-23 |
| Claude Munyaneza | +250 788 410 324 |  | rider-24 |
| Gloria Ingabire | +250 788 410 325 |  | rider-25 |
| Didier Bizimungu | +250 788 410 326 |  | rider-26 |
| Ange Mukarukundo | +250 788 410 327 |  | rider-27 |
| Samuel Kamanzi | +250 788 410 328 |  | rider-28 |
| Delphine Nyirahabimana | +250 788 410 329 |  | rider-29 |
| Moses Habyarimana | +250 788 410 330 |  | rider-30 |
