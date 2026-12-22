import { and, eq, lt, ne, sql } from "drizzle-orm";
import type { Db } from "@/db/client";
import { accounts, rateLimits, syncJobs, syncState } from "@/db/schema";
import { MonoError, type MonoClient } from "@/mono/client";
import { ingestStatement, upsertAccounts } from "@/server/ingest";
import { logSync } from "@/server/log";
import { enqueueBackfill, enqueueRefresh } from "@/server/queue";
import { getSyncInterval } from "@/server/settings";

export const PAGE_LIMIT = 500;
const TOKEN_RETRY_MS = 15 * 60_000;
const BACKFILL_REFRESH_MS = 60 * 60_000;

export interface EngineDeps {
  db: Db;
  client: MonoClient;
  now: () => Date;
  /** Пауза між запитами одного методу; у демо — 0. */
  minIntervalMs: number;
  backfillMonths: number;
  /** Перерахунок після нових даних: курси, класифікація, підписки. */
  afterData: () => Promise<void>;
}

export type TickResult = { type: "idle" } | { type: "wait"; ms: number } | { type: "worked" };

export const backoffMs = (attempt: number) => Math.min(60_000 * 2 ** (attempt - 1), 30 * 60_000);

type Job = typeof syncJobs.$inferSelect;

/** Після перезапуску перерване завдання продовжується зі збереженого курсора. */
export async function recoverJobs(db: Db): Promise<void> {
  await db.update(syncJobs).set({ status: "pending" }).where(eq(syncJobs.status, "running"));
}

/** Планове оновлення; під час завантаження історії рідше, щоб не забирати ліміт. */
export async function schedule(deps: EngineDeps): Promise<void> {
  const { db } = deps;
  const now = deps.now();
  const [state] = await db.select().from(syncState);
  const [backfill] = await db.select({ n: sql<number>`count(*)::int` }).from(syncJobs)
    .where(and(eq(syncJobs.reason, "backfill"), eq(syncJobs.status, "pending")));
  let interval = (await getSyncInterval(db)) * 60_000;
  if (backfill!.n > 0) interval = Math.max(interval, BACKFILL_REFRESH_MS);
  if (state?.lastScheduledAt && now.getTime() - state.lastScheduledAt.getTime() < interval) return;
  await enqueueRefresh(db, now);
  await db.update(syncState).set({ lastScheduledAt: now });
  await db.delete(syncJobs).where(and(
    eq(syncJobs.reason, "refresh"), eq(syncJobs.status, "done"),
    lt(syncJobs.finishedAt, new Date(now.getTime() - 7 * 86_400_000)),
  ));
}

/** Один крок черги: не більше одного запиту до банку. */
export async function tick(deps: EngineDeps): Promise<TickResult> {
  const { db } = deps;
  const now = deps.now();
  const jobs = await db.select().from(syncJobs)
    .where(eq(syncJobs.status, "pending"))
    .orderBy(
      sql`case when ${syncJobs.kind} = 'client_info' then 0 when ${syncJobs.reason} = 'refresh' then 1 else 2 end`,
      // Оновлення — від старого до нового, історія — від найсвіжішого місяця.
      sql`case when ${syncJobs.reason} = 'refresh' then ${syncJobs.from} end asc nulls last`,
      sql`${syncJobs.to} desc nulls last`,
      syncJobs.id,
    );
  if (!jobs.length) return { type: "idle" };

  const limits = new Map((await db.select().from(rateLimits)).map((l) => [l.method, l.lastRequestAt.getTime()]));
  const readyAt = (j: Job) =>
    Math.max(j.nextAttemptAt.getTime(), limits.has(j.kind) ? limits.get(j.kind)! + deps.minIntervalMs : 0);
  const job = jobs.find((j) => readyAt(j) <= now.getTime());
  if (!job) return { type: "wait", ms: Math.min(...jobs.map(readyAt)) - now.getTime() };

  await run(deps, job);
  return { type: "worked" };
}

async function touchLimit(deps: EngineDeps, method: string) {
  const lastRequestAt = deps.now();
  await deps.db.insert(rateLimits).values({ method, lastRequestAt })
    .onConflictDoUpdate({ target: rateLimits.method, set: { lastRequestAt } });
}

