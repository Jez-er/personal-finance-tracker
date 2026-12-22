import { currencyCodeName, UAH } from "./money";

export function accountLabel(a: { title: string; currencyCode: number; maskedPan: string | null; kind: string }): string {
  const cur = a.currencyCode === UAH ? "" : ` ${currencyCodeName(a.currencyCode)}`;
  const pan = a.maskedPan ? ` ·${a.maskedPan.slice(-4)}` : "";
  return `${a.kind === "jar" ? `Банка «${a.title}»` : a.title}${cur}${pan}`;
}

export function plural(n: number, one: string, few: string, many: string): string {
  const d = n % 10, h = n % 100;
  if (d === 1 && h !== 11) return one;
  if (d >= 2 && d <= 4 && (h < 12 || h > 14)) return few;
  return many;
}
