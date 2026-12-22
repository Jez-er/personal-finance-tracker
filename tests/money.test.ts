import { expect, it } from "vitest";
import { convertMinor, formatMoney, parseMoney } from "@/lib/money";

it("формат 12 345,67 ₴", () => {
  expect(formatMoney(1234567).replaceAll("\u00a0", " ")).toBe("12 345,67 ₴");
  expect(formatMoney(-5, 840).replaceAll("\u00a0", " ")).toBe("−0,05 $");
  expect(formatMoney(100, 980, { sign: "always" }).replaceAll("\u00a0", " ")).toBe("+1,00 ₴");
});
it("конвертація цілими числами з округленням", () => {
  expect(convertMinor(100, "45.0744")).toBe(4507);
  expect(convertMinor(1, "0.5")).toBe(1);
  expect(convertMinor(-1, "0.5")).toBe(-1);
  expect(convertMinor(900_000_000_000, "45.07440000")).toBe(40_566_960_000_000);
});
it("розбір вводу", () => {
  expect(parseMoney("12 345,67")).toBe(1234567);
  expect(parseMoney("0,1")).toBe(10);
  expect(parseMoney("19.99")).toBe(1999);
  for (const bad of ["", "abc", "1,234", "1e5"]) expect(parseMoney(bad)).toBeNull();
});
