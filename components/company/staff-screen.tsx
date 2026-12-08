"use client"

import { Mail, Trash2, X } from "lucide-react"
import { useState } from "react"
import { Button } from "@/components/ui/button"
import { Dialog } from "@/components/ui/dialog"
import { Field, Select } from "@/components/ui/input"
import { Table, TBody, Td, Th, THead, Tr } from "@/components/ui/table"
import { errorText } from "@/components/ops/ops-context"
import * as api from "@/lib/api"
import { companyMonth } from "@/lib/company"
import { formatDay, formatMoney, formatPhone } from "@/lib/format"
import { useT } from "@/lib/i18n"
import { useLive } from "@/lib/use-live"
import type { CompanyBenefit, Rider } from "@/lib/types"
import { BenefitList } from "./benefits"
import { useCompany } from "./company-context"
import { useCompanyData } from "./company-data"
import { Card, LoadError, NoCompany, PageHeader } from "./company-ui"

const loadExtras = () => Promise.all([api.getBenefits(), api.getInvites()]).then(([benefits, invites]) => ({ benefits, invites }))

/**
 * Staff (Step 10): invite people by email; they accept in the Flyt App with an account on that email.
 * Each person is in a staff group that says what the company pays. Only an approved, active company invites.
 */
export function CompanyStaff() {
  const t = useT()
  const { toast, readOnly } = useCompany()
  const { data, error } = useCompanyData()
  const extras = useLive(loadExtras, ["companies", "riders"])
  const [inviting, setInviting] = useState(false)
  const [removing, setRemoving] = useState<Rider>()
  const [busy, setBusy] = useState(false)
  if (error && !data) return <LoadError error={error} />
  if (!data) return <NoCompany />
  const active = data.company.status === "active" && !data.company.archivedAt
  const canEdit = !readOnly && active
  const benefits = (extras.data?.benefits ?? []).filter((benefit) => benefit.companyId === data.company.id)
  const invites = (extras.data?.invites ?? []).filter((invite) => invite.companyId === data.company.id)
  const open = invites.filter((invite) => !invite.acceptedAt && !invite.declinedAt && !invite.revokedAt)
  const groupName = (id?: string) => benefits.find((benefit) => benefit.id === id)?.name

  async function act(action: () => Promise<unknown>, done: string) {
    setBusy(true)
    try {
      await action()
      toast(done)
      setRemoving(undefined)
    } catch (caught) {
      toast(errorText(caught, t("ops.actionFailed")))
    } finally {
      setBusy(false)
    }
  }

  return (
    <>
      <PageHeader
        title={t("company.staff.title")}
        detail={t("company.staff.detail2", { count: data.staff.length, total: data.company.staffCount })}
        action={
          canEdit && (
            <Button className="min-h-11" onClick={() => setInviting(true)}>
              <Mail className="size-4" /> {t("invite.button")}
            </Button>
          )
        }
      />
      {!active && <p className="mb-4 rounded-xl bg-warning-soft p-3 text-sm text-warning-foreground">{t("company.notActive")}</p>}
      <Card>
        {data.staff.length ? (
          <Table className="min-w-[640px]">
            <THead>
              <tr>
                <Th>{t("company.staff.name")}</Th>
                <Th>{t("benefit.group")}</Th>
                <Th className="text-right">{t("company.staff.monthTrips")}</Th>
                <Th className="text-right">{t("split.companyPaid")}</Th>
                <Th>{t("company.staff.routes")}</Th>
                {canEdit && <Th className="text-right">{t("company.staff.action")}</Th>}
              </tr>
            </THead>
            <TBody>
              {data.staff.map((rider) => {
                const month = companyMonth(data.trips.filter((trip) => trip.riderId === rider.id), data.company.id)
                const routes = data.routes.filter((route) => route.riderIds.includes(rider.id))
                return (
                  <Tr key={rider.id}>
                    <Td className="font-semibold">
                      {rider.name}
                      <span className="block text-xs font-normal text-muted-foreground">{rider.email ?? formatPhone(rider.phone)}</span>
                    </Td>
                    <Td>
                      {canEdit && benefits.length ? (
                        <GroupSelect rider={rider} benefits={benefits} disabled={busy} onChange={(benefitId) => void act(() => api.setStaffBenefit(rider.id, benefitId), t("benefit.moved", { name: rider.name }))} />
                      ) : (
                        groupName(rider.benefitId) ?? (benefits.length ? benefits.find((benefit) => benefit.active)?.name : t("benefit.fullDefault"))
                      )}
                    </Td>
                    <Td className="text-right tabular-nums">{month.trips}</Td>
                    <Td className="text-right tabular-nums">{formatMoney(month.spend)}</Td>
                    <Td>{routes.map((route) => route.name).join(", ") || "—"}</Td>
                    {canEdit && (
                      <Td className="text-right">
                        <Button size="sm" variant="outline" className="min-h-11" onClick={() => setRemoving(rider)} aria-label={t("company.staff.removeLabel", { name: rider.name })}>
                          <Trash2 className="size-4" /> {t("company.staff.remove")}
                        </Button>
                      </Td>
                    )}
                  </Tr>
                )
              })}
            </TBody>
          </Table>
        ) : (
          <p className="text-sm text-muted-foreground">{t("company.staff.none2")}</p>
        )}
      </Card>
      <div className="mt-4 grid grid-cols-1 gap-4 lg:grid-cols-2">
        <Card title={t("invite.openTitle", { count: open.length })}>
          {invites.length ? (
            <ul className="divide-y text-sm">
              {invites.slice(0, 30).map((invite) => {
                const state = invite.acceptedAt ? "accepted" : invite.declinedAt ? "declined" : invite.revokedAt ? "revoked" : "open"
                return (
                  <li key={invite.id} className="flex flex-wrap items-center gap-2 py-2">
                    <span className="min-w-0 flex-1">
                      <span className="block truncate font-medium">{invite.email}</span>
                      <span className="block text-xs text-muted-foreground">
                        {t(`invite.state.${state}`)} · {formatDay(invite.acceptedAt ?? invite.declinedAt ?? invite.revokedAt ?? invite.createdAt)}
                        {groupName(invite.benefitId) ? ` · ${groupName(invite.benefitId)}` : ""}
                      </span>
                    </span>
                    {canEdit && state === "open" && (
                      <Button size="sm" variant="outline" className="min-h-11" disabled={busy} onClick={() => void act(() => api.revokeInvite(invite.id), t("invite.revoked", { email: invite.email }))} aria-label={t("invite.revokeLabel", { email: invite.email })}>
                        <X className="size-4" /> {t("invite.revoke")}
                      </Button>
                    )}
                  </li>
                )
              })}
            </ul>
          ) : (
            <p className="text-sm text-muted-foreground">{t("invite.none")}</p>
          )}
          <p className="mt-3 text-xs text-muted-foreground">{t("invite.howNote")}</p>
        </Card>
        <Card title={t("benefit.title")}>
          <p className="mb-2 text-xs text-muted-foreground">{t("benefit.detail")}</p>
          <BenefitList companyId={data.company.id} benefits={benefits} canEdit={canEdit} onSaved={toast} />
        </Card>
      </div>
      {canEdit && inviting && <InviteDialog companyId={data.company.id} benefits={benefits.filter((benefit) => benefit.active)} onClose={() => setInviting(false)} />}
      {canEdit && removing && (
        <Dialog title={t("company.staff.removeTitle", { name: removing.name })} description={t("company.staff.removeDetail")} onClose={() => setRemoving(undefined)} closeLabel={t("common.close")}>
          <div className="flex justify-end gap-2">
            <Button variant="outline" className="min-h-11" onClick={() => setRemoving(undefined)}>
              {t("ops.form.cancel")}
            </Button>
            <Button variant="destructive" className="min-h-11" disabled={busy} onClick={() => void act(() => api.removeStaff(removing.companyId ?? "", removing.id), t("company.staff.removed", { name: removing.name }))}>
              {t("company.staff.remove")}
            </Button>
          </div>
        </Dialog>
      )}
    </>
  )
}

