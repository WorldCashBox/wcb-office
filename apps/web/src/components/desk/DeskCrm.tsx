"use client";

import { useEffect } from "react";
import { useRouter, useSearchParams } from "next/navigation";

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
  __deskCrmPendingLead?: string;
  __deskCrmOpenLead?: (id: string) => void;
};

export function DeskCrm({ view }: { view: string }) {
  const router = useRouter();
  const lead = useSearchParams().get("lead") || "";
  const safe = VIEWS.has(view) ? view : "pipeline";

  useEffect(() => {
    const desk = window as DeskWindow;
    desk.__deskCrmPendingLead = lead;
    desk.__deskCrmView = safe;
    desk.__deskCrmGo = (id: string) => {
      const next = VIEWS.has(id) ? id : "pipeline";
      router.push(`/desk/crm/${next}`);
    };
    const start = () => {
      desk.__deskCrmMount?.();
      if (lead) desk.__deskCrmOpenLead?.(lead);
    };
    if (desk.__deskCrmMount) {
      desk.__deskCrmSetView?.(safe);
      start();
      return;
    }
    const cssHref = "/desk/crm.css?v=20261224c";
    const jsSrc = "/desk/crm.js?v=20261224c";
    let link = document.getElementById("desk-crm-css") as HTMLLinkElement | null;
    if (!link) {
      link = document.createElement("link");
      link.id = "desk-crm-css";
      link.rel = "stylesheet";
      document.head.appendChild(link);
    }
    if (link.href !== new URL(cssHref, window.location.origin).href) link.href = cssHref;
    let script = document.querySelector("script[data-desk-crm]") as HTMLScriptElement | null;
    if (!script || script.getAttribute("src") !== jsSrc) {
      if (script) script.remove();
      script = document.createElement("script");
      script.src = jsSrc;
      script.dataset.deskCrm = "1";
      script.onload = start;
      document.body.appendChild(script);
      return;
    }
    script.addEventListener("load", start);
    return () => script?.removeEventListener("load", start);
  }, [router, safe, lead]);

  return <div id="desk-crm-root" className="embed" />;
}
