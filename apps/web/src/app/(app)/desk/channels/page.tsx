"use client";

import { FormEvent, useEffect, useState } from "react";
import { api } from "@/lib/desk/api";

type Channel = {
  id: string;
  kind: string;
  name: string;
  is_active: boolean;
  agent_id: string | null;
  config: Record<string, string>;
};

type Agent = { id: string; name: string };
type Org = { public_key: string };

type Delivery = {
  at: string; checked: number; missing: number; maxLagSeconds: number | null;
  skippedDialogs: number; skippedMessages: number;
};
type Health = {
  configured: boolean; workerAt: string | null; stalled: boolean;
  delivery: Delivery | null; lastIssue: Delivery | null;
};

function DeliveryHealth() {
  const [health, setHealth] = useState<Health | null>(null);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    let active = true;
    let timer: ReturnType<typeof setTimeout>;
    async function check() {
      try {
        const data = await api<Health>("/api/v1/desk/channels/baobab/delivery", {
          cache: "no-store", signal: AbortSignal.timeout(10000),
        });
        if (active) { setHealth(data); setFailed(false); }
      } catch {
        if (active) setFailed(true);
      }
      if (active) timer = setTimeout(check, 30000);
    }
    void check();
    return () => { active = false; clearTimeout(timer); };
  }, []);
  if (failed) return <p className="error">Не удалось проверить синхронизацию с Office</p>;
  if (!health?.configured) return null;
  const { workerAt, stalled, delivery, lastIssue } = health;
  const time = (at: string) => new Date(at).toLocaleString("ru-RU");
  return (
    <div aria-live="polite">
      <p className={stalled ? "error" : "hint"}>
        {!workerAt ? "Фоновая синхронизация пока не подтверждена" :
          (stalled ? "Больше двух минут без успешной синхронизации. Последняя " : "Последняя синхронизация ") + time(workerAt)}
      </p>
      {delivery && <p className="hint">
        Сверка личных сообщений за один проход · {time(delivery.at)} · в Office {delivery.checked - delivery.missing} из {delivery.checked}
        {delivery.maxLagSeconds != null && ` · максимальная задержка ${delivery.maxLagSeconds} с`}
      </p>}
      {lastIssue && <p className="error">
        Последнее предупреждение · {time(lastIssue.at)}
        {lastIssue.missing > 0 && ` · не найдено в Office: ${lastIssue.missing}`}
        {(lastIssue.maxLagSeconds ?? 0) >= 60 && ` · задержка до ${lastIssue.maxLagSeconds} с`}
        {lastIssue.skippedDialogs > 0 && ` · за пределами выборки диалогов: ${lastIssue.skippedDialogs}`}
        {lastIssue.skippedMessages > 0 && ` · за пределами выборки сообщений: ${lastIssue.skippedMessages}`}
      </p>}
    </div>
  );
}

function deliveryInfo(kind: string, cfg: Record<string, string>) {
  if (cfg.source === "baobab") {
    const name = kind === "max" ? "MAX" : kind === "telegram" ? "Telegram" : kind === "whatsapp" ? "WhatsApp" : kind;
    return { title: `${name} через Baobab`, detail: "Новые диалоги приходят в CRM" };
  }
  if (kind === "telegram") {
    return {
      title: cfg.bot_token && cfg.bot_token !== "***" ? "Ответы уходят в Telegram" : "Нужен bot token",
      detail: "Клиент пишет боту → ответ первой линии приходит в тот же чат",
    };
  }
  if (kind === "web") {
    return {
      title: "Ответы в чате на сайте",
      detail: "Виджет получает ответ в том же запросе",
    };
  }
  if (kind === "whatsapp") {
    const ready = !!(cfg.api_key && cfg.api_key !== "***" && cfg.channel_id);
    return {
      title: ready ? "Ответы уходят в WhatsApp" : "Нужны ключи Wazzup",
      detail: ready
        ? "Клиент пишет в WhatsApp → ответ уходит обратно туда же"
        : "Укажите api_key и channel_id Wazzup — тогда исходящие заработают",
    };
  }
  if (kind === "email") {
    return {
      title: "Email",
      detail: "Исходящие — при smtp_host / smtp_user / smtp_password",
    };
  }
  return { title: kind, detail: "" };
}

