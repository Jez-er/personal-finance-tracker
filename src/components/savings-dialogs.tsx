"use client";

import { Plus } from "lucide-react";
import { useState } from "react";
import { cancelPlanned, createPlanned, saveAllocation } from "@/app/actions";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle, DialogTrigger } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { NativeSelect, NativeSelectOption as Opt } from "@/components/ui/native-select";
import { formatMoney, minorToInput, parseMoney } from "@/lib/money";
import { cn } from "@/lib/utils";
import { Field } from "./common";
import { useAction } from "./use-action";

export interface PlannedOption { id: number; amount: number; kind: "spend" | "debt"; reason: string; dueOn: string | null }
export interface MovementProps {
  id: string; amount: number; currency: number; title: string;
  /** Залишки боргів без урахування цього руху. */
  debts: { id: number; reason: string; remaining: number }[];
  parts: { kind: "spend" | "debt" | "repayment" | "saving"; amount: number; debtId: number | null }[];
  debtReason: string; debtDue: string | null; planned: PlannedOption[];
}

export function AllocationDialog({ move, label, variant = "default" }: { move: MovementProps; label: string; variant?: "default" | "ghost" }) {
  const [open, setOpen] = useState(false);
  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger asChild><Button size="sm" variant={variant}>{label}</Button></DialogTrigger>
      <DialogContent className="max-h-[90dvh] overflow-y-auto">
        {open && (move.amount < 0 ? <WithdrawForm m={move} close={() => setOpen(false)} /> : <DepositForm m={move} close={() => setOpen(false)} />)}
      </DialogContent>
    </Dialog>
  );
}

function Choice<T extends string>({ name, value, options, onChange }: { name: string; value: T; options: [T, string, string][]; onChange: (v: T) => void }) {
  return (
    <div role="radiogroup" className="grid gap-2">
      {options.map(([v, title, hint]) => (
        <label key={v} className={cn("flex cursor-pointer gap-3 rounded-lg border p-3 text-sm", value === v && "border-ring bg-muted")}>
          <input type="radio" name={name} className="mt-0.5 size-4 accent-[var(--primary)]" checked={value === v} onChange={() => onChange(v)} />
          <span><span className="block font-medium">{title}</span><span className="text-muted-foreground">{hint}</span></span>
        </label>
      ))}
    </div>
  );
}

