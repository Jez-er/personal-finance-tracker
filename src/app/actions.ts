"use server";

import { and, eq, inArray, ne } from "drizzle-orm";
import { revalidatePath } from "next/cache";
import { z } from "zod";
import { getDb } from "@/db/client";
import { accounts, categories, plannedWithdrawals, rules, subscriptions, syncState } from "@/db/schema";
import { merchantKey } from "@/domain/merchant";
import { RuleError } from "@/domain/savings";
import { TX_TYPES } from "@/domain/types";
import { SUPPORTED_CURRENCIES } from "@/lib/money";
import { describeError } from "@/lib/safe-log";
import { isLocalDate, localDate, zonedToUtc } from "@/lib/time";
import { addCash, addRule, deleteManual, editTransaction, resolveReview } from "@/server/edits";
import { enqueueRefresh } from "@/server/queue";
import { recompute } from "@/server/recompute";
import { allocate } from "@/server/savings";
import { setSetting } from "@/server/settings";
import { refreshSubscriptions } from "@/server/subscriptions";

export type ActionResult = { ok: true } | { ok: false; error: string };

/** Перевіряє ввід, виконує дію й повертає зрозумілу помилку без внутрішніх подробиць. */
async function act<S extends z.ZodType>(schema: S, input: unknown, fn: (v: z.output<S>) => Promise<void>): Promise<ActionResult> {
  const parsed = schema.safeParse(input);
  if (!parsed.success) return { ok: false, error: parsed.error.issues[0]?.message ?? "Перевірте введені дані" };
  try {
    await fn(parsed.data);
  } catch (e) {
    if (e instanceof RuleError) return { ok: false, error: e.message };
    console.error("Помилка дії:", describeError(e));
    return { ok: false, error: "Не вдалося зберегти. Спробуйте ще раз" };
  }
  revalidatePath("/", "layout");
  return { ok: true };
}

const id = z.string().min(1).max(200);
const rowId = z.number().int().positive();
const localDateSchema = z.string().refine(isLocalDate, "Вкажіть коректну дату");
const optionalDate = localDateSchema.nullable();
const money = z.number({ error: "Вкажіть суму" }).int().positive("Сума має бути більшою за нуль").max(100_000_000_000_00, "Завелика сума");
const currency = z.number().refine((c) => (SUPPORTED_CURRENCIES as readonly number[]).includes(c), "Непідтримувана валюта");
const name = z.string().trim().min(1, "Вкажіть назву").max(120, "Назва задовга");
const note = z.string().max(1000, "Нотатка задовга");
const pattern = z.string().trim().min(2, "Текст правила має містити щонайменше 2 символи").max(120);

export async function requestSync() {
  return act(z.undefined(), undefined, async () => {
    const [s] = await getDb().select().from(syncState);
    if (s?.tokenStatus === "missing") throw new RuleError("Спершу додайте токен монобанку у файл .env і перезапустіть застосунок");
    await enqueueRefresh(getDb(), new Date());
  });
}

export async function saveTransaction(input: unknown) {
  return act(z.object({ id, type: z.enum(TX_TYPES).nullable(), categoryId: rowId.nullable(), note, rulePattern: pattern.optional() }), input,
    (v) => editTransaction(getDb(), v));
}

export async function answerReview(input: unknown) {
  return act(z.object({ ids: z.array(id).min(1).max(2), own: z.boolean() }), input, (v) => resolveReview(getDb(), v.ids, v.own));
}

export async function createCash(input: unknown) {
  return act(z.object({
    date: localDateSchema, time: z.string().regex(/^\d{2}:\d{2}$/, "Вкажіть час"), direction: z.enum(["in", "out"]), amount: money, currency,
    description: z.string().trim().min(1, "Вкажіть опис").max(200), categoryId: rowId.nullable(), note,
  }), input, async (v) => {
    const [h, m] = v.time.split(":").map(Number);
    const time = zonedToUtc(v.date, h, m);
    if (time.getTime() > Date.now() + 60_000) throw new RuleError("Операція не може бути в майбутньому");
    await addCash(getDb(), { ...v, time, amount: v.direction === "in" ? v.amount : -v.amount });
  });
}

export async function removeCash(input: unknown) {
  return act(z.object({ id }), input, (v) => deleteManual(getDb(), v.id));
}

const part = z.object({
  kind: z.enum(["spend", "debt", "repayment", "saving"]), amount: money, debtId: rowId.nullish(),
  reason: z.string().max(200).optional(), dueOn: optionalDate.optional(),
});
export async function saveAllocation(input: unknown) {
  return act(z.object({ id, parts: z.array(part).min(1).max(20), plannedId: rowId.nullish() }), input,
    (v) => allocate(getDb(), v.id, v.parts, localDate(new Date()), v.plannedId));
}

