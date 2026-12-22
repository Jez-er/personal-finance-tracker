"use client";

import { useRouter } from "next/navigation";
import { startTransition } from "react";
import { Button } from "@/components/ui/button";

export default function ErrorPage({ reset }: { error: Error; reset: () => void }) {
  const router = useRouter();
  return (
    <div role="alert" className="flex flex-col items-center gap-3 rounded-xl border bg-card py-16 text-center">
      <h1 className="text-lg font-semibold">Не вдалося завантажити сторінку</h1>
      <p className="max-w-md px-4 text-sm text-muted-foreground">Збережені дані на місці. Якщо помилка повторюється, перевірте <code>docker compose ps</code>.</p>
      <Button onClick={() => startTransition(() => { router.refresh(); reset(); })}>Спробувати ще раз</Button>
    </div>
  );
}
