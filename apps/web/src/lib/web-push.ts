import { api } from "@/lib/api";

export async function currentPushSubscription() {
  if (!("serviceWorker" in navigator) || !("PushManager" in window)) return null;
  const registration = await navigator.serviceWorker.getRegistration("/");
  return await registration?.pushManager.getSubscription() ?? null;
}

export async function enableWebPush() {
  if (!("serviceWorker" in navigator) || !("PushManager" in window)) {
    throw new Error("Этот браузер не поддерживает push-уведомления.");
  }
  if (await Notification.requestPermission() !== "granted") {
    throw new Error("Разрешите уведомления в настройках сайта.");
  }
  const { key } = await api<{ key: string }>("/api/v1/notifications/push-key");
  await navigator.serviceWorker.register("/office-push.js");
  const registration = await navigator.serviceWorker.ready;
  const existing = await registration.pushManager.getSubscription();
  const subscription = existing ?? await registration.pushManager.subscribe({
    userVisibleOnly: true,
    applicationServerKey: key,
  });
  try {
    await api("/api/v1/notifications/push-device", {
      method: "PUT", body: JSON.stringify(subscription),
    });
  } catch (error) {
    if (!existing) await subscription.unsubscribe();
    throw error;
  }
}
