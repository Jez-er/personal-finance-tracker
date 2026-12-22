import { asc, eq, isNull, sql } from "drizzle-orm";
import type { Db } from "@/db/client";
import { accounts, categories, nbuRates, rules, transactions } from "@/db/schema";
import { classifyAll } from "@/domain/classify";
import { convertMinor, UAH } from "@/lib/money";
import { addDays, localDate, type LocalDate } from "@/lib/time";

/** Пошук курсу: точна дата або найближча попередня, якщо пізніші курси вже відомі (вихідні). */
export class RateBook {
  private byCurrency = new Map<number, { dates: Map<LocalDate, string>; last: LocalDate; lastRate: string }>();

  constructor(rows: { currencyCode: number; date: LocalDate; rate: string }[]) {
    for (const r of rows) {
      let e = this.byCurrency.get(r.currencyCode);
      if (!e) this.byCurrency.set(r.currencyCode, (e = { dates: new Map(), last: r.date, lastRate: r.rate }));
      e.dates.set(r.date, r.rate);
      if (r.date >= e.last) { e.last = r.date; e.lastRate = r.rate; }
    }
  }

  at(currency: number, date: LocalDate): { rate: string; date: LocalDate } | null {
    if (currency === UAH) return { rate: "1", date };
    const e = this.byCurrency.get(currency);
    if (!e) return null;
    for (let i = 0; i <= 7; i++) {
      const d = addDays(date, -i);
      const rate = e.dates.get(d);
      if (rate && (i === 0 || e.last > date)) return { rate, date: d };
    }
    return null;
  }

  /** Для балансів і підписок: курс на дату або останній відомий. */
  nearest(currency: number, date: LocalDate): string | null {
    return this.at(currency, date)?.rate ?? this.byCurrency.get(currency)?.lastRate ?? null;
  }
}

export async function loadRates(db: Db): Promise<RateBook> {
  return new RateBook(await db.select().from(nbuRates));
}

/**
 * Повністю перераховує автоматичні поля: тип, категорію, пари переказів, гривневу суму.
 * Ручні поля не чіпає. Обсяг даних одного користувача дозволяє робити це цілком.
 */
export async function recompute(db: Db): Promise<number> {
  return db.transaction(async (trx) => {
    await trx.execute(sql`select pg_advisory_xact_lock(727402)`);
    const accs = await trx.select().from(accounts);
    const cats = await trx.select().from(categories);
    const ruleRows = await trx.select().from(rules).orderBy(asc(rules.id));
    const txs = await trx.select().from(transactions).where(isNull(transactions.voidedAt));
    const rates = await loadRates(trx as unknown as Db);
    const currency = new Map(accs.map((a) => [a.id, a.currencyCode]));
    const result = classifyAll(txs, accs, ruleRows, cats);
    let changed = 0;
    for (const tx of txs) {
      const c = result.get(tx.id)!;
      let { rate, rateDate, amountUah } = tx;
      if (rate === null) {
        const found = rates.at(currency.get(tx.accountId)!, localDate(tx.time));
        if (found) { rate = found.rate; rateDate = found.date; }
      }
      amountUah = rate === null ? null : convertMinor(tx.amount, rate);
      if (
        c.autoType === tx.autoType && c.autoCategoryId === tx.autoCategoryId && c.pairId === tx.pairId &&
        c.reviewReason === tx.reviewReason && c.reviewCandidateId === tx.reviewCandidateId &&
        amountUah === tx.amountUah && rate === tx.rate
      ) continue;
      changed++;
      await trx.update(transactions).set({ ...c, rate, rateDate, amountUah }).where(eq(transactions.id, tx.id));
    }
    // Готівковий баланс — це сума ручних операцій.
    await trx.update(accounts).set({
      balance: sql`coalesce((select sum(t.amount) from transactions t where t.account_id = ${accounts.id} and t.voided_at is null), 0)`,
    }).where(eq(accounts.kind, "cash"));
    return changed;
  });
}
