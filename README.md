# Flyt

Flyt is a ride-booking app for Kigali, Rwanda. It links riders with the cars and drivers of RURA-licensed taxi and rental firms. The fare is shown and fixed before every trip, and riders pay the firm directly by MTN MoMo or Airtel Money, or are billed to their company. Flyt Ltd never holds rider money.

| App | Route |
| --- | --- |
| Start page | `/` |
| Rider app | `/rider` |
| Driver app | `/driver` |
| Flyt Operations | `/ops` |
| Company portal | `/company` |
| Live trip sharing | `/share` |

## Run it

Needs Node.js 20.9 or later.

```bash
npm install
npm run dev
```

Open http://localhost:3000. With no settings it runs on local data kept in the browser (`NEXT_PUBLIC_DATA_SOURCE=mock`), with no backend. Copy `.env.example` to `.env.local` to change settings. Test accounts and how to sign in: [docs/TEST_ACCOUNTS.md](docs/TEST_ACCOUNTS.md).

| Command | What it does |
| --- | --- |
| `npm run dev` | Development server |
| `npm run build` / `npm start` | Production build and serve it |
| `npm run start:local` | Build and serve in one step, so pages don't reload while you test |
| `npm run typecheck` | TypeScript check |
| `npm run lint` | ESLint |
| `npm test` | Unit tests |
| `npm run check` | Typecheck, lint, tests and build |
| `npm run test:db` | Database tests on the local Supabase (`npx supabase start`, then `npx supabase db reset` first) |
| `npm run cloud:check` | Refuses settings that must never reach a cloud project |

## Docs

- [Spec](docs/SPEC.md): what Flyt does, as it stands now
- [Architecture](docs/ARCHITECTURE.md): data flow, data sources, RLS and RPC
- [Decisions](docs/DECISIONS.md): every approved decision, dated
- [Runbook](docs/RUNBOOK.md): running the pilot day to day
- [Test accounts](docs/TEST_ACCOUNTS.md): accounts and sign-in for local testing
- [Netlify](docs/NETLIFY.md): put Flyt online from a phone
- [Cloud](docs/CLOUD.md): move to a cloud Supabase project
- [Changelog](docs/CHANGELOG.md)

## License

Proprietary. Copyright © 2026 Flyt Ltd. All rights reserved.
