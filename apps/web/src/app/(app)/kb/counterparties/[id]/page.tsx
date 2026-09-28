"use client";

import { FormEvent, useCallback, useEffect, useRef, useState } from "react";
import Link from "next/link";
import { useParams, useRouter } from "next/navigation";
import { Shell } from "@/components/Shell";
import { AccessCards } from "@/components/AccessCards";
import { EgoMap } from "@/components/kb/EgoMap";
import { EntityFiles } from "@/components/kb/EntityFiles";
import { KbIconButton } from "@/components/kb/KbIconButton";
import { PassportHead } from "@/components/kb/PassportHead";
import { api, User } from "@/lib/api";
import { canAccessDogfoodModule } from "@/lib/org-gates";
import {
  Access,
  canEditKb,
  canSeeSecrets,
  CP_TYPE_OPTIONS,
  cpTypeLabel,
  CounterpartyDetail,
  GraphData,
  liveMetaParts,
  livePartialErrorHints,
  liveSummaryItems,
  roleLabel,
} from "@/lib/kb";

const LIVE_PROVIDERS: Record<string, "beget" | "regru" | "wazzup"> = {
  beget: "beget",
  "reg.ru": "regru",
  wazzup: "wazzup",
};

const LIVE_TITLES: Record<string, string> = {
  beget: "Beget",
  regru: "Reg.ru",
  wazzup: "Wazzup",
};

