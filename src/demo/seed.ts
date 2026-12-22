import { and, asc, eq, lt, sql } from "drizzle-orm";
import type { Db } from "@/db/client";
import { accounts, appSettings, categories, plannedWithdrawals, rules, subscriptions, syncJobs, transactions } from "@/db/schema";
import { addDays, localDate, zonedToUtc, type LocalDate } from "@/lib/time";
import { allocate, listDebts } from "@/server/savings";
import { recompute } from "@/server/recompute";
import { refreshSubscriptions } from "@/server/subscriptions";
import { setSetting } from "@/server/settings";
import { DEMO } from "./bank";

export async function demoAnchor(db: Db, now: Date): Promise<LocalDate> {
  const [row] = await db.select().from(appSettings).where(eq(appSettings.key, "demo_anchor"));
  if (typeof row?.value === "string") return row.value;
  const anchor = localDate(now);
  await setSetting(db, "demo_anchor", anchor);
  return anchor;
}

/** Рішення «користувача» поверх синхронізованих демо-даних. Виконується один раз після завантаження історії. */
export async function seedDemoDecisions(db: Db, now: Date): Promise<void> {
  const [done] = await db.select().from(appSettings).where(eq(appSettings.key, "demo_seeded"));
  if (done) return;
  const [open] = await db.select({ n: sql<number>`count(*)::int` }).from(syncJobs).where(and(eq(syncJobs.reason, "backfill"), sql`${syncJobs.status} <> 'done'`));
  const [jar] = await db.select().from(accounts).where(eq(accounts.id, DEMO.jar));
  if (!jar || open!.n > 0) return;
  const anchor = await demoAnchor(db, now);
  const today = localDate(now);

  await db.transaction(async (raw) => {
    const trx = raw as unknown as Db;
    await trx.update(accounts).set({ isSavings: true }).where(eq(accounts.id, DEMO.jar));
    const [housing] = await trx.select().from(categories).where(eq(categories.slug, "housing"));
    await trx.insert(rules).values({ pattern: "оренда", categoryId: housing!.id });

    await trx.insert(accounts).values({ id: "cash-980", kind: "cash", title: "Готівка", currencyCode: 980 }).onConflictDoNothing();
    const cash: [number, string, number][] = [[-88, "Продаж велосипеда", 650_000], [-33, "Ринок", -42_000], [-16, "Ринок", -36_500], [-4, "Квіти", -55_000]];
    await trx.insert(transactions).values(cash.map(([n, description, amount], i) => ({
      id: `manual-demo-${i}`, accountId: "cash-980", source: "manual" as const, time: zonedToUtc(addDays(anchor, n), 12), description,
      amount, operationAmount: amount, operationCurrency: 980, autoType: amount > 0 ? ("income" as const) : ("expense" as const),
    }))).onConflictDoNothing();
    await recompute(trx);

    const jarTxs = await trx.select().from(transactions).where(and(eq(transactions.accountId, DEMO.jar), lt(transactions.time, now))).orderBy(asc(transactions.time));
    const on = (n: number, sign: number) => jarTxs.find((t) => localDate(t.time) === addDays(anchor, n) && Math.sign(t.amount) === sign)!;
    await allocate(trx, on(-75, -1).id, [{ kind: "debt", amount: 600_000, reason: "Ремонт авто", dueOn: addDays(anchor, 5) }], today);
    await allocate(trx, on(-52, -1).id, [{ kind: "debt", amount: 150_000, reason: "Подарунок на весілля", dueOn: addDays(anchor, -10) }], today);
    await allocate(trx, on(-40, -1).id, [{ kind: "spend", amount: 250_000 }], today);
    const car = (await listDebts(trx, today)).find((d) => d.reason === "Ремонт авто")!;
    await allocate(trx, on(-31, 1).id, [{ kind: "repayment", amount: 350_000, debtId: car.id }], today);
    const decided = new Set([addDays(anchor, -31), addDays(anchor, -1)]);
    for (const t of jarTxs) {
      const d = localDate(t.time);
      if (t.amount > 0 && d >= addDays(anchor, -75) && !decided.has(d)) await allocate(trx, t.id, [{ kind: "saving", amount: t.amount }], today);
    }
    await trx.insert(plannedWithdrawals).values({ accountId: DEMO.jar, amount: 100_000, kind: "debt", reason: "Зимові шини", plannedOn: addDays(anchor, -3), dueOn: addDays(anchor, 45) });

    await refreshSubscriptions(trx, now);
    for (const name of ["Netflix", "Sport Life", "Київстар"]) {
      await trx.update(subscriptions).set({ status: "active" }).where(eq(subscriptions.name, name));
    }
    const [digital] = await trx.select().from(categories).where(eq(categories.slug, "digital"));
    const yt = (await trx.select().from(transactions).where(eq(transactions.description, "YouTube Premium")).orderBy(asc(transactions.time))).at(-1);
    if (yt) {
      const last = localDate(yt.time);
      await trx.delete(subscriptions).where(eq(subscriptions.name, "YouTube Premium"));
      await trx.insert(subscriptions).values({
        name: "YouTube Premium", merchantKey: "youtube premium", amount: 14_900, currencyCode: 980, period: "month", lastChargeOn: last,
        nextChargeOn: addDays(last, 30), accountId: DEMO.black, categoryId: digital!.id, status: "active",
      });
    }
    await setSetting(trx, "demo_seeded", true);
  });
}
