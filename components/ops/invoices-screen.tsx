"use client"

import { MonthInput } from "@/components/ui/day-input"
import { Download } from "lucide-react"
import { useState } from "react"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Field, Input, Select } from "@/components/ui/input"
import { Table, TBody, Td, Th, THead, Tr } from "@/components/ui/table"
import * as api from "@/lib/api"
import { downloadCsv } from "@/lib/csv"
import { companyInvoicesCsv, feeInvoicesCsv } from "@/lib/exports"
import { nextInvoiceStatus } from "@/lib/invoices"
import { formatMoney, formatMoneyChange, formatMonth } from "@/lib/format"
import { useT, type TranslationKey } from "@/lib/i18n"
import { kigaliMonth } from "@/lib/time"
import type { InvoiceStatus } from "@/lib/types"
import { errorText, useOps } from "./ops-context"
import { useOpsData, type OpsData } from "./ops-data"
import { BulkReasonAction, eachRecord, ReasonAction, withReason } from "./record-actions"
import { useLive } from "@/lib/use-live"
import { Card, LoadError, Loading, PageHeader } from "./ops-ui"

export function InvoiceStatusBadge({ status }: { status: InvoiceStatus }) {
  const t = useT()
  return <Badge variant={status === "paid" ? "secondary" : status === "sent" ? "outline" : "outline"}>{t(`ops.invoiceStatus.${status}` as TranslationKey)}</Badge>
}

function NextStatusButton({ kind, id, status, busy, onMove }: { kind: "fee" | "company"; id: string; status: InvoiceStatus; busy: boolean; onMove: (kind: "fee" | "company", id: string, next: InvoiceStatus) => void }) {
  const t = useT()
  const next = nextInvoiceStatus[status]
  if (!next) return null
  return (
    <Button size="sm" variant="outline" className="min-h-11" disabled={busy} onClick={() => onMove(kind, id, next)}>
      {t(next === "sent" ? "ops.invoices.markSent" : "ops.invoices.markPaid")}
    </Button>
  )
}

