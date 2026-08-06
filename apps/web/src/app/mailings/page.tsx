"use client";

import { FormEvent, useCallback, useEffect, useState } from "react";
import { Shell } from "@/components/Shell";
import {
  api,
  MailingCampaign,
  MailingImportResult,
  MailingList,
  MailingSendLog,
  User,
} from "@/lib/api";
import { rememberRecent } from "@/lib/recent";

const STATUS_LABEL: Record<string, string> = {
  draft: "Черновик",
  sending: "Отправка…",
  sent: "Отправлено",
  failed: "Ошибки",
  cancelled: "Отменено",
  active: "Активен",
  unsubscribed: "Отписан",
  pending: "В очереди",
  error: "Ошибка",
  skipped: "Пропуск",
};

export default function MailingsPage() {
  const [me, setMe] = useState<User | null>(null);
  const [lists, setLists] = useState<MailingList[]>([]);
  const [campaigns, setCampaigns] = useState<MailingCampaign[]>([]);
  const [selectedListId, setSelectedListId] = useState<string>("");
  const [selectedCampaignId, setSelectedCampaignId] = useState<string>("");
  const [logs, setLogs] = useState<MailingSendLog[]>([]);
  const [error, setError] = useState("");
  const [info, setInfo] = useState("");
  const [busy, setBusy] = useState(false);

  const [newListName, setNewListName] = useState("");
  const [campaignName, setCampaignName] = useState("");
  const [subject, setSubject] = useState("");
  const [bodyHtml, setBodyHtml] = useState(
    "<p>Здравствуйте, {{name}}!</p>\n<p>Предлагаем сотрудничать с WorldCashBox.</p>",
  );
  const [bodyText, setBodyText] = useState("");
  const [consent, setConsent] = useState(false);

  const canWrite = me?.role === "admin" || me?.role === "manager";

  const refresh = useCallback(async () => {
    const [u, ls, cs] = await Promise.all([
      api<User>("/api/v1/auth/me"),
      api<MailingList[]>("/api/v1/mailings/lists"),
      api<MailingCampaign[]>("/api/v1/mailings/campaigns"),
    ]);
    setMe(u);
    setLists(ls);
    setCampaigns(cs);
    setSelectedListId((prev) => prev || ls[0]?.id || "");
    setSelectedCampaignId((prev) => prev || cs[0]?.id || "");
  }, []);

  useEffect(() => {
    rememberRecent({ id: "mailings", label: "Рассылки", href: "/mailings", external: false });
    refresh().catch((e) => setError(e.message));
  }, [refresh]);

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
        /* ignore poll errors */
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
      setInfo(`Список «${row.name}» создан`);
      await refresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  }

  async function onImport(file: File | null) {
    if (!file || !selectedListId) return;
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
        `Импорт: +${result.added}, обновлено ${result.updated}, пропущено ${result.skipped}. Всего в списке: ${result.total_in_list}`,
      );
      await refresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  }

  async function createCampaign(e: FormEvent) {
    e.preventDefault();
    if (!selectedListId) {
      setError("Выберите список");
      return;
    }
    setBusy(true);
    setError("");
    try {
      const row = await api<MailingCampaign>("/api/v1/mailings/campaigns", {
        method: "POST",
        body: JSON.stringify({
          list_id: selectedListId,
          name: campaignName.trim() || subject.trim() || "Кампания",
          subject: subject.trim(),
          body_html: bodyHtml,
          body_text: bodyText,
          consent_confirmed: consent,
        }),
      });
      setSelectedCampaignId(row.id);
      setInfo(`Кампания «${row.name}» сохранена`);
      await refresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  }

  async function saveCampaignEdits() {
    if (!selectedCampaignId) return;
    setBusy(true);
    setError("");
    try {
      const row = await api<MailingCampaign>(`/api/v1/mailings/campaigns/${selectedCampaignId}`, {
        method: "PATCH",
        body: JSON.stringify({
          list_id: selectedListId || undefined,
          name: campaignName.trim() || undefined,
          subject: subject.trim(),
          body_html: bodyHtml,
          body_text: bodyText,
          consent_confirmed: consent,
        }),
      });
      setCampaigns((prev) => prev.map((c) => (c.id === row.id ? row : c)));
      setInfo("Кампания обновлена");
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
    setBodyHtml(c.body_html || "");
    setBodyText(c.body_text || "");
    setConsent(c.consent_confirmed);
  }

  async function sendTest() {
    if (!selectedCampaignId) {
      setError("Сначала создайте или выберите кампанию");
      return;
    }
    setBusy(true);
    setError("");
    try {
      await saveCampaignEdits();
      const res = await api<{ ok: boolean; to: string }>(
        `/api/v1/mailings/campaigns/${selectedCampaignId}/test`,
        { method: "POST", body: JSON.stringify({}) },
      );
      setInfo(`Тест отправлен на ${res.to}`);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  }

  async function sendCampaign() {
    if (!selectedCampaignId) return;
    if (!consent) {
      setError("Отметьте согласие на рассылку (ФЗ-38)");
      return;
    }
    const list = lists.find((l) => l.id === selectedListId);
    const n = list?.active_count ?? 0;
    if (!window.confirm(`Отправить кампанию ${n} активным адресам?`)) return;
    setBusy(true);
    setError("");
    try {
      await saveCampaignEdits();
      const row = await api<MailingCampaign>(
        `/api/v1/mailings/campaigns/${selectedCampaignId}/send`,
        { method: "POST", body: JSON.stringify({}) },
      );
      setCampaigns((prev) => prev.map((c) => (c.id === row.id ? row : c)));
      setInfo("Рассылка запущена");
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

  const selectedList = lists.find((l) => l.id === selectedListId);
  const selectedCampaign = campaigns.find((c) => c.id === selectedCampaignId);

  return (
    <Shell userName={me?.name} userModules={me?.modules} userRole={me?.role}>
      <header className="dash-head">
        <h1 className="page-title">Рассылки</h1>
        <p className="page-lead">
          Списки из CSV → кампания → тест на свою почту → отправка. SMTP сейчас (личный Mail.ru для
          проверки); Unisender и импорт СБИС/Битрикс — позже.
        </p>
      </header>

      {error ? <p className="error">{error}</p> : null}
      {info ? <p className="muted">{info}</p> : null}

      <div className="mailings-grid">
        <section className="card mailings-panel" aria-labelledby="mailings-lists">
          <h2 id="mailings-lists" className="section-title">
            Списки
          </h2>
          {canWrite ? (
            <form className="mailings-row" onSubmit={createList}>
              <input
                className="input"
                value={newListName}
                onChange={(e) => setNewListName(e.target.value)}
                placeholder="Название списка"
                disabled={busy}
              />
              <button className="btn btn-primary" type="submit" disabled={busy}>
                Создать
              </button>
            </form>
          ) : null}

          <ul className="mailings-list">
            {lists.map((l) => (
              <li key={l.id}>
                <button
                  type="button"
                  className={`mailings-list__btn${selectedListId === l.id ? " is-active" : ""}`}
                  onClick={() => setSelectedListId(l.id)}
                >
                  <span className="mailings-list__title">{l.name}</span>
                  <span className="mailings-list__meta">
                    {l.active_count} акт. · {l.unsubscribed_count} отп. · {l.recipient_count} всего
                  </span>
                </button>
              </li>
            ))}
          </ul>

          {canWrite && selectedListId ? (
            <label className="mailings-import">
              <span>CSV (email, name, tags)</span>
              <input
                type="file"
                accept=".csv,text/csv,text/plain"
                disabled={busy}
                onChange={(e) => {
                  const f = e.target.files?.[0] || null;
                  onImport(f);
                  e.target.value = "";
                }}
              />
            </label>
          ) : null}
          {selectedList ? (
            <p className="muted mailings-hint">
              Выбран: <strong>{selectedList.name}</strong> — {selectedList.active_count} активных
            </p>
          ) : (
            <p className="empty-hint">Создайте список и загрузите CSV</p>
          )}
        </section>

        <section className="card mailings-panel" aria-labelledby="mailings-campaign">
          <h2 id="mailings-campaign" className="section-title">
            Кампания
          </h2>
          <form className="mailings-form" onSubmit={createCampaign}>
            <label>
              Название
              <input
                className="input"
                value={campaignName}
                onChange={(e) => setCampaignName(e.target.value)}
                placeholder="КП сотрудничество март"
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
              HTML / текст (подстановка {"{{name}}"})
              <textarea
                className="input mailings-textarea"
                value={bodyHtml}
                onChange={(e) => setBodyHtml(e.target.value)}
                rows={10}
                disabled={!canWrite || busy}
              />
            </label>
            <label>
              Plain text (опционально)
              <textarea
                className="input mailings-textarea"
                value={bodyText}
                onChange={(e) => setBodyText(e.target.value)}
                rows={3}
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
              Есть согласие получателей на рассылку (ФЗ‑38)
            </label>
            {canWrite ? (
              <div className="mailings-actions">
                <button className="btn btn-primary" type="submit" disabled={busy}>
                  Сохранить как новую
                </button>
                {selectedCampaignId ? (
                  <>
                    <button
                      className="btn"
                      type="button"
                      disabled={busy}
                      onClick={() => saveCampaignEdits()}
                    >
                      Обновить выбранную
                    </button>
                    <button className="btn" type="button" disabled={busy} onClick={sendTest}>
                      Тест мне
                    </button>
                    <button
                      className="btn btn-primary"
                      type="button"
                      disabled={busy || selectedCampaign?.status === "sending"}
                      onClick={sendCampaign}
                    >
                      Запустить
                    </button>
                  </>
                ) : null}
              </div>
            ) : null}
          </form>
        </section>

        <section className="card mailings-panel mailings-panel--wide" aria-labelledby="mailings-history">
          <h2 id="mailings-history" className="section-title">
            История и лог
          </h2>
          <ul className="mailings-list">
            {campaigns.map((c) => (
              <li key={c.id}>
                <button
                  type="button"
                  className={`mailings-list__btn${selectedCampaignId === c.id ? " is-active" : ""}`}
                  onClick={() => loadCampaignIntoForm(c)}
                >
                  <span className="mailings-list__title">{c.name}</span>
                  <span className="mailings-list__meta">
                    {STATUS_LABEL[c.status] || c.status}
                    {c.stats?.sent != null
                      ? ` · ${c.stats.sent}/${c.stats.total ?? "?"} · ошибок ${c.stats.errors ?? 0}`
                      : ""}
                  </span>
                </button>
              </li>
            ))}
          </ul>
          {!campaigns.length ? <p className="empty-hint">Кампаний пока нет</p> : null}

          {logs.length ? (
            <div className="mailings-log-wrap">
              <table className="mailings-log">
                <thead>
                  <tr>
                    <th>Email</th>
                    <th>Статус</th>
                    <th>Ошибка</th>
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
