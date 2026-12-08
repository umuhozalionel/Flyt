"use client"

import { CheckCircle2, CircleAlert, RefreshCw } from "lucide-react"
import { useEffect, useState, type ReactNode } from "react"
import { Button } from "@/components/ui/button"
import { Table, TBody, Td, Th, THead, Tr } from "@/components/ui/table"
import * as api from "@/lib/api"
import { dataSource, emergencyNumber } from "@/lib/config"
import { formatDate } from "@/lib/format"
import { useT } from "@/lib/i18n"
import { readMapStatus, type MapStatus } from "@/lib/map-status"
import type { SystemHealth } from "@/lib/types"
import { useOps } from "./ops-context"
import { Card, Loading, PageHeader, PlatformOnly } from "./ops-ui"

const when = (value: string) => formatDate(value)

function Status({ ok, label, detail }: { ok: boolean; label: string; detail?: ReactNode }) {
  return (
    <div className="flex items-start gap-3 rounded-2xl border bg-card p-4">
      {ok ? <CheckCircle2 className="mt-0.5 size-5 shrink-0 text-foreground" aria-hidden /> : <CircleAlert className="mt-0.5 size-5 shrink-0 text-destructive" aria-hidden />}
      <div className="min-w-0">
        <p className="font-semibold">{label}</p>
        {detail && <p className="mt-0.5 break-words text-sm text-muted-foreground">{detail}</p>}
      </div>
    </div>
  )
}

/** Is everything running: database, migrations, scheduled jobs, notifications, map tiles, recent errors. Platform admins only. */
export function HealthScreen() {
  const t = useT()
  const { isPlatform } = useOps()
  const [health, setHealth] = useState<SystemHealth>()
  const [failed, setFailed] = useState<string>()
  const [map, setMap] = useState<MapStatus>()
  const [busy, setBusy] = useState(false)

  async function check() {
    setBusy(true)
    setMap(readMapStatus())
    try {
      setHealth(await api.getSystemHealth())
      setFailed(undefined)
    } catch (caught) {
      setFailed(caught instanceof Error ? caught.message : String(caught))
    } finally {
      setBusy(false)
    }
  }

  // Check once on open; the button checks again.
  useEffect(() => {
    if (isPlatform) void Promise.resolve().then(check)
  }, [isPlatform])

  if (!isPlatform) return <PlatformOnly />
  const refresh = (
    <Button variant="outline" className="min-h-11" disabled={busy} onClick={() => void check()}>
      <RefreshCw className={`size-4 ${busy ? "animate-spin" : ""}`} aria-hidden /> {t("health.check")}
    </Button>
  )
  if (failed && !health)
    return (
      <>
        <PageHeader title={t("health.title")} detail={t("health.detail")} action={refresh} />
        <Status ok={false} label={t("health.database")} detail={t("health.databaseDown", { error: failed })} />
      </>
    )
  if (!health) return <Loading />
  const mapLabel = map ? t(`health.map.${map.mode}`) : t("health.map.unknown")

  return (
    <>
      <PageHeader title={t("health.title")} detail={t("health.checkedAt", { time: when(health.checkedAt) })} action={refresh} />
      <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-5">
        <Status ok={health.database} label={t("health.database")} detail={dataSource === "mock" ? t("health.local") : t("health.connected")} />
        <Status ok={Boolean(health.migration)} label={t("health.migration")} detail={health.migration ?? t("health.unknown")} />
        <Status ok={health.push.configured} label={t("health.push")} detail={health.push.configured ? t("health.pushOn", { count: health.push.subscriptions }) : t("health.pushOff")} />
        <Status ok={map?.mode === "tiles"} label={t("health.mapTiles")} detail={map ? `${mapLabel} · ${when(map.at)}` : mapLabel} />
        <Status ok={!!emergencyNumber} label={t("health.emergency")} detail={emergencyNumber ? t("health.emergencySet", { number: emergencyNumber }) : t("health.emergencyMissing")} />
      </div>
      <Card title={t("health.cron")} className="mt-4">
        <Table className="min-w-[620px]">
          <THead>
            <tr>
              <Th>{t("health.job")}</Th>
              <Th>{t("health.schedule")}</Th>
              <Th>{t("health.lastRun")}</Th>
              <Th>{t("health.result")}</Th>
            </tr>
          </THead>
          <TBody>
            {health.cronJobs.map((job) => (
              <Tr key={job.name}>
                <Td className="font-semibold">{job.name}</Td>
                <Td className="font-mono text-xs">{job.schedule}</Td>
                <Td className="tabular-nums">{job.lastRun ? when(job.lastRun) : t("health.never")}</Td>
                <Td>
                  <span className={job.lastStatus === "failed" ? "text-destructive" : ""}>{job.active ? (job.lastStatus ?? t("health.unknown")) : t("health.paused")}</span>
                  {job.lastMessage && <span className="block break-words text-xs text-muted-foreground">{job.lastMessage}</span>}
                </Td>
              </Tr>
            ))}
          </TBody>
        </Table>
        {health.cronJobs.length === 0 && <p className="py-4 text-sm text-muted-foreground">{t("health.noCron")}</p>}
      </Card>
      <Card title={t("health.errors")} className="mt-4">
        {health.errors.length === 0 ? (
          <p className="text-sm text-muted-foreground">{t("health.noErrors")}</p>
        ) : (
          <ul className="divide-y text-sm">
            {health.errors.map((item, index) => (
              <li key={`${item.at}-${index}`} className="py-2">
                <span className="font-semibold">{item.source}</span> <span className="text-xs text-muted-foreground">{when(item.at)}</span>
                <span className="block break-words text-muted-foreground">{item.message}</span>
              </li>
            ))}
          </ul>
        )}
      </Card>
    </>
  )
}
