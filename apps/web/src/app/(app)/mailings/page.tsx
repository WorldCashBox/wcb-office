"use client";

import { FormEvent, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Shell } from "@/components/Shell";
import {
  api,
  MailingAccountConfig,
  MailingAccountTestResult,
  MailingCampaign,
  MailingImportResult,
  MailingList,
  MailingSendLog,
  MailingSenderStatus,
  User,
} from "@/lib/api";
import { canAccessDogfoodModule } from "@/lib/org-gates";
import { rememberRecent } from "@/lib/recent";
import { isAdminRole } from "@/lib/roles";

const MAIL_PRESETS: Record<
  string,
  {
    label: string;
    smtp_host: string;
    smtp_port: number;
    smtp_security: string;
    imap_host: string;
    imap_port: number;
    imap_security: string;
  }
> = {
  mailru: {
    label: "Mail.ru / VK Mail",
    smtp_host: "smtp.mail.ru",
    smtp_port: 465,
    smtp_security: "ssl",
    imap_host: "imap.mail.ru",
    imap_port: 993,
    imap_security: "ssl",
  },
  yandex: {
    label: "Яндекс Почта",
    smtp_host: "smtp.yandex.ru",
    smtp_port: 465,
    smtp_security: "ssl",
    imap_host: "imap.yandex.ru",
    imap_port: 993,
    imap_security: "ssl",
  },
  gmail: {
    label: "Gmail",
    smtp_host: "smtp.gmail.com",
    smtp_port: 465,
    smtp_security: "ssl",
    imap_host: "imap.gmail.com",
    imap_port: 993,
    imap_security: "ssl",
  },
  custom: {
    label: "Свои серверы",
    smtp_host: "",
    smtp_port: 465,
    smtp_security: "ssl",
    imap_host: "",
    imap_port: 993,
    imap_security: "ssl",
  },
};

type AccountForm = {
  preset: string;
  from_name: string;
  from_email: string;
  smtp_host: string;
  smtp_port: number;
  smtp_security: string;
  smtp_user: string;
  smtp_password: string;
  imap_enabled: boolean;
  imap_host: string;
  imap_port: number;
  imap_security: string;
  imap_user: string;
  imap_password: string;
  smtp_password_set: boolean;
  imap_password_set: boolean;
};

function emptyAccountForm(): AccountForm {
  const p = MAIL_PRESETS.mailru;
  return {
    preset: "mailru",
    from_name: "WorldCashBox",
    from_email: "",
    smtp_host: p.smtp_host,
    smtp_port: p.smtp_port,
    smtp_security: p.smtp_security,
    smtp_user: "",
    smtp_password: "",
    imap_enabled: true,
    imap_host: p.imap_host,
    imap_port: p.imap_port,
    imap_security: p.imap_security,
    imap_user: "",
    imap_password: "",
    smtp_password_set: false,
    imap_password_set: false,
  };
}

function configToForm(cfg: MailingAccountConfig): AccountForm {
  return {
    preset: cfg.preset || "mailru",
    from_name: cfg.from_name || "WorldCashBox",
    from_email: cfg.from_email || "",
    smtp_host: cfg.smtp_host || "",
    smtp_port: cfg.smtp_port || 465,
    smtp_security: cfg.smtp_security || "ssl",
    smtp_user: cfg.smtp_user || "",
    smtp_password: "",
    imap_enabled: cfg.imap_enabled !== false,
    imap_host: cfg.imap_host || "",
    imap_port: cfg.imap_port || 993,
    imap_security: cfg.imap_security || "ssl",
    imap_user: cfg.imap_user || "",
    imap_password: "",
    smtp_password_set: Boolean(cfg.smtp_password_set),
    imap_password_set: Boolean(cfg.imap_password_set),
  };
}

