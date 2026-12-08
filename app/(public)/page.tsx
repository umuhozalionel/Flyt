"use client"

import Link from "next/link"
import { ArrowUpRight, BadgeCheck, CarFront, Clock3, Download, MapPin, ShieldCheck, Smartphone } from "lucide-react"
import { useEffect, useState } from "react"
import { Logo } from "@/components/shared/logo"
import { ThemeToggle } from "@/components/shared/theme"
import { SUPPORT_EMAIL } from "@/lib/config"
import { useMounted } from "@/lib/use-mounted"
import { useT, type TranslationKey } from "@/lib/i18n"

const apps: { title: TranslationKey; description: TranslationKey; href: string; icon: typeof MapPin; tint: string }[] = [
  { title: "start.bookRide", description: "start.bookRideDetail", href: "/rider", icon: MapPin, tint: "bg-primary text-primary-foreground" },
  { title: "start.drive", description: "start.driveDetail", href: "/driver", icon: CarFront, tint: "bg-secondary text-foreground" },
]

const steps: TranslationKey[] = ["start.how1", "start.how2", "start.how3"]

interface InstallPromptEvent extends Event {
  prompt: () => Promise<void>
}

/** "Install the app": the browser's own install button where it offers one (Android, desktop Chrome), else the steps. */
function InstallCard() {
  const t = useT()
  const [prompt, setPrompt] = useState<InstallPromptEvent>()
  const mounted = useMounted()
  const installed = mounted && window.matchMedia("(display-mode: standalone)").matches
  useEffect(() => {
    const onPrompt = (event: Event) => {
      event.preventDefault()
      setPrompt(event as InstallPromptEvent)
    }
    window.addEventListener("beforeinstallprompt", onPrompt)
    return () => window.removeEventListener("beforeinstallprompt", onPrompt)
  }, [])
  return (
    <section id="install" className="rounded-3xl border bg-card p-6">
      <h2 className="flex items-center gap-2 text-xl font-semibold">
        <Smartphone className="size-5 text-foreground" aria-hidden /> {t("start.installTitle")}
      </h2>
      <p className="mt-2 text-sm text-muted-foreground">{installed ? t("start.installed") : t("start.installDetail")}</p>
      {!installed && prompt && (
        <button type="button" onClick={() => void prompt.prompt()} className="mt-4 inline-flex min-h-11 items-center gap-2 rounded-full bg-primary px-4 text-sm font-semibold text-primary-foreground">
          <Download className="size-4" aria-hidden /> {t("install.button")}
        </button>
      )}
      {!installed && !prompt && (
        <ul className="mt-4 space-y-2 text-sm">
          <li>{t("start.installAndroid")}</li>
          <li>{t("start.installIos")}</li>
        </ul>
      )}
    </section>
  )
}

