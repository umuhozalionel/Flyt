"use client"

import { Archive, ArchiveRestore } from "lucide-react"
import { useState, type ReactNode } from "react"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Dialog } from "@/components/ui/dialog"
import { Field, Select, Textarea } from "@/components/ui/input"
import * as api from "@/lib/api"
import { useT } from "@/lib/i18n"
import type { ArchiveKind } from "@/lib/types"
import { useStored } from "@/lib/use-stored"
import { errorText, useOps } from "./ops-context"

// Step 9: platform-admin controls shared by every Ops screen. The database checks the role again; these only
// show the controls to platform admins and ask for a confirm and a reason first.

/** Saves the reason for the next change (it goes into that change's audit row), then makes the change. */
export async function withReason<T>(reason: string, change: () => Promise<T>) {
  if (reason.trim()) await api.setChangeReason(reason.trim())
  return change()
}

/** The reason box inside an edit form. */
export function ReasonField({ value, onChange, required = false }: { value: string; onChange: (value: string) => void; required?: boolean }) {
  const t = useT()
  return (
    <Field id="edit-reason" label={required ? t("admin.reason") : t("admin.reasonOptional")} hint={t("admin.reasonHint")} className="sm:col-span-2">
      <Textarea id="edit-reason" value={value} maxLength={300} required={required} onChange={(event) => onChange(event.target.value)} />
    </Field>
  )
}

/** A confirm step with a reason box. reasonRequired false: the reason is optional. */
export function ReasonDialog({
  title,
  detail,
  confirmLabel,
  destructive = false,
  reasonRequired = true,
  canConfirm = true,
  children,
  onConfirm,
  onClose,
}: {
  title: string
  detail?: string
  confirmLabel: string
  destructive?: boolean
  reasonRequired?: boolean
  canConfirm?: boolean
  children?: ReactNode
  onConfirm: (reason: string) => Promise<unknown>
  onClose: () => void
}) {
  const t = useT()
  const { toast } = useOps()
  const [reason, setReason] = useState("")
  const [busy, setBusy] = useState(false)
  const ready = canConfirm && (!reasonRequired || reason.trim().length > 0)
  return (
    <Dialog title={title} description={detail} onClose={onClose} closeLabel={t("common.close")}>
      <form
        className="flex flex-col gap-3"
        data-testid="reason-dialog"
        onSubmit={(event) => {
          event.preventDefault()
          if (!ready || busy) return
          setBusy(true)
          onConfirm(reason.trim())
            .then(() => onClose())
            .catch((caught) => {
              toast(errorText(caught, t("ops.actionFailed")))
              setBusy(false)
            })
        }}
      >
        {children}
        <Field id="change-reason" label={reasonRequired ? t("admin.reason") : t("admin.reasonOptional")} hint={t("admin.reasonHint")}>
          <Textarea id="change-reason" value={reason} maxLength={300} required={reasonRequired} onChange={(event) => setReason(event.target.value)} />
        </Field>
        <div className="mt-2 flex justify-end gap-2">
          <Button type="button" variant="outline" className="min-h-11" onClick={onClose}>
            {t("ops.form.cancel")}
          </Button>
          <Button type="submit" variant={destructive ? "destructive" : "default"} className="min-h-11" disabled={busy || !ready}>
            {busy ? t("common.saving") : confirmLabel}
          </Button>
        </div>
      </form>
    </Dialog>
  )
}

/** One action button that opens a ReasonDialog. Platform admins only unless anyone is set. */
export function ReasonAction({
  label,
  icon,
  title,
  detail,
  confirmLabel,
  destructive,
  reasonRequired,
  variant = "outline",
  anyone = false,
  testId,
  children,
  run,
}: {
  label: string
  icon?: ReactNode
  title: string
  detail?: string
  confirmLabel?: string
  destructive?: boolean
  reasonRequired?: boolean
  variant?: "outline" | "destructive" | "default" | "ghost"
  anyone?: boolean
  testId?: string
  children?: ReactNode
  run: (reason: string) => Promise<unknown>
}) {
  const { isPlatform } = useOps()
  const [open, setOpen] = useState(false)
  if (!isPlatform && !anyone) return null
  return (
    <>
      <Button variant={variant} className="min-h-11" data-testid={testId} onClick={() => setOpen(true)}>
        {icon} {label}
      </Button>
      {open && (
        <ReasonDialog title={title} detail={detail} confirmLabel={confirmLabel ?? label} destructive={destructive} reasonRequired={reasonRequired} onConfirm={run} onClose={() => setOpen(false)}>
          {children}
        </ReasonDialog>
      )}
    </>
  )
}

/** Archive (hide from lists, kept) or Restore one record. */
export function ArchiveAction({ kind, id, name, archivedAt, onDone }: { kind: ArchiveKind; id: string; name: string; archivedAt?: string | null; onDone?: () => void }) {
  const t = useT()
  const { toast } = useOps()
  if (archivedAt)
    return (
      <ReasonAction
        label={t("admin.restore")}
        icon={<ArchiveRestore className="size-4" aria-hidden />}
        title={t("admin.restoreTitle", { name })}
        detail={t("admin.restoreDetail")}
        testId="restore-record"
        run={async (reason) => {
          await api.restoreRecord(kind, id, reason)
          toast(t("admin.restored", { name }))
          onDone?.()
        }}
      />
    )
  return (
    <ReasonAction
      label={t("admin.archive")}
      icon={<Archive className="size-4" aria-hidden />}
      title={t("admin.archiveTitle", { name })}
      detail={t("admin.archiveDetail")}
      destructive
      testId="archive-record"
      run={async (reason) => {
        await api.archiveRecord(kind, id, reason)
        toast(t("admin.archived", { name }))
        onDone?.()
      }}
    />
  )
}

