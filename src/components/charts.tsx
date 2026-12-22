"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { Area, AreaChart, Bar, BarChart, CartesianGrid, ReferenceLine, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import { Button } from "@/components/ui/button";
import { formatCompact, formatMoney } from "@/lib/money";
import { Panel } from "./common";

export interface FlowPoint { label: string; full: string; income: number; expense: number; href: string }
export interface ValuePoint { label: string; full: string; value: number; href?: string }

const axis = { stroke: "var(--axis)", tick: { fill: "var(--muted-foreground)", fontSize: 12 }, tickLine: false } as const;
const grid = <CartesianGrid vertical={false} stroke="var(--grid)" />;

/** Кожен графік має табличний вигляд: ті самі дані без кольору й наведення. */
function ChartPanel({ title, hint, table, children, className }: { title: string; hint?: string; table: React.ReactNode; children: React.ReactNode; className?: string }) {
  const [asTable, setAsTable] = useState(false);
  return (
    <Panel title={title} hint={hint} className={className} action={<Button variant="ghost" size="sm" onClick={() => setAsTable(!asTable)}>{asTable ? "Графік" : "Таблиця"}</Button>}>
      {asTable ? <div className="max-h-72 overflow-auto">{table}</div> : children}
    </Panel>
  );
}

function DataTable({ head, rows }: { head: string[]; rows: { key: string; label: string; href?: string; cells: string[] }[] }) {
  return (
    <table className="w-full text-sm">
      <thead className="sticky top-0 bg-card text-left text-muted-foreground"><tr>{head.map((h, i) => <th key={h} className={`py-1 font-normal ${i ? "pl-4 text-right" : ""}`}>{h}</th>)}</tr></thead>
      <tbody>{rows.map((r) => (
        <tr key={r.key} className="border-t"><td className="py-1.5">{r.href ? <Link className="underline underline-offset-4" href={r.href}>{r.label}</Link> : r.label}</td>
          {r.cells.map((c, i) => <td key={i} className="py-1.5 pl-4 text-right whitespace-nowrap">{c}</td>)}</tr>))}</tbody>
    </table>
  );
}

function Tip({ title, rows, hint }: { title: string; rows: { color: string; label: string; value: string }[]; hint?: string }) {
  return (
    <div className="rounded-md border bg-card px-3 py-2 text-sm shadow-md">
      <p className="mb-1 text-xs text-muted-foreground">{title}</p>
      {rows.map((r) => <p key={r.label} className="flex items-center gap-2"><span aria-hidden className="h-0.5 w-3 rounded" style={{ background: r.color }} /><span className="font-medium">{r.value}</span><span className="text-muted-foreground">{r.label}</span></p>)}
      {hint && <p className="mt-1 text-xs text-muted-foreground">{hint}</p>}
    </div>
  );
}

const pick = <T,>(data: T[], index: unknown): T | undefined => (index === null || index === undefined ? undefined : data[Number(index)]);

export function FlowChart({ data }: { data: FlowPoint[] }) {
  const router = useRouter();
  return (
    <ChartPanel title="Доходи й витрати" hint="Натисніть на стовпчик, щоб побачити операції" className="lg:col-span-2"
      table={<DataTable head={["Час", "Доходи", "Витрати"]} rows={data.map((d, i) => ({ key: `${i}`, label: d.full, href: d.href, cells: [formatMoney(d.income, 980, { sign: "always" }), formatMoney(-d.expense, 980, { sign: "always" })] }))} />}>
      <div className="mb-2 flex gap-4 text-sm text-muted-foreground">
        <span className="flex items-center gap-2"><span aria-hidden className="size-2.5 rounded-sm bg-income" />Доходи (+)</span>
        <span className="flex items-center gap-2"><span aria-hidden className="size-2.5 rounded-sm bg-expense" />Витрати (−)</span>
      </div>
      <ResponsiveContainer width="100%" height={260}>
        <BarChart data={data} barGap={1} barCategoryGap="12%" margin={{ top: 4, right: 0, left: 0, bottom: 0 }} style={{ cursor: "pointer" }}
          onClick={(s) => { const d = pick(data, s?.activeTooltipIndex); if (d) router.push(d.href); }}>
          {grid}
          <XAxis dataKey="label" {...axis} minTickGap={12} />
          <YAxis {...axis} axisLine={false} width={76} tickFormatter={formatCompact} />
          <Tooltip isAnimationActive={false} cursor={{ fill: "var(--muted)", opacity: 0.6 }} content={({ active, activeIndex }) => {
            const d = active ? pick(data, activeIndex) : undefined;
            return d ? <Tip title={d.full} rows={[{ color: "var(--income)", label: "доходи", value: formatMoney(d.income, 980, { sign: "always" }) }, { color: "var(--expense)", label: "витрати", value: formatMoney(-d.expense, 980, { sign: "always" }) }]} /> : null;
          }} />
          <Bar dataKey="income" fill="var(--income)" radius={[4, 4, 0, 0]} maxBarSize={24} isAnimationActive={false} />
          <Bar dataKey="expense" fill="var(--expense)" radius={[4, 4, 0, 0]} maxBarSize={24} isAnimationActive={false} />
        </BarChart>
      </ResponsiveContainer>
    </ChartPanel>
  );
}

