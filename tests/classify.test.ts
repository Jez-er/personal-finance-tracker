import { describe, expect, it } from "vitest";
import { classifyAll, type ClassifyTx } from "@/domain/classify";
import { totals, type FactTx } from "@/domain/analytics";
import type { DomainAccount, TxType } from "@/domain/types";

const acc = (id: string, p: Partial<DomainAccount> = {}): DomainAccount => ({ id, kind: "card", currencyCode: 980, iban: `UA-${id}`, isSavings: false, ...p });
const accounts = [acc("a"), acc("b"), acc("usd", { currencyCode: 840 }), acc("jar", { kind: "jar", isSavings: true, iban: null }), acc("box", { kind: "jar", iban: null }), acc("cash", { kind: "cash", iban: null })];
const cats = [{ id: 1, slug: "groceries", kind: "expense" as const }, { id: 2, slug: "restaurants", kind: "expense" as const }, { id: 3, slug: "other", kind: "expense" as const }, { id: 4, slug: "incoming", kind: "income" as const }, { id: 5, slug: "transfers", kind: "expense" as const }];
const T0 = Date.UTC(2026, 4, 5, 10);
const tx = (id: string, accountId: string, amount: number, sec = 0, p: Partial<ClassifyTx> = {}): ClassifyTx => ({
  id, accountId, amount, time: new Date(T0 + sec * 1000), operationAmount: amount, operationCurrency: 980, mcc: 4829,
  description: "Переказ", counterIban: null, manualType: null, ...p,
});
const run = (txs: ClassifyTx[], rules: { pattern: string; categoryId: number }[] = []) => classifyAll(txs, accounts, rules, cats);
const type = (r: ReturnType<typeof run>, id: string) => r.get(id)!.autoType;

describe("внутрішні перекази", () => {
  it("протилежна сума й близький час — переказ між своїми", () => {
    const r = run([tx("o", "a", -50000), tx("i", "b", 50000, 1)]);
    expect([type(r, "o"), type(r, "i")]).toEqual(["internal_transfer", "internal_transfer"]);
    expect(r.get("o")!.pairId).toBe("i");
    expect(r.get("o")!.reviewReason).toBeNull();
    expect(r.get("o")!.autoCategoryId).toBeNull();
  });
  it("обмін валюти між своїми рахунками", () => {
    const r = run([tx("o", "usd", -10000, 0, { operationAmount: -410000 }), tx("i", "a", 410000, 2)]);
    expect(type(r, "o")).toBe("internal_transfer");
    expect(type(r, "i")).toBe("internal_transfer");
  });
  it("далі в часі — лише пропозиція на перевірку", () => {
    const r = run([tx("o", "a", -50000), tx("i", "b", 50000, 20 * 60)]);
    expect([type(r, "o"), type(r, "i")]).toEqual(["expense", "income"]);
    expect(r.get("o")).toMatchObject({ reviewReason: "weak", reviewCandidateId: "i" });
  });
  it("IBAN власного рахунку підтверджує пару навіть через кілька годин", () => {
    const r = run([tx("o", "a", -50000, 0, { counterIban: "UA-b" }), tx("i", "b", 50000, 3 * 3600)]);
    expect(type(r, "i")).toBe("internal_transfer");
  });
  it("дві однакові витрати й одне надходження: зайва йде на перевірку", () => {
    const r = run([tx("o1", "a", -50000), tx("o2", "a", -50000, 30), tx("i", "b", 50000, 1)]);
    expect(type(r, "o1")).toBe("internal_transfer");
    expect(r.get("o2")).toMatchObject({ autoType: "expense", reviewReason: "ambiguous" });
  });
  it("купівля й повернення на різних картках — не переказ", () => {
    const r = run([tx("o", "a", -50000, 0, { mcc: 5411 }), tx("i", "b", 50000, 30, { mcc: 5411 })]);
    expect([type(r, "o"), type(r, "i")]).toEqual(["expense", "refund"]);
    expect(r.get("o")!.reviewReason).toBeNull();
  });
  it("вручну позначена витрата не стає частиною переказу", () => {
    const r = run([tx("o", "a", -50000, 0, { manualType: "expense" }), tx("i", "b", 50000, 1)]);
    expect(type(r, "i")).toBe("income");
    expect(r.get("o")!.autoCategoryId).toBe(5);
  });
});

describe("банки", () => {
  it("рух банки-накопичення має тип накопичень з обох боків", () => {
    const r = run([tx("c", "a", -50000), tx("j", "jar", 50000, 1), tx("j2", "jar", -20000, 900), tx("c2", "a", 20000, 901)]);
    expect([type(r, "c"), type(r, "j"), type(r, "j2"), type(r, "c2")]).toEqual(["savings_in", "savings_in", "savings_out", "savings_out"]);
  });
  it("звичайна банка — переказ між своїми, навіть без пари", () => {
    expect(type(run([tx("j", "box", -20000)]), "j")).toBe("internal_transfer");
  });
  it("рух на картці, схожий на банку, без пари просить перевірки; банкомат — ні", () => {
    const r = run([tx("c", "a", -100, 0, { description: "На банку «Мрія»" }), tx("atm", "a", -200, 0, { description: "Банкомат", mcc: 6011 })]);
    expect(r.get("c")!.reviewReason).toBe("jar_unpaired");
    expect(r.get("atm")!.reviewReason).toBeNull();
  });
});

describe("повернення й категорії", () => {
  it("надходження від продавця — повернення, переказ від людини — дохід", () => {
    const r = run([tx("r", "a", 1000, 0, { mcc: 5411 }), tx("i", "a", 1000), tx("c", "a", 700, 0, { description: "Скасування. Переказ" })]);
    expect([type(r, "r"), type(r, "i"), type(r, "c")]).toEqual(["refund", "income", "refund"]);
    expect(r.get("r")!.autoCategoryId).toBe(1);
  });
  it("повернення зменшує витрати, а не збільшує доходи", () => {
    const f = (t: TxType, amountUah: number): FactTx => ({ time: new Date(T0), type: t, amountUah, description: "", categoryId: 1, accountKind: "card", repaidUah: 0 });
    const range = { start: new Date(T0 - 1), end: new Date(T0 + 1) };
    expect(totals([f("income", 100000), f("expense", -30000), f("refund", 12000)], range)).toMatchObject({ income: 100000, expense: 18000, net: 82000 });
  });
  it("правило користувача сильніше за MCC, але лише свого виду", () => {
    const list = [tx("g", "a", -1000, 0, { mcc: 5411, description: "СІЛЬПО кафе" }), tx("i", "a", 1000, 0, { description: "сільпо" })];
    const r = run(list, [{ pattern: "сільпо", categoryId: 2 }]);
    expect(r.get("g")!.autoCategoryId).toBe(2);
    expect(r.get("i")!.autoCategoryId).toBe(4);
  });
  it("готівка: плюс — дохід, мінус — витрата", () => {
    const r = run([tx("x", "cash", 100, 0, { mcc: 0 }), tx("y", "cash", -100, 0, { mcc: 0 })]);
    expect([type(r, "x"), type(r, "y")]).toEqual(["income", "expense"]);
  });
});
