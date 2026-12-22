import { ArrowDown, ArrowUp, ChevronLeft, ChevronRight } from "lucide-react";
import Link from "next/link";
import { BarList } from "@/components/bar-list";
import { BalanceChart, FlowChart, WeekdayChart } from "@/components/charts";
import { Empty, Panel, Stat } from "@/components/common";
import { Button } from "@/components/ui/button";
import { getDb } from "@/db/client";
import { formatMoney } from "@/lib/money";
import { addDays, formatDate, formatShortDate, getPeriod, isLocalDate, localDate, periodLabel, shiftDate, shiftPeriod, type PeriodKind } from "@/lib/time";
import { cn } from "@/lib/utils";
import { plural } from "@/lib/labels";
import { overview } from "@/server/overview";
import { savingsState } from "@/server/savings";
import { countReview, type RawParams } from "@/server/transactions";
import { isDueSoon } from "@/domain/savings";

export const dynamic = "force-dynamic";
const KINDS: [PeriodKind, string][] = [["day", "День"], ["week", "Тиждень"], ["month", "Місяць"], ["year", "Рік"]];
const DAYS = ["понеділок", "вівторок", "середа", "четвер", "п'ятниця", "субота", "неділя"];
const DAYS_SHORT = ["Пн", "Вт", "Ср", "Чт", "Пт", "Сб", "Нд"];
const MONTHS = ["січ", "лют", "бер", "кві", "тра", "чер", "лип", "сер", "вер", "жов", "лис", "гру"];

function Delta({ now, before, goodUp, show }: { now: number; before: number; goodUp: boolean; show: boolean }) {
  if (!show) return <>немає даних для порівняння</>;
  const diff = now - before;
  if (diff === 0) return <>без змін</>;
  const Icon = diff > 0 ? ArrowUp : ArrowDown;
  const share = before > 0 ? Math.abs(Math.round((diff / before) * 100)) : 0;
  const pct = share ? ` (${diff > 0 ? "+" : "−"}${share}%)` : "";
  return (
    <span className="inline-flex flex-wrap items-center gap-x-1">
      <span className={cn("inline-flex items-center gap-0.5", diff > 0 === goodUp ? "text-good" : "text-critical")}><Icon className="size-3" aria-hidden />{formatMoney(diff, 980, { sign: "always", decimals: false })}{pct}</span>
    </span>
  );
}

