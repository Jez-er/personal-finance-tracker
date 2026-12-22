import { PGlite } from "@electric-sql/pglite";
import { drizzle } from "drizzle-orm/pglite";
import { migrate } from "drizzle-orm/pglite/migrator";
import * as schema from "@/db/schema";
import { ensureBaseData } from "@/db/base-data";
import type { Db } from "@/db/client";
import type { StatementItem } from "@/mono/schemas";

let base: Promise<PGlite> | undefined;

/** Міграції виконуються раз на файл, далі кожен тест отримує копію чистої бази. */
export async function testDb(): Promise<Db> {
  base ??= (async () => {
    const pg = new PGlite();
    const db = drizzle(pg, { schema });
    await migrate(db, { migrationsFolder: "./drizzle" });
    await ensureBaseData(db as unknown as Db, false);
    return pg;
  })();
  const copy = (await (await base).clone()) as PGlite;
  return drizzle(copy, { schema }) as unknown as Db;
}

let seq = 0;
export const item = (p: Partial<StatementItem> & { amount: number; time: number }): StatementItem => ({
  id: `t${++seq}`, description: "Сільпо", mcc: 5411, originalMcc: 5411, hold: false, operationAmount: p.amount, currencyCode: 980,
  commissionRate: 0, cashbackAmount: 0, balance: 0, comment: null, counterName: null, counterIban: null, ...p,
});
