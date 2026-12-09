"use client"

import { DayInput } from "@/components/ui/day-input"
import { Download } from "lucide-react"
import { useMemo, useState } from "react"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Field, Input, Select } from "@/components/ui/input"
import { Table, TBody, Td, Th, THead, Tr } from "@/components/ui/table"
import * as api from "@/lib/api"
import { downloadCsv } from "@/lib/csv"
import { formatDate } from "@/lib/format"
import { useT } from "@/lib/i18n"
import type { AuditEntry } from "@/lib/types"
import type { SignInEvent } from "@/lib/api"
import { useLive } from "@/lib/use-live"
import { useOps } from "./ops-context"
import { Card, LoadError, Loading, PageHeader, PlatformOnly } from "./ops-ui"

const PAGE = 50

/** Short text for one value in a change. */
function show(value: unknown): string {
  if (value === null || value === undefined || value === "") return "–"
  if (typeof value === "object") return JSON.stringify(value)
  return String(value)
}

/** "fee_percent: 12 → 15" for a change, "name: Kigali Cabs" for an add or remove. */
export function describeChanges(entry: AuditEntry): string[] {
  // Step 9: the reason given for the change is its own line, first.
  const reason = (entry.changes as Record<string, unknown>)._reason
  const lines = Object.entries(entry.changes).filter(([field]) => field !== "_reason").map(([field, value]) => {
    if (entry.action === "changed" && value && typeof value === "object" && "to" in value) {
      const change = value as { from?: unknown; to?: unknown }
      return `${field}: ${show(change.from)} → ${show(change.to)}`
    }
    return `${field}: ${show(value)}`
  })
  return typeof reason === "string" && reason ? [`Reason: ${reason}`, ...lines] : lines
}

/** Who changed what and when. Written by the database, never edited. Platform admins only. */
function AuditChanges({ tabs }: { tabs: React.ReactNode }) {
  const t = useT()
  const { isPlatform } = useOps()
  const { data, error } = useLive(api.getAuditLog, ["audit"])
  const [entity, setEntity] = useState("")
  const [actor, setActor] = useState("")
  const [search, setSearch] = useState("")
  const [from, setFrom] = useState("")
  const [to, setTo] = useState("")
  const [shown, setShown] = useState(PAGE)
  const entities = useMemo(() => [...new Set((data ?? []).map((row) => row.entity))].sort(), [data])
  const actors = useMemo(() => [...new Set((data ?? []).map((row) => row.actorName))].sort(), [data])
  if (!isPlatform) return <PlatformOnly />
  if (error && !data) return <LoadError error={error} />
  if (!data) return <Loading />
  const query = search.trim().toLowerCase()
  const rows = data.filter((row) => {
    const day = row.at.slice(0, 10)
    if (entity && row.entity !== entity) return false
    if (actor && row.actorName !== actor) return false
    if (from && day < from) return false
    if (to && day > to) return false
    if (query && !`${row.entityId} ${describeChanges(row).join(" ")}`.toLowerCase().includes(query)) return false
    return true
  })

  return (
    <>
      {tabs}
      <PageHeader
        title={t("audit.title")}
        detail={t("audit.detail")}
        action={
          <Button
            variant="outline"
            className="min-h-11"
            disabled={!rows.length}
            onClick={() =>
              downloadCsv(
                `flyt-audit-log-${new Date().toISOString().slice(0, 10)}.csv`,
                [t("audit.when"), t("audit.who"), t("audit.role"), t("audit.action"), t("audit.what"), t("audit.record"), t("audit.changes")],
                rows.map((row) => [row.at, row.actorName, row.actorRole, row.action, row.entity, row.entityId, describeChanges(row).join("; ")]),
              )
            }
          >
            <Download className="size-4" aria-hidden /> {t("csv.download")}
          </Button>
        }
      />
      <Card>
        <div className="mb-4 grid gap-3 sm:grid-cols-2 lg:grid-cols-5">
          <Field id="audit-entity" label={t("audit.what")}>
            <Select id="audit-entity" value={entity} onChange={(event) => (setEntity(event.target.value), setShown(PAGE))}>
              <option value="">{t("audit.all")}</option>
              {entities.map((name) => (
                <option key={name} value={name}>
                  {name}
                </option>
              ))}
            </Select>
          </Field>
          <Field id="audit-actor" label={t("audit.who")}>
            <Select id="audit-actor" value={actor} onChange={(event) => (setActor(event.target.value), setShown(PAGE))}>
              <option value="">{t("audit.everyone")}</option>
              {actors.map((name) => (
                <option key={name} value={name}>
                  {name}
                </option>
              ))}
            </Select>
          </Field>
          <Field id="audit-from" label={t("audit.from")}>
            <DayInput id="audit-from" value={from} onChange={(event) => (setFrom(event.target.value), setShown(PAGE))} />
          </Field>
          <Field id="audit-to" label={t("audit.to")}>
            <DayInput id="audit-to" value={to} onChange={(event) => (setTo(event.target.value), setShown(PAGE))} />
          </Field>
          <Field id="audit-search" label={t("audit.search")}>
            <Input id="audit-search" type="search" value={search} onChange={(event) => (setSearch(event.target.value), setShown(PAGE))} />
          </Field>
        </div>
        <Table className="min-w-[760px]">
          <THead>
            <tr>
              <Th>{t("audit.when")}</Th>
              <Th>{t("audit.who")}</Th>
              <Th>{t("audit.action")}</Th>
              <Th>{t("audit.record")}</Th>
              <Th>{t("audit.changes")}</Th>
            </tr>
          </THead>
          <TBody>
            {rows.slice(0, shown).map((row) => (
              <Tr key={row.id}>
                <Td className="whitespace-nowrap tabular-nums">
                  {formatDate(row.at)}
                </Td>
                <Td>
                  <span className="font-semibold">{row.actorName}</span>
                  <span className="block text-xs text-muted-foreground">{row.actorRole}</span>
                </Td>
                <Td>
                  <Badge variant={row.action === "removed" ? "destructive" : row.action === "added" ? "default" : "outline"}>{t(`audit.action.${row.action}`)}</Badge>
                </Td>
                <Td>
                  <span className="font-medium">{row.entity}</span>
                  <span className="block break-all text-xs text-muted-foreground">{row.entityId}</span>
                </Td>
                <Td>
                  <ul className="max-w-md text-xs">
                    {describeChanges(row).map((line) => (
                      <li key={line} className="break-words">
                        {line}
                      </li>
                    ))}
                  </ul>
                </Td>
              </Tr>
            ))}
          </TBody>
        </Table>
        {rows.length === 0 && <p className="py-6 text-center text-sm text-muted-foreground">{t("audit.empty")}</p>}
        <div className="mt-3 flex flex-wrap items-center justify-between gap-2 text-sm text-muted-foreground">
          <span>{t("audit.count", { shown: Math.min(shown, rows.length), count: rows.length })}</span>
          {shown < rows.length && (
            <Button variant="outline" className="min-h-11" onClick={() => setShown((value) => value + PAGE)}>
              {t("audit.more")}
            </Button>
          )}
        </div>
        <p className="mt-2 text-xs text-muted-foreground">{t("audit.note")}</p>
      </Card>
    </>
  )
}

