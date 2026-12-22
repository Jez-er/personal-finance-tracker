"use client";

import { ArrowLeftRight, CircleAlert, LayoutDashboard, Moon, PiggyBank, RefreshCw, Repeat, Settings, Sun } from "lucide-react";
import { useTheme } from "next-themes";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { useEffect } from "react";
import { Toaster } from "sonner";
import { requestSync } from "@/app/actions";
import { Button } from "@/components/ui/button";
import { Progress } from "@/components/ui/progress";
import { cn } from "@/lib/utils";
import { useAction } from "./use-action";

const NAV = [
  { href: "/", label: "Огляд", icon: LayoutDashboard },
  { href: "/transactions", label: "Транзакції", icon: ArrowLeftRight },
  { href: "/subscriptions", label: "Підписки", icon: Repeat },
  { href: "/savings", label: "Накопичення", icon: PiggyBank },
  { href: "/settings", label: "Налаштування", icon: Settings },
];

export interface SyncProps {
  token: "unknown" | "valid" | "invalid" | "missing"; workerAlive: boolean; refreshing: number; done: number; total: number; last: string | null; error: string | null;
}

function ThemeToggle() {
  const { resolvedTheme, setTheme } = useTheme();
  return (
    <Button variant="ghost" size="icon" aria-label="Змінити тему" onClick={() => setTheme(resolvedTheme === "dark" ? "light" : "dark")}>
      <Sun className="hidden dark:block" /><Moon className="dark:hidden" />
    </Button>
  );
}

function SyncButton({ sync, compact }: { sync: SyncProps | null; compact?: boolean }) {
  const { pending, run } = useAction();
  const busy = pending || !!sync?.refreshing;
  return (
    <Button variant="outline" size={compact ? "icon" : "default"} className={compact ? "" : "w-full"} disabled={busy || !sync} aria-label="Синхронізувати"
      onClick={() => run(requestSync, "Синхронізацію поставлено в чергу")}>
      <RefreshCw className={cn(busy && "animate-spin")} />{!compact && (busy ? "Синхронізація…" : "Синхронізувати")}
    </Button>
  );
}

function Notice({ tone, children }: { tone: "warning" | "critical" | "info"; children: React.ReactNode }) {
  return (
    <div role="status" className={cn("mb-4 flex items-start gap-3 rounded-lg border bg-card px-4 py-3 text-sm", tone === "critical" && "border-critical/50", tone === "warning" && "border-warning/40")}>
      <CircleAlert aria-hidden className={cn("mt-0.5 size-4 shrink-0", tone === "critical" ? "text-critical" : tone === "warning" ? "text-warning" : "text-muted-foreground")} />
      <div className="min-w-0 flex-1">{children}</div>
    </div>
  );
}

function Notices({ sync }: { sync: SyncProps | null }) {
  if (!sync) return <Notice tone="critical">База даних недоступна. Перевірте, чи запущений сервіс <code>db</code>.</Notice>;
  if (sync.token === "missing") return <Notice tone="warning">Токен монобанку не задано. Додайте <code>MONOBANK_API_TOKEN</code> у файл <code>.env</code> і виконайте <code>docker compose up -d</code>.</Notice>;
  if (sync.token === "invalid") return <Notice tone="critical">Монобанк не прийняв токен: він недійсний або відкликаний. Отримайте новий на api.monobank.ua, замініть його у <code>.env</code> і виконайте <code>docker compose up -d</code>.</Notice>;
  if (!sync.workerAlive) return <Notice tone="warning">Сервіс синхронізації не відповідає. Збережені дані доступні, але нові не надходять.</Notice>;
  const left = sync.total - sync.done;
  return (
    <>
      {sync.error && <Notice tone="warning">{sync.error}. Повторимо автоматично.</Notice>}
      {left > 0 && (
        <Notice tone="info">
          <p>Завантажуємо історію за 12 місяців: {sync.done} з {sync.total}. Залишилося приблизно {left + sync.refreshing} хв, бо банк дозволяє один запит на хвилину. Підсумки поки неповні.</p>
          <Progress className="mt-2" value={(sync.done / sync.total) * 100} aria-label="Завантаження історії" />
        </Notice>
      )}
    </>
  );
}

export function Shell({ demo, sync, children }: { demo: boolean; sync: SyncProps | null; children: React.ReactNode }) {
  const path = usePathname();
  const router = useRouter();
  const { resolvedTheme } = useTheme();
  const busy = !!sync && (sync.refreshing > 0 || sync.done < sync.total);
  useEffect(() => {
    const t = setInterval(() => { if (document.visibilityState === "visible") router.refresh(); }, busy ? 4_000 : 60_000);
    return () => clearInterval(t);
  }, [busy, router]);
  const active = (href: string) => (href === "/" ? path === "/" : path.startsWith(href));

  return (
    <div className="min-h-dvh md:grid md:grid-cols-[232px_1fr]">
      <aside className="sticky top-0 hidden h-dvh flex-col border-r bg-card p-4 md:flex">
        <div className="mb-6 flex items-center justify-between pl-2">
          <span className="font-semibold">Мої фінанси</span>
          <ThemeToggle />
        </div>
        <nav aria-label="Головна" className="flex flex-col gap-1">
          {NAV.map(({ href, label, icon: Icon }) => (
            <Link key={href} href={href} aria-current={active(href) ? "page" : undefined}
              className={cn("flex items-center gap-3 rounded-md px-3 py-2 text-sm text-muted-foreground hover:bg-muted hover:text-foreground", active(href) && "bg-muted font-medium text-foreground")}>
              <Icon className="size-4" aria-hidden />{label}
            </Link>
          ))}
        </nav>
        <div className="mt-auto space-y-2">
          {demo && <p className="rounded-md bg-muted px-3 py-2 text-xs text-muted-foreground">Демо-режим: усі дані вигадані</p>}
          <SyncButton sync={sync} />
          <p className="text-center text-xs text-muted-foreground">{sync?.last ? `Оновлено ${sync.last}` : "Ще не оновлювалося"}</p>
        </div>
      </aside>
      <div className="min-w-0">
        <header className="flex items-center justify-between border-b bg-card px-4 py-2 md:hidden">
          <span className="font-semibold">Мої фінанси{demo && <span className="ml-2 rounded bg-muted px-2 py-0.5 text-xs font-normal text-muted-foreground">демо</span>}</span>
          <div className="flex gap-1"><ThemeToggle /><SyncButton sync={sync} compact /></div>
        </header>
        <main className="mx-auto max-w-6xl p-4 pb-24 md:p-8">
          <Notices sync={sync} />
          {children}
        </main>
      </div>
      <nav aria-label="Головна" className="fixed inset-x-0 bottom-0 z-40 grid grid-cols-5 border-t bg-card pb-[env(safe-area-inset-bottom)] md:hidden">
        {NAV.map(({ href, label, icon: Icon }) => (
          <Link key={href} href={href} aria-current={active(href) ? "page" : undefined}
            className={cn("flex min-w-0 flex-col items-center gap-1 py-2 text-[10px] text-muted-foreground", active(href) && "font-medium text-foreground")}>
            <Icon className="size-5" aria-hidden /><span className="max-w-full truncate">{label}</span>
          </Link>
        ))}
      </nav>
      <Toaster position="top-center" richColors theme={resolvedTheme === "dark" ? "dark" : "light"} />
    </div>
  );
}
