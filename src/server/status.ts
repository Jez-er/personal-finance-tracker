import { and, eq, inArray, sql } from "drizzle-orm";
import type { Db } from "@/db/client";
import { syncJobs, syncState } from "@/db/schema";

export interface SyncInfo {
  token: "unknown" | "valid" | "invalid" | "missing"; workerAlive: boolean; lastSuccessAt: Date | null;
  backfillDone: number; backfillTotal: number; refreshing: number; lastError: string | null; nextAttemptAt: Date | null;
}

export async function getSyncInfo(db: Db, now: Date): Promise<SyncInfo> {
  const [s] = await db.select().from(syncState);
  const [b] = await db.select({ total: sql<number>`count(*)::int`, open: sql<number>`(count(*) filter (where ${syncJobs.status} in ('pending','running')))::int` })
    .from(syncJobs).where(eq(syncJobs.reason, "backfill"));
  const open = await db.select({ reason: syncJobs.reason, lastError: syncJobs.lastError, nextAttemptAt: syncJobs.nextAttemptAt })
    .from(syncJobs).where(and(inArray(syncJobs.status, ["pending", "running"])));
  const failing = open.find((j) => j.lastError);
  return {
    token: (s?.tokenStatus ?? "unknown") as SyncInfo["token"],
    workerAlive: !!s?.heartbeatAt && now.getTime() - s.heartbeatAt.getTime() < 60_000,
    lastSuccessAt: s?.lastSuccessAt ?? null, backfillTotal: b!.total, backfillDone: b!.total - b!.open,
    refreshing: open.filter((j) => j.reason === "refresh").length, lastError: failing?.lastError ?? null, nextAttemptAt: failing?.nextAttemptAt ?? null,
  };
}