/** The audit log: changes, and (Step 3b) sign-in history. Platform admins only. */
export function AuditScreen() {
  const t = useT()
  const [view, setView] = useState<"changes" | "signins">("changes")
  const tabs = (
    <div role="tablist" aria-label={t("audit.title")} className="mb-4 inline-flex rounded-xl border bg-card p-1">
      {(["changes", "signins"] as const).map((item) => (
        <button key={item} role="tab" type="button" aria-selected={view === item} onClick={() => setView(item)} className={`min-h-10 rounded-lg px-4 text-sm font-semibold ${view === item ? "bg-primary text-primary-foreground" : "text-muted-foreground"}`}>
          {item === "changes" ? t("audit.title") : t("signin.history.tab")}
        </button>
      ))}
    </div>
  )
  return view === "changes" ? <AuditChanges tabs={tabs} /> : <SignInHistory tabs={tabs} />
}

function SignInHistory({ tabs }: { tabs: React.ReactNode }) {
  const t = useT()
  const { isPlatform } = useOps()
  const { data, error } = useLive(api.getSignInHistory, ["audit"])
  const [search, setSearch] = useState("")
  const [shown, setShown] = useState(PAGE)
  if (!isPlatform) return <PlatformOnly />
  if (error && !data) return <LoadError error={error} />
  if (!data) return <Loading />
  const query = search.trim().toLowerCase()
  const rows: SignInEvent[] = data.filter((row) => !query || row.email.includes(query))
  return (
    <>
      {tabs}
      <PageHeader title={t("signin.history.tab")} detail={t("signin.history.detail")} />
      <Card>
        <Field id="signin-search" label={t("audit.search")} className="mb-4 max-w-sm">
          <Input id="signin-search" type="search" value={search} onChange={(event) => (setSearch(event.target.value), setShown(PAGE))} />
        </Field>
        {rows.length ? (
          <Table className="min-w-[640px]">
            <THead>
              <tr>
                <Th>{t("signin.history.when")}</Th>
                <Th>{t("signin.history.who")}</Th>
                <Th>{t("signin.history.what")}</Th>
                <Th>{t("signin.history.where")}</Th>
                <Th>{t("signin.history.device")}</Th>
              </tr>
            </THead>
            <TBody>
              {rows.slice(0, shown).map((row) => (
                <Tr key={row.id}>
                  <Td className="whitespace-nowrap tabular-nums">{formatDate(row.at)}</Td>
                  <Td>{row.email}</Td>
                  <Td>
                    <Badge variant={row.event === "failed_sign_in" ? "destructive" : "outline"}>{t(`signin.event.${row.event}`)}</Badge>
                  </Td>
                  <Td>{t(`signin.portal.${row.portal}`)}</Td>
                  <Td className="max-w-64 truncate text-xs text-muted-foreground" title={row.userAgent}>
                    {row.userAgent ?? "–"}
                  </Td>
                </Tr>
              ))}
            </TBody>
          </Table>
        ) : (
          <p className="text-sm text-muted-foreground">{t("signin.history.empty")}</p>
        )}
        {rows.length > shown && (
          <Button variant="outline" className="mt-4 min-h-11" onClick={() => setShown((value) => value + PAGE)}>
            {t("audit.more")}
          </Button>
        )}
      </Card>
    </>
  )
}
