import { lt } from "drizzle-orm";
import type { Db } from "@/db/client";
import { syncLog } from "@/db/schema";

const KEEP = 300;

/** Журнал синхронізації. Передавати лише знеособлений текст: без сум, IBAN та описів. */
export async function logSync(db: Db, level: "info" | "warn" | "error", message: string): Promise<void> {
  const [row] = await db.insert(syncLog).values({ level, message }).returning({ id: syncLog.id });
  if (row) await db.delete(syncLog).where(lt(syncLog.id, row.id - KEEP));
}
