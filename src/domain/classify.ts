import { categorySlugByMcc, incomeSlug, isMerchantMcc } from "./categories";
import { matchTransfers, type MatchTx, type ReviewReason } from "./transfers";
import type { DomainAccount, TxType } from "./types";

export interface ClassifyTx extends MatchTx { manualType: TxType | null }
export interface RuleInput { pattern: string; categoryId: number }
export interface CategoryInput { id: number; slug: string | null; kind: "expense" | "income" }
export interface Classification {
  autoType: TxType;
  autoCategoryId: number | null;
  pairId: string | null;
  reviewReason: ReviewReason | null;
  reviewCandidateId: string | null;
}

const REFUND_TEXT = /^(скасування|повернення)(?!\p{L})|refund/iu;

export function baseType(tx: Pick<ClassifyTx, "amount" | "mcc" | "description">, account: DomainAccount): TxType {
  if (account.kind === "jar") {
    if (!account.isSavings) return "internal_transfer";
    return tx.amount > 0 ? "savings_in" : "savings_out";
  }
  if (tx.amount <= 0) return "expense";
  return account.kind === "card" && (isMerchantMcc(tx.mcc) || REFUND_TEXT.test(tx.description)) ? "refund" : "income";
}

function pairType(out: DomainAccount, inn: DomainAccount): TxType {
  if (out.isSavings === inn.isSavings) return "internal_transfer";
  return inn.isSavings ? "savings_in" : "savings_out";
}

/** Знак суми, з яким тип має сенс; рух накопичень видно з обох боків. */
export function typeFitsAmount(type: TxType, amount: number): boolean {
  if (type === "income" || type === "refund") return amount > 0;
  if (type === "expense") return amount <= 0;
  return true;
}

export const categoryKindForType = (t: TxType): "expense" | "income" | null =>
  t === "income" ? "income" : t === "expense" || t === "refund" ? "expense" : null;

/** Повна класифікація набору транзакцій. Чиста функція: ручні значення лише враховує, не змінює. */
export function classifyAll(
  txs: ClassifyTx[],
  accountList: DomainAccount[],
  rules: RuleInput[],
  categories: CategoryInput[],
): Map<string, Classification> {
  const accounts = new Map(accountList.map((a) => [a.id, a]));
  const bySlug = new Map(categories.filter((c) => c.slug).map((c) => [c.slug!, c.id]));
  const kinds = new Map(categories.map((c) => [c.id, c.kind]));
  const lowered = rules.map((r) => ({ ...r, pattern: r.pattern.toLocaleLowerCase("uk") }));

  // Вручну позначені доходи, витрати й повернення не можуть стати частиною переказу.
  const own = new Set<TxType>(["internal_transfer", "savings_in", "savings_out"]);
  const matchable = txs.filter((t) => accounts.get(t.accountId)!.kind !== "cash" && (!t.manualType || own.has(t.manualType)));
  const { pairs, doubts } = matchTransfers(matchable, accounts);
  const byId = new Map(txs.map((t) => [t.id, t]));
  const pairOf = new Map<string, { id: string; type: TxType }>();
  for (const [o, i] of pairs) {
    const type = pairType(accounts.get(byId.get(o)!.accountId)!, accounts.get(byId.get(i)!.accountId)!);
    pairOf.set(o, { id: i, type });
    pairOf.set(i, { id: o, type });
  }
  const doubtOf = new Map(doubts.map((d) => [d.id, d]));

  const out = new Map<string, Classification>();
  for (const tx of txs) {
    const pair = pairOf.get(tx.id);
    const doubt = tx.manualType ? undefined : doubtOf.get(tx.id);
    const autoType = pair?.type ?? baseType(tx, accounts.get(tx.accountId)!);
    const kind = categoryKindForType(tx.manualType ?? autoType);
    let autoCategoryId: number | null = null;
    if (kind) {
      const text = tx.description.toLocaleLowerCase("uk");
      const rule = lowered.find((r) => text.includes(r.pattern) && kinds.get(r.categoryId) === kind);
      const slug = kind === "income" ? incomeSlug(tx.mcc, tx.description) : categorySlugByMcc(tx.mcc);
      autoCategoryId = rule?.categoryId ?? bySlug.get(slug) ?? null;
    }
    out.set(tx.id, {
      autoType, autoCategoryId,
      pairId: pair?.id ?? null,
      reviewReason: doubt?.reason ?? null,
      reviewCandidateId: doubt?.candidateId ?? null,
    });
  }
  return out;
}
