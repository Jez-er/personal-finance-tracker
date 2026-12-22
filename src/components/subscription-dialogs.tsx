"use client";

import { Plus } from "lucide-react";
import { useState } from "react";
import { answerSuggestion, saveSubscription } from "@/app/actions";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle, DialogTrigger } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { NativeSelect, NativeSelectOption as Opt } from "@/components/ui/native-select";
import { currencyCodeName, minorToInput, parseMoney, SUPPORTED_CURRENCIES } from "@/lib/money";
import { Field } from "./common";
import { useAction } from "./use-action";

export interface SubForm { id?: number; name: string; amount: number | null; currencyCode: number; period: string; nextChargeOn: string | null; accountId: string | null; categoryId: number | null; status: string }
interface Options { accounts: { id: string; label: string }[]; categories: { id: number; name: string }[] }

export function SubscriptionDialog({ sub, options }: { sub?: SubForm; options: Options }) {
  const [open, setOpen] = useState(false);
  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger asChild>{sub ? <Button size="sm" variant="ghost">Змінити</Button> : <Button><Plus />Додати</Button>}</DialogTrigger>
      <DialogContent className="max-h-[90dvh] overflow-y-auto">{open && <Form sub={sub} options={options} close={() => setOpen(false)} />}</DialogContent>
    </Dialog>
  );
}

function Form({ sub, options, close }: { sub?: SubForm; options: Options; close: () => void }) {
  const { pending, run } = useAction();
  const [f, setF] = useState({
    name: sub?.name ?? "", amount: sub?.amount ? minorToInput(sub.amount) : "", currencyCode: String(sub?.currencyCode ?? 980), period: sub?.period ?? "month",
    nextChargeOn: sub?.nextChargeOn ?? "", accountId: sub?.accountId ?? "", categoryId: String(sub?.categoryId ?? ""), status: sub?.status ?? "active",
  });
  const set = (k: keyof typeof f) => (e: { target: { value: string } }) => setF((s) => ({ ...s, [k]: e.target.value }));
  return (
    <form className="grid gap-4" onSubmit={(e) => {
      e.preventDefault();
      run(() => saveSubscription({
        id: sub?.id, name: f.name, amount: parseMoney(f.amount) ?? undefined, currencyCode: Number(f.currencyCode), period: f.period, nextChargeOn: f.nextChargeOn || null,
        accountId: f.accountId || null, categoryId: f.categoryId ? Number(f.categoryId) : null, status: f.status,
      }), "Підписку збережено", close);
    }}>
      <DialogHeader><DialogTitle>{sub ? "Змінити підписку" : "Нова підписка"}</DialogTitle><DialogDescription>Запис для обліку. Скасувати саму підписку можна лише в сервісі, який списує кошти.</DialogDescription></DialogHeader>
      <Field label="Назва" htmlFor="s-name"><Input id="s-name" value={f.name} onChange={set("name")} required />{!sub && <p className="text-xs text-muted-foreground">Якщо назва збігається з описом у виписці, списання підтягнуться самі.</p>}</Field>
      <div className="grid grid-cols-2 gap-3">
        <Field label="Сума" htmlFor="s-amt"><Input id="s-amt" inputMode="decimal" placeholder="0,00" value={f.amount} onChange={set("amount")} required /></Field>
        <Field label="Валюта" htmlFor="s-cur"><NativeSelect id="s-cur" className="w-full" value={f.currencyCode} onChange={set("currencyCode")}>{SUPPORTED_CURRENCIES.map((c) => <Opt key={c} value={c}>{currencyCodeName(c)}</Opt>)}</NativeSelect></Field>
        <Field label="Періодичність" htmlFor="s-per"><NativeSelect id="s-per" className="w-full" value={f.period} onChange={set("period")}><Opt value="week">Щотижня</Opt><Opt value="month">Щомісяця</Opt><Opt value="year">Щороку</Opt></NativeSelect></Field>
        <Field label="Наступне списання" htmlFor="s-next"><Input id="s-next" type="date" value={f.nextChargeOn} onChange={set("nextChargeOn")} /></Field>
      </div>
      <Field label="Картка" htmlFor="s-acc"><NativeSelect id="s-acc" className="w-full" value={f.accountId} onChange={set("accountId")}><Opt value="">Не вказано</Opt>{options.accounts.map((a) => <Opt key={a.id} value={a.id}>{a.label}</Opt>)}</NativeSelect></Field>
      <Field label="Категорія" htmlFor="s-cat"><NativeSelect id="s-cat" className="w-full" value={f.categoryId} onChange={set("categoryId")}><Opt value="">Не вказано</Opt>{options.categories.map((c) => <Opt key={c.id} value={c.id}>{c.name}</Opt>)}</NativeSelect></Field>
      <Field label="Статус" htmlFor="s-st"><NativeSelect id="s-st" className="w-full" value={f.status} onChange={set("status")}><Opt value="active">Активна</Opt><Opt value="paused">Пауза</Opt><Opt value="cancelled">Скасована</Opt></NativeSelect></Field>
      <DialogFooter><Button type="submit" disabled={pending}>{pending ? "Зберігаємо…" : "Зберегти"}</Button></DialogFooter>
    </form>
  );
}

export function SuggestionButtons({ id }: { id: number }) {
  const { pending, run } = useAction();
  return (
    <div className="flex flex-wrap gap-2">
      <Button size="sm" disabled={pending} onClick={() => run(() => answerSuggestion({ id, accept: true }), "Підписку підтверджено")}>Підтвердити</Button>
      <Button size="sm" variant="outline" disabled={pending} onClick={() => run(() => answerSuggestion({ id, accept: false }), "Більше не пропонуватимемо")}>Це не підписка</Button>
    </div>
  );
}
