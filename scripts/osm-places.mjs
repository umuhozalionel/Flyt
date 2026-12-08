#!/usr/bin/env node
// Search fix: loads Rwanda's named places from OpenStreetMap into our database (public.osm_places), so place search
// answers from our own data at once. Run it again to refresh.
//
//   npm run places:import                     download the Geofabrik Rwanda extract (kept 7 days) and load the local database
//   npm run places:import -- --file x.osm.pbf use a file you already have
//   npm run places:import -- --fresh          download again even if the kept copy is recent
//   npm run places:import -- --dry-run        read and count only, write nothing
//
// The database: the local Supabase (from `npx supabase status`), or FLYT_SUPABASE_URL + SUPABASE_SERVICE_ROLE_KEY for
// the cloud project. The service key is read from the environment only and never written anywhere.
// The extract (about 100-200 MB) is kept in the computer's temp folder, never in the project.
// Data © OpenStreetMap contributors, Open Database Licence (shown under the search results).
import { execSync } from "node:child_process"
import { existsSync, mkdirSync, readFileSync, statSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { readPlaces } from "./osm-places-lib.mjs"

const EXTRACT_URL = "https://download.geofabrik.de/africa/rwanda-latest.osm.pbf"
const KEEP_DAYS = 7
const BATCH = 2000
const args = process.argv.slice(2)
const flag = (name) => args.includes(name)
const option = (name) => (args.includes(name) ? args[args.indexOf(name) + 1] : undefined)
const log = (...parts) => console.log(...parts)

async function extractFile() {
  const given = option("--file")
  if (given) return given
  const dir = join(tmpdir(), "flyt-osm")
  const file = join(dir, "rwanda-latest.osm.pbf")
  if (!flag("--fresh") && existsSync(file) && Date.now() - statSync(file).mtimeMs < KEEP_DAYS * 86_400_000) {
    log(`Using the extract downloaded on ${statSync(file).mtime.toISOString().slice(0, 10)}: ${file}`)
    return file
  }
  mkdirSync(dir, { recursive: true })
  log(`Downloading ${EXTRACT_URL} ...`)
  const response = await fetch(EXTRACT_URL, { headers: { "user-agent": "Flyt place import" } })
  if (!response.ok) throw new Error(`Download failed: HTTP ${response.status}`)
  writeFileSync(file, Buffer.from(await response.arrayBuffer()))
  log(`Saved ${(statSync(file).size / 1e6).toFixed(1)} MB to ${file}`)
  return file
}

function database() {
  const url = process.env.FLYT_SUPABASE_URL
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY
  if (url && key) return { url, key }
  const env = Object.fromEntries(
    execSync("npx supabase status -o env", { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] })
      .split(/\r?\n/)
      .map((line) => line.match(/^([A-Z_]+)="?(.*?)"?$/))
      .filter(Boolean)
      .map((match) => [match[1], match[2]]),
  )
  const local = { url: env.API_URL, key: env.SERVICE_ROLE_KEY || env.SECRET_KEY }
  if (!local.url || !local.key) throw new Error("No database: start the local Supabase (npx supabase start), or set FLYT_SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY")
  return local
}

async function upload(rows) {
  const { url, key } = database()
  const headers = { apikey: key, authorization: `Bearer ${key}`, "content-type": "application/json" }
  const runAt = new Date().toISOString()
  for (let i = 0; i < rows.length; i += BATCH) {
    const batch = rows
      .slice(i, i + BATCH)
      .map((row) => ({ id: row.id, name: row.name, kind: row.kind, rank: row.rank, area: row.area ?? null, district: row.district ?? null, lat: row.lat, lng: row.lng, source: "osm", updated_at: runAt }))
    const response = await fetch(`${url}/rest/v1/osm_places?on_conflict=id`, { method: "POST", headers: { ...headers, prefer: "resolution=merge-duplicates,return=minimal" }, body: JSON.stringify(batch) })
    if (!response.ok) throw new Error(`Saving places failed: HTTP ${response.status} ${await response.text()}`)
    process.stdout.write(`\rSaved ${Math.min(i + BATCH, rows.length)} of ${rows.length}`)
  }
  // Places gone from OpenStreetMap since the last run (places customers picked from Photon or Nominatim stay).
  const removed = await fetch(`${url}/rest/v1/osm_places?source=eq.osm&updated_at=lt.${encodeURIComponent(runAt)}`, { method: "DELETE", headers: { ...headers, prefer: "return=minimal,count=exact" } })
  log(`\nRemoved ${removed.headers.get("content-range")?.split("/")[1] ?? 0} places no longer in OpenStreetMap.`)
}

const rows = readPlaces(readFileSync(await extractFile()), log)
const out = option("--json")
if (out) writeFileSync(out, JSON.stringify(rows))
if (flag("--dry-run")) log("Dry run: nothing saved.")
else await upload(rows)
