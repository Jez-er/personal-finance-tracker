import { describe, expect, it } from "vitest";
import { detectSubscriptions, isMissed, isPricier, trackSubscription, yearlyAmount, type Charge } from "@/domain/subscriptions";
import { merchantKey } from "@/domain/merchant";

const c = (date: string, amount: number, name = "Netflix", currency = 980): Charge => ({
  date, amount, name, merchantKey: merchantKey(name), currency, accountAmount: amount, accountCurrency: 980, accountId: "a", categoryId: null,
});
const today = "2026-05-20";
const find = (ch: Charge[], known: Parameters<typeof detectSubscriptions>[1] = []) => detectSubscriptions(ch, known, today);

describe("пошук підписок", () => {
  it("щомісячна з коливанням курсу", () => {
    const [s, ...rest] = find([c("2026-02-08", 38000), c("2026-03-08", 38900), c("2026-04-09", 37600), c("2026-05-08", 39100)]);
    expect(rest).toHaveLength(0);
    expect(s).toMatchObject({ period: "month", amount: 39100, lastChargeOn: "2026-05-08", nextChargeOn: "2026-06-09", previousAmount: null });
  });
  it("щотижнева та річна", () => {
    expect(find(["2026-04-28", "2026-05-05", "2026-05-12", "2026-05-19"].map((d) => c(d, 5000)))[0]!.period).toBe("week");
    expect(find([c("2025-05-01", 48000), c("2026-05-02", 48000)])[0]).toMatchObject({ period: "year", nextChargeOn: "2027-05-02" });
  });
  it("нестабільний інтервал або різні суми — не підписка", () => {
    expect(find(["2026-02-01", "2026-02-11", "2026-04-02", "2026-04-20", "2026-05-15"].map((d) => c(d, 5000)))).toEqual([]);
    expect(find([c("2026-03-08", 1000), c("2026-04-08", 9000), c("2026-05-08", 30000)])).toEqual([]);
    expect(find([c("2026-04-08", 1000), c("2026-05-08", 1000)])).toEqual([]);
  });
  it("комуналка з різними сумами та випадковий збіг через рік — не підписки", () => {
    expect(find([145000, 210000, 160000, 230000, 150000].map((a, i) => c(`2026-0${i + 1}-15`, a, "Комунальні")))).toEqual([]);
    expect(find([c("2025-05-01", 11800, "Uklon"), c("2025-08-03", 25000, "Uklon"), c("2025-08-04", 30000, "Uklon"), c("2026-05-02", 11900, "Uklon")])).toEqual([]);
  });
  it("дві підписки одного продавця розділяє за сумою", () => {
    const days = ["2026-03", "2026-04", "2026-05"];
    const r = find(days.flatMap((m) => [c(`${m}-03`, 4900, "Apple"), c(`${m}-15`, 32900, "Apple")]));
    expect(r.map((x) => x.amount).sort()).toEqual([32900, 4900].sort());
  });
  it("подорожчання лишається однією підпискою", () => {
    const [s] = find([c("2026-02-10", 110000), c("2026-03-10", 110000), c("2026-04-10", 135000), c("2026-05-10", 135000)]);
    expect(s).toMatchObject({ amount: 135000, previousAmount: 110000, priceChangedOn: "2026-04-10" });
    expect(isPricier(s!, today)).toBe(true);
  });
  it("відхилене не пропонує знову навіть після невеликої зміни ціни", () => {
    const ch = [c("2026-03-08", 38000), c("2026-04-08", 38000), c("2026-05-08", 41000)];
    expect(find(ch, [{ merchantKey: "netflix", currencyCode: 980, amount: 38000, period: "month" }])).toEqual([]);
  });
  it("давно припинене не пропонує", () => {
    expect(find([c("2025-11-08", 1000), c("2025-12-08", 1000), c("2026-01-08", 1000)])).toEqual([]);
  });
});

describe("стеження", () => {
  const sub = { merchantKey: "netflix", currencyCode: 980, amount: 1000, period: "month" as const, nextChargeOn: "2026-05-08", lastChargeOn: "2026-04-08", previousAmount: null, priceChangedOn: null };
  it("нове списання зсуває дату й помічає подорожчання; повтор нічого не змінює", () => {
    const next = trackSubscription(sub, [c("2026-04-08", 1000), c("2026-05-09", 1200)]);
    expect(next).toMatchObject({ amount: 1200, previousAmount: 1000, priceChangedOn: "2026-05-09", lastChargeOn: "2026-05-09", nextChargeOn: "2026-06-09" });
    expect(trackSubscription(next, [c("2026-05-09", 1200)])).toEqual(next);
  });
  it("списання 31-го не сповзає після лютого", () => {
    const s = trackSubscription({ ...sub, nextChargeOn: "2026-01-31", lastChargeOn: "2025-12-31" }, [c("2026-01-31", 1000)]);
    expect(s.nextChargeOn).toBe("2026-02-28");
  });
  it("пропущене списання", () => {
    expect(isMissed({ status: "active", nextChargeOn: "2026-05-10", period: "month" }, today)).toBe(true);
    expect(isMissed({ status: "active", nextChargeOn: "2026-05-18", period: "month" }, today)).toBe(false);
    expect(isMissed({ status: "paused", nextChargeOn: "2026-05-01", period: "month" }, today)).toBe(false);
  });
  it("річна в місячній сумі ділиться на 12", () => {
    expect(Math.round(yearlyAmount(120000, "year") / 12)).toBe(10000);
  });
});
