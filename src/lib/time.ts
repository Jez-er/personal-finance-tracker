export const TZ = "Europe/Kyiv";

export type LocalDate = string; // YYYY-MM-DD
export type PeriodKind = "day" | "week" | "month" | "year";
export interface Period { kind: PeriodKind; date: LocalDate; start: Date; end: Date }

const partsFmt = new Intl.DateTimeFormat("en-CA", {
  timeZone: TZ, hourCycle: "h23",
  year: "numeric", month: "2-digit", day: "2-digit",
  hour: "2-digit", minute: "2-digit", second: "2-digit",
});

export interface LocalParts { year: number; month: number; day: number; hour: number; minute: number; second: number }

export function localParts(at: Date): LocalParts {
  const p: Record<string, number> = {};
  for (const { type, value } of partsFmt.formatToParts(at)) if (type !== "literal") p[type] = Number(value);
  return p as unknown as LocalParts;
}

const pad = (n: number) => String(n).padStart(2, "0");
const iso = (y: number, m: number, d: number) => `${String(y).padStart(4, "0")}-${pad(m)}-${pad(d)}`;

export function localDate(at: Date): LocalDate {
  const p = localParts(at);
  return iso(p.year, p.month, p.day);
}

const offsetMs = (at: Date) => {
  const p = localParts(at);
  return Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute, p.second) - Math.floor(at.getTime() / 1000) * 1000;
};

/** Київський місцевий час → момент UTC. Неіснуюча година навесні зсувається вперед. */
export function zonedToUtc(date: LocalDate, hour = 0, minute = 0, second = 0): Date {
  const [y, m, d] = splitDate(date);
  const wall = Date.UTC(y, m - 1, d, hour, minute, second);
  const early = offsetMs(new Date(wall - 86_400_000));
  const late = offsetMs(new Date(wall + 86_400_000));
  for (const off of [early, late]) {
    const t = new Date(wall - off);
    if (offsetMs(t) === off) return t;
  }
  return new Date(wall - early);
}

function splitDate(date: LocalDate): [number, number, number] {
  const [y, m, d] = date.split("-").map(Number);
  return [y!, m!, d!];
}

export function isLocalDate(v: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(v)) return false;
  const [y, m, d] = splitDate(v);
  return y >= 2000 && y <= 2100 && new Date(Date.UTC(y, m - 1, d)).toISOString().slice(0, 10) === v;
}

export function addDays(date: LocalDate, n: number): LocalDate {
  const [y, m, d] = splitDate(date);
  return new Date(Date.UTC(y, m - 1, d + n)).toISOString().slice(0, 10);
}

/** Додає місяці, обрізаючи день до кінця місяця (31 січня + 1 = 28/29 лютого). */
export function addMonths(date: LocalDate, n: number, anchorDay?: number): LocalDate {
  const [y, m, d] = splitDate(date);
  const first = new Date(Date.UTC(y, m - 1 + n, 1));
  const last = new Date(Date.UTC(first.getUTCFullYear(), first.getUTCMonth() + 1, 0)).getUTCDate();
  return iso(first.getUTCFullYear(), first.getUTCMonth() + 1, Math.min(anchorDay ?? d, last));
}

export function daysBetween(a: LocalDate, b: LocalDate): number {
  const [ay, am, ad] = splitDate(a);
  const [by, bm, bd] = splitDate(b);
  return Math.round((Date.UTC(by, bm - 1, bd) - Date.UTC(ay, am - 1, ad)) / 86_400_000);
}

/** 0 — понеділок, 6 — неділя. */
export function weekday(date: LocalDate): number {
  const [y, m, d] = splitDate(date);
  return (new Date(Date.UTC(y, m - 1, d)).getUTCDay() + 6) % 7;
}

function periodStartDate(kind: PeriodKind, date: LocalDate): LocalDate {
  if (kind === "week") return addDays(date, -weekday(date));
  if (kind === "month") return `${date.slice(0, 7)}-01`;
  if (kind === "year") return `${date.slice(0, 4)}-01-01`;
  return date;
}

