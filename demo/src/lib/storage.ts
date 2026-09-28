import { createSeedState } from "../data/seed";
import type { DemoState } from "./types";

const KEY = "wcb_office_demo_v1";

function isDemoState(value: unknown): value is DemoState {
  if (!value || typeof value !== "object") return false;
  const v = value as DemoState;
  return (
    v.version === 1 &&
    Array.isArray(v.tasks) &&
    Array.isArray(v.deals) &&
    (v.currentUserId === null || typeof v.currentUserId === "string")
  );
}

export function loadState(): DemoState {
  try {
    const raw = localStorage.getItem(KEY);
    if (!raw) return createSeedState();
    const parsed: unknown = JSON.parse(raw);
    if (!isDemoState(parsed)) return createSeedState();
    return parsed;
  } catch {
    return createSeedState();
  }
}

export function saveState(state: DemoState): void {
  localStorage.setItem(KEY, JSON.stringify(state));
}

export function resetState(): DemoState {
  const next = createSeedState();
  localStorage.removeItem(KEY);
  saveState(next);
  return next;
}