export default async function OverviewPage({ searchParams }: { searchParams: Promise<RawParams> }) {
  const sp = await searchParams;
  const now = new Date();
  const today = localDate(now);
  const kind = KINDS.find(([k]) => k === sp.period)?.[0] ?? "month";
  const raw = typeof sp.date === "string" && isLocalDate(sp.date) ? sp.date : today;
  const period = getPeriod(kind, raw > today ? today : raw);
  const db = getDb();
  const [o, savings, review] = await Promise.all([overview(db, period, now), savingsState(db, today), countReview(db)]);
  const prev = shiftPeriod(period, -1);
  const isCurrent = period.end > now;
  const last = addDays(shiftDate(kind, period.date, 1), -1);
  const until = o.ranges.partial ? today : last;
  const drill = (p: Record<string, string>) => `/transactions?${new URLSearchParams({ counted: "1", ...p })}`;
  const range = { from: period.date, to: until };
  const url = (k: PeriodKind, date: string) => `/?${new URLSearchParams({ period: k, date })}`;
  const debts = savings.debts.filter((d) => d.status === "overdue" || (d.status !== "repaid" && isDueSoon(d.dueOn, today)));
  const categorySum = o.categories.reduce((s, c) => s + c.amount, 0);
  const share = o.current.savedShare, sharePrev = o.previous.savedShare;

  const flow = o.flow.map((b) => {
    const day = kind === "day" ? null : b.key;
    const label = kind === "day" ? b.key : kind === "year" ? MONTHS[Number(b.key.slice(5, 7)) - 1]! : kind === "week" ? `${DAYS_SHORT[o.flow.indexOf(b)]}` : String(Number(b.key.slice(8)));
    const full = kind === "day" ? `${formatShortDate(period.date)}, ${b.key}` : kind === "year" ? periodLabel(getPeriod("month", b.key)) : formatDate(b.key);
    const href = kind === "day" ? drill({ hour: String(b.start.getTime() / 1000) }) : kind === "year" ? drill({ from: day!, to: addDays(shiftDate("month", day!, 1), -1) }) : drill({ from: day!, to: day! });
    return { label, full, income: b.income, expense: b.expense, href };
  });
  const balance = o.balance.map((b) => ({
    label: kind === "day" ? b.key : kind === "year" ? MONTHS[Number(b.key.slice(5, 7)) - 1]! : kind === "month" ? String(Number(b.key.slice(8))) : formatShortDate(b.key),
    full: kind === "day" ? `${formatShortDate(period.date)}, ${b.key}` : formatDate(b.key), value: b.value,
  }));

  return (
    <>
      <h1 className="sr-only">Огляд</h1>
      <div className="mb-6 flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-1">
          <Button asChild variant="outline" size="icon"><Link href={url(kind, prev.date)} aria-label="Попередній період"><ChevronLeft /></Link></Button>
          <p className="min-w-44 px-2 text-center font-medium">{periodLabel(period)}</p>
          {isCurrent ? <Button variant="outline" size="icon" disabled aria-label="Наступний період"><ChevronRight /></Button>
            : <Button asChild variant="outline" size="icon"><Link href={url(kind, shiftPeriod(period, 1).date)} aria-label="Наступний період"><ChevronRight /></Link></Button>}
          {!isCurrent && <Button asChild variant="ghost" size="sm"><Link href={url(kind, today)}>Сьогодні</Link></Button>}
        </div>
        <div role="group" aria-label="Період" className="flex rounded-lg bg-muted p-1">
          {KINDS.map(([k, label]) => (
            <Link key={k} href={url(k, isCurrent ? today : period.date)} aria-current={k === kind ? "true" : undefined}
              className={cn("rounded-md px-3 py-1.5 text-sm text-muted-foreground", k === kind && "bg-card font-medium text-foreground shadow-xs")}>{label}</Link>
          ))}
        </div>
      </div>

      {(debts.length > 0 || savings.pending.length > 0 || review > 0) && (
        <ul className="mb-6 divide-y rounded-xl border bg-card text-sm">
          {debts.map((d) => <li key={d.id}><Link href="/savings#debts" className="flex justify-between gap-3 px-4 py-3 hover:bg-muted"><span>{d.status === "overdue" ? "Прострочений борг банці" : "Скоро термін повернення"}: {d.reason}, {formatDate(d.dueOn!)}</span><span className="whitespace-nowrap">{formatMoney(d.remaining)}</span></Link></li>)}
          {savings.pending.length > 0 && <li><Link href="/savings" className="block px-4 py-3 hover:bg-muted">{savings.pending.length} {plural(savings.pending.length, "рух банки чекає", "рухи банки чекають", "рухів банки чекають")} на ваш розбір</Link></li>}
          {review > 0 && <li><Link href="/transactions?review=1" className="block px-4 py-3 hover:bg-muted">{review} {plural(review, "операція потребує", "операції потребують", "операцій потребують")} перевірки</Link></li>}
        </ul>
      )}

      {!o.hasAny ? <Panel><Empty title="Операцій ще немає">Вони з&apos;являться після синхронізації з монобанком. Готівкові операції можна <Link className="underline" href="/transactions">додати вручну</Link>.</Empty></Panel> : <>
        <div className="mb-2 grid grid-cols-2 gap-3 lg:grid-cols-3">
          <Stat label="Доходи" value={formatMoney(o.current.income, 980, { sign: "always" })}><Delta now={o.current.income} before={o.previous.income} goodUp show={o.hasPrevious} /></Stat>
          <Stat label="Витрати" value={formatMoney(-o.current.expense, 980, { sign: "always" })}><Delta now={o.current.expense} before={o.previous.expense} goodUp={false} show={o.hasPrevious} /></Stat>
          <Stat label="Різниця" value={formatMoney(o.current.net, 980, { sign: "always" })}><Delta now={o.current.net} before={o.previous.net} goodUp show={o.hasPrevious} /></Stat>
          <Stat label="Витрати на день" value={formatMoney(o.current.perDay)}><Delta now={o.current.perDay} before={o.previous.perDay} goodUp={false} show={o.hasPrevious} /></Stat>
          <Stat label="Відкладено з доходу" value={share === null ? "—" : `${Math.round(share * 100)}%`}>
            {formatMoney(o.current.saved, 980, { decimals: false })}{o.hasPrevious && sharePrev !== null && <> · було {Math.round(sharePrev * 100)}%</>}
          </Stat>
          <Stat label={isCurrent ? "Власні кошти зараз" : "Власні кошти на кінець періоду"} value={formatMoney(o.balanceNow)}>
            <Delta now={o.balanceNow} before={o.balancePrev} goodUp show={o.hasPrevious} />{o.inSavings > 0 && <div>у накопиченнях {formatMoney(o.inSavings, 980, { decimals: false })}</div>}
          </Stat>
        </div>
        <p className="mb-6 text-xs text-muted-foreground">
          {o.ranges.partial ? `Період ще триває, тому порівнюємо з такою самою частиною попереднього: ${periodLabel(prev)}.` : `Порівняння з попереднім періодом: ${periodLabel(prev)}.`}
        </p>

        {o.empty ? <Panel><Empty title="За цей період операцій немає">Оберіть інший період кнопками вгорі.</Empty></Panel> : (
          <div className="grid gap-4 lg:grid-cols-2">
            <FlowChart data={flow} />
            <Panel title="Витрати за категоріями" hint={categorySum > o.current.expense ? "Без категорій, у яких повернень більше, ніж витрат" : undefined}>
              {o.categories.length ? <BarList total={categorySum} rows={o.categories.map((c) => ({ key: String(c.categoryId), name: c.name, amount: c.amount, href: drill({ ...range, type: "spending", category: String(c.categoryId ?? "none") }) }))} /> : <Empty title="Витрат немає" />}
            </Panel>
            <Panel title="Найбільші продавці">
              {o.merchants.length ? <BarList rows={o.merchants.map((m) => ({ key: m.name, name: m.name, note: `${m.count} ${plural(m.count, "операція", "операції", "операцій")}`, amount: m.amount, href: drill({ ...range, type: "spending", q: m.name }) }))} /> : <Empty title="Витрат немає" />}
            </Panel>
            <BalanceChart data={balance} title="Зміна балансу" hint="Власні кошти на всіх врахованих рахунках" className={o.weekdays ? "" : "lg:col-span-2"} />
            {o.weekdays && <WeekdayChart data={o.weekdays.map((v, i) => ({ label: DAYS_SHORT[i]!, full: DAYS[i]!, value: v, href: drill({ ...range, type: "spending", weekday: String(i) }) }))} />}
          </div>
        )}
      </>}
    </>
  );
}
