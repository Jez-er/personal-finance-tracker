import { and, eq, gte, inArray, isNull, lt } from "drizzle-orm";
import type { Db } from "@/db/client";
import { accounts, subscriptions, transactions } from "@/db/schema";
import { isMerchantMcc } from "@/domain/categories";
import { merchantKey, merchantName } from "@/domain/merchant";
import { detectSubscriptions, trackSubscription, type Charge } from "@/domain/subscriptions";
import { SUPPORTED_CURRENCIES } from "@/lib/money";
import { addDays, localDate, zonedToUtc } from "@/lib/time";

export async function loadCharges(db: Db, now: Date): Promise<Charge[]> {
  const rows = await db.select({ t: transactions, currency: accounts.currencyCode }).from(transactions)
    .innerJoin(accounts, eq(accounts.id, transactions.accountId))
    .where(and(eq(transactions.type, "expense"), lt(transactions.amount, 0), isNull(transactions.voidedAt),
      gte(transactions.time, zonedToUtc(addDays(localDate(now), -800)))));
  return rows.filter(({ t }) => t.source === "manual" || isMerchantMcc(t.mcc)).map(({ t, currency }) => {
    const accountAmount = -t.amount;
    const known = (SUPPORTED_CURRENCIES as readonly number[]).includes(t.operationCurrency) && t.operationAmount !== 0;
    return {
      date: localDate(t.time), name: merchantName(t.description), merchantKey: merchantKey(t.description),
      amount: known ? Math.abs(t.operationAmount) : accountAmount, currency: known ? t.operationCurrency : currency,
      accountAmount, accountCurrency: currency, accountId: t.accountId, categoryId: t.manualCategoryId ?? t.autoCategoryId,
    };
  });
}

/** Після нових даних: оновлює підтверджені підписки й шукає нові пропозиції. */
export async function refreshSubscriptions(db: Db, now: Date): Promise<void> {
  const charges = await loadCharges(db, now);
  const subs = await db.select().from(subscriptions);
  for (const s of subs) {
    if (s.status !== "active" && s.status !== "paused") continue;
    const next = trackSubscription(s, charges);
    if (next.lastChargeOn === s.lastChargeOn) continue;
    await db.update(subscriptions).set({
      amount: next.amount, lastChargeOn: next.lastChargeOn, nextChargeOn: next.nextChargeOn,
      previousAmount: next.previousAmount, priceChangedOn: next.priceChangedOn,
    }).where(eq(subscriptions.id, s.id));
  }
  // Поки користувач не відповів, пропозиції перераховуємо: історія ще може довантажитися.
  await db.transaction(async (trx) => {
    const old = await trx.select().from(subscriptions).where(eq(subscriptions.status, "suggested"));
    const known = await trx.select().from(subscriptions).where(inArray(subscriptions.status, ["active", "paused", "cancelled", "rejected"]));
    const kept = new Set<number>();
    for (const f of detectSubscriptions(charges, known, localDate(now))) {
      // Зберігаємо id, щоб кнопка на відкритій сторінці не втратила свою пропозицію.
      const same = old.find((o) => !kept.has(o.id) && o.merchantKey === f.merchantKey && o.period === f.period && o.currencyCode === f.currencyCode);
      if (same) {
        kept.add(same.id);
        await trx.update(subscriptions).set(f).where(eq(subscriptions.id, same.id));
      } else {
        const [row] = await trx.insert(subscriptions).values({ ...f, status: "suggested" }).returning({ id: subscriptions.id });
        if (row) kept.add(row.id);
      }
    }
    const stale = old.filter((o) => !kept.has(o.id)).map((o) => o.id);
    if (stale.length) await trx.delete(subscriptions).where(inArray(subscriptions.id, stale));
  });
}