async function run(deps: EngineDeps, job: Job): Promise<void> {
  const { db, client } = deps;
  await db.update(syncJobs).set({ status: "running" }).where(eq(syncJobs.id, job.id));
  // Ліміт фіксуємо до запиту (на випадок аварії) і після нього (банк міг рахувати від відповіді).
  await touchLimit(deps, job.kind);
  try {
    if (job.kind === "client_info") {
      const info = await client.clientInfo();
      await touchLimit(deps, job.kind);
      const now = deps.now();
      await db.transaction(async (trx) => {
        const t = trx as unknown as Db;
        const fresh = await upsertAccounts(t, info, now);
        await enqueueBackfill(t, fresh, now, deps.backfillMonths);
        await finish(t, job.id, now);
      });
    } else {
      const from = job.from!;
      const to = job.cursorTo ?? job.to!;
      const items = await client.statement(job.accountId!, from, to);
      await touchLimit(deps, job.kind);
      const now = deps.now();
      const oldest = items.length ? Math.min(...items.map((i) => i.time)) * 1000 : 0;
      const full = items.length >= PAGE_LIMIT;
      let next = new Date(oldest);
      if (full && next >= to) {
        // Усі 500 записів в одній секунді: інакше черга зациклилася б.
        next = new Date(to.getTime() - 1000);
        await logSync(db, "warn", "Понад 500 операцій за одну секунду: частину могло бути пропущено");
      }
      const more = full && next > from;
      await db.transaction(async (trx) => {
        const t = trx as unknown as Db;
        await ingestStatement(t, job.accountId!, items, { from: full ? new Date(oldest) : from, fromExclusive: full, to }, now);
        if (more) {
          await t.update(syncJobs).set({ status: "pending", cursorTo: next, attempts: 0, lastError: null, nextAttemptAt: now })
            .where(eq(syncJobs.id, job.id));
        } else {
          await finish(t, job.id, now);
          if (job.reason === "refresh") {
            await t.update(accounts).set({ syncedTo: job.to! })
              .where(and(eq(accounts.id, job.accountId!), sql`(${accounts.syncedTo} is null or ${accounts.syncedTo} < ${job.to!.toISOString()}::timestamptz)`));
          }
        }
      });
    }
    await db.update(syncState).set({ tokenStatus: "valid", lastSuccessAt: deps.now() });
  } catch (e) {
    await touchLimit(deps, job.kind);
    await fail(deps, job, e);
    return;
  }
  await deps.afterData();
}

async function finish(db: Db, id: number, now: Date) {
  await db.update(syncJobs).set({ status: "done", finishedAt: now, lastError: null }).where(eq(syncJobs.id, id));
}

async function fail(deps: EngineDeps, job: Job, e: unknown): Promise<void> {
  const { db } = deps;
  const now = deps.now().getTime();
  // Текст чужих помилок може містити дані, тому в журнал ідуть лише власні повідомлення.
  const message = e instanceof MonoError ? e.message : "Внутрішня помилка під час збереження даних";
  const attempts = job.attempts + 1;
  if (e instanceof MonoError && e.kind === "token") {
    await db.update(syncState).set({ tokenStatus: "invalid" });
    await db.update(syncJobs).set({ status: "pending", lastError: message }).where(eq(syncJobs.id, job.id));
    await db.update(syncJobs).set({ nextAttemptAt: new Date(now + TOKEN_RETRY_MS) }).where(eq(syncJobs.status, "pending"));
  } else if (!(e instanceof MonoError) || e.retryable || attempts < 3) {
    await db.update(syncJobs).set({ status: "pending", attempts, lastError: message, nextAttemptAt: new Date(now + backoffMs(attempts)) })
      .where(eq(syncJobs.id, job.id));
  } else {
    await db.update(syncJobs).set({ status: "failed", attempts, lastError: message, finishedAt: new Date(now) })
      .where(and(eq(syncJobs.id, job.id), ne(syncJobs.status, "done")));
  }
  await logSync(db, "error", message);
}
