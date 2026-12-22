import { eq } from "drizzle-orm";
import { BASE_CATEGORIES } from "@/domain/categories";
import type { Db } from "./client";
import { appSettings, categories, syncState } from "./schema";

/** Базові категорії та позначка режиму. Безпечно викликати на кожному старті. */
export async function ensureBaseData(db: Db, demo: boolean): Promise<void> {
  const mode = demo ? "demo" : "real";
  await db.insert(appSettings).values({ key: "data_mode", value: mode }).onConflictDoNothing();
  const [row] = await db.select().from(appSettings).where(eq(appSettings.key, "data_mode"));
  if (row?.value !== mode) {
    throw new Error("Режим DEMO_MODE не відповідає даним у цій базі. Запуск зупинено, щоб не змішати дані");
  }
  await db.insert(syncState).values({ id: 1 }).onConflictDoNothing();
  await db.insert(categories).values(BASE_CATEGORIES).onConflictDoNothing();
}
