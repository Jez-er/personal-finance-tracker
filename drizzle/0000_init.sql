CREATE TYPE "public"."account_kind" AS ENUM('card', 'jar', 'cash');--> statement-breakpoint
CREATE TYPE "public"."allocation_kind" AS ENUM('spend', 'debt', 'repayment', 'saving');--> statement-breakpoint
CREATE TYPE "public"."category_kind" AS ENUM('expense', 'income');--> statement-breakpoint
CREATE TYPE "public"."job_kind" AS ENUM('client_info', 'statement');--> statement-breakpoint
CREATE TYPE "public"."job_reason" AS ENUM('backfill', 'refresh');--> statement-breakpoint
CREATE TYPE "public"."job_status" AS ENUM('pending', 'running', 'done', 'failed');--> statement-breakpoint
CREATE TYPE "public"."planned_status" AS ENUM('pending', 'linked', 'cancelled');--> statement-breakpoint
CREATE TYPE "public"."sub_period" AS ENUM('week', 'month', 'year');--> statement-breakpoint
CREATE TYPE "public"."sub_status" AS ENUM('suggested', 'active', 'paused', 'cancelled', 'rejected');--> statement-breakpoint
CREATE TYPE "public"."tx_source" AS ENUM('bank', 'manual');--> statement-breakpoint
CREATE TYPE "public"."tx_type" AS ENUM('income', 'expense', 'refund', 'internal_transfer', 'savings_in', 'savings_out');--> statement-breakpoint
CREATE TABLE "accounts" (
	"id" text PRIMARY KEY NOT NULL,
	"kind" "account_kind" NOT NULL,
	"title" text NOT NULL,
	"type" text,
	"currency_code" integer NOT NULL,
	"balance" bigint DEFAULT 0 NOT NULL,
	"credit_limit" bigint DEFAULT 0 NOT NULL,
	"masked_pan" text,
	"iban" text,
	"goal" bigint,
	"goal_override" bigint,
	"included" boolean DEFAULT true NOT NULL,
	"is_savings" boolean DEFAULT false NOT NULL,
	"closed" boolean DEFAULT false NOT NULL,
	"synced_to" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "app_settings" (
	"key" text PRIMARY KEY NOT NULL,
	"value" jsonb NOT NULL
);
--> statement-breakpoint
CREATE TABLE "categories" (
	"id" serial PRIMARY KEY NOT NULL,
	"slug" text,
	"name" text NOT NULL,
	"kind" "category_kind" NOT NULL,
	"archived" boolean DEFAULT false NOT NULL,
	CONSTRAINT "categories_slug_unique" UNIQUE("slug")
);
--> statement-breakpoint
CREATE TABLE "debts" (
	"id" serial PRIMARY KEY NOT NULL,
	"account_id" text NOT NULL,
	"reason" text NOT NULL,
	"opened_on" date NOT NULL,
	"due_on" date
);
--> statement-breakpoint
CREATE TABLE "nbu_rates" (
	"currency_code" integer NOT NULL,
	"date" date NOT NULL,
	"rate" numeric(18, 8) NOT NULL,
	CONSTRAINT "nbu_rates_currency_code_date_pk" PRIMARY KEY("currency_code","date")
);
--> statement-breakpoint
CREATE TABLE "planned_withdrawals" (
	"id" serial PRIMARY KEY NOT NULL,
	"account_id" text NOT NULL,
	"amount" bigint NOT NULL,
	"kind" "allocation_kind" NOT NULL,
	"reason" text DEFAULT '' NOT NULL,
	"planned_on" date NOT NULL,
	"due_on" date,
	"status" "planned_status" DEFAULT 'pending' NOT NULL,
	"transaction_id" text,
	CONSTRAINT "planned_amount_positive" CHECK ("planned_withdrawals"."amount" > 0),
	CONSTRAINT "planned_kind" CHECK ("planned_withdrawals"."kind" in ('spend','debt'))
);
--> statement-breakpoint
CREATE TABLE "rate_limits" (
	"method" text PRIMARY KEY NOT NULL,
	"last_request_at" timestamp with time zone NOT NULL
);
--> statement-breakpoint
CREATE TABLE "rules" (
	"id" serial PRIMARY KEY NOT NULL,
	"pattern" text NOT NULL,
	"category_id" integer NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "savings_allocations" (
	"id" serial PRIMARY KEY NOT NULL,
	"transaction_id" text NOT NULL,
	"kind" "allocation_kind" NOT NULL,
	"amount" bigint NOT NULL,
	"debt_id" integer,
	CONSTRAINT "alloc_amount_positive" CHECK ("savings_allocations"."amount" > 0),
	CONSTRAINT "alloc_debt_link" CHECK (("savings_allocations"."kind" in ('debt','repayment')) = ("savings_allocations"."debt_id" is not null))
);
--> statement-breakpoint
CREATE TABLE "subscriptions" (
	"id" serial PRIMARY KEY NOT NULL,
	"name" text NOT NULL,
	"merchant_key" text,
	"amount" bigint NOT NULL,
	"currency_code" integer NOT NULL,
	"period" "sub_period" NOT NULL,
	"next_charge_on" date,
	"last_charge_on" date,
	"previous_amount" bigint,
	"price_changed_on" date,
	"account_id" text,
	"category_id" integer,
	"status" "sub_status" NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "sub_amount_positive" CHECK ("subscriptions"."amount" > 0)
);
--> statement-breakpoint
CREATE TABLE "sync_jobs" (
	"id" serial PRIMARY KEY NOT NULL,
	"kind" "job_kind" NOT NULL,
	"reason" "job_reason" NOT NULL,
	"account_id" text,
	"from_time" timestamp with time zone,
	"to_time" timestamp with time zone,
	"cursor_to" timestamp with time zone,
	"status" "job_status" DEFAULT 'pending' NOT NULL,
	"attempts" integer DEFAULT 0 NOT NULL,
	"next_attempt_at" timestamp with time zone DEFAULT now() NOT NULL,
	"last_error" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"finished_at" timestamp with time zone
);
--> statement-breakpoint
CREATE TABLE "sync_log" (
	"id" serial PRIMARY KEY NOT NULL,
	"at" timestamp with time zone DEFAULT now() NOT NULL,
	"level" text NOT NULL,
	"message" text NOT NULL
);
--> statement-breakpoint
CREATE TABLE "sync_state" (
	"id" integer PRIMARY KEY DEFAULT 1 NOT NULL,
	"token_status" text DEFAULT 'unknown' NOT NULL,
	"last_success_at" timestamp with time zone,
	"last_scheduled_at" timestamp with time zone,
	"heartbeat_at" timestamp with time zone,
	CONSTRAINT "sync_state_single" CHECK ("sync_state"."id" = 1)
);
--> statement-breakpoint
CREATE TABLE "transactions" (
	"id" text PRIMARY KEY NOT NULL,
	"account_id" text NOT NULL,
	"source" "tx_source" DEFAULT 'bank' NOT NULL,
	"time" timestamp with time zone NOT NULL,
	"description" text NOT NULL,
	"mcc" integer DEFAULT 0 NOT NULL,
	"original_mcc" integer,
	"hold" boolean DEFAULT false NOT NULL,
	"amount" bigint NOT NULL,
	"operation_amount" bigint NOT NULL,
	"operation_currency" integer NOT NULL,
	"commission" bigint DEFAULT 0 NOT NULL,
	"cashback" bigint DEFAULT 0 NOT NULL,
	"balance_after" bigint,
	"comment" text,
	"counter_name" text,
	"counter_iban" text,
	"voided_at" timestamp with time zone,
	"rate" numeric(18, 8),
	"rate_date" date,
	"amount_uah" bigint,
	"auto_type" "tx_type" NOT NULL,
	"manual_type" "tx_type",
	"type" "tx_type" GENERATED ALWAYS AS (coalesce(manual_type, auto_type)) STORED NOT NULL,
	"auto_category_id" integer,
	"manual_category_id" integer,
	"note" text,
	"pair_id" text,
	"review_reason" text,
	"review_candidate_id" text,
	"review_dismissed" boolean DEFAULT false NOT NULL
);
--> statement-breakpoint
ALTER TABLE "debts" ADD CONSTRAINT "debts_account_id_accounts_id_fk" FOREIGN KEY ("account_id") REFERENCES "public"."accounts"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "planned_withdrawals" ADD CONSTRAINT "planned_withdrawals_account_id_accounts_id_fk" FOREIGN KEY ("account_id") REFERENCES "public"."accounts"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "planned_withdrawals" ADD CONSTRAINT "planned_withdrawals_transaction_id_transactions_id_fk" FOREIGN KEY ("transaction_id") REFERENCES "public"."transactions"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "rules" ADD CONSTRAINT "rules_category_id_categories_id_fk" FOREIGN KEY ("category_id") REFERENCES "public"."categories"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "savings_allocations" ADD CONSTRAINT "savings_allocations_transaction_id_transactions_id_fk" FOREIGN KEY ("transaction_id") REFERENCES "public"."transactions"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "savings_allocations" ADD CONSTRAINT "savings_allocations_debt_id_debts_id_fk" FOREIGN KEY ("debt_id") REFERENCES "public"."debts"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "subscriptions" ADD CONSTRAINT "subscriptions_account_id_accounts_id_fk" FOREIGN KEY ("account_id") REFERENCES "public"."accounts"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "subscriptions" ADD CONSTRAINT "subscriptions_category_id_categories_id_fk" FOREIGN KEY ("category_id") REFERENCES "public"."categories"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "sync_jobs" ADD CONSTRAINT "sync_jobs_account_id_accounts_id_fk" FOREIGN KEY ("account_id") REFERENCES "public"."accounts"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "transactions" ADD CONSTRAINT "transactions_account_id_accounts_id_fk" FOREIGN KEY ("account_id") REFERENCES "public"."accounts"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "transactions" ADD CONSTRAINT "transactions_auto_category_id_categories_id_fk" FOREIGN KEY ("auto_category_id") REFERENCES "public"."categories"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "transactions" ADD CONSTRAINT "transactions_manual_category_id_categories_id_fk" FOREIGN KEY ("manual_category_id") REFERENCES "public"."categories"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "transactions" ADD CONSTRAINT "transactions_pair_id_transactions_id_fk" FOREIGN KEY ("pair_id") REFERENCES "public"."transactions"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "transactions" ADD CONSTRAINT "transactions_review_candidate_id_transactions_id_fk" FOREIGN KEY ("review_candidate_id") REFERENCES "public"."transactions"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "alloc_tx_idx" ON "savings_allocations" USING btree ("transaction_id");--> statement-breakpoint
CREATE INDEX "alloc_debt_idx" ON "savings_allocations" USING btree ("debt_id");--> statement-breakpoint
CREATE INDEX "jobs_pick_idx" ON "sync_jobs" USING btree ("status","next_attempt_at");--> statement-breakpoint
CREATE UNIQUE INDEX "jobs_backfill_uq" ON "sync_jobs" USING btree ("account_id","from_time") WHERE "sync_jobs"."reason" = 'backfill';--> statement-breakpoint
CREATE INDEX "tx_time_idx" ON "transactions" USING btree ("time");--> statement-breakpoint
CREATE INDEX "tx_account_time_idx" ON "transactions" USING btree ("account_id","time");--> statement-breakpoint
CREATE INDEX "tx_type_time_idx" ON "transactions" USING btree ("type","time");