function WithdrawForm({ m, close }: { m: MovementProps; close: () => void }) {
  const { pending, run } = useAction();
  const total = -m.amount;
  const debt = m.parts.find((p) => p.kind === "debt")?.amount ?? 0;
  const match = m.parts.length ? undefined : m.planned.find((p) => p.amount === total);
  const [planned, setPlanned] = useState(match ? String(match.id) : "");
  const [mode, setMode] = useState<"spend" | "debt" | "split">(match?.kind ?? (debt === 0 ? "spend" : debt === total ? "debt" : "split"));
  const [split, setSplit] = useState(debt && debt < total ? minorToInput(debt) : "");
  const [reason, setReason] = useState(match?.reason ?? m.debtReason);
  const [due, setDue] = useState(match?.dueOn ?? m.debtDue ?? "");
  const debtAmount = mode === "debt" ? total : mode === "split" ? parseMoney(split) : 0;
  const valid = debtAmount !== null && (mode !== "split" || (debtAmount > 0 && debtAmount < total));

  const choosePlanned = (id: string) => {
    setPlanned(id);
    const p = m.planned.find((x) => String(x.id) === id);
    if (!p) return;
    setReason(p.reason); setDue(p.dueOn ?? "");
    if (p.kind === "spend") setMode("spend");
    else if (p.amount < total) { setMode("split"); setSplit(minorToInput(p.amount)); } else setMode("debt");
  };
  const submit = () => {
    const d = debtAmount ?? 0;
    const parts = [
      ...(d > 0 ? [{ kind: "debt", amount: d, reason, dueOn: due || null }] : []),
      ...(total - d > 0 ? [{ kind: "spend", amount: total - d }] : []),
    ];
    run(() => saveAllocation({ id: m.id, parts, plannedId: planned ? Number(planned) : null }), "Зняття розібрано", close);
  };
  return (
    <form className="grid gap-4" onSubmit={(e) => { e.preventDefault(); submit(); }}>
      <DialogHeader><DialogTitle>Зняття {formatMoney(total, m.currency)}</DialogTitle><DialogDescription>{m.title}</DialogDescription></DialogHeader>
      {m.planned.length > 0 && !m.parts.length && (
        <Field label="Це заплановане зняття?" htmlFor="w-plan">
          <NativeSelect id="w-plan" className="w-full" value={planned} onChange={(e) => choosePlanned(e.target.value)}>
            <Opt value="">Ні, інше</Opt>
            {m.planned.map((p) => <Opt key={p.id} value={p.id}>{p.reason || "Без опису"}, {formatMoney(p.amount, m.currency)}</Opt>)}
          </NativeSelect>
        </Field>
      )}
      <Choice name="w-mode" value={mode} onChange={setMode} options={[
        ["spend", "Просто зняв", "Гроші витрачено, повертати не треба"], ["debt", "В борг", "Цю суму треба повернути в банку"], ["split", "Розділити", "Частина в борг, решта просто так"],
      ]} />
      {mode === "split" && (
        <Field label="Скільки з них у борг" htmlFor="w-split"><Input id="w-split" inputMode="decimal" value={split} onChange={(e) => setSplit(e.target.value)} placeholder="0,00" aria-invalid={split !== "" && !valid} />
          <p className="text-xs text-muted-foreground">{valid ? `Просто так: ${formatMoney(total - debtAmount!, m.currency)}` : `Вкажіть суму, меншу за ${formatMoney(total, m.currency)}`}</p></Field>
      )}
      {mode !== "spend" && <>
        <Field label="На що" htmlFor="w-reason"><Input id="w-reason" value={reason} onChange={(e) => setReason(e.target.value)} required /></Field>
        <Field label="Повернути до (необов'язково)" htmlFor="w-due"><Input id="w-due" type="date" value={due} onChange={(e) => setDue(e.target.value)} /></Field>
      </>}
      <DialogFooter><Button type="submit" disabled={pending || !valid}>{pending ? "Зберігаємо…" : "Зберегти"}</Button></DialogFooter>
    </form>
  );
}

function DepositForm({ m, close }: { m: MovementProps; close: () => void }) {
  const { pending, run } = useAction();
  const saved = new Map(m.parts.filter((p) => p.kind === "repayment").map((p) => [p.debtId!, p.amount]));
  const [mode, setMode] = useState<"repay" | "saving">(m.debts.length && (!m.parts.length || saved.size) ? "repay" : "saving");
  const [amounts, setAmounts] = useState<Record<number, string>>(() => {
    if (saved.size) return Object.fromEntries([...saved].map(([k, v]) => [k, minorToInput(v)]));
    const first = m.debts[0];
    return first ? { [first.id]: minorToInput(Math.min(first.remaining, m.amount)) } : {};
  });
  const entered = m.debts.map((d) => ({ ...d, value: (amounts[d.id] ?? "").trim() === "" ? 0 : parseMoney(amounts[d.id]!) }));
  const sum = entered.reduce((s, e) => s + (e.value ?? 0), 0);
  const bad = entered.some((e) => e.value === null || e.value < 0 || e.value > e.remaining) || sum > m.amount || sum === 0;
  const valid = mode === "saving" || !bad;
  const submit = () => {
    const reps = mode === "repay" ? entered.filter((e) => e.value).map((e) => ({ kind: "repayment", amount: e.value!, debtId: e.id })) : [];
    const rest = m.amount - (mode === "repay" ? sum : 0);
    run(() => saveAllocation({ id: m.id, parts: [...reps, ...(rest > 0 ? [{ kind: "saving", amount: rest }] : [])] }), "Поповнення розібрано", close);
  };
  return (
    <form className="grid gap-4" onSubmit={(e) => { e.preventDefault(); submit(); }}>
      <DialogHeader><DialogTitle>Поповнення {formatMoney(m.amount, m.currency)}</DialogTitle><DialogDescription>{m.title}</DialogDescription></DialogHeader>
      <Choice name="d-mode" value={mode} onChange={setMode} options={[
        ...(m.debts.length ? [["repay", "Повернення боргу", "Зменшує борг і не рахується як нове заощадження"] as ["repay", string, string]] : []),
        ["saving", "Нове накопичення", "Уся сума — нові відкладені гроші"],
      ]} />
      {mode === "repay" && <>
        {entered.map((d) => (
          <Field key={d.id} label={d.reason} htmlFor={`d-${d.id}`}>
            <Input id={`d-${d.id}`} inputMode="decimal" placeholder="0,00" value={amounts[d.id] ?? ""} aria-invalid={d.value === null || d.value > d.remaining} onChange={(e) => setAmounts((s) => ({ ...s, [d.id]: e.target.value }))} />
            <p className="text-xs text-muted-foreground">Залишок боргу: {formatMoney(d.remaining, m.currency)}</p>
          </Field>
        ))}
        <p className={cn("text-sm", sum > m.amount && "text-critical")}>{sum > m.amount ? "Сума повернень більша за поповнення" : `Нове накопичення: ${formatMoney(m.amount - sum, m.currency)}`}</p>
      </>}
      <DialogFooter><Button type="submit" disabled={pending || !valid}>{pending ? "Зберігаємо…" : "Зберегти"}</Button></DialogFooter>
    </form>
  );
}

