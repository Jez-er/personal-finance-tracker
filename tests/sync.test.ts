import { beforeEach, describe, expect, it, vi } from "vitest";
import { and, eq, sql } from "drizzle-orm";
import type { Db } from "@/db/client";
import { accounts, categories, rateLimits, syncJobs, syncLog, syncState, transactions } from "@/db/schema";
import { createMonoClient, MonoError, type MonoClient } from "@/mono/client";
import type { ClientInfo, StatementItem } from "@/mono/schemas";
import { enqueueRefresh, MAX_WINDOW_MS, splitWindows } from "@/server/queue";
import { recompute } from "@/server/recompute";
import { recoverJobs, schedule, tick, type EngineDeps } from "@/worker/engine";
import { item, testDb } from "./helpers";

const START = Date.UTC(2026, 5, 15, 9);
const INFO: ClientInfo = {
  accounts: [{ id: "card", balance: 100000, creditLimit: 0, type: "black", currencyCode: 980, maskedPan: ["1*2"], iban: "UA1" }],
  jars: [{ id: "jar", title: "Мрія", currencyCode: 980, balance: 5000, goal: null }],
};

let db: Db, clock: number, calls: { method: string; at: number; id?: string; from?: number; to?: number }[];
let items: Record<string, StatementItem[]>, failWith: MonoError | null;
let client: MonoClient, deps: EngineDeps;

beforeEach(async () => {
  db = await testDb();
  clock = START; calls = []; items = { card: [], jar: [] }; failWith = null;
  const guard = () => { if (failWith) { const e = failWith; failWith = null; throw e; } };
  client = {
    clientInfo: async () => { calls.push({ method: "client_info", at: clock }); clock += 500; guard(); return INFO; },
    // Поводиться як банк: новіші спочатку, не більше 500, межі включно.
    statement: async (id, from, to) => {
      calls.push({ method: "statement", at: clock, id, from: from.getTime(), to: to.getTime() });
      clock += 500; guard();
      return (items[id] ?? []).filter((i) => i.time * 1000 >= from.getTime() && i.time * 1000 <= to.getTime())
        .sort((a, b) => b.time - a.time).slice(0, 500);
    },
  };
  deps = { db, client, now: () => new Date(clock), minIntervalMs: 60_000, backfillMonths: 12, afterData: async () => { await recompute(db); } };
});

/** Проганяє чергу до кінця, перемотуючи годинник замість очікування. */
async function drain(max = 200) {
  for (let i = 0; i < max; i++) {
    const r = await tick(deps);
    if (r.type === "idle") return;
    if (r.type === "wait") clock += r.ms;
  }
  throw new Error("Черга не завершилася");
}
const count = async () => (await db.select({ n: sql<number>`count(*)::int` }).from(transactions))[0]!.n;
const sec = (d: number) => Math.floor((START - d * 86_400_000) / 1000);

describe("ліміт запитів і черга", () => {
  it("не частіше одного запиту на 60 с для кожного методу", async () => {
    await schedule(deps);
    await drain();
    for (const m of ["client_info", "statement"]) {
      const at = calls.filter((c) => c.method === m).map((c) => c.at);
      at.slice(1).forEach((t, i) => expect(t - at[i]!).toBeGreaterThanOrEqual(60_000));
    }
    expect(calls.filter((c) => c.method === "statement").length).toBeGreaterThanOrEqual(24);
  });
  it("ліміт переживає перезапуск процесу", async () => {
    await db.insert(rateLimits).values({ method: "client_info", lastRequestAt: new Date(START - 10_000) });
    await enqueueRefresh(db, new Date(START));
    expect(await tick({ ...deps })).toEqual({ type: "wait", ms: 50_000 });
    expect(calls).toHaveLength(0);
  });
  it("вікна не довші за 31 добу + 1 годину і покривають 12 місяців без дірок", async () => {
    await schedule(deps);
    await drain();
    const w = (await db.select().from(syncJobs).where(and(eq(syncJobs.reason, "backfill"), eq(syncJobs.accountId, "card")))).sort((a, b) => +a.from! - +b.from!);
    expect(w).toHaveLength(12);
    w.forEach((j) => expect(+j.to! - +j.from!).toBeLessThanOrEqual(MAX_WINDOW_MS));
    w.slice(1).forEach((j, i) => expect(j.from).toEqual(w[i]!.to));
    expect(splitWindows(new Date(0), new Date(MAX_WINDOW_MS))).toHaveLength(1);
  });
  it("повторна кнопка «Синхронізувати» не множить завдання", async () => {
    await schedule(deps); await drain();
    await enqueueRefresh(db, new Date(clock));
    await enqueueRefresh(db, new Date(clock));
    expect(await db.select().from(syncJobs).where(eq(syncJobs.status, "pending"))).toHaveLength(3);
  });
});

