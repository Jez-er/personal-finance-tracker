import { describe, expect, it } from "vitest";
import { addMonths, comparisonRanges, getBuckets, getPeriod, localDate, localDaysIn, shiftPeriod, weekday, zonedToUtc } from "@/lib/time";

const h = (a: Date, b: Date) => (b.getTime() - a.getTime()) / 3_600_000;

describe("межі періодів за Києвом", () => {
  it("доба починається опівночі в Києві, а не в UTC", () => {
    expect(getPeriod("day", "2026-01-15").start.toISOString()).toBe("2026-01-14T22:00:00.000Z");
    expect(getPeriod("day", "2026-07-15").start.toISOString()).toBe("2026-07-14T21:00:00.000Z");
    expect(localDate(new Date("2026-01-14T22:00:00Z"))).toBe("2026-01-15");
    expect(localDate(new Date("2026-01-14T21:59:59Z"))).toBe("2026-01-14");
  });
  it("тиждень починається з понеділка", () => {
    const w = getPeriod("week", "2026-03-01"); // неділя
    expect(w.date).toBe("2026-02-23");
    expect(weekday(w.date)).toBe(0);
    expect(getPeriod("week", "2026-03-02").date).toBe("2026-03-02");
  });
  it("місяць і рік, зокрема високосний", () => {
    expect(localDaysIn(getPeriod("month", "2028-02-10").start, getPeriod("month", "2028-02-10").end)).toBe(29);
    expect(shiftPeriod(getPeriod("month", "2026-01-31"), -1).date).toBe("2025-12-01");
    expect(shiftPeriod(getPeriod("year", "2026-05-05"), 1).date).toBe("2027-01-01");
    expect(addMonths("2026-01-31", 1)).toBe("2026-02-28");
    expect(addMonths("2026-02-28", 1, 31)).toBe("2026-03-31");
  });
});

describe("літній і зимовий час", () => {
  it("весняна доба має 23 години, осіння 25", () => {
    const spring = getPeriod("day", "2026-03-29"), autumn = getPeriod("day", "2026-10-25");
    expect(h(spring.start, spring.end)).toBe(23);
    expect(h(autumn.start, autumn.end)).toBe(25);
    expect(getBuckets(spring)).toHaveLength(23);
    expect(getBuckets(autumn)).toHaveLength(25);
    expect(getBuckets(spring).map((b) => b.key)).not.toContain("03:00");
    expect(getBuckets(autumn).filter((b) => b.key === "03:00")).toHaveLength(2);
  });
  it("кошики покривають місяць переходу без дірок", () => {
    const p = getPeriod("month", "2026-10-01");
    const b = getBuckets(p);
    expect(b).toHaveLength(31);
    expect(b[0]!.start).toEqual(p.start);
    expect(b.at(-1)!.end).toEqual(p.end);
    b.slice(1).forEach((x, i) => expect(x.start).toEqual(b[i]!.end));
  });
  it("неіснуючий місцевий час зсувається вперед", () => {
    expect(zonedToUtc("2026-03-29", 3, 30).toISOString()).toBe("2026-03-29T01:30:00.000Z");
  });
});

describe("чесне порівняння незавершеного періоду", () => {
  it("бере ту саму частину попереднього місяця", () => {
    const now = zonedToUtc("2026-05-10", 15);
    const r = comparisonRanges(getPeriod("month", "2026-05-10"), now);
    expect(r.partial).toBe(true);
    expect(r.current.end).toEqual(now);
    expect(r.previous).toEqual({ start: zonedToUtc("2026-04-01"), end: zonedToUtc("2026-04-10", 15) });
  });
  it("не виходить за кінець коротшого місяця", () => {
    const r = comparisonRanges(getPeriod("month", "2026-03-31"), zonedToUtc("2026-03-31", 12));
    expect(r.previous.end).toEqual(zonedToUtc("2026-03-01"));
  });
  it("перехід на літній час не зсуває годину", () => {
    const r = comparisonRanges(getPeriod("week", "2026-03-30"), zonedToUtc("2026-04-05", 10));
    expect(r.previous.end).toEqual(zonedToUtc("2026-03-29", 10));
  });
  it("завершений період порівнює повністю", () => {
    const r = comparisonRanges(getPeriod("month", "2026-04-01"), zonedToUtc("2026-06-01"));
    expect(r.partial).toBe(false);
    expect(r.previous.end).toEqual(r.current.start);
  });
});
