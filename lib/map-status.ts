/** The last map this browser drew: real tiles, the backup map, or the static picture. Shown on the Ops health page. */
export type MapStatus = { mode: "tiles" | "fallback" | "static"; at: string }

const KEY = "flyt-map-status"

export function recordMapStatus(mode: MapStatus["mode"]) {
  try {
    localStorage.setItem(KEY, JSON.stringify({ mode, at: new Date().toISOString() } satisfies MapStatus))
  } catch {
    // Private mode or storage off: the health page shows "not checked yet".
  }
}

export function readMapStatus(): MapStatus | undefined {
  try {
    const value = JSON.parse(localStorage.getItem(KEY) ?? "null") as MapStatus | null
    return value && ["tiles", "fallback", "static"].includes(value.mode) ? value : undefined
  } catch {
    return undefined
  }
}
