import { readFileSync, writeFileSync } from "node:fs"
import { join } from "node:path"
import { describe, expect, test } from "vitest"
import { fixtureSql, placesSql, seedSql, testOtpToml } from "../scripts/supabase-sql"

// The Supabase reference data, seed and test SMS codes are generated from the app's own data.
// This test fails when they drift. To regenerate: UPDATE_SQL=1 npx vitest run tests/supabase-sync.test.ts
const root = join(__dirname, "..", "supabase")
const files = { places: join(root, "migrations", "20261119000200_places.sql"), seed: join(root, "seed.sql"), fixture: join(root, "tests", "fixtures", "test_data.psql") }
const update = process.env.UPDATE_SQL === "1"
// Git on Windows (core.autocrlf) can check files out with CRLF line ends; compare the text, not the line ends.
const read = (path: string) => readFileSync(path, "utf8").replace(/\r\n/g, "\n")

describe("Supabase files match the app data", () => {
  test("places migration", () => {
    if (update) writeFileSync(files.places, placesSql())
    expect(read(files.places)).toBe(placesSql())
  })
  test("seed.sql", () => {
    if (update) writeFileSync(files.seed, seedSql())
    expect(read(files.seed)).toBe(seedSql())
  })
  test("database test data (supabase/tests/fixtures/test_data.psql)", () => {
    if (update) writeFileSync(files.fixture, fixtureSql())
    expect(read(files.fixture)).toBe(fixtureSql())
  })
  test("every seeded phone has the local test SMS code", () => {
    const config = read(join(root, "config.toml"))
    for (const line of testOtpToml().split("\n")) expect(config).toContain(line)
  })
})
