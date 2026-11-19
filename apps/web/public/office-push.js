self.addEventListener("push", (event) => {
  const notice = event.data?.json() || {};
  const target = new URL(notice.url || "/", self.location.origin);
  event.waitUntil(self.registration.showNotification("WCB Office", {
    body: "У вас новое уведомление",
    tag: notice.id,
    data: { url: target.origin === self.location.origin ? target.href : self.location.origin },
  }));
});

self.addEventListener("notificationclick", (event) => {
  event.notification.close();
  event.waitUntil(self.clients.openWindow(event.notification.data.url));
});
