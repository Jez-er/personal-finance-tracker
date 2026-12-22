import { beforeEach, describe, expect, it } from "vitest";
import { eq } from "drizzle-orm";
import type { Db } from "@/db/client";
import { accounts, plannedWithdrawals, savingsAllocations, transactions } from "@/db/schema";
import { totals, type FactTx } from "@/domain/analytics";
import { debtStatus, trimRepayments } from "@/domain/savings";
import { loadFacts } from "@/server/facts";
import { recompute } from "@/server/recompute";
import { allocate, listDebts, savingsState } from "@/server/savings";

const today = "2026-06-20";
const day = (d: number) => new Date(Date.UTC(2026, 5, d, 12));
let db: Db;

async function move(id: string, amount: number, d: number, balanceAfter: number) {
  const base = { mcc: 4829, operationCurrency: 980, autoType: "expense" as const };
  await db.insert(transactions).values([
    { ...base, id, accountId: "jar", time: day(d), amount, operationAmount: amount, description: "Банка", balanceAfter },
    { ...base, id: `${id}-card`, accountId: "card", time: new Date(+day(d) + 1000), amount: -amount, operationAmount: -amount, description: "Банка" },
  ]);
  await db.update(accounts).set({ balance: balanceAfter }).where(eq(accounts.id, "jar"));
  await recompute(db);
}
const monthTotals = async () => {
  const facts: FactTx[] = await loadFacts(db, new Date(Date.UTC(2026, 5, 1)), new Date(Date.UTC(2026, 6, 1)));
  return totals(facts, { start: new Date(Date.UTC(2026, 5, 1)), end: new Date(Date.UTC(2026, 6, 1)) });
};

beforeEach(async () => {
  db = await testDbWithAccounts();
});
async function testDbWithAccounts() {
  const { testDb } = await import("./helpers");
  const d = await testDb();
  await d.insert(accounts).values([
    { id: "jar", kind: "jar", title: "Банка", currencyCode: 980, balance: 1_000_000, isSavings: true },
    { id: "card", kind: "card", title: "Картка", currencyCode: 980, balance: 0 },
  ]);
  await d.insert(transactions).values([
    { id: "salary", accountId: "card", time: day(1), description: "Зарплата", mcc: 4829, amount: 5_000_000, operationAmount: 5_000_000, operationCurrency: 980, autoType: "income" },
    { id: "food", accountId: "card", time: day(2), description: "Сільпо", mcc: 5411, amount: -80_000, operationAmount: -80_000, operationCurrency: 980, autoType: "expense" },
  ]);
  await recompute(d);
  return d;
}

/** 10 000 ₴ у банці, 3 000 в борг, 1 000 просто так, 2 000 повернено. */
async function scenario() {
  await move("w1", -300_000, 5, 700_000);
  await allocate(db, "w1", [{ kind: "debt", amount: 300_000, reason: "Ремонт" }], today);
  await move("w2", -100_000, 6, 600_000);
  await allocate(db, "w2", [{ kind: "spend", amount: 100_000 }], today);
  await move("d1", 200_000, 7, 800_000);
  const [debt] = await listDebts(db, today);
  await allocate(db, "d1", [{ kind: "repayment", amount: 200_000, debtId: debt!.id }], today);
  return debt!.id;
}
const snapshot = async () => {
  const s = await savingsState(db, today);
  const balance = s.balanceByAccount.get("jar")!;
  const owed = s.debts.reduce((x, d) => x + d.remaining, 0);
  return { balance, owed, should: balance + owed, pending: s.pending.length };
};

