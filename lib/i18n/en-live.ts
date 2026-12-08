// Step 7: the live trip screen (customer, driver, share link) and pause and resume. Merged into en.ts.
const live = {
  "trip.paused.title": "Trip paused",
  "trip.paused.timer": "Paused {time}",
  "trip.paused.note": "The fare stays the same.",
  "trip.eta.toPickup": "{min} min to pickup · {km} km",
  "trip.eta.toDropoff": "{min} min to drop-off · {km} km",
  "trip.eta.estimate": "Estimate: no live GPS from the car right now",
  "driver.trip.pause": "Pause trip",
  "driver.trip.resume": "Resume trip",
  "driver.trip.pausedToast": "Trip paused. The customer sees the timer.",
  "driver.trip.resumedToast": "Trip resumed.",
  "driver.trip.mapLabel": "Map: your car and the next stop",
  "ops.trips.paused": "Paused",
  "ops.dispatch.paused": "Paused by the driver ({count})",
  "ops.timeline.paused": "Paused",
  "ops.timeline.resumed": "Resumed ({time})",
  "notify.type.trip_paused_long": "Trip paused over 15 minutes",
  "share.paused": "Paused for a stop · {time}",
} as const

export default live
