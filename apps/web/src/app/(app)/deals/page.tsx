"use client";

import { Suspense, useCallback, useEffect, useMemo, useState } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { Shell } from "@/components/Shell";
import { DealModal } from "@/components/deals/DealModal";
import { DealsAnalytics } from "@/components/deals/DealsAnalytics";
import { DealsBoard } from "@/components/deals/DealsBoard";
import { DealsList } from "@/components/deals/DealsList";
import { DealsViewTabs } from "@/components/deals/DealsViewTabs";
import { api, User } from "@/lib/api";
import { type Deal, type DealPatch, parseDealsView } from "@/lib/deals";
import { isAdminRole } from "@/lib/roles";

function DealsPageInner() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const view = parseDealsView(searchParams.get("view"));
  const [user, setUser] = useState<User | null>(null);
  const [deals, setDeals] = useState<Deal[]>([]);
  const [selectedId, setSelectedId] = useState<string | null>(() => searchParams.get("deal"));
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(true);

  const load = useCallback(
    async (me: User) => {
      if (!me.modules?.includes("deals")) {
        router.replace("/");
        return;
      }
      const rows = await api<Deal[]>("/api/v1/deals");
      setDeals(rows);
    },
    [router],
  );

  useEffect(() => {
    let cancelled = false;
    api<User>("/api/v1/auth/me")
      .then(async (u) => {
        if (cancelled) return;
        setUser(u);
        await load(u);
      })
      .catch((e) => {
        if (!cancelled) setError(e instanceof Error ? e.message : "Ошибка");
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [load]);

  const isBoss = isAdminRole(user?.role);
  const selected = useMemo(
    () => deals.find((d) => d.id === selectedId) ?? null,
    [deals, selectedId],
  );

  async function onCreate(input: { title: string; client: string; amount: number }) {
    if (!user) return;
    const created = await api<Deal>("/api/v1/deals", {
      method: "POST",
      body: JSON.stringify({ ...input, stage: "new" }),
    });
    await load(user);
    setSelectedId(created.id);
  }

  async function onStage(id: string, stage: string) {
    if (!user) return;
    setDeals((prev) => prev.map((d) => (d.id === id ? { ...d, stage } : d)));
    try {
      await api(`/api/v1/deals/${id}`, {
        method: "PATCH",
        body: JSON.stringify({ stage }),
      });
    } catch (e) {
      setError(e instanceof Error ? e.message : "Не удалось сменить этап");
      await load(user);
    }
  }

  async function onSave(id: string, patch: DealPatch) {
    if (!user) return;
    setDeals((prev) => prev.map((d) => (d.id === id ? { ...d, ...patch } : d)));
    try {
      const updated = await api<Deal>(`/api/v1/deals/${id}`, {
        method: "PATCH",
        body: JSON.stringify(patch),
      });
      setDeals((prev) => prev.map((d) => (d.id === id ? updated : d)));
    } catch (e) {
      await load(user);
      throw e;
    }
  }

  const scrollViews = view === "list" || view === "analytics";

  return (
    <Shell
      userName={user?.name}
      userModules={user?.modules}
      userRole={user?.role}
      title="Сделки"
      topbarExtra={<DealsViewTabs />}
    >
      <div className={`board deals${scrollViews ? " deals--scroll" : ""}`}>
        {error ? (
          <p className="error" role="alert">
            {error}
          </p>
        ) : null}

        {loading ? <p className="muted">Загрузка…</p> : null}

        {!loading && view === "board" ? (
          <DealsBoard
            deals={deals}
            isBoss={!!isBoss}
            selectedId={selectedId}
            onSelect={setSelectedId}
            onStage={onStage}
            onCreate={onCreate}
          />
        ) : null}

        {!loading && view === "list" ? (
          <DealsList
            deals={deals}
            isBoss={!!isBoss}
            onSelect={setSelectedId}
            onStage={onStage}
            onCreate={onCreate}
          />
        ) : null}

        {!loading && view === "analytics" ? (
          <DealsAnalytics deals={deals} isBoss={!!isBoss} />
        ) : null}
      </div>

      <DealModal
        deal={selected}
        isBoss={!!isBoss}
        onClose={() => setSelectedId(null)}
        onSave={onSave}
      />
    </Shell>
  );
}

export default function DealsPage() {
  return (
    <Suspense fallback={null}>
      <DealsPageInner />
    </Suspense>
  );
}
