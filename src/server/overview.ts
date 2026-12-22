import { asc, isNull } from "drizzle-orm";
import type { Db } from "@/db/client";
import { accounts, categories, transactions } from "@/db/schema";
import { byCategory, byWeekday, flowSeries, ownFundsAt, topMerchants, totals, type BalanceTx } from "@/domain/analytics";
import { convertMinor } from "@/lib/money";
import { comparisonRanges, getBuckets, getPeriod, localDate, type Bucket, type Period } from "@/lib/time";
import { loadFacts } from "./facts";
import { loadRates } from "./recompute";

export async function overview(db: Db, period: Period, now: Date) {
  const ranges = comparisonRanges(period, now);
  const facts = await loadFacts(db, ranges.previous.start, period.end);
  const accs = (await db.select().from(accounts)).filter((a) => a.included);
  const cats = new Map((await db.select().from(categories)).map((c) => [c.id, c.name]));
  const rates = await loadRates(db);

  const history = new Map<string, BalanceTx[]>(accs.map((a) => [a.id, []]));
  for (const t of await db.select({ accountId: transactions.accountId, time: transactions.time, amount: transactions.amount, balanceAfter: transactions.balanceAfter })
    .from(transactions).where(isNull(transactions.voidedAt)).orderBy(asc(transactions.time))) history.get(t.accountId)?.push(t);
  const firstTx = [...history.values()].map((h) => h[0]?.time).filter((t): t is Date => !!t).sort((a, b) => +a - +b)[0] ?? null;

  const balanceAt = (at: Date, only?: (a: (typeof accs)[number]) => boolean) => {
    let sum = 0;
    const day = localDate(at > now ? now : at);
    for (const a of accs) {
      if (only && !only(a)) continue;
      const rate = rates.nearest(a.currencyCode, day);
      if (rate) sum += convertMinor(ownFundsAt(a, history.get(a.id)!, at, now), rate);
    }
    return sum;
  };

  // Для року баланс точніший по днях, ніж по місяцях.
  const buckets = getBuckets(period);
  const balanceBuckets: Bucket[] = period.kind === "year" ? Array.from({ length: 12 }, (_, i) => getBuckets(getPeriod("month", `${period.date.slice(0, 5)}${String(i + 1).padStart(2, "0")}-01`))).flat() : buckets;
  const balance = balanceBuckets.filter((b) => b.start <= now && (!firstTx || b.end > firstTx)).map((b) => ({ key: b.key, start: b.start, value: balanceAt(b.end > now ? now : b.end) }));

  const current = totals(facts, ranges.current);
  const previous = totals(facts, ranges.previous);
  // Історія, що починається посеред попереднього періоду, дала б оманливі «+1000%».
  const slack = (ranges.previous.end.getTime() - ranges.previous.start.getTime()) / 10;
  const hasPrevious = !!firstTx && firstTx.getTime() <= ranges.previous.start.getTime() + slack;
  const end = ranges.current.end > now ? now : ranges.current.end;
  return {
    ranges, current, previous, hasPrevious,
    balanceNow: balanceAt(end), balancePrev: balanceAt(ranges.previous.end), inSavings: balanceAt(end, (a) => a.isSavings),
    flow: flowSeries(facts, buckets),
    categories: byCategory(facts, ranges.current).map((c) => ({ ...c, name: (c.categoryId && cats.get(c.categoryId)) || "Без категорії" })),
    merchants: topMerchants(facts, ranges.current),
    weekdays: period.kind === "month" || period.kind === "year" ? byWeekday(facts, { start: firstTx && firstTx > ranges.current.start ? firstTx : ranges.current.start, end: ranges.current.end }) : null,
    balance,
    empty: !facts.some((f) => f.time >= period.start && f.time < period.end),
    hasAny: !!firstTx,
  };
}
