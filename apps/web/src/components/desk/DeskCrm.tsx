"use client";

import { useEffect } from "react";
import { useRouter } from "next/navigation";

const VIEWS = new Set([
  "pipeline",
  "inbox",
  "calls",
  "clients",
  "catalog",
  "tasks",
  "renewals",
  "team",
  "automation",
  "dashboard",
  "integrations",
  "settings",
]);

type DeskWindow = Window & {
  __deskCrmView?: string;
  __deskCrmGo?: (view: string) => void;
  __deskCrmSetView?: (view: string) => void;
  __deskCrmMount?: () => void;
};

export function DeskCrm({ view }: { view: string }) {
  const router = useRouter();
  const safe = VIEWS.has(view) ? view : "pipeline";

  useEffect(() => {
    const desk = window as DeskWindow;
    desk.__deskCrmView = safe;
    desk.__deskCrmGo = (id: string) => {
      const next = VIEWS.has(id) ? id : "pipeline";
      router.push(`/desk/crm/${next}`);
    };
    const start = () => desk.__deskCrmMount?.();
    if (desk.__deskCrmMount) {
      desk.__deskCrmSetView?.(safe);
      start();
      return;
    }
    let link = document.getElementById("desk-crm-css") as HTMLLinkElement | null;
    if (!link) {
      link = document.createElement("link");
      link.id = "desk-crm-css";
      link.rel = "stylesheet";
      link.href = "/desk/crm.css?v=20261127e";
      document.head.appendChild(link);
    }
    let script = document.querySelector("script[data-desk-crm]") as HTMLScriptElement | null;
    if (!script) {
      script = document.createElement("script");
      script.src = "/desk/crm.js?v=20261127k";
      script.dataset.deskCrm = "1";
      script.onload = start;
      document.body.appendChild(script);
      return;
    }
    script.addEventListener("load", start);
    return () => script?.removeEventListener("load", start);
  }, [router, safe]);

  return <div id="desk-crm-root" className="embed" />;
}
