import type { Metadata } from "next";
import Link from "next/link";
import { and, asc, desc, eq, inArray, isNull } from "drizzle-orm";
import { BalanceChart } from "@/components/charts";
import { Amount, Empty, PageHeader, Panel, Stat } from "@/components/common";
import { AllocationDialog, CancelPlanned, PlannedDialog, type MovementProps } from "@/components/savings-dialogs";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Progress } from "@/components/ui/progress";
import { getDb } from "@/db/client";
import { accounts, plannedWithdrawals, savingsAllocations, transactions } from "@/db/schema";
import { ownFundsAt } from "@/domain/analytics";
import { DEBT_STATUS_LABELS, isDueSoon } from "@/domain/savings";
import { convertMinor, formatMoney } from "@/lib/money";
import { addDays, daysBetween, formatDate, formatShortDate, localDate, zonedToUtc } from "@/lib/time";
import { loadRates } from "@/server/recompute";
import { savingsState } from "@/server/savings";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Накопичення" };
const PART_LABELS = { spend: "Просто зняв", debt: "В борг", repayment: "Повернення боргу", saving: "Нове накопичення" } as const;
const HISTORY = 100;

export default async function SavingsPage() {
  const db = getDb();
  const now = new Date();
  const today = localDate(now);
  const jars = await db.select().from(accounts).where(eq(accounts.isSavings, true)).orderBy(asc(accounts.title));
  if (!jars.length) {
    return <><PageHeader title="Накопичення" /><Panel><Empty title="Банку для накопичень ще не обрано"><p className="mb-4">Позначте в налаштуваннях, які банки монобанку вважати накопиченнями.</p><Button asChild><Link href="/settings">Обрати банки</Link></Button></Empty></Panel></>;
  }
  const ids = jars.map((j) => j.id);
  const [state, rates, planned, txs, parts] = await Promise.all([
    savingsState(db, today), loadRates(db),
    db.select().from(plannedWithdrawals).where(and(eq(plannedWithdrawals.status, "pending"), inArray(plannedWithdrawals.accountId, ids))).orderBy(asc(plannedWithdrawals.plannedOn)),
    db.select().from(transactions).where(and(inArray(transactions.accountId, ids), isNull(transactions.voidedAt))).orderBy(asc(transactions.time)),
    db.select().from(savingsAllocations).orderBy(desc(savingsAllocations.id)),
  ]);
  const jarOf = new Map(jars.map((j) => [j.id, j]));
  const uah = (amount: number, currency: number, day = today) => { const r = rates.nearest(currency, day); return r ? convertMinor(amount, r) : 0; };
  const partsOf = Map.groupBy(parts, (p) => p.transactionId);
  const debtName = new Map(state.debts.map((d) => [d.id, d]));
  const inJars = jars.reduce((s, j) => s + uah(j.balance, j.currencyCode), 0);
  const owed = state.debts.reduce((s, d) => s + uah(d.remaining, jarOf.get(d.accountId)!.currencyCode), 0);
  const moves = txs.filter((t) => t.type === "savings_in" || t.type === "savings_out");
  const pendingIds = new Set(state.pending.map((p) => p.id));

  const movement = (t: (typeof txs)[number]): MovementProps => {
    const jar = jarOf.get(t.accountId)!;
    const own = partsOf.get(t.id) ?? [];
    const day = localDate(t.time);
    const mine = own.find((p) => p.kind === "debt");
    return {
      id: t.id, amount: t.amount, currency: jar.currencyCode, title: `Банка «${jar.title}», ${formatDate(day)}`,
      debts: state.debts.filter((d) => d.accountId === t.accountId && d.openedOn <= day)
        .map((d) => ({ id: d.id, reason: d.reason, remaining: d.remaining + own.filter((p) => p.kind === "repayment" && p.debtId === d.id).reduce((s, p) => s + p.amount, 0) }))
        .filter((d) => d.remaining > 0),
      parts: own.map((p) => ({ kind: p.kind, amount: p.amount, debtId: p.debtId })),
      debtReason: mine ? debtName.get(mine.debtId!)?.reason ?? "" : "", debtDue: mine ? debtName.get(mine.debtId!)?.dueOn ?? null : null,
      planned: planned.filter((p) => p.accountId === t.accountId).map((p) => ({ id: p.id, amount: p.amount, kind: p.kind as "spend" | "debt", reason: p.reason, dueOn: p.dueOn })),
    };
  };

  const firstDay = txs[0] ? localDate(txs[0].time) : today;
  const from = daysBetween(firstDay, today) > 365 ? addDays(today, -365) : firstDay;
  const chart = Array.from({ length: daysBetween(from, today) + 1 }, (_, i) => {
    const day = addDays(from, i);
    const end = zonedToUtc(addDays(day, 1));
    return { label: formatShortDate(day), full: formatDate(day), value: jars.reduce((s, j) => s + uah(ownFundsAt(j, txs.filter((t) => t.accountId === j.id), end, now), j.currencyCode, day), 0) };
  });
  const goals = jars.map((j) => ({ jar: j, goal: j.goalOverride ?? j.goal })).filter((g) => g.goal);
  const openDebts = state.debts.filter((d) => d.status !== "repaid");
  const closedDebts = state.debts.filter((d) => d.status === "repaid");

  return (
    <>
      <PageHeader title="Накопичення"><PlannedDialog jars={jars.map((j) => ({ id: j.id, title: j.title }))} today={today} /></PageHeader>
      <div className="mb-2 grid gap-3 sm:grid-cols-3">
        <Stat label="Зараз у банці" value={formatMoney(inJars)}>фактичний баланс із монобанку</Stat>
        <Stat label="Я винен банці" value={formatMoney(owed)}>{openDebts.length ? "сума непогашених боргів" : "боргів немає"}</Stat>
        <Stat label="Має бути" value={formatMoney(inJars + owed)}>баланс і борг разом</Stat>
      </div>
      <p className="mb-6 text-xs text-muted-foreground">Застосунок лише веде облік. Знімати й поповнювати банку можна тільки в застосунку монобанку.</p>

      <div className="grid gap-4">
        {state.pending.length > 0 && (
          <Panel title="Чекає на розбір" hint="Вкажіть, що це були за рухи, щоб борг рахувався правильно">
            <ul className="divide-y">
              {state.pending.map((p) => {
                const m = movement(txs.find((t) => t.id === p.id)!);
                const match = p.amount < 0 && m.planned.find((x) => x.amount === -p.amount);
                return (
                  <li key={p.id} className="flex flex-wrap items-center justify-between gap-3 py-3 first:pt-0 last:pb-0">
                    <div className="text-sm"><p className="font-medium">{p.amount < 0 ? "Зняття" : "Поповнення"} <Amount value={p.amount} currency={m.currency} /></p>
                      <p className="text-muted-foreground">{m.title}{match && `. Схоже на заплановане: ${match.reason || "без опису"}`}</p></div>
                    <AllocationDialog move={m} label={match ? "Зв'язати" : p.amount < 0 ? "Просто зняв чи в борг?" : "Повернення чи нове?"} />
                  </li>
                );
              })}
            </ul>
          </Panel>
        )}

        {goals.map(({ jar, goal }) => {
          const pct = Math.min(100, Math.max(0, (jar.balance / goal!) * 100));
          return <Panel key={jar.id} title={`Ціль: ${jar.title}`}><Progress value={pct} aria-label={`Прогрес до цілі ${jar.title}`} /><p className="mt-2 flex flex-wrap justify-between gap-2 text-sm"><span>{formatMoney(jar.balance, jar.currencyCode)} з {formatMoney(goal!, jar.currencyCode)}</span><span className="text-muted-foreground">{Math.floor(pct)}%{jar.balance < goal! && `, залишилося ${formatMoney(goal! - jar.balance, jar.currencyCode)}`}</span></p></Panel>;
        })}

        <div id="debts" className="scroll-mt-4"><Panel title="Борги перед банкою">
          {!state.debts.length ? <Empty title="Боргів немає">Борг з&apos;явиться, коли ви позначите зняття як «В борг».</Empty> : (
            <ul className="divide-y">
              {[...openDebts, ...closedDebts].map((d) => {
                const cur = jarOf.get(d.accountId)!.currencyCode;
                const soon = d.status !== "repaid" && d.status !== "overdue" && isDueSoon(d.dueOn, today);
                return (
                  <li key={d.id} className="grid gap-2 py-3 text-sm first:pt-0 last:pb-0">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span className="font-medium">{d.reason}</span>
                      <span className="flex gap-2">{soon && <Badge variant="outline" className="border-warning/50 text-warning">Скоро термін</Badge>}<Badge variant={d.status === "overdue" ? "outline" : "secondary"} className={d.status === "overdue" ? "border-critical/50 text-critical" : ""}>{DEBT_STATUS_LABELS[d.status]}</Badge></span>
                    </div>
                    <Progress value={(Math.min(d.repaid, d.amount) / d.amount) * 100} aria-label={`Повернено: ${d.reason}`} />
                    <p className="flex flex-wrap justify-between gap-2 text-muted-foreground"><span>Залишок <span className="font-medium text-foreground">{formatMoney(d.remaining, cur)}</span> з {formatMoney(d.amount, cur)}</span><span>знято {formatDate(d.openedOn)}{d.dueOn && ` · повернути до ${formatDate(d.dueOn)}`}</span></p>
                  </li>
                );
              })}
            </ul>
          )}
        </Panel></div>

        {planned.length > 0 && (
          <Panel title="Заплановані зняття" hint="Коли операція з'явиться у виписці, запропонуємо їх зв'язати">
            <ul className="divide-y text-sm">
              {planned.map((p) => (
                <li key={p.id} className="flex flex-wrap items-center justify-between gap-2 py-2">
                  <span><span className="font-medium">{p.reason || "Без опису"}</span> <span className="text-muted-foreground">· {PART_LABELS[p.kind].toLowerCase()} · {formatDate(p.plannedOn)}</span></span>
                  <span className="flex items-center gap-2">{formatMoney(p.amount, jarOf.get(p.accountId)!.currencyCode)}<CancelPlanned id={p.id} /></span>
                </li>
              ))}
            </ul>
          </Panel>
        )}

        <BalanceChart data={chart} title="Баланс накопичень" hint="За останні 12 місяців" />

        <Panel title="Історія поповнень і знять" hint={moves.length > HISTORY ? `Останні ${HISTORY} рухів` : undefined}>
          {!moves.length ? <Empty title="Рухів ще немає" /> : (
            <ul className="divide-y">
              {moves.slice(-HISTORY).reverse().map((t) => {
                const own = partsOf.get(t.id) ?? [];
                const m = movement(t);
                const canEdit = t.amount < 0 || own.length > 0 || m.debts.length > 0;
                return (
                  <li key={t.id} className="flex items-center justify-between gap-3 py-2.5 text-sm">
                    <div className="min-w-0"><p>{formatDate(localDate(t.time))}</p>
                      <p className="text-xs text-muted-foreground">{own.length ? own.map((p) => `${PART_LABELS[p.kind]}${p.debtId ? ` «${debtName.get(p.debtId)?.reason ?? ""}»` : ""}${own.length > 1 ? ` ${formatMoney(p.amount, m.currency)}` : ""}`).join(", ") : pendingIds.has(t.id) ? "Не розібрано" : t.amount > 0 ? PART_LABELS.saving : ""}{jars.length > 1 && ` · ${jarOf.get(t.accountId)!.title}`}</p></div>
                    <div className="flex items-center gap-1"><Amount value={t.amount} currency={m.currency} className="font-medium" />{canEdit && <AllocationDialog move={m} label={own.length ? "Змінити" : "Розібрати"} variant="ghost" />}</div>
                  </li>
                );
              })}
            </ul>
          )}
        </Panel>
      </div>
    </>
  );
}
