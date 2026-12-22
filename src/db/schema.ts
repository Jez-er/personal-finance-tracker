import { sql } from "drizzle-orm";
import {
  bigint, boolean, check, date, index, integer, jsonb, numeric, pgEnum, pgTable,
  primaryKey, serial, text, timestamp, uniqueIndex, type AnyPgColumn,
} from "drizzle-orm/pg-core";

// Усі гроші — цілі числа в мінімальних одиницях валюти рахунку (копійках).
const money = (name: string) => bigint(name, { mode: "number" });
const ts = (name: string) => timestamp(name, { withTimezone: true, mode: "date" });

export const accountKind = pgEnum("account_kind", ["card", "jar", "cash"]);
export const txType = pgEnum("tx_type", [
  "income", "expense", "refund", "internal_transfer", "savings_in", "savings_out",
]);
export const txSource = pgEnum("tx_source", ["bank", "manual"]);
export const categoryKind = pgEnum("category_kind", ["expense", "income"]);
export const allocationKind = pgEnum("allocation_kind", ["spend", "debt", "repayment", "saving"]);
export const plannedStatus = pgEnum("planned_status", ["pending", "linked", "cancelled"]);
export const subPeriod = pgEnum("sub_period", ["week", "month", "year"]);
export const subStatus = pgEnum("sub_status", ["suggested", "active", "paused", "cancelled", "rejected"]);
export const jobKind = pgEnum("job_kind", ["client_info", "statement"]);
export const jobReason = pgEnum("job_reason", ["backfill", "refresh"]);
export const jobStatus = pgEnum("job_status", ["pending", "running", "done", "failed"]);

export const accounts = pgTable("accounts", {
  id: text("id").primaryKey(),
  kind: accountKind("kind").notNull(),
  title: text("title").notNull(),
  type: text("type"),
  currencyCode: integer("currency_code").notNull(),
  balance: money("balance").notNull().default(0),
  creditLimit: money("credit_limit").notNull().default(0),
  maskedPan: text("masked_pan"),
  iban: text("iban"),
  /** Ціль із монобанку. */
  goal: money("goal"),
  /** Ціль, задана користувачем: має пріоритет над goal. */
  goalOverride: money("goal_override"),
  included: boolean("included").notNull().default(true),
  isSavings: boolean("is_savings").notNull().default(false),
  /** Рахунок зник із client-info (закритий). */
  closed: boolean("closed").notNull().default(false),
  /** До якого моменту виписка прочитана повністю. */
  syncedTo: ts("synced_to"),
  createdAt: ts("created_at").notNull().defaultNow(),
});

export const categories = pgTable("categories", {
  id: serial("id").primaryKey(),
  slug: text("slug").unique(),
  name: text("name").notNull(),
  kind: categoryKind("kind").notNull(),
  archived: boolean("archived").notNull().default(false),
});

export const rules = pgTable("rules", {
  id: serial("id").primaryKey(),
  pattern: text("pattern").notNull(),
  categoryId: integer("category_id").notNull().references(() => categories.id, { onDelete: "cascade" }),
  createdAt: ts("created_at").notNull().defaultNow(),
});

export const transactions = pgTable("transactions", {
  id: text("id").primaryKey(),
  accountId: text("account_id").notNull().references(() => accounts.id),
  source: txSource("source").notNull().default("bank"),
  time: ts("time").notNull(),
  description: text("description").notNull(),
  mcc: integer("mcc").notNull().default(0),
  originalMcc: integer("original_mcc"),
  hold: boolean("hold").notNull().default(false),
  amount: money("amount").notNull(),
  operationAmount: money("operation_amount").notNull(),
  operationCurrency: integer("operation_currency").notNull(),
  commission: money("commission").notNull().default(0),
  cashback: money("cashback").notNull().default(0),
  balanceAfter: money("balance_after"),
  comment: text("comment"),
  counterName: text("counter_name"),
  counterIban: text("counter_iban"),
  /** Утримання, яке зникло з виписки: не входить у підсумки. */
  voidedAt: ts("voided_at"),

  // Курс НБУ на дату операції: гривень за одиницю валюти рахунку.
  rate: numeric("rate", { precision: 18, scale: 8 }),
  rateDate: date("rate_date"),
  amountUah: money("amount_uah"),

  // Автоматичні значення може переписувати синхронізація, ручні — ніколи.
  autoType: txType("auto_type").notNull(),
  manualType: txType("manual_type"),
  type: txType("type").notNull().generatedAlwaysAs(sql`coalesce(manual_type, auto_type)`),
  autoCategoryId: integer("auto_category_id").references(() => categories.id, { onDelete: "set null" }),
  manualCategoryId: integer("manual_category_id").references(() => categories.id, { onDelete: "set null" }),
  note: text("note"),

  pairId: text("pair_id").references((): AnyPgColumn => transactions.id, { onDelete: "set null" }),
  reviewReason: text("review_reason"),
  reviewCandidateId: text("review_candidate_id").references((): AnyPgColumn => transactions.id, { onDelete: "set null" }),
  reviewDismissed: boolean("review_dismissed").notNull().default(false),
}, (t) => [
  index("tx_time_idx").on(t.time),
  index("tx_account_time_idx").on(t.accountId, t.time),
  index("tx_type_time_idx").on(t.type, t.time),
]);

