import { Download, X } from "lucide-react";
import type { Metadata } from "next";
import Link from "next/link";
import { asc } from "drizzle-orm";
import { Amount, Empty, Field, PageHeader, Panel } from "@/components/common";
import { FilterBox } from "@/components/filter-box";
import { ReviewButtons } from "@/components/review-buttons";
import { CashDialog, TxDialog, type EditableTx } from "@/components/tx-dialogs";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { NativeSelect, NativeSelectOption as Opt } from "@/components/ui/native-select";
import { getDb } from "@/db/client";
import { accounts, categories } from "@/db/schema";
import { TX_TYPE_LABELS, TX_TYPES } from "@/domain/types";
import { accountLabel, plural } from "@/lib/labels";
import { formatMoney, UAH } from "@/lib/money";
import { formatDate, formatDateTime, formatTime, localDate } from "@/lib/time";
import { cn } from "@/lib/utils";
import { countReview, listReview, listTransactions, parseFilters, type RawParams, type TxRow } from "@/server/transactions";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Транзакції" };
const DAYS = ["понеділок", "вівторок", "середа", "четвер", "п'ятниця", "субота", "неділя"];
const REASONS: Record<string, string> = {
  weak: "Однакова сума й близький час. Можливо, це переказ між вашими рахунками.",
  ambiguous: "Схожа операція вже має пару. Перевірте, чи ця теж між своїми.",
  jar_unpaired: "Схоже на рух банки, але другої частини не знайдено.",
};
const label = (t: TxRow) => accountLabel({ title: t.accountTitle, currencyCode: t.currency, maskedPan: t.maskedPan, kind: t.accountKind });

