# Put Flyt online with Netlify (from your phone)

> **Don't deploy yet.** `netlify.toml` still builds Flyt on **local data** in the browser (`NEXT_PUBLIC_DATA_SOURCE = mock`): no backend, nothing real is booked or paid. Since Step 2 (Dec 2026) there is no "Sample data" badge any more, so such a site would look real. Wait until the pilot site is set up with Supabase (see [CLOUD.md](CLOUD.md)).

With local data, each visitor's changes stay in their own browser. A platform admin can put everything back from **Ops > Settings > System > Reset data**.

Netlify's free plan is enough. If Netlify asks for a card at any step, stop: that is a paid plan.

## 1. Sign up with GitHub

1. Open **app.netlify.com** in your phone's browser.
2. Tap **Sign up**, then **GitHub**.
3. Sign in to GitHub if asked, and tap **Authorize Netlify**.
4. Answer Netlify's short questions. Any answers are fine.

## 2. Import the Flyt repo

1. On the Netlify home page, tap **Add new project**, then **Import an existing project**.
2. Choose **GitHub**.
3. If Flyt is not listed, tap **Configure Netlify on GitHub**, allow access to **umuhozalionel/flyt** only, and save.
4. Pick **flyt**.

## 3. Check the build settings and the data setting

Netlify reads them from `netlify.toml` in the repo, so you should see:

| Setting | Value |
| --- | --- |
| Branch to deploy | `main` |
| Build command | `npm run build` |
| Publish directory | `.next` |

The setting `NEXT_PUBLIC_DATA_SOURCE = mock` is also in `netlify.toml`. To see it in Netlify too (optional):

1. Open **Project configuration**, then **Environment variables**.
2. Tap **Add a variable**, with key `NEXT_PUBLIC_DATA_SOURCE` and value `mock`.
3. Save.

For the pilot site it becomes `supabase`, with the cloud project's settings from CLOUD.md.

## 4. Deploy

1. Tap **Deploy flyt**.
2. The first build takes about 2 to 4 minutes. When it says **Published**, tap the link (it ends in `.netlify.app`).
3. To get a nicer name, open **Project configuration**, then **Change project name** (for example `flyt-app`). The link becomes `flyt-app.netlify.app`.

Every push to `main` now deploys again by itself.

## 5. Add Flyt to your home screen

Open the link, tap **Book a ride** (`/rider`), and wait for the page to load fully.

**Android (Chrome)**
1. Tap the **⋮** menu.
2. Tap **Add to Home screen** or **Install app**, then **Install**.

**iPhone (Safari)**
1. Tap the **Share** button.
2. Tap **Add to Home Screen**, then **Add**.

Flyt opens full screen from its icon. Without a connection, it shows the offline page instead of an error.

## Quick checks on the hosted link

- [ ] The start page shows **Book a ride**, **Drive with Flyt** and **Install the app**.
- [ ] The rider map shows Kigali streets with moving cars. A plain map with place names also works: it means the street tiles did not load, and booking still works.
- [ ] Signed in to Ops as a platform admin, **Settings > System > Reset data** reloads the start data.
- [ ] After adding it to the home screen, turn on airplane mode and open a page you haven't visited: the offline page shows.

## If the build fails

- In Netlify, open **Deploys**, then tap the failed deploy to see the log.
- Most failures are a wrong Node version. `netlify.toml` asks for Node 22.
- Copy the last 20 lines of the log and send them with your question.
