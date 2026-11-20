"use client"

import { Fragment, useState, type ReactNode } from "react"
import * as api from "@/lib/api"
import type { PlaceData } from "@/lib/api"
import { placeDistances, places, setPlaceData } from "@/lib/places"
import { useLive } from "@/lib/use-live"

const sameAsCurrent = (data: PlaceData) => JSON.stringify({ p: places, d: placeDistances }) === JSON.stringify({ p: data.places, d: data.distances.map((row) => ({ ...row, km: Number(row.km) })) })

/**
 * Keeps the app's places and distance table in step with the data source (Ops can add places and change distances).
 * The screens start with the built-in places; when the loaded list differs, they are drawn again with it.
 */
export function PlacesSync({ children }: { children: ReactNode }) {
  const { data } = useLive(() => api.getPlaces(), ["places"])
  const [seen, setSeen] = useState<PlaceData>()
  const [version, setVersion] = useState(0)
  // Adjusting state while rendering (React's pattern for reacting to new data), so there is no extra effect pass.
  if (data && data !== seen) {
    setSeen(data)
    if (data.places.length && !sameAsCurrent(data)) {
      setPlaceData(data)
      setVersion((value) => value + 1)
    }
  }
  return <Fragment key={version}>{children}</Fragment>
}
