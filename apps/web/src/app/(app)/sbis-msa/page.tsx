"use client";

import { useEffect, useState } from "react";
import { Shell } from "@/components/Shell";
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
    <Shell title="СБИС МСА Авто">
      {failed ? <p role="alert">Не удалось проверить доступ. Обновите страницу.</p> :
        allowed === null ? <p role="status">Проверяем доступ…</p> :
          !allowed ? <p>Нет доступа к аналитике МСА Авто.</p> :
            <iframe
              title="Аналитика продаж МСА Авто"
              src="/api/v1/sbis-msa/report"
              sandbox="allow-scripts allow-downloads"
              referrerPolicy="no-referrer"
              style={{ width: "100%", height: "calc(100dvh - 130px)", minHeight: 480, border: 0 }}
            />}
    </Shell>
  );
}
