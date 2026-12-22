export const TX_TYPES = ["income", "expense", "refund", "internal_transfer", "savings_in", "savings_out"] as const;
export type TxType = (typeof TX_TYPES)[number];

export const TX_TYPE_LABELS: Record<TxType, string> = {
  income: "Дохід",
  expense: "Витрата",
  refund: "Повернення",
  internal_transfer: "Між своїми",
  savings_in: "У накопичення",
  savings_out: "З накопичень",
};

export type AccountKind = "card" | "jar" | "cash";
export interface DomainAccount { id: string; kind: AccountKind; currencyCode: number; iban: string | null; isSavings: boolean }
