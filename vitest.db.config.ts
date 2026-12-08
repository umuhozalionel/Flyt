import { fileURLToPath } from "node:url"
import { defineConfig } from "vitest/config"

// Tests against the local Supabase started with the CLI (npx supabase start, then npx supabase db reset).
// Step 12: they load the test data first and put the start data back at the end (tests/db/global-setup.ts).
try {
  process.loadEnvFile(".env.local")
} catch {
  // No .env.local: the tests fall back to the local URL and need the key in the environment.
}

export default defineConfig({
  resolve: { alias: { "@": fileURLToPath(new URL("./", import.meta.url)) } },
  test: {
    include: ["tests/db/**/*.test.ts"],
    environment: "node",
    env: { TZ: "UTC" },
    testTimeout: 60_000,
    globalSetup: ["tests/db/global-setup.ts"],
    // One file at a time: they share the database.
    fileParallelism: false,
  },
})
