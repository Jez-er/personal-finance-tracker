import { and, asc, desc, eq, exists, gte, inArray, isNotNull, isNull, lt, lte, or, sql, type SQL } from "drizzle-orm";
import { z } from "zod";
import type { Db } from "@/db/client";
import { accounts, categories, savingsAllocations, transactions } from "@/db/schema";
import { TX_TYPES } from "@/domain/types";
import { parseMoney } from "@/lib/money";
import { addDays, isLocalDate, TZ, zonedToUtc } from "@/lib/time";

export type RawParams = Record<string, string | string[] | undefined>;
const date = z.string().refine(isLocalDate).optional().catch(undefined);
const amount = z.string().transform((v) => parseMoney(v)).refine((v): v is number => v !== null && v >= 0).optional().catch(undefined);

/** Фільтри з URL. Некоректні значення просто ігноруються. */
const filterSchema = z.object({
  q: z.string().trim().max(200).optional().transform((v) => v || undefined).catch(undefined),
  from: date,
  to: date,
  hour: z.coerce.number().int().positive().max(5e9).optional().catch(undefined),
  weekday: z.coerce.number().int().min(0).max(6).optional().catch(undefined),
  account: z.string().max(200).optional().transform((v) => v || undefined).catch(undefined),
  category: z.union([z.literal("none"), z.coerce.number().int().positive()]).optional().catch(undefined),
  type: z.union([z.enum(TX_TYPES), z.literal("spending")]).optional().catch(undefined),
  min: amount,
  max: amount,
  counted: z.literal("1").optional().catch(undefined),
  page: z.coerce.number().int().min(1).max(100_000).default(1).catch(1),
});
export type TxFilters = z.output<typeof filterSchema>;
export const parseFilters = (raw: RawParams): TxFilters =>
  filterSchema.parse(Object.fromEntries(Object.entries(raw).map(([k, v]) => [k, (Array.isArray(v) ? v[0] : v) || undefined])));

const categoryId = sql<number | null>`coalesce(${transactions.manualCategoryId}, ${transactions.autoCategoryId})`;

function conditions(f: TxFilters): SQL[] {
  const c: (SQL | undefined)[] = [isNull(transactions.voidedAt)];
  if (f.q) {
    const like = `%${f.q.replace(/[\\%_]/g, "\\$&")}%`;
    c.push(or(...[transactions.description, transactions.comment, transactions.note, transactions.counterName].map((col) => sql`${col} ilike ${like}`)));
  }
  if (f.from) c.push(gte(transactions.time, zonedToUtc(f.from)));
  if (f.to) c.push(lt(transactions.time, zonedToUtc(addDays(f.to, 1))));
  if (f.hour) c.push(gte(transactions.time, new Date(f.hour * 1000)), lt(transactions.time, new Date((f.hour + 3600) * 1000)));
  if (f.weekday !== undefined) c.push(sql`extract(isodow from ${transactions.time} at time zone ${TZ}) = ${f.weekday + 1}`);
  if (f.account) c.push(eq(transactions.accountId, f.account));
  if (f.category) c.push(f.category === "none" ? sql`${categoryId} is null` : sql`${categoryId} = ${f.category}`);
  if (f.type) c.push(f.type === "spending" ? inArray(transactions.type, ["expense", "refund"]) : eq(transactions.type, f.type));
  if (f.min !== undefined) c.push(gte(sql`abs(${transactions.amountUah})`, f.min));
  if (f.max !== undefined) c.push(lte(sql`abs(${transactions.amountUah})`, f.max));
  if (f.counted) c.push(eq(accounts.included, true));
  return c.filter((x): x is SQL => !!x);
}

export interface TxRow {
  id: string; time: Date; description: string; comment: string | null; note: string | null; amount: number; amountUah: number | null;
  currency: number; operationAmount: number; operationCurrency: number; rate: string | null; type: (typeof TX_TYPES)[number]; autoType: (typeof TX_TYPES)[number];
  manualType: (typeof TX_TYPES)[number] | null; categoryId: number | null; manualCategoryId: number | null; categoryName: string | null;
  hold: boolean; source: "bank" | "manual"; accountId: string; accountTitle: string; accountKind: "card" | "jar" | "cash"; maskedPan: string | null; mcc: number; allocated: boolean;
}

