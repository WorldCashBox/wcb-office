"use client";

import { FormEvent, useCallback, useEffect, useState } from "react";
import { api, AuthSession, refreshSession } from "@/lib/desk/api";
import { DEPT_LABEL, isAdminRole, normalizeRole } from "@/lib/desk/roles";

type Step = {
  id: string;
  step_index: number;
  kind: string;
  title: string;
  detail: string;
  created_at: string;
};

type Task = {
  id: string;
  title: string;
  instruction: string;
  department: string;
  status: string;
  human_prompt: string;
  result_summary: string;
  plan: { id: number; detail: string; needs_human?: boolean; action?: string }[];
  current_step: number;
  machine_id: string;
  error: string;
  created_at: string;
  updated_at: string;
  steps: Step[];
};

const LOCAL_AGENT_HEALTH = "http://127.0.0.1:39217/health";
const AGENT_SETUP_URL = "/downloads/WCB-Desktop-Agent-Setup.exe";

type AgentDevice = {
  machine_id: string;
  label: string;
  last_seen_at: string;
  online: boolean;
};

type LocalAgentHealth = {
  ok?: boolean;
  machine_id?: string;
  email?: string;
};

const STATUS_LABEL: Record<string, string> = {
  queued: "В очереди на ПК",
  planning: "Планирует…",
  running: "Агент работает на ПК",
  waiting_human: "Нужно ваше действие",
  done: "Готово",
  failed: "Ошибка",
  cancelled: "Отменено",
};

