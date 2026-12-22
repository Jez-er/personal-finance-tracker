import { addDays, addMonths, daysBetween, type LocalDate } from "@/lib/time";

export type SubPeriod = "week" | "month" | "year";
export const PERIOD_LABELS: Record<SubPeriod, string> = { week: "Щотижня", month: "Щомісяця", year: "Щороку" };

/** Списання: сума у валюті операції та у валюті рахунку, обидві додатні. */
export interface Charge {
  date: LocalDate;
  name: string;
  merchantKey: string;
  amount: number;
  currency: number;
  accountAmount: number;
  accountCurrency: number;
  accountId: string;
  categoryId: number | null;
}
export interface KnownSub { merchantKey: string | null; currencyCode: number; amount: number; period: SubPeriod }
export interface Suggestion {
  name: string; merchantKey: string; amount: number; currencyCode: number; period: SubPeriod;
  lastChargeOn: LocalDate; nextChargeOn: LocalDate; accountId: string; categoryId: number | null;
  previousAmount: number | null; priceChangedOn: LocalDate | null;
}

const SPEC: Record<SubPeriod, { min: number; max: number; count: number; early: number; grace: number }> = {
  week: { min: 6, max: 8, count: 4, early: 2, grace: 2 },
  month: { min: 26, max: 35, count: 3, early: 6, grace: 4 },
  year: { min: 350, max: 380, count: 2, early: 20, grace: 10 },
};
const DRIFT = 0.15; // коливання курсу
const JUMP = 0.6; // подорожчання в межах однієї серії
export const PRICE_UP = 0.05;

const ratioDiff = (a: number, b: number) => Math.abs(a - b) / Math.max(a, b);

export function nextCharge(last: LocalDate, period: SubPeriod, anchorDay?: number): LocalDate {
  if (period === "week") return addDays(last, 7);
  return addMonths(last, period === "month" ? 1 : 12, anchorDay);
}

function seriesPeriod(s: Charge[]): SubPeriod | null {
  const gaps = s.slice(1).map((c, i) => daysBetween(s[i]!.date, c.date));
  for (const p of ["week", "month", "year"] as const) {
    const { min, max, count } = SPEC[p];
    if (s.length >= count && gaps.every((g) => g >= min && g <= max)) return p;
  }
  return null;
}

/** Групує списання за близькою сумою, порівнюючи з останнім елементом групи. */
function clusterByAmount(s: Charge[]): Charge[][] {
  const groups: Charge[][] = [];
  for (const c of s) {
    const g = groups.find((x) => ratioDiff(x.at(-1)!.amount, c.amount) <= DRIFT);
    if (g) g.push(c); else groups.push([c]);
  }
  return groups;
}

const sameSub = (k: KnownSub, s: { merchantKey: string; currencyCode: number; amount: number; period: SubPeriod }) =>
  k.merchantKey === s.merchantKey && k.period === s.period && k.currencyCode === s.currencyCode && ratioDiff(k.amount, s.amount) <= JUMP;

