import { z } from "zod";

const bool = z.enum(["true", "false", ""]).optional().transform((v) => v === "true");

const dbSchema = z.object({
  DB_HOST: z.string().default("127.0.0.1"),
  DB_PORT: z.coerce.number().int().positive().default(5432),
  POSTGRES_USER: z.string().min(1).default("finance"),
  POSTGRES_PASSWORD: z.string().min(1),
  DEMO_MODE: bool,
});

const workerSchema = z.object({
  DEMO_MODE: bool,
  MONOBANK_API_TOKEN: z.string().trim().optional().transform((v) => v || undefined),
});

function parse<T extends z.ZodType>(schema: T): z.output<T> {
  const res = schema.safeParse(process.env);
  if (!res.success) {
    // Лише назви змінних, без значень.
    const names = res.error.issues.map((i) => i.path.join(".")).join(", ");
    throw new Error(`Некоректні змінні середовища: ${names}`);
  }
  return res.data;
}

export const dbEnv = () => parse(dbSchema);
/** Токен читає лише worker. */
export const workerEnv = () => parse(workerSchema);
export const isDemo = () => process.env.DEMO_MODE === "true";