function formToPayload(form: AccountForm) {
  const payload: Record<string, unknown> = {
    preset: form.preset,
    from_name: form.from_name.trim(),
    from_email: form.from_email.trim(),
    smtp_host: form.smtp_host.trim(),
    smtp_port: Number(form.smtp_port) || 465,
    smtp_security: form.smtp_security,
    smtp_user: form.smtp_user.trim() || form.from_email.trim(),
    imap_enabled: form.imap_enabled,
    imap_host: form.imap_host.trim(),
    imap_port: Number(form.imap_port) || 993,
    imap_security: form.imap_security,
    imap_user: form.imap_user.trim() || form.smtp_user.trim() || form.from_email.trim(),
    enabled: true,
  };
  if (form.smtp_password.trim()) payload.smtp_password = form.smtp_password.trim();
  if (form.imap_password.trim()) payload.imap_password = form.imap_password.trim();
  return payload;
}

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
  const [accountOpen, setAccountOpen] = useState(false);
  const [accountLoading, setAccountLoading] = useState(false);
  const [accountBusy, setAccountBusy] = useState(false);
  const [accountMsg, setAccountMsg] = useState("");
  const [accountErr, setAccountErr] = useState("");
  const [accountForm, setAccountForm] = useState<AccountForm>(emptyAccountForm);
  const [presetLabels, setPresetLabels] = useState<Record<string, string>>(() =>
    Object.fromEntries(Object.entries(MAIL_PRESETS).map(([k, v]) => [k, v.label])),
  );
  const fileRef = useRef<HTMLInputElement>(null);

  const [newListName, setNewListName] = useState("");
  const [campaignName, setCampaignName] = useState("");
  const [subject, setSubject] = useState("");
  const [body, setBody] = useState(
    "Здравствуйте, {{name}}!\n\nПредлагаем сотрудничать с WorldCashBox.\n\nС уважением,\nкоманда WorldCashBox",
  );
  const [consent, setConsent] = useState(false);

  const canWrite = isAdminRole(me?.role) || me?.role === "manager";
  const selectedList = lists.find((l) => l.id === selectedListId);
  const selectedCampaign = campaigns.find((c) => c.id === selectedCampaignId);

  const refresh = useCallback(async () => {
    const u = await api<User>("/api/v1/auth/me");
    setMe(u);
    if (!canAccessDogfoodModule(u, "mailings")) {
      setLoading(false);
      return;
    }
    const [sn, ls, cs] = await Promise.all([
      api<MailingSenderStatus>("/api/v1/mailings/sender"),
      api<MailingList[]>("/api/v1/mailings/lists"),
      api<MailingCampaign[]>("/api/v1/mailings/campaigns"),
    ]);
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

  async function openAccountModal() {
    if (!canWrite) return;
    setAccountOpen(true);
    setAccountLoading(true);
    setAccountMsg("");
    setAccountErr("");
    try {
      const cfg = await api<MailingAccountConfig>("/api/v1/mailings/sender/config");
      setAccountForm(configToForm(cfg));
      if (cfg.presets && Object.keys(cfg.presets).length) {
        setPresetLabels(
          Object.fromEntries(Object.entries(cfg.presets).map(([k, v]) => [k, v.label || k])),
        );
      }
    } catch (err) {
      setAccountForm(emptyAccountForm());
      setAccountErr(err instanceof Error ? err.message : String(err));
    } finally {
      setAccountLoading(false);
    }
  }

  function closeAccountModal() {
    if (accountBusy) return;
    setAccountOpen(false);
    setAccountMsg("");
    setAccountErr("");
  }

  function applyPreset(preset: string) {
    const p = MAIL_PRESETS[preset] || MAIL_PRESETS.custom;
    setAccountForm((prev) => ({
      ...prev,
      preset,
      smtp_host: p.smtp_host || prev.smtp_host,
      smtp_port: p.smtp_port,
      smtp_security: p.smtp_security,
      imap_host: p.imap_host || prev.imap_host,
      imap_port: p.imap_port,
      imap_security: p.imap_security,
    }));
  }

  async function testAccount() {
    setAccountBusy(true);
    setAccountErr("");
    setAccountMsg("");
    try {
      const res = await api<MailingAccountTestResult>("/api/v1/mailings/sender/test", {
        method: "POST",
        body: JSON.stringify(formToPayload(accountForm)),
      });
      setAccountMsg(res.message || "Проверка прошла");
    } catch (err) {
      setAccountErr(err instanceof Error ? err.message : String(err));
    } finally {
      setAccountBusy(false);
    }
  }

  async function saveAccount() {
    if (!accountForm.from_email.trim()) {
      setAccountErr("Укажите адрес отправителя");
      return;
    }
    if (!accountForm.smtp_host.trim()) {
      setAccountErr("Укажите SMTP-сервер");
      return;
    }
    if (!accountForm.smtp_password.trim() && !accountForm.smtp_password_set) {
      setAccountErr("Укажите пароль SMTP (или пароль приложения)");
      return;
    }
    setAccountBusy(true);
    setAccountErr("");
    setAccountMsg("");
    try {
      const cfg = await api<MailingAccountConfig>("/api/v1/mailings/sender/config", {
        method: "PUT",
        body: JSON.stringify(formToPayload(accountForm)),
      });
      setAccountForm(configToForm(cfg));
      setAccountMsg("Почта сохранена и подключена");
      const sn = await api<MailingSenderStatus>("/api/v1/mailings/sender");
      setSender(sn);
      setInfo(`Отправитель: ${sn.from_email || cfg.from_email}`);
    } catch (err) {
      setAccountErr(err instanceof Error ? err.message : String(err));
    } finally {
      setAccountBusy(false);
    }
  }

  async function clearAccount() {
    if (!isAdminRole(me?.role)) return;
    if (!window.confirm("Отвязать почту, сохранённую в Office? Останется только серверная, если есть.")) {
      return;
    }
    setAccountBusy(true);
    setAccountErr("");
    setAccountMsg("");
    try {
      await api("/api/v1/mailings/sender/config", { method: "DELETE" });
      setAccountForm(emptyAccountForm());
      setAccountMsg("Привязка в Office снята");
      const sn = await api<MailingSenderStatus>("/api/v1/mailings/sender");
      setSender(sn);
    } catch (err) {
      setAccountErr(err instanceof Error ? err.message : String(err));
    } finally {
      setAccountBusy(false);
    }
  }

  useEffect(() => {
    if (!accountOpen) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") closeAccountModal();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [accountOpen, accountBusy]);

  if (me && !canAccessDogfoodModule(me, "mailings")) {
    return (
      <Shell userName={me.name} userModules={me.modules} userRole={me.role}>
        <div className="people-denied" role="status">
          <p className="people-denied__title">Только для WorldCash</p>
          <p className="people-denied__text">Рассылки доступны только организации WorldCash.</p>
        </div>
      </Shell>
    );
  }

  return (
    <Shell userName={me?.name} userModules={me?.modules} userRole={me?.role}>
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
                Подключена
                {sender.source_label ? ` · ${sender.source_label}` : ""}
                {sender.host ? ` · ${sender.host}` : sender.provider ? ` · ${sender.provider}` : ""}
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
        <div className="mailings-sender__actions">
          {canWrite ? (
            <button type="button" className="btn btn-primary" onClick={() => void openAccountModal()}>
              {sender?.configured ? "Сменить почту" : "Привязать почту"}
            </button>
          ) : null}
          <button
            type="button"
            className="btn btn-ghost"
            onClick={() => setShowHowto((v) => !v)}
            aria-expanded={showHowto}
          >
            {showHowto ? "Скрыть" : "Как подключить"}
          </button>
        </div>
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

      {accountOpen ? (
        <div
          className="mailings-modal-backdrop"
          role="presentation"
          onClick={(e) => {
            if (e.target === e.currentTarget) closeAccountModal();
          }}
        >
          <div
            className="mailings-modal"
            role="dialog"
            aria-modal="true"
            aria-labelledby="mailings-account-title"
          >
            <header className="mailings-modal__head">
              <div>
                <h2 id="mailings-account-title" className="mailings-modal__title">
                  Привязать почту
                </h2>
                <p className="mailings-modal__lead">
                  SMTP для отправки. IMAP — проверка входа (по желанию).
                </p>
              </div>
              <button
                type="button"
                className="btn btn-ghost"
                onClick={closeAccountModal}
                disabled={accountBusy}
                aria-label="Закрыть"
              >
                ✕
              </button>
            </header>

            {accountLoading ? (
              <p className="empty-hint">Загружаем настройки…</p>
            ) : (
              <form
                className="mailings-account-form"
                onSubmit={(e) => {
                  e.preventDefault();
                  void saveAccount();
                }}
              >
                <label>
                  Провайдер
                  <select
                    className="input"
                    value={accountForm.preset}
                    onChange={(e) => applyPreset(e.target.value)}
                    disabled={accountBusy}
                  >
                    {Object.keys(MAIL_PRESETS).map((key) => (
                      <option key={key} value={key}>
                        {presetLabels[key] || MAIL_PRESETS[key]?.label || key}
                      </option>
                    ))}
                  </select>
                </label>

                <div className="mailings-account-grid">
                  <label>
                    Имя отправителя
                    <input
                      className="input"
                      value={accountForm.from_name}
                      onChange={(e) =>
                        setAccountForm((f) => ({ ...f, from_name: e.target.value }))
                      }
                      disabled={accountBusy}
                    />
                  </label>
                  <label>
                    Email отправителя
                    <input
                      className="input"
                      type="email"
                      autoComplete="email"
                      value={accountForm.from_email}
                      onChange={(e) => {
                        const v = e.target.value;
                        setAccountForm((f) => ({
                          ...f,
                          from_email: v,
                          smtp_user: f.smtp_user || v,
                          imap_user: f.imap_user || v,
                        }));
                      }}
                      disabled={accountBusy}
                      required
                    />
                  </label>
                </div>

                <fieldset className="mailings-account-block">
                  <legend>SMTP (отправка)</legend>
                  <div className="mailings-account-grid">
                    <label>
                      Сервер
                      <input
                        className="input"
                        value={accountForm.smtp_host}
                        onChange={(e) =>
                          setAccountForm((f) => ({ ...f, smtp_host: e.target.value }))
                        }
                        disabled={accountBusy}
                        placeholder="smtp.mail.ru"
                        required
                      />
                    </label>
                    <label>
                      Порт
                      <input
                        className="input"
                        type="number"
                        min={1}
                        max={65535}
                        value={accountForm.smtp_port}
                        onChange={(e) =>
                          setAccountForm((f) => ({
                            ...f,
                            smtp_port: Number(e.target.value) || 465,
                          }))
                        }
                        disabled={accountBusy}
                      />
                    </label>
                    <label>
                      Защита
                      <select
                        className="input"
                        value={accountForm.smtp_security}
                        onChange={(e) =>
                          setAccountForm((f) => ({ ...f, smtp_security: e.target.value }))
                        }
                        disabled={accountBusy}
                      >
                        <option value="ssl">SSL</option>
                        <option value="starttls">STARTTLS</option>
                        <option value="none">Без TLS</option>
                      </select>
                    </label>
                    <label>
                      Логин
                      <input
                        className="input"
                        autoComplete="username"
                        value={accountForm.smtp_user}
                        onChange={(e) =>
                          setAccountForm((f) => ({ ...f, smtp_user: e.target.value }))
                        }
                        disabled={accountBusy}
                        placeholder="тот же email"
                      />
                    </label>
                  </div>
                  <label>
                    Пароль SMTP / пароль приложения
                    <input
                      className="input"
                      type="password"
                      autoComplete="new-password"
                      value={accountForm.smtp_password}
                      onChange={(e) =>
                        setAccountForm((f) => ({ ...f, smtp_password: e.target.value }))
                      }
                      disabled={accountBusy}
                      placeholder={
                        accountForm.smtp_password_set
                          ? "Оставьте пустым, чтобы не менять"
                          : "Обязательно"
                      }
                    />
                  </label>
                </fieldset>

                <fieldset className="mailings-account-block">
                  <legend>
                    <label className="mailings-account-check">
                      <input
                        type="checkbox"
                        checked={accountForm.imap_enabled}
                        onChange={(e) =>
                          setAccountForm((f) => ({ ...f, imap_enabled: e.target.checked }))
                        }
                        disabled={accountBusy}
                      />
                      Проверять IMAP при тесте
                    </label>
                  </legend>
                  {accountForm.imap_enabled ? (
                    <>
                      <div className="mailings-account-grid">
                        <label>
                          Сервер
                          <input
                            className="input"
                            value={accountForm.imap_host}
                            onChange={(e) =>
                              setAccountForm((f) => ({ ...f, imap_host: e.target.value }))
                            }
                            disabled={accountBusy}
                            placeholder="imap.mail.ru"
                          />
                        </label>
                        <label>
                          Порт
                          <input
                            className="input"
                            type="number"
                            min={1}
                            max={65535}
                            value={accountForm.imap_port}
                            onChange={(e) =>
                              setAccountForm((f) => ({
                                ...f,
                                imap_port: Number(e.target.value) || 993,
                              }))
                            }
                            disabled={accountBusy}
                          />
                        </label>
                        <label>
                          Защита
                          <select
                            className="input"
                            value={accountForm.imap_security}
                            onChange={(e) =>
                              setAccountForm((f) => ({ ...f, imap_security: e.target.value }))
                            }
                            disabled={accountBusy}
                          >
                            <option value="ssl">SSL</option>
                            <option value="starttls">STARTTLS</option>
                          </select>
                        </label>
                        <label>
                          Логин
                          <input
                            className="input"
                            value={accountForm.imap_user}
                            onChange={(e) =>
                              setAccountForm((f) => ({ ...f, imap_user: e.target.value }))
                            }
                            disabled={accountBusy}
                            placeholder="как SMTP"
                          />
                        </label>
                      </div>
                      <label>
                        Пароль IMAP (если другой)
                        <input
                          className="input"
                          type="password"
                          autoComplete="new-password"
                          value={accountForm.imap_password}
                          onChange={(e) =>
                            setAccountForm((f) => ({ ...f, imap_password: e.target.value }))
                          }
                          disabled={accountBusy}
                          placeholder={
                            accountForm.imap_password_set || accountForm.smtp_password
                              ? "Пусто = как SMTP"
                              : "Как SMTP, если пусто"
                          }
                        />
                      </label>
                    </>
                  ) : null}
                </fieldset>

                {accountErr ? (
                  <p className="error" role="alert">
                    {accountErr}
                  </p>
                ) : null}
                {accountMsg ? (
                  <p className="mailings-toast" role="status">
                    {accountMsg}
                  </p>
                ) : null}

                <div className="mailings-modal__actions">
                  <button
                    type="button"
                    className="btn"
                    disabled={accountBusy}
                    onClick={() => void testAccount()}
                  >
                    Проверить
                  </button>
                  <button type="submit" className="btn btn-primary" disabled={accountBusy}>
                    Сохранить
                  </button>
                  {isAdminRole(me?.role) ? (
                    <button
                      type="button"
                      className="btn btn-danger"
                      disabled={accountBusy}
                      onClick={() => void clearAccount()}
                    >
                      Отвязать
                    </button>
                  ) : null}
                </div>
              </form>
            )}
          </div>
        </div>
      ) : null}
    </Shell>
  );
}