/** known містить і відхилені: їх більше не пропонуємо. */
export function detectSubscriptions(charges: Charge[], known: KnownSub[], today: LocalDate): Suggestion[] {
  const groups = new Map<string, Charge[]>();
  for (const c of charges) {
    const key = `${c.merchantKey}|${c.currency}`;
    groups.set(key, [...(groups.get(key) ?? []), c]);
  }
  const out: Suggestion[] = [];
  for (const g of groups.values()) {
    const sorted = [...g].sort((a, b) => a.date.localeCompare(b.date));
    // Одна серія витримує рідкі подорожчання; часті стрибки суми — це комуналка, а не підписка.
    const steps = sorted.slice(1).map((c, i) => ratioDiff(sorted[i]!.amount, c.amount));
    const jumps = steps.filter((d) => d > DRIFT).length;
    const smooth = steps.every((d) => d <= JUMP) && jumps <= (sorted.length >= 12 ? 2 : 1);
    const whole = smooth && seriesPeriod(sorted) !== null;
    const series = whole ? [sorted] : clusterByAmount(sorted);
    for (const s of series) {
      const period = seriesPeriod(s);
      if (!period) continue;
      // Дві схожі покупки з різницею в рік серед багатьох інших — збіг, якщо сума не однакова.
      if (period === "year" && s.length < sorted.length && s.some((c) => c.amount !== s[0]!.amount)) continue;
      const last = s.at(-1)!;
      const anchor = Math.max(...s.slice(-3).map((c) => Number(c.date.slice(8))));
      const next = nextCharge(last.date, period, period === "month" ? anchor : undefined);
      // Давно припинена серія — не підписка.
      if (addDays(next, SPEC[period].max) < today) continue;
      let previousAmount: number | null = null, priceChangedOn: LocalDate | null = null;
      for (let i = 1; i < s.length; i++) {
        if (s[i]!.amount > s[i - 1]!.amount * (1 + PRICE_UP)) { previousAmount = s[i - 1]!.amount; priceChangedOn = s[i]!.date; }
      }
      const sug: Suggestion = {
        name: last.name, merchantKey: last.merchantKey, amount: last.amount, currencyCode: last.currency, period,
        lastChargeOn: last.date, nextChargeOn: next, accountId: last.accountId, categoryId: last.categoryId, previousAmount, priceChangedOn,
      };
      if (!known.some((k) => sameSub(k, sug))) out.push(sug);
    }
  }
  return out;
}

export interface TrackedSub extends KnownSub {
  nextChargeOn: LocalDate | null; lastChargeOn: LocalDate | null; previousAmount: number | null; priceChangedOn: LocalDate | null;
}

/** Підтягує нові списання до підтвердженої підписки: дата, сума, подорожчання. */
export function trackSubscription<T extends TrackedSub>(sub: T, charges: Charge[]): T {
  if (!sub.merchantKey) return sub;
  const out = { ...sub };
  const mine = charges.filter((c) => c.merchantKey === sub.merchantKey).sort((a, b) => a.date.localeCompare(b.date));
  for (const c of mine) {
    const amount = c.currency === sub.currencyCode ? c.amount : c.accountCurrency === sub.currencyCode ? c.accountAmount : null;
    if (amount === null || amount <= 0 || amount > out.amount * 2 || amount < out.amount / 2) continue;
    if (out.lastChargeOn && c.date <= out.lastChargeOn) continue;
    if (out.nextChargeOn && c.date < addDays(out.nextChargeOn, -SPEC[sub.period].early)) continue;
    if (amount > out.amount * (1 + PRICE_UP)) { out.previousAmount = out.amount; out.priceChangedOn = c.date; }
    out.amount = amount;
    // День списання беремо з очікуваного, щоб 31-ше не «сповзало» після лютого.
    const anchor = out.nextChargeOn && Math.abs(daysBetween(out.nextChargeOn, c.date)) <= 3 ? Number(out.nextChargeOn.slice(8)) : undefined;
    out.lastChargeOn = c.date;
    out.nextChargeOn = nextCharge(c.date, sub.period, sub.period === "month" ? Math.max(anchor ?? 0, Number(c.date.slice(8))) : undefined);
  }
  return out;
}

export const isMissed = (s: { status: string; nextChargeOn: LocalDate | null; period: SubPeriod }, today: LocalDate) =>
  s.status === "active" && !!s.nextChargeOn && addDays(s.nextChargeOn, SPEC[s.period].grace) < today;

/** Подорожчання показуємо протягом 90 днів. */
export const isPricier = (s: { previousAmount: number | null; priceChangedOn: LocalDate | null; amount: number }, today: LocalDate) =>
  s.previousAmount !== null && s.amount > s.previousAmount && !!s.priceChangedOn && daysBetween(s.priceChangedOn, today) <= 90;

/** Річна сума; місячна = річна / 12. */
export const yearlyAmount = (amount: number, period: SubPeriod) => amount * (period === "week" ? 52 : period === "month" ? 12 : 1);
