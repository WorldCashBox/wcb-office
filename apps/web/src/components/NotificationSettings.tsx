"use client";

import { useEffect, useState } from "react";
import { api } from "@/lib/api";
import { desktopPermission, requestDesktopPermission } from "@/lib/attention";
import type { AttentionPrefs, KindPrefs, NotificationPrefs } from "@/lib/notifications";

type ThresholdKey = "days" | "percent" | "floor";
type Threshold = { key: ThresholdKey; label: string; unit: string };
type KindMeta = { id: string; label: string; admin?: boolean; threshold?: Threshold };

const KINDS: KindMeta[] = [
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

export function NotificationSettings({ isAdmin }: { isAdmin: boolean }) {
  const [prefs, setPrefs] = useState<NotificationPrefs | null>(null);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");

  useEffect(() => {
    api<NotificationPrefs>("/api/v1/notifications/preferences")
      .then(setPrefs)
      .catch((e) => setError(e instanceof Error ? e.message : "Не удалось загрузить настройки"));
  }, []);

  async function save(patch: Record<string, unknown>) {
    setError("");
    setNotice("");
    try {
      const next = await api<NotificationPrefs>("/api/v1/notifications/preferences", {
        method: "PUT",
        body: JSON.stringify(patch),
      });
      setPrefs(next);
      window.dispatchEvent(new Event("office-notif-prefs"));
      setNotice("Сохранено");
    } catch (e) {
      setError(e instanceof Error ? e.message : "Не удалось сохранить");
    }
  }

  async function toggleAttention(id: keyof AttentionPrefs, value: boolean) {
    if (id === "desktop" && value && !(await requestDesktopPermission())) {
      setError("Браузер не разрешил системные уведомления — включите их в настройках сайта.");
      return;
    }
    void save({ attention: { [id]: value } });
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

  const kinds = KINDS.filter((k) => isAdmin || !k.admin);

  return (
    <section className="profile__section" aria-labelledby="profile-notif-title">
      <div className="profile__panel">
        <div className="profile__panel-head">
          <h2 id="profile-notif-title" className="profile__panel-title">
            Уведомления
          </h2>
          <p className="profile__panel-lead">
            Что присылать и как привлекать внимание. Настройки действуют только для вас в этой
            организации.
          </p>
        </div>

        <div className="notifset">
          <h3 className="notifset__h">Как привлекать внимание</h3>
          {ATTENTION.map((a) => (
            <label key={a.id} className="notifset__row">
              <input
                type="checkbox"
                checked={prefs.attention[a.id]}
                onChange={(e) => void toggleAttention(a.id, e.target.checked)}
              />
              {a.label}
            </label>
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
                  <input
                    type="checkbox"
                    checked={cfg.enabled}
                    onChange={(e) => void save({ kinds: { [k.id]: { enabled: e.target.checked } } })}
                  />
                  {k.label}
                </label>
                {t && cfg.enabled ? (
                  <label className="notifset__threshold">
                    {t.label}
                    <input
                      type="number"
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
          {notice ? (
            <p className="profile__ok" role="status">
              {notice}
            </p>
          ) : null}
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
