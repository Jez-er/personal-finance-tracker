export interface BaseCategory { slug: string; name: string; kind: "expense" | "income" }

export const BASE_CATEGORIES: BaseCategory[] = [
  { slug: "groceries", name: "Продукти", kind: "expense" },
  { slug: "restaurants", name: "Кафе та ресторани", kind: "expense" },
  { slug: "transport", name: "Транспорт", kind: "expense" },
  { slug: "car", name: "Авто та пальне", kind: "expense" },
  { slug: "housing", name: "Житло та комуналка", kind: "expense" },
  { slug: "telecom", name: "Зв'язок та інтернет", kind: "expense" },
  { slug: "health", name: "Здоров'я", kind: "expense" },
  { slug: "beauty", name: "Краса", kind: "expense" },
  { slug: "clothes", name: "Одяг і взуття", kind: "expense" },
  { slug: "shopping", name: "Покупки", kind: "expense" },
  { slug: "home", name: "Дім і ремонт", kind: "expense" },
  { slug: "electronics", name: "Техніка", kind: "expense" },
  { slug: "digital", name: "Цифрові сервіси", kind: "expense" },
  { slug: "entertainment", name: "Розваги та спорт", kind: "expense" },
  { slug: "travel", name: "Подорожі", kind: "expense" },
  { slug: "education", name: "Освіта та книги", kind: "expense" },
  { slug: "pets", name: "Тварини", kind: "expense" },
  { slug: "charity", name: "Благодійність", kind: "expense" },
  { slug: "government", name: "Податки та держпослуги", kind: "expense" },
  { slug: "cash", name: "Зняття готівки", kind: "expense" },
  { slug: "transfers", name: "Перекази людям", kind: "expense" },
  { slug: "finance", name: "Фінансові послуги", kind: "expense" },
  { slug: "other", name: "Інше", kind: "expense" },
  { slug: "salary", name: "Зарплата", kind: "income" },
  { slug: "incoming", name: "Вхідні перекази", kind: "income" },
  { slug: "interest", name: "Відсотки та кешбек", kind: "income" },
  { slug: "income-other", name: "Інші доходи", kind: "income" },
];

type Range = number | [number, number];
const MCC: [string, Range[]][] = [
  ["groceries", [5297, 5298, 5411, 5412, 5422, 5441, 5451, 5462, 5499, 5921, 5715]],
  ["restaurants", [[5811, 5814]]],
  ["transport", [4111, 4112, 4121, 4131, 4789, 4784]],
  ["car", [5172, 5511, 5521, 5531, 5532, 5533, 5541, 5542, 5552, 5561, 5571, 5983, 7511, 7523, [7531, 7549]]],
  ["housing", [4900, 6513]],
  ["telecom", [4812, 4813, 4814, 4815, 4816, 4821, 4899]],
  ["health", [4119, 5047, 5122, 5912, 5975, 5976, [8011, 8099]]],
  ["beauty", [5977, 7230, 7297, 7298]],
  ["clothes", [5139, 5611, 5621, 5631, 5641, 5651, 5655, 5661, 5681, 5691, 5697, 5698, 5699, 5931, 5948, 5949, 7296]],
  ["home", [1520, 1711, 1731, 1740, 1750, 1761, 5021, 5039, 5072, 5074, 5198, 5200, 5211, 5231, 5251, 5261, [5712, 5719], 5950, 7217, 7349]],
  ["electronics", [5045, 5065, 5722, [5732, 5733], 5946, 7622, 7623, 7629]],
  ["digital", [4818, 5734, 5735, [5815, 5818], 5967, 5968, 7372, 7375, 7379]],
  ["entertainment", [5733, 5816, 5940, 5941, 5945, 5947, 5970, 5971, 7032, 7221, 7829, 7832, 7841, [7911, 7999]]],
  ["travel", [[3000, 3999], 4011, 4411, 4457, 4511, 4582, 4722, 4723, 5309, 7011, 7012, 7033, 7512, 7513, 7519]],
  ["education", [2741, 5111, 5192, 5942, 5943, 5994, [8211, 8299]]],
  ["pets", [742, 5995]],
  ["charity", [8398, 8641, 8651, 8661]],
  ["government", [9211, 9222, 9223, 9311, 9399, 9402, 9405, 9751, 9752]],
  ["cash", [6010, 6011]],
  ["transfers", [4829, 6536, 6537, 6538]],
  ["finance", [6012, 6050, 6051, 6211, 6300, 6381, 6399, 6529, 6530, 6531, 6532, 6533, 6534, 6540, 7276]],
  ["shopping", [[5300, 5310], 5311, 5331, 5399, 5262, [5931, 5999]]],
];

const inRange = (mcc: number, r: Range) => (typeof r === "number" ? r === mcc : mcc >= r[0] && mcc <= r[1]);

/** Перша відповідність перемагає, тому широкі діапазони стоять нижче. */
export function categorySlugByMcc(mcc: number): string {
  return MCC.find(([, ranges]) => ranges.some((r) => inRange(mcc, r)))?.[0] ?? "other";
}

/** Фінансові MCC: надходження з ними — переказ, а не повернення від продавця. */
const FINANCIAL_MCC = new Set([0, 4829, 6010, 6011, 6012, 6050, 6051, 6211, 6529, 6530, 6531, 6532, 6533, 6534, 6536, 6537, 6538, 6540]);
export const isMerchantMcc = (mcc: number) => !FINANCIAL_MCC.has(mcc);

export function incomeSlug(mcc: number, description: string): string {
  if (/зарплат|заробітн|аванс|salary/iu.test(description)) return "salary";
  if (/відсотк|кешбек|cashback|депозит/iu.test(description)) return "interest";
  return mcc === 4829 ? "incoming" : "income-other";
}
