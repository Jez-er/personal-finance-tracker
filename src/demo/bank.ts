import { MonoError, type MonoClient } from "@/mono/client";
import type { ClientInfo, StatementItem } from "@/mono/schemas";
import type { RateSource } from "@/worker/nbu";
import { addDays, addMonths, daysBetween, localDate, weekday, zonedToUtc, type LocalDate } from "@/lib/time";

/** Імітований банк: детерміновані вигадані операції, жодних мережевих запитів. */

export const DEMO_MONTHS = 13;
const UAH = 980, USD = 840, EUR = 978;
export const DEMO = { black: "demo-black", white: "demo-white", usd: "demo-usd", jar: "demo-jar", jar2: "demo-jar-gift" } as const;
type AccId = (typeof DEMO)[keyof typeof DEMO];

const IBAN: Record<string, string> = {
  [DEMO.black]: "UA000000000000000000000000001", [DEMO.white]: "UA000000000000000000000000002", [DEMO.usd]: "UA000000000000000000000000003",
};
const LIMIT = 2_000_000;

function rng(seed: string): () => number {
  let h = 2166136261;
  for (let i = 0; i < seed.length; i++) h = Math.imul(h ^ seed.charCodeAt(i), 16777619);
  return () => {
    h = (h + 0x6d2b79f5) | 0;
    let t = Math.imul(h ^ (h >>> 15), 1 | h);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Курс у стотисячних гривні, плавно змінюється; лише для демо. */
function demoRate(currency: number, date: LocalDate): number {
  const d = daysBetween("2025-01-01", date);
  const base = currency === USD ? 4_180_000 : currency === EUR ? 4_760_000 : 1_120_000;
  return Math.round(base * (1 + 0.0001 * d + 0.012 * Math.sin(d / 23)));
}
export const demoRates: RateSource = async (currency, from, to) => {
  const out: { date: LocalDate; rate: string }[] = [];
  for (let d = from; d <= to; d = addDays(d, 1)) {
    const r = demoRate(currency, d);
    out.push({ date: d, rate: `${Math.trunc(r / 100_000)}.${String(r % 100_000).padStart(5, "0")}` });
  }
  return out;
};

interface Ev { acc: AccId; at: Date; desc: string; mcc: number; amount: number; op?: [number, number]; iban?: string; comment?: string; hold?: boolean }

type Shop = [name: string, mcc: number, min: number, max: number, weight: number];
const SHOPS: Shop[] = [
  ["Сільпо", 5411, 18000, 115000, 20], ["АТБ", 5411, 9000, 62000, 18], ["Новус", 5411, 22000, 98000, 6],
  ["Аптека Доброго Дня", 5912, 9000, 64000, 5], ["Львівські круасани", 5814, 9500, 26000, 9], ["Пузата хата", 5812, 14000, 31000, 7],
  ["Aroma Kava", 5814, 5500, 13500, 16], ["Bolt", 4121, 8500, 29000, 11], ["Uklon", 4121, 9000, 31000, 6],
  ["Київський метрополітен", 4111, 800, 1600, 12], ["OKKO", 5541, 70000, 210000, 4], ["Rozetka", 5732, 39000, 460000, 3],
  ["Книгарня Є", 5942, 24000, 88000, 2], ["Multiplex", 7832, 18000, 52000, 3], ["Zara", 5651, 80000, 340000, 1.5],
  ["Епіцентр", 5200, 25000, 290000, 2], ["EVA", 5977, 12000, 68000, 4], ["Повернись живим", 8398, 10000, 50000, 3], ["Нова пошта", 4215, 6000, 19000, 5],
];
const WEIGHT = SHOPS.reduce((s, x) => s + x[4], 0);

function buildEvents(start: LocalDate, anchor: LocalDate, until: LocalDate): Ev[] {
  const ev: Ev[] = [];
  const at = (d: LocalDate, h: number, m: number, s = 0) => zonedToUtc(d, h, m, s);
  const day = (d: LocalDate) => Number(d.slice(8));
  const transfer = (from: AccId, to: AccId, d: LocalDate, h: number, m: number, amount: number, out: string, inn: string) => {
    ev.push({ acc: from, at: at(d, h, m, 10), desc: out, mcc: 4829, amount: -amount, iban: IBAN[to] });
    ev.push({ acc: to, at: at(d, h, m, 11), desc: inn, mcc: 4829, amount, iban: IBAN[from] });
  };
  const topUp = (d: LocalDate, amount: number) => transfer(DEMO.black, DEMO.jar, d, 10, 5, amount, "На банку «Подушка безпеки»", "З чорної картки");
  const withdraw = (d: LocalDate, amount: number) => transfer(DEMO.jar, DEMO.black, d, 18, 40, amount, "На чорну картку", "З банки «Подушка безпеки»");
  const fx = (d: LocalDate, h: number, m: number, desc: string, mcc: number, cents: number, cur: number) =>
    ev.push({ acc: DEMO.black, at: at(d, h, m), desc, mcc, amount: -Math.round((cents * demoRate(cur, d)) / 100_000 * 1.01), op: [-cents, cur] });

  for (let d = start; d <= until; d = addDays(d, 1)) {
    const r = rng(d);
    const n = daysBetween(anchor, d); // від'ємне — до дня створення демо
    const wd = weekday(d);
    const count = 1 + Math.floor(r() * (wd >= 4 ? 5 : 3.4));
    for (let i = 0; i < count; i++) {
      let pick = r() * WEIGHT;
      const shop = SHOPS.find((s) => (pick -= s[4]) < 0) ?? SHOPS[0]!;
      const amount = -Math.round((shop[2] + (shop[3] - shop[2]) * r() ** 1.8) / 10) * 10;
      const white = r() < 0.4;
      const time = at(d, 8 + Math.floor(r() * 14), Math.floor(r() * 60), Math.floor(r() * 60));
      ev.push({ acc: white ? DEMO.white : DEMO.black, at: time, desc: shop[0], mcc: shop[1], amount });
      if (shop[0] === "Rozetka" && r() < 0.45) {
        ev.push({ acc: white ? DEMO.white : DEMO.black, at: at(addDays(d, 6), 13, 20), desc: "Скасування. Rozetka", mcc: shop[1], amount: -Math.round(amount * (r() < 0.5 ? 1 : 0.4)) });
      }
    }
    const dd = day(d);
    if (dd === 5) ev.push({ acc: DEMO.black, at: at(d, 11, 12), desc: "Зарплата. ТОВ «Приклад»", mcc: 4829, amount: 3_450_000 });
    if (dd === 20) ev.push({ acc: DEMO.black, at: at(d, 11, 47), desc: "Аванс. ТОВ «Приклад»", mcc: 4829, amount: 2_600_000 });
    if (dd === 12) ev.push({ acc: DEMO.usd, at: at(d, 16, 3), desc: "Oplata poslug, Example LLC", mcc: 4829, amount: 38_000 + Math.floor(r() * 9) * 1000 });
    if (dd === 14) {
      const cents = 20_000;
      const uah = Math.round((cents * demoRate(USD, d)) / 100_000 * 0.995);
      ev.push({ acc: DEMO.usd, at: at(d, 12, 30, 4), desc: "На чорну картку", mcc: 4829, amount: -cents, op: [-uah, UAH] });
      ev.push({ acc: DEMO.black, at: at(d, 12, 30, 5), desc: "З доларової картки", mcc: 4829, amount: uah, op: [uah, UAH] });
    }
    if (dd === 2) ev.push({ acc: DEMO.black, at: at(d, 9, 30), desc: "Оренда квартири", mcc: 4829, amount: -1_800_000, comment: "За місяць" });
    if (dd === 15) ev.push({ acc: DEMO.black, at: at(d, 9, 15), desc: "Комунальні послуги", mcc: 4900, amount: -(145_000 + Math.floor(r() * 90_000)) });
    if (wd === 0) transfer(DEMO.black, DEMO.white, d, 9, 0, 300_000, "На білу картку", "З чорної картки");
    if (dd === 25) ev.push({ acc: DEMO.white, at: at(d, 17, 20), desc: "Банкомат", mcc: 6011, amount: -100_000 });
    if (dd === 28) ev.push({ acc: DEMO.black, at: at(d, 20, 5), desc: "Відсотки та кешбек", mcc: 6012, amount: 12_000 + Math.floor(r() * 16_000) });
    if (dd === 17) ev.push({ acc: DEMO.white, at: at(d, 21, 10), desc: "Олена К.", mcc: 4829, amount: r() < 0.5 ? 45_000 : -60_000 });

    // Регулярні списання
    if (dd === 8) fx(d, 3, 14, "Netflix", 4899, 799, EUR);
    if (dd === 11) fx(d, 4, 2, "Spotify", 5815, 599, USD);
    if (dd === 3) ev.push({ acc: DEMO.white, at: at(d, 7, 0), desc: "Київстар", mcc: 4814, amount: -30_000 });
    if (dd === 10) ev.push({ acc: DEMO.black, at: at(d, 8, 0), desc: "Sport Life", mcc: 7997, amount: n > -50 ? -135_000 : -110_000 });
    if (dd === 18 && n < -45) ev.push({ acc: DEMO.black, at: at(d, 5, 30), desc: "YouTube Premium", mcc: 5815, amount: -14_900 });
    if (wd === 2 && n > -160) ev.push({ acc: DEMO.white, at: at(d, 7, 30), desc: "Фермерська скринька", mcc: 5499, amount: -42_000 });
    if (n === -371 || n === -6) ev.push({ acc: DEMO.black, at: at(d, 6, 0), desc: "NIC.UA", mcc: 4816, amount: -48_000 });

    // Накопичення
    if (dd === 6) topUp(d, 500_000);
    if (n === -75) withdraw(d, 600_000);
    if (n === -52) withdraw(d, 150_000);
    if (n === -40) withdraw(d, 250_000);
    if (n === -31) topUp(d, 350_000);
    if (n === -3) withdraw(d, 100_000);
    if (n === -1) topUp(d, 120_000);

    // Сумнівний збіг для списку «Потребує перевірки»
    if (n === -9) {
      ev.push({ acc: DEMO.black, at: at(d, 14, 2), desc: "Андрій П.", mcc: 4829, amount: -70_000 });
      ev.push({ acc: DEMO.white, at: at(d, 14, 26), desc: "Марія С.", mcc: 4829, amount: 70_000 });
    }
    if (n === 0) ev.push({ acc: DEMO.white, at: at(d, 0, 20), desc: "Bolt", mcc: 4121, amount: -18_500, hold: true });
  }
  return ev.sort((a, b) => a.at.getTime() - b.at.getTime());
}

const OPENING: Record<AccId, number> = { [DEMO.black]: 3_400_000 + LIMIT, [DEMO.white]: 420_000, [DEMO.usd]: 65_000, [DEMO.jar]: 1_200_000, [DEMO.jar2]: 90_000 };

export function createDemoClient(anchor: LocalDate, now: () => Date): MonoClient {
  const start = addMonths(anchor, -DEMO_MONTHS);
  const ledger = () => {
    const bal = { ...OPENING };
    const items = new Map<AccId, StatementItem[]>(Object.values(DEMO).map((id) => [id, []]));
    const t = now();
    buildEvents(start, anchor, localDate(t)).forEach((e, i) => {
      if (e.at > t) return;
      bal[e.acc] += e.amount;
      items.get(e.acc)!.push({
        id: `demo-${e.at.getTime() / 1000}-${i}`, time: e.at.getTime() / 1000, description: e.desc, mcc: e.mcc, originalMcc: e.mcc,
        hold: e.hold ?? false, amount: e.amount, operationAmount: e.op?.[0] ?? e.amount,
        currencyCode: e.op?.[1] ?? (e.acc === DEMO.usd ? USD : UAH), commissionRate: 0, cashbackAmount: 0, balance: bal[e.acc],
        comment: e.comment ?? null, counterName: null, counterIban: e.iban ?? null,
      });
    });
    return { bal, items };
  };
  return {
    async clientInfo(): Promise<ClientInfo> {
      const { bal } = ledger();
      const card = (id: AccId, type: string, currencyCode: number, creditLimit: number, pan: string) =>
        ({ id, type, currencyCode, creditLimit, balance: bal[id], maskedPan: [pan], iban: IBAN[id]! });
      return {
        accounts: [
          card(DEMO.black, "black", UAH, LIMIT, "444111******0001"), card(DEMO.white, "white", UAH, 0, "444111******0002"),
          card(DEMO.usd, "black", USD, 0, "444111******0003"),
        ],
        jars: [
          { id: DEMO.jar, title: "Подушка безпеки", currencyCode: UAH, balance: bal[DEMO.jar], goal: 10_000_000 },
          { id: DEMO.jar2, title: "Подарунки", currencyCode: UAH, balance: bal[DEMO.jar2], goal: null },
        ],
      };
    },
    async statement(id, from, to) {
      const list = ledger().items.get(id as AccId);
      if (!list) throw new MonoError("request", 400);
      return list.filter((i) => i.time * 1000 >= from.getTime() && i.time * 1000 <= to.getTime()).reverse().slice(0, 500);
    },
  };
}
