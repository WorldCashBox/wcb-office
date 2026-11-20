"use client";

import { useSyncExternalStore } from "react";
import { readOfficePreferenceRaw, saveOfficePreference, type InterfaceAccount } from "@/lib/office-interface";
import type { AppShellNavItem } from "./wcb-shell";
import { officeNavGroups } from "./officeNavGroups";

const preference = "pinned-navigation";
const changed = "office:pinned-navigation-changed";

function subscribe(refresh: () => void) {
  window.addEventListener("storage", refresh);
  window.addEventListener(changed, refresh);
  return () => {
    window.removeEventListener("storage", refresh);
    window.removeEventListener(changed, refresh);
  };
}

function parsePins(raw: string | null): string[] {
  try {
    const ids: unknown = JSON.parse(raw ?? "[]");
    return Array.isArray(ids) ? [...new Set(ids.filter((id): id is string => typeof id === "string"))] : [];
  } catch {
    return [];
  }
}

export function usePinnedNav(account: InterfaceAccount | null, items: AppShellNavItem[]) {
  const snapshot = () => account && readOfficePreferenceRaw(account, preference);
  const ids = parsePins(useSyncExternalStore(subscribe, snapshot, () => null));
  function toggle(id: string) {
    if (!account) return;
    const current = parsePins(snapshot());
    const next = current.includes(id) ? current.filter(pin => pin !== id) : [...current, id];
    try {
      saveOfficePreference(account, preference, next);
    } catch {
      window.alert("Не удалось сохранить закреплённые разделы в этом браузере.");
      return;
    }
    window.dispatchEvent(new Event(changed));
  }

  const rows = items.filter(item => item.id !== "profile").map(item => {
    if (!account) return item;
    const pinned = ids.includes(item.id);
    const label = (pinned ? "Открепить" : "Закрепить") + " «" + item.label + "»";
    return { ...item, action: (
      <button type="button" className="office-pin" data-pinned={pinned} title={label}
        aria-label={label} onClick={() => toggle(item.id)}>
        <svg width="15" height="15" viewBox="0 0 24 24" fill={pinned ? "currentColor" : "none"}
          stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
          <path d="m16 3 5 5-3 1-4 5v3l-7-7h3l5-4zM10 14l-6 6" />
        </svg>
      </button>
    ) };
  });
  const pinned = ids.flatMap(id => rows.filter(item => item.id === id));
  return [
    { id: "pinned", label: "Закреплённые", defaultOpen: true, items: pinned },
    ...officeNavGroups(rows.filter(item => !ids.includes(item.id))),
  ];
}
