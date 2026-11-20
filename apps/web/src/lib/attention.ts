import type { AttentionPrefs, OfficeNotification } from "@/lib/notifications";
import { currentPushSubscription } from "@/lib/web-push";

let audioCtx: AudioContext | null = null;
let flashTimer: number | null = null;
let flashBase = "";

/** Two short tones. Browsers block audio until the user touched the page once. */
function beep() {
  try {
    const Ctx =
      window.AudioContext ||
      (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!Ctx) return;
    audioCtx ??= new Ctx();
    const ctx = audioCtx;
    if (ctx.state === "suspended") void ctx.resume();
    [880, 1175].forEach((freq, i) => {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      const t = ctx.currentTime + i * 0.16;
      osc.frequency.value = freq;
      gain.gain.setValueAtTime(0.0001, t);
      gain.gain.exponentialRampToValueAtTime(0.15, t + 0.02);
      gain.gain.exponentialRampToValueAtTime(0.0001, t + 0.14);
      osc.connect(gain).connect(ctx.destination);
      osc.start(t);
      osc.stop(t + 0.15);
    });
  } catch {
    /* audio unavailable */
  }
}

export function stopTitleFlash() {
  if (flashTimer === null) return;
  window.clearInterval(flashTimer);
  flashTimer = null;
  document.title = flashBase;
}

function startTitleFlash(count: number) {
  if (flashTimer !== null) return;
  flashBase = document.title;
  let on = false;
  flashTimer = window.setInterval(() => {
    on = !on;
    document.title = on ? `● Уведомлений: ${count}` : flashBase;
  }, 1000);
  const stop = () => {
    if (document.visibilityState === "visible" && document.hasFocus()) {
      stopTitleFlash();
      window.removeEventListener("focus", stop);
      document.removeEventListener("visibilitychange", stop);
    }
  };
  window.addEventListener("focus", stop);
  document.addEventListener("visibilitychange", stop);
}

export function desktopPermission(): NotificationPermission | "unsupported" {
  return typeof Notification === "undefined" ? "unsupported" : Notification.permission;
}

export async function requestDesktopPermission(): Promise<boolean> {
  if (typeof Notification === "undefined") return false;
  if (Notification.permission === "granted") return true;
  if (Notification.permission === "denied") return false;
  return (await Notification.requestPermission()) === "granted";
}

/** Call when the unread count grew. `fresh` are the newest unread items, if known. */
export async function drawAttention(
  prefs: AttentionPrefs,
  count: number,
  fresh: OfficeNotification[],
) {
  const hidden = document.visibilityState !== "visible" || !document.hasFocus();
  if (prefs.sound) beep();
  if (prefs.flash_title && hidden) startTitleFlash(count);
  if (prefs.desktop && hidden && desktopPermission() === "granted") {
    if (await currentPushSubscription().catch(() => null)) return;
    const first = fresh[0];
    const n = new Notification(first?.title || "Новое уведомление", {
      body: first?.entity_url?.startsWith("/messages?") ? "" :
        first?.body?.slice(0, 160) || `Непрочитанных: ${count}`,
      tag: "office-notification",
    });
    n.onclick = () => {
      window.focus();
      n.close();
    };
  }
}
