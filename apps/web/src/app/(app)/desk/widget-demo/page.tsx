"use client";

import { FormEvent, useEffect, useState } from "react";
import { API_URL, api, refreshSession } from "@/lib/desk/api";

type Msg = { id: string; role: string; content: string };

export default function WidgetDemoPage() {
  const [publicKey, setPublicKey] = useState("");
  const [token, setToken] = useState("");
  const [conversationId, setConversationId] = useState("");
  const [messages, setMessages] = useState<Msg[]>([]);
  const [text, setText] = useState("");
  const [error, setError] = useState("");

  useEffect(() => {
    refreshSession().then((s) => {
      if (!s) return;
      return api<{ public_key: string }>("/api/v1/desk/orgs/me");
    })
      .then((o) => {
        if (o) setPublicKey(o.public_key);
      })
      .catch(() => undefined);
  }, []);

  async function start() {
    setError("");
    const res = await fetch(`${API_URL}/api/v1/desk/public/widget/start`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ public_key: publicKey, name: "Гость сайта" }),
    });
    if (!res.ok) {
      setError(await res.text());
      return;
    }
    const data = await res.json();
    setToken(data.widget_token);
    setConversationId(data.conversation_id);
    setMessages([]);
  }

  async function send(e: FormEvent) {
    e.preventDefault();
    if (!conversationId || !token || !text.trim()) return;
    const res = await fetch(`${API_URL}/api/v1/desk/public/widget/${conversationId}/messages`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "X-Widget-Token": token,
      },
      body: JSON.stringify({ content: text }),
    });
    if (!res.ok) {
      setError(await res.text());
      return;
    }
    const data = (await res.json()) as Msg[];
    setMessages((prev) => [...prev, ...data]);
    setText("");
  }

  return (
    <>
      <h1 className="page-title">Демо виджета</h1>
      <p className="page-sub">Публичный чат как на сайте клиента Digital.</p>
      {error && <p className="error">{error}</p>}
      <div className="card" style={{ maxWidth: 560 }}>
        <div className="field">
          <label>Public key</label>
          <input value={publicKey} onChange={(e) => setPublicKey(e.target.value)} />
        </div>
        {!conversationId ? (
          <button className="btn" onClick={start}>
            Начать чат
          </button>
        ) : (
          <>
            <div className="messages">
              {messages.map((m) => (
                <div key={m.id} className={`bubble ${m.role}`}>
                  {m.content}
                </div>
              ))}
            </div>
            <form onSubmit={send} style={{ display: "flex", gap: "0.5rem", marginTop: "0.75rem" }}>
              <input
                style={{ flex: 1 }}
                value={text}
                onChange={(e) => setText(e.target.value)}
                placeholder="Напишите сообщение…"
              />
              <button className="btn" type="submit">
                Отправить
              </button>
            </form>
          </>
        )}
      </div>
    </>
  );
}