self.addEventListener("push", (event) => {
  if (!event.data) return;
  let payload;
  try {
    payload = event.data.json();
  } catch {
    payload = { title: "CoinMaster alert", body: event.data.text() };
  }

  event.waitUntil(
    self.registration.showNotification(payload.title || "CoinMaster alert", {
      body: payload.body || "A market alert was triggered.",
      icon: "/file.svg",
      badge: "/file.svg",
      data: { url: payload.url || "/" },
    }),
  );
});

self.addEventListener("notificationclick", (event) => {
  event.notification.close();
  const target = new URL(event.notification.data?.url || "/", self.location.origin);
  if (target.origin !== self.location.origin) return;
  event.waitUntil(self.clients.openWindow(target.toString()));
});
