"use client"

import { Copy, KeyRound, LogOut, Mail, Power } from "lucide-react"
import { useState } from "react"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Dialog } from "@/components/ui/dialog"
import { Field, Input, Select } from "@/components/ui/input"
import { Table, TBody, Td, Th, THead, Tr } from "@/components/ui/table"
import { accountState, TEMP_PASSWORD_HOURS, type AccountKind, type LoginAccount } from "@/lib/accounts"
import * as api from "@/lib/api"
import { formatDate, formatPhone } from "@/lib/format"
import { useT, type TranslationKey } from "@/lib/i18n"
import { useLive } from "@/lib/use-live"
import { useOps } from "./ops-context"
import { useOpsData } from "./ops-data"
import { Card, LoadError, Loading, PageHeader } from "./ops-ui"
import { ReasonDialog } from "./record-actions"

type Action = "temp" | "code" | "signout" | "off" | "on"
const stateVariant = { on: "outline", noLogin: "secondary", tempPassword: "secondary", tempExpired: "destructive", off: "destructive" } as const

/**
 * Step 17: Ops > Accounts. Platform admins see every login (customers, drivers, team) and can give a temporary
 * password, send a reset code, sign a login out everywhere, or switch its access off and on, each with a reason (audit
 * log). Passwords are never shown or readable, except a new temporary password, once. Firm admins see their own
 * drivers' sign-in history, read only.
 */
export function AccountsScreen() {
  const { isPlatform } = useOps()
  return isPlatform ? <AllAccounts /> : <FirmDriverHistory />
}

function AllAccounts() {
  const t = useT()
  const { toast } = useOps()
  const accounts = useLive(api.getAccounts, ["riders", "drivers", "admins", "audit"])
  const [search, setSearch] = useState("")
  const [kind, setKind] = useState<"" | AccountKind>("")
  const [acting, setActing] = useState<{ row: LoginAccount; action: Action }>()
  const [password, setPassword] = useState<{ row: LoginAccount; value: string }>()
  if (accounts.error && !accounts.data) return <LoadError error={accounts.error} />
  if (!accounts.data) return <Loading />
  const query = search.trim().toLowerCase()
  const rows = accounts.data.filter((row) => (!kind || row.kind === kind) && (!query || [row.name, row.email, row.phone, row.detail].some((part) => part?.toLowerCase().includes(query))))

  const run = async (row: LoginAccount, action: Action, reason: string) => {
    if (action === "temp") setPassword({ row, value: await api.giveTempPassword(row.kind, row.id, reason) })
    else if (action === "code") toast((await api.sendResetCode(row.kind, row.id, reason)).note ?? t("accounts.codeSent"))
    else if (action === "signout") {
      await api.signOutEverywhere(row.kind, row.id, reason)
      toast(t("accounts.signedOut"))
    } else {
      await api.setAccountAccess(row.kind, row.id, action === "on", reason)
      toast(t(action === "on" ? "accounts.accessOnDone" : "accounts.accessOffDone"))
    }
  }

  return (
    <>
      <PageHeader title={t("accounts.title")} detail={t("accounts.detail")} />
      <Card>
        <div className="mb-4 flex flex-wrap gap-3">
          <Field id="accounts-search" label={t("accounts.search")} className="min-w-56 flex-1">
            <Input id="accounts-search" type="search" value={search} onChange={(event) => setSearch(event.target.value)} />
          </Field>
          <Field id="accounts-kind" label={t("accounts.kind")}>
            <Select id="accounts-kind" value={kind} onChange={(event) => setKind(event.target.value as "" | AccountKind)}>
              <option value="">{t("accounts.kind.all")}</option>
              <option value="customer">{t("accounts.kind.customer")}</option>
              <option value="driver">{t("accounts.kind.driver")}</option>
              <option value="staff">{t("accounts.kind.staff")}</option>
            </Select>
          </Field>
        </div>
        <Table className="min-w-[980px]">
          <THead>
            <tr>
              <Th>{t("accounts.who")}</Th>
              <Th>{t("accounts.login")}</Th>
              <Th>{t("accounts.state")}</Th>
              <Th>{t("accounts.lastSignIn")}</Th>
              <Th>{t("accounts.actions")}</Th>
            </tr>
          </THead>
          <TBody>
            {rows.map((row) => {
              const state = accountState(row)
              return (
                <Tr key={`${row.kind}-${row.id}`} data-testid="account-row">
                  <Td>
                    <span className="block font-medium">{row.name}</span>
                    <span className="block text-xs text-muted-foreground">
                      {t(`accounts.kind.${row.kind}` as TranslationKey)}
                      {row.detail ? ` · ${row.kind === "staff" ? t(`ops.settings.roles.${row.detail}` as TranslationKey) : row.detail}` : ""}
                      {row.archivedAt ? ` · ${t("accounts.archived")}` : ""}
                    </span>
                  </Td>
                  <Td>
                    <span className="block">{row.email ?? "—"}</span>
                    <span className="block text-xs text-muted-foreground">{row.phone ? formatPhone(row.phone) : ""}</span>
                  </Td>
                  <Td>
                    <Badge variant={stateVariant[state]} data-testid="account-state" data-state={state}>
                      {t(`accounts.state.${state}` as TranslationKey)}
                    </Badge>
                    {row.accessOffReason && <span className="mt-1 block max-w-48 text-xs text-muted-foreground">{row.accessOffReason}</span>}
                    {state === "tempPassword" && row.tempPasswordUntil && <span className="mt-1 block text-xs text-muted-foreground">{t("accounts.tempUntil", { time: formatDate(row.tempPasswordUntil) })}</span>}
                  </Td>
                  <Td className="whitespace-nowrap text-sm">{row.lastSignInAt ? formatDate(row.lastSignInAt) : "—"}</Td>
                  <Td>
                    <div className="flex flex-wrap gap-1.5">
                      <Button size="sm" variant="outline" className="min-h-9" disabled={!row.hasLogin || !!row.accessOffAt} onClick={() => setActing({ row, action: "temp" })}>
                        <KeyRound className="size-3.5" /> {t("accounts.temp")}
                      </Button>
                      <Button size="sm" variant="outline" className="min-h-9" disabled={!row.email || !!row.accessOffAt} onClick={() => setActing({ row, action: "code" })}>
                        <Mail className="size-3.5" /> {t("accounts.code")}
                      </Button>
                      <Button size="sm" variant="outline" className="min-h-9" disabled={!row.hasLogin} onClick={() => setActing({ row, action: "signout" })}>
                        <LogOut className="size-3.5" /> {t("accounts.signout")}
                      </Button>
                      <Button size="sm" variant={row.accessOffAt ? "default" : "destructive"} className="min-h-9" onClick={() => setActing({ row, action: row.accessOffAt ? "on" : "off" })}>
                        <Power className="size-3.5" /> {t(row.accessOffAt ? "accounts.on" : "accounts.off")}
                      </Button>
                    </div>
                  </Td>
                </Tr>
              )
            })}
          </TBody>
        </Table>
        {!rows.length && <p className="mt-3 text-sm text-muted-foreground">{t("accounts.none")}</p>}
        <p className="mt-4 text-xs text-muted-foreground">{t("accounts.never")}</p>
      </Card>
      {acting && (
        <ReasonDialog
          title={t(`accounts.dialog.${acting.action}` as TranslationKey, { name: acting.row.name })}
          detail={t(`accounts.dialogDetail.${acting.action}` as TranslationKey, { hours: TEMP_PASSWORD_HOURS })}
          confirmLabel={t(`accounts.confirm.${acting.action}` as TranslationKey)}
          destructive={acting.action === "off" || acting.action === "signout"}
          onClose={() => setActing(undefined)}
          onConfirm={(reason) => run(acting.row, acting.action, reason)}
        />
      )}
      {password && <TempPasswordDialog name={password.row.name} value={password.value} onClose={() => setPassword(undefined)} />}
    </>
  )
}