export default function ChannelsPage() {
  const [channels, setChannels] = useState<Channel[]>([]);
  const [agents, setAgents] = useState<Agent[]>([]);
  const [org, setOrg] = useState<Org | null>(null);
  const [kind, setKind] = useState("whatsapp");
  const [name, setName] = useState("");
  const [botToken, setBotToken] = useState("");
  const [wazzupKey, setWazzupKey] = useState("");
  const [wazzupChannelId, setWazzupChannelId] = useState("");
  const [wazzupSecret, setWazzupSecret] = useState("");
  const [agentId, setAgentId] = useState("");
  const [error, setError] = useState("");
  const [saved, setSaved] = useState("");
  const [origin, setOrigin] = useState("");
  const [baobabUrl, setBaobabUrl] = useState("https://baobab.worldcashbox.ru/v1");
  const [baobabKey, setBaobabKey] = useState("");
  const [baobab, setBaobab] = useState<{ configured: boolean; url: string; error: string; channels: { id: string; transport: string; label: string; status: string }[] }>({
    configured: false,
    url: "",
    error: "",
    channels: [],
  });
  const [syncing, setSyncing] = useState(false);

  async function load() {
    const [c, a, o] = await Promise.all([
      api<Channel[]>("/api/v1/desk/channels"),
      api<Agent[]>("/api/v1/desk/agents"),
      api<Org>("/api/v1/desk/orgs/me"),
    ]);
    setChannels(c);
    setAgents(a);
    setOrg(o);
    if (!agentId && a[0]) setAgentId(a[0].id);
    const remote = await api<{ configured: boolean; url: string; error: string; channels: { id: string; transport: string; label: string; status: string }[] }>("/api/v1/desk/channels/baobab");
    setBaobab(remote);
    if (remote.url) setBaobabUrl(remote.url);
  }

  async function saveBaobab(e: FormEvent) {
    e.preventDefault();
    setError("");
    setSaved("");
    await api("/api/v1/desk/channels/baobab", {
      method: "PUT",
      body: JSON.stringify({ url: baobabUrl, api_key: baobabKey }),
    });
    setBaobabKey("");
    setSaved("Baobab сохранён");
    await load();
  }

  async function syncBaobab() {
    setError("");
    setSaved("");
    setSyncing(true);
    try {
      const result = await api<{ imported: number; linked: number }>("/api/v1/desk/channels/baobab/sync", { method: "POST" });
      setSaved(`Каналы Baobab в CRM: ${result.linked}. Новых сообщений: ${result.imported}.`);
      await load();
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setSyncing(false);
    }
  }

  useEffect(() => {
    setOrigin(window.location.origin);
    load().catch((e) => setError(String(e.message || e)));
  }, []);

  async function onCreate(e: FormEvent) {
    e.preventDefault();
    setError("");
    setSaved("");
    const config: Record<string, string> = {};
    if (kind === "telegram") config.bot_token = botToken;
    if (kind === "whatsapp") {
      config.api_key = wazzupKey;
      config.channel_id = wazzupChannelId;
      if (wazzupSecret) config.webhook_secret = wazzupSecret;
    }
    await api("/api/v1/desk/channels", {
      method: "POST",
      body: JSON.stringify({
        kind,
        name: name || (kind === "whatsapp" ? "WhatsApp" : kind),
        agent_id: agentId || null,
        is_active: true,
        config,
      }),
    });
    setName("");
    setBotToken("");
    setWazzupKey("");
    setWazzupChannelId("");
    setWazzupSecret("");
    setSaved("Канал сохранён");
    await load();
  }

  const publicBase = origin;

  return (
    <>
      <h1 className="page-title">Каналы</h1>
      <p className="page-sub">
        Клиент пишет откуда удобно — первая линия отвечает в Desk, сообщение уходит обратно в тот же канал.
      </p>
      {error && <p className="error">{error}</p>}
      {saved && <p className="hint">{saved}</p>}

      <div className="card" style={{ marginBottom: "1rem" }}>
        <strong>Baobab</strong>
        <p style={{ color: "var(--muted)", fontSize: "0.9rem", margin: "0.4rem 0 0.8rem" }}>
          Telegram, MAX и WhatsApp из Baobab попадают в CRM. Новые сообщения подтягиваются сами.
        </p>
        <DeliveryHealth />
        {baobab.error && <p className="error">{baobab.error}</p>}
        {baobab.configured && !baobab.error ? (
          <>
            <ul style={{ margin: "0 0 0.8rem", paddingLeft: "1.2rem" }}>
              {baobab.channels.map((item) => (
                <li key={item.id}>
                  {item.label} · {item.transport} · {item.status === "connected" ? "подключён" : item.status}
                </li>
              ))}
              {!baobab.channels.length && <li>Каналов в Baobab нет</li>}
            </ul>
            <button className="btn" type="button" onClick={syncBaobab} disabled={syncing}>
              {syncing ? "Подключаю…" : "Забрать каналы в CRM"}
            </button>
          </>
        ) : (
          <form onSubmit={saveBaobab}>
            <div className="field">
              <label>Адрес API</label>
              <input value={baobabUrl} onChange={(e) => setBaobabUrl(e.target.value)} />
            </div>
            <div className="field">
              <label>Ключ</label>
              <input type="password" value={baobabKey} onChange={(e) => setBaobabKey(e.target.value)} required />
            </div>
            <button className="btn" type="submit">Сохранить Baobab</button>
          </form>
        )}
      </div>

      <div className="card" style={{ marginBottom: "1rem" }}>
        <strong>WhatsApp — как это работает</strong>
        <ol style={{ margin: "0.6rem 0 0", paddingLeft: "1.2rem", color: "var(--muted)", lineHeight: 1.55, fontSize: "0.9rem" }}>
          <li>Подключаете номер через Wazzup (или аналог) и получаете API key + channelId.</li>
          <li>Создаёте канал WhatsApp ниже и вставляете ключи.</li>
          <li>В кабинете Wazzup указываете webhook URL канала (см. таблицу после сохранения).</li>
          <li>Клиент пишет в WhatsApp → диалог появляется в Desk → ответ уходит ему в WhatsApp.</li>
        </ol>
      </div>

      <div className="grid-2">
        <div className="card">
          <table className="table">
            <thead>
              <tr>
                <th>Имя</th>
                <th>Доставка</th>
                <th>Webhook</th>
              </tr>
            </thead>
            <tbody>
              {channels.map((c) => {
                const d = deliveryInfo(c.kind, c.config || {});
                return (
                  <tr key={c.id}>
                    <td>
                      <strong>{c.name}</strong>
                      <div style={{ fontSize: "0.75rem", color: "var(--muted)" }}>{c.kind}</div>
                    </td>
                    <td style={{ fontSize: "0.82rem" }}>
                      <div>{d.title}</div>
                      <div style={{ color: "var(--muted)", fontSize: "0.75rem" }}>{d.detail}</div>
                    </td>
                    <td style={{ fontSize: "0.72rem", maxWidth: 220, wordBreak: "break-all" }}>
                      {c.config.source === "baobab"
                        ? "Baobab"
                        : c.config.webhook_url ||
                          (c.kind === "whatsapp"
                            ? `${publicBase}/api/v1/desk/webhooks/wazzup/${c.id}`
                            : c.kind === "telegram"
                              ? `${publicBase}/api/v1/desk/webhooks/telegram/${c.id}`
                              : "—")}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
          {!channels.length && <p style={{ color: "var(--muted)" }}>Каналов пока нет</p>}
        </div>

        <form className="card" onSubmit={onCreate}>
          <h3 style={{ marginTop: 0, fontSize: "1rem" }}>Подключить канал</h3>
          <div className="field">
            <label>Тип</label>
            <select value={kind} onChange={(e) => setKind(e.target.value)}>
              <option value="whatsapp">WhatsApp (Wazzup)</option>
              <option value="telegram">Telegram</option>
              <option value="web">Сайт (виджет)</option>
              <option value="email">Email</option>
            </select>
          </div>
          <div className="field">
            <label>Название</label>
            <input value={name} onChange={(e) => setName(e.target.value)} placeholder="WhatsApp WorldCashbox" />
          </div>
          <div className="field">
            <label>Сотрудник на линии</label>
            <select value={agentId} onChange={(e) => setAgentId(e.target.value)}>
              {agents.map((a) => (
                <option key={a.id} value={a.id}>
                  {a.name}
                </option>
              ))}
            </select>
          </div>
          {kind === "telegram" && (
            <div className="field">
              <label>Bot token</label>
              <input value={botToken} onChange={(e) => setBotToken(e.target.value)} />
            </div>
          )}
          {kind === "whatsapp" && (
            <>
              <div className="field">
                <label>Wazzup API key</label>
                <input
                  type="password"
                  value={wazzupKey}
                  onChange={(e) => setWazzupKey(e.target.value)}
                  required
                />
              </div>
              <div className="field">
                <label>Wazzup channelId</label>
                <input
                  value={wazzupChannelId}
                  onChange={(e) => setWazzupChannelId(e.target.value)}
                  required
                  placeholder="uuid канала WhatsApp в Wazzup"
                />
              </div>
              <div className="field">
                <label>Webhook secret (необязательно)</label>
                <input
                  value={wazzupSecret}
                  onChange={(e) => setWazzupSecret(e.target.value)}
                  placeholder="если зададите — Wazzup шлёт заголовок X-Wazzup-Secret"
                />
              </div>
            </>
          )}
          <button className="btn" type="submit">
            Сохранить
          </button>
        </form>
      </div>

      {org && (
        <div className="card" style={{ marginTop: "1rem" }}>
          <strong>Виджет на сайте</strong>
          <p style={{ color: "var(--muted)", fontSize: "0.88rem" }}>
            Public key: <code>{org.public_key}</code>
          </p>
          <pre
            style={{
              background: "var(--bg-elevated)",
              border: "1px solid var(--border)",
              padding: "0.75rem",
              borderRadius: 8,
              overflow: "auto",
              fontSize: "0.78rem",
            }}
          >
{`<script src="${origin}/widget.js" data-public-key="${org.public_key}" data-api="${origin}"></script>`}
          </pre>
        </div>
      )}
    </>
  );
}
