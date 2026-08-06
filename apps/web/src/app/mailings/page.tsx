"use client";

import { FormEvent, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Shell } from "@/components/Shell";
import {
  api,
  MailingCampaign,
  MailingImportResult,
  MailingList,
  MailingSendLog,
  MailingSenderStatus,
  User,
} from "@/lib/api";
import { rememberRecent } from "@/lib/recent";

const STATUS_LABEL: Record<string, string> = {
  draft: "Черновик",
  sending: "Отправляется…",
  sent: "Отправлено",
  failed: "С ошибками",
  cancelled: "Отменено",
  active: "Активен",
  unsubscribed: "Отписан",
  pending: "В очереди",
  error: "Ошибка",
  skipped: "Пропуск",
};

function looksLikeHtml(value: string): boolean {
  return /<\/?[a-z][\s\S]*>/i.test(value);
}

/** Plain text → simple HTML for email clients. */
function toEmailHtml(body: string): string {
  const trimmed = body.trim();
  if (!trimmed) return "";
  if (looksLikeHtml(trimmed)) return trimmed;
  const escaped = trimmed
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;");
  return escaped
    .split(/\n{2,}/)
    .map((block) => `<p>${block.replace(/\n/g, "<br/>")}</p>`)
    .join("\n");
}

function formatWhen(iso?: string | null): string {
  if (!iso) return "—";
  try {
    return new Date(iso).toLocaleString("ru-RU", {
      day: "numeric",
      month: "short",
      hour: "2-digit",
      minute: "2-digit",
    });
  } catch {
    return iso;
  }
}