/** The new temporary password, shown this once. */
function TempPasswordDialog({ name, value, onClose }: { name: string; value: string; onClose: () => void }) {
  const t = useT()
  const [copied, setCopied] = useState(false)
  return (
    <Dialog title={t("accounts.tempShown", { name })} description={t("accounts.tempShownDetail", { hours: TEMP_PASSWORD_HOURS })} onClose={onClose} closeLabel={t("common.close")}>
      <div className="flex items-center gap-2 rounded-xl border bg-secondary p-3">
        <code className="flex-1 select-all font-mono text-lg tracking-wider" data-testid="temp-password">
          {value}
        </code>
        <Button
          size="sm"
          variant="outline"
          className="min-h-10"
          onClick={() => void navigator.clipboard?.writeText(value).then(() => setCopied(true), () => undefined)}
        >
          <Copy className="size-3.5" /> {copied ? t("accounts.copied") : t("accounts.copy")}
        </Button>
      </div>
      <div className="mt-4 flex justify-end">
        <Button className="min-h-11" onClick={onClose}>
          {t("common.done")}
        </Button>
      </div>
    </Dialog>
  )
}

/** Firm admins: their own drivers' sign-ins, read only. */
function FirmDriverHistory() {
  const t = useT()
  const { data } = useOpsData()
  const history = useLive(api.getSignInHistory, ["audit"])
  if (history.error && !history.data) return <LoadError error={history.error} />
  if (!history.data || !data) return <Loading />
  const emails = new Set(data.drivers.map((driver) => driver.email?.toLowerCase()).filter(Boolean))
  const names = new Map(data.drivers.map((driver) => [driver.email?.toLowerCase(), driver.name]))
  const rows = history.data.filter((row) => emails.has(row.email) && row.portal === "driver")
  return (
    <>
      <PageHeader title={t("accounts.firmTitle")} detail={t("accounts.firmDetail")} />
      <Card>
        {rows.length ? (
          <Table className="min-w-[560px]">
            <THead>
              <tr>
                <Th>{t("signin.history.when")}</Th>
                <Th>{t("accounts.who")}</Th>
                <Th>{t("signin.history.what")}</Th>
              </tr>
            </THead>
            <TBody>
              {rows.slice(0, 200).map((row) => (
                <Tr key={row.id}>
                  <Td className="whitespace-nowrap tabular-nums">{formatDate(row.at)}</Td>
                  <Td>{names.get(row.email) ?? row.email}</Td>
                  <Td>
                    <Badge variant={row.event === "failed_sign_in" || row.event === "sign_in_locked" ? "destructive" : "outline"}>{t(`signin.event.${row.event}` as TranslationKey)}</Badge>
                  </Td>
                </Tr>
              ))}
            </TBody>
          </Table>
        ) : (
          <p className="text-sm text-muted-foreground">{t("signin.history.empty")}</p>
        )}
      </Card>
    </>
  )
}
