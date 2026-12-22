import { beforeEach, describe, expect, it } from "vitest";
import { eq } from "drizzle-orm";
import type { Db } from "@/db/client";
import { accounts, categories, nbuRates, transactions } from "@/db/schema";
import { byWeekday, ownFunds, ownFundsAt } from "@/domain/analytics";
import { csvText } from "@/lib/csv";
import { describeError } from "@/lib/safe-log";
import { getPeriod, zonedToUtc } from "@/lib/time";
import { addCash, editTransaction, resolveReview } from "@/server/edits";
import { overview } from "@/server/overview";
import { recompute } from "@/server/recompute";
import { countReview, listTransactions, parseFilters } from "@/server/transactions";
import { testDb } from "./helpers";

let db: Db;
const tx = (id: string, accountId: string, amount: number, at: Date, p: object = {}) => ({
  id, accountId, amount, time: at, description: "Сільпо", mcc: 5411, operationAmount: amount, operationCurrency: 980, autoType: "expense" as const, balanceAfter: null, ...p,
});
beforeEach(async () => {
  db = await testDb();
  await db.insert(accounts).values([
    { id: "a", kind: "card", title: "A", currencyCode: 980, balance: 2_500_000, creditLimit: 2_000_000 },
    { id: "u", kind: "card", title: "U", currencyCode: 840, balance: 10_000 },
  ]);
  await db.insert(nbuRates).values([{ currencyCode: 840, date: "2026-05-04", rate: "41.5" }, { currencyCode: 840, date: "2026-05-05", rate: "42" }, { currencyCode: 840, date: "2026-05-20", rate: "43" }]);
});

describe("валюти й баланс", () => {
  it("рахує гривню за курсом НБУ на дату операції та зберігає курс", async () => {
    await db.insert(transactions).values(tx("x", "u", -1000, zonedToUtc("2026-05-05", 23, 30)));
    await recompute(db);
    await db.update(nbuRates).set({ rate: "99" }).where(eq(nbuRates.date, "2026-05-05"));
    await recompute(db); // збережений курс не змінюється заднім числом
    const [t] = await db.select().from(transactions);
    expect(t).toMatchObject({ amountUah: -42_000, rate: "42.00000000", rateDate: "2026-05-05" });
  });
  it("без курсу не вигадує суму", async () => {
    await db.insert(transactions).values(tx("x", "u", -1000, zonedToUtc("2026-05-25", 12)));
    await recompute(db);
    expect((await db.select().from(transactions))[0]!.amountUah).toBeNull();
  });
  it("власні кошти = баланс − кредитний ліміт", async () => {
    expect(ownFunds({ balance: 1_500_000, creditLimit: 2_000_000 })).toBe(-500_000);
    const acc = { id: "a", kind: "card" as const, balance: 2_500_000, creditLimit: 2_000_000 };
    const h = [{ accountId: "a", time: new Date(1000), amount: -100, balanceAfter: 2_100_000 }];
    expect(ownFundsAt(acc, h, new Date(500), new Date(9999))).toBe(100_100);
    expect(ownFundsAt(acc, h, new Date(2000), new Date(9999))).toBe(100_000);
    const o = await overview(db, getPeriod("month", "2026-05-20"), zonedToUtc("2026-05-20", 12));
    expect(o.balanceNow).toBe(500_000 + 430_000);
  });
});

