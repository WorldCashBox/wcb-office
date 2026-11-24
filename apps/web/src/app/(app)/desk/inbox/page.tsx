"use client";

import { FormEvent, useCallback, useEffect, useMemo, useState } from "react";
import { api, refreshSession } from "@/lib/desk/api";
import { isAdminRole } from "@/lib/desk/roles";

type Conversation = {
  id: string;
  contact_name: string;
  contact_phone?: string;
  contact_email?: string;
  channel_kind: string;
  agent_name?: string | null;
  last_message?: string | null;
  agent_paused: boolean;
  human_takeover: boolean;
  updated_at: string;
};

type Message = {
  id: string;
  role: string;
  content: string;
  created_at: string;
};

type LeadCard = {
  id: string;
  stage_id?: string | null;
  contact_name: string;
  contact_phone: string;
  contact_email: string;
  fields: Record<string, string>;
  last_message_preview: string;
};

type Detail = Conversation & { messages: Message[]; lead?: LeadCard | null };

type Handoff = {
  id: string;
  conversation_id: string;
  summary: string;
  status: string;
};

type RunLog = {
  id: string;
  tools_used: string[];
  latency_ms: number;
  created_at: string;
};

type Tab = "waiting" | "line" | "mine" | "all";

const CHANNEL_META: Record<string, { label: string; delivery: string; sandbox?: boolean }> = {
  web: { label: "Сайт", delivery: "Клиент получит ответ в чате на сайте", sandbox: true },
  telegram: { label: "Telegram", delivery: "Клиент получит ответ в Telegram" },
  whatsapp: { label: "WhatsApp", delivery: "Клиент получит ответ в WhatsApp (если канал Wazzup настроен)" },
  email: { label: "Email", delivery: "Клиент получит ответ на email (если SMTP настроен)" },
};

function channelMeta(kind: string) {
  return CHANNEL_META[kind] || { label: kind, delivery: "Канал не настроен на исходящие" };
}

function roleLabel(role: string, staffName?: string | null) {
  if (role === "user") return "Клиент";
  if (role === "assistant") return staffName || "Первая линия";
  if (role === "operator") return "Вы";
  if (role === "system") return "Система";
  return role;
}

function prettySummary(raw: string) {
  if (!raw) return "";
  let text = raw.trim();
  for (let i = 0; i < 5; i++) {
    if (text.length >= 2 && text.startsWith('"') && text.endsWith('"')) {
      try {
        const unwrapped = JSON.parse(text);
        if (typeof unwrapped === "string") {
          text = unwrapped;
          continue;
        }
      } catch {
        text = text.slice(1, -1);
      }
    }
    if (!/\\u[0-9a-fA-F]{4}/.test(text)) break;
    const next = text.replace(/\\u([0-9a-fA-F]{4})/g, (_, hex) =>
      String.fromCharCode(parseInt(hex, 16))
    );
    if (next === text) break;
    text = next;
  }
  return text;
}

const FIELD_LABEL: Record<string, string> = {
  business: "Сфера",
  cash_registers: "Кассы",
  city: "Город",
  marking: "Маркировка",
  budget: "Бюджет",
  phone: "Телефон",
  name: "Имя",
  email: "Email",
  need: "Запрос",
};

