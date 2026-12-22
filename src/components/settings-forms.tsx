"use client";

import { useState } from "react";
import { archiveCategory, createRule, removeRule, saveAccount, saveCategory, saveInterval } from "@/app/actions";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { NativeSelect, NativeSelectOption as Opt } from "@/components/ui/native-select";
import { Switch } from "@/components/ui/switch";
import { minorToInput, parseMoney } from "@/lib/money";
import { cn } from "@/lib/utils";
import { useAction } from "./use-action";

export function AccountRow({ a }: { a: { id: string; label: string; balance: string; jar: boolean; included: boolean; isSavings: boolean; goal: number | null; monoGoal: string | null; closed: boolean } }) {
  const { pending, run } = useAction();
  const [goal, setGoal] = useState(a.goal ? minorToInput(a.goal) : "");
  return (
    <li className="grid gap-3 py-4 first:pt-0 last:pb-0">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="text-sm"><p className="font-medium">{a.label}{a.closed && <span className="font-normal text-muted-foreground"> · закрито</span>}</p><p className="text-muted-foreground">{a.balance}</p></div>
        <div className="flex flex-wrap gap-5 text-sm">
          <label className="flex items-center gap-2"><Switch checked={a.included} disabled={pending} onCheckedChange={(v) => run(() => saveAccount({ id: a.id, included: v }))} />Враховувати</label>
          {a.jar && <label className="flex items-center gap-2"><Switch checked={a.isSavings} disabled={pending} onCheckedChange={(v) => run(() => saveAccount({ id: a.id, isSavings: v }))} />Накопичення</label>}
        </div>
      </div>
      {a.isSavings && (
        <form className="flex flex-wrap items-center gap-2 text-sm" onSubmit={(e) => { e.preventDefault(); run(() => saveAccount({ id: a.id, goalOverride: goal.trim() ? parseMoney(goal) ?? undefined : null }), "Ціль збережено"); }}>
          <label htmlFor={`goal-${a.id}`}>Ціль</label>
          <Input id={`goal-${a.id}`} className="w-40" inputMode="decimal" value={goal} onChange={(e) => setGoal(e.target.value)} placeholder={a.monoGoal ?? "Не задано"} />
          <Button size="sm" variant="outline" disabled={pending || (goal.trim() !== "" && !parseMoney(goal))}>Зберегти</Button>
          <span className="text-xs text-muted-foreground">{a.monoGoal ? "порожнє поле — ціль із монобанку" : ""}</span>
        </form>
      )}
    </li>
  );
}

export function IntervalSelect({ minutes }: { minutes: number }) {
  const { pending, run } = useAction();
  return (
    <NativeSelect aria-label="Частота синхронізації" value={minutes} disabled={pending} onChange={(e) => run(() => saveInterval({ minutes: Number(e.target.value) }), "Збережено")}>
      <Opt value={5}>Кожні 5 хвилин</Opt><Opt value={15}>Кожні 15 хвилин</Opt><Opt value={30}>Кожні 30 хвилин</Opt><Opt value={60}>Щогодини</Opt><Opt value={180}>Кожні 3 години</Opt><Opt value={720}>Двічі на добу</Opt>
    </NativeSelect>
  );
}

export interface Cat { id: number; name: string; kind: "expense" | "income"; archived: boolean }

export function Categories({ categories }: { categories: Cat[] }) {
  const { pending, run } = useAction();
  const [name, setName] = useState("");
  const [kind, setKind] = useState("expense");
  const [edit, setEdit] = useState<{ id: number; name: string } | null>(null);
  return (
    <div className="grid gap-4">
      <form className="flex flex-wrap gap-2" onSubmit={(e) => { e.preventDefault(); run(() => saveCategory({ name, kind }), "Категорію додано", () => setName("")); }}>
        <Input aria-label="Назва нової категорії" className="min-w-40 flex-1" placeholder="Нова категорія" value={name} onChange={(e) => setName(e.target.value)} required />
        <NativeSelect aria-label="Вид категорії" value={kind} onChange={(e) => setKind(e.target.value)}><Opt value="expense">Витрати</Opt><Opt value="income">Доходи</Opt></NativeSelect>
        <Button disabled={pending}>Додати</Button>
      </form>
      {(["expense", "income"] as const).map((k) => (
        <div key={k}>
          <h3 className="mb-1 text-sm text-muted-foreground">{k === "expense" ? "Витрати" : "Доходи"}</h3>
          <ul className="grid gap-x-6 sm:grid-cols-2">
            {categories.filter((c) => c.kind === k).map((c) => (
              <li key={c.id} className="flex min-h-10 items-center justify-between gap-2 border-b text-sm">
                {edit?.id === c.id ? (
                  <form className="flex flex-1 gap-2 py-1" onSubmit={(e) => { e.preventDefault(); run(() => saveCategory({ id: c.id, name: edit.name, kind: c.kind }), "Збережено", () => setEdit(null)); }}>
                    <Input autoFocus aria-label="Назва категорії" className="h-8" value={edit.name} onChange={(e) => setEdit({ id: c.id, name: e.target.value })} /><Button size="sm" disabled={pending}>Зберегти</Button>
                  </form>
                ) : <>
                  <span className={cn("truncate", c.archived && "text-muted-foreground line-through")}>{c.name}</span>
                  <span className="flex shrink-0"><Button size="xs" variant="ghost" onClick={() => setEdit({ id: c.id, name: c.name })}>Змінити</Button><Button size="xs" variant="ghost" disabled={pending} onClick={() => run(() => archiveCategory({ id: c.id, archived: !c.archived }))}>{c.archived ? "Повернути" : "Сховати"}</Button></span>
                </>}
              </li>
            ))}
          </ul>
        </div>
      ))}
    </div>
  );
}

export function Rules({ rules, categories }: { rules: { id: number; pattern: string; category: string }[]; categories: Cat[] }) {
  const { pending, run } = useAction();
  const [pattern, setPattern] = useState("");
  const [categoryId, setCategoryId] = useState("");
  return (
    <div className="grid gap-3">
      <form className="flex flex-wrap items-center gap-2 text-sm" onSubmit={(e) => { e.preventDefault(); run(() => createRule({ pattern, categoryId: Number(categoryId) }), "Правило додано й застосовано", () => { setPattern(""); setCategoryId(""); }); }}>
        <label htmlFor="r-pat">Якщо опис містить</label>
        <Input id="r-pat" className="min-w-36 flex-1" value={pattern} onChange={(e) => setPattern(e.target.value)} required />
        <label htmlFor="r-cat">то</label>
        <NativeSelect id="r-cat" value={categoryId} onChange={(e) => setCategoryId(e.target.value)} required><Opt value="">Оберіть категорію</Opt>{categories.filter((c) => !c.archived).map((c) => <Opt key={c.id} value={c.id}>{c.name}{c.kind === "income" ? " (дохід)" : ""}</Opt>)}</NativeSelect>
        <Button disabled={pending || !categoryId}>Додати</Button>
      </form>
      {rules.length > 0 ? <ul className="divide-y text-sm">{rules.map((r) => <li key={r.id} className="flex items-center justify-between gap-2 py-2"><span className="min-w-0 break-words">«{r.pattern}» → {r.category}</span><Button size="xs" variant="ghost" disabled={pending} onClick={() => run(() => removeRule({ id: r.id }), "Правило видалено")}>Видалити</Button></li>)}</ul> : <p className="text-sm text-muted-foreground">Правил ще немає. Вони важливіші за MCC, але не змінюють категорій, обраних вручну.</p>}
    </div>
  );
}
