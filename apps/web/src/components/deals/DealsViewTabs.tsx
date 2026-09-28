"use client";

import { useCallback } from "react";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { type DealsView, parseDealsView } from "@/lib/deals";

const VIEWS: { id: DealsView; label: string }[] = [
  { id: "board", label: "Доска" },
  { id: "list", label: "Список" },
  { id: "analytics", label: "Аналитика" },
];

export function DealsViewTabs() {
  const searchParams = useSearchParams();
  const router = useRouter();
  const pathname = usePathname();
  const view = parseDealsView(searchParams.get("view"));

  const setView = useCallback(
    (next: DealsView) => {
      const params = new URLSearchParams(searchParams.toString());
      if (next === "board") params.delete("view");
      else params.set("view", next);
      const q = params.toString();
      router.replace(q ? `${pathname}?${q}` : pathname, { scroll: false });
    },
    [pathname, router, searchParams],
  );

  return (
    <div className="board-view-tabs" role="tablist" aria-label="Вид сделок">
      {VIEWS.map((v) => {
        const selected = view === v.id;
        return (
          <button
            key={v.id}
            type="button"
            role="tab"
            id={`deals-tab-${v.id}`}
            aria-selected={selected}
            aria-controls={`deals-panel-${v.id}`}
            tabIndex={selected ? 0 : -1}
            className={selected ? "is-active" : undefined}
            onClick={() => setView(v.id)}
            onKeyDown={(e) => {
              if (e.key !== "ArrowLeft" && e.key !== "ArrowRight") return;
              e.preventDefault();
              const idx = VIEWS.findIndex((x) => x.id === view);
              const delta = e.key === "ArrowRight" ? 1 : -1;
              const next = VIEWS[(idx + delta + VIEWS.length) % VIEWS.length]!;
              setView(next.id);
            }}
          >
            {v.label}
          </button>
        );
      })}
    </div>
  );
}
