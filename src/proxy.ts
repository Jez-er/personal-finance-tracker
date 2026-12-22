import { NextResponse, type NextRequest } from "next/server";

const LOCAL = new Set(["localhost", "127.0.0.1"]);

/**
 * Застосунок відповідає лише на локальні адреси. Без цього чужий сайт міг би
 * прочитати дані через DNS rebinding.
 */
export function proxy(req: NextRequest) {
  const host = (req.headers.get("host") ?? "").replace(/:\d+$/, "");
  if (!LOCAL.has(host)) return new NextResponse("Доступ лише з цього комп'ютера", { status: 403 });
  return NextResponse.next();
}