/** Bulk archive or restore of the ticked rows: one confirm, one reason, one audit row per record. */
export function BulkArchive({ kind, rows, onDone }: { kind: ArchiveKind; rows: { id: string; archivedAt?: string | null }[]; onDone: () => void }) {
  const t = useT()
  const { toast } = useOps()
  const toArchive = rows.filter((row) => !row.archivedAt)
  const toRestore = rows.filter((row) => row.archivedAt)
  return (
    <>
      {toArchive.length > 0 && (
        <BulkReasonAction
          label={t("admin.bulkArchive", { count: toArchive.length })}
          title={t("admin.bulkArchiveTitle", { count: toArchive.length })}
          destructive
          run={async (reason) => {
            const failed = await eachRecord(toArchive, (row) => api.archiveRecord(kind, row.id, reason))
            toast(failed ? t("admin.bulkSomeFailed", { done: toArchive.length - failed.count, failed: failed.count, why: failed.message }) : t("admin.bulkDone", { count: toArchive.length }))
            onDone()
          }}
        />
      )}
      {toRestore.length > 0 && (
        <BulkReasonAction
          label={t("admin.bulkRestore", { count: toRestore.length })}
          title={t("admin.bulkRestoreTitle", { count: toRestore.length })}
          run={async (reason) => {
            const failed = await eachRecord(toRestore, (row) => api.restoreRecord(kind, row.id, reason))
            toast(failed ? t("admin.bulkSomeFailed", { done: toRestore.length - failed.count, failed: failed.count, why: failed.message }) : t("admin.bulkDone", { count: toRestore.length }))
            onDone()
          }}
        />
      )}
    </>
  )
}

/** A bulk action in the bulk bar with one confirm and one reason. Platform admins only. */
export function BulkReasonAction({ label, title, destructive, run }: { label: string; title: string; destructive?: boolean; run: (reason: string) => Promise<unknown> }) {
  const t = useT()
  return <ReasonAction label={label} title={title} detail={t("admin.bulkDetail")} confirmLabel={label} destructive={destructive} testId="bulk-action" run={run} />
}

/** Runs the action on each record in turn; one failure does not stop the rest. */
export async function eachRecord<T>(rows: T[], action: (row: T) => Promise<unknown>) {
  let count = 0
  let message = ""
  for (const row of rows) {
    try {
      await action(row)
    } catch (caught) {
      count += 1
      message = errorText(caught, "")
    }
  }
  return count ? { count, message } : undefined
}

export function ArchivedBadge({ at }: { at?: string | null }) {
  const t = useT()
  if (!at) return null
  return (
    <Badge variant="outline" data-testid="archived-badge">
      {t("admin.archivedBadge")}
    </Badge>
  )
}

/** "Show archived" for platform admins; everyone else never sees archived records. */
export function useShowArchived(screen: string) {
  const t = useT()
  const { isPlatform } = useOps()
  const [stored, setStored] = useStored<string>(`flyt-ops-archived:${screen}`, "no")
  const show = isPlatform && stored === "yes"
  const toggle = isPlatform ? (
    <label className="inline-flex min-h-11 cursor-pointer items-center gap-2 text-sm">
      <input type="checkbox" className="size-4 accent-[var(--primary)]" checked={show} data-testid="show-archived" onChange={(event) => setStored(event.target.checked ? "yes" : "no")} />
      {t("admin.showArchived")}
    </label>
  ) : null
  return { show, toggle, visible: <T extends { archivedAt?: string | null }>(row: T) => show || !row.archivedAt }
}

/** Move a driver or a car to another firm, with a reason. Platform admins only. */
export function MoveFirmAction({ kind, id, name, firmId, firms }: { kind: "driver" | "car"; id: string; name: string; firmId: string; firms: { id: string; name: string; archivedAt?: string | null }[] }) {
  const t = useT()
  const { toast } = useOps()
  const choices = firms.filter((firm) => firm.id !== firmId && !firm.archivedAt)
  const [to, setTo] = useState(choices[0]?.id ?? "")
  if (!choices.length) return null
  return (
    <ReasonAction
      label={t("admin.moveFirm")}
      title={t("admin.moveFirmTitle", { name })}
      detail={t("admin.moveFirmDetail")}
      testId="move-firm"
      run={async (reason) => {
        await api.moveToFirm(kind, id, to, reason)
        toast(t("admin.moved", { name }))
      }}
    >
      <Field id="move-firm" label={t("admin.moveFirmTo")}>
        <Select id="move-firm" value={to} onChange={(event) => setTo(event.target.value)}>
          {choices.map((firm) => (
            <option key={firm.id} value={firm.id}>
              {firm.name}
            </option>
          ))}
        </Select>
      </Field>
    </ReasonAction>
  )
}
