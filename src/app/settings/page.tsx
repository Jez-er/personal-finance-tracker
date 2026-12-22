import type { Metadata } from "next";
import { asc, desc, eq } from "drizzle-orm";
import { Empty, PageHeader, Panel } from "@/components/common";
import { AccountRow, Categories, IntervalSelect, Rules } from "@/components/settings-forms";
import { getDb } from "@/db/client";
import { accounts, categories, rules, syncLog } from "@/db/schema";
import { ownFunds } from "@/domain/analytics";
import { accountLabel } from "@/lib/labels";
import { formatMoney } from "@/lib/money";
import { formatDateTime } from "@/lib/time";
import { getSyncInterval } from "@/server/settings";
import { getSyncInfo } from "@/server/status";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Налаштування" };
const TOKEN = { valid: "Токен дійсний", invalid: "Токен недійсний", missing: "Токен не задано", unknown: "Ще не перевірено" } as const;
const LEVEL: Record<string, string> = { error: "Помилка", warn: "Увага", info: "Інформація" };

export default async function SettingsPage() {
  const db = getDb();
  const [accs, cats, ruleRows, interval, info, log] = await Promise.all([
    db.select().from(accounts).orderBy(asc(accounts.closed), asc(accounts.kind), asc(accounts.title)),
    db.select().from(categories).orderBy(asc(categories.archived), asc(categories.name)),
    db.select({ id: rules.id, pattern: rules.pattern, category: categories.name }).from(rules).innerJoin(categories, eq(categories.id, rules.categoryId)).orderBy(asc(rules.id)),
    getSyncInterval(db), getSyncInfo(db, new Date()), db.select().from(syncLog).orderBy(desc(syncLog.id)).limit(50),
  ]);
  const status: [string, string][] = [
    ["Сервіс синхронізації", info.workerAlive ? "Працює" : "Не відповідає"], ["Доступ до монобанку", TOKEN[info.token]],
    ["Останнє оновлення", info.lastSuccessAt ? formatDateTime(info.lastSuccessAt) : "Ще не було"],
    ["Завантаження історії", info.backfillTotal ? (info.backfillDone === info.backfillTotal ? "Завершено" : `${info.backfillDone} з ${info.backfillTotal}`) : "Ще не почалося"],
    ["Завдань у черзі", String(info.refreshing + info.backfillTotal - info.backfillDone)],
  ];
  return (
    <>
      <PageHeader title="Налаштування" />
      <div className="grid gap-4">
        <Panel title="Рахунки й банки" hint="Невраховані рахунки не входять у підсумки, але допомагають розпізнавати перекази між своїми">
          {accs.length ? <ul className="divide-y">{accs.map((a) => <AccountRow key={a.id} a={{
            id: a.id, label: accountLabel(a), jar: a.kind === "jar", included: a.included, isSavings: a.isSavings, goal: a.goalOverride, closed: a.closed, monoGoal: a.goal ? formatMoney(a.goal, a.currencyCode) : null,
            balance: `Власні кошти: ${formatMoney(ownFunds(a), a.currencyCode)}${a.creditLimit ? `, кредитний ліміт ${formatMoney(a.creditLimit, a.currencyCode)}` : ""}`,
          }} />)}</ul> : <Empty title="Рахунків ще немає">Вони з&apos;являться після першої синхронізації.</Empty>}
        </Panel>
        <Panel title="Синхронізація" action={<IntervalSelect minutes={interval} />}>
          <dl className="grid gap-x-6 gap-y-2 text-sm sm:grid-cols-2">{status.map(([k, v]) => <div key={k} className="flex justify-between gap-3 border-b pb-2"><dt className="text-muted-foreground">{k}</dt><dd>{v}</dd></div>)}</dl>
          <h3 className="mt-5 mb-2 text-sm font-medium">Журнал помилок</h3>
          {log.length ? <ul className="max-h-64 divide-y overflow-auto text-sm">{log.map((l) => <li key={l.id} className="flex gap-3 py-2"><span className="shrink-0 text-muted-foreground">{formatDateTime(l.at)}</span><span>{LEVEL[l.level] ?? l.level}: {l.message}</span></li>)}</ul> : <p className="text-sm text-muted-foreground">Помилок не було.</p>}
        </Panel>
        <Panel title="Правила категорій"><Rules rules={ruleRows} categories={cats} /></Panel>
        <Panel title="Категорії"><Categories categories={cats} /></Panel>
      </div>
    </>
  );
}