describe("огляд і список", () => {
  it("не враховані рахунки не входять у підсумки; drill-down збігається з графіком", async () => {
    await db.insert(transactions).values([
      tx("m", "a", -10_000, zonedToUtc("2026-05-04", 0, 10)), tx("r", "a", 3_000, zonedToUtc("2026-05-09", 10)), tx("hid", "u", -500, zonedToUtc("2026-05-05", 10)),
    ]);
    await db.update(accounts).set({ included: false }).where(eq(accounts.id, "u"));
    await recompute(db);
    const o = await overview(db, getPeriod("month", "2026-05-01"), zonedToUtc("2026-06-02"));
    expect(o.current).toMatchObject({ income: 0, expense: 7_000 });
    const list = await listTransactions(db, parseFilters({ from: "2026-05-01", to: "2026-05-31", type: "spending", counted: "1", category: String(o.categories[0]!.categoryId) }));
    expect(list).toMatchObject({ count: 2, expense: 7_000 });
    expect((await listTransactions(db, parseFilters({ weekday: "0" }))).rows.map((r) => r.id)).toEqual(["m"]);
  });
  it("не порівнює з періодом, для якого немає повної історії", async () => {
    await db.insert(transactions).values([tx("p", "a", -100, zonedToUtc("2026-04-20")), tx("m", "a", -100, zonedToUtc("2026-05-04"))]);
    await recompute(db);
    const at = (d: string) => overview(db, getPeriod("month", d), zonedToUtc("2026-07-02"));
    expect((await at("2026-05-01")).hasPrevious).toBe(false);
    expect((await at("2026-06-01")).hasPrevious).toBe(true);
  });
  it("середнє за днями тижня враховує кількість таких днів", () => {
    const f = { type: "expense" as const, description: "", categoryId: null, accountKind: "card" as const, repaidUah: 0 };
    const p = getPeriod("month", "2026-06-01"); // 5 понеділків
    expect(byWeekday([{ ...f, time: zonedToUtc("2026-06-01", 1), amountUah: -500 }], p)[0]).toBe(100);
  });
  it("некоректні фільтри ігноруються, спецсимволи пошуку буквальні", async () => {
    expect(parseFilters({ from: "2026-13-40", page: "-5", type: "x", min: "abc" })).toMatchObject({ page: 1, from: undefined, type: undefined });
    await db.insert(transactions).values(tx("x", "a", -100, zonedToUtc("2026-05-05"), { description: "Знижка 50% їжа" }));
    expect((await listTransactions(db, parseFilters({ q: "50%" }))).count).toBe(1);
    expect((await listTransactions(db, parseFilters({ q: "5_%" }))).count).toBe(0);
  });
});

describe("ручні зміни", () => {
  it("правило з діалогу діє на всі схожі операції", async () => {
    await db.insert(transactions).values([tx("x", "a", -100, zonedToUtc("2026-05-05")), tx("y", "a", -200, zonedToUtc("2026-05-06"))]);
    await recompute(db);
    const [cat] = await db.select().from(categories).where(eq(categories.slug, "home"));
    await editTransaction(db, { id: "x", type: null, categoryId: cat!.id, note: "", rulePattern: "сільпо" });
    expect((await db.select().from(transactions)).map((t) => t.autoCategoryId)).toEqual([cat!.id, cat!.id]);
    await expect(editTransaction(db, { id: "x", type: "income", categoryId: null, note: "" })).rejects.toThrow("знака");
  });
  it("відповідь на перевірку зберігається після перерахунку", async () => {
    const t0 = zonedToUtc("2026-05-05", 10);
    await db.insert(accounts).values({ id: "b", kind: "card", title: "B", currencyCode: 980 });
    await db.insert(transactions).values([tx("o", "a", -100, t0, { mcc: 4829 }), tx("i", "b", 100, new Date(+t0 + 1_200_000), { mcc: 4829 })]);
    await recompute(db);
    expect(await countReview(db)).toBe(2);
    await resolveReview(db, ["o", "i"], true);
    await recompute(db);
    expect(await countReview(db)).toBe(0);
    expect((await db.select().from(transactions)).every((t) => t.type === "internal_transfer")).toBe(true);
  });
  it("готівка змінює баланс готівкового рахунку", async () => {
    await addCash(db, { time: zonedToUtc("2026-05-05"), amount: 5000, description: "Борг", currency: 980, categoryId: null, note: "" });
    await addCash(db, { time: zonedToUtc("2026-05-06"), amount: -1200, description: "Ринок", currency: 980, categoryId: null, note: "" });
    expect((await db.select().from(accounts).where(eq(accounts.id, "cash-980")))[0]!.balance).toBe(3800);
  });
});

it("CSV не виконує формули; журнал не містить параметрів запиту", () => {
  expect(csvText('=HYPERLINK("x")')).toBe(`"'=HYPERLINK(""x"")"`);
  expect(describeError(new Error("Failed query: insert\nparams: Сільпо,-12345"))).not.toMatch(/Сільпо|12345/);
});
