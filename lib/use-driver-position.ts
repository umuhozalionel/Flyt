"use client"

import * as api from "./api"
import { DEFAULT_ROAD_FACTOR, freshPosition } from "./gps"
import type { DriverPosition } from "./types"
import { useLive } from "./use-live"

/**
 * Live GPS positions this person may see (Phase 10), plus the road factor. In Supabase mode the database
 * decides who sees what: a rider only their own active trip's driver, Ops by firm, nobody an offline driver.
 */
export function useDriverPositions(enabled = true) {
  const positions = useLive(() => (enabled ? api.getDriverPositions() : Promise.resolve([] as DriverPosition[])), ["positions", "drivers"], [enabled])
  const settings = useLive(() => (enabled ? api.getSettings().catch(() => undefined) : Promise.resolve(undefined)), ["extras"], [enabled])
  return { positions: positions.data ?? [], roadFactor: settings.data?.gpsRoadFactor ?? DEFAULT_ROAD_FACTOR }
}

/** One driver's position, when recent enough to draw and use. */
export function useDriverPosition(driverId: string | undefined, now: number) {
  const { positions, roadFactor } = useDriverPositions(!!driverId)
  return { position: driverId ? freshPosition(driverId, { positions, now }) : undefined, positions, roadFactor }
}
