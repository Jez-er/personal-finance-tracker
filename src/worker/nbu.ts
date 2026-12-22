import { and, eq, sql } from "drizzle-orm";
import { z } from "zod";
import type { Db } from "@/db/client";
import { accounts, nbuRates, subscriptions, transactions } from "@/db/schema";
import { currencyCodeName, UAH } from "@/lib/money";
import { addDays, daysBetween, localDate, type LocalDate } from "@/lib/time";

export type RateSource = (currency: number, from: LocalDate, to: LocalDate) => Promise<{ date: LocalDate; rate: string }[]>;

// Курси НБУ мають до 6 знаків, тож перетворення числа на рядок точне.
const rowSchema = z.array(z.object({
  exchangedate: z.string().regex(/^\d{2}\.\d{2}\.\d{4}$/),
  rate_per_unit: z.number().positive(),
}));

export const nbuSource: RateSource = async (currency, from, to) => {
  const url = new URL("https://bank.gov.ua/NBU_Exchange/exchange_site");
  url.search = new URLSearchParams({
    start: from.replaceAll("-", ""), end: to.replaceAll("-", ""),
    valcode: currencyCodeName(currency).toLowerCase(), sort: "exchangedate", order: "asc",
  }).toString() + "&json";
  const res = await fetch(url, { signal: AbortSignal.timeout(20_000) });
  if (!res.ok) throw new Error("nbu");
  return rowSchema.parse(await res.json()).map((r) => ({
    date: r.exchangedate.split(".").reverse().join("-"),
    rate: r.rate_per_unit.toFixed(8),
  }));
};

/** Довантажує відсутні курси для валют рахунків і підписок. */
export async function ensureRates(db: Db, now: Date, source: RateSource): Promise<void> {
  const today = localDate(now);
  const currencies = new Set([
    ...(await db.selectDistinct({ c: accounts.currencyCode }).from(accounts)).map((r) => r.c),
    ...(await db.selectDistinct({ c: subscriptions.currencyCode }).from(subscriptions)).map((r) => r.c),
  ]);
  currencies.delete(UAH);
  const [oldest] = await db.select({ t: sql<string | null>`min(${transactions.time})` }).from(transactions);
  const from = oldest?.t ? localDate(new Date(oldest.t)) : today;
  for (const c of currencies) {
    const [have] = await db.select({ min: sql<string | null>`min(${nbuRates.date})`, max: sql<string | null>`max(${nbuRates.date})` })
      .from(nbuRates).where(eq(nbuRates.currencyCode, c));
    const ranges: [LocalDate, LocalDate][] = [];
    const start = addDays(from, -7);
    if (!have?.min || !have.max) ranges.push([start, today]);
    else {
      if (start < have.min) ranges.push([start, addDays(have.min, -1)]);
      if (have.max < today) ranges.push([addDays(have.max, 1), today]);
    }
    for (const [a, b] of ranges) {
      for (let s = a; s <= b; s = addDays(s, 366)) {
        const e = daysBetween(s, b) > 365 ? addDays(s, 365) : b;
        const rows = await source(c, s, e);
        if (rows.length) await db.insert(nbuRates).values(rows.map((r) => ({ currencyCode: c, ...r }))).onConflictDoNothing();
      }
    }
  }
}

export async function ratesMissing(db: Db): Promise<number> {
  const [r] = await db.select({ n: sql<number>`count(*)::int` }).from(transactions)
    .where(and(sql`${transactions.rate} is null`, sql`${transactions.voidedAt} is null`));
  return r!.n;
}
