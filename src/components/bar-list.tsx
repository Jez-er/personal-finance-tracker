import Link from "next/link";
import { formatMoney } from "@/lib/money";

/** Горизонтальні стовпчики з прямими підписами: значення видно без наведення. */
export function BarList({ rows, total }: { rows: { key: string; name: string; amount: number; note?: string; href: string }[]; total?: number }) {
  const max = Math.max(...rows.map((r) => r.amount), 1);
  return (
    <ul className="space-y-1">
      {rows.map((r) => (
        <li key={r.key}>
          <Link href={r.href} className="block rounded-md px-2 py-1.5 hover:bg-muted">
            <span className="flex items-baseline justify-between gap-3 text-sm">
              <span className="min-w-0 truncate">{r.name}{r.note && <span className="ml-2 text-xs text-muted-foreground">{r.note}</span>}</span>
              <span className="shrink-0 whitespace-nowrap">{formatMoney(-r.amount, 980, { sign: "always" })}{!!total && total > 0 && <span className="ml-2 inline-block w-9 text-right text-xs text-muted-foreground">{Math.round((r.amount / total) * 100)}%</span>}</span>
            </span>
            <span aria-hidden className="mt-1.5 block h-2 rounded-r-sm bg-expense" style={{ width: `${Math.max(1, (r.amount / max) * 100)}%` }} />
          </Link>
        </li>
      ))}
    </ul>
  );
}
