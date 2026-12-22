/** Ключ продавця: без номерів магазинів, розділових знаків і префіксів скасування. */
export function merchantKey(description: string): string {
  const cleaned = description
    .toLocaleLowerCase("uk")
    .replace(/^(скасування|повернення)[.:\s]+/u, "")
    .replace(/[^\p{L}\p{N}\s.+&]/gu, " ")
    .replace(/(^|\s)[№#]?\p{N}+(?=\s|$)/gu, " ")
    .replace(/\s+/g, " ")
    .trim();
  return cleaned || description.trim().toLocaleLowerCase("uk");
}

export const merchantName = (description: string) =>
  description.replace(/^(Скасування|Повернення)[.:\s]+/u, "").trim() || "Без опису";
