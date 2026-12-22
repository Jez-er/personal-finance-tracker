"use client";

import { SlidersHorizontal } from "lucide-react";
import { useState } from "react";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";

/** На телефоні фільтри згорнуті, на більшому екрані видно завжди. */
export function FilterBox({ active, children }: { active: boolean; children: React.ReactNode }) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <Button variant="outline" className="mb-4 w-full md:hidden" aria-expanded={open} onClick={() => setOpen(!open)}><SlidersHorizontal />{open ? "Сховати фільтри" : active ? "Пошук і фільтри (застосовано)" : "Пошук і фільтри"}</Button>
      <div className={cn("md:block", !open && "hidden")}>{children}</div>
    </>
  );
}
