"use client";

import Link from "next/link";
import { FormEvent, useCallback, useEffect, useState } from "react";
import { useParams } from "next/navigation";
import { Shell } from "@/components/Shell";
import { PlatformDenied, PlatformTabs, isPlatformAdmin } from "@/components/platform/PlatformChrome";
import { api, User } from "@/lib/api";
import styles from "./access.module.css";

type Offering = { id: string; name: string; status: string; is_default_signup: boolean;
  items: { capability_key: string; value_json: { enabled?: boolean } }[] };
type Subscription = { offering_id: string | null; status: string };
type Entitlement = { capability_key: string; source: string; value_json: { enabled?: boolean }; valid_until: string | null };
type Effective = { capability_key: string; title: string; kind: string; source: string | null;
  enabled: boolean; reason: string; valid_until: string | null };
type Person = { id: string; name: string; role: string; workspaces: string[]; modules: string[] };
type Detail = { organization: { id: string; name: string; slug: string | null; subscription: Subscription | null };
  entitlements: Entitlement[]; effective: Effective[]; modules: string[]; people: Person[] };

const moduleNames: Record<string, string> = { board: "Задачи", sites: "Sites", content: "Pulse", clients: "Клиенты",
  deals: "Сделки", knowledge: "База знаний", chat: "Чаты с сайта", analytics: "Аналитика", mailings: "Рассылки",
  finance: "Финансы", "sbis-msa": "Аналитика СБИС" };
const statuses: Record<string, string> = { active: "Активна", grace: "Льготный период", suspended: "Приостановлена", cancelled: "Отменена" };
const sources: Record<string, string> = { offering: "Тариф", override: "Индивидуальное условие", manual: "Ранее выдано вручную", promotion: "Промо" };
const reasons: Record<string, string> = { subscription_inactive: "Подписка отключена", organization_inactive: "Организация отключена",
  organization_restricted: "Недоступен этой организации", not_in_plan: "Не включён", disabled: "Отключён", expired: "Срок доступа истёк" };
const roles: Record<string, string> = { owner: "Владелец", admin: "Администратор", integrator: "Интегратор", manager: "Сотрудник", viewer: "Просмотр" };
const moduleName = (key: string) => moduleNames[key] || key;

