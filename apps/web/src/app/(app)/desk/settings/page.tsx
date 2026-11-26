"use client";

import { FormEvent, useEffect, useState } from "react";
import { api } from "@/lib/desk/api";

type Org = {
  id: string;
  slug: string;
  name: string;
  public_key: string;
  dialog_limit: number;
  token_limit: number;
  dialogs_used: number;
  tokens_used: number;
  settings?: {
    llm?: { base_url?: string; api_key?: string; model?: string; http_proxy?: string };
    webhooks?: { handoff_url?: string; secret?: string };
  };
};

type LlmStatus = {
  enabled: boolean;
  mode: string;
  source: string;
  base_url: string;
  model: string;
  api_key_set: boolean;
  api_key_length?: number;
  saved_key_length?: number;
  proxy_set?: boolean;
};

export default function SettingsPage() {
  const [org, setOrg] = useState<Org | null>(null);
  const [llm, setLlm] = useState<LlmStatus | null>(null);
  const [error, setError] = useState("");
  const [saved, setSaved] = useState("");
  const [creatingDemo, setCreatingDemo] = useState(false);
  const [form, setForm] = useState({
    base_url: "https://api.x.ai/v1",
    http_proxy: "",
    api_key: "",
    model: "grok-4.7",
    handoff_url: "",
    webhook_secret: "",
  });

  async function load() {
    const [o, status] = await Promise.all([
      api<Org>("/api/v1/desk/orgs/me"),
      api<LlmStatus>("/api/v1/desk/orgs/llm-status"),
    ]);
    setOrg(o);
    setLlm(status);
    setForm((current) => ({
      base_url: o.settings?.llm?.base_url || status.base_url || "https://api.x.ai/v1",
      http_proxy: current.http_proxy || o.settings?.llm?.http_proxy || "",
      api_key: current.api_key,
      model: o.settings?.llm?.model || status.model || "grok-4.7",
      handoff_url: o.settings?.webhooks?.handoff_url || "",
      webhook_secret: current.webhook_secret,
    }));
  }

  useEffect(() => {
    load().catch((e) => setError(String(e.message || e)));
  }, []);

  async function createDemoConversation() {
    setCreatingDemo(true);
    try {
      await api("/api/v1/desk/conversations/demo", { method: "POST" });
      window.location.href = "/desk/inbox";
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setCreatingDemo(false);
    }
  }

  async function saveSettings(e: FormEvent) {
    e.preventDefault();
    setError("");
    setSaved("");
    const apiKey = form.api_key.replace(/\s/g, "");
    if (apiKey && form.base_url.includes("x.ai") && apiKey.length < 80) {
      setError(`Ключ короткий: ${apiKey.length} символов. Нужен целиком, обычно 84. Копируйте кнопкой Copy.`);
      return;
    }
    try {
      await api("/api/v1/desk/orgs/settings", {
        method: "PATCH",
        body: JSON.stringify({
          llm: {
            base_url: form.base_url.trim(),
            http_proxy: form.http_proxy.trim(),
            api_key: apiKey,
            model: form.model,
          },
          webhooks: {
            handoff_url: form.handoff_url,
            secret: form.webhook_secret,
          },
        }),
      });
      setSaved(
        apiKey
          ? `Ключ записан, ${apiKey.length} символов. Поле после этого очищается специально, ключ остаётся.`
          : "Настройки сохранены. Ключ не менялся.",
      );
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    }
  }

  return (
    <>
      <h1 className="page-title">Настройки</h1>
      <p className="page-sub">Организация, подключение ответов и webhook при передаче менеджеру.</p>
      {error && <p className="error">{error}</p>}
      {saved && <p style={{ color: "var(--accent)" }}>{saved}</p>}

      {llm && (
        <div className="card" style={{ marginBottom: "1rem" }}>
          <strong>Подключение ответов</strong>
          <p style={{ color: "var(--muted)", margin: "0.4rem 0 0", fontSize: "0.88rem" }}>
            {(llm.saved_key_length ?? 0) > 0
              ? `В настройках сохранён ключ из ${llm.saved_key_length} символов. Пустое поле ниже — это нормально.`
              : llm.api_key_set
                ? `Сейчас используется ключ из ${llm.api_key_length ?? 0} символов.`
                : "Ключ не задан."}
            {(llm.api_key_length ?? 0) > 0 && (llm.api_key_length ?? 0) < 80
              ? " Он короткий, xAI его не примет."
              : ""}
            {" · "}
            модель: {llm.model}
            {" · "}
            {llm.proxy_set ? "прокси задан" : "прокси не задан"}
          </p>
        </div>
      )}

      {org && (
        <div className="card" style={{ marginBottom: "1rem" }}>
          <table className="table">
            <tbody>
              <tr>
                <th>Название</th>
                <td>{org.name}</td>
              </tr>
              <tr>
                <th>Slug</th>
                <td>{org.slug}</td>
              </tr>
              <tr>
                <th>Public key</th>
                <td>
                  <code>{org.public_key}</code>
                </td>
              </tr>
              <tr>
                <th>Диалоги</th>
                <td>
                  {org.dialogs_used} / {org.dialog_limit}
                </td>
              </tr>
              <tr>
                <th>Токены</th>
                <td>
                  {org.tokens_used} / {org.token_limit}
                </td>
              </tr>
            </tbody>
          </table>
          <button className="btn" style={{ marginTop: "1rem" }} disabled={creatingDemo} onClick={createDemoConversation}>
            {creatingDemo ? "Создаём…" : "Тестовый диалог"}
          </button>
        </div>
      )}

      <form className="card" onSubmit={saveSettings}>
        <h3 style={{ marginTop: 0, fontSize: "1rem" }}>Подключение ответов</h3>
        <p style={{ color: "var(--muted)", fontSize: "0.85rem" }}>
          URL провайдера, ключ и имя модели. Для менеджеров Desk это служебный блок — в диалогах не показывается.
        </p>
        <div className="field">
          <label>Base URL</label>
          <input value={form.base_url} onChange={(e) => setForm({ ...form, base_url: e.target.value })} />
        </div>
        <div className="field">
          <label>Прокси</label>
          <input
            value={form.http_proxy}
            onChange={(e) => setForm({ ...form, http_proxy: e.target.value })}
            placeholder="http://хост:порт"
            autoComplete="off"
            spellCheck={false}
          />
          <p style={{ color: "var(--muted)", fontSize: "0.8rem", margin: "0.35rem 0 0" }}>
            Через этот адрес уходит только запрос к модели. Пустое поле оставляет строку LLM_HTTP_PROXY на сервере. С логином: http://логин:пароль@хост:порт
          </p>
        </div>
        <div className="field">
          <label>API key</label>
          <textarea
            value={form.api_key}
            onChange={(e) => setForm({ ...form, api_key: e.target.value })}
            placeholder="Поле пустое. Вставьте ключ кнопкой Copy. Три точки сюда не подставляются."
            autoComplete="off"
            spellCheck={false}
            rows={3}
            name="desk-llm-api-key"
          />
          <p style={{ color: "var(--muted)", fontSize: "0.8rem", margin: "0.35rem 0 0" }}>
            Символов без пробелов: {form.api_key.replace(/\s/g, "").length}. Для xAI обычно 84. После сохранения поле снова станет пустым: ключ при этом уже записан.
          </p>
        </div>
        <div className="field">
          <label>Модель</label>
          <input value={form.model} onChange={(e) => setForm({ ...form, model: e.target.value })} />
        </div>

        <h3 style={{ fontSize: "1rem" }}>Webhook при передаче менеджеру</h3>
        <p style={{ color: "var(--muted)", fontSize: "0.85rem" }}>
          URL для Bitrix / Office / n8n — POST JSON, когда заявка готова.
        </p>
        <div className="field">
          <label>URL</label>
          <input value={form.handoff_url} onChange={(e) => setForm({ ...form, handoff_url: e.target.value })} />
        </div>
        <div className="field">
          <label>Secret (заголовок X-WCB-Webhook-Secret)</label>
          <input
            type="password"
            value={form.webhook_secret}
            onChange={(e) => setForm({ ...form, webhook_secret: e.target.value })}
          />
        </div>
        <button className="btn" type="submit">
          Сохранить
        </button>
      </form>
    </>
  );
}
