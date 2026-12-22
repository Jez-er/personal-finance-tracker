import type { NextRequest } from "next/server";
import { getDb } from "@/db/client";
import { TX_TYPE_LABELS } from "@/domain/types";
import { csvText } from "@/lib/csv";
import { accountLabel } from "@/lib/labels";
import { currencyCodeName, minorToInput } from "@/lib/money";
import { localDate, formatTime } from "@/lib/time";
import { allTransactions, parseFilters } from "@/server/transactions";

export const dynamic = "force-dynamic";

/** CSV для Excel українською: BOM, крапка з комою, десяткова кома. */
export async function GET(req: NextRequest) {
  const rows = await allTransactions(getDb(), parseFilters(Object.fromEntries(req.nextUrl.searchParams)));
  const head = ["Дата", "Час", "Рахунок", "Опис", "Тип", "Категорія", "Сума", "Валюта", "Сума, грн", "Курс НБУ", "MCC", "Нотатка"];
  const lines = rows.map((r) => [
    localDate(r.time), formatTime(r.time),
    csvText(accountLabel({ title: r.accountTitle, currencyCode: r.currency, maskedPan: r.maskedPan, kind: r.accountKind })),
    csvText(r.description), csvText(TX_TYPE_LABELS[r.type]), csvText(r.categoryName ?? ""), minorToInput(r.amount), currencyCodeName(r.currency),
    r.amountUah === null ? "" : minorToInput(r.amountUah), r.rate ? r.rate.replace(/\.?0+$/, "").replace(".", ",") : "", r.mcc || "", csvText(r.note ?? ""),
  ].join(";"));
  return new Response(`\uFEFF${head.join(";")}\r\n${lines.join("\r\n")}\r\n`, {
    headers: {
      "Content-Type": "text/csv; charset=utf-8", "Cache-Control": "no-store",
      "Content-Disposition": `attachment; filename="transactions-${localDate(new Date())}.csv"`,
    },
  });
}
