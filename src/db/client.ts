import { drizzle } from "drizzle-orm/node-postgres";
import type { PgDatabase, PgQueryResultHKT } from "drizzle-orm/pg-core";
import pg from "pg";
import { dbEnv } from "@/lib/env";
import * as schema from "./schema";

/** Спільний тип для робочої БД, транзакцій і PGlite у тестах. */
export type Db = PgDatabase<PgQueryResultHKT, typeof schema>;

export function databaseUrl(): string {
  const env = dbEnv();
  const url = new URL("postgres://localhost");
  url.hostname = env.DB_HOST;
  url.port = String(env.DB_PORT);
  url.username = env.POSTGRES_USER;
  url.password = env.POSTGRES_PASSWORD;
  // Демо живе в окремій базі, тож змішатися зі справжніми даними не може.
  url.pathname = env.DEMO_MODE ? "/finance_demo" : "/finance";
  return url.toString();
}

const globalForDb = globalThis as unknown as { financeDb?: Db };

export function getDb(): Db {
  if (!globalForDb.financeDb) {
    const pool = new pg.Pool({ connectionString: databaseUrl(), max: 8, connectionTimeoutMillis: 3_000 });
    pool.on("error", (e) => console.error("Помилка з'єднання з БД:", e.name));
    globalForDb.financeDb = drizzle(pool, { schema }) as unknown as Db;
  }
  return globalForDb.financeDb;
}
