import { eq } from "drizzle-orm";
import { getDb } from "@/db/client";
import { syncState } from "@/db/schema";
import { createDemoClient, demoRates, DEMO_MONTHS } from "@/demo/bank";
import { demoAnchor, seedDemoDecisions } from "@/demo/seed";
import { workerEnv } from "@/lib/env";
import { installSafeConsole } from "@/lib/safe-log";
import { createMonoClient, type MonoClient } from "@/mono/client";
import { logSync } from "@/server/log";
import { recompute } from "@/server/recompute";
import { refreshSubscriptions } from "@/server/subscriptions";
import { recoverJobs, schedule, tick, type EngineDeps } from "./engine";
import { ensureRates, nbuSource, ratesMissing } from "./nbu";

const POLL_MS = 3_000;
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

installSafeConsole();

async function main() {
  const env = workerEnv();
  const db = getDb();
  const now = () => new Date();
  let stopping = false;
  for (const s of ["SIGTERM", "SIGINT"] as const) process.on(s, () => { stopping = true; });

  const beat = () => db.update(syncState).set({ heartbeatAt: new Date() }).catch(() => undefined);
  await beat();
  setInterval(beat, 15_000).unref();

  if (!env.DEMO_MODE && !env.MONOBANK_API_TOKEN) {
    await db.update(syncState).set({ tokenStatus: "missing" }).where(eq(syncState.id, 1));
    await logSync(db, "warn", "Токен монобанку не задано в .env");
    console.log("Токен не задано: синхронізацію вимкнено.");
  }

  const client: MonoClient | null = env.DEMO_MODE
    ? createDemoClient(await demoAnchor(db, now()), now)
    : env.MONOBANK_API_TOKEN ? createMonoClient(env.MONOBANK_API_TOKEN) : null;
  const rates = env.DEMO_MODE ? demoRates : nbuSource;

  let ratesRetryAt = 0;
  const updateRates = async () => {
    if (Date.now() < ratesRetryAt) return;
    try {
      await ensureRates(db, now(), rates);
      ratesRetryAt = 0;
    } catch {
      ratesRetryAt = Date.now() + 10 * 60_000;
      await logSync(db, "warn", "Не вдалося отримати курси НБУ, спробуємо пізніше");
    }
  };
  const afterData = async () => {
    await updateRates();
    await recompute(db);
    if (env.DEMO_MODE) await seedDemoDecisions(db, now());
    await refreshSubscriptions(db, now());
  };

  const deps: EngineDeps | null = client && {
    db, client, now, afterData,
    minIntervalMs: env.DEMO_MODE ? 0 : 61_000,
    backfillMonths: env.DEMO_MODE ? DEMO_MONTHS : 12,
  };

  await recoverJobs(db);
  console.log(env.DEMO_MODE ? "Worker запущено в демо-режимі." : "Worker запущено.");
  // Після оновлення застосунку правила могли змінитися, тож перераховуємо наявні дані.
  await recompute(db);
  await refreshSubscriptions(db, now());
  let ratesCheckedAt = 0;
  while (!stopping) {
    let pause = POLL_MS;
    try {
      if (deps) {
        await schedule(deps);
        const r = await tick(deps);
        pause = r.type === "worked" ? 0 : r.type === "wait" ? Math.min(Math.max(r.ms, 50), POLL_MS) : POLL_MS;
      }
      // Нова підписка в іншій валюті або операція без курсу: перевіряємо раз на хвилину.
      if (Date.now() - ratesCheckedAt > 60_000) {
        ratesCheckedAt = Date.now();
        await updateRates();
        if (await ratesMissing(db)) await recompute(db);
      }
    } catch (e) {
      // Лише тип помилки: текст може містити дані транзакцій.
      console.error("Помилка worker:", e instanceof Error ? e.name : "невідома");
      pause = 10_000;
    }
    if (pause) await sleep(pause);
  }
  process.exit(0);
}

main().catch((e: unknown) => {
  console.error("Worker зупинено:", e instanceof Error ? e.name : "невідома помилка");
  process.exit(1);
});
