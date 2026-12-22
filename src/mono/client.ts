import { z } from "zod";
import { clientInfoSchema, statementSchema, type ClientInfo, type StatementItem } from "./schemas";

export type MonoErrorKind = "rate_limit" | "server" | "network" | "token" | "request" | "format";

/** Повідомлення навмисно без тіла відповіді, URL і токена: воно потрапляє в журнал. */
export class MonoError extends Error {
  constructor(readonly kind: MonoErrorKind, readonly status?: number) {
    super(
      {
        rate_limit: "Монобанк просить зачекати (429)",
        server: `Монобанк тимчасово недоступний (${status})`,
        network: "Немає зв'язку з монобанком",
        token: "Токен монобанку недійсний або відкликаний",
        request: `Монобанк відхилив запит (${status})`,
        format: "Неочікуваний формат відповіді монобанку",
      }[kind],
    );
  }
  get retryable() { return this.kind === "rate_limit" || this.kind === "server" || this.kind === "network"; }
}

export interface MonoClient {
  clientInfo(): Promise<ClientInfo>;
  statement(accountId: string, from: Date, to: Date): Promise<StatementItem[]>;
}

const unix = (d: Date) => Math.floor(d.getTime() / 1000);

export function createMonoClient(token: string, fetchFn: typeof fetch = fetch, baseUrl = "https://api.monobank.ua"): MonoClient {
  async function get<T extends z.ZodType>(path: string, schema: T): Promise<z.output<T>> {
    let res: Response;
    try {
      res = await fetchFn(`${baseUrl}${path}`, {
        headers: { "X-Token": token },
        redirect: "error",
        signal: AbortSignal.timeout(30_000),
      });
    } catch {
      throw new MonoError("network");
    }
    if (res.status === 429) throw new MonoError("rate_limit", 429);
    if (res.status >= 500) throw new MonoError("server", res.status);
    if (res.status === 401 || res.status === 403) throw new MonoError("token", res.status);
    if (!res.ok) throw new MonoError("request", res.status);
    let body: unknown;
    try { body = await res.json(); } catch { throw new MonoError("network"); }
    const parsed = schema.safeParse(body);
    if (!parsed.success) throw new MonoError("format");
    return parsed.data;
  }
  return {
    clientInfo: () => get("/personal/client-info", clientInfoSchema),
    statement: (id, from, to) =>
      get(`/personal/statement/${encodeURIComponent(id)}/${unix(from)}/${unix(to)}`, statementSchema),
  };
}
