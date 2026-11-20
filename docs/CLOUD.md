# Move Flyt to a cloud Supabase project

> Draft. Phase 9 adds admin email sign-in and Phase 10 adds GPS, so their steps are added here as those phases land. Phase 12 completes this file and checks it end to end. Don't do these steps before the pilot is close: until then, the local Supabase is enough.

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

4. Tell the database where the function is, and give it the same secret. Phase 9 adds a form for this under Ops > Settings > Notifications, so no SQL is needed.
5. Run one real push test. Phase 12 adds the exact steps.

## 4. Point the app at the cloud project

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
