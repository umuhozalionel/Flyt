"use client"

import { DayTimeInput } from "@/components/ui/day-input"
import { Pencil } from "lucide-react"
import { useState } from "react"
import { Button } from "@/components/ui/button"
import { Field, Select, Textarea } from "@/components/ui/input"
import * as api from "@/lib/api"
import { formatDate } from "@/lib/format"
import { useT } from "@/lib/i18n"
import { places } from "@/lib/places"
import { fromKigaliInput, kigaliInputValue } from "@/lib/time"
import type { Trip, TripEdit } from "@/lib/types"
import { useOps } from "./ops-context"
import { Card } from "./ops-ui"
import { ArchiveAction, ReasonAction, ReasonDialog } from "./record-actions"

// Step 9: what a platform admin can do with a trip, by its state. The database checks the role and the state again.

const pickupOpen: Trip["status"][] = ["requested", "scheduled", "assigned", "driver_arriving"]
const dropoffOpen: Trip["status"][] = [...pickupOpen, "driver_arrived", "in_progress"]
const cancelled: Trip["status"][] = ["cancelled_by_rider", "cancelled_by_driver", "no_driver_found"]

/** Edit a trip's time (scheduled rides), pickup, drop-off and Ops note. The fare stays as booked. */
export function TripEditAction({ trip }: { trip: Trip }) {
  const t = useT()
  const { isPlatform, toast } = useOps()
  const [open, setOpen] = useState(false)
  const [time, setTime] = useState("")
  const [pickup, setPickup] = useState(trip.pickup)
  const [dropoff, setDropoff] = useState(trip.dropoff)
  const [note, setNote] = useState(trip.opsNote ?? "")
  if (!isPlatform) return null
  const choices = places.filter((place) => !place.archivedAt)
  const edit: TripEdit = {}
  if (trip.status === "scheduled" && time && time !== kigaliInputValue(trip.scheduledFor ?? trip.createdAt)) edit.scheduledFor = fromKigaliInput(time)
  if (pickupOpen.includes(trip.status) && pickup !== trip.pickup) edit.pickup = pickup
  if (dropoffOpen.includes(trip.status) && dropoff !== trip.dropoff) edit.dropoff = dropoff
  if (note.trim() !== (trip.opsNote ?? "")) edit.opsNote = note.trim()
  const changed = Object.keys(edit).length > 0
  return (
    <>
      <Button
        variant="outline"
        className="min-h-11"
        data-testid="trip-edit"
        onClick={() => {
          setTime(kigaliInputValue(trip.scheduledFor ?? trip.createdAt))
          setPickup(trip.pickup)
          setDropoff(trip.dropoff)
          setNote(trip.opsNote ?? "")
          setOpen(true)
        }}
      >
        <Pencil className="size-4" aria-hidden /> {t("admin.trip.edit")}
      </Button>
      {open && (
        <ReasonDialog
          title={t("admin.trip.editTitle", { id: trip.id })}
          detail={t("admin.trip.editDetail")}
          confirmLabel={changed ? t("ops.firms.save") : t("admin.trip.noChange")}
          canConfirm={changed}
          onClose={() => setOpen(false)}
          onConfirm={async (reason) => {
            await api.opsEditTrip(trip.id, edit, reason)
            toast(t("admin.trip.saved", { id: trip.id }))
          }}
        >
          {trip.status === "scheduled" && (
            <Field id="trip-time" label={t("admin.trip.time")}>
              <DayTimeInput id="trip-time" value={time} onChange={(event) => setTime(event.target.value)} />
            </Field>
          )}
          {pickupOpen.includes(trip.status) && (
            <Field id="trip-pickup" label={t("admin.trip.pickup")}>
              <Select id="trip-pickup" value={pickup} onChange={(event) => setPickup(event.target.value)}>
                {!choices.some((place) => place.id === trip.pickup) && <option value={trip.pickup}>{trip.pickupAt?.address ?? trip.pickup}</option>}
                {choices.map((place) => (
                  <option key={place.id} value={place.id}>
                    {place.name}
                  </option>
                ))}
              </Select>
            </Field>
          )}
          {dropoffOpen.includes(trip.status) && (
            <Field id="trip-dropoff" label={t("admin.trip.dropoff")}>
              <Select id="trip-dropoff" value={dropoff} onChange={(event) => setDropoff(event.target.value)}>
                {!choices.some((place) => place.id === trip.dropoff) && <option value={trip.dropoff}>{trip.dropoffAt?.address ?? trip.dropoff}</option>}
                {choices.map((place) => (
                  <option key={place.id} value={place.id}>
                    {place.name}
                  </option>
                ))}
              </Select>
            </Field>
          )}
          <Field id="trip-note" label={t("admin.trip.note")}>
            <Textarea id="trip-note" value={note} maxLength={500} onChange={(event) => setNote(event.target.value)} />
          </Field>
        </ReasonDialog>
      )}
    </>
  )
}