export function PlannedDialog({ jars, today }: { jars: { id: string; title: string }[]; today: string }) {
  const [open, setOpen] = useState(false);
  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger asChild><Button variant="outline" size="sm"><Plus />Запланувати</Button></DialogTrigger>
      <DialogContent>{open && <PlannedForm jars={jars} today={today} close={() => setOpen(false)} />}</DialogContent>
    </Dialog>
  );
}

function PlannedForm({ jars, today, close }: { jars: { id: string; title: string }[]; today: string; close: () => void }) {
  const { pending, run } = useAction();
  const [f, setF] = useState({ accountId: jars[0]?.id ?? "", amount: "", kind: "debt", reason: "", plannedOn: today, dueOn: "" });
  const set = (k: keyof typeof f) => (e: { target: { value: string } }) => setF((s) => ({ ...s, [k]: e.target.value }));
  return (
    <form className="grid gap-4" onSubmit={(e) => { e.preventDefault(); run(() => createPlanned({ ...f, amount: parseMoney(f.amount) ?? undefined, dueOn: f.dueOn || null }), "План збережено", close); }}>
      <DialogHeader><DialogTitle>Заплановане зняття</DialogTitle><DialogDescription>Це лише нотатка: гроші з банки ви знімаєте самі в застосунку монобанку. Коли операція з&apos;явиться, ми запропонуємо їх зв&apos;язати.</DialogDescription></DialogHeader>
      {jars.length > 1 && <Field label="Банка" htmlFor="p-jar"><NativeSelect id="p-jar" className="w-full" value={f.accountId} onChange={set("accountId")}>{jars.map((j) => <Opt key={j.id} value={j.id}>{j.title}</Opt>)}</NativeSelect></Field>}
      <div className="grid grid-cols-2 gap-3">
        <Field label="Сума" htmlFor="p-amt"><Input id="p-amt" inputMode="decimal" placeholder="0,00" value={f.amount} onChange={set("amount")} required /></Field>
        <Field label="Вид" htmlFor="p-kind"><NativeSelect id="p-kind" className="w-full" value={f.kind} onChange={set("kind")}><Opt value="debt">В борг</Opt><Opt value="spend">Просто зняти</Opt></NativeSelect></Field>
      </div>
      <Field label="На що" htmlFor="p-reason"><Input id="p-reason" value={f.reason} onChange={set("reason")} required={f.kind === "debt"} /></Field>
      <div className="grid grid-cols-2 gap-3">
        <Field label="Коли зняти" htmlFor="p-on"><Input id="p-on" type="date" value={f.plannedOn} onChange={set("plannedOn")} required /></Field>
        {f.kind === "debt" && <Field label="Повернути до" htmlFor="p-due"><Input id="p-due" type="date" value={f.dueOn} onChange={set("dueOn")} /></Field>}
      </div>
      <DialogFooter><Button type="submit" disabled={pending}>{pending ? "Зберігаємо…" : "Зберегти план"}</Button></DialogFooter>
    </form>
  );
}

export function CancelPlanned({ id }: { id: number }) {
  const { pending, run } = useAction();
  return <Button size="sm" variant="ghost" disabled={pending} onClick={() => run(() => cancelPlanned({ id }), "План скасовано")}>Скасувати</Button>;
}
