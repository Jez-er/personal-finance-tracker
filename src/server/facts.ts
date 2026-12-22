import { and, asc, eq, gte, isNull, lt, sql } from "drizzle-orm";
import type { Db } from "@/db/client";
import { accounts, savingsAllocations, transactions } from "@/db/schema";
import type { FactTx } from "@/domain/analytics";
import { convertMinor } from "@/lib/money";

/** Операції врахованих рахунків у гривні за [from, to). Операції без курсу пропускаємо. */
export async function loadFacts(db: Db, from: Date, to: Date): Promise<FactTx[]> {
  const repaid = db.select({ id: savingsAllocations.transactionId, sum: sql<string>`sum(${savingsAllocations.amount})`.as("repaid_sum") })
    .from(savingsAllocations).where(eq(savingsAllocations.kind, "repayment")).groupBy(savingsAllocations.transactionId).as("repaid");
  const rows = await db.select({
    time: transactions.time, type: transactions.type, amountUah: transactions.amountUah, rate: transactions.rate, description: transactions.description,
    categoryId: sql<number | null>`coalesce(${transactions.manualCategoryId}, ${transactions.autoCategoryId})`, accountKind: accounts.kind, repaid: repaid.sum,
  }).from(transactions).innerJoin(accounts, eq(accounts.id, transactions.accountId)).leftJoin(repaid, eq(repaid.id, transactions.id))
    .where(and(eq(accounts.included, true), isNull(transactions.voidedAt), gte(transactions.time, from), lt(transactions.time, to)))
    .orderBy(asc(transactions.time));
  return rows.filter((r) => r.amountUah !== null).map((r) => ({
    time: r.time, type: r.type, amountUah: r.amountUah!, description: r.description, categoryId: r.categoryId, accountKind: r.accountKind,
    repaidUah: r.repaid ? convertMinor(Number(r.repaid), r.rate!) : 0,
  }));
}
