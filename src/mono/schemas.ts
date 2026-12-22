import { z } from "zod";

const int = z.number().int();
const text = z.string().nullish().transform((v) => v || null);

export const accountSchema = z.object({
  id: z.string().min(1),
  balance: int,
  creditLimit: int.default(0),
  type: z.string().default("card"),
  currencyCode: int,
  maskedPan: z.array(z.string()).nullish().transform((v) => v ?? []),
  iban: text,
});
export const jarSchema = z.object({
  id: z.string().min(1),
  title: z.string().default("Банка"),
  currencyCode: int,
  balance: int,
  goal: int.nullish().transform((v) => v || null),
});
export const clientInfoSchema = z.object({
  accounts: z.array(accountSchema).default([]),
  jars: z.array(jarSchema).nullish().transform((v) => v ?? []),
});
export const statementItemSchema = z.object({
  id: z.string().min(1),
  time: int,
  description: z.string().default(""),
  mcc: int.default(0),
  originalMcc: int.nullish().transform((v) => v ?? null),
  hold: z.boolean().default(false),
  amount: int,
  operationAmount: int,
  currencyCode: int,
  commissionRate: int.default(0),
  cashbackAmount: int.default(0),
  balance: int,
  comment: text,
  counterName: text,
  counterIban: text,
});
export const statementSchema = z.array(statementItemSchema);

export type ClientInfo = z.output<typeof clientInfoSchema>;
export type StatementItem = z.output<typeof statementItemSchema>;