export default function InboxPage() {
  const [admin, setAdmin] = useState(false);
  const [ready, setReady] = useState(false);
  const [items, setItems] = useState<Conversation[]>([]);
  const [handoffs, setHandoffs] = useState<Handoff[]>([]);
  const [tab, setTab] = useState<Tab>("waiting");
  const [activeId, setActiveId] = useState<string | null>(null);
  const [detail, setDetail] = useState<Detail | null>(null);
  const [logs, setLogs] = useState<RunLog[]>([]);
  const [text, setText] = useState("");
  const [simText, setSimText] = useState("Розница, нужно 2 кассы, город Владивосток");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [typing, setTyping] = useState(false);
  const [hint, setHint] = useState("");

  const waitingIds = useMemo(() => new Set(handoffs.map((h) => h.conversation_id)), [handoffs]);

  const filtered = useMemo(() => {
    if (tab === "waiting") return items.filter((c) => waitingIds.has(c.id));
    if (tab === "mine") return items.filter((c) => c.human_takeover || c.agent_paused);
    if (tab === "line") return items.filter((c) => !c.human_takeover && !c.agent_paused && !waitingIds.has(c.id));
    return items;
  }, [items, tab, waitingIds]);

  const loadList = useCallback(async () => {
    const [convs, hs] = await Promise.all([
      api<Conversation[]>("/api/v1/desk/conversations"),
      api<Handoff[]>("/api/v1/desk/handoffs?status=open"),
    ]);
    setItems(convs);
    setHandoffs(hs);
    setActiveId((prev) => prev || (hs[0]?.conversation_id ?? convs[0]?.id ?? null));
  }, []);

  const loadDetail = useCallback(async (id: string) => {
    const isAdmin = admin;
    const [d, l] = await Promise.all([
      api<Detail>(`/api/v1/desk/conversations/${id}`),
      isAdmin ? api<RunLog[]>(`/api/v1/desk/logs/conversations/${id}`) : Promise.resolve([] as RunLog[]),
    ]);
    setDetail(d);
    setLogs(l);
  }, [admin]);

  useEffect(() => {
    refreshSession().then((s) => {
      setAdmin(isAdminRole(s?.role));
      setReady(true);
    });
  }, []);

  useEffect(() => {
    if (!ready) return;
    loadList().catch((e) => setError(String(e.message || e)));
  }, [loadList, ready]);

  useEffect(() => {
    if (activeId) loadDetail(activeId).catch((e) => setError(String(e.message || e)));
    else setDetail(null);
  }, [activeId, loadDetail]);

  useEffect(() => {
    if (handoffs.length && tab === "all") setTab("waiting");
  }, [handoffs.length]);

  async function waitForAssistant(conversationId: string, beforeCount: number) {
    setTyping(true);
    try {
      for (let i = 0; i < 45; i++) {
        await new Promise((r) => setTimeout(r, 1000));
        try {
          const d = await api<Detail>(`/api/v1/desk/conversations/${conversationId}`);
          setDetail(d);
          const assistants = d.messages.filter((m) => m.role === "assistant").length;
          if (assistants > beforeCount) {
            await loadList();
            return true;
          }
        } catch {
          /* keep polling — turn may still be running after refresh */
        }
      }
      await loadList();
      return false;
    } finally {
      setTyping(false);
    }
  }

  async function startDemo() {
    setBusy(true);
    setError("");
    setHint("Создаём тестовый диалог… ответ первой линии допишется даже если обновить страницу.");
    try {
      const demo = await api<Conversation>("/api/v1/desk/conversations/demo", { method: "POST" });
      await loadList();
      setActiveId(demo.id);
      const d = await api<Detail>(`/api/v1/desk/conversations/${demo.id}`);
      setDetail(d);
      const before = d.messages.filter((m) => m.role === "assistant").length;
      setHint("Первая линия отвечает… можно обновить страницу — ответ не пропадёт.");
      const ok = await waitForAssistant(demo.id, before);
      setHint(
        ok
          ? "Тестовый диалог готов (песочница — клиент снаружи не видит)."
          : "Ответ ещё готовится — обновите чат через несколько секунд."
      );
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  }

  async function sendOperator(e: FormEvent) {
    e.preventDefault();
    if (!activeId || !text.trim()) return;
    setBusy(true);
    try {
      await api(`/api/v1/desk/conversations/${activeId}/messages`, {
        method: "POST",
        body: JSON.stringify({ content: text }),
      });
      setText("");
      setHint("Ответ отправлен. Первая линия на паузе.");
      await loadDetail(activeId);
      await loadList();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  }

  async function simulateUser(e: FormEvent) {
    e.preventDefault();
    if (!activeId || !simText.trim()) return;
    if (detail?.human_takeover || detail?.agent_paused) {
      setHint("Чат у вас. Сначала «Вернуть на линию».");
      return;
    }
    setBusy(true);
    const before = detail?.messages.filter((m) => m.role === "assistant").length || 0;
    setHint("Клиент написал… первая линия отвечает в фоне (F5 не обрывает).");
    try {
      await api(`/api/v1/desk/conversations/${activeId}/simulate-user`, {
        method: "POST",
        body: JSON.stringify({ content: simText }),
      });
      setSimText("");
      await loadDetail(activeId);
      const ok = await waitForAssistant(activeId, before);
      setHint(ok ? "Ответ в ленте. Заявка обновится на «Воронке»." : "Ответ ещё готовится — откройте чат чуть позже.");
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  }

  async function setTakeover(human: boolean) {
    if (!activeId) return;
    await api(`/api/v1/desk/conversations/${activeId}/takeover`, {
      method: "POST",
      body: JSON.stringify({ human_takeover: human, pause_agent: human }),
    });
    setHint(human ? "Чат у вас." : "Снова на линии.");
    await loadDetail(activeId);
    await loadList();
  }

  async function claim(h: Handoff) {
    await api(`/api/v1/desk/handoffs/${h.id}/claim`, { method: "POST" });
    setTab("mine");
    setActiveId(h.conversation_id);
    setHint("Заявка у вас — отвечаете вы.");
    await loadList();
  }

  const staffName = detail?.agent_name || "Первая линия";
  const meta = detail ? channelMeta(detail.channel_kind) : null;
  const lead = detail?.lead;
  const tabs: { id: Tab; label: string; count: number }[] = [
    { id: "waiting", label: "Ждут вас", count: handoffs.length },
    {
      id: "line",
      label: "На линии",
      count: items.filter((c) => !c.human_takeover && !c.agent_paused && !waitingIds.has(c.id)).length,
    },
    {
      id: "mine",
      label: "Мои",
      count: items.filter((c) => c.human_takeover || c.agent_paused).length,
    },
    { id: "all", label: "Все", count: items.length },
  ];

  return (
    <>
      <div style={{ display: "flex", justifyContent: "space-between", gap: "1rem", flexWrap: "wrap", alignItems: "flex-start" }}>
        <div>
          <h1 className="page-title">Диалоги</h1>
          <p className="page-sub">Очередь заявок и чаты. Возьмите «Ждут вас» — и дожмите сделку.</p>
        </div>
        {admin && (
          <div className="toolbar" style={{ marginBottom: 0 }}>
            <button className="btn" disabled={busy} onClick={startDemo}>
              {busy ? "Подождите…" : "Тестовый диалог"}
            </button>
          </div>
        )}
      </div>

      {error && <p className="error">{error}</p>}
      {hint && <p className="hint">{hint}</p>}

      <div className="toolbar">
        {tabs.map((t) => (
          <button
            key={t.id}
            type="button"
            className={`btn ${tab === t.id ? "" : "secondary"}`}
            onClick={() => setTab(t.id)}
          >
            {t.label}
            {t.count ? ` (${t.count})` : ""}
          </button>
        ))}
      </div>

      {tab === "waiting" && !!handoffs.length && (
        <div className="card" style={{ marginBottom: "1rem", borderColor: "rgba(183,121,31,0.35)" }}>
          <strong>Очередь менеджеру</strong>
          <div style={{ display: "flex", flexDirection: "column", gap: "0.5rem", marginTop: "0.65rem" }}>
            {handoffs.map((h) => (
              <div
                key={h.id}
                style={{ display: "flex", justifyContent: "space-between", gap: "1rem", alignItems: "center" }}
              >
                <span style={{ color: "var(--muted)", fontSize: "0.9rem" }}>{prettySummary(h.summary)}</span>
                <button className="btn" onClick={() => claim(h)}>
                  Взять
                </button>
              </div>
            ))}
          </div>
        </div>
      )}

      <div className="inbox-layout" style={{ gridTemplateColumns: "280px 1fr minmax(220px, 260px)" }}>
        <div className="card" style={{ overflow: "auto", padding: "0.75rem" }}>
          <div style={{ marginBottom: "0.55rem", color: "var(--muted)", fontSize: "0.78rem", fontWeight: 600 }}>
            Чаты
          </div>
          {filtered.map((c) => {
            const cm = channelMeta(c.channel_kind);
            const mine = c.human_takeover || c.agent_paused;
            const waiting = waitingIds.has(c.id);
            return (
              <div
                key={c.id}
                className={`list-item ${activeId === c.id ? "active" : ""}`}
                onClick={() => setActiveId(c.id)}
              >
                <strong style={{ fontSize: "0.92rem" }}>{c.contact_name || "Клиент"}</strong>
                <div style={{ color: "var(--muted)", fontSize: "0.78rem", marginTop: 2 }}>
                  <span className={`status-dot ${waiting || mine ? "warn" : ""}`} />
                  {cm.label}
                  {" · "}
                  {waiting ? "ждут вас" : mine ? "у вас" : `на линии: ${c.agent_name || "сотрудник"}`}
                </div>
                <div style={{ fontSize: "0.82rem", marginTop: "0.3rem" }}>
                  {(c.last_message || "").slice(0, 80)}
                </div>
              </div>
            );
          })}
          {!filtered.length && (
            <p style={{ color: "var(--muted)", fontSize: "0.88rem" }}>В этой вкладке пусто.</p>
          )}
        </div>

        <div className="card">
          {!detail ? (
            <p style={{ color: "var(--muted)" }}>Выберите чат слева.</p>
          ) : (
            <>
              <div
                style={{
                  display: "flex",
                  justifyContent: "space-between",
                  gap: "1rem",
                  marginBottom: "0.75rem",
                  flexWrap: "wrap",
                }}
              >
                <div>
                  <strong>{detail.contact_name || "Клиент"}</strong>
                  <div style={{ color: "var(--muted)", fontSize: "0.82rem", marginTop: 4 }}>
                    <span className="chip muted">{meta?.label}</span>{" "}
                    {detail.human_takeover || detail.agent_paused
                      ? "сейчас отвечаете вы"
                      : `на линии: ${staffName}`}
                  </div>
                  <div style={{ color: "var(--muted)", fontSize: "0.78rem", marginTop: 6 }}>
                    {meta?.delivery}
                  </div>
                </div>
                <div style={{ display: "flex", gap: "0.5rem", flexWrap: "wrap" }}>
                  <button
                    className="btn secondary"
                    disabled={busy || detail.human_takeover}
                    onClick={() => setTakeover(true)}
                  >
                    Взять в работу
                  </button>
                  <button
                    className="btn secondary"
                    disabled={busy || (!detail.human_takeover && !detail.agent_paused)}
                    onClick={() => setTakeover(false)}
                  >
                    Вернуть на линию
                  </button>
                </div>
              </div>

              {(detail.human_takeover || detail.agent_paused) && (
                <p className="hint" style={{ marginBottom: "0.75rem" }}>
                  Первая линия на паузе в этом чате (так и после обновления страницы). Это не сбой —
                  нажмите «Вернуть на линию», чтобы сотрудник снова отвечал клиенту.
                </p>
              )}

              <div className="messages">
                {detail.messages.map((m) => (
                  <div key={m.id} className={`bubble ${m.role}`}>
                    <div style={{ fontSize: "0.68rem", opacity: 0.65, marginBottom: 4, fontWeight: 600 }}>
                      {roleLabel(m.role, staffName)}
                    </div>
                    {m.content}
                  </div>
                ))}
                {typing && (
                  <div className="bubble typing" aria-live="polite">
                    <div style={{ fontSize: "0.68rem", opacity: 0.65, marginBottom: 4, fontWeight: 600 }}>
                      {staffName} печатает…
                    </div>
                    <div className="typing-dots">
                      <span />
                      <span />
                      <span />
                    </div>
                  </div>
                )}
              </div>

              <div style={{ marginTop: "0.75rem", paddingTop: "0.85rem", borderTop: "1px solid var(--border)" }}>
                <div style={{ fontSize: "0.78rem", color: "var(--muted)", marginBottom: "0.35rem" }}>
                  Ваш ответ клиенту
                </div>
                <form onSubmit={sendOperator} style={{ display: "flex", gap: "0.5rem" }}>
                  <input
                    style={{ flex: 1 }}
                    placeholder="Написать клиенту…"
                    value={text}
                    onChange={(e) => setText(e.target.value)}
                    disabled={busy}
                  />
                  <button className="btn" type="submit" disabled={busy || !text.trim()}>
                    Отправить
                  </button>
                </form>
              </div>

              {admin && (
                <div style={{ marginTop: "0.75rem" }}>
                  <div style={{ fontSize: "0.78rem", color: "var(--muted)", marginBottom: "0.35rem" }}>
                    Обучение: написать от клиента (снаружи не видно)
                  </div>
                  <form onSubmit={simulateUser} style={{ display: "flex", gap: "0.5rem" }}>
                    <input
                      style={{ flex: 1 }}
                      value={simText}
                      onChange={(e) => setSimText(e.target.value)}
                      disabled={busy}
                    />
                    <button className="btn secondary" type="submit" disabled={busy || !simText.trim()}>
                      От клиента
                    </button>
                  </form>
                </div>
              )}

              {admin && !!logs.length && (
                <details style={{ marginTop: "1rem" }}>
                  <summary style={{ cursor: "pointer", color: "var(--muted)", fontSize: "0.82rem" }}>
                    Служебные логи
                  </summary>
                  <table className="table" style={{ marginTop: "0.5rem" }}>
                    <thead>
                      <tr>
                        <th>Время</th>
                        <th>Действия</th>
                        <th>мс</th>
                      </tr>
                    </thead>
                    <tbody>
                      {logs.slice(0, 6).map((l) => (
                        <tr key={l.id}>
                          <td>{new Date(l.created_at).toLocaleTimeString()}</td>
                          <td>{(l.tools_used || []).join(", ") || "—"}</td>
                          <td>{l.latency_ms}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </details>
              )}
            </>
          )}
        </div>

        <div className="card">
          <div style={{ fontSize: "0.78rem", color: "var(--muted)", fontWeight: 600, marginBottom: "0.65rem" }}>
            Карточка заявки
          </div>
          {!lead ? (
            <p style={{ color: "var(--muted)", fontSize: "0.88rem" }}>Полей пока нет — первая линия ещё собирает.</p>
          ) : (
            <>
              <div style={{ marginBottom: "0.65rem" }}>
                <strong>{lead.contact_name || detail?.contact_name || "Клиент"}</strong>
                <div style={{ color: "var(--muted)", fontSize: "0.82rem", marginTop: 4 }}>
                  {lead.contact_phone || detail?.contact_phone || "телефон не указан"}
                  <br />
                  {lead.contact_email || "email не указан"}
                </div>
              </div>
              <table className="table">
                <tbody>
                  {Object.entries(lead.fields || {}).map(([k, v]) => (
                    <tr key={k}>
                      <th style={{ width: "40%" }}>{FIELD_LABEL[k] || k}</th>
                      <td>{String(v)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
              {!Object.keys(lead.fields || {}).length && (
                <p style={{ color: "var(--muted)", fontSize: "0.85rem" }}>Детали появятся после квалификации.</p>
              )}
            </>
          )}
        </div>
      </div>
    </>
  );
}
