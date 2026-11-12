"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useState } from "react";
import { Shell } from "@/components/Shell";
import { Select } from "@/components/Select";
import { AccessPanel } from "@/components/clients/AccessPanel";
import { FieldsEditor } from "@/components/clients/FieldsEditor";
import { api, User } from "@/lib/api";
import {
  type ClientList,
  type ClientsSettings,
  type DirectoryUser,
  type FieldDef,
  VISIBILITY_LABEL,
} from "@/lib/clients";

export default function ClientsSettingsPage() {
  const router = useRouter();
  const [user, setUser] = useState<User | null>(null);
  const [settings, setSettings] = useState<ClientsSettings | null>(null);
  const [fields, setFields] = useState<FieldDef[]>([]);
  const [people, setPeople] = useState<DirectoryUser[]>([]);
  const [error, setError] = useState("");
  const [saved, setSaved] = useState(false);
  const [clientQuery, setClientQuery] = useState("");
  const [found, setFound] = useState<ClientList["items"]>([]);
  const [picked, setPicked] = useState<{ id: string; name: string } | null>(null);

  const loadFields = useCallback(async () => {
    setFields(await api<FieldDef[]>("/api/v1/clients/fields"));
  }, []);

  useEffect(() => {
    api<User>("/api/v1/auth/me")
      .then(async (me) => {
        if (!me.modules?.includes("clients")) {
          router.replace("/");
          return;
        }
        setUser(me);
        const st = await api<ClientsSettings>("/api/v1/clients/settings");
        if (!st.can_manage) {
          router.replace("/clients");
          return;
        }
        setSettings(st);
        const [dir] = await Promise.all([api<DirectoryUser[]>("/api/v1/users/directory"), loadFields()]);
        setPeople(dir);
      })
      .catch((e) => setError(e instanceof Error ? e.message : "Не удалось загрузить"));
  }, [router, loadFields]);

  useEffect(() => {
    const q = clientQuery.trim();
    if (q.length < 2) {
      setFound([]);
      return;
    }
    const t = window.setTimeout(() => {
      api<ClientList>(`/api/v1/clients?limit=8&q=${encodeURIComponent(q)}`)
        .then((r) => setFound(r.items))
        .catch(() => setFound([]));
    }, 250);
    return () => window.clearTimeout(t);
  }, [clientQuery]);

  async function setMode(mode: string) {
    setError("");
    setSaved(false);
    try {
      const next = await api<ClientsSettings>("/api/v1/clients/settings", {
        method: "PUT",
        body: JSON.stringify({ visibility_mode: mode }),
      });
      setSettings(next);
      setSaved(true);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Не удалось сохранить");
    }
  }

  return (
    <Shell userName={user?.name} userModules={user?.modules} userRole={user?.role} title="Настройки клиентов">
      <div className="clients client-settings">
        <Link className="client-card__back" href="/clients">
          Все клиенты
        </Link>
        {error ? (
          <p className="error" role="alert">
            {error}
          </p>
        ) : null}
        {!settings && !error ? <p className="muted">Загрузка…</p> : null}

        {settings ? (
          <>
            <section className="client-card__section" aria-labelledby="cs-visibility">
              <h2 id="cs-visibility">Кто видит клиентов</h2>
              <div className="clients-radio" role="radiogroup" aria-labelledby="cs-visibility">
                {Object.entries(VISIBILITY_LABEL).map(([value, item]) => (
                  <label key={value} className="clients-radio__item">
                    <input
                      type="radio"
                      name="visibility"
                      value={value}
                      checked={settings.visibility_mode === value}
                      onChange={() => void setMode(value)}
                    />
                    <span>
                      <strong>{item.title}</strong>
                      <span className="muted clients-radio__hint">{item.hint}</span>
                    </span>
                  </label>
                ))}
              </div>
              {saved ? (
                <p className="muted" role="status">
                  Сохранено. Новое правило действует сразу для всех сотрудников.
                </p>
              ) : null}
            </section>

            <section className="client-card__section" aria-labelledby="cs-fields">
              <h2 id="cs-fields">Дополнительные поля клиента</h2>
              <p className="muted">Эти поля появятся в карточке и в форме нового клиента. Инженер увидит только те, что отмечены для него.</p>
              <FieldsEditor fields={fields} onChanged={loadFields} />
            </section>

            <section className="client-card__section" aria-labelledby="cs-access">
              <h2 id="cs-access">Доступ к клиенту</h2>
              <p className="muted">Найдите клиента, чтобы посмотреть, кто имеет к нему доступ, выдать или отозвать его.</p>
              <div className="clients-compose">
                <input
                  className="input"
                  type="search"
                  value={clientQuery}
                  onChange={(e) => {
                    setClientQuery(e.target.value);
                    setPicked(null);
                  }}
                  placeholder="Название или ИНН клиента"
                  aria-label="Найти клиента"
                />
              </div>
              {!picked && found.length > 0 ? (
                <ul className="clients-access__list">
                  {found.map((c) => (
                    <li key={c.id}>
                      <span>
                        <strong>{c.name}</strong> <span className="muted">{c.inn}</span>
                      </span>
                      <button className="btn btn-ghost" type="button" onClick={() => setPicked({ id: c.id, name: c.name })}>
                        Выбрать
                      </button>
                    </li>
                  ))}
                </ul>
              ) : null}
              {picked ? (
                <>
                  <h3 className="clients-access__title">{picked.name}</h3>
                  <AccessPanel
                    clientId={picked.id}
                    owners={people}
                    canRevoke
                    restricted={settings.visibility_mode === "own_and_granted"}
                  />
                </>
              ) : null}
            </section>
          </>
        ) : null}
      </div>
    </Shell>
  );
}
