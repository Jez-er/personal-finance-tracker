/**
 * Помилки БД містять параметри запиту (суми, описи, IBAN), тому в консоль
 * пускаємо лише назву помилки та місце в коді.
 */
export function describeError(e: unknown): string {
  if (!(e instanceof Error)) return "невідома помилка";
  const cause = e.cause as { code?: unknown } | undefined;
  const code = typeof cause?.code === "string" ? ` [${cause.code}]` : "";
  const at = e.stack?.split("\n").filter((l) => /^\s+at /.test(l)).slice(0, 6).join("\n") ?? "";
  const digest = (e as { digest?: unknown }).digest;
  return `${e.name}${code}${typeof digest === "string" ? ` (digest ${digest})` : ""}\n${at}`;
}

export function installSafeConsole(): void {
  for (const level of ["error", "warn", "log"] as const) {
    const original = console[level].bind(console);
    console[level] = (...args: unknown[]) =>
      original(...args.map((a) => {
        if (a instanceof Error) return describeError(a);
        if (typeof a === "string") return a.replace(/Failed query:[\s\S]*?params:.*/g, "Failed query: [приховано]").replace(/\bUA\d{27}\b/g, "[IBAN]");
        return a;
      }));
  }
}