export async function createPlanned(input: unknown) {
  return act(z.object({
    accountId: id, amount: money, kind: z.enum(["spend", "debt"]), reason: z.string().trim().max(200), plannedOn: localDateSchema, dueOn: optionalDate,
  }), input, async (v) => {
    if (v.kind === "debt" && !v.reason) throw new RuleError("Вкажіть причину боргу");
    if (v.dueOn && v.dueOn < v.plannedOn) throw new RuleError("Термін повернення раніше за дату зняття");
    const [jar] = await getDb().select().from(accounts).where(and(eq(accounts.id, v.accountId), eq(accounts.isSavings, true)));
    if (!jar) throw new RuleError("Банку не знайдено");
    await getDb().insert(plannedWithdrawals).values({ ...v, dueOn: v.kind === "debt" ? v.dueOn : null });
  });
}
export async function cancelPlanned(input: unknown) {
  return act(z.object({ id: rowId }), input, async (v) => {
    await getDb().update(plannedWithdrawals).set({ status: "cancelled" }).where(and(eq(plannedWithdrawals.id, v.id), eq(plannedWithdrawals.status, "pending")));
  });
}

const subInput = z.object({
  id: rowId.optional(), name, amount: money, currencyCode: currency, period: z.enum(["week", "month", "year"]), nextChargeOn: optionalDate,
  accountId: id.nullable(), categoryId: rowId.nullable(), status: z.enum(["active", "paused", "cancelled"]),
});
export async function saveSubscription(input: unknown) {
  return act(subInput, input, async ({ id: subId, ...v }) => {
    const db = getDb();
    if (subId) {
      const [old] = await db.select().from(subscriptions).where(eq(subscriptions.id, subId));
      if (!old) throw new RuleError("Підписку не знайдено");
      // Ручна зміна суми — це виправлення, а не подорожчання.
      const reset = old.amount !== v.amount || old.currencyCode !== v.currencyCode ? { previousAmount: null, priceChangedOn: null } : {};
      await db.update(subscriptions).set({ ...v, ...reset, merchantKey: old.merchantKey ?? merchantKey(v.name) }).where(eq(subscriptions.id, subId));
    } else {
      await db.insert(subscriptions).values({ ...v, merchantKey: merchantKey(v.name) });
      await refreshSubscriptions(db, new Date());
    }
  });
}
export async function answerSuggestion(input: unknown) {
  return act(z.object({ id: rowId, accept: z.boolean() }), input, async (v) => {
    const done = await getDb().update(subscriptions).set({ status: v.accept ? "active" : "rejected" })
      .where(and(eq(subscriptions.id, v.id), eq(subscriptions.status, "suggested"))).returning({ id: subscriptions.id });
    if (!done.length) throw new RuleError("Пропозиція вже неактуальна. Оновіть сторінку");
  });
}

export async function saveAccount(input: unknown) {
  return act(z.object({ id, included: z.boolean().optional(), isSavings: z.boolean().optional(), goalOverride: money.nullable().optional() }), input, async ({ id: accId, ...v }) => {
    const db = getDb();
    if (!Object.keys(v).length) return;
    const [acc] = await db.select().from(accounts).where(eq(accounts.id, accId));
    if (!acc) throw new RuleError("Рахунок не знайдено");
    if (v.isSavings !== undefined && acc.kind !== "jar") throw new RuleError("Накопиченням може бути лише банка");
    await db.update(accounts).set(v).where(eq(accounts.id, accId));
    if (v.isSavings !== undefined) await recompute(db);
  });
}

export async function saveCategory(input: unknown) {
  return act(z.object({ id: rowId.optional(), name, kind: z.enum(["expense", "income"]) }), input, async (v) => {
    const db = getDb();
    const same = await db.select().from(categories).where(and(eq(categories.name, v.name), eq(categories.kind, v.kind), v.id ? ne(categories.id, v.id) : undefined));
    if (same.length) throw new RuleError("Така категорія вже є");
    if (v.id) await db.update(categories).set({ name: v.name }).where(eq(categories.id, v.id));
    else await db.insert(categories).values({ name: v.name, kind: v.kind });
  });
}
export async function archiveCategory(input: unknown) {
  return act(z.object({ id: rowId, archived: z.boolean() }), input, async (v) => {
    await getDb().update(categories).set({ archived: v.archived }).where(eq(categories.id, v.id));
  });
}
export async function createRule(input: unknown) {
  return act(z.object({ pattern, categoryId: rowId }), input, async (v) => {
    const [cat] = await getDb().select().from(categories).where(eq(categories.id, v.categoryId));
    if (!cat) throw new RuleError("Категорію не знайдено");
    await addRule(getDb(), v.pattern, v.categoryId);
    await recompute(getDb());
  });
}
export async function removeRule(input: unknown) {
  return act(z.object({ id: rowId }), input, async (v) => {
    await getDb().delete(rules).where(inArray(rules.id, [v.id]));
    await recompute(getDb());
  });
}
export async function saveInterval(input: unknown) {
  return act(z.object({ minutes: z.union([z.literal(5), z.literal(15), z.literal(30), z.literal(60), z.literal(180), z.literal(720)]) }), input,
    (v) => setSetting(getDb(), "sync_interval_minutes", v.minutes));
}
