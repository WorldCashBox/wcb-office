"use client";

import { useEffect, useState } from "react";
import BotWorkspace from "@/components/chatbots/BotWorkspace";
import { api } from "@/lib/api";
import styles from "@/components/chatbots/chat.module.css";

const endpoint = "/api/v1/chatbots";
type Site = { key: string; name: string; origin?: string };
export default function Bots() {
  const [sites, setSites] = useState<Site[]>();
  const [history, setHistory] = useState(false);
  const [selected, select] = useState("");
  const [filter, filterBy] = useState("");
  const [error, fail] = useState(false);
  useEffect(() => {
    const query = new URLSearchParams(location.search);
    api<Site[]>(endpoint)
      .then((rows) => {
        const key = query.get("site");
        const site = rows.find((s) => s.key === key);
        if (key && !site) {
          fail(true);
          return;
        }
        select(site?.key || rows[0]?.key || "");
        filterBy(query.get("conversation") || "");
        setHistory(query.get("view") === "history");
        setSites(rows);
      })
      .catch(() => fail(true));
  }, []);
  const site = sites?.find((item) => item.key === selected);
  const base = endpoint + "/" + encodeURIComponent(selected);
  return (
    <div className={styles.office}>
      {error ? (
        "Сайт недоступен. Проверьте права администратора."
      ) : !sites ? (
        "Загрузка…"
      ) : !site ? (
        "Нет активных сайтов"
      ) : (
        <BotWorkspace
          key={selected}
          site={site}
          siteKey={selected}
          showHistory={history}
          selector={
            <select
              className="input"
              aria-label="Сайт"
              value={selected}
              onChange={(e) => {
                select(e.target.value);
                filterBy("");
                setHistory(false);
                window.history.replaceState(
                  null,
                  "",
                  "/chatbots?site=" + encodeURIComponent(e.target.value),
                );
              }}
            >
              {sites?.map((s) => (
                <option key={s.key} value={s.key}>
                  {s.name}
                </option>
              ))}
            </select>
          }
          conversation={filter}
          request={api}
          profilePath={base}
          historyPath={base + "/conversations"}
          policyBase={base}
          siteUrl={site.origin}
        />
      )}
    </div>
  );
}
