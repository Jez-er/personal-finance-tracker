import { drizzle } from "drizzle-orm/node-postgres";
import { migrate } from "drizzle-orm/node-postgres/migrator";
import pg from "pg";
import { databaseUrl, type Db } from "./client";
import * as schema from "./schema";
import { ensureBaseData } from "./base-data";
import { dbEnv } from "@/lib/env";
import { installSafeConsole } from "@/lib/safe-log";

installSafeConsole();

/** Створює базу за потреби й застосовує міграції. Викликається на старті web і worker. */
async function main() {
  const url = databaseUrl();
  const name = new URL(url).pathname.slice(1);
  const adminUrl = new URL(url);
  adminUrl.pathname = "/postgres";

  // Один замок на обидва процеси: другий дочекається першого.
  const admin = new pg.Client({ connectionString: adminUrl.toString() });
  await admin.connect();
  try {
    await admin.query("select pg_advisory_lock(727401)");
    const exists = await admin.query("select 1 from pg_database where datname = $1", [name]);
    if (!exists.rowCount) await admin.query(`create database "${name}"`);

    const pool = new pg.Pool({ connectionString: url, max: 1 });
    try {
      const db = drizzle(pool, { schema });
      await migrate(db, { migrationsFolder: process.env.MIGRATIONS_DIR ?? "./drizzle" });
      await ensureBaseData(db as unknown as Db, dbEnv().DEMO_MODE);
    } finally {
      await pool.end();
    }
  } finally {
    await admin.end();
  }
  console.log(`Міграції застосовано (${name}).`);
}

main().catch((e: unknown) => {
  console.error("Не вдалося застосувати міграції:", e instanceof Error ? e.message : "невідома помилка");
  process.exit(1);
});