export default function Page() {
  const t = useT()
  return (
    <main className="min-h-screen overflow-hidden bg-background text-foreground">
      <header className="mx-auto flex max-w-7xl items-center justify-between gap-3 px-5 py-5 sm:px-8">
        <span className="flex items-center gap-2">
          <Logo />
        </span>
        <span className="hidden items-center gap-2 text-sm text-muted-foreground sm:flex">
          <span className="size-2 rounded-full bg-success" /> {t("start.location")}
        </span>
        <span className="flex items-center gap-1">
          <ThemeToggle />
          <a href={`mailto:${SUPPORT_EMAIL}`} className="inline-flex min-h-11 items-center text-sm font-semibold">
            {t("start.contact")} <ArrowUpRight className="ml-1 inline size-4" />
          </a>
        </span>
      </header>
      <section className="mx-auto grid max-w-7xl items-center gap-10 px-5 pb-16 pt-8 sm:px-8 lg:grid-cols-[1.1fr_.9fr] lg:gap-16 lg:pb-24 lg:pt-14">
        <div>
          <div className="inline-flex items-center gap-2 rounded-full border bg-card px-3 py-1.5 text-xs font-semibold">
            <BadgeCheck className="size-4 text-foreground" /> {t("start.badge")}
          </div>
          <h1 className="mt-6 max-w-2xl text-5xl font-semibold leading-[1.04] tracking-[-.055em] sm:text-6xl lg:text-7xl">
            {t("start.headline1")}
            <br />
            <span className="text-foreground">{t("start.headline2")}</span>
          </h1>
          <p className="mt-5 max-w-lg text-lg leading-8 text-muted-foreground">{t("start.intro")}</p>
          <div className="mt-8 flex flex-wrap items-center gap-3 text-sm text-muted-foreground">
            <span className="inline-flex items-center gap-2 rounded-full bg-secondary px-3 py-2">
              <ShieldCheck className="size-4 text-foreground" /> {t("start.verified")}
            </span>
            <span className="inline-flex items-center gap-2 rounded-full bg-secondary px-3 py-2">
              <Clock3 className="size-4 text-foreground" /> {t("start.priceFirst")}
            </span>
          </div>
          <div className="mt-10 grid max-w-xl gap-3 sm:grid-cols-2">
            {apps.map(({ title, description, href, icon: Icon, tint }) => (
              <Link key={title} href={href} className="group flex min-h-24 items-center gap-4 rounded-2xl border bg-card p-4 transition hover:-translate-y-0.5 hover:border-primary hover:shadow-lg">
                <span className={`grid size-12 shrink-0 place-items-center rounded-2xl ${tint}`}>
                  <Icon className="size-5" />
                </span>
                <span className="min-w-0 flex-1">
                  <span className="block font-semibold">{t(title)}</span>
                  <span className="mt-1 block text-xs leading-5 text-muted-foreground">{t(description)}</span>
                </span>
                <ArrowUpRight className="size-4 text-muted-foreground transition group-hover:text-foreground" />
              </Link>
            ))}
          </div>
        </div>
        <div className="relative mx-auto w-full max-w-md">
          <div className="absolute -right-16 -top-12 size-60 rounded-full bg-primary-soft blur-3xl" />
          <div className="relative rounded-[2.25rem] border bg-card p-3 shadow-2xl shadow-black/10">
            <div className="overflow-hidden rounded-[1.7rem] bg-secondary p-5">
              <div className="flex items-center justify-between">
                <Logo small />
                <span className="rounded-full bg-white px-3 py-1.5 text-[11px] font-semibold shadow-sm dark:bg-background">{t("start.mock.city")}</span>
              </div>
              <div className="mt-5 overflow-hidden rounded-3xl border bg-[var(--map-land)]">
                <div className="map-grid relative h-56">
                  <div className="absolute left-[20%] top-[25%] size-20 rounded-full bg-primary/40 blur-xl" />
                  <div className="absolute left-[18%] top-[38%] rounded-full border-4 border-white bg-primary p-2">
                    <MapPin className="size-4 text-primary-foreground" />
                  </div>
                  <div className="absolute right-[24%] top-[55%] rounded-full border-4 border-white bg-foreground p-2">
                    <MapPin className="size-4 text-background" />
                  </div>
                  <div className="absolute left-[56%] top-[22%] grid size-10 place-items-center rounded-xl border-4 border-white bg-white shadow">
                    <CarFront className="size-5 text-foreground" />
                  </div>
                  <span className="absolute bottom-3 left-3 rounded-full bg-white/90 px-3 py-1.5 text-xs font-medium text-foreground dark:bg-card">{t("start.mock.area")}</span>
                </div>
              </div>
              <div className="mt-4 rounded-2xl border bg-background p-4">
                <p className="text-xs text-muted-foreground">{t("start.mock.greeting")}</p>
                <p className="mt-1 text-lg font-semibold">{t("start.mock.question")}</p>
                <div className="mt-4 flex items-center gap-3 rounded-xl bg-secondary p-3">
                  <span className="grid size-9 place-items-center rounded-lg bg-background">
                    <MapPin className="size-4" />
                  </span>
                  <div>
                    <p className="text-xs text-muted-foreground">{t("start.mock.destination")}</p>
                    <p className="text-sm font-medium">{t("start.mock.destinationName")}</p>
                  </div>
                </div>
                <div className="mt-3 flex items-center justify-between">
                  <span className="text-sm text-muted-foreground">{t("start.mock.option")}</span>
                  <span className="font-bold">{t("start.mock.price")}</span>
                </div>
              </div>
              <div className="mt-3 flex items-center gap-2 rounded-xl bg-primary p-3.5 text-sm font-semibold text-primary-foreground">
                <Smartphone className="size-4" /> {t("start.mock.book")}
              </div>
            </div>
          </div>
          <div className="absolute -bottom-5 -left-6 hidden items-center gap-3 rounded-2xl border bg-card p-4 shadow-xl sm:flex">
            <div className="grid size-10 place-items-center rounded-xl bg-primary-soft text-foreground">
              <BadgeCheck className="size-5" />
            </div>
            <div>
              <p className="text-sm font-semibold">{t("start.rura")}</p>
              <p className="text-xs text-muted-foreground">{t("start.ruraDetail")}</p>
            </div>
          </div>
        </div>
      </section>
      <section className="mx-auto grid max-w-7xl gap-4 px-5 pb-16 sm:px-8 lg:grid-cols-2">
        <section className="rounded-3xl border bg-card p-6">
          <h2 className="text-xl font-semibold">{t("start.howTitle")}</h2>
          <ol className="mt-4 space-y-3 text-sm">
            {steps.map((step, index) => (
              <li key={step} className="flex gap-3">
                <span className="grid size-7 shrink-0 place-items-center rounded-full bg-primary text-xs font-bold text-primary-foreground">{index + 1}</span>
                <span className="pt-1">{t(step)}</span>
              </li>
            ))}
          </ol>
        </section>
        <InstallCard />
      </section>
      <footer className="border-t">
        <div className="mx-auto flex max-w-7xl flex-col gap-3 px-5 py-5 text-xs text-muted-foreground sm:flex-row sm:items-center sm:justify-between sm:px-8">
          <span>{t("common.copyright")}</span>
          <div className="flex flex-wrap gap-x-5 gap-y-3">
            <span className="font-semibold">{t("start.staff")}</span>
            <Link href="/ops" className="py-3 -my-3 hover:text-foreground">
              {t("start.opsLink")}
            </Link>
            <Link href="/company" className="py-3 -my-3 hover:text-foreground">
              {t("start.companyLink")}
            </Link>
            <Link href="/company/apply" className="py-3 -my-3 hover:text-foreground">
              {t("apply.link")}
            </Link>
            <a href={`mailto:${SUPPORT_EMAIL}`} className="py-3 -my-3 hover:text-foreground">
              {t("start.contact")}
            </a>
            <a href="#terms" className="py-3 -my-3 hover:text-foreground">
              {t("common.terms")}
            </a>
            <a href="#privacy" className="py-3 -my-3 hover:text-foreground">
              {t("common.privacy")}
            </a>
            <span>{t("start.location")}</span>
          </div>
        </div>
      </footer>
    </main>
  )
}