/** The trip's actions for its state, and its void / EBM credit note status. */
export function TripActionsCard({ trip }: { trip: Trip }) {
  const t = useT()
  const { isPlatform, toast } = useOps()
  if (!isPlatform) return trip.voidedAt ? <VoidNotice trip={trip} /> : null
  const live = dropoffOpen.includes(trip.status)
  const payable = trip.status === "completed" && !trip.voidedAt && trip.paymentMethod !== "company_account"
  return (
    <Card title={t("admin.trip.actions")}>
      <div className="flex flex-wrap gap-2" data-testid="trip-actions">
        {(live || trip.status === "completed" || cancelled.includes(trip.status)) && <TripEditAction trip={trip} />}
        {trip.status === "driver_arrived" && (
          <ReasonAction
            label={t("admin.trip.noShow")}
            title={t("admin.trip.noShowTitle", { id: trip.id })}
            detail={t("admin.trip.noShowDetail")}
            reasonRequired={false}
            destructive
            testId="trip-no-show"
            run={async (reason) => {
              await api.cancelTrip(trip.id, "ops", reason ? `${t("admin.trip.noShowReason")}: ${reason}` : t("admin.trip.noShowReason"))
              toast(t("ops.dispatch.cancelled", { id: trip.id }))
            }}
          />
        )}
        {trip.status === "in_progress" && (
          <ReasonAction
            label={t("admin.trip.end")}
            title={t("admin.trip.endTitle", { id: trip.id })}
            detail={t("admin.trip.endDetail")}
            testId="trip-end"
            run={async (reason) => {
              await api.opsEndTrip(trip.id, reason)
              toast(t("admin.trip.ended", { id: trip.id }))
            }}
          />
        )}
        {payable && trip.paymentStatus !== "paid" && (
          <ReasonAction label={t("admin.trip.markPaid")} title={t("admin.trip.markPaidTitle", { id: trip.id })} testId="trip-paid" run={async (reason) => { await api.opsSetPayment(trip.id, "paid", reason); toast(t("admin.done")) }} />
        )}
        {payable && trip.paymentStatus !== "failed" && (
          <ReasonAction label={t("admin.trip.markFailed")} title={t("admin.trip.markFailedTitle", { id: trip.id })} destructive testId="trip-failed" run={async (reason) => { await api.opsSetPayment(trip.id, "failed", reason); toast(t("admin.done")) }} />
        )}
        {trip.status === "completed" && !trip.voidedAt && (
          <ReasonAction
            label={t("admin.trip.void")}
            title={t("admin.trip.voidTitle", { id: trip.id })}
            detail={t("admin.trip.voidDetail")}
            destructive
            variant="destructive"
            testId="trip-void"
            run={async (reason) => {
              await api.voidTrip(trip.id, reason)
              toast(t("admin.trip.voided", { id: trip.id }))
            }}
          />
        )}
        {trip.ebmCreditNoteNeeded && (
          <ReasonAction
            label={t("admin.trip.creditIssued")}
            title={t("admin.trip.creditIssuedTitle", { id: trip.id })}
            detail={t("admin.trip.creditIssuedDetail")}
            reasonRequired={false}
            testId="trip-credit-issued"
            run={async () => {
              await api.markCreditNoteIssued(trip.id)
              toast(t("admin.done"))
            }}
          />
        )}
        {cancelled.includes(trip.status) && (
          <ReasonAction
            label={t("admin.trip.bookAgain")}
            title={t("admin.trip.bookAgainTitle", { id: trip.id })}
            detail={t("admin.trip.bookAgainDetail")}
            testId="trip-book-again"
            run={async (reason) => {
              const again = await api.opsBookAgain(trip.id, reason)
              toast(t("admin.trip.booked", { id: again.id }))
            }}
          />
        )}
        {cancelled.includes(trip.status) && !trip.receiptNo && <ArchiveAction kind="trip" id={trip.id} name={trip.id} archivedAt={trip.archivedAt} />}
      </div>
      {trip.opsNote && <p className="mt-3 rounded-xl bg-secondary p-3 text-sm">{t("admin.trip.opsNote")}: {trip.opsNote}</p>}
      {(trip.voidedAt || trip.ebmCreditNoteAt) && <VoidNotice trip={trip} />}
    </Card>
  )
}

function VoidNotice({ trip }: { trip: Trip }) {
  const t = useT()
  return (
    <div className="mt-3 flex flex-col gap-1 rounded-xl bg-destructive/10 p-3 text-sm text-destructive" data-testid="void-notice">
      {trip.voidedAt && <p>{t("admin.trip.voidedOn", { date: formatDate(trip.voidedAt), reason: trip.voidReason ?? "" })}</p>}
      {trip.ebmCreditNoteNeeded && <p className="font-semibold">{t("admin.ebmBadge")}</p>}
      {trip.ebmCreditNoteAt && <p className="text-foreground">{t("admin.trip.creditIssuedOn", { date: formatDate(trip.ebmCreditNoteAt) })}</p>}
    </div>
  )
}
