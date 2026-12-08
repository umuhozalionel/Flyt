import type { Metadata, Viewport } from "next"
import Script from "next/script"
import { Providers } from "@/components/shared/providers"
import { themeScript } from "@/components/shared/theme"
import en from "@/lib/i18n/en"
import "@fontsource-variable/inter"
import "./globals.css"
import { brand } from "@/lib/brand"
import { devWorkerCleanupScript } from "@/lib/sw-dev"

export const metadata: Metadata = {
  title: en["meta.title"],
  description: en["meta.description"],
  icons: {
    icon: [
      { url: "/icon-light-32x32.png", media: "(prefers-color-scheme: light)" },
      { url: "/icon-dark-32x32.png", media: "(prefers-color-scheme: dark)" },
      { url: "/icon.svg", type: "image/svg+xml" },
    ],
    apple: "/apple-icon.png",
  },
  // Installed on a phone's home screen: full screen, with the Flyt name.
  appleWebApp: { capable: true, title: "Flyt App", statusBarStyle: "default" },
  applicationName: "Flyt App",
}

export const viewport: Viewport = {
  colorScheme: "light dark",
  width: "device-width",
  initialScale: 1,
  viewportFit: "cover",
  themeColor: [
    { media: "(prefers-color-scheme: light)", color: brand.light.background },
    { media: "(prefers-color-scheme: dark)", color: brand.dark.background },
  ],
}

export default function RootLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  return (
    <html lang="en" suppressHydrationWarning>
      <body className="antialiased">
        {/* Sets light or dark before the page paints, so there is no flash. In the Vite/Capacitor port it moves into index.html. */}
        <Script id="flyt-theme" strategy="beforeInteractive">
          {themeScript}
        </Script>
        {process.env.NODE_ENV !== "production" && (
          <Script id="flyt-dev-sw-cleanup" strategy="beforeInteractive">
            {devWorkerCleanupScript}
          </Script>
        )}
        <Providers>{children}</Providers>
      </body>
    </html>
  )
}
