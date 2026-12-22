import { sql } from "drizzle-orm";
import { getDb } from "@/db/client";

export const dynamic = "force-dynamic";

export async function GET() {
  try {
    await getDb().execute(sql`select 1`);
    return new Response("ok");
  } catch {
    return new Response("db", { status: 503 });
  }
}
