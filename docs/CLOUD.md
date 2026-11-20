# Move Flyt to a cloud Supabase project

> Draft. Phase 9 (admin email sign-in) and Phase 10 (driver GPS) are included. Phase 12 completes and checks this file. Phase 12 completes this file and checks it end to end. Don't do these steps before the pilot is close: until then, the local Supabase is enough.

These steps are done once, on your PC, from the `F:\Typescript\Flyt` folder. Claude never creates accounts. Supabase's free plan is enough for the pilot.

## What you need

- Node.js 20.9 or later, and the repo with `npm install` done.
- A GitHub account, used to sign up to Supabase.
- About 30 minutes.

## 1. Create the project (in the browser)

1. Open **supabase.com** and **Sign in with GitHub**.
2. Create an organisation on the **Free** plan.
3. Tap **New project**:
   - Name: `flyt`
   - Database password: tap **Generate**, and keep it in your password manager.
   - Region: the closest is a European one, such as Frankfurt. Supabase has no African region; see "Needs Lionel" below.
4. Wait about 2 minutes for the project to start.
5. Open **Project Settings**, then **API**, and note three values:
   - the **Project URL**;
   - the **anon public** key;
   - the **project ref**, which is the part of the URL before `.supabase.co`.

Never copy the **service_role** key into the app or into `.env.local`.

## 2. Link and push the database

```bash
npx supabase login
npx supabase link --project-ref <your project ref>
npm run cloud:check
npx supabase db push
```

- `db push` applies every file in `supabase/migrations`. The seed (`supabase/seed.sql`) is sample data, and it is **not** pushed.
- Never run `npx supabase config push` on its own. It would copy the local test sign-in codes. If you need it, use `npm run cloud:config-push`, which refuses while test codes are present.

## 3. Push notifications

1. Make a key pair:

   ```bash
   npx web-push generate-vapid-keys
   ```

2. Set the function secrets:

   ```bash
   npx supabase secrets set VAPID_PUBLIC_KEY=<public key> VAPID_PRIVATE_KEY=<private key> VAPID_SUBJECT=mailto:Muhozalionel@gmail.com PUSH_WEBHOOK_SECRET=<a long random text>
   ```

3. Deploy the function:

   ```bash
   npx supabase functions deploy push
   ```

4. Tell the database where the function is, and give it the same secret: in Flyt Operations, open **Settings**, then **Notifications**, tap **Edit**, and enter the function address (`https://<project ref>.supabase.co/functions/v1/push`) and the same `PUSH_WEBHOOK_SECRET`. No SQL is needed. **System health** then shows notifications as set up.
5. Run one real push test. Phase 12 adds the exact steps.

## 4. Admin sign-in (email code and authenticator app)

Ops and the company portal sign in with a 6-digit code sent by email. Platform admins also confirm with an authenticator app (free, works on every Supabase plan).

1. In the Supabase dashboard, open **Authentication**, then **Sign In / Providers**, and check **Email** is on. Turn **Confirm email** on.
2. Open **Authentication**, then **Email Templates**. In both **Magic Link** and **Confirm signup**, set the subject to `Your Flyt sign-in code` and paste the body from `supabase/templates/sign-in-code.html`. It shows the code with `{{ .Token }}`, not a link.
3. Open **Authentication**, then **Multi-Factor**, and turn **Authenticator app (TOTP)** on for enrolment and verification.
4. The first platform admin is already in the database: the migration adds Lionel (Muhozalionel@gmail.com) as the owner. Sign in at `/ops` with that email, then tap **First time? Set up your authenticator app** and scan the QR code.
5. Everyone else is added in Ops under **Settings**, with **Invite by email**. They sign in with that email. No invite email is needed: the sign-in code is the invite.
6. Supabase's built-in email sender is for testing and sends only a few emails an hour. Before the pilot, set up custom SMTP under **Project Settings**, then **Authentication**, then **SMTP** (see "Needs Lionel").

Locally, the codes go to the local mail inbox at http://127.0.0.1:54324 (Mailpit), so no SMTP is needed.

GPS (Phase 10) needs no extra set-up: `db push` adds the tables, the rules and the daily clean-up job. The driver app asks for location permission when a driver goes online.

## 5. Point the app at the cloud project

In the hosting settings (or `.env.local` for a local test against the cloud), set:

| Setting | Value |
| --- | --- |
| `NEXT_PUBLIC_DATA_SOURCE` | `supabase` |
| `NEXT_PUBLIC_SUPABASE_URL` | the Project URL |
| `NEXT_PUBLIC_SUPABASE_ANON_KEY` | the anon public key |
| `NEXT_PUBLIC_VAPID_PUBLIC_KEY` | the VAPID public key |
| `NEXT_PUBLIC_EMERGENCY_NUMBER` | the real emergency number for SOS |
| `NEXT_PUBLIC_DEV_SIGNIN` | `false` (never `true` in the cloud) |

Then run `npm run cloud:check` once more.

The public Netlify sample stays on `mock`. A real pilot site is a separate deploy.

## Needs Lionel before the pilot

- **SMS provider** for rider and driver phone codes. This is paid.
- **Custom SMTP** for admin email codes. Supabase's built-in sender is for testing only and sends just a few emails an hour.
- **Legal check**: personal data and, from Phase 10, GPS data stored outside Rwanda (Supabase region). Rwanda's data protection law has rules on storing personal data abroad.