export default function TasksPage() {
  const [session, setSession] = useState<AuthSession | null>(null);
  const [tasks, setTasks] = useState<Task[]>([]);
  const [activeId, setActiveId] = useState<string | null>(null);
  const [title, setTitle] = useState("");
  const [instruction, setInstruction] = useState("");
  const [department, setDepartment] = useState("sales");
  const [humanNote, setHumanNote] = useState("Готово, продолжайте");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [localAgent, setLocalAgent] = useState<LocalAgentHealth | null>(null);
  const [pairCode, setPairCode] = useState("");
  const [pairExpires, setPairExpires] = useState("");
  const [pairOpen, setPairOpen] = useState(false);
  const [devices, setDevices] = useState<AgentDevice[]>([]);

  const active = tasks.find((t) => t.id === activeId) || null;
  const role = normalizeRole(session?.role);
  const admin = isAdminRole(session?.role);

  useEffect(() => {
    refreshSession().then((s) => {
      setSession(s);
      const dept = s?.department || (normalizeRole(s?.role) === "accountant" ? "accounting" : "sales");
      setDepartment(dept);
    });
  }, []);

  const probeLocalAgent = useCallback(async () => {
    try {
      const ctrl = new AbortController();
      const t = setTimeout(() => ctrl.abort(), 800);
      const res = await fetch(LOCAL_AGENT_HEALTH, { signal: ctrl.signal });
      clearTimeout(t);
      if (!res.ok) {
        setLocalAgent(null);
        return;
      }
      const data = (await res.json()) as LocalAgentHealth;
      if (data?.ok) setLocalAgent(data);
      else setLocalAgent(null);
    } catch {
      setLocalAgent(null);
    }
  }, []);

  const loadAgentStatus = useCallback(async () => {
    try {
      const st = await api<{ devices: AgentDevice[] }>("/api/v1/desk/desktop-tasks/agent/status");
      setDevices(st.devices || []);
    } catch {
      /* ignore */
    }
  }, []);

  const load = useCallback(async () => {
    const list = await api<Task[]>("/api/v1/desk/desktop-tasks");
    setTasks(list);
    setActiveId((prev) => {
      if (prev && list.some((t) => t.id === prev)) return prev;
      return list[0]?.id || null;
    });
  }, []);

  useEffect(() => {
    if (!session) return;
    load().catch((e) => setError(String(e.message || e)));
    void probeLocalAgent();
    void loadAgentStatus();
    const t = setInterval(() => {
      load().catch(() => undefined);
      void probeLocalAgent();
      void loadAgentStatus();
    }, 2500);
    return () => clearInterval(t);
  }, [load, loadAgentStatus, probeLocalAgent, session]);

  const pcConnected = Boolean(localAgent?.ok);

  useEffect(() => {
    if (pcConnected) setPairOpen(false);
  }, [pcConnected]);

  async function startPairing() {
    setBusy(true);
    setError("");
    try {
      const row = await api<{ code: string; expires_at: string }>(
        "/api/v1/desk/desktop-tasks/agent/pairing/start",
        { method: "POST", body: "{}" },
      );
      setPairCode(row.code);
      setPairExpires(row.expires_at);
      setPairOpen(true);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  }

  async function onCreate(e: FormEvent) {
    e.preventDefault();
    if (!instruction.trim()) return;
    setBusy(true);
    setError("");
    try {
      const created = await api<Task>("/api/v1/desk/desktop-tasks", {
        method: "POST",
        body: JSON.stringify({
          title: title.trim() || instruction.trim().slice(0, 80),
          instruction: instruction.trim(),
          department,
        }),
      });
      setTitle("");
      setInstruction("");
      await load();
      setActiveId(created.id);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  }

  async function humanContinue() {
    if (!activeId) return;
    setBusy(true);
    try {
      await api(`/api/v1/desk/desktop-tasks/${activeId}/human`, {
        method: "POST",
        body: JSON.stringify({ response: humanNote }),
      });
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  }

  async function deleteTask(id: string) {
    const task = tasks.find((t) => t.id === id);
    if (!task) return;
    if (!window.confirm(`Удалить «${task.title}» из очереди?`)) return;
    setBusy(true);
    setError("");
    try {
      await api(`/api/v1/desk/desktop-tasks/${id}`, { method: "DELETE" });
      if (activeId === id) setActiveId(null);
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  }

  async function cancelTask() {
    if (!activeId) return;
    setBusy(true);
    setError("");
    try {
      await api(`/api/v1/desk/desktop-tasks/${activeId}/cancel`, { method: "POST" });
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      <h1 className="page-title">Задачи на ПК</h1>
      <p className="page-sub">
        Пишите цель своими словами — как коллеге («подать отчётность за квартал»). Агент сам найдёт путь на
        вашем ПК по скриншоту экрана и работает, пока цель не выполнена. «Отменить» останавливает задачу.
        Если экран и жесты перестали меняться, агент остановится сам. ЭЦП, пароль или SMS — остановится и
        попросит вас.
      </p>
      {error && <p className="error">{error}</p>}

      <div className="card" style={{ marginBottom: "1rem" }}>
        {pcConnected ? (
          <>
            <strong style={{ color: "var(--accent)" }}>Этот ПК подключён</strong>
            <p style={{ color: "var(--muted)", fontSize: "0.88rem", margin: "0.4rem 0 0" }}>
              Агент на этой машине активен
              {localAgent?.machine_id ? ` (${localAgent.machine_id})` : ""}. Новые задачи из очереди будут
              выполняться здесь. Держите окно агента запущенным.
            </p>
          </>
        ) : (
          <>
            <div style={{ display: "flex", flexWrap: "wrap", gap: "0.75rem", alignItems: "center" }}>
              <strong>Подключите агент на этом ПК</strong>
              <a className="btn" href={AGENT_SETUP_URL} download>
                Скачать установщик (Windows)
              </a>
              <button className="btn secondary" type="button" onClick={() => void startPairing()} disabled={busy}>
                Подключить этот ПК
              </button>
            </div>
            <p style={{ color: "var(--muted)", fontSize: "0.88rem", margin: "0.4rem 0 0" }}>
              Один раз: скачайте и установите агент → в Office нажмите «Подключить этот ПК» → скопируйте код →
              при запуске агента вставьте код в окно на этом компьютере. Пароль Office не нужен.
            </p>
            {pairOpen && pairCode && (
              <div className="hint" style={{ marginTop: "0.75rem" }}>
                <div style={{ fontSize: "1.35rem", fontWeight: 700, letterSpacing: "0.12em" }}>{pairCode}</div>
                <p style={{ margin: "0.35rem 0 0", fontSize: "0.85rem", color: "var(--muted)" }}>
                  <strong>Куда вставить:</strong> не в этот сайт — в программу агента на{" "}
                  <strong>этом же компьютере</strong>.
                </p>
                <ol
                  style={{
                    margin: "0.5rem 0 0",
                    paddingLeft: "1.2rem",
                    fontSize: "0.85rem",
                    color: "var(--muted)",
                  }}
                >
                  <li>
                    Если агент ещё не установлен —{" "}
                    <a href={AGENT_SETUP_URL} download>
                      скачайте установщик
                    </a>{" "}
                    и завершите установку.
                  </li>
                  <li>
                    Запустите <strong>WCB Desktop Agent</strong> — в диалоге вставьте код{" "}
                    <strong>{pairCode}</strong>.
                  </li>
                  <li>
                    Оставьте окно агента открытым — здесь появится «Этот ПК подключён».
                  </li>
                </ol>
                <p style={{ margin: "0.35rem 0 0", fontSize: "0.82rem", color: "var(--muted)" }}>
                  Код до {pairExpires ? new Date(pairExpires).toLocaleString("ru-RU") : "…"}. После подключения
                  блок исчезнет.
                </p>
                <button
                  className="btn secondary"
                  type="button"
                  style={{ marginTop: "0.5rem" }}
                  onClick={() => void navigator.clipboard?.writeText(pairCode)}
                >
                  Скопировать код
                </button>
              </div>
            )}
            {!!devices.length && (
              <p style={{ color: "var(--muted)", fontSize: "0.82rem", margin: "0.5rem 0 0" }}>
                Ваши ПК в аккаунте:{" "}
                {devices
                  .map((d) => `${d.label || d.machine_id}${d.online ? " · онлайн" : ""}`)
                  .join("; ")}
              </p>
            )}
          </>
        )}
      </div>

      <div className="grid-2" style={{ alignItems: "start" }}>
        <form className="card" onSubmit={onCreate}>
          <h3 style={{ marginTop: 0, fontSize: "1rem" }}>Новая задача</h3>
          <div className="field">
            <label>Сфера</label>
            <select
              value={department}
              onChange={(e) => setDepartment(e.target.value)}
              disabled={!admin}
            >
              {Object.entries(DEPT_LABEL)
                .filter(([k]) => {
                  if (admin) return true;
                  if (role === "accountant") return k === "accounting" || k === "general";
                  if (role === "sales") return k === "sales" || k === "general";
                  return true;
                })
                .map(([k, v]) => (
                  <option key={k} value={k}>
                    {v}
                  </option>
                ))}
            </select>
          </div>
          <div className="field">
            <label>Кратко</label>
            <input
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              placeholder="Отчётность за квартал"
            />
          </div>
          <div className="field">
            <label>Цель (своими словами)</label>
            <textarea
              rows={5}
              value={instruction}
              onChange={(e) => setInstruction(e.target.value)}
              placeholder="Нужно подать в налоговую отчётность за квартал. Сам найди нужный кабинет на ПК. Если понадобится ЭЦП — попроси меня."
              required
            />
          </div>
          <button className="btn" type="submit" disabled={busy || role === "operator"}>
            {busy ? "Создаём…" : "Поставить задачу"}
          </button>
        </form>

        <div className="card" style={{ maxHeight: "70vh", overflow: "auto" }}>
          <div style={{ fontSize: "0.78rem", color: "var(--muted)", fontWeight: 600, marginBottom: "0.5rem" }}>
            Очередь
          </div>
          {tasks.map((t) => (
            <div
              key={t.id}
              className={`list-item ${activeId === t.id ? "active" : ""}`}
              onClick={() => setActiveId(t.id)}
              style={{ display: "flex", alignItems: "center", gap: "0.5rem" }}
            >
              <div style={{ flex: 1, minWidth: 0 }}>
                <strong style={{ fontSize: "0.9rem" }}>{t.title}</strong>
                <div style={{ color: "var(--muted)", fontSize: "0.78rem", marginTop: 2 }}>
                  {DEPT_LABEL[t.department] || t.department} · {STATUS_LABEL[t.status] || t.status}
                </div>
              </div>
              <button
                className="btn secondary"
                type="button"
                aria-label={`Удалить «${t.title}»`}
                disabled={busy}
                onClick={(e) => {
                  e.stopPropagation();
                  void deleteTask(t.id);
                }}
              >
                Удалить
              </button>
            </div>
          ))}
          {!tasks.length && <p style={{ color: "var(--muted)" }}>Задач пока нет</p>}
        </div>
      </div>

      {active && (
        <div className="card" style={{ marginTop: "1rem" }}>
          <div style={{ display: "flex", justifyContent: "space-between", gap: "1rem", flexWrap: "wrap" }}>
            <div>
              <strong>{active.title}</strong>
              <div style={{ color: "var(--muted)", fontSize: "0.85rem", marginTop: 4 }}>
                {STATUS_LABEL[active.status] || active.status}
                {active.machine_id ? ` · ПК: ${active.machine_id}` : ""}
              </div>
            </div>
            <div style={{ display: "flex", gap: "0.5rem" }}>
              <button className="btn secondary" type="button" onClick={cancelTask} disabled={busy}>
                Отменить
              </button>
              <button className="btn secondary" type="button" onClick={() => void deleteTask(active.id)} disabled={busy}>
                Удалить
              </button>
            </div>
          </div>
          <p style={{ whiteSpace: "pre-wrap", fontSize: "0.9rem" }}>{active.instruction}</p>

          {active.status === "waiting_human" && (
            <div className="hint">
              <strong>Нужно ваше действие:</strong>
              <div style={{ margin: "0.4rem 0 0.75rem" }}>{active.human_prompt}</div>
              <div style={{ display: "flex", gap: "0.5rem", flexWrap: "wrap" }}>
                <input
                  style={{ flex: 1, minWidth: 200 }}
                  value={humanNote}
                  onChange={(e) => setHumanNote(e.target.value)}
                />
                <button className="btn" type="button" onClick={humanContinue} disabled={busy}>
                  Я сделал — продолжить
                </button>
              </div>
            </div>
          )}

          {active.result_summary && (
            <p style={{ color: "var(--accent)", fontWeight: 600 }}>{active.result_summary}</p>
          )}
          {active.error && <p className="error">{active.error}</p>}

          {!!active.plan?.length && (
            <>
              <h4 style={{ marginBottom: "0.35rem" }}>План</h4>
              <ol style={{ marginTop: 0, color: "var(--muted)", fontSize: "0.88rem" }}>
                {active.plan.map((p, i) => (
                  <li key={p.id || i} style={{ fontWeight: i === active.current_step ? 700 : 400 }}>
                    {p.detail}
                    {p.needs_human ? " — нужен человек" : ""}
                  </li>
                ))}
              </ol>
            </>
          )}

          <h4 style={{ marginBottom: "0.35rem" }}>Ход выполнения</h4>
          <div style={{ display: "flex", flexDirection: "column", gap: "0.45rem" }}>
            {[...(active.steps || [])].reverse().map((s) => (
              <div
                key={s.id}
                style={{
                  borderLeft: "3px solid var(--border)",
                  paddingLeft: "0.65rem",
                  fontSize: "0.85rem",
                }}
              >
                <strong>{s.title}</strong>
                <span style={{ color: "var(--muted)" }}> · {s.kind}</span>
                {s.detail && (
                  <div style={{ color: "var(--muted)", whiteSpace: "pre-wrap" }}>
                    {s.detail.length > 400 ? `${s.detail.slice(0, 400)}…` : s.detail}
                  </div>
                )}
              </div>
            ))}
          </div>
        </div>
      )}
    </>
  );
}
