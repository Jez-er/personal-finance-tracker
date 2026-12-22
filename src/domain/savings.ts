import type { LocalDate } from "@/lib/time";
import { daysBetween } from "@/lib/time";

export type AllocationKind = "spend" | "debt" | "repayment" | "saving";
export type DebtStatus = "active" | "partial" | "repaid" | "overdue";
export const DEBT_STATUS_LABELS: Record<DebtStatus, string> = {
  active: "Активний", partial: "Частково повернений", repaid: "Повернений", overdue: "Прострочений",
};
export const DUE_SOON_DAYS = 7;

export interface Part { kind: AllocationKind; amount: number; debtId?: number | null }

export class RuleError extends Error {}

export function debtStatus(amount: number, repaid: number, dueOn: LocalDate | null, today: LocalDate): DebtStatus {
  if (repaid >= amount) return "repaid";
  if (dueOn && dueOn < today) return "overdue";
  return repaid > 0 ? "partial" : "active";
}

export const isDueSoon = (dueOn: LocalDate | null, today: LocalDate) =>
  !!dueOn && dueOn >= today && daysBetween(today, dueOn) <= DUE_SOON_DAYS;

/** Перевіряє розподіл руху банки. remaining — залишки боргів без урахування цього руху. */
export function validateParts(txAmount: number, parts: Part[], remaining: Map<number, number>): void {
  if (!parts.length) throw new RuleError("Вкажіть хоча б одну частину");
  const allowed: AllocationKind[] = txAmount < 0 ? ["spend", "debt"] : ["repayment", "saving"];
  let sum = 0;
  const perDebt = new Map<number, number>();
  for (const p of parts) {
    if (!allowed.includes(p.kind)) throw new RuleError("Такий вид не підходить для цієї операції");
    if (!Number.isSafeInteger(p.amount) || p.amount <= 0) throw new RuleError("Сума частини має бути більшою за нуль");
    sum += p.amount;
    if (p.kind === "repayment") {
      if (!p.debtId) throw new RuleError("Оберіть борг, який повертаєте");
      perDebt.set(p.debtId, (perDebt.get(p.debtId) ?? 0) + p.amount);
    }
  }
  if (sum !== Math.abs(txAmount)) throw new RuleError("Сума частин має дорівнювати сумі операції");
  if (parts.filter((p) => p.kind === "debt").length > 1) throw new RuleError("Одне зняття створює не більше одного боргу");
  for (const [id, amount] of perDebt) {
    const left = remaining.get(id);
    if (left === undefined) throw new RuleError("Борг не знайдено");
    if (amount > left) throw new RuleError("Повернення більше за залишок боргу");
  }
}

/**
 * Борг зменшили або скасували: зайві повернення стають новим накопиченням,
 * починаючи з найпізніших. Залишок боргу не може стати від'ємним.
 */
export function trimRepayments<T extends { id: number; amount: number }>(debtAmount: number, repayments: T[]): { id: number; keep: number; toSaving: number }[] {
  let left = debtAmount;
  const out: { id: number; keep: number; toSaving: number }[] = [];
  for (const r of repayments) {
    const keep = Math.min(r.amount, Math.max(0, left));
    left -= keep;
    if (keep < r.amount) out.push({ id: r.id, keep, toSaving: r.amount - keep });
  }
  return out;
}
