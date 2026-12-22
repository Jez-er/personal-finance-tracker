"use client";

import { Plus } from "lucide-react";
import { useState } from "react";
import { createCash, removeCash, saveTransaction } from "@/app/actions";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle, DialogTrigger } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { NativeSelect, NativeSelectOption as Opt } from "@/components/ui/native-select";
import { Textarea } from "@/components/ui/textarea";
import { TX_TYPE_LABELS, TX_TYPES, type TxType } from "@/domain/types";
import { currencyCodeName, parseMoney, SUPPORTED_CURRENCIES } from "@/lib/money";
import { Field } from "./common";
import { useAction } from "./use-action";

export interface CategoryOption { id: number; name: string; kind: "expense" | "income"; archived: boolean }
export interface EditableTx {
  id: string; description: string; details: string; positive: boolean; type: TxType; autoType: TxType; manualType: TxType | null;
  manualCategoryId: number | null; autoCategoryName: string | null; note: string; manual: boolean;
}
const kindOf = (t: TxType) => (t === "income" ? "income" : t === "expense" || t === "refund" ? "expense" : null);
const fits = (t: TxType, positive: boolean) => (t === "income" || t === "refund" ? positive : t === "expense" ? !positive : true);

export function TxDialog({ tx, categories, children }: { tx: EditableTx; categories: CategoryOption[]; children: React.ReactNode }) {
  const [open, setOpen] = useState(false);
  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger asChild>{children}</DialogTrigger>
      <DialogContent>{open && <TxForm tx={tx} categories={categories} close={() => setOpen(false)} />}</DialogContent>
    </Dialog>
  );
}

function TxForm({ tx, categories, close }: { tx: EditableTx; categories: CategoryOption[]; close: () => void }) {
  const { pending, run } = useAction();
  const [type, setType] = useState<TxType | "">(tx.manualType ?? "");
  const [category, setCategory] = useState(tx.manualCategoryId ? String(tx.manualCategoryId) : "");
  const [note, setNote] = useState(tx.note);
  const [withRule, setWithRule] = useState(false);
  const [pattern, setPattern] = useState(tx.description);
  const kind = kindOf(type || tx.autoType);
  return (
    <form className="grid gap-4" onSubmit={(e) => {
      e.preventDefault();
      run(() => saveTransaction({ id: tx.id, type: type || null, categoryId: kind && category ? Number(category) : null, note, rulePattern: withRule && category ? pattern : undefined }), "Збережено", close);
    }}>
      <DialogHeader><DialogTitle className="break-words">{tx.description || "Без опису"}</DialogTitle><DialogDescription>{tx.details}</DialogDescription></DialogHeader>
      <Field label="Тип" htmlFor="tx-type">
        <NativeSelect id="tx-type" className="w-full" value={type} onChange={(e) => { setType(e.target.value as TxType | ""); setCategory(""); }}>
          <Opt value="">Автоматично: {TX_TYPE_LABELS[tx.autoType]}</Opt>
          {TX_TYPES.filter((t) => fits(t, tx.positive)).map((t) => <Opt key={t} value={t}>{TX_TYPE_LABELS[t]}</Opt>)}
        </NativeSelect>
      </Field>
      {kind && (
        <Field label="Категорія" htmlFor="tx-cat">
          <NativeSelect id="tx-cat" className="w-full" value={category} onChange={(e) => setCategory(e.target.value)}>
            <Opt value="">Автоматично{tx.autoCategoryName ? `: ${tx.autoCategoryName}` : ""}</Opt>
            {categories.filter((c) => c.kind === kind && (!c.archived || String(c.id) === category)).map((c) => <Opt key={c.id} value={c.id}>{c.name}</Opt>)}
          </NativeSelect>
        </Field>
      )}
      {kind && category && (
        <div className="grid gap-2 rounded-lg bg-muted p-3 text-sm">
          <label className="flex items-center gap-2"><input type="checkbox" className="size-4 accent-[var(--primary)]" checked={withRule} onChange={(e) => setWithRule(e.target.checked)} />Створити правило для схожих операцій</label>
          {withRule && <Field label="Опис містить" htmlFor="tx-rule"><Input id="tx-rule" value={pattern} onChange={(e) => setPattern(e.target.value)} /></Field>}
        </div>
      )}
      <Field label="Нотатка" htmlFor="tx-note"><Textarea id="tx-note" value={note} onChange={(e) => setNote(e.target.value)} rows={2} /></Field>
      <DialogFooter>
        {tx.manual && <Button type="button" variant="outline" className="sm:mr-auto" disabled={pending} onClick={() => { if (confirm("Видалити цю готівкову операцію? Скасувати це не можна.")) run(() => removeCash({ id: tx.id }), "Операцію видалено", close); }}>Видалити</Button>}
        <Button type="submit" disabled={pending}>{pending ? "Зберігаємо…" : "Зберегти"}</Button>
      </DialogFooter>
    </form>
  );
}

