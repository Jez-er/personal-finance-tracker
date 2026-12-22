import { localDate, localDaysIn, weekday, type Bucket } from "@/lib/time";
import { merchantKey, merchantName } from "./merchant";
import type { AccountKind, TxType } from "./types";

/** Рядок для аналітики: лише враховані рахунки, суми вже в гривні. */
export interface FactTx {
  time: Date;
  type: TxType;
  amountUah: number;
  description: string;
  categoryId: number | null;
  accountKind: AccountKind;
  /** Частина поповнення банки, що є поверненням боргу, у гривні. */
  repaidUah: number;
}
export interface Range { start: Date; end: Date }
export interface Totals { income: number; expense: number; net: number; perDay: number; saved: number; savedShare: number | null }

const within = (t: { time: Date }, r: Range) => t.time >= r.start && t.time < r.end;

/** Внесок у витрати: повернення від продавця їх зменшує. */
export const expenseOf = (t: Pick<FactTx, "type" | "amountUah">) =>
  t.type === "expense" || t.type === "refund" ? -t.amountUah : 0;
export const incomeOf = (t: Pick<FactTx, "type" | "amountUah">) => (t.type === "income" ? t.amountUah : 0);
/** Рух накопичень видно і на картці, і в банці: рахуємо лише бік банки. */
export const savedOf = (t: FactTx) =>
  t.type === "savings_in" && t.accountKind === "jar" ? t.amountUah - t.repaidUah : 0;

export function totals(txs: FactTx[], range: Range): Totals {
  let income = 0, expense = 0, saved = 0;
  for (const t of txs) {
    if (!within(t, range)) continue;
    income += incomeOf(t);
    expense += expenseOf(t);
    saved += savedOf(t);
  }
  const days = localDaysIn(range.start, range.end);
  return {
    income, expense, saved,
    net: income - expense,
    perDay: days ? Math.round(expense / days) : 0,
    savedShare: income > 0 ? saved / income : null,
  };
}

export function flowSeries(txs: FactTx[], buckets: Bucket[]) {
  const out = buckets.map((b) => ({ key: b.key, start: b.start, end: b.end, income: 0, expense: 0 }));
  for (const t of txs) {
    const row = out.find((b) => within(t, b));
    if (!row) continue;
    row.income += incomeOf(t);
    row.expense += expenseOf(t);
  }
  return out;
}

export function byCategory(txs: FactTx[], range: Range): { categoryId: number | null; amount: number }[] {
  const sums = new Map<number | null, number>();
  for (const t of txs) {
    const v = within(t, range) ? expenseOf(t) : 0;
    if (v) sums.set(t.categoryId, (sums.get(t.categoryId) ?? 0) + v);
  }
  return [...sums].map(([categoryId, amount]) => ({ categoryId, amount })).filter((r) => r.amount > 0).sort((a, b) => b.amount - a.amount);
}

export function topMerchants(txs: FactTx[], range: Range, limit = 8): { name: string; amount: number; count: number }[] {
  const sums = new Map<string, { name: string; amount: number; count: number }>();
  for (const t of txs) {
    const v = within(t, range) ? expenseOf(t) : 0;
    if (!v) continue;
    const key = merchantKey(t.description);
    const row = sums.get(key) ?? { name: merchantName(t.description), amount: 0, count: 0 };
    row.amount += v;
    if (t.type === "expense") row.count++;
    sums.set(key, row);
  }
  return [...sums.values()].filter((r) => r.amount > 0).sort((a, b) => b.amount - a.amount).slice(0, limit);
}

/** Середні витрати за кожен день тижня (0 — понеділок). */
export function byWeekday(txs: FactTx[], range: Range): number[] {
  const sums = Array<number>(7).fill(0);
  const counts = Array<number>(7).fill(0);
  const days = localDaysIn(range.start, range.end);
  const first = weekday(localDate(range.start));
  for (let i = 0; i < days; i++) counts[(first + i) % 7]!++;
  for (const t of txs) if (within(t, range)) sums[weekday(localDate(t.time))]! += expenseOf(t);
  return sums.map((s, i) => (counts[i] ? Math.round(s / counts[i]!) : 0));
}

export const ownFunds = (a: { balance: number; creditLimit: number }) => a.balance - a.creditLimit;

export interface BalanceAccount { id: string; kind: AccountKind; balance: number; creditLimit: number }
export interface BalanceTx { accountId: string; time: Date; amount: number; balanceAfter: number | null }

/** Власні кошти рахунку на момент часу. txs — усі операції рахунку за зростанням часу. */
export function ownFundsAt(account: BalanceAccount, txs: BalanceTx[], at: Date, now: Date): number {
  if (at >= now) return ownFunds(account);
  if (account.kind === "cash") {
    let sum = 0;
    for (const t of txs) if (t.time < at) sum += t.amount;
    return sum;
  }
  let lo = 0, hi = txs.length;
  while (lo < hi) { const mid = (lo + hi) >> 1; if (txs[mid]!.time < at) lo = mid + 1; else hi = mid; }
  const before = txs[lo - 1];
  if (before?.balanceAfter != null) return before.balanceAfter - account.creditLimit;
  const first = txs[0];
  if (first?.balanceAfter != null) return first.balanceAfter - first.amount - account.creditLimit;
  return ownFunds(account);
}