export const nbuRates = pgTable("nbu_rates", {
  currencyCode: integer("currency_code").notNull(),
  date: date("date").notNull(),
  rate: numeric("rate", { precision: 18, scale: 8 }).notNull(),
}, (t) => [primaryKey({ columns: [t.currencyCode, t.date] })]);

export const debts = pgTable("debts", {
  id: serial("id").primaryKey(),
  accountId: text("account_id").notNull().references(() => accounts.id),
  reason: text("reason").notNull(),
  openedOn: date("opened_on").notNull(),
  dueOn: date("due_on"),
});

/** Розподіл одного руху банки. Сума розподілів не перевищує |amount| транзакції. */
export const savingsAllocations = pgTable("savings_allocations", {
  id: serial("id").primaryKey(),
  transactionId: text("transaction_id").notNull().references(() => transactions.id, { onDelete: "cascade" }),
  kind: allocationKind("kind").notNull(),
  amount: money("amount").notNull(),
  debtId: integer("debt_id").references(() => debts.id, { onDelete: "cascade" }),
}, (t) => [
  index("alloc_tx_idx").on(t.transactionId),
  index("alloc_debt_idx").on(t.debtId),
  check("alloc_amount_positive", sql`${t.amount} > 0`),
  check("alloc_debt_link", sql`(${t.kind} in ('debt','repayment')) = (${t.debtId} is not null)`),
]);

export const plannedWithdrawals = pgTable("planned_withdrawals", {
  id: serial("id").primaryKey(),
  accountId: text("account_id").notNull().references(() => accounts.id),
  amount: money("amount").notNull(),
  kind: allocationKind("kind").notNull(),
  reason: text("reason").notNull().default(""),
  plannedOn: date("planned_on").notNull(),
  dueOn: date("due_on"),
  status: plannedStatus("status").notNull().default("pending"),
  transactionId: text("transaction_id").references(() => transactions.id, { onDelete: "set null" }),
}, (t) => [
  check("planned_amount_positive", sql`${t.amount} > 0`),
  check("planned_kind", sql`${t.kind} in ('spend','debt')`),
]);

export const subscriptions = pgTable("subscriptions", {
  id: serial("id").primaryKey(),
  name: text("name").notNull(),
  /** Нормалізований опис продавця; порожній у ручних без прив'язки. */
  merchantKey: text("merchant_key"),
  amount: money("amount").notNull(),
  currencyCode: integer("currency_code").notNull(),
  period: subPeriod("period").notNull(),
  nextChargeOn: date("next_charge_on"),
  lastChargeOn: date("last_charge_on"),
  previousAmount: money("previous_amount"),
  priceChangedOn: date("price_changed_on"),
  accountId: text("account_id").references(() => accounts.id),
  categoryId: integer("category_id").references(() => categories.id, { onDelete: "set null" }),
  status: subStatus("status").notNull(),
  createdAt: ts("created_at").notNull().defaultNow(),
}, (t) => [check("sub_amount_positive", sql`${t.amount} > 0`)]);

export const syncJobs = pgTable("sync_jobs", {
  id: serial("id").primaryKey(),
  kind: jobKind("kind").notNull(),
  reason: jobReason("reason").notNull(),
  accountId: text("account_id").references(() => accounts.id, { onDelete: "cascade" }),
  from: ts("from_time"),
  to: ts("to_time"),
  /** Курсор пагінації: верхня межа наступного запиту. */
  cursorTo: ts("cursor_to"),
  status: jobStatus("status").notNull().default("pending"),
  attempts: integer("attempts").notNull().default(0),
  nextAttemptAt: ts("next_attempt_at").notNull().defaultNow(),
  lastError: text("last_error"),
  createdAt: ts("created_at").notNull().defaultNow(),
  finishedAt: ts("finished_at"),
}, (t) => [
  index("jobs_pick_idx").on(t.status, t.nextAttemptAt),
  uniqueIndex("jobs_backfill_uq").on(t.accountId, t.from).where(sql`${t.reason} = 'backfill'`),
]);

/** Час останнього запиту переживає перезапуск, щоб не порушити ліміт банку. */
export const rateLimits = pgTable("rate_limits", {
  method: text("method").primaryKey(),
  lastRequestAt: ts("last_request_at").notNull(),
});

export const syncState = pgTable("sync_state", {
  id: integer("id").primaryKey().default(1),
  tokenStatus: text("token_status").notNull().default("unknown"),
  lastSuccessAt: ts("last_success_at"),
  lastScheduledAt: ts("last_scheduled_at"),
  heartbeatAt: ts("heartbeat_at"),
}, (t) => [check("sync_state_single", sql`${t.id} = 1`)]);

export const syncLog = pgTable("sync_log", {
  id: serial("id").primaryKey(),
  at: ts("at").notNull().defaultNow(),
  level: text("level").notNull(),
  message: text("message").notNull(),
});

export const appSettings = pgTable("app_settings", {
  key: text("key").primaryKey(),
  value: jsonb("value").notNull(),
});
