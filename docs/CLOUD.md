# Move Flyt to a cloud Supabase project

Do these steps once, on your PC, from the `F:\Typescript\Flyt` folder, when the pilot is close. Until then the local Supabase is enough. You create every account yourself. Supabase's free plan is enough for the pilot.

Every command here was checked on the local copy (Phase 12): the migrations build the database from empty, `npm run cloud:check` passes, and `npm run cloud:config-push` refuses while local test codes are present. The cloud steps themselves can only be done by you, in your accounts.

## What you need

- Node.js 20.9 or later, and the repo with `npm install` done.
- A GitHub account, used to sign up to Supabase.
- About 45 minutes. Section 6 is skipped for the pilot (no SMS).

## 1. Create the project (in the browser)

1. Open **supabase.com** and **Sign in with GitHub**.
2. Create an organisation on the **Free** plan. If Supabase asks for a card, stop: that is a paid plan.
3. Tap **New project**:
   - Name: `flyt`
   - Database password: tap **Generate**, and keep it in your password manager.
   - Region: the closest is a European one, such as Frankfurt. Supabase has no African region; see "Needs Lionel" below.
4. Wait about 2 minutes for the project to start.
5. Open **Project Settings**, then **API Keys** (or **API**), and note:
   - the **Project URL**, `https://<project ref>.supabase.co`;
   - the **anon public** key (newer projects call it the **publishable** key, starting `sb_publishable_`);
   - the **project ref**, the part of the URL before `.supabase.co`.

Never copy the **service_role** key (newer projects: **secret** key, `sb_secret_`) into the app, `.env.local` or the hosting settings. `npm run cloud:check` refuses it.

## 2. Link and push the database

```bash
npx supabase login
npx supabase link --project-ref <your project ref>
npm run cloud:check
npx supabase db push
```

- `cloud:check` reads your settings and `.env.local`. It blocks local data against a cloud project and any secret key in a `NEXT_PUBLIC_` setting.
- `db push` applies every file in `supabase/migrations`, in order. It creates the tables, the access rules (RLS), the document storage bucket, the scheduled jobs (automatic offers and offer timeouts every 5 seconds, reminders every minute, GPS clean-up daily at 01:15 UTC, events clean-up daily at 01:30 UTC) and adds Lionel (Muhozalionel@gmail.com) as the first platform admin.
- The seed (`supabase/seed.sql`) is sample data, and it is **not** pushed. The cloud database starts empty: add firms, drivers, cars and places in Ops.
- Never run `npx supabase config push` on its own: it would copy the local test sign-in codes. Section 4 sets sign-in in the dashboard instead. If you ever need a config push, use `npm run cloud:config-push`, which refuses while test codes are in `supabase/config.toml`.

Check it: in the dashboard, **Database**, then **Tables**, shows `trips`, `drivers`, `driver_positions` and the rest. **Integrations**, then **Cron**, shows the jobs `flyt-auto-offers`, `flyt-reminders`, `flyt-gps-cleanup` and `flyt-events-cleanup`.

## 3. Sign-in settings

1. **Authentication**, then **URL Configuration**: set **Site URL** to the pilot site's address (section 7). Until it exists, leave the default.
2. **Authentication**, then **Sign In / Providers**:
   - **Email**: on. **Confirm email**: **off for now** (Step 3b). It is a setting, not code: turn it **on** once Brevo SMTP is set up (step 5). The app works either way; with it on, sign-up says "Check your email" and the account is finished at the first sign-in.
   - **Minimum password length**: **8** (under **Email**, or **Auth**, then **Passwords**).
   - **Phone**: leave off. Phone sign-in is behind the `phoneSignIn` flag, off, with nothing on screen (no SMS provider).