export default function MailingsPage() {
  const [me, setMe] = useState<User | null>(null);
  const [sender, setSender] = useState<MailingSenderStatus | null>(null);
  const [lists, setLists] = useState<MailingList[]>([]);
  const [campaigns, setCampaigns] = useState<MailingCampaign[]>([]);
  const [selectedListId, setSelectedListId] = useState("");
  const [selectedCampaignId, setSelectedCampaignId] = useState("");
  const [logs, setLogs] = useState<MailingSendLog[]>([]);
  const [recipientsPreview, setRecipientsPreview] = useState<
    { email: string; name: string; status: string }[]
  >([]);
  const [error, setError] = useState("");
  const [info, setInfo] = useState("");
  const [busy, setBusy] = useState(false);
  const [loading, setLoading] = useState(true);
  const [dragOver, setDragOver] = useState(false);
  const [showHowto, setShowHowto] = useState(false);
  const fileRef = useRef<HTMLInputElement>(null);

  const [newListName, setNewListName] = useState("");
  const [campaignName, setCampaignName] = useState("");
  const [subject, setSubject] = useState("");
  const [body, setBody] = useState(
    "Здравствуйте, {{name}}!\n\nПредлагаем сотрудничать с WorldCashBox.\n\nС уважением,\nкоманда WorldCashBox",
  );
  const [consent, setConsent] = useState(false);

  const canWrite = me?.role === "admin" || me?.role === "manager";
  const selectedList = lists.find((l) => l.id === selectedListId);
  const selectedCampaign = campaigns.find((c) => c.id === selectedCampaignId);

  const refresh = useCallback(async () => {
    const [u, sn, ls, cs] = await Promise.all([
      api<User>("/api/v1/auth/me"),
      api<MailingSenderStatus>("/api/v1/mailings/sender"),
      api<MailingList[]>("/api/v1/mailings/lists"),
      api<MailingCampaign[]>("/api/v1/mailings/campaigns"),
    ]);
    setMe(u);
    setSender(sn);
    setLists(ls);
    setCampaigns(cs);
    setSelectedListId((prev) => prev || ls[0]?.id || "");
    setSelectedCampaignId((prev) => prev || cs[0]?.id || "");
    setLoading(false);
  }, []);

  useEffect(() => {
    rememberRecent({ id: "mailings", label: "Рассылки", href: "/mailings", external: false });
    refresh().catch((e) => {
      setError(e.message);
      setLoading(false);
    });
  }, [refresh]);

  useEffect(() => {
    if (!selectedListId) {
      setRecipientsPreview([]);
      return;
    }
    let cancelled = false;
    api<{ email: string; name: string; status: string }[]>(
      `/api/v1/mailings/lists/${selectedListId}/recipients?limit=8`,
    )
      .then((rows) => {
        if (!cancelled) setRecipientsPreview(rows);
      })
      .catch(() => {
        if (!cancelled) setRecipientsPreview([]);
      });
    return () => {
      cancelled = true;
    };
  }, [selectedListId, lists]);

  useEffect(() => {
    if (!selectedCampaignId) {
      setLogs([]);
      return;
    }
    let cancelled = false;
    async function load() {
      try {
        const rows = await api<MailingSendLog[]>(
          `/api/v1/mailings/campaigns/${selectedCampaignId}/log`,
        );
        if (!cancelled) setLogs(rows);
        const camp = campaigns.find((c) => c.id === selectedCampaignId);
        if (camp?.status === "sending") {
          const fresh = await api<MailingCampaign>(
            `/api/v1/mailings/campaigns/${selectedCampaignId}`,
          );
          if (!cancelled) {
            setCampaigns((prev) => prev.map((c) => (c.id === fresh.id ? fresh : c)));
          }
        }
      } catch {
        /* ignore */
      }
    }
    load();
    const camp = campaigns.find((c) => c.id === selectedCampaignId);
    if (camp?.status !== "sending") return;
    const t = setInterval(load, 3000);
    return () => {
      cancelled = true;
      clearInterval(t);
    };
  }, [selectedCampaignId, campaigns]);

  const bodyHtml = useMemo(() => toEmailHtml(body), [body]);

  async function createList(e: FormEvent) {
    e.preventDefault();
    if (!newListName.trim()) return;
    setBusy(true);
    setError("");
    try {
      const row = await api<MailingList>("/api/v1/mailings/lists", {
        method: "POST",
        body: JSON.stringify({ name: newListName.trim(), description: "" }),
      });
      setNewListName("");
      setSelectedListId(row.id);
      setInfo(`Список «${row.name}» создан — загрузите Excel или CSV`);
      await refresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  }

  async function onImport(file: File | null) {
    if (!file) return;
    if (!selectedListId) {
      setError("Сначала создайте или выберите список получателей");
      return;
    }
    setBusy(true);
    setError("");
    setInfo("");
    try {
      const form = new FormData();
      form.append("file", file);
      const result = await api<MailingImportResult>(
        `/api/v1/mailings/lists/${selectedListId}/import`,
        { method: "POST", body: form },
      );
      setInfo(
        `Загружено: новых ${result.added}, обновлено ${result.updated}` +
          (result.skipped ? `, пропущено ${result.skipped}` : "") +
          `. В списке сейчас ${result.total_in_list}`,
      );
      await refresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  }

  function loadCampaignIntoForm(c: MailingCampaign) {
    setSelectedCampaignId(c.id);
    setSelectedListId(c.list_id);
    setCampaignName(c.name);
    setSubject(c.subject);
    const raw = (c.body_text || "").trim() || (c.body_html || "");
    // Prefer plain if stored; strip simple <p>/<br> for editing comfort
    if (c.body_text?.trim()) {
      setBody(c.body_text);
    } else {
      setBody(
        raw
          .replace(/<\/p>\s*<p>/gi, "\n\n")
          .replace(/<br\s*\/?>/gi, "\n")
          .replace(/<\/?p>/gi, "")
          .replace(/<[^>]+>/g, "")
          .replace(/&nbsp;/g, " ")
          .replace(/&amp;/g, "&")
          .replace(/&lt;/g, "<")
          .replace(/&gt;/g, ">")
          .trim(),
      );
    }
    setConsent(c.consent_confirmed);
  }

  async function persistCampaign(asNew: boolean): Promise<string | null> {
    if (!selectedListId) {
      setError("Выберите список, кому отправлять");
      return null;
    }
    if (!subject.trim()) {
      setError("Укажите тему письма");
      return null;
    }
    if (!body.trim()) {
      setError("Напишите текст письма");
      return null;
    }
    const payload = {
      list_id: selectedListId,
      name: campaignName.trim() || subject.trim(),
      subject: subject.trim(),
      body_html: bodyHtml,
      body_text: body.trim(),
      consent_confirmed: consent,
    };
    if (!asNew && selectedCampaignId) {
      const row = await api<MailingCampaign>(`/api/v1/mailings/campaigns/${selectedCampaignId}`, {
        method: "PATCH",
        body: JSON.stringify(payload),
      });
      setCampaigns((prev) => prev.map((c) => (c.id === row.id ? row : c)));
      return row.id;
    }
    const row = await api<MailingCampaign>("/api/v1/mailings/campaigns", {
      method: "POST",
      body: JSON.stringify(payload),
    });
    setSelectedCampaignId(row.id);
    await refresh();
    return row.id;
  }

  async function onSaveCampaign(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError("");
    try {
      const id = await persistCampaign(!selectedCampaignId);
      if (id) setInfo("Письмо сохранено");
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  }

  async function sendTest() {
    setBusy(true);
    setError("");
    try {
      const id = await persistCampaign(false);
      if (!id) return;
      const res = await api<{ ok: boolean; to: string }>(
        `/api/v1/mailings/campaigns/${id}/test`,
        { method: "POST", body: JSON.stringify({}) },
      );
      setInfo(`Тест ушёл на ${res.to}. Проверьте Входящие и Спам.`);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  }

  async function sendCampaign() {
    if (!consent) {
      setError("Отметьте, что есть согласие получателей на рассылку");
      return;
    }
    const n = selectedList?.active_count ?? 0;
    if (!window.confirm(`Отправить письмо ${n} адресатам из списка «${selectedList?.name || ""}»?`)) {
      return;
    }
    setBusy(true);
    setError("");
    try {
      const id = await persistCampaign(false);
      if (!id) return;
      const row = await api<MailingCampaign>(`/api/v1/mailings/campaigns/${id}/send`, {
        method: "POST",
        body: JSON.stringify({}),
      });
      setCampaigns((prev) => prev.map((c) => (c.id === row.id ? row : c)));
      setSelectedCampaignId(row.id);
      setInfo("Рассылка запущена. Статусы появятся внизу.");
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  }

  if (me && !me.modules.includes("mailings")) {
    return (
      <Shell userName={me.name} userModules={me.modules} userRole={me.role}>
        <p className="error">Нет доступа к модулю рассылок</p>
      </Shell>
    );
  }

  return (
    <Shell userName={me?.name} userModules={me?.modules} userRole={me?.role}>
      <header className="dash-head">
        <h1 className="page-title">Рассылки</h1>
        <p className="page-lead">
          Загрузите список клиентов, напишите предложение и отправьте. Сначала — тест себе.
        </p>
      </header>

      {loading ? <p className="empty-hint">Загружаем…</p> : null}
      {error ? (
        <p className="error" role="alert">
          {error}
        </p>
      ) : null}
      {info ? (
        <p className="mailings-toast" role="status">
          {info}
        </p>
      ) : null}

      {/* Sender */}
      <section
        className={`mailings-sender${sender?.configured ? " is-ok" : " is-bad"}`}
        aria-labelledby="mailings-sender-title"
      >
        <div className="mailings-sender__main">
          <p id="mailings-sender-title" className="mailings-sender__label">
            Почта отправителя
          </p>
          {sender?.configured ? (
            <>
              <p className="mailings-sender__from">
                <strong>{sender.from_name || "WorldCashBox"}</strong>
                <span>{sender.from_email}</span>
              </p>
              <p className="mailings-sender__meta">
                Подключена · {sender.host || sender.provider}
              </p>
            </>
          ) : (
            <>
              <p className="mailings-sender__from">
                <strong>Почта не подключена</strong>
              </p>
              <p className="mailings-sender__meta">
                Без неё тестовые письма и рассылки не уйдут
              </p>
            </>
          )}
        </div>
        <button
          type="button"
          className="btn"
          onClick={() => setShowHowto((v) => !v)}
          aria-expanded={showHowto}
        >
          {showHowto ? "Скрыть" : "Как подключить"}
        </button>
        {showHowto && sender ? (
          <ol className="mailings-sender__howto">
            {sender.howto.map((line) => (
              <li key={line}>{line}</li>
            ))}
            {sender.hint ? <li className="mailings-sender__hint">{sender.hint}</li> : null}
          </ol>
        ) : null}
      </section>

      <div className="mailings-flow">
        {/* Step 1: audience */}
        <section className="mailings-step" aria-labelledby="step-audience">
          <header className="mailings-step__head">
            <span className="mailings-step__n" aria-hidden="true">
              1
            </span>
            <div>
              <h2 id="step-audience" className="mailings-step__title">
                Кому отправляем
              </h2>
              <p className="mailings-step__lead">Список из Excel или CSV: колонки email, имя, теги</p>
            </div>
          </header>

          {canWrite ? (
            <form className="mailings-row" onSubmit={createList}>
              <input
                className="input"
                value={newListName}
                onChange={(e) => setNewListName(e.target.value)}
                placeholder="Название списка, например «Партнёры март»"
                disabled={busy}
                aria-label="Название нового списка"
              />
              <button className="btn btn-primary" type="submit" disabled={busy || !newListName.trim()}>
                Создать список
              </button>
            </form>
          ) : null}

          {lists.length ? (
            <div className="mailings-chips" role="listbox" aria-label="Списки получателей">
              {lists.map((l) => (
                <button
                  key={l.id}
                  type="button"
                  role="option"
                  aria-selected={selectedListId === l.id}
                  className={`mailings-chip${selectedListId === l.id ? " is-active" : ""}`}
                  onClick={() => setSelectedListId(l.id)}
                >
                  <span className="mailings-chip__title">{l.name}</span>
                  <span className="mailings-chip__meta">
                    {l.active_count} активных
                    {l.unsubscribed_count ? ` · ${l.unsubscribed_count} отписались` : ""}
                  </span>
                </button>
              ))}
            </div>
          ) : (
            <p className="empty-hint">Пока нет списков — создайте первый</p>
          )}

          {canWrite && selectedListId ? (
            <div
              className={`mailings-drop${dragOver ? " is-over" : ""}`}
              onDragOver={(e) => {
                e.preventDefault();
                setDragOver(true);
              }}
              onDragLeave={() => setDragOver(false)}
              onDrop={(e) => {
                e.preventDefault();
                setDragOver(false);
                const f = e.dataTransfer.files?.[0] || null;
                onImport(f);
              }}
            >
              <p className="mailings-drop__title">Перетащите Excel или CSV сюда</p>
              <p className="mailings-drop__hint">
                Подходят .xlsx и .csv. Первая строка — заголовки: <code>email</code>,{" "}
                <code>name</code> (или «ФИО»), опционально <code>tags</code>
              </p>
              <button
                type="button"
                className="btn btn-primary"
                disabled={busy}
                onClick={() => fileRef.current?.click()}
              >
                Выбрать файл
              </button>
              <input
                ref={fileRef}
                type="file"
                className="visually-hidden"
                accept=".csv,.xlsx,.xlsm,text/csv,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
                disabled={busy}
                onChange={(e) => {
                  onImport(e.target.files?.[0] || null);
                  e.target.value = "";
                }}
              />
            </div>
          ) : null}

          {selectedList && recipientsPreview.length ? (
            <div className="mailings-preview">
              <p className="mailings-preview__label">
                В списке «{selectedList.name}»: {selectedList.recipient_count} адресов
              </p>
              <ul>
                {recipientsPreview.map((r) => (
                  <li key={r.email}>
                    <span>{r.name || "—"}</span>
                    <span className="mailings-preview__email">{r.email}</span>
                    <span className="mailings-preview__st">{STATUS_LABEL[r.status] || r.status}</span>
                  </li>
                ))}
              </ul>
              {selectedList.recipient_count > recipientsPreview.length ? (
                <p className="muted">…и ещё {selectedList.recipient_count - recipientsPreview.length}</p>
              ) : null}
            </div>
          ) : null}
        </section>

        {/* Step 2: letter */}
        <section className="mailings-step" aria-labelledby="step-letter">
          <header className="mailings-step__head">
            <span className="mailings-step__n" aria-hidden="true">
              2
            </span>
            <div>
              <h2 id="step-letter" className="mailings-step__title">
                Письмо
              </h2>
              <p className="mailings-step__lead">
                В тексте можно вставить {"{{name}}"} — подставится имя из списка
              </p>
            </div>
          </header>

          <form className="mailings-form" onSubmit={onSaveCampaign}>
            <label>
              Внутреннее название
              <input
                className="input"
                value={campaignName}
                onChange={(e) => setCampaignName(e.target.value)}
                placeholder="КП сотрудничество — март"
                disabled={!canWrite || busy}
              />
            </label>
            <label>
              Тема письма
              <input
                className="input"
                value={subject}
                onChange={(e) => setSubject(e.target.value)}
                placeholder="Предложение о сотрудничестве"
                required
                disabled={!canWrite || busy}
              />
            </label>
            <label>
              Текст
              <textarea
                className="input mailings-textarea"
                value={body}
                onChange={(e) => setBody(e.target.value)}
                rows={12}
                disabled={!canWrite || busy}
              />
            </label>
            <label className="mailings-consent">
              <input
                type="checkbox"
                checked={consent}
                onChange={(e) => setConsent(e.target.checked)}
                disabled={!canWrite || busy}
              />
              Подтверждаю: у получателей есть согласие на такую рассылку
            </label>

            {canWrite ? (
              <div className="mailings-actions">
                <button className="btn" type="submit" disabled={busy}>
                  {selectedCampaignId ? "Сохранить" : "Сохранить черновик"}
                </button>
                <button
                  className="btn"
                  type="button"
                  disabled={busy || !sender?.configured}
                  onClick={sendTest}
                >
                  Отправить тест себе
                </button>
                <button
                  className="btn btn-primary"
                  type="button"
                  disabled={busy || !sender?.configured || selectedCampaign?.status === "sending"}
                  onClick={sendCampaign}
                >
                  Запустить рассылку
                </button>
              </div>
            ) : null}
          </form>
        </section>

        {/* Step 3: history */}
        <section className="mailings-step" aria-labelledby="step-history">
          <header className="mailings-step__head">
            <span className="mailings-step__n" aria-hidden="true">
              3
            </span>
            <div>
              <h2 id="step-history" className="mailings-step__title">
                Отправки
              </h2>
              <p className="mailings-step__lead">История кампаний и кому ушло</p>
            </div>
          </header>

          {campaigns.length ? (
            <div className="mailings-chips" role="listbox" aria-label="Кампании">
              {campaigns.map((c) => (
                <button
                  key={c.id}
                  type="button"
                  role="option"
                  aria-selected={selectedCampaignId === c.id}
                  className={`mailings-chip${selectedCampaignId === c.id ? " is-active" : ""}`}
                  onClick={() => loadCampaignIntoForm(c)}
                >
                  <span className="mailings-chip__title">{c.name}</span>
                  <span className="mailings-chip__meta">
                    {STATUS_LABEL[c.status] || c.status}
                    {c.stats?.sent != null
                      ? ` · ${c.stats.sent} из ${c.stats.total ?? "?"} · ошибок ${c.stats.errors ?? 0}`
                      : ""}
                    {c.created_at ? ` · ${formatWhen(c.created_at)}` : ""}
                  </span>
                </button>
              ))}
            </div>
          ) : (
            <p className="empty-hint">Пока ничего не отправляли</p>
          )}

          {logs.length ? (
            <div className="mailings-log-wrap">
              <table className="mailings-log">
                <thead>
                  <tr>
                    <th>Кому</th>
                    <th>Статус</th>
                    <th>Комментарий</th>
                  </tr>
                </thead>
                <tbody>
                  {logs.map((l) => (
                    <tr key={l.id}>
                      <td>{l.email}</td>
                      <td>{STATUS_LABEL[l.status] || l.status}</td>
                      <td className="mailings-log__err">{l.error || "—"}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ) : selectedCampaignId ? (
            <p className="empty-hint">Лог пуст — отправьте тест или рассылку</p>
          ) : null}
        </section>
      </div>
    </Shell>
  );
}
