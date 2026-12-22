"use client";

import { answerReview } from "@/app/actions";
import { Button } from "@/components/ui/button";
import { useAction } from "./use-action";

export function ReviewButtons({ ids }: { ids: string[] }) {
  const { pending, run } = useAction();
  return (
    <div className="flex flex-wrap gap-2">
      <Button size="sm" disabled={pending} onClick={() => run(() => answerReview({ ids, own: true }), "Позначено як переказ між своїми")}>Переказ між своїми</Button>
      <Button size="sm" variant="outline" disabled={pending} onClick={() => run(() => answerReview({ ids, own: false }), "Залишили без змін")}>{ids.length > 1 ? "Різні операції" : "Залишити як є"}</Button>
    </div>
  );
}
