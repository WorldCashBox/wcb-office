"use client";

import { useEffect, useState } from "react";
import { api } from "@/lib/api";
import { desktopPermission, requestDesktopPermission } from "@/lib/attention";
import { currentPushSubscription, enableWebPush } from "@/lib/web-push";
import type { AttentionPrefs, KindPrefs, NotificationPrefs } from "@/lib/notifications";

type ThresholdKey = "days" | "percent" | "floor";
type Threshold = { key: ThresholdKey; label: string; unit: string };
type KindMeta = { id: string; label: string; admin?: boolean; infra?: boolean; threshold?: Threshold };

const KINDS: KindMeta[] = [
  { id: "hub_connections", label: "Pulse: ошибки подключения и восстановление связи" },
  { id: "hub_service", label: "Pulse: сбои сервиса и задержки" },
  { id: "infra_alerts", label: "Сервер: проблемы и восстановление", infra: true },
  { id: "infra_digest", label: "Сервер: суточная сводка", infra: true },
  { id: "task_overdue", label: "Просроченные задачи" },
  { id: "task_events", label: "Назначения, комментарии и упоминания в задачах" },
  {
    id: "beget_balance",
    label: "Beget: баланс скоро закончится",
    admin: true,
    threshold: { key: "days", label: "Предупреждать, когда хватит меньше чем на", unit: "дн." },
  },
  {
    id: "beget_quota",
    label: "Beget: квота диска хостинга",
    admin: true,
    threshold: { key: "percent", label: "Порог заполнения", unit: "%" },
  },
  {
    id: "beget_vps_disk",
    label: "Beget: диск VPS",
    admin: true,
    threshold: { key: "percent", label: "Порог заполнения", unit: "%" },
  },
  {
    id: "regru_domains",
    label: "Reg.ru: домены скоро истекают",
    admin: true,
    threshold: { key: "days", label: "Предупреждать за", unit: "дн." },
  },
  { id: "regru_bills", label: "Reg.ru: неоплаченные счета", admin: true },
  { id: "regru_errors", label: "Reg.ru: ошибки при получении данных", admin: true },
  {
    id: "regru_balance",
    label: "Reg.ru: низкий баланс предоплаты",
    admin: true,
    threshold: { key: "floor", label: "Предупреждать, если меньше", unit: "₽" },
  },
];

const ATTENTION: { id: keyof AttentionPrefs; label: string }[] = [
  { id: "sound", label: "Звук при новом уведомлении" },
  { id: "flash_title", label: "Мигать заголовком вкладки, пока она в фоне" },
  { id: "desktop", label: "Системное уведомление браузера (когда вкладка в фоне)" },
];

