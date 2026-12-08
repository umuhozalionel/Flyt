import { spawnSync } from "node:child_process"
import { readFileSync } from "node:fs"
import { loadTestDataSql, restoreStartDataSql } from "../../scripts/supabase-sql"

// Step 12: the start data is small, so these tests load the larger test data (tests/fixtures/test-data.ts) into the local
// Supabase first, and put the start data back when they end. Runs psql inside the local database container (Docker).
const project = readFileSync("supabase/config.toml", "utf8").match(/^project_id\s*=\s*"([^"]+)"/m)?.[1] ?? "Flyt"

function psql(sql: string) {
  const result = spawnSync("docker", ["exec", "-i", `supabase_db_${project}`, "psql", "-U", "postgres", "-d", "postgres", "-v", "ON_ERROR_STOP=1", "-q"], { input: sql, encoding: "utf8" })
  if (result.status !== 0) throw new Error(`Could not load data into the local Supabase (is it running?): ${result.stderr || result.error?.message}`)
}

export function setup() {
  if (!process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY) return
  psql(loadTestDataSql())
  return () => psql(restoreStartDataSql())
}