/** Flyt Ltd fee invoices to firms, and monthly invoices to client companies. Totals come from the data source. */
export function InvoicesScreen() {
  const t = useT()
  const { isPlatform, toast } = useOps()
  const { data, error } = useOpsData()
  const [period, setPeriod] = useState("")
  const [runPeriod, setRunPeriod] = useState(kigaliMonth())
  const [busy, setBusy] = useState(false)
  if (error && !data) return <LoadError error={error} />
  if (!data) return <Loading />

  const periods = [...new Set([...data.feeInvoices, ...data.companyInvoices].map((invoice) => invoice.period))].sort().reverse()
  const fees = data.feeInvoices.filter((invoice) => !period || invoice.period === period).sort((a, b) => b.period.localeCompare(a.period))
  const bills = data.companyInvoices.filter((invoice) => !period || invoice.period === period).sort((a, b) => b.period.localeCompare(a.period))
  const firmName = (id: string) => data.allFirms.find((firm) => firm.id === id)?.name ?? id
  const companyName = (id: string) => data.companies.find((company) => company.id === id)?.name ?? id

  async function run(action: () => Promise<string>) {
    setBusy(true)
    try {
      toast(await action())
    } catch (caught) {
      toast(errorText(caught, t("ops.actionFailed")))
    } finally {
      setBusy(false)
    }
  }
  const move = (kind: "fee" | "company", id: string, next: InvoiceStatus) => void run(async () => {
    await api.setInvoiceStatus(kind, id, next)
    return t("ops.invoices.moved", { id, status: t(`ops.invoiceStatus.${next}` as TranslationKey) })
  })

  return (
    <>
      <PageHeader
        title={t("ops.invoices.title")}
        detail={isPlatform ? t("ops.invoices.detail") : t("ops.invoices.detailFirm")}
        action={
          <div className="flex flex-wrap gap-2">
            <Button
              variant="outline"
              className="min-h-11"
              disabled={!fees.length}
              onClick={() => {
                const table = feeInvoicesCsv(fees, data.allFirms)
                downloadCsv(`flyt-fee-invoices-${period || "all"}.csv`, table.header, table.rows)
              }}
            >
              <Download className="size-4" aria-hidden /> {t("csv.feeInvoices")}
            </Button>
            {isPlatform && (
              <Button
                variant="outline"
                className="min-h-11"
                disabled={!bills.length}
                onClick={() => {
                  const table = companyInvoicesCsv(bills, data.companies)
                  downloadCsv(`flyt-company-invoices-${period || "all"}.csv`, table.header, table.rows)
                }}
              >
                <Download className="size-4" aria-hidden /> {t("csv.companyInvoices")}
              </Button>
            )}
          </div>
        }
      />
      <div className="mb-4 flex flex-wrap items-end gap-3">
        <Field id="invoice-period" label={t("ops.invoices.period")}>
          <Select id="invoice-period" value={period} onChange={(event) => setPeriod(event.target.value)}>
            <option value="">{t("ops.invoices.allPeriods")}</option>
            {periods.map((item) => (
              <option key={item} value={item}>
                {item}
              </option>
            ))}
          </Select>
        </Field>
        {isPlatform && (
          <form
            className="flex flex-wrap items-end gap-2 sm:ml-auto"
            onSubmit={(event) => {
              event.preventDefault()
              void run(async () => {
                const result = await api.generateInvoices(runPeriod)
                return t("ops.invoices.generated", { period: result.period, created: result.created, refreshed: result.refreshed })
              })
            }}
          >
            <Field id="invoice-run" label={t("ops.invoices.runPeriod")}>
              <MonthInput id="invoice-run" required max={kigaliMonth()} value={runPeriod} onChange={(event) => setRunPeriod(event.target.value)} />
            </Field>
            <Button type="submit" className="min-h-11" disabled={busy}>
              {t("ops.invoices.generate")}
            </Button>
          </form>
        )}
      </div>
      {isPlatform && <p className="mb-4 text-xs text-muted-foreground">{t("ops.invoices.rules")}</p>}
      {isPlatform && <CreditLines data={data} />}
      <div className="grid grid-cols-1 gap-4">
        <Card title={t("ops.invoices.feeTitle")} action={isPlatform && <BulkMarkPaid kind="fee" ids={fees.filter((invoice) => invoice.status === "sent").map((invoice) => invoice.id)} />}>
          {fees.length ? (
            <Table>
              <THead>
                <tr>
                  <Th>{t("ops.invoices.number")}</Th>
                  <Th>{t("ops.invoices.period")}</Th>
                  <Th>{t("ops.invoices.firm")}</Th>
                  <Th className="text-right">{t("ops.invoices.trips")}</Th>
                  <Th className="text-right">{t("ops.invoices.fares")}</Th>
                  <Th className="text-right">{t("ops.invoices.fee")}</Th>
                  <Th>{t("ops.invoices.status")}</Th>
                  {isPlatform && <Th>{t("ops.invoices.action")}</Th>}
                </tr>
              </THead>
              <TBody>
                {fees.map((invoice) => (
                  <Tr key={invoice.id}>
                    <Td className="whitespace-nowrap font-mono text-xs">{invoice.id}</Td>
                    <Td className="whitespace-nowrap">{formatMonth(invoice.period)}</Td>
                    <Td>
                      {firmName(invoice.firmId)}
                      {invoice.adjustments.length > 0 && <span className="block text-xs text-muted-foreground">{t("ops.invoices.adjustments", { count: invoice.adjustments.length, fare: formatMoneyChange(invoice.adjustments.reduce((sum, row) => sum + row.fare, 0)), fee: formatMoneyChange(invoice.adjustments.reduce((sum, row) => sum + row.fee, 0)) })}</span>}
                    </Td>
                    <Td className="text-right tabular-nums">{invoice.tripCount}</Td>
                    <Td className="text-right tabular-nums">{formatMoney(invoice.faresTotal)}</Td>
                    <Td className="text-right font-semibold tabular-nums">{formatMoney(invoice.feeTotal)}</Td>
                    <Td>
                      <InvoiceStatusBadge status={invoice.status} />
                    </Td>
                    {isPlatform && (
                      <Td>
                        <NextStatusButton kind="fee" id={invoice.id} status={invoice.status} busy={busy} onMove={move} />
                      </Td>
                    )}
                  </Tr>
                ))}
              </TBody>
            </Table>
          ) : (
            <p className="text-sm text-muted-foreground">{t("ops.invoices.none")}</p>
          )}
        </Card>
        {isPlatform && (
          <Card title={t("ops.invoices.companyTitle")} action={<BulkMarkPaid kind="company" ids={bills.filter((invoice) => invoice.status === "sent").map((invoice) => invoice.id)} />}>
            {bills.length ? (
              <Table>
                <THead>
                  <tr>
                    <Th>{t("ops.invoices.number")}</Th>
                    <Th>{t("ops.invoices.period")}</Th>
                    <Th>{t("ops.invoices.company")}</Th>
                    <Th className="text-right">{t("ops.invoices.trips")}</Th>
                    <Th className="text-right">{t("ops.invoices.total")}</Th>
                    <Th>{t("ops.invoices.status")}</Th>
                    <Th>{t("ops.invoices.action")}</Th>
                  </tr>
                </THead>
                <TBody>
                  {bills.map((invoice) => (
                    <Tr key={invoice.id}>
                      <Td className="whitespace-nowrap font-mono text-xs">{invoice.id}</Td>
                      <Td className="whitespace-nowrap">{formatMonth(invoice.period)}</Td>
                      <Td>
                        {companyName(invoice.companyId)}
                        {invoice.adjustments.length > 0 && <span className="block text-xs text-muted-foreground">{t("ops.invoices.adjustmentsCompany", { count: invoice.adjustments.length, fare: formatMoneyChange(invoice.adjustments.reduce((sum, row) => sum + row.fare, 0)) })}</span>}
                      </Td>
                      <Td className="text-right tabular-nums">{invoice.tripCount}</Td>
                      <Td className="text-right font-semibold tabular-nums">{formatMoney(invoice.total)}</Td>
                      <Td>
                        <InvoiceStatusBadge status={invoice.status} />
                      </Td>
                      <Td>
                        <NextStatusButton kind="company" id={invoice.id} status={invoice.status} busy={busy} onMove={move} />
                      </Td>
                    </Tr>
                  ))}
                </TBody>
              </Table>
            ) : (
              <p className="text-sm text-muted-foreground">{t("ops.invoices.none")}</p>
            )}
          </Card>
        )}
      </div>
    </>
  )
}