function GroupSelect({ rider, benefits, disabled, onChange }: { rider: Rider; benefits: CompanyBenefit[]; disabled: boolean; onChange: (benefitId: string | undefined) => void }) {
  const t = useT()
  return (
    <Select aria-label={t("benefit.groupFor", { name: rider.name })} value={rider.benefitId ?? ""} disabled={disabled} onChange={(event) => onChange(event.target.value || undefined)} className="min-w-36">
      <option value="">{t("benefit.defaultGroup")}</option>
      {benefits.map((benefit) => (
        <option key={benefit.id} value={benefit.id}>
          {benefit.name}
        </option>
      ))}
    </Select>
  )
}

function InviteDialog({ companyId, benefits, onClose }: { companyId: string; benefits: CompanyBenefit[]; onClose: () => void }) {
  const t = useT()
  const { toast } = useCompany()
  const [busy, setBusy] = useState(false)
  const [emails, setEmails] = useState("")
  const [benefitId, setBenefitId] = useState(benefits[0]?.id ?? "")
  const [error, setError] = useState("")
  async function submit(event: React.FormEvent) {
    event.preventDefault()
    setBusy(true)
    setError("")
    try {
      const list = emails.split(/[\s,;]+/).filter(Boolean)
      const added = await api.inviteStaff(companyId, list, benefitId || undefined)
      toast(t("invite.sent", { count: added }))
      onClose()
    } catch (caught) {
      setError(errorText(caught, t("ops.actionFailed")))
      setBusy(false)
    }
  }
  return (
    <Dialog title={t("invite.button")} description={t("invite.detail")} onClose={onClose} closeLabel={t("common.close")}>
      <form className="flex flex-col gap-3" onSubmit={(event) => void submit(event)}>
        <Field id="invite-emails" label={t("invite.emails")} hint={t("invite.emailsHint")}>
          <textarea
            id="invite-emails"
            required
            rows={4}
            value={emails}
            onChange={(event) => setEmails(event.target.value)}
            placeholder="name@company.rw"
            className="w-full rounded-lg border bg-card px-3 py-2 text-sm outline-none focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/40"
          />
        </Field>
        {benefits.length > 0 && (
          <Field id="invite-group" label={t("benefit.group")}>
            <Select id="invite-group" value={benefitId} onChange={(event) => setBenefitId(event.target.value)}>
              {benefits.map((benefit) => (
                <option key={benefit.id} value={benefit.id}>
                  {benefit.name}
                </option>
              ))}
            </Select>
          </Field>
        )}
        {error && (
          <p role="alert" className="text-sm text-destructive">
            {error}
          </p>
        )}
        <div className="mt-2 flex justify-end gap-2">
          <Button type="button" variant="outline" className="min-h-11" onClick={onClose}>
            {t("ops.form.cancel")}
          </Button>
          <Button type="submit" className="min-h-11" disabled={busy}>
            {busy ? t("common.saving") : t("invite.send")}
          </Button>
        </div>
      </form>
    </Dialog>
  )
}
