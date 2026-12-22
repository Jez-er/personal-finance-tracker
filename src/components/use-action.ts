"use client";

import { useTransition } from "react";
import { toast } from "sonner";
import type { ActionResult } from "@/app/actions";

export function useAction() {
  const [pending, start] = useTransition();
  const run = (fn: () => Promise<ActionResult>, success?: string, onDone?: () => void) =>
    start(async () => {
      try {
        const r = await fn();
        if (!r.ok) { toast.error(r.error); return; }
        if (success) toast.success(success);
        onDone?.();
      } catch {
        toast.error("Немає зв'язку із застосунком. Перевірте, чи він запущений");
      }
    });
  return { pending, run };
}
