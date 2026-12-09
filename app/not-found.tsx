"use client"

import Link from "next/link"
import { Logo } from "@/components/shared/logo"
import { buttonVariants } from "@/components/ui/button"
import { useT } from "@/lib/i18n"

export default function NotFound() {
  const t = useT()
  return (
    <main className="grid min-h-dvh place-items-center bg-background px-5">
      <div className="w-full max-w-sm rounded-2xl border bg-card p-6 text-center">
        <Link href="/" aria-label={t("notFound.home")} className="inline-flex">
          <Logo small />
        </Link>
        <p className="mt-6 text-5xl font-black tracking-tight">404</p>
        <h1 className="mt-2 text-xl font-semibold">{t("notFound.title")}</h1>
        <p className="mt-1 text-sm text-muted-foreground">{t("notFound.detail")}</p>
        <Link href="/" className={buttonVariants({ className: "mt-6 min-h-12 w-full" })}>
          {t("notFound.home")}
        </Link>
      </div>
    </main>
  )
}
