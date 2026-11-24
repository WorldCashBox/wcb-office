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

function deliveryInfo(kind: string, cfg: Record<string, string>) {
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
                      {c.config.webhook_url ||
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
