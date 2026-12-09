"use client"

import Link from "next/link"
import { ArrowLeft, Clock3, Home, UserRound, WifiOff } from "lucide-react"
import { AnimatePresence, motion } from "motion/react"
import { useRouter } from "next/navigation"
import { useCallback, useEffect, useMemo, useRef, useState } from "react"
import { Logo } from "@/components/shared/logo"
import { MapSheet } from "@/components/shared/map-sheet"
import { NotificationBell } from "@/components/shared/notification-center"
import { LoadFailed } from "@/components/shared/load-state"
import { Skeleton } from "@/components/shared/skeleton"
import { Toast, useToastMessage } from "@/components/shared/toast"
import * as api from "@/lib/api"
import { splitFare } from "@/lib/benefits"
import { CUSTOMER_KEY } from "@/lib/app-access"
import { featureFlags } from "@/lib/config"
import { useFeatures } from "@/lib/use-features"
import { initials } from "@/lib/format"
import { haptic } from "@/lib/haptics"
import { inRwanda, nearestPlace, type LngLat } from "@/lib/map"
import { placeName, places } from "@/lib/places"
import { useLocation } from "@/lib/use-location"
import { useLanguage, useT, type TranslationKey } from "@/lib/i18n"
import { firmsOffering, OUTSIDE_RWANDA, quoteFareAt, touchesAirport } from "@/lib/pricing"
import { activeStatuses, cancelledStatuses } from "@/lib/trip-rules"
import { useLive, useOnline } from "@/lib/use-live"
import { useStored } from "@/lib/use-stored"
import { straightKm } from "@/lib/gps"
import type { GeoPoint, Language, PaymentMethod, PlaceHit, PlaceId, Trip, TripType } from "@/lib/types"
import { AccountScreen } from "./account-screen"
import { BookScreen, type OptionQuote } from "./book-screen"
import { CancelSheet } from "./cancel-sheet"
import { CompanyInvites } from "./company-invites"
import { CompleteScreen } from "./complete-screen"
import { EmergencyContactsScreen } from "./emergency-contacts-screen"
import { FindingScreen } from "./finding-screen"
import { HomeScreen } from "./home-screen"
import { PickScreen } from "./pick-screen"
import { ReceiptScreen } from "./receipt-screen"
import { RiderMap } from "./rider-map"
import { SavedPlacesScreen } from "./saved-places-screen"
import { SignInScreen } from "./sign-in-screen"
import { TripDetailScreen } from "./trip-detail-screen"
import { TripScreen } from "./trip-screen"
import { TripsScreen } from "./trips-screen"
import type { BookingDraft, Screen } from "./types"


function errorText(error: unknown, fallback: string) {
  return error instanceof Error && error.message ? error.message : fallback
}

/** The screen a trip opens on, from its status. */
function screenFor(trip: Trip): Screen {
  if (trip.status === "requested") return "finding"
  if (activeStatuses.includes(trip.status)) return "trip"
  return "detail"
}

/** Where a back arrow goes from each screen. */
const backTo: Partial<Record<Screen, Screen>> = { pick: "book", book: "home", detail: "trips", receipt: "home", places: "account", contacts: "account", signin: "home" }

/** Screens drawn over the full-screen map, in a bottom sheet. */
const mapScreens: Screen[] = ["home", "book", "pick", "finding", "trip"]

/** One of our places as a picked point (the starting points, and saved places). */
function placePoint(id: PlaceId): GeoPoint {
  const place = places.find((item) => item.id === id)
  return { lat: place?.lat ?? -1.9441, lng: place?.lng ?? 30.0619, address: placeName(id) }
}

const lngLatOf = (point: GeoPoint): LngLat => [point.lng, point.lat]
const samePoint = (a: LngLat, b: LngLat) => Math.abs(a[0] - b[0]) < 1e-6 && Math.abs(a[1] - b[1]) < 1e-6


