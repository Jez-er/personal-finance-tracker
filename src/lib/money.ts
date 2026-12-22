const RATE_SCALE = 100_000_000n;

/** «45.0744» → ціле з 8 знаками після коми. Без float. */
export function parseRate(rate: string): bigint {
  const m = /^(\d+)(?:\.(\d+))?$/.exec(rate.trim());
  if (!m) throw new Error("Некоректний курс");
  const frac = (m[2] ?? "").slice(0, 8).padEnd(8, "0");
  return BigInt(m[1]!) * RATE_SCALE + BigInt(frac);
}

/** Множення копійок на курс із округленням половини від нуля. */
export function convertMinor(amount: number, rate: string): number {
  if (!Number.isSafeInteger(amount)) throw new Error("Сума має бути цілим числом");
  const product = BigInt(amount) * parseRate(rate);
  const abs = product < 0n ? -product : product;
  const rounded = (abs + RATE_SCALE / 2n) / RATE_SCALE;
  return Number(product < 0n ? -rounded : rounded);
}

const NBSP = "\u00a0";
const SYMBOLS: Record<number, string> = { 980: "₴", 840: "$", 978: "€", 985: "zł", 826: "£", 756: "₣", 203: "Kč" };
const CODES: Record<number, string> = { 980: "UAH", 840: "USD", 978: "EUR", 985: "PLN", 826: "GBP", 756: "CHF", 203: "CZK" };

export const UAH = 980;
export const SUPPORTED_CURRENCIES = [980, 840, 978, 985, 826] as const;
export const currencyCodeName = (code: number) => CODES[code] ?? String(code);
export const currencySymbol = (code: number) => SYMBOLS[code] ?? currencyCodeName(code);

export type SignMode = "auto" | "always" | "never";

/** 1234567 → «12 345,67 ₴» з нерозривними пробілами. */
export function formatMoney(
  minor: number,
  currency: number = UAH,
  opts: { sign?: SignMode; decimals?: boolean } = {},
): string {
  const { sign = "auto", decimals = true } = opts;
  let abs = Math.abs(minor);
  if (!decimals) abs = Math.round(abs / 100) * 100;
  const int = String(Math.trunc(abs / 100)).replace(/\B(?=(\d{3})+(?!\d))/g, NBSP);
  const frac = String(abs % 100).padStart(2, "0");
  const prefix =
    sign === "never" || abs === 0 ? "" : minor < 0 ? "−" : sign === "always" ? "+" : "";
  return `${prefix}${int}${decimals ? `,${frac}` : ""}${NBSP}${currencySymbol(currency)}`;
}

/** Для осей графіків: 12 500 ₴ → «12,5 тис.». */
export function formatCompact(minor: number): string {
  const v = minor / 100;
  const abs = Math.abs(v);
  const f = (n: number) => String(Math.round(n * 10) / 10).replace(".", ",").replace("-", "−");
  if (abs >= 1_000_000) return `${f(v / 1_000_000)}${NBSP}млн`;
  if (abs >= 10_000) return `${f(v / 1000)}${NBSP}тис.`;
  return String(Math.round(v)).replace(/\B(?=(\d{3})+(?!\d))/g, NBSP).replace("-", "−");
}

/** Ввід користувача «12 345,67» → копійки; null, якщо це не сума. */
export function parseMoney(input: string): number | null {
  const s = input.replace(/[\s\u00a0\u202f]/g, "").replace(",", ".").replace("−", "-");
  const m = /^(-?)(\d{1,12})(?:\.(\d{1,2}))?$/.exec(s);
  if (!m) return null;
  const value = Number(m[2]) * 100 + Number((m[3] ?? "").padEnd(2, "0"));
  return m[1] && value ? -value : value;
}

export const minorToInput = (minor: number) =>
  `${minor < 0 ? "-" : ""}${Math.trunc(Math.abs(minor) / 100)},${String(Math.abs(minor) % 100).padStart(2, "0")}`;
