import { defineConfig } from "vitest/config";
import { fileURLToPath } from "node:url";

export default defineConfig({
  resolve: { alias: { "@": fileURLToPath(new URL("./src", import.meta.url)) } },
  // Тести не повинні залежати від часового поясу комп'ютера.
  test: { include: ["tests/**/*.test.ts"], env: { TZ: "America/New_York" }, testTimeout: 20_000, hookTimeout: 30_000 },
});
