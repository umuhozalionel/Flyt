"use client";

import Link from "next/link";
import { Table, TBody, Td, Th, THead, Tr } from "@/components/ui/table";
import * as api from "@/lib/api";
import { formatDay, formatMoney } from "@/lib/format";
import { useT } from "@/lib/i18n";
import { kigaliMonth } from "@/lib/time";
import { useLive } from "@/lib/use-live";
import { Card } from "./ops-ui";

/** Tips riders say they sent a driver, read-only, for Ops and the driver's firm admin. Flyt never holds tip money. */
export function DriverTipsCard({ driverId }: { driverId: string }) {
  const t = useT();
  const all = useLive(() => api.getTips(), ["extras"]);
  const tips = (all.data ?? [])
    .filter((tip) => tip.driverId === driverId)
    .sort((a, b) => b.riderSentAt.localeCompare(a.riderSentAt));
  const month = kigaliMonth();
  const monthTotal = tips
    .filter((tip) => kigaliMonth(tip.riderSentAt) === month)
    .reduce((sum, tip) => sum + tip.amount, 0);
  const total = tips.reduce((sum, tip) => sum + tip.amount, 0);
  return (
    <Card title={t("ops.driverTips.title")} className="lg:col-span-2">
      <p className="text-sm">
        {t("ops.driverTips.summary", {
          month: formatMoney(monthTotal),
          total: formatMoney(total),
          count: tips.length,
          received: tips.filter((tip) => tip.driverReceivedAt).length,
        })}
      </p>
      <p className="mt-1 text-xs text-muted-foreground">
        {t("ops.driverTips.note")}
      </p>
      {tips.length ? (
        <div className="mt-3">
          <Table>
            <THead>
              <tr>
                <Th>{t("ops.driverTips.sent")}</Th>
                <Th>{t("ops.driverTips.trip")}</Th>
                <Th className="text-right">{t("ops.driverTips.amount")}</Th>
                <Th>{t("ops.driverTips.receivedCol")}</Th>
              </tr>
            </THead>
            <TBody>
              {tips.slice(0, 20).map((tip) => (
                <Tr key={tip.id}>
                  <Td>{formatDay(tip.riderSentAt)}</Td>
                  <Td>
                    <Link
                      href={`/ops/trips?id=${tip.tripId}`}
                      className="-my-3 py-3 text-foreground underline underline-offset-4"
                    >
                      {tip.tripId}
                    </Link>
                  </Td>
                  <Td className="text-right tabular-nums">
                    {formatMoney(tip.amount)}
                  </Td>
                  <Td>
                    {tip.driverReceivedAt
                      ? t("ops.driverTips.yes", {
                          day: formatDay(tip.driverReceivedAt),
                        })
                      : t("ops.driverTips.notYet")}
                  </Td>
                </Tr>
              ))}
            </TBody>
          </Table>
        </div>
      ) : (
        <p className="mt-3 text-sm text-muted-foreground">
          {t("ops.driverTips.none")}
        </p>
      )}
    </Card>
  );
}