export default function CounterpartyDetailPage() {
  const params = useParams();
  const router = useRouter();
  const id = String(params.id || "");
  const editBtnRef = useRef<HTMLButtonElement>(null);
  const [user, setUser] = useState<User | null>(null);
  const [data, setData] = useState<CounterpartyDetail | null>(null);
  const [graph, setGraph] = useState<GraphData | null>(null);
  const [error, setError] = useState("");
  const [status, setStatus] = useState("");
  const [refreshing, setRefreshing] = useState(false);
  const [editing, setEditing] = useState(false);
  const [saving, setSaving] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [name, setName] = useState("");
  const [typeVal, setTypeVal] = useState("partner");
  const [contacts, setContacts] = useState("");
  const [summary, setSummary] = useState("");
  const [purpose, setPurpose] = useState("");
  const [notes, setNotes] = useState("");
  const [accesses, setAccesses] = useState<Access[]>([]);

  const editable = canEditKb(user?.role);
  const secretsOk = canSeeSecrets(user?.role);

  const load = useCallback(async () => {
    const u = await api<User>("/api/v1/auth/me");
    setUser(u);
    if (!canAccessDogfoodModule(u, "knowledge")) {
      setData(null);
      return;
    }
    const [detail, g] = await Promise.all([
      api<CounterpartyDetail>(`/api/v1/knowledge/counterparties/${id}`),
      api<GraphData>("/api/v1/knowledge/graph"),
    ]);
    setData(detail);
    setGraph(g);
    setAccesses(detail.accesses || []);
  }, [id]);

  useEffect(() => {
    load().catch((e) => setError(e.message));
  }, [id, load]);

  useEffect(() => {
    const base = "База — WorldCashbox Офис";
    document.title = data?.name ? `${data.name} — ${base}` : base;
  }, [data?.name]);

  const providerKey = data ? LIVE_PROVIDERS[data.name.trim().toLowerCase()] : undefined;

  function flash(msg: string) {
    setStatus(msg);
    window.setTimeout(() => setStatus(""), 2200);
  }

  function beginEdit() {
    if (!data) return;
    setName(data.name);
    setTypeVal(data.type || "partner");
    setContacts(data.contacts || "");
    setSummary(data.summary || "");
    setPurpose(data.purpose || "");
    setNotes(data.notes || "");
    setConfirmDelete(false);
    setError("");
    setEditing(true);
  }

  function cancelEdit() {
    setEditing(false);
    requestAnimationFrame(() => editBtnRef.current?.focus());
  }

  async function onSave(e: FormEvent) {
    e.preventDefault();
    setSaving(true);
    setError("");
    try {
      await api(`/api/v1/knowledge/counterparties/${id}`, {
        method: "PATCH",
        body: JSON.stringify({
          name: name.trim(),
          type: typeVal,
          contacts: contacts.trim(),
          summary: summary.trim(),
          purpose: purpose.trim(),
          notes: notes.trim(),
        }),
      });
      await load();
      setEditing(false);
      flash("Сохранено");
      requestAnimationFrame(() => editBtnRef.current?.focus());
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setSaving(false);
    }
  }

  async function onDelete() {
    setError("");
    try {
      await api(`/api/v1/knowledge/counterparties/${id}`, { method: "DELETE" });
      router.push("/kb?tab=places");
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    }
  }

  async function refreshLive() {
    if (!providerKey) return;
    setRefreshing(true);
    setError("");
    try {
      await api(`/api/v1/knowledge/integrations/${providerKey}/refresh`, { method: "POST" });
      await load();
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
      await load().catch(() => undefined);
    } finally {
      setRefreshing(false);
    }
  }

  async function revealAccess(accessId: string) {
    const data = await api<{ secret: string }>(`/api/v1/knowledge/accesses/${accessId}/secret`);
    setAccesses((prev) => prev.map((a) => (a.id === accessId ? { ...a, secret: data.secret } : a)));
  }

  function hideAccess(accessId: string) {
    setAccesses((prev) => prev.map((a) => (a.id === accessId ? { ...a, secret: null } : a)));
  }

  const livePayload =
    data?.live?.payload && typeof data.live.payload === "object"
      ? (data.live.payload as Record<string, unknown>)
      : null;

  const liveItems = (() => {
    if (!livePayload) return [] as Array<Record<string, unknown>>;
    const items = livePayload.items;
    return Array.isArray(items) ? (items as Array<Record<string, unknown>>) : [];
  })();

  const liveCloudServices = (() => {
    if (!livePayload) return [] as Array<Record<string, unknown>>;
    const services = livePayload.cloud_services;
    return Array.isArray(services) ? (services as Array<Record<string, unknown>>) : [];
  })();

  const liveSummary = liveSummaryItems(livePayload);
  const livePartialErrors = livePartialErrorHints(
    Array.isArray(livePayload?.partial_errors) ? (livePayload!.partial_errors as unknown[]) : []
  );
  const liveListTitle =
    providerKey === "regru" ? "домены" : providerKey === "beget" ? "серверы" : "каналы";
  const liveEmpty =
    !data?.live?.error &&
    liveItems.length === 0 &&
    liveCloudServices.length === 0 &&
    liveSummary.length === 0;

  const linkedResourceIds = new Set(
    (data?.links_by_role || []).flatMap((g) => g.items.map((i) => i.resource_id))
  );
  const ownedExtra = (data?.owned_resources || []).filter((r) => !linkedResourceIds.has(r.id));

  const cabinetUrl =
    providerKey === "wazzup"
      ? String(
          (data?.live?.payload as { partner_cabinet?: string } | undefined)?.partner_cabinet ||
            "https://app.wazzup24.com"
        )
      : providerKey === "beget"
        ? "https://cp.beget.com"
        : providerKey === "regru"
          ? "https://www.reg.ru/user/"
          : null;

  if (user && !canAccessDogfoodModule(user, "knowledge")) {
    return (
      <Shell userName={user.name} userModules={user.modules} userRole={user.role}>
        <div className="people-denied" role="status">
          <p className="people-denied__title">Только для WorldCash</p>
          <p className="people-denied__text">База знаний доступна только организации WorldCash.</p>
        </div>
      </Shell>
    );
  }

  return (
    <Shell userName={user?.name} userModules={user?.modules} userRole={user?.role} title={data?.name}>
      <nav className="kb-crumb" aria-label="Навигация">
        <Link href="/kb?tab=places">База</Link>
        <span aria-hidden="true">/</span>
        <span aria-current="page">{data?.name || "…"}</span>
      </nav>

      {!data && !error ? (
        <p className="empty-hint" aria-live="polite">
          Загрузка…
        </p>
      ) : null}
      {error ? (
        <p className="error" role="alert">
          {error}
        </p>
      ) : null}
      {status ? (
        <p className="kb-status" role="status" aria-live="polite">
          {status}
        </p>
      ) : null}

      {data ? (
        <>
          {!editing ? (
            <PassportHead
              entity="counterparty"
              title={data.name}
              metaLine={cpTypeLabel(data.type)}
              meta={
                <>
                  {data.contacts ? <span>{data.contacts}</span> : null}
                  {cabinetUrl ? (
                    <a href={cabinetUrl} target="_blank" rel="noreferrer">
                      Кабинет
                    </a>
                  ) : null}
                </>
              }
              actions={
                editable ? (
                  <>
                    <KbIconButton
                      ref={editBtnRef}
                      icon="edit"
                      label="Изменить"
                      onClick={beginEdit}
                    />
                    <KbIconButton
                      icon="delete"
                      label="Удалить"
                      danger
                      onClick={() => setConfirmDelete(true)}
                    />
                  </>
                ) : null
              }
              summary={data.summary}
              purpose={data.purpose}
              notes={data.notes}
              footer={
                confirmDelete ? (
                  <div className="kb-confirm" role="group" aria-label="Подтверждение удаления">
                    <p className="kb-confirm__text">Удалить контрагента «{data.name}»?</p>
                    <button className="btn btn-danger-solid" type="button" onClick={() => onDelete()}>
                      Удалить
                    </button>
                    <button
                      className="btn btn-ghost"
                      type="button"
                      onClick={() => setConfirmDelete(false)}
                    >
                      Отмена
                    </button>
                  </div>
                ) : null
              }
            />
          ) : (
            <form className="kb-edit kb-edit--inline" onSubmit={onSave}>
              <div className="kb-edit__quick">
                <label className="field">
                  Название
                  <input value={name} onChange={(e) => setName(e.target.value)} required autoFocus />
                </label>
                <label className="field">
                  Тип
                  <select value={typeVal} onChange={(e) => setTypeVal(e.target.value)}>
                    {CP_TYPE_OPTIONS.map((o) => (
                      <option key={o.value} value={o.value}>
                        {o.label}
                      </option>
                    ))}
                  </select>
                </label>
              </div>
              <div className="kb-edit__quick">
                <label className="field">
                  Что это
                  <input value={summary} onChange={(e) => setSummary(e.target.value)} />
                </label>
                <label className="field">
                  Зачем
                  <input value={purpose} onChange={(e) => setPurpose(e.target.value)} />
                </label>
              </div>
              <details className="kb-details">
                <summary>Контакты и заметки</summary>
                <div className="kb-details__body">
                  <label className="field">
                    Контакты
                    <input
                      value={contacts}
                      onChange={(e) => setContacts(e.target.value)}
                      placeholder="почта, телеграм…"
                    />
                  </label>
                  <label className="field">
                    Заметки
                    <textarea value={notes} onChange={(e) => setNotes(e.target.value)} rows={3} />
                  </label>
                </div>
              </details>
              <div className="kb-edit__actions">
                <button className="btn btn-primary" type="submit" disabled={saving} aria-busy={saving}>
                  {saving ? "Сохраняю…" : "Сохранить"}
                </button>
                <button className="btn btn-ghost" type="button" disabled={saving} onClick={cancelEdit}>
                  Отмена
                </button>
              </div>
            </form>
          )}

          {data.projects.length > 0 ? (
            <section className="kb-block">
              <h2 className="section-title">Проекты</h2>
              <ul className="kb-plain-list">
                {data.projects.map((p) => (
                  <li key={p.id}>
                    <Link href={`/kb/projects/${p.id}`}>{p.name}</Link>
                  </li>
                ))}
              </ul>
            </section>
          ) : null}

          <section className="kb-block">
            <h2 className="section-title">Ресурсы</h2>
            {data.links_by_role.length === 0 && ownedExtra.length === 0 ? (
              <p className="empty-hint">Пока пусто.</p>
            ) : null}
            {data.links_by_role.map((group) => (
              <div key={group.role} className="kb-group">
                <h3 className="kb-group__title">{roleLabel(group.role, true)}</h3>
                <ul className="kb-plain-list">
                  {group.items.map((item) => (
                    <li key={item.id}>
                      <Link href={`/kb/resources/${item.resource_id}`}>{item.resource_name}</Link>
                      {item.project_name ? (
                        <span className="kb-plain-list__meta">{item.project_name}</span>
                      ) : null}
                    </li>
                  ))}
                </ul>
              </div>
            ))}
            {ownedExtra.length > 0 ? (
              <div className="kb-group">
                <h3 className="kb-group__title">свои ресурсы</h3>
                <ul className="kb-plain-list">
                  {ownedExtra.map((r) => (
                    <li key={r.id}>
                      <Link href={`/kb/resources/${r.id}`}>{r.name}</Link>
                    </li>
                  ))}
                </ul>
              </div>
            ) : null}
          </section>

          <EntityFiles
            entityType="counterparty"
            entityId={id}
            editable={editable}
            onError={setError}
            onStatus={flash}
          />

          {secretsOk && accesses.length > 0 ? (
            <section className="kb-block">
              <h2 className="section-title">Доступы</h2>
              <AccessCards
                accesses={accesses}
                showResource
                onReveal={revealAccess}
                onHide={hideAccess}
                onError={(msg) => setError(msg)}
              />
            </section>
          ) : null}

          {secretsOk && providerKey ? (
            <section className="kb-block kb-live">
              {/* TODO(notifications): surface balance/expiry alerts here when Office notifications exist */}
              <div className="kb-live__head">
                <h2 className="section-title kb-live__title">{LIVE_TITLES[providerKey]}</h2>
                <button
                  className="btn"
                  type="button"
                  disabled={refreshing}
                  aria-busy={refreshing}
                  aria-label={refreshing ? "Обновляю данные" : "Обновить данные"}
                  onClick={() => refreshLive()}
                >
                  {refreshing ? "Обновляю…" : "Обновить"}
                </button>
              </div>
              <p className="kb-detail-meta">
                данные из кабинета
                {data.live?.fetched_at
                  ? `, ${new Date(data.live.fetched_at).toLocaleString("ru-RU")}`
                  : ""}
              </p>
              {liveSummary.length > 0 ? (
                <p className="kb-live__summary" aria-live="polite">
                  {liveSummary.map((part, idx) => (
                    <span key={part.label + part.value}>
                      {idx > 0 ? (
                        <span className="kb-live__sep" aria-hidden="true">
                          ,{" "}
                        </span>
                      ) : null}
                      <span className={part.warn ? "kb-live__warn" : undefined}>
                        {part.label} <strong className="kb-live__num">{part.value}</strong>
                      </span>
                    </span>
                  ))}
                </p>
              ) : null}
              {data.live?.error ? <p className="error">{data.live.error}</p> : null}
              {livePartialErrors.length > 0 ? (
                <p className="muted kb-live__partial" role="status">
                  Частично: {livePartialErrors.join("; ")}
                </p>
              ) : null}

              {liveEmpty ? (
                <p className="empty-hint">Пока нет данных. Нажмите «Обновить».</p>
              ) : null}

              {liveItems.length > 0 ? (
                <div className="kb-group">
                  <h3 className="kb-group__title">{liveListTitle}</h3>
                  <ul className="kb-plain-list">
                    {liveItems.map((item, idx) => {
                      const label = String(
                        item.domain || item.name || item.label || item.plainId || item.ip || `#${idx + 1}`
                      );
                      const meta = liveMetaParts(item).join(", ");
                      const warn = item.expiring_soon === true;
                      return (
                        <li key={label + String(item.channelId || item.id || idx)}>
                          <span>{label}</span>
                          {meta ? (
                            <span
                              className={
                                warn ? "kb-plain-list__meta kb-plain-list__meta--warn" : "kb-plain-list__meta"
                              }
                            >
                              {meta}
                            </span>
                          ) : null}
                        </li>
                      );
                    })}
                  </ul>
                </div>
              ) : null}

              {liveCloudServices.length > 0 ? (
                <div className="kb-group">
                  <h3 className="kb-group__title">облачные сервисы</h3>
                  <ul className="kb-plain-list">
                    {liveCloudServices.map((item, idx) => {
                      const label = String(item.name || item.id || `#${idx + 1}`);
                      const meta = liveMetaParts(item).join(", ");
                      return (
                        <li key={String(item.id || label)}>
                          <span>{label}</span>
                          {meta ? <span className="kb-plain-list__meta">{meta}</span> : null}
                        </li>
                      );
                    })}
                  </ul>
                </div>
              ) : null}

              {data.unmatched.length > 0 ? (
                <div className="kb-group">
                  <h3 className="kb-group__title">нет в базе</h3>
                  <ul className="kb-plain-list">
                    {data.unmatched.map((item, idx) => (
                      <li key={String(item.label || item.channelId || idx)}>
                        {String(item.label || item.domain || item.name || "—")}
                      </li>
                    ))}
                  </ul>
                </div>
              ) : null}
            </section>
          ) : null}

          {graph ? (
            <section className="kb-block">
              <h2 className="section-title">Связи рядом</h2>
              <EgoMap graph={graph} centerId={`counterparty:${id}`} />
            </section>
          ) : null}
        </>
      ) : null}
    </Shell>
  );
}