export function NotificationSettings({ isAdmin, infraAccess = false }: { isAdmin: boolean; infraAccess?: boolean }) {
  const [prefs, setPrefs] = useState<NotificationPrefs | null>(null);
  const [error, setError] = useState("");
  const [saving, setSaving] = useState(false);
  const [savedMessage, setSavedMessage] = useState("");
  const [pushEnabled, setPushEnabled] = useState(false);

  useEffect(() => {
    void currentPushSubscription().then(sub => setPushEnabled(Boolean(sub))).catch(() => {});
    api<NotificationPrefs>("/api/v1/notifications/preferences")
      .then(setPrefs)
      .catch((e) => setError(e instanceof Error ? e.message : "Не удалось загрузить настройки"));
  }, []);

  async function save(patch: Record<string, unknown>) {
    setError("");
    setSaving(true);
    setSavedMessage("");
    try {
      const next = await api<NotificationPrefs>("/api/v1/notifications/preferences", {
        method: "PUT",
        body: JSON.stringify(patch),
      });
      setPrefs(next);
      setSavedMessage("Настройки сохранены");
      window.dispatchEvent(new Event("office-notif-prefs"));
    } catch (e) {
      setError("Не удалось сохранить настройки. Изменение не применено. Попробуйте ещё раз.");
    } finally { setSaving(false); }
  }

  async function toggleAttention(id: keyof AttentionPrefs, value: boolean) {
    if (id === "desktop" && value && !(await requestDesktopPermission())) {
      setError("Браузер не разрешил системные уведомления. Включите их в настройках сайта.");
      return;
    }
    void save({ attention: { [id]: value } });
  }

  async function togglePush(enabled: boolean) {
    setSaving(true);
    setError("");
    try {
      if (enabled) await enableWebPush();
      else {
        const subscription = await currentPushSubscription();
        if (subscription && !(await subscription.unsubscribe())) throw new Error("Не удалось отключить уведомления.");
      }
      setPushEnabled(enabled);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Не удалось изменить настройку уведомлений.");
    } finally {
      setSaving(false);
    }
  }

  if (!prefs) {
    return error ? (
      <p className="error" role="alert">
        {error}
      </p>
    ) : (
      <p className="empty-hint">Загрузка настроек…</p>
    );
  }

  const kinds = KINDS.filter((k) => (isAdmin || !k.admin) && (infraAccess || !k.infra));

  return (
    <section className="profile__section" aria-labelledby="profile-notif-title">
      <div className="profile__panel">
        <div className="profile__panel-head">
          <h2 id="profile-notif-title" className="profile__panel-title">
            Уведомления
          </h2>
        </div>

        <div className="notifset" aria-busy={saving}>
          {(saving || savedMessage) && <p role="status">{saving ? "Сохраняем…" : savedMessage}</p>}
          <h3 className="notifset__h">Как привлекать внимание</h3>
          <label className="notifset__row">
            Уведомления на этом устройстве, даже когда Office закрыт
            <input type="checkbox" role="switch" className="switch" disabled={saving}
              checked={pushEnabled} onChange={e => void togglePush(e.target.checked)} />
          </label>
          {ATTENTION.map((a) => (
            <div key={a.id} className="notifset__item">
              <label className="notifset__row">
                {a.label}
                <input
                  disabled={saving}
                  type="checkbox"
                  role="switch"
                  className="switch"
                  checked={prefs.attention[a.id]}
                  onChange={(e) => void toggleAttention(a.id, e.target.checked)}
                />
              </label>
            </div>
          ))}
          {prefs.attention.desktop && desktopPermission() === "denied" ? (
            <p className="notifset__warn">Системные уведомления запрещены в браузере.</p>
          ) : null}

          <h3 className="notifset__h">О чём уведомлять</h3>
          {kinds.map((k) => {
            const cfg: KindPrefs | undefined = prefs.kinds[k.id];
            if (!cfg) return null;
            const t = k.threshold;
            return (
              <div key={k.id} className="notifset__item">
                <label className="notifset__row">
                  {k.label}
                  <input
                    disabled={saving}
                  type="checkbox"
                    role="switch"
                    className="switch"
                    checked={cfg.enabled}
                    onChange={(e) => void save({ kinds: { [k.id]: { enabled: e.target.checked } } })}
                  />
                </label>
                {k.id === "hub_connections" && <p className="empty-hint">Для организаций, где у вас есть доступ к Pulse. Уведомления придут в Office и подключённые вами каналы, например Telegram.</p>}
                {k.id === "hub_service" && <p className="empty-hint">Сбои сервиса, задержки ваших публикаций и восстановление проверок. Доставка в Office и подключённые вами каналы.</p>}
                {k.id === "infra_alerts" && <p className="empty-hint">Предупреждения, критические сбои сервера и их устранение. Приходят в Office и подключённые вами каналы, например Telegram.</p>}
                {k.id === "infra_digest" && <p className="empty-hint">Раз в сутки: что сервер проверил и что изменилось. По умолчанию выключено.</p>}
                {t && cfg.enabled ? (
                  <label className="notifset__threshold">
                    {t.label}
                    <input
                      disabled={saving}
                    type="number"
                      className="input"
                      min={1}
                      defaultValue={cfg[t.key]}
                      key={`${k.id}:${cfg[t.key]}`}
                      onBlur={(e) => {
                        const n = Number(e.target.value);
                        if (Number.isInteger(n) && n !== cfg[t.key]) {
                          void save({ kinds: { [k.id]: { [t.key]: n } } });
                        }
                      }}
                    />
                    {t.unit}
                  </label>
                ) : null}
              </div>
            );
          })}
        </div>

        <div className="profile__actions">
          {error ? (
            <p className="error" role="alert">
              {error}
            </p>
          ) : null}
        </div>
      </div>
    </section>
  );
}