export function CashDialog({ categories, today }: { categories: CategoryOption[]; today: string }) {
  const [open, setOpen] = useState(false);
  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger asChild><Button><Plus />Готівка</Button></DialogTrigger>
      <DialogContent>{open && <CashForm categories={categories} today={today} close={() => setOpen(false)} />}</DialogContent>
    </Dialog>
  );
}

function CashForm({ categories, today, close }: { categories: CategoryOption[]; today: string; close: () => void }) {
  const { pending, run } = useAction();
  const [f, setF] = useState({ direction: "out", amount: "", currency: "980", date: today, time: "00:00", description: "", categoryId: "", note: "" });
  const set = (k: keyof typeof f) => (e: { target: { value: string } }) => setF((s) => ({ ...s, [k]: e.target.value, ...(k === "direction" ? { categoryId: "" } : {}) }));
  const kind = f.direction === "in" ? "income" : "expense";
  return (
    <form className="grid gap-4" onSubmit={(e) => {
      e.preventDefault();
      run(() => createCash({ ...f, amount: parseMoney(f.amount) ?? undefined, currency: Number(f.currency), categoryId: f.categoryId ? Number(f.categoryId) : null }), "Операцію додано", close);
    }}>
      <DialogHeader><DialogTitle>Готівкова операція</DialogTitle><DialogDescription>Лише запис для обліку. З монобанком він не пов&apos;язаний.</DialogDescription></DialogHeader>
      <div className="grid grid-cols-2 gap-3">
        <Field label="Вид" htmlFor="c-dir"><NativeSelect id="c-dir" className="w-full" value={f.direction} onChange={set("direction")}><Opt value="out">Витрата (−)</Opt><Opt value="in">Дохід (+)</Opt></NativeSelect></Field>
        <Field label="Валюта" htmlFor="c-cur"><NativeSelect id="c-cur" className="w-full" value={f.currency} onChange={set("currency")}>{SUPPORTED_CURRENCIES.map((c) => <Opt key={c} value={c}>{currencyCodeName(c)}</Opt>)}</NativeSelect></Field>
        <Field label="Сума" htmlFor="c-amt" className="col-span-2"><Input id="c-amt" inputMode="decimal" placeholder="0,00" value={f.amount} onChange={set("amount")} required /></Field>
        <Field label="Дата" htmlFor="c-date"><Input id="c-date" type="date" max={today} value={f.date} onChange={set("date")} required /></Field>
        <Field label="Час" htmlFor="c-time"><Input id="c-time" type="time" value={f.time} onChange={set("time")} required /></Field>
      </div>
      <Field label="Опис" htmlFor="c-desc"><Input id="c-desc" value={f.description} onChange={set("description")} required /></Field>
      <Field label="Категорія" htmlFor="c-cat"><NativeSelect id="c-cat" className="w-full" value={f.categoryId} onChange={set("categoryId")}><Opt value="">Автоматично</Opt>{categories.filter((c) => c.kind === kind && !c.archived).map((c) => <Opt key={c.id} value={c.id}>{c.name}</Opt>)}</NativeSelect></Field>
      <Field label="Нотатка" htmlFor="c-note"><Textarea id="c-note" rows={2} value={f.note} onChange={set("note")} /></Field>
      <DialogFooter><Button type="submit" disabled={pending}>{pending ? "Зберігаємо…" : "Додати"}</Button></DialogFooter>
    </form>
  );
}