export default async function TransactionsPage({ searchParams }: { searchParams: Promise<RawParams> }) {
  const sp = await searchParams;
  const db = getDb();
  const reviewMode = sp.review === "1";
  const f = parseFilters(sp);
  const [accs, cats, reviewCount] = await Promise.all([db.select().from(accounts).orderBy(asc(accounts.kind), asc(accounts.title)), db.select().from(categories).orderBy(asc(categories.kind), asc(categories.name)), countReview(db)]);

  const params = new URLSearchParams();
  for (const [k, v] of Object.entries(sp)) if (typeof v === "string" && v && k !== "page" && k !== "review") params.set(k, v);
  const link = (extra: Record<string, string | null>) => {
    const p = new URLSearchParams(params);
    for (const [k, v] of Object.entries(extra)) if (v === null) p.delete(k); else p.set(k, v);
    return `/transactions${p.size ? `?${p}` : ""}`;
  };

  return (
    <>
      <PageHeader title="Транзакції">
        <Button asChild variant="outline"><a href={`/api/export${params.size ? `?${params}` : ""}`} download><Download />CSV</a></Button>
        <CashDialog categories={cats} today={localDate(new Date())} />
      </PageHeader>
      <div role="group" aria-label="Список" className="mb-4 flex w-fit rounded-lg bg-muted p-1 text-sm">
        <Link href="/transactions" aria-current={!reviewMode ? "true" : undefined} className={cn("rounded-md px-3 py-1.5 text-muted-foreground", !reviewMode && "bg-card font-medium text-foreground shadow-xs")}>Усі</Link>
        <Link href="/transactions?review=1" aria-current={reviewMode ? "true" : undefined} className={cn("rounded-md px-3 py-1.5 text-muted-foreground", reviewMode && "bg-card font-medium text-foreground shadow-xs")}>Потребує перевірки{reviewCount > 0 && ` (${reviewCount})`}</Link>
      </div>
      {reviewMode ? <Review /> : <List />}
    </>
  );

  async function Review() {
    const items = await listReview(db);
    if (!items.length) return <Panel><Empty title="Усе перевірено">Сумнівні перекази між рахунками з&apos;являться тут.</Empty></Panel>;
    return (
      <ul className="space-y-3">
        {items.map(({ tx, other, reason }) => (
          <li key={tx.id} className="rounded-xl border bg-card p-4">
            <p className="mb-3 text-sm text-muted-foreground">{REASONS[reason]}</p>
            {[tx, other].filter((t) => t !== null).map((t) => (
              <div key={t.id} className="mb-2 flex justify-between gap-3 text-sm">
                <span className="min-w-0"><span className="block truncate font-medium">{t.description}</span><span className="text-muted-foreground">{label(t)} · {formatDateTime(t.time)}</span></span>
                <Amount value={t.amount} currency={t.currency} type={t.type} />
              </div>
            ))}
            <div className="mt-3"><ReviewButtons ids={other ? [tx.id, other.id] : [tx.id]} /></div>
          </li>
        ))}
      </ul>
    );
  }

  async function List() {
    const { rows, count, income, expense, page, pages } = await listTransactions(db, f);
    const extra = [
      f.hour && { k: "hour", text: `Година: ${formatDateTime(new Date(f.hour * 1000))}` },
      f.weekday !== undefined && { k: "weekday", text: `День тижня: ${DAYS[f.weekday]}` },
      f.type === "spending" && { k: "type", text: "Витрати й повернення" },
      f.counted && { k: "counted", text: "Лише враховані рахунки" },
    ].filter((x) => !!x);
    const catName = new Map(cats.map((c) => [c.id, c.name]));
    const days = Map.groupBy(rows, (r) => localDate(r.time));
    const editable = (t: TxRow): EditableTx => ({
      id: t.id, description: t.description, positive: t.amount > 0, type: t.type, autoType: t.autoType, manualType: t.manualType, manualCategoryId: t.manualCategoryId,
      autoCategoryName: t.manualCategoryId ? null : t.categoryName, note: t.note ?? "", manual: t.source === "manual",
      details: [formatMoney(t.amount, t.currency, { sign: "always" }), `${formatDate(localDate(t.time))}, ${formatTime(t.time)}`, label(t), t.mcc ? `MCC ${t.mcc}` : "", t.currency !== UAH && t.rate ? `курс НБУ ${Number(t.rate).toLocaleString("uk-UA", { maximumFractionDigits: 4 })}` : "", t.comment ?? ""].filter(Boolean).join(" · "),
    });
    return (
      <>
        <FilterBox key={params.toString()} active={params.size > 0}><form className="mb-4 grid grid-cols-2 gap-3 rounded-xl border bg-card p-4 md:grid-cols-4" action="/transactions">
          {extra.map((x) => <input key={x.k} type="hidden" name={x.k} value={params.get(x.k)!} />)}
          <Field label="Пошук" htmlFor="q" className="col-span-2 md:col-span-1"><Input id="q" name="q" type="search" defaultValue={f.q} placeholder="Опис, нотатка" /></Field>
          <Field label="З дати" htmlFor="from"><Input id="from" name="from" type="date" defaultValue={f.from} /></Field>
          <Field label="До дати" htmlFor="to"><Input id="to" name="to" type="date" defaultValue={f.to} /></Field>
          <Field label="Рахунок" htmlFor="account"><NativeSelect id="account" name="account" className="w-full" defaultValue={f.account ?? ""}><Opt value="">Усі</Opt>{accs.map((a) => <Opt key={a.id} value={a.id}>{accountLabel(a)}</Opt>)}</NativeSelect></Field>
          <Field label="Категорія" htmlFor="category"><NativeSelect id="category" name="category" className="w-full" defaultValue={String(f.category ?? "")}><Opt value="">Усі</Opt><Opt value="none">Без категорії</Opt>{cats.map((c) => <Opt key={c.id} value={c.id}>{c.name}</Opt>)}</NativeSelect></Field>
          {f.type !== "spending" && <Field label="Тип" htmlFor="type"><NativeSelect id="type" name="type" className="w-full" defaultValue={f.type ?? ""}><Opt value="">Усі</Opt>{TX_TYPES.map((t) => <Opt key={t} value={t}>{TX_TYPE_LABELS[t]}</Opt>)}</NativeSelect></Field>}
          <Field label="Сума від, ₴" htmlFor="min"><Input id="min" name="min" inputMode="decimal" defaultValue={params.get("min") ?? ""} /></Field>
          <Field label="Сума до, ₴" htmlFor="max"><Input id="max" name="max" inputMode="decimal" defaultValue={params.get("max") ?? ""} /></Field>
          <div className="col-span-2 flex flex-wrap items-center gap-2 md:col-span-4">
            <Button type="submit">Застосувати</Button>
            {params.size > 0 && <Button asChild variant="ghost"><Link href="/transactions">Скинути</Link></Button>}
            {extra.map((x) => <Link key={x.k} href={link({ [x.k]: null })} className="inline-flex items-center gap-1 rounded-full bg-muted px-3 py-1 text-sm" aria-label={`Прибрати фільтр: ${x.text}`}>{x.text}<X className="size-3" aria-hidden /></Link>)}
          </div>
        </form></FilterBox>
        <p className="mb-3 text-sm text-muted-foreground">{count} {plural(count, "операція", "операції", "операцій")} · доходи {formatMoney(income, UAH, { sign: "always" })} · витрати {formatMoney(-expense, UAH, { sign: "always" })}</p>
        {!rows.length ? <Panel><Empty title="Нічого не знайдено">{params.size ? "Спробуйте змінити або скинути фільтри." : "Операції з'являться після синхронізації."}</Empty></Panel> : (
          <div className="overflow-hidden rounded-xl border bg-card">
            {[...days].map(([day, list]) => (
              <section key={day}>
                <h2 className="border-b bg-muted px-4 py-2 text-xs text-muted-foreground">{formatDate(day)}</h2>
                <ul className="divide-y border-b last:border-b-0">
                  {list.map((t) => (
                    <li key={t.id}>
                      <TxDialog tx={editable(t)} categories={cats}>
                        <button type="button" className="grid w-full grid-cols-[1fr_auto] items-center gap-x-4 px-4 py-3 text-left text-sm hover:bg-muted/60 md:grid-cols-[1fr_170px_190px_140px]">
                          <span className="min-w-0">
                            <span className="block truncate font-medium">{t.description || "Без опису"}</span>
                            <span className="block truncate text-xs text-muted-foreground">{formatTime(t.time)}{t.hold && " · ще не проведено"}{t.note && ` · ${t.note}`}<span className="md:hidden"> · {t.categoryName ?? TX_TYPE_LABELS[t.type]}</span></span>
                          </span>
                          <span className="hidden min-w-0 items-center gap-2 md:flex"><Badge variant="secondary" className="font-normal">{TX_TYPE_LABELS[t.type]}</Badge></span>
                          <span className="hidden min-w-0 md:block"><span className="block truncate">{t.categoryId ? catName.get(t.categoryId) : "—"}</span><span className="block truncate text-xs text-muted-foreground">{label(t)}</span></span>
                          <span className="text-right"><Amount value={t.amount} currency={t.currency} type={t.type} className="font-medium" />
                            {t.currency !== UAH ? <span className="block text-xs text-muted-foreground">{t.amountUah === null ? "курс ще не отримано" : formatMoney(t.amountUah)}</span> : t.operationCurrency !== UAH && <span className="block text-xs text-muted-foreground">{formatMoney(t.operationAmount, t.operationCurrency)}</span>}
                          </span>
                        </button>
                      </TxDialog>
                    </li>
                  ))}
                </ul>
              </section>
            ))}
          </div>
        )}
        {pages > 1 && (
          <nav aria-label="Сторінки" className="mt-4 flex items-center justify-center gap-3 text-sm">
            {page > 1 ? <Button asChild variant="outline" size="sm"><Link href={link({ page: String(page - 1) })}>Назад</Link></Button> : <Button variant="outline" size="sm" disabled>Назад</Button>}
            <span>{page} з {pages}</span>
            {page < pages ? <Button asChild variant="outline" size="sm"><Link href={link({ page: String(page + 1) })}>Далі</Link></Button> : <Button variant="outline" size="sm" disabled>Далі</Button>}
          </nav>
        )}
      </>
    );
  }
}
