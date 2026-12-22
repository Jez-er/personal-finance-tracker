import { eq } from "drizzle-orm";
import type { Db } from "@/db/client";
import { appSettings } from "@/db/schema";

export const DEFAULT_SYNC_INTERVAL = 15;

export async function getSyncInterval(db: Db): Promise<number> {
  const [row] = await db.select().from(appSettings).where(eq(appSettings.key, "sync_interval_minutes"));
  return typeof row?.value === "number" ? row.value : DEFAULT_SYNC_INTERVAL;
}

export async function setSetting(db: Db, key: string, value: unknown): Promise<void> {
  await db.insert(appSettings).values({ key, value }).onConflictDoUpdate({ target: appSettings.key, set: { value } });
}
