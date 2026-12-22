import type { Metadata, Viewport } from "next";
import { ThemeProvider } from "next-themes";
import { Shell } from "@/components/shell";
import { getDb } from "@/db/client";
import { isDemo } from "@/lib/env";
import { formatDateTime } from "@/lib/time";
import { getSyncInfo } from "@/server/status";
import "./globals.css";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: { default: "Мої фінанси", template: "%s · Мої фінанси" }, robots: { index: false, follow: false } };
export const viewport: Viewport = { themeColor: [{ media: "(prefers-color-scheme: light)", color: "#f6f7f7" }, { media: "(prefers-color-scheme: dark)", color: "#101212" }] };

export default async function RootLayout({ children }: { children: React.ReactNode }) {
  // Стан синхронізації не повинен ламати всю сторінку, якщо БД тимчасово недоступна.
  const info = await getSyncInfo(getDb(), new Date()).catch(() => null);
  return (
    <html lang="uk" suppressHydrationWarning>
      <body>
        <ThemeProvider attribute="class" defaultTheme="system" enableSystem disableTransitionOnChange>
          <Shell
            demo={isDemo()}
            sync={info && {
              token: info.token, workerAlive: info.workerAlive, refreshing: info.refreshing, done: info.backfillDone, total: info.backfillTotal,
              last: info.lastSuccessAt ? formatDateTime(info.lastSuccessAt) : null, error: info.lastError,
            }}
          >
            {children}
          </Shell>
        </ThemeProvider>
      </body>
    </html>
  );
}