describe("пагінація на 500 записів", () => {
  it("дочитує все й прибирає дублікати на межі", async () => {
    // 1 200 операцій за 5 діб, по три в одну секунду: межі сторінок ріжуть однаковий час.
    items.card = Array.from({ length: 1200 }, (_, i) => item({ id: `p${i}`, amount: -100, time: sec(1) - Math.floor(i / 3) * 300 }));
    await schedule(deps);
    await drain();
    expect(await count()).toBe(1200);
    const pages = calls.filter((c) => c.id === "card").slice(0, 3);
    expect(pages[1]!.to).toBe((sec(1) - Math.floor(499 / 3) * 300) * 1000);
    expect(pages[1]!.from).toBe(pages[0]!.from);
  });
  it("рівно 500 записів викликає ще один запит", async () => {
    items.card = Array.from({ length: 500 }, (_, i) => item({ id: `q${i}`, amount: -100, time: sec(1) - i }));
    await schedule(deps);
    await drain();
    expect(await count()).toBe(500);
    expect(calls.filter((c) => c.id === "card").length).toBe(13);
  });
  it("після перезапуску продовжує з курсора", async () => {
    items.card = Array.from({ length: 900 }, (_, i) => item({ id: `r${i}`, amount: -100, time: sec(1) - i * 60 }));
    await schedule(deps);
    await tick(deps);
    while (!calls.some((c) => c.id === "card")) { const r = await tick(deps); if (r.type === "wait") clock += r.ms; }
    const [job] = await db.select().from(syncJobs).where(sql`${syncJobs.cursorTo} is not null`);
    expect(job!.status).toBe("pending");
    await db.update(syncJobs).set({ status: "running" }).where(eq(syncJobs.id, job!.id)); // аварія посеред запиту
    await recoverJobs(db);
    const before = calls.length;
    await drain();
    expect(calls.slice(before).find((c) => c.id === "card")!.to).toBe(job!.cursorTo!.getTime());
    expect(await count()).toBe(900);
  });
});

describe("повторна синхронізація", () => {
  it("не створює дублів, оновлює hold і не чіпає ручні зміни", async () => {
    items.card = [item({ id: "h", amount: -5000, time: sec(1), hold: true }), item({ id: "k", amount: -700, time: sec(2) })];
    await schedule(deps); await drain();
    const [cat] = await db.select().from(categories).where(eq(categories.slug, "travel"));
    await db.update(transactions).set({ manualType: "expense", manualCategoryId: cat!.id, note: "моя нотатка" }).where(eq(transactions.id, "h"));

    items.card[0] = { ...items.card[0]!, hold: false, amount: -5400, operationAmount: -5400, description: "Сільпо Київ" };
    clock += 3_600_000;
    await enqueueRefresh(db, new Date(clock)); await drain();

    expect(await count()).toBe(2);
    const [t] = await db.select().from(transactions).where(eq(transactions.id, "h"));
    expect(t).toMatchObject({ hold: false, amount: -5400, amountUah: -5400, manualCategoryId: cat!.id, manualType: "expense", type: "expense", note: "моя нотатка" });
  });
  it("скасоване утримання виходить із підсумків, але не видаляється", async () => {
    items.card = [item({ id: "h", amount: -5000, time: sec(1), hold: true }), item({ id: "k", amount: -700, time: sec(2) })];
    await schedule(deps); await drain();
    items.card = [items.card[1]!];
    clock += 3_600_000;
    await enqueueRefresh(db, new Date(clock)); await drain();
    const rows = await db.select().from(transactions);
    expect(rows.find((r) => r.id === "h")!.voidedAt).not.toBeNull();
    expect(rows.find((r) => r.id === "k")!.voidedAt).toBeNull();
  });
  it("вибір користувача для рахунків зберігається", async () => {
    await schedule(deps); await drain();
    await db.update(accounts).set({ isSavings: true, included: false }).where(eq(accounts.id, "jar"));
    await enqueueRefresh(db, new Date(clock)); await drain();
    const [jar] = await db.select().from(accounts).where(eq(accounts.id, "jar"));
    expect(jar).toMatchObject({ isSavings: true, included: false, balance: 5000 });
  });
});

describe("помилки банку", () => {
  it("429 і 5xx: повтор із дедалі довшою затримкою", async () => {
    await enqueueRefresh(db, new Date(clock));
    failWith = new MonoError("rate_limit", 429);
    await tick(deps);
    expect(await tick(deps)).toMatchObject({ type: "wait" });
    let [job] = await db.select().from(syncJobs);
    expect(+job!.nextAttemptAt - clock).toBe(60_000);
    clock += 60_000; failWith = new MonoError("server", 503);
    await tick(deps);
    [job] = await db.select().from(syncJobs);
    expect(+job!.nextAttemptAt - clock).toBe(120_000);
    clock += 120_000;
    await drain();
    expect((await db.select().from(accounts))).toHaveLength(2);
  });
  it("недійсний токен зупиняє чергу й дає зрозумілий стан", async () => {
    await enqueueRefresh(db, new Date(clock));
    failWith = new MonoError("token", 403);
    await tick(deps);
    expect((await db.select().from(syncState))[0]!.tokenStatus).toBe("invalid");
    expect((await db.select().from(syncLog))[0]!.message).toContain("Токен");
    expect(await tick(deps)).toMatchObject({ type: "wait", ms: 15 * 60_000 });
  });
});

describe("HTTP-клієнт", () => {
  const res = (status: number, body: unknown = {}) => vi.fn(async (..._: Parameters<typeof fetch>) => new Response(JSON.stringify(body), { status }));
  it("передає токен лише в заголовку, а час — у секундах", async () => {
    const f = res(200, []);
    await createMonoClient("secret-token", f).statement("a/b", new Date(1000), new Date(2999));
    const [url, init] = f.mock.calls[0]!;
    expect(url).toBe("https://api.monobank.ua/personal/statement/a%2Fb/1/2");
    expect((init!.headers as Record<string, string>)["X-Token"]).toBe("secret-token");
  });
  it.each([[429, "rate_limit"], [500, "server"], [403, "token"], [400, "request"]])("%i → %s, без токена в тексті", async (status, kind) => {
    const e = await createMonoClient("secret-token", res(status, { errorDescription: "UA123 secret-token" })).clientInfo().catch((x: unknown) => x);
    expect(e).toMatchObject({ kind });
    expect(String(e)).not.toMatch(/secret|UA123/);
  });
  it("неочікуваний формат відхиляє", async () => {
    await expect(createMonoClient("t", res(200, [{ id: "x", amount: 1.5 }])).statement("a", new Date(0), new Date(1))).rejects.toMatchObject({ kind: "format" });
  });
});
