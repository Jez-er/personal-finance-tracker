import { and, eq, inArray, sql } from "drizzle-orm";
import type { Db } from "@/db/client";
import { accounts, syncJobs } from "@/db/schema";
import { addMonths, localDate, zonedToUtc } from "@/lib/time";

export const MAX_WINDOW_MS = (31 * 24 + 1) * 3_600_000; // 2 682 000 с
export const REREAD_DAYS = 5;

export function splitWindows(from: Date, to: Date): { from: Date; to: Date }[] {
  const out: { from: Date; to: Date }[] = [];
  for (let end = to.getTime(); end > from.getTime(); end -= MAX_WINDOW_MS) {
    out.push({ from: new Date(Math.max(from.getTime(), end - MAX_WINDOW_MS)), to: new Date(end) });
  }
  return out.reverse();
}

export async function enqueueBackfill(db: Db, accountIds: string[], now: Date, months: number): Promise<void> {
  const from = zonedToUtc(addMonths(localDate(now), -months));
  const rows = accountIds.flatMap((accountId) =>
    splitWindows(from, now).map((w) => ({ kind: "statement" as const, reason: "backfill" as const, accountId, ...w, nextAttemptAt: now })));
  if (rows.length) await db.insert(syncJobs).values(rows).onConflictDoNothing();
}

/** Ставить оновлення в чергу. Повторний виклик не множить завдання. */
export async function enqueueRefresh(db: Db, now: Date): Promise<void> {
  await db.transaction(async (trx) => {
    await trx.execute(sql`select pg_advisory_xact_lock(727403)`);
    // Ручний запуск також скасовує очікування після помилок.
    await trx.update(syncJobs).set({ nextAttemptAt: now }).where(eq(syncJobs.status, "pending"));
    const open = await trx.select().from(syncJobs)
      .where(and(eq(syncJobs.reason, "refresh"), inArray(syncJobs.status, ["pending", "running"])));
    if (!open.some((j) => j.kind === "client_info")) {
      await trx.insert(syncJobs).values({ kind: "client_info", reason: "refresh", nextAttemptAt: now });
    }
    const accs = await trx.select().from(accounts).where(and(eq(accounts.closed, false), sql`${accounts.kind} <> 'cash'`));
    for (const a of accs) {
      const jobs = open.filter((j) => j.accountId === a.id);
      const last = jobs.at(-1);
      if (last) {
        const fresh = last.status === "pending" && !last.cursorTo && now.getTime() - last.from!.getTime() <= MAX_WINDOW_MS;
        if (fresh) await trx.update(syncJobs).set({ to: now }).where(eq(syncJobs.id, last.id));
        continue;
      }
      const from = new Date((a.syncedTo ?? now).getTime() - REREAD_DAYS * 86_400_000);
      await trx.insert(syncJobs).values(splitWindows(from, now).map((w) => ({
        kind: "statement" as const, reason: "refresh" as const, accountId: a.id, ...w, nextAttemptAt: now,
      })));
    }
  });
}