/** Step 19: the lowered trip sheet still shows the heading, the ETA and the km left. */
const TRIP_PEEK = 150
export default function RiderApp() {
  const t = useT()
  const { setLanguage } = useLanguage()
  const online = useOnline()
  const [screen, setScreen] = useState<Screen>("home")
  // Step 6b: the app opens only for a signed-in customer (AppGate); their id is kept on this device.
  const [riderId, setRiderId] = useStored<string>(CUSTOMER_KEY, "")
  const [tripId, setTripId] = useState<string>()
  const [busy, setBusy] = useState(false)
  const [cancelling, setCancelling] = useState(false)
  const [draft, setDraftState] = useState<BookingDraft>(() => ({ pickup: "kimihurura", dropoff: "kcc", pickupAt: placePoint("kimihurura"), dropoffAt: placePoint("kcc"), type: "private", payment: "momo", schedule: false, scheduledFor: "", hireQuantity: 1 }))
  // Step 4: picking a point on the map.
  const [picking, setPicking] = useState<"pickup" | "dropoff">("pickup")
  const [pickTarget, setPickTarget] = useState<{ at: LngLat; version: number }>({ at: lngLatOf(placePoint("kimihurura")), version: 0 })
  const [pickCenter, setPickCenter] = useState<LngLat>(pickTarget.at)
  const [pickAddress, setPickAddress] = useState<string>()
  // Step 13: the place picked from search, kept while the pin stays within 100 m of it.
  const [pickName, setPickName] = useState<{ name: string; at: LngLat }>()
  const pickNameRef = useRef(pickName)
  useEffect(() => {
    pickNameRef.current = pickName
  }, [pickName])
  const lookupSeq = useRef(0)
  const jumpToMe = useRef(false)
  const { message, toast, clear } = useToastMessage()
  const [sheetHeight, setSheetHeight] = useState(0)
  const location = useLocation()
  const pickupFromLocation = useRef(false)
  const router = useRouter()

  // Airport is only offered when one end is at the airport; moving both ends away falls back to Private.
  // The nearest places follow the points (zones, commute routes).
  const setDraft = useCallback(
    (update: Partial<BookingDraft>) =>
      setDraftState((current) => {
        const next = { ...current, ...update }
        if (update.pickupAt) next.pickup = nearestPlace(lngLatOf(update.pickupAt))
        if (update.dropoffAt) next.dropoff = nearestPlace(lngLatOf(update.dropoffAt))
        if (next.type === "airport" && !touchesAirport(lngLatOf(next.pickupAt), lngLatOf(next.dropoffAt))) next.type = "private"
        return next
      }),
    [],
  )

  /** The address of a point: from OpenStreetMap, or "Near <place>" when the lookup fails. */
  const nearText = useCallback((point: LngLat) => t("pick.near", { place: api.nearName(point) }), [t])
  const lookUp = useCallback(
    (point: LngLat, done: (address: string) => void) => {
      const seq = ++lookupSeq.current
      void api.lookupAddress(point).then((address) => {
        if (seq === lookupSeq.current) done(address ?? nearText(point))
      })
    },
    [nearText],
  )

  const riderData = useLive(() => api.getRider(riderId), ["riders"], [riderId])
  // Step 21: only the customer's own company is loaded; plain customers see nothing about companies.
  const myCompany = useLive(() => api.getMyCompany(), ["companies", "riders"])
  const firms = useLive(() => api.getFirms(), ["firms"])
  const pricing = useLive(() => api.getPricing(), ["pricing"])
  const routes = useLive(() => api.getCommuteRoutes(), ["routes"])
  const benefits = useLive(() => api.getBenefits(), ["companies", "riders"])
  const trips = useLive(() => api.getRiderTrips(riderId), ["trips"], [riderId])
  const etas = useLive(() => api.getPickupEtas({ lat: draft.pickupAt.lat, lng: draft.pickupAt.lng }, ["private", "shared_commute", "airport", "hourly", "daily"]), ["drivers", "cars", "firms", "positions"], [draft.pickupAt.lat, draft.pickupAt.lng])
  const roadFactor = useLive(() => api.getRoadFactor(), ["extras"])
  // Step 13: road km between the two points (openrouteservice through our server), else estimated.
  const roadRoute = useLive(
    () => api.getRoute(lngLatOf(draft.pickupAt), lngLatOf(draft.dropoffAt)),
    [],
    [draft.pickupAt.lat, draft.pickupAt.lng, draft.dropoffAt.lat, draft.dropoffAt.lng],
  )
  const assignment = useLive(() => (tripId ? api.getTripAssignment(tripId) : Promise.resolve(undefined)), ["trips", "drivers", "cars", "firms"], [tripId])

  const rider = riderData.data
  const company = myCompany.data && myCompany.data.id === rider?.companyId ? myCompany.data : undefined
  const current = assignment.data?.trip.id === tripId ? assignment.data : undefined
  const bannerTrip = trips.data?.find((trip) => trip.status === "requested" || activeStatuses.includes(trip.status))
  // Step 10: the customer's company route first, else a public route (only listed while public shared rides are on).
  const openRoutes = (routes.data ?? []).filter((item) => !item.archivedAt && !item.paused && ((company && company.status === "active" && item.companyId === company.id) || item.isPublic))
  const route =
    draft.type === "shared_commute"
      ? openRoutes.filter((item) => item.stops.includes(draft.pickup) && item.stops.includes(draft.dropoff)).sort((a, b) => Number(b.companyId === company?.id) - Number(a.companyId === company?.id))[0]
      : undefined
  const sharedOk = openRoutes.length > 0
  const bookingAt = draft.schedule && draft.scheduledFor ? new Date(draft.scheduledFor).toISOString() : undefined
  const seats = useLive(() => (route ? api.getSeatsLeft(route.id, bookingAt ?? new Date().toISOString()) : Promise.resolve(undefined)), ["trips", "routes"], [route?.id, bookingAt])

  // After a refresh or an app restart, a trip that is still going opens again, with its PIN (Part 1, 2026-11-21).
  // Set during render (once per rider, after their trips load) so the first screen is already the trip.
  const [reopenedFor, setReopenedFor] = useState("")
  if (riderId && reopenedFor !== riderId && trips.data) {
    setReopenedFor(riderId)
    if (bannerTrip && screen === "home" && !tripId) {
      setTripId(bannerTrip.id)
      setScreen(screenFor(bannerTrip))
    }
  }

  // Follow the trip when its status changes elsewhere (Dispatch, the driver app, another tab).
  let shown: Screen = screen
  if (current) {
    const status = current.trip.status
    if (screen === "finding" && status !== "requested" && status !== "no_driver_found") shown = status === "completed" ? "complete" : screenFor(current.trip)
    else if (screen === "trip" && status === "completed") shown = "complete"
    else if (screen === "trip" && (cancelledStatuses.includes(status) || status === "requested")) shown = status === "requested" ? "finding" : "detail"
  }
  // Phone sign-in (kept for later, flag off) signs in inside the app; otherwise AppGate already asked for sign-in.
  const signedOut = !riderId || (!riderData.loading && !rider)
  if (signedOut && featureFlags.phoneSignIn) shown = "signin"

  // Once the customer shares their location, the pickup starts at that exact point (they can move it).
  useEffect(() => {
    const here = location.position
    if (!here) return
    if (jumpToMe.current) {
      // "Use my location" on the map picker: move the map there.
      jumpToMe.current = false
      setPickTarget((current) => ({ at: here, version: current.version + 1 }))
    }
    if (pickupFromLocation.current) return
    pickupFromLocation.current = true
    setDraft({ pickupAt: { lat: here[1], lng: here[0], address: nearText(here) } })
    lookUp(here, (address) => setDraftState((current) => (samePoint(lngLatOf(current.pickupAt), here) ? { ...current, pickupAt: { ...current.pickupAt, address } } : current)))
  }, [location.position, setDraft, lookUp, nearText])

  // Price preview for each ride type, from the active plan and the firm that would run it (Step 4: between the points).
  const road = roadRoute.data?.source === "road" ? roadRoute.data : undefined
  const quotes = useMemo(() => {
    if (!pricing.data || !firms.data || roadFactor.data == null || roadRoute.loading) return undefined
    const types: TripType[] = sharedOk ? ["private", "shared_commute", "airport", "hourly", "daily"] : ["private", "airport", "hourly", "daily"]
    const result: Partial<Record<TripType, OptionQuote>> = {}
    const pickup = lngLatOf(draft.pickupAt)
    const dropoff = lngLatOf(draft.dropoffAt)
    for (const type of types) {
      try {
        const firm = firmsOffering(type, firms.data)[0]
        if (!firm) throw new Error(t("rider.book.unavailable"))
        const quote = quoteFareAt({ type, pickup, dropoff, hireQuantity: draft.hireQuantity, firm, roadFactor: roadFactor.data, roadKm: road?.km }, pricing.data)
        result[type] = { fare: quote.fare, distanceKm: quote.distanceKm, source: quote.distanceSource, rate: type === "hourly" ? firm.hourlyRate : type === "daily" ? firm.dailyRate : undefined }
      } catch (error) {
        const message = errorText(error, t("rider.book.unavailable"))
        result[type] = { error: message === OUTSIDE_RWANDA ? t("pick.outside") : /different pickup/.test(message) ? t("rider.book.samePlace") : message }
      }
    }
    return result
  }, [pricing.data, firms.data, roadFactor.data, roadRoute.loading, road, sharedOk, draft.pickupAt, draft.dropoffAt, draft.hireQuantity, t])

  const features = useFeatures()
  // Step 10: what the company pays for the selected ride (the same rules as the database, fixed at booking).
  const selectedQuote = quotes?.[draft.type]
  const splitPreview = useMemo(() => {
    if (!rider || !selectedQuote || "error" in selectedQuote) return undefined
    const base = { fare: selectedQuote.fare, type: draft.type, at: bookingAt ?? new Date().toISOString(), rider, company, benefits: benefits.data ?? [], trips: trips.data ?? [], publicRoute: route?.isPublic, publicRidesOn: features.publicSharedRides }
    const tryPay = (paymentMethod: PaymentMethod) => {
      try {
        return splitFare({ ...base, paymentMethod })
      } catch {
        return undefined
      }
    }
    const own = tryPay("momo")
    const full = tryPay("company_account")
    return { split: own, companyAccountOk: !!full && full.customerPays === 0 && full.companyPays > 0 }
  }, [rider, selectedQuote, draft.type, bookingAt, company, benefits.data, trips.data, route?.isPublic, features.publicSharedRides])
  const companyAccountOk = !!splitPreview?.companyAccountOk

  /** Open the map picker for the pickup or the drop-off, starting at the current point. */
  function openPick(kind: "pickup" | "dropoff") {
    const point = kind === "pickup" ? draft.pickupAt : draft.dropoffAt
    const at = lngLatOf(point)
    lookupSeq.current++
    setPicking(kind)
    setPickTarget((current) => ({ at, version: current.version + 1 }))
    setPickCenter(at)
    pickCenterRef.current = at
    setPickAddress(point.address ?? nearText(at))
    setPickName(point.name ? { name: point.name, at } : undefined)
    go("pick")
  }

  /** The map stopped moving: look up the address under the pin (once, never while moving). */
  const pickCenterRef = useRef<LngLat>(pickCenter)
  const onPickMove = useCallback(
    (center: LngLat) => {
      if (samePoint(pickCenterRef.current, center)) return
      pickCenterRef.current = center
      setPickCenter(center)
      // Step 13: the map arriving at a picked place keeps its name and address; a nudge looks the address up again.
      if (pickNameRef.current && straightKm(pickNameRef.current.at, center) <= 0.015) return
      if (pickNameRef.current && straightKm(pickNameRef.current.at, center) > 0.1) setPickName(undefined)
      lookupSeq.current++
      setPickAddress(undefined)
      if (inRwanda(center)) lookUp(center, setPickAddress)
    },
    [lookUp],
  )

  /** Step 13: a place picked from search or the lists: the map moves there and the address is the place's. */
  const pickPlace = useCallback((hit: PlaceHit) => {
    const at: LngLat = [hit.lng, hit.lat]
    lookupSeq.current++
    const named = { name: hit.name, at }
    pickNameRef.current = named
    setPickName(named)
    setPickAddress(api.hitAddress(hit))
    setPickCenter(at)
    setPickTarget((current) => ({ at, version: current.version + 1 }))
  }, [])


  // Step 13: places from the customer's earlier trips, newest first, no repeats.
  const recentPlaces = useMemo(() => {
    const out: PlaceHit[] = []
    for (const trip of trips.data ?? []) {
      for (const point of [trip.dropoffAt, trip.pickupAt]) {
        const name = point?.name ?? point?.address
        if (!point || !name || out.some((item) => item.name === name)) continue
        out.push({ name, lat: point.lat, lng: point.lng })
      }
      if (out.length >= 5) break
    }
    return out.slice(0, 5)
  }, [trips.data])

  function confirmPick() {
    if (!pickAddress || !inRwanda(pickCenter)) return
    const keepName = pickName && straightKm(pickName.at, pickCenter) <= 0.1 ? pickName.name : undefined
    const point: GeoPoint = { lat: pickCenter[1], lng: pickCenter[0], address: pickAddress, ...(keepName ? { name: keepName } : {}) }
    setDraft(picking === "pickup" ? { pickupAt: point } : { dropoffAt: point })
    go("book")
  }

  function useMyLocationForPick() {
    if (location.position) return setPickTarget((current) => ({ at: location.position!, version: current.version + 1 }))
    jumpToMe.current = true
    location.request()
  }

  function go(next: Screen) {
    setCancelling(false)
    setScreen(next)
  }

  function openTrip(trip: Trip) {
    setTripId(trip.id)
    go(screenFor(trip))
  }

  async function bookRide() {
    if (!online) return toast(t("common.offlineBook"))
    if (!inRwanda(lngLatOf(draft.pickupAt)) || !inRwanda(lngLatOf(draft.dropoffAt))) return toast(t("pick.outside"))
    if (draft.schedule && !draft.scheduledFor) return toast(t("rider.book.pickTime"))
    if (draft.schedule && Date.parse(draft.scheduledFor) <= Date.now()) return toast(t("rider.book.pastTime"))
    if (!rider) return
    setBusy(true)
    haptic("light")
    try {
      const created = await api.createBooking({
        riderId: rider.id,
        pickup: draft.pickup,
        dropoff: draft.dropoff,
        pickupAt: draft.pickupAt,
        dropoffAt: draft.dropoffAt,
        type: draft.type,
        paymentMethod: draft.type === "shared_commute" && !route?.isPublic ? "company_account" : draft.payment === "company_account" && !companyAccountOk ? "momo" : draft.payment,
        hireQuantity: draft.type === "hourly" || draft.type === "daily" ? draft.hireQuantity : undefined,
        scheduledFor: draft.schedule ? new Date(draft.scheduledFor).toISOString() : undefined,
      })
      setTripId(created.id)
      if (draft.schedule) {
        go("detail")
        toast(t("rider.book.scheduled"))
        return
      }
      go("finding")
    } catch (error) {
      go("book")
      toast(errorText(error, t("rider.book.failed")))
    } finally {
      setBusy(false)
    }
  }

  async function run(action: () => Promise<unknown>, after?: () => void, failText = t("rider.trip.updateFailed")) {
    setBusy(true)
    try {
      await action()
      after?.()
    } catch (error) {
      toast(errorText(error, failText))
    } finally {
      setBusy(false)
    }
  }

  async function signIn(input: { phone: string; code: string; name: string; consent: boolean; joinCode?: string }) {
    setBusy(true)
    try {
      const signedIn = await api.signInRider({ phone: input.phone, code: input.code, name: input.name || undefined, consent: input.consent, joinCode: input.joinCode })
      setRiderId(signedIn.id)
      setLanguage(signedIn.language)
      go("home")
      toast(t("rider.signin.welcome"))
    } catch (error) {
      toast(errorText(error, t("rider.signin.failed")))
    } finally {
      setBusy(false)
    }
  }

  function cancelCurrent(reason: string) {
    if (!current) return
    void run(
      () => api.cancelTrip(current.trip.id, "rider", reason),
      () => {
        go("detail")
        toast(t("rider.cancel.done"))
      },
    )
  }

  function changeLanguage(language: Language) {
    if (!rider) return
    setLanguage(language)
    void run(() => api.updateRider(rider.id, { language }))
  }

  const back = backTo[shown] ?? "home"
  const needsTrip = ["finding", "trip", "complete", "receipt", "detail"].includes(shown)
  const onMap = mapScreens.includes(shown)

  const content =
    !rider && riderData.error && shown !== "signin" ? (
      <LoadFailed className="mx-5 mt-6" />
    ) : !rider && shown !== "signin" ? (
      <div className="flex flex-col gap-3 px-5 pt-6" aria-busy>
        <Skeleton className="h-10 w-2/3" />
        <Skeleton className="h-16" />
        <Skeleton className="h-24" />
      </div>
    ) : needsTrip && !current ? (
      <div className="flex flex-col gap-3 px-5 pt-6" aria-busy>
        <Skeleton className="h-24" />
        <Skeleton className="h-32" />
      </div>
    ) : (
      <>
        {shown === "home" && (
          <HomeScreen
            rider={rider}
            recentTrips={trips.data}
            activeTrip={bannerTrip}
            onBook={() => go("book")}
            onSavedPlace={(placeId) => {
              setDraft({ dropoffAt: placePoint(placeId) })
              go("book")
            }}
            onOpenTrip={openTrip}
            onOpenActive={() => bannerTrip && openTrip(bannerTrip)}
            onSeeAll={() => go("trips")}
            onAddPlace={() => go("places")}
            invites={rider && <CompanyInvites rider={rider} toast={toast} />}
          />
        )}
        {shown === "pick" && (
          <PickScreen
            kind={picking}
            address={pickAddress}
            outside={!inRwanda(pickCenter)}
            location={location.state}
            rider={rider}
            recent={recentPlaces}
            onPickPlace={pickPlace}
            onUseLocation={useMyLocationForPick}
            onJump={(point) => setPickTarget((current) => ({ at: point, version: current.version + 1 }))}
            onConfirm={confirmPick}
          />
        )}
        {shown === "book" && <BookScreen draft={draft} setDraft={setDraft} onPick={openPick} quotes={quotes} etas={etas.data} company={company} routeName={route?.name} publicRoute={route?.isPublic} sharedAvailable={sharedOk} seatsLeft={seats.data} split={splitPreview?.split} companyAccountOk={companyAccountOk} offline={!online} busy={busy} onConfirm={() => void bookRide()} />}
        {shown === "finding" && current && <FindingScreen trip={current.trip} onCancel={() => setCancelling(true)} onEdit={() => go("book")} onHome={() => go("home")} />}
        {shown === "trip" && current && (
          <TripScreen
            assignment={current}
            busy={busy}
            onArrived={() => void run(() => api.driverArrived(current.trip.id))}
            onStart={() => void run(async () => api.startTrip(current.trip.id, (await api.getTripPin(current.trip.id)) ?? ""))}
            onEnd={() => void run(() => api.endTrip(current.trip.id), () => go("complete"))}
            onCancel={() => setCancelling(true)}
            onSos={() =>
              run(
                () => api.reportIncident({ type: "safety", tripId: current.trip.id, reportedBy: "rider", description: t("rider.sos.incident") }),
                () => toast(t("rider.sos.notified")),
                t("rider.sos.failed"),
              )
            }
            toast={toast}
          />
        )}
        {shown === "complete" && current && rider && (
          <CompleteScreen
            assignment={current}
            rider={rider}
            company={company}
            busy={busy}
            onPaid={() => run(() => api.riderMarkPaid(current.trip.id), () => toast(t("rider.complete.paymentNoted")), t("rider.complete.payFailed"))}
            onRate={(rating, tags, comment) =>
              run(
                () => api.rateTrip(current.trip.id, rating, tags, comment),
                () => {
                  go("receipt")
                  toast(t("rider.rate.thanks"))
                },
              )
            }
            onSkip={() => go("receipt")}
            toast={toast}
          />
        )}
        {shown === "receipt" && current && <ReceiptScreen assignment={current} companyName={company?.name} onDone={() => go("home")} toast={toast} />}
        {shown === "detail" && current && <TripDetailScreen assignment={current} rider={rider} toast={toast} companyName={company?.name} onLive={() => go(screenFor(current.trip))} onReceipt={() => go("receipt")} onPay={() => go("complete")} onCancel={() => setCancelling(true)} />}
        {shown === "trips" && <TripsScreen trips={trips.data} failed={!!trips.error && !trips.data} onOpen={openTrip} onBook={() => go("book")} />}
        {shown === "account" && rider && (
          <AccountScreen
            rider={rider}
            company={company}
            onSaveName={(name) => run(() => api.updateRider(rider.id, { name }), () => toast(t("common.saved")))}
            onPlaces={() => go("places")}
            onContacts={() => go("contacts")}
            onLanguage={changeLanguage}
            onSignOut={() => {
              setRiderId("")
              void api.signOut().finally(() => router.replace("/rider/sign-in"))
            }}
            toast={toast}
          />
        )}
        {shown === "places" && rider && <SavedPlacesScreen rider={rider} busy={busy} onSave={(savedPlaces) => run(() => api.updateRider(rider.id, { savedPlaces }), () => toast(t("common.saved")))} />}
        {shown === "contacts" && rider && <EmergencyContactsScreen rider={rider} busy={busy} onSave={(emergencyContacts) => run(() => api.updateRider(rider.id, { emergencyContacts }), () => toast(t("common.saved")))} toast={toast} />}
        {shown === "signin" && featureFlags.phoneSignIn && <SignInScreen busy={busy} onSubmit={(input) => void signIn(input)} toast={toast} />}
      </>
    )

  // Each screen fades and rises in; with "reduce motion" on, MotionConfig in Providers turns the movement off.
  const animated = (
    <AnimatePresence mode="wait" initial={false}>
      <motion.div key={shown} initial={{ opacity: 0, y: 10 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0 }} transition={{ duration: 0.16, ease: "easeOut" }}>
        {content}
      </motion.div>
    </AnimatePresence>
  )

  return (
    <main className={`min-h-screen bg-secondary/45 text-foreground ${onMap ? "" : "pb-24 md:pb-8"}`}>
      <div className="mx-auto min-h-screen w-full max-w-[430px] border-x bg-background shadow-sm">
        <header className="sticky top-0 z-20 flex h-16 items-center justify-between border-b bg-background/95 px-5 backdrop-blur">
          <span className="flex items-center gap-2">
            <Link href="/" aria-label={t("common.homeLink")}>
              <Logo small />
            </Link>
          </span>
          <span className="flex items-center gap-1">
            {rider && <NotificationBell viewer={{ kind: "rider", id: rider.id }} />}
            {shown !== "home" ? (
              <button onClick={() => go(back)} className="grid size-11 place-items-center rounded-full hover:bg-secondary" aria-label={t("common.back")}>
                <ArrowLeft className="size-5" />
              </button>
            ) : (
              <button onClick={() => go("account")} className="grid size-11 place-items-center rounded-full bg-secondary">
                <span className="sr-only">{t("rider.nav.account")}</span>
                {rider ? <span aria-hidden className="text-sm font-bold">{initials(rider.name)}</span> : <UserRound className="size-5" aria-hidden />}
              </button>
            )}
          </span>
        </header>
        {!online && (
          <div role="status" className="flex items-center gap-2 bg-destructive/10 px-5 py-2 text-sm text-destructive">
            <WifiOff className="size-4 shrink-0" /> {t("common.offline")}
          </div>
        )}

        {onMap ? (
          <div className="relative h-[calc(100dvh-8.5rem)] overflow-hidden md:h-[calc(100dvh-9.5rem)]">
            <RiderMap
              screen={shown}
              draft={draft}
              current={current}
              me={location.position}
              location={location.state}
              onLocate={location.request}
              sheetHeight={sheetHeight}
              pick={shown === "pick" ? { at: pickTarget.at, version: pickTarget.version, kind: picking, outside: !inRwanda(pickCenter), onMove: onPickMove } : undefined}
            />
            <MapSheet key={shown === "home" || shown === "pick" || shown === "trip" ? shown : "book"} label={t(`rider.sheet.${shown}` as TranslationKey)} maxShare={shown === "home" ? 0.6 : shown === "pick" ? 0.62 : 0.7} onHeight={setSheetHeight} startLowered={shown === "trip"} peek={shown === "trip" ? TRIP_PEEK : undefined}>
              {animated}
            </MapSheet>
          </div>
        ) : (
          animated
        )}

        {cancelling && current && <CancelSheet busy={busy} onConfirm={cancelCurrent} onClose={() => setCancelling(false)} />}

        {shown !== "signin" && (
          <nav className="fixed bottom-0 left-1/2 z-20 flex w-full max-w-[430px] -translate-x-1/2 items-center justify-around border-t bg-background/95 px-3 pb-[max(env(safe-area-inset-bottom),8px)] pt-2 backdrop-blur md:bottom-3 md:rounded-2xl md:border">
            <button onClick={() => go("home")} className={`flex min-h-12 min-w-16 flex-col items-center justify-center gap-1 text-[10px] ${shown === "home" || shown === "book" || shown === "pick" ? "font-semibold text-foreground" : "text-muted-foreground"}`} aria-current={shown === "home" || shown === "book" || shown === "pick" ? "page" : undefined}>
              <span className={`grid h-7 w-12 place-items-center rounded-full ${shown === "home" || shown === "book" || shown === "pick" ? "bg-primary text-on-primary" : ""}`}>
                <Home className="size-5" />
              </span>
              {t("rider.nav.home")}
            </button>
            <button onClick={() => go("trips")} className={`flex min-h-12 min-w-16 flex-col items-center justify-center gap-1 text-[10px] ${shown === "trips" || shown === "detail" ? "font-semibold text-foreground" : "text-muted-foreground"}`} aria-current={shown === "trips" || shown === "detail" ? "page" : undefined}>
              <span className={`grid h-7 w-12 place-items-center rounded-full ${shown === "trips" || shown === "detail" ? "bg-primary text-on-primary" : ""}`}>
                <Clock3 className="size-5" />
              </span>
              {t("rider.nav.trips")}
            </button>
            <button onClick={() => go("account")} className={`flex min-h-12 min-w-16 flex-col items-center justify-center gap-1 text-[10px] ${["account", "places", "contacts"].includes(shown) ? "font-semibold text-foreground" : "text-muted-foreground"}`} aria-current={["account", "places", "contacts"].includes(shown) ? "page" : undefined}>
              <span className={`grid h-7 w-12 place-items-center rounded-full ${["account", "places", "contacts"].includes(shown) ? "bg-primary text-on-primary" : ""}`}>
                <UserRound className="size-5" />
              </span>
              {t("rider.nav.account")}
            </button>
          </nav>
        )}
        {message && <Toast message={message} onClose={clear} />}
      </div>
    </main>
  )
}