/** Mark every sent invoice shown here paid, with one reason. */
function BulkMarkPaid({ kind, ids }: { kind: "fee" | "company"; ids: string[] }) {
  const t = useT()
  const { toast } = useOps()
  if (!ids.length) return null
  return (
    <BulkReasonAction
      label={t("admin.bulkMarkPaid", { count: ids.length })}
      title={t("admin.bulkMarkPaidTitle", { count: ids.length })}
      run={async (reason) => {
        const failed = await eachRecord(ids, (id) => withReason(reason, () => api.setInvoiceStatus(kind, id, "paid")))
        toast(failed ? t("admin.bulkSomeFailed", { done: ids.length - failed.count, failed: failed.count, why: failed.message }) : t("admin.bulkDone", { count: ids.length }))
      }}
    />
  )
}

/** Step 9: credit (or charge) lines a platform admin adds; they go on the next invoice that is not sent yet. */
function CreditLines({ data }: { data: OpsData }) {
  const t = useT()
  const { toast } = useOps()
  const credits = useLive(() => api.getInvoiceCredits(), ["invoices"])
  const [kind, setKind] = useState<"fee" | "company">("fee")
  const [target, setTarget] = useState("")
  const [fare, setFare] = useState("")
  const [fee, setFee] = useState("")
  const targets = kind === "fee" ? data.allFirms.filter((firm) => !firm.archivedAt) : data.companies.filter((company) => !company.archivedAt)
  const chosen = targets.some((item) => item.id === target) ? target : (targets[0]?.id ?? "")
  const name = (credit: { kind: "fee" | "company"; targetId: string }) => (credit.kind === "fee" ? data.allFirms : data.companies).find((item) => item.id === credit.targetId)?.name ?? credit.targetId
  const billed = new Set([...data.feeInvoices, ...data.companyInvoices].flatMap((invoice) => invoice.adjustments.map((row) => row.creditId).filter(Boolean)))
  const waiting = (credits.data ?? []).filter((credit) => !billed.has(credit.id))
  const fareValue = Number(fare)
  const feeValue = kind === "fee" ? Number(fee || 0) : 0
  const valid = fare.trim() !== "" && Number.isInteger(fareValue) && fareValue !== 0 && Number.isInteger(feeValue) && !!chosen
  return (
    <Card
      title={t("admin.invoice.creditPending")}
      className="mb-4"
      action={
        <ReasonAction
          label={t("admin.invoice.credit")}
          title={t("admin.invoice.creditTitle", { name: targets.find((item) => item.id === chosen)?.name ?? "" })}
          detail={t("admin.invoice.creditDetail")}
          testId="invoice-credit"
          run={async (reason) => {
            if (!valid) throw new Error(t("ops.actionFailed"))
            const credit = await api.addInvoiceCredit(kind, chosen, fareValue, feeValue, reason)
            toast(t("admin.invoice.creditAdded", { period: credit.period }))
            setFare("")
            setFee("")
          }}
        >
          <Field id="credit-kind" label={t("admin.invoice.creditFor")}>
            <Select id="credit-kind" value={kind} onChange={(event) => setKind(event.target.value as "fee" | "company")}>
              <option value="fee">{t("ops.invoices.feeTitle")}</option>
              <option value="company">{t("ops.invoices.companyTitle")}</option>
            </Select>
          </Field>
          <Field id="credit-target" label={kind === "fee" ? t("ops.invoices.firm") : t("ops.invoices.company")}>
            <Select id="credit-target" value={chosen} onChange={(event) => setTarget(event.target.value)}>
              {targets.map((item) => (
                <option key={item.id} value={item.id}>
                  {item.name}
                </option>
              ))}
            </Select>
          </Field>
          <Field id="credit-fare" label={t("admin.invoice.creditFare")}>
            <Input id="credit-fare" type="number" step={1} required inputMode="numeric" value={fare} onChange={(event) => setFare(event.target.value)} />
          </Field>
          {kind === "fee" && (
            <Field id="credit-fee" label={t("admin.invoice.creditFee")}>
              <Input id="credit-fee" type="number" step={1} inputMode="numeric" value={fee} onChange={(event) => setFee(event.target.value)} />
            </Field>
          )}
        </ReasonAction>
      }
    >
      {waiting.length ? (
        <ul className="divide-y text-sm" data-testid="credit-lines">
          {waiting.map((credit) => (
            <li key={credit.id} className="flex flex-wrap items-baseline gap-x-3 py-2">
              <span className="font-medium">{name(credit)}</span>
              <span className="text-muted-foreground">{credit.period}</span>
              <span className="tabular-nums">{formatMoneyChange(credit.fare)}</span>
              {credit.kind === "fee" && <span className="tabular-nums text-muted-foreground">{t("ops.invoices.fee")}: {formatMoneyChange(credit.fee)}</span>}
              <span className="w-full text-muted-foreground">{credit.reason}</span>
            </li>
          ))}
        </ul>
      ) : (
        <p className="text-sm text-muted-foreground">{t("ops.invoices.none")}</p>
      )}
    </Card>
  )
}
