"use client";

import { useEffect, useState } from "react";
import { api, User } from "@/lib/api";

export default function SbisMsaPage() {
  const [allowed, setAllowed] = useState<boolean | null>(null);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    api<User>("/api/v1/auth/me")
      .then((user) => setAllowed(user.modules.includes("sbis-msa")))
      .catch(() => setFailed(true));
  }, []);

  return (
    <main className="sbis-module-page" aria-label="Аналитика СБИС">
      {failed ? <p role="alert">Не удалось проверить доступ. Обновите страницу.</p> :
        allowed === null ? <p role="status">Проверяем доступ…</p> :
          !allowed ? <p>Нет доступа к аналитике МСА Авто.</p> :
            <iframe
              className="sbis-report-frame"
              title="Аналитика продаж МСА Авто"
              src="/api/v1/sbis-msa/report"
              sandbox="allow-scripts allow-downloads allow-top-navigation-by-user-activation"
              referrerPolicy="no-referrer"
            />}
      {allowed !== true || failed ? <a className="btn btn-ghost" href="/">В офис</a> : null}
    </main>
  );
}