export default function PlatformOrgDetailPage() {
  const { id: orgId } = useParams<{ id: string }>();
  const [me, setMe] = useState<User | null>(null);
  const [detail, setDetail] = useState<Detail | null>(null);
  const [offerings, setOfferings] = useState<Offering[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [busy, setBusy] = useState(false);
  const [offeringId, setOfferingId] = useState("");
  const [subStatus, setSubStatus] = useState("active");
  const load = useCallback(async () => {
    const user = await api<User>("/api/v1/auth/me");
    setMe(user);
    if (!isPlatformAdmin(user)) return;
    const [d, offs] = await Promise.all([
      api<Detail>(`/api/v1/platform/organizations/${orgId}/entitlements`),
      api<Offering[]>("/api/v1/platform/offerings?include_archived=true"),
    ]);
    setDetail(d); setOfferings(offs);
    setOfferingId(d.organization.subscription?.offering_id || "");
    setSubStatus(d.organization.subscription?.status || "active");
  }, [orgId]);
  useEffect(() => {
    setLoading(true); setError(""); setDetail(null);
    void load().catch(e => setError(e instanceof Error ? e.message : "Не удалось загрузить организацию"))
      .finally(() => setLoading(false));
  }, [load]);
  async function mutate(action: () => Promise<unknown>, message: string) {
    setBusy(true); setError(""); setNotice("");
    try { await action(); await load(); setNotice(message); }
    catch (e) { setError(e instanceof Error ? e.message : "Не удалось сохранить. Повторите попытку."); }
    finally { setBusy(false); }
  }
  function saveSubscription(e: FormEvent) {
    e.preventDefault();
    void mutate(() => api(`/api/v1/platform/organizations/${orgId}/subscription`, {
      method: "PUT", body: JSON.stringify({ offering_id: offeringId || null, status: subStatus }),
    }), "Подписка сохранена. Доступы сотрудников пересчитаны.");
  }
  function changeModule(key: string, value: string) {
    void mutate(() => api(`/api/v1/platform/organizations/${orgId}/overrides/${key}`, value === "default"
      ? { method: "DELETE" }
      : { method: "PUT", body: JSON.stringify({ value_json: { enabled: value === "on" } }) }),
    `Условия для модуля «${moduleName(key)}» сохранены.`);
  }
  const org = detail?.organization;
  const assigned = offerings.find(o => o.id === org?.subscription?.offering_id);
  const preview = offerings.find(o => o.id === offeringId);
  const tariffModules = new Set((assigned?.items || []).filter(i => i.value_json.enabled !== false).map(i => i.capability_key));
  const inactive = org?.subscription && !["active", "grace"].includes(org.subscription.status);
  const exceptionFor = (key: string) => detail?.entitlements.find(e => e.capability_key === key && e.source === "override")
    || detail?.entitlements.find(e => e.capability_key === key && e.source === "manual");

  return <Shell title={org?.name || "Организация"}><div className="platform">
    <PlatformTabs />
    <p className="platform-back"><Link href="/platform/organizations">Все организации</Link></p>
    {error && <p className="error" role="alert">{error}</p>}
    {notice && <p role="status">{notice}</p>}
    {loading ? <p className="muted">Загрузка…</p> : !isPlatformAdmin(me) ? <PlatformDenied /> : !detail || !org ?
      <p>Не удалось открыть организацию. <button className="btn" onClick={() => void load().catch(e => setError(String(e)))}>Повторить</button></p> : <>
      <header className="platform-org-head"><h1 className="platform-org-title">{org.name}</h1>
        <p className="muted">{assigned?.name || "Без тарифа"}{org.subscription ? `, подписка: ${statuses[org.subscription.status] || org.subscription.status}` : ""}</p>
      </header>
      <section aria-labelledby="subscription-title">
        <h2 id="subscription-title" className={styles.heading}>Подписка</h2>
        <form className="people-form" onSubmit={saveSubscription}>
          <div className="people-form__grid">
            <label className="field">Тариф<select value={offeringId} disabled={busy} onChange={e => setOfferingId(e.target.value)}>
              <option value="">Без тарифа</option>
              {offerings.filter(o => o.status === "active" || o.id === org.subscription?.offering_id).map(o =>
                <option key={o.id} value={o.id} disabled={o.status !== "active"}>{o.name}{o.status !== "active" ? " (архив)" : ""}</option>)}
            </select></label>
            <label className="field">Статус подписки<select value={subStatus} disabled={busy} onChange={e => setSubStatus(e.target.value)}>
              {Object.entries(statuses).map(([key, title]) => <option key={key} value={key}>{title}</option>)}
            </select></label>
          </div>
          <p className={styles.note}>В тарифе: {preview?.items.filter(i => i.value_json.enabled !== false).map(i => moduleName(i.capability_key)).join(", ") || "нет модулей"}.</p>
          <p className={styles.note}>{["suspended", "cancelled"].includes(subStatus)
            ? "После сохранения доступ к модулям закроется у всех сотрудников. Назначения сохранятся для восстановления подписки."
            : "Индивидуальные условия сохраняются при смене тарифа. Льготный период сохраняет доступ."}</p>
          <div className="people-form__actions"><button className="btn btn-primary" disabled={busy}>
            {busy ? "Сохраняем…" : "Сохранить подписку"}</button></div>
        </form>
      </section>
      <section aria-labelledby="modules-title">
        <h2 id="modules-title" className={styles.heading}>Доступ организации</h2>
        <p className={styles.note}>Индивидуальное условие заменяет настройку тарифа и сохраняется сразу. «По тарифу» снимает ручное исключение.</p>
        {inactive && <p className={styles.notice} role="status">Подписка отключена. Индивидуальные условия и тариф сохраняются, доступ к модулям закрыт.</p>}
        <div className="platform-table-wrap"><table className={`platform-table ${styles.modulesTable}`}>
          <caption className={styles.caption}>Модули, доступные организации</caption>
          <thead><tr><th scope="col">Модуль</th><th scope="col">По тарифу</th><th scope="col">Индивидуально</th><th scope="col">Итог</th></tr></thead>
          <tbody>{detail.effective.filter(row => row.kind === "module" && row.reason !== "organization_restricted").map(row => {
            const exception = exceptionFor(row.capability_key);
            return <tr key={row.capability_key}>
              <th scope="row">{moduleName(row.capability_key)}</th>
              <td data-label="По тарифу">{tariffModules.has(row.capability_key) ? "Включён" : "Не включён"}</td>
              <td data-label="Индивидуально"><select className={styles.select} aria-label={`Условия для модуля ${moduleName(row.capability_key)}`}
                disabled={busy} value={exception ? exception.value_json.enabled === false ? "off" : "on" : "default"}
                onChange={e => changeModule(row.capability_key, e.target.value)}>
                <option value="default">По тарифу</option><option value="on">Разрешить</option><option value="off">Запретить</option>
              </select>{exception?.valid_until && <div className="platform-sub">До {new Date(exception.valid_until).toLocaleString("ru-RU")}</div>}</td>
              <td><strong>{row.enabled ? "Доступен" : "Закрыт"}</strong><div className="platform-sub">
                {row.enabled ? sources[row.source || ""] || "Выданный доступ" : reasons[row.reason] || "Не включён"}</div></td>
            </tr>;
          })}</tbody>
        </table></div>
        {org.slug !== "wcb" && <p className={styles.note}>Внутренние модули WCB этой организации не выдаются.</p>}
      </section>
      <section aria-labelledby="people-title">
        <h2 id="people-title" className={styles.heading}>Доступ сотрудников</h2>
        <p className={styles.note}>Администраторы получают все доступные организации модули. Рабочее место меняет меню и не снимает административных полномочий.</p>
        <div className="platform-table-wrap"><table className={`platform-table ${styles.peopleTable}`}>
          <thead><tr><th scope="col">Сотрудник</th><th scope="col">Полномочия</th><th scope="col">Рабочие места</th><th scope="col">Доступные модули</th></tr></thead>
          <tbody>{detail.people.map(person => <tr key={person.id}><th scope="row">{person.name}</th>
            <td data-label="Полномочия">{roles[person.role] || person.role}</td><td data-label="Рабочие места">{person.workspaces.join(", ") || "Не назначены"}</td>
            <td data-label="Доступные модули">{person.modules.map(moduleName).join(", ") || "Нет доступа к модулям"}</td></tr>)}
            {!detail.people.length && <tr><td colSpan={4}>В организации пока нет сотрудников.</td></tr>}
          </tbody>
        </table></div>
        <p className={styles.note}>Назначения меняются в разделе «Люди» внутри организации.</p>
      </section>
    </>}
  </div></Shell>;
}