const selection = (db: Db) => ({
  id: transactions.id, time: transactions.time, description: transactions.description, comment: transactions.comment, note: transactions.note,
  amount: transactions.amount, amountUah: transactions.amountUah, currency: accounts.currencyCode, operationAmount: transactions.operationAmount,
  operationCurrency: transactions.operationCurrency, rate: transactions.rate, type: transactions.type, autoType: transactions.autoType, manualType: transactions.manualType,
  categoryId, manualCategoryId: transactions.manualCategoryId, categoryName: categories.name, hold: transactions.hold, source: transactions.source,
  accountId: transactions.accountId, accountTitle: accounts.title, accountKind: accounts.kind, maskedPan: accounts.maskedPan, mcc: transactions.mcc,
  allocated: sql<boolean>`${exists(db.select({ x: sql`1` }).from(savingsAllocations).where(eq(savingsAllocations.transactionId, transactions.id)))}`,
});
const base = (db: Db) => db.select(selection(db)).from(transactions)
  .innerJoin(accounts, eq(accounts.id, transactions.accountId))
  .leftJoin(categories, sql`${categories.id} = ${categoryId}`);

export const PAGE_SIZE = 50;

export async function listTransactions(db: Db, f: TxFilters) {
  const where = and(...conditions(f));
  const [sum] = await db.select({
    count: sql<number>`count(*)::int`,
    income: sql<string>`coalesce(sum(${transactions.amountUah}) filter (where ${transactions.type} = 'income'), 0)`,
    expense: sql<string>`coalesce(-sum(${transactions.amountUah}) filter (where ${transactions.type} in ('expense','refund')), 0)`,
  }).from(transactions).innerJoin(accounts, eq(accounts.id, transactions.accountId)).where(where);
  const pages = Math.max(1, Math.ceil(sum!.count / PAGE_SIZE));
  const page = Math.min(f.page, pages);
  const rows: TxRow[] = await base(db).where(where).orderBy(desc(transactions.time), desc(transactions.id)).limit(PAGE_SIZE).offset((page - 1) * PAGE_SIZE);
  return { rows, count: sum!.count, income: Number(sum!.income), expense: Number(sum!.expense), page, pages };
}

export async function allTransactions(db: Db, f: TxFilters): Promise<TxRow[]> {
  return base(db).where(and(...conditions(f))).orderBy(desc(transactions.time), desc(transactions.id));
}

export const needsReview = and(isNotNull(transactions.reviewReason), eq(transactions.reviewDismissed, false), isNull(transactions.voidedAt), isNull(transactions.manualType));

export async function countReview(db: Db): Promise<number> {
  const [r] = await db.select({ n: sql<number>`count(*)::int` }).from(transactions).where(needsReview);
  return r!.n;
}

export interface ReviewItem { tx: TxRow; other: TxRow | null; reason: string }

export async function listReview(db: Db): Promise<ReviewItem[]> {
  const flags = await db.select({ id: transactions.id, reason: transactions.reviewReason, other: transactions.reviewCandidateId })
    .from(transactions).where(needsReview).orderBy(asc(transactions.time)).limit(200);
  if (!flags.length) return [];
  const ids = [...new Set(flags.flatMap((f) => (f.other ? [f.id, f.other] : [f.id])))];
  const rows = new Map((await base(db).where(inArray(transactions.id, ids))).map((r) => [r.id, r as TxRow]));
  const seen = new Set<string>();
  const out: ReviewItem[] = [];
  for (const f of flags) {
    if (seen.has(f.id)) continue;
    seen.add(f.id);
    if (f.other) seen.add(f.other);
    const tx = rows.get(f.id);
    if (tx) out.push({ tx, other: f.other ? rows.get(f.other) ?? null : null, reason: f.reason! });
  }
  return out.reverse();
}
