import { and, eq, gte, gt, lte, notInArray, sql } from "drizzle-orm";
import type { Db } from "@/db/client";
import { accounts, transactions } from "@/db/schema";
import type { ClientInfo, StatementItem } from "@/mono/schemas";

const TYPE_NAMES: Record<string, string> = {
  black: "Чорна картка", white: "Біла картка", platinum: "Platinum", iron: "Iron", fop: "Рахунок ФОП",
  yellow: "Дитяча картка", eAid: "єПідтримка", madeInUkraine: "Національний кешбек",
};

const ex = (col: string) => sql.raw(`excluded.${col}`);

/** Оновлює рахунки й банки. Повертає id нових, для яких треба завантажити історію. */
export async function upsertAccounts(db: Db, info: ClientInfo, now: Date): Promise<string[]> {
  const rows = [
    ...info.accounts.map((a) => ({
      id: a.id, kind: "card" as const, title: TYPE_NAMES[a.type] ?? a.type, type: a.type, currencyCode: a.currencyCode,
      balance: a.balance, creditLimit: a.creditLimit, maskedPan: a.maskedPan[0] ?? null, iban: a.iban, goal: null,
    })),
    ...info.jars.map((j) => ({
      id: j.id, kind: "jar" as const, title: j.title, type: "jar", currencyCode: j.currencyCode,
      balance: j.balance, creditLimit: 0, maskedPan: null, iban: null, goal: j.goal,
    })),
  ];
  const known = new Set((await db.select({ id: accounts.id }).from(accounts)).map((r) => r.id));
  if (rows.length) {
    await db.insert(accounts).values(rows.map((r) => ({ ...r, syncedTo: now }))).onConflictDoUpdate({
      target: accounts.id,
      // «Враховувати», «накопичення» та власна ціль належать користувачу.
      set: {
        title: ex("title"), balance: ex("balance"), creditLimit: ex("credit_limit"), maskedPan: ex("masked_pan"),
        iban: ex("iban"), goal: ex("goal"), closed: false,
      },
    });
    await db.update(accounts).set({ closed: true, balance: 0 })
      .where(and(sql`${accounts.kind} <> 'cash'`, notInArray(accounts.id, rows.map((r) => r.id))));
  }
  return rows.map((r) => r.id).filter((id) => !known.has(id));
}

/** Перезаписує лише сирі поля банку. auto_* перерахує recompute, manual_* і note недоторканні. */
export async function ingestStatement(
  db: Db,
  accountId: string,
  items: StatementItem[],
  covered: { from: Date; fromExclusive: boolean; to: Date },
  now: Date,
): Promise<void> {
  const unique = [...new Map(items.map((i) => [i.id, i])).values()];
  if (unique.length) {
    await db.insert(transactions).values(unique.map((i) => ({
      id: i.id, accountId, time: new Date(i.time * 1000), description: i.description, mcc: i.mcc,
      originalMcc: i.originalMcc, hold: i.hold, amount: i.amount, operationAmount: i.operationAmount,
      operationCurrency: i.currencyCode, commission: i.commissionRate, cashback: i.cashbackAmount,
      balanceAfter: i.balance, comment: i.comment, counterName: i.counterName, counterIban: i.counterIban,
      autoType: i.amount > 0 ? ("income" as const) : ("expense" as const),
    }))).onConflictDoUpdate({
      target: transactions.id,
      set: {
        time: ex("time"), description: ex("description"), mcc: ex("mcc"), originalMcc: ex("original_mcc"),
        hold: ex("hold"), amount: ex("amount"), operationAmount: ex("operation_amount"),
        operationCurrency: ex("operation_currency"), commission: ex("commission"), cashback: ex("cashback"),
        balanceAfter: ex("balance_after"), comment: ex("comment"), counterName: ex("counter_name"),
        counterIban: ex("counter_iban"), voidedAt: null,
      },
    });
  }
  // Утримання, якого банк більше не повертає, скасоване: прибираємо з підсумків, але не видаляємо.
  const lower = covered.fromExclusive ? gt(transactions.time, covered.from) : gte(transactions.time, covered.from);
  await db.update(transactions).set({ voidedAt: now, pairId: null, reviewReason: null, reviewCandidateId: null }).where(and(
    eq(transactions.accountId, accountId), eq(transactions.source, "bank"), eq(transactions.hold, true),
    lower, lte(transactions.time, covered.to),
    unique.length ? notInArray(transactions.id, unique.map((i) => i.id)) : undefined,
  ));
}
