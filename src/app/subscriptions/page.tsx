import { CircleAlert, TrendingUp } from "lucide-react";
import type { Metadata } from "next";
import { asc, ne } from "drizzle-orm";
import { Empty, PageHeader, Panel, Stat } from "@/components/common";
import { SubscriptionDialog, SuggestionButtons } from "@/components/subscription-dialogs";
import { Badge } from "@/components/ui/badge";
import { getDb } from "@/db/client";
import { accounts, categories, subscriptions } from "@/db/schema";
import { isMissed, isPricier, PERIOD_LABELS, yearlyAmount } from "@/domain/subscriptions";
import { accountLabel } from "@/lib/labels";
import { convertMinor, formatMoney, UAH } from "@/lib/money";
import { formatDate, formatShortDate, localDate } from "@/lib/time";
import { loadRates } from "@/server/recompute";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Підписки" };
const STATUS = { active: "Активні", paused: "На паузі", cancelled: "Скасовані" } as const;

export default async function SubscriptionsPage() {
  const db = getDb();
  const today = localDate(new Date());
  const [subs, accs, cats, rates] = await Promise.all([
    db.select().from(subscriptions).where(ne(subscriptions.status, "rejected")).orderBy(asc(subscriptions.nextChargeOn), asc(subscriptions.name)),
    db.select().from(accounts), db.select().from(categories).orderBy(asc(categories.name)), loadRates(db),
  ]);
  const accName = new Map(accs.map((a) => [a.id, accountLabel(a)]));
  const catName = new Map(cats.map((c) => [c.id, c.name]));
  const options = { accounts: accs.filter((a) => a.kind !== "jar").map((a) => ({ id: a.id, label: accountLabel(a) })), categories: cats.filter((c) => c.kind === "expense" && !c.archived).map((c) => ({ id: c.id, name: c.name })) };
  const active = subs.filter((s) => s.status === "active");
  const suggested = subs.filter((s) => s.status === "suggested");
  let yearly = 0, unknown = false;
  for (const s of active) {
    const rate = rates.nearest(s.currencyCode, today);
    if (rate) yearly += convertMinor(yearlyAmount(s.amount, s.period), rate); else unknown = true;
  }
  const upcoming = active.filter((s) => s.nextChargeOn && s.nextChargeOn >= today).slice(0, 3);
  const meta = (s: (typeof subs)[number]) => [PERIOD_LABELS[s.period], s.accountId && accName.get(s.accountId), s.categoryId && catName.get(s.categoryId)].filter(Boolean).join(" · ");

  return (
    <>
      <PageHeader title="Підписки"><SubscriptionDialog options={options} /></PageHeader>
      <div className="mb-6 grid gap-3 sm:grid-cols-3">
        <Stat label="За місяць" value={formatMoney(Math.round(yearly / 12))}>{active.length ? "річні поділено на 12" : "активних підписок немає"}{unknown && ", без валют, для яких ще немає курсу"}</Stat>
        <Stat label="За рік" value={formatMoney(yearly)}>за нинішніми цінами й курсом НБУ</Stat>
        <div className="rounded-xl border bg-card p-4">
          <p className="text-sm text-muted-foreground">Найближчі списання</p>
          {upcoming.length ? <ul className="mt-1 space-y-1 text-sm">{upcoming.map((s) => <li key={s.id} className="flex justify-between gap-2"><span className="truncate">{formatShortDate(s.nextChargeOn!)} · {s.name}</span><span className="whitespace-nowrap">{formatMoney(s.amount, s.currencyCode)}</span></li>)}</ul> : <p className="mt-1 text-sm">Немає</p>}
        </div>
      </div>
      <div className="grid gap-4">
        {suggested.length > 0 && (
          <Panel title="Схоже на підписки" hint="Знайшли регулярні списання. Підтвердьте, щоб врахувати їх у сумах">
            <ul className="divide-y">
              {suggested.map((s) => (
                <li key={s.id} className="flex flex-wrap items-center justify-between gap-3 py-3 first:pt-0 last:pb-0">
                  <div className="min-w-0 text-sm"><p className="font-medium">{s.name} · {formatMoney(s.amount, s.currencyCode)}</p><p className="text-muted-foreground">{meta(s)}{s.lastChargeOn && ` · останнє ${formatShortDate(s.lastChargeOn)}`}</p></div>
                  <SuggestionButtons id={s.id} />
                </li>
              ))}
            </ul>
          </Panel>
        )}
        {(["active", "paused", "cancelled"] as const).map((status) => {
          const list = subs.filter((s) => s.status === status);
          if (!list.length) return status === "active" ? <Panel key={status}><Empty title="Активних підписок немає">Підтвердьте знайдені або додайте вручну.</Empty></Panel> : null;
          return (
            <Panel key={status} title={STATUS[status]}>
              <ul className="divide-y">
                {list.map((s) => (
                  <li key={s.id} className="flex items-center justify-between gap-3 py-3 first:pt-0 last:pb-0">
                    <div className="min-w-0 text-sm">
                      <p className="flex flex-wrap items-center gap-2 font-medium">{s.name}
                        {status === "active" && isPricier(s, today) && <Badge variant="outline" className="border-warning/50 text-warning"><TrendingUp aria-hidden />Подорожчала, було {formatMoney(s.previousAmount!, s.currencyCode)}</Badge>}
                        {isMissed(s, today) && <Badge variant="outline" className="border-critical/50 text-critical"><CircleAlert aria-hidden />Списання не відбулося</Badge>}
                      </p>
                      <p className="text-muted-foreground">{meta(s)}</p>
                      {status === "active" && s.nextChargeOn && <p className="text-muted-foreground">{isMissed(s, today) ? "Очікувалося" : "Наступне"} {formatDate(s.nextChargeOn)}</p>}
                    </div>
                    <div className="flex shrink-0 flex-col items-end gap-1 text-sm sm:flex-row sm:items-center">
                      <span className="text-right whitespace-nowrap"><span className="font-medium">{formatMoney(s.amount, s.currencyCode)}</span>{s.currencyCode !== UAH && rates.nearest(s.currencyCode, today) && <span className="block text-xs text-muted-foreground">≈ {formatMoney(convertMinor(s.amount, rates.nearest(s.currencyCode, today)!))}</span>}</span>
                      <SubscriptionDialog options={options} sub={{ id: s.id, name: s.name, amount: s.amount, currencyCode: s.currencyCode, period: s.period, nextChargeOn: s.nextChargeOn, accountId: s.accountId, categoryId: s.categoryId, status: s.status }} />
                    </div>
                  </li>
                ))}
              </ul>
            </Panel>
          );
        })}
      </div>
    </>
  );
}
