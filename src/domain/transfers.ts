import type { DomainAccount } from "./types";
import { isMerchantMcc } from "./categories";

export interface MatchTx {
  id: string;
  accountId: string;
  time: Date;
  amount: number;
  operationAmount: number;
  operationCurrency: number;
  mcc: number;
  description: string;
  counterIban: string | null;
}
export type ReviewReason = "ambiguous" | "weak" | "jar_unpaired";
export interface Doubt { id: string; candidateId: string | null; reason: ReviewReason }
export interface MatchResult { pairs: [outId: string, inId: string][]; doubts: Doubt[] }

const MIN = 60_000;
const STRONG_WINDOW = 2 * MIN;
const WEAK_WINDOW = 60 * MIN;
const IBAN_WINDOW = 24 * 60 * MIN;

// «банку», «банки», але не «банкомат» і не «монобанк».
const JAR_TEXT = /(?<!\p{L})банк[уи](?!\p{L})/iu;
const CARD_TEXT = /(?<!\p{L})(переказ|(з|із|на)\s+(своєї|свою|власн\p{L}+|біл\p{L}+|чорн\p{L}+|платинов\p{L}+|гривнев\p{L}+|доларов\p{L}+|євров\p{L}+)\s*(картк\p{L}+|рахун\p{L}+)?)(?!\p{L})/iu;

/** Чи збігаються гроші двох сторін: сума рахунків однієї валюти або сума операції для обміну. */
function sameMoney(a: MatchTx, b: MatchTx, ca: number, cb: number): boolean {
  if (ca === cb) return a.amount === -b.amount;
  return (
    (a.operationCurrency === cb && Math.abs(a.operationAmount) === b.amount) ||
    (b.operationCurrency === ca && Math.abs(b.operationAmount) === -a.amount) ||
    (a.operationCurrency === b.operationCurrency && Math.abs(a.operationAmount) === Math.abs(b.operationAmount))
  );
}

/**
 * Шукає перекази між власними рахунками: протилежна сума, різні рахунки, близький час.
 * Надійні пари з'єднує, сумнівні лише пропонує на перевірку.
 */
export function matchTransfers(txs: MatchTx[], accounts: Map<string, DomainAccount>): MatchResult {
  const acc = (t: MatchTx) => accounts.get(t.accountId)!;
  const transferish = (t: MatchTx) =>
    acc(t).kind === "jar" || t.mcc === 4829 || (!isMerchantMcc(t.mcc) && CARD_TEXT.test(t.description));
  const ibanLinked = (a: MatchTx, b: MatchTx) =>
    (!!a.counterIban && a.counterIban === acc(b).iban) || (!!b.counterIban && b.counterIban === acc(a).iban);

  const outs = txs.filter((t) => t.amount < 0);
  const ins = txs.filter((t) => t.amount > 0).sort((a, b) => a.time.getTime() - b.time.getTime());
  const lowerBound = (time: number) => {
    let lo = 0, hi = ins.length;
    while (lo < hi) { const mid = (lo + hi) >> 1; if (ins[mid]!.time.getTime() < time) lo = mid + 1; else hi = mid; }
    return lo;
  };

  const edges: { out: MatchTx; in: MatchTx; dt: number; strong: boolean }[] = [];
  for (const o of outs) {
    const t0 = o.time.getTime();
    for (let i = lowerBound(t0 - IBAN_WINDOW); i < ins.length; i++) {
      const n = ins[i]!;
      const dt = Math.abs(n.time.getTime() - t0);
      if (n.time.getTime() > t0 + IBAN_WINDOW) break;
      if (n.accountId === o.accountId) continue;
      if (!sameMoney(o, n, acc(o).currencyCode, acc(n).currencyCode)) continue;
      const iban = ibanLinked(o, n);
      const both = transferish(o) && transferish(n);
      const strong = iban || (both && dt <= STRONG_WINDOW);
      const weak = dt <= WEAK_WINDOW && (transferish(o) || transferish(n));
      if (strong || weak) edges.push({ out: o, in: n, dt, strong });
    }
  }
  edges.sort((a, b) => Number(b.strong) - Number(a.strong) || a.dt - b.dt || a.out.id.localeCompare(b.out.id) || a.in.id.localeCompare(b.in.id));

  const used = new Set<string>();
  const pairs: [string, string][] = [];
  const doubts = new Map<string, Doubt>();
  for (const e of edges) {
    if (!e.strong || used.has(e.out.id) || used.has(e.in.id)) continue;
    used.add(e.out.id).add(e.in.id);
    pairs.push([e.out.id, e.in.id]);
  }
  for (const e of edges) {
    const freeOut = !used.has(e.out.id), freeIn = !used.has(e.in.id);
    if (freeOut && freeIn) {
      if (doubts.has(e.out.id) || doubts.has(e.in.id)) continue;
      doubts.set(e.out.id, { id: e.out.id, candidateId: e.in.id, reason: "weak" });
      doubts.set(e.in.id, { id: e.in.id, candidateId: e.out.id, reason: "weak" });
    } else if (e.strong && freeOut !== freeIn) {
      // Схожа операція вже має пару: зайву показуємо користувачу.
      const id = freeOut ? e.out.id : e.in.id;
      if (!doubts.has(id)) doubts.set(id, { id, candidateId: null, reason: "ambiguous" });
    }
  }
  for (const t of txs) {
    if (used.has(t.id) || doubts.has(t.id) || acc(t).kind !== "card") continue;
    if (!isMerchantMcc(t.mcc) && JAR_TEXT.test(t.description)) {
      doubts.set(t.id, { id: t.id, candidateId: null, reason: "jar_unpaired" });
    }
  }
  return { pairs, doubts: [...doubts.values()] };
}
