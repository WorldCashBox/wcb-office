"use client";

import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import {
  officeInterfaces, readOfficeInterface, readOfficePreference, saveOfficePreference,
  type InterfaceAccount, type OfficeInterface,
} from "@/lib/office-interface";

export function OfficeInterfaceSettings({ account }: { account: InterfaceAccount }) {
  const router = useRouter();
  const [current, setCurrent] = useState<OfficeInterface>("classic");
  const [motion, setMotion] = useState(true);
  const [error, setError] = useState("");

  useEffect(() => {
    setCurrent(readOfficeInterface(account));
    setMotion(readOfficePreference(account, "motion") !== false);
  }, [account]);

  function choose(next: OfficeInterface) {
    try {
      saveOfficePreference(account, "interface", next);
      setCurrent(next);
      router.push("/");
    } catch {
      setError("Браузер не сохранил выбранный интерфейс.");
    }
  }

  return (
    <section className="profile__section" aria-labelledby="office-interface-title">
      <div className="profile__panel" id="office-interface">
        <h2 id="office-interface-title">Интерфейс Office</h2>
        <p>Сейчас используется {officeInterfaces[current].label.toLowerCase()}. Выбор сохраняется в этом браузере.</p>
        <button className="btn btn-primary" type="button" onClick={() => choose(current === "classic" ? "preview" : "classic")}>
          {officeInterfaces[current === "classic" ? "preview" : "classic"].action}
        </button>
        <label>
          <input type="checkbox" checked={motion} onChange={(event) => {
            try {
              saveOfficePreference(account, "motion", event.target.checked);
              setMotion(event.target.checked);
              setError("");
            } catch {
              setError("Браузер не сохранил настройку анимации.");
            }
          }} /> Анимация на новом обзоре
        </label>
        {error && <p role="alert">{error}</p>}
      </div>
    </section>
  );
}