3. **Authentication**, then **Email Templates**. In both **Magic Link** and **Confirm signup**, set the subject to `Your Flyt code` and paste the body from `supabase/templates/sign-in-code.html`. It shows the code with `{{ .Token }}`, not a link. The same code is used for a staff member's first sign-in and for "First time or forgot password?".
4. **Authentication**, then **Multi-Factor**: turn **Authenticator app (TOTP)** on for enrolment and verification. It is free on every plan. Leave phone MFA off (paid).
5. **Email sender.** Supabase's built-in sender is for testing: it sends only to the project's own team members, a few emails an hour (about 2), with no delivery promise. Flyt is built on it for now. **Before the pilot**, staff invites, company approval emails and password resets all need the **free Brevo SMTP** (300 emails a day on Brevo's free plan): **Project Settings**, then **Authentication**, then **SMTP**, with Brevo's host, port, login and SMTP key. Then turn **Confirm email** on (step 2). See "Needs Lionel".

## 4. First sign-in to Ops

1. Run Flyt against the cloud project (section 7, or locally with `.env.local`).
2. Open `/staff/sign-in`, choose **First time or forgot password?**, enter Muhozalionel@gmail.com, then type the 6-digit code from the email and choose your password. After that you sign in with email and password.
3. Tap **First time? Set up your authenticator app**, scan the QR code with the app, and type its code. Without this step a platform admin sees nothing.
4. Add the team in **Settings**, then **Team**, with **Invite by email**. Each person opens `/staff/sign-in`, chooses **First time or forgot password?** and sets a password with the code sent to that email: the code proves the email is theirs, and that is what links the invite. Signing up anywhere else with the same email gives no staff access. Firm admins need no authenticator app.
5. Open **System health**: the database and scheduled jobs should be green. Notifications show "Not set up" until section 5.

Locally, codes go to the local mail inbox at http://127.0.0.1:54324 (Mailpit), so no SMTP is needed there.

## 5. Push notifications

1. Make a key pair:

   ```bash
   npx web-push generate-vapid-keys
   ```

2. Set the function secrets (one line):

   ```bash
   npx supabase secrets set VAPID_PUBLIC_KEY=<public key> VAPID_PRIVATE_KEY=<private key> VAPID_SUBJECT=mailto:Muhozalionel@gmail.com PUSH_WEBHOOK_SECRET=<a long random text>
   ```

3. Deploy the function:

   ```bash
   npx supabase functions deploy push
   ```

4. In Ops, open **Settings**, then **Notifications**, tap **Edit**, and enter:
   - the function address: `https://<project ref>.supabase.co/functions/v1/push`;
   - the same `PUSH_WEBHOOK_SECRET`.

   No SQL is needed. **System health** then shows notifications as set up.
5. Put the VAPID **public** key in the site settings as `NEXT_PUBLIC_VAPID_PUBLIC_KEY` (section 7). The private key stays only in the function secrets.
6. Test it once the SMS provider is on (section 6):
   1. On your phone, open the pilot site, sign in as a driver, tap the bell, then **Turn on browser notifications**, and allow them. Go online.
   2. On a computer, book a trip as a rider, then in Ops **Dispatch** assign it to that driver.
   3. Within a few seconds the phone shows **New trip offer**. If it doesn't: **Edge Functions**, then **push**, then **Logs** in the dashboard shows why.

## 6. Customer and driver sign-in (nothing to set up)

Customers and drivers sign in with email and password (Step 3b), on `/rider/sign-in` and `/driver/sign-in`. Nothing extra is needed beyond section 3.

Phone sign-in by SMS code is kept in the code behind the `phoneSignIn` flag in `lib/config.ts`, which is off, and nothing on screen offers it. Turning it on later needs a paid SMS provider (**Authentication**, then **Phone**), and never test phone numbers or fixed codes in the cloud project: code `123456` is for local Supabase only.

## 7. The pilot site

Set these in the pilot site's hosting settings (or `.env.local` for a local test against the cloud):

| Setting | Value |
| --- | --- |
| `NEXT_PUBLIC_DATA_SOURCE` | `supabase` |
| `NEXT_PUBLIC_SUPABASE_URL` | the Project URL |
| `NEXT_PUBLIC_SUPABASE_ANON_KEY` | the anon public (publishable) key |
| `NEXT_PUBLIC_VAPID_PUBLIC_KEY` | the VAPID public key |
| `NEXT_PUBLIC_EMERGENCY_NUMBER` | the real emergency number for SOS |

Then run `npm run cloud:check` once more with those values in `.env.local`.

The public Netlify sample stays on `mock`. Note: `netlify.toml` fixes `NEXT_PUBLIC_DATA_SOURCE = "mock"` for every site built from this repo, and settings in that file win over the Netlify dashboard. So a pilot site on Netlify needs one small repo change first (see "Needs Lionel").

## 8. Final check on the cloud project

- [ ] `/ops` sign-in with email code and authenticator app works; **System health** is all green.
- [ ] A firm, a car and a driver added in Ops; the driver approved after their documents.
- [ ] Rider sign-in by SMS, a booking, Dispatch assigns, the driver accepts, the trip completes, a receipt shows.
- [ ] The driver's phone shows the GPS note when online; Ops' live map shows the car.
- [ ] A push notification arrives (section 5).
- [ ] A firm admin sees only their own firm's drivers and trips.

## Keeping it safe

- **Free plan pause**: Supabase pauses a free project after about a week with no activity. Open the dashboard and tap **Restore** if that happens; the data is kept.
- **Backups**: check what your plan includes under **Database**, then **Backups**, before real riders use it.
- **Schema changes** after launch: add a new migration file and run `npx supabase db push` again. Never edit a migration that is already pushed.
- **Address lookup (Step 4)**: the customer app asks public OpenStreetMap Nominatim for the address of a picked point. No account and no cost, but its rules apply: at most 1 request a second (the app keeps to it), results cached, OSM credit shown (it is). It is meant for light use and can be withdrawn; if it fails, the app shows "Near <place>" and booking still works. For heavy use, a self-hosted Nominatim (paid, later).
- **Keys**: only the anon public key is in the app. The service_role key is used only inside Supabase (the push function gets it automatically).

## Needs Lionel before the pilot

- **Brevo SMTP (free)** before the pilot: staff invites, company approval emails and password resets all need it. Supabase's built-in sender only reaches the project's team members, about 2 emails an hour. Once it is set, turn **Confirm email** back on (section 3).
- **SMS provider**: not needed now. Sign-in is email and password for everyone; phone sign-in stays off behind the `phoneSignIn` flag. Paid, later.
- **Legal check**: personal data and GPS data stored outside Rwanda (Supabase region). Rwanda's data protection law has rules on storing personal data abroad.
- **Real emergency number** for the SOS button.
- **AI provider** (Phase 13): none is chosen and all AI flags are off. Picking one means its cost, and a legal check on sending (redacted) data to a service abroad.
- **Pilot site host**: on Netlify, either a second site that builds a `pilot` branch with its own `netlify.toml`, or moving `NEXT_PUBLIC_DATA_SOURCE` out of `netlify.toml` into the sample site's dashboard settings. Recommended: the second option, because there is one branch to maintain. Both are your call.