export function shiftDate(kind: PeriodKind, date: LocalDate, n: number): LocalDate {
  if (kind === "day") return addDays(date, n);
  if (kind === "week") return addDays(date, 7 * n);
  return addMonths(date, kind === "month" ? n : 12 * n);
}

/** Період, що містить дату: [start, end). */
export function getPeriod(kind: PeriodKind, date: LocalDate): Period {
  const first = periodStartDate(kind, date);
  return { kind, date: first, start: zonedToUtc(first), end: zonedToUtc(shiftDate(kind, first, 1)) };
}

export const shiftPeriod = (p: Period, n: number) => getPeriod(p.kind, shiftDate(p.kind, p.date, n));

/**
 * Відрізки для порівняння. Незавершений період порівнюємо з такою самою частиною
 * попереднього: стільки ж місцевих днів і той самий час доби (перехід на літній
 * час не зсуває межу), але не далі кінця попереднього періоду.
 */
export function comparisonRanges(p: Period, now: Date) {
  const prev = shiftPeriod(p, -1);
  const partial = now >= p.start && now < p.end;
  if (!partial) {
    return { partial, current: { start: p.start, end: p.end }, previous: { start: prev.start, end: prev.end } };
  }
  const n = localParts(now);
  const elapsedDays = daysBetween(p.date, localDate(now));
  const cut = zonedToUtc(addDays(prev.date, elapsedDays), n.hour, n.minute, n.second);
  return {
    partial,
    current: { start: p.start, end: now },
    previous: { start: prev.start, end: cut < prev.end ? cut : prev.end },
  };
}

/** Кількість місцевих календарних днів, яких торкається [start, end). */
export function localDaysIn(start: Date, end: Date): number {
  if (end <= start) return 0;
  return daysBetween(localDate(start), localDate(new Date(end.getTime() - 1))) + 1;
}

export interface Bucket { key: string; start: Date; end: Date }

/** День → години (23 або 25 у дні переходу), тиждень і місяць → дні, рік → місяці. */
export function getBuckets(p: Period): Bucket[] {
  const out: Bucket[] = [];
  if (p.kind === "day") {
    for (let t = p.start.getTime(); t < p.end.getTime(); t += 3_600_000) {
      const start = new Date(t);
      out.push({ key: `${pad(localParts(start).hour)}:00`, start, end: new Date(t + 3_600_000) });
    }
    return out;
  }
  const step: PeriodKind = p.kind === "year" ? "month" : "day";
  for (let b = getPeriod(step, p.date); b.start < p.end; b = shiftPeriod(b, 1)) {
    out.push({ key: b.date, start: b.start, end: b.end });
  }
  return out;
}

const fmt = (o: Intl.DateTimeFormatOptions) => new Intl.DateTimeFormat("uk-UA", { timeZone: TZ, ...o });
const F = {
  date: fmt({ day: "numeric", month: "long", year: "numeric" }),
  short: fmt({ day: "numeric", month: "short" }),
  time: fmt({ hour: "2-digit", minute: "2-digit" }),
  month: fmt({ month: "long", year: "numeric" }),
};
const midday = (d: LocalDate) => zonedToUtc(d, 12);
// Без кінцевого «р.»: дата часто стоїть перед крапкою або комою.
const noYearMark = (s: string) => s.replace(/\s*р\.$/u, "");
export const formatDate = (d: LocalDate) => noYearMark(F.date.format(midday(d)));
export const formatShortDate = (d: LocalDate) => F.short.format(midday(d));
export const formatTime = (at: Date) => F.time.format(at);
export const formatDateTime = (at: Date) => `${F.short.format(at)}, ${F.time.format(at)}`;

export function periodLabel(p: Period): string {
  if (p.kind === "day") return formatDate(p.date);
  if (p.kind === "month") return noYearMark(F.month.format(midday(p.date))).replace(/^./, (c) => c.toUpperCase());
  if (p.kind === "year") return `${p.date.slice(0, 4)} рік`;
  return `${formatShortDate(p.date)} – ${formatDate(addDays(p.date, 6))}`;
}
