import { randomUUID } from "node:crypto";
import { and, eq, inArray, isNull, sql } from "drizzle-orm";
import type { Db } from "@/db/client";
import { accounts, categories, rules, savingsAllocations, transactions } from "@/db/schema";
import { categoryKindForType, typeFitsAmount } from "@/domain/classify";
import { RuleError } from "@/domain/savings";
import type { TxType } from "@/domain/types";
import { currencyCodeName, UAH } from "@/lib/money";
import { recompute } from "./recompute";

export interface TxEdit { id: string; type: TxType | null; categoryId: number | null; note: string; rulePattern?: string }

/** null означає «визначати автоматично». */
export async function editTransaction(db: Db, e: TxEdit): Promise<void> {
  await db.transaction(async (raw) => {
    const trx = raw as unknown as Db;
    const [tx] = await trx.select().from(transactions).where(and(eq(transactions.id, e.id), isNull(transactions.voidedAt)));
    if (!tx) throw new RuleError("Операцію не знайдено");
    if (e.type && !typeFitsAmount(e.type, tx.amount)) throw new RuleError("Цей тип не підходить до знака суми");
    const type = e.type ?? tx.autoType;
    if (type !== tx.type) {
      const used = await trx.select({ id: savingsAllocations.id }).from(savingsAllocations).where(eq(savingsAllocations.transactionId, e.id));
      if (used.length) throw new RuleError("Цей рух банки вже розібрано на сторінці «Накопичення», тому його тип змінити не можна");
    }
    const kind = categoryKindForType(type);
    let categoryId = kind ? e.categoryId : null;
    if (categoryId) {
      const [cat] = await trx.select().from(categories).where(eq(categories.id, categoryId));
      if (!cat || cat.kind !== kind) throw new RuleError("Категорія не підходить до типу операції");
    }
    const pattern = e.rulePattern?.trim();
    if (pattern) {
      if (!categoryId) throw new RuleError("Для правила оберіть категорію");
      await addRule(trx, pattern, categoryId);
      if (tx.description.toLocaleLowerCase("uk").includes(pattern.toLocaleLowerCase("uk"))) categoryId = null; // далі працює правило
    }
    await trx.update(transactions).set({ manualType: e.type, manualCategoryId: categoryId, note: e.note.trim() || null }).where(eq(transactions.id, e.id));
    await recompute(trx);
  });
}

/** Нове правило важливіше за старе з тим самим текстом. */
export async function addRule(db: Db, pattern: string, categoryId: number): Promise<void> {
  await db.delete(rules).where(sql`lower(${rules.pattern}) = lower(${pattern})`);
  await db.insert(rules).values({ pattern, categoryId });
}

export async function resolveReview(db: Db, ids: string[], own: boolean): Promise<void> {
  await db.transaction(async (raw) => {
    const trx = raw as unknown as Db;
    const rows = await trx.select({ id: transactions.id, amount: transactions.amount, isSavings: accounts.isSavings }).from(transactions)
      .innerJoin(accounts, eq(accounts.id, transactions.accountId)).where(inArray(transactions.id, ids));
    if (rows.length !== ids.length) throw new RuleError("Операцію не знайдено");
    if (own) {
      const jar = rows.filter((r) => r.isSavings);
      const type: TxType = jar.length === 1 ? (jar[0]!.amount > 0 ? "savings_in" : "savings_out") : "internal_transfer";
      await trx.update(transactions).set({ manualType: type }).where(inArray(transactions.id, ids));
    } else {
      await trx.update(transactions).set({ reviewDismissed: true }).where(inArray(transactions.id, ids));
    }
    await recompute(trx);
  });
}

export interface CashInput { time: Date; amount: number; description: string; currency: number; categoryId: number | null; note: string }

export async function addCash(db: Db, c: CashInput): Promise<void> {
  await db.transaction(async (raw) => {
    const trx = raw as unknown as Db;
    const accountId = `cash-${c.currency}`;
    await trx.insert(accounts).values({ id: accountId, kind: "cash", title: c.currency === UAH ? "Готівка" : `Готівка ${currencyCodeName(c.currency)}`, currencyCode: c.currency }).onConflictDoNothing();
    if (c.categoryId) {
      const [cat] = await trx.select().from(categories).where(eq(categories.id, c.categoryId));
      if (!cat || cat.kind !== (c.amount > 0 ? "income" : "expense")) throw new RuleError("Категорія не підходить до операції");
    }
    await trx.insert(transactions).values({
      id: `manual-${randomUUID()}`, accountId, source: "manual", time: c.time, description: c.description, amount: c.amount, operationAmount: c.amount,
      operationCurrency: c.currency, autoType: c.amount > 0 ? "income" : "expense", manualCategoryId: c.categoryId, note: c.note.trim() || null,
    });
    await recompute(trx);
  });
}

export async function deleteManual(db: Db, id: string): Promise<void> {
  const gone = await db.delete(transactions).where(and(eq(transactions.id, id), eq(transactions.source, "manual"))).returning({ id: transactions.id });
  if (!gone.length) throw new RuleError("Видалити можна лише додану вручну операцію");
  await recompute(db);
}