export function BalanceChart({ data, title, hint, className }: { data: ValuePoint[]; title: string; hint?: string; className?: string }) {
  const negative = data.some((d) => d.value < 0);
  const labels = new Map(data.map((d) => [d.full, d.label]));
  return (
    <ChartPanel title={title} hint={hint} className={className} table={<DataTable head={["Дата", "Баланс"]} rows={data.map((d, i) => ({ key: `${i}`, label: d.full, cells: [formatMoney(d.value)] }))} />}>
      <ResponsiveContainer width="100%" height={240}>
        <AreaChart data={data} margin={{ top: 8, right: 8, left: 0, bottom: 0 }}>
          {grid}
          <XAxis dataKey="full" tickFormatter={(full: string) => labels.get(full) ?? ""} {...axis} minTickGap={28} />
          <YAxis {...axis} axisLine={false} width={76} tickFormatter={formatCompact} domain={negative ? ["auto", "auto"] : [0, "auto"]} />
          {negative && <ReferenceLine y={0} stroke="var(--axis)" />}
          <Tooltip isAnimationActive={false} cursor={{ stroke: "var(--axis)" }} content={({ active, activeIndex }) => {
            const d = active ? pick(data, activeIndex) : undefined;
            return d ? <Tip title={d.full} rows={[{ color: "var(--income)", label: "баланс", value: formatMoney(d.value) }]} /> : null;
          }} />
          <Area dataKey="value" type="stepAfter" stroke="var(--income)" strokeWidth={2} strokeLinejoin="round" fill="var(--income)" fillOpacity={0.1} isAnimationActive={false} activeDot={{ r: 5, stroke: "var(--card)", strokeWidth: 2 }} dot={data.length === 1} />
        </AreaChart>
      </ResponsiveContainer>
    </ChartPanel>
  );
}

export function WeekdayChart({ data }: { data: ValuePoint[] }) {
  const router = useRouter();
  return (
    <ChartPanel title="Витрати за днями тижня" hint="У середньому за один такий день"
      table={<DataTable head={["День", "Витрати"]} rows={data.map((d) => ({ key: d.label, label: d.full, href: d.href, cells: [formatMoney(-d.value, 980, { sign: "always" })] }))} />}>
      <ResponsiveContainer width="100%" height={240}>
        <BarChart data={data} margin={{ top: 4, right: 0, left: 0, bottom: 0 }} style={{ cursor: "pointer" }} onClick={(s) => { const d = pick(data, s?.activeTooltipIndex); if (d?.href) router.push(d.href); }}>
          {grid}
          <XAxis dataKey="label" {...axis} />
          <YAxis {...axis} axisLine={false} width={76} tickFormatter={formatCompact} />
          <Tooltip isAnimationActive={false} cursor={{ fill: "var(--muted)", opacity: 0.6 }} content={({ active, activeIndex }) => {
            const d = active ? pick(data, activeIndex) : undefined;
            return d ? <Tip title={d.full} rows={[{ color: "var(--expense)", label: "у середньому", value: formatMoney(-d.value, 980, { sign: "always" }) }]} /> : null;
          }} />
          <Bar dataKey="value" fill="var(--expense)" radius={[4, 4, 0, 0]} maxBarSize={24} isAnimationActive={false} />
        </BarChart>
      </ResponsiveContainer>
    </ChartPanel>
  );
}