describe("контрольний сценарій", () => {
  it("у банці 8 000, борг 1 000, має бути 9 000; доходи й витрати не змінилися", async () => {
    const before = await monthTotals();
    await scenario();
    expect(await snapshot()).toEqual({ balance: 800_000, owed: 100_000, should: 900_000, pending: 0 });
    const after = await monthTotals();
    expect({ i: after.income, e: after.expense }).toEqual({ i: before.income, e: before.expense });
    expect(after.saved).toBe(0); // повернення боргу — не нове заощадження
  });
  it("зміна виду зняття перераховує підсумки", async () => {
    await scenario();
    await allocate(db, "w1", [{ kind: "spend", amount: 300_000 }], today);
    expect(await snapshot()).toMatchObject({ owed: 0, should: 800_000 });
    expect((await monthTotals()).saved).toBe(200_000); // боргу немає, тож це нове накопичення
  });
  it("зменшення боргу нижче поверненого не дає від'ємного залишку", async () => {
    const id = await scenario();
    await allocate(db, "w1", [{ kind: "debt", amount: 150_000, reason: "Ремонт" }, { kind: "spend", amount: 150_000 }], today);
    const [d] = await listDebts(db, today);
    expect(d).toMatchObject({ id, amount: 150_000, repaid: 150_000, remaining: 0, status: "repaid" });
    expect((await monthTotals()).saved).toBe(50_000);
    const parts = await db.select().from(savingsAllocations).where(eq(savingsAllocations.transactionId, "d1"));
    expect(parts.reduce((s, p) => s + p.amount, 0)).toBe(200_000);
  });
});

describe("розбір рухів", () => {
  it("зняття чекає на розбір завжди, поповнення — лише за активного боргу", async () => {
    await move("d0", 50_000, 3, 1_050_000);
    expect((await snapshot()).pending).toBe(0);
    await move("w1", -300_000, 5, 750_000);
    expect((await snapshot()).pending).toBe(1);
    await allocate(db, "w1", [{ kind: "debt", amount: 200_000, reason: "Ремонт" }, { kind: "spend", amount: 100_000 }], today);
    expect(await snapshot()).toMatchObject({ pending: 0, owed: 200_000 });
    await move("d1", 250_000, 8, 1_000_000);
    expect((await snapshot()).pending).toBe(1);
    const [debt] = await listDebts(db, today);
    await allocate(db, "d1", [{ kind: "repayment", amount: 200_000, debtId: debt!.id }, { kind: "saving", amount: 50_000 }], today);
    expect(await snapshot()).toMatchObject({ pending: 0, owed: 0 });
  });
  it("відхиляє неправильні суми й переплату боргу", async () => {
    const id = await scenario();
    await move("d2", 200_000, 9, 1_000_000);
    await expect(allocate(db, "d2", [{ kind: "repayment", amount: 200_000, debtId: id }], today)).rejects.toThrow("більше за залишок");
    await expect(allocate(db, "d2", [{ kind: "saving", amount: 1 }], today)).rejects.toThrow("дорівнювати");
    await expect(allocate(db, "d2", [{ kind: "spend", amount: 200_000 }], today)).rejects.toThrow("не підходить");
    await expect(allocate(db, "food", [{ kind: "spend", amount: 80_000 }], today)).rejects.toThrow("не знайдено");
  });
  it("заплановане зняття зв'язується з реальним без дубля", async () => {
    const [p] = await db.insert(plannedWithdrawals).values({ accountId: "jar", amount: 300_000, kind: "debt", reason: "Шини", plannedOn: "2026-06-05" }).returning();
    await move("w1", -300_000, 5, 700_000);
    await allocate(db, "w1", [{ kind: "debt", amount: 300_000, reason: "Шини" }], today, p!.id);
    expect(await listDebts(db, today)).toHaveLength(1);
    expect((await db.select().from(plannedWithdrawals))[0]).toMatchObject({ status: "linked", transactionId: "w1" });
  });
});

it("статуси боргу", () => {
  expect(debtStatus(100, 0, null, today)).toBe("active");
  expect(debtStatus(100, 40, today, today)).toBe("partial");
  expect(debtStatus(100, 40, "2026-06-19", today)).toBe("overdue");
  expect(debtStatus(100, 100, "2026-06-01", today)).toBe("repaid");
});
it("зайві повернення знімаються з найпізніших", () => {
  expect(trimRepayments(120, [{ id: 1, amount: 100 }, { id: 2, amount: 100 }])).toEqual([{ id: 2, keep: 20, toSaving: 80 }]);
});
