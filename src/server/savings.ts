import { and, asc, eq, inArray, isNull, ne, sql } from "drizzle-orm";
import type { Db } from "@/db/client";
import { accounts, debts, plannedWithdrawals, savingsAllocations, transactions } from "@/db/schema";
import { debtStatus, RuleError, trimRepayments, validateParts, type DebtStatus, type Part } from "@/domain/savings";
import { localDate, type LocalDate } from "@/lib/time";

export interface DebtView {
  id: number; accountId: string; reason: string; openedOn: LocalDate; dueOn: LocalDate | null;
  amount: number; repaid: number; remaining: number; status: DebtStatus;
}

export async function listDebts(db: Db, today: LocalDate, exceptTx?: string): Promise<DebtView[]> {
  const except = exceptTx ? sql`and ${savingsAllocations.transactionId} <> ${exceptTx}` : sql``;
  const rows = await db.select({
    id: debts.id, accountId: debts.accountId, reason: debts.reason, openedOn: debts.openedOn, dueOn: debts.dueOn,
    amount: sql<string>`coalesce(sum(${savingsAllocations.amount}) filter (where ${savingsAllocations.kind} = 'debt'), 0)`,
    repaid: sql<string>`coalesce(sum(${savingsAllocations.amount}) filter (where ${savingsAllocations.kind} = 'repayment' ${except}), 0)`,
  }).from(debts).leftJoin(savingsAllocations, eq(savingsAllocations.debtId, debts.id)).groupBy(debts.id).orderBy(asc(debts.openedOn), asc(debts.id));
  return rows.map((r) => {
    const amount = Number(r.amount), repaid = Number(r.repaid);
    return { ...r, amount, repaid, remaining: Math.max(0, amount - repaid), status: debtStatus(amount, repaid, r.dueOn, today) };
  });
}

export interface AllocationInput extends Part { reason?: string; dueOn?: LocalDate | null }

/** Розбирає рух банки або змінює попередній розбір. Усе в одній транзакції. */
export async function allocate(db: Db, txId: string, parts: AllocationInput[], today: LocalDate, plannedId?: number | null): Promise<void> {
  await db.transaction(async (raw) => {
    const trx = raw as unknown as Db;
    await trx.execute(sql`select pg_advisory_xact_lock(727404)`);
    const [row] = await trx.select({ tx: transactions, account: accounts }).from(transactions)
      .innerJoin(accounts, eq(accounts.id, transactions.accountId))
      .where(and(eq(transactions.id, txId), isNull(transactions.voidedAt)));
    if (!row || !row.account.isSavings || (row.tx.type !== "savings_in" && row.tx.type !== "savings_out")) {
      throw new RuleError("Операцію накопичень не знайдено");
    }
    const { tx, account } = row;
    const date = localDate(tx.time);
    const all = await listDebts(trx, today, txId);
    const usable = all.filter((d) => d.accountId === account.id && d.openedOn <= date);
    validateParts(tx.amount, parts, new Map(usable.map((d) => [d.id, d.remaining])));

    const old = await trx.select().from(savingsAllocations).where(eq(savingsAllocations.transactionId, txId));
    const oldDebtId = old.find((a) => a.kind === "debt")?.debtId ?? null;
    const debtPart = parts.find((p) => p.kind === "debt");
    if (debtPart && !debtPart.reason?.trim()) throw new RuleError("Вкажіть причину боргу");
    if (debtPart?.dueOn && debtPart.dueOn < date) throw new RuleError("Термін повернення раніше за дату зняття");

    if (oldDebtId) await releaseRepayments(trx, oldDebtId, debtPart?.amount ?? 0);
    await trx.delete(savingsAllocations).where(eq(savingsAllocations.transactionId, txId));

    let debtId = oldDebtId;
    if (debtPart) {
      const values = { reason: debtPart.reason!.trim(), dueOn: debtPart.dueOn ?? null };
      if (debtId) await trx.update(debts).set(values).where(eq(debts.id, debtId));
      else [{ id: debtId } = { id: 0 }] = await trx.insert(debts).values({ accountId: account.id, openedOn: date, ...values }).returning({ id: debts.id });
    } else if (oldDebtId) {
      await trx.delete(debts).where(eq(debts.id, oldDebtId));
    }
    await trx.insert(savingsAllocations).values(parts.map((p) => ({
      transactionId: txId, kind: p.kind, amount: p.amount,
      debtId: p.kind === "debt" ? debtId : p.kind === "repayment" ? p.debtId! : null,
    })));

    if (plannedId) {
      const linked = await trx.update(plannedWithdrawals).set({ status: "linked", transactionId: txId })
        .where(and(eq(plannedWithdrawals.id, plannedId), eq(plannedWithdrawals.accountId, account.id), eq(plannedWithdrawals.status, "pending")))
        .returning({ id: plannedWithdrawals.id });
      if (!linked.length || tx.amount >= 0) throw new RuleError("Заплановане зняття не знайдено");
    }
  });
}

/** Зменшення боргу перетворює зайві повернення на нове накопичення. */
async function releaseRepayments(trx: Db, debtId: number, newAmount: number): Promise<void> {
  const reps = await trx.select({ id: savingsAllocations.id, amount: savingsAllocations.amount, transactionId: savingsAllocations.transactionId })
    .from(savingsAllocations).innerJoin(transactions, eq(transactions.id, savingsAllocations.transactionId))
    .where(and(eq(savingsAllocations.debtId, debtId), eq(savingsAllocations.kind, "repayment")))
    .orderBy(asc(transactions.time), asc(savingsAllocations.id));
  for (const t of trimRepayments(newAmount, reps)) {
    const transactionId = reps.find((r) => r.id === t.id)!.transactionId;
    if (t.keep > 0) {
      await trx.update(savingsAllocations).set({ amount: t.keep }).where(eq(savingsAllocations.id, t.id));
      await trx.insert(savingsAllocations).values({ transactionId, kind: "saving", amount: t.toSaving });
    } else {
      await trx.update(savingsAllocations).set({ kind: "saving", debtId: null }).where(eq(savingsAllocations.id, t.id));
    }
  }
}

export interface SavingsOverview {
  balanceByAccount: Map<string, number>;
  debts: DebtView[];
  /** Рухи банки, які ще чекають на розбір. */
  pending: { id: string; accountId: string; time: Date; amount: number; description: string }[];
}

/**
 * Зняття потребує розбору завжди, поповнення — лише якщо на той момент був активний борг.
 */
export async function savingsState(db: Db, today: LocalDate): Promise<SavingsOverview> {
  const jars = await db.select().from(accounts).where(and(eq(accounts.isSavings, true), ne(accounts.kind, "cash")));
  const ids = jars.map((j) => j.id);
  const allDebts = (await listDebts(db, today)).filter((d) => ids.includes(d.accountId));
  const rows = ids.length ? await db.select({
    id: transactions.id, accountId: transactions.accountId, time: transactions.time, amount: transactions.amount,
    description: transactions.description, type: transactions.type,
  }).from(transactions).leftJoin(savingsAllocations, eq(savingsAllocations.transactionId, transactions.id))
    .where(and(inArray(transactions.accountId, ids), inArray(transactions.type, ["savings_in", "savings_out"]), isNull(transactions.voidedAt), isNull(savingsAllocations.id)))
    .orderBy(asc(transactions.time)) : [];
  const pending = rows.filter((r) => r.amount < 0 || allDebts.some((d) => d.accountId === r.accountId && d.remaining > 0 && d.openedOn <= localDate(r.time)));
  return { balanceByAccount: new Map(jars.map((j) => [j.id, j.balance])), debts: allDebts, pending };
}